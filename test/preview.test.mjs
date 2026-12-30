/* "What will happen": the numbers are right, also for access that comes from another part, and nothing of it stays. */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { openStore, PARTS } from '../src/store.mjs';
import { rightsServer } from '../src/server.mjs';

const HOUR = 3_600_000, DAY = 24 * HOUR, PASS = 'test-only-password', KEY = randomBytes(32).toString('base64'), tokens = {}, ids = {}, device = n => ({ id: `device-of-the-test-${n}`, label: `Desk ${n}` });
let clock = Date.UTC(2030, 0, 1), dir, store, server, base, core;
/* a part of its own that gives access another way, like a collection would: `gives` is [document, person] */
const gives = [], leaks = []; let boom = false;
PARTS.push({ name: 'zz', make: c => { core = c; return {
  grants: ({ doc, user }) => gives.filter(g => g[0] === doc && (g[1] === user || c.q('SELECT 1 FROM members WHERE grp = ? AND user = ?').get(g[1], user))).map(() => ({ rights: 'print', until: null, offline: 0, revoked: null })),
  gate: ({ d }) => (leaks.includes(d.id) ? { no: ['no-access', 'Not yet.', 'not-yet'] } : null), forget: () => { if (boom) throw new Error('broken on purpose'); } }; } });

async function call(who, method, path, body) {
  const r = await fetch(`${base}/api/${path}`, { method, headers: { ...(tokens[who] && { Authorization: `Bearer ${tokens[who]}` }), ...(body && { 'Content-Type': 'application/json' }) }, body: body && JSON.stringify(body) });
  return { status: r.status, ...(await r.json()) };
}
const whole = () => { const db = new DatabaseSync(join(dir, 'rights.db'), { readOnly: true }); try { return JSON.stringify(db.prepare("SELECT name, sql FROM sqlite_master ORDER BY name").all().map(t => [t.name, t.sql, /^CREATE TABLE/.test(t.sql) ? db.prepare(`SELECT * FROM ${t.name}`).all() : 0])); } finally { db.close(); } };
const see = async (who, what) => { const was = whole(), r = await call(who, 'POST', 'preview', what); assert.equal(whole(), was, `${what.what} left something behind`); return r; };
const doc = async (title, people = [], who = 'Ann Field') => (await call(who, 'POST', 'docs', { title, key: KEY, people })).id;
const grp = async (name, ...people) => { const { id } = await call('Root', 'POST', 'groups', { name }); for (const p of people) await call('Root', 'POST', `groups/${id}/members`, { name: p, on: true }); return id; };

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'rights-w-')); store = openStore(dir, () => clock); server = rightsServer(store, { now: () => clock }); await new Promise(r => server.listen(0, '127.0.0.1', r)); base = `http://127.0.0.1:${server.address().port}`;
  for (const [name, role] of [['Root', 'admin'], ['Ann Field', 'author'], ['Dan Moss', 'author'], ['Rosa Lane', 'reader'], ['Ben', 'reader'], ['Cleo Park', 'reader'], ['Eve', 'reader']]) { ids[name] = (await store.addUser('test', { name, password: PASS, role })).id; tokens[name] = (await store.login(name, PASS)).token; }
});
after(() => { PARTS.pop(); server.closeAllConnections(); server.close(); store.close(); rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); });

test('a group: who loses what, who keeps it another way, and who is left with nothing', async () => {
  const choir = await grp('Choir', 'Rosa Lane', 'Ben', 'Cleo Park'), a = await doc('Songs', [{ group: 'Choir' }, { name: 'Ben' }]), b = await doc('Dates', [{ group: 'Choir' }]); await doc('Other', [{ name: 'Cleo Park' }]);
  const r = await see('Root', { what: 'group', group: choir });
  assert.deepEqual([r.before, r.people, r.documents, r.all, r.keep, r.cut], [3, 3, 2, 1, 0, false]); assert.deepEqual(r.lose.find(x => x.name === 'Ben'), { name: 'Ben', documents: 1, all: false }); assert.equal(r.lose.find(x => x.name === 'Rosa Lane').all, true);
  const one = await see('Root', { what: 'leave', group: choir, name: 'Ben' }); assert.deepEqual([one.people, one.documents, one.all], [1, 1, 0]);
  /* the author sees what happens to one document, and is told only of their own */
  const t = await see('Ann Field', { what: 'take', doc: a, group: true, name: 'choir' }); assert.deepEqual([t.before, t.people, t.keep, t.keeps[0].name, t.all, t.mine], [3, 2, 1, 'Ben', 0, true]);
  const n = await see('Ann Field', { what: 'take', doc: a, name: 'Ben' }); assert.deepEqual([n.people, n.all], [1, 0]);
  const c = await see('Ann Field', { what: 'close', doc: b }); assert.deepEqual([c.people, c.documents], [4, 1]);
  /* and afterwards it is as was said */
  await call('Root', 'DELETE', `groups/${choir}`); for (const [who, id, ok] of [['Ben', a, 200], ['Ben', b, 403], ['Rosa Lane', a, 403]]) assert.equal((await call(who, 'POST', `docs/${id}/open`, { device: device(1) })).status, ok);
});
test('access that comes from another part counts, for a person and for a group', async () => {
  const id = await doc('Shelf'), club = await grp('Club', 'Eve', 'Ben'); gives.push([id, club], [id, ids.Ben]);
  const r = await see('Root', { what: 'group', group: club }); assert.deepEqual([r.people, r.lose[0].name, r.keep, r.keeps[0].name], [1, 'Eve', 1, 'Ben']);
  assert.equal((await see('Root', { what: 'off', user: ids.Eve })).documents, 1);
  /* one that has not begun can not be opened, so nobody loses it now */
  leaks.push(id); assert.equal((await see('Root', { what: 'group', group: club })).people, 0); leaks.pop();
});
test('devices that keep a copy: from what was handed out and renewed, and what cannot be known for older ones', async () => {
  const id = await doc('Trip', [{ name: 'Rosa Lane', offline: 24 }]), ask = what => call('Rosa Lane', 'POST', `docs/${id}/${what}`, { device: device(1) }), look = () => see('Ann Field', { what: 'take', doc: id, name: 'Rosa Lane' });
  assert.equal((await look()).devices, 0); await ask('open'); let r = await look(); assert.deepEqual([r.devices, r.until, r.on[0].label], [1, clock + DAY, 'Desk 1']);
  clock += HOUR; await ask('check'); r = await look(); assert.equal(r.until, clock + DAY); const latest = r.until;
  /* a shorter time later does not end the copy that is there */
  await call('Ann Field', 'POST', `docs/${id}/people`, { name: 'Rosa Lane', offline: 1 }); await ask('check'); assert.equal((await look()).until, latest);
  /* one from before the end was written down: the longest it can be */
  const since = Number(core.meta('copies-since')); core.q("INSERT INTO log (at, who, what, doc, about) VALUES (?, 'Rosa Lane', 'opened', ?, 'on Old phone, may be read offline')").run(since - 5 * DAY, id);
  r = await look(); assert.deepEqual([r.devices, r.until, r.on[0].label], [2, since + 30 * DAY, 'Old phone']);
    clock = since + 31 * DAY; for (const n of ['Root', 'Ann Field', 'Dan Moss', 'Rosa Lane', 'Ben', 'Eve']) tokens[n] = (await store.login(n, PASS)).token;
  assert.equal((await look()).devices, 0);
});
test('who may ask, and what is refused; nothing stays either way', async () => {
  const id = await doc('Mine'), club = await grp('Team', 'Ben');
  for (const [who, b, status] of [['Ben', { what: 'close', doc: id }, 403], [null, { what: 'close', doc: id }, 401], ['Dan Moss', { what: 'close', doc: id }, 404], ['Dan Moss', { what: 'take', doc: id, name: 'Ben' }, 404], ['Ann Field', { what: 'off', user: ids.Ben }, 403], ['Ann Field', { what: 'group', group: club }, 403], ['Ann Field', { what: 'leave', group: club, name: 'Ben' }, 403], ['Ann Field', { what: 'everything', user: ids.Ben }, 403],
    ['Root', { what: 'off', user: ids.Root }, 409], ['Root', { what: 'everything', user: ids.Root }, 400], ['Root', { what: 'off', user: 'nobody' }, 404], ['Root', { what: 'off', user: { id: 1 } }, 404], ['Root', { what: 'group' }, 404], ['Root', { what: 'leave', group: club, name: 5 }, 400], ['Root', { what: 'leave', group: club, name: 'Nobody' }, 404], ['Ann Field', { what: 'take', doc: id, name: 'Ben' }, 404], ['Ann Field', { what: 'take', doc: id, name: 'No such group', group: true }, 404], ['Root', { what: 'burn' }, 400], ['Root', {}, 400]]) assert.equal((await see(who, b)).status, status, JSON.stringify(b));
  for (const [who, status] of [['Ben', 403], ['Ann Field', 403]]) assert.equal((await call(who, 'POST', 'preview/remove', { user: ids.Eve })).status, status);
  assert.equal((await call('Root', 'POST', 'preview/remove', { user: ids.Root })).status, 400);
});
test('nothing stays when it breaks half-way, and the server goes on', async () => {
  const id = await doc('Fragile', [{ name: 'Ben' }]), root = store.session(tokens.Root), was = whole();
  boom = true; try { assert.throws(() => store.preview.look(root, store, { what: 'everything', user: ids.Ben }), /on purpose/); } finally { boom = false; } assert.equal(whole(), was);
  assert.throws(() => core.rehearse(() => { core.together(() => core.setMeta('x', 1)); throw new Error('stop'); }), /stop/); assert.throws(() => core.rehearse(async () => { core.setMeta('x', 1); }), /wait/); assert.throws(() => core.rehearse(() => core.rehearse(() => 1)), /One/);
  /* inside, a step that fails undoes itself and what was before it stays until the end */
  core.rehearse(() => { core.setMeta('x', 1); assert.throws(() => core.together(() => { core.setMeta('x', 2); throw new Error('no'); })); assert.equal(core.meta('x'), '1'); core.together(() => core.setMeta('x', 3)); assert.equal(core.meta('x'), '3'); }); assert.equal(core.meta('x'), undefined); assert.equal(whole(), was);
  assert.equal((await call('Ben', 'POST', `docs/${id}/open`, { device: device(2) })).status, 200);
});
test('work that is too much is stopped, and the answer says so', async () => {
  const root = store.session(tokens.Root), id = await doc('Wide', [{ name: 'Ben' }, { name: 'Eve' }]), was = whole();
  const r = store.preview.look(root, store, { what: 'close', doc: id }, 3); assert.equal(r.cut, true); assert.ok(r.people <= 3); const s = store.preview.look(root, store, { what: 'close', doc: id }, core.q('SELECT count(*) AS n FROM users').get().n); assert.deepEqual([s.cut, s.allCut, s.people], [false, true, 3]); assert.equal(whole(), was);
});
test('remove from everything: groups, names and other ways, and nobody else loses anything', async () => {
  clock += HOUR; for (const n of Object.keys(ids)) tokens[n] = (await store.login(n, PASS)).token;
  const club = await grp('Garden', 'Rosa Lane', 'Ben'), a = await doc('Plants', [{ group: 'Garden' }]), b = await doc('Seeds', [{ name: 'Rosa Lane' }]), c = await doc('Tools'), shut = await doc('Shut', [{ name: 'Rosa Lane' }]), other = await doc('Hidden'); gives.push([c, ids['Rosa Lane']], [other, ids['Rosa Lane']]);
  for (const id of [shut, other]) await call('Ann Field', 'PATCH', `docs/${id}`, { revoked: true });
  const said = await see('Root', { what: 'everything', user: ids['Rosa Lane'] }); assert.equal(said.all, 1); assert.ok(said.documents >= 3);
  const did = await call('Root', 'POST', 'preview/remove', { user: ids['Rosa Lane'] }); assert.deepEqual([did.status, did.documents, did.groups], [200, said.documents, 1]);
  for (const id of [shut, other]) await call('Ann Field', 'PATCH', `docs/${id}`, { revoked: false });
  for (const id of [a, b, c, shut, other]) assert.equal((await call('Rosa Lane', 'POST', `docs/${id}/open`, { device: device(3) })).code, id === a ? 'no-access' : 'revoked');
  assert.equal((await call('Ben', 'POST', `docs/${a}/open`, { device: device(3) })).status, 200); assert.equal((await see('Root', { what: 'everything', user: ids['Rosa Lane'] })).people, 0);
  const { log } = await call('Ann Field', 'GET', `docs/${b}/log`); assert.ok(log.some(l => l.what === 'access taken away' && l.about === 'Rosa Lane')); assert.ok((await call('Root', 'GET', 'log')).log.some(l => l.what === 'removed from everything' && l.about === 'Rosa Lane'));
  /* in the group again, she may read what the group may, as anyone new in it */
  await call('Root', 'POST', `groups/${club}/members`, { name: 'Rosa Lane', on: true }); assert.equal((await call('Rosa Lane', 'POST', `docs/${a}/open`, { device: device(3) })).status, 200);
});
