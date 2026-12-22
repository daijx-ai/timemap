let sdkLoading,loadedKey;
// Tier colours have one source: the --t0…--t4 variables in style.css, read once the page is styled.
const TIER={};
// Same test as app.js (contract C1): phones, landscape phones and windows narrower than 900px.
export const COMPACT_MQ='(max-width:899px), (orientation:landscape) and (max-height:500px)';
const compact=()=>typeof matchMedia==='function'&&matchMedia(COMPACT_MQ).matches;
function readTiers(){
  if(typeof document==='undefined'||typeof getComputedStyle!=='function')return;
  const css=getComputedStyle(document.documentElement);
  for(const k of [0,1,2,3,4]){const v=css.getPropertyValue('--t'+k).trim();if(v)TIER[k]=v;}
}
const tierColor=k=>{if(!TIER[0])readTiers();return TIER[k]||TIER[0];};
const reducedMotion=()=>matchMedia('(prefers-reduced-motion: reduce)').matches;
const frame=fn=>typeof requestAnimationFrame==='function'?requestAnimationFrame(fn):setTimeout(fn,16);
// A gentle quadratic arc between two "lng,lat" points, sampled for a Polyline.
export function arc(from,to,bend=.18,steps=40){
  const [x1,y1]=from.split(',').map(Number),[x2,y2]=to.split(',').map(Number);
  const mx=(x1+x2)/2,my=(y1+y2)/2,dx=x2-x1,dy=y2-y1,cx=mx-dy*bend,cy=my+dx*bend,out=[];
  for(let i=0;i<=steps;i++){const t=i/steps,u=1-t;out.push([u*u*x1+2*u*t*cx+t*t*x2,u*u*y1+2*u*t*cy+t*t*y2]);}
  return out;
}
// How much of the map an overlay (result panel, planner sheet) covers, and from which side.
// A panel wider than 80% of the map sitting in its lower half is a bottom sheet; otherwise its centre decides left or right.
export function occlusion(el,map){
  if(!el||el.hidden)return null;
  const css=getComputedStyle(el);if(css.display==='none'||css.visibility==='hidden')return null;
  const p=el.getBoundingClientRect(),l=Math.max(p.left,map.left),r=Math.min(p.right,map.right),t=Math.max(p.top,map.top),b=Math.min(p.bottom,map.bottom);
  if(r<=l||b<=t)return null;
  if(r-l>map.width*.8&&(t+b)/2>map.top+map.height/2)return {side:'bottom',amount:map.bottom-t};
  return (l+r)/2<map.left+map.width/2?{side:'left',amount:r-map.left}:{side:'right',amount:map.right-l};
}
function loadSdk(config) {
  if(window.AMap){if(loadedKey!==config.key)return Promise.reject(new Error('地图需要更新，请刷新页面。'));return Promise.resolve(window.AMap);}
  if(sdkLoading)return sdkLoading;
  loadedKey=config.key;
  window._AMapSecurityConfig={serviceHost:location.origin+config.serviceHost};
  sdkLoading=new Promise((resolve,reject)=>{
    const script=document.createElement('script');
    const timer=setTimeout(()=>{script.remove();reject(new Error('地图加载超时，请点重试或刷新页面。'));},20000);
    script.src='https://webapi.amap.com/maps?'+new URLSearchParams({v:config.version,key:config.key});
    script.async=true;
    script.onload=()=>{clearTimeout(timer);if(window.AMap)resolve(window.AMap);else reject(new Error('地图组件未能初始化。'));};
    script.onerror=()=>{clearTimeout(timer);script.remove();reject(new Error('地图没有加载出来，请点重试或刷新页面。'));};
    document.head.append(script);
  }).catch(error=>{sdkLoading=null;throw error;});
  return sdkLoading;
}

export class InteractiveMap {
  constructor({container,empty,onPick,onSelect,onReady,onError}) {
    Object.assign(this,{container,empty,onPick,onSelect,onReady,onError});
    this.map=null;this.ready=false;this.pending=null;this.markers=[];this.pins=[];this.lines=[];this.pickMode=null;this.latest={points:[],legs:[],selected:null};
    // Normalize modern wheel events: the SDK's wheel handler does not respond in IAB.
    this.wheelDelta=0;
    container.addEventListener('wheel',event=>{
      if(!this.ready||!Number.isFinite(event.deltaY)||event.deltaY===0)return;
      event.preventDefault();
      const pixels=event.deltaY*(event.deltaMode===1?16:event.deltaMode===2?container.clientHeight:1);
      this.wheelDelta-=Math.max(-120,Math.min(120,pixels))/240;
      if(!this.wheelFrame)this.wheelFrame=requestAnimationFrame(()=>{
        this.wheelFrame=null;const delta=this.wheelDelta;this.wheelDelta=0;
        if(this.ready)this.zoomBy(delta,true);
      });
    },{passive:false});
  }
  async init() {
    if(this.ready)return true;
    if(this.pending)return this.pending;
    this.empty.hidden=false;this.empty.querySelector('h3').textContent='正在加载地图';
    this.empty.querySelector('.empty-description').textContent='加载完成后，即可自由拖动与缩放。';
    this.pending=(async()=>{
      const response=await fetch('/api/map/config');const config=await response.json();
      if(!response.ok)throw new Error(config.error?.message||'地图服务还没配置好，请稍后再试。');
      const AMap=await loadSdk(config);
      if(this.map)this.map.destroy();
      readTiers();
      const small=compact();
      this.map=new AMap.Map(this.container,{viewMode:'2D',mapStyle:'amap://styles/whitesmoke',zoom:small?4.2:4.6,center:small?[113,26]:[112,33],resizeEnable:true,dragEnable:true,zoomEnable:true,scrollWheel:false,doubleClickZoom:true,touchZoom:true,keyboardEnable:true,animateEnable:!reducedMotion()});
      await new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>reject(new Error('地图加载超时，请点重试或刷新页面。')),20000);
        this.map.on('complete',()=>{clearTimeout(timer);resolve();});
      });
      this.ready=true;this.empty.hidden=true;
      const readView=()=>{const c=this.map.getCenter();this.container.dataset.center=`${c.lng.toFixed(6)},${c.lat.toFixed(6)}`;this.container.dataset.zoom=String(this.map.getZoom());this.declutterSoon();};
      this.map.on('moveend',readView);this.map.on('zoomend',readView);readView();
      this.map.on('resize',()=>this.fit());
      this.map.on('click',event=>{if(this.pickMode)this.onPick(this.pickMode,`${event.lnglat.lng.toFixed(6)},${event.lnglat.lat.toFixed(6)}`);});
      this.render(this.latest.points,this.latest.legs,this.latest.selected,true,this.latest.opts||{});
      this.onReady?.();return true;
    })().catch(error=>{
      this.ready=false;if(this.map){this.map.destroy();this.map=null;}
      this.empty.hidden=false;this.empty.querySelector('h3').textContent='地图暂时没有加载出来';this.empty.querySelector('.empty-description').textContent=error.message;
      this.onError?.(error.message);return false;
    }).finally(()=>{this.pending=null;});
    return this.pending;
  }
  // Points follow contract C4: {location,label,time,tier,dim} (+origin, pending, comparisonIndex). The name may be
  // cut short, the time never is. Compact layouts show a short name and the time (.pin-short): names of up to 5
  // characters whole, longer ones as their first 4 and "…" (cutting 杨柳青古镇 to 杨柳青古 read like a typo); the
  // selected place shows its full name; the origin reads 出发.
  pinNode(p,selected) {
    const button=document.createElement('button');button.type='button';
    const isSelected=!p.origin&&selected!=null&&p.comparisonIndex===selected;
    const name=p.label??p.name??'';
    let time=p.time;
    if(time==null&&p.mapLabel&&!p.origin)time=p.mapLabel.startsWith(name)?p.mapLabel.slice(name.length).replace(/^\s*·?\s*/,''):'';
    if(time==null&&p.pending)time='查询中…';
    button.className=`pin${p.origin?' origin':''}${p.tier?' tier-'+p.tier:''}${p.pending?' pending':''}${p.dim?' dim':''}${isSelected?' selected':''}${!p.origin&&!time?' no-time':''}`;
    const span=(cls,text)=>{const s=document.createElement('span');s.className=cls;s.textContent=text;return s;};
    if(p.origin)button.append(span('pin-time','出发'),span('pin-name','· '+name));
    else{const chars=[...name];button.append(span('pin-name',name),span('pin-short',chars.length<=5?name:chars.slice(0,4).join('')+'…'),...(time?[span('pin-time',time)]:[]));}
    button.title=p.origin?'出发地：'+name:[name,time].filter(Boolean).join(' ');button.setAttribute('aria-label',button.title);
    return {button,isSelected};
  }
  render(points,legs,selected=null,fit=false,{spokes=[],ends=null}={}) {
    this.latest={points,legs,selected,opts:{spokes,ends}};
    if(!this.ready)return;
    const AMap=window.AMap;
    cancelAnimationFrame(this.animation);
    this.map.remove([...this.markers,...this.lines]);this.markers=[];this.pins=[];this.lines=[];
    points.forEach((p,index)=>{
      const {button,isSelected}=this.pinNode(p,selected);
      button.addEventListener('click',e=>{e.stopPropagation();if(this.pickMode){this.onPick(this.pickMode,p.location);return;}if(!p.origin&&Number.isInteger(p.comparisonIndex))this.onSelect(p.comparisonIndex);});
      const z=isSelected?135:p.origin?120:p.dim?110:130;
      const marker=new AMap.Marker({position:p.location.split(',').map(Number),content:button,anchor:'bottom-center',bubble:false,zIndex:z});
      this.markers.push(marker);this.pins.push({el:button,marker,z,index,rank:isSelected?0:p.origin?1:p.dim?3:2});
    });
    // Spokes: one arc from the origin to each destination, coloured by one-way time tier.
    // Only solid (public transport) arcs get a white casing; on dashed arcs it would read as a white band.
    const grow=[];
    for(const sp of spokes){
      const full=arc(sp.from,sp.to),animate=sp.animate&&!reducedMotion(),solid=!sp.reference&&!sp.drive;
      const line=new AMap.Polyline({path:animate?full.slice(0,2):full,strokeColor:tierColor(sp.tier),strokeWeight:sp.index===selected?6:3.5,strokeOpacity:selected==null||sp.index===selected?.9:.25,strokeStyle:solid?'solid':'dashed',strokeDasharray:sp.drive?[2,7]:[10,7],lineJoin:'round',lineCap:'round',showDir:solid,...(solid?{isOutline:true,outlineColor:'#ffffff',borderWeight:2}:{}),bubble:true,zIndex:40});
      if(Number.isInteger(sp.index))line.on('click',()=>this.onSelect(sp.index));
      this.lines.push(line);if(animate)grow.push({line,full});
    }
    // Selected route: real metro/bus/drive/taxi geometry in the tier colour, walks in grey; dashed connectors where
    // AMap gives no shape (rail between stations).
    const routeColor=tierColor(ends?.tier);
    const toPoint=p=>typeof p==='string'?p.split(',').map(Number):p;
    let last=ends?.from?toPoint(ends.from):null;
    const connect=to=>{if(last&&to&&Math.hypot(last[0]-to[0],last[1]-to[1])>0.003)this.lines.push(new AMap.Polyline({path:arc(last.join(','),to.join(','),.08),strokeColor:routeColor,strokeWeight:4,strokeStyle:'dashed',strokeDasharray:[12,8],strokeOpacity:.9,bubble:false,zIndex:45}));};
    for(const leg of legs){
      if(!leg.path?.length)continue;
      const path=leg.path.map(toPoint),walk=leg.mode==='步行';connect(path[0]);
      this.lines.push(new AMap.Polyline({path,strokeColor:walk?'#7b8794':routeColor,strokeWeight:walk?3:5,strokeOpacity:.95,strokeStyle:walk?'dashed':'solid',lineJoin:'round',lineCap:'round',bubble:false,zIndex:50}));
      last=path[path.length-1];
    }
    if(ends?.to)connect(toPoint(ends.to));
    this.map.add([...this.lines,...this.markers]);
    if(grow.length){const start=performance.now();const step=now=>{const k=Math.min(1,(now-start)/700);for(const g of grow)g.line.setPath(g.full.slice(0,Math.max(2,Math.ceil(g.full.length*k))));if(k<1)this.animation=requestAnimationFrame(step);};this.animation=requestAnimationFrame(step);}
    if(fit)this.fit();else this.declutterSoon();
  }
  // Space the markers must keep clear of: the top bar, the floating controls and whatever panel covers the map.
  // single: one marker is framed, at a fixed zoom, so any strip of map left can hold it.
  padding(single=false) {
    const rect=this.container.getBoundingClientRect(),small=compact();
    const bar=document.querySelector('.map-topbar')?.getBoundingClientRect();
    const pad={top:small?56:Math.round((bar&&bar.height?bar.bottom-rect.top:62)+8),bottom:small?24:110,left:small?24:80,right:small?56:72,sheet:false};
    // A label hangs above its point, so a bottom sheet needs only 8px; beside a side panel half a label also has to fit.
    const half=small?36:56;
    let plannerSheet=false;
    for(const sel of ['#result-section','#planner']){
      const o=occlusion(document.querySelector(sel),rect);if(!o)continue;
      pad[o.side]=Math.max(pad[o.side],Math.round(o.amount)+8+(o.side==='bottom'?0:half));
      if(o.side==='bottom'&&sel==='#result-section')pad.sheet=true;
      if(o.side==='bottom'&&sel==='#planner')plannerSheet=true;
    }
    // The legend and a showing toast are strips: keep labels above or below them, unless that leaves under 120px. Over
    // the planner sheet (portrait phones) the progress card is one too: it covered 出发 at 320–375 wide (B3).
    const panels={top:pad.top,bottom:pad.bottom};
    for(const el of [document.querySelector('.map-legend'),document.querySelector('#feedback'),plannerSheet?document.querySelector('#map-progress'):null]){
      if(!el||!el.textContent.trim()||!occlusion(el,rect))continue;
      const r=el.getBoundingClientRect();
      if((r.top+r.bottom)/2>rect.top+rect.height/2)pad.bottom=Math.max(pad.bottom,Math.round(rect.bottom-r.top)+8);
      else pad.top=Math.max(pad.top,Math.round(r.bottom-rect.top)+36);// labels rise about 28px above their point
    }
    if(rect.height-pad.top-pad.bottom<(single?0:120))Object.assign(pad,panels);
    return pad;
  }
  fit() {
    if(!this.ready||!this.container.clientWidth||!this.container.clientHeight)return;
    const size=this.map.getSize();
    // The SDK observes layout asynchronously. Its resize event will retry the fit.
    if(size.width!==this.container.clientWidth||size.height!==this.container.clientHeight)return;
    this.viewSize=`${this.container.clientWidth}x${this.container.clientHeight}`;
    // When the bottom sheet would leave the map less than 120px, lower the sheet (.map-peek) and measure again.
    const shell=document.querySelector('#explore'),panel=document.querySelector('#result-section'),scroll=panel?.scrollTop;
    const points=this.latest.points||[];
    // Places over the limit (dim) stay on the map but do not set the view, unless nothing else would be framed.
    let frame=this.markers.filter((m,i)=>!points[i]?.dim);
    if(frame.length<2&&this.markers.length>frame.length)frame=this.markers;
    shell?.classList.remove('map-peek');
    const single=frame.length===1;
    let pad=this.padding(single);
    if(pad.sheet&&this.container.clientHeight-pad.top-pad.bottom<120){shell?.classList.add('map-peek');pad=this.padding(single);}
    if(panel&&scroll!=null)panel.scrollTop=scroll;
    if(!frame.length)return;
    const avoid=[pad.top,pad.bottom,pad.left,pad.right],maxZoom=frame.length===1?13:15;
    this.map.setFitView(frame,true,avoid,maxZoom);
    if(this.outside(frame,pad))this.map.setFitView(frame,true,avoid,maxZoom);
    this.declutterSoon();
    // The padding allows for half a label, but a long one ("清西陵 2小时54分") still hung 31px off a 390px screen
    // (Codex acceptance 2026-12-11). Each label hangs centred above its point (anchor bottom-center), so its box is known
    // from the projected point and its size without waiting for the SDK to redraw; widen the padding by what spills
    // over the edges or under the zoom buttons and the data-info button, and fit once more.
    const box=this.container.getBoundingClientRect(),w=this.container.clientWidth,inFrame=new Set(frame);
    // A side panel counts too: its padding allows half a label, and 清西陵's left end still sat 11px under the results
    // panel on landscape phones and portrait tablets (Codex recheck 2026-12-11). A bottom sheet never covers a label,
    // which hangs above a point already kept clear of it.
    const sides=['#result-section','#planner'].map(sel=>document.querySelector(sel)).filter(el=>['left','right'].includes(occlusion(el,box)?.side));
    const controls=[...['.map-toolbar','#about-data'].map(sel=>document.querySelector(sel)),...sides].map(el=>el?.getBoundingClientRect()).filter(o=>o&&o.width&&o.height)
      .map(o=>({left:o.left-box.left,right:o.right-box.left,top:o.top-box.top,bottom:o.bottom-box.top}));
    const spillOf=()=>{
      const spill={left:0,right:0,top:0};
      for(const pin of this.pins){
        if(!inFrame.has(pin.marker)||!pin.el.offsetWidth)continue;
        const px=this.map.lngLatToContainer(pin.marker.getPosition()),x=px.getX?px.getX():px.x,y=px.getY?px.getY():px.y;
        const r={left:x-pin.el.offsetWidth/2,right:x+pin.el.offsetWidth/2,top:y-pin.el.offsetHeight,bottom:y};
        spill.left=Math.max(spill.left,4-r.left);spill.right=Math.max(spill.right,r.right-(w-4));spill.top=Math.max(spill.top,4-r.top);
        for(const o of controls){
          if(r.left>=o.right||r.right<=o.left||r.top>=o.bottom||r.bottom<=o.top)continue;
          if((o.left+o.right)/2>w/2)spill.right=Math.max(spill.right,r.right-(o.left-4));
          else spill.left=Math.max(spill.left,o.right+4-r.left);
        }
      }
      return spill;
    };
    // The SDK leaves some slack between the outermost point and the padding (768×1024: 11px more padding moved the point
    // 6px), so the remaining spill is added again, up to three times.
    let more=[...avoid];
    for(let i=0;i<3;i++){
      const spill=spillOf();
      if(spill.left<=0.5&&spill.right<=0.5&&spill.top<=0.5)break;
      more=[more[0]+Math.max(0,spill.top),more[1],more[2]+Math.max(0,spill.left),more[3]+Math.max(0,spill.right)];
      // 40px still frames a few places (900×700 leaves 77px between the planner and the results panel).
      if(w-more[2]-more[3]<40||this.container.clientHeight-more[0]-more[1]<40)break;
      this.map.setFitView(frame,true,more,maxZoom);
      // Every point in view matters more than a whole label: on 568×320 the wider padding pushed 清西陵 under the panel.
      if(this.outside(frame,pad)){this.map.setFitView(frame,true,avoid,maxZoom);break;}
    }
    // Without WebGL (remote desktops, old devices) the SDK draws whole zoom levels only, but centres the view for the
    // level in between: 出发 landed under the bottom sheet at 7 of 9 phone sizes. Centre by hand; if that is not enough,
    // one level further out.
    if(this.outside(frame,pad)){
      this.centre(frame,pad);
      if(this.outside(frame,pad)){this.map.setZoom(Math.max(3,Math.ceil(this.map.getZoom())-1),true);this.centre(frame,pad);}
    }
  }
  centre(markers,pad) {
    const w=this.container.clientWidth,h=this.container.clientHeight;
    const at=markers.map(m=>{const px=this.map.lngLatToContainer(m.getPosition());return [px.getX?px.getX():px.x,px.getY?px.getY():px.y];});
    const middle=i=>(Math.min(...at.map(p=>p[i]))+Math.max(...at.map(p=>p[i])))/2;
    const dx=(pad.left+w-pad.right)/2-middle(0),dy=(pad.top+h-pad.bottom)/2-middle(1);
    this.map.setCenter(this.map.containerToLngLat([w/2-dx,h/2-dy]),true);
  }
  outside(markers,pad) {
    const w=this.container.clientWidth,h=this.container.clientHeight;
    return markers.some(m=>{const px=this.map.lngLatToContainer(m.getPosition()),x=px.getX?px.getX():px.x,y=px.getY?px.getY():px.y;return x<pad.left-2||x>w-pad.right+2||y<pad.top-2||y>h-pad.bottom+2;});
  }
  declutterSoon() {if(this.declutterFrame)return;this.declutterFrame=frame(()=>frame(()=>{this.declutterFrame=null;this.declutter();}));}
  // Labels are compared in order (selected, origin, places within the limit, places over it); a label covered by one
  // kept before it shrinks to a tier-coloured dot (.pin.collapsed) that sits below every label, so it never hides part
  // of a time (live 2026-12-10, 390 wide: a dot over "1小时41分" read "1/•41分").
  declutter() {
    if(!this.ready||!this.pins.length)return;
    // The zoom buttons, the data-info button and a side panel count as kept boxes: a label the framing could not move
    // clear of them (900×700 leaves too little map) becomes a dot instead of hiding under them (Gemini review 2026-12-11).
    const box=this.container.getBoundingClientRect();
    const kept=[...['.map-toolbar','#about-data'].map(sel=>document.querySelector(sel)),...['#result-section','#planner'].map(sel=>document.querySelector(sel)).filter(el=>['left','right'].includes(occlusion(el,box)?.side))]
      .map(el=>el?.getBoundingClientRect()).filter(r=>r&&r.width&&r.height);
    for(const pin of [...this.pins].sort((a,b)=>a.rank-b.rank||a.index-b.index)){
      pin.el.classList.remove('collapsed');pin.el.style.transform='';
      const r=pin.el.getBoundingClientRect();if(!r.width)continue;
      const covered=pin.rank>1&&kept.some(k=>r.left<k.right-1&&r.right>k.left+1&&r.top<k.bottom-1&&r.bottom>k.top+1);
      // The SDK offsets the marker by the label's size (bottom-center), so a 14px dot would sit at the label's left
      // corner, up to 60px from its place (清西陵, Codex acceptance 2026-12-11): move it back onto the point.
      if(covered){pin.el.classList.add('collapsed');pin.el.style.transform=`translate(${r.width/2-7}px,${r.height-7}px)`;pin.marker.setzIndex(105);}
      else{kept.push(r);pin.marker.setzIndex(pin.z);}
    }
  }
  resize() {
    if(!this.ready||!this.container.clientWidth||!this.container.clientHeight)return;
    const size=`${this.container.clientWidth}x${this.container.clientHeight}`;
    // Reframe only when the layout changes; ordinary pan/zoom keeps the user's view.
    if(size!==this.viewSize){this.viewSize=size;requestAnimationFrame(()=>this.fit());}
  }
  zoomBy(delta,immediately=false) {if(this.ready)this.map.setZoom(Math.max(3,Math.min(20,this.map.getZoom()+delta)),immediately);}
  setPick(which) {this.pickMode=which;if(this.map)this.map.setDefaultCursor(which?'crosshair':'grab');}
  clearLines(){this.latest.legs=[];if(this.ready){this.map.remove(this.lines);this.lines=[];}}
}
