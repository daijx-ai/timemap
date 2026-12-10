import test from 'node:test';
import assert from 'node:assert/strict';
import {InteractiveMap} from '../public/map.js';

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

test('fit waits for native size before computing a resized map view',t=>{
  const originalDocument=globalThis.document,originalWidth=globalThis.innerWidth;
  const panel={hidden:false,getBoundingClientRect:()=>({top:334})};
  globalThis.document={querySelector:selector=>selector==='#result-section'?panel:{classList:{contains:()=>true}}};
  globalThis.innerWidth=390;
  t.after(()=>{if(originalDocument)globalThis.document=originalDocument;else delete globalThis.document;if(originalWidth)globalThis.innerWidth=originalWidth;else delete globalThis.innerWidth;});
  const view=new InteractiveMap({container:{clientWidth:390,clientHeight:780,addEventListener:()=>{},getBoundingClientRect:()=>({right:390,bottom:844,width:390,height:780})}});
  let nativeHeight=300,calls=0;
  view.ready=true;view.markers=[{},{}];
  view.map={getSize:()=>({width:390,height:nativeHeight}),setFitView:(_,immediately,padding)=>{calls++;assert.equal(immediately,true);assert.deepEqual(padding,[150,555,65,65]);}};
  view.fit();assert.equal(calls,0);
  nativeHeight=780;view.fit();assert.equal(calls,1);
});
