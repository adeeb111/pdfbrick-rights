/* Ready-made settings, and giving or taking access for many documents and people in one go. A setting is only a saved
   choice: what was given with it is an ordinary access, so changing the setting later changes nobody's access. */
import { randomUUID } from 'node:crypto';

/** At once: this many documents, this many people and groups, and this many of both multiplied. */
export const MOST_DOCS = 200, MOST_NAMES = 200, MOST_PAIRS = 5000;
const MOST_SETS = 50, MOST_DAYS = 3650, DAY = /^\d{4}-\d\d-\d\d$/;
/* (there from the start, for everyone; `ask`: the day is chosen each time) */
const READY = [
  { id: 'read', name: 'Only read', rights: [], days: null, day: null, ask: false, offline: 0 },
  { id: 'print-30', name: 'Read and print for 30 days', rights: ['print'], days: 30, day: null, ask: false, offline: 0 },
  { id: 'until', name: 'Read until a date', rights: [], days: null, day: null, ask: true, offline: 0 },
].map(s => ({ ...s, ready: true, shared: true, mine: false, change: false }));

function make({ q, now, log, together, person, groupOf, managed, cleanName, folded, setGrant, checkRights, checkUntil, checkOffline, decide, bad, Refused }) {
  const mayChange = (me, s) => (s.shared ? me.role === 'admin' : s.owner === me.id);
  const shown = (me, s) => ({ id: s.id, name: s.name, rights: s.rights ? s.rights.split(' ') : [], days: s.days, day: s.day, ask: !!s.ask, offline: s.offline, ready: false, shared: !!s.shared, mine: s.owner === me.id, change: mayChange(me, s) });
  /* (one of another author reads as not there) */
  const one = (me, id) => {
    const s = q('SELECT * FROM sets_saved WHERE id = ?').get(String(id));
    if (!s || (!s.shared && s.owner !== me.id)) throw new Refused(404, 'not-found', 'There is no such setting.');
    if (!mayChange(me, s)) throw new Refused(403, 'admin-only', 'Only an admin can change a setting that everyone uses.');
    return s;
  };
  const checked = (me, { name, rights, days = null, day = null, ask = false, offline, shared = false }) => {
    if (typeof ask !== 'boolean' || typeof shared !== 'boolean') throw bad('On or off is needed.');
    if (shared && me.role !== 'admin') throw new Refused(403, 'admin-only', 'Only an admin can share a setting with everyone.');
    if (days !== null && (!Number.isInteger(days) || days < 1 || days > MOST_DAYS)) throw bad(`Choose 1 to ${MOST_DAYS} days.`);
    /* (a day that is in no calendar, such as 31 February, becomes another one when it is read) */
    if (day !== null && (typeof day !== 'string' || !DAY.test(day) || Number.isNaN(Date.parse(day)) || new Date(day).toISOString().slice(0, 10) !== day)) throw bad('The end date is not a date.');
    if ((days !== null) + (day !== null) + ask > 1) throw bad('Choose one way to end it.');
    return { name: cleanName(name), rights: checkRights(rights ?? []), days, day, ask: ask ? 1 : 0, offline: checkOffline(offline), shared: shared ? 1 : 0 };
  };
  const free = (owner, name, but = '') => { if (READY.some(s => folded(s.name) === folded(name)) || q('SELECT 1 FROM sets_saved WHERE owner = ? AND fold = ? AND id <> ?').get(owner, folded(name), but)) throw new Refused(409, 'name-taken', 'There is already a setting with this name.'); };

  /** The documents and names of one go, each once: only documents this person manages, only names that are there. */
  const picked = (me, { docs, people }) => {
    if (!Array.isArray(docs) || !docs.length) throw bad('Choose at least one document.');
    if (!Array.isArray(people) || !people.length) throw bad('Choose at least one person or group.');
    if (docs.length > MOST_DOCS || people.length > MOST_NAMES) throw bad(`At most ${MOST_DOCS} documents and ${MOST_NAMES} people or groups at once.`);
    const all = new Map(docs.map(id => { const d = managed(me, id); return [d.id, d]; })), users = new Map(), groups = new Map();
    for (const p of people) {
      if (p?.group !== undefined) { const g = groupOf(p.group); groups.set(g.id, g); continue; }
      const u = person(p?.name); if (!u || !u.active) throw new Refused(404, 'no-person', `There is no account named ${cleanName(p?.name)}.`, cleanName(p?.name)); users.set(u.id, u);
    }
    if (all.size * (users.size + groups.size) > MOST_PAIRS) throw bad(`That is too much at once: ${all.size} documents for ${users.size + groups.size} people or groups. Choose fewer documents, or a group in place of its people.`);
    return { docs: [...all.values()], users: [...users.values()], groups: [...groups.values()] };
  };
  const own = (d, u) => q('SELECT until, revoked FROM grants WHERE doc = ? AND user = ?').get(d.id, u.id), ofGroup = (d, g) => q('SELECT until, revoked FROM group_grants WHERE doc = ? AND grp = ?').get(d.id, g.id);
  /** Who a document belongs to keeps what they have on it: nobody shuts themselves out by ticking a whole list. */
  const keeps = (d, u) => d.owner === u.id && own(d, u)?.revoked === null;
  /** Whether taking it away changes anything: also for someone who has it only through a group, or only later. */
  const has = (d, u, at) => { const o = own(d, u); if (o) return o.revoked === null; const { no } = decide({ ...d, revoked: null }, u.id, at); return !no || !!no[2]; };
  const upTo = until => { const u = checkUntil(until); if (u !== null && u <= now()) throw bad('This end date is over already. Choose a later one.'); return u; };
  /** People in the chosen groups, not chosen by name themselves, whose own access is not touched: how many are shut out, how many have it another way. */
  const apart = ({ docs, users, groups }) => {
    const D = JSON.stringify(docs.map(d => d.id)), U = JSON.stringify(users.map(u => u.id)), G = JSON.stringify(groups.map(g => g.id)), at = now();
    const members = 'SELECT DISTINCT m.user FROM members m JOIN users u ON u.id = m.user AND u.active = 1 WHERE m.grp IN (SELECT value FROM json_each(?)) AND m.user NOT IN (SELECT value FROM json_each(?))';
    const n = (sql, ...more) => q(`SELECT count(*) AS n FROM (${members}) x WHERE ${sql}`).get(G, U, ...more).n;
    return {
      reach: users.length + n('1'),
      out: n('EXISTS (SELECT 1 FROM grants g WHERE g.user = x.user AND g.revoked IS NOT NULL AND g.doc IN (SELECT value FROM json_each(?)))', D),
      named: n('EXISTS (SELECT 1 FROM grants g WHERE g.user = x.user AND g.revoked IS NULL AND (g.until IS NULL OR g.until > ?) AND g.doc IN (SELECT value FROM json_each(?)))', at, D),
      other: n('EXISTS (SELECT 1 FROM members m JOIN group_grants g ON g.grp = m.grp WHERE m.user = x.user AND g.revoked IS NULL AND (g.until IS NULL OR g.until > ?) AND g.doc IN (SELECT value FROM json_each(?)) AND g.grp NOT IN (SELECT value FROM json_each(?)))', at, D, G),
    };
  };

  return { can: {
    list: me => [...READY, ...q('SELECT * FROM sets_saved WHERE owner = ? OR shared = 1 ORDER BY fold').all(me.id).map(s => shown(me, s))],
    add(me, body) {
      const s = checked(me, body), id = randomUUID();
      return together(() => {
        if (q('SELECT count(*) AS n FROM sets_saved WHERE owner = ?').get(me.id).n >= MOST_SETS) throw new Refused(409, 'too-many', `You have ${MOST_SETS} settings. Remove one first.`);
        free(me.id, s.name);
        q('INSERT INTO sets_saved (id, owner, name, fold, rights, days, day, ask, offline, shared, created) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(id, me.id, s.name, folded(s.name), s.rights, s.days, s.day, s.ask, s.offline, s.shared, now());
        log(me.name, 'setting saved', null, `${s.name}${s.shared ? ' (for everyone)' : ''}`); return { id };
      });
    },
    change(me, id, body) {
      const s = checked(me, body);
      together(() => {
        const was = one(me, id); free(was.owner, s.name, was.id);
        q('UPDATE sets_saved SET name = ?, fold = ?, rights = ?, days = ?, day = ?, ask = ?, offline = ?, shared = ? WHERE id = ?').run(s.name, folded(s.name), s.rights, s.days, s.day, s.ask, s.offline, s.shared, was.id);
        log(me.name, 'setting saved', null, `${s.name}${s.shared ? ' (for everyone)' : ''}`);
      });
    },
    remove(me, id) { together(() => { const s = one(me, id); q('DELETE FROM sets_saved WHERE id = ?').run(s.id); log(me.name, 'setting removed', null, s.name); }); },

    /** What would happen, in numbers. Changes nothing. */
    plan(me, body) {
      if (body.take !== undefined && typeof body.take !== 'boolean') throw bad('On or off is needed.');
      const p = picked(me, body), at = now(), over = g => g.revoked !== null || (g.until !== null && g.until <= at), sum = { docs: p.docs.length, groups: p.groups.length, people: p.users.length, closed: p.docs.filter(d => d.revoked).length, kept: p.docs.filter(d => p.users.some(u => keeps(d, u))).length, ...apart(p) };
      if (body.take) return { ...sum, has: p.groups.filter(g => p.docs.some(d => ofGroup(d, g)?.revoked === null)).length + p.users.filter(u => p.docs.some(d => !keeps(d, u) && has(d, u, at))).length };
      if (body.until !== undefined) upTo(body.until);
      const before = [...p.groups.map(g => p.docs.map(d => ofGroup(d, g))), ...p.users.map(u => p.docs.map(d => (keeps(d, u) ? undefined : own(d, u))))].map(l => l.filter(Boolean));
      return { ...sum, has: before.filter(l => l.some(g => !over(g))).length, back: before.filter(l => l.some(g => g.revoked !== null)).length };
    },
    /** All of it or, when anything is not right, nothing. */
    give(me, body) {
      const rights = body.rights ?? [], text = checkRights(rights), until = upTo(body.until), offline = checkOffline(body.offline);
      return together(() => {
        const p = picked(me, body); let given = 0;
        for (const d of p.docs) {
          const names = [...p.groups.map(g => { setGrant(d.id, { group: g.name, rights, until, offline }); return `group ${g.name}`; }), ...p.users.filter(u => !keeps(d, u)).map(u => { setGrant(d.id, { name: u.name, rights, until, offline }); return u.name; })];
          given += names.length; if (names.length) log(me.name, 'access given', d.id, `${names.join(', ')}: ${['read', ...text.split(' ').filter(Boolean)].join(', ')}${until ? `, until ${new Date(until).toISOString()}` : ''}`);
        }
        return { given };
      });
    },
    /** A person chosen by name can open none of them afterwards, also not through a group. */
    take(me, body) {
      return together(() => {
        const p = picked(me, body), at = now(); let taken = 0;
        for (const d of p.docs) {
          /* (asked before the groups lose it: someone who is also in one of them is shut out by name too) */
          const out = p.users.filter(u => !keeps(d, u) && has(d, u, at));
          const names = p.groups.filter(g => q('UPDATE group_grants SET revoked = ? WHERE doc = ? AND grp = ? AND revoked IS NULL').run(at, d.id, g.id).changes).map(g => `group ${g.name}`);
          for (const u of out) { q("INSERT INTO grants (doc, user, rights, until, offline, revoked) VALUES (?, ?, '', NULL, 0, ?) ON CONFLICT (doc, user) DO UPDATE SET revoked = excluded.revoked").run(d.id, u.id, at); names.push(u.name); }
          taken += names.length; if (names.length) log(me.name, 'access taken away', d.id, names.join(', '));
        }
        return { taken };
      });
    },
  } };
}

export default {
  tables: `CREATE TABLE IF NOT EXISTS sets_saved (id TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES users(id), name TEXT NOT NULL, fold TEXT NOT NULL, rights TEXT NOT NULL, days INTEGER, day TEXT, ask INTEGER NOT NULL DEFAULT 0, offline INTEGER NOT NULL DEFAULT 0, shared INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL, UNIQUE (owner, fold));`,
  make,
  routes: [
    ['GET', /^\/api\/sets$/, 'author', ({ part, me }) => ({ sets: part.list(me), most: { docs: MOST_DOCS, names: MOST_NAMES } })],
    ['POST', /^\/api\/sets$/, 'author', async ({ part, me, body }) => part.add(me, await body())],
    ['PATCH', /^\/api\/sets\/([\w-]{36})$/, 'author', async ({ part, me, m, body }) => part.change(me, m[1], await body())],
    ['DELETE', /^\/api\/sets\/([\w-]{36})$/, 'author', ({ part, me, m }) => part.remove(me, m[1])],
    ['POST', /^\/api\/sets\/(plan|give|take)$/, 'author', async ({ part, me, m, body }) => part[m[1]](me, await body())],
  ],
};
