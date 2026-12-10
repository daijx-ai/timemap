import {AppError,distance,number,transit} from './amap.mjs';

export function isFatal(e){return e instanceof AppError&&['NOT_CONFIGURED','PROVIDER_AUTH','PROVIDER_LIMIT'].includes(e.code);}
async function attempt(work){try{return await work();}catch(e){if(isFatal(e))throw e;return null;}}
const bestRoute=(q,rail=false)=>q?.routes.filter(r=>(!rail||r.hasRail)&&number(r.duration)!==null).sort((a,b)=>a.duration-b.duration)[0]??null;
function transport(q,r,buffer) {
  return r?{seconds:r.duration+buffer,via:'direct',reference:!!r.hasRail,rail:!!r.hasRail,strategy:r.strategy||q.strategy||'8',station:null,railSeconds:null,transferSeconds:null,fare:r.reportedFare??null,routes:q.routes.slice(0,3)}:null;
}

export async function evaluateSpot(amap,input,spot,{station=null}={}) {
  const from=input.origin,buffer=input.bufferMinutes*60;
  const direct=await attempt(()=>transit(amap,from,spot,input.departure));
  let chosen=transport(direct,bestRoute(direct),buffer);
  if(station&&(distance(station.location,spot.location)>12||!direct?.routes.some(r=>r.hasRail))){
    const seg1=await attempt(()=>transit(amap,from,station,input.departure)),rail=bestRoute(seg1,true);
    if(rail){
      const seg2=await attempt(()=>amap.driving(station,spot));
      if(number(seg2?.duration)!==null){
        const transferSeconds=seg2.duration+600,seconds=rail.duration+transferSeconds+buffer;
        if(!chosen||seconds<chosen.seconds)chosen={...transport(seg1,rail,buffer),seconds,via:'station',station:{name:station.name,location:station.location},railSeconds:rail.duration,transferSeconds};
      }
    }
  }
  const raw=await attempt(()=>amap.driving(from,spot));
  const drive=number(raw?.duration)===null?null:{seconds:raw.duration+buffer,rawSeconds:raw.duration,tolls:number(raw.tolls),km:number(raw.distance)===null?null:raw.distance/1000};
  const fastest=drive&&(!chosen||drive.seconds<chosen.seconds)?'drive':chosen?'transit':null;
  const fastSeconds=fastest==='drive'?drive.seconds:chosen?.seconds??null;
  return {spot,straightKm:Math.round(distance(from.location,spot.location)),fastest,fastSeconds,fits:fastSeconds!==null&&fastSeconds<=input.maxHours*3600,transit:chosen,drive};
}

export async function returnLeg(amap,input,spot,{strategy='8',via='direct',station=null}={}) {
  const buffer=input.bufferMinutes*60,from=via==='station'?station:spot;
  let back=null;
  if(from){
    // Reuse the sole return query if transit asks for its optional morning probe.
    let query;
    const q=await attempt(()=>transit({routes:(...args)=>query??=amap.routes(...args)},from,input.origin,input.returnAt,{first:strategy,only:true}));
    const r=bestRoute(q);
    if(r){
      const transfer=via==='station'?await attempt(()=>amap.driving(station,spot)):null;
      if(via!=='station'||number(transfer?.duration)!==null)back={seconds:r.duration+(via==='station'?transfer.duration+600:0)+buffer,reference:!!r.hasRail,rail:!!r.hasRail,routes:q.routes.slice(0,3)};
    }
  }
  const raw=await attempt(()=>amap.driving(spot,input.origin));
  const drive=number(raw?.duration)===null?null:{seconds:raw.duration+buffer,tolls:number(raw.tolls)};
  return {transit:back,drive};
}
