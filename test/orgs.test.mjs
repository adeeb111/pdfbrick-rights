/* Several organizations on one server: the same people's names in two of them, and an attempt at every way across. */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, request } from 'node:http';
import { request as secure } from 'node:https';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { codeAt } from '../src/codes.mjs';
import { openStore } from '../src/store.mjs';
import { backup } from '../src/backup.mjs';
import { renewedCertificate } from '../src/upkeep.mjs';
import { addOrg, askedFor, backupOne, changeOrg, cleanHost, dailyForAll, firstOrg, folderOf, listed, orgsOf, settingsOf, several } from '../src/orgs.mjs';

const PASS = 'test-only-password', PHRASE = 'a long test passphrase', DAY = 86_400_000, key = randomBytes(32).toString('base64'), SCHOOL = 'rights.school.example', CLUB = 'rights.club.example';
const PEOPLE = [['Ann Field', 'author'], ['Ben', 'reader'], ['Eve', 'reader']], DEVICE = { id: 'device-of-the-test-01', label: 'Desk' };
let clock = Date.now(), dir, root, hub, port, provider, asked; const now = () => clock, T = { [SCHOOL]: {}, [CLUB]: {} }, L = {};
const folder = async work => { const d = mkdtempSync(join(tmpdir(), 'rights-o-')); try { return await work(d); } finally { rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } };
const quiet = async work => { const was = [console.log, console.error], said = []; console.log = console.error = (...a) => { said.push(a.join(' ')); }; try { await work(said); } finally { [console.log, console.error] = was; } return said; };
/** One request with exactly these headers: fetch does not let the Host be chosen. */
const ask = (host, method, path, { body, token, headers = {}, raw, on = port } = {}) => new Promise((yes, no) => {
  const data = raw ?? (body === undefined ? undefined : JSON.stringify(body));
  const r = request({ port: on, host: '127.0.0.1', method, path, agent: false, timeout: 20_000, headers: { Host: host, ...(token && { Authorization: `Bearer ${token}` }), ...(data !== undefined && { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) }), ...headers } }, res => {
    const parts = []; res.on('data', c => parts.push(c)); res.on('error', no); res.on('end', () => { const bytes = Buffer.concat(parts); let v = {}; try { v = JSON.parse(bytes); } catch { /* a page or a file */ } yes({ ...v, status: res.statusCode, headers: res.headers, bytes }); });
  });
  r.on('error', no); r.on('timeout', () => r.destroy(new Error('late'))); r.end(data);
});
const api = (host, who, method, path, body) => ask(host, method, `/api/${path}`, { body, token: T[host][who] ?? who });
const ok = async (...a) => { const r = await api(...a); assert.equal(r.status, 200, `${a[0]} ${a[2]} ${a[3]}: ${r.message}`); return r; };
const login = (host, name, password = PASS, more = {}) => ask(host, 'POST', '/api/login', { body: { name, password, ...more } });
const other = host => (host === SCHOOL ? CLUB : SCHOOL), BOTH = [SCHOOL, CLUB];
const listen = async (h, on = 0) => { await new Promise(r => h.server.listen(on, '127.0.0.1', r)); return h.server.address().port; };
const finish = h => { h.server.closeAllConnections(); h.server.close(); h.close(); };
const seeded = async (d, name, host, more = {}) => { await addOrg(d, name, host, { name: 'Rosa Lane', password: () => PASS, ...more }); };
const locked = doc => { const head = Buffer.from(JSON.stringify({ v: 1, server: `https://${SCHOOL}`, doc, signKey: 'x' })), n = Buffer.alloc(4); n.writeUInt32BE(head.length); const all = Buffer.concat([Buffer.from('PBRIGHTS1\n'), n, head, randomBytes(512)]); return Buffer.concat([Buffer.from(`%PDF-1.7\n1 0 obj\n<<\n/Type /EmbeddedFile\n/Length ${all.length}\n>>\nstream\n`), all, Buffer.from('\nendstream\nendobj\n%%EOF\n')]); };

const pair = generateKeyPairSync('rsa', { modulusLength: 2048 }), b64 = v => Buffer.from(JSON.stringify(v)).toString('base64url');
before(async () => {
  /* (a stand-in for the company sign-in, the same one for both: even then it must not lead from one to the other) */
  provider = createServer(async (req, res) => {
    const iss = `http://127.0.0.1:${provider.address().port}`, out = v => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(v)); }, path = req.url.split('?')[0];
    if (path.endsWith('openid-configuration')) return out({ issuer: iss, authorization_endpoint: `${iss}/auth`, token_endpoint: `${iss}/token`, jwks_uri: `${iss}/keys` });
    if (path === '/keys') return out({ keys: [{ ...pair.publicKey.export({ format: 'jwk' }), kid: 'k', use: 'sig' }] });
    for await (const c of req) void c; const t = Math.floor(now() / 1000), h = b64({ alg: 'RS256', kid: 'k' }), c = b64({ iss, aud: 'rights', iat: t, exp: t + 300, nonce: asked.get('nonce'), sub: 'person-1', preferred_username: 'Cleo Park' });
    out({ id_token: `${h}.${c}.${sign('sha256', Buffer.from(`${h}.${c}`), pair.privateKey).toString('base64url')}` });
  });
  await new Promise(r => provider.listen(0, '127.0.0.1', r));
  dir = mkdtempSync(join(tmpdir(), 'rights-o-')); root = join(dir, 'data');
  /* the school is an old server that is there already; the club comes after it */
  const s = openStore(root, now); await s.addUser('test', { name: 'Rosa Lane', password: PASS, role: 'admin' }); s.close();
  firstOrg(root, 'school', SCHOOL); await seeded(root, 'club', `${CLUB},club.example:8443`); changeOrg(root, 'club', { title: 'The Club <b>' });
  const own = url => `RIGHTS_URL=${url}\nRIGHTS_SSO_ISSUER=http://127.0.0.1:${provider.address().port}\n# a note\nRIGHTS_SSO_CLIENT="rights"\n`;
  writeFileSync(join(root, 'places', 'club', 'settings'), own(`https://${CLUB}`));
  hub = several(root, { now, proxy: true, env: Object.fromEntries(own(`https://${SCHOOL}`).split('\n').filter(l => l.includes('=')).map(l => l.replaceAll('"', '').split(/=(.*)/).slice(0, 2))) }); port = await listen(hub); await hub.ready;
  for (const host of BOTH) {
    T[host]['Rosa Lane'] = (await login(host, 'Rosa Lane')).token;
    for (const [name, role] of PEOPLE) { await ok(host, 'Rosa Lane', 'POST', 'users', { name, password: PASS, role }); T[host][name] = (await login(host, name)).token; }
    const { id } = await ok(host, 'Ann Field', 'POST', 'docs', { title: `Plan of ${host}`, key, people: [{ name: 'Ben', rights: [], offline: 24 }] });
    await ok(host, 'Rosa Lane', 'POST', 'files', { on: true }); const file = locked(id);
    assert.equal((await ask(host, 'PUT', `/api/docs/${id}/file`, { raw: file, token: T[host]['Ann Field'], headers: { 'Content-Type': 'application/pdf' } })).status, 200);
    L[host] = { id, file, link: (await ok(host, 'Ann Field', 'POST', `docs/${id}/file/links`, { until: clock + 7 * DAY })).secret, helper: (await ok(host, 'Ann Field', 'POST', 'assistants', { name: 'Helper', may: 'look' })).secret, licence: await ok(host, 'Ben', 'POST', `docs/${id}/open`, { device: DEVICE }) };
  }
});
after(() => { if (hub) finish(hub); provider.closeAllConnections(); provider.close(); rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });

test('a session, an assistant key, a link and a licence of one mean nothing at the other', async () => {
  for (const host of BOTH) {
    const at = other(host), mine = L[host];
    for (const name of ['Rosa Lane', 'Ann Field', 'Ben']) for (const path of ['me', 'docs', 'users', 'log', 'status', 'devices', `docs/${mine.id}/log`]) assert.equal((await ask(at, 'GET', `/api/${path}`, { token: T[host][name] })).status, 401, `${name} ${path}`);
    assert.equal((await ask(at, 'POST', `/api/docs/${mine.id}/open`, { token: T[host].Ben, body: { device: DEVICE } })).status, 401);
    assert.equal((await ask(host, 'GET', '/api/assistant/documents', { token: mine.helper })).status !== 401, true); assert.equal((await ask(at, 'GET', '/api/assistant/documents', { token: mine.helper })).status, 401);
    for (const what of ['look', 'get']) { assert.equal((await ask(host, 'POST', `/api/files/link/${what}`, { body: { secret: mine.link } })).status, 200); const r = await ask(at, 'POST', `/api/files/link/${what}`, { body: { secret: mine.link } }); assert.ok(r.status >= 400 && !r.bytes.includes('PBRIGHTS1'), `${what} ${r.status}`); }
    const { licence, signature } = mine.licence; assert.equal((await ask(host, 'POST', '/api/still', { body: { licence, signature } })).status, 200); const r = await ask(at, 'POST', '/api/still', { body: { licence, signature } }); assert.deepEqual([r.status, r.message], [400, 'This is not a licence of this server.']);
  }
  assert.notEqual((await ask(SCHOOL, 'GET', '/api/about')).signKey, (await ask(CLUB, 'GET', '/api/about')).signKey);
});
test('the numbers of the other are not there, for an admin either, and no list, log or count shows it', async () => {
  for (const host of BOTH) {
    const at = other(host), id = L[host].id, theirs = (await ok(host, 'Rosa Lane', 'GET', 'users')).users;
    for (const [method, path, body] of [['POST', `docs/${id}/open`, { device: DEVICE }], ['POST', `docs/${id}/check`, { device: DEVICE }]]) assert.equal((await api(at, 'Ben', method, path, body)).code, 'no-access');
    for (const [method, path, body] of [['PATCH', `docs/${id}`, { watermark: true }], ['POST', `docs/${id}/people`, { name: 'Ben', rights: [] }], ['POST', `docs/${id}/revoke`, { all: true }], ['POST', `docs/${id}/owner`, { name: 'Ann Field' }], ['GET', `docs/${id}/log`], ['GET', `docs/${id}/file/about`], ['DELETE', `docs/${id}/file`]]) assert.equal((await api(at, 'Rosa Lane', method, path, body)).status, 404, path);
    assert.ok((await api(at, 'Rosa Lane', 'GET', `docs/${id}/file`)).status >= 400);
    for (const u of theirs) assert.equal((await api(at, 'Rosa Lane', 'PATCH', `users/${u.id}`, { active: false })).status, 404);
    for (const path of ['docs', 'users', 'groups', 'log', 'status', 'devices', 'files', 'files/mine', 'assistants', 'health/all', 'me']) { const r = await ok(at, 'Rosa Lane', 'GET', path), text = r.bytes.toString(); assert.ok(!text.includes(host) && !text.includes(id), path); for (const u of theirs) assert.ok(!text.includes(u.id), path); }
    assert.equal((await ok(at, 'Rosa Lane', 'GET', 'status')).documents, 1);
  }
});
test('a password, an account turned off and wrong tries count only where they were made', async () => {
  const eve = (await ok(CLUB, 'Rosa Lane', 'GET', 'users')).users.find(u => u.name === 'Eve').id;
  await ok(CLUB, 'Rosa Lane', 'PATCH', `users/${eve}`, { password: 'another-test-password' });
  assert.equal((await login(CLUB, 'Eve')).status, 401); assert.equal((await login(SCHOOL, 'Eve')).status, 200); assert.equal((await login(SCHOOL, 'Eve', 'another-test-password')).status, 401);
  for (let i = 0; i < 6; i++) await login(CLUB, 'Ben', 'wrong-test-password');
  assert.equal((await login(CLUB, 'Ben')).status, 429); assert.equal((await login(SCHOOL, 'Ben')).status, 200);
  for (let i = 0; i < 31; i++) await ask(CLUB, 'POST', '/api/files/link/look', { body: { secret: 'A'.repeat(43) } });
  assert.equal((await ask(CLUB, 'POST', '/api/files/link/look', { body: { secret: L[CLUB].link } })).status, 429); assert.equal((await ask(SCHOOL, 'POST', '/api/files/link/look', { body: { secret: L[SCHOOL].link } })).status, 200);
  await ok(CLUB, 'Rosa Lane', 'PATCH', `users/${eve}`, { active: false }); assert.equal((await api(SCHOOL, 'Eve', 'GET', 'me')).status, 200);
});
test('a phone code and a device belong to one', async () => {
  const decode = s => { let bits = ''; for (const c of s) bits += 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0'); return Buffer.from(bits.match(/.{8}/g).map(b => parseInt(b, 2))); }, secrets = {}, paper = {};
  for (const host of BOTH) { const s = await ok(host, 'Ann Field', 'POST', 'second/start', { password: PASS }); secrets[host] = decode(s.secret); assert.match(s.address, host === CLUB ? /AnnField@club\?/ : /AnnField@school\?/); assert.ok(s.address.length <= 134); paper[host] = await ok(host, 'Ann Field', 'POST', 'second/confirm', { code: codeAt(secrets[host], Math.floor(clock / 30_000)) }); }
  clock += 60_000; const codes = Object.fromEntries(BOTH.map(h => [h, codeAt(secrets[h], Math.floor(clock / 30_000))]));
  assert.equal((await login(SCHOOL, 'Ann Field', PASS, { code: codes[CLUB] })).code, 'wrong-code'); assert.equal((await login(SCHOOL, 'Ann Field', PASS, { code: codes[SCHOOL] })).status, 200); assert.equal((await login(CLUB, 'Ann Field', PASS, { code: codes[CLUB] })).status, 200);
  const list = Object.values(paper[CLUB]).find(Array.isArray); assert.equal(list.length, 10); assert.equal((await login(SCHOOL, 'Ann Field', PASS, { code: list[0] })).code, 'wrong-code'); assert.equal((await login(CLUB, 'Ann Field', PASS, { code: list[0] })).status, 200);
  await ok(CLUB, 'Ben', 'POST', 'devices', { id: DEVICE.id, off: true }); assert.equal((await api(SCHOOL, 'Ben', 'POST', `docs/${L[SCHOOL].id}/open`, { device: DEVICE })).status, 200);
});
test('the company sign-in begun at one is not finished at the other, nor its ticket, link to join or waiting app', async () => {
  const go = async (from, back = from, path = '/sso/start') => {
    const a = await ask(from, 'GET', path); asked = new URL(a.headers.location).searchParams; assert.equal(asked.get('redirect_uri'), `https://${from}/sso/back`); const jar = a.headers['set-cookie'][0].split(';')[0];
    return { jar, to: (await ask(back, 'GET', `/sso/back?code=c&state=${asked.get('state')}`, { headers: { Cookie: jar } })).headers.location };
  };
  assert.equal((await go(SCHOOL, CLUB)).to, '/?said=sso-failed');
  const { jar, to } = await go(SCHOOL), ticket = /#ticket=(.+)$/.exec(to)[1], end = (host, t = ticket) => ask(host, 'POST', '/api/sso/finish', { body: { ticket: t }, headers: { Cookie: jar } });
  assert.equal((await end(CLUB)).status, 401); const s = await end(SCHOOL); assert.equal(s.name, 'Cleo Park'); assert.equal((await ask(CLUB, 'GET', '/api/me', { token: s.token })).status, 401);
  assert.ok(!(await ok(CLUB, 'Rosa Lane', 'GET', 'users')).users.some(u => u.name === 'Cleo Park'));
  const app = await ask(SCHOOL, 'POST', '/api/sso/app', { body: { label: 'Desk' } }); assert.equal(app.status, 200); assert.ok(app.url.startsWith(`https://${SCHOOL}/`));
  assert.equal((await ask(CLUB, 'POST', '/api/sso/wait', { body: { id: app.id, ask: app.ask } })).status, 401); assert.equal((await ask(CLUB, 'GET', `/sso/start?app=${app.id}`)).headers.location, '/?said=sso-failed'); assert.equal((await ask(SCHOOL, 'POST', '/api/sso/wait', { body: { id: app.id, ask: app.ask } })).waiting, true);
  const ben = (await ok(SCHOOL, 'Rosa Lane', 'GET', 'users')).users.find(u => u.name === 'Ben').id, join = new URL((await ok(SCHOOL, 'Rosa Lane', 'POST', `users/${ben}/company`, {})).url); assert.equal(join.host, SCHOOL); assert.equal((await ask(CLUB, 'GET', join.pathname + join.search)).headers.location, '/?said=join-over');
});
test('the host name is compared strictly, and any other gets one answer that names nobody', async () => {
  const none = JSON.stringify({ code: 'not-found', message: 'There is nothing at this address.' });
  for (const host of ['127.0.0.1', `127.0.0.1:${port}`, 'localhost', 'school', `${SCHOOL}.`, `${SCHOOL}:8443`, `${SCHOOL}:80`, `x.${SCHOOL}`, `${SCHOOL}.evil.example`, `${SCHOOL}, ${CLUB}`, `${SCHOOL}@${CLUB}`, `${SCHOOL}/`, 'club.example', '[::1]', '', '__proto__', 'x'.repeat(5000)])
    for (const path of ['/', '/api/about', '/api/me', '/view', '/sso/start', '/logo.svg', '/api/health/all']) { const r = await ask(host, 'GET', path, { token: T[SCHOOL]['Rosa Lane'] }); assert.deepEqual([r.status, r.bytes.toString()], [404, none], `${host.slice(0, 60)} ${path}`); }
  for (const host of [SCHOOL.toUpperCase(), `${SCHOOL}:443`]) assert.equal((await ask(host, 'GET', '/api/about')).org, 'school'); assert.equal((await ask('club.example:8443', 'GET', '/api/about')).org, 'The Club <b>');
  /* (what no normal program sends, written by hand) */
  const raw = text => new Promise((yes, no) => { const c = connect(port, '127.0.0.1', () => c.write(text)); let got = ''; c.setTimeout(10_000, () => c.destroy(new Error('late'))); c.on('data', d => { got += d; }); c.on('error', no); c.on('close', () => yes(got)); });
  const end = 'Connection: close\r\n\r\n';
  for (const text of [`GET /api/about HTTP/1.1\r\nHost: ${SCHOOL}\r\nHost: ${CLUB}\r\n${end}`, `GET /api/about HTTP/1.1\r\nHost: ${SCHOOL}\r\nhost: ${SCHOOL}\r\n${end}`, `GET http://${CLUB}/api/about HTTP/1.1\r\nHost: ${SCHOOL}\r\n${end}`, `GET /api/about HTTP/1.0\r\n${end}`, `GET /api/about HTTP/1.1\r\n${end}`]) { const got = await raw(text); assert.match(got, /^HTTP\/1\.1 40[04]/); assert.ok(!/signKey|school|club/i.test(got), got); }
});
test('X-Forwarded-Host counts only behind a proxy, and only what that proxy wrote', () => {
  const req = (host, sent) => ({ url: '/', rawHeaders: ['Host', host, ...(sent ? ['X-Forwarded-Host', sent] : [])], headers: { host, ...(sent && { 'x-forwarded-host': sent }) } });
  assert.equal(askedFor(req(SCHOOL, CLUB), { https: true, proxy: false }), SCHOOL); assert.equal(askedFor(req('inside:8750', SCHOOL), { https: true, proxy: true }), SCHOOL);
  assert.equal(askedFor(req('inside', `${CLUB}, ${SCHOOL}`), { https: true, proxy: true }), SCHOOL); assert.equal(askedFor(req(SCHOOL, `${CLUB},`), { https: true, proxy: true }), '');
  assert.equal(askedFor(req(`${SCHOOL}:80`), { https: true, proxy: true }), `${SCHOOL}:80`); assert.equal(askedFor(req(`${SCHOOL}:80`), { https: false }), SCHOOL);
});
test('each has its own name on the page, as text, and a server with one says nothing of it', async () => {
  assert.equal((await ask(SCHOOL, 'GET', '/api/about')).org, 'school'); assert.equal((await ask(CLUB, 'GET', '/api/about')).org, 'The Club <b>');
  const src = readFileSync(new URL('../page/admin.js', import.meta.url), 'utf8'); assert.match(src, /title: org \?\? 'PDFBrick Rights'/); assert.match(src, /strong'\)\.textContent = org/);
  await folder(async d => { const { rightsServer } = await import('../src/server.mjs'), s = openStore(d), v = rightsServer(s, {}); await new Promise(r => v.listen(0, '127.0.0.1', r)); try { const a = await ask('any.example', 'GET', '/api/about', { on: v.address().port }); assert.equal(a.status, 200); assert.ok(!('org' in a)); } finally { v.closeAllConnections(); v.close(); s.close(); } });
});
test('one that cannot start leaves the others alone, is told without a name, and comes back once repaired', () => folder(async d => {
  for (const n of ['one', 'two', 'three', 'four']) await seeded(d, n, `${n}.example`);
  const at = n => folderOf(d, { name: n }); renameSync(join(at('two'), 'keys.json'), join(d, 'kept')); writeFileSync(join(at('three'), 'rights.db'), 'this is no database at all, only words '.repeat(200)); for (const f of ['rights.db-wal', 'rights.db-shm']) rmSync(join(at('three'), f), { force: true });
  rmSync(at('four'), { recursive: true }); cpSync(at('one'), at('four'), { recursive: true });
  let h, p; const said = await quiet(async () => { h = several(d, { now }); p = await listen(h); await h.ready; }); try {
    for (const [n, why] of [['two', /keys\.json is missing/], ['three', /not a database/], ['four', /keys of one/]]) assert.ok(said.some(l => l.includes(`${n} is out of order`) && why.test(l)), said.join('\n'));
    await quiet(async () => {
      for (const n of ['two', 'three', 'four']) for (const path of ['/', '/api/about', '/api/health', '/api/me']) { const r = await ask(`${n}.example`, 'GET', path, { on: p }); assert.equal(r.status, 503, `${n} ${path}`); assert.match(r.message, /out of order/); }
      assert.equal((await ask('one.example', 'GET', '/api/health', { on: p })).status, 200); assert.equal((await ask('one.example', 'POST', '/api/login', { on: p, body: { name: 'Rosa Lane', password: PASS } })).status, 200);
      let all = await ask('127.0.0.1', 'GET', '/api/health', { on: p }); assert.equal(all.status, 503); assert.ok(!/one|two|three|four/.test(all.message.replace('Something', '')), all.message);
      renameSync(join(d, 'kept'), join(at('two'), 'keys.json')); clock += 31_000; assert.equal((await ask('two.example', 'GET', '/api/health', { on: p })).status, 200);
      changeOrg(d, 'three', { off: true }); changeOrg(d, 'four', { off: true }); h.look(); clock += 11_000; all = await ask('127.0.0.1', 'GET', '/api/health', { on: p }); assert.equal(all.status, 200);
      assert.equal((await ask('three.example', 'GET', '/api/about', { on: p })).status, 404);
    });
  } finally { finish(h); }
}));
test('they are opened when asked for and closed when idle; one switched off stops at once and keeps its data; the running server takes up changes', () => folder(async d => {
  for (const n of ['one', 'two']) await seeded(d, n, `${n}.example`);
  const h = several(d, { now, every: 3_600_000 }), p = await listen(h), t = async (n, password = PASS) => ask(`${n}.example`, 'POST', '/api/login', { on: p, body: { name: 'Rosa Lane', password } });
  try {
    await h.ready; assert.deepEqual(h.open(), []); const { token } = await t('one'); assert.deepEqual(h.open(), ['one']); clock += 3_700_000; h.look(); assert.deepEqual(h.open(), []);
    assert.equal((await ask('one.example', 'GET', '/api/me', { on: p, token })).status, 200);
    /* (a request that is only half here ends too) */
    const half = new Promise(done => { const c = connect(p, '127.0.0.1', () => c.write('POST /api/login HTTP/1.1\r\nHost: one.example\r\nContent-Type: application/json\r\nContent-Length: 50\r\n\r\n{')); c.on('close', done); c.on('error', () => {}); }); await new Promise(r => setTimeout(r, 200));
    await quiet(async () => { changeOrg(d, 'one', { off: true }); h.look(); await half; });
    assert.equal((await ask('one.example', 'GET', '/api/me', { on: p, token })).status, 404); assert.equal((await t('two')).status, 200); assert.ok(existsSync(join(d, 'places', 'one', 'rights.db')));
    for (let i = 0; h.open().includes('one') && i < 100; i++) await new Promise(r => setTimeout(r, 20));
    await quiet(async () => { changeOrg(d, 'one', { off: false }); await seeded(d, 'three', 'three.example'); h.look(); }); assert.equal((await ask('one.example', 'GET', '/api/me', { on: p, token })).status, 200); assert.equal((await t('three')).status, 200);
    /* (a list that is damaged while it runs changes nothing) */
    const said = await quiet(async () => { writeFileSync(join(d, 'organizations.json'), '{'); h.look(); h.look(); }); assert.equal(said.filter(l => /stays as it was/.test(l)).length, 1); assert.equal((await t('two')).status, 200);
  } finally { finish(h); }
}));
test('one that is flooded says it is busy while the other answers', () => folder(async d => {
  for (const n of ['one', 'two']) await seeded(d, n, `${n}.example`);
  const h = several(d, { now }), p = await listen(h), held = []; await h.ready;
  try {
    for (let i = 0; i < 200; i++) held.push(await new Promise((yes, no) => { const c = connect(p, '127.0.0.1', () => c.write('POST /api/login HTTP/1.1\r\nHost: one.example\r\nContent-Type: application/json\r\nContent-Length: 50\r\n\r\n{', () => yes(c))); c.on('error', no); }));
    for (let i = 0; i < 50 && (await ask('one.example', 'GET', '/api/about', { on: p })).status !== 503; i++) await new Promise(r => setTimeout(r, 20));
    assert.equal((await ask('one.example', 'GET', '/api/about', { on: p })).code, 'busy'); assert.equal((await ask('two.example', 'POST', '/api/login', { on: p, body: { name: 'Rosa Lane', password: PASS } })).status, 200);
  } finally { await quiet(async () => { for (const c of held) { c.removeAllListeners('error'); c.on('error', () => {}); c.destroy(); } finish(h); await new Promise(r => setTimeout(r, 300)); }); }
}));
test('names and host names that lead elsewhere, are taken, or are not plain are refused, and nothing is left behind', () => folder(async d => {
  await seeded(d, 'one', 'one.example');
  for (const n of ['', '..', '../x', 'A', 'a b', 'a.b', 'con', 'x'.repeat(41), '-a']) await assert.rejects(addOrg(d, n, 'x.example'), /short name/, n); await assert.rejects(addOrg(d, 'one', 'x.example'), /already/);
  for (const h of ['', 'https://x.example', 'x.example/', 'x.example.', 'a b', '*.example', 'u@x.example', '127.1', '1', 'x.example:99999']) await assert.rejects(addOrg(d, 'two', h), /host name/, h); await assert.rejects(addOrg(d, 'two', 'ONE.example'), /belongs to one/);
  assert.deepEqual(['Rights.Example', 'x.example:443', 'x.example:8443', '192.168.1.5:8750', '[::1]:8750', 'bücher.example'].map(cleanHost), ['rights.example', 'x.example', 'x.example:8443', '192.168.1.5:8750', '[::1]:8750', 'xn--bcher-kva.example']);
  await assert.rejects(addOrg(d, 'two', 'two.example', { name: 'Rosa Lane', password: () => 'short' }), /10 to 200/); assert.deepEqual(readdirSync(join(d, 'places')), ['one']); assert.equal(orgsOf(d).length, 1);
  let asks = 0; await assert.rejects(addOrg(d, 'two', 'one.example', { name: 'Ben', password: () => { asks++; return PASS; } })); assert.equal(asks, 0);
  for (let i = 1; i < 50; i++) await addOrg(d, `n${i}`, `n${i}.example`); await assert.rejects(addOrg(d, 'more', 'more.example'), /50/);
  rmSync(join(d, 'organizations.json')); assert.throws(() => orgsOf(d), /missing/);
  await folder(async e => { const s = openStore(e); s.close(); assert.equal(orgsOf(e), null); await assert.rejects(addOrg(e, 'club', 'club.example'), /first-org/); firstOrg(e, 'school', 'school.example'); assert.throws(() => firstOrg(e, 'x', 'x.example'), /name already/); });
}));
test('the company sign-in of the first is never that of another, and one that leads elsewhere is not started', () => folder(async d => {
  await seeded(d, 'one', 'one.example'); const env = { RIGHTS_SSO_ISSUER: 'https://id.example', RIGHTS_SSO_CLIENT: 'c', RIGHTS_URL: 'https://first.example', RIGHTS_SECOND_STEP: 'admins' }, o = orgsOf(d)[0];
  assert.equal(settingsOf(d, { first: true }, env), env); assert.equal(settingsOf(d, o, env).RIGHTS_SSO_ISSUER, undefined); assert.equal(settingsOf(d, o, env).RIGHTS_SECOND_STEP, 'admins');
  const file = join(d, 'places', 'one', 'settings'); writeFileSync(file, 'RIGHTS_DATA=/elsewhere'); assert.throws(() => settingsOf(d, o, env), /not known/);
  writeFileSync(file, 'RIGHTS_SSO_ISSUER=https://id.example\nRIGHTS_SSO_CLIENT=c\nRIGHTS_URL=https://two.example\n'); let h; const said = await quiet(async () => { h = several(d, { now }); await h.ready; }); h.close(); assert.ok(said.some(l => /RIGHTS_URL is not one of its host names/.test(l)), said.join());
}));
test('backups: each in its own folder, the oldest of one never those of another, one that fails stops no other', () => folder(async d => {
  const data = join(d, 'data'), to = join(d, 'b'), pass = join(d, 'pass'), env = { RIGHTS_BACKUP_DIR: to, RIGHTS_BACKUP_PASSFILE: pass, RIGHTS_BACKUP_KEEP: '2' }; writeFileSync(pass, PHRASE);
  let t = Date.UTC(2030, 0, 1); const s = openStore(data, () => t); s.close(); firstOrg(data, 'one', 'one.example'); for (const n of ['two', 'three']) await seeded(data, n, `${n}.example`); const all = orgsOf(data);
  assert.throws(() => backupOne(data, all[1], env, () => t), /not there/); mkdirSync(to);
  for (let i = 0; i < 3; i++) { t += DAY; for (const o of i < 2 ? all : all.slice(0, 2)) backupOne(data, o, env, () => t); }
  const baks = f => readdirSync(f).filter(x => x.endsWith('.bak')).length; assert.deepEqual([baks(to), baks(join(to, 'two')), baks(join(to, 'three'))], [2, 2, 2]);
  const ran = []; writeFileSync(join(folderOf(data, all[1]), 'rights.db'), 'words '.repeat(1000)); t += DAY; changeOrg(data, 'three', { title: 'Third' });
  const said = await quiet(async () => { const y = dailyForAll(data, { now: () => t, run: async n => { ran.push(n); if (n === 'one') throw new Error('disk full'); return 'done'; } }); for (let i = 0; i < 100 && ran.length < 2; i++) await new Promise(r => setTimeout(r, 10)); await y.look(); y.stop(); });
  assert.deepEqual([...new Set(ran)], ['one', 'three']); assert.ok(said.some(l => /backup of one failed: disk full/.test(l))); assert.ok(said.some(l => /backup of two failed/.test(l))); assert.match(listed(data).join('\n'), /two: on, two\.example\n  out of order/); assert.match(listed(data).join('\n'), /three \(Third\)/);
}));
const CLI = fileURLToPath(new URL('../rights.mjs', import.meta.url));
test('the commands ask which one, say which one, and never print a password; a backup of one is not put into another', { timeout: 400_000 }, () => folder(async d => {
  const data = join(d, 'data'), to = join(d, 'b'), pass = join(d, 'pass'); mkdirSync(to); writeFileSync(pass, PHRASE); const env = { ...process.env, RIGHTS_DATA: data, RIGHTS_BACKUP_DIR: to, RIGHTS_BACKUP_PASSFILE: pass };
  const run = (input, ...args) => { const r = spawnSync(process.execPath, [CLI, ...args], { env, input, encoding: 'utf8', timeout: 60_000 }); assert.ok(!(r.stdout + r.stderr).includes(PASS) && !(r.stdout + r.stderr).includes(PHRASE), args.join(' ')); return { ok: r.status === 0, text: r.stdout + r.stderr }; };
  const good = (...a) => { const r = run(...a); assert.ok(r.ok, `${a.slice(1).join(' ')}: ${r.text}`); return r.text; }, bad = (re, ...a) => { const r = run(...a); assert.ok(!r.ok, a.join(' ')); assert.match(r.text, re); };
  /* one alone: as always */
  assert.match(good(`${PASS}\n`, 'add-admin', 'Rosa Lane'), /^Password.*\n?Rosa Lane is an admin\./); assert.match(good('', 'orgs'), /one organization/); bad(/This one has one/, '', 'backup', join(d, 'x.bak'), '--org', 'school'); bad(/first-org/, '', 'add-org', 'club', CLUB, 'Rosa Lane');
  good('', 'first-org', 'school', SCHOOL); assert.match(good('', 'auto-backup'), /school: backup of 0/);
  good(`${PASS}\n`, 'add-org', 'club', CLUB, 'Rosa Lane'); bad(/Say which organization.*school, club/, `${PASS}\n`, 'reset-admin', 'Rosa Lane'); bad(/no organization other/, '', 'new-master-key', '--org', 'other');
  assert.match(good(`${PASS}\n`, 'reset-admin', 'Rosa Lane', '--org', 'club'), /Rosa Lane is an admin/); good('', 'new-master-key', '--org', 'club'); assert.match(good('', 'auto-backup'), /school: [\s\S]*club: [\s\S]*2 of 2/);
  const one = join(d, 'club.bak'); good(`${PHRASE}\n`, 'backup', one, '--org', 'club'); good(`${PHRASE}\n`, 'check-backup', one);
  good('', 'add-org', 'choir', 'choir.example'); bad(/backup of club, not of choir/, `${PHRASE}\n`, 'restore', one, '--org', 'choir'); assert.ok(!existsSync(join(data, 'places', 'choir', 'rights.db')) && !existsSync(join(data, 'places', 'choir', 'keys.json')));
  bad(/already a server/, `${PHRASE}\n`, 'restore', one, '--org', 'club'); bad(/Move only/, `${PHRASE}\n`, 'restore', one, '--org', 'school');
  assert.match(good('', 'org-off', 'club'), /Nothing was deleted.*places/); renameSync(join(data, 'places', 'club'), join(d, 'old')); good(`${PHRASE}\n`, 'restore', one, '--org', 'club'); good('', 'org-on', 'club');
  assert.match(good('', 'org-hosts', 'club', 'new.example'), /Files protected under rights\.club\.example/); good('', 'org-title', 'club', 'The', 'Club'); assert.match(good('', 'orgs'), /club \(The Club\): on, new\.example/);
  rmSync(join(data, 'places', 'choir'), { recursive: true }); bad(/choir: /, '', 'auto-backup'); assert.equal(readdirSync(join(to, 'club')).length, 2);
  /* and the server itself, with its daily backups in processes of their own */
  const p = spawn(process.execPath, [CLI], { env: { ...env, RIGHTS_PORT: '0' }, stdio: ['ignore', 'pipe', 'pipe'] }); let text = ''; for (const s of [p.stdout, p.stderr]) s.on('data', c => { text += c; });
  try { for (let i = 0; i < 400 && !(/http:\/\//.test(text) && /choir is out of order/.test(text)); i++) await new Promise(r => setTimeout(r, 50)); assert.match(text, /Organizations: school, club, choir/); assert.match(text, /http:\/\//); assert.match(text, /choir is out of order/); } finally { p.kill(); await new Promise(r => p.on('exit', r)); }
}));
test('a server that becomes the first keeps its data, its documents and its signing key', () => folder(async d => {
  const s = openStore(d), rosa = await s.addUser('test', { name: 'Rosa Lane', password: PASS, role: 'admin' }), { id } = s.addDoc({ ...rosa }, { title: 'Old', key }), sign = s.signKey(), { token } = await s.login('Rosa Lane', PASS); s.close(); backup(d, join(d, 'x.bak'), PHRASE);
  firstOrg(d, 'school', '192.168.1.5:8750'); await seeded(d, 'club', CLUB); const h = several(d, {}), p = await listen(h); await h.ready;
  try { assert.equal((await ask('192.168.1.5:8750', 'GET', '/api/about', { on: p })).signKey, sign); const r = await ask('192.168.1.5:8750', 'POST', `/api/docs/${id}/open`, { on: p, token, body: { device: DEVICE } }); assert.equal(r.key, key); assert.equal((await ask(CLUB, 'POST', `/api/docs/${id}/open`, { on: p, token, body: { device: DEVICE } })).status, 401); } finally { finish(h); }
}));
const openssl = spawnSync('openssl', ['version']).status === 0;
test('over https each answers under its own name, and a renewed certificate is taken up for all', { skip: !openssl && 'no openssl here' }, () => folder(async d => {
  const make = n => { spawnSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-keyout', join(d, `${n}.key`), '-out', join(d, `${n}.crt`), '-days', '2', '-subj', `/CN=${n}`], { env: { ...process.env, MSYS_NO_PATHCONV: '1' } }); return [readFileSync(join(d, `${n}.crt`)), readFileSync(join(d, `${n}.key`))]; };
  const [cert, key1] = make('old'), next = make('new'), data = join(d, 'data'); for (const n of ['one', 'two']) await seeded(data, n, `${n}.example`);
  const h = several(data, { now, tls: { cert, key: key1 } }), p = await listen(h), w = renewedCertificate(h.server, join(d, 'old.crt'), join(d, 'old.key')); await h.ready;
  const about = host => new Promise((yes, no) => { const r = secure({ port: p, host: '127.0.0.1', servername: 'two.example', path: '/api/about', agent: false, rejectUnauthorized: false, headers: { Host: host } }, res => { const by = res.socket.getPeerCertificate().subject.CN; let t = ''; res.on('data', c => { t += c; }); res.on('end', () => yes([by, JSON.parse(t).org, res.headers['strict-transport-security']])); }); r.on('error', no); r.end(); });
  /* (the name in the request decides, not the one the connection was made with) */
  try { assert.deepEqual(await about('one.example'), ['old', 'one', 'max-age=31536000']); await quiet(() => { writeFileSync(join(d, 'old.crt'), next[0]); writeFileSync(join(d, 'old.key'), next[1]); assert.equal(w.look(), true); }); assert.deepEqual((await about('one.example')).slice(0, 2), ['new', 'one']); assert.deepEqual((await about('two.example:443')).slice(0, 2), ['new', 'two']); } finally { w.stop(); finish(h); }
}));
