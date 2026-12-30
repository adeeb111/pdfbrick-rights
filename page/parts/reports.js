/* "Answers": questions about who can open what, as tiles or in one's own words, and a search on the History screen. */
import { btn, el, empty, face, go, ico, say, tag, tiles } from '/ui.js';

/** A table as a file for a spreadsheet. A cell that would be read as a formula is made plain text first. */
export function csv(rows) {
  const cell = v => { const s = String(v ?? ''); return `"${(/^\s*[=+\-@\t\r＝＋－＠]/.test(s) ? `'${s}` : s).replaceAll('"', '""')}"`; };
  return `\uFEFF${rows.map(r => r.map(cell).join(',')).join('\r\n')}\r\n`;
}
const MOST = 5000;

export default ({ api, head, link, move, me, day, clock, count, entries, endOf, NAMES }) => {
  const DAYS = { 1: '1 day', 7: '7 days', 30: '1 month', 90: '3 months', 180: '6 months', 365: '1 year' }, long = n => DAYS[n] ?? count(n, 'day', 'days'), low = s => s[0].toLowerCase() + s.slice(1);
  const may = r => { const n = NAMES[r] ?? r; return r === 'ai' ? 'use AI on it' : low(n); };
  /* each question: picture, tile, a word more, what it can be asked about */
  const ASK = {
    who: ['read', 'Who can open a document?', 'Everyone who still may', ['doc', 'person', 'group']], what: ['person', 'What can someone open?', 'A person or a group', ['person', 'group']], unopened: ['hide', 'What does nobody open?', 'Not opened for 6 months', ['days']],
    ending: ['calendar', 'Which access ends soon?', 'In the next 7 days', ['days', 'person', 'group', 'doc']], print: ['print', 'Who may print?', 'Or copy, edit and more', ['right', 'doc', 'person', 'group']], changes: ['clock', 'What changed?', 'Since yesterday', ['days', 'person', 'doc']],
    stale: ['power', 'Who no longer needs access?', 'Off, or not seen for 3 months', ['days', 'group']], copies: ['offline', 'Where may copies remain?', 'Without internet, after access ended', ['person', 'doc']],
  };
  const about = a => [a.person ? `for ${a.person}` : a.group ? `in ${a.group}` : '', a.doc ? `on ${a.doc.title}` : ''].filter(Boolean).join(', ');
  const title = a => ({ who: () => (a.person ? `Can ${a.person} open ${a.doc?.title}?` : `Who can open ${a.doc?.title}?`), what: () => `What can ${a.person ?? a.group} open?`, unopened: () => `Not opened for ${long(a.days)}`, ending: () => `Access that ends within ${long(a.days)}`, print: () => `Who may ${may(a.right)}?`,
    changes: () => (a.days === 1 ? 'What changed since yesterday' : `What changed in ${long(a.days)}`), stale: () => `Off, or not seen for ${long(a.days)}`, copies: () => 'Copies that may remain' })[a.id]();
  const NOTHING = { who: ['Nobody can open it', ''], what: ['Nothing', 'There is no document they can open now.'], unopened: ['Nothing', 'Every document was opened in this time, or is new.'], ending: ['Nothing ends', 'No access ends in this time.'], print: ['Nobody', 'Nobody has this permission.'], changes: ['Nothing changed', ''], stale: ['Nobody', 'Everyone with access is on and was seen.'], copies: ['No copies', 'None that this server knows of.'] };
  /* the first day counts from midnight, in the time of this computer */
  const midnight = n => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), d.getDate() - n).getTime(); };
  const send = a => ({ id: a.id, ...(a.person && { person: a.person }), ...(a.group && { group: a.group }), ...(a.doc && { doc: a.doc.id ?? a.doc }), ...(a.days && { days: a.days }), ...(a.right && { right: a.right }), ...(a.id === 'changes' && { from: midnight(a.days ?? 1) }) });
  const route = a => ['answer', a.id, ...['person', 'group', 'doc', 'days', 'right'].flatMap(k => (a[k] ? [`${k}=${a[k].id ?? a[k]}`] : []))];
  const read = (id, rest) => { const a = { id }; for (const r of rest) { const i = r.indexOf('='), k = r.slice(0, i), v = r.slice(i + 1); if (['person', 'group', 'doc', 'right'].includes(k)) a[k] = v; else if (k === 'days') a.days = Number(v); } return a; };
  /** One answer after another, until there is something to show or it is at its end. */
  const fetchMore = async (a, after, least = 1, most = 40) => { const rows = []; let r; for (let i = 0; i < most; i++) { r = await api('POST', 'reports/answer', { ...send(a), ...(after && { after }) }); rows.push(...r.rows); after = r.after; if (!after || rows.length >= least) break; } return { ...r, rows, after }; };

  /* ---- what one answer looks like, and what of it goes into a file */
  const until = u => (u ? tag('calendar', `Until ${day(u)}`) : null), all = r => r.rights.map(x => tag(x, NAMES[x])), text = (b, ...s) => el('span', { className: 'grow' }, el('b', {}, b), ...s);
  const toDoc = (r, ...kids) => link(['doc', r.doc], 'line', ...kids, ico('forward'));
  const LINES = {
    who: r => toDoc(r, face(r.person), text(r.person, el('span', { className: 'tags' }, tag('read', 'Read'), all(r), until(r.until)))),
    what: r => toDoc(r, ico('doc'), text(r.title, el('span', { className: 'tags' }, tag('read', 'Read'), all(r), until(r.until)))),
    print: r => toDoc(r, face(r.person), text(r.person, el('small', {}, r.title), r.until ? el('span', { className: 'tags' }, until(r.until)) : null)),
    ending: r => toDoc(r, face(r.person), text(r.person, el('small', {}, r.title), el('span', { className: 'tags' }, tag('clock', `${day(r.until)}, ${clock(r.until)}`)))),
    unopened: r => toDoc(r, ico('doc'), text(r.title, el('small', {}, `${r.owner}, ${r.opened ? `last opened ${day(r.opened)}` : `never opened, here since ${day(r.created)}`}`))),
    stale: r => { const kids = [face(r.person), text(r.person, el('small', {}, `${r.more ? `More than ${r.documents}` : r.documents} ${r.documents === 1 && !r.more ? 'document' : 'documents'}${r.off || !r.seen ? '' : `, last seen ${day(r.seen)}`}`)), tag(r.off ? 'power' : 'clock', r.off ? 'Account is off' : 'Not seen', 'off')]; return r.user ? link(['person', r.user], 'line', ...kids, ico('forward')) : el('div', { className: 'line' }, kids); },
    copies: r => toDoc(r, ico('offline'), text(`${r.person}, ${r.label}`, el('small', {}, r.title), el('small', {}, `Until ${day(r.until)} at the latest${r.guess ? ', perhaps sooner' : ''}`))),
  };
  const when = t => (t ? new Date(t - new Date(t).getTimezoneOffset() * 60_000).toISOString().slice(0, 16).replace('T', ' ') : ''), rights = r => ['Read', ...r.rights.map(x => NAMES[x])].join('; ');
  const TABLE = {
    who: [['Person', 'Document', 'May', 'Until'], r => [r.person, r.title, rights(r), when(r.until)]], what: [['Document', 'May', 'Until'], r => [r.title, rights(r), when(r.until)]], unopened: [['Document', 'Shared by', 'Here since', 'Last opened'], r => [r.title, r.owner, when(r.created), when(r.opened)]],
    stale: [['Person', 'Account', 'Documents', 'Last seen'], r => [r.person, r.off ? 'off' : 'on', `${r.documents}${r.more ? ' or more' : ''}`, when(r.seen)]], copies: [['Person', 'Device', 'Document', 'At the latest until'], r => [r.person, r.label, r.title, when(r.until)]], changes: [['When', 'Who', 'What', 'Document', 'More'], r => [when(r.at), r.who, r.what, r.title, r.about]],
  }; TABLE.print = TABLE.ending = TABLE.who;
  const save = (name, body) => { const url = URL.createObjectURL(new Blob([body], { type: 'text/csv;charset=utf-8' })), a = el('a', { href: url, download: name }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 10_000); };

  /* ---- asking */
  /** A field that offers names as they are typed. */
  const chooser = (kind, value, done) => {
    const label = { person: 'Person', group: 'Group', doc: 'Document' }[kind], picks = el('div', { className: 'picks' }), input = el('input', { id: `pick-${kind}`, type: 'search', value, maxLength: 200, autocomplete: 'off', placeholder: kind === 'doc' ? 'Type a title' : 'Type a name' }); let turn = 0, wait = 0;
    const offer = async () => { const mine = ++turn; try { const { names } = await api('POST', 'reports/names', { kind, text: input.value }); if (mine !== turn) return; picks.replaceChildren(...names.map(n => el('button', { type: 'button', className: 'pick', onclick: () => done(kind === 'doc' ? { id: n.id, title: n.name } : n.name) }, kind === 'doc' ? ico('doc') : face(n.name, kind === 'group'), n.name))); if (!names.length) picks.replaceChildren(el('span', { className: 'soft' }, 'Nothing with this name.')); } catch (x) { say(x.message, true); } };
    input.addEventListener('input', () => { clearTimeout(wait); wait = setTimeout(offer, 250); }); input.addEventListener('focus', () => { if (!picks.childElementCount) offer(); }); input.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); clearTimeout(wait); offer(); } });
    return el('div', { className: 'field' }, el('label', { htmlFor: input.id }, label), el('span', { className: 'in' }, ico(kind === 'doc' ? 'doc' : kind), input), picks);
  };
  /** Everything a question was understood to be about, each to be put right. */
  const change = a => {
    const next = more => { const b = { ...a, ...more }; if (more.person) b.group = null; if (more.group) b.person = null; move(...route(b)); }, uses = ASK[a.id][3];
    const without = k => (a[k] && !((a.id === 'who' && k === 'doc') || (a.id === 'what' && !(a.person && a.group))) ? btn('close', `Not only ${a[k].title ?? a[k]}`, () => next({ [k]: null })) : null);
    return uses.flatMap(k => (k === 'days' ? [tiles('days', Object.entries(DAYS).map(([v, l]) => [v, 'clock', l]), { small: true, chosen: [String(a.days)], onchange: e => next({ days: Number(e.target.value) }) })]
      : k === 'right' ? [tiles('right', Object.entries(NAMES).map(([v, l]) => [v, v, l]), { small: true, chosen: [a.right], onchange: e => next({ right: e.target.value }) })] : [chooser(k, a[k]?.title ?? a[k] ?? '', v => next({ [k]: v })), without(k)]));
  };
  let typed = '', unsure = null;
  /* (what the ready questions do not cover: loaded only now, and without it everything else works) */
  const found = el('div', { role: 'status' });
  const further = async (text, half = false) => { found.replaceChildren(el('p', { className: 'soft' }, 'Looking...')); let kids = null; try { const { further: ask } = await import('/asking.js'); kids = await ask(text, { api, link, move, role: me().role, half }); } catch {} found.replaceChildren(...kids ?? []); if (!kids && !half) say('Not understood. Try other words, or press a question below.', true); return !!kids; };
  const box = () => { const input = el('input', { name: 'text', type: 'search', value: typed, maxLength: 300, required: true, autocomplete: 'off', placeholder: 'Who can open the summer plan?', 'aria-label': 'Your question' });
    return el('form', { className: 'card row', role: 'search', onsubmit: async e => {
      e.preventDefault(); const b = e.submitter; if (b) b.disabled = true; typed = input.value.trim();
      try { const r = await api('POST', 'reports/ask', { text: typed }); if (!r.understood) { await further(typed); return; }
        /* (words left over: it may be a wish or a "how do I", which only looks like one of the ready questions) */
        if (r.odd && await further(typed, true)) return; unsure = r.choices || r.missing || r.odd ? r : null; await move(...route(r)); if (r.odd) say(`Not understood: ${r.odd.join(', ')}. Look whether the rest is right.`, true); }
      catch (x) { say(x.message, true); } finally { if (b) b.disabled = false; }
    } }, el('span', { className: 'in grow' }, ico('search'), input), go('forward', 'Ask')); };
  const pages = {
    async answers() { unsure = null; found.replaceChildren(); return [head('Answers', { about: me().role === 'admin' ? 'Ask in your own words, or press a question.' : 'About your own documents.' }), box(), found, el('div', { className: 'doors' }, Object.entries(ASK).map(([id, [icon, name, more]]) => link(['answer', id], 'door', el('span', { className: 'big' }, ico(icon)), el('b', {}, name), el('small', {}, more))))]; },
    async answer(id, ...rest) {
      if (!Object.hasOwn(ASK, id)) return pages.answers();
      const a = read(id, rest), mine = unsure?.id === id ? unsure : null, up = ['answers'];
      if ((id === 'who' && !a.doc) || (id === 'what' && !a.person && !a.group)) return [head(ASK[id][1], { up, about: id === 'who' ? 'Which document?' : 'Which person or group?' }), el('section', { className: 'card' }, id === 'who' ? chooser('doc', '', v => move(...route({ ...a, doc: v }))) : [chooser('person', '', v => move(...route({ id, person: v }))), chooser('group', '', v => move(...route({ id, group: v })))])];
      let r = await fetchMore(a, null); const q = r.about, rows = [...r.rows], list = el('div'), note = el('p', { className: 'soft' }); unsure = null;
      const by = (x, y) => (x.person ?? '').localeCompare(y.person ?? '') || (x.title ?? '').localeCompare(y.title ?? ''), sorted = () => (id === 'changes' ? rows : [...rows].sort(id === 'ending' || id === 'copies' ? (x, y) => x.until - y.until || by(x, y) : by));
      const more = btn('plus', 'Look further', async () => { more.disabled = true; try { r = await fetchMore(a, r.after); rows.push(...r.rows); draw(); } catch (x) { say(x.message, true); } finally { more.disabled = false; } });
      const draw = () => { const [t, s] = q.person && id === 'who' ? [`No, ${q.person} cannot open it`, ''] : NOTHING[id]; list.replaceChildren(...(rows.length ? (id === 'changes' ? entries(rows) : sorted().map(LINES[id])) : [r.after ? empty('search', 'Nothing found so far', 'There is more to look through.') : empty('check', t, s)])); more.hidden = !r.after; note.textContent = r.after ? `${rows.length} so far. There may be more.` : `${rows.length} in all.`; note.hidden = !rows.length && !r.after; }; draw();
      const file = btn('save', 'Save as a table', async () => { file.disabled = true; try { while (r.after && rows.length < MOST) { r = await fetchMore(a, r.after); rows.push(...r.rows); } draw(); const [top, cells] = TABLE[id]; save(`${id}-${when(Date.now()).slice(0, 10)}.csv`, csv([top, ...sorted().map(cells)])); say(r.after ? `Saved the first ${rows.length}. There are more.` : 'Saved.', !!r.after); } catch (x) { say(x.message, true); } finally { file.disabled = false; } });
      const others = (mine?.choices ?? []).filter(c => (c.kind === 'doc' ? c.id !== q.doc?.id : c.name !== q[c.kind]));
      return [head(title(q), { up, about: [id === 'what' || id === 'who' ? '' : about(q), id === 'who' && q.group ? `In ${q.group}` : ''].filter(Boolean).join('') || undefined }),
        others.length ? el('section', { className: 'card' }, el('h2', {}, 'Or did you mean'), el('div', { className: 'picks' }, others.map(c => el('button', { type: 'button', className: 'pick', onclick: () => move(...route({ ...q, [c.kind]: c.kind === 'doc' ? { id: c.id, title: c.title } : c.name })) }, c.kind === 'doc' ? ico('doc') : face(c.name, c.kind === 'group'), c.title ?? c.name)))) : null,
        el('details', { className: 'card' }, el('summary', {}, 'Change the question'), ...change(q).filter(Boolean)),
        id === 'copies' ? el('p', { className: 'soft' }, 'A copy also closes as soon as its device goes online.') : id === 'unopened' ? el('p', { className: 'soft' }, 'Reading again without internet is not seen here.') : null, r.cut ? el('p', { className: 'soft' }, 'There are more older copies than are shown.') : null,
        el('section', { className: 'card' }, list, note, more), rows.length ? file : null];
    },
    /* (the History screen of the core, with a search above it) */
    async history() {
      const f = { person: '', title: '', kind: '', from: '', to: '' }, box = el('section', { className: 'card' }), list = el('div'); let before = null, last = '';
      const midday = v => { const [y, m, d] = v.split('-').map(Number); return new Date(y, m - 1, d); };
      const get = async fresh => {
        if (fresh) { before = null; last = ''; } const log = [];
        /* (a rare thing may be far back: on through the next lines by itself, for a while) */
        for (let i = 0; i < 20; i++) { const r = await api('POST', 'reports/history', { person: f.person, title: f.title, ...(f.kind && { kind: f.kind }), ...(f.from && { from: midday(f.from).getTime() }), ...(f.to && { to: endOf(midday(f.to)) + 1 }), ...(before && { before }) }); log.push(...r.log); before = r.before; if (!before || log.length) break; }
        const kids = entries(log, last); if (log.length) last = day(log.at(-1).at); if (fresh) list.replaceChildren(...(kids.length ? kids : [empty('search', before ? 'Nothing found so far' : 'Nothing found', before ? 'Press Older to look further back.' : 'Try fewer words or more days.')])); else if (kids.length) { list.querySelector('.empty')?.remove(); list.append(...kids); } more.hidden = !before;
      };
      const more = btn('clock', 'Older', async () => { more.disabled = true; try { await get(false); } catch (x) { say(x.message, true); } finally { more.disabled = false; } });
      const input = (icon, name, label, props = {}) => el('div', { className: 'field' }, el('label', { htmlFor: `h-${name}` }, label), el('span', { className: 'in' }, ico(icon), el('input', { id: `h-${name}`, name, autocomplete: 'off', ...props })));
      const form = el('form', { onsubmit: async e => { e.preventDefault(); const b = e.submitter; Object.assign(f, Object.fromEntries(new FormData(form))); if (b) b.disabled = true; try { await get(true); } catch (x) { say(x.message, true); } finally { if (b) b.disabled = false; } } },
        input('person', 'person', 'Person', { type: 'search', maxLength: 80 }), input('doc', 'title', 'Document', { type: 'search', maxLength: 200 }), tiles('kind', [['', 'clock', 'Everything'], ['changes', 'edit', 'Only changes'], ['opened', 'read', 'Opened'], ['access', 'lock', 'Access'], ['people', 'people', 'People'], ['signin', 'person', 'Signed in'], ['refused', 'close', 'Refused'], ['other', 'settings', 'Other']], { small: true, chosen: [''] }),
        input('calendar', 'from', 'From', { type: 'date' }), input('calendar', 'to', 'To', { type: 'date' }), go('search', 'Search'));
      await get(true); box.append(list, more); return [head('History'), el('details', { className: 'card' }, el('summary', {}, 'Search the history'), form), box];
    },
  };
  return { pages, under: { answer: 'answers' }, nav: [['answers', 'search', 'Answers', 'author']] };
};
