/* Adding many people from a list: how a list is read, what is checked, that nobody is made twice, and that every password
   that counts was seen once. */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openStore } from '../src/store.mjs';
import { rightsServer } from '../src/server.mjs';
import { browser, load, shared, wrongIn } from './dom.mjs';

let clock = Date.now(), dir, store, server, base;
const PASS = 'test-only-password', HOUR = 3_600_000, tokens = {};
async function call(who, method, path, body) {
  const r = await fetch(`${base}/api/${path}`, { method, headers: { ...(tokens[who] && { Authorization: `Bearer ${tokens[who]}` }), ...(body && { 'Content-Type': 'application/json' }) }, body: body && JSON.stringify(body) });
  return { status: r.status, ...(await r.json()) };
}
const signsIn = async (name, password) => (await call(null, 'POST', 'login', { name, password })).status === 200, users = async () => (await call('Root', 'GET', 'users')).users, inGroup = async name => (await call('Root', 'GET', 'groups')).groups.find(g => g.name === name)?.members;
const check = async (...people) => (await call('Root', 'POST', 'roster/check', { people })).rows, RUN = n => `run-of-the-test-${n}`;
const add = (run, people, more = {}) => call('Root', 'POST', 'roster/add', { run: RUN(run), people, ...more });
const until = async ok => { for (let i = 0; i < 600; i++) { if (await ok()) return; await new Promise(r => setTimeout(r, 25)); } throw new Error('It never came.'); };
before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'rights-r-')); store = openStore(dir, () => clock);
  for (const [name, role] of [['Root', 'admin'], ['Ann', 'author'], ['Ben', 'reader']]) { await store.addUser('test', { name, password: PASS, role }); tokens[name] = (await store.login(name, PASS)).token; }
  server = rightsServer(store, { now: () => clock }); await new Promise(r => server.listen(0, '127.0.0.1', r)); base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server.closeAllConnections(); server.close(); store.close(); rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); });

test('lists are read however they were written', async () => {
  browser(); const { peopleIn, textOf, csvOf } = await load('parts/roster.js'), p = (line, name, group = '', role = '') => ({ line, name, group, role });
  assert.deepEqual(peopleIn('Rosa Lane\nBen\n\n  \nCleo Park'), [p(1, 'Rosa Lane'), p(2, 'Ben'), p(5, 'Cleo Park')]);
  assert.deepEqual(peopleIn('\uFEFFName;Group;Role\r\n"Lane, Rosa";Class 5B;reader\r\nBen;;author\r\n'), [p(2, 'Lane, Rosa', 'Class 5B', 'reader'), p(3, 'Ben', '', 'author')]);
  assert.deepEqual(peopleIn('Rosa\t5B\rBen\t5C'), [p(1, 'Rosa', '5B'), p(2, 'Ben', '5C')]);
  assert.deepEqual(peopleIn('Class,Nr,Last name,First name\n5B,1,Lane,Rosa'), [p(2, 'Rosa Lane', '5B')]);
  assert.deepEqual(peopleIn('"Ann ""Annie"" Field",5B\nDan "D" Moss,5B\nZoë Čapek,5B\n王小明,5B\nأمل,5B').map(x => x.name), ['Ann "Annie" Field', 'Dan "D" Moss', 'Zoë Čapek', '王小明', 'أمل']);
  assert.deepEqual(peopleIn('Rosa,5B,reader,,\nBen,a,b,c'), [p(1, 'Rosa', '5B', 'reader'), { line: 2, wrong: 'It has 4 parts. Only name, group and role are needed.' }]);
  assert.deepEqual(peopleIn('"Rosa\nLane",5B\nBen,5B').map(x => x.line), [1, 3]); assert.throws(() => peopleIn('"Rosa,5B\nBen,5B'), /never closed/); assert.deepEqual(peopleIn(' \n\n'), []);
  const bytes = (...b) => new Uint8Array(b); assert.equal(textOf(new TextEncoder().encode('Zoë')), 'Zoë'); assert.equal(textOf(bytes(0x5a, 0x6f, 0xeb)), 'Zoë', 'older letters'); assert.equal(textOf(bytes(0xff, 0xfe, 0x5a, 0, 0x6f, 0, 0xeb, 0)), 'Zoë');
  assert.throws(() => textOf(bytes(0x50, 0x4b, 3, 4)), /Excel file/); assert.throws(() => textOf(bytes(65, 0, 66, 0, 1)), /not a list/);
  const file = csvOf([{ name: '=1+1', password: 'abc', group: 'Lane, "5B"' }, { name: 'Rosa', password: 'def', group: '' }], 'https://rights.example'); assert.equal(file, '\uFEFFname,password,group,address\r\n\'=1+1,abc,"Lane, ""5B""",https://rights.example\r\nRosa,def,,https://rights.example\r\n');
});
test('the check changes nothing and says line by line what is wrong', async () => {
  const before = (await users()).length, r = await call('Root', 'POST', 'roster/check', { people: [{ line: 2, name: 'Rosa Lane', group: 'Class 5B' }, { line: 3, name: 'ben', group: 'class 5b' }, { line: 4, name: ' rosa lane ' }, { line: 5, name: '' }, { line: 6, name: 'Cleo', role: 'teacher' }, { line: 7, name: 'group x' }, { line: 8, name: 'x'.repeat(81) }, { line: 9, name: 'Dan', group: 'y'.repeat(81) }, { line: 10, name: 'Eve', role: 'Admin' }, { line: 11, name: 5 }] });
  assert.deepEqual(r.rows.map(x => x.state), ['new', 'there', 'wrong', 'wrong', 'wrong', 'wrong', 'wrong', 'wrong', 'new', 'wrong']); assert.deepEqual(r.groups, ['Class 5B']); assert.equal(r.rows[1].name, 'Ben'); assert.equal(r.rows[1].group, 'Class 5B'); assert.equal(r.rows[8].role, 'admin');
  assert.match(r.rows[2].why, /line 2/); assert.match(r.rows[4].why, /"teacher" is not a role/); assert.equal((await users()).length, before); assert.equal(await inGroup('Class 5B'), undefined);
  assert.equal((await call('Root', 'POST', 'roster/check', { people: Array.from({ length: 501 }, (_, i) => ({ name: `P ${i}` })) })).status, 400); assert.equal((await call('Root', 'POST', 'roster/check', { people: Array.from({ length: 500 }, (_, i) => ({ name: `王${'小'.repeat(70)}${i}`, group: '明'.repeat(80) })) })).rows.length, 500);
  assert.equal((await call('Root', 'POST', 'roster/check', { people: [] })).status, 400);
});
test('only an admin adds people from a list', async () => { for (const who of ['Ann', 'Ben']) for (const path of ['check', 'add', 'shown']) assert.equal((await call(who, 'POST', `roster/${path}`, { people: [{ name: 'X' }], run: RUN(0) })).code, 'admin-only'); });
test('a batch adds people and their group; sent again it makes nobody twice', async () => {
  const batch = [{ name: 'Rosa Lane', password: `${PASS}-1`, group: 'Class 5B' }, { name: 'Ben', group: 'Class 5B', join: true }, { name: 'Cleo Park', password: `${PASS}-2`, group: 'Class 5B' }];
  assert.deepEqual((await add(1, batch)).done.map(d => d.state), ['made', 'there', 'made']); assert.deepEqual(await inGroup('Class 5B'), ['Ben', 'Cleo Park', 'Rosa Lane']); const n = (await users()).length;
  assert.deepEqual((await add(1, batch)).done.map(d => d.state), ['made', 'there', 'made']); assert.equal((await users()).length, n); assert.ok(await signsIn('Rosa Lane', `${PASS}-1`)); assert.ok(await signsIn('Ben', PASS));
  const { log } = await call('Root', 'GET', 'log?changes=1'); assert.ok(log.some(l => l.what === 'put in a group' && l.about === 'Rosa Lane, Ben, Cleo Park: Class 5B')); assert.ok(!JSON.stringify(log).includes(`${PASS}-`));
  await call('Root', 'POST', 'roster/shown', { run: RUN(1) }); assert.deepEqual((await check({ name: 'Rosa Lane', group: 'Class 5B' })).map(r => [r.state, r.in]), [['there', true]]);
});
test('a page closed half-way: the same list goes on, and an unseen password is made anew', async () => {
  await add(2, [{ name: 'Dan Moss', password: `${PASS}-lost` }]); assert.equal((await check({ name: 'Dan Moss' }))[0].state, 'again');
  assert.equal((await add(3, [{ name: 'Dan Moss', password: `${PASS}-new` }])).done[0].state, 'made'); assert.ok(!await signsIn('Dan Moss', `${PASS}-lost`));
  /* (the first list knows it no longer as its own) */
  assert.ok(await signsIn('Dan Moss', `${PASS}-new`)); clock += 1000; assert.equal((await check({ name: 'Dan Moss' }))[0].state, 'there', 'who has signed in has the password'); assert.equal((await add(4, [{ name: 'Dan Moss', password: `${PASS}-4` }])).done[0].state, 'there'); assert.ok(await signsIn('Dan Moss', `${PASS}-new`));
  /* a password an admin gave by hand meanwhile stands; so does the work of another admin going on now */
  await add(5, [{ name: 'Eve', password: `${PASS}-5` }]); const eve = (await users()).find(u => u.name === 'Eve'); await call('Root', 'PATCH', `users/${eve.id}`, { password: `${PASS}-hand` }); assert.equal((await add(6, [{ name: 'Eve', password: `${PASS}-6` }])).done[0].state, 'there'); assert.ok(await signsIn('Eve', `${PASS}-hand`));
  await store.addUser('test', { name: 'Root two', password: PASS, role: 'admin' }); tokens.two = (await store.login('Root two', PASS)).token; await add(7, [{ name: 'Finn', password: `${PASS}-7` }]);
  const seen = async () => (await call('two', 'POST', 'roster/check', { people: [{ name: 'Finn' }] })).rows[0].state; assert.equal(await seen(), 'there'); clock += 2 * HOUR; assert.equal(await seen(), 'again');
});
test('doing more than read needs a clear yes, and one wrong person in a batch adds nobody', async () => {
  const n = (await users()).length; assert.equal((await add(8, [{ name: 'Gil', password: PASS }, { name: 'Hal', password: PASS, role: 'author' }])).status, 400);
  for (const b of [[], [{ name: 'Gil', password: 'short' }], [{ name: '', password: PASS }], [{ name: 'Gil', password: PASS, role: 'king' }], [{ name: 'Gil', password: PASS }, { name: 'gil', password: PASS }], [{ name: 'Gil' }], Array(6).fill({ name: 'Gil', password: PASS })]) assert.equal((await add(8, b)).status, 400, JSON.stringify(b)); assert.equal((await call('Root', 'POST', 'roster/add', { run: 'x', people: [{ name: 'Gil', password: PASS }] })).status, 400);
  assert.equal((await users()).length, n); assert.equal((await add(8, [{ name: 'Hal', password: PASS, role: 'author' }], { trusted: true })).status, 200); assert.equal((await users()).find(u => u.name === 'Hal').role, 'author');
  /* (someone who is here keeps their role, whatever the list says) */
  await add(9, [{ name: 'Ben', password: PASS, role: 'admin' }], { trusted: true }); assert.equal((await users()).find(u => u.name === 'Ben').role, 'reader');
});
test('two lists at once wait for each other, the server goes on answering, and who loses the right half-way adds nobody more', async () => {
  const five = (l, run) => add(run, Array.from({ length: 5 }, (_, i) => ({ name: `${l} ${i}`, password: PASS }))), first = five('Ida', 10), from = Date.now(); await until(() => store.users().some(u => u.name === 'Ida 0'));
  assert.equal((await five('Jon', 11)).code, 'busy'); assert.equal((await call(null, 'GET', 'about')).status, 200); assert.ok(Date.now() - from < 10_000); assert.equal((await first).status, 200);
  const two = (await users()).find(u => u.name === 'Root two').id, going = call('two', 'POST', 'roster/add', { run: RUN(12), people: Array.from({ length: 5 }, (_, i) => ({ name: `Kim ${i}`, password: PASS })) }); await until(() => store.users().some(u => u.name === 'Kim 0')); await call('Root', 'PATCH', `users/${two}`, { active: false });
  assert.equal((await going).status, 401); assert.ok((await users()).filter(u => u.name.startsWith('Kim')).length < 5); assert.equal((await five('Jon', 11)).status, 200, 'free again after a failure');
});
test('the screen: check, add, a batch that fails once, slips to print, and nothing in the clear on the disk', async () => {
  assert.deepEqual(wrongIn('parts/roster.js'), []);
  const s = browser(), me = { name: 'Root', role: 'admin' }, { default: make } = await load('parts/roster.js'); let fail = 1; const sent = [];
  /* (the server did the work, and the answer was lost on the way) */
  const api = async (method, path, body) => { sent.push(path); const r = await call('Root', method, path, body); if (path === 'roster/add' && sent.filter(p => p === path).length === 2 && fail--) throw new Error('The server does not answer.'); if (r.status !== 200) throw Object.assign(new Error(r.message), { code: r.code }); return r; };
  const part = make(await shared({ api, me, screen: s })), n = (await users()).length; s.show(await part.pages.roster());
  await s.press('Check it'); assert.match(s.words(s.message), /nobody in this list/);
  await s.type('list', `Name,Group,Role\n${Array.from({ length: 7 }, (_, i) => `Lea ${i},Choir,${i ? '' : 'author'}`).join('\n')}\nBen,Choir\nLea 1,Choir\n`); await s.press('Check it');
  assert.match(s.text(), /1 line cannot be added/); assert.match(s.text(), /7 people will be added/); assert.match(s.text(), /1 person is here already/); assert.match(s.text(), /1 new group Choir/); assert.equal((await users()).length, n);
  await s.tick('1 person may do more than read'); await s.press('Add 7 people'); await until(() => s.has('Go on')); assert.match(s.text(), /Stopped at 5 of 7/); assert.ok(s.has('Show the 5 passwords so far')); assert.equal(s.heard.beforeunload.length, 1);
  await s.press('Go on'); await until(() => sent.includes('roster/shown'));
  const slips = s.all().filter(e => e.className === 'slip'); assert.equal(slips.length, 7); assert.equal((await users()).length, n + 7); assert.ok(sent.includes('roster/shown')); assert.match(s.text(), /shown only now/);
  const words = slips.map(e => e.all.find(x => x.className === 'word').textContent); assert.equal(new Set(words).size, 7); assert.ok(await signsIn('Lea 0', words[0])); assert.ok(await signsIn('Lea 6', words[6])); assert.equal((await users()).find(u => u.name === 'Lea 0').role, 'author'); assert.equal((await inGroup('Choir')).length, 7);
  await s.press('Print the slips'); assert.match(s.printed[0], /https:\/\/rights\.example Name Lea 0 Password/);
  for (const f of readdirSync(dir)) { const b = readFileSync(join(dir, f)); for (const w of words) assert.ok(!b.includes(w), f); }
});
