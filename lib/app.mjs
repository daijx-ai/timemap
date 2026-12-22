import {Amap,AppError,point} from './amap.mjs';
import {AmapMcp} from './mcp.mjs';
import {DeepSeek,planSpots,finishSpots} from './ai.mjs';
import {evaluateSpot,returnLeg} from './legs.mjs';
import {Trains} from './trains.mjs';
import {sdkConfig,proxySdk} from './map-sdk.mjs';
import {options} from './trips.mjs';

// Planner station names are only search hints: at most 20 characters, no control characters.
const hintText=v=>typeof v==='string'?[...v.replace(/[\p{Cc}\p{Cf}]/gu,'').trim()].slice(0,20).join('').trim()||null:null;

// One Web-standard handler shared by the local Node server and the Cloudflare Worker.
// readConfig() -> {webKey,jsKey,securityCode,deepseekKey,deepseekModel,trainKey}
// origins: allowed page origins, e.g. ['https://timemap.daijx.com'].
// limit(kind,request): throws AppError(429) when a visitor or the daily AI budget is exhausted.
// shared: plain-data caches reused across requests ({cache,mcpCache,trainCache,cityStore}); never I/O objects.
// store: optional long-lived cache for place searches ({get(key) → value|null, put(key,value)}; never throws).
export function createHandler({readConfig,origins,provider,mcp,llm,trains,limit=async()=>{},shared={cache:new Map(),mcpCache:new Map(),trainCache:new Map(),cityStore:{}},store=null}) {
  const amap=provider||new Amap({getKey:()=>readConfig().webKey,cache:shared.cache,shared:shared.cityStore,store});
  const amapMcp=mcp||new AmapMcp({getKey:()=>readConfig().webKey,cache:shared.mcpCache,shared:shared.cityStore});
<<<<<<< HEAD
=======
  const timetable=trains||new Trains({getKey:()=>readConfig().trainKey,cache:shared.trainCache,store});
>>>>>>> daijx-ai/trains
  const model=llm||new DeepSeek({getKey:()=>readConfig().deepseekKey,model:readConfig().deepseekModel||'deepseek-chat'});
  const hosts=origins.map(o=>new URL(o).host);
  const json=(status,body)=>new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'}});
  const fail=e=>json(e instanceof AppError?e.status:500,{error:{code:e instanceof AppError?e.code:'INTERNAL',message:e instanceof AppError?e.message:'服务遇到问题，请稍后重试。'}});
  async function body(request) {
    if(!request.headers.get('content-type')?.startsWith('application/json'))throw new AppError('仅支持 JSON 请求。','BAD_INPUT',415);
    const text=await request.text();
    if(text.length>24000)throw new AppError('请求内容过大。','TOO_LARGE',413);
    try{return JSON.parse(text);}catch{throw new AppError('请求格式无效。');}
  }

  return async function handle(request) {
    const url=new URL(request.url),p=url.pathname;
    if(!p.startsWith('/api/')&&!p.startsWith('/_AMapService/'))return null;
    try {
      if(!hosts.includes(url.host))throw new AppError('拒绝来自其他域名的访问。','FORBIDDEN',403);
      const origin=request.headers.get('origin');
      if(origin&&!origins.includes(origin))throw new AppError('拒绝其他网站的请求。','FORBIDDEN',403);
      if(request.headers.get('sec-fetch-site')==='cross-site')throw new AppError('拒绝跨站请求。','FORBIDDEN',403);
      const config=readConfig();
      if(p==='/api/status'&&request.method==='GET')return json(200,{configured:!!config.webKey,interactiveConfigured:!!config.jsKey&&!!config.securityCode,aiConfigured:!!config.deepseekKey,timezone:'Asia/Shanghai',flightSupported:false});
      if(p==='/api/map/config'&&request.method==='GET')return json(200,sdkConfig(readConfig));
      // AMap's start-up ping answers as octet-stream, which the proxy refuses (a 502 plus a console error on every load).
      // The SDK loads it with a <script> tag, so it gets an empty script here (or its callback) and never leaves the server.
      if(p==='/_AMapService/v3/log/init'){
        const cb=url.searchParams.get('callback')||'',ok=/^[A-Za-z_$][\w$]*(\.[A-Za-z_$][\w$]*)*$/.test(cb);
        return new Response(ok?`${cb}({"status":"1"});`:'',{status:200,headers:{'Content-Type':'application/javascript; charset=utf-8','Cache-Control':'no-store'}});
      }
      if(p.startsWith('/_AMapService/')&&request.method==='GET'){
        const r=await proxySdk(p+url.search,readConfig,fetch,url.origin);
        return new Response(r.body,{status:200,headers:{'Content-Type':r.type,'Cache-Control':'no-store'}});
      }
      if(p==='/api/places'&&request.method==='GET'){await limit('lookup',request);return json(200,await amap.search(url.searchParams.get('q')));}
      if(p==='/api/location'&&request.method==='POST'){await limit('lookup',request);const d=await body(request);return json(200,{point:await amap.locate(d.location,d.gps===true)});}
      // Round step 1: understand the preferences and pick verified places.
      if(p==='/api/ask/plan'&&request.method==='POST'){
        const d=await body(request);
        if(!config.deepseekKey)throw new AppError('AI 服务尚未配置。','AI_NOT_CONFIGURED',503);
        // A request that would fail on its input is refused before the per-minute limit counts it.
        if(!d.origin)throw new AppError('先选好出发地。','NEED_ORIGIN');
        point(d.origin);
        await limit('ai',request);
        return json(200,await planSpots({amap,llm:model,origin:d.origin||null,prefs:d.prefs,round:d.round}));
      }
      // Step 2, one place per request (keeps each Worker request far below 50 outbound calls).
      // stationHint is the planner's station name; the route lookup searches it only when it needs a station.
      if(p==='/api/leg'&&request.method==='POST'){
        const d=await body(request),input=options(d.input),spot=point(d.spot),station=d.station?point(d.station):null,stationHint=hintText(d.stationHint);
        await limit('leg',request);
        return json(200,{leg:await evaluateSpot(amap,input,{...d.spot,...spot},{station,stationHint})});
      }
      // Return trip, only when the visitor opens the route details.
      if(p==='/api/leg/return'&&request.method==='POST'){
        const d=await body(request),input=options(d.input,{future:false}),spot=point(d.spot),station=d.station?point(d.station):null;
        await limit('leg',request);
        return json(200,{back:await returnLeg(amap,input,{...d.spot,...spot},{strategy:/^[0-9]$/.test(d.strategy)?d.strategy:'8',via:d.via==='station'?'station':'direct',station,driveOnly:d.driveOnly===true})});
      }
      // The day's trains, only when the visitor opens the route details (each new pair of cities and date costs money).
      if(p==='/api/trains'&&request.method==='POST'){
        const query=timetable.query(await body(request));
        await limit('trains',request);
        return json(200,{trains:await timetable.find(query)});
      }
      // Step 3: weather via AMap MCP, a one-line summary and three directions for the next round (no model call).
      if(p==='/api/ask/finish'&&request.method==='POST'){
        const d=await body(request),input=options(d.input,{future:false});
        await limit('finish',request);
        return json(200,await finishSpots({mcp:amapMcp,input,prefs:d.prefs,round:d.round,places:d.places}));
      }
      throw new AppError('没有这个操作。','NOT_FOUND',404);
    } catch(e) {return fail(e);}
  };
}

// Static files get the same headers from public/_headers (Cloudflare serves them without the Worker); a test keeps the
// two equal. Cloudflare Web Analytics may inject its beacon, hence static.cloudflareinsights.com.
export const securityHeaders={
  'X-Content-Type-Options':'nosniff','Referrer-Policy':'strict-origin-when-cross-origin',
  // AMap 2.0 constructs its renderer with Function; script URLs remain restricted. The hash is of the exact URL
  // "javascript:void(0)" of the SDK's empty iframe, the only inline script allowed.
  'Content-Security-Policy':"default-src 'self'; script-src 'self' 'unsafe-eval' 'unsafe-hashes' 'sha256-rRMdkshZyJlCmDX27XnL7g3zXaxv7ei6Sg+yt4R3svU=' https://webapi.amap.com https://static.cloudflareinsights.com; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data: https://*.amap.com https://*.autonavi.com https://*.is.autonavi.com; connect-src 'self' https://*.amap.com https://*.autonavi.com https://cloudflareinsights.com; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
};
