import test from 'node:test';
import assert from 'node:assert/strict';
import {AmapMcp} from '../lib/mcp.mjs';
import {STYLES} from '../lib/styles.mjs';
import {travelDates,cleanPrefs,cleanRound,planSpots,finishSpots,MAX_SPOTS,reachKm,DeepSeek,displayName} from '../lib/ai.mjs';
// Closed fakes only; no network.
const shanghai={name:'上海市中心',location:'121.473701,31.230416',citycode:'021',adcode:'310101',address:''};
const cityData={'无锡':{name:'无锡市',location:'120.31,31.49',citycode:'0510',adcode:'320200'},'嘉兴':{name:'嘉兴市',location:'120.75,30.75',citycode:'0573',adcode:'330400'},'杭州':{name:'杭州市',location:'120.15,30.27',citycode:'0571',adcode:'330100'}};
// Shape returned by Amap.placeText (already normalized).
const pois={
  '灵山大佛':{id:'a',name:'灵山胜境-灵山大佛',location:'120.10,31.43',cityname:'无锡市',citycode:'',adcode:'',type:'风景名胜;风景名胜;国家级景点',typecode:'110202',rating:4.7,level:'5A',tags:['5A景区'],photos:['https://store.is.autonavi.com/showpic/x'],opentime:''},
  '乌镇西栅':{id:'b',name:'乌镇西栅景区',location:'120.48,30.75',cityname:'嘉兴市',citycode:'',adcode:'',type:'风景名胜;风景名胜;国家级景点',typecode:'110202',rating:4.8,level:'5A',tags:['5A景区'],photos:[],opentime:''},
  '西湖':{id:'c',name:'杭州西湖风景名胜区',location:'120.14,30.24',cityname:'杭州市',citycode:'',adcode:'',type:'风景名胜;风景名胜;世界遗产',typecode:'110201',rating:4.8,level:'5A',tags:['5A景区'],photos:[],opentime:''},
};
function fakeAmap(){return {searches:[],
  async cityByName(n){return cityData[String(n).replace(/市$/,'')]||null;},
  async search(q){this.searches.push(q);return {points:[{name:q.endsWith('站')?q:q+'站',location:'120.3,31.5',citycode:'',adcode:'',address:'火车站'}]};},
  async placeText({keywords}){const hit=Object.entries(pois).find(([k])=>String(keywords).includes(k));return {pois:hit?[hit[1]]:[],fetchedAt:'x'};},
};}
function fakeLlm(plan,finish={}){const seen=[];return {seen,async chat(messages){seen.push(messages);return messages[0].content.includes('推荐助手')?plan:finish;}};}
const prefs={styles:['classic','town'],days:'weekend',hours:3,mode:'any'};

test('travel dates are deterministic: next Saturday, three days, or tomorrow',()=>{
  assert.deepEqual(travelDates('weekend','2099-09-23T10:00'),{departure:'2099-09-26T08:00',returnAt:'2099-09-27T18:00'});
  assert.deepEqual(travelDates('short','2099-09-23T10:00'),{departure:'2099-09-26T08:00',returnAt:'2099-09-29T18:00'});
  assert.deepEqual(travelDates('long','2099-09-23T10:00'),{departure:'2099-09-26T08:00',returnAt:'2099-10-02T18:00'});
  assert.deepEqual(travelDates('day','2099-09-23T10:00'),{departure:'2099-09-24T08:00',returnAt:'2099-09-24T20:00'});
  assert.equal(travelDates('weekend','2099-09-26T10:00').departure,'2099-10-03T08:00');
});

test('preferences and round memory are cleaned to known values',()=>{
  assert.deepEqual(cleanPrefs({styles:['x','museum','town','classic'],days:'?',hours:9,mode:'boat',note:'a'.repeat(300)}).styles,['museum','town']);
  const p=cleanPrefs({styles:[],hours:9});assert.deepEqual(p.styles,['classic']);assert.equal(p.hours,3);assert.equal(cleanPrefs({days:'long',hours:5}).days,'long');assert.equal(cleanPrefs({hours:1}).hours,3);assert.equal(p.mode,'any');
  assert.equal(cleanRound({liked:['a',7,''],number:99}).number,9);assert.deepEqual(cleanRound({liked:['a',7,'']}).liked,['a']);
});

test('plan keeps only places found in AMap, skips shown and rejected ones, and attaches only a station hint',async()=>{
  const amap=fakeAmap();
  const llm=fakeLlm({understood:'周末看经典和古镇',profile:'已理解：喜欢经典名胜和古镇',candidates:[
    {spot:'灵山大佛',city:'无锡',station:'无锡站',highlight:'88 米露天铜佛'},{spot:'不存在的景点',city:'无锡'},{spot:'乌镇西栅',city:'嘉兴',station:'桐乡站',highlight:'枕水人家'},{spot:'西湖',city:'杭州',highlight:'世界遗产'}]});
  const r=await planSpots({amap,llm,origin:shanghai,prefs,round:{number:2,shown:['西湖'],rejected:[]},now:'2099-09-23T10:00'});
  assert.deepEqual(r.spots.map(x=>x.spot.name),['灵山大佛','乌镇西栅']);assert.equal(r.spots[0].spot.amapName,'灵山胜境-灵山大佛');
  const ling=r.spots[0];assert.equal(ling.spot.level,'5A');assert.equal(ling.spot.citycode,'0510');assert.match(ling.spot.photos[0],/^https:/);
  assert.equal(ling.stationHint,'无锡站');assert.equal(ling.station,undefined);assert.deepEqual(amap.searches,[]);assert.ok(ling.straightKm>100);
  assert.equal(r.spots[1].stationHint,'桐乡站');
  assert.equal(r.input.departure,'2099-09-26T08:00');assert.equal(r.input.maxHours,3);assert.match(r.profile,/^按你的反馈/);
  const prompt=llm.seen[0][0].content;assert.match(prompt,/第 2 轮/);assert.match(prompt,/不要再出现：西湖/);
});

test('plan drops places beyond what high-speed rail could reach in the chosen hours',async()=>{
  const amap=fakeAmap();const beijing={name:'北京市中心',location:'116.397428,39.90923',citycode:'010',adcode:'110101'};
  const r=await planSpots({amap,llm:fakeLlm({candidates:[{spot:'灵山大佛',city:'无锡'},{spot:'西湖',city:'杭州'}]}),origin:beijing,prefs:{...prefs,hours:3},round:{},now:'2099-09-23T10:00'}).catch(e=>e);
  assert.equal(r.code,'NO_SPOTS','Wuxi and Hangzhou are over 750 km from Beijing');
  const near=await planSpots({amap:fakeAmap(),llm:fakeLlm({candidates:[{spot:'灵山大佛',city:'无锡'}]}),origin:shanghai,prefs:{...prefs,hours:2},round:{},now:'2099-09-23T10:00'});
  assert.equal(near.spots.length,1,'Shanghai to Wuxi is within 500 km');
  const drive=await planSpots({amap:fakeAmap(),llm:fakeLlm({candidates:[{spot:'灵山大佛',city:'无锡'},{spot:'西湖',city:'杭州'}]}),origin:shanghai,prefs:{...prefs,hours:2,mode:'drive'},round:{},now:'2099-09-23T10:00'}).catch(e=>e);
  assert.ok(drive.spots?.every(x=>x.straightKm<=150));assert.equal(reachKm({hours:3,mode:'rail'}),330);assert.equal(reachKm({hours:5,mode:'rail'}),650);assert.equal(reachKm({hours:3,mode:'drive'}),225);
});

test('when too few places are within reach, the planner asks once more for nearer ones',async()=>{
  const seen=[];const llm={async chat(messages){seen.push(messages[0].content);return seen.length===1?{candidates:[{spot:'西湖',city:'杭州'}]}:{candidates:[{spot:'灵山大佛',city:'无锡'},{spot:'乌镇西栅',city:'嘉兴'}]};}};
  const r=await planSpots({amap:fakeAmap(),llm,origin:shanghai,prefs:{...prefs,hours:2},round:{},now:'2099-09-23T10:00'});
  assert.equal(seen.length,2);assert.match(seen[1],/上一次的推荐有些太远/);assert.match(seen[1],/只推荐直线 110 公里以内/);
  assert.deepEqual(r.spots.map(x=>x.spot.name).sort(),['乌镇西栅','灵山大佛','西湖'].sort(),'first answer kept, second answer adds nearer places');
});

test('plan refuses without an origin and reports when nothing could be verified',async()=>{
  await assert.rejects(()=>planSpots({amap:fakeAmap(),llm:fakeLlm({}),origin:null,prefs}),{code:'NEED_ORIGIN'});
  const empty=fakeAmap();empty.placeText=async()=>({pois:[]});
  await assert.rejects(()=>planSpots({amap:empty,llm:fakeLlm({candidates:[{spot:'虚构',city:'无锡'}]}),origin:shanghai,prefs,now:'2099-09-23T10:00'}),{code:'NO_SPOTS'});
});

test('finish gives weather for every timed place, a short summary and at most three directions',async()=>{
  const mcp={calls:0,async weather(){this.calls++;return {days:[{date:'2099-09-26',day:'晴',night:'晴',high:'20',low:'10'},{date:'2099-10-30',day:'雨',night:'雨',high:'1',low:'0'}]};}};
  const llm=fakeLlm({},{summary:'灵山大佛直线 130 公里，高铁加打车 2 小时就到',directions:[{label:'🏯 更震撼的',intent:'更大的地标'},{label:'🌿 人少',intent:'冷门山水'},{label:'🚗 自驾',intent:'自驾更快'},{label:'多余',intent:'x'}]});
  const input={origin:shanghai,departure:'2099-09-26T08:00',returnAt:'2099-09-27T18:00'};
  const places=Array.from({length:5},(_,i)=>({name:'景点'+i,city:'无锡',adcode:'320200',oneWayMinutes:i===4?null:100+i,oneWayText:'1小时40分',fits:true}));
  const r=await finishSpots({mcp,llm,input,prefs,round:{liked:['景点0']},places});
  assert.equal(mcp.calls,1,'five places in one area need one forecast');assert.equal(r.weather.length,4);assert.equal(r.weather[0].days.length,1);assert.equal(r.directions.length,3);assert.ok(r.summary.length<=60);
  await assert.rejects(()=>finishSpots({mcp,llm,input,prefs,round:{},places:[]}));
  assert.ok(MAX_SPOTS<=6);
});

// New regressions deliberately exercise only closed providers, including the pre-v0.8 baseline.
function categoryAmap(rows){const a=fakeAmap();a.calls=[];a.placeText=async q=>{a.calls.push(q);return {pois:rows.filter(p=>q.keywords===p.name||q.keywords==='寺'&&/寺|洞/.test(p.name)||q.keywords==='历史文化街区'&&/街/.test(p.name)||q.keywords==='景区'&&p.level)};};return a;}
// Each row is its own place 2.4 km from the previous one: places closer than 2 km count as one (same-place check).
let rowSeq=0;
const row=(name,extra={})=>({...pois['乌镇西栅'],name,id:name,cityname:'嘉兴',citycode:'0573',adcode:'330400',location:`${(120.4+(rowSeq++%20)*0.025).toFixed(3)},30.75`,typecode:'110200',level:null,rating:4.8,tags:[],...extra});
const planArgs=(amap,llm,extra={})=>({amap,llm,origin:shanghai,prefs:{...prefs,styles:['temple']},round:{},now:'2099-09-23T10:00',...extra});
const finishArgs=(extra={})=>({mcp:{async weather(){return {days:[]};}},llm:fakeLlm({},{}),input:{origin:shanghai,departure:'2027-01-02T08:00',returnAt:'2027-01-03T18:00'},prefs,round:{},places:[{name:'圆觉洞',city:'嘉兴',adcode:'330400',oneWayMinutes:110,oneWayText:'1小时50分',straightKm:160,fits:true,contrast:true,style:'temple'}],...extra});

test('temple drops 三星堆 museum but retains 圆觉洞',async()=>{
 const amap=categoryAmap([row('三星堆',{typecode:'140100'}),row('圆觉洞',{tags:['景区','春节周边']})]);
 const r=await planSpots(planArgs(amap,fakeLlm({candidates:[{spot:'三星堆',city:'嘉兴',style:'temple'},{spot:'圆觉洞',city:'嘉兴',style:'temple'}]})));
 assert.deepEqual(r.spots.map(p=>p.spot.name),['圆觉洞']);assert.ok(r.checked.dropped.some(p=>p.name==='三星堆'&&p.reason.startsWith('风格不符')));
});
test('classic+food fills the food quota separately even after four classic proposals',async()=>{
 const rows=[1,2,3,4,5,6].map(i=>row('名胜'+i+'古镇',{level:'5A'})).concat([['无锡','0510','120.31,31.49'],['无锡','0510','120.35,31.52'],['杭州','0571','120.15,30.27']].map(([cityname,citycode,location],i)=>row('美食街'+(i+1),{typecode:'061000',tags:['特色街区'],cityname,citycode,location})));
 const amap=categoryAmap(rows),r=await planSpots(planArgs(amap,fakeLlm({candidates:rows.slice(0,6).map(p=>({spot:p.name,city:'嘉兴',style:'classic'}))}),{prefs:{...prefs,styles:['classic','food']}}));
 assert.ok(amap.calls.some(q=>q.keywords==='历史文化街区'));assert.equal(r.spots.filter(p=>p.style==='food').length,3);assert.equal(r.checked.filled,3);
});
test('rejected 正定古城 coordinates exclude nearby 隆兴寺',async()=>{
 const amap=categoryAmap([row('隆兴寺',{location:'114.582550,38.144315'}),row('圆觉洞',{location:'116.5,39.6'})]);
 const r=await planSpots(planArgs(amap,fakeLlm({candidates:[{spot:'隆兴寺',city:'嘉兴',style:'temple'},{spot:'圆觉洞',city:'嘉兴',style:'temple'}]}),{origin:{...shanghai,location:'116.397428,39.909230'},round:{number:2,rejected:[{name:'正定古城',location:'114.575,38.147'}]}}));
 assert.deepEqual(r.spots.map(p=>p.spot.name),['圆觉洞']);
});
test('shown aliases exclude 承德避暑山庄',async()=>{
 const amap=categoryAmap([row('承德避暑山庄'),row('圆觉洞')]);
 const r=await planSpots(planArgs(amap,fakeLlm({candidates:[{spot:'承德避暑山庄',city:'嘉兴'},{spot:'圆觉洞',city:'嘉兴'}]}),{prefs,round:{shown:[{name:'避暑山庄',amapName:'承德避暑山庄'}]}}));
 assert.deepEqual(r.spots.map(p=>p.spot.name),['圆觉洞']);
});
test('unranked 4.3 is dropped while unknown rating is retained',async()=>{
 const amap=categoryAmap([row('低分寺',{rating:4.3}),row('无评分寺',{rating:null})]);
 const r=await planSpots(planArgs(amap,fakeLlm({candidates:[{spot:'低分寺',city:'嘉兴'},{spot:'无评分寺',city:'嘉兴'}]})));
 assert.deepEqual(r.spots.map(p=>p.spot.name),['无评分寺']);assert.ok(r.checked.dropped.some(p=>p.reason==='评分 4.3 偏低'));
});
test('all over limit replaces an optimistic summary and ensures a viable direction',async()=>{
 const r=await finishSpots(finishArgs({places:[{name:'平遥古城',oneWayMinutes:374,oneWayText:'6小时14分',fits:false}],llm:fakeLlm({},{summary:'平遥古城看着远，其实6小时14分就能到',ids:['quiet','bigger','rail']})}));
 assert.equal(r.summary,'这批单程都超过3小时，最近的是平遥古城（6小时14分）');assert.doesNotMatch(r.summary,/就到|其实|比想象/);assert.ok(r.directions.some(d=>d.id==='nearer'));
});
test('wrong summary hero is replaced using the fastest compliant contrast ratio',async()=>{
 const r=await finishSpots(finishArgs({places:[{name:'圆觉洞',straightKm:160,oneWayMinutes:110,oneWayText:'1小时50分',fits:true,contrast:true},{name:'别的寺',straightKm:30,oneWayMinutes:50,oneWayText:'50分',fits:true,contrast:false}],llm:fakeLlm({},{summary:'别的寺50分就到'})}));
 assert.equal(r.summary,'圆觉洞直线160公里，1小时50分就到');
});
test('outside forecast keeps the last two days with departure and partial marker',async()=>{
 const days=['2026-12-28','2026-12-29','2026-12-30','2026-12-31'].map(date=>({date,day:'晴',night:'晴'}));
 const r=await finishSpots(finishArgs({mcp:{async weather(){return {days};}}}));
 assert.equal(r.weather[0].days.length,2);assert.equal(r.weather[0].days[0].date,'2026-12-30');assert.equal(r.weather[0].outside,true);assert.equal(r.weather[0].departure,'2027-01-02');assert.equal(r.weather[0].partial,true);
});
test('finish waits only for weather, never for the model',async()=>{
 const delay=()=>new Promise(r=>setTimeout(r,100)),start=performance.now();let asked=0;
 await finishSpots(finishArgs({llm:{async chat(){asked++;await new Promise(r=>setTimeout(r,1000));return {};}},mcp:{async weather(){await delay();return {days:[]};}}}));
 assert.ok(performance.now()-start<500);assert.equal(asked,0);
});
test('direction ids exclude no-effect modes and limits, repair invalid and duplicate ids',async()=>{
 const r=await finishSpots(finishArgs({prefs:{...prefs,hours:2,mode:'rail'},llm:fakeLlm({},{ids:['nearer','rail','invalid','quiet','quiet']})}));
 assert.equal(r.directions.length,3);assert.equal(new Set(r.directions.map(d=>d.id)).size,3);assert.ok(r.directions.every(d=>!['nearer','rail','invalid'].includes(d.id)));assert.ok(r.directions.every(d=>!/[\u{1f300}-\u{1faff}]/u.test(d.label)));
});
test('second model failure preserves the verified result',async()=>{
 let n=0,failed=false,after=0;const amap=fakeAmap();for(const method of ['cityByName','placeText']){const fn=amap[method].bind(amap);amap[method]=async(...args)=>{if(failed)after++;return fn(...args);};}
 const llm={async chat(){if(++n===2){failed=true;throw Error('timeout');}return {candidates:[{spot:'灵山大佛',city:'无锡'}]};}};
 const r=await planSpots(planArgs(amap,llm,{prefs}));assert.ok(r.spots.length>=1);assert.equal(after,0);
});
test('second model plus style fills stays under fifty provider calls and never searches stations',async()=>{
 const amap=categoryAmap([row('圆觉洞')]);let calls=0;
 for(const key of ['cityByName','placeText','search']){const fn=amap[key].bind(amap);amap[key]=async(...args)=>{calls++;return fn(...args);};}
 const llm={async chat(){calls++;return {candidates:[{spot:'圆觉洞',city:'嘉兴',station:'正定机场站',style:'temple'}]};}};
 const r=await planSpots(planArgs(amap,llm));assert.ok(calls<50);assert.equal(amap.searches.length,0);assert.equal(r.spots[0].stationHint,'正定机场站');
});
test('first profile empty, missing AI style stays unmarked, and observed round speeds tighten reach',async()=>{
 const llm=fakeLlm({profile:'模型复述',candidates:[{spot:'灵山大佛',city:'无锡'}]});
 const first=await planSpots(planArgs(fakeAmap(),llm,{prefs}));assert.equal(first.profile,'');assert.equal(first.spots[0].style,'未标注风格');
 const second=await planSpots(planArgs(fakeAmap(),fakeLlm({candidates:[{spot:'灵山大佛',city:'无锡'}]}),{prefs,round:{number:2,lastRound:[{name:'旧景点',straightKm:50,minutes:100,fits:true}]}})).catch(e=>e);
 assert.equal(second.code,'NO_SPOTS');
});
test('finish excludes rejected aliases from summary and weather and adds actual departure rain',async()=>{
 const calls=[];const r=await finishSpots(finishArgs({round:{rejected:[{name:'换掉',amapName:'别名'}]},places:[{name:'别名',city:'甲',oneWayMinutes:10,oneWayText:'10分',fits:true},{name:'圆觉洞',city:'乙',oneWayMinutes:110,oneWayText:'1小时50分',fits:true,contrast:false}],mcp:{async weather(c,opt){calls.push(opt);return {days:[{date:'2027-01-02',day:'小雨',night:'中雨'}]};}}}));
 assert.equal(calls.length,1);assert.equal(calls[0].timeoutMs,6000);assert.equal(r.summary,'圆觉洞单程1小时50分，在3小时内；出发当天 01-02 小雨转中雨，注意安排');assert.doesNotMatch(r.summary,/其实|就到|别名/);
});
test('style hard checks cover museum exceptions, temple exclusion, food towns and town coexistence',()=>{
 assert.equal(STYLES.museum.accept(row('遗址公园')),true);assert.equal(STYLES.museum.accept(row('普通山')),false);
 assert.equal(STYLES.temple.accept(row('某馆',{typecode:'140100'}),'temple'),false);
 assert.equal(STYLES.temple.accept(row('某地'),'temple'),false,'the AI label alone does not pass the temple check');assert.equal(STYLES.temple.accept(row('普通山')),false);
 assert.equal(STYLES.food.accept(row('南浔古镇'),'food',['food']),false);assert.equal(STYLES.food.accept(row('南浔古镇'),'food',['food','town']),true);
 assert.equal(STYLES.food.accept(row('东关街')),true);
 assert.equal(STYLES.food.accept(row('八达岭长城',{typecode:'110202',level:'5A'}),'food',['food']),false,'a plain sight is not a food street, whatever the AI labels it');
 assert.equal(STYLES.food.accept(row('某步行街',{typecode:'061000'}),'',['food']),true);
});
test('provider timeout overrides are per request and leave defaults unchanged',async()=>{
 let expired=false;
 const inspect=async options=>{await new Promise(r=>setTimeout(r,12));assert.equal(options.signal.aborted,expired);};
 const llm=new DeepSeek({getKey:()=>'closed-fake',fetcher:async(_url,options)=>{await inspect(options);return new Response(JSON.stringify({choices:[{message:{content:'{}'}}]}));}});
 expired=true;await llm.chat([],{json:true,timeoutMs:1});expired=false;await llm.chat([],{json:true});
 const mcp=new AmapMcp({getKey:()=>'closed-fake',fetcher:async(_url,options)=>{await inspect(options);return new Response(JSON.stringify({result:{content:[{type:'text',text:'{"forecasts":[]}'}]}}));}});
 expired=true;await mcp.weather('a',{timeoutMs:1});expired=false;await mcp.weather('b');
});
test('prompt carries measured feedback and budget, and removes contrast priority after a weak round',async()=>{
 const llm=fakeLlm({candidates:[{spot:'灵山大佛',city:'无锡'}]});
 await planSpots(planArgs(fakeAmap(),llm,{prefs:{...prefs,mode:'rail'},round:{number:2,liked:[{name:'杨柳青古镇',city:'天津',straightKm:101,minutes:148}],rejected:['正定古城'],lastRound:[{name:'旧景点',straightKm:100,minutes:100,fits:true}]}}));
 const prompt=llm.seen[0][0].content;assert.match(prompt,/杨柳青古镇（天津，101km，单程约 2小时28分）/);assert.match(prompt,/含周边 5 公里内景点/);assert.match(prompt,/自驾车程 ≤180 分钟/);assert.doesNotMatch(prompt,/出发准备/);assert.match(prompt,/车次本身 ≤90 分钟/);assert.match(prompt,/station 必须是火车站名/);assert.doesNotMatch(prompt,/优先“直线距离看着远/);
});
test('one failed forecast leaves the other places and the summary intact',async()=>{
 const places=[0,1,2].map(i=>({name:'寺'+i,city:'城'+i,oneWayMinutes:100+i,oneWayText:'1小时40分',fits:true}));
 const r=await finishSpots(finishArgs({places,mcp:{async weather(city){if(city==='城1')throw Error('closed failure');return {days:[{date:'2027-01-02',day:'晴',night:'晴'}]};}}}));
 assert.deepEqual(r.weather[1],{name:'寺1',days:[]});assert.equal(r.weather[2].days.length,1);assert.match(r.summary,/寺0/);
});
// Live 2026-12-22: half the places of the 西安 example read "天气暂时查不到" although AMap had their forecasts.
test('forecasts of all visitors share one line, and one refused for speed is asked again',async()=>{
 const answer=(text,isError=false)=>new Response(JSON.stringify({result:{isError,content:[{type:'text',text}]}}));
 const good='{"city":"蓝田县","forecasts":[{"date":"2026-12-26","dayweather":"晴"}]}',refusal='API 调用失败：CUQPS_HAS_EXCEEDED_THE_LIMIT';
 const shared={},line=()=>new AmapMcp({getKey:()=>'fake',interval:20,now:()=>0,shared,fetcher:async()=>answer(good)});
 await Promise.all([line().weather('a'),line().weather('b'),line().weather('c')]);assert.equal(shared.mcpSlot,40);
 let calls=0;const mcp=new AmapMcp({getKey:()=>'fake',interval:1,fetcher:async()=>++calls<3?answer(refusal,true):answer(good)});
 assert.equal((await mcp.weather('610122')).days.length,1);assert.equal(calls,3);
 calls=0;const busy=new AmapMcp({getKey:()=>'fake',interval:1,fetcher:async()=>{calls++;return answer(refusal,true);}});
 await assert.rejects(()=>busy.weather('610122'),{code:'MCP_ERROR'});assert.equal(calls,5);
 calls=0;const spent=new AmapMcp({getKey:()=>'fake',interval:1,fetcher:async()=>{calls++;return answer('API 调用失败：USER_DAILY_QUERY_OVER_LIMIT',true);}});
 await assert.rejects(()=>spent.weather('610122'),{code:'MCP_ERROR'});assert.equal(calls,1);
});
test('rating threshold exempts explicit rank and level metadata',async()=>{
 const amap=categoryAmap([row('省级古寺',{rating:4.3,rank:'省级'}),row('评级古寺',{rating:4.3,level:'4A'})]);
 const r=await planSpots(planArgs(amap,fakeLlm({candidates:[{spot:'省级古寺',city:'嘉兴',style:'temple'},{spot:'评级古寺',city:'嘉兴',style:'temple'}]})));
 assert.deepEqual(r.spots.map(x=>x.spot.name),['省级古寺','评级古寺']);assert.ok(r.checked.dropped.every(x=>!x.reason.startsWith('评分')));
});

// 2026-12-10 live run: a 14-minute in-town temple led a Chengdu day trip, three of six food picks sat in 苏州,
// a 古镇旅游区 passed as a food street, and the rain note produced "。；".
test('places within 30 km of the origin are dropped as in-town outings',async()=>{
 const amap=categoryAmap([row('城里寺',{location:'121.50,31.25',cityname:'上海',citycode:'021'}),row('远方寺')]);
 const r=await planSpots(planArgs(amap,fakeLlm({candidates:[{spot:'城里寺',city:'上海',style:'temple'},{spot:'远方寺',city:'嘉兴',style:'temple'}]})));
 assert.deepEqual(r.spots.map(p=>p.spot.name),['远方寺']);assert.ok(r.checked.dropped.some(p=>p.name==='城里寺'&&/^离出发地太近（\d+ 公里）$/.test(p.reason)),JSON.stringify(r.checked.dropped));
});
test('a third place from one city is used only to reach four',async()=>{
 const other=(name,city,code,loc)=>row(name,{cityname:city,citycode:code,location:loc});
 const rows=[row('甲寺'),row('乙寺'),row('丙寺'),other('丁寺','无锡','0510','120.31,31.49'),other('戊寺','无锡','0510','120.35,31.52'),other('己寺','杭州','0571','120.15,30.27')];
 const r=await planSpots(planArgs(categoryAmap(rows),fakeLlm({candidates:rows.map(p=>({spot:p.name,city:p.cityname,style:'temple'}))})));
 assert.deepEqual(r.spots.map(p=>p.spot.name),['甲寺','乙寺','丁寺','戊寺','己寺']);
 const same=['子寺','丑寺','寅寺','卯寺','辰寺'].map(n=>row(n));
 const r2=await planSpots(planArgs(categoryAmap(same),fakeLlm({candidates:same.map(p=>({spot:p.name,city:'嘉兴',style:'temple'}))})));
 assert.equal(r2.spots.length,4);
});
test('food rejects any 古镇 or 古村 name unless 古镇水乡 is also chosen',()=>{
 assert.equal(STYLES.food.accept(row('苏州同里古镇旅游区'),'food',['food']),false);
 assert.equal(STYLES.food.accept(row('苏州同里古镇旅游区'),'food',['food','town']),true);
 assert.equal(STYLES.food.accept(row('平江路历史街区'),'food',['food']),true);
});
// Live 2026-12-10: dropping the leading city turned 乐山大佛, 开封城墙 and 唐山南湖旅游景区 into 大佛, 城墙 and 南湖.
// Only the scenic suffix goes; the AI's own short name (同里古镇, 西湖) is used when AMap's name contains it.
test('display names drop only scenic suffixes and keep a leading city name',()=>{
 for(const [name,city,want] of [['乐山大佛','乐山市','乐山大佛'],['开封城墙','开封市','开封城墙'],['洛阳古墓博物馆','洛阳市','洛阳古墓博物馆'],['唐山南湖旅游景区','唐山市','唐山南湖'],['黄山风景区','黄山市','黄山'],['庐山国家级旅游风景区','九江市','庐山'],['仙岛湖生态旅游风景区','黄石市','仙岛湖'],
  ['丽江古城','丽江市','丽江古城'],['大同古城','大同市','大同古城'],['西安城墙','西安市','西安城墙'],['天津之眼','天津市','天津之眼'],['苏州博物馆','苏州市','苏州博物馆'],['南京博物院','南京市','南京博物院'],['嘉峪关关城','嘉峪关市','嘉峪关关城'],
  ['苏州同里古镇旅游区','苏州市','苏州同里古镇'],['杭州西湖风景名胜区','杭州市','杭州西湖'],['舟山普陀山风景区','舟山市','舟山普陀山'],['灵山胜境','无锡市','灵山胜境'],['少林景区','郑州市','少林景区'],['法门文化景区','宝鸡市','法门文化景区'],['青秀山景区','南宁市','青秀山'],['景区','无锡市','景区']])assert.equal(displayName(name,city),want,name);
});
test('card names use the AI short name only when AMap names it longer',async()=>{
 const rows=[row('苏州同里古镇旅游区',{cityname:'苏州市',citycode:'0512',location:'120.72,31.16'}),row('乐山大佛',{cityname:'乐山市',citycode:'0833',location:'120.50,31.50'})];
 const amap=fakeAmap();amap.placeText=async q=>({pois:rows.filter(p=>p.name.includes(q.keywords)||q.keywords.includes(p.name))});
 const r=await planSpots(planArgs(amap,fakeLlm({candidates:[{spot:'同里古镇',city:'苏州'},{spot:'乐山大佛',city:'乐山'}]}),{prefs}));
 assert.deepEqual(r.spots.map(x=>x.spot.name),['同里古镇','乐山大佛']);assert.deepEqual(r.spots.map(x=>x.spot.amapName),['苏州同里古镇旅游区','乐山大佛']);
});
test('rain note follows the summary without doubled punctuation',async()=>{
 const r=await finishSpots(finishArgs({mcp:{async weather(){return {days:[{date:'2027-01-02',day:'小雨',night:'小雨'}]};}},llm:fakeLlm({},{summary:'圆觉洞直线160公里，1小时50分就到。'})}));
 assert.doesNotMatch(r.summary,/。；/);assert.match(r.summary,/1小时50分就到；出发当天 01-02 小雨/);
});


// ---- 0.8 fix round (live runs 2026-12-10) ----
// Live bj/sh: the model, given weather:null, wrote “出发当天天气未知” while the cards showed a forecast.
test('the summary never talks about weather and the model is not asked to write it',async()=>{
 let asked=0;const llm={async chat(){asked++;return {summary:'圆觉洞单程1小时50分，出发当天天气未知，建议出发前再确认',ids:[]};}};
 const r=await finishSpots(finishArgs({llm,mcp:{async weather(){return {days:[{date:'2027-01-02',day:'阴',night:'晴',high:'5',low:'-3'}]};}}}));
 assert.doesNotMatch(r.summary,/天气未知|天气不明/);assert.equal(asked,0);assert.equal(r.weather[0].days[0].date,'2027-01-02');
});
test('every place with a time gets weather, one request per area',async()=>{
 const calls=[];const places=['甲','乙','丙','丁','戊','己'].map((n,i)=>({name:n,adcode:i<3?'320200':'330400',city:i<3?'无锡':'嘉兴',oneWayMinutes:100+i,oneWayText:`1小时${40+i}分`,fits:true}));
 const r=await finishSpots(finishArgs({places,mcp:{async weather(c){calls.push(c);return {days:[{date:'2027-01-02',day:'晴',night:'晴'}]};}}}));
 assert.equal(r.weather.length,6);assert.ok(r.weather.every(w=>w.days.length===1));assert.deepEqual(calls.sort(),['320200','330400']);
});
// Live 成都: “罗汉寺，单程1小时5分” led while 5A 乐山大佛 (1小时53分) was in the same round.
test('without a contrast the summary leads with the most notable place, not the nearest',async()=>{
 const places=[{name:'罗汉寺',oneWayMinutes:65,oneWayText:'1小时5分',straightKm:54,fits:true,rating:4.5,level:null},{name:'乐山大佛',oneWayMinutes:113,oneWayText:'1小时53分',straightKm:127,fits:true,rating:4.8,level:'5A'}];
 const r=await finishSpots(finishArgs({prefs:{...prefs,hours:2},places}));
 assert.equal(r.summary,'乐山大佛（5A）单程1小时53分，在2小时内');
});
test('a contrast summary always carries the straight-line distance, and a 5A contrast place leads',async()=>{
 const places=[{name:'商都遗址博物院',straightKm:437,oneWayMinutes:227,oneWayText:'3小时47分',fits:true,contrast:true,level:null},{name:'龙门石窟',straightKm:325,oneWayMinutes:200,oneWayText:'3小时20分',fits:true,contrast:true,level:'5A'}];
 const r=await finishSpots(finishArgs({prefs:{...prefs,hours:5},places,llm:fakeLlm({},{summary:'商都遗址博物院，单程3小时47分'})}));
 assert.equal(r.summary,'龙门石窟直线325公里，3小时20分就到');
});
test('a mode button that would change nothing is not offered, and rail reads 优先高铁',async()=>{
 const drive=[0,1,2].map(i=>({name:'驾'+i,city:'城'+i,oneWayMinutes:90+i,oneWayText:`1小时${30+i}分`,fits:true,mode:'drive'}));
 const a=await finishSpots(finishArgs({places:drive,llm:fakeLlm({},{ids:['drive','rail','quiet']})}));
 assert.ok(!a.directions.some(d=>d.id==='drive'),a.directions.map(d=>d.id).join());
 const rail=[0,1,2].map(i=>({name:'铁'+i,city:'城'+i,oneWayMinutes:90+i,oneWayText:`1小时${30+i}分`,fits:true,mode:'transit',rail:true}));
 const b=await finishSpots(finishArgs({places:rail,llm:fakeLlm({},{ids:['rail','drive','quiet']})}));
 assert.ok(!b.directions.some(d=>d.id==='rail'),b.directions.map(d=>d.id).join());
 for(const d of [...a.directions,...b.directions])assert.doesNotMatch(d.label,/只看高铁/);
 const r=a.directions.find(d=>d.id==='rail');if(r)assert.equal(r.label,'优先高铁');
});
// Live 上海: 河坊街 (AI) and 清河坊历史文化特色街区 (AMap fill) were 0.08 km apart in one round.
const hz=(name,location,extra={})=>row(name,{cityname:'杭州',citycode:'0571',adcode:'330100',location,typecode:'061000',tags:['特色街区'],...extra});
test('one place is not recommended twice in a round',async()=>{
 const rows=[hz('河坊街景区','120.169895,30.240584'),hz('清河坊历史文化特色街区','120.169899,30.239827')];
 const food={...prefs,styles:['food']};
 const r=await planSpots(planArgs(categoryAmap(rows),fakeLlm({candidates:[{spot:'河坊街景区',city:'杭州',style:'food',highlight:'定胜糕'}]}),{prefs:food}));
 assert.deepEqual(r.spots.map(x=>x.spot.amapName),['河坊街景区'],'the AMap fill skips a place 2 km from a picked one');
 const r2=await planSpots(planArgs(categoryAmap(rows),fakeLlm({candidates:[{spot:'河坊街景区',city:'杭州',style:'food'},{spot:'清河坊历史文化特色街区',city:'杭州',style:'food'}]}),{prefs:food}));
 assert.equal(r2.spots.length,1);assert.ok(r2.checked.dropped.some(d=>d.name==='清河坊历史文化特色街区'&&d.reason==='和 河坊街 是同一处'),JSON.stringify(r2.checked.dropped));
 // 避暑山庄 and 普宁寺 are 2.7 km apart: two places.
 const two=[hz('甲街','120.169895,30.240584'),hz('乙街','120.197900,30.240584')];
 const r3=await planSpots(planArgs(categoryAmap(two),fakeLlm({candidates:[{spot:'甲街',city:'杭州',style:'food'},{spot:'乙街',city:'杭州',style:'food'}]}),{prefs:food}));
 assert.equal(r3.spots.length,2);
 // Live 西安 2026-12-22: 少林寺 (AI) and 少林景区 (AMap fill), 2.4 km apart, were two of six cards.
 const temples=[hz('少林寺','112.941373,34.507029',{typecode:'110205',tags:[]}),hz('少林景区','112.949076,34.486349',{typecode:'110202',tags:[]})];
 const r4=await planSpots(planArgs(categoryAmap(temples),fakeLlm({candidates:temples.map(p=>({spot:p.name,city:'杭州',style:'classic'}))}),{origin:{name:'洛阳',location:'112.45,34.62',citycode:'0379',adcode:'410300'},prefs:{...prefs,styles:['classic']}}));
 assert.deepEqual(r4.spots.map(x=>x.spot.amapName),['少林寺']);
});
// Live 2026-12-22, 3 hours: 武汉 got six places 153–207 km away for 名山看海 and none was in time; 西安 got 龙门石窟, 麦积山,
// 壶口瀑布 and 武当山 together, although the prompt allows two far ones.
test('at most two far places in a round; the nearest city fills the free slot',async()=>{
 const at=(name,km,n)=>row(name,{cityname:'城'+n,citycode:'05'+n,adcode:'32010'+n,location:(121.4737+km/95.2).toFixed(6)+',31.2304'});
 const far=[at('甲寺',300,1),at('乙寺',290,2),at('丙寺',280,3),at('丁寺',270,4)],close=[at('戊寺',60,5),at('己寺',70,6),at('庚寺',80,7)];
 const amap=categoryAmap([...far,...close]);
 amap.cityByName=async city=>{const p=[...far,...close].find(p=>p.cityname===city);return p?{name:city,location:p.location,citycode:p.citycode,adcode:p.adcode}:null;};
 const ask=rows=>planSpots(planArgs(amap,fakeLlm({candidates:rows.map(p=>({spot:p.name,city:p.cityname,style:'temple'}))}),{prefs:{...prefs,hours:3,styles:['temple']}}));
 const r=await ask([...far,...close.slice(0,2)]);
 const names=r.spots.map(x=>x.spot.name);
 assert.equal(names.filter(n=>far.some(p=>p.name===n)).length,2,names.join());
 assert.ok(['戊寺','己寺'].every(n=>names.includes(n)));
 assert.equal(r.checked.proposed,r.checked.kept-r.checked.filled+r.checked.dropped.length);
 assert.match(r.checked.dropped.find(d=>d.name==='丙寺').reason,/较远的已有 2 个/);
 // With nothing near, a round still reaches four places rather than two.
 assert.ok((await ask(far)).spots.length>=4);
});
// Live 广州: 罗浮山 had the 5A badge and the AI text “4A级国家风景名胜区”.
test('the AI highlight never states an A level; world heritage stays',async()=>{
 const rows=[row('罗浮山',{level:'5A'}),row('丹霞山',{level:'5A',location:'120.80,30.80'})];
 const llm=fakeLlm({candidates:[{spot:'罗浮山',city:'嘉兴',highlight:'道教名山，4A级国家风景名胜区'},{spot:'丹霞山',city:'嘉兴',highlight:'世界自然遗产，丹霞地貌命名地'}]});
 const r=await planSpots(planArgs(categoryAmap(rows),llm,{prefs}));
 assert.equal(r.spots.find(x=>x.spot.name==='罗浮山').highlight,'道教名山');assert.equal(r.spots.find(x=>x.spot.name==='丹霞山').highlight,'世界自然遗产，丹霞地貌命名地');
 assert.match(llm.seen[0][0].content,/不写 A 级等级/);
});
test('round memory keeps the most recent 40 places',()=>{
 const shown=Array.from({length:42},(_,i)=>`R${Math.floor(i/6)+1}-${i%6+1}`),r=cleanRound({shown});
 assert.equal(r.shown.length,40);assert.ok(r.shown.includes('R7-6')&&r.shown.includes('R7-5'));assert.ok(!r.shown.includes('R1-1'));
});
// The check log must add up: AI proposals = kept (without AMap fills) + removed.
const balanced=c=>c.proposed===(c.kept-c.filled)+c.dropped.length;
test('the check log accounts for every AI proposal',async()=>{
 const at=(n,city,code,loc)=>row(n,{cityname:city,citycode:code,location:loc});
 const seven=[at('甲寺','嘉兴','0573','120.75,30.75'),at('乙寺','嘉兴','0573','120.70,30.70'),at('丙寺','嘉兴','0573','120.65,30.65'),at('丁寺','嘉兴','0573','120.60,30.60'),at('戊寺','无锡','0510','120.31,31.49'),at('己寺','杭州','0571','120.15,30.27'),at('庚寺','湖州','0572','120.10,30.87')];
 const a=await planSpots(planArgs(categoryAmap(seven),fakeLlm({candidates:seven.map(p=>({spot:p.name,city:p.cityname,style:'temple'}))})));
 assert.ok(balanced(a.checked),JSON.stringify(a.checked));
 const fill=[at('甲寺','嘉兴','0573','120.75,30.75'),at('低分寺','嘉兴','0573','120.60,30.60',{rating:4.4})];fill[1].rating=4.4;
 const b=await planSpots(planArgs(categoryAmap(fill),fakeLlm({candidates:[{spot:'甲寺',city:'嘉兴',style:'temple'}]})));
 assert.ok(balanced(b.checked),JSON.stringify(b.checked));
 const spread=['0571','0572','0573','0574','0575','0576','0577'].map((code,i)=>at('寺'+i,'城'+i,code,`${120+i*0.08},31.0`));
 const c=await planSpots(planArgs(categoryAmap(spread),fakeLlm({candidates:spread.map(p=>({spot:p.name,city:p.cityname,style:'temple'}))}),{prefs:{...prefs,styles:['temple']}}));
 assert.equal(c.spots.length,6);assert.ok(balanced(c.checked),JSON.stringify(c.checked));
});

// ---- 0.8 wording round (A2, A8, A14): plain words a visitor understands ----
test('the drive direction reads 优先自驾, like 优先高铁',async()=>{
 const rail=[0,1,2].map(i=>({name:'铁'+i,city:'城'+i,oneWayMinutes:90+i,oneWayText:`1小时${30+i}分`,fits:true,mode:'transit',rail:true}));
 const r=await finishSpots(finishArgs({places:rail}));
 const d=r.directions.find(x=>x.id==='drive');
 assert.ok(d,r.directions.map(x=>x.id).join());assert.equal(d.label,'优先自驾');
});
test('a style already filled reads 同类已选够, and the log still adds up',async()=>{
 const at=(n,city,code,loc)=>row(n,{cityname:city,citycode:code,location:loc});
 const four=[at('甲寺','嘉兴','0573','120.75,30.75'),at('乙寺','无锡','0510','120.31,31.49'),at('丙寺','杭州','0571','120.15,30.27'),at('丁寺','湖州','0572','120.10,30.87')];
 const r=await planSpots(planArgs(categoryAmap(four),fakeLlm({candidates:four.map(p=>({spot:p.name,city:p.cityname,style:'temple'}))}),{prefs:{...prefs,styles:['temple','classic']}}));
 const full=r.checked.dropped.filter(d=>d.reason==='同类已选够');
 assert.equal(full.length,1,JSON.stringify(r.checked.dropped));assert.ok(!r.checked.dropped.some(d=>/名额已满|风格不符：.*名额/.test(d.reason)));
 assert.ok(balanced(r.checked),JSON.stringify(r.checked));
});
test('from round 2 the profile line reads 多找「…」这类，避开「…」',async()=>{
 const llm=fakeLlm({candidates:[{spot:'灵山大佛',city:'无锡'}]});
 const r=await planSpots({amap:fakeAmap(),llm,origin:shanghai,prefs,round:{number:2,liked:[{name:'乌镇西栅'}],rejected:[{name:'西湖'}]},now:'2099-09-23T10:00'});
 assert.equal(r.profile,'按你的反馈：多找「乌镇西栅」这类，避开「西湖」');
 const none=await planSpots({amap:fakeAmap(),llm,origin:shanghai,prefs,round:{number:2,liked:[{name:'乌镇西栅'}],rejected:[],shown:[{name:'乌镇西栅'},{name:'西湖'}]},now:'2099-09-23T10:00'});
 assert.equal(none.profile,'按你的反馈：多找「乌镇西栅」这类，不重复已看过的地方','a liked place is never listed as one to avoid');
});

test('a part of a larger place is named as that part, and the AI text about the whole place is left out',async()=>{
  const amap={...fakeAmap(),async placeText(){return {pois:[{id:'s',name:'山海关景区·老龙头',location:'119.797255,39.968241',cityname:'秦皇岛市',citycode:'0335',adcode:'130303',type:'风景名胜',typecode:'110202',rating:4.7,level:'5A',tags:[],photos:[],opentime:''}],fetchedAt:'x'};}};
  const llm=fakeLlm({candidates:[{spot:'山海关',city:'秦皇岛',highlight:'明长城东端起点，天下第一关'}]});
  const r=await planSpots({amap,llm,origin:{name:'北京',location:'116.397428,39.909230',citycode:'010',adcode:'110000'},prefs:{...prefs,styles:['classic']},round:{},now:'2099-09-23T10:00'});
  const s=r.spots.find(x=>x.spot.amapName==='山海关景区·老龙头');
  assert.ok(s,'the place is kept');assert.equal(s.spot.name,'山海关·老龙头');assert.equal(s.highlight,'');
});

test('the place itself is matched before one of its parts',async()=>{
  const {verifySpot}=await import('../lib/spots.mjs');
  const poi=(id,name,level)=>({id,name,location:'119.75,40.01',cityname:'秦皇岛市',citycode:'0335',adcode:'130303',type:'风景名胜',typecode:'110202',rating:4.7,level,tags:[],photos:[],opentime:''});
  const amap={async placeText(){return {pois:[poi('a','山海关景区·老龙头','5A'),poi('b','山海关景区','5A')]};}};
  assert.equal((await verifySpot(amap,{name:'山海关',city:'秦皇岛'})).name,'山海关景区');
});

test('null preferences and round read as defaults instead of failing after the round was counted',()=>{
 assert.deepEqual(cleanPrefs(null).styles,['classic']);assert.equal(cleanPrefs('x').hours,3);
 assert.deepEqual(cleanRound(null).liked,[]);assert.equal(cleanRound(7).number,1);
});

test('with 优先高铁 the summary leads with a place reached by train when one fits',async()=>{
  const {selectHero}=await import('../public/format.js');
  const p=(name,mode,rail,min,km,level=null)=>({name,mode,rail,oneWayMinutes:min,straightKm:km,fits:true,contrast:true,level});
  const places=[p('平江路','drive',false,153,180,'5A'),p('阿育王寺','transit',true,156,190),p('天童寺','transit',true,166,160)];
  assert.equal(selectHero(places,'rail').name,'阿育王寺');
  assert.equal(selectHero(places,'any').name,'平江路');
  assert.equal(selectHero([p('平江路','drive',false,153,180)],'rail').name,'平江路','no train place: the rest still count');
});
