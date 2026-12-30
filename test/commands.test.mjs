/* The catalog of commands: reading a line, finding what it names, what each command does on a real server, and that nothing outside it can be reached. */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { openStore } from '../src/store.mjs';
import { rightsServer } from '../src/server.mjs';
import { catalog, complete, EXAMPLES, parse, run, split } from '../page/commands.js';

const PASS = 'test-only-password', key = randomBytes(32).toString('base64'), tokens = {}, WHO = { 'Rosa Lane': 'admin', 'Ann Field': 'author', Ben: 'reader', 'Cleo Park': 'reader', 'Dan Moss': 'reader' }, asked = [];
let dir, store, server, base;
const callAs = who => async (method, path, body) => {
  asked.push(`${method} ${path}`); const r = await fetch(`${base}/api/${path}`, { method, signal: AbortSignal.timeout(20_000), headers: { Authorization: `Bearer ${tokens[who] ?? who}`, ...(body && { 'Content-Type': 'application/json' }) }, body: body && JSON.stringify(body) }), v = await r.json();
  if (!r.ok) throw Object.assign(new Error(v.message), { code: v.code }); return v;
};
const go = (line, who = 'Ann Field', more = {}) => run(line, { call: callAs(who), role: WHO[who], site: base, ...more });
const ok = async (...a) => { const r = await go(...a); assert.equal(r.exit, 0, `${a[0]}: ${r.out}`); return r; };
const no = async (exit, words, ...a) => { const r = await go(...a); assert.equal(r.exit, exit, `${a[0]}: ${r.out}`); assert.match(r.out, words, a[0]); return r; };
const protect = async (title, people = [], who = 'Ann Field') => (await callAs(who)('POST', 'docs', { title, key, people })).id;
const helper = async (may = 'suggest', who = 'Ann Field', more = {}) => (await callAs(who)('POST', 'assistants', { name: 'Office helper', may, ...more })).secret;
before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'rights-c-')); store = openStore(dir);
  for (const [name, role] of Object.entries(WHO)) { await store.addUser('test', { name, password: PASS, role }); tokens[name] = (await store.login(name, PASS)).token; }
  server = rightsServer(store, {}); await new Promise(r => server.listen(0, '127.0.0.1', r)); base = `http://127.0.0.1:${server.address().port}`;
  await ok('group new "Garden club" --yes', 'Rosa Lane'); for (const n of ['Ben', '"Cleo Park"']) await ok(`group in "Garden club" ${n} --yes`, 'Rosa Lane');
  await protect('Summer plan'); await protect('Rent contract'); await protect('Rent list');
});
after(() => { server.closeAllConnections(); server.close(); store.close(); rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); });

test('a line is words and quotes, and nothing in it is ever filled in or run', () => {
  const w = t => split(t).map(x => x.t);
  assert.deepEqual(w(`give "Summer plan" 'Dan Moss' --may print`), ['give', 'Summer plan', 'Dan Moss', '--may', 'print']); assert.deepEqual(w(`who Rosa's`), ['who', "Rosa's"]); assert.deepEqual(w(`x 'it'\\''s' ""`), ['x', "it's", '']); assert.deepEqual(w('x \u201CSummer plan\u201D \u2014json'), ['x', 'Summer plan', '--json']);
  assert.deepEqual(w(`x '$(whoami) \`id\` $HOME | > ;'`), ['x', '$(whoami) `id` $HOME | > ;']); assert.deepEqual(w('x $HOME %PATH% a&b'), ['x', '$HOME', '%PATH%', 'a&b']); assert.deepEqual(w('x "a\\"b"'), ['x', 'a"b']);
  for (const t of ['a | b', 'a > b', 'a; b', 'a && b', 'a `id`', 'a $(id)', 'a ${x}', 'a "b', 'x'.repeat(4001)]) assert.throws(() => split(t), e => e.exit === 2, t);
});
test('a line is understood, and a wrong one says what to write', () => {
  const p = (t, who) => { const { command, values, json, yes } = parse(t, who); return [command.name, values, json, yes]; };
  assert.deepEqual(p('who summer plan --json'), ['who', { document: 'summer plan' }, true, false]); assert.deepEqual(p('Give x y --may=print,copy --offline 24 --yes'), ['give', { document: 'x', who: 'y', may: 'print,copy', offline: 24 }, false, true]); assert.deepEqual(p('collection in A B'), ['collection in', { collection: 'A', document: 'B' }, false, false]); assert.deepEqual(p('collection "in"'), ['collection', { collection: 'in' }, false, false]);
  assert.deepEqual(p(''), ['help', {}, false, false]); assert.deepEqual(p('who -- --json'), ['who', { document: '--json' }, false, false]); assert.deepEqual(p(`who '--json'`), ['who', { document: '--json' }, false, false]); assert.deepEqual(p(['who', 'Summer plan', '--json']), ['who', { document: 'Summer plan' }, true, false]); assert.deepEqual(p(`documents --find '-x'`), ['documents', { find: '-x' }, false, false]);
  for (const [t, words] of [['clsoe x', /Did you mean: close/], ['docments', /Did you mean: documents/], ['zzz', /Write: help/], ['give a b --mya x', /Did you mean: --may/], ['give Summer plan Ben', /one word too many/], ['give a', /WHO is missing/], ['give a b --may', /needs something/], ['give a b --offline soon', /whole number/], ['give a b --may x --may y', /twice/], ['link new a', /--until is missing/], ['"" x', /no command/]]) assert.throws(() => parse(t), e => e.exit === 2 && words.test(e.message), t);
  assert.throws(() => parse('health', { role: 'author' }), /Only an admin/); assert.throws(() => parse('open again x', { helper: true }), /assistant cannot/);
  for (const [, t] of EXAMPLES) parse(t);
});
test('the catalog has the fields of a ShellTool, and nothing that must not be typed', () => {
  const l = catalog(); assert.equal(new Set(l.map(c => c.name)).size, l.length); assert.deepEqual(JSON.parse(JSON.stringify(l)), l);
  for (const c of l) { assert.match(c.name, /^[a-z]+( [a-z]+)?$/); assert.ok(c.what && ['look', 'act'].includes(c.needs) && Array.isArray(c.outputs), c.name); for (const i of c.inputs) { assert.ok(['text', 'number', 'bool', 'choice'].includes(i.type)); assert.ok(i.what); assert.ok(!i.secret); } assert.ok(!/password|phone|role|account new|restore|lockdown/.test(c.name), c.name); }
  const src = readFileSync(new URL('../page/commands.js', import.meta.url), 'utf8'); assert.ok(!/^import |import\(|\beval\b|Function\(|process\.|child_process|fetch\(/m.test(src)); assert.ok(!/['`](login|password|second|users\/|sso|control\/|roster)|'(PATCH|POST|DELETE)', 'users/.test(src)); assert.ok(!/[\u2013\u2014]/.test(src));
});
test('looking: titles by a part of them, several that fit are asked about, and the right answers', async () => {
  const id = await protect('Class trip', [{ name: 'Ben', rights: ['print'] }, { group: 'Garden club' }]);
  let r = await ok('who class trip'); assert.match(r.out, /Ben: read, print, no end date/); assert.match(r.out, /Cleo Park: read,/); assert.ok(!r.out.includes('Dan Moss')); assert.equal(r.data.document.id, id); assert.equal(r.data.people.length, 3); assert.ok((await ok(`who ${id}`)).data.people.length === 3);
  r = await no(2, /Which document do you mean\?\n  Rent \w+ \(Ann Field, /, 'who rent'); assert.equal(r.data.choices.length, 2); await no(1, /no document called "winter"/, 'who winter');
  assert.match((await ok('what ben')).out, /Class trip: read, print/); assert.match((await ok('what "garden club"')).out, /Class trip/); assert.match((await ok('documents rent')).out, /^2 documents:/); assert.match((await ok('limits "class trip"')).out, /no limits/); assert.match((await ok('readers "class trip"')).out, /Nobody has opened Class trip yet/); assert.match((await ok('groups')).out, /Garden club, 2 people: Ben, Cleo Park/);
  assert.match((await ok('history "class trip"')).out, /Ann Field: protected/); assert.match((await ok('history', 'Rosa Lane')).out, /group added/); await no(1, /Only an admin/, 'history'); await no(2, /not a day/, 'history --from 2030-02-31', 'Rosa Lane');
  assert.match((await ok('ask who can print')).out, /Ben: Class trip/); assert.match((await ok('ask who can open class trip')).out, /Who can open Class trip/); await no(1, /Not understood/, 'ask tell me a joke'); await no(2, /Which document/, 'ask who can open it');
  assert.match((await ok('health', 'Rosa Lane')).out, /database is in order/); assert.match((await ok('backup', 'Rosa Lane')).out, /no backup yet/); assert.match((await ok('people', 'Rosa Lane')).out, /Dan Moss, reads/); assert.match((await ok('me')).out, /You are Ann Field/); assert.match((await ok('file "class trip"')).out, /does not keep files/); assert.match((await ok('suggestions')).out, /No suggestion/);
  assert.ok((await ok('help')).out.includes('give: ')); assert.ok(!(await ok('help')).out.includes('health: ')); assert.match((await ok('help give')).out, /give DOCUMENT WHO \[--may MAY\]/); await no(2, /Did you mean: give/, 'help giv');
  const j = JSON.parse((await ok('who "class trip" --json')).out); assert.equal(j.exit, 0); assert.equal(j.data.people.length, 3); const bad = JSON.parse((await no(1, /winter/, 'who winter --json')).out); assert.equal(bad.exit, 1);
});
test('a person who only reads gets nothing an author gets, and an author nothing of someone else', async () => {
  await protect('Of Rosa', [], 'Rosa Lane'); await no(1, /no document called/, 'who "Of Rosa"'); await no(1, /no document called/, 'close "Of Rosa" --yes');
  for (const t of ['documents', 'who "Class trip"', 'groups', 'requests', 'give "Class trip" Ben --yes']) { const r = await go(t, 'Ben'); assert.equal(r.exit, 1, t); assert.ok(!r.out.includes('Ann')); }
  assert.equal((await run('people', { call: callAs('Ann Field') })).exit, 1);
});
test('a change says what it would do and is made only after a yes', async () => {
  await no(2, /add --yes/, 'close "Rent list"'); let shown; const ask = answer => ({ confirm: async p => { shown = p; return answer; } });
  assert.match((await no(1, /Nothing was changed/, 'give "rent li" dan --may print --until 2030-01-31', 'Ann Field', ask(false))).out, /./); assert.match(shown.title, /Let Dan Moss open Rent list\?|Let dan open Rent list\?/); assert.match(shown.text, /They may read, print, until 2030-01-31 23:59/); assert.ok(!(await ok('who "Rent list"')).out.includes('Dan'));
  /* (with --yes nobody looks, so the title has to be whole; where someone is asked, --yes does not skip that) */
  await no(2, /Which document/, 'close "rent li" --yes'); await no(1, /Nothing/, 'close "Rent list" --yes', 'Ann Field', ask(false));
  assert.match((await ok('give "Rent list" "Dan Moss" --may print,comment --until 2030-01-31 --offline 24 --yes')).out, /Dan Moss can open Rent list now/); await ok('give "Rent list" "Dan Moss"', 'Ann Field', ask(true)); assert.match(shown.text, /takes the place of: read, print, comment, until 2030-01-31 23:59, 24 hours/);
  await ok('take "Rent list" "Dan Moss"', 'Ann Field', ask(true)); assert.match(shown.effect, /1 person can no longer open 1 document: Dan Moss/); await no(1, /no access to take away/, 'take "Rent list" "Dan Moss" --yes');
  await ok('close "Rent list" --yes'); assert.match((await ok('documents "rent list"')).out, /closed to everyone/); assert.match((await ok('give "Rent list" "garden club" --yes')).out, /closed to everyone/); await ok('open again "Rent list" --yes'); await no(1, /not closed/, 'open again "Rent list" --yes');
  assert.match((await ok('limit "Rent list" --days 14 --times 3 --yes')).out, /14 days from the first opening, can be opened 3 times/); assert.match((await ok('limit "Rent list" --days none --yes')).out, /: can be opened 3 times/); await no(2, /Say which/, 'limit "Rent list" --yes'); await ok('pause "Rent list" Ben --yes'); assert.match((await ok('limits "Rent list" Ben')).out, /paused/); await ok('resume "Rent list" Ben --yes'); assert.match((await ok('limits "Rent list"')).out, /3 times/);
  for (const [t, w] of [['give "Rent list" Ben --may fly --yes', /not something they may do/], ['give "Rent list" Ben --until 2030-02-30 --yes', /not a day/]]) await no(2, w, t); await no(1, /no account named Nobody/, 'give "Rent list" Nobody --yes'); await no(1, /0 to 720/, 'give "Rent list" Ben --offline 9999 --yes');
});
test('collections, groups, and people who ask', async () => {
  await ok('collection new Contracts --yes'); await ok('collection in Contracts "Rent contract" --yes'); await ok('collection give Contracts "group Garden club" --may print --yes'); let r = await ok('collection contracts'); assert.match(r.out, /Rent contract\nShared with:\n  group Garden club: read, print/); assert.match((await ok('who "Rent contract"')).out, /Cleo Park: read, print/);
  await ok('collection take Contracts "Garden club" --yes'); await ok('collection out Contracts "Rent contract" --yes'); assert.match((await ok('collections')).out, /Contracts \(Ann Field\), 0 documents/);
  await no(1, /already in/, 'group in "Garden club" Ben --yes', 'Rosa Lane'); await no(2, /Only an admin/, 'group in "Garden club" Ben --yes'); r = await ok('group out "Garden club" Ben --yes', 'Rosa Lane'); assert.ok(r.data.people >= 1); await ok('group in "Garden club" Ben --yes', 'Rosa Lane');
  const id = (await ok('documents "rent contract"')).data.documents[0].id; for (const who of ['Ben', 'Dan Moss']) await callAs(who)('POST', 'requests', { doc: id, message: 'Please\u001b[31m let me' });
  r = await ok('requests'); assert.ok(!r.out.includes('\u001b')); const [a, b] = r.data.requests; assert.match((await ok(`yes ${a.id} --yes`)).out, /can read Rent contract now/); await ok(`no ${b.id} --word "Not yet" --yes`); await no(1, /Nobody is waiting under/, `yes ${a.id} --yes`); assert.match((await ok('who "Rent contract"')).out, /Ben/);
});
test('names that are the same, or steer a screen', async () => {
  const x = await protect('Twin'), y = await protect('Twin'); const r = await no(2, /same name: write the number/, 'close twin --yes'); assert.deepEqual(new Set(r.data.choices.map(c => c.id)), new Set([x, y])); await ok(`close ${x} --yes`);
  await protect('Odd \u202Etxt\u0007 $(x)'); const o = await ok('documents odd'); assert.ok(!/[\u202E\u0007]/.test(o.out)); assert.ok(!/[\u202E\u0007]/.test((await ok('documents odd --json')).out));
  await callAs('Rosa Lane')('POST', 'groups', { name: 'Dan Moss' }); await no(2, /person Dan Moss/, 'what "Dan Moss"', 'Rosa Lane'); await ok('what "person Dan Moss"', 'Rosa Lane'); assert.match((await ok('what "group Dan Moss"', 'Rosa Lane')).out, /Nothing/);
});
test('with an assistant\'s key: only its own addresses, and a change is a suggestion', async () => {
  const k = await helper(), as = t => go(t, k, { helper: true, role: undefined }); asked.length = 0; let r;
  for (const t of ['documents', 'who "class trip"', 'what Ben', 'limits "class trip"', 'requests', 'collections', 'groups', 'history "class trip"', 'me', 'help', 'suggestions']) { r = await as(t); assert.equal(r.exit, 0, `${t}: ${r.out}`); }
  assert.equal((await as('give "Class trip" "Dan Moss"')).exit, 2); r = await as('give "Class trip" "person Dan Moss" --until 2030-01-31'); assert.equal(r.exit, 3, r.out); assert.match(r.out, /Nothing is changed yet/); assert.match(r.out, /1 person would be able to open it: Dan Moss/); assert.equal(r.data.state, 'waiting'); assert.equal((await as('close "class trip" --json')).exit, 3); assert.match((await as('suggestions')).out, /waiting: Typed in a terminal: close class trip/);
  for (const t of ['take "class trip" Ben', 'limit "class trip" --days 3', 'pause "class trip" Ben', 'collection in Contracts "class trip"']) assert.equal((await as(t)).exit, 3, t);
  for (const [t, e] of [['open again "class trip"', 2], ['yes 1', 2], ['ask who can print', 2], ['health', 2], ['people', 1], ['history', 1]]) assert.equal((await as(t)).exit, e, t);
  assert.ok(asked.every(x => /^\w+ assistant\//.test(x)), asked.find(x => !/^\w+ assistant\//.test(x))); assert.ok(!(await ok('who "Class trip"')).out.includes('Dan Moss')); assert.match((await ok('suggestions')).out, /They wait for your yes/);
  const small = await helper('small', 'Ann Field', { people: 2 }); r = await go('give "Class trip" "person Dan Moss"', small, { helper: true }); assert.equal(r.exit, 0, r.out); assert.match(r.out, /^Done/); const look = await helper('look'); assert.equal((await go('close "class trip"', look, { helper: true })).exit, 1);
});
test('Tab completes a command, the name of an input, and a title', async () => {
  const find = async (kind, w) => (kind === 'doc' ? ['Summer plan', 'Rent list', 'Rent contract'] : ['Ben']).filter(x => x.toLowerCase().includes(w.toLowerCase())), t = (x, who) => complete(x, who, find);
  assert.deepEqual(await t('doc'), { line: 'documents ', choices: [] }); assert.deepEqual((await t('gro')).choices, ['groups', 'group new', 'group in', 'group out']); assert.equal((await t('gro')).line, 'group'); assert.deepEqual(await t('who sum'), { line: 'who "Summer plan" ', choices: [] }); assert.deepEqual((await t('who rent')).choices, ['Rent list', 'Rent contract']);
  assert.deepEqual(await t('give "Summer plan" b'), { line: 'give "Summer plan" Ben ', choices: [] }); assert.deepEqual(await t('give "Summer plan" Ben --m'), { line: 'give "Summer plan" Ben --may ', choices: [] }); assert.deepEqual(await t('zz'), { line: 'zz', choices: [] }); assert.deepEqual(await t('give "Summer'), { line: 'give "Summer plan" ', choices: [] });
});
