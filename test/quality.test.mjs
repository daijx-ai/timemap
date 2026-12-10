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

// Live 2026-12-10 (scratchpad live/run-sh.json, run-bj.json): “出发当天天气未知” in the summary while the hero had a forecast,
// and 河坊街 + 清河坊历史文化特色街区 0.08 km apart in one round. Shapes below are copied from those saved sessions.
const liveLike=()=>({id:'live-sh',input:{departure:'2026-12-12T08:00',returnAt:'2026-12-13T18:00'},prefs:{styles:['food'],hours:3,mode:'drive'},rounds:[{
 summary:'河坊街单程2小时8分，出发当天天气未知，建议出发前再确认；出发当天 12-12 小雨转中雨，注意安排',
 weather:[{name:'河坊街',days:[{date:'2026-12-12',day:'小雨',night:'中雨'}]}],
 spots:[{style:'food',spot:{name:'河坊街',amapName:'河坊街景区',city:'杭州市',location:'120.169895,30.240584',typecode:'061000',tags:['特色街区']},leg:{drive:{seconds:7674,bufferSeconds:0}}},
  {style:'food',spot:{name:'清河坊历史文化特色街区',amapName:'清河坊历史文化特色街区',city:'杭州市',location:'120.169899,30.239827',typecode:'061000',tags:['特色街区']},leg:{drive:{seconds:7754,bufferSeconds:0}}},
  {style:'food',spot:{name:'普宁寺街',city:'承德市',location:'117.952,41.008',typecode:'061000',tags:['特色街区']},leg:{drive:{seconds:7000,bufferSeconds:0}}},
  {style:'food',spot:{name:'避暑山庄街',city:'承德市',location:'117.937,40.987',typecode:'061000',tags:['特色街区']},leg:{drive:{seconds:7000,bufferSeconds:0}}}]}]});
test('quality: a summary that calls the weather unknown beside a forecast fails',()=>{
 const s=liveLike(),e=checkRound(s,0).errors.join('\n');assert.match(e,/总结说天气未知.*河坊街.*12-12/);
 s.rounds[0].weather[0].outside=true;assert.doesNotMatch(checkRound(s,0).errors.join('\n'),/天气未知/);
 const ok=liveLike();ok.rounds[0].summary='河坊街单程2小时8分';assert.doesNotMatch(checkRound(ok,0).errors.join('\n'),/天气未知/);
});
test('quality: two places within 2 km in one round fail, 2.7 km apart pass',()=>{
 const e=checkRound(liveLike(),0).errors.join('\n');assert.match(e,/河坊街 和 清河坊历史文化特色街区 相距 0\.08 公里/);assert.doesNotMatch(e,/普宁寺街 和 避暑山庄街/);
});
