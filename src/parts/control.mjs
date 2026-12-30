/* Limits on a document: from when it opens, how many days each person has from their own first opening, how often they may
   open it, a pause; and the lockdown, one switch that shuts documents at once.

   Which limit counts, decided for each limit by itself (rulesFor):
   - One given to a person by name counts for them, and "no limit" by name is one too. Otherwise the strictest of the
     document's and of every group they are in counts, also when their access itself was given by name.
   - A pause is no limit but a stop: any pause, on the document, the person or a group of theirs, shuts them out.
   - The owner has no limits on their own document, they could take them off anyway. A lockdown shuts them out too.
   All this only ever takes away from what the core allows. */
const DAY = 86_400_000;
/** Opening it again on the same device within this time is a reload or a crash, not another opening. Counted from the opening
 *  that was counted, not from the last reload, or one opening could be stretched for ever. */
export const SAME = 10 * 60_000;
const AT_ONCE = 50, MOST_DAYS = 3650, MOST_TIMES = 1000, MOST_REASON = 200, MOST_CHOSEN = 500;

const tables = `
  CREATE TABLE IF NOT EXISTS control_limits (doc TEXT NOT NULL REFERENCES docs(id), kind TEXT NOT NULL, who TEXT NOT NULL, opens INTEGER, days INTEGER, times INTEGER, paused INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (doc, kind, who));
  CREATE TABLE IF NOT EXISTS control_opens (doc TEXT NOT NULL REFERENCES docs(id), user TEXT NOT NULL REFERENCES users(id), first INTEGER NOT NULL, used INTEGER NOT NULL, PRIMARY KEY (doc, user));
  CREATE TABLE IF NOT EXISTS control_recent (doc TEXT NOT NULL, user TEXT NOT NULL, device TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (doc, user, device));
  CREATE TABLE IF NOT EXISTS control_lockdown (one INTEGER PRIMARY KEY CHECK (one = 1), at INTEGER NOT NULL, who TEXT NOT NULL, reason TEXT NOT NULL, everything INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS control_locked (doc TEXT PRIMARY KEY REFERENCES docs(id));`;

function make(core) {
  const { q, now, log, together, person, groupOf, managed, cleanName, checkUntil, meta, setMeta, bad, Refused } = core;
  /* (a server that is older than this part: who opened what, and since when, is in its history) */
  if (!meta('control-counted')) together(() => {
    q("INSERT OR IGNORE INTO control_opens (doc, user, first, used) SELECT l.doc, u.id, min(l.at), count(*) FROM log l JOIN users u ON u.name = l.who JOIN docs d ON d.id = l.doc WHERE l.what = 'opened' GROUP BY l.doc, u.id").run();
    setMeta('control-counted', now());
  });

  const lockdown = () => q('SELECT * FROM control_lockdown').get();
  const locked = doc => { const l = lockdown(); return !!l && (!!l.everything || !!q('SELECT 1 FROM control_locked WHERE doc = ?').get(doc)); };
  /** What counts for one person on one document (the rule at the top). `named: false`: what would count without their own. */
  const rulesFor = (d, user, named = true) => {
    if (d.owner === user) return { from: null, days: null, times: null, paused: false };
    const all = q("SELECT * FROM control_limits WHERE doc = ? AND (kind = 'all' OR (kind = 'person' AND who = ?) OR (kind = 'group' AND who IN (SELECT grp FROM members WHERE user = ?)))").all(d.id, user, user);
    const own = named ? all.find(r => r.kind === 'person') : undefined, rest = all.filter(r => r.kind !== 'person');
    const counts = (what, strictest) => { if (own && own[what] !== null) return own[what] || null; const l = rest.map(r => r[what]).filter(v => v !== null); return l.length ? strictest(...l) : null; };
    return { from: counts('opens', Math.max), days: counts('days', Math.min), times: counts('times', Math.min), paused: (named ? all : rest).some(r => r.paused) };
  };
  const opened = (doc, user) => q('SELECT first, used FROM control_opens WHERE doc = ? AND user = ?').get(doc, user);
  /* (the reader's own clock is not known here, so the time says which clock it means) */
  const when = ms => new Date(ms).toLocaleString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZoneName: 'short' });
  const times = n => n === 1 ? 'once' : `${n} times`;

  /** Whom a limit is for: the whole document, one person or one group. */
  const target = (d, { name, group } = {}) => {
    if (group !== undefined) { const g = groupOf(group); return { kind: 'group', id: g.id, name: g.name, said: `group ${g.name}` }; }
    if (name === undefined) return { kind: 'all', id: '', said: 'everyone' };
    const u = person(name); if (!u) throw new Refused(404, 'no-person', `There is no account named ${cleanName(name)}.`, cleanName(name));
    if (u.id === d.owner) throw new Refused(409, 'owner', 'The owner of a document has no limits on it.');
    return { kind: 'person', id: u.id, name: u.name, said: u.name };
  };
  const kept = (doc, t) => q('SELECT opens, days, times, paused FROM control_limits WHERE doc = ? AND kind = ? AND who = ?').get(doc, t.kind, t.id);
  const shown = r => ({ from: r?.opens ?? null, days: r?.days ?? null, times: r?.times ?? null, paused: !!r?.paused });
  const put = (doc, kind, who, v) => {
    if (v.opens === null && v.days === null && v.times === null && !v.paused) { q('DELETE FROM control_limits WHERE doc = ? AND kind = ? AND who = ?').run(doc, kind, who); return; }
    q('INSERT INTO control_limits (doc, kind, who, opens, days, times, paused) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (doc, kind, who) DO UPDATE SET opens = excluded.opens, days = excluded.days, times = excluded.times, paused = excluded.paused')
      .run(doc, kind, who, v.opens, v.days, v.times, v.paused ? 1 : 0);
  };
  /** The most openings and the earliest first one among those a limit is for, so the screen can ask before it shuts someone out. */
  const so = (d, t) => {
    const [where, ...about] = t.kind === 'person' ? ['user = ?', t.id] : t.kind === 'group' ? ['user <> ? AND user IN (SELECT user FROM members WHERE grp = ?)', d.owner, t.id] : ['user <> ?', d.owner];
    return q(`SELECT coalesce(max(used), 0) AS most, min(first) AS first FROM control_opens WHERE doc = ? AND ${where}`).get(d.id, ...about);
  };

  const can = {
    /** The limits of a document, or of one person or group on it. */
    limits(me, id, who) {
      const d = managed(me, id), t = target(d, who);
      return { name: t.name, ...shown(kept(d.id, t)), ...so(d, t), shut: locked(d.id), minutes: SAME / 60_000, ...(t.kind === 'person' && { others: rulesFor(d, t.id, false) }) };
    },
    /** `from`, `days`, `times`: null is nothing of its own; 0, for a person, is "no limit" whatever the others have. What is not named stays. */
    setLimits(me, id, p) {
      const n = (v, most, words) => { if (v !== null && (!Number.isSafeInteger(v) || v < 0 || v > most)) throw bad(words); return v; };
      together(() => {
        const d = managed(me, id), t = target(d, p), was = kept(d.id, t) ?? { opens: null, days: null, times: null, paused: 0 }, own = v => t.kind === 'person' ? v : v || null;
        const v = { ...was };
        if (p.from !== undefined) v.opens = own(p.from === 0 ? 0 : checkUntil(p.from));
        if (p.days !== undefined) v.days = own(n(p.days, MOST_DAYS, `Give 1 to ${MOST_DAYS} days.`));
        if (p.times !== undefined) v.times = own(n(p.times, MOST_TIMES, `Give 1 to ${MOST_TIMES} openings.`));
        if (p.paused !== undefined) { if (typeof p.paused !== 'boolean') throw bad('On or off is needed.'); v.paused = p.paused ? 1 : 0; }
        put(d.id, t.kind, t.id, v);
        if (v.paused !== was.paused) log(me.name, v.paused ? 'paused' : 'pause ended', d.id, t.said);
        if (['opens', 'days', 'times'].some(k => v[k] !== was[k])) log(me.name, 'limits changed', d.id, `${t.said}: ${[v.opens && `from ${new Date(v.opens).toISOString()}`, v.days && `${v.days} ${v.days === 1 ? 'day' : 'days'} from the first opening`, v.times && `opens ${times(v.times)}`].filter(Boolean).join(', ') || 'no limits'}`);
      });
    },
    /** One person's openings are counted from nothing again and their days begin now. (Not "at their next opening": they may have it open.) */
    startAgain(me, id, { name } = {}) {
      together(() => {
        const d = managed(me, id), t = target(d, { name: name ?? '' });
        if (!q('UPDATE control_opens SET first = ?, used = 0 WHERE doc = ? AND user = ?').run(now(), d.id, t.id).changes) throw new Refused(409, 'not-opened', 'This person has not opened it yet.');
        q('DELETE FROM control_recent WHERE doc = ? AND user = ?').run(d.id, t.id);
        log(me.name, 'counted from the start', d.id, t.name);
      });
    },
    /** Who was given access by name, has limits of their own or opened it: groups first, `AT_ONCE` at a time. */
    people(me, id, after) {
      const d = managed(me, id), last = after ? q("SELECT 'group' AS kind, fold, id FROM groups WHERE id = ? UNION ALL SELECT 'person', fold, id FROM users WHERE id = ?").get(String(after), String(after)) : { kind: '', fold: '', id: '' };
      if (!last) throw bad('There is nobody to go on from.');
      const all = q(`WITH w (kind, id) AS (SELECT 'group', grp FROM group_grants WHERE doc = ? AND revoked IS NULL UNION SELECT 'person', user FROM grants WHERE doc = ? AND revoked IS NULL
          UNION SELECT kind, who FROM control_limits WHERE doc = ? AND kind <> 'all' UNION SELECT 'person', user FROM control_opens WHERE doc = ?),
        n (kind, id, name, fold) AS (SELECT 'group', g.id, g.name, g.fold FROM w JOIN groups g ON w.kind = 'group' AND g.id = w.id UNION ALL SELECT 'person', u.id, u.name, u.fold FROM w JOIN users u ON w.kind = 'person' AND u.id = w.id)
        SELECT n.*, l.opens, l.days, l.times, l.paused, o.used, o.first FROM n LEFT JOIN control_limits l ON l.doc = ? AND l.kind = n.kind AND l.who = n.id LEFT JOIN control_opens o ON o.doc = ? AND n.kind = 'person' AND o.user = n.id
        WHERE n.id <> ? AND (n.kind, n.fold, n.id) > (?, ?, ?) ORDER BY n.kind, n.fold, n.id LIMIT ${AT_ONCE + 1}`).all(d.id, d.id, d.id, d.id, d.id, d.id, d.owner, last.kind, last.fold, last.id);
      return { people: all.slice(0, AT_ONCE).map(r => ({ id: r.id, name: r.name, group: r.kind === 'group', ...shown(r), used: r.used ?? 0, first: r.first })), more: all.length > AT_ONCE };
    },

    /** The lockdown as this person may know it: only an admin sees the reason, an author how many of their own are shut, and a reader that all are. */
    lockdown(me) {
      const l = lockdown(); if (!l) return { on: false };
      const all = !!l.everything, n = all ? null : q(`SELECT count(*) AS n FROM control_locked k JOIN docs d ON d.id = k.doc ${me.role === 'admin' ? '' : 'WHERE d.owner = ?'}`).get(...(me.role === 'admin' ? [] : [me.id])).n;
      if (me.role === 'admin') return { on: true, all, documents: n, reason: l.reason, at: l.at, by: l.who };
      return all ? { on: true, all } : me.role === 'author' && n ? { on: true, all, documents: n } : { on: false };
    },
    lockedDocs(after) {
      const all = q(`SELECT d.id, d.title FROM control_locked k JOIN docs d ON d.id = k.doc WHERE d.id > ? ORDER BY d.id LIMIT ${AT_ONCE + 1}`).all(String(after ?? ''));
      return { docs: all.slice(0, AT_ONCE), more: all.length > AT_ONCE };
    },
    /** Shuts everything (`all`) or the chosen `docs`, or lifts it. While it is on it can only grow: what is shut opens again only by lifting it. */
    lock(me, { on, all, docs, reason }) {
      if (typeof on !== 'boolean') throw bad('On or off is needed.');
      together(() => {
        const was = lockdown(), some = was && !was.everything ? q('SELECT doc FROM control_locked').all().map(r => r.doc) : [];
        if (!on) {
          if (!was) return;
          q('DELETE FROM control_lockdown').run(); q('DELETE FROM control_locked').run();
          log(me.name, 'lockdown lifted', null, was.everything ? 'all documents' : `${some.length} documents`); for (const id of some) log(me.name, 'opened after an emergency', id); return;
        }
        const why = typeof reason === 'string' ? reason.replace(/[\p{Cc}\p{Cf}]/gu, ' ').trim() : '';
        if (!why || why.length > MOST_REASON) throw bad(`Give a reason of 1 to ${MOST_REASON} letters.`);
        if (typeof all !== 'boolean') throw bad('Say whether all documents are meant.');
        if (!all && was?.everything) throw new Refused(409, 'all-shut', 'All documents are shut already.');
        if (!all && (!Array.isArray(docs) || !docs.length || docs.length > MOST_CHOSEN)) throw bad(`Choose 1 to ${MOST_CHOSEN} documents.`);
        const more = all ? [] : [...new Set(docs.map(id => managed(me, id).id))].filter(id => !some.includes(id));
        q('INSERT INTO control_lockdown (one, at, who, reason, everything) VALUES (1, ?, ?, ?, ?) ON CONFLICT (one) DO UPDATE SET at = excluded.at, who = excluded.who, reason = excluded.reason, everything = excluded.everything').run(now(), me.name, why, all ? 1 : 0);
        if (all) q('DELETE FROM control_locked').run(); for (const id of more) q('INSERT INTO control_locked (doc) VALUES (?)').run(id);
        log(me.name, 'locked down', null, `${all ? 'all documents' : `${some.length + more.length} documents`}: ${why}`); for (const id of more) log(me.name, 'shut in an emergency', id);
      });
    },
  };

  return {
    can,
    gate({ d, user, at }) {
      if (locked(d.id)) return { no: ['revoked', 'This document is closed for the moment. Try again later.', 'lockdown'] };
      const r = rulesFor(d, user);
      if (r.paused) return { no: ['revoked', 'This document is paused for the moment. Ask the person who shared it.', 'paused'] };
      if (r.from !== null && r.from > at) return { no: ['revoked', `You can open this document from ${when(r.from)}.`, 'not-yet'] };
      /* (how often is not asked here: this is also asked while it is open, and the last opening has to last until it is closed.
         Without the server nobody can count, so it is not kept offline.) */
      const first = r.days ? opened(d.id, user)?.first : undefined;
      if (first !== undefined || r.times) return { g: { until: first === undefined ? null : first + r.days * DAY, ...(r.times && { offline: 0 }) } };
    },
    /* (every opening is counted, limit or not: one that is set later then knows what was opened before) */
    opening({ d, me, at, device }) {
      const recent = q('SELECT at FROM control_recent WHERE doc = ? AND user = ? AND device = ?').get(d.id, me.id, device.id);
      if (recent && at >= recent.at && at - recent.at < SAME) return;
      const r = rulesFor(d, me.id), o = opened(d.id, me.id);
      if (r.times && (o?.used ?? 0) >= r.times) return { no: ['revoked', `You could open this document ${times(r.times)}, and that is used up. Ask the person who shared it.`, 'used-up'] };
      q('INSERT INTO control_opens (doc, user, first, used) VALUES (?, ?, ?, 1) ON CONFLICT (doc, user) DO UPDATE SET used = used + 1').run(d.id, me.id, at);
      q('DELETE FROM control_recent WHERE at <= ?').run(at - SAME);
      q('INSERT INTO control_recent (doc, user, device, at) VALUES (?, ?, ?, ?) ON CONFLICT (doc, user, device) DO UPDATE SET at = excluded.at').run(d.id, me.id, device.id, at);
    },
    /* A newer version takes over the limits and what was used of them, or it would give back what had ended. Where the new one
       has limits already, the strictest of both; what a person was given by name there stays. */
    carry({ from, to }) {
      const d = q('SELECT * FROM docs WHERE id = ?').get(to), less = (f, a, b) => a === null ? b : b === null ? a : f(a, b), both = (a, b) => ({ opens: less(Math.max, a.opens, b.opens), days: less(Math.min, a.days, b.days), times: less(Math.min, a.times, b.times), paused: a.paused || b.paused });
      const rows = q('SELECT * FROM control_limits WHERE doc = ?').all(from).map(o => {
        const has = kept(to, { kind: o.kind, id: o.who }); if (o.kind !== 'person') return [o, has ? both(o, has) : o];
        if (has) return [o, { ...has, paused: o.paused || has.paused }];
        /* (a "no limit" by name on the old one is not one on the new one's own limits) */
        const there = rulesFor(d, o.who, false), t = { opens: there.from, days: there.days, times: there.times }, v = { ...o };
        for (const [k, f] of [['opens', Math.max], ['days', Math.min], ['times', Math.min]]) if (o[k] !== null && t[k] !== null) v[k] = less(f, o[k] || null, t[k]);
        return [o, v];
      });
      for (const [o, v] of rows) put(to, o.kind, o.who, v);
      q('INSERT INTO control_opens (doc, user, first, used) SELECT ?, user, first, used FROM control_opens WHERE doc = ? ON CONFLICT (doc, user) DO UPDATE SET first = min(first, excluded.first), used = max(used, excluded.used)').run(to, from);
    },
  };
}

const whom = query => ({ name: query.get('name') ?? undefined, group: query.get('group') ?? undefined });
const routes = [
  ['GET', /^\/api\/docs\/([\w-]{36})\/limits$/, 'author', ({ part, me, m, query }) => part.limits(me, m[1], whom(query))],
  ['GET', /^\/api\/docs\/([\w-]{36})\/limits\/people$/, 'author', ({ part, me, m, query }) => part.people(me, m[1], query.get('after'))],
  ['POST', /^\/api\/docs\/([\w-]{36})\/limits$/, 'author', async ({ part, me, m, body }) => part.setLimits(me, m[1], await body())],
  ['POST', /^\/api\/docs\/([\w-]{36})\/limits\/again$/, 'author', async ({ part, me, m, body }) => part.startAgain(me, m[1], await body())],
  ['GET', /^\/api\/control\/lockdown$/, 'any', ({ part, me }) => part.lockdown(me)],
  ['GET', /^\/api\/control\/lockdown\/docs$/, 'admin', ({ part, query }) => part.lockedDocs(query.get('after'))],
  ['POST', /^\/api\/control\/lockdown$/, 'admin', async ({ part, me, body }) => part.lock(me, await body())],
];
export default { tables, make, routes };
