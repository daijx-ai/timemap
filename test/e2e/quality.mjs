// Opt-in only: PORT=8787 node test/e2e/quality.mjs --live
// Starts no server and reads no credentials. At most 4 plan + 24 leg + 4 finish HTTP requests (finish calls no model).
import {readFileSync} from 'node:fs';
import {checkRound} from '../quality-check.mjs';
import * as format from '../../public/format.js';
import {selectHero} from '../../public/format.js';
if(!process.argv.includes('--live')||typeof format.pickMode!=='function'){
 console.error('先合并包 2 的 pickMode 并启动已配置的本机服务，再执行 PORT=8787 node test/e2e/quality.mjs --live；会请求真实高德和 DeepSeek。未发出请求。');process.exitCode=2;
}else{
 const port=Number(process.env.PORT||8787);if(!Number.isInteger(port)||port<1||port>65535)throw Error('PORT 无效');
 const base=`http://127.0.0.1:${port}`,counts={plan:0,leg:0,finish:0},caps={plan:4,leg:24,finish:4},errors=[];
 const fixture=id=>JSON.parse(readFileSync(new URL(`../fixtures/quality/${id}.json`,import.meta.url)));
 async function post(kind,data){
  if(counts[kind]>=caps[kind])throw Error(`${kind} 超过预算`);counts[kind]++;
  const path=kind==='leg'?'/api/leg':`/api/ask/${kind}`;
  const r=await fetch(base+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(data),signal:AbortSignal.timeout(180000)});
  const out=await r.json();if(!r.ok)throw Error(`${path}：${out.error?.message||r.status}`);return out;
 }
 try{
  for(const id of ['s3','s5','s6']){
   const source=fixture(id),session={id,origin:source.origin,prefs:source.prefs,rounds:[],rejected:[]};
   const pick=leg=>format.pickMode(leg,session.prefs.mode,session.prefs.hours);
   const memory=x=>({name:x.spot.name,amapName:x.spot.amapName,location:x.spot.location,straightKm:x.straightKm,minutes:pick(x.leg).seconds==null?null:Math.round(pick(x.leg).seconds/60)});
   let shown=[],liked=[],rejected=[],lastRound=[];
   for(let number=1;number<=(id==='s6'?2:1);number++){
    const round={number,shown,liked,rejected,lastRound};
    const plan=await post('plan',{origin:session.origin,prefs:session.prefs,round}),spots=[];
    for(const x of plan.spots.slice(0,6)){
     const {leg}=await post('leg',{input:plan.input,spot:x.spot,station:x.station||null,stationHint:x.stationHint||''});spots.push({...x,leg});
    }
    const places=spots.filter(x=>x.leg&&pick(x.leg).seconds!=null).map(x=>{
     const p=pick(x.leg),minutes=Math.round(p.seconds/60);
     return {...x.spot,straightKm:x.straightKm,oneWayMinutes:minutes,oneWayText:format.duration(p.seconds),mode:p.mode,fits:p.fits,contrast:p.fits&&format.contrastOf(x.straightKm,x.leg,p.mode,p.seconds),rail:p.mode==='transit'&&!!x.leg.transit?.rail,rough:p.rough,style:x.style};
    });
    if(!places.length)throw Error(`${id} 第 ${number} 轮没有可总结的路线`);
    const finish=await post('finish',{input:plan.input,prefs:session.prefs,round,places});
    session.rounds.push({number,spots,summary:finish.summary,rejected});
    const result=checkRound(session,number-1);errors.push(...result.errors);
    if(spots.length<4)errors.push(`${id} 第 ${number} 轮仅 ${spots.length} 个，无法证明稳定推荐质量`);
    if(id==='s3'&&spots.some(x=>String(x.spot.typecode).startsWith('1401')||/博物/.test(x.spot.name)))errors.push('s3 寺庙轮仍出现博物馆');
    if(id==='s5'&&result.styleHits<4)errors.push(`s5 逛吃老街命中 ${result.styleHits} 个 < 4`);
    const hero=selectHero(places);
    if(hero&&(!finish.summary.includes(hero.name)||!finish.summary.includes(hero.oneWayText)||!hero.contrast&&/看着远|其实|比想象|就到/.test(finish.summary)))errors.push(`${id} 第 ${number} 轮 summary 主角或时间不符`);
    if(!hero&&/其实|就到|比想象/.test(finish.summary))errors.push(`${id} 第 ${number} 轮 summary 将超时地点说成很近`);
    console.log(`${id} 第 ${number} 轮：${result.fits}/${result.total} 在上限内，风格 ${result.styleHits}/${result.total}；${finish.summary}`);
    if(id==='s6'&&number===1){
     const reject=spots.find(x=>/正定/.test(x.spot.name))||spots.at(-1),like=spots.find(x=>x!==reject);
     rejected=[memory(reject)];liked=like?[memory(like)]:[];session.rejected=rejected;
     shown=spots.map(memory);lastRound=spots.map(x=>({...memory(x),fits:pick(x.leg).fits}));
    }
   }
  }
 }catch(e){errors.push(e.message);}
 finally{console.log('实际接口请求次数：'+JSON.stringify(counts));}
 if(errors.length){for(const e of errors)console.error(e);process.exitCode=1;}else console.log('质量评测全部通过。');
}
