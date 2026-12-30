/* The admin page. The session lives in this tab only. Each screen has its own address after the #, so Back and Reload do
   what people expect. */
import { saidInAddress } from '/said.js';
import { signInForm } from '/code.js';
import { art, copied, how, maker, onlyHere } from '/how.js';
import PARTS from '/parts.js';
import { qrPicture } from '/qr.js';
import { $, btn, el, empty, face, faces, field, go, howToRead, ico, say, steps, sure, tag, tiles, week } from '/ui.js';

const RIGHTS = [['print', 'Print'], ['copy', 'Copy text'], ['fill', 'Fill in forms'], ['annotate', 'Comment'], ['edit', 'Edit'], ['assemble', 'Move pages'], ['ai', 'Use AI on it']];
const ALL = RIGHTS.map(r => r[0]), NAMES = Object.fromEntries(RIGHTS);
/* what most people want, in one press; anything else is the person's own choice */
const WAYS = [['read', 'read', 'Only read', 'Nothing else'], ['print', 'print', 'Read and print', 'On paper too'], ['form', 'fill', 'Fill in', 'Forms, and print'], ['all', 'edit', 'Everything', 'As if it were theirs'], ['own', 'settings', 'I choose', 'One by one']];
const GIVES = { read: [], print: ['print'], form: ['fill', 'print'], all: ALL };
const ROLES = [['reader', 'read', 'Reads', 'Opens what others share'], ['author', 'send', 'Shares', 'Protects documents too'], ['admin', 'settings', 'Manages', 'People, groups, everything']], ROLE = Object.fromEntries(ROLES.map(r => [r[0], r]));
const OFFLINE = [[0, 'No'], [1, '1 hour'], [24, '1 day'], [168, '7 days'], [720, '30 days']];
/* (to read before signing in, too) */
const openHow = () => location.hash === '#how';
/* (fourth: 1 for the few that also stand at the foot of a phone; the others are one press apart there, under tabs) */
const NAV = [['home', 'home', 'Home', , 1], ['docs', 'doc', 'Documents', 'author', 1], ['collections', 'copy', 'Collections', 'author'], ['people', 'people', 'People', 'admin', 1], ['groups', 'group', 'Groups', 'admin'], ['history', 'clock', 'History', 'admin', 1]];
/* (few names at the top, so everyone finds their way; what belongs together is one press apart) */
const TABS = [[['docs', 'Documents', 'author'], ['collections', 'Collections', 'author']], [['people', 'People', 'admin'], ['groups', 'Groups', 'admin']]];
const tabs = page => { const t = TABS.find(l => l.some(x => x[0] === page)); return t ? el('div', { className: 'halves tabs', role: 'navigation', 'aria-label': 'More of this' }, t.map(([p, text]) => el('a', { href: to(p), ...(p === page && { ariaCurrent: 'page' }) }, text))) : null; };
const UNDER = { doc: 'docs', give: 'docs', past: 'docs', share: 'docs', person: 'people', add: 'people', password: 'people', devices: 'people', group: 'groups' };

const main = $('main');
let token = sessionStorage.getItem('rights'), me = null, turn = 0;
const day = ms => new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }), clock = ms => new Date(ms).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
const count = (n, one, many) => `${n} ${n === 1 ? one : many}`, may = role => !role || me.role === 'admin' || me.role === role;
/* a chosen day counts to its end, in the time of this computer */
const endOf = d => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999).getTime();

async function api(method, path, body) {
  let r;
  try { r = await fetch(`/api/${path}`, { method, headers: { ...(token && { Authorization: `Bearer ${token}` }), ...(body && { 'Content-Type': 'application/json' }) }, body: body && JSON.stringify(body) }); }
  catch { throw new Error('The server does not answer.'); }
  const v = await r.json().catch(() => ({}));
  if (!r.ok) { if (r.status === 401 && token && !path.startsWith('sso/')) signedOut(); throw Object.assign(new Error(v.message ?? 'The server had a problem.'), { code: v.code }); }
  return v;
}
const outside = () => { if (!openHow()) return signIn(); say(''); main.replaceChildren(head('How it works', { up: ['home'] }), ...how()); scrollTo(0, 0); };
const signedOut = () => { token = me = null; turn++; sessionStorage.removeItem('rights'); $('header').hidden = true; document.body.classList.remove('inside'); signIn(); };
const signIn = () => signInForm({ title: org ?? 'PDFBrick Rights', about: 'Your documents, only for the people you choose.', send: v => api('POST', 'login', v), say, company, to: '/sso/start', done: async v => { token = v.token; sessionStorage.setItem('rights', token); await start(); } });

/* ---- going from screen to screen */
const at = () => location.hash.slice(1).split('/').map(decodeURIComponent), to = (...parts) => `#${parts.map(encodeURIComponent).join('/')}`;
/* (drawn before anything is said about it, or the new screen would clear the message) */
const move = (...parts) => { if (location.hash !== to(...parts)) history.pushState(null, '', to(...parts)); return show(); };
const link = (parts, className, ...kids) => el('a', { href: to(...parts), className }, ...kids);
/** The top of a screen: the way back, its name, and what can be made there. */
const head = (title, { up, face: pic, about, action } = {}) => el('div', { className: 'head' }, up ? link(up, 'button round', ico('back'), el('span', { className: 'unseen' }, 'Back')) : null, pic ?? null, el('div', { className: 'grow' }, el('h1', {}, title), about ? el('p', { className: 'soft' }, about) : null), action ?? null);
/** Runs an action with its button off and says how it went. `then`: the screen after it; without one, this screen again. */
const act = (work, done, then) => async e => {
  e.preventDefault(); const b = e.submitter ?? e.currentTarget, form = e.currentTarget.tagName === 'FORM' ? e.currentTarget : null; b.disabled = true;
  try { if (await work(form && new FormData(form), form) === false) return; if (token) await (then ? move(...then) : show()); if (done) say(done); } catch (x) { say(x.message, true); } finally { b.disabled = false; }
};
/** Something that is on or off, with what it does beside it. */
const toggle = (icon, title, text, on, change) => el('label', { className: 'line' }, ico(icon), el('span', { className: 'grow' }, el('b', {}, title), el('small', {}, text)), el('input', { type: 'checkbox', role: 'switch', checked: on, onchange: async e => { e.target.disabled = true; try { await change(e.target.checked); await show(); } catch (x) { e.target.checked = on; e.target.disabled = false; say(x.message, true); } } }));
const line = (icon, title, text, target) => { const kids = [ico(icon), el('span', { className: 'grow' }, el('b', {}, title), text ? el('small', {}, text) : null), ico('forward')]; return Array.isArray(target) ? link(target, 'line', ...kids) : el('button', { type: 'button', className: 'line', onclick: target }, ...kids); };

/* ---- documents */
let find = '', shown = 1;
async function someDocs() {
  const docs = []; let more = true;
  for (let i = 0; i < shown && more; i++) { const r = await api('GET', `docs?${new URLSearchParams({ ...(find && { find }), ...(docs.length && { after: docs.at(-1).id }) })}`); docs.push(...r.docs); more = r.more; }
  return { docs, more };
}
const oneDoc = async id => { const { docs } = await api('GET', `docs?${new URLSearchParams({ id })}`); if (!docs.length) throw new Error('This document is not here any more.'); return docs[0]; };
const now = p => !p.revoked && p.active !== false && !(p.until && p.until <= Date.now());
const state = p => p.revoked ? ['close', 'Taken away', 'off'] : p.active === false ? ['power', 'Account is off', 'off'] : p.until && p.until <= Date.now() ? ['clock', `Ended ${day(p.until)}`, 'off'] : p.until ? ['calendar', `Until ${day(p.until)}`, ''] : null;
const docRow = d => link(['doc', d.id], 'line', ico(d.revoked ? 'lock' : 'doc'), el('span', { className: 'grow' }, el('b', {}, d.title), el('small', {}, d.revoked ? 'Closed to everyone' : `${d.owner}, ${day(d.created)}`)), faces(d.people.filter(now)), ico('forward'));
/** Short cards, two beside each other where there is room. */
const notes = l => l.length ? el('div', { className: 'notes' }, l) : null;
/** A document as the sheet of paper it is: its title, and at the foot who may open it. */
const leaf = d => link(['doc', d.id], `leaf${d.revoked ? ' shut' : ''}`, el('span', {}, el('b', {}, d.title), d.revoked ? tag('lock', 'Closed', 'off') : null), el('span', { className: 'lines', 'aria-hidden': 'true' }), el('span', { className: 'foot' }, faces(d.people.filter(now)), el('small', {}, new Date(d.created).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }))));
const leaves = l => el('div', { className: 'leaves' }, l.map(leaf));
/* (the most common surprise of a first try) */
const hereOnly = () => el('section', { className: 'card' }, line('computer', 'For now, this works on this computer only', 'Files you protect now will never open on another one. See how to run it for others', ['how']));
const howTo = () => steps([['doc', 'Open the PDF', 'In PDFBrick on a computer'], ['people', 'Protect, For people', 'Choose who may open it'], ['send', 'Send the file', 'By mail, chat or a USB stick']]);

/* ---- the parts: each file in parts/ is given what the screens share, and says what it adds (src/parts/README.md) */
const cards = async (kind, ...about) => (await Promise.all(parts.map(p => p[kind]?.(...about)))).flat().filter(Boolean);
/* (a document's page stays short: what most people never need is folded away) */
let unfolded = false;
const extras = async d => { const l = await cards('docCards', d); return l.length ? el('details', { className: 'extras', open: unfolded, ontoggle: e => { unfolded = e.target.open; } }, el('summary', { className: 'card line' }, ico('settings'), el('span', { className: 'grow' }, el('b', {}, 'More choices'), el('small', {}, 'Limits, newer version, confirm reading, phone')), ico('plus')), ...l) : null; };
/** `sure`, with what the parts can tell of it before (src/parts/README.md: `before`). */
const sureOf = async (about, ...ask) => sure(...ask, await cards('before', about));
const PAGES = {
  async home() {
    const author = may('author'), admin = me.role === 'admin', d = new Date(), midnight = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    const [s, l, w, more] = await Promise.all([admin ? api('GET', 'status') : null, author ? api('GET', 'docs') : { docs: [] }, author ? api('GET', `week?from=${midnight}`) : null, cards('homeCards')]), { docs } = l;
    const door = (parts, icon, title, text) => el('a', { className: 'door', href: typeof parts === 'string' ? parts : to(...parts) }, el('span', { className: 'big' }, ico(icon)), el('b', {}, title), el('small', {}, text));
    const button = (href, icon, text, kind = '') => el('a', { href, className: `button ${kind}` }, ico(icon), el('span', {}, text));
    const part = (title, side, ...kids) => el('section', { className: 'part-of' }, el('div', { className: 'row' }, el('h2', { className: 'grow' }, title), side), ...kids);
    const hour = d.getHours(), n = s?.documents ?? docs.length, many = `${n}${!s && l.more ? ' or more' : ''}`;
    /* (a new server: what is still to do, until it is done) */
    const todo = s ? [[s.accounts > 1, 'team', 'Add your people', 'Everyone who reads or shares', ['add']], [n > 0, 'lock', 'Protect a first PDF', 'A minute in PDFBrick', ['share']], [!!s.lastBackup && !s.backupOldKeys, 'copy', 'Make a backup', 'So a broken PC loses nothing', ['backup']]] : [], did = todo.filter(x => x[0]).length, ready = did === todo.length;
    const others = [...new Map(docs.flatMap(x => x.people.filter(now)).filter(p => p.name !== me.name).map(p => [`${!!p.group}${p.name}`, p])).values()], opened = w?.days.reduce((a, b) => a + b, 0), old = s?.lastBackup && Date.now() - s.lastBackup > 7 * 86_400_000;
    const names = Array.from({ length: 7 }, (_, i) => new Date(d.getFullYear(), d.getMonth(), d.getDate() - 6 + i).toLocaleDateString(undefined, { weekday: 'short' }));
    const stat = (parts, kind, pic, title, text) => link(parts, `stat ${kind}`, pic, el('span', {}, el('b', {}, title), el('small', {}, text)));
    const safe = (kind, icon, title, text) => stat(['backup'], kind, el('span', { className: 'big' }, ico(icon)), title, text);
    return [el('section', { className: 'welcome' }, el('div', {}, el('h1', {}, `Good ${hour < 5 || hour > 17 ? 'evening' : hour < 12 ? 'morning' : 'afternoon'}, ${me.name.split(/\s+/)[0]}`),
      el('p', {}, !author ? 'Open a protected file you were sent. It asks here for its key.' : n ? `${many} ${n === 1 ? 'document is' : 'documents are'} locked. Only the people you chose can open ${n === 1 ? 'it' : 'them'}.` : 'Lock a PDF and choose who may open it. You can change your mind at any time.'),
      el('div', { className: 'row' }, author ? button(to('share'), 'send', 'Share a PDF', 'go') : null, button('/view', 'read', 'Read a document', author ? '' : 'go'))), art('welcome')),
    s?.backupProblem ? el('section', { className: 'card warned' }, line('warn', 'The last backup failed', s.backupProblem, ['backup'])) : s?.backupOldKeys ? el('section', { className: 'card warned' }, line('warn', 'Backup has the old key', 'The main key was changed after it. Make a new one.', ['backup'])) : null,
    notes(more),
    ready ? null : part('Getting started', el('span', { className: 'soft' }, `${did} of ${todo.length} done`), el('div', { className: 'goals' }, todo.map(([ok, pic, title, text, target]) => { const kids = [art(pic), el('b', {}, title), el('small', {}, ok ? 'Done' : text)]; return ok ? el('div', { className: 'goal done' }, ...kids, el('span', { className: 'badge' }, ico('check'))) : link(target, 'goal', ...kids); }))),
    author && n ? el('div', { className: 'stats' }, stat(admin ? ['history'] : ['docs'], '', week(w.days, names), opened ? `Opened ${count(opened, 'time', 'times')}` : 'Not opened yet', 'In the last 7 days'),
      others.length ? stat(admin ? ['people'] : ['docs'], '', faces(others), admin ? count(s.accounts, 'person', 'people') : 'Your readers', admin ? 'Can sign in here' : 'They can open what you share') : null,
      !s?.lastBackup || s.backupProblem || s.backupOldKeys ? null : safe(old ? 'bad' : 'good', old ? 'warn' : 'shield', old ? 'The backup is old' : 'Backed up', `Last one ${day(s.lastBackup)}`)) : null,
    docs.length ? part('Newest documents', link(['docs'], 'more', 'See all'), leaves(docs.slice(0, 4))) : null,
    author ? null : howToRead(),
    part('More to do', null, el('div', { className: 'doors' }, admin ? door(['add'], 'plus', 'Add a person', 'So they can read or share') : null, ...parts.flatMap(p => p.doors ?? []).filter(x => may(x[4])).map(x => door(...x)), door(['how'], 'help', 'How it works', 'In pictures')))];
  },
  async how() { return [head('How it works'), ...how()]; },
  async share() {
    const site = location.origin;
    return [head('Share a PDF', { up: ['docs'] }), howTo(),
      el('section', { className: 'card' }, el('h2', {}, 'PDFBrick asks for this address'), el('div', { className: 'row' }, el('input', { value: site, readOnly: true, 'aria-label': 'Address of this server', className: 'grow', onfocus: e => e.target.select() }), btn('copy', 'Copy', () => copied(site))), el('p', { className: 'soft' }, 'The file stays with you unless you put it here yourself. This server keeps its key.')), onlyHere() ? hereOnly() : null, ...await cards('shareCards')];
  },
  async docs() {
    const { docs, more } = await someDocs(), action = link(['share'], 'button go', ico('plus'), el('span', {}, 'Share a PDF'));
    if (!docs.length && !find) return [head('Documents', { action }), empty('doc', 'No documents yet', 'Three steps to the first one:', howTo())];
    const search = more || find || shown > 1 || docs.length > 8 ? el('form', { className: 'row', role: 'search', onsubmit: async e => { e.preventDefault(); find = new FormData(e.target).get('find').trim(); shown = 1; await show(); } }, el('span', { className: 'in grow' }, ico('search'), el('input', { name: 'find', type: 'search', value: find, placeholder: 'Find a title', 'aria-label': 'Find a title' })), el('button', {}, 'Find')) : null;
    return [head('Documents', { action }), search, docs.length ? leaves(docs) : empty('search', 'Nothing found', 'No document has this in its title.', btn('close', 'Show all', () => { find = ''; show(); })), more ? btn('clock', 'Older documents', async e => { e.currentTarget.disabled = true; shown++; await show(); }) : null, notes(await cards('docsCards'))];
  },
  async doc(id) {
    const d = await oneDoc(id), on = d.people.filter(p => !p.revoked), off = d.people.filter(p => p.revoked);
    const person = p => el('div', { className: 'line who' }, face(p.name, !!p.group), el('span', { className: 'grow' }, el('b', {}, p.name), p.group ? el('small', {}, count(p.members, 'person', 'people')) : null,
      el('span', { className: 'tags' }, p.revoked ? null : tag('read', 'Read'), ...(p.revoked ? [] : p.rights.map(r => tag(r, NAMES[r]))), state(p) ? tag(...state(p)) : null, !p.revoked && p.offline ? tag('offline', OFFLINE.find(([h]) => h === p.offline)?.[1] ?? count(p.offline, 'hour', 'hours')) : null)),
      link(['give', d.id, p.group ? 'group' : 'person', p.name], 'button', ico(p.revoked ? 'back' : 'edit'), el('span', {}, p.revoked ? 'Give back' : 'Change')),
      p.revoked ? null : btn('close', 'Take away', act(async () => { if (!await sureOf({ what: 'take', doc: d.id, name: p.name, group: !!p.group }, 'lock', `Take it away from ${p.name}?`, 'They can no longer open it. You can give it back later.', 'Take away')) return false; await api('POST', `docs/${d.id}/revoke`, p.group ? { group: p.name } : { name: p.name }); }, `${p.name} can no longer open it.`)));
    return [head(d.title, { up: ['docs'], about: `Shared by ${d.owner}, ${day(d.created)}` }),
      d.revoked ? el('section', { className: 'card warned' }, el('div', { className: 'line' }, ico('lock'), el('span', { className: 'grow' }, el('b', {}, 'Closed to everyone'), el('small', {}, 'Nobody below can open it now')))) : null,
      el('section', { className: 'card' }, el('div', { className: 'row' }, el('h2', { className: 'grow' }, 'Who may open it'), link(['give', d.id], 'button go', ico('plus'), el('span', {}, 'Add'))), on.map(person), off.length ? el('details', {}, el('summary', {}, `Taken away (${off.length})`), off.map(person)) : null),
      el('section', { className: 'card' },
        toggle('lock', 'Closed to everyone', 'Shuts it at once, also for people above', !!d.revoked, async v => { if (v && !await sureOf({ what: 'close', doc: d.id }, 'lock', 'Close it to everyone?', 'Nobody can open it until you switch this off.', 'Close it')) return; await api('PATCH', `docs/${d.id}`, { revoked: v }); say(v ? 'Closed to everyone.' : 'Open again.'); }),
        toggle('name', 'Name across the pages', 'Each reader sees their own name on it', d.watermark, async v => { await api('PATCH', `docs/${d.id}`, { watermark: v }); say(v ? 'Each reader sees their own name.' : 'No name on the pages.'); }),
        line('clock', 'What happened', 'Who opened it and when', ['past', d.id]), me.role === 'admin' ? line('send', 'Hand it over', `To someone else than ${d.owner}`, ['hand', d.id]) : null), await extras(d)];
  },
  async hand(id) {
    const d = await oneDoc(id), { users } = await api('GET', 'users'), l = users.filter(u => u.active && u.role !== 'reader' && u.name !== d.owner), manages = users.some(u => u.name === d.owner && u.active && u.role === 'admin'), by = n => d.people.some(p => !p.group && p.name === n && now(p));
    const row = (i, title, text) => el('div', { className: 'line' }, ico(i), el('span', { className: 'grow' }, el('b', {}, title), el('small', {}, text)));
    /* (being in charge and being able to read are two things: said apart, or one looks like the other) */
    const what = u => [el('div', { className: 'wide' }, row('person', `${u.name} is in charge`, `Decides who may open it. ${d.owner} ${manages ? 'still can too, as someone who manages' : 'no longer can'}`),
      row('check', 'Who was let in stays in', by(d.owner) ? `Also ${d.owner}, who can still read it` : 'By name or in a group'),
      manages ? null : row('copy', `A collection of ${d.owner} stops counting for it`, 'Who could open it only that way no longer can'),
      by(u.name) ? null : row('read', `${u.name} is not let in by this`, 'To read it too, they let themselves in'))];
    return [head('Hand it over', { up: ['doc', id], about: d.title }), l.length ? el('section', { className: 'card' }, l.map(u => el('button', { type: 'button', className: 'line', onclick: act(async () => { if (!await sure('send', `Hand it to ${u.name}?`, '', 'Hand over', what(u))) return false; await api('POST', `docs/${id}/owner`, { name: u.name }); }, `${u.name} is in charge of it now.`, ['doc', id]) }, face(u.name), el('span', { className: 'grow' }, el('b', {}, u.name), el('small', {}, ROLE[u.role][2])), ico('forward')))) : empty('people', 'Nobody to hand it to', 'It needs someone who shares or manages.'),
      el('section', { className: 'card' }, line('out', `Is ${d.owner} leaving?`, 'Hand over everything at once', ['leaving']))];
  },
  /** Giving access: who, what, until when. It starts from what that person or group has now, so nothing they had is lost unseen. */
  async give(id, kind, name) {
    const d = await oneDoc(id), { groups } = await api('GET', 'groups'), known = me.role === 'admin' ? (await api('GET', 'users')).users.filter(u => u.active).map(u => u.name) : [...new Set((await api('GET', 'docs')).docs.flatMap(x => x.people.filter(p => !p.group).map(p => p.name)))];
    const choices = [...groups.map(g => ({ name: g.name, group: true })), ...known.filter(n => n !== d.owner).map(n => ({ name: n, group: false }))], who = { group: kind === 'group' };
    const input = el('input', { id: 'who', value: name ?? '', required: true, autocomplete: 'off', placeholder: 'Type a name' }), picks = el('div', { className: 'picks' });
    const own = tiles('rights', RIGHTS.map(([v, l]) => [v, v, l]), { many: true, small: true }), date = el('input', { type: 'date', name: 'date', 'aria-label': 'The last day' }), offline = el('select', { id: 'offline', name: 'offline' }, OFFLINE.map(([v, l]) => el('option', { value: v }, l)));
    const ways = tiles('way', WAYS, { chosen: ['read'], onchange: () => fit() }), until = tiles('until', [['', 'forever', 'No end'], ['1', 'clock', '1 day'], ['7', 'clock', '1 week'], ['30', 'calendar', '1 month'], ['date', 'calendar', 'A date']], { small: true, chosen: [''], onchange: () => fit() });
    const chosen = box => box.querySelector('input:checked')?.value, set = (box, v) => { box.querySelector(`input[value="${v}"]`).checked = true; };
    const fit = () => { own.hidden = chosen(ways) !== 'own'; date.hidden = chosen(until) !== 'date'; date.required = !date.hidden; };
    let filled = false;
    const load = () => {
      const has = d.people.find(p => !!p.group === who.group && !p.revoked && p.name.toLowerCase() === input.value.trim().toLowerCase()); if (!has && !filled) return; filled = !!has;
      const r = has?.rights ?? [], way = Object.keys(GIVES).find(w => GIVES[w].length === r.length && GIVES[w].every(x => r.includes(x))) ?? 'own'; set(ways, way); for (const b of own.querySelectorAll('input')) b.checked = r.includes(b.value);
      if (has?.until) { const u = new Date(has.until), two = n => String(n).padStart(2, '0'); set(until, 'date'); date.value = `${u.getFullYear()}-${two(u.getMonth() + 1)}-${two(u.getDate())}`; } else set(until, '');
      if (has?.offline && !OFFLINE.some(([n]) => n === has.offline)) offline.append(el('option', { value: has.offline }, count(has.offline, 'hour', 'hours'))); offline.value = String(has?.offline ?? 0); fit();
    };
    const offer = () => { const w = input.value.trim().toLowerCase(), l = choices.filter(c => !w || c.name.toLowerCase().includes(w)).slice(0, 12); picks.replaceChildren(...l.map(c => el('button', { type: 'button', className: 'pick', 'aria-pressed': String(c.group === who.group && c.name.toLowerCase() === w), onclick: () => { input.value = c.name; who.group = c.group; offer(); load(); } }, face(c.name, c.group), c.name))); };
    input.addEventListener('input', () => { who.group = false; offer(); }); input.addEventListener('change', load); offer(); load(); fit();
    return [head(name ? `What ${name} may do` : 'Add someone', { up: ['doc', id], about: d.title }), el('form', { onsubmit: act(async () => {
      const v = input.value.trim(), way = chosen(ways), rights = way === 'own' ? [...own.querySelectorAll('input:checked')].map(b => b.value) : GIVES[way], u = chosen(until); let end = null;
      if (u === 'date') { const [y, m, dd] = date.value.split('-').map(Number); end = endOf(new Date(y, m - 1, dd)); } else if (u) { const x = new Date(); x.setDate(x.getDate() + Number(u)); end = endOf(x); }
      await api('POST', `docs/${id}/people`, { ...(who.group ? { group: v } : { name: v }), rights, until: end, offline: Number(offline.value) });
    }, name ? 'Changed.' : 'They can open it now.', ['doc', id]) },
      name ? null : el('section', { className: 'card' }, el('h2', {}, el('label', { htmlFor: 'who' }, 'Who')), el('span', { className: 'in' }, ico('search'), input), picks),
      el('section', { className: 'card' }, el('h2', {}, 'What they may do'), ways, own),
      el('section', { className: 'card' }, el('h2', {}, 'Until when'), until, date),
      el('details', { className: 'card', open: offline.value !== '0' }, el('summary', {}, 'Without internet'), el('div', { className: 'row' }, ico('offline'), el('label', { htmlFor: 'offline', className: 'grow' }, 'Can be read without internet for'), offline)),
      go('check', name ? 'Save' : 'Let them open it'))];
  },
  async past(id) { const d = await oneDoc(id); return [head('What happened', { up: ['doc', id], about: d.title }), await past(`docs/${id}/log`)]; },
  async history() { return [head('History'), await past('log')]; },

  /* ---- people */
  async people() {
    const { users } = await api('GET', 'users'), box = el('section', { className: 'card' }), draw = (w = '') => box.replaceChildren(...users.filter(u => u.name.toLowerCase().includes(w)).map(u => link(['person', u.id], `line${u.active ? '' : ' faint'}`, face(u.name), el('span', { className: 'grow' }, el('b', {}, u.name, u.name === me.name ? ' (you)' : ''), el('small', {}, u.active ? ROLE[u.role][2] : 'Account is off')), u.second ? tag('phone', 'Phone code') : u.company ? tag('company', 'Company') : null, ico('forward'))));
    draw(); const s = await api('GET', 'status');
    return [head('People', { action: link(['add'], 'button go', ico('plus'), el('span', {}, 'Add a person')) }), users.length > 8 ? el('span', { className: 'in' }, ico('search'), el('input', { type: 'search', placeholder: 'Find a name', 'aria-label': 'Find a name', oninput: e => draw(e.target.value.trim().toLowerCase()) })) : null, box,
      notes([el('section', { className: `card${s.backupProblem || s.backupOldKeys || !s.lastBackup ? ' warned' : ''}` }, line(s.backupProblem || s.backupOldKeys || !s.lastBackup ? 'warn' : 'save', 'Backup', s.backupProblem ? 'The last one failed' : s.backupOldKeys ? 'Made before the main key was changed' : s.lastBackup ? `Last one ${day(s.lastBackup)}` : 'None yet', ['backup'])), ...await cards('peopleCards')])];
  },
  async backup() {
    const s = await api('GET', 'status');
    return [head('Backup', { up: ['people'], about: s.lastBackup ? `Last one ${day(s.lastBackup)}` : 'None yet' }), s.backupProblem ? el('section', { className: 'card warned' }, el('div', { className: 'line' }, ico('warn'), el('span', {}, el('b', {}, 'The last one failed'), el('small', {}, s.backupProblem)))) : s.backupOldKeys ? el('section', { className: 'card warned' }, el('div', { className: 'line' }, ico('warn'), el('span', {}, el('b', {}, 'Backup has the old key'), el('small', {}, 'The main key was changed after it. Make a new one.')))) : null,
      steps([['computer', 'Go to the server', 'The computer it runs on'], ['save', 'Make the file', 'With the line below'], ['shield', 'Keep it elsewhere', 'Its passphrase apart from it']]),
      el('section', { className: 'card' }, el('pre', { className: 'paper' }, 'node rights.mjs backup FILE'), el('p', { className: 'soft' }, 'If this server breaks without a backup, no document can ever be opened again.')),
      el('section', { className: 'card' }, line('help', 'What is in it, and why?', 'Where everything is kept, in pictures', ['how'])), ...await cards('backupCards')];
  },
  async add() {
    /* (what a part can do for the new person right after: `box` stands in the form, `after` gets their name) */
    const more = (await Promise.all(parts.map(p => p.addFields?.()))).filter(Boolean);
    return [head('Add a person', { up: ['people'] }), el('form', { onsubmit: async e => { e.preventDefault(); const f = new FormData(e.target), b = e.submitter, name = f.get('name').trim(), password = f.get('password'); if (b) b.disabled = true; try { await api('POST', 'users', { name, password, role: f.get('role') }); let problem = ''; for (const m of more) try { await m.after(name); } catch (x) { problem = x.message; } handOver(name, password); if (problem) say(`${name} is added, but in no group yet: ${problem}`, true); } catch (x) { say(x.message, true); if (b) b.disabled = false; } } },
      el('section', { className: 'card' }, field('person', 'Name', { name: 'name', required: true, autocomplete: 'off' }), field('lock', 'First password (10 letters or more)', { name: 'password', type: 'password', required: true, minLength: 10, autocomplete: 'new-password' }), maker(() => main.querySelector('form'))),
      el('section', { className: 'card' }, el('h2', {}, 'What they do here'), tiles('role', ROLES, { chosen: ['reader'] })), ...more.map(m => m.box), go('check', 'Add')), ...await cards('addCards')];
  },
  async person(id) {
    const u = (await api('GET', 'users')).users.find(x => x.id === id); if (!u) throw new Error('This account is not here any more.'); const own = u.name === me.name;
    return [head(u.name, { up: ['people'], face: face(u.name), about: u.active ? `Here since ${day(u.created)}` : 'This account is off' }),
      el('section', { className: 'card' }, el('h2', {}, 'What they do here'), tiles('role', ROLES, { chosen: [u.role], onchange: async e => { try { await api('PATCH', `users/${id}`, { role: e.target.value }); say(`${u.name}: ${ROLE[e.target.value][2].toLowerCase()} from now on.`); } catch (x) { say(x.message, true); } await show(true); } })),
      el('section', { className: 'card' }, u.company ? el('div', { className: 'line' }, ico('company'), el('span', { className: 'grow' }, el('b', {}, 'Company account'), el('small', {}, 'Signs in with the company'))) : line('key', 'New password', own ? 'Change your own' : 'When it was forgotten', own ? ['account'] : ['password', id]),
        company && !u.company ? line('company', 'Company sign-in', 'Make a link that joins the two', () => joinLink(u)) : null,
        u.second && !own ? line('phone', 'Phone lost', 'Take the phone code off', act(async () => { if (!await sure('phone', `Take ${u.name}'s phone code off?`, `Only when you are sure it is ${u.name} who asks.`, 'Take off')) return false; await api('PATCH', `users/${id}`, { second: false }); }, `${u.name} can set up a new phone now.`)) : null,
        line('computer', 'Devices', 'Shut out one that was lost', ['devices', id])),
      el('section', { className: 'card' }, toggle('power', 'Account is on', 'Off signs them out and keeps them out', !!u.active, async v => { if (!v && !await sureOf({ what: 'off', user: id }, 'power', `Turn ${u.name} off?`, 'They are signed out and cannot sign in.', 'Turn off')) return; await api('PATCH', `users/${id}`, { active: v }); say(v ? `${u.name} can sign in again.` : `${u.name} is out.`); })), ...await cards('personCards', u)];
  },
  async password(id) {
    const u = (await api('GET', 'users')).users.find(x => x.id === id); if (!u) throw new Error('This account is not here any more.');
    return [head('New password', { up: ['person', id], about: `For ${u.name}` }), el('form', { className: 'card narrow', onsubmit: async e => { e.preventDefault(); const password = new FormData(e.target).get('password'), b = e.submitter; if (b) b.disabled = true; try { await api('PATCH', `users/${id}`, { password }); handOver(u.name, password); } catch (x) { say(x.message, true); if (b) b.disabled = false; } } }, field('lock', 'Password (10 letters or more)', { name: 'password', type: 'password', required: true, minLength: 10, autocomplete: 'new-password' }), maker(() => main.querySelector('form')), go('check', 'Save'))];
  },
  async devices(id) {
    const l = (await api('GET', id ? `users/${id}/devices` : 'devices')).devices;
    return [head('Devices', { up: id ? ['person', id] : ['account'], about: 'Lost one? Shut it out and change the password.' }), l.length ? el('section', { className: 'card' }, l.map(d => el('div', { className: `line who${d.off ? ' faint' : ''}` }, ico(/browser/i.test(d.label) ? 'web' : /phone|android|ios/i.test(d.label) ? 'phone' : 'computer'), el('span', { className: 'grow' }, el('b', {}, d.label), el('small', {}, d.off ? 'Shut out' : `Last used ${day(d.last)}, ${clock(d.last)}`)),
      btn(d.off ? 'unlock' : 'lock', d.off ? 'Let in again' : 'Shut out', act(() => api('POST', 'devices', { user: id, id: d.id, off: !d.off }), d.off ? 'Let in again.' : 'Shut out.'))))) : empty('computer', 'No device yet', 'One shows here after a document was opened on it.')];
  },

  /* ---- groups */
  async groups() {
    const { groups } = await api('GET', 'groups');
    return [head('Groups', { about: 'Share with many people at once.' }), el('form', { className: 'card row', onsubmit: act(async (f, form) => { await api('POST', 'groups', { name: f.get('name') }); form.reset(); }, 'Added. Press it to put people in.') }, el('span', { className: 'in grow' }, ico('group'), el('input', { name: 'name', required: true, placeholder: 'Name of a new group', 'aria-label': 'Name of a new group', autocomplete: 'off' })), go('plus', 'Add')),
      groups.length ? el('section', { className: 'card' }, groups.map(g => link(['group', g.id], 'line', face(g.name, true), el('span', { className: 'grow' }, el('b', {}, g.name), el('small', {}, count(g.members.length, 'person', 'people'))), faces(g.members.map(name => ({ name }))), ico('forward')))) : empty('group', 'No groups yet', 'For example a class, a team or your family.')];
  },
  async group(id) {
    const g = (await api('GET', 'groups')).groups.find(x => x.id === id); if (!g) throw new Error('This group is not here any more.');
    const { users } = await api('GET', 'users'), picks = el('div', { className: 'picks' }), put = (name, on) => act(async () => { if (!on && !await sureOf({ what: 'leave', group: id, name }, 'group', `Take ${name} out?`, `${name} can no longer open what only this group may.`, 'Take out')) return false; await api('POST', `groups/${id}/members`, { name, on }); }, on ? `${name} is in.` : `${name} is out.`);
    const rest = users.filter(u => u.active && !g.members.includes(u.name)), draw = (w = '') => picks.replaceChildren(...rest.filter(u => u.name.toLowerCase().includes(w)).slice(0, 24).map(u => el('button', { type: 'button', className: 'pick', onclick: put(u.name, true) }, face(u.name), u.name, ico('plus')))); draw();
    return [head(g.name, { up: ['groups'], face: face(g.name, true), about: count(g.members.length, 'person', 'people') }),
      g.members.length ? el('section', { className: 'card' }, g.members.map(n => el('div', { className: 'line who' }, face(n), el('b', { className: 'grow' }, n), btn('close', 'Take out', put(n, false))))) : null,
      el('section', { className: 'card' }, el('h2', {}, 'Put someone in'), rest.length > 24 ? el('span', { className: 'in' }, ico('search'), el('input', { type: 'search', placeholder: 'Find a name', 'aria-label': 'Find a name', oninput: e => draw(e.target.value.trim().toLowerCase()) })) : null, rest.length ? picks : el('p', { className: 'soft' }, 'Everyone is in it.')),
      el('section', { className: 'card' }, line('trash', 'Remove this group', 'Its people stay', act(async () => { if (!await sureOf({ what: 'group', group: id }, 'trash', `Remove ${g.name}?`, 'People who can open something only through it no longer can.', 'Remove')) return false; await api('DELETE', `groups/${id}`); }, 'Group removed.', ['groups']))), ...await cards('groupCards', g)];
  },

  /* ---- one's own account */
  async account() {
    const s = me.company ? null : await api('GET', 'second');
    return [head(me.name, { face: face(me.name), about: org ? `${org}. ${ROLE[me.role][3]}` : ROLE[me.role][3] }), s && !s.on ? el('section', { className: 'card' }, line('phone', 'Make it safer', 'Add a code from your phone', ['phone'])) : null,
      el('section', { className: 'card' }, s?.on ? line('phone', 'Phone code is on', `${s.left} of 10 paper codes left`, ['phone']) : null, me.company ? el('div', { className: 'line' }, ico('company'), el('b', {}, 'You sign in with your company account')) : line('key', 'Change password', '', ['mypassword']), line('computer', 'My devices', 'Shut out one that was lost', ['devices']), line('out', 'Sign out', '', async () => { await api('POST', 'logout').catch(() => {}); signedOut(); say(''); }))];
  },
  async mypassword() {
    return [head('Change password', { up: ['account'] }), el('form', { className: 'card narrow', onsubmit: act(async f => { await api('POST', 'password', { old: f.get('old'), password: f.get('password') }); signedOut(); }, 'Changed. Sign in with the new one.') }, el('input', { name: 'username', value: me.name, autocomplete: 'username', readOnly: true, className: 'unseen', tabIndex: -1, 'aria-hidden': 'true' }), field('lock', 'Password now', { name: 'old', type: 'password', required: true, autocomplete: 'current-password' }), field('key', 'New one (10 letters or more)', { name: 'password', type: 'password', required: true, minLength: 10, autocomplete: 'new-password' }), maker(() => main.querySelector('form')), el('p', { className: 'soft safe' }, ico('shield'), 'Kept on this server only, scrambled. Nobody can look it up for you.'), go('check', 'Change'))];
  },
  /** The second step: off, being set up, or on. */
  async phone() {
    const s = await api('GET', 'second'), up = s.must ? undefined : ['account'], draw = (title, about, ...kids) => { say(''); main.replaceChildren(head(title, { up, about }), ...kids); scrollTo(0, 0); };
    const send = (path, then) => async e => { e.preventDefault(); const f = Object.fromEntries(new FormData(e.target)), b = e.submitter; if (b) b.disabled = true; try { await then(await api('POST', `second/${path}`, f)); } catch (x) { say(x.message, true); if (b) b.disabled = false; } };
    const code = () => field('key', 'Code from your phone', { id: 'code', name: 'code', required: true, autocomplete: 'one-time-code', maxLength: 20, className: 'code' });
    if (s.on) return [head('Phone code is on', { up, about: 'Signing in asks for a code from your phone.' }), el('section', { className: 'card narrow' }, el('b', {}, 'Paper codes left'), el('progress', { max: 10, value: s.left, 'aria-label': `${s.left} of 10 left` }), el('p', { className: 'soft' }, `${s.left} of 10. ${s.needed ? 'New phone? ' : 'New phone, or fewer than you like? '}Take it off and set it up again.`)), el('form', { className: 'card narrow', onsubmit: send('off', async () => { await start(); say('Taken off.'); }) }, code(), btn('close', 'Take it off', e => e.currentTarget.form.requestSubmit()))];
    const codes = l => draw('Keep these on paper', 'No phone with you? Each code signs you in once. They are not shown again.', el('section', { className: 'card narrow' }, el('pre', { className: 'paper two' }, l.join('\n')), el('div', { className: 'two' }, btn('print', 'Print', () => print()), btn('check', 'I have them', async () => { me.setUp = false; await start(); say('Phone code is on.'); }, 'go'))));
    const scan = v => draw('Scan this', 'In your authenticator app, add an account and point the camera here.', el('form', { className: 'card narrow', onsubmit: send('confirm', r => codes(r.codes)) }, qrPicture(v.address), el('details', {}, el('summary', {}, 'I cannot scan'), el('p', { className: 'soft' }, 'Type this in the app:'), el('p', { className: 'key' }, v.secret.match(/.{4}/g).join(' '))), code(), go('check', 'Turn on')));
    return [head('Add a phone code', { up, about: s.must ? 'This server asks everyone like you for it.' : 'Even with your password, nobody else gets in.' }), steps([['lock', 'Your password', 'As always'], ['phone', '6 digits', 'From an app on your phone'], ['check', 'You are in', 'And only you']]),
      el('form', { className: 'card narrow', onsubmit: send('start', scan) }, field('lock', 'Your password', { name: 'password', type: 'password', required: true, autocomplete: 'current-password' }), go('forward', 'Set it up'))];
  },
};
/** What a person needs to get in, to be passed on once: the password is shown here and kept nowhere it could be read again. */
function handOver(name, password) {
  const row = (icon, label, text) => el('div', { className: 'line' }, ico(icon), el('span', { className: 'grow' }, el('small', {}, label), el('b', {}, text)), el('button', { type: 'button', className: 'round', 'aria-label': `Copy: ${label}`, onclick: () => copied(text) }, ico('copy')));
  say(''); scrollTo(0, 0);
  main.replaceChildren(head(`Give this to ${name}`, { up: ['people'], about: 'The password is shown only now.' }), el('section', { className: 'card' }, row('web', 'Address', location.origin), row('person', 'Name', name), row('lock', 'Password', password), btn('copy', 'Copy all three', () => copied(`${location.origin}\nName: ${name}\nPassword: ${password}`))), onlyHere() ? hereOnly() : null,
    steps([['send', 'Tell them', 'In person or by phone is safest'], ['key', 'They change it', 'Their name, then Change password'], ['shield', 'They save it', 'In their password manager']]), link(['people'], 'button go', ico('check'), el('span', {}, 'Done')));
}
async function joinLink(u) {
  if (!await sure('company', `Join ${u.name} to a company account?`, 'Whoever opens the link and signs in gets this account. Its password stops working.', 'Make the link')) return;
  try { const { url } = await api('POST', `users/${u.id}/company`, {}); say(''); main.replaceChildren(head('Send this link', { up: ['person', u.id], about: `To ${u.name} only. It works once, for 7 days.` }), el('section', { className: 'card' }, el('input', { value: url, readOnly: true, 'aria-label': 'The link', className: 'wide', onfocus: e => e.target.select() }))); } catch (x) { say(x.message, true); }
}

/* ---- what happened, in plain sentences with a picture */
const DID = { opened: ['read', 'opened it'], protected: ['lock', 'protected it'], refused: ['close', 'was refused'], 'access given': ['plus', 'gave access'], 'access taken away': ['close', 'took access away'], 'closed to everyone': ['lock', 'closed it to everyone'], 'opened again': ['unlock', 'let people in again'], 'handed over': ['send', 'handed it over'],
  'signed in': ['person', 'signed in'], 'sign-in refused': ['warn', 'could not sign in'], 'account added': ['plus', 'added an account'], 'account changed': ['edit', 'changed an account'], 'second step on': ['phone', 'turned the phone code on'], 'second step off': ['phone', 'turned the phone code off'], 'second step refused': ['warn', 'typed a wrong phone code'], 'device shut out': ['lock', 'shut a device out'], 'device let in again': ['unlock', 'let a device in again'],
  'group added': ['group', 'added a group'], 'group removed': ['trash', 'removed a group'], 'put in a group': ['group', 'put someone in a group'], 'taken out of a group': ['group', 'took someone out of a group'], 'backup made': ['save', 'made a backup'], 'backup failed': ['warn', 'could not make a backup'], "reader's name on the pages": ['name', 'put names on the pages'], 'no name on the pages': ['name', 'took names off the pages'], 'own password changed': ['key', 'changed their password'], 'password change refused': ['warn', 'could not change their password'] };
function entries(l, last = '') {
  return l.flatMap(x => {
    const d = day(x.at), [icon, words] = DID[x.what] ?? ['clock', x.what], about = [x.title, x.about?.replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/, s => day(Date.parse(s)))].filter((v, i, a) => v && a.indexOf(v) === i).join(': '), top = d !== last; last = d;
    return [top ? el('h2', { className: 'day' }, d === day(Date.now()) ? 'Today' : d) : null, el('div', { className: 'line' }, ico(icon), el('span', { className: 'grow' }, el('b', {}, x.who ?? 'Someone'), ` ${words}`, about ? (about.length > 200 ? el('details', {}, el('summary', {}, 'Show all'), el('small', {}, about)) : el('small', {}, about)) : null), el('time', { className: 'soft' }, clock(x.at)))].filter(Boolean);
  });
}
/** Newest first, 500 lines at a time. */
async function past(path, changes = false) {
  const get = async before => (await api('GET', `${path}?changes=${changes ? 1 : 0}${before ? `&before=${before}` : ''}`)).log;
  let log = await get(); const list = el('div'), box = el('section', { className: 'card' });
  const more = btn('clock', 'Older', async () => { more.disabled = true; try { const next = await get(log.at(-1).id); list.append(...entries(next, day(log.at(-1).at))); if (next.length) log = next; more.hidden = next.length < 500; } catch (x) { say(x.message, true); } finally { more.disabled = false; } }); more.hidden = log.length < 500;
  const other = v => async () => { if (v === changes) return; try { box.replaceWith(await past(path, v)); } catch (x) { say(x.message, true); } }, half = (text, v) => el('button', { type: 'button', 'aria-pressed': String(v === changes), onclick: other(v) }, text);
  list.append(...(log.length ? entries(log) : [empty('clock', 'Nothing yet')])); box.append(el('div', { className: 'halves', role: 'group', 'aria-label': 'What to show' }, half('Everything', false), half('Only changes', true)), list, more); return box;
}

const parts = PARTS.map(make => make({ api, act, head, line, link, toggle, show, move, to, me: () => me, may, day, clock, count, endOf, oneDoc, docRow, past, entries, sureOf, copyAddress: copied, RIGHTS, NAMES, OFFLINE }));
for (const p of parts) { Object.assign(PAGES, p.pages); Object.assign(UNDER, p.under); Object.assign(DID, p.did); }

/* ---- drawing a screen */
let drawn = '';
async function show(quiet = false) {
  const mine = ++turn, [name, ...rest] = me.setUp ? ['phone'] : at(), page = Object.hasOwn(PAGES, name) ? name : 'home', wait = setTimeout(() => document.body.classList.add('busy'), 250);
  try {
    let kids; try { kids = await PAGES[page](...rest); } catch (x) { if (mine !== turn || !me) return; kids = [head('This did not work', { up: ['home'] }), empty('warn', x.message, '', btn('back', 'Try again', () => show()))]; }
    if (mine !== turn || !me) return;
    const here = location.hash; main.replaceChildren(kids[0], ...[tabs(page), ...kids.slice(1)].filter(Boolean)); if (here !== drawn && !quiet) { scrollTo(0, 0); say(''); } drawn = here;
    for (const a of document.querySelectorAll('header nav a')) { const top = UNDER[page] ?? page, near = matchMedia('(max-width: 760px)').matches && TABS.find(l => l.some(x => x[0] === top))?.[0][0]; if (a.dataset.page === (near || top)) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); }
  } finally { clearTimeout(wait); if (mine === turn) document.body.classList.remove('busy'); }
}
async function start() {
  me = await api('GET', 'me'); $('header').hidden = !!me.setUp;
  $('#find').replaceChildren(ico('search'), el('span', {}, 'Search')); $('#find').hidden = !may('author');
  $('#help').replaceChildren(ico('help'), el('span', {}, 'How it works'));
  document.body.classList.toggle('inside', !me.setUp);
  $('nav').replaceChildren(...[...NAV, ...parts.flatMap(p => p.nav ?? [])].filter(n => may(n[3])).map(([page, icon, text, , foot]) => { const a = link([page], foot ? '' : 'wide', ico(icon), el('span', {}, text)); a.dataset.page = page; return a; }));
  $('#me').replaceChildren(face(me.name), el('span', {}, me.name)); $('#me').setAttribute('aria-label', `Your account, ${me.name}`);
  /* (only when one server has several organizations) */
  if (org) $('.brand strong').textContent = org;
  await show();
}
addEventListener('hashchange', () => { if (me) show(); else outside(); });
/* (back from the company sign-in: the ticket is used once and taken out of the address) */
const ticket = /^#ticket=([\w-]{43})$/.exec(location.hash)?.[1], said = saidInAddress(), { sso: company, org } = await fetch('/api/about').then(r => r.json()).catch(() => ({}));
if (ticket || said) history.replaceState(null, '', '/');
if (ticket) try { const v = await api('POST', 'sso/finish', { ticket }); token = v.token; sessionStorage.setItem('rights', token); } catch (x) { say(x.message, true); }
if (token) start().catch(x => { if (token) signedOut(); say(x.message, true); }); else outside();
if (said) say(said, true);
