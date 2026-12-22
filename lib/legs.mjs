import {routeTiming,summarizeLeg} from '../public/timing.js';
import {fitsWithin} from '../public/format.js';
import {AppError,distance,number,transit,samplePath,list} from './amap.mjs';

// PROVIDER_BUSY too: a route query refused for speed must fail its card, not read as "no train here".
export function isFatal(e){return e instanceof AppError&&['NOT_CONFIGURED','PROVIDER_AUTH','PROVIDER_LIMIT','PROVIDER_BUSY'].includes(e.code);}
async function attempt(work){try{return await work();}catch(e){if(isFatal(e))throw e;return null;}}
const total=r=>r.timing?.seconds??r.duration;
const uncertain=r=>(r.timing??r.routes?.[0]?.timing)?.kind==='estimate';
function timedRoutes(q,buffer){
  return (q?.routes||[]).flatMap(r=>{
    if(number(r.duration)===null)return [];
    if(!r.hasRail)return [r];
    const timing=routeTiming(r,buffer);
    return timing?[{...r,timing}]:[];
  }).sort((a,b)=>Number(uncertain(a))-Number(uncertain(b))||total(a)-total(b));
}
// The middle riding time of the day's trains replaces AMap's (see typicalRide), on every route with that one train ride.
// Each new pair of stations costs money: the best rail route is looked up, and not when the car is far ahead of its train.
// What follows the train is left out, as a taxi may replace a slow bus (上海 → 南浔古镇: bus 156 minutes, taxi 127, car 96). Once
// slowed down it may fall behind a route still timed by its fastest train (上海南 → 杭州 behind 杭州东, 2026-12-22), so
// that one is looked up too, and after two a route nobody checked no longer competes.
async function useTypical(q,buffer,{ride,date,prefer,drive}) {
  if(!ride||!q)return;
  const fast=v=>/^[GDC]/.test(v),only=r=>{const t=r.legs.filter(l=>l.mode==='铁路');return t.length===1?t[0]:null;};
  const atStation=r=>total(r)-r.legs.slice(r.legs.findLastIndex(l=>l.mode==='铁路')+1).reduce((n,l)=>n+(number(l.duration)??0),0);
  for(let i=0;i<2;i++){
    const best=timedRoutes(q,buffer).find(r=>r.hasRail),leg=best&&only(best);
    if(!leg||leg.typical||(prefer!=='rail'&&drive&&atStation(best)>drive*1.4))break;
    const typical=await ride({from:leg.from,to:leg.to,name:leg.name,date});if(!typical)break;
    for(const r of q.routes){const l=only(r);if(l&&l.from===leg.from&&l.to===leg.to&&fast(l.name)===fast(leg.name)){
      l.typical=typical.minutes*60;
      const own=list(l.seats).find(s=>s.name.replace(/^火车/,'')===typical.seat)?.price;
      if(own>0&&typical.price>0){l.seat={name:typical.seat,price:typical.price};if(r.reportedFare>=own)r.reportedFare+=typical.price-own;}
    }}
  }
  if(q.routes.some(r=>only(r)?.typical))q.routes=q.routes.filter(r=>!r.hasRail||only(r)?.typical);
}
const trimLegs=(legs,paths=true)=>list(legs).map(({path,...leg})=>({...leg,...(paths?{path:samplePath(path)}:{})}));
const trimRoute=(r,paths=true)=>({...r,legs:trimLegs(r.legs,paths)});
// With "优先高铁" a train within the limit wins over a faster coach or bus chain, in every branch (direct, the planner's
// station, AMap's arrival stop, the return): dropping it made the card read "没查到高铁" although AMap had one (Codex
// acceptance and recheck 2026-12-11). Otherwise, and between two trains or two non-trains, the faster one wins.
const isRail=x=>!!(x.rail??x.hasRail);
const railFirst=(input,a,b,secs)=>input.prefer==='rail'&&isRail(a)!==isRail(b)&&[a,b].some(x=>isRail(x)&&fitsWithin(secs(x),input.maxHours));
function better(input,a,b,secs=x=>x.seconds){
  if(!a||!b)return a||b;
  if(uncertain(a)!==uncertain(b)){
    const timed=uncertain(a)?b:a;
    if(isRail(timed)||fitsWithin(secs(timed),input.maxHours))return timed;
    return secs(a)<=secs(b)?a:b;
  }
  if(railFirst(input,a,b,secs))return isRail(a)?a:b;
  return secs(a)<=secs(b)?a:b;
}
function transport(q,r) {
  return r?{seconds:total(r),bufferSeconds:r.timing?.allowance??0,via:'direct',reference:!!r.hasRail,rail:!!r.hasRail,typical:!!r.timing?.typical,strategy:r.strategy||q.strategy||'8',station:null,railSeconds:null,railLeg:null,accessSeconds:null,toStationLegs:[],transferSeconds:null,transferPath:[],directSeconds:null,slow:false,trains:list(r.legs).filter(l=>l.mode==='铁路').map(l=>l.name),fare:r.reportedFare??null,routes:[trimRoute(r)]}:null;
}
// afterSeconds: the part of railSeconds spent after the train (a bus from the arrival station to the station the AI named,
// live 承德南 → 承德站), so the page can show it instead of counting it as waiting. It is 0 when railSeconds already stops
// at the arrival station.
function railDetails(route,prefix) {
  const idx=list(route.legs).findLastIndex(l=>l.mode==='铁路'),leg=route.legs[idx];
  const after=idx<0?0:route.legs.slice(idx+1).reduce((n,l)=>n+(number(l.duration)??0),0);
  const afterSeconds=prefix?0:after;
  return {railLeg:leg?{name:leg.name,from:leg.from,to:leg.to,seconds:leg.duration,seats:leg.seats}:null,accessSeconds:route.legs.slice(0,idx).reduce((n,l)=>n+(number(l.duration)??0),0),afterSeconds,toStationLegs:trimLegs(prefix?route.legs.slice(0,idx+1):route.legs)};
}
function stationTransport(q,route,stop,transfer,direct,prefix=false) {
  const transferSeconds=transfer.duration+600,result=transport(q,route),railSeconds=total(route)-result.bufferSeconds;
  return {...result,...railDetails(route,prefix),seconds:total(route)+transferSeconds,via:'station',station:{name:stop.name,location:stop.location,citycode:stop.citycode||'',adcode:stop.adcode||''},railSeconds,transferSeconds,transferPath:samplePath(transfer.path),directSeconds:direct?total(direct):null,routes:[trimRoute(route,false)]};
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

// Compare direct transit with the same train to AMap's arrival stop plus a taxi to the attraction.
export async function evaluateSpot(amap,input,spot,{station=null,stationHint='',ride=null}={}) {
  const from=input.origin,buffer=input.bufferMinutes*60,straight=distance(from.location,spot.location);
  const direct=await attempt(()=>transit(amap,from,spot,input.departure));
  const raw=await attempt(()=>amap.driving(from,spot,{path:true}));
  const rides={ride,date:input.departure.slice(0,10),prefer:input.prefer,drive:number(raw?.duration)};
  await useTypical(direct,buffer,rides);
  const routes=timedRoutes(direct,buffer),directRoute=routes[0],railRoute=routes.find(r=>r.hasRail);
  let chosen=better(input,transport(direct,directRoute),transport(direct,railRoute));
  const arrival=r=>r.legs.findLast(l=>l.mode==='铁路');
  const lastRail=railRoute&&arrival(railRoute);
  const original=direct?.routes.find(r=>r.hasRail&&number(r.duration)!==null);
  const originalStop=original?.legs.findLast(l=>l.mode==='铁路'&&l.toLocation);
  const stopOf=r=>({name:arrival(r).to.replace(/站?$/,'站'),location:arrival(r).toLocation,citycode:spot.citycode,adcode:spot.adcode});
  // The recorded route cut at its last train, then a taxi from there.
  const cutAt=(q,r,stop,taxi)=>{
    const end=r.legs.lastIndexOf(arrival(r))+1,after=r.legs.slice(end);
    if(after.some(l=>number(l.duration)===null))return null;
    const timing=routeTiming({duration:Math.max(0,r.duration-after.reduce((n,l)=>n+l.duration,0)),legs:r.legs.slice(0,end)},buffer);
    return timing&&stationTransport(q,{...r,timing},stop,taxi,directRoute,true);
  };
  const canCompare=originalStop&&distance(originalStop.toLocation,spot.location)>3;
  if(canCompare&&lastRail?.toLocation&&distance(lastRail.toLocation,spot.location)>3){
    const stop=stopOf(railRoute);
    const seg2=await attempt(()=>amap.driving(stop,spot,{path:true}));
    if(number(seg2?.duration)!==null){
      for(const r of routes){
        if(!r.hasRail||arrival(r)?.toLocation!==stop.location)continue;
        const cut=cutAt(direct,r,stop,seg2);
        if(cut)chosen=better(input,chosen,cut);
      }
    }
  } else if(!original&&straight>40){
    // For some places AMap lists only coaches, and for the railway station itself too, yet it has the train to the city
    // centre (避暑山庄 and 承德南站 → no train, 承德 centre → G3667, 2026-12-22). Ride that train, then take a taxi.
    const centre=amap.cityByName&&spot.city?await attempt(()=>amap.cityByName(spot.city)):null;
    const q=centre?await attempt(()=>transit(amap,from,centre,input.departure)):null;
    await useTypical(q,buffer,rides);
    const train=timedRoutes(q,buffer).find(r=>r.hasRail&&arrival(r)?.toLocation);
    if(train){
      const stop=stopOf(train),taxi=await attempt(()=>amap.driving(stop,spot,{path:true}));
      const cut=number(taxi?.duration)===null?null:cutAt(q,train,stop,taxi);
      if(cut)chosen=better(input,chosen,cut);
    }
    const stop=train?null:station||await stationFor(amap,stationHint);
    if(stop){
      const target={...stop,citycode:stop.citycode||spot.citycode,adcode:stop.adcode||spot.adcode};
      const seg1=await attempt(()=>transit(amap,from,target,input.departure));
      await useTypical(seg1,buffer,rides);
      const rail=timedRoutes(seg1,buffer).find(r=>r.hasRail);
      if(rail){
        const seg2=await attempt(()=>amap.driving(target,spot,{path:true}));
        if(number(seg2?.duration)!==null)chosen=better(input,chosen,stationTransport(seg1,rail,target,seg2,directRoute));
      }
    }
  }
  const drive=number(raw?.duration)===null?null:{...(raw.fetchedAt?{at:raw.fetchedAt}:{}),seconds:raw.duration,bufferSeconds:0,rawSeconds:raw.duration,tolls:number(raw.tolls),km:number(raw.distance)===null?null:raw.distance/1000,path:samplePath(raw.path)};
  // A taxi leg over 4 h, or a long drive averaging under 50 km/h, makes the time rough: 涠洲岛 needs a boat, but
  // 西昌→泸沽湖 (43 km/h) and 大理→丙中洛 (a 7-hour taxi) are land routes, so the page says "仅供参考", never "要坐船".
  // AMap's real times are kept.
  const rough=chosen?.routes.some(r=>r.legs.some(l=>l.mode==='出租车'&&l.duration>14400))||(drive?.km>200&&drive.km/(drive.rawSeconds/3600)<50);
  const result={spot,straightKm:Math.round(straight),...(rough?{suspect:'slow-route'}:{}),transit:chosen,drive};
  summarizeLeg(result,input.maxHours);
  return result;
}

// driveOnly: the card shows driving, so the page reads only the drive back; the transit search is skipped (Gemini review:
// it cost 2–4 AMap calls a card and was thrown away).
export async function returnLeg(amap,input,spot,{strategy='8',via='direct',station=null,driveOnly=false,ride=null}={}) {
  const buffer=input.bufferMinutes*60,from=driveOnly?null:via==='station'?station:spot;
  let back=null;
  if(from){
    const q=await attempt(()=>transit(amap,from,input.origin,input.returnAt,{first:strategy}));
    await useTypical(q,buffer,{ride,date:input.returnAt.slice(0,10)});
    const available=q?.routes.some(r=>number(r.duration)!==null);
    const transfer=available&&via==='station'?await attempt(()=>amap.driving(spot,station)):null;
    if(available&&(via!=='station'||number(transfer?.duration)!==null)){
      const transferSeconds=via==='station'?transfer.duration+600:0;
      // The same preference as the way out: a train within the limit before a faster coach, judged on the whole trip
      // including the taxi to the station (Codex recheck 2: a 190-minute train beat a 170-minute coach on a 3-hour limit).
      const routes=timedRoutes(q,buffer);
      const r=better(input,routes[0],routes.find(r=>r.hasRail),x=>total(x)+transferSeconds);
      if(r)back={seconds:total(r)+transferSeconds,bufferSeconds:r.timing?.allowance??0,transferSeconds,reference:!!r.hasRail,rail:!!r.hasRail,typical:!!r.timing?.typical,routes:[trimRoute(r,false)]};
    }
  }
  const raw=await attempt(()=>amap.driving(spot,input.origin));
  const drive=number(raw?.duration)===null?null:{...(raw.fetchedAt?{at:raw.fetchedAt}:{}),seconds:raw.duration,bufferSeconds:0,tolls:number(raw.tolls)};
  return {transit:back,drive};
}
