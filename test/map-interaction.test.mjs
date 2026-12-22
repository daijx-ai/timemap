import test from 'node:test';
import assert from 'node:assert/strict';
import {InteractiveMap,occlusion} from '../public/map.js';

test('wheel input uses SDK zoom once per frame, respects units and loading state',t=>{
  const frames=[],listeners={};let zoom=8,calls=0,prevented=0;
  const previous=globalThis.requestAnimationFrame;
  globalThis.requestAnimationFrame=fn=>(frames.push(fn),frames.length);
  t.after(()=>{if(previous)globalThis.requestAnimationFrame=previous;else delete globalThis.requestAnimationFrame;});
  const view=new InteractiveMap({container:{clientHeight:800,addEventListener:(type,fn,opts)=>{listeners[type]=fn;assert.equal(opts.passive,false);}}});
  view.map={getZoom:()=>zoom,setZoom:(z,immediately)=>{zoom=z;calls++;assert.equal(immediately,true);}};
  const wheel=(deltaY,deltaMode=0)=>listeners.wheel({deltaY,deltaMode,preventDefault:()=>prevented++});
  const flush=()=>{for(const fn of frames.splice(0))fn();};
  wheel(-120);assert.equal(prevented,0);
  view.ready=true;wheel(-60);wheel(-60);assert.equal(frames.length,1);flush();assert.equal(zoom,8.5);assert.equal(calls,1);
  wheel(3,1);flush();assert.equal(zoom,8.3);
  wheel(1,2);flush();assert.ok(Math.abs(zoom-7.8)<1e-9);
  zoom=19.9;wheel(-120);flush();assert.equal(zoom,20);
  zoom=3.1;wheel(120);flush();assert.equal(zoom,3);
  wheel(-120);view.ready=false;flush();assert.equal(zoom,3);
});

// A fake page: element rects by selector, the compact media query, and an AMap stub that records setFitView.
function page(t,{compact,map,els={},project=()=>({x:100,y:100})}){
  const saved={document:globalThis.document,getComputedStyle:globalThis.getComputedStyle,matchMedia:globalThis.matchMedia,requestAnimationFrame:globalThis.requestAnimationFrame};
  const classes=new Set();
  const explore={classList:{add:c=>classes.add(c),remove:c=>classes.delete(c),contains:c=>classes.has(c)}};
  const el=spec=>spec&&{hidden:false,textContent:spec.text??'',scrollTop:0,getBoundingClientRect:()=>{const r=typeof spec.rect==='function'?spec.rect(classes):spec.rect;return {...r,right:r.left+r.width,bottom:r.top+r.height};}};
  const nodes=Object.fromEntries(Object.entries(els).map(([k,v])=>[k,el(v)]));
  globalThis.document={querySelector:s=>s==='#explore'?explore:nodes[s]??null};
  globalThis.getComputedStyle=()=>({display:'block',visibility:'visible'});
  globalThis.matchMedia=()=>({matches:compact});
  globalThis.requestAnimationFrame=()=>0;
  t.after(()=>{for(const [k,v] of Object.entries(saved)){if(v)globalThis[k]=v;else delete globalThis[k];}});
  const rect={...map,right:map.left+map.width,bottom:map.top+map.height};
  const view=new InteractiveMap({container:{clientWidth:map.width,clientHeight:map.height,addEventListener:()=>{},getBoundingClientRect:()=>rect}});
  const fits=[];
  view.ready=true;
  view.map={getSize:()=>({width:map.width,height:map.height}),setFitView:(markers,immediately,padding,maxZoom)=>{assert.equal(immediately,true);fits.push({markers,padding,maxZoom});},lngLatToContainer:project,
    getZoom:()=>7,setZoom:()=>{},setCenter:()=>{},containerToLngLat:p=>p};
  return {view,fits,classes};
}
const marker=name=>({name,getPosition:()=>name,setzIndex:()=>{}});

test('phone bottom sheet: top 56, sheet top + 8 below, waits for the SDK size, no clamp',t=>{
  const {view,fits}=page(t,{compact:true,map:{left:0,top:64,width:390,height:780},els:{'#result-section':{rect:{left:0,top:334,width:390,height:510}}}});
  view.markers=[marker('o'),marker('a')];view.latest={points:[{origin:true},{}]};
  let native=300;view.map.getSize=()=>({width:390,height:native});
  view.fit();assert.equal(fits.length,0);
  native=780;view.fit();
  assert.deepEqual(fits[0].padding,[56,518,24,56]);assert.equal(fits[0].maxZoom,15);
});

test('a sheet that leaves under 120px of map lowers itself (.map-peek) and is measured again',t=>{
  const {view,fits,classes}=page(t,{compact:true,map:{left:0,top:64,width:320,height:504},els:{'#result-section':{rect:c=>c.has('map-peek')?{left:0,top:341,width:320,height:227}:{left:0,top:227,width:320,height:341}}}});
  view.markers=[marker('o'),marker('a')];view.latest={points:[{origin:true},{}]};
  view.fit();
  assert.ok(classes.has('map-peek'));assert.deepEqual(fits[0].padding,[56,235,24,56]);
});

test('side panel: left padding covers the panel plus half a label; places over the limit do not frame the view',t=>{
  const {view,fits}=page(t,{compact:true,map:{left:0,top:48,width:844,height:342},els:{'#result-section':{rect:{left:0,top:48,width:354,height:342}}}});
  view.markers=[marker('o'),marker('near'),marker('far')];view.latest={points:[{origin:true},{},{dim:true}]};
  view.fit();
  assert.deepEqual(fits[0].padding,[56,24,354+8+36,56]);
  assert.deepEqual(fits[0].markers.map(m=>m.name),['o','near']);
});

test('desktop: top clears the top bar, right covers the floating panel without clamping, legend strip kept clear',t=>{
  const {view,fits}=page(t,{compact:false,map:{left:352,top:72,width:578,height:628},els:{
    '#result-section':{rect:{left:452,top:88,width:450,height:588}},
    '.map-topbar':{rect:{left:372,top:96,width:540,height:38}},
    '.map-legend':{text:'出发地',rect:{left:372,top:540,width:180,height:99}},
  }});
  view.markers=[marker('o'),marker('a')];view.latest={points:[{origin:true},{}]};
  view.fit();
  // right: 930-452+8+56 = 542; the old code clamped it to width-120 = 458, which put markers under the panel.
  assert.deepEqual(fits[0].padding,[70,700-540+8,80,930-452+8+56]);
});

test('fit checks the result and fits again when a framed point is still outside the padding',t=>{
  let call=0;
  const {view,fits}=page(t,{compact:true,map:{left:0,top:64,width:390,height:780},els:{},project:()=>call++===0?{x:5,y:5}:{x:200,y:300}});
  view.markers=[marker('o'),marker('a')];view.latest={points:[{origin:true},{}]};
  view.fit();
  assert.equal(fits.length,2);
});

// Cloud check 2026-12-22 (no WebGL): the SDK rounds the zoom level but keeps the centre meant for the exact one.
test('whole-level zoom: a framed point left under the sheet is brought back into view, one level out if needed',t=>{
  for(const spread of [60,200]){
    const at={o:[0,0],a:[spread,spread/3]};let zoom=0,centre=[0,0];
    const {view}=page(t,{compact:true,map:{left:0,top:64,width:390,height:780},els:{'#result-section':{rect:{left:0,top:334,width:390,height:510}}},
      project:n=>({x:195+(at[n][0]-centre[0])*2**zoom,y:390+(at[n][1]-centre[1])*2**zoom})});
    view.map.setFitView=()=>{zoom=1;centre=[spread/2,spread/6-100];};
    view.map.getZoom=()=>zoom+7;view.map.setZoom=z=>{zoom=z-7;};view.map.setCenter=c=>{centre=c;};
    view.map.containerToLngLat=([x,y])=>[centre[0]+(x-195)/2**zoom,centre[1]+(y-390)/2**zoom];
    view.markers=[marker('o'),marker('a')];view.latest={points:[{origin:true},{}]};
    view.fit();
    for(const n of ['o','a']){const p=view.map.lngLatToContainer(n);assert.ok(p.x>=22&&p.x<=336&&p.y>=54&&p.y<=264,`${spread} ${n} ${p.x},${p.y}`);}
    assert.equal(zoom,spread===60?1:0);
  }
});

test('when every place is over the limit the view still frames them instead of one dot',t=>{
  const {view,fits}=page(t,{compact:true,map:{left:0,top:64,width:390,height:780},els:{}});
  view.markers=[marker('o'),marker('a'),marker('b')];view.latest={points:[{origin:true},{dim:true},{dim:true}]};
  view.fit();
  assert.equal(fits[0].markers.length,3);
});

test('occlusion picks the side by the panel position',t=>{
  const saved=globalThis.getComputedStyle;globalThis.getComputedStyle=()=>({display:'block',visibility:'visible'});
  t.after(()=>{if(saved)globalThis.getComputedStyle=saved;else delete globalThis.getComputedStyle;});
  const map={left:0,top:0,width:800,height:600,right:800,bottom:600};
  const box=(left,top,width,height)=>({hidden:false,getBoundingClientRect:()=>({left,top,width,height,right:left+width,bottom:top+height})});
  assert.deepEqual(occlusion(box(0,400,800,200),map),{side:'bottom',amount:200});
  assert.deepEqual(occlusion(box(0,0,300,600),map),{side:'left',amount:300});
  assert.deepEqual(occlusion(box(500,20,280,560),map),{side:'right',amount:300});
  assert.equal(occlusion({hidden:true},map),null);
  assert.equal(occlusion(box(900,0,100,100),map),null);
});
