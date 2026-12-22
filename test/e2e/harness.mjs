// Shared browser harness for the e2e checks (matrix.mjs, flows.mjs, labels.mjs, trains.mjs). Not part of `npm test`.
// Every /api call except /api/status and /api/map/config is answered from fixtures/, so no AMap or DeepSeek quota
// is used; the interactive map itself still loads from AMap.
import {chromium} from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const DIR=path.join(path.dirname(fileURLToPath(import.meta.url)),'fixtures');
// The map above the list (portrait phones); everywhere else the list is a column beside the map. Same as style.css and app.js.
export const STACK_MQ='(max-width:760px) and (min-height:501px), (max-width:760px) and (orientation:portrait)';
// The 24 audited windows plus 390×664 (iPhone 14 in Safari with bars shown) and 834×1194 (iPad Pro 11").
export const SIZES=[
  ['phone-se1',320,568,true],['android-s',360,640,true],['android-tall',360,780,true],['iphone8',375,667,true],['iphone14',390,844,true],['iphone14-safari',390,664,true],['android-l',412,915,true],['iphone-plus',414,896,true],['iphone-max',430,932,true],
  ['phone-land-se',568,320,true],['phone-land-s',667,375,true],['phone-land',844,390,true],['phone-land-max',932,430,true],
  ['ipad-mini-p',744,1133,true],['ipad-p',768,1024,true],['ipad-air-p',820,1180,true],['ipad-pro11-p',834,1194,true],['ipad-l',1024,768,true],['ipad-air-l',1180,820,true],['ipad-pro-p',1024,1366,true],
  ['edge-760',760,900,false],['edge-761',761,900,false],['narrow-900',900,700,false],
  ['laptop-1280',1280,720,false],['laptop-1366',1366,768,false],['mac-1440',1440,900,false],['fhd-1920',1920,1080,false],['qhd-2560',2560,1440,false],
].map(([name,w,h,touch])=>({name,w,h,touch}));

const cache=new Map();
// Scenarios: 's2' (广州, 1 round), 's6' (北京, 2 rounds), 'direct' (北京 → 古北水镇). See each file's `source` and `notes`.
export function loadScenario(name){
  if(typeof name==='object'&&name)return name;
  const file={s2:'s2.json',s6:'s6.json',direct:'direct-gubei.json',cities:'cities.json'}[name]||name;
  if(!cache.has(file))cache.set(file,JSON.parse(fs.readFileSync(path.join(DIR,file),'utf8')));
  return structuredClone(cache.get(file));
}

// For a check in the cloud before a release. PAGES=1: this checkout's page files replace the ones of the site under test.
// GL=1: AMap draws with WebGL on Windows, macOS, iOS and Android only; its own switch turns it on for a Linux CI machine.
const PUB=path.join(DIR,'../../../public'),GL=process.env.GL==='1';
export const LAUNCH={...(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{}),...(GL?{args:['--enable-unsafe-swiftshader','--use-gl=angle','--use-angle=swiftshader','--ignore-gpu-blocklist']}:{})};
export async function prepare(context,site){
  if(process.env.PAGES==='1')await context.route(u=>u.hostname===site&&!u.pathname.startsWith('/api/')&&!u.pathname.startsWith('/_'),route=>{
    const f=path.join(PUB,decodeURIComponent(new URL(route.request().url()).pathname).replace(/\/$/,'/index.html'));
    return fs.existsSync(f)?route.fulfill({path:f}):route.continue();
  });
  if(GL)await context.addInitScript(()=>{
    window.forceWebGL=true;
    const get=HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext=function(type,o){return get.call(this,type,/webgl/.test(type)?{...o,failIfMajorPerformanceCaveat:false}:o);};
    for(const C of [self.WebGLRenderingContext,self.WebGL2RenderingContext]){if(!C)continue;const par=C.prototype.getParameter;C.prototype.getParameter=function(p){return p===37446?'ANGLE (Apple, Apple M2, OpenGL 4.1)':p===37445?'Google Inc. (Apple)':par.call(this,p);};}
  });
}

// launch(size): a fresh context at that window size. Pass {browser} to reuse one browser across sizes.
export async function launch(size,{browser,deviceScaleFactor=1}={}){
  const own=!browser;browser??=await chromium.launch(LAUNCH);
  const context=await browser.newContext({viewport:{width:size.w,height:size.h},isMobile:!!size.touch&&size.w<1024,hasTouch:!!size.touch,deviceScaleFactor});
  await prepare(context,'timemap.daijx.com');const page=await context.newPage();const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  return {browser,context,page,errors,async close(){await context.close();if(own)await browser.close();}};
}

const json=(route,status,body)=>route.fulfill({status,contentType:'application/json; charset=utf-8',body:JSON.stringify(body)});
const fail=(code,message,status=502)=>({status,json:{error:{code,message}}});
const km=(a,b)=>{const [x1,y1]=a.split(',').map(Number),[x2,y2]=b.split(',').map(Number),r=Math.PI/180;return 2*6371*Math.asin(Math.sqrt(Math.sin((y2-y1)*r/2)**2+Math.cos(y1*r)*Math.cos(y2*r)*Math.sin((x2-x1)*r/2)**2));};

// mockApi(page, scenario, options): answers /api/ask/plan, /api/leg, /api/leg/return, /api/ask/finish,
// /api/location and /api/places from fixtures. Any other /api path (except status and map config) gets a 404,
// so a test can never reach a real provider by accident.
// options.handlers.{plan,leg,ret,finish,location,places}(body, n, fallback) may return a replacement:
//   a plain object (sent as 200 JSON), {status, json}, or undefined to keep the fixture answer.
// options.legDelay / options.planDelay add latency in ms. Returns `calls` ({plan:[bodies],…, all:[{path,body}]}).
export async function mockApi(page,scenario,{handlers={},legDelay=0,planDelay=0}={}){
  const sc=loadScenario(scenario),cities=loadScenario('cities'),direct=loadScenario('direct');
  const calls={plan:[],leg:[],ret:[],finish:[],location:[],places:[],other:[],all:[]};
  const points=[...Object.values(cities.chips).map(c=>({name:c.name+'市中心',location:c.location,citycode:c.citycode,adcode:c.adcode,address:c.address})),
    ...Object.entries(direct.locations).map(([location,p])=>({...p,location})),
    ...(sc.session?[sc.session.origin]:[])];
  const answer=async(key,route,body,fallback)=>{
    const n=calls[key].length;calls[key].push(body);calls.all.push({path:key,body});
    let out=fallback;
    if(handlers[key]){const r=await handlers[key](body,n,fallback);if(r!==undefined)out=r&&typeof r==='object'&&'status' in r&&'json' in r?r:{status:200,json:r};}
    return json(route,out.status,out.json);
  };
  await page.route(/\/api\//,async route=>{
    const req=route.request(),url=new URL(req.url()),p=url.pathname;
    if(p==='/api/status'||p==='/api/map/config')return route.continue();
    let body=null;try{body=req.postData()?JSON.parse(req.postData()):null;}catch{}
    if(p==='/api/ask/plan'){
      if(planDelay)await new Promise(r=>setTimeout(r,planDelay));
      const r=sc.rounds[Math.min(calls.plan.length,sc.rounds.length-1)];
      return answer('plan',route,body,r?{status:200,json:r.plan}:fail('NO_SPOTS','这个测试场景没有录制推荐。',404));
    }
    if(p==='/api/leg'||p==='/api/leg/return'){
      if(legDelay)await new Promise(r=>setTimeout(r,legDelay));
      const name=body?.spot?.name,alt=body?.spot?.amapName;
      if(p==='/api/leg'){const leg=sc.legs[name]??sc.legs[alt]??direct.legs[name];return answer('leg',route,body,leg?{status:200,json:{leg:{spot:body.spot,...leg}}}:fail('NOT_RECORDED',`测试数据里没有「${name}」的路线。`,404));}
      const back=sc.backs?.[name]??sc.backs?.[alt];
      return answer('ret',route,body,back?{status:200,json:{back}}:fail('NOT_RECORDED',`测试数据里没有「${name}」的返程。`));
    }
    if(p==='/api/ask/finish'){
      const r=sc.rounds[Math.max(0,Math.min(calls.plan.length,sc.rounds.length)-1)];
      return answer('finish',route,body,{status:200,json:r?.finish??{summary:'',directions:[],weather:[]}});
    }
    if(p==='/api/location'){
      const loc=body?.location||'';
      const hit=points.find(x=>x.location===loc)??(points.length?{...[...points].sort((a,b)=>km(a.location,loc)-km(b.location,loc))[0],location:loc}:null);
      return answer('location',route,body,hit?{status:200,json:{point:{name:hit.address||hit.name,location:hit.location,citycode:hit.citycode,adcode:hit.adcode,address:''}}}:fail('NOT_FOUND','这里查不到地址。',404));
    }
    if(p==='/api/places'){
      const q=(url.searchParams.get('q')||'').trim();
      if(q===direct.search.q)return answer('places',route,{q},{status:200,json:direct.search.response});
      const spots=[...Object.values(sc.legs||{}).map(l=>l.spot).filter(Boolean),...(sc.session?.rounds||[]).flatMap(r=>r.spots.map(x=>x.spot))];
      const found=[...points,...spots].filter((x,i,a)=>x.name.includes(q)&&a.findIndex(y=>y.name===x.name)===i).slice(0,6);
      return answer('places',route,{q},{status:200,json:{points:found}});
    }
    calls.other.push(p);calls.all.push({path:p,body});
    return json(route,404,{error:{code:'NOT_MOCKED',message:'测试里没有模拟这个接口：'+p}});
  });
  return calls;
}

// injectSession(page, session | sessions): puts saved results into this browser's "查过的" list.
// Set once per tab (a reload keeps what the app saved meanwhile); also applied right away if the page is open.
export async function injectSession(page,session){
  const list=(Array.isArray(session)?session:[session]).map(s=>typeof s==='string'?loadScenario(s).session:s.session??s);
  const value=JSON.stringify(list);
  await page.addInitScript(v=>{try{if(!sessionStorage.getItem('__tmInjected')){const old=JSON.parse(localStorage.getItem('timemap.sessions')||'[]');localStorage.setItem('timemap.sessions',JSON.stringify([...JSON.parse(v),...old.filter(o=>!JSON.parse(v).some(s=>s.id===o.id))]));sessionStorage.setItem('__tmInjected','1');}}catch{}},value);
  if(/^https?:/.test(page.url()))await page.evaluate(v=>{try{const old=JSON.parse(localStorage.getItem('timemap.sessions')||'[]');localStorage.setItem('timemap.sessions',JSON.stringify([...JSON.parse(v),...old.filter(o=>!JSON.parse(v).some(s=>s.id===o.id))]));sessionStorage.setItem('__tmInjected','1');}catch{}},value);
}

// Resolves when the AMap view reported its first position (map.js writes data-zoom), or false on timeout.
export async function waitForMap(page,timeout=25000){
  try{await page.waitForSelector('#map-sdk[data-zoom]',{timeout,state:'attached'});return true;}catch{return false;}
}

// ---- the page as a visitor uses it ----
// Every condition is a word of the sentence: press the word, then the choice under it.
export async function chooseCity(page,city='北京'){
  if(!await page.locator('[data-panel="origin"]').isVisible())await page.locator('#origin-word').click();
  await page.locator(`[data-city="${city}"]`).click();await page.locator('#origin-word',{hasText:city}).waitFor();
}
export async function setPref(page,word,value){
  if(!await page.locator(`[data-panel="${word}"]`).isVisible())await page.locator(`[data-word="${word}"]`).click();
  await page.locator(word==='styles'?`.style-card[data-style="${value}"]`:`[data-group="${word}"] [data-v="${value}"]`).click();
}
export const search=page=>page.locator('#ask-send').click();
export const waitDone=page=>page.waitForFunction(()=>!!document.querySelector('#ask-log > p')&&!document.querySelector('#ask-form.busy'),null,{timeout:40000});
export async function reopenSaved(page,text){
  await page.locator('#show-saved').click();await page.locator('.saved-row',{hasText:text}).first().getByRole('button',{name:'重新打开'}).click();
  await page.locator('#result-section').waitFor();
}
// One line of the list, opened (unfolding the group of places over the limit first).
export async function openPlace(page,key){
  await page.evaluate(k=>document.querySelector(`#results .spot-card[data-key="${k}"]`)?.closest('details.over-group')?.setAttribute('open',''),key);
  const card=page.locator(`#results .spot-card[data-key="${key}"]`);
  if(await card.locator('.opened').count()===0)await card.locator('.spot-pick').click();
  await card.locator('.opened').waitFor();return card;
}
export async function openHow(page,key){
  const card=await openPlace(page,key);
  if(!await card.locator('details.how').evaluate(d=>d.open))await card.locator('.how > summary').click();
  await card.locator('.return-slot .how-title, .return-slot .warning, .return-slot .subtext').first().waitFor({timeout:10000}).catch(()=>{});return card;
}
