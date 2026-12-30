import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createPublicKey, randomBytes, verify } from 'node:crypto';
import { openStore } from '../src/store.mjs';
import { rightsServer } from '../src/server.mjs';
import { backup, checkBackup, restore } from '../src/backup.mjs';

let clock = Date.UTC(2030, 0, 1), dir, store, server, base;
const PASS = 'test-only-password', DAY = 86_400_000, tokens = {};
async function call(who, method, path, body, headers = {}) {
  const r = await fetch(`${base}/api/${path}`, { method, headers: { ...(tokens[who] && { Authorization: `Bearer ${tokens[who]}` }), ...(body && { 'Content-Type': 'application/json' }), ...headers }, body: body && JSON.stringify(body) });
  return { status: r.status, headers: r.headers, ...(await r.json()) };
}
const signIn = async who => { const r = await call(null, 'POST', 'login', { name: who, password: PASS }); tokens[who] = r.token; return r; };
const device = { id: 'device-of-the-test-01', label: 'Desk' };
const key = randomBytes(32).toString('base64');
const protect = async (people = []) => (await call('Ann', 'POST', 'docs', { title: 'Plan', key, people })).id;

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'rights-')); store = openStore(dir, () => clock);
  await store.addUser('test', { name: 'Root', password: PASS, role: 'admin' });
  server = rightsServer(store, { now: () => clock });
  /* (a backup keeps this one process busy for seconds, and an idle connection would be closed meanwhile) */
  server.keepAliveTimeout = 300_000;
  await new Promise(r => server.listen(0, '127.0.0.1', r)); base = `http://127.0.0.1:${server.address().port}`;
  await signIn('Root');
  for (const [name, role] of [['Ann', 'author'], ['Ben', 'reader'], ['Cat', 'author']]) { assert.equal((await call('Root', 'POST', 'users', { name, password: PASS, role })).status, 200); await signIn(name); }
});
after(() => { server.closeAllConnections(); server.close(); store.close(); rmSync(dir, { recursive: true, force: true }); });

const good = async r => verify('sha256', Buffer.from(r.licence), { key: createPublicKey({ key: Buffer.from((await call(null, 'GET', 'about')).signKey, 'base64'), format: 'der', type: 'spki' }), dsaEncoding: 'ieee-p1363' }, Buffer.from(r.signature, 'base64'));
test('an offline licence lasts as long as allowed, never past the end date, and is renewed without the key', async () => {
  const id = await protect([{ name: 'Ben', rights: [], offline: 24, until: clock + 3 * DAY }]), ask = async what => { const r = await call('Ben', 'POST', `docs/${id}/${what}`, { device }); return { r, l: r.licence && JSON.parse(r.licence) }; };
  const a = await ask('open'); assert.equal(a.l.offlineUntil, clock + DAY); assert.ok(await good(a.r));
  assert.ok(!await good({ ...a.r, licence: a.r.licence.replace('"rights":[]', '"rights":["edit"]') }));
  await call('Ann', 'POST', `docs/${id}/people`, { name: 'Ben', rights: [], offline: 24, until: clock + 1000 });
  const b = await ask('check'); assert.equal(b.l.offlineUntil, clock + 1000); assert.equal('key' in b.r, false);
  await call('Ann', 'POST', `docs/${id}/revoke`, { name: 'Ben' }); assert.equal((await ask('check')).r.code, 'revoked');
  assert.equal((await call('Ann', 'POST', `docs/${id}/people`, { name: 'Ben', rights: [], offline: 721 })).status, 400);
});
test('a lost device is shut out by its person or an admin; another person cannot', async () => {
  const id = await protect([{ name: 'Ben', rights: [] }]), open = async d => { await signIn('Ben'); return (await call('Ben', 'POST', `docs/${id}/open`, { device: d })).code ?? 'open'; }, lost = { id: 'lost-device-of-ben-1', label: 'Laptop' };
  assert.equal(await open(lost), 'open'); await call('Ben', 'POST', 'devices', { id: lost.id, off: true }); assert.equal(await open(lost), 'device-off'); assert.equal(await open(device), 'open');
  const ben = (await call('Root', 'GET', 'users')).users.find(u => u.name === 'Ben').id;
  assert.equal((await call('Ann', 'POST', 'devices', { user: ben, id: lost.id, off: false })).status, 404); assert.equal(await open(lost), 'device-off');
  await call('Root', 'POST', 'devices', { user: ben, id: lost.id, off: false }); assert.equal(await open(lost), 'open'); assert.equal(await open(undefined), 'bad-request');
});
test('a document passes to another author; a person changes their own password', async () => {
  const id = await protect(); assert.equal((await call('Ann', 'POST', `docs/${id}/owner`, { name: 'Cat' })).status, 403);
  assert.equal((await call('Root', 'POST', `docs/${id}/owner`, { name: 'Ben' })).code, 'no-person'); await call('Root', 'POST', `docs/${id}/owner`, { name: 'Cat' });
  assert.equal((await call('Cat', 'PATCH', `docs/${id}`, { revoked: true })).status, 200); assert.equal((await call('Ann', 'PATCH', `docs/${id}`, { revoked: false })).status, 404);
  assert.equal((await call('Cat', 'POST', 'password', { old: 'wrong', password: `${PASS}2` })).status, 403); assert.equal((await call('Cat', 'POST', 'password', { old: PASS, password: `${PASS}2` })).status, 200);
  assert.equal((await call('Cat', 'GET', 'me')).status, 401); const r = await call(null, 'POST', 'login', { name: 'Cat', password: `${PASS}2` }); assert.equal(r.status, 200); tokens.Cat = r.token;
  await call('Cat', 'POST', 'password', { old: `${PASS}2`, password: PASS }); await signIn('Cat');
});
test('a backup brings everything back in another place; a new master key loses nothing, even stopped half-way', async () => {
  const id = await protect([{ name: 'Ben', rights: ['copy'] }]), away = mkdtempSync(join(tmpdir(), 'rights-')), file = join(away, 'b.bak'), old = readFileSync(join(dir, 'keys.json'), 'utf8');
  const me = s => ({ id: s.users().find(u => u.name === 'Ben').id, name: 'Ben', role: 'reader' }), keyIn = s => s.openDoc(me(s), id, device).key;
  assert.throws(() => backup(dir, file, 'short'), /12/); backup(dir, file, 'a long test passphrase', () => clock); assert.throws(() => backup(dir, file, 'a long test passphrase'), /already/);
  assert.equal((await call('Root', 'GET', 'status')).lastBackup, clock);
  /* (long enough that chance does not write it: three letters turn up in scrambled bytes now and then) */
  for (const s of [key, 'SQLite format 3', 'CREATE TABLE', 'new master key']) assert.ok(!readFileSync(file).includes(s));
  assert.throws(() => checkBackup(file, 'another passphrase'), /wrong/); assert.ok(checkBackup(file, 'a long test passphrase').documents >= 1);
  const torn = readFileSync(file); torn[torn.length - 5] ^= 1; writeFileSync(join(away, 'torn.bak'), torn); assert.throws(() => checkBackup(join(away, 'torn.bak'), 'a long test passphrase'), /damaged/);
  restore(file, join(away, 'new'), 'a long test passphrase', () => clock); assert.throws(() => restore(file, join(away, 'new'), 'a long test passphrase'), /already a server/);
  let s = openStore(join(away, 'new'), () => clock); assert.equal(keyIn(s), key); assert.equal(s.signKey(), store.signKey()); assert.throws(() => s.session(tokens.Ben), /Sign in/); s.close();
  /* (the running server takes up a key made by another process) */
  s = openStore(dir, () => clock); assert.ok(s.newMasterKey() >= 1); s.close(); assert.notEqual(readFileSync(join(dir, 'keys.json'), 'utf8'), old); assert.equal(keyIn(store), key); assert.ok(await protect());
  /* (stopped after the database was written and before the new key file took its place) */
  renameSync(join(dir, 'keys.json'), join(dir, 'keys.next.json')); writeFileSync(join(dir, 'keys.json'), old); s = openStore(dir, () => clock); assert.equal(keyIn(s), key); s.close();
  s = openStore(join(away, 'new'), () => clock); await assert.rejects(s.resetPassword('Nobody', PASS)); await s.resetPassword('Ben', `${PASS}3`); assert.equal((await s.login('Ben', `${PASS}3`)).role, 'admin'); s.close(); rmSync(away, { recursive: true, force: true, maxRetries: 3 });
});
test('a group gives access to everyone in it, and only while they are in it; a person\'s own access comes first', async () => {
  const g = await call('Root', 'POST', 'groups', { name: 'Sales' }), h = await call('Root', 'POST', 'groups', { name: 'Reviewers' }), put = (id, on) => call('Root', 'POST', `groups/${id}/members`, { name: 'Ben', on });
  assert.equal((await call('Ann', 'POST', 'groups', { name: 'Mine' })).status, 403); assert.equal((await call('Ben', 'GET', 'groups')).status, 403); assert.equal((await call('Root', 'POST', 'groups', { name: 'sales' })).status, 409);
  const id = await protect([{ group: 'Sales', rights: ['print'], offline: 24 }, { group: 'Reviewers', rights: ['annotate', 'ai'], until: clock + DAY, offline: 1 }]);
  const open = async () => { const r = await call('Ben', 'POST', `docs/${id}/open`, { device }); return r.licence ? JSON.parse(r.licence) : r.code; };
  assert.equal(await open(), 'no-access'); await put(g.id, true); assert.deepEqual((await open()).rights, ['print']);
  await put(h.id, true); let l = await open(); assert.deepEqual(l.rights, ['print', 'annotate', 'ai']); assert.equal(l.until, clock + DAY); assert.equal(l.offlineUntil, clock + 3_600_000);
  await call('Ann', 'POST', `docs/${id}/revoke`, { group: 'Sales' }); assert.deepEqual((await open()).rights, ['annotate', 'ai']);
  await call('Ann', 'POST', `docs/${id}/people`, { name: 'Ben', rights: ['fill'] }); assert.deepEqual((await open()).rights, ['fill']); await call('Ann', 'POST', `docs/${id}/revoke`, { name: 'Ben' }); assert.equal(await open(), 'revoked');
  const two = await protect([{ group: 'Reviewers', rights: [] }]); assert.equal((await call('Ben', 'POST', `docs/${two}/open`, { device })).status, 200);
  assert.equal((await call('Root', 'DELETE', `groups/${h.id}`)).status, 200); assert.equal((await call('Ben', 'POST', `docs/${two}/check`, { device })).code, 'no-access');
  assert.equal((await call('Ann', 'POST', 'docs', { title: 'X', key, people: [{ group: 'Nobody here' }] })).code, 'no-group');
});
test('the reader\'s name on the pages is part of what the server signs', async () => {
  const id = (await call('Ann', 'POST', 'docs', { title: 'Plan', key, watermark: true, people: [{ name: 'Ben' }] })).id, open = async () => JSON.parse((await call('Ben', 'POST', `docs/${id}/open`, { device })).licence).watermark;
  assert.equal(await open(), true); assert.equal((await call('Ben', 'PATCH', `docs/${id}`, { watermark: false })).status, 403); assert.equal((await call('Ann', 'PATCH', `docs/${id}`, { watermark: false })).status, 200); assert.equal(await open(), false);
  assert.equal((await call('Ann', 'PATCH', `docs/${id}`, {})).status, 400); assert.equal((await call('Ben', 'POST', `docs/${id}/open`, { device })).status, 200);
});
test('a person with access gets the key and their permissions, and it is logged', async () => {
  const id = await protect([{ name: 'ben', rights: ['print'], until: clock + DAY }]);
  const r = await call('Ben', 'POST', `docs/${id}/open`, { device }), l = JSON.parse(r.licence);
  assert.deepEqual([r.status, r.key, l.rights, l.until, l.doc, l.device, l.offlineUntil], [200, key, ['print'], clock + DAY, id, device.id, null]);
  assert.ok(await good(r));
  assert.ok((await call('Ann', 'GET', `docs/${id}/log`)).log.some(l => l.who === 'Ben' && l.what === 'opened'));
});
test('no access, taken away, ended and closed are refused; given again works', async () => {
  const id = await protect(), open = async () => { const r = await call('Ben', 'POST', `docs/${id}/open`, { device }); assert.equal('key' in r, r.status === 200); return r.code ?? 'open'; };
  assert.equal(await open(), 'no-access');
  assert.equal((await call('Ben', 'POST', 'docs/00000000-0000-0000-0000-000000000000/open', { device })).code, 'no-access');
  await call('Ann', 'POST', `docs/${id}/people`, { name: 'Ben', rights: [], until: clock + DAY }); assert.equal(await open(), 'open');
  await call('Ann', 'POST', `docs/${id}/revoke`, { name: 'Ben' }); assert.equal(await open(), 'revoked');
  await call('Ann', 'POST', `docs/${id}/people`, { name: 'Ben', rights: [] }); assert.equal(await open(), 'open');
  await call('Ann', 'PATCH', `docs/${id}`, { revoked: true }); assert.equal(await open(), 'revoked');
  assert.equal((await call('Ann', 'POST', `docs/${id}/open`, { device })).code, 'revoked');
  await call('Ann', 'PATCH', `docs/${id}`, { revoked: false }); assert.equal(await open(), 'open');
  await call('Ann', 'POST', `docs/${id}/people`, { name: 'Ben', rights: [], until: clock - 1 }); assert.equal(await open(), 'expired');
});
test('an admin has no key without access given, and the giving is on record', async () => {
  const id = await protect();
  assert.equal((await call('Root', 'POST', `docs/${id}/open`, { device })).code, 'no-access');
  await call('Root', 'POST', `docs/${id}/people`, { name: 'Root', rights: [] });
  assert.equal((await call('Root', 'POST', `docs/${id}/open`, { device })).status, 200);
  assert.ok((await call('Ann', 'GET', `docs/${id}/log`)).log.some(l => l.who === 'Root' && l.what === 'access given'));
});
test('each account does only what its role allows, and another author\'s document does not exist', async () => {
  const id = await protect();
  for (const [who, method, path, body, status] of [
    [null, 'GET', 'docs', undefined, 401], [null, 'POST', `docs/${id}/open`, undefined, 401], ['Ben', 'GET', 'docs', undefined, 403], ['Ben', 'POST', 'docs', { title: 'x', key }, 403],
    ['Ben', 'GET', 'users', undefined, 403], ['Ann', 'GET', 'users', undefined, 403], ['Ann', 'POST', 'users', { name: 'z', password: PASS, role: 'admin' }, 403], ['Ann', 'GET', 'log', undefined, 403],
    ['Ben', 'POST', `docs/${id}/people`, { name: 'Ben', rights: [] }, 403], ['Cat', 'POST', `docs/${id}/people`, { name: 'Cat', rights: [] }, 404], ['Cat', 'PATCH', `docs/${id}`, { revoked: true }, 404],
    ['Cat', 'POST', `docs/${id}/revoke`, { name: 'Ann' }, 404], ['Cat', 'GET', `docs/${id}/log`, undefined, 404],
  ]) assert.equal((await call(who, method, path, body)).status, status, `${who} ${method} ${path}`);
  assert.ok(!(await call('Cat', 'GET', 'docs')).docs.some(d => d.id === id));
});
test('turning an account off or changing its password ends its sessions at once; the last admin stays', async () => {
  const id = (await call('Root', 'GET', 'users')).users, ben = id.find(u => u.name === 'Ben').id, root = id.find(u => u.name === 'Root').id;
  assert.ok(id.every(u => !('hash' in u)));
  await call('Root', 'PATCH', `users/${ben}`, { active: false });
  assert.equal((await call('Ben', 'GET', 'me')).status, 401); assert.equal((await signIn('Ben')).status, 401);
  await call('Root', 'PATCH', `users/${ben}`, { active: true }); assert.equal((await signIn('Ben')).status, 200);
  await call('Root', 'PATCH', `users/${ben}`, { password: PASS }); assert.equal((await call('Ben', 'GET', 'me')).status, 401); await signIn('Ben');
  assert.equal((await call('Root', 'PATCH', `users/${root}`, { active: false })).code, 'last-admin');
  assert.equal((await call('Root', 'PATCH', `users/${root}`, { role: 'reader' })).code, 'last-admin');
});
test('a session ends after 12 hours and on signing out', async () => {
  const r = await signIn('Cat'); clock += 12 * 3_600_000; assert.equal((await call('Cat', 'GET', 'me')).status, 401);
  for (const n of ['Root', 'Ann', 'Ben', 'Cat']) await signIn(n);
  assert.notEqual(tokens.Cat, r.token); await call('Cat', 'POST', 'logout'); assert.equal((await call('Cat', 'GET', 'me')).status, 401); await signIn('Cat');
});
test('wrong passwords and unknown names read the same, and too many have to wait', async () => {
  const no = (name, password = 'wrong-password') => call(null, 'POST', 'login', { name, password });
  const a = await no('Ann'), b = await no('Nobody'); assert.deepEqual([a.status, a.message], [b.status, b.message]);
  for (let i = 0; i < 4; i++) await no('Ann');
  assert.equal((await no('Ann', PASS)).status, 429); clock += 15 * 60_000 + 1; assert.equal((await no('Ann', PASS)).status, 200);
});
test('what is wrong is refused without breaking, and nothing half-made is kept', async () => {
  const before = (await call('Ann', 'GET', 'docs')).docs.length;
  for (const body of [{ title: '', key }, { title: 'x', key: 'short' }, { title: 'x', key: 5 }, { title: 'x', key, people: 'all' }, { title: 'x', key, people: [{ name: 'Ben', rights: ['fly'] }] }, { title: 'x', key, people: [{ name: 'Ben', rights: [], until: 'soon' }] }, { title: 'x', key, people: [null] }]) assert.equal((await call('Ann', 'POST', 'docs', body)).status, 400, JSON.stringify(body));
  assert.equal((await call('Ann', 'POST', 'docs', { title: 'x', key, people: [{ name: 'Nobody', rights: [] }] })).code, 'no-person');
  assert.equal((await call('Ann', 'GET', 'docs')).docs.length, before);
  assert.equal((await call('Root', 'POST', 'users', { name: 'ANN', password: PASS, role: 'reader' })).code, 'name-taken');
  assert.equal((await call('Root', 'POST', 'users', { name: 'New', password: 'short', role: 'reader' })).status, 400);
  assert.equal((await call('Ann', 'POST', 'docs', { title: 'x'.repeat(300_000), key })).status, 413);
  assert.equal((await fetch(`${base}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{' })).status, 400);
  assert.equal((await fetch(`${base}/api/login`, { method: 'POST', body: '{}' })).status, 415);
  assert.equal((await fetch(`${base}/..%2frights.mjs`)).status, 404);
});
test('the page has its guards, and other sites can read nothing', async () => {
  const r = await fetch(`${base}/`); assert.equal(r.status, 200); assert.match(r.headers.get('content-security-policy'), /default-src 'none'/);
  assert.equal((await call('Ann', 'GET', 'me', undefined, { Origin: 'https://other.example' })).headers.get('access-control-allow-origin'), null);
});
test('neither keys, passwords nor sessions stand in the database as they are; lost keys are said', async () => {
  await protect();
  const all = Buffer.concat(readdirSync(dir).filter(f => f.startsWith('rights.db')).map(f => readFileSync(join(dir, f))));
  for (const s of [key, PASS, tokens.Ann]) assert.ok(!all.includes(s)); assert.ok(!all.includes(Buffer.from(key, 'base64')));
  const other = mkdtempSync(join(tmpdir(), 'rights-')); openStore(other).close(); rmSync(join(other, 'keys.json'));
  assert.throws(() => openStore(other), /keys\.json is missing/); rmSync(other, { recursive: true, force: true });
});

/* ---- what the bug hunt of December found */
const later = ms => new Promise(r => setTimeout(r, ms));
/** Sends the headers and the start of a request, does `meanwhile`, then sends the rest. */
const slowly = (who, path, body, meanwhile) => new Promise((done, no) => {
  const text = JSON.stringify(body), r = request(`${base}/api/${path}`, { method: 'POST', headers: { Authorization: `Bearer ${tokens[who]}`, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(text) } }, a => { a.resume(); a.on('end', () => done(a.statusCode)); });
  r.on('error', no); r.write(text[0]); later(150).then(meanwhile).then(() => r.end(text.slice(1)), no);
});
const idOf = async name => (await call('Root', 'GET', 'users')).users.find(u => u.name === name).id;
const everyone = async () => { for (const n of ['Root', 'Ann', 'Ben', 'Cat']) await signIn(n); };

test('a person turned off cannot finish a request that was already on its way', async () => {
  await everyone(); const id = await protect([{ name: 'Ben', rights: [] }]), ben = await idOf('Ben');
  assert.equal(await slowly('Ben', `docs/${id}/open`, { device }, () => call('Root', 'PATCH', `users/${ben}`, { active: false })), 401);
  await call('Root', 'PATCH', `users/${ben}`, { active: true });
  await call('Root', 'POST', 'users', { name: 'Mal', password: PASS, role: 'admin' }); await signIn('Mal'); const mal = await idOf('Mal');
  assert.equal(await slowly('Mal', 'users', { name: 'Backdoor', password: PASS, role: 'admin' }, () => call('Root', 'PATCH', `users/${mal}`, { active: false })), 401);
  /* (and not while its password is being worked out either) */
  await call('Root', 'PATCH', `users/${mal}`, { active: true }); await signIn('Mal'); const m = store.session(tokens.Mal), adding = store.addUser('Mal', { name: 'Backdoor', password: PASS, role: 'admin' }, () => store.session(tokens.Mal));
  store.logout(tokens.Mal); await assert.rejects(adding, /Sign in/); assert.ok(m); assert.ok(!store.users().some(u => u.name === 'Backdoor')); await call('Root', 'PATCH', `users/${mal}`, { active: false });
});
test('two changes to one account at once both stand', async () => {
  await everyone(); const root = store.session(tokens.Root), ben = await idOf('Ben');
  const slow = store.changeUser(root, ben, { password: `${PASS}4` }); await store.changeUser(root, ben, { active: false }); await slow;
  assert.equal(store.users().find(u => u.id === ben).active, false); await store.changeUser(root, ben, { active: true, password: PASS });
  await signIn('Ben'); const own = store.changePassword(store.session(tokens.Ben), { old: PASS, password: `${PASS}5` }); await later(20); await store.changeUser(root, ben, { password: `${PASS}6` }).catch(() => {}); await own.catch(() => {});
  /* (whichever was kept, it is the one that said it worked last) */
  const works = async p => store.login('Ben', p).then(() => true, () => false); assert.equal(await works(`${PASS}6`), true); assert.equal(await works(`${PASS}5`), false);
  await store.changeUser(root, ben, { password: PASS }); await signIn('Ben');
});
test('right passwords are not counted; behind a proxy each address counts for itself', async () => {
  for (let i = 0; i < 32; i++) { const r = await call(null, 'POST', 'login', { name: 'Ben', password: PASS }); assert.equal(r.status, 200); }
  const s = rightsServer(store, { now: () => clock, proxy: true }); await new Promise(r => s.listen(0, '127.0.0.1', r));
  const from = (a, name, password) => fetch(`http://127.0.0.1:${s.address().port}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': a }, body: JSON.stringify({ name, password }) }).then(r => r.status);
  for (let i = 0; i < 5; i++) assert.equal(await from('192.0.2.1', 'Ben', 'wrong-password'), 401);
  assert.equal(await from('192.0.2.2, 192.0.2.1', 'Ben', PASS), 429); assert.equal(await from('192.0.2.2', 'Ben', PASS), 200);
  for (let i = 0; i < 5; i++) assert.equal(await from(`2001:db8:0:1::${i + 1}`, 'Ben', 'wrong-password'), 401);
  assert.equal(await from('2001:db8:0:1:ffff::9', 'Ben', PASS), 429); assert.equal(await from('2001:db8:0:2::1', 'Ben', PASS), 200); s.closeAllConnections(); s.close();
}, { timeout: 60_000 });
test('a session stays with its device, shutting out signs it out, and an old device makes room for a new one', async () => {
  await everyone(); const id = await protect([{ name: 'Ben', rights: [] }]), open = d => call('Ben', 'POST', `docs/${id}/open`, { device: { id: d, label: 'x' } });
  assert.equal((await open('first-device-of-ben-1')).status, 200); const lost = tokens.Ben; assert.equal((await open('second-device-of-ben-')).code, 'sign-in'); assert.equal((await open('first-device-of-ben-1')).status, 401);
  await signIn('Ben'); await open('first-device-of-ben-1'); const there = tokens.Ben; await signIn('Ben'); assert.notEqual(lost, there);
  await call('Ben', 'POST', 'devices', { id: 'first-device-of-ben-1', off: true }); assert.throws(() => store.session(there), /Sign in/); assert.equal((await call('Ben', 'GET', 'me')).status, 200);
  const me = { id: await idOf('Ben'), name: 'Ben', role: 'reader' };
  for (let i = 0; i < 60; i++) { clock += 1; store.openDoc(me, id, { id: `window-number-${String(i).padStart(4, '0')}` }); }
  const l = store.devices(me); assert.equal(l.length, 50); assert.ok(l.some(d => d.id === 'first-device-of-ben-1' && d.off)); assert.ok(!l.some(d => d.id === 'window-number-0000'));
});
test('many refusals cannot hide who was given access, and older lines can be reached', async () => {
  await everyone(); const id = await protect(), ben = { id: await idOf('Ben'), name: 'Ben', role: 'reader' }; await call('Root', 'POST', `docs/${id}/people`, { name: 'Root', rights: [], until: Date.UTC(2031, 0, 2, 4, 59) });
  for (let i = 0; i < 510; i++) try { store.openDoc(ben, id, device); } catch { /* refused, and logged */ }
  const given = l => l.find(x => x.what === 'access given'), all = (await call('Ann', 'GET', `docs/${id}/log`)).log; assert.equal(all.length, 500); assert.ok(!given(all));
  assert.match(given((await call('Ann', 'GET', `docs/${id}/log?changes=1`)).log).about, /until 2031-01-02T04:59:00\.000Z/); assert.ok(given((await call('Ann', 'GET', `docs/${id}/log?before=${all.at(-1).id}`)).log));
});
test('names are one whatever their case, and none can pass for the server or hide a letter', async () => {
  await call('Root', 'POST', 'users', { name: 'Éva', password: PASS, role: 'author' }); assert.equal((await call('Root', 'POST', 'users', { name: 'éva', password: PASS, role: 'reader' })).code, 'name-taken'); assert.equal((await call(null, 'POST', 'login', { name: 'éVA', password: PASS })).status, 200);
  for (const name of ['this computer', 'Group Sales', 'Root\u3164']) assert.equal((await call('Root', 'POST', 'users', { name, password: PASS, role: 'reader' })).status, 400, name);
  await call('Root', 'POST', 'groups', { name: 'Équipe' }); assert.equal((await call('Root', 'POST', 'groups', { name: 'équipe' })).code, 'name-taken');
});
test('a change that is half wrong changes nothing; a date that cannot be is refused', async () => {
  const id = await protect(); assert.equal((await call('Ann', 'PATCH', `docs/${id}`, { watermark: true, revoked: 'x' })).status, 400); assert.equal((await call('Ann', 'GET', 'docs')).docs.find(d => d.id === id).watermark, false);
  assert.equal((await call('Ann', 'POST', `docs/${id}/people`, { name: 'Ben', rights: [], until: 9e15 })).status, 400);
});
test('a backup is never made of nothing, and never restored beside what is left of an old server', () => {
  const away = mkdtempSync(join(tmpdir(), 'rights-')), file = join(away, 'b.bak'); assert.throws(() => backup(join(away, 'none'), file, 'a long test passphrase'), /no server in/); assert.deepEqual(readdirSync(away), []);
  assert.ok(backup(dir, file, 'a long test passphrase', () => clock).documents > 0);
  for (const f of ['rights.db-wal', 'rights.db-shm', 'keys.next.json']) { const d = join(away, f.replace(/\W/g, '')); mkdirSync(d); writeFileSync(join(d, f), 'x'); assert.throws(() => restore(file, d, 'a long test passphrase'), /left over/); assert.deepEqual(readdirSync(d), [f]); }
  rmSync(away, { recursive: true, force: true, maxRetries: 3 });
});
test('a server made before this version starts, and its people sign in', async () => {
  const old = mkdtempSync(join(tmpdir(), 'rights-')); let s = openStore(old); await s.addUser('test', { name: 'Zoé', password: PASS, role: 'admin' }); s.close();
  const { DatabaseSync } = await import('node:sqlite'), db = new DatabaseSync(join(old, 'rights.db')); db.exec('DROP INDEX users_fold; DROP TABLE joins; ALTER TABLE users DROP COLUMN fold; ALTER TABLE groups DROP COLUMN fold; ALTER TABLE sessions DROP COLUMN device'); db.close();
  s = openStore(old); assert.equal((await s.login('ZOÉ', PASS)).name, 'Zoé'); s.close(); rmSync(old, { recursive: true, force: true, maxRetries: 3 });
});
test('a licence kept offline is asked about without signing in, and says when access was taken away', async () => {
  await everyone(); const id = await protect([{ name: 'Ben', rights: [], offline: 24 }]), l = await call('Ben', 'POST', `docs/${id}/open`, { device }), ask = async (x = l) => { const r = await call(null, 'POST', 'still', { licence: x.licence, signature: x.signature }); assert.ok(!('key' in r) && !('licence' in r)); return r.code ?? 'yes'; };
  assert.equal(await ask(), 'yes'); assert.equal(await ask({ ...l, licence: l.licence.replace('Plan', 'Plon') }), 'bad-request'); assert.equal(await ask({ licence: null }), 'bad-request');
  await call('Ann', 'POST', `docs/${id}/revoke`, { name: 'Ben' }); assert.equal(await ask(), 'revoked'); await call('Ann', 'POST', `docs/${id}/people`, { name: 'Ben', rights: [], offline: 24 }); assert.equal(await ask(), 'yes');
  await call('Ben', 'POST', 'devices', { id: device.id, off: true }); assert.equal(await ask(), 'device-off'); await call('Ben', 'POST', 'devices', { id: device.id, off: false });
  const ben = await idOf('Ben'); await call('Root', 'PATCH', `users/${ben}`, { active: false }); assert.equal(await ask(), 'account-off'); await call('Root', 'PATCH', `users/${ben}`, { active: true });
  assert.equal((await call('Ann', 'POST', `docs/${id}/people`, { name: 'Nobody', rights: [] })).about, 'Nobody');
});
test('a licence kept offline is cut down when its author allows less, and never allows more', async () => {
  await everyone(); const first = { name: 'Ben', rights: ['print', 'copy'], offline: 24 }, id = await protect([first]), l = await call('Ben', 'POST', `docs/${id}/open`, { device }), was = JSON.parse(l.licence);
  const people = p => call('Ann', 'POST', `docs/${id}/people`, { name: 'Ben', ...p }), ask = async (x = l) => { const r = await call(null, 'POST', 'still', { licence: x.licence, signature: x.signature }); assert.equal(r.status, 200); assert.ok(!('key' in r)); if (r.licence) assert.ok(await good(r)); return { r, l: r.licence ? JSON.parse(r.licence) : null }; };
  assert.equal((await ask()).l, null);
  await people({ rights: ['print'], offline: 24 }); assert.deepEqual((await ask()).l, { ...was, rights: ['print'] });
  await people({ rights: ['print', 'copy'], offline: 2 }); assert.deepEqual((await ask()).l, { ...was, offlineUntil: was.issued + 2 * 3_600_000 });
  await people({ rights: ['print', 'copy'], offline: 24, until: clock + 3_600_000 }); assert.deepEqual((await ask()).l, { ...was, until: clock + 3_600_000, offlineUntil: clock + 3_600_000 });
  await people(first); assert.equal((await call('Ann', 'PATCH', `docs/${id}`, { watermark: !was.watermark })).status, 200); assert.equal((await ask()).l?.watermark, was.watermark ? undefined : true);
  await call('Ann', 'PATCH', `docs/${id}`, { watermark: was.watermark });
  /* taken away, then given back for reading only and not offline */
  await call('Ann', 'POST', `docs/${id}/revoke`, { name: 'Ben' }); await people({ rights: [], offline: 0 });
  const cut = await ask(); assert.deepEqual(cut.l, { ...was, rights: [], offlineUntil: null });
  /* more than the licence says is had only by signing in, also for one that was cut down */
  await people({ rights: ['print', 'copy', 'edit'], offline: 720 }); assert.equal((await ask()).l, null); assert.equal((await ask(cut.r)).l, null);
});
