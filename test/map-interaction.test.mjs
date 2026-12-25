import test from 'node:test';
import assert from 'node:assert/strict';
import {InteractiveMap,labelSpots,partway} from '../public/map.js';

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

// A map of a given size with an AMap stub that records setFitView; `at` gives each place's position in pixels.
function page(t,{width,height,at={},buttons}){
  const saved={document:globalThis.document,window:globalThis.window,requestAnimationFrame:globalThis.requestAnimationFrame,matchMedia:globalThis.matchMedia};
  const [left,top,right,bottom]=buttons||[];
  globalThis.document={querySelector:s=>s==='.map-toolbar'&&buttons?{getBoundingClientRect:()=>({left,top,right,bottom,width:right-left})}:null};
  globalThis.window={AMap:{Polyline:class{constructor(o){this.path=o.path;}}}};
  globalThis.requestAnimationFrame=()=>0;
  t.after(()=>{for(const [k,v] of Object.entries(saved)){if(v)globalThis[k]=v;else delete globalThis[k];}});
  const view=new InteractiveMap({container:{clientWidth:width,clientHeight:height,addEventListener:()=>{},getBoundingClientRect:()=>({left:0,top:0})}}),fits=[];
  view.ready=true;
  view.map={getSize:()=>({width,height}),setFitView:(items,immediately,padding,maxZoom)=>{assert.equal(immediately,true);fits.push({items,padding,maxZoom});},
    lngLatToContainer:p=>{const [x,y]=at[p]||(Array.isArray(p)?p:[width/2,height/2]);return {x,y};},getZoom:()=>7,setZoom:()=>{},setCenter:()=>{},containerToLngLat:p=>p};
  return {view,fits};
}
const marker=name=>({name,getPosition:()=>name});

test('WebKit direct results: a resize emitted with the old SDK height still frames both pins',async t=>{
  const {view,fits}=page(t,{width:390,height:197}),events={},frames=[],map=view.map;
  let height=230;
  // On the phone the map is 230px off screen, then shrinks to 197px above the first result.
  Object.assign(map,{on(type,fn){events[type]=fn;if(type==='complete')fn();},getSize:()=>({width:390,height}),
    getCenter:()=>({lng:116,lat:40}),add(){},setDefaultCursor(){}});
  Object.assign(window.AMap,{Map:class{constructor(){return map;}},CustomLayer:class{}});
  document.createElement=()=>({});
  globalThis.matchMedia=()=>({matches:false});
  t.mock.method(globalThis,'fetch',async()=>({ok:true,json:async()=>({})}));
  globalThis.requestAnimationFrame=fn=>frames.push(fn);
  view.ready=false;view.map=null;view.container.dataset={};
  view.empty={classList:{remove(){},add(){}},querySelector:()=>({})};
  view.render=()=>{};
  assert.ok(await view.init());
  view.markers=[marker('origin'),marker('destination')];
  view.latest={points:[{origin:true},{comparisonIndex:0}],opts:{}};
  view.fit();events.resize();
  assert.equal(fits.length,0);
  height=197;
  for(const fn of frames.splice(0))fn();
  assert.deepEqual(fits[0]?.items.map(m=>m.name),['origin','destination']);
});

test('the view waits for the SDK size, frames places within the limit, and keeps room for their labels',t=>{
  const {view,fits}=page(t,{width:390,height:250});
  view.markers=[marker('o'),marker('near'),marker('far')];view.latest={points:[{origin:true},{comparisonIndex:0},{comparisonIndex:1,dim:true}],opts:{}};
  let native=200;view.map.getSize=()=>({width:390,height:native});
  view.fit();assert.equal(fits.length,0);
  native=250;view.fit();
  assert.deepEqual(fits[0].items.map(m=>m.name),['o','near']);assert.equal(fits[0].maxZoom,15);
  // [top, bottom, left, right]: a two-line label above, the buttons on the right.
  assert.ok(fits[0].padding[0]>=40&&fits[0].padding[3]>=56,String(fits[0].padding));
});

test('when every place is over the limit the view still frames them instead of one dot',t=>{
  const {view,fits}=page(t,{width:390,height:250});
  view.markers=[marker('o'),marker('a'),marker('b')];view.latest={points:[{origin:true},{dim:true},{dim:true}],opts:{}};
  view.fit();
  assert.equal(fits[0].items.length,3);
});

test('opening a place frames the origin, that place and its whole route, over the limit or not',t=>{
  const {view,fits}=page(t,{width:1100,height:800});
  view.markers=[marker('o'),marker('a'),marker('b')];view.latest={points:[{origin:true},{comparisonIndex:0},{comparisonIndex:1,dim:true}],selected:1,opts:{frame:'route'}};
  view.route=[[1,1],[2,2]];view.fit();
  assert.deepEqual(fits[0].items.map(m=>m.name??'route'),['o','b','route']);
  view.latest.opts.frame='all';fits.length=0;view.fit();
  assert.deepEqual(fits[0].items.map(m=>m.name),['o','a']);
});

test('fit checks the result and fits again when a framed point is still outside the padding',t=>{
  const at={o:[5,5],a:[200,120]},{view}=page(t,{width:390,height:250,at});let calls=0;
  view.markers=[marker('o'),marker('a')];view.latest={points:[{origin:true},{}],opts:{}};
  view.map.setFitView=()=>{if(++calls===2)at.o=[100,120];};
  view.fit();
  assert.equal(calls,2);
});

// Cloud check 2026-12-22 (no WebGL): the SDK rounds the zoom level but keeps the centre meant for the exact one.
test('whole-level zoom: a framed point left at the edge is brought back into view, one level out if needed',t=>{
  for(const spread of [60,170]){
    const at={o:[0,0],a:[spread,spread/3]};let zoom=0,centre=[0,0];
    const {view}=page(t,{width:390,height:250});
    view.map.lngLatToContainer=n=>({x:195+(at[n][0]-centre[0])*2**zoom,y:125+(at[n][1]-centre[1])*2**zoom});
    view.map.setFitView=()=>{zoom=1;centre=[spread/2,spread/6-60];};
    view.map.getZoom=()=>zoom+7;view.map.setZoom=z=>{zoom=z-7;};view.map.setCenter=c=>{centre=c;};
    view.map.containerToLngLat=([x,y])=>[centre[0]+(x-195)/2**zoom,centre[1]+(y-125)/2**zoom];
    view.markers=[marker('o'),marker('a')];view.latest={points:[{origin:true},{}],opts:{}};
    view.fit();
    const pad=view.padding();
    for(const n of ['o','a']){const p=view.map.lngLatToContainer(n);assert.ok(p.x>=pad.left-2&&p.x<=390-pad.right+2&&p.y>=pad.top-2&&p.y<=250-pad.bottom+2,`${spread} ${n} ${p.x},${p.y}`);}
    assert.equal(zoom,spread===60?1:0);
  }
});

// ---- labels ----
function labels(t,{width=600,height=400,places,buttons,route=[]}){
  const at=Object.fromEntries(places.map(p=>[p.name,p.at])),{view}=page(t,{width,height,at,buttons});
  view.pins=places.map((p,index)=>{const classes=new Set(),label={offsetWidth:p.w??70,offsetHeight:32,style:{}};
    return {el:{classList:{add:c=>classes.add(c),remove:c=>classes.delete(c)}},classes,label,marker:marker(p.name),index,origin:!!p.origin,rank:p.rank??2};});
  view.route=route;view.declutter();
  return view.pins.map((pin,i)=>{const [x,y]=places[i].at,l=x-6+parseFloat(pin.label.style.left),top=y-6+parseFloat(pin.label.style.top);return {quiet:pin.classes.has('quiet'),box:[l,top,l+pin.label.offsetWidth,top+32]};});
}
const overlap=(a,b)=>a[0]<b[2]&&a[2]>b[0]&&a[1]<b[3]&&a[3]>b[1];
test('labels move to another side instead of covering each other, a square, a button or the edge',t=>{
  const places=[{name:'o',at:[300,200],origin:true,rank:1},{name:'a',at:[300,170]},{name:'b',at:[330,185]},{name:'c',at:[8,200]},{name:'d',at:[560,90]}],buttons=[540,0,600,60];
  const out=labels(t,{places,buttons});
  assert.deepEqual(out.map(o=>o.quiet),places.map(()=>false));
  for(const [i,o] of out.entries()){
    assert.ok(o.box[0]>=4&&o.box[1]>=4&&o.box[2]<=596&&o.box[3]<=396,`${places[i].name} ${o.box}`);
    assert.ok(!overlap(o.box,buttons),places[i].name);
    for(const [j,p] of out.entries())if(i!==j){assert.ok(!overlap(o.box,p.box),`${places[i].name}/${places[j].name}`);const [x,y]=places[j].at;assert.ok(!overlap(o.box,[x-6,y-6,x+6,y+6]),`${places[i].name} over ${places[j].name}`);}
  }
});
test('where nothing is free the opened place keeps its label and the ones over the limit leave a square',t=>{
  const crowd=[];for(let x=-40;x<=40;x+=20)for(let y=-40;y<=40;y+=20)if(x||y)crowd.push({name:`${x},${y}`,at:[300+x,200+y],rank:3});
  const out=labels(t,{places:[{name:'sel',at:[300,200],rank:0},...crowd]});
  assert.equal(out[0].quiet,false);assert.ok(out.some(o=>o.quiet));
});
test('the label of the opened place stays off its route when another side is free',t=>{
  const [o]=labels(t,{places:[{name:'a',at:[300,200],rank:0}],route:[[300,60],[300,200]]});
  assert.ok(o.box[0]>300||o.box[2]<300||o.box[1]>=200,String(o.box));
});
test('a line grows from its start',()=>assert.deepEqual(partway([0,0],[10,4],.5),[[0,0],[5,2]]));
test('a label stands close to its square on every side',()=>{for(const [x,y] of labelSpots(80,32))assert.ok(x<=14&&x+80>=-14&&y<=14&&y+32>=-14,`${x},${y}`);});
