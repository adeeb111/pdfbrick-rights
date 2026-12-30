/* Company sign-in against a real Keycloak (started by .github/workflows/tests.yml with realm.json), the way a browser does
   it: its sign-in page is filled in and every redirect followed. Run: node test/real/keycloak.mjs [http://127.0.0.1:8080] */
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { openStore } from '../../src/store.mjs';
import { rightsServer } from '../../src/server.mjs';
import { sso, ssoSettings } from '../../src/sso.mjs';

const KC = process.argv[2] ?? 'http://127.0.0.1:8080', BASE = 'http://127.0.0.1:8750', PASS = 'test-only-password';
let ahead = 0; const now = () => Date.now() + ahead;
const dir = mkdtempSync(join(tmpdir(), 'rights-kc-')), store = openStore(dir, now);
await store.addUser('test', { name: 'Root', password: PASS, role: 'admin' }); await store.addUser('test', { name: 'Olga', password: PASS, role: 'author' });
const server = rightsServer(store, { now, company: sso(store, ssoSettings({ RIGHTS_SSO_ISSUER: `${KC}/realms/test`, RIGHTS_SSO_CLIENT: 'rights', RIGHTS_SSO_SECRET: 'test-only-secret', RIGHTS_URL: BASE }), now) });
await new Promise(r => server.listen(8750, '127.0.0.1', r));

/** A browser as far as this needs one: it keeps cookies for each address and follows redirects by hand. */
function browser() {
  const jar = new Map();
  const send = async (url, init = {}) => {
    const at = new URL(url).origin, mine = jar.get(at) ?? new Map(), r = await fetch(url, { redirect: 'manual', ...init, headers: { ...init.headers, ...(mine.size && { Cookie: [...mine].map(([k, v]) => `${k}=${v}`).join('; ') }) } });
    for (const c of r.headers.getSetCookie()) { const [, k, v] = /^([^=]+)=([^;]*)/.exec(c); if (/max-age=0/i.test(c)) mine.delete(k); else mine.set(k, v); } jar.set(at, mine); return r;
  };
  return {
    api: async (path, body, token) => { const r = await send(`${BASE}/api/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) }, body: JSON.stringify(body) }); return { status: r.status, ...(await r.json()) }; },
    /** Signs in; the address it ends at on this server, or null when Keycloak did not let the person in. */
    async signIn(start, name, password = PASS) {
      let r = await send(start.startsWith('http') ? start : BASE + start);
      for (let i = 0; i < 10; i++) {
        const to = r.headers.get('location'); if (!to) { const form = /<form[^>]*id="kc-form-login"[^>]*action="([^"]+)"/.exec(await r.text())?.[1]; assert.ok(form, 'the sign-in page of Keycloak');
          r = await send(form.replaceAll('&amp;', '&'), { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ username: name, password }) });
          if (!r.headers.get('location')) return null; continue; }
        if (to.startsWith('/')) return to; r = await send(to);
      }
      throw new Error('too many redirects');
    },
  };
}
const ticket = l => /#ticket=([\w-]{43})$/.exec(l ?? '')?.[1];
const check = async (name, work) => { await work(); console.log(`ok  ${name}`); };
try {
  let danaId;
  await check('a first visit makes a reader, a second one is the same account', async () => {
    for (let i = 0; i < 2; i++) { const b = browser(), t = ticket(await b.signIn('/sso/start', 'dana')); assert.ok(t); const s = await b.api('sso/finish', { ticket: t }); assert.equal(s.status, 200); assert.equal(s.name, 'dana'); assert.equal(s.role, 'reader'); }
    const all = store.users().filter(u => u.name === 'dana'); assert.equal(all.length, 1); danaId = all[0].id;
  });
  await check('a wrong password does not get past Keycloak', async () => { assert.equal(await browser().signIn('/sso/start', 'dana', 'wrong'), null); });
  await check('PDFBrick signs in through the browser and opens a document given to the person', async () => {
    const root = { ...store.users().find(u => u.name === 'Root') }, key = randomBytes(32).toString('base64'), { id } = store.addDoc(root, { title: 'Plan', key, people: [{ name: 'dana', rights: ['print'] }] });
    const app = browser(), b = browser(), a = await app.api('sso/app', { label: 'Desk' }); assert.equal((await app.api('sso/wait', a)).waiting, true);
    const l = await b.signIn(a.url, 'dana'); assert.match(l, /^\/sso#/); const t = ticket(l); assert.equal((await b.api('sso/asked', { ticket: t })).code, a.code); assert.equal((await b.api('sso/answer', { ticket: t, yes: true })).status, 200);
    const s = await app.api('sso/wait', a); assert.equal(s.name, 'dana'); assert.equal((await app.api(`docs/${id}/open`, { device: { id: 'device-of-the-test-01' } }, s.token)).key, key);
  });
  await check('an account that was there is joined by its link, and keeps its role', async () => {
    const root = { ...store.users().find(u => u.name === 'Root') }, olga = store.users().find(u => u.name === 'Olga'), b = browser();
    const s = await b.api('sso/finish', { ticket: ticket(await b.signIn(`/sso/start?join=${store.joinCode(root, olga.id)}`, 'omar')) }); assert.equal(s.name, 'Olga'); assert.equal(s.role, 'author');
  });
  await check('a new signing key at Keycloak is taken up', async () => {
    const form = o => ({ method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(o) });
    const { access_token: t } = await (await fetch(`${KC}/realms/master/protocol/openid-connect/token`, form({ grant_type: 'password', client_id: 'admin-cli', username: 'admin', password: 'admin' }))).json(), h = { Authorization: `Bearer ${t}`, 'Content-Type': 'application/json' };
    const { id } = await (await fetch(`${KC}/admin/realms/test`, { headers: h })).json(), keys = async () => (await (await fetch(`${KC}/realms/test/protocol/openid-connect/certs`)).json()).keys.length, was = await keys();
    const r = await fetch(`${KC}/admin/realms/test/components`, { method: 'POST', headers: h, body: JSON.stringify({ name: 'newer', providerId: 'rsa-generated', providerType: 'org.keycloak.keys.KeyProvider', parentId: id, config: { priority: ['999'], active: ['true'], enabled: ['true'], algorithm: ['RS256'] } }) }); assert.equal(r.status, 201); assert.ok(await keys() > was);
    ahead += 61_000; const b = browser(), s = await b.api('sso/finish', { ticket: ticket(await b.signIn('/sso/start', 'dana')) }); assert.equal(s.name, 'dana');
    /* and one turned off at the company cannot sign in here any more */
    const [u] = await (await fetch(`${KC}/admin/realms/test/users?username=dana&exact=true`, { headers: h })).json(); assert.equal((await fetch(`${KC}/admin/realms/test/users/${u.id}`, { method: 'PUT', headers: h, body: JSON.stringify({ ...u, enabled: false }) })).status, 204);
    assert.equal(await browser().signIn('/sso/start', 'dana'), null);
  });
  assert.ok(danaId);
} finally { server.closeAllConnections(); server.close(); store.close(); rmSync(dir, { recursive: true, force: true }); }
