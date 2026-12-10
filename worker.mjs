import {createHandler,securityHeaders} from './lib/app.mjs';
import {AppError} from './lib/amap.mjs';

// Cloudflare Worker entry. Static files come from the assets binding; /api and /_AMapService run here.
// Secrets: AMAP_WEB_SERVICE_KEY, AMAP_JS_KEY, AMAP_JS_SECURITY_CODE, DEEPSEEK_API_KEY.
// Workers forbid sharing in-flight I/O between requests: build the handler per request, share only cached data.
const shared={cache:new Map(),mcpCache:new Map(),cityStore:{}};
const perMinute={lookup:'LOOKUP_RATE',leg:'LEG_RATE',ai:'AI_RATE',finish:'AI_RATE'};
// Only AI rounds are counted in KV (one write per round): the free plan allows 1000 writes a day and one write per
// key per second, so per-place requests rely on LEG_RATE alone. KV trouble never blocks a visitor.
const dailyCap={ai:'AI_DAILY_LIMIT'};

function limiter(env,ctx) {
  return async(kind,request)=>{
    const ip=request.headers.get('cf-connecting-ip')||'unknown';
    const binding=env[perMinute[kind]];
    if(binding){const {success}=await binding.limit({key:`${kind}:${ip}`});if(!success)throw new AppError('操作太频繁了，请稍等一分钟再试。','RATE_LIMITED',429);}
    const cap=Number(env[dailyCap[kind]]||0);
    if(!cap||!env.USAGE)return;
    const day=new Date(Date.now()+8*3600000).toISOString().slice(0,10),key=`${kind}:${day}`;
    let used=0;
    try{used=Number(await env.USAGE.get(key))||0;}catch(e){console.warn('usage get failed',key,e?.message);}
    if(used>=cap)throw new AppError('今天的免费查询次数已经用完，明天再来试试。','DAILY_LIMIT',429);
    const write=(async()=>{try{await env.USAGE.put(key,String(used+1),{expirationTtl:172800});}catch(e){console.warn('usage put failed',key,e?.message);}})();
    if(ctx?.waitUntil)ctx.waitUntil(write);else await write;
  };
}

export default {
  async fetch(request,env,ctx) {
    const handler=createHandler({
        readConfig:()=>({webKey:env.AMAP_WEB_SERVICE_KEY||'',jsKey:env.AMAP_JS_KEY||'',securityCode:env.AMAP_JS_SECURITY_CODE||'',deepseekKey:env.DEEPSEEK_API_KEY||'',deepseekModel:env.DEEPSEEK_MODEL||''}),
        origins:String(env.ALLOWED_ORIGINS||'').split(',').map(s=>s.trim()).filter(Boolean),
        limit:limiter(env,ctx),shared,
      });
    const response=(await handler(request))||await env.ASSETS.fetch(request);
    const out=new Response(response.body,response);
    for(const [k,v]of Object.entries(securityHeaders))out.headers.set(k,v);
    return out;
  },
};
