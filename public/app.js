import {refreshRecordedTrip,catchable} from './timing.js?v=0.11.3';
import {InteractiveMap} from './map.js?v=0.11.3';
import {duration,about,partOf,fitsWithin,contrastOf,pickMode,isSlow,selectHero} from './format.js?v=0.11.3';
import {examplesFor} from './examples.js?v=0.11.3';
const $=s=>document.querySelector(s);
// Portrait phones: the map sits above the list. Everywhere else the list is a column beside the map. Same test as style.css.
const STACK_MQ='(max-width:760px) and (min-height:501px), (max-width:760px) and (orientation:portrait)';const isStack=()=>matchMedia(STACK_MQ).matches;
const state={origin:null,pendingDirect:null,busy:false,searchSeq:{origin:0,direct:0},map:{pick:null,points:[],legs:[],spokes:[],ends:null,frame:'all'},panel:'origin',session:null,selected:null,mapFailed:false,mapDeferred:location.hash==='#xian'};
const mapView=new InteractiveMap({container:$('#map-sdk'),empty:$('#map-empty'),onPick:pickMapLocation,onSelect:i=>selectSpot(i),onReady:()=>{state.mapFailed=false;connectionStatus();},onError:m=>{state.mapFailed=true;$('#connection-notice').hidden=false;announce(m);connectionStatus();}});

// ---------- helpers ----------
function node(tag,attrs={},...children){const n=document.createElement(tag);for(const [k,v]of Object.entries(attrs)){if(v===null||v===undefined||v===false)continue;if(k==='class')n.className=v;else if(k.startsWith('on'))n.addEventListener(k.slice(2),v);else n.setAttribute(k,v===true?'':v);}for(const c of children.flat()){if(c!==null&&c!==undefined&&c!==false)n.append(c instanceof Node?c:document.createTextNode(String(c)));}return n;}
const money=v=>v==null?'':`¥${Number(Number(v).toFixed(2))}`;
const dateTime=v=>v?new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date(v)):'';
const reduced=()=>matchMedia('(prefers-reduced-motion: reduce)').matches;
let toastTimer;
// Screen readers hear progress through #sr-status, which stays outside any panel that may be hidden.
function announce(text){const sr=$('#sr-status');if(sr&&text)sr.textContent=text;}
function feedback(text,error=false){clearTimeout(toastTimer);$('#feedback').textContent=text;$('#feedback').classList.toggle('error',error);announce(text);if(text&&!error)toastTimer=setTimeout(()=>{$('#feedback').textContent='';},6000);}
async function api(path,data){let response;try{response=await fetch(path,data===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});}catch{throw new Error('网络连接失败，请检查网络后重试。');}let body;try{body=await response.json();}catch{throw new Error('服务返回了无法读取的内容，请重试。');}if(!response.ok){const err=new Error(body.error?.message||'请求失败。');err.code=body.error?.code;throw err;}return body;}
// The same recovery is available whether AMap stops while choosing places, looking up a route, or returning.
function exampleButton(){return node('button',{type:'button',class:'example-open',onclick:showExample},'看这个例子');}
function providerLimitFeedback(message){feedback(message,true);$('#feedback').append(' ',exampleButton());}
// Only hides the notice: it is shown by onError when the map really fails, not while it is still loading.
function connectionStatus(){if(mapView.ready)$('#connection-notice').hidden=true;}
function drawMap(fit=false){const m=state.map;mapView.render(m.points,m.legs,state.selected,fit,{spokes:m.spokes,ends:m.ends,frame:m.frame});}
function fitMap(){drawMap(true);}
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
      if(!r.limited)r.summary='';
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

// ---------- the sentence: every underlined word opens its own choices ----------
// Without an origin the word is an empty field and its choices are open, so the first step is the only thing to do.
function openPanel(name){
  state.panel=name||(state.origin?null:'origin');
  for(const el of document.querySelectorAll('[data-panel]'))el.hidden=el.dataset.panel!==state.panel;
  for(const el of document.querySelectorAll('[data-word]'))el.setAttribute('aria-expanded',String(el.dataset.word===state.panel));
  const typing=state.panel==='origin',field=$('#ask-origin-input'),word=$('#origin-word');
  field.hidden=!typing;word.hidden=typing;if(!typing){field.value='';$('#ask-origin-results').replaceChildren();$('#origin-alert').hidden=true;}
  field.placeholder=state.origin?.name||'哪里';fitField();
  // Beside the list the map can be clicked for an origin right away; on a phone it is out of sight and has its own button.
  if(!isStack())picking(typing&&!state.origin);
}
const fitField=()=>{const f=$('#ask-origin-input'),n=[...(f.value||f.placeholder)].reduce((k,c)=>k+(c.charCodeAt(0)>255?1:.6),0);f.style.width=`${Math.max(2,Math.min(12,n))+(f.value?.3:.1)}em`;};
$('#ask-origin-input').addEventListener('input',fitField);
for(const el of document.querySelectorAll('[data-word]'))el.addEventListener('click',()=>{
  const name=el.dataset.word;openPanel(state.panel===name?null:name);
  if(state.panel==='origin')$('#ask-origin-input').focus();else if(state.panel==='note')$('#ask-input').focus();
});
function syncSentence(){
  $('#origin-word').textContent=state.origin?.name||'哪里';$('#origin-word').classList.toggle('empty',!state.origin);
  const word=(name,text)=>{document.querySelector(`[data-word="${name}"]`).textContent=text;};
  word('days',DAYS_LABEL[prefs.days]);word('hours',`${prefs.hours} 小时`);word('styles',prefs.styles.map(x=>STYLE_LABEL[x]).join('、'));word('mode',MODE_LABEL[prefs.mode]);
  const note=$('#ask-input').value.trim();word('note',note?`要求：${note}`:'加一句要求');
}
function updateAskOrigin(){
  if(state.origin&&state.panel==='origin')openPanel(null);else if(!state.origin)openPanel('origin');
  // Without an origin the button stays clickable (it leads back to the empty word), only drawn weaker.
  const send=$('#ask-send');send.disabled=state.busy;send.classList.toggle('need-origin',!state.origin);
  updateDirectHint();updateSend();
}
// Back to the first word when something needs an origin: scrolled into view, the field focused, a short hint.
function needOrigin(text='先填从哪里出发'){
  openPanel('origin');originAlert(text);
  sideTop();$('#ask-origin-input').focus({preventScroll:true});
}
function originAlert(text,code){const box=$('#origin-alert');box.hidden=false;box.replaceChildren(text,...(code==='PROVIDER_LIMIT'?[exampleButton()]:[]));}
// Keep the conditions above the result when space allows. On short screens make the progress or first time visible.
function sideTop(through){
  const side=$('#side');
  const top=through?Math.max(0,side.scrollTop+through.getBoundingClientRect().bottom-side.getBoundingClientRect().bottom+12):0;
  side.scrollTo({top,behavior:through||reduced()?'auto':'smooth'});
}
async function setOrigin(p){
  $('#origin-alert').hidden=true;const seq=++state.searchSeq.origin;
  try{if(!p.citycode){const r=await api('/api/location',{location:p.location});p={...r.point,name:p.name,address:p.address||r.point.name};}}catch(e){originAlert(e.message,e.code);return;}
  if(seq!==state.searchSeq.origin)return;
  state.origin=p;updateAskOrigin();prefsChanged();
  // The last results stay, faded, until the new search replaces them; the map shows where the new one starts.
  if(conditionsChanged()||!hasResults()){state.map={...state.map,points:[originPoint(p)],spokes:[],legs:[],ends:null,frame:'all'};if(state.selected!=null)closeCard();fitMap();}
  // A destination picked before the origin is looked up now (B5).
  if(state.pendingDirect){const d=state.pendingDirect;state.pendingDirect=null;$('#direct').open=true;lookDirect(d);}
}
function locateBusy(on){const b=$('#ask-locate');b.disabled=on;b.textContent=on?'正在定位，请在弹窗里点“允许”…':'用当前位置';}
$('#ask-locate').addEventListener('click',()=>{
  if(!navigator.geolocation){originAlert('这个浏览器不支持定位。在上面输入地点，或点下面的城市。');$('#ask-origin-input').focus();return;}
  locateBusy(true);
  navigator.geolocation.getCurrentPosition(async pos=>{try{const r=await api('/api/location',{location:`${pos.coords.longitude.toFixed(6)},${pos.coords.latitude.toFixed(6)}`,gps:true});await setOrigin({...r.point,name:shortPlace(r.point.name),address:'你的当前位置 · '+r.point.name});}catch(e){originAlert(e.message,e.code);}finally{locateBusy(false);}},
    e=>{locateBusy(false);originAlert(e.code===1?'没有拿到位置权限。在上面输入地点，或点下面的城市。':'暂时定不到位置。在上面输入地点，或点下面的城市。');$('#ask-origin-input').focus();},{timeout:12000,maximumAge:300000,enableHighAccuracy:false});
});
// onShow runs whenever the result list changes (the destination box uses it to stay in view).
function searchBox(input,out,onPick,seqKey,onShow=()=>{}){
  let timer;
  const run=async()=>{const q=input.value.trim();if(q.length<2){out.replaceChildren();return;}const seq=++state.searchSeq[seqKey];out.replaceChildren(node('p',{class:'waiting'},'正在搜索…'));onShow();
    try{const r=await api('/api/places?q='+encodeURIComponent(q));if(seq!==state.searchSeq[seqKey])return;out.replaceChildren(...(r.points.length?r.points.slice(0,6).map(p=>node('button',{type:'button',role:'option',onclick:()=>{out.replaceChildren();onPick(p);}},p.name,node('small',{},p.address))):[node('p',{class:'waiting'},'没找到，换个说法试试，比如加上城市名。')]));onShow();}
    catch(e){if(seq===state.searchSeq[seqKey]){out.replaceChildren(node('p',{class:'waiting error'},e.message,e.code==='PROVIDER_LIMIT'?exampleButton():null));onShow();}}};
  const later=()=>{clearTimeout(timer);const seq=++state.searchSeq[seqKey];timer=setTimeout(()=>{if(seq===state.searchSeq[seqKey])return run();},350);};
  // Pinyin input fires input events for every keystroke of an unfinished word; search once the word is chosen.
  input.addEventListener('input',e=>{if(e.isComposing)return;later();});
  input.addEventListener('compositionend',later);
  input.addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.isComposing){e.preventDefault();clearTimeout(timer);run();}});
}
searchBox($('#ask-origin-input'),$('#ask-origin-results'),p=>setOrigin(p),'origin');
for(const b of document.querySelectorAll('[data-city]'))b.addEventListener('click',async()=>{b.classList.add('loading');try{const r=await api('/api/location',{location:b.dataset.loc});await setOrigin({...r.point,name:b.dataset.city+'市中心',address:r.point.name});}catch(e){originAlert(e.message,e.code);}finally{b.classList.remove('loading');}});
// On a phone the map takes the whole screen while a point is picked; beside the list it only says it can be clicked.
function picking(on,full=false){
  $('#explore').classList.toggle('picking',on&&full);$('#pick-banner').hidden=!on;$('#pick-cancel').hidden=!full;
  $('#pick-banner span').textContent=full?'点一下地图，选择出发点':'也可以在地图上点出发地';
  state.map.pick=on?'origin':null;mapView.setPick(state.map.pick);if(full||!on)requestAnimationFrame(()=>mapView.resize());
}
$('#ask-mappick').addEventListener('click',()=>{if(!mapView.ready){if(state.mapDeferred)startMap();originAlert('地图还在加载，请稍等几秒再试。');return;}picking(true,true);});
$('#pick-cancel').addEventListener('click',()=>picking(false));
async function pickMapLocation(which,location){
  if(state.busy||state.map.pick!==which)return;picking(false);
  try{const r=await api('/api/location',{location});await setOrigin({...r.point,name:shortPlace(r.point.name),address:'地图上选的点 · '+r.point.name});}catch(e){originAlert(e.message,e.code);}
}

// ---------- step 2: preferences ----------
// Whole place names only: drop the last name until the line fits instead of cutting one in half ("苏州博…").
function updateExamples(){
  for(const card of document.querySelectorAll('.style-card')){
    const span=card.querySelector('[data-examples]'),names=examplesFor(card.dataset.style,state.origin,prefs.hours,prefs.mode),items=names.length?names:STYLE_DESC[card.dataset.style].split(' · ');
    let k=items.length;span.textContent=items.join('、');
    while(k>1&&span.scrollWidth>span.clientWidth){k--;span.textContent=items.slice(0,k).join('、');}
  }
}
let gridWidth=0;
if('ResizeObserver' in window)new ResizeObserver(([e])=>{const w=Math.round(e.contentRect.width);if(w!==gridWidth){gridWidth=w;updateExamples();}}).observe($('.style-grid'));
function prefsChanged(){syncSentence();updateExamples();updateSend();}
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
function hoursAuto(on){hoursTouched=!on;}
for(const group of document.querySelectorAll('.seg'))for(const b of group.querySelectorAll('button'))b.addEventListener('click',()=>{
  const g=group.dataset.group;prefs[g]=g==='hours'?Number(b.dataset.v):b.dataset.v;pressSeg(g,b.dataset.v);
  if(g==='hours')hoursAuto(false);
  if(g==='days'&&!hoursTouched){prefs.hours=DAY_HOURS[b.dataset.v];pressSeg('hours',prefs.hours);}
  prefsChanged();openPanel(null);document.querySelector(`[data-word="${g}"]`).focus({preventScroll:true});
});
// Puts a session's conditions back into the form, so what the left panel shows is what the next search uses.
function showPrefs(p){
  Object.assign(prefs,{styles:[...(p.styles?.length?p.styles:['classic'])],days:DAYS_LABEL[p.days]?p.days:'weekend',hours:p.hours||DAY_HOURS[p.days]||3,mode:MODE_LABEL[p.mode]?p.mode:'any'});
  syncStyleCards();pressSeg('days',prefs.days);pressSeg('hours',prefs.hours);pressSeg('mode',prefs.mode);prefsChanged();
}
document.querySelectorAll('[data-done]').forEach(b=>b.addEventListener('click',()=>{const w=b.closest('[data-panel]').dataset.panel;openPanel(null);document.querySelector(`[data-word="${w}"]`).focus({preventScroll:true});}));
const currentPrefs=()=>({...prefs,styles:[...prefs.styles],note:$('#ask-input').value.trim()});
$('#ask-input').addEventListener('input',prefsChanged);
// Whether the sentence still says what the results on screen were found for.
function conditionsChanged(){
  const s=state.session;if(!s?.rounds.length||!state.origin)return false;
  const a=currentPrefs(),b=s.prefs||{},set=v=>[...(v||[])].sort().join();
  return state.origin.location!==s.origin?.location||state.origin.name!==s.origin?.name||set(a.styles)!==set(b.styles)||a.days!==b.days||Number(a.hours)!==Number(b.hours)||a.mode!==b.mode||(a.note||'')!==(b.note||'');
}
// Under results the button appears only when it has something to do: the sentence changed, or this result (one place, an
// old round) cannot be continued from the list. "再推一批" under the list asks for more of the same.
let wasChanged=false;
function updateSend(){
  const changed=conditionsChanged(),s=state.session,shown=hasResults()&&!$('#result-section').hidden,b=$('#ask-send');
  $('#ask-cta').hidden=shown&&!changed&&!state.busy&&!s.direct&&!s.readOnly;
  $('#result-section').classList.toggle('stale',shown&&(changed||state.busy&&!unsettled(lastRound(s))&&lastRound(s).summary!==null));
  $('#ask-hint').textContent=!state.origin||state.busy?'':prefs.days==='day'&&prefs.hours>=4?'当天来回路上较久，建议至少住一晚。':shown?'':'大约半分钟，结果会一个个出来。';
  if(shown&&wasChanged&&!changed&&!state.busy)liveMap();
  wasChanged=changed;if(state.busy)return;
  b.textContent=!state.origin?'先填从哪里出发':shown?'按新条件找':'找找能去哪';
}
$('#ask-form').addEventListener('submit',e=>{e.preventDefault();if(state.busy)return;if(!state.origin){needOrigin();return;}openPanel(null);startSession();});

// ---------- progress ----------
const STEPS=['AI 挑地方','高德查单程','天气和总结'],HEADS=['大约半分钟，结果会一个个出来','正在查单程','正在查天气、写总结'];
const progress={timer:null,start:0,step:0,headline:'',final:null,note:''};
function progressNode(){
  const p=progress,secs=Math.round((Date.now()-p.start)/1000);
  return node('div',{class:'ask-progress'},
    node('div',{class:'ap-head'},node('strong',{},p.headline||HEADS[Math.min(p.step,2)]),node('span',{class:'ap-time'},`${secs} 秒`)),
    node('ol',{class:'ap-steps'},STEPS.map((label,i)=>node('li',{class:i<p.step?'done':i===p.step?'active':'todo'},label))),
    p.note?node('p',{class:'hint'},p.note):null);
}
function renderProgress(){
  const p=progress;if(!p.start)return;
  $('#ask-log').replaceChildren(p.final?node('p',{class:p.final.kind},p.final.text):progressNode());
}
function startProgress(){clearInterval(progress.timer);Object.assign(progress,{start:Date.now(),step:0,headline:'',final:null,note:''});progress.timer=setInterval(renderProgress,1000);renderProgress();}
function endProgress(text,kind){clearInterval(progress.timer);progress.final={text,kind};renderProgress();announce(text);}
function setBusy(on){
  if(on){leaveExample();if(state.mapDeferred)startMap();}
  state.busy=on;$('#ask-form').classList.toggle('busy',on);$('#ask-send').disabled=on;
  if(on)$('#ask-send').textContent='正在找…';updateSend();
  document.querySelectorAll('#next-round button,#next-round input,#results [data-act="retry"]').forEach(b=>b.disabled=on);
}

// ---------- rounds ----------
const FATAL=['NOT_CONFIGURED','PROVIDER_AUTH','PROVIDER_LIMIT','RATE_LIMITED','AI_UNAVAILABLE','AI_NOT_CONFIGURED'];
// Errors that make the whole round meaningless; anything else (rate limits) keeps the places already checked.
const wholeRound=e=>['NOT_CONFIGURED','PROVIDER_AUTH'].includes(e?.code)||/^AI_/.test(e?.code||'');
const lastRound=s=>s?.rounds[s.rounds.length-1];
const pick=(s,x)=>pickMode(x.leg,s.prefs.mode,s.prefs.hours);
const minutesOf=sec=>sec==null?null:Math.round(sec/60);
// The places with a usable time that the visitor did not turn down, as /api/ask/finish takes them.
const placesOf=(s,r)=>r.spots.filter(x=>x.leg&&x.status!=='rejected').map(x=>({x,p:pick(s,x)})).filter(({p})=>p.seconds!=null&&!p.estimate).map(({x,p})=>({
  name:x.spot.name,amapName:x.spot.amapName||x.spot.name,city:x.spot.city,adcode:x.spot.adcode,location:x.spot.location,straightKm:x.straightKm,
  oneWayMinutes:minutesOf(p.seconds),oneWayText:about(partOf(x.leg,p)).replace('约 ',''),mode:p.mode,rail:p.mode==='transit'&&!!x.leg.transit?.rail,rough:p.rough,fits:p.fits,contrast:p.fits&&contrastOf(x.straightKm,x.leg,p.mode,p.seconds),
  style:x.style||'',level:x.spot.level||null,rating:x.spot.rating??null}));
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
  if(!c||c.proposed==null)return `已挑出 ${n} 个地方`;
  const filled=c.filled||0;return `AI 提了 ${c.proposed} 个，高德核对后留下 ${Math.max(0,(c.kept??n)-filled)} 个${filled?`（另补 ${filled} 个）`:''}`;
}
async function startSession(){
  const prev=state.session;
  state.session={id:crypto.randomUUID(),savedAt:new Date().toISOString(),origin:state.origin,prefs:currentPrefs(),rounds:[],liked:[],rejected:[]};
  await runRound({});
  // A first round that failed outright leaves the previous results on screen and reachable.
  if(!state.session.rounds.length&&prev?.rounds.length){state.session=prev;renderSession();}
  updateSend();
}
async function runRound({direction='',label=''}){
  const s=state.session;if(!s||state.busy)return;
  progress.step=0;setBusy(true);startProgress();announce('开始找地方：AI 先挑，再用高德逐个查单程时间。');
  const last=lastRound(s),number=s.rounds.length+1;
  // The last places stay readable but faded until the new ones arrive (updateSend); the progress shows above them.
  sideTop($('#ask-log'));if(last)progress.note=label||direction?`按“${label||direction}”再挑一批`:'';
  let round=null;
  try{
    const all=s.rounds.flatMap(r=>r.spots);
    const plan=await api('/api/ask/plan',{origin:s.origin,prefs:s.prefs,round:{number,liked:refsOf(s,s.liked),rejected:refsOf(s,s.rejected),shown:all.map(x=>placeRef(s,x)),
      lastRound:last?last.spots.map(x=>{const p=pick(s,x);return {name:x.spot.name,straightKm:x.straightKm,minutes:minutesOf(p.seconds),fits:p.fits};}):[],direction,profile:last?.profile||''}});
    s.input=plan.input;
    round={number,direction,label,input:{...s.input},prefs:{...s.prefs},profile:plan.profile??plan.round?.profile??'',checked:plan.checked||null,queriedAt:new Date().toISOString(),spots:plan.spots.map(x=>({...x,status:'pending',leg:null})),summary:null,directions:[],weather:[]};
    s.rounds.push(round);state.selected=null;state.map.frame='all';progress.step=1;progress.headline=checkedText(round.checked,round.spots.length);
    renderSession(true);renderProgress();announce(progress.headline);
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
    sortRound(s,round);progress.step=2;progress.headline='';if(state.selected==null)openBest(round);renderSession();if(state.map.frame==='all')fitMap();renderProgress();
    const places=placesOf(s,round);
    // Nothing to sum up: say so here instead of sending an empty request the server must refuse.
    if(stop?.code==='PROVIDER_LIMIT'){round.limited=true;round.summary=stop.message;}
    else if(!places.length&&round.spots.some(x=>pick(s,x).estimate))round.summary='时刻或接驳信息不全，无法判断是否在单程上限内。';
    else if(!places.length)round.summary=skipped?'这批都没来得及查，过一分钟再点“重新查”':'这批都没查到可用的单程时间，换个方向或放宽条件再试试';
    else try{
      const asked={hours:s.prefs.hours,mode:s.prefs.mode};
      const fin=await api('/api/ask/finish',{input:s.input,prefs:s.prefs,round:{liked:refsOf(s,s.liked),rejected:refsOf(s,s.rejected)},places});
      // Keep the summary for a limit loosened while the request was in flight.
      const changed=s.prefs.hours!==asked.hours||s.prefs.mode!==asked.mode;
      Object.assign(round,{weather:Array.isArray(fin.weather)?fin.weather:[]});
      if(!changed)Object.assign(round,{summary:fin.summary||'',directions:Array.isArray(fin.directions)?fin.directions:[]});
      else if(round.summary===null)round.summary='';
    }catch{if(round.summary===null)round.summary='';}
    progress.step=3;renderSession();storeSession(s);
    const secs=Math.round((Date.now()-progress.start)/1000);
    if(stop?.code==='PROVIDER_LIMIT'){endProgress(stop.message,'warning');providerLimitFeedback(stop.message);}
    else if(skipped)endProgress(`有 ${skipped} 个地方没来得及查（服务太忙），过一分钟再点“重新查”`,'warning');
    else{const failed=round.spots.filter(x=>x.status==='fail').length;
      if(failed)endProgress(`查到 ${round.spots.length-failed} 个，还有 ${failed} 个没查到，可以点“重新查”`,'warning');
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
const clockOf=at=>at?new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date(at)):'';
const whenOf=at=>{const day=v=>new Date(v+8*3600000).toISOString().slice(0,10),d=day(Date.parse(at));return (d===day(Date.now())?'':md(d)+' ')+clockOf(at);};
const TRANSIT_TEXT=t=>!t?'公共交通':t.via==='station'||t.rail&&withTaxi(t)?(railWord(t)==='火车'?'火车+打车':'高铁+打车'):t.rail?railWord(t):'公共交通';
// A slow answer keeps its real name: G, C and D trains are never called "慢车" (live 2026-12-10: G3078 to 惠州北 was).
function transitName(l,prefMode){const t=l.transit;if(isSlow(l))return t.rail?TRANSIT_TEXT(t):'公交换乘';if(prefMode==='rail'&&t.rail===false)return '公共交通（没查到高铁）';return TRANSIT_TEXT(t);}
// The row has room for the plain name only; what was preferred and not found is said in the opened place.
const modeName=(l,p)=>p.mode==='drive'?'自驾':transitName(l,'any');
// Every place of the round on the map, thin lines from the origin; the opened place also has its real route.
function liveMap(animate=false,fit=false){
  const s=state.session,r=lastRound(s);if(!r)return;
  const sel=r.spots[state.selected]?.leg?state.selected:null,m=state.map;
  const shown=r.spots.map((x,i)=>({x,i,p:pick(s,x)})).filter(({x})=>x.status!=='rejected');
  m.points=[originPoint(s.origin),...shown.map(({x,i,p})=>({name:x.spot.name,label:x.spot.name,time:x.leg?(p.seconds==null?'没查到':duration(p.seconds)):x.status==='fail'?'没查到':'查询中…',
    location:x.spot.location,comparisonIndex:i,pending:!x.leg,dim:!!x.leg&&!p.fits}))];
  m.spokes=shown.filter(({x,i,p})=>x.leg&&p.seconds!=null&&i!==sel).map(({x,p})=>({from:s.origin.location,to:x.spot.location,dim:!p.fits,animate:animate&&!x.drawn}));
  r.spots.forEach(x=>{if(x.leg)x.drawn=true;});
  m.legs=[];m.ends=null;
  if(sel!=null){
    const x=r.spots[sel],l=x.leg,t=l.transit,mode=pick(s,x).mode;
    // The route the card shows: real driving geometry, rail to the station then a taxi, or the bus/metro legs.
    m.legs=mode==='drive'?(l.drive?.path?.length?[{mode:'自驾',path:l.drive.path}]:[])
      :mode==='transit'&&t?.via==='station'?[...(t.toStationLegs||[]),...(t.transferPath?.length?[{mode:'出租车',path:t.transferPath}]:[])]
      :mode==='transit'?(t?.routes?.[0]?.legs||[]):[];
    m.ends={from:s.origin.location,to:x.spot.location};
  }
  renderRuler();drawMap(fit);
}
// The round laid out by time: how long each place takes, with its straight-line distance beside the name. A place twice
// as far can sit on the left of a nearer one, which is what this page is about.
function renderRuler(){
  const box=$('#ruler'),s=state.session,r=lastRound(s),h=s?.prefs.hours;
  const items=(r?.spots||[]).map((x,i)=>({x,i,p:pick(s,x)})).filter(({x,p})=>x.status!=='rejected'&&x.leg&&p.seconds!=null&&!p.estimate&&!p.rough).sort((a,b)=>a.p.seconds-b.p.seconds);
  if(!items.length||s.direct){box.hidden=true;return;}
  box.hidden=false;
  const last=Math.ceil(items.at(-1).p.seconds/3600),max=Math.max(h,Math.min(last,h+2)),width=(box.clientWidth||700)-96,at=sec=>sec/3600/max*100;
  const ends={up:-1e9,down:-1e9},ticks=[];
  for(const {x,i,p} of items){
    if(p.seconds>max*3600)continue;
    const px=at(p.seconds)/100*width,n=x.spot.name.length,half={up:Math.max(n*6,30)+6,down:(n*12+56)/2+6},side=['up','down'].find(k=>px-half[k]>ends[k]);
    if(side)ends[side]=px+half[side];
    ticks.push(node('button',{type:'button',class:`tick ${side||'bare'}${state.selected===i?' on':''}${p.fits?'':' over'}`,'data-i':i,style:`left:${at(p.seconds).toFixed(2)}%`,title:`${x.spot.name}，${duration(p.seconds)}，直线 ${x.straightKm} 公里`,'aria-label':`${x.spot.name}，${duration(p.seconds)}，直线 ${x.straightKm} 公里`,onclick:()=>selectSpot(i,{scroll:true})},
      side?node('span',{},node('strong',{},x.spot.name),node('small',{},`${x.straightKm} 公里`)):null));
  }
  box.replaceChildren(node('div',{class:'axis'},node('i',{class:'within',style:`width:${at(h*3600).toFixed(2)}%`}),
    ...Array.from({length:max+1},(_,k)=>node('span',{class:'hour',style:`left:${(k/max*100).toFixed(2)}%`},k?`${k} 小时`:'出发')),...ticks));
}
// A place pointed at in one of the three views (list, map, ruler) is marked in the other two.
function link(i,on){for(const el of document.querySelectorAll(`#spot-${i},.tick[data-i="${i}"],.pin[data-i="${i}"]`))el.classList.toggle('hot',on);}
for(const type of ['mouseover','mouseout'])$('#explore').addEventListener(type,e=>{const el=e.target.closest?.('.spot-card,.tick,.pin[data-i]');if(el)link(el.dataset.i,type==='mouseover');});
const unsettled=r=>r.spots.some(x=>x.status==='pending'||x.status==='active');
const weekday=d=>'周'+'日一二三四五六'[new Date(d+'T00:00:00Z').getUTCDay()];
function renderResultInfo(s,r){
  // Place names wrap as a whole when they can ("从广州市中心 / 出发", not "从广州市中 / 心出发").
  const keep=t=>node('span',{class:'nb'},t),live=r.spots.filter(x=>x.status!=='rejected');
  $('#results-title').replaceChildren(...(s.direct?['从',keep(s.origin.name),'到',keep(r.spots[0]?.spot.name||'目的地')]:[unsettled(r)?'正在查单程时间':'单程，从近到远']));
  // Only the day: times are door to door for whichever train is taken, not for one leaving hour.
  const when=(r.input?.departure||s.input?.departure)?.slice(0,10);
  $('#result-meta').textContent=[when?`${md(when)} ${weekday(when)}出发`:'出发日期未记录',s.direct?'':`${live.length} 个地方`,r.number>1?`第 ${r.number} 轮`:''].filter(Boolean).join(' · ');
  const head=[];
  // An old result says so, and what to do about it is right there.
  if(isRecording(s))head.push(node('p',{class:'record-note'},'这是 2026-12-22 查好的例子，不是最新的。',node('button',{type:'button',onclick:()=>{openPanel('origin');sideTop();$('#ask-origin-input').focus({preventScroll:true});}},'换成我的出发地')));
  else if(state.savedRound===r)head.push(node('p',{class:'record-note'},...(s.readOnly&&!r.prefs?['旧记录，没有保存这一轮的条件，按最后一轮的条件显示。']:s.readOnly||s.direct?['之前查过的结果，出发前请重新查一次。']:['之前查过的结果，路况和车次会变。',node('button',{type:'button',onclick:()=>$('#ask-form').requestSubmit()},'重新查一次')])));
  if(!s.direct&&live.length&&r.summary!==null){
    let line=r.summary;
    if(r.limited){
      const checked=placesOf(s,r);
      if(checked.length){
        const note=live.some(x=>x.status==='fail')?`其余没查成，${r.summary}`:'';
        line=`已查到 ${checked.length} 个，其中 ${checked.filter(p=>p.fits).length} 个在 ${s.prefs.hours} 小时内。${note}`;
      }
    }else if(r.relaxed){
      const n=live.filter(x=>pick(s,x).fits).length;
      line=n?`${r.relaxed}后，有 ${n} 个地方单程在 ${s.prefs.hours} 小时内。`:`${r.relaxed}后，暂时没找到符合条件的地方。`;
    }else if(!line&&!live.some(x=>x.leg&&pick(s,x).seconds!=null)){
      line='这批都没查到可用的单程时间，换个方向或放宽条件再试试。';
    }
    // Rejecting a place before or after the summary arrives has the same effect. Undo restores the original.
    if(line&&!r.spots.some(x=>x.status==='rejected'&&String(line).includes(x.spot.name)))head.push(node('p',{class:'summary-line'},line));
    const relaxers=noFitActions(s,r);if(relaxers)head.push(relaxers);
  }
  $('#result-info').replaceChildren(...head);
}
function renderSession(fit=false){
  const s=state.session,r=lastRound(s);if(!r)return;
  // Rebuilding the list must not fold up a "怎么去" the visitor is reading (cards are keyed by place name).
  const openKeys=new Set([...document.querySelectorAll('#results details.how[open]')].map(d=>d.closest('.spot-card')?.dataset.key)),overOpen=!!$('#results details.over-group[open]');
  $('#result-section').hidden=false;$('#explore').classList.add('has-results');$('#explore').classList.toggle('is-direct',!!s.direct);
  $('#results').replaceChildren(node('div',{id:'result-info'}),...groupedCards(s,r),...(unsettled(r)?[]:[driveNote(s,r),s.direct?null:aboutRound(s,r)].filter(Boolean)));
  renderResultInfo(s,r);
  const g=$('#results details.over-group');
  if(g&&(overOpen||g.querySelector('.spot-card.active')))g.open=true;
  for(const card of document.querySelectorAll('#results .spot-card'))if(openKeys.has(card.dataset.key)){const d=card.querySelector('details.how');if(d){d.dataset.restored='1';d.open=true;fillReturn(Number(card.dataset.i),d);}}
  renderNextRound();updateSend();liveMap(true,fit);
}
// The day in the heading is the day of the trip; a drive is timed with the traffic of the moment it was looked up.
function driveNote(s,r){
  const at=r.spots.filter(x=>x.leg&&pick(s,x).mode==='drive').map(x=>x.leg.drive?.at).filter(Boolean).sort().at(-1);
  return at?node('p',{class:'fineprint list-note'},`自驾按 ${whenOf(at)} 的路况算，出发那天可能更久。`):null;
}
// How the list came about: what the AI proposed, what AMap turned away and why. Below the list, for whoever asks.
function aboutRound(s,r){
  const c=r.checked,filled=c?.filled||0,rows=[];
  if(c?.proposed)rows.push(node('p',{},`AI 提了 ${c.proposed} 个地方，用高德核对后留下 ${Math.max(0,(c.kept??r.spots.length)-filled)} 个${filled?`，又按风格补了 ${filled} 个`:''}。`));
  if(r.profile)rows.push(node('p',{class:'profile-bar'},r.profile));
  if(c?.dropped?.length)rows.push(node('p',{},'没有列出来的：'),node('ul',{},c.dropped.map(d=>node('li',{},`${d.name}：${d.reason}`))));
  return rows.length?node('details',{class:'about-round'},node('summary',{},'这几个地方是怎么挑的'),...rows):null;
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
  if(!r.limited){r.relaxed=what;r.summary='';}
  openBest(r);renderSession(true);if(!state.busy)storeSession(s);
}
function groupedCards(s,r){
  const cards=r.spots.map((x,i)=>({x,i}));
  // A direct lookup is one place the visitor asked for: never fold it away.
  if(unsettled(r)||s.direct)return cards.map(({x,i})=>cardNode(x,i));
  const h=s.prefs.hours,groups=new Map();
  for(const c of cards){
    // A card the visitor turned down stays where it was, so undoing it puts nothing out of place.
    const st=c.x.status==='rejected'?(c.x.prevStatus||'done'):c.x.status,p=pick(s,c.x);
    const key=st!=='done'||p.seconds==null?'none':p.estimate?'estimate':p.fits?'fits':'over';
    if(!groups.has(key))groups.set(key,[]);groups.get(key).push(cardNode(c.x,c.i));
  }
  const get=k=>groups.get(k)||[],titled=(k,title)=>get(k).length?[node('h3',{class:'group-title'},title),...get(k)]:[],over=get('over');
  // The folded row says it once; the opened group lists the places without a second heading.
  return [...get('fits'),...(over.length?[node('details',{class:'over-group'},node('summary',{},get('fits').length?`另有 ${over.length} 个超过 ${h} 小时`:`这 ${over.length} 个都超过 ${h} 小时`),...over)]:[]),
    ...titled('estimate','时间仅供参考'),...titled('none','没查到路线')];
}
// The place opened for the visitor when a round ends: the one farthest away among those that are quick to reach.
function openBest(r){
  const s=state.session,places=placesOf(s,r),name=(selectHero(places,s.prefs.mode)||places.find(p=>p.fits))?.name;
  const i=r.spots.findIndex(x=>x.spot.name===name);
  state.selected=i<0?null:i;state.map.frame='all';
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
  if(w.outside)return {parts:[[state.savedRound===r||isRecording(state.session)?'查的时候还没有出发那天的预报，只有：':'出发那天还没有预报，近几天：',false],...days.map(d=>[dayText(d),true])],wet:false};
  return {parts:[...days.map(d=>[dayText(d),true]),...(w.partial?[['之后几天还没有预报',false]]:[])],wet:days.some(d=>/雨|雪/.test(`${d.day}${d.night}`))};
}
const pad=n=>String(n).padStart(2,'0');
function bigTime(sec){const m=Math.round(sec/60),h=Math.floor(m/60),r=m%60,b=v=>node('b',{},v);return h?[b(h),'小时',...(r?[b(pad(r)),'分']:[])]:[b(r),'分'];}
// One line of the timetable; opened, it shows the photo, what the time is made of and the other way of getting there.
function cardNode(x,i){
  const s=state.session,sp=x.spot,l=x.leg,p=pick(s,x),sec=p.seconds,done=x.status==='done',open=state.selected===i&&!!l;
  if(x.status==='rejected')return node('article',{class:'spot-card rejected',id:'spot-'+i,'data-key':sp.name,'data-i':i},node('span',{},`不再推荐 ${sp.name}`),s.readOnly?null:node('button',{type:'button',onclick:()=>react(i,'undo')},'撤销'));
  const part=l&&partOf(l,p),timed=done&&sec!=null;
  const time=node('span',{class:'time'},timed?node('strong',{},...bigTime(sec)):node('em',{},x.status==='fail'||done?'没查到':'查询中'),
    timed&&part?.rail&&!part.typical?node('small',{},'按最快的车'):null);
  return node('article',{class:`spot-card${l&&!p.fits?' dim':''}${done||x.status==='fail'?'':' loading'}${open?' active':''}`,id:'spot-'+i,'data-key':sp.name,'data-i':i},
    node('button',{type:'button',class:'spot-pick','aria-expanded':String(open),disabled:!l,onclick:()=>selectSpot(i)},time,
      node('span',{class:'name'},node('strong',{},sp.name),node('small',{},[sp.city?String(sp.city).replace(/市$/,''):'',sp.level||'',sp.rating?`${sp.rating} 分`:''].filter(Boolean).map(v=>node('span',{},v)))),
      node('span',{class:'way'},timed?modeName(l,p):'',node('small',{},`直线 ${x.straightKm} 公里`))),
    x.status==='fail'?node('p',{class:'row-note'},x.error||'高德没有查到可用的路线',s.readOnly?null:node('button',{type:'button','data-act':'retry',disabled:state.busy||null,onclick:()=>retrySpot(i)},'重新查')):null,
    open?openedNode(x,i,p):null);
}
function openedNode(x,i,p){
  const s=state.session,r=lastRound(s),sp=x.spot,l=x.leg,h=s.prefs.hours,sec=p.seconds,liked=s.liked.includes(sp.name),w=weatherOf(r,sp.name),rail=p.mode==='transit'&&!!l.transit?.rail;
  const far=p.fits&&contrastOf(x.straightKm,l,p.mode,sec);
  return node('div',{class:'opened'},
    sp.photos?.[0]?node('img',{class:'photo',src:sp.photos[0],alt:sp.name+'实景',referrerpolicy:'no-referrer',onerror:e=>e.target.remove()}):null,
    x.highlight||far?node('p',{class:'highlight'},x.highlight||'',far?node('em',{},'看着远，其实很近'):null):null,
    p.rough?node('p',{class:'warning'},ROUGH_TEXT+'。'):null,
    rail&&l.transit.routes?.[0]?.timing?.kind!=='clock'?node('p',{class:'warning'},railNote(l.transit)+'。'):null,
    !p.fits&&!p.estimate&&sec!=null&&s.direct?node('p',{class:'warning'},`超过你设的 ${h} 小时。`):null,
    splitNode(l,p),compareNode(l,p,s.prefs),
    l.railUnavailable?node('p',{class:'fineprint'},'原铁路方案换乘时间不够，已从比较中排除。'):null,
    !p.fits&&x.straightKm>=400&&(x.straightKm>=500||sec>=8*3600)?node('p',{class:'fineprint'},'这么远，坐飞机可能更快（暂不含航班）。',node('a',{href:'https://flights.ctrip.com/',target:'_blank',rel:'noreferrer'},'查机票')):null,
    w?node('p',{class:'weather'},...w.parts.flatMap(([text,keep],k,a)=>[k&&a[k-1][1]?(keep?'，':'；'):'',node('span',{class:keep?'nb':null},text)])):null,
    node('div',{class:'spot-actions'},
      node('details',{class:'how',ontoggle:e=>{const d=e.target;if(d.dataset.restored){delete d.dataset.restored;return;}if(d.open){fillReturn(i,d);revealDetails(d);}}},node('summary',{},listsTrains(s,x,p)?'车次、路线和返程':'路线和返程'),detailNode(x)),
      s.direct||s.readOnly?null:node('button',{type:'button',class:liked?'on':null,'data-act':'like','aria-pressed':String(liked),onclick:()=>react(i,'like')},liked?'已喜欢这类':'喜欢这类'),
      s.direct||s.readOnly?null:node('button',{type:'button','data-act':'reject',onclick:()=>react(i,'reject')},'不想去')));
}
// What the time of a train trip is made of, each stretch as wide as it is long.
function splitNode(l,p){
  if(p.mode!=='transit'||!l.transit?.rail)return null;
  const items=transitItems(l.transit);if(!items)return null;
  const groups=[];
  for(const v of items)if(v.sec){if(groups.at(-1)?.part===v.part)groups.at(-1).sec+=v.sec;else groups.push({part:v.part,label:v.label,sec:v.sec});}
  const shown=splitMinutes(groups.map(g=>g.sec));
  const wide=k=>`flex-grow:${Math.round(shown[k]/60)}`;
  return node('div',{class:'split'},node('div',{class:'bar','aria-hidden':'true'},...groups.map((g,k)=>shown[k]?node('i',{class:g.part,style:wide(k)}):null)),
    node('div',{class:'parts'},...groups.map((g,k)=>shown[k]?node('span',{style:wide(k)},g.label,node('b',{},duration(shown[k]))):null)));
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
function railFare(leg){
  return leg.seat?`${leg.seat.name}约 ${money(leg.seat.price)}`:seatText(leg.seats);
}
function legView(leg,endName,shown=null,startName=''){
  const label=legLabel(leg),name=leg.name||'',seat=leg.mode==='铁路'?railFare(leg):'',sec=shown??leg.duration;
  // No train number or clock from AMap: 7 of its 25 trains were not in the day's timetable (2026-12-22). The list above has them.
  if(leg.mode==='铁路')return node('div',{class:'leg rail'},node('strong',{},label),node('p',{},`${leg.from} → ${leg.to}`),node('p',{},[sec==null?'耗时未提供':leg.typical?`多数车 ${duration(sec)}${sec-leg.duration>=300?`，最快 ${duration(leg.duration)}`:''}`:`最快约 ${duration(sec)}`,seat].filter(Boolean).join(' · ')));
  const title=/^(地铁|轨道交通)/.test(name)||name.startsWith(leg.mode)||name.startsWith(label)||/接驳/.test(name)?name:`${label} · ${name}`;
  return node('div',{class:'leg'},node('strong',{},title),leg.from||leg.to?node('p',{},`${leg.from||startName||'出发'} → ${leg.to||endName||'目的地'}`):null,node('p',{},sec!=null?duration(sec):'耗时未提供'));
}
const stepRow=(title,text)=>node('div',{class:'leg'},node('strong',{},title),text?node('p',{},text):null);
// Rounds each part so the parts add up to the rounded total the card shows.
function splitMinutes(parts){let acc=0,shown=0;return parts.map(v=>{acc+=Math.max(0,v||0);const m=Math.round(acc/60)-shown;shown+=m;return m*60;});}
const asStation=n=>n?(/站$/.test(n)?n:n+'站'):'车站';
// Every stretch of the way a card shows, in order. The taxi replaces only the original last mile: keep the full recorded
// route as evidence, but use only the legs behind this total.
function transitItems(t){
  if(t.via!=='station'){
    const route=t.routes?.[0];if(!route?.legs?.length)return null;
    // A rail route's station time joins AMap's wait ("进站候车"); old sessions without a train keep their allowance row.
    const buffer=t.bufferSeconds??1800,train=hasTrain(route);
    return routeItems({...route,duration:route.duration??t.seconds-buffer},{tail:!train&&buffer>0?[{sec:buffer,render:v=>stepRow('出发前后预留',duration(v))}]:[],station:train?buffer:0});
  }
  const arrive=t.station?.name||'车站';
  let route=t.routes?.[0];
  if(!route?.timing&&t.railLeg){
    // Earlier station records retained a summary instead of all leg durations.
    const rl=t.railLeg;
    route={duration:t.railSeconds,legs:[{mode:'步行',duration:t.accessSeconds},{mode:'铁路',...rl,duration:rl.seconds},...(t.afterSeconds?[{mode:'公交',name:asStation(rl.to)+'到'+arrive,duration:t.afterSeconds}]:[])]};
  }
  if(!route?.legs?.length)return null;
  const taxi={sec:t.transferSeconds,part:'after',label:'换乘打车',render:v=>stepRow(arrive+'打车到景区',`约 ${duration(v-600)}，另留 10 分钟换乘`)};
  return routeItems(route,{endName:arrive,tail:[taxi],station:t.bufferSeconds??0,compact:true});
}
const hasTrain=route=>(route?.legs||[]).some(g=>g.mode==='铁路');
function routeItems(route,{endName='',lead=[],tail=[],station=0,startName='',compact=false}={}){
  const time=route.timing,legs=time?route.legs.slice(0,time.rides.length):route.legs;
  const first=legs.findIndex(l=>l.mode==='铁路'),items=[...lead],before={part:'before',label:first>0?'去车站':''};
  const add=(title,sec,more)=>items.push({sec,...more,render:v=>stepRow(title,'约 '+duration(v))});
  const sum=legs.reduce((s,l)=>s+(l.duration||0),0);
  const extra=time?.extra??Math.max(0,route.duration-sum)+station;
  const unscheduled=first>=0&&(!time||time.kind==='estimate'&&!time.waits[first]);
  const combine=compact&&first>0&&legs.slice(0,first).every(l=>l.duration!=null);
  if(combine)add('市内到'+asStation(legs[first].from),legs.slice(0,first).reduce((s,l)=>s+l.duration,0),before);
  for(let i=combine?first:0;i<legs.length;i++){
    const l=legs[i],wait=unscheduled&&i===first?extra:time?.waits[i],rail=l.mode==='铁路';
    if(wait)add(i===first?'进站候车':'换乘候车',wait,i===first?{part:'wait',label:'进站'}:{part:'change',label:'换乘'});
    items.push({sec:time?.rides[i]??l.duration,keep:rail,...(rail?{part:'rail',label:legLabel(l)}:i<first?before:{part:'after',label:l.mode==='出租车'?'打车':'下车后'}),render:v=>legView(l,i===legs.length-1?endName:'',v,i===0?startName:'')});
  }
  if(!unscheduled&&extra)add(first<0?'候车':'其余换乘时间（估算）',extra,{part:'change',label:'换乘'});
  items.push(...tail);
  return items;
}
function itemRows(items){
  const shown=splitMinutes(items.map(v=>v.sec));
  return items.flatMap((item,i)=>item.sec==null?[item.render(null)]:shown[i]||item.keep?[item.render(shown[i])]:[]);
}
const railNote=t=>!t?.rail?'':t.routes?.[0]?.timing?.kind!=='clock'?'时刻或接驳信息不全，耗时仅供参考':t.typical?'':'按较快的车次算';
// How long before departure to set off, then the day's trains that can still be caught from `start` ("YYYY-MM-DDTHH:MM").
// When the day's trains are not available the text points to 12306.
function leaveNote(t,start,lead=0,from='出门'){
  const r=t?.routes?.[0],i=r?.timing?.kind==='clock'?r.legs.findIndex(l=>l.mode==='铁路'):-1;if(i<0)return null;
  const before=lead+r.legs.slice(0,i).reduce((n,l)=>n+(l.duration||0),0)+r.timing.waits[i],l=r.legs[i];
  const source=node('span',{},t.typical?'':'这里按较快的车次算，多数车会更久，班次请查 12306。'),slot=node('div',{class:'trains-slot'});
  // Each lookup is paid for and every card is drawn with its details closed, so the lookup waits for showTrains.
  // One change of trains needs two timetables that fit together: leave that to 12306.
  if(start&&!isRecording(state.session)&&oneTrain(r))slot.fill=()=>fillTrains(slot,l,start,before,from,t.typical);
  // Use the same lead time for the advice and the cutoff, including a taxi on the way back.
  return node('div',{},node('p',{class:'subtext'},`发车前约 ${duration(Math.ceil(before/60)*60)}${from}。`,source),slot);
}
const oneTrain=r=>r?.legs?.filter(v=>v.mode==='铁路').length===1;
// Whether the opened line will ask for the day's trains (leaveNote), so that its name promises what it holds.
function listsTrains(s,x,p){const r=x.leg?.transit?.routes?.[0];return p.mode==='transit'&&!isRecording(s)&&r?.timing?.kind==='clock'&&oneTrain(r);}
const trainJobs=new Map();
function showTrains(details){for(const slot of details.querySelectorAll('.trains-slot')){const fill=slot.fill;slot.fill=null;fill?.();}}
async function fillTrains(slot,leg,start,before,from,typical){
  // Without the day's trains the place says so, unless the line above already points to 12306 (leaveNote).
  const none=()=>slot.replaceChildren(...(typical?[node('p',{class:'subtext'},'当天车次没有查到，班次请查 12306。')]:[]));
  const [date,time]=start.split('T'),id=[leg.from,leg.to,date].join('|');
  slot.append(node('p',{class:'waiting'},'正在查当天车次…'));
  try{
    if(!trainJobs.has(id))trainJobs.set(id,api('/api/trains',{from:leg.from,to:leg.to,date}));
    const {trains}=await trainJobs.get(id),earliest=time.slice(0,2)*60+ +time.slice(3,5)+Math.ceil(before/60);
    const {shown,count,last}=catchable(trains,leg,earliest);
    if(!last){none();return;}
    const train=shown[0]||last;
    const [h,m]=train.depart.split(':').map(Number),leave=h*60+m-Math.ceil(before/60);
    const clock=new Date(leave*60000).toISOString().slice(11,16);
    const advice=`建议${leave<0?'前一天':''} ${clock} 前${from}。`;
    if(!shown.length){slot.replaceChildren(node('p',{class:'warning'},`${time} ${from}，赶不上当天最后一趟 ${last.name}（${last.depart} 开）。${advice}`));return;}
    // The seat is named once when every row has the same one: a 320 px phone has no room for it on each line.
    const seat=shown.every(v=>v.price&&v.seat===shown[0].seat)?shown[0].seat:'';
    slot.replaceChildren(node('p',{class:'subtext'},`搭 ${train.depart} 的 ${train.name}，${advice}`),
      node('p',{class:'subtext'},`按 ${time} ${from}算，当天赶得上 ${count} 趟${count>shown.length?`，最早的 ${shown.length} 趟`:''}${seat?`（${seat}票价）`:''}：`),
      node('ul',{class:'trains'},...shown.map(v=>node('li',{},node('strong',{},`${v.depart}–${v.arrive}`),node('span',{},v.name),node('span',{},duration(v.minutes*60)),node('span',{},v.price?`${seat?'':v.seat+' '}${money(v.price)}`:'')))));
  }catch{trainJobs.delete(id);none();}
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
  const items=transitItems(t);if(!items)return null;
  return node('div',{class:'journey'},...itemRows(items),t.via==='station'&&t.directSeconds>t.seconds?node('p',{class:'subtext'},`直达公共交通约 ${duration(t.directSeconds)}，这样走快 ${Math.round((t.directSeconds-t.seconds)/60)} 分钟`):null);
}
// AMap's full fare can include the bus we replaced with a taxi. Quote only the actual train seat.
function fareNote(t){
  if(t.via==='station'){
    const route=t.routes?.[0];
    const seat=oneTrain(route)?railFare(route.legs.find(l=>l.mode==='铁路')):'';
    return seat?`，${seat}（不含接驳）`:'';
  }
  return t.fare==null?'':`，${withTaxi(t)?'含打车':'车票'}约 ${money(t.fare)}`;
}
// Both ways of getting there with their fares, the one the time belongs to first; it also says why a preferred way gave way.
function compareNode(l,p,{mode:prefMode,hours}){
  const t=l.transit,d=l.drive,over=way=>p.prefOver&&p.pref===way?`，超过你设的 ${hours} 小时`:'';
  const tLine=!t||t.seconds==null?'公共交通没查到':isSlow(l)?(t.rail?`${TRANSIT_TEXT(t)} ${about(t)}，比自驾慢很多`:`高德只查到约 ${duration(t.seconds)} 的公交换乘，直达大巴以客运站为准`)
    :`${transitName(l,prefMode)} ${about(t)}${over('transit')}${fareNote(t)}`;
  const dLine=!d||d.seconds==null?'自驾没查到':`自驾 约 ${duration(d.seconds)}${d.at?`（按 ${whenOf(d.at)} 的路况）`:''}${over('drive')}${d.tolls?`，过路费 ${money(d.tolls)}`:''}`;
  const lines=[node('p',{class:p.mode==='transit'?'chosen':null},tLine),node('p',{class:p.mode==='drive'?'chosen':null},dLine)];
  return node('div',{class:'how-compare'},...(p.mode==='drive'?lines.reverse():lines));
}
const amapLink=(from,fromName,to,toName,mode)=>`https://uri.amap.com/navigation?from=${from},${encodeURIComponent(fromName)}&to=${to},${encodeURIComponent(toName)}&mode=${mode}&coordinate=gaode&callnative=1&src=timemap`;
function detailNode(x){
  const s=state.session,sp=x.spot,l=x.leg,o=s.origin,p=pick(s,x),t=l.transit,st=p.mode==='transit'&&t?.via==='station'&&t.station?.location?t.station:null;
  // The 12306 link and the station note only where this card's route takes a train; a driving time gets its own note.
  const rail=p.mode==='transit'&&!!t&&(!!t.rail||t.via==='station'),fine=[rail?'含 30 分钟进站，车次、票价和余票以 12306 为准':'',l.drive?.seconds!=null?'自驾按查询时的路况，不含停车和油费':''].filter(Boolean).join(' · ');
  const links=st?[node('a',{href:amapLink(o.location,o.name,st.location,st.name,'bus'),target:'_blank',rel:'noreferrer'},`在高德里打开：到${st.name}`),node('a',{href:amapLink(st.location,st.name,sp.location,sp.name,'car'),target:'_blank',rel:'noreferrer'},`在高德里打开：${st.name}打车到景区`)]
    :[node('a',{href:amapLink(o.location,o.name,sp.location,sp.name,p.mode==='drive'?'car':'bus'),target:'_blank',rel:'noreferrer'},'在高德里打开')];
  return node('div',{class:'how-body'},
    node('p',{class:'how-title'},'去程'),rail?leaveNote(t,s.input?.departure):null,outboundNode(x,p)||node('p',{class:'subtext'},'高德没有查到可用的路线。'),
    node('div',{class:'return-slot'},node('p',{class:'waiting'},'正在准备返程…')),
    node('div',{class:'route-actions'},rail?node('a',{href:'https://www.12306.cn/',target:'_blank',rel:'noreferrer'},'12306 查车次'):null,...links),
    fine?node('p',{class:'fineprint'},fine):null);
}
const returnJobs=new WeakMap();
// Only the first round is recorded. A visitor can still explicitly request another, live round.
function isRecording(s){return s?.id==='example-xian-2026-12-22'&&s.rounds.length===1;}
// Opened near the bottom edge, the details would unfold out of sight: scroll just enough to show their first lines,
// never so far that the line just pressed leaves the top.
function revealDetails(d){
  const sc=$('#side'),body=d.querySelector('.how-body')?.getBoundingClientRect(),toggle=d.querySelector('summary')?.getBoundingClientRect();if(!body||!toggle)return;
  const box=sc.getBoundingClientRect(),name=d.closest('.spot-card')?.querySelector('.spot-pick')?.offsetHeight||0;// stays on top
  const by=Math.min(Math.min(body.top+200,body.bottom)-box.bottom,toggle.top-box.top-name-8);
  if(by>0)sc.scrollBy({top:by,behavior:reduced()?'auto':'smooth'});
}
async function fillReturn(i,details){
  showTrains(details);
  const s=state.session,r=lastRound(s),x=r?.spots[i],slot=details.querySelector('.return-slot');if(!x?.leg||!slot)return;
  if(x.back){slot.replaceChildren(returnNode(x.back,x));showTrains(details);return;}
  if(state.savedRound===r||isRecording(s)){slot.replaceChildren(node('p',{class:'subtext'},'这次查询未记录返程。'));return;}
  slot.replaceChildren(node('p',{class:'waiting'},'正在查返程…'));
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
  const tText=t?`${t.rail?railWord(t):'公共交通'} ${about(t)}`:'公共交通没查到',dText=d?`自驾 约 ${duration(d.seconds)}${d.tolls?` · 过路费 ${money(d.tolls)}`:''}`:'自驾没查到';
  if(p.mode==='drive')return node('div',{},node('p',{class:'how-title'},'返程',s.input?.returnAt?' · '+s.input.returnAt.slice(0,10):''),node('p',{},dText));
  let rows=[];
  if(t?.routes?.[0]){
    const transfer=st?(t.transferSeconds??x.leg.transit.transferSeconds):null,buffer=t.bufferSeconds??0,route=t.routes[0],train=hasTrain(route);
    const lead=st&&transfer!=null?[{sec:transfer,render:v=>stepRow(`从景区打车到${st.name}`,`约 ${duration(Math.max(0,v-600))}，另留 10 分钟换乘`)}]:[];
    const tail=!train&&buffer>0?[{sec:buffer,render:v=>stepRow('出发前后预留',duration(v))}]:[];
    rows=itemRows(routeItems({...route,duration:route.duration??t.seconds-buffer-(transfer??0)},{endName:s.origin.name,lead,tail,station:train?buffer:0,startName:st?st.name:x.spot.name}));
  }
  return node('div',{},node('p',{class:'how-title'},'返程',s.input?.returnAt?' · '+s.input.returnAt.slice(0,10):''),node('p',{},[tText,dText].join('；')),t?.rail?leaveNote(t,s.input?.returnAt,st?(t.transferSeconds??0):0,'离开景区')||node('p',{class:'fineprint'},railNote(t)):null,rows.length?node('div',{class:'journey'},...rows):null);
}
let reactHinted=false;
function react(i,kind){
  const s=state.session,r=lastRound(s),x=r?.spots[i];if(!x)return;
  const n=x.spot.name,wasLiked=s.liked.includes(n);
  s.liked=s.liked.filter(v=>v!==n);s.rejected=s.rejected.filter(v=>v!==n);
  if(kind==='like'&&!wasLiked)s.liked.push(n);
  if(kind==='reject'){s.rejected.push(n);x.prevStatus=x.status;x.status='rejected';}
  if(kind==='undo')x.status=x.prevStatus||'done';
  // The first 喜欢/不想去 of the visit says what it does, once.
  if(!reactHinted&&(kind==='reject'||kind==='like'&&!wasLiked)){reactHinted=true;feedback('已记下，再推一批时会参考');}
  // Liking only changes that button, so an open "怎么去" stays as it is.
  if(kind==='like'){const liked=s.liked.includes(n),b=$(`#spot-${i} [data-act="like"]`);if(b){b.classList.toggle('on',liked);b.textContent=liked?'已喜欢这类':'喜欢这类';b.setAttribute('aria-pressed',String(liked));}}
  else{
    const was=state.selected===i;if(was){state.selected=null;state.map.frame='all';}
    renderCard(i);renderResultInfo(s,r);liveMap(false,was);
    // The pressed button is gone with the opened place: move the focus to what replaced it.
    $(`#spot-${i} button`)?.focus({preventScroll:true});
  }
  renderNextRound();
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
    node('p',{class:'next-title'},fed?`已记下：${counts}，下一批会参考`:'都不想去？换一批看看'),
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
  if(button)button.textContent='正在挑…';
  runRound({direction,label});
}
// The row under the finger stays where it is while another one above it folds up.
function inPlace(i,change){const top=()=>$('#spot-'+i)?.getBoundingClientRect().top,a=top();change();const b=top();if(a!=null&&b!=null)$('#side').scrollTop+=b-a;}
function selectSpot(i,{scroll=false}={}){
  const s=state.session,r=lastRound(s),x=r?.spots[i];if(!x?.leg)return;
  if(!$('#saved').hidden)goExplore();
  const prev=state.selected,close=prev===i&&!scroll;
  state.selected=close?null:i;state.map.frame=close?'all':'route';
  inPlace(i,()=>{if(prev!=null&&prev!==i)renderCard(prev);renderCard(i);});
  liveMap(false,true);
  const card=$('#spot-'+i);
  if(scroll){card.closest('details.over-group')?.setAttribute('open','');card.scrollIntoView({behavior:reduced()?'auto':'smooth',block:'nearest'});}
  else card.querySelector('.spot-pick').focus({preventScroll:true});
}
function closeCard(){const i=state.selected;state.selected=null;state.map.frame='all';if(i!=null)renderCard(i);}
function showAll(){if(hasResults()&&!conditionsChanged()){closeCard();liveMap(false,true);}else fitMap();}
$('#map-fit').addEventListener('click',showAll);

// ---------- direct: "already know where" ----------
// The box is the last thing on the first screen, so its results would open below the edge: bring it up when it opens and
// whenever its results change (the open box reserves room below).
function revealDirect(){if($('#direct').open)$('#direct').scrollIntoView({block:'start',behavior:reduced()?'auto':'smooth'});}
$('#direct').addEventListener('toggle',()=>{updateDirectHint();if($('#direct').open)requestAnimationFrame(revealDirect);});
// Without an origin the box says so above the field; a place picked meanwhile is kept and looked up once it is chosen.
function updateDirectHint(){
  const h=$('#direct-hint');if(!h)return;h.hidden=!!state.origin||!$('#direct').open;
  h.textContent=state.pendingDirect?`先填从哪里出发，填好后自动查到“${state.pendingDirect.name}”要多久`:'先在上面填从哪里出发。';
}
function travelDates(days){
  const now=new Date(Date.now()+8*3600000),iso=d=>d.toISOString().slice(0,10),add=(d,n)=>new Date(d.getTime()+n*86400000);
  if(days==='day'){const d=iso(add(now,1));return {departure:d+'T08:00',returnAt:d+'T20:00'};}
  // Same rule as the server (lib/ai.mjs travelDates): on a Saturday before 08:00 the trip is today.
  const dow=now.getUTCDay(),sat=add(now,dow===6&&now.getUTCHours()<8?0:((6-dow+7)%7||7));return {departure:iso(sat)+'T08:00',returnAt:iso(add(sat,{weekend:1,short:3,long:6}[days]??1))+'T18:00'};
}
searchBox($('#direct-input'),$('#direct-results'),p=>{
  // The first word, where the visitor is taken, says the place is kept, so the lookup that starts later is no surprise.
  if(!state.origin){state.pendingDirect=p;updateDirectHint();needOrigin(`先填从哪里出发，填好后自动查到“${p.name}”要多久`);return;}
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
  state.session.rounds.push(round);state.selected=null;state.map.frame='all';progress.step=1;setBusy(true);renderSession(true);sideTop($('#results .spot-pick'));
  announce(`正在用高德查到${spot.name}要多久…`);
  try{round.spots[0].leg=(await api('/api/leg',{input:state.session.input,spot:round.spots[0].spot,station:null,stationHint:''})).leg;round.spots[0].status='done';}catch(e){round.spots[0].status='fail';round.spots[0].error=e.message;if(e.code==='PROVIDER_LIMIT')providerLimitFeedback(e.message);}
  round.summary='';if(round.spots[0].leg)state.selected=0;renderSession(true);storeSession(state.session);setBusy(false);
  const q=pick(state.session,round.spots[0]);announce(round.spots[0].leg?(q.seconds!=null?`查好了：到${spot.name}单程约 ${duration(q.seconds)}`:`查好了：到${spot.name}没有算出可靠的时间`):`没查到：${round.spots[0].error}`);
}

// ---------- saved ----------
function savedTitle(s){return s.direct?`从${s.origin.name}到${s.rounds[0]?.spots[0]?.spot.name||'目的地'}`:`从${s.origin.name}出发`;}
function renderSaved(list){
  const root=$('#saved-list');
  if(!list.length){root.replaceChildren(node('div',{class:'empty-result'},node('h3',{},'还没有查过的记录'),node('p',{},'找过一次之后，结果会自动存在这里。')));return;}
  root.replaceChildren(...list.map(s=>{const days=daysOf(s),title=savedTitle(s);
    const sub=s.direct?['直接查',days&&`${days}出发`,`单程 ${s.prefs.hours} 小时内`]:[s.prefs.styles.map(x=>STYLE_LABEL[x]).join('、'),days,`单程 ${s.prefs.hours} 小时内`,`${s.rounds.length} 轮`,`${s.rounds.reduce((n,r)=>n+r.spots.length,0)} 个地方`];
    const rounds=s.rounds.map((r,i)=>{
      const names=r.spots.map(x=>x.spot?.name).filter(Boolean).join('、');
      if(s.direct)return null;
      const caption=[`第 ${r.number??i+1} 轮`,r.label||r.direction,names].filter(Boolean).join(' · ');
      return node('button',{type:'button',class:'saved-round',onclick:()=>openSavedRound(s,i)},caption);
    });
    return node('article',{class:'saved-row'},node('div',{},node('h2',{},title),node('p',{},sub.filter(Boolean).join(' · ')),node('p',{},`${dateTime(s.savedAt)} 查的`)),...rounds,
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
  goExplore();state.session=s;state.origin=s.origin;state.pendingDirect=null;feedback('');announce(line);
  $('#direct-results').replaceChildren();$('#ask-log').replaceChildren();
  $('#ask-input').value=s.prefs?.note||'';showPrefs(s.prefs||{});hoursAuto(true);
  openPanel(null);updateAskOrigin();openBest(state.savedRound);setBusy(false);renderSession(true);$('#side').scrollTop=0;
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
    const response=await fetch('/examples/xian.json?v=0.11.3');
    if(!response.ok)throw new Error('example unavailable');
    const s=await response.json();
    if(load!==exampleLoad)return null;
    if(!s?.origin?.name||!Array.isArray(s.rounds)||!isRecording(s)||!s.rounds[0].spots?.length||s.rounds[0].spots.some(x=>!x?.spot?.name||!x.leg))throw new Error('invalid example');
    normalizeSession(s);
    openSession(s,'这是 2026-12-22 查好的例子。');return true;
  }catch{if(load!==exampleLoad)return null;feedback('示例没打开，请再点“看这个例子”重试，或选出发地重新查询。',true);return false;}
}
function showExample(){
  if(state.busy){feedback('正在查询，查完再看例子。',true);return;}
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
function goExplore(){$('#saved').hidden=true;$('#explore').classList.remove('view-saved');requestAnimationFrame(()=>mapView.resize());}
$('#show-saved').addEventListener('click',()=>{$('#saved').hidden=false;$('#explore').classList.add('view-saved');$('#side').scrollTop=0;refreshSaved();});
$('#back-explore').addEventListener('click',goExplore);

// ---------- misc wiring ----------
const hasResults=()=>!!state.session?.rounds.length;
// Back to the first screen: a search that found nothing, or leaving the recorded example.
function hideResults(){
  $('#result-section').hidden=true;$('#ruler').hidden=true;$('#explore').classList.remove('has-results','is-direct');
  if(isRecording(state.session))state.session=null;
  state.selected=null;state.map={...state.map,points:state.origin?[originPoint(state.origin)]:[],spokes:[],legs:[],ends:null,frame:'all'};fitMap();updateSend();
}
for(const [id,delta]of [['zoom-in',1],['zoom-out',-1]])$('#'+id).addEventListener('click',()=>mapView.zoomBy(delta));
function startMap(){$('#connection-notice').hidden=true;state.mapFailed=false;state.mapDeferred=false;mapView.init();}
$('#retry-map').addEventListener('click',startMap);
$('#about-data').addEventListener('click',()=>$('#data-info').showModal());
$('#close-data').addEventListener('click',()=>$('#data-info').close());
let resizeTimer;window.addEventListener('resize',()=>{clearTimeout(resizeTimer);resizeTimer=setTimeout(()=>{mapView.resize();if(hasResults())renderRuler();},300);});
// A mouse is at hand: the caret waits in the empty word. On a phone this would raise the keyboard over the page.
if(!location.hash&&matchMedia('(hover:hover) and (pointer:fine)').matches)$('#ask-origin-input').focus({preventScroll:true});
connectionStatus();refreshSaved();
updateAskOrigin();prefsChanged();
// A shared recording opens first, without querying routes or asking for location; then its map loads by itself (a judge
// following the link saw a blank panel with "加载地图", 2026-12-22). If the map fails, the recording stays readable.
if(state.mapDeferred){
  $('#map-empty').classList.add('stopped');$('#map-empty h3').textContent='地图还没有加载';$('#retry-map').textContent='加载地图';
  followExampleLink().then(()=>{if(state.mapDeferred&&state.session)startMap();});
}else{startMap();api('/api/status').catch(e=>feedback(e.message,true));}
