import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read=f=>fs.readFileSync(new URL('../public/'+f,import.meta.url),'utf8');
// One release number for every static asset: a stale ?v= makes browsers mix old and new files.
test('index.html and app.js use one ?v= version, and every module preload matches an import',()=>{
  const html=read('index.html'),app=read('app.js');
  const versions=[...html.matchAll(/\?v=([\w.-]+)/g),...app.matchAll(/\?v=([\w.-]+)/g)].map(m=>m[1]);
  assert.ok(versions.length>=5,'expected versioned links in index.html and imports in app.js');
  assert.deepEqual([...new Set(versions)],[versions[0]],'mixed versions: '+[...new Set(versions)].join(', '));
  const imports=[...app.matchAll(/from\s+'\.\/([\w.-]+\?v=[\w.-]+)'/g)].map(m=>'/'+m[1]);
  const preloads=[...html.matchAll(/<link rel="modulepreload" href="([^"]+)">/g)].map(m=>m[1]);
  assert.ok(preloads.length>0,'index.html should preload the app modules');
  for(const p of preloads)assert.ok(imports.includes(p),`modulepreload ${p} does not match an import in app.js (${imports.join(', ')})`);
  assert.match(html,/<script type="module" src="\/app\.js\?v=/);
  assert.match(html,/<link rel="stylesheet" href="\/style\.css\?v=/);
});

// ---- 0.8 wording round (A1, A5, A7): what a visitor reads carries no technical words ----
const lib=f=>fs.readFileSync(new URL('../lib/'+f,import.meta.url),'utf8');
// Chinese string literals of a script, comments removed: the texts a visitor can see (error messages, labels).
const visibleStrings=src=>[...src.replace(/\/\*[\s\S]*?\*\//g,'').replace(/(^|[^:\\'"`])\/\/.*$/gm,'$1').matchAll(/(['"`])((?:\\.|(?!\1)[^\\\n])*)\1/g)].map(m=>m[2]).filter(s=>/[一-鿿]/.test(s));
// MCP_* error codes stay (they are not shown); "Key" as a word, not getKey/jsKey.
const TECH=/MCP(?!_)|交互地图|白名单|(?<![A-Za-z])Key\b|连接地图服务|Web 服务/;
test('the page and its error messages use no technical words (MCP, 交互地图, Key, 白名单)',()=>{
  const html=read('index.html');
  assert.doesNotMatch(html.replace(/<[^>]*>/g,' '),TECH,'index.html text');
  for(const m of html.matchAll(/(?:aria-label|title|placeholder)="([^"]*)"/g))assert.doesNotMatch(m[1],TECH,'index.html attribute');
  const files=[...['app.js','map.js','format.js','examples.js'].map(f=>['public/'+f,read(f)]),...fs.readdirSync(new URL('../lib/',import.meta.url)).filter(f=>f.endsWith('.mjs')).map(f=>['lib/'+f,lib(f)])];
  const bad=files.flatMap(([f,src])=>visibleStrings(src).filter(s=>TECH.test(s)).map(s=>`${f}: ${s}`));
  assert.deepEqual(bad,[],'replace with plain words, e.g. 地图 / 请点重试或刷新页面 / 地图服务还没配置好，请稍后再试。 / 天气暂时查不到');
});
test('the data notes say where the weather comes from in plain words',()=>{
  const html=read('index.html');
  assert.ok(html.includes('天气来自高德，只有 4 天内的预报；出发日更远时，先显示最近几天的预报。'),'weather note');
});
// The page draws three icons; the file ships those and no others.
test('every icon the page draws is in icons.svg, and nothing else is',()=>{
  const used=new Set([...(read('index.html')+read('app.js')).matchAll(/icons\.svg#([\w-]+)/g)].map(m=>m[1]));
  assert.deepEqual([...read('icons.svg').matchAll(/<symbol id="([\w-]+)"/g)].map(m=>m[1]).sort(),[...used].sort());
});
// 0.11 rebuilt the page: a leftover $('#old') throws on load and stops everything after it.
test('every id the scripts look up exists in index.html or is built by app.js',()=>{
  const html=read('index.html'),app=read('app.js'),ids=new Set([...(html+app).matchAll(/\bid[=:]\s*["']([\w-]+)["']/g)].map(m=>m[1]));
  const asked=[...(app+read('map.js')).matchAll(/(?:\$|querySelector)\('#([\w-]+)/g)].map(m=>m[1]).filter(id=>id!=='spot-');
  assert.ok(asked.length>40);
  assert.deepEqual([...new Set(asked)].filter(id=>!ids.has(id)),[],'in app.js or map.js but not on the page');
});

// The page builds its own query input for "已经想好去哪" (point to point); without prefer the server cannot keep a
// train for "优先高铁" there (Codex recheck 2026-12-11: the card read "公共交通（没查到高铁）").
test('every query input the page builds carries the travel preference',()=>{
  const built=[...read('app.js').matchAll(/input:\{mode:'discover'[^}]*/g)].map(m=>m[0]);
  assert.ok(built.length>=1,'expected the point-to-point input in app.js');
  for(const b of built)assert.match(b,/prefer:/,'add prefer:<prefs.mode> to: '+b.slice(0,80));
});

// Cloudflare serves the page and static files without the Worker, so their security headers come from public/_headers
// (Gemini review 2026-12-11: the live page had none).
test('public/_headers gives static files the same security headers as the Worker',async()=>{
  const {securityHeaders}=await import('../lib/app.mjs');
  const lines=read('_headers').split('\n');
  assert.equal(lines[0],'/*');
  for(const [k,v] of Object.entries(securityHeaders))assert.ok(lines.includes(`  ${k}: ${v}`),`public/_headers misses or differs on ${k}; regenerate it from securityHeaders`);
});
