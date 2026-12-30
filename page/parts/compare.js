/* Two people beside each other: only what is not the same, and why. What is ticked can be given to the other one, after it was
   shown what that would change. */
import { btn, el, empty, face, go, ico, say, sure, tag } from '/ui.js';

const FIRST = 100;

export default ({ api, act, head, line, link, move, day, count, NAMES, OFFLINE }) => {
  const NOT = { revoked: 'Was taken away', expired: 'Has ended', 'no-access': 'Not yet' }, HERE = { reader: 'Opens what others share', author: 'Protects documents too', admin: 'Manages this server' };
  const why = l => l.map(w => (w.kind === 'owner' ? 'In charge of it' : w.kind === 'name' ? 'Given by name' : w.kind === 'group' ? `In ${w.name}` : `Collection ${w.name}`)).join(', ') || 'Another way';
  const may = h => el('span', { className: 'tags' }, ...(h.rights.length === Object.keys(NAMES).length ? [tag('check', 'Everything')] : [tag('read', 'Read'), ...h.rights.map(r => tag(r, NAMES[r]))]), h.until ? tag('calendar', `Until ${day(h.until)}`) : null, h.offline ? tag('offline', OFFLINE.find(([n]) => n === h.offline)?.[1] ?? count(h.offline, 'hour', 'hours')) : null);

  function picker(users, a) {
    const box = el('div'), draw = (w = '') => { const l = users.filter(u => u.name.toLowerCase().includes(w)); box.replaceChildren(...l.slice(0, 50).map(u => link(a ? ['compare', a, u.id] : ['compare', u.id], `line${u.active ? '' : ' faint'}`, face(u.name), el('span', { className: 'grow' }, el('b', {}, u.name), u.active ? null : el('small', {}, 'Account is off')), ico('forward'))), l.length > 50 ? el('p', { className: 'soft' }, 'Type a name to find the others.') : ''); }; draw();
    return el('section', { className: 'card' }, el('h2', {}, a ? 'With whom?' : 'Who is the first?'), users.length > 8 ? el('span', { className: 'in' }, ico('search'), el('input', { type: 'search', placeholder: 'Find a name', 'aria-label': 'Find a name', oninput: e => draw(e.target.value.trim().toLowerCase()) })) : null, users.length ? box : empty('people', 'Nobody else is here', ''));
  }

  /** One part of the answer: things that can be ticked, and to whom they can be given. */
  function part(title, text, groups, docs, ways) {
    if (!groups.length && !docs.length) return null;
    const ticks = [], tick = (kind, id, ...kids) => { if (!ways.length) return el('div', { className: 'line' }, ...kids); const i = el('input', { type: 'checkbox' }); ticks.push({ kind, id, i }); return el('label', { className: 'line' }, ...kids, i); };
    const rows = [...groups.map(g => tick('groups', g.id, face(g.name, true), el('span', { className: 'grow' }, el('b', {}, g.name), el('small', {}, 'Group: also what it gets later')))), ...docs.map(d => tick('docs', d.id, ico('doc'), el('span', { className: 'grow' }, el('b', {}, d.title), ...d.say)))];
    const list = el('div'), more = btn('plus', 'Show more', () => { list.append(...rows.slice(FIRST)); more.hidden = true; }); list.append(...rows.slice(0, FIRST)); more.hidden = rows.length <= FIRST;
    const give = (from, to) => act(async () => {
      const on = kind => ticks.filter(t => t.kind === kind && t.i.checked).map(t => t.id), what = { from: from.id, to: to.id, groups: on('groups'), docs: on('docs') };
      if (!what.groups.length && !what.docs.length) { say('Tick what you want to give first.', true); return false; } if (what.docs.length > 200) { say('At most 200 documents at once.', true); return false; }
      const r = await api('POST', 'compare/look', what), n = (x, one, many) => `${r.cut ? 'At least ' : ''}${count(x, one, many)}`, told = (icon, t, s) => el('div', { className: 'line' }, ico(icon), el('span', { className: 'grow' }, el('b', {}, t), s ? el('small', {}, s) : null)), names = (l, all) => `${l.slice(0, 3).join(', ')}${all > 3 ? ` and ${all - 3} more` : ''}`;
      const kids = [r.groups ? told('group', `Goes in ${count(r.groups, 'group', 'groups')}`, 'And gets what these groups get later') : null, r.opens ? told('read', `Can open ${n(r.opens, 'more document', 'more documents')}`, names(r.titles, r.opens)) : null, r.changed ? told('edit', `${n(r.changed, 'document', 'documents')} with other permissions`, names(r.others, r.changed)) : null, r.lost ? told('warn', `Can no longer open ${count(r.lost, 'document', 'documents')}`, '') : null, !r.opens && !r.changed && !r.lost ? told('check', 'Nothing to open changes today', '') : null];
      if (!await sure('people', `Give this to ${to.name}?`, `The same as ${from.name} has now, not more.`, 'Give it', [el('div', { className: 'wide' }, kids.filter(Boolean))])) return false;
      await api('POST', 'compare/give', what);
    }, `${to.name} has it now.`);
    return el('section', { className: 'card' }, el('div', { className: 'row' }, el('h2', { className: 'grow' }, title), ways.length && ticks.length > 1 ? btn('check', 'Tick all', () => { const all = ticks.every(t => t.i.checked); if (!all && more.hidden === false) more.click(); for (const t of ticks) t.i.checked = !all; }) : null), text ? el('p', { className: 'soft' }, text) : null, list, more,
      ways.length ? el('div', { className: ways.length > 1 ? 'two' : 'row' }, ways.map(([a, b, words]) => btn('forward', words, give(a, b), 'go'))) : null);
  }

  return {
    pages: {
      async compare(a, b) {
        const { users } = await api('GET', 'users'), first = users.find(u => u.id === a);
        if (!first) return [head('Compare two people', { up: ['people'], about: 'What one can open and the other cannot, and why.' }), picker(users)];
        if (!b) return [head(`Compare ${first.name}`, { up: ['compare'], face: face(first.name) }), picker(users.filter(u => u.id !== a), a)];
        const r = await api('POST', 'compare', { a, b }), [x, y] = [r.a, r.b], some = (h, name) => (h?.rights ? [el('small', {}, name ? `${name}: ${why(h.why)}` : why(h.why)), may(h)] : h ? [el('small', {}, name ? `${name}: ${NOT[h.not] ?? 'No'}` : NOT[h.not] ?? 'No')] : []);
        const only = (mine, other, from, to) => r.docs.filter(d => d[mine]?.rights && !d[other]?.rights).map(d => ({ ...d, say: [...some(d[mine]), ...(d[other] ? [el('small', {}, `${to.name}: ${NOT[d[other].not] ?? 'No'}`)] : [])] }));
        const both = r.docs.filter(d => d.a?.rights && d.b?.rights).map(d => ({ ...d, owner: [d.a, d.b].some(h => h.why.some(w => w.kind === 'owner')), say: [...some(d.a, x.name), ...some(d.b, y.name)] })), to = (p, q) => (q.active ? [[p, q, `Give to ${q.name}`]] : []);
        const kids = [part(`Only ${x.name}`, '', r.groups.a, only('a', 'b', x, y), to(x, y)), part(`Only ${y.name}`, '', r.groups.b, only('b', 'a', y, x), to(y, x)),
          part('Both, but not the same', '', [], both.filter(d => !d.owner), [...(y.active ? [[x, y, `${y.name} as ${x.name}`]] : []), ...(x.active ? [[y, x, `${x.name} as ${y.name}`]] : [])]), part('Both, and one of them is in charge', 'Hand a document over on its own page.', [], both.filter(d => d.owner), [])].filter(Boolean);
        return [head(`${x.name} and ${y.name}`, { up: ['compare', a], about: 'Only what is not the same.', action: btn('assemble', 'Swap', () => move('compare', b, a)) }),
          el('section', { className: 'card' }, [x, y].map(u => el('div', { className: 'line' }, face(u.name), el('span', { className: 'grow' }, el('b', {}, u.name), el('small', {}, u.active ? HERE[u.role] : 'Account is off')))), x.role !== y.role ? el('p', { className: 'soft' }, 'What someone may do on this server is never given from here.') : null),
          ...(kids.length ? kids : [empty('check', 'No difference', r.cut ? 'In what could be looked through.' : 'Both can open the same documents and are in the same groups.')]),
          r.alike && kids.length ? el('p', { className: 'soft' }, `${count(r.alike, 'document is', 'documents are')} the same for both.`) : null, r.cut ? el('section', { className: 'card warned' }, el('div', { className: 'line' }, ico('warn'), el('span', { className: 'grow' }, el('b', {}, 'There is more than is shown'), el('small', {}, 'These two differ in very much. Even out their groups first.')))) : null].filter(Boolean);
      },
    },
    under: { compare: 'people' },
    peopleCards: () => [el('section', { className: 'card' }, line('people', 'Compare two people', 'Who can open what, and why', ['compare']))],
    personCards: u => [el('section', { className: 'card' }, line('people', 'Compare with someone', 'And give one what the other has', ['compare', u.id]))],
    did: { 'gave the same access': ['people', 'gave someone the same access'] },
  };
};
