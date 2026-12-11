import {createHandler,securityHeaders} from './lib/app.mjs';
import {AppError} from './lib/amap.mjs';

// Cloudflare Worker entry. Static files come from the assets binding; /api and /_AMapService run here.
// Secrets: AMAP_WEB_SERVICE_KEY, AMAP_JS_KEY, AMAP_JS_SECURITY_CODE, DEEPSEEK_API_KEY.
// Workers forbid sharing in-flight I/O between requests: build the handler per request, share only cached data.
const shared={cache:new Map(),mcpCache:new Map(),cityStore:{}};
const perMinute={lookup:'LOOKUP_RATE',leg:'LEG_RATE',ai:'AI_RATE',finish:'AI_RATE'};
// Only AI rounds are counted in KV (two writes per round, the day and the visitor): the free plan allows 1000 writes a
// day and one write per key per second, so per-place requests rely on LEG_RATE alone. KV trouble never blocks a visitor.
const dailyCap={ai:'AI_DAILY_LIMIT'},visitorCap={ai:'AI_VISITOR_DAILY_LIMIT'};
// The way that still works: the page's "已经想好去哪？" search uses /api/leg, which is not counted (a map click only
// moves the origin, Codex recheck 2026-12-11).
const LIMIT_TEXT='想去的地方已经定了，可以点“已经想好去哪？”直接查时间；也可以点开头例子旁的“看这次实测”，看一份完整结果。';

// One counter in KV: read, refuse at the cap, write the next value. KV has no atomic increment, so two requests in the
// same second can both pass; the cap is a budget guard, not an exact count. KV trouble never blocks a visitor.
async function count(env,key,cap,message) {
  let used=0;
  try{used=Number(await env.USAGE.get(key))||0;}catch(e){console.warn('usage get failed',key,e?.message);}
  if(used>=cap)throw new AppError(message,'DAILY_LIMIT',429);
  return ()=>env.USAGE.put(key,String(used+1),{expirationTtl:172800}).catch(e=>console.warn('usage put failed',key,e?.message));
}

function limiter(env,ctx) {
  return async(kind,request)=>{
    const ip=request.headers.get('cf-connecting-ip')||'unknown';
    const binding=env[perMinute[kind]];
    if(binding){const {success}=await binding.limit({key:`${kind}:${ip}`});if(!success)throw new AppError('操作太频繁了，请稍等一分钟再试。','RATE_LIMITED',429);}
    const cap=Number(env[dailyCap[kind]]||0),mine=Number(env[visitorCap[kind]]||0);
    if(!env.USAGE||!cap&&!mine)return;
    const day=new Date(Date.now()+8*3600000).toISOString().slice(0,10),writes=[];
    // Each visitor gets a share first, so one person trying it out cannot use up the whole day for everyone else.
    if(mine)writes.push(await count(env,`${kind}:${day}:${ip}`,mine,`你今天的 ${mine} 次 AI 推荐已经用完，明天再来。${LIMIT_TEXT}`));
    if(cap)writes.push(await count(env,`${kind}:${day}`,cap,`今天的 AI 推荐次数已经用完，明天再来。${LIMIT_TEXT}`));
    const write=Promise.all(writes.map(w=>w()));
    if(ctx?.waitUntil)ctx.waitUntil(write);else await write;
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
        readConfig:()=>({webKey:env.AMAP_WEB_SERVICE_KEY||'',jsKey:env.AMAP_JS_KEY||'',securityCode:env.AMAP_JS_SECURITY_CODE||'',deepseekKey:env.DEEPSEEK_API_KEY||'',deepseekModel:env.DEEPSEEK_MODEL||''}),
        origins:String(env.ALLOWED_ORIGINS||'').split(',').map(s=>s.trim()).filter(Boolean),
        limit:limiter(env,ctx),shared,store:placeStore(env,ctx),
      });
    const response=(await handler(request))||await env.ASSETS.fetch(request);
    const out=new Response(response.body,response);
    for(const [k,v]of Object.entries(securityHeaders))out.headers.set(k,v);
    return out;
  },
};
