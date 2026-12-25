let sdkLoading,loadedKey;
const INK='#111111',RED='#cd2e15';
const reducedMotion=()=>matchMedia('(prefers-reduced-motion: reduce)').matches;
const frame=fn=>typeof requestAnimationFrame==='function'?requestAnimationFrame(fn):setTimeout(fn,16);
const toPoint=p=>typeof p==='string'?p.split(',').map(Number):p;
// The part of a straight line from a to b that is drawn at moment k (0–1).
export const partway=(a,b,k)=>[a,[a[0]+(b[0]-a[0])*k,a[1]+(b[1]-a[1])*k]];
// Where a label can stand around its square, best first: x and y of its top left corner relative to the square's centre.
export function labelSpots(w,h,below=false,gap=10){
  const up=[-w/2,-gap-h],down=[-w/2,gap],right=[gap,-h/2],left=[-gap-w,-h/2];
  return [...(below?[down,up]:[up,down]),right,left,[gap/2,-gap-h+4],[-gap/2-w,-gap-h+4],[gap/2,gap-4],[-gap/2-w,gap-4]];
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
  small() {return this.container.clientWidth<620||this.container.clientHeight<380;}
  async init() {
    if(this.ready)return true;
    if(this.pending)return this.pending;
    this.empty.hidden=false;this.empty.classList.remove('stopped');this.empty.querySelector('h3').textContent='正在加载地图';
    this.empty.querySelector('.empty-description').textContent='';
    this.pending=(async()=>{
      const response=await fetch('/api/map/config');const config=await response.json();
      if(!response.ok)throw new Error(config.error?.message||'地图服务还没配置好，请稍后再试。');
      const AMap=await loadSdk(config);
      if(this.map)this.map.destroy();
      this.map=new AMap.Map(this.container,{viewMode:'2D',mapStyle:'amap://styles/whitesmoke',zoom:this.small()?3.6:4.6,center:[108,34.5],resizeEnable:true,dragEnable:true,zoomEnable:true,scrollWheel:false,doubleClickZoom:true,touchZoom:true,keyboardEnable:true,animateEnable:!reducedMotion()});
      await new Promise((resolve,reject)=>{
        // A tab opened in the background draws nothing until it is looked at: the wait starts over then.
        let timer;const wait=()=>{timer=setTimeout(()=>{if(document.hidden)document.addEventListener('visibilitychange',wait,{once:true});else reject(new Error('地图加载超时，请点重试或刷新页面。'));},20000);};wait();
        this.map.on('complete',()=>{clearTimeout(timer);resolve();});
      });
      // The lines have their own canvas: the base map is drawn in grey (style.css), and a line drawn by the SDK would be too.
      this.canvas=document.createElement('canvas');this.canvas.className='map-lines';
      this.layer=new AMap.CustomLayer(this.canvas,{zooms:[2,20],zIndex:60,alwaysRender:true});this.layer.render=()=>this.drawLines();this.map.add(this.layer);
      this.ready=true;this.empty.hidden=true;
      const readView=()=>{const c=this.map.getCenter();this.container.dataset.center=`${c.lng.toFixed(6)},${c.lat.toFixed(6)}`;this.container.dataset.zoom=String(this.map.getZoom());this.declutterSoon();};
      this.map.on('moveend',readView);this.map.on('zoomend',readView);readView();
      // WebKit can still report the previous height in this callback when the results replace the form.
      this.map.on('resize',()=>frame(()=>this.fit()));
      this.map.on('click',event=>{if(this.pickMode)this.onPick(this.pickMode,`${event.lnglat.lng.toFixed(6)},${event.lnglat.lat.toFixed(6)}`);});
      this.setPick(this.pickMode);
      this.render(this.latest.points,this.latest.legs,this.latest.selected,true,this.latest.opts||{});
      this.onReady?.();return true;
    })().catch(error=>{
      this.ready=false;if(this.map){this.map.destroy();this.map=null;}
      this.empty.hidden=false;this.empty.classList.add('stopped');this.empty.querySelector('h3').textContent='地图暂时没有加载出来';this.empty.querySelector('.empty-description').textContent=error.message;
      this.onError?.(error.message);return false;
    }).finally(()=>{this.pending=null;});
    return this.pending;
  }
  // A place is a small square with its name and time beside it; declutter() decides on which side, or leaves the square.
  pinNode(p,selected) {
    const button=document.createElement('button');button.type='button';
    const isSelected=!p.origin&&selected!=null&&p.comparisonIndex===selected,name=p.label??p.name??'';
    button.className=`pin${p.origin?' origin':''}${p.pending?' pending':''}${p.dim?' dim':''}${isSelected?' selected':''}`;
    if(!p.origin&&Number.isInteger(p.comparisonIndex))button.dataset.i=p.comparisonIndex;
    const span=(cls,text)=>{const s=document.createElement('span');s.className=cls;s.textContent=text;return s;},label=span('pin-label','');
    label.append(span('pin-name',name),...(p.time?[span('pin-time',p.time)]:[]));button.append(label);
    button.title=p.origin?'出发地：'+name:[name,p.time].filter(Boolean).join(' ');button.setAttribute('aria-label',button.title);
    return {button,label,isSelected};
  }
  // spokes: places to join to the origin; legs and ends: the opened place's real route; view: 'all' or 'route'.
  render(points,legs,selected=null,fit=false,{spokes=[],ends=null,frame:view='all'}={}) {
    this.latest={points,legs,selected,opts:{spokes,ends,frame:view}};
    if(!this.ready)return;
    const AMap=window.AMap;
    cancelAnimationFrame(this.animation);
    this.map.remove(this.markers);this.markers=[];this.pins=[];this.lines=[];
    points.forEach((p,index)=>{
      const {button,label,isSelected}=this.pinNode(p,selected);
      button.addEventListener('click',e=>{e.stopPropagation();if(this.pickMode){this.onPick(this.pickMode,p.location);return;}if(!p.origin&&Number.isInteger(p.comparisonIndex))this.onSelect(p.comparisonIndex);});
      const marker=new AMap.Marker({position:toPoint(p.location),content:button,anchor:'center',bubble:false,zIndex:isSelected?135:p.origin?120:p.dim?110:130});
      this.markers.push(marker);this.pins.push({el:button,label,marker,index,origin:!!p.origin,rank:isSelected?0:p.origin?1:p.dim?3:2});
    });
    const now=performance.now();
    for(const sp of spokes)this.lines.push({path:[toPoint(sp.from),toPoint(sp.to)],color:INK,width:1,alpha:selected!=null||sp.dim?.2:.45,grow:sp.animate&&!reducedMotion()?now:null});
    // The opened route: AMap's own geometry in red, walks dashed; a dashed straight line where AMap gives no shape.
    const solid={color:RED,width:2.5,casing:true},dashed={color:RED,width:1.75,dash:[7,5]};
    let last=ends?.from?toPoint(ends.from):null;const route=[];
    const connect=to=>{if(last&&to&&Math.hypot(last[0]-to[0],last[1]-to[1])>0.003)route.push({path:[last,to],...dashed});};
    for(const leg of legs){
      if(!leg.path?.length)continue;
      const path=leg.path.map(toPoint);connect(path[0]);
      route.push({path,...(leg.mode==='步行'?dashed:solid)});
      last=path[path.length-1];
    }
    if(ends?.to)connect(toPoint(ends.to));
    this.route=route.flatMap(l=>l.path);this.lines.push(...route);
    this.map.add(this.markers);
    const until=now+650,step=()=>{this.drawLines();if(performance.now()<until&&this.lines.some(l=>l.grow!=null))this.animation=requestAnimationFrame(step);};step();
    if(fit)this.fit();else this.declutterSoon();
  }
  // Called for every frame the map draws, so the lines move with it.
  drawLines() {
    const {width,height}=this.map.getSize(),scale=window.devicePixelRatio||1,c=this.canvas,g=c.getContext('2d');
    if(c.width!==Math.round(width*scale)||c.height!==Math.round(height*scale)){c.width=Math.round(width*scale);c.height=Math.round(height*scale);c.style.width=width+'px';c.style.height=height+'px';}
    g.setTransform(scale,0,0,scale,0,0);g.clearRect(0,0,width,height);g.lineJoin=g.lineCap='round';
    for(const l of this.lines){
      const at=l.path.map(p=>{const px=this.map.lngLatToContainer(p);return [px.getX?px.getX():px.x,px.getY?px.getY():px.y];});
      const points=l.grow==null?at:partway(at[0],at[1],Math.min(1,(performance.now()-l.grow)/600));
      g.beginPath();points.forEach(([x,y],i)=>i?g.lineTo(x,y):g.moveTo(x,y));
      if(l.casing){g.setLineDash([]);g.globalAlpha=1;g.strokeStyle='#fff';g.lineWidth=l.width+3;g.stroke();}
      g.setLineDash(l.dash||[]);g.globalAlpha=l.alpha??1;g.strokeStyle=l.color;g.lineWidth=l.width;g.stroke();
    }
  }
  // Room kept free around the framed places, for their labels and the buttons on the right.
  padding() {
    const pad=this.small()?{top:44,bottom:34,left:40,right:58}:{top:72,bottom:64,left:84,right:92},tool=document.querySelector('.map-toolbar')?.getBoundingClientRect();
    // No place under the buttons: beside the list on a phone held sideways they are wider than the usual margin.
    if(tool?.width)pad.right=Math.max(pad.right,Math.round(this.container.getBoundingClientRect().right-tool.left)+12);
    return pad;
  }
  fit() {
    if(!this.ready||!this.container.clientWidth||!this.container.clientHeight)return;
    const size=this.map.getSize();
    // The SDK observes layout asynchronously. Its resize event will retry the fit.
    if(size.width!==this.container.clientWidth||size.height!==this.container.clientHeight)return;
    this.viewSize=`${this.container.clientWidth}x${this.container.clientHeight}`;
    const points=this.latest.points||[],only=this.latest.opts?.frame==='route'&&this.latest.selected!=null;
    // An opened place is framed with the origin and its route. Otherwise places over the limit (dim) stay on the map but
    // do not set the view, unless nothing else would be framed.
    let shown=this.markers.filter((m,i)=>only?points[i]?.origin||points[i]?.comparisonIndex===this.latest.selected:!points[i]?.dim);
    if(shown.length<2&&this.markers.length>shown.length)shown=this.markers;
    if(!shown.length)return;
    const pad=this.padding(),avoid=[pad.top,pad.bottom,pad.left,pad.right],maxZoom=shown.length===1?12:15,all=only&&this.route?.length>1?[...shown,new window.AMap.Polyline({path:this.route})]:shown;
    this.map.setFitView(all,true,avoid,maxZoom);
    if(this.outside(shown,pad))this.map.setFitView(all,true,avoid,maxZoom);
    // Without WebGL (remote desktops, old devices) the SDK draws whole zoom levels only, but centres the view for the
    // level in between. Centre by hand; if that is not enough, one level further out.
    if(this.outside(shown,pad)){
      this.centre(shown,pad);
      if(this.outside(shown,pad)){this.map.setZoom(Math.max(3,Math.ceil(this.map.getZoom())-1),true);this.centre(shown,pad);}
    }
    this.declutterSoon();
  }
  at(marker) {const px=this.map.lngLatToContainer(marker.getPosition());return [px.getX?px.getX():px.x,px.getY?px.getY():px.y];}
  centre(markers,pad) {
    const w=this.container.clientWidth,h=this.container.clientHeight,at=markers.map(m=>this.at(m));
    const middle=i=>(Math.min(...at.map(p=>p[i]))+Math.max(...at.map(p=>p[i])))/2;
    const dx=(pad.left+w-pad.right)/2-middle(0),dy=(pad.top+h-pad.bottom)/2-middle(1);
    this.map.setCenter(this.map.containerToLngLat([w/2-dx,h/2-dy]),true);
  }
  outside(markers,pad) {
    const w=this.container.clientWidth,h=this.container.clientHeight;
    return markers.some(m=>{const [x,y]=this.at(m);return x<pad.left-2||x>w-pad.right+2||y<pad.top-2||y>h-pad.bottom+2;});
  }
  // Points along the opened route, about 8px apart, in the part of the map on screen.
  trace() {
    const at=(this.route||[]).map(p=>this.at({getPosition:()=>p})),w=this.container.clientWidth,h=this.container.clientHeight,out=[];
    for(let i=1;i<at.length&&out.length<4000;i++){
      const [a,b]=[at[i-1],at[i]],n=Math.min(400,Math.max(1,Math.ceil(Math.hypot(b[0]-a[0],b[1]-a[1])/8)));
      for(let k=0;k<=n;k++){const x=a[0]+(b[0]-a[0])*k/n,y=a[1]+(b[1]-a[1])*k/n;if(x>=0&&y>=0&&x<=w&&y<=h)out.push([x,y]);}
    }
    return out;
  }
  declutterSoon() {if(this.declutterFrame)return;this.declutterFrame=frame(()=>frame(()=>{this.declutterFrame=null;this.declutter();}));}
  // Labels are placed in order (opened place, origin, places within the limit, places over it), each on the first side
  // clear of squares, other labels, buttons and the map credits. One that fits nowhere leaves its square, which still shows
  // the name when pointed at.
  declutter() {
    if(!this.ready||!this.pins.length)return;
    const w=this.container.clientWidth,h=this.container.clientHeight,box=this.container.getBoundingClientRect();
    const taken=['.map-toolbar','#pick-banner','.amap-logo','.amap-copyright'].map(s=>document.querySelector(s)?.getBoundingClientRect()).filter(r=>r?.width).map(r=>[r.left-box.left,r.top-box.top,r.right-box.left,r.bottom-box.top]);
    const pins=this.pins.map(pin=>({...pin,at:this.at(pin.marker)}));
    const squares=pins.map(p=>[p.at[0]-6,p.at[1]-6,p.at[0]+6,p.at[1]+6]);
    const route=this.trace();
    const hits=(a,b)=>a[0]<b[2]&&a[2]>b[0]&&a[1]<b[3]&&a[3]>b[1];
    for(const pin of pins.sort((a,b)=>a.rank-b.rank||a.index-b.index)){
      const {el,label,at:[x,y]}=pin;el.classList.remove('quiet');
      const lw=label.offsetWidth,lh=label.offsetHeight;if(!lw)continue;
      const spots=labelSpots(lw,lh,pin.origin).filter(([dx,dy])=>{
        const r=[x+dx,y+dy,x+dx+lw,y+dy+lh];return r[0]>=4&&r[1]>=4&&r[2]<=w-4&&r[3]<=h-4&&!taken.some(t=>hits(r,t));
      });
      let open=spots.filter(([dx,dy])=>!squares.some((q,i)=>i!==pin.index&&hits([x+dx,y+dy,x+dx+lw,y+dy+lh],q)));
      // The opened place always keeps its name, over another square if need be.
      if(!open.length&&!pin.rank)open=spots;
      // Off the opened route when there is a choice.
      const free=open.find(([dx,dy])=>!route.some(([a,b])=>a>x+dx-2&&a<x+dx+lw+2&&b>y+dy&&b<y+dy+lh))||open[0];
      const [dx,dy]=free||[-lw/2,-10-lh];
      // Offsets count from the square's corner: the button is 12px wide and centred on the place.
      label.style.left=`${Math.round(dx+6)}px`;label.style.top=`${Math.round(dy+6)}px`;
      if(free)taken.push([x+dx-6,y+dy-1,x+dx+lw+6,y+dy+lh+1]);else if(pin.rank)el.classList.add('quiet');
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
}
