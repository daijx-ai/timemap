import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {Trains,parseTrains} from '../lib/trains.mjs';
import {createHandler} from '../lib/app.mjs';
import {catchable,typicalRide} from '../public/timing.js';
// Invented trains only: VariFlight's terms do not allow publishing its data (see lib/trains.mjs).
const now=()=>Date.parse('2026-12-22T12:00:00+08:00');
const T=(name,depart,arrive,from='甲北',to='乙东')=>({name,from,to,depart,arrive,minutes:60,price:100});
const leg={name:'G1',from:'甲北站',to:'乙东站'};

test('only trains between the two timed stations that can still be reached are listed, earliest first',()=>{
  const all=[T('G9','18:10','19:10'),T('G5','09:01','10:01'),T('G3','09:00','10:00'),T('K7','09:30','12:00'),T('G4','09:20','10:20','甲西'),T('G6','09:40','10:40','甲北','乙')];
  const r=catchable(all,leg,541);
  assert.deepEqual(r.shown.map(t=>t.name),['G5','G9']);assert.equal(r.count,2);assert.equal(r.last.name,'G9');
  assert.deepEqual(catchable(all,leg,541,1).shown.map(t=>t.name),['G5']);assert.equal(catchable(all,leg,541,1).count,2);
  assert.deepEqual(catchable(all,leg,1100),{shown:[],count:0,last:all[0]});
  assert.deepEqual(typicalRide([...all,{...T('G2','06:00','08:00'),minutes:90},{...T('G8','07:00','09:00'),minutes:95},{...T('G0','07:30','09:00'),minutes:80}],leg),{minutes:80,count:6});
  assert.equal(typicalRide([],leg),null);
  const paid=(name,depart,price,seat='二等座')=>({...T(name,depart,'12:00'),price,seat});
  assert.deepEqual(typicalRide([paid('G2','06:00',62),paid('G4','07:00',93),paid('G6','08:00',93),paid('G8','09:00',300,'商务座')],leg),{minutes:60,count:4,seat:'二等座',price:93},'the fare most trains ask, of the same seat');
  assert.deepEqual(catchable(all,{...leg,name:'K1'},560).shown.map(t=>t.name),['K7','G9'],'a slow train as the example allows every kind');
  assert.deepEqual(catchable([],leg,0),{shown:[],count:0,last:null});
});
test('a train search needs two station names and a day on sale; nothing else reaches the paid service',()=>{
  const t=new Trains({getKey:()=>'k',now});
  assert.deepEqual(t.query({from:'甲北站',to:'乙东',date:'2026-12-22'}),{from:'甲北',to:'乙东',date:'2026-12-22'});
  assert.equal(t.query({from:'甲北',to:'乙东',date:'2027-01-05'}).date,'2027-01-05');
  for(const bad of [{},{from:'甲北',to:'x"; drop',date:'2026-12-22'},{from:'甲北',to:'乙东',date:'明天'}])assert.throws(()=>t.query(bad),{code:'BAD_INPUT'});
  for(const date of ['2026-12-21','2027-01-06'])assert.throws(()=>t.query({from:'甲北',to:'乙东',date}),{code:'NO_TRAINS'});
});
test('/api/trains checks the question before the per-minute limit and reports a missing key',async()=>{
  const limited=[],make=trains=>createHandler({readConfig:()=>({}),origins:['http://localhost'],provider:{},mcp:{},llm:{},trains,limit:async k=>{limited.push(k);}});
  const ask=(h,data)=>h(new Request('http://localhost/api/trains',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)}));
  const ok=make({query:q=>q,find:async()=>[T('G1','08:00','09:00')]});
  assert.equal((await (await ask(ok,{from:'甲北'})).json()).trains[0].name,'G1');assert.deepEqual(limited,['trains']);
  const none=make(new Trains({getKey:()=>'',now}));
  assert.equal((await ask(none,{})).status,400);assert.equal(limited.length,1);
  assert.equal((await ask(none,{from:'甲北',to:'乙东',date:'2026-12-23'})).status,503);
});

const raw=(...rows)=>({code:200,data:{code:0,msg:'ok',data:rows}});
const row=(extra={})=>({trainNumber:'G1',fromStation:'甲北',toStation:'乙东',fromTime:'09:01',toTime:'10:09',useTime:68,seatLists:[{seatName:'商务座',seatPrice:300,ticketLeft:1},{seatName:'无座',seatPrice:76},{seatName:'二等座',seatPrice:76}],...extra});
test('a train keeps its times and the second-class or hard-seat fare; an incomplete row is left out',()=>{
  assert.deepEqual(parseTrains(raw(row())),[{name:'G1',from:'甲北',to:'乙东',depart:'09:01',arrive:'10:09',minutes:68,seat:'二等座',price:76}]);
  assert.equal(parseTrains(raw(row({trainNumber:'K1',seatLists:[{seatName:'硬卧',seatPrice:90},{seatName:'硬座',seatPrice:40}]})))[0].price,40);
  assert.equal(parseTrains(raw(row({seatLists:[]})))[0].price,null);
  assert.deepEqual(parseTrains(raw(row({useTime:null}),row({fromTime:'--:--'}))),[]);
  assert.deepEqual(parseTrains({code:200,data:{error_code:3,error:'x'}}),[]);
});
test('the same stations and day are paid for once; the day has a ceiling; a failure stores nothing and hides the key',async()=>{
  const kv=new Map(),store={get:async k=>kv.get(k)??null,put:(k,v)=>{kv.set(k,v);}};let calls=0,answer=()=>Response.json(raw(row()));
  const make=()=>new Trains({getKey:()=>'secret-key',now,store,fetcher:async(url,opt)=>{calls++;assert.equal(opt.headers['X-VARIFLIGHT-KEY'],'secret-key');assert.deepEqual(JSON.parse(opt.body),{endpoint:'trainStanTicket',params:{from:'甲北',to:'乙东',date:'2026-12-26'}});return answer();}});
  const q={from:'甲北',to:'乙东',date:'2026-12-26'};
  await make().find(q);assert.equal((await make().find(q))[0].name,'G1');assert.equal(calls,1,'a new server instance reads the stored list');
  kv.delete('trains|甲北|乙东|2026-12-26');answer=()=>new Response('no balance secret-key',{status:403});
  await assert.rejects(()=>make().find(q),e=>e.code==='TRAINS_UNAVAILABLE'&&!e.message.includes('secret'));assert.equal(kv.has('trains|甲北|乙东|2026-12-26'),false);
  kv.set('trains-used|2026-12-22',60);await assert.rejects(()=>make().find(q),{code:'TRAINS_LIMIT'});assert.equal(calls,2);
});

// Every card draws "怎么去" while it is still closed. 2026-12-22: that drawing alone paid for a lookup per rail place.
test('drawing a card asks for no trains; opening its details asks once',async()=>{
  const source=fs.readFileSync(new URL('../public/app.js',import.meta.url),'utf8'),a=source.indexOf('function leaveNote('),b=source.indexOf('const ROUGH_TEXT',a);
  assert.ok(a>=0&&b>a,'leaveNote … fillTrains moved: update this slice');
  const calls=[],slots=[];
  const ctx=vm.createContext({state:{session:{}},isRecording:()=>false,railClock:()=>'09:00–10:00',duration:String,money:String,icon:()=>null,catchable,Map,Math,
    node:(tag,attrs={},...children)=>{const e={tag,children,append(...v){this.children.push(...v);},replaceChildren(...v){this.children=v;}};if(attrs.class==='trains-slot')slots.push(e);return e;},
    api:async(path,body)=>{calls.push([path,body.from,body.to,body.date]);return {trains:[T('G5','09:30','10:30')]};}});
  vm.runInContext(source.slice(a,b),ctx);
  const transit={routes:[{timing:{kind:'clock',waits:[1800]},legs:[{mode:'铁路',...leg,duration:3600}]}]},details={querySelectorAll:()=>slots};
  ctx.leaveNote(transit,'2026-12-26T08:00');assert.deepEqual(calls,[]);
  ctx.showTrains(details);ctx.showTrains(details);await new Promise(setImmediate);
  assert.deepEqual(calls,[['/api/trains','甲北站','乙东站','2026-12-26']]);assert.equal(slots[0].children.at(-1).tag,'ul');
  assert.match(JSON.stringify(slots[0]),/09:00 前出门/);
  const missed=async (time,lead=0)=>{
    slots.length=0;ctx.leaveNote(transit,'2026-12-26T'+time,lead,'离开景区');ctx.showTrains(details);
    await new Promise(setImmediate);return JSON.stringify(slots[0]);
  };
  assert.match(await missed('09:01',1201),/赶不上.*08:39 前离开景区/);
  assert.match(await missed('08:39',1201),/08:39 前离开景区/);
  assert.match(await missed('08:40',1201),/赶不上/);
  assert.equal(calls.length,1,'调整接驳时间只重算出门时刻，不重复查同一天');
  // No answer (the service is down or the day's lookups are used up): the visitor is sent to 12306 once, never left with a blank.
  const said=async typical=>{slots.length=0;const n=ctx.leaveNote({...transit,typical},'2026-12-26T08:00');ctx.showTrains(details);await new Promise(setImmediate);return JSON.stringify(n).match(/班次请查 12306/g)?.length;};
  for(const answer of [async()=>{throw new Error('down');},async()=>({trains:[]})]){ctx.api=answer;vm.runInContext('trainJobs.clear()',ctx);assert.equal(await said(true),1);vm.runInContext('trainJobs.clear()',ctx);assert.equal(await said(false),1);}
});

test('同站同日复用明细，换日重新算时长和票价，不借用其他日期的车次',async()=>{
  const calls=[],kv=new Map(),store={get:async k=>kv.get(k),put:(k,v)=>kv.set(k,v)};
  const make=()=>new Trains({getKey:()=>'k',now,store,fetcher:async(u,o)=>{
    const {date}=JSON.parse(o.body).params;calls.push(date);
    const sat=date==='2026-12-26';
    return Response.json(raw(row({fromTime:'09:00',toTime:sat?'10:00':'10:40',useTime:sat?60:100,seatLists:[{seatName:'二等座',seatPrice:sat?80:110}]})));
  }});
  const t=make(),sat={...leg,date:'2026-12-26'},sun={...leg,date:'2026-12-27'};
  assert.deepEqual(await t.ride(sat),{minutes:60,count:1,seat:'二等座',price:80});
  assert.deepEqual(await t.ride(sun),{minutes:100,count:1,seat:'二等座',price:110});
  assert.equal((await make().ride(sat)).price,80);
  assert.equal((await make().find(t.query(sun)))[0].minutes,100);
  assert.equal(await t.ride({...sat,date:'2027-01-23'}),null);
  assert.equal(await new Trains({getKey:()=>'',now}).ride(sat),null);
  assert.equal(await t.ride({...sat,from:'x'}),null);
  assert.deepEqual(calls,[sat.date,sun.date]);
});

test('同一实例并发估算不能挤占最后 12 次明细额度，已查日期仍可用',async()=>{
  let used=47,calls=0;
  const cache=new Map(),store={get:async k=>k.startsWith('trains-used')?used:null,put:(k,v)=>{if(k.startsWith('trains-used'))used=v;}};
  const make=()=>new Trains({getKey:()=>'k',now,cache,store,fetcher:async()=>{calls++;return Response.json(raw(row()));}});
  const first={...leg,date:'2026-12-26'},second={...leg,date:'2026-12-27'};
  const results=await Promise.all([make().ride(first),make().ride(second)]);
  assert.equal(results.filter(Boolean).length,1);
  assert.equal(calls,1);assert.equal(used,48);
  assert.equal((await make().ride(first)).minutes,68);
  assert.equal((await make().find(make().query(second)))[0].minutes,68);
  assert.equal(used,49);assert.equal(calls,2);
});
