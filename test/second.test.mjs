/* The second step of signing in: a code from the phone that works once, codes on paper, who may take it off, and a server
   that asks for it. */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openStore } from '../src/store.mjs';
import { rightsServer } from '../src/server.mjs';
import { address, codeAt, paperCodes, stepOf } from '../src/codes.mjs';
import { qr } from '../page/qr.js';

let clock = Date.UTC(2030, 0, 1), dir, store, server, base; const now = () => clock, PASS = 'test-only-password', later = () => { clock += 30_000; };
const un32 = s => { const L = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'; let bits = ''; for (const c of s) bits += L.indexOf(c).toString(2).padStart(5, '0'); return Buffer.from(bits.match(/.{8}/g).map(b => parseInt(b, 2))); };
const code = secret => codeAt(un32(secret), Math.floor(clock / 30_000));
async function call(method, path, body, token) { const r = await fetch(`${base}/api/${path}`, { method, headers: { ...(token && { Authorization: `Bearer ${token}` }), ...(body && { 'Content-Type': 'application/json' }) }, body: body && JSON.stringify(body) }); return { status: r.status, ...(await r.json()) }; }
const login = (name, more) => call('POST', 'login', { name, password: PASS, ...more });
async function setUp(name) { const t = (await login(name)).token, { secret } = await call('POST', 'second/start', { password: PASS }, t), r = await call('POST', 'second/confirm', { code: code(secret) }, t); assert.equal(r.codes.length, 10); later(); return { t, secret, codes: r.codes }; }
const open = async second => { store = openStore(dir, now, { second }); server = rightsServer(store, { now }); server.keepAliveTimeout = 300_000; await new Promise(r => server.listen(0, '127.0.0.1', r)); base = `http://127.0.0.1:${server.address().port}`; };
const shut = () => { server.closeAllConnections(); server.close(); store.close(); };
before(async () => { dir = mkdtempSync(join(tmpdir(), 'rights-2-')); await open(); for (const [n, role] of [['Root', 'admin'], ['Ann', 'author'], ['Ben', 'reader'], ['Cat', 'reader'], ['Dan', 'reader'], ['Eve', 'admin']]) await store.addUser('test', { name: n, password: PASS, role }); });
after(() => { shut(); rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); });

test('the codes are the ones of the standard, and each counts for a moment and once', () => {
  const s = Buffer.from('12345678901234567890'); for (const [t, c] of [[59, '287082'], [1111111109, '081804'], [1234567890, '005924'], [20000000000, '353130']]) assert.equal(codeAt(s, Math.floor(t / 30)), c);
  assert.equal(stepOf(s, '287 082', 59_000), 1); assert.equal(stepOf(s, '287082', 59_000, 1), null); assert.equal(stepOf(s, '287082', 89_000), 1); assert.equal(stepOf(s, '287082', 120_000), null); for (const bad of ['', null, '28708', 'abcdef', '2870822']) assert.equal(stepOf(s, bad, 59_000), null);
  assert.equal(new Set(paperCodes()).size, 10);
});
test('the QR code holds the longest address there can be', () => { const a = address(Buffer.alloc(20, 255), 'x'.repeat(80)); assert.ok(a.length <= 134); const m = qr(a); assert.equal(m.length, 41); assert.ok(m.every(r => r.length === 41 && r.every(v => typeof v === 'boolean'))); assert.throws(() => qr('x'.repeat(135))); });
test('once it is on, the password alone does not sign in, and a code works once', async () => {
  const other = (await login('Ann')).token, wrong = await call('POST', 'second/start', { password: 'not the password' }, other); assert.equal(wrong.status, 403);
  const { t, secret } = await setUp('Ann'); assert.equal((await call('GET', 'me', null, other)).status, 401); assert.equal((await call('GET', 'me', null, t)).status, 200);
  assert.equal((await login('Ann')).code, 'code-needed'); assert.equal((await login('Ann', { password: 'wrong password' })).code, 'wrong-password');
  const c = code(secret); assert.ok((await login('Ann', { code: c })).token); assert.equal((await login('Ann', { code: c })).code, 'wrong-code'); later();
  /* (two at the same moment: one of them) */
  const two = await Promise.all([login('Ann', { code: code(secret) }), login('Ann', { code: code(secret) })]); assert.equal(two.filter(r => r.token).length, 1);
});
test('a code on paper works once; taking it off needs a code', async () => {
  const { t, secret, codes } = await setUp('Ben'); assert.ok((await login('Ben', { code: codes[3].toLowerCase().replace('-', ' ') })).token); assert.equal((await login('Ben', { code: codes[3] })).code, 'wrong-code');
  assert.equal((await call('GET', 'second', null, t)).left, 9); assert.equal((await call('POST', 'second/off', { code: '000000' }, t)).status, 403); assert.equal((await call('GET', 'second', null, t)).on, true);
  assert.equal((await call('POST', 'second/off', { code: code(secret) }, t)).status, 200); assert.ok((await login('Ben')).token);
});
test('wrong codes are counted for the account, wherever they come from', async () => {
  const { secret } = await setUp('Cat'); let n = 0; const u = store.users().find(x => x.name === 'Cat');
  const tries = { m: 0, check(k) { assert.equal(k, u.id); if (this.m >= 10) throw new Error('wait'); }, miss() { this.m++; n++; }, clear() { this.m = 0; } };
  for (let i = 0; i < 10; i++) await assert.rejects(store.login('Cat', PASS, '000000', tries), /wrong/); await assert.rejects(store.login('Cat', PASS, code(secret), tries), /wait/); assert.equal(n, 10);
});
test('an admin takes it off for someone else, not for themselves; it is on record', async () => {
  const { t: root } = await setUp('Root'), { t: dan } = await setUp('Dan'), id = n => store.users().find(u => u.name === n).id;
  assert.equal((await call('PATCH', `users/${id('Dan')}`, { second: false }, dan)).status, 403); assert.equal((await call('PATCH', `users/${id('Root')}`, { second: false }, root)).status, 400); assert.equal((await call('PATCH', `users/${id('Dan')}`, { second: true }, root)).status, 400);
  assert.equal((await call('PATCH', `users/${id('Dan')}`, { second: false }, root)).status, 200); assert.equal((await call('GET', 'me', null, dan)).status, 401); assert.ok((await login('Dan')).token);
  const { log } = await call('GET', 'log?changes=1', null, root); assert.ok(log.some(l => /second step taken off/.test(l.about ?? ''))); assert.ok(log.some(l => l.what === 'second step on'));
});
test('the secret is not in the database as it is, and a new master key keeps it', async () => {
  await store.login('Eve', PASS); const { secret, codes } = await setUp('Eve'), raw = Buffer.concat([readFileSync(join(dir, 'rights.db')), readFileSync(join(dir, 'rights.db-wal'))]);
  for (const x of [un32(secret), secret, un32(secret).toString('base64'), codes[0], codes[0].replace('-', '')]) assert.ok(!raw.includes(x));
  store.newMasterKey(); assert.ok((await login('Eve', { code: code(secret) })).token); later(); await store.resetPassword('Eve', `${PASS}2`); assert.ok((await login('Eve', { password: `${PASS}2` })).token);
});
test('a server that asks for it lets nothing else be done before it is set up', async () => {
  shut(); await open('admins'); const r = await login('Dan'); assert.equal(r.setUp, undefined); assert.equal((await call('GET', 'log', null, r.token)).code, 'admin-only');
  shut(); await open('all'); const d = await login('Dan'); assert.equal(d.setUp, true); for (const [m, p, b] of [['GET', 'docs'], ['GET', 'devices'], ['POST', 'password', { old: PASS, password: PASS }], ['POST', 'docs/00000000-0000-0000-0000-000000000000/open', { device: {} }]]) assert.equal((await call(m, p, b, d.token)).code, 'code-setup');
  assert.equal((await call('GET', 'second', null, d.token)).must, true); const { secret } = await call('POST', 'second/start', { password: PASS }, d.token); assert.equal((await call('POST', 'second/confirm', { code: '12' }, d.token)).code, 'wrong-code');
  assert.equal((await call('POST', 'second/confirm', { code: code(secret) }, d.token)).codes.length, 10); assert.equal((await call('GET', 'devices', null, d.token)).status, 200);
});
