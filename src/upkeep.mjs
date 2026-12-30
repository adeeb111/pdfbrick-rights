/* What a server that runs for years has to do by itself: a checked backup every day, and a renewed certificate taken up
   without a restart. */
import { createSecureContext } from 'node:tls';
import { execFile } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, realpathSync, rmSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { backup, checkBackup, CHECKING } from './backup.mjs';
import { openStore } from './store.mjs';

const DAY = 86_400_000, HOUR = 3_600_000;
/* (only files with this very name are ever removed, so nothing else in that folder is) */
const NAMED = /^pdfbrick-rights-\d{4}-\d\d-\d\d-\d{6}\.bak$/;
const real = p => { try { return realpathSync(p); } catch { return resolve(p); } };
const inside = (file, dir) => { const r = relative(real(dir), join(real(dirname(resolve(file))), 'x')); return !r.startsWith('..') && !isAbsolute(r); };

/** Settings from the environment, or null when there are no automatic backups. Throws when they cannot be right. */
export function backupSettings(env, data) {
  const { RIGHTS_BACKUP_DIR: to, RIGHTS_BACKUP_PASSFILE: passFile, RIGHTS_BACKUP_KEEP = '14' } = env;
  if (!to && !passFile) return null;
  if (!to || !passFile) throw new Error('Automatic backups need both RIGHTS_BACKUP_DIR and RIGHTS_BACKUP_PASSFILE.');
  const keep = Number(RIGHTS_BACKUP_KEEP); if (!Number.isInteger(keep) || keep < 2 || keep > 1000) throw new Error('RIGHTS_BACKUP_KEEP is a number from 2 to 1000.');
  if (inside(passFile, to)) throw new Error('RIGHTS_BACKUP_PASSFILE must not be in the backup folder: whoever has both can open every document.');
  if (inside(join(to, 'x'), data)) throw new Error('RIGHTS_BACKUP_DIR must not be in the data folder: both would be lost together.');
  if (!existsSync(passFile)) throw new Error(`There is no file ${passFile} (RIGHTS_BACKUP_PASSFILE).`);
  return { to, passFile, keep };
}

/** One backup, restored once to prove it works, and the oldest beyond `keep` removed. Why it failed is kept for the admin page. */
export function autoBackup(data, { to, passFile, keep }, now = () => Date.now()) {
  let made = null;
  const tell = why => { const s = openStore(data, now, { make: false }); try { s.backupProblem(why); } finally { s.close(); } };
  try {
    const pass = readFileSync(passFile, 'utf8').replace(/\r?\n$/, '');
    /* (never made here: a disk that is not plugged in would get its backups written beside the server instead) */
    if (!existsSync(to)) throw new Error(`The backup folder ${to} is not there.`);
    /* (left by a check that was cut off: it holds the keys) */
    for (const f of readdirSync(data)) if (f.startsWith(CHECKING)) rmSync(join(data, f), { recursive: true, force: true });
    const name = `pdfbrick-rights-${new Date(now()).toISOString().slice(0, 19).replace('T', '-').replaceAll(':', '')}.bak`, file = join(to, name);
    const { documents } = backup(data, file, pass, now); made = file;
    if (checkBackup(file, pass, data).documents !== documents) throw new Error('The backup does not hold every document.');
    made = null;
    const old = readdirSync(to).filter(f => NAMED.test(f)).sort().slice(0, -keep);
    for (const f of old) rmSync(join(to, f));
    tell(null); return { file, documents, removed: old.length };
  } catch (e) { if (made) rmSync(made, { force: true }); try { tell(e.message.slice(0, 300)); } catch { /* the data folder itself cannot be written: said below */ } throw e; }
}

/** A day has passed, the last one failed, or the master key is newer than it. */
export const isDue = (store, at) => { const s = store.status(); return at - store.lastBackup() >= DAY - HOUR / 2 || !!s.backupProblem || !!s.backupOldKeys; };
/** Looks every hour whether a day has passed since the last one. It runs as a process of its own: it takes seconds, in which this one would answer nobody. */
export function backupDaily(store, { every = HOUR, now = () => Date.now(), run = () => runBackup() } = {}) {
  let busy = false;
  const look = async () => {
    if (busy) return; busy = true;
    try { if (isDue(store, now())) console.log((await run()).trim()); }
    catch (e) { console.error('[rights] automatic backup failed:', String(e.message).trim()); } finally { busy = false; }
  };
  const timer = setInterval(look, every); timer.unref(); void look();
  return { look, stop: () => clearInterval(timer) };
}
export const runBackup = (...more) => new Promise((yes, no) => execFile(process.execPath, [fileURLToPath(new URL('../rights.mjs', import.meta.url)), 'auto-backup', ...more], { env: process.env, timeout: 30 * 60_000, windowsHide: true }, (e, out, err) => (e ? no(new Error(err || e.message)) : yes(out))));

/** Takes up a renewed certificate. One that is half written or does not fit its key is left alone and looked at again. */
export function renewedCertificate(server, certFile, keyFile, { every = 60_000 } = {}) {
  const stamp = () => [certFile, keyFile].map(f => { const s = statSync(f); return `${s.mtimeMs} ${s.size} ${s.ino}`; }).join(' ');
  let used = stamp(), said = '';
  const look = () => {
    try {
      const is = stamp(); if (is === used) return false;
      const both = { cert: readFileSync(certFile), key: readFileSync(keyFile), minVersion: 'TLSv1.2' };
      createSecureContext(both); server.setSecureContext(both); used = is; said = '';
      console.log('The new certificate is in use.'); return true;
    } catch (e) { if (said !== e.message) console.error('[rights] the new certificate cannot be used yet:', said = e.message); return false; }
  };
  const timer = setInterval(look, every); timer.unref();
  return { look, stop: () => clearInterval(timer) };
}
