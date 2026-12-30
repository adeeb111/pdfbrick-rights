/* Someone leaving, two people compared, what a new person starts with, and the one search box: on a real server. */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { openStore } from '../src/store.mjs';
import { rightsServer } from '../src/server.mjs';
import { browser, load, shared, wrongIn } from './dom.mjs';

const HOUR = 3_600_000, DAY = 24 * HOUR, PASS = 'test-only-password', tokens = {}, ids = {}, device = { id: 'device-of-the-test-1', label: 'Desk 1' };
let clock = Date.UTC(2030, 0, 1), dir, store, server, base;
async function call(who, method, path, body) {
  const r = await fetch(`${base}/api/${path}`, { method, headers: { ...(tokens[who] && { Authorization: `Bearer ${tokens[who]}` }), ...(body && { 'Content-Type': 'application/json' }) }, body: body && JSON.stringify(body) });
  return { status: r.status, ...(await r.json()) };
}
const ok = async (...a) => { const r = await call(...a); assert.equal(r.status, 200, `${a[1]} ${a[2]}: ${r.message}`); return r; };
const whole = () => { const db = new DatabaseSync(join(dir, 'rights.db'), { readOnly: true }); try { return JSON.stringify(db.prepare('SELECT name, sql FROM sqlite_master ORDER BY name').all().map(t => (/^CREATE TABLE/.test(t.sql) ? [t.name, db.prepare(`SELECT * FROM ${t.name}`).all()] : 0))); } finally { db.close(); } };
const doc = async (title, people = [], who = 'Ann Field') => (await ok(who, 'POST', 'docs', { title, key: randomBytes(32).toString('base64'), people })).id;
const grp = async (name, ...people) => { const { id } = await ok('Root', 'POST', 'groups', { name }); for (const p of people) await ok('Root', 'POST', `groups/${id}/members`, { name: p, on: true }); return id; };
const opens = async (who, id) => (await call(who, 'POST', `docs/${id}/open`, { device })).status === 200;
const person = async (name, role) => { ids[name] = (await store.addUser('test', { name, password: PASS, role })).id; tokens[name] = (await store.login(name, PASS)).token; };

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'rights-l-')); store = openStore(dir, () => clock); server = rightsServer(store, { now: () => clock }); await new Promise(r => server.listen(0, '127.0.0.1', r)); base = `http://127.0.0.1:${server.address().port}`;
  await Promise.all([['Root', 'admin'], ['Mia Stone', 'admin'], ['Ann Field', 'author'], ['Dan Moss', 'author'], ['Rosa Lane', 'reader'], ['Ben', 'reader'], ['Cleo Park', 'reader']].map(p => person(...p)));
});
after(() => { server.closeAllConnections(); server.close(); store.close(); rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); });

test('someone leaves: looked at first without a trace, then all of it at once, and an honest report', async () => {
  const choir = await grp('Choir', 'Ann Field', 'Rosa Lane'), mine = await doc('Alone'), shown = await doc('Songs', [{ group: 'Choir' }]), other = await doc('Dates', [{ name: 'Ann Field', rights: ['print'], offline: 2 }], 'Dan Moss');
  const col = (await ok('Ann Field', 'POST', 'collections', { name: 'Papers' })).id; await ok('Ann Field', 'POST', `collections/${col}/docs`, { add: [mine] }); await ok('Ann Field', 'POST', `collections/${col}/people`, { name: 'Ben' }); await ok('Dan Moss', 'POST', 'collections', { name: 'papers' });
  assert.ok(await opens('Ann Field', other)); assert.ok(await opens('Ben', mine)); assert.ok(!await opens('Dan Moss', mine));
  const a = await ok('Root', 'GET', `leaving/${ids['Ann Field']}`); assert.deepEqual([a.left, a.documents, a.collections, a.groups, a.opens, a.allCopies, a.done], [true, 2, 1, 1, 3, 1, null]);
  const was = whole(), what = { user: ids['Ann Field'], to: 'dan moss' }, r = await ok('Root', 'POST', 'leaving/look', what); assert.equal(whole(), was);
  assert.deepEqual([r.documents, r.collections, r.opened, r.groups, r.to, r.asleep, r.renamed, r.devices, r.until], [2, 1, 3, 1, 'Dan Moss', 0, ['Papers (Ann Field)'], 1, clock + 2 * HOUR]);
  await ok('Root', 'POST', 'leaving', what);
  /* the account is out, the one who took over is in charge and can read it, and those it was shared with notice nothing */
  assert.equal((await call('Ann Field', 'GET', 'me')).status, 401); await assert.rejects(store.login('Ann Field', PASS)); for (const id of [mine, shown]) assert.ok(await opens('Dan Moss', id)); assert.ok(await opens('Ben', mine)); assert.ok(await opens('Rosa Lane', shown));
  assert.ok((await ok('Dan Moss', 'GET', 'docs')).docs.some(d => d.id === mine)); assert.ok(!(await ok('Root', 'GET', 'groups')).groups.find(g => g.id === choir).members.includes('Ann Field'));
  const b = await ok('Root', 'GET', `leaving/${ids['Ann Field']}`); assert.deepEqual([b.left, b.active, b.documents, b.opens, b.allCopies, b.copies[0].title, b.copies[0].until], [false, false, 0, 0, 1, 'Dates', clock + 2 * HOUR]); assert.deepEqual([b.done.heir, b.done.documents, b.done.collections, b.done.opened, b.done.groups, b.done.by], ['Dan Moss', 2, 1, 3, 1, 'Root']);
  clock += 3 * HOUR; assert.equal((await ok('Root', 'GET', `leaving/${ids['Ann Field']}`)).allCopies, 0); clock -= 3 * HOUR;
  assert.ok((await ok('Root', 'POST', 'reports/history', { kind: 'changes' })).log.some(l => l.what === 'left' && l.about === 'Ann Field, handed over to Dan Moss'));
});
test('leaving is refused where it would lose something, and then nothing at all is changed', async () => {
  await person('Eve', 'author'); await doc('Eves', [], 'Eve'); const was = whole(), go = async (who, b) => { const r = await call(who, 'POST', 'leaving', b); assert.equal(whole(), was); return [r.status, r.code]; };
  assert.deepEqual(await go('Root', { user: ids.Eve }), [404, 'no-person']); assert.deepEqual(await go('Root', { user: ids.Eve, to: 'Eve' }), [400, 'bad-request']); assert.deepEqual(await go('Root', { user: ids.Eve, to: 'Ben' }), [404, 'no-person']); assert.deepEqual(await go('Root', { user: ids.Eve, to: 'Ann Field' }), [404, 'no-person']);
  assert.equal((await go('Root', { user: ids.Root, to: 'Dan Moss' }))[0], 400); assert.equal((await go('Dan Moss', { user: ids.Eve, to: 'Dan Moss' }))[0], 403); assert.equal((await go('Root', { user: 'x' }))[0], 404);
  /* (something at the very end fails: the documents that were handed over before it are not) */
  const off = store.turnOff; store.turnOff = () => { throw new Error('broken on purpose'); }; const quiet = console.error; console.error = () => {}; try { assert.equal((await go('Root', { user: ids.Eve, to: 'Dan Moss' }))[0], 500); } finally { store.turnOff = off; console.error = quiet; }
});
test('who takes over gets everything, also where they had only a part of it or until a day', async () => {
  const eve = await ok('Root', 'POST', 'users', { name: 'Eve Hart', password: PASS, role: 'author' }); tokens['Eve Hart'] = (await store.login('Eve Hart', PASS)).token;
  const part = await doc('Part', [{ name: 'Dan Moss', rights: ['print'], offline: 5 }], 'Eve Hart'), short = await doc('Short', [{ name: 'Dan Moss', rights: ['copy'], until: clock + 9 * DAY }], 'Eve Hart');
  await ok('Root', 'POST', 'leaving', { user: eve.id ?? (await ok('Root', 'GET', 'users')).users.find(u => u.name === 'Eve Hart').id, to: 'Dan Moss' });
  const docs = (await ok('Dan Moss', 'GET', 'docs')).docs, his = id => docs.find(d => d.id === id).people.find(p => p.name === 'Dan Moss');
  for (const [id, offline] of [[part, 5], [short, 0]]) assert.deepEqual([his(id).rights.length, his(id).until, his(id).offline], [7, null, offline]);
});

test('an admin leaves: what lay in their collection and belongs to others is said; assistants stop; a reader needs no heir', async () => {
  const songs = await doc('Shelf', [], 'Dan Moss'), col = (await ok('Mia Stone', 'POST', 'collections', { name: 'All' })).id; await ok('Mia Stone', 'POST', `collections/${col}/docs`, { add: [songs] }); await ok('Mia Stone', 'POST', `collections/${col}/people`, { name: 'Ben' }); await ok('Mia Stone', 'POST', 'assistants', { name: 'Helper', may: 'look', days: 7 }); assert.ok(await opens('Ben', songs));
  const to = n => ok('Root', 'POST', 'leaving/look', { user: ids['Mia Stone'], to: n }); assert.equal((await to('Eve')).asleep, 1); const r = await to('Root'); assert.deepEqual([r.asleep, r.assistants, r.collections], [0, 1, 1]);
  await ok('Root', 'POST', 'leaving', { user: ids['Mia Stone'], to: 'Root' }); assert.ok(await opens('Ben', songs)); assert.ok(!(await ok('Root', 'GET', 'assistants')).assistants.some(a => a.on));
  await ok('Root', 'POST', 'leaving', { user: ids['Cleo Park'] }); const c = await ok('Root', 'GET', `leaving/${ids['Cleo Park']}`); assert.deepEqual([c.left, c.done.heir], [false, null]);
});
test('two people: only what differs, and why; what is given is never more than the first one has', async () => {
  await Promise.all(['Tom', 'Una', 'Vic'].map(n => person(n, 'reader')));
  const club = await grp('Club', 'Tom'), a = await doc('Club rules', [{ group: 'Club', rights: ['print'] }], 'Dan Moss'), b = await doc('Plan', [{ name: 'Tom', rights: ['copy'], until: clock + 9 * DAY }, { name: 'Una' }], 'Dan Moss'), same = await doc('Same', [{ name: 'Tom' }, { name: 'Una' }], 'Dan Moss'), gone = await doc('Gone', [{ name: 'Tom' }, { name: 'Una' }], 'Dan Moss'); await ok('Dan Moss', 'POST', `docs/${gone}/revoke`, { name: 'Una' });
  const col = (await ok('Dan Moss', 'POST', 'collections', { name: 'Trips' })).id, c = await doc('Trip', [], 'Dan Moss'); await ok('Dan Moss', 'POST', `collections/${col}/docs`, { add: [c] }); await ok('Dan Moss', 'POST', `collections/${col}/people`, { name: 'Una', rights: ['fill'] });
  const see = () => ok('Root', 'POST', 'compare', { a: ids.Tom, b: ids.Una }), r = await see(), d = id => r.docs.find(x => x.id === id);
  assert.deepEqual([r.groups.a.map(g => g.name), r.groups.b, r.alike, r.cut, r.docs.length], [['Club'], [], 1, false, 4]); assert.ok(!d(same));
  assert.deepEqual([d(a).a.why, d(a).b], [[{ kind: 'group', name: 'Club' }], null]); assert.deepEqual([d(b).a.rights, d(b).b.rights, d(b).a.why], [['copy'], [], [{ kind: 'name' }]]); assert.deepEqual(d(gone).b, { not: 'revoked' }); assert.deepEqual([d(c).a, d(c).b.why, d(c).b.rights], [null, [{ kind: 'collection', name: 'Trips' }], ['fill']]);
  const what = { from: ids.Tom, to: ids.Una, groups: [club], docs: [a, b, gone] }, was = whole(), l = await ok('Root', 'POST', 'compare/look', what); assert.equal(whole(), was); assert.deepEqual([l.groups, l.opens, l.titles, l.changed, l.others, l.lost], [1, 2, ['Club rules', 'Gone'], 1, ['Plan'], 0]);
  await ok('Root', 'POST', 'compare/give', what); const n = await see(); assert.deepEqual([n.docs.map(x => x.id), n.groups.a], [[c], []]);
  /* (through the group only: whoever leaves the group later has it no more) */
  await ok('Root', 'POST', `groups/${club}/members`, { name: 'Una', on: false }); assert.ok(!await opens('Una', a)); assert.ok(await opens('Una', gone));
});
test('what is not right is refused, and what someone may do on the server is never given', async () => {
  const x = await doc('Only Tom', [{ name: 'Tom' }], 'Dan Moss'), give = b => call('Root', 'POST', 'compare/give', { from: ids.Tom, to: ids.Vic, ...b });
  assert.equal((await give({})).status, 400); assert.equal((await give({ docs: Array(201).fill(x) })).status, 400); assert.equal((await give({ docs: [x], to: ids.Tom })).status, 400); assert.equal((await give({ docs: [x], to: ids['Ann Field'] })).status, 409); for (const who of ['Dan Moss', 'Ben']) assert.equal((await call(who, 'POST', 'compare', { a: ids.Tom, b: ids.Vic })).status, 403);
  /* (taken from the first one meanwhile: nothing of it is given) */
  const club = (await ok('Root', 'GET', 'groups')).groups.find(g => g.name === 'Club').id; await ok('Dan Moss', 'POST', `docs/${x}/revoke`, { name: 'Tom' }); const was = whole(); assert.equal((await give({ groups: [club], docs: [x] })).code, 'changed-meanwhile'); assert.equal(whole(), was);
  await ok('Root', 'POST', 'compare/give', { from: ids['Dan Moss'], to: ids.Vic, docs: [x] }); const v = (await ok('Root', 'GET', 'users')).users.find(u => u.name === 'Vic'); assert.equal(v.role, 'reader'); assert.ok(await opens('Vic', x)); assert.equal((await call('Vic', 'GET', `docs?id=${x}`)).status, 403);
});
test('a new person starts with a profile, or like a colleague, and never with managing', async () => {
  const a = await grp('Class 5B', 'Tom'), b = await grp('Staff', 'Tom', 'Root'), save = p => call('Root', 'POST', 'profiles', p), { id } = await save({ name: 'Teacher', role: 'author', groups: [a, b] });
  assert.equal((await save({ name: 'Boss', role: 'admin' })).status, 400); assert.equal((await save({ name: ' TEACHER ' })).code, 'name-taken'); assert.equal((await save({ name: 'X', groups: ['no'] })).status, 404); assert.equal((await call('Dan Moss', 'GET', 'profiles')).status, 403);
  await person('Wim', 'reader'); await person('Xia', 'reader'); assert.deepEqual((await ok('Root', 'POST', 'profiles/use', { name: 'Wim', profile: id })).groups, ['Class 5B', 'Staff']);
  assert.deepEqual((await ok('Root', 'POST', 'profiles/use', { name: 'Xia', like: 'Root' })).groups, ['Staff']); assert.equal((await ok('Root', 'GET', 'users')).users.find(u => u.name === 'Xia').role, 'reader');
  assert.equal((await save({ id, name: 'Teachers', role: 'author', groups: [b] })).id, id); await ok('Root', 'DELETE', `groups/${a}`); assert.deepEqual((await ok('Root', 'GET', 'profiles')).profiles, [{ id, name: 'Teachers', role: 'author', groups: [{ id: b, name: 'Staff' }] }]);
  await ok('Root', 'DELETE', `profiles/${id}`); assert.ok((await ok('Root', 'GET', 'groups')).groups.find(g => g.id === b).members.includes('Wim'));
});
test('one search: every word, in everything one may see, and nothing of others', async () => {
  const find = (who, text) => ok(who, 'POST', 'search', { text }), names = r => [r.people, r.groups, r.docs, r.collections].map(x => x.list.map(i => i.name ?? i.title));
  await grp('Trip friends'); assert.deepEqual(names(await find('Root', 'TRIP')), [[], ['Trip friends'], ['Trip'], ['Trips']]); assert.deepEqual(names(await find('Root', 'lan ros')), [['Rosa Lane'], [], [], []]); assert.deepEqual(names(await find('Root', ' ')), [[], [], [], []]); assert.deepEqual(names(await find('Root', '%')), [[], [], [], []]);
  assert.deepEqual(names(await find('Dan Moss', 'trip')), [[], [], ['Trip'], ['Trips']]); assert.deepEqual(names(await find('Eve', 'trip')), [[], [], [], []]); assert.equal((await call('Ben', 'POST', 'search', { text: 'trip' })).status, 403); assert.equal((await call('Root', 'POST', 'search', { text: 'x'.repeat(201) })).status, 400);
  for (let i = 0; i < 10; i++) await doc(`Letter ${i}`, [], 'Dan Moss'); const r = await find('Root', 'letter'); assert.deepEqual([r.docs.list.length, r.docs.more], [8, true]);
});
test('the screens: a person leaves, two are compared, a new one starts, and the search answers', async () => {
  for (const f of ['leaving', 'compare', 'profiles', 'search']) assert.deepEqual(wrongIn(`parts/${f}.js`), [], f);
  const s = browser(), moved = [], ctx = { ...await shared({ api: async (m, p, b) => { const r = await call('Root', m, p, b); if (r.status !== 200) throw new Error(r.message); return r; }, me: { name: 'Root', role: 'admin' }, screen: s, moved }), move: (...p) => moved.push(p), clock: () => '12:00' }, part = async f => (await load(`parts/${f}.js`)).default(ctx);
  await person('Yan', 'author'); await doc('Yans', [], 'Yan'); await grp('Yard', 'Yan'); const leaving = (await part('leaving')).pages.leaving;
  s.show(await leaving()); assert.ok(s.has('Yan')); s.show(await leaving(ids.Yan)); assert.match(s.text(), /1 document .*Yans/); await s.press('See what will happen'); assert.match(s.message.textContent, /Choose who takes over/); await s.press('DM Dan Moss'); await s.press('See what will happen'); assert.match(s.message.textContent, /can open nothing here now/);
  s.show(await leaving(ids.Yan)); assert.match(s.text(), /Yan has left/); assert.match(s.text(), /Dan Moss took over/); s.show(await leaving(ids.Root)); assert.match(s.text(), /This is you/);
  const compare = (await part('compare')).pages.compare; s.show(await compare(ids.Tom, ids.Vic)); assert.match(s.text(), /Only Tom/); await s.press('Give to Vic'); assert.match(s.message.textContent, /Tick what you want/); await s.press('Tick all'); await s.press('Give to Vic'); assert.match(s.message.textContent, /Vic has it now/); s.show(await compare(ids.Tom, ids.Vic)); assert.ok(!s.has('Give to Vic'));
  const profiles = await part('profiles'), f = await profiles.addFields(); s.show([f.box]); await s.tick('Same as someone'); await s.press('T Tom'); assert.match(s.text(), /Will be in \d groups?/); await person('Zed', 'reader'); await f.after('Zed'); assert.ok((await ok('Root', 'GET', 'groups')).groups.find(g => g.name === 'Staff').members.includes('Zed'));
  s.show(await profiles.pages.profile('new')); await s.type('name', 'Helper'); await s.press('Staff').catch(() => {}); await s.press('Save'); assert.equal((await ok('Root', 'GET', 'profiles')).profiles[0].name, 'Helper'); s.show(await profiles.pages.profiles()); assert.ok(s.has('Helper'));
  const search = (await part('search')).pages.search; s.show(await search()); assert.match(s.text(), /What are you looking for/); await s.type('Search', 'tom'); await s.main.querySelector('form').fire('submit'); assert.ok(s.has('Tom'));
});
