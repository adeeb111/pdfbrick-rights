/* "Someone is leaving": one page that says what is theirs, asks who takes over, shows what will happen, does it, and then says
   what is left: the copies that can still be read without internet. The page always shows how it is now. */
import { btn, el, empty, face, go, ico, say, steps, sure, tag } from '/ui.js';

export default ({ api, act, head, line, link, day, clock, count, me }) => {
  const row = (icon, title, text, ...more) => el('div', { className: 'line' }, typeof icon === 'string' ? ico(icon) : icon, el('span', { className: 'grow' }, el('b', {}, title), text ? el('small', {}, text) : null), ...more);
  const some = (l, n) => `${l.join(', ')}${n > l.length ? ` and ${n - l.length} more` : ''}`;
  const MAY = { reader: 'Opens what others share', author: 'Protects documents too', admin: 'Manages this server' };

  /** Whom to choose: 24 at once, the others by typing. */
  function choose(list, pressed, onpick, label = 'Find a name') {
    const box = el('div', { className: 'picks' }), draw = (w = '') => box.replaceChildren(...list.filter(u => u.name.toLowerCase().includes(w)).slice(0, 24).map(u => el('button', { type: 'button', className: 'pick', 'aria-pressed': String(u.name === pressed()), onclick: () => { onpick(u); draw(w); } }, face(u.name), u.name)));
    draw(); return [list.length > 24 ? el('span', { className: 'in' }, ico('search'), el('input', { type: 'search', placeholder: label, 'aria-label': label, oninput: e => draw(e.target.value.trim().toLowerCase()) })) : null, box];
  }

  const took = d => [d.documents && count(d.documents, 'document', 'documents'), d.collections && count(d.collections, 'collection', 'collections')].filter(Boolean).join(' and ');
  /** The times before: someone who came back and left again. */
  const earlier = a => (a.earlier.length ? el('section', { className: 'card' }, el('h2', {}, 'Left before'), ...a.earlier.map(d => row('clock', `${day(d.at)}, ${clock(d.at)}`, `${d.heir ? `${d.heir} took over ${took(d)}` : 'Nothing to hand over'}. Done by ${d.by}`))) : null);

  const report = a => [
    el('section', { className: 'card sheet' }, el('h2', {}, `${a.name} has left`), a.done ? el('p', { className: 'soft' }, `Done by ${a.done.by}, ${day(a.done.at)}, ${clock(a.done.at)}`) : null,
      row('power', 'The account is off', 'Signed out everywhere, and cannot sign in'),
      a.done?.heir ? row('send', `${a.done.heir} took over`, took(a.done)) : row('doc', 'No document is theirs', ''),
      row('close', 'Can open nothing here', a.done ? `Could open ${count(a.done.opened, 'document', 'documents')} and was in ${count(a.done.groups, 'group', 'groups')}` : ''),
      a.done?.assistants ? row('ai', `${count(a.done.assistants, 'assistant', 'assistants')} switched off`, '') : null,
      a.allCopies ? [el('h2', {}, 'Can still be read without internet'), el('p', { className: 'soft' }, `A copy that was opened before works until its day. It closes sooner if that device goes online in PDFBrick.`),
        ...a.copies.map(c => row('offline', c.title, `${c.label}, until ${day(c.until)}, ${clock(c.until)} at the latest${c.guess ? ', perhaps sooner' : ''}`)), a.allCopies > a.copies.length ? el('p', { className: 'soft' }, `And ${a.allCopies - a.copies.length} more, all before these.`) : null] : row('check', 'No copy is left to read offline', 'None was given out that still works'),
      el('p', { className: 'soft' }, 'What they printed, copied or photographed before cannot be taken back.')), earlier(a),
    el('div', { className: 'two' }, btn('print', 'Print this', () => print()), link(['people'], 'button go', ico('check'), el('span', {}, 'Done')))];

  function plan(a, users) {
    const owns = a.documents + a.collections > 0, heirs = users.filter(u => u.active && u.role !== 'reader' && u.id !== a.id); let to = null;
    const form = el('form', { onsubmit: act(async () => {
      if (owns && !to) { say('Choose who takes over what is theirs.', true); return false; }
      const what = { user: a.id, ...(owns && { to }) }, r = await api('POST', 'leaving/look', what);
      if (r.already) { say(`Nothing was changed. ${a.name} left already.`); return; }
      const more = [r.to ? row('send', `${r.to} takes over ${took(r)}`, 'Decides who may open them, and can do everything with them') : null,
        r.renamed.length ? row('copy', `${count(r.renamed.length, 'collection gets', 'collections get')} a new name`, `${r.to} has one with that name already: ${some(r.renamed.slice(0, 3), r.renamed.length)}`) : null,
        r.asleep ? row('warn', `${count(r.asleep, 'document', 'documents')} will not count in ${r.collections === 1 ? 'the collection' : 'these collections'}`, `They belong to others. Choose someone who manages, to keep them shared`) : null,
        row('close', `${a.name} can open nothing here`, `${count(r.opened, 'document', 'documents')} now, and ${count(r.groups, 'group', 'groups')}`), r.assistants ? row('ai', `${count(r.assistants, 'assistant stops', 'assistants stop')}`, 'Their keys no longer work') : null,
        r.devices ? row('offline', `${count(r.devices, 'device', 'devices')} may keep a copy`, `Until ${day(r.until)} at the latest, or until it goes online`) : null];
      if (!await sure('out', `${a.name} leaves?`, 'You can switch the account on again. Access has to be given back by hand.', 'Do it now', [el('div', { className: 'wide' }, more.filter(Boolean))])) return false;
      await api('POST', 'leaving', what);
    }, `Done. ${a.name} can open nothing here now.`) },
      el('section', { className: 'card' }, el('h2', {}, 'What is theirs'),
        owns ? row('doc', took(a), a.titles.length ? some(a.titles.slice(0, 3), a.documents) : 'They share them with others') : row('check', 'No documents of their own', 'There is nothing to hand over'),
        row('read', a.cut ? 'Can open many documents' : `Can open ${count(a.opens, 'document', 'documents')}`, a.groups ? `In ${some(a.inGroups.slice(0, 3), a.groups)}` : 'In no group'),
        a.assistants ? row('ai', count(a.assistants, 'assistant', 'assistants'), 'Works in their name') : null,
        a.allCopies ? row('offline', `${count(a.allCopies, 'copy', 'copies')} to read offline`, `The last one ends ${day(a.until)}`) : null),
      owns ? el('section', { className: 'card' }, el('h2', {}, 'Who takes over?'), el('p', { className: 'soft' }, 'They decide from then on who may open these documents.'), ...(heirs.length ? choose(heirs, () => to, u => { to = u.name; say(''); }) : [row('warn', 'Nobody can take over yet', 'It needs someone who shares or manages')])) : null,
      go('forward', 'See what will happen'));
    return [a.active ? null : el('section', { className: 'card warned' }, row('warn', 'The account is off, but not all is done', 'What is below is still theirs')), form];
  }

  return {
    pages: {
      async leaving(id) {
        const { users } = await api('GET', 'users');
        if (!id) return [head('Someone is leaving', { up: ['people'], about: 'Everything in one go, and nothing is lost.' }), steps([['send', 'Hand over', 'Their documents go to someone else'], ['close', 'Take away', 'They can open nothing any more'], ['power', 'Switch off', 'They cannot sign in']]),
          el('section', { className: 'card' }, el('h2', {}, 'Who?'), ...(users.some(u => u.name !== me().name) ? list(users.filter(u => u.name !== me().name)) : [empty('people', 'Nobody else is here', '')]))];
        const a = await api('GET', `leaving/${encodeURIComponent(id)}`);
        return [head(a.left ? `${a.name} is leaving` : a.name, { up: ['person', id], face: face(a.name), about: a.left ? MAY[a.role] : 'This account is off' }), ...(a.own ? [empty('person', 'This is you', 'Another person who manages this server can do it for you.')] : a.left ? [...plan(a, users), a.done ? earlier({ earlier: [a.done, ...a.earlier] }) : null] : report(a)).filter(Boolean)];
      },
    },
    under: { leaving: 'people' },
    peopleCards: () => [el('section', { className: 'card' }, line('out', 'Someone is leaving', 'Hand over, take away, switch off', ['leaving']))],
    personCards: u => (u.name === me().name ? [] : [el('section', { className: 'card' }, line('out', u.active ? 'Is leaving' : 'Has left', u.active ? 'Hand over their documents, take access away, switch off' : 'What was done, and what can still be read', ['leaving', u.id]))]),
    did: { left: ['out', 'handled someone leaving'] },
  };
  /* (a long list is searched, not scrolled) */
  function list(users) {
    const box = el('div'), draw = (w = '') => { const l = users.filter(u => u.name.toLowerCase().includes(w)); box.replaceChildren(...l.slice(0, 50).map(u => link(['leaving', u.id], `line${u.active ? '' : ' faint'}`, face(u.name), el('span', { className: 'grow' }, el('b', {}, u.name), el('small', {}, u.active ? MAY[u.role] : 'Account is off')), u.active ? null : tag('power', 'Off'), ico('forward'))), l.length > 50 ? el('p', { className: 'soft' }, 'Type a name to find the others.') : ''); };
    draw(); return [users.length > 8 ? el('span', { className: 'in' }, ico('search'), el('input', { type: 'search', placeholder: 'Find a name', 'aria-label': 'Find a name', oninput: e => draw(e.target.value.trim().toLowerCase()) })) : null, box].filter(Boolean);
  }
};
