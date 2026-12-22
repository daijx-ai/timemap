import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import {Readable} from 'node:stream';
import {fileURLToPath} from 'node:url';
import {createHandler,securityHeaders} from './lib/app.mjs';
const root=path.dirname(fileURLToPath(import.meta.url));

// Local entry: same handler as the Worker, config from the project .env, loopback only.
export function readEnvFile(file,fallback=process.env) {
  let content='';try{content=fs.readFileSync(file,'utf8');}catch(e){if(e.code!=='ENOENT')throw e;}
  const value=name=>content.match(new RegExp('^'+name+'\\s*=\\s*["\']?([A-Za-z0-9_.-]+)["\']?\\s*$','m'))?.[1]||fallback[name]||'';
  return {webKey:value('AMAP_WEB_SERVICE_KEY'),jsKey:value('AMAP_JS_KEY'),securityCode:value('AMAP_JS_SECURITY_CODE'),deepseekKey:value('DEEPSEEK_API_KEY'),deepseekModel:value('DEEPSEEK_MODEL'),trainKey:value('VARIFLIGHT_API_KEY')};
}
export function createApp({baseDir=root,provider,mcp,llm,trains,env=process.env}={}) {
  const files={'/':'index.html','/app.js':'app.js','/map.js':'map.js','/format.js':'format.js','/timing.js':'timing.js','/examples.js':'examples.js','/style.css':'style.css','/favicon.svg':'favicon.svg','/icons.svg':'icons.svg','/icons-LICENSE.txt':'icons-LICENSE.txt','/digits.woff2':'digits.woff2','/digits-LICENSE.txt':'digits-LICENSE.txt','/examples/xian.json':'examples/xian.json'};
  const types={'.html':'text/html','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml','.txt':'text/plain','.json':'application/json','.woff2':'font/woff2'};
  // Like worker.mjs: a fresh handler (and AMap request queue) per request, only cached data is shared, so local
  // timings and AMap call rates match production.
  const shared={cache:new Map(),mcpCache:new Map(),trainCache:new Map(),cityStore:{}};
  const server=http.createServer(async(req,res)=>{
    const port=server.address()?.port;
    for(const [k,v]of Object.entries(securityHeaders))res.setHeader(k,v);
    const handle=createHandler({readConfig:()=>readEnvFile(path.join(baseDir,'.env'),env),origins:[`http://localhost:${port}`,`http://127.0.0.1:${port}`],provider,mcp,llm,trains,shared});
    try {
      const host=req.headers.host||'';
      // The console accepts the loopback IP whitelist, but rejects localhost.
      if(req.url==='/'&&req.method==='GET'&&host===`localhost:${port}`){res.writeHead(307,{Location:`http://127.0.0.1:${port}/`,'Cache-Control':'no-store'});return res.end();}
      const request=new Request(`http://${host||'invalid'}${req.url}`,{method:req.method,headers:Object.entries(req.headers).filter(([,v])=>typeof v==='string'),body:['GET','HEAD'].includes(req.method)?undefined:Readable.toWeb(req),duplex:'half'});
      const response=await handle(request);
      if(response){
        res.writeHead(response.status,Object.fromEntries(response.headers));
        if(response.body)for await(const chunk of response.body)res.write(chunk);
        return res.end();
      }
      const p=new URL(req.url,'http://x').pathname;
      if(![`localhost:${port}`,`127.0.0.1:${port}`].includes(host)||!files[p]||req.method!=='GET'){res.writeHead(404,{'Content-Type':'text/plain; charset=utf-8'});return res.end('页面不存在。');}
      res.writeHead(200,{'Content-Type':types[path.extname(files[p])]+'; charset=utf-8','Cache-Control':'no-cache'});res.end(fs.readFileSync(path.join(root,'public',files[p])));
    } catch { if(!res.headersSent)res.writeHead(500,{'Content-Type':'text/plain; charset=utf-8'});res.end('本地服务遇到问题。'); }
  });
  return server;
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  const port=Number(process.env.PORT||4317),server=createApp();
  server.listen(port,'127.0.0.1',()=>console.log(`时间地图已启动：http://127.0.0.1:${port} （仅本机）`));
  server.on('error',e=>{console.error(e.code==='EADDRINUSE'?`端口 ${port} 已被占用；可用 PORT=4318 npm start。`:'服务无法启动。');process.exitCode=1;});
}
