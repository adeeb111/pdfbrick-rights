import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, renameSync, rmSync, readdirSync, writeFileSync } from 'node:fs';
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
  const id = await protect([{ name: 'Ben', rights: [] }]), open = async d => (await call('Ben', 'POST', `docs/${id}/open`, { device: d })).code ?? 'open', lost = { id: 'lost-device-of-ben-1', label: 'Laptop' };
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
  for (const s of [key, 'Plan', 'Ben']) assert.ok(!readFileSync(file).includes(s));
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
