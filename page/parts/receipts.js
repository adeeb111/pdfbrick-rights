/* "Please confirm you read it": the switch and the bar on a document's page, and the list of who did. */
import { btn, el, empty, face, ico, say, sure } from '/ui.js';

export default ({ api, act, head, line, toggle, oneDoc, day, clock, count }) => {
  /** Everyone, a part of the accounts after the other; stops when another screen was opened. */
  const everyone = async (id, seen = () => {}) => {
    const here = location.hash, all = []; let next = '';
    do { const r = await api('GET', `receipts/${id}/people?after=${next}`); all.push(...r.people); next = r.next; if (location.hash !== here) return all; seen(all, next === null); } while (next !== null);
    return all.sort((a, b) => a.name.localeCompare(b.name));
  };
  const bar = () => {
    const words = el('b', {}, 'Counting'), line = el('progress', { max: 1, value: 0, 'aria-label': 'How many confirmed' });
    return { box: el('div', { className: 'part' }, words, line), set(all) { const may = all.filter(p => !p.gone), n = may.filter(p => p.at).length; words.textContent = may.length ? `${n} of ${count(may.length, 'person', 'people')} confirmed` : 'Nobody else can open it now'; line.max = may.length || 1; line.value = n; }, fail(x) { words.textContent = x.message; } };
  };
  /** 50 names at a time. */
  const names = (title, people, open = true) => {
    if (!people.length) return null;
    const list = el('div'); let n = 0;
    const more = btn('people', 'More names', () => { list.append(...people.slice(n, n += 50).map(p => el('div', { className: 'line' }, face(p.name), el('span', { className: 'grow' }, el('b', {}, p.name), p.at ? el('small', {}, `${day(p.at)}, ${clock(p.at)}`) : null), ico(p.at ? 'check' : 'clock')))); more.hidden = n >= people.length; });
    more.click(); return el('details', { className: 'card', open }, el('summary', {}, `${title} (${people.length})`), list, more);
  };
  return {
    pages: {
      async receipts(id) {
        const d = await oneDoc(id), s = await api('GET', `receipts/${id}`), up = ['doc', id];
        if (!s.on) return [head('Who has read it', { up, about: d.title }), empty('check', 'Nobody is asked yet', 'Switch it on at the page of the document.')];
        const all = await everyone(id), b = bar(); b.set(all);
        return [head('Who has read it', { up, about: d.title }), el('section', { className: 'card' }, b.box, el('p', { className: 'soft' }, `Asked since ${day(s.since)}`)),
          names('Not yet', all.filter(p => !p.gone && !p.at)), names('Confirmed', all.filter(p => !p.gone && p.at)), names('Confirmed, but can no longer open it', all.filter(p => p.gone), false),
          el('section', { className: 'card' }, line('send', 'Ask everyone again', 'For example after something changed', act(async () => { if (!await sure('send', 'Ask everyone again?', 'The count starts at zero. What was confirmed stays in the history.', 'Ask again')) return false; await api('POST', `receipts/${id}`, { again: true }); }, 'Everyone is asked again.')))];
      },
    },
    under: { receipts: 'docs' },
    async docCards(d) {
      const s = await api('GET', `receipts/${d.id}`), b = s.on ? bar() : null;
      /* (counted while the page is already there: with many accounts it takes a moment) */
      if (b) everyone(d.id, (all, end) => { if (end) b.set(all); }).catch(x => b.fail(x));
      return el('section', { className: 'card' }, toggle('check', 'Ask readers to confirm', 'They press "I have read this"', s.on, async v => { await api('POST', `receipts/${d.id}`, { on: v }); say(v ? 'Readers are asked from now on.' : 'Readers are no longer asked.'); }),
        b?.box, b ? line('people', 'Who has read it', 'And who has not yet', ['receipts', d.id]) : null);
    },
    did: { 'confirmed reading': ['check', 'confirmed reading it'], 'asked to confirm reading': ['help', 'asked readers to confirm'], 'asked again to confirm reading': ['help', 'asked readers to confirm again'], 'no longer asked to confirm reading': ['minus', 'stopped asking readers to confirm'] },
  };
};
