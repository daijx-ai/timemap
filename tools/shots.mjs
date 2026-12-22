// Screenshots of the recorded 西安 example on the live site, for the contest document.
import {chromium} from 'playwright';import fs from 'node:fs';
const U='https://timemap.daijx.com/',out='media/';fs.mkdirSync(out,{recursive:true});
const b=await chromium.launch({args:['--enable-unsafe-swiftshader','--use-gl=angle','--use-angle=swiftshader','--ignore-gpu-blocklist']});
const gl=()=>{ window.forceWebGL=true; // AMap draws with WebGL on Windows, macOS, iOS and Android only; this is its own switch for a Linux CI machine
  const get=HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext=function(type,o){return get.call(this,type,/webgl/.test(type)?{...o,failIfMajorPerformanceCaveat:false}:o);};
  for(const C of [self.WebGLRenderingContext,self.WebGL2RenderingContext]){if(!C)continue;const par=C.prototype.getParameter;C.prototype.getParameter=function(p){return p===37446?'ANGLE (Apple, Apple M2, OpenGL 4.1)':p===37445?'Google Inc. (Apple)':par.call(this,p);};}
};
const ready=async p=>{await p.waitForSelector('#map-sdk .pin',{timeout:90000});await p.waitForFunction(()=>[...document.querySelectorAll('.spot-card img')].every(i=>!i.offsetParent||i.complete&&i.naturalWidth),null,{timeout:60000}).catch(()=>console.log('照片未全部加载'));await p.waitForTimeout(12000);};
const shot=(p,n)=>p.screenshot({path:out+n+'.jpg',type:'jpeg',quality:88});
{const c=await b.newContext({viewport:{width:1440,height:900},deviceScaleFactor:2,locale:'zh-CN'});await c.addInitScript(gl);const p=await c.newPage();p.setDefaultTimeout(90000);
await p.goto(U+'#xian');await ready(p);await shot(p,'desktop-top');
await p.evaluate(()=>document.querySelector('[data-key="龙门石窟"]').scrollIntoView({block:'center'}));await p.waitForTimeout(6000);await shot(p,'desktop-results');
await p.evaluate(()=>document.querySelector('[data-key="龙门石窟"] .how > summary').click());await p.waitForTimeout(8000);
await p.evaluate(()=>{const c=document.querySelector('[data-key="龙门石窟"]'),sc=[document.querySelector('#results'),document.querySelector('.result-panel')].find(e=>e.scrollHeight>e.clientHeight+4&&/auto|scroll/.test(getComputedStyle(e).overflowY)),h=sc.querySelector(':scope>.results-heading')?.offsetHeight||0;sc.scrollTop+=c.querySelector('.how').getBoundingClientRect().top-sc.getBoundingClientRect().top-h-12;});
await p.waitForTimeout(6000);await shot(p,'desktop-how');}
{const c=await b.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:2,locale:'zh-CN'});await c.addInitScript(gl);let p=await c.newPage();p.setDefaultTimeout(90000);
await p.goto(U);await p.waitForTimeout(9000);await shot(p,'mobile-open');await p.close();p=await c.newPage();p.setDefaultTimeout(90000);await p.goto(U+'#xian');await ready(p);await shot(p,'mobile-results');}
await b.close();console.log('shots ok');
