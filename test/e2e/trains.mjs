// The day's trains inside "怎么去", out and back, on the narrow and wide layouts: every row on one line, nothing cut off,
// nothing asked before a card is opened (each lookup costs money), and the old 12306 sentence when the train service has no answer. The trains are invented (see lib/trains.mjs).
// Usage: node test/e2e/trains.mjs [url] [screenshot folder] — API calls are answered here, no quota is spent.
import fs from 'node:fs';
import {SIZES,launch,mockApi,injectSession} from './harness.mjs';
const base=(process.argv[2]||'http://127.0.0.1:4317').replace(/\/$/,''),shots=process.argv[3];if(shots)fs.mkdirSync(shots,{recursive:true});
const session={...JSON.parse(fs.readFileSync(new URL('../../public/examples/xian.json',import.meta.url))),id:'e2e-trains'};
const clock=m=>`${String(Math.floor(m/60)).padStart(2,'0')}:${String(m%60).padStart(2,'0')}`;
const day=(from,to)=>Array.from({length:48},(_,i)=>({name:'G'+(9001+i),from,to,depart:clock(370+i*20),arrive:clock(370+i*20+88),minutes:88,seat:'二等座',price:1188}));
const failures=[];
for(const size of SIZES.filter(s=>['phone-se1','android-s','iphone14','phone-land-se','ipad-p','narrow-900','mac-1440'].includes(s.name)))for(const mode of ['list','off']){
  const {page,close,errors}=await launch(size),fail=m=>failures.push(`${size.name} ${size.w}×${size.h} ${mode}：${m}`);
  try{
    await mockApi(page,'s6');const asked=[];
    await page.route('**/api/trains',r=>{const q=r.request().postDataJSON();asked.push(q);return mode==='off'?r.fulfill({status:502,json:{error:{code:'TRAINS_UNAVAILABLE',message:'x'}}}):r.fulfill({json:{trains:day(q.from,q.to)}});});
    await injectSession(page,session);await page.goto(base);await page.click('#show-saved');
    await page.locator('.saved-row',{hasText:'西安'}).first().getByRole('button',{name:'重新打开'}).click();
    const card=page.locator('#results [data-key="龙门石窟"]').first();await card.waitFor();await page.waitForTimeout(500);
    if(asked.length)fail('还没展开就查了车次：'+JSON.stringify(asked));await card.locator('.how > summary').click();
    for(let i=0;i<150&&asked.length<2;i++)await page.waitForTimeout(100);
    await page.waitForFunction(n=>document.querySelectorAll('[data-key="龙门石窟"] .trains li').length===n&&!document.querySelector('[data-key="龙门石窟"] .trains-slot .origin-searching'),mode==='off'?0:10,{timeout:15000});
    if(asked.length!==2||asked[0].date!=='2026-12-26'||asked[1].date!=='2026-12-27')fail('去程和返程应各查一次：'+JSON.stringify(asked));
    const text=await card.locator('.how-body').innerText();
    if((mode==='off')!==text.includes('高德只给出部分车次'))fail('提示文字不对');
    if(mode==='list'){
      if(!/当天多数车要 1小时28分，可能晚到约 12 分钟/.test(text))fail('没有说明多数车更慢');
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
