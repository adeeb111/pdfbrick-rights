/* What keeps a server alive for years: checked backups by themselves, renewed certificates, refusing to go back a
   version, a health answer, thousands of documents, and nothing lost when the computer stops at any moment. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { connect } from 'node:tls';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { DOCS_AT_ONCE, openStore } from '../src/store.mjs';
import { rightsServer } from '../src/server.mjs';
import { backup, checkBackup, restore } from '../src/backup.mjs';
import { autoBackup, backupDaily, backupSettings, renewedCertificate } from '../src/upkeep.mjs';

const DAY = 86_400_000, PASS = 'test-only-password', PHRASE = 'a long test passphrase', KEY = randomBytes(32).toString('base64');
const folder = async work => { const d = mkdtempSync(join(tmpdir(), 'rights-up-')); try { return await work(d); } finally { rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } };
const withStore = (d, now) => { const s = openStore(join(d, 'data'), now); return s; };
const admin = async s => { await s.addUser('test', { name: 'Root', password: PASS, role: 'admin' }); return { id: s.users()[0].id, name: 'Root', role: 'admin' }; };
const listening = async (s, on = {}) => { const server = rightsServer(s, on); await new Promise(r => server.listen(0, '127.0.0.1', r)); return { server, port: server.address().port, end: () => { server.closeAllConnections(); server.close(); } }; };

test('automatic backups are checked, the oldest go and nothing else, and a failure is told until one works', () => folder(async d => {
  let clock = Date.UTC(2030, 0, 1); const now = () => clock, s = withStore(d, now), root = await admin(s);
  s.addDoc(root, { title: 'Plan', key: KEY });
  const to = join(d, 'backups'), passFile = join(d, 'pass.txt'), set = { to, passFile, keep: 2 }; writeFileSync(passFile, `${PHRASE}\n`);
  assert.throws(() => autoBackup(join(d, 'data'), set, now), /not there/); assert.match(s.status().backupProblem, /not there/);
  mkdirSync(to); writeFileSync(join(to, 'mine.bak'), 'x');
  mkdirSync(join(d, 'data', 'rights-check-cutoff'));
  for (let i = 0; i < 4; i++) { clock += DAY; autoBackup(join(d, 'data'), set, now); }
  assert.deepEqual(readdirSync(join(d, 'data')).filter(f => f.startsWith('rights-check-')), []);
  const files = readdirSync(to).sort(); assert.deepEqual(files, ['mine.bak', 'pdfbrick-rights-2030-01-04-000000.bak', 'pdfbrick-rights-2030-01-05-000000.bak']);
  assert.equal(checkBackup(join(to, files[2]), PHRASE).documents, 1); assert.equal(s.status().backupProblem, null); assert.equal(s.status().lastBackup, clock);
  writeFileSync(passFile, 'short'); clock += DAY; assert.throws(() => autoBackup(join(d, 'data'), set, now), /12/); assert.equal(readdirSync(to).length, 3);
  s.close();
}));
test('a restore stopped at any step starts no server, and restoring again brings everything back', { timeout: 400_000 }, () => folder(async d => {
  const s = withStore(d), root = await admin(s); for (const title of ['One', 'Two']) s.addDoc(root, { title, key: KEY }); s.close(); const file = join(d, 'b.bak'); backup(join(d, 'data'), file, PHRASE);
  /* the computer goes off just before the Nth time something is written to the disk */
  writeFileSync(join(d, 'cut.mjs'), `import fs from 'node:fs'; import { syncBuiltinESMExports } from 'node:module'; let left = Number(process.argv[2]);
    for (const f of ['mkdirSync', 'openSync', 'writeFileSync', 'renameSync', 'rmSync']) { const was = fs[f]; fs[f] = (...a) => { if (!--left) process.exit(9); return was(...a); }; } syncBuiltinESMExports();
    const { restore } = await import(${JSON.stringify(new URL('../src/backup.mjs', import.meta.url).href)}); restore(process.argv[3], process.argv[4], ${JSON.stringify(PHRASE)});`);
  const cut = n => new Promise(done => spawn(process.execPath, [join(d, 'cut.mjs'), String(n), file, join(d, `r${n}`)], { stdio: 'ignore' }).on('exit', done));
  const ends = []; for (let n = 1; !ends.includes(0); n += 4) ends.push(...await Promise.all([n, n + 1, n + 2, n + 3].map(cut)));
  assert.ok(ends.filter(c => c === 9).length >= 6, ends.join()); assert.ok(ends.every(c => c === 9 || c === 0), ends.join());
  for (const [i, end] of ends.entries()) {
    const to = join(d, `r${i + 1}`); if (end === 9) { if (existsSync(join(to, 'keys.json')) || existsSync(join(to, 'rights.db'))) assert.throws(() => openStore(to), /did not finish/); assert.throws(() => restore(file, to, 'a wrong test passphrase'), /wrong/); assert.equal(restore(file, to, PHRASE).documents, 2); }
    const r = openStore(to); assert.deepEqual([r.count(), r.checkKeys(), r.users().length], [2, 2, 1]); r.close(); assert.ok(!existsSync(join(to, 'restoring'))); assert.throws(() => restore(file, to, PHRASE), /already a server/);
  }
}));
test('a backup counts what is in it, and one from before a new master key is told apart', () => folder(async d => {
  let clock = Date.UTC(2030, 0, 1); const now = () => clock, s = withStore(d, now), root = await admin(s); s.addDoc(root, { title: 'One', key: KEY });
  const shot = s.snapshot(join(d, 'copy')); s.addDoc(root, { title: 'Two', key: KEY }); assert.equal(shot.documents, 1); assert.equal(s.count(), 2);
  assert.equal(s.status().backupOldKeys, false); backup(join(d, 'data'), join(d, '1.bak'), PHRASE, now); assert.equal(s.status().backupOldKeys, false);
  clock += 1000; s.newMasterKey(); assert.equal(s.status().backupOldKeys, true); let runs = 0; const daily = backupDaily(s, { now, run: async () => { runs++; return ''; } }); await daily.look(); daily.stop(); assert.equal(runs, 1);
  clock += 1000; assert.equal(backup(join(d, 'data'), join(d, '2.bak'), PHRASE, now).documents, 2); assert.equal(s.status().backupOldKeys, false); s.close();
}));
test('settings that would lose the backups with the server, or give them away, are refused', () => folder(d => {
  const data = join(d, 'data'), out = join(d, 'out'), pass = join(d, 'pass'); for (const x of [data, out]) mkdirSync(x); for (const f of [pass, join(out, 'pass')]) writeFileSync(f, PHRASE);
  const at = (to, passFile, keep) => backupSettings({ RIGHTS_BACKUP_DIR: to, RIGHTS_BACKUP_PASSFILE: passFile, ...(keep && { RIGHTS_BACKUP_KEEP: keep }) }, data);
  assert.equal(at(undefined, undefined), null); assert.equal(at(out, pass).keep, 14);
  assert.throws(() => at(out, undefined), /both/); assert.throws(() => at(out, join(out, 'pass')), /must not be in the backup/); assert.throws(() => at(join(data, 'b'), pass), /data folder/); assert.throws(() => at(data, pass), /data folder/);
  assert.throws(() => at(out, join(d, 'none')), /no file/); assert.throws(() => at(out, pass, '1'), /2 to 1000/);
}));
test('a backup is due after a day, or at the next look when the last one failed', async () => {
  let clock = 10 * DAY, last = 10 * DAY, problem = null, runs = 0; const s = { lastBackup: () => last, status: () => ({ backupProblem: problem }) };
  const b = backupDaily(s, { now: () => clock, run: async () => { runs++; last = clock; problem = null; return 'ok'; } });
  await b.look(); assert.equal(runs, 0); clock += DAY; await b.look(); assert.equal(runs, 1); problem = 'x'; await b.look(); assert.equal(runs, 2); b.stop();
});
test('the command makes a backup from its settings', () => folder(async d => {
  const s = withStore(d), root = await admin(s); s.addDoc(root, { title: 'Plan', key: KEY }); s.close(); mkdirSync(join(d, 'b')); writeFileSync(join(d, 'p'), PHRASE);
  const r = spawnSync(process.execPath, ['rights.mjs', 'auto-backup'], { env: { ...process.env, RIGHTS_DATA: join(d, 'data'), RIGHTS_BACKUP_DIR: join(d, 'b'), RIGHTS_BACKUP_PASSFILE: join(d, 'p') }, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /1 documents .* checked/); assert.equal(readdirSync(join(d, 'b')).length, 1);
}));
test('an older server does not touch the data of a newer one', () => folder(async d => {
  withStore(d).close(); const db = new DatabaseSync(join(d, 'data', 'rights.db')); db.exec('PRAGMA user_version = 999'); db.close();
  assert.throws(() => withStore(d), /newer version/);
}));
test('the health answer says when the data cannot be written, and asks the disk at most every 10 seconds', async () => {
  let ok = true, asked = 0, clock = 0; const { port, end } = await listening({ alive() { asked++; if (!ok) throw new Error('disk full'); return true; } }, { now: () => clock }), get = async () => (await fetch(`http://127.0.0.1:${port}/api/health`)).status;
  try { assert.equal(await get(), 200); await get(); assert.equal(asked, 1); ok = false; clock += 10_000; assert.equal(await get(), 503); assert.equal(asked, 2); } finally { end(); }
});
test('thousands of documents come in parts, each once, and can be found by title; an author sees only their own', () => folder(async d => {
  let clock = 1000; const s = withStore(d, () => clock), root = await admin(s); await s.addUser('test', { name: 'Ann', password: PASS, role: 'author' });
  const ann = { id: s.users().find(u => u.name === 'Ann').id, name: 'Ann', role: 'author' }, n = DOCS_AT_ONCE * 2 + 7, ids = new Set();
  /* (several in the same moment, so that the time alone does not say where to go on) */
  for (let i = 0; i < n; i++) { if (i % 9 === 0) clock++; ids.add(s.addDoc(root, { title: `Report ${i}`, key: KEY }).id); }
  const mine = s.addDoc(ann, { title: 'ÉTUDE 100%_done', key: KEY }).id;
  const all = (me, find) => { const out = []; for (let r = { more: true }; r.more;) { r = s.docs(me, { find, after: out.at(-1)?.id }); assert.ok(r.docs.length <= DOCS_AT_ONCE); out.push(...r.docs); } return out; };
  const seen = all(root); assert.equal(seen.length, n + 1); assert.equal(new Set(seen.map(x => x.id)).size, n + 1); assert.ok(seen.every((x, i) => !i || seen[i - 1].created >= x.created));
  assert.deepEqual(all(ann).map(x => x.id), [mine]); assert.deepEqual(all(root, 'étude').map(x => x.id), [mine]); assert.deepEqual(all(root, '0%_d').map(x => x.id), [mine]); assert.equal(all(ann, 'report').length, 0);
  assert.throws(() => s.docs(root, { after: 'nothing' }), /no such document/); s.close();
}));
test('stopped at any moment, every document the server said yes to is still there', () => folder(async d => {
  withStore(d).close(); const s0 = withStore(d); await admin(s0); s0.close(); const said = new Set();
  const code = `import { openStore } from ${JSON.stringify(new URL('../src/store.mjs', import.meta.url).href)}; const s = openStore(${JSON.stringify(join(d, 'data'))}), u = s.users()[0]; const go = () => { console.log(s.addDoc({ ...u }, { title: 'Plan', key: ${JSON.stringify(KEY)} }).id); setImmediate(go); }; go();`;
  for (const wait of [40, 130, 260]) {
    const p = spawn(process.execPath, ['--input-type=module', '-e', code], { stdio: ['ignore', 'pipe', 'inherit'] }); let text = '';
    p.stdout.on('data', c => { text += c; if (!p.cut) p.cut = setTimeout(() => p.kill('SIGKILL'), wait); });
    await new Promise(r => p.on('close', r)); for (const l of text.split('\n').slice(0, -1)) said.add(l.trim());
  }
  const s = withStore(d), root = { ...s.users()[0] }; assert.ok(said.size > 3); assert.ok(s.healthy()); assert.ok(s.checkKeys() >= said.size);
  for (const id of said) assert.equal(s.openDoc(root, id, { id: 'device-of-the-test-01' }).key, KEY); s.close();
}));
const openssl = spawnSync('openssl', ['version']).status === 0;
test('a renewed certificate is taken up while the server runs; a half written one is not', { skip: !openssl && 'no openssl here' }, () => folder(async d => {
  const make = n => { const r = spawnSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-keyout', join(d, `${n}.key`), '-out', join(d, `${n}.crt`), '-days', '2', '-subj', `/CN=${n}`], { env: { ...process.env, MSYS_NO_PATHCONV: '1' }, encoding: 'utf8' }); assert.ok(existsSync(join(d, `${n}.crt`)), r.stderr); };
  make('one'); make('two'); const c = join(d, 'c'), k = join(d, 'k'); copyFileSync(join(d, 'one.crt'), c); copyFileSync(join(d, 'one.key'), k);
  const { server, port, end } = await listening({}, { tls: { cert: readFileSync(c), key: readFileSync(k) } }), w = renewedCertificate(server, c, k);
  const name = () => new Promise((yes, no) => { const t = connect({ port, host: '127.0.0.1', rejectUnauthorized: false }, () => { yes(t.getPeerCertificate().subject.CN); t.destroy(); }); t.on('error', no); });
  try {
    assert.equal(await name(), 'one'); assert.equal(w.look(), false);
    writeFileSync(c, readFileSync(join(d, 'two.crt'), 'utf8')); const err = console.error; let said = 0; console.error = () => { said++; }; try { assert.equal(w.look(), false); w.look(); } finally { console.error = err; } assert.equal(said, 1); assert.equal(await name(), 'one');
    writeFileSync(k, readFileSync(join(d, 'two.key'), 'utf8')); assert.equal(w.look(), true); assert.equal(await name(), 'two');
  } finally { w.stop(); end(); }
}));
