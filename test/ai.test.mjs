import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {AmapMcp} from '../lib/mcp.mjs';
import {normalizeTransit} from '../lib/amap.mjs';
import {createApp} from '../server.mjs';
import worker from '../worker.mjs';
// All providers are closed fakes; no network. Worker tests build the real AMap/DeepSeek clients, so they block fetch.
const shanghai={name:'上海市中心',location:'121.473701,31.230416',citycode:'021',adcode:'310101',address:''};
const poi={id:'a',name:'灵山胜境-灵山大佛',location:'120.10,31.43',cityname:'无锡市',citycode:'0510',adcode:'320200',type:'风景名胜;风景名胜;国家级景点',typecode:'110202',rating:4.7,level:'5A',tags:['5A景区'],photos:[],opentime:''};
function fakeAmap(){return {
  async cityByName(){return {name:'无锡市',location:'120.31,31.49',citycode:'0510',adcode:'320200'};},
  async search(q){return {points:[{name:q,location:'120.30,31.59',citycode:'',adcode:'',address:'火车站'}]};},
  async placeText(){return {pois:[poi]};},
  async routes(o,d,t,{strategy='8'}={}){return {strategy,routes:[{...normalizeTransit({cost:{duration:'5400',transit_fee:'60'},segments:[{railway:{trip:'G1',time:'3600'}}]},0),strategy}]};},
  async driving(){return {duration:7200,tolls:50,distance:150000};},
};}
const fakeMcp={async weather(){return {days:[{date:'2099-09-26',day:'晴',night:'晴',high:'20',low:'10'}]};}};
const fakeLlm={async chat(messages){return messages[0].content.includes('推荐助手')?{understood:'周末看经典',profile:'已理解：喜欢经典名胜',candidates:[{spot:'灵山大佛',city:'无锡',station:'无锡站',highlight:'88 米铜佛'}]}:{summary:'灵山大佛 2 小时就到',directions:[{label:'更震撼',intent:'更大的地标'}]};}};

test('MCP client reads JSON and SSE frames and never leaks the key',async()=>{
  const key='K'.repeat(32);let seen;
  const json=new AmapMcp({getKey:()=>key,fetcher:async(url,opt)=>{seen={url:String(url),body:JSON.parse(opt.body)};return new Response(JSON.stringify({jsonrpc:'2.0',id:1,result:{content:[{type:'text',text:JSON.stringify({city:'天津市',forecasts:[{date:'2099-09-26',dayweather:'晴',nightweather:'晴',daytemp:'20',nighttemp:'9'}]})}]}}));}});
  const w=await json.weather('120000');assert.equal(w.days[0].day,'晴');assert.equal(seen.body.params.name,'maps_weather');
  const sse=new AmapMcp({getKey:()=>key,fetcher:async()=>new Response('event: message\ndata: '+JSON.stringify({result:{content:[{type:'text',text:JSON.stringify({city:'天津市',forecasts:[{date:'2099-09-27',dayweather:'小雨',nightweather:'阴'}]})}]}})+'\n\n')});
  assert.deepEqual((await sse.weather('120000')).days.map(d=>[d.date,d.day,d.night]),[['2099-09-27','小雨','阴']]);
  const down=new AmapMcp({getKey:()=>key,fetcher:async()=>{throw new Error('connect failed '+key);}});
  await assert.rejects(()=>down.weather('x'),e=>e.code==='MCP_UNAVAILABLE'&&!e.message.includes(key));
});

function send(server,method,route,data){return new Promise((resolve,reject)=>{const port=server.address().port;const req=http.request({hostname:'127.0.0.1',port,path:route,method,headers:{host:`127.0.0.1:${port}`,'content-type':'application/json'}},res=>{let body='';res.on('data',s=>body+=s);res.on('end',()=>resolve({status:res.statusCode,body:JSON.parse(body)}));});req.on('error',reject);if(data!==undefined)req.write(JSON.stringify(data));req.end();});}
const post=(server,route,data)=>send(server,'POST',route,data),get=(server,route)=>send(server,'GET',route);
async function local(t,env,extra={}){const dir=fs.mkdtempSync(path.join(os.tmpdir(),'time-map-ai-'));const s=createApp({baseDir:dir,env,...extra});await new Promise(r=>s.listen(0,'127.0.0.1',r));t.after(async()=>{await new Promise(r=>s.close(r));fs.rmSync(dir,{recursive:true,force:true});});return s;}

test('HTTP plan, leg, return and finish work end to end; old endpoints are gone; AI must be configured',async t=>{
  const off=await local(t,{});assert.equal((await post(off,'/api/ask/plan',{origin:shanghai})).body.error.code,'AI_NOT_CONFIGURED');
  const on=await local(t,{DEEPSEEK_API_KEY:'sk-test'},{provider:fakeAmap(),mcp:fakeMcp,llm:fakeLlm});
  const plan=await post(on,'/api/ask/plan',{origin:shanghai,prefs:{styles:['classic']},round:{number:1}});
  // Contract C8: the plan carries only the station name as a hint; the station is searched later, when a route needs it.
  assert.equal(plan.status,200);assert.equal(plan.body.spots[0].spot.name,'灵山大佛');assert.equal(plan.body.spots[0].stationHint,'无锡站');assert.equal(plan.body.spots[0].station,undefined);
  const {input}=plan.body,{spot,stationHint}=plan.body.spots[0];
  const leg=await post(on,'/api/leg',{input,spot,stationHint});assert.equal(leg.status,200);assert.equal(leg.body.leg.fastest,'transit');assert.equal(leg.body.leg.spot.level,'5A');
  const back=await post(on,'/api/leg/return',{input,spot,strategy:'8',via:'direct'});assert.equal(back.status,200);assert.ok(back.body.back.drive);
  const fin=await post(on,'/api/ask/finish',{input,prefs:{styles:['classic']},round:{},places:[{name:'灵山大佛',city:'无锡',adcode:'320200',oneWayMinutes:120,fits:true}]});
  assert.equal(fin.status,200);assert.ok(fin.body.summary);assert.equal(fin.body.weather.length,1);
  for(const old of ['/api/query','/api/candidates','/api/ask'])assert.equal((await post(on,old,{})).status,404);
});

test('Worker enforces origin, per-visitor and daily AI limits before calling providers',async t=>{
  noNetwork(t);
  const kv=new Map(),env={ALLOWED_ORIGINS:'https://timemap.daijx.com',AI_DAILY_LIMIT:'1',DEEPSEEK_API_KEY:'',AI_RATE:{limit:async()=>({success:true})},USAGE:{get:async k=>kv.get(k)??null,put:async(k,v)=>{kv.set(k,v);}},ASSETS:{fetch:async()=>new Response('asset')}};
  const req=(p,init={})=>new Request('https://timemap.daijx.com'+p,{method:'POST',headers:{'content-type':'application/json',...init.headers},body:JSON.stringify({origin:shanghai})});
  assert.equal((await worker.fetch(req('/api/ask/plan',{headers:{origin:'https://evil.invalid'}}),env)).status,403);
  assert.equal((await worker.fetch(req('/api/ask/plan'),env)).status,503);assert.equal(kv.size,0);
  env.DEEPSEEK_API_KEY='sk-test';env.AMAP_WEB_SERVICE_KEY='';
  const first=await worker.fetch(req('/api/ask/plan'),env);assert.notEqual(first.status,429);await first.text();
  const second=await worker.fetch(req('/api/ask/plan'),env);assert.equal(second.status,429);assert.equal(JSON.parse(await second.text()).error.code,'DAILY_LIMIT');
  kv.clear();env.AI_DAILY_LIMIT='5';env.AI_VISITOR_DAILY_LIMIT='1';
  const from=ip=>new Request('https://timemap.daijx.com/api/ask/plan',{method:'POST',headers:{'content-type':'application/json','cf-connecting-ip':ip},body:JSON.stringify({origin:shanghai})});
  await (await worker.fetch(from('1.1.1.1'),env)).text();
  const again=await worker.fetch(from('1.1.1.1'),env);assert.equal(again.status,429);assert.match(JSON.parse(await again.text()).error.message,/这个网络今天的 1 次/);
  assert.notEqual((await worker.fetch(from('2.2.2.2'),env)).status,429,'another visitor still has a round');
  kv.clear();env.AI_VISITOR_DAILY_LIMIT='';
  const noOrigin=new Request('https://timemap.daijx.com/api/ask/plan',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({})});
  assert.equal((await worker.fetch(noOrigin,env)).status,400);assert.equal(kv.size,0,'a request without an origin does not count');
  env.AI_RATE={limit:async()=>({success:false})};env.AI_DAILY_LIMIT='0';
  assert.equal((await worker.fetch(req('/api/ask/plan'),env)).status,429);
  const page=await worker.fetch(new Request('https://timemap.daijx.com/'),env);assert.equal(await page.text(),'asset');assert.ok(page.headers.get('content-security-policy'));
});

// Production vars from wrangler.jsonc (whole-line // comments allowed).
const wranglerVars=()=>JSON.parse(fs.readFileSync(new URL('../wrangler.jsonc',import.meta.url),'utf8').replace(/^\s*\/\/.*$/gm,'')).vars;
function noNetwork(t){const calls=[];t.mock.method(globalThis,'fetch',async url=>{calls.push(String(url));throw new Error('network disabled in tests');});return calls;}
const allow={limit:async()=>({success:true})};
const trip={mode:'discover',originText:'上海市中心',destinationText:'',origin:shanghai,destination:null,departure:'2099-09-26T08:00',returnAt:'2099-09-27T18:00',maxHours:3,budget:100000,bufferMinutes:30,radiusKm:2500};
const lingshan={name:'灵山大佛',location:'120.10,31.43',citycode:'0510',adcode:'320200',address:''};
const workerPost=(p,data)=>new Request('https://timemap.daijx.com'+p,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(data)});

test('Worker lets the round through when the KV counter fails (same key twice in 1 s, or the daily write quota)',async t=>{
  const net=noNetwork(t),warn=t.mock.method(console,'warn',()=>{});
  const kv=new Map(),env={...wranglerVars(),DEEPSEEK_API_KEY:'sk-test',AMAP_WEB_SERVICE_KEY:'',AI_RATE:allow,USAGE:{get:async k=>kv.get(k)??null,put:async()=>{throw new Error('KV PUT failed: 429 Too Many Requests');}}};
  const pending=[];
  for(const ctx of [undefined,{waitUntil:p=>pending.push(p)}]){
    const r=await worker.fetch(workerPost('/api/ask/plan',{origin:shanghai}),env,ctx),body=await r.json();
    assert.notEqual(r.status,500);assert.notEqual(body.error?.code,'DAILY_LIMIT');assert.notEqual(body.error?.code,'INTERNAL');
  }
  await assert.doesNotReject(pending[0]);
  env.USAGE.get=async()=>{throw new Error('KV GET failed: 503');};
  const r=await worker.fetch(workerPost('/api/ask/plan',{origin:shanghai}),env);
  assert.notEqual(r.status,500);assert.notEqual((await r.json()).error?.code,'DAILY_LIMIT');
  assert.equal(net.filter(u=>u.startsWith('https://api.deepseek.com/')).length,3,'each round went on to the AI step');
  assert.equal(warn.mock.calls.filter(c=>/^usage (get|put) failed/.test(c.arguments[0])).length,12,'each KV failure is logged (three counters: the visitor, the day, the month)');
});

test('Worker hands the KV count to ctx.waitUntil so the visitor does not wait for the write',async t=>{
  noNetwork(t);
  const kv=new Map(),pending=[],env={...wranglerVars(),DEEPSEEK_API_KEY:'sk-test',AI_RATE:allow,USAGE:{get:async k=>kv.get(k)??null,put:async(k,v)=>{kv.set(k,v);}}};
  await (await worker.fetch(workerPost('/api/ask/plan',{origin:shanghai}),env,{waitUntil:p=>pending.push(p)})).text();
  assert.equal(pending.length,1);await pending[0];
  assert.deepEqual([...kv.values()],['1','1','1'],'the visitor, the day and the month are all counted');
});

test('Worker never reads or writes the KV counter for place routes; LEG_RATE alone limits them',async t=>{
  noNetwork(t);
  const touched=[],env={...wranglerVars(),AMAP_WEB_SERVICE_KEY:'',LEG_RATE:allow,USAGE:{get:async k=>{touched.push('get '+k);return null;},put:async k=>{touched.push('put '+k);}}};
  const leg=await worker.fetch(workerPost('/api/leg',{input:trip,spot:lingshan,stationHint:'无锡站'}),env);
  const back=await worker.fetch(workerPost('/api/leg/return',{input:trip,spot:lingshan,strategy:'8',via:'direct'}),env);
  assert.notEqual(leg.status,500);assert.notEqual(back.status,500);
  assert.deepEqual(touched,[]);
});

test('/api/leg passes the planner station hint, cleaned and cut to 20 characters, to the route lookup',async t=>{
  noNetwork(t);
  const searched=[],amap={...fakeAmap(),
    async search(q){searched.push(q);return {points:[{name:'无锡站',location:'120.30,31.59',citycode:'0510',adcode:'320200',address:'',typecode:'150200'}]};},
    async routes(o,d,time,{strategy='8'}={}){return {strategy,routes:[]};}};
  const s=await local(t,{},{provider:amap});
  assert.equal((await post(s,'/api/leg',{input:trip,spot:lingshan,stationHint:'\u0007无锡\u200b站\n'})).status,200);
  await post(s,'/api/leg',{input:trip,spot:lingshan,stationHint:'无锡站'+'东'.repeat(30)});
  await post(s,'/api/leg',{input:trip,spot:lingshan,stationHint:42});
  assert.deepEqual(searched,['无锡站','无锡站'+'东'.repeat(17)]);
});

test('Local server builds a handler per request like the Worker: lookups run side by side and share only the cache',async t=>{
  let inFlight=0,most=0,release;const both=new Promise(r=>{release=r;}),keywords=[];
  t.mock.method(globalThis,'fetch',async url=>{
    keywords.push(new URL(url).searchParams.get('keywords'));most=Math.max(most,++inFlight);if(inFlight===2)release();
    let timer;await Promise.race([both,new Promise(r=>{timer=setTimeout(r,1000);})]);clearTimeout(timer);inFlight--;
    return new Response(JSON.stringify({status:'1',pois:[{name:'无锡站',location:'120.30,31.59',citycode:'0510',adcode:'320200'}]}));
  });
  const s=await local(t,{AMAP_WEB_SERVICE_KEY:'test-key'});
  const [a,b]=await Promise.all([get(s,'/api/places?q='+encodeURIComponent('无锡站')),get(s,'/api/places?q='+encodeURIComponent('苏州站'))]);
  assert.equal(a.status,200);assert.equal(b.status,200);
  assert.equal(most,2,'two visitors\' lookups must not wait in one shared AMap queue');
  assert.equal((await get(s,'/api/places?q='+encodeURIComponent('无锡站'))).status,200);
  assert.equal(keywords.length,2,'the cache is shared across requests');
});

// The month guards AMap's monthly keyword-search quota; the day and each network are wide for reviewers (user 2026-12-11).
test('the monthly cap refuses a round once reached, and a refused round is not counted',async t=>{
  noNetwork(t);
  const kv=new Map(),env={...wranglerVars(),DEEPSEEK_API_KEY:'sk-test',AMAP_WEB_SERVICE_KEY:'',AI_RATE:allow,AI_MONTHLY_LIMIT:'2',USAGE:{get:async k=>kv.get(k)??null,put:async(k,v)=>{kv.set(k,v);}}};
  for(let i=0;i<2;i++)assert.notEqual((await worker.fetch(workerPost('/api/ask/plan',{origin:shanghai}),env)).status,429);
  const r=await worker.fetch(workerPost('/api/ask/plan',{origin:shanghai}),env);
  assert.equal(r.status,429);assert.match((await r.json()).error.message,/这个月的 AI 推荐次数已经用完.*看这次实测/);
  const month=[...kv.keys()].find(k=>/^ai:\d{4}-\d{2}$/.test(k));assert.equal(kv.get(month),'2');
  const {AI_MONTHLY_LIMIT,AI_DAILY_LIMIT,AI_VISITOR_DAILY_LIMIT}=wranglerVars();
  assert.ok(+AI_VISITOR_DAILY_LIMIT>=30&&+AI_DAILY_LIMIT>=60,'reviewers on one office network share an IP');
  assert.ok(+AI_MONTHLY_LIMIT*15<=4000,'about 15 keyword searches a round must stay under the 5000 a month, with room for typing');
});
