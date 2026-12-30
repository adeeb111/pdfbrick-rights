/* What a new person starts with: the groups of someone who is here already, or of a saved profile such as "Teacher". Only
   groups, and never the right to manage this server: a profile cannot hold it, and that someone manages is not copied. */
import { randomUUID } from 'node:crypto';

const MOST = 100, MOST_GROUPS = 100;

export default {
  tables: `CREATE TABLE IF NOT EXISTS profiles_all (id TEXT PRIMARY KEY, name TEXT NOT NULL, fold TEXT NOT NULL UNIQUE, role TEXT NOT NULL CHECK (role IN ('reader', 'author')), created INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS profiles_groups (profile TEXT NOT NULL REFERENCES profiles_all(id) ON DELETE CASCADE, grp TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE, PRIMARY KEY (profile, grp));`,
  make({ q, now, log, together, allTogether, person, cleanName, folded, bad, Refused }) {
    const one = id => { const p = q('SELECT * FROM profiles_all WHERE id = ?').get(String(id)); if (!p) throw new Refused(404, 'not-found', 'There is no such profile.'); return p; };
    const groups = id => q('SELECT g.id, g.name FROM profiles_groups x JOIN groups g ON g.id = x.grp WHERE x.profile = ? ORDER BY g.fold').all(id);
    return { can: {
      all: () => ({ profiles: q('SELECT id, name, role FROM profiles_all ORDER BY fold').all().map(p => ({ ...p, groups: groups(p.id) })) }),
      /** With `id` it is changed, without one it is new. */
      save(me, { id, name, role = 'reader', groups: list = [] }) {
        const n = cleanName(name); if (!['reader', 'author'].includes(role)) throw bad('A profile is for someone who reads or shares.');
        if (!Array.isArray(list) || list.length > MOST_GROUPS || list.some(g => typeof g !== 'string')) throw bad(`Choose at most ${MOST_GROUPS} groups.`);
        return together(() => {
          const was = id === undefined ? null : one(id), as = was?.id ?? randomUUID();
          if (q('SELECT 1 FROM profiles_all WHERE fold = ? AND id <> ?').get(folded(n), as)) throw new Refused(409, 'name-taken', 'There is already a profile with this name.');
          if (!was && q('SELECT count(*) AS n FROM profiles_all').get().n >= MOST) throw new Refused(409, 'too-many', `There are ${MOST} profiles. Remove one first.`);
          q('INSERT INTO profiles_all (id, name, fold, role, created) VALUES (?, ?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET name = excluded.name, fold = excluded.fold, role = excluded.role').run(as, n, folded(n), role, now());
          q('DELETE FROM profiles_groups WHERE profile = ?').run(as);
          for (const g of new Set(list)) { if (!q('SELECT 1 FROM groups WHERE id = ?').get(g)) throw new Refused(404, 'no-group', 'There is no such group.'); q('INSERT INTO profiles_groups (profile, grp) VALUES (?, ?)').run(as, g); }
          log(me.name, 'profile saved', null, `${n}: ${groups(as).map(g => g.name).join(', ') || 'no group'}`); return { id: as };
        });
      },
      remove(me, id) { together(() => { const p = one(id); q('DELETE FROM profiles_all WHERE id = ?').run(p.id); log(me.name, 'profile removed', null, p.name); }); },
      /** Puts someone in the groups of a profile, or in those of the person they are to be `like`. */
      use(me, store, { name, profile, like }) {
        const u = person(name); if (!u?.active) throw new Refused(404, 'no-person', 'There is no such account.');
        const as = like === undefined ? null : person(like); if (like !== undefined && !as) throw new Refused(404, 'no-person', 'There is no such account.'); if (!as && profile === undefined) throw bad('Nothing is chosen.');
        const l = as ? q('SELECT g.id, g.name FROM members m JOIN groups g ON g.id = m.grp WHERE m.user = ? ORDER BY g.fold').all(as.id) : groups(one(profile).id);
        allTogether(() => { for (const g of l) store.member(me, g.id, { name: u.name, on: true }); }); return { groups: l.map(g => g.name) };
      },
    } };
  },
  routes: [
    ['GET', /^\/api\/profiles$/, 'admin', ({ part }) => part.all()],
    ['POST', /^\/api\/profiles$/, 'admin', async ({ part, me, body }) => part.save(me, await body())],
    ['DELETE', /^\/api\/profiles\/([\w-]{36})$/, 'admin', ({ part, me, m }) => part.remove(me, m[1])],
    ['POST', /^\/api\/profiles\/use$/, 'admin', async ({ store, part, me, body }) => part.use(me, store, await body())],
  ],
};
