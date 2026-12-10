import {AppError,point,distance} from './amap.mjs';
import {options} from './trips.mjs';
import {verifySpot,findSpots} from './spots.mjs';
import {STYLES,STYLE_IDS} from './styles.mjs';

// deepseek-chat answers without a reasoning phase (measured 2026-12-10: deepseek-flash spends part of max_tokens
// on reasoning, which truncated the plan JSON), so it is faster and its JSON is complete.
export class DeepSeek {
  constructor({getKey,fetcher=(...a)=>fetch(...a),model='deepseek-chat',endpoint='https://api.deepseek.com/chat/completions'}={}) {Object.assign(this,{getKey,fetcher,model,endpoint});}
  async chat(messages,{json=false,maxTokens=800}={}) {
    const key=this.getKey();
    if(!key)throw new AppError('AI 服务尚未配置。','AI_NOT_CONFIGURED',503);
    let data;
    try {
      const r=await this.fetcher(this.endpoint,{method:'POST',signal:AbortSignal.timeout(45000),redirect:'manual',headers:{'Content-Type':'application/json',Authorization:'Bearer '+key},body:JSON.stringify({model:this.model,messages,temperature:json?0.3:0.6,max_tokens:maxTokens,...(json?{response_format:{type:'json_object'}}:{})})});
      if(r.status===401||r.status===402)throw new AppError('AI 服务暂不可用（额度或授权问题）。','AI_UNAVAILABLE',503);
      if(!r.ok)throw new Error();
      data=await r.json();
    } catch(e) { if(e instanceof AppError)throw e;throw new AppError('AI 服务暂时没有响应，请稍后再试。','AI_UNAVAILABLE',502); }
    const text=data.choices?.[0]?.message?.content||'';
    if(!json)return text.trim();
    try {return JSON.parse(text);} catch {throw new AppError('AI 这次没有给出可用的结果，请再试一次。','AI_BAD_OUTPUT',502);}
  }
}

const pad=n=>String(n).padStart(2,'0');
export function beijingNow(ms=Date.now()) {const d=new Date(ms+8*3600000);return `${d.getUTCFullYear()}-${pad(d.getUTCMonth()+1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;}
const dayOf=v=>new Date(v.slice(0,10)+'T00:00:00Z').getUTCDay();
const addDays=(v,n)=>new Date(Date.parse(v.slice(0,10)+'T00:00:00Z')+n*86400000).toISOString().slice(0,10);
const txt=(v,n=60)=>typeof v==='string'?v.trim().slice(0,n):'';
const names=v=>(Array.isArray(v)?v:[]).map(x=>txt(x,40)).filter(Boolean).slice(0,40);
// Destinations per round. Plan costs ~1 LLM + 1 district + one verification per candidate + one station per city.
export const MAX_SPOTS=6;
// Hard reach limit: high-speed rail averages about 250 km of straight line per hour (Beijing-Nanjing ~1,000 km in 3.5-4 h). A round-2 test from Beijing
// otherwise got Jiangnan places 1,000+ km away for a 3-hour limit.
export const REACH_KM_PER_HOUR=250;
export const reachKm=prefs=>prefs.hours*(prefs.mode==='drive'?DRIVE_KM_PER_HOUR:REACH_KM_PER_HOUR);
const MODES={any:'高铁和自驾都看',rail:'优先高铁/火车',drive:'优先自驾'};
// Four trip lengths (user decision 2026-12-10). Long-distance public transport data from AMap is poor (Hangzhou ->
// Terracotta Army: 21 h vs ~6 h by rail), so one-way time stays at most 5 h; flights are not available from AMap.
export const DAYS={day:{label:'当天往返',extra:0,pace:'当天来回，挑半天到一天能逛完的地方'},weekend:{label:'周末两天',extra:1,pace:'住一晚，挑一两天能玩透的地方'},short:{label:'三四天小长假',extra:3,pace:'可以安排三四天，挑值得深度玩的大景区或一座城加周边'},long:{label:'五到七天长假',extra:6,pace:'可以安排一周，挑跨省、值得专程的经典目的地'}};
const DRIVE_KM_PER_HOUR=90;

// Travel dates are deterministic from the chosen option, not left to the model.
export function travelDates(days,now=beijingNow()) {
  const today=now.slice(0,10),dow=dayOf(today);
  if(days==='day'){const d=addDays(today,1);return {departure:`${d}T08:00`,returnAt:`${d}T20:00`};}
  const sat=addDays(today,dow===6&&now.slice(11)<'08:00'?0:((6-dow+7)%7||7));
  return {departure:`${sat}T08:00`,returnAt:`${addDays(sat,(DAYS[days]||DAYS.weekend).extra)}T18:00`};
}

export function cleanPrefs(p={}) {
  const styles=(Array.isArray(p.styles)?p.styles:[]).filter(s=>STYLE_IDS.includes(s)).slice(0,2);
  return {styles:styles.length?styles:['classic'],days:DAYS[p.days]?p.days:'weekend',hours:[2,3,4,5].includes(Number(p.hours))?Number(p.hours):3,mode:MODES[p.mode]?p.mode:'any',note:txt(p.note,120)};
}
export function cleanRound(r={}) {
  return {liked:names(r.liked),rejected:names(r.rejected),shown:names(r.shown),direction:txt(r.direction,80),profile:txt(r.profile,80),number:Math.min(9,Math.max(1,Number(r.number)||1))};
}

function planPrompt({originName,prefs,round,dates}) {
  const styleText=prefs.styles.map(s=>`${STYLES[s].label}（如 ${STYLES[s].examples}）`).join('、');
  return `你是「时间地图」的出行推荐助手。用户想利用周末或几天假期，从出发地去一个“值得专程去”的地方。核心理念：看着远，其实很近——按单程时间而不是距离挑地方。
出发地：${originName}。出发：${dates.departure}，返程：${dates.returnAt}（${DAYS[prefs.days].label}：${DAYS[prefs.days].pace}）。
用户偏好：${styleText}；单程最多 ${prefs.hours} 小时；出行方式：${MODES[prefs.mode]}。${prefs.note?`补充：${prefs.note}。`:''}
${round.number>1?`这是第 ${round.number} 轮。用户喜欢过：${round.liked.join('、')||'无'}；不想要：${round.rejected.join('、')||'无'}；${round.direction?`这次想要：${round.direction}；`:''}上一轮你对他的理解：${round.profile||'无'}。`:''}
${round.shown.length?`已经推荐过、这次不要再出现：${round.shown.join('、')}。`:''}
只输出一个 JSON 对象：
- understood：20 字以内，复述这次要找什么
- profile：30 字以内，以“已理解：”开头，概括你对这个人出行偏好的理解（第一轮也要写）
- candidates：${MAX_SPOTS} 个推荐，每个 {spot, city, station, highlight}
  - spot：具体景点或街区的常用名称（如“灵山大佛”“乌镇西栅”“鼓浪屿”），必须真实存在、知名、值得专程去，优先 5A/4A、世界遗产、国家级名胜或口碑很高的古镇街区；不要写整座城市，不要写酒店、商场、普通公园
  - city：所在地级市或直辖市名称（如“无锡”）
  - station：去这个景点通常坐火车到哪个站（如乌镇写“桐乡站”，灵山大佛写“无锡站”），不确定写空字符串
  - highlight：20 字以内，这个地方最打动人的一点，只写公认事实
  要求：直线距离必须在 ${reachKm(prefs)} 公里以内（超过的会被直接丢掉）；考虑到要加上市内接驳，挑选从出发地出发单程大概率在 ${prefs.hours} 小时内能到的地方（可以有 1–2 个略超但反差很强的）；优先“直线距离看着远、但高铁或自驾很快”的地方；不同推荐尽量分布在不同城市；可以包含出发地所在城市的郊区景点，但不要只推同城。
不要输出其他文字。`;
}

// The planner's suggested station (e.g. 德清站 for 莫干山); only used when AMap finds no rail to the place itself.
// A city's main station is not assumed: measured worse for 莫干山 (湖州站) and 云冈石窟 (大同站).
async function stationFor(amap,hint) {
  if(!hint)return null;
  try{const hit=(await amap.search(hint)).points.find(p=>/站$/.test(p.name)&&!/地铁|公交|加油|充电|服务区|派出所/.test(p.name+p.address));return hit?{name:hit.name,location:hit.location}:null;}
  catch(e){if(['NOT_CONFIGURED','PROVIDER_AUTH','PROVIDER_LIMIT'].includes(e.code))throw e;return null;}
}

// Round planning: the model proposes famous places; each must be found in AMap POI data or it is dropped.
export async function planSpots({amap,llm,origin,prefs:rawPrefs,round:rawRound,now=beijingNow()}) {
  if(!origin)throw new AppError('先选好出发地。','NEED_ORIGIN');
  const from=point(origin),prefs=cleanPrefs(rawPrefs),round=cleanRound(rawRound),dates=travelDates(prefs.days,now);
  const reach=reachKm(prefs),skip=new Set([...round.shown,...round.rejected]);
  const picked=[],seen=new Set(),stations=new Map();
  const add=async(spot,c)=>{
    if(!spot||seen.has(spot.name)||skip.has(spot.name)||picked.length>=MAX_SPOTS)return;
    if(seen.has(c.spot))return;seen.add(spot.name);seen.add(c.spot);
    if(distance(from.location,spot.location)>reach)return;
    if(!spot.citycode){const cp=await amap.cityByName(spot.city||c.city);if(!cp)return;spot={...spot,citycode:cp.citycode,adcode:spot.adcode||cp.adcode,city:spot.city||cp.name};}
    const key=c.station||spot.city||c.city;
    if(!stations.has(key))stations.set(key,await stationFor(amap,c.station));
    const st=stations.get(key);
    const label=c.spot&&spot.name.length>c.spot.length&&spot.name.includes(c.spot)?c.spot:spot.name;
    picked.push({spot:{...spot,name:label,amapName:spot.name},station:st?{...st,citycode:spot.citycode,adcode:spot.adcode}:null,highlight:c.highlight||''});
  };
  const ask=async extra=>{
    const raw=await llm.chat([{role:'system',content:planPrompt({originName:from.name,prefs,round,dates})+(extra||'')},{role:'user',content:'请推荐。'}],{json:true,maxTokens:1500});
    return {raw,proposals:(Array.isArray(raw.candidates)?raw.candidates:[]).map(c=>({spot:txt(c?.spot,40),city:txt(c?.city,20),station:txt(c?.station,20),highlight:txt(c?.highlight,40)})).filter(c=>c.spot&&c.city&&!skip.has(c.spot)).slice(0,MAX_SPOTS+1)};
  };
  let {raw,proposals}=await ask();
  for(const c of proposals){if(picked.length>=MAX_SPOTS)break;await add(await verifySpot(amap,{name:c.spot,city:c.city}),c);}
  // Measured 2026-12-10: a second round from Beijing kept only 1 of 6 (the rest were beyond reach). Ask once more,
  // naming what was too far, then fill from AMap's top-rated places in cities that are within reach.
  if(picked.length<4){
    const tooFar=[...seen].filter(n=>!picked.some(p=>p.spot.name===n||p.spot.amapName===n));
    const again=await ask(`\n上一次的推荐有些太远或查不到：${tooFar.join('、')||'无'}。这次只推荐直线 ${reach} 公里以内、离出发地更近的地方，不要重复：${[...seen,...picked.map(p=>p.spot.name)].join('、')}。`);
    if(!raw.profile)raw=again.raw;
    for(const c of again.proposals){if(picked.length>=MAX_SPOTS)break;await add(await verifySpot(amap,{name:c.spot,city:c.city}),c);}
    proposals=[...proposals,...again.proposals];
  }
  if(picked.length<4){
    const near=[];
    for(const city of [...new Set(proposals.map(c=>c.city))]){const cp=await amap.cityByName(city);if(cp&&distance(from.location,cp.location)<=reach)near.push(city);if(near.length>=3)break;}
    for(const city of near){
      for(const sp of await findSpots(amap,{city,style:prefs.styles[0],styles:STYLES,limit:2,exclude:[...skip,...seen]}))await add(sp,{city,station:'',highlight:''});
      if(picked.length>=4)break;
    }
  }
  if(!picked.length)throw new AppError('这次没找到合适的地方，换个风格或放宽单程时间试试。','NO_SPOTS',404);
  const input=options({mode:'discover',originText:from.name,destinationText:'',origin:from,destination:null,...dates,maxHours:prefs.hours,budget:100000,bufferMinutes:30,radiusKm:2500});
  return {input,prefs,round:{...round,profile:txt(raw.profile,80)||round.profile},understood:txt(raw.understood,40),spots:picked.map(p=>({...p,straightKm:Math.round(distance(from.location,p.spot.location))}))};
}

function finishPrompt() {
  return `你是「时间地图」的出行顾问。根据 JSON 事实输出一个 JSON 对象：
- summary：一句话，40 字以内，点出最值得去的一个地方和“看着远、其实很近”的反差（如“灵山大佛直线 130 公里，高铁加打车 2 小时就到”），时间用 oneWayText 的写法（如“2小时49分”），只能用事实里的数字和地名
- directions：3 个让用户继续缩小偏好的选项，每个 {label, intent}。label 12 字以内、口语、可带一个 emoji，彼此方向明显不同（例如更震撼的大景点 / 人少的山水 / 自驾更快的地方 / 更近一点 / 换成古镇）；intent 30 字以内，说明下一轮要怎么调整推荐
不要输出其他文字。`;
}

const num=(v,max=1e7)=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<=max?v:null;
// Weather for the top places (AMap MCP), plus a one-line summary and three next directions.
export async function finishSpots({mcp,llm,input,prefs:rawPrefs,round:rawRound,places}) {
  if(!Array.isArray(places)||!places.length)throw new AppError('缺少目的地结果。');
  const prefs=cleanPrefs(rawPrefs),round=cleanRound(rawRound);
  const clean=places.slice(0,MAX_SPOTS).map(p=>({name:txt(p.name,40),city:txt(p.city,20),adcode:/^\d{6}$/.test(p.adcode)?p.adcode:'',level:txt(p.level,10),rating:num(p.rating,5),fastest:['transit','drive'].includes(p.fastest)?p.fastest:null,oneWayMinutes:num(p.oneWayMinutes,5000),oneWayText:txt(p.oneWayText,12),straightKm:num(p.straightKm,5000),fits:p.fits===true}));
  const weather=[];
  for(const p of clean.filter(p=>p.oneWayMinutes!==null).slice(0,3)){
    try{const w=await mcp.weather(p.adcode||p.city);weather.push({name:p.name,days:w.days.filter(d=>d.date>=input.departure.slice(0,10)&&d.date<=input.returnAt.slice(0,10))});}catch{weather.push({name:p.name,days:[]});}
  }
  const facts={from:input.origin.name,maxHoursEachWay:prefs.hours,styles:prefs.styles.map(s=>STYLES[s].label),liked:round.liked,rejected:round.rejected,places:clean.map(({adcode,...rest})=>rest)};
  let out={};
  try{out=await llm.chat([{role:'system',content:finishPrompt()},{role:'user',content:JSON.stringify(facts)}],{json:true,maxTokens:400});}catch{out={};}
  const directions=(Array.isArray(out.directions)?out.directions:[]).map(d=>({label:txt(d?.label,16),intent:txt(d?.intent,40)})).filter(d=>d.label&&d.intent).slice(0,3);
  return {summary:txt(out.summary,60),directions,weather};
}
