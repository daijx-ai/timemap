// Map labels on a real result (Beijing, 6 places, recorded on the live site 2026-12-11 during the Codex acceptance):
// every label within the limit stays on screen and off a side panel, on every size, when the result is reopened and
// after "显示全部地点". The bundled matrix fixtures did not reproduce either bug (清西陵 at -31px; 11px under the panel).
// Usage: node test/e2e/labels.mjs [url] — API calls are answered from fixtures, no quota is spent.
import fs from 'node:fs';
import {SIZES,launch,mockApi,injectSession} from './harness.mjs';
const base=(process.argv[2]||'http://127.0.0.1:4317').replace(/\/$/,'');
const session=JSON.parse(fs.readFileSync(new URL('./fixtures/beijing-live.json',import.meta.url)));
const failures=[];
const [part,parts]=(process.argv[3]||'0/1').split('/').map(Number);
for(const size of SIZES.filter((_,i)=>i%parts===part)){
  const {page,close}=await launch(size);
  try{
    await mockApi(page,'s6');await injectSession(page,session);await page.goto(base);
    await page.click('#show-saved');await page.locator('.saved-row',{hasText:'北京'}).first().getByRole('button',{name:'重新打开'}).click();
    await page.waitForSelector('#map-sdk[data-zoom]',{state:'attached',timeout:30000});await page.waitForTimeout(1200);
    for(const step of ['reopen','fit']){
      if(step==='fit'){const fit=page.locator('#map-fit');if(!await fit.isVisible())continue;await fit.click();await page.waitForTimeout(1200);}
      const bad=await page.evaluate(()=>{
        const side=['#result-section','#planner'].map(s=>document.querySelector(s)).filter(e=>e&&getComputedStyle(e).display!=='none').map(e=>e.getBoundingClientRect()).filter(o=>o.width&&o.height>innerHeight*0.6);
        return [...document.querySelectorAll('#map-sdk .pin:not(.dim):not(.collapsed)')].map(e=>{const r=e.getBoundingClientRect();
          const under=Math.max(0,...side.map(o=>r.top<o.bottom&&r.bottom>o.top?Math.min(r.right,o.right)-Math.max(r.left,o.left):0));
          return under>0.5||r.left<-0.5||r.right>innerWidth+0.5?`${e.title}：左 ${r.left.toFixed(0)} 右 ${r.right.toFixed(0)}，被侧栏盖住 ${under.toFixed(1)}px`:null;}).filter(Boolean);});
      for(const b of bad)failures.push(`${size.name} ${size.w}×${size.h} ${step==='fit'?'点“显示全部地点”后':'重新打开后'}：${b}`);
    }
  }catch(e){failures.push(`${size.name} ${size.w}×${size.h}：流程失败 ${String(e.message).split('\n')[0]}`);}
  finally{await close();}
}
for(const f of failures)console.log('✗ '+f);
console.log(failures.length?`标签检查失败 ${failures.length} 条（${SIZES.length} 种尺寸）`:`标签检查全部通过：${SIZES.length} 种尺寸 × 重新打开、显示全部地点`);
process.exit(failures.length?1:0);
