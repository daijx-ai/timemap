import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const source=fs.readFileSync(new URL('../public/app.js',import.meta.url),'utf8');
const example=JSON.parse(fs.readFileSync(new URL('../public/examples/xian.json',import.meta.url)));
const slice=(a,b)=>{const i=source.indexOf(a),j=b?source.indexOf(b,i):source.length;assert.ok(i>=0&&j>i);return source.slice(i,j);};
const recordingCheck=slice('function isRecording(', '\n');
function page({hash='#xian',response,wait}={}){
  const location={hash,pathname:'/',search:''},calls=[],elements=new Map(),events={};let opened=null,hidden=0,note='';
  const $=s=>{if(!elements.has(s))elements.set(s,{textContent:'',classList:{add(){}},addEventListener(){}});return elements.get(s);};
  const ctx=vm.createContext({location,$,Array,Error,Promise,
    window:{addEventListener:(n,f)=>{events[n]=f;}},history:{replaceState:()=>{location.hash='';}},
<<<<<<< HEAD
    fetch:async p=>{calls.push(p);assert.equal(p,'/examples/xian.json?v=0.9.2');if(wait)await wait;return response||{ok:true,json:async()=>structuredClone(example)};},
=======
    fetch:async p=>{calls.push(p);assert.equal(p,'/examples/xian.json?v=0.10.0');if(wait)await wait;return response||{ok:true,json:async()=>structuredClone(example)};},
>>>>>>> daijx-ai/trains
    normalizeSession:s=>s,openSession:s=>{opened=s;vm.runInContext('state.session={}',ctx);},feedback:m=>{note=m;},hasResults:()=>!!opened,hideResults:()=>{hidden++;},
    connectionStatus(){},refreshSaved(){},updateAskOrigin(){},prefsChanged(){},
    startMap:()=>calls.push('map'),api:p=>{calls.push(p);return Promise.resolve();},
  });
  vm.runInContext(slice('const state=','\nconst mapView='),ctx);
  vm.runInContext(recordingCheck+slice('let exampleLoad=0;','function goExplore('),ctx);
  const boot=()=>vm.runInContext(slice('connectionStatus();refreshSaved();\nupdateAskOrigin();'),ctx);
  return {ctx,location,calls,boot,events,$,get opened(){return opened;},get hidden(){return hidden;},get note(){return note;}};
}
const settle=()=>new Promise(resolve=>setImmediate(resolve));
test('shared entry opens the recording first, then loads its map; normal home keeps its map and service status',async()=>{
<<<<<<< HEAD
  const p=page();p.boot();await settle();assert.deepEqual(p.calls,['/examples/xian.json?v=0.9.2','map']);
=======
  const p=page();p.boot();await settle();assert.deepEqual(p.calls,['/examples/xian.json?v=0.10.0','map']);
>>>>>>> daijx-ai/trains
  assert.equal(p.opened.origin.name,'西安钟楼');
  const home=page({hash:''});home.boot();await settle();assert.deepEqual(home.calls,['map','/api/status']);assert.equal(home.opened,null);
});
test('reload and unknown hashes do not silently restore an old saved trip',async()=>{
  for(const hash of ['#xian','#xian']){const p=page({hash});p.boot();await settle();assert.equal(p.opened.origin.name,'西安钟楼');}
  const p=page({hash:'#older-trip'});p.boot();await settle();assert.equal(p.opened,null);assert.deepEqual(p.calls,['map','/api/status']);
});
test('HTTP errors and malformed recordings leave a usable home and a retry message',async()=>{
  for(const response of [{ok:false,json:async()=>example},{ok:true,json:async()=>({error:'unavailable'})},{ok:true,json:async()=>({...example,rounds:[{spots:[]}]})}]){
    const p=page({response});p.boot();await settle();assert.equal(p.opened,null);assert.equal(p.location.hash,'');assert.equal(p.hidden,1);assert.match(p.note,/再点“看这次实测”重试/);
<<<<<<< HEAD
    assert.deepEqual(p.calls,['/examples/xian.json?v=0.9.2']);
=======
    assert.deepEqual(p.calls,['/examples/xian.json?v=0.10.0']);
>>>>>>> daijx-ai/trains
  }
});
test('back before recording finishes cannot open a stale result or load the map',async()=>{
  let release;const p=page({wait:new Promise(r=>{release=r;})});p.boot();p.location.hash='';await p.events.hashchange();release();await settle();
<<<<<<< HEAD
  assert.equal(p.opened,null);assert.equal(p.location.hash,'');assert.equal(p.hidden,1);assert.deepEqual(p.calls,['/examples/xian.json?v=0.9.2']);
=======
  assert.equal(p.opened,null);assert.equal(p.location.hash,'');assert.equal(p.hidden,1);assert.deepEqual(p.calls,['/examples/xian.json?v=0.10.0']);
>>>>>>> daijx-ai/trains
});

test('GitHub source is available in data notes, outside recommendations',()=>{
  const html=fs.readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
  assert.match(html,/<dialog id="data-info">.*href="https:\/\/github.com\/daijx-ai\/timemap" target="_blank" rel="noopener noreferrer">查看 GitHub 源码<\/a>/);
  assert.doesNotMatch(source,/github.com\/daijx-ai\/timemap/);
});

test('all six recorded details work without a return lookup, including the over-limit cards',async()=>{
  const s=structuredClone(example),calls=[];
  // The current record has every return; older ones do not, and must still open without a query.
  assert.ok(s.rounds[0].spots.every(x=>x.back));
  for(const x of s.rounds[0].spots.slice(3))delete x.back;
  const ctx=vm.createContext({
    state:{session:s},lastRound:s=>s.rounds.at(-1),returnNode:()=> 'recorded',node:(tag,attrs,text)=>text,
    icon:()=>null,pick:()=>({mode:'drive'}),api:path=>{calls.push(path);throw Error('unexpected request');},
  });
  vm.runInContext(slice('const returnJobs=', '// A drive card drives back'),ctx);
  const rows=[];
  for(const [i] of s.rounds[0].spots.entries()){
    await ctx.fillReturn(i,{querySelector:()=>({replaceChildren:text=>{rows[i]=text;}})});
  }
  assert.deepEqual(calls,[]);
  assert.equal(rows.filter(t=>t==='recorded').length,3);
  assert.equal(rows.filter(t=>/未记录返程/.test(t)).length,3);
});

test('opening the example cancels pending origin and destination searches',async()=>{
  const p=page({hash:''}),timers=[];
  Object.assign(p.ctx,{clearTimeout(){},setTimeout:fn=>timers.push(fn),icon:()=>null,node:()=>({})});
  vm.runInContext(slice('function searchBox(', "searchBox($('#ask-origin-input')"),p.ctx);
  for(const key of ['origin','direct']){
    const input={value:'西安',addEventListener(type,fn){this[type]=fn;}};
    p.ctx.searchBox(input,{replaceChildren(){}},()=>{},key);
    input.input({});
  }
  p.location.hash='#xian';
  await p.events.hashchange();
  for(const run of timers)await run();
  assert.equal(timers.length,2);
<<<<<<< HEAD
  assert.deepEqual(p.calls,['/examples/xian.json?v=0.9.2']);
=======
  assert.deepEqual(p.calls,['/examples/xian.json?v=0.10.0']);
>>>>>>> daijx-ai/trains
});
