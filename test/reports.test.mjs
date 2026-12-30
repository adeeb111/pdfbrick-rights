/* "Answers": a question in one's own words finds the right ready question; the answers are right, also for access from
   another part; an author hears only of their own documents; a table cannot run anything in a spreadsheet. */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { openStore, PARTS } from '../src/store.mjs';
import { rightsServer } from '../src/server.mjs';
import { understand } from '../src/ask.mjs';

const people = ['Rosa Lane', 'Ann Field', 'Ben', 'Cleo Park', 'Dan Moss', 'Eve', 'Zoë Müller', 'José Peña', 'Will'].map(name => ({ name })), groups = ['Choir', 'Garden Club', 'Everyone', 'Class 6'].map(name => ({ name }));
const docs = ['Budget 2030', 'Summer plan', 'Print', 'Letter to Rosa', 'Übungen für Mai', 'Rent contract', 'Rent list', 'Minutes'].map((title, i) => ({ id: `d${i}`, title })), names = { people, groups, docs };
const said = t => { const r = understand(t, names); if (!r) return null; const o = { ...r, ...(r.doc && { doc: r.doc.title }) }; delete o.odd; if (o.choices) o.choices = o.choices.length; return o; };
const ASKED = [
  /* who can open it */
  ['Who can still open Budget 2030?', { id: 'who', doc: 'Budget 2030' }], ['who has access to the summer plan', { id: 'who', doc: 'Summer plan' }], ['WHO CAN READ SUMMER PLAN', { id: 'who', doc: 'Summer plan' }], ['who can opne the bugdet 2030', { id: 'who', doc: 'Budget 2030' }],
  ['what can Rosa Lnae open', { id: 'what', person: 'Rosa Lane' }], ['what can Frieda open', { id: 'what', missing: 'person' }], ['what can Mulller open', { id: 'what', person: 'Zoë Müller' }],
  ['people who can see "Minutes"', { id: 'who', doc: 'Minutes' }], ['Which people can open this document?', { id: 'who', missing: 'doc' }], ['who can read it?', { id: 'who', missing: 'doc' }], ['ubungen fur mai who can acess', { id: 'who', doc: 'Übungen für Mai' }],
  ['Can Rosa Lane open Budget 2030?', { id: 'who', person: 'Rosa Lane', doc: 'Budget 2030' }], ['who in the Choir can open Minutes', { id: 'who', group: 'Choir', doc: 'Minutes' }], ['Letter to Rosa', { id: 'who', doc: 'Letter to Rosa' }], ['who can open the document Print', { id: 'who', doc: 'Print' }], ['who can open the rent contract', { id: 'who', doc: 'Rent contract' }], ['who may open rent', { id: 'who', doc: 'Rent contract', choices: 2 }],
  /* what they can open */
  ['What can Rosa open?', { id: 'what', person: 'Rosa Lane' }], ['what can rosa lane read', { id: 'what', person: 'Rosa Lane' }], ["Rosa's documents", { id: 'what', person: 'Rosa Lane' }], ['which files does Zoe Muller have', { id: 'what', person: 'Zoë Müller' }], ['documents for jose pena', { id: 'what', person: 'José Peña' }], ['José Peña', { id: 'what', person: 'José Peña' }],
  ['whitch documants can Ben see', { id: 'what', person: 'Ben' }], ['what can the garden club open', { id: 'what', group: 'Garden Club' }], ['show me everything Cleo Park can read', { id: 'what', person: 'Cleo Park' }], ['What can this person open?', { id: 'what', missing: 'person' }], ['which documents can someone open', { id: 'what', missing: 'person' }], ['What can Will open', { id: 'what', person: 'Will' }], ['what can the group everyone open', { id: 'what', group: 'Everyone' }], ['Class 6', { id: 'what', group: 'Class 6' }],
  /* not opened */
  ['Which documents were not opened for 6 months?', { id: 'unopened', days: 180 }], ['unused files', { id: 'unopened', days: 180 }], ['files nobody has opened in a year', { id: 'unopened', days: 365 }], ['documents no one opened', { id: 'unopened', days: 180 }], ['pdfs that were never read', { id: 'unopened', days: 180 }], ['which docs havent been opend for three months', { id: 'unopened', days: 90 }], ['documents not opened for half a year', { id: 'unopened', days: 183 }], ['forgoten documents', { id: 'unopened', days: 180 }],
  /* ending */
  ['Which access ends in the next 7 days?', { id: 'ending', days: 7 }], ['what expires soon', { id: 'ending', days: 7 }], ['whose access runs out next month', { id: 'ending', days: 30 }], ['what is ending tomorrow', { id: 'ending', days: 1 }], ['acess that expiers in 2 weeks', { id: 'ending', days: 14 }], ['when does Ben lose access, does it end', { id: 'ending', person: 'Ben', days: 7 }], ['ending in 30days', { id: 'ending', days: 30 }], ['who stops being able to open Minutes in ten days', { id: 'ending', doc: 'Minutes', days: 10 }],
  /* rights */
  ['Who may print?', { id: 'print', right: 'print' }], ['who can prnt Budget 2030', { id: 'print', right: 'print', doc: 'Budget 2030' }], ['who is allowed to copy text', { id: 'print', right: 'copy' }], ['who can edit the summer plan', { id: 'print', right: 'edit', doc: 'Summer plan' }], ['what may Eve print', { id: 'print', right: 'print', person: 'Eve' }], ['can the choir print', { id: 'print', right: 'print', group: 'Choir' }], ['who may comment', { id: 'print', right: 'annotate' }], ['who can fill in forms', { id: 'print', right: 'fill' }],
  /* changes */
  ['What changed since yesterday?', { id: 'changes', days: 1 }], ['what happened this week', { id: 'changes', days: 7 }], ['whats new', { id: 'changes', days: 1 }], ['chagnes in the last 3 days', { id: 'changes', days: 3 }], ['what did Dan Moss change last month', { id: 'changes', person: 'Dan Moss', days: 30 }], ['history of Minutes', { id: 'changes', doc: 'Minutes', days: 1 }], ['what happend yesterday', { id: 'changes', days: 1 }],
  /* off, or not seen */
  ['Which accounts that are off still have access?', { id: 'stale', days: 90 }], ['people not seen for 90 days', { id: 'stale', days: 90 }], ['who has not signed in for 3 months', { id: 'stale', days: 90 }], ['who left but still has access', { id: 'stale', days: 90 }], ['inactive acounts', { id: 'stale', days: 90 }], ["who hasn't logged in for a year", { id: 'stale', days: 365 }], ['disabled users with access', { id: 'stale', days: 90 }], ['who has not opened anything for 60 days', { id: 'stale', days: 60 }],
  /* copies */
  ['Where may copies still be readable without internet after access was taken away?', { id: 'copies' }], ['who still has a copy', { id: 'copies' }], ['offline copies of Budget 2030', { id: 'copies', doc: 'Budget 2030' }], ['which devices still have files that were removed', { id: 'copies' }], ['can Rosa Lane still read without internet', { id: 'copies', person: 'Rosa Lane' }], ['readable witout internat', { id: 'copies' }],
];
test(`${ASKED.length} questions in people's own words`, () => { const wrong = ASKED.flatMap(([t, want]) => { const got = said(t); try { assert.deepEqual(got, want); return []; } catch { return [`${t}\n   wanted ${JSON.stringify(want)}\n   got    ${JSON.stringify(got)}`]; } }); assert.equal(wrong.length, 0, `\n${wrong.join('\n')}`); assert.ok(ASKED.length >= 60); });
test('what it does not understand it says, and nothing typed can break it', () => {
  for (const t of ['', '   ', '???', 'hello', 'what is the weather like', 'who can not open Minutes', 'what has Rosa not opened', '\u0000\uFFFF', '"""', '((((', "'".repeat(300)]) assert.equal(understand(t, names), null, t);
  const long = performance.now(); understand('who open '.repeat(5000), names); understand('a'.repeat(100_000), names); assert.ok(performance.now() - long < 2000);
  assert.deepEqual(understand('who can open "constructor" __proto__', names).missing, 'doc');
});

/* ---- the answers, asked of a real server */
const DAY = 86_400_000, PASS = 'test-only-password', KEY = randomBytes(32).toString('base64'), tokens = {}, ids = {}, device = { id: 'device-of-the-test-1', label: 'Desk' }, shelf = [];
let clock = Date.UTC(2030, 0, 1), dir, store, server, base, core;
PARTS.push({ name: 'zz', make: c => { core = c; return { grants: ({ doc, user }) => shelf.filter(s => s.doc === doc && s.user === user).map(() => ({ rights: 'print', until: null, offline: 0, revoked: null })) }; } });
const call = async (who, method, path, body) => { const r = await fetch(`${base}/api/${path}`, { method, headers: { ...(tokens[who] && { Authorization: `Bearer ${tokens[who]}` }), ...(body && { 'Content-Type': 'application/json' }) }, body: body && JSON.stringify(body) }); return { status: r.status, ...(await r.json()) }; };
const signIn = async (...l) => { for (const n of l) tokens[n] = (await store.login(n, PASS)).token; };
const answer = (who, b) => call(who, 'POST', 'reports/answer', b), every = async (who, b) => { const rows = []; let after = null, n = 0; do { const r = await answer(who, { ...b, ...(after && { after }) }); assert.equal(r.status, 200, r.message); rows.push(...r.rows); after = r.after; assert.ok(++n < 200); } while (after); return rows; };
const doc = async (who, title, list = []) => (await call(who, 'POST', 'docs', { title, key: KEY, people: list })).id, brief = l => l.map(r => `${r.person}: ${r.title}`).sort();
before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'rights-r-')); store = openStore(dir, () => clock); server = rightsServer(store, { now: () => clock }); await new Promise(r => server.listen(0, '127.0.0.1', r)); base = `http://127.0.0.1:${server.address().port}`;
  for (const [name, role] of [['Root', 'admin'], ['Ann Field', 'author'], ['Dan Moss', 'author'], ['Rosa Lane', 'reader'], ['Ben', 'reader'], ['Cleo Park', 'reader'], ['Eve', 'reader']]) { ids[name] = (await store.addUser('test', { name, password: PASS, role })).id; await signIn(name); }
  ids.Choir = (await call('Root', 'POST', 'groups', { name: 'Choir' })).id; await call('Root', 'POST', `groups/${ids.Choir}/members`, { name: 'Ben', on: true });
  ids.songs = await doc('Ann Field', 'Songs', [{ name: 'Rosa Lane', rights: ['print'], until: clock + 3 * DAY }, { group: 'Choir', offline: 24 }]); ids.dates = await doc('Ann Field', 'Dates', [{ name: 'Rosa Lane', until: clock + 20 * DAY }]); ids.secret = await doc('Dan Moss', 'Secret', [{ name: 'Eve', rights: ['print'] }]); shelf.push({ doc: ids.dates, user: ids['Cleo Park'] });
});
after(() => { PARTS.pop(); server.closeAllConnections(); server.close(); store.close(); rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); });

test('who, what, print and ending: right for names, groups and other ways, and only of one\'s own documents', async () => {
  assert.deepEqual((await every('Ann Field', { id: 'who', doc: ids.songs })).map(r => r.person).sort(), ['Ann Field', 'Ben', 'Rosa Lane']); assert.deepEqual((await every('Ann Field', { id: 'who', doc: ids.dates })).map(r => r.person).sort(), ['Ann Field', 'Cleo Park', 'Rosa Lane']);
  assert.deepEqual((await every('Ann Field', { id: 'who', doc: ids.songs, group: 'choir' })).map(r => r.person), ['Ben']); assert.equal((await every('Ann Field', { id: 'who', doc: ids.dates, person: 'Ben' })).length, 0);
  assert.deepEqual(brief(await every('Root', { id: 'what', person: 'Rosa Lane' })), ['Rosa Lane: Dates', 'Rosa Lane: Songs']); assert.deepEqual((await every('Root', { id: 'what', group: 'Choir' })).map(r => [r.person, r.title]), [[null, 'Songs']]); assert.equal(core.q("SELECT count(*) AS n FROM users WHERE name LIKE 'x %'").get().n, 0);
  assert.deepEqual(brief(await every('Ann Field', { id: 'print' })).filter(x => !x.startsWith('Ann')), ['Cleo Park: Dates', 'Rosa Lane: Songs']); assert.ok(brief(await every('Root', { id: 'print' })).includes('Eve: Secret'));
  assert.deepEqual(brief(await every('Root', { id: 'ending' })), ['Rosa Lane: Songs']); assert.deepEqual(brief(await every('Root', { id: 'ending', days: 30 })), ['Rosa Lane: Dates', 'Rosa Lane: Songs']);
  /* an end that another way outlasts is no end */
  shelf.push({ doc: ids.x = await doc('Ann Field', 'Both', [{ group: 'Choir', until: clock + 2 * DAY }]), user: ids.Ben }); assert.ok(!brief(await every('Root', { id: 'ending' })).includes('Ben: Both'));
});
test('an author learns nothing of others, and a reader may not ask', async () => {
  for (const p of ['ask', 'answer', 'names', 'history']) { assert.equal((await call('Ben', 'POST', `reports/${p}`, {})).status, 403); assert.equal((await call(null, 'POST', `reports/${p}`, {})).status, 401); } assert.equal((await call('Ann Field', 'POST', 'reports/history', {})).status, 403);
  assert.equal((await answer('Ann Field', { id: 'who', doc: ids.secret })).status, 404); const a = await answer('Ann Field', { id: 'what', person: 'Eve' }), b = await answer('Ann Field', { id: 'what', person: 'Nobody Here' }); assert.deepEqual(a, b); assert.equal(a.status, 404);
  assert.ok(!JSON.stringify([await every('Ann Field', { id: 'print' }), await every('Ann Field', { id: 'unopened', days: 1 }), await every('Ann Field', { id: 'stale' }), await every('Ann Field', { id: 'changes' }), await every('Ann Field', { id: 'copies' })]).match(/Eve|Secret|Dan Moss/));
  assert.deepEqual((await call('Ann Field', 'POST', 'reports/names', { kind: 'person', text: 'e' })).names.map(n => n.name).sort(), ['Ann Field', 'Ben', 'Cleo Park', 'Rosa Lane']); assert.deepEqual((await call('Ann Field', 'POST', 'reports/names', { kind: 'doc', text: 'se' })).names, []); assert.deepEqual((await call('Root', 'POST', 'reports/names', { kind: 'doc', text: 'SECR' })).names, [{ id: ids.secret, name: 'Secret' }]);
  assert.equal((await call('Ann Field', 'POST', 'reports/ask', { text: 'who can open Secret' })).missing, 'doc'); assert.equal((await call('Root', 'POST', 'reports/ask', { text: 'who can open secret' })).doc.id, ids.secret); assert.equal((await call('Root', 'POST', 'reports/ask', { text: 'hello' })).understood, false);
});
test('what is not right is refused', async () => {
  for (const b of [{}, { id: 'constructor' }, { id: 'who' }, { id: 'what' }, { id: 'ending', days: 0 }, { id: 'ending', days: 1.5 }, { id: 'ending', days: 99999 }, { id: 'print', right: 'burn' }, { id: 'print', after: 5 }, { id: 'print', after: { u: 'x', d: '' } }, { id: 'print', after: { u: {}, d: '' } }, { id: 'what', person: 7 }]) assert.equal((await answer('Root', b)).status, 400, JSON.stringify(b));
  for (const b of [{ text: 5 }, { text: 'x'.repeat(301) }]) assert.equal((await call('Root', 'POST', 'reports/ask', b)).status, 400); assert.equal((await call('Root', 'POST', 'reports/names', { kind: 'key', text: '' })).status, 400);
  for (const b of [{ kind: 'constructor' }, { from: 'x' }, { to: -1 }, { before: 'x' }, { person: 'x'.repeat(81) }, { title: {} }]) assert.equal((await call('Root', 'POST', 'reports/history', b)).status, 400, JSON.stringify(b));
});
test('copies that may remain, after access ended in any way, and not before', async () => {
  await call('Ben', 'POST', `docs/${ids.songs}/open`, { device }); assert.equal((await every('Ann Field', { id: 'copies' })).length, 0);
  await call('Root', 'POST', `groups/${ids.Choir}/members`, { name: 'Ben', on: false }); const l = await every('Ann Field', { id: 'copies' }); assert.deepEqual(l.map(r => [r.person, r.title, r.label, r.until, r.guess]), [['Ben', 'Songs', 'Desk', clock + DAY, false]]); assert.equal((await every('Dan Moss', { id: 'copies' })).length, 0); assert.equal((await every('Root', { id: 'copies', person: 'Eve' })).length, 0);
  clock += DAY / 3; assert.equal((await every('Root', { id: 'copies' })).length, 1); clock += DAY; await signIn('Root', 'Ann Field', 'Dan Moss', 'Rosa Lane', 'Eve'); assert.equal((await every('Root', { id: 'copies' })).length, 0);
});
test('not opened for long, off or not seen for long, and what changed', async () => {
  assert.equal((await every('Root', { id: 'unopened' })).length, 0); clock += 200 * DAY; await signIn('Root', 'Ann Field', 'Eve'); await call('Eve', 'POST', `docs/${ids.secret}/open`, { device });
  assert.deepEqual((await every('Root', { id: 'unopened' })).map(r => [r.title, !!r.opened]).sort(), [['Both', false], ['Dates', false], ['Songs', true]]); await call('Root', 'PATCH', `docs/${ids.songs}`, { revoked: true }); assert.ok(!(await every('Root', { id: 'unopened' })).some(r => r.title === 'Songs')); await call('Root', 'PATCH', `docs/${ids.songs}`, { revoked: false });
  await call('Root', 'PATCH', `users/${ids.Eve}`, { active: false }); const s = await every('Root', { id: 'stale' }); assert.deepEqual(s.map(r => [r.person, r.off, r.documents]).sort(), [['Ben', false, 1], ['Cleo Park', false, 1], ['Dan Moss', false, 1], ['Eve', true, 1]]);
  const mine = await every('Ann Field', { id: 'stale' }); assert.ok(mine.length && mine.every(r => !('seen' in r) && !('user' in r)));
  const c = await every('Root', { id: 'changes' }); assert.deepEqual([...new Set(c.map(x => x.what))].sort(), ['account changed', 'closed to everyone', 'opened again']); assert.deepEqual([...new Set((await every('Ann Field', { id: 'changes' })).map(x => x.title))], ['Songs']); assert.ok((await every('Root', { id: 'changes', days: 300 })).length > c.length);
});
test('long answers come in parts, each line once', async () => {
  core.together(() => { for (let i = 0; i < 130; i++) core.q("INSERT INTO users (id, name, fold, hash, role, created) VALUES (?, ?, ?, '', 'reader', ?)").run(`many-${i}`, `Person ${i}`, `person ${i}`, clock); }); await signIn('Dan Moss');
  const wide = await doc('Dan Moss', 'Wide', Array.from({ length: 130 }, (_, i) => ({ name: `Person ${i}`, rights: ['print'] }))), first = await answer('Dan Moss', { id: 'who', doc: wide }); assert.ok(first.rows.length <= 50 && first.after); const all = await every('Dan Moss', { id: 'who', doc: wide }); assert.equal(all.length, 131); assert.equal(new Set(all.map(r => r.person)).size, 131); assert.equal((await every('Root', { id: 'print' })).filter(r => r.title === 'Wide').length, 131);
});
test('the history is searched by person, title, kind and days, in parts, also far back', async () => {
  const find = b => call('Root', 'POST', 'reports/history', b), start = Date.UTC(2030, 0, 1);
  assert.ok((await find({ person: 'ros' })).log.every(l => /rosa/i.test(`${l.who} ${l.about}`))); assert.ok((await find({ title: 'SONG' })).log.every(l => l.title === 'Songs')); assert.deepEqual([...new Set((await find({ kind: 'opened' })).log.map(l => l.what))], ['opened']); assert.ok((await find({ kind: 'changes' })).log.every(l => l.what !== 'opened'));
  const early = (await find({ from: start, to: start + 1 })).log; assert.ok(early.length && early.every(l => l.at === start)); assert.equal((await find({ from: start - DAY, to: start })).log.length, 0);
  core.together(() => { for (let i = 0; i < 130_000; i++) core.q("INSERT INTO log (at, who, what) VALUES (?, 'Root', 'signed in')").run(clock); core.log("O'Hara", 'a new thing'); });
  /* (writing so much at once can outlast a connection that waits: let both ends see that it is closed) */
  await new Promise(r => setTimeout(r, 100));
  let r = await find({ kind: 'access', title: 'Secret' }), n = 1; assert.equal(r.log.length, 0); assert.ok(r.before); while (!r.log.length && r.before && n++ < 10) r = await find({ kind: 'access', title: 'Secret', before: r.before }); assert.equal(r.log[0].title, 'Secret'); assert.ok(n < 5);
  assert.equal((await find({ kind: 'signin' })).log.length, 100); assert.equal((await find({ kind: 'other', person: "o'hara" })).log[0].what, 'a new thing');
});

/* ---- the pages */
const file = n => readFileSync(new URL(`../page/${n}`, import.meta.url), 'utf8');
test('no cell of a saved table can run in a spreadsheet', () => {
  const src = file('parts/reports.js'), csv = new Function(`${src.slice(src.indexOf('export function csv'), src.indexOf('const MOST')).replace('export ', '')}; return csv`)();
  assert.equal(csv([['a', 'b "c"', 5, null]]), '\uFEFF"a","b ""c""","5",""\r\n'); for (const x of ['=1+1', '+1', '-1', '@a', '\ta', '\ra', ' =1', '\n=1', '＝1']) assert.equal(csv([[x]]), `\uFEFF"'${x}"\r\n`);
});
test('every picture the parts name is drawn, and nothing is written into the page as HTML', () => {
  const ui = file('ui.js'), drawn = new Set([...ui.slice(ui.indexOf('const D'), ui.indexOf('export function ico')).matchAll(/(\w+): '</g)].map(m => m[1]));
  for (const f of ['preview', 'reports', 'health']) { const t = file(`parts/${f}.js`); assert.ok(!/innerHTML|style=|—|\p{Extended_Pictographic}/u.test(t), f); for (const [, n] of t.matchAll(/(?<![.\w])(?:ico|btn|go|line|empty|sure|tag|input)\('(\w+)'|: (?:x => )?\['(\w+)', /g)) if (n) assert.ok(drawn.has(n), `${f}: ${n}`); for (const [, n] of t.matchAll(/^    \w+: (?:x => )?\['(\w+)', |, \w+: \['(\w+)', '[A-Z]/gm)) if (n) assert.ok(drawn.has(n), `${f}: ${n}`); }
});
