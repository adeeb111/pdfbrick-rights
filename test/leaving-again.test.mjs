/* What was done when someone left stays written down: asked for again, after they came back, and with the data of a version before. */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { openStore } from '../src/store.mjs';
import { rightsServer } from '../src/server.mjs';
import { browser, load, shared } from './dom.mjs';

const HOUR = 3_600_000, PASS = 'test-only-password', tokens = {}, ids = {};
let clock = Date.UTC(2030, 0, 1), dir, store, server, base;
async function call(who, method, path, body) {
  const r = await fetch(`${base}/api/${path}`, { method, headers: { Authorization: `Bearer ${tokens[who]}`, ...(body && { 'Content-Type': 'application/json' }) }, body: body && JSON.stringify(body) });
  return { status: r.status, ...(await r.json()) };
}
const ok = async (...a) => { const r = await call(...a); assert.equal(r.status, 200, `${a[1]} ${a[2]}: ${r.message}`); return r; };
const doc = async (title, who) => (await ok(who, 'POST', 'docs', { title, key: randomBytes(32).toString('base64'), people: [] })).id;
const person = async (name, role) => { ids[name] = (await store.addUser('test', { name, password: PASS, role })).id; tokens[name] = (await store.login(name, PASS)).token; };
const about = name => ok('Root', 'GET', `leaving/${ids[name]}`), leave = (name, to) => ok('Root', 'POST', 'leaving', { user: ids[name], ...(to && { to }) });
const logged = async name => (await ok('Root', 'POST', 'reports/history', { kind: 'changes' })).log.filter(l => l.what === 'left' && l.about.startsWith(name)).length;

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'rights-g-')); store = openStore(dir, () => clock); server = rightsServer(store, { now: () => clock }); await new Promise(r => server.listen(0, '127.0.0.1', r)); base = `http://127.0.0.1:${server.address().port}`;
  for (const p of [['Root', 'admin'], ['Ann', 'author'], ['Dan', 'author'], ['Kim', 'author'], ['Lee', 'reader']]) await person(...p);
});
after(() => { server.closeAllConnections(); server.close(); store.close(); rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); });

test('asked for again with nothing left to do, it says what was done then and writes nothing', async () => {
  await doc('Plan', 'Ann'); const first = await leave('Ann', 'Dan'), was = (await about('Ann')).done; assert.deepEqual([was.heir, was.documents, was.opened], ['Dan', 1, 1]);
  clock += HOUR;
  for (const to of [undefined, 'Dan', 'Kim']) { const r = await leave('Ann', to); assert.deepEqual([r.already, r.to, r.documents, r.opened], [true, first.to, first.documents, first.opened]); }
  assert.equal((await ok('Root', 'POST', 'leaving/look', { user: ids.Ann })).already, true);
  const a = await about('Ann'); assert.deepEqual([a.done, a.earlier, await logged('Ann')], [was, [], 1]);
});
test('two at the same moment: one does it, the other hears what was done', async () => {
  await doc('Both', 'Kim'); const l = await Promise.all([leave('Kim', 'Dan'), leave('Kim', 'Root')]);
  assert.equal(l.filter(r => r.already).length, 1); assert.equal(l[0].to, l[1].to); assert.equal((await about('Kim')).done.documents, 1); assert.equal(await logged('Kim'), 1);
});
test('someone who came back and leaves again has a record of each time', async () => {
  const was = (await about('Ann')).done; clock += HOUR; await ok('Root', 'PATCH', `users/${ids.Ann}`, { active: true }); tokens.Ann = (await store.login('Ann', PASS)).token;
  await doc('One', 'Ann'); await doc('Two', 'Ann'); await leave('Ann', 'Root'); let a = await about('Ann'); assert.deepEqual([a.done.heir, a.done.documents, a.earlier], ['Root', 2, [was]]);
  /* (back once more and gone with nothing: that is a time of its own too) */
  clock += HOUR; await ok('Root', 'PATCH', `users/${ids.Ann}`, { active: true }); const second = a.done; await leave('Ann'); a = await about('Ann'); assert.deepEqual([a.done.heir, a.done.documents, a.earlier], [null, 0, [second, was]]);
});
test('a data folder of the version before: its record is kept, not written over', async () => {
  const old = mkdtempSync(join(tmpdir(), 'rights-o-')); try {
    let s = openStore(old, () => clock); await s.addUser('test', { name: 'Root', password: PASS, role: 'admin' }); const { id } = await s.addUser('test', { name: 'Old', password: PASS, role: 'reader' }); s.close();
    const db = new DatabaseSync(join(old, 'rights.db')); db.exec('DROP TABLE leaving_earlier'); db.prepare('INSERT INTO leaving_done (user, at, by, heir, documents, collections, opened, groups, assistants) VALUES (?, 5, ?, ?, 4, 1, 9, 2, 0)').run(id, 'Root', 'Dan'); db.close();
    s = openStore(old, () => clock); const me = s.session((await s.login('Root', PASS)).token), part = s.leaving; await part.go(me, s, { user: id }); const a = part.about(me, id); assert.deepEqual([a.done.documents, a.earlier.map(d => [d.at, d.heir, d.documents])], [0, [[5, 'Dan', 4]]]); s.close();
  } finally { rmSync(old, { recursive: true, force: true, maxRetries: 3 }); }
});
test('the screen shows each time', async () => {
  const s = browser(), ctx = { ...await shared({ api: async (m, p, b) => { const r = await call('Root', m, p, b); if (r.status !== 200) throw new Error(r.message); return r; }, me: { name: 'Root', role: 'admin' }, screen: s, moved: [] }), clock: () => '12:00' }, { pages } = (await load('/parts/leaving.js')).default(ctx);
  s.show(await pages.leaving(ids.Ann)); assert.match(s.text(), /Left before/); assert.match(s.text(), /Root took over 2 documents/); assert.match(s.text(), /Dan took over 1 document/);
  s.show(await pages.leaving(ids.Kim)); assert.doesNotMatch(s.text(), /Left before/);
});
