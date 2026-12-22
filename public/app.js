import {refreshRecordedTrip,catchable} from './timing.js?v=0.10.0';
import {InteractiveMap} from './map.js?v=0.10.0';
import {duration,fitsWithin,contrastOf,pickMode,isSlow} from './format.js?v=0.10.0';
import {examplesFor} from './examples.js?v=0.10.0';
const $=s=>document.querySelector(s);
// Compact layout, shared with style.css (contract C1): phones, portrait tablets up to 899px and short landscape screens.
const COMPACT_MQ='(max-width:899px), (orientation:landscape) and (max-height:500px)';const isCompact=()=>matchMedia(COMPACT_MQ).matches;
const state={origin:null,pendingDirect:null,busy:false,searchSeq:{origin:0,direct:0},map:{pick:null,points:[],legs:[],spokes:[],ends:null},session:null,selected:null,mapFailed:false,mapDeferred:location.hash==='#xian'};
const mapView=new InteractiveMap({container:$('#map-sdk'),empty:$('#map-empty'),onPick:pickMapLocation,onSelect:i=>selectSpot(i),onReady:()=>{state.mapFailed=false;connectionStatus();},onError:m=>{state.mapFailed=true;$('#connection-notice').hidden=false;$('#map-empty').classList.add('map-prompt');announce(m);connectionStatus();}});

// ---------- helpers ----------
function node(tag,attrs={},...children){const n=document.createElement(tag);for(const [k,v]of Object.entries(attrs)){if(v===null||v===undefined||v===false)continue;if(k==='class')n.className=v;else if(k.startsWith('on'))n.addEventListener(k.slice(2),v);else n.setAttribute(k,v===true?'':v);}for(const c of children.flat()){if(c!==null&&c!==undefined&&c!==false)n.append(c instanceof Node?c:document.createTextNode(String(c)));}return n;}
function icon(name){const svg=document.createElementNS('http://www.w3.org/2000/svg','svg'),use=document.createElementNS('http://www.w3.org/2000/svg','use');svg.setAttribute('class','icon');svg.setAttribute('aria-hidden','true');use.setAttribute('href','/icons.svg#'+name);svg.append(use);return svg;}
const money=v=>v==null?'':`¥${Number(v).toFixed(0)}`;
const dateTime=v=>v?new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date(v)):'';
const tierOf=s=>s==null?0:fitsWithin(s,1)?1:fitsWithin(s,2)?2:fitsWithin(s,3)?3:4;
const reduced=()=>matchMedia('(prefers-reduced-motion: reduce)').matches;
let toastTimer;
// Screen readers hear progress through #sr-status, which stays outside any panel that may be hidden.
function announce(text){const sr=$('#sr-status');if(sr&&text)sr.textContent=text;}
// keep: also shown on portrait phones while the result sheet is open (other notes are hidden there to keep the map free).
function feedback(text,error=false,{keep=false}={}){clearTimeout(toastTimer);$('#feedback').textContent=text;$('#feedback').classList.toggle('error',error);$('#feedback').classList.toggle('keep',keep);announce(text);if(text&&!error)toastTimer=setTimeout(()=>{$('#feedback').textContent='';},6000);}
async function api(path,data){let response;try{response=await fetch(path,data===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});}catch{throw new Error('网络连接失败，请检查网络后重试。');}let body;try{body=await response.json();}catch{throw new Error('服务返回了无法读取的内容，请重试。');}if(!response.ok){const err=new Error(body.error?.message||'请求失败。');err.code=body.error?.code;throw err;}return body;}
// The same recovery is available whether AMap stops while choosing places, looking up a route, or returning.
function exampleButton(){return node('button',{type:'button',class:'example-open',onclick:showExample},'看这次实测');}
function providerLimitFeedback(message){feedback(message,true,{keep:true});$('#feedback').append(' ',exampleButton());}
function mapMode(on){$('#explore').classList.toggle('map-mode',on);requestAnimationFrame(()=>mapView.resize());}
// Only hides the notice: it is shown by onError when the map really fails, not while it is still loading.
function connectionStatus(){
  if(mapView.ready)$('#connection-notice').hidden=true;
  $('#service-status').textContent=mapView.ready?'':state.mapDeferred?'地图尚未加载':state.mapFailed?'地图没有连上':'地图加载中…';
  const dot=$('.status-dot'),label=mapView.ready?'地图已连接':state.mapDeferred?'地图尚未加载':state.mapFailed?'地图没有连上':'地图加载中';
  dot.classList.toggle('connected',mapView.ready);dot.setAttribute('role','img');dot.title=label;dot.setAttribute('aria-label',label);
}
function fitMap(){mapView.render(state.map.points,state.map.legs,state.selected,true,{spokes:state.map.spokes,ends:state.map.ends});}
function drawMap(){mapView.render(state.map.points,state.map.legs,state.selected,false,{spokes:state.map.spokes,ends:state.map.ends});}
// "浙江省嘉兴市南湖区南湖街道烟雨路" -> "嘉兴市南湖区".
function shortPlace(addr){const m=String(addr||'').replace(/^.+?(省|自治区)/,'').match(/^(.+?(市|自治州|地区|盟))?(.+?(区|县|市|旗))?/);const v=((m?.[1]||'')+(m?.[3]||'')).trim();return v||String(addr||'');}
const originPoint=o=>({...o,origin:true,label:o.name,time:''});

// ---------- preferences: labels ----------
const prefs={styles:['classic'],days:'weekend',hours:3,mode:'any'};
const STYLE_LABEL={classic:'经典名胜',town:'古镇水乡',nature:'名山看海',temple:'寺庙石窟',food:'逛吃老街',museum:'博物馆'};
const DAYS_LABEL={day:'当天往返',weekend:'周末两天',short:'3–4 天',long:'5–7 天'};
const DAY_HOURS={day:2,weekend:3,short:4,long:5};
const MODE_LABEL={any:'高铁和自驾都看',rail:'优先高铁',drive:'优先自驾'};
const STYLE_DESC={classic:'5A 地标 · 世界遗产',town:'水乡古镇 · 老街',nature:'名山 · 湖泊海岛',temple:'千年古寺 · 石窟',food:'历史街区 · 地道小吃',museum:'博物馆 · 考古遗址'};
const daysOf=s=>DAYS_LABEL[s.prefs?.days]||'';

// ---------- saved sessions (this browser only) ----------
const STORE='timemap.sessions',KEEP=10;
const daysForHours=h=>h<=2?'day':h>=5?'long':h>=4?'short':'weekend';
// Sessions saved by older versions or interrupted mid-round are tidied on read so they never show "排队中" forever.
function normalizeSession(s){
  const p=s.prefs||{},days=p.days==='three'?'short':DAYS_LABEL[p.days]?p.days:daysForHours(Number(p.hours)||3);
  const styles=(Array.isArray(p.styles)?p.styles:[]).filter(x=>STYLE_LABEL[x]);
  s.prefs={...p,styles:styles.length?styles:['classic'],days,hours:Number(p.hours)||DAY_HOURS[days],mode:MODE_LABEL[p.mode]?p.mode:'any',note:p.note||''};
  s.liked=Array.isArray(s.liked)?s.liked:[];s.rejected=Array.isArray(s.rejected)?s.rejected:[];
  for(const r of s.rounds){if(r.summary==null)r.summary='';if(!Array.isArray(r.directions))r.directions=[];if(!Array.isArray(r.weather))r.weather=[];if(!Array.isArray(r.spots))r.spots=[];
    if(r===s.rounds.at(-1)&&s.input){r.input??={...s.input};r.prefs??={...s.prefs};}
    const prefs=r.prefs||s.prefs;
    // Before per-round snapshots, only the last search's dates were retained.
    const input=r.input;
    let changed=false;
    for(const x of r.spots){
      if(x.status==='pending'||x.status==='active'){x.status='fail';x.error='上次没查完';}
      if(refreshRecordedTrip(x,input,prefs.hours))changed=true;
    }
    if(changed){
      r.summary='';
      const time=x=>{const p=pickMode(x.leg,prefs.mode,prefs.hours);return p.estimate?1e9:p.seconds??Infinity;};
      r.spots.sort((a,b)=>time(a)-time(b));
    }
  }
  return s;
}
function readSessions(normalize=true){try{const v=JSON.parse(localStorage.getItem(STORE)||'[]');if(!Array.isArray(v))return [];const sessions=v.filter(s=>s?.id&&s.rounds?.length&&Array.isArray(s.rounds)&&s.origin?.name);return normalize?sessions.map(normalizeSession):sessions;}catch{return [];}}
let storeWarned=null;
function storeSession(s){
  if(s.readOnly)return;
  const list=[s,...readSessions(false).filter(x=>x.id!==s.id)].slice(0,KEEP);let removed=0;
  for(;;){
    try{localStorage.setItem(STORE,JSON.stringify(list));break;}
    catch(e){
      const full=e?.name==='QuotaExceededError'||e?.name==='NS_ERROR_DOM_QUOTA_REACHED'||e?.code===22;
      // Full storage: drop the oldest saved result and try again, keeping at least this one.
      if(full&&list.length>1){list.pop();removed++;continue;}
      if(storeWarned!==s.id){storeWarned=s.id;feedback(full?'浏览器存储空间满了，这次结果没能保存。':'浏览器不允许保存（可能是隐私模式），这次结果不会保留。',true);}
      refreshSaved();return;
    }
  }
  if(removed&&storeWarned!==s.id){storeWarned=s.id;feedback(`存储空间满了，已删除最早的 ${removed} 条`);}
  refreshSaved();
}
// Deleting cannot be undone, so the first tap only asks; a second tap within 4 seconds deletes.
function confirmDelete(button,id){
  if(button.classList.contains('confirm')){deleteSaved(id);return;}
  button.classList.add('confirm');button.textContent='再点一次删除';
  setTimeout(()=>{if(button.isConnected){button.classList.remove('confirm');button.textContent='删除';}},4000);
}
function deleteSaved(id){try{localStorage.setItem(STORE,JSON.stringify(readSessions(false).filter(x=>x.id!==id)));}catch{}refreshSaved();}
// The header shows how many results are saved, and nothing while there are none.
function refreshSaved(){const list=readSessions(),n=$('#saved-count');n.textContent=list.length;n.hidden=!list.length;renderSaved(list);}

// ---------- step 1: where from ----------
function updateAskOrigin(){
  const o=state.origin;$('#origin-chosen').hidden=!o;$('#origin-pick').hidden=!!o;$('#step-origin').classList.toggle('done',!!o);
  if(o){$('#origin-chosen-name').textContent=o.name;$('#origin-chosen-addr').textContent=o.address&&o.address!==o.name?o.address:'';$('#origin-alert').hidden=true;$('#ask-origin-results').replaceChildren();}
  // Without an origin the button stays clickable (it leads back to step 1), only drawn weaker.
  const send=$('#ask-send');send.disabled=state.busy;send.classList.toggle('need-origin',!o);
  $('#ask-hint').textContent=o?'约 10 秒列出地方，半分钟内查完时间':'先在上面选好出发地';$('#ask-hint').classList.toggle('ready',!!o);
  updateDirectHint();updateSend();
}
// Back to step 1 when something needs an origin first: scrolled into view, the search box focused, a short hint.
function needOrigin(text='先选一个出发地'){
  originAlert(text);
  $('#step-origin').scrollIntoView({behavior:reduced()?'auto':'smooth',block:'start'});
  $('#ask-origin-input').focus({preventScroll:true});
}
function originAlert(text,code){const box=$('#origin-alert');box.hidden=false;box.replaceChildren(icon('circle-alert'),node('span',{},text,code==='PROVIDER_LIMIT'?exampleButton():null));}
async function setOrigin(p){
  $('#origin-alert').hidden=true;const seq=++state.searchSeq.origin;
  try{if(!p.citycode){const r=await api('/api/location',{location:p.location});p={...r.point,name:p.name,address:p.address||r.point.name};}}catch(e){originAlert(e.message,e.code);return;}
  if(seq!==state.searchSeq.origin)return;
  state.origin=p;updateAskOrigin();prefsChanged();state.map={...state.map,points:[originPoint(p)],spokes:[],legs:[],ends:null};state.selected=null;fitMap();
  // A destination picked before the origin is looked up now (B5).
  if(state.pendingDirect){const d=state.pendingDirect;state.pendingDirect=null;$('#direct').open=true;lookDirect(d);}
}
function locateBusy(on){const b=$('#ask-locate');b.disabled=on;b.classList.toggle('loading',on);b.replaceChildren(icon(on?'loader-circle':'locate-fixed'),node('span',{},on?'正在定位，请在浏览器弹窗里点“允许”…':'用当前位置'));}
$('#ask-locate').addEventListener('click',()=>{
  if(!navigator.geolocation){originAlert('这个浏览器不支持定位。直接在上面的输入框搜地点，或点下面的常用城市。');$('#ask-origin-input').focus();return;}
  locateBusy(true);
  navigator.geolocation.getCurrentPosition(async pos=>{try{const r=await api('/api/location',{location:`${pos.coords.longitude.toFixed(6)},${pos.coords.latitude.toFixed(6)}`,gps:true});await setOrigin({...r.point,name:shortPlace(r.point.name),address:'你的当前位置 · '+r.point.name});}catch(e){originAlert(e.message,e.code);}finally{locateBusy(false);}},
    e=>{locateBusy(false);originAlert(e.code===1?'没有拿到位置权限。直接在上面的输入框搜地点，或点下面的常用城市就行。':'暂时定不到位置。直接在上面的输入框搜地点，或点下面的常用城市就行。');$('#ask-origin-input').focus();},{timeout:12000,maximumAge:300000,enableHighAccuracy:false});
});
// onShow runs whenever the result list changes (the destination box uses it to stay in view).
function searchBox(input,out,onPick,seqKey,onShow=()=>{}){
  let timer;
  const run=async()=>{const q=input.value.trim();if(q.length<2){out.replaceChildren();return;}const seq=++state.searchSeq[seqKey];out.replaceChildren(node('p',{class:'origin-searching'},icon('loader-circle'),'正在搜索…'));onShow();
    try{const r=await api('/api/places?q='+encodeURIComponent(q));if(seq!==state.searchSeq[seqKey])return;out.replaceChildren(...(r.points.length?r.points.slice(0,6).map(p=>node('button',{type:'button',role:'option',onclick:()=>{out.replaceChildren();onPick(p);}},icon('map-pin'),node('span',{},p.name,node('small',{},p.address)))):[node('p',{class:'origin-searching'},'没找到，换个说法试试，比如加上城市名。')]));onShow();}
    catch(e){if(seq===state.searchSeq[seqKey]){out.replaceChildren(node('p',{class:'origin-searching error'},e.message,e.code==='PROVIDER_LIMIT'?exampleButton():null));onShow();}}};
  const later=()=>{clearTimeout(timer);const seq=++state.searchSeq[seqKey];timer=setTimeout(()=>{if(seq===state.searchSeq[seqKey])return run();},350);};
  // Pinyin input fires input events for every keystroke of an unfinished word; search once the word is chosen.
  input.addEventListener('input',e=>{if(e.isComposing)return;later();});
  input.addEventListener('compositionend',later);
  input.addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.isComposing){e.preventDefault();clearTimeout(timer);run();}});
}
searchBox($('#ask-origin-input'),$('#ask-origin-results'),p=>setOrigin(p),'origin');
for(const b of document.querySelectorAll('[data-city]'))b.addEventListener('click',async()=>{b.classList.add('loading');try{const r=await api('/api/location',{location:b.dataset.loc});await setOrigin({...r.point,name:b.dataset.city+'市中心',address:r.point.name});}catch(e){originAlert(e.message,e.code);}finally{b.classList.remove('loading');}});
$('#origin-change').addEventListener('click',()=>{state.origin=null;prefsChanged();state.map.points=[];state.map.spokes=[];state.map.legs=[];drawMap();updateAskOrigin();$('#ask-origin-input').value='';$('#ask-origin-input').focus();});
function endPicking(){$('#explore').classList.remove('picking');$('#pick-banner').hidden=true;state.map.pick=null;mapView.setPick(null);}
$('#ask-mappick').addEventListener('click',()=>{if(!mapView.ready){if(state.mapDeferred)startMap();originAlert('地图还在加载，请稍等几秒再试。');return;}$('#explore').classList.add('picking');$('#pick-banner').hidden=false;state.map.pick='origin';mapView.setPick('origin');requestAnimationFrame(()=>mapView.resize());});
$('#pick-cancel').addEventListener('click',endPicking);
async function pickMapLocation(which,location){
  if(state.busy||state.map.pick!==which)return;endPicking();
  try{const r=await api('/api/location',{location});await setOrigin({...r.point,name:shortPlace(r.point.name),address:'地图上选的点 · '+r.point.name});}catch(e){originAlert(e.message,e.code);}
}

// ---------- step 2: preferences ----------
// Whole place names only: drop the last name until the line fits instead of cutting one in half ("苏州博…").
function updateExamples(){
  for(const card of document.querySelectorAll('.style-card')){
    const span=card.querySelector('[data-examples]'),names=examplesFor(card.dataset.style,state.origin,prefs.hours,prefs.mode),items=names.length?names:STYLE_DESC[card.dataset.style].split(' · ');
    let k=items.length;span.textContent=items.join(' · ');
    while(k>1&&span.scrollWidth>span.clientWidth){k--;span.textContent=items.slice(0,k).join(' · ');}
  }
}
let gridWidth=0;
if('ResizeObserver' in window)new ResizeObserver(([e])=>{const w=Math.round(e.contentRect.width);if(w!==gridWidth){gridWidth=w;updateExamples();}}).observe($('.style-grid'));
function updatePreview(){
  const el=$('#prefs-preview');if(!state.origin){el.hidden=true;return;}
  el.hidden=false;const warn=prefs.days==='day'&&prefs.hours>=4?' · 当天来回路上较久，建议至少住一晚':'';
  el.textContent=`从${state.origin.name}出发 · ${DAYS_LABEL[prefs.days]} · 单程 ${prefs.hours} 小时内 · ${MODE_LABEL[prefs.mode]} · ${prefs.styles.map(x=>STYLE_LABEL[x]).join('、')}${warn}`;
}
function prefsChanged(){updateExamples();updatePreview();updateSend();}
function syncStyleCards(){document.querySelectorAll('.style-card').forEach(x=>x.setAttribute('aria-pressed',String(prefs.styles.includes(x.dataset.style))));}
// The page opens with 经典名胜 chosen; the first click on another style replaces it instead of adding to it.
let stylesTouched=false;
for(const b of document.querySelectorAll('.style-card'))b.addEventListener('click',()=>{
  const v=b.dataset.style,i=prefs.styles.indexOf(v);
  if(!stylesTouched&&v!=='classic'&&prefs.styles.length===1&&prefs.styles[0]==='classic')prefs.styles=[v];
  else if(i>=0){if(prefs.styles.length>1)prefs.styles.splice(i,1);}else{prefs.styles.push(v);if(prefs.styles.length>2)prefs.styles.shift();}
  stylesTouched=true;syncStyleCards();prefsChanged();
});
function pressSeg(name,value){document.querySelectorAll(`[data-group="${name}"] button`).forEach(x=>x.setAttribute('aria-pressed',String(x.dataset.v===String(value))));}
// "单程最多" follows "玩几天" (2/3/4/5 hours) until the visitor picks a limit; a reopened saved result links them again.
let hoursTouched=false;
function hoursAuto(on){hoursTouched=!on;$('#hours-auto').hidden=!on;}
for(const group of document.querySelectorAll('.seg'))for(const b of group.querySelectorAll('button'))b.addEventListener('click',()=>{
  const g=group.dataset.group;prefs[g]=g==='hours'?Number(b.dataset.v):b.dataset.v;pressSeg(g,b.dataset.v);
  if(g==='hours')hoursAuto(false);
  if(g==='days'&&!hoursTouched){prefs.hours=DAY_HOURS[b.dataset.v];pressSeg('hours',prefs.hours);}
  prefsChanged();
});
// Puts a session's conditions back into the form, so what the left panel shows is what the next search uses.
function showPrefs(p){
  Object.assign(prefs,{styles:[...(p.styles?.length?p.styles:['classic'])],days:DAYS_LABEL[p.days]?p.days:'weekend',hours:p.hours||DAY_HOURS[p.days]||3,mode:MODE_LABEL[p.mode]?p.mode:'any'});
  syncStyleCards();pressSeg('days',prefs.days);pressSeg('hours',prefs.hours);pressSeg('mode',prefs.mode);prefsChanged();
}
const currentPrefs=()=>({...prefs,styles:[...prefs.styles],note:$('#ask-input').value.trim()});
$('#ask-input').addEventListener('input',updateSend);
// After a search the main button says what it will do: the same origin and conditions bring another batch of the same
// search, the same action as the results' main chip and so the same name ("再推一批"); any change starts a new search
// ("按新条件找").
function sameAsSession(){
  const s=state.session;if(!s||s.readOnly||s.direct||!s.rounds.length||!state.origin)return false;
  const a=currentPrefs(),b=s.prefs||{},set=v=>[...(v||[])].sort().join();
  return state.origin.location===s.origin?.location&&state.origin.name===s.origin?.name&&set(a.styles)===set(b.styles)&&a.days===b.days&&Number(a.hours)===Number(b.hours)&&a.mode===b.mode&&(a.note||'')===(b.note||'');
}
const sendLabel=()=>state.session&&!state.session.direct&&state.session.rounds.length?(sameAsSession()?'再推一批':'按新条件找'):'找找能去哪';
function updateSend(){if(state.busy)return;const b=$('#ask-send'),t=sendLabel();if(b.textContent!==t)b.replaceChildren(node('span',{},t),icon('arrow-right'));}
$('#ask-form').addEventListener('submit',e=>{e.preventDefault();if(state.busy)return;if(!state.origin){needOrigin();return;}if(sameAsSession())go('',null);else startSession();});

// ---------- progress ----------
// Step labels fit one line of the map card on a 320-wide phone; the headline says the step in full.
const STEPS=['AI 挑地方','高德查单程','天气和总结'],HEADS=['AI 挑地方…','高德查单程…','查天气、写总结…'];
const progress={timer:null,start:0,step:0,headline:'',final:null,note:''};
function progressNode(compact){
  const p=progress,secs=Math.round((Date.now()-p.start)/1000);
  return node('div',{class:'ask-progress'+(compact?' compact':'')},
    node('div',{class:'ap-head'},node('span',{class:'ap-spin','aria-hidden':'true'}),node('strong',{},p.headline||HEADS[Math.min(p.step,2)]),node('span',{class:'ap-time'},`${secs} 秒`)),
    node('ol',{class:'ap-steps'},STEPS.map((label,i)=>node('li',{class:i<p.step?'done':i===p.step?'active':'todo'},node('i',{'aria-hidden':'true'},i<p.step?'✓':String(i+1)),label))));
}
function renderProgress(){
  const p=progress;if(!p.start)return;
  if(state.busy)busyButton();
  if(p.final){$('#ask-log').replaceChildren(node('p',{class:p.final.kind},p.final.text));$('#map-progress').hidden=true;return;}
  $('#ask-log').replaceChildren(progressNode(false));$('#map-progress').hidden=false;$('#map-progress').replaceChildren(progressNode(true));
  const box=$('#results .round-progress');if(box)box.replaceChildren(progressNode(false),node('p',{},p.note));
}
// With the planner up as a bottom sheet the card takes the top of the map strip left above it: frame the map again so
// 出发 sits below the card (map.js padding).
function startProgress(){clearInterval(progress.timer);Object.assign(progress,{start:Date.now(),step:0,headline:'',final:null,note:''});progress.timer=setInterval(renderProgress,1000);renderProgress();
  if(isCompact()&&!$('#explore').classList.contains('map-mode'))fitMap();}
function endProgress(text,kind){clearInterval(progress.timer);progress.final={text,kind};renderProgress();announce(text);}
function busyButton(){const text=progress.step===0?'AI 正在挑地方…':progress.step===1?'正在查路线…':'正在写总结…',b=$('#ask-send');if(b.textContent!==text)b.replaceChildren(node('span',{},text),icon('loader-circle'));}
function setBusy(on){
  if(on){leaveExample();if(state.mapDeferred)startMap();}
  state.busy=on;$('#ask-form').classList.toggle('busy',on);$('#ask-send').disabled=on;
  if(on)busyButton();else updateSend();
  document.querySelectorAll('#next-round button,#next-round input,#results [data-act="retry"]').forEach(b=>b.disabled=on);
}

// ---------- rounds ----------
const FATAL=['NOT_CONFIGURED','PROVIDER_AUTH','PROVIDER_LIMIT','RATE_LIMITED','AI_UNAVAILABLE','AI_NOT_CONFIGURED'];
// Errors that make the whole round meaningless; anything else (rate limits) keeps the places already checked.
const wholeRound=e=>['NOT_CONFIGURED','PROVIDER_AUTH'].includes(e?.code)||/^AI_/.test(e?.code||'');
const lastRound=s=>s?.rounds[s.rounds.length-1];
const pick=(s,x)=>pickMode(x.leg,s.prefs.mode,s.prefs.hours);
const minutesOf=sec=>sec==null?null:Math.round(sec/60);
// Fitting places first, then by the time the card shows. The selected card keeps its selection across the re-sort.
function sortRound(s,r){
  const sel=state.selected!=null?r.spots[state.selected]?.spot.name:null,key=new Map(r.spots.map(x=>{const p=pick(s,x);return [x,[p.estimate?2:p.fits?0:1,p.seconds??1e9]];}));
  r.spots.sort((a,b)=>key.get(a)[0]-key.get(b)[0]||key.get(a)[1]-key.get(b)[1]);
  if(sel!=null){const i=r.spots.findIndex(x=>x.spot.name===sel);state.selected=i<0?null:i;}
}
// The planner remembers places by name and position (contract C8), so it can skip near-duplicates of rejected ones.
function placeRef(s,x){return {name:x.spot.name,amapName:x.spot.amapName||x.spot.name,location:x.spot.location,straightKm:x.straightKm,minutes:minutesOf(pick(s,x).seconds)};}
function refsOf(s,names){const all=s.rounds.flatMap(r=>r.spots);return names.map(n=>{const x=all.findLast(v=>v.spot.name===n);return x?placeRef(s,x):{name:n,amapName:n,location:'',straightKm:null,minutes:null};});}
// The AI proposes, AMap checks: both stay in the sentence (filled = places AMap added to make up the round).
function checkedText(c,n){
  if(!c||c.proposed==null)return `已挑出 ${n} 个地方，正在算单程…`;
  const filled=c.filled||0;return `AI 提了 ${c.proposed} 个，高德核对后留下 ${Math.max(0,(c.kept??n)-filled)} 个${filled?`（另补 ${filled} 个）`:''}，正在算单程…`;
}
async function startSession(){
  const prev=state.session;
  state.session={id:crypto.randomUUID(),savedAt:new Date().toISOString(),origin:state.origin,prefs:currentPrefs(),rounds:[],liked:[],rejected:[]};
  await runRound({});
  // A first round that failed outright leaves the previous results on screen and reachable.
  if(!state.session.rounds.length&&prev?.rounds.length){state.session=prev;$('#open-results').hidden=false;}
}
async function runRound({direction='',label=''}){
  const s=state.session;if(!s||state.busy)return;
  progress.step=0;setBusy(true);startProgress();announce('开始找地方：AI 先挑，再用高德逐个查单程时间。');
  const last=lastRound(s),number=s.rounds.length+1;
  // On a phone the next round would otherwise wait out of sight: show the progress where the cards were. On a wide
  // screen the last cards stay readable but faded until the new ones arrive (renderSession clears it).
  if($('#results').children.length)$('#result-meta').textContent=`第 ${number} 轮 · 准备中`;
  if(last&&isCompact()){
    $('#result-section').scrollTop=0;$('#results').scrollTop=0;
    progress.note=`正在按「${label||direction||'当前条件'}」挑下一批…`;
    $('#results').replaceChildren(node('div',{class:'round-progress'},progressNode(false),node('p',{},progress.note)));
  }else $('#results').classList.add('stale');
  let round=null;
  try{
    const all=s.rounds.flatMap(r=>r.spots);
    const plan=await api('/api/ask/plan',{origin:s.origin,prefs:s.prefs,round:{number,liked:refsOf(s,s.liked),rejected:refsOf(s,s.rejected),shown:all.map(x=>placeRef(s,x)),
      lastRound:last?last.spots.map(x=>{const p=pick(s,x);return {name:x.spot.name,straightKm:x.straightKm,minutes:minutesOf(p.seconds),fits:p.fits};}):[],direction,profile:last?.profile||''}});
    s.input=plan.input;
    round={number,direction,label,input:{...s.input},prefs:{...s.prefs},profile:plan.profile??plan.round?.profile??'',checked:plan.checked||null,queriedAt:new Date().toISOString(),spots:plan.spots.map(x=>({...x,status:'pending',leg:null})),summary:null,directions:[],weather:[]};
    s.rounds.push(round);state.selected=null;progress.step=1;progress.headline=checkedText(round.checked,round.spots.length);busyButton();
    // The first cards of a new round are shown (on compact screens renderSession switches to map mode first).
    renderSession(true,{reveal:true});fitMap();renderProgress();announce(progress.headline);
    // Two places at a time: each /api/leg is its own Worker request, so this halves the wait without exceeding
    // per-request limits. A rate limit stops both workers; the places not reached are marked, not left spinning.
    let next=0,stop=null,done=0;
    const worker=async()=>{while(!stop&&next<round.spots.length){const i=next++,item=round.spots[i];item.status='active';renderCard(i);liveMap();
      try{item.leg=(await api('/api/leg',{input:s.input,spot:item.spot,station:item.station??null,stationHint:item.stationHint||''})).leg;item.status='done';}
      catch(e){
        if(FATAL.includes(e.code)){stop=stop||e;item.status='pending';}
        else{item.status='fail';item.error=e.message;}
      }
      if(item.status==='pending')break;
      renderCard(i);liveMap(true);done++;
      const p=pick(s,item);announce(`查好 ${done}/${round.spots.length}：${item.spot.name}${item.leg?(p.seconds!=null?`，单程约 ${duration(p.seconds)}${p.rough?'（仅供参考）':''}`:''):'，没查到'}`);
    }};
    await Promise.all([worker(),worker()]);
    if(stop&&wholeRound(stop))throw stop;
    let skipped=0;
    if(stop)for(const x of round.spots)if(x.status==='pending'||x.status==='active'){x.status='fail';x.error=stop.code==='PROVIDER_LIMIT'?stop.message:'查询太频繁，这个没来得及查';skipped++;}
    sortRound(s,round);progress.step=2;progress.headline='';busyButton();renderSession();if(state.selected==null)fitMap();renderProgress();
    // Contract C9: only places with a usable time that the visitor did not turn down.
    const places=round.spots.filter(x=>x.leg&&x.status!=='rejected').map(x=>({x,p:pick(s,x)})).filter(({p})=>p.seconds!=null&&!p.estimate).map(({x,p})=>({
      name:x.spot.name,amapName:x.spot.amapName||x.spot.name,city:x.spot.city,adcode:x.spot.adcode,location:x.spot.location,straightKm:x.straightKm,
      oneWayMinutes:minutesOf(p.seconds),oneWayText:duration(p.seconds),mode:p.mode,rail:p.mode==='transit'&&!!x.leg.transit?.rail,rough:p.rough,fits:p.fits,contrast:p.fits&&contrastOf(x.straightKm,x.leg,p.mode,p.seconds),
      style:x.style||'',level:x.spot.level||null,rating:x.spot.rating??null}));
    // Nothing to sum up: say so here instead of sending an empty request the server must refuse.
    if(stop?.code==='PROVIDER_LIMIT')round.summary=places.length?`已查到 ${places.length} 个，其中 ${places.filter(p=>p.fits).length} 个在 ${s.prefs.hours} 小时内。其余没查成：${stop.message}`:stop.message;
    else if(!places.length&&round.spots.some(x=>pick(s,x).estimate))round.summary='时刻或接驳信息不全，无法判断是否在单程上限内。';
    else if(!places.length)round.summary=skipped?'这批都没来得及查，过一分钟点卡片上的“重新查”':'这批都没查到可用的单程时间，换个方向或放宽条件再试试';
    else try{
      const asked={hours:s.prefs.hours,mode:s.prefs.mode,rejected:[...s.rejected]};
      const fin=await api('/api/ask/finish',{input:s.input,prefs:s.prefs,round:{liked:refsOf(s,s.liked),rejected:refsOf(s,s.rejected)},places});
      // A place turned down while the summary was being written must not lead it; a limit loosened meanwhile keeps the
      // sentence written for it.
      const late=s.rejected.filter(n=>!asked.rejected.includes(n)),changed=s.prefs.hours!==asked.hours||s.prefs.mode!==asked.mode;
      const summary=late.some(n=>String(fin.summary||'').includes(n))?'':fin.summary||'';
      Object.assign(round,{weather:Array.isArray(fin.weather)?fin.weather:[]});
      if(!changed)Object.assign(round,{summary,directions:Array.isArray(fin.directions)?fin.directions:[]});
      else if(round.summary===null)round.summary='';
    }catch{if(round.summary===null)round.summary='';}
    progress.step=3;renderSession();storeSession(s);
    const secs=Math.round((Date.now()-progress.start)/1000);
    if(stop?.code==='PROVIDER_LIMIT'){endProgress(stop.message,'warning');providerLimitFeedback(stop.message);}
    else if(skipped)endProgress(`有 ${skipped} 个地方没来得及查（服务太忙），过一分钟点卡片上的“重新查”`,'warning');
    else{const failed=round.spots.filter(x=>x.status==='fail').length;
      if(failed)endProgress(`查到 ${round.spots.length-failed} 个，还有 ${failed} 个没查到，可以点卡片上的“重新查”`,'warning');
      else endProgress(`查完了，用时 ${secs} 秒`,'done');}
  }catch(e){
    if(round&&!round.spots.some(x=>x.leg))s.rounds.pop();
    else if(round){for(const x of round.spots)if(x.status==='pending'||x.status==='active'){x.status='fail';x.error='这次没查完，可以点“重新查”';}if(round.summary===null)round.summary='';storeSession(s);}
    endProgress(e.message,'error');feedback(e.message,true);if(s.rounds.length)renderSession();else hideResults();
    // AMap's monthly quota used up (there is no round cap of our own): the recorded result is one click away.
    if(e.code==='PROVIDER_LIMIT')providerLimitFeedback(e.message);
  }
  finally{clearInterval(progress.timer);setBusy(false);updateAskOrigin();}
}

// ---------- results ----------
const trainsOf=t=>Array.isArray(t?.trains)&&t.trains.length?t.trains:null;
// G, C and D trains are high-speed; anything else (K, T, Z…) is an ordinary train.
const railWord=t=>{const n=trainsOf(t)??t?.routes?.[0]?.legs?.filter(l=>l.mode==='铁路').map(l=>l.name);return n?.length?(n.every(v=>/^[GCD]/i.test(v))?'高铁':'火车'):'高铁/火车';};
// AMap's own route may end with a long taxi (G7800 then 44 minutes from 宜兴站, Gemini review 2026-12-11): it reads
// "高铁+打车" like the station routes, and its fare includes that taxi.
const withTaxi=t=>!!t?.routes?.[0]?.legs?.some(l=>l.mode==='出租车');
const TRANSIT_TEXT=t=>!t?'公共交通':t.via==='station'||t.rail&&withTaxi(t)?(railWord(t)==='火车'?'火车+打车':'高铁+打车'):t.rail?railWord(t):'公共交通';
// A slow answer keeps its real name: G, C and D trains are never called "慢车" (live 2026-12-10: G3078 to 惠州北 was).
function transitName(l,prefMode){const t=l.transit;if(isSlow(l))return t.rail?TRANSIT_TEXT(t):'公交换乘';if(prefMode==='rail'&&t.rail===false)return '公共交通（没查到高铁）';return TRANSIT_TEXT(t);}
const modeName=(l,p,prefMode)=>p.mode==='drive'?'自驾':transitName(l,prefMode);
function markActive(){
  document.querySelectorAll('#results .spot-card').forEach(el=>{const on=el.id==='spot-'+state.selected;el.classList.toggle('active',on);el.querySelector('.spot-pick')?.setAttribute('aria-pressed',String(on));});
  const all=$('#see-all');if(all)all.hidden=state.selected==null;
}
function liveMap(animate=false){
  const s=state.session,r=lastRound(s);if(!r)return;
  state.selected=null;state.map.legs=[];state.map.ends=null;markActive();
  const shown=r.spots.map((x,i)=>({x,i,p:pick(s,x)})).filter(({x})=>x.status!=='rejected');
  state.map.points=[originPoint(s.origin),...shown.map(({x,i,p})=>{const time=x.leg?(p.seconds==null?'没查到':duration(p.seconds)):x.status==='fail'?'没查到':'查询中…';
    return {name:x.spot.name,label:x.spot.name,time,mapLabel:`${x.spot.name} ${time}`,location:x.spot.location,comparisonIndex:i,tier:x.leg?tierOf(p.seconds):0,pending:!x.leg,dim:!!x.leg&&!p.fits};})];
  state.map.spokes=shown.filter(({x,p})=>x.leg&&p.seconds!=null).map(({x,i,p})=>({from:s.origin.location,to:x.spot.location,tier:tierOf(p.seconds),reference:p.mode==='transit'&&!!x.leg.transit?.reference,drive:p.mode==='drive',index:i,animate:animate&&!x.drawn}));
  r.spots.forEach(x=>{if(x.leg)x.drawn=true;});
  drawMap();
}
function metaText(s,r){
  const days=daysOf(s);
  if(s.readOnly&&!r.prefs)return `第 ${r.number} 轮 · 旧记录未保存本轮条件，按最后一轮条件展示`;
  if(s.direct)return ['直接查',days&&`${days}出发`,`单程 ${s.prefs.hours} 小时内`].filter(Boolean).join(' · ');
  return [s.prefs.styles.map(x=>STYLE_LABEL[x]).join('、'),days,`单程 ${s.prefs.hours} 小时内`,`第 ${r.number} 轮`].filter(Boolean).join(' · ');
}
const unsettled=r=>r.spots.some(x=>x.status==='pending'||x.status==='active');
// Whether the results panel is on screen: on compact layouts it shows only in map mode.
const resultsShown=()=>!$('#result-section').hidden&&(!isCompact()||$('#explore').classList.contains('map-mode'));
// reveal: the visitor asked to see results (a new round's first cards, a direct lookup, reopening a saved result,
// 返回上次结果). Any other redraw leaves a panel the visitor closed closed and keeps 返回上次结果 reachable (a round that
// finished after the visitor tapped × or 改条件 used to pop back on a desktop and become unreachable on a phone).
function renderSession(fit=false,{reveal=false}={}){
  const s=state.session,r=lastRound(s);if(!r)return;
  // Rebuilding the list must not fold up a "怎么去" the visitor is reading (cards are keyed by place name).
  const openKeys=new Set([...document.querySelectorAll('#results details.how[open]')].map(d=>d.closest('.spot-card')?.dataset.key)),overOpen=!!$('#results details.over-group[open]');
  const show=reveal||resultsShown();
  if(show){$('#result-section').hidden=false;$('#open-results').hidden=true;if(isCompact())mapMode(true);}
  else $('#open-results').hidden=false;
  $('#explore').classList.add('explore-has-results');$('#results').classList.remove('stale');
  if(fit){$('#result-section').scrollTop=0;$('#results').scrollTop=0;}
  // Place names wrap as a whole when they can ("从广州市中心 / 出发", not "从广州市中 / 心出发").
  const keep=t=>node('span',{class:'keep'},t);
  $('#results-title').replaceChildren(...(s.direct?['从',keep(s.origin.name),'到',keep(r.spots[0]?.spot.name||'目的地')]:['从',keep(s.origin.name),'出发']));
  $('#result-meta').textContent=metaText(s,r);
  const head=[];
  // Only the day: times are door to door for whichever train is taken, not for one leaving hour.
  const when=(r.input?.departure||s.input?.departure)?.slice(0,10);
  const note=isRecording(s)?'2026-12-22 历史记录，路线和天气未更新':state.savedRound===r?'历史记录，未更新路线和天气':'';
  const info=[note,when?when+' 出发':'出发日期未记录'];
  head.push(node('p',{class:'example-source'},info.filter(Boolean).join(' · ')));
  if(!s.direct){
    if(r.profile)head.push(node('p',{class:'profile-bar'},icon('sparkles'),r.profile));
    const timed=r.spots.some(x=>x.status!=='rejected'&&x.leg&&pick(s,x).seconds!=null);
    head.push(node('p',{class:'summary-line'},r.summary===null?(unsettled(r)?'正在逐个核对单程时间…':'时间都查好了，正在写总结、查天气…'):r.summary||(timed?`共 ${r.spots.length} 个地方，按单程时间排好了。`:'这批都没查到可用的单程时间，换个方向或放宽条件再试试。')));
    const relaxers=noFitActions(s,r);if(relaxers)head.push(relaxers);
    // The whole check stays on the result ("AI 提了 7 个，高德核对后留下 4 个，筛掉 3 个"), not only in the progress line
    // that the finished round replaces (Gemini review 2026-12-11); the reasons open below.
    if(r.checked?.proposed){const c=r.checked,filled=c.filled||0,kept=Math.max(0,(c.kept??r.spots.length)-filled),n=c.dropped?.length||0;
      const line=`AI 提了 ${c.proposed} 个，高德核对后留下 ${kept} 个${filled?`，另按风格补 ${filled} 个`:''}${n?`，筛掉 ${n} 个`:''}`;
      head.push(n?node('details',{class:'check-log'},node('summary',{},line),node('ul',{},c.dropped.map(d=>node('li',{},`${d.name}：${d.reason}`)))):node('p',{class:'check-log'},line));}
  }
  $('#results').replaceChildren(...head,...groupedCards(s,r));
  let restored=0;
  if(overOpen||isRecording(s)&&reveal){const g=$('#results details.over-group');if(g)g.open=true;}
  for(const card of document.querySelectorAll('#results .spot-card'))if(openKeys.has(card.dataset.key)){const d=card.querySelector('details.how');if(d){d.dataset.restored='1';d.open=true;d.closest('details.over-group')?.setAttribute('open','');fillReturn(Number(card.id.slice(5)),d);restored++;}}
  renderNextRound();
  if(restored&&state.selected!=null){showSelected(state.selected);markActive();drawMap();}else liveMap(true);
  if(fit)fitMap();
}
// When nothing fits, offer a looser condition that brings at least one place back within the limit; grouping is redone
// here, no new request. A button that would change nothing is not offered: "都看看" alone never does, because a preferred
// mode already gives way to any way that fits (pickMode), so it shows only if that rule ever changes.
function noFitActions(s,r){
  const live=r.spots.filter(x=>x.status!=='rejected'&&x.leg);
  // Not before the summary is back: it would overwrite the sentence written for the looser limit.
  if(s.readOnly||r.summary===null||unsettled(r)||!live.length||live.some(x=>pick(s,x).fits))return null;
  const helps=(mode,hours)=>live.some(x=>pickMode(x.leg,mode,hours).fits);
  const hours=[3,4,5].find(h=>h>s.prefs.hours&&helps(s.prefs.mode,h));
  const buttons=[s.prefs.mode!=='any'&&helps('any',s.prefs.hours)?node('button',{type:'button',onclick:()=>relax(s,{mode:'any'},'改成“都看看”')},'改成都看看'):null,
    hours?node('button',{type:'button',onclick:()=>relax(s,{hours},`单程放宽到 ${hours} 小时`)},`单程放宽到 ${hours} 小时`):null].filter(Boolean);
  return buttons.length?node('div',{class:'no-fit-actions'},...buttons):null;
}
function applyPrefs(s,change){
  Object.assign(s.prefs,change);if(s.input&&change.hours)s.input.maxHours=s.prefs.hours;
  if(change.hours)hoursAuto(false);
  if(change.styles)stylesTouched=true;
  showPrefs(s.prefs);
}
function relax(s,change,what){
  applyPrefs(s,change);
  const r=lastRound(s);r.prefs={...s.prefs};r.input={...s.input};sortRound(s,r);
  const n=r.spots.filter(x=>x.status!=='rejected'&&pick(s,x).fits).length;
  r.summary=n?`${what}后，有 ${n} 个地方单程在 ${s.prefs.hours} 小时内。`:`${what}后，单程还是都超过 ${s.prefs.hours} 小时。`;
  renderSession(true);if(!state.busy)storeSession(s);
}
// Group by one-way time ring once every place is checked (the map uses the same colours).
const RINGS=[[3600,'1 小时内','说走就走'],[7200,'1–2 小时','轻松出发'],[10800,'2–3 小时','刚刚好'],[14400,'3–4 小时','值得专程'],[18000,'4–5 小时','远一点也值']];
const ringTitle=(k,title,sub)=>node('h3',{class:`ring-title ring-${typeof k==='number'?Math.min(k+1,4):k}`},node('i',{}),title,sub?node('small',{},sub):null);
function groupedCards(s,r){
  const cards=r.spots.map((x,i)=>({x,i}));
  // A direct lookup is one place the visitor asked for: never fold it away.
  if(unsettled(r)||s.direct)return cards.map(({x,i})=>cardNode(x,i));
  const h=s.prefs.hours,groups=new Map();
  for(const c of cards){
    // A card the visitor turned down stays in the ring it was in, so undoing it puts nothing out of place.
    const st=c.x.status==='rejected'?(c.x.prevStatus||'done'):c.x.status,p=pick(s,c.x);
    let key=st!=='done'?'none':p.seconds==null?'none':p.estimate?'estimate':!p.fits?'over':RINGS.findIndex(([lim])=>fitsWithin(p.seconds,lim/3600));
    if(key===-1)key='over';
    if(!groups.has(key))groups.set(key,[]);groups.get(key).push(c);
  }
  const out=[],fitting=[...RINGS.keys()].reduce((n,k)=>n+(groups.get(k)?.length||0),0);
  for(const k of [...RINGS.keys(),'over','estimate','none']){const list=groups.get(k);if(!list)continue;
    const cardsOut=list.map(({x,i})=>cardNode(x,i));
    // The folded row says it once; the opened group lists the cards without a second heading.
    if(k==='over'){out.push(node('details',{class:'over-group'},node('summary',{},fitting?`另有 ${list.length} 个超出你设的 ${h} 小时（展开或收起）`:`这 ${list.length} 个都超出你设的 ${h} 小时（展开或收起）`),...cardsOut));continue;}
    const [title,sub]=k==='none'?['没查到路线','']:k==='estimate'?['仅供参考','无法核对是否在时限内']:[RINGS[k][1],RINGS[k][2]];
    out.push(ringTitle(k,title,sub),...cardsOut);}
  return out;
}
function renderCard(i){const s=state.session,r=lastRound(s),old=$('#spot-'+i);if(old&&r.spots[i])old.replaceWith(cardNode(r.spots[i],i));}
const md=d=>{const m=String(d||'').match(/^\d{4}-(\d{2})-(\d{2})/);return m?`${+m[1]}/${+m[2]}`:String(d||'');};
const dayText=d=>`${md(d.date)} ${d.day}${d.night&&d.day!==d.night?'转'+d.night:''} ${d.low}~${d.high}°`;
// AMap forecasts cover 4 days. Further out the nearest forecast is shown and labelled as such.
// Each day is one unbreakable piece, so a narrow card wraps between days instead of cutting "大雪转小雪" with "…".
function weatherOf(r,name){
  const w=r.weather?.find(x=>x.name===name);if(!w)return null;
  const days=Array.isArray(w.days)?w.days:[];
  if(!days.length)return {parts:[['天气暂时查不到，出发前再看一次',false]],wet:false};
  if(w.outside)return {parts:[['出发日还没有预报（只有 4 天内），近期：',false],...days.map(d=>[dayText(d),true])],wet:false};
  return {parts:[...days.map(d=>[dayText(d),true]),...(w.partial?[['之后几天还没有预报',false]]:[])],wet:days.some(d=>/雨|雪/.test(`${d.day}${d.night}`))};
}
// One extra line on the card only when the choice of mode needs explaining.
function modesNode(l,p,s){
  const t=l.transit?.seconds!=null?l.transit:null,d=l.drive?.seconds!=null?l.drive:null,h=s.prefs.hours;
  if(!p.mode||!d||t?.routes?.[0]?.timing?.kind==='estimate')return null;
  if(p.prefOver){
    const pref=p.pref==='drive'?d:t,prefWord=p.pref==='drive'?'自驾':railWord(t),useWord=p.mode==='drive'?'自驾':TRANSIT_TEXT(t);
    return node('div',{class:'modes'},node('span',{},icon(p.pref==='drive'?'route':'train-front'),`${prefWord}约 ${duration(pref.seconds)}，超出你设的 ${h} 小时`),node('span',{class:'chosen faster'},icon(p.mode==='drive'?'route':'train-front'),`${useWord}可到`));
  }
  const slow=isSlow(l);
  if(s.prefs.mode==='rail'&&p.mode==='drive'&&t&&!t.rail)
    return node('div',{class:'modes'},node('span',{},icon('train-front'),slow?'没查到高铁':`公共交通（没查到高铁）约 ${duration(t.seconds)}`),node('span',{class:'chosen'+(d.seconds<t.seconds?' faster':'')},icon('route'),`自驾 约 ${duration(d.seconds)}`));
  // Prefer rail, and rail exists but takes far longer than the car: say why the card shows the car.
  if(s.prefs.mode==='rail'&&p.mode==='drive'&&t&&slow&&t.rail)
    return node('div',{class:'modes'},node('span',{},icon('train-front'),`${TRANSIT_TEXT(t)} 约 ${duration(t.seconds)}，比自驾慢太多`),node('span',{class:'chosen faster'},icon('route'),`自驾 约 ${duration(d.seconds)}`));
  if(!t||slow)return null;
  const chosen=p.mode==='drive'?d:t,other=p.mode==='drive'?t:d;
  if(other.seconds+300>chosen.seconds)return null;
  const cls=(chosen,faster)=>[chosen?'chosen':'',faster?'faster':''].filter(Boolean).join(' ')||null;
  return node('div',{class:'modes'},node('span',{class:cls(p.mode==='transit',t.seconds<d.seconds)},icon('train-front'),`${TRANSIT_TEXT(t)} 约 ${duration(t.seconds)}`),node('span',{class:cls(p.mode==='drive',d.seconds<t.seconds)},icon('route'),`自驾 约 ${duration(d.seconds)}`));
}
function cardNode(x,i){
  const s=state.session,r=lastRound(s),sp=x.spot,l=x.leg,h=s.prefs.hours,p=pick(s,x),sec=p.seconds,fits=p.fits,done=x.status==='done';
  if(x.status==='rejected')return node('article',{class:'spot-card rejected',id:'spot-'+i,'data-key':sp.name},node('span',{},`不再推荐 ${sp.name}`),s.readOnly?null:node('button',{type:'button',onclick:()=>react(i,'undo')},'撤销'));
  const liked=s.liked.includes(sp.name),km=node('span',{class:'km'},`直线 ${x.straightKm} 公里`);
  const thumb=sp.photos?.[0]?node('img',{src:sp.photos[0],alt:'',loading:'lazy',referrerpolicy:'no-referrer',onerror:e=>e.target.replaceWith(node('span',{class:'thumb-fallback'},sp.name.slice(0,1)))}):node('span',{class:'thumb-fallback'},sp.name.slice(0,1));
  let headline;
  if(done&&sec!=null)headline=node('div',{class:'headline'},km,node('strong',{},'约 '+duration(sec)),node('span',{class:'mode'},icon(p.mode==='drive'?'route':'train-front'),modeName(l,p,s.prefs.mode)),
    fits&&contrastOf(x.straightKm,l,p.mode,sec)?node('span',{class:'contrast-tag'},'看着远，其实近'):null,
    !fits&&!p.estimate&&(unsettled(r)||s.direct)?node('span',{class:'over'},`超过 ${h} 小时`):null);
  else headline=node('p',{class:'headline pending'},km,node('span',{},x.status==='fail'?(x.error||'高德没有查到可用的路线'):x.status==='active'?'正在用高德查时间…':done?'高德没有查到可用的路线':'排队中…'));
  const w=weatherOf(r,sp.name);
  return node('article',{class:`spot-card t${tierOf(sec)}${l&&!fits?' dim':''}${!done?' loading':''}${state.selected===i?' active':''}`,id:'spot-'+i,'data-key':sp.name,onclick:e=>{if(!e.target.closest('a,button,summary,details'))selectSpot(i);}},
    node('div',{class:'thumb'},thumb),
    node('div',{class:'spot-body'},
      node('div',{class:'spot-top'},node('h4',{},node('button',{type:'button',class:'spot-pick','aria-pressed':String(state.selected===i),onclick:()=>selectSpot(i)},sp.name)),sp.level?node('span',{class:'badge'},sp.level):null,sp.rating?node('span',{class:'rating'},`★ ${sp.rating} · 高德`):null),
      sp.city?node('p',{class:'spot-sub'},String(sp.city).replace(/市$/,'')):null,
      headline,
      l?.railUnavailable?node('p',{class:'fineprint'},'原铁路方案换乘时间不够，已从比较中排除。'):null,
      done&&l?modesNode(l,p,s):null,
      // The train behind the time is named under "怎么去"; the card only warns when the time itself is unsure.
      done&&p.mode==='transit'&&l.transit?.rail&&l.transit.routes?.[0]?.timing?.kind!=='clock'?node('p',{class:'fineprint'},railNote(l.transit)):null,
      done&&p.rough?node('p',{class:'route-caveat'},icon('circle-alert'),ROUGH_TEXT):null,
      x.status==='fail'&&!s.readOnly?node('div',{class:'spot-actions'},node('button',{type:'button','data-act':'retry',disabled:state.busy||null,onclick:()=>retrySpot(i)},'重新查')):null,
      l&&!fits&&x.straightKm>=400&&(x.straightKm>=500||sec>=8*3600)?node('p',{class:'flight-hint'},'这么远，坐飞机可能更快（暂不含航班）',node('a',{href:'https://flights.ctrip.com/',target:'_blank',rel:'noreferrer'},'查机票',icon('arrow-up-right'))):null,
      x.highlight?node('p',{class:'highlight'},x.highlight):null,
      w?node('p',{class:'weather'+(w.wet?' wet':'')},icon('calendar-days'),...w.parts.flatMap(([text,keep],k,a)=>[k&&a[k-1][1]?(keep?' · ':'；'):'',node('span',{class:keep?'wday':null},text)])):null,
      done?node('div',{class:'spot-actions'},
        s.direct||s.readOnly?null:node('button',{type:'button',class:liked?'on':null,'data-act':'like','aria-pressed':String(liked),onclick:()=>react(i,'like')},liked?'已喜欢这类':'喜欢这类'),
        s.direct||s.readOnly?null:node('button',{type:'button','data-act':'reject',onclick:()=>react(i,'reject')},'不想去'),
        node('details',{class:'how',ontoggle:e=>{const d=e.target;if(d.dataset.restored){delete d.dataset.restored;return;}if(d.open)loadReturn(i,d);}},node('summary',{},'怎么去',icon('chevron-down')),detailNode(x))):null));
}
// Seat prices: the cheapest second-class seat, else hard seat, hard or soft sleeper, else the cheapest of any kind.
function seatText(seats){
  const best=new Map();
  for(const v of seats||[]){const name=String(v?.name||'').replace(/^火车/,'').replace(/[上中下]铺$/,'');if(!name||name==='不分仓位级别'||v.price==null)continue;if(!best.has(name)||v.price<best.get(name))best.set(name,v.price);}
  for(const k of ['二等座','硬座','硬卧','软卧'])if(best.has(k))return `${k} ${money(best.get(k))} 起`;
  if(!best.size)return '';
  const [name,price]=[...best].sort((a,b)=>a[1]-b[1])[0];return `最低 ${money(price)}（${name}）`;
}
const LONG_BUS=/长途|城际|客运/;
function legLabel(leg){
  if(leg.mode==='公交'&&(leg.type!=null?LONG_BUS.test(leg.type):/客运站|汽车站|客运枢纽/.test(`${leg.from||''}${leg.to||''}`)&&leg.duration>5400))return '长途汽车';
  if(leg.mode==='铁路')return /^[GCD]\d/i.test(leg.name||'')?'高铁':'火车';
  return leg.mode;
}
// shown: the rounded time this row displays so that the rows add up (routeRows); the leg's own time otherwise.
function railClock(leg){
  const time=v=>String(v||'').replace(/^(\d{1,2}):?(\d{2})$/,(_,h,m)=>h.padStart(2,'0')+':'+m);
  const a=time(leg.departureTime),b=time(leg.arrivalTime);
  return a&&b?a+'–'+(b<a?'次日 ':'')+b:'';
}
function legView(leg,endName,shown=null,startName=''){
  const label=legLabel(leg),name=leg.name||'',seat=leg.mode==='铁路'?seatText(leg.seats):'',sec=shown??leg.duration;
  const title=/^(地铁|轨道交通)/.test(name)||name.startsWith(leg.mode)||name.startsWith(label)||/接驳/.test(name)?name:`${label} · ${name}`;
  return node('div',{class:'leg'},node('strong',{},title),leg.from||leg.to?node('p',{},`${leg.from||startName||'出发'} → ${leg.to||endName||'目的地'}`):null,node('p',{},[railClock(leg),sec!=null?duration(sec):'耗时未提供',seat].filter(Boolean).join(' · ')));
}
const stepRow=(title,text)=>node('div',{class:'leg'},node('strong',{},title),text?node('p',{},text):null);
const NUM='①②③④⑤⑥⑦⑧';
// Rounds each part so the parts add up to the rounded total the card shows.
function splitMinutes(parts){let acc=0,shown=0;return parts.map(v=>{acc+=Math.max(0,v||0);const m=Math.round(acc/60)-shown;shown+=m;return m*60;});}
const asStation=n=>n?(/站$/.test(n)?n:n+'站'):'车站';
// The taxi replaces only the original last mile. Keep the full recorded
// route as evidence, but render only the legs used for this total.
function stationJourney(t){
  const arrive=t.station?.name||'车站';
  let route=t.routes?.[0];
  if(!route?.timing&&t.railLeg){
    // Earlier station records retained a summary instead of all leg durations.
    const rl=t.railLeg;
    route={duration:t.railSeconds,legs:[{mode:'步行',duration:t.accessSeconds},{mode:'铁路',...rl,duration:rl.seconds},...(t.afterSeconds?[{mode:'公交',name:asStation(rl.to)+'到'+arrive,duration:t.afterSeconds}]:[])]};
  }
  if(!route?.legs?.length)return null;
  const taxi={sec:t.transferSeconds,render:v=>stepRow(arrive+'打车到景区',`约 ${duration(v-600)}，另留 10 分钟换乘`)};
  const out=routeRows(route,arrive,[],[taxi],t.bufferSeconds??0,state.session.origin.name,true);
  if(t.directSeconds>t.seconds)out.push(node('p',{class:'subtext'},`直达公共交通约 ${duration(t.directSeconds)}，这样走快 ${Math.round((t.directSeconds-t.seconds)/60)} 分钟`));
  return node('div',{class:'journey'},...out);
}
const hasTrain=route=>(route?.legs||[]).some(g=>g.mode==='铁路');
function routeRows(route,endName,lead=[],tail=[],station=0,startName='',compact=false){
  const time=route.timing,legs=time?route.legs.slice(0,time.rides.length):route.legs;
  const first=legs.findIndex(l=>l.mode==='铁路'),items=[...lead];
  const add=(title,sec)=>items.push({sec,render:v=>stepRow(title,'约 '+duration(v))});
  const sum=legs.reduce((s,l)=>s+(l.duration||0),0);
  const extra=time?.extra??Math.max(0,route.duration-sum)+station;
  const unscheduled=first>=0&&(!time||time.kind==='estimate'&&!time.waits[first]);
  const combine=compact&&first>0&&legs.slice(0,first).every(l=>l.duration!=null);
  if(combine)add('市内到'+asStation(legs[first].from),legs.slice(0,first).reduce((s,l)=>s+l.duration,0));
  for(let i=combine?first:0;i<legs.length;i++){
    const l=legs[i],wait=unscheduled&&i===first?extra:time?.waits[i];
    if(wait)add(i===first?'进站候车':'换乘候车',wait);
    items.push({sec:time?.rides[i]??l.duration,keep:l.mode==='铁路',render:v=>legView(l,i===legs.length-1?endName:'',v,i===0?startName:'')});
  }
  if(!unscheduled&&extra)add(first<0?'候车':'其余换乘时间（估算）',extra);
  items.push(...tail);
  const shown=splitMinutes(items.map(v=>v.sec));
  const rows=items.flatMap((item,i)=>item.sec==null?[item.render(null)]:shown[i]||item.keep?[item.render(shown[i])]:[]);
  if(compact)rows.forEach((row,i)=>row.querySelector('strong').prepend((NUM[i]||i+1)+' '));
  return rows;
}
const firstTrain=t=>t?.routes?.[0]?.legs?.find(l=>l.mode==='铁路');
const railNote=t=>!t?.rail?'':t.routes?.[0]?.timing?.kind!=='clock'?'时刻或接驳信息不全，耗时仅供参考':`按 ${firstTrain(t).name} 估算，其他车次查 12306`;
// How long before departure to set off, then the day's trains that can still be caught from `start` ("YYYY-MM-DDTHH:MM").
// AMap gives one or two trains, not the timetable; when the day's trains are not available the text points to 12306.
function leaveNote(t,start,lead=0,from='出门'){
  const r=t?.routes?.[0],i=r?.timing?.kind==='clock'?r.legs.findIndex(l=>l.mode==='铁路'):-1;if(i<0)return null;
  const before=lead+r.legs.slice(0,i).reduce((n,l)=>n+(l.duration||0),0)+r.timing.waits[i],l=r.legs[i],dep=railClock(l).split('–')[0];
  const source=node('span',{},`这里按 ${l.name}${dep?`（${dep} 开）`:''}估算，高德只给出部分车次，更合适的班次请查 12306。`),slot=node('div',{class:'trains-slot'});
  // Each lookup is paid for and every card is drawn with its details closed, so the lookup waits for showTrains.
  // One change of trains needs two timetables that fit together: leave that to 12306.
  if(start&&!isRecording(state.session)&&r.legs.filter(v=>v.mode==='铁路').length===1)slot.fill=()=>fillTrains(slot,source,l,start,before,from);
  return node('div',{},node('p',{class:'subtext'},`开车前约 ${duration(before)}${from}。`,source),slot);
}
const trainJobs=new Map();
function showTrains(details){for(const slot of details.querySelectorAll('.trains-slot')){const fill=slot.fill;slot.fill=null;fill?.();}}
async function fillTrains(slot,source,leg,start,before,from){
  const [date,time]=start.split('T'),id=[leg.from,leg.to,date].join('|');
  slot.append(node('p',{class:'origin-searching'},icon('loader-circle'),'正在查当天车次…'));
  try{
    if(!trainJobs.has(id))trainJobs.set(id,api('/api/trains',{from:leg.from,to:leg.to,date}));
    const {trains}=await trainJobs.get(id),earliest=time.slice(0,2)*60+ +time.slice(3,5)+Math.ceil(before/60);
    const {shown,count,last,typical}=catchable(trains,leg,earliest),ride=Math.round((leg.duration||0)/60),slower=typical-ride;
    if(!last){slot.replaceChildren();return;}
    source.textContent=`单程时间按乘车 ${duration(ride*60)}算${slower>=5?`，当天多数车要 ${duration(typical*60)}，可能晚到约 ${slower} 分钟`:''}。`;
    if(!shown.length){slot.replaceChildren(node('p',{class:'warning'},`${time} ${from}，赶不上当天最后一趟 ${last.name}（${last.depart} 开）。`));return;}
    // The seat is named once when every row has the same one: a 320 px phone has no room for it on each line.
    const seat=shown.every(v=>v.price&&v.seat===shown[0].seat)?shown[0].seat:'';
    slot.replaceChildren(node('p',{class:'subtext'},`${time} ${from}，当天赶得上 ${count} 趟${count>shown.length?`，最早的 ${shown.length} 趟`:''}${seat?`（${seat}票价）`:''}：`),
      node('ul',{class:'trains'},...shown.map(v=>node('li',{},node('strong',{},`${v.depart}–${v.arrive}`),node('span',{},v.name),node('span',{},duration(v.minutes*60)),node('span',{},v.price?`${seat?'':v.seat+' '}${money(v.price)}`:'')))));
  }catch{trainJobs.delete(id);slot.replaceChildren();}
}
const ROUGH_TEXT='高德给的路线很慢，可能要绕山路或坐船，时间仅供参考，出发前请自己核实';
function outboundNode(x,p){
  const sp=x.spot,l=x.leg,t=l.transit,d=l.drive;
  if(p.mode==='drive'&&d){
    const buffer=d.bufferSeconds??1800,rows=[stepRow(`全程自驾 约 ${duration(d.seconds-buffer)}`,[d.km?`${Math.round(d.km)} 公里`:'',d.tolls?`过路费 ${money(d.tolls)}`:''].filter(Boolean).join(' · '))];
    if(buffer>0)rows.push(stepRow('出发前后预留',duration(buffer)));
    return node('div',{class:'journey'},...rows);
  }
  if(p.mode!=='transit'||!t)return null;
  if(t.via==='station')return stationJourney(t);
  const route=t.routes?.[0];if(!route?.legs?.length)return null;
  // A rail route's station time joins AMap's wait ("进站候车"); old sessions without a train keep their allowance row.
  const buffer=t.bufferSeconds??1800,train=hasTrain(route);
  const rows=routeRows({...route,duration:route.duration??t.seconds-buffer},sp.name,[],!train&&buffer>0?[{sec:buffer,render:v=>stepRow('出发前后预留',duration(v))}]:[],train?buffer:0,state.session.origin.name);
  return node('div',{class:'journey'},...rows);
}
// The full comparison of both ways (fares, tolls) lives here instead of on the card.
function compareNode(l,p,prefMode){
  const t=l.transit,d=l.drive,trains=trainsOf(t);
  const tLine=!t||t.seconds==null?'公共交通没查到':isSlow(l)?(t.rail?`${TRANSIT_TEXT(t)} 约 ${duration(t.seconds)}${trains?`（${trains.join('、')}）`:''}，比自驾慢很多；高德给的车次未必最快，以 12306 为准`:`高德只查到约 ${duration(t.seconds)} 的公交换乘，直达大巴以客运站为准`)
    :`${transitName(l,prefMode)} 约 ${duration(t.seconds)}${t.fare!=null?` · ${t.via!=='station'&&withTaxi(t)?'含打车':'车票'}约 ${money(t.fare)}${t.via==='station'?'，不含打车':''}`:''}`;
  const dLine=!d||d.seconds==null?'自驾没查到':`自驾 约 ${duration(d.seconds)}${d.tolls?` · 过路费 ${money(d.tolls)}`:''}`;
  return node('div',{class:'how-compare'},node('p',{class:p.mode==='transit'?'chosen':null},icon('train-front'),tLine,t?.rail&&p.mode!=='transit'?' · '+railNote(t):null),node('p',{class:p.mode==='drive'?'chosen':null},icon('route'),dLine));
}
const amapLink=(from,fromName,to,toName,mode)=>`https://uri.amap.com/navigation?from=${from},${encodeURIComponent(fromName)}&to=${to},${encodeURIComponent(toName)}&mode=${mode}&coordinate=gaode&callnative=1&src=timemap`;
function detailNode(x){
  const s=state.session,sp=x.spot,l=x.leg,o=s.origin,p=pick(s,x),t=l.transit,st=p.mode==='transit'&&t?.via==='station'&&t.station?.location?t.station:null;
  // The 12306 link and the station note only where this card's route takes a train; a driving time gets its own note.
  const rail=p.mode==='transit'&&!!t&&(!!t.rail||t.via==='station'),fine=[rail?'含 30 分钟进站，车次、票价和余票以 12306 为准':'',l.drive?.seconds!=null?'自驾不含油费':''].filter(Boolean).join(' · ');
  const links=st?[node('a',{href:amapLink(o.location,o.name,st.location,st.name,'bus'),target:'_blank',rel:'noreferrer'},`在高德里打开：到${st.name}`,icon('arrow-up-right')),node('a',{href:amapLink(st.location,st.name,sp.location,sp.name,'car'),target:'_blank',rel:'noreferrer'},`在高德里打开：${st.name}打车到景区`,icon('arrow-up-right'))]
    :[node('a',{href:amapLink(o.location,o.name,sp.location,sp.name,p.mode==='drive'?'car':'bus'),target:'_blank',rel:'noreferrer'},'在高德里打开',icon('arrow-up-right'))];
  return node('div',{class:'how-body'},
    p.rough?node('p',{class:'subtext'},ROUGH_TEXT+'。'):null,
    compareNode(l,p,s.prefs.mode),
    node('p',{class:'how-title'},'去程'),rail?leaveNote(t,s.input?.departure):null,outboundNode(x,p)||node('p',{class:'subtext'},'高德没有查到可用的路线。'),
    node('div',{class:'return-slot'},node('p',{class:'subtext'},'正在准备返程…')),
    node('div',{class:'route-actions'},rail?node('a',{href:'https://www.12306.cn/',target:'_blank',rel:'noreferrer'},'12306 查车次',icon('arrow-up-right')):null,...links),
    fine?node('p',{class:'fineprint'},fine):null);
}
const returnJobs=new WeakMap();
// Only the first round is recorded. A visitor can still explicitly request another, live round.
function isRecording(s){return s?.id==='example-xian-2026-12-22'&&s.rounds.length===1;}
// Opening "怎么去" selects the place on the map without scrolling the card to its top: the details open under the finger.
function loadReturn(i,details){selectSpot(i,{toggle:false,scroll:false});fillReturn(i,details);revealDetails(details);}
// Opened near the bottom edge, the details would unfold out of sight: scroll just enough to show their first lines,
// never so far that the "怎么去" toggle itself goes under the sticky heading (the map label still names the place).
function revealDetails(d){
  const sc=[d.closest('#results'),d.closest('.result-panel')].find(e=>e&&e.scrollHeight>e.clientHeight&&/auto|scroll/.test(getComputedStyle(e).overflowY));
  const body=d.querySelector('.how-body')?.getBoundingClientRect(),toggle=d.querySelector('summary')?.getBoundingClientRect();if(!sc||!body||!toggle)return;
  const box=sc.getBoundingClientRect(),head=sc.querySelector(':scope>.results-heading')?.getBoundingClientRect();
  const by=Math.min(Math.min(body.top+200,body.bottom)-box.bottom,toggle.top-(head?head.bottom:box.top)-8);
  if(by>0)sc.scrollBy({top:by,behavior:reduced()?'auto':'smooth'});
}
async function fillReturn(i,details){
  showTrains(details);
  const s=state.session,r=lastRound(s),x=r?.spots[i],slot=details.querySelector('.return-slot');if(!x?.leg||!slot)return;
  if(x.back){slot.replaceChildren(returnNode(x.back,x));showTrains(details);return;}
  if(state.savedRound===r||isRecording(s)){slot.replaceChildren(node('p',{class:'subtext'},'这次查询未记录返程。'));return;}
  slot.replaceChildren(node('p',{class:'origin-searching'},icon('loader-circle'),'正在查返程…'));
  try{
    if(!returnJobs.has(x)){const own=x.leg.transit?.station,st=own?{...own,citycode:own.citycode||x.spot.citycode,adcode:own.adcode||x.spot.adcode}:x.station;
      returnJobs.set(x,api('/api/leg/return',{input:s.input,spot:x.spot,station:st,strategy:x.leg.transit?.strategy||'8',via:x.leg.transit?.via||'direct',driveOnly:pick(s,x).mode==='drive'}).finally(()=>returnJobs.delete(x)));}
    x.back=(await returnJobs.get(x)).back;slot.replaceChildren(returnNode(x.back,x));showTrains(details);if(!state.busy)storeSession(s);
  }catch(e){slot.replaceChildren(node('p',{class:'warning'},'返程没查到：'+e.message));if(e.code==='PROVIDER_LIMIT')providerLimitFeedback(e.message);}
}
// A drive card drives back (the car is at the place), so its return is one line. A transit card lists the taxi to the
// station and the legs with "进站候车" (AMap's wait and the station allowance), adding up to the return total.
function returnNode(b,x){
  const s=state.session,t=b.transit,d=b.drive,p=pick(s,x),st=x.leg.transit?.via==='station'?x.leg.transit.station:null;
  const tText=t?`${t.rail?railWord(t):'公共交通'} 约 ${duration(t.seconds)}`:'公共交通没查到',dText=d?`自驾 约 ${duration(d.seconds)}${d.tolls?` · 过路费 ${money(d.tolls)}`:''}`:'自驾没查到';
  if(p.mode==='drive')return node('div',{},node('p',{class:'how-title'},'返程',s.input?.returnAt?' · '+s.input.returnAt.slice(0,10):''),node('p',{},dText));
  let rows=[];
  if(t?.routes?.[0]){
    const transfer=st?(t.transferSeconds??x.leg.transit.transferSeconds):null,buffer=t.bufferSeconds??0,route=t.routes[0],train=hasTrain(route);
    const lead=st&&transfer!=null?[{sec:transfer,render:v=>stepRow(`从景区打车到${st.name}`,`约 ${duration(Math.max(0,v-600))}，另留 10 分钟换乘`)}]:[];
    const tail=!train&&buffer>0?[{sec:buffer,render:v=>stepRow('出发前后预留',duration(v))}]:[];
    rows=routeRows({...route,duration:route.duration??t.seconds-buffer-(transfer??0)},s.origin.name,lead,tail,train?buffer:0,st?st.name:x.spot.name);
  }
  return node('div',{},node('p',{class:'how-title'},'返程',s.input?.returnAt?' · '+s.input.returnAt.slice(0,10):''),node('p',{},[tText,dText].join('  |  ')),t?.rail?leaveNote(t,s.input?.returnAt,st?(t.transferSeconds??0):0,'离开景区')||node('p',{class:'fineprint'},railNote(t)):null,rows.length?node('div',{class:'journey'},...rows):null);
}
let reactHinted=false;
function react(i,kind){
  const s=state.session,r=lastRound(s),x=r?.spots[i];if(!x)return;
  const n=x.spot.name,wasLiked=s.liked.includes(n),sel=state.selected;
  s.liked=s.liked.filter(v=>v!==n);s.rejected=s.rejected.filter(v=>v!==n);
  if(kind==='like'&&!wasLiked)s.liked.push(n);
  if(kind==='reject'){s.rejected.push(n);x.prevStatus=x.status;x.status='rejected';}
  if(kind==='undo')x.status=x.prevStatus||'done';
  // The first 喜欢/不想去 of the visit says what it does, once.
  if(!reactHinted&&(kind==='reject'||kind==='like'&&!wasLiked)){reactHinted=true;feedback('已记下，再推一批时会参考',false,{keep:true});}
  // Liking only changes that button, so an open "怎么去" and the map selection stay as they are.
  if(kind==='like'){const liked=s.liked.includes(n),b=$(`#spot-${i} [data-act="like"]`);if(b){b.classList.toggle('on',liked);b.textContent=liked?'已喜欢这类':'喜欢这类';b.setAttribute('aria-pressed',String(liked));}}
  // Turning down another place keeps the selected one on the map; turning down the selected one shows all again, framed.
  else if(sel!=null&&sel!==i&&r.spots[sel]?.leg){renderCard(i);showSelected(sel);markActive();drawMap();}
  else{renderCard(i);liveMap();if(sel!=null)fitMap();}
  renderNextRound();
  // The pressed button was replaced, so keyboard focus would fall to the page: move it to the card's other button
  // (不想去 → 撤销, 撤销 → 不想去) (Codex acceptance 2026-12-11).
  if(kind!=='like'&&document.activeElement===document.body)$(kind==='reject'?`#spot-${i} button`:`#spot-${i} [data-act="reject"]`)?.focus({preventScroll:true});
  // Mid-round changes are saved with the finished round, never as a half-checked session.
  if(!state.busy)storeSession(s);
}
// One place the rate limit skipped is checked again on its own; the round, its summary and its memory stay as they are.
async function retrySpot(i){
  const s=state.session,r=lastRound(s),x=r?.spots[i];if(!x||state.busy||x.status!=='fail')return;
  x.status='active';delete x.error;renderCard(i);
  try{x.leg=(await api('/api/leg',{input:s.input,spot:x.spot,station:x.station??null,stationHint:x.stationHint||''})).leg;x.status='done';}
  catch(e){x.status='fail';x.error=e.code==='RATE_LIMITED'?'查询还是太频繁，过一分钟再点“重新查”':e.message;if(e.code==='PROVIDER_LIMIT')providerLimitFeedback(e.message);}
  if(lastRound(state.session)!==r)return;
  sortRound(s,r);renderSession();storeSession(s);
}
function renderNextRound(){
  const s=state.session,r=lastRound(s),box=$('#next-round');
  if(!r||s.readOnly||r.summary===null||s.direct){box.hidden=true;return;}
  box.hidden=false;
  const fed=s.liked.length||s.rejected.length;
  const counts=[s.liked.length?`喜欢 ${s.liked.length} 个`:'',s.rejected.length?`不想去 ${s.rejected.length} 个`:''].filter(Boolean).join('、');
  box.replaceChildren(
    node('p',{class:'next-title'},fed?`已记下：${counts}，下一批会参考`:'选个方向，再推一批'),
    node('div',{class:'next-chips'},node('button',{type:'button',class:'primary-chip',onclick:e=>go('',e.currentTarget)},fed?'按我的喜好再推一批':'再推一批'),...r.directions.map(d=>node('button',{type:'button',onclick:e=>go(d,e.currentTarget)},d.id==='rail'||d.id==='drive'?MODE_LABEL[d.id]:d.label))),
    node('form',{class:'next-custom',onsubmit:e=>{e.preventDefault();go(e.target.querySelector('input').value.trim(),e.target.querySelector('button'));}},node('input',{placeholder:'比如：想人少一点',maxlength:'60','aria-label':'补充下一轮的要求'}),node('button',{type:'submit'},'按这句再推')));
  if(state.busy)box.querySelectorAll('button,input').forEach(b=>b.disabled=true);
}
// Direction buttons that change a condition change it for real (and on the form), then ask again.
function go(d,button){
  const s=state.session;if(!s||state.busy)return;
  let direction='',label='';
  if(typeof d==='string'){direction=d;label=d||(s.liked.length||s.rejected.length?'你的喜好':'当前条件');}
  else if(d){
    const id=String(d.id||''),style=id.startsWith('style:')?id.slice(6):'';label=d.label||'';
    if(id==='nearer')applyPrefs(s,{hours:Math.max(2,s.prefs.hours-1)});
    else if(id==='drive'||id==='rail')applyPrefs(s,{mode:id});
    else if(STYLE_LABEL[style])applyPrefs(s,{styles:[style]});
    else direction=d.intent||d.label||'';
  }
  if(button){button.classList.add('loading');button.textContent='正在挑…';}
  runRound({direction,label});
}
function showSelected(i){
  const s=state.session,r=lastRound(s),x=r.spots[i],l=x.leg,t=l.transit,p=pick(s,x),sec=p.seconds;
  state.map.points=[originPoint(s.origin),{name:x.spot.name,label:x.spot.name,time:sec==null?'':duration(sec),mapLabel:`${x.spot.name} ${sec==null?'':duration(sec)}`.trim(),location:x.spot.location,comparisonIndex:i,tier:tierOf(sec)}];
  // The route actually shown on the card: real driving geometry, rail to the station then a taxi, or the bus/metro legs.
  state.map.legs=p.mode==='drive'?(l.drive?.path?.length?[{mode:'自驾',path:l.drive.path}]:[])
    :p.mode==='transit'&&t?.via==='station'?[...(t.toStationLegs||[]),...(t.transferPath?.length?[{mode:'出租车',path:t.transferPath}]:[])]
    :p.mode==='transit'?(t?.routes?.[0]?.legs||[]):[];
  state.map.spokes=[];state.map.ends={from:s.origin.location,to:x.spot.location,tier:tierOf(sec)};
}
function selectSpot(i,{toggle=true,scroll=true}={}){
  const s=state.session,r=lastRound(s),x=r?.spots[i];if(!x||!x.leg)return;
  if(toggle&&state.selected===i){showAll();return;}
  state.selected=i;markActive();showSelected(i);fitMap();
  if(scroll)$('#spot-'+i)?.scrollIntoView({behavior:reduced()?'auto':'smooth',block:'nearest'});
}
function showAll(){if(state.session?.rounds.length)liveMap();else{state.selected=null;markActive();}fitMap();}
$('#map-fit').addEventListener('click',showAll);
$('#see-all')?.addEventListener('click',showAll);

// ---------- direct: "already know where" ----------
// The box is the last thing in the planner, so its results used to open below the screen's edge on every size: bring
// the box to the top of the planner when it opens and whenever its results change (the open box reserves room below).
function revealDirect(){const box=$('#direct .origin-search');if(box&&$('#direct').open)box.scrollIntoView({block:'start',behavior:reduced()?'auto':'smooth'});}
$('#direct').addEventListener('toggle',()=>{updateDirectHint();if($('#direct').open)requestAnimationFrame(revealDirect);});
// Without an origin the box says so above the field; a place picked meanwhile is kept and looked up once it is chosen.
function updateDirectHint(){
  const h=$('#direct-hint');if(!h)return;h.hidden=!!state.origin||!$('#direct').open;
  h.textContent=state.pendingDirect?`先在第 1 步选出发地，选好后自动查到「${state.pendingDirect.name}」要多久`:'先在第 1 步选出发地';
}
function travelDates(days){
  const now=new Date(Date.now()+8*3600000),iso=d=>d.toISOString().slice(0,10),add=(d,n)=>new Date(d.getTime()+n*86400000);
  if(days==='day'){const d=iso(add(now,1));return {departure:d+'T08:00',returnAt:d+'T20:00'};}
  // Same rule as the server (lib/ai.mjs travelDates): on a Saturday before 08:00 the trip is today.
  const dow=now.getUTCDay(),sat=add(now,dow===6&&now.getUTCHours()<8?0:((6-dow+7)%7||7));return {departure:iso(sat)+'T08:00',returnAt:iso(add(sat,{weekend:1,short:3,long:6}[days]??1))+'T18:00'};
}
searchBox($('#direct-input'),$('#direct-results'),p=>{
  // Step 1, where the visitor is taken, says the place is kept, so the lookup that starts later is no surprise.
  if(!state.origin){state.pendingDirect=p;updateDirectHint();needOrigin(`先选一个出发地，选好后自动查到「${p.name}」要多久`);return;}
  lookDirect(p);
},'direct',revealDirect);
async function lookDirect(p){
  if(state.busy)return;
  let spot=p;try{if(!p.citycode){const r=await api('/api/location',{location:p.location});spot={...r.point,name:p.name,address:p.address};}}catch(e){if(e.code==='PROVIDER_LIMIT')providerLimitFeedback(e.message);else feedback(e.message,true);return;}
  const pr=currentPrefs(),dates=travelDates(pr.days);
  state.session={id:crypto.randomUUID(),savedAt:new Date().toISOString(),origin:state.origin,prefs:pr,rounds:[],liked:[],rejected:[],direct:true,input:{mode:'discover',prefer:pr.mode,originText:state.origin.name,destinationText:'',origin:state.origin,destination:null,...dates,maxHours:pr.hours,budget:100000,bufferMinutes:30,radiusKm:2500}};
  const R=6371,rad=Math.PI/180,[x1,y1]=state.origin.location.split(',').map(Number),[x2,y2]=spot.location.split(',').map(Number);
  const km=Math.round(2*R*Math.asin(Math.sqrt(Math.sin((y2-y1)*rad/2)**2+Math.cos(y1*rad)*Math.cos(y2*rad)*Math.sin((x2-x1)*rad/2)**2)));
  const round={number:1,input:{...state.session.input},prefs:{...pr},profile:'',summary:null,directions:[],weather:[],queriedAt:new Date().toISOString(),spots:[{spot:{...spot,city:shortPlace(spot.address||'')},station:null,stationHint:'',highlight:'',straightKm:km,status:'active',leg:null}]};
  state.session.rounds.push(round);state.selected=null;progress.step=1;setBusy(true);renderSession(true,{reveal:true});
  announce(`正在用高德查到${spot.name}要多久…`);
  try{round.spots[0].leg=(await api('/api/leg',{input:state.session.input,spot:round.spots[0].spot,station:null,stationHint:''})).leg;round.spots[0].status='done';}catch(e){round.spots[0].status='fail';round.spots[0].error=e.message;if(e.code==='PROVIDER_LIMIT')providerLimitFeedback(e.message);}
  round.summary='';renderSession(true);storeSession(state.session);setBusy(false);$('#next-round').hidden=true;
  const q=pick(state.session,round.spots[0]);announce(round.spots[0].leg?(q.seconds!=null?`查好了：到${spot.name}单程约 ${duration(q.seconds)}`:`查好了：到${spot.name}没有算出可靠的时间`):`没查到：${round.spots[0].error}`);
}

// ---------- saved ----------
function savedTitle(s){return s.direct?`从${s.origin.name}到${s.rounds[0]?.spots[0]?.spot.name||'目的地'}`:`从${s.origin.name}出发`;}
function renderSaved(list){
  const root=$('#saved-list');
  if(!list.length){root.replaceChildren(node('div',{class:'empty-result'},node('div',{},node('h3',{},'还没有查过的记录'),node('p',{},'回到地图，选好出发地找一次，结果会自动存在这里。'))));return;}
  root.replaceChildren(...list.map(s=>{const days=daysOf(s),title=savedTitle(s);
    const sub=s.direct?['直接查',days&&`${days}出发`,`单程 ${s.prefs.hours} 小时内`]:[s.prefs.styles.map(x=>STYLE_LABEL[x]).join('、'),days,`单程 ${s.prefs.hours} 小时内`,`${s.rounds.length} 轮`,`${s.rounds.reduce((n,r)=>n+r.spots.length,0)} 个地方`];
    const rounds=s.rounds.map((r,i)=>{
      const names=r.spots.map(x=>x.spot?.name).filter(Boolean).join('、');
      if(s.direct)return null;
      const caption=[`第 ${r.number??i+1} 轮`,r.label||r.direction,names].filter(Boolean).join(' · ');
      return node('button',{type:'button',class:'saved-round',onclick:()=>openSavedRound(s,i)},caption);
    });
    return node('article',{class:'saved-row'},node('div',{},node('h2',{},title),node('p',{},sub.filter(Boolean).join(' · ')),node('p',{},`保存于 ${dateTime(s.savedAt)}`)),...rounds,
      node('div',{class:'saved-actions'},node('button',{type:'button',onclick:()=>openSession(s)},'重新打开'),node('button',{type:'button',class:'saved-delete','aria-label':`删除“${title}”`,onclick:e=>confirmDelete(e.currentTarget,s.id)},'删除')));}));
}
// A previous round is an isolated view. Never replace the complete saved session with it.
function openSavedRound(s,i){
  if(i===s.rounds.length-1)return openSession(s);
  const r=s.rounds[i];
  openSession({...s,readOnly:true,rounds:[r],input:r.input,prefs:r.prefs||s.prefs});
}
// Reopening a saved result also restores its origin and conditions on the form, so a new search never mixes the two.
// line: the note shown on opening; an example says where its numbers come from instead of "之前查过的".
function openSession(s,line='之前查过的结果，出发前请再查一次。'){
  if(state.busy){feedback('正在查询，查完再打开查过的结果。',true);return;}
  if(!isRecording(s))leaveExample();
  state.savedRound=lastRound(s);
  goExplore();state.session=s;state.origin=s.origin;state.selected=null;state.pendingDirect=null;
  $('#direct-results').replaceChildren();
  showPrefs(s.prefs||{});hoursAuto(true);
  $('#ask-input').value=s.prefs?.note||'';const note=$('details.note');if(note)note.open=!!s.prefs?.note;
  // The note goes up first so the map frames the places clear of it (568×320: it covered 出发, Codex acceptance 2026-12-11).
  if(isRecording(s)){feedback('');announce(line);}else feedback(line);
  updateAskOrigin();prefsChanged();setBusy(false);renderSession(true,{reveal:true});fitMap();
}
// The recorded 西安 result opens without a route query, including from #xian when the provider is unavailable.
// It is not added to 查过的 until the visitor acts on it.
let exampleLoad=0;
function leaveExample(){
  exampleLoad++;
  if(location.hash==='#xian')history.replaceState(null,'',location.pathname+location.search);
}
async function openExample(){
  const load=++exampleLoad;
  // Do not let a pending keystroke send a search or replace the recording after the switch.
  state.searchSeq.origin++;state.searchSeq.direct++;
  try{
    const response=await fetch('/examples/xian.json?v=0.10.0');
    if(!response.ok)throw new Error('example unavailable');
    const s=await response.json();
    if(load!==exampleLoad)return null;
    if(!s?.origin?.name||!Array.isArray(s.rounds)||!isRecording(s)||!s.rounds[0].spots?.length||s.rounds[0].spots.some(x=>!x?.spot?.name||!x.leg))throw new Error('invalid example');
    normalizeSession(s);
    openSession(s,'这是 2026-12-22 的高德记录。展开“怎么去”看每一段。');return true;
  }catch{if(load!==exampleLoad)return null;feedback('示例没打开，请再点“看这次实测”重试，或选出发地重新查询。',true);return false;}
}
function showExample(){
  if(state.busy){feedback('正在查询，查完再打开实测。',true);return;}
  if(location.hash==='#xian')followExampleLink();else location.hash='xian';
}
async function followExampleLink(){
  if(location.hash==='#xian'){
    if(state.busy){leaveExample();return;}
    if(await openExample()===false&&location.hash==='#xian'){history.replaceState(null,'',location.pathname+location.search);if(!hasResults())hideResults();}
  }else{exampleLoad++;if(state.mapDeferred||isRecording(state.session))hideResults();}
}
window.addEventListener('hashchange',followExampleLink);
$('#open-example')?.addEventListener('click',showExample);
function goExplore(){$('#explore').hidden=false;$('#saved').hidden=true;$('#show-explore').classList.add('active');$('#show-saved').classList.remove('active');requestAnimationFrame(()=>mapView.resize());}
$('#show-explore').addEventListener('click',goExplore);
$('#show-saved').addEventListener('click',()=>{$('#explore').hidden=true;$('#saved').hidden=false;$('#show-explore').classList.remove('active');$('#show-saved').classList.add('active');refreshSaved();});
$('#back-explore').addEventListener('click',goExplore);


// ---------- misc wiring ----------
const hasResults=()=>!!state.session?.rounds.length;
// Closing the list frames every place again on the map that is now uncovered (it used to stay zoomed on the last
// selected place, with most places off screen).
// A note about the sheet (the first 喜欢这类) goes with it, so it never covers the places framed on the uncovered map.
function hideResults(){if($('#feedback').classList.contains('keep'))feedback('');$('#result-section').hidden=true;$('#open-results').hidden=!hasResults();$('#explore').classList.remove('explore-has-results');mapMode(false);
  if(lastRound(state.session))requestAnimationFrame(()=>requestAnimationFrame(showAll));}
for(const [id,delta]of [['zoom-in',1],['zoom-out',-1]])$('#'+id).addEventListener('click',()=>mapView.zoomBy(delta));
function startMap(){$('#map-empty').classList.remove('map-prompt');$('#connection-notice').hidden=true;state.mapFailed=false;state.mapDeferred=false;$('#retry-map').textContent='重新加载地图';connectionStatus();mapView.init();}
$('#retry-map').addEventListener('click',startMap);
$('#close-results').addEventListener('click',hideResults);
$('#open-results').addEventListener('click',()=>{if(hasResults())renderSession(true,{reveal:true});});
$('#about-data').addEventListener('click',()=>$('#data-info').showModal());
$('#close-data').addEventListener('click',()=>$('#data-info').close());
$('#mobile-plan')?.addEventListener('click',()=>mapMode(false));
$('#edit-prefs').addEventListener('click',()=>{hideResults();$('#step-prefs-title').scrollIntoView({block:'start'});});
$('#empty-start').addEventListener('click',()=>{mapMode(false);$('#ask-locate').focus();});
// Rotating into the compact layout with results open: show the results with the map, not under the form.
matchMedia(COMPACT_MQ).addEventListener('change',e=>{if(e.matches&&!$('#result-section').hidden)mapMode(true);});
let resizeTimer;window.addEventListener('resize',()=>{clearTimeout(resizeTimer);resizeTimer=setTimeout(()=>{if(!$('#explore').hidden)mapView.resize();},300);});
document.querySelectorAll('.map-pick').forEach(el=>el.remove());
connectionStatus();refreshSaved();
updateAskOrigin();prefsChanged();
// A shared recording opens first, without querying routes or asking for location; then its map loads by itself (a judge
// following the link saw a blank panel with "加载地图", 2026-12-22). If the map fails, the recording stays readable.
if(state.mapDeferred){
  $('#map-empty').classList.add('map-prompt');
  $('#map-empty h3').textContent='先看看这次实测';
  $('#map-empty .empty-description').textContent='展开「怎么去」看路线，或加载地图查看位置。';
  $('#retry-map').textContent='加载地图';
  followExampleLink().then(()=>{if(state.mapDeferred&&state.session)startMap();});
}else{startMap();api('/api/status').catch(e=>feedback(e.message,true));}
