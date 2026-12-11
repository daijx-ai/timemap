import {createHandler,securityHeaders} from './lib/app.mjs';
import {AppError} from './lib/amap.mjs';

// Cloudflare Worker entry. Static files come from the assets binding; /api and /_AMapService run here.
// Secrets: AMAP_WEB_SERVICE_KEY, AMAP_JS_KEY, AMAP_JS_SECURITY_CODE, DEEPSEEK_API_KEY.
// Workers forbid sharing in-flight I/O between requests: build the handler per request, share only cached data.
const shared={cache:new Map(),mcpCache:new Map(),cityStore:{}};
const perMinute={lookup:'LOOKUP_RATE',leg:'LEG_RATE',ai:'AI_RATE',finish:'AI_RATE'};
// Only AI rounds are counted in KV (three writes per round: the visitor, the day, the month): the free plan allows 1000
// writes a day and one write per key per second, so per-place requests rely on LEG_RATE alone. KV trouble never blocks
// a visitor.
// The month is what protects AMap: the personal account has 5000 keyword searches a month and AMap stops the account
// for the rest of the month past that, so AI_MONTHLY_LIMIT rounds (about 15 searches each) stay below it. The day and
// the visitor caps are wide, so that reviewers trying it on the same day from one office network are not turned away
// (user 2026-12-11: "不能到时候评委用的时候被限流了吧"; 10 a visitor and 20 a day did turn the testers away).
const caps={ai:[['visitor','AI_VISITOR_DAILY_LIMIT'],['day','AI_DAILY_LIMIT'],['month','AI_MONTHLY_LIMIT']]};
// The ways that still work: "看这次实测" opens a recorded result, and "已经想好去哪？" uses /api/leg, which is not counted.
const LIMIT_TEXT='可以先点开头例子旁的“看这次实测”，看一份完整的真实结果；想去的地方已经定了，可以用“已经想好去哪？”直接查时间。';
const LIMIT_MESSAGE={visitor:n=>`这个网络今天的 ${n} 次 AI 推荐已经用完，明天再来。${LIMIT_TEXT}`,day:()=>`今天的 AI 推荐次数已经用完，明天再来。${LIMIT_TEXT}`,month:()=>`这个月的 AI 推荐次数已经用完，下个月再来。${LIMIT_TEXT}`};

// One counter in KV: read, refuse at the cap, write the next value. KV has no atomic increment, so two requests in the
// same second can both pass; the cap is a budget guard, not an exact count.
async function count(env,key,cap,message,ttl) {
  let used=0;
  try{used=Number(await env.USAGE.get(key))||0;}catch(e){console.warn('usage get failed',key,e?.message);}
  if(used>=cap)throw new AppError(message,'DAILY_LIMIT',429);
  return ()=>env.USAGE.put(key,String(used+1),{expirationTtl:ttl}).catch(e=>console.warn('usage put failed',key,e?.message));
}

function limiter(env,ctx) {
  return async(kind,request)=>{
    const ip=request.headers.get('cf-connecting-ip')||'unknown';
    const binding=env[perMinute[kind]];
    if(binding){const {success}=await binding.limit({key:`${kind}:${ip}`});if(!success)throw new AppError('操作太频繁了，请稍等一分钟再试。','RATE_LIMITED',429);}
    if(!env.USAGE||!caps[kind])return;
    const day=new Date(Date.now()+8*3600000).toISOString().slice(0,10),month=day.slice(0,7),writes=[];
    const keys={visitor:[`${kind}:${day}:${ip}`,172800],day:[`${kind}:${day}`,172800],month:[`${kind}:${month}`,40*86400]};
    // The visitor first, so one person cannot use up the day; the month last, so a refused round never counts.
    for(const [scope,name] of caps[kind]){
      const cap=Number(env[name]||0);if(!cap)continue;
      writes.push(await count(env,keys[scope][0],cap,LIMIT_MESSAGE[scope](cap),keys[scope][1]));
    }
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
