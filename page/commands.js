/* One catalog of commands, for the Terminal page, for terminal.mjs without a window, for AppDoor and for the answers in the
   page. It runs in a browser and in Node, and knows nothing of either: it is given `call(method, path, body)` and gives back
   { exit, out, data }. Nothing else can be reached from here: no shell, no program, no file. Everything goes through the
   server's own addresses as the person who is signed in (or as their assistant), so the server alone judges.

   Left out on purpose, so that no line can do it: passwords, phone codes, keys, roles, making accounts, company sign-in,
   restoring, the lockdown.

   The fields of a command are those of MindBot's ShellTool, and are handed over as they are (`catalog`). Beside them:
   - `work(a, v)`: a look, gives { out, data }.
   - `plan(a, v)`: a change, gives what it would do and the work itself: { icon, title, text, yes, about, do, done }.
   - `step(a, v)`: the same change as a step an assistant may suggest. Without one, only a person can do it.
   - `helper(a, v)`: a look with an assistant's key, which reaches other addresses. Without one, it is not for assistants. */

/** Why something did not work. `exit`: 1 refused or failed, 2 the line itself is not right. */
export class Wrong extends Error { constructor(message, exit = 1, data) { super(message); this.exit = exit; this.data = data; } }
const line = message => new Wrong(message, 2);

/* ---- texts that people typed: on one line, and nothing in them that steers a screen */
const one = v => String(v ?? '').toWellFormed().replace(/[\p{Cc}\u2028\u2029]+/gu, ' ').replace(/\p{Cf}+/gu, '').trim();
const fold = s => String(s).normalize('NFKC').trim().toLowerCase(), count = (n, a, b) => `${n} ${n === 1 ? a : b}`, list = l => l.filter(Boolean).join('\n');
const two = n => String(n).padStart(2, '0'), day = ms => { const d = new Date(ms); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`; }, when = ms => { const d = new Date(ms); return `${day(ms)} ${two(d.getHours())}:${two(d.getMinutes())}`; };
/** Times as people and other programs write them: the server counts in milliseconds. */
export const readable = v => Array.isArray(v) ? v.map(readable) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, typeof x === 'number' && x > 1e11 && x <= 8.64e15 ? new Date(x).toISOString() : readable(x)])) : v;
/** JSON with nothing in it that steers a screen: JSON itself leaves some of those letters as they are. */
export const plainJson = (v, space) => JSON.stringify(v, null, space).replace(/[\u007f-\u009f\u2028\u2029]|\p{Cf}/gu, c => [...Array(c.length)].map((_, i) => `\\u${c.charCodeAt(i).toString(16).padStart(4, '0')}`).join(''));

/* ---- reading a line */
/** Words, '...' and "..."; a \ only before a quote, a space or itself. Nothing is ever filled in or run: the signs other shells do that with are refused outside quotes. */
export function split(text) {
  const s = String(text).replace(/[\u201C\u201D\u201E]/g, '"').replace(/(^|\s)[\u2013\u2014](?=\w)/g, '$1--'), out = []; let word = null, quoted = false, open = '';
  if (s.length > 4000) throw line('That line is too long.');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (open) {
      if (c === open) open = ''; else if (open === '"' && c === '\\' && '"\\'.includes(s[i + 1] ?? ' ')) word += s[++i]; else word += c;
    } else if (c === '"' || (c === "'" && (word === null || quoted || word.endsWith('=')))) { open = c; quoted ||= word === null; word ??= ''; }
    else if (/\s/.test(c)) { if (word !== null) out.push({ t: word, quoted }); word = null; quoted = false; }
    else if (c === '\\' && /['"\\ ]/.test(s[i + 1] ?? '')) word = (word ?? '') + s[++i];
    else if ('|<>;`'.includes(c) || (c === '$' && '({'.includes(s[i + 1] ?? ' ')) || (c === '&' && s[i + 1] === '&')) throw line(`"${c}" has no meaning here. One command at a time; put a name with such a sign in "...".`);
    else word = (word ?? '') + c;
  }
  if (open) throw line(`A ${open} is open and never closed.`);
  if (word !== null) out.push({ t: word, quoted }); return out;
}
/* how many letters apart, up to `most`; two letters in the wrong order count once */
function apart(a, b, most) {
  if (Math.abs(a.length - b.length) > most) return most + 1; let old = [], row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) { const next = [i]; for (let j = 1; j <= b.length; j++) { next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) next[j] = Math.min(next[j], old[j - 2] + 1); } old = row; row = next; } return row[b.length];
}
const nearest = (word, l) => { const w = fold(word); let best = null, d = w.length < 5 ? 2 : 3; for (const x of l) { const n = x.startsWith(w) && w.length > 1 ? 0 : apart(w, x, d); if (n < d) { d = n; best = x; } } return best; };

/* ---- finding what a line names */
const ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i, MOST = 200, PAGES = 20, enc = encodeURIComponent;
const query = o => { const l = Object.entries(o).filter(([, v]) => v !== undefined && v !== null && v !== ''); return l.length ? `?${l.map(([k, v]) => `${k}=${enc(v)}`).join('&')}` : ''; };
/** One part after another. `get(after)` gives [rows, after]. `more`: there was still something. */
async function gather(get, most = MOST) { const rows = []; let after; for (let i = 0; i < PAGES * 2 && rows.length < most; i++) { const [l, next] = await get(after); rows.push(...l); after = next; if (!after) break; } return { rows: rows.slice(0, most), more: !!after || rows.length > most }; }
const docs = (a, find, most) => gather(async after => {
  if (a.helper) { const r = await a.call('GET', `assistant/documents${query({ find, after })}`); return [r.documents, r.next]; }
  const r = await a.call('GET', `docs${query({ find, after })}`); return [r.docs.map(d => ({ ...d, closed: !!d.revoked })), r.more ? r.docs.at(-1).id : null];
}, most);
/** One out of several: the whole name first, then a part of it. For a change nobody looks at first (`a.strict`), only the whole name. */
function pick(a, text, l, more, name, what, said = name) {
  const w = fold(text), whole = l.filter(x => fold(name(x)) === w), some = whole.length ? whole : l;
  if (some.length === 1 && !(more && !whole.length) && (whole.length || !a.strict)) return some[0];
  if (!some.length) throw new Wrong(`There is no ${what} called "${one(text)}" here.`);
  if (more && !whole.length) throw line(`Many have "${one(text)}" in their name. Write the whole name.`);
  throw new Wrong(`Which ${what} do you mean?\n${some.slice(0, 12).map(x => `  ${said(x)}`).join('\n')}${some.length > 12 ? `\n  and ${some.length - 12} more` : ''}${whole.length > 1 ? '\nThey have the same name: write the number at the end instead.' : ''}`, 2, { choices: some.slice(0, 12).map(x => ({ id: x.id, name: one(name(x)) })) });
}
async function docOf(a, text) {
  if (ID.test(text)) {
    if (a.helper) { const { document: d } = await a.call('GET', `assistant/documents/${text}/people`); return d; }
    const { docs: [d] } = await a.call('GET', `docs${query({ id: text })}`); if (!d) throw new Wrong('There is no such document.'); return { ...d, closed: !!d.revoked };
  }
  const { rows, more } = await docs(a, text, PAGES * 50);
  return pick(a, text, rows, more, d => d.title, 'document', d => `${one(d.title)} (${one(d.owner)}, ${day(d.created)}) ${d.id}`);
}
const groupsOf = async a => (await a.call('GET', a.helper ? 'assistant/groups' : 'groups')).groups;
const groupOf = async (a, text) => { const w = fold(text), l = await groupsOf(a); return pick(a, text, l.filter(g => fold(g.name).includes(w)), false, g => g.name, 'group', g => one(g.name)); };
async function collectionOf(a, text) {
  if (ID.test(text) && !a.helper) return a.call('GET', `collections/${text}`);
  const { rows, more } = await gather(async after => { const r = await a.call('GET', `${a.helper ? 'assistant/' : ''}collections${query({ find: ID.test(text) ? '' : text, after })}`); return [r.collections, a.helper ? r.next : r.more ? r.collections.at(-1).id : null]; }, 500);
  if (ID.test(text)) { const c = rows.find(x => x.id === text); if (c) return c; throw new Wrong('There is no such collection.'); }
  return pick(a, text, rows, more, c => c.name, 'collection', c => `${one(c.name)} (${one(c.owner)}) ${c.id}`);
}
async function namesLike(a, text) {
  try { return a.helper ? (await a.call('GET', `assistant/people${query({ find: text })}`)).people.map(u => u.name) : (await a.call('POST', 'reports/names', { kind: 'person', text })).names.map(n => n.name); }
  /* (an author's assistant gets no list of people, but may ask about one whose whole name it has) */
  catch (e) { if (!a.helper) throw e; try { return [(await a.call('GET', `assistant/person${query({ name: text })}`)).name]; } catch { return []; } }
}
/** A person or a group: { name } or { group }. "group Choir" is always the group. */
async function whoOf(a, text) {
  const g = /^group\s+(.+)$/i.exec(text), p = /^person\s+(.+)$/i.exec(text); if (g) return { group: (await groupOf(a, g[1])).name };
  const t = p ? p[1] : text, w = fold(t), people = await namesLike(a, t), groups = p ? [] : (await groupsOf(a)).filter(x => fold(x.name).includes(w)).map(x => x.name);
  const u = people.filter(n => fold(n) === w), s = groups.filter(n => fold(n) === w);
  if (s.length && (u.length || people.length >= 12)) throw line(`"${one(t)}" can be a person and a group. Write "person ${one(t)}" or "group ${one(t)}".`);
  if (s.length) return { group: s[0] }; if (u.length) return { name: u[0] };
  const some = [...people.map(name => ({ name })), ...groups.map(group => ({ group }))]; if (!some.length || people.length >= 12) return { name: t };
  if (some.length === 1 && !a.strict) return some[0];
  throw new Wrong(`Whom do you mean?\n${some.slice(0, 12).map(x => `  ${one(x.name ?? `group ${x.group}`)}`).join('\n')}`, 2, { choices: some.slice(0, 12) });
}
const said = w => one(w.group === undefined ? w.name : `the group ${w.group}`), Said = w => { const s = said(w); return s[0].toUpperCase() + s.slice(1); };

/* ---- values */
const RIGHTS = { print: 'print', copy: 'copy text', fill: 'fill in forms', annotate: 'comment', edit: 'edit', assemble: 'move pages', ai: 'use AI on it' }, ALSO = { comment: 'annotate', comments: 'annotate', forms: 'fill', pages: 'assemble' };
const may = (rights = []) => ['read', ...rights.filter(r => r !== 'read').map(r => RIGHTS[r] ?? r)].join(', ');
const rightsOf = v => { const l = (v ?? '').toLowerCase().split(/[\s,]+/).filter(x => x && x !== 'read').map(x => ALSO[x] ?? x), odd = l.find(x => !Object.hasOwn(RIGHTS, x)); if (odd) throw line(`"${one(odd)}" is not something they may do. Choose from: ${Object.keys(RIGHTS).join(', ')}.`); return [...new Set(l)]; };
/** A day counts to its end (`end`) or from its beginning, where this computer is. */
function time(v, end) {
  const d = /^(\d{4})-(\d\d)-(\d\d)(?:[T ](\d\d):(\d\d))?$/.exec(v), t = !d ? new Date(NaN) : d[4] ? new Date(+d[1], d[2] - 1, +d[3], +d[4], +d[5]) : end ? new Date(+d[1], d[2] - 1, +d[3], 23, 59, 59, 999) : new Date(+d[1], d[2] - 1, +d[3]);
  if (Number.isNaN(t.getTime()) || t.getDate() !== +d[3] || t.getMonth() !== d[2] - 1) throw line(`"${one(v)}" is not a day. Write it like 2030-01-31.`); return t.getTime();
}
const whole = (v, what) => { const n = Number(v); if (!/^\d{1,9}$/.test(v) || !Number.isSafeInteger(n)) throw line(`${what} needs a whole number.`); return n; };
const none = (v, work) => v === undefined ? undefined : /^(none|no)$/i.test(v) ? null : work(v);
const until = u => (u ? `until ${when(u)}` : 'no end date'), hours = h => h && `${count(h, 'hour', 'hours')} without internet`;
const limitsSaid = l => [l.paused && 'paused', l.from && `opens from ${when(l.from)}`, l.days && `${count(l.days, 'day', 'days')} from the first opening`, l.times && `can be opened ${count(l.times, 'time', 'times')}`].filter(Boolean).join(', ') || 'no limits';
const past = l => l.map(x => `${when(x.at)}  ${one(x.who ?? 'someone')}: ${one(x.what)}${x.title ? `, ${one(x.title)}` : ''}${x.about && x.about !== x.title ? ` (${one(x.about)})` : ''}`);
const cut = more => (more ? 'There is more than is shown here.' : '');

/* ---- the answers of the server's ready questions */
const ROW = {
  who: r => `${one(r.person)}: ${may(r.rights)}, ${until(r.until)}`, what: r => `${one(r.title)}: ${may(r.rights)}, ${until(r.until)}`, print: r => `${one(r.person)}: ${one(r.title)}, ${until(r.until)}`, ending: r => `${when(r.until)}  ${one(r.person)}: ${one(r.title)}`,
  unopened: r => `${one(r.title)} (${one(r.owner)}), ${r.opened ? `last opened ${day(r.opened)}` : `never opened, here since ${day(r.created)}`}`, stale: r => `${one(r.person)}: ${r.off ? 'the account is off' : r.seen ? `last seen ${day(r.seen)}` : 'not seen'}, still has ${r.more ? 'more than ' : ''}${count(r.documents, 'document', 'documents')}`,
  copies: r => `${one(r.person)}, ${one(r.label)}: ${one(r.title)}, until ${day(r.until)} at the latest`, changes: r => past([r])[0],
};
const TITLE = {
  who: q => `Who can open ${q.doc}${q.person ? `, only ${q.person}` : q.group ? `, in ${q.group}` : ''}:`, what: q => `What ${q.person ?? q.group} can open:`, print: q => `Who may ${RIGHTS[q.right]}${q.doc ? ` ${q.doc}` : ''}${q.person ? `, only ${q.person}` : q.group ? `, in ${q.group}` : ''}:`, ending: q => `Access that ends within ${count(q.days, 'day', 'days')}:`, unopened: q => `Not opened for ${count(q.days, 'day', 'days')}:`,
  stale: q => `Off, or not seen for ${count(q.days, 'day', 'days')}, and still with access:`, copies: () => 'Copies that may remain after access ended:', changes: q => `What changed in ${count(q.days, 'day', 'days')}${q.person ? `, by or about ${q.person}` : ''}${q.doc ? `, on ${q.doc}` : ''}:`,
};
async function answer(a, ask, note) {
  let about; const { rows, more } = await gather(async after => { const r = await a.call('POST', 'reports/answer', { ...ask, ...(after && { after }) }); about ??= r.about; return [r.rows, r.after]; });
  const q = { ...Object.fromEntries(Object.entries(about).map(([k, v]) => [k, typeof v === 'string' ? one(v) : v])), doc: about.doc && one(about.doc.title) };
  return { out: list([TITLE[ask.id](q), ...(rows.length ? rows.map(r => `  ${ROW[ask.id](r)}`) : [more ? '  Nothing found so far.' : ask.id === 'who' ? '  Nobody.' : '  Nothing.']), cut(more), note]), data: { about, rows, more } };
}

/* ---- the inputs that come again and again */
const DOC = { name: 'document', type: 'text', required: true, positional: true, what: 'Its title, or a part of it' }, WHO = { name: 'who', type: 'text', required: true, positional: true, what: 'A person or a group' }, SOME = { ...WHO, required: false, what: 'Only this person or group; everyone if left out' };
const COL = { name: 'collection', type: 'text', required: true, positional: true, what: 'Its name, or a part of it' }, GROUP = { name: 'group', type: 'text', required: true, positional: true, what: 'The name of the group' }, FIND = { name: 'find', type: 'text', positional: true, what: 'Letters in the name' };
const GIVES = [{ name: 'may', type: 'text', what: `What they may do besides reading, with commas: ${Object.keys(RIGHTS).join(', ')}` }, { name: 'until', type: 'text', what: 'The last day, such as 2030-01-31; no end if left out' }, { name: 'offline', type: 'number', what: 'Hours it can be read without internet; 0 if left out' }];
const given = v => ({ rights: rightsOf(v.may), until: v.until === undefined ? null : time(v.until, true), offline: v.offline ?? 0 }), giveSaid = g => [`They may ${may(g.rights)}`, until(g.until), hours(g.offline)].filter(Boolean).join(', ');
const names = w => (!w ? {} : w.group === undefined ? { people: [w.name] } : { groups: [w.group] });

const documentRows = ({ rows, more }) => ({ out: list([rows.length ? count(rows.length, 'document:', 'documents:') : 'No document.', ...rows.map(d => `  ${one(d.title)} (${one(d.owner)}, ${day(d.created)})${d.closed ? ', closed to everyone' : ''}`), more && 'There are more. Write letters of the title to find one.']), data: { documents: rows.map(({ id, title, owner, created, closed }) => ({ id, title, owner, created, closed })), more } });
const openSaid = (d, l, more, extra = []) => list([`Who can open ${one(d.title)}:`, ...(l.length ? l.map(p => `  ${one(p.name)}: ${may(p.rights)}, ${until(p.until)}`) : ['  Nobody.']), d.closed && 'It is closed to everyone.', ...extra, cut(more)]);
const limitsFrom = async (a, v, change) => { const d = await docOf(a, v.document), w = v.who ? await whoOf(a, v.who) : null; return { d, w, ...change }; };
const HEALTH = {
  database: x => x.ok === false ? 'The database is damaged. Stop the server and restore the last backup.' : x.ok ? 'The database is in order.' : 'The database is not checked yet.', backup: x => x.problem ? `The last backup failed: ${one(x.problem)}` : x.oldKeys ? 'The main key was changed after the last backup. Make a new one.' : x.at ? `The last backup was made on ${day(x.at)}.` : 'There is no backup yet.',
  disk: x => x.bytes === null ? 'The disk of the server is not reachable.' : `The disk of the server has ${Math.round(x.bytes / 1024 ** 3)} GB free.`, backupdisk: x => x.bytes === null ? 'The folder for backups is not reachable.' : `The disk for backups has ${Math.round(x.bytes / 1024 ** 3)} GB free.`,
  https: x => x.https ? 'The way here is protected (https).' : 'Only this computer can use it, without https.', admins: x => `${count(x.n, 'person manages', 'people manage')} this server.${x.care ? ' Make a second one.' : ''}`, codes: x => `${x.n} of ${x.of} use a phone code.${x.bare ? ` ${count(x.bare, 'manager has', 'managers have')} none.` : ''}`, running: x => `It runs since ${when(x.since)}, version ${one(x.version)}.`,
};
/** What a change takes away from whom, counted by the server (its "What will happen"). */
const effect = async (a, about) => { const r = await a.call('POST', 'preview', about), n = (x, c, o, m) => `${c ? 'more than ' : ''}${count(x, o, m)}`; return { r, text: r.people ? `${n(r.people, r.cut, 'person', 'people')} can no longer open ${n(r.documents, r.cut, 'document', 'documents')}: ${r.lose.slice(0, 5).map(x => one(x.name)).join(', ')}${r.people > 5 ? ' and others' : ''}.${r.keep ? ` ${count(r.keep, 'person', 'people')} can still open it another way.` : ''}${r.devices ? ` ${count(r.devices, 'device', 'devices')} may keep a copy until ${day(r.until)}.` : ''}` : r.cut ? 'Too much to look through: someone may lose access.' : 'Nobody loses anything now.' }; };

const ALL = [
  { name: 'documents', group: 'Look', what: 'Lists documents, the newest first, or finds some by letters in their title', inputs: [FIND], outputs: ['documents', 'more'], example: 'documents plan', work: async (a, v) => documentRows(await docs(a, v.find)), helper: async (a, v) => documentRows(await docs(a, v.find)) },
  { name: 'who', group: 'Look', what: 'Says who can open a document now, whichever way they got it', inputs: [DOC], outputs: ['document', 'people', 'more'], example: 'who "Summer plan"',
    async work(a, v) { const d = await docOf(a, v.document), { data: r } = await answer(a, { id: 'who', doc: d.id }), l = r.rows.map(x => ({ name: x.person, rights: x.rights, until: x.until, offline: x.offline })); return { out: openSaid(d, l, r.more), data: { document: { id: d.id, title: d.title, closed: d.closed }, people: l, more: r.more } }; },
    async helper(a, v) { const d = await docOf(a, v.document); let first; const { rows, more } = await gather(async after => { const r = await a.call('GET', `assistant/documents/${d.id}/people${query({ after })}`); first ??= r; return [r.canOpen, r.next]; }); return { out: openSaid({ ...d, ...first.document }, rows, more, [`Limits: ${limitsSaid(first.limits)}.`]), data: { document: first.document, people: rows, limits: first.limits, more } }; } },
  { name: 'what', group: 'Look', what: 'Says what a person or a group can open now', inputs: [WHO], outputs: ['about', 'rows', 'more'], example: 'what Ben',
    work: async (a, v) => { const w = await whoOf(a, v.who); return answer(a, { id: 'what', ...(w.group === undefined ? { person: w.name } : { group: w.group }) }); },
    async helper(a, v) { const w = await whoOf(a, v.who); if (w.group !== undefined) throw new Wrong('An assistant can look up one person here, not a group.'); let name; const { rows, more } = await gather(async after => { const r = await a.call('GET', `assistant/person${query({ name: w.name, after })}`); name = r.name; return [r.canOpen, r.next]; }); return { out: list([`What ${one(name)} can open:`, ...(rows.length ? rows.map(r => `  ${ROW.what(r)}`) : ['  Nothing.']), cut(more)]), data: { about: { person: name }, rows, more } }; } },
  { name: 'limits', group: 'Look', what: 'Says which limits a document has: from when, how many days, how often, paused', inputs: [DOC, SOME], outputs: ['document', 'from', 'days', 'times', 'paused'], example: 'limits "Summer plan"',
    async work(a, v) { const { d, w } = await limitsFrom(a, v), l = await a.call('GET', `docs/${d.id}/limits${query(w ?? {})}`); return { out: list([`${one(d.title)}${w ? `, for ${said(w)}` : ''}: ${limitsSaid(l)}.`, l.shut && 'It is shut by the lockdown.', !w && l.most && `Opened up to ${count(l.most, 'time', 'times')} by one person.`]), data: { document: { id: d.id, title: d.title }, ...w, from: l.from, days: l.days, times: l.times, paused: l.paused, lockdown: l.shut } }; },
    async helper(a, v) { if (v.who) throw new Wrong('An assistant sees the limits for everyone only.'); const d = await docOf(a, v.document), { limits: l } = await a.call('GET', `assistant/documents/${d.id}/people`); return { out: `${one(d.title)}: ${limitsSaid(l)}.`, data: { document: { id: d.id, title: d.title }, ...l } }; } },
  { name: 'readers', group: 'Look', what: 'Says who has opened a document and, if they were asked to, who confirmed that they read it', inputs: [DOC], outputs: ['document', 'opened', 'asked', 'confirmed', 'waiting', 'more'], example: 'readers "Summer plan"',
    async work(a, v) {
      const d = await docOf(a, v.document), o = await gather(async after => { const r = await a.call('GET', `docs/${d.id}/limits/people${query({ after })}`); return [r.people, r.more ? r.people.at(-1).id : null]; }), opened = o.rows.filter(p => p.first).map(p => ({ name: p.name, first: p.first })), { on } = await a.call('GET', `receipts/${d.id}`);
      const c = on ? await gather(async after => { const r = await a.call('GET', `receipts/${d.id}/people${query({ after })}`); return [r.people, r.next]; }) : { rows: [], more: false }, yes = c.rows.filter(p => p.at), no = c.rows.filter(p => !p.at);
      return { out: list([opened.length ? `Opened ${one(d.title)}:` : `Nobody has opened ${one(d.title)} yet.`, ...opened.map(p => `  ${one(p.name)}, first on ${when(p.first)}`), on ? (yes.length ? 'Confirmed that they read it:' : 'Nobody confirmed that they read it yet.') : 'Nobody was asked to confirm that they read it.', ...yes.map(p => `  ${one(p.name)}, ${when(p.at)}`), no.length && `Not confirmed yet: ${no.slice(0, 50).map(p => one(p.name)).join(', ')}${no.length > 50 ? ` and ${no.length - 50} more` : ''}`, cut(o.more || c.more)]), data: { document: { id: d.id, title: d.title }, opened, asked: on, confirmed: yes, waiting: no.map(p => p.name), more: o.more || c.more } };
    } },
  { name: 'requests', group: 'Look', what: 'Lists who asks for access and still waits for an answer', inputs: [], outputs: ['requests', 'more'], example: 'requests',
    async work(a) { const { rows, more } = await gather(async after => { const r = await a.call('GET', `requests${query({ after })}`); return [r.asks, r.next]; }); return { out: list([rows.length ? 'They ask for access (answer with: yes NUMBER, or: no NUMBER)' : 'Nobody is waiting for an answer.', ...rows.map(r => `  ${r.id}  ${one(r.name)}: ${one(r.title)}, ${when(r.at)}${r.message ? `, "${one(r.message)}"` : ''}`), cut(more)]), data: { requests: rows.map(({ id, doc, title, name, message, at }) => ({ id, document: doc, title, name, message, at })), more } }; },
    async helper(a) { const { rows, more } = await gather(async after => { const r = await a.call('GET', `assistant/questions${query({ after })}`); return [r.questions, r.next]; }); return { out: list([rows.length ? 'They ask for access (only a person can answer):' : 'Nobody is waiting for an answer.', ...rows.map(r => `  ${one(r.name)}: ${one(r.title)}, ${when(r.at)}${r.message ? `, "${one(r.message)}"` : ''}`), cut(more)]), data: { requests: rows, more } }; } },
  { name: 'collections', group: 'Look', what: 'Lists collections: documents that are shared together', inputs: [FIND], outputs: ['collections', 'more'], example: 'collections', work: (a, v) => collectionRows(a, v), helper: (a, v) => collectionRows(a, v) },
  { name: 'collection', group: 'Look', what: 'Shows one collection: its documents and who it is shared with', inputs: [COL], outputs: ['collection', 'documents', 'people', 'more'], example: 'collection Contracts',
    async work(a, v) { const c = await collectionOf(a, v.collection), d = await gather(async after => { const r = await a.call('GET', `collections/${c.id}/docs${query({ after })}`); return [r.docs, r.more ? r.docs.at(-1).id : null]; }), p = await gather(async after => { const r = await a.call('GET', `collections/${c.id}/people${query({ after })}`); return [r.people, r.more ? r.people.at(-1).id : null]; }), on = p.rows.filter(x => !x.revoked);
      return { out: list([`${one(c.name)}, of ${one(c.owner)}`, 'Documents:', ...(d.rows.length ? d.rows.map(x => `  ${one(x.title)}${x.revoked ? ', closed to everyone' : ''}`) : ['  None.']), 'Shared with:', ...(on.length ? on.map(x => `  ${x.group ? 'group ' : ''}${one(x.name)}: ${may(x.rights)}, ${until(x.until)}`) : ['  Nobody.']), cut(d.more || p.more)]), data: { collection: { id: c.id, name: c.name, owner: c.owner }, documents: d.rows.map(({ id, title }) => ({ id, title })), people: on.map(({ name, group, rights, until: u, offline }) => ({ name, group, rights, until: u, offline })), more: d.more || p.more } }; } },
  { name: 'people', group: 'Look', role: 'admin', what: 'Lists the accounts on this server', inputs: [FIND], outputs: ['people', 'more'], example: 'people',
    async work(a, v) { const w = fold(v.find ?? ''), l = (await a.call('GET', 'users')).users.filter(u => fold(u.name).includes(w)).map(u => ({ name: u.name, role: u.role, on: u.active })); return peopleRows(l.slice(0, MOST), l.length > MOST); },
    async helper(a, v) { const { rows, more } = await gather(async after => { const r = await a.call('GET', `assistant/people${query({ find: v.find, after })}`); return [r.people.map(u => ({ name: u.name, role: u.role, on: u.accountOn })), r.next]; }); return peopleRows(rows, more); } },
  { name: 'groups', group: 'Look', what: 'Lists the groups and who is in them', inputs: [FIND], outputs: ['groups', 'more'], example: 'groups', work: (a, v) => groupRows(a, v), helper: (a, v) => groupRows(a, v) },
  { name: 'history', group: 'Look', what: 'What happened, the newest first: on one document, or for an admin on all of them', inputs: [{ ...DOC, required: false, what: 'Only this document' }, { name: 'person', type: 'text', what: 'Only lines with this name' }, { name: 'from', type: 'text', what: 'From this day on, such as 2030-01-31' }, { name: 'to', type: 'text', what: 'Up to the end of this day' }, { name: 'changes', type: 'bool', what: 'Without who opened what and who signed in' }], outputs: ['history', 'more'], example: 'history --changes',
    async work(a, v) {
      const from = v.from === undefined ? undefined : time(v.from), to = v.to === undefined ? undefined : time(v.to, true) + 1;
      if (v.document === undefined) return historyRows(await gather(async before => { const r = await a.call('POST', 'reports/history', { person: v.person, from, to, before, ...(v.changes && { kind: 'changes' }) }); return [r.log, r.before]; }));
      const d = await docOf(a, v.document), w = fold(v.person ?? ''); return historyRows(await gather(async before => { const { log } = await a.call('GET', `docs/${d.id}/log${query({ changes: v.changes ? 1 : 0, before })}`); return [log.filter(x => (!w || fold(`${x.who} ${x.about ?? ''}`).includes(w)) && (from === undefined || x.at >= from) && (to === undefined || x.at < to)), log.length < 500 ? null : log.at(-1).id]; }), d);
    },
    async helper(a, v) { if (v.person ?? v.from ?? v.to) throw new Wrong('An assistant can look at the history of one document or of all, without --person, --from and --to.'); const d = v.document === undefined ? null : await docOf(a, v.document); return historyRows(await gather(async before => { const r = await a.call('GET', `assistant/${d ? `documents/${d.id}/` : ''}history${query({ changes: v.changes ? 1 : 0, before })}`); return [r.history, r.next]; }), d); } },
  { name: 'ask', group: 'Look', what: 'Answers a question about access in your own words', inputs: [{ name: 'question', type: 'text', required: true, positional: true, what: 'Such as: who can print' }], outputs: ['about', 'rows', 'more'], example: 'ask who can print',
    async work(a, v) {
      const r = await a.call('POST', 'reports/ask', { text: v.question }); if (!r.understood) throw new Wrong('Not understood. Try other words, or: help');
      if (r.missing) throw new Wrong(r.missing === 'doc' ? 'Which document? Put its title in the question.' : 'Which person or group? Put the name in the question.', 2);
      const midnight = n => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), d.getDate() - n).getTime(); }, { id, person, group, doc, days, right } = r, others = (r.choices ?? []).filter(c => c.kind === 'doc' ? c.id !== doc?.id : c.name !== r[c.kind]).map(c => one(c.title ?? c.name));
      return answer(a, { id, person, group, doc: doc?.id, days, right, ...(id === 'changes' && { from: midnight(days ?? 1) }) }, list([others.length && `Or did you mean: ${others.join(', ')}?`, r.odd && `Not understood: ${r.odd.map(one).join(', ')}. Look whether the rest is right.`]));
    } },
  { name: 'suggestions', group: 'Look', what: 'Lists changes that assistants suggested and that wait for a yes', inputs: [], outputs: ['suggestions', 'more'], example: 'suggestions',
    async work(a) { const { rows, more } = await gather(async after => { const r = await a.call('GET', `assistants/plans${query({ after })}`); return [r.plans, r.next]; }); return { out: list([rows.length ? 'They wait for your yes on the first page:' : 'No suggestion is waiting.', ...rows.map(p => `  ${one(p.name)}: ${one(p.reason)}, ${when(p.at)}`), cut(more)]), data: { suggestions: rows.map(({ id, state, name, reason, at }) => ({ id, state, name, reason, at })), more } }; },
    async helper(a) { const { plans } = await a.call('GET', 'assistant/plans'); return { out: list([plans.length ? 'Suggested with this key:' : 'Nothing was suggested with this key yet.', ...plans.map(p => `  ${p.id}  ${p.state}: ${one(p.reason)}`)]), data: { suggestions: plans, more: false } }; } },
  { name: 'health', group: 'Look', role: 'admin', what: 'Says whether the server is well: database, disk, backup and more', inputs: [], outputs: ['care', 'list'], example: 'health', time_s: 5,
    async work(a) { const { list: l } = await a.call('GET', 'health/all?wait=1'), care = l.filter(x => x.care), rows = x => `  ${HEALTH[x.id]?.(x) ?? one(x.id)}`; return { out: list([care.length ? `${count(care.length, 'thing needs', 'things need')} care:` : 'Everything is well.', ...care.map(rows), care.length && 'Good:', ...l.filter(x => !x.care).map(rows)]), data: { care: care.length, list: l } }; } },
  { name: 'backup', group: 'Look', role: 'admin', what: 'Says when the last backup was made and whether it worked', inputs: [], outputs: ['last', 'problem', 'oldKey'], example: 'backup',
    async work(a) { const s = await a.call('GET', 'status'); return { out: list([s.lastBackup ? `The last backup was made on ${when(s.lastBackup)}.` : 'There is no backup yet.', s.backupProblem && `The last one failed: ${one(s.backupProblem)}`, s.backupOldKeys && 'The main key was changed after it. Make a new one.', 'A backup is made on the server itself: node rights.mjs backup FILE']), data: { last: s.lastBackup, problem: s.backupProblem, oldKey: s.backupOldKeys } }; } },
  { name: 'file', group: 'Look', what: 'Says whether the locked file of a document is kept on the server, and its links', inputs: [DOC], outputs: ['document', 'on', 'file', 'links'], example: 'file "Summer plan"',
    async work(a, v) { const d = await docOf(a, v.document), r = await a.call('GET', `docs/${d.id}/file/about`); return { out: list([!r.on ? 'This server does not keep files.' : r.file ? `${one(d.title)}: the locked file is here, ${Math.max(1, Math.round(r.file.size / 1024))} KB, since ${day(r.file.at)}.${r.file.here ? '' : ' But it is missing on the disk.'}` : `${one(d.title)}: its file is not here.`, r.links.length && 'Links:', ...r.links.map((l, i) => `  ${i + 1}  until ${when(l.until)}, used ${count(l.used, 'time', 'times')}${l.times ? ` of ${l.times}` : ''}${l.live ? '' : ', no longer works'}`)]), data: { document: { id: d.id, title: d.title }, on: r.on, file: r.file, links: r.links } }; } },
  { name: 'me', group: 'Look', what: 'Says who you are here and what you may do', inputs: [], outputs: ['name', 'role'], example: 'me',
    async work(a) { const m = await a.call('GET', 'me'); return { out: `You are ${one(m.name)}. ${{ admin: 'You manage this server.', author: 'You share documents.', reader: 'You read what others share.' }[m.role] ?? ''}`, data: { name: m.name, role: m.role } }; },
    async helper(a) { const m = await a.call('GET', 'assistant/about'); return { out: `This is the assistant ${one(m.name)}, acting for ${one(m.actsFor)}, until ${day(m.until)}. ${{ look: 'It only looks things up.', suggest: 'It suggests changes, and a person says yes.', small: `It lets up to ${count(m.peopleADayByItself, 'person', 'people')} a day read by itself. Everything else waits for a yes.` }[m.may] ?? ''}`, data: { role: 'assistant', ...m } }; } },

  { name: 'give', group: 'Change', what: 'Lets a person or a group open a document. It takes the place of what they were given there before', inputs: [DOC, WHO, ...GIVES], example: 'give "Summer plan" Ben --may print',
    async plan(a, v) { const g = given(v), d = await docOf(a, v.document), w = await whoOf(a, v.who), had = d.people?.find(p => !p.revoked && !!p.group === (w.group !== undefined) && fold(p.name) === fold(w.group ?? w.name));
      return { icon: 'unlock', title: `Let ${said(w)} open ${one(d.title)}?`, text: list([`${giveSaid(g)}.`, had && `This takes the place of: ${may(had.rights)}, ${until(had.until)}${had.offline ? `, ${hours(had.offline)}` : ''}.`, d.closed && 'It is closed to everyone, so nobody can open it yet.']), yes: 'Let them open it', do: () => a.call('POST', `docs/${d.id}/people`, { ...w, ...g }), done: d.closed ? `${Said(w)} may open ${one(d.title)} once you open it again: it is closed to everyone.` : `${Said(w)} can open ${one(d.title)} now.`, data: { document: { id: d.id, title: d.title }, ...w, ...g } }; },
    async step(a, v) { const g = given(v), d = await docOf(a, v.document); return { do: 'give', documents: [d.id], ...names(await whoOf(a, v.who)), ...g, ...(g.until === null && { until: undefined }) }; } },
  { name: 'take', group: 'Change', what: 'Takes away what a person or a group was given on a document by name', inputs: [DOC, WHO], example: 'take "Summer plan" Ben',
    async plan(a, v) { const d = await docOf(a, v.document), w = await whoOf(a, v.who), about = { what: 'take', doc: d.id, name: w.group ?? w.name, group: w.group !== undefined }; return { icon: 'lock', title: `Take ${one(d.title)} away from ${said(w)}?`, text: 'You can give it back later.', yes: 'Take away', about, do: () => a.call('POST', `docs/${d.id}/revoke`, w), done: `Taken away from ${said(w)}: ${one(d.title)}.`, data: { document: { id: d.id, title: d.title }, ...w } }; },
    step: async (a, v) => ({ do: 'take', documents: [(await docOf(a, v.document)).id], ...names(await whoOf(a, v.who)) }) },
  { name: 'close', group: 'Change', what: 'Closes a document to everyone at once', inputs: [DOC], example: 'close "Summer plan"',
    async plan(a, v) { const d = await docOf(a, v.document); return { icon: 'lock', title: `Close ${one(d.title)} to everyone?`, text: 'Nobody can open it until you open it again.', yes: 'Close it', about: { what: 'close', doc: d.id }, do: () => a.call('PATCH', `docs/${d.id}`, { revoked: true }), done: `Closed to everyone: ${one(d.title)}.`, data: { document: { id: d.id, title: d.title } } }; },
    step: async (a, v) => ({ do: 'close', documents: [(await docOf(a, v.document)).id] }) },
  { name: 'open again', group: 'Change', what: 'Opens a closed document again for the people who had access', inputs: [DOC], example: 'open again "Summer plan"',
    async plan(a, v) { const d = await docOf(a, v.document); if (!d.closed) throw new Wrong(`${one(d.title)} is not closed.`); return { icon: 'unlock', title: `Open ${one(d.title)} again?`, text: 'Everyone who had access has it again.', yes: 'Open it again', do: () => a.call('PATCH', `docs/${d.id}`, { revoked: false }), done: `Open again: ${one(d.title)}.`, data: { document: { id: d.id, title: d.title } } }; } },
  { name: 'limit', group: 'Change', what: 'Sets limits on a document. What is left out stays; "none" takes a limit away', inputs: [DOC, SOME, { name: 'from', type: 'text', what: 'Opens from this day on, such as 2030-01-31, or none' }, { name: 'days', type: 'text', what: 'Days each person has from their first opening, or none' }, { name: 'times', type: 'text', what: 'How often each person may open it, or none' }], example: 'limit "Summer plan" --days 14',
    async plan(a, v) { const l = limitOf(v), { d, w } = await limitsFrom(a, v), has = await a.call('GET', `docs/${d.id}/limits${query(w ?? {})}`), next = { ...has, ...l }; return { icon: 'clock', title: `Change the limits of ${one(d.title)} for ${w ? said(w) : 'everyone'}?`, text: list([`From now on: ${limitsSaid(next)}.`, `Until now: ${limitsSaid(has)}.`, l.times && has.most > l.times && `Someone opened it ${count(has.most, 'time', 'times')} already.`]), yes: 'Change', do: () => a.call('POST', `docs/${d.id}/limits`, { ...w, ...l }), done: `Limits of ${one(d.title)}${w ? ` for ${said(w)}` : ''}: ${limitsSaid(next)}.`, data: { document: { id: d.id, title: d.title }, ...w, ...l } }; },
    async step(a, v) { const l = limitOf(v), { d, w } = await limitsFrom(a, v); return { do: 'limit', documents: [d.id], ...names(w), ...l }; } },
  ...[['pause', true], ['resume', false]].map(([name, on]) => ({ name, group: 'Change', what: on ? 'Pauses a document, for everyone or for one person or group' : 'Ends a pause', inputs: [DOC, SOME], example: `${name} "Summer plan"`,
    async plan(a, v) { const { d, w } = await limitsFrom(a, v), whom = w ? said(w) : 'everyone'; return { icon: on ? 'power' : 'unlock', title: on ? `Pause ${one(d.title)} for ${whom}?` : `End the pause of ${one(d.title)} for ${whom}?`, text: on ? 'They cannot open it until you end the pause.' : 'It opens again for whoever may open it.', yes: on ? 'Pause' : 'End the pause', do: () => a.call('POST', `docs/${d.id}/limits`, { ...w, paused: on }), done: `${on ? 'Paused' : 'No longer paused'} for ${whom}: ${one(d.title)}.`, data: { document: { id: d.id, title: d.title }, ...w, paused: on } }; },
    async step(a, v) { const { d, w } = await limitsFrom(a, v); return { do: 'pause', documents: [d.id], ...names(w), on }; } })),
  { name: 'yes', group: 'Change', what: 'Says yes to someone who asks for access: they may read the document', inputs: [{ name: 'request', type: 'number', required: true, positional: true, what: 'Its number, from: requests' }, { name: 'word', type: 'text', what: 'A word to them' }], example: 'yes 12', plan: (a, v) => reply(a, v, true) },
  { name: 'no', group: 'Change', what: 'Says no to someone who asks for access', inputs: [{ name: 'request', type: 'number', required: true, positional: true, what: 'Its number, from: requests' }, { name: 'word', type: 'text', what: 'A word to them' }], example: 'no 12', plan: (a, v) => reply(a, v, false) },

  { name: 'collection new', group: 'Collections and groups', what: 'Makes an empty collection', inputs: [{ ...COL, what: 'Its name' }], example: 'collection new Contracts', plan: async (a, v) => ({ icon: 'plus', title: `Make the collection ${one(v.collection)}?`, text: '', yes: 'Make it', do: () => a.call('POST', 'collections', { name: v.collection }), done: `Made: ${one(v.collection)}.`, data: { collection: v.collection } }) },
  ...[['collection in', true], ['collection out', false]].map(([name, on]) => ({ name, group: 'Collections and groups', what: on ? 'Puts a document in a collection' : 'Takes a document out of a collection', inputs: [COL, DOC], example: `${name} Contracts "Summer plan"`,
    async plan(a, v) { const c = await collectionOf(a, v.collection), d = await docOf(a, v.document); return { icon: 'copy', title: on ? `Put ${one(d.title)} in ${one(c.name)}?` : `Take ${one(d.title)} out of ${one(c.name)}?`, text: on ? 'Everyone the collection is shared with can then open it.' : 'Who could open it only through the collection no longer can.', yes: on ? 'Put it in' : 'Take it out', do: () => a.call('POST', `collections/${c.id}/docs`, on ? { add: [d.id] } : { remove: [d.id] }), done: `${one(d.title)} is ${on ? 'in' : 'out of'} ${one(c.name)}.`, data: { collection: { id: c.id, name: c.name }, document: { id: d.id, title: d.title }, in: on } }; },
    step: async (a, v) => ({ do: on ? 'put_in' : 'take_out', collection: (await collectionOf(a, v.collection)).id, documents: [(await docOf(a, v.document)).id] }) })),
  { name: 'collection give', group: 'Collections and groups', what: 'Shares a collection: they can open what is in it now and later', inputs: [COL, WHO, ...GIVES], example: 'collection give Contracts "Garden club"',
    async plan(a, v) { const g = given(v), c = await collectionOf(a, v.collection), w = await whoOf(a, v.who), { has } = await a.call('GET', `collections/${c.id}/has${query(w)}`); return { icon: 'unlock', title: `Share ${one(c.name)} with ${said(w)}?`, text: list([`${giveSaid(g)}, on ${count(c.documents, 'document', 'documents')} and every one that is put in later.`, has && `This takes the place of: ${may(has.rights)}, ${until(has.until)}.`]), yes: 'Share it', do: () => a.call('POST', `collections/${c.id}/people`, { ...w, ...g }), done: `${one(c.name)} is shared with ${said(w)}.`, data: { collection: { id: c.id, name: c.name }, ...w, ...g } }; } },
  { name: 'collection take', group: 'Collections and groups', what: 'Stops sharing a collection with a person or a group', inputs: [COL, WHO], example: 'collection take Contracts Ben',
    async plan(a, v) { const c = await collectionOf(a, v.collection), w = await whoOf(a, v.who); return { icon: 'lock', title: `Stop sharing ${one(c.name)} with ${said(w)}?`, text: 'What they could open only through it, they no longer can.', yes: 'Stop sharing', do: () => a.call('POST', `collections/${c.id}/revoke`, w), done: `${one(c.name)} is no longer shared with ${said(w)}.`, data: { collection: { id: c.id, name: c.name }, ...w } }; } },
  { name: 'group new', group: 'Collections and groups', role: 'admin', what: 'Makes an empty group', inputs: [{ ...GROUP, what: 'Its name' }], example: 'group new "Garden club"', plan: async (a, v) => ({ icon: 'group', title: `Make the group ${one(v.group)}?`, text: '', yes: 'Make it', do: () => a.call('POST', 'groups', { name: v.group }), done: `Made: ${one(v.group)}.`, data: { group: v.group } }) },
  ...[['group in', true], ['group out', false]].map(([name, on]) => ({ name, group: 'Collections and groups', role: 'admin', what: on ? 'Puts a person in a group' : 'Takes a person out of a group', inputs: [GROUP, { name: 'person', type: 'text', required: true, positional: true, what: 'The name of the person' }], example: `${name} "Garden club" Ben`,
    async plan(a, v) { const g = await groupOf(a, v.group), w = await whoOf(a, `person ${v.person}`), inside = g.members.some(m => fold(m) === fold(w.name)); if (inside === on) throw new Wrong(`${one(w.name)} is ${on ? 'already in' : 'not in'} ${one(g.name)}.`); return { icon: 'group', title: on ? `Put ${one(w.name)} in ${one(g.name)}?` : `Take ${one(w.name)} out of ${one(g.name)}?`, text: on ? 'They can then open whatever the group may open.' : 'They can no longer open what only this group may.', yes: on ? 'Put in' : 'Take out', ...(!on && { about: { what: 'leave', group: g.id, name: w.name } }), do: () => a.call('POST', `groups/${g.id}/members`, { name: w.name, on }), done: `${one(w.name)} is ${on ? 'in' : 'out of'} ${one(g.name)}.`, data: { group: { id: g.id, name: g.name }, person: w.name, in: on } }; } })),

  { name: 'link new', group: 'Links', what: 'Makes a link to the locked file of a document. To open the file a person still signs in', inputs: [DOC, { name: 'until', type: 'text', required: true, what: 'The last day it works, such as 2030-01-31' }, { name: 'times', type: 'number', what: 'How often it can be used; no limit if left out' }], outputs: ['address', 'until', 'times'], example: 'link new "Summer plan" --until 2030-01-31',
    async plan(a, v) { const u = time(v.until, true), d = await docOf(a, v.document); return { icon: 'send', title: `Make a link to ${one(d.title)}?`, text: `It works until ${when(u)}${v.times ? `, ${count(v.times, 'time', 'times')}` : ''}. The link is shown once.`, yes: 'Make the link', do: async () => { const r = await a.call('POST', `docs/${d.id}/file/links`, { until: u, ...(v.times && { times: v.times }) }); return { address: `${a.site}/view#file=${r.secret}`, until: r.until, times: r.times }; }, done: r => `Send this link:\n${r.address}` }; } },
  { name: 'link end', group: 'Links', what: 'Ends a link to a file', inputs: [DOC, { name: 'link', type: 'number', required: true, positional: true, what: 'Which one, from: file DOCUMENT' }], example: 'link end "Summer plan" 1',
    async plan(a, v) { const d = await docOf(a, v.document), l = (await a.call('GET', `docs/${d.id}/file/about`)).links[v.link - 1]; if (!l) throw new Wrong('There is no such link. Look with: file DOCUMENT'); return { icon: 'close', title: `End link ${v.link} to ${one(d.title)}?`, text: `Made ${when(l.created)} by ${one(l.who)}, used ${count(l.used, 'time', 'times')}.`, yes: 'End it', do: () => a.call('DELETE', `docs/${d.id}/file/links/${l.id}`), done: 'The link no longer works.', data: { document: { id: d.id, title: d.title }, link: l.id } }; } },
  { name: 'help', group: 'Look', what: 'Lists the commands, or explains one', inputs: [{ name: 'command', type: 'text', positional: true, what: 'The command to explain' }], outputs: ['commands'], example: 'help give', work: help, helper: help },
];
const limitOf = v => { const l = { from: none(v.from, x => time(x)), days: none(v.days, x => whole(x, '--days')), times: none(v.times, x => whole(x, '--times')) }; for (const k of Object.keys(l)) if (l[k] === undefined) delete l[k]; if (!Object.keys(l).length) throw line('Say which limit: --from, --days or --times.'); if (l.days === 0 || l.times === 0) throw line('Write "none" to take a limit away.'); return l; };
async function collectionRows(a, v) { const { rows, more } = await gather(async after => { const r = await a.call('GET', `${a.helper ? 'assistant/' : ''}collections${query({ find: v.find, after })}`); return [r.collections, a.helper ? r.next : r.more ? r.collections.at(-1).id : null]; }); return { out: list([rows.length ? 'Collections:' : 'No collection.', ...rows.map(c => `  ${one(c.name)} (${one(c.owner)}), ${count(c.documents, 'document', 'documents')}`), cut(more)]), data: { collections: rows, more } }; }
async function groupRows(a, v) { const w = fold(v.find ?? ''), l = (await groupsOf(a)).filter(g => fold(g.name).includes(w)), some = l.slice(0, MOST); return { out: list([some.length ? 'Groups:' : 'No group.', ...some.map(g => { const m = g.members ?? [], n = g.people ?? m.length; return `  ${one(g.name)}, ${count(n, 'person', 'people')}${m.length ? `: ${m.slice(0, 20).map(one).join(', ')}${n > 20 ? ' and others' : ''}` : ''}`; }), cut(l.length > MOST)]), data: { groups: some.map(({ name, members }) => ({ name, members })), more: l.length > MOST } }; }
const peopleRows = (rows, more) => ({ out: list([rows.length ? 'People:' : 'Nobody with this name.', ...rows.map(u => `  ${one(u.name)}, ${{ reader: 'reads', author: 'shares', admin: 'manages' }[u.role] ?? one(u.role)}${u.on ? '' : ', account is off'}`), cut(more)]), data: { people: rows, more } });
const historyRows = ({ rows, more }, d) => ({ out: list([d && `${one(d.title)}:`, ...(rows.length ? past(rows) : ['Nothing.']), cut(more)]), data: { history: rows.map(({ at, who, what, title, about }) => ({ at, who, what, title, about })), more } });
async function reply(a, v, yes) {
  const { rows } = await gather(async after => { const r = await a.call('GET', `requests${query({ after })}`); return [r.asks, r.next]; }, 1000), r = rows.find(x => x.id === v.request); if (!r) throw new Wrong('Nobody is waiting under this number. Look with: requests');
  return { icon: yes ? 'unlock' : 'close', title: yes ? `Let ${one(r.name)} read ${one(r.title)}?` : `Say no to ${one(r.name)}?`, text: list([!yes && `They asked for ${one(r.title)}.`, r.message && `They wrote: "${one(r.message)}"`]), yes: yes ? 'Let them read it' : 'Say no', do: () => a.call('POST', `requests/${r.id}/answer`, { yes, ...(v.word && { word: v.word }) }), done: yes ? `${one(r.name)} can read ${one(r.title)} now.` : `${one(r.name)} was told no.`, data: { request: r.id, name: r.name, title: r.title, yes } };
}

/* ---- the catalog */
for (const c of ALL) { c.needs = c.plan ? 'act' : 'look'; c.outputs ??= ['done']; if (c.plan) c.changes = 'setting'; }
const usable = ({ helper, role } = {}) => ALL.filter(c => (!helper || c.helper || c.step) && !(c.role === 'admin' && role && role !== 'admin'));
/** The commands as data, in the fields of MindBot's ShellTool. `helper`: those an assistant's key can use. */
export const catalog = (who = {}) => usable(who).filter(c => !who.needs || c.needs === who.needs).map(({ name, group, what, inputs, needs, outputs, changes, time_s }) => ({ name, group, what, needs, inputs: inputs.map(i => ({ ...i })), outputs, ...(changes && { changes }), ...(time_s && { time_s }) }));
/** Lines to begin with, for people who never typed one. */
export const EXAMPLES = [['My documents', 'documents'], ['Who waits for an answer?', 'requests'], ['Who may print?', 'ask who may print'], ['What changed since yesterday?', 'ask what changed since yesterday'], ['All commands', 'help']];
export const usage = c => [c.name, ...c.inputs.filter(i => i.positional).map(i => (i.required ? i.name.toUpperCase() : `[${i.name.toUpperCase()}]`)), ...c.inputs.filter(i => !i.positional).map(i => { const s = `--${i.name}${i.type === 'bool' ? '' : ` ${i.name.toUpperCase()}`}`; return i.required ? s : `[${s}]`; })].join(' ');
async function help(a, v) {
  const l = usable(a);
  if (v.command === undefined) return { out: list([...[...new Set(l.map(c => c.group))].flatMap(g => [`${g}:`, ...l.filter(c => c.group === g).map(c => `  ${c.name}: ${c.what}`)]), 'Names of more than one word go in "...". To see how one is written: help give']), data: { commands: catalog(a) } };
  const w = fold(v.command), c = l.find(x => x.name === w); if (!c) { const n = nearest(w, l.map(x => x.name)); throw line(`There is no command "${one(v.command)}".${n ? ` Did you mean: ${n}` : ''}`); }
  return { out: list([c.what + '.', '', `  ${usage(c)}`, '', ...c.inputs.map(i => `  ${i.positional ? i.name.toUpperCase() : `--${i.name}`}: ${i.what}`), '', `For example: ${c.example}`]), data: { commands: catalog(a).filter(x => x.name === c.name) } };
}

/** A line, or the words of one, as { command, values, json, yes }. */
export function parse(input, who = {}) {
  const words = typeof input === 'string' ? split(input) : input.map(t => ({ t: String(t), quoted: false })), l = usable(who), values = {}, rest = []; let json = false, yes = false, only = false;
  const names = l.map(c => c.name), plain = words.filter(w => w.quoted || !['--json', '--yes'].includes(w.t)), stop = plain.findIndex(w => w.quoted || w.t.startsWith('--')), first = plain.slice(0, stop < 0 ? 2 : Math.min(stop, 2)).map(w => fold(w.t)), name = [first.join(' '), first[0]].find(n => names.includes(n));
  if (!words.length) return { command: ALL.at(-1), values, json, yes };
  if (!name) {
    /* (--json and --yes alone are no command) */
    if (!plain.length) return { command: ALL.at(-1), values, json: words.some(w => w.t === '--json'), yes };
    const known = ALL.find(c => c.name === first.join(' ') || c.name === first[0]), n = first.length ? nearest(first.join(' '), names) ?? nearest(first[0], names) : null;
    throw line(known ? (who.helper ? `An assistant cannot do this: ${known.name}. A person does it on the server's page.` : `Only an admin can do this: ${known.name}.`) : `There is no command "${one(plain[0].t)}".${n ? ` Did you mean: ${n}` : ' Write: help'}`);
  }
  const command = l.find(c => c.name === name), places = command.inputs.filter(i => i.positional); let left = name.split(' ').length;
  const put = (i, v) => {
    if (Object.hasOwn(values, i.name)) throw line(`"${i.name}" is there twice.`);
    if (typeof v === 'string' && v.length > 1000) throw line(`"${i.name}" is too long.`);
    values[i.name] = i.type === 'number' ? whole(v, i.name) : i.type === 'choice' && !i.choices.includes(v) ? (() => { throw line(`${i.name} is one of: ${i.choices.join(', ')}.`); })() : v;
  };
  for (let k = 0; k < words.length; k++) {
    const { t, quoted } = words[k];
    if (!only && !quoted && t === '--') { only = true; continue; }
    if (!only && !quoted && t.startsWith('--')) {
      const [, key, , own] = /^--([^=]*)(=([\s\S]*))?$/.exec(t); if (key === 'json' && own === undefined) { json = true; continue; } if (key === 'yes' && own === undefined) { yes = true; continue; }
      const i = command.inputs.find(x => x.name === key); if (!i) { const n = nearest(key, [...command.inputs.map(x => x.name), 'json', 'yes']); throw line(`${command.name} does not know --${one(key)}.${n ? ` Did you mean: --${n}` : ` Write: help ${command.name}`}`); }
      if (i.type === 'bool') { if (own !== undefined && !/^(true|false)$/.test(own)) throw line(`--${key} stands alone.`); put(i, own !== 'false'); continue; }
      const v = own ?? words[++k]?.t; if (v === undefined || v === '') throw line(`--${key} needs something after it.`); put(i, v); continue;
    }
    if (left) { left--; continue; } rest.push(t);
  }
  const free = places.filter(i => !Object.hasOwn(values, i.name));
  /* (with one name to give, its words need no quotes) */
  if (free.length === 1 && places.length === 1 && rest.length > 1) rest.splice(0, rest.length, rest.join(' '));
  if (rest.length > free.length) throw line(`That is one word too many. Put a name of more than one word in "...", as in: ${command.example}`);
  rest.forEach((t, i) => { if (t.trim()) put(free[i], t.trim()); });
  const missing = command.inputs.find(i => i.required && !Object.hasOwn(values, i.name)); if (missing) throw line(`${missing.positional ? missing.name.toUpperCase() : `--${missing.name}`} is missing. Write it like this: ${command.example}`);
  return { command, values, json, yes };
}

/** Does what a line says, and never throws.
 *  - `call(method, path, body)`: asks the server, under /api/. `site`: its address, for links. `role`: of the person.
 *  - `helper`: the caller has an assistant's key. What changes something is then sent as a suggestion that waits for a yes.
 *  - `confirm(plan)`: shows what would be done and asks. Without it, a change needs --yes in the line.
 *  Exit: 0 done, 1 refused or failed, 2 the line is not right, 3 it waits for a yes. */
export async function run(input, { call, site = '', role, helper = false, confirm, json = false }) {
  const a = { call, site, role, helper, strict: false };
  const end = (exit, out, data) => { const d = readable(data ?? {}); return { exit, out: json ? plainJson({ exit, ...(exit && exit !== 3 && { message: out }), data: d }, 1) : out, data: d }; };
  try {
    json ||= typeof input === 'string' ? /(^|\s)--json(\s|$)/.test(input) : input.includes('--json');
    const { command: c, values: v, yes } = parse(input, a);
    if (c.needs === 'look') { const r = await (helper ? c.helper : c.work)(a, v); return end(0, r.out, r.data); }
    if (helper) {
      const step = await c.step(a, v), r = await call('POST', 'assistant/plans', { reason: `Typed in a terminal: ${[c.name, ...c.inputs.filter(i => v[i.name] !== undefined).map(i => one(v[i.name]))].join(' ')}`.slice(0, 300), steps: [step] }), e = r.effect, n = (x, what) => x.people && `${count(x.people, 'person', 'people')} ${what}: ${x.names.slice(0, 5).map(one).join(', ')}${x.people > 5 ? ' and others' : ''}.`;
      return end(r.state === 'done' ? 0 : 3, list([r.state === 'done' ? 'Done. This was small enough to need no yes.' : 'Nothing is changed yet. It is a suggestion, and waits until a person says yes on the server\'s page.', ...r.steps.map(s => `  ${one(s.title)}${s.people?.length || s.groups?.length ? `: ${[...s.people, ...s.groups.map(g => `group ${g}`)].map(one).join(', ')}` : ''}`), n(e.gain, r.state === 'done' ? 'can open it now' : 'would be able to open it'), n(e.lose, 'would no longer be able to open it'), r.state !== 'done' && `Its number: ${r.id}. How it stands: suggestions`]), { state: r.state, suggestion: r.id, effect: e });
    }
    if (!confirm && !yes) throw line('This changes something. Look at the line once more and add --yes to do it.');
    a.strict = !confirm; const p = await c.plan(a, v), what = p.about && await effect(a, p.about);
    if (confirm && !await confirm({ ...p, effect: what?.text })) return end(1, 'Nothing was changed.', { done: false });
    const r = await p.do(); return end(0, typeof p.done === 'function' ? p.done(r) : p.done, { done: true, ...p.data, ...(typeof p.done === 'function' && r), ...(what && { people: what.r.people }) });
  } catch (e) { return end(e.exit ?? 1, e instanceof Wrong ? e.message : one(e.message), { ...e.data, ...(e.code && { code: e.code }) }); }
}

/** What Tab makes of a line: { line, choices }. Commands and names of inputs only; titles and names are asked for with `find(kind, text)`. */
export async function complete(text, who = {}, find = async () => []) {
  const l = usable(who).map(c => c.name), typed = fold(text), names = l.filter(n => n.startsWith(typed)), both = (l2, head = '', tail = ' ') => { if (!l2.length) return { line: text, choices: [] }; let same = l2[0]; for (const x of l2) while (!fold(x).startsWith(fold(same))) same = same.slice(0, -1); return { line: head + (l2.length === 1 ? l2[0] + tail : same), choices: l2.length > 1 ? l2 : [] }; };
  if (names.length && !(names.length === 1 && names[0] === typed && /\s$/.test(text))) return both(names);
  const c = usable(who).filter(x => typed.startsWith(`${x.name} `)).sort((x, y) => y.name.length - x.name.length)[0]; if (!c) return { line: text, choices: [] };
  const opt = /^(.*\s)--(\w*)$/s.exec(text); if (opt) return both(c.inputs.filter(i => !i.positional && i.name.startsWith(opt[2])).map(i => i.name), `${opt[1]}--`);
  const rest = text.trimStart().slice(c.name.length), last = /^(.*\s)("[^"]*|[^\s"]*)$/s.exec(rest); if (!last || /--\w+\s+$/.test(last[1])) return { line: text, choices: [] };
  let at; try { at = split(last[1]).length; } catch { return { line: text, choices: [] }; }
  const i = c.inputs.filter(x => x.positional)[at], kind = { document: 'doc', who: 'who', person: 'person', group: 'group' }[i?.name]; if (!kind || !last[2].replace('"', '')) return { line: text, choices: [] };
  const w = last[2].replace('"', ''), l2 = (await find(kind, w)).map(one).filter(x => fold(x).startsWith(fold(w)) && !x.includes('"')), head = `${c.name}${last[1]}`;
  if (l2.length !== 1) return { line: text, choices: l2 }; return { line: `${head}${/\s/.test(l2[0]) ? `"${l2[0]}"` : l2[0]} `, choices: [] };
}
