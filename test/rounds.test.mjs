import test from 'node:test';
import assert from 'node:assert/strict';
import {travelDates,cleanPrefs,cleanRound,planSpots,finishSpots,MAX_SPOTS} from '../lib/ai.mjs';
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

test('plan keeps only places found in AMap, skips shown and rejected ones, and attaches a station with the city code',async()=>{
  const amap=fakeAmap();
  const llm=fakeLlm({understood:'周末看经典和古镇',profile:'已理解：喜欢经典名胜和古镇',candidates:[
    {spot:'灵山大佛',city:'无锡',station:'无锡站',highlight:'88 米露天铜佛'},{spot:'不存在的景点',city:'无锡'},{spot:'乌镇西栅',city:'嘉兴',station:'桐乡站',highlight:'枕水人家'},{spot:'西湖',city:'杭州',highlight:'世界遗产'}]});
  const r=await planSpots({amap,llm,origin:shanghai,prefs,round:{number:2,shown:['西湖'],rejected:[]},now:'2099-09-23T10:00'});
  assert.deepEqual(r.spots.map(x=>x.spot.name),['灵山大佛','乌镇西栅']);assert.equal(r.spots[0].spot.amapName,'灵山胜境-灵山大佛');
  const ling=r.spots[0];assert.equal(ling.spot.level,'5A');assert.equal(ling.spot.citycode,'0510');assert.match(ling.spot.photos[0],/^https:/);
  assert.equal(ling.station.name,'无锡站');assert.equal(ling.station.citycode,'0510');assert.ok(ling.straightKm>100);
  assert.equal(r.spots[1].station.name,'桐乡站');
  assert.equal(r.input.departure,'2099-09-26T08:00');assert.equal(r.input.maxHours,3);assert.equal(r.round.profile,'已理解：喜欢经典名胜和古镇');
  const prompt=llm.seen[0][0].content;assert.match(prompt,/第 2 轮/);assert.match(prompt,/不要再出现：西湖/);
});

test('plan drops places beyond what high-speed rail could reach in the chosen hours',async()=>{
  const amap=fakeAmap();const beijing={name:'北京市中心',location:'116.397428,39.90923',citycode:'010',adcode:'110101'};
  const r=await planSpots({amap,llm:fakeLlm({candidates:[{spot:'灵山大佛',city:'无锡'},{spot:'西湖',city:'杭州'}]}),origin:beijing,prefs:{...prefs,hours:3},round:{},now:'2099-09-23T10:00'}).catch(e=>e);
  assert.equal(r.code,'NO_SPOTS','Wuxi and Hangzhou are over 750 km from Beijing');
  const near=await planSpots({amap:fakeAmap(),llm:fakeLlm({candidates:[{spot:'灵山大佛',city:'无锡'}]}),origin:shanghai,prefs:{...prefs,hours:2},round:{},now:'2099-09-23T10:00'});
  assert.equal(near.spots.length,1,'Shanghai to Wuxi is within 500 km');
  const drive=await planSpots({amap:fakeAmap(),llm:fakeLlm({candidates:[{spot:'灵山大佛',city:'无锡'},{spot:'西湖',city:'杭州'}]}),origin:shanghai,prefs:{...prefs,hours:2,mode:'drive'},round:{},now:'2099-09-23T10:00'}).catch(e=>e);
  assert.ok(drive.spots?.every(x=>x.straightKm<=180),'driving reach is 90 km per hour of straight line');
});

test('when too few places are within reach, the planner asks once more for nearer ones',async()=>{
  const seen=[];const llm={async chat(messages){seen.push(messages[0].content);return seen.length===1?{candidates:[{spot:'西湖',city:'杭州'}]}:{candidates:[{spot:'灵山大佛',city:'无锡'},{spot:'乌镇西栅',city:'嘉兴'}]};}};
  const r=await planSpots({amap:fakeAmap(),llm,origin:shanghai,prefs:{...prefs,hours:2},round:{},now:'2099-09-23T10:00'});
  assert.equal(seen.length,2);assert.match(seen[1],/上一次的推荐有些太远/);assert.match(seen[1],/500 公里以内/);
  assert.deepEqual(r.spots.map(x=>x.spot.name).sort(),['乌镇西栅','灵山大佛','西湖'].sort(),'first answer kept, second answer adds nearer places');
});

test('plan refuses without an origin and reports when nothing could be verified',async()=>{
  await assert.rejects(()=>planSpots({amap:fakeAmap(),llm:fakeLlm({}),origin:null,prefs}),{code:'NEED_ORIGIN'});
  const empty=fakeAmap();empty.placeText=async()=>({pois:[]});
  await assert.rejects(()=>planSpots({amap:empty,llm:fakeLlm({candidates:[{spot:'虚构',city:'无锡'}]}),origin:shanghai,prefs,now:'2099-09-23T10:00'}),{code:'NO_SPOTS'});
});

test('finish gives weather for the top places, a short summary and at most three directions',async()=>{
  const mcp={calls:0,async weather(){this.calls++;return {days:[{date:'2099-09-26',day:'晴',night:'晴',high:'20',low:'10'},{date:'2099-10-30',day:'雨',night:'雨',high:'1',low:'0'}]};}};
  const llm=fakeLlm({},{summary:'灵山大佛直线 130 公里，高铁加打车 2 小时就到',directions:[{label:'🏯 更震撼的',intent:'更大的地标'},{label:'🌿 人少',intent:'冷门山水'},{label:'🚗 自驾',intent:'自驾更快'},{label:'多余',intent:'x'}]});
  const input={origin:shanghai,departure:'2099-09-26T08:00',returnAt:'2099-09-27T18:00'};
  const places=Array.from({length:5},(_,i)=>({name:'景点'+i,city:'无锡',adcode:'320200',oneWayMinutes:i===4?null:100+i,fits:true}));
  const r=await finishSpots({mcp,llm,input,prefs,round:{liked:['景点0']},places});
  assert.equal(mcp.calls,3);assert.equal(r.weather[0].days.length,1);assert.equal(r.directions.length,3);assert.ok(r.summary.length<=60);
  await assert.rejects(()=>finishSpots({mcp,llm,input,prefs,round:{},places:[]}));
  assert.ok(MAX_SPOTS<=6);
});
