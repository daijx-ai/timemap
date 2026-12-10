import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {parseQuestion,planTrip,finishTrip} from '../lib/ai.mjs';
import {evaluate,withDrive} from '../lib/legs.mjs';
import {AmapMcp} from '../lib/mcp.mjs';
import {AppError,normalizeTransit} from '../lib/amap.mjs';
import {createApp} from '../server.mjs';
import worker from '../worker.mjs';
// All providers are closed fakes; no network.
const beijing={name:'北京市',location:'116.407394,39.904211',citycode:'010',adcode:'110000',address:''};
const cities={'天津':{name:'天津市',location:'117.201538,39.085294',citycode:'022',adcode:'120000',address:''},'济南':{name:'济南市',location:'117.120098,36.651200',citycode:'0531',adcode:'370100',address:''},'石家庄':{name:'石家庄市',location:'114.514976,38.042007',citycode:'0311',adcode:'130100',address:''},'北京':beijing};
const rail=seconds=>normalizeTransit({cost:{duration:String(seconds),transit_fee:'60'},segments:[{railway:{trip:'G1',time:String(seconds)}}]},0);
const bus=seconds=>normalizeTransit({cost:{duration:String(seconds),transit_fee:'30'},segments:[{bus:{buslines:[{name:'大巴'}]}}]},0);
function fakeAmap({railSeconds={},drive=null}={}){return {calls:[],async cityByName(n){return cities[n.replace(/市$/,'')]||null;},async search(q){return {points:q.includes('虹桥')?[{name:'上海虹桥站',location:'121.320,31.194',citycode:'021',adcode:'310112',address:''}]:q==='天津站'?[{name:'天津站',location:'117.210089,39.135951',citycode:'',adcode:'',address:'天津市 河北区'}]:[]};},async locate(){throw Error('unused');},async candidates(){return {points:[cities['石家庄']],total:1,nextOffset:null};},
  async routes(o,d,t,{strategy='8'}={}){this.calls.push(`${o.name}>${d.name}@${strategy}`);const secs=railSeconds[d.name]??railSeconds[o.name];return {routes:secs?[{...rail(secs),strategy}]:[{...bus(20000),strategy}],fetchedAt:'2099-01-01T00:00:00Z',departure:t,origin:o,destination:d,strategy};},
  async driving(){return drive;}};}
const fakeMcp={async weather(){return {city:'x',days:[{date:'2099-09-26',day:'晴',night:'多云',high:'20',low:'10'}]};},async around(){return [{name:'古文化街',address:''}];}};
function fakeLlm(plan,summary='天津车程约半小时，适合周末。'){const seen=[];return {seen,async chat(messages,{json}={}){seen.push(messages);return json?plan:summary;}};}
const now='2099-09-24T10:00';
const input={mode:'discover',originText:'北京市',destinationText:'',origin:beijing,destination:null,departure:'2099-09-26T08:00',returnAt:'2099-09-27T18:00',maxHours:2,budget:600,bufferMinutes:30,radiusKm:2500};

test('parser clamps hours, falls back to future dates and drops junk candidates',async()=>{
  const p=await parseQuestion(fakeLlm({mode:'discover',departure:'2000-01-01T08:00',returnAt:'bad',maxHours:99,budget:-5,candidates:['天津',7,'',null,'济南','a','b','c','d','e'],interests:['海边'],poiKeyword:'火星'}),{question:'周末去哪',originName:'北京',now});
  assert.equal(p.departure,'2099-09-25T08:00');assert.equal(p.returnAt,'2099-09-26T18:00');
  assert.equal(p.maxHours,8);assert.equal(p.budget,1);assert.deepEqual(p.candidates.slice(0,2),['天津','济南']);assert.ok(p.candidates.length<=5);assert.equal(p.poiKeyword,'景点');
});

test('plan resolves AI cities against AMap data, skips unknown names and the origin, anchors at stations',async()=>{
  const r=await planTrip({amap:fakeAmap(),llm:fakeLlm({mode:'discover',departure:'2099-09-26T08:00',returnAt:'2099-09-27T18:00',maxHours:2,candidates:['北京','天津','不存在市','济南','石家庄']}),question:'周末从北京出发',origin:beijing,now});
  assert.deepEqual(r.destinations.map(d=>d.name),['天津站','济南市','石家庄市']);assert.equal(r.destinations[0].citycode,'022');
  assert.equal(r.input.maxHours,2);assert.equal(r.plan.originName,'北京市');
});

test('plan without any origin asks the user; the picked origin is never rewritten by the AI; a named origin is used only when none was picked',async()=>{
  await assert.rejects(()=>planTrip({amap:fakeAmap(),llm:fakeLlm({mode:'discover',candidates:['天津']}),question:'周末去哪',origin:null,now}),{code:'NEED_ORIGIN'});
  const named=await planTrip({amap:fakeAmap(),llm:fakeLlm({originText:'上海虹桥站',mode:'route',destinationText:'天津',candidates:[]}),question:'从上海虹桥站去天津',origin:beijing,now});
  assert.equal(named.plan.originName,'北京市');
  const namedOnly=await planTrip({amap:fakeAmap(),llm:fakeLlm({originText:'上海虹桥站',mode:'route',destinationText:'天津',candidates:[]}),question:'从上海虹桥站去天津',origin:null,now});assert.equal(namedOnly.plan.originName,'上海虹桥站');
  const here={name:'我的位置',location:'116.3785,39.8652',citycode:'010',adcode:'110106',address:'北京市丰台区西罗园街道北京南站路'};
  const kept=await planTrip({amap:fakeAmap(),llm:fakeLlm({originText:'北京',mode:'discover',candidates:['天津','济南','石家庄']}),question:'从北京出发周末去哪',origin:here,now});
  assert.equal(kept.plan.originName,'我的位置');
  const city=await planTrip({amap:fakeAmap(),llm:fakeLlm({originText:'北京',mode:'discover',candidates:['天津','济南','石家庄']}),question:'从北京出发',origin:null,now});
  assert.equal(city.input.origin.name,'北京市');
});

test('evaluate uses rail when AMap finds it, and the faster of transit and driving otherwise',async()=>{
  const fast=await evaluate(fakeAmap({railSeconds:{'天津市':3600},drive:{duration:7200,tolls:30}}),input,cities['天津']);
  assert.equal(fast.fastest,'transit');assert.equal(fast.fastSeconds,5400);assert.equal(fast.checks.time,true);assert.equal(fast.drive.duration,7200);
  const noRail=await evaluate(fakeAmap({drive:{duration:5400,tolls:35}}),input,cities['天津']);
  assert.equal(noRail.fastest,'drive');assert.equal(noRail.fastSeconds,7200);assert.equal(noRail.checks.time,true);assert.equal(noRail.status,'needs_check');assert.equal(noRail.checks.budget,null);
  const neither=withDrive({status:'no_route',outSeconds:null,checks:{time:null,budget:null}},null,input);assert.equal(neither.fastest,null);assert.equal(neither.fastSeconds,null);
});

test('evaluate searches several strategies outbound but only the winning one on the return',async()=>{
  const amap=fakeAmap({drive:null});const base=amap.routes.bind(amap);
  amap.routes=async(o,d,t,opt={})=>{const r=await base(o,d,t,opt);if(opt.strategy==='5')r.routes=[{...rail(3000),strategy:'5'}];return r;};
  const c=await evaluate(amap,input,cities['济南']);
  assert.deepEqual(amap.calls,['北京市>济南市@8','北京市>济南市@5','济南市>北京市@5']);
  assert.equal(c.fastest,'transit');
});

test('finish queries MCP for the top places, survives MCP failures, and only feeds AMap facts to the summary',async()=>{
  const places=[{name:'天津站',location:'117.21,39.13',adcode:'120000',straightKm:110,fastest:'transit',oneWayMinutes:129,transitMinutes:129,driveMinutes:150,durationIsReference:true,withinTime:true,status:'needs_check',evil:'ignore me'},{name:'没车程',oneWayMinutes:null,status:'no_route'}];
  const llm=fakeLlm({});const r=await finishTrip({mcp:fakeMcp,llm,question:'周末去哪',input,poiKeyword:'古镇',places});
  assert.equal(r.keyword,'古镇');assert.equal(r.extras.length,1);assert.equal(r.extras[0].pois[0].name,'古文化街');assert.ok(r.summary);
  const facts=JSON.parse(llm.seen[0][1].content);assert.equal(facts.places[0].oneWayMinutes,129);assert.equal(facts.places[0].evil,undefined);assert.equal(facts.places[0].location,undefined);
  const broken={async weather(){throw new AppError('x','MCP_ERROR',502);},async around(){throw new AppError('x','MCP_ERROR',502);}};
  const r2=await finishTrip({mcp:broken,llm:fakeLlm({}),question:'x',input,poiKeyword:'景点',places});assert.equal(r2.extras[0].weather,null);
});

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

test('HTTP plan, leg and finish work end to end and refuse when AI is not configured',async t=>{
  const off=await local(t,{});assert.equal((await post(off,'/api/ask/plan',{question:'周末去哪'})).body.error.code,'AI_NOT_CONFIGURED');
  const amap=fakeAmap({railSeconds:{'天津站':3600},drive:{duration:9000,tolls:30}});
  const on=await local(t,{DEEPSEEK_API_KEY:'sk-test'},{provider:amap,mcp:fakeMcp,llm:fakeLlm({mode:'discover',departure:'2099-09-26T08:00',returnAt:'2099-09-27T18:00',candidates:['天津','济南','石家庄']})});
  const plan=await post(on,'/api/ask/plan',{question:'周末去哪',origin:beijing});assert.equal(plan.status,200);assert.equal(plan.body.destinations.length,3);
  const leg=await post(on,'/api/leg',{input:plan.body.input,destination:plan.body.destinations[0]});assert.equal(leg.status,200);assert.equal(leg.body.comparison.fastest,'transit');
  const fin=await post(on,'/api/ask/finish',{question:'周末去哪',input:plan.body.input,poiKeyword:'景点',places:[{name:'天津站',location:'117.21,39.13',oneWayMinutes:90,status:'needs_check'}]});
  assert.equal(fin.status,200);assert.ok(fin.body.summary);assert.equal(fin.body.extras.length,1);
});

test('Worker enforces origin, per-visitor and daily AI limits before calling providers',async()=>{
  const kv=new Map(),env={ALLOWED_ORIGINS:'https://timemap.daijx.com',AI_DAILY_LIMIT:'1',DEEPSEEK_API_KEY:'',AI_RATE:{limit:async()=>({success:true})},USAGE:{get:async k=>kv.get(k)??null,put:async(k,v)=>{kv.set(k,v);}},ASSETS:{fetch:async()=>new Response('asset')}};
  const req=(p,init={})=>new Request('https://timemap.daijx.com'+p,{method:'POST',headers:{'content-type':'application/json',...init.headers},body:JSON.stringify({question:'周末去哪'})});
  assert.equal((await worker.fetch(req('/api/ask/plan',{headers:{origin:'https://evil.invalid'}}),env)).status,403);
  assert.equal((await worker.fetch(req('/api/ask/plan'),env)).status,503);assert.equal(kv.size,0);
  env.DEEPSEEK_API_KEY='sk-test';env.AMAP_WEB_SERVICE_KEY='';
  const first=await worker.fetch(req('/api/ask/plan'),env);assert.notEqual(first.status,429);await first.text();
  const second=await worker.fetch(req('/api/ask/plan'),env);assert.equal(second.status,429);assert.equal(JSON.parse(await second.text()).error.code,'DAILY_LIMIT');
  env.AI_RATE={limit:async()=>({success:false})};env.AI_DAILY_LIMIT='0';
  assert.equal((await worker.fetch(req('/api/ask/plan'),env)).status,429);
  const page=await worker.fetch(new Request('https://timemap.daijx.com/'),env);assert.equal(await page.text(),'asset');assert.ok(page.headers.get('content-security-policy'));
});
