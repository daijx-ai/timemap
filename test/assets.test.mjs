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
