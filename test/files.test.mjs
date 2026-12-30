/* Locked files kept on the server: what is taken, who gets it, links, limits, and what a cut-off or a restore leaves. */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { openStore } from '../src/store.mjs';
import { rightsServer } from '../src/server.mjs';
import { backup, restore } from '../src/backup.mjs';
import { attachment, safeName } from '../src/parts/files.mjs';
import { sealedIn } from '../page/sealed.js';
import { browser, load, shared, wrongIn } from './dom.mjs';

const PASS = 'test-only-password', DAY = 86_400_000, MB = 1024 * 1024, tokens = {}, key = randomBytes(32).toString('base64');
/* (starts at the real time, which the pages go by) */
let clock = Date.now(), dir, store, server, base;
const real = readFileSync(new URL('./files/sealed.pdf', import.meta.url));
/** As PDFBrick writes it: a small cover page with the locked part inside. */
function locked(doc, size = 1000, { body = randomBytes(size), cover = '', origin = 'https://rights.example' } = {}) {
  const head = Buffer.from(JSON.stringify({ v: 1, server: origin, doc, signKey: 'x' })), n = Buffer.alloc(4); n.writeUInt32BE(head.length);
  const all = Buffer.concat([Buffer.from('PBRIGHTS1\n'), n, head, randomBytes(12), body]);
  return Buffer.concat([Buffer.from(`%PDF-1.7\n${cover}\n1 0 obj\n<<\n/Type /EmbeddedFile\n/Length ${all.length}\n>>\nstream\n`), all, Buffer.from('\nendstream\nendobj\n%%EOF\n')]);
}
const auth = who => (who ? { Authorization: `Bearer ${tokens[who]}` } : {});
async function call(who, method, path, body) {
  const r = await fetch(`${base}/api/${path}`, { method, signal: AbortSignal.timeout(10_000), headers: { ...auth(who), ...(body && { 'Content-Type': 'application/json' }) }, body: body && JSON.stringify(body) });
  return { status: r.status, ...(await r.json()) };
}
const put = async (who, id, bytes) => { const r = await fetch(`${base}/api/docs/${id}/file`, { method: 'PUT', signal: AbortSignal.timeout(10_000), headers: auth(who), body: bytes }); return { status: r.status, ...(await r.json()) }; };
const got = async r => (r.ok ? { status: r.status, headers: r.headers, bytes: Buffer.from(await r.arrayBuffer()) } : { status: r.status, ...(await r.json()) });
const get = async (who, id) => got(await fetch(`${base}/api/docs/${id}/file`, { signal: AbortSignal.timeout(10_000), headers: auth(who) }));
const byLink = async (secret, what = 'get') => { const r = await fetch(`${base}/api/files/link/${what}`, { method: 'POST', signal: AbortSignal.timeout(10_000), headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ secret }) }); return what === 'get' ? got(r) : { status: r.status, ...(await r.json()) }; };
const protect = async (people = [{ name: 'Ben', rights: [] }], title = 'House rules') => (await call('Rosa Lane', 'POST', 'docs', { title, key, people })).id;
const kept = async (...a) => { const id = await protect(...a), file = locked(id); assert.equal((await put('Rosa Lane', id, file)).status, 200); return { id, file }; };
const link = async (id, more = {}) => call('Rosa Lane', 'POST', `docs/${id}/file/links`, { until: clock + 7 * DAY, ...more });
const about = async id => call('Rosa Lane', 'GET', `docs/${id}/file/about`), there = () => (existsSync(join(dir, 'files')) ? readdirSync(join(dir, 'files')) : []);
const until = async ok => { for (let i = 0; i < 200; i++) { if (await ok()) return; await new Promise(r => setTimeout(r, 25)); } throw new Error('It never came.'); };
const listen = async s => { const v = rightsServer(s, { now: () => clock }); v.keepAliveTimeout = 300_000; await new Promise(r => v.listen(0, '127.0.0.1', r)); return v; };
before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'rights-f-')); store = openStore(dir, () => clock);
  for (const [name, role] of [['Root', 'admin'], ['Rosa Lane', 'author'], ['Dan Moss', 'author'], ['Ben', 'reader'], ['Eve', 'reader']]) { await store.addUser('test', { name, password: PASS, role }); tokens[name] = (await store.login(name, PASS)).token; }
  server = await listen(store); base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server.closeAllConnections(); server.close(); store.close(); rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); });

test('off until an admin switches it on; only an admin sees and changes the limits', async () => {
  const id = await protect(); assert.equal((await put('Rosa Lane', id, locked(id))).code, 'files-off'); assert.deepEqual(there(), []);
  assert.deepEqual(await call('Ben', 'GET', 'files/mine'), { status: 200, on: false, docs: [], more: false }); assert.equal((await about(id)).on, false); assert.equal((await link(id)).status, 409);
  for (const who of ['Ben', 'Rosa Lane']) for (const [m, b] of [['GET'], ['POST', { on: true }], ['DELETE']]) assert.equal((await call(who, m, 'files', b)).status, 403);
  const s = await call('Root', 'GET', 'files'); assert.deepEqual([s.on, s.each, s.all, s.files, s.used], [false, 100, 5120, 0, 0]); assert.ok(s.free > 0);
  for (const b of [{ on: 1 }, { each: 0 }, { each: 2001 }, { each: 1.5 }, { all: 5 }, { all: 'x' }]) assert.equal((await call('Root', 'POST', 'files', b)).status, 400);
  assert.equal((await call('Root', 'POST', 'files', { on: true })).status, 200); assert.equal((await call('Root', 'GET', 'files')).on, true);
});
test('takes only what PDFBrick locked, for this very document, and nothing else touches the disk', async () => {
  const id = await protect(), file = locked(id, 200_000), was = there().length;
  const refused = async (bytes, status, code) => { const r = await put('Rosa Lane', id, bytes); assert.deepEqual([r.status, r.code], [status, code], r.message); assert.equal(there().length, was); };
  await refused(Buffer.from('%PDF-1.7 readable words'), 415, 'not-locked'); await refused(Buffer.concat([Buffer.from('%PDF-1.7 '), randomBytes(300_000)]), 415, 'not-locked'); await refused(randomBytes(5000), 415, 'not-locked'); await refused(Buffer.alloc(0), 415, 'not-locked');
  await refused(locked(randomUUID()), 409, 'other-document'); await refused(real, 409, 'other-document');
  await refused(file.subarray(0, 150_000), 415, 'damaged');
  /* (a readable PDF with a locked part hung on, before or after it, or put in its place) */
  await refused(locked(id, 1000, { cover: 'x'.repeat(100_000) }), 415, 'not-locked'); await refused(locked(id, 1000, { cover: 'x'.repeat(17_000) }), 415, 'not-locked'); await refused(Buffer.concat([file, Buffer.alloc(20_000, 'x')]), 415, 'not-locked'); await refused(locked(id, 0, { body: Buffer.from('%PDF-1.7 readable all the same, with a header in front') }), 415, 'not-locked');
  const ok = await put('Rosa Lane', id, file); assert.deepEqual(ok, { status: 200, size: file.length }); assert.equal(there().length, was + 1); assert.ok(sealedIn(file));
  const mine = await get('Ben', id); assert.ok(mine.bytes.equals(file)); assert.equal(mine.headers.get('x-content-type-options'), 'nosniff'); assert.match(mine.headers.get('content-disposition'), /^attachment; filename="House rules.pdf"; filename\*=UTF-8''House%20rules.pdf$/); assert.equal(mine.headers.get('cache-control'), 'no-store');
  await until(async () => (await call('Rosa Lane', 'GET', `docs/${id}/log`)).log.some(l => l.what === 'file given' && l.who === 'Ben'));
});
test('only who manages the document puts, sees or removes it; others learn nothing of it', async () => {
  const { id, file } = await kept(), none = randomUUID();
  assert.equal((await put('Ben', id, file)).status, 403); assert.deepEqual(await put('Dan Moss', id, file), await put('Dan Moss', none, file)); assert.equal((await put(null, id, file)).status, 401);
  for (const [m, p, b] of [['DELETE', 'file'], ['GET', 'file/about'], ['POST', 'file/links', { until: clock + DAY }], ['DELETE', `file/links/${none}`]]) { const r = await call('Dan Moss', m, `docs/${id}/${p}`, b); assert.equal(r.status, 404); assert.deepEqual(r, await call('Dan Moss', m, `docs/${none}/${p}`, b)); assert.equal((await call('Ben', m, `docs/${id}/${p}`, b)).status, 403); }
  const no = await get('Eve', id); assert.equal(no.status, 403); assert.deepEqual(no, await get('Eve', none)); assert.equal((await get(null, id)).status, 401);
  assert.ok(!(await call('Eve', 'GET', 'files/mine')).docs.some(d => d.id === id)); assert.ok((await call('Ben', 'GET', 'files/mine')).docs.some(d => d.id === id));
  assert.equal((await put('Root', id, file)).status, 200); assert.equal((await about(id)).file.by, 'Root');
});
test('a newer copy replaces the older one whole; removing it leaves access alone', async () => {
  const { id } = await kept(), n = there().length, file = locked(id, 5000); await put('Rosa Lane', id, file); assert.equal(there().length, n); assert.ok((await get('Ben', id)).bytes.equals(file));
  assert.equal((await put('Rosa Lane', id, Buffer.from('%PDF-1.7 no'))).status, 415); assert.ok((await get('Ben', id)).bytes.equals(file));
  assert.equal((await call('Rosa Lane', 'DELETE', `docs/${id}/file`)).status, 200); assert.equal(there().length, n - 1); assert.equal((await get('Ben', id)).code, 'no-file'); assert.equal((await call('Rosa Lane', 'DELETE', `docs/${id}/file`)).status, 404);
  assert.equal((await call('Ben', 'POST', `docs/${id}/open`, { device: { id: 'device-of-the-test-01', label: 'Desk' } })).status, 200);
});
test('the limits: one file, all files and the disk, also for a file that does not say its size', async () => {
  const id = await protect(), n = there().length; await call('Root', 'POST', 'files', { each: 1, all: 2 });
  try {
    assert.equal((await put('Rosa Lane', id, locked(id, MB + 10))).code, 'too-big');
    /* (in pieces, without a length: counted while it arrives) */
    const pieces = (bytes, half) => new Promise((yes, no) => { const r = request(`${base}/api/docs/${id}/file`, { method: 'PUT', headers: auth('Rosa Lane') }, a => { let t = ''; a.on('data', c => { t += c; }); a.on('end', () => yes({ status: a.statusCode, ...JSON.parse(t) })); }); r.on('error', no); if (half) { r.write(bytes); setTimeout(() => { r.destroy(); yes(null); }, 100); } else { for (let i = 0; i < bytes.length; i += 60_000) r.write(bytes.subarray(i, i + 60_000)); r.end(); } });
    assert.equal((await pieces(locked(id, MB + 500_000))).code, 'too-big'); assert.equal(there().length, n);
    assert.equal((await pieces(locked(id, 900_000))).status, 200); const other = await protect(); assert.equal((await put('Rosa Lane', other, locked(other, 900_000))).status, 200);
    const third = await protect(); assert.equal((await put('Rosa Lane', third, locked(third, 900_000))).code, 'full');
    /* (the one it takes the place of gives its room back) */
    assert.equal((await put('Rosa Lane', other, locked(other, 950_000))).status, 200); await call('Rosa Lane', 'DELETE', `docs/${other}/file`);
    const free = store.files.free; store.files.free = () => 400 * MB; try { assert.equal((await put('Rosa Lane', third, locked(third))).code, 'full'); } finally { store.files.free = free; }
    /* cut off in the middle: the old one stays, nothing is left lying about */
    const before = there(); await pieces(locked(id, 900_000).subarray(0, 400_000), true); await until(() => there().length === before.length); assert.equal((await get('Ben', id)).status, 200);
  } finally { await call('Root', 'POST', 'files', { each: 100, all: 5120 }); }
});
test('who may open it at that moment gets it: closed, paused, locked down, ended and replaced do not', async () => {
  const { id } = await kept([{ name: 'Ben', rights: [], until: clock + 30 * DAY }]), s = (await link(id)).secret, listed = async () => (await call('Ben', 'GET', 'files/mine')).docs.some(d => d.id === id);
  const shut = async (code, why, alsoLink = true) => { const r = await get('Ben', id); assert.deepEqual([r.status, r.code, r.why], [403, code, why]); assert.equal(await listed(), false); assert.equal((await byLink(s, 'look')).status, alsoLink ? 404 : 200); }, open = async () => { assert.equal((await get('Ben', id)).status, 200); assert.equal(await listed(), true); assert.equal((await byLink(s, 'look')).status, 200); };
  await open();
  await call('Rosa Lane', 'PATCH', `docs/${id}`, { revoked: true }); await shut('revoked'); await call('Rosa Lane', 'PATCH', `docs/${id}`, { revoked: false }); await open();
  await call('Rosa Lane', 'POST', `docs/${id}/limits`, { paused: true }); await shut('revoked', 'paused'); await call('Rosa Lane', 'POST', `docs/${id}/limits`, { paused: false }); await open();
  await call('Rosa Lane', 'POST', `docs/${id}/limits`, { from: clock + DAY }); await shut('revoked', 'not-yet', false); await call('Rosa Lane', 'POST', `docs/${id}/limits`, { from: null }); await open();
  await call('Root', 'POST', 'control/lockdown', { on: true, all: true, reason: 'Test' }); await shut('revoked', 'lockdown'); await call('Root', 'POST', 'control/lockdown', { on: false }); await open();
  await call('Rosa Lane', 'POST', `docs/${id}/revoke`, { name: 'Ben' }); await shut('revoked', undefined, false); await call('Rosa Lane', 'POST', `docs/${id}/people`, { name: 'Ben', rights: [] }); await open();
  const newer = await protect(); store.collections.replace(store.session(tokens['Rosa Lane']), newer, { old: id }); await shut('revoked', 'replaced');
});
test('a link gives the file without signing in, as often as it says, and only its hash is kept', async () => {
  const { id, file } = await kept(), l = await link(id, { times: 2 }); assert.match(l.secret, /^[\w-]{43}$/);
  for (const b of [{ until: null }, { until: clock }, { until: clock + 400 * DAY }, { times: 0 }, { times: 1001 }, { times: 'x' }]) assert.equal((await link(id, b)).status, 400);
  for (const f of readdirSync(dir).filter(f => f.startsWith('rights.db'))) assert.ok(!readFileSync(join(dir, f)).includes(l.secret)); assert.ok(!JSON.stringify(await about(id)).includes(l.secret));
  const used = async () => (await about(id)).links.find(x => x.id === l.id)?.used;
  /* (a mail program that looks at the page uses nothing up; nor does it learn more than the size) */
  for (let i = 0; i < 3; i++) assert.deepEqual(await byLink(l.secret, 'look'), { status: 200, size: file.length }); assert.equal(await used(), 0);
  const r = await byLink(l.secret); assert.ok(r.bytes.equals(file)); assert.ok(!r.headers.get('content-disposition').includes('House')); await until(async () => await used() === 1); assert.equal((await byLink(l.secret)).status, 200); await until(async () => await used() === 2);
  const over = await byLink(l.secret); assert.deepEqual(over, { status: 404, code: 'link-over', message: 'This link does not work any more.' });
  const end = await link(id), old = await link(id, { until: clock + 1000 }), gone = await kept(), none = await link(gone.id); await call('Rosa Lane', 'DELETE', `docs/${id}/file/links/${end.id}`); await call('Rosa Lane', 'DELETE', `docs/${gone.id}/file`); clock += 2000;
  for (const s of [end.secret, old.secret, none.secret, randomBytes(32).toString('base64url'), 'x', null, 7]) for (const what of ['look', 'get']) assert.deepEqual(await byLink(s, what), over);
  const one = await link(id, { times: 1 }), both = await Promise.all([byLink(one.secret), byLink(one.secret)]); assert.equal(both.filter(x => x.status === 200).length, 1); clock += 16 * 60_000;
});
test('whoever hangs up right after the last byte has the file, so it counts', async () => {
  const { id, file } = await kept(), l = await link(id, { times: 1000 }), body = JSON.stringify({ secret: l.secret }), { port } = new URL(base); let whole = 0;
  for (let i = 0; i < 80; i++) await new Promise((yes, no) => {
    let n = 0, head = ''; const s = connect(port, '127.0.0.1', () => s.write(`POST /api/files/link/get HTTP/1.1\r\nHost: ${new URL(base).host}\r\nContent-Type: application/json\r\nContent-Length: ${body.length}\r\n\r\n${body}`));
    s.on('error', no); s.on('data', c => { if (n || head.includes('\r\n\r\n')) n += c.length; else { head += c.toString('latin1'); const at = head.indexOf('\r\n\r\n'); if (at >= 0) n = head.length - at - 4; } if (n >= file.length) { whole++; s.destroy(); yes(); } });
  });
  assert.equal(whole, 80); let used = 0; await until(async () => (used = (await about(id)).links[0].used) === 80).catch(() => {}); assert.equal(used, 80);
});
test('wrong links make the address wait, and no way in for guessing them; signing in still works', async () => {
  const { id } = await kept(), l = await link(id); for (let i = 0; i < 30; i++) assert.equal((await byLink(randomBytes(32).toString('base64url'), 'look')).status, 404);
  assert.equal((await byLink(l.secret)).status, 429); assert.equal((await call(null, 'POST', 'login', { name: 'Ben', password: PASS })).status, 200); clock += 16 * 60_000; assert.equal((await byLink(l.secret)).status, 200);
});
test('one person gets a few at a time, a slow one holds nothing up, and stopping early uses no link up', async () => {
  const id = await protect(), file = locked(id, 30 * MB); await put('Rosa Lane', id, file); const l = await link(id, { times: 1 });
  const slow = (path, options, body) => new Promise((yes, no) => { const r = request(`${base}/api/${path}`, options, a => { a.pause(); a.on('error', () => {}); yes({ status: a.statusCode, stop: () => r.destroy() }); }); r.on('error', no); r.end(body); });
  const all = []; for (let i = 0; i < 4; i++) all.push(await slow(`docs/${id}/file`, { headers: auth('Ben') })); assert.deepEqual(all.map(a => a.status), [200, 200, 200, 200]);
  assert.equal((await get('Ben', id)).code, 'busy'); assert.equal((await call('Rosa Lane', 'POST', `docs/${id}/people`, { name: 'Eve', rights: [] })).status, 200); assert.equal((await get('Eve', id)).status, 200);
  const s = await slow('files/link/get', { method: 'POST', headers: { 'Content-Type': 'application/json' } }, JSON.stringify({ secret: l.secret })); assert.equal(s.status, 200); assert.equal((await byLink(l.secret)).code, 'busy');
  for (const a of [...all, s]) a.stop(); await until(async () => (await byLink(l.secret)).status === 200); await until(async () => (await about(id)).links[0].used === 1); await until(async () => (await get('Ben', id)).status === 200);
  await call('Rosa Lane', 'DELETE', `docs/${id}/file`);
});
test('names that can be saved, in every alphabet', () => {
  assert.equal(safeName('../a\\b:c*?"<>|'), 'a b c.pdf'); assert.equal(safeName('Plan.PDF'), 'Plan.pdf'); assert.equal(safeName('CON'), '_CON.pdf'); assert.equal(safeName(' .. '), 'Document.pdf'); assert.equal(safeName('a\u202efdp\r\nX: y'), 'afdpX y.pdf'); assert.ok(safeName('\u{1F600}'.repeat(300)).length < 210); safeName('\ud800');
  const a = attachment(safeName('Règles "maison" 家規 100%')); assert.match(a, /^[\x20-\x7e]+$/); assert.equal(decodeURIComponent(/UTF-8''(.+)$/.exec(a)[1]), 'Règles maison 家規 100%.pdf');
});
test('a long list comes in parts, each document once', async () => {
  const ids = []; for (let i = 0; i < 55; i++) { clock += 1; ids.push((await kept([{ name: 'Eve', rights: [] }], `Sheet ${i}`)).id); }
  const a = await call('Eve', 'GET', 'files/mine'), b = await call('Eve', 'GET', `files/mine?after=${a.docs.at(-1).id}`); assert.equal(a.docs.length, 50); assert.equal(a.more, true); assert.equal(b.more, false); assert.equal(new Set([...a.docs, ...b.docs].map(d => d.id)).size, a.docs.length + b.docs.length); for (const id of ids) assert.ok([...a.docs, ...b.docs].some(d => d.id === id));
});
test('switched off, nobody gets anything; a start clears leftovers; a restore works without the files and with them', async () => {
  const { id, file } = await kept(), l = await link(id); await call('Root', 'POST', 'files', { on: false });
  assert.equal((await get('Ben', id)).code, 'files-off'); assert.equal((await byLink(l.secret)).code, 'link-over'); assert.equal((await about(id)).file.here, true); await call('Root', 'POST', 'files', { on: true });
  const at = mkdtempSync(join(tmpdir(), 'rights-f-')), bak = join(at, 'one.bak'), to = join(at, 'data'); let s2, v2;
  try {
    const { DatabaseSync } = await import('node:sqlite'), db = new DatabaseSync(join(dir, 'rights.db')); db.exec("PRAGMA busy_timeout = 5000; INSERT INTO files_gone (name) VALUES ('left.pdf')"); db.close();
    for (const f of ['left.pdf', 'left.pdf.part', 'other.pdf.part', 'theirs.pdf']) writeFileSync(join(dir, 'files', f), 'x');
    /* (a backup beside the running server clears nothing) */
    backup(dir, bak, 'only a test passphrase', () => clock); assert.ok(there().includes('left.pdf.part'));
    restore(bak, to, 'only a test passphrase', () => clock); s2 = openStore(to, () => clock); s2.started();
    const rosa = { id: s2.users().find(u => u.name === 'Rosa Lane').id, name: 'Rosa Lane', role: 'author' }, ben = { id: s2.users().find(u => u.name === 'Ben').id };
    assert.equal(s2.files.about(rosa, id).file.here, false); assert.equal(s2.files.settings().used, 0); assert.ok(s2.files.settings().lost > 0); assert.equal((await s2.files.mine(ben)).docs.length, 0); await assert.rejects(s2.files.get(ben, id, {}), { code: 'file-gone' }); assert.equal(s2.checkKeys() > 0, true); s2.close();
    cpSync(join(dir, 'files'), join(to, 'files'), { recursive: true }); s2 = openStore(to, () => clock); v2 = await listen(s2); assert.equal(s2.files.settings().lost, 0); assert.ok(s2.files.settings().used >= file.length); assert.equal(s2.files.about(rosa, id).file.here, true);
    const left = readdirSync(join(to, 'files')); assert.ok(left.includes('theirs.pdf')); assert.ok(!left.some(f => f.endsWith('.part')));
    store.started(); assert.ok(there().includes('theirs.pdf')); assert.ok(!there().some(f => f.startsWith('left') || f.endsWith('.part'))); assert.equal((await get('Ben', id)).status, 200);
  } finally { v2?.closeAllConnections(); v2?.close(); s2?.close(); rmSync(at, { recursive: true, force: true, maxRetries: 3 }); }
});
test('the screens: switching on, putting the file, a link shown once, and all removed', async () => {
  assert.deepEqual(wrongIn('parts/files.js'), []); const s = browser('https://rights.example'), moved = [], store_ = new Map([['rights', tokens['Rosa Lane']]]);
  globalThis.sessionStorage = { getItem: k => store_.get(k) ?? null }; globalThis.XMLHttpRequest = class { upload = {}; open(m, p) { this.path = p; } setRequestHeader() {} async send(f) { const r = await fetch(`${base}${this.path}`, { method: 'PUT', headers: auth('Rosa Lane'), body: f }); this.status = r.status; this.responseText = await r.text(); this.onload(); } };
  const api = who => async (m, p, b) => { const r = await call(who, m, p, b); if (r.status !== 200) throw new Error(r.message); return r; }, part = async (who, role) => (await load('parts/files.js')).default({ ...(await shared({ api: api(who), me: { name: who, role }, screen: s, moved })), show: async () => {}, move: async (...a) => { moved.push(a); }, oneDoc: async id => (await api(who)('GET', `docs?id=${id}`)).docs[0], toggle: (icon, title, text, on, change) => { const b = document.createElement('button'); b.type = 'button'; b.append(title); b.addEventListener('click', () => change(!on)); return b; } });
  const admin = await part('Root', 'admin'), rosa = await part('Rosa Lane', 'author'), ben = await part('Ben', 'reader');
  await call('Root', 'POST', 'files', { on: false }); const id = await protect([{ name: 'Ben', rights: [] }], 'Garden plan'), d = (await api('Rosa Lane')('GET', `docs?id=${id}`)).docs[0]; assert.deepEqual(await rosa.docCards(d), []);
  s.show(await admin.pages.files()); assert.match(s.text(), /whoever controls its computer could open the files kept here/); assert.match(s.text(), /not in the backup/); await s.press('Keep locked files'); assert.equal((await call('Root', 'GET', 'files')).on, true);
  s.show(await admin.pages.files()); await s.type('all', '2.5'); await s.press('Save'); assert.equal((await call('Root', 'GET', 'files')).all, 2560); s.show(await admin.backupCards()); assert.match(s.text(), /not in the backup/);
  s.show(await rosa.docCards(d)); assert.ok(!s.has('Make a link')); const pick = s.all().find(e => e.type === 'file');
  const choose = async f => { pick.files = [new File([f], 'x.pdf')]; await pick.fire('change'); return s.message.textContent; };
  assert.match(await choose(Buffer.from('%PDF-1.7 plain')), /not locked/); assert.match(await choose(locked(randomUUID())), /another document/); assert.match(await choose(locked(id, 100, { origin: 'https://else.example' })), /another address/); assert.match(await choose(locked(id)), /is here now/);
  s.show(await rosa.docCards(d)); assert.match(s.text(), /The locked file is here/); s.show(await rosa.pages.link(id)); await s.tick('Once'); await s.press('Make the link');
  const field = s.all().find(e => e.attributes['aria-label'] === 'The link'), secret = /^https:\/\/rights\.example\/view#file=([\w-]{43})$/.exec(field.value)[1]; assert.ok(s.has('Copy')); assert.ok(s.all().some(e => e.attributes['aria-label'] === 'QR code for the link'));
  const mail = s.all().find(e => e.href.startsWith('mailto:?')); assert.ok(decodeURIComponent(mail.href).includes(field.value)); assert.equal((await byLink(secret, 'look')).status, 200);
  s.show(await rosa.docCards(d)); assert.ok(!s.text().includes(secret)); assert.match(s.text(), /Used 0 of 1/); await s.press('End it'); assert.equal((await byLink(secret, 'look')).status, 404);
  s.show(await ben.homeCards()); assert.match(s.text(), /Garden plan/); assert.ok(s.all().some(e => e.href === `/view#doc=${id}`)); assert.deepEqual(await rosa.homeCards(), []);
  s.show(await admin.pages.files()); await s.press('Remove all files'); assert.deepEqual((await call('Root', 'GET', 'files')).files, 0); assert.deepEqual(there(), ['theirs.pdf'].filter(f => there().includes(f)));
});
