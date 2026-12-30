/* Keeping the locked files here: off until an admin switches it on. Only files PDFBrick has locked are taken, each for its
   own document. (The form is checked, not the locked words: an author who builds a false file on purpose fools only themselves.)
   The keys are on this server too, though: whoever controls the computer could
   open what is kept here, and the pages say so.

   A file is given to whoever may open the document at that moment (core.decide), or to someone with a link its author made. A
   link gives the locked file alone; the key is still given only by the core, to someone who signed in.

   The files are in the folder `files` of the data folder, under names made here, and not in the backup of the database. Every
   name is written down in files_gone before its file is there, and crossed out in the same step that makes it count: what a
   power cut or a locked file leaves behind is known and cleared at the next start, and nothing else is ever deleted. */
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { createWriteStream, existsSync, mkdirSync, readdirSync, rmSync, statfsSync } from 'node:fs';
import { open, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { headIn } from '../../page/sealed.js';

const MB = 1024 * 1024, DAY = 86_400_000, AT_ONCE = 50;
const MOST_EACH = 2000, MOST_ALL = 10_000_000, MOST_LINKS = 50, MOST_DAYS = 366, MOST_TIMES = 1000;
/** Kept free on the disk whatever the limits say: a full disk would stop the database too. */
const SPARE = 500 * MB;
/** Around the locked part there is one small cover page. More than this is something else, perhaps readable. */
const OUTSIDE = 16 * 1024, LOOK = OUTSIDE + 8192;
const UPLOADS = 6, UPLOADS_OF_ONE = 2, SENDING = 24, SENDING_TO_ONE = 4, SENDING_BY_LINK = 16;

const tables = `
  CREATE TABLE IF NOT EXISTS files_kept (doc TEXT PRIMARY KEY REFERENCES docs(id), name TEXT NOT NULL UNIQUE, size INTEGER NOT NULL, at INTEGER NOT NULL, who TEXT NOT NULL, lost INTEGER NOT NULL DEFAULT 0);
  CREATE TABLE IF NOT EXISTS files_gone (name TEXT PRIMARY KEY);
  CREATE TABLE IF NOT EXISTS files_links (id TEXT PRIMARY KEY, hash TEXT NOT NULL UNIQUE, doc TEXT NOT NULL REFERENCES docs(id), who TEXT NOT NULL, created INTEGER NOT NULL, until INTEGER NOT NULL, times INTEGER, used INTEGER NOT NULL DEFAULT 0);
  CREATE INDEX IF NOT EXISTS files_links_doc ON files_links (doc, created);`;

const sha = s => createHash('sha256').update(s).digest('hex');
/** A name any computer can save, in every alphabet. */
export function safeName(title) {
  let n = [...String(title).normalize('NFC').toWellFormed().replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\ufffd]/gu, '').replace(/[\\/:*?"<>|]/g, ' ').replace(/\s+/g, ' ')].slice(0, 100).join('').replace(/\.pdf$/i, '').replace(/^[\s.]+|[\s.]+$/g, '');
  if (!n) n = 'Document'; if (/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(n)) n = `_${n}`;
  return `${n}.pdf`;
}
export const attachment = name => `attachment; filename="${name.replace(/[^\x20-\x7e]|["\\%]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`;

function make(core) {
  const { dir, shut, q, now, log, together, managed, decide, checkUntil, meta, setMeta, bad, Refused } = core, folder = join(dir, 'files'), at = name => join(folder, name);
  const settings = () => ({ on: false, each: 100, all: 5120, ...JSON.parse(meta('files') ?? '{}') });
  const off = () => new Refused(409, 'files-off', 'This server does not keep files.'), needOn = () => { const s = settings(); if (!s.on) throw off(); return s; };
  const kept = doc => q('SELECT * FROM files_kept WHERE doc = ?').get(doc), here = f => !!f && existsSync(at(f.name));
  const total = () => q('SELECT count(*) AS files, coalesce(sum(size), 0) AS used FROM files_kept WHERE lost = 0').get();
  const said = n => (n >= 1024 * MB ? `${Math.round(n / MB / 102.4) / 10} GB` : `${Math.max(1, Math.round(n / MB))} MB`);
  const busy = () => new Refused(503, 'busy', 'Many files are on their way right now. Try again in a moment.');

  /* the files arriving now, with whose they are and how much room is held for them; and how many are being sent, to whom */
  const arriving = new Map(), sending = new Map(); let out = 0, outByLink = 0;
  /** Deletes what is written down as gone. One that is held open by another program stays written down for the next time. */
  const tidy = () => { for (const { name } of q('SELECT name FROM files_gone').all()) if (!arriving.has(name)) try { rmSync(at(name), { force: true }); rmSync(at(`${name}.part`), { force: true }); q('DELETE FROM files_gone WHERE name = ?').run(name); } catch { /* (next time) */ } };
  const drop = f => { q('DELETE FROM files_kept WHERE doc = ?').run(f.doc); q('INSERT OR IGNORE INTO files_gone (name) VALUES (?)').run(f.name); };
  /** Room for a file of this size, with what is still arriving counted as if it were here. */
  const room = (s, size, was) => {
    if (size > s.each * MB) throw new Refused(413, 'too-big', `This file is too big. This server takes files up to ${said(s.each * MB)}.`);
    const coming = [...arriving.values()].reduce((n, a) => n + a.size, 0);
    if (total().used - (was && !was.lost ? was.size : 0) + coming + size > s.all * MB) throw new Refused(507, 'full', 'The room for files is used up. Remove one you no longer need, or ask who runs the server.');
    if (can.free() - coming - size < SPARE) throw new Refused(507, 'full', 'The disk of the server is almost full. Tell the person who runs it.');
  };
  /** The first bytes: is it locked by PDFBrick, and for this very document? */
  const checked = (d, head) => {
    const h = headIn(head);
    if (!h) throw new Refused(415, 'not-locked', head.subarray(0, 1024).includes('%PDF-') ? 'This PDF is not locked, or another program saved it again. Protect it in PDFBrick, for people, and use the file you get.' : 'This is not a file locked with PDFBrick.');
    if (h.header.doc !== d.id) throw new Refused(409, 'other-document', `This file belongs to another document. Choose the one you got for ${d.title}.`);
    if (head.subarray(h.body, h.body + 5).toString('latin1') === '%PDF-') throw new Refused(415, 'not-locked', 'This PDF is not locked.');
    return h;
  };

  /** Sends a file, within the number that may be on their way at once. True when all of it was sent. */
  const send = async (f, name, who, own) => {
    if (out >= SENDING || (who ? (sending.get(who) ?? 0) >= SENDING_TO_ONE : outByLink >= SENDING_BY_LINK)) throw busy();
    out++; if (who) sending.set(who, (sending.get(who) ?? 0) + 1); else outByLink++;
    let h = null;
    try {
      try { h = await open(at(f.name)); if ((await h.stat()).size !== f.size) throw new Error('its size changed'); } catch (e) { if (e.code !== 'ENOENT') console.error('[rights] a kept file cannot be read:', e.message); throw new Refused(404, 'file-gone', 'The file is not here any more. Ask the person who shared it to send it to you.'); }
      own.patient(); const res = own.begin('application/pdf', f.size, { 'Content-Disposition': attachment(name) });
      /* (gone away in the middle: nothing went wrong here. Hung up once the last byte was on its way: it has the file, so it counts) */
      const from = h.createReadStream({ autoClose: false });
      try { await pipeline(from, res); return true; } catch (e) { if (!/^(ERR_STREAM|ECONN|EPIPE|ABORT)/.test(e.code ?? '')) throw e; return from.bytesRead >= f.size; }
    } finally { await h?.close().catch(() => {}); out--; if (!who) outByLink--; else if (sending.get(who) > 1) sending.set(who, sending.get(who) - 1); else sending.delete(who); }
  };

  /* uses of a link that are on their way now: they count as used until it is known */
  const going = new Map();
  const over = () => new Refused(404, 'link-over', 'This link does not work any more.');
  const live = l => l.until > now() && (l.times === null || l.used < l.times);
  /** The link and its file, or one and the same answer for everything that is wrong with it. Only a secret nobody made counts as a wrong try. */
  const byLink = (secret, tries) => {
    tries.check();
    const l = typeof secret === 'string' && /^[\w-]{43}$/.test(secret) ? q('SELECT * FROM files_links WHERE hash = ?').get(sha(secret)) : null;
    if (!l) { tries.miss(); throw over(); }
    const d = q('SELECT * FROM docs WHERE id = ?').get(l.doc), f = kept(l.doc);
    /* (one that opens only from a later day may be fetched before it: it stays locked until then) */
    if (!settings().on || !live(l) || !here(f) || shut(d, now()).some(no => no[2] !== 'not-yet')) throw over();
    return { l, d, f };
  };

  const can = {
    /** Free room on the disk. */
    free() { try { const s = statfsSync(existsSync(folder) ? folder : dir); return s.bavail * s.bsize; } catch { return Infinity; } },
    settings: () => { const s = settings(); return { ...s, ...total(), free: Math.max(0, can.free() - SPARE), lost: q('SELECT count(*) AS n FROM files_kept WHERE lost = 1').get().n }; },
    /** `each` and `all` in MB. */
    setUp(me, p) {
      const was = settings(), s = { on: p.on ?? was.on, each: p.each ?? was.each, all: p.all ?? was.all };
      if (typeof s.on !== 'boolean') throw bad('On or off is needed.');
      if (!Number.isInteger(s.each) || s.each < 1 || s.each > MOST_EACH) throw bad(`One file can have 1 to ${MOST_EACH} MB.`);
      if (!Number.isInteger(s.all) || s.all < s.each || s.all > MOST_ALL) throw bad('All files together need at least the room of one.');
      together(() => {
        setMeta('files', JSON.stringify(s));
        if (s.on !== was.on) log(me.name, s.on ? 'files kept here' : 'files not kept here');
        if (s.each !== was.each || s.all !== was.all) log(me.name, 'room for files changed', null, `${said(s.each * MB)} each, ${said(s.all * MB)} in all`);
      });
    },
    /** Every file and every link: for an admin who no longer wants them here. */
    clear(me) {
      const n = together(() => { const all = q('SELECT * FROM files_kept').all(); for (const f of all) drop(f); q('DELETE FROM files_links').run(); log(me.name, 'all files removed', null, `${all.length} files`); return all.length; });
      tidy(); return { files: n };
    },

    /** The file of a document and its links, for who manages it. */
    about(me, id) {
      const d = managed(me, id), s = settings(), f = kept(d.id);
      return { on: s.on, each: s.each * MB, file: f ? { size: f.size, at: f.at, by: f.who, here: here(f) } : null,
        links: q('SELECT id, who, created, until, times, used FROM files_links WHERE doc = ? ORDER BY created DESC, id').all(d.id).map(l => ({ ...l, live: live(l) })) };
    },
    async put(me, id, { req, still, patient }) {
      const d = managed(me, id), s = needOn(), told = req.headers['content-length'], size = told === undefined ? s.each * MB : Number(told), was = kept(d.id);
      if ([...arriving.values()].filter(a => a.who === me.id).length >= UPLOADS_OF_ONE || arriving.size >= UPLOADS) throw busy();
      room(s, size, was);
      const name = `${randomUUID()}.pdf`, part = at(`${name}.part`); let n = 0, h = null, to = null;
      arriving.set(name, { who: me.id, size });
      try {
        mkdirSync(folder, { recursive: true, mode: 0o700 }); q('INSERT INTO files_gone (name) VALUES (?)').run(name); patient();
        const cutOff = () => new Refused(400, 'cut-off', 'The file did not arrive whole. Try again.');
        /* (nothing is written before the first bytes were looked at, so a PDF that is not locked never touches the disk) */
        await pipeline(async function* () {
          const first = []; let held = 0, looked = false;
          const look = () => { looked = true; const b = Buffer.concat(first); h = checked(d, b); return b; };
          try {
            for await (const c of req.iterator({ destroyOnReturn: false })) {
              n += c.length; if (n > size) throw new Refused(413, 'too-big', `This file is too big. This server takes files up to ${said(s.each * MB)}.`);
              if (looked) { yield c; continue; } first.push(c); held += c.length; if (held >= LOOK) yield look();
            }
          } catch (e) { throw e instanceof Refused ? e : cutOff(); }
          if (told !== undefined && n !== size) throw cutOff();
          if (!looked) yield look();
          if (h.end > n) throw new Refused(415, 'damaged', 'This file is not whole. Get it again and try once more.');
          if (n - (h.end - h.body) > OUTSIDE) throw new Refused(415, 'not-locked', 'There is more in this file than what PDFBrick locked. Protect it in PDFBrick again.');
        }, to = createWriteStream(part, { flags: 'wx', mode: 0o600, flush: true }));
        /* (a program that looks through new files may hold it for a moment) */
        for (let i = 0; ; i++) try { await rename(part, at(name)); break; } catch (e) { if (i >= 5 || !['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) throw e; await new Promise(r => setTimeout(r, 100 * (i + 1))); }
        /* (it took a while: whoever sent it may have lost the document, or an admin switched this off) */
        still();
        together(() => {
          managed(me, id); needOn(); const old = kept(d.id); if (old) drop(old);
          q('INSERT INTO files_kept (doc, name, size, at, who) VALUES (?, ?, ?, ?, ?)').run(d.id, name, n, now(), me.name); q('DELETE FROM files_gone WHERE name = ?').run(name);
          log(me.name, old ? 'file replaced' : 'file put here', d.id, said(n));
        });
      } catch (e) { throw e.code === 'ENOSPC' ? new Refused(507, 'full', 'The disk of the server is full. Tell the person who runs it.') : e; }
      /* (deleted only once it is closed: one still being opened would come into being after it was deleted) */
      finally { if (to && !to.closed) await new Promise(done => { to.once('close', done); to.destroy(); }); arriving.delete(name); tidy(); }
      return { size: n };
    },
    /** Its links end with it. */
    remove(me, id) {
      together(() => { const d = managed(me, id), f = kept(d.id); if (!f) throw new Refused(404, 'no-file', 'There is no file of this document here.'); drop(f); q('DELETE FROM files_links WHERE doc = ?').run(d.id); log(me.name, 'file removed', d.id); });
      tidy();
    },

    /** What a person may open now and has a file here, the newest first. A long list is gone through in small bites, so nobody else waits. */
    async mine(me, after) {
      if (!settings().on) return { on: false, docs: [], more: false };
      let last = after ? q('SELECT created, id FROM docs WHERE id = ?').get(String(after)) : { created: Number.MAX_SAFE_INTEGER, id: '' }; if (!last) throw bad('There is no such document to go on from.');
      const docs = [];
      for (;;) {
        const some = q('SELECT d.*, f.name AS file, f.size FROM files_kept f JOIN docs d ON d.id = f.doc WHERE (d.created, d.id) < (?, ?) ORDER BY d.created DESC, d.id DESC LIMIT 200').all(last.created, last.id);
        for (const d of some) if (!decide(d, me.id, now()).no && existsSync(at(d.file))) { if (docs.length === AT_ONCE) return { on: true, docs, more: true }; docs.push({ id: d.id, title: d.title, size: d.size }); }
        if (some.length < 200) return { on: true, docs, more: false };
        last = some.at(-1); await new Promise(r => setImmediate(r));
      }
    },
    /** The file for someone who may open the document at this moment. */
    async get(me, id, own) {
      const d = q('SELECT * FROM docs WHERE id = ?').get(String(id)), { no } = decide(d, me.id, now()); if (no) throw new Refused(403, no[0], no[1], undefined, no[2]);
      needOn(); const f = kept(d.id); if (!f) throw new Refused(404, 'no-file', 'There is no file of this document here. Ask the person who shared it.');
      if (await send(f, safeName(d.title), me.id, own)) log(me.name, 'file given', d.id);
    },

    /** The secret is in this one answer and nowhere else. */
    addLink(me, id, { until, times = null }) {
      const end = checkUntil(until); if (end === null || end <= now() || end > now() + MOST_DAYS * DAY) throw bad('A link ends within a year. Choose a day.');
      if (times !== null && (!Number.isInteger(times) || times < 1 || times > MOST_TIMES)) throw bad(`Give 1 to ${MOST_TIMES} times.`);
      const secret = randomBytes(32).toString('base64url'), link = randomUUID();
      together(() => {
        const d = managed(me, id); needOn(); if (!here(kept(d.id))) throw new Refused(409, 'no-file', 'Put the file here first.');
        const n = () => q('SELECT count(*) AS n FROM files_links WHERE doc = ?').get(d.id).n;
        /* (what no longer works makes room) */
        if (n() >= MOST_LINKS) q('DELETE FROM files_links WHERE doc = ? AND (until <= ? OR used >= times)').run(d.id, now());
        if (n() >= MOST_LINKS) throw new Refused(409, 'many-links', 'This document has too many links. End one first.');
        q('INSERT INTO files_links (id, hash, doc, who, created, until, times) VALUES (?, ?, ?, ?, ?, ?, ?)').run(link, sha(secret), d.id, me.name, now(), end, times);
        log(me.name, 'link made', d.id, `until ${new Date(end).toISOString()}${times ? `, ${times === 1 ? 'once' : `${times} times`}` : ''}`);
      });
      return { id: link, secret, until: end, times };
    },
    endLink(me, id, link) { together(() => { const d = managed(me, id); if (!q('DELETE FROM files_links WHERE doc = ? AND id = ?').run(d.id, String(link)).changes) throw new Refused(404, 'not-found', 'There is no such link.'); log(me.name, 'link ended', d.id); }); },
    look: ({ secret }, tries) => ({ size: byLink(secret, tries).f.size }),
    /** Counted once it was sent whole. Its name says nothing about the document: whoever has the link may not be the one it was for. */
    async getByLink({ secret }, tries, own) {
      const { l, d, f } = byLink(secret, tries), n = going.get(l.id) ?? 0; if (l.times !== null && l.used + n >= l.times) throw busy();
      going.set(l.id, n + 1);
      try { if (await send(f, 'Locked document.pdf', null, own)) together(() => { q('UPDATE files_links SET used = used + 1 WHERE id = ?').run(l.id); log(null, 'file given by a link', d.id); }); }
      catch (e) { throw e.code === 'file-gone' ? over() : e; }
      finally { const left = going.get(l.id) - 1; if (left) going.set(l.id, left); else going.delete(l.id); }
    },
  };

  return {
    can,
    /* (only when the server starts: a backup runs beside it, and must not take away a file that is arriving) */
    started() {
      if (!existsSync(folder) && !q('SELECT 1 FROM files_kept LIMIT 1').get()) return;
      tidy(); const there = new Set(existsSync(folder) ? readdirSync(folder) : []);
      for (const f of there) if (f.endsWith('.part')) try { rmSync(at(f), { force: true }); } catch { /* (next time) */ }
      /* (after a restore without them: they take no room, and count again when the folder is back) */
      for (const f of q('SELECT doc, name, lost FROM files_kept').all()) if (!!f.lost === there.has(f.name)) q('UPDATE files_kept SET lost = ? WHERE doc = ?').run(there.has(f.name) ? 0 : 1, f.doc);
    },
  };
}

const routes = [
  ['GET', /^\/api\/files$/, 'admin', ({ part }) => part.settings()],
  ['POST', /^\/api\/files$/, 'admin', async ({ part, me, body }) => part.setUp(me, await body())],
  ['DELETE', /^\/api\/files$/, 'admin', ({ part, me }) => part.clear(me)],
  ['GET', /^\/api\/files\/mine$/, 'any', ({ part, me, query }) => part.mine(me, query.get('after'))],
  ['POST', /^\/api\/files\/link\/look$/, 'link', async ({ part, body, tries }) => part.look(await body(), tries)],
  ['POST', /^\/api\/files\/link\/get$/, 'link', async ({ part, body, tries, patient, begin }) => part.getByLink(await body(), tries, { patient, begin })],
  ['GET', /^\/api\/docs\/([\w-]{36})\/file$/, 'any', ({ part, me, m, patient, begin }) => part.get(me, m[1], { patient, begin }), { raw: true }],
  ['PUT', /^\/api\/docs\/([\w-]{36})\/file$/, 'author', ({ part, me, m, req, still, patient }) => part.put(me, m[1], { req, still, patient }), { raw: true }],
  ['DELETE', /^\/api\/docs\/([\w-]{36})\/file$/, 'author', ({ part, me, m }) => part.remove(me, m[1])],
  ['GET', /^\/api\/docs\/([\w-]{36})\/file\/about$/, 'author', ({ part, me, m }) => part.about(me, m[1])],
  ['POST', /^\/api\/docs\/([\w-]{36})\/file\/links$/, 'author', async ({ part, me, m, body }) => part.addLink(me, m[1], await body())],
  ['DELETE', /^\/api\/docs\/([\w-]{36})\/file\/links\/([\w-]{36})$/, 'author', ({ part, me, m }) => part.endLink(me, m[1], m[2])],
];
export default { tables, make, routes };
