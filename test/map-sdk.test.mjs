import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {sdkConfig,sdkProxyTarget,proxySdk} from '../lib/map-sdk.mjs';
import {createApp} from '../server.mjs';
const jsKey='J'.repeat(32),securityCode='S'.repeat(32),webKey='W'.repeat(32);
const config={jsKey,securityCode,webKey};

test('JS browser config includes only the public JS Key',()=>{assert.deepEqual(sdkConfig(()=>config),{key:jsKey,version:'2.0',serviceHost:'/_AMapService'});const rendered=JSON.stringify(sdkConfig(()=>config));assert.ok(!rendered.includes(securityCode));assert.ok(!rendered.includes(webKey));assert.throws(()=>sdkConfig(()=>({jsKey})),{code:'JS_MAP_NOT_CONFIGURED'});});
test('proxy accepts only known SDK paths and overrides attacker supplied security code',()=>{const target=sdkProxyTarget('/_AMapService/v4/map/styles?key='+jsKey+'&jscode=wrong',config);assert.equal(target.origin,'https://webapi.amap.com');assert.equal(target.searchParams.get('jscode'),securityCode);for(const p of ['/etc/passwd','/https://evil.invalid','/v3/place/text','/v3/direction/driving','/v4/maps/../../evil'])assert.throws(()=>sdkProxyTarget('/_AMapService'+p,config));assert.throws(()=>sdkProxyTarget('/_AMapService/v4/maps?key=other',config),{code:'SDK_KEY_MISMATCH'});});
test('proxy rejects executable JSONP callback expressions',()=>{assert.throws(()=>sdkProxyTarget('/_AMapService/v4/maps?callback=alert(1)',config),{code:'SDK_BAD_CALLBACK'});assert.ok(sdkProxyTarget('/_AMapService/v4/maps?callback=AMap._cb_12',config));});
test('proxy redacts upstream secret echoes and never follows redirects',async()=>{let seen;const r=await proxySdk('/_AMapService/v4/maps',()=>config,async(u,opts)=>{seen={u,opts};return {ok:true,headers:new Headers({'content-type':'application/json'}),text:async()=>JSON.stringify({error:'bad '+securityCode})};},'http://localhost:4317');assert.equal(seen.opts.redirect,'manual');assert.equal(seen.opts.headers.Referer,'http://localhost:4317/');assert.ok(!r.body.includes(securityCode));assert.ok(r.body.includes('[redacted]'));});
test('proxy transport errors cannot expose the request URL',async()=>{await assert.rejects(()=>proxySdk('/_AMapService/v4/maps',()=>config,async()=>{throw Error('URL with secret '+securityCode)}),e=>e.code==='SDK_UNAVAILABLE'&&!e.message.includes(securityCode));});
function request(server,p,method='GET',body,headers={}){return new Promise((resolve,reject)=>{const port=server.address().port,req=http.request({hostname:'127.0.0.1',port,path:p,method,headers:{Host:`localhost:${port}`,...(body?{'Content-Type':'application/json'}:{}),...headers}},res=>{let text='';res.on('data',b=>text+=b);res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,body:JSON.parse(text)}));});req.on('error',reject);if(body)req.write(JSON.stringify(body));req.end();});}
test('JS security code and Web Key stay server-side; settings endpoint is gone',async t=>{const dir=fs.mkdtempSync(path.join(os.tmpdir(),'time-map-sdk-'));fs.writeFileSync(path.join(dir,'.env'),'AMAP_WEB_SERVICE_KEY='+webKey+'\nAMAP_JS_KEY='+jsKey+'\nAMAP_JS_SECURITY_CODE='+securityCode+'\n');const app=createApp({baseDir:dir,env:{}});await new Promise(r=>app.listen(0,'127.0.0.1',r));t.after(async()=>{await new Promise(r=>app.close(r));fs.rmSync(dir,{recursive:true,force:true});});let r=await request(app,'/api/map/config');assert.equal(r.body.key,jsKey);assert.ok(!JSON.stringify(r.body).includes(securityCode));assert.ok(!JSON.stringify(r.body).includes(webKey));assert.equal((await request(app,'/api/map/config','GET',undefined,{Origin:'https://evil.invalid'})).status,403);assert.equal((await request(app,'/_AMapService/v3/place/text')).status,404);assert.equal((await request(app,'/api/settings','POST',{jsKey,securityCode})).status,404);assert.equal(fs.readFileSync(path.join(dir,'.env'),'utf8').includes(securityCode),true);});

// Every page load logged console errors: AMap's log/init came back as octet-stream (proxied as 502) and its
// `javascript:void(0)` iframe broke the CSP. log/init is answered locally as an empty script (the SDK loads it with a
// <script> tag, so a 204 without a script type is refused under nosniff, seen in Chrome 2026-12-11); only that exact
// iframe URL is allowed by the CSP.
test('SDK log/init is answered locally as a script and the CSP allows only the SDK no-op iframe',async t=>{
 const {createHandler,securityHeaders}=await import('../lib/app.mjs');
 const calls=[];t.mock.method(globalThis,'fetch',async url=>{calls.push(String(url));throw new Error('network disabled');});
 const handle=createHandler({readConfig:()=>config,origins:['http://localhost'],provider:{},mcp:{},llm:{}});
 const r=await handle(new Request('http://localhost/_AMapService/v3/log/init?eventId=resource.load&t=1'));
 assert.equal(r.status,200);assert.match(r.headers.get('content-type'),/^application\/javascript/);assert.equal(await r.text(),'');assert.equal(calls.length,0);
 const cb=await handle(new Request('http://localhost/_AMapService/v3/log/init?callback=AMap._cb_7'));assert.equal(await cb.text(),'AMap._cb_7({"status":"1"});');
 const bad=await handle(new Request('http://localhost/_AMapService/v3/log/init?callback=alert(1)'));assert.equal(await bad.text(),'');
 const csp=securityHeaders['Content-Security-Policy'];assert.match(csp,/script-src [^;]*'unsafe-hashes' 'sha256-rRMdkshZyJlCmDX27XnL7g3zXaxv7ei6Sg\+yt4R3svU='/);
 const {createHash}=await import('node:crypto');assert.equal(createHash('sha256').update('javascript:void(0)').digest('base64'),'rRMdkshZyJlCmDX27XnL7g3zXaxv7ei6Sg+yt4R3svU=');
 assert.throws(()=>sdkProxyTarget('/_AMapService/v3/log/init',config),{code:'SDK_PATH_DENIED'});
});
