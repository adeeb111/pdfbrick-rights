/* Asking for access: the questions waiting for an answer, and one's own questions. */
import { btn, el, empty, face, field, ico, say, sure } from '/ui.js';

/** How a question of one's own stands, as a picture and words: here and on the reader's page. */
export const standing = a => a.state === 'open' ? ['clock', 'Waiting'] : a.state === 'no' ? ['close', 'No'] : a.can ? ['check', 'Yes, you can open it now'] : ['lock', 'It was allowed, but is closed right now'];
/** One of one's own questions as a line. The title is there only when it can be opened. */
export const ownLine = (a, day, ...more) => {
  const [icon, words] = standing(a);
  return el('div', { className: 'line who' }, ico(icon), el('span', { className: 'grow' }, el('b', {}, a.title ? `${a.title}: ${words}` : words), a.word ? el('small', {}, `Answer: ${a.word}`) : null, el('small', {}, `Asked ${day(a.at)}${a.message ? `: ${a.message}` : ''}`)), ...more);
};

export default ({ api, act, head, line, link, may, day, clock, count }) => {
  const one = a => {
    const word = field('annotate', 'A short word with your No', { id: `word-${a.id}`, name: 'word', maxLength: 200, autocomplete: 'off' }), send = yes => () => api('POST', `requests/${a.id}/answer`, yes ? { yes } : { yes, word: word.querySelector('input').value });
    return el('section', { className: 'card' },
      el('div', { className: 'line' }, face(a.name), el('span', { className: 'grow' }, el('b', {}, a.name), el('small', {}, `Wants to open ${a.title}`), el('small', {}, `${day(a.at)}, ${clock(a.at)}`))),
      a.message ? el('p', {}, a.message) : null,
      el('div', { className: 'row' }, btn('read', 'Let them read', act(send(true), `${a.name} can read it now.`), 'go'), link(['give', a.doc, 'person', a.name], 'button', ico('settings'), el('span', {}, 'Choose what they may do')), btn('close', 'No', act(send(false), `${a.name} sees your No.`))),
      el('details', {}, el('summary', {}, 'Add a word to the No'), word),
      a.before.length ? el('details', {}, el('summary', {}, `Earlier answers (${a.before.length})`), a.before.map(b => el('div', { className: 'line' }, ico(b.state === 'yes' ? 'check' : 'close'), el('span', { className: 'grow' }, el('b', {}, b.state === 'yes' ? 'Yes' : 'No'), el('small', {}, `${day(b.answered)}${b.by ? `, ${b.by}` : ''}${b.word ? `: ${b.word}` : ''}`))))) : null);
  };
  return {
    pages: {
      async requests() {
        const first = await api('GET', 'requests'), list = el('div', { className: 'part' }, first.asks.map(one)); let next = first.next;
        const more = btn('clock', 'More questions', async () => { more.disabled = true; try { const r = await api('GET', `requests?after=${next}`); list.append(...r.asks.map(one)); next = r.next; more.hidden = next === null; } catch (x) { say(x.message, true); } finally { more.disabled = false; } }); more.hidden = next === null;
        return [head('Who asks for access', { up: ['home'] }), first.asks.length || next !== null ? list : empty('check', 'No questions waiting', 'When someone asks to open a document, it shows here.'), more];
      },
      async asked() {
        const { asks } = await api('GET', 'requests/mine');
        return [head('What you asked for', { up: ['home'] }), asks.length ? el('section', { className: 'card' }, asks.map(a => ownLine(a, day, a.state === 'open' ? btn('back', 'Take back', act(async () => { if (!await sure('back', 'Take your question back?', 'Nobody will answer it then.', 'Take back')) return false; await api('DELETE', `requests/${a.id}`); }, 'Taken back.')) : a.can ? el('a', { className: 'button', href: '/view' }, ico('read'), el('span', {}, 'Read it')) : null)))
          : empty('help', 'You asked for nothing', 'When a document does not open, you can ask for it there.')];
      },
    },
    under: { requests: 'docs', asked: 'home' },
    async homeCards() {
      const [{ n }, { asks }] = await Promise.all([may('author') ? api('GET', 'requests/waiting') : { n: 0 }, api('GET', 'requests/mine')]);
      return [n ? el('section', { className: 'card' }, line('help', `${count(n, 'question is', 'questions are')} waiting`, 'Someone asks to open a document', ['requests'])) : null,
        asks.length ? el('section', { className: 'card' }, el('div', { className: 'row' }, el('h2', { className: 'grow' }, 'What you asked for'), link(['asked'], 'more', 'All')), asks.slice(0, 3).map(a => ownLine(a, day))) : null];
    },
    did: { 'asked for access': ['help', 'asked to open it'], 'said no to a question': ['close', 'said no to someone who asked'] },
  };
};
