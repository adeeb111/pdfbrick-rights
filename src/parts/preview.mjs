/* "What will happen": before access is taken away, who and what it touches. The change is really made, looked at and undone
   (`rehearse`), so it is right for every way of having access, also for ways this part knows nothing of. */
import { looker } from '../look.mjs';

/** The most questions to `decide` in one preview, and the most time for each of its three steps: everyone else waits meanwhile. */
export const MOST = 40_000;
const TIME = 800;
const SHOWN = 8;

export default {
  tables: `CREATE TABLE IF NOT EXISTS preview_copies (user TEXT NOT NULL, doc TEXT NOT NULL, device TEXT NOT NULL, label TEXT NOT NULL, until INTEGER NOT NULL, PRIMARY KEY (user, doc, device));
    CREATE INDEX IF NOT EXISTS preview_copies_until ON preview_copies (until);
    CREATE INDEX IF NOT EXISTS preview_grants_user ON grants (user);
    CREATE INDEX IF NOT EXISTS preview_log_who ON log (who, id);`,
  make(core) {
    const { q, now, log, together, rehearse, again, person, groupOf, managed, cleanName, decide, forget, bad, Refused } = core;
    const { docsOf, something, onlyIn, copiesOf } = looker(core);
    const admin = me => { if (me.role !== 'admin') throw new Refused(403, 'admin-only', 'Only an admin can do this.'); };
    const user = id => { const u = typeof id === 'string' && again(id); if (!u) throw new Refused(404, 'not-found', 'There is no such account.'); return u; };
    const group = id => { const g = typeof id === 'string' && q('SELECT * FROM groups WHERE id = ?').get(id); if (!g) throw new Refused(404, 'no-group', 'There is no such group.'); return g; };
    const members = grp => q('SELECT u.* FROM members m JOIN users u ON u.id = m.user WHERE m.grp = ? ORDER BY u.fold').all(grp);

    /** Everything a person may open is taken away: out of every group, what the parts gave them, and each document by name. */
    const sweep = (me, u) => {
      const at = now(), near = [], had = new Set();
      for (const d of docsOf(u.id)) { const r = decide(d, u.id, at); if (something(r)) near.push(d); if (!r.no) had.add(d.id); }
      const groups = q('SELECT g.name FROM members m JOIN groups g ON g.id = m.grp WHERE m.user = ? ORDER BY g.name').all(u.id);
      q('DELETE FROM members WHERE user = ?').run(u.id); forget(me, u.id);
      q('UPDATE grants SET revoked = ? WHERE user = ? AND revoked IS NULL').run(at, u.id);
      /* (whatever is left, from a way nobody told us of: taken away by name comes before every other way) */
      for (const d of near) if (something(decide(d, u.id, at)) && !q('SELECT 1 FROM grants WHERE doc = ? AND user = ?').get(d.id, u.id)) q("INSERT INTO grants (doc, user, rights, until, offline, revoked) VALUES (?, ?, '', NULL, 0, ?)").run(d.id, u.id, at);
      for (const g of groups) log(me.name, 'taken out of a group', null, `${u.name}: ${g.name}`);
      for (const id of had) log(me.name, 'access taken away', id, u.name);
      log(me.name, 'removed from everything', null, u.name);
      return { documents: had.size, groups: groups.length };
    };

    /** The change, whom it can touch and on which documents. */
    const plan = (me, store, b) => {
      const at = now();
      if (b.what === 'off' || b.what === 'everything') {
        admin(me); const u = user(b.user), off = b.what === 'off';
        if (off && u.role === 'admin' && u.active && q("SELECT count(*) AS n FROM users WHERE role = 'admin' AND active = 1").get().n < 2) throw new Refused(409, 'last-admin', 'This is the last admin. Make someone else an admin first.');
        if (!off && u.id === me.id) throw bad('You cannot remove yourself from everything.');
        /* (written here and not through changeUser: that one may wait, and a rehearsal must not) */
        return { *pairs() { for (const d of docsOf(u.id)) yield [u, d]; }, change: off ? () => q('UPDATE users SET active = 0 WHERE id = ?').run(u.id) : () => sweep(me, u),
          note: { owns: q('SELECT count(*) AS n FROM docs WHERE owner = ?').get(u.id).n, admin: u.role === 'admin' && !!u.active } };
      }
      if (b.what === 'leave' || b.what === 'group') {
        admin(me); const g = group(b.group), u = b.what === 'leave' ? person(cleanName(b.name)) : null;
        if (b.what === 'leave' && !u) throw new Refused(404, 'no-person', 'There is no such account.');
        return { *pairs() {
          const { id } = onlyIn(g.id), who = members(g.id).filter(m => m.id !== id && (!u || m.id === u.id));
          for (const d of docsOf(id)) { yield null; if (!decide(d, id, at).no) for (const m of who) yield [m, d]; }
        }, change: () => (u ? store.member(me, g.id, { name: u.name, on: false }) : store.removeGroup(me, g.id)) };
      }
      if (b.what === 'take') {
        const d = managed(me, b.doc), g = b.group === true ? groupOf(b.name) : null, u = g ? null : person(b.name);
        if (!g && !u) throw new Refused(404, 'no-person', 'This person has no access to take away.');
        return { *pairs() { for (const m of g ? members(g.id) : [u]) yield [m, d]; }, change: () => store.revoke(me, d.id, g ? { group: g.name } : { name: u.name }) };
      }
      if (b.what === 'close') {
        const d = managed(me, b.doc);
        return { *pairs() { let after = ''; for (;;) { const l = q('SELECT * FROM users WHERE active = 1 AND id > ? ORDER BY id LIMIT 500').all(after); for (const u of l) yield [u, d]; if (l.length < 500) return; after = l.at(-1).id; } }, change: () => store.revokeDoc(me, d.id, true) };
      }
      throw bad('This change is not known.');
    };

    const look = (me, store, b, most = MOST) => rehearse(() => {
      const at = now(), { pairs, change, note = {} } = plan(me, store, b), owner = me.role === 'admin' ? undefined : me.id;
      /* (whose account is off opens nothing, but has access that could still be taken away) */
      const opens = (d, u) => (u.active || b.what === 'everything') && !decide(d, u.id, at).no;
      let left = most, cut = false, end = performance.now() + TIME; const can = [], over = () => left-- <= 0 || performance.now() > end;
      for (const p of pairs()) { if (over()) { cut = true; break; } if (p && opens(p[1], p[0])) can.push(p); }
      change(); end = performance.now() + TIME;
      const lose = new Map(), keep = new Map(), documents = new Set(), devices = new Map(), copies = new Map(), seen = new Set(), fresh = new Map();
      /* (both read again: the change may have been made to either) */
      const nowIs = (x, sql) => { let y = fresh.get(x.id); if (!y) fresh.set(x.id, y = q(sql).get(x.id)); return y; };
      for (const [wasU, wasD] of can) {
        if (performance.now() > end) { cut = true; break; } seen.add(wasU.id);
        const u = nowIs(wasU, 'SELECT * FROM users WHERE id = ?'), d = nowIs(wasD, 'SELECT * FROM docs WHERE id = ?');
        const to = opens(d, u) ? keep : lose, x = to.get(u.id) ?? { u, n: 0 }; x.n++; to.set(u.id, x);
        if (to === keep) continue;
        documents.add(d.id);
        if (!copies.has(u.id)) copies.set(u.id, copiesOf(u));
        for (const c of copies.get(u.id).get(d.id) ?? []) { const k = `${u.id} ${c.device}`, o = devices.get(k); if (!o || o.until < c.until) devices.set(k, { name: u.name, label: c.label, until: c.until }); }
      }
      /* (is there anything else they can still open? An author is told only of their own documents) */
      let all = 0, allCut = false; end = performance.now() + TIME;
      for (const x of lose.values()) {
        x.all = true;
        if (b.what === 'everything' || !x.u.active) { all++; continue; }
        if (keep.has(x.u.id)) { x.all = false; continue; }
        for (const d of docsOf(x.u.id, { owner })) { if (over()) { allCut = true; x.all = null; break; } if (opens(d, x.u)) { x.all = false; break; } }
        if (x.all) all++; if (allCut) break;
      }
      const still = [...keep.values()].filter(x => !lose.has(x.u.id)), out = [...devices.values()].sort((a, c) => c.until - a.until), show = l => l.slice(0, SHOWN).map(x => ({ name: x.u.name, documents: x.n, ...(x.all !== undefined && { all: x.all }) }));
      return { before: seen.size, people: lose.size, documents: documents.size, all, keep: still.length, cut, allCut, mine: !!owner,
        lose: show([...lose.values()]), keeps: show(still), devices: out.length, until: out[0]?.until ?? null, on: out.slice(0, SHOWN), ...note };
    });

    return {
      can: {
        look,
        remove(me, id) { admin(me); const u = user(id); if (u.id === me.id) throw bad('You cannot remove yourself from everything.'); return together(() => sweep(me, u)); },
      },
      given({ d, me, device, licence, at }) {
        if (!licence.offlineUntil) return;
        q('DELETE FROM preview_copies WHERE until <= ?').run(at);
        /* (an earlier copy that lasts longer may still be there) */
        q('INSERT INTO preview_copies (user, doc, device, label, until) VALUES (?, ?, ?, ?, ?) ON CONFLICT (user, doc, device) DO UPDATE SET label = excluded.label, until = max(until, excluded.until)').run(me.id, d.id, device.id, device.label, licence.offlineUntil);
      },
    };
  },
  routes: [
    ['POST', /^\/api\/preview$/, 'author', async ({ store, part, me, body }) => part.look(me, store, await body())],
    ['POST', /^\/api\/preview\/remove$/, 'admin', async ({ part, me, body }) => part.remove(me, (await body()).user)],
  ],
};
