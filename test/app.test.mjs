/* What the Windows app asks of the server, and that its page, its commands and its installer fit together. The app itself is
   tested in app/core and by the Windows build. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { openStore } from '../src/store.mjs';
import { backup } from '../src/backup.mjs';

const file = f => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
test('status says in JSON how the server is, and never begins one', () => {
  const d = mkdtempSync(join(tmpdir(), 'rights-a-')), data = join(d, 'data');
  const status = () => spawnSync(process.execPath, [fileURLToPath(new URL('../rights.mjs', import.meta.url)), 'status'], { env: { ...process.env, RIGHTS_DATA: data }, encoding: 'utf8', timeout: 30_000 });
  try {
    const none = status(); assert.equal(none.status, 1); assert.match(none.stderr, /no server/); assert.ok(!existsSync(data));
    const s = openStore(data); assert.equal(JSON.parse(status().stdout).admins, 0);
    return (async () => {
      const root = await s.addUser('test', { name: 'Rosa Lane', password: 'test-only-password', role: 'admin' }); await s.addUser('test', { name: 'Ben', password: 'test-only-password', role: 'reader' });
      const me = s.users().find(u => u.name === 'Rosa Lane'); assert.ok(root !== null); s.addDoc(me, { title: 'Plan', key: randomBytes(32).toString('base64') });
      assert.deepEqual(JSON.parse(status().stdout), { documents: 1, accounts: 2, admins: 1, lastBackup: null, backupProblem: null, backupOldKeys: false });
      backup(data, join(d, 'a.bak'), 'a long test passphrase'); s.backupProblem('The disk is full.');
      const now = JSON.parse(status().stdout); assert.ok(now.lastBackup > 0); assert.equal(now.backupProblem, 'The disk is full.');
      s.close(); writeFileSync(join(data, 'keys.json'), 'damaged'); const bad = status(); assert.equal(bad.status, 1); assert.match(bad.stderr, /keys\.json/); assert.equal(bad.stdout, '');
    })().finally(() => { try { s.close(); } catch { /* closed above */ } rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });
  } catch (e) { rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); throw e; }
});
test('the app\'s page asks only for commands that are there and allowed, and every one is used', () => {
  const page = file('app/page/app.js'), asked = new Set([...page.matchAll(/ask\('(\w+)'/g)].map(m => m[1])), list = (text, re) => new Set([...re.exec(text)[1].matchAll(/\w+/g)].map(m => m[0]));
  const made = list(file('app/src-tauri/src/main.rs'), /generate_handler!\[([^\]]+)\]/), built = list(file('app/src-tauri/build.rs'), /COMMANDS: &\[&str\] = &\[([^\]]+)\]/);
  const allowed = new Set(JSON.parse(file('app/src-tauri/capabilities/default.json')).permissions.map(p => { assert.match(p, /^allow-/); return p.slice(6).replaceAll('-', '_'); }));
  for (const other of [made, built, allowed]) assert.deepEqual([...other].sort(), [...asked].sort());
  const opens = new Set([...page.matchAll(/'open', \{ what: '(\w+)'/g)].map(m => m[1])), main = file('app/src-tauri/src/main.rs'); for (const o of opens) assert.ok(main.includes(`"${o}" =>`), o);
});
test('every picture the app\'s page names is drawn, and nothing comes from elsewhere or is written into it', () => {
  const ui = file('page/ui.js'), D = new Set([...ui.slice(ui.indexOf('const D'), ui.indexOf('export function ico')).matchAll(/(\w+): '</g)].map(m => m[1]));
  const page = file('app/page/app.js'); let n = 0; for (const [, i] of page.matchAll(/(?<![.\w])(?:ico|btn|go|line|sure|field)\('(\w+)'/g)) { assert.ok(D.has(i), i); n++; } assert.ok(n > 30);
  for (const f of ['app/page/app.js', 'app/page/index.html']) assert.ok(!/ style=| on\w+="|innerHTML|https?:/.test(file(f)), f);
  const c = JSON.parse(file('app/src-tauri/tauri.conf.json')); assert.equal(c.version, '../../package.json'); assert.ok(!/unsafe|\*|https:/.test(c.app.security.csp));
  /* (the uninstaller takes away what stands under this name in the Run key, and offers to delete folders named after the identifier) */
  assert.ok(file('app/src-tauri/src/start.rs').includes(`NAME: &str = "${c.productName}"`)); assert.ok(file('app/core/src/home.rs').includes('"PDFBrick Rights Data"')); assert.notEqual(c.productName, 'PDFBrick Rights Data');
});
