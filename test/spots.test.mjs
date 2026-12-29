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
const scheduled=(duration,departureTime,arrivalTime)=>rail(duration,{legs:[{mode:'铁路',name:'G1',duration,departureTime,arrivalTime}]});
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
  const labels=['5A世界遗产4A','世界文化遗产4A','4A','4A','省级','普通'];
  const a=new Amap({getKey:()=>'fake',interval:0,fetcher:async()=>({ok:true,json:async()=>({status:'1',pois:labels.map(tag=>({type:'国家级景点',business:{keytag:tag,opentime_week:'每周'}}))})})});
  const {pois}=await a.placeText({types:'11'});
  assert.deepEqual(pois.map(p=>p.level),['5A','世界遗产','4A','4A',null,null]);assert.ok(pois.every(p=>p.opentime==='每周'));
});

test('placeText supplies empty fields and null ratings without throwing',async()=>{
  const a=new Amap({getKey:()=>'fake',interval:0,fetcher:async()=>({ok:true,json:async()=>({status:'1',pois:[{},null,{name:[],citycode:[],business:{rating:'bad'},photos:[null,{}]}]})})});
  const {pois}=await a.placeText({keywords:'景点'});
  assert.deepEqual(pois[0],{id:'',name:'',location:'',address:'',cityname:'',citycode:'',adcode:'',type:'',typecode:'',rating:null,level:null,rank:null,tags:[],opentime:'',photos:[]});assert.deepEqual(pois[1],pois[0]);assert.deepEqual(pois[2],pois[0]);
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
  for(const [level,weight] of [[null,0],['5A',3],['世界遗产',3],['4A',2]])assert.equal(scoreSpot({level,rating:null}),weight+0.8);
  for(const [rank,weight] of [['国家级',1.5],['省级',1]])assert.equal(scoreSpot({level:null,rank,rating:null}),weight+0.8);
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

// Food streets are often typed as shopping streets (0610xx) and named 路/里 rather than 街 (found in the 2026-12-10 audit).
test('verifySpot keeps food streets typed as shopping streets but still rejects restaurants',async()=>{
  for(const [name,typecode] of [['锦里','061000'],['宽窄巷子','061001'],['南锣鼓巷','190000']])assert.equal((await verifySpot(places([poi({name,typecode})]),{name,city:'成都'}))?.name,name);
  assert.equal(await verifySpot(places([poi({name:'锦里',typecode:'050000'})]),{name:'锦里',city:'成都'}),null);
});

test('verifySpot excludes junk, unrelated types, mismatched names and invalid locations',async()=>{
  const a=places([poi({name:'灵山大佛停车场'}),poi({name:'灵山大佛',typecode:'050000'}),poi({name:'其他景点'}),poi({location:'bad'}),poi()]);
  const r=await verifySpot(a,{name:'灵山大佛',city:'无锡'});assert.equal(r.name,'灵山大佛');assert.equal(r.typecode,'110000');
  assert.equal(await verifySpot(places([poi({name:'灵山大佛游客中心'})]),{name:'灵山大佛',city:'无锡'}),null);
  assert.ok(JUNK.test('售票处'));
});

test('verifySpot accepts cultural POIs and food streets without scenic typecodes',async()=>{
  for(const p of [poi({name:'博物馆',typecode:'140100'}),poi({name:'美食街',typecode:'050000'}),poi({name:'江南古城',typecode:''}),poi({name:'江南古镇',typecode:''})])assert.ok(await verifySpot(places([p]),{name:p.name,city:'无锡'}));
  // Schools, training centres and driving schools are 14xx too (Gemini review 2026-12-11).
  for(const p of [poi({name:'无锡中学',typecode:'141202'}),poi({name:'无锡驾校',typecode:'141500'})])assert.equal(await verifySpot(places([p]),{name:p.name,city:'无锡'}),null);
});

test('verifySpot returns null for no results and ordinary provider errors',async()=>{
  assert.equal(await verifySpot(places([]),{name:'灵山',city:'无锡'}),null);
  assert.equal(await verifySpot({placeText:async()=>{throw failure('UPSTREAM_UNAVAILABLE');}},{name:'灵山',city:'无锡'}),null);
  assert.equal(await verifySpot(places([poi()]),{name:'景区',city:'无锡'}),null);
});

test('findSpots uses supplied style config, drops junk, low ratings, sub-spots and unrelated names, then ranks',async()=>{
  // Each place has its own position: places within 2 km of one already chosen count as the same place.
  const a=places([poi({name:'普通',level:null,rating:4.9,location:'120.20,31.40'}),poi({name:'重点',rating:4.1,location:'120.24,31.40'}),poi({name:'重点',rating:4.9,location:'120.28,31.40'}),poi({name:'排除',location:'120.32,31.40'}),poi({name:'灵山停车场',location:'120.36,31.40'}),poi({name:'坏坐标',location:'bad'}),poi({name:'国家景点',level:null,rank:'国家级',rating:4.5,location:'120.40,31.40'})]);
  const r=await findSpots(a,{city:'无锡',style:'test',styles,limit:2,exclude:['排除']});
  assert.deepEqual(r.map(p=>p.name),['重点','国家景点']);assert.equal(r[0].rating,4.9);assert.deepEqual(a.calls,[{keywords:'测试关键字',types:'测试类型',region:'无锡',pageSize:25}]);
  const b=places([poi({name:'灵山胜境',location:'120.10,31.43'}),poi({name:'灵山胜境-灵山大佛',location:'120.11,31.43'}),poi({name:'太湖鼋头渚',level:'5A',location:'120.22,31.52'}),poi({name:'惠山古镇',level:'5A',location:'120.28,31.58'})]);
  const towns=await findSpots(b,{city:'无锡',style:'town',styles:{town:{keywords:'古镇',types:'110000',must:/古镇/}}});
  assert.deepEqual(towns.map(p=>p.name),['惠山古镇']);
  const all=await findSpots(b,{city:'无锡',style:'test',styles,limit:5});assert.ok(!all.some(p=>p.name==='灵山胜境-灵山大佛'));
});

test('findSpots defaults to three, skips invalid coordinates, and handles empty configuration and ordinary errors',async()=>{
  const a=places(Array.from({length:5},(_,i)=>poi({name:'景点'+i,citycode:'',adcode:'',location:`${120.2+i*0.05},31.4`})));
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

test('evaluateSpot uses direct high-speed rail, the winning fare and one detail route',async()=>{
  const a=fake({routes:()=>[scheduled(1200,'1430','1450'),bus(5000),bus(6000),bus(7000)],drive:()=>({duration:8000,tolls:30,distance:40000})});
  const r=await evaluateSpot(a,input,spot);assert.equal(r.fastest,'transit');assert.equal(r.fastSeconds,3000);assert.equal(r.fits,true);assert.equal(r.spot,spot);assert.equal(r.straightKm,Math.round(distance(origin.location,spot.location)));
  assert.deepEqual({...r.transit,routes:[]},{seconds:3000,bufferSeconds:1800,via:'direct',reference:true,rail:true,typical:false,strategy:'8',station:null,railSeconds:null,railLeg:null,accessSeconds:null,toStationLegs:[],transferSeconds:null,transferPath:[],directSeconds:null,slow:false,trains:['G1'],fare:60,routes:[]});assert.equal(r.transit.routes.length,1);
  assert.deepEqual(r.drive,{seconds:8000,bufferSeconds:0,rawSeconds:8000,tolls:30,km:40,path:[]});
});

test('evaluateSpot tries station rail plus driving when direct has no rail',async()=>{
  const a=fake({routes:(o,d)=>d.name===station.name?[rail(1800)]:[bus(10000)],drive:o=>({duration:o.name===station.name?900:10000,tolls:10})});
  const r=await evaluateSpot(a,input,spot,{station});assert.equal(r.transit.via,'station');assert.equal(r.transit.seconds,5100);assert.equal(r.transit.railSeconds,1800);assert.equal(r.transit.transferSeconds,1500);assert.equal(r.transit.fare,60);assert.deepEqual(r.transit.station,{name:station.name,location:station.location,citycode:station.citycode,adcode:station.adcode});assert.equal(r.transit.routes[0].duration,1800);
  assert.ok(a.calls.length<=12);assert.equal(a.calls.filter(c=>c.kind==='drive').length,2);
});

test('evaluateSpot replaces a slow last mile after the AMap rail arrival with driving from that stop',async()=>{
  const railThenBus=normalizeTransit({cost:{duration:7000,transit_fee:60},segments:[{railway:{trip:'G1',time:3000,arrival_stop:{name:'无锡',location:'120.3 31.6'}}},{bus:{buslines:[{name:'公交',duration:3000}]}}]},0);
  assert.equal(railThenBus.legs[0].toLocation,'120.3,31.6');
  const a=fake({routes:()=>[railThenBus],drive:o=>({duration:o.name==='无锡站'?900:20000})});
  const r=await evaluateSpot(a,input,spot,{station:null});
  assert.equal(r.transit.via,'station');assert.equal(r.transit.station.name,'无锡站');assert.equal(r.transit.railSeconds,3000);assert.equal(r.transit.transferSeconds,1500);assert.equal(r.transit.seconds,1800+3000+1500);
  // The same train is only cut at its stop: another query to the station cost up to three calls and changed 1 of 12 routes.
  assert.equal(a.calls.filter(c=>c.kind==='transit').length,1);assert.equal(a.calls.filter(c=>c.kind==='drive').length,2);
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

test('evaluateSpot chooses raw driving duration against the one-way limit',async()=>{
  const a=fake({routes:()=>[rail(7200)],drive:()=>({duration:6000,tolls:20})});
  const r=await evaluateSpot(a,input,spot);assert.equal(r.fastest,'drive');assert.equal(r.fastSeconds,6000);assert.equal(r.fits,true);assert.equal(r.drive.rawSeconds,6000);
  const boundary=await evaluateSpot(fake({drive:()=>({duration:7200})}),input,spot);assert.equal(boundary.fastSeconds,7200);assert.equal(boundary.fits,true);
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
  const r=await evaluateSpot(a,input,spot);assert.equal(r.transit.rail,false);assert.equal(r.transit.reference,false);assert.equal(r.transit.seconds,2000);assert.equal(r.transit.fare,10);assert.equal(r.drive,null);
  const b=fake({routes:()=>[rail(3000),bus(1000)]});assert.equal((await evaluateSpot(b,input,spot)).transit.rail,false);
});

test('evaluateSpot is sequential and stays below twelve calls even at the longest rail search',async()=>{
  const a=fake({routes:(o,d,t)=>d.name===station.name&&t.endsWith('08:00')?[rail(8000)]:[bus(30000)],drive:()=>({duration:1000})});
  const r=await evaluateSpot(a,input,spot,{station});assert.equal(a.calls.filter(c=>c.kind==='transit').length,8);assert.equal(a.calls.filter(c=>c.kind==='drive').length,2);assert.equal(a.calls.length,10);assert.equal(r.transit.via,'station');
});

// AMap times about the fastest train of the day (25 station pairs, 2026-12-22); the trip counts what most trains take.
test('a rail trip counts the middle riding time of the day, and says so',async()=>{
  const train=(name,min,to='乙东')=>normalizeTransit({cost:{duration:min*60+1800+900},segments:[{railway:{trip:name,time:min*60,departure_stop:{name:'甲北',time:'0900'},arrival_stop:{name:to,location:'120.3 31.6',time:String(900+min).padStart(4,'0')}}},{bus:{buslines:[{name:'公交',duration:900}]}}]},0);
  const asked=[],ride=async q=>{asked.push(q);return {minutes:55,count:30};};
  const r=await evaluateSpot(fake({routes:()=>[train('G1',40)],drive:()=>({duration:9000,fetchedAt:'2026-12-22T11:37:00.000Z'})}),input,{...spot,location:'120.31,31.6'},{ride});
  assert.deepEqual(asked,[{from:'甲北',to:'乙东',name:'G1',date:input.departure.slice(0,10)}]);
  assert.equal(r.transit.typical,true);assert.equal(r.transit.seconds,1800+55*60+900);assert.deepEqual(r.transit.routes[0].timing.rides,[55*60,900]);
  assert.equal(r.drive.at,'2026-12-22T11:37:00.000Z','the drive is timed with the traffic of that moment');
  const none=await evaluateSpot(fake({routes:()=>[train('G1',40)]}),input,{...spot,location:'120.31,31.6'},{ride:async()=>null});
  assert.equal(none.transit.typical,false);assert.equal(none.transit.seconds,1800+40*60+900);
  // The fare of that one train gives way to what most trains ask, in the total as well.
  const paid=normalizeTransit({cost:{duration:4000,transit_fee:'66'},segments:[{railway:{trip:'G1',time:2400,spaces:[{code:'火车二等座',cost:'62'}],departure_stop:{name:'甲北',time:'0900'},arrival_stop:{name:'乙东',location:'120.3 31.6',time:'0940'}}}]},0);
  const fare=await evaluateSpot(fake({routes:()=>[paid]}),input,{...spot,location:'120.31,31.6'},{ride:async()=>({minutes:55,count:30,seat:'二等座',price:93})});
  assert.equal(fare.transit.fare,97);assert.deepEqual(fare.transit.routes[0].legs[0].seat,{name:'二等座',price:93});
  // Slowed down, the first train falls behind another station's: that one is checked too, and an unchecked third never wins.
  asked.length=0;const by={乙东:80,乙南:60};
  const two=await evaluateSpot(fake({routes:()=>[train('G1',40),train('G2',45,'乙南'),train('G3',50,'乙西')]}),input,{...spot,location:'120.31,31.6'},{ride:async q=>{asked.push(q.to);return {minutes:by[q.to],count:9};}});
  assert.deepEqual(asked,['乙东','乙南']);assert.equal(two.transit.typical,true);assert.equal(two.transit.seconds,1800+60*60+900);
  // The car is far ahead: the card shows the car, so nothing is paid for.
  asked.length=0;await evaluateSpot(fake({routes:()=>[train('G1',40)],drive:()=>({duration:1500})}),input,{...spot,location:'120.31,31.6'},{ride});assert.deepEqual(asked,[]);
  // A slow bus after the train must not hide a train that is close to the car once a taxi replaces that bus (南浔古镇).
  const slowBus=train('G1',40);slowBus.legs.at(-1).duration=4900;slowBus.duration+=4000;
  const taxi=await evaluateSpot(fake({routes:()=>[slowBus],drive:from=>({duration:from.name==='乙东站'?1200:3600})}),input,{...spot,location:'120.5,31.6'},{ride});
  assert.equal(asked.length,1);assert.equal(taxi.transit.via,'station');assert.equal(taxi.transit.typical,true);assert.equal(taxi.transit.seconds,1800+55*60+1200+600);
  asked.length=0;
  const back=await returnLeg(fake({routes:()=>[train('G2',40)]}),input,{...spot,location:'120.31,31.6'},{ride});
  assert.equal(back.transit.typical,true);assert.equal(back.transit.seconds,1800+55*60+900);assert.equal(asked[0].date,input.returnAt.slice(0,10));
});

test('returnLeg tries return strategies and morning probe without rail in afternoon',async()=>{
  const a=fake({routes:()=>[bus(4000)]}),r=await returnLeg(a,input,spot,{strategy:'3'});
  assert.equal(a.calls.filter(c=>c.kind==='transit').length,4);assert.equal(a.calls[0].strategy,'3');assert.equal(a.calls[0].time,input.returnAt);assert.equal(a.calls[0].from,spot);assert.equal(a.calls[0].to,origin);
  assert.deepEqual({...r.transit,routes:[]},{seconds:4000,bufferSeconds:0,transferSeconds:0,reference:false,rail:false,typical:false,routes:[]});assert.equal(r.drive,null);
});

test('returnLeg via station includes its transfer and a separate reverse driving query',async()=>{
  const a=fake({routes:()=>[rail(1800)],drive:(o,d)=>({duration:d.name===station.name?900:5000,tolls:20})});
  const r=await returnLeg(a,input,spot,{strategy:'5',via:'station',station});
  assert.equal(a.calls[0].from,station);assert.equal(a.calls[0].to,origin);assert.equal(a.calls[0].strategy,'5');assert.equal(r.transit.seconds,5100);assert.equal(r.transit.rail,true);assert.equal(r.transit.reference,true);
  assert.equal(a.calls[1].from,spot);assert.equal(a.calls[1].to,station);assert.equal(a.calls[2].from,spot);assert.equal(a.calls[2].to,origin);assert.deepEqual(r.drive,{seconds:5000,bufferSeconds:0,tolls:20});assert.equal(a.calls.length,3);
});

test('returnLeg returns independent driving when transit or the station transfer is unavailable',async()=>{
  const a=fake({routes:()=>{throw Error('down');},drive:()=>({duration:500,tolls:0})});assert.deepEqual(await returnLeg(a,input,spot),{transit:null,drive:{seconds:500,bufferSeconds:0,tolls:0}});
  const b=fake({routes:()=>[rail(100)],drive:(o,d)=>d.name===station.name?null:{duration:500}});assert.equal((await returnLeg(b,input,spot,{via:'station',station})).transit,null);
  const c=fake({drive:()=>({duration:0})});const r=await returnLeg(c,input,spot,{via:'station'});assert.equal(r.transit,null);assert.equal(r.drive.seconds,0);assert.equal(c.calls.length,1);
  assert.deepEqual(await returnLeg(fake(),input,spot),{transit:null,drive:null});
});

test('V5 POIs flow through city fallback, outbound and rail return using only an injected fetcher',async()=>{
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
  assert.equal(out.transit.seconds,3000);assert.equal(out.transit.routes[0].timing.kind,'estimate');assert.equal(out.fastest,'drive');assert.equal(out.fastSeconds,6000);assert.equal(out.fits,true);assert.equal(back.transit.seconds,3000);assert.equal(back.drive.seconds,6000);
  const transits=requests.filter(u=>u.pathname.includes('/transit/'));assert.equal(transits.length,2);assert.equal(transits[0].searchParams.get('city2'),'0510');assert.equal(transits[1].searchParams.get('city1'),'0510');
  assert.equal(transits[1].searchParams.get('time'),'18-00');assert.equal(transits[1].searchParams.get('date'),'2099-09-27');
});

for(const code of ['NOT_CONFIGURED','PROVIDER_AUTH','PROVIDER_LIMIT','PROVIDER_BUSY'])test('leg queries rethrow original fatal errors and stop further calls: '+code,async()=>{
  const e=failure(code);assert.equal(isFatal(e),true);assert.equal(isFatal({code}),false);assert.equal(isFatal(Error('down')),false);
  for(const fn of [evaluateSpot,returnLeg]){
    const a=fake({routes:()=>{throw e;}});await assert.rejects(()=>fn(a,input,spot),x=>x===e);assert.equal(a.calls.length,1);
    const b=fake({routes:()=>[rail(100)],drive:()=>{throw e;}});await assert.rejects(()=>fn(b,input,spot),x=>x===e);
    const c=fake({routes:(o,d)=>[d.name===spot.name?bus(20000):rail(100)],drive:(o,d)=>{if(o.name===station.name||d.name===station.name)throw e;return null;}});
    await assert.rejects(()=>fn(c,input,spot,{station,via:'station'}),x=>x===e);
  }
});

// Package 4 regressions: every provider call is a closed fake.
const densePath=Array.from({length:1001},(_,i)=>`${120+i/10000},31`);
test('C7: winning station route supplies railLeg, access, wait, trains and map paths',async()=>{
  const seats=[{name:'二等座',price:59}];
  const direct=rail(15200,{legs:[{mode:'步行',duration:300,path:densePath},{mode:'地铁',duration:900,path:densePath},{mode:'铁路',name:'G7002',from:'上海虹桥',to:'无锡',toLocation:station.location,duration:3000,seats,path:[]},{mode:'公交',duration:8000}]});
  const a=fake({routes:()=>[direct],drive:()=>({duration:1000,distance:100000,path:densePath})});
  const r=await evaluateSpot(a,input,spot);
  assert.equal(r.transit.via,'station');assert.deepEqual(r.transit.railLeg,{name:'G7002',from:'上海虹桥',to:'无锡',seconds:3000,seats});
  assert.equal(r.transit.accessSeconds,1200);assert.equal(r.transit.railSeconds,5400);
  const wait=r.transit.railSeconds-r.transit.accessSeconds-r.transit.railLeg.seconds;
  assert.equal(wait,1200,'what AMap waits beyond the 30 minutes');assert.equal(r.transit.accessSeconds+wait+r.transit.railLeg.seconds+r.transit.transferSeconds+r.transit.bufferSeconds,r.transit.seconds);
  assert.deepEqual(r.transit.trains,['G7002']);assert.equal(r.transit.toStationLegs.at(-1).name,'G7002');
  assert.ok(r.transit.toStationLegs.every(l=>(l.path?.length??0)<=200));assert.ok(r.transit.routes[0].legs.every(l=>!('path' in l)));assert.equal(r.transit.routes.length,1);
  for(const path of [r.drive.path,r.transit.transferPath]){assert.ok(path.length>0&&path.length<=200);assert.equal(path[0],densePath[0]);assert.equal(path.at(-1),densePath.at(-1));}
});
test('C7: original rail route wins when station query is slower',async()=>{
  const r=rail(8000,{legs:[{mode:'步行',duration:200},{mode:'铁路',name:'G_FAST',from:'起站',to:'无锡',toLocation:station.location,duration:3000,seats:[]},{mode:'公交',duration:4000}]});
  const a=fake({routes:(o,d)=>[d.name===station.name?rail(9000):r],drive:()=>({duration:100})});
  const out=await evaluateSpot(a,input,spot);assert.equal(out.transit.railLeg.name,'G_FAST');assert.equal(out.transit.railSeconds,3200);assert.equal(out.transit.accessSeconds,200);
});
test('C7: buffers only apply to rail; direct bus paths and routes are trimmed',async()=>{
  const b=bus(26700,{legs:[{mode:'公交',duration:26700,path:densePath}]});
  const out=await evaluateSpot(fake({routes:()=>[bus(28000),b],drive:()=>({duration:4570})}),input,spot);
  assert.equal(out.transit.seconds,26700);assert.equal(out.transit.bufferSeconds,0);assert.equal(out.transit.slow,true);assert.deepEqual(out.transit.trains,[]);
  assert.equal(out.drive.seconds,4570);assert.equal(out.drive.bufferSeconds,0);assert.equal(out.transit.routes.length,1);assert.equal(out.transit.routes[0].duration,26700);assert.equal(out.transit.routes[0].legs[0].path.length,200);
});
// A very slow route only says the time is rough: 泸沽湖, 雨崩 and 丙中洛 are all land routes slower than 涠洲岛
// (live 2026-12-10), so nothing here proves a boat. AMap's real times are kept (no more “要坐船” claim).
for(const [name,taxiSeconds,km,seconds,slow] of [['涠洲岛',30840,622.9,52081,true],['普陀山',10260,288.6,17539,false]])test('C7: very slow route check '+name,async()=>{
  const route=bus(60000,{legs:[{mode:'出租车',duration:taxiSeconds}]});
  const out=await evaluateSpot(fake({routes:()=>[route],drive:()=>({duration:seconds,distance:km*1000})}),input,spot);
  assert.equal(out.suspect==='slow-route',slow);assert.notEqual(out.suspect,'ferry');
  if(slow){assert.equal(out.fastest,'drive');assert.equal(out.fastSeconds,seconds);assert.equal(out.fits,false);assert.ok(out.transit);assert.ok(out.drive);}
});
test('C7: slow mountain roads (about 55 km/h, like 四姑娘山) are not flagged',async()=>{
  const out=await evaluateSpot(fake({drive:()=>({duration:14400,distance:220000})}),input,spot);assert.equal(out.suspect,undefined);assert.equal(out.fastest,'drive');
});
test('C7: a long drive under 50 km/h is marked rough but keeps its real time (西昌→泸沽湖 271 km, 6小时20分)',async()=>{
  const out=await evaluateSpot(fake({drive:()=>({duration:22800,distance:271000})}),input,spot);assert.equal(out.suspect,'slow-route');assert.equal(out.fastSeconds,22800);assert.equal(out.fastest,'drive');
});
test('C7: stationHint searches only without rail and carries city codes',async()=>{
  const a=fake({routes:(o,d)=>d.name===station.name?[rail(1800)]:[bus(20000)],drive:()=>({duration:300})});
  const searches=[];a.search=async hint=>{searches.push(hint);return {points:[{...station,typecode:'150200'}]};};
  const r=await evaluateSpot(a,input,spot,{stationHint:'无锡站'});assert.deepEqual(searches,['无锡站']);assert.equal(r.transit.via,'station');assert.equal(a.calls.find(c=>c.kind==='transit'&&c.to.name===station.name).to.citycode,'0510');
  const b=fake({routes:()=>[rail(1000)]});b.search=()=>assert.fail('rail already exists');await evaluateSpot(b,input,spot,{stationHint:'无锡站'});
  const near=fake({routes:()=>[bus(1000)]});near.search=()=>assert.fail('nearby destination');await evaluateSpot(near,input,{...spot,location:origin.location},{stationHint:'无锡站'});
});
test('C7: stationFor prefers railway type, rejects coaches, accepts airport railway',async()=>{
  const {stationFor}=await import('../lib/legs.mjs');const p={...station,typecode:'150200',name:'机场铁路站'};
  const a={search:async()=>({points:[{...station,name:'汽车站'},{...station,name:'地铁站'},p,{...station,name:'别的站'}]})};
  assert.deepEqual(await stationFor(a,'机场站'),{name:p.name,location:p.location,citycode:p.citycode,adcode:p.adcode});
  assert.equal(await stationFor({search:async()=>({points:[{...station,name:'汽车站'},{...station,name:'长途站'},{...station,name:'客运站'}]})},'车站'),null);
  const old={...station};delete old.citycode;delete old.adcode;
  const located=await stationFor({search:async()=>({points:[old]}),locate:async()=>station},'无锡站');assert.equal(located.citycode,'0510');assert.equal(located.adcode,'320200');
});
test('C7: return strategies and morning probe preserve rail, buffer and transfer without paths',async()=>{
  const a=fake({routes:(o,d,t)=>t.endsWith('08:00')?[rail(1800,{legs:[{mode:'铁路',name:'G7544',duration:1800,path:densePath}]})]:[bus(30000)],drive:()=>({duration:600,path:densePath})});
  const back=await returnLeg(a,input,spot,{strategy:'3',via:'station',station});
  assert.deepEqual(a.calls.filter(c=>c.kind==='transit').map(c=>[c.strategy,c.time.slice(11)]),[['3','18:00'],['8','18:00'],['5','18:00'],['3','08:00']]);
  assert.equal(back.transit.rail,true);assert.equal(back.transit.transferSeconds,1200);assert.equal(back.transit.bufferSeconds,1800);assert.equal(back.transit.seconds,4800);assert.equal(back.transit.routes.length,1);assert.equal(back.transit.routes[0].legs[0].name,'G7544');
  assert.ok(!JSON.stringify(back).includes('path'));assert.equal(back.drive.bufferSeconds,0);assert.equal(back.drive.seconds,600);
});
test('C7: level uses real tags and keeps administrative rank separately',async()=>{
  const raw=[{type:'国家级景点',typecode:'110202',business:{keytag:'世界文化遗产'}},{type:'国家级景点',typecode:'110202',business:{keytag:'4A'}},{name:'山海关',type:'国家级景点',typecode:'110202'},{typecode:'110201'},{typecode:'110203'}];
  const a=new Amap({getKey:()=>'fake',interval:0,fetcher:async()=>({ok:true,json:async()=>({status:'1',pois:raw})})});const {pois}=await a.placeText({keywords:'景点'});
  assert.deepEqual(pois.map(p=>p.level),['世界遗产','4A',null,'世界遗产',null]);assert.deepEqual(pois.map(p=>p.rank),['国家级','国家级','国家级',null,'省级']);
  assert.equal(scoreSpot({...pois[1],rating:5}),3);assert.equal(scoreSpot({...pois[2],rating:5}),2.5);assert.equal(toSpot(poi({...pois[2],location:spot.location})).rank,'国家级');
});
test('C7: driving cache stores sampled paths and both route caches last six hours',async()=>{
  let now=0;const urls=[],cache=new Map();
  const a=new Amap({getKey:()=>'fake',cache,now:()=>now,interval:0,fetcher:async u=>{urls.push(u);return {ok:true,json:async()=>({status:'1',route:u.pathname.includes('/driving')?{paths:[{cost:{duration:1000,tolls:5},distance:20000,steps:[{polyline:densePath.slice(0,500).join(';')},{polyline:densePath.slice(500).join(';')}]}]}:{transits:[]}})};}});
  const d=await a.driving(origin,spot,{path:true});assert.equal(urls[0].searchParams.get('show_fields'),'cost,polyline');assert.equal(d.path.length,200);assert.equal(d.path.at(-1),densePath.at(-1));assert.ok(JSON.stringify([...cache.values()]).length<10000,'raw response must not stay cached');
  d.path[0]='changed';assert.notEqual((await a.driving(origin,spot,{path:true})).path[0],'changed');await a.routes(origin,spot,input.departure);
  now=6*3600000-1;await a.routes(origin,spot,input.departure);await a.driving(origin,spot,{path:true});assert.equal(urls.length,2);
  now++;await a.routes(origin,spot,input.departure);await a.driving(origin,spot,{path:true});assert.equal(urls.length,4);
  const plain=await a.driving(origin,spot);assert.equal(urls.at(-1).searchParams.get('show_fields'),'cost');assert.ok(!('path' in plain));
});
test('C7: station directSeconds uses the original route and its own buffer without more requests',async()=>{
  for(const direct of [bus(10000),null]){
    const a=fake({routes:(o,d)=>d.name===station.name?[rail(1800)]:direct?[direct]:[],drive:()=>({duration:900})});
    const out=await evaluateSpot(a,input,spot,{station});assert.equal(out.transit.via,'station');assert.equal(out.transit.directSeconds,direct?10000:null);assert.equal(out.transit.bufferSeconds,1800);
    assert.equal(out.transit.railLeg.name,'G1');assert.equal(out.transit.accessSeconds,0);assert.equal(a.calls.length,7);
  }
  const direct=rail(20000,{legs:[{mode:'铁路',name:'Z196',to:'无锡',toLocation:station.location,duration:10000},{mode:'公交',duration:8000}]});
  // AMap's own wait in this route (20000 − 18000 = 2000 s) already covers the 30-minute station time, so nothing is added.
  const out=await evaluateSpot(fake({routes:(o,d)=>d.name===station.name?[rail(3000)]:[direct],drive:()=>({duration:1000})}),input,spot);assert.equal(out.transit.directSeconds,20000);
});
test('rail routes keep 30 minutes at the station in total, counting the wait AMap already includes',async()=>{
  const route=(gap)=>rail(5000+gap,{legs:[{mode:'步行',duration:600},{mode:'铁路',name:'G1',to:'无锡',toLocation:spot.location,duration:4400}]});
  for(const [gap,seconds] of [[0,6800],[600,6800],[1800,6800],[2600,7600]]){
    const out=await evaluateSpot(fake({routes:()=>[route(gap)],drive:()=>({duration:99999})}),input,spot);
    assert.equal(out.transit.bufferSeconds,1800,`gap ${gap}`);assert.equal(out.transit.seconds,seconds);
  }
  const bus=await evaluateSpot(fake({routes:()=>[{...route(600),hasRail:false}],drive:()=>({duration:99999})}),input,spot);assert.equal(bus.transit.bufferSeconds,0);
});
test('C7: outbound requests geometry, return never does and uses the actual reverse transfer',async()=>{
  const a=fake({routes:(o,d)=>[d.name===station.name?rail(1000):bus(9000)],drive:()=>({duration:600})}),seen=[];
  const drive=a.driving.bind(a);a.driving=(o,d,options)=>{seen.push({o,d,options});return drive(o,d);};
  const out=await evaluateSpot(a,input,spot,{station});assert.equal(out.transit.via,'station');assert.equal(seen.length,2);assert.ok(seen.every(x=>x.options.path===true));
  seen.length=0;await returnLeg(a,input,spot,{via:'station',station});assert.ok(seen.every(x=>x.options===undefined));assert.equal(seen[0].o,spot);assert.equal(seen[0].d,station);
});
test('C7: stationHint longest search is sequential and bounded by twelve provider calls',async()=>{
  const a=fake({routes:(o,d,t)=>d.name===station.name&&t.endsWith('08:00')?[rail(8000)]:[bus(30000)],drive:()=>({duration:1000})});
  let lookups=0;a.search=async()=>{lookups++;return {points:[{name:station.name,location:station.location,typecode:'150200'}]};};a.locate=async()=>{lookups++;return station;};
  const out=await evaluateSpot(a,input,spot,{stationHint:station.name});assert.equal(out.transit.via,'station');assert.equal(a.calls.length+lookups,12);
});
test('C7: Web API leg and return expose the route contract with a closed provider',async()=>{
  const {createHandler}=await import('../lib/app.mjs');
  const provider=fake({routes:(o,d)=>[d.name===station.name||d.name===origin.name?rail(1800):bus(12000)],drive:()=>({duration:600,path:densePath})});provider.search=async()=>({points:[{...station,typecode:'150200'}]});
  const handler=createHandler({readConfig:()=>({}),origins:['https://timemap.test'],provider});
  const trip={...input,mode:'discover',originText:origin.name,budget:100000,radiusKm:2500};
  const post=(path,data)=>handler(new Request(`https://timemap.test${path}`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({input:trip,spot,...data})}));
  const response=await post('/api/leg',{stationHint:station.name});assert.equal(response.status,200);const {leg}=await response.json();
  assert.equal(leg.transit.via,'station');assert.equal(leg.transit.railLeg.name,'G1');assert.equal(leg.transit.bufferSeconds,1800);assert.equal(leg.drive.bufferSeconds,0);assert.ok(leg.drive.path.length<=200);
  // The client sends leg.transit.station back as-is, so it must carry its own city codes.
  const back=await post('/api/leg/return',{strategy:leg.transit.strategy,via:leg.transit.via,station:leg.transit.station});assert.equal(back.status,200);assert.equal((await back.json()).back.transit.transferSeconds,1200);
});

test('C7: toSpot cannot emit administrative classifications as a level',()=>{
  for(const level of ['国家级','省级','国家级景点','3A'])assert.equal(toSpot(poi({level})).level,null);
  for(const level of ['5A','世界遗产','4A'])assert.equal(toSpot(poi({level})).level,level);
});

// ---- 0.8 fix round ----
// Live 成都→三苏祠 (C5659): 135 min including the 30-minute station allowance against a 68-minute drive was flagged
// slow, so “优先高铁” silently showed the car. The allowance is not part of the comparison.
test('slow is judged on the rail time without the station allowance',async()=>{
  const near=await evaluateSpot(fake({routes:()=>[rail(6300)],drive:()=>({duration:4082,distance:81000})}),input,spot);
  assert.equal(near.transit.seconds,8100);assert.equal(near.transit.slow,false);
  const far=await evaluateSpot(fake({routes:()=>[rail(9000)],drive:()=>({duration:4000,distance:81000})}),input,spot);
  assert.equal(far.transit.slow,true,'9000 s of train against 4000 s by car is still slow');
});
// Live 北京→普宁寺: G153 to 承德南, then 55 minutes of bus to the hinted 承德站 were shown as “候车 94 分”.
test('legs after the train on the way to the hinted station are reported, not counted as waiting',async()=>{
  const legs=[{mode:'步行',duration:600},{mode:'铁路',name:'G153',from:'北京朝阳',to:'承德南',toLocation:'117.9,40.9',duration:2940,seats:[]},{mode:'公交',name:'67路',duration:3300}];
  const a=fake({routes:(o,d)=>d.name===station.name?[rail(8840,{legs})]:[bus(20000)],drive:(o,d)=>o.name===station.name?{duration:1200,distance:10000}:{duration:20000,distance:300000}});
  a.search=async()=>({points:[{...station,typecode:'150200'}]});
  const r=await evaluateSpot(a,input,spot,{stationHint:'无锡站'});
  assert.equal(r.transit.via,'station');assert.equal(r.transit.afterSeconds,3300);
  assert.equal(r.transit.railSeconds-r.transit.accessSeconds-r.transit.railLeg.seconds-r.transit.afterSeconds,200,'what AMap waits beyond the 30 minutes');
});
test('legs after the train are not reported when the station route stops at the arrival station',async()=>{
  const prefix=rail(8000,{legs:[{mode:'步行',duration:200},{mode:'铁路',name:'G_FAST',from:'起站',to:'无锡',toLocation:station.location,duration:3000,seats:[]},{mode:'公交',duration:4000}]});
  const p=await evaluateSpot(fake({routes:(o,d)=>[d.name===station.name?rail(9000):prefix],drive:()=>({duration:100})}),input,spot);
  assert.equal(p.transit.railSeconds,3200);assert.equal(p.transit.afterSeconds,0,'the bus after the train is outside railSeconds');
});

test('findSpots skips places within 2 km of picked ones and of each other, and fills the slot with the next',async()=>{
  const a=places([poi({name:'河坊街景区',location:'120.169895,30.240584',level:'4A'}),poi({name:'清河坊历史文化特色街区',location:'120.169899,30.239827',level:'4A'}),poi({name:'南宋御街',location:'120.169000,30.210000',level:null,rating:4.6}),poi({name:'小河直街',location:'120.150000,30.300000',level:null,rating:4.5})]);
  const r=await findSpots(a,{city:'杭州',style:'test',styles,limit:2,near:['120.169895,30.240584']});
  assert.deepEqual(r.map(x=>x.name),['南宋御街','小河直街']);
  const both=await findSpots(a,{city:'杭州',style:'test',styles,limit:2});
  assert.deepEqual(both.map(x=>x.name),['河坊街景区','南宋御街'],'清河坊 is 0.08 km from 河坊街');
});

test('with 优先高铁, a train within the limit is kept over a faster coach; otherwise the fastest route stays',async()=>{
  const routes=()=>[scheduled(3000,'1430','1520'),bus(1000)];
  assert.equal((await evaluateSpot(fake({routes}),{...input,prefer:'rail'},spot)).transit.rail,true);
  assert.equal((await evaluateSpot(fake({routes}),input,spot)).transit.rail,false);
  assert.equal((await evaluateSpot(fake({routes:()=>[rail(9000),bus(1000)]}),{...input,prefer:'rail'},spot)).transit.rail,false,'a train over the limit does not replace the coach');
});

test('place searches are kept in the long-lived store, so a fresh Worker does not ask AMap again',async()=>{
  const kv=new Map(),store={async get(k){return kv.get(k)??null;},put(k,v){kv.set(k,structuredClone(v));return Promise.resolve();}};
  let calls=0;const fetcher=async()=>{calls++;return {ok:true,json:async()=>({status:'1',pois:[{id:'1',name:'景点',location:'120,31',typecode:'110202'}]})};};
  const first=new Amap({getKey:()=>'fake',interval:0,fetcher,store});
  assert.equal((await first.placeText({keywords:'景点',region:'无锡'})).pois[0].name,'景点');
  const fresh=new Amap({getKey:()=>'fake',interval:0,fetcher,store});
  const again=await fresh.placeText({keywords:'景点',region:'无锡'});
  assert.equal(calls,1,'the second instance read the store');assert.equal(again.pois[0].name,'景点');
  const broken=new Amap({getKey:()=>'fake',interval:0,fetcher,store:{get:async()=>{throw new Error('KV down');},put(){return Promise.resolve();}}});
  await broken.placeText({keywords:'景点',region:'无锡'});assert.equal(calls,2,'a store failure falls back to AMap');
  await new Amap({getKey:()=>'fake',interval:0,fetcher,store}).search('无锡站');assert.equal(calls,3,'typed searches are not stored');
});

test('place cache trims unused fields while preserving every output, sparse POIs and old KV reads',async()=>{
  const raw={status:'1',info:'OK',count:'4',pois:[{id:'1',name:'景点',location:'120,31',address:'景点路',cityname:'无锡市',citycode:'0510',adcode:'320200',type:'风景名胜',typecode:'110202',pname:'江苏省',adname:'滨湖区',business:{rating:'4.7',keytag:'4A景区;世界遗产',rectag:'5A景区',opentime_today:'今天',opentime_week:'每周',tel:'0510-12345678'},photos:[{title:'实景',url:'http://example.com/a'},{url:'bad'},null,{url:'https://example.com/b'},{url:'ftp://example.com/no'},{url:'https://example.com/c'},{url:'https://example.com/d'}]},null,{}, {name:[],citycode:[],business:{rating:'bad'},photos:[null,{}]}]};
  const projected={pois:[{id:'1',name:'景点',location:'120,31',address:'景点路',cityname:'无锡市',citycode:'0510',adcode:'320200',type:'风景名胜',typecode:'110202',business:{rating:'4.7',keytag:'4A景区;世界遗产',rectag:'5A景区',opentime_today:'今天',opentime_week:'每周'},photos:[{url:'http://example.com/a'},{url:'bad'},null,{url:'https://example.com/b'},{url:'ftp://example.com/no'},{url:'https://example.com/c'},{url:'https://example.com/d'}]},null,{}, {name:[],citycode:[],business:{rating:'bad'},photos:[null,{}]}]};
  const empty={id:'',name:'',location:'',address:'',cityname:'',citycode:'',adcode:'',type:'',typecode:'',rating:null,level:null,rank:null,tags:[],opentime:'',photos:[]};
  const expected={pois:[{id:'1',name:'景点',location:'120,31',address:'景点路',cityname:'无锡市',citycode:'0510',adcode:'320200',type:'风景名胜',typecode:'110202',rating:4.7,level:'5A',rank:'国家级',tags:['4A景区','世界遗产','5A景区'],opentime:'今天',photos:['https://example.com/a','https://example.com/b','https://example.com/c']},empty,empty,empty],fetchedAt:'1970-01-01T00:00:01.000Z'};
  let calls=0,writes=0,now=1000;const kv=new Map(),cache=new Map();
  const store={get:async key=>kv.has(key)?JSON.parse(kv.get(key)):null,put(key,value){writes++;kv.set(key,JSON.stringify(value));return Promise.resolve();}};
  const make=(memory=new Map())=>new Amap({getKey:()=>'fake',interval:0,now:()=>now,cache:memory,store,fetcher:async()=>{calls++;return {ok:true,json:async()=>structuredClone(raw)};}});
  const args={keywords:'景点',region:'无锡'},first=make(cache),result=await first.placeText(args),key=[...kv.keys()][0];
  assert.deepEqual(result,expected);
  assert.deepEqual(JSON.parse(kv.get(key)),{data:projected,fetchedAt:expected.fetchedAt,cached:false},'new KV keeps only consumed raw fields, including all photo positions');
  assert.deepEqual(cache.get(key).value.data,projected,'memory uses the same compact raw shape');
  result.pois[0].tags.push('changed');result.pois[0].photos[0]='changed';result.pois[1].name='changed';now=2000;
  assert.deepEqual(await first.placeText(args),expected);
  assert.deepEqual(await make().placeText(args),expected,'a new instance reads JSON-persisted compact POIs');
  assert.equal(calls,1);assert.equal(writes,1);
  kv.set(key,JSON.stringify({data:raw,fetchedAt:expected.fetchedAt,cached:false}));const oldValue=kv.get(key);
  assert.deepEqual(await make().placeText(args),expected,'old full-response KV stays readable');
  assert.equal(kv.get(key),oldValue,'old KV is not rewritten');assert.equal(calls,1);assert.equal(writes,1);
});

test('with 优先高铁, a train within the limit also wins through the planner station and on the way back',async()=>{
  const viaStation=()=>fake({routes:(o,d)=>d.name===station.name?[scheduled(3600,'1430','1530')]:[bus(6000)],drive:()=>({duration:600})});
  const out=await evaluateSpot(viaStation(),{...input,prefer:'rail'},spot,{station});
  assert.equal(out.transit.rail,true);assert.equal(out.transit.via,'station');
  assert.equal((await evaluateSpot(viaStation(),input,spot,{station})).transit.rail,false,'without the preference the faster coach stays');
  const back=fake({routes:()=>[bus(1000),scheduled(1980,'1830','1903')]});
  assert.equal((await returnLeg(back,{...input,prefer:'rail'},spot)).transit.rail,true);
  assert.equal((await returnLeg(fake({routes:()=>[bus(1000),scheduled(1980,'1830','1903')]}),input,spot)).transit.rail,false);
  assert.equal((await returnLeg(fake({routes:()=>[bus(1000),rail(9000)]}),{...input,prefer:'rail'},spot)).transit.rail,false,'a train over the limit does not replace the coach');
});

test('on the way back from a station, the taxi to it counts when judging whether the train fits the limit',async()=>{
  // Limit 2 h: train 5400 + 1800 station time + taxi (1200+600) = 9000 > 7200, so the 4000 coach stays.
  const a=fake({routes:()=>[bus(4000),scheduled(5400,'1900','2030')],drive:(f,t)=>t===station?{duration:1200}:{duration:3000}});
  assert.equal((await returnLeg(a,{...input,prefer:'rail'},spot,{via:'station',station})).transit.rail,false);
  const b=fake({routes:()=>[bus(4000),scheduled(3000,'1850','1940')],drive:(f,t)=>t===station?{duration:600}:{duration:3000}});
  assert.equal((await returnLeg(b,{...input,prefer:'rail'},spot,{via:'station',station})).transit.rail,true,'3000+1800+1200 fits');
});

// Live 2026-12-22: 北京 and 杭州 searched at the same moment and both rounds stopped with a rate-limit error, because each
// request paced only itself.
test('requests of different visitors share one line per AMap service; other services do not wait',async()=>{
  const times=[],shared={},start=performance.now();
  const fetcher=async url=>{times.push([new URL(url).pathname,performance.now()-start]);return {ok:true,json:async()=>({status:'1',pois:[],route:{transits:[]}})};};
  // A frozen clock makes the booked moments exact on a busy machine; only the lower bound of real time is checked.
  const visitor=()=>new Amap({getKey:()=>'fake',interval:40,now:()=>0,fetcher,shared});
  await Promise.all([visitor().placeText({keywords:'甲'}),visitor().placeText({keywords:'乙'}),visitor().placeText({keywords:'丙'}),visitor().search('丁丁')]);
  assert.deepEqual([...shared.slots],[['/v5/place/text',80],['/v3/place/text',0]]);
  assert.ok(times.filter(([p])=>p==='/v5/place/text')[2][1]>=76);
});
test('a call refused for speed is retried; only an exhausted allowance stops at once',async()=>{
  for(const infocode of ['10004','10019','10020','10021','10022','10029']){
    let calls=0;const a=new Amap({getKey:()=>'fake',interval:1,fetcher:async()=>({ok:true,json:async()=>++calls<3?{status:'0',infocode}:{status:'1',pois:[]}})});
    await a.placeText({keywords:'甲'});assert.equal(calls,3,infocode);
  }
  let calls=0;const busy=new Amap({getKey:()=>'fake',interval:1,fetcher:async()=>{calls++;return {ok:true,json:async()=>({status:'0',infocode:'10021'})};}});
  await assert.rejects(()=>busy.placeText({keywords:'甲'}),{code:'PROVIDER_BUSY',status:503});assert.equal(calls,6);
  for(const infocode of ['10003','10044']){
    calls=0;const spent=new Amap({getKey:()=>'fake',interval:1,fetcher:async()=>{calls++;return {ok:true,json:async()=>({status:'0',infocode})};}});
    await assert.rejects(()=>spent.placeText({keywords:'甲'}),{code:'PROVIDER_LIMIT'});assert.equal(calls,1);
  }
});
// Live 2026-12-22: 北京 → 避暑山庄 and → 承德南站 had coaches only, → 承德 centre had G3667 to 承德南.
test('without a train to the place, the train to the city centre plus a taxi is used',async()=>{
  const centre={...cityPoint,name:'无锡市',location:'120.31,31.49'};
  const legs=[{mode:'地铁',duration:1200},{mode:'铁路',name:'G3667',from:'北京朝阳',to:'无锡',toLocation:station.location,duration:3600,departureTime:'1800',arrivalTime:'1900',seats:[]},{mode:'公交',duration:1500}];
  const a=fake({routes:(o,d)=>d.name===centre.name?[rail(8100,{legs})]:[bus(29000)],drive:o=>o.name==='无锡站'?{duration:900}:{duration:12600}});
  a.cityByName=async()=>centre;a.search=()=>assert.fail('the hinted station is not needed');
  const r=await evaluateSpot(a,{...input,maxHours:3},spot,{stationHint:'无锡站'});
  assert.equal(r.transit.via,'station');assert.deepEqual(r.transit.trains,['G3667']);assert.equal(r.transit.station.name,'无锡站');
  assert.equal(r.transit.seconds,1200+1800+3600+900+600);assert.equal(r.fastest,'transit');
});

test('a driving card asks only for the drive back',async()=>{
  const a=fake({routes:()=>[bus(1000)],drive:()=>({duration:3000})});
  const r=await returnLeg(a,input,spot,{driveOnly:true});
  assert.equal(a.calls.filter(c=>c.kind==='transit').length,0);assert.equal(r.transit,null);assert.equal(r.drive.seconds,3000);
});
