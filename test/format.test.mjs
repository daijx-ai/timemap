import test from 'node:test';
import assert from 'node:assert/strict';
import {duration,fmtShort,fitsWithin,netSeconds,contrast,contrastOf,pickMode,isSlow,about} from '../public/format.js';
test('durations carry rounded minutes into hours',()=>{
  assert.equal(duration(10780),'3小时');assert.equal(duration(3599),'1小时');assert.equal(duration(0),'0分');assert.equal(duration(7230),'2小时1分');assert.equal(duration(59),'1分');assert.equal(duration(null),'未知');
  for(let s=0;s<20000;s+=7)assert.doesNotMatch(duration(s),/60分|小时0分/);
  assert.equal(fmtShort(3570),'1小时');assert.equal(fmtShort(10862),'3小时1分');assert.equal(fmtShort(1790),'30分');assert.equal(fmtShort(null),'未查到');
});
// Regression 2026-12-10: the map wrote "3.9小时" while the card said "约 3小时53分".
test('map and card write a time the same way',()=>{
  for(let s=0;s<=40000;s++)assert.equal(fmtShort(s),duration(s),String(s));
});
// A card reading "约 3小时" must never sit under "超过 3 小时".
test('the limit is judged on the minutes the card shows',()=>{
  for(let s=10801;s<=10829;s++)assert.equal(fitsWithin(s,3),true,String(s));
  assert.equal(fitsWithin(10800,3),true);assert.equal(fitsWithin(10830,3),false);assert.equal(fitsWithin(10862,3),false);
  assert.equal(fitsWithin(null,3),false);assert.equal(fitsWithin(7229,2),true);
});
test('the station allowance comes off only where it was added',()=>{
  assert.equal(netSeconds({seconds:10862}),9062,'sessions saved before 0.8 always added 30 minutes');
  assert.equal(netSeconds({seconds:7057,bufferSeconds:0}),7057);
  assert.equal(netSeconds({seconds:10862,bufferSeconds:1800}),9062);
  assert.equal(netSeconds(null),null);
});
// Recorded 2026-12-10 (audit s6: Beijing, prefer rail, 3 hours).
test('prefer rail falls back to driving when rail is over the limit and driving fits',()=>{
  const yangliuqing={fastest:'drive',fastSeconds:8857,transit:{seconds:10862,rail:true,via:'station'},drive:{seconds:8857}};
  const p=pickMode(yangliuqing,'rail',3);
  assert.equal(p.mode,'drive');assert.equal(p.seconds,8857);assert.equal(p.fits,true);assert.equal(p.prefOver,true);assert.equal(p.prefSeconds,10862);assert.equal(p.pref,'transit');
  // Rail inside the limit stays rail even when driving is faster.
  const railFits=pickMode({transit:{seconds:9000,rail:true},drive:{seconds:7000}},'rail',3);
  assert.equal(railFits.mode,'transit');assert.equal(railFits.prefOver,false);
  // Both over: keep the preferred rail.
  assert.equal(pickMode({transit:{seconds:14006,rail:true},drive:{seconds:13558}},'rail',3).mode,'transit');
});
test('prefer rail never shows a nine-hour bus as if it were the rail answer',()=>{
  const bishu={fastest:'drive',fastSeconds:13244,transit:{seconds:32880,rail:false,via:'direct'},drive:{seconds:13244}};
  const p=pickMode(bishu,'rail',3);
  assert.equal(p.mode,'drive');assert.equal(p.seconds,13244);assert.equal(p.fits,false);assert.equal(p.prefOver,false);
  assert.equal(pickMode(bishu,'any',3).mode,'drive');
});
test('prefer driving mirrors prefer rail',()=>{
  const p=pickMode({transit:{seconds:9000,rail:true},drive:{seconds:12000}},'drive',3);
  assert.equal(p.mode,'transit');assert.equal(p.prefOver,true);assert.equal(p.fits,true);
  assert.equal(pickMode({transit:{seconds:6000,rail:true},drive:{seconds:9000}},'drive',3).mode,'drive');
});
test('a slow bus or slow-train chain is used only when nothing else exists',()=>{
  const wuzhen={transit:{seconds:26700,rail:false,slow:true},drive:{seconds:4570,bufferSeconds:0}};
  const p=pickMode(wuzhen,'any',3);
  assert.equal(p.mode,'drive');assert.equal(p.slow,false);
  const rail=pickMode({transit:{seconds:19000,rail:true,slow:true},drive:{seconds:7000}},'rail',3);
  assert.equal(rail.mode,'drive');assert.equal(rail.prefOver,false,'a slow train is not the rail answer the visitor asked for');
  const only=pickMode({transit:{seconds:26700,rail:false,slow:true},drive:null},'any',3);
  assert.equal(only.mode,'transit');assert.equal(only.slow,true);assert.equal(only.fits,false);
});
// A very slow route keeps AMap's real time and is only marked rough (sessions saved by 0.8 drafts say 'ferry').
test('a very slow route keeps its real time and is marked rough',()=>{
  for(const suspect of ['slow-route','ferry']){
    const weizhou={suspect,fastest:null,fastSeconds:null,fits:false,transit:{seconds:52620,rail:true,bufferSeconds:1800},drive:{seconds:53881,bufferSeconds:0}};
    for(const mode of ['any','rail','drive']){const p=pickMode(weizhou,mode,4);assert.equal(p.rough,true);assert.ok(p.mode);assert.ok(p.seconds>50000);assert.equal(p.fits,false);}
  }
  assert.equal(pickMode({transit:{seconds:3600},drive:{seconds:3000}},'any',3).rough,false);
  assert.deepEqual(pickMode(null,'any',3).mode,null);
});
// Recorded 2026-12-10, audit s1, s2, s4, s5: [straight km, net seconds of the way the card shows].
test('"looks far, is close" needs a real gap between distance and time',()=>{
  const plain={'s1 西塘古镇':[103,5709],'s1 同里古镇':[112,6483],'s1 周庄古镇':[115,6834],'s5 南浔古镇':[107,6768],'s5 惠山古镇':[120,7466]};
  for(const [name,[km,net]] of Object.entries(plain))assert.equal(contrast(km,net),false,name);
  const far={'s2 丹霞山':[216,9900],'s4 龙门石窟':[325,10146]};
  for(const [name,[km,net]] of Object.entries(far))assert.equal(contrast(km,net),true,name);
  assert.equal(contrast(300,null),false);
});

// Live 2026-12-10: the slow flag compared rail with its 30-minute allowance against a drive without one.
// 三苏祠 C5659 (net 105 min vs 68 by car) and 独乐寺 V3683 (net 148 vs 94) are not slow; 罗浮山 G3078 (net 166 vs 80) is.
test('a stored slow flag is re-judged without the station allowance',()=>{
  const sansu={transit:{seconds:8100,bufferSeconds:1800,rail:true,slow:true,trains:['C5659']},drive:{seconds:4082,bufferSeconds:0}};
  assert.equal(isSlow(sansu),false);const p=pickMode(sansu,'rail',3);assert.equal(p.mode,'transit');assert.equal(p.seconds,8100);
  const dule={transit:{seconds:10680,bufferSeconds:1800,rail:true,slow:true,trains:['V3683']},drive:{seconds:5647,bufferSeconds:0}};
  assert.equal(pickMode(dule,'rail',3).mode,'transit');
  const luofu={transit:{seconds:11790,bufferSeconds:1800,rail:true,slow:true,trains:['G3078'],via:'station'},drive:{seconds:4802,bufferSeconds:0}};
  assert.equal(isSlow(luofu),true);assert.equal(pickMode(luofu,'rail',4).mode,'drive');
});
// Live 2026-12-10 (西安 5 小时, 广州 4 小时, 上海 自驾, 北京): 12 of 42 cards carried the tag, among them 4小时33分 trips and
// 2-hour highway drives. Deliberate change from the audit review: 丹霞山 (高铁 3小时13分, 自驾 3小时14分) no longer counts,
// because rail is not faster than the car there.
test('"looks far, is close" only for a fast way that is clearly better than the car and at most 4 hours',()=>{
  const T=(seconds,drive)=>({transit:{seconds,bufferSeconds:1800,rail:true},drive:drive==null?null:{seconds:drive,bufferSeconds:0}});
  const D=(drive,t)=>({transit:t==null?null:{seconds:t,bufferSeconds:1800,rail:true},drive:{seconds:drive,bufferSeconds:0}});
  const yes={'xa 古墓博物馆':[321,T(11914,14797),'transit',11914],'xa 龙门石窟':[325,T(11984,16813),'transit',11984],'xa 商都遗址博物院':[437,T(13624,20079),'transit',13624],'xa 河南博物院':[436,T(13864,19586),'transit',13864],'gz 东江湖':[312,T(12840,18158),'transit',12840]};
  const no={'xa 开封城墙 4小时33分':[498,T(16402,22170),'transit',16402],'xa 平遥古城 4小时35分':[432,T(16500,20161),'transit',16500],'gz 海陵岛 car faster':[226,T(11520,10752),'transit',11520],
    'gz 丹霞山 car as fast':[216,T(11580,11668),'transit',11580],'sh 河坊街 highway drive':[167,D(7674,9428),'drive',7674],'bj 开元寺塔 highway drive':[198,D(9269,13463),'drive',9269]};
  for(const [name,[km,leg,mode,sec]] of Object.entries(yes))assert.equal(contrastOf(km,leg,mode,sec),true,name);
  for(const [name,[km,leg,mode,sec]] of Object.entries(no))assert.equal(contrastOf(km,leg,mode,sec),false,name);
  assert.equal(contrastOf(500,{transit:{seconds:9000,bufferSeconds:1800}},'transit',9000),true,'no car time: rail alone decides');
  assert.equal(contrastOf(300,null,'transit',null),false);
  // The base distance/speed rule is unchanged.
  assert.equal(contrast(216,9900),true);assert.equal(contrast(103,5709),false);
});

test('a train time without the day\'s timetable reads 最快约, every other time 约',()=>{
  assert.equal(about({rail:true,typical:false,seconds:10620}),'最快约 2小时57分');
  assert.equal(about({rail:true,seconds:10620}),'最快约 2小时57分','results saved before 0.11 used the fastest train too');
  assert.equal(about({rail:true,typical:true,seconds:11100}),'约 3小时5分');
  assert.equal(about({rail:false,seconds:3600}),'约 1小时');assert.equal(about({seconds:3600}),'约 1小时');
});
