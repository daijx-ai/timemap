// Layout matrix: 26 window sizes × 8 states, all API calls mocked (harness.mjs). Not part of `npm test`.
// Usage: node test/e2e/matrix.mjs <url> [--sizes=390x844,844x390] [--shots=<dir>] [--json=<file>] [--jobs=3]
// Every failure prints size, state, check, measured value and the elements involved; exit code 1 if any.
import fs from 'node:fs';
import {chromium} from 'playwright';
import {SIZES,COMPACT_MQ,launch,mockApi,injectSession,waitForMap} from './harness.mjs';

const args=process.argv.slice(2),opt=k=>args.find(a=>a.startsWith(`--${k}=`))?.split('=').slice(1).join('=');
const base=(args.find(a=>!a.startsWith('--'))||'http://127.0.0.1:4317').replace(/\/$/,'')+'/';
const pick=opt('sizes')?.split(',');
const sizes=pick?SIZES.filter(s=>pick.includes(s.name)||pick.includes(`${s.w}x${s.h}`)):SIZES;
const shots=opt('shots'),jobs=Number(opt('jobs')||3);
if(shots)fs.mkdirSync(shots,{recursive:true});

// ---- in-page measurement (runs in the browser) ----
function measure({compactMq}){
  const vw=innerWidth,vh=innerHeight,$=s=>document.querySelector(s),$$=s=>[...document.querySelectorAll(s)];
  const R=r=>r&&[Math.round(r.left),Math.round(r.top),Math.round(r.right-r.left),Math.round(r.bottom-r.top)];
  const inter=(a,b)=>{if(!a||!b)return null;const l=Math.max(a.left,b.left),t=Math.max(a.top,b.top),r=Math.min(a.right,b.right),bt=Math.min(a.bottom,b.bottom);return r>l&&bt>t?{left:l,top:t,right:r,bottom:bt}:null;};
  const area=r=>r?(r.right-r.left)*(r.bottom-r.top):0;
  const view={left:0,top:0,right:vw,bottom:vh};
  // Visible part of an element: its box clipped by the viewport and every scrolling/clipping ancestor.
  const visRect=el=>{
    if(!el||!el.getClientRects().length)return null;const cs=getComputedStyle(el);if(cs.visibility==='hidden'||cs.display==='none')return null;
    let r=inter(el.getBoundingClientRect(),view);
    for(let p=el.parentElement;p&&r;p=p.parentElement){const s=getComputedStyle(p);if(s.display==='none')return null;if(s.overflowX!=='visible'||s.overflowY!=='visible')r=inter(r,p.getBoundingClientRect());}
    return r&&r.right-r.left>=1&&r.bottom-r.top>=1?r:null;
  };
  const hits=(el,x,y)=>{const h=document.elementFromPoint(x,y);return {ok:!!h&&(h===el||el.contains(h)),by:h?(h.id?'#'+h.id:h.tagName.toLowerCase()+(h.className&&typeof h.className==='string'?'.'+h.className.trim().split(/\s+/).join('.'):'')):'none',el:h};};
  const centerHit=el=>{const r=visRect(el);if(!r)return {visible:false};const c=hits(el,(r.left+r.right)/2,(r.top+r.bottom)/2);return {visible:true,rect:R(r),hit:c.ok,by:c.by};};
  const compact=matchMedia(compactMq).matches,drawer=matchMedia('(max-width:760px) and (min-height:501px), (max-width:760px) and (orientation:portrait)').matches;
  const out={vw,vh,compact,layout:compact?(drawer?'drawer':'side'):'desktop',coarse:matchMedia('(pointer:coarse)').matches,mapMode:$('#explore')?.classList.contains('map-mode')};
  out.hOverflow=document.documentElement.scrollWidth-vw;
  const header=$('.app-header')?.getBoundingClientRect();
  const planner=visRect($('#planner')),panel=visRect($('#result-section'));
  out.planner=R(planner);out.panel=R(panel);
  const pi=inter(planner,panel);out.plannerResultOverlap=pi?`${Math.round(pi.right-pi.left)}x${Math.round(pi.bottom-pi.top)}`:null;
  out.reopen=centerHit($('#open-results'));
  out.send=centerHit($('#ask-send'));
  out.editPrefs=centerHit($('#edit-prefs'));
  out.seeAll=centerHit($('#see-all'));out.seeAllExists=!!$('#see-all');
  out.tools=Object.fromEntries(['#zoom-in','#zoom-out','#map-fit'].map(s=>[s,centerHit($(s))]));
  // Cards: what part of each result card a visitor can actually see, inside the panel and not covered.
  const res=$('#results'),resVis=visRect(res);out.resultsVisibleHeight=resVis?Math.round(resVis.bottom-resVis.top):0;
  const cards=$$('#results .spot-card:not(.rejected)').slice(0,4).map(c=>{
    const r=c.getBoundingClientRect(),v=visRect(c),inside=!!v&&Math.abs(v.top-r.top)<1.5&&Math.abs(v.bottom-r.bottom)<1.5&&Math.abs(v.left-r.left)<1.5&&Math.abs(v.right-r.right)<1.5;
    const pts=[[r.left+14,r.top+4],[r.right-14,r.top+4],[r.left+14,r.bottom-4],[r.right-14,r.bottom-4]];
    const covered=pts.map(([x,y])=>hits(c,x,y)).filter(h=>!h.ok).map(h=>h.by);
    const strong=c.querySelector('.headline strong');let dur=false,durBy=null;
    if(strong){const sv=visRect(strong);if(sv){const h=hits(c,(sv.left+sv.right)/2,(sv.top+sv.bottom)/2);dur=h.ok;durBy=h.by;}else durBy='clipped';}
    return {name:(c.querySelector('h4,h3')?.innerText||'').trim(),rect:R(r),full:inside&&!covered.length,covered:[...new Set(covered)],duration:dur,durationBy:durBy};
  });
  out.cards=cards;out.fullCards=0;for(const c of cards){if(c.full)out.fullCards++;else break;}
  // Map: markers inside the visible map area, labels on top, zoom.
  const map=$('#map-sdk'),mr=map?.getBoundingClientRect();
  out.zoom=map?.dataset.zoom?Number(map.dataset.zoom):null;
  // Visible map area: below the header, outside the panels and every control drawn over the map.
  const obstacles=[panel,planner,...['.map-legend','.map-toolbar','#about-data','#map-progress','#open-results','#pick-banner'].map(s=>visRect($(s))),$('#feedback')?.textContent.trim()?visRect($('#feedback')):null].filter(Boolean);
  const top=Math.max(mr?mr.top:0,header?header.bottom:0);
  const inMap=(x,y)=>mr&&x>=mr.left&&x<=mr.right&&y>=top&&y<=Math.min(mr.bottom,vh)&&x>=0&&x<=vw&&!obstacles.some(o=>x>=o.left&&x<=o.right&&y>=o.top&&y<=o.bottom);
  out.pins=$$('#map-sdk .pin').map(p=>{const r=p.getBoundingClientRect(),x=(r.left+r.right)/2,y=(r.top+r.bottom)/2,h=hits(p,x,y);
    return {text:p.innerText.replace(/\s+/g,' ').trim(),origin:p.classList.contains('origin'),dim:p.classList.contains('dim'),collapsed:p.classList.contains('collapsed'),selected:p.classList.contains('selected'),center:[Math.round(x),Math.round(y)],inMap:inMap(x,y),clipped:!!mr&&(r.left<Math.max(mr.left,0)-1||r.right>Math.min(mr.right,vw)+1||[panel,planner].some(o=>o&&o.top<=r.top&&o.bottom>=r.bottom&&r.left<o.right-1&&r.right>o.left+1)),hit:h.ok||p.classList.contains('collapsed'),by:h.by,font:parseFloat(getComputedStyle(p).fontSize)};});
  out.mapVisibleFraction=mr&&mr.width*mr.height?Math.round((mr.width*mr.height-area(inter(mr,panel)))/(mr.width*mr.height)*100):null;
  // Text size: every visible text node's element, except AMap's own copyright line.
  const small=[];
  for(const e of $$('body *')){
    if(e.closest('.amap-copyright,.amap-logo,.amap-copyright-container'))continue;
    if(![...e.childNodes].some(n=>n.nodeType===3&&n.textContent.trim()))continue;
    const v=visRect(e);if(!v)continue;const f=parseFloat(getComputedStyle(e).fontSize);
    if(f<11)small.push(`${e.id?'#'+e.id:e.tagName.toLowerCase()+(typeof e.className==='string'&&e.className?'.'+e.className.trim().split(/\s+/)[0]:'')} ${f}px「${e.textContent.trim().slice(0,12)}」`);
  }
  out.smallText=[...new Set(small)].slice(0,12);
  // Contrast of the reading text that carries conditions and caveats.
  const rgb=s=>{const m=s.match(/rgba?\(([^)]+)\)/);if(!m)return null;const [r,g,b,a=1]=m[1].split(/[ ,/]+/).filter(Boolean).map(Number);return {r,g,b,a};};
  const lum=({r,g,b})=>{const f=v=>{v/=255;return v<=.03928?v/12.92:((v+.055)/1.055)**2.4;};return .2126*f(r)+.7152*f(g)+.0722*f(b);};
  const bgOf=el=>{let c={r:255,g:255,b:255};const stack=[];for(let p=el;p;p=p.parentElement){const b=rgb(getComputedStyle(p).backgroundColor);if(b&&b.a>0){stack.push(b);if(b.a>=1)break;}}for(const b of stack.reverse())c={r:b.r*b.a+c.r*(1-b.a),g:b.g*b.a+c.g*(1-b.a),b:b.b*b.a+c.b*(1-b.a)};return c;};
  out.contrast=[];
  for(const sel of ['#result-meta','.opt-note','.fineprint','.map-legend','.spot-sub'])for(const e of $$(sel)){
    if(!visRect(e)||!e.textContent.trim())continue;const fg=rgb(getComputedStyle(e).color),bg=bgOf(e);if(!fg)continue;
    const a=lum(fg),b=lum(bg),ratio=(Math.max(a,b)+.05)/(Math.min(a,b)+.05);out.contrast.push({sel,ratio:Math.round(ratio*100)/100,font:parseFloat(getComputedStyle(e).fontSize)});
  }
  // Pairs that must never cover each other.
  const pairs=[['.map-legend','#result-section'],['.map-legend','#next-round'],['#feedback','#result-section'],['#feedback','#next-round'],['#about-data','#result-section'],['.map-toolbar','#result-section'],['#map-progress','#result-section'],['#open-results','#planner'],['.map-legend','#planner']];
  out.overlaps=[];
  for(const [a,b] of pairs){const ea=$(a),eb=$(b);if(!ea||!eb||(a==='#feedback'&&!ea.textContent.trim()))continue;const i=inter(visRect(ea),visRect(eb));if(i&&i.right-i.left>2&&i.bottom-i.top>2)out.overlaps.push({pair:`${a} × ${b}`,size:`${Math.round(i.right-i.left)}x${Math.round(i.bottom-i.top)}`});}
  out.inputs=Object.fromEntries(['#ask-origin-input','#direct-input','#ask-input','.next-custom input'].map(s=>[s,$(s)?parseFloat(getComputedStyle($(s)).fontSize):null]));
  const brand=$('.brand'),nav=$('nav');
  out.header={brand:brand?Math.round(brand.getBoundingClientRect().height):null,nav:nav?Math.round(nav.getBoundingClientRect().height):null,
    wrapped:[...$$('.brand>span:last-child'),...$$('nav button span')].filter(s=>visRect(s)&&s.getClientRects().length>1).map(s=>s.textContent.trim())};
  // Sticky results heading on a scrolled panel: no card may show through the panel padding above or beside it
  // (integration 2026-12-10: a 2–14px strip of the scrolled cards showed above the heading on every scrolling layout).
  out.headingLeak=[];
  const ps=$('#result-section'),hd=ps?.querySelector('.results-heading');
  if(panel&&hd&&ps.scrollTop>8&&getComputedStyle(hd).position==='sticky'){
    const p=ps.getBoundingClientRect(),h=hd.getBoundingClientRect(),bl=parseFloat(getComputedStyle(ps).borderTopWidth)||0;
    const pts=[[h.left+24,p.top+bl+1],[(h.left+h.right)/2,p.top+bl+1],[h.right-24,Math.max(p.top+bl+1,h.top-1)],[h.left-1,(h.top+h.bottom)/2],[h.right+1,(h.top+h.bottom)/2]];
    for(const [x,y] of pts){if(y>=h.top&&x>=h.left&&x<=h.right)continue;const e=document.elementFromPoint(x,y);if(e?.closest('#results'))out.headingLeak.push(`${Math.round(x)},${Math.round(y)} ${e.closest('.spot-card')?.dataset.key||e.tagName.toLowerCase()}`);}
  }
  out.actions=$$('#results .spot-actions>button,#results .spot-actions details.how>summary').filter(visRect).map(b=>Math.round(b.getBoundingClientRect().height));
  return out;
}

// ---- thresholds (run in Node) ----
const RESULT_STATES=['C1','C2','D','F+','G'];
function judge(size,state,m,ctx){
  const f=[],add=(check,value,elements='')=>f.push({size:`${size.name} ${size.w}×${size.h}`,state,check,value:String(value),elements});
  if(m.hOverflow>0)add('a 横向溢出',`${m.hOverflow}px`,'document');
  if(m.compact&&m.plannerResultOverlap)add('b 条件栏和结果面板同时可见',`可见交集 ${m.plannerResultOverlap}`,'#planner × #result-section');
  if(state==='B'&&!(m.send.visible&&m.send.hit))add('g 选城后“找找能去哪”不用滚动就能看到',m.send.visible?`被 ${m.send.by} 挡住`:'不在可见区','#ask-send');
  if((m.compact||m.coarse)&&['B','C1'].includes(state))for(const [s,v] of Object.entries(m.inputs))if(v!=null&&v!==16)add('h 输入框字号 16px',`${v}px`,s);
  if(['E','F'].includes(state)){
    if(!(m.reopen.visible&&m.reopen.hit))add('b “返回上次结果”可见可点',m.reopen.visible?`中心被 ${m.reopen.by} 挡住`:'不可见','#open-results');
  }
  if(['E+','F+'].includes(state)){
    if(!m.panel)add('b 点“返回上次结果”后回到结果','结果面板不可见','#result-section');
    if(m.compact&&m.planner)add('b 点“返回上次结果”后条件栏隐藏',`条件栏仍可见 ${m.planner.join(',')}`,'#planner');
  }
  if(['C1','C2'].includes(state)){
    const key=`${size.w}x${size.h}`,first=m.cards[0];
    const card=first?`${first.name} ${first.rect?.join(',')}；#results 可见高度 ${m.resultsVisibleHeight}px`:`没有卡片；#results 可见高度 ${m.resultsVisibleHeight}px`;
    const need=['320x568','360x640','568x320','667x375','844x390','932x430'].includes(key)?'duration':size.h>=664&&size.h>size.w?'full':size.w>=1440&&size.h>=900?2:1;
    if(need==='duration'&&!first?.duration)add('c 第一张卡的大字时长可见',`不可见（${first?.durationBy||'无'}）`,card);
    if(need==='full'&&!first?.full)add('c 第一张卡（含按钮）完整可见',first?`不完整，遮挡：${first.covered.join('、')||'超出面板'}`:'没有卡片',card);
    if(typeof need==='number'&&m.fullCards<need)add(`c 至少 ${need} 张完整卡`,`${m.fullCards} 张`,card);
    const min=m.layout==='side'?45:m.layout==='desktop'?35:null;
    if(min!=null&&(m.mapVisibleFraction??0)<min)add(`e 地图可见比例 ≥${min}%`,`${m.mapVisibleFraction}%`,`#map-sdk × #result-section ${m.panel?.join(',')}`);
  }
  if(['C1','C2','D','G'].includes(state)){
    if(m.zoom==null||m.zoom<5)add('d 地图缩放 ≥5',m.zoom,'#map-sdk');
    const need=m.pins.filter(p=>!p.dim),out=need.filter(p=>!p.inMap);
    if(out.length)add('d 出发点和上限内的点在可见地图区内',`${need.length-out.length}/${need.length} 在可见区`,out.map(p=>`${p.text||'·'}@${p.center}`).join('；'));
    // A full label's centre must be the label itself; a label shrunk to a dot may sit under others, never on top of
    // a time (live 2026-12-10, 390 wide: 周庄's dot covered 同里's "1小时41分").
    // The whole label, not just its centre, stays on screen and off a side panel (Codex acceptance 2026-12-11: "清西陵
    // 2小时54分" began at -31px on 320–412 wide phones; recheck: its left end sat 11px under the results panel).
    const cut=need.filter(p=>p.inMap&&!p.collapsed&&p.clipped);
    if(cut.length)add('d 上限内的标签整段在屏幕内且不在侧栏下',`${cut.length} 个被切`,cut.map(p=>`${p.text}@${p.center}`).join('；'));
    const bad=m.pins.filter(p=>p.inMap&&!p.hit);
    if(bad.length)add('d 标签没被压住',`${bad.length} 个被压住`,bad.map(p=>`${p.text||'·'} 被 ${p.by}`).join('；'));
    if(!m.compact)for(const [s,t] of Object.entries(m.tools))if(!(t.visible&&t.hit))add('f 缩放和“显示全部地点”可点',t.visible?`中心被 ${t.by} 挡住`:'不可见',s);
  }
  if(RESULT_STATES.includes(state)){
    if(m.smallText.length)add('i 可见文字不小于 11px',m.smallText.length+' 处',m.smallText.join('；'));
    for(const c of m.contrast)if(c.ratio<4.5)add('i 对比度 ≥4.5:1',`${c.ratio}:1（${c.font}px）`,c.sel);
    for(const o of m.overlaps)add('i 浮层互不遮挡',`交集 ${o.size}`,o.pair);
    if(m.headingLeak.length)add('i 吸顶标题上方和两侧不透出卡片',`${m.headingLeak.length} 处`,m.headingLeak.join('；'));
  }
  if(state==='C1'&&m.coarse)for(const h of m.actions)if(h<38){add('j 卡片按钮高度 ≥38px',`${h}px`,'.spot-actions');break;}
  if(state==='C1'&&size.w===320&&size.h===568){
    if(m.header.brand>38||m.header.nav>38)add('j 顶栏不超过 38px',`品牌 ${m.header.brand}px，导航 ${m.header.nav}px`,'.brand / nav');
    if(m.header.wrapped.length)add('j 品牌名和导航不折行','折行',m.header.wrapped.join('、'));
  }
  if(state==='G'&&ctx.allPins!=null){
    const n=m.pins.filter(p=>!p.origin).length;
    if(n!==ctx.allPins)add('f 点“看全部”后标记恢复',`${n}/${ctx.allPins} 个`,'#map-sdk .pin');
  }
  return f;
}

async function runSize(size,browser){
  const row={size:`${size.w}x${size.h}`,name:size.name,states:{},failures:[],errors:[]};
  const {page,errors,close}=await launch(size,{browser});
  const fails=row.failures,ctx={};
  const snap=async(state)=>{const m=await page.evaluate(measure,{compactMq:COMPACT_MQ});row.states[state]=m;fails.push(...judge(size,state,m,ctx));if(shots&&!state.endsWith('+'))await page.screenshot({path:`${shots}/${size.name}-${size.w}x${size.h}-${state}.jpg`,type:'jpeg',quality:60});return m;};
  const flowFail=(state,e)=>fails.push({size:`${size.name} ${size.w}×${size.h}`,state,check:'a 流程能走通',value:String(e.message||e).split('\n').slice(0,3).join(' ').slice(0,260),elements:''});
  const step=async(state,fn)=>{try{await fn();}catch(e){flowFail(state,e);}};
  const click=(sel,timeout=5000)=>page.locator(sel).first().click({timeout});
  try{
    await mockApi(page,'s6');await injectSession(page,['s2']);
    await page.goto(base);
    if(!await waitForMap(page))flowFail('A',new Error('交互地图 25 秒内没有加载出来'));
    await page.waitForTimeout(600);await snap('A');
    await step('B',async()=>{await click('[data-city="北京"]');await page.waitForSelector('#origin-chosen:not([hidden])',{timeout:8000});await page.waitForTimeout(500);await snap('B');});
    await step('C1',async()=>{await click('#ask-send');await page.waitForSelector('#ask-log > p.done, #ask-log > p.error',{state:'attached',timeout:40000});await page.waitForTimeout(1800);await snap('C1');});
    // A returning visitor: fresh page, then 查过的 → 重新打开 another city's saved result.
    await step('C2',async()=>{await page.reload();await waitForMap(page);await page.waitForTimeout(600);await click('#show-saved');await page.waitForSelector('.saved-row',{timeout:5000});
      await page.locator('.saved-row',{hasText:'广州'}).getByRole('button',{name:'重新打开'}).click({timeout:5000});await page.waitForTimeout(1800);const m=await snap('C2');ctx.allPins=m.pins.filter(p=>!p.origin).length;});
    await step('D',async()=>{await click('#results .spot-card:not(.rejected) .spot-actions details.how > summary');await page.waitForSelector('.return-slot .how-title, .return-slot .warning',{timeout:8000,state:'attached'}).catch(()=>{});await page.waitForTimeout(1500);await snap('D');});
    if(row.states.D?.compact)await step('E',async()=>{
      if(!(await page.locator('#edit-prefs').isVisible()))throw new Error('紧凑布局下“改条件”按钮不可见');
      await click('#edit-prefs');await page.waitForTimeout(700);await snap('E');await click('#open-results');await page.waitForTimeout(1500);await snap('E+');});
    await step('F',async()=>{await click('#close-results');await page.waitForTimeout(700);await snap('F');await click('#open-results');await page.waitForTimeout(1800);await snap('F+');});
    // G: with one place selected (the route of the card opened in D may still be shown), 看全部 brings every place back.
    await step('G',async()=>{
      if(!(await page.locator('#see-all').isVisible().catch(()=>false))){
        const pickBtn=page.locator('#results .spot-card:not(.rejected) .spot-pick').first();
        if(await pickBtn.count())await pickBtn.click({timeout:5000});else await click('#results .spot-card:not(.rejected) .thumb');
        await page.waitForTimeout(1200);
      }
      if(!(await page.locator('#see-all').count()))throw new Error('没有“看全部”按钮（#see-all）');
      await click('#see-all',4000);await page.waitForTimeout(1800);await snap('G');});
  }catch(e){flowFail('?',e);}
  row.errors=errors;for(const e of errors)fails.push({size:`${size.name} ${size.w}×${size.h}`,state:'*',check:'a 页面脚本报错',value:e.slice(0,200),elements:''});
  await close();return row;
}

const browser=await chromium.launch(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{});
const rows=[];let next=0;
await Promise.all(Array.from({length:Math.min(jobs,sizes.length)},async()=>{while(next<sizes.length){const s=sizes[next++];const row=await runSize(s,browser);rows.push(row);
  const st=row.states,brief=k=>st[k]?`${k}:${st[k].layout}${st[k].mapMode?'/map':''} 卡${st[k].fullCards}/${st[k].cards.length} 表${st[k].resultsVisibleHeight} 图${st[k].mapVisibleFraction??'-'}% z${st[k].zoom} 点${st[k].pins.filter(p=>p.inMap&&p.hit).length}/${st[k].pins.length}`:'';
  console.log(`${row.failures.length?'✗':'✓'} ${s.name} ${s.w}×${s.h}  ${['C1','C2'].map(brief).join('  ')}  失败 ${row.failures.length}`);}}));
await browser.close();
rows.sort((a,b)=>sizes.findIndex(s=>s.name===a.name)-sizes.findIndex(s=>s.name===b.name));
const all=rows.flatMap(r=>r.failures);
if(all.length){console.log(`\n失败 ${all.length} 条（尺寸 | 状态 | 检查项 | 实测 | 相关元素）：`);for(const x of all)console.log(`✗ ${x.size} | ${x.state} | ${x.check} | ${x.value} | ${x.elements}`);}
else console.log(`\n全部通过：${rows.length} 个尺寸 × 8 个状态。`);
if(opt('json'))fs.writeFileSync(opt('json'),JSON.stringify(rows,null,1));
process.exitCode=all.length?1:0;
