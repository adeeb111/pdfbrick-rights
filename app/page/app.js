/* The window of the Windows app: the first setup (account, backups, done) and one screen that says how the server is.
   It shares its pieces with the server's own pages, and can do only what the app's commands allow. */
import { $, btn, el, field, go, ico, say, sure } from '/ui.js';
import { copied, maker, strong } from '/how.js';

const ask = (what, about = {}) => window.__TAURI__.core.invoke(what, about).catch(e => { throw new Error(typeof e === 'string' ? e : 'That did not work. Start PDFBrick Rights again.'); });
const main = $('main'), head = (title, about) => el('div', { className: 'head' }, el('div', { className: 'grow' }, el('h1', {}, title), about ? el('p', { className: 'soft' }, about) : null));
const card = (...kids) => el('section', { className: 'card' }, ...kids);
const line = (icon, title, text, ...more) => el('div', { className: 'line' }, ico(icon), el('span', { className: 'grow' }, el('b', {}, title), text ? el('small', {}, text) : null), ...more);
const warned = (title, text, ...more) => el('section', { className: 'card warned' }, line('warn', title, text), ...more);
const back = to => btn('back', 'Back', () => to());
/** Shows a screen, and whoever listens to the page is taken there too. */
let screen = '', working = false;
const show = (name, ...kids) => { screen = name; main.replaceChildren(...kids.flat().filter(Boolean)); scrollTo(0, 0); const h = $('h1'); if (h) { h.tabIndex = -1; h.focus({ preventScroll: true }); } };
/** While something is being done its button says so, and nothing can be pressed twice. */
async function doing(button, words, work) {
  const text = button.querySelector('span:last-child'), was = text.textContent, all = [...main.querySelectorAll('button, input')].filter(b => !b.disabled);
  working = true; text.textContent = words; for (const b of all) b.disabled = true; say('');
  try { return await work(); } catch (e) { say(e.message, true); return undefined; } finally { working = false; text.textContent = was; for (const b of all) b.disabled = false; }
}
const did = Symbol('did');

/* ---- the first setup */
function first() {
  const form = el('form', { className: 'card', onsubmit: async e => {
    e.preventDefault(); const { name, password } = form.elements;
    if (await doing(form.querySelector('.go'), 'Making it...', async () => { await ask('add_admin', { name: name.value, password: password.value }); return did; }) === did) { password.value = ''; backups(true); }
  } }, el('h2', {}, 'Your account'),
  field('person', 'Your name', { name: 'name', required: true, maxLength: 80, autocomplete: 'username' }),
  field('lock', 'A password, 10 letters or more', { name: 'password', type: 'password', required: true, minLength: 10, maxLength: 200, autocomplete: 'new-password' }),
  el('div', { className: 'row' }, maker(() => form), btn('copy', 'Copy', () => { const p = form.elements.password.value; if (p) copied(p); else say('There is no password yet.', true); })),
  go('forward', 'Start new'));
  show('first', head('Start your own server', 'Step 1 of 3. This PC will keep the keys of the files you protect.'), form,
    card(line('save', 'I have a backup', 'From another PC, or from before this one was set up again.'), btn('back', 'Put a backup back', () => putBack(true))));
}

/** Where the backups go. `begin`: in the first setup. `now`: the present ones, which are changed. */
function backups(begin, now = null) {
  let dir = null, phrase = now ? null : strong(), saved = false;
  const place = el('div'), paper = el('div'), foot = el('div', { className: 'row' }), make = go('save', now ? 'Use this from now on' : 'Make the first backup');
  make.type = 'button';
  const draw = () => {
    place.replaceChildren(line('save', dir ? dir.dir : now ? now.dir : 'No folder chosen yet', dir || now ? '' : 'Best is a USB stick or another disk.', btn('edit', dir || now ? 'Another folder' : 'Choose a folder', async () => { try { const d = await ask('choose_folder'); if (d) { dir = d; draw(); } } catch (e) { say(e.message, true); } })));
    if (dir?.sameDisk) place.append(line('warn', 'This is on the same disk as the server', 'If the disk breaks, both are gone. You can use it, but another disk is safer.'));
    if (phrase) paper.replaceChildren(el('section', { className: 'card' }, el('h2', {}, 'The passphrase of your backups'), el('p', { className: 'soft' }, 'Without it a backup cannot be opened. Keep it somewhere else than on this PC.'), el('p', { className: 'key' }, phrase),
      el('div', { className: 'row' }, btn('copy', 'Copy', () => copied(phrase))),
      el('label', { className: 'line' }, el('input', { type: 'checkbox', role: 'switch', checked: saved, onchange: e => { saved = e.target.checked; ready(); } }), el('span', { className: 'grow' }, el('b', {}, 'I saved it'), el('small', {}, 'In a password manager, or on paper.')))));
    else paper.replaceChildren(card(line('key', 'The passphrase stays the same', 'Older backups open only with the one they were made with.', btn('ai', 'Make a new one', () => { phrase = strong(); saved = false; draw(); }))));
    ready();
  };
  const ready = () => { make.disabled = !(dir || (now && phrase)) || (phrase && !saved); };
  make.addEventListener('click', async () => {
    if (await doing(make, 'Making a backup and checking it...', async () => { await ask('set_backups', { dir: (dir ?? now).dir, passphrase: phrase }); return did; }) !== did) return;
    if (begin) done(true); else { await home(true); say('The backup is made, and it was checked.'); }
  });
  foot.append(make, begin ? btn('clock', 'Later', () => done(false)) : back(() => home()));
  draw();
  show('backups', head(now ? 'Change the backups' : 'A backup every day', !now ? `${begin ? 'Step 2 of 3. ' : ''}If this PC breaks, only a backup opens your files again.` : 'The new choice counts only if a first backup with it works.'), card(place), paper, foot);
}

function done(kept) {
  const pc = el('input', { type: 'checkbox', role: 'switch', checked: true }), end = go('check', 'Finish');
  end.type = 'button'; end.addEventListener('click', async () => { if (await doing(end, 'One moment...', async () => { await ask('finish', { withPc: pc.checked }); return did; }) === did) home(true); });
  show('done', head('Your server is ready', 'Step 3 of 3.'), kept ? card(line('check', 'The first backup works', 'From now on one is made every day while this PC is on.')) : warned('There are no backups yet', 'If this PC breaks, no protected file can be opened again.'),
    card(el('label', { className: 'line' }, ico('power'), el('span', { className: 'grow' }, el('b', {}, 'Start with this PC'), el('small', {}, 'Protected files open only while it runs.')), pc)),
    card(line('hide', 'You can close this window', 'The server goes on. Its picture stays beside the clock, at the bottom right of the screen.')), end);
}

/* ---- the one screen after that */
const day = t => new Date(t).toLocaleString(undefined, { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
const STATE = {
  running: ['check', 'Running', 'Protected files can be opened.'], starting: ['clock', 'Starting', 'This takes a moment.'], again: ['clock', 'Starting again', 'The server stopped. It is being started again.'],
  stopped: ['warn', 'Not running', 'Protected files cannot be opened now.'], failed: ['warn', 'Not running', ''], unwell: ['warn', 'Something is wrong', ''],
};
function state(s) {
  const [icon, title, text] = STATE[s.server.is], bad = ['stopped', 'failed', 'unwell'].includes(s.server.is), up = ['running', 'unwell'].includes(s.server.is), start = go('web', 'Open'); start.type = 'button'; start.disabled = !up;
  start.addEventListener('click', () => ask('open', { what: 'server' }).catch(e => say(e.message, true)));
  return el('section', { className: `card${bad ? ' warned' : ''}` }, line(icon, title, s.server.why ?? text), el('div', { className: 'row' }, start, bad ? btn('power', 'Try again', async () => { await ask('try_again'); home(); }) : null, bad ? btn('doc', 'What the server wrote', () => ask('open', { what: 'log' }).catch(e => say(e.message, true))) : null));
}
function saved(s) {
  const b = s.backup, st = s.status, change = btn('edit', 'Change', () => backups(false, { dir: b.dir }));
  if (!b) return warned('There are no backups', 'If this PC breaks, no protected file can be opened again.', el('div', { className: 'row' }, btn('save', 'Set up backups', () => backups(false))));
  const why = !b.there ? 'The folder is not there. Is the disk plugged in?' : st?.backupProblem || (st?.backupOldKeys ? 'The keys were changed after the last backup.' : ''), now = btn('save', 'Back up now', async () => { if (await doing(now, 'Making a backup and checking it...', async () => { await ask('back_up'); return did; }) === did) { await home(true); say('The backup is made, and it was checked.'); } });
  return el('section', { className: `card${why ? ' warned' : ''}` }, line(why ? 'warn' : 'save', why ? 'The last backup did not work' : 'Backups', why || (st?.lastBackup ? `The last one was made and checked on ${day(st.lastBackup)}.` : 'None is made yet.')),
    line('doc', b.dir, b.sameDisk ? 'On the same disk as the server. Another disk is safer.' : 'One is made every day while this PC is on.'),
    el('div', { className: 'row' }, now, change, btn('read', 'Open the folder', () => ask('open', { what: 'backups' }).catch(e => say(e.message, true))), btn('key', 'Show the passphrase', async () => {
      try { const p = await ask('passphrase'); if (await sure('key', 'Passphrase of your backups', p, 'Copy')) copied(p); } catch (e) { say(e.message, true); }
    })));
}
let drawn = '';

/** Draws the state. `fresh`: the server is asked for its numbers again. Drawn anew only when something is different, so nothing jumps under the mouse. */
async function home(fresh = false, quiet = false) {
  let s; try { s = await ask('look', { fresh }); } catch (e) { say(e.message, true); return; }
  if (quiet && (screen !== 'home' || working)) return;
  const { told, ...rest } = s, is = JSON.stringify(rest); if (told) say(told, true);
  if (!s.done) return next(s);
  if (quiet && is === drawn) return; drawn = is;
  const pc = el('input', { type: 'checkbox', role: 'switch', checked: s.withPc, onchange: async e => { e.target.disabled = true; try { await ask('start_with_pc', { on: e.target.checked }); } catch (x) { say(x.message, true); } home(); } });
  const kids = [head('This PC keeps your keys', s.status ? `${s.status.documents} ${s.status.documents === 1 ? 'document' : 'documents'}, ${s.status.accounts} ${s.status.accounts === 1 ? 'person' : 'people'}` : ''), state(s),
    s.trouble && !s.server.why ? warned('The server says', s.trouble) : null, saved(s),
    card(el('label', { className: 'line' }, ico('power'), el('span', { className: 'grow' }, el('b', {}, 'Start with this PC'), el('small', {}, 'Protected files open only while it runs.')), pc),
      line('computer', 'Only this PC can reach it', 'Other phones and computers need an address of their own first.', btn('help', 'How it works', () => ask('open', { what: 'how' }).catch(e => say(e.message, true))))),
    card(line('back', 'Put a backup back', 'When something went wrong, or on a new PC.', btn('forward', 'Choose', () => putBack(false)))),
    el('p', { className: 'soft' }, `Closing this window does not stop the server: it goes on beside the clock. To stop it, right-click its picture there. Version ${s.version}`)];
  if (quiet) { screen = 'home'; main.replaceChildren(...kids.filter(Boolean)); } else show('home', kids);
}
/** An unfinished setup goes on where it was left. */
function next(s) {
  if (!s.status?.admins) { if (s.trouble && !s.status) show('first', head('Something is wrong', ''), warned('The server says', s.trouble), card(btn('back', 'Put a backup back', () => putBack(true)))); else first(); return; }
  if (s.backup) done(true); else backups(true);
}

function putBack(begin) {
  let file = null;
  const row = el('div'), form = el('form', { className: 'card', onsubmit: async e => {
    e.preventDefault(); if (!file) { say('Choose the backup first.', true); return; }
    const pass = form.elements.passphrase;
    if (!begin && !await sure('back', 'Put this backup back?', 'The server becomes as it was on that day. Access you took away after it is back. What is there now is kept in a folder beside it.', 'Put it back')) return;
    const r = await doing(form.querySelector('.go'), 'Checking the backup and putting it back...', async () => ({ old: await ask('put_back', { file, passphrase: pass.value }) }));
    if (!r) return; pass.value = ''; after(begin, r.old);
  } }, row, field('key', 'Its passphrase', { name: 'passphrase', type: 'password', required: true, maxLength: 1000, autocomplete: 'off' }), go('back', 'Put it back'));
  const draw = () => row.replaceChildren(line('save', file ?? 'No backup chosen yet', file ? '' : 'Its name begins with pdfbrick-rights.', btn('edit', file ? 'Another one' : 'Choose', async () => { try { const f = await ask('choose_backup'); if (f) { file = f; draw(); } } catch (e) { say(e.message, true); } })));
  draw();
  show('back', head('Put a backup back', begin ? 'Step 1 of 3.' : 'It is checked first. If it does not work, nothing changes.'), form, el('div', { className: 'row' }, back(begin ? first : () => home())));
}
function after(begin, old) {
  const on = go('forward', 'Go on'); on.type = 'button'; on.addEventListener('click', () => (begin ? backups(true) : home(true)));
  show('after', head('The backup is back'), el('section', { className: 'card' }, line('warn', 'Look through who may open what', 'Access you took away after the day of this backup is back.', btn('web', 'Open the documents', () => ask('open', { what: 'documents' }).catch(e => say(e.message, true)))),
    old ? line('save', 'What was there before is kept', old) : null), on);
}

/* (a hidden window asks for nothing) */
setInterval(() => { if (!document.hidden && !working && screen === 'home' && !document.querySelector('dialog[open]')) home(false, true); }, 2000);
home(true);
