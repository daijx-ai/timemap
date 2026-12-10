// Round to whole minutes first so 2h59m40s reads 3小时0分, never 2小时60分 (seen live 2026-12-10).
export const duration=s=>{if(s==null)return '未知';const m=Math.round(s/60);return `${m>=60?Math.floor(m/60)+'小时':''}${m%60}分`;};
// One way of writing a time everywhere (map labels used to say "3.9小时" next to a card saying "约 3小时53分").
export const fmtShort=s=>s==null?'未查到':duration(s);
// Whole displayed minutes decide "within the limit", so a card reading 3小时0分 is never filed under "over 3 hours".
export const fitsWithin=(sec,hours)=>sec!=null&&Math.round(sec/60)<=hours*60;
// Travel time without the station allowance. Sessions saved before 0.8 carry no bufferSeconds and added 30 minutes to
// every route, driving included.
export const netSeconds=part=>part?.seconds==null?null:part.seconds-(part.bufferSeconds??1800);
// "Looks far, is close": at least 150 km in a straight line, covered at 75 km/h or better door to door.
export const contrast=(km,netSec)=>netSec!=null&&km>=150&&km/(Math.max(600,netSec)/3600)>=75;

// Which way of travelling a card shows, judged against the visitor's one-way limit.
// rail: high-speed rail unless it is over the limit while driving fits; drive: the same the other way round;
// any: the fastest. A transit answer flagged slow (a long bus/slow-train chain) is used only when nothing else exists.
// A place that needs a ferry has no usable time at all.
export function pickMode(leg,prefMode='any',hours=3){
  const pref=prefMode==='rail'?'transit':prefMode==='drive'?'drive':null;
  const out={mode:null,seconds:null,fits:false,pref,prefSeconds:pref?leg?.[pref]?.seconds??null:null,prefOver:false,slow:false,ferry:false};
  if(!leg)return out;
  if(leg.suspect==='ferry')return {...out,ferry:true};
  const t=leg.transit?.seconds!=null?leg.transit:null,d=leg.drive?.seconds!=null?leg.drive:null;
  const fit=p=>!!p&&fitsWithin(p.seconds,hours),usableT=t&&!t.slow?t:null;
  const fastest=()=>{const c=[d&&['drive',d],usableT&&['transit',usableT]].filter(Boolean).sort((a,b)=>a[1].seconds-b[1].seconds)[0];return c?c[0]:t?'transit':null;};
  let mode,prefUsable=false;
  if(prefMode==='rail'){prefUsable=!!(usableT&&usableT.rail);mode=prefUsable&&(fit(usableT)||!fit(d))?'transit':fastest();}
  else if(prefMode==='drive'){prefUsable=!!d;mode=d&&(fit(d)||!fit(usableT))?'drive':fastest();}
  else mode=fastest();
  if(!mode)return out;
  const part=mode==='drive'?d:t,seconds=part.seconds;
  return {...out,mode,seconds,fits:fitsWithin(seconds,hours),prefOver:!!pref&&prefUsable&&mode!==pref,slow:mode==='transit'&&!!t.slow};
}
