/* Adding many people from a list. The list is read in the browser and comes in small batches, because scrambling a password
   takes 64 MB and a moment. Passwords are made in the browser and shown there once; here they are only ever scrambled.
   Someone made in a batch stays noted until the browser has shown their password: a batch sent again makes nobody twice,
   and a list begun again after the page was closed gives them a new password in place of one nobody ever saw. */

/** People in one list, and in one batch. */
export const MOST_PEOPLE = 500, BATCH = 5;
const WORDS = { '': 'reader', reader: 'reader', read: 'reader', reads: 'reader', author: 'author', share: 'author', shares: 'author', admin: 'admin', manage: 'admin', manages: 'admin' };
const HOUR = 3_600_000;

function make({ q, now, log, together, person, again, cleanName, newName, folded, bad, Refused }) {
  let working = false;
  /** Those of these accounts whose password nobody has seen: noted, with the password they were made with, and never signed in. */
  const unseen = me => {
    const all = q('SELECT r.user, r.run, r.at, r.by FROM roster_made r JOIN users u ON u.id = r.user WHERE u.active = 1 AND u.sso IS NULL AND substr(u.hash, 1, 24) = r.mark').all(); if (!all.length) return new Map();
    const signed = new Set(q("SELECT DISTINCT who FROM log WHERE at >= ? AND what LIKE 'signed in%'").all(Math.min(...all.map(r => r.at))).map(l => l.who));
    /* (another admin may be adding them this very moment) */
    return new Map(all.filter(r => !signed.has(again(r.user).name)).map(r => [r.user, { run: r.run, open: r.by === me.id || r.at < now() - HOUR }]));
  };
  const note = (me, run, id) => { q('INSERT INTO roster_made (user, run, by, mark, at) SELECT id, ?, ?, substr(hash, 1, 24), ? FROM users WHERE id = ? ON CONFLICT (user) DO UPDATE SET run = excluded.run, by = excluded.by, mark = excluded.mark, at = excluded.at').run(run, me.id, now(), id); };
  const groupNamed = n => q('SELECT * FROM groups WHERE fold = ? ORDER BY name = ? COLLATE BINARY DESC').get(folded(n), n);
  const groupName = g => { if (g === undefined || g === null || g === '') return ''; try { return cleanName(g); } catch { throw bad('The group needs a name of 1 to 80 letters.'); } };
  const checkRun = run => { if (typeof run !== 'string' || !/^[\w-]{16,64}$/.test(run)) throw bad('That is not what this needs.'); return run; };
  /* (scrambling takes a moment: whether the one who asks may still do this is asked again after it) */
  const stillAdmin = me => () => { if (!q("SELECT 1 FROM sessions s JOIN users u ON u.id = s.user WHERE s.token = ? AND s.expires > ? AND u.active = 1 AND u.role = 'admin'").get(me.session, now())) throw new Refused(401, 'sign-in', 'Sign in first.'); };

  return { can: {
    /** Line by line, what would happen. Changes nothing. */
    check(me, { people }) {
      if (!Array.isArray(people) || !people.length) throw bad('There is nobody in this list.');
      if (people.length > MOST_PEOPLE) throw bad(`This list has ${people.length} people. At most ${MOST_PEOPLE} at once: split it.`);
      const seen = new Map(), lost = unseen(me), fresh = new Map();
      const rows = people.map((p, i) => {
        const line = Number.isSafeInteger(p?.line) ? p.line : i + 1, wrong = why => ({ line, name: typeof p?.name === 'string' ? p.name.slice(0, 80) : '', state: 'wrong', why });
        if (typeof p?.name !== 'string' || !p.name.trim()) return wrong('There is no name.');
        let u, name, group;
        try { u = person(p.name); name = u?.name ?? newName(p.name); group = groupName(p.group); } catch (e) { if (e instanceof Refused) return wrong(e.message); throw e; }
        const role = WORDS[String(p.role ?? '').trim().toLowerCase()]; if (!role) return wrong(`"${String(p.role).slice(0, 40)}" is not a role. Write reader, author or admin.`);
        const before = seen.get(folded(name)); if (before) return wrong(`The same name as line ${before}. If they are two people, write the names apart.`);
        seen.set(folded(name), line);
        const g = group && groupNamed(group); if (group && !g && !fresh.has(folded(group))) fresh.set(folded(group), group);
        return { line, name, group: group ? g?.name ?? fresh.get(folded(group)) : '', role: u?.role ?? role, state: !u ? 'new' : lost.get(u.id)?.open ? 'again' : 'there', ...(u && !u.active && { off: true }), ...(u && g && q('SELECT 1 FROM members WHERE grp = ? AND user = ?').get(g.id, u.id) && { in: true }) };
      });
      return { rows, groups: [...fresh.values()] };
    },
    /** A few people: `{ run, trusted, people: [{ name, password, role, group, join }] }`. `run` is the same for all batches of one
     *  list. `trusted`: the admin ticked that some may do more than read. `join`: someone who is here already goes in the group too. */
    async add(store, me, { run, trusted = false, people }) {
      checkRun(run); if (typeof trusted !== 'boolean') throw bad('On or off is needed.');
      if (!Array.isArray(people) || !people.length || people.length > BATCH) throw bad(`1 to ${BATCH} people at once.`);
      /* (all of it is looked at before anyone is added) */
      const list = people.map(p => {
        const role = p?.role ?? 'reader'; if (!['reader', 'author', 'admin'].includes(role)) throw bad('The role is not known.');
        if (role !== 'reader' && !trusted) throw bad('Say first that some of them may do more than read.');
        if (p.password !== undefined && (typeof p.password !== 'string' || p.password.length < 10 || p.password.length > 200)) throw bad('The password needs 10 to 200 letters.');
        return { name: person(p.name)?.name ?? newName(p.name), role, password: p.password, group: groupName(p.group), join: p.join === true };
      });
      if (new Set(list.map(p => folded(p.name))).size !== list.length) throw bad('A name is there twice.');
      if (working) throw new Refused(503, 'busy', 'Another list is being added. Try again in a moment.');
      working = true;
      const still = stillAdmin(me), done = [], joined = new Map();
      try {
        const lost = unseen(me);
        for (const p of list) {
          let u = person(p.name), state = 'there'; const was = u && lost.get(u.id);
          if (was?.run === run) state = 'made';
          else if (was?.open && p.password) { await store.changeUser(me, u.id, { password: p.password }, still); note(me, run, u.id); state = 'made'; }
          else if (!u) {
            if (!p.password) throw bad('A password is needed.');
            try { await store.addUser(me.name, p, still); state = 'made'; } catch (e) { if (e.code !== 'name-taken') throw e; }
            u = person(p.name); if (state === 'made') note(me, run, u.id);
          }
          if (p.group && (state === 'made' || p.join)) together(() => {
            const g = groupNamed(p.group) ?? groupNamed(store.addGroup(me, p.group).name);
            if (q('INSERT OR IGNORE INTO members (grp, user) VALUES (?, ?)').run(g.id, u.id).changes) joined.set(g.name, [...(joined.get(g.name) ?? []), u.name]);
          });
          done.push({ name: u.name, state });
        }
      } finally { working = false; for (const [g, names] of joined) log(me.name, 'put in a group', null, `${names.join(', ')}: ${g}`); }
      return { done };
    },
    /** The passwords of this list are on the screen now. */
    shown(me, { run }) { q('DELETE FROM roster_made WHERE run = ? AND by = ?').run(checkRun(run), me.id); },
  } };
}

export default {
  tables: 'CREATE TABLE IF NOT EXISTS roster_made (user TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, run TEXT NOT NULL, by TEXT NOT NULL, mark TEXT NOT NULL, at INTEGER NOT NULL);',
  make,
  routes: [
    /* (500 names of 80 letters in any alphabet are more than the usual limit) */
    ['POST', /^\/api\/roster\/check$/, 'admin', async ({ part, me, body }) => part.check(me, await body()), { most: 1024 * 1024 }],
    ['POST', /^\/api\/roster\/add$/, 'admin', async ({ store, part, me, body }) => part.add(store, me, await body())],
    ['POST', /^\/api\/roster\/shown$/, 'admin', async ({ part, me, body }) => part.shown(me, await body())],
  ],
};
