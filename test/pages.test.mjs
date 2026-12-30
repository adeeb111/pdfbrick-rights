/* The pages: everything they ask for is given out, every picture they name is there, and one document can be asked for alone. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { openStore } from '../src/store.mjs';
import { rightsServer } from '../src/server.mjs';

const page = n => readFileSync(new URL(`../page/${n}`, import.meta.url), 'utf8'), all = readdirSync(new URL('../page', import.meta.url)).filter(f => /\.(js|html)$/.test(f));
test('every file a page asks for is given out, and nothing comes from elsewhere', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'rights-p-')), store = openStore(dir), server = rightsServer(store, {}); await new Promise(r => server.listen(0, '127.0.0.1', r));
  try {
    for (const f of all) {
      const text = page(f); assert.ok(!/(src|href)=["']https?:/.test(text), f);
      for (const [, path] of text.matchAll(/(?:from |import\(|src=|href=|src: )["'](\/[\w./-]+)["']/g)) { const r = await fetch(`http://127.0.0.1:${server.address().port}${path}`); assert.equal(r.status, 200, `${f}: ${path}`); await r.arrayBuffer(); }
      /* (the server allows no style or script written into a page) */
      assert.ok(!/ style=| on\w+="/.test(text), f);
    }
  } finally { server.closeAllConnections(); server.close(); store.close(); rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); }
});
test('every picture that is named is drawn', () => {
  const ui = page('ui.js'), D = new Set([...ui.slice(ui.indexOf('const D'), ui.indexOf('export function ico')).matchAll(/(\w+): '</g)].map(m => m[1])); assert.ok(D.size > 40);
  for (const f of all) for (const [, n] of page(f).matchAll(/(?<![.\w])(?:ico|btn|go|line|toggle|empty|sure|tag|field|act2?)\('(\w+)'/g)) assert.ok(D.has(n), `${f}: ${n}`);
  const admin = page('admin.js'); for (const [, n] of admin.slice(admin.indexOf('const RIGHTS'), admin.indexOf('const OFFLINE')).matchAll(/\['\w+', '(\w+)', '/g)) assert.ok(D.has(n), n);
  for (const [, n] of admin.matchAll(/^  \w+: \['(\w+)', '|'[^']+': \['(\w+)', '/gm)) if (n) assert.ok(D.has(n), n);
});
test('one document alone, and only to who may see it', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'rights-p-')), store = openStore(dir);
  try {
    for (const [name, role] of [['Root', 'admin'], ['Ann', 'author'], ['Bo', 'author']]) await store.addUser('test', { name, password: 'test-only-password', role });
    const as = async n => store.session((await store.login(n, 'test-only-password')).token), ann = await as('Ann'), key = randomBytes(32).toString('base64');
    const { id } = store.addDoc(ann, { title: 'One', key }); store.addDoc(ann, { title: 'Two', key });
    assert.deepEqual(store.docs(ann, { id }).docs.map(d => d.title), ['One']); assert.equal(store.docs(await as('Root'), { id }).docs.length, 1); assert.equal(store.docs(await as('Bo'), { id }).docs.length, 0); assert.equal(store.docs(ann).docs.length, 2);
  } finally { store.close(); rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); }
});
