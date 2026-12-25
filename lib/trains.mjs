import {AppError,list,number} from './amap.mjs';
import {typicalRide} from '../public/timing.js';
// Real trains of one day between two stations, from VariFlight Tripmatch (0.25 yuan a call, prepaid). AMap names one or two
// trains per route, about the fastest of the day and at times no longer running (7 of 25 routes, 2026-12-22). So the day's
// list tells the visitor which train to take, and its middle riding time is what a trip time counts (ride).
// VariFlight's terms allow showing query results in this product, not publishing its data: no real answer may be put
// into the repository, the recorded example or a test.
// A script must not use up the prepaid balance in one day. Trip times stop asking a little earlier than the visitor's own
// tap on "怎么去": without an answer they say "最快约".
const DAILY=60,FOR_LISTS=12;
const station=v=>typeof v==='string'&&/^[\p{Script=Han}]{2,12}$/u.test(v.trim())?v.trim().replace(/(?<=.{2})站$/,''):null;
const clock=v=>String(v??'').match(/(?:^|[ T])([01]\d|2[0-3]):[0-5]\d/)?.[0].trim().replace('T','')||'';
const beijingDay=ms=>new Date(ms+8*3600000).toISOString().slice(0,10);

export function parseTrains(answer) {
  return list(answer?.data?.data).flatMap(t=>{
    const depart=clock(t.fromTime),arrive=clock(t.toTime),minutes=number(t.useTime);if(!t.trainNumber||!depart||!arrive||!minutes)return [];
    const seats=list(t.seatLists).filter(s=>number(s.seatPrice)>0),seat=seats.find(s=>s.seatName==='二等座')||seats.find(s=>s.seatName==='硬座')||seats[0];
    return [{name:String(t.trainNumber),from:String(t.fromStation),to:String(t.toStation),depart,arrive,minutes,seat:seat?String(seat.seatName):'',price:seat?number(seat.seatPrice):null}];
  });
}

export class Trains {
  constructor({getKey,fetcher=(...a)=>fetch(...a),now=Date.now,cache=new Map(),store=null}={}) {this.getKey=getKey;this.fetcher=fetcher;this.now=now;this.cache=cache;this.store=store;}
  // input: {from,to,date}; from and to are station names as AMap writes them.
  query(input) {
    const from=station(input?.from),to=station(input?.to),date=String(input?.date??'');
    if(!from||!to||!/^\d{4}-\d{2}-\d{2}$/.test(date))throw new AppError('车次查询条件不完整。');
    const today=beijingDay(this.now());
    // 12306 sells 15 days ahead; further dates have no confirmed trains.
    if(date<today||date>beijingDay(this.now()+14*86400000))throw new AppError('这一天的车次还没有公布。','NO_TRAINS',404);
    return {from,to,date};
  }
  // The estimate and the opened list share one dated timetable, including across Worker instances.
  // Outside the published dates, leave the AMap estimate alone.
  async ride({from,to,name,date}) {
    try {
      const q=this.query({from,to,date});
      return typicalRide(await this.find(q,FOR_LISTS),{...q,name});
    } catch {return null;}
  }
  async find({from,to,date},keep=0) {
    const key=this.getKey();if(!key)throw new AppError('车次查询还没有开通。','NOT_CONFIGURED',503);
    const id=`trains|${from}|${to}|${date}`,hit=this.cache.get(id)??await this.store?.get(id);
    if(hit){this.cache.set(id,hit);return hit;}
    const day='trains-used|'+beijingDay(this.now());
    // Another request in this isolate can reserve a lookup during the KV read.
    const saved=this.cache.get(day)??await this.store?.get(day);
    const used=Math.max(number(saved)??0,number(this.cache.get(day))??0);
    if(used>=DAILY-keep)throw new AppError('今天的车次查询次数用完了。','TRAINS_LIMIT',429);
    this.cache.set(day,used+1);this.store?.put(day,used+1);
    let answer;
    try {
      const r=await this.fetcher('https://ai.variflight.com/api/v1/mcp/data',{method:'POST',signal:AbortSignal.timeout(12000),redirect:'manual',headers:{'Content-Type':'application/json','X-VARIFLIGHT-KEY':key},body:JSON.stringify({endpoint:'trainStanTicket',params:{from,to,date}})});
      if(!r.ok)throw Object.assign(new Error(),{status:r.status});
      answer=await r.json();
    } catch(e) {console.warn('trains',e.status??e.name);throw new AppError('车次暂时查不到。','TRAINS_UNAVAILABLE',502);}
    // A station it does not know answers {error_code:3} with no list: no trains to show, and no reason to ask again.
    if(answer.data?.code!==0)console.warn('trains',answer.code,answer.data?.error_code);
    const trains=parseTrains(answer);
    if(this.cache.size>=300)this.cache.delete([...this.cache.keys()].find(k=>k!==day));
    this.cache.set(id,trains);if(trains.length)this.store?.put(id,trains);
    return trains;
  }
}
