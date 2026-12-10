import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {checkRound} from './quality-check.mjs';
const fixture=id=>JSON.parse(readFileSync(new URL(`./fixtures/quality/${id}.json`,import.meta.url)));
const errors=(id,i=0)=>checkRound(fixture(id),i).errors.join('\n');
test('quality: s1 passes the audited good round',()=>assert.deepEqual(checkRound(fixture('s1'),0).errors,[]));
test('quality: s6 round 2 catches all six over limit, 平遥 summary and rejected proximity',()=>{
 const e=errors('s6',1);console.log(e);assert.match(e,/上限内 0\/6/);assert.match(e,/平遥古城 374 分钟 > 180/);assert.match(e,/总结点名 平遥古城 未达标/);assert.match(e,/隆兴寺.*正定古城 0\.75 公里 < 5/);
});
test('quality: s4 catches the single museum',()=>{const e=errors('s4');console.log(e);assert.match(e,/博物馆只有 1 个/);});
test('quality: s5 catches only two food streets',()=>{const e=errors('s5');console.log(e);assert.match(e,/风格命中 2\/6/);});
test('quality: s3 catches two of five within limit and 三星堆 summary',()=>{const e=errors('s3');console.log(e);assert.match(e,/上限内 2\/5/);assert.match(e,/总结点名 三星堆博物馆 风格不符/);});
test('quality: checks same city cap and reports scene, round, and measured count',()=>{
 const s=fixture('s1');s.rounds[0].spots.forEach(x=>x.spot.city='同城');assert.ok(checkRound(s,0).errors.some(e=>/s1 第 1 轮 同城 6 个景点 > 2/.test(e)));
});
