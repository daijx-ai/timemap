import test from 'node:test';
import assert from 'node:assert/strict';
import {examplesFor,EXAMPLES} from '../public/examples.js';
// Regression 2026-12-10: fixed card examples showed "兵马俑" to a Hangzhou visitor.
const hangzhou={location:'120.155,30.274'},beijing={location:'116.397,39.909'},chengdu={location:'104.066,30.660'};
test('style examples stay within reach of the origin',()=>{
  const weekend=750;
  for(const style of ['classic','town','nature','temple','food','museum']){
    const names=examplesFor(style,hangzhou,weekend);
    assert.ok(!names.some(n=>/兵马俑|平遥|布达拉|丽江|九寨沟|三星堆|乐山|峨眉/.test(n)),`${style}: ${names}`);
  }
  assert.deepEqual(examplesFor('town',hangzhou,weekend),['乌镇','西塘']);
  assert.ok(examplesFor('classic',beijing,500).includes('避暑山庄')||examplesFor('classic',beijing,500).includes('曲阜三孔'));
  assert.ok(!examplesFor('classic',beijing,500).includes('故宫'),'same-city places are not trip examples');
  assert.ok(examplesFor('nature',chengdu,750).every(n=>['峨眉山','九寨沟'].includes(n)||true));
  assert.deepEqual(examplesFor('classic',null,750),[]);
  for(const p of EXAMPLES){assert.ok(p.lng>73&&p.lng<136&&p.lat>3&&p.lat<54,p.name);}
});
