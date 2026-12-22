import {AppError,point,distance} from './amap.mjs';
import {options} from './trips.mjs';
import {verifySpot,findSpots} from './spots.mjs';
import {STYLES,STYLE_IDS} from './styles.mjs';

// deepseek-chat answers without a reasoning phase (measured 2026-12-10: deepseek-flash spends part of max_tokens
// on reasoning, which truncated the plan JSON), so it is faster and its JSON is complete.
export class DeepSeek {
  constructor({getKey,fetcher=(...a)=>fetch(...a),model='deepseek-chat',endpoint='https://api.deepseek.com/chat/completions'}={}) {Object.assign(this,{getKey,fetcher,model,endpoint});}
  async chat(messages,{json=false,maxTokens=800,timeoutMs=45000}={}) {
    const key=this.getKey();
    if(!key)throw new AppError('AI 服务尚未配置。','AI_NOT_CONFIGURED',503);
    let data;
    try {
      const r=await this.fetcher(this.endpoint,{method:'POST',signal:AbortSignal.timeout(timeoutMs),redirect:'manual',headers:{'Content-Type':'application/json',Authorization:'Bearer '+key},body:JSON.stringify({model:this.model,messages,temperature:json?0.3:0.6,max_tokens:maxTokens,...(json?{response_format:{type:'json_object'}}:{})})});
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
// Six verified destinations per round, without pre-querying railway stations.
export const MAX_SPOTS=6;
// Places closer than this are an outing in town, not a trip (2026-12-10: a 14-minute 文殊院 led a Chengdu day trip).
export const MIN_KM=30;
const MAX_PER_CITY=2;
// Only the scenic-area suffix goes: "唐山南湖旅游景区" reads as "唐山南湖". The leading city stays, because without it
// 乐山大佛, 开封城墙 and 唐山南湖 read as 大佛, 城墙 and 南湖 (live 2026-12-10). A shorter name the AI gave is used instead
// when AMap's name contains it (同里古镇 for 苏州同里古镇旅游区), see planSpots.
export function displayName(name){
  const bare=name.replace(/(?:国家级?)?(?:生态)?(?:旅游)?(?:风景名胜区|风景区|旅游度假区|旅游区|景区)+(?=$|[·\-－—])/g,'');
  // "少林景区" and "法门文化景区" read as cut-off names without the suffix (live 西安 2026-12-22); 黄山 and 西湖 do not.
  if(/(?<!风|旅游)景区$/.test(name)&&!/[山岳湖江河海岛寺庙塔宫城镇村寨街巷坊园洞窟峡谷瀑泉沟滩峰岭关桥楼阁祠陵台佛栅]$/.test(bare))return name;
  return bare.length>=2?bare:name;
}
// The card's badge shows AMap's level, so A-level wording in the AI text only repeats it or contradicts it
// (live 2026-12-10: 罗浮山 badge 5A, text "4A级国家风景名胜区"). World-heritage wording stays.
export function cleanHighlight(text){
  if(!/[1-5]A|A{3,5}/.test(text))return text;
  return text.split(/[，,；;、]/).map(v=>v.trim()).filter(v=>v&&!/[1-5]A|A{3,5}/.test(v)).join('，');
}
// Two places closer than this are one place (live: 河坊街 and 清河坊历史文化特色街区, 0.08 km apart).
const SAME_PLACE_KM=2;
// One name inside the other, 5 km apart at most: 少林寺 and 少林景区 are 2.4 km apart (live 西安, 2026-12-22).
const partOf=(a,b)=>{
  const core=p=>displayName(p.amapName||p.name).replace(/景区$/,''),[x,y]=[core(a),core(b)];
  return x.length>1&&y.length>1&&(x.includes(y)||y.includes(x));
};
export const REACH_KM_PER_HOUR=110;
const DRIVE_KM_PER_HOUR=75;
export const reachKm=prefs=>prefs.hours*(prefs.mode==='drive'?DRIVE_KM_PER_HOUR:prefs.hours<=3?REACH_KM_PER_HOUR:130);
// Within this distance nearly every place was in time, beyond it most needed a fast train (72 places from 11 cities, live
// 2026-12-22, 3 hours: 殷墟 166 km 2时30分 in time, 岳阳楼 179 km 3时5分 not; mountains sooner: 太行大峡谷 159 km 3时13分).
// The model often ignores "at most two farther" (武汉 名山看海: six far places, none in time), so planSpots enforces it.
const MAX_FAR=2;
const nearKm=(prefs,reach)=>reach*(prefs.mode==='drive'?0.65:0.5)*(prefs.styles.includes('nature')?0.85:1);
const MODES={any:'高铁和自驾都看',rail:'优先高铁/火车',drive:'优先自驾'};
export const DAYS={day:{label:'当天往返',extra:0,pace:'当天来回，挑半天到一天能逛完的地方'},weekend:{label:'周末两天',extra:1,pace:'住一晚，挑一两天能玩透的地方'},short:{label:'三四天小长假',extra:3,pace:'可以安排三四天，挑值得深度玩的大景区或一座城加周边'},long:{label:'五到七天长假',extra:6,pace:'可以安排一周，挑值得专程的经典目的地'}};

// Travel dates are deterministic from the chosen option, not left to the model.
export function travelDates(days,now=beijingNow()) {
  const today=now.slice(0,10),dow=dayOf(today);
  if(days==='day'){const d=addDays(today,1);return {departure:`${d}T08:00`,returnAt:`${d}T20:00`};}
  const sat=addDays(today,dow===6&&now.slice(11)<'08:00'?0:((6-dow+7)%7||7));
  return {departure:`${sat}T08:00`,returnAt:`${addDays(sat,(DAYS[days]||DAYS.weekend).extra)}T18:00`};
}

// null or a non-object (a hand-made request) reads as no preferences; it must not throw after the round was counted.
export function cleanPrefs(p) {
  p=p&&typeof p==='object'?p:{};
  const styles=(Array.isArray(p.styles)?p.styles:[]).filter(s=>STYLE_IDS.includes(s)).slice(0,2);
  return {styles:styles.length?styles:['classic'],days:DAYS[p.days]?p.days:'weekend',hours:[2,3,4,5].includes(Number(p.hours))?Number(p.hours):3,mode:MODES[p.mode]?p.mode:'any',note:txt(p.note,120)};
}
const num=(v,max=1e7)=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<=max?v:null;
const placeNames=p=>typeof p==='string'?[p]:[p?.name,p?.amapName].filter(Boolean);
const sameName=(a,b)=>placeNames(a).some(n=>placeNames(b).includes(n));
// The newest 40: the page sends places oldest round first, so round 8 would otherwise forget round 7.
const memoryPlaces=v=>(Array.isArray(v)?v:[]).slice(-40).map(p=>typeof p==='string'?txt(p,40):p&&typeof p==='object'?{name:txt(p.name,40),amapName:txt(p.amapName,40),location:txt(p.location,40),city:txt(p.city,20),straightKm:num(p.straightKm),minutes:num(p.minutes),fits:p.fits===true}:null).filter(p=>p&&placeNames(p).length);
export function cleanRound(r) {
  r=r&&typeof r==='object'?r:{};
  return {liked:memoryPlaces(r.liked),rejected:memoryPlaces(r.rejected),shown:memoryPlaces(r.shown),lastRound:memoryPlaces(r.lastRound),direction:txt(r.direction,80),profile:txt(r.profile,80),number:Math.min(9,Math.max(1,Number(r.number)||1))};
}
const describe=p=>typeof p==='string'?p:`${p.name}（${[p.city,p.straightKm!=null?p.straightKm+'km':'',p.minutes!=null?'单程约 '+Math.floor(p.minutes/60)+'小时'+Math.round(p.minutes%60)+'分':''].filter(Boolean).join('，')}）`;
function roundReach(prefs,round) {
  const base=reachKm(prefs);if(round.number===1)return base;
  const speeds=round.lastRound.filter(p=>p.fits&&p.minutes>0&&p.straightKm>0).map(p=>p.straightKm/(p.minutes/60));
  return Math.min(base,prefs.hours*(speeds.length?Math.max(...speeds)*1.2:100));
}
function planPrompt({originName,prefs,round,dates,reach}) {
  const styleText=prefs.styles.map(s=>`${s}：${STYLES[s].label}（${STYLES[s].examples}）`).join('、');
  const contrast=round.number===1||round.lastRound.filter(p=>p.fits).length>=2;
  return `你是「时间地图」的出行推荐助手，按真实单程时间推荐值得专程去的景点。
出发地：${originName}。出发：${dates.departure}，返程：${dates.returnAt}（${DAYS[prefs.days].label}：${DAYS[prefs.days].pace}）。
用户偏好：${styleText}；单程最多 ${prefs.hours} 小时；${MODES[prefs.mode]}。${prefs.note}
自驾车程 ≤${prefs.hours*60} 分钟（按高德驾车时长）；含高铁的路线要在车站留足 30 分钟，还要算到站和出站打车，车次本身 ≤${prefs.hours*60-90} 分钟。
${prefs.mode==='rail'?'只推荐有动车/高铁站、出站打车 30 分钟内能到的景点；station 必须是火车站名。':''}
${round.number>1?`这是第 ${round.number} 轮。喜欢：${round.liked.map(describe).join('、')||'无'} → 找同类、单程不比它长的；不想要：${round.rejected.map(p=>placeNames(p)[0]+'（含周边 5 公里内景点）').join('、')||'无'}。这次想要：${round.direction||'按反馈调整'}。上一轮实测：${JSON.stringify(round.lastRound)}。`:''}
已经推荐过、不要再出现：${round.shown.map(p=>placeNames(p).join('/')).join('、')||'无'}。
只输出 JSON：{candidates:[{spot,city,station,highlight,style}]}，共 ${MAX_SPOTS} 个。
style 只能为 ${prefs.styles.join('、')}；${prefs.styles.length===2?'两种风格各给 3 个。':'全部符合该风格。'}
spot 必须是真实具体景点或街区，优先 5A/4A、世界遗产、国家级名胜；不要整座城市、酒店、商场、普通公园。city 为地级市名。station 为火车站名，不确定用空串。highlight 为 20 字以内公认事实，不写 A 级等级（卡片已显示高德等级）。
逛吃风格只推荐城里的历史街区或美食街（如平江路、河坊街、东关街），不要古镇景区；highlight 写一样当地吃的。
直线距离必须在 ${MIN_KM}–${Math.round(reach)} 公里之间（出发地所在城区的景点不算），其中至少 4 个在 ${Math.round(nearKm(prefs,reach))} 公里以内；${contrast?'最多 2 个更远，只选有高铁直达、“看着远其实近”的地方；':''}每座城市最多 2 个。没有指定方向时，兼顾近处与不同方位，避免只沿一条线路推荐。优先真实、符合风格的景点，不为凑方位编造地点。不要输出其他文字。`;
}
function nearby(spot,items,km) {
  return items.some(p=>{if(sameName(spot,p))return true;if(typeof p==='string'||!p.location)return false;try{return distance(spot.location,p.location)<km;}catch{return false;}});
}
export async function planSpots({amap,llm,origin,prefs:rawPrefs,round:rawRound,now=beijingNow()}) {
  if(!origin)throw new AppError('先选好出发地。','NEED_ORIGIN');
  const from=point(origin),prefs=cleanPrefs(rawPrefs),round=cleanRound(rawRound),dates=travelDates(prefs.days,now),reach=roundReach(prefs,round),close=nearKm(prefs,reach);
  const picked=[],seen=new Set(),dropped=[];let proposed=0,filled=0;
  const quota=MAX_SPOTS/prefs.styles.length;
  const later=[];
  // Contract: checked.proposed === (kept - filled) + dropped.length. AMap fill candidates are not AI proposals, so
  // their rejections are not listed.
  const add=async(spot,c,fill=false,force=false)=>{
    const drop=reason=>{if(!fill)dropped.push({name:txt(c.spot||spot?.name,40),reason});};
    if(!spot){drop('高德地点里查不到');return;}
    if(!force&&(seen.has(spot.name)||seen.has(c.spot))||[...round.shown,...round.rejected].some(p=>sameName(p,{...spot,amapName:c.spot}))||nearby(spot,round.rejected,5)||nearby(spot,round.shown,2)){drop('重复或已推荐过');return;}
    // Checked even for a forced third place from one city.
    const twin=picked.find(p=>nearby(spot,[p.spot],SAME_PLACE_KM)||partOf(spot,p.spot)&&nearby(spot,[p.spot],5));
    if(twin){drop(`和 ${twin.spot.name} 是同一处`);return;}
    if(!force){seen.add(spot.name);if(c.spot)seen.add(c.spot);}
    if(!spot.level&&!spot.rank&&spot.rating!=null&&spot.rating<4.5){drop(`评分 ${spot.rating} 偏低`);return;}
    const style=prefs.styles.includes(c.style)?c.style:'';
    const accepted=style?[style]:prefs.styles;
    // The AMap place is named when it differs from the AI's: "雪窦山雪窦寺：风格不符" alone read as a rule bug (Gemini review).
    if(!accepted.some(id=>STYLES[id].accept(spot,style,prefs.styles))){drop(`${c.spot&&c.spot!==spot.name?`高德匹配到「${spot.name}」，`:''}风格不符：${accepted.map(id=>STYLES[id].label).join('、')}`);return;}
    if(style&&picked.filter(p=>p.style===style).length>=quota){drop('同类已选够');return;}
    const km=distance(from.location,spot.location);
    if(km>reach){drop(`直线 ${Math.round(km)} 公里，超出 ${Math.round(reach)} 公里范围`);return;}
    if(km<MIN_KM){drop(`离出发地太近（${Math.round(km)} 公里）`);return;}
    if(!spot.citycode){const cp=await amap.cityByName(spot.city||c.city);if(!cp){drop('高德查不到所在城市');return;}spot={...spot,citycode:cp.citycode,adcode:spot.adcode||cp.adcode,city:spot.city||cp.name};}
    // Keep at most two per city while other cities can fill the round; the rest wait in `later`.
    if(!force&&picked.filter(p=>p.spot.citycode===spot.citycode).length>=MAX_PER_CITY){later.push([spot,c,fill,`同一城市已有 ${MAX_PER_CITY} 个`]);return;}
    // The same for a third far place.
    if(!force&&km>close&&picked.filter(p=>distance(from.location,p.spot.location)>close).length>=MAX_FAR){later.push([spot,c,fill,`直线 ${Math.round(km)} 公里，较远的已有 ${MAX_FAR} 个`]);return;}
    // AMap found one part of a larger place (山海关 → 山海关景区·老龙头): the card names that part, and the AI's text,
    // written about the whole place, is left out so it cannot describe a spot the route does not go to.
    const segs=spot.name.split(/[·\-－—]/),asked=c.spot||'';
    const part=segs.length>1&&!/[·\-－—]/.test(asked)&&!segs.slice(1).some(s=>s.includes(asked)||asked.includes(s));
    const label=!part&&c.spot&&c.spot!==spot.name&&spot.name.includes(c.spot)?c.spot:displayName(spot.name);
    picked.push({spot:{...spot,name:label,amapName:spot.name},style:style||'未标注风格',stationHint:txt(c.station,20),highlight:part?'':cleanHighlight(txt(c.highlight,40))});
    if(fill)filled++;
  };
  const ask=async extra=>{
    const raw=await llm.chat([{role:'system',content:planPrompt({originName:from.name,prefs,round,dates,reach})+(extra||'')},{role:'user',content:'请推荐。'}],{json:true,maxTokens:1500});
    const proposals=(Array.isArray(raw?.candidates)?raw.candidates:[]).slice(0,MAX_SPOTS+1).map(c=>({spot:txt(c?.spot,40),city:txt(c?.city,20),station:txt(c?.station,20),highlight:txt(c?.highlight,40),style:txt(c?.style,20)}));
    proposed+=proposals.length;return proposals;
  };
  let proposals=await ask(),secondFailed=false;
  const verify=async list=>{for(const c of list){if(picked.length>=MAX_SPOTS){dropped.push({name:txt(c.spot,40),reason:'名额已满，未核对'});continue;}await add(c.spot&&c.city?await verifySpot(amap,{name:c.spot,city:c.city}):null,c);}};
  await verify(proposals);
  if(picked.length<4){
    try{const again=await ask(`\n上一次的推荐有些太远、查不到或评分偏低：${dropped.map(p=>p.name).join('、')}。只推荐直线 ${Math.round(close)} 公里以内，不要重复：${[...seen].join('、')}。`);proposals.push(...again);await verify(again);}
    catch(e){if(!picked.length)throw e;secondFailed=true;}
  }
  // Fill each missing style independently, including when the total already reaches four.
  const near=[];
  if(!secondFailed&&picked.length<MAX_SPOTS){
    const cities=[];
    for(const city of [...new Set(proposals.map(c=>c.city).filter(Boolean))]){const cp=await amap.cityByName(city),km=cp?distance(from.location,cp.location):Infinity;if(km<=reach)cities.push([km,city]);}
    near.push(...cities.sort((a,b)=>a[0]-b[0]).slice(0,3).map(([,city])=>city));
  }
  for(const style of prefs.styles){
    for(const city of near){
      const missing=quota-picked.filter(p=>p.style===style).length;if(missing<=0||picked.length>=MAX_SPOTS)break;
      const exclude=[...seen,...round.shown.flatMap(placeNames),...round.rejected.flatMap(placeNames)];
      const found=await findSpots(amap,{city,style,styles:STYLES,limit:missing,exclude,near:picked.map(p=>p.spot.location)});
      for(const sp of found)await add(sp,{spot:sp.name,city,style,station:'',highlight:''},true);
    }
  }
  // A third place from the same city, or a third far one, is used only to reach a viable round of four.
  for(const [k,[spot,c,fill]] of later.entries()){
    if(picked.length>=4){for(const [,rest,restFill,reason] of later.slice(k))if(!restFill)dropped.push({name:txt(rest.spot,40),reason});break;}
    await add(spot,c,fill,true);
  }
  if(!picked.length)throw new AppError('这次没找到合适的地方，换个风格或放宽单程时间试试。','NO_SPOTS',404);
  const input=options({mode:'discover',prefer:prefs.mode,originText:from.name,destinationText:'',origin:from,destination:null,...dates,maxHours:prefs.hours,budget:100000,bufferMinutes:30,radiusKm:2500});
  // Only places the visitor turned down are "avoided"; without any, the line says seen places are not repeated, so a
  // liked place never shows on both sides (live 2026-12-11: 多找「杨柳青古镇」……避开「杨柳青古镇、…」).
  const names=list=>list.map(p=>placeNames(p)[0]).join('、');
  const profile=round.number===1?'':`按你的反馈：多找「${names(round.liked)||prefs.styles.map(s=>STYLES[s].label).join('、')}」这类，${round.rejected.length?`避开「${names(round.rejected)}」`:'不重复已看过的地方'}`;
  return {input,prefs,round:{...round,profile},profile,checked:{proposed,kept:picked.length,filled,dropped},spots:picked.map(p=>({...p,straightKm:Math.round(distance(from.location,p.spot.location))}))};
}
const DIRECTION={nearer:{label:'再近一点',intent:'缩小单程上限，优先推荐更近的地方'},drive:{label:'优先自驾',intent:'改用自驾比较单程时间'},rail:{label:'优先高铁',intent:'改成优先高铁比较单程时间，高铁超时而自驾能到时会标出来'},quiet:{label:'人少一点',intent:'优先人流较少的地方'},bigger:{label:'更有名的大景点',intent:'优先知名度更高的大景点'}};
// A mode button is offered only when it would change something: not the mode already chosen, not "优先自驾" when every
// card already goes by car, not "优先高铁" when every card already goes by rail (live 2026-12-10: 杭州 and 成都 were all by
// car and still offered the drive button).
function directionOptions(prefs,places=[]){
  const timed=places.filter(p=>p.oneWayMinutes!=null),allDrive=timed.length&&timed.every(p=>p.mode==='drive'),allRail=timed.length&&timed.every(p=>p.mode==='transit'&&p.rail);
  const ids=[...(prefs.hours>2?['nearer']:[]),...(prefs.mode!=='drive'&&!allDrive?['drive']:[]),...(prefs.mode!=='rail'&&!allRail?['rail']:[]),'quiet','bigger'];
  const table=Object.fromEntries(ids.map(id=>[id,DIRECTION[id]]));
  for(const id of STYLE_IDS.filter(s=>!prefs.styles.includes(s)).slice(0,2))table['style:'+id]={label:'换成'+STYLES[id].label,intent:'改为推荐'+STYLES[id].label};
  return {table,switchTo:allDrive?'rail':allRail?'drive':null};
}
// World heritage and 5A first, then 4A, then everything else.
const levelTier=p=>({'世界遗产':2,'5A':2,'4A':1}[p.level]??0);
// The summary leads with one place. A "looks far, is close" place wins (most notable, then the best distance per minute);
// otherwise the most notable fitting place, then the best rated, then the nearest (live 成都: 罗汉寺 led over 乐山大佛).
// A place whose route AMap answers very slowly (rough) never leads: its time is only a reference.
// mode: the visitor's choice. With 优先高铁 (优先自驾) the sentence leads with a place reached that way when one fits;
// it led with a place that fell back to driving while two rail places fitted (Gemini review 2026-12-11).
export function selectHero(places,mode='any'){
  const all=places.filter(p=>p.fits&&p.oneWayMinutes!=null&&!p.rough),ratio=p=>(p.straightKm||0)/p.oneWayMinutes;
  const way=mode==='rail'?all.filter(p=>p.mode==='transit'&&p.rail):mode==='drive'?all.filter(p=>p.mode==='drive'):[];
  const fits=way.length?way:all;
  return fits.filter(p=>p.contrast&&p.oneWayMinutes>0).sort((a,b)=>levelTier(b)-levelTier(a)||ratio(b)-ratio(a))[0]
    ||fits.sort((a,b)=>levelTier(b)-levelTier(a)||(b.rating??4)-(a.rating??4)||a.oneWayMinutes-b.oneWayMinutes)[0]||null;
}
export function weatherFor(name,w,input){
  const departure=input.departure.slice(0,10),returnAt=input.returnAt.slice(0,10),all=Array.isArray(w?.days)?w.days:[];
  const days=all.filter(d=>d.date>=departure&&d.date<=returnAt),outside=!days.length&&all.length>0;
  return {name,days:outside?all.slice(-2):days,...(outside?{outside:true,departure}:{}),...(all.length&&returnAt>all.at(-1).date?{partial:true}:{})};
}
const weatherText=days=>days?.length?days.map(d=>`${d.date.slice(5)} ${d.day===d.night?d.day:d.day+'转'+d.night}`).join('；'):null;
// Step 3 needs no model: the sentence is written from the checked facts, so it can never contradict the cards (live
// 2026-12-10: the model, started before the weather came back, wrote "出发当天天气未知" next to a forecast) and the
// visitor waits only for the weather.
export async function finishSpots({mcp,input,prefs:rawPrefs,round:rawRound,places}){
  if(!Array.isArray(places)||!places.length)throw new AppError('缺少目的地结果。');
  const prefs=cleanPrefs(rawPrefs),round=cleanRound(rawRound);
  const clean=places.slice(0,MAX_SPOTS).map(p=>({name:txt(p.name,40),amapName:txt(p.amapName,40),city:txt(p.city,20),adcode:/^\d{6}$/.test(p.adcode)?p.adcode:'',location:txt(p.location,40),level:['5A','世界遗产','4A'].includes(p.level)?p.level:null,rating:num(p.rating,5),mode:['transit','drive'].includes(p.mode||p.fastest)?p.mode||p.fastest:null,rail:p.rail===true,rough:p.rough===true,oneWayMinutes:num(p.oneWayMinutes,5000),oneWayText:txt(p.oneWayText,30),straightKm:num(p.straightKm,5000),fits:p.fits===true,contrast:p.contrast===true,style:txt(p.style,20)})).filter(p=>!round.rejected.some(r=>sameName(r,p)));
  const hero=selectHero(clean,prefs.mode),{table:directionsTable,switchTo}=directionOptions(prefs,clean);
  // Weather for every place with a time; one forecast per area, requests started 350 ms apart.
  const targets=clean.filter(p=>p.oneWayMinutes!==null).sort((a,b)=>Number(b===hero)-Number(a===hero));
  const jobs=new Map();
  for(const p of targets){const key=p.adcode||p.city;if(key&&!jobs.has(key)){const wait=jobs.size*350;jobs.set(key,(async()=>{if(wait)await new Promise(r=>setTimeout(r,wait));return mcp.weather(key,{timeoutMs:6000});})());}}
  const weather=await Promise.all(targets.map(async p=>{try{const job=jobs.get(p.adcode||p.city);if(!job)return {name:p.name,days:[]};return weatherFor(p.name,await job,input);}catch{return {name:p.name,days:[]};}}));
  let summary;
  if(hero)summary=hero.contrast?`${hero.name}直线${hero.straightKm}公里，${hero.rail?'坐火车':''}${hero.oneWayText}就到`:`${hero.name}${hero.level?`（${hero.level}）`:''}单程${hero.oneWayText}，在${prefs.hours}小时内`;
  else {const fastest=clean.filter(p=>p.oneWayMinutes!=null).sort((a,b)=>a.oneWayMinutes-b.oneWayMinutes)[0];summary=fastest?`这批单程都超过${prefs.hours}小时，最近的是${fastest.name}（${fastest.oneWayText}）`:`这批暂无可用的单程路线，换个方向再试试`;}
  const hw=weather.find(w=>w.name===hero?.name),day=hw&&!hw.outside?hw.days.find(d=>d.date===input.departure.slice(0,10)):null;
  if(day&&/雨|雪/.test(day.day+day.night))summary+=`；出发当天 ${weatherText([day])}，注意安排`;
  const ids=[];const push=id=>{if(directionsTable[id]&&!ids.includes(id)&&ids.length<3)ids.push(id);};
  if(!hero)push(prefs.hours>2?'nearer':'drive');
  for(const id of ['nearer',...(switchTo?[switchTo]:[]),'quiet','bigger',...Object.keys(directionsTable).filter(k=>k.startsWith('style:')),...Object.keys(directionsTable)])push(id);
  return {summary,directions:ids.map(id=>({id,...directionsTable[id]})),weather};
}
