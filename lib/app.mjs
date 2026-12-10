import {Amap,AppError} from './amap.mjs';
import {AmapMcp} from './mcp.mjs';
import {DeepSeek,planTrip,finishTrip} from './ai.mjs';
import {evaluate} from './legs.mjs';
import {sdkConfig,proxySdk} from './map-sdk.mjs';
import {options} from './trips.mjs';

// One Web-standard handler shared by the local Node server and the Cloudflare Worker.
// readConfig() -> {webKey,jsKey,securityCode,deepseekKey,deepseekModel}
// origins: allowed page origins, e.g. ['https://timemap.daijx.com'].
// limit(kind,request): throws AppError(429) when a visitor or the daily AI budget is exhausted.
// shared: plain-data caches reused across requests ({cache,mcpCache,cityStore}); never I/O objects.
export function createHandler({readConfig,origins,provider,mcp,llm,limit=async()=>{},shared={cache:new Map(),mcpCache:new Map(),cityStore:{}}}) {
  const amap=provider||new Amap({getKey:()=>readConfig().webKey,cache:shared.cache,shared:shared.cityStore});
  const amapMcp=mcp||new AmapMcp({getKey:()=>readConfig().webKey,cache:shared.mcpCache});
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
      if(p.startsWith('/_AMapService/')&&request.method==='GET'){
        const r=await proxySdk(p+url.search,readConfig,fetch,url.origin);
        return new Response(r.body,{status:200,headers:{'Content-Type':r.type,'Cache-Control':'no-store'}});
      }
      if(p==='/api/places'&&request.method==='GET'){await limit('lookup',request);return json(200,await amap.search(url.searchParams.get('q')));}
      if(p==='/api/location'&&request.method==='POST'){await limit('lookup',request);const d=await body(request);return json(200,{point:await amap.locate(d.location,d.gps===true)});}
      // AI step 1: understand the question and choose destinations.
      if(p==='/api/ask/plan'&&request.method==='POST'){
        const d=await body(request);
        if(!config.deepseekKey)throw new AppError('AI 服务尚未配置。','AI_NOT_CONFIGURED',503);
        await limit('ai',request);
        return json(200,await planTrip({amap,llm:model,question:d.question,origin:d.origin||null,previous:d.previous||null}));
      }
      // Manual discovery: the next batch of city reference points around the origin.
      if(p==='/api/candidates'&&request.method==='POST'){
        const d=await body(request),input=options(d.input),offset=Number(d.offset??0);
        if(!Number.isInteger(offset)||offset<0||offset>10000)throw new AppError('发现分页无效。');
        await limit('lookup',request);
        return json(200,await amap.candidates(input.origin,input.radiusKm,offset));
      }
      // One destination per request (AI and manual): transit with several strategies, return, driving.
      // Kept small so a Worker request stays well under the free plan's 50 outbound calls.
      if(p==='/api/leg'&&request.method==='POST'){
        const d=await body(request),input=options(d.input);
        await limit('leg',request);
        return json(200,{comparison:await evaluate(amap,input,d.destination)});
      }
      // AI step 3: weather and nearby places via AMap MCP, then the recommendation.
      if(p==='/api/ask/finish'&&request.method==='POST'){
        const d=await body(request),input=options(d.input,{future:false});
        if(!config.deepseekKey)throw new AppError('AI 服务尚未配置。','AI_NOT_CONFIGURED',503);
        await limit('finish',request);
        return json(200,await finishTrip({mcp:amapMcp,llm:model,question:d.question,input,poiKeyword:d.poiKeyword,places:d.places}));
      }
      throw new AppError('没有这个操作。','NOT_FOUND',404);
    } catch(e) {return fail(e);}
  };
}

export const securityHeaders={
  'X-Content-Type-Options':'nosniff','Referrer-Policy':'strict-origin-when-cross-origin',
  // AMap 2.0 constructs its renderer with Function; script URLs remain restricted.
  'Content-Security-Policy':"default-src 'self'; script-src 'self' 'unsafe-eval' https://webapi.amap.com; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data: https://*.amap.com https://*.autonavi.com https://*.is.autonavi.com; connect-src 'self' https://*.amap.com https://*.autonavi.com; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
};
