import test from 'node:test';
import assert from 'node:assert/strict';
import {duration,fmtShort,fitsWithin,netSeconds,contrast,pickMode} from '../public/format.js';
test('durations carry rounded minutes into hours',()=>{
  assert.equal(duration(10780),'3小时0分');assert.equal(duration(3599),'1小时0分');assert.equal(duration(7230),'2小时1分');assert.equal(duration(59),'1分');assert.equal(duration(null),'未知');
  for(let s=0;s<20000;s+=7)assert.doesNotMatch(duration(s),/60分/);
  assert.equal(fmtShort(3570),'1小时0分');assert.equal(fmtShort(10862),'3小时1分');assert.equal(fmtShort(1790),'30分');assert.equal(fmtShort(null),'未查到');
});
// Regression 2026-12-10: the map wrote "3.9小时" while the card said "约 3小时53分".
test('map and card write a time the same way',()=>{
  for(let s=0;s<=40000;s++)assert.equal(fmtShort(s),duration(s),String(s));
});
// A card reading "约 3小时0分" must never sit under "超过 3 小时".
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
test('a place reached by ferry has no time and never fits',()=>{
  const weizhou={suspect:'ferry',fastest:null,fastSeconds:null,fits:false,transit:{seconds:52620,rail:true},drive:{seconds:53881}};
  for(const mode of ['any','rail','drive']){const p=pickMode(weizhou,mode,4);assert.equal(p.ferry,true);assert.equal(p.mode,null);assert.equal(p.seconds,null);assert.equal(p.fits,false);}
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
