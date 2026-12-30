/* Assistants: an AI or a script that looks after access for the person who made it.

   - It carries a secret of its own kind, which is no session: it reaches only the list of things at the end of this file.
   - It acts as its person, asked anew at every call, so it never can do more than they can at that moment.
   - Nothing is passed through: each thing it may ask for is written here and goes to a function of the store that checks it.
     Keys, opening, passwords, phone codes, roles, accounts, assistants, company sign-in, backups, the lockdown, handing over
     and saying yes are not in the list, so no choice on the screen can give them.
   - A change is a plan: tried out and undone to count what it does, kept as it is, and made only when a person says yes, all of
     it or nothing. Only the smallest kind can be let through without: people named, who had nothing, may read. */
import { createHash, randomBytes, randomUUID } from 'node:crypto';

const HOUR = 3_600_000, DAY = 24 * HOUR;
/** What every secret begins with, so it is recognised where it should not be. Longer than a session, so never taken for one. */
export const BEGINS = 'pdfbrick_assistant_';
export const CALLS_AN_HOUR = 600;
/** The most people one may let read by itself, in one day. */
export const MOST_ALONE = 10;
const MOST = 20, MOST_DAYS = 366, PLAN_DAYS = 7, KEPT_DAYS = 90, MOST_WAITING = 20, AT_ONCE = 50, MOST_REASON = 300, MOST_NAME = 40;
const MOST_STEPS = 20, MOST_DOCS = 200, MOST_WHO = 100, MOST_CHANGES = 2000, ALONE_DOCS = 10, SHOWN = 20, MOST_ONLY = 500;
/* (each is put to `decide` twice, and everyone else waits meanwhile) */
const MOST_PAIRS = 10_000, LOOKED = 500;
const MAY = ['look', 'suggest', 'small'];

const tables = `
  CREATE TABLE IF NOT EXISTS assistants_all (id TEXT PRIMARY KEY, secret TEXT NOT NULL UNIQUE, name TEXT NOT NULL, owner TEXT NOT NULL REFERENCES users(id), may TEXT NOT NULL, people INTEGER NOT NULL DEFAULT 0, only_some INTEGER NOT NULL, created INTEGER NOT NULL, until INTEGER NOT NULL, off INTEGER, last INTEGER, hour INTEGER NOT NULL DEFAULT 0, calls INTEGER NOT NULL DEFAULT 0);
  CREATE INDEX IF NOT EXISTS assistants_owner ON assistants_all (owner);
  CREATE TABLE IF NOT EXISTS assistants_only (assistant TEXT NOT NULL REFERENCES assistants_all(id) ON DELETE CASCADE, kind TEXT NOT NULL, what TEXT NOT NULL, PRIMARY KEY (assistant, kind, what));
  CREATE TABLE IF NOT EXISTS assistants_plans (n INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, assistant TEXT NOT NULL REFERENCES assistants_all(id) ON DELETE CASCADE, reason TEXT NOT NULL, steps TEXT NOT NULL, effect TEXT NOT NULL, at INTEGER NOT NULL, state TEXT NOT NULL DEFAULT 'waiting', answered INTEGER, by TEXT, alone INTEGER NOT NULL DEFAULT 0);
  CREATE INDEX IF NOT EXISTS assistants_plans_of ON assistants_plans (assistant, n);`;

const SAYS = { print: 'print', copy: 'copy text', edit: 'edit', annotate: 'comment', fill: 'fill in forms', assemble: 'move pages', ai: 'use AI on it' };
const many = (n, one, more) => `${n} ${n === 1 ? one : more}`, iso = ms => new Date(ms).toISOString();
const sha = s => createHash('sha256').update(s).digest('hex');

function make(core) {
  const { q, now, log, rehearse, allTogether, together, mustSet, newName, person, again, managed, checkRights, checkUntil, checkOffline, folded, decide, bad, Refused } = core;
  const gone = () => new Refused(404, 'not-found', 'There is no such document.');
  const fullName = a => `${a.name} (assistant of ${a.by ?? again(a.owner).name})`;
  /** What an assistant wrote, as plain words on one line: nothing in it can look like a new line, or turn the text around. */
  const words = (v, most, what) => {
    const t = typeof v === 'string' ? v.toWellFormed().replace(/[\s\p{Cc}]+/gu, ' ').replace(/[\p{Cf}\p{Default_Ignorable_Code_Point}]/gu, '').trim() : '';
    if (!t || t.length > most) throw bad(`${what} needs 1 to ${most} letters.`); return t;
  };
  const fields = (v, known) => { for (const k of Object.keys(v)) if (!known.includes(k)) throw bad(`"${k.slice(0, 40)}" is not known here. Known: ${known.join(', ')}.`); };
  const ids = (v, most, what) => { if (v === undefined) return []; if (!Array.isArray(v) || v.length > most || v.some(x => typeof x !== 'string' || !/^[\w-]{36}$/.test(x))) throw bad(`Give a list of at most ${most} ${what}, by their numbers.`); return [...new Set(v)]; };

  /** Whether it still counts, for the person it acts for. Every reason not to is asked here, at each call and at each yes. */
  const alive = a => { const u = a && !a.off && a.until > now() ? again(a.owner) : null; return u?.active && u.role !== 'reader' && !mustSet(u) ? u : null; };

  /* ---- only some documents: what is not in reach does not exist for it */
  const REACH = `EXISTS (SELECT 1 FROM assistants_only s WHERE s.assistant = ? AND ((s.kind = 'doc' AND s.what = d.id) OR (s.kind = 'collection' AND EXISTS (SELECT 1 FROM collections_docs x JOIN collections_sets c ON c.id = x.col JOIN users o ON o.id = c.owner
    WHERE x.col = s.what AND x.doc = d.id AND (c.owner = ? OR ? = 'admin') AND (d.owner = c.owner OR (o.role = 'admin' AND o.active = 1))))))`;
  const inReach = (me, id) => !me.only || !!q(`SELECT 1 FROM docs d WHERE d.id = ? AND ${REACH}`).get(id, me.assistant, me.id, me.role);
  const docOf = (me, id) => { const d = managed(me, id); if (!inReach(me, d.id)) throw gone(); return d; };
  const setOf = (store, me, id) => { const c = store.collections.collection(me, id); if (me.only && !q("SELECT 1 FROM assistants_only WHERE assistant = ? AND kind = 'collection' AND what = ?").get(me.assistant, c.id)) throw new Refused(404, 'not-found', 'There is no such collection.'); return c; };
  /** Documents of this person that are in reach, the newest first, from `after` on. */
  const docsOf = (me, { after, find, most }) => {
    const last = after ? docOf(me, after) : null, w = folded(String(find ?? '').slice(0, 200));
    return q(`SELECT d.* FROM docs d WHERE (? = 'admin' OR d.owner = ?) ${me.only ? `AND ${REACH}` : ''} ${w ? 'AND instr(folded(d.title), ?) > 0' : ''} ${last ? 'AND (d.created, d.id) < (?, ?)' : ''} ORDER BY d.created DESC, d.id DESC LIMIT ?`)
      .all(me.role, me.id, ...(me.only ? [me.assistant, me.id, me.role] : []), ...(w ? [w] : []), ...(last ? [last.created, last.id] : []), most);
  };
  const whole = (me, what) => { if (me.only) throw new Refused(403, 'not-allowed', `This assistant sees only some documents, so ${what} is not for it.`); };

  /* ---- the steps of a plan: what each kind may say, how it is made, and the server's own words for it. People and groups are
     kept by number: another group could take a name meanwhile */
  const WHO = ['documents', 'people', 'groups'];
  const STEPS = {
    give: { fields: [...WHO, 'rights', 'until', 'offline'], who: true, keep: s => ({ rights: checkRights(s.rights ?? []).split(' ').filter(Boolean), until: checkUntil(s.until), offline: checkOffline(s.offline) }),
      make: (store, me, s, id, t) => store.grant(me, id, { ...t, rights: s.rights, until: s.until, offline: s.offline }),
      said: s => ['plus', `Let them open ${s.docs}`, [`They may read${s.rights.length ? `, ${s.rights.map(r => SAYS[r]).join(', ')}` : ' and nothing else'}`, s.until ? `until ${iso(s.until)}` : 'with no end date', s.offline && `without internet for ${many(s.offline, 'hour', 'hours')}`].filter(Boolean).join(', ')] },
    take: { fields: WHO, who: true,
      /* (of many people and documents not every pair has something to take away, but one must) */
      make(store, me, s, id, t) { const has = t.group ? q('SELECT 1 FROM group_grants g JOIN groups x ON x.id = g.grp WHERE g.doc = ? AND x.name = ? AND g.revoked IS NULL').get(id, t.group) : q('SELECT 1 FROM grants g JOIN users u ON u.id = g.user WHERE g.doc = ? AND u.name = ? AND g.revoked IS NULL').get(id, t.name); if (!has) return false; store.revoke(me, id, t); },
      nothing: 'None of them was given access to these documents by name, so there is nothing to take away. It may come from a group or a collection.', said: s => ['close', `Take away their access to ${s.docs}`, 'What they were given there by name ends'] },
    put_in: { fields: ['documents', 'collection'], set: true, all: true, whole: (store, me, s) => store.collections.change(me, s.collection, { add: s.documents }), said: s => ['copy', `Put ${s.docs} in the collection ${s.set}`, 'Whoever may open the collection can then open them'] },
    take_out: { fields: ['documents', 'collection'], set: true, all: true, whole: (store, me, s) => store.collections.change(me, s.collection, { remove: s.documents }), said: s => ['copy', `Take ${s.docs} out of the collection ${s.set}`, 'Who could open them only through it no longer can'] },
    limit: { fields: [...WHO, 'from', 'days', 'times'], keep: s => { if (['from', 'days', 'times'].every(k => s[k] === undefined)) throw bad('Say which limit: from, days or times.'); return { from: s.from, days: s.days, times: s.times }; },
      make: (store, me, s, id, t) => store.control.setLimits(me, id, { ...t, from: s.from, days: s.days, times: s.times }),
      said: s => ['clock', `Set limits on ${s.docs}`, [s.from !== undefined && (s.from ? `opens from ${iso(s.from)}` : 'opens right away'), s.days !== undefined && (s.days ? `${many(s.days, 'day', 'days')} from the first opening` : 'no limit in days'), s.times !== undefined && (s.times ? `can be opened ${many(s.times, 'time', 'times')}` : 'no limit in times')].filter(Boolean).join(', ')] },
    pause: { fields: [...WHO, 'on'], keep: s => { if (typeof s.on !== 'boolean') throw bad('Say "on": true to pause or false to end the pause.'); return { on: s.on }; }, make: (store, me, s, id, t) => store.control.setLimits(me, id, { ...t, paused: s.on }),
      said: s => ['power', s.on ? `Pause ${s.docs}` : `End the pause of ${s.docs}`, s.on ? 'They cannot open it until the pause ends' : 'It opens again for whoever may open it'] },
    close: { fields: ['documents'], all: true, whole: (store, me, s) => { for (const id of s.documents) store.revokeDoc(me, id, true); }, said: s => ['lock', `Close ${s.docs} to everyone`, 'Nobody gets in until a person opens it again'] },
  };
  const inStep = (i, work) => { try { return work(); } catch (e) { if (!(e instanceof Refused)) throw e; throw new Refused(e.status, e.code, `Step ${i + 1}: ${e.message}`, e.about, e.why); } };
  /** A step as it is kept: only what is known, every document in reach, every name a real one. */
  const clean = (store, me, s) => {
    if (!s || typeof s !== 'object' || Array.isArray(s) || !Object.hasOwn(STEPS, s.do)) throw bad(`Say what to "do": ${Object.keys(STEPS).join(', ')}.`);
    const k = STEPS[s.do]; fields(s, ['do', ...k.fields]);
    const documents = ids(s.documents, MOST_DOCS, 'documents').map(id => docOf(me, id).id); if (!documents.length) throw bad('Name at least one document.');
    const names = v => { if (v === undefined) return []; if (!Array.isArray(v) || v.length > MOST_WHO) throw bad(`Give a list of at most ${MOST_WHO} names.`); return v; };
    const people = [...new Set(names(s.people).map(n => { const u = person(n); if (!u) throw new Refused(404, 'no-person', `There is no account named ${String(n).trim()}.`); return u.id; }))], groups = [...new Set(names(s.groups).map(n => core.groupOf(n).id))];
    if (k.who && !people.length && !groups.length) throw bad('Name at least one person or group.');
    return { do: s.do, documents, ...(k.fields.includes('people') && { people, groups }), ...(k.set && { collection: setOf(store, me, String(s.collection)).id }), ...k.keep?.(s) };
  };
  const targets = s => [...(s.people ?? []).map(id => ({ name: again(id).name })), ...(s.groups ?? []).map(id => { const g = q('SELECT name FROM groups WHERE id = ?').get(id); if (!g) throw new Refused(409, 'changed-meanwhile', 'One of the groups is not there any more.'); return { group: g.name }; })];
  const makeStep = (store, me, s) => {
    const k = STEPS[s.do]; if (k.whole) return k.whole(store, me, s);
    const all = targets(s); let n = 0; for (const id of s.documents) for (const t of all.length ? all : [{}]) if (k.make(store, me, s, id, t) !== false) n++;
    if (!n) throw new Refused(409, 'nothing-to-do', k.nothing);
  };
  /** A step in the server's words. `me`: a title only of what this person is in charge of. */
  const said = (me, s) => {
    const k = STEPS[s.do], docs = s.documents.slice(0, SHOWN).map(id => { const d = q('SELECT id, title, owner FROM docs WHERE id = ?').get(id); return me.role === 'admin' || d.owner === me.id ? { id, title: d.title } : { title: 'A document of someone else' }; });
    const people = (s.people ?? []).map(id => again(id).name), groups = (s.groups ?? []).map(id => q('SELECT name, (SELECT count(*) FROM members m WHERE m.grp = g.id) AS members FROM groups g WHERE id = ?').get(id) ?? { name: 'A group that is gone', members: 0 });
    const [icon, title, text] = k.said({ ...s, docs: many(s.documents.length, 'document', 'documents'), set: s.collection && (q('SELECT name FROM collections_sets WHERE id = ?').get(s.collection)?.name ?? 'that is gone') });
    return { do: s.do, icon, title, text, documents: s.documents.length, docs, ...(!k.all && { everyone: !people.length && !groups.length, people: people.slice(0, SHOWN), morePeople: Math.max(0, people.length - SHOWN), groups: groups.slice(0, SHOWN), moreGroups: Math.max(0, groups.length - SHOWN) }) };
  };

  /** Makes every step and counts what that did to who can open what, by asking before and after. Runs inside `rehearse` or
   *  `allTogether`, never by itself. `print`: the same only while everything it does is the same. */
  const run = (store, me, steps) => {
    const at = now(), pairs = new Map(); let cut = false, everyone;
    fill: for (const s of steps) {
      const members = (s.groups ?? []).flatMap(g => q('SELECT user FROM members WHERE grp = ?').all(g).map(m => m.user)), who = s.people?.length || s.groups?.length ? new Set([...s.people, ...members]) : everyone ??= q('SELECT id FROM users WHERE active = 1 ORDER BY id LIMIT ?').all(MOST_PAIRS + 1).map(u => u.id);
      for (const doc of s.documents) for (const user of who) { const k = `${doc} ${user}`; if (pairs.has(k)) { pairs.get(k).taken ||= s.do === 'take'; continue; } if (pairs.size >= MOST_PAIRS) { cut = true; break fill; } pairs.set(k, { doc, user, taken: s.do === 'take' }); }
    }
    const look = what => { const docs = new Map(), on = new Map(); for (const p of pairs.values()) {
      if (!docs.has(p.doc)) docs.set(p.doc, q('SELECT * FROM docs WHERE id = ?').get(p.doc)); if (!on.has(p.user)) on.set(p.user, !!again(p.user).active);
      const { g, no } = decide(docs.get(p.doc), p.user, at); p[what] = !on.get(p.user) ? 'off' : g ? `${g.rights}|${g.until}|${g.offline}` : null; if (what === 'was') p.new = !g && no[0] === 'no-access';
    } };
    look('was'); steps.forEach((s, i) => inStep(i, () => makeStep(store, me, s))); look('is');
    const all = [...pairs.values()], gain = all.filter(p => p.was === null && p.is), lose = all.filter(p => p.was && p.is === null), other = all.filter(p => p.was && p.is && p.was !== p.is), touched = [...gain, ...lose, ...other], still = all.filter(p => p.taken && p.is && p.is !== 'off');
    const n = l => { const users = [...new Set(l.map(p => p.user))]; return { people: users.length, documents: new Set(l.map(p => p.doc)).size, names: users.slice(0, 8).map(id => again(id).name) }; };
    return { effect: { ...(({ people, documents }) => ({ people, documents }))(n(touched)), gain: n(gain), lose: n(lose), other: n(other), still: n(still), cut },
      fresh: !cut && all.length === gain.length && all.every(p => p.new), print: sha(JSON.stringify([touched.map(p => [p.doc, p.user, p.was, p.is]), still.map(p => [p.doc, p.user]), cut, steps.map(s => said({ role: 'admin' }, s))])) };
  };
  /** Small enough to be made without a yes: a few people by name, who had nothing there, may read and no more. */
  const small = (a, steps, r) => a.may === 'small' && r.fresh && steps.every(s => s.do === 'give' && !s.groups.length && !s.rights.length && !s.offline) && new Set(steps.flatMap(s => s.documents)).size <= ALONE_DOCS
    && r.effect.gain.people + q('SELECT coalesce(sum(alone), 0) AS n FROM assistants_plans WHERE assistant = ? AND at > ?').get(a.id, now() - DAY).n <= a.people;

  const planOf = id => q('SELECT p.*, a.name, a.owner, a.off, a.until, u.name AS maker FROM assistants_plans p JOIN assistants_all a ON a.id = p.assistant JOIN users u ON u.id = a.owner WHERE p.id = ?').get(String(id));
  const ends = p => p.at + PLAN_DAYS * DAY;
  /** waiting, done, refused, or ended: too old, or its assistant no longer counts. */
  const stateOf = p => p.state !== 'waiting' ? p.state : ends(p) > now() && alive(p) ? 'waiting' : 'ended';
  const brief = p => ({ id: p.id, state: stateOf(p), at: p.at, ends: ends(p), ...(p.answered && { answered: p.answered }), ...(p.by && { by: p.by }), alone: p.alone > 0 });

  /* ---- for the assistant itself */
  const its = {
    /** Who acts, from the secret. The same words whatever is wrong with it. `first`: counted, once for each call. */
    who(secret, first) {
      const a = secret.startsWith(BEGINS) && secret.length === BEGINS.length + 43 ? q('SELECT * FROM assistants_all WHERE secret = ?').get(sha(secret)) : null, u = alive(a);
      if (!u) throw new Refused(401, 'no-assistant', 'This assistant key is wrong or no longer counts. Ask the person who made it.');
      const me = { id: u.id, name: fullName(a), role: u.role, assistant: a.id, may: a.may, only: !!a.only_some };
      if (first) {
        const at = now(), hour = Math.floor(at / HOUR), n = a.hour === hour ? a.calls : 0;
        if (n >= CALLS_AN_HOUR) throw new Refused(429, 'wait', `This assistant asked ${CALLS_AN_HOUR} times in this hour. Go on in the next hour.`);
        q('UPDATE assistants_all SET last = ?, hour = ?, calls = ? WHERE id = ?').run(at, hour, n + 1, a.id);
        /* (what it looks at is written once an hour, or it would hide what people did) */
        if (a.hour !== hour) log(me.name, 'looked things up');
      }
      return me;
    },
    about(me) { const a = q('SELECT * FROM assistants_all WHERE id = ?').get(me.assistant); return { name: a.name, actsFor: again(a.owner).name, may: a.may, onlySomeDocuments: me.only, ...(a.may === 'small' && { peopleADayByItself: a.people }), until: a.until, callsLeftThisHour: CALLS_AN_HOUR - a.calls, now: now() }; },
    documents(store, me, { after, find, collection }) {
      if (collection) { const c = setOf(store, me, collection), r = store.collections.docs(me, c.id, after); return { collection: c.name, documents: r.docs.filter(d => inReach(me, d.id)).map(({ revoked, ...d }) => ({ ...d, closed: !!revoked })), next: r.more ? r.docs.at(-1).id : null }; }
      const l = docsOf(me, { after, find, most: AT_ONCE + 1 }), some = l.slice(0, AT_ONCE).map(d => store.docs(me, { id: d.id }).docs[0]);
      return { documents: some.map(d => ({ id: d.id, title: d.title, owner: d.owner, created: d.created, closed: !!d.revoked, namesOnPages: d.watermark, sharedWith: d.people.filter(p => !p.revoked).length })), next: l.length > AT_ONCE ? some.at(-1).id : null };
    },
    /** Who can open it now, whichever way they got it, a part of the accounts at a time; with the first part, what was given on it. */
    people(store, me, id, after) {
      const d = docOf(me, id), at = now(), rows = q(`SELECT id, name FROM users WHERE active = 1 AND id > ? ORDER BY id LIMIT ${LOOKED + 1}`).all(String(after ?? '')), some = rows.slice(0, LOOKED);
      const canOpen = some.flatMap(u => { const { g } = decide(d, u.id, at); return g ? [{ name: u.name, rights: ['read', ...g.rights.split(' ').filter(Boolean)], until: g.until, offlineHours: g.offline }] : []; }), next = rows.length > LOOKED ? some.at(-1).id : null;
      if (after) return { canOpen, next };
      const given = store.docs(me, { id: d.id }).docs[0].people, { from, days, times, paused, shut } = store.control.limits(me, d.id);
      return { document: { id: d.id, title: d.title, closed: !!d.revoked }, canOpen, next, given: given.slice(0, 200).map(p => ({ name: p.name, group: !!p.group, rights: ['read', ...p.rights], until: p.until, takenAway: !!p.revoked })), moreGiven: Math.max(0, given.length - 200), limits: { from, days, times, paused, emergency: shut }, collections: me.only ? undefined : store.collections.of(me, d.id).collections.map(c => c.name) };
    },
    /** What one person can open of what is in reach, a part of the documents at a time. */
    person(me, name, after) {
      const u = person(name); if (!u) throw new Refused(404, 'no-person', 'There is no account with this name.');
      const at = now(), l = docsOf(me, { after, most: LOOKED + 1 }), some = l.slice(0, LOOKED);
      return { name: u.name, accountOn: !!u.active, canOpen: u.active ? some.flatMap(d => { const { g } = decide(d, u.id, at); return g ? [{ id: d.id, title: d.title, rights: ['read', ...g.rights.split(' ').filter(Boolean)], until: g.until }] : []; }) : [], next: l.length > LOOKED ? some.at(-1).id : null };
    },
    history(store, me, id, { before, changes }) {
      if (!id) whole(me, 'the history of everything'); const l = store.log(me, id && docOf(me, id).id, { before: before ? Number(before) : undefined, changes: changes === '1' }), some = l.slice(0, 100);
      return { history: some, next: l.length > 100 ? some.at(-1).id : null };
    },
    accounts(store, me, { find, after }) {
      whole(me, 'the list of people'); if (me.role !== 'admin') throw new Refused(403, 'admin-only', 'Only an admin and their assistants see the list of people.');
      const w = folded(String(find ?? '').slice(0, 80)), from = Number(after ?? 0); if (!Number.isSafeInteger(from) || from < 0) throw bad('There is nothing to go on from.');
      const l = store.users().filter(u => !w || folded(u.name).includes(w)); return { people: l.slice(from, from + 200).map(u => ({ name: u.name, role: u.role, accountOn: u.active })), next: l.length > from + 200 ? from + 200 : null };
    },
    groups(store, me) { const l = store.groups(); return { groups: l.slice(0, 500).map(g => ({ name: g.name, people: g.members.length, ...(!me.only && { members: g.members.slice(0, 200) }) })), more: l.length > 500 }; },
    collections(store, me, { find, after }) {
      if (!me.only) { const r = store.collections.collections(me, { find, after }); return { collections: r.collections, next: r.more ? r.collections.at(-1).id : null }; }
      return { collections: q("SELECT what FROM assistants_only WHERE assistant = ? AND kind = 'collection'").all(me.assistant).flatMap(s => { try { const { id, name, owner, documents } = store.collections.collection(me, s.what); return [{ id, name, owner, documents }]; } catch (e) { if (e instanceof Refused) return []; throw e; } }), next: null };
    },
    questions(store, me, after) { const r = store.requests.list(me, after); return { questions: r.asks.filter(a => inReach(me, a.doc)).map(a => ({ document: a.doc, title: a.title, name: a.name, message: a.message, at: a.at })), next: r.next }; },

    plan(store, me, b) {
      if (me.may === 'look') throw new Refused(403, 'not-allowed', 'This assistant may look things up but not suggest changes.');
      fields(b, ['reason', 'steps']); const reason = words(b.reason, MOST_REASON, 'The reason');
      if (!Array.isArray(b.steps) || !b.steps.length || b.steps.length > MOST_STEPS) throw bad(`Give 1 to ${MOST_STEPS} steps.`);
      const a = q('SELECT * FROM assistants_all WHERE id = ?').get(me.assistant), mine = q("SELECT p.*, a.off, a.until, a.owner FROM assistants_plans p JOIN assistants_all a ON a.id = p.assistant WHERE p.assistant = ? AND p.state = 'waiting'").all(a.id);
      if (mine.filter(p => stateOf(p) === 'waiting').length >= MOST_WAITING) throw new Refused(429, 'wait', `${MOST_WAITING} suggestions are waiting for an answer already. Wait until a person has looked at them.`);
      const steps = b.steps.map((s, i) => inStep(i, () => clean(store, me, s)));
      if (steps.reduce((n, s) => n + s.documents.length * Math.max(1, (s.people?.length ?? 0) + (s.groups?.length ?? 0)), 0) > MOST_CHANGES) throw bad(`That is too much for one suggestion. Keep it under ${MOST_CHANGES} changes.`);
      const id = randomUUID(), tried = rehearse(() => run(store, me, steps)), alone = small(a, steps, tried);
      return allTogether(() => {
        const at = now(), text = JSON.stringify(steps); q('DELETE FROM assistants_plans WHERE at < ?').run(at - KEPT_DAYS * DAY);
        if (alone && run(store, me, steps).print !== tried.print) throw new Refused(409, 'changed-meanwhile', 'Something changed meanwhile. Try again.');
        q('INSERT INTO assistants_plans (id, assistant, reason, steps, effect, at, state, answered, alone) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(id, a.id, reason, text, JSON.stringify(tried.effect), at, alone ? 'done' : 'waiting', alone ? at : null, alone ? tried.effect.gain.people : 0);
        log(me.name, alone ? 'made a small change by itself' : 'suggested a change', null, `its reason, in its own words: ${reason}`);
        return its.stands(me, id);
      });
    },
    /** How one of its own stands. */
    stands(me, id) { const p = planOf(id); if (!p || p.assistant !== me.assistant) throw new Refused(404, 'not-found', 'There is no such suggestion.'); return { ...brief(p), reason: p.reason, effect: JSON.parse(p.effect), steps: JSON.parse(p.steps).map(s => said(me, s)).map(({ title, text, documents, people, groups }) => ({ title, text, documents, people, groups: groups?.map(g => g.name) })) }; },
    plans: me => ({ plans: q(`SELECT id FROM assistants_plans WHERE assistant = ? ORDER BY n DESC LIMIT ${AT_ONCE}`).all(me.assistant).map(p => { const x = planOf(p.id); return { ...brief(x), reason: x.reason }; }) }),
  };

  /* ---- for people, signed in */
  const mine = (me, id) => { const a = q('SELECT a.*, u.name AS by FROM assistants_all a JOIN users u ON u.id = a.owner WHERE a.id = ?').get(String(id)); if (!a || (me.role !== 'admin' && a.owner !== me.id)) throw new Refused(404, 'not-found', 'There is no such assistant.'); return a; };
  /* (one's own, and for an admin everyone's: someone has to answer when the person who made it is away) */
  const planFor = (me, id) => { const p = planOf(id); if (!p || (me.role !== 'admin' && p.owner !== me.id)) throw new Refused(404, 'not-found', 'There is no such suggestion.'); return p; };
  const shown = (me, p) => ({ ...brief(p), name: p.name, maker: p.maker, own: p.owner === me.id, reason: p.reason, effect: JSON.parse(p.effect) });
  const WAITS = `p.state = 'waiting' AND p.at > ? AND a.off IS NULL AND a.until > ?`;
  /** Copies that open without internet a while longer, when the part that knows of them is here. Never needed for a yes. */
  const preview = (store, me, steps) => {
    const asks = steps.flatMap(s => s.do === 'close' ? s.documents.map(doc => ({ what: 'close', doc })) : s.do === 'take' ? s.documents.flatMap(doc => targets(s).map(t => ({ what: 'take', doc, name: t.group ?? t.name, group: !!t.group }))) : []);
    if (typeof store.preview?.look !== 'function' || !asks.length || asks.length > 5) return null;
    try { const l = asks.map(b => store.preview.look(me, store, b, 2000)), last = Math.max(0, ...l.map(r => r.until ?? 0)); return { devices: l.reduce((n, r) => n + (r.devices ?? 0), 0), until: last || null }; } catch { return null; }
  };
  const can = {
    ...its,
    list(me, after) {
      const from = after ? Number(after) : 0; if (!Number.isSafeInteger(from) || from < 0) throw bad('There is nothing to go on from.');
      const l = q(`SELECT a.*, u.name AS by FROM assistants_all a JOIN users u ON u.id = a.owner WHERE (a.owner = ? OR ? = 'admin') AND (a.off IS NULL OR a.off > ?) ORDER BY a.owner <> ?, a.created DESC, a.id LIMIT ${AT_ONCE + 1} OFFSET ?`).all(me.id, me.role, now() - KEPT_DAYS * DAY, me.id, from);
      return { assistants: l.slice(0, AT_ONCE).map(a => ({ id: a.id, name: a.name, by: a.by, own: a.owner === me.id, may: a.may, people: a.people, only: a.only_some ? q('SELECT kind, count(*) AS n FROM assistants_only WHERE assistant = ? GROUP BY kind').all(a.id).reduce((o, r) => ({ ...o, [r.kind]: r.n }), {}) : null, created: a.created, until: a.until, last: a.last, off: a.off, on: !!alive(a) })), next: l.length > AT_ONCE ? from + AT_ONCE : null };
    },
    /** The secret is in this answer and nowhere else. */
    add(store, me, { name, may, people, until, documents, collections }) {
      const n = newName(name); if (n.length > MOST_NAME || /[()]/.test(n)) throw bad(`Give a name of 1 to ${MOST_NAME} letters, without brackets.`);
      if (!MAY.includes(may)) throw bad('Say what it may do.');
      if (may === 'small' && (!Number.isInteger(people) || people < 1 || people > MOST_ALONE)) throw bad(`It can let 1 to ${MOST_ALONE} people a day read by itself.`);
      const at = now(), end = checkUntil(until) ?? at + 90 * DAY; if (end <= at || end > at + MOST_DAYS * DAY) throw bad('It needs an end date, within one year from now.');
      const some = documents !== undefined || collections !== undefined, secret = BEGINS + randomBytes(32).toString('base64url'), id = randomUUID(), docs = ids(documents, MOST_ONLY, 'documents'), sets = ids(collections, AT_ONCE, 'collections');
      if (some && !docs.length && !sets.length) throw bad('Choose the documents or collections it may see.');
      return together(() => {
        if (q('SELECT count(*) AS n FROM assistants_all WHERE owner = ? AND off IS NULL AND until > ?').get(me.id, at).n >= MOST) throw new Refused(409, 'too-many', `You have ${MOST} assistants. Switch one off first.`);
        q('INSERT INTO assistants_all (id, secret, name, owner, may, people, only_some, created, until) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(id, sha(secret), n, me.id, may, may === 'small' ? people : 0, some ? 1 : 0, at, end);
        for (const [kind, l] of [['doc', docs.map(d => managed(me, d).id)], ['collection', sets.map(c => store.collections.collection(me, c).id)]]) for (const x of l) q('INSERT INTO assistants_only (assistant, kind, what) VALUES (?, ?, ?)').run(id, kind, x);
        log(me.name, 'assistant made', null, `${n}, until ${iso(end)}: ${{ look: 'looks things up', suggest: 'suggests changes', small: `lets up to ${people} people a day read by itself` }[may]}${some ? ', only some documents' : ''}`);
        return { id, name: n, secret, until: end };
      });
    },
    /** For good: a new one is made in a minute, and an old secret never comes back. */
    off(me, id) { together(() => { const a = mine(me, id); if (a.off) return; q('UPDATE assistants_all SET off = ? WHERE id = ?').run(now(), a.id); log(me.name, 'assistant switched off', null, fullName(a)); }); },

    /** How many wait for this person: those of their own assistants. An admin finds the others in the list. */
    waiting: me => ({ n: q(`SELECT count(*) AS n FROM assistants_plans p JOIN assistants_all a ON a.id = p.assistant WHERE a.owner = ? AND ${WAITS}`).get(me.id, now() - PLAN_DAYS * DAY, now()).n }),
    suggestions(me, { after, old }) {
      const from = after ? Number(after) : Number.MAX_SAFE_INTEGER; if (!Number.isSafeInteger(from)) throw bad('There is nothing to go on from.');
      const l = q(`SELECT p.*, a.name, a.owner, a.off, a.until, u.name AS maker FROM assistants_plans p JOIN assistants_all a ON a.id = p.assistant JOIN users u ON u.id = a.owner WHERE (a.owner = ? OR ? = 'admin') AND p.n < ? AND ${old ? 'NOT ' : ''}(${WAITS}) ORDER BY p.n DESC LIMIT ${AT_ONCE + 1}`).all(me.id, me.role, from, now() - PLAN_DAYS * DAY, now()), some = l.slice(0, AT_ONCE);
      return { plans: some.map(p => shown(me, p)), next: l.length > AT_ONCE ? some.at(-1).n : null };
    },
    /** One, with what it would do if this person said yes now. `seen` goes back with the yes. */
    suggestion(store, me, id) {
      const p = planFor(me, id), steps = JSON.parse(p.steps), v = { ...shown(me, p), steps: steps.map(s => said(me, s)) };
      if (v.state !== 'waiting') return v;
      try { const { effect, print } = rehearse(() => run(store, me, steps)); return { ...v, effect, seen: print, preview: preview(store, me, steps) }; }
      catch (e) { if (!(e instanceof Refused)) throw e; return { ...v, problem: e.message }; }
    },
    /** Yes makes all of it, as the person who says it and only as they saw it; no forgets it. Once. */
    answer(store, me, id, { yes, seen }) {
      if (typeof yes !== 'boolean') throw bad('Yes or no is needed.');
      if (!me.session) throw new Refused(403, 'person-needed', 'Only a person who is signed in can answer.');
      allTogether(() => {
        const p = planFor(me, id), full = fullName({ name: p.name, by: p.maker });
        if (stateOf(p) !== 'waiting') throw new Refused(409, 'changed-meanwhile', 'This is not waiting any more.');
        let effect = p.effect;
        if (yes) {
          const steps = JSON.parse(p.steps), r = run(store, me, steps);
          if (r.print !== seen) throw new Refused(409, 'changed-meanwhile', 'Something changed since you looked. Please look at it again.');
          effect = JSON.stringify(r.effect); for (const doc of new Set(steps.flatMap(s => s.documents))) log(me.name, 'said yes to an assistant', doc, full);
        } else log(me.name, 'said no to an assistant', null, full);
        q('UPDATE assistants_plans SET state = ?, answered = ?, by = ?, effect = ? WHERE id = ?').run(yes ? 'done' : 'refused', now(), me.name, effect, p.id);
      });
    },
  };
  /* (a backup is older than what was switched off since) */
  return { can, restored() { q('UPDATE assistants_all SET off = ? WHERE off IS NULL').run(now()); } };
}

const ID = '([\\w-]{36})', at = path => new RegExp(`^/api/${path.replaceAll('ID', ID)}$`), of = (query, ...names) => Object.fromEntries(names.map(n => [n, query.get(n) ?? undefined]));
export default {
  tables, make,
  /** Everything an assistant can ask for. What is not here it cannot do. */
  keyed: { at: '/api/assistant/', who: ({ part, secret, first }) => part.who(secret, first), routes: [
    ['GET', at('assistant/about'), ({ part, me }) => part.about(me)],
    ['GET', at('assistant/documents'), ({ store, part, me, query }) => part.documents(store, me, of(query, 'after', 'find', 'collection'))],
    ['GET', at('assistant/documents/ID/people'), ({ store, part, me, m, query }) => part.people(store, me, m[1], query.get('after'))],
    ['GET', at('assistant/documents/ID/history'), ({ store, part, me, m, query }) => part.history(store, me, m[1], of(query, 'before', 'changes'))],
    ['GET', at('assistant/history'), ({ store, part, me, query }) => part.history(store, me, undefined, of(query, 'before', 'changes'))],
    ['GET', at('assistant/person'), ({ part, me, query }) => part.person(me, query.get('name'), query.get('after'))],
    ['GET', at('assistant/people'), ({ store, part, me, query }) => part.accounts(store, me, of(query, 'find', 'after'))],
    ['GET', at('assistant/groups'), ({ store, part, me }) => part.groups(store, me)],
    ['GET', at('assistant/collections'), ({ store, part, me, query }) => part.collections(store, me, of(query, 'find', 'after'))],
    ['GET', at('assistant/questions'), ({ store, part, me, query }) => part.questions(store, me, query.get('after'))],
    ['GET', at('assistant/plans'), ({ part, me }) => part.plans(me)],
    ['POST', at('assistant/plans'), async ({ store, part, me, body }) => part.plan(store, me, await body())],
    ['GET', at('assistant/plans/ID'), ({ part, me, m }) => part.stands(me, m[1])],
  ] },
  /** And what people do with them, signed in. */
  routes: [
    ['GET', at('assistants'), 'author', ({ part, me, query }) => part.list(me, query.get('after'))],
    ['POST', at('assistants'), 'author', async ({ store, part, me, body }) => part.add(store, me, await body())],
    ['POST', at('assistants/ID/off'), 'author', ({ part, me, m }) => part.off(me, m[1])],
    ['GET', at('assistants/plans'), 'author', ({ part, me, query }) => part.suggestions(me, { after: query.get('after'), old: query.get('old') === '1' })],
    ['GET', at('assistants/plans/waiting'), 'author', ({ part, me }) => part.waiting(me)],
    ['GET', at('assistants/plans/ID'), 'author', ({ store, part, me, m }) => part.suggestion(store, me, m[1])],
    ['POST', at('assistants/plans/ID/answer'), 'author', async ({ store, part, me, m, body }) => part.answer(store, me, m[1], await body())],
  ],
};
