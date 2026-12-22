import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {pickMode,about,partOf} from '../public/format.js';

// Run the page's real async handlers with a tiny DOM and fail-closed fake API. The map and rendering are
// irrelevant here: check that each failed operation returns a usable recovery action and keeps checked routes.
const source=fs.readFileSync(new URL('../public/app.js',import.meta.url),'utf8');
const section=(start,end)=>{const a=source.indexOf(start),b=source.indexOf(end,a);assert.ok(a>=0&&b>a,`page handler boundaries changed: ${start}`);return source.slice(a,b);};
const quota={code:'PROVIDER_LIMIT',message:'高德调用额度或频率受限，已停止本批查询。'};
const scenario=JSON.parse(fs.readFileSync(new URL('e2e/fixtures/s6.json',import.meta.url)));
function page({code='PROVIDER_LIMIT',partial=false,planLimit=false}={}){
  const elements=new Map(),calls=[],notes=[];
  const el=()=>({children:[],hidden:false,textContent:'',classList:{add(){},remove(){},toggle(){}},append(...v){this.children.push(...v);},replaceChildren(...v){this.children=v;}});
  const $=s=>{if(!elements.has(s))elements.set(s,el());return elements.get(s);};
  const s={id:'isolated',origin:scenario.origin,prefs:scenario.prefs,rounds:[],liked:[],rejected:[]};
  const state={session:s,origin:s.origin,busy:false,selected:null,map:{frame:'all'}};
  const context=vm.createContext({state,progress:{},pickMode,about,partOf,Date,Math,Promise,Map,WeakMap,clearInterval,crypto,
    $,node:(tag,attrs,...children)=>({tag,attrs,children}),openExample(){},showExample(){},
    feedback:(message,error)=>{const e=$('#feedback');e.children=[];e.textContent=message;e.error=error;notes.push(message);},
    setBusy:on=>{state.busy=on;},startProgress(){},announce(){},sideTop(){},updateSend(){},openBest(){},
    updateAskOrigin(){},busyButton(){},renderSession(){},renderProgress(){},fitMap(){},liveMap(){},renderCard(){},
    storeSession(){},hideResults(){},showTrains(){},endProgress:(message,kind)=>{context.progress.final={message,kind};},
    duration:()=>'',contrastOf:()=>false,sleep:async()=>{},
    currentPrefs:()=>s.prefs,travelDates:()=>({departure:'2026-12-12T08:00',returnAt:'2026-12-13T18:00'}),shortPlace:()=>'',
    api:async(path,body)=>{calls.push(path);
      if(path==='/api/ask/plan'&&planLimit)throw Object.assign(new Error(quota.message),{code});
      if(path==='/api/ask/plan')return structuredClone(scenario.rounds[0].plan);
      if(path==='/api/ask/finish')return structuredClone(scenario.rounds[0].finish);
      if(path==='/api/leg'&&partial&&calls.filter(p=>p===path).length===1)return {leg:{spot:body.spot,...structuredClone(scenario.legs[body.spot.name])}};
      if(path==='/api/leg'||path==='/api/leg/return')throw Object.assign(new Error(quota.message),{code});
      throw Error('unmocked API: '+path);
    },
  });
  const recovery=section('function exampleButton','// Only hides the notice');
  const rounds=section('const FATAL=', '// ---------- results ----------');
  const retry=section('async function retrySpot(', 'function renderNextRound(');
  const direct=section('async function lookDirect(', '// ---------- saved ----------');
  const back=section('const returnJobs=', '// A drive card drives back');
  vm.runInContext(recovery+rounds+retry+direct+back,context);
  return {context,state,s,calls,$,notes};
}
function recoveryShown(p){const f=p.$('#feedback');assert.match(f.textContent,/额度或频率受限/);assert.equal(f.error,true,'an error stays until the next message');assert.ok(f.children.some(x=>x?.tag==='button'&&x.children.includes('看这次实测')));}

test('planning quota offers the recording before there are any route cards',async()=>{
  const p=page({planLimit:true});await p.context.runRound({});recoveryShown(p);
  assert.deepEqual(p.calls,['/api/ask/plan']);assert.equal(p.state.busy,false);
});
test('quota during route lookup keeps the recovery action and does not promise recovery after one minute',async()=>{
  const p=page();await p.context.runRound({});recoveryShown(p);
  assert.equal(p.state.busy,false);assert.equal(p.s.rounds[0].spots.length,6);
  assert.ok(p.s.rounds[0].spots.every(x=>x.status==='fail'&&x.error===quota.message));
  assert.equal(p.s.rounds[0].summary,quota.message);assert.equal(p.context.progress.final.message,quota.message);
  assert.equal(p.calls.filter(path=>path==='/api/leg').length,2,'only the two in-flight routes may run');
  assert.ok(!p.calls.includes('/api/ask/finish'));
});
test('quota after one success preserves the checked route and recovery action',async()=>{
  const p=page({partial:true});await p.context.runRound({});recoveryShown(p);
  assert.equal(p.s.rounds[0].spots.filter(x=>x.status==='done'&&x.leg).length,1);
  assert.equal(p.s.rounds[0].spots.filter(x=>x.status==='fail').length,5);
  assert.ok(!p.calls.includes('/api/ask/finish'),'do not request weather after quota exhaustion');
});
test('an ordinary per-minute limit keeps its retry message, without claiming a provider quota failure',async()=>{
  const p=page({code:'RATE_LIMITED'});await p.context.runRound({});
  assert.match(p.context.progress.final.message,/过一分钟/);assert.equal(p.$('#feedback').children.length,0);
});
test('retrying one failed card retains the provider reason and offers the example',async()=>{
  const p=page();p.s.input=scenario.rounds[0].plan.input;
  p.s.rounds=[{spots:[{...structuredClone(scenario.rounds[0].plan.spots[0]),status:'fail'}]}];
  await p.context.retrySpot(0);recoveryShown(p);assert.equal(p.s.rounds[0].spots[0].error,quota.message);
});
test('direct route lookup offers the same recovery action on provider limits',async()=>{
  const p=page();await p.context.lookDirect(scenario.rounds[0].plan.spots[0].spot);recoveryShown(p);
  assert.equal(p.state.busy,false);assert.equal(p.state.session.rounds[0].spots[0].status,'fail');
});
test('return route lookup offers recovery while preserving the known outbound route',async()=>{
  const p=page();p.s.input=scenario.rounds[0].plan.input;
  const item={...structuredClone(scenario.rounds[0].plan.spots[0]),status:'done',leg:structuredClone(Object.values(scenario.legs)[0])};
  p.s.rounds=[{spots:[item]}];const slot=p.$('.return-slot');
  await p.context.fillReturn(0,{querySelector:()=>slot});recoveryShown(p);
  assert.equal(item.status,'done');assert.ok(item.leg);assert.equal(slot.children[0].children[0],'返程没查到：'+quota.message);
});
