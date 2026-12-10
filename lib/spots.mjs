import {coords,list} from './amap.mjs';
import {isFatal} from './legs.mjs';

export const JUNK=/停车场|停车点|售票|检票|入口|出口|卫生间|厕所|游客中心|服务中心|服务点|码头|公交|地铁|酒店|宾馆|民宿|农家乐|客栈|酒家|商店|超市|充电/;
const str=v=>typeof v==='string'?v:'';
export function scoreSpot(poi){return ({'5A':3,'世界遗产':3,'国家级':2.5,'4A':2,'省级':1}[poi.level]??0)+(poi.rating??4);}
export function toSpot(poi,cityPoint) {
  try {
    return {name:str(poi.name),city:str(poi.cityname)||str(cityPoint?.name),citycode:str(poi.citycode)||str(cityPoint?.citycode),adcode:str(poi.adcode)||str(cityPoint?.adcode),location:coords(poi.location),address:str(poi.address),type:str(poi.type),typecode:str(poi.typecode),level:poi.level??null,rating:poi.rating??null,photos:list(poi.photos),opentime:str(poi.opentime),tags:list(poi.tags),source:'amap'};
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
      return candidate&&(candidate.includes(n)||n.includes(candidate))&&!JUNK.test(p.name)&&(/^(11|14)/.test(p.typecode)||/街|古城|古镇/.test(p.name));
    });
    const cityPoint=await cityFallback(amap,city,matches);
    return matches.map(p=>toSpot(p,cityPoint)).find(Boolean)??null;
  }catch(e){if(isFatal(e))throw e;return null;}
}
export async function findSpots(amap,{city,style,styles,limit=3,exclude=[]}) {
  try {
    const config=styles?.[style];if(!config||limit<=0)return [];
    const {pois}=await amap.placeText({keywords:config.keywords,types:config.types,region:city,pageSize:20});
    const seen=new Set(exclude),selected=list(pois).filter(p=>p.name&&!JUNK.test(p.name)).sort((a,b)=>scoreSpot(b)-scoreSpot(a));
    const cityPoint=await cityFallback(amap,city,selected),spots=[];
    for(const p of selected){
      if(seen.has(p.name))continue;
      const spot=toSpot(p,cityPoint);if(!spot)continue;
      seen.add(p.name);spots.push(spot);if(spots.length>=limit)break;
    }
    return spots;
  }catch(e){if(isFatal(e))throw e;return [];}
}
