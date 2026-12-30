/* Collections, and newer versions of a document (src/parts/collections.mjs). */
import { btn, el, empty, face, go, ico, say, sure, tag, tiles } from '/ui.js';

/** Documents to tick, some at a time, found by title. `get({ find, after })` gives `{ docs, more }`; `chosen(d)` and `pick(id, on)` keep what is ticked. */
export async function tickList(get, chosen, pick) {
  let find = '', docs = [], more = false;
  const box = el('div'), older = btn('clock', 'Older documents', () => load(true).catch(x => say(x.message, true)));
  const draw = () => { box.replaceChildren(docs.length ? tiles('doc', docs.map(d => [d.id, 'doc', d.title, d.owner]), { many: true, small: true, chosen: docs.filter(chosen).map(d => d.id), onchange: e => pick(e.target.value, e.target.checked) }) : empty('search', find ? 'Nothing found' : 'No documents yet')); older.hidden = !more; };
  const load = async on => { older.disabled = true; try { const r = await get({ ...(find && { find }), ...(on && docs.length && { after: docs.at(-1).id }) }); docs = on ? [...docs, ...r.docs] : r.docs; more = r.more; draw(); } finally { older.disabled = false; } };
  const input = el('input', { type: 'search', placeholder: 'Find a title', 'aria-label': 'Find a title', onkeydown: e => { if (e.key === 'Enter') { e.preventDefault(); search(); } } });
  const search = () => { find = input.value.trim(); load().catch(x => say(x.message, true)); };
  await load();
  return el('section', { className: 'card' }, more ? el('div', { className: 'row' }, el('span', { className: 'in grow' }, ico('search'), input), btn('search', 'Find', search)) : null, box, older);
}

export default ({ api, act, head, line, link, me, day, count, endOf, oneDoc, past, RIGHTS, NAMES, OFFLINE }) => {
  const WAYS = [['read', 'read', 'Only read', 'Nothing else'], ['print', 'print', 'Read and print', 'On paper too'], ['all', 'edit', 'Everything', 'As if it were theirs'], ['own', 'settings', 'I choose', 'One by one']], GIVES = { read: [], print: ['print'], all: RIGHTS.map(r => r[0]) };
  const ask = (path, v = {}) => api('GET', `${path}?${new URLSearchParams(Object.entries(v).filter(x => x[1]))}`), one = id => api('GET', `collections/${id}`), whom = p => p.group ? { group: p.name } : { name: p.name };
  /** A list that comes in parts: its lines, and a button for the next ones. */
  const lines = (first, name, get, row, words) => {
    const box = el('div', {}, first[name].map(row)); let last = first;
    const more = btn('clock', words, async () => { more.disabled = true; try { last = await get(last[name].at(-1).id); box.append(...last[name].map(row)); more.hidden = !last.more; } catch (x) { say(x.message, true); } finally { more.disabled = false; } }); more.hidden = !first.more; return [box, more];
  };
  const setLine = c => link(['collection', c.id], 'line', ico('copy'), el('span', { className: 'grow' }, el('b', {}, c.name), el('small', {}, `${count(c.documents, 'document', 'documents')}, shared with ${c.people}${c.owner === me().name ? '' : `. By ${c.owner}`}`)), ico('forward'));

  return {
    under: { collection: 'collections', 'collection-give': 'collections', 'collection-docs': 'collections', 'collection-owner': 'collections', 'collection-past': 'collections', replaces: 'docs' },
    did: { 'collection made': ['copy', 'made a collection'], 'collection renamed': ['edit', 'gave a collection a new name'], 'collection removed': ['trash', 'removed a collection'], 'collection handed over': ['send', 'handed a collection over'], 'collection shared': ['plus', 'shared a collection'], 'collection taken away': ['close', 'took a collection away'],
      'put in a collection': ['copy', 'put it in a collection'], 'taken out of a collection': ['copy', 'took it out of a collection'], 'newer version made': ['forward', 'made a newer version'], 'replaces an older version': ['forward', 'put this in place of an older one'], 'old version opened again': ['unlock', 'opened the old version again'] },
    pages: {
      async collections() {
        const first = await ask('collections');
        return [head('Collections', { about: 'Documents that belong together, shared in one go.' }), el('form', { className: 'card row', onsubmit: act(async (f, form) => { await api('POST', 'collections', { name: f.get('name') }); form.reset(); }, 'Added. Press it to put documents in.') }, el('span', { className: 'in grow' }, ico('copy'), el('input', { name: 'name', required: true, maxLength: 80, placeholder: 'Name of a new collection', 'aria-label': 'Name of a new collection', autocomplete: 'off' })), go('plus', 'Add')),
          ...first.collections.length ? [el('section', { className: 'card' }, lines(first, 'collections', after => ask('collections', { after }), setLine, 'More'))] : [empty('copy', 'No collections yet', 'For example a course, a project or the papers of your club.')]];
      },
      async collection(id) {
        const [c, docs, people] = await Promise.all([one(id), ask(`collections/${id}/docs`), ask(`collections/${id}/people`)]);
        const state = p => p.revoked ? ['close', 'Taken away', 'off'] : !p.active ? ['power', 'Account is off', 'off'] : p.until && p.until <= Date.now() ? ['clock', `Ended ${day(p.until)}`, 'off'] : p.until ? ['calendar', `Until ${day(p.until)}`] : null;
        const person = p => el('div', { className: 'line who' }, face(p.name, p.group), el('span', { className: 'grow' }, el('b', {}, p.name), p.group ? el('small', {}, count(p.members, 'person', 'people')) : null,
          el('span', { className: 'tags' }, p.revoked ? null : tag('read', 'Read'), p.revoked ? null : p.rights.map(r => tag(r, NAMES[r])), state(p) ? tag(...state(p)) : null, !p.revoked && p.offline ? tag('offline', OFFLINE.find(([h]) => h === p.offline)?.[1] ?? count(p.offline, 'hour', 'hours')) : null)),
          link(['collection-give', id, p.group ? 'group' : 'person', p.name], 'button', ico(p.revoked ? 'back' : 'edit'), el('span', {}, p.revoked ? 'Give back' : 'Change')),
          p.revoked ? null : btn('close', 'Take away', act(async () => { if (!await sure('lock', `Take it away from ${p.name}?`, 'They lose every document they have only through this collection.', 'Take away')) return false; await api('POST', `collections/${id}/revoke`, whom(p)); }, `Taken away from ${p.name}.`)));
        const doc = d => el('div', { className: 'line who' }, ico(d.revoked ? 'lock' : 'doc'), link(['doc', d.id], 'grow', el('b', {}, d.title), el('small', {}, d.revoked ? 'Closed to everyone' : `${d.owner}, ${day(d.created)}`)), btn('close', 'Take out', act(async () => { if (!await sure('copy', `Take ${d.title} out?`, 'Who could open it only through this collection no longer can.', 'Take out')) return false; await api('POST', `collections/${id}/docs`, { remove: [d.id] }); }, 'Taken out.')));
        return [head(c.name, { up: ['collections'], about: `By ${c.owner}` }),
          el('section', { className: 'card' }, el('div', { className: 'row' }, el('h2', { className: 'grow' }, 'Documents'), link(['collection-docs', id], 'button go', ico('plus'), el('span', {}, 'Choose'))), docs.docs.length ? lines(docs, 'docs', after => ask(`collections/${id}/docs`, { after }), doc, 'Older documents') : el('p', { className: 'soft' }, 'Nothing in it yet.'),
            c.asleep ? el('p', { className: 'soft' }, `${count(c.asleep, 'document', 'documents')} not counted: ${c.owner} is no longer in charge of ${c.asleep === 1 ? 'it' : 'them'}.`) : null),
          el('section', { className: 'card' }, el('div', { className: 'row' }, el('h2', { className: 'grow' }, 'Who may open them'), link(['collection-give', id], 'button go', ico('plus'), el('span', {}, 'Add'))), people.people.length ? lines(people, 'people', after => ask(`collections/${id}/people`, { after }), person, 'More people') : el('p', { className: 'soft' }, 'Nobody yet. They also get what you put in later.')),
          el('form', { className: 'card row', onsubmit: act(async f => { await api('PATCH', `collections/${id}`, { name: f.get('name') }); }, 'Changed.') }, el('span', { className: 'in grow' }, ico('edit'), el('input', { name: 'name', value: c.name, required: true, maxLength: 80, 'aria-label': 'Name of this collection', autocomplete: 'off' })), el('button', {}, 'Change the name')),
          el('section', { className: 'card' }, line('clock', 'What happened', 'Who was let in and when', ['collection-past', id]), me().role === 'admin' ? line('send', 'Hand it over', `To someone else than ${c.owner}`, ['collection-owner', id]) : null,
            line('trash', 'Remove this collection', 'Its documents stay', act(async () => { if (!await sure('trash', `Remove ${c.name}?`, 'Who could open a document only through it no longer can.', 'Remove')) return false; await api('DELETE', `collections/${id}`); }, 'Collection removed.', ['collections'])))];
      },
      /** The tick list: what was ticked or unticked is kept while looking for more, and saved at once. */
      async 'collection-docs'(id) {
        const c = await one(id), to = new Map(), was = new Map();
        const list = await tickList(async v => { const r = await ask(`collections/${id}/choose`, v); for (const d of r.docs) was.set(d.id, d.inside); return r; }, d => to.get(d.id) ?? d.inside, (doc, on) => on === was.get(doc) ? to.delete(doc) : to.set(doc, on));
        return [head('Choose documents', { up: ['collection', id], about: c.name }), el('form', { onsubmit: act(async () => {
          const add = [...to].filter(x => x[1]).map(x => x[0]), remove = [...to].filter(x => !x[1]).map(x => x[0]);
          if (remove.length && !await sure('copy', `Take ${count(remove.length, 'document', 'documents')} out?`, 'Who could open them only through this collection no longer can.', 'Save')) return false;
          await api('POST', `collections/${id}/docs`, { add, remove });
        }, 'Saved.', ['collection', id]) }, list, go('check', 'Save'))];
      },
      async 'collection-give'(id, kind, name) {
        const [c, { groups }, known] = await Promise.all([one(id), api('GET', 'groups'), me().role === 'admin' ? api('GET', 'users').then(r => r.users.filter(u => u.active).map(u => u.name)) : api('GET', 'docs').then(r => [...new Set(r.docs.flatMap(d => d.people.filter(p => !p.group).map(p => p.name)))])]);
        const choices = [...groups.map(g => ({ name: g.name, group: true })), ...known.filter(n => n !== c.owner).map(n => ({ name: n, group: false }))], who = { group: kind === 'group' };
        /* (what was taken away starts from nothing) */
        const { has } = name ? await ask(`collections/${id}/has`, whom({ group: who.group, name })) : { has: null }, way = has ? Object.keys(GIVES).find(w => GIVES[w].length === has.rights.length && GIVES[w].every(r => has.rights.includes(r))) ?? 'own' : 'read';
        const two = n => String(n).padStart(2, '0'), u = has?.until ? new Date(has.until) : null, chosen = box => box.querySelector('input:checked')?.value;
        const input = el('input', { id: 'who', value: name ?? '', required: true, maxLength: 80, autocomplete: 'off', placeholder: 'Type a name', oninput: () => { who.group = false; offer(); } }), picks = el('div', { className: 'picks' });
        const offer = () => { const w = input.value.trim().toLowerCase(); picks.replaceChildren(...choices.filter(x => !w || x.name.toLowerCase().includes(w)).slice(0, 12).map(x => el('button', { type: 'button', className: 'pick', 'aria-pressed': String(x.group === who.group && x.name.toLowerCase() === w), onclick: () => { input.value = x.name; who.group = x.group; offer(); } }, face(x.name, x.group), x.name))); };
        const own = tiles('rights', RIGHTS.map(([v, l]) => [v, v, l]), { many: true, small: true, chosen: has?.rights ?? [] }), date = el('input', { type: 'date', 'aria-label': 'The last day', value: u ? `${u.getFullYear()}-${two(u.getMonth() + 1)}-${two(u.getDate())}` : '' });
        const ways = tiles('way', WAYS, { chosen: [way], onchange: () => fit() }), until = tiles('until', [['', 'forever', 'No end'], ['7', 'clock', '1 week'], ['30', 'calendar', '1 month'], ['date', 'calendar', 'A date']], { small: true, chosen: [u ? 'date' : ''], onchange: () => fit() });
        const hours = has?.offline ?? 0, offline = el('select', { id: 'offline' }, [...OFFLINE, ...OFFLINE.some(([h]) => h === hours) ? [] : [[hours, count(hours, 'hour', 'hours')]]].map(([v, l]) => el('option', { value: v, selected: v === hours }, l)));
        const fit = () => { own.hidden = chosen(ways) !== 'own'; date.hidden = chosen(until) !== 'date'; date.required = !date.hidden; }; offer(); fit();
        return [head(name ? `What ${name} may do` : 'Add someone', { up: ['collection', id], about: c.name }), el('form', { onsubmit: act(async () => {
          const w = chosen(ways), rights = w === 'own' ? [...own.querySelectorAll('input:checked')].map(b => b.value) : GIVES[w], x = chosen(until); let end = null;
          if (x === 'date') { const [y, m, d] = date.value.split('-').map(Number); end = endOf(new Date(y, m - 1, d)); } else if (x) { const t = new Date(); t.setDate(t.getDate() + Number(x)); end = endOf(t); }
          await api('POST', `collections/${id}/people`, { ...whom({ group: who.group, name: input.value.trim() }), rights, until: end, offline: Number(offline.value) });
        }, name ? 'Changed.' : 'They can open all of it now.', ['collection', id]) },
          name ? null : el('section', { className: 'card' }, el('h2', {}, el('label', { htmlFor: 'who' }, 'Who')), el('span', { className: 'in' }, ico('search'), input), picks),
          el('section', { className: 'card' }, el('h2', {}, 'What they may do'), ways, own, el('p', { className: 'soft' }, 'What they were given on a document itself comes first.')),
          el('section', { className: 'card' }, el('h2', {}, 'Until when'), until, date),
          el('details', { className: 'card', open: hours > 0 }, el('summary', {}, 'Without internet'), el('div', { className: 'row' }, ico('offline'), el('label', { htmlFor: 'offline', className: 'grow' }, 'Can be read without internet for'), offline)),
          go('check', name ? 'Save' : 'Let them open it'))];
      },
      async 'collection-owner'(id) {
        const [c, { users }] = await Promise.all([one(id), api('GET', 'users')]), l = users.filter(u => u.active && u.role !== 'reader' && u.name !== c.owner);
        return [head('Hand it over', { up: ['collection', id], about: c.name }), l.length ? el('section', { className: 'card' }, l.map(u => el('button', { type: 'button', className: 'line', onclick: act(async () => { if (!await sure('send', `Hand it to ${u.name}?`, `${u.name} then decides who may open it. The same people stay in it. ${u.role === 'admin' ? 'Every document in it stays.' : `Only documents ${u.name} is in charge of count in it from then on.`}`, 'Hand over')) return false; await api('POST', `collections/${id}/owner`, { name: u.name }); }, `${u.name} is in charge of it now.`, ['collection', id]) }, face(u.name), el('b', { className: 'grow' }, u.name), ico('forward')))) : empty('people', 'Nobody to hand it to', 'It needs someone who shares or manages.')];
      },
      async 'collection-past'(id) { const c = await one(id); return [head('What happened', { up: ['collection', id], about: c.name }), await past(`collections/${id}/log`)]; },

      /** Which older document this one takes the place of. */
      async replaces(id) {
        const d = await oneDoc(id), titles = new Map(); let old = null;
        const list = await tickList(async v => { const r = await ask('docs', v); for (const x of r.docs) titles.set(x.id, x.title); return { docs: r.docs.filter(x => x.id !== id), more: r.more }; }, x => x.id === old, (doc, on) => { if (on) { for (const b of list.querySelectorAll('input[type=checkbox]:checked')) if (b.value !== doc) b.checked = false; old = doc; } else if (old === doc) old = null; });
        return [head('Which one is the old one?', { up: ['doc', id], about: `${d.title} takes its place` }), el('form', { onsubmit: act(async () => {
          if (!old) throw new Error('Choose the old document first.');
          if (!await sure('forward', `Replace ${titles.get(old)}?`, 'Its people get the same access here, with the same limits. The old one closes.', 'Replace')) return false;
          const { left } = await api('POST', `docs/${id}/replaces`, { old }); if (left) alertLeft = left;
        }, 'Done. Whoever opens the old one is told about this one.', ['doc', id]) }, list, go('check', 'Replace it'))];
      },
    },
    async docCards(d) {
      const [{ collections, more }, v] = await Promise.all([api('GET', `docs/${d.id}/collections`), api('GET', `docs/${d.id}/versions`)]);
      const left = alertLeft; alertLeft = 0;
      return [left ? el('section', { className: 'card warned' }, el('div', { className: 'line' }, ico('warn'), el('span', { className: 'grow' }, el('b', {}, `${count(left, 'collection', 'collections')} could not take it`), el('small', {}, 'Its owner is not in charge of this document. Give those people access here.')))) : null,
        v.replaced ? el('section', { className: 'card warned' }, el('div', { className: 'line who' }, ico('lock'), el('span', { className: 'grow' }, el('b', {}, 'There is a newer version'), el('small', {}, 'Nobody can open this old one')), btn('unlock', 'Open it again', act(async () => { if (!await sure('unlock', 'Open the old one again?', 'Both can then be opened. The newer one keeps its people.', 'Open it')) return false; await api('DELETE', `docs/${d.id}/replaced`); }, 'The old one is open again.')))) : null,
        collections.length ? el('section', { className: 'card' }, el('h2', {}, 'In collections'), collections.map(c => el('div', { className: 'line who' }, ico('copy'), el('span', { className: 'grow' }, c.own ? link(['collection', c.id], '', el('b', {}, c.name)) : el('b', {}, c.name), el('small', {}, `By ${c.owner}. Its people can open this too`)),
          btn('close', 'Take out', act(async () => { if (!await sure('copy', `Take it out of ${c.name}?`, 'Who could open it only through this collection no longer can.', 'Take out')) return false; await api('DELETE', `docs/${d.id}/collections/${c.id}`); }, 'Taken out.')))), more ? el('p', { className: 'soft' }, 'And more.') : null) : null,
        el('section', { className: 'card' }, el('h2', {}, 'Versions'), v.versions.length > 1 ? v.versions.map((x, i) => { const kids = [ico('doc'), el('span', { className: 'grow' }, el('b', {}, x.title ?? 'A version of someone else'), el('small', {}, `Version ${i + 1}, ${day(x.created)}${x.here ? '. This one' : ''}`)), i === v.versions.length - 1 ? tag('check', 'Newest') : null]; return x.id && !x.here ? link(['doc', x.id], 'line', ...kids) : el('div', { className: 'line' }, ...kids); }) : null,
          v.replaced || v.replaces ? null : line('forward', 'This is a newer version', 'Close the old one and bring its people here', ['replaces', d.id]))];
    },
  };
};
let alertLeft = 0;
