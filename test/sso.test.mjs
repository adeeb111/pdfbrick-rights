/* Signing in with a company account, against a stand-in provider that signs as the real ones do, and cheats when told. */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { openStore } from '../src/store.mjs';
import { rightsServer } from '../src/server.mjs';
import { sso, ssoSettings } from '../src/sso.mjs';

const pair = () => generateKeyPairSync('rsa', { modulusLength: 2048 }), good = pair(), other = pair(), b64 = v => Buffer.from(typeof v === 'string' ? v : JSON.stringify(v)).toString('base64url');
let who = { sub: 'person-1', preferred_username: 'Dana' }, cheat = {}, provider, issuer, asked, dir, store, server, base, by = good, kid = 'k1', clock = 0;
const now = () => Date.now() + clock;
before(async () => {
  provider = createServer(async (req, res) => {
    const u = new URL(req.url, issuer), out = v => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(v)); };
    if (u.pathname.endsWith('openid-configuration')) return out({ issuer, authorization_endpoint: `${issuer}/auth`, token_endpoint: `${issuer}/token`, jwks_uri: `${issuer}/keys` });
    if (u.pathname === '/keys') return out({ keys: [{ ...by.publicKey.export({ format: 'jwk' }), kid, use: 'sig' }] });
    let body = ''; for await (const c of req) body += c; const f = new URLSearchParams(body);
    /* (the code is only given to the one who began: PKCE, as a real provider checks it) */
    if (f.get('client_secret') !== 'test-secret' || createHash('sha256').update(f.get('code_verifier')).digest('base64url') !== asked.get('code_challenge') || f.get('redirect_uri') !== asked.get('redirect_uri')) { res.statusCode = 400; return out({}); }
    const t = Math.floor(now() / 1000), h = b64({ alg: 'RS256', kid, ...cheat.head }), c = b64({ iss: issuer, aud: 'rights', iat: t, exp: t + 300, nonce: asked.get('nonce'), ...who, ...cheat.claims });
    out({ id_token: `${h}.${c}.${cheat.bare ? '' : sign('sha256', Buffer.from(`${h}.${c}`), (cheat.by ?? by).privateKey).toString('base64url')}` });
  });
  await new Promise(r => provider.listen(0, '127.0.0.1', r)); issuer = `http://127.0.0.1:${provider.address().port}`;
  dir = mkdtempSync(join(tmpdir(), 'rights-')); store = openStore(dir, now); await store.addUser('test', { name: 'Root', password: 'test-only-password', role: 'admin' });
  const late = {}; server = rightsServer(store, { company: new Proxy({}, { get: (_, k) => late.c[k] }), now }); await new Promise(r => server.listen(0, '127.0.0.1', r)); base = `http://127.0.0.1:${server.address().port}`;
  late.c = sso(store, ssoSettings({ RIGHTS_SSO_ISSUER: issuer, RIGHTS_SSO_CLIENT: 'rights', RIGHTS_SSO_SECRET: 'test-secret', RIGHTS_URL: base }), now);
});
after(() => { for (const s of [server, provider]) { s.closeAllConnections(); s.close(); } store.close(); rmSync(dir, { recursive: true, force: true }); });

const post = async (path, body, token) => { const r = await fetch(`${base}/api/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(go.jar && { Cookie: go.jar }), ...(token && { Authorization: `Bearer ${token}` }) }, body: JSON.stringify(body ?? {}) }); return { status: r.status, ...(await r.json()) }; };
async function go(path = '/sso/start', { cookie, state } = {}) {
  const a = await fetch(base + path, { redirect: 'manual' }); if (!a.headers.get('location').startsWith(issuer)) return a.headers.get('location');
  asked = new URL(a.headers.get('location')).searchParams; go.jar = a.headers.get('set-cookie').split(';')[0];
  const url = `${base}/sso/back?code=c&state=${state ?? asked.get('state')}`, r = await fetch(url, { redirect: 'manual', headers: { Cookie: cookie ?? a.headers.get('set-cookie').split(';')[0] } }); go.again = () => fetch(url, { redirect: 'manual', headers: { Cookie: a.headers.get('set-cookie').split(';')[0] } }); return r.headers.get('location');
}
const ticket = l => /#ticket=(.+)$/.exec(l)?.[1];

test('a first visit makes a reader with no access; the next one is the same account; the ticket works once', async () => {
  const l = await go('/sso/start?to=view'); assert.match(l, /^\/view#ticket=/); const s = await post('sso/finish', { ticket: ticket(l) }); assert.equal(s.name, 'Dana'); assert.equal(s.role, 'reader');
  assert.equal((await post('sso/finish', { ticket: ticket(l) })).status, 401); assert.equal((await go.again()).headers.get('location'), '/?said=sso-failed');
  assert.equal((await fetch(`${base}/sso/start?to=view&join=used`, { redirect: 'manual' })).headers.get('location'), '/view?said=join-over');
  who = { ...who, preferred_username: 'Dana Renamed' }; assert.equal((await post('sso/finish', { ticket: ticket(await go()) })).name, 'Dana'); assert.equal(store.users().filter(u => u.company).length, 1);
  assert.equal((await post('login', { name: 'Dana', password: '' })).code, 'wrong-password');
});
test('nothing but the provider\'s own fresh answer for this server is taken', async () => {
  who = { sub: 'person-2', preferred_username: 'Eve' };
  for (const c of [{ by: other }, { bare: true, head: { alg: 'none' } }, { head: { alg: 'HS256' } }, { head: { kid: 'unknown' } }, { claims: { iss: 'https://other.example' } }, { claims: { aud: 'another-app' } }, { claims: { aud: ['rights', 'another-app'] } }, { claims: { azp: 'another-app' } }, { claims: { exp: 1 } }, { claims: { iat: Date.now() / 1000 + 9999 } }, { claims: { nonce: 'x' } }, { claims: { nonce: undefined } }, { claims: { sub: '' } }]) { cheat = c; assert.equal(await go(), '/?said=sso-failed', JSON.stringify({ ...c, by: !!c.by })); }
  cheat = {}; assert.equal(await go('/sso/start', { cookie: 'rights-sso=' + 'A'.repeat(43) }), '/?said=sso-failed'); assert.equal(await go('/sso/start', { cookie: '' }), '/?said=sso-failed'); assert.equal(await go('/sso/start', { state: 'x' }), '/?said=sso-failed');
  assert.ok(!store.users().some(u => u.name === 'Eve'));
});
test('a company account never takes over an account that is there, and one turned off stays out', async () => {
  who = { sub: 'person-3', preferred_username: 'root' }; assert.equal(await go(), '/?said=name-taken');
  who = { sub: 'person-1', preferred_username: 'Dana' }; const me = { name: 'Root' }, dana = store.users().find(u => u.name === 'Dana'), t = (await post('sso/finish', { ticket: ticket(await go()) })).token;
  await store.changeUser(me, dana.id, { active: false }); assert.equal((await fetch(`${base}/api/me`, { headers: { Authorization: `Bearer ${t}` } })).status, 401); assert.equal(await go(), '/?said=account-off'); await store.changeUser(me, dana.id, { active: true });
  await assert.rejects(store.changeUser(me, dana.id, { password: 'another-password' }), /company account/);
});
test('PDFBrick gets its session only after yes to the same code, once, and only the one that asked', async () => {
  const a = await post('sso/app', { label: 'DESK\u202e' }), wait = ask => post('sso/wait', { id: a.id, ask }); assert.match(a.code, /^[2-9A-Z]{4}-[2-9A-Z]{4}$/); assert.equal((await wait(a.ask)).waiting, true);
  const l = await go(new URL(a.url).pathname + new URL(a.url).search); assert.match(l, /^\/sso#ticket=/); const k = ticket(l);
  assert.equal((await post('sso/finish', { ticket: k })).status, 401); const q = await post('sso/asked', { ticket: k }); assert.deepEqual([q.code, q.label, q.name], [a.code, 'DESK', 'Dana']); assert.equal((await wait(a.ask)).waiting, true);
  await post('sso/answer', { ticket: k, yes: true }); assert.equal((await wait('wrong')).status, 401); assert.equal((await wait(a.ask)).name, 'Dana'); assert.equal((await wait(a.ask)).status, 401);
  const b = await post('sso/app', {}), k2 = ticket(await go(`/sso/start?app=${b.id}`)); await post('sso/answer', { ticket: k2, yes: false }); assert.equal((await post('sso/wait', { id: b.id, ask: b.ask })).code, 'sso-failed');
  const c = await post('sso/app', {}); clock += 601_000; assert.equal((await post('sso/wait', { id: c.id, ask: c.ask })).status, 401); assert.equal(await go(`/sso/start?app=${c.id}`), '/?said=sso-failed');
});
test('new keys at the provider are taken up; settings that would let anyone in are refused', async () => {
  by = other; kid = 'k2'; clock += 120_000; assert.match(await go(), /ticket=/);
  const ok = { RIGHTS_SSO_ISSUER: 'https://login.example/tenant/v2.0', RIGHTS_SSO_CLIENT: 'x', RIGHTS_URL: 'https://rights.example' }; assert.equal(ssoSettings({}), null); assert.equal(ssoSettings(ok).origin, 'https://rights.example');
  for (const bad of [{ RIGHTS_SSO_ISSUER: 'https://login.example/common/v2.0' }, { RIGHTS_SSO_ISSUER: 'http://login.example' }, { RIGHTS_SSO_CLIENT: '' }, { RIGHTS_URL: undefined }, { RIGHTS_URL: 'http://rights.example' }, { RIGHTS_SSO_NEW: 'admin' }]) assert.throws(() => ssoSettings({ ...ok, ...bad }));
  const closed = sso(store, { ...ssoSettings(ok), grow: false }, now); assert.ok(closed); await assert.rejects(store.ssoUser('x y', 'New', false), /no account/);
});
test('a ticket sent to someone else is of no use', async () => {
  who = { sub: 'person-1', preferred_username: 'Dana' }; const k = ticket(await go()), jar = go.jar;
  go.jar = ''; assert.equal((await post('sso/finish', { ticket: k })).status, 401); go.jar = `rights-sso=${'A'.repeat(43)}`; assert.equal((await post('sso/finish', { ticket: k })).status, 401); go.jar = jar; assert.equal((await post('sso/finish', { ticket: k })).name, 'Dana');
});
test('an account that is there moves to the company sign-in only by the link an admin made for it, once', async () => {
  const me = { name: 'Root' }; const lee = await store.addUser('Root', { name: 'Lee', password: 'test-only-password', role: 'author' }); who = { sub: 'person-lee', preferred_username: 'Lee' }; assert.equal(await go(), '/?said=name-taken');
  const root = (await post('login', { name: 'Root', password: 'test-only-password' })).token, dana = (await post('sso/finish', { ticket: ticket(await (who = { sub: 'person-1' }, go())) })).token;
  assert.equal((await post(`users/${lee.id}/company`, {}, dana)).status, 403); const { url } = await post(`users/${lee.id}/company`, {}, root), path = url.slice(new URL(url).origin.length);
  who = { sub: 'person-1' }; assert.equal(await go(path), '/?said=joined-elsewhere');
  who = { sub: 'person-lee', preferred_username: 'Lee' }; const s = await post('sso/finish', { ticket: ticket(await go(path)) }); assert.deepEqual([s.name, s.role], ['Lee', 'author']);
  assert.equal(await go(path), '/?said=join-over'); assert.match(await go(), /ticket=/); assert.equal((await post('login', { name: 'Lee', password: 'test-only-password' })).code, 'wrong-password'); assert.throws(() => store.joinCode(me, lee.id), /already/);
});
test('a company name that is long, empty or has hidden letters still gives a usable one; none at all is said', async () => {
  const named = async (sub, c) => { who = { sub, ...c }; const l = await go('/sso/start?to=view'); return ticket(l) ? (await post('sso/finish', { ticket: ticket(l) })).name : l; };
  assert.equal(await named('n1', { preferred_username: '', name: 'Kim Example' }), 'Kim Example'); assert.equal(await named('n2', { preferred_username: 'k'.repeat(90) }), 'k'.repeat(80)); assert.equal(await named('n3', { preferred_username: 'Jo\u200b\u3164' }), 'Jo');
  assert.equal(await named('n4', { preferred_username: 'this computer' }), '/view?said=no-name'); assert.equal(await named('n5', { preferred_username: '\u200b' }), '/view?said=no-name'); assert.equal(await named('n6', { preferred_username: 'Root\u3164' }), '/view?said=name-taken');
});
test('someone who starts thousands of sign-ins keeps nobody else out', async () => {
  const c = sso(store, ssoSettings({ RIGHTS_SSO_ISSUER: issuer, RIGHTS_SSO_CLIENT: 'rights', RIGHTS_URL: base }), now), a = c.app('Desk', 'x'); for (let i = 0; i < 5000; i++) c.app('flood', 'y');
  assert.deepEqual(c.wait(a.id, a.ask), { waiting: true });
});
