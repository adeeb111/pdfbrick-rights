/* Two people beside each other: only what is not the same, and why each has it. What one has can be given to the other: the
   groups and documents that were chosen, never more than the first one has, and never what they may do on this server. */
import { looker } from '../look.mjs';

const MOST = 300, MOST_CHOSEN = 200, SHOWN = 8, TIME = 800;

export default {
  make(core) {
    const { q, now, log, allTogether, rehearse, again, decide, bad, Refused } = core, { docsOf, something } = looker(core);
    const user = id => { const u = typeof id === 'string' && again(id); if (!u) throw new Refused(404, 'not-found', 'There is no such account.'); return u; };
    const two = (a, b) => { const l = [user(a), user(b)]; if (l[0].id === l[1].id) throw bad('Choose two different people.'); return l; };
    const groupsOf = u => q('SELECT g.id, g.name FROM members m JOIN groups g ON g.id = m.grp WHERE m.user = ? ORDER BY g.fold').all(u.id);
    const has = r => (r.no ? null : { rights: r.g.rights ? r.g.rights.split(' ') : [], until: r.g.until, offline: r.g.offline });
    const same = (x, y) => x === y || (!!x && !!y && x.until === y.until && x.offline === y.offline && x.rights.join() === y.rights.join());
    /** Which way the access comes: access by name comes before every other. */
    const why = (store, d, u) => {
      if (d.owner === u.id) return [{ kind: 'owner' }]; if (q('SELECT 1 FROM grants WHERE doc = ? AND user = ?').get(d.id, u.id)) return [{ kind: 'name' }];
      return [...q('SELECT g.name FROM group_grants x JOIN members m ON m.grp = x.grp JOIN groups g ON g.id = x.grp WHERE x.doc = ? AND m.user = ? AND x.revoked IS NULL AND (x.until IS NULL OR x.until > ?) ORDER BY g.fold').all(d.id, u.id, now()).map(g => ({ kind: 'group', name: g.name })), ...store.collections.through(d.id, u.id).map(name => ({ kind: 'collection', name }))];
    };
    /** Every document one of them may have something on, once each. */
    function* near(...who) { const seen = new Set(); for (const u of who) for (const d of docsOf(u.id)) if (!seen.has(d.id)) { seen.add(d.id); yield d; } }
    const list = (v, what) => { if (v === undefined) return []; if (!Array.isArray(v) || v.length > MOST_CHOSEN || v.some(x => typeof x !== 'string')) throw bad(`Choose at most ${MOST_CHOSEN} ${what} at once.`); return [...new Set(v)]; };

    const give = (me, store, { from, to, groups, docs }) => {
      const [a, b] = two(from, to), g = list(groups, 'groups'), l = list(docs, 'documents'), at = now(); if (!g.length && !l.length) throw bad('Nothing is chosen.');
      if (!b.active) throw new Refused(409, 'account-off', `The account of ${b.name} is off.`);
      const meanwhile = () => new Refused(409, 'changed-meanwhile', 'Something was changed meanwhile. Look at the two again.');
      return allTogether(() => {
        for (const id of g) { if (!q('SELECT 1 FROM members WHERE grp = ? AND user = ?').get(id, a.id)) throw meanwhile(); store.member(me, id, { name: b.name, on: true }); }
        for (const id of l) {
          const d = q('SELECT * FROM docs WHERE id = ?').get(id), x = d && has(decide(d, a.id, at)); if (!x || d.owner === b.id) throw meanwhile();
          /* (a group that was just given may be all it takes) */
          if (!same(x, has(decide(d, b.id, at)))) store.grant(me, d.id, { name: b.name, ...x });
        }
        log(me.name, 'gave the same access', null, `${b.name}, as ${a.name}`); return { groups: g.length, documents: l.length };
      });
    };

    return { can: {
      two(me, store, b) {
        const [a, z] = two(b.a, b.b), at = now(), end = performance.now() + TIME, docs = []; let cut = false, alike = 0;
        for (const d of near(a, z)) {
          if (performance.now() > end || docs.length >= MOST) { cut = true; break; }
          const [x, y] = [a, z].map(u => decide(d, u.id, at)), [p, r] = [has(x), has(y)]; if (!p && !r) continue; if (same(p, r)) { alike++; continue; }
          const side = (u, h, was) => (h ? { ...h, why: why(store, d, u) } : something(was) ? { not: was.no[0] } : null);
          docs.push({ id: d.id, title: d.title, a: side(a, p, x), b: side(z, r, y) });
        }
        const ga = groupsOf(a), gb = groupsOf(z), but = (l, m) => l.filter(g => !m.some(x => x.id === g.id)), who = u => ({ id: u.id, name: u.name, role: u.role, active: !!u.active });
        docs.sort((x, y) => x.title.localeCompare(y.title));
        return { a: who(a), b: who(z), groups: { a: but(ga, gb), b: but(gb, ga), both: ga.length - but(ga, gb).length }, docs, alike, cut };
      },
      /** What the second one could open afterwards that they cannot now, and what would be different on what they have. */
      look: (me, store, b) => rehearse(() => {
        const [, to] = two(b.from, b.to), at = now(), map = () => { const m = new Map(), end = performance.now() + TIME; let cut = false; for (const d of docsOf(to.id)) { if (performance.now() > end) { cut = true; break; } const h = has(decide(d, to.id, at)); if (h) m.set(d.id, { title: d.title, ...h }); } return { m, cut }; };
        const was = map(), r = give(me, store, b), is = map(), more = [...is.m].filter(([id]) => !was.m.has(id)).map(([, d]) => d.title), other = [...is.m].filter(([id, d]) => was.m.has(id) && !same(d, was.m.get(id))).map(([, d]) => d.title), short = l => l.sort((x, y) => x.localeCompare(y)).slice(0, SHOWN);
        return { groups: r.groups, opens: more.length, titles: short(more), changed: other.length, others: short(other), lost: [...was.m.keys()].filter(id => !is.m.has(id)).length, cut: was.cut || is.cut };
      }),
      give,
    } };
  },
  routes: [
    ['POST', /^\/api\/compare$/, 'admin', async ({ store, part, me, body }) => part.two(me, store, await body())],
    ['POST', /^\/api\/compare\/look$/, 'admin', async ({ store, part, me, body }) => part.look(me, store, await body())],
    ['POST', /^\/api\/compare\/give$/, 'admin', async ({ store, part, me, body }) => part.give(me, store, await body())],
  ],
};
