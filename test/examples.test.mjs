import test from 'node:test';
import assert from 'node:assert/strict';
import {examplesFor,EXAMPLES} from '../public/examples.js';
// Regression 2026-12-10: fixed card examples showed "兵马俑" to a Hangzhou visitor.
const hangzhou={location:'120.155,30.274'},beijing={location:'116.419216,39.908756'},chengdu={location:'104.066,30.660'};
const guangzhou={location:'113.264385,23.129112'},xian={location:'108.940,34.341'},shanghai={location:'121.473701,31.230416'};
const STYLES=['classic','town','nature','temple','food','museum'];
// Every scenario below must still show some examples, so an empty answer cannot pass the exclusions.
const all=(origin,hours,mode)=>{const names=STYLES.flatMap(s=>examplesFor(s,origin,hours,mode));assert.ok(names.length>=3,`too few examples: ${names}`);return names;};
test('style examples stay within reach of the origin',()=>{
  for(const style of STYLES){
    const names=examplesFor(style,hangzhou,3,'any');
    assert.ok(!names.some(n=>/兵马俑|平遥|布达拉|丽江|九寨沟|三星堆|乐山|峨眉/.test(n)),`${style}: ${names}`);
  }
  assert.ok(!examplesFor('classic',beijing,5,'any').includes('故宫'),'same-city places are not trip examples');
  assert.deepEqual(examplesFor('classic',null,3,'any'),[]);
  for(const p of EXAMPLES){assert.ok(p.lng>73&&p.lng<136&&p.lat>3&&p.lat<54,p.name);}
});
// Audit 2026-12-10: these were on the cards but the real one-way time was far over the chosen limit.
test('examples never promise places the limit cannot reach',()=>{
  for(const mode of ['rail','any']){const names=all(beijing,3,mode);for(const n of ['平遥古城','五台山','云冈石窟'])assert.ok(!names.includes(n),`北京周末 ${mode}: ${names}`);}
  {const names=all(beijing,2,'any');for(const n of ['避暑山庄','五台山'])assert.ok(!names.includes(n),`北京当天: ${names}`);}
  {const names=all(guangzhou,3,'any');for(const n of ['涠洲岛','鼓浪屿'])assert.ok(!names.includes(n),`广州周末: ${names}`);}
  for(const hours of [2,3]){const names=all(chengdu,hours,'any');assert.ok(!names.includes('九寨沟'),`成都 ${hours} 小时: ${names}`);}
  {const names=all(xian,5,'any');for(const n of ['云冈石窟','三星堆博物馆'])assert.ok(!names.includes(n),`西安 5 小时: ${names}`);}
});
test('nearby classics still show up',()=>{
  assert.deepEqual(examplesFor('town',hangzhou,3,'any'),['乌镇','西塘']);
  assert.ok(examplesFor('food',shanghai,3,'drive').includes('平江路'),examplesFor('food',shanghai,3,'drive').join());
});
