// Door-to-door time of a public-transport route, in seconds.
// AMap returns one or two trains per route, not the timetable (measured 2026-12-22: 北京西 → 石家庄 has a fast train every
// few minutes from 07:00, AMap gives only the 18:37 and 20:07 ones at any query time). So the departure of the first
// train says nothing about waiting: people leave home to match their train. The first train costs a fixed station
// allowance, as in AMap's own totals (29–30 minutes in 13 of 13 routes). Only a change to a later train is a real wait.
// A clock without a service date is a conditional estimate, never booking evidence.
const DAY=86400;
const valid=n=>Number.isFinite(n)&&n>=0;
const clock=s=>{
  const m=/^(\d{1,2}):?([0-5]\d)$/.exec(s);
  return m&&+m[1]<24?+m[1]*3600 + +m[2]*60:null;
};
const date=s=>{
  if(/^\d{8}$/.test(s))s=s.slice(0,4)+'-'+s.slice(4,6)+'-'+s.slice(6);
  if(!/^\d{4}-\d\d-\d\d$/.test(s))return null;
  const d=Date.parse(s+'T00:00Z');
  return Number.isFinite(d)&&new Date(d).toISOString().startsWith(s)?d/1000:null;
};
export function routeTiming(route,buffer){
  const legs=route.legs||[],first=legs.findIndex(l=>l.mode==='铁路');
  if(!valid(route.duration))return null;
  const waits=legs.map(()=>0),rides=legs.map(l=>l.duration);
  // now: seconds since midnight of the first train's day; null while no clock is known.
  let elapsed=0,now=null,kind=first<0?'estimate':'clock',slower=0;
  const day=date(legs[first]?.departureDate);
  for(const [i,l] of legs.entries()){
    if(l.mode!=='铁路'){
      if(valid(l.duration)){elapsed+=l.duration;if(now!=null)now+=l.duration;}
      else{kind='estimate';now=null;}
      continue;
    }
    const dep=clock(l.departureTime),arr=clock(l.arrivalTime);
    const depDay=date(l.departureDate),arrDay=date(l.arrivalDate);
    const known=dep!=null&&(!l.departureDate||depDay!=null)&&(i===first||now!=null);
    if(i===first){waits[i]=buffer;now=known?dep:null;}
    else if(known){
      // Only advance the day after an actual midnight crossing or an explicit date.
      // A missed train cannot be assumed to run tomorrow.
      const depart=(depDay==null||day==null?Math.floor(now/DAY)*DAY:depDay-day)+dep;
      if(depart-now<buffer)return null;
      waits[i]=depart-now;now=depart;
    }
    if(!known){
      kind='estimate';now=null;
      if(valid(l.duration))elapsed+=waits[i]+l.duration;
      continue;
    }
    if(arr!=null&&(!l.arrivalDate||arrDay!=null)){
      let end=(arrDay==null||day==null?Math.floor(now/DAY)*DAY:arrDay-day)+arr;
      if((arrDay==null||day==null)&&end<now)end+=DAY;
      if(end<=now)return null;
      rides[i]=end-now;
      if(valid(l.duration)&&Math.abs(l.duration-rides[i])>=60){
        kind='estimate';
        rides[i]=Math.max(l.duration,rides[i]);
      }
      // `typical`: what most of the day's trains take (typicalRide). AMap times about the fastest one.
      if(valid(l.typical)&&l.typical>0&&legs.filter(x=>x.mode==='铁路').length===1){slower=l.typical-l.duration;rides[i]=l.typical;}
    }else kind='estimate';
    elapsed+=waits[i];
    if(valid(rides[i])){elapsed+=rides[i];now+=rides[i];}
    else now=null;
  }
  // AMap's total may hold more than its legs and our waits: keep that excess once.
  const seconds=Math.max(route.duration+slower,elapsed);
  return {kind,seconds,waits,rides,extra:seconds-elapsed,allowance:first<0?0:buffer,...(legs[first]?.typical&&rides[first]===legs[first].typical?{typical:true}:{})};
}

export function summarizeLeg(leg,hours){
  const {transit:t,drive:d}=leg;
  if(t)t.slow=!!d&&leg.straightKm>40&&t.seconds-t.bufferSeconds>1.8*d.seconds;
  const uncertain=t?.routes?.[0]?.timing?.kind==='estimate';
  const fastest=d&&(!t||uncertain||d.seconds<t.seconds)?'drive':t?'transit':null;
  const fastSeconds=leg[fastest]?.seconds??null;
  Object.assign(leg,{fastest,fastSeconds,fits:fastSeconds!=null&&!(fastest==='transit'&&uncertain)&&Math.round(fastSeconds/60)<=hours*60});
}

// Saved results are re-timed when they were computed by an older rule: before 0.8.6 there was no timing, and 0.8.6 counted
// waiting from 08:00 (its timing has a bufferSeconds field). They hold only the chosen route, so discarded alternatives
// are never reconstructed. With a taxi from the arrival stop, only the legs up to the last train count.
export function refreshRecordedTrip(x,input,hours){
  let changed=false;
  for(const [part,back] of [[x.leg,false],[x.back,true]]){
    const t=part?.transit,r=t?.routes?.[0];
    if(!t||!(t.rail||t.via==='station'||r?.hasRail)||r?.timing&&!('bufferSeconds' in r.timing))continue;
    t.rail=true;
    changed=true;
    const station=!back&&t.via==='station',lead=back?t.transferSeconds??0:0;
    const last=r?.legs?.findLastIndex(l=>l.mode==='铁路')??-1;
    const truncated=station&&last>=0&&(r.timing?r.timing.rides.length<r.legs.length:t.railSeconds<r.duration);
    const after=truncated?r.legs.slice(last+1).reduce((n,l)=>n+(l.duration||0),0):0;
    const used=truncated?{...r,legs:r.legs.slice(0,last+1),duration:Math.max(0,r.duration-after)}:r;
    const buffer=(input?.bufferMinutes??30)*60;
    const timing=last>=0&&(!station||valid(t.transferSeconds))?routeTiming(used,buffer):null;
    if(!timing){part.transit=null;part.railUnavailable=true;continue;}
    r.timing=timing;
    t.reference=true;
    t.seconds=timing.seconds+lead+(station?t.transferSeconds:0);
    t.bufferSeconds=timing.allowance;
    if(station){
      // A direct comparison is kept only when its source is this saved route.
      t.directSeconds=truncated?routeTiming(r,buffer)?.seconds??null:null;
      t.railSeconds=timing.seconds-timing.allowance;
    }
  }
  if(changed&&x.leg)summarizeLeg(x.leg,hours);
  return changed;
}
// The day's trains a visitor can still catch: the same two stations as the train AMap named (the taxi and the way to the
// station were timed for those), fast trains only when AMap's train is one, leaving from `earliest` (minutes of the day).
const at=v=>v.slice(0,2)*60+ +v.slice(3,5);
function sameTrains(all,leg){
  const bare=v=>String(v||'').replace(/(?<=.{2})站$/,''),fast=/^[GDC]/.test(leg?.name||'');
  return (all||[]).filter(t=>bare(t.from)===bare(leg?.from)&&bare(t.to)===bare(leg?.to)&&(!fast||/^[GDC]/.test(t.name))).sort((a,b)=>at(a.depart)-at(b.depart));
}
export function catchable(all,leg,earliest,limit=5){
  const same=sameTrains(all,leg),next=same.filter(t=>at(t.depart)>=earliest);
  return {shown:next.slice(0,limit),count:next.length,last:same.at(-1)||null};
}
// The middle riding time of the day, in minutes. Checked 2026-12-22 on 25 station pairs: a train AMap names is timed to the
// minute, but it is about the fastest of the day; the middle one takes 10 minutes more, at most 35 (上海南 → 杭州 66/101).
// The fare follows the same rule: AMap's is that one train's (广州东 → 惠州北 62 yuan, most trains of the day 93).
export function typicalRide(all,leg){
  const same=sameTrains(all,leg),middle=v=>v.sort((a,b)=>a-b)[v.length>>1];if(!same.length)return null;
  const seat=['二等座','硬座'].find(k=>same.some(t=>t.seat===k&&t.price>0)),prices=same.filter(t=>t.seat===seat&&t.price>0).map(t=>t.price);
  return {minutes:middle(same.map(t=>t.minutes)),count:same.length,...(seat?{seat,price:middle(prices)}:{})};
}
