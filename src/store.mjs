/* What the server keeps: people, sessions, each document's key and who may open it, and a log. Never the document
   (parts/files.mjs can keep the locked file, when an admin switches that on).
   Document keys are stored encrypted with the master key, which is in a file of its own (keys.mjs). */
import { DatabaseSync } from 'node:sqlite';
import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { address, base32, newSecret, paperCodes, paperForm, stepOf } from './codes.mjs';
import { anyKeys, firstKeys, keysNamed, madeKeys, prepareNext, isSigned, publicOf, signed } from './keys.mjs';

const derive = promisify(scrypt);
const COST = { N: 2 ** 16, r: 8, p: 1, maxmem: 128 * 1024 * 1024 };
const SESSION_MS = 12 * 60 * 60 * 1000;
export const ROLES = ['admin', 'author', 'reader'];
/* ('ai': an AI assistant may read it for the person) */
export const RIGHTS = ['print', 'copy', 'edit', 'annotate', 'fill', 'assemble', 'ai'];
export const MIN_PASSWORD = 10;
/** The longest a document may be read without asking the server, in hours (30 days). */
export const MAX_OFFLINE = 720;
/** Devices kept for one account. */
export const MOST_DEVICES = 50;
/** How often an open document asks again, in seconds: a taken-away access ends within this time. */
export const RECHECK = 300;

/** Documents in one answer: a list of thousands would keep everyone else waiting. */
export const DOCS_AT_ONCE = 50;
/** The form of the database. An older server must not write into one that a newer server has changed. */
const FORM = 3;

/** A refusal with words for the person and a code for the app. */
export class Refused extends Error {
  constructor(status, code, message, about, why) { super(message); this.status = status; this.code = code; this.about = about; this.why = why; }
}
/** What the server can do beyond the core, each in a file of its own under parts/ (parts/README.md says how). */
export const PARTS = await Promise.all(readdirSync(new URL('parts/', import.meta.url)).filter(f => f.endsWith('.mjs')).sort().map(async f => ({ name: f.slice(0, -4), ...(await import(new URL(`parts/${f}`, import.meta.url))).default })));
const bad = message => new Refused(400, 'bad-request', message);
const sha = s => createHash('sha256').update(s).digest('hex');

async function hashPassword(password) {
  const salt = randomBytes(16), key = await derive(password.normalize('NFKC'), salt, 32, COST);
  return `${salt.toString('base64')}.${key.toString('base64')}`;
}
async function samePassword(password, kept) {
  const [salt, key] = kept.split('.').map(x => Buffer.from(x, 'base64'));
  return timingSafeEqual(await derive(password.normalize('NFKC'), salt, 32, COST), key);
}
/* a name nobody has takes as long to refuse as a wrong password */
const NOBODY = await hashPassword(randomBytes(16).toString('hex'));

/** Names are the same whatever the case of their letters, in every alphabet (the database itself knows only A to Z). */
const folded = name => name.normalize('NFKC').trim().toLowerCase();
/** What the history calls the server itself, and how it writes a group and an assistant (parts/assistants.mjs): no account may be named so. */
const RESERVED = /^(this computer$|group\s)|\(\s*assistant\s+of\b/;

/** `make`: only starting the server and adding its first admin may begin a new one. Any other command in the wrong folder must say so. */
/** Stands in a data folder while a backup is being put there (backup.mjs). */
export const RESTORING = 'restoring';
export function openStore(dir, now = () => Date.now(), { make = true, second = 'optional', restoring = false, org } = {}) {
  if (!restoring && existsSync(join(dir, RESTORING))) throw new Error(`A restore into ${resolve(dir)} did not finish. Run the same restore command again: it starts from the beginning.`);
  if (!make && !existsSync(join(dir, 'rights.db'))) throw new Error(`There is no server in ${resolve(dir)}. Set RIGHTS_DATA to its data folder.`);
  mkdirSync(dir, { recursive: true });
  /* (asked before anything is written, new keys included) */
  if (existsSync(join(dir, 'rights.db'))) {
    const was = new DatabaseSync(join(dir, 'rights.db')); let form; try { was.exec('PRAGMA busy_timeout = 5000'); form = was.prepare('PRAGMA user_version').get().user_version; } finally { was.close(); }
    if (form > FORM) throw new Error('This data folder was used by a newer version of the server. Start that version, or a newer one. Nothing was changed.');
  }
  let keys = anyKeys(dir) ?? firstKeys(dir);
  const db = new DatabaseSync(join(dir, 'rights.db'));
  db.exec(`PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, hash TEXT NOT NULL, role TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1, created INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, user TEXT NOT NULL REFERENCES users(id), expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS docs (id TEXT PRIMARY KEY, title TEXT NOT NULL, owner TEXT NOT NULL REFERENCES users(id), key TEXT NOT NULL, created INTEGER NOT NULL, revoked INTEGER);
    CREATE TABLE IF NOT EXISTS grants (doc TEXT NOT NULL REFERENCES docs(id), user TEXT NOT NULL REFERENCES users(id), rights TEXT NOT NULL, until INTEGER, offline INTEGER NOT NULL DEFAULT 0, revoked INTEGER, PRIMARY KEY (doc, user));
    CREATE TABLE IF NOT EXISTS groups (id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE COLLATE NOCASE, created INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS members (grp TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE, user TEXT NOT NULL REFERENCES users(id), PRIMARY KEY (grp, user));
    CREATE TABLE IF NOT EXISTS group_grants (doc TEXT NOT NULL REFERENCES docs(id), grp TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE, rights TEXT NOT NULL, until INTEGER, offline INTEGER NOT NULL DEFAULT 0, revoked INTEGER, PRIMARY KEY (doc, grp));
    CREATE TABLE IF NOT EXISTS devices (id TEXT NOT NULL, user TEXT NOT NULL REFERENCES users(id), label TEXT NOT NULL, first INTEGER NOT NULL, last INTEGER NOT NULL, off INTEGER, PRIMARY KEY (user, id));
    CREATE TABLE IF NOT EXISTS meta (name TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS log (id INTEGER PRIMARY KEY, at INTEGER NOT NULL, who TEXT, what TEXT NOT NULL, doc TEXT, about TEXT);`);
  const made = new Map(), q = s => { let p = made.get(s); if (!p) made.set(s, p = db.prepare(s)); return p; };
  db.function('folded', { deterministic: true }, s => folded(String(s)));
  /* (a database made before names could be shown on the pages) */
  if (!q('PRAGMA table_info(docs)').all().some(c => c.name === 'watermark')) db.exec('ALTER TABLE docs ADD COLUMN watermark INTEGER NOT NULL DEFAULT 0');
  if (!q('PRAGMA table_info(users)').all().some(c => c.name === 'sso')) db.exec('ALTER TABLE users ADD COLUMN sso TEXT');
  /* (the second step: its secret, sealed like a document's key; the last code used; what is left of the codes on paper, hashed) */
  if (!q('PRAGMA table_info(users)').all().some(c => c.name === 'code')) db.exec('ALTER TABLE users ADD COLUMN code TEXT; ALTER TABLE users ADD COLUMN code_last INTEGER NOT NULL DEFAULT 0; ALTER TABLE users ADD COLUMN paper TEXT');
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS users_sso ON users (sso)');
  if (!q('PRAGMA table_info(sessions)').all().some(c => c.name === 'device')) db.exec('ALTER TABLE sessions ADD COLUMN device TEXT');
  for (const table of ['users', 'groups']) if (!q(`PRAGMA table_info(${table})`).all().some(c => c.name === 'fold')) {
    db.exec(`BEGIN IMMEDIATE; ALTER TABLE ${table} ADD COLUMN fold TEXT`);
    for (const r of q(`SELECT id, name FROM ${table}`).all()) q(`UPDATE ${table} SET fold = ? WHERE id = ?`).run(folded(r.name), r.id);
    db.exec('COMMIT');
  }
  db.exec('CREATE INDEX IF NOT EXISTS users_fold ON users (fold); CREATE TABLE IF NOT EXISTS joins (code TEXT PRIMARY KEY, user TEXT NOT NULL UNIQUE REFERENCES users(id), expires INTEGER NOT NULL)');
  db.exec(`CREATE INDEX IF NOT EXISTS docs_new ON docs (created DESC, id DESC); CREATE INDEX IF NOT EXISTS docs_owner ON docs (owner, created DESC, id DESC); CREATE INDEX IF NOT EXISTS log_doc ON log (doc, id);
    CREATE INDEX IF NOT EXISTS members_user ON members (user); CREATE INDEX IF NOT EXISTS sessions_user ON sessions (user); PRAGMA user_version = ${FORM}`);
  for (const p of PARTS) if (p.tables) db.exec(p.tables);
  const meta = name => q('SELECT value FROM meta WHERE name = ?').get(name)?.value;
  const setMeta = (name, value) => { q('INSERT INTO meta (name, value) VALUES (?, ?) ON CONFLICT (name) DO UPDATE SET value = excluded.value').run(name, String(value)); };
  q("INSERT OR IGNORE INTO meta (name, value) VALUES ('keys', ?)").run(keys.id);
  /** The keys that count now: another process may have made new ones since. */
  const current = () => { const id = meta('keys'); if (keys.id !== id) keys = keysNamed(dir, id); return keys; };
  try { current(); } catch (e) { db.close(); throw e; }

  const parts = [];
  const seal = (docId, key, by = current()) => {
    const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', Buffer.from(by.master, 'base64'), iv).setAAD(Buffer.from(docId));
    const out = Buffer.concat([c.update(key), c.final()]);
    return Buffer.concat([iv, c.getAuthTag(), out]).toString('base64');
  };
  const unseal = (docId, kept, by = current()) => {
    const b = Buffer.from(kept, 'base64'), d = createDecipheriv('aes-256-gcm', Buffer.from(by.master, 'base64'), b.subarray(0, 12), { authTagLength: 16 }).setAAD(Buffer.from(docId)).setAuthTag(b.subarray(12, 28));
    return Buffer.concat([d.update(b.subarray(28)), d.final()]);
  };
  const log = (who, what, doc = null, about = null) => { q('INSERT INTO log (at, who, what, doc, about) VALUES (?, ?, ?, ?, ?)').run(now(), who, what, doc, about); };

  const cleanName = name => {
    const n = typeof name === 'string' ? name.normalize('NFKC').trim() : '';
    if (!n || n.length > 80 || /[\p{Cc}\p{Cf}]/u.test(n)) throw bad('Give a name of 1 to 80 letters.');
    return n;
  };
  /** A name for a new account: also without letters that cannot be seen, and not one the history uses itself. */
  const newName = name => { const n = cleanName(name); if (/\p{Default_Ignorable_Code_Point}/u.test(n) || RESERVED.test(folded(n))) throw bad('This name cannot be used.'); return n; };
  const checkPassword = p => { if (typeof p !== 'string' || p.length < MIN_PASSWORD || p.length > 200) throw bad(`The password needs ${MIN_PASSWORD} to 200 letters.`); return p; };
  const checkUntil = u => { if (u === undefined || u === null) return null; if (!Number.isSafeInteger(u) || u <= 0 || u > 8.64e15) throw bad('The end date is not a date.'); return u; };
  const checkOffline = h => { if (h === undefined || h === null) return 0; if (!Number.isInteger(h) || h < 0 || h > MAX_OFFLINE) throw bad(`Reading without the server can be allowed for 0 to ${MAX_OFFLINE} hours.`); return h; };
  const checkRights = r => {
    if (!Array.isArray(r) || r.some(x => !RIGHTS.includes(x))) throw bad('The permissions are not known.');
    return RIGHTS.filter(x => r.includes(x)).join(' ');
  };
  /* (the exact name first: an older server could have made two that differ only in the case of an accented letter) */
  const person = name => { const n = cleanName(name); return q('SELECT * FROM users WHERE fold = ? ORDER BY name = ? COLLATE BINARY DESC').get(folded(n), n); };
  const again = id => q('SELECT * FROM users WHERE id = ?').get(id);
  const groupOf = name => { const n = cleanName(name), g = q('SELECT * FROM groups WHERE fold = ? ORDER BY name = ? COLLATE BINARY DESC').get(folded(n), n); if (!g) throw new Refused(404, 'no-group', `There is no group named ${cleanName(name)}.`, cleanName(name)); return g; };
  const admins = () => q("SELECT count(*) AS n FROM users WHERE role = 'admin' AND active = 1").get().n;

  /** The document, for the one who made it or an admin. To anyone else it does not exist. */
  const managed = (me, id) => {
    const d = q('SELECT * FROM docs WHERE id = ?').get(String(id));
    if (!d || (me.role !== 'admin' && d.owner !== me.id)) throw new Refused(404, 'not-found', 'There is no such document.');
    return d;
  };
  let trying = false;
  const nested = work => { db.exec('SAVEPOINT inner_step'); try { const out = work(); db.exec('RELEASE inner_step'); return out; } catch (e) { db.exec('ROLLBACK TO inner_step; RELEASE inner_step'); throw e; } };
  /** Does the work as if for real, gives back what it found out, and undoes every change, also when it fails: for showing
   *  what would happen. `together` inside it saves nothing. The work must not wait for anything: what came after would be real. */
  const rehearse = work => {
    if (trying) throw new Error('One rehearsal at a time.');
    db.exec('BEGIN IMMEDIATE'); trying = true;
    try { const out = work(); if (typeof out?.then === 'function') throw new Error('A rehearsal cannot wait.'); return out; } finally { trying = false; db.exec('ROLLBACK'); }
  };
  const together = work => { if (trying) return nested(work); db.exec('BEGIN IMMEDIATE'); try { const out = work(); db.exec('COMMIT'); return out; } catch (e) { db.exec('ROLLBACK'); throw e; } };
  /** Several changes that each use `together`, saved as one: all of them or none. It must not wait for anything either. */
  const allTogether = work => together(() => { const was = trying; trying = true; try { const out = work(); if (typeof out?.then === 'function') throw new Error('This cannot wait.'); return out; } finally { trying = was; } });
  /** Gives a person, or a whole group, access to a document. */
  const setGrant = (doc, p) => {
    if (p?.group !== undefined) {
      const g = groupOf(p.group);
      q('INSERT INTO group_grants (doc, grp, rights, until, offline, revoked) VALUES (?, ?, ?, ?, ?, NULL) ON CONFLICT (doc, grp) DO UPDATE SET rights = excluded.rights, until = excluded.until, offline = excluded.offline, revoked = NULL')
        .run(doc, g.id, checkRights(p.rights ?? []), checkUntil(p.until), checkOffline(p.offline));
      return { name: `group ${g.name}` };
    }
    const u = person(p?.name);
    if (!u || !u.active) throw new Refused(404, 'no-person', `There is no account named ${cleanName(p?.name)}.`, cleanName(p?.name));
    q('INSERT INTO grants (doc, user, rights, until, offline, revoked) VALUES (?, ?, ?, ?, ?, NULL) ON CONFLICT (doc, user) DO UPDATE SET rights = excluded.rights, until = excluded.until, offline = excluded.offline, revoked = NULL')
      .run(doc, u.id, checkRights(p.rights ?? []), checkUntil(p.until), checkOffline(p.offline));
    return u;
  };
  const people = doc => q('SELECT u.name, u.active, g.rights, g.until, g.offline, g.revoked FROM grants g JOIN users u ON u.id = g.user WHERE g.doc = ? ORDER BY u.name').all(doc)
    .map(g => ({ name: g.name, active: !!g.active, rights: g.rights ? g.rights.split(' ') : [], until: g.until, offline: g.offline, revoked: g.revoked }))
    .concat(q('SELECT s.name, g.rights, g.until, g.offline, g.revoked, (SELECT count(*) FROM members m WHERE m.grp = s.id) AS members FROM group_grants g JOIN groups s ON s.id = g.grp WHERE g.doc = ? ORDER BY s.name').all(doc)
      .map(g => ({ group: true, name: g.name, members: g.members, active: true, rights: g.rights ? g.rights.split(' ') : [], until: g.until, offline: g.offline, revoked: g.revoked })));
  const least = (...ends) => { const all = ends.filter(e => e !== null); return all.length ? Math.min(...all) : null; };
  /** What a person has on a document. Access given to them by name comes before their groups', and so does access taken
   *  away from them. From several groups: every permission of any of them, until the first of them ends (the next check
   *  works it out again), with the shortest time offline. */
  const accessOf = (doc, user, at) => {
    const own = q('SELECT rights, until, offline, revoked FROM grants WHERE doc = ? AND user = ?').get(doc, user);
    if (own) return own;
    const all = [...q('SELECT g.rights, g.until, g.offline, g.revoked FROM group_grants g JOIN members m ON m.grp = g.grp WHERE g.doc = ? AND m.user = ?').all(doc, user), ...parts.flatMap(p => p.grants?.({ doc, user, at }) ?? [])], on = all.filter(g => !g.revoked && (g.until === null || g.until > at));
    if (!on.length) return all.find(g => !g.revoked) ?? all[0];
    const ends = on.map(g => g.until).filter(u => u !== null);
    return { rights: RIGHTS.filter(r => on.some(g => g.rights.split(' ').includes(r))).join(' '), until: ends.length ? Math.min(...ends) : null, offline: Math.min(...on.map(g => g.offline)), revoked: null };
  };

  /** The documents a person may have something on, so not every one has to be put to `decide`: a wide net, never the answer.
   *  `null`: it could be any, because a part gives access and does not say where. */
  const reach = user => {
    const more = parts.filter(p => p.grants).map(p => p.reach?.({ user }) ?? null); if (more.includes(null)) return null;
    return [...new Set([...q('SELECT doc FROM grants WHERE user = ? UNION SELECT g.doc FROM group_grants g JOIN members m ON m.grp = g.grp WHERE m.user = ?').all(user, user).map(r => r.doc), ...more.flat()])];
  };
  /** Everything the parts themselves gave this person by name is taken away. */
  const forget = (me, user) => { for (const p of parts) p.forget?.({ me, user, at: now() }); };

  /** The device a document is opened on, kept so a lost one can be shut out. */
  const seen = (me, device) => {
    const id = device?.id, label = typeof device?.label === 'string' ? device.label.replace(/[\p{Cc}\p{Cf}]/gu, '').trim().slice(0, 80) : '';
    if (typeof id !== 'string' || !/^[\w-]{16,64}$/.test(id)) throw bad('The app did not say which device this is.');
    /* (a signed-in session belongs to the first device it opens something on: the number is only what the app says, so a
       lost device that takes a new one has to sign in again) */
    if (me.session) {
      const s = q('SELECT device FROM sessions WHERE token = ?').get(me.session);
      if (s?.device && s.device !== id) { q('DELETE FROM sessions WHERE token = ?').run(me.session); throw new Refused(401, 'sign-in', 'Sign in first.'); }
      if (s && !s.device) q('UPDATE sessions SET device = ? WHERE token = ?').run(id, me.session);
    }
    /* (every private window counts as a device: the one unused for longest makes room, never one that is shut out) */
    if (!q('SELECT 1 FROM devices WHERE user = ? AND id = ?').get(me.id, id) && q('SELECT count(*) AS n FROM devices WHERE user = ?').get(me.id).n >= MOST_DEVICES
      && !q('DELETE FROM devices WHERE user = ? AND id = (SELECT id FROM devices WHERE user = ? AND off IS NULL ORDER BY last LIMIT 1)').run(me.id, me.id).changes) { log(me.name, 'refused', null, 'devices'); throw new Refused(403, 'devices', 'This account has too many devices.'); }
    q('INSERT INTO devices (id, user, label, first, last) VALUES (?, ?, ?, ?, ?) ON CONFLICT (user, id) DO UPDATE SET last = excluded.last, label = excluded.label').run(id, me.id, label || 'Computer', now(), now());
    return q('SELECT * FROM devices WHERE user = ? AND id = ?').get(me.id, id);
  };
  /** The one place that decides whether a person may open a document, asked for opening, for checking, for licences kept
   *  offline and for every report: `{ g }` with what they may do, or `{ no: [code, words, why] }`. A part may refuse or allow
   *  less, never more. `code` is one that every PDFBrick knows; `why` tells newer ones more. */
  const decide = (d, user, at) => {
    let g = d && accessOf(d.id, user, at);
    /* (a document that is not there and one not shared with this person read the same) */
    if (!g) return { no: ['no-access', 'You have no access to this document.'] };
    if (d.revoked || g.revoked) return { no: ['revoked', 'Access to this document was taken away.'] };
    for (const p of parts) {
      const r = p.gate?.({ d, user, g, at }); if (r?.no) return r;
      if (r?.g) g = { ...g, rights: RIGHTS.filter(x => g.rights.split(' ').includes(x) && (r.g.rights ?? g.rights).split(' ').includes(x)).join(' '), until: least(g.until, r.g.until ?? null), offline: Math.min(g.offline, r.g.offline ?? g.offline) };
    }
    if (g.until !== null && g.until <= at) return { no: ['expired', 'Your access to this document has ended.'] };
    return { g };
  };
  const licence = (me, id, device, opening = false) => {
    const d = q('SELECT * FROM docs WHERE id = ?').get(String(id));
    const no = (code, message, why) => { log(me.name, 'refused', d?.id ?? null, why ?? code); throw new Refused(403, code, message, undefined, why); };
    const on = seen(me, device), at = now(); let r = decide(d, me.id, at);
    if (r.no) no(...r.no);
    if (on.off) no('device-off', 'This device was shut out. Ask the person who manages the server.');
    /* (what counts openings does so here, once everything else has said yes; it may still refuse, and then nothing was counted) */
    if (opening) { try { r = together(() => { for (const p of parts) { const x = p.opening?.({ d, me, g: r.g, at, device: on }); if (x?.no) throw x; } const last = decide(d, me.id, at); if (last.no) throw last; return last; }); } catch (e) { if (!e.no) throw e; no(...e.no); } }
    const g = r.g, last = at + g.offline * 3_600_000;
    const made = { d, on, licence: { v: 1, doc: d.id, title: d.title, user: me.id, name: me.name, device: on.id, rights: g.rights ? g.rights.split(' ') : [], issued: at, until: g.until, offlineUntil: g.offline ? Math.min(last, g.until ?? last) : null, recheck: RECHECK, watermark: !!d.watermark } };
    /* (after an opening and after every renewal: only here is it known until when it can be read offline) */
    for (const p of parts) p.given?.({ d, me, device: on, licence: made.licence, at });
    return made;
  };

  /** Whether this account has to set up its second step before it can do anything else. */
  const mustSet = u => !u.sso && !u.code && (second === 'all' || (second === 'admins' && u.role === 'admin'));
  const secretOf = u => unseal(`code ${u.id}`, u.code);
  /** Uses up a code from the phone or from paper: 'phone', 'paper' or null. The same code never counts twice, not even at the same moment. */
  const useCode = (u, code) => together(() => {
    const x = again(u.id); if (!x?.code || x.code !== u.code) return null;
    const step = stepOf(secretOf(x), code, now(), x.code_last);
    if (step !== null) { q('UPDATE users SET code_last = ? WHERE id = ?').run(step, x.id); return 'phone'; }
    const p = paperForm(code), left = JSON.parse(x.paper ?? '[]'), h = p && sha(`${x.id} ${p}`); if (!p || !left.includes(h)) return null;
    q('UPDATE users SET paper = ? WHERE id = ?').run(JSON.stringify(left.filter(c => c !== h)), x.id); return 'paper';
  });
  /* set up but not confirmed yet, for 10 minutes */
  const setups = new Map();
  const begin = (u, how) => {
    const token = randomBytes(32).toString('base64url'), expires = now() + SESSION_MS;
    q('DELETE FROM sessions WHERE expires <= ?').run(now());
    q('INSERT INTO sessions (token, user, expires) VALUES (?, ?, ?)').run(sha(token), u.id, expires);
    log(u.name, how);
    return { token, expires, name: u.name, role: u.role, ...(mustSet(u) && { setUp: true }) };
  };

  /* ---- the parts, each with what it needs of the core and nothing it could go around */
  /** A newer version of a document (collections.mjs): each part copies what it keeps about the old one, so nothing it had shut opens again. */
  const carry = (from, to) => { for (const p of parts) p.carry?.({ from, to }); };
  /** Why a document is shut to whoever asks, as refusals: for what is given without knowing the person, like a link to its
   *  locked file. It never gives access; that is `decide` alone. */
  const shut = (d, at) => [d.revoked ? ['revoked', 'Access to this document was taken away.'] : null, ...parts.map(p => p.gate?.({ d, user: '', g: { rights: '', until: null, offline: 0, revoked: null }, at })?.no)].filter(Boolean);
  /** An account as it is from now on. Inside a transaction; whoever calls has checked what was asked for. */
  const changed = (me, u, { active, role, step, hash = null }) => {
    const on = active ?? !!u.active, as = role ?? u.role;
    if (u.role === 'admin' && u.active && (!on || as !== 'admin') && admins() < 2) throw new Refused(409, 'last-admin', 'This is the last admin. Make someone else an admin first.');
    q('UPDATE users SET active = ?, role = ?, hash = ? WHERE id = ?').run(on ? 1 : 0, as, hash ?? u.hash, u.id);
    if (step === false) q('UPDATE users SET code = NULL, paper = NULL WHERE id = ?').run(u.id);
    if (!on || hash || as !== u.role || step === false) q('DELETE FROM sessions WHERE user = ?').run(u.id);
    log(me.name, 'account changed', null, `${u.name}: ${[active !== undefined && (on ? 'on' : 'off'), role && `role ${role}`, hash && 'new password', step === false && 'second step taken off'].filter(Boolean).join(', ')}`);
  };
  const core = { dir, q, now, log, together, rehearse, reach, forget, person, again, groupOf, managed, cleanName, folded, people, setGrant, checkRights, checkUntil, checkOffline, decide, meta, setMeta, seal, unseal, bad, Refused, RIGHTS, allTogether, mustSet, newName, carry, shut };
  parts.push(...PARTS.map(p => ({ name: p.name, ...p.make?.(core) })));

  return {
    ...Object.fromEntries(parts.map(p => [p.name, p.can ?? {}])),
    close: () => db.close(),
    /** Once, by the server itself and by no other command: a part clears what the last run left behind. */
    started() { for (const p of parts) p.started?.(); },
    /** `still`: asked after the password was worked out, which takes a moment: whether the one who asks still may. */
    async addUser(by, { name, password, role }, still = () => {}) {
      const n = newName(name); checkPassword(password);
      if (!ROLES.includes(role)) throw bad('The role is not known.');
      const hash = await hashPassword(password); still();
      if (person(n)) throw new Refused(409, 'name-taken', 'There is already an account with this name.');
      const id = randomUUID();
      q('INSERT INTO users (id, name, fold, hash, role, created) VALUES (?, ?, ?, ?, ?, ?)').run(id, n, folded(n), hash, role, now());
      log(by, 'account added', null, `${n} (${role})`);
      return { id, name: n, role };
    },
    users: () => q('SELECT id, name, role, active, created, sso IS NOT NULL AS company, code IS NOT NULL AS second FROM users ORDER BY name').all().map(u => ({ ...u, active: !!u.active, company: !!u.company, second: !!u.second })),
    async changeUser(me, id, { active, role, password, second: step }, still = () => {}) {
      let u = again(String(id));
      if (!u) throw new Refused(404, 'not-found', 'There is no such account.');
      if (role !== undefined && !ROLES.includes(role)) throw bad('The role is not known.');
      if (active !== undefined && typeof active !== 'boolean') throw bad('On or off is needed.');
      /* (for someone who lost the phone and the paper. One's own is taken off with a code, so a session left open is not enough) */
      if (step !== undefined && step !== false) throw bad('It can only be taken off here.');
      if (step === false && u.id === me.id) throw bad('Take off your own second step on your account page.');
      const noPassword = () => { if (u.sso && password !== undefined) throw new Refused(409, 'company-account', 'This person signs in with the company account and has no password here.'); };
      noPassword();
      const hash = password === undefined ? null : await hashPassword(checkPassword(password)); still();
      /* (read again: another change may have been made meanwhile, and must stand) */
      together(() => { u = again(u.id); noPassword(); changed(me, u, { active, role, step, hash }); });
    },
    /** Off, without waiting for anything, so it can be one step of several that are saved together (leaving.mjs). */
    turnOff(me, id) { const u = again(id); if (u?.active) together(() => changed(me, u, { active: false })); },
    /** `tries`: counts wrong codes for one account, from wherever they come. */
    async login(name, password, code, tries = { check() {}, miss() {}, clear() {} }) {
      const u = typeof name === 'string' && name.trim() && name.length <= 80 ? q('SELECT * FROM users WHERE fold = ? ORDER BY name = ? COLLATE BINARY DESC').get(folded(name), name.normalize('NFKC').trim()) : undefined;
      const right = await samePassword(typeof password === 'string' ? password.slice(0, 200) : '', u?.hash ?? NOBODY);
      /* (asked again: the account could have been turned off, or its password changed, while the password was checked) */
      const still = u && q('SELECT active, hash FROM users WHERE id = ?').get(u.id);
      if (!u || u.sso || !right || !still?.active || still.hash !== u.hash) { log(u?.name ?? null, 'sign-in refused'); throw new Refused(401, 'wrong-password', 'The name or password is wrong.'); }
      const x = again(u.id); if (!x.code) return begin(x, 'signed in');
      if (code === undefined || code === null || code === '') throw new Refused(401, 'code-needed', 'Type the code from your phone.');
      /* (counted before it is looked at, so many sent at once are counted too) */
      tries.check(x.id); tries.miss(x.id);
      const how = useCode(x, code); if (!how) { log(x.name, 'sign-in refused', null, 'wrong code'); throw new Refused(401, 'wrong-code', 'The code is wrong or was used already. Wait for the next one.'); }
      tries.clear(x.id); return begin(x, how === 'paper' ? 'signed in with a code on paper' : 'signed in');
    },
    /** One's own second step: whether it is on, whether it has to be, and how many codes on paper are left. */
    secondStep(me) { const u = again(me.id); return { on: !!u.code, must: mustSet(u), needed: !u.sso && (second === 'all' || (second === 'admins' && u.role === 'admin')), left: JSON.parse(u.paper ?? '[]').length }; },
    async startSecond(me, password) {
      const u = again(me.id); if (u.sso) throw new Refused(409, 'company-account', 'You sign in with the company account, which has a second step of its own.');
      if (!await samePassword(typeof password === 'string' ? password.slice(0, 200) : '', u.hash)) { log(me.name, 'second step refused', null, 'wrong password'); throw new Refused(403, 'wrong-password', 'The password is wrong.'); }
      if (again(u.id).code) throw new Refused(409, 'code-on', 'The second step is on already.');
      const secret = newSecret(); setups.set(u.id, { secret, end: now() + 600_000 });
      return { secret: base32(secret), address: address(secret, u.name, org) };
    },
    /** On from the first right code: that proves the phone has it. The codes on paper are shown this once. */
    confirmSecond(me, code) {
      const s = setups.get(me.id); if (!s || s.end <= now()) { setups.delete(me.id); throw new Refused(409, 'code-late', 'This took too long. Start again.'); }
      const step = stepOf(s.secret, code, now()); if (step === null) throw new Refused(403, 'wrong-code', 'The code is wrong. Look at your phone again.');
      const codes = paperCodes(); setups.delete(me.id);
      together(() => {
        if (!q('UPDATE users SET code = ?, code_last = ?, paper = ? WHERE id = ? AND code IS NULL AND active = 1 AND sso IS NULL').run(seal(`code ${me.id}`, s.secret), step, JSON.stringify(codes.map(c => sha(`${me.id} ${paperForm(c)}`))), me.id).changes) throw new Refused(409, 'changed-meanwhile', 'The account was changed meanwhile. Sign in again.');
        /* (whoever signed in with the password alone is signed out) */
        q('DELETE FROM sessions WHERE user = ? AND token <> ?').run(me.id, me.session); log(me.name, 'second step on');
      });
      return { codes };
    },
    endSecond(me, code) {
      const u = again(me.id); if (!u.code) return;
      if (!useCode(u, code)) { log(me.name, 'second step refused', null, 'wrong code'); throw new Refused(403, 'wrong-code', 'The code is wrong or was used already. Wait for the next one.'); }
      q('UPDATE users SET code = NULL, paper = NULL WHERE id = ?').run(u.id); log(me.name, 'second step off');
    },
    /** The account of someone the company sign-in vouches for, made on their first visit: a reader, who can open nothing until given access. */
    async ssoUser(sso, wanted, grow) {
      const known = () => q('SELECT * FROM users WHERE sso = ?').get(sso);
      let u = known();
      if (!u) {
        if (!grow) { log(null, 'sign-in refused', null, 'no account for this company account'); throw new Refused(403, 'no-account', 'You have no account here. Ask the person who manages the server.'); }
        /* (the first of the names the company gives that can be used, made short and clean) */
        const name = [wanted].flat().map(w => { try { return newName(String(w ?? '').normalize('NFKC').replace(/[\p{Cc}\p{Default_Ignorable_Code_Point}]/gu, '').trim().slice(0, 80).toWellFormed().trim()); } catch { return null; } }).find(Boolean);
        if (!name) { log(null, 'sign-in refused', null, 'the company account has no name that can be used'); throw new Refused(403, 'no-name', 'Your company account has no name that can be used here. Ask the person who manages the server.'); }
        const hash = await hashPassword(randomBytes(32).toString('hex'));
        u = known();
        /* (never joined to an account that is there already: that could hand it to someone else) */
        if (!u && person(name)) { log(name, 'sign-in refused', null, 'the name is another account\'s'); throw new Refused(409, 'name-taken', 'There is already another account with your name. Ask the person who manages the server.'); }
        if (!u) { q("INSERT INTO users (id, name, fold, hash, role, created, sso) VALUES (?, ?, ?, ?, 'reader', ?, ?)").run(randomUUID(), name, folded(name), hash, now(), sso); log(name, 'account added', null, `${name} (reader, company account)`); u = known(); }
      }
      if (!u.active) { log(u.name, 'sign-in refused'); throw new Refused(403, 'account-off', 'Your account is turned off.'); }
      return { id: u.id, name: u.name };
    },
    /** A link an admin gives a person, so their account here is from then on opened with the company account. Used once, for 7 days. */
    joinCode(me, id) {
      const u = again(String(id)); if (!u) throw new Refused(404, 'not-found', 'There is no such account.');
      if (u.sso) throw new Refused(409, 'company-account', 'This person signs in with the company account already.');
      const code = randomBytes(32).toString('base64url');
      q('INSERT INTO joins (code, user, expires) VALUES (?, ?, ?) ON CONFLICT (user) DO UPDATE SET code = excluded.code, expires = excluded.expires').run(sha(code), u.id, now() + 7 * 86_400_000);
      log(me.name, 'company sign-in offered', null, u.name); return code;
    },
    joinable: code => !!q('SELECT 1 FROM joins WHERE code = ? AND expires > ?').get(sha(String(code)), now()),
    ssoJoin(sso, code) {
      return together(() => {
        const j = q('SELECT user FROM joins WHERE code = ? AND expires > ?').get(sha(String(code)), now()), u = j && again(j.user);
        if (!u || u.sso) throw new Refused(403, 'join-over', 'This link was used already or is too old. Ask for a new one.');
        if (!u.active) throw new Refused(403, 'account-off', 'Your account is turned off.');
        if (q('SELECT 1 FROM users WHERE sso = ?').get(sso)) throw new Refused(409, 'joined-elsewhere', 'Your company account already belongs to another account here. Ask the person who manages the server.');
        q('DELETE FROM joins WHERE user = ?').run(u.id); q('DELETE FROM sessions WHERE user = ?').run(u.id); q('UPDATE users SET sso = ?, code = NULL, paper = NULL WHERE id = ?').run(sso, u.id);
        log(u.name, 'joined to the company account'); return { id: u.id, name: u.name };
      });
    },
    ssoSession({ id }) {
      const u = q('SELECT * FROM users WHERE id = ? AND active = 1').get(id); if (!u) throw new Refused(403, 'account-off', 'Your account is turned off.');
      return begin(u, 'signed in with the company account');
    },
    session(token) {
      const s = token && q('SELECT u.id, u.name, u.role, u.sso IS NOT NULL AS company, u.sso, u.code, s.token AS session FROM sessions s JOIN users u ON u.id = s.user WHERE s.token = ? AND s.expires > ? AND u.active = 1').get(sha(token), now());
      if (!s) throw new Refused(401, 'sign-in', 'Sign in first.');
      const { sso, code, ...me } = s; return { ...me, setUp: mustSet({ sso, code, role: s.role }) };
    },
    logout(token) { q('DELETE FROM sessions WHERE token = ?').run(sha(token)); },
    addDoc(me, { title, key, people: list = [], watermark = false }) {
      if (typeof watermark !== 'boolean') throw bad('On or off is needed.');
      const t = typeof title === 'string' ? title.replace(/\p{Cc}/gu, ' ').trim() : '';
      if (!t || t.length > 200) throw bad('Give the document a title of 1 to 200 letters.');
      const k = typeof key === 'string' && /^[A-Za-z0-9+/]{43}=$/.test(key) ? Buffer.from(key, 'base64') : null;
      if (k?.length !== 32) throw bad('The key is not a 256-bit key.');
      if (!Array.isArray(list) || list.length > 500) throw bad('The list of people is not right.');
      const id = randomUUID();
      together(() => {
        q('INSERT INTO docs (id, title, owner, key, created, watermark) VALUES (?, ?, ?, ?, ?, ?)').run(id, t, me.id, seal(id, k), now(), watermark ? 1 : 0);
        for (const p of [{ name: me.name, rights: RIGHTS }, ...list.filter(p => p?.group !== undefined || folded(cleanName(p?.name)) !== folded(me.name))]) setGrant(id, p);
        log(me.name, 'protected', id, t);
      });
      return { id };
    },
    /** The newest first, `DOCS_AT_ONCE` at a time: `after` is the last one of the answer before. `find`: letters in the title. `id`: that one alone. */
    docs(me, { after, find, id } = {}) {
      const last = after ? q('SELECT created, id FROM docs WHERE id = ?').get(String(after)) : null, words = folded(String(find ?? '').slice(0, 200));
      if (after && !last) throw bad('There is no such document to go on from.');
      const where = [me.role !== 'admin' && ['d.owner = ?', me.id], last && ['(d.created, d.id) < (?, ?)', last.created, last.id], words && ['instr(folded(d.title), ?) > 0', words], id && ['d.id = ?', String(id)]].filter(Boolean);
      const all = q(`SELECT d.id, d.title, u.name AS owner, d.created, d.revoked, d.watermark FROM docs d JOIN users u ON u.id = d.owner ${where.length ? `WHERE ${where.map(w => w[0]).join(' AND ')}` : ''} ORDER BY d.created DESC, d.id DESC LIMIT ${DOCS_AT_ONCE + 1}`).all(...where.flatMap(w => w.slice(1)));
      return { docs: all.slice(0, DOCS_AT_ONCE).map(d => ({ ...d, watermark: !!d.watermark, people: people(d.id) })), more: all.length > DOCS_AT_ONCE };
    },
    /** Changes both or, when one of them is not right, neither. */
    changeDoc(me, id, { watermark, revoked }) { together(() => { if (watermark !== undefined) this.setWatermark(me, id, watermark); if (revoked !== undefined || watermark === undefined) this.revokeDoc(me, id, revoked); }); },
    revokeDoc(me, id, revoked) {
      if (typeof revoked !== 'boolean') throw bad('On or off is needed.');
      const d = managed(me, id);
      q('UPDATE docs SET revoked = ? WHERE id = ?').run(revoked ? now() : null, d.id);
      log(me.name, revoked ? 'closed to everyone' : 'opened again', d.id, d.title);
    },
    setWatermark(me, id, on) {
      if (typeof on !== 'boolean') throw bad('On or off is needed.');
      const d = managed(me, id);
      q('UPDATE docs SET watermark = ? WHERE id = ?').run(on ? 1 : 0, d.id);
      log(me.name, on ? 'reader\'s name on the pages' : 'no name on the pages', d.id, d.title);
    },
    groups: () => q('SELECT id, name FROM groups ORDER BY name').all().map(g => ({ ...g, members: q('SELECT u.name FROM members m JOIN users u ON u.id = m.user WHERE m.grp = ? ORDER BY u.name').all(g.id).map(u => u.name) })),
    addGroup(me, name) {
      const n = cleanName(name), id = randomUUID();
      if (q('SELECT 1 FROM groups WHERE fold = ?').get(folded(n))) throw new Refused(409, 'name-taken', 'There is already a group with this name.');
      q('INSERT INTO groups (id, name, fold, created) VALUES (?, ?, ?, ?)').run(id, n, folded(n), now());
      log(me.name, 'group added', null, n);
      return { id, name: n };
    },
    /** Everyone who had access only through it loses that access. */
    removeGroup(me, id) {
      const g = q('SELECT * FROM groups WHERE id = ?').get(String(id)); if (!g) throw new Refused(404, 'no-group', 'There is no such group.');
      q('DELETE FROM groups WHERE id = ?').run(g.id);
      log(me.name, 'group removed', null, g.name);
    },
    member(me, id, { name, on }) {
      if (typeof on !== 'boolean') throw bad('On or off is needed.');
      const g = q('SELECT * FROM groups WHERE id = ?').get(String(id)), u = person(name);
      if (!g) throw new Refused(404, 'no-group', 'There is no such group.');
      if (!u) throw new Refused(404, 'no-person', `There is no account named ${cleanName(name)}.`);
      if (on) q('INSERT OR IGNORE INTO members (grp, user) VALUES (?, ?)').run(g.id, u.id); else q('DELETE FROM members WHERE grp = ? AND user = ?').run(g.id, u.id);
      log(me.name, on ? 'put in a group' : 'taken out of a group', null, `${u.name}: ${g.name}`);
    },
    grant(me, id, p) {
      const d = managed(me, id);
      together(() => { const u = setGrant(d.id, p); log(me.name, 'access given', d.id, `${u.name}: ${['read', ...(p.rights ?? [])].join(', ')}${p.until ? `, until ${new Date(p.until).toISOString()}` : ''}`); });
    },
    revoke(me, id, { name, group }) {
      const d = managed(me, id);
      if (group !== undefined) {
        const g = groupOf(group);
        if (!q('UPDATE group_grants SET revoked = ? WHERE doc = ? AND grp = ? AND revoked IS NULL').run(now(), d.id, g.id).changes) throw new Refused(404, 'no-group', 'This group has no access to take away.');
        log(me.name, 'access taken away', d.id, `group ${g.name}`); return;
      }
      const u = person(name);
      const done = u && q('UPDATE grants SET revoked = ? WHERE doc = ? AND user = ? AND revoked IS NULL').run(now(), d.id, u.id).changes;
      if (!done) throw new Refused(404, 'no-person', 'This person has no access to take away.');
      log(me.name, 'access taken away', d.id, u.name);
    },
    /** The one place a document's key leaves the server. */
    openDoc(me, id, device) {
      const { d, on, licence: l } = licence(me, id, device, true);
      log(me.name, 'opened', d.id, `on ${on.label}${l.offlineUntil ? ', may be read offline' : ''}`);
      return { key: unseal(d.id, d.key).toString('base64'), ...signed(current(), l) };
    },
    /** Asked while a document is open, and to renew an offline licence: no key, and only a refusal is logged. */
    checkDoc: (me, id, device) => signed(current(), licence(me, id, device).licence),
    /** Asked with a licence instead of a session, by an app that reads offline and has just come online: whether that
     *  licence still counts. It gives nothing new: no key, and never more than the licence already allows. When its author
     *  allows less by now, the answer is the same licence cut down to that, signed; otherwise it is empty. */
    stillGood({ licence: text, signature }) {
      let l = null;
      try { if (typeof text === 'string' && text.length < 10_000 && isSigned(current(), text, signature)) l = JSON.parse(text); } catch { /* not one of ours */ }
      if (!l) throw bad('This is not a licence of this server.');
      const u = again(l.user), d = q('SELECT * FROM docs WHERE id = ?').get(l.doc), on = u && q('SELECT off FROM devices WHERE user = ? AND id = ?').get(u.id, l.device);
      const no = (code, message, why) => { throw new Refused(403, code, message, undefined, why); };
      if (!u?.active) no('account-off', 'Your account is turned off.');
      const { g, no: why } = decide(d, u.id, now()); if (why) no(...why);
      if (on?.off) no('device-off', 'This device was shut out. Ask the person who manages the server.');
      const until = least(l.until, g.until);
      const less = { ...l, rights: l.rights.filter(r => g.rights.split(' ').includes(r)), until, offlineUntil: l.offlineUntil === null || !g.offline ? null : least(l.offlineUntil, l.issued + g.offline * 3_600_000, until), watermark: l.watermark || !!d.watermark };
      const same = less.rights.length === l.rights.length && ['until', 'offlineUntil', 'watermark'].every(k => less[k] === l[k]);
      return same ? {} : signed(current(), less);
    },
    signKey: () => publicOf(current()),
    devices: (me, user) => q('SELECT id, label, first, last, off FROM devices WHERE user = ? ORDER BY last DESC').all(me.role === 'admin' && user ? String(user) : me.id),
    /** A person shuts out their own lost device; an admin anyone's. It gets no key and no new licence from then on. */
    switchDevice(me, { user, id, off }) {
      if (typeof off !== 'boolean') throw bad('On or off is needed.');
      const whose = me.role === 'admin' && user ? String(user) : me.id;
      if (!q('UPDATE devices SET off = ? WHERE user = ? AND id = ?').run(off ? now() : null, whose, String(id)).changes) throw new Refused(404, 'not-found', 'There is no such device.');
      const about = q('SELECT d.label, u.name FROM devices d JOIN users u ON u.id = d.user WHERE d.user = ? AND d.id = ?').get(whose, String(id));
      /* (signed out there too, and with it every session that has not said its device: it could be the lost one) */
      if (off) q('DELETE FROM sessions WHERE user = ? AND (device = ? OR device IS NULL) AND token <> ?').run(whose, String(id), me.session ?? '');
      log(me.name, off ? 'device shut out' : 'device let in again', null, `${about.label} of ${about.name}`);
    },
    async changePassword(me, { old, password }) {
      const u = again(me.id);
      checkPassword(password);
      if (u.sso) throw new Refused(409, 'company-account', 'You sign in with the company account and have no password here.');
      if (!await samePassword(typeof old === 'string' ? old.slice(0, 200) : '', u.hash)) { log(me.name, 'password change refused'); throw new Refused(403, 'wrong-password', 'The old password is wrong.'); }
      const hash = await hashPassword(password);
      together(() => {
        /* (only over the password that was checked: one an admin set meanwhile stands) */
        if (!q('UPDATE users SET hash = ? WHERE id = ? AND hash = ? AND active = 1 AND sso IS NULL').run(hash, u.id, u.hash).changes) throw new Refused(409, 'changed-meanwhile', 'The account was changed meanwhile. Sign in again.');
        q('DELETE FROM sessions WHERE user = ?').run(u.id); log(me.name, 'own password changed');
      });
    },
    /** A document passes to another author, for when someone leaves. */
    handOver(me, id, name) {
      if (me.role !== 'admin') throw new Refused(403, 'admin-only', 'Only an admin can do this.');
      const d = managed(me, id), u = person(name);
      if (!u?.active || u.role === 'reader') throw new Refused(404, 'no-person', 'Choose an author or admin whose account is on.');
      together(() => { q('UPDATE docs SET owner = ? WHERE id = ?').run(u.id, d.id); log(me.name, 'handed over', d.id, u.name); });
    },
    /** How often documents were opened on each of the last seven days: all of them for an admin, their own for an author.
        `from`: midnight today where the person is. */
    week(me, from) {
      const at = Number.isSafeInteger(from) && Math.abs(now() - from) < 2 * 86_400_000 ? from : now() - now() % 86_400_000, first = at - 6 * 86_400_000, days = Array(7).fill(0), own = me.role !== 'admin';
      for (const { d, n } of q(`SELECT CAST((at - ?) / 86400000 AS INTEGER) AS d, count(*) AS n FROM log WHERE at >= ? AND at < ? AND what = 'opened'${own ? ' AND doc IN (SELECT id FROM docs WHERE owner = ?)' : ''} GROUP BY d`).all(first, first, at + 86_400_000, ...(own ? [me.id] : []))) days[d] = n;
      return days;
    },
    status: () => ({ documents: q('SELECT count(*) AS n FROM docs').get().n, accounts: q('SELECT count(*) AS n FROM users WHERE active = 1').get().n, lastBackup: Number(meta('backup')) || null, backupProblem: meta('backup-problem') || null, backupOldKeys: Number(meta('backup')) > 0 && Number(meta('keys-made')) >= Number(meta('backup')) }),

    /* ---- recovery: from the server's own command line only (rights.mjs), never over the network */
    /** A copy of the database, the keys it was written with, and what is in it: counted in the copy, since people go on working. */
    snapshot(to) {
      const at = now(), keys = current(); q('VACUUM INTO ?').run(to); if (meta('keys') !== keys.id) throw new Error('The master key was changed meanwhile. Make the backup again.');
      const copy = new DatabaseSync(to, { readOnly: true }); try { return { keys, at, documents: copy.prepare('SELECT count(*) AS n FROM docs').get().n }; } finally { copy.close(); }
    },
    count: () => q('SELECT count(*) AS n FROM docs').get().n,
    healthy: () => q('PRAGMA integrity_check').get().integrity_check === 'ok',
    /** Whether it can read and write: a full or read-only disk shows here before someone's document is refused. */
    alive() { setMeta('alive', now()); return true; },
    lastBackup: () => Number(meta('backup')) || 0,
    /** Why the last automatic backup failed, shown to admins until one works. */
    backupProblem(why) { if (why && why !== meta('backup-problem')) log('this computer', 'backup failed', null, why); setMeta('backup-problem', why ?? ''); },
    backedUp(at = now()) { setMeta('backup', at); log('this computer', 'backup made'); },
    endSessions() { q('DELETE FROM sessions').run(); for (const p of parts) p.restored?.(); log('this computer', 'restored from a backup'); },
    /** Reads every document key once; how many there are. */
    checkKeys() { const all = q('SELECT id, key FROM docs').all(); for (const d of all) if (unseal(d.id, d.key).length !== 32) throw new Error('A document key is damaged.'); for (const u of q('SELECT * FROM users WHERE code IS NOT NULL').all()) secretOf(u); return all.length; },
    /** A new master key: every document key is written again under it. Documents and licences stay as they are. */
    newMasterKey() {
      let n = 0;
      together(() => {
        const old = current(), made = madeKeys(old.signing);
        prepareNext(dir, made);
        for (const d of q('SELECT id, key FROM docs').all()) { q('UPDATE docs SET key = ? WHERE id = ?').run(seal(d.id, unseal(d.id, d.key, old), made), d.id); n++; }
        for (const u of q('SELECT id, code FROM users WHERE code IS NOT NULL').all()) q('UPDATE users SET code = ? WHERE id = ?').run(seal(`code ${u.id}`, unseal(`code ${u.id}`, u.code, old), made), u.id);
        setMeta('keys', made.id); setMeta('keys-made', now()); log('this computer', 'new master key', null, `${n} documents`);
      });
      current(); return n;
    },
    async resetPassword(name, password) {
      const u = person(name); if (!u) throw new Error(`There is no account named ${name}.`);
      const hash = await hashPassword(checkPassword(password));
      together(() => { q("UPDATE users SET hash = ?, active = 1, role = 'admin', sso = NULL, code = NULL, paper = NULL WHERE id = ?").run(hash, u.id); q('DELETE FROM sessions WHERE user = ?').run(u.id); log('this computer', 'admin recovered', null, u.name); });
    },
    /** 500 at a time, from `before` back. `changes`: without what was opened, refused and signed in, so many of those cannot hide who was given access. */
    log(me, doc, { before, changes } = {}) {
      const from = Number.isSafeInteger(before) ? before : Number.MAX_SAFE_INTEGER, only = changes ? "AND what NOT IN ('opened', 'refused', 'signed in', 'signed in with the company account', 'signed in with a code on paper', 'looked things up', 'sign-in refused', 'second step refused', 'password change refused', 'file given', 'file given by a link')" : '';
      if (doc) { const d = managed(me, doc); return q(`SELECT id, at, who, what, about FROM log WHERE doc = ? AND id < ? ${only} ORDER BY id DESC LIMIT 500`).all(d.id, from); }
      if (me.role !== 'admin') throw new Refused(403, 'admin-only', 'Only an admin can do this.');
      return q(`SELECT l.id, l.at, l.who, l.what, l.about, d.title FROM log l LEFT JOIN docs d ON d.id = l.doc WHERE l.id < ? ${only} ORDER BY l.id DESC LIMIT 500`).all(from);
    },
  };
}
