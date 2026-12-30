/* AppDoor before the assistant's key: what it lets through, when, and that everything still works without it. The server is a
   stand-in here, so that what reaches it can be counted; assistants.test.mjs has the real one. */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const HERE = fileURLToPath(new URL('..', import.meta.url)), KEY = `pdfbrick_assistant_${'A'.repeat(43)}`, PLAN = '00000000-0000-4000-8000-000000000001', DOC = '00000000-0000-4000-8000-000000000002';
let web, base, folder, may, seen, kept;
before(async () => {
  folder = mkdtempSync(join(tmpdir(), 'rights-door-'));
  web = createServer((req, res) => {
    const path = req.url.split('?')[0], answer = (status, v) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(v)); }; seen.push(`${req.method} ${path}`); req.resume();
    if (req.headers.authorization !== `Bearer ${KEY}`) return answer(401, { message: 'No.' });
    if (path === '/api/assistant/about') return may ? answer(200, { name: 'Helper', may }) : answer(503, { message: 'Not now.' });
    if (path === '/api/assistant/documents') return answer(200, { documents: [{ id: DOC, title: 'Plan', owner: 'Ann Field', created: 1.9e12 }], next: null });
    if (path === '/api/assistant/plans' && req.method === 'POST') return answer(200, { id: PLAN, state: 'waiting', steps: [] });
    if (path === `/api/assistant/plans/${PLAN}`) return kept ? answer(200, { id: PLAN, state: 'waiting' }) : answer(404, { message: 'No such plan.' });
    answer(404, { message: 'There is nothing here.' });
  }); await new Promise(r => web.listen(0, '127.0.0.1', r)); base = `http://127.0.0.1:${web.address().port}`;
});
after(() => { web.close(); web.closeAllConnections(); rmSync(folder, { recursive: true, force: true }); });

function start(file = join(HERE, 'assistant.mjs')) {
  seen = []; kept = true; const child = spawn(process.execPath, [file], { env: { ...process.env, RIGHTS_URL: base, RIGHTS_ASSISTANT_KEY: KEY }, stdio: ['pipe', 'pipe', 'pipe'], timeout: 30_000 }), answers = new Map(), told = []; let err = '', n = 0;
  createInterface({ input: child.stdout }).on('line', l => { const m = JSON.parse(l); if (m.id === undefined) told.push(m.method); else { answers.get(m.id)(m); } }); child.stderr.on('data', d => { err += d; });
  const ended = new Promise(r => child.on('close', code => { r({ code, err }); for (const f of answers.values()) f({ error: { message: `ended: ${err}` } }); }));
  const ask = (method, params) => new Promise(r => { answers.set(++n, r); child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: n, method, params })}\n`); });
  return { told, ask, names: async () => (await ask('tools/list')).result.tools.map(t => t.name), use: async (name, args = {}) => { const { result: r, error } = await ask('tools/call', { name, arguments: args }); return error ? { bad: true, s: error.message } : { bad: !!r.isError, s: r.content[0].text }; }, end: () => { child.stdin.end(); return ended; } };
}
const CHANGE = { reason: 'Test', steps: [{ do: 'close', documents: [DOC] }] }, posts = () => seen.filter(s => s.startsWith('POST'));

test('only looking, unless the person allowed more when the key was made', async () => {
  may = 'look'; const t = start(); try {
    const names = await t.names(); assert.ok(names.includes('find_documents')); assert.ok(names.includes('look_with_a_command')); assert.ok(!names.includes('suggest_changes')); assert.ok(!names.some(n => n.startsWith('appdoor')));
    const r = await t.use('suggest_changes', CHANGE); assert.ok(r.bad); assert.match(r.s, /look things up but not suggest/); assert.deepEqual(posts(), []); assert.match((await t.use('find_documents')).s, /"Plan"/);
    for (const args of [{ find: 5 }, { all: true }, { find: ['a'] }]) assert.ok((await t.use('find_documents', args)).bad, JSON.stringify(args));
  } finally { const e = await t.end(); assert.equal(e.code, 0); assert.equal(e.err, ''); }
});
test('a server that does not say leaves it at looking; allowed later, the app hears of it; taken back, it ends at once', async () => {
  may = null; const t = start(); try {
    assert.ok(!(await t.names()).includes('suggest_changes')); assert.deepEqual(t.told, []);
    may = 'suggest'; assert.ok((await t.names()).includes('suggest_changes')); assert.deepEqual(t.told, ['notifications/tools/list_changed']);
    const r = await t.use('suggest_changes', CHANGE); assert.ok(!r.bad, r.s); assert.match(r.s, /"waiting"/); assert.equal(posts().length, 1);
    may = 'look'; assert.match((await t.use('suggest_changes', CHANGE)).s, /not suggest/); assert.equal(posts().length, 1); assert.ok(!(await t.names()).includes('suggest_changes'));
    may = 'small'; kept = false; const lost = await t.use('suggest_changes', CHANGE); assert.ok(lost.bad); assert.match(lost.s, /how_a_change_stands/); assert.equal(posts().length, 2);
  } finally { await t.end(); }
});
test('one command of the Terminal, to look only', async () => {
  may = 'suggest'; const t = start(); try {
    assert.match((await t.use('look_with_a_command', { line: 'documents' })).s, /Plan/); assert.match((await t.ask('tools/list')).result.tools.find(k => k.name === 'look_with_a_command').description, /who DOCUMENT/);
    for (const line of ['close Plan --yes', 'close Plan', 'give Plan Eve --yes', 'people new Eve', 'nonsense', 'help', '', 'help\nclose Plan --yes']) { const r = await t.use('look_with_a_command', { line }); assert.ok(r.bad, line); }
    assert.deepEqual(posts(), []); assert.ok(seen.every(s => s.split(' ')[1].startsWith('/api/assistant/')));
  } finally { await t.end(); }
});
test('without AppDoor, or with a broken one, everything else works and it says so', async () => {
  const alone = join(folder, 'alone'), broken = join(folder, 'broken'); mkdirSync(alone); cpSync(join(HERE, 'assistant.mjs'), join(alone, 'assistant.mjs'));
  for (const f of ['assistant.mjs', 'src/appdoor.mjs', 'page/commands.js']) cpSync(join(HERE, f), join(broken, f)); writeFileSync(join(broken, 'package.json'), '{"type":"module"}'); mkdirSync(join(broken, 'vendor/appdoor'), { recursive: true }); writeFileSync(join(broken, 'vendor/appdoor/appdoor.js'), 'export const PolicyEngine = 1;');
  may = 'suggest';
  for (const [at, words, commands] of [[alone, /its files are not here/, false], [broken, /AppDoor is not used: it did not start/, true]]) {
    const t = start(join(at, 'assistant.mjs')); try { const names = await t.names(); assert.equal(names.includes('look_with_a_command'), commands); assert.ok(names.includes('suggest_changes')); assert.match((await t.use('find_documents')).s, /"Plan"/); assert.ok(!(await t.use('suggest_changes', CHANGE)).bad); }
    finally { const e = await t.end(); assert.equal(e.code, 0); assert.match(e.err, words); assert.ok(!e.err.includes(KEY)); }
  }
});
