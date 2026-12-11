import {AppError,localTime,point} from './amap.mjs';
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
  return {mode:input.mode,...(input.prefer==='rail'?{prefer:'rail'}:{}),departure:input.departure,returnAt:input.returnAt,originText,destinationText,origin,destination,...fields};
}
