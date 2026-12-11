import {AppError,distance,number,transit,samplePath,list} from './amap.mjs';

export function isFatal(e){return e instanceof AppError&&['NOT_CONFIGURED','PROVIDER_AUTH','PROVIDER_LIMIT'].includes(e.code);}
async function attempt(work){try{return await work();}catch(e){if(isFatal(e))throw e;return null;}}
const bestRoute=(q,rail=false)=>q?.routes.filter(r=>(!rail||r.hasRail)&&number(r.duration)!==null).sort((a,b)=>a.duration-b.duration)[0]??null;
const trimLegs=(legs,paths=true)=>list(legs).map(({path,...leg})=>({...leg,...(paths?{path:samplePath(path)}:{})}));
const trimRoute=(r,paths=true)=>({...r,legs:trimLegs(r.legs,paths)});
// Railway journeys get at least `buffer` (30 min) at the station in total. AMap's duration already runs past the sum of
// its legs by the wait for the train (about 30 min on most live rail routes, 2026-12-10), so only the shortfall is added;
// adding the full 30 minutes on top counted the station time twice.
const waitIn=r=>Math.max(0,(number(r?.duration)??0)-list(r?.legs).reduce((n,l)=>n+(number(l.duration)??0),0));
const bufferFor=(r,buffer)=>r?.hasRail?Math.max(0,buffer-waitIn(r)):0;
// With "优先高铁" a train within the limit wins over a faster coach or bus chain, in every branch (direct, the planner's
// station, AMap's arrival stop, the return): dropping it made the card read "没查到高铁" although AMap had one (Codex
// acceptance and recheck 2026-12-11). Otherwise, and between two trains or two non-trains, the faster one wins.
const isRail=x=>!!(x.rail??x.hasRail);
const railFirst=(input,a,b,secs)=>input.prefer==='rail'&&isRail(a)!==isRail(b)&&[a,b].some(x=>isRail(x)&&secs(x)<=input.maxHours*3600);
const better=(input,a,b,secs=x=>x.seconds)=>!b?a:!a?b:railFirst(input,a,b,secs)?(isRail(a)?a:b):secs(a)<=secs(b)?a:b;
function transport(q,r,buffer) {
  const bufferSeconds=bufferFor(r,buffer);
  return r?{seconds:r.duration+bufferSeconds,bufferSeconds,via:'direct',reference:!!r.hasRail,rail:!!r.hasRail,strategy:r.strategy||q.strategy||'8',station:null,railSeconds:null,railLeg:null,accessSeconds:null,toStationLegs:[],transferSeconds:null,transferPath:[],directSeconds:null,slow:false,trains:list(r.legs).filter(l=>l.mode==='铁路').map(l=>l.name),fare:r.reportedFare??null,routes:[trimRoute(r)]}:null;
}
// afterSeconds: the part of railSeconds spent after the train (a bus from the arrival station to the station the AI named,
// live 承德南 → 承德站), so the page can show it instead of counting it as waiting. It is 0 when railSeconds already stops
// at the arrival station.
function railDetails(route,railSeconds) {
  const idx=list(route.legs).findLastIndex(l=>l.mode==='铁路'),leg=route.legs[idx];
  const after=idx<0?0:route.legs.slice(idx+1).reduce((n,l)=>n+(number(l.duration)??0),0);
  const afterSeconds=Math.max(0,Math.min(after,railSeconds-((number(route.duration)??railSeconds)-after)));
  return {railLeg:leg?{name:leg.name,from:leg.from,to:leg.to,seconds:leg.duration,seats:leg.seats}:null,accessSeconds:route.legs.slice(0,idx).reduce((n,l)=>n+(number(l.duration)??0),0),afterSeconds,toStationLegs:trimLegs(route.legs.slice(0,idx+1))};
}
function stationTransport(q,route,stop,railSeconds,transfer,buffer,direct) {
  const transferSeconds=transfer.duration+600,result=transport(q,route,buffer);
  return {...result,...railDetails(route,railSeconds),seconds:railSeconds+transferSeconds+result.bufferSeconds,via:'station',station:{name:stop.name,location:stop.location,citycode:stop.citycode||'',adcode:stop.adcode||''},railSeconds,transferSeconds,transferPath:samplePath(transfer.path),directSeconds:direct?direct.duration+bufferFor(direct,buffer):null,routes:[trimRoute(route,false)]};
}

// The planner's station hint is resolved only after direct routing fails to find rail.
export async function stationFor(amap,hint) {
  if(!hint)return null;
  return attempt(async()=>{
    const points=list((await amap.search(hint)).points);
    const hit=points.find(p=>p.typecode==='150200')??points.find(p=>/站$/.test(p.name)&&!/汽车站|客运|长途|地铁|公交|加油|充电|服务区|派出所/.test(p.name+(p.address||'')));
    if(!hit)return null;
    const city=(!hit.citycode||!hit.adcode)&&amap.locate?await amap.locate(hit.location):hit;
    return {name:hit.name,location:hit.location,citycode:hit.citycode||city.citycode||'',adcode:hit.adcode||city.adcode||''};
  });
}

// Compare direct transit with rail to AMap's own arrival stop plus a taxi to the attraction.
export async function evaluateSpot(amap,input,spot,{station=null,stationHint=''}={}) {
  const from=input.origin,buffer=input.bufferMinutes*60,straight=distance(from.location,spot.location);
  const direct=await attempt(()=>transit(amap,from,spot,input.departure)),directRoute=bestRoute(direct);
  const railRoute=bestRoute(direct,true);
  let chosen=better(input,transport(direct,directRoute,buffer),transport(direct,railRoute,buffer));
  const lastRail=railRoute?[...railRoute.legs].reverse().find(l=>l.mode==='铁路'&&l.toLocation):null;
  if(lastRail&&distance(lastRail.toLocation,spot.location)>3){
    const idx=railRoute.legs.lastIndexOf(lastRail),after=railRoute.legs.slice(idx+1).reduce((n,l)=>n+(number(l.duration)??0),0);
    const stop={name:lastRail.to.replace(/站?$/,'站'),location:lastRail.toLocation,citycode:spot.citycode,adcode:spot.adcode};
    const toStop=bestRoute(await attempt(()=>transit(amap,from,stop,input.departure)),true);
    const seg2=await attempt(()=>amap.driving(stop,spot,{path:true}));
    if(number(seg2?.duration)!==null){
      const prefix=Math.max(0,railRoute.duration-after),winner=toStop&&toStop.duration<prefix?toStop:railRoute,railSeconds=winner===toStop?toStop.duration:prefix;
      const candidate=stationTransport(direct,winner,stop,railSeconds,seg2,buffer,directRoute);
      chosen=better(input,chosen,candidate);
    }
  } else if(!railRoute&&(station||stationHint)&&straight>40){
    const stop=station||await stationFor(amap,stationHint);
    if(stop){
      const target={...stop,citycode:stop.citycode||spot.citycode,adcode:stop.adcode||spot.adcode};
      const seg1=await attempt(()=>transit(amap,from,target,input.departure)),rail=bestRoute(seg1,true);
      if(rail){
        const seg2=await attempt(()=>amap.driving(target,spot,{path:true}));
        if(number(seg2?.duration)!==null){
          const candidate=stationTransport(seg1,rail,target,rail.duration,seg2,buffer,directRoute);
          chosen=better(input,chosen,candidate);
        }
      }
    }
  }
  const raw=await attempt(()=>amap.driving(from,spot,{path:true}));
  const drive=number(raw?.duration)===null?null:{seconds:raw.duration,bufferSeconds:0,rawSeconds:raw.duration,tolls:number(raw.tolls),km:number(raw.distance)===null?null:raw.distance/1000,path:samplePath(raw.path)};
  // Both sides without the station allowance: rail carries 30 minutes the drive does not (live 三苏祠 C5659 was flagged
  // at 1.98× with it, 1.54× without).
  if(chosen&&drive&&straight>40&&chosen.seconds-chosen.bufferSeconds>1.8*drive.seconds)chosen.slow=true;
  // A taxi leg over 4 h, or a long drive averaging under 50 km/h, makes the time rough: 涠洲岛 needs a boat, but
  // 西昌→泸沽湖 (43 km/h) and 大理→丙中洛 (a 7-hour taxi) are land routes, so the page says "仅供参考", never "要坐船".
  // AMap's real times are kept.
  const rough=chosen?.routes.some(r=>r.legs.some(l=>l.mode==='出租车'&&l.duration>14400))||(drive?.km>200&&drive.km/(drive.rawSeconds/3600)<50);
  const fastest=drive&&(!chosen||drive.seconds<chosen.seconds)?'drive':chosen?'transit':null;
  const fastSeconds=fastest==='drive'?drive.seconds:chosen?.seconds??null;
  return {spot,straightKm:Math.round(straight),...(rough?{suspect:'slow-route'}:{}),fastest,fastSeconds,fits:fastSeconds!==null&&fastSeconds<=input.maxHours*3600,transit:chosen,drive};
}

// driveOnly: the card shows driving, so the page reads only the drive back; the transit search is skipped (Gemini review:
// it cost 2–4 AMap calls a card and was thrown away).
export async function returnLeg(amap,input,spot,{strategy='8',via='direct',station=null,driveOnly=false}={}) {
  const buffer=input.bufferMinutes*60,from=driveOnly?null:via==='station'?station:spot;
  let back=null;
  if(from){
    const q=await attempt(()=>transit(amap,from,input.origin,input.returnAt,{first:strategy}));
    const transfer=bestRoute(q)&&via==='station'?await attempt(()=>amap.driving(spot,station)):null;
    if(bestRoute(q)&&(via!=='station'||number(transfer?.duration)!==null)){
      const transferSeconds=via==='station'?transfer.duration+600:0;
      // The same preference as the way out: a train within the limit before a faster coach, judged on the whole trip
      // including the taxi to the station (Codex recheck 2: a 190-minute train beat a 170-minute coach on a 3-hour limit).
      const r=better(input,bestRoute(q),bestRoute(q,true),x=>x.duration+bufferFor(x,buffer)+transferSeconds);
      const bufferSeconds=bufferFor(r,buffer);
      back={seconds:r.duration+transferSeconds+bufferSeconds,bufferSeconds,transferSeconds,reference:!!r.hasRail,rail:!!r.hasRail,routes:[trimRoute(r,false)]};
    }
  }
  const raw=await attempt(()=>amap.driving(spot,input.origin));
  const drive=number(raw?.duration)===null?null:{seconds:raw.duration,bufferSeconds:0,tolls:number(raw.tolls)};
  return {transit:back,drive};
}
