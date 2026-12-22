import {createHandler,securityHeaders} from './lib/app.mjs';
import {AppError} from './lib/amap.mjs';

// Cloudflare Worker entry. Static files come from the assets binding; /api and /_AMapService run here.
// Secrets: AMAP_WEB_SERVICE_KEY, AMAP_JS_KEY, AMAP_JS_SECURITY_CODE, DEEPSEEK_API_KEY, VARIFLIGHT_API_KEY.
// Workers forbid sharing in-flight I/O between requests: build the handler per request, share only cached data.
const shared={cache:new Map(),mcpCache:new Map(),trainCache:new Map(),cityStore:{}};
const perMinute={lookup:'LOOKUP_RATE',leg:'LEG_RATE',ai:'AI_RATE',finish:'AI_RATE',trains:'TRAIN_RATE'};
// No daily or monthly round caps: only the owner and the contest reviewers use the site (user 2026-12-11: "你就正常不
// 限额呗"). The per-minute limits per visitor stay, against a script or a stuck button. If AMap's own monthly quota runs
// out, the page offers the recorded example (PROVIDER_LIMIT).
function limiter(env) {
  return async(kind,request)=>{
    const binding=env[perMinute[kind]];if(!binding)return;
    const ip=request.headers.get('cf-connecting-ip')||'unknown';
    const {success}=await binding.limit({key:`${kind}:${ip}`});
    if(!success)throw new AppError('操作太频繁了，请稍等一分钟再试。','RATE_LIMITED',429);
  };
}

// Place searches kept 30 days in the same KV as the counters, under a hashed key (KV keys are at most 512 bytes).
// A miss or a KV error only means asking AMap again; writes run after the response (ctx.waitUntil).
const POI_TTL=30*86400;
function placeStore(env,ctx) {
  if(!env.USAGE)return null;
  const id=async key=>'poi:'+[...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(key)))].map(b=>b.toString(16).padStart(2,'0')).join('');
  return {
    async get(key){try{return await env.USAGE.get(await id(key),'json');}catch(e){console.warn('poi get failed',e?.message);return null;}},
    put(key,value){const write=(async()=>{try{await env.USAGE.put(await id(key),JSON.stringify(value),{expirationTtl:POI_TTL});}catch(e){console.warn('poi put failed',e?.message);}})();if(ctx?.waitUntil)ctx.waitUntil(write);return write;},
  };
}

export default {
  async fetch(request,env,ctx) {
    const handler=createHandler({
        readConfig:()=>({webKey:env.AMAP_WEB_SERVICE_KEY||'',jsKey:env.AMAP_JS_KEY||'',securityCode:env.AMAP_JS_SECURITY_CODE||'',deepseekKey:env.DEEPSEEK_API_KEY||'',deepseekModel:env.DEEPSEEK_MODEL||'',trainKey:env.VARIFLIGHT_API_KEY||''}),
        origins:String(env.ALLOWED_ORIGINS||'').split(',').map(s=>s.trim()).filter(Boolean),
        limit:limiter(env),shared,store:placeStore(env,ctx),
      });
    const response=(await handler(request))||await env.ASSETS.fetch(request);
    const out=new Response(response.body,response);
    for(const [k,v]of Object.entries(securityHeaders))out.headers.set(k,v);
    return out;
  },
};
