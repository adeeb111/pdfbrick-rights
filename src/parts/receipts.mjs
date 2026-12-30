/* "Please confirm you read it": a document's owner asks its readers to say so. Reading never waits for it. Asking again
   makes a new version of the question, which everyone can confirm once more. */
const AT_ONCE = 500;

export default {
  tables: `CREATE TABLE IF NOT EXISTS receipts_docs (doc TEXT PRIMARY KEY REFERENCES docs(id) ON DELETE CASCADE, version INTEGER NOT NULL, since INTEGER NOT NULL, active INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS receipts_done (doc TEXT NOT NULL REFERENCES docs(id) ON DELETE CASCADE, version INTEGER NOT NULL, user TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, at INTEGER NOT NULL, PRIMARY KEY (doc, version, user));`,

  make({ q, now, log, together, managed, decide, bad, Refused }) {
    const asked = id => q('SELECT version, since, active FROM receipts_docs WHERE doc = ?').get(id);
    const done = (id, version, user) => q('SELECT at FROM receipts_done WHERE doc = ? AND version = ? AND user = ?').get(id, version, user)?.at ?? null;
    /* (whoever may not open it hears the same as when opening it) */
    const readable = (me, id) => { const d = q('SELECT * FROM docs WHERE id = ?').get(id), { no } = decide(d, me.id, now()); if (no) throw new Refused(403, no[0], no[1], undefined, no[2]); return d; };

    return { can: {
      /** What a reader is asked. The owner asks, so is not asked. */
      question(me, id) { const d = readable(me, id), a = asked(d.id); return a?.active && d.owner !== me.id ? { on: true, version: a.version, at: done(d.id, a.version, me.id) } : { on: false }; },
      confirm(me, id, version) {
        return together(() => {
          const d = readable(me, id), a = asked(d.id);
          if (!a?.active || d.owner === me.id) throw new Refused(409, 'not-asked', 'Nobody asks for this any more.');
          if (version !== a.version) throw new Refused(409, 'changed-meanwhile', 'You were asked again meanwhile. Please press it once more.');
          if (q('INSERT OR IGNORE INTO receipts_done (doc, version, user, at) VALUES (?, ?, ?, ?)').run(d.id, a.version, me.id, now()).changes) log(me.name, 'confirmed reading', d.id);
          return { at: done(d.id, a.version, me.id) };
        });
      },
      state(me, id) { const a = asked(managed(me, id).id); return { on: !!a?.active, since: a?.since ?? null }; },
      /** On or off; off and on again keeps what was confirmed. `again`: everyone is asked anew. */
      change(me, id, { on, again }) {
        if (again === undefined ? typeof on !== 'boolean' : again !== true || on !== undefined) throw bad('On or off is needed.');
        together(() => {
          const d = managed(me, id), a = asked(d.id);
          if (again) {
            if (!a?.active) throw new Refused(409, 'not-asked', 'Switch it on first.');
            q('UPDATE receipts_docs SET version = version + 1, since = ? WHERE doc = ?').run(now(), d.id); log(me.name, 'asked again to confirm reading', d.id); return;
          }
          if (!!a?.active === on) return;
          q('INSERT INTO receipts_docs (doc, version, since, active) VALUES (?, 1, ?, ?) ON CONFLICT (doc) DO UPDATE SET active = excluded.active').run(d.id, now(), on ? 1 : 0);
          log(me.name, on ? 'asked to confirm reading' : 'no longer asked to confirm reading', d.id);
        });
      },
      /** Who may open it now, and when they confirmed. Access can come from a name, a group or a part, so every account is
       *  asked about, a part of them at a time: `next` is where to go on. `gone`: confirmed, and can no longer open it. */
      people(me, id, after) {
        const d = managed(me, id), a = asked(d.id), at = now(), rows = q(`SELECT id, name, active FROM users WHERE id > ? ORDER BY id LIMIT ${AT_ONCE + 1}`).all(String(after ?? '')), some = rows.slice(0, AT_ONCE);
        if (!a?.active) return { people: [], next: null };
        return { next: rows.length > AT_ONCE ? some.at(-1).id : null, people: some.filter(u => u.id !== d.owner).flatMap(u => {
          const when = done(d.id, a.version, u.id), may = !!u.active && !!decide(d, u.id, at).g;
          return may ? [{ name: u.name, at: when }] : when ? [{ name: u.name, at: when, gone: true }] : [];
        }) };
      },
    } };
  },

  routes: [
    ['GET', /^\/api\/receipts\/([\w-]{36})\/question$/, 'any', async ({ part, me, m }) => part.question(me, m[1])],
    ['POST', /^\/api\/receipts\/([\w-]{36})\/confirm$/, 'any', async ({ part, me, m, body }) => part.confirm(me, m[1], (await body()).version)],
    ['GET', /^\/api\/receipts\/([\w-]{36})$/, 'author', async ({ part, me, m }) => part.state(me, m[1])],
    ['POST', /^\/api\/receipts\/([\w-]{36})$/, 'author', async ({ part, me, m, body }) => part.change(me, m[1], await body())],
    ['GET', /^\/api\/receipts\/([\w-]{36})\/people$/, 'author', async ({ part, me, m, query }) => part.people(me, m[1], query.get('after'))],
  ],
};
