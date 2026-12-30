/* "What will happen", in the question before a change; and taking everything away from one person at once. */
import { btn, el, face, faces, ico, sure } from '/ui.js';

export default ({ api, act, day, count }) => {
  const names = l => l.map(x => ({ name: x.name }));
  const row = (pic, title, text) => el('div', { className: 'line' }, pic, el('span', { className: 'grow' }, el('b', {}, title), text ? el('small', {}, text) : null));
  /* (a preview that had to stop knows only "at least so many") */
  const about = (n, cut, one, many) => (cut ? `More than ${n ? count(n, one, many) : `0 ${many}`}` : count(n, one, many));
  const drawn = r => {
    if (!r.people) return [row(ico(r.cut ? 'help' : 'check'), r.cut ? 'Too much to look through' : 'Nobody loses anything now', r.cut ? 'Someone may still lose access.' : 'Nobody can open anything through this today.')];
    const some = r.lose.filter(x => x.all), who = some.length && some.length <= 2 && r.all === some.length && !r.allCut ? some.map(x => x.name).join(' and ') : about(r.all, r.allCut, 'person', 'people');
    return [
      row(faces(names(r.lose)), `${about(r.people, r.cut, 'person', 'people')} can no longer open ${r.documents === 1 && !r.cut ? 'it' : 'them'}`, r.lose.slice(0, 3).map(x => x.name).join(', ') + (r.people > 3 ? ' and others' : '')),
      row(ico('doc'), about(r.documents, r.cut, 'document', 'documents'), 'Not possible to open for them any more'),
      r.cut || r.before < 2 ? null : el('div', {}, el('small', {}, `${r.before - r.people} of ${r.before} people keep all they can open now`), el('progress', { max: r.before, value: r.before - r.people, 'aria-label': `${r.before - r.people} of ${r.before} people keep all they can open now` })),
      r.all || r.allCut ? row(ico('lock'), `${who}: nothing left to open`, r.mine ? 'Of your documents' : 'Not one document here') : null,
      r.keep ? row(faces(names(r.keeps)), `${about(r.keep, r.cut, 'person', 'people')} can still open it`, 'They have access another way too') : null,
      r.devices ? row(ico('offline'), `${about(r.devices, r.cut, 'device', 'devices')} may keep a copy`, `Readable without internet until ${day(r.until)} at the latest, or until it goes online`) : null,
    ];
  };
  const notes = r => [r.owns ? row(ico('send'), `Looks after ${count(r.owns, 'document', 'documents')}`, 'Hand them over, or they can let people in again') : null, r.admin ? row(ico('settings'), 'Manages this server', 'And can give it all back to themselves') : null];
  const ask = async what => { try { const r = await api('POST', 'preview', what); return [...drawn(r), ...(what.what === 'everything' ? notes(r) : [])]; } catch (x) { return [row(ico('warn'), 'We could not work out what happens', x.message)]; } };
  return {
    before: async what => [el('div', { className: 'wide' }, (await ask(what)).filter(Boolean))],
    personCards: u => [el('section', { className: 'card' }, el('div', { className: 'line who' }, ico('trash'), el('span', { className: 'grow' }, el('b', {}, 'Remove from everything'), el('small', {}, 'Out of all groups and documents. The account stays')),
      btn('close', 'Remove', act(async () => { const more = await ask({ what: 'everything', user: u.id }); if (!await sure('lock', `Take everything away from ${u.name}?`, 'You would have to give each one back by hand.', 'Take it all away', [el('div', { className: 'wide' }, more.filter(Boolean))])) return false; await api('POST', 'preview/remove', { user: u.id }); }, `${u.name} can open nothing here now.`))))],
    did: { 'removed from everything': ['trash', 'took everything away from someone'] },
  };
};
