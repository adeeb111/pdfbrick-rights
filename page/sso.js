/* After the company sign-in, for PDFBrick on a computer: the person compares the code and says yes. */
const main = document.querySelector('main'), said = document.querySelector('#said'), ticket = /^#ticket=([\w-]{43})$/.exec(location.hash)?.[1];
history.replaceState(null, '', '/sso');
const el = (tag, props = {}, ...kids) => { const e = document.createElement(tag); for (const [k, v] of Object.entries(props)) if (k === 'onclick') e.addEventListener('click', v); else e[k] = v; e.append(...kids); return e; };
const end = (title, text) => main.replaceChildren(el('section', { className: 'card signin' }, el('h1', {}, title), el('p', {}, text)));
async function api(path, body) { const r = await fetch(`/api/sso/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }), v = await r.json().catch(() => ({})); if (!r.ok) throw new Error(v.message ?? 'The server had a problem.'); return v; }
const answer = yes => async () => { try { await api('answer', { ticket, yes }); end(yes ? 'You are signed in' : 'Refused', yes ? 'Go back to PDFBrick. You can close this page.' : 'Nobody was signed in. You can close this page.'); } catch (e) { end('This did not work', e.message); } };
try {
  if (!ticket) throw new Error('Start the sign-in in PDFBrick.');
  const a = await api('asked', { ticket });
  main.replaceChildren(el('section', { className: 'card signin' }, el('h1', {}, 'Sign in to PDFBrick?'), el('p', {}, `As ${a.name}, on ${a.label}.`), el('p', {}, 'PDFBrick shows this code now:'), el('p', { className: 'code' }, a.code),
    el('p', { className: 'soft' }, 'If you did not just start this in PDFBrick yourself, or the code is another one, choose No.'), el('button', { className: 'go', onclick: answer(true) }, 'Yes, the code is the same'), el('button', { onclick: answer(false) }, 'No')));
} catch (e) { end('This did not work', e.message); }
