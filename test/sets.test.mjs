/* Ready-made settings, and access for many documents and people in one go: on the server, and on its screens. */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { openStore } from '../src/store.mjs';
import { rightsServer } from '../src/server.mjs';
import { browser, load, shared, wrongIn } from './dom.mjs';

let clock = Date.now(), dir, store, server, base;
const PASS = 'test-only-password', HOUR = 3_600_000, tokens = {}, ids = {}, key = randomBytes(32).toString('base64');
async function call(who, method, path, body) {
  const r = await fetch(`${base}/api/${path}`, { method, headers: { Authorization: `Bearer ${tokens[who]}`, ...(body && { 'Content-Type': 'application/json' }) }, body: body && JSON.stringify(body) });
  return { status: r.status, ...(await r.json()) };
}
before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'rights-s-')); store = openStore(dir, () => clock);
  for (const [name, role] of [['Root', 'admin'], ['Ann', 'author'], ['Dan', 'author'], ['Ben', 'reader'], ['Cleo', 'reader'], ['Eve', 'reader'], ['Rosa', 'reader']]) { ids[name] = (await store.addUser('test', { name, password: PASS, role })).id; tokens[name] = (await store.login(name, PASS)).token; }
  server = rightsServer(store, { now: () => clock }); await new Promise(r => server.listen(0, '127.0.0.1', r)); base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server.closeAllConnections(); server.close(); store.close(); rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); });

const protect = async (who, title, people = []) => (await call(who, 'POST', 'docs', { title, key, people })).id;
const opens = async (who, id) => { const r = await call(who, 'POST', `docs/${id}/check`, { device: { id: `device-of-${who}-0001`, label: 'Desk' } }); return r.licence ? ['read', ...JSON.parse(r.licence).rights].join(' ') : r.code; };
let made = 0;
const group = async (...names) => { const g = await call('Root', 'POST', 'groups', { name: `Class ${++made}` }); for (const name of names) await call('Root', 'POST', `groups/${g.id}/members`, { name, on: true }); return g.name; };

test('three settings are there from the start; an author makes their own, and nobody else sees or changes them', async () => {
  const names = async who => (await call(who, 'GET', 'sets')).sets.map(s => s.name), three = await names('Ann'); assert.equal(three.length, 3);
  const { id } = await call('Ann', 'POST', 'sets', { name: 'My class', rights: ['print', 'fill'], days: 14, offline: 24 });
  const mine = (await call('Ann', 'GET', 'sets')).sets.find(s => s.id === id); assert.deepEqual([mine.rights, mine.days, mine.day, mine.offline, mine.mine, mine.change], [['print', 'fill'], 14, null, 24, true, true]);
  assert.deepEqual(await names('Dan'), three); for (const m of ['PATCH', 'DELETE']) assert.equal((await call('Dan', m, `sets/${id}`, m === 'PATCH' ? { name: 'Mine' } : undefined)).status, 404);
  assert.equal((await call('Root', 'DELETE', `sets/${id}`)).status, 404);
  assert.equal((await call('Ann', 'POST', 'sets', { name: 'MY CLASS' })).code, 'name-taken'); assert.equal((await call('Ann', 'POST', 'sets', { name: 'only read' })).code, 'name-taken'); assert.equal((await call('Dan', 'POST', 'sets', { name: 'My class' })).status, 200);
  assert.equal((await call('Ann', 'PATCH', `sets/${id}`, { name: 'My class', day: '2030-06-30' })).status, 200);
  const now = (await call('Ann', 'GET', 'sets')).sets.find(s => s.id === id); assert.deepEqual([now.day, now.days, now.rights], ['2030-06-30', null, []]);
  assert.equal((await call('Ann', 'DELETE', `sets/${id}`)).status, 200); assert.deepEqual(await names('Ann'), three);
  assert.equal((await call('Ben', 'GET', 'sets')).code, 'author-only'); assert.equal((await call('Ben', 'POST', 'sets/give', {})).code, 'author-only');
});
test('only an admin shares a setting with everyone, and only admins change that one', async () => {
  assert.equal((await call('Ann', 'POST', 'sets', { name: 'For all', shared: true })).code, 'admin-only');
  const { id } = await call('Root', 'POST', 'sets', { name: 'For all', rights: ['print'], shared: true }), s = (await call('Ann', 'GET', 'sets')).sets.find(x => x.id === id); assert.deepEqual([s.name, s.change, s.mine], ['For all', false, false]);
  assert.equal((await call('Ann', 'PATCH', `sets/${id}`, { name: 'Mine now' })).code, 'admin-only'); assert.equal((await call('Ann', 'DELETE', `sets/${id}`)).code, 'admin-only');
  await call('Root', 'DELETE', `sets/${id}`);
});
test('a setting that is not right is refused', async () => {
  for (const b of [{ name: '' }, { name: 'x'.repeat(81) }, { name: 'a', rights: ['fly'] }, { name: 'a', rights: 'print' }, { name: 'a', days: 0 }, { name: 'a', days: 1.5 }, { name: 'a', days: 4000 }, { name: 'a', day: '2030-02-31' }, { name: 'a', day: 'soon' }, { name: 'a', days: 3, day: '2030-06-30' }, { name: 'a', days: 3, ask: true }, { name: 'a', offline: 721 }, { name: 'a', shared: 'yes' }, { name: 'a', ask: 1 }]) assert.equal((await call('Ann', 'POST', 'sets', b)).status, 400, JSON.stringify(b).slice(0, 80));
});
test('many documents are given to groups and people at once, told in numbers first', async () => {
  const g = await group('Ben', 'Cleo', 'Eve'), docs = [await protect('Ann', 'A', [{ name: 'Rosa', rights: ['copy'] }]), await protect('Ann', 'B', [{ name: 'Eve', rights: [] }]), await protect('Ann', 'C')], people = [{ group: g }, { name: 'Rosa' }, { name: 'rosa' }, { name: 'Ann' }];
  await call('Ann', 'POST', `docs/${docs[1]}/people`, { name: 'Ben', rights: [] }); await call('Ann', 'POST', `docs/${docs[1]}/revoke`, { name: 'Ben' }); await call('Ann', 'PATCH', `docs/${docs[2]}`, { revoked: true });
  const plan = await call('Ann', 'POST', 'sets/plan', { docs: [...docs, docs[0]], people });
  assert.deepEqual([plan.docs, plan.groups, plan.people, plan.reach, plan.has, plan.back, plan.out, plan.named, plan.kept, plan.closed], [3, 1, 2, 5, 1, 0, 1, 1, 3, 1]);
  assert.equal(await opens('Cleo', docs[0]), 'no-access');
  assert.equal((await call('Ann', 'POST', 'sets/give', { docs, people, rights: ['print'], until: clock + HOUR, offline: 24 })).given, 6);
  assert.equal(await opens('Cleo', docs[0]), 'read print'); assert.equal(await opens('Rosa', docs[0]), 'read print'); assert.equal(await opens('Eve', docs[1]), 'read'); assert.equal(await opens('Ben', docs[1]), 'revoked'); assert.equal(await opens('Cleo', docs[2]), 'revoked');
  assert.match(await opens('Ann', docs[0]), /edit/, 'who it belongs to keeps everything');
  const { log } = await call('Ann', 'GET', `docs/${docs[0]}/log?changes=1`); assert.equal(log[0].what, 'access given'); assert.match(log[0].about, new RegExp(`^group ${g}, Rosa: read, print, until ${new Date(clock + HOUR).toISOString()}`));
  assert.equal((await call('Ann', 'POST', 'sets/plan', { docs: [docs[1]], people: [{ name: 'Ben' }] })).back, 1);
  clock += 2 * HOUR; assert.equal(await opens('Cleo', docs[0]), 'expired');
});
test('one thing that is not right and nothing at all happens; only documents one manages', async () => {
  const mine = await protect('Ann', 'Mine'), other = await protect('Dan', 'Not hers'), give = (who, b) => call(who, 'POST', 'sets/give', { docs: [mine], people: [{ name: 'Cleo' }], ...b });
  assert.equal((await give('Ann', { docs: [mine, other] })).status, 404); assert.equal((await give('Ann', { docs: [mine, 'nothing'] })).status, 404);
  assert.equal((await give('Ann', { people: [{ name: 'Cleo' }, { name: 'Nobody' }] })).code, 'no-person'); assert.equal((await give('Ann', { people: [{ name: 'Cleo' }, { group: 'None' }] })).code, 'no-group');
  for (const b of [{ docs: [] }, { people: [] }, { docs: 'all' }, { rights: ['fly'] }, { rights: 'print' }, { until: clock - 1 }, { until: 'soon' }, { offline: -1 }, { docs: Array(201).fill(mine) }, { people: Array(201).fill({ name: 'Cleo' }) }, { people: [null] }]) assert.equal((await give('Ann', b)).status, 400, JSON.stringify(b).slice(0, 60));
  assert.equal(await opens('Cleo', mine), 'no-access');
  assert.equal((await call('Ann', 'POST', 'sets/plan', { docs: [other], people: [{ name: 'Cleo' }] })).status, 404); assert.equal((await call('Ann', 'POST', 'sets/take', { docs: [other], people: [{ name: 'Cleo' }] })).status, 404);
  assert.equal((await give('Root', { docs: [mine, other] })).given, 2); assert.equal(await opens('Cleo', other), 'read');
});
test('taken away from many: a person chosen by name is out, also when a group let them in', async () => {
  const g = await group('Ben', 'Cleo', 'Eve'), h = await group('Eve'), docs = [await protect('Ann', 'D', [{ group: g, rights: [] }, { group: h, rights: [] }, { name: 'Rosa', rights: [] }, { name: 'Ben', rights: ['print'] }]), await protect('Ann', 'E', [{ group: g, rights: [] }])];
  const one = { docs, people: [{ name: 'Cleo' }, { name: 'Ann' }, { name: 'Dan' }] }, plan = await call('Ann', 'POST', 'sets/plan', { ...one, take: true }); assert.deepEqual([plan.has, plan.kept], [1, 2]);
  assert.equal((await call('Ann', 'POST', 'sets/take', one)).taken, 2); for (const d of docs) assert.equal(await opens('Cleo', d), 'revoked'); assert.equal(await opens('Eve', docs[0]), 'read'); assert.match(await opens('Ann', docs[0]), /edit/);
  assert.equal((await call('Ann', 'POST', 'sets/take', one)).taken, 0); assert.equal(await opens('Dan', docs[0]), 'no-access', 'someone who had nothing is not noted');
  const many = { docs, people: [{ group: g }, { name: 'Eve' }] }, p2 = await call('Ann', 'POST', 'sets/plan', { docs, people: [{ group: g }], take: true }); assert.deepEqual([p2.has, p2.named, p2.other], [1, 1, 1]);
  await call('Ann', 'POST', 'sets/take', many); assert.equal(await opens('Eve', docs[0]), 'revoked'); assert.equal(await opens('Eve', docs[1]), 'revoked'); assert.equal(await opens('Ben', docs[0]), 'read print'); assert.equal(await opens('Ben', docs[1]), 'revoked'); assert.equal(await opens('Rosa', docs[0]), 'read');
});
test('the most at once is quick, and more is refused in plain words', async () => {
  const root = store.session(tokens.Root), docs = Array.from({ length: 101 }, (_, i) => store.addDoc(root, { title: `Many ${i}`, key }).id), names = []; for (let i = 0; i < 50; i++) names.push({ group: store.addGroup(root, `Many ${i}`).name });
  const over = await call('Root', 'POST', 'sets/give', { docs, people: names }); assert.equal(over.status, 400); assert.match(over.message, /101 documents for 50/);
  const from = Date.now(); assert.equal((await call('Root', 'POST', 'sets/give', { docs: docs.slice(0, 100), people: names })).given, 5000); assert.ok(Date.now() - from < 5000);
});

test('the screens: settings are made, and many are given one in a few presses', async () => {
  assert.deepEqual(wrongIn('parts/sets.js'), []);
  const s = browser(), moved = [], me = { name: 'Dan', role: 'author' }, { default: make } = await load('parts/sets.js');
  const api = async (method, path, body) => { const r = await call('Dan', method, path, body); if (r.status !== 200) throw Object.assign(new Error(r.message), { code: r.code }); return r; };
  const part = make(await shared({ api, me, screen: s, moved }));
  s.show(await part.pages.set('new')); await s.type('name', 'Homework'); await s.tick('Print'); await s.tick('Some days'); await s.type('set-days', '10'); await s.press('Save'); assert.deepEqual(moved.pop(), ['sets'], s.words(s.message));
  s.show(await part.pages.sets()); assert.match(s.text(), /Homework Read, Print\. For 10 days/); assert.match(s.text(), /Read until a date Read\. You choose the last day/); assert.match(s.text(), /stays as it was when a setting is changed later/);
  const g = await group('Ben', 'Cleo'), docs = [await protect('Dan', 'Sheet 1'), await protect('Dan', 'Sheet 2'), await protect('Dan', 'Letter')];
  s.show(await part.pages.many()); await s.press('See what will happen'); assert.match(s.words(s.message), /at least one document/);
  await s.type('Find a title', 'sheet'); await new Promise(r => setTimeout(r, 700)); await s.press('Tick all found'); assert.match(s.text(), /2 chosen/);
  await s.type('Find a name or group', g); await s.all().find(e => e.className === 'pick' && s.words(e).includes(g)).click(); await s.tick('Homework');
  await s.press('See what will happen'); assert.match(s.text(), /2 documents .*1 group .*2 people in all.*Read, Print/, s.words(s.message)); assert.equal(await opens('Ben', docs[0]), 'no-access');
  await s.press('Change it'); assert.match(s.text(), /2 chosen/); await s.press('See what will happen'); await s.press('Do it'); assert.deepEqual(moved.pop(), ['docs']);
  assert.equal(await opens('Ben', docs[0]), 'read print'); assert.equal(await opens('Cleo', docs[1]), 'read print'); assert.equal(await opens('Cleo', docs[2]), 'no-access');
  /* (a setting that asks for the day does not go on without one) */
  s.show(await part.pages.many(docs[2])); assert.match(s.text(), /1 chosen/); await s.press('Tick all found'); await s.all().find(e => e.className === 'pick').click(); await s.tick('Read until a date'); await s.press('See what will happen'); assert.match(s.words(s.message), /Choose the last day/);
  await s.type('ask-day', '2001-01-01'); await s.press('See what will happen'); assert.match(s.words(s.message), /over already/);
  s.show(await part.pages.many(docs[0])); await s.tick('Take access away'); assert.ok(!s.has('Homework')); await s.type('Find a name or group', 'Ben'); await s.all().find(e => e.className === 'pick').click();
  await s.press('See what will happen'); assert.match(s.text(), /1 of them can open these now/); await s.press('Take away'); assert.deepEqual(moved.pop(), ['docs']); assert.equal(await opens('Ben', docs[0]), 'revoked'); assert.equal(await opens('Ben', docs[1]), 'read print');
});
