// Map labels on a real result (Beijing, 6 places, recorded 2026-12-11): on every size each place within the limit is on the
// map, its label whole, off the buttons and off other labels. Two older bugs showed only with this result.
// Usage: node test/e2e/labels.mjs [url] — API calls are answered from fixtures, no quota is spent.
import fs from 'node:fs';
import {chromium} from 'playwright';
import {SIZES,LAUNCH,launch,mockApi,injectSession,waitForMap,reopenSaved} from './harness.mjs';
const base=(process.argv[2]||'http://127.0.0.1:4317').replace(/\/$/,'');
const session=JSON.parse(fs.readFileSync(new URL('./fixtures/beijing-live.json',import.meta.url))),failures=[],browser=await chromium.launch(LAUNCH);
for(const size of SIZES){
  const {page,close}=await launch(size,{browser});
  try{
    await mockApi(page,'s6');await injectSession(page,session);await page.goto(base);if(!await waitForMap(page))throw Error('地图没有加载出来');
    await reopenSaved(page,'北京');
    for(const step of ['重新打开后','点“看全部”后']){
      if(step!=='重新打开后')await page.locator('#map-fit').click();await page.waitForTimeout(1300);
      failures.push(...(await page.evaluate(()=>{
        const m=document.querySelector('#map-sdk').getBoundingClientRect(),tool=document.querySelector('.map-toolbar').getBoundingClientRect(),hit=(a,b)=>Math.min(a.right,b.right)-Math.max(a.left,b.left)>2&&Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)>2;
        const pins=[...document.querySelectorAll('#map-sdk .pin')].map(e=>({title:e.title,dim:e.classList.contains('dim'),quiet:e.classList.contains('quiet'),box:e.getBoundingClientRect(),label:e.querySelector('.pin-label').getBoundingClientRect()})),named=pins.filter(p=>!p.quiet);
        return [...pins.filter(p=>!p.dim&&(p.box.left<m.left||p.box.right>m.right||p.box.top<m.top||p.box.bottom>m.bottom)).map(p=>p.title+' 不在地图里'),
          ...named.filter(p=>!p.dim&&(p.label.left<m.left-1||p.label.right>m.right+1||p.label.top<m.top-1||p.label.bottom>m.bottom+1||hit(p.label,tool))).map(p=>p.title+' 的标签出界或压住按钮'),
          ...named.flatMap((p,i)=>named.slice(i+1).filter(q=>hit(p.label,q.label)).map(q=>`${p.title} 和 ${q.title} 的标签重叠`)),
          ...(pins.filter(p=>!p.dim&&p.quiet).length>1?['上限内有 '+pins.filter(p=>!p.dim&&p.quiet).length+' 个地方没写名字']:[])];})).map(b=>`${size.name} ${size.w}×${size.h} ${step}：${b}`));
    }
  }catch(e){failures.push(`${size.name} ${size.w}×${size.h}：流程失败 ${String(e.message).split('\n')[0]}`);}
  finally{await close();}
}
await browser.close();
for(const f of failures)console.log('✗ '+f);
console.log(failures.length?`标签检查失败 ${failures.length} 条（${SIZES.length} 种尺寸）`:`标签检查全部通过：${SIZES.length} 种尺寸`);
process.exit(failures.length?1:0);
