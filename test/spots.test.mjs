import test from 'node:test';
import assert from 'node:assert/strict';
import {Amap,AppError,normalizeTransit,distance} from '../lib/amap.mjs';
import {JUNK,scoreSpot,toSpot,verifySpot,findSpots} from '../lib/spots.mjs';
import {evaluateSpot,returnLeg,isFatal} from '../lib/legs.mjs';

const origin={name:'起点',location:'116.4,39.9',citycode:'010',adcode:'110101'};
const cityPoint={name:'无锡市',location:'120.3,31.5',citycode:'0510',adcode:'320200'};
const poi=(extra={})=>({id:'p1',name:'灵山大佛',location:'120.2,31.4',address:'景点路',cityname:'无锡市',citycode:'0510',adcode:'320200',type:'风景名胜',typecode:'110000',rating:4.7,level:'5A',photos:[],opentime:'08:00-17:00',tags:['5A景区'],...extra});
const spot=toSpot(poi()),station={...cityPoint,name:'无锡站',location:'120.3,31.6'};
const input={origin,departure:'2099-09-26T14:00',returnAt:'2099-09-27T18:00',maxHours:2,bufferMinutes:30};
const styles={test:{keywords:'测试关键字',types:'测试类型'}};
const rail=(duration,extra={})=>({...normalizeTransit({cost:{duration,transit_fee:60},segments:[{railway:{trip:'G1',time:duration}}]},0),...extra});
const bus=(duration,extra={})=>({...normalizeTransit({cost:{duration,transit_fee:10},segments:[{bus:{buslines:[{name:'公交'}]}}]},0),...extra});
function fake({routes=()=>[],drive=()=>null}={}) {
  return {calls:[],active:0,async routes(from,to,time,{strategy}={}){
    assert.equal(this.active++,0);this.calls.push({kind:'transit',from,to,time,strategy});
    try{return {strategy,routes:(await routes(from,to,time,strategy)).map(r=>({...r,strategy}))};}finally{this.active--;}
  },async driving(from,to){
    assert.equal(this.active++,0);this.calls.push({kind:'drive',from,to});
    try{return await drive(from,to);}finally{this.active--;}
  }};
}
function places(pois){return {calls:[],async placeText(args){this.calls.push(args);return {pois};},async cityByName(){return cityPoint;}};}
const failure=code=>new AppError('test',code,502);

test('placeText uses V5 parameters, normalizes business fields and keeps three HTTPS photos',async()=>{
  let seen;
  const a=new Amap({getKey:()=>'fake',interval:0,fetcher:async url=>{seen=url;return {ok:true,json:async()=>({status:'1',pois:[{id:'1',name:'景点',location:'120,31',type:'风景名胜;国家级景点',typecode:'110000',business:{rating:'4.7',keytag:'4A景区;世界遗产',rectag:'5A景区',opentime_today:'今天',opentime_week:'每周'},photos:[{url:'http://example.com/a'},{url:'ftp://example.com/b'},{url:'https://example.com/c'},{url:'bad'},{url:'https://example.com/d'},{url:'https://example.com/e'}]}]})};}});
  const r=await a.placeText({keywords:'景点',types:'11',region:'无锡',cityLimit:false,pageSize:20,page:2}),p=r.pois[0];
  assert.equal(seen.pathname,'/v5/place/text');
  for(const [key,value] of Object.entries({keywords:'景点',types:'11',region:'无锡',city_limit:'false',page_size:'20',page_num:'2',show_fields:'business,photos'}))assert.equal(seen.searchParams.get(key),value);
  assert.equal(p.level,'5A');assert.equal(p.rating,4.7);assert.equal(p.opentime,'今天');
  assert.deepEqual(p.tags,['4A景区','世界遗产','5A景区']);assert.deepEqual(p.photos,['https://example.com/a','https://example.com/c','https://example.com/d']);assert.ok(r.fetchedAt);
});

test('placeText recognizes every level in priority order and falls back to weekly hours',async()=>{
  const labels=['5A世界遗产国家级4A省级','世界遗产国家级4A省级','国家级4A省级','4A省级','省级','普通'];
  const a=new Amap({getKey:()=>'fake',interval:0,fetcher:async()=>({ok:true,json:async()=>({status:'1',pois:labels.map(type=>({type,business:{opentime_week:'每周'}}))})})});
  const {pois}=await a.placeText({types:'11'});
  assert.deepEqual(pois.map(p=>p.level),['5A','世界遗产','国家级','4A','省级',null]);assert.ok(pois.every(p=>p.opentime==='每周'));
});

test('placeText supplies empty fields and null ratings without throwing',async()=>{
  const a=new Amap({getKey:()=>'fake',interval:0,fetcher:async()=>({ok:true,json:async()=>({status:'1',pois:[{},null,{name:[],citycode:[],business:{rating:'bad'},photos:[null,{}]}]})})});
  const {pois}=await a.placeText({keywords:'景点'});
  assert.deepEqual(pois[0],{id:'',name:'',location:'',address:'',cityname:'',citycode:'',adcode:'',type:'',typecode:'',rating:null,level:null,tags:[],opentime:'',photos:[]});assert.deepEqual(pois[1],pois[0]);assert.deepEqual(pois[2],pois[0]);
});

test('placeText requires a keyword or type, caches seven days and isolates mutations',async()=>{
  let now=0,calls=0;const a=new Amap({getKey:()=>'fake',now:()=>now,interval:0,fetcher:async()=>{calls++;return {ok:true,json:async()=>({status:'1',pois:[{name:'景点'}]})};}});
  await assert.rejects(()=>a.placeText(),AppError);await assert.rejects(()=>a.placeText({keywords:' ',types:' '}),AppError);assert.equal(calls,0);
  const first=await a.placeText({keywords:'景点'});first.pois[0].name='变更';now=604799999;
  const hit=await a.placeText({keywords:'景点'});assert.equal(hit.pois[0].name,'景点');assert.equal(hit.fetchedAt,first.fetchedAt);assert.equal(calls,1);
  now=604800000;await a.placeText({keywords:'景点'});assert.equal(calls,2);
});

test('placeText drops malformed and relative HTTPS photo strings',async()=>{
  const a=new Amap({getKey:()=>'fake',interval:0,fetcher:async()=>({ok:true,json:async()=>({status:'1',pois:[{photos:[{url:'https:relative'},{url:'https://'},{url:'//example.com/a'},{url:'https://example.com/a'}]}]})})});
  const {pois}=await a.placeText({keywords:'景点'});assert.deepEqual(pois[0].photos,['https://example.com/a']);
});

test('toSpot fills city codes and rejects invalid coordinates',()=>{
  const p=toSpot(poi({cityname:'',citycode:'',adcode:''}),cityPoint);
  assert.equal(p.city,'无锡市');assert.equal(p.citycode,'0510');assert.equal(p.adcode,'320200');assert.equal(p.location,'120.200000,31.400000');assert.equal(p.source,'amap');
  assert.equal(toSpot(poi({location:'181,31'})),null);assert.equal(toSpot(poi({location:''})),null);
  const known=toSpot(poi({citycode:'999',adcode:'999999'}),cityPoint);assert.equal(known.citycode,'999');assert.equal(known.adcode,'999999');
});

test('scoreSpot ranks level tags first, World Heritage typecode next, rating last',()=>{
  for(const [level,weight] of [[null,0],['5A',3],['世界遗产',3],['国家级',1.5],['4A',2],['省级',1]])assert.equal(scoreSpot({level,rating:null}),weight+0.8);
  assert.equal(scoreSpot({level:null,tags:['3A景区'],rating:5}),2);assert.equal(scoreSpot({level:'5A',typecode:'110201',rating:5}),5);
  assert.ok(scoreSpot(poi({level:'5A',rating:4.3}))>scoreSpot(poi({level:'4A',rating:4.9})));
});

test('verifySpot matches a POI and fills missing city information',async()=>{
  const a=places([poi({cityname:'',citycode:'',adcode:''})]),r=await verifySpot(a,{name:'灵山大佛',city:'无锡'});
  assert.equal(r.name,'灵山大佛');assert.equal(r.city,'无锡市');assert.equal(r.citycode,'0510');assert.deepEqual(a.calls,[{keywords:'灵山大佛',region:'无锡',pageSize:5}]);
});

test('verifySpot matches names with different scenic suffixes in either direction',async()=>{
  for(const [name,candidate] of [['灵山旅游区','灵山风景名胜区'],['灵山风景区','灵山景区'],['灵山大佛','灵山大佛景区'],['灵山大佛景区','灵山大佛']])assert.ok(await verifySpot(places([poi({name:candidate})]),{name,city:'无锡'}));
});

test('verifySpot excludes junk, unrelated types, mismatched names and invalid locations',async()=>{
  const a=places([poi({name:'灵山大佛停车场'}),poi({name:'灵山大佛',typecode:'050000'}),poi({name:'其他景点'}),poi({location:'bad'}),poi()]);
  const r=await verifySpot(a,{name:'灵山大佛',city:'无锡'});assert.equal(r.name,'灵山大佛');assert.equal(r.typecode,'110000');
  assert.equal(await verifySpot(places([poi({name:'灵山大佛游客中心'})]),{name:'灵山大佛',city:'无锡'}),null);
  assert.ok(JUNK.test('售票处'));
});

test('verifySpot accepts cultural POIs and food streets without scenic typecodes',async()=>{
  for(const p of [poi({name:'博物馆',typecode:'140000'}),poi({name:'美食街',typecode:'050000'}),poi({name:'江南古城',typecode:''}),poi({name:'江南古镇',typecode:''})])assert.ok(await verifySpot(places([p]),{name:p.name,city:'无锡'}));
});

test('verifySpot returns null for no results and ordinary provider errors',async()=>{
  assert.equal(await verifySpot(places([]),{name:'灵山',city:'无锡'}),null);
  assert.equal(await verifySpot({placeText:async()=>{throw failure('UPSTREAM_UNAVAILABLE');}},{name:'灵山',city:'无锡'}),null);
  assert.equal(await verifySpot(places([poi()]),{name:'景区',city:'无锡'}),null);
});

test('findSpots uses supplied style config, drops junk, low ratings, sub-spots and unrelated names, then ranks',async()=>{
  const a=places([poi({name:'普通',level:null,rating:4.9}),poi({name:'重点',rating:4.1}),poi({name:'重点',rating:4.9}),poi({name:'排除'}),poi({name:'灵山停车场'}),poi({name:'坏坐标',location:'bad'}),poi({name:'国家景点',level:'国家级',rating:4.5})]);
  const r=await findSpots(a,{city:'无锡',style:'test',styles,limit:2,exclude:['排除']});
  assert.deepEqual(r.map(p=>p.name),['重点','国家景点']);assert.equal(r[0].rating,4.9);assert.deepEqual(a.calls,[{keywords:'测试关键字',types:'测试类型',region:'无锡',pageSize:25}]);
  const b=places([poi({name:'灵山胜境'}),poi({name:'灵山胜境-灵山大佛'}),poi({name:'太湖鼋头渚',level:'5A'}),poi({name:'惠山古镇',level:'5A'})]);
  const towns=await findSpots(b,{city:'无锡',style:'town',styles:{town:{keywords:'古镇',types:'110000',must:/古镇/}}});
  assert.deepEqual(towns.map(p=>p.name),['惠山古镇']);
  const all=await findSpots(b,{city:'无锡',style:'test',styles,limit:5});assert.ok(!all.some(p=>p.name==='灵山胜境-灵山大佛'));
});

test('findSpots defaults to three, skips invalid coordinates, and handles empty configuration and ordinary errors',async()=>{
  const a=places(Array.from({length:5},(_,i)=>poi({name:'景点'+i,citycode:'',adcode:''})));
  const r=await findSpots(a,{city:'无锡',style:'test',styles});assert.equal(r.length,3);assert.ok(r.every(p=>p.citycode==='0510'));
  assert.deepEqual(await findSpots(a,{city:'无锡',style:'unknown',styles}),[]);assert.deepEqual(await findSpots(a,{city:'无锡',style:'test',styles,limit:0}),[]);assert.equal(a.calls.length,1);
  assert.deepEqual(await findSpots({placeText:async()=>{throw Error('down');}},{city:'无锡',style:'test',styles}),[]);
});

for(const code of ['NOT_CONFIGURED','PROVIDER_AUTH','PROVIDER_LIMIT'])test('spot queries rethrow the original fatal error: '+code,async()=>{
  const e=failure(code),a={placeText:async()=>{throw e;}};
  await assert.rejects(()=>verifySpot(a,{name:'灵山',city:'无锡'}),x=>x===e);
  await assert.rejects(()=>findSpots(a,{city:'无锡',style:'test',styles}),x=>x===e);
  const b=places([poi({citycode:''})]);b.cityByName=async()=>{throw e;};
  await assert.rejects(()=>verifySpot(b,{name:'灵山',city:'无锡'}),x=>x===e);
  await assert.rejects(()=>findSpots(b,{city:'无锡',style:'test',styles}),x=>x===e);
});

test('evaluateSpot uses direct high-speed rail, the winning fare and three detail routes',async()=>{
  const a=fake({routes:()=>[rail(1200),bus(5000),bus(6000),bus(7000)],drive:()=>({duration:8000,tolls:30,distance:40000})});
  const r=await evaluateSpot(a,input,spot);assert.equal(r.fastest,'transit');assert.equal(r.fastSeconds,3000);assert.equal(r.fits,true);assert.equal(r.spot,spot);assert.equal(r.straightKm,Math.round(distance(origin.location,spot.location)));
  assert.deepEqual({...r.transit,routes:[]},{seconds:3000,via:'direct',reference:true,rail:true,strategy:'8',station:null,railSeconds:null,transferSeconds:null,fare:60,routes:[]});assert.equal(r.transit.routes.length,3);
  assert.deepEqual(r.drive,{seconds:9800,rawSeconds:8000,tolls:30,km:40});
});

test('evaluateSpot tries station rail plus driving when direct has no rail',async()=>{
  const a=fake({routes:(o,d)=>d.name===station.name?[rail(1800)]:[bus(10000)],drive:o=>({duration:o.name===station.name?900:10000,tolls:10})});
  const r=await evaluateSpot(a,input,spot,{station});assert.equal(r.transit.via,'station');assert.equal(r.transit.seconds,5100);assert.equal(r.transit.railSeconds,1800);assert.equal(r.transit.transferSeconds,1500);assert.equal(r.transit.fare,60);assert.deepEqual(r.transit.station,{name:station.name,location:station.location});assert.equal(r.transit.routes[0].duration,1800);
  assert.ok(a.calls.length<=12);assert.equal(a.calls.filter(c=>c.kind==='drive').length,2);
});

test('evaluateSpot replaces a slow last mile after the AMap rail arrival with driving from that stop',async()=>{
  const railThenBus=normalizeTransit({cost:{duration:7000,transit_fee:60},segments:[{railway:{trip:'G1',time:3000,arrival_stop:{name:'无锡',location:'120.3 31.6'}}},{bus:{buslines:[{name:'公交',duration:3000}]}}]},0);
  assert.equal(railThenBus.legs[0].toLocation,'120.3,31.6');
  const a=fake({routes:(o,d)=>d.name==='无锡站'?[rail(2000)]:[railThenBus],drive:o=>({duration:o.name==='无锡站'?900:20000})});
  const r=await evaluateSpot(a,input,spot,{station:null});
  assert.equal(r.transit.via,'station');assert.equal(r.transit.station.name,'无锡站');assert.equal(r.transit.railSeconds,2000,'fastest train to the stop beats the slow direct one');assert.equal(r.transit.transferSeconds,1500);assert.equal(r.transit.seconds,5300);
  assert.ok(a.calls.filter(c=>c.kind==='transit'&&c.to.name==='无锡站').length>=1);assert.ok(a.calls.length<=12);
});

test('evaluateSpot tries a nearby station when direct transit has no rail',async()=>{
  const near={...station,location:spot.location};
  const a=fake({routes:(o,d)=>[d.name===near.name?rail(1000):bus(10000)],drive:o=>o.name===near.name?{duration:100}:null});
  const r=await evaluateSpot(a,input,spot,{station:near});assert.equal(r.transit.via,'station');assert.equal(r.transit.seconds,3500);
});

test('evaluateSpot keeps faster direct transit and avoids nearby station queries when rail exists',async()=>{
  const a=fake({routes:(o,d)=>[rail(d.name===station.name?6000:1200)],drive:()=>({duration:2000})});
  assert.equal((await evaluateSpot(a,input,spot,{station})).transit.via,'direct');
  const b=fake({routes:()=>[rail(1200)]});await evaluateSpot(b,input,spot,{station:{...station,location:spot.location}});
  assert.equal(b.calls.filter(c=>c.kind==='transit').length,1);assert.equal(b.calls.filter(c=>c.kind==='drive').length,1);
});

test('evaluateSpot chooses faster driving and counts buffer against the one-way limit',async()=>{
  const a=fake({routes:()=>[rail(7200)],drive:()=>({duration:6000,tolls:20})});
  const r=await evaluateSpot(a,input,spot);assert.equal(r.fastest,'drive');assert.equal(r.fastSeconds,7800);assert.equal(r.fits,false);assert.equal(r.drive.rawSeconds,6000);
  const boundary=await evaluateSpot(fake({drive:()=>({duration:5400})}),input,spot);assert.equal(boundary.fastSeconds,7200);assert.equal(boundary.fits,true);
});

test('evaluateSpot returns null routes and fits false when all options are absent',async()=>{
  const r=await evaluateSpot(fake(),input,spot,{station});assert.equal(r.fastest,null);assert.equal(r.fastSeconds,null);assert.equal(r.fits,false);assert.equal(r.transit,null);assert.equal(r.drive,null);
});

test('evaluateSpot preserves other options when a nonfatal transit or transfer fails',async()=>{
  const a=fake({routes:()=>{throw Error('down');},drive:()=>({duration:100})});
  assert.equal((await evaluateSpot(a,input,spot)).fastest,'drive');
  const b=fake({routes:(o,d)=>[d.name===station.name?rail(100):bus(5000)],drive:o=>{if(o.name===station.name)throw Error('transfer down');return null;}});
  assert.equal((await evaluateSpot(b,input,spot,{station})).transit.via,'direct');
  const c=fake({routes:()=>[rail(100)],drive:()=>{throw Error('drive down');}});assert.equal((await evaluateSpot(c,input,spot)).drive,null);
});

test('evaluateSpot tolerates missing durations and retains faster non-rail direct routes',async()=>{
  const a=fake({routes:()=>[rail(null),bus(2000)],drive:()=>({duration:null})});
  const r=await evaluateSpot(a,input,spot);assert.equal(r.transit.rail,false);assert.equal(r.transit.reference,false);assert.equal(r.transit.seconds,3800);assert.equal(r.transit.fare,10);assert.equal(r.drive,null);
  const b=fake({routes:()=>[rail(3000),bus(1000)]});assert.equal((await evaluateSpot(b,input,spot)).transit.rail,false);
});

test('evaluateSpot is sequential and stays below twelve calls even at the longest rail search',async()=>{
  const a=fake({routes:(o,d,t)=>d.name===station.name&&t.endsWith('08:00')?[rail(8000)]:[bus(30000)],drive:()=>({duration:1000})});
  const r=await evaluateSpot(a,input,spot,{station});assert.equal(a.calls.filter(c=>c.kind==='transit').length,8);assert.equal(a.calls.filter(c=>c.kind==='drive').length,2);assert.equal(a.calls.length,10);assert.equal(r.transit.via,'station');
});

test('returnLeg queries the given strategy once, even without rail in an afternoon query',async()=>{
  const a=fake({routes:()=>[bus(4000)]}),r=await returnLeg(a,input,spot,{strategy:'3'});
  assert.equal(a.calls.filter(c=>c.kind==='transit').length,1);assert.equal(a.calls[0].strategy,'3');assert.equal(a.calls[0].time,input.returnAt);assert.equal(a.calls[0].from,spot);assert.equal(a.calls[0].to,origin);
  assert.deepEqual({...r.transit,routes:[]},{seconds:5800,reference:false,rail:false,routes:[]});assert.equal(r.drive,null);
});

test('returnLeg via station includes its transfer and a separate reverse driving query',async()=>{
  const a=fake({routes:()=>[rail(1800)],drive:(o,d)=>({duration:o.name===station.name?900:5000,tolls:20})});
  const r=await returnLeg(a,input,spot,{strategy:'5',via:'station',station});
  assert.equal(a.calls[0].from,station);assert.equal(a.calls[0].to,origin);assert.equal(a.calls[0].strategy,'5');assert.equal(r.transit.seconds,5100);assert.equal(r.transit.rail,true);assert.equal(r.transit.reference,true);
  assert.equal(a.calls[1].from,station);assert.equal(a.calls[1].to,spot);assert.equal(a.calls[2].from,spot);assert.equal(a.calls[2].to,origin);assert.deepEqual(r.drive,{seconds:6800,tolls:20});assert.equal(a.calls.length,3);
});

test('returnLeg returns independent driving when transit or the station transfer is unavailable',async()=>{
  const a=fake({routes:()=>{throw Error('down');},drive:()=>({duration:500,tolls:0})});assert.deepEqual(await returnLeg(a,input,spot),{transit:null,drive:{seconds:2300,tolls:0}});
  const b=fake({routes:()=>[rail(100)],drive:o=>o.name===station.name?null:{duration:500}});assert.equal((await returnLeg(b,input,spot,{via:'station',station})).transit,null);
  const c=fake({drive:()=>({duration:0})});const r=await returnLeg(c,input,spot,{via:'station'});assert.equal(r.transit,null);assert.equal(r.drive.seconds,1800);assert.equal(c.calls.length,1);
  assert.deepEqual(await returnLeg(fake(),input,spot),{transit:null,drive:null});
});

test('V5 POIs flow through city fallback, outbound and single-query return using only an injected fetcher',async()=>{
  const requests=[];
  const a=new Amap({getKey:()=>'fake',interval:0,fetcher:async url=>{
    requests.push(url);let data;
    if(url.pathname==='/v5/place/text')data={pois:[{name:'灵山大佛',location:'120.2,31.4',typecode:'110000',business:{rating:'4.7',keytag:'5A景区'}}]};
    else if(url.pathname==='/v3/config/district')data={districts:[{districts:[{name:'江苏省',districts:[{name:'无锡市',center:'120.3,31.5',citycode:'0510',adcode:'320200'}]}]}]};
    else if(url.pathname==='/v5/direction/transit/integrated')data={route:{transits:[{cost:{duration:'1200',transit_fee:'60'},segments:[{railway:{trip:'G1',time:'1200'}}]}]}};
    else if(url.pathname==='/v5/direction/driving')data={route:{paths:[{cost:{duration:'6000',tolls:'20'},distance:'50000'}]}};
    else assert.fail('Unexpected provider endpoint: '+url.pathname);
    return {ok:true,json:async()=>({status:'1',...data})};
  }});
  const verified=await verifySpot(a,{name:'灵山大佛',city:'无锡'});assert.equal(verified.city,'无锡市');assert.equal(verified.citycode,'0510');assert.equal(verified.adcode,'320200');
  const out=await evaluateSpot(a,input,verified),back=await returnLeg(a,input,verified,{strategy:out.transit.strategy});
  assert.equal(out.fastSeconds,3000);assert.equal(out.fits,true);assert.equal(back.transit.seconds,3000);assert.equal(back.drive.seconds,7800);
  const transits=requests.filter(u=>u.pathname.includes('/transit/'));assert.equal(transits.length,2);assert.equal(transits[0].searchParams.get('city2'),'0510');assert.equal(transits[1].searchParams.get('city1'),'0510');
  assert.equal(transits[1].searchParams.get('time'),'18-00');assert.equal(transits[1].searchParams.get('date'),'2099-09-27');
});

for(const code of ['NOT_CONFIGURED','PROVIDER_AUTH','PROVIDER_LIMIT'])test('leg queries rethrow original fatal errors and stop further calls: '+code,async()=>{
  const e=failure(code);assert.equal(isFatal(e),true);assert.equal(isFatal({code}),false);assert.equal(isFatal(Error('down')),false);
  for(const fn of [evaluateSpot,returnLeg]){
    const a=fake({routes:()=>{throw e;}});await assert.rejects(()=>fn(a,input,spot),x=>x===e);assert.equal(a.calls.length,1);
    const b=fake({routes:()=>[rail(100)],drive:()=>{throw e;}});await assert.rejects(()=>fn(b,input,spot),x=>x===e);
    const c=fake({routes:(o,d)=>[d.name===spot.name?bus(20000):rail(100)],drive:o=>{if(o.name===station.name)throw e;return null;}});
    await assert.rejects(()=>fn(c,input,spot,{station,via:'station'}),x=>x===e);
  }
});
