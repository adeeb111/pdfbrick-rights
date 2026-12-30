/* After the company sign-in, for PDFBrick on a computer: the person compares the code and says yes. */
import { btn, el, ico } from '/ui.js';
const main = document.querySelector('main'), said = document.querySelector('#said'), ticket = /^#ticket=([\w-]{43})$/.exec(location.hash)?.[1];
history.replaceState(null, '', '/sso');
const end = (icon, title, text) => main.replaceChildren(el('section', { className: 'card signin' }, el('span', { className: 'big' }, ico(icon)), el('h1', {}, title), el('p', { className: 'soft' }, text)));
async function api(path, body) { const r = await fetch(`/api/sso/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }), v = await r.json().catch(() => ({})); if (!r.ok) throw new Error(v.message ?? 'The server had a problem.'); return v; }
const answer = yes => async () => { try { await api('answer', { ticket, yes }); end(yes ? 'check' : 'close', yes ? 'You are signed in' : 'Refused', yes ? 'Go back to PDFBrick. You can close this page.' : 'Nobody was signed in. You can close this page.'); } catch (e) { end('warn', 'This did not work', e.message); } };
try {
  if (!ticket) throw new Error('Start the sign-in in PDFBrick.');
  const a = await api('asked', { ticket });
  main.replaceChildren(el('section', { className: 'card signin' }, el('span', { className: 'big' }, ico('computer')), el('h1', {}, 'Sign in to PDFBrick?'), el('p', {}, `As ${a.name}, on ${a.label}.`), el('p', { className: 'soft' }, 'PDFBrick shows this code now:'), el('p', { className: 'code' }, a.code),
    el('p', { className: 'soft' }, 'Another code, or not started by you? Choose No.'), btn('check', 'Yes, the same code', answer(true), 'go'), btn('close', 'No', answer(false))));
} catch (e) { end('warn', 'This did not work', e.message); }
