// Layout on 28 window sizes and in every state a visitor can bring the page to, all API calls answered from fixtures.
// Not part of `npm test`. Usage: node test/e2e/matrix.mjs <url> [--sizes=390x844,mac-1440] [--shots=<dir>] [--jobs=3]
// Every failure names the size, the state, the check and what was seen; exit code 1 if there is any.
import fs from 'node:fs';
import {chromium} from 'playwright';
import {SIZES,STACK_MQ,LAUNCH,launch,mockApi,injectSession,waitForMap,chooseCity,setPref,search,waitDone,openHow} from './harness.mjs';

const args=process.argv.slice(2),opt=k=>args.find(a=>a.startsWith(`--${k}=`))?.split('=').slice(1).join('=');
const base=(args.find(a=>!a.startsWith('--'))||'http://127.0.0.1:4317').replace(/\/$/,'')+'/';
const pick=opt('sizes')?.split(','),sizes=pick?SIZES.filter(s=>pick.includes(s.name)||pick.includes(`${s.w}x${s.h}`)):SIZES;
const shots=opt('shots'),jobs=Number(opt('jobs')||3);if(shots)fs.mkdirSync(shots,{recursive:true});

// ---- measured in the page ----
function measure(stackMq){
  const $$=s=>[...document.querySelectorAll(s)],$=s=>document.querySelector(s),vw=innerWidth,vh=innerHeight;
  const inter=(a,b)=>{const l=Math.max(a.left,b.left),t=Math.max(a.top,b.top),r=Math.min(a.right,b.right),d=Math.min(a.bottom,b.bottom);return r>l&&d>t?{left:l,top:t,right:r,bottom:d}:null;};
  // The part of an element on screen: clipped by the window and by every scrolling or clipping ancestor.
  const seen=el=>{
    if(!el?.getClientRects().length||getComputedStyle(el).visibility==='hidden')return null;
    let r=inter(el.getBoundingClientRect(),{left:0,top:0,right:vw,bottom:vh});
    for(let p=el.parentElement;p&&r;p=p.parentElement)if(getComputedStyle(p).overflowY!=='visible')r=inter(r,p.getBoundingClientRect());
    return r&&r.right-r.left>=1&&r.bottom-r.top>=1?r:null;
  };
  const name=el=>`${el.id?'#'+el.id:el.tagName.toLowerCase()+(typeof el.className==='string'&&el.className?'.'+el.className.trim().split(/\s+/)[0]:'')}「${(el.textContent||el.placeholder||'').trim().replace(/\s+/g,' ').slice(0,14)}」`;
  const reach=el=>{const r=seen(el);if(!r)return '不在屏幕上';const h=document.elementFromPoint((r.left+r.right)/2,(r.top+r.bottom)/2);return h&&(h===el||el.contains(h))?'':'被 '+(h?name(h):'屏幕外')+' 挡住';};
  const out={stack:matchMedia(stackMq).matches,coarse:matchMedia('(pointer:coarse)').matches,overflow:document.documentElement.scrollWidth-vw};
  const modal=$('dialog[open]'),root=modal||document.body,els=[...root.querySelectorAll('*')].filter(e=>!e.closest('.amap-logo,.amap-copyright,svg')&&seen(e));
  const written=els.filter(e=>[...e.childNodes].some(n=>n.nodeType===3&&n.textContent.trim()));
  out.small=written.filter(e=>parseFloat(getComputedStyle(e).fontSize)<11).map(name);
  const rgb=s=>{const m=s.match(/rgba?\(([^)]+)\)/);if(!m)return null;const [r,g,b,a=1]=m[1].split(/[ ,/]+/).filter(Boolean).map(Number);return {r,g,b,a};};
  const lum=c=>[c.r,c.g,c.b].map(v=>{v/=255;return v<=.03928?v/12.92:((v+.055)/1.055)**2.4;}).reduce((n,v,i)=>n+v*[.2126,.7152,.0722][i],0);
  // A label stands beside its square, on the map, not on the square's own colour.
  const back=el=>{if(el.closest('.pin-label'))return {r:240,g:240,b:238};for(let p=el;p;p=p.parentElement){const b=rgb(getComputedStyle(p).backgroundColor);if(b?.a>=1)return b;}return {r:255,g:255,b:255};};
  out.pale=written.filter(e=>!e.closest('.stale>#results,.stale>#next-round,:disabled')).map(e=>{const fg=rgb(getComputedStyle(e).color),a=lum(fg),b=lum(back(e)),k=(Math.max(a,b)+.05)/(Math.min(a,b)+.05);return k<(parseFloat(getComputedStyle(e).fontSize)>=24?3:4.5)?`${name(e)} ${k.toFixed(2)}`:null;}).filter(Boolean);
  // Words inside the sentence share its line height; everything else that is pressed on a touch screen is 38px high.
  out.low=out.coarse?els.filter(e=>e.matches('button,a,summary,input:not(.word)')&&!e.matches('.word,.pin,.tick,.brand')&&e.getBoundingClientRect().height<37.5).map(e=>`${name(e)} ${Math.round(e.getBoundingClientRect().height)}px`):[];
  out.zoomInput=out.coarse?els.filter(e=>e.matches('input,textarea')&&parseFloat(getComputedStyle(e).fontSize)<16).map(name):[];
  out.cut=els.filter(e=>{const s=getComputedStyle(e);return s.overflowX!=='visible'&&e.scrollWidth>e.clientWidth+1&&!e.matches('.side,.sr-only,.extras button,input,textarea')&&!e.closest('#map-sdk');}).map(name);
  // Text of a line of the list must not run into its neighbour.
  const box=e=>{const r=document.createRange();r.selectNodeContents(e);return r.getBoundingClientRect();};
  const clash=(list,what)=>list.flatMap((a,i)=>list.slice(i+1).filter(b=>{const x=inter(box(a),box(b));return x&&x.right-x.left>1&&x.bottom-x.top>1;}).map(b=>`${what} ${name(a)}×${name(b)}`));
  out.clash=[...$$('.spot-pick').flatMap(b=>clash([...b.children].filter(seen),'行')),...$$('.parts').flatMap(b=>clash([...b.children].filter(seen),'分段')),...clash($$('.tick span').filter(seen),'时间轴'),...$$('.results-heading,.app-header,.ap-steps').flatMap(b=>clash([...b.children].filter(seen),'标题'))];
  out.broken=$$('.time strong,.way,.tick strong,.app-header button').filter(e=>seen(e)&&new Set([...e.getClientRects()].map(r=>Math.round(r.top))).size>1||seen(e)&&e.getBoundingClientRect().height>parseFloat(getComputedStyle(e).fontSize)*(e.matches('.way')?4.2:4)).map(name);
  out.send=reach($('#ask-send'));out.sentence=reach($('.sentence .word:not([hidden])'));out.teaser=!!seen($('#open-example'));
  out.first=reach($('#results .time strong'));out.rows=$$('#results .spot-card').filter(c=>{const r=c.querySelector('.spot-pick,span')?.getBoundingClientRect(),v=seen(c);return v&&r&&v.bottom>=r.bottom-1;}).length;
  // Map: every place within the limit on screen, its label whole and clear of other labels and of the buttons.
  const map=$('#map-sdk').getBoundingClientRect(),mapSeen=!!seen($('#map'));out.mapSeen=mapSeen;out.mapShare=mapSeen?map.width*map.height/(vw*vh):0;
  const faded=e=>{for(let p=e;p;p=p.parentElement)if(getComputedStyle(p).opacity==='0')return true;return false;};
  out.leak=mapSeen?[]:$$('#map-sdk *').filter(e=>e.getClientRects().length&&e.getBoundingClientRect().width>1&&getComputedStyle(e).visibility!=='hidden'&&!faded(e)).map(name);
  out.zoom=Number($('#map-sdk').dataset.zoom||0);
  const pins=$$('#map-sdk .pin').filter(()=>mapSeen).map(p=>{const r=p.getBoundingClientRect(),x=(r.left+r.right)/2,y=(r.top+r.bottom)/2,l=p.classList.contains('quiet')?null:p.querySelector('.pin-label').getBoundingClientRect();return {title:p.title,dim:p.classList.contains('dim'),sel:p.classList.contains('selected'),origin:p.classList.contains('origin'),x,y,l};});
  const inside=(x,y)=>x>=map.left&&x<=map.right&&y>=map.top&&y<=map.bottom;
  out.pins=pins.length;out.quiet=pins.filter(p=>!p.l&&!p.dim).map(p=>p.title);
  out.pinsOut=pins.filter(p=>!p.dim&&!inside(p.x,p.y)).map(p=>p.title);out.selected=pins.find(p=>p.sel)?.title||'';out.selectedIn=pins.filter(p=>p.sel||p.origin).every(p=>inside(p.x,p.y));
  const shown=pins.filter(p=>p.l&&inside(p.x,p.y)),tool=seen($('.map-toolbar'));
  out.labelCut=shown.filter(p=>p.l.left<map.left-1||p.l.right>map.right+1||p.l.top<map.top-1||p.l.bottom>map.bottom+1||tool&&inter(p.l,tool)).map(p=>p.title);
  out.labelClash=shown.flatMap((p,i)=>shown.slice(i+1).filter(q=>{const x=inter(p.l,q.l);return x&&x.right-x.left>2&&x.bottom-x.top>2;}).map(q=>`${p.title}×${q.title}`));
  const ruler=seen($('#ruler'));out.tickOut=ruler?$$('.tick span').filter(e=>{const r=e.getBoundingClientRect();return r.left<ruler.left-1||r.right>ruler.right+1||r.top<ruler.top-1||r.bottom>ruler.bottom+1;}).map(name):[];
  const toast=$('#feedback').textContent.trim()&&seen($('#feedback'));out.toast=toast&&inter(toast,$('#ask-send').getBoundingClientRect())?'盖住主按钮':'';
  return out;
}
function judge(state,m,h){
  const f=[],add=(check,seen)=>{const v=Array.isArray(seen)?[...new Set(seen)].slice(0,6).join('；'):seen;if(v)f.push([check,v]);};
  add('没有横向滚动',m.overflow>0?m.overflow+'px':'');add('文字不小于 11px',m.small);add('文字对比度够',m.pale);add('触屏按钮不低于 38px',m.low);add('触屏输入框 16px 起',m.zoomInput);
  add('文字没有被截断',m.cut);add('文字互不重叠',m.clash);add('时间、方式和顶栏不折行',m.broken);
  if(['home','origin'].includes(state)){add('主按钮不用滚动就能点',h<360?'':m.send);add('句子在眼前',m.sentence);}
  add('藏起来的地图不透出来',m.leak);
  if(state==='home')add('首屏能看到“看这个例子”',m.teaser||h<700?'':'看不到');
  if(['results','opened','saved-open'].includes(state)){
    if(state!=='opened'&&h>=360)add('第一行的时间在眼前',m.first);
    if(m.mapSeen){add('地图够大',m.mapShare<(m.stack?.22:.4)?Math.round(m.mapShare*100)+'%':'');add('地图缩放到位',m.zoom<5?`zoom ${m.zoom}`:'');add('选中的地方和出发地在地图里',m.selectedIn?'':m.selected);add('标签不出地图、不压按钮',m.labelCut);add('标签互不重叠',m.labelClash);}
    else add('结果页有地图','没有');
    add('时间轴的文字在框内',m.tickOut);
  }
  if(['results','saved-open'].includes(state)){add('上限内的地方都在地图里',m.pinsOut);add('地图上有地点',m.pins<2?m.pins+' 个':'');}
  return f;
}

async function runSize(size,browser){
  const {page,errors,close}=await launch(size,{browser}),fails=[];
  const snap=async state=>{await page.waitForTimeout(450);for(const [check,seen] of judge(state,await page.evaluate(measure,STACK_MQ),size.h))fails.push([state,check,seen]);if(shots)await page.screenshot({path:`${shots}/${size.name}-${state}.jpg`,type:'jpeg',quality:70});};
  const step=async(state,fn)=>{try{await fn();await snap(state);}catch(e){fails.push([state,'流程走得通',String(e.message).split('\n').slice(0,2).join(' ').slice(0,220)]);}};
  try{
    page.setDefaultTimeout(10000);await mockApi(page,'s6',{legDelay:350});await injectSession(page,['s2']);await page.goto(base);
    if(!await waitForMap(page))fails.push(['home','地图 25 秒内加载出来','没有']);
    await step('home',async()=>{});
    for(const w of ['days','hours','styles','mode','note'])await step('word-'+w,()=>page.locator(`[data-word="${w}"]`).click());
    await step('direct',async()=>{await page.locator('#direct > summary').click();});
    await step('about',()=>page.locator('#about-data').click());await page.locator('#close-data').click();
    await step('picking',async()=>{if(!await page.locator('#ask-mappick').isVisible())await page.locator('#origin-word').click();await page.locator('#ask-mappick').click();await page.locator('#pick-cancel').waitFor();});await page.locator('#pick-cancel').click();
    await step('origin',async()=>{await page.locator('#direct').evaluate(d=>{d.open=false;});await chooseCity(page);await page.locator('#side').evaluate(e=>{e.scrollTop=0;});});
    await step('searching',async()=>{await setPref(page,'hours','5');await search(page);await page.locator('#results .spot-card').first().waitFor();});
    await step('results',async()=>{await waitDone(page);await page.waitForTimeout(1200);});
    await step('opened',async()=>{await openHow(page,'杨柳青古镇');await page.waitForTimeout(900);});
    await step('next',async()=>{await page.locator('#next-round').scrollIntoViewIfNeeded();});
    await step('changed',async()=>{await page.locator('#side').evaluate(e=>{e.scrollTop=0;});await setPref(page,'hours','3');await page.locator('#ask-send',{hasText:'按新条件找'}).waitFor();});
    await step('saved',()=>page.locator('#show-saved').click());
    await step('saved-open',async()=>{await page.locator('.saved-row',{hasText:'广州'}).getByRole('button',{name:'重新打开'}).click();await page.waitForTimeout(1500);});
  }catch(e){fails.push(['?','流程走得通',String(e.message).split('\n').slice(0,2).join(' ')]);}
  for(const e of errors)fails.push(['*','页面不报错',e.slice(0,200)]);
  await close();return fails;
}

const browser=await chromium.launch(LAUNCH);let next=0,total=0;
await Promise.all(Array.from({length:Math.min(jobs,sizes.length)},async()=>{while(next<sizes.length){const s=sizes[next++],fails=await runSize(s,browser);total+=fails.length;
  console.log(`${fails.length?'✗':'✓'} ${s.name} ${s.w}×${s.h}`);for(const [state,check,seen] of fails)console.log(`   ${state}｜${check}｜${seen}`);}}));
await browser.close();
console.log(total?`\n版面检查失败 ${total} 条（${sizes.length} 种尺寸）`:`\n版面检查全部通过：${sizes.length} 种尺寸 × 15 个状态`);
process.exitCode=total?1:0;
