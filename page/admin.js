/* The admin page. Every name and title is put in as text, never as HTML. The session lives in this tab only. */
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
  if (!r.ok) { if (r.status === 401 && token) { signedOut(); } throw new Error(v.message ?? 'The server had a problem.'); }
  return v;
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

function signIn() {
  main.replaceChildren(el('form', { className: 'card signin', onsubmit: async e => {
    e.preventDefault(); const f = new FormData(e.target), b = e.submitter; if (b) b.disabled = true;
    try { const v = await api('POST', 'login', { name: f.get('name'), password: f.get('password') }); token = v.token; sessionStorage.setItem('rights', token); say(''); await start(); }
    catch (x) { say(x.message, true); if (b) b.disabled = false; }
  } }, el('h1', {}, 'PDFBrick Rights'), el('label', { htmlFor: 'n' }, 'Name'), el('input', { id: 'n', name: 'name', required: true, autocomplete: 'username' }),
  el('label', { htmlFor: 'p' }, 'Password'), el('input', { id: 'p', name: 'password', type: 'password', required: true, autocomplete: 'current-password' }), el('button', { className: 'go' }, 'Sign in')), company ? el('p', { className: 'signin' }, el('a', { className: 'button', href: '/sso/start' }, `Sign in with ${company}`)) : '');
}

const table = (heads, rows) => el('div', { className: 'scroll' }, el('table', {}, el('thead', {}, el('tr', {}, ...heads.map(h => el('th', {}, h)))), el('tbody', {}, ...rows.map(r => el('tr', {}, ...r.map(c => el('td', {}, c ?? '')))))));
const status = p => p.revoked ? 'Taken away' : !p.active ? 'Account off' : p.until && p.until <= Date.now() ? `Ended ${day(p.until)}` : p.until ? `Until ${day(p.until)}` : 'No end date', offline = h => h ? OFFLINE.find(([n]) => n === h)?.[1] ?? `Offline ${h} hours` : '';

const PAGES = {
  async docs() {
    if (me.role === 'reader') return [el('h1', {}, 'Documents'), el('p', { className: 'soft' }, 'Open your documents in PDFBrick, or here in the browser.'), el('a', { className: 'button go', href: '/view' }, 'Read a document')];
    const { docs } = await api('GET', 'docs'), { groups } = await api('GET', 'groups');
    if (!docs.length) return [el('h1', {}, 'Documents'), el('p', { className: 'soft' }, 'Nothing yet. Protect a PDF in PDFBrick and it shows here.')];
    return [el('h1', {}, 'Documents'), ...docs.map(d => el('section', { className: 'card' },
      el('div', { className: 'row' }, el('div', { className: 'grow' }, el('h2', {}, d.title), el('span', { className: 'soft' }, `${d.owner}, ${day(d.created)}${d.revoked ? '. Closed to everyone' : ''}`)),
        el('button', { onclick: act(async () => { if (!d.revoked && !confirm(`Close "${d.title}" to everyone?`)) return false; await api('PATCH', `docs/${d.id}`, { revoked: !d.revoked }); }, d.revoked ? 'Open again.' : 'Closed to everyone.') }, d.revoked ? 'Open again' : 'Close to everyone'),
        el('button', { onclick: act(() => api('PATCH', `docs/${d.id}`, { watermark: !d.watermark }), d.watermark ? 'No name on the pages.' : 'Each reader sees their own name across the pages.') }, d.watermark ? 'Name on pages: on' : 'Name on pages: off'),
        el('button', { onclick: () => history(d) }, 'History'),
        me.role === 'admin' ? el('button', { onclick: act(async () => { const n = prompt(`Hand "${d.title}" over to which author?`); if (!n) return false; await api('POST', `docs/${d.id}/owner`, { name: n }); }, 'Handed over.') }, 'Hand over') : null),
      table(['Person', 'May', 'Access', ''], d.people.map(p => [p.group ? `${p.name} (group of ${p.members})` : p.name, ['Read', ...p.rights.map(r => NAMES[r])].join(', '), [status(p), !p.revoked && offline(p.offline)].filter(Boolean).join('. '),
        p.revoked ? '' : el('button', { onclick: act(() => api('POST', `docs/${d.id}/revoke`, p.group ? { group: p.name } : { name: p.name }), `${p.name} can no longer open it.`) }, 'Take away')])),
      el('form', { className: 'row', onsubmit: act(f => api('POST', `docs/${d.id}/people`, { ...(f.get('to') ? { group: f.get('to') } : { name: f.get('name') }), rights: f.getAll('rights'), until: endOf(f.get('until')), offline: Number(f.get('offline')) }), 'Access given.') },
        groups.length ? el('select', { name: 'to', 'aria-label': 'A person or a group', onchange: e => { const n = e.target.form.elements.name; n.hidden = !!e.target.value; n.required = !e.target.value; } }, el('option', { value: '' }, 'A person'), ...groups.map(g => el('option', { value: g.name }, `Group: ${g.name}`))) : null,
        el('input', { name: 'name', required: true, placeholder: 'Name of the person', 'aria-label': 'Name of the person', className: 'grow' }),
        ...RIGHTS.map(([v, l]) => el('label', { className: 'tick' }, el('input', { type: 'checkbox', name: 'rights', value: v }), l)),
        el('label', { className: 'tick' }, 'Until', el('input', { type: 'date', name: 'until' })), el('select', { name: 'offline', 'aria-label': 'Reading without the server' }, ...OFFLINE.map(([v, l]) => el('option', { value: v }, l))), el('button', { className: 'go' }, 'Give access'))))];
  },
  async users() {
    const { users } = await api('GET', 'users'), s = await api('GET', 'status'), old = !s.lastBackup || Date.now() - s.lastBackup > 7 * 86_400_000;
    return [el('h1', {}, 'People'),
      el('p', { className: 'card' }, `${s.documents} ${s.documents === 1 ? 'document' : 'documents'}, ${s.accounts} ${s.accounts === 1 ? 'account' : 'accounts'}. `, s.lastBackup ? `Last backup ${day(s.lastBackup)}. ` : 'No backup yet. ', old ? 'Make one now: if this server is lost without a backup, no document can be opened again.' : ''),
      el('form', { className: 'card row', onsubmit: act(f => api('POST', 'users', { name: f.get('name'), password: f.get('password'), role: f.get('role') }), 'Account added.') },
        el('input', { name: 'name', required: true, placeholder: 'Name', 'aria-label': 'Name', className: 'grow', autocomplete: 'off' }),
        el('input', { name: 'password', type: 'password', required: true, minLength: 10, placeholder: 'Password, 10 or more', 'aria-label': 'Password, 10 letters or more', className: 'grow', autocomplete: 'new-password' }),
        el('select', { name: 'role', 'aria-label': 'Role' }, ...ROLES.map(([v, l]) => el('option', { value: v }, l))), el('button', { className: 'go' }, 'Add')),
      el('section', { className: 'card' }, table(['Name', 'Role', 'Account', ''], users.map(u => [u.name,
        el('select', { 'aria-label': `Role of ${u.name}`, onchange: act2(e => api('PATCH', `users/${u.id}`, { role: e.target.value }), 'Role changed.') }, ...ROLES.map(([v]) => el('option', { value: v, selected: v === u.role }, v))), `${u.active ? 'On' : 'Off'}${u.company ? ', company account' : ''}`,
        el('div', { className: 'row' }, u.company ? null : el('button', { onclick: () => newPassword(u) }, 'New password'), el('button', { onclick: () => devices(u) }, 'Devices'), el('button', { onclick: act(() => api('PATCH', `users/${u.id}`, { active: !u.active }), u.active ? `${u.name} is signed out and cannot sign in.` : `${u.name} can sign in again.`) }, u.active ? 'Turn off' : 'Turn on'))])))];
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
  async log() { return [el('h1', {}, 'History'), el('section', { className: 'card' }, entries((await api('GET', 'log')).log))]; },
};
const entries = l => table(['When', 'Who', 'What', 'About'], l.map(x => [time(x.at), x.who, x.what, [x.title, x.about].filter((v, i, a) => v && a.indexOf(v) === i).join(': ')]));
async function history(d) {
  try { const { log } = await api('GET', `docs/${d.id}/log`); say(''); main.replaceChildren(el('div', { className: 'row' }, el('button', { onclick: () => show() }, 'Back'), el('h1', { className: 'grow' }, d.title)), el('section', { className: 'card' }, entries(log))); }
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
    back(`Devices of ${u.name}`, el('section', { className: 'card' }, l.length ? table(['Device', 'Last used', 'Access', ''], l.map(d => [d.label, time(d.last), d.off ? 'Shut out' : 'On',
      el('button', { onclick: async () => { try { await api('POST', 'devices', { user: own ? undefined : u.id, id: d.id, off: !d.off }); await devices(u); } catch (x) { say(x.message, true); } } }, d.off ? 'Let in again' : 'Shut out')])) : 'No device yet.'));
  } catch (x) { say(x.message, true); }
}
function account() {
  back(me.name, el('form', { className: 'card signin', onsubmit: async e => {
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
  $('header').hidden = false; $('#me').textContent = me.name;
  document.querySelectorAll('[data-admin]').forEach(b => { b.hidden = me.role !== 'admin'; });
  await show();
}
document.querySelectorAll('[data-page]').forEach(b => b.addEventListener('click', () => { page = b.dataset.page; say(''); show().catch(x => say(x.message, true)); }));
$('#me').addEventListener('click', account);
$('#out').addEventListener('click', async () => { await api('POST', 'logout').catch(() => {}); signedOut(); say(''); });
/* (back from the company sign-in: the ticket is used once and taken out of the address) */
const SAID = { 'sso-failed': 'The company sign-in did not work or took too long. Try again.', 'sso-down': 'The company sign-in does not answer. Try again later.', 'no-account': 'You have no account here. Ask the person who manages the server.', 'name-taken': 'There is already another account with your name. Ask the person who manages the server.', 'account-off': 'Your account is turned off.', busy: 'The server is busy. Try again in a moment.' };
const ticket = /^#ticket=([\w-]{43})$/.exec(location.hash)?.[1], said = new URLSearchParams(location.search).get('said');
if (ticket || said) window.history.replaceState(null, '', '/');
if (ticket) try { const v = await api('POST', 'sso/finish', { ticket }); token = v.token; sessionStorage.setItem('rights', token); } catch (x) { say(x.message, true); }
if (said && Object.hasOwn(SAID, said)) say(SAID[said], true);
const company = (await fetch('/api/about').then(r => r.json()).catch(() => ({}))).sso;
if (token) start().catch(x => { if (token) signedOut(); say(x.message, true); }); else signIn();
