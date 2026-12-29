export class AppError extends Error {
  constructor(message, code = 'BAD_INPUT', status = 400) { super(message); this.code = code; this.status = status; }
}
export const list = v => Array.isArray(v) ? v : [];
const str = v => typeof v === 'string' || typeof v === 'number' ? String(v) : '';
export function number(v) { return (typeof v === 'number' || typeof v === 'string') && String(v).trim() !== '' && Number.isFinite(Number(v)) && Number(v) >= 0 ? Number(v) : null; }
export function coords(value) {
  if (typeof value !== 'string' || !/^-?\d+(\.\d+)?,-?\d+(\.\d+)?$/.test(value)) throw new AppError('坐标应为 经度,纬度。');
  const [x, y] = value.split(',').map(Number);
  if (Math.abs(x) > 180 || Math.abs(y) > 85) throw new AppError('坐标超出有效范围。');
  return `${x.toFixed(6)},${y.toFixed(6)}`;
}
export function localTime(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) throw new AppError('请选择完整的出发日期与时间。');
  const d = new Date(`${value}:00+08:00`);
  if (!Number.isFinite(+d) || new Date(+d + 8 * 3600000).toISOString().slice(0,16) !== value) throw new AppError('日期或时间无效。');
  return +d;
}
export function point(p) {
  if (!p || typeof p.name !== 'string' || !p.name.trim() || p.name.length > 150) throw new AppError('请从搜索结果中选择地点。');
  if (!/^\d{2,4}$/.test(p.citycode)) throw new AppError('地点缺少城市编码，请重新选择。');
  return {name:p.name, location:coords(p.location), citycode:p.citycode, adcode:/^\d{6}$/.test(p.adcode) ? p.adcode : '', address:str(p.address).slice(0,300)};
}
// Preserve endpoints while bounding geometry sent to the browser and retained in cache.
export function samplePath(path) {
  const points=list(path);if(points.length<=200)return [...points];
  return Array.from({length:200},(_,i)=>points[Math.round(i*(points.length-1)/199)]);
}
const polyline = v => str(typeof v==='object'?v?.polyline:v).split(';').filter(p => /^\d+(\.\d+)?,\d+(\.\d+)?$/.test(p));
function railSteps(rail) { if (rail?.steps) return Array.isArray(rail.steps) ? rail.steps : [rail.steps]; return rail?.name || rail?.trip ? [rail] : []; }
export function unboundSchedule(route) {
  return (route.hasRail&&route.timingVerified!==true)||list(route.legs).some(l=>/明天|次日|次晨|下一班|停运|已收车|已结束/.test(l.serviceNote||''));
}
// Rail stop coordinates come as "lng lat" (space) or "lng,lat".
function stopLocation(v){const m=str(v).trim().match(/^(-?\d+(?:\.\d+)?)[ ,](-?\d+(?:\.\d+)?)$/);return m?`${m[1]},${m[2]}`:'';}
// AMap also lists fast trains under an old letter: one answer held G2456 and T2456, D2528 and K2528 with
// equal times (2026-12-22), and its T613 is 12306's G613. Real T and K trains have no second-class seats.
const trainName=(name,seats)=>seats.some(s=>/[一二]等座|商务座/.test(s.name))?name.replace(/^T(?=\d)/,'G').replace(/^K(?=\d)/,'D'):name;
export function normalizeTransit(t, index) {
  const legs = [];
  for (const seg of list(t.segments)) {
    const w = seg.walking;
    if (w && (number(w.distance) > 0 || list(w.steps).length)) legs.push({mode:'步行',name:'步行接驳',duration:number(w.cost?.duration ?? w.duration),distance:number(w.distance),fare:0, path:list(w.steps).flatMap(s=>polyline(s.polyline)), detail:list(w.steps).map(s=>str(s.instruction)).filter(Boolean).join('；')});
    const buses = list(seg.bus?.buslines).length ? list(seg.bus.buslines) : list(seg.bus?.steps);
    // buslines are alternatives for the same leg, not consecutive rides.
    if (buses.length) {
      const b=buses[0];
      legs.push({mode:str(b.type).includes('地铁')?'地铁':'公交',name:str(b.name)||'公共交通',type:str(b.type),duration:number(b.cost?.duration??b.duration),fare:number(b.cost?.transit_fee??b.busprice),from:str(b.departure_stop?.name),to:str(b.arrival_stop?.name),first:str(b.start_time),last:str(b.end_time),serviceNote:str(b.bus_time_tips),path:polyline(b.polyline), alternatives:buses.slice(1).map(b=>str(b.name))});
    }
    const taxi=seg.taxi&&number(seg.taxi.distance)>0?{mode:'出租车',name:'出租车接驳',duration:number(seg.taxi.drivetime),fare:number(seg.taxi.price),from:str(seg.taxi.startname),to:str(seg.taxi.endname),path:polyline(seg.taxi.polyline)}:null;
    const rail=railSteps(seg.railway),taxiFirst=taxi&&rail.some(r=>taxi.to&&taxi.to===str(r.departure_stop?.name));
    if(taxiFirst)legs.push(taxi);
    for (const r of rail) {const seats=list(r.spaces).map(s=>({name:str(s.code),price:number(s.cost)}));legs.push({mode:'铁路',name:trainName(str(r.trip)||str(r.name)||'铁路',seats),duration:number(r.time),fare:null,from:str(r.departure_stop?.name),to:str(r.arrival_stop?.name),toLocation:stopLocation(r.arrival_stop?.location),departureTime:str(r.departure_stop?.time),arrivalTime:str(r.arrival_stop?.time),departureDate:str(r.departure_stop?.date),arrivalDate:str(r.arrival_stop?.date),seats,path:[], detail:'仓位报价不代表实时余票；车站间路线几何未提供。'});}
    if(taxi&&!taxiFirst)legs.push(taxi);
  }
  for(const leg of legs)leg.path=samplePath(leg.path);
  const duration=number(t.cost?.duration??t.duration);
  const quote=number(t.cost?.transit_fee??t.cost?.transit_cost??(typeof t.cost==='string'?t.cost:undefined));
  const rail=legs.some(l=>l.mode==='铁路'),taxi=legs.some(l=>l.mode==='出租车');const scheduleUnverified=unboundSchedule({hasRail:rail,legs,timingVerified:false});
  const segmentQuotes=list(t.segments).map(s=>number(s.cost?.transit_fee));
  const completeSegments=segmentQuotes.length>0 && segmentQuotes.every(x=>x!==null);
  const reportedFare=quote??(completeSegments?segmentQuotes.reduce((a,b)=>a+b,0):null);
  const warnings=['班次、末班车与换乘衔接尚未逐项核实，请在出发前用来源平台复核。'];
  if (taxi) warnings.push('总报价是否包含出租车接驳尚未核实，暂不据此判断预算。');
  if(!rail&&scheduleUnverified)warnings.push('来源返回了定班/次日运营提示，但没有可绑定的服务日期；耗时仅作参考。');
  if (rail) warnings.push('按高德给的代表车次估算，未核实出发日是否开行。', '铁路实时余票、可售票价及总价覆盖尚未核实。');
  if (duration===null) warnings.push('来源没有返回完整耗时，不能判断是否满足时间限制。');
  if (reportedFare===null) warnings.push('来源没有返回完整费用，不能判断是否符合预算。');
  if (!legs.length) warnings.push('来源未返回可展开的分段信息。');
  return {id:String(index),duration,planningDuration:scheduleUnverified?null:duration,reportedFare, fareComplete:!rail && !taxi && legs.length>0 && reportedFare!==null,legs,warnings, hasRail:rail, timingVerified:false};
}
export function distance(a,b) {
  const [x,y]=a.split(',').map(Number),[u,v]=b.split(',').map(Number),r=Math.PI/180;
  const h=Math.sin((v-y)*r/2)**2+Math.cos(y*r)*Math.cos(v*r)*Math.sin((u-x)*r/2)**2;
  return 6371*2*Math.asin(Math.sqrt(Math.min(1,h)));
}
const sig=r=>`${r.duration}|${r.legs.map(l=>JSON.stringify([l.mode,l.name,l.duration,l.departureDate,l.departureTime,l.arrivalDate,l.arrivalTime,l.from,l.to])).join('>')}`;
function mergeRoutes(a,b) {const seen=new Set(a.routes.map(sig));return {...a,routes:[...a.routes,...b.routes.filter(r=>!seen.has(sig(r)))]};}
const fastRail=q=>q.routes.some(r=>r.duration&&r.legs.some(l=>l.mode==='铁路'&&/^[GDC]\d/.test(l.name)));
// Measured 2026-12-10, AMap transit misses intercity rail in several ways:
// - the strategy matters: Shanghai centre -> Suzhou Station, strategy 8 metro only 219 min, strategies 1/3/5 rail 83 min;
//   Beijing centre -> Shijiazhuang, strategy 8 rail 222 min, strategy 3 rail 132 min;
// - rail only for morning query times: Tianjin -> Beijing South, 08:00 rail 96 min, 14:00/18:00 bus only.
// So: try strategies 8, 5, 3 until a high-speed train appears (once one does, the others return the same train: 14 routes
// on 2026-12-22), then, if still no rail, ask the same day
// at 08:00 and keep only its rail options as clearly labelled references. `only` limits the search to one strategy.
export async function transit(amap,from,to,time,{first='8',only=false}={}) {
  const order=only?[first]:[...new Set([first,'8','5','3'])];
  let best=null;
  for(const s of order){
    const q=await amap.routes(from,to,time,{strategy:s});
    best=best?mergeRoutes(best,q):q;
    if(fastRail(q)){best.strategy=s;break;}
  }
  if(from.citycode!==to.citycode&&!best.routes.some(r=>r.hasRail)&&time.slice(11)!=='08:00'){
    const extra=(await amap.routes(from,to,time.slice(0,11)+'08:00',{strategy:best.strategy||first})).routes.filter(r=>r.hasRail);
    if(extra.length){best.railProbe=true;best.routes=[...best.routes,...extra.map(x=>({...x,railProbe:true,warnings:['这个铁路方案的车程，是按当天早上的查询取得的参考值；你出发的时段具体有哪些车次，以 12306 为准。',...x.warnings]}))];}
  }
  best.routes=best.routes.sort((a,b)=>(a.duration??Infinity)-(b.duration??Infinity)).map((r,i)=>({...r,id:String(i)}));
  const winner=best.routes.find(r=>r.hasRail);if(winner)best.strategy=winner.strategy;
  return best;
}
// Refused for speed only: the same call succeeds a moment later (infocodes on lbs.amap.com/api/webservice/guide/tools/info).
// 10022 is not on that page: it came back live on 2026-12-22 only while three visitors searched at once, and the same
// places answered seconds later. Unlisted, it read as "no route": 5 of 36 cards had no driving time.
const BUSY=['10004','10014','10015','10016','10019','10020','10021','10022','10029'];
const BUSY_RETRIES=5;
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
// Keep the raw POI shape so older Workers can also read new KV entries after a rollback.
function placeData(data) {
  const pick=(value,keys)=>value&&typeof value==='object'&&!Array.isArray(value)?Object.fromEntries(keys.filter(k=>Object.hasOwn(value,k)).map(k=>[k,value[k]])):value;
  const kept=pick(data,['pois']);
  if(Array.isArray(kept.pois))kept.pois=kept.pois.map(value=>{
    const p=pick(value,['id','name','location','address','cityname','citycode','adcode','type','typecode','business','photos']);
    if(p?.business)p.business=pick(p.business,['rating','keytag','rectag','opentime_today','opentime_week']);
    if(Array.isArray(p?.photos))p.photos=p.photos.map(photo=>pick(photo,['url']));
    return p;
  });
  return kept;
}
export class Amap {
  constructor({getKey, fetcher=(...a)=>fetch(...a), now=Date.now, interval=350, cache=new Map(), shared={}, store=null}={}) { this.getKey=getKey;this.fetcher=fetcher;this.now=now;this.interval=interval;this.cache=cache;this.shared=shared;this.store=store;this.queue=Promise.resolve(); }
  // AMap allows 3 calls a second per service for the whole account, so every visitor on this server shares one line per
  // service: each call books the next free moment. Before, each request paced only itself, and two visitors at once
  // stopped each other's search (measured live 2026-12-22). `shared` holds plain numbers, which Workers may share.
  async turn(path) {
    const slots=this.shared.slots??=new Map(),now=this.now(),at=Math.max(now,(slots.get(path)??-Infinity)+this.interval);
    slots.set(path,at);if(at>now)await sleep(at-now);
  }
  async request(path,params,ttl=600000,normalize=data=>data) {
    const key=this.getKey();
    if (!key) throw new AppError('地图服务还没配置好，请稍后再试。','NOT_CONFIGURED',503);
    const cacheKey=path+JSON.stringify(params),hit=this.cache.get(cacheKey);
    if (hit && this.now()-hit.at<ttl) return {...structuredClone(hit.value),cached:true};
    // Place searches also go to the long-lived store (the Worker's KV): the personal account has 5000 a month, the
    // Worker's memory lasts minutes, and the same famous places come back for every visitor from the same city.
    const persist=!!this.store&&path==='/v5/place/text';
    if(persist){const kept=await this.store.get(cacheKey).catch(()=>null);if(kept?.data){this.cache.set(cacheKey,{at:this.now(),value:kept});return {...structuredClone(kept),cached:true};}}
    const work=async()=>{
      const url=new URL(path,'https://restapi.amap.com');url.search=new URLSearchParams({...params,key,output:'JSON'});
      let data;
      for(let tries=0;;tries++){
        await this.turn(path);
        // A peer or earlier queued call may have filled the cache while this call waited.
        if(tries===0){
          const queuedHit=this.cache.get(cacheKey);
          if(queuedHit&&this.now()-queuedHit.at<ttl)return {...structuredClone(queuedHit.value),cached:true};
        }
        try { const response=await this.fetcher(url,{signal:AbortSignal.timeout(15000),redirect:'manual'}); if(!response.ok) throw new Error('HTTP '+response.status);data=await response.json(); }
        catch(e) { console.warn('amap',path,String(e?.name),String(e?.message).slice(0,80).replaceAll(key,''));throw new AppError('地图服务暂时不可用或超时，请稍后重试。','UPSTREAM_UNAVAILABLE',502); }
        if(String(data.status)==='1')break;
        console.warn('amap',path,str(data.infocode),str(data.info));
        if(!BUSY.includes(str(data.infocode)))break;
        if(tries>=BUSY_RETRIES)throw new AppError('这会儿查的人多，高德没来得及回应，请过几秒再试。','PROVIDER_BUSY',503);
        // Another server instance is using the same account: hold this whole line back for a random moment, then retry.
        const slots=this.shared.slots;slots.set(path,Math.max(slots.get(path),this.now()+this.interval*(1+2*Math.random()*(tries+1))));
      }
      if(String(data.status)!=='1') {
        const code=str(data.infocode);
        const auth=['10001','10005','10006','10007','10008','10009','10012','10013'].includes(code);
        const quota=['10003','10010','10044'].includes(code);
        throw new AppError(auth?'地图服务暂时不可用，请点重试或刷新页面。':quota?'高德的查询次数用完了，暂时查不了新路线。':'高德未能完成查询，请调整地点或出发时间。',auth?'PROVIDER_AUTH':quota?'PROVIDER_LIMIT':'PROVIDER_ERROR',502);
      }
      const value={data:normalize(data),fetchedAt:new Date(this.now()).toISOString(),cached:false};
      if(this.cache.size>=500) this.cache.delete(this.cache.keys().next().value);
      this.cache.set(cacheKey,{at:this.now(),value});
      if(persist)this.store.put(cacheKey,value);
      return structuredClone(value);
    };
    const task=this.queue.then(work,work);this.queue=task.catch(()=>{});return task;
  }
  async search(q) {
    if(typeof q!=='string'||q.trim().length<2||q.length>100) throw new AppError('请输入 2–100 个字的地点名称，建议加上城市。');
    const r=await this.request('/v3/place/text',{keywords:q.trim(),offset:'10',page:'1',extensions:'base'});
    return {...r,data:undefined,points:list(r.data.pois).filter(p=>p.location).map(p=>({name:str(p.name),location:p.location,citycode:str(p.citycode),adcode:str(p.adcode),typecode:str(p.typecode),address:[...new Set([p.pname,p.cityname,p.adname,p.address].map(str).filter(Boolean))].join(' ')}))};
  }
  async placeText({keywords='',types='',region='',cityLimit=true,pageSize=10,page=1}={}) {
    keywords=str(keywords).trim();types=str(types).trim();
    if(!keywords&&!types)throw new AppError('请输入景点名称或类型。');
    const r=await this.request('/v5/place/text',{keywords,types,region:str(region),city_limit:String(cityLimit),page_size:String(pageSize),page_num:String(page),show_fields:'business,photos'},604800000,placeData);
    const pois=list(r.data.pois).map(p=>{
      p=p||{};const b=p.business||{},tags=[...new Set([b.keytag,b.rectag].flatMap(v=>str(v).split(/[;,，；|]/)).map(v=>v.trim()).filter(Boolean))];
      const label=tags.join(';'),code=str(p.typecode);
      const level=/5A/i.test(label)?'5A':/世界(文化|自然|文化和自然)?遗产/.test(label)||code==='110201'?'世界遗产':/4A/i.test(label)?'4A':null;
      const rank=code==='110202'?'国家级':code==='110203'?'省级':null;
      const photos=list(p.photos).map(p=>str(p?.url).replace(/^http:\/\//i,'https://')).filter(url=>{try{return /^https:\/\//i.test(url)&&new URL(url).protocol==='https:';}catch{return false;}}).slice(0,3);
      return {id:str(p.id),name:str(p.name),location:str(p.location),address:str(p.address),cityname:str(p.cityname),citycode:str(p.citycode),adcode:str(p.adcode),type:str(p.type),typecode:str(p.typecode),rating:number(b.rating),level,rank,tags,opentime:str(b.opentime_today)||str(b.opentime_week),photos};
    });
    return {pois,fetchedAt:r.fetchedAt};
  }
  async locate(location,gps=false) {
    location=coords(location);
    if(gps) { const c=await this.request('/v3/assistant/coordinate/convert',{locations:location,coordsys:'gps'});location=coords(c.data.locations); }
    const r=await this.request('/v3/geocode/regeo',{location,extensions:'base',radius:'100'}), a=r.data.regeocode?.addressComponent;
    if(!a||!str(a.citycode))throw new AppError('该位置没有可用的城市信息，请手动搜索地点。','NO_LOCATION',404);
    return point({name:str(r.data.regeocode.formatted_address)||'所选位置',location,citycode:str(a.citycode),adcode:str(a.adcode)});
  }
  // One raw AMap transit query with a given strategy (8 = shortest time, 5 = no metro, 3 = least walking).
  async routes(origin,destination,departure,{strategy='8'}={}) {
    origin=point(origin);destination=point(destination);localTime(departure);
    const r=await this.request('/v5/direction/transit/integrated',{origin:origin.location,destination:destination.location,city1:origin.citycode,city2:destination.citycode,ad1:origin.adcode,ad2:destination.adcode,date:departure.slice(0,10),time:departure.slice(11).replace(':','-'),strategy,AlternativeRoute:'5',nightflag:'1',show_fields:'cost,polyline'},21600000,data=>({routes:list(data.route?.transits).map(normalizeTransit)}));
    const routes=r.data.routes.map((x,i)=>({...x,id:String(i),strategy})).sort((a,b)=>(a.duration??Infinity)-(b.duration??Infinity));
    return {fetchedAt:r.fetchedAt,cached:r.cached,source:'高德路径规划 2.0',sourceUrl:'https://lbs.amap.com/api/webservice/guide/api/newroute',departure,origin,destination,strategy,routes};
  }
  async driving(origin,destination,{path=false}={}) {
    origin=point(origin);destination=point(destination);
    const r=await this.request('/v5/direction/driving',{origin:origin.location,destination:destination.location,show_fields:path?'cost,polyline':'cost'},21600000,data=>{
      const first=list(data.route?.paths)[0];
      return first?{duration:number(first.cost?.duration),tolls:number(first.cost?.tolls),distance:number(first.distance),...(path?{path:samplePath(list(first.steps).flatMap(s=>polyline(s.polyline)))}:{})}:null;
    });
    // AMap times a drive with the traffic at this moment, whatever the strategy; a forecast for the departure needs a
    // permission this account does not have (/v4/etd/driving → INSUFFICIENT_PRIVILEGES, 2026-12-22).
    return r.data?{...r.data,fetchedAt:r.fetchedAt}:null;
  }
  async cities() {
    // Keep a trimmed list: re-cloning the full district tree per call is too heavy for a Worker.
    if(this.shared.cityList&&this.now()-this.shared.cityList.at<86400000)return this.shared.cityList.value;
    const r=await this.request('/v3/config/district',{keywords:'中国',subdistrict:'2',extensions:'base'},86400000);
    const provinces=list(r.data.districts?.[0]?.districts),cities=[];
    for(const p of provinces) { if(str(p.citycode))cities.push(p);else cities.push(...list(p.districts)); }
    const value=cities.filter(c=>c.center&&str(c.citycode)).map(c=>({name:str(c.name),location:c.center,citycode:str(c.citycode),adcode:str(c.adcode),address:'行政区参考点；不是景区入口'}));
    this.shared.cityList={at:this.now(),value};return value;
  }
  async cityByName(name) {
    const short=v=>str(v).trim().replace(/(市|地区|自治州|盟|特别行政区)$/,'');
    const n=short(name);if(!n)return null;
    return (await this.cities()).find(c=>short(c.name)===n)||null;
  }
}
