/* The Terminal: on the page, and without a window as a program that is really started. */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough, Writable } from 'node:stream';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { randomBytes } from 'node:crypto';
import { openStore } from '../src/store.mjs';
import { rightsServer } from '../src/server.mjs';
import { codeAt } from '../src/codes.mjs';
import { main } from '../terminal.mjs';
import { browser, load, shared, wrongIn } from './dom.mjs';

const PASS = 'test-only-password', key = randomBytes(32).toString('base64'), tokens = {}, FILE = fileURLToPath(new URL('../terminal.mjs', import.meta.url));
let clock = Date.UTC(2030, 0, 1), dir, store, server, base, k, secret;
const api = who => async (method, path, body) => { const r = await fetch(`${base}/api/${path}`, { method, headers: { Authorization: `Bearer ${tokens[who]}`, ...(body && { 'Content-Type': 'application/json' }) }, body: body && JSON.stringify(body) }), v = await r.json(); if (!r.ok) throw Object.assign(new Error(v.message), { code: v.code }); return v; };
const un32 = s => { const L = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'; let bits = ''; for (const c of s) bits += L.indexOf(c).toString(2).padStart(5, '0'); return Buffer.from(bits.match(/.{8}/g).map(b => parseInt(b, 2))); };
before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'rights-t-')); store = openStore(join(dir, 'data'), () => clock); server = rightsServer(store, { now: () => clock }); server.keepAliveTimeout = 300_000; await new Promise(r => server.listen(0, '127.0.0.1', r)); base = `http://127.0.0.1:${server.address().port}`;
  for (const [name, role] of [['Rosa Lane', 'admin'], ['Ann Field', 'author'], ['Ben', 'reader']]) { await store.addUser('test', { name, password: PASS, role }); tokens[name] = (await store.login(name, PASS)).token; }
  await api('Ann Field')('POST', 'docs', { title: 'Summer plan', key, people: [{ name: 'Ben', rights: [] }] }); k = (await api('Ann Field')('POST', 'assistants', { name: 'Night job', may: 'suggest' })).secret;
  const { secret: s } = await api('Rosa Lane')('POST', 'second/start', { password: PASS }); secret = un32(s); await api('Rosa Lane')('POST', 'second/confirm', { code: codeAt(secret, Math.floor(clock / 30_000)) }); clock += 30_000;
});
after(() => { server.closeAllConnections(); server.close(); store.close(); rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); });

/* ---- on the page */
async function screen(who, role) { const s = browser(base), copies = [], { default: make } = await load('parts/terminal.js'), part = make({ ...await shared({ api: api(who), me: { name: who, role }, screen: s }), copyAddress: t => copies.push(t) }), show = async () => s.show(await part.pages.terminal()); await show(); const line = () => s.main.querySelector('input'); return { s, part, copies, show, line, send: async t => { line().value = t; await s.press('Send'); }, key: k2 => line().fire('keydown', { key: k2 }) }; }
test('the page: what is typed is answered as text, and a change asks first', async () => {
  assert.deepEqual(wrongIn('parts/terminal.js'), []); const p = await screen('Ann Field', 'author');
  assert.deepEqual(p.part.nav[0].slice(0, 1).concat(p.part.nav[0][3]), ['terminal', 'author']); await p.send('who summer'); assert.match(p.s.text(), /Ben: read, no end date/); await p.s.press('Copy'); assert.match(p.copies[0], /^Who can open Summer plan:/);
  await api('Ann Field')('POST', 'docs', { title: '<img src=x onerror=alert(1)>', key }); await p.send('documents img'); assert.match(p.s.text(), /<img src=x onerror=alert\(1\)>/); assert.equal(p.s.main.querySelectorAll('img').length, 0);
  await p.send('take "Summer plan" Ben --yes'); assert.match(p.s.text(), /Taken away from Ben/); await p.send('give "Summer plan" Ben'); assert.match(p.s.text(), /Ben can open Summer plan now/);
  await p.s.press('My documents'); assert.match(p.s.text(), /2 documents:/); await p.s.press('Let someone open a document'); assert.equal(p.line().value, 'give '); await p.send('health'); assert.match(p.s.text(), /Only an admin can do this/);
});
test('the page: the arrows bring lines back, Tab completes and never holds anyone, and nobody sees the lines of another', async () => {
  const p = await screen('Ann Field', 'author'); await p.send('me'); await p.send('groups'); p.line().value = 'dra'; await p.key('ArrowUp'); assert.equal(p.line().value, 'groups'); await p.key('ArrowUp'); assert.equal(p.line().value, 'me'); await p.key('ArrowUp'); assert.equal(p.line().value, 'me'); await p.key('ArrowDown'); await p.key('ArrowDown'); assert.equal(p.line().value, 'dra');
  p.line().value = 'who sum'; await p.key('Tab'); assert.equal(p.line().value, 'who "Summer plan" '); let held = 0; const tab = () => p.line().fire('keydown', { key: 'Tab', preventDefault() { held++; } }); p.line().value = 'zzz'; await tab(); assert.equal(held, 1); await tab(); assert.equal(held, 1); p.line().value = ''; await tab(); assert.equal(held, 1);
  await p.show(); assert.match(p.s.text(), /Garden|No group/); const { default: make } = await load('parts/terminal.js'), s = browser(base), who = { name: 'Ann Field', role: 'author' }, part = make({ ...await shared({ api: api('Ann Field'), me: who, screen: s }), copyAddress() {} }); s.show(await part.pages.terminal()); s.main.querySelector('input').value = 'me'; await s.press('Send'); assert.match(s.text(), /You are Ann Field/); who.name = 'Rosa Lane'; s.show(await part.pages.terminal()); assert.ok(!s.text().includes('Ann Field'));
});
test('the server gives the catalog out, as the page asks for it', async () => { for (const f of ['commands.js', 'parts/terminal.js']) { const r = await fetch(`${base}/${f}`); assert.equal(r.status, 200, f); assert.match(r.headers.get('content-type'), /javascript/); } });

/* ---- without a window */
const start = (args, env = {}) => { const { RIGHTS_URL, RIGHTS_ASSISTANT_KEY, ...rest } = process.env; return new Promise(done => { const c = execFile(process.execPath, [FILE, ...args], { env: { ...rest, ...env }, timeout: 30_000 }, (e, out, err) => done({ code: e ? e.code : 0, out, err })); c.stdin.end(); }); };
test('a program with an assistant\'s key: looks, suggests, and ends with the right number', async () => {
  const env = { RIGHTS_ASSISTANT_KEY: k }; let r = await start(['--server', base, 'who', 'Summer plan'], env); assert.equal(r.code, 0, r.err); assert.match(r.out, /Ben: read/); r = await start(['--server', base, 'documents', 'summer', '--json'], env); assert.equal(JSON.parse(r.out).data.documents[0].title, 'Summer plan');
  r = await start(['close', 'Summer plan'], { ...env, RIGHTS_URL: base }); assert.equal(r.code, 3, r.err); assert.match(r.out, /waits until a person says yes/); r = await start(['--server', base, 'who', 'winter'], env); assert.equal(r.code, 1); assert.equal(r.out, ''); assert.match(r.err, /no document called/);
  r = await start(['--server', base, 'clsoe', 'x'], env); assert.equal(r.code, 2); assert.match(r.err, /Did you mean: close/); r = await start(['--server', base, 'health'], env); assert.equal(r.code, 2); assert.match(r.err, /assistant cannot/); r = await start(['--server', base], env); assert.equal(r.code, 0); assert.match(r.out, /documents: Lists/);
  const f = join(dir, 'key'); writeFileSync(f, `${k}\n`, { mode: 0o600 }); r = await start(['--server', base, '--key-file', f, 'me']); assert.equal(r.code, 0, r.err); assert.match(r.out, /Night job, acting for Ann Field/);
});
test('settings that are not safe are refused, and no secret is said again', async () => {
  for (const [args, env, words] of [[['--server', 'http://rights.example.com', 'me'], { RIGHTS_ASSISTANT_KEY: k }, /https/], [['me'], { RIGHTS_ASSISTANT_KEY: k }, /--server/], [['--server', base, 'me'], {}, /Nobody is here to sign in/], [['--server', base, '--password', PASS, 'me'], {}, /never goes in the command line/], [['--server', base, `--key=${k}`, 'me'], {}, /never goes/], [['--server', base, 'me'], { RIGHTS_ASSISTANT_KEY: tokens['Ann Field'] }, /not the key of an assistant/], [['--server', base, '--key-file', join(dir, 'none'), 'me'], {}, /cannot be read/], [['--server', base, '--fast', 'me'], {}, /not known/]]) {
    const r = await start(args, env); assert.equal(r.code, 2, args.join(' ')); assert.match(r.err, words); for (const s of [k, PASS, tokens['Ann Field']]) assert.ok(!(r.out + r.err).includes(s)); }
});
/** Somebody at the keyboard: each answer is typed when its question is on the screen. */
async function sitting(args, answers) {
  const input = Object.assign(new PassThrough(), { isTTY: true, isRaw: false, setRawMode(v) { this.isRaw = v; return this; } }), raw = []; let out = '', seen = '', i = 0;
  const notes = Object.assign(new Writable({ write(c, _, done) { seen += c; while (answers[i] && seen.includes(answers[i][0])) { const [q, a] = answers[i++]; seen = seen.slice(seen.indexOf(q) + q.length); setImmediate(() => { raw.push([q, input.isRaw]); input.write(a); }); } all += c; done(); } }), { isTTY: true, columns: 80 }); let all = '';
  const code = await main(['--server', base, ...args], { env: {}, input, output: new Writable({ write(c, _, done) { out += c; done(); } }), notes }); return { code, out, notes: all, raw };
}
test('a person signs in at the prompt, with the phone code, and nothing secret is shown or kept', async () => {
  const sessions = () => { const db = new DatabaseSync(join(dir, 'data', 'rights.db'), { readOnly: true }); try { return db.prepare('SELECT count(*) AS n FROM sessions').get().n; } finally { db.close(); } }, before = sessions(), c = codeAt(secret, Math.floor(clock / 30_000)); let r = await sitting(['health'], [['Name: ', 'Rosa Lane\r'], ['Password: ', `${PASS}x\u007f\r`], ['Code from your phone: ', `${c}\r`]]);
  assert.equal(r.code, 0, r.notes); assert.match(r.out, /database/); assert.ok(!(r.out + r.notes).includes(PASS)); assert.ok(!(r.out + r.notes).includes(c)); assert.ok(r.raw.filter(x => x[0] !== 'Name: ').every(x => x[1])); assert.equal(sessions(), before);
  r = await sitting(['me'], [['Name: ', 'Ann Field\r'], ['Password: ', 'wrong-password\r']]); assert.equal(r.code, 1); assert.match(r.notes, /name or password is wrong/); r = await sitting(['me'], [['Name: ', 'Ann Field\r'], ['Password: ', '\u0003']]); assert.equal(r.code, 1);
  assert.ok(!readdirSync(dir).some(f => f !== 'data' && f !== 'key'));
});
test('a person is asked before a change, and can go on with one command after another', async () => {
  const me = [['Name: ', 'Ann Field\r'], ['Password: ', `${PASS}\r`]]; let r = await sitting(['close', 'Summer plan'], [...me, ['(y/n) ', 'n\r']]); assert.equal(r.code, 1); assert.match(r.notes, /Close Summer plan to everyone\?/); assert.match(r.notes, /can no longer open 1 document/);
  r = await sitting([], [...me, ['> ', 'close "Summer plan"\r'], ['(y/n) ', 'y\r'], ['> ', 'documents summer\r'], ['> ', 'open again "Summer plan" --yes\r'], ['> ', 'exit\r']]); assert.equal(r.code, 0, r.notes); assert.match(r.out, /Closed to everyone: Summer plan[\s\S]*, closed to everyone[\s\S]*Open again: Summer plan/);
  const src = readFileSync(FILE, 'utf8') + readFileSync(new URL('../src/connect.mjs', import.meta.url), 'utf8'); assert.ok(!/writeFile|appendFile|child_process/.test(src));
});
