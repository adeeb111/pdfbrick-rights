/* One search box for people, groups, documents and collections. Only the answers are drawn again while someone types. */
import { el, empty, face, ico, say, tag } from '/ui.js';

export default ({ api, head, link, day, count, me }) => {
  /* (kept for the way back from what was found; it is in no address) */
  let text = '', turn = 0;
  const line = (target, pic, title, more, ...kids) => link(target, 'line', pic, el('span', { className: 'grow' }, el('b', {}, title), more ? el('small', {}, more) : null), ...kids, ico('forward'));
  const card = (title, r, draw) => (r.list.length ? el('section', { className: 'card' }, el('h2', {}, title), r.list.map(draw), r.more ? el('p', { className: 'soft' }, 'There are more. Type more letters.') : null) : null);
  return {
    pages: {
      async search() {
        const admin = me().role === 'admin', what = admin ? 'People, groups, documents, collections' : 'Your documents and collections', box = el('div', { className: 'stack', 'aria-live': 'polite' });
        const input = el('input', { type: 'search', value: text, maxLength: 200, placeholder: what, 'aria-label': 'Search', autocomplete: 'off', spellcheck: false }); let wait = 0;
        const look = async () => {
          const mine = ++turn; text = input.value; if (!text.trim()) return box.replaceChildren(empty('search', 'What are you looking for?', `${what}. A few letters are enough.`));
          try {
            const r = await api('POST', 'search', { text }); if (mine !== turn) return;
            const kids = [card('People', r.people, u => line(['person', u.id], face(u.name), u.name, u.active ? { reader: 'Reads', author: 'Shares', admin: 'Manages' }[u.role] : 'Account is off')), card('Groups', r.groups, g => line(['group', g.id], face(g.name, true), g.name, count(g.members, 'person', 'people'))),
              card('Documents', r.docs, d => line(['doc', d.id], ico(d.revoked ? 'lock' : 'doc'), d.title, `${d.owner}, ${day(d.created)}`, d.revoked ? tag('lock', 'Closed', 'off') : null)), card('Collections', r.collections, c => line(['collection', c.id], ico('copy'), c.name, c.owner))].filter(Boolean);
            box.replaceChildren(...(kids.length ? kids : [empty('search', 'Nothing found', 'Try fewer letters, or another part of the name.')])); say('');
          } catch (x) { if (mine === turn) say(x.message, true); }
        };
        input.addEventListener('input', () => { clearTimeout(wait); wait = setTimeout(look, 180); });
        await look(); setTimeout(() => { if (input.isConnected) input.focus(); });
        return [head('Search'), el('form', { className: 'row', role: 'search', onsubmit: async e => { e.preventDefault(); clearTimeout(wait); await look(); } }, el('span', { className: 'in grow' }, ico('search'), input)), box];
      },
    },
  };
};
