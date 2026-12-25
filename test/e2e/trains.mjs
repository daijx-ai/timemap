// The day's trains inside an opened place, out and back, on the narrow and wide layouts: every row on one line, nothing cut off,
// nothing asked before a card is opened (each lookup costs money), and a pointer to 12306 when the train service has no answer. The trains are invented (see lib/trains.mjs).
// Usage: node test/e2e/trains.mjs [url] [screenshot folder] — API calls are answered here, no quota is spent.
import fs from 'node:fs';
import {SIZES,launch,mockApi,injectSession,reopenSaved,openPlace} from './harness.mjs';
const base=(process.argv[2]||'http://127.0.0.1:4317').replace(/\/$/,''),shots=process.argv[3];if(shots)fs.mkdirSync(shots,{recursive:true});
const session={...JSON.parse(fs.readFileSync(new URL('../../public/examples/xian.json',import.meta.url))),id:'e2e-trains'};
const clock=m=>`${String(Math.floor(m/60)).padStart(2,'0')}:${String(m%60).padStart(2,'0')}`;
const day=(from,to)=>Array.from({length:48},(_,i)=>({name:'G'+(9001+i),from,to,depart:clock(370+i*20),arrive:clock(370+i*20+88),minutes:88,seat:'二等座',price:1188.5}));
const failures=[];
for(const size of SIZES.filter(s=>['phone-se1','android-s','iphone14','phone-land-se','ipad-p','narrow-900','mac-1440'].includes(s.name)))for(const mode of ['list','off']){
  const {page,close,errors}=await launch(size),fail=m=>failures.push(`${size.name} ${size.w}×${size.h} ${mode}：${m}`);
  try{
    await mockApi(page,'s6');const asked=[];
    await page.route('**/api/trains',r=>{const q=r.request().postDataJSON();asked.push(q);return mode==='off'?r.fulfill({status:502,json:{error:{code:'TRAINS_UNAVAILABLE',message:'x'}}}):r.fulfill({json:{trains:day(q.from,q.to)}});});
    // off: a time that already counts most trains has no other line that names 12306.
    const own=structuredClone(session);if(mode==='off')for(const x of own.rounds.flatMap(r=>r.spots))if(x.leg?.transit)x.leg.transit.typical=true;
    await injectSession(page,own);await page.goto(base);await reopenSaved(page,'西安');
    const card=await openPlace(page,'龙门石窟');await page.waitForTimeout(500);
    if(asked.length)fail('还没展开就查了车次：'+JSON.stringify(asked));await card.locator('.how > summary').click();
    for(let i=0;i<150&&asked.length<2;i++)await page.waitForTimeout(100);
    await page.waitForFunction(n=>document.querySelectorAll('[data-key="龙门石窟"] .trains li').length===n&&!document.querySelector('[data-key="龙门石窟"] .trains-slot .waiting'),mode==='off'?0:10,{timeout:15000});
    if(asked.length!==2||asked[0].date!=='2026-12-26'||asked[1].date!=='2026-12-27')fail('去程和返程应各查一次：'+JSON.stringify(asked));
    const text=await card.locator('.how-body').innerText();
    if(!(mode==='off'?/当天车次没有查到，班次请查 12306/:/多数车会更久，班次请查 12306/).test(text))fail('没有提示去 12306 查：'+text.slice(0,80));
    if(mode==='list'){
      if(!/当天赶得上 \d+ 趟，最早的 5 趟（二等座票价）/.test(text))fail('没有写赶得上几趟');
      if(!text.includes('¥1188.5'))fail('票价应保留角分');
      if(!text.includes('08:09 前出门')||!text.includes('前离开景区'))fail('去返程没有按首趟车倒推出发时刻');
      const bad=await page.evaluate(()=>[...document.querySelectorAll('[data-key="龙门石窟"] .trains li')].flatMap(li=>{const b=li.closest('.how-body').getBoundingClientRect();
        return [...li.children].filter(e=>{const r=e.getBoundingClientRect(),h=parseFloat(getComputedStyle(e).fontSize)*2;return r.right>b.right+.5||r.left<b.left-.5||r.height>h;}).map(e=>e.textContent);}));
      if(bad.length)fail('折行或超出：'+[...new Set(bad)].slice(0,4).join('；'));
      if(shots){await card.locator('.trains').first().evaluate(e=>e.scrollIntoView({block:'center'}));await page.waitForTimeout(500);await page.screenshot({path:`${shots}/${size.name}.jpg`,type:'jpeg',quality:80});}
    }
    if(errors.length)fail('页面报错 '+errors[0]);
  }catch(e){fail(String(e.message).split('\n')[0]);}
  finally{await close();}
}
for(const f of failures)console.log('✗ '+f);
console.log(failures.length?`车次列表检查失败 ${failures.length} 条`:'车次列表检查全部通过');
process.exit(failures.length?1:0);
