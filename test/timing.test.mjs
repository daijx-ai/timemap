import test from 'node:test';
import assert from 'node:assert/strict';
import example from '../public/examples/xian.json' with {type:'json'};
import {evaluateSpot,returnLeg} from '../lib/legs.mjs';
import {routeTiming,refreshRecordedTrip} from '../public/timing.js';
import {pickMode,duration} from '../public/format.js';

const HALF=1800;
const input={origin:{name:'西安钟楼',location:'108.947030,34.259430',citycode:'029',adcode:'610104'},departure:'2026-12-12T08:00',returnAt:'2026-12-15T18:00',maxHours:4,bufferMinutes:30};
const spot={name:'龙门石窟',city:'洛阳市',citycode:'0379',adcode:'410311',location:'112.477482,34.558727'};
const provider=(routes,drive=null)=>({
  async routes(){return {strategy:'8',routes:structuredClone(routes)};},
  async driving(from,to){return typeof drive==='function'?drive(from,to):drive;}
});
const train=(departureTime,arrivalTime,duration=3600,name='G1')=>({mode:'铁路',name,departureTime,arrivalTime,duration});
const walk=duration=>({mode:'步行',duration});
const route=(...legs)=>({legs,hasRail:true,duration:legs.reduce((s,l)=>s+l.duration,0)});
const check=(routes,opts={})=>evaluateSpot(provider(routes),{...input,...opts},spot);

// Live 2026-12-22, 北京 08:00: AMap gave only the 18:37 train to 石家庄 (12306 has one every few minutes from 07:00), and
// 0.8.6 counted ten hours of waiting at home, so no city by train was within the limit.
test('高德只给了傍晚的车次时，不把白天的空档算成候车',async()=>{
  for(const [dep,arr] of [['0810','0918'],['1837','1945'],['2350','0058']]){
    const out=await check([route(walk(1200),train(dep,arr,4080),walk(600))]);
    assert.equal(out.fastSeconds,1200+HALF+4080+600,dep);
    assert.equal(out.fits,true,dep);
    assert.equal(out.transit.bufferSeconds,HALF);
  }
  const back=await returnLeg(provider([route(train('0900','1000'),walk(300))],{duration:900}),input,spot,{via:'station',station:{...spot,name:'洛阳龙门站'}});
  assert.equal(back.transit.seconds,900+600+HALF+3600+300);
});

test('进站 30 分钟只算一次，高德总时间里已含的不再叠加',()=>{
  const r=route(walk(1200),train('1000','1100'));
  assert.equal(routeTiming(r,HALF).seconds,1200+HALF+3600);
  assert.equal(routeTiming({...r,duration:r.duration+1740},HALF).seconds,1200+HALF+3600);
  assert.equal(routeTiming({...r,duration:r.duration+2400},HALF).seconds,1200+2400+3600);
});

test('多个车次比较整段门到门时间，发车早晚不影响',async()=>{
  const slow=route(train('0840','1010',5400,'D2')),fast=route(train('1900','2000',3600,'G9'));
  const r=await check([slow,fast]);
  assert.equal(r.transit.trains[0],'G9');
  assert.equal(r.fastSeconds,HALF+3600);
});

test('中途换车按真实时刻等，来不及换乘的方案不采用',async()=>{
  const ok=route(train('0900','1000'),walk(600),train('1050','1150',3600,'G2'));
  assert.deepEqual(routeTiming(ok,HALF).waits,[HALF,0,2400]);
  assert.equal((await check([ok])).fastSeconds,HALF+3600+600+2400+3600);
  assert.equal((await check([route(train('0900','1000'),walk(900),train('1010','1110'))])).transit,null);
});

test('跨午夜和写明日期的换乘按日期推进，时刻不全的结果只作参考',async()=>{
  const night=routeTiming(route(train('2350','0050'),walk(600),train('0130','0230')),HALF);
  assert.deepEqual(night.waits,[HALF,0,HALF]);
  assert.equal(night.seconds,HALF+3600+600+HALF+3600);
  const dated=routeTiming(route({...train('2200','2300'),departureDate:'20261212',arrivalDate:'20261212'},{...train('0100','0200'),departureDate:'2026-12-13',arrivalDate:'2026-12-13'}),HALF);
  assert.equal(dated.waits[1],7200);
  const unknown=await check([route(train('',''))]);
  assert.equal(unknown.transit.routes[0].timing.kind,'estimate');
  assert.equal(unknown.transit.reference,true);
  assert.equal(unknown.fits,false);
  assert.equal(pickMode(unknown,'rail',4).fits,false);
  assert.equal((await check([route(train('','')),route(train('1000','1100',3600,'D2'))])).transit.trains[0],'D2');
});

// The record published with 0.8.6: 西安钟楼 → 龙门石窟, waiting counted from 08:00 to G322 at 10:09, "4 小时 3 分".
const legacy=()=>{
  const legs=[walk(200),{mode:'地铁',duration:1650},train('1009','1124',4500,'G322'),{mode:'地铁',duration:480},walk(377),{mode:'公交',duration:830},walk(1304)];
  return {
    leg:{straightKm:326,fastest:'transit',fastSeconds:14609,fits:false,drive:{seconds:18819,bufferSeconds:0},transit:{seconds:14609,bufferSeconds:0,via:'station',reference:true,rail:true,railSeconds:12240,transferSeconds:2369,directSeconds:15231,
      routes:[{hasRail:true,duration:11100,legs,timing:{kind:'clock',seconds:12240,waits:[0,0,5890],rides:[200,1650,4500],extra:0,bufferSeconds:0}}]}},
    back:{transit:{seconds:15770,bufferSeconds:0,transferSeconds:2719,rail:true,routes:[{hasRail:true,duration:8280,legs:[train('2037','2153',4560,'G3297'),{mode:'地铁',duration:1590},walk(200)],timing:{kind:'clock',seconds:13051,waits:[6701,0,0],rides:[4560,1590,200],extra:0,bufferSeconds:0}}]},drive:{seconds:19052,bufferSeconds:0}}
  };
};
test('浏览器里存着的旧结果按新算法更正，重复打开不再变化',()=>{
  const x=legacy();
  assert.equal(refreshRecordedTrip(x,input,4),true);
  assert.equal(x.leg.transit.seconds,200+1650+HALF+4500+2369);
  assert.equal(x.leg.fastSeconds,x.leg.transit.seconds);
  assert.equal(x.leg.fits,true);
  assert.equal(x.back.transit.seconds,2719+4560+1590+200+1930,'AMap itself counts 1930 s before this train');
  const once=structuredClone(x);
  assert.equal(refreshRecordedTrip(x,input,4),false);
  assert.deepEqual(x,once);
  // Records before 0.8.6 had no timing at all.
  const older=legacy();
  for(const t of [older.leg.transit,older.back.transit])delete t.routes[0].timing;
  Object.assign(older.leg.transit,{seconds:10519,railSeconds:8109,bufferSeconds:41});
  refreshRecordedTrip(older,null,4);
  assert.equal(older.leg.transit.seconds,once.leg.transit.seconds);
});

const record=name=>example.rounds[0].spots.find(x=>x.spot.name===name);
test('西安示例：每张卡片都能从保存的分段算回同一个时间，6 个都在 4 小时内',async()=>{
  const {spots}=example.rounds[0],now={...example.input,...input,departure:example.input.departure,returnAt:example.input.returnAt,maxHours:4};
  assert.equal(spots.filter(x=>x.leg.fits).length,6);
  for(const x of spots){
    const t=x.leg.transit,again=structuredClone(x);
    assert.equal(refreshRecordedTrip(again,now,4),false,x.spot.name);
    const out=await evaluateSpot(provider(t.routes,from=>t.station&&from.name===t.station.name?{duration:t.transferSeconds-600}:{duration:x.leg.drive.seconds}),now,x.spot);
    assert.equal(out.fastSeconds,x.leg.fastSeconds,x.spot.name);
    assert.equal(out.fits,x.leg.fits,x.spot.name);
  }
  const {leg,back}=record('龙门石窟'),wait=leg.transit.routes[0].timing.waits;
  assert.deepEqual(wait,[0,0,HALF]);
  const home=await returnLeg(provider(back.transit.routes,{duration:back.transit.transferSeconds-600}),now,record('龙门石窟').spot,{via:'station',station:leg.transit.station});
  assert.equal(home.transit.seconds,back.transit.seconds);
});

test('首页、图示和使用说明与西安示例的门到门时间一致',async()=>{
  const {readFileSync}=await import('node:fs');
  const read=file=>readFileSync(new URL('../'+file,import.meta.url),'utf8').replace(file.endsWith('.html')?/<[^>]+>/g:'','').replaceAll(' ','');
  const near=record('龙门石窟').leg.fastSeconds,far=record('麦积山石窟').leg.fastSeconds;
  assert.ok(near<far&&far<=4*3600&&record('麦积山石窟').leg.straightKm<record('龙门石窟').leg.straightKm);
  for(const file of ['README.md','xian.svg','public/index.html']){
    const text=read(file);
    assert.ok(text.includes(duration(near)),file);
    assert.doesNotMatch(text,/2小时5[57]分|3小时22分|4小时3分|08:00出发|武当山/,file);
  }
  for(const file of ['README.md','xian.svg'])assert.ok(read(file).includes(duration(far)),file);
  // Live check 2026-12-22: the opening note still named the previous record's day after the example was replaced.
  const day=example.id.match(/\d{4}-\d\d-\d\d$/)[0];
  for(const file of ['README.md','xian.svg','public/index.html','public/app.js']){
    const named=[...read(file).matchAll(/(\d{4}-\d\d-\d\d)(?:历史记录|的?高德(?:路线)?记录|查好的例子|查的)/g)].map(m=>m[1]);
    assert.ok(named.length,file);assert.deepEqual([...new Set(named)],[day],`${file}：示例日期要和 xian.json 一致`);
  }
  assert.deepEqual([...read('xian.svg').matchAll(/M206(?:144|239)h([\d.]+)/g)].map(m=>m[1]),[near,far].map(n=>(524*n/14400).toFixed(2)));
});
