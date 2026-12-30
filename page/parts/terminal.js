/* "Terminal": the catalog of commands (/commands.js) as a line to type in. What was typed and what came back stays in this
   tab until it is closed or somebody else signs in; nothing of it is kept anywhere. */
import { complete, EXAMPLES, run } from '/commands.js';
import { btn, el, go, ico, sure } from '/ui.js';

/** A line another screen puts here for the person to read and send ("Answers"). It is never run by itself. */
export const next = { line: '' };
const KEPT = 50;

export default ({ api, head, line, me, sureOf, copyAddress }) => {
  let done = [], typed = [], whose = '', going = false;
  /* (another person in the same tab sees nothing of the one before) */
  const mine = () => { if (whose !== me().name) { whose = me().name; done = []; typed = []; } };
  const find = async (kind, text) => { const names = async k => (await api('POST', 'reports/names', { kind: k, text })).names.map(n => n.name); return kind === 'who' ? [...await names('person'), ...await names('group')] : names(kind); };
  /* (what the change does is said by the part that knows it, when there is one, and by the server's own numbers otherwise) */
  const confirm = p => (p.about && sureOf ? sureOf(p.about, p.icon, p.title, p.text, p.yes) : sure(p.icon, p.title, [p.text, p.effect].filter(Boolean).join(' '), p.yes));
  const shown = d => el('section', { className: `card${d.exit === 1 || d.exit === 2 ? ' warned' : ''}` }, el('div', { className: 'row' }, el('b', { className: 'grow typed' }, d.line), d.out ? btn('copy', 'Copy', () => copyAddress(d.out)) : null), el('pre', { className: 'paper term', tabIndex: 0, 'aria-label': `Answer to: ${d.line}` }, d.out || 'Working...'));
  return {
    nav: [['terminal', 'terminal', 'Terminal', 'author']],
    /* (on a phone the menu at the foot has no room for it) */
    docsCards: () => [el('section', { className: 'card' }, line('terminal', 'Terminal', 'Type what you want done', ['terminal']))],
    pages: { async terminal() {
      mine(); const who = { role: me().role }, box = el('div', { className: 'stack', role: 'log', 'aria-label': 'What was typed, and the answers' }); let at = typed.length, draft = '', stuck = null;
      const input = el('input', { name: 'line', type: 'text', value: next.line, maxLength: 4000, required: true, autocomplete: 'off', autocapitalize: 'none', spellcheck: false, placeholder: 'help', 'aria-label': 'Command' }), hint = el('p', { className: 'soft', role: 'status' }); next.line = '';
      const draw = () => { box.replaceChildren(...done.map(shown)); };
      const send = async text => {
        if (going || !text.trim()) return; going = true; const d = { line: text.trim(), out: '' }, owner = whose; done = [...done, d].slice(-KEPT); if (typed.at(-1) !== d.line) typed = [...typed, d.line].slice(-KEPT); at = typed.length; draft = ''; input.value = ''; hint.textContent = ''; draw(); box.lastChild.scrollIntoView?.({ block: 'nearest' });
        try { Object.assign(d, await run(d.line, { call: api, site: location.origin, role: who.role, confirm })); }
        finally { going = false; }
        if (owner !== whose || !box.isConnected) return; draw(); box.lastChild.scrollIntoView?.({ block: 'nearest' }); input.focus?.();
      };
      const recall = by => { if (at === typed.length) draft = input.value; at = Math.min(typed.length, Math.max(0, at + by)); input.value = at === typed.length ? draft : typed[at]; input.setSelectionRange?.(input.value.length, input.value.length); };
      input.addEventListener('keydown', async e => {
        if (e.isComposing) return;
        if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && typed.length) { e.preventDefault(); recall(e.key === 'ArrowUp' ? -1 : 1); }
        /* (Tab goes on to the next thing on the page as always when there is nothing to complete, so nobody is caught here) */
        if (e.key !== 'Tab' || e.shiftKey || !input.value.trim() || input.value === stuck) return;
        e.preventDefault(); const was = input.value; let r; try { r = await complete(was, who, find); } catch { r = { line: was, choices: [] }; }
        if (input.value !== was) return; input.value = r.line; if (r.line === was) stuck = was; hint.textContent = r.choices.length ? r.choices.slice(0, 12).join(', ') : r.line === was ? 'Nothing to complete.' : '';
      });
      const put = text => { input.value = text; input.focus?.(); };
      draw();
      return [head('Terminal', { about: 'Type a command, or press one below. Before something changes, you are asked.' }), box,
        el('form', { className: 'card', onsubmit: async e => { e.preventDefault(); await send(input.value); } }, el('div', { className: 'row' }, el('span', { className: 'in grow term' }, ico('terminal'), input), go('forward', 'Send')), hint),
        el('div', { className: 'picks' }, EXAMPLES.map(([name, text]) => btn('forward', name, () => send(text))), btn('unlock', 'Let someone open a document', () => put('give ')), btn('lock', 'Close a document', () => put('close '))),
        done.length ? btn('trash', 'Clear', () => { done = []; draw(); }) : null].filter(Boolean);
    } },
  };
};
