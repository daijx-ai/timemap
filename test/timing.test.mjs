import test from 'node:test';
import assert from 'node:assert/strict';
import example from '../public/examples/xian.json' with {type:'json'};
import {evaluateSpot,returnLeg} from '../lib/legs.mjs';
import {pickMode} from '../public/format.js';

const {input}=example,record=name=>example.rounds[0].spots.find(x=>x.spot.name===name);
const {spot,leg,back}=record('龙门石窟');
const provider=(routes,drive=null)=>({
  async routes(){return {strategy:'8',routes:structuredClone(routes)};},
  async driving(from,to){return typeof drive==='function'?drive(from,to):drive;}
});
const train=(departureTime,arrivalTime,duration=3600,name='G1')=>({mode:'铁路',name,departureTime,arrivalTime,duration});
const walk=duration=>({mode:'步行',duration});
const route=(...legs)=>({legs,hasRail:true,duration:legs.reduce((s,l)=>s+l.duration,0)});
const check=(routes,opts={})=>evaluateSpot(provider(routes),{...input,...opts},spot);

test('西安钟楼 08:00 → G322 10:09–11:24 → 龙门石窟，原始分段与保存卡片均须超出 4 小时',async()=>{
  const t=leg.transit;
  const a=provider(t.routes,from=>from.name===t.station.name?{duration:t.transferSeconds-600}:{duration:leg.drive.seconds});
  const out=await evaluateSpot(a,input,spot);
  assert.equal(out.fastSeconds,204*60+2369);
  assert.equal(out.transit.railSeconds,204*60);
  assert.equal(out.transit.directSeconds,204*60+2991);
  for(const result of [out,leg]){
    assert.equal(result.transit.seconds,14609);
    assert.equal(result.fits,false);
    assert.equal(pickMode(result,'rail',4).fits,false);
  }
  assert.equal(record('洛阳古墓博物馆').leg.fastSeconds,14620);
  assert.equal(record('郑州商代都城遗址博物院').leg.fastSeconds,178*60+2245);
  assert.equal(record('武当山').leg.transit.seconds,(14*60+19+45)*60);
  assert.equal(example.rounds[0].spots.filter(x=>x.leg.fits).length,1);
});

test('返程 18:00 出发，含打车、换乘和候车，20:37–21:53 到站，再接地铁步行',async()=>{
  const a=provider(back.transit.routes,()=>({duration:2719-600}));
  const b=await returnLeg(a,input,spot,{via:'station',station:leg.transit.station});
  for(const x of [b,back])assert.equal(x.transit.seconds,233*60+1790);
});

test('比较每个车次，从起点算起，车程短的晚车不能挤掉早到方案',async()=>{
  const late=route(train('1200','1230',1800)),early=route(train('09:00','10:00',3600,'D2'));
  const r=await check([late,early]);
  assert.equal(r.transit.trains[0],'D2');
  assert.equal(r.fastSeconds,7200);
  assert.equal((await check([{...early,duration:7200}])).fastSeconds,7200);
  assert.equal((await check([route(walk(600),train('0840','0940'))])).fastSeconds,6000);
});

test('预留不足、赶不上换乘、早上探查的过时班次均不能推荐',async()=>{
  for(const r of [route(walk(601),train('0840','0940')),route(train('0900','1000'),walk(900),train('1010','1110')),{...route(train('0700','0800')),railProbe:true}]){
    assert.equal((await check([r])).transit,null);
  }
  const b=await returnLeg(provider([route(train('1900','2000'))],{duration:1500}),input,spot,{via:'station',station:leg.transit.station});
  assert.equal(b.transit,null);
});

test('跨午夜按车次计算，各站换乘分开，时刻不全的结果标为参考',async()=>{
  const r=route(train('2350','0050'),walk(600),train('0130','0230'));
  const out=await check([r],{departure:'2026-12-12T23:00'});
  assert.equal(out.fastSeconds,12600);
  assert.deepEqual(out.transit.routes[0].timing.waits,[3000,0,1800]);
  assert.equal(out.transit.reference,true);
  const partial=await check([route(train('',''))]);
  assert.equal(partial.transit.reference,true);
  assert.equal(partial.transit.routes[0].timing.kind,'estimate');
});

test('日期可以明确跨日，不把错过的同日列车自动顺延，缺失时刻不算达标',async()=>{
  const late=route({...train('0030','0130'),departureDate:'20261213',arrivalDate:'2026-12-13'});
  assert.equal((await check([late],{departure:'2026-12-12T23:30'})).fastSeconds,7200);
  const early=route({...train('0900','1000'),departureDate:'2026-12-11'});
  assert.equal((await check([early])).transit,null);
  const unbound=route(train('',''));
  const incomplete=await check([unbound]);
  assert.equal(incomplete.fits,false);
  assert.equal(pickMode(incomplete,'rail',4).fits,false);
  const dated=route(train('1000','1100',3600,'D2'));
  assert.equal((await check([unbound,dated])).transit.trains[0],'D2');
});

test('同名同车程、不同时刻的方案不能在策略合并时丢失',async()=>{
  const a=provider([]);
  let count=0;
  a.routes=async()=>({routes:[{...route(++count===1?train('0810','0910'):train('0900','1000')),duration:18000}]});
  const result=await evaluateSpot(a,input,spot);
  assert.equal(result.transit.routes[0].legs[0].departureTime,'0900');
  assert.equal(count,3);
});

test('旧记录按本轮时间重算，重复打开不叠加，缺时间时不借用其他轮次',async()=>{
  const {refreshRecordedTrip}=await import('../public/timing.js');
  const old=structuredClone(record('龙门石窟'));
  for(const t of [old.leg.transit,old.back.transit])delete t.routes[0].timing;
  Object.assign(old.leg.transit,{seconds:10519,railSeconds:8109,bufferSeconds:41,directSeconds:11141});
  Object.assign(old.leg,{fastSeconds:10519,fits:true});
  old.back.transit.seconds=10999;
  const missing=structuredClone(old);
  assert.equal(refreshRecordedTrip(old,input,4),true);
  assert.equal(refreshRecordedTrip(old,input,4),false);
  assert.equal(old.leg.fastSeconds,14609);
  assert.equal(old.leg.fits,false);
  assert.equal(old.back.transit.seconds,15770);
  refreshRecordedTrip(missing,null,4);
  assert.equal(missing.leg.transit.routes[0].timing.kind,'estimate');
  assert.equal(pickMode(missing.leg,'rail',4).mode,'drive');
});

test('页面、图示和使用说明与保存的门到门时间一致',async()=>{
  const {readFileSync}=await import('node:fs');
  const {duration}=await import('../public/format.js');
  const read=file=>readFileSync(new URL('../'+file,import.meta.url),'utf8').replaceAll(' ','');
  for(const file of ['README.md','xian.svg','public/index.html']){
    const text=read(file);
    assert.ok(text.includes(duration(leg.fastSeconds)),file);
    assert.doesNotMatch(text,/2小时55分/);
  }
  const bars=[...read('xian.svg').matchAll(/M206(?:144|239)h([\d.]+)/g)];
  assert.deepEqual(bars.map(m=>m[1]),[leg.fastSeconds,record('武当山').leg.fastSeconds].map(n=>(524*n/21600).toFixed(2)));
});
