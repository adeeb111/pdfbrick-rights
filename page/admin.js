/* The admin page. Every name and title is put in as text, never as HTML. The session lives in this tab only. */
import { saidInAddress } from '/said.js';
import { signInForm } from '/code.js';
import { qrPicture } from '/qr.js';
const RIGHTS = [['print', 'Print'], ['copy', 'Copy text'], ['edit', 'Edit'], ['annotate', 'Comment'], ['fill', 'Fill in forms'], ['assemble', 'Move pages'], ['ai', 'AI assistants']];
const NAMES = Object.fromEntries(RIGHTS), ROLES = [['reader', 'Reader: opens documents'], ['author', 'Author: protects documents too'], ['admin', 'Admin: manages everything']];
const $ = s => document.querySelector(s), main = $('main');
let token = sessionStorage.getItem('rights'), me = null, page = 'docs';

function el(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) { if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (k in e && k !== 'list') e[k] = v; else e.setAttribute(k, v); }
  e.append(...kids.filter(k => k !== null && k !== undefined));
  return e;
}
const say = (text, bad = false) => { const s = $('#said'); s.textContent = text; s.className = bad ? 'bad' : ''; s.hidden = !text; };
const OFFLINE = [[0, 'Not offline'], [1, 'Offline 1 hour'], [24, 'Offline 1 day'], [168, 'Offline 7 days'], [720, 'Offline 30 days']];
const day = ms => ms ? new Date(ms).toLocaleDateString() : '', time = ms => new Date(ms).toLocaleString();
/* a chosen day counts to its end, in the time of this computer */
const endOf = v => { if (!v) return null; const [y, m, d] = v.split('-').map(Number); return new Date(y, m - 1, d, 23, 59, 59, 999).getTime(); };

async function api(method, path, body) {
  let r;
  try { r = await fetch(`/api/${path}`, { method, headers: { ...(token && { Authorization: `Bearer ${token}` }), ...(body && { 'Content-Type': 'application/json' }) }, body: body && JSON.stringify(body) }); }
  catch { throw new Error('The server does not answer.'); }
  const v = await r.json().catch(() => ({}));
  if (!r.ok) { if (r.status === 401 && token && !path.startsWith('sso/')) { signedOut(); } throw Object.assign(new Error(v.message ?? 'The server had a problem.'), { code: v.code }); }
  return v;
}
/** The form for giving access starts from what that person or group has now, so nothing they had is lost unseen. */
function prefill(form, d) {
  const f = form.elements, group = f.to?.value ?? '', name = (group || f.name.value).trim().toLowerCase(), has = d.people.find(p => !!p.group === !!group && !p.revoked && p.name.toLowerCase() === name);
  if (!has && !form.dataset.filled) return;
  for (const b of form.querySelectorAll('[name=rights]')) b.checked = !!has?.rights.includes(b.value);
  const u = has?.until && new Date(has.until), two = n => String(n).padStart(2, '0');
  f.until.value = u ? `${u.getFullYear()}-${two(u.getMonth() + 1)}-${two(u.getDate())}` : '';
  if (has?.offline && !OFFLINE.some(([n]) => n === has.offline)) f.offline.append(el('option', { value: has.offline }, offline(has.offline)));
  f.offline.value = String(has?.offline ?? 0); form.dataset.filled = has ? '1' : '';
}
/** Runs an action with its button off, says how it went, and shows the page again. */
const act = (work, done) => async e => {
  e.preventDefault();
  const b = e.submitter ?? e.currentTarget, form = e.currentTarget.tagName === 'FORM' ? e.currentTarget : null;
  b.disabled = true;
  try { if (await work(form && new FormData(form)) === false) return; await show(); say(done); } catch (x) { say(x.message, true); } finally { b.disabled = false; }
};
const act2 = (work, done) => async e => { try { await work(e); await show(); say(done); } catch (x) { await show().catch(() => {}); say(x.message, true); } };
const signedOut = () => { token = me = null; sessionStorage.removeItem('rights'); $('header').hidden = true; signIn(); };

const signIn = () => signInForm({ el, title: 'PDFBrick Rights', send: v => api('POST', 'login', v), say, company, to: '/sso/start', done: async v => { token = v.token; sessionStorage.setItem('rights', token); await start(); } });

const table = (heads, rows) => el('div', { className: 'scroll' }, el('table', {}, el('thead', {}, el('tr', {}, ...heads.map(h => el('th', {}, h)))), el('tbody', {}, ...rows.map(r => el('tr', {}, ...r.map(c => el('td', {}, c ?? '')))))));
const status = p => p.revoked ? 'Taken away' : !p.active ? 'Account off' : p.until && p.until <= Date.now() ? `Ended ${day(p.until)}` : p.until ? `Until ${day(p.until)}` : 'No end date', offline = h => h ? OFFLINE.find(([n]) => n === h)?.[1] ?? `Offline ${h} hours` : '';

/* what is looked for among the documents, and how many answers of 50 are shown: kept when the page is drawn again */
let find = '', shown = 1;
async function someDocs() {
  const docs = []; let more = true;
  for (let i = 0; i < shown && more; i++) { const r = await api('GET', `docs?${new URLSearchParams({ ...(find && { find }), ...(docs.length && { after: docs.at(-1).id }) })}`); docs.push(...r.docs); more = r.more; }
  return { docs, more };
}

const PAGES = {
  async docs() {
    if (me.role === 'reader') return [el('h1', {}, 'Documents'), el('p', { className: 'soft' }, 'Open your documents in PDFBrick, or here in the browser.'), el('a', { className: 'button go', href: '/view' }, 'Read a document')];
    const { docs, more } = await someDocs(), { groups } = await api('GET', 'groups');
    if (!docs.length && !find) return [el('h1', {}, 'Documents'), el('p', { className: 'soft' }, 'Nothing yet. Protect a PDF in PDFBrick and it shows here.')];
    const search = more || find || shown > 1 || docs.length > 8 ? el('form', { className: 'card row', onsubmit: async e => { e.preventDefault(); find = new FormData(e.target).get('find').trim(); shown = 1; await show().catch(x => say(x.message, true)); } },
      el('input', { name: 'find', type: 'search', value: find, placeholder: 'Title of a document', 'aria-label': 'Title of a document', className: 'grow' }), el('button', {}, 'Find')) : null;
    return [el('h1', {}, 'Documents'), ...(search ? [search] : []), ...(docs.length ? [] : [el('p', { className: 'soft' }, 'No document has this in its title.')]), ...docs.map(d => el('section', { className: 'card' },
      el('div', { className: 'row' }, el('div', { className: 'grow' }, el('h2', {}, d.title), el('span', { className: 'soft' }, `${d.owner}, ${day(d.created)}${d.revoked ? '. Closed to everyone' : ''}`)),
        el('button', { onclick: act(async () => { if (!d.revoked && !confirm(`Close "${d.title}" to everyone?`)) return false; await api('PATCH', `docs/${d.id}`, { revoked: !d.revoked }); }, d.revoked ? 'Open again.' : 'Closed to everyone.') }, d.revoked ? 'Open again' : 'Close to everyone'),
        el('button', { onclick: act(() => api('PATCH', `docs/${d.id}`, { watermark: !d.watermark }), d.watermark ? 'No name on the pages.' : 'Each reader sees their own name across the pages.') }, d.watermark ? 'Name on pages: on' : 'Name on pages: off'),
        el('button', { onclick: () => history(d) }, 'History'),
        me.role === 'admin' ? el('button', { onclick: act(async () => { const n = prompt(`Hand "${d.title}" over to which author?`); if (!n) return false; await api('POST', `docs/${d.id}/owner`, { name: n }); }, `Handed over. ${d.owner} can still open it: take that away below if it should end.`) }, 'Hand over') : null),
      table(['Person', 'May', 'Access', ''], d.people.map(p => [p.group ? `${p.name} (group of ${p.members})` : p.name, ['Read', ...p.rights.map(r => NAMES[r])].join(', '), [status(p), !p.revoked && offline(p.offline)].filter(Boolean).join('. '),
        p.revoked ? '' : el('button', { onclick: act(() => api('POST', `docs/${d.id}/revoke`, p.group ? { group: p.name } : { name: p.name }), `${p.name} can no longer open it.`) }, 'Take away')])),
      el('form', { className: 'row', onsubmit: act(f => api('POST', `docs/${d.id}/people`, { ...(f.get('to') ? { group: f.get('to') } : { name: f.get('name') }), rights: f.getAll('rights'), until: endOf(f.get('until')), offline: Number(f.get('offline')) }), 'Access given.') },
        groups.length ? el('select', { name: 'to', 'aria-label': 'A person or a group', onchange: e => { const n = e.target.form.elements.name; n.hidden = !!e.target.value; n.required = !e.target.value; prefill(e.target.form, d); } }, el('option', { value: '' }, 'A person'), ...groups.map(g => el('option', { value: g.name }, `Group: ${g.name}`))) : null,
        el('input', { name: 'name', required: true, placeholder: 'Name of the person', 'aria-label': 'Name of the person', className: 'grow', onchange: e => prefill(e.target.form, d) }),
        ...RIGHTS.map(([v, l]) => el('label', { className: 'tick' }, el('input', { type: 'checkbox', name: 'rights', value: v }), l)),
        el('label', { className: 'tick' }, 'Until', el('input', { type: 'date', name: 'until' })), el('select', { name: 'offline', 'aria-label': 'Reading without the server' }, ...OFFLINE.map(([v, l]) => el('option', { value: v }, l))), el('button', { className: 'go' }, 'Give access')))),
      ...(more ? [el('button', { onclick: async e => { e.target.disabled = true; shown++; await show().catch(x => { shown--; e.target.disabled = false; say(x.message, true); }); } }, 'Older')] : [])];
  },
  async users() {
    const { users } = await api('GET', 'users'), s = await api('GET', 'status'), old = !s.lastBackup || Date.now() - s.lastBackup > 7 * 86_400_000;
    return [el('h1', {}, 'People'),
      el('p', { className: 'card' }, `${s.documents} ${s.documents === 1 ? 'document' : 'documents'}, ${s.accounts} ${s.accounts === 1 ? 'account' : 'accounts'}. `, s.lastBackup ? `Last backup ${day(s.lastBackup)}. ` : 'No backup yet. ', old ? 'Make one now: if this server is lost without a backup, no document can be opened again.' : '', s.backupProblem ? el('strong', {}, ` The last automatic backup failed: ${s.backupProblem}`) : ''),
      el('form', { className: 'card row', onsubmit: act(f => api('POST', 'users', { name: f.get('name'), password: f.get('password'), role: f.get('role') }), 'Account added.') },
        el('input', { name: 'name', required: true, placeholder: 'Name', 'aria-label': 'Name', className: 'grow', autocomplete: 'off' }),
        el('input', { name: 'password', type: 'password', required: true, minLength: 10, placeholder: 'Password, 10 or more', 'aria-label': 'Password, 10 letters or more', className: 'grow', autocomplete: 'new-password' }),
        el('select', { name: 'role', 'aria-label': 'Role' }, ...ROLES.map(([v, l]) => el('option', { value: v }, l))), el('button', { className: 'go' }, 'Add')),
      el('section', { className: 'card' }, table(['Name', 'Role', 'Account', ''], users.map(u => [u.name,
        el('select', { 'aria-label': `Role of ${u.name}`, onchange: act2(e => api('PATCH', `users/${u.id}`, { role: e.target.value }), 'Role changed.') }, ...ROLES.map(([v]) => el('option', { value: v, selected: v === u.role }, v))), `${u.active ? 'On' : 'Off'}${u.company ? ', company account' : u.second ? ', with phone code' : ''}`,
        el('div', { className: 'row' }, u.company ? null : el('button', { onclick: () => u.name === me.name ? account() : newPassword(u) }, 'New password'), company && !u.company ? el('button', { onclick: () => joinLink(u) }, 'Company sign-in') : null, u.second && u.name !== me.name ? el('button', { onclick: act(async () => { if (!confirm(`Take the phone code off ${u.name}'s account? Do this only when you are sure it is ${u.name} who asks.`)) return false; await api('PATCH', `users/${u.id}`, { second: false }); }, `${u.name} signs in with the password alone and can set up a new phone.`) }, 'Phone lost') : null, el('button', { onclick: () => devices(u) }, 'Devices'), el('button', { onclick: act(() => api('PATCH', `users/${u.id}`, { active: !u.active }), u.active ? `${u.name} is signed out and cannot sign in.` : `${u.name} can sign in again.`) }, u.active ? 'Turn off' : 'Turn on'))])))];
  },
  async groups() {
    const { groups } = await api('GET', 'groups');
    return [el('h1', {}, 'Groups'),
      el('form', { className: 'card row', onsubmit: act(f => api('POST', 'groups', { name: f.get('name') }), 'Group added.') }, el('input', { name: 'name', required: true, placeholder: 'Name of the group', 'aria-label': 'Name of the group', className: 'grow', autocomplete: 'off' }), el('button', { className: 'go' }, 'Add')),
      ...groups.map(g => el('section', { className: 'card' },
        el('div', { className: 'row' }, el('h2', { className: 'grow' }, g.name), el('button', { onclick: act(async () => { if (!confirm(`Remove the group "${g.name}"? People who have access only through it lose it.`)) return false; await api('DELETE', `groups/${g.id}`); }, 'Group removed.') }, 'Remove group')),
        g.members.length ? table(['Person', ''], g.members.map(n => [n, el('button', { onclick: act(() => api('POST', `groups/${g.id}/members`, { name: n, on: false }), `${n} is out of the group.`) }, 'Take out')])) : el('p', { className: 'soft' }, 'Nobody is in it yet.'),
        el('form', { className: 'row', onsubmit: act(f => api('POST', `groups/${g.id}/members`, { name: f.get('name'), on: true }), 'Added to the group.') }, el('input', { name: 'name', required: true, placeholder: 'Name of the person', 'aria-label': 'Name of the person', className: 'grow' }), el('button', { className: 'go' }, 'Put in'))))];
  },
  async log() { return [el('h1', {}, 'History'), await past('log')]; },
};
const entries = l => table(['When', 'Who', 'What', 'About'], l.map(x => [time(x.at), x.who, x.what, [x.title, x.about?.replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/, s => day(Date.parse(s)))].filter((v, i, a) => v && a.indexOf(v) === i).join(': ')]));
/** A history, newest first, 500 lines at a time. */
async function past(path, changes = false) {
  const get = async before => (await api('GET', `${path}?changes=${changes ? 1 : 0}${before ? `&before=${before}` : ''}`)).log;
  let log = await get(); const card = el('section', { className: 'card' }), list = el('div'), more = el('button', { hidden: log.length < 500, onclick: async () => { more.disabled = true; try { const next = await get(log.at(-1).id); log = next.length ? next : log; list.append(entries(next)); more.hidden = next.length < 500; } catch (x) { say(x.message, true); } finally { more.disabled = false; } } }, 'Older');
  list.append(entries(log));
  card.append(el('div', { className: 'row' }, el('button', { onclick: async () => { try { card.replaceWith(await past(path, !changes)); } catch (x) { say(x.message, true); } } }, changes ? 'Show everything' : 'Only changes to access and accounts')), list, more);
  return card;
}
async function joinLink(u) {
  if (!confirm(`Make a link for ${u.name}? Whoever opens it and signs in with a company account gets this account, and its password stops working.`)) return;
  try { const { url } = await api('POST', `users/${u.id}/company`, {}); back(`Company sign-in for ${u.name}`, el('section', { className: 'card' }, el('p', {}, `Send this link to ${u.name} only. It works once, for 7 days.`), el('input', { value: url, readOnly: true, 'aria-label': 'The link', className: 'link', onfocus: e => e.target.select() }))); } catch (x) { say(x.message, true); }
}
async function history(d) {
  try { const log = await past(`docs/${d.id}/log`); say(''); main.replaceChildren(el('div', { className: 'row' }, el('button', { onclick: () => show() }, 'Back'), el('h1', { className: 'grow' }, d.title)), log); }
  catch (x) { say(x.message, true); }
}
const back = (title, ...kids) => { say(''); main.replaceChildren(el('div', { className: 'row' }, el('button', { onclick: () => show() }, 'Back'), el('h1', { className: 'grow' }, title)), ...kids); };
const secret = (name, label, auto) => [el('label', { htmlFor: name }, label), el('input', { id: name, name, type: 'password', required: true, minLength: name === 'old' ? 1 : 10, autocomplete: auto })];
function newPassword(u) {
  back(`New password for ${u.name}`, el('form', { className: 'card signin', onsubmit: act(f => api('PATCH', `users/${u.id}`, { password: f.get('password') }), `${u.name} has a new password and is signed out.`) }, ...secret('password', 'Password, 10 letters or more', 'new-password'), el('button', { className: 'go' }, 'Save')));
}
async function devices(u) {
  const own = u.name === me.name;
  try {
    const { devices: l } = await api('GET', own ? 'devices' : `users/${u.id}/devices`);
    back(`Devices of ${u.name}`, el('section', { className: 'card' }, el('p', { className: 'soft' }, 'Shutting a device out signs it out. If it is lost, change the password too: someone who knows it could sign in again.'), l.length ? table(['Device', 'Last used', 'Access', ''], l.map(d => [d.label, time(d.last), d.off ? 'Shut out' : 'On',
      el('button', { onclick: async () => { try { await api('POST', 'devices', { user: own ? undefined : u.id, id: d.id, off: !d.off }); await devices(u); } catch (x) { say(x.message, true); } } }, d.off ? 'Let in again' : 'Shut out')])) : 'No device yet.'));
  } catch (x) { say(x.message, true); }
}
/** The person's own second step: off, being set up, or on. */
async function second() {
  try {
    const s = await api('GET', 'second'), title = 'Phone code', to = kids => { back(title, el('section', { className: 'card signin' }, ...kids)); if (s.must) main.querySelector('button').hidden = true; };
    const go = (path, then) => async e => { e.preventDefault(); const f = Object.fromEntries(new FormData(e.target)), b = e.submitter; if (b) b.disabled = true; try { await then(await api('POST', `second/${path}`, f)); } catch (x) { say(x.message, true); if (b) b.disabled = false; } };
    const code = () => [el('label', { htmlFor: 'code' }, 'Code from your phone'), el('input', { id: 'code', name: 'code', required: true, autocomplete: 'one-time-code', maxLength: 20 })];
    if (s.on) return to([el('p', {}, `On. Signing in asks for a code from your phone. ${s.left} of 10 codes on paper are left.`), s.needed ? el('p', { className: 'soft' }, 'This server asks for it. For a new phone, take it off and set it up again.') : '', el('form', { onsubmit: go('off', async () => { await second(); say('Taken off.'); }) }, ...code(), el('button', {}, 'Take it off'))]);
    const codes = l => { to([el('h2', {}, 'It is on. Keep these codes'), el('p', {}, 'Each one signs you in once when you do not have your phone. Print them or write them down. They are not shown again.'), el('pre', { className: 'paper' }, l.join('\n')), el('button', { onclick: () => print() }, 'Print'), el('button', { className: 'go', onclick: () => { page = 'docs'; start().catch(x => say(x.message, true)); } }, 'I have them')]); main.querySelector('button').hidden = true; };
    const scan = v => to([el('h2', {}, 'Scan this with your phone'), el('p', {}, 'Open an authenticator app and add an account.'), qrPicture(v.address), el('details', {}, el('summary', {}, 'Type it instead'), el('p', { className: 'key' }, v.secret.match(/.{4}/g).join(' '))), el('form', { onsubmit: go('confirm', r => codes(r.codes)) }, ...code(), el('button', { className: 'go' }, 'Turn on'))]);
    to([el('p', {}, s.must ? 'This server asks for a second step. After your password you type a code from your phone.' : 'After your password you type a code from your phone. Someone who learns your password still cannot sign in.'), el('form', { onsubmit: go('start', scan) }, ...secret('password', 'Your password', 'current-password').map(x => { if (x.minLength > 0) x.minLength = 1; return x; }), el('button', { className: 'go' }, 'Set it up'))]);
    if (s.must) say('Set up your phone code to go on.');
  } catch (x) { say(x.message, true); }
}
function account() {
  back(me.name, me.company ? '' : el('p', {}, el('button', { onclick: second }, 'Phone code')), me.company ? el('p', { className: 'card' }, 'You sign in with your company account.') : el('form', { className: 'card signin', onsubmit: async e => {
    e.preventDefault(); const f = new FormData(e.target);
    try { await api('POST', 'password', { old: f.get('old'), password: f.get('password') }); signedOut(); say('Password changed. Sign in with the new one.'); } catch (x) { say(x.message, true); }
  } }, ...secret('old', 'Old password', 'current-password'), ...secret('password', 'New password, 10 letters or more', 'new-password'), el('button', { className: 'go' }, 'Change password')), el('button', { onclick: () => devices(me) }, 'My devices'));
}
async function show() {
  const kids = await PAGES[page]();
  main.replaceChildren(...kids);
  document.querySelectorAll('[data-page]').forEach(b => { if (b.dataset.page === page) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
}
async function start() {
  me = await api('GET', 'me'); page = 'docs';
  if (me.setUp) { $('header').hidden = true; await second(); return; }
  $('header').hidden = false; $('#me').textContent = me.name;
  document.querySelectorAll('[data-admin]').forEach(b => { b.hidden = me.role !== 'admin'; });
  await show();
}
document.querySelectorAll('[data-page]').forEach(b => b.addEventListener('click', () => { page = b.dataset.page; say(''); show().catch(x => say(x.message, true)); }));
$('#me').addEventListener('click', account);
$('#out').addEventListener('click', async () => { await api('POST', 'logout').catch(() => {}); signedOut(); say(''); });
/* (back from the company sign-in: the ticket is used once and taken out of the address) */
const ticket = /^#ticket=([\w-]{43})$/.exec(location.hash)?.[1], said = saidInAddress(), company = (await fetch('/api/about').then(r => r.json()).catch(() => ({}))).sso;
if (ticket || said) window.history.replaceState(null, '', '/');
if (ticket) try { const v = await api('POST', 'sso/finish', { ticket }); token = v.token; sessionStorage.setItem('rights', token); } catch (x) { say(x.message, true); }
if (said) say(said, true);
if (token) start().catch(x => { if (token) signedOut(); say(x.message, true); }); else signIn();
