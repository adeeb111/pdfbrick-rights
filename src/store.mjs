/* What the server keeps: people, sessions, each document's key and who may open it, and a log. Never the document.
   Document keys are stored encrypted with the master key, which is in a file of its own (keys.mjs). */
import { DatabaseSync } from 'node:sqlite';
import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { anyKeys, firstKeys, keysNamed, madeKeys, prepareNext, publicOf, signed } from './keys.mjs';

const derive = promisify(scrypt);
const COST = { N: 2 ** 16, r: 8, p: 1, maxmem: 128 * 1024 * 1024 };
const SESSION_MS = 12 * 60 * 60 * 1000;
export const ROLES = ['admin', 'author', 'reader'];
/* ('ai': an AI assistant may read it for the person) */
export const RIGHTS = ['print', 'copy', 'edit', 'annotate', 'fill', 'assemble', 'ai'];
export const MIN_PASSWORD = 10;
/** The longest a document may be read without asking the server, in hours (30 days). */
export const MAX_OFFLINE = 720;
/** How often an open document asks again, in seconds: a taken-away access ends within this time. */
export const RECHECK = 300;

/** A refusal with words for the person and a code for the app. */
export class Refused extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}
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

export function openStore(dir, now = () => Date.now()) {
  mkdirSync(dir, { recursive: true });
  let keys = anyKeys(dir) ?? firstKeys(dir);
  const db = new DatabaseSync(join(dir, 'rights.db'));
  db.exec(`PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;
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
  const q = s => db.prepare(s);
  /* (a database made before names could be shown on the pages) */
  if (!q('PRAGMA table_info(docs)').all().some(c => c.name === 'watermark')) db.exec('ALTER TABLE docs ADD COLUMN watermark INTEGER NOT NULL DEFAULT 0');
  if (!q('PRAGMA table_info(users)').all().some(c => c.name === 'sso')) db.exec('ALTER TABLE users ADD COLUMN sso TEXT');
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS users_sso ON users (sso)');
  const meta = name => q('SELECT value FROM meta WHERE name = ?').get(name)?.value;
  const setMeta = (name, value) => { q('INSERT INTO meta (name, value) VALUES (?, ?) ON CONFLICT (name) DO UPDATE SET value = excluded.value').run(name, String(value)); };
  q("INSERT OR IGNORE INTO meta (name, value) VALUES ('keys', ?)").run(keys.id);
  /** The keys that count now: another process may have made new ones since. */
  const current = () => { const id = meta('keys'); if (keys.id !== id) keys = keysNamed(dir, id); return keys; };
  try { current(); } catch (e) { db.close(); throw e; }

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
  const checkPassword = p => { if (typeof p !== 'string' || p.length < MIN_PASSWORD || p.length > 200) throw bad(`The password needs ${MIN_PASSWORD} to 200 letters.`); return p; };
  const checkUntil = u => { if (u === undefined || u === null) return null; if (!Number.isSafeInteger(u) || u <= 0) throw bad('The end date is not a date.'); return u; };
  const checkOffline = h => { if (h === undefined || h === null) return 0; if (!Number.isInteger(h) || h < 0 || h > MAX_OFFLINE) throw bad(`Reading without the server can be allowed for 0 to ${MAX_OFFLINE} hours.`); return h; };
  const checkRights = r => {
    if (!Array.isArray(r) || r.some(x => !RIGHTS.includes(x))) throw bad('The permissions are not known.');
    return RIGHTS.filter(x => r.includes(x)).join(' ');
  };
  const person = name => q('SELECT * FROM users WHERE name = ?').get(cleanName(name));
  const groupOf = name => { const g = q('SELECT * FROM groups WHERE name = ?').get(cleanName(name)); if (!g) throw new Refused(404, 'no-group', `There is no group named ${cleanName(name)}.`); return g; };
  const admins = () => q("SELECT count(*) AS n FROM users WHERE role = 'admin' AND active = 1").get().n;

  /** The document, for the one who made it or an admin. To anyone else it does not exist. */
  const managed = (me, id) => {
    const d = q('SELECT * FROM docs WHERE id = ?').get(String(id));
    if (!d || (me.role !== 'admin' && d.owner !== me.id)) throw new Refused(404, 'not-found', 'There is no such document.');
    return d;
  };
  const together = work => { db.exec('BEGIN IMMEDIATE'); try { const out = work(); db.exec('COMMIT'); return out; } catch (e) { db.exec('ROLLBACK'); throw e; } };
  /** Gives a person, or a whole group, access to a document. */
  const setGrant = (doc, p) => {
    if (p?.group !== undefined) {
      const g = groupOf(p.group);
      q('INSERT INTO group_grants (doc, grp, rights, until, offline, revoked) VALUES (?, ?, ?, ?, ?, NULL) ON CONFLICT (doc, grp) DO UPDATE SET rights = excluded.rights, until = excluded.until, offline = excluded.offline, revoked = NULL')
        .run(doc, g.id, checkRights(p.rights ?? []), checkUntil(p.until), checkOffline(p.offline));
      return { name: `group ${g.name}` };
    }
    const u = person(p?.name);
    if (!u || !u.active) throw new Refused(404, 'no-person', `There is no account named ${cleanName(p?.name)}.`);
    q('INSERT INTO grants (doc, user, rights, until, offline, revoked) VALUES (?, ?, ?, ?, ?, NULL) ON CONFLICT (doc, user) DO UPDATE SET rights = excluded.rights, until = excluded.until, offline = excluded.offline, revoked = NULL')
      .run(doc, u.id, checkRights(p.rights ?? []), checkUntil(p.until), checkOffline(p.offline));
    return u;
  };
  const people = doc => q('SELECT u.name, u.active, g.rights, g.until, g.offline, g.revoked FROM grants g JOIN users u ON u.id = g.user WHERE g.doc = ? ORDER BY u.name').all(doc)
    .map(g => ({ name: g.name, active: !!g.active, rights: g.rights ? g.rights.split(' ') : [], until: g.until, offline: g.offline, revoked: g.revoked }))
    .concat(q('SELECT s.name, g.rights, g.until, g.offline, g.revoked, (SELECT count(*) FROM members m WHERE m.grp = s.id) AS members FROM group_grants g JOIN groups s ON s.id = g.grp WHERE g.doc = ? ORDER BY s.name').all(doc)
      .map(g => ({ group: true, name: g.name, members: g.members, active: true, rights: g.rights ? g.rights.split(' ') : [], until: g.until, offline: g.offline, revoked: g.revoked })));
  /** What a person has on a document. Access given to them by name comes before their groups', and so does access taken
   *  away from them. From several groups: every permission of any of them, until the first of them ends (the next check
   *  works it out again), with the shortest time offline. */
  const accessOf = (doc, user, at) => {
    const own = q('SELECT rights, until, offline, revoked FROM grants WHERE doc = ? AND user = ?').get(doc, user);
    if (own) return own;
    const all = q('SELECT g.rights, g.until, g.offline, g.revoked FROM group_grants g JOIN members m ON m.grp = g.grp WHERE g.doc = ? AND m.user = ?').all(doc, user), on = all.filter(g => !g.revoked && (g.until === null || g.until > at));
    if (!on.length) return all.find(g => !g.revoked) ?? all[0];
    const ends = on.map(g => g.until).filter(u => u !== null);
    return { rights: RIGHTS.filter(r => on.some(g => g.rights.split(' ').includes(r))).join(' '), until: ends.length ? Math.min(...ends) : null, offline: Math.min(...on.map(g => g.offline)), revoked: null };
  };

  /** The device a document is opened on, kept so a lost one can be shut out. */
  const seen = (me, device) => {
    const id = device?.id, label = typeof device?.label === 'string' ? device.label.replace(/[\p{Cc}\p{Cf}]/gu, '').trim().slice(0, 80) : '';
    if (typeof id !== 'string' || !/^[\w-]{16,64}$/.test(id)) throw bad('The app did not say which device this is.');
    if (!q('SELECT 1 FROM devices WHERE user = ? AND id = ?').get(me.id, id) && q('SELECT count(*) AS n FROM devices WHERE user = ?').get(me.id).n >= 50) throw new Refused(403, 'devices', 'This account has too many devices.');
    q('INSERT INTO devices (id, user, label, first, last) VALUES (?, ?, ?, ?, ?) ON CONFLICT (user, id) DO UPDATE SET last = excluded.last, label = excluded.label').run(id, me.id, label || 'Computer', now(), now());
    return q('SELECT * FROM devices WHERE user = ? AND id = ?').get(me.id, id);
  };
  /** The one place that decides whether a person may open a document: the licence, or a refusal. */
  const licence = (me, id, device) => {
    const d = q('SELECT * FROM docs WHERE id = ?').get(String(id)), g = d && accessOf(d.id, me.id, now());
    const no = (code, message) => { log(me.name, 'refused', d?.id ?? null, code); throw new Refused(403, code, message); };
    const on = seen(me, device), at = now();
    /* (a document that is not there and one not shared with this person read the same) */
    if (!g) no('no-access', 'You have no access to this document.');
    if (d.revoked || g.revoked) no('revoked', 'Access to this document was taken away.');
    if (g.until !== null && g.until <= at) no('expired', 'Your access to this document has ended.');
    if (on.off) no('device-off', 'This device was shut out. Ask the person who manages the server.');
    const last = at + g.offline * 3_600_000;
    return { d, on, licence: { v: 1, doc: d.id, title: d.title, user: me.id, name: me.name, device: on.id, rights: g.rights ? g.rights.split(' ') : [], issued: at, until: g.until, offlineUntil: g.offline ? Math.min(last, g.until ?? last) : null, recheck: RECHECK, watermark: !!d.watermark } };
  };

  const begin = (u, how) => {
    const token = randomBytes(32).toString('base64url'), expires = now() + SESSION_MS;
    q('DELETE FROM sessions WHERE expires <= ?').run(now());
    q('INSERT INTO sessions (token, user, expires) VALUES (?, ?, ?)').run(sha(token), u.id, expires);
    log(u.name, how);
    return { token, expires, name: u.name, role: u.role };
  };

  return {
    close: () => db.close(),
    async addUser(by, { name, password, role }) {
      const n = cleanName(name); checkPassword(password);
      if (!ROLES.includes(role)) throw bad('The role is not known.');
      const hash = await hashPassword(password);
      if (person(n)) throw new Refused(409, 'name-taken', 'There is already an account with this name.');
      const id = randomUUID();
      q('INSERT INTO users (id, name, hash, role, created) VALUES (?, ?, ?, ?, ?)').run(id, n, hash, role, now());
      log(by, 'account added', null, `${n} (${role})`);
      return { id, name: n, role };
    },
    users: () => q('SELECT id, name, role, active, created, sso IS NOT NULL AS company FROM users ORDER BY name').all().map(u => ({ ...u, active: !!u.active, company: !!u.company })),
    async changeUser(me, id, { active, role, password }) {
      const u = q('SELECT * FROM users WHERE id = ?').get(String(id));
      if (!u) throw new Refused(404, 'not-found', 'There is no such account.');
      if (role !== undefined && !ROLES.includes(role)) throw bad('The role is not known.');
      if (active !== undefined && typeof active !== 'boolean') throw bad('On or off is needed.');
      if (u.sso && password !== undefined) throw new Refused(409, 'company-account', 'This person signs in with the company account and has no password here.');
      const hash = password === undefined ? u.hash : await hashPassword(checkPassword(password));
      together(() => {
        const on = active ?? !!u.active, as = role ?? u.role;
        if (u.role === 'admin' && u.active && (!on || as !== 'admin') && admins() < 2) throw new Refused(409, 'last-admin', 'This is the last admin. Make someone else an admin first.');
        q('UPDATE users SET active = ?, role = ?, hash = ? WHERE id = ?').run(on ? 1 : 0, as, hash, u.id);
        if (!on || password !== undefined || as !== u.role) q('DELETE FROM sessions WHERE user = ?').run(u.id);
        log(me.name, 'account changed', null, `${u.name}: ${[active !== undefined && (on ? 'on' : 'off'), role && `role ${role}`, password !== undefined && 'new password'].filter(Boolean).join(', ')}`);
      });
    },
    async login(name, password) {
      const u = typeof name === 'string' && name.trim() && name.length <= 80 ? q('SELECT * FROM users WHERE name = ?').get(name.normalize('NFKC').trim()) : undefined;
      const right = await samePassword(typeof password === 'string' ? password.slice(0, 200) : '', u?.hash ?? NOBODY);
      /* (asked again: the account could have been turned off, or its password changed, while the password was checked) */
      const still = u && q('SELECT active, hash FROM users WHERE id = ?').get(u.id);
      if (!u || u.sso || !right || !still?.active || still.hash !== u.hash) { log(u?.name ?? null, 'sign-in refused'); throw new Refused(401, 'wrong-password', 'The name or password is wrong.'); }
      return begin(u, 'signed in');
    },
    /** The account of someone the company sign-in vouches for, made on their first visit: a reader, who can open nothing until given access. */
    async ssoUser(sso, wanted, grow) {
      const known = () => q('SELECT * FROM users WHERE sso = ?').get(sso);
      let u = known();
      if (!u) {
        if (!grow) { log(null, 'sign-in refused', null, 'no account for this company account'); throw new Refused(403, 'no-account', 'You have no account here. Ask the person who manages the server.'); }
        const name = cleanName(wanted), hash = await hashPassword(randomBytes(32).toString('hex'));
        u = known();
        /* (never joined to an account that is there already: that could hand it to someone else) */
        if (!u && person(name)) { log(name, 'sign-in refused', null, 'the name is another account\'s'); throw new Refused(409, 'name-taken', 'There is already another account with your name. Ask the person who manages the server.'); }
        if (!u) { q("INSERT INTO users (id, name, hash, role, created, sso) VALUES (?, ?, ?, 'reader', ?, ?)").run(randomUUID(), name, hash, now(), sso); log(name, 'account added', null, `${name} (reader, company account)`); u = known(); }
      }
      if (!u.active) { log(u.name, 'sign-in refused'); throw new Refused(403, 'account-off', 'Your account is turned off.'); }
      return { id: u.id, name: u.name };
    },
    ssoSession({ id }) {
      const u = q('SELECT * FROM users WHERE id = ? AND active = 1').get(id); if (!u) throw new Refused(403, 'account-off', 'Your account is turned off.');
      return begin(u, 'signed in with the company account');
    },
    session(token) {
      const s = token && q('SELECT u.id, u.name, u.role FROM sessions s JOIN users u ON u.id = s.user WHERE s.token = ? AND s.expires > ? AND u.active = 1').get(sha(token), now());
      if (!s) throw new Refused(401, 'sign-in', 'Sign in first.');
      return s;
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
        for (const p of [{ name: me.name, rights: RIGHTS }, ...list.filter(p => p?.group !== undefined || cleanName(p?.name).toLowerCase() !== me.name.toLowerCase())]) setGrant(id, p);
        log(me.name, 'protected', id, t);
      });
      return { id };
    },
    docs: me => q(`SELECT d.id, d.title, u.name AS owner, d.created, d.revoked, d.watermark FROM docs d JOIN users u ON u.id = d.owner ${me.role === 'admin' ? '' : 'WHERE d.owner = ?'} ORDER BY d.created DESC`)
      .all(...(me.role === 'admin' ? [] : [me.id])).map(d => ({ ...d, watermark: !!d.watermark, people: people(d.id) })),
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
      if (q('SELECT 1 FROM groups WHERE name = ?').get(n)) throw new Refused(409, 'name-taken', 'There is already a group with this name.');
      q('INSERT INTO groups (id, name, created) VALUES (?, ?, ?)').run(id, n, now());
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
      together(() => { const u = setGrant(d.id, p); log(me.name, 'access given', d.id, `${u.name}: ${['read', ...(p.rights ?? [])].join(', ')}${p.until ? `, until ${new Date(p.until).toISOString().slice(0, 10)}` : ''}`); });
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
      const { d, on, licence: l } = licence(me, id, device);
      log(me.name, 'opened', d.id, `on ${on.label}${l.offlineUntil ? ', may be read offline' : ''}`);
      return { key: unseal(d.id, d.key).toString('base64'), ...signed(current(), l) };
    },
    /** Asked while a document is open, and to renew an offline licence: no key, and only a refusal is logged. */
    checkDoc: (me, id, device) => signed(current(), licence(me, id, device).licence),
    signKey: () => publicOf(current()),
    devices: (me, user) => q('SELECT id, label, first, last, off FROM devices WHERE user = ? ORDER BY last DESC').all(me.role === 'admin' && user ? String(user) : me.id),
    /** A person shuts out their own lost device; an admin anyone's. It gets no key and no new licence from then on. */
    switchDevice(me, { user, id, off }) {
      if (typeof off !== 'boolean') throw bad('On or off is needed.');
      const whose = me.role === 'admin' && user ? String(user) : me.id;
      if (!q('UPDATE devices SET off = ? WHERE user = ? AND id = ?').run(off ? now() : null, whose, String(id)).changes) throw new Refused(404, 'not-found', 'There is no such device.');
      const about = q('SELECT d.label, u.name FROM devices d JOIN users u ON u.id = d.user WHERE d.user = ? AND d.id = ?').get(whose, String(id));
      log(me.name, off ? 'device shut out' : 'device let in again', null, `${about.label} of ${about.name}`);
    },
    async changePassword(me, { old, password }) {
      const u = q('SELECT * FROM users WHERE id = ?').get(me.id);
      checkPassword(password);
      if (u.sso) throw new Refused(409, 'company-account', 'You sign in with the company account and have no password here.');
      if (!await samePassword(typeof old === 'string' ? old.slice(0, 200) : '', u.hash)) throw new Refused(403, 'wrong-password', 'The old password is wrong.');
      const hash = await hashPassword(password);
      together(() => { q('UPDATE users SET hash = ? WHERE id = ?').run(hash, u.id); q('DELETE FROM sessions WHERE user = ?').run(u.id); log(me.name, 'own password changed'); });
    },
    /** A document passes to another author, for when someone leaves. */
    handOver(me, id, name) {
      if (me.role !== 'admin') throw new Refused(403, 'admin-only', 'Only an admin can do this.');
      const d = managed(me, id), u = person(name);
      if (!u?.active || u.role === 'reader') throw new Refused(404, 'no-person', 'Choose an author or admin whose account is on.');
      together(() => { q('UPDATE docs SET owner = ? WHERE id = ?').run(u.id, d.id); log(me.name, 'handed over', d.id, u.name); });
    },
    status: () => ({ documents: q('SELECT count(*) AS n FROM docs').get().n, accounts: q('SELECT count(*) AS n FROM users WHERE active = 1').get().n, lastBackup: Number(meta('backup')) || null, keysMade: Number(meta('keys-made')) || null }),

    /* ---- recovery: from the server's own command line only (rights.mjs), never over the network */
    snapshot(to) { q('VACUUM INTO ?').run(to); return current(); },
    backedUp() { setMeta('backup', now()); log('this computer', 'backup made'); },
    endSessions() { q('DELETE FROM sessions').run(); log('this computer', 'restored from a backup'); },
    /** Reads every document key once; how many there are. */
    checkKeys() { const all = q('SELECT id, key FROM docs').all(); for (const d of all) if (unseal(d.id, d.key).length !== 32) throw new Error('A document key is damaged.'); return all.length; },
    /** A new master key: every document key is written again under it. Documents and licences stay as they are. */
    newMasterKey() {
      let n = 0;
      together(() => {
        const old = current(), made = madeKeys(old.signing);
        prepareNext(dir, made);
        for (const d of q('SELECT id, key FROM docs').all()) { q('UPDATE docs SET key = ? WHERE id = ?').run(seal(d.id, unseal(d.id, d.key, old), made), d.id); n++; }
        setMeta('keys', made.id); setMeta('keys-made', now()); log('this computer', 'new master key', null, `${n} documents`);
      });
      current(); return n;
    },
    async resetPassword(name, password) {
      const u = person(name); if (!u) throw new Error(`There is no account named ${name}.`);
      const hash = await hashPassword(checkPassword(password));
      together(() => { q("UPDATE users SET hash = ?, active = 1, role = 'admin', sso = NULL WHERE id = ?").run(hash, u.id); q('DELETE FROM sessions WHERE user = ?').run(u.id); log('this computer', 'admin recovered', null, u.name); });
    },
    log(me, doc) {
      if (doc) { const d = managed(me, doc); return q('SELECT at, who, what, about FROM log WHERE doc = ? ORDER BY id DESC LIMIT 500').all(d.id); }
      if (me.role !== 'admin') throw new Refused(403, 'admin-only', 'Only an admin can do this.');
      return q('SELECT l.at, l.who, l.what, l.about, d.title FROM log l LEFT JOIN docs d ON d.id = l.doc ORDER BY l.id DESC LIMIT 500').all();
    },
  };
}
