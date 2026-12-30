/* "I have read this": who is asked, who may say it, and who sees the list. */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { openStore } from '../src/store.mjs';
import { rightsServer } from '../src/server.mjs';

const PASS = 'test-only-password', tokens = {}, key = randomBytes(32).toString('base64');
let clock = Date.UTC(2030, 0, 1), dir, store, server, base;
async function call(who, method, path, body) {
  const r = await fetch(`${base}/api/${path}`, { method, signal: AbortSignal.timeout(10_000), headers: { Authorization: `Bearer ${tokens[who]}`, ...(body && { 'Content-Type': 'application/json' }) }, body: body && JSON.stringify(body) });
  return { status: r.status, ...(await r.json()) };
}
const protect = async people => (await call('Rosa Lane', 'POST', 'docs', { title: 'House rules', key, people })).id, idOf = name => store.users().find(u => u.name === name).id;
const people = async (id, who = 'Rosa Lane') => (await call(who, 'GET', `receipts/${id}/people`)).people.sort((a, b) => a.name.localeCompare(b.name));
before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'rights-r-')); store = openStore(dir, () => clock);
  for (const [name, role] of [['Root', 'admin'], ['Rosa Lane', 'author'], ['Dan Moss', 'author'], ['Ben', 'reader'], ['Cleo Park', 'reader'], ['Eve', 'reader']]) { await store.addUser('test', { name, password: PASS, role }); tokens[name] = (await store.login(name, PASS)).token; }
  /* (hashing passwords keeps this one process busy, and an idle connection would be closed meanwhile) */
  server = rightsServer(store, { now: () => clock }); server.keepAliveTimeout = 300_000; await new Promise(r => server.listen(0, '127.0.0.1', r)); base = `http://127.0.0.1:${server.address().port}`;
  const g = await call('Root', 'POST', 'groups', { name: 'Class' }); for (const name of ['Ben', 'Cleo Park']) await call('Root', 'POST', `groups/${g.id}/members`, { name, on: true });
});
after(() => { server.closeAllConnections(); server.close(); store.close(); rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); });

test('off until the owner asks; members of a group are asked, and confirm once', async () => {
  const id = await protect([{ group: 'Class', rights: [] }]), q = who => call(who, 'GET', `receipts/${id}/question`), confirm = (who, version) => call(who, 'POST', `receipts/${id}/confirm`, { version });
  assert.deepEqual(await q('Ben'), { status: 200, on: false }); assert.equal((await confirm('Ben', 1)).status, 409); assert.deepEqual(await people(id), []);
  assert.equal((await call('Rosa Lane', 'POST', `receipts/${id}`, { on: true })).status, 200); assert.deepEqual(await q('Ben'), { status: 200, on: true, version: 1, at: null }); assert.equal((await q('Rosa Lane')).on, false);
  assert.deepEqual(await people(id), [{ name: 'Ben', at: null }, { name: 'Cleo Park', at: null }]);
  const at = clock; assert.equal((await confirm('Ben', 1)).at, at); clock += 5000; assert.equal((await confirm('Ben', 1)).at, at);
  assert.equal((await confirm('Cleo Park', 2)).status, 409); assert.equal((await confirm('Cleo Park')).status, 409); assert.equal((await confirm('Rosa Lane', 1)).status, 409);
  assert.deepEqual(await people(id, 'Root'), [{ name: 'Ben', at }, { name: 'Cleo Park', at: null }]);
  assert.equal((await call('Rosa Lane', 'GET', `docs/${id}/log`)).log.filter(l => l.what === 'confirmed reading' && l.who === 'Ben').length, 1);
  /* off and on keeps it; asking again starts anew */
  await call('Rosa Lane', 'POST', `receipts/${id}`, { on: false }); assert.equal((await q('Ben')).on, false); assert.equal((await call('Rosa Lane', 'POST', `receipts/${id}`, { again: true })).status, 409);
  await call('Rosa Lane', 'POST', `receipts/${id}`, { on: true }); assert.equal((await q('Ben')).at, at);
  await call('Rosa Lane', 'POST', `receipts/${id}`, { again: true }); assert.deepEqual(await q('Ben'), { status: 200, on: true, version: 2, at: null }); assert.equal((await confirm('Ben', 1)).status, 409); assert.equal((await confirm('Ben', 2)).status, 200);
});
test('it needs the right to open the document at that moment, and tells nobody else that it is there', async () => {
  const id = await protect([{ name: 'Ben', rights: [], until: clock + 10_000 }, { name: 'Cleo Park', rights: [] }]), none = randomUUID(); await call('Rosa Lane', 'POST', `receipts/${id}`, { on: true });
  for (const [m, p, b] of [['GET', 'question'], ['POST', 'confirm', { version: 1 }]]) { const r = await call('Eve', m, `receipts/${id}/${p}`, b); assert.equal(r.status, 403); assert.deepEqual(r, await call('Eve', m, `receipts/${none}/${p}`, b)); }
  assert.equal((await call('Cleo Park', 'POST', `receipts/${id}/confirm`, { version: 1 })).status, 200); await call('Rosa Lane', 'POST', `docs/${id}/revoke`, { name: 'Cleo Park' }); assert.equal((await call('Cleo Park', 'GET', `receipts/${id}/question`)).code, 'revoked');
  assert.deepEqual((await people(id)).map(p => [p.name, !!p.at, !!p.gone]), [['Ben', false, false], ['Cleo Park', true, true]]);
  clock += 20_000; assert.equal((await call('Ben', 'POST', `receipts/${id}/confirm`, { version: 1 })).code, 'expired'); assert.deepEqual((await people(id)).map(p => p.name), ['Cleo Park']);
});
test('only the owner and admins switch it and see the list; an account that is off does not count', async () => {
  const id = await protect([{ group: 'Class', rights: [] }]), none = randomUUID();
  for (const [m, p, b] of [['GET', ''], ['GET', '/people'], ['POST', '', { on: true }]]) { assert.equal((await call('Ben', m, `receipts/${id}${p}`, b)).status, 403); const r = await call('Dan Moss', m, `receipts/${id}${p}`, b); assert.equal(r.status, 404); assert.deepEqual(r, await call('Dan Moss', m, `receipts/${none}${p}`, b)); }
  for (const b of [{}, { on: 1 }, { again: false }, { on: true, again: true }]) assert.equal((await call('Rosa Lane', 'POST', `receipts/${id}`, b)).status, 400);
  await call('Rosa Lane', 'POST', `receipts/${id}`, { on: true }); await call('Root', 'PATCH', `users/${idOf('Cleo Park')}`, { active: false }); assert.deepEqual((await people(id)).map(p => p.name), ['Ben']);
});
test('a large group is gone through in parts, each person once', async () => {
  const id = await protect([{ name: 'Ben', rights: [] }]); await call('Rosa Lane', 'POST', `receipts/${id}`, { on: true });
  /* (made in the database itself: a thousand passwords would take minutes) */
  const { DatabaseSync } = await import('node:sqlite'), db = new DatabaseSync(join(dir, 'rights.db')), grp = db.prepare("SELECT id FROM groups WHERE name = 'Class'").get().id; db.exec('PRAGMA busy_timeout = 5000; BEGIN');
  for (let i = 0; i < 1000; i++) { const u = randomUUID(); db.prepare("INSERT INTO users (id, name, fold, hash, role, created) VALUES (?, ?, ?, '', 'reader', 0)").run(u, `Reader ${i}`, `reader ${i}`); db.prepare('INSERT INTO members (grp, user) VALUES (?, ?)').run(grp, u); } db.exec('COMMIT'); db.close();
  await call('Rosa Lane', 'POST', `docs/${id}/people`, { group: 'Class', rights: [] });
  const all = []; let next = '', n = 0; do { const r = await call('Rosa Lane', 'GET', `receipts/${id}/people?after=${next}`); assert.ok(r.people.length <= 500); all.push(...r.people); next = r.next; n++; } while (next !== null);
  assert.equal(n, 3); assert.equal(all.length, 1001); assert.equal(new Set(all.map(p => p.name)).size, 1001);
});
