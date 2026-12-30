/* "Is everything well?": what it says is right, only admins may ask, and what cannot be reached does not break it. */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { closeSync, mkdtempSync, openSync, rmSync, statSync, writeSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { openStore } from '../src/store.mjs';
import { rightsServer, VERSION } from '../src/server.mjs';

const DAY = 86_400_000, PASS = 'test-only-password', tokens = {}; let clock = Date.UTC(2030, 0, 1), dir, store, server, base;
const call = async (who, method, path, body) => { const r = await fetch(`${base}/api/${path}`, { method, headers: { ...(tokens[who] && { Authorization: `Bearer ${tokens[who]}` }), ...(body && { 'Content-Type': 'application/json' }) }, body: body && JSON.stringify(body) }); return { status: r.status, ...(await r.json()) }; };
const by = r => Object.fromEntries(r.list.map(x => [x.id, x]));
before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'rights-h-')); store = openStore(dir, () => clock); server = rightsServer(store, { now: () => clock }); await new Promise(r => server.listen(0, '127.0.0.1', r)); base = `http://127.0.0.1:${server.address().port}`;
  for (const [name, role] of [['Root', 'admin'], ['Ann Field', 'author'], ['Ben', 'reader']]) { await store.addUser('test', { name, password: PASS, role }); tokens[name] = (await store.login(name, PASS)).token; }
});
after(() => { server.closeAllConnections(); server.close(); store.close(); rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); });

test('only admins may ask, and the answer for a monitor is still there for everyone', async () => {
  for (const [who, status] of [[null, 401], ['Ben', 403], ['Ann Field', 403]]) { assert.equal((await call(who, 'GET', 'health/all')).status, status); assert.equal((await call(who, 'POST', 'health/check', {})).status, status); }
  assert.deepEqual(await call(null, 'GET', 'health'), { status: 200, ok: true });
});
test('the numbers are right, and one admin, no phone code and an old backup need care', async () => {
  const r = await call('Root', 'GET', 'health/all?wait=1'), x = by(r); assert.equal(r.status, 200); assert.deepEqual([x.database.ok, x.database.care, x.database.at], [true, false, clock]); assert.ok(x.database.bytes >= statSync(join(dir, 'rights.db')).size); assert.ok(x.disk.bytes > 0);
  assert.deepEqual([x.admins.n, x.admins.care, x.codes.n, x.codes.of, x.codes.bare, x.codes.care], [1, true, 0, 3, 1, true]); assert.deepEqual([x.running.since, x.running.version, x.https.https], [clock, VERSION, false]);
  assert.equal(x.backup.care, false); assert.ok(r.first.includes('admins') && !r.first.includes('codes'));
  store.addDoc(store.session(tokens.Root), { title: 'One', key: randomBytes(32).toString('base64') }); assert.equal(by(await call('Root', 'GET', 'health/all')).backup.care, true);
  store.backedUp(); assert.equal(by(await call('Root', 'GET', 'health/all')).backup.care, false); store.backupProblem('The disk is full.'); const p = await call('Root', 'GET', 'health/all'); assert.deepEqual([by(p).backup.care, by(p).backup.problem, p.first.includes('backup')], [true, 'The disk is full.', false]); store.backupProblem(null);
  const { id } = await store.addUser('test', { name: 'Eve', password: PASS, role: 'admin' }); assert.equal(by(await call('Root', 'GET', 'health/all')).admins.care, false); await store.changeUser({ name: 'Root' }, id, { active: false }); assert.equal(by(await call('Root', 'GET', 'health/all')).admins.care, true);
  assert.equal(by(await store.health.look({ ...store.status(), lastBackup: clock - 8 * DAY }, {})).backup.care, true);
});
test('a backup folder is looked at, and one that is gone needs care', async () => {
  const ok = by(await store.health.look(store.status(), {}, { backups: tmpdir() })), gone = by(await store.health.look(store.status(), {}, { backups: join(dir, 'not there') })); assert.ok(ok.backupdisk.bytes > 0); assert.deepEqual([gone.backupdisk.bytes, gone.backupdisk.care], [null, true]); assert.equal('backupdisk' in by(await store.health.look(store.status(), {}, { backups: '' })), false);
});
test('the database is checked again after a day or when asked, and damage is seen', async () => {
  clock += DAY / 3; assert.equal(by(await call('Root', 'GET', 'health/all?wait=1')).database.at, clock - DAY / 3); tokens.Root = (await store.login('Root', PASS)).token; assert.equal(by(await call('Root', 'POST', 'health/check', {})).database.at, clock);
  const bad = mkdtempSync(join(tmpdir(), 'rights-h-')); let s;
  try { s = openStore(bad); await s.health.look(s.status(), {}, { wait: true }); s.close(); s = null; const f = openSync(join(bad, 'rights.db'), 'r+'), page = 4096; for (let at = 5 * page; at < statSync(join(bad, 'rights.db')).size; at += page) writeSync(f, Buffer.alloc(200, 7), 0, 200, at); closeSync(f);
    const { default: part } = await import('../src/parts/health.mjs'), look = part.make({ q: () => ({ get: () => ({ n: 1, admins: 1, codes: 0, own: 1, bare: 1 }) }), dir: bad, now: () => clock }).can.look; assert.equal(by(await look({ documents: 0 }, {}, { wait: true })).database.ok, false);
  } finally { s?.close(); rmSync(bad, { recursive: true, force: true, maxRetries: 5 }); }
});
