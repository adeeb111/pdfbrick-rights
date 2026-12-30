/* What "What will happen" and "Answers" share: which documents to look at, and which copies may still be out there. Who may
   open what is never worked out here: that is asked of `decide`. */
import { randomUUID } from 'node:crypto';

const OFFLINE = ', may be read offline', MONTH = 30 * 86_400_000;

export function looker({ q, decide, reach, now, folded, meta, setMeta }) {
  /* (from when on the end of every copy is written down; before that only that there was one) */
  if (!meta('copies-since')) setMeta('copies-since', now());
  const since = Number(meta('copies-since'));
  /** The documents this person may have something on, by id, after `after`. `owner`: only the ones of this author. */
  function* docsOf(user, { owner, after = '' } = {}) {
    const near = reach(user);
    if (near) { for (const id of near.filter(i => i > after).sort()) { const d = q('SELECT * FROM docs WHERE id = ?').get(id); if (d && (!owner || d.owner === owner)) yield d; } return; }
    for (;;) {
      const l = owner ? q('SELECT * FROM docs WHERE id > ? AND owner = ? ORDER BY id LIMIT 200').all(after, owner) : q('SELECT * FROM docs WHERE id > ? ORDER BY id LIMIT 200').all(after);
      yield* l; if (l.length < 200) return; after = l.at(-1).id;
    }
  }
  /** Whether there is anything between this person and this document, also when it is taken away, over or not begun yet. */
  const something = r => !r.no || r.no[0] !== 'no-access' || !!r.no[2];
  /** Only inside a rehearsal: someone who is in this group and has nothing else, so what they may open is what the group gives. */
  const onlyIn = grp => {
    const id = randomUUID(), name = `x ${id}`; q("INSERT INTO users (id, name, fold, hash, role, created) VALUES (?, ?, ?, '', 'reader', ?)").run(id, name, folded(name), now());
    q('INSERT INTO members (grp, user) VALUES (?, ?)').run(grp, id); return q('SELECT * FROM users WHERE id = ?').get(id);
  };
  const early = () => (now() < since + MONTH ? since + MONTH : null);
  /** The copies this person may still read without internet, by document: on which device, until when at the latest. `guess`:
   *  given out before the end was written down, so it is the longest that is possible. */
  const copiesOf = user => {
    const all = new Map(), put = (doc, c) => all.set(doc, [...all.get(doc) ?? [], c]);
    for (const { doc, ...c } of q('SELECT doc, device, label, until FROM preview_copies WHERE user = ? AND until > ?').all(user.id, now())) put(doc, c);
    if (early()) for (const { doc, about } of q("SELECT DISTINCT doc, about FROM log WHERE who = ? AND what = 'opened' AND at < ? AND about LIKE ? LIMIT 5000").all(user.name, since, `%${OFFLINE}`)) { const label = labelOf(about), same = all.get(doc)?.find(c => c.label === label); put(doc, { device: same?.device ?? label, label, until: early(), guess: true }); }
    return all;
  };
  const labelOf = about => about.slice(0, -OFFLINE.length).replace(/^on /, '');
  return { docsOf, something, onlyIn, copiesOf, early, labelOf, since, OFFLINE };
}
