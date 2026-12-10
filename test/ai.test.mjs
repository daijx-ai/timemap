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
// All providers are closed fakes; no network.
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
  const sse=new AmapMcp({getKey:()=>key,fetcher:async()=>new Response('event: message\ndata: '+JSON.stringify({result:{content:[{type:'text',text:JSON.stringify({pois:[{name:'海河'}]})}]}})+'\n\n')});
  assert.deepEqual(await sse.around('117,39','景点'),[{name:'海河',address:''}]);
  const down=new AmapMcp({getKey:()=>key,fetcher:async()=>{throw new Error('connect failed '+key);}});
  await assert.rejects(()=>down.weather('x'),e=>e.code==='MCP_UNAVAILABLE'&&!e.message.includes(key));
});

function post(server,route,data){return new Promise((resolve,reject)=>{const port=server.address().port;const req=http.request({hostname:'127.0.0.1',port,path:route,method:'POST',headers:{host:`127.0.0.1:${port}`,'content-type':'application/json'}},res=>{let body='';res.on('data',s=>body+=s);res.on('end',()=>resolve({status:res.statusCode,body:JSON.parse(body)}));});req.on('error',reject);req.write(JSON.stringify(data));req.end();});}
async function local(t,env,extra={}){const dir=fs.mkdtempSync(path.join(os.tmpdir(),'time-map-ai-'));const s=createApp({baseDir:dir,env,...extra});await new Promise(r=>s.listen(0,'127.0.0.1',r));t.after(async()=>{await new Promise(r=>s.close(r));fs.rmSync(dir,{recursive:true,force:true});});return s;}

test('HTTP plan, leg, return and finish work end to end; old endpoints are gone; AI must be configured',async t=>{
  const off=await local(t,{});assert.equal((await post(off,'/api/ask/plan',{origin:shanghai})).body.error.code,'AI_NOT_CONFIGURED');
  const on=await local(t,{DEEPSEEK_API_KEY:'sk-test'},{provider:fakeAmap(),mcp:fakeMcp,llm:fakeLlm});
  const plan=await post(on,'/api/ask/plan',{origin:shanghai,prefs:{styles:['classic']},round:{number:1}});
  assert.equal(plan.status,200);assert.equal(plan.body.spots[0].spot.name,'灵山大佛');assert.equal(plan.body.spots[0].station.citycode,'0510');
  const {input}=plan.body,{spot,station}=plan.body.spots[0];
  const leg=await post(on,'/api/leg',{input,spot,station});assert.equal(leg.status,200);assert.equal(leg.body.leg.fastest,'transit');assert.equal(leg.body.leg.spot.level,'5A');
  const back=await post(on,'/api/leg/return',{input,spot,station,strategy:'8',via:'direct'});assert.equal(back.status,200);assert.ok(back.body.back.drive);
  const fin=await post(on,'/api/ask/finish',{input,prefs:{styles:['classic']},round:{},places:[{name:'灵山大佛',city:'无锡',adcode:'320200',oneWayMinutes:120,fits:true}]});
  assert.equal(fin.status,200);assert.ok(fin.body.summary);assert.equal(fin.body.weather.length,1);
  for(const old of ['/api/query','/api/candidates','/api/ask'])assert.equal((await post(on,old,{})).status,404);
});

test('Worker enforces origin, per-visitor and daily AI limits before calling providers',async()=>{
  const kv=new Map(),env={ALLOWED_ORIGINS:'https://timemap.daijx.com',AI_DAILY_LIMIT:'1',DEEPSEEK_API_KEY:'',AI_RATE:{limit:async()=>({success:true})},USAGE:{get:async k=>kv.get(k)??null,put:async(k,v)=>{kv.set(k,v);}},ASSETS:{fetch:async()=>new Response('asset')}};
  const req=(p,init={})=>new Request('https://timemap.daijx.com'+p,{method:'POST',headers:{'content-type':'application/json',...init.headers},body:JSON.stringify({origin:shanghai})});
  assert.equal((await worker.fetch(req('/api/ask/plan',{headers:{origin:'https://evil.invalid'}}),env)).status,403);
  assert.equal((await worker.fetch(req('/api/ask/plan'),env)).status,503);assert.equal(kv.size,0);
  env.DEEPSEEK_API_KEY='sk-test';env.AMAP_WEB_SERVICE_KEY='';
  const first=await worker.fetch(req('/api/ask/plan'),env);assert.notEqual(first.status,429);await first.text();
  const second=await worker.fetch(req('/api/ask/plan'),env);assert.equal(second.status,429);assert.equal(JSON.parse(await second.text()).error.code,'DAILY_LIMIT');
  env.AI_RATE={limit:async()=>({success:false})};env.AI_DAILY_LIMIT='0';
  assert.equal((await worker.fetch(req('/api/ask/plan'),env)).status,429);
  const page=await worker.fetch(new Request('https://timemap.daijx.com/'),env);assert.equal(await page.text(),'asset');assert.ok(page.headers.get('content-security-policy'));
});
