/* "Someone is leaving": everything that is theirs goes to someone else, all access is taken away and the account is switched
   off, as one change: all of it or none. What will happen is found out by really doing it and undoing it (`rehearse`).
   What nobody can take back at once is said afterwards: the copies that can still be read without internet, and until when.
   What was done stays written down: asked for once more, with nothing left to do, it only says what was done then. Someone
   who came back and leaves again gets a record of their own, and the ones before it are kept (`leaving_earlier`). */
import { looker } from '../look.mjs';

const SHOWN = 8, MOST_COPIES = 200, TIME = 800, WHAT = 'at, by, heir, documents, collections, opened, groups, assistants';

export default {
  tables: ['leaving_done (user TEXT PRIMARY KEY', 'leaving_earlier (user TEXT NOT NULL'].map(t => `CREATE TABLE IF NOT EXISTS ${t} REFERENCES users(id) ON DELETE CASCADE, at INTEGER NOT NULL, by TEXT NOT NULL, heir TEXT, documents INTEGER NOT NULL, collections INTEGER NOT NULL, opened INTEGER NOT NULL, groups INTEGER NOT NULL, assistants INTEGER NOT NULL);`).join(' ') + ' CREATE INDEX IF NOT EXISTS leaving_earlier_user ON leaving_earlier (user);',
  make(core) {
    const { q, now, log, allTogether, rehearse, person, again, folded, setGrant, decide, bad, Refused, RIGHTS } = core, { docsOf, copiesOf } = looker(core);
    const user = id => { const u = typeof id === 'string' && again(id); if (!u) throw new Refused(404, 'not-found', 'There is no such account.'); return u; };
    const theirs = u => ({
      documents: q('SELECT id, title FROM docs WHERE owner = ? ORDER BY created DESC, id').all(u.id), collections: q('SELECT id, name FROM collections_sets WHERE owner = ? ORDER BY fold').all(u.id),
      groups: q('SELECT g.name FROM members m JOIN groups g ON g.id = m.grp WHERE m.user = ? ORDER BY g.fold').all(u.id).map(g => g.name), assistants: q('SELECT id, name FROM assistants_all WHERE owner = ? AND off IS NULL AND until > ? ORDER BY created').all(u.id, now()),
    });
    const doneFor = u => q(`SELECT ${WHAT} FROM leaving_done WHERE user = ?`).get(u.id) ?? null;
    /** Whether anything of this person is still here, beside what they may open. */
    const has = (u, t) => !!(u.active || t.documents.length || t.collections.length || t.groups.length || t.assistants.length);
    const copies = u => [...copiesOf(u)].flatMap(([doc, l]) => { const d = q('SELECT title FROM docs WHERE id = ?').get(doc); return d ? l.map(c => ({ title: d.title, label: c.label, until: c.until, guess: !!c.guess })) : []; }).sort((a, b) => b.until - a.until);
    /** A name that neither of the two has for a collection yet: "Contracts (Ann Field)". */
    const freeName = (name, from, heir) => {
      const taken = (n, ...who) => who.some(w => q('SELECT 1 FROM collections_sets WHERE owner = ? AND fold = ?').get(w.id, folded(n))); if (!taken(name, heir)) return name;
      for (let i = 1; ; i++) { const end = ` (${[...from.name].slice(0, 20).join('')}${i > 1 ? ` ${i}` : ''})`; let start = [...name]; while (start.join('').length + end.length > 80) start.pop(); const n = start.join('').trim() + end; if (!taken(n, heir, from)) return n; }
    };

    const leave = (me, store, b) => {
      const u = user(b.user), t = theirs(u), owns = t.documents.length + t.collections.length > 0, heir = b.to === undefined || b.to === null || b.to === '' ? null : person(b.to);
      if (u.id === me.id) throw bad('You cannot do this for yourself. Ask another admin.');
      if (!has(u, t)) { const { heir: to, ...was } = doneFor(u) ?? {}, at = now(); if (was.at && ![...docsOf(u.id)].some(d => !decide(d, u.id, at).no)) return { ...was, to, asleep: 0, renamed: [], already: true }; }
      if (owns && !heir) throw new Refused(404, 'no-person', 'Choose who takes over what is theirs.');
      if (heir?.id === u.id) throw bad('Choose someone else than the one who leaves.');
      if (owns && (!heir.active || heir.role === 'reader')) throw new Refused(404, 'no-person', 'Choose an author or admin whose account is on.');
      return allTogether(() => {
        /* (a document counts in a collection only while its owner is in charge of both, so some may stop counting) */
        const lie = () => t.collections.reduce((n, c) => n + store.collections.collection(me, c.id).documents, 0), before = lie(), renamed = [];
        for (const d of t.documents) {
          const doc = q('SELECT * FROM docs WHERE id = ?').get(d.id), own = decide(doc, heir.id, now()), by = q('SELECT rights, until, revoked FROM grants WHERE doc = ? AND user = ?').get(d.id, heir.id);
          store.handOver(me, d.id, heir.name);
          /* (whoever is in charge can give themselves everything anyway. Without this, a document only the leaver could open would be shut to everyone, and one they could only read before would stay so) */
          if (!by || by.revoked || by.until !== null || !RIGHTS.every(r => by.rights.split(' ').includes(r))) { setGrant(d.id, { name: heir.name, rights: RIGHTS, offline: own.g?.offline ?? 0 }); log(me.name, 'access given', d.id, `${heir.name}: ${['read', ...RIGHTS].join(', ')}`); }
        }
        for (const c of t.collections) { const n = freeName(c.name, u, heir); if (n !== c.name) { store.collections.rename(me, c.id, { name: n }); renamed.push(n); } store.collections.handOver(me, c.id, { name: heir.name }); }
        for (const a of t.assistants) store.assistants.off(me, a.id);
        const { documents: opened, groups } = store.preview.remove(me, u.id);
        store.turnOff(me, u.id);
        const r = { documents: t.documents.length, collections: t.collections.length, opened, groups, assistants: t.assistants.length }, to = owns ? heir.name : null;
        q(`INSERT INTO leaving_earlier (user, ${WHAT}) SELECT user, ${WHAT} FROM leaving_done WHERE user = ?`).run(u.id);
        q('INSERT INTO leaving_done (user, at, by, heir, documents, collections, opened, groups, assistants) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (user) DO UPDATE SET at = excluded.at, by = excluded.by, heir = excluded.heir, documents = excluded.documents, collections = excluded.collections, opened = excluded.opened, groups = excluded.groups, assistants = excluded.assistants')
          .run(u.id, now(), me.name, to, r.documents, r.collections, r.opened, r.groups, r.assistants);
        log(me.name, 'left', null, `${u.name}${to ? `, handed over to ${to}` : ''}`);
        return { ...r, to, asleep: Math.max(0, before - lie()), renamed };
      });
    };

    return { can: {
      /** What there is of this person now, what was done when they left, and which copies may still be read. */
      about(me, id) {
        const u = user(id), t = theirs(u), at = now(), end = performance.now() + TIME; let opens = 0, cut = false; for (const d of docsOf(u.id)) { if (performance.now() > end) { cut = true; break; } if (!decide(d, u.id, at).no) opens++; }
        const c = copies(u), some = l => l.slice(0, SHOWN);
        return { id: u.id, name: u.name, role: u.role, active: !!u.active, own: u.id === me.id, opens, cut, documents: t.documents.length, titles: some(t.documents).map(d => d.title), collections: t.collections.length, groups: t.groups.length, inGroups: some(t.groups), assistants: t.assistants.length,
          left: has(u, t) || opens > 0 || cut, done: doneFor(u), earlier: q(`SELECT ${WHAT} FROM leaving_earlier WHERE user = ? ORDER BY at DESC LIMIT 50`).all(u.id), copies: c.slice(0, MOST_COPIES), allCopies: c.length, until: c[0]?.until ?? null };
      },
      look: (me, store, b) => rehearse(() => { const r = leave(me, store, b), c = copies(user(b.user)); return { ...r, devices: new Set(c.map(x => x.label)).size, until: c[0]?.until ?? null }; }),
      go: leave,
    } };
  },
  routes: [
    ['GET', /^\/api\/leaving\/([\w-]{36})$/, 'admin', ({ part, me, m }) => part.about(me, m[1])],
    ['POST', /^\/api\/leaving\/look$/, 'admin', async ({ store, part, me, body }) => part.look(me, store, await body())],
    ['POST', /^\/api\/leaving$/, 'admin', async ({ store, part, me, body }) => part.go(me, store, await body())],
  ],
};
