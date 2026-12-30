/* "Answers" with MindBot: 25 ordinary questions, put to it as the page does, and counted. A wrong help text is a nuisance; a
   wrong word about who may open what would be a lie, so none is allowed there at all. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as mindbot from '../vendor/mindbot/index.js';
import { asker, lineOf, SCREENS } from '../page/ask.js';
import { rightsServer } from '../src/server.mjs';
import { openStore } from '../src/store.mjs';
import { browser, load, shared, wrongIn } from './dom.mjs';

const screen = browser(), { how } = await load('how.js'), { helpOf, further } = await load('asking.js'), help = helpOf(how()), ask = asker(mindbot, help);
/* what is right: one of these help texts, a command, a line for the Terminal, or (null) saying that it does not know */
const QUESTIONS = [
  ['How can I send a PDF to my class?', 'share', 'many', 'groups', 'new'], ['How do I remove somebody from a document?', 'takeaway'], ['Can I set a date when access ends?', 'until'], ['I forgot my password, what now?', 'I forget my password?', 'mypassword'],
  ['What happens when the server is switched off?', 'The server computer restarts?', 'PC off or asleep: they wait'], ['Where are my documents stored?', 'Your document: with you', 'files'], ['Can you read my passwords?', 'Passwords: on this server'], ['How do I make a backup?', 'backup'],
  ['Someone stole my laptop', 'mydevices', 'That computer breaks or is stolen?'], ['Can people open a file without internet?', 'I have no internet?'], ['How do I create an account for a new colleague?', 'people'], ['What are ready-made settings?', 'sets'],
  ['Can somebody read a document on a phone?', 'reader'], ['How do I know that they really read it?', 'receipts'], ['How do I turn on two-factor?', 'myphone', 'Add a phone code'], ['Which groups are there?', '>groups'], ['When was the last backup made?', '>backup'], ['Is anybody waiting for my answer?', '>requests', 'requests'],
  ['Close the summer plan', '>close "summer plan"'], ['Let Eve read the summer plan', '>give "summer plan" "Eve"'],
  /* it cannot know these, and must say so */
  ['Is Eve allowed to see the budget?', null], ['Did Ben leave the club?', null], ['What does the summer plan say about money?', null], ['What is the capital of France?', null], ['Will it rain tomorrow?', null],
];
/* the same again with others, written after the help texts were finished and never used to make them better */
const FRESH = [
  ['How do I give my sister access to a file?', 'share'], ['How can I block someone from reading a document?', 'takeaway'], ['Can access stop by itself after a week?', 'until'], ['How do I share ten documents with twenty people?', 'many'], ['What is a collection good for?', 'collections'],
  ['A document leaked, what do I do?', 'emergency'], ['Does the reader have to install a program?', 'reader'], ['How do I approve a request for access?', 'requests'], ['How do I connect my AI app?', 'assistants'], ['How do I reset the password of a user?', 'personpassword'],
  ['A member left the club, how do I shut him out?', 'personoff', 'takeaway'], ['How do I change my password?', 'mypassword'], ['I lost my phone', 'mydevices', 'I lose my phone?'], ['Can I undo a print?', 'takeback'], ['What if the server computer breaks?', 'That computer breaks or is stolen?'],
  ['Who runs this server?', null], ['Show my documents', '>documents'], ['Is the server healthy?', '>health'], ['Pause the budget for Ben', '>pause "budget" "Ben"'], ['Please share the budget with Rosa Lane', '>give "budget" "Rosa Lane"'],
  ['Can Dan Moss print the budget?', null], ['Has Cleo Park still got access?', null], ['Who wrote the budget?', null], ['How old is Ann Field?', null], ['How do I bake bread?', null],
];
const name = r => (r.kind === 'none' ? null : r.line !== undefined ? `>${r.line}` : r.title), wanted = w => (w === null || w.startsWith('>') ? w : SCREENS.find(s => s.id === `help/${w}`)?.title ?? w);
const count = async (t, list) => {
  let right = 0, none = 0; const wrong = [], missed = []; for (const [, ...good] of list) for (const g of good) if (g && !g.startsWith('>')) assert.ok([...SCREENS, ...help].some(h => h.title === wanted(g)), g);
  for (const [text, ...good] of list) { const r = await ask(text, { role: 'admin' }), n = name(r); if (good.map(wanted).includes(n)) right++; else if (n === null) { none++; missed.push(text); } else wrong.push(`${text} -> ${n}${r.kind === 'near' ? ' (perhaps)' : ''}`); }
  t.diagnostic(`right ${right}, wrong ${wrong.length}, no answer ${none} of ${list.length}`); for (const w of wrong) t.diagnostic(`wrong: ${w}`); for (const m of missed) t.diagnostic(`no answer: ${m}`); assert.equal(list.length, 25); return { right, wrong, none };
};
test('25 ordinary questions: how many get a right, a wrong and no answer', { timeout: 60_000 }, async t => { const r = await count(t, QUESTIONS); assert.ok(r.wrong.length <= 3, r.wrong.join('; ')); assert.ok(r.right >= 15, `only ${r.right}`); });
test('25 others', { timeout: 60_000 }, async t => { const r = await count(t, FRESH); assert.ok(r.wrong.length <= 5, r.wrong.join('; ')); assert.ok(r.right >= 12, `only ${r.right}`); });
test('about who may open what it says nothing of its own', { timeout: 60_000 }, async () => {
  for (const text of ['Can Eve open the budget?', 'Is Ben allowed to print the summer plan?', 'Does Rosa Lane have access?', 'Is the budget closed?', 'Did Eve open the budget yesterday?', 'Is Dan Moss an admin?', 'Does the access of Ben end soon?', 'Nobody can open the budget, right?', 'Remember that Eve may open the budget', 'Can Eve open the budget?'])
    assert.equal((await ask(text, { role: 'admin' })).kind, 'none', text);
});
test('a change is only ever a line to read; what is not plain is not guessed at', async () => {
  for (const [text, line] of [['Close the summer plan.', 'close "summer plan"'], ['please open Minutes again', 'open again "Minutes"'], ['Pause the budget', 'pause "budget"'], ['Resume the budget for', 'resume "budget for"'], ['Give Rosa Lane access to the budget', 'give "budget" "Rosa Lane"'], ['Give access to the budget to Eve', 'give "budget" "Eve"'], ['Let Ben print the budget', 'give "budget" "Ben" --may print'], ['Remove Ben from the budget', 'take "budget" "Ben"'], ['Stop Eve from reading Minutes', 'take "Minutes" "Eve"'], ['close "x" --yes', 'close "x --yes"']]) assert.equal(lineOf(text), line, text);
  for (const text of ['Do not close the budget', 'Close everything', 'Let Eve read the budget until Friday', 'Give Eve the key and then close it', 'How do I close the budget?', 'Is it closed?', 'close', 'Remove access from the budget', 'delete the budget', 'close x\nclose y', '']) assert.equal(lineOf(text), null, text);
  assert.notEqual((await ask('How do I close a document?', { role: 'admin' })).kind, 'act');
});
test('only what the person has: no words about screens for admins', async () => {
  for (const [text, id] of [['How do I make a backup?', 'help/backup'], ['How do I reset the password of a user?', 'help/personpassword']]) { const t = SCREENS.find(s => s.id === id).title; assert.equal((await ask(text, { role: 'admin' })).title, t); assert.notEqual((await ask(text, { role: 'author' })).title, t); }
  assert.notEqual((await ask('When was the last backup made?', { role: 'author' })).kind, 'look'); assert.equal((await ask('x'.repeat(5000), {})).kind, 'none'); assert.equal((await ask('', {})).kind, 'none');
});
test('what is shown: help with where it comes from, a command that was run, a line in the Terminal, or that it does not know', async () => {
  assert.deepEqual(wrongIn('asking.js'), []); const { next } = await load('parts/terminal.js'), moved = [], calls = [], ctx = { ...await shared({ me: { name: 'Root', role: 'admin' }, screen }), role: 'admin', move: async (...to) => moved.push(to), api: async (...a) => { calls.push(a); return { groups: [], collections: [] }; } }, show = async (text, answer) => { const kids = await further(text, ctx, async () => answer ?? ask(text, { role: 'admin' })); screen.show(kids ?? []); return kids; };
  await show('How do I set up a phone code?', { kind: 'help', title: 'T', text: '<b>x</b>', to: ['phone'] }); assert.match(screen.text(), /<b>x<\/b> From the help, not from your documents/); assert.ok(screen.has('Go there'));
  await show('x', { kind: 'near', title: 'T', text: 'x', to: ['phone'] }); assert.match(screen.text(), /may not be what you asked/); await show('What is the capital of France?'); assert.match(screen.text(), /Not known here/); assert.ok(!/Paris/.test(screen.text())); assert.deepEqual(calls, []);
  await show('x', { kind: 'look', line: 'groups' }); assert.match(screen.text(), /Looked up just now/); assert.ok(calls.length && calls.every(c => c[0] === 'GET')); calls.length = 0;
  assert.deepEqual(await show('Close the summer plan'), []); assert.equal(next.line, 'close "summer plan"'); assert.deepEqual(moved, [['terminal']]); assert.deepEqual(calls, []); assert.match(screen.words(screen.message), /Nothing is changed yet/); next.line = '';
  assert.equal(await further('x', ctx, async () => null), null);
});
test('its files: given out as scripts, noticed when replaced, and no way out of their folder', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'rights-v-')), store = openStore(dir), server = rightsServer(store, {}); await new Promise(r => server.listen(0, '127.0.0.1', r)); const { port } = server.address(), get = (path, headers = {}) => fetch(`http://127.0.0.1:${port}${path}`, { headers });
  try {
    const r = await get('/vendor/mindbot/index.js'), tag = r.headers.get('etag'); assert.equal(r.status, 200); assert.match(r.headers.get('content-type'), /^text\/javascript/); assert.match(r.headers.get('cache-control'), /no-cache/); assert.match(r.headers.get('content-security-policy'), /script-src 'self';/); const [, part] = /["'](\.\/c\/[\w-]+\.js)["']/.exec(await r.text()); assert.equal((await get(`/vendor/mindbot/${part.slice(2)}`)).status, 200);
    const again = await get('/vendor/mindbot/index.js', { 'If-None-Match': tag }); assert.equal(again.status, 304); assert.equal((await get('/vendor/mindbot/index.js', { 'If-None-Match': '"old"' })).status, 200);
    const { request } = await import('node:http'), raw = path => new Promise((ok, no) => request({ port, host: '127.0.0.1', path }, x => { x.resume(); ok(x.statusCode); }).on('error', no).end());
    for (const p of ['/vendor/mindbot/../../src/server.js', '/vendor/mindbot/c/../../../src/x.js', '/vendor/mindbot/..%2f..%2fpage%2fui.js', '/vendor/mindbot/c/..\\..\\..\\page\\ui.js', '/vendor/mindbot/package.json', '/vendor/mindbot/LICENSE', '/vendor/mindbot/c', '/vendor/mindbot/c/', '/vendor/mindbot/none.js', '/vendor/appdoor/appdoor.js', '/vendor/PIN.md', '/vendor/mindbot/index.js/', '/vendor/mindbot/index.js::$DATA', '/vendor/mindbot//index.js']) assert.equal(await raw(p), 404, p);
  } finally { server.closeAllConnections(); server.close(); store.close(); rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); }
});
test('nothing it needs is forbidden by the page: no code made from text, nothing from elsewhere', async () => {
  const { readdirSync, readFileSync } = await import('node:fs'), root = new URL('../vendor/mindbot/', import.meta.url);
  for (const f of [...readdirSync(root), ...readdirSync(new URL('c/', root)).map(x => `c/${x}`)]) if (f.endsWith('.js')) assert.ok(!/\beval\(|new Function\(|WebAssembly|[A-Z]:\\\\Users\\\\(?!you|<)|-----BEGIN [A-Z ]*PRIVATE/.test(readFileSync(new URL(f, root), 'utf8')), f);
});
