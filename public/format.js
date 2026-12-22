// Round to whole minutes first so 2h59m40s reads 3小时, never 2小时60分 (seen live 2026-12-10).
// Whole hours read "2小时", not "2小时0分" (live 2026-12-10).
export const duration=s=>{if(s==null)return '未知';const m=Math.round(s/60),h=Math.floor(m/60),r=m%60;return h?`${h}小时${r?r+'分':''}`:`${r}分`;};
// A train timed by AMap alone is about the fastest of the day, and the time says so; with the day's trains it is the usual one.
export const about=part=>(part?.rail&&!part.typical?'最快约 ':'约 ')+duration(part?.seconds);
export const partOf=(leg,pick)=>pick.mode==='drive'?leg.drive:leg.transit;
// One way of writing a time everywhere (map labels used to say "3.9小时" next to a card saying "约 3小时53分").
export const fmtShort=s=>s==null?'未查到':duration(s);
// Whole displayed minutes decide "within the limit", so a card reading 3小时 is never filed under "over 3 hours".
export const fitsWithin=(sec,hours)=>sec!=null&&Math.round(sec/60)<=hours*60;
// Travel time without the station allowance. Sessions saved before 0.8 carry no bufferSeconds and added 30 minutes to
// every route, driving included.
export const netSeconds=part=>part?.seconds==null?null:part.seconds-(part.bufferSeconds??1800);
// "Looks far, is close": at least 150 km in a straight line, covered at 75 km/h or better door to door.
export const contrast=(km,netSec)=>netSec!=null&&km>=150&&km/(Math.max(600,netSec)/3600)>=75;
// The card's tag (and the finish request, contract C9) judged on the way the card shows (live 2026-12-10: 12 of 42 cards,
// among them 4小时33分 trips and 2-hour highway drives). On top of the base rule: at most 4 hours as shown (the 4–5 hour
// ring never reads "其实近"); rail or bus at least 30 minutes faster than this place's own drive; a drive at 85 km/h or more.
// The caller also requires the card to be within the visitor's limit.
export function contrastOf(km,leg,mode,seconds){
  const part=leg?.[mode];if(!part||seconds==null||!fitsWithin(seconds,4))return false;
  const net=netSeconds(part);if(!contrast(km,net))return false;
  if(mode==='drive')return km/(Math.max(600,net)/3600)>=85;
  const d=leg.drive?.seconds;return d==null||d-seconds>=1800;
}
// A transit answer is slow when it takes more than 1.8× the drive without the station allowance. Sessions saved by 0.8
// drafts compared it with the allowance (三苏祠 C5659 was flagged at 1.98×, 1.54× without), so the stored flag is re-judged.
export const isSlow=leg=>{const t=leg?.transit,d=leg?.drive;return !!t?.slow&&(d?.seconds==null||netSeconds(t)>1.8*d.seconds);};

// Which way of travelling a card shows, judged against the visitor's one-way limit.
// rail: high-speed rail unless it is over the limit while driving fits; drive: the same the other way round;
// any: the fastest. A transit answer that is slow (a long bus/slow-train chain) is used only when nothing else exists.
// rough: AMap's route is very slow (a boat or a long mountain road may be involved); the time is shown as a reference.
export function pickMode(leg,prefMode='any',hours=3){
  const pref=prefMode==='rail'?'transit':prefMode==='drive'?'drive':null;
  const out={mode:null,seconds:null,fits:false,pref,prefSeconds:pref?leg?.[pref]?.seconds??null:null,prefOver:false,slow:false,rough:false};
  if(!leg)return out;
  out.rough=leg.suspect==='slow-route'||leg.suspect==='ferry';
  const t=leg.transit?.seconds!=null?leg.transit:null,d=leg.drive?.seconds!=null?leg.drive:null,slow=!!t&&isSlow(leg);
  const uncertain=t?.routes?.[0]?.timing?.kind==='estimate';
  const fit=p=>!!p&&fitsWithin(p.seconds,hours),usableT=t&&!slow&&!uncertain?t:null;
  const fastest=()=>{const c=[d&&['drive',d],usableT&&['transit',usableT]].filter(Boolean).sort((a,b)=>a[1].seconds-b[1].seconds)[0];return c?c[0]:t?'transit':null;};
  let mode,prefUsable=false;
  if(prefMode==='rail'){prefUsable=!!(usableT&&usableT.rail);mode=prefUsable&&(fit(usableT)||!fit(d))?'transit':fastest();}
  else if(prefMode==='drive'){prefUsable=!!d;mode=d&&(fit(d)||!fit(usableT))?'drive':fastest();}
  else mode=fastest();
  if(!mode)return out;
  const part=mode==='drive'?d:t,seconds=part.seconds;
  const estimate=mode==='transit'&&uncertain;
  return {...out,mode,seconds,estimate,fits:!estimate&&fitsWithin(seconds,hours),prefOver:!!pref&&prefUsable&&mode!==pref,slow:mode==='transit'&&slow};
}
const levelTier=p=>({'世界遗产':2,'5A':2,'4A':1}[p.level]??0);
// The summary leads with one place, and the list opens the same one. A "looks far, is close" place wins (most
// notable, then the best distance per minute); otherwise the most notable fitting place, then the best rated, then the nearest (live 成都: 罗汉寺 led over 乐山大佛).
// A place whose route AMap answers very slowly (rough) never leads: its time is only a reference.
// mode: the visitor's choice. With 优先高铁 (优先自驾) the sentence leads with a place reached that way when one fits;
// it led with a place that fell back to driving while two rail places fitted (Gemini review 2026-12-11).
export function selectHero(places,mode='any'){
  const all=places.filter(p=>p.fits&&p.oneWayMinutes!=null&&!p.rough),ratio=p=>(p.straightKm||0)/p.oneWayMinutes;
  const way=mode==='rail'?all.filter(p=>p.mode==='transit'&&p.rail):mode==='drive'?all.filter(p=>p.mode==='drive'):[];
  const fits=way.length?way:all;
  return fits.filter(p=>p.contrast&&p.oneWayMinutes>0).sort((a,b)=>levelTier(b)-levelTier(a)||ratio(b)-ratio(a))[0]
    ||fits.sort((a,b)=>levelTier(b)-levelTier(a)||(b.rating??4)-(a.rating??4)||a.oneWayMinutes-b.oneWayMinutes)[0]||null;
}
