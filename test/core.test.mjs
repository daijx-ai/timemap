import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {Amap,number,coords,localTime,normalizeTransit} from '../lib/amap.mjs';
import {options} from '../lib/trips.mjs';
import {createApp} from '../server.mjs';
// Every provider test injects a closed fake. No external calls are permitted.
const origin={name:'测试起点',location:'116.4,39.9',citycode:'010',adcode:'110101'};
const destination={name:'测试终点',location:'117.2,39.1',citycode:'022',adcode:'120101'};
const input=()=>({mode:'route',originText:'测试起点',destinationText:'测试终点',origin,destination,departure:'2099-09-23T23:00',returnAt:'2099-09-25T18:00',maxHours:4,budget:600,bufferMinutes:30,radiusKm:1200});
const response=data=>({ok:true,json:async()=>data});
const fixture={status:'1',route:{transits:[{cost:{duration:'7200',transit_fee:'30'},segments:[{bus:{buslines:[{name:'甲线',duration:'7000',busprice:'30',departure_stop:{name:'甲'},arrival_stop:{name:'乙'}}]}}]}]}};
const trip=duration=>({routes:[{duration,reportedFare:20,fareComplete:true}],fetchedAt:'2099-09-22T00:00:00Z'});
function temp(t){const d=fs.mkdtempSync(path.join(os.tmpdir(),'time-map-test-'));t.after(()=>fs.rmSync(d,{recursive:true,force:true}));return d;}
function call(server,route,{method='GET',data,headers={}}={}) {return new Promise((resolve,reject)=>{const port=server.address().port;const req=http.request({hostname:'127.0.0.1',port,path:route,method,headers:{host:`localhost:${port}`,...(data?{'content-type':'application/json'}:{}),...headers}},res=>{let body='';res.on('data',s=>body+=s);res.on('end',()=>{let parsed;try{parsed=JSON.parse(body);}catch{parsed=body;}resolve({status:res.statusCode,body:parsed});});});req.on('error',reject);if(data)req.write(JSON.stringify(data));req.end();});}
async function app(t,provider){const dir=temp(t),s=createApp({baseDir:dir,envKey:'',provider});await new Promise(r=>s.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>s.close(r)));return {s,dir};}
test('absent numeric fields are not free or zero duration',()=>{for(const v of [null,undefined,[],{},'', ' ',false,'NaN',-1])assert.equal(number(v),null);assert.equal(number('0'),0);});
test('invalid coordinates and dates fail clearly',()=>{for(const v of ['x,y','181,1','1,99','1,2&key=bad'])assert.throws(()=>coords(v));for(const v of ['2026-02-30T12:00','2026-09-22T25:00','2026-1-1'])assert.throws(()=>localTime(v));assert.equal(new Date(localTime('2026-09-22T23:30')).toISOString(),'2026-09-22T15:30:00.000Z');});
test('validates return order, horizon, citycode, unselected points',()=>{assert.throws(()=>options({...input(),returnAt:'2099-09-23T22:00'}));assert.throws(()=>options({...input(),returnAt:'2099-10-23T22:00'}));assert.throws(()=>options({...input(),origin:null}));assert.throws(()=>options({...input(),origin:{...origin,citycode:''}}));assert.doesNotThrow(()=>options({...input(),origin:null,destination:null},{resolved:false}));});
test('bus alternatives are not double counted, walking stays a leg',()=>{const n=normalizeTransit({cost:{duration:'900',transit_fee:'2'},segments:[{walking:{distance:'40',duration:'40'},bus:{buslines:[{name:'第一候选',duration:'800'},{name:'第二候选',duration:'900'}]}}]},0);assert.equal(n.legs.length,2);assert.equal(n.legs[1].name,'第一候选');assert.deepEqual(n.legs[1].alternatives,['第二候选']);assert.equal(n.duration,900);});
test('missing fare and duration remain null',()=>{const n=normalizeTransit({cost:{duration:[],transit_fee:[]},segments:[]},0);assert.equal(n.duration,null);assert.equal(n.reportedFare,null);assert.equal(n.fareComplete,false);});
test('rail seats are preserved; aggregate is not certified as total price',()=>{const n=normalizeTransit({cost:{duration:'7200',transit_fee:'10'},segments:[{railway:{steps:[{trip:'G_TEST',time:'6000',departure_stop:{time:'23:50',name:'甲站'},arrival_stop:{time:'25:00',name:'乙站'},spaces:[{code:'O',cost:'80'}]}]}}]},0);assert.equal(n.reportedFare,10);assert.equal(n.fareComplete,false);assert.equal(n.legs[0].arrivalTime,'25:00');assert.equal(n.legs[0].seats[0].price,80);});
test('API key missing fails before fetch',async()=>{let count=0;const a=new Amap({getKey:()=>'',fetcher:async()=>{count++;throw Error('must not run')}});await assert.rejects(()=>a.routes(origin,destination,input().departure),{code:'NOT_CONFIGURED'});assert.equal(count,0);});
test('V5 request carries dynamic endpoints, cities, date and local time',async()=>{let seen;const a=new Amap({getKey:()=> 'test-only-key',interval:0,fetcher:async url=>{seen??=url;return response(fixture)}});const r=await a.routes(origin,destination,input().departure);assert.equal(seen.pathname,'/v5/direction/transit/integrated');assert.equal(seen.searchParams.get('city2'),'022');assert.equal(seen.searchParams.get('time'),'23-00');assert.equal(seen.searchParams.get('date'),'2099-09-23');assert.equal(r.routes[0].duration,7200);assert.ok(!JSON.stringify(r).includes('test-only-key'));});
test('cache preserves query timestamp, expires and does not allow consumer mutation',async()=>{let now=0,count=0;const a=new Amap({getKey:()=> 'test',now:()=>now,interval:0,fetcher:async()=>{count++;return response(structuredClone(fixture))}});let r=await a.routes(origin,destination,input().departure);r.routes[0].duration=0;now=100;const cached=await a.routes(origin,destination,input().departure);assert.equal(count,1);assert.equal(cached.cached,true);assert.equal(cached.routes[0].duration,7200);assert.equal(cached.fetchedAt,'1970-01-01T00:00:00.000Z');now=21600000;await a.routes(origin,destination,input().departure);assert.equal(count,2);});
test('queued visitors recheck only a matching cache entry that is still fresh after their turn',async t=>{
  const ttl=21600000;
  for(const scenario of [
    {name:'shared cache',calls:1},
    {name:'one millisecond before expiry',age:ttl-1,calls:1},
    {name:'exact expiry',age:ttl,calls:2},
    {name:'isolated caches',isolated:true,calls:2},
    {name:'first answer arrives too late',late:true,calls:2},
    {name:'different strategy',strategy:'5',calls:2},
  ])await t.test(scenario.name,async()=>{
    const started=Promise.withResolvers(),finish=Promise.withResolvers(),waiting=Promise.withResolvers(),release=Promise.withResolvers();
    let now=0,calls=0;
    const cache=new Map(),shared={};
    const fetcher=async()=>{if(++calls===1){started.resolve();await finish.promise;}return response(structuredClone(fixture));};
    const make=cache=>new Amap({getKey:()=>'test',now:()=>now,interval:0,cache,shared,fetcher});
    const first=make(cache),second=make(scenario.isolated?new Map():cache),turn=second.turn.bind(second);
    second.turn=async path=>{await turn(path);waiting.resolve();await release.promise;};
    const a=first.routes(origin,destination,input().departure);
    await started.promise;
    const b=second.routes(origin,destination,input().departure,{strategy:scenario.strategy||'8'});
    await waiting.promise;
    let answer,other;
    if(scenario.late){release.resolve();other=await b;finish.resolve();answer=await a;}
    else{finish.resolve();answer=await a;answer.routes[0].duration=0;now=scenario.age||0;release.resolve();other=await b;}
    assert.equal(calls,scenario.calls);
    assert.equal(other.routes[0].duration,7200,'a consumer must not mutate the shared cached value');
    if(scenario.calls===1){
      assert.equal(other.cached,true);assert.equal(other.fetchedAt,answer.fetchedAt);
      assert.equal([...cache.values()][0].at,0,'a queued hit must not renew the TTL');
      other.routes[0].duration=1;
      assert.equal((await make(cache).routes(origin,destination,input().departure)).routes[0].duration,7200);
    }
  });
});
test('same-instance queued duplicates reuse the answer after the first work completes',async()=>{
  const started=Promise.withResolvers(),finish=Promise.withResolvers();let calls=0;
  const a=new Amap({getKey:()=>'test',interval:0,fetcher:async()=>{calls++;started.resolve();await finish.promise;return response(structuredClone(fixture));}});
  const first=a.routes(origin,destination,input().departure);await started.promise;
  const second=a.routes(origin,destination,input().departure);finish.resolve();
  const [fresh,cached]=await Promise.all([first,second]);
  assert.equal(calls,1);assert.equal(cached.cached,true);assert.equal(cached.fetchedAt,fresh.fetchedAt);
});
test('a peer filling the cache during BUSY retries does not change an already-started failure',async()=>{
  const cache=new Map(),shared={};let calls=0,turns=0;
  const peer=new Amap({getKey:()=>'test',interval:0,cache,shared,fetcher:async()=>response(structuredClone(fixture))});
  const a=new Amap({getKey:()=>'test',interval:0,cache,shared,fetcher:async()=>{calls++;return response({status:'0',infocode:'10021'});}}),turn=a.turn.bind(a);
  a.turn=async path=>{await turn(path);if(++turns===2)await peer.routes(origin,destination,input().departure);};
  await assert.rejects(()=>a.routes(origin,destination,input().departure),{code:'PROVIDER_BUSY',status:503});
  assert.equal(calls,6);assert.equal(cache.size,1);
});
test('provider auth, limits and network errors are distinct and redact URLs',async()=>{for(const [infocode,code]of [['10001','PROVIDER_AUTH'],['10003','PROVIDER_LIMIT'],['20000','PROVIDER_ERROR']]){const a=new Amap({getKey:()=> 'secret',interval:0,fetcher:async()=>response({status:'0',infocode})});await assert.rejects(()=>a.search('北京'),e=>e.code===code&&!e.message.includes('secret'));}const a=new Amap({getKey:()=> 'secret',fetcher:async()=>{throw Error('https://secret')}});await assert.rejects(()=>a.search('北京'),e=>e.code==='UPSTREAM_UNAVAILABLE'&&!e.message.includes('secret'));});
test('GPS is converted before reverse geocoding',async()=>{const paths=[];const a=new Amap({getKey:()=> 'test',interval:0,fetcher:async url=>{paths.push(url);return response(url.pathname.includes('convert')?{status:'1',locations:'116.410000,39.910000'}:{status:'1',regeocode:{formatted_address:'地点',addressComponent:{citycode:'010',adcode:'110101'}}});}});const p=await a.locate(origin.location,true);assert.equal(paths[1].searchParams.get('location'),'116.410000,39.910000');assert.equal(p.citycode,'010');});
test('HTTP leg evaluates one place without storing anything on the server; old endpoints are gone',async t=>{let calls=0;const provider={routes:async(o,d,time,{strategy}={})=>{calls++;return {routes:[{...normalizeTransit(fixture.route.transits[0],0),strategy}],fetchedAt:new Date().toISOString(),departure:time,origin:o,destination:d,strategy};},driving:async()=>({duration:99999,tolls:0})};const {s,dir}=await app(t,provider);const r=await call(s,'/api/leg',{method:'POST',data:{input:input(),spot:destination}});assert.equal(r.status,200);assert.equal(r.body.leg.fastest,'transit');assert.ok(calls>=1);assert.equal(fs.existsSync(path.join(dir,'data')),false);for(const old of ['/api/trips','/api/query','/api/candidates'])assert.equal((await call(s,old,{method:'POST',data:input()})).status,404);});
test('HTTP rejects cross-origin, DNS rebinding and private-file exposure',async t=>{const {s}=await app(t);assert.equal((await call(s,'/api/status',{headers:{origin:'https://evil.invalid'}})).status,403);assert.equal((await call(s,'/api/status',{headers:{host:'evil.invalid'}})).status,403);assert.equal((await call(s,'/.env')).status,404);assert.equal((await call(s,'/data/trips.json')).status,404);assert.equal((await call(s,'/',{headers:{host:'evil.invalid'}})).status,404);});
test('HTTP missing key has actionable error, not pretend empty search',async t=>{const {s}=await app(t);assert.equal((await call(s,'/api/status')).body.configured,false);const r=await call(s,'/api/places?q='+encodeURIComponent('北京南站'));assert.equal(r.status,503);assert.equal(r.body.error.code,'NOT_CONFIGURED');});
test('taxi coverage and empty segments do not certify a budget',()=>{const taxi=normalizeTransit({cost:{duration:'5000',transit_fee:'30'},segments:[{taxi:{distance:'3000',price:[]}}]},0);assert.equal(taxi.fareComplete,false);const empty=normalizeTransit({cost:{duration:'0',transit_fee:'0'},segments:[]},0);assert.equal(empty.fareComplete,false);});
test('a provider quota error is reported, not turned into an empty success',async t=>{let calls=0;const provider={routes:async()=>{calls++;const {AppError}=await import('../lib/amap.mjs');throw new AppError('额度用完','PROVIDER_LIMIT',502);}};const {s}=await app(t,provider);const r=await call(s,'/api/leg',{method:'POST',data:{input:{...input(),mode:'discover'},spot:destination}});assert.equal(r.status,502);assert.equal(r.body.error.code,'PROVIDER_LIMIT');assert.equal(calls,1);});
test('the public build has no endpoint that writes server configuration',async t=>{const {s,dir}=await app(t,{cache:new Map()});fs.writeFileSync(path.join(dir,'.env'),'OTHER_SETTING=keep\n');const r=await call(s,'/api/settings',{method:'POST',data:{key:'A'.repeat(32)}});assert.equal(r.status,404);assert.equal(fs.readFileSync(path.join(dir,'.env'),'utf8'),'OTHER_SETTING=keep\n');});
test('real POI schema without citycode remains selectable for reverse geocoding',async()=>{const a=new Amap({getKey:()=> 'test',interval:0,fetcher:async()=>response({status:'1',pois:[{name:'北京南站',location:'116.378517,39.865246',cityname:'北京市',pname:'北京市',adname:'丰台区',address:'永外大街车站路12号'}]})});const r=await a.search('北京南站');assert.equal(r.points.length,1);assert.equal(r.points[0].name,'北京南站');assert.equal(r.points[0].citycode,'');});
test('real V5 nested polyline objects survive normalization for walking and buses',()=>{const n=normalizeTransit({cost:{duration:'600',transit_fee:'2'},segments:[{walking:{distance:'50',cost:{duration:'60'},steps:[{polyline:{polyline:'116.1,39.1;116.2,39.2'}}]},bus:{buslines:[{name:'实测结构',cost:{duration:'540'},polyline:{polyline:'116.2,39.2;116.3,39.3'},bus_time_tips:'下一班车明天06:30发出'}]}}]},0);assert.equal(n.legs[0].path.length,2);assert.equal(n.legs[1].path.length,2);assert.equal(n.legs[1].serviceNote,'下一班车明天06:30发出');assert.equal(n.legs[1].duration,540);});
test('shared server code avoids fetch options that Cloudflare Workers reject; redirects still fail closed',async()=>{
  for(const f of fs.readdirSync(new URL('../lib/',import.meta.url)))assert.ok(!fs.readFileSync(new URL('../lib/'+f,import.meta.url),'utf8').includes("redirect:'error'"),`${f}: use redirect:'manual' and treat non-2xx as failure`);
  const a=new Amap({getKey:()=>'test',interval:0,fetcher:async(u,o)=>{assert.equal(o.redirect,'manual');return {ok:false,status:302,json:async()=>({})};}});
  await assert.rejects(()=>a.search('北京南站'),{code:'UPSTREAM_UNAVAILABLE'});
});
// Regression 2026-12-10: Workers throw "Illegal invocation" when the global fetch is stored and called as this.fetcher().
test('provider clients never store the bare global fetch as a method',()=>{
  for(const f of fs.readdirSync(new URL('../lib/',import.meta.url)))assert.ok(!/fetcher\s*=\s*fetch\b/.test(fs.readFileSync(new URL('../lib/'+f,import.meta.url),'utf8')),`${f}: default to fetcher=(...a)=>fetch(...a)`);
});
test('transit tries no-metro and least-walking strategies, then a morning probe, and labels it',async()=>{
  const {transit}=await import('../lib/amap.mjs');const seen=[];
  const busOnly={status:'1',route:{transits:[{cost:{duration:'24000',transit_fee:'60'},segments:[{bus:{buslines:[{name:'城际大巴',duration:'24000'}]}}]}]}};
  const railFix={status:'1',route:{transits:[{cost:{duration:'5760',transit_fee:'54'},segments:[{railway:{trip:'C2002',time:'1800'}}]}]}};
  const a=new Amap({getKey:()=>'test',interval:0,fetcher:async u=>{const q=new URL(u).searchParams;seen.push(q.get('strategy')+'@'+q.get('time'));return response(q.get('time')==='08-00'?railFix:busOnly);}});
  const r=await transit(a,destination,origin,'2099-09-25T18:00');
  assert.deepEqual(seen,['8@18-00','5@18-00','3@18-00','8@08-00']);assert.equal(r.railProbe,true);assert.equal(r.routes[0].hasRail,true);assert.match(r.routes[0].warnings[0],/12306/);
  seen.length=0;const fast=new Amap({getKey:()=>'test',interval:0,fetcher:async u=>{const q=new URL(u).searchParams;seen.push(q.get('strategy'));return response(q.get('strategy')==='5'?railFix:busOnly);}});
  const f=await transit(fast,origin,{...destination,location:'121.47,31.23'},'2099-09-25T08:00');assert.deepEqual(seen,['8','5']);assert.equal(f.strategy,'5');assert.equal(f.routes[0].hasRail,true);
  seen.length=0;await transit(fast,origin,{...destination,location:'121.47,31.23'},'2099-09-25T18:00',{first:'5',only:true});assert.deepEqual(seen,['5']);
});
test('C7: same-segment taxi to rail departure station comes before the train',()=>{
  const r=normalizeTransit({cost:{duration:8000},segments:[{taxi:{distance:2000,drivetime:900,startname:'丹霞山',endname:'韶关'},railway:{trip:'G22',time:3000,departure_stop:{name:'韶关'},arrival_stop:{name:'广州南'}}}]},0);
  assert.deepEqual(r.legs.map(l=>l.mode),['出租车','铁路']);
  const after=normalizeTransit({segments:[{taxi:{distance:2000,endname:'景区'},railway:{trip:'G22',departure_stop:{name:'韶关'}}}]},0);assert.deepEqual(after.legs.map(l=>l.mode),['铁路','出租车']);
});
test('C7: bus segments retain provider type',()=>{
  const r=normalizeTransit({segments:[{bus:{buslines:[{name:'公交线路',type:'普通公交'}]}}]},0);assert.equal(r.legs[0].type,'普通公交');
});
