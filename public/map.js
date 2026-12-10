let sdkLoading,loadedKey;
const TIER={0:'#9aa5b1',1:'#16855f',2:'#0f7c99',3:'#2859e8',4:'#8a6a2c'};
const reducedMotion=()=>matchMedia('(prefers-reduced-motion: reduce)').matches;
// A gentle quadratic arc between two "lng,lat" points, sampled for a Polyline.
export function arc(from,to,bend=.18,steps=40){
  const [x1,y1]=from.split(',').map(Number),[x2,y2]=to.split(',').map(Number);
  const mx=(x1+x2)/2,my=(y1+y2)/2,dx=x2-x1,dy=y2-y1,cx=mx-dy*bend,cy=my+dx*bend,out=[];
  for(let i=0;i<=steps;i++){const t=i/steps,u=1-t;out.push([u*u*x1+2*u*t*cx+t*t*x2,u*u*y1+2*u*t*cy+t*t*y2]);}
  return out;
}
function loadSdk(config) {
  if(window.AMap){if(loadedKey!==config.key)return Promise.reject(new Error('JS Key 已变更，请刷新页面后重新加载地图。'));return Promise.resolve(window.AMap);}
  if(sdkLoading)return sdkLoading;
  loadedKey=config.key;
  window._AMapSecurityConfig={serviceHost:location.origin+config.serviceHost};
  sdkLoading=new Promise((resolve,reject)=>{
    const script=document.createElement('script');
    const timer=setTimeout(()=>{script.remove();reject(new Error('交互地图加载超时，请检查网络后重试。'));},20000);
    script.src='https://webapi.amap.com/maps?'+new URLSearchParams({v:config.version,key:config.key});
    script.async=true;
    script.onload=()=>{clearTimeout(timer);if(window.AMap)resolve(window.AMap);else reject(new Error('地图组件未能初始化。'));};
    script.onerror=()=>{clearTimeout(timer);script.remove();reject(new Error('无法加载高德交互地图，请检查网络。'));};
    document.head.append(script);
  }).catch(error=>{sdkLoading=null;throw error;});
  return sdkLoading;
}

export class InteractiveMap {
  constructor({container,empty,onPick,onSelect,onReady,onError}) {
    Object.assign(this,{container,empty,onPick,onSelect,onReady,onError});
    this.map=null;this.ready=false;this.pending=null;this.markers=[];this.lines=[];this.pickMode=null;this.latest={points:[],legs:[],selected:null};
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
    this.empty.hidden=false;this.empty.querySelector('h3').textContent='正在加载交互地图';
    this.empty.querySelector('.empty-description').textContent='加载完成后，即可自由拖动与缩放。';
    this.pending=(async()=>{
      const response=await fetch('/api/map/config');const config=await response.json();
      if(!response.ok)throw new Error(config.error?.message||'交互地图尚未配置。');
      const AMap=await loadSdk(config);
      if(this.map)this.map.destroy();
      this.map=new AMap.Map(this.container,{viewMode:'2D',zoom:innerWidth<=760?4.2:4.6,center:innerWidth<=760?[113,26]:[112,33],resizeEnable:true,dragEnable:true,zoomEnable:true,scrollWheel:false,doubleClickZoom:true,touchZoom:true,keyboardEnable:true,animateEnable:!matchMedia('(prefers-reduced-motion: reduce)').matches});
      await new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>reject(new Error('地图底图加载超时，请检查 Key 类型、白名单和网络。')),20000);
        this.map.on('complete',()=>{clearTimeout(timer);resolve();});
      });
      this.ready=true;this.empty.hidden=true;
      const readView=()=>{const c=this.map.getCenter();this.container.dataset.center=`${c.lng.toFixed(6)},${c.lat.toFixed(6)}`;this.container.dataset.zoom=String(this.map.getZoom());};
      this.map.on('moveend',readView);this.map.on('zoomend',readView);readView();
      this.map.on('resize',()=>this.fit());
      this.map.on('click',event=>{if(this.pickMode)this.onPick(this.pickMode,`${event.lnglat.lng.toFixed(6)},${event.lnglat.lat.toFixed(6)}`);});
      this.render(this.latest.points,this.latest.legs,this.latest.selected,true,this.latest.opts||{});
      this.onReady?.();return true;
    })().catch(error=>{
      this.ready=false;if(this.map){this.map.destroy();this.map=null;}
      this.empty.hidden=false;this.empty.querySelector('h3').textContent='交互地图暂未就绪';this.empty.querySelector('.empty-description').textContent=error.message;
      this.onError?.(error.message);return false;
    }).finally(()=>{this.pending=null;});
    return this.pending;
  }
  render(points,legs,selected=null,fit=false,{spokes=[],ends=null}={}) {
    this.latest={points,legs,selected,opts:{spokes,ends}};
    if(!this.ready)return;
    const AMap=window.AMap;
    cancelAnimationFrame(this.animation);
    this.map.remove([...this.markers,...this.lines]);this.markers=[];this.lines=[];
    for(const p of points){
      const button=document.createElement('button');button.type='button';button.className=`pin${p.origin?' origin':''}${p.tier?' tier-'+p.tier:''}${p.pending?' pending':''}${p.dim?' dim':''}${p.comparisonIndex===selected&&!p.origin?' selected':''}`;button.title=p.mapLabel||p.name;button.textContent=p.origin?'出发 · '+p.name:p.mapLabel||p.name;
      button.addEventListener('click',e=>{e.stopPropagation();if(this.pickMode){this.onPick(this.pickMode,p.location);return;}if(!p.origin&&Number.isInteger(p.comparisonIndex))this.onSelect(p.comparisonIndex);});
      const marker=new AMap.Marker({position:p.location.split(',').map(Number),content:button,anchor:'bottom-center',bubble:false,zIndex:p.origin?120:p.dim?110:130});
      this.markers.push(marker);
    }
    // Spokes: one arc from the origin to each destination, coloured by one-way time tier.
    const grow=[];
    for(const sp of spokes){
      const full=arc(sp.from,sp.to),animate=sp.animate&&!reducedMotion();
      const line=new AMap.Polyline({path:animate?full.slice(0,2):full,strokeColor:TIER[sp.tier]||TIER[0],strokeWeight:sp.index===selected?6:3.5,strokeOpacity:selected==null||sp.index===selected?.9:.25,strokeStyle:sp.reference||sp.drive?'dashed':'solid',strokeDasharray:sp.drive?[2,7]:[10,7],lineJoin:'round',lineCap:'round',showDir:!sp.reference&&!sp.drive,bubble:true,zIndex:40});
      if(Number.isInteger(sp.index))line.on('click',()=>this.onSelect(sp.index));
      this.lines.push(line);if(animate)grow.push({line,full});
    }
    // Selected route: real metro/bus/walk geometry; dashed connectors where AMap gives no shape (rail between stations).
    let last=ends?.from?ends.from.split(',').map(Number):null;
    const connect=to=>{if(last&&to&&Math.hypot(last[0]-to[0],last[1]-to[1])>0.003)this.lines.push(new AMap.Polyline({path:arc(last.join(','),to.join(','),.08),strokeColor:TIER[ends?.tier]||'#2859e8',strokeWeight:4,strokeStyle:'dashed',strokeDasharray:[12,8],strokeOpacity:.9,bubble:false,zIndex:45}));};
    for(const leg of legs){if(!leg.path?.length)continue;const path=leg.path.map(p=>p.split(',').map(Number));connect(path[0]);this.lines.push(new AMap.Polyline({path,strokeColor:leg.mode==='步行'?'#7b8794':'#2859e8',strokeWeight:leg.mode==='步行'?3:5,strokeOpacity:.95,strokeStyle:leg.mode==='步行'?'dashed':'solid',lineJoin:'round',lineCap:'round',bubble:false,zIndex:50}));last=path[path.length-1];}
    if(ends?.to)connect(ends.to.split(',').map(Number));
    this.map.add([...this.lines,...this.markers]);
    if(grow.length){const start=performance.now();const step=now=>{const k=Math.min(1,(now-start)/700);for(const g of grow)g.line.setPath(g.full.slice(0,Math.max(2,Math.ceil(g.full.length*k))));if(k<1)this.animation=requestAnimationFrame(step);};this.animation=requestAnimationFrame(step);}
    if(fit)this.fit();
  }
  fit() {
    if(!this.ready||!this.container.clientWidth||!this.container.clientHeight)return;
    const size=this.map.getSize();
    // The SDK observes layout asynchronously. Its resize event will retry the fit.
    if(size.width!==this.container.clientWidth||size.height!==this.container.clientHeight)return;
    this.viewSize=`${this.container.clientWidth}x${this.container.clientHeight}`;
    const panel=document.querySelector('#result-section'),rect=this.container.getBoundingClientRect();
    let top=150,right=65,bottom=110,left=65;
    if(!panel.hidden){const p=panel.getBoundingClientRect();if(innerWidth>760)right=Math.max(65,rect.right-p.left+100);else if(document.querySelector('#explore').classList.contains('map-mode'))bottom=Math.max(110,rect.bottom-p.top+45);}
    const sheet=document.querySelector('#planner');if(innerWidth<=760&&sheet&&sheet.offsetParent){bottom=Math.max(110,rect.bottom-sheet.getBoundingClientRect().top+40);}
    right=Math.min(right,rect.width-120);bottom=Math.min(bottom,rect.height-120);
    if(this.markers.length)this.map.setFitView(this.markers,true,[top,bottom,left,right],this.markers.length===1?13:15);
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
