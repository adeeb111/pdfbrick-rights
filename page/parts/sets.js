/* Ready-made settings, and Give to many: documents, people and one setting chosen on one screen, told in numbers before it
   happens. The days are worked out here, because a day ends when it ends for the person who chooses it. */
import { btn, el, empty, face, field, go, ico, say, sure, tag, tiles } from '/ui.js';

const two = n => String(n).padStart(2, '0'), today = () => { const d = new Date(); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`; };

export default ({ api, act, head, line, link, me, day, count, endOf, RIGHTS, NAMES, OFFLINE }) => {
  const dateOf = text => { const [y, m, d] = text.split('-').map(Number); return endOf(new Date(y, m - 1, d)); };
  /** When access given now with this setting ends. */
  const endsAt = s => { if (s.day) return dateOf(s.day); if (!s.days) return null; const x = new Date(); x.setDate(x.getDate() + s.days); return endOf(x); };
  const hours = h => OFFLINE.find(([n]) => n === h)?.[1] ?? count(h, 'hour', 'hours');
  const words = s => [['Read', ...s.rights.map(r => NAMES[r])].join(', '), s.ask ? 'you choose the last day' : s.day ? `until ${day(dateOf(s.day))}` : s.days ? `for ${count(s.days, 'day', 'days')}` : 'no end', s.offline ? `${hours(s.offline)} without internet` : null].filter(Boolean).join('. ').replace(/\. ([a-z])/g, (_, c) => `. ${c.toUpperCase()}`);
  const pic = s => (s.ask || s.day ? 'calendar' : s.rights.includes('edit') ? 'edit' : s.rights.includes('fill') ? 'fill' : s.rights.includes('print') ? 'print' : s.rights.length ? 'settings' : 'read');
  const picked = box => box.querySelector('input:checked')?.value;

  /** What people may do, until when, and without internet: for a setting (`saved`: it may ask for the day each time) and for a choice by hand. */
  function chooser(s, saved) {
    const id = saved ? 'set' : 'own', rights = tiles(`${id}-rights`, RIGHTS.map(([v, l]) => [v, v, l]), { many: true, small: true, chosen: s.rights });
    const ends = tiles(`${id}-ends`, [['', 'forever', 'No end'], ['days', 'clock', 'Some days'], ['day', 'calendar', 'A date'], ...(saved ? [['ask', 'help', 'Ask each time']] : [])], { small: true, chosen: [s.ask ? 'ask' : s.day ? 'day' : s.days ? 'days' : ''], onchange: () => fit() });
    const days = field('clock', 'How many days', { id: `${id}-days`, type: 'number', min: 1, max: 3650, value: s.days ?? 30 }), date = field('calendar', 'The last day', { id: `${id}-day`, type: 'date', value: s.day ?? '' }), offline = el('select', { id: `${id}-offline` }, OFFLINE.map(([v, l]) => el('option', { value: v }, l)));
    if (!OFFLINE.some(([n]) => n === s.offline)) offline.append(el('option', { value: s.offline }, hours(s.offline))); offline.value = String(s.offline);
    const input = f => f.querySelector('input'), fit = () => { const e = picked(ends); days.hidden = e !== 'days'; date.hidden = e !== 'day'; input(days).required = e === 'days'; input(date).required = e === 'day'; }; fit();
    return {
      parts: [el('section', { className: 'card' }, el('h2', {}, 'What they may do'), el('p', { className: 'soft' }, 'Reading is always in it. Tick what else.'), rights), el('section', { className: 'card' }, el('h2', {}, 'Until when'), ends, days, date),
        el('details', { className: 'card', open: s.offline > 0 }, el('summary', {}, 'Without internet'), el('div', { className: 'row' }, ico('offline'), el('label', { htmlFor: `${id}-offline`, className: 'grow' }, 'Can be read without internet for'), offline))],
      value() {
        const e = picked(ends), n = Number(input(days).value), d = input(date).value;
        if (e === 'days' && !(Number.isInteger(n) && n >= 1 && n <= 3650)) throw new Error('Write how many days, from 1 to 3650.');
        if (e === 'day' && !d) throw new Error('Choose the last day.');
        return { rights: [...rights.querySelectorAll('input:checked')].map(b => b.value), days: e === 'days' ? n : null, day: e === 'day' ? d : null, ask: e === 'ask', offline: Number(offline.value) };
      },
    };
  }

  /* ---- the settings themselves */
  const stays = 'Access you gave before stays as it was when a setting is changed later.';
  async function list() {
    const { sets } = await api('GET', 'sets'), text = s => el('span', { className: 'grow' }, el('b', {}, s.name), el('small', {}, words(s)));
    const mark = s => (s.ready ? tag('shield', 'Built in') : s.shared ? tag('people', 'For everyone') : null);
    return [head('Ready-made settings', { up: ['docs'], about: 'Your usual ways to share, saved under a name.', action: link(['set', 'new'], 'button go', ico('plus'), el('span', {}, 'New')) }),
      el('section', { className: 'card' }, el('div', {}, sets.map(s => (s.change ? link(['set', s.id], 'line', ico(pic(s)), text(s), mark(s), ico('forward')) : el('div', { className: 'line' }, ico(pic(s)), text(s), mark(s))))), el('p', { className: 'soft' }, stays)),
      el('section', { className: 'card' }, line('people', 'Give to many', 'Use one for many documents and people', ['many']))];
  }
  async function edit(id) {
    const fresh = id === 'new', s = fresh ? { name: '', rights: [], days: null, day: null, ask: false, offline: 0, shared: false } : (await api('GET', 'sets')).sets.find(x => x.id === id && x.change); if (!s) throw new Error('This setting is not here any more.');
    const c = chooser(s, true), shared = el('input', { type: 'checkbox', role: 'switch', checked: s.shared });
    return [head(fresh ? 'New setting' : s.name, { up: ['sets'], about: fresh ? 'Give it a name you will know again.' : stays }),
      el('form', { onsubmit: act(async f => { await api(fresh ? 'POST' : 'PATCH', fresh ? 'sets' : `sets/${id}`, { name: f.get('name').trim(), ...c.value(), shared: shared.checked }); }, 'Saved.', ['sets']) },
        el('section', { className: 'card' }, field('edit', 'Name', { name: 'name', value: s.name, required: true, maxLength: 80, autocomplete: 'off' })), ...c.parts,
        me().role === 'admin' ? el('section', { className: 'card' }, el('label', { className: 'line' }, ico('people'), el('span', { className: 'grow' }, el('b', {}, 'For everyone who shares'), el('small', {}, 'They can use it. Only admins can change it.')), shared)) : null, go('check', 'Save')),
      fresh ? null : el('section', { className: 'card' }, line('trash', 'Remove this setting', 'Access given with it stays', act(async () => { if (!await sure('trash', `Remove ${s.name}?`, 'Access that was given with it stays as it is.', 'Remove')) return false; await api('DELETE', `sets/${id}`); }, 'Removed.', ['sets'])))];
  }

  /* ---- many documents, many people */
  async function many(first) {
    const { sets, most } = await api('GET', 'sets'), { groups } = await api('GET', 'groups');
    const docs = new Map(), names = new Map(), known = new Map(groups.map(g => [`g ${g.name}`, { name: g.name, group: true, about: g.members.length }]));
    /* (someone who shares sees only names they have met already: in a group, or on a document of theirs) */
    const meet = n => { if (!known.has(`p ${n}`)) known.set(`p ${n}`, { name: n, group: false }); };
    if (me().role === 'admin') for (const u of (await api('GET', 'users')).users) { if (u.active) meet(u.name); } else for (const g of groups) g.members.forEach(meet);
    const box = el('div', { className: 'stack' }), put = (...kids) => { box.replaceChildren(...kids.filter(Boolean)); scrollTo(0, 0); };
    const trying = work => async e => { e.preventDefault(); const b = e.submitter ?? e.currentTarget; b.disabled = true; try { say(''); await work(); } catch (x) { say(x.message, true); } finally { b.disabled = false; } };

    /* 1. the documents: found by their title, ticked one by one or all at once */
    let found = [], after = false, asked = 0, title = '';
    const page = async (find, last) => { const r = await api('GET', `docs?${new URLSearchParams({ ...(find && { find }), ...(last && { after: last }) })}`); if (me().role !== 'admin') for (const d of r.docs) for (const p of d.people) if (!p.group && p.active) meet(p.name); return r; };
    const list = el('div', { className: 'tiles small' }), docCount = el('p', { className: 'soft', role: 'status' }), none = btn('close', 'Untick all', () => { docs.clear(); drawDocs(); }), older = btn('clock', 'Older documents', trying(() => load(true)));
    const tick = (d, on) => { if (on && docs.size >= most.docs) { say(`At most ${most.docs} documents at once.`, true); return false; } if (on) docs.set(d.id, d.title); else docs.delete(d.id); return true; };
    const said = () => { docCount.textContent = docs.size ? `${docs.size} chosen` : 'None chosen yet'; none.hidden = !docs.size; };
    const drawDocs = () => { list.replaceChildren(...found.map(d => el('label', { className: 'tile' }, el('input', { type: 'checkbox', checked: docs.has(d.id), onchange: e => { if (!tick(d, e.target.checked)) e.target.checked = false; said(); } }), ico(d.revoked ? 'lock' : 'doc'), el('span', {}, el('b', {}, d.title), el('small', {}, me().role === 'admin' ? `${d.owner}, ${day(d.created)}` : day(d.created)))))); if (!found.length) list.replaceChildren(el('p', { className: 'soft' }, 'No document has this in its title.')); older.hidden = !after; said(); };
    const load = async (on = false) => { const mine = ++asked, r = await page(title, on ? found.at(-1)?.id : null); if (mine !== asked) return; found = on ? [...found, ...r.docs] : r.docs; after = r.more; drawDocs(); drawNames(); };
    const allFound = btn('check', 'Tick all found', trying(async () => {
      while (after && found.length < most.docs + docs.size) await load(true);
      let left = 0; for (const d of found) if (!docs.has(d.id)) { if (docs.size < most.docs) docs.set(d.id, d.title); else left++; }
      drawDocs(); if (left || after) say(`${most.docs} are ticked, the most at once. Do the others after these.`, true);
    }));
    let later = 0; const search = el('span', { className: 'in' }, ico('search'), el('input', { type: 'search', placeholder: 'Find a title', 'aria-label': 'Find a title', maxLength: 200, oninput: e => { title = e.target.value.trim(); clearTimeout(later); later = setTimeout(() => load().catch(x => say(x.message, true)), 300); }, onkeydown: e => { if (e.key === 'Enter') e.preventDefault(); } }));

    /* 2. the people and groups */
    let who = ''; const picks = el('div', { className: 'picks' }), nameCount = el('p', { className: 'soft', role: 'status' }), nobody = btn('close', 'Untick all', () => { names.clear(); drawNames(); });
    const matching = () => [...known].filter(([, p]) => p.name.toLowerCase().includes(who.toLowerCase()));
    const choose = (k, p) => { if (names.has(k)) names.delete(k); else if (names.size >= most.names) return say(`At most ${most.names} people or groups at once.`, true); else names.set(k, p); drawNames(); };
    const drawNames = () => {
      const l = matching(), on = l.filter(([k]) => names.has(k)), off = l.filter(([k]) => !names.has(k)), pick = ([k, p]) => el('button', { type: 'button', className: 'pick', 'aria-pressed': String(names.has(k)), onclick: () => choose(k, p) }, face(p.name, p.group), p.group ? `${p.name} (${p.about})` : p.name);
      /* (a name that is not in the list can be typed: the server says whether it is there) */
      const typed = who && !l.some(([, p]) => p.name.toLowerCase() === who.toLowerCase()) && me().role !== 'admin' ? el('button', { type: 'button', className: 'pick', onclick: () => { const p = { name: who, group: false }; known.set(`p ${who}`, p); choose(`p ${who}`, p); } }, face(who), who, ico('plus')) : null;
      const kids = [...on.slice(0, 24).map(pick), ...off.slice(0, 24).map(pick), typed].filter(Boolean), more = Math.max(0, on.length - 24) + Math.max(0, off.length - 24);
      picks.replaceChildren(...(kids.length ? kids : [el('p', { className: 'soft' }, 'No such name here.')]), ...(more ? [el('p', { className: 'soft' }, `And ${more} more. Type a name to find it.`)] : []));
      nameCount.textContent = names.size ? `${names.size} chosen` : 'None chosen yet'; nobody.hidden = !names.size;
    };
    const find = el('span', { className: 'in' }, ico('search'), el('input', { type: 'search', placeholder: 'Find a name or group', 'aria-label': 'Find a name or group', maxLength: 80, autocomplete: 'off', oninput: e => { who = e.target.value.trim(); drawNames(); }, onkeydown: e => { if (e.key === 'Enter') e.preventDefault(); } }));
    const allNames = btn('check', 'Tick all found', () => { for (const [k, p] of matching()) if (names.size < most.names) names.set(k, p); else if (!names.has(k)) { say(`${most.names} are ticked, the most at once. A group is easier for so many.`, true); break; } drawNames(); });

    /* 3. what they may do */
    const OWN = 'own', what = tiles('what', [['give', 'plus', 'Give access', 'Or change what they have'], ['take', 'close', 'Take access away', 'You can give it back later']], { chosen: ['give'], onchange: () => fit() });
    const settings = tiles('setting', [...sets.map(s => [s.id, pic(s), s.name, words(s)]), [OWN, 'settings', 'I choose', 'One by one']], { chosen: [sets[0].id], onchange: () => fit() }), own = chooser({ rights: [], days: null, day: null, offline: 0 }, false), hand = el('div', { className: 'stack' }, own.parts), ask = field('calendar', 'The last day', { id: 'ask-day', type: 'date' }), how = el('section', { className: 'card' }, el('h2', {}, 'Choose a setting'), settings, ask);
    const fit = () => { const give = picked(what) === 'give', s = picked(settings); how.hidden = !give; hand.hidden = !give || s !== OWN; ask.hidden = !sets.find(x => x.id === s)?.ask; ask.querySelector('input').min = today(); };
    const setting = () => { const id = picked(settings), s = id === OWN ? own.value() : sets.find(x => x.id === id), last = ask.querySelector('input').value; if (s.ask && !last) throw new Error('Choose the last day.'); const v = s.ask ? { ...s, ask: false, day: last } : s, until = endsAt(v); if (until !== null && until <= Date.now()) throw new Error('The last day is over already. Choose a later one.'); return { ...v, until }; };

    const form = el('div', { className: 'stack' }, el('section', { className: 'card' }, what),
      el('section', { className: 'card' }, el('div', { className: 'row' }, ico('doc'), el('h2', { className: 'grow' }, 'Which documents'), docCount), search, list, el('div', { className: 'row' }, older, allFound, none)),
      el('section', { className: 'card' }, el('div', { className: 'row' }, ico('people'), el('h2', { className: 'grow' }, 'Which people and groups'), nameCount), find, picks, el('div', { className: 'row' }, allNames, nobody)),
      how, hand, btn('forward', 'See what will happen', trying(() => plan()), 'go'), el('p', { className: 'soft' }, `Nothing changes yet. At most ${most.docs} documents and ${most.names} people or groups at once.`));

    /* 4. in numbers, before it happens */
    async function plan() {
      if (!docs.size) throw new Error('Choose at least one document.'); if (!names.size) throw new Error('Choose at least one person or group.');
      const take = picked(what) === 'take', s = take ? null : setting(), about = { docs: [...docs.keys()], people: [...names.values()].map(p => (p.group ? { group: p.name } : { name: p.name })) };
      const n = await api('POST', 'sets/plan', { ...about, take, ...(s && { until: s.until }) }), whom = [n.groups && count(n.groups, 'group', 'groups'), n.people && count(n.people, 'person', 'people')].filter(Boolean).join(', '), all = `${count(n.docs, 'document', 'documents')}, ${whom}`;
      const row = (icon, title, text) => el('div', { className: 'line' }, ico(icon), el('span', { className: 'grow' }, el('b', {}, title), text ? el('small', {}, text) : null)), short = l => (l.length > 4 ? `${l.slice(0, 3).join(', ')} and ${l.length - 3} more` : l.join(', '));
      const kept = n.kept ? row('person', `${count(n.kept, 'document belongs', 'documents belong')} to someone you chose`, 'They keep what they have on their own documents.') : null;
      const lines = take ? [
        n.has ? row('close', `${n.has} of them can open these now`, 'After this they cannot. You can give it back later.') : row('check', 'None of them has access to these', 'There is nothing to take away.'),
        n.named || n.other ? row('warn', 'Some in these groups can still open them', [n.named && `${n.named} by name`, n.other && `${n.other} through another group`].filter(Boolean).join(', ')) : null, kept,
      ] : [row(pic(s), words({ ...s, days: null, day: null, ask: false }).replace(/\. No end/, ''), s.until ? `Until ${day(s.until)}` : 'No end'),
        n.has ? row('edit', `${n.has} of them have access already`, 'It will be changed to this.') : null, n.back ? row('back', `${n.back} had access taken away`, 'They get it back.') : null,
        n.out ? row('lock', `${count(n.out, 'person', 'people')} in these groups stay shut out`, 'Access was taken from them by name.') : null, n.named ? row('person', `${count(n.named, 'person', 'people')} in these groups keep their own access`, 'It was given to them by name.') : null,
        kept, n.closed ? row('lock', `${count(n.closed, 'document is', 'documents are')} closed to everyone`, 'They stay closed until you open them again.') : null];
      const doIt = act(async () => { if (take && !await sure('lock', 'Take access away?', `${all}. They can no longer open them.`, 'Take away')) return false; await api('POST', take ? 'sets/take' : 'sets/give', take ? about : { ...about, rights: s.rights, until: s.until, offline: s.offline }); }, take ? `Taken away: ${all}.` : `Done: ${all}.`, ['docs']);
      put(el('section', { className: 'card' }, el('h2', {}, take ? 'This will be taken away' : 'This will be given'), el('div', {}, row('doc', count(n.docs, 'document', 'documents'), short([...docs.values()])), row('people', whom, `${short([...names.values()].map(p => p.name))}${n.groups ? `. ${count(n.reach, 'person', 'people')} in all` : ''}`), ...lines)),
        el('div', { className: 'two' }, btn('back', 'Change it', () => put(form)), take && !n.has ? null : btn(take ? 'close' : 'check', take ? 'Take away' : 'Do it', doIt, 'go')));
    }

    if (first) { const d = (await api('GET', `docs?${new URLSearchParams({ id: first })}`)).docs[0]; if (d) docs.set(d.id, d.title); }
    fit(); await load();
    if (!found.length) return [head('Give to many', { up: ['docs'] }), empty('doc', 'No documents yet', 'Protect a first PDF, then come back.', link(['share'], 'button go', ico('send'), el('span', {}, 'Share a PDF')))];
    put(form); return [head('Give to many', { up: first ? ['doc', first] : ['docs'], about: 'Many documents, many people, one go.' }), box];
  }

  const ways = () => el('section', { className: 'card' }, line('people', 'Give to many', 'Many documents and people in one go', ['many']), line('settings', 'Ready-made settings', 'Your usual ways to share', ['sets']));
  return {
    pages: { sets: list, set: edit, many }, under: { sets: 'docs', set: 'docs', many: 'docs' },
    doors: [[['many'], 'people', 'Give to many', 'Many PDFs, many people', 'author']],
    docsCards: ways, shareCards: ways, docCards: d => el('section', { className: 'card' }, line('people', 'Give to many', 'This one, and others with it', ['many', d.id])),
    did: { 'setting saved': ['settings', 'saved a ready-made setting'], 'setting removed': ['trash', 'removed a ready-made setting'] },
  };
};
