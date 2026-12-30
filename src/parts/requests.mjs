/* Asking for access. Someone who was refused asks with the document's number; its owner or an admin says yes or no. Whether
   a number exists is never told: a question about an unknown one is kept, counted, shown as waiting and forgotten the same
   way as any other. */
const DAY = 86_400_000, KEPT = 30 * DAY, MOST_OPEN = 20, MOST_A_DAY = 60, AT_ONCE = 50, EARLIER = 10;
/* (these end by themselves or for everyone at once: asking the owner would not help) */
const LATER = ['lockdown', 'paused', 'not-yet'];

export default {
  /* (`doc` points to nothing on purpose: an unknown number is kept too. A question taken back never gives its number to another one.) */
  tables: `CREATE TABLE IF NOT EXISTS requests_asks (id INTEGER PRIMARY KEY AUTOINCREMENT, doc TEXT NOT NULL, user TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, message TEXT NOT NULL, at INTEGER NOT NULL, state TEXT NOT NULL DEFAULT 'open', answered INTEGER, by TEXT, word TEXT);
    CREATE UNIQUE INDEX IF NOT EXISTS requests_one ON requests_asks (user, doc) WHERE state = 'open';
    CREATE INDEX IF NOT EXISTS requests_user ON requests_asks (user, id); CREATE INDEX IF NOT EXISTS requests_doc ON requests_asks (doc, id); CREATE INDEX IF NOT EXISTS requests_open ON requests_asks (state, id);
    CREATE TABLE IF NOT EXISTS requests_days (user TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, since INTEGER NOT NULL, n INTEGER NOT NULL);`,

  make({ q, now, log, together, again, managed, setGrant, decide, bad, Refused }) {
    const docOf = id => q('SELECT * FROM docs WHERE id = ?').get(id), fresh = () => now() - KEPT;
    const text = (v, most, what) => {
      if (v === undefined || v === null) return '';
      if (typeof v !== 'string') throw bad(`${what} is not right.`);
      const t = v.toWellFormed().replace(/[\s\p{Cc}]+/gu, ' ').replace(/[\u202A-\u202E\u2066-\u2069]/g, '').trim();
      if (t.length > most) throw bad(`${what} can have ${most} letters at most.`);
      return t;
    };
    /** Those still open. Someone who got access another way meanwhile has their answer. */
    const settle = rows => rows.filter(r => {
      if (!decide(docOf(r.doc), r.user, now()).g) return true;
      q("UPDATE requests_asks SET state = 'yes', answered = ? WHERE id = ? AND state = 'open'").run(now(), r.id); return false;
    });
    /* (what this person may answer: their own documents, or all of them for an admin) */
    const mineToAnswer = me => me.role === 'admin' ? ['', []] : ['AND d.owner = ?', [me.id]];
    const openFor = (me, after, most) => { const [and, args] = mineToAnswer(me); return q(`SELECT r.id, r.doc, r.user, r.message, r.at, d.title, u.name FROM requests_asks r JOIN docs d ON d.id = r.doc JOIN users u ON u.id = r.user AND u.active = 1 WHERE r.state = 'open' AND r.at > ? AND r.id > ? ${and} ORDER BY r.id LIMIT ?`).all(fresh(), after, ...args, most); };

    return { can: {
      ask(me, { doc, message }) {
        if (typeof doc !== 'string' || !/^[0-9a-f-]{36}$/.test(doc)) throw bad('This is not the number of a document.');
        const words = text(message, 300, 'The message');
        together(() => {
          const d = docOf(doc), r = decide(d, me.id, now()), at = now();
          /* (both are only ever said to someone who was given access) */
          if (r.g) throw new Refused(409, 'open-already', 'You can open it already.');
          if (LATER.includes(r.no[2])) throw new Refused(409, r.no[0], r.no[1], undefined, r.no[2]);
          q("DELETE FROM requests_asks WHERE state = 'open' AND at <= ?").run(fresh());
          const s = q('SELECT since, n FROM requests_days WHERE user = ?').get(me.id), going = s && s.since + DAY > at;
          if (going && s.n >= MOST_A_DAY) throw new Refused(429, 'wait', 'That is a lot of questions for one day. Ask again tomorrow.');
          const open = settle(q("SELECT id, doc, user FROM requests_asks WHERE user = ? AND state = 'open'").all(me.id)), same = open.find(x => x.doc === doc);
          if (!same && open.length >= MOST_OPEN) throw new Refused(429, 'wait', `${MOST_OPEN} of your questions are still waiting. Take one back, or wait for an answer.`);
          q('INSERT INTO requests_days (user, since, n) VALUES (?, ?, 1) ON CONFLICT (user) DO UPDATE SET since = excluded.since, n = ?').run(me.id, going ? s.since : at, going ? s.n + 1 : 1);
          if (same) q('UPDATE requests_asks SET message = ?, at = ? WHERE id = ?').run(words, at, same.id);
          else q('INSERT INTO requests_asks (doc, user, message, at) VALUES (?, ?, ?, ?)').run(doc, me.id, words, at);
          q("DELETE FROM requests_asks WHERE user = ? AND doc = ? AND state <> 'open' AND id NOT IN (SELECT id FROM requests_asks WHERE user = ? AND doc = ? AND state <> 'open' ORDER BY id DESC LIMIT ?)").run(me.id, doc, me.id, doc, EARLIER);
          log(me.name, 'asked for access', d?.id ?? null);
        });
        return { said: 'Your question was sent, if this document is here.' };
      },
      /** One's own questions, the newest for each document. A title only for what this person can open now. */
      mine(me, doc) {
        settle(q("SELECT id, doc, user FROM requests_asks WHERE user = ? AND state = 'open'").all(me.id));
        const rows = q(`SELECT id, doc, message, at, state, answered, word FROM requests_asks WHERE user = ? AND (? IS NULL OR doc = ?) AND ((state = 'open' AND at > ?) OR answered > ?) ORDER BY id DESC LIMIT ${AT_ONCE}`).all(me.id, doc, doc, fresh(), fresh()), seen = new Set();
        return { asks: rows.filter(r => !seen.has(r.doc) && seen.add(r.doc)).map(r => { const d = docOf(r.doc), can = !!decide(d, me.id, now()).g; return { ...r, can, ...(can && { title: d.title }) }; }) };
      },
      takeBack(me, id) { if (!q("DELETE FROM requests_asks WHERE id = ? AND user = ? AND state = 'open'").run(Number(id), me.id).changes) throw new Refused(404, 'not-found', 'This question is not waiting any more.'); },
      waiting(me) {
        settle(openFor(me, 0, 1000)); const [and, args] = mineToAnswer(me);
        return { n: q(`SELECT count(*) AS n FROM requests_asks r JOIN docs d ON d.id = r.doc JOIN users u ON u.id = r.user AND u.active = 1 WHERE r.state = 'open' AND r.at > ? ${and}`).get(fresh(), ...args).n };
      },
      /** The oldest first. `next`: where to go on, or null at the end. */
      list(me, after) {
        const from = after === null ? 0 : Number(after); if (!Number.isSafeInteger(from) || from < 0) throw bad('There is nothing to go on from.');
        const rows = openFor(me, from, AT_ONCE + 1), some = rows.slice(0, AT_ONCE);
        return { next: rows.length > AT_ONCE ? some.at(-1).id : null, asks: settle(some).map(({ user, ...r }) => ({ ...r, before: q("SELECT state, answered, by, word FROM requests_asks WHERE user = ? AND doc = ? AND state <> 'open' ORDER BY id DESC LIMIT ?").all(user, r.doc, EARLIER) })) };
      },
      answer(me, id, { yes, word }) {
        if (typeof yes !== 'boolean') throw bad('Yes or no is needed.');
        const say = text(word, 200, 'The answer');
        together(() => {
          const r = q('SELECT * FROM requests_asks WHERE id = ?').get(Number(id)), d = managed(me, r?.doc ?? '');
          if (r.state !== 'open' || r.at <= fresh()) throw new Refused(409, 'changed-meanwhile', 'This question is not waiting any more.');
          const u = again(r.user), had = !!decide(d, u.id, now()).g;
          /* (access they got meanwhile stays as it is: it may be more than reading) */
          if (yes && !had) {
            if (d.revoked) throw new Refused(409, 'closed', 'This document is closed to everyone. Open it again first.');
            if (setGrant(d.id, { name: u.name, rights: [] }).id !== u.id) throw new Refused(409, 'changed-meanwhile', 'The account was changed meanwhile.');
            /* (no yes that would not be true: something else on this document still keeps them out) */
            const { no } = decide(d, u.id, now()); if (no && !LATER.includes(no[2])) throw new Refused(409, 'still-closed', 'They still could not open it. Look at the page of the document first.');
            log(me.name, 'access given', d.id, `${u.name}: read`);
          }
          if (!yes) log(me.name, 'said no to a question', d.id, u.name);
          q('UPDATE requests_asks SET state = ?, answered = ?, by = ?, word = ? WHERE id = ?').run(yes ? 'yes' : 'no', now(), me.name, say || null, r.id);
        });
      },
    } };
  },

  routes: [
    ['POST', /^\/api\/requests$/, 'any', async ({ part, me, body }) => part.ask(me, await body()), { most: 8192 }],
    ['GET', /^\/api\/requests\/mine$/, 'any', async ({ part, me, query }) => part.mine(me, query.get('doc'))],
    ['DELETE', /^\/api\/requests\/(\d{1,15})$/, 'any', async ({ part, me, m }) => part.takeBack(me, m[1])],
    ['GET', /^\/api\/requests$/, 'author', async ({ part, me, query }) => part.list(me, query.get('after'))],
    ['GET', /^\/api\/requests\/waiting$/, 'author', async ({ part, me }) => part.waiting(me)],
    ['POST', /^\/api\/requests\/(\d{1,15})\/answer$/, 'author', async ({ part, me, m, body }) => part.answer(me, m[1], await body()), { most: 8192 }],
  ],
};
