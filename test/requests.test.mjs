/* Asking for access: who may ask and answer, and that a document's number never tells whether it is there. */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { PARTS, openStore } from '../src/store.mjs';
import { rightsServer } from '../src/server.mjs';

const PASS = 'test-only-password', DAY = 86_400_000, tokens = {}, key = randomBytes(32).toString('base64');
let clock = Date.UTC(2030, 0, 1), dir, store, server, base, gate = null;
/* (stands in for the parts that pause a document or count openings) */
PARTS.push({ name: 'stand-in', make: () => ({ gate: () => gate }) });
async function call(who, method, path, body) {
  const r = await fetch(`${base}/api/${path}`, { method, signal: AbortSignal.timeout(10_000), headers: { Authorization: `Bearer ${tokens[who]}`, ...(body && { 'Content-Type': 'application/json' }) }, body: body && JSON.stringify(body) });
  return { status: r.status, ...(await r.json()) };
}
const signIn = async name => { tokens[name] = (await store.login(name, PASS)).token; };
const protect = async (title, people = [], who = 'Rosa Lane') => (await call(who, 'POST', 'docs', { title, key, people })).id;
const ask = (who, doc, message) => call(who, 'POST', 'requests', { doc, message });
const mine = async (who, doc) => (await call(who, 'GET', `requests/mine${doc ? `?doc=${doc}` : ''}`)).asks;
const waiting = async who => (await call(who, 'GET', 'requests')).asks;
const open = async (who, doc) => (await call(who, 'POST', `docs/${doc}/open`, { device: { id: `device-of-${who.replace(' ', '-')}-01`, label: 'Desk' } })).code ?? 'open';
before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'rights-q-')); store = openStore(dir, () => clock);
  for (const [name, role] of [['Root', 'admin'], ['Rosa Lane', 'author'], ['Dan Moss', 'author'], ['Ben', 'reader'], ['Cleo Park', 'reader'], ['Eve', 'reader'], ['Ann Field', 'reader']]) { await store.addUser('test', { name, password: PASS, role }); await signIn(name); }
  /* (hashing passwords keeps this one process busy, and an idle connection would be closed meanwhile) */
  server = rightsServer(store, { now: () => clock }); server.keepAliveTimeout = 300_000; await new Promise(r => server.listen(0, '127.0.0.1', r)); base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server.closeAllConnections(); server.close(); store.close(); rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); });

test('a number that is not there is answered, listed, counted and logged like one that is', async () => {
  const real = await protect('Secret plan'), none = randomUUID(), a = await ask('Eve', real, 'Please'), b = await ask('Eve', none, 'Please');
  assert.deepEqual(a, { status: 200, said: 'Your question was sent, if this document is here.' }); assert.deepEqual(b, a);
  const [x] = await mine('Eve', real), [y] = await mine('Eve', none), bare = ({ id, doc, ...r }) => r; assert.deepEqual(bare(x), bare(y)); assert.equal('title' in x, false); assert.ok(!JSON.stringify(await mine('Eve')).includes('Secret'));
  assert.deepEqual((await waiting('Rosa Lane')).map(r => r.doc), [real]); assert.equal((await waiting('Root')).length, 1);
  assert.equal((await call('Root', 'GET', 'log')).log.filter(l => l.what === 'asked for access').length, 2);
  /* (nor does an answer to it, or taking it back) */
  const missing = await call('Dan Moss', 'POST', 'requests/999999/answer', { yes: true }); assert.equal(missing.status, 404); for (const id of [x.id, y.id]) assert.deepEqual(await call('Dan Moss', 'POST', `requests/${id}/answer`, { yes: true }), missing);
  assert.equal((await call('Root', 'POST', `requests/${y.id}/answer`, { yes: true })).status, 404);
  assert.equal((await call('Ben', 'DELETE', `requests/${x.id}`)).status, 404); for (const id of [x.id, y.id]) assert.equal((await call('Eve', 'DELETE', `requests/${id}`)).status, 200); assert.deepEqual(await mine('Eve'), []);
});
test('only the owner and admins see and answer; one yes lets the person read and no more', async () => {
  const id = await protect('Plan'); assert.equal(await open('Ben', id), 'no-access'); await ask('Ben', id, 'first'); await ask('Ben', id, '  second\n line \u202E'); clock += 1000;
  const [r] = await waiting('Rosa Lane'); assert.equal(r.message, 'second line'); assert.equal(r.name, 'Ben'); assert.equal(r.title, 'Plan'); assert.equal('user' in r, false);
  assert.deepEqual(await waiting('Dan Moss'), []); assert.equal((await call('Dan Moss', 'GET', 'requests/waiting')).n, 0); assert.equal((await call('Rosa Lane', 'GET', 'requests/waiting')).n, 1);
  for (const [m, p, b] of [['GET', 'requests'], ['GET', 'requests/waiting'], ['POST', `requests/${r.id}/answer`, { yes: true }]]) assert.equal((await call('Ben', m, p, b)).status, 403);
  for (const b of [{}, { yes: 'yes' }, { yes: false, word: 'x'.repeat(201) }, { yes: false, word: 5 }]) assert.equal((await call('Rosa Lane', 'POST', `requests/${r.id}/answer`, b)).status, 400);
  assert.equal((await call('Rosa Lane', 'POST', `requests/${r.id}/answer`, { yes: true })).status, 200); assert.equal(await open('Ben', id), 'open');
  assert.deepEqual(store.docs(store.session(tokens['Rosa Lane']), { id }).docs[0].people.find(p => p.name === 'Ben').rights, []);
  const [a] = await mine('Ben', id); assert.equal(a.state, 'yes'); assert.equal(a.can, true); assert.equal(a.title, 'Plan');
  assert.equal((await call('Rosa Lane', 'POST', `requests/${r.id}/answer`, { yes: false })).status, 409); assert.equal((await ask('Ben', id)).code, 'open-already');
});
test('a No with a word is seen by the person, who may ask again; earlier answers are shown', async () => {
  const id = await protect('List'); await ask('Ben', id); const [r] = (await waiting('Rosa Lane')).filter(x => x.doc === id);
  await call('Rosa Lane', 'POST', `requests/${r.id}/answer`, { yes: false, word: 'Not this month' }); assert.equal(await open('Ben', id), 'no-access');
  const [a] = await mine('Ben', id); assert.equal(a.state, 'no'); assert.equal(a.word, 'Not this month'); assert.equal('title' in a, false);
  await ask('Ben', id, 'And now?'); const [n] = (await waiting('Root')).filter(x => x.doc === id); assert.deepEqual(n.before.map(b => [b.state, b.word, b.by]), [['no', 'Not this month', 'Rosa Lane']]); assert.equal((await mine('Ben', id))[0].state, 'open');
  /* (the document went to someone else: only they and admins answer now) */
  await call('Root', 'POST', `docs/${id}/owner`, { name: 'Dan Moss' }); assert.equal((await call('Rosa Lane', 'POST', `requests/${n.id}/answer`, { yes: true })).status, 404); assert.equal(await open('Ben', id), 'no-access');
  assert.equal((await call('Dan Moss', 'POST', `requests/${n.id}/answer`, { yes: true })).status, 200); assert.equal(await open('Ben', id), 'open');
});
test('access that came another way answers the question, and a late yes takes nothing of it away', async () => {
  const id = await protect('Notes'), two = await protect('More notes'); await ask('Cleo Park', id); await ask('Cleo Park', two);
  const r = (await waiting('Rosa Lane')).find(x => x.doc === two); for (const d of [id, two]) await call('Rosa Lane', 'POST', `docs/${d}/people`, { name: 'Cleo Park', rights: ['print'] });
  assert.equal((await call('Rosa Lane', 'POST', `requests/${r.id}/answer`, { yes: true })).status, 200); assert.deepEqual(store.docs(store.session(tokens['Rosa Lane']), { id: two }).docs[0].people.find(p => p.name === 'Cleo Park').rights, ['print']);
  assert.equal((await waiting('Rosa Lane')).some(x => x.name === 'Cleo Park'), false); assert.equal((await mine('Cleo Park', id))[0].state, 'yes');
  /* (it was taken away again: the answer stays, the title does not) */
  await call('Rosa Lane', 'POST', `docs/${id}/revoke`, { name: 'Cleo Park' }); const [a] = await mine('Cleo Park', id); assert.equal(a.state, 'yes'); assert.equal(a.can, false); assert.equal('title' in a, false); assert.equal((await ask('Cleo Park', id)).status, 200);
});
test('ended access can be asked for; a pause cannot, and a yes that would not help is not said', async () => {
  const id = await protect('Term', [{ name: 'Ann Field', rights: [], until: clock + 1000 }]); clock += 2000; assert.equal(await open('Ann Field', id), 'expired');
  try {
    for (const why of ['paused', 'lockdown', 'not-yet']) { gate = { no: ['no-access', 'Not now.', why] }; const r = await ask('Ann Field', id); assert.equal(r.status, 409); assert.equal(r.why, why); assert.equal(r.message, 'Not now.'); }
    /* (someone without access hears nothing of it) */
    assert.equal((await ask('Eve', id)).status, 200);
    gate = { no: ['expired', 'Used up.', 'used-up'] }; assert.equal((await ask('Ann Field', id)).status, 200);
    const r = (await waiting('Rosa Lane')).find(x => x.name === 'Ann Field'); assert.equal((await call('Rosa Lane', 'POST', `requests/${r.id}/answer`, { yes: true })).code, 'still-closed');
    gate = null; assert.equal(await open('Ann Field', id), 'expired');
    await call('Rosa Lane', 'PATCH', `docs/${id}`, { revoked: true }); assert.equal((await call('Rosa Lane', 'POST', `requests/${r.id}/answer`, { yes: true })).code, 'closed'); await call('Rosa Lane', 'PATCH', `docs/${id}`, { revoked: false });
    assert.equal((await call('Rosa Lane', 'POST', `requests/${r.id}/answer`, { yes: true })).status, 200); assert.equal(await open('Ann Field', id), 'open');
  } finally { gate = null; }
});
test('what is asked is checked, limited per account the same way for every number, and forgotten after a month', async () => {
  for (const b of [{}, { doc: 5 }, { doc: 'x' }, { doc: randomUUID(), message: 'x'.repeat(301) }, { doc: randomUUID(), message: {} }]) assert.equal((await call('Eve', 'POST', 'requests', b)).status, 400);
  clock += 2 * DAY; await signIn('Eve'); await signIn('Root'); for (const a of await mine('Eve')) await call('Eve', 'DELETE', `requests/${a.id}`);
  const ids = Array.from({ length: 20 }, () => randomUUID()), real = await (async () => { await signIn('Rosa Lane'); return protect('One more'); })(); for (const d of ids) assert.equal((await ask('Eve', d)).status, 200);
  const over = await ask('Eve', randomUUID()); assert.equal(over.status, 429); assert.deepEqual(await ask('Eve', real), over);
  /* (one that waits can still be written anew, until the day's number is used up) */
  for (let i = 20; i < 60; i++) assert.equal((await ask('Eve', ids[0], `${i}`)).status, 200); assert.match((await ask('Eve', ids[0])).message, /tomorrow/); assert.equal((await mine('Eve')).length, 20);
  clock += DAY; await signIn('Eve'); assert.equal((await ask('Eve', ids[0])).status, 200); clock += 31 * DAY; await signIn('Eve'); assert.deepEqual(await mine('Eve'), []); assert.equal((await ask('Eve', real)).status, 200); assert.equal((await mine('Eve')).length, 1);
});
test('many questions come in parts, each once; one from an account that is off is not shown', async () => {
  await signIn('Rosa Lane'); await signIn('Root'); const me = store.session(tokens['Rosa Lane']), users = [];
  const id = await protect('Popular'), eve = store.users().find(u => u.name === 'Eve'); for (let i = 0; i < 3; i++) users.push(await store.addUser('test', { name: `Reader ${i}`, password: PASS, role: 'reader' }));
  for (const u of users) for (let i = 0; i < 20; i++) store.requests.ask(u, { doc: i ? store.addDoc(me, { title: `Doc ${i}`, key }).id : id });
  const seen = []; let next = 0, parts = 0; do { const r = await call('Rosa Lane', 'GET', `requests?after=${next}`); assert.ok(r.asks.length <= 50); seen.push(...r.asks.map(a => a.id)); next = r.next; parts++; } while (next !== null);
  assert.equal(parts, 2); assert.equal(new Set(seen).size, seen.length); assert.equal((await call('Rosa Lane', 'GET', 'requests/waiting')).n, seen.length); assert.equal((await call('Rosa Lane', 'GET', 'requests?after=x')).status, 400);
  const had = seen.length; await call('Root', 'PATCH', `users/${eve.id}`, { active: false }); assert.equal((await call('Rosa Lane', 'GET', 'requests/waiting')).n, had - 1);
});
test('every picture the screens of both parts and the reader name is drawn', () => {
  const page = n => readFileSync(new URL(`../page/${n}`, import.meta.url), 'utf8'), ui = page('ui.js'), D = new Set([...ui.slice(ui.indexOf('const D'), ui.indexOf('export function ico')).matchAll(/(\w+): '</g)].map(m => m[1]));
  for (const f of ['parts/requests.js', 'parts/receipts.js']) for (const [, n] of page(f).matchAll(/(?:(?<![.\w])(?:ico|btn|go|line|toggle|empty|sure|field)\(|: \[|\? \[)'(\w+)', '/g)) assert.ok(D.has(n), `${f}: ${n}`);
  const v = page('view.js'), w = v.slice(v.indexOf('const REFUSED'), v.indexOf(', LATER')); for (const [, n] of w.matchAll(/: '(\w+)'/g)) assert.ok(D.has(n), n);
});
