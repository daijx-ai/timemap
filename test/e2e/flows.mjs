// Interaction checks for results, cards and saved sessions, on every window size in harness.SIZES.
// All /api calls are answered from fixtures (harness.mockApi), so a run spends no AMap web-service or DeepSeek quota.
// The interactive map still loads from AMap as in matrix.mjs; --no-map blocks it (the page then shows its
// "map failed" notice, which on some layouts sits over buttons, so use it only for quick logic runs).
//   node test/e2e/flows.mjs [baseUrl] [--size iphone14,mac-1440] [--flow main,limit,reopen,direct,midway,busyclose,rows,slowrail,slowroute,waiting,reframe,example,empty,finishguard,relaxwait,origin,hours,progress,labels] [--no-map] [--jobs 3]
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
// "约 3小时1分" -> 181, "约 1小时" -> 60 (whole hours read without minutes); the "另留 10 分钟换乘" allowance is added by
// the caller.
const minutes=t=>{const m=String(t).match(/(\d+)小时(?:(\d+)分(?!钟))?|(\d+)分(?!钟)/);return m?(m[1]!=null?Number(m[1])*60+Number(m[2]||0):Number(m[3])):null;};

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
const DRAWER_MQ='(max-width:760px) and (min-height:501px), (max-width:760px) and (orientation:portrait)';
const visibleText=(page,sel)=>page.evaluate(sel=>{const e=document.querySelector(sel);return e&&!e.hidden&&e.getClientRects().length&&getComputedStyle(e).display!=='none'&&getComputedStyle(e).visibility!=='hidden'?e.textContent.trim():null;},sel);
async function waitDone(page){await page.waitForSelector('#ask-log > p.done, #ask-log > p.error, #ask-log > p.warning',{state:'attached',timeout:40000});await sleep(400);}
async function openHow(page,key){
  await page.evaluate(key=>{const card=[...document.querySelectorAll('#results .spot-card')].find(c=>c.dataset.key===key);card?.closest('details.over-group')?.setAttribute('open','');},key);
  await page.locator(`#results .spot-card[data-key="${key}"] details.how > summary`).click();
  await page.waitForFunction(key=>!![...document.querySelectorAll('#results .spot-card')].find(c=>c.dataset.key===key)?.querySelector('.return-slot .how-title, .return-slot .warning'),key,{timeout:10000}).catch(()=>{});
}
// Rows of the return part and its headline time.
const returnCheck=(page,key)=>page.evaluate(key=>{const card=[...document.querySelectorAll('#results .spot-card')].find(c=>c.dataset.key===key),slot=card?.querySelector('.return-slot');
  return {text:slot?.innerText.replace(/\s+/g,' ')||'',head:slot?.querySelector('.how-title + p')?.textContent||'',rows:[...(slot?.querySelectorAll('.journey > .leg')||[])].map(r=>r.innerText.replace(/\s+/g,' '))};},key);
// A pin is really visible when its centre is inside the map and nothing covers it. On compact layouts with the form
// open the map is a strip above or beside the form; there a small floating map button over a label is tolerated (a
// known limit of the frame margins), a panel or the edge of the map is not.
const pinsVisible=page=>page.evaluate(q=>{const map=document.querySelector('#map-sdk')?.getBoundingClientRect();if(!map)return {pins:0,bad:[]};
  // A label shrunk to a dot is a place on the map too: since 0.8.1 the dot sits on the place itself (it used to sit up to
  // 60px off), so it counts, checked for position only (a dot lies under the labels by design).
  const compact=matchMedia(q).matches,pins=[...document.querySelectorAll('#map-sdk .pin')].filter(p=>!p.classList.contains('dim'));
  const bad=pins.filter(p=>{const r=p.getBoundingClientRect(),x=(r.left+r.right)/2,y=(r.top+r.bottom)/2;if(x<map.left||x>map.right||y<map.top||y>map.bottom||x<0||y<0||x>innerWidth||y>innerHeight)return true;
    if(p.classList.contains('collapsed'))return false;
    const h=document.elementFromPoint(x,y);if(h&&(h===p||p.contains(h)))return false;return !(compact&&h?.closest('.map-toolbar,#open-results,.map-legend,#about-data'));}).map(p=>p.innerText.replace(/\s+/g,' '));
  return {pins:pins.length,bad};},COMPACT_MQ);
const isCompactPage=page=>page.evaluate(q=>matchMedia(q).matches,COMPACT_MQ);

let shared;const failures=[],passes=[];
function check(size,flow,name,ok,seen){(ok?passes:failures).push({size:size.name,flow,check:name,seen:ok?undefined:seen});}

const FLOWS={
  // s6: Beijing, classic+town → food first, prefer rail, 3 hours, two rounds.
  async main(size){
    // Weather for every place (the server now asks for all of them); one long "not yet forecast" line must wrap, not be cut.
    const longWeather=(b,n,fb)=>{if(n)return undefined;const days=[{date:'2026-12-20',day:'大雪',night:'小雪',high:'-1',low:'-10'},{date:'2026-12-21',day:'大雪',night:'小雪',high:'-1',low:'-10'}];
      return {...fb.json,weather:b.places.map((p,i)=>i===0?{name:p.name,days,outside:true,departure:'2026-12-26'}:{name:p.name,days:[{date:'2026-12-12',day:'大雪',night:'小雪',high:'0',low:'-8'},{date:'2026-12-13',day:'中雪',night:'小雪',high:'0',low:'-9'}],partial:true})};};
    let outsideName='';const weatherHandler=(b,n,fb)=>{if(!n)outsideName=b.places[0]?.name||'';return longWeather(b,n,fb);};
    const run=await open(size,'s6',{handlers:{finish:weatherHandler}}),{page,calls}=run,c=(n,ok,seen)=>check(size,'main',n,ok,seen);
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
      // A9: the folded row already says the places are over the limit; opened, no second heading repeats it.
      const over=await page.evaluate(()=>{const g=document.querySelector('#results details.over-group');if(!g)return null;g.open=true;const extra=[...g.children].filter(e=>!e.matches('summary,.spot-card')).map(e=>e.textContent.trim());g.open=false;return {summary:g.querySelector('summary').textContent,extra};});
      c('A9 超时组展开后只有折叠行一处说明，没有重复的二级标题',!!over&&/超出你设的 \d 小时/.test(over.summary)&&!over.extra.length,JSON.stringify(over));
      // A12: a departure beyond the forecast reads shortly, with the nearest days after it.
      const wx=await page.evaluate(k=>[...document.querySelectorAll('#results .spot-card')].find(c=>c.dataset.key===k)?.querySelector('.weather')?.textContent||'',outsideName);
      c('A12 出发日没有预报时写“出发日还没有预报（只有 4 天内），近期：…”',wx.startsWith('出发日还没有预报（只有 4 天内），近期：')&&/\d+\/\d+ 大雪/.test(wx),`${outsideName}: ${wx}`);
      const partial=await page.evaluate(()=>[...document.querySelectorAll('#results .weather')].some(e=>e.textContent.includes('之后几天还没有预报')));
      c('A12 保留“之后几天还没有预报”',partial,'没有');
      const cut=await page.evaluate(()=>[...document.querySelectorAll('#results .weather')].filter(e=>e.offsetParent&&e.scrollWidth>e.clientWidth+1).map(e=>e.textContent.slice(0,40)));
      c('b 天气整行显示，不被省略号截断',!cut.length,cut.join(' | '));
      const noWeather=await page.evaluate(()=>[...document.querySelectorAll('#results .spot-card:not(.rejected)')].filter(c=>c.querySelector('.headline strong')&&!c.querySelector('.weather')).map(c=>c.dataset.key));
      c('b 每张查到时间的卡片都有天气行',!noWeather.length,noWeather.join(','));
      // g: an open "怎么去" survives "喜欢这类".
      const first=page.locator('#results .spot-card[data-key="杨柳青古镇"]');
      await first.locator('details.how > summary').click();
      await page.waitForFunction(()=>/返程/.test(document.querySelector('#results .spot-card[data-key="杨柳青古镇"] .return-slot')?.textContent||''),null,{timeout:10000}).catch(()=>{});
      await first.locator('[data-act="like"]').click();
      const g=await first.evaluate(card=>({open:card.querySelector('details.how')?.open,text:card.querySelector('[data-act="like"]')?.textContent,pressed:card.querySelector('[data-act="like"]')?.getAttribute('aria-pressed')}));
      c('g 点“喜欢这类”后明细仍展开、按钮变“已喜欢这类”',g.open===true&&g.text==='已喜欢这类'&&g.pressed==='true',JSON.stringify(g));
      // B4: the first 喜欢/不想去 of the visit says it is remembered, once.
      const fb1=await visibleText(page,'#feedback');
      c('B4 第一次点“喜欢这类”提示“已记下，再推一批时会参考”（看得见）',fb1==='已记下，再推一批时会参考',String(fb1));
      await page.evaluate(()=>{document.querySelector('#feedback').textContent='';});
      // i: rows add up to the card's time; none of the old wording.
      const o=await outboundCheck(page,'杨柳青古镇'),sum=sumRows(o.rows),card=minutes(o.card);
      c('i 杨柳青明细之和等于卡片时长',sum!=null&&card!=null&&Math.abs(sum-card)<=1,`card=${o.card} rows=${o.rows.join(' / ')}`);
      const text=await page.innerText('#results');
      c('i 没有“坐高铁/火车到”“终点”“不分仓位级别”',!/坐高铁\/火车到|终点|不分仓位级别/.test(text),text.match(/.{0,20}(坐高铁\/火车到|终点|不分仓位级别).{0,20}/)?.[0]);
      // f: a card turned down stays in its group after closing and reopening the results.
      const before=await groupOf(page,'清西陵');
      await page.locator('#results .spot-card[data-key="清西陵"] [data-act="reject"]').click();
      const fb2=await page.textContent('#feedback');
      c('B4 之后点“不想去”不再重复提示',!fb2.includes('已记下，再推一批时会参考'),fb2);
      await page.locator('#close-results').click();
      await page.locator('#open-results').click();
      const after=await groupOf(page,'清西陵'),rejectedText=await page.locator('#results .spot-card[data-key="清西陵"]').innerText();
      c('f “不想去”的卡关掉再打开仍在原组',before&&before===after&&/不再推荐 清西陵/.test(rejectedText),`before=${before} after=${after} text=${rejectedText}`);
      // f: "按这句再推" (was 换一批) with an empty box still asks for a new batch.
      const sendText=await page.textContent('#next-round .next-custom button[type="submit"]');
      c('A10 输入框旁的按钮写“按这句再推”',sendText.trim()==='按这句再推',sendText);
      const ph=await page.evaluate(()=>{const i=document.querySelector('#next-round .next-custom input'),cs=getComputedStyle(i,'::placeholder'),ctx=document.createElement('canvas').getContext('2d');
        ctx.font=`${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;const ics=getComputedStyle(i);
        return {placeholder:i.placeholder,need:Math.ceil(ctx.measureText(i.placeholder).width),have:Math.floor(i.clientWidth-parseFloat(ics.paddingLeft)-parseFloat(ics.paddingRight))};});
      c('A10 输入框里的例子整句放得下，不被截断',ph.need<=ph.have,JSON.stringify(ph));
      await page.locator('#next-round input').fill('');
      await page.locator('#next-round .next-custom button[type="submit"]').click();
      await waitRound(page,2);
      const plan2=calls.plan[1];
      c('f 空输入点“按这句再推”发出 /api/ask/plan',calls.plan.length===2,`plan calls=${calls.plan.length}`);
      // A14: the round-2 preference line may take two lines instead of being cut to one.
      const bar=await page.evaluate(()=>{const e=document.querySelector('#results .profile-bar');if(!e)return null;const el=[e,...e.querySelectorAll('*')].find(x=>getComputedStyle(x).webkitLineClamp==='2')||e,cs=getComputedStyle(el);
        return {ws:cs.whiteSpace,clamp:cs.webkitLineClamp,paddingBottom:cs.paddingBottom,lines:Math.round(el.clientHeight/parseFloat(cs.lineHeight)*10)/10,text:e.textContent.length};});
      c('A14 偏好条最多 2 行，不再单行截断',!!bar&&bar.ws!=='nowrap'&&bar.clamp==='2',JSON.stringify(bar));
      // Overflow is clipped at the padding edge: bottom padding on the clamped element let the top of a third line show.
      c('A14 做两行截断的元素下内边距为 0，第 3 行不会从底部露出来',!!bar&&bar.paddingBottom==='0px',JSON.stringify(bar));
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
      c('h 提示有几个没来得及查，并指向卡片上的“重新查”',/没来得及查/.test(st.log)&&/重新查/.test(st.log),st.log);
      // h2: a place skipped by the rate limit can be checked again from its card.
      const failKey=await page.evaluate(()=>[...document.querySelectorAll('#results .spot-card')].find(c=>c.querySelector('[data-act="retry"]'))?.dataset.key);
      if(failKey){
        const before=calls.leg.length;
        await page.evaluate(k=>{const card=[...document.querySelectorAll('#results .spot-card')].find(c=>c.dataset.key===k);card.closest('details.over-group')?.setAttribute('open','');},failKey);
        await page.locator(`#results .spot-card[data-key="${failKey}"] [data-act="retry"]`).click();
        const ok=await page.waitForFunction(k=>!![...document.querySelectorAll('#results .spot-card')].find(c=>c.dataset.key===k)?.querySelector('.headline strong'),failKey,{timeout:8000}).then(()=>true,()=>false);
        c('h 点“重新查”只为这一个地方再查一次，查到后显示时间',ok&&calls.leg.length===before+1,`leg calls ${before}→${calls.leg.length}`);
      }else c('h 没来得及查的卡片上有“重新查”',false,'没有 [data-act=retry]');
      // i: Yangliuqing now goes by rail (both ways over 3 hours) and sits in the folded group.
      await page.locator('#results details.over-group > summary').click();
      await page.locator('#results .spot-card[data-key="杨柳青古镇"] details.how > summary').click();
      const o=await outboundCheck(page,'杨柳青古镇'),sum=sumRows(o.rows),card=minutes(o.card);
      c('i 高铁明细各行之和等于卡片时长',o.rows.length>=4&&sum!=null&&Math.abs(sum-card)<=1,`card=${o.card} sum=${sum} rows=${o.rows.join(' / ')}`);
      c('i 高铁明细拆出市内、进站候车、车次、打车',/市内到/.test(o.rows[0])&&/^② 进站候车/.test(o.rows[1])&&/G17/.test(o.rows[2])&&/打车到景区/.test(o.rows[3])&&!o.rows.some(r=>/进站预留/.test(r)),o.rows.join(' / '));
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
      const h1=await page.textContent('#saved h1');
      c('A11 “查过的”页面标题叫“查过的”',h1.trim()==='查过的',h1);
      await page.locator('#saved-list .saved-row').filter({hasText:`从${s2.origin.name}出发`}).locator('button',{hasText:'重新打开'}).click();
      await page.waitForSelector('#result-section:not([hidden])');
      const fb=await page.textContent('#feedback');
      c('A11 重新打开时提示“之前查过的结果，出发前请再查一次。”',fb==='之前查过的结果，出发前请再查一次。',fb);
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
      // s (audit: results under the fold on every size): scrolled to the bottom, open, type; the first result must be in view.
      await page.evaluate(()=>{const pl=document.querySelector('#planner');pl.scrollTop=pl.scrollHeight;});
      await page.locator('#direct > summary').click();
      await page.locator('#direct-input').click();
      await page.locator('#direct-input').fill(loadScenario('direct').search.q);
      await page.waitForSelector('#direct-results button',{timeout:8000});await sleep(700);
      const vis=await page.evaluate(()=>{const b=document.querySelector('#direct-results button'),r=b.getBoundingClientRect(),pl=document.querySelector('#planner').getBoundingClientRect();
        const inView=r.top>=Math.max(0,pl.top)-1&&r.bottom<=Math.min(innerHeight,pl.bottom)+1&&r.left>=-1&&r.right<=innerWidth+1,h=document.elementFromPoint((r.left+r.right)/2,(r.top+r.bottom)/2);
        return {inView,hit:!!h&&(h===b||b.contains(h)),rect:[Math.round(r.top),Math.round(r.bottom)],planner:[Math.round(pl.top),Math.round(pl.bottom)],overflow:document.documentElement.scrollWidth-innerWidth};});
      c('s 搜索结果第一个完整出现在可视区域',vis.inView&&vis.hit,JSON.stringify(vis));
      c('s 页面没有横向滚动',vis.overflow<=0,JSON.stringify(vis));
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
      const st=await page.evaluate(()=>{const n=document.querySelector('#saved-count');return {rows:document.querySelectorAll('#saved-list .saved-row').length,count:n.textContent,countShown:!n.hidden&&n.getClientRects().length>0&&getComputedStyle(n).display!=='none',empty:document.querySelector('#saved-list h3')?.textContent||''};});
      c('j 查询中点“喜欢”后刷新，“查过的”里没有没查完的会话',busy&&st.rows===0&&st.count==='0',`clicked while busy=${busy} rows=${st.rows}`);
      c('A11 空状态写“还没有查过的记录”',st.empty==='还没有查过的记录',st.empty);
      c('B7 没有记录时顶栏不显示数字 0',!st.countShown,JSON.stringify(st));
      check(size,'midway','无页面报错',!run.errors.length,run.errors.join(' | '));
    }finally{await run.close();}
  },

  // k (audit P0 #0 leftover): closing the results while a round runs must leave them reachable once it ends.
  async busyclose(size){
    const run=await open(size,'s6',{legDelay:900}),{page}=run,c=(n,ok,seen)=>check(size,'busyclose',n,ok,seen);
    try{
      await chooseCity(page);await page.locator('#ask-send').click();
      await page.waitForSelector('#results .spot-card',{timeout:15000});await sleep(200);
      await page.locator('#close-results').click();
      await waitDone(page);
      const st=await page.evaluate(()=>{const sec=document.querySelector('#result-section'),r=sec.getBoundingClientRect(),shown=!sec.hidden&&getComputedStyle(sec).display!=='none'&&r.width>0&&r.height>0;
        const btn=document.querySelector('#open-results'),b=btn.getBoundingClientRect(),h=document.elementFromPoint(b.left+b.width/2,b.top+b.height/2);return {shown,btn:!btn.hidden&&b.width>0,hit:!!h&&(h===btn||btn.contains(h))};});
      c('k 查询中收起结果，查完不会自己弹出来',!st.shown,JSON.stringify(st));
      c('k 查询中收起结果，查完“返回上次结果”可见可点',st.btn&&st.hit,JSON.stringify(st));
      await page.locator('#open-results').click();
      await page.waitForFunction(()=>{const sec=document.querySelector('#result-section'),r=sec.getBoundingClientRect();return !sec.hidden&&getComputedStyle(sec).display!=='none'&&r.height>0&&document.querySelectorAll('#results .spot-card').length>=4;},null,{timeout:5000}).then(()=>c('k 点“返回上次结果”看到这一轮的卡片',true),()=>c('k 点“返回上次结果”看到这一轮的卡片',false,'没有显示结果'));
      // A direct lookup after closing the results shows its own result.
      await page.locator('#close-results').click();
      await page.locator('#direct > summary').click();await page.locator('#direct-input').fill(loadScenario('direct').search.q);
      await page.locator('#direct-results button').first().click();
      await page.waitForFunction(()=>{const sec=document.querySelector('#result-section'),r=sec.getBoundingClientRect();return !sec.hidden&&getComputedStyle(sec).display!=='none'&&r.height>0&&!!document.querySelector('#results .spot-card .spot-actions');},null,{timeout:12000}).then(()=>c('k 收起后直接查，结果面板会出来',true),()=>c('k 收起后直接查，结果面板会出来',false,'面板没出来'));
      check(size,'busyclose','无页面报错',!run.errors.length,run.errors.join(' | '));
    }finally{await run.close();}
  },
  // i (outbound and return rows add up): a direct rail card, a station card with a bus after the train, a drive card.
  async rows(size){
    const run=await open(size,'s6',{handlers:{
      leg:(b)=>b.spot.name==='杨柳青古镇'?{leg:directRailLeg(b.spot)}:b.spot.name==='清西陵'?{leg:stationAfterLeg(b.spot)}:b.spot.name==='正定古城'?{leg:driveLeg(b.spot)}:b.spot.name==='金山岭长城'?{leg:shortWaitRailLeg(b.spot)}:undefined,
      ret:(b)=>b.spot.name==='杨柳青古镇'?{back:directRailBack}:b.spot.name==='清西陵'?{back:stationAfterBack}:b.spot.name==='正定古城'?{back:driveBack}:b.spot.name==='金山岭长城'?{back:shortWaitRailBack}:undefined}}),{page}=run,c=(n,ok,seen)=>check(size,'rows',n,ok,seen);
    try{
      await chooseCity(page);await page.locator('[data-group="hours"] button[data-v="4"]').click();
      await page.locator('#ask-send').click();await waitDone(page);
      for(const key of ['杨柳青古镇','清西陵','金山岭长城']){
        await openHow(page,key);
        const o=await outboundCheck(page,key),sum=sumRows(o.rows),card=minutes(o.card);
        c(`i ${key} 去程各行之和等于卡片时长`,sum!=null&&card!=null&&Math.abs(sum-card)<=1,`card=${o.card} sum=${sum} rows=${o.rows.join(' / ')}`);
        const k=o.rows.findIndex(r=>/候车/.test(r)),train=o.rows.findIndex(r=>/G1156|G153|G2601/.test(r));
        c(`i ${key} 有“候车”一行，紧挨在车次前`,k>=0&&train===k+1,o.rows.join(' / '));
        // A3: AMap's own wait and the added station time are one row, "进站候车".
        const one=rows=>rows.filter(r=>/候车|进站预留/.test(r)).length===1&&rows.some(r=>/进站候车 约 /.test(r))&&!rows.some(r=>/进站预留/.test(r));
        c(`A3 ${key} 去程只有一行“进站候车”，没有单独的“进站预留”`,one(o.rows),o.rows.join(' / '));
        c(`A3 ${key} 去程不列 0 分钟的行`,!o.rows.some(r=>/(?<![\d小时])0分/.test(r)),o.rows.join(' / '));
        const ret=await returnCheck(page,key),rs=sumRows(ret.rows),head=minutes(ret.head);
        c(`i ${key} 返程各行之和等于返程时长`,rs!=null&&head!=null&&Math.abs(rs-head)<=1,`head=${ret.head} sum=${rs} rows=${ret.rows.join(' / ')}`);
        const rk=ret.rows.findIndex(r=>/进站候车/.test(r)),rt=ret.rows.findIndex(r=>/G1157|G154|G2602/.test(r));
        c(`A3 ${key} 返程也只有一行“进站候车”，紧挨在车次前`,one(ret.rows)&&rk>=0&&rt===rk+1,ret.rows.join(' / '));
        // A4: a card that goes by rail keeps the 12306 link and the station note.
        const foot=await page.evaluate(k=>{const card=[...document.querySelectorAll('#results .spot-card')].find(c=>c.dataset.key===k);return {links:[...card.querySelectorAll('.how-body .route-actions a')].map(a=>a.textContent.trim()),fine:card.querySelector('.how-body > .fineprint')?.textContent||''};},key);
        c(`A4 ${key} 坐火车的卡有 12306 链接和进站说明`,foot.links.includes('12306 查车次')&&/含 30 分钟进站，车次、票价和余票以 12306 为准/.test(foot.fine),JSON.stringify(foot));
      }
      const st=await outboundCheck(page,'清西陵');
      // AMap's wait is 2002 s, already over 30 minutes, so nothing is added; rows round together, so it reads 33 or 34
      // minutes (was 1小时34分 with the bus folded in).
      c('i 下车后的公交单列一行，进站候车约 33–34 分',st.rows.some(r=>/承德南/.test(r)&&/承德站/.test(r)&&/1小时(?!\d)|60分/.test(r))&&st.rows.some(r=>/进站候车 约 3[34]分/.test(r)),st.rows.join(' / '));
      // 杨柳青古镇: AMap waits 1730 s and 70 s are added; 金山岭长城: AMap waits 600 s and 1200 s are added (both ways).
      const ylq=await outboundCheck(page,'杨柳青古镇');
      c('A3 高德候车 1730 秒、补 70 秒：去程“进站候车 约 30分”',ylq.rows.some(r=>/进站候车 约 30分/.test(r)),ylq.rows.join(' / '));
      const jo=await outboundCheck(page,'金山岭长城'),jr=await returnCheck(page,'金山岭长城');
      c('A3 高德候车 600 秒、补 1200 秒：去程和返程都是“进站候车 约 30分”',jo.rows.some(r=>/进站候车 约 30分/.test(r))&&jr.rows.some(r=>/进站候车 约 30分/.test(r)),`去程 ${jo.rows.join(' / ')} · 返程 ${jr.rows.join(' / ')}`);
      await openHow(page,'正定古城');
      const d=await returnCheck(page,'正定古城');
      c('i 自驾卡的返程只写自驾，不列火车',/自驾 约/.test(d.text)&&!/G9999|高铁|火车/.test(d.text)&&!d.rows.length,d.text);
      const df=await page.evaluate(()=>{const card=[...document.querySelectorAll('#results .spot-card')].find(c=>c.dataset.key==='正定古城');return {links:[...card.querySelectorAll('.how-body .route-actions a')].map(a=>a.textContent.trim()),fine:card.querySelector('.how-body > .fineprint')?.textContent||''};});
      c('A4 自驾卡底部没有 12306 和任何铁路字样，写“自驾不含油费”',!/12306|高铁|火车|车次|进站/.test(df.links.join(' ')+df.fine)&&df.fine.includes('自驾不含油费'),JSON.stringify(df));
      check(size,'rows','无页面报错',!run.errors.length,run.errors.join(' | '));
    }finally{await run.close();}
  },
  // l: prefer rail with a G-train route that is far slower than the car, and a stored slow flag that is not slow.
  async slowrail(size){
    const run=await open(size,'s6',{handlers:{leg:(b)=>b.spot.name==='杨柳青古镇'?{leg:slowRailLeg(b.spot)}:b.spot.name==='清西陵'?{leg:staleSlowLeg(b.spot)}:b.spot.name==='正定古城'?{leg:busLeg(b.spot)}:undefined}}),{page}=run,c=(n,ok,seen)=>check(size,'slowrail',n,ok,seen);
    try{
      await chooseCity(page);await page.locator('[data-group="mode"] button[data-v="rail"]').click();
      await page.locator('#ask-send').click();await waitDone(page);
      const card=k=>page.evaluate(k=>{const el=[...document.querySelectorAll('#results .spot-card')].find(c=>c.dataset.key===k);return {headline:el?.querySelector('.headline')?.innerText.replace(/\s+/g,' ')||'',modes:el?.querySelector('.modes')?.innerText.replace(/\s+/g,' ')||''};},k);
      const a=await card('杨柳青古镇');
      c('l 高铁比自驾慢太多时卡片写明原因',/高铁\+打车 约 3小时17分，比自驾慢太多/.test(a.modes)&&/自驾 约 1小时20分/.test(a.modes),JSON.stringify(a));
      await openHow(page,'杨柳青古镇');
      const how=await page.locator('#results .spot-card[data-key="杨柳青古镇"] .how-compare').innerText();
      c('l “怎么去”不把 G 字头列车叫慢车',!/慢车/.test(how)&&/G3078/.test(how),how);
      const b=await card('清西陵');
      c('l 三苏祠这类 1.5 倍的高铁仍按高铁显示',/约 2小时15分/.test(b.headline)&&/高铁/.test(b.headline),JSON.stringify(b));
      const bus=await page.evaluate(()=>[...document.querySelectorAll('#results .spot-card')].find(c=>c.dataset.key==='正定古城')?.querySelector('.headline .mode')?.textContent||'');
      c('A13 优先高铁但只查到公交时写“公共交通（没查到高铁）”',bus==='公共交通（没查到高铁）',bus);
      check(size,'slowrail','无页面报错',!run.errors.length,run.errors.join(' | '));
    }finally{await run.close();}
  },
  // m: a very slow route (涠洲岛, saved as suspect 'ferry') shows AMap's time as a reference and never claims a boat.
  async slowroute(size){
    const run=await open(size,'s2'),{page}=run,c=(n,ok,seen)=>check(size,'slowroute',n,ok,seen);
    try{
      await chooseCity(page,'广州');await page.locator('#ask-send').click();await waitDone(page);
      await openHow(page,'涠洲岛');
      const t=await page.evaluate(()=>{const el=[...document.querySelectorAll('#results .spot-card')].find(c=>c.dataset.key==='涠洲岛');return {card:el?.innerText.replace(/\s+/g,' ')||'',big:el?.querySelector('.headline strong')?.textContent||'',how:el?.querySelector('.how-body')?.innerText.replace(/\s+/g,' ')||''};});
      c('m 很慢的路线写“仅供参考”，不断言要坐船',/仅供参考/.test(t.card)&&!/最后一段要坐船|没算进时间圈/.test(t.card),t.card.slice(0,240));
      c('m 卡片大字时长和“怎么去”一致',!!t.big&&t.how.includes(t.big.replace(/^约 /,'')),`big=${t.big} how=${t.how.slice(0,160)}`);
      check(size,'slowroute','无页面报错',!run.errors.length,run.errors.join(' | '));
    }finally{await run.close();}
  },
  // n: waiting texts match what happens; the next round shows "准备中" on every layout.
  async waiting(size){
    const run=await open(size,'s6',{handlers:{plan:async(b,n)=>{if(n===1)await sleep(2500);},finish:async(b,n)=>{if(n===0)await sleep(1800);}}}),{page}=run,c=(n,ok,seen)=>check(size,'waiting',n,ok,seen);
    try{
      await chooseCity(page);
      const hint=await page.textContent('#ask-hint');c('n 提示不承诺“约 5 秒”',hint==='约 10 秒列出地方，半分钟内查完时间',hint);
      await page.locator('#ask-send').click();
      await page.waitForFunction(()=>/正在写总结、查天气/.test(document.querySelector('.summary-line')?.textContent||''),null,{timeout:20000});
      const st=await page.evaluate(()=>({head:document.querySelector('#ask-log .ap-head strong')?.textContent||'',button:document.querySelector('#ask-send')?.textContent||''}));
      c('n 写总结这一步标题和按钮都换掉',st.head==='查天气、写总结…'&&st.button==='正在写总结…',JSON.stringify(st));
      await waitRound(page,1);
      await page.locator('#next-round .primary-chip').click();await sleep(500);
      const r2=await page.evaluate(()=>({meta:document.querySelector('#result-meta')?.textContent||'',stale:document.querySelector('#results')?.classList.contains('stale')}));
      const compact=await isCompactPage(page);
      c('n 第 2 轮开始后马上显示“第 2 轮 · 准备中”',r2.meta.includes('第 2 轮 · 准备中'),r2.meta);
      if(!compact)c('n 桌面上旧卡片变淡',r2.stale===true,JSON.stringify(r2));
      await waitRound(page,2);
      check(size,'waiting','无页面报错',!run.errors.length,run.errors.join(' | '));
    }finally{await run.close();}
  },
  // o: "不想去" on another card keeps the selected place; closing the results frames every place again.
  async reframe(size){
    if(!withMap)return;
    const run=await open(size,'s6'),{page}=run,c=(n,ok,seen)=>check(size,'reframe',n,ok,seen);
    try{
      await chooseCity(page);await page.locator('[data-group="hours"] button[data-v="5"]').click();await page.locator('#ask-send').click();await waitDone(page);
      const keys=await page.$$eval('#results .spot-card:not(.rejected)',x=>x.filter(c=>c.offsetParent).map(c=>c.dataset.key));
      await page.locator(`#results .spot-card[data-key="${keys[0]}"] .spot-pick`).click();await sleep(800);
      await page.locator(`#results .spot-card[data-key="${keys[1]}"] [data-act="reject"]`).click();await sleep(800);
      const sel=await page.evaluate(k=>({active:[...document.querySelectorAll('#results .spot-card')].find(c=>c.dataset.key===k)?.classList.contains('active'),seeAll:!document.querySelector('#see-all')?.hidden}),keys[0]);
      c('o 对别的卡点“不想去”，已选中的地方保持选中',sel.active===true&&sel.seeAll,JSON.stringify(sel));
      await page.locator('#close-results').click();await sleep(1800);
      // pins=0 in long full runs was the map SDK still loading, not places off screen: wait for it, and say so if it never comes.
      const ready=await page.waitForSelector('#map-sdk .pin',{state:'attached',timeout:20000}).then(()=>true,()=>false);
      if(!ready){c('o 地图加载出来才能看地点',false,'20 秒内地图上没有任何标记');return;}
      await sleep(600);
      const v=await pinsVisible(page);
      c('o 收起结果后，上限内的地点都在地图可见区',v.pins>=3&&!v.bad.length,`pins=${v.pins} 不可见：${v.bad.join('；')}`);
      check(size,'reframe','无页面报错',!run.errors.length,run.errors.join(' | '));
    }finally{await run.close();}
  },
  // q: "看这次实测" opens the recorded 西安 result at once and sends no AI request (Gemini review 2026-12-11).
  async example(size){
    const run=await open(size,'s6'),{page,calls}=run,c=(n,ok,seen)=>check(size,'example',n,ok,seen);
    try{
      await page.locator('#open-example').click();await page.waitForSelector('#results .spot-card',{timeout:8000});await sleep(600);
      const v=await page.evaluate(()=>({cards:document.querySelectorAll('#results .spot-card').length,title:document.querySelector('#results-title')?.textContent,note:document.querySelector('.example-source')?.innerText}));
      c('q “看这次实测”直接打开西安的结果',v.cards===6&&/西安钟楼/.test(v.title),JSON.stringify(v));
      const link=page.locator('#data-info a');
      c('q 源码只放在数据说明里',await page.locator('#results a[href*=github]').count()===0&&await link.getAttribute('href')==='https://github.com/daijx-ai/timemap','');
      const longmen=page.locator('#results [data-key="龙门石窟"]'),maiji=page.locator('.over-group [data-key="麦积山石窟"]');
      c('q 326 公里的龙门石窟在 3 小时内，270 公里的麦积山石窟超时',(await longmen.innerText()).includes('2小时57分')&&!await page.locator('.over-group [data-key="龙门石窟"]').count()&&await maiji.isVisible()&&(await maiji.innerText()).includes('3小时22分'),'');
      await maiji.locator('.how > summary').click();
      await maiji.locator('.return-slot .how-title',{hasText:'返程'}).waitFor();
      const queries=['plan','leg','finish','ret','location','places'].filter(k=>calls[k].length);
      c('q 打开实测和超时景点的路线不发查询',!queries.length,queries.join(', '));
      c('q 提示说明这是哪天的实测',/2026-12-22/.test(v.note||''),v.note);
      check(size,'example','无页面报错',!run.errors.length,run.errors.join(' | '));
    }finally{await run.close();}
    // AMap's quota used up: the note itself offers the recorded result (user 2026-12-11: reviewers must not be turned away).
    const run2=await open(size,'s6',{handlers:{plan:()=>({status:502,json:{error:{code:'PROVIDER_LIMIT',message:'高德调用额度或频率受限，已停止本批查询。'}}})}});
    try{
      const p2=run2.page;await chooseCity(p2);await p2.locator('#ask-send').click();
      const btn=p2.locator('#feedback button',{hasText:'看这次实测'});await btn.waitFor({timeout:8000});
      if(!await btn.isVisible())await p2.evaluate(()=>document.querySelector('#feedback button')?.scrollIntoView());
      await btn.click();await p2.waitForSelector('#results .spot-card',{timeout:8000});
      c('q 高德额度用完时，提示里的“看这次实测”能直接打开结果',(await p2.locator('#results .spot-card').count())===6,'');
    }catch(e){c('q 高德额度用完时，提示里的“看这次实测”能直接打开结果',false,String(e.message).split('\n')[0]);}
    finally{await run2.close();}
  },
  // p: when no place got a usable time, no summary request is sent and the line says so.
  async empty(size){
    const run=await open(size,'s6',{handlers:{leg:()=>({status:404,json:{error:{code:'NO_ROUTE',message:'高德没有查到可用的路线。'}}})}}),{page,calls}=run,c=(n,ok,seen)=>check(size,'empty',n,ok,seen);
    try{
      await chooseCity(page);await page.locator('#ask-send').click();await waitDone(page);
      const line=await page.textContent('#results .summary-line');
      c('p 一个时间都没查到时不发总结请求',calls.finish.length===0,`finish calls=${calls.finish.length}`);
      c('p 总结如实说没查到',/没查到可用的单程时间/.test(line)&&!/排好了/.test(line),line);
      check(size,'empty','无页面报错',!run.errors.length,run.errors.join(' | '));
    }finally{await run.close();}
  },
  // q: buttons in the results during a running request.
  async finishguard(size){
    const run=await open(size,'s6',{handlers:{finish:async()=>{await sleep(2500);}}}),{page}=run,c=(n,ok,seen)=>check(size,'finishguard',n,ok,seen);
    try{
      await chooseCity(page);await page.locator('#ask-send').click();
      await page.waitForFunction(()=>/正在写总结、查天气/.test(document.querySelector('.summary-line')?.textContent||''),null,{timeout:20000});
      // The fixture summary names 杨柳青古镇; it is turned down before the summary comes back.
      await page.evaluate(()=>{const card=[...document.querySelectorAll('#results .spot-card')].find(c=>c.dataset.key==='杨柳青古镇');card?.closest('details.over-group')?.setAttribute('open','');card?.querySelector('[data-act="reject"]')?.click();});
      await waitRound(page,1);await sleep(300);
      const line=await page.textContent('#results .summary-line');
      c('q 总结不点名刚点了“不想去”的地方',!line.includes('杨柳青古镇'),line);
      // A new search: the old cards stay on a desktop screen until the plan is back; touching them must not break.
      const run2plan=page.waitForRequest(r=>r.url().includes('/api/ask/plan'));
      // Same conditions would continue with round 2 ("再推一批"); a changed limit starts a new search.
      await page.evaluate(()=>document.querySelector('[data-group="hours"] button[data-v="4"]').click());
      await page.locator('#ask-form').evaluate(f=>f.requestSubmit());await run2plan.catch(()=>{});
      await page.evaluate(()=>{for(const b of document.querySelectorAll('#results .spot-card [data-act="like"]'))b.click();const d=document.querySelector('#results .spot-card details.how');if(d)d.open=true;});
      await sleep(600);
      check(size,'finishguard','新查询开始后点旧卡片不报错',!run.errors.length,run.errors.join(' | '));
      await waitRound(page,1);
    }finally{await run.close();}
  },
  // r: "放宽" is offered only after the summary is back, so the summary cannot overwrite it.
  async relaxwait(size){
    const run=await open(size,'s6',{handlers:{plan:(b,n)=>undefined,finish:async(b,n)=>{if(n===1)await sleep(2500);}}}),{page}=run,c=(n,ok,seen)=>check(size,'relaxwait',n,ok,seen);
    try{
      await chooseCity(page);await page.locator('#ask-send').click();await waitRound(page,1);
      await page.locator('#next-round .primary-chip').click();
      await page.waitForFunction(()=>/正在写总结、查天气/.test(document.querySelector('.summary-line')?.textContent||''),null,{timeout:20000});
      const during=await page.locator('#results .no-fit-actions button').count();
      c('r 写总结期间不出“放宽”按钮',during===0,`buttons=${during}`);
      await waitRound(page,2);
      const after=await page.locator('#results .no-fit-actions button').allTextContents();
      c('r 总结回来后出“单程放宽到”',after.some(t=>t.startsWith('单程放宽到')),after.join(' | '));
      check(size,'relaxwait','无页面报错',!run.errors.length,run.errors.join(' | '));
    }finally{await run.close();}
  },
  // B1 + B5: no origin yet. The main button still answers (back to step 1, focus, a hint) and a destination picked
  // first is remembered and looked up as soon as the origin is chosen.
  async origin(size){
    const run=await open(size,'direct'),{page,calls}=run,c=(n,ok,seen)=>check(size,'origin',n,ok,seen);
    try{
      const disabled=await page.evaluate(()=>document.querySelector('#ask-send').disabled);
      c('B1 没选出发地时“找找能去哪”仍可点（不用 disabled）',!disabled,`disabled=${disabled}`);
      await page.evaluate(()=>{const pl=document.querySelector('#planner');pl.scrollTop=pl.scrollHeight;window.scrollTo(0,document.documentElement.scrollHeight);});
      let clicked=true;await page.locator('#ask-send').click({timeout:3000}).catch(()=>{clicked=false;});
      await sleep(1000);
      const st=await page.evaluate(()=>{const a=document.querySelector('#origin-alert'),inp=document.querySelector('#ask-origin-input'),r=inp.getBoundingClientRect(),pl=document.querySelector('#planner').getBoundingClientRect();
        const h=document.elementFromPoint((r.left+r.right)/2,(r.top+r.bottom)/2);
        return {alert:a&&!a.hidden?a.textContent.trim():'',focus:document.activeElement?.id||'',inView:r.top>=Math.max(0,pl.top)-1&&r.bottom<=Math.min(innerHeight,pl.bottom)+1,hit:!!h&&(h===inp||inp.contains(h))};});
      c('B1 点了回到第 1 步：搜索框在眼前、已聚焦，提示“先选一个出发地”',clicked&&st.alert==='先选一个出发地'&&st.focus==='ask-origin-input'&&st.inView&&st.hit,JSON.stringify({clicked,...st}));
      c('B1 没选出发地时点按钮不发请求',calls.plan.length===0,`plan calls=${calls.plan.length}`);
      await page.locator('#direct > summary').click();await sleep(300);
      const hint=await page.evaluate(()=>{const h=document.querySelector('#direct-hint'),i=document.querySelector('#direct-input');if(!h||h.hidden||!h.getClientRects().length)return {shown:false};return {shown:true,text:h.textContent.trim(),above:h.getBoundingClientRect().bottom<=i.getBoundingClientRect().top+1};});
      c('B5 没选出发地时展开“已经想好去哪？”，输入框上方提示“先在第 1 步选出发地”',hint.shown&&hint.text.startsWith('先在第 1 步选出发地')&&hint.above,JSON.stringify(hint));
      await page.locator('#direct-input').fill(loadScenario('direct').search.q);
      await page.waitForSelector('#direct-results button',{timeout:8000});
      const want=await page.locator('#direct-results button').first().evaluate(b=>b.querySelector('span')?.firstChild?.textContent||'');
      await page.locator('#direct-results button').first().click();await sleep(500);
      const kept=await page.evaluate(()=>{const a=document.querySelector('#origin-alert');return a&&!a.hidden?a.textContent.trim():'';});
      c('B5 先选了目的地时，第 1 步的提示写明目的地已记住、选好出发地后自动查',!!want&&kept.includes(`「${want}」`)&&/选好后自动查/.test(kept),`want=${want} alert=${kept}`);
      const before=calls.leg.length;
      // Not chooseCity: on compact layouts the lookup starts at once and the planner (with the chosen origin) gives way
      // to the result.
      await page.locator('[data-city="北京"]').click();
      const ok=await page.waitForFunction(()=>!!document.querySelector('#results .spot-card .spot-actions'),null,{timeout:15000}).then(()=>true,()=>false);
      const title=ok?await page.textContent('#results-title'):'';
      c('B5 先选了目的地，选好出发地后自动开始查它',before===0&&ok&&calls.leg.length===1&&!!want&&title.includes(want),`leg calls ${before}→${calls.leg.length} title=${title} want=${want}`);
      check(size,'origin','无页面报错',!run.errors.length,run.errors.join(' | '));
    }finally{await run.close();}
  },
  // B2: "单程最多" follows "玩几天" until the visitor picks it; reopening a saved result links them again.
  async hours(size){
    const s2=loadScenario('s2').session,run=await open(size,'s6',{},{session:s2}),{page}=run,c=(n,ok,seen)=>check(size,'hours',n,ok,seen);
    const st=()=>page.evaluate(()=>{const h=document.querySelector('#hours-auto');return {hours:document.querySelector('[data-group="hours"] [aria-pressed="true"]')?.dataset.v,hint:h&&!h.hidden&&h.getClientRects().length?h.textContent.trim():''};});
    try{
      await chooseCity(page);
      const a=await st();
      c('B2 “单程最多”旁有小字“随天数自动调整，可改”',a.hint==='随天数自动调整，可改',JSON.stringify(a));
      await page.locator('[data-group="days"] button[data-v="long"]').click();
      const b=await st();
      c('B2 没手动改过时，选“5–7 天”单程跟着变 5 小时',b.hours==='5'&&!!b.hint,JSON.stringify(b));
      await page.locator('[data-group="hours"] button[data-v="3"]').click();
      await page.locator('[data-group="days"] button[data-v="day"]').click();
      const d=await st();
      c('B2 手动点过“单程最多”后再换天数不覆盖，小字消失',d.hours==='3'&&!d.hint,JSON.stringify(d));
      await page.locator('#show-saved').click();
      await page.locator('#saved-list .saved-row').filter({hasText:`从${s2.origin.name}出发`}).locator('button',{hasText:'重新打开'}).click();
      await page.waitForSelector('#result-section:not([hidden])');
      if(await isCompactPage(page))await page.locator('#edit-prefs').click();
      const e=await st(),[days,want]=s2.prefs.days==='long'?['day','2']:['long','5'];
      await page.locator(`[data-group="days"] button[data-v="${days}"]`).click();
      const f=await st();
      c('B2 从“查过的”重新打开后视为没手动改过：小字回来，换天数会联动',!!e.hint&&f.hours===want,JSON.stringify({e,f}));
      check(size,'hours','无页面报错',!run.errors.length,run.errors.join(' | '));
    }finally{await run.close();}
  },
  // B3: while the AI picks places (the plan is answered after 6 s), the progress card and its timer are on screen;
  // on portrait phones that is #map-progress in the map above the sheet.
  async progress(size){
    const run=await open(size,'s6',{planDelay:6000}),{page}=run,c=(n,ok,seen)=>check(size,'progress',n,ok,seen);
    try{
      // The origin is framed when it is chosen, so the map has to be there first for the 出发 check below.
      const drawer=await page.evaluate(q=>matchMedia(q).matches,DRAWER_MQ);
      const mapReady=withMap&&drawer&&await page.waitForSelector('#map-sdk[data-zoom]',{state:'attached',timeout:20000}).then(()=>true,()=>false);
      if(withMap&&drawer&&!mapReady)c('B3 地图加载出来才能看出发点',false,'地图 20 秒内没有加载出来');
      await chooseCity(page);if(mapReady)await sleep(600);
      await page.locator('#ask-send').click();
      await sleep(2000);
      const st=await page.evaluate(q=>{
        const drawer=matchMedia(q).matches;
        const cards=[...document.querySelectorAll(drawer?'#map-progress .ask-progress':'#map-progress .ask-progress, #ask-log .ask-progress')];
        const seen=cards.map(card=>{const r=card.getBoundingClientRect(),t=card.querySelector('.ap-time'),tr=t?.getBoundingClientRect();
          if(!r.width||!r.height||!tr?.width)return {ok:false,where:card.parentElement.id,why:'没有显示'};
          const inView=r.top>=-1&&r.left>=-1&&r.bottom<=innerHeight+1&&r.right<=innerWidth+1;
          const pts=[[r.left+6,r.top+6],[r.right-6,r.top+6],[r.left+6,r.bottom-6],[r.right-6,r.bottom-6],[(tr.left+tr.right)/2,(tr.top+tr.bottom)/2]];
          const covered=pts.map(([x,y])=>document.elementFromPoint(x,y)).filter(h=>!(h&&card.contains(h))).map(h=>h?(h.id||h.className||h.tagName):'outside');
          return {ok:inView&&!covered.length&&/\d+ 秒/.test(t.textContent),where:card.parentElement.id,rect:[r.left,r.top,r.right,r.bottom].map(Math.round),covered,time:t.textContent};});
        return {drawer,seen,head:document.querySelector('#ask-log .ap-head strong')?.textContent||''};},DRAWER_MQ);
      c('B3 AI 挑地方的这段时间，进度卡（三步和计时）在可见区域',st.seen.some(x=>x.ok)&&/AI 挑地方/.test(st.head),JSON.stringify(st));
      // The map card's step labels stay on one line each (320 and 360 wide used to wrap "查天气、写 / 总结").
      const steps=await page.evaluate(()=>[...document.querySelectorAll('#map-progress .ap-steps > li')].filter(li=>li.getClientRects().length).map(li=>{const r=document.createRange(),t=[...li.childNodes].find(n=>n.nodeType===3);if(!t)return {text:li.textContent,lines:0};r.selectNodeContents(t);
        return {text:t.textContent,lines:new Set([...r.getClientRects()].filter(x=>x.width>0).map(x=>Math.round(x.top))).size};}));
      c('B3 地图上进度卡的步骤标签都只占一行',steps.every(x=>x.lines===1),JSON.stringify(steps));
      if(mapReady){
        // Portrait phones: the card sits at the top of the strip of map above the sheet; 出发 is framed below it.
        const o=await page.evaluate(()=>{const R=e=>{const r=e?.getBoundingClientRect();return r?[r.left,r.top,r.right,r.bottom].map(Math.round):null;};
          const card=document.querySelector('#map-progress'),pin=document.querySelector('#map-sdk .pin.origin'),sheet=document.querySelector('#planner');
          const a=card.getBoundingClientRect(),b=pin?.getBoundingClientRect(),top=sheet.getBoundingClientRect().top;
          return {card:R(card),origin:R(pin),sheetTop:Math.round(top),covered:!b||!(b.right<=a.left||b.left>=a.right||b.bottom<=a.top||b.top>=a.bottom),above:!!b&&b.bottom<=top+1&&b.top>=0};});
        c('B3 抽屉布局下“出发”点没被进度卡挡住，也没被抽屉挡住',!o.covered&&o.above,JSON.stringify(o));
      }
      await waitRound(page,1);
      check(size,'progress','无页面报错',!run.errors.length,run.errors.join(' | '));
    }finally{await run.close();}
  },
  // A6, A8, A15, B6, B7: progress and check-log wording, the main button's label, map labels, the saved count.
  async labels(size){
    const checked={proposed:8,kept:6,filled:1,dropped:[{name:'某古寺',reason:'同类已选够'},{name:'城里公园',reason:'离出发地太近（12 公里）'},{name:'不存在的景点',reason:'高德地点里查不到'}]};
    const run=await open(size,'s6',{legDelay:500,handlers:{plan:(b,n,fb)=>n===0?{...fb.json,checked}:undefined}}),{page,calls}=run,c=(n,ok,seen)=>check(size,'labels',n,ok,seen);
    const count=()=>page.evaluate(()=>{const e=document.querySelector('#saved-count');return {text:e.textContent,shown:!e.hidden&&e.getClientRects().length>0&&getComputedStyle(e).display!=='none'&&getComputedStyle(e).visibility!=='hidden'};});
    try{
      await chooseCity(page);
      const n0=await count();
      c('B7 没有查过的记录时顶栏不显示数字',!n0.shown,JSON.stringify(n0));
      await page.locator('#ask-send').click();
      const head=await page.waitForFunction(()=>{const t=document.querySelector('#ask-log .ap-head strong')?.textContent||'';return /核对/.test(t)?t:false;},null,{timeout:15000}).then(h=>h.jsonValue(),()=>'');
      c('A6 进度写“AI 提了 N 个，高德核对后留下 M 个（另补 K 个），正在算单程…”',head==='AI 提了 8 个，高德核对后留下 5 个（另补 1 个），正在算单程…',head);
      await waitRound(page,1);await sleep(300);
      const log=await page.evaluate(()=>document.querySelector('#results details.check-log > summary')?.textContent||'');
      c('A8 结果页常驻“AI 提了 N 个，高德核对后留下 M 个，另按风格补 K 个，筛掉 J 个”',log==='AI 提了 8 个，高德核对后留下 5 个，另按风格补 1 个，筛掉 3 个',log);
      const n1=await count();
      c('B7 查过一次后顶栏“查过的”显示数字 1',n1.shown&&n1.text==='1',JSON.stringify(n1));
      const mapReady=withMap&&await page.waitForSelector('#map-sdk[data-zoom]',{state:'attached',timeout:20000}).then(()=>true,()=>false);
      if(withMap&&!mapReady)c('B6 地图加载出来才能看标签',false,'地图 20 秒内没有加载出来');
      if(mapReady){
        await sleep(900);
        const compact=await isCompactPage(page);
        const pins=await page.evaluate(()=>[...document.querySelectorAll('#map-sdk .pin')].filter(p=>!p.classList.contains('collapsed')).map(p=>({origin:p.classList.contains('origin'),title:p.title,text:p.innerText.replace(/\s+/g,'')})));
        const short=name=>[...name].length<=5?name:[...name].slice(0,4).join('')+'…';
        const bad=pins.filter(p=>{if(p.origin)return compact?p.text!=='出发':!p.text.startsWith('出发');const name=p.title.split(' ')[0],time=p.title.slice(name.length).replace(/\s+/g,'');if(!time)return false;return compact?p.text!==short(name)+time:p.text!==name+time;});
        c('B6 地图标签：紧凑布局 5 个字以内写全名、更长的写前 4 个字加“…”，再加时长；出发点写“出发”',pins.filter(p=>!p.origin).length>=1&&!bad.length,bad.map(p=>`${p.title}→${p.text}`).join('；')||`pins=${pins.length}`);
        const key=await page.$$eval('#results .spot-card:not(.rejected)',x=>x.filter(c=>c.offsetParent&&c.querySelector('.headline strong')).map(c=>c.dataset.key)[0]);
        if(key){await page.locator(`#results .spot-card[data-key="${key}"] .spot-pick`).click();await sleep(900);
          const sel=await page.evaluate(()=>document.querySelector('#map-sdk .pin.selected')?.innerText.replace(/\s+/g,'')||'');
          c('B6 选中的地点标签写全名',sel.startsWith(key),`${key}→${sel}`);}
      }
      await page.locator('#close-results').click();await sleep(300);
      const label=()=>page.evaluate(()=>document.querySelector('#ask-send').textContent.trim());
      const l1=await label();await page.locator('[data-group="hours"] button[data-v="4"]').click();
      const l2=await label();await page.locator('[data-group="hours"] button[data-v="3"]').click();
      const l3=await label();
      // Same origin and conditions continue the search exactly like the results' 再推一批, so both carry that name.
      c('A15 条件和上次一样写“再推一批”（和结果里的同一个操作同名），改了任一条件写“按新条件找”',l1==='再推一批'&&l2==='按新条件找'&&l3==='再推一批',`${l1} / ${l2} / ${l3}`);
      await page.locator('#ask-send').click();
      await waitRound(page,2);
      const p2=calls.plan[1]?.round;
      c('A15 点“再推一批”接着推下一批（第 2 轮，不重复已看过的）',calls.plan.length===2&&p2?.number===2&&p2.shown?.length>=6,`plan calls=${calls.plan.length} round=${JSON.stringify(p2)?.slice(0,160)}`);
      check(size,'labels','无页面报错',!run.errors.length,run.errors.join(' | '));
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
