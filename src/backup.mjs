/* One backup file holds all that is needed to start again on another computer: the database and the server's keys,
   encrypted with a passphrase. Whoever has the file and the passphrase can open every document: keep them apart. */
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';
import { closeSync, existsSync, fsyncSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, renameSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

/* (rights.db-wal holds the last changes of the old database: beside a restored one it would be read into it) */
const OURS = /^(rights\.db|keys\.)/;
import { openStore, RESTORING } from './store.mjs';
import { writePrivate } from './keys.mjs';

const MARK = Buffer.from('PDFBRICK-RIGHTS-BACKUP-1\n'), MIN = 12;
const derive = (pass, salt) => scryptSync(pass.normalize('NFKC'), salt, 32, { N: 2 ** 17, r: 8, p: 1, maxmem: 256 * 1024 * 1024 });

export function backup(dir, to, passphrase, now) {
  if (passphrase.length < MIN) throw new Error(`The passphrase needs ${MIN} letters or more.`);
  if (existsSync(to)) throw new Error('There is already a file with this name.');
  const store = openStore(dir, now, { make: false }), copy = join(dir, `copy-${randomBytes(6).toString('hex')}.tmp`);
  try {
    const { keys, documents, at } = store.snapshot(copy), db = readFileSync(copy);
    const salt = randomBytes(16), iv = randomBytes(12), c = createCipheriv('aes-256-gcm', derive(passphrase, salt), iv).setAAD(MARK);
    const head = Buffer.from(JSON.stringify(keys)), size = Buffer.alloc(4); size.writeUInt32BE(head.length);
    const body = Buffer.concat([c.update(size), c.update(head), c.update(db), c.final()]);
    writePrivate(`${to}.part`, Buffer.concat([MARK, salt, iv, c.getAuthTag(), body]), 'wx');
    renameSync(`${to}.part`, to);
    store.backedUp(at); return { documents, folder: resolve(dir) };
  } finally { rmSync(copy, { force: true }); store.close(); }
}

const wipe = dir => { for (const f of readdirSync(dir)) if (OURS.test(f)) rmSync(join(dir, f), { force: true, maxRetries: 5, retryDelay: 100 }); };
/* (the names in a folder reach the disk on their own; Windows has no such call and needs none) */
const settle = dir => { if (process.platform === 'win32') return; const f = openSync(dir, 'r'); try { fsyncSync(f); } finally { closeSync(f); } };

/** Puts a backup into a folder that holds no server yet, and proves every document key in it can be read. It may be stopped
 *  at any moment: the folder `restoring` stands in the data folder from before the first file is put there until everything
 *  was read back. While it stands no server starts there, and restoring again begins anew. */
export function restore(from, dir, passphrase, now) {
  const made = join(dir, RESTORING), again = existsSync(made);
  if (!again && existsSync(dir) && readdirSync(dir).some(f => OURS.test(f))) throw new Error(`There is already a server, or files left over from one, in ${resolve(dir)}. Restore into an empty folder.`);
  const b = readFileSync(from), at = MARK.length;
  if (b.length < at + 48 || !b.subarray(0, at).equals(MARK)) throw new Error('This is not a PDFBrick Rights backup.');
  let plain;
  try {
    const d = createDecipheriv('aes-256-gcm', derive(passphrase, b.subarray(at, at + 16)), b.subarray(at + 16, at + 28), { authTagLength: 16 }).setAAD(MARK).setAuthTag(b.subarray(at + 28, at + 44));
    plain = Buffer.concat([d.update(b.subarray(at + 44)), d.final()]);
  } catch { throw new Error('The passphrase is wrong, or the backup is damaged.'); }
  const n = plain.readUInt32BE(0);
  /* (only what an unfinished restore put here: `restoring` is never made beside a server) */
  if (again) { wipe(dir); wipe(made); }
  mkdirSync(made, { recursive: true, mode: 0o700 }); settle(dir);
  try {
    writePrivate(join(made, 'keys.json'), plain.subarray(4, 4 + n)); writePrivate(join(made, 'rights.db'), plain.subarray(4 + n));
    const store = openStore(made, now); let count;
    try { store.endSessions(); count = store.checkKeys(); } finally { store.close(); }
    for (const f of ['keys.json', 'rights.db']) renameSync(join(made, f), join(dir, f));
    settle(dir);
    /* (read once more where it now stands) */
    const there = openStore(dir, now, { make: false, restoring: true });
    try { if (!there.healthy() || there.checkKeys() !== count) throw new Error('The restored server is not right. Nothing was kept: try again, or take another backup.'); } finally { there.close(); }
    rmSync(made, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    return { documents: count, made: statSync(from).mtimeMs };
  } catch (e) { wipe(dir); rmSync(made, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); throw e; }
}

export const CHECKING = 'rights-check-';
/** Restores into a folder of its own that is thrown away: says whether the backup would work. `near`: where that folder is
 *  made. For a moment it holds the keys, so the server's own backups are checked beside the keys that are there anyway. */
export function checkBackup(from, passphrase, near = tmpdir()) {
  const t = mkdtempSync(join(near, CHECKING));
  try { return restore(from, join(t, 'data'), passphrase); } finally { rmSync(t, { recursive: true, force: true }); }
}
