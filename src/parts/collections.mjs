/* Collections: a named set of documents that people and groups get access to together, for the documents in it now and later;
   and newer versions, where one document takes the place of another.

   A document counts in a collection only while the collection's owner still manages it: is its owner, or an admin whose account
   is on. That is asked at every decision (COUNTS), never when it is put in, so a document that is handed over, or an admin who
   leaves, ends it at once and nobody widens access to a document that is not theirs. */
import { randomUUID } from 'node:crypto';

const AT_ONCE = 50, MOST_CHOSEN = 500, MOST_VERSIONS = 100;
const tables = `
  CREATE TABLE IF NOT EXISTS collections_sets (id TEXT PRIMARY KEY, name TEXT NOT NULL, fold TEXT NOT NULL, owner TEXT NOT NULL REFERENCES users(id), created INTEGER NOT NULL, UNIQUE (owner, fold));
  CREATE TABLE IF NOT EXISTS collections_docs (col TEXT NOT NULL REFERENCES collections_sets(id) ON DELETE CASCADE, doc TEXT NOT NULL REFERENCES docs(id), PRIMARY KEY (col, doc));
  CREATE INDEX IF NOT EXISTS collections_docs_doc ON collections_docs (doc);
  CREATE TABLE IF NOT EXISTS collections_grants (col TEXT NOT NULL REFERENCES collections_sets(id) ON DELETE CASCADE, kind TEXT NOT NULL, who TEXT NOT NULL, rights TEXT NOT NULL, until INTEGER, offline INTEGER NOT NULL DEFAULT 0, revoked INTEGER, PRIMARY KEY (col, kind, who));
  CREATE TABLE IF NOT EXISTS collections_versions (old TEXT PRIMARY KEY REFERENCES docs(id), new TEXT NOT NULL UNIQUE REFERENCES docs(id), at INTEGER NOT NULL);`;

/* (c: the collection, d: the document, o: the collection's owner) */
const COUNTS = "(d.owner = c.owner OR (o.role = 'admin' AND o.active = 1))";
const LAID = `collections_docs x JOIN collections_sets c ON c.id = x.col JOIN users o ON o.id = c.owner JOIN docs d ON d.id = x.doc`;

/* (what gives a person something on a document, on: the document, then the person three times) */
const GIVES = ` FROM ${LAID} JOIN collections_grants g ON g.col = c.id WHERE x.doc = ? AND ${COUNTS} AND ((g.kind = 'person' AND g.who = ?)
      OR (g.kind = 'group' AND g.who IN (SELECT grp FROM members WHERE user = ?) AND NOT EXISTS (SELECT 1 FROM collections_grants y WHERE y.col = c.id AND y.kind = 'person' AND y.who = ?)))`;

function make(core) {
  const { q, now, log, together, person, groupOf, managed, cleanName, folded, checkRights, checkUntil, checkOffline, decide, carry, bad, Refused } = core;
  /** The collection, for its owner or an admin. To anyone else it does not exist. */
  const mine = (me, id) => {
    const c = q('SELECT c.*, u.name AS by FROM collections_sets c JOIN users u ON u.id = c.owner WHERE c.id = ?').get(String(id));
    if (!c || (me.role !== 'admin' && c.owner !== me.id)) throw new Refused(404, 'not-found', 'There is no such collection.');
    return c;
  };
  const free = (owner, name) => { if (q('SELECT 1 FROM collections_sets WHERE owner = ? AND fold = ?').get(owner, folded(name))) throw new Refused(409, 'name-taken', 'There is already a collection with this name.'); };
  const counts = (col, doc) => !!q(`SELECT 1 FROM collections_sets c JOIN users o ON o.id = c.owner JOIN docs d ON d.id = ? WHERE c.id = ? AND ${COUNTS}`).get(doc, col);
  const list = ids => { if (ids === undefined) return []; if (!Array.isArray(ids) || ids.length > MOST_CHOSEN) throw bad(`Choose at most ${MOST_CHOSEN} documents at once.`); return [...new Set(ids.map(String))]; };
  const some = rows => ({ docs: rows.slice(0, AT_ONCE), more: rows.length > AT_ONCE });
  const putIn = (me, c, id) => {
    const d = managed(me, id);
    if (!counts(c.id, d.id)) throw new Refused(409, 'other-owner', `${c.by} is not in charge of ${d.title}, so it cannot go in this collection.`);
    if (q('INSERT OR IGNORE INTO collections_docs (col, doc) VALUES (?, ?)').run(c.id, d.id).changes) log(me.name, 'put in a collection', d.id, c.name);
  };
  const who = p => {
    if (p?.group !== undefined) { const g = groupOf(p.group); return { kind: 'group', id: g.id, said: `group ${g.name}` }; }
    const u = person(p?.name); if (!u) throw new Refused(404, 'no-person', `There is no account named ${cleanName(p?.name)}.`, cleanName(p?.name));
    return { kind: 'person', id: u.id, said: u.name, active: u.active };
  };

  const next = doc => q('SELECT d.* FROM collections_versions v JOIN docs d ON d.id = v.new WHERE v.old = ?').get(doc), before = doc => q('SELECT d.* FROM collections_versions v JOIN docs d ON d.id = v.old WHERE v.new = ?').get(doc);
  /* (a circle cannot be made: only a document that was not replaced itself may take the place of another) */
  const newest = doc => { let d = next(doc), n; while (d && (n = next(d.id))) d = n; return d; };

  const can = {
    /** The names of the collections that give this person something on this document. */
    through: (doc, user) => q(`SELECT DISTINCT c.name${GIVES} AND g.revoked IS NULL ORDER BY c.fold`).all(doc, user, user, user).map(c => c.name),
    collections(me, { after, find } = {}) {
      const last = after ? q('SELECT fold, id FROM collections_sets WHERE id = ?').get(String(after)) : null, words = folded(String(find ?? '').slice(0, 80));
      if (after && !last) throw bad('There is no such collection to go on from.');
      const where = [me.role !== 'admin' && ['c.owner = ?', me.id], last && ['(c.fold, c.id) > (?, ?)', last.fold, last.id], words && ['instr(c.fold, ?) > 0', words]].filter(Boolean);
      const all = q(`SELECT c.id, c.name, u.name AS owner, (SELECT count(*) FROM collections_docs x JOIN docs d ON d.id = x.doc WHERE x.col = c.id AND ${COUNTS}) AS documents, (SELECT count(*) FROM collections_grants g WHERE g.col = c.id AND g.revoked IS NULL AND (g.kind = 'person' OR g.who IN (SELECT id FROM groups))) AS people
        FROM collections_sets c JOIN users u ON u.id = c.owner JOIN users o ON o.id = c.owner ${where.length ? `WHERE ${where.map(w => w[0]).join(' AND ')}` : ''} ORDER BY c.fold, c.id LIMIT ${AT_ONCE + 1}`).all(...where.flatMap(w => w.slice(1)));
      return { collections: all.slice(0, AT_ONCE), more: all.length > AT_ONCE };
    },
    /** `asleep`: documents that lie in it but do not count, because its owner is no longer in charge of them. */
    collection(me, id) {
      const c = mine(me, id), n = q(`SELECT count(*) AS laid, coalesce(sum(${COUNTS}), 0) AS on_ FROM ${LAID} WHERE x.col = ?`).get(c.id);
      return { id: c.id, name: c.name, owner: c.by, created: c.created, documents: n.on_, asleep: n.laid - n.on_ };
    },
    add(me, { name }) {
      const n = cleanName(name), id = randomUUID();
      return together(() => { free(me.id, n); q('INSERT INTO collections_sets (id, name, fold, owner, created) VALUES (?, ?, ?, ?, ?)').run(id, n, folded(n), me.id, now()); log(me.name, 'collection made', id, n); return { id, name: n }; });
    },
    rename(me, id, { name }) {
      const n = cleanName(name);
      together(() => { const c = mine(me, id); if (n === c.name) return; if (folded(n) !== c.fold) free(c.owner, n); q('UPDATE collections_sets SET name = ?, fold = ? WHERE id = ?').run(n, folded(n), c.id); log(me.name, 'collection renamed', c.id, `${c.name}, now ${n}`); });
    },
    /** Its documents stay; who could open them only through it no longer can. */
    remove(me, id) { together(() => { const c = mine(me, id); q('DELETE FROM collections_sets WHERE id = ?').run(c.id); log(me.name, 'collection removed', c.id, c.name); }); },
    /** To another author, for when someone leaves. Only what the new owner is in charge of counts from then on. */
    handOver(me, id, { name }) {
      together(() => {
        const c = mine(me, id), u = person(name); if (!u?.active || u.role === 'reader') throw new Refused(404, 'no-person', 'Choose an author or admin whose account is on.');
        if (u.id === c.owner) return; free(u.id, c.name); q('UPDATE collections_sets SET owner = ? WHERE id = ?').run(u.id, c.id); log(me.name, 'collection handed over', c.id, `${c.name}: ${u.name}`);
      });
    },

    docs(me, id, after) {
      const c = mine(me, id), last = after ? q('SELECT created, id FROM docs WHERE id = ?').get(String(after)) : null;
      return some(q(`SELECT d.id, d.title, d.created, d.revoked, u.name AS owner FROM ${LAID} JOIN users u ON u.id = d.owner WHERE x.col = ? AND ${COUNTS} ${last ? 'AND (d.created, d.id) < (?, ?)' : ''} ORDER BY d.created DESC, d.id DESC LIMIT ${AT_ONCE + 1}`).all(c.id, ...(last ? [last.created, last.id] : [])));
    },
    /** What can go in it, with what is in already: only what its owner is in charge of. */
    choose(me, id, { after, find } = {}) {
      const c = mine(me, id), last = after ? q('SELECT created, id FROM docs WHERE id = ?').get(String(after)) : null, words = folded(String(find ?? '').slice(0, 200));
      const r = some(q(`SELECT d.id, d.title, d.created, u.name AS owner, EXISTS (SELECT 1 FROM collections_docs x WHERE x.col = c.id AND x.doc = d.id) AS inside FROM docs d JOIN users u ON u.id = d.owner JOIN collections_sets c ON c.id = ? JOIN users o ON o.id = c.owner
        WHERE ${COUNTS} ${words ? 'AND instr(folded(d.title), ?) > 0' : ''} ${last ? 'AND (d.created, d.id) < (?, ?)' : ''} ORDER BY d.created DESC, d.id DESC LIMIT ${AT_ONCE + 1}`).all(c.id, ...(words ? [words] : []), ...(last ? [last.created, last.id] : [])));
      return { ...r, docs: r.docs.map(d => ({ ...d, inside: !!d.inside })) };
    },
    /** Many at once: all of it, or nothing when one of them is not right. */
    change(me, id, { add, remove }) {
      const more = list(add), less = list(remove);
      together(() => {
        const c = mine(me, id); for (const d of more) putIn(me, c, d);
        for (const x of less) { const d = managed(me, x); if (q('DELETE FROM collections_docs WHERE col = ? AND doc = ?').run(c.id, d.id).changes) log(me.name, 'taken out of a collection', d.id, c.name); }
      });
    },

    people(me, id, after) {
      const c = mine(me, id), last = after ? q("SELECT 'group' AS kind, fold, id FROM groups WHERE id = ? UNION ALL SELECT 'person', fold, id FROM users WHERE id = ?").get(String(after), String(after)) : { kind: '', fold: '', id: '' };
      if (!last) throw bad('There is nobody to go on from.');
      const all = q(`WITH n AS (SELECT g.*, s.id, s.name, s.fold, 1 AS active, (SELECT count(*) FROM members m WHERE m.grp = s.id) AS members FROM collections_grants g JOIN groups s ON g.kind = 'group' AND s.id = g.who WHERE g.col = ?
          UNION ALL SELECT g.*, u.id, u.name, u.fold, u.active, NULL FROM collections_grants g JOIN users u ON g.kind = 'person' AND u.id = g.who WHERE g.col = ?)
        SELECT * FROM n WHERE (kind, fold, id) > (?, ?, ?) ORDER BY kind, fold, id LIMIT ${AT_ONCE + 1}`).all(c.id, c.id, last.kind, last.fold, last.id);
      return { people: all.slice(0, AT_ONCE).map(g => ({ id: g.id, name: g.name, group: g.kind === 'group', members: g.members, active: !!g.active, rights: g.rights ? g.rights.split(' ') : [], until: g.until, offline: g.offline, revoked: g.revoked })), more: all.length > AT_ONCE };
    },
    /** What one person or group has here, for changing it. */
    has(me, id, p) {
      const c = mine(me, id), w = who(p), g = q('SELECT * FROM collections_grants WHERE col = ? AND kind = ? AND who = ? AND revoked IS NULL').get(c.id, w.kind, w.id);
      return { has: g ? { rights: g.rights ? g.rights.split(' ') : [], until: g.until, offline: g.offline } : null };
    },
    give(me, id, p) {
      const rights = checkRights(p.rights ?? []), until = checkUntil(p.until), offline = checkOffline(p.offline);
      together(() => {
        const c = mine(me, id), w = who(p); if (w.active === 0) throw new Refused(404, 'no-person', `There is no account named ${w.said}.`, w.said);
        q('INSERT INTO collections_grants (col, kind, who, rights, until, offline, revoked) VALUES (?, ?, ?, ?, ?, ?, NULL) ON CONFLICT (col, kind, who) DO UPDATE SET rights = excluded.rights, until = excluded.until, offline = excluded.offline, revoked = NULL').run(c.id, w.kind, w.id, rights, until, offline);
        log(me.name, 'collection shared', c.id, `${c.name}, ${w.said}: ${['read', ...(rights ? rights.split(' ') : [])].join(', ')}${until ? `, until ${new Date(until).toISOString()}` : ''}`);
      });
    },
    take(me, id, p) {
      together(() => {
        const c = mine(me, id), w = who(p);
        if (!q('UPDATE collections_grants SET revoked = ? WHERE col = ? AND kind = ? AND who = ? AND revoked IS NULL').run(now(), c.id, w.kind, w.id).changes) throw new Refused(404, w.kind === 'group' ? 'no-group' : 'no-person', 'There is no access to take away.');
        log(me.name, 'collection taken away', c.id, `${c.name}, ${w.said}`);
      });
    },
    /** Its history: the log keeps a collection's changes under its own number, so its owner can read them too. */
    log(me, id, from) {
      const c = mine(me, id), n = Number(from);
      return { log: q(`SELECT id, at, who, what, about FROM log WHERE doc = ? AND id < ? ORDER BY id DESC LIMIT 500`).all(c.id, Number.isSafeInteger(n) && n > 0 ? n : Number.MAX_SAFE_INTEGER) };
    },

    /** Where a document lies and counts. Its own people see every collection that opens it to others, also one of an admin. */
    of(me, id) {
      const d = managed(me, id), all = q(`SELECT c.id, c.name, o.name AS owner, c.owner = ? AS own FROM ${LAID} WHERE x.doc = ? AND ${COUNTS} ORDER BY c.fold, c.id LIMIT ${AT_ONCE + 1}`).all(me.id, d.id);
      return { collections: all.slice(0, AT_ONCE).map(c => ({ ...c, own: !!c.own || me.role === 'admin' })), more: all.length > AT_ONCE };
    },
    /** Out of one collection, for whoever is in charge of the document, whosever the collection is. */
    takeOut(me, id, col) {
      together(() => {
        const d = managed(me, id), c = q('SELECT c.id, c.name FROM collections_docs x JOIN collections_sets c ON c.id = x.col WHERE x.doc = ? AND c.id = ?').get(d.id, String(col)); if (!c) throw new Refused(404, 'not-found', 'It is not in this collection.');
        q('DELETE FROM collections_docs WHERE col = ? AND doc = ?').run(c.id, d.id); log(me.name, 'taken out of a collection', d.id, c.name);
      });
    },

    /** The versions of a document, oldest first. One that is not in this person's charge has no title here. */
    versions(me, id) {
      const d = managed(me, id), l = [d], as = x => me.role === 'admin' || x.owner === me.id ? { id: x.id, title: x.title, created: x.created, here: x.id === d.id } : { created: x.created, here: false };
      for (let x = before(d.id); x && l.length < MOST_VERSIONS; x = before(x.id)) l.unshift(x);
      for (let x = next(d.id); x && l.length < MOST_VERSIONS; x = next(x.id)) l.push(x);
      return { versions: l.map(as), replaced: !!next(d.id), replaces: !!before(d.id) };
    },
    /** `id` takes the place of `old`: whoever may open the old one gets the same on the new one, and the old one is shut (the
     *  gate below). What the new one has by name already stays; what was taken away on the old one is taken away here too. */
    replace(me, id, { old }) {
      return together(() => {
        const d = managed(me, id), o = managed(me, old);
        if (d.id === o.id) throw bad('A document cannot replace itself.');
        if (next(o.id)) throw new Refused(409, 'replaced', 'That document has a newer version already.');
        if (next(d.id)) throw new Refused(409, 'replaced', 'This document has a newer version itself. Use that one.');
        if (before(d.id)) throw new Refused(409, 'replaces', 'This document is the newer version of another one already.');
        if (o.revoked) throw new Refused(409, 'closed', 'That document is closed to everyone. Open it first, then replace it.');
        q('INSERT INTO collections_versions (old, new, at) VALUES (?, ?, ?)').run(o.id, d.id, now());
        q('INSERT OR IGNORE INTO grants (doc, user, rights, until, offline, revoked) SELECT ?, user, rights, until, offline, revoked FROM grants WHERE doc = ?').run(d.id, o.id);
        q('INSERT OR IGNORE INTO group_grants (doc, grp, rights, until, offline, revoked) SELECT ?, grp, rights, until, offline, revoked FROM group_grants WHERE doc = ?').run(d.id, o.id);
        /* (a collection whose owner is not in charge of the new one cannot take it: `left` says how many) */
        let left = 0; for (const c of q(`SELECT c.id, c.name, o.name AS by FROM ${LAID} WHERE x.doc = ? AND ${COUNTS}`).all(o.id)) if (counts(c.id, d.id)) putIn(me, c, d.id); else left++;
        carry(o.id, d.id);
        log(me.name, 'newer version made', o.id, `${o.title}, now ${d.title}`); log(me.name, 'replaces an older version', d.id, o.title);
        return { left };
      });
    },
    /** The old one opens again for whoever could open it. What was given on the new one stays. */
    undo(me, id) {
      together(() => { const o = managed(me, id); if (!q('DELETE FROM collections_versions WHERE old = ?').run(o.id).changes) throw new Refused(409, 'not-replaced', 'This document has no newer version.'); log(me.name, 'old version opened again', o.id, o.title); });
    },
  };

  return {
    can,
    /* (inside one collection, too, what a person has by name comes before their groups) */
    /* (every document of a collection shared with them or a group of theirs, also a closed one: `decide` judges) */
    reach: ({ user }) => q("SELECT DISTINCT x.doc FROM collections_docs x JOIN collections_grants g ON g.col = x.col WHERE g.revoked IS NULL AND ((g.kind = 'person' AND g.who = ?) OR (g.kind = 'group' AND g.who IN (SELECT grp FROM members WHERE user = ?)))").all(user, user).map(r => r.doc),
    forget: ({ user, at }) => { q("UPDATE collections_grants SET revoked = ? WHERE kind = 'person' AND who = ? AND revoked IS NULL").run(at, user); },
    grants: ({ doc, user }) => q(`SELECT g.rights, g.until, g.offline, g.revoked${GIVES}`).all(doc, user, user, user),
    gate({ d, user, at }) {
      const n = newest(d.id); if (!n) return;
      const { no } = decide(n, user, at);
      if (no?.[2] === 'lockdown') return { no };
      return { no: no ? ['revoked', 'Access to this document was taken away.'] : ['revoked', `There is a newer version of this document. Open this one: ${n.title}`, 'replaced'] };
    },
  };
}

const whom = query => ({ name: query.get('name') ?? undefined, group: query.get('group') ?? undefined }), ID = '([\\w-]{36})', at = path => new RegExp(`^/api/${path.replaceAll('ID', ID)}$`);
const routes = [
  ['GET', at('collections'), 'author', ({ part, me, query }) => part.collections(me, { after: query.get('after'), find: query.get('find') })],
  ['POST', at('collections'), 'author', async ({ part, me, body }) => part.add(me, await body())],
  ['GET', at('collections/ID'), 'author', ({ part, me, m }) => part.collection(me, m[1])],
  ['PATCH', at('collections/ID'), 'author', async ({ part, me, m, body }) => part.rename(me, m[1], await body())],
  ['DELETE', at('collections/ID'), 'author', ({ part, me, m }) => part.remove(me, m[1])],
  ['POST', at('collections/ID/owner'), 'admin', async ({ part, me, m, body }) => part.handOver(me, m[1], await body())],
  ['GET', at('collections/ID/docs'), 'author', ({ part, me, m, query }) => part.docs(me, m[1], query.get('after'))],
  ['POST', at('collections/ID/docs'), 'author', async ({ part, me, m, body }) => part.change(me, m[1], await body())],
  ['GET', at('collections/ID/choose'), 'author', ({ part, me, m, query }) => part.choose(me, m[1], { after: query.get('after'), find: query.get('find') })],
  ['GET', at('collections/ID/people'), 'author', ({ part, me, m, query }) => part.people(me, m[1], query.get('after'))],
  ['GET', at('collections/ID/has'), 'author', ({ part, me, m, query }) => part.has(me, m[1], whom(query))],
  ['POST', at('collections/ID/people'), 'author', async ({ part, me, m, body }) => part.give(me, m[1], await body())],
  ['POST', at('collections/ID/revoke'), 'author', async ({ part, me, m, body }) => part.take(me, m[1], await body())],
  ['GET', at('collections/ID/log'), 'author', ({ part, me, m, query }) => part.log(me, m[1], query.get('before'))],
  ['GET', at('docs/ID/collections'), 'author', ({ part, me, m }) => part.of(me, m[1])],
  ['DELETE', at('docs/ID/collections/ID'), 'author', ({ part, me, m }) => part.takeOut(me, m[1], m[2])],
  ['GET', at('docs/ID/versions'), 'author', ({ part, me, m }) => part.versions(me, m[1])],
  ['POST', at('docs/ID/replaces'), 'author', async ({ part, me, m, body }) => part.replace(me, m[1], await body())],
  ['DELETE', at('docs/ID/replaced'), 'author', ({ part, me, m }) => part.undo(me, m[1])],
];
export default { tables, make, routes };
