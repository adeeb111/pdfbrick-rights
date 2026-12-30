/* Adding many people from a list: it is read here in the browser, checked by the server, then added a few at a time. The
   passwords are made here, live only in this page, and are shown once, to print or to keep as a file. */
import { onlyHere, strong } from '/how.js';
import { btn, el, empty, face, go, ico, say, steps, tag } from '/ui.js';

const MOST = 500, BATCH = 5, MOST_FILE = 1024 * 1024;
/* (what the first line may call its columns; without such a line: name, group, role) */
const HEADS = { name: ['name', 'full name', 'student', 'pupil', 'member', 'person', 'user', 'username', 'nom', 'nombre', 'nome', 'naam'], first: ['first name', 'firstname', 'given name'], last: ['last name', 'lastname', 'surname', 'family name'], group: ['group', 'class', 'team', 'groupe', 'grupo', 'klasse'], role: ['role'] };

/** The text of a chosen file. Excel on Windows still writes older letters, and its own files are no lists at all. */
export function textOf(bytes) {
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) throw new Error('This is an Excel file. In Excel, choose Save as, then CSV, and take that file.');
  const as = (kind, fatal) => new TextDecoder(kind, { fatal }).decode(bytes);
  let text; if (bytes[0] === 0xff && bytes[1] === 0xfe) text = as('utf-16le'); else if (bytes[0] === 0xfe && bytes[1] === 0xff) text = as('utf-16be'); else try { text = as('utf-8', true); } catch { text = as('windows-1252'); }
  if (text.includes('\0')) throw new Error('This is not a list. Choose a text or CSV file.');
  return text;
}
/** Splits a text into lines and cells. A quote counts only where a cell begins, so Ann "Annie" Field stays as it is. */
function cut(text, by) {
  const rows = []; let cells = [], cell = '', quoted = false, begun = false, line = 1, from = 1;
  const endCell = () => { cells.push(cell.trim()); cell = ''; begun = false; }, endRow = () => { endCell(); if (cells.some(Boolean)) rows.push({ line: from, cells }); cells = []; };
  for (let i = 0; i < text.length; i++) {
    const c = text[i]; if (c === '\n') line++;
    if (quoted) { if (c !== '"') cell += c; else if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false; }
    else if (c === '"' && !begun) { quoted = begun = true; cell = ''; }
    else if (c === by) endCell();
    else if (c === '\n') { endRow(); from = line; }
    else { cell += c; if (c.trim()) begun = true; }
  }
  endRow(); return { rows, open: quoted };
}
/** The people in a list: `[{ line, name, group, role }]`, or `{ line, wrong }` for a line that cannot be read. */
export function peopleIn(text) {
  const t = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  /* (the sign between the columns is the one that cuts the most lines) */
  const [{ rows, open }] = ['\t', ';', ','].map(by => cut(t, by)).map(x => ({ ...x, n: x.rows.filter(r => r.cells.length > 1).length })).sort((a, b) => b.n - a.n);
  if (open) throw new Error('A quote mark is opened in this list and never closed. Take it out and check again.');
  const top = (rows[0]?.cells ?? []).map(c => c.toLowerCase().replace(/[\s_-]+/g, ' ')), where = Object.fromEntries(Object.entries(HEADS).map(([k, words]) => [k, top.findIndex(c => words.includes(c))]));
  const headed = where.name >= 0 || where.first >= 0 || where.last >= 0;
  return (headed ? rows.slice(1) : rows).map(({ line, cells }) => {
    const at = i => (i >= 0 ? cells[i] ?? '' : '');
    if (headed) return { line, name: where.name >= 0 ? at(where.name) : [at(where.first), at(where.last)].filter(Boolean).join(' '), group: at(where.group), role: at(where.role) };
    while (cells.length > 1 && !cells.at(-1)) cells.pop();
    return cells.length > 3 ? { line, wrong: `It has ${cells.length} parts. Only name, group and role are needed.` } : { line, name: cells[0], group: at(1), role: at(2) };
  });
}
/** The passwords as a file for a spreadsheet: a name that looks like a sum must not be worked out by it. */
export function csvOf(people, address) {
  const cell = v => { const s = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v; return /[",;\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s; };
  return `\uFEFF${[['name', 'password', 'group', 'address'], ...people.map(p => [p.name, p.password, p.group, address])].map(r => r.map(cell).join(',')).join('\r\n')}\r\n`;
}
const wait = ms => new Promise(r => setTimeout(r, ms));

export default ({ api, head, line, link, count }) => {
  const door = () => el('section', { className: 'card' }, line('group', 'Add many at once', 'From a list of names, such as a class', ['roster']));
  /* (hundreds of lines are drawn a part at a time) */
  const some = (list, draw) => { const box = el('div'); let n = 0; const more = btn('plus', 'Show more', () => next()), next = () => { box.append(...list.slice(n, n + 50).map(draw)); n += 50; more.hidden = n >= list.length; }; next(); return [box, more]; };
  const row = (p, icon, text, ...more) => el('div', { className: 'line' }, icon ? ico(icon) : face(p.name), el('span', { className: 'grow' }, el('b', {}, p.name || `Line ${p.line}`), text ? el('small', {}, text) : null), ...more);
  const told = (icon, title, text) => el('div', { className: 'line' }, ico(icon), el('span', { className: 'grow' }, el('b', {}, title), text ? el('small', {}, text) : null));
  const turned = (icon, title, text, onchange) => el('label', { className: 'line' }, ico(icon), el('span', { className: 'grow' }, el('b', {}, title), el('small', {}, text)), el('input', { type: 'checkbox', role: 'switch', onchange }));
  const DOES = { author: 'Shares', admin: 'Manages' };

  function screen() {
    const box = el('div', { className: 'stack' }), put = (...kids) => { box.replaceChildren(...kids.filter(Boolean)); scrollTo(0, 0); };
    const area = el('textarea', { id: 'list', rows: 9, spellcheck: false, autocomplete: 'off', placeholder: 'Rosa Lane, Class 5B\nBen, Class 5B' });
    const file = el('input', { type: 'file', accept: '.csv,.txt,.tsv,text/csv,text/plain', hidden: true, onchange: async () => {
      const f = file.files[0]; file.value = ''; if (!f) return;
      try { if (f.size > MOST_FILE) throw new Error('This file is too big for a list of names.'); area.value = textOf(new Uint8Array(await f.arrayBuffer())).replace(/^\uFEFF/, ''); say(''); await check(); } catch (x) { say(x.message, true); }
    } });

    const first = () => put(steps([['doc', 'Your list', 'One person on each line'], ['check', 'We check it', 'Nothing is added yet'], ['print', 'Print the slips', 'One password for each']]),
      el('form', { className: 'card', onsubmit: async e => { e.preventDefault(); const b = e.submitter; if (b) b.disabled = true; try { say(''); await check(); } catch (x) { say(x.message, true); } finally { if (b) b.disabled = false; } } },
        el('h2', {}, el('label', { htmlFor: 'list' }, 'Names, one on each line')), el('p', { className: 'soft' }, 'After the name you may write a comma and a group.'), area, file, el('div', { className: 'two' }, btn('doc', 'Choose a file', () => file.click()), go('forward', 'Check it'))));

    async function check() {
      const all = peopleIn(area.value), good = all.filter(p => !p.wrong);
      if (!all.length) throw new Error('There is nobody in this list yet.');
      if (all.length > MOST) throw new Error(`This list has ${all.length} people. At most ${MOST} at once: split it.`);
      const { rows, groups } = good.length ? await api('POST', 'roster/check', { people: good }) : { rows: [], groups: [] };
      const of = state => rows.filter(r => r.state === state), wrong = [...all.filter(p => p.wrong).map(p => ({ line: p.line, why: p.wrong })), ...of('wrong')].sort((a, b) => a.line - b.line), fresh = of('new'), again = of('again'), there = of('there'), join = there.filter(p => p.group && !p.in), high = fresh.filter(p => p.role !== 'reader');
      let trusted = false, joins = false;
      const button = go('check', ''), name = () => { const n = fresh.length + again.length; button.lastChild.textContent = n ? `Add ${count(n, 'person', 'people')}` : `Put ${count(join.length, 'person', 'people')} in their group`; button.hidden = !n && !joins; }; name();
      button.type = 'button'; button.addEventListener('click', () => { say(''); add([...fresh.map(p => ({ ...p, role: trusted ? p.role : 'reader' })), ...again, ...(joins ? join.map(p => ({ ...p, join: true })) : [])], trusted); });
      const group = p => [p.group, trusted || p.state !== 'new' ? DOES[p.role] : null].filter(Boolean).join(', ');
      const part = (icon, title, text, list, draw, open = false) => (list.length ? el('details', { className: 'card', open }, el('summary', { className: 'row' }, ico(icon), el('b', {}, title)), text ? el('p', { className: 'soft' }, text) : null, ...some(list, draw)) : null);
      put(part('warn', `${count(wrong.length, 'line', 'lines')} cannot be added`, 'Go back and change them, or go on without them.', wrong, p => row(p, 'warn', p.name ? `Line ${p.line}. ${p.why}` : p.why), true),
        fresh.length || again.length || join.length ? null : empty('people', 'Nobody new in this list', ''),
        part('plus', `${count(fresh.length, 'person', 'people')} will be added`, '', fresh, p => row(p, null, group(p), p.role === 'reader' ? null : tag('warn', DOES[p.role])), true),
        part('key', `${count(again.length, 'person gets', 'people get')} a new password`, 'They were added before, but the page was closed before you saw their passwords.', again, p => row(p, null, group(p))),
        part('people', `${count(there.length, 'person is', 'people are')} here already`, 'Their password and what they may do stay as they are.', there, p => row(p, null, [p.off && 'Account is off', p.group && (p.in ? `Is in ${p.group}` : `Not in ${p.group} yet`)].filter(Boolean).join(', '))),
        groups.length || high.length || join.length ? el('section', { className: 'card' }, groups.length ? told('group', `${count(groups.length, 'new group', 'new groups')}`, groups.length > 6 ? `${groups.slice(0, 6).join(', ')} and ${groups.length - 6} more` : groups.join(', ')) : null,
          high.length ? turned('warn', `${count(high.length, 'person', 'people')} may do more than read`, 'Sharing, or managing everything. Off: they can only read.', e => { trusted = e.target.checked; }) : null,
          join.length ? turned('group', `Put ${count(join.length, 'person', 'people')} in the group too`, 'Those who are here already. Be sure they are the same people.', e => { joins = e.target.checked; name(); }) : null) : null,
        el('div', { className: 'two' }, btn('back', 'Change the list', first), button));
    }

    /** A few at a time. The same batch is sent again after a failure: the server knows it by `run` and makes nobody twice. */
    async function add(list, trusted) {
      const run = strong(), all = list.map(p => ({ ...p, ...(p.join ? {} : { password: strong() }) })), made = []; let at = 0, other = 0;
      const bar = el('progress', { max: all.length, value: 0, 'aria-label': 'How many are done' }), text = el('p', { className: 'soft', role: 'status' }), stopped = el('div', { className: 'stack', hidden: true });
      const leave = e => { e.preventDefault(); }; addEventListener('beforeunload', leave);
      /* (another screen was opened: what is done stays, and the same list goes on from there) */
      const gone = () => !box.isConnected, over = () => removeEventListener('beforeunload', leave);
      const finish = () => { if (!made.length) { over(); put(empty('check', 'Done', other ? `${count(other, 'person was', 'people were')} here already.` : 'They are in their groups now.', link(['people'], 'button go', ico('check'), el('span', {}, 'See the people')))); return; } slips(made, run, all.length - at, other, over); };
      const work = async () => {
        stopped.hidden = true; let busy = 0;
        while (at < all.length) {
          if (gone()) return over();
          bar.value = at; text.textContent = `${at} of ${all.length} done`; const some = all.slice(at, at + BATCH);
          try {
            const { done } = await api('POST', 'roster/add', { run, trusted, people: some.map(({ name, password, role, group, join }) => ({ name, password, role, group, join: !!join })) });
            some.forEach((p, i) => { if (done[i].state === 'made') made.push({ name: done[i].name, password: p.password, group: p.group }); else if (!p.join) other++; }); at += some.length; busy = 0;
          } catch (x) {
            if (gone()) return over();
            if (x.code === 'busy' && busy++ < 30) { await wait(2000); continue; }
            say(x.message, true); text.textContent = `Stopped at ${at} of ${all.length}. Nobody is added twice when you go on.`; stopped.hidden = false; stopped.replaceChildren(btn('forward', 'Go on', () => { say(''); work(); }, 'go'), ...(made.length ? [btn('print', `Show the ${count(made.length, 'password', 'passwords')} so far`, finish)] : [])); return;
          }
        }
        if (gone()) over(); else finish();
      };
      put(el('section', { className: 'card' }, el('h2', {}, 'Adding them'), bar, text, el('p', { className: 'soft' }, 'Keep this page open. The passwords come at the end.'), stopped)); await work();
    }

    /** The one time the passwords are seen: slips to cut out, and a file. */
    function slips(made, run, left, other, over) {
      const site = location.origin, save = () => { const url = URL.createObjectURL(new Blob([csvOf(made, site)], { type: 'text/csv' })), a = el('a', { href: url, download: 'passwords.csv' }); a.click(); setTimeout(() => URL.revokeObjectURL(url), 60_000); say('Saved. Delete the file when everyone has their password.'); };
      put(el('section', { className: 'card warned' }, told('warn', 'The passwords are shown only now', 'Print them or save the file before you leave this page.'), left ? told('people', `${count(left, 'person is', 'people are')} not added yet`, 'Use the same list again to go on.') : null, other ? told('people', `${count(other, 'person was', 'people were')} added by someone else meanwhile`, 'Their password is not here.') : null, onlyHere() ? told('computer', 'This address works on this computer only', 'Others cannot reach it yet. See How it works.') : null,
        el('div', { className: 'two' }, btn('print', 'Print the slips', () => print(), 'go'), btn('save', 'Save as a file', save))),
      el('section', { className: 'slips sheet', 'aria-label': 'Slips to cut out' }, made.map(p => el('div', { className: 'slip' }, p.group ? el('small', {}, p.group) : null, el('small', {}, 'Address'), el('b', {}, site), el('small', {}, 'Name'), el('b', {}, p.name), el('small', {}, 'Password'), el('b', { className: 'word' }, p.password), el('small', {}, 'Change it after you sign in: press your name.')))),
      link(['people'], 'button', ico('check'), el('span', {}, 'I have them all')));
      const watch = () => { if (!box.isConnected) { over(); removeEventListener('hashchange', late); } }, late = () => setTimeout(watch, 3000); addEventListener('hashchange', late);
      /* (from here on a second go at the same list gives nobody a new password) */
      (async () => { for (let i = 0; i < 5; i++) try { await api('POST', 'roster/shown', { run }); return; } catch { await wait(2000 * (i + 1)); } })();
    }
    first(); return box;
  }

  return {
    pages: { roster: async () => [head('Add many people', { up: ['people'], about: `Up to ${MOST} at once, from a list.` }), screen()] },
    under: { roster: 'people' },
    doors: [[['roster'], 'group', 'Add many people', 'From a list, such as a class', 'admin']],
    addCards: door, peopleCards: door,
  };
};
