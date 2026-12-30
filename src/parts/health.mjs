/* "Is everything well?": what an admin would have to look up on the server's own computer, each with whether it needs care. */
import { stat, statfs } from 'node:fs/promises';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';

const DAY = 86_400_000, GB = 1024 ** 3, LIMIT = 60_000;
/* (beside the server, which goes on answering: reading a large database takes a while) */
const CHECK = "const { workerData, parentPort } = require('node:worker_threads'), { DatabaseSync } = require('node:sqlite'); const db = new DatabaseSync(workerData, { readOnly: true }); try { parentPort.postMessage(db.prepare('PRAGMA integrity_check(1)').get().integrity_check === 'ok'); } finally { db.close(); }";
const checked = file => new Promise(done => {
  let w, ok = null; try { w = new Worker(CHECK, { eval: true, workerData: file }); } catch { return done(false); }
  const late = setTimeout(() => w.terminate(), LIMIT); w.on('message', v => { ok = v; }); w.on('error', () => { ok = false; }); w.on('exit', () => { clearTimeout(late); done(ok); });
});
/* (a folder on a computer that does not answer would keep the page waiting) */
const soon = p => { let t; return Promise.race([p, new Promise((_, no) => { t = setTimeout(() => no(new Error('late')), 5000); })]).finally(() => clearTimeout(t)); };
const free = async dir => { try { const s = await soon(statfs(dir)); return Number(s.bavail) * Number(s.bsize); } catch { return null; } };

export default {
  make({ q, dir, now }) {
    const since = now(), file = join(dir, 'rights.db'); let last = null, going = null;
    /** Once a day, or when asked. */
    const check = () => going ??= checked(file).then(ok => { last = { ok, at: now() }; }).finally(() => { going = null; });
    const size = async () => { let n = 0; for (const f of [file, `${file}-wal`]) try { n += (await stat(f)).size; } catch { /* there is none just now */ } return n; };
    return { can: {
      /** `wait`: until the database is checked. `again`: check it now. Each: what it is, `care`, and the numbers for the page. */
      async look(status, server, { wait = false, again = false, backups = process.env.RIGHTS_BACKUP_DIR } = {}) {
        if (again || !last || now() - last.at >= DAY) { const p = check(); if (wait) await p; }
        const bytes = await size(), room = await free(dir), need = Math.max(GB, 3 * bytes), there = backups ? await free(backups) : null, at = now();
        const n = q("SELECT count(*) AS n, coalesce(sum(role = 'admin'), 0) AS admins, coalesce(sum(code IS NOT NULL), 0) AS codes, coalesce(sum(sso IS NULL), 0) AS own, coalesce(sum(role = 'admin' AND code IS NULL AND sso IS NULL), 0) AS bare FROM users WHERE active = 1").get();
        const old = status.lastBackup ? at - status.lastBackup > 7 * DAY : true;
        const list = [
          { id: 'database', care: last?.ok === false, ok: last?.ok ?? null, at: last?.at ?? null, bytes },
          { id: 'backup', care: !!status.backupProblem || status.backupOldKeys || (old && (status.documents > 0 || !!status.lastBackup)), at: status.lastBackup, problem: status.backupProblem, oldKeys: status.backupOldKeys, daily: !!backups },
          { id: 'disk', care: room === null || room < need, bytes: room },
          ...(backups ? [{ id: 'backupdisk', care: there === null || there < need, bytes: there }] : []),
          { id: 'https', care: false, https: server.https },
          { id: 'admins', care: n.admins < 2, n: n.admins },
          { id: 'codes', care: n.bare > 0, n: n.codes, of: n.own, bare: n.bare },
          { id: 'running', care: false, since, version: server.version },
        ];
        /* (the first screen speaks of backups by itself, and a server with one person only has just begun) */
        return { list, first: list.filter(x => x.care && x.id !== 'backup' && x.id !== 'codes' && (x.id !== 'admins' || n.n > 1)).map(x => x.id) };
      },
    } };
  },
  routes: [
    ['GET', /^\/api\/health\/all$/, 'admin', ({ store, server, part, query }) => part.look(store.status(), server, { wait: query.get('wait') === '1' })],
    ['POST', /^\/api\/health\/check$/, 'admin', async ({ store, server, part, body }) => { await body(); return part.look(store.status(), server, { wait: true, again: true }); }],
  ],
};
