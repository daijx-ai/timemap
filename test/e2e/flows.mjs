// Interaction checks for results, cards and saved sessions, on every window size in harness.SIZES.
// All /api calls are answered from fixtures (harness.mockApi), so a run spends no AMap web-service or DeepSeek quota.
// The interactive map still loads from AMap as in matrix.mjs; --no-map blocks it (the page then shows its
// "map failed" notice, which on some layouts sits over buttons, so use it only for quick logic runs).
//   node test/e2e/flows.mjs [baseUrl] [--size iphone14,mac-1440] [--flow main,limit,reopen,direct,midway] [--no-map] [--jobs 3]
// Exit code 1 when any check fails; each failure names the size, the flow, the check and what was seen.
import {SIZES,COMPACT_MQ,launch,mockApi,injectSession,loadScenario} from './harness.mjs';
import {chromium} from 'playwright';

const args=process.argv.slice(2),opt=k=>{const i=args.indexOf(k);return i>=0?args[i+1]:null;};
const base=(args.find(a=>/^https?:/.test(a))||'http://127.0.0.1:4317').replace(/\/$/,'');
const sizes=opt('--size')?SIZES.filter(s=>opt('--size').split(',').includes(s.name)):SIZES;
const jobs=Number(opt('--jobs')||3),withMap=!args.includes('--no-map');
const STYLE_WORDS=['经典名胜','古镇水乡','名山看海','寺庙石窟','逛吃老街','博物馆'];
const DAYS_LABEL={day:'当天往返',weekend:'周末两天',short:'3–4 天',long:'5–7 天'},MODE_LABEL={any:'高铁和自驾都看',rail:'优先高铁',drive:'优先自驾'},STYLE_LABEL={classic:'经典名胜',town:'古镇水乡',nature:'名山看海',temple:'寺庙石窟',food:'逛吃老街',museum:'博物馆'};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
// "约 3小时1分" -> 181; the "另留 10 分钟换乘" allowance is added by the caller.
const minutes=t=>{const m=String(t).match(/(?:(\d+)小时)?(\d+)分(?!钟)/);return m?Number(m[1]||0)*60+Number(m[2]):null;};

async function open(size,scenario,mockOptions={},{session}={}){
  const run=await launch(size,{browser:shared});run.page.setDefaultTimeout(12000);
  if(!withMap)await run.page.route(/webapi\.amap\.com|restapi\.amap\.com|vdata\.amap\.com/,r=>r.abort());
  if(session)await injectSession(run.page,session);
  run.calls=await mockApi(run.page,scenario,mockOptions);
  await run.page.goto(base+'/',{waitUntil:'domcontentloaded'});
  await run.page.waitForFunction(()=>document.querySelector('#saved-count')!=null&&document.querySelector('.style-card [data-examples]')?.textContent.length>0);
  return run;
}
async function chooseCity(page,city='北京'){await page.locator(`[data-city="${city}"]`).click();await page.waitForSelector('#origin-chosen:not([hidden])');}
async function waitRound(page,n){
  await page.waitForFunction(n=>{const m=document.querySelector('#result-meta')?.textContent||'';const box=document.querySelector('#next-round');return m.includes(`第 ${n} 轮`)&&box&&!box.hidden&&!document.querySelector('#ask-form.busy');},n,{timeout:30000});
}
// Which group a card sits in: "over" inside the folded group, otherwise the ring title above it.
const groupOf=(page,key)=>page.evaluate(key=>{const card=[...document.querySelectorAll('#results .spot-card')].find(c=>c.dataset.key===key);if(!card)return null;if(card.closest('details.over-group'))return 'over';
  let el=card.previousElementSibling;while(el&&!el.matches('h3.ring-title'))el=el.previousElementSibling;return el?el.firstChild?.nextSibling?.textContent||el.textContent:'(no group)';},key);
// Sum of the outbound rows of a card's "怎么去" against the card's big time.
async function outboundCheck(page,key){
  return page.evaluate(key=>{const card=[...document.querySelectorAll('#results .spot-card')].find(c=>c.dataset.key===key);
    return {card:card.querySelector('.headline strong')?.textContent||'',rows:[...card.querySelectorAll('details.how .how-body > .journey > .leg')].map(r=>r.innerText.replace(/\s+/g,' '))};},key);
}
function sumRows(rows){let total=0;for(const r of rows){const m=minutes(r);if(m==null)return null;total+=m+(/另留 10 分钟/.test(r)?10:0);}return total;}
async function clickByText(locator,text){await locator.filter({hasText:text}).first().click();}

let shared;const failures=[],passes=[];
function check(size,flow,name,ok,seen){(ok?passes:failures).push({size:size.name,flow,check:name,seen:ok?undefined:seen});}

const FLOWS={
  // s6: Beijing, classic+town → food first, prefer rail, 3 hours, two rounds.
  async main(size){
    const run=await open(size,'s6'),{page,calls}=run,c=(n,ok,seen)=>check(size,'main',n,ok,seen);
    try{
      await chooseCity(page);
      await page.locator('.style-card[data-style="food"]').click();
      const p1=await page.textContent('#prefs-preview');
      c('c 第一次点逛吃老街是替换默认',/· 逛吃老街$/.test(p1),p1);
      await page.locator('.style-card[data-style="classic"]').click();
      const p2=await page.textContent('#prefs-preview');
      c('c 再点经典名胜是叠加',/· 逛吃老街、经典名胜$/.test(p2),p2);
      await page.locator('[data-group="mode"] button[data-v="rail"]').click();
      await page.locator('#ask-send').click();
      await waitRound(page,1);
      const r1=await page.evaluate(()=>{
        const cards=[...document.querySelectorAll('#results .spot-card')].map(card=>{let el=card.previousElementSibling;while(el&&!el.matches('h3.ring-title'))el=el.previousElementSibling;return {key:card.dataset.key,over:!!card.closest('details.over-group'),ring:el?.className||'',headline:card.querySelector('.headline')?.innerText.replace(/\s+/g,' ')||''};});
        return {cards,titles:[...document.querySelectorAll('#results h3, #results details.over-group > summary')].map(e=>e.textContent),summary:document.querySelector('.summary-line')?.textContent||'',overOpen:document.querySelector('#results details.over-group')?.open,hasOver:!!document.querySelector('#results details.over-group')};
      });
      const within=r1.cards.filter(x=>!x.over&&/ring-[123]\b/.test(x.ring));
      c('a 至少 3 张卡在 3 小时内',within.length>=3,r1.cards.map(x=>`${x.key}:${x.over?'over':x.ring}`).join(' | '));
      c('a 没有“约 9小时8分 公共交通”这类大字',!r1.cards.some(x=>/9小时8分|8小时38分/.test(x.headline)||/约 \S+ 公共交通$/.test(x.headline)),r1.cards.map(x=>x.headline).join(' | '));
      c('a 组标题和总结不出现“反差强”',![...r1.titles,r1.summary].some(t=>t.includes('反差强')),[...r1.titles,r1.summary].join(' | '));
      c('b 超时组默认折叠',r1.hasOver&&r1.overOpen===false,`hasOver=${r1.hasOver} open=${r1.overOpen}`);
      // g: an open "怎么去" survives "喜欢这类".
      const first=page.locator('#results .spot-card[data-key="杨柳青古镇"]');
      await first.locator('details.how > summary').click();
      await page.waitForFunction(()=>/返程/.test(document.querySelector('#results .spot-card[data-key="杨柳青古镇"] .return-slot')?.textContent||''),null,{timeout:10000}).catch(()=>{});
      await first.locator('[data-act="like"]').click();
      const g=await first.evaluate(card=>({open:card.querySelector('details.how')?.open,text:card.querySelector('[data-act="like"]')?.textContent,pressed:card.querySelector('[data-act="like"]')?.getAttribute('aria-pressed')}));
      c('g 点“喜欢这类”后明细仍展开、按钮变“已喜欢这类”',g.open===true&&g.text==='已喜欢这类'&&g.pressed==='true',JSON.stringify(g));
      // i: rows add up to the card's time; none of the old wording.
      const o=await outboundCheck(page,'杨柳青古镇'),sum=sumRows(o.rows),card=minutes(o.card);
      c('i 杨柳青明细之和等于卡片时长',sum!=null&&card!=null&&Math.abs(sum-card)<=1,`card=${o.card} rows=${o.rows.join(' / ')}`);
      const text=await page.innerText('#results');
      c('i 没有“坐高铁/火车到”“终点”“不分仓位级别”',!/坐高铁\/火车到|终点|不分仓位级别/.test(text),text.match(/.{0,20}(坐高铁\/火车到|终点|不分仓位级别).{0,20}/)?.[0]);
      // f: a card turned down stays in its group after closing and reopening the results.
      const before=await groupOf(page,'清西陵');
      await page.locator('#results .spot-card[data-key="清西陵"] [data-act="reject"]').click();
      await page.locator('#close-results').click();
      await page.locator('#open-results').click();
      const after=await groupOf(page,'清西陵'),rejectedText=await page.locator('#results .spot-card[data-key="清西陵"]').innerText();
      c('f “不想去”的卡关掉再打开仍在原组',before&&before===after&&/不再推荐 清西陵/.test(rejectedText),`before=${before} after=${after} text=${rejectedText}`);
      // f: "换一批" with an empty box still asks for a new batch.
      await page.locator('#next-round input').fill('');
      await page.locator('#next-round .next-custom button[type="submit"]').click();
      await waitRound(page,2);
      const plan2=calls.plan[1];
      c('f 空输入点“换一批”发出 /api/ask/plan',calls.plan.length===2,`plan calls=${calls.plan.length}`);
      c('f 第二轮请求带上“不想去”的地点对象',plan2?.round?.rejected?.some(p=>p.name==='清西陵'&&p.location)&&plan2.round.liked.some(p=>p.name==='杨柳青古镇')&&Array.isArray(plan2.round.lastRound),JSON.stringify(plan2?.round).slice(0,300));
      // b: every round-2 place is over 3 hours; the fixes re-group locally without a request. Only a looser condition
      // that brings a place back within the limit is offered. "改成都看看" never does (pickMode already gives way from a
      // preferred mode to any way that fits), so here it would be a dead end and must not appear (integration decision,
      // replacing the original "出现“改成都看看”" check).
      const n0=calls.all.length,actions=await page.locator('#results .no-fit-actions button').allTextContents();
      c('b 全部超时时不出现无效的“改成都看看”',!actions.includes('改成都看看'),actions.join(' | '));
      const wider=await page.locator('#results .no-fit-actions button').allTextContents();
      if(wider.some(t=>t.startsWith('单程放宽到'))){
        await clickByText(page.locator('#results .no-fit-actions button'),'单程放宽到');await sleep(400);
        const st=await page.evaluate(()=>({preview:document.querySelector('#prefs-preview').textContent,hours:document.querySelector('[data-group="hours"] [aria-pressed="true"]')?.dataset.v,rings:[...document.querySelectorAll('#results h3.ring-title')].map(h=>h.textContent)}));
        c('b “单程放宽到 4 小时”本地重新分组',calls.all.length===n0&&st.hours==='4'&&st.preview.includes('单程 4 小时内')&&st.rings.some(t=>t.startsWith('3–4 小时')),`requests +${calls.all.length-n0} ${JSON.stringify(st)}`);
      }else c('b 出现“单程放宽到 4 小时”',false,wider.join(' | '));
      check(size,'main','无页面报错',!run.errors.length,run.errors.join(' | '));
    }finally{await run.close();}
  },
  // h + i: the third /api/leg is rate limited; Yangliuqing is made slow by car so the rail breakdown is shown.
  async limit(size){
    let t429=0;
    const run=await open(size,'s6',{handlers:{leg:async(body,n,fb)=>{
      if(n===0){await sleep(100);const leg=fb.json.leg;return {leg:{...leg,drive:{...leg.drive,seconds:12000,rawSeconds:12000}}};}
      if(n===1){await sleep(900);return undefined;}
      if(n===2){t429=Date.now();return {status:429,json:{error:{code:'RATE_LIMITED',message:'操作太频繁了，请稍等一分钟再试。'}}};}
      return undefined;}}}),{page,calls}=run,c=(n,ok,seen)=>check(size,'limit',n,ok,seen);
    try{
      await chooseCity(page);
      await page.locator('[data-group="mode"] button[data-v="rail"]').click();
      await page.locator('#ask-send').click();
      await waitRound(page,1);await sleep(1200);
      const st=await page.evaluate(()=>({spinning:[...document.querySelectorAll('#results .spot-card')].filter(c=>c.classList.contains('loading')&&/正在用高德查时间|排队中/.test(c.textContent)).map(c=>c.dataset.key),
        next:!document.querySelector('#next-round').hidden,log:document.querySelector('#ask-log')?.textContent||'',saved:JSON.parse(localStorage.getItem('timemap.sessions')||'[]')}));
      c('h 没有一直转圈的卡',!st.spinning.length,st.spinning.join(','));
      c('h 出现“再推一批”区域',st.next,'#next-round hidden');
      const stuck=st.saved.flatMap(s=>s.rounds.flatMap(r=>r.spots.filter(x=>x.status==='pending'||x.status==='active').map(x=>x.spot.name)));
      c('h 保存的会话没有 pending/active',st.saved.length===1&&!stuck.length,`saved=${st.saved.length} stuck=${stuck}`);
      c('h 429 之后不再发 /api/leg',t429>0&&calls.leg.length===3,`leg calls=${calls.leg.length}`);
      c('h 提示有几个没来得及查',/没来得及查/.test(st.log),st.log);
      // i: Yangliuqing now goes by rail (both ways over 3 hours) and sits in the folded group.
      await page.locator('#results details.over-group > summary').click();
      await page.locator('#results .spot-card[data-key="杨柳青古镇"] details.how > summary').click();
      const o=await outboundCheck(page,'杨柳青古镇'),sum=sumRows(o.rows),card=minutes(o.card);
      c('i 高铁明细各行之和等于卡片时长',o.rows.length>=4&&sum!=null&&Math.abs(sum-card)<=1,`card=${o.card} sum=${sum} rows=${o.rows.join(' / ')}`);
      c('i 高铁明细拆出市内、候车、车次、打车',/市内到/.test(o.rows[0])&&/候车/.test(o.rows[1])&&/G17/.test(o.rows[2])&&/打车到景区/.test(o.rows[3]),o.rows.join(' / '));
      const text=await page.innerText('#results');
      c('i 没有“坐高铁/火车到”“终点”“不分仓位级别”',!/坐高铁\/火车到|终点|不分仓位级别/.test(text),text.match(/.{0,20}(坐高铁\/火车到|终点|不分仓位级别).{0,20}/)?.[0]);
      check(size,'limit','无页面报错',!run.errors.length,run.errors.join(' | '));
    }finally{await run.close();}
  },
  // d: reopening a Guangzhou result while the form says Beijing + rail.
  async reopen(size){
    const s2=loadScenario('s2').session,run=await open(size,'s6',{},{session:s2}),{page}=run,c=(n,ok,seen)=>check(size,'reopen',n,ok,seen);
    try{
      await chooseCity(page);
      await page.locator('[data-group="mode"] button[data-v="rail"]').click();
      await page.locator('#show-saved').click();
      await page.locator('#saved-list .saved-row').filter({hasText:`从${s2.origin.name}出发`}).locator('button',{hasText:'重新打开'}).click();
      await page.waitForSelector('#result-section:not([hidden])');
      const p=s2.prefs,want=`从${s2.origin.name}出发 · ${DAYS_LABEL[p.days]} · 单程 ${p.hours} 小时内 · ${MODE_LABEL[p.mode]} · ${p.styles.map(x=>STYLE_LABEL[x]).join('、')}`;
      const st=await page.evaluate(q=>({preview:document.querySelector('#prefs-preview').textContent,origin:document.querySelector('#origin-chosen-name').textContent,compact:matchMedia(q).matches,mapMode:document.querySelector('#explore').classList.contains('map-mode'),title:document.querySelector('#results-title').textContent}),COMPACT_MQ);
      c('d 左栏出发地和条件与打开的会话一致',st.preview===want&&st.origin===s2.origin.name,`${st.preview} ≠ ${want}`);
      c('d 紧凑尺寸进入 map-mode',!st.compact||st.mapMode,`compact=${st.compact} map-mode=${st.mapMode}`);
      check(size,'reopen','无页面报错',!run.errors.length,run.errors.join(' | '));
    }finally{await run.close();}
  },
  // e: "已经想好去哪" → 古北水镇.
  async direct(size){
    const run=await open(size,'direct'),{page}=run,c=(n,ok,seen)=>check(size,'direct',n,ok,seen);
    try{
      await chooseCity(page);
      await page.locator('#direct > summary').click();
      await page.locator('#direct-input').fill(loadScenario('direct').search.q);
      await page.locator('#direct-results button').first().click();
      await page.waitForSelector('#results .spot-card .spot-actions',{timeout:15000});
      const st=await page.evaluate(()=>({meta:document.querySelector('#result-meta').textContent,summary:document.querySelectorAll('#results .summary-line').length,
        actions:[...document.querySelectorAll('#results .spot-actions > button, #results .spot-actions > details > summary')].map(e=>e.textContent.trim())}));
      c('e 标题下没有风格词也没有“轮”',!STYLE_WORDS.some(w=>st.meta.includes(w))&&!st.meta.includes('轮'),st.meta);
      c('e 没有一句话总结',st.summary===0,`summary-line ×${st.summary}`);
      c('e 卡片操作只有“怎么去”',st.actions.length===1&&st.actions[0]==='怎么去',st.actions.join(' | '));
      check(size,'direct','无页面报错',!run.errors.length,run.errors.join(' | '));
    }finally{await run.close();}
  },
  // j: liking a card while the round is still running, then reloading, must not save a half-checked session.
  async midway(size){
    const run=await open(size,'s6',{legDelay:700}),{page}=run,c=(n,ok,seen)=>check(size,'midway',n,ok,seen);
    try{
      await chooseCity(page);
      await page.locator('#ask-send').click();
      await page.locator('#results .spot-card [data-act="like"]').first().click({timeout:15000});
      const busy=await page.evaluate(()=>document.querySelector('#ask-form').classList.contains('busy'));
      await page.reload({waitUntil:'domcontentloaded'});
      await page.waitForFunction(()=>document.querySelector('#saved-count')!=null);
      await page.locator('#show-saved').click();
      const st=await page.evaluate(()=>({rows:document.querySelectorAll('#saved-list .saved-row').length,count:document.querySelector('#saved-count').textContent}));
      c('j 查询中点“喜欢”后刷新，“查过的”里没有没查完的会话',busy&&st.rows===0&&st.count==='0',`clicked while busy=${busy} rows=${st.rows}`);
      check(size,'midway','无页面报错',!run.errors.length,run.errors.join(' | '));
    }finally{await run.close();}
  },
};

const flows=opt('--flow')?opt('--flow').split(','):Object.keys(FLOWS);
shared=await chromium.launch(process.env.CHROME_PATH?{executablePath:process.env.CHROME_PATH}:{});
const queue=sizes.flatMap(size=>flows.map(f=>({size,f})));
await Promise.all(Array.from({length:Math.max(1,jobs)},async()=>{for(let t;(t=queue.shift());){
  try{await FLOWS[t.f](t.size);}catch(e){check(t.size,t.f,'流程跑完',false,String(e.message||e).split('\n').filter(l=>/Timeout|waiting for|intercepts|Error|expected/i.test(l)).slice(0,3).join(' ⏎ ').replace(/\s+/g,' '));}
}}));
await shared.close();
for(const f of failures)console.log(`FAIL ${f.size} · ${f.flow} · ${f.check} · 实测：${f.seen}`);
console.log(`flows: ${passes.length} passed, ${failures.length} failed (${sizes.length} sizes × ${flows.length} flows)`);
process.exitCode=failures.length?1:0;
