import {AppError,distance,point,transit,mirrorRail} from './amap.mjs';
import {compare} from './trips.mjs';

const FATAL=['NOT_CONFIGURED','PROVIDER_AUTH','PROVIDER_LIMIT'];

// User decision 2026-12-10: compare public transport with driving and use the faster one,
// showing both. Driving is an AMap reference too; tolls are known, fuel is not.
export function withDrive(c,drive,input) {
  const out={...c,drive:drive?.duration?drive:null};
  const buffer=input.bufferMinutes*60,max=input.maxHours*3600;
  const transitSeconds=c.status==='no_route'?null:c.outSeconds;
  const driveSeconds=out.drive?out.drive.duration+buffer:null;
  if(driveSeconds!==null&&(transitSeconds===null||driveSeconds<transitSeconds)){
    out.fastest='drive';out.fastSeconds=driveSeconds;
    // Driving is roughly symmetric, so the same reference applies to the return.
    const time=driveSeconds<=max;
    out.checks={time,budget:null};
    out.status=time?'needs_check':'outside';
  } else {
    out.fastest=transitSeconds===null?null:'transit';out.fastSeconds=transitSeconds;
  }
  return out;
}

// Evaluate one destination: transit both ways (several strategies, morning probe, mirrored return), plus driving.
export async function evaluate(amap,input,dest) {
  const from=point(input.origin),to=point(dest);
  const outbound=await transit(amap,from,to,input.departure);
  const inbound=mirrorRail(outbound,await transit(amap,to,from,input.returnAt,{first:outbound.strategy||'8',only:true}));
  const c={...compare(outbound,inbound,input),destination:{...dest,distanceKm:Math.round(distance(from.location,to.location))}};
  let drive=null;
  try{drive=await amap.driving(from,to);}catch(e){if(FATAL.includes(e.code))throw e;}
  return withDrive(c,drive,input);
}

export function isFatal(e){return e instanceof AppError&&FATAL.includes(e.code);}
