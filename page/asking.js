/* A question that "Answers" does not understand itself: asked of MindBot in a worker (/ask.js), and what comes back is shown.
   Nothing leaves this browser for it but a command that looks something up, which is really run on the server. */
import { run } from '/commands.js';
import { how } from '/how.js';
import { next } from '/parts/terminal.js';
import { el, empty, ico, say } from '/ui.js';

const LONGEST = 30_000, HOW = /^\W*(?:how (?:do|can|to|does|is|are)|what (?:if|happens)|where|why|can i|may i|do i)\b/i;
/* (other words people use for some of them) */
const OTHER = {
  'Your document: with you': 'Where are my documents and files stored or kept? Is my file on the server? Can the server read it?', 'Passwords: on this server': 'Where are passwords kept? Can anyone read or see my password?', 'Keys: on this server': 'Where are the keys kept?',
  'The server computer restarts?': 'What happens if the server restarts, stops or crashes?', 'PC off or asleep: they wait': 'What happens when the PC or the server is off, switched off, down or asleep?', 'I forget my password?': 'What if I forget my password? I forgot my password and cannot sign in.',
  'I forget the password of a single PDF?': 'The password typed on one single PDF is lost.',
  'I have no internet?': 'Can a file be opened without internet, offline, on a plane?', 'Use the one you have': 'Which password manager can I use?',
};
/** The texts of "How it works", as they are drawn there: a title and what follows it. */
export const helpOf = parts => parts.flatMap(p => [...p.querySelectorAll('small'), ...p.querySelectorAll('p')]).flatMap(e => {
  const above = e.tagName === 'P' ? e.parentNode.querySelector('summary')?.querySelector('b') : e.parentNode.querySelector('b'), title = above?.textContent.trim(), text = e.textContent.trim();
  return title && text ? [{ id: `help/how-${title}`, title, text, to: ['how'], also: OTHER[title] ?? (e.tagName === 'P' ? `What if ${title.replace(/^The/, 'the')}` : title) }] : [];
});

/* ---- the worker: made at the first question, and let go after five minutes without one */
let worker = null, idle = 0, n = 0;
const waits = new Map(), end = () => { worker?.terminate(); worker = null; for (const f of waits.values()) f(null); waits.clear(); };
/** What MindBot makes of a question (/ask.js), or null when it is not there, too slow or broken. */
export async function mind(text, role) {
  clearTimeout(idle);
  if (!worker) { worker = new Worker('/ask.js', { type: 'module' }); worker.onmessage = ({ data }) => { waits.get(data.id)?.(data.answer); waits.delete(data.id); }; worker.onerror = end; }
  const id = ++n; let late;
  try { return await new Promise(done => { waits.set(id, done); late = setTimeout(end, LONGEST); worker.postMessage({ id, text, role, help: helpOf(how()) }); }); }
  finally { clearTimeout(late); idle = setTimeout(end, 5 * 60_000); }
}
const card = (title, ...kids) => el('section', { className: 'card' }, el('h2', {}, title), ...kids);
/** What is shown for a question, or null when there is nothing to show. A change is only put in the Terminal's line. */
export async function further(text, { api, link, move, role, half = false }, ask = mind) {
  const r = await ask(text, role); if (!r) return null;
  /* (`half`: a ready question fits in part. Then only a wish to change something, or a help text for a question about how, is better) */
  if (half && r.kind !== 'act' && !(r.kind === 'help' && HOW.test(text))) return null;
  if (r.kind === 'act') { next.line = r.line; await move('terminal'); say('Nothing is changed yet. Read the line, then press Send.'); return []; }
  if (r.kind === 'look') { const done = await run(r.line, { call: api, site: location.origin, role }); return [card('Looked up just now', el('pre', { className: 'paper term', tabIndex: 0 }, done.out), el('p', { className: 'soft' }, `From the command "${r.line}" of the Terminal.`))]; }
  if (r.kind === 'none') return [empty('search', 'Not known here', 'Try other words, or press a question below.')];
  return [card(r.title, el('p', {}, r.text), el('p', { className: 'soft' }, r.kind === 'near' ? 'From the help. It may not be what you asked.' : 'From the help, not from your documents.'), link(r.to, 'button', ico('forward'), 'Go there'))];
}
