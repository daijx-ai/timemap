import {STYLES} from '../lib/styles.mjs';
import {distance} from '../lib/amap.mjs';
import {pickMode} from '../public/format.js';

const names=p=>typeof p==='string'?[p]:[p?.name,p?.amapName].filter(Boolean);
export function matchesStyle(spot,id,aiStyle,selected=[]){
 const config=STYLES[id];if(!config||!config.accept(spot,aiStyle,selected))return false;
 if(aiStyle&&aiStyle!=='未标注风格')return aiStyle===id;
 const text=[spot.name,...(spot.tags||[])].join(' ');
 if(id==='temple'||id==='museum')return config.accept(spot,aiStyle,selected);
 if(id==='food')return /061000/.test(spot.typecode||'')||/特色街区/.test(text)||config.must.test(text);
 if(config.must)return config.must.test(text);
 return config.types.split('|').some(type=>String(spot.typecode||'').split('|').some(code=>code.startsWith(type)));
}
export function checkRound(session,i){
 const r=session.rounds[i];if(!r)throw new Error(`${session.id} 缺少第 ${i+1} 轮`);
 const prefs=r.prefs||session.prefs,styles=prefs.styles||[],errors=[],prefix=`${session.id} 第 ${i+1} 轮`;
 const rows=r.spots.map(x=>{
  const spot=x.spot||x,leg=x.leg||{},picked=pickMode(leg,prefs.mode,prefs.hours);
  const {seconds,fits}=picked;
  return {spot,leg,seconds,fits,style:x.style||spot.style,styleFits:styles.some(id=>matchesStyle(spot,id,x.style||spot.style,styles))};
 });
 const passed=rows.filter(x=>x.fits).length,needed=Math.max(0,rows.length-2);
 if(passed<needed){
  errors.push(`${prefix} 上限内 ${passed}/${rows.length}，至少需 ${needed}/${rows.length}`);
  for(const x of rows.filter(x=>!x.fits))errors.push(`${prefix} ${x.spot.name} ${x.seconds==null?'未知':Math.round(x.seconds/60)+' 分钟'} > ${prefs.hours*60}（上限）`);
 }
 const matched=rows.filter(x=>x.styleFits).length;
 if(matched<needed){
  errors.push(`${prefix} 风格命中 ${matched}/${rows.length}，至少需 ${needed}/${rows.length}（${styles.map(id=>STYLES[id].label).join('、')}）`);
  for(const x of rows.filter(x=>!x.styleFits))errors.push(`${prefix} ${x.spot.name} 风格不符（typecode=${x.spot.typecode||'未知'}，style=${x.style||'未标注风格'}）`);
 }
 if(styles.length===2)for(const id of styles){const count=rows.filter(x=>matchesStyle(x.spot,id,x.style,styles)).length;if(count<2)errors.push(`${prefix} ${STYLES[id].label}只有 ${count} 个，至少需 2 个`);}
 for(const x of rows){
  if(names(x.spot).some(n=>r.summary?.includes(n))){
   if(!x.fits)errors.push(`${prefix} 总结点名 ${x.spot.name} 未达标（${x.seconds==null?'未知':Math.round(x.seconds/60)+' 分钟'}）`);
   if(!x.styleFits)errors.push(`${prefix} 总结点名 ${x.spot.name} 风格不符`);
  }
  // Feedback belongs to the round that follows it, never retroactively to the first round.
  const rejected=r.rejected||(i>0?session.rejected:[])||[];
  for(const p of rejected){
   if(typeof p!=='object'||!p.location||!x.spot.location)continue;
   const km=distance(p.location,x.spot.location);if(km<5)errors.push(`${prefix} ${x.spot.name} 离不想去的 ${p.name} ${km.toFixed(2)} 公里 < 5 公里`);
  }
 }
 // One place twice under two names (live 2026-12-10: 河坊街 and 清河坊历史文化特色街区, 0.08 km apart).
 for(let a=0;a<rows.length;a++)for(let b=a+1;b<rows.length;b++){
  const p=rows[a].spot,q=rows[b].spot;if(!p.location||!q.location)continue;
  const km=distance(p.location,q.location);if(km<2)errors.push(`${prefix} ${p.name} 和 ${q.name} 相距 ${km.toFixed(2)} 公里 < 2 公里（同一处）`);
 }
 // The summary must not call the weather unknown when the place it names has a forecast for the departure day
 // (live 2026-12-10: “出发当天天气未知” beside cards showing 12/12 阴, 多云, 小雨).
 const dep=String(session.input?.departure||'').slice(0,10);
 if(dep&&/天气未知|天气不明/.test(r.summary||''))for(const w of r.weather||[]){
  const named=rows.some(x=>names(x.spot).includes(w.name)&&names(x.spot).some(n=>r.summary.includes(n)));
  if(named&&!w.outside&&(w.days||[]).some(d=>d.date===dep))errors.push(`${prefix} 总结说天气未知，但 ${w.name} 有出发日 ${dep.slice(5)} 的预报`);
 }
 const cities=new Map();for(const x of rows){const city=x.spot.city||'';if(city)cities.set(city,(cities.get(city)||0)+1);}
 for(const [city,count] of cities)if(count>2)errors.push(`${prefix} ${city} ${count} 个景点 > 2（同一城市）`);
 return {ok:errors.length===0,errors,total:rows.length,fits:passed,styleHits:matched};
}
