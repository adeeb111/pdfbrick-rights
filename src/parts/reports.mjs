/* "Answers": ready questions about who can open what, and a search through the history. An author is answered from their own
   documents only. Every answer comes in parts, and each part does a bounded amount of work. */
import { plain, understand, USUAL } from '../ask.mjs';
import { looker } from '../look.mjs';

const DAY = 86_400_000, AT_ONCE = 50, WORK = 5000, TIME = 600, TITLES = 20_000;
/** Lines of the history looked at in one step of a search, and steps in one answer. */
const WINDOW = 20_000, STEPS = 5, LINES = 100;
const LOOKED = "'opened', 'refused', 'signed in', 'signed in with the company account', 'signed in with a code on paper', 'looked things up', 'sign-in refused', 'second step refused', 'password change refused', 'file given', 'file given by a link'";
const SEEN = "'opened', 'signed in', 'signed in with the company account', 'signed in with a code on paper'";
const KINDS = {
  opened: ['opened', 'file given', 'file given by a link'], refused: ['refused', 'sign-in refused', 'second step refused', 'password change refused'], access: ['protected', 'access given', 'access taken away', 'closed to everyone', 'opened again', 'handed over', 'removed from everything', 'left', 'gave the same access', 'collection made', 'collection renamed', 'collection removed', 'collection shared', 'collection taken away', 'collection handed over', 'put in a collection', 'taken out of a collection', 'newer version made', 'replaces an older version', 'old version opened again',
    'limits changed', 'counted from the start', 'paused', 'pause ended', 'locked down', 'lockdown lifted', 'shut in an emergency', 'opened after an emergency', 'asked for access', 'said no to a question', 'said yes to an assistant', 'said no to an assistant', 'suggested a change', 'made a small change by itself', 'file put here', 'file replaced', 'file removed', 'all files removed', 'link made', 'link ended'],
  people: ['account added', 'account changed', 'group added', 'group removed', 'put in a group', 'taken out of a group', 'own password changed', 'second step on', 'second step off', 'device shut out', 'device let in again', 'admin recovered', 'company sign-in offered', 'joined to the company account', 'left', 'profile saved', 'profile removed'], signin: ['looked things up', 'signed in', 'signed in with the company account', 'signed in with a code on paper'],
};

export default {
  tables: 'CREATE INDEX IF NOT EXISTS reports_log_at ON log (at);',
  make(core) {
    const { q, now, again, person, groupOf, managed, folded, decide, reach, rehearse, bad, Refused, RIGHTS } = core;
    const { docsOf, something, onlyIn, early, labelOf, since, OFFLINE } = looker(core), own = me => (me.role === 'admin' ? undefined : me.id);
    const typed = (v, most, what) => { if (v === undefined || v === null || v === '') return null; if (typeof v !== 'string' || v.length > most) throw bad(`${what} is not right.`); return v.trim() || null; };

    /** Whom an author may hear of: people in groups, which every author sees, and people with something on the author's documents. */
    const knows = me => {
      const all = q('SELECT id, name, active FROM users ORDER BY fold, id').all(); if (!own(me)) return all;
      const docs = q('SELECT * FROM docs WHERE owner = ?').all(me.id), mine = new Set(docs.map(d => d.id)), grouped = new Set(q('SELECT DISTINCT user FROM members').all().map(m => m.user)), at = now(), end = performance.now() + TIME;
      return all.filter(u => { if (u.id === me.id || grouped.has(u.id)) return true; const near = reach(u.id); return near ? near.some(id => mine.has(id)) : performance.now() < end && docs.some(d => something(decide(d, u.id, at))); });
    };
    const someone = (me, name) => { const u = person(name); if (!u || (own(me) && !knows(me).some(k => k.id === u.id))) throw new Refused(404, 'no-person', 'There is nobody with this name on your documents.'); return u; };
    const seenLast = u => Math.max(u.created, q(`SELECT at FROM log WHERE who = ? AND what IN (${SEEN}) ORDER BY id DESC LIMIT 1`).get(u.name)?.at ?? 0, q('SELECT max(last) AS n FROM devices WHERE user = ?').get(u.id).n ?? 0);

    /** Goes through people, and for each through documents, from where the last answer stopped (`after`). */
    const scan = (me, { users, doc, after, skip = () => false, test }) => {
      const rows = [], end = performance.now() + TIME; let left = WORK, last = after;
      const over = () => rows.length >= AT_ONCE || left-- <= 0 || performance.now() > end;
      for (const u of users) {
        const from = after?.u === u.id ? after.d : ''; if (over()) return { rows, after: last };
        if (!skip(u)) for (const d of doc ? [doc].filter(d => d.id > from) : docsOf(u.id, { owner: own(me), after: from })) {
          if (over()) return { rows, after: last };
          const r = test(d, u); if (r) rows.push(r); last = { u: u.id, d: d.id };
        }
        /* (after every document of this one) */
        last = { u: u.id, d: '~' };
      }
      return { rows, after: null };
    };
    function* everyone(after) {
      let u = after && again(after.u); if (after && !u) throw bad('There is nothing to go on from.'); if (u) yield u; let [fold, id] = u ? [u.fold, u.id] : ['', ''];
      for (;;) { const l = q('SELECT * FROM users WHERE (fold, id) > (?, ?) ORDER BY fold, id LIMIT 200').all(fold, id); yield* l; if (l.length < 200) return; ({ fold, id } = l.at(-1)); }
    }
    const members = (grp, after) => { const l = q('SELECT u.* FROM members m JOIN users u ON u.id = m.user WHERE m.grp = ? ORDER BY u.fold, u.id').all(grp), i = after ? l.findIndex(u => u.id === after.u) : 0; if (i < 0) throw bad('The group was changed meanwhile. Ask again.'); return l.slice(i); };
    const row = (d, u, g, more) => ({ person: u.name, doc: d.id, title: d.title, rights: g.rights ? g.rights.split(' ') : [], until: g.until, offline: g.offline, ...more });
    /** When this access is really over: another one may go on after the first ends. Null: not before `cut`. */
    const ends = (d, u, at, cut) => { let r = decide(d, u.id, at); for (let i = 0; i < 100 && !r.no; i++) { const { until } = r.g; if (until === null || until > cut) return null; at = until; r = decide(d, u.id, at); } return r.no ? at : null; };

    const ANSWERS = {
      who: (me, f, at) => scan(me, { ...f, test: (d, u) => { const r = u.active && decide(d, u.id, at); return r && !r.no && row(d, u, r.g); } }),
      what: (me, f, at) => scan(me, { ...f, test: (d, u) => { const r = u.active && decide(d, u.id, at); return r && !r.no && { ...row(d, u, r.g), ...(f.probe && { person: null }) }; } }),
      print: (me, f, at) => scan(me, { ...f, test: (d, u) => { const r = u.active && decide(d, u.id, at); return r && !r.no && r.g.rights.split(' ').includes(f.right) && row(d, u, r.g); } }),
      ending: (me, f, at) => scan(me, { ...f, test: (d, u) => { const r = u.active && decide(d, u.id, at), end = r && !r.no && ends(d, u, at, at + f.days * DAY); return end && row(d, u, r.g, { until: end }); } }),
      /* one line for each person; whoever has access to very many shows as "more than" */
      stale: (me, f, at) => {
        const cut = at - f.days * DAY, rows = [], end = performance.now() + TIME; let last = f.after; const from = f.after?.u;
        for (const u of f.users) {
          if (u.id === from) continue; if (rows.length >= AT_ONCE || performance.now() > end) return { rows, after: last }; last = { u: u.id, d: '~' };
          const seen = seenLast(u); if (u.active && seen >= cut) continue;
          let n = 0, looked = 0, more = false; for (const d of docsOf(u.id, { owner: own(me) })) { const r = decide(d, u.id, at); if (!r.no || r.no[2]) n++; if (n >= 200 || ++looked >= 2000) { more = true; break; } }
          /* (an author is not told what someone does elsewhere) */
          if (n || more) rows.push({ person: u.name, ...(!own(me) && { user: u.id, seen }), off: !u.active, documents: n, more });
        }
        return { rows, after: null };
      },
      unopened: (me, f, at) => {
        const cut = at - f.days * DAY, rows = [], end = performance.now() + TIME; let id = f.after?.d ?? '';
        for (;;) {
          const l = own(me) ? q('SELECT d.id, d.title, d.created, d.revoked, u.name AS owner FROM docs d JOIN users u ON u.id = d.owner WHERE d.id > ? AND d.owner = ? ORDER BY d.id LIMIT 200').all(id, me.id) : q('SELECT d.id, d.title, d.created, d.revoked, u.name AS owner FROM docs d JOIN users u ON u.id = d.owner WHERE d.id > ? ORDER BY d.id LIMIT 200').all(id);
          for (const d of l) {
            if (rows.length >= AT_ONCE || performance.now() > end) return { rows, after: { u: '', d: id } }; id = d.id;
            if (d.revoked || d.created >= cut) continue;
            const opened = q("SELECT at FROM log WHERE doc = ? AND what = 'opened' ORDER BY id DESC LIMIT 1").get(d.id)?.at ?? null; if (opened === null || opened < cut) rows.push({ doc: d.id, title: d.title, owner: d.owner, created: d.created, opened });
          }
          if (l.length < 200) return { rows, after: null };
        }
      },
      copies: (me, f, at) => {
        const rows = [], owner = own(me), gone = (d, u, device) => !u?.active || !!decide(d, u.id, at).no || !!(device && q('SELECT off FROM devices WHERE user = ? AND id = ?').get(u.id, device)?.off), end = performance.now() + TIME;
        const add = (d, u, c) => { if (d && u && (!owner || d.owner === owner) && (!f.doc || f.doc.id === d.id) && (!f.only || f.only === u.id) && gone(d, u, c.device) && !rows.some(r => r.guess && r.doc === d.id && r.person === u.name && r.label === c.label)) rows.push({ person: u.name, doc: d.id, title: d.title, label: c.label, until: c.until, guess: !!c.guess }); };
        const get = id => q('SELECT * FROM docs WHERE id = ?').get(id); let last = f.after, cut = false;
        if (!last && early()) {
          const top = q('SELECT max(id) AS n FROM log').get().n ?? 0, old = q(`SELECT DISTINCT who, doc, about FROM log WHERE id > ? AND what = 'opened' AND at < ? AND about LIKE ? ${owner ? 'AND doc IN (SELECT id FROM docs WHERE owner = ?)' : ''} LIMIT 501`).all(top - 200_000, since, `%${OFFLINE}`, ...(owner ? [owner] : []));
          cut = old.length > 500 || top > 200_000; for (const o of old.slice(0, 500)) add(get(o.doc), q('SELECT * FROM users WHERE name = ?').get(o.who ?? ''), { label: labelOf(o.about), until: early(), guess: true });
        }
        let [u, d, c] = last ? [last.u, last.d, last.c ?? ''] : ['', '', ''];
        for (;;) {
          const l = q('SELECT * FROM preview_copies WHERE (user, doc, device) > (?, ?, ?) ORDER BY user, doc, device LIMIT 200').all(u, d, c);
          for (const x of l) { if (rows.length >= AT_ONCE + (f.after ? 0 : 500) || performance.now() > end) return { rows, cut, after: { u, d, c } }; [u, d, c] = [x.user, x.doc, x.device]; if (x.until > at) add(get(x.doc), again(x.user), x); }
          if (l.length < 200) return { rows, cut, after: null };
        }
      },
      changes: (me, f, at) => { const r = search(me, { person: f.person?.name, id: f.doc?.id, from: f.from ?? at - f.days * DAY, before: f.after?.n, changes: true }); return { rows: r.log, after: r.before ? { u: '', d: '', n: r.before } : null }; },
    };

    /** A search through the history, newest first, from the line `before` back. It looks at some thousand lines at a time:
     *  `before` in the answer says where to go on, also when nothing was found yet. */
    function search(me, { person: who, title, kind, from, to, before, id, changes }) {
      const time = (v, what) => { if (v === undefined || v === null) return null; if (!Number.isSafeInteger(v) || v < 0 || v > 8.64e15) throw bad(`${what} is not a date.`); return v; }, w = typed(who, 80, 'The name'), t = typed(title, 200, 'The title'), a = time(from, 'The first day'), z = time(to, 'The last day');
      if (kind === 'changes') { changes = true; kind = null; }
      if (kind && kind !== 'other' && !Object.hasOwn(KINDS, kind)) throw bad('This kind is not known.'); if (before !== undefined && before !== null && !Number.isSafeInteger(before)) throw bad('There is nothing to go on from.');
      const list = l => l.map(x => `'${x.replaceAll("'", "''")}'`).join(', ');
      const where = [w && ['(instr(folded(coalesce(l.who, \'\')), ?) > 0 OR instr(folded(coalesce(l.about, \'\')), ?) > 0)', folded(w), folded(w)], t && ["instr(folded(coalesce(d.title, '')), ?) > 0", folded(t)], id && ['l.doc = ?', id], own(me) && ['d.owner = ?', me.id], a !== null && ['l.at >= ?', a], z !== null && ['l.at < ?', z],
        kind && [kind === 'other' ? `l.what NOT IN (${list(Object.values(KINDS).flat())})` : `l.what IN (${list(KINDS[kind])})`], changes && [`l.what NOT IN (${LOOKED})`]].filter(Boolean);
      let top = before ?? (z === null ? (q('SELECT max(id) AS n FROM log').get().n ?? 0) + 1 : (q('SELECT id FROM log WHERE at < ? ORDER BY at DESC, id DESC LIMIT 1').get(z)?.id ?? 0) + 1);
      const low = a === null ? 0 : (q('SELECT id FROM log WHERE at >= ? ORDER BY at, id LIMIT 1').get(a)?.id ?? top) - 1, log = [];
      for (let i = 0; i < STEPS && top - 1 > low; i++) {
        const down = Math.max(low, top - 1 - WINDOW), l = q(`SELECT l.id, l.at, l.who, l.what, l.about, l.doc, d.title FROM log l LEFT JOIN docs d ON d.id = l.doc WHERE l.id < ? AND l.id > ? ${where.map(x => `AND ${x[0]}`).join(' ')} ORDER BY l.id DESC LIMIT ?`).all(top, down, ...where.flatMap(x => x.slice(1)), LINES - log.length);
        log.push(...l); if (log.length >= LINES) { top = log.at(-1).id; break; } top = down + 1;
      }
      return { log, before: top - 1 > low ? top : null };
    }

    const answer = (me, b) => {
      if (!Object.hasOwn(ANSWERS, b.id)) throw bad('This question is not known.');
      const at = now(), { id } = b, days = b.days ?? USUAL[id] ?? null, right = b.right ?? 'print', a = b.after ?? null, uses = (...l) => l.includes(id);
      if (days !== null && (!Number.isInteger(days) || days < 1 || days > 3650)) throw bad('Give a number of days from 1 to 3650.');
      if (!RIGHTS.includes(right)) throw bad('This is not known.');
      if (a && (typeof a !== 'object' || typeof a.u !== 'string' || typeof a.d !== 'string' || (a.c !== undefined && typeof a.c !== 'string') || (a.n !== undefined && !Number.isSafeInteger(a.n)))) throw bad('There is nothing to go on from.');
      const u = b.person && !uses('unopened') ? someone(me, b.person) : null, g = b.group && !u && uses('who', 'what', 'print', 'ending', 'stale') ? groupOf(b.group) : null, d = b.doc && !uses('unopened', 'stale', 'what') ? managed(me, b.doc) : null;
      if (id === 'who' && !d) throw bad('Choose a document.'); if (id === 'what' && !u && !g) throw bad('Choose a person or a group.');
      const about = { id, at, person: u?.name ?? null, group: g?.name ?? null, doc: d && { id: d.id, title: d.title }, ...(uses(...Object.keys(USUAL)) && { days }), ...(id === 'print' && { right }) };
      const f = { days, right, doc: d, person: u, only: u?.id, after: a, from: Number.isSafeInteger(b.from) && b.from > 0 ? b.from : null };
      if (id === 'what' && g) return { about, ...rehearse(() => { const x = onlyIn(g.id), r = ANSWERS.what(me, { ...f, users: [x], probe: true, after: a && { u: x.id, d: a.d } }, at); return { ...r, after: r.after && { u: '', d: r.after.d } }; }) };
      return { about, ...ANSWERS[id](me, { ...f, users: u ? [u] : g ? members(g.id, a) : uses('unopened', 'copies', 'changes') ? [] : everyone(a) }, at) };
    };

    return {
      can: {
        answer, search: (me, b) => { if (me.role !== 'admin') throw new Refused(403, 'admin-only', 'Only an admin can do this.'); return search(me, { person: b.person, title: b.title, kind: b.kind, from: b.from, to: b.to, before: b.before }); },
        ask(me, b) {
          const text = typed(b.text, 300, 'The question'); if (!text) return { understood: false };
          const docs = own(me) ? q('SELECT id, title FROM docs WHERE owner = ? ORDER BY created DESC LIMIT ?').all(me.id, TITLES) : q('SELECT id, title FROM docs ORDER BY created DESC LIMIT ?').all(TITLES);
          const r = understand(text, { people: knows(me).map(u => ({ name: u.name })), groups: q('SELECT name FROM groups').all(), docs }); return r ? { understood: true, ...r } : { understood: false };
        },
        /** Names to choose from, a dozen at most. */
        names(me, b) {
          const w = plain(typed(b.text, 200, 'The text') ?? ''), some = l => l.filter(x => plain(x.name).includes(w)).slice(0, 12).map(x => ({ name: x.name }));
          if (b.kind === 'person') return { names: some(knows(me)) }; if (b.kind === 'group') return { names: some(q('SELECT name FROM groups ORDER BY fold').all()) };
          if (b.kind !== 'doc') throw bad('This kind is not known.');
          const l = []; for (const d of own(me) ? q('SELECT id, title FROM docs WHERE owner = ? ORDER BY created DESC LIMIT ?').all(me.id, TITLES) : q('SELECT id, title FROM docs ORDER BY created DESC LIMIT ?').all(TITLES)) if (plain(d.title).includes(w) && l.push({ id: d.id, name: d.title }) === 12) break; return { names: l };
        },
      },
    };
  },
  routes: [
    ['POST', /^\/api\/reports\/ask$/, 'author', async ({ part, me, body }) => part.ask(me, await body())],
    ['POST', /^\/api\/reports\/answer$/, 'author', async ({ part, me, body }) => part.answer(me, await body())],
    ['POST', /^\/api\/reports\/names$/, 'author', async ({ part, me, body }) => part.names(me, await body())],
    ['POST', /^\/api\/reports\/history$/, 'admin', async ({ part, me, body }) => part.search(me, await body())],
  ],
};
