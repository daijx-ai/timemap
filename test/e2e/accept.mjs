// User-path acceptance for 时间地图. Not part of `npm test` (needs a browser; the map loads from AMap).
// Usage: node test/e2e/accept.mjs <url> <tag> <width> <height>
// API answers come from test/e2e/fixtures (harness.mjs, scenario s6) unless LIVE=1, which uses the real providers
// (about 25 AMap/DeepSeek requests per run).
// Prints a JSON report; `fit` must be empty (regression 2026-12-10: a long origin address widened the planner).
import {chromium} from 'playwright';
import fs from 'node:fs';
import {fitCheck} from './fitcheck.mjs';
import {mockApi} from './harness.mjs';
const live=process.env.LIVE==='1';
// Uses an installed Playwright Chromium when present; set CHROME_PATH to override.
const path=process.env.CHROME_PATH||undefined;
const [url,tag,w,h]=process.argv.slice(2);const mobile=+w<=760;
const b=await chromium.launch(path?{executablePath:path}:{});
const ctx=await b.newContext({viewport:{width:+w,height:+h},isMobile:mobile,hasTouch:mobile});
const p=await ctx.newPage();const errs=[];p.on('pageerror',e=>errs.push(e.message));
const calls=live?null:await mockApi(p,'s6');
const R={};R.fit=[];const fit=async label=>{const bad=await p.evaluate(fitCheck);if(bad.length)R.fit.push(label+': '+bad.join('; '));};fs.mkdirSync('e2e-shots',{recursive:true});const shot=n=>p.screenshot({path:`e2e-shots/${tag}-${n}.png`});const vis=sel=>p.isVisible(sel);
await p.goto(url);await p.waitForTimeout(4000);
R.A_sendDisabled=await p.isDisabled('#ask-send');R.A_sendNeedsOrigin=await p.$eval('#ask-send',b=>b.classList.contains('need-origin'));R.A_hint=await p.textContent('#ask-hint');await shot('1-start');await fit('start');
// B: location permission denied
await p.click('#ask-locate');await p.waitForSelector('#origin-alert:not([hidden])',{timeout:15000});R.B_alert=(await p.textContent('#origin-alert')).slice(0,40);R.B_focus=await p.evaluate(()=>document.activeElement?.id);await shot('2-denied');await fit('denied');
// C: type to search
await p.fill('#ask-origin-input',live?'北京南站':'古北水镇');await p.waitForSelector('#ask-origin-results button',{timeout:8000});R.C_results=await p.$$eval('#ask-origin-results button',x=>x.length);await shot('3-search');
await p.click('#ask-origin-results button');await p.waitForSelector('#origin-chosen:not([hidden])',{timeout:8000});R.C_chosen=await p.textContent('#origin-chosen-name');R.C_sendEnabled=!(await p.isDisabled('#ask-send'));await shot('4-chosen');await fit('chosen-search');
// D: change, then city chip
await p.click('#origin-change');R.D_pickBack=await vis('#ask-locate');await p.click('[data-city="上海"]');await p.waitForSelector('#origin-chosen:not([hidden])');R.D_city=await p.textContent('#origin-chosen-name');await fit('city-shanghai');
// E: map pick
await p.click('#origin-change');await p.click('#ask-mappick');await p.waitForSelector('#pick-banner:not([hidden])');R.E_banner=await vis('#pick-banner');R.E_sheetHidden=mobile?!(await vis('#planner')):'n/a';await shot('5-picking');
const box=await p.$('#map-sdk').then(e=>e.boundingBox());await p.mouse.click(box.x+box.width/2,box.y+box.height/2);await p.waitForSelector('#origin-chosen:not([hidden])',{timeout:10000,state:'attached'});await p.waitForTimeout(800);
R.E_chosen=await p.textContent('#origin-chosen-name');await fit('map-pick');R.E_bannerGone=!(await vis('#pick-banner'));R.E_sheetBack=await vis('#planner');
// back to a known origin for the query
for(const c of ['杭州','广州','深圳','成都','北京']){await p.click('#origin-change');await p.click(`[data-city="${c}"]`);await p.waitForSelector('#origin-chosen:not([hidden])');await p.waitForTimeout(300);await fit('city-'+c);if(c==='杭州')R.D_examplesHangzhou=await p.$$eval('.style-card [data-examples]',x=>x.map(e=>e.textContent).join(' / '));}
await p.click('[data-group="days"] [data-v="long"]');R.D_longHours=await p.$eval('[data-group="hours"] [aria-pressed="true"]',e=>e.dataset.v);await p.click('[data-group="days"] [data-v="weekend"]');R.D_weekendHours=await p.$eval('[data-group="hours"] [aria-pressed="true"]',e=>e.dataset.v);R.D_preview=await p.textContent('#prefs-preview');
// F: preferences and the first round
await p.click('.style-card[data-style="town"]');R.F_styles=await p.$$eval('.style-card[aria-pressed="true"]',x=>x.map(e=>e.dataset.style));
await p.click('#ask-send');
await p.waitForSelector('.spot-card',{timeout:60000});await p.waitForTimeout(1500);R.F_progressCard=await vis('#map-progress');R.F_sendBusy=await p.textContent('#ask-send');await shot('6-progress');
await p.waitForSelector('#ask-log > p.done, #ask-log > p.error',{timeout:240000,state:'attached'});await p.waitForTimeout(1500);
R.F_log=await p.$eval('#ask-log',e=>e.innerText);
R.F_cards=await p.$$eval('.spot-card:not(.rejected)',x=>x.map(c=>[c.querySelector('h4,h3')?.innerText,c.querySelector('.badge')?.innerText||'',c.querySelector('.headline strong')?.innerText||c.querySelector('.headline')?.innerText,c.querySelector('img')?'img':'noimg'].join(' | ')));
R.F_summary=await p.textContent('.summary-line');R.F_profile=await p.$eval('.profile-bar',e=>e.innerText).catch(()=>null);
R.F_directions=await p.$$eval('.next-chips button',x=>x.map(b=>b.innerText));R.F_rings=await p.$$eval('.ring-title',x=>x.map(e=>e.innerText.replace(/\n/g,' ')));R.F_flightHints=await p.$$eval('.flight-hint',x=>x.length);R.F_progressGone=!(await vis('#map-progress'));await shot('7-results');
await fit('results');
// G: preferences feedback (喜欢这类 / 不想去) and the second round
await p.click('.spot-card .spot-actions button');R.G_liked=await p.textContent('.next-title');
await p.locator('.spot-card:not(.rejected)').filter({has:p.getByRole('button',{name:'不想去'})}).filter({visible:true}).nth(1).getByRole('button',{name:'不想去'}).click({timeout:5000}).catch(e=>{R.G_rejectError=String(e.message).split('\n')[0];});R.G_rejectedShown=await p.$$eval('.spot-card.rejected',x=>x.length);
const firstRound=await p.$$eval('.spot-card :is(h4,h3)',x=>x.map(e=>e.textContent.trim()));// textContent: names in the folded over-limit group have no innerText
await p.click('.next-chips button');await p.waitForSelector('#ask-log > p.done',{state:'detached',timeout:20000});
await p.waitForSelector('#ask-log > p.done, #ask-log > p.error',{timeout:240000,state:'attached'});await p.waitForTimeout(1500);
R.G_meta=await p.textContent('#result-meta');R.G_profile=await p.$eval('.profile-bar',e=>e.innerText).catch(()=>null);
const secondRound=await p.$$eval('.spot-card :is(h4,h3)',x=>x.map(e=>e.textContent.trim()));R.G_cards=secondRound;R.G_repeats=secondRound.filter(n=>firstRound.includes(n));await shot('8-round2');
// H: route details with the lazily loaded return trip
// Places over the limit are folded into details.over-group; open it when no card is shown above it.
if(!await p.locator('.spot-card .spot-actions details.how > summary:visible').count())await p.locator('details.over-group > summary').first().click().catch(()=>{});
await p.locator('.spot-card .spot-actions details.how > summary:visible').first().click();await p.waitForSelector('.return-slot .how-title, .return-slot .warning',{timeout:60000});R.H_return=(await p.textContent('.return-slot')).slice(0,60);await shot('9-detail');
if(mobile){await p.click('#edit-prefs');await p.waitForTimeout(800);R.I_sheetBack=await vis('#planner');}
if(!mobile){await p.click('#show-saved');await p.waitForSelector('.saved-row');R.J_saved=await p.$$eval('.saved-row',x=>x.length);await p.locator('.saved-row').first().getByRole('button',{name:'重新打开'}).click();await p.waitForSelector('#result-section:not([hidden])');R.J_reopen=await p.$$eval('.spot-card',x=>x.length);}
await fit('end');R.overflow=await p.evaluate(()=>document.documentElement.scrollWidth-innerWidth);R.errs=errs;if(calls)R.mockedCalls=Object.fromEntries(Object.entries(calls).filter(([k])=>k!=='all').map(([k,v])=>[k,v.length]));
console.log(JSON.stringify(R,null,1));await b.close();
