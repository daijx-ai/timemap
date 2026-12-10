import {AppError,localTime,point,unboundSchedule} from './amap.mjs';
export function options(input,{resolved=true, future=true}={}) {
  if(!input || !['route','discover'].includes(input.mode))throw new AppError('请选择查询方式。');
  const depart=localTime(input.departure),back=localTime(input.returnAt);
  if(back<=depart)throw new AppError('返程出发必须晚于去程出发。');
  if(back-depart>14*86400000)throw new AppError('首版支持 14 天以内的往返比较。');
  if(future&&depart<Date.now()-60000)throw new AppError('出发时间已经过去，请调整后重新查询。');
  const fields={};for(const [k,min,max] of [['maxHours',0.5,24],['budget',1,100000],['bufferMinutes',0,240],['radiusKm',50,2500]]) { const n=Number(input[k]);if(!Number.isFinite(n)||n<min||n>max)throw new AppError('时间、预算、缓冲或检索半径超出范围。');fields[k]=n; }
  const originText=String(input.originText??'').trim().slice(0,150),destinationText=String(input.destinationText??'').trim().slice(0,150);
  if(!originText)throw new AppError('请先填写起点。');
  if(input.mode==='route'&&!destinationText)throw new AppError('请填写目的地。');
  const origin=resolved?point(input.origin):input.origin?point(input.origin):null;
  const destination=input.mode==='route'?(resolved?point(input.destination):input.destination?point(input.destination):null):null;
  return {mode:input.mode,departure:input.departure,returnAt:input.returnAt,originText,destinationText,origin,destination,...fields};
}
// Rail without a service date: the ride duration is a usable reference (user decision 2026-12-10),
// but the clock time is not, so arrival, local stay and home time stay unknown.
const datedNotice=r=>(r.legs||[]).some(l=>/明天|次日|次晨|下一班|停运|已收车|已结束/.test(l.serviceNote||''));
function usable(r) {
  if(datedNotice(r))return {seconds:null,reference:false};
  if(r.hasRail&&r.timingVerified!==true)return {seconds:r.duration??null,reference:true};
  if(unboundSchedule(r))return {seconds:null,reference:false};
  return {seconds:Object.hasOwn(r,'planningDuration')?r.planningDuration:r.duration,reference:false};
}
export function compare(outbound,inbound,opt) {
  const buffer=opt.bufferMinutes*60;
  if(!outbound.routes.length||!inbound.routes.length)return {status:'no_route',outbound,inbound,localSeconds:null,totalFare:null,checks:{time:null,budget:null},reference:{out:false,back:false},message:'去程或返程无路线；不能判断可往返。'};
  const pairs=[];
  for(const [oi,out] of outbound.routes.entries())for(const [bi,back] of inbound.routes.entries()){
    const o=usable(out),b=usable(back);
    const outSeconds=o.seconds===null?null:o.seconds+buffer,backSeconds=b.seconds===null?null:b.seconds+buffer;
    const localSeconds=outSeconds===null||o.reference?null:(localTime(opt.returnAt)-localTime(opt.departure))/1000-outSeconds;
    const totalFare=out.fareComplete&&back.fareComplete?out.reportedFare+back.reportedFare:null;
    const limits=[outSeconds===null?null:outSeconds<=opt.maxHours*3600,backSeconds===null?null:backSeconds<=opt.maxHours*3600];
    if(!o.reference)limits.push(localSeconds===null?null:localSeconds>0);
    const time=limits.includes(false)?false:limits.includes(null)?null:true;
    const knownFare=(out.fareComplete?out.reportedFare:0)+(back.fareComplete?back.reportedFare:0);
    const budget=knownFare>opt.budget?false:totalFare===null?null:totalFare<=opt.budget;
    const rank=time===false||budget===false?2:time===true&&budget===true?0:1;
    pairs.push({selectedOutbound:oi,selectedInbound:bi,outSeconds,backSeconds,localSeconds,totalFare,checks:{time,budget},reference:{out:o.reference,back:b.reference},rank});
  }
  pairs.sort((a,b)=>a.rank-b.rank||((a.outSeconds??Infinity)+(a.backSeconds??Infinity))-((b.outSeconds??Infinity)+(b.backSeconds??Infinity))||(a.totalFare??Infinity)-(b.totalFare??Infinity));
  const best=pairs[0],status=best.rank===2?'outside':'needs_check';delete best.rank;
  const timingNote=[outbound.routes[best.selectedOutbound],inbound.routes[best.selectedInbound]].some(unboundSchedule)?'车程为高德参考值，具体车次与几点到达以 12306 为准；当地可用时间待确认。':null;
  return {status,outbound,inbound,...best,timingNote,arrivalAt:best.outSeconds===null||best.reference.out?null:new Date(localTime(opt.departure)+best.outSeconds*1000).toISOString(),homeAt:best.backSeconds===null||best.reference.back?null:new Date(localTime(opt.returnAt)+best.backSeconds*1000).toISOString(),message:status==='outside'?'返回的方案组合均超出已知条件或没有当地停留时间。':'按来源耗时比较；出发前仍需核对班次、候车和换乘。'};
}
export function reassessSnapshot(item) {
  if(!item.result?.comparisons)return item;
  return {...item,result:{...item.result,comparisons:item.result.comparisons.map(c=>({...compare(c.outbound,c.inbound,item.input),destination:c.destination}))}};
}
