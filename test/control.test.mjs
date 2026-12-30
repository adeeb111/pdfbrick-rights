/* Limits, pauses and the lockdown: when they refuse, whose count, and that nobody gets more through them. */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { openStore } from '../src/store.mjs';
import { rightsServer } from '../src/server.mjs';

let clock = Date.UTC(2030, 0, 1), dir, store, server, base;
const PASS = 'test-only-password', DAY = 86_400_000, MIN = 60_000, tokens = {}, key = randomBytes(32).toString('base64'), NAMES = { Root: 'admin', 'Rosa Lane': 'author', 'Dan Moss': 'author', Ben: 'reader', 'Cleo Park': 'reader', Eve: 'reader' };
async function call(who, method, path, body) {
  const r = await fetch(`${base}/api/${path}`, { method, headers: { ...(tokens[who] && { Authorization: `Bearer ${tokens[who]}` }), ...(body && { 'Content-Type': 'application/json' }) }, body: body && JSON.stringify(body) });
  return { status: r.status, ...(await r.json()) };
}
const signIn = async who => { tokens[who] = (await call(null, 'POST', 'login', { name: who, password: PASS })).token; };
const dev = n => ({ id: `device-of-the-test-${n}`, label: 'Desk' });
const protect = async (people = [{ name: 'Ben', rights: ['print'] }], title = 'Plan') => (await call('Rosa Lane', 'POST', 'docs', { title, key, people })).id;
const ask = async (who, id, what = 'open', n = '1') => { const r = await call(who, 'POST', `docs/${id}/${what}`, { device: dev(`${n}-${who.replace(' ', '')}`) }); return { ...r, l: r.licence && JSON.parse(r.licence) }; };
/* (a session belongs to one device: another one signs in again) */
const elsewhere = async (who, id, n) => { await signIn(who); const r = await ask(who, id, 'open', n); await signIn(who); return r; };
const limit = async (id, v, who = 'Rosa Lane') => { const r = await call(who, 'POST', `docs/${id}/limits`, v); return r.status; };
const why = r => r.why ?? r.code ?? 'open';
/* (sessions last 12 hours) */
const later = async ms => { clock += ms; for (const n of Object.keys(NAMES)) await signIn(n); };

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'rights-c-')); store = openStore(dir, () => clock);
  for (const [name, role] of Object.entries(NAMES)) await store.addUser('test', { name, password: PASS, role });
  server = rightsServer(store, { now: () => clock }); server.keepAliveTimeout = 60_000;
  await new Promise(r => server.listen(0, '127.0.0.1', r)); base = `http://127.0.0.1:${server.address().port}`; for (const n of Object.keys(NAMES)) await signIn(n);
  for (const [g, ...l] of [['Class', 'Ben', 'Cleo Park'], ['Choir', 'Ben']]) { const { id } = await call('Root', 'POST', 'groups', { name: g }); for (const name of l) await call('Root', 'POST', `groups/${id}/members`, { name, on: true }); }
});
after(() => { server.closeAllConnections(); server.close(); store.close(); rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); });

test('it opens from a time on, and says from when; its owner is not held up', async () => {
  const id = await protect(); assert.equal(await limit(id, { from: clock + DAY }), 200);
  const r = await ask('Ben', id); assert.equal(r.status, 403); assert.equal(r.code, 'revoked'); assert.equal(r.why, 'not-yet'); assert.match(r.message, /2030/); assert.ok(!('key' in r));
  assert.equal(why(await ask('Rosa Lane', id)), 'open'); assert.equal((await ask('Eve', id)).code, 'no-access');
  await later(DAY); assert.equal(why(await ask('Ben', id)), 'open');
});
test('days count for each person from their own first opening, and bound what is kept offline', async () => {
  const id = await protect([{ name: 'Ben', rights: [], offline: 720 }, { name: 'Cleo Park', rights: [] }]); await limit(id, { days: 7 });
  const first = await ask('Ben', id), end = clock + 7 * DAY; assert.equal(first.l.until, end); assert.equal(first.l.offlineUntil, end);
  await later(6 * DAY); assert.equal((await ask('Ben', id)).l.until, end); assert.equal((await ask('Cleo Park', id)).l.until, clock + 7 * DAY);
  await later(DAY); for (const what of ['open', 'check']) assert.equal((await ask('Ben', id, what)).code, 'expired'); assert.equal(why(await ask('Cleo Park', id)), 'open');
  assert.equal((await call('Rosa Lane', 'POST', `docs/${id}/limits/again`, { name: 'Ben' })).status, 200); assert.equal((await ask('Ben', id, 'check')).l.until, clock + 7 * DAY);
  await call('Rosa Lane', 'POST', `docs/${id}/people`, { name: 'Ben', rights: [], until: clock + DAY }); assert.equal((await ask('Ben', id)).l.until, clock + DAY, 'never longer than was given');
});
test('openings are counted: a check and a reload are not, the last one lasts, another device is', async () => {
  const id = await protect([{ name: 'Ben', rights: [], offline: 24 }]); await limit(id, { times: 2 });
  const a = await ask('Ben', id); assert.equal(why(a), 'open'); assert.equal(a.l.offlineUntil, null);
  clock += 9 * MIN; assert.equal(why(await ask('Ben', id)), 'open'); clock += 2 * MIN; assert.equal(why(await ask('Ben', id)), 'open', 'the second one: the ten minutes run from the first');
  assert.equal((await elsewhere('Ben', id, '2')).why, 'used-up'); assert.equal(why(await ask('Ben', id)), 'open', 'a reload of the last one');
  clock += 3 * 60 * MIN; assert.equal(why(await ask('Ben', id, 'check')), 'open', 'still open'); const no = await ask('Ben', id); assert.equal(no.code, 'revoked'); assert.equal(no.why, 'used-up'); assert.match(no.message, /2 times/); assert.equal(why(await ask('Ben', id, 'check')), 'open');
  const l = await call('Rosa Lane', 'GET', `docs/${id}/limits?name=Ben`); assert.equal(l.most, 2);
  await call('Rosa Lane', 'POST', `docs/${id}/limits/again`, { name: 'Ben' }); assert.equal(why(await ask('Ben', id)), 'open'); assert.equal((await call('Rosa Lane', 'GET', `docs/${id}/limits?name=Ben`)).most, 1);
});
test('two devices take turns within the window without using up more, and many at once never go over', async () => {
  const id = await protect(); await limit(id, { times: 2 });
  for (const n of ['1', '2', '1', '2']) assert.equal(why(await elsewhere('Ben', id, n)), 'open'); assert.equal((await elsewhere('Ben', id, '3')).why, 'used-up');
  const other = await protect(); await limit(other, { times: 1 }); const me = [1, 2, 3, 4].map(() => ({ id: store.users().find(u => u.name === 'Ben').id, name: 'Ben' }));
  const got = me.map((m, i) => { try { store.openDoc(m, other, dev(`many-${i}`)); return 1; } catch (e) { assert.equal(e.why, 'used-up'); return 0; } }); assert.equal(got.reduce((a, b) => a + b), 1);
});
test('by name comes first for each limit; otherwise the strictest of the groups and the document', async () => {
  const id = await protect([{ group: 'Class', rights: [] }]), of = async (who, n = '1') => (await call('Rosa Lane', 'GET', `docs/${id}/limits?name=${who}`)).others;
  await limit(id, { times: 5, days: 30 }); await limit(id, { group: 'Class', times: 3, from: clock - DAY }); await limit(id, { group: 'Choir', times: 4, days: 2, from: clock + DAY });
  assert.deepEqual(await of('Ben'), { from: clock + DAY, days: 2, times: 3, paused: false }); assert.deepEqual(await of('Cleo Park'), { from: clock - DAY, days: 30, times: 3, paused: false });
  assert.equal((await ask('Ben', id)).why, 'not-yet');
  await limit(id, { name: 'Ben', from: 0 }); let r = await ask('Ben', id); assert.equal(why(r), 'open'); assert.equal(r.l.until, clock + 2 * DAY, 'the other limits stay as they were');
  await limit(id, { name: 'Ben', days: 10, times: 1 }); r = await ask('Ben', id, 'check'); assert.equal(r.l.until, clock + 10 * DAY); clock += 11 * MIN; assert.equal((await ask('Ben', id)).why, 'used-up');
  await limit(id, { name: 'Ben', from: null, days: null, times: null }); assert.equal((await ask('Ben', id)).why, 'not-yet');
});
test('a pause of the document, a group or a person keeps what was given', async () => {
  const id = await protect([{ name: 'Ben', rights: ['print'] }, { group: 'Class', rights: [] }]);
  for (const [who, shut, open] of [[{}, ['Ben', 'Cleo Park'], ['Rosa Lane']], [{ name: 'Ben' }, ['Ben'], ['Cleo Park']], [{ group: 'Choir' }, ['Ben'], ['Cleo Park']]]) {
    assert.equal(await limit(id, { ...who, paused: true }), 200);
    for (const n of shut) for (const what of ['open', 'check']) { const r = await ask(n, id, what); assert.equal(r.code, 'revoked'); assert.equal(r.why, 'paused'); } for (const n of open) assert.equal(why(await ask(n, id)), 'open');
    await limit(id, { ...who, paused: false });
  }
  await limit(id, { name: 'Ben', from: 0, days: 0, times: 0 }); await limit(id, { group: 'Class', paused: true }); assert.equal((await ask('Ben', id)).why, 'paused', 'no limit by name does not lift a pause'); await limit(id, { group: 'Class', paused: false });
  assert.deepEqual((await ask('Ben', id)).l.rights, ['print']);
});
test('limits give nobody access, and only who manages the document sets or sees them', async () => {
  const id = await protect([]); await limit(id, { name: 'Eve', from: 0, days: 0, times: 0 }); assert.equal((await ask('Eve', id)).code, 'no-access'); assert.equal((await ask('Root', id)).code, 'no-access');
  for (const who of ['Dan Moss', 'Ben']) for (const [m, p, b] of [['GET', 'limits'], ['GET', 'limits/people'], ['POST', 'limits', { times: 1 }], ['POST', 'limits/again', { name: 'Ben' }]]) assert.equal((await call(who, m, `docs/${id}/${p}`, b)).status, who === 'Ben' ? 403 : 404);
  for (const b of [{ times: -1 }, { times: 1.5 }, { times: 1001 }, { days: 3651 }, { days: '7' }, { from: 'soon' }, { paused: 1 }]) assert.equal(await limit(id, b), 400, JSON.stringify(b));
  assert.equal(await limit(id, { name: 'Nobody', times: 1 }), 404); assert.equal(await limit(id, { group: 'Nobody', times: 1 }), 404); assert.equal(await limit(id, { name: 'Rosa Lane', times: 1 }), 409); assert.equal((await call('Rosa Lane', 'POST', `docs/${id}/limits/again`, { name: 'Ben' })).status, 409);
});
test('the list of people comes in parts and leaves the owner out', async () => {
  const id = await protect([{ group: 'Class', rights: [] }, { name: 'Ben', rights: [] }]); await limit(id, { name: 'Eve', times: 2 }); await ask('Cleo Park', id); await ask('Rosa Lane', id);
  const l = (await call('Rosa Lane', 'GET', `docs/${id}/limits/people`)); assert.deepEqual(l.people.map(p => [p.name, p.used, p.times]), [['Class', 0, null], ['Ben', 0, null], ['Cleo Park', 1, null], ['Eve', 0, 2]]); assert.equal(l.more, false);
  assert.deepEqual((await call('Rosa Lane', 'GET', `docs/${id}/limits/people?after=${l.people[1].id}`)).people.map(p => p.name), ['Cleo Park', 'Eve']); assert.equal((await call('Rosa Lane', 'GET', `docs/${id}/limits/people?after=x`)).status, 400);
});
test('a lockdown shuts everything for everyone, and lifting it brings back exactly what was there', async () => {
  const id = await protect(), lock = (who, b) => call(who, 'POST', 'control/lockdown', b), mine = (await call('Rosa Lane', 'POST', 'docs', { title: 'Root reads', key, people: [{ name: 'Root', rights: [] }] })).id; await limit(id, { name: 'Ben', times: 9 }); await ask('Ben', id);
  for (const who of ['Rosa Lane', 'Ben']) assert.equal((await lock(who, { on: true, all: true, reason: 'Lost laptop' })).status, 403);
  for (const b of [{ on: true, all: true }, { on: true, all: true, reason: ' ' }, { on: true, all: true, reason: 'x'.repeat(201) }, { on: true, all: false, docs: [], reason: 'x' }, { on: true, reason: 'x' }, { on: 'yes' }]) assert.equal((await lock('Root', b)).status, 400);
  assert.equal((await lock('Root', { on: true, all: true, reason: 'Lost laptop' })).status, 200);
  for (const [who, d] of [['Rosa Lane', id], ['Ben', id], ['Root', mine]]) for (const what of ['open', 'check']) { const r = await ask(who, d, what); assert.equal(r.code, 'revoked'); assert.equal(r.why, 'lockdown'); assert.ok(!/laptop/i.test(JSON.stringify(r))); }
  assert.equal((await ask('Eve', id)).code, 'no-access'); assert.equal((await lock('Root', { on: true, all: false, docs: [id], reason: 'x' })).status, 409);
  assert.deepEqual(await call('Ben', 'GET', 'control/lockdown'), { status: 200, on: true, all: true }); assert.ok(!/laptop/i.test(JSON.stringify([await call('Rosa Lane', 'GET', 'control/lockdown'), await call('Rosa Lane', 'GET', `docs/${id}/log`)]))); assert.equal((await call('Root', 'GET', 'control/lockdown')).reason, 'Lost laptop');
  const fresh = await protect(); assert.equal((await ask('Ben', fresh)).why, 'lockdown');
  await lock('Root', { on: false }); for (const [who, d] of [['Rosa Lane', id], ['Ben', id], ['Root', mine], ['Ben', fresh]]) assert.equal(why(await ask(who, d)), 'open'); const l = await call('Rosa Lane', 'GET', `docs/${id}/limits?name=Ben`); assert.equal(l.times, 9); assert.equal(l.most, 1);
});
test('chosen documents alone are shut, more can follow, and an offline copy is told', async () => {
  const a = await protect([{ name: 'Ben', rights: [], offline: 24 }], 'A'), b = await protect(undefined, 'B'), lock = b => call('Root', 'POST', 'control/lockdown', b), kept = await ask('Ben', a);
  assert.equal((await lock({ on: true, all: false, docs: [a, 'nothing'], reason: 'x' })).status, 404); assert.equal(why(await ask('Ben', a)), 'open', 'all or nothing');
  await lock({ on: true, all: false, docs: [a], reason: 'x' }); assert.equal((await ask('Ben', a)).why, 'lockdown'); assert.equal(why(await ask('Ben', b)), 'open');
  assert.equal((await call(null, 'POST', 'still', { licence: kept.licence, signature: kept.signature })).why, 'lockdown');
  assert.equal((await call('Ben', 'GET', 'control/lockdown')).on, false); assert.equal((await call('Dan Moss', 'GET', 'control/lockdown')).on, false); assert.equal((await call('Rosa Lane', 'GET', 'control/lockdown')).documents, 1);
  await lock({ on: true, all: false, docs: [b], reason: 'y' }); for (const d of [a, b]) assert.equal((await ask('Ben', d)).why, 'lockdown'); assert.deepEqual((await call('Root', 'GET', 'control/lockdown/docs')).docs.map(d => d.title).sort(), ['A', 'B']);
  await lock({ on: false }); for (const d of [a, b]) assert.equal(why(await ask('Ben', d)), 'open');
});
test('what was opened before this part was there is counted from the history', () => {
  const at = mkdtempSync(join(tmpdir(), 'rights-c-')); let s = openStore(at, () => 5000);
  return (async () => {
    try {
      await s.addUser('test', { name: 'Rosa Lane', password: PASS, role: 'author' }); await s.addUser('test', { name: 'Ben', password: PASS, role: 'reader' }); const as = async n => s.session((await s.login(n, PASS)).token), { id } = s.addDoc(await as('Rosa Lane'), { title: 'Old', key, people: [{ name: 'Ben' }] });
      s.openDoc(await as('Ben'), id, dev('x')); s.close();
      const { DatabaseSync } = await import('node:sqlite'), db = new DatabaseSync(join(at, 'rights.db')); db.exec("DELETE FROM control_opens; DELETE FROM meta WHERE name = 'control-counted'"); db.close();
      s = openStore(at, () => 9000); const l = s.control.limits(await as('Rosa Lane'), id, { name: 'Ben' }); assert.equal(l.most, 1); assert.equal(l.first, 5000);
    } finally { s.close(); rmSync(at, { recursive: true, force: true, maxRetries: 3 }); }
  })();
});
test('the screens name only pictures that are drawn, and write nothing as HTML', () => {
  const page = n => readFileSync(new URL(`../page/${n}`, import.meta.url), 'utf8'), ui = page('ui.js'), D = new Set([...ui.slice(ui.indexOf('const D'), ui.indexOf('export function ico')).matchAll(/(\w+): '</g)].map(m => m[1]));
  for (const f of ['parts/control.js', 'parts/collections.js']) { const t = page(f); assert.ok(!/innerHTML| style[=:]|—/.test(t), f); for (const [, n] of t.matchAll(/(?<![.\w])(?:ico|btn|go|line|toggle|empty|sure|tag|field|number)\('(\w+)'/g)) assert.ok(D.has(n), `${f}: ${n}`); for (const [, n] of t.matchAll(/'[^']*'?\]?: \['(\w+)', '/g)) assert.ok(D.has(n), `${f}: ${n}`); for (const [, n] of t.matchAll(/\['\w*', '(\w+)', '/g)) assert.ok(D.has(n), `${f}: ${n}`); }
});
