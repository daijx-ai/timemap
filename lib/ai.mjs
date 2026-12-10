import {AppError,point,localTime} from './amap.mjs';
import {options} from './trips.mjs';

export class DeepSeek {
  constructor({getKey,fetcher=(...a)=>fetch(...a),model='deepseek-chat',endpoint='https://api.deepseek.com/chat/completions'}={}) {Object.assign(this,{getKey,fetcher,model,endpoint});}
  async chat(messages,{json=false,maxTokens=800}={}) {
    const key=this.getKey();
    if(!key)throw new AppError('AI 服务尚未配置。','AI_NOT_CONFIGURED',503);
    let data;
    try {
      const r=await this.fetcher(this.endpoint,{method:'POST',signal:AbortSignal.timeout(45000),redirect:'manual',headers:{'Content-Type':'application/json',Authorization:'Bearer '+key},body:JSON.stringify({model:this.model,messages,temperature:json?0.2:0.6,max_tokens:maxTokens,...(json?{response_format:{type:'json_object'}}:{})})});
      if(r.status===401||r.status===402)throw new AppError('AI 服务暂不可用（额度或授权问题）。','AI_UNAVAILABLE',503);
      if(!r.ok)throw new Error();
      data=await r.json();
    } catch(e) { if(e instanceof AppError)throw e;throw new AppError('AI 服务暂时没有响应，请稍后再试。','AI_UNAVAILABLE',502); }
    const text=data.choices?.[0]?.message?.content||'';
    if(!json)return text.trim();
    try {return JSON.parse(text);} catch {throw new AppError('AI 没有给出可用的条件，请换个说法再试。','AI_BAD_OUTPUT',502);}
  }
}

const pad=n=>String(n).padStart(2,'0');
export function beijingNow(ms=Date.now()) {const d=new Date(ms+8*3600000);return `${d.getUTCFullYear()}-${pad(d.getUTCMonth()+1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;}
const weekday=v=>'日一二三四五六'[new Date(v.slice(0,10)+'T00:00:00Z').getUTCDay()];
const clamp=(v,min,max,fallback)=>{const n=Number(v);return Number.isFinite(n)?Math.min(max,Math.max(min,n)):fallback;};
// Workers free plan allows 50 subrequests per request: 2 LLM + district + 5 station lookups + up to 20 transit + drives + 6 MCP stays under it.
const MAX_CANDIDATES=5;

function parsePrompt(now,originName,previous) {
  return `你是「时间地图」的出行条件解析器。用户想知道：从出发地出发，在有限的时间和交通预算里，周末或两三天能去哪些城市。
现在是北京时间 ${now}（星期${weekday(now)}）。${originName?`用户当前选定的出发地：${originName}。`:'用户还没有选定出发地。'}
${previous?`上一轮的条件（用户在追问，只改他提到的部分）：${JSON.stringify(previous)}`:''}
只输出一个 JSON 对象，字段：
- originText：用户明确说了从哪出发就填那个地点（如“上海虹桥站”“成都”），没说填 null
- mode："discover"（想发现去处）或 "route"（已经说了要去某个具体地方）
- destinationText：mode 为 route 时的目的地，否则 null
- departure / returnAt：去程出发与返程出发时间，格式 YYYY-MM-DDTHH:mm，必须晚于现在。“周末”默认最近的周六 08:00 出发、周日 18:00 返程；“两天”“三天”按天数推算，默认早 08:00 出发、最后一天 18:00 返程
- maxHours：每程交通可接受的小时数，用户没说默认 3，范围 0.5–8
- budget：往返交通预算（元），用户没说默认 600
- interests：用户提到的兴趣关键词数组（如 "古镇"、"海边"、"美食"），没有就 ["景点"]
- poiKeyword：一个适合在地图上搜索目的地周边地点的词，只能从 景点、古镇、博物馆、公园、海滩、美食、寺庙、古迹 中选一个，最贴合兴趣的那个
- candidates：mode 为 discover 时，给出最多 ${MAX_CANDIDATES} 个中国地级市或直辖市名称，要求从出发地坐高铁或公共交通大概率在 maxHours 内能到，优先“直线距离看着远、但高铁很快”的城市，也要符合兴趣；不要包含出发地所在城市
- understood：一句话复述你理解的需求，20 字以内
不要输出其他文字。`;
}

export async function parseQuestion(llm,{question,originName,previous,now}) {
  const raw=await llm.chat([{role:'system',content:parsePrompt(now,originName,previous)},{role:'user',content:question}],{json:true,maxTokens:600});
  const nowMs=localTime(now);
  let departure=typeof raw.departure==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(raw.departure)?raw.departure:null;
  let returnAt=typeof raw.returnAt==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(raw.returnAt)?raw.returnAt:null;
  try{if(!departure||localTime(departure)<nowMs)departure=null;}catch{departure=null;}
  if(!departure)departure=beijingNow(nowMs+86400000).slice(0,10)+'T08:00';
  try{if(!returnAt||localTime(returnAt)<=localTime(departure)||localTime(returnAt)-localTime(departure)>14*86400000)returnAt=null;}catch{returnAt=null;}
  if(!returnAt)returnAt=beijingNow(localTime(departure)+86400000).slice(0,10)+'T18:00';
  const text=v=>typeof v==='string'&&v.trim()?v.trim().slice(0,60):null;
  return {
    originText:text(raw.originText),
    mode:raw.mode==='route'&&text(raw.destinationText)?'route':'discover',
    destinationText:text(raw.destinationText),
    departure,returnAt,
    maxHours:clamp(raw.maxHours,0.5,8,3),budget:clamp(raw.budget,1,100000,600),
    interests:(Array.isArray(raw.interests)?raw.interests:[]).map(text).filter(Boolean).slice(0,3),
    candidates:(Array.isArray(raw.candidates)?raw.candidates:[]).map(text).filter(Boolean).slice(0,MAX_CANDIDATES),
    understood:text(raw.understood)||'',
    poiKeyword:['景点','古镇','博物馆','公园','海滩','美食','寺庙','古迹'].includes(raw.poiKeyword)?raw.poiKeyword:'景点',
  };
}

// A bare city name means "that city", so anchor at its main railway station instead of the
// government reference point, which adds about an hour of local transit at each end.
async function cityStation(amap,city) {
  const short=city.name.replace(/(市|地区|自治州|盟)$/,'');
  try{
    const hit=(await amap.search(short+'站')).points.find(p=>p.name===short+'站'||(p.name.endsWith('站')&&!/地铁|公交|加油|充电|服务区|派出所/.test(p.name+p.address)&&p.address.includes(short)));
    if(hit)return point({...city,name:hit.name,location:hit.location,address:`${city.name}主要火车站`});
  }catch(e){if(['NOT_CONFIGURED','PROVIDER_AUTH','PROVIDER_LIMIT'].includes(e.code))throw e;}
  return point(city);
}
async function resolvePlace(amap,textValue,{station=false}={}) {
  const city=await amap.cityByName(textValue);
  // Origin given as a bare city: start from the city reference point and let AMap pick the fastest station
  // (measured: Beijing centre -> Tianjin Station 99 min, Beijing Station -> Tianjin Station 129 min).
  if(city)return station?cityStation(amap,city):point({...city,address:`${city.name}市区参考点`});
  const found=(await amap.search(textValue)).points[0];
  if(!found)throw new AppError(`没有找到「${textValue}」，请换个更具体的地点。`,'NO_LOCATION',404);
  if(found.citycode)return point(found);
  return amap.locate(found.location);
}

function summaryPrompt() {
  return `你是「时间地图」的出行顾问。根据给你的 JSON 事实，用中文写一段 150 字以内的推荐，像朋友提建议一样说话。
要求：只能使用 JSON 里出现的数字和地名，不能编造车次、票价、景点或天气；先推荐最值得去的 1–2 个地方，并点出“直线距离看着远、实际很快能到”这种反差（如果数据里有）；oneWayMinutes 是公共交通和自驾里更快的那个（fastest 说明是哪种），两种都有时可以顺带对比；公共交通车程是高德参考值，要提醒以 12306 车次为准；自驾时间也是高德参考，过路费不含油费。天气和周边地点有就顺带一提。如果没有任何地方满足时间上限（withinTime 为 true），要直说，并建议放宽到多少小时；oneWayMinutes 为 null 的地方不要推荐。地名后面如果是“XX站”，说成“到XX站”。不用标题、不用列表、不用 markdown。`;
}

// Step 1 of the AI flow: understand the question and pick destinations (no routing yet).
export async function planTrip({amap,llm,question,origin,previous,now=beijingNow()}) {
  if(typeof question!=='string'||question.trim().length<2||question.length>300)throw new AppError('请用一句话描述你的出行想法（2–300 字）。');
  const plan=await parseQuestion(llm,{question:question.trim(),originName:origin?(origin.address&&origin.address!==origin.name?`${origin.name}（${origin.address}）`:origin.name):null,previous,now});
  let from=origin?point(origin):null;
  // The page always sends the origin the user picked in step 1; the AI must not rewrite it.
  if(!from&&plan.originText)from=await resolvePlace(amap,plan.originText);
  if(!from)throw new AppError('还不知道你从哪出发，在问题里加上出发城市就行，比如“从杭州出发…”。','NEED_ORIGIN');
  let destinations;
  if(plan.mode==='route') {
    destinations=[await resolvePlace(amap,plan.destinationText,{station:true})];
  } else {
    const picked=[],seen=new Set([from.citycode]);
    for(const name of plan.candidates){const c=await amap.cityByName(name);if(c&&!seen.has(c.citycode)){seen.add(c.citycode);picked.push(c);}}
    if(picked.length<3){
      for(const c of (await amap.candidates(from,Math.max(200,plan.maxHours*300))).points){if(picked.length>=MAX_CANDIDATES)break;if(!seen.has(c.citycode)){seen.add(c.citycode);picked.push(c);}}
    }
    destinations=[];
    for(const c of picked.slice(0,MAX_CANDIDATES))destinations.push(await cityStation(amap,c));
  }
  const input=options({mode:plan.mode,originText:from.name,destinationText:plan.mode==='route'?destinations[0].name:'',origin:from,destination:plan.mode==='route'?destinations[0]:null,departure:plan.departure,returnAt:plan.returnAt,maxHours:plan.maxHours,budget:plan.budget,bufferMinutes:30,radiusKm:2500});
  return {plan:{...plan,originName:from.name},input,destinations};
}

export const rankOf=c=>c.status==='no_route'||c.fastSeconds==null?3:c.status==='outside'?2:c.checks?.time===true?0:1;

const num=(v,max=1e7)=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<=max?v:null;
const txt=(v,n=60)=>typeof v==='string'?v.slice(0,n):'';
// Step 3: weather and nearby places via AMap MCP for the top places, then a short recommendation.
// `places` are compact facts the page built from step 2; they only shape this visitor's own summary.
export async function finishTrip({mcp,llm,question,input,poiKeyword,places}) {
  if(!Array.isArray(places))throw new AppError('缺少目的地结果。');
  const clean=places.slice(0,6).map(p=>({name:txt(p.name),location:/^\d+(\.\d+)?,\d+(\.\d+)?$/.test(p.location)?p.location:'',adcode:/^\d{6}$/.test(p.adcode)?p.adcode:'',straightKm:num(p.straightKm,5000),fastest:['transit','drive'].includes(p.fastest)?p.fastest:null,oneWayMinutes:num(p.oneWayMinutes,5000),transitMinutes:num(p.transitMinutes,5000),driveMinutes:num(p.driveMinutes,5000),driveTolls:num(p.driveTolls,5000),durationIsReference:p.durationIsReference===true,roundTripFareReference:num(p.roundTripFareReference,100000),withinTime:p.withinTime===true?true:p.withinTime===false?false:null,status:txt(p.status,20)}));
  const keyword=['景点','古镇','博物馆','公园','海滩','美食','寺庙','古迹'].includes(poiKeyword)?poiKeyword:'景点';
  const extras=[];
  for(const p of clean.filter(p=>p.oneWayMinutes!==null&&p.status!=='no_route').slice(0,3)){
    const item={name:p.name,weather:null,pois:[]};
    try{const w=await mcp.weather(p.adcode||p.name);item.weather=w.days.filter(d=>d.date>=input.departure.slice(0,10)&&d.date<=input.returnAt.slice(0,10));}catch{}
    if(p.location)try{item.pois=await mcp.around(p.location,keyword);}catch{}
    extras.push(item);
  }
  const facts={question:txt(question,300),from:input.origin.name,departure:input.departure,returnAt:input.returnAt,maxHoursEachWay:input.maxHours,oneWayMinutesIncludeBuffer:input.bufferMinutes,budget:input.budget,places:clean.map(({location,adcode,...rest})=>rest),weatherAndNearby:extras};
  let summary='';
  try{summary=await llm.chat([{role:'system',content:summaryPrompt()},{role:'user',content:JSON.stringify(facts)}],{maxTokens:400});}catch{summary='';}
  return {keyword,extras,summary};
}
