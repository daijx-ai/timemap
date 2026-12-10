import {InteractiveMap} from './map.js?v=0.5.2';
const $=s=>document.querySelector(s);
const state={mode:'route',origin:null,destination:null,trips:[],current:null,configured:false,busy:false,searchSeq:{origin:0,destination:0},map:{center:null,zoom:8,pick:null,points:[],legs:[],generation:0,width:640,height:440}};
const mapView=new InteractiveMap({container:document.querySelector('#map-sdk'),empty:document.querySelector('#map-empty'),onPick:pickMapLocation,onSelect:selectComparison,onReady:()=>{connectionStatus();document.querySelector('#map-caption').textContent='高德交互地图 · 可自由拖动、滚轮或双指缩放 · 路线按来源数据展示';},onError:message=>feedback(message,true)});
function node(tag,attrs={},...children){const n=document.createElement(tag);for(const [k,v]of Object.entries(attrs)){if(k==='class')n.className=v;else if(k.startsWith('on'))n.addEventListener(k.slice(2),v);else n.setAttribute(k,v);}for(const c of children.flat()){if(c!==null&&c!==undefined)n.append(c instanceof Node?c:document.createTextNode(String(c)));}return n;}
function icon(name){const svg=document.createElementNS('http://www.w3.org/2000/svg','svg'),use=document.createElementNS('http://www.w3.org/2000/svg','use');svg.setAttribute('class','icon');svg.setAttribute('aria-hidden','true');use.setAttribute('href','/icons.svg#'+name);svg.append(use);return svg;}
let toastTimer;
function mapMode(enabled){$('#explore').classList.toggle('map-mode',enabled);if(enabled)window.scrollTo({top:0});requestAnimationFrame(()=>{mapView.resize();});}
function showResults(){ $('#result-section').hidden=false;$('#open-results').hidden=true; }
function connectionStatus(){ $('#connection-notice').hidden=state.configured&&mapView.ready;$('#service-status').textContent=mapView.ready?'高德地图已连接':'正在连接地图';$('.status-dot').classList.toggle('connected',mapView.ready); }
const duration=s=>s===null||s===undefined?'未知':s<0?'无可用时间':`${Math.floor(Math.ceil(s/60)/60)}小时${Math.ceil(s/60)%60}分`;
const money=v=>v===null||v===undefined?'费用待核实':`¥${Number(v).toFixed(Number(v)%1?2:0)}`;
const dateTime=v=>v?new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false}).format(new Date(v)):'未知';
const localValue=ms=>new Date(ms+8*3600000).toISOString().slice(0,16);
const clockTime=v=>/^\d{4}$/.test(v)?v.slice(0,2)+':'+v.slice(2):v;
const escapeDate=v=>`${v}:00+08:00`;
function feedback(text,error=false){clearTimeout(toastTimer);$('#feedback').textContent=text;$('#feedback').classList.toggle('error',error);$('#form-feedback').textContent=text;$('#form-feedback').classList.toggle('error',error);if(text&&!error&&!state.busy)toastTimer=setTimeout(()=>{$('#feedback').textContent='';},6500);}
async function api(path,data){let response;try{response=await fetch(path,data===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});}catch{throw new Error('网络连接失败，请检查网络后重试。');}let body;try{body=await response.json();}catch{throw new Error('服务返回了无法读取的内容，请重试。');}if(!response.ok){const err=new Error(body.error?.message||'请求失败。');err.code=body.error?.code;throw err;}return body;}
const STORE='timemap.trips';
function readTrips(){try{const v=JSON.parse(localStorage.getItem(STORE)||'[]');return Array.isArray(v)?v.filter(t=>t&&t.id&&t.input):[];}catch{return [];}}
function writeTrips(trips){try{localStorage.setItem(STORE,JSON.stringify(trips.slice(0,30)));return true;}catch{feedback('浏览器不允许保存（可能是隐私模式或空间已满），本次结果不会保留。',true);return false;}}
function storeTrip(trip){return writeTrips([trip,...readTrips().filter(t=>t.id!==trip.id)]);}
const haversine=(a,b)=>{const [x,y]=a.split(',').map(Number),[u,v]=b.split(',').map(Number),r=Math.PI/180;const h=Math.sin((v-y)*r/2)**2+Math.cos(y*r)*Math.cos(v*r)*Math.sin((u-x)*r/2)**2;return Math.round(6371*2*Math.asin(Math.sqrt(Math.min(1,h))));};
const tierOf=s=>s===null||s===undefined?0:s<=3600?1:s<=7200?2:s<=10800?3:4;
function refFare(c){if(c.totalFare!==null&&c.totalFare!==undefined)return {value:c.totalFare,reference:false};const o=c.outbound?.routes?.[c.selectedOutbound??0]?.reportedFare,b=c.inbound?.routes?.[c.selectedInbound??0]?.reportedFare;return o!=null&&b!=null?{value:o+b,reference:true}:null;}
function oneWay(c){return c.fastSeconds??c.outSeconds??c.outbound?.routes?.[c.selectedOutbound??0]?.duration??null;}
const isDrive=c=>c.fastest==='drive';
function markerLabel(c,origin){const km=haversine(origin.location,c.destination.location);if(innerWidth<=760)return `${c.destination.name.replace(/站$/,'')} ${isDrive(c)?'自驾':''}约${fmtShort(oneWay(c))}`;return `${c.destination.name} · ${isDrive(c)?'自驾':''}约${duration(oneWay(c))} · 直线${km}km`;}
function formInput(){return {mode:state.mode,originText:$('#origin').value,destinationText:$('#destination').value,origin:state.origin,destination:state.destination,departure:$('#departure').value,returnAt:$('#return-at').value,maxHours:Number($('#max-hours').value),budget:Number($('#budget').value),bufferMinutes:Number($('#buffer').value),radiusKm:Number($('#radius').value)};}
function setMode(mode){state.mode=mode;$('#mode-route').setAttribute('aria-pressed',String(mode==='route'));$('#mode-discover').setAttribute('aria-pressed',String(mode==='discover'));$('#destination-field').hidden=mode==='discover';$('#destination').required=mode==='route';$('#query').replaceChildren(node('span',{},mode==='route'?'查找往返路线':'发现可达去处'),icon('arrow-right'));}
function setBusy(busy){state.busy=busy;$('#query').classList.toggle('loading',busy);$('#query').replaceChildren(node('span',{},busy?'正在查找路线…':state.mode==='route'?'查找往返路线':'发现可达去处'),icon(busy?'loader-circle':'arrow-right'));if(busy){for(const which of ['origin','destination']){state.searchSeq[which]++;$(`#${which}-results`).replaceChildren();}state.map.pick=null;mapView.setPick(null);$('#pick-origin').classList.remove('active');$('#pick-destination').classList.remove('active');}for(const e of $('#trip-form').querySelectorAll('input,button'))e.disabled=busy;$('#next-batch').disabled=busy;$('#pick-origin').disabled=busy;$('#pick-destination').disabled=busy;}
async function choose(which,p){
  const seq=++state.searchSeq[which];state[which]=null;$(`#${which}-status`).classList.remove('selected');state.map.overview=null;state.map.legs=[];$(`#${which}-results`).replaceChildren();$(`#${which}-status`).textContent='正在确认地点…';
  try{if(!p.citycode){const r=await api('/api/location',{location:p.location});p={...r.point,name:p.name,address:p.address};}if(seq!==state.searchSeq[which]||state.busy)return;
  state[which]=p;if(which==='origin')updateAskOrigin();$(`#${which}`).value=p.name;$(`#${which}-status`).textContent='已选定 · '+(p.address||p.name);$(`#${which}-status`).classList.add('selected');$('#result-section').hidden=true;$('#open-results').hidden=!state.current?.result;
  state.map.points=['origin','destination'].filter(k=>state[k]).map(k=>({...state[k],origin:k==='origin'}));fitMap();
  }catch(e){if(seq===state.searchSeq[which])$(`#${which}-status`).textContent=e.message;}
}
async function search(which){const q=$(`#${which}`).value.trim(),seq=++state.searchSeq[which];$(`#${which}-results`).replaceChildren();$(`#${which}-status`).textContent='正在搜索地点…';try{const result=await api('/api/places?q='+encodeURIComponent(q));if(seq!==state.searchSeq[which])return;const out=$(`#${which}-results`);out.replaceChildren(...result.points.map(p=>node('button',{type:'button',onclick:()=>choose(which,p)},p.name,node('small',{},p.address))));$(`#${which}-status`).textContent=result.points.length?'请选择一个准确地点。':'没有找到地点，请加上城市或更换关键词。';}catch(e){if(seq===state.searchSeq[which])$(`#${which}-status`).textContent=e.message;}}
function fitMap(){mapView.render(state.map.points,state.map.legs,state.selectedComparison,true,{spokes:state.map.spokes||[],ends:state.map.ends||null});}
function drawMap(){mapView.render(state.map.points,state.map.legs,state.selectedComparison,false,{spokes:state.map.spokes||[],ends:state.map.ends||null});}
function selectComparison(index){
  const c=state.current?.result?.comparisons[index];if(!c||c.status==='no_route')return;state.selectedComparison=index;document.querySelectorAll('.route-card').forEach(el=>el.classList.toggle('active',el.id===`comparison-${index}`));
  state.map.legs=c.outbound.routes[c.selectedOutbound??0]?.legs||[];state.map.points=[{...state.current.input.origin,origin:true},{...c.destination,comparisonIndex:index,tier:tierOf(oneWay(c)),mapLabel:markerLabel(c,state.current.input.origin)}];state.map.spokes=[];state.map.ends={from:state.current.input.origin.location,to:c.destination.location,tier:tierOf(oneWay(c))};showResults();fitMap();const card=$('#comparison-'+index);card?.scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth',block:'nearest'});
}
function applyInput(input){setMode(input.mode);state.origin=input.origin;state.destination=input.destination;updateAskOrigin();$('#origin').value=input.originText;$('#destination').value=input.destinationText;$('#departure').value=input.departure;$('#return-at').value=input.returnAt;$('#max-hours').value=input.maxHours;$('#budget').value=input.budget;$('#buffer').value=input.bufferMinutes;$('#radius').value=input.radiusKm;for(const k of ['origin','destination']){$(`#${k}-status`).classList.toggle('selected',!!state[k]);$(`#${k}-status`).textContent=state[k]?'已选定 · '+(state[k].address||state[k].name):'搜索后选择地点。';$(`#${k}-results`).replaceChildren();state.searchSeq[k]++;}}
function goExplore(){$('#explore').hidden=false;$('#saved').hidden=true;$('#show-explore').classList.add('active');$('#show-saved').classList.remove('active');requestAnimationFrame(()=>{mapView.resize();});}
async function refreshSaved(){state.trips=readTrips();$('#saved-count').textContent=state.trips.length;renderSaved();}
function exportTrip(trip){const blob=new Blob([JSON.stringify(trip,null,2)],{type:'application/json'}),url=URL.createObjectURL(blob);const a=node('a',{href:url,download:`时间地图-${trip.savedAt.slice(0,10)}-${trip.id.slice(0,6)}.json`});a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
function renderSaved(){const root=$('#saved-list');if(!state.trips.length){root.replaceChildren(node('div',{class:'empty-result'},node('div',{},node('h3',{},'还没有保存的行程'),node('p',{},'回到探索，先写下起点与出发时间。'))));return;}root.replaceChildren(...state.trips.map(trip=>node('article',{class:'saved-row'},node('div',{},node('h2',{},trip.input.originText+' → '+(trip.input.mode==='discover'?'发现可达去处':trip.input.destinationText)),node('p',{},`${trip.input.departure.replace('T',' ')} 出发 · ${trip.kind==='draft'?'计划草稿 · 尚未查询路线':'历史查询快照 · 不代表当前班次'}`),node('p',{},`保存于 ${dateTime(trip.savedAt)} · 每程 ${trip.input.maxHours} 小时内 · 往返预算 ¥${trip.input.budget}`)),node('div',{class:'saved-actions'},node('button',{onclick:()=>openTrip(trip)},'重新打开'),node('button',{onclick:()=>exportTrip(trip)},'导出 JSON')))));}
function openTrip(trip){if(state.busy)return;goExplore();applyInput(trip.input);state.current=trip;state.lastPlan=trip.plan?{originText:trip.input.originText,mode:trip.plan.mode,destinationText:trip.plan.destinationText,departure:trip.input.departure,returnAt:trip.input.returnAt,maxHours:trip.input.maxHours,budget:trip.input.budget,interests:trip.plan.interests}:null;if(trip.result)renderResult(trip,true);else{$('#result-section').hidden=true;$('#open-results').hidden=true;mapMode(false);state.map.overview=null;state.map.legs=[];$('#discovery-filter').hidden=true;$('#results-title').textContent='已打开出行计划';$('#result-meta').textContent='草稿 · 尚未查询';$('#results').replaceChildren(node('p',{class:'subtext'},'计划已恢复。搜索并确认起终点后，点击查看往返路线。'));$('#next-batch').hidden=true;feedback('已从浏览器恢复计划。');state.map.points=[...['origin','destination'].filter(k=>state[k]).map(k=>({...state[k],origin:k==='origin'}))];fitMap();}window.scrollTo({top:0,behavior:'smooth'});}
function sourceLink(q){return node('a',{href:q.sourceUrl,target:'_blank',rel:'noreferrer'},q.source);}
function legView(leg){return node('div',{class:'leg'},node('strong',{},`${leg.mode} · ${leg.name}`),node('p',{},leg.from||leg.to?`${leg.from||'起点'} → ${leg.to||'终点'}`:leg.detail||''),node('p',{},`${leg.duration!==null?duration(leg.duration):'分段耗时未提供'}${leg.fare!==null?` · 来源费用 ${money(leg.fare)}`:''}`),leg.departureTime?node('p',{},`车次时刻 ${clockTime(leg.departureTime)} → ${clockTime(leg.arrivalTime)||'未知'}（服务日期尚未核实）`):null,leg.first||leg.last?node('p',{},`首末班 ${clockTime(leg.first)||'未知'} — ${clockTime(leg.last)||'未知'}（需核对出行日运营）`):null,leg.serviceNote?node('p',{class:'warning'},leg.serviceNote+'（来源运营提示）'):null,leg.seats?.length?node('p',{},'来源仓位报价：'+leg.seats.map(s=>`${s.name}: ${money(s.price)}`).join(' / ')):null,leg.alternatives?.length?node('p',{},'同路段备选：'+leg.alternatives.join('、')):null);}
function directionView(q,title,selected){const container=node('details',{},node('summary',{},`${title} · ${q.routes.length} 个来源方案`,icon('chevron-down')));if(!q.routes.length)container.append(node('p',{class:'warning'},'来源未返回路线，不代表现实中一定无法到达。'));for(const [i,r]of q.routes.entries()){const section=node('div',{},node('p',{},`方案 ${i+1}${i===selected?'（当前比较）':''} · ${r.hasRail||r.planningDuration===null?'来源参考耗时':'接口总耗时'} ${duration(r.duration)} · ${r.reportedFare===null?'费用未提供':'来源报价 '+money(r.reportedFare)+(r.fareComplete?'':'（覆盖待核实）')}`),node('div',{class:'journey'},...r.legs.map(legView)),...r.warnings.map(w=>node('p',{class:'warning'},w)));container.append(section);}container.append(node('p',{class:'source'},sourceLink(q),` · 数据取得 ${dateTime(q.fetchedAt)}${q.cached?' · 本次使用 10 分钟内缓存':''}`));return container;}
function metric(label,value){return node('div',{class:'metric'},node('span',{},label),node('strong',{},value));}
function renderResult(trip,historical=false){showResults();if(innerWidth<=760)$('#explore').classList.add('map-mode');state.selectedComparison=null;state.viewHistorical=historical;const result=trip.result,input=trip.input;$('#discovery-filter').hidden=result.type!=='discover'||result.source==='ai';if(result.source==='ai'&&!historical)$('#result-filter').value='all';const visible=result.comparisons.map((c,i)=>({c,i})).filter(({c})=>result.type!=='discover'||$('#result-filter').value==='all'||c.status==='needs_check');state.current=trip;$('#results-title').textContent=result.type==='discover'?`从${input.origin.name}出发，能去这些地方`:`${input.origin.name} → ${input.destination.name}`;const old=Date.now()-new Date(result.queriedAt)>600000;$('#result-meta').textContent=`${historical?'历史快照 · ':''}${dateTime(result.queriedAt)}`;feedback(historical||old?'正在查看已保存结果。它不代表当前班次或票价；调整时间后可重新查询。':'本次查询已自动保存，可在「我的行程」重开。');
  const cards=visible.map(({c,i},rank)=>{
    const km=haversine(input.origin.location,c.destination.location),secs=oneWay(c),ride=secs?Math.max(1,secs-input.bufferMinutes*60):null,drive=isDrive(c);
    const fits=c.checks?.time===true&&c.status!=='outside',tier=tierOf(secs);
    const t=c.status==='no_route'?null:c.outSeconds,d=c.drive?.duration?c.drive.duration+input.bufferMinutes*60:null,fare=refFare(c);
    const card=node('article',{class:`route-card tier-card t${tier}${fits?'':' dim'}`,id:`comparison-${i}`,onclick:e=>{if(!e.target.closest('a,button,summary,details'))selectComparison(i);}},
      node('div',{class:'card-top'},node('h3',{},c.destination.name.replace(/站$/,''),node('small',{},c.destination.name.endsWith('站')?' · 到'+c.destination.name:'')),node('span',{class:`status${fits?' ok':''}`},c.status==='no_route'&&!secs?'暂无往返':fits?'在你的时间内':c.checks?.time===false?'超出时间':'待确认')));
    if(secs){
      card.append(node('div',{class:'headline'},node('strong',{},'约 '+duration(secs)),node('span',{class:'mode'},icon(drive?'route':'train-front'),drive?'自驾':c.outbound?.routes?.[c.selectedOutbound??0]?.hasRail?'高铁/火车':'公共交通'),node('span',{class:'km'},`直线 ${km} 公里`),km>=80&&km/(ride/3600)>=60?node('span',{class:'contrast-tag'},'看着远，其实近'):null));
      card.append(node('p',{class:'facts'},drive?`公共交通 ${t!=null?'约'+duration(t):'没查到'}`:`自驾 ${d!=null?'约'+duration(d):'没查到'}`,drive?(c.drive.tolls!=null?` · 过路费约 ¥${c.drive.tolls}（不含油费）`:''):(fare?` · 往返车费约 ¥${Number(fare.value).toFixed(0)}`:'')));
    } else card.append(node('p',{class:'facts'},'高德没有查到可用的公共交通，也没有驾车结果。'));
    card.append(node('div',{class:'extras','data-extras':c.destination.name}));
    const details=node('details',{class:'how'},node('summary',{},'怎么去、怎么回',icon('chevron-down')),
      node('p',{class:'subtext'},`单程时间含门到门接驳和出发前后 ${input.bufferMinutes} 分钟预留。${drive?'自驾时间来自高德驾车规划，':''}铁路车程是高德参考值，具体车次以 12306 为准。`),
      directionView(c.outbound,'去程',c.selectedOutbound),directionView(c.inbound,'返程',c.selectedInbound),
      node('div',{class:'route-actions'},node('a',{href:'https://www.12306.cn/',target:'_blank',rel:'noreferrer'},'12306 查车次',icon('arrow-up-right')),
      node('a',{href:`https://uri.amap.com/navigation?from=${input.origin.location},${encodeURIComponent(input.origin.name)}&to=${c.destination.location},${encodeURIComponent(c.destination.name)}&mode=${drive?'car':'bus'}&coordinate=gaode&callnative=0`,target:'_blank',rel:'noreferrer'},'在高德里打开',icon('arrow-up-right'))));
    card.append(details);
    return card;
  });
  if(!cards.length)cards.push(node('p',{class:'failure'},'本批没有符合当前筛选的路线。可切换「全部」查看原因，或调整条件再查询。'));
  if(result.type==='discover')cards.unshift(node('p',{class:'subtext'},result.source==='ai'?`共查了 ${result.checked} 个地方，在你时间内的排在前面。`:`本批检查 ${result.checked} 个城市；检索半径内共 ${result.totalCandidates} 个候选。显示 ${visible.length} 个目的地；缺项仍标为待核实。切换「全部」可查看被排除的结果。`));
  for(const f of result.failures||[])cards.push(node('p',{class:'failure'},`${f.name}：${f.message}`));
  if(result.source==='ai')cards.unshift(node('div',{id:'ai-summary',class:'ai-summary'}));
  $('#results').replaceChildren(...cards);$('#next-batch').hidden=result.nextOffset===null||result.nextOffset===undefined;state.map.points=[{...input.origin,origin:true},...visible.flatMap(({c,i})=>c.status==='no_route'&&!c.fastSeconds?[]:[(f=>({...c.destination,comparisonIndex:i,tier:tierOf(oneWay(c)),dim:!f,mapLabel:!f&&innerWidth<=760?c.destination.name.replace(/站$/,''):markerLabel(c,input.origin)}))(c.checks?.time===true&&c.status!=='outside')])];renderSummary(trip);renderExtras(trip);state.map.overview=state.map.points;state.map.ends=null;state.map.overviewSpokes=state.map.spokes=result.type==='discover'?visible.filter(({c})=>c.status!=='no_route').map(({c,i})=>({from:input.origin.location,to:c.destination.location,tier:tierOf(oneWay(c)),reference:!isDrive(c)&&!!(c.reference?.out||c.outSeconds===null),drive:isDrive(c),index:i})):[];const first=result.comparisons.find(c=>c.status!=='no_route');state.map.legs=result.type==='route'?(first?.outbound.routes[first.selectedOutbound??0]?.legs||[]):[];fitMap();$('#map-title').textContent=result.type==='discover'?'这一次，能走多远':input.destination.name;
}
async function query(offset=0){if(state.busy)return;if(!$('#trip-form').reportValidity())return;const input=formInput();if(!input.origin||(input.mode==='route'&&!input.destination)){feedback('请先搜索并从结果中选择起终点；输入文字还没有确认具体位置。',true);return;}clearInterval(progress.timer);progress.start=null;setBusy(true);$('#result-section').hidden=true;$('#open-results').hidden=true;state.map.overview=null;state.map.legs=[];state.map.spokes=[];state.map.points=[{...input.origin,origin:true},...(input.mode==='route'?[input.destination]:[])];$('#map-title').textContent=input.mode==='discover'?'正在发现去处':'正在查询往返';if(innerWidth<=760)mapMode(true);fitMap();
  try{
    let places=[input.destination],cands=null;
    if(input.mode==='discover'){cands=await api('/api/candidates',{input,offset});places=cands.points;}
    progress.origin={name:input.origin.name,location:input.origin.location};progress.cities=places.map(d=>({name:d.name,location:d.location,state:'pending'}));livePins();fitMap();
    const {comparisons,failures}=await runLegs(input,places,(i,st,c)=>{liveCity(i,st,c);feedback(st==='active'?`正在查 ${i+1}/${places.length}：${places[i].name}（公共交通和自驾）`:'');});
    const result=input.mode==='discover'?{type:'discover',comparisons,failures,totalCandidates:cands.total,checked:places.length,offset,nextOffset:cands.nextOffset,queriedAt:new Date().toISOString()}:{type:'route',comparisons,failures,queriedAt:new Date().toISOString(),nextOffset:null};
    if(!comparisons.length&&failures.length)throw new Error(failures[0].message);
    const trip={id:crypto.randomUUID(),savedAt:new Date().toISOString(),kind:'snapshot',input,result};storeTrip(trip);renderResult(trip);await refreshSaved();
  }catch(e){feedback(e.message,true);}finally{progress.start=null;setBusy(false);if(!$('#feedback').classList.contains('error')){clearTimeout(toastTimer);toastTimer=setTimeout(()=>{$('#feedback').textContent='';},6500);}}}
$('#result-filter').addEventListener('change',()=>{if(state.current?.result)renderResult(state.current,state.viewHistorical);});
$('#trip-form').addEventListener('submit',e=>{e.preventDefault();query();});
for(const which of ['origin','destination']){$(`[data-search="${which}"]`).addEventListener('click',()=>search(which));$(`#${which}`).addEventListener('input',()=>{state[which]=null;$(`#${which}-status`).classList.remove('selected');state.map.overview=null;state.map.legs=[];mapView.clearLines();state.searchSeq[which]++;$(`#${which}-status`).textContent='输入已更改，请重新搜索并选择。';$(`#${which}-results`).replaceChildren();});$(`#${which}`).addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();search(which);}});}
$('#mode-route').addEventListener('click',()=>setMode('route'));$('#mode-discover').addEventListener('click',()=>setMode('discover'));
for(const b of document.querySelectorAll('[data-days]'))b.addEventListener('click',()=>{const d=new Date(escapeDate($('#departure').value));if(!Number.isNaN(+d)){document.querySelectorAll('[data-days]').forEach(x=>x.classList.toggle('selected',x===b));d.setTime(+d+(Number(b.dataset.days)-1)*86400000);$('#return-at').value=localValue(+d).slice(0,10)+'T18:00';}});
$('#save-draft').addEventListener('click',async()=>{if(!$('#trip-form').reportValidity())return;const input=formInput();if(!input.originText.trim()){feedback('请先填写起点。',true);return;}if(storeTrip({id:crypto.randomUUID(),savedAt:new Date().toISOString(),kind:'draft',input,result:null})!==false){await refreshSaved();feedback('出行计划已保存在这个浏览器。之后可以在「我的行程」重新打开。');}});
$('#import-trips').addEventListener('change',async e=>{const file=e.target.files[0];e.target.value='';if(!file)return;try{const data=JSON.parse(await file.text());const list=(Array.isArray(data)?data:[data]).filter(t=>t&&typeof t.id==='string'&&t.input&&t.savedAt);if(!list.length)throw new Error();const known=new Set(readTrips().map(t=>t.id));writeTrips([...readTrips(),...list.filter(t=>!known.has(t.id))].sort((a,b)=>String(b.savedAt).localeCompare(String(a.savedAt))));await refreshSaved();}catch{$('#saved-list').prepend(node('p',{class:'failure'},'这个文件不是时间地图导出的行程。'));}});
$('#next-batch').addEventListener('click',()=>{if(state.current?.result){applyInput(state.current.input);query(state.current.result.nextOffset);}});
$('#show-explore').addEventListener('click',goExplore);$('#show-saved').addEventListener('click',async()=>{$('#explore').hidden=true;$('#saved').hidden=false;$('#show-explore').classList.remove('active');$('#show-saved').classList.add('active');try{await refreshSaved();}catch(e){$('#saved-list').replaceChildren(node('p',{class:'failure'},e.message));}});
$('#geolocate').addEventListener('click',()=>{if(!navigator.geolocation){feedback('当前浏览器不支持定位，请手动搜索出发地。',true);return;}const seq=++state.searchSeq.origin;$('#origin-status').textContent='等待定位授权…';navigator.geolocation.getCurrentPosition(async pos=>{try{const r=await api('/api/location',{location:`${pos.coords.longitude.toFixed(6)},${pos.coords.latitude.toFixed(6)}`,gps:true});if(seq===state.searchSeq.origin)choose('origin',r.point);}catch(e){if(seq===state.searchSeq.origin)$('#origin-status').textContent=e.message;}},e=>{if(seq===state.searchSeq.origin)$('#origin-status').textContent=e.code===1?'定位未获允许。你仍可手动搜索出发地。':'暂时无法获取位置，请手动搜索出发地。';},{timeout:10000,maximumAge:60000,enableHighAccuracy:true});});
for(const [id,delta]of [['zoom-in',1],['zoom-out',-1]])$('#'+id).addEventListener('click',()=>mapView.zoomBy(delta));
$('#map-fit').addEventListener('click',()=>{if(state.map.overview){state.map.points=state.map.overview;state.map.legs=[];state.map.ends=null;state.map.spokes=state.current?.result?(state.map.overviewSpokes||[]):[];state.selectedComparison=null;document.querySelectorAll('.route-card.active').forEach(el=>el.classList.remove('active'));}fitMap();});
for(const which of ['origin','destination'])$('#pick-'+which).addEventListener('click',()=>{if(!mapView.ready){feedback('交互地图还未加载完成，请先连接或重试地图。',true);return;}state.map.pick=which;mapView.setPick(which);$('#pick-origin').classList.toggle('active',which==='origin');$('#pick-destination').classList.toggle('active',which==='destination');feedback(`点击地图选择${which==='origin'?'出发地':'目的地'}，拖动仍可移动地图。`);});
async function pickMapLocation(which,location){
  if(state.busy||state.map.pick!==which)return;
  endPicking();state.map.pick=null;mapView.setPick(null);$('#pick-origin').classList.remove('active');$('#pick-destination').classList.remove('active');
  const seq=++state.searchSeq[which];
  try{const r=await api('/api/location',{location});if(seq!==state.searchSeq[which]||state.busy)return;if(which==='destination')setMode('route');await choose(which,which==='origin'?{...r.point,name:shortPlace(r.point.name),address:'地图上选的点 · '+r.point.name}:r.point);feedback('已选定地图上的位置。');}catch(err){feedback(err.message,true);}
}
$('#retry-map').addEventListener('click',()=>mapView.init());
const tomorrow=new Date(Date.now()+86400000);$('#departure').value=localValue(+tomorrow).slice(0,10)+'T09:00';$('#return-at').value=localValue(+tomorrow+86400000).slice(0,10)+'T18:00';setMode('discover');
try{const status=await api('/api/status');state.configured=status.configured;state.interactiveConfigured=status.interactiveConfigured;state.aiConfigured=status.aiConfigured;connectionStatus();await refreshSaved();mapView.init();}catch(e){feedback(e.message,true);}

$('#close-results').addEventListener('click',()=>{$('#result-section').hidden=true;$('#open-results').hidden=false;fitMap();});
$('#open-results').addEventListener('click',()=>{if(state.current?.result)openTrip(state.current);});
$('#back-explore').addEventListener('click',goExplore);
$('#about-data').addEventListener('click',()=>$('#data-info').showModal());
$('#close-data').addEventListener('click',()=>$('#data-info').close());
$('#mobile-map').addEventListener('click',()=>mapMode(true));
$('#mobile-plan').addEventListener('click',()=>mapMode(false));
$('#empty-start').addEventListener('click',()=>{mapMode(false);$('#ask-input').focus();});
let resizeTimer;window.addEventListener('resize',()=>{clearTimeout(resizeTimer);resizeTimer=setTimeout(()=>{if(!$('#explore').hidden)mapView.resize();},300);});

// AI entry: one sentence -> DeepSeek conditions -> real AMap round trips -> AMap MCP weather/nearby -> short advice.
function renderSummary(trip){const box=document.querySelector('#ai-summary'),r=trip.result;if(!box||r.source!=='ai')return;box.replaceChildren(node('p',{class:'ask-question'},r.label||'「'+r.question+'」'),node('p',{class:'subtext'},`从${trip.input.origin.name}出发 · ${trip.input.departure.slice(5).replace('T',' ')} 去，${trip.input.returnAt.slice(5).replace('T',' ')} 回 · 每程 ${trip.input.maxHours} 小时内`),node('p',{class:'ai-text'},r.summary??'正在根据查到的结果整理推荐…')||null,node('p',{class:'ai-source'},icon('sparkles'),'车程和票价是高德实查的参考值，具体车次以 12306 为准；前 3 个城市附天气和周边。'));if(r.summary==='')box.querySelector('.ai-text').textContent='这次没有生成文字推荐，可以直接看下面各城市的车程。';}
function renderExtras(trip){const items=trip.result.extras?.items||[];for(const item of items){const slot=[...document.querySelectorAll('[data-extras]')].find(el=>el.dataset.extras===item.name);if(!slot)continue;const weather=(item.weather||[]).map(d=>`${d.date.slice(5)} ${d.day}${d.day!==d.night?'转'+d.night:''} ${d.low}~${d.high}°C`).join('；');slot.replaceChildren(weather?node('p',{},icon('calendar-days'),weather):null,item.pois?.length?node('p',{},icon('map-pin'),`附近${trip.result.extras.keyword}：`+item.pois.slice(0,3).map(p=>p.name).join('、')):null);}}
const STEPS=['理解你的需求','用高德查往返车程','查天气和周边','写一段推荐'];
const progress={timer:null};
const fmtShort=sec=>sec==null?'未查到':`${sec>=3600?Math.floor(sec/3600)+'小时':''}${Math.round(sec%3600/60)}分`;
function progressNode(compact){
  const p=progress,secs=Math.round((Date.now()-p.start)/1000);
  return node('div',{class:'ask-progress'+(compact?' compact':'')},
    node('div',{class:'ap-head'},node('span',{class:'ap-spin','aria-hidden':'true'}),node('strong',{},p.headline||STEPS[Math.min(p.step,3)]+'…'),node('span',{class:'ap-time'},`${secs} 秒`)),
    node('ol',{class:'ap-steps'},STEPS.map((label,i)=>node('li',{class:i<p.step?'done':i===p.step?'active':'todo'},node('i',{'aria-hidden':'true'},i<p.step?'✓':String(i+1)),label,
      i===1&&p.cities.length&&!compact?node('ul',{class:'ap-cities'},p.cities.map(c=>node('li',{class:c.state},node('span',{},c.name),node('em',{},c.state==='done'?(c.fits?'✓ ':'')+(c.drive?'自驾':'')+'约'+fmtShort(c.seconds):c.state==='active'?'查询中…':c.state==='fail'?'没查到':'等待')))):null))));
}
function renderProgress(){
  const p=progress,log=$('#ask-log'),card=$('#map-progress');if(!p.start)return;
  if(p.final){log.replaceChildren(node('p',{class:p.final.kind},p.final.text));card.hidden=true;return;}
  log.replaceChildren(progressNode(false));card.hidden=false;card.replaceChildren(progressNode(true));
  $('#map-title').textContent=`${STEPS[Math.min(p.step,3)]}…`;
}
function startProgress(){clearInterval(progress.timer);Object.assign(progress,{start:Date.now(),step:0,cities:[],headline:'',final:null});progress.timer=setInterval(renderProgress,1000);renderProgress();}
function endProgress(text,kind){clearInterval(progress.timer);const secs=Math.round((Date.now()-progress.start)/1000);progress.final={text:kind==='done'?`查完了，用时 ${secs} 秒。${text}`:text,kind};renderProgress();}
function askLog(text,kind=''){const log=$('#ask-log');log.hidden=false;log.replaceChildren(node('p',{class:kind},text));}
function livePins(){
  const o=progress.origin;if(!o)return;
  state.map.points=[{...o,origin:true},...progress.cities.map(c=>({name:c.name,location:c.location,tier:c.state==='done'?tierOf(c.seconds):0,pending:c.state!=='done',mapLabel:c.state==='done'?`${innerWidth<=760?c.name.replace(/站$/,''):c.name+' ·'} ${c.drive?'自驾':''}约${innerWidth<=760?fmtShort(c.seconds):duration(c.seconds)}`:c.state==='fail'?`${c.name} · 没查到`:`${c.name.replace(/站$/,'')} · 查询中…`}))];
  state.map.spokes=progress.cities.filter(c=>c.state==='done'&&c.seconds!=null).map(c=>({from:o.location,to:c.location,tier:tierOf(c.seconds),reference:c.reference&&!c.drive,drive:c.drive,animate:!c.drawn}));
  progress.cities.forEach(c=>{if(c.state==='done')c.drawn=true;});state.map.legs=[];state.map.ends=null;
}
const FATAL=['NOT_CONFIGURED','PROVIDER_AUTH','PROVIDER_LIMIT','RATE_LIMITED','DAILY_LIMIT'];
// One request per destination keeps each server call small; run them one by one (AMap QPS) and report each.
async function runLegs(input,places,onEach){
  const comparisons=[],failures=[];
  for(const [i,dest] of places.entries()){
    onEach(i,'active');
    try{const {comparison}=await api('/api/leg',{input,destination:dest});comparisons.push(comparison);onEach(i,'done',comparison);}
    catch(e){if(FATAL.includes(e.code))throw e;failures.push({name:dest.name,message:e.message});onEach(i,'fail');}
  }
  const rank=c=>c.status==='no_route'||c.fastSeconds==null?3:c.status==='outside'?2:c.checks?.time===true?0:1;
  comparisons.sort((a,b)=>rank(a)-rank(b)||(a.fastSeconds??Infinity)-(b.fastSeconds??Infinity));
  return {comparisons,failures};
}
function liveCity(i,stateName,c){const city=progress.cities[i];if(!city)return;city.state=stateName;if(c)Object.assign(city,{seconds:c.fastSeconds??null,reference:!!c.reference?.out,drive:c.fastest==='drive',fits:c.checks?.time===true});livePins();drawMap();renderProgress();}
const placeFacts=(c,input)=>({name:c.destination.name,location:c.destination.location,adcode:c.destination.adcode,straightKm:haversine(input.origin.location,c.destination.location),fastest:c.fastest,oneWayMinutes:c.fastSeconds==null?null:Math.round(c.fastSeconds/60),transitMinutes:c.status==='no_route'||c.outSeconds==null?null:Math.round(c.outSeconds/60),driveMinutes:c.drive?.duration?Math.round((c.drive.duration+input.bufferMinutes*60)/60):null,driveTolls:c.drive?.tolls??null,durationIsReference:!!c.reference?.out,roundTripFareReference:refFare(c)?.value??null,withinTime:c.checks?.time??null,status:c.status});
async function askAI(question,label=''){
  if(state.busy||!question.trim())return;
  setBusy(true);$('#ask-send').disabled=true;$('#ask-input').disabled=true;$('#ask-send').replaceChildren(node('span',{},'正在查，约 30 秒…'),icon('loader-circle'));$('#ask-form').classList.add('busy');$('#result-section').hidden=true;$('#open-results').hidden=true;
  startProgress();$('#map-title').textContent='正在理解你的需求…';
  let trip=null;
  try{
    const planned=await api('/api/ask/plan',{question,origin:state.origin,previous:state.lastPlan||null});
    const {plan,input,destinations}=planned;
    state.lastPlan={originText:plan.originName,mode:plan.mode,destinationText:plan.destinationText,departure:plan.departure,returnAt:plan.returnAt,maxHours:plan.maxHours,budget:plan.budget,interests:plan.interests};
    progress.step=1;progress.origin={name:input.origin.name,location:input.origin.location};progress.cities=destinations.map(d=>({name:d.name,location:d.location,state:'pending'}));
    progress.headline=`${plan.understood||'已理解'} · 查 ${destinations.length} 个地方的公共交通和自驾`;
    livePins();if(innerWidth<=760)mapMode(true);fitMap();renderProgress();
    const {comparisons,failures}=await runLegs(input,destinations,liveCity);
    const result={type:plan.mode==='route'?'route':'discover',source:'ai',question:question.trim(),label,understood:plan.understood,comparisons,failures,totalCandidates:destinations.length,checked:destinations.length,offset:0,nextOffset:null,queriedAt:new Date().toISOString()};
    trip={id:crypto.randomUUID(),savedAt:new Date().toISOString(),kind:'snapshot',input,result,plan};
    progress.step=2;progress.headline='';applyInput(input);state.origin=input.origin;updateAskOrigin();storeTrip(trip);renderResult(trip);await refreshSaved();renderProgress();
    try{
      const fin=await api('/api/ask/finish',{question:question.trim(),input,poiKeyword:plan.poiKeyword,places:comparisons.map(c=>placeFacts(c,input))});
      trip.result.extras={keyword:fin.keyword,items:fin.extras};progress.step=3;renderExtras(trip);
      trip.result.summary=fin.summary;progress.step=4;renderSummary(trip);storeTrip(trip);
    }catch(e){trip.result.summary='';renderSummary(trip);storeTrip(trip);}
    endProgress('想换个玩法？改一下上面的选项再找一次。','done');
  }catch(e){endProgress(e.message,'error');feedback(e.message,true);}
  finally{clearInterval(progress.timer);setBusy(false);$('#ask-send').disabled=false;$('#ask-input').disabled=false;$('#ask-form').classList.remove('busy');$('#ask-send').replaceChildren(node('span',{},'换个条件再找'),icon('arrow-right'));updateAskOrigin();if(trip)$('#map-title').textContent=trip.result.type==='discover'?'这一次，能走多远':trip.input.destination?.name||'探索地图';}
}
// Step 1: where from. Every action gives visible feedback in the step itself.
function updateAskOrigin(){
  const o=state.origin;$('#origin-chosen').hidden=!o;$('#origin-pick').hidden=!!o;$('#step-origin').classList.toggle('done',!!o);
  if(o){$('#origin-chosen-name').textContent=o.name;$('#origin-chosen-addr').textContent=o.address&&o.address!==o.name?o.address:'';$('#origin-alert').hidden=true;$('#ask-origin-results').replaceChildren();}
  $('#ask-send').disabled=!o||state.busy;$('#ask-hint').textContent=o?'选好后点上面的按钮，大约半分钟出结果':'先在上面选好出发地';$('#ask-hint').classList.toggle('ready',!!o);
}
// "浙江省嘉兴市南湖区南湖街道烟雨路" -> "嘉兴市南湖区"; falls back to the input.
function shortPlace(addr){const m=String(addr||'').replace(/^.+?(省|自治区)/,'').match(/^(.+?(市|自治州|地区|盟))?(.+?(区|县|市|旗))?/);const v=((m?.[1]||'')+(m?.[3]||'')).trim();return v||String(addr||'');}
function originAlert(text){const box=$('#origin-alert');box.hidden=false;box.replaceChildren(icon('circle-alert'),node('span',{},text));}
async function setOrigin(p){$('#origin-alert').hidden=true;await choose('origin',p);updateAskOrigin();}
function locateBusy(on){const b=$('#ask-locate');b.disabled=on;b.classList.toggle('loading',on);b.replaceChildren(icon(on?'loader-circle':'locate-fixed'),node('span',{},on?'正在定位，请在浏览器弹窗里点“允许”…':'使用我的当前位置'));}
$('#ask-locate').addEventListener('click',()=>{
  if(!navigator.geolocation){originAlert('这个浏览器不支持定位。直接在下面输入地点，或点一个常用城市。');$('#ask-origin-input').focus();return;}
  locateBusy(true);const seq=++state.searchSeq.origin;
  navigator.geolocation.getCurrentPosition(async pos=>{try{const r=await api('/api/location',{location:`${pos.coords.longitude.toFixed(6)},${pos.coords.latitude.toFixed(6)}`,gps:true});if(seq===state.searchSeq.origin)await setOrigin({...r.point,name:shortPlace(r.point.name),address:'你的当前位置 · '+r.point.name});}catch(e){originAlert(e.message);}finally{locateBusy(false);}},
    e=>{locateBusy(false);originAlert(e.code===1?'浏览器没有允许读取位置。可以点地址栏左边的图标，把“位置”改成允许后再点一次；也可以直接在下面输入地点，或点一个常用城市。':'暂时定不到位置（电脑没开定位服务时很常见）。直接在下面输入地点，或点一个常用城市就行。');$('#ask-origin-input').focus();},{timeout:12000,maximumAge:300000,enableHighAccuracy:false});
});
let searchTimer;
async function askOriginSearch(){
  const q=$('#ask-origin-input').value.trim(),out=$('#ask-origin-results');
  if(q.length<2){out.replaceChildren();return;}
  const seq=++state.searchSeq.origin;out.replaceChildren(node('p',{class:'origin-searching'},icon('loader-circle'),'正在搜索…'));
  try{const r=await api('/api/places?q='+encodeURIComponent(q));if(seq!==state.searchSeq.origin)return;
    out.replaceChildren(...(r.points.length?r.points.slice(0,6).map(p=>node('button',{type:'button',role:'option',onclick:()=>setOrigin(p)},icon('map-pin'),node('span',{},p.name,node('small',{},p.address)))):[node('p',{class:'origin-searching'},'没找到，换个说法试试，比如加上城市名。')]));}
  catch(e){if(seq===state.searchSeq.origin)out.replaceChildren(node('p',{class:'origin-searching error'},e.message));}
}
$('#ask-origin-input').addEventListener('input',()=>{clearTimeout(searchTimer);searchTimer=setTimeout(askOriginSearch,350);});
$('#ask-origin-input').addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.isComposing){e.preventDefault();clearTimeout(searchTimer);askOriginSearch();}});
for(const b of document.querySelectorAll('[data-city]'))b.addEventListener('click',async()=>{b.classList.add('loading');try{const r=await api('/api/location',{location:b.dataset.loc});await setOrigin({...r.point,name:b.dataset.city+'市中心',address:r.point.name});}catch(e){originAlert(e.message);}finally{b.classList.remove('loading');}});
$('#origin-change').addEventListener('click',()=>{state.origin=null;$('#origin').value='';state.map.points=state.map.points.filter(x=>!x.origin);state.map.spokes=[];state.map.legs=[];drawMap();updateAskOrigin();$('#ask-origin-input').value='';$('#ask-origin-input').focus();});
// Picking on the map is an explicit mode with a banner; on phones the sheet steps aside.
function endPicking(){$('#explore').classList.remove('picking');$('#pick-banner').hidden=true;state.map.pick=null;mapView.setPick(null);$('#pick-origin').classList.remove('active');}
$('#ask-mappick').addEventListener('click',()=>{if(!mapView.ready){originAlert('地图还在加载，请稍等几秒再试。');return;}$('#explore').classList.add('picking');$('#pick-banner').hidden=false;$('#pick-origin').click();requestAnimationFrame(()=>mapView.resize());});
$('#pick-cancel').addEventListener('click',endPicking);
// Step 2: how to travel. The choices become one sentence for the AI; free text is optional.
const prefs={days:'weekend',hours:'3',likes:new Set()};
for(const group of document.querySelectorAll('.seg'))for(const b of group.querySelectorAll('button'))b.addEventListener('click',()=>{prefs[group.dataset.group]=b.dataset.v;group.querySelectorAll('button').forEach(x=>x.setAttribute('aria-pressed',String(x===b)));});
for(const b of document.querySelectorAll('[data-group="likes"] button'))b.addEventListener('click',()=>{const v=b.textContent;prefs.likes.has(v)?prefs.likes.delete(v):prefs.likes.add(v);b.setAttribute('aria-pressed',String(prefs.likes.has(v)));});
function composeQuestion(){
  const days={weekend:'这个周末玩两天，周六早上出发、周日傍晚回来',three:'玩三天，最近的周六早上出发',day:'当天往返，明天早上出发、晚上回来'}[prefs.days];
  const likes=[...prefs.likes].filter(v=>v!=='随便走走');
  const extra=$('#ask-input').value.trim();
  return `从我选的出发地出发，${days}，每程交通不超过 ${prefs.hours} 小时${likes.length?`，想去${likes.join('、')}`:'，随便走走'}${extra?`。另外：${extra}`:''}`;
}
$('#ask-form').addEventListener('submit',e=>{e.preventDefault();if(!state.origin){originAlert('先选好出发地：可以定位、输入地点，或点一个常用城市。');return;}state.lastPlan=null;const likes=[...prefs.likes];askAI(composeQuestion(),[{weekend:'这个周末',three:'玩三天',day:'当天往返'}[prefs.days],`单程 ${prefs.hours} 小时内`,...(likes.length?[likes.join('、')]:[]),...($('#ask-input').value.trim()?[$('#ask-input').value.trim()]:[])].join(' · '));});
