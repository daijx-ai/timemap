// Drives the live site for the contest recording; ffmpeg records the screen. Captions and the pointer are drawn on the page.
import {chromium} from 'playwright';import fs from 'node:fs';
const gl=()=>{ window.forceWebGL=true; // AMap draws with WebGL on Windows, macOS, iOS and Android only; this is its own switch for a Linux CI machine
  const get=HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext=function(type,o){return get.call(this,type,/webgl/.test(type)?{...o,failIfMajorPerformanceCaveat:false}:o);};
  for(const C of [self.WebGLRenderingContext,self.WebGL2RenderingContext]){if(!C)continue;const par=C.prototype.getParameter;C.prototype.getParameter=function(p){return p===37446?'ANGLE (Apple, Apple M2, OpenGL 4.1)':p===37445?'Google Inc. (Apple)':par.call(this,p);};}
};
// A profile with translation off and a kiosk window; sizes are in page pixels, so 1536×864 at 1.25 fills 1920×1080.
fs.mkdirSync('/tmp/demo-profile/Default',{recursive:true});fs.writeFileSync('/tmp/demo-profile/Default/Preferences',JSON.stringify({translate:{enabled:false},translate_blocked_languages:['zh-CN','en'],intl:{accept_languages:'zh-CN,zh'}}));
const b=await chromium.launchPersistentContext('/tmp/demo-profile',{headless:false,viewport:null,locale:'zh-CN',args:['--kiosk','--lang=zh-CN','--window-position=0,0','--window-size=1536,864','--force-device-scale-factor=1.25','--hide-scrollbars','--disable-infobars','--enable-unsafe-swiftshader','--use-gl=angle','--use-angle=swiftshader','--ignore-gpu-blocklist']});
await b.addInitScript(gl);const p=b.pages()[0]||await b.newPage();p.setDefaultTimeout(60000);
const sleep=ms=>new Promise(r=>setTimeout(r,ms)),t0=Date.now(),log=[];
const ui=()=>p.evaluate(()=>{
  if(document.querySelector('#cap'))return;
  const cap=document.createElement('div');cap.id='cap';cap.style.cssText='position:fixed;left:50%;bottom:130px;transform:translateX(-50%);width:max-content;max-width:1400px;white-space:nowrap;padding:12px 24px;background:#111;color:#fff;font:600 23px/1.5 "Noto Sans CJK SC",sans-serif;text-align:center;z-index:2147483646;pointer-events:none;opacity:0;transition:opacity .25s';
  const dot=document.createElement('div');dot.id='dot';dot.style.cssText='position:fixed;left:-60px;top:-60px;width:26px;height:26px;margin:-13px;border-radius:50%;background:rgba(205,46,21,.35);border:3px solid #cd2e15;box-sizing:border-box;z-index:2147483647;pointer-events:none;transition:transform .15s';
  (document.querySelector('dialog[open]')||document.body).append(cap,dot);
  addEventListener('mousemove',e=>{dot.style.left=e.clientX+'px';dot.style.top=e.clientY+'px';},true);
  addEventListener('mousedown',()=>{dot.style.transform='scale(.6)';},true);addEventListener('mouseup',()=>{dot.style.transform='';},true);
});
const say=async(text,ms=0)=>{await ui();log.push([((Date.now()-t0)/1000).toFixed(1),text]);await p.evaluate(t=>{const c=document.querySelector('#cap');c.textContent=t;c.style.opacity=t?1:0;},text);await sleep(ms);};
const show=(sel,block='center')=>p.evaluate(([s,b])=>document.querySelector(s)?.scrollIntoView({block:b,behavior:'smooth'}),[sel,block]).then(()=>sleep(1100));
// The pointer must land on the thing itself: scroll it into the clear first when it is off screen or covered (a click below the fold hits nothing).
const clear=loc=>loc.evaluate(e=>{const r=e.getBoundingClientRect(),h=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return !!h&&(e.contains(h)||h.contains(e));});
const go=async loc=>{if(!await clear(loc)){await loc.evaluate(e=>e.scrollIntoView({block:'center',behavior:'smooth'}));await sleep(1200);if(!await clear(loc))throw new Error('点不到：'+await loc.textContent());}
  const box=await loc.boundingBox();if(!box)throw new Error('not visible');await p.mouse.move(box.x+box.width/2,box.y+box.height/2,{steps:28});await sleep(350);};
const click=async loc=>{if(typeof loc==='string')loc=p.locator(loc).first();await go(loc);await p.mouse.down();await sleep(90);await p.mouse.up();await sleep(500);};
const card=n=>`#results [data-key="${n}"]`;
const card0=html=>p.evaluate(h=>{const dot=document.querySelector('#dot');if(dot)dot.style.left='-60px';const d=document.createElement('div');d.id='card0';d.style.cssText='position:fixed;inset:0;z-index:2147483000;background:#fff;display:flex;align-items:center;justify-content:center;gap:70px;color:#111;font-family:"Noto Sans CJK SC",sans-serif;opacity:0;transition:opacity .5s';d.innerHTML=h;document.body.append(d);requestAnimationFrame(()=>requestAnimationFrame(()=>{d.style.opacity=1;}));},html);
const drop=()=>p.evaluate(()=>{const d=document.querySelector('#card0');if(d){d.style.opacity=0;setTimeout(()=>d.remove(),500);}}).then(()=>sleep(600));

await p.goto('https://timemap.daijx.com/');await sleep(5000);
const win=await p.evaluate(()=>[innerWidth,innerHeight,devicePixelRatio]);console.log('window',win.join(' '));console.log('version',await p.evaluate(()=>document.querySelector('link[href*="style.css"]').href.split('v=')[1]),'zoom',await p.evaluate(()=>document.querySelector('#map-sdk').dataset.zoom));
if(Math.abs(win[0]-1536)>2||Math.abs(win[1]-864)>2)throw new Error('窗口没有铺满录制画面：'+win);
const top=sel=>p.evaluate(s=>{const e=document.querySelector(s),sc=document.querySelector('#side'),bar=e.closest('.spot-card')?.querySelector('.spot-pick')?.offsetHeight||0;sc.scrollBy({top:e.getBoundingClientRect().top-sc.getBoundingClientRect().top-bar-14,behavior:'smooth'});},sel).then(()=>sleep(1200));
const up=()=>p.evaluate(()=>document.querySelector('#side').scrollTo({top:0,behavior:'smooth'})).then(()=>sleep(900));
const open=async n=>{if(await p.locator(card(n)+' .opened').count()===0){await show(card(n));await click(p.locator(card(n)+' .spot-pick'));}await p.waitForSelector(card(n)+' .opened');await sleep(1200);};
await card0('<div style="text-align:center"><div style="font-size:66px;font-weight:700">时间地图</div><div style="font-size:32px;margin-top:20px;color:#cd2e15;font-weight:600">看着远，其实很近</div><div style="font-size:22px;margin-top:34px;color:#636360">2026 高德空间智能开发者大赛 · 探图者计划 V2 · 形式 B</div></div>');
fs.writeFileSync('media/start','');await sleep(1500);
await sleep(4500);await drop();
await say('周末想出门，大家习惯看距离。可真正花掉的，是路上的时间。',5500);
await say('先看一个查好的例子：2026 年 12 月 22 日，从西安钟楼出发，单程 4 小时内。',1500);
await click('#open-example');await p.waitForSelector(card('龙门石窟'));await sleep(5000);
await say('AI 提了 12 个地方，高德逐个核对后留下 6 个，按单程时间从近到远排。',6500);
await show(card('龙门石窟'));await go(p.locator(card('龙门石窟')+' .spot-pick'));
await say('龙门石窟直线 326 公里，坐高铁再打车，最快约 2 小时 56 分。',6500);
await show(card('麦积山石窟'));await go(p.locator(card('麦积山石窟')+' .spot-pick'));
await say('麦积山石窟只有 270 公里，反而要约 3 小时 24 分。只看距离，就会选错。',6500);
await top(card('龙门石窟')+' .split');await say('时间花在哪，一眼就能看到：去车站、进站、高铁、换乘打车。',6000);
await say('点“路线和返程”，每一段都列清楚。',800);await click(p.locator(card('龙门石窟')+' .how > summary'));await sleep(900);await top(card('龙门石窟')+' .how-title');await sleep(4500);
await top(card('龙门石窟')+' .return-slot');await say('返程也算好了。车站到景区的打车时间，同样来自高德路径规划。',6000);
await up();await say('现在换成自己的行程。带下划线的词都能点。',1200);
await click('.record-note button');await click('[data-city="上海"]');await p.waitForFunction(()=>/上海/.test(document.querySelector('#origin-word').textContent));await sleep(900);
await click('[data-word="hours"]');await click('[data-group="hours"] [data-v="3"]');
await click('[data-word="styles"]');for(const [s,want] of [['temple','false'],['town','true'],['classic','true']])if(await p.getAttribute(`.style-card[data-style="${s}"]`,'aria-pressed')!==want)await click(`.style-card[data-style="${s}"]`);
await sleep(700);await click('[data-panel="styles"] [data-done]');
await say('从上海出发，周末两天，单程 3 小时内，想看经典名胜和古镇水乡。',4000);
await click('#ask-send');await say('这一次是实时查询：AI 提议景点，高德核对地点，再逐个算高铁和自驾时间。',0);
await p.waitForFunction(()=>document.querySelector('#ask-log > p.done, #ask-log > p.warning, #ask-log > p.error'),null,{timeout:90000});await sleep(2500);
console.log('round 1',await p.textContent('#ask-log'));
await say('结果像时刻表一样排好。地图和下方的时间轴，标出同一个地方。',7000);
// Open the first place reached by one train: its details ask for that day's trains, out and back.
let rail='';for(const n of await p.$$eval('#results .spot-card:not(.rejected)',x=>x.filter(c=>!c.closest('.over-group')&&/高铁/.test(c.querySelector('.way')?.textContent||'')).map(c=>c.dataset.key))){await open(n);if(/^车次/.test(await p.textContent(card(n)+' .how > summary'))){rail=n;break;}}
if(!rail)throw new Error('这次没有坐一趟高铁能到的地方，重录');
await say('坐高铁去，乘车时间和票价按当天多数车算，不拿最快的那趟充数。',6500);
await top(card(rail)+' .split');await click(p.locator(card(rail)+' .how > summary'));
await p.waitForFunction(s=>document.querySelectorAll(s+' .trains').length>0&&!document.querySelector(s+' .trains-slot .waiting, '+s+' .return-slot > .waiting'),card(rail),{timeout:40000});
console.log('trains',rail,await p.$$eval(card(rail)+' .trains',x=>x.map(u=>u.children.length).join('+')));
await top(card(rail)+' .how-title');await say('早上 8 点出门，算上去车站和进站，还赶得上哪几趟，几点到、多少钱。',7500);
if(await p.locator(card(rail)+' .return-slot .trains').count()){await top(card(rail)+' .return-slot');await say('返程也一样。票价和余票，最后以 12306 为准。',5500);}
await say('喜欢的、不想去的，点一下告诉它。',0);await click('#map-fit');await sleep(900);
const names=await p.$$eval('#results .spot-card:not(.rejected)',x=>x.filter(c=>!c.closest('.over-group')).map(c=>c.dataset.key));
if(names[1]){await open(names[1]);await click(p.locator(card(names[1])+' [data-act="like"]'));}
if(names[2]){await open(names[2]);await click(p.locator(card(names[2])+' [data-act="reject"]'));}
await sleep(1500);
const next=p.locator('#next-round button',{hasText:'再近一点'}).first(),more=await next.count()?next:p.locator('#next-round .primary-chip');await more.scrollIntoViewIfNeeded();await sleep(600);await click(more);
await say('再推一批时，会参考你的反馈，也不重复看过的地方。',0);await sleep(3000);
await p.waitForFunction(()=>document.querySelector('#ask-log > p.done, #ask-log > p.warning, #ask-log > p.error'),null,{timeout:90000});await sleep(5500);
console.log('round 2',await p.textContent('#ask-log'));
await say('');const img=n=>'data:image/jpeg;base64,'+fs.readFileSync(`media/${n}.jpg`).toString('base64');
await card0(`<img src="${img('mobile-open')}" style="height:680px;border:1px solid #111"><img src="${img('mobile-results')}" style="height:680px;border:1px solid #111"><div style="width:420px"><div style="font-size:36px;font-weight:700">手机上一样能用</div><div style="font-size:22px;line-height:1.9;margin-top:22px;color:#444">不用安装，也不用登录<br>用当前位置或搜索出发地<br>路线可以在高德地图里打开</div></div>`);await sleep(8000);await drop();
await card0('<div style="width:1000px"><div style="font-size:38px;font-weight:700;padding-bottom:18px;border-bottom:3px solid #111">用到的高德开放平台能力</div><div style="font-size:23px;line-height:2.05;margin-top:18px;color:#333">地点搜索 2.0：核对景点，取等级、评分和照片<br>公交路径规划 2.0：高铁和公交的时间、换乘和票价<br>驾车路径规划 2.0：自驾，以及从车站打车到景区<br>高德 MCP Server：出发那几天的天气<br>JS API 2.0：灰底地图、地点标记和路线<br>另有关键字搜索、逆地理编码、行政区查询、坐标转换和 URI API</div><div style="font-size:19px;margin-top:22px;color:#636360">AI 提议用 DeepSeek，当天车次来自飞常准</div></div>');await sleep(10000);await drop();
await card0('<div style="text-align:center"><div style="font-size:52px;font-weight:700">时间地图</div><div style="font-size:30px;margin-top:26px;color:#cd2e15;font-weight:600">timemap.daijx.com</div></div>');await sleep(5000);
fs.writeFileSync('media/captions.txt',log.map(x=>x.join('s ')).join('\n'));await b.close();console.log('demo ok',((Date.now()-t0)/1000).toFixed(0)+'s');
