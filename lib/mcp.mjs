import {AppError} from './amap.mjs';
// Client for the hosted AMap MCP server (Streamable HTTP, JSON responses, no session).
// Verified 2026-12-10: maps_weather answers with the Web service Key.
export class AmapMcp {
  constructor({getKey,fetcher=(...a)=>fetch(...a),endpoint='https://mcp.amap.com/mcp',cache=new Map()}={}) {this.getKey=getKey;this.fetcher=fetcher;this.endpoint=endpoint;this.id=0;this.cache=cache;}
  async call(name,args,{timeoutMs=15000}={}) {
    const key=this.getKey();
    if(!key)throw new AppError('尚未连接地图服务。','NOT_CONFIGURED',503);
    const cacheKey=name+JSON.stringify(args),hit=this.cache.get(cacheKey);
    if(hit&&Date.now()-hit.at<1800000)return hit.value;
    let data;
    try {
      const r=await this.fetcher(this.endpoint+'?key='+encodeURIComponent(key),{method:'POST',signal:AbortSignal.timeout(timeoutMs),redirect:'manual',headers:{'Content-Type':'application/json',Accept:'application/json, text/event-stream'},body:JSON.stringify({jsonrpc:'2.0',id:++this.id,method:'tools/call',params:{name,arguments:args}})});
      if(!r.ok)throw new Error();
      const text=await r.text();
      // Streamable HTTP may answer as an SSE frame; take the last data line.
      const body=text.trim().startsWith('{')?text:text.split('\n').filter(l=>l.startsWith('data:')).pop()?.slice(5)||'';
      data=JSON.parse(body);
    } catch { throw new AppError('高德 MCP 暂时不可用。','MCP_UNAVAILABLE',502); }
    if(data.error||data.result?.isError)throw new AppError('高德 MCP 未能完成查询。','MCP_ERROR',502);
    let value;
    try {value=JSON.parse(data.result?.content?.find(c=>c.type==='text')?.text||'');} catch {throw new AppError('高德 MCP 返回了无法读取的内容。','MCP_ERROR',502);}
    if(this.cache.size>=300)this.cache.delete(this.cache.keys().next().value);
    this.cache.set(cacheKey,{at:Date.now(),value});
    return value;
  }
  async weather(adcodeOrCity,options) {
    const v=await this.call('maps_weather',{city:String(adcodeOrCity)},options);
    return {city:String(v.city||''),days:(Array.isArray(v.forecasts)?v.forecasts:[]).map(f=>({date:String(f.date||''),day:String(f.dayweather||''),night:String(f.nightweather||''),high:String(f.daytemp||''),low:String(f.nighttemp||'')}))};
  }
}
