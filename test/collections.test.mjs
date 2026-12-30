/* Collections and newer versions: who gets in through them, and that nobody can widen access to what is not theirs. */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { openStore } from '../src/store.mjs';
import { rightsServer } from '../src/server.mjs';

let clock = Date.UTC(2030, 0, 1), dir, store, server, base, n = 0;
const PASS = 'test-only-password', DAY = 86_400_000, tokens = {}, key = randomBytes(32).toString('base64'), WHO = { Root: 'admin', 'Ann Field': 'admin', 'Rosa Lane': 'author', 'Dan Moss': 'author', Ben: 'reader', 'Cleo Park': 'reader', Eve: 'reader' };
async function call(who, method, path, body) {
  const r = await fetch(`${base}/api/${path}`, { method, headers: { ...(tokens[who] && { Authorization: `Bearer ${tokens[who]}` }), ...(body && { 'Content-Type': 'application/json' }) }, body: body && JSON.stringify(body) });
  return { status: r.status, ...(await r.json()) };
}
const signIn = async who => { tokens[who] = (await call(null, 'POST', 'login', { name: who, password: PASS })).token; };
const ok = async (...a) => { const r = await call(...a); assert.equal(r.status, 200, `${a.slice(0, 3).join(' ')}: ${r.message}`); return r; };
const protect = async (title = 'Plan', people = [], who = 'Rosa Lane') => (await ok(who, 'POST', 'docs', { title, key, people })).id;
const make = async (docs = [], people = [], who = 'Rosa Lane') => { const { id } = await ok(who, 'POST', 'collections', { name: `Course ${++n}` }); if (docs.length) await ok(who, 'POST', `collections/${id}/docs`, { add: docs }); for (const p of people) await ok(who, 'POST', `collections/${id}/people`, p); return id; };
const ask = async (who, id, what = 'open') => { const r = await call(who, 'POST', `docs/${id}/${what}`, { device: { id: `device-of-${who.replace(' ', '')}-01234`, label: 'Desk' } }); return { ...r, l: r.licence && JSON.parse(r.licence) }; };
const code = async (who, id) => { const r = await ask(who, id); return r.why ?? r.code ?? 'open'; };
const user = name => store.users().find(u => u.name === name).id;

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'rights-l-')); store = openStore(dir, () => clock);
  for (const [name, role] of Object.entries(WHO)) await store.addUser('test', { name, password: PASS, role });
  server = rightsServer(store, { now: () => clock }); server.keepAliveTimeout = 60_000;
  await new Promise(r => server.listen(0, '127.0.0.1', r)); base = `http://127.0.0.1:${server.address().port}`; for (const w of Object.keys(WHO)) await signIn(w);
  const { id } = await ok('Root', 'POST', 'groups', { name: 'Class' }); for (const name of ['Ben', 'Cleo Park']) await ok('Root', 'POST', `groups/${id}/members`, { name, on: true });
});
after(() => { server.closeAllConnections(); server.close(); store.close(); rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); });

test('access to a collection is access to what is in it, now and later, until it is taken away', async () => {
  const a = await protect('A'), b = await protect('B'), c = await make([a], [{ name: 'Ben', rights: ['print'], until: clock + DAY, offline: 24 }, { group: 'Class', rights: [] }]);
  const r = await ask('Ben', a); assert.deepEqual(r.l.rights, ['print']); assert.equal(r.l.until, clock + DAY); assert.equal(r.l.offlineUntil, clock + DAY); assert.equal(await code('Cleo Park', a), 'open'); assert.equal(await code('Eve', a), 'no-access'); assert.equal(await code('Ben', b), 'no-access');
  await ok('Rosa Lane', 'POST', `collections/${c}/docs`, { add: [b, b] }); assert.equal(await code('Ben', b), 'open'); await ok('Rosa Lane', 'POST', `collections/${c}/docs`, { remove: [a] }); assert.equal(await code('Ben', a), 'no-access');
  await ok('Rosa Lane', 'POST', `collections/${c}/revoke`, { name: 'Ben' }); assert.equal(await code('Ben', b), 'revoked', 'by name comes before the group, inside the collection too'); assert.equal(await code('Cleo Park', b), 'open'); assert.equal((await call('Rosa Lane', 'POST', `collections/${c}/revoke`, { name: 'Ben' })).status, 404);
  await ok('Rosa Lane', 'DELETE', `collections/${c}`); assert.equal(await code('Cleo Park', b), 'no-access'); assert.equal((await call('Rosa Lane', 'GET', `collections/${c}`)).status, 404);
});
test('what a person has or lost on the document itself comes first; several collections add up', async () => {
  const a = await protect('A', [{ name: 'Ben', rights: [] }]), c = await make([a], [{ name: 'Ben', rights: ['edit'] }, { name: 'Eve', rights: ['print'] }]); await make([a], [{ name: 'Eve', rights: ['copy'], until: clock + DAY }]);
  assert.deepEqual((await ask('Ben', a)).l.rights, []); await ok('Rosa Lane', 'POST', `docs/${a}/revoke`, { name: 'Ben' }); assert.equal(await code('Ben', a), 'revoked');
  const e = await ask('Eve', a); assert.deepEqual(e.l.rights, ['print', 'copy']); assert.equal(e.l.until, clock + DAY); assert.ok(c);
});
test('only its owner and admins manage a collection, and only with documents they manage', async () => {
  const a = await protect('A'), other = await protect('Dan reads', [], 'Dan Moss'), c = await make([a]);
  for (const [m, p, b] of [['GET', ''], ['PATCH', '', { name: 'Mine' }], ['DELETE', ''], ['GET', '/docs'], ['GET', '/choose'], ['GET', '/people'], ['GET', '/has?name=Ben'], ['GET', '/log'], ['POST', '/docs', { add: [other] }], ['POST', '/people', { name: 'Eve' }], ['POST', '/revoke', { name: 'Eve' }]]) { assert.equal((await call('Dan Moss', m, `collections/${c}${p}`, b)).status, 404, m + p); assert.equal((await call('Ben', m, `collections/${c}${p}`, b)).status, 403); }
  const free = await protect('Free'); assert.equal((await call('Rosa Lane', 'POST', `collections/${c}/docs`, { add: [free, other] })).status, 404); assert.equal((await ok('Rosa Lane', 'GET', `collections/${c}`)).documents, 1, 'all or nothing');
  assert.equal((await call('Root', 'POST', `collections/${c}/docs`, { add: [other] })).code, 'other-owner'); assert.ok(!(await ok('Root', 'GET', `collections/${c}/choose`)).docs.some(d => d.id === other)); assert.ok(!(await ok('Dan Moss', 'GET', 'collections')).collections.length); assert.ok((await ok('Root', 'GET', 'collections')).collections.some(x => x.id === c));
  assert.equal((await call('Rosa Lane', 'POST', `collections/${c}/owner`, { name: 'Dan Moss' })).status, 403);
  for (const b of [{ name: '' }, { name: 'x'.repeat(81) }, {}]) assert.equal((await call('Rosa Lane', 'POST', 'collections', b)).status, 400); assert.equal((await call('Rosa Lane', 'POST', 'collections', { name: `COURSE ${n}` })).status, 409);
  for (const b of [{ name: 'Ben', rights: ['fly'] }, { name: 'Ben', offline: 721 }, { name: 'Ben', until: 'soon' }]) assert.equal((await call('Rosa Lane', 'POST', `collections/${c}/people`, b)).status, 400); assert.equal((await call('Rosa Lane', 'POST', `collections/${c}/people`, { name: 'Nobody' })).status, 404); assert.equal((await call('Rosa Lane', 'POST', `collections/${c}/docs`, { add: Array(501).fill(a) })).status, 400);
});
test('a document handed to someone else counts no longer, whatever its old owner does', async () => {
  const a = await protect('Handed'), c = await make([a], [{ name: 'Ben', rights: [] }]); assert.equal(await code('Ben', a), 'open'); await ok('Root', 'POST', `docs/${a}/owner`, { name: 'Dan Moss' });
  assert.equal(await code('Ben', a), 'no-access'); await ok('Rosa Lane', 'POST', `collections/${c}/people`, { name: 'Eve', rights: ['edit'] }); assert.equal(await code('Eve', a), 'no-access');
  const s = await ok('Rosa Lane', 'GET', `collections/${c}`); assert.equal(s.documents, 0); assert.equal(s.asleep, 1); assert.ok(!JSON.stringify([await ok('Rosa Lane', 'GET', `collections/${c}/docs`), await ok('Rosa Lane', 'GET', `collections/${c}/choose`)]).includes('Handed'));
  await ok('Root', 'POST', `collections/${c}/owner`, { name: 'Dan Moss' }); assert.equal(await code('Ben', a), 'open'); assert.equal((await call('Rosa Lane', 'GET', `collections/${c}`)).status, 404);
});
test('an admin who is turned off or no admin any more opens nothing of others through a collection', async () => {
  const a = await protect('Of Rosa'), own = await protect('Of Ann', [], 'Ann Field'), c = await make([a, own], [{ name: 'Eve', rights: [] }], 'Ann Field'); assert.equal(await code('Eve', a), 'open'); assert.ok(c);
  assert.deepEqual((await ok('Rosa Lane', 'GET', `docs/${a}/collections`)).collections.map(x => [x.owner, x.own]), [['Ann Field', false]]);
  await ok('Root', 'PATCH', `users/${user('Ann Field')}`, { active: false }); assert.equal(await code('Eve', a), 'no-access'); assert.equal(await code('Eve', own), 'open', 'what was theirs goes on, as access by name does');
  await ok('Root', 'PATCH', `users/${user('Ann Field')}`, { active: true, role: 'author' }); assert.equal(await code('Eve', a), 'no-access'); await ok('Root', 'PATCH', `users/${user('Ann Field')}`, { role: 'admin' }); assert.equal(await code('Eve', a), 'open');
  assert.equal((await call('Dan Moss', 'DELETE', `docs/${a}/collections/${c}`)).status, 404); await ok('Rosa Lane', 'DELETE', `docs/${a}/collections/${c}`); assert.equal(await code('Eve', a), 'no-access', 'who is in charge of the document can take it out'); await signIn('Ann Field');
});
test('a newer version: the same people, the old one shut, its name only for who may open it', async () => {
  const old = await protect('First', [{ name: 'Ben', rights: ['print'] }, { group: 'Class', rights: ['copy'] }, { name: 'Eve', rights: [] }]), neu = await protect('Second'), c = await make([old], [{ name: 'Dan Moss', rights: [] }]);
  await ok('Rosa Lane', 'POST', `docs/${old}/revoke`, { name: 'Eve' }); await ok('Rosa Lane', 'POST', `docs/${neu}/replaces`, { old });
  assert.deepEqual((await ask('Ben', neu)).l.rights, ['print']); assert.deepEqual((await ask('Cleo Park', neu)).l.rights, ['copy']); assert.equal(await code('Dan Moss', neu), 'open'); assert.equal(await code('Eve', neu), 'revoked'); assert.ok(c);
  for (const what of ['open', 'check']) { const r = await ask('Ben', old, what); assert.equal(r.code, 'revoked'); assert.equal(r.why, 'replaced'); assert.match(r.message, /Second/); } assert.equal(await code('Rosa Lane', old), 'replaced');
  await ok('Rosa Lane', 'POST', `docs/${neu}/revoke`, { name: 'Ben' }); const r = await ask('Ben', old); assert.equal(r.code, 'revoked'); assert.equal(r.why, undefined); assert.ok(!/Second/.test(r.message));
  const third = await protect('Third'); await ok('Rosa Lane', 'POST', `docs/${third}/replaces`, { old: neu }); assert.match((await ask('Cleo Park', old)).message, /Third/); assert.deepEqual((await ok('Rosa Lane', 'GET', `docs/${neu}/versions`)).versions.map(v => v.title), ['First', 'Second', 'Third']);
  for (const [id, o] of [[old, third], [third, old], [third, third], [neu, await protect('X')]]) assert.ok([400, 409].includes((await call('Rosa Lane', 'POST', `docs/${id}/replaces`, { old: o })).status));
  await ok('Root', 'POST', `docs/${third}/owner`, { name: 'Dan Moss' }); assert.equal((await ok('Rosa Lane', 'GET', `docs/${old}/versions`)).versions[2].title, undefined);
  await ok('Rosa Lane', 'DELETE', `docs/${old}/replaced`); assert.equal(await code('Cleo Park', old), 'open'); assert.equal((await call('Rosa Lane', 'DELETE', `docs/${old}/replaced`)).status, 409);
});
test('a newer version needs both documents, and brings the limits and the lockdown along', async () => {
  const old = await protect('Old', [{ name: 'Ben', rights: [] }, { name: 'Eve', rights: [] }]), his = await protect('His', [], 'Dan Moss'), neu = await protect('New'); assert.equal((await call('Rosa Lane', 'POST', `docs/${neu}/replaces`, { old: his })).status, 404); assert.equal((await call('Dan Moss', 'POST', `docs/${his}/replaces`, { old })).status, 404); assert.equal((await call('Ben', 'POST', `docs/${neu}/replaces`, { old })).status, 403);
  await ok('Rosa Lane', 'PATCH', `docs/${old}`, { revoked: true }); assert.equal((await call('Rosa Lane', 'POST', `docs/${neu}/replaces`, { old })).code, 'closed'); await ok('Rosa Lane', 'PATCH', `docs/${old}`, { revoked: false });
  await ok('Rosa Lane', 'POST', `docs/${old}/limits`, { name: 'Ben', times: 1 }); await ok('Rosa Lane', 'POST', `docs/${old}/limits`, { name: 'Eve', times: 0, paused: true }); await ok('Rosa Lane', 'POST', `docs/${neu}/limits`, { times: 5 }); assert.equal(await code('Ben', old), 'open');
  await ok('Rosa Lane', 'POST', `docs/${neu}/replaces`, { old }); assert.equal(await code('Ben', neu), 'used-up'); assert.equal(await code('Eve', neu), 'paused'); assert.equal((await ok('Rosa Lane', 'GET', `docs/${neu}/limits?name=Eve`)).times, 5, 'no limit there is not no limit here');
  await ok('Root', 'POST', 'control/lockdown', { on: true, all: true, reason: 'x' }); assert.equal(await code('Ben', old), 'lockdown'); await ok('Root', 'POST', 'control/lockdown', { on: false });
});
test('a collection whose owner is not in charge of the new version is named, not widened', async () => {
  const old = await protect('Old'), neu = await protect('New', [], 'Dan Moss'); await make([old], [{ name: 'Ben', rights: [] }]); assert.equal((await ok('Root', 'POST', `docs/${neu}/replaces`, { old })).left, 1); assert.equal(await code('Ben', neu), 'no-access'); const r = await ask('Ben', old); assert.equal(r.why, undefined); assert.ok(!/New/.test(r.message));
});
test('lists come in parts, and the history is there for its owner', async () => {
  const ids = []; for (let i = 0; i < 53; i++) ids.push(await protect(`Leaf ${i}`)); const c = await make(ids, [{ name: 'Ben', rights: [] }, { group: 'Class', rights: [] }]), first = await ok('Rosa Lane', 'GET', `collections/${c}/docs`), rest = await ok('Rosa Lane', 'GET', `collections/${c}/docs?after=${first.docs.at(-1).id}`);
  assert.equal(first.docs.length, 50); assert.equal(first.more, true); assert.equal(rest.docs.length, 3); assert.equal(rest.more, false); assert.equal(new Set([...first.docs, ...rest.docs].map(d => d.id)).size, 53);
  const found = await ok('Rosa Lane', 'GET', `collections/${c}/choose?find=LEAF 52`); assert.deepEqual(found.docs.map(d => [d.title, d.inside]), [['Leaf 52', true]]); const p = await ok('Rosa Lane', 'GET', `collections/${c}/people`); assert.deepEqual(p.people.map(x => x.name), ['Class', 'Ben']);
  assert.deepEqual((await ok('Rosa Lane', 'GET', `collections/${c}/people?after=${p.people[0].id}`)).people.map(x => x.name), ['Ben']); assert.equal((await ok('Rosa Lane', 'GET', `collections/${c}/log?changes=0`)).log.length, 3); assert.ok((await ok('Rosa Lane', 'GET', `docs/${ids[0]}/log`)).log.some(l => l.what === 'put in a collection'));
});
