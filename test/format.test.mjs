import test from 'node:test';
import assert from 'node:assert/strict';
import {duration,fmtShort} from '../public/format.js';
test('durations carry rounded minutes into hours',()=>{
  assert.equal(duration(10780),'3小时0分');assert.equal(duration(3599),'1小时0分');assert.equal(duration(7230),'2小时1分');assert.equal(duration(59),'1分');assert.equal(duration(null),'未知');
  for(let s=0;s<20000;s+=7)assert.doesNotMatch(duration(s),/60分/);
  assert.equal(fmtShort(3570),'1小时');assert.equal(fmtShort(1790),'30分');assert.equal(fmtShort(null),'未查到');
});
