// What a visitor does on the page, step by step, on every window size in harness.SIZES. All /api calls are answered from
// fixtures, so a run spends no AMap or DeepSeek quota; the map itself still loads from AMap (--no-map blocks it).
//   node test/e2e/flows.mjs [baseUrl] [--size iphone14,mac-1440] [--flow main,limit,…] [--no-map] [--jobs 3]
// Exit code 1 when any check fails; each failure names the size, the flow, the check and what was seen.
import {SIZES,LAUNCH,launch,mockApi,injectSession,loadScenario,waitForMap,chooseCity,setPref,search,waitDone,reopenSaved,openPlace,openHow} from './harness.mjs';
import {chromium} from 'playwright';

const args=process.argv.slice(2),opt=k=>{const i=args.indexOf(k);return i>=0?args[i+1]:null;};
const base=(args.find(a=>/^https?:/.test(a))||'http://127.0.0.1:4317').replace(/\/$/,'');
const sizes=opt('--size')?SIZES.filter(s=>opt('--size').split(',').includes(s.name)):SIZES;
const jobs=Number(opt('--jobs')||3),withMap=!args.includes('--no-map');
const DAYS={day:'当天往返',weekend:'周末两天',short:'3–4 天',long:'5–7 天'},STYLES={classic:'经典名胜',town:'古镇水乡',nature:'名山看海',temple:'寺庙石窟',food:'逛吃老街',museum:'博物馆'};
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
// "约 3小时1分" -> 181, "约 1小时" -> 60; the "另留 10 分钟换乘" allowance is added by the caller.
const minutes=t=>{const m=String(t).match(/(\d+)\s*小时(?:\s*(\d+)\s*分(?!钟))?|(\d+)\s*分(?!钟)/);return m?(m[1]!=null?Number(m[1])*60+Number(m[2]||0):Number(m[3])):null;};
const sumRows=rows=>rows.reduce((n,r)=>{const m=minutes(r);return n==null||m==null?null:n+m+(/另留 10 分钟/.test(r)?10:0);},0);

let shared;const failures=[],passes=[];
function check(size,flow,name,ok,seen){(ok?passes:failures).push({size:size.name,flow,check:name,seen:ok?undefined:seen});}
async function open(size,scenario,mockOptions={},{session}={}){
  const run=await launch(size,{browser:shared});run.page.setDefaultTimeout(12000);
  if(!withMap)await run.page.route(/webapi\.amap\.com|jsapi\.amap\.com/,r=>r.abort());
  if(session)await injectSession(run.page,session);
  run.calls=await mockApi(run.page,scenario,mockOptions);
  await run.page.goto(base+'/',{waitUntil:'domcontentloaded'});await run.page.waitForFunction(()=>document.querySelector('#saved-list')?.children.length>0);
  return run;
}
const flat=t=>t.replace(/\s+/g,' ').trim();
const text=async(page,sel)=>flat(await page.locator(sel).first().innerText().catch(()=>''));
// The sentence as it reads, with the two smaller words after it.
const sentence=async page=>(await text(page,'.sentence')).replace(/ /g,'')+'｜'+await text(page,'.extras');
const rowOf=(page,key)=>page.evaluate(k=>{const c=document.querySelector(`#results .spot-card[data-key="${k}"]`),t=s=>c?.querySelector(s)?.innerText.replace(/\s+/g,' ').trim()||'';return c&&{time:t('.time strong'),way:t('.way'),over:!!c.closest('.over-group'),active:c.classList.contains('active'),rejected:c.classList.contains('rejected'),text:c.innerText.replace(/\s+/g,' ')};},key);
const list=page=>page.evaluate(()=>[...document.querySelectorAll('#results .spot-card')].map(c=>({key:c.dataset.key,over:!!c.closest('.over-group'),time:c.querySelector('.time strong')?.textContent||'',active:c.classList.contains('active')})));
const legs=(page,key,where)=>page.evaluate(([k,w])=>[...document.querySelectorAll(`#results .spot-card[data-key="${k}"] .how-body ${w}`)].map(r=>r.innerText.replace(/\s+/g,' ')),[key,where]);
const outbound=(page,key)=>legs(page,key,'> .journey > .leg'),homeward=(page,key)=>legs(page,key,'.return-slot .journey > .leg');

// ---- 0.8 fix round fixtures (shapes copied from live 2026-12-10 legs) ----
// bufferSeconds is what lib/legs.mjs bufferFor gives: 30 minutes at the station in all, AMap's own wait (route duration
// minus its legs) counted first; seconds include it. The live recordings (s6.json, slowRailLeg, staleSlowLeg) predate
// that rule and still carry 1800.
const at=(spot,dx)=>{const [x,y]=String(spot.location).split(',').map(Number);return `${(x+dx).toFixed(6)},${y.toFixed(6)}`;};
// 丹霞山-like direct rail: AMap's route is 1730 s longer than its legs (the wait before the train), so 70 s are added.
const directRailLeg=spot=>({spot,straightKm:216,fastest:'transit',fastSeconds:8070,fits:true,drive:{seconds:12000,bufferSeconds:0,rawSeconds:12000,tolls:90,km:260,path:[]},
  transit:{seconds:8070,bufferSeconds:70,via:'direct',reference:true,rail:true,strategy:'8',station:null,railSeconds:null,railLeg:null,accessSeconds:null,toStationLegs:[],transferSeconds:null,transferPath:[],directSeconds:null,slow:false,trains:['G1156'],fare:150,
    routes:[{id:'0',duration:8000,legs:[{mode:'步行',name:'步行接驳',duration:400},{mode:'地铁',name:'地铁2号线',from:'公园前',to:'广州南',duration:600},{mode:'铁路',name:'G1156',from:'广州南',to:'韶关',duration:3300,seats:[{name:'二等座',price:150}]},{mode:'出租车',name:'出租车接驳',from:'韶关站',to:'景区',duration:1950},{mode:'步行',name:'步行接驳',duration:20}]}]}});
const directRailBack={transit:{seconds:8100,bufferSeconds:0,transferSeconds:0,reference:true,rail:true,routes:[{duration:8100,legs:[{mode:'出租车',name:'出租车接驳',duration:1900},{mode:'铁路',name:'G1157',from:'韶关',to:'广州南',duration:3300,seats:[]},{mode:'地铁',name:'地铁2号线',from:'广州南',to:'公园前',duration:600},{mode:'步行',name:'步行接驳',duration:400}]}]},drive:{seconds:12000,bufferSeconds:0,tolls:90}};
// 普宁寺-like station route: G153 to 承德南, then 3620 s of bus to the hinted station; AMap's own wait is 2002 s, over
// 30 minutes, so nothing is added.
const stationAfterLeg=spot=>({spot,straightKm:179,fastest:'transit',fastSeconds:12120,fits:true,drive:{seconds:16000,bufferSeconds:0,rawSeconds:16000,tolls:80,km:230,path:[]},
  transit:{seconds:12120,bufferSeconds:0,via:'station',reference:true,rail:true,strategy:'8',station:{name:'承德站',location:at(spot,0.05),citycode:'0314',adcode:'130802'},railSeconds:10620,
    railLeg:{name:'G153',from:'北京朝阳',to:'承德南',seconds:2940,seats:[{name:'二等座',price:73}]},accessSeconds:2058,afterSeconds:3620,toStationLegs:[],transferSeconds:1500,transferPath:[],directSeconds:null,slow:false,trains:['G153'],fare:73,routes:[{id:'0',duration:10620,legs:[]}]}});
const stationAfterBack={transit:{seconds:10500,bufferSeconds:0,transferSeconds:1500,reference:true,rail:true,routes:[{duration:9000,legs:[{mode:'公交',name:'67路',from:'承德站',to:'承德南',duration:3000},{mode:'铁路',name:'G154',from:'承德南',to:'北京朝阳',duration:2940,seats:[]},{mode:'地铁',name:'地铁14号线',duration:1000}]}]},drive:{seconds:16000,bufferSeconds:0,tolls:80}};
// AMap's own wait is only 600 s, so 1200 s are added: the merged row reads "进站候车 约 30分" both ways.
const shortWaitRailLeg=spot=>({spot,straightKm:150,fastest:'transit',fastSeconds:7200,fits:true,drive:{seconds:11000,bufferSeconds:0,rawSeconds:11000,tolls:70,km:190,path:[]},
  transit:{seconds:7200,bufferSeconds:1200,via:'direct',reference:true,rail:true,strategy:'8',station:null,railSeconds:null,railLeg:null,accessSeconds:null,toStationLegs:[],transferSeconds:null,transferPath:[],directSeconds:null,slow:false,trains:['G2601'],fare:120,
    routes:[{id:'0',duration:6000,legs:[{mode:'地铁',name:'地铁4号线',from:'西单',to:'北京南',duration:1500},{mode:'铁路',name:'G2601',from:'北京南',to:'承德',duration:2700,seats:[{name:'二等座',price:120}]},{mode:'出租车',name:'出租车接驳',from:'承德站',to:'景区',duration:1200}]}]}});
const shortWaitRailBack={transit:{seconds:7300,bufferSeconds:1200,transferSeconds:0,reference:true,rail:true,routes:[{duration:6100,legs:[{mode:'出租车',name:'出租车接驳',duration:1300},{mode:'铁路',name:'G2602',from:'承德',to:'北京南',duration:2700,seats:[]},{mode:'地铁',name:'地铁4号线',from:'北京南',to:'西单',duration:1500}]}]},drive:{seconds:11000,bufferSeconds:0,tolls:70}};
// A drive card whose (unused) return by train must not be listed.
const driveLeg=spot=>({spot,straightKm:120,fastest:'drive',fastSeconds:7000,fits:true,drive:{seconds:7000,bufferSeconds:0,rawSeconds:7000,tolls:60,km:150,path:[]},
  transit:{seconds:10200,bufferSeconds:0,via:'direct',reference:true,rail:true,strategy:'8',station:null,slow:false,trains:['G8888'],fare:50,routes:[{id:'0',duration:10200,legs:[{mode:'铁路',name:'G8888',duration:6000,seats:[]}]}]}});
const driveBack={transit:{seconds:7200,bufferSeconds:0,transferSeconds:0,rail:true,routes:[{duration:7200,legs:[{mode:'铁路',name:'G9999',from:'甲',to:'乙',duration:3600,seats:[]}]}]},drive:{seconds:7100,bufferSeconds:0,tolls:60}};
// 罗浮山-like slow G-train route (net 166 min vs 80 by car) and 三苏祠-like stale slow flag (net 105 vs 68).
const slowRailLeg=spot=>({spot,straightKm:83,fastest:'drive',fastSeconds:4802,fits:true,drive:{seconds:4802,bufferSeconds:0,rawSeconds:4802,tolls:40,km:100,path:[]},
  transit:{seconds:11790,bufferSeconds:1800,via:'station',reference:true,rail:true,strategy:'8',station:{name:'惠州北站',location:at(spot,0.05),citycode:'0752',adcode:'441302'},railSeconds:6660,
    railLeg:{name:'G3078',from:'广州东',to:'惠州北',seconds:3060,seats:[]},accessSeconds:1574,afterSeconds:0,toStationLegs:[],transferSeconds:3330,transferPath:[],directSeconds:null,slow:true,trains:['G3078'],fare:40,routes:[{id:'0',duration:6660,legs:[]}]}});
const staleSlowLeg=spot=>({spot,straightKm:72,fastest:'drive',fastSeconds:4082,fits:true,drive:{seconds:4082,bufferSeconds:0,rawSeconds:4082,tolls:30,km:81,path:[]},
  transit:{seconds:8100,bufferSeconds:1800,via:'direct',reference:true,rail:true,strategy:'8',station:null,slow:true,trains:['C5659'],fare:40,routes:[{id:'0',duration:6300,legs:[{mode:'步行',name:'步行接驳',duration:300},{mode:'铁路',name:'C5659',from:'成都东',to:'眉山东',duration:2700,seats:[]},{mode:'出租车',name:'出租车接驳',duration:1500}]}]}});
// A bus-only answer (no rail) faster than the car, under "优先高铁".
const busLeg=spot=>({spot,straightKm:150,fastest:'transit',fastSeconds:9000,fits:true,drive:{seconds:12000,bufferSeconds:0,rawSeconds:12000,tolls:70,km:180,path:[]},
  transit:{seconds:9000,bufferSeconds:0,via:'direct',reference:false,rail:false,strategy:'8',station:null,slow:false,trains:[],fare:40,routes:[{id:'0',duration:9000,legs:[{mode:'公交',name:'城际快巴',from:'六里桥',to:'正定',duration:9000}]}]}});

const FLOWS={
  // Beijing, prefer rail, 3 hours, two rounds.
  async main({page,calls,c}){
    await chooseCity(page);await setPref(page,'styles','food');
    c('第一次选别的风格是替换默认的经典名胜',(await text(page,'[data-word="styles"]'))==='逛吃老街',await text(page,'[data-word="styles"]'));
    await setPref(page,'styles','classic');
    c('再选经典名胜是加上',(await text(page,'[data-word="styles"]'))==='逛吃老街、经典名胜',await text(page,'[data-word="styles"]'));
    await setPref(page,'mode','rail');
    c('选完“怎么比”那一格就收起来',!await page.locator('[data-panel="mode"]').isVisible(),'还开着');
    await search(page);await waitDone(page);
    const rows=await list(page),fits=rows.filter(r=>!r.over).map(r=>minutes(r.time)),over=rows.filter(r=>r.over).map(r=>minutes(r.time));
    c('上限内的地方从近到远排',fits.length>=3&&fits.every((m,i)=>m<=180&&(!i||m>=fits[i-1])),JSON.stringify(rows));
    c('超过上限的折叠在后面',over.length>0&&over.every(m=>m>180)&&await page.locator('.over-group').evaluate(d=>!d.open)&&/^另有 \d 个超过 3 小时$/.test(await text(page,'.over-group > summary')),await text(page,'.over-group > summary'));
    c('查完自动打开一个地方，只打开一个',rows.filter(r=>r.active).length===1&&!rows.find(r=>r.active).over,JSON.stringify(rows.filter(r=>r.active)));
    c('有一句总结和“再推一批”',(await text(page,'.summary-line')).length>6&&await page.locator('#next-round').isVisible(),await text(page,'.summary-line'));
    // Two views of the same time: the parts of an opened place add up to its time.
    let card=await openPlace(page,'杨柳青古镇');
    c('打开别的地方时上一个收起来',(await list(page)).filter(r=>r.active).map(r=>r.key).join()==='杨柳青古镇',JSON.stringify(await list(page)));
    c('打开的地方有天气',/°/.test(await card.locator('.weather').innerText()),'没有');
    await openHow(page,'杨柳青古镇');await card.locator('[data-act="like"]').click();
    c('点“喜欢这类”后明细仍然展开',await card.locator('details.how').evaluate(d=>d.open)&&await card.locator('[data-act="like"]').innerText()==='已喜欢这类',await card.innerText());
    c('第一次点“喜欢这类”说明会用来推荐',await text(page,'#feedback')==='已记下，再推一批时会参考',await text(page,'#feedback'));
    await openPlace(page,'清西陵');await page.locator('#results [data-key="清西陵"] [data-act="reject"]').click();
    let r=await rowOf(page,'清西陵');
    c('点“不想去”后原位写“不再推荐”',r.rejected&&/不再推荐 清西陵/.test(r.text),JSON.stringify(r));
    await page.locator('#results [data-key="清西陵"] button',{hasText:'撤销'}).click();r=await rowOf(page,'清西陵');
    c('可以撤销',!r.rejected&&minutes(r.time)>0,JSON.stringify(r));
    await openPlace(page,'清西陵');await page.locator('#results [data-key="清西陵"] [data-act="reject"]').click();
    c('下面写明记下了什么',await text(page,'.next-title')==='已记下：喜欢 1 个、不想去 1 个，下一批会参考',await text(page,'.next-title'));
    await page.locator('.next-custom input').fill('想人少一点');await page.locator('.next-custom button').click();
    await page.waitForFunction(()=>/第 2 轮/.test(document.querySelector('#result-meta').textContent)&&!document.querySelector('#ask-form.busy'),null,{timeout:30000});
    const sent=calls.plan[1]?.round;
    c('第二批带上喜欢、不想去、看过的和那句话',sent?.rejected?.[0]?.name==='清西陵'&&sent.liked?.[0]?.name==='杨柳青古镇'&&sent.shown?.length>=6&&sent.direction==='想人少一点',JSON.stringify(sent)?.slice(0,300));
    const n=calls.all.length,relax=page.locator('.no-fit-actions button');
    c('全都超时时只给有用的放宽办法',(await relax.allInnerTexts()).join()==='单程放宽到 4 小时',(await relax.allInnerTexts()).join());
    await relax.first().click();
    c('放宽后就地重排，不再发请求',calls.all.length===n&&(await list(page)).some(x=>!x.over)&&/单程 4 小时 内/.test(await text(page,'.sentence')),await text(page,'.sentence'));
    const only=await openPlace(page,'隆兴寺'),relaxed=await text(page,'.summary-line');
    await only.locator('[data-act="reject"]').click();
    c('排除唯一符合条件的地点后，放宽条件的总结不再把它算进去',relaxed.includes('有 1 个地方')&&(await text(page,'.summary-line')).includes('没找到符合条件'),await text(page,'.summary-line'));
    await only.getByRole('button',{name:'撤销'}).click();
    c('撤销后放宽条件的计数也恢复',await text(page,'.summary-line')===relaxed&&calls.all.length===n,await text(page,'.summary-line'));
  },
  // The third route lookup is refused for asking too often.
  async limit({page,calls,c}){
    await chooseCity(page);await setPref(page,'mode','rail');await search(page);await waitDone(page);await sleep(300);
    const st=await page.evaluate(()=>({waiting:document.querySelectorAll('#results .loading').length,log:document.querySelector('#ask-log').textContent,stuck:JSON.parse(localStorage.getItem('timemap.sessions')||'[]').flatMap(s=>s.rounds.flatMap(r=>r.spots.filter(x=>x.status!=='done'&&x.status!=='fail').map(x=>x.spot.name)))}));
    c('没有一直“查询中”的地方，存下来的也没有',!st.waiting&&!st.stuck.length,JSON.stringify(st));
    c('被限速后不再查路线',calls.leg.length===3,`${calls.leg.length} 次`);
    c('写明有几个没来得及查',/没来得及查/.test(st.log)&&/重新查/.test(st.log),st.log);
    const key=await page.evaluate(()=>document.querySelector('[data-act="retry"]')?.closest('.spot-card').dataset.key),row=page.locator(`#results [data-key="${key}"]`);
    await row.locator('[data-act="retry"]').click();await row.locator('.time strong').first().waitFor({state:'attached'});
    c('点“重新查”只再查这一个',calls.leg.length===4,`${calls.leg.length} 次`);
  },
  // Reopening a Guangzhou result while the sentence says Beijing.
  async reopen({page,c}){
    const s=loadScenario('s2').session,p=s.prefs;
    await chooseCity(page);await setPref(page,'mode','rail');await reopenSaved(page,s.origin.name);
    const say=await sentence(page),want=`从${s.origin.name}出发，${DAYS[p.days].replace(/ /g,'')}，单程${p.hours}小时内，想看${p.styles.map(x=>STYLES[x]).join('、')}。`;
    c('句子换成那一次的条件',say.startsWith(want),`${say} ≠ ${want}`);
    c('旧结果旁边有“重新查一次”',await page.locator('.record-note button',{hasText:'重新查一次'}).isVisible(),'没有');
    c('写明是之前查过的',/之前查过的结果/.test(await text(page,'.record-note')),await text(page,'.record-note'));
    const cta=page.locator('#ask-cta'),stale=()=>page.locator('#result-section').evaluate(e=>e.classList.contains('stale'));
    c('条件没变时不显示主按钮',!await cta.isVisible()&&!await stale(),'显示了');
    await setPref(page,'hours',p.hours===5?'4':'5');
    c('改了条件：旧结果变淡，出现“按新条件找”',await stale()&&await text(page,'#ask-send')==='按新条件找',await text(page,'#ask-send'));
    await setPref(page,'hours',String(p.hours));
    c('改回去就恢复原样',!await stale()&&!await cta.isVisible(),'没有恢复');
  },
  // "已经想好去哪": the suggestions open in view, the answer is one place without round controls.
  async direct({page,c}){
    await chooseCity(page);await page.locator('#direct > summary').click();await page.locator('#direct-input').fill(loadScenario('direct').search.q);
    const first=page.locator('#direct-results button').first();await first.waitFor();await sleep(700);
    const vis=await first.evaluate(b=>{const r=b.getBoundingClientRect(),h=document.elementFromPoint((r.left+r.right)/2,(r.top+r.bottom)/2);return {top:Math.round(r.top),bottom:Math.round(r.bottom),hit:!!h&&(h===b||b.contains(h))};});
    c('第一个搜索结果就在眼前',vis.hit,JSON.stringify(vis));
    await first.click();await page.locator('#results .opened').waitFor();await waitIdle(page);
    c('标题写从哪到哪',/^从.*北京.*到.*古北水镇/.test(await text(page,'#results-title')),await text(page,'#results-title'));
    c('直接打开，不出现喜欢、不想去和再推一批',await page.locator('[data-act]').count()===0&&!await page.locator('#next-round').isVisible(),'出现了');
    await sleep(700);
    const inView=await page.evaluate(()=>['#direct-input','#results .time strong'].every(selector=>{
      const el=document.querySelector(selector),box=el?.getBoundingClientRect();
      return box&&box.height>0&&[box.top+1,box.bottom-1].every(y=>el.contains(document.elementFromPoint(box.left+box.width/2,y)));
    }));
    c('选完目的地直接看见单程时间，还能接着输入下一个地方',inView,'输入框或单程时间被挡住或在屏幕外');
    if(!withMap){
      await page.locator('#retry-map').waitFor();
      c('地图没加载时只显示重试，不用地图按钮遮住提示',!await page.locator('.map-toolbar').isVisible(),'仍有地图按钮');
    }else{
      const framed=await waitForMap(page)&&await page.waitForFunction(()=>{
        const map=document.querySelector('#map-sdk'),box=map.getBoundingClientRect(),pins=map.querySelectorAll('.pin');
        return pins.length===2&&[...pins].every(pin=>{
          const r=pin.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;
          return r.width>0&&r.height>0&&x>box.left&&x<box.right&&y>box.top&&y<box.bottom;
        });
      },null,{timeout:5000}).then(()=>true,()=>false);
      c('直查后地图同时显示出发地和目的地',framed,'请检查结果出现后地图有没有按新高度调整视野');
      if(framed){
        const covered=await page.evaluate(async()=>{
          await document.fonts.ready;
          await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
          const boxes=sel=>[...document.querySelectorAll('#map-sdk '+sel)].map(el=>el.getBoundingClientRect());
          const credits=boxes(':is(.amap-logo,.amap-copyright)');
          return boxes('.pin:not(.quiet) .pin-label').some(a=>credits.some(b=>a.left<b.right&&a.right>b.left&&a.top<b.bottom&&a.bottom>b.top));
        });
        c('地名避开地图左下角的高德标志和署名',!covered,'请给标志和署名留出空间');
      }
    }
  },
  // A place opened and liked while the others are still being looked up; a reload then must not keep a half-done search.
  async midway({page,c}){
    await chooseCity(page);await search(page);const row=page.locator('#results .spot-card:not(.loading) .spot-pick:not(:disabled)').first();await row.waitFor();await row.click();
    await page.locator('[data-act="like"]').first().click();
    const busy=await page.locator('#ask-form.busy').count();await sleep(800);
    c('查询还没结束也能打开已查好的地方，后面的结果出来时不会收起',busy===1&&await page.locator('#results .opened').count()===1,`busy ${busy}`);
    await page.reload();await page.waitForFunction(()=>document.querySelector('#saved-list')?.children.length>0);await page.locator('#show-saved').click();
    c('没查完就刷新，不会存下半截结果',(await text(page,'#saved-list')).startsWith('还没有查过的记录')&&!await page.locator('#saved-count').isVisible(),await text(page,'#saved-list'));
  },
  // The rows of both ways add up to the time shown: direct rail, a station then a bus, a short wait, and a drive.
  async rows({page,c}){
    await chooseCity(page);await setPref(page,'hours','4');await search(page);await waitDone(page);
    for(const key of ['杨柳青古镇','清西陵','金山岭长城']){
      const card=await openHow(page,key),time=minutes((await rowOf(page,key)).time),go=await outbound(page,key),back=await homeward(page,key);
      c(`${key} 去程各段加起来等于列表里的时间`,sumRows(go)!=null&&Math.abs(sumRows(go)-time)<=1,`${time} ≠ ${go.join(' / ')}`);
      const parts=(await card.locator('.parts b').allInnerTexts()).map(minutes);
      c(`${key} 分段条加起来也等于它`,parts.length>=3&&parts.reduce((a,b)=>a+b,0)===time,`${time} ≠ ${parts}`);
      const home=minutes((await card.locator('.return-slot .how-title + p').innerText()));
      c(`${key} 返程各段加起来等于返程时间`,sumRows(back)!=null&&Math.abs(sumRows(back)-home)<=1,`${home} ≠ ${back.join(' / ')}`);
      const waits=rows=>rows.filter(r=>/^进站候车 约/.test(r)).length===1&&/^(高铁|火车)/.test(rows[rows.findIndex(r=>/^进站候车/.test(r))+1]||'')&&!rows.some(r=>/(?<![\d小时])0分/.test(r));
      c(`${key} 往返各有一行“进站候车”，后面就是火车`,waits(go)&&waits(back),[...go,'｜',...back].join(' / '));
      c(`${key} 有 12306 链接和进站说明`,/12306 查车次/.test(await card.locator('.route-actions').innerText())&&/含 30 分钟进站/.test(await card.locator('.how-body > .fineprint').innerText()),'缺');
    }
    const drive=await openHow(page,'正定古城'),slot=await drive.locator('.return-slot').innerText(),fine=await drive.locator('.how-body').innerText();
    c('自驾的地方返程只写自驾，不提火车',/自驾 约/.test(slot)&&!/高铁|火车|12306/.test(fine)&&/不含停车和油费/.test(fine),fine);
    c('自驾的地方没有分段条',await drive.locator('.split').count()===0,'有');
  },
  // Prefer rail, but a train route far slower than the car; and one where AMap finds only a bus.
  async slowrail({page,c}){
    await chooseCity(page);await setPref(page,'mode','rail');await search(page);await waitDone(page);
    const how=await (await openPlace(page,'杨柳青古镇')).locator('.how-compare').innerText();
    c('高铁慢太多时写明原因，按自驾算',/高铁\+打车.*3小时17分，比自驾慢很多/.test(how)&&/自驾/.test((await rowOf(page,'杨柳青古镇')).way),how);
    const b=await rowOf(page,'清西陵');c('慢得不多的高铁仍按高铁算',minutes(b.time)===135&&/高铁/.test(b.way),JSON.stringify(b));
    const bus=await (await openPlace(page,'正定古城')).locator('.how-compare').innerText();c('只查到公交时说明没查到高铁',/公共交通（没查到高铁）/.test(bus),bus);
  },
  async slowroute({page,c}){
    await chooseCity(page,'广州');await search(page);await waitDone(page);const card=await openPlace(page,'涠洲岛');
    c('很慢的路线写明仅供参考',/仅供参考/.test(await card.locator('.warning').first().innerText()),await card.innerText());
  },
  // What is said while waiting, and the old list during the next batch.
  async waiting({page,c,resume}){
    await chooseCity(page);c('提示大约多久',await text(page,'#ask-hint')==='大约半分钟，结果会一个个出来。',await text(page,'#ask-hint'));
    await search(page);await page.waitForFunction(()=>/大约半分钟/.test(document.querySelector('.ap-head strong')?.textContent||''));
    const seen=await page.locator('.ask-progress').evaluate(e=>{const r=e.getBoundingClientRect(),h=document.elementFromPoint(r.left+20,(r.top+r.bottom)/2);return r.top>=0&&r.bottom<=innerHeight&&!!h&&e.contains(h);});
    c('进度就在眼前，并且在走秒',seen&&/\d+ 秒/.test(await text(page,'.ap-time')),`在眼前=${seen}`);
    await page.waitForFunction(()=>/正在查天气、写总结/.test(document.querySelector('.ap-head strong')?.textContent||''),null,{timeout:20000});
    c('查的时候按钮写着正在找，提示不重复',await text(page,'#ask-send')==='正在找…'&&!await text(page,'#ask-hint'),await text(page,'#ask-send')+'｜'+await text(page,'#ask-hint'));
    await waitDone(page);await page.locator('.primary-chip').click();await sleep(500);
    c('推下一批时旧结果还在，但变淡',await page.locator('#result-section').evaluate(e=>e.classList.contains('stale'))&&(await list(page)).length>=6,'没有');
    c('推下一批时进度又回到眼前',await page.waitForFunction(()=>{const r=document.querySelector('.ask-progress')?.getBoundingClientRect();return r&&r.top>=0&&r.bottom<=innerHeight;},null,{timeout:2500}).then(()=>true,()=>false),'不在');
    resume();
    await page.waitForFunction(()=>/第 2 轮/.test(document.querySelector('#result-meta').textContent),null,{timeout:20000});
  },
  // List, map and ruler show the same place; the pressed line stays under the finger.
  async linked({page,c,size,calls}){
    const map=withMap&&await waitForMap(page);if(withMap&&!map)c('地图加载出来',false,'25 秒内没有');
    await chooseCity(page);await setPref(page,'hours','5');await search(page);await waitDone(page);await sleep(900);
    const [a,b]=(await list(page)).filter(r=>!r.active).map(r=>r.key),row=k=>page.locator(`#results [data-key="${k}"] .spot-pick`);
    await row(b).scrollIntoViewIfNeeded();await row(a).click();await sleep(500);
    // Bring the row up first, so that there is something to scroll back; a list that fits its window has nothing.
    await row(b).evaluate(e=>{const s=document.querySelector('#side');s.scrollTop+=e.getBoundingClientRect().top-s.getBoundingClientRect().top-40;});await sleep(100);
    const y=await row(b).evaluate(e=>e.getBoundingClientRect().top);await row(b).evaluate(e=>e.click());await sleep(500);const y2=await row(b).evaluate(e=>e.getBoundingClientRect().top),atTop=await page.locator('#side').evaluate(e=>e.scrollTop<1);
    c('点下面一行时，上一行收起也不会让它跳走',Math.abs(y-y2)<=2||atTop&&y2<y,`${Math.round(y)} → ${Math.round(y2)}`);
    if(map){
      const pin=await page.evaluate(()=>document.querySelector('#map-sdk .pin.selected')?.title||'');c('地图上选中的是同一个地方',pin.startsWith(b),`${b} / ${pin}`);
      await page.locator(`#map-sdk .pin[title^="${a}"]`).evaluate(e=>e.click());await sleep(700);
      c('点地图上的地方，列表打开它并滚到眼前',(await rowOf(page,a)).active&&await row(a).evaluate(e=>{const r=e.getBoundingClientRect();return r.top>=0&&r.top<innerHeight;}),JSON.stringify(await rowOf(page,a)));
      await page.locator('#map-fit').click();await sleep(900);
      c('点“看全部”回到所有地方',!(await list(page)).some(r=>r.active)&&await page.evaluate(()=>{const m=document.querySelector('#map-sdk').getBoundingClientRect();return [...document.querySelectorAll('#map-sdk .pin:not(.dim)')].every(p=>{const r=p.getBoundingClientRect();return r.left>=m.left&&r.right<=m.right&&r.top>=m.top&&r.bottom<=m.bottom;});}),'没有');
    }
    if(await page.locator('#ruler').isVisible()){await page.locator('.tick').nth(1).click();c('点时间轴上的地方也打开它',await page.locator('.tick.on').count()===1&&(await list(page)).filter(r=>r.active).length===1,'没有');}
    else c('时间轴只在窗口小时不显示',size.w<900||size.h<600,'没有显示');
    await page.keyboard.press('Tab');c('再点一次收起',await (async()=>{const k=(await list(page)).find(r=>r.active)?.key||a;await openPlace(page,k);await row(k).click();return !(await list(page)).some(r=>r.active);})(),'没有收起');
    const before=await text(page,'.summary-line'),named=await openPlace(page,'杨柳青古镇');
    await named.locator('[data-act="reject"]').click();
    const after=(await page.locator('.summary-line').allTextContents()).join(''),meta=await text(page,'#result-meta');
    c('查完后点“不想去”，总结和地点数同步更新',before.includes('杨柳青古镇')&&!after.includes('杨柳青古镇')&&meta.includes('5 个地方'),after+' / '+meta);
    const other=await openHow(page,'清西陵'),details=await other.locator('details.how').elementHandle(),requests=calls.ret.length;
    await named.getByRole('button',{name:'撤销'}).click();
    c('撤销后恢复原总结和地点数',await text(page,'.summary-line')===before&&(await text(page,'#result-meta')).includes('6 个地方'),await text(page,'#result-meta'));
    c('撤销时保留别处已展开的详情，不重复查返程',await details.evaluate(d=>d.isConnected&&d.open)&&calls.ret.length===requests,'详情被重建或返程被重复查询');
  },
  // The recorded 西安 result: no query at all, the farther place quicker than the nearer one.
  async example({page,calls,c}){
    await page.locator('#open-example').click();await page.locator('#results .spot-card').nth(5).waitFor({state:'attached'});await sleep(400);
    const rows=await list(page),at=k=>rows.findIndex(r=>r.key===k);
    c('打开就是龙门石窟，326 公里排在 270 公里的麦积山石窟前面',rows[at('龙门石窟')]?.active&&at('龙门石窟')<at('麦积山石窟')&&/326 公里/.test((await rowOf(page,'龙门石窟')).way)&&/270 公里/.test((await rowOf(page,'麦积山石窟')).way),JSON.stringify(rows));
    const fare=await text(page,'[data-key="龙门石窟"] .how-compare');
    c('改打车后只报火车票，不把原路线的地铁和公交算进来',fare.includes('二等座 ¥188')&&!fare.includes('¥195'),fare);
    c('写明是哪天的记录',/2026-12-22 查好的例子/.test(await text(page,'.record-note')),await text(page,'.record-note'));
    c('句子换成示例的条件',/从 西安钟楼 出发/.test(await text(page,'.sentence')),await text(page,'.sentence'));
    c('打开的就是总结里说的那个地方',(await text(page,'.summary-line')).startsWith('龙门石窟'),await text(page,'.summary-line'));
    c('例子旁边就能换成自己的出发地',await page.locator('.record-note button').click().then(()=>page.locator('#ask-origin-input').isVisible())&&await page.evaluate(()=>document.activeElement.id)==='ask-origin-input','');
    await page.locator('[data-word="days"]').click();await page.locator('[data-word="days"]').click();
    await openHow(page,'麦积山石窟');c('往返明细都有',(await outbound(page,'麦积山石窟')).length>=4&&(await homeward(page,'麦积山石窟')).length>=4,'缺');
    c('整个过程没有发出查询',!['plan','leg','finish','ret','location','places'].some(k=>calls[k].length),JSON.stringify(Object.fromEntries(Object.entries(calls).map(([k,v])=>[k,v.length]))));
    await page.goBack();await page.locator('#open-example').waitFor();c('按返回回到首页',await page.locator('#result-section').isHidden(),'还在结果里');
  },
  // AMap's quota used up: the message itself offers the recording.
  async quota({page,c}){
    await chooseCity(page);await search(page);const b=page.locator('#feedback button',{hasText:'看这个例子'});await b.waitFor();await b.click();
    await page.locator('#results .spot-card').nth(5).waitFor({state:'attached'});c('额度用完时能从提示里打开例子',(await list(page)).length===6,'');
  },
  async partial({page,c,calls}){
    await chooseCity(page);await search(page);await waitDone(page);
    const before=await text(page,'.summary-line'),card=await openPlace(page,'杨柳青古镇');
    await card.locator('[data-act="reject"]').click();
    const left=await text(page,'.summary-line');
    c('部分线路限额时，排除后只统计剩余已查到的地点',before.includes('已查到 2 个，其中 2 个')&&left.includes('已查到 1 个，其中 1 个')&&left.includes('额度'),before+' / '+left);
    await card.getByRole('button',{name:'撤销'}).click();
    c('限额提示和已查数量随撤销恢复，不再请求总结',await text(page,'.summary-line')===before&&!calls.finish.length,await text(page,'.summary-line'));
  },
  async empty({page,calls,c}){
    await chooseCity(page);await search(page);await waitDone(page);
    c('一个都没查到时如实说，也不去写总结',/没查到可用的单程时间/.test(await text(page,'.summary-line'))&&!calls.finish.length,await text(page,'.summary-line'));
  },
  // A place turned down while the summary is written must not be named by it.
  async finishguard({page,c,resume}){
    await chooseCity(page);await search(page);await page.waitForFunction(()=>/写总结/.test(document.querySelector('.ap-head strong')?.textContent||''),null,{timeout:20000});
    const card=await openPlace(page,'杨柳青古镇');await card.locator('[data-act="reject"]').click();
    resume();await waitDone(page);
    const summary=(await page.locator('.summary-line').allTextContents()).join('');
    c('总结不提刚点了“不想去”的地方',!summary.includes('杨柳青'),summary);
    await card.getByRole('button',{name:'撤销'}).click();
    c('撤销能恢复查询中被排除的地点和总结',(await text(page,'.summary-line')).includes('杨柳青古镇'),await text(page,'#result-meta'));
    await openPlace(page,'杨柳青古镇');await card.locator('[data-act="reject"]').click();
    await page.reload();await reopenSaved(page,'北京');
    c('重开记录仍排除不想去的地点',(await rowOf(page,'杨柳青古镇')).rejected&&!(await page.locator('.summary-line').allTextContents()).join('').includes('杨柳青')&&(await text(page,'#result-meta')).includes('5 个地方'),await text(page,'#result-meta'));
    await card.getByRole('button',{name:'撤销'}).click();
    c('重开后也能撤销并恢复计数',minutes((await rowOf(page,'杨柳青古镇')).time)>0&&(await text(page,'#result-meta')).includes('6 个地方'),await text(page,'#result-meta'));
  },
  // Nothing filled in yet: the button leads to the empty word; a destination picked first is kept and looked up later.
  async origin({page,calls,c,size}){
    c('打开时就在等填出发地',await page.locator('#ask-origin-input').isVisible()&&await text(page,'#ask-send')==='先填从哪里出发',await text(page,'#ask-send'));
    await page.locator('#ask-send').click();
    c('点主按钮会回到“从哪里”，不发请求',await page.evaluate(()=>document.activeElement.id)==='ask-origin-input'&&!calls.plan.length,'');
    await page.locator('[data-word="hours"]').click();c('先点别的词，句子里仍写着“哪里”',/从 哪里 出发/.test(await text(page,'.sentence')),await text(page,'.sentence'));
    await page.locator('#direct > summary').click();c('提示先填出发地',/先在上面填从哪里出发/.test(await text(page,'#direct-hint')),await text(page,'#direct-hint'));
    await page.locator('#direct-input').fill(loadScenario('direct').search.q);const b=page.locator('#direct-results button').first();await b.waitFor();await b.click();
    c('先选了目的地：记住它，说明填好后自动查',/填好后自动查到“古北水镇/.test(await text(page,'#origin-alert')),await text(page,'#origin-alert'));
    await page.locator('[data-city="北京"]').click();await page.locator('#results .opened').waitFor();
    c('填好出发地就自动查它',calls.leg.length===1&&/古北水镇/.test(await text(page,'#results-title')),await text(page,'#results-title'));
  },
  // The other ways to say where from: typing, the current position, a point on the map.
  async from({page,c}){
    await page.locator('#ask-origin-input').fill('古北水镇');await page.locator('#ask-origin-results button').first().click();await page.locator('#origin-word',{hasText:'古北水镇'}).waitFor();c('输入后选一个',true);
    await page.locator('#origin-word').click();await page.locator('#ask-locate').click();await page.locator('#origin-alert').waitFor();
    c('不给位置权限时说明怎么办',/没有拿到位置权限|暂时定不到位置/.test(await text(page,'#origin-alert')),await text(page,'#origin-alert'));
    if(!withMap||!await waitForMap(page))return;
    await page.locator('#ask-mappick').click();await page.locator('#pick-cancel').waitFor();const m=await page.locator('#map-sdk').boundingBox();
    c('点图选点时地图够大',m.height>=300||m.height>=page.viewportSize().height*.8,`${Math.round(m.width)}×${Math.round(m.height)}`);
    await page.mouse.click(m.x+m.width*.5,m.y+m.height*.62);await page.locator('#ask-origin-input').waitFor({state:'hidden'});
    c('点一下地图就填好',!/古北水镇|哪里/.test(await text(page,'#origin-word'))&&await page.locator('#pick-banner').isHidden(),await text(page,'#origin-word'));
  },
  // The limit follows the number of days until the visitor sets it.
  async hours({page,c}){
    const h=()=>text(page,'[data-word="hours"]');await chooseCity(page);await setPref(page,'days','long');c('天数多了，单程上限跟着放宽',await h()==='5 小时',await h());
    await setPref(page,'hours','3');await setPref(page,'days','day');c('自己定过上限后不再被改',await h()==='3 小时',await h());
    await setPref(page,'hours','4');c('当天来回却要 4 小时，会提醒',/建议至少住一晚/.test(await text(page,'#ask-hint')),await text(page,'#ask-hint'));
  },
  // How the places were chosen, for whoever asks; the count of saved searches; deleting asks once.
  async about({page,c}){
    await chooseCity(page);c('没查过时不显示数字',!await page.locator('#saved-count').isVisible(),'显示了');await search(page);
    await page.waitForFunction(()=>/AI 提了 8 个，高德核对后留下 5 个（另补 1 个）/.test(document.querySelector('.ap-head strong')?.textContent||''));await waitDone(page);
    await page.locator('.about-round > summary').click();const t=await text(page,'.about-round');
    c('说明怎么挑的、哪些没列出来和原因',/AI 提了 8 个地方，用高德核对后留下 5 个，又按风格补了 1 个/.test(t)&&/某古寺：同类已选够/.test(t),t);
    c('查过一次后显示 1',await text(page,'#saved-count')==='1',await text(page,'#saved-count'));
    await page.locator('#show-saved').click();const del=page.locator('.saved-delete');await del.click();c('删除前再问一次',await del.innerText()==='再点一次删除'&&await page.locator('.saved-row').count()===1,await del.innerText());
    await del.click();c('再点一次才删',await page.locator('.saved-row').count()===0,'还在');await page.locator('#back-explore').click();c('返回还是刚才的结果',(await list(page)).length===6,'');
  },
};
const waitIdle=page=>page.waitForFunction(()=>!document.querySelector('#ask-form.busy'),null,{timeout:20000});
// Fixtures per flow: [scenario, mock options, extras].
const quotaError=()=>({status:502,json:{error:{code:'PROVIDER_LIMIT',message:'高德调用额度或频率受限，已停止本批查询。'}}});
// Keep the response pending until the action being tested, even on a busy machine.
function paused(options){
  const {promise,resolve}=Promise.withResolvers();
  return ['s6',options(promise),{resume:resolve}];
}
const SETUP={
  limit:()=>{let n=0;return ['s6',{handlers:{leg:async()=>{const k=n++;if(k===1)await sleep(700);return k===2?{status:429,json:{error:{code:'RATE_LIMITED',message:'操作太频繁了，请稍等一分钟再试。'}}}:undefined;}}}];},
  reopen:()=>['s6',{},{session:loadScenario('s2').session}],direct:()=>['direct'],origin:()=>['direct'],from:()=>['direct'],slowroute:()=>['s2'],
  midway:()=>paused(hold=>({legDelay:900,handlers:{leg:(_,i)=>i===5?hold:undefined}})),
  rows:()=>['s6',{handlers:{leg:b=>({杨柳青古镇:directRailLeg,清西陵:stationAfterLeg,正定古城:driveLeg,金山岭长城:shortWaitRailLeg})[b.spot.name]?.(b.spot),ret:b=>({杨柳青古镇:directRailBack,清西陵:stationAfterBack,正定古城:driveBack,金山岭长城:shortWaitRailBack})[b.spot.name]}}],
  slowrail:()=>['s6',{handlers:{leg:b=>({杨柳青古镇:slowRailLeg,清西陵:staleSlowLeg,正定古城:busLeg})[b.spot.name]?.(b.spot)}}],
  waiting:()=>paused(hold=>({handlers:{plan:(_,i)=>i?hold:sleep(1800),finish:()=>sleep(1200)}})),
  quota:()=>['s6',{handlers:{plan:quotaError}}],
  partial:()=>['s6',{handlers:{leg:(_,i)=>i>=2?quotaError():undefined}}],
  empty:()=>['s6',{handlers:{leg:()=>({status:404,json:{error:{code:'NO_ROUTE',message:'高德没有查到可用的路线。'}}})}}],
  finishguard:()=>paused(hold=>({handlers:{finish:()=>hold}})),
  about:()=>['s6',{legDelay:400,handlers:{plan:(b,n,fb)=>({...fb.json,checked:{proposed:8,kept:6,filled:1,dropped:[{name:'某古寺',reason:'同类已选够'},{name:'城里公园',reason:'离出发地太近（12 公里）'}]}})}}],
};
async function runFlow(name,size){
  const [scenario='s6',mock={},extra={}]=SETUP[name]?.()||[],run=await open(size,scenario,wrap(mock),extra),c=(n,ok,seen)=>check(size,name,n,ok,seen);
  try{await FLOWS[name]({...run,c,size,resume:extra.resume});c('页面不报错',!run.errors.length,run.errors.join(' | '));}finally{extra.resume?.();await run.close();}
}
// The fixtures' leg and return answers, in the shape the API sends.
function wrap(mock){const h=mock.handlers;if(!h)return mock;const as=(k,f)=>async(...a)=>{const v=await f(...a);return !v||'status' in v||k in v?v:{[k]:v};};return {...mock,handlers:{...h,...(h.leg?{leg:as('leg',h.leg)}:{}),...(h.ret?{ret:as('back',h.ret)}:{})}};}

const flows=opt('--flow')?opt('--flow').split(','):Object.keys(FLOWS);
shared=await chromium.launch(LAUNCH);
const queue=sizes.flatMap(size=>flows.map(f=>({size,f})));
await Promise.all(Array.from({length:Math.max(1,jobs)},async()=>{for(let t;(t=queue.shift());){
  try{await runFlow(t.f,t.size);}catch(e){check(t.size,t.f,'流程走得通',false,String(e.message||e).split('\n').filter(l=>/Timeout|waiting for|intercepts|Error|expected/i.test(l)).slice(0,3).join(' ⏎ ').replace(/\s+/g,' '));}
}}));
await shared.close();
for(const f of failures)console.log(`✗ ${f.size} · ${f.flow} · ${f.check} · 实测：${f.seen}`);
console.log(`流程检查：通过 ${passes.length} 项，失败 ${failures.length} 项（${sizes.length} 种尺寸 × ${flows.length} 个流程）`);
process.exitCode=failures.length?1:0;
