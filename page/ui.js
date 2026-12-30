/* What every page is made of: elements, PDFBrick's icons, people as round pictures, messages and questions. Every name and
   title is put in as text, never as HTML; only the fixed drawings below are. */
export const $ = s => document.querySelector(s);
export function el(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) { if (v === undefined) continue; if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (k in e && k !== 'list') e[k] = v; else e.setAttribute(k, v); }
  e.append(...kids.flat().filter(k => k !== null && k !== undefined && k !== false));
  return e;
}
/* one family, as in PDFBrick: 24 squares, round ends */
const D = {
  home: '<path d="M4 11 12 4l8 7v9h-5v-6H9v6H4z"/>', doc: '<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4M9 12h6M9 16h6"/>', people: '<circle cx="9" cy="8" r="3.5"/><path d="M3 20c0-4 2.5-6 6-6s6 2 6 6"/><path d="M16 5a3.5 3.5 0 0 1 0 6.5M18 14.5c2 .8 3 2.7 3 5.5"/>',
  person: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4.5 3-7 8-7s8 2.5 8 7"/>', group: '<circle cx="12" cy="7" r="3"/><circle cx="5.5" cy="10" r="2.5"/><circle cx="18.5" cy="10" r="2.5"/><path d="M7 20c0-4 1.8-6 5-6s5 2 5 6M2 18c0-2.5 1.2-4 3.5-4M22 18c0-2.5-1.2-4-3.5-4"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/>', lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3M12 15v2"/>', unlock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 7.7-1.5M12 15v2"/>',
  read: '<path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>', hide: '<path d="M4 4l16 16M9.5 6.3A11 11 0 0 1 12 6c6.5 0 10 6 10 6a17 17 0 0 1-3 3.5M6 8a16 16 0 0 0-4 4s3.5 6 10 6a10 10 0 0 0 4-.8"/>',
  print: '<path d="M7 8V3h10v5"/><rect x="3" y="8" width="18" height="9" rx="2"/><path d="M7 14h10v7H7z"/>', copy: '<rect x="8" y="8" width="12" height="13" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h2"/>', edit: '<path d="M4 20l1-4L16.5 4.5l3 3L8 19z"/><path d="M14 7l3 3"/>',
  annotate: '<path d="M4 5h16v11H11l-4 4v-4H4z"/><path d="M8 9h8M8 12h5"/>', fill: '<rect x="3" y="5" width="18" height="5" rx="1"/><rect x="3" y="14" width="18" height="5" rx="1"/><path d="M6 7.5h5M7 15.5v2"/>', assemble: '<path d="M4 4h9v12H4z"/><path d="M16 8h4v12h-9v-1"/>',
  ai: '<path d="M11 4l1.8 5.2L18 11l-5.2 1.8L11 18l-1.8-5.2L4 11l5.2-1.8z"/><path d="M19 16v4M17 18h4"/>', help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.3-1 .8-1 1.7M12 16.5v.1"/>', minus: '<path d="M5 12h14"/>', plus: '<path d="M12 5v14M5 12h14"/>', check: '<path d="m5 12 5 5 9-10"/>', close: '<path d="M6 6l12 12M18 6 6 18"/>', back: '<path d="m15 18-6-6 6-6"/>', forward: '<path d="m9 18 6-6-6-6"/>', out: '<path d="M14 4H5v16h9M10 12h11M17 8l4 4-4 4"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>', key: '<circle cx="8" cy="15" r="4.5"/><path d="M11.5 12 20 3.5M16 7.5l3 3"/>', phone: '<rect x="7" y="2.5" width="10" height="19" rx="2"/><path d="M11 18.5h2"/>', terminal: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="m7 9 3 3-3 3M13 15h4"/>', computer: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M9 20h6M12 16v4"/>',
  web: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3 3.5 6 3.5 9s-.5 6-3.5 9c-3-3-3.5-6-3.5-9S9 6 12 3z"/>', save: '<ellipse cx="12" cy="6" rx="7" ry="3"/><path d="M5 6v12c0 1.7 3.1 3 7 3s7-1.3 7-3V6M5 12c0 1.7 3.1 3 7 3s7-1.3 7-3"/>', warn: '<path d="M12 4 2.5 20h19z"/><path d="M12 10v4M12 17v.1"/>',
  send: '<path d="M3 11 21 3l-7 18-3-7z"/><path d="M11 14 21 3"/>', calendar: '<rect x="4" y="5" width="16" height="16" rx="2"/><path d="M4 10h16M8 3v4M16 3v4"/>', forever: '<path d="M12 12c-2-3-3.5-4-5.5-4a4 4 0 0 0 0 8c2 0 3.5-1 5.5-4s3.5-4 5.5-4a4 4 0 0 1 0 8c-2 0-3.5-1-5.5-4z"/>', offline: '<path d="M3 9a14 14 0 0 1 4-2.5M21 9a14 14 0 0 0-9-3M6.5 13a8 8 0 0 1 3-1.7M17.5 13l-1.5-1M10 17a3 3 0 0 1 4 0M4 4l16 16"/>',
  name: '<path d="M6 3h8l4 4v14H6z"/><path d="M8.5 17l7-7M8.5 12.5l3-3M12.5 18l3-3"/>', trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>', power: '<path d="M12 3v9M6.5 7a8 8 0 1 0 11 0"/>', shield: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9.5C7.5 20 4 17 4 12V6z"/><path d="m8.5 12 2.5 2.5 4.5-5"/>', company: '<path d="M4 21V5h9v16M13 10h7v11M2 21h20M7 9h3M7 13h3M7 17h3M16 14h1M16 17h1"/>', settings: '<path d="M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1"/><circle cx="15" cy="6" r="2"/><circle cx="9" cy="12" r="2"/><circle cx="17" cy="18" r="2"/>',
};
export function ico(name) { const s = document.createElement('span'); s.className = 'i'; s.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${D[name] ?? D.doc}</svg>`; return s; }
/** A button with its picture. */
export const btn = (icon, text, onclick, kind = '') => el('button', { type: 'button', className: kind, onclick }, ico(icon), el('span', {}, text));
export const go = (icon, text) => el('button', { className: 'go' }, ico(icon), el('span', {}, text));

/** A person as a round picture with their first letters; a group has its own picture. */
export function face(name, group = false) {
  const w = name.trim().split(/[\s._@-]+/).filter(Boolean), letters = [w[0], w.length > 1 ? w.at(-1) : ''].map(x => [...(x ?? '')][0] ?? '').join('').toUpperCase();
  return el('span', { className: `face${group ? ' many' : ''}`, 'aria-hidden': 'true' }, group ? ico('group') : letters || '?');
}
export const faces = list => el('span', { className: 'faces', 'aria-hidden': 'true' }, list.slice(0, 4).map(p => face(p.name, p.group)), list.length > 4 ? el('span', { className: 'face more' }, `+${list.length - 4}`) : null);

let gone = 0;
/** Said at the foot of the page. Good news goes away by itself; a problem stays until it is closed or something else is said. */
export function say(text, bad = false) {
  const s = $('#said'); clearTimeout(gone); s.className = bad ? 'bad' : ''; s.hidden = !text; if (!text) { s.replaceChildren(); return; }
  s.replaceChildren(ico(bad ? 'warn' : 'check'), el('span', { className: 'grow' }, text), el('button', { type: 'button', 'aria-label': 'Close this message', onclick: () => say('') }, ico('close')));
  if (!bad) gone = setTimeout(() => say(''), 6000);
}
/** Asks before something that matters: true for yes. `more`: what it would do, shown above the buttons. */
export const sure = (icon, title, text, yes, more = []) => new Promise(done => {
  const d = el('dialog', { 'aria-label': title, onclose: () => { d.remove(); done(d.returnValue === 'yes'); } }, el('form', { method: 'dialog' }, el('span', { className: 'big' }, ico(icon)), el('h2', {}, title), text ? el('p', { className: 'soft' }, text) : null, ...more,
    el('div', { className: 'two' }, el('button', { value: 'no', autofocus: true }, 'Cancel'), el('button', { className: 'go', value: 'yes' }, yes))));
  document.body.append(d); d.showModal();
});
/** Seven days as bars, today last; each says its own number, so nothing has to be pointed at. */
export function week(days, names) {
  const top = Math.max(...days, 1), s = el('span', { className: 'week', role: 'img', 'aria-label': days.map((n, i) => `${names[i]}: ${n}`).join(', ') });
  s.innerHTML = `<svg viewBox="0 0 224 92" preserveAspectRatio="xMinYMid">${days.map((n, i) => { const x = i * 32 + 4, h = n ? Math.max(6, Math.round(n / top * 54)) : 3; return `<rect${n ? '' : ' class="none"'} x="${x}" y="${72 - h}" width="24" height="${h}" rx="${n ? 4 : 1.5}"/>${n ? `<text class="n" x="${x + 12}" y="${66 - h}">${Number(n)}</text>` : ''}`; }).join('')}</svg>`;
  /* (names of days come from this computer's language: text, never HTML) */
  names.forEach((name, i) => { const t = document.createElementNS('http://www.w3.org/2000/svg', 'text'); t.setAttribute('x', i * 32 + 16); t.setAttribute('y', 89); t.textContent = name; s.firstChild.append(t); });
  return s;
}
/** A field with its name above it and a picture in it; a password can be looked at. */
export function field(icon, label, props) {
  const id = props.id ?? `f-${props.name}`, input = el('input', { ...props, id });
  const eye = props.type === 'password' ? el('button', { type: 'button', className: 'eye', 'aria-label': 'Show the password', onclick: () => { const on = input.type === 'password'; input.type = on ? 'text' : 'password'; eye.replaceChildren(ico(on ? 'hide' : 'read')); eye.setAttribute('aria-label', on ? 'Hide the password' : 'Show the password'); } }, ico('read')) : null;
  return el('div', { className: 'field' }, el('label', { htmlFor: id }, label), el('span', { className: 'in' }, ico(icon), input, eye));
}
/** Pictures to choose from: one (radio) or several (checkbox). Each is [value, icon, name, a word more]. */
export const tiles = (name, list, { many = false, chosen = [], small = false, onchange } = {}) => el('div', { className: `tiles${small ? ' small' : ''}`, onchange }, list.map(([v, icon, l, more]) => el('label', { className: 'tile' }, el('input', { type: many ? 'checkbox' : 'radio', name, value: v, checked: chosen.includes(v) }), ico(icon), el('span', {}, el('b', {}, l), more ? el('small', {}, more) : null))));
/** What is done, step after step, as pictures. */
export const steps = list => el('ol', { className: 'steps' }, list.map(([icon, title, text]) => el('li', {}, el('span', { className: 'big' }, ico(icon)), el('b', {}, title), text ? el('small', {}, text) : null)));
/** How a protected file is read, for the reader's page and a reader's first screen. */
export const howToRead = () => steps([['doc', 'Choose the file', 'From your mail or downloads'], ['key', 'We ask for the key', 'The file stays on this device'], ['read', 'Read it here', 'Nothing to install']]);
export const empty = (icon, title, text, ...more) => el('section', { className: 'empty' }, el('span', { className: 'big' }, ico(icon)), el('h2', {}, title), text ? el('p', { className: 'soft' }, text) : null, ...more);
export const tag = (icon, text, kind = '') => el('span', { className: `tag ${kind}` }, ico(icon), text);
