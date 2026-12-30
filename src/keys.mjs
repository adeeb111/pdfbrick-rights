/* The server's own keys, in keys.json beside the database: the master key that every document key is stored under, and
   the key that signs licences. A new master key is written as keys.next.json first; the database says which of the two
   counts, so a computer that stops half-way always finds the right one. */
import { createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, randomUUID, sign, verify } from 'node:crypto';
import { chmodSync, closeSync, existsSync, fsyncSync, openSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const file = dir => join(dir, 'keys.json'), next = dir => join(dir, 'keys.next.json');

/** Written whole and flushed to the disk, readable by this account only. */
export function writePrivate(path, data, flag = 'w') {
  const f = openSync(path, flag, 0o600);
  try { writeFileSync(f, data); fsyncSync(f); } finally { closeSync(f); }
  try { chmodSync(path, 0o600); } catch { /* Windows keeps its own permissions */ }
}
const read = path => {
  if (!existsSync(path)) return null;
  try { const k = JSON.parse(readFileSync(path, 'utf8')); return k.v === 1 && Buffer.from(k.master, 'base64').length === 32 && createPrivateKey(k.signing) ? k : null; } catch { return null; }
};
export const madeKeys = (signing = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ type: 'pkcs8', format: 'pem' })) =>
  ({ v: 1, id: randomUUID(), master: randomBytes(32).toString('base64'), signing });

/** Keys for a new, empty server. A database without its keys must never get new ones: every document would be lost. */
export function firstKeys(dir) {
  if (existsSync(join(dir, 'rights.db'))) throw new Error('keys.json is missing or damaged. Restore it from your backup: without it no protected document can be opened.');
  const k = madeKeys(); writePrivate(file(dir), JSON.stringify(k), 'wx'); return k;
}
export const anyKeys = dir => read(file(dir)) ?? (existsSync(file(dir)) ? null : read(next(dir)));
/** The keys the database was written with. */
export function keysNamed(dir, id) {
  const now = read(file(dir)); if (now?.id === id) return now;
  const then = read(next(dir)); if (then?.id === id) { renameSync(next(dir), file(dir)); return then; }
  throw new Error('keys.json does not belong to this database, or is damaged. Restore both from the same backup.');
}
export const prepareNext = (dir, keys) => writePrivate(next(dir), JSON.stringify(keys));

export const publicOf = keys => createPublicKey(keys.signing).export({ type: 'spki', format: 'der' }).toString('base64');
/* (read once: working the key out of its text takes longer than signing with it) */
const ready = new WeakMap(), signer = keys => { let k = ready.get(keys); if (!k) ready.set(keys, k = createPrivateKey(keys.signing)); return k; };
/** A licence as the app checks it: the exact text, and an ECDSA P-256 signature over it. */
export function signed(keys, licence) {
  const text = JSON.stringify(licence);
  return { licence: text, signature: sign('sha256', Buffer.from(text), { key: signer(keys), dsaEncoding: 'ieee-p1363' }).toString('base64') };
}
/** Whether this server signed it. */
export const isSigned = (keys, text, signature) => typeof signature === 'string' && verify('sha256', Buffer.from(text), { key: createPublicKey(keys.signing), dsaEncoding: 'ieee-p1363' }, Buffer.from(signature, 'base64'));
