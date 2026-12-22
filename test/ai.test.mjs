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
  async routes(o,d,t,{strategy='8'}={}){
    const hour=Number(t.slice(11,13));
    const railway={trip:'G1',time:'3600',departure_stop:{time:hour+'45'},arrival_stop:{time:(hour+1)+'45'}};
    return {strategy,routes:[{...normalizeTransit({cost:{duration:'5400',transit_fee:'60'},segments:[{railway}]},0),strategy}]};
  },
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
  const leg=await post(on,'/api/leg',{input,spot,stationHint});assert.equal(leg.status,200);assert.equal(leg.body.leg.fastest,'transit');assert.equal(leg.body.leg.fastSeconds,5400);assert.equal(leg.body.leg.spot.level,'5A');
  const back=await post(on,'/api/leg/return',{input,spot,strategy:'8',via:'direct'});assert.equal(back.status,200);assert.equal(back.body.back.transit.seconds,5400);assert.ok(back.body.back.drive);
  const fin=await post(on,'/api/ask/finish',{input,prefs:{styles:['classic']},round:{},places:[{name:'灵山大佛',city:'无锡',adcode:'320200',oneWayMinutes:120,fits:true}]});
  assert.equal(fin.status,200);assert.ok(fin.body.summary);assert.equal(fin.body.weather.length,1);
  for(const old of ['/api/query','/api/candidates','/api/ask'])assert.equal((await post(on,old,{})).status,404);
});

test('Worker enforces origin and the per-minute limit, and has no daily or monthly round cap',async t=>{
  noNetwork(t);
  const kv=new Map(),env={ALLOWED_ORIGINS:'https://timemap.daijx.com',DEEPSEEK_API_KEY:'',AI_RATE:{limit:async()=>({success:true})},USAGE:{get:async k=>kv.get(k)??null,put:async(k,v)=>{kv.set(k,v);}},ASSETS:{fetch:async()=>new Response('asset')}};
  const req=(p,init={})=>new Request('https://timemap.daijx.com'+p,{method:'POST',headers:{'content-type':'application/json',...init.headers},body:JSON.stringify({origin:shanghai})});
  assert.equal((await worker.fetch(req('/api/ask/plan',{headers:{origin:'https://evil.invalid'}}),env)).status,403);
  assert.equal((await worker.fetch(req('/api/ask/plan'),env)).status,503);
  env.DEEPSEEK_API_KEY='sk-test';env.AMAP_WEB_SERVICE_KEY='';
  // Only the owner and the reviewers use it (user 2026-12-11): 30 rounds from one network all go through.
  for(let i=0;i<30;i++){const r=await worker.fetch(req('/api/ask/plan'),env);assert.notEqual(r.status,429,`round ${i+1}`);await r.text();}
  assert.equal([...kv.keys()].filter(k=>/^ai:/.test(k)).length,0,'no round counter is kept');
  const noOrigin=new Request('https://timemap.daijx.com/api/ask/plan',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({})});
  assert.equal((await worker.fetch(noOrigin,env)).status,400);
  env.AI_RATE={limit:async()=>({success:false})};
  const fast=await worker.fetch(req('/api/ask/plan'),env);assert.equal(fast.status,429);assert.equal((await fast.json()).error.code,'RATE_LIMITED');
  const page=await worker.fetch(new Request('https://timemap.daijx.com/'),env);assert.equal(await page.text(),'asset');assert.ok(page.headers.get('content-security-policy'));
  const vars=wranglerVars();
  for(const k of ['AI_DAILY_LIMIT','AI_VISITOR_DAILY_LIMIT','AI_MONTHLY_LIMIT'])assert.equal(vars[k],undefined,`${k} came back in wrangler.jsonc`);
});

// Production vars from wrangler.jsonc (whole-line // comments allowed).
const wranglerVars=()=>JSON.parse(fs.readFileSync(new URL('../wrangler.jsonc',import.meta.url),'utf8').replace(/^\s*\/\/.*$/gm,'')).vars;
function noNetwork(t){const calls=[];t.mock.method(globalThis,'fetch',async url=>{calls.push(String(url));throw new Error('network disabled in tests');});return calls;}
const allow={limit:async()=>({success:true})};
const trip={mode:'discover',originText:'上海市中心',destinationText:'',origin:shanghai,destination:null,departure:'2099-09-26T08:00',returnAt:'2099-09-27T18:00',maxHours:3,budget:100000,bufferMinutes:30,radiusKm:2500};
const lingshan={name:'灵山大佛',location:'120.10,31.43',citycode:'0510',adcode:'320200',address:''};
const workerPost=(p,data)=>new Request('https://timemap.daijx.com'+p,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(data)});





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


