// Compare local wall clocks in seconds, independent of the browser's time zone.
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
export function routeTiming(route,start,buffer,lead=0){
  const legs=route.legs||[],first=legs.findIndex(l=>l.mode==='铁路');
  if(!valid(route.duration))return null;
  const waits=legs.map(()=>0),rides=legs.map(l=>l.duration);
  const day=date(start?.slice(0,10)),origin=clock(start?.slice(11));
  let elapsed=0,kind='clock',bound=day!=null&&origin!=null&&start[10]==='T';
  for(const [i,l] of legs.entries()){
    if(l.mode!=='铁路'){
      if(!valid(l.duration)){kind='estimate';bound=false;}
      else elapsed+=l.duration;
      continue;
    }
    const dep=clock(l.departureTime),arr=clock(l.arrivalTime);
    const depDay=date(l.departureDate),arrDay=date(l.arrivalDate);
    if(!bound||dep==null||l.departureDate&&depDay==null){
      kind='estimate';bound=false;
      if(valid(l.duration))elapsed+=l.duration;
      continue;
    }
    const now=origin+lead+elapsed;
    // Only advance the day after an actual midnight crossing or an explicit date.
    // A missed train cannot be assumed to run tomorrow.
    const depart=(depDay==null?Math.floor(now/DAY)*DAY:depDay-day)+dep;
    if(depart-now<buffer)return null;
    waits[i]=depart-now;
    elapsed+=waits[i];
    if(arr!=null&&(!l.arrivalDate||arrDay!=null)){
      let end=(arrDay==null?Math.floor(depart/DAY)*DAY:arrDay-day)+arr;
      if(arrDay==null&&end<depart)end+=DAY;
      if(end<=depart)return null;
      rides[i]=end-depart;
      if(valid(l.duration)&&Math.abs(l.duration-rides[i])>=60){
        kind='estimate';
        rides[i]=Math.max(l.duration,rides[i]);
      }
    }else kind='estimate';
    if(!valid(rides[i]))bound=false;
    else elapsed+=rides[i];
  }
  if(first<0||!bound)kind='estimate';
  // The provider total can already contain some or all waits. Keep any
  // unexplained excess once, without moving scheduled departures.
  const rawGap=Math.max(0,route.duration-legs.reduce((s,l)=>s+(l.duration||0),0));
  const bufferSeconds=first>=0&&!waits[first]&&clock(legs[first].departureTime)==null?Math.max(0,buffer-rawGap):0;
  const seconds=Math.max(route.duration+bufferSeconds,elapsed);
  const extra=seconds-elapsed;
  return {kind,seconds,waits,rides,extra,bufferSeconds};
}

export function summarizeLeg(leg,hours){
  const {transit:t,drive:d}=leg;
  if(t)t.slow=!!d&&leg.straightKm>40&&t.seconds-t.bufferSeconds>1.8*d.seconds;
  const uncertain=t?.routes?.[0]?.timing?.kind==='estimate';
  const fastest=d&&(!t||uncertain||d.seconds<t.seconds)?'drive':t?'transit':null;
  const fastSeconds=leg[fastest]?.seconds??null;
  Object.assign(leg,{fastest,fastSeconds,fits:fastSeconds!=null&&!(fastest==='transit'&&uncertain)&&Math.round(fastSeconds/60)<=hours*60});
}

// Old snapshots have only the chosen route. Never reconstruct discarded alternatives.
// railSeconds is the retained prefix before changing to a taxi, or the entire
// transit route if it ends at a different station after a bus/walk.
export function refreshRecordedTrip(x,input,hours){
  let changed=false;
  for(const [part,back] of [[x.leg,false],[x.back,true]]){
    const t=part?.transit,r=t?.routes?.[0];
    if(!t||!(t.rail||t.via==='station'||r?.hasRail)||r?.timing)continue;
    t.rail=true;
    changed=true;
    const station=!back&&t.via==='station',lead=back?t.transferSeconds??0:0;
    const last=r?.legs?.findLastIndex(l=>l.mode==='铁路')??-1;
    const truncated=station&&last>=0&&t.railSeconds<r.duration;
    const used=truncated?{...r,legs:r.legs.slice(0,last+1),duration:t.railSeconds}:r;
    const start=back?input?.returnAt:input?.departure;
    const buffer=(input?.bufferMinutes??30)*60;
    const timing=last>=0&&(!station||valid(t.transferSeconds))?routeTiming(used,start,buffer,lead):null;
    if(!timing){part.transit=null;part.railUnavailable=true;continue;}
    r.timing=timing;
    t.reference=true;
    t.seconds=timing.seconds+lead+(station?t.transferSeconds:0);
    t.bufferSeconds=timing.bufferSeconds;
    if(station){
      // Only restore a direct comparison when its source is the same saved route.
      const matches=truncated&&start&&t.directSeconds===r.duration+Math.max(0,buffer-Math.max(0,r.duration-r.legs.reduce((s,l)=>s+(l.duration||0),0)));
      t.directSeconds=matches?routeTiming(r,start,buffer)?.seconds??null:null;
      t.railSeconds=timing.seconds-t.bufferSeconds;
    }
  }
  if(changed&&x.leg)summarizeLeg(x.leg,hours);
  return changed;
}
