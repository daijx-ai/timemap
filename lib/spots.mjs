import {coords,list,distance} from './amap.mjs';
import {isFatal} from './legs.mjs';

// Measured 2026-12-10 (6 cities x 6 styles): these names are parking lots, gates, sub-halls, shops or offices, not places to visit.
export const JUNK=/停车场|停车点|售票|检票|入口|出口|出入口|进站口|卫生间|厕所|游客中心|游客服务|服务中心|服务点|码头|索道|观光车|公交|地铁|酒店|宾馆|民宿|农家乐|客栈|酒家|商店|超市|充电|暂停开放|不对外开放|停业|办公区|斋堂|念佛堂|体验馆|文创|有限公司|研究院|万达|吾悦|银泰|天街|[东南西北]门\)|店\)$/;
const str=v=>typeof v==='string'?v:'';
// AMap's own ordering is unreliable (Huangshan ranked 18th); level tags are the strongest signal, rating breaks ties.
export function scoreSpot(poi){const tags=(poi.tags||[]).join(' ');return ({'5A':3,'世界遗产':3,'4A':2}[poi.level]??(!poi.level?({'国家级':1.5,'省级':1}[poi.rank]??(/3A/.test(tags)?1:0)):0))+(/110201/.test(poi.typecode||'')?1:0)+(poi.rating??4)/5;}
export function toSpot(poi,cityPoint) {
  try {
    return {name:str(poi.name),city:str(poi.cityname)||str(cityPoint?.name),citycode:str(poi.citycode)||str(cityPoint?.citycode),adcode:str(poi.adcode)||str(cityPoint?.adcode),location:coords(poi.location),address:str(poi.address),type:str(poi.type),typecode:str(poi.typecode),level:['5A','世界遗产','4A'].includes(poi.level)?poi.level:null,rank:poi.rank??null,rating:poi.rating??null,photos:list(poi.photos),opentime:str(poi.opentime),tags:list(poi.tags),source:'amap'};
  }catch(e){if(isFatal(e))throw e;return null;}
}
const short=name=>str(name).trim().replace(/(?:风景名胜区|风景区|旅游景区|旅游区|景区)+$/,'');
async function cityFallback(amap,city,pois){return pois.some(p=>!p.cityname||!p.citycode||!p.adcode)&&amap.cityByName?await amap.cityByName(city):null;}
export async function verifySpot(amap,{name,city}) {
  try {
    const n=short(name);if(!n)return null;
    const {pois}=await amap.placeText({keywords:name,region:city,pageSize:5});
    const matches=list(pois).filter(p=>{
      const candidate=short(p.name);
      return candidate&&(candidate.includes(n)||n.includes(candidate))&&!JUNK.test(p.name)&&(/^(11|140[124678]|0610)/.test(p.typecode)||/街|巷|坊|夜市|古城|古镇/.test(p.name));
    });
    // The place itself before one of its parts: "山海关" matched 山海关景区·老龙头 and the card then described 天下第一关
    // (Codex acceptance 2026-12-11).
    const exact=p=>short(p.name)===n?1:0;
    matches.sort((a,b)=>exact(b)-exact(a)||scoreSpot(b)-scoreSpot(a));
    const cityPoint=await cityFallback(amap,city,matches);
    return matches.map(p=>toSpot(p,cityPoint)).find(Boolean)??null;
  }catch(e){if(isFatal(e))throw e;return null;}
}
// near: locations already picked this round; anything within 2 km of one is the same place under another name
// (live 2026-12-10: 清河坊历史文化特色街区 0.08 km from 河坊街), so the next result fills the slot instead.
export async function findSpots(amap,{city,style,styles,limit=3,exclude=[],near=[]}) {
  try {
    const config=styles?.[style];if(!config||limit<=0)return [];
    const {pois}=await amap.placeText({keywords:config.keywords,types:config.types,region:city,pageSize:25});
    const cityShort=str(city).replace(/(市|地区|自治州|盟)$/,'');
    const relevant=p=>{const text=[p.name.replace(cityShort,''),...(p.tags||[])].join(' ');return !config.must||config.must.test(text);};
    const all=list(pois).filter(p=>p.name&&!JUNK.test(p.name)&&(p.rating==null||p.rating>=4.3)&&!(style==='temple'&&/[殿堂]$/.test(p.name)));
    const names=new Set(all.map(p=>p.name));
    // "灵山胜境-灵山大佛" is a part of "灵山胜境" when both are present.
    const selected=all.filter(p=>relevant(p)&&!(p.name.includes('-')&&names.has(p.name.split('-')[0]))).sort((a,b)=>scoreSpot(b)-scoreSpot(a));
    const seen=new Set(exclude),cityPoint=await cityFallback(amap,city,selected),spots=[],taken=[...near];
    for(const p of selected){
      if(seen.has(p.name))continue;
      const spot=toSpot(p,cityPoint);if(!spot)continue;
      if(taken.some(l=>{try{return distance(l,spot.location)<2;}catch{return false;}}))continue;
      seen.add(p.name);taken.push(spot.location);spots.push(spot);if(spots.length>=limit)break;
    }
    return spots;
  }catch(e){if(isFatal(e))throw e;return [];}
}
