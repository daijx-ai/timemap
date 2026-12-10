import {InteractiveMap} from './map.js?v=0.7.0';
import {duration,fmtShort} from './format.js?v=0.7.0';
import {examplesFor} from './examples.js?v=0.7.0';
const $=s=>document.querySelector(s);
const state={origin:null,busy:false,searchSeq:{origin:0,direct:0},map:{pick:null,points:[],legs:[],spokes:[],ends:null},session:null,selected:null};
const mapView=new InteractiveMap({container:$('#map-sdk'),empty:$('#map-empty'),onPick:pickMapLocation,onSelect:i=>selectSpot(i),onReady:()=>{connectionStatus();},onError:m=>feedback(m,true)});

// ---------- helpers ----------
function node(tag,attrs={},...children){const n=document.createElement(tag);for(const [k,v]of Object.entries(attrs)){if(v===null||v===undefined||v===false)continue;if(k==='class')n.className=v;else if(k.startsWith('on'))n.addEventListener(k.slice(2),v);else n.setAttribute(k,v===true?'':v);}for(const c of children.flat()){if(c!==null&&c!==undefined&&c!==false)n.append(c instanceof Node?c:document.createTextNode(String(c)));}return n;}
function icon(name){const svg=document.createElementNS('http://www.w3.org/2000/svg','svg'),use=document.createElementNS('http://www.w3.org/2000/svg','use');svg.setAttribute('class','icon');svg.setAttribute('aria-hidden','true');use.setAttribute('href','/icons.svg#'+name);svg.append(use);return svg;}
const money=v=>v==null?'':`¥${Number(v).toFixed(0)}`;
const dateTime=v=>v?new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date(v)):'';
const clockTime=v=>/^\d{4}$/.test(v)?v.slice(0,2)+':'+v.slice(2):v;
const tierOf=s=>s==null?0:s<=3600?1:s<=7200?2:s<=10800?3:4;
const reduced=()=>matchMedia('(prefers-reduced-motion: reduce)').matches;
let toastTimer;
function feedback(text,error=false){clearTimeout(toastTimer);$('#feedback').textContent=text;$('#feedback').classList.toggle('error',error);if(text&&!error)toastTimer=setTimeout(()=>{$('#feedback').textContent='';},6000);}
async function api(path,data){let response;try{response=await fetch(path,data===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});}catch{throw new Error('网络连接失败，请检查网络后重试。');}let body;try{body=await response.json();}catch{throw new Error('服务返回了无法读取的内容，请重试。');}if(!response.ok){const err=new Error(body.error?.message||'请求失败。');err.code=body.error?.code;throw err;}return body;}
function mapMode(on){$('#explore').classList.toggle('map-mode',on);requestAnimationFrame(()=>mapView.resize());}
function connectionStatus(){$('#connection-notice').hidden=mapView.ready;$('#service-status').textContent=mapView.ready?'':'地图加载中…';$('.status-dot').classList.toggle('connected',mapView.ready);}
function fitMap(){mapView.render(state.map.points,state.map.legs,state.selected,true,{spokes:state.map.spokes,ends:state.map.ends});}
function drawMap(){mapView.render(state.map.points,state.map.legs,state.selected,false,{spokes:state.map.spokes,ends:state.map.ends});}
// "浙江省嘉兴市南湖区南湖街道烟雨路" -> "嘉兴市南湖区".
function shortPlace(addr){const m=String(addr||'').replace(/^.+?(省|自治区)/,'').match(/^(.+?(市|自治州|地区|盟))?(.+?(区|县|市|旗))?/);const v=((m?.[1]||'')+(m?.[3]||'')).trim();return v||String(addr||'');}

// ---------- saved sessions (this browser only) ----------
const STORE='timemap.sessions';
function readSessions(){try{const v=JSON.parse(localStorage.getItem(STORE)||'[]');return Array.isArray(v)?v.filter(s=>s&&s.id&&Array.isArray(s.rounds)):[];}catch{return [];}}
function storeSession(s){try{localStorage.setItem(STORE,JSON.stringify([s,...readSessions().filter(x=>x.id!==s.id)].slice(0,20)));}catch{feedback('浏览器不允许保存（可能是隐私模式），这次结果不会保留。',true);}refreshSaved();}
function refreshSaved(){const list=readSessions();$('#saved-count').textContent=list.length;renderSaved(list);}

// ---------- step 1: where from ----------
function updateAskOrigin(){
  const o=state.origin;$('#origin-chosen').hidden=!o;$('#origin-pick').hidden=!!o;$('#step-origin').classList.toggle('done',!!o);
  if(o){$('#origin-chosen-name').textContent=o.name;$('#origin-chosen-addr').textContent=o.address&&o.address!==o.name?o.address:'';$('#origin-alert').hidden=true;$('#ask-origin-results').replaceChildren();}
  $('#ask-send').disabled=!o||state.busy;$('#ask-hint').textContent=o?'约 20–40 秒，景点会陆续出现在地图上':'先在上面选好出发地';$('#ask-hint').classList.toggle('ready',!!o);
}
function originAlert(text){const box=$('#origin-alert');box.hidden=false;box.replaceChildren(icon('circle-alert'),node('span',{},text));}
async function setOrigin(p){
  $('#origin-alert').hidden=true;const seq=++state.searchSeq.origin;
  try{if(!p.citycode){const r=await api('/api/location',{location:p.location});p={...r.point,name:p.name,address:p.address||r.point.name};}}catch(e){originAlert(e.message);return;}
  if(seq!==state.searchSeq.origin)return;
  state.origin=p;updateAskOrigin();prefsChanged();state.map={...state.map,points:[{...p,origin:true}],spokes:[],legs:[],ends:null};state.selected=null;fitMap();
}
function locateBusy(on){const b=$('#ask-locate');b.disabled=on;b.classList.toggle('loading',on);b.replaceChildren(icon(on?'loader-circle':'locate-fixed'),node('span',{},on?'正在定位，请在浏览器弹窗里点“允许”…':'使用我的当前位置'));}
$('#ask-locate').addEventListener('click',()=>{
  if(!navigator.geolocation){originAlert('这个浏览器不支持定位。直接在上面的输入框搜地点，或点下面的常用城市。');$('#ask-origin-input').focus();return;}
  locateBusy(true);
  navigator.geolocation.getCurrentPosition(async pos=>{try{const r=await api('/api/location',{location:`${pos.coords.longitude.toFixed(6)},${pos.coords.latitude.toFixed(6)}`,gps:true});await setOrigin({...r.point,name:shortPlace(r.point.name),address:'你的当前位置 · '+r.point.name});}catch(e){originAlert(e.message);}finally{locateBusy(false);}},
    e=>{locateBusy(false);originAlert(e.code===1?'没有拿到位置权限。直接在上面的输入框搜地点，或点下面的常用城市就行。':'暂时定不到位置。直接在上面的输入框搜地点，或点下面的常用城市就行。');$('#ask-origin-input').focus();},{timeout:12000,maximumAge:300000,enableHighAccuracy:false});
});
function searchBox(input,out,onPick,seqKey){
  let timer;
  const run=async()=>{const q=input.value.trim();if(q.length<2){out.replaceChildren();return;}const seq=++state.searchSeq[seqKey];out.replaceChildren(node('p',{class:'origin-searching'},icon('loader-circle'),'正在搜索…'));
    try{const r=await api('/api/places?q='+encodeURIComponent(q));if(seq!==state.searchSeq[seqKey])return;out.replaceChildren(...(r.points.length?r.points.slice(0,6).map(p=>node('button',{type:'button',role:'option',onclick:()=>{out.replaceChildren();onPick(p);}},icon('map-pin'),node('span',{},p.name,node('small',{},p.address)))):[node('p',{class:'origin-searching'},'没找到，换个说法试试，比如加上城市名。')]));}
    catch(e){if(seq===state.searchSeq[seqKey])out.replaceChildren(node('p',{class:'origin-searching error'},e.message));}};
  input.addEventListener('input',()=>{clearTimeout(timer);timer=setTimeout(run,350);});
  input.addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.isComposing){e.preventDefault();clearTimeout(timer);run();}});
}
searchBox($('#ask-origin-input'),$('#ask-origin-results'),p=>setOrigin(p),'origin');
for(const b of document.querySelectorAll('[data-city]'))b.addEventListener('click',async()=>{b.classList.add('loading');try{const r=await api('/api/location',{location:b.dataset.loc});await setOrigin({...r.point,name:b.dataset.city+'市中心',address:r.point.name});}catch(e){originAlert(e.message);}finally{b.classList.remove('loading');}});
$('#origin-change').addEventListener('click',()=>{state.origin=null;prefsChanged();state.map.points=[];state.map.spokes=[];state.map.legs=[];drawMap();updateAskOrigin();$('#ask-origin-input').value='';$('#ask-origin-input').focus();});
function endPicking(){$('#explore').classList.remove('picking');$('#pick-banner').hidden=true;state.map.pick=null;mapView.setPick(null);}
$('#ask-mappick').addEventListener('click',()=>{if(!mapView.ready){originAlert('地图还在加载，请稍等几秒再试。');return;}$('#explore').classList.add('picking');$('#pick-banner').hidden=false;state.map.pick='origin';mapView.setPick('origin');requestAnimationFrame(()=>mapView.resize());});
$('#pick-cancel').addEventListener('click',endPicking);
async function pickMapLocation(which,location){
  if(state.busy||state.map.pick!==which)return;endPicking();
  try{const r=await api('/api/location',{location});await setOrigin({...r.point,name:shortPlace(r.point.name),address:'地图上选的点 · '+r.point.name});}catch(e){originAlert(e.message);}
}

// ---------- step 2: preferences ----------
const prefs={styles:['classic'],days:'weekend',hours:3,mode:'any'};
const STYLE_LABEL={classic:'经典名胜',town:'古镇水乡',nature:'名山看海',temple:'寺庙石窟',food:'逛吃老街',museum:'博物馆'};
const DAYS_LABEL={day:'当天往返',weekend:'周末两天',short:'3–4 天',long:'5–7 天'};
const DAY_HOURS={day:2,weekend:3,short:4,long:5};
const MODE_LABEL={any:'高铁和自驾都看',rail:'优先高铁',drive:'优先自驾'};
const STYLE_DESC={classic:'5A 地标 · 世界遗产',town:'水乡古镇 · 老街',nature:'名山 · 湖泊海岛',temple:'千年古寺 · 石窟',food:'历史街区 · 地道小吃',museum:'博物馆 · 考古遗址'};
// Straight-line reach used for card examples; matches the server's limit (250 km/h by rail, 90 km/h by car).
const reachOf=p=>p.hours*(p.mode==='drive'?90:250);
function updateExamples(){for(const card of document.querySelectorAll('.style-card')){const names=examplesFor(card.dataset.style,state.origin,reachOf(prefs));card.querySelector('[data-examples]').textContent=names.length?names.join(' · '):STYLE_DESC[card.dataset.style];}}
function updatePreview(){
  const el=$('#prefs-preview');if(!state.origin){el.hidden=true;return;}
  el.hidden=false;const warn=prefs.days==='day'&&prefs.hours>=4?' · 当天来回路上较久，建议至少住一晚':'';
  el.textContent=`从${state.origin.name}出发 · ${DAYS_LABEL[prefs.days]} · 单程 ${prefs.hours} 小时内 · ${MODE_LABEL[prefs.mode]} · ${prefs.styles.map(x=>STYLE_LABEL[x]).join('、')}${warn}`;
}
function prefsChanged(){updateExamples();updatePreview();}
for(const b of document.querySelectorAll('.style-card'))b.addEventListener('click',()=>{
  const v=b.dataset.style,i=prefs.styles.indexOf(v);
  if(i>=0){if(prefs.styles.length>1)prefs.styles.splice(i,1);}else{prefs.styles.push(v);if(prefs.styles.length>2)prefs.styles.shift();}
  document.querySelectorAll('.style-card').forEach(x=>x.setAttribute('aria-pressed',String(prefs.styles.includes(x.dataset.style))));prefsChanged();
});
function pressSeg(name,value){document.querySelectorAll(`[data-group="${name}"] button`).forEach(x=>x.setAttribute('aria-pressed',String(x.dataset.v===String(value))));}
for(const group of document.querySelectorAll('.seg'))for(const b of group.querySelectorAll('button'))b.addEventListener('click',()=>{
  const g=group.dataset.group;prefs[g]=g==='hours'?Number(b.dataset.v):b.dataset.v;pressSeg(g,b.dataset.v);
  // Choosing the trip length sets a sensible one-way limit; it can still be changed afterwards.
  if(g==='days'){prefs.hours=DAY_HOURS[b.dataset.v];pressSeg('hours',prefs.hours);}
  prefsChanged();
});
const currentPrefs=()=>({...prefs,styles:[...prefs.styles],note:$('#ask-input').value.trim()});
$('#ask-form').addEventListener('submit',e=>{e.preventDefault();if(!state.origin){originAlert('先选好出发地：可以定位、输入地点，或点一个常用城市。');return;}startSession();});

// ---------- progress ----------
const STEPS=['挑选景点','查路线耗时','生成推荐'];
const progress={timer:null,start:0,step:0,headline:'',final:null};
function progressNode(compact){
  const p=progress,secs=Math.round((Date.now()-p.start)/1000);
  return node('div',{class:'ask-progress'+(compact?' compact':'')},
    node('div',{class:'ap-head'},node('span',{class:'ap-spin','aria-hidden':'true'}),node('strong',{},p.headline||STEPS[Math.min(p.step,2)]+'…'),node('span',{class:'ap-time'},`${secs} 秒`)),
    node('ol',{class:'ap-steps'},STEPS.map((label,i)=>node('li',{class:i<p.step?'done':i===p.step?'active':'todo'},node('i',{'aria-hidden':'true'},i<p.step?'✓':String(i+1)),label))));
}
function renderProgress(){const p=progress;if(!p.start)return;if(p.final){$('#ask-log').replaceChildren(node('p',{class:p.final.kind},p.final.text));$('#map-progress').hidden=true;return;}$('#ask-log').replaceChildren(progressNode(false));$('#map-progress').hidden=false;$('#map-progress').replaceChildren(progressNode(true));}
function startProgress(){clearInterval(progress.timer);Object.assign(progress,{start:Date.now(),step:0,headline:'',final:null});progress.timer=setInterval(renderProgress,1000);renderProgress();}
function endProgress(text,kind){clearInterval(progress.timer);progress.final={text,kind};renderProgress();}
function setBusy(on){state.busy=on;$('#ask-form').classList.toggle('busy',on);$('#ask-send').disabled=on||!state.origin;$('#ask-send').replaceChildren(node('span',{},on?'正在查路线，约 20–40 秒…':state.session?'按新条件重新找':'找找能去哪'),icon(on?'loader-circle':'arrow-right'));document.querySelectorAll('#next-round button').forEach(b=>b.disabled=on);}

// ---------- rounds ----------
const FATAL=['NOT_CONFIGURED','PROVIDER_AUTH','PROVIDER_LIMIT','RATE_LIMITED','DAILY_LIMIT','AI_UNAVAILABLE','AI_NOT_CONFIGURED'];
const allNames=s=>s.rounds.flatMap(r=>r.spots.map(x=>x.spot.name));
function effMode(item,mode){const l=item.leg;if(!l)return null;if(mode==='rail'&&l.transit)return 'transit';if(mode==='drive'&&l.drive)return 'drive';return l.fastest;}
function effSeconds(item,mode){const l=item.leg;if(!l)return null;if(mode==='rail'&&l.transit)return l.transit.seconds;if(mode==='drive'&&l.drive)return l.drive.seconds;return l.fastSeconds;}
function rankRound(s,r){const m=s.prefs.mode,max=s.prefs.hours*3600;r.spots.sort((a,b)=>{const ea=effSeconds(a,m),eb=effSeconds(b,m),fa=ea!=null&&ea<=max,fb=eb!=null&&eb<=max;return (fb-fa)||((ea??1e9)-(eb??1e9));});}
async function startSession(){state.session={id:crypto.randomUUID(),savedAt:new Date().toISOString(),origin:state.origin,prefs:currentPrefs(),rounds:[],liked:[],rejected:[]};await runRound({});}
async function runRound({direction=''}){
  const s=state.session;if(!s||state.busy)return;
  setBusy(true);startProgress();
  const last=s.rounds[s.rounds.length-1];
  let round=null;
  try{
    const plan=await api('/api/ask/plan',{origin:s.origin,prefs:s.prefs,round:{number:s.rounds.length+1,liked:s.liked,rejected:s.rejected,shown:allNames(s),direction,profile:last?.profile||''}});
    s.input=plan.input;
    round={number:s.rounds.length+1,direction,understood:plan.understood,profile:plan.round.profile,queriedAt:new Date().toISOString(),spots:plan.spots.map(x=>({...x,status:'pending',leg:null})),summary:null,directions:[],weather:[]};
    s.rounds.push(round);$('#results').scrollTop=0;progress.step=1;progress.headline=`已挑出 ${round.spots.length} 个地方，正在查路线`;
    renderSession(true);if(innerWidth<=760)mapMode(true);fitMap();renderProgress();
    // Two places at a time: each /api/leg is its own Worker request, so this halves the wait without
    // exceeding per-request limits. A provider rate limit on one place is retried once after a pause.
    let next=0;
    const worker=async()=>{while(next<round.spots.length){const i=next++,item=round.spots[i];item.status='active';renderCard(i);liveMap();
      for(let attempt=0;;attempt++){
        try{item.leg=(await api('/api/leg',{input:s.input,spot:item.spot,station:item.station})).leg;item.status='done';break;}
        catch(e){if(e.code==='PROVIDER_LIMIT'&&attempt===0){await new Promise(r=>setTimeout(r,1500));continue;}if(FATAL.includes(e.code))throw e;item.status='fail';item.error=e.message;break;}
      }
      renderCard(i);liveMap(true);}};
    await Promise.all([worker(),worker()]);
    rankRound(s,round);progress.step=2;renderSession();
    try{
      const fin=await api('/api/ask/finish',{input:s.input,prefs:s.prefs,round:{liked:s.liked,rejected:s.rejected},places:round.spots.filter(x=>x.leg).map(x=>({name:x.spot.name,city:x.spot.city,adcode:x.spot.adcode,level:x.spot.level||'',rating:x.spot.rating??null,fastest:effMode(x,s.prefs.mode),oneWayText:effSeconds(x,s.prefs.mode)==null?null:duration(effSeconds(x,s.prefs.mode)),oneWayMinutes:effSeconds(x,s.prefs.mode)==null?null:Math.round(effSeconds(x,s.prefs.mode)/60),straightKm:x.straightKm,fits:effSeconds(x,s.prefs.mode)!=null&&effSeconds(x,s.prefs.mode)<=s.prefs.hours*3600}))});
      Object.assign(round,{summary:fin.summary,directions:fin.directions,weather:fin.weather});
    }catch{round.summary='';}
    progress.step=3;renderSession();storeSession(s);
    const secs=Math.round((Date.now()-progress.start)/1000);
    endProgress(`查完了，用时 ${secs} 秒。点卡片上的“喜欢这类”或“换掉”，再在结果底部选方向，帮你越推越准。`,'done');
  }catch(e){if(round&&!round.spots.some(x=>x.leg))s.rounds.pop();endProgress(e.message,'error');feedback(e.message,true);if(s.rounds.length)renderSession();}
  finally{clearInterval(progress.timer);setBusy(false);updateAskOrigin();}
}

// ---------- results ----------
const TRANSIT_TEXT=t=>!t?'公共交通':t.via==='station'?'高铁+打车':t.rail?'高铁/火车':'公共交通';
const MODE_TEXT=(l,m)=>!l||!m?'':m==='drive'?'自驾':TRANSIT_TEXT(l.transit);
function liveMap(animate=false){
  const s=state.session,r=s?.rounds[s.rounds.length-1];if(!r)return;
  const mode=s.prefs.mode,max=s.prefs.hours*3600;
  state.selected=null;state.map.legs=[];state.map.ends=null;
  state.map.points=[{...s.origin,origin:true},...r.spots.filter(x=>x.status!=='rejected').map((x,i)=>{const sec=effSeconds(x,mode),idx=r.spots.indexOf(x);return {name:x.spot.name,location:x.spot.location,comparisonIndex:idx,tier:x.leg?tierOf(sec):0,pending:!x.leg,dim:x.leg&&!(sec!=null&&sec<=max),mapLabel:x.leg?`${x.spot.name} ${fmtShort(sec)}`:x.status==='fail'?`${x.spot.name} · 没查到`:`${x.spot.name} · 查询中…`};})];
  state.map.spokes=r.spots.filter(x=>x.leg&&x.leg.fastSeconds!=null&&x.status!=='rejected').map(x=>({from:s.origin.location,to:x.spot.location,tier:tierOf(effSeconds(x,mode)),reference:effMode(x,mode)==='transit'&&x.leg.transit?.reference,drive:effMode(x,mode)==='drive',index:r.spots.indexOf(x),animate:animate&&!x.drawn}));
  r.spots.forEach(x=>{if(x.leg)x.drawn=true;});
  drawMap();
}
function renderSession(fit=false){
  const s=state.session,r=s.rounds[s.rounds.length-1];if(!r)return;
  $('#result-section').hidden=false;$('#open-results').hidden=true;$('#explore').classList.add('explore-has-results');
  $('#results-title').textContent=`从${s.origin.name}出发`;
  $('#result-meta').textContent=`${s.prefs.styles.map(x=>STYLE_LABEL[x]).join('、')} · ${DAYS_LABEL[s.prefs.days]} · 单程 ${s.prefs.hours} 小时内 · 第 ${r.number} 轮`;
  const head=[];
  if(r.profile)head.push(node('p',{class:'profile-bar'},icon('sparkles'),r.profile));
  head.push(node('p',{class:'summary-line'},r.summary===null?'正在逐个核对单程时间…':r.summary||`共 ${r.spots.length} 个地方，按单程时间排好了。`));
  $('#results').replaceChildren(...head,...groupedCards(s,r));
  renderNextRound();liveMap(true);if(fit)fitMap();
}
// Group by one-way time ring once every place is checked (the map uses the same colours).
const RINGS=[[3600,'1 小时内','说走就走'],[7200,'1–2 小时','轻松出发'],[10800,'2–3 小时','刚刚好'],[14400,'3–4 小时','值得专程'],[18000,'4–5 小时','远一点也值']];
function groupedCards(s,r){
  const cards=r.spots.map((x,i)=>({x,i}));
  if(r.spots.some(x=>x.status==='pending'||x.status==='active'))return cards.map(({x,i})=>cardNode(x,i));
  const max=s.prefs.hours*3600,out=[],groups=new Map();
  for(const c of cards){const sec=effSeconds(c.x,s.prefs.mode);const ring=c.x.status!=='done'||sec==null?'none':sec>max?'over':RINGS.findIndex(([lim])=>sec<=lim);const key=ring===-1?'over':ring;if(!groups.has(key))groups.set(key,[]);groups.get(key).push(c);}
  const order=[...RINGS.keys(),'over','none'];
  for(const k of order){const list=groups.get(k);if(!list)continue;
    const [title,sub]=k==='over'?[`超过 ${s.prefs.hours} 小时`,'反差强，留作参考']:k==='none'?['没查到路线','']:[RINGS[k][1],RINGS[k][2]];
    out.push(node('h4',{class:`ring-title ring-${typeof k==='number'?Math.min(k+1,4):k}`},node('i',{}),title,sub?node('small',{},sub):null));
    out.push(...list.map(({x,i})=>cardNode(x,i)));}
  return out;
}
function renderCard(i){const s=state.session,r=s.rounds[s.rounds.length-1],old=$('#spot-'+i);if(old)old.replaceWith(cardNode(r.spots[i],i));}
function weatherOf(r,name){const w=r.weather?.find(x=>x.name===name);return w?.days?.length?w.days.map(d=>`${d.date.slice(5).replace('-','/')} ${d.day}${d.day!==d.night?'转'+d.night:''} ${d.low}~${d.high}°`).join('  '):'';}
function cardNode(x,i){
  const s=state.session,r=s.rounds[s.rounds.length-1],sp=x.spot,l=x.leg,mode=s.prefs.mode,sec=effSeconds(x,mode),max=s.prefs.hours*3600,fits=sec!=null&&sec<=max;
  if(x.status==='rejected')return node('article',{class:'spot-card rejected',id:'spot-'+i},node('span',{},`已换掉 ${sp.name}，下一轮不会再推荐`),node('button',{type:'button',onclick:()=>react(i,'undo')},'撤销'));
  const liked=s.liked.includes(sp.name);
  const thumb=sp.photos?.[0]?node('img',{src:sp.photos[0],alt:'',loading:'lazy',referrerpolicy:'no-referrer',onerror:e=>e.target.replaceWith(node('span',{class:'thumb-fallback'},sp.name.slice(0,1)))}):node('span',{class:'thumb-fallback'},sp.name.slice(0,1));
  const card=node('article',{class:`spot-card t${tierOf(sec)}${l&&!fits?' dim':''}${x.status!=='done'?' loading':''}${state.selected===i?' active':''}`,id:'spot-'+i,onclick:e=>{if(!e.target.closest('a,button,summary,details'))selectSpot(i);}},
    node('div',{class:'thumb'},thumb),
    node('div',{class:'spot-body'},
      node('div',{class:'spot-top'},node('h3',{},sp.name),sp.level?node('span',{class:'badge'},{'国家级':'国家级景点','省级':'省级景点'}[sp.level]||sp.level):null,sp.rating?node('span',{class:'rating'},'★ '+sp.rating):null),
      node('p',{class:'spot-sub'},`${(sp.city||'').replace(/市$/,'')} · 直线 ${x.straightKm} 公里`),
      x.status==='done'&&sec!=null?node('div',{class:'headline'},node('strong',{},'约 '+duration(sec)),node('span',{class:'mode'},icon(effMode(x,mode)==='drive'?'route':'train-front'),MODE_TEXT(l,effMode(x,mode))),fits&&x.straightKm>=80&&x.straightKm/(Math.max(600,sec-1800)/3600)>=55?node('span',{class:'contrast-tag'},'看着远，其实近'):null,fits?null:node('span',{class:'over'},`超过 ${s.prefs.hours} 小时`)):
      node('p',{class:'headline pending'},x.status==='fail'?(x.error||'高德没有查到可用的路线'):x.status==='active'?'正在用高德查时间…':'排队中…'),
      l?node('p',{class:'compare'},compareText(l)):null,
      l&&!fits&&x.straightKm>=500?node('p',{class:'flight-hint'},'这么远，坐飞机可能更快（航班暂未接入）',node('a',{href:'https://flights.ctrip.com/',target:'_blank',rel:'noreferrer'},'查机票',icon('arrow-up-right'))):null,
      x.highlight?node('p',{class:'highlight'},x.highlight):null,
      weatherOf(r,sp.name)?node('p',{class:'weather'},icon('calendar-days'),weatherOf(r,sp.name)):null,
      x.status==='done'?node('div',{class:'spot-actions'},
        node('button',{type:'button',class:liked?'on':'',onclick:()=>react(i,'like'),'aria-pressed':String(liked)},liked?'已喜欢':'👍 喜欢这类'),
        node('button',{type:'button',onclick:()=>react(i,'reject')},'换掉'),
        node('details',{class:'how',ontoggle:e=>{if(e.target.open)loadReturn(i,e.target);}},node('summary',{},'怎么去',icon('chevron-down')),detailNode(x))):null));
  return card;
}
// Both totals include the same 30-minute allowance, so the two numbers compare directly.
function compareText(l){
  const t=l.transit?`${TRANSIT_TEXT(l.transit)} 约${duration(l.transit.seconds)}${l.transit.fare!=null?`（${l.transit.via==='station'?'火车票':'车费'}约 ${money(l.transit.fare)}${l.transit.via==='station'?'，不含打车':''}）`:''}`:'公共交通没查到';
  const d=l.drive?`自驾 约${duration(l.drive.seconds)}${l.drive.tolls?`（过路费 ${money(l.drive.tolls)}）`:''}`:'自驾没查到';
  return `${t}  |  ${d}`;
}
function legView(leg){return node('div',{class:'leg'},node('strong',{},leg.name.startsWith(leg.mode)||/接驳/.test(leg.name)?leg.name:`${leg.mode} · ${leg.name}`),leg.from||leg.to?node('p',{},`${leg.from||'起点'} → ${leg.to||'终点'}`):null,node('p',{},leg.duration!=null?duration(leg.duration):'耗时未提供'),leg.seats?.length?node('p',{},'参考票价：'+leg.seats.filter(s=>s.price!=null).slice(0,2).map(s=>`${s.name} ${money(s.price)}`).join(' / ')):null);}
function detailNode(x){
  const s=state.session,sp=x.spot,l=x.leg,o=s.origin,m=effMode(x,s.prefs.mode),t=l.transit;
  let outbound=null;
  if(m==='drive'&&l.drive)outbound=node('p',{},`全程自驾 约${duration(l.drive.rawSeconds??l.drive.seconds-1800)}${l.drive.km?` · ${Math.round(l.drive.km)} 公里`:''}${l.drive.tolls?` · 过路费 ${money(l.drive.tolls)}`:''}`);
  else if(t?.via==='station')outbound=node('div',{class:'journey'},node('div',{class:'leg'},node('strong',{},`① 坐高铁/火车到${t.station?.name||'车站'}`),node('p',{},`约 ${duration(t.railSeconds)}（参考车程）${t.fare!=null?` · 火车票约 ${money(t.fare)}`:''}`)),node('div',{class:'leg'},node('strong',{},`② ${t.station?.name||'车站'}打车到景区`),node('p',{},`约 ${duration(Math.max(0,t.transferSeconds-600))}，另留 10 分钟换乘`)));
  else if(t?.routes?.[0])outbound=node('div',{class:'journey'},...t.routes[0].legs.map(legView));
  return node('div',{class:'how-body'},
    node('p',{class:'how-title'},'去程'),outbound||node('p',{class:'subtext'},'高德没有查到可用的路线。'),
    node('div',{class:'return-slot'},node('p',{class:'subtext'},'正在准备返程…')),
    node('div',{class:'route-actions'},node('a',{href:'https://www.12306.cn/',target:'_blank',rel:'noreferrer'},'12306 查车次',icon('arrow-up-right')),
      node('a',{href:`https://uri.amap.com/navigation?from=${o.location},${encodeURIComponent(o.name)}&to=${sp.location},${encodeURIComponent(sp.name)}&mode=${m==='drive'?'car':'bus'}&coordinate=gaode&callnative=0`,target:'_blank',rel:'noreferrer'},'在高德里打开',icon('arrow-up-right'))),
    node('p',{class:'fineprint'},'含出发前后 30 分钟预留 · 铁路车次以 12306 为准 · 自驾不含油费'));
}
async function loadReturn(i,details){
  const s=state.session,r=s.rounds[s.rounds.length-1],x=r.spots[i],slot=details.querySelector('.return-slot');
  selectSpot(i);
  if(x.back){slot.replaceChildren(returnNode(x.back));return;}
  slot.replaceChildren(node('p',{class:'origin-searching'},icon('loader-circle'),'正在查返程…'));
  try{const st=x.leg.transit?.station?{...x.leg.transit.station,citycode:x.spot.citycode,adcode:x.spot.adcode}:x.station;x.back=(await api('/api/leg/return',{input:s.input,spot:x.spot,station:st,strategy:x.leg.transit?.strategy||'8',via:x.leg.transit?.via||'direct'})).back;slot.replaceChildren(returnNode(x.back));storeSession(s);}
  catch(e){slot.replaceChildren(node('p',{class:'warning'},'返程没查到：'+e.message));}
}
function returnNode(b){return node('div',{},node('p',{class:'how-title'},'返程'),node('p',{},[b.transit?`${b.transit.rail?'高铁/火车':'公共交通'} 约 ${duration(b.transit.seconds)}`:'公共交通没查到',b.drive?`自驾约 ${duration(b.drive.seconds)}`:''].filter(Boolean).join('  |  ')),b.transit?.routes?.[0]?node('div',{class:'journey'},...b.transit.routes[0].legs.map(legView)):null);}
function react(i,kind){
  const s=state.session,r=s.rounds[s.rounds.length-1],x=r.spots[i],n=x.spot.name,wasLiked=s.liked.includes(n);
  s.liked=s.liked.filter(v=>v!==n);s.rejected=s.rejected.filter(v=>v!==n);
  if(kind==='like'&&!wasLiked)s.liked.push(n);
  if(kind==='reject'){s.rejected.push(n);x.prevStatus=x.status;x.status='rejected';}
  if(kind==='undo')x.status=x.prevStatus||'done';
  renderCard(i);renderNextRound();liveMap();storeSession(s);
}
function renderNextRound(){
  const s=state.session,r=s.rounds[s.rounds.length-1],box=$('#next-round');
  if(!r||r.summary===null||s.direct){box.hidden=true;return;}
  box.hidden=false;
  const go=d=>runRound({direction:d}),fed=s.liked.length||s.rejected.length;
  const counts=[s.liked.length?`喜欢 ${s.liked.length} 个`:'',s.rejected.length?`换掉 ${s.rejected.length} 个`:''].filter(Boolean).join('、');
  box.replaceChildren(
    node('p',{class:'next-title'},fed?`已记下：${counts}。再推一批更合你意的`:'想看别的？点卡片上的“喜欢这类”或“换掉”，或者选个方向'),
    node('div',{class:'next-chips'},fed?node('button',{type:'button',class:'primary-chip',onclick:()=>go('')},'按我的喜好再推一批'):null,...r.directions.map(d=>node('button',{type:'button',onclick:()=>go(d.intent)},d.label))),
    node('form',{class:'next-custom',onsubmit:e=>{e.preventDefault();const v=e.target.querySelector('input').value.trim();if(v)go(v);}},node('input',{placeholder:'或者说一句：比如“想人少一点”',maxlength:'60','aria-label':'补充下一轮的要求'}),node('button',{type:'submit'},'换一批')));
}
function selectSpot(i){
  const s=state.session,r=s?.rounds[s.rounds.length-1],x=r?.spots[i];if(!x||!x.leg)return;
  state.selected=i;document.querySelectorAll('.spot-card').forEach(el=>el.classList.toggle('active',el.id==='spot-'+i));
  const sec=effSeconds(x,s.prefs.mode);
  state.map.points=[{...s.origin,origin:true},{name:x.spot.name,location:x.spot.location,comparisonIndex:i,tier:tierOf(sec),mapLabel:`${x.spot.name} ${fmtShort(sec)}`}];
  state.map.spokes=[];state.map.legs=effMode(x,s.prefs.mode)==='transit'&&x.leg.transit?.via!=='station'?(x.leg.transit?.routes?.[0]?.legs||[]):[];state.map.ends={from:s.origin.location,to:x.spot.location,tier:tierOf(sec)};
  fitMap();$('#spot-'+i)?.scrollIntoView({behavior:reduced()?'auto':'smooth',block:'nearest'});
}
$('#map-fit').addEventListener('click',()=>{if(state.session?.rounds.length){liveMap();fitMap();document.querySelectorAll('.spot-card.active').forEach(el=>el.classList.remove('active'));}else fitMap();});

// ---------- direct: "already know where" ----------
function travelDates(days){
  const now=new Date(Date.now()+8*3600000),iso=d=>d.toISOString().slice(0,10),add=(d,n)=>new Date(d.getTime()+n*86400000);
  if(days==='day'){const d=iso(add(now,1));return {departure:d+'T08:00',returnAt:d+'T20:00'};}
  const dow=now.getUTCDay(),sat=add(now,(6-dow+7)%7||7);return {departure:iso(sat)+'T08:00',returnAt:iso(add(sat,{weekend:1,short:3,long:6}[days]??1))+'T18:00'};
}
searchBox($('#direct-input'),$('#direct-results'),async p=>{
  if(!state.origin){feedback('先在上面第 1 步选好出发地，再查到某个地方要多久。',true);originAlert('先选好出发地。');$('#step-origin').scrollIntoView({behavior:'smooth',block:'start'});return;}
  if(state.busy)return;
  let spot=p;try{if(!p.citycode){const r=await api('/api/location',{location:p.location});spot={...r.point,name:p.name,address:p.address};}}catch(e){feedback(e.message,true);return;}
  const pr=currentPrefs(),dates=travelDates(pr.days);
  state.session={id:crypto.randomUUID(),savedAt:new Date().toISOString(),origin:state.origin,prefs:pr,rounds:[],liked:[],rejected:[],direct:true,input:{mode:'discover',originText:state.origin.name,destinationText:'',origin:state.origin,destination:null,...dates,maxHours:pr.hours,budget:100000,bufferMinutes:30,radiusKm:2500}};
  const R=6371,rad=Math.PI/180,[x1,y1]=state.origin.location.split(',').map(Number),[x2,y2]=spot.location.split(',').map(Number);
  const km=Math.round(2*R*Math.asin(Math.sqrt(Math.sin((y2-y1)*rad/2)**2+Math.cos(y1*rad)*Math.cos(y2*rad)*Math.sin((x2-x1)*rad/2)**2)));
  const round={number:1,profile:'',summary:null,directions:[],weather:[],queriedAt:new Date().toISOString(),spots:[{spot:{...spot,city:shortPlace(spot.address||'')},station:null,highlight:'',straightKm:km,status:'active',leg:null}]};
  state.session.rounds.push(round);setBusy(true);renderSession(true);if(innerWidth<=760)mapMode(true);
  try{round.spots[0].leg=(await api('/api/leg',{input:state.session.input,spot:round.spots[0].spot,station:null})).leg;round.spots[0].status='done';}catch(e){round.spots[0].status='fail';round.spots[0].error=e.message;}
  round.summary='';renderSession(true);storeSession(state.session);setBusy(false);$('#next-round').hidden=true;
},'direct');

// ---------- saved ----------
function renderSaved(list){
  const root=$('#saved-list');
  if(!list.length){root.replaceChildren(node('div',{class:'empty-result'},node('div',{},node('h3',{},'还没有保存的结果'),node('p',{},'回到地图，选好出发地找一次，结果会自动存在这里。'))));return;}
  root.replaceChildren(...list.map(s=>node('article',{class:'saved-row'},node('div',{},node('h2',{},`从${s.origin.name}出发`),node('p',{},`${s.prefs.styles.map(x=>STYLE_LABEL[x]).join('、')} · ${DAYS_LABEL[s.prefs.days]} · 单程 ${s.prefs.hours} 小时内 · ${s.rounds.length} 轮 · ${s.rounds.reduce((n,r)=>n+r.spots.length,0)} 个地方`),node('p',{},`保存于 ${dateTime(s.savedAt)}`)),node('div',{class:'saved-actions'},node('button',{onclick:()=>openSession(s)},'重新打开')))));
}
function openSession(s){if(state.busy)return;goExplore();state.session=s;state.origin=s.origin;updateAskOrigin();renderSession(true);feedback('已打开保存的结果，它不代表当前车次和路况。');}
function goExplore(){$('#explore').hidden=false;$('#saved').hidden=true;$('#show-explore').classList.add('active');$('#show-saved').classList.remove('active');requestAnimationFrame(()=>mapView.resize());}
$('#show-explore').addEventListener('click',goExplore);
$('#show-saved').addEventListener('click',()=>{$('#explore').hidden=true;$('#saved').hidden=false;$('#show-explore').classList.remove('active');$('#show-saved').classList.add('active');refreshSaved();});
$('#back-explore').addEventListener('click',goExplore);


// ---------- misc wiring ----------
for(const [id,delta]of [['zoom-in',1],['zoom-out',-1]])$('#'+id).addEventListener('click',()=>mapView.zoomBy(delta));
$('#retry-map').addEventListener('click',()=>mapView.init());
$('#close-results').addEventListener('click',()=>{$('#result-section').hidden=true;$('#open-results').hidden=!state.session;mapMode(false);});
$('#open-results').addEventListener('click',()=>{if(state.session){renderSession(true);if(innerWidth<=760)mapMode(true);}});
$('#about-data').addEventListener('click',()=>$('#data-info').showModal());
$('#close-data').addEventListener('click',()=>$('#data-info').close());
$('#mobile-plan').addEventListener('click',()=>mapMode(false));$('#edit-prefs').addEventListener('click',()=>{mapMode(false);$('#ask-form').scrollIntoView({block:'start'});});
$('#empty-start').addEventListener('click',()=>{mapMode(false);$('#ask-locate').focus();});
let resizeTimer;window.addEventListener('resize',()=>{clearTimeout(resizeTimer);resizeTimer=setTimeout(()=>{if(!$('#explore').hidden)mapView.resize();},300);});
document.querySelectorAll('.map-pick').forEach(el=>el.remove());
try{await api('/api/status');connectionStatus();refreshSaved();mapView.init();}catch(e){feedback(e.message,true);}
updateAskOrigin();prefsChanged();
