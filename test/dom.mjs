/* Just enough of a browser to draw the screens of the parts and press what is on them, without one. It lays nothing out. */
import { readFileSync } from 'node:fs';

const page = n => readFileSync(new URL(`../page/${n}`, import.meta.url), 'utf8');
const url = n => `data:text/javascript;base64,${Buffer.from(page(n).replace(/from '\/([\w./]+)'/g, (_, f) => `from '${url(f)}'`)).toString('base64')}`;
/** A file of page/, with the files it asks for. */
export const load = n => import(url(n));

class Element {
  constructor(tag) { this.tagName = tag.toUpperCase(); Object.assign(this, { children: [], on: {}, attributes: {}, parentNode: null, className: '', hidden: false, disabled: false, required: false, readOnly: false, open: false, id: '', type: '', value: '', name: '', href: '', htmlFor: '', placeholder: '', min: '', max: '', maxLength: -1, checked: false, title: '', src: '', alt: '' }); }
  get classList() { const e = this, l = () => e.className.split(' ').filter(Boolean); return { add: c => { if (!l().includes(c)) e.className = [...l(), c].join(' '); }, remove: c => { e.className = l().filter(x => x !== c).join(' '); }, contains: c => l().includes(c) }; }
  setAttribute(k, v) { this.attributes[k] = String(v); if (k === 'class') this.className = String(v); }
  getAttribute(k) { return this.attributes[k] ?? null; }
  append(...kids) { for (const k of kids) { const n = typeof k === 'object' ? k : Object.assign(new Element('#text'), { text: String(k) }); n.parentNode = this; this.children.push(n); } if (this.tagName === 'SELECT' && this.value === '') this.value = String(this.children[0]?.value ?? ''); }
  replaceChildren(...kids) { for (const k of this.children) k.parentNode = null; this.children = []; this.append(...kids); }
  replaceWith(e) { const p = this.parentNode; p.children[p.children.indexOf(this)] = e; e.parentNode = p; this.parentNode = null; }
  remove() { if (this.parentNode) { this.parentNode.children = this.parentNode.children.filter(c => c !== this); this.parentNode = null; } }
  get lastChild() { return this.children.at(-1); }
  get isConnected() { let e = this; while (e.parentNode) e = e.parentNode; return e === document.body; }
  set innerHTML(v) { this.children = []; } get innerHTML() { return ''; }
  get textContent() { return this.text ?? this.children.map(c => c.textContent).join(' '); } set textContent(v) { if (this.tagName === '#TEXT') this.text = String(v); else this.replaceChildren(String(v)); }
  get all() { return this.children.flatMap(c => [c, ...c.all]); }
  querySelectorAll(s) { const [, tag, checked, value] = /^(\w+)(:checked)?(?:\[value="(.*)"\])?$/.exec(s); return this.all.filter(e => e.tagName === tag.toUpperCase() && (!checked || e.checked) && (value === undefined || e.value === value)); }
  querySelector(s) { return this.querySelectorAll(s)[0] ?? null; }
  focus() {}
  addEventListener(k, f) { (this.on[k] ??= []).push(f); }
  /* (every question is answered with yes) */
  showModal() { this.returnValue = 'yes'; return this.fire('close'); }
  /* (an event goes up to what is around it, and waits here until the work is done) */
  async fire(type, more = {}) { let e = this; const event = { type, target: this, preventDefault() {}, ...more }; while (e) { for (const f of e.on[type] ?? []) { event.currentTarget = e; await f(event); } e = e.parentNode; } }
  async click() {
    if (this.disabled) return;
    if (this.type === 'checkbox') { this.checked = !this.checked; return this.fire('change'); }
    if (this.type === 'radio') { let top = this; while (top.parentNode) top = top.parentNode; for (const r of top.querySelectorAll('input')) if (r.name === this.name && r.type === 'radio') r.checked = r === this; return this.fire('change'); }
    await this.fire('click');
  }
}
/** A page to draw on. `press`, `tick`, `type` and `text` do what a person would; `said` is every message. */
export function browser(origin = 'https://rights.example') {
  const heard = {}, printed = [], body = new Element('body'), message = Object.assign(new Element('p'), { id: 'said' }), main = new Element('main'); body.append(message, main);
  const set = (k, value) => Object.defineProperty(globalThis, k, { value, configurable: true, writable: true });
  set('document', { body, createElement: t => new Element(t), createElementNS: (_, t) => new Element(t), querySelector: s => (s === '#said' ? message : main) });
  set('location', Object.assign(new URL(origin), {})); set('scrollTo', () => {}); set('addEventListener', (k, f) => { (heard[k] ??= []).push(f); }); set('removeEventListener', (k, f) => { heard[k] = (heard[k] ?? []).filter(x => x !== f); });
  const all = () => main.all, seen = e => { while (e) { if (e.hidden) return false; e = e.parentNode; } return true; }, words = e => e.textContent.replace(/\s+/g, ' ').trim();
  set('print', () => { printed.push(all().filter(e => e.className.split(' ').includes('sheet')).map(words).join(' ')); for (const f of heard.afterprint ?? []) f(); });
  const find = (what, ok) => { const e = all().find(x => ok(x) && seen(x)); if (!e) throw new Error(`Not on the screen: ${what}. There is: ${words(main).slice(0, 600)}`); return e; };
  return {
    main, message, printed, heard, all, words,
    show: kids => main.replaceChildren(...kids.filter(Boolean)),
    text: () => all().filter(e => e.tagName === '#TEXT' && seen(e)).map(e => e.text).join(' ').replace(/\s+/g, ' '),
    has: t => all().some(e => ['BUTTON', 'LABEL', 'A'].includes(e.tagName) && seen(e) && words(e).includes(t)),
    async press(t) { const b = find(t, e => ['BUTTON', 'A'].includes(e.tagName) && words(e).startsWith(t)); if (b.type !== 'button' && b.tagName === 'BUTTON') { let f = b; while (f && f.tagName !== 'FORM') f = f.parentNode; return f.fire('submit', { submitter: b }); } await b.click(); },
    async tick(t) { const l = find(t, e => e.tagName === 'LABEL' && words(e).startsWith(t)); await l.querySelector('input').click(); },
    async type(label, v, event = 'input') { const e = find(label, x => ['INPUT', 'TEXTAREA', 'SELECT'].includes(x.tagName) && (x.id === label || x.name === label || x.attributes['aria-label'] === label)); e.value = v; await e.fire(event); },
  };
}
/** Every picture a file names is drawn, and it writes no style or script into the page. */
export function wrongIn(file) {
  const ui = page('ui.js'), src = page(file), D = new Set([...ui.slice(ui.indexOf('const D'), ui.indexOf('export function ico')).matchAll(/(\w+): '</g)].map(m => m[1]));
  const named = [...src.matchAll(/(?<![.\w])(?:ico|btn|go|line|toggle|empty|sure|tag|field|told|turned|row|part)\('(\w+)'/g), ...src.matchAll(/\[\['(\w+)', '[A-Z]/g), ...src.matchAll(/\['\w*', '(\w+)', '[A-Z]/g)].map(m => m[1]);
  return [...named.filter(n => !D.has(n)), ...(/ style=|innerHTML|[\u2013\u2014]/.test(src) ? ['style, innerHTML or a long dash'] : [])];
}
/** What the admin page shares with the parts, enough to draw them. `api` asks the real server as `me`. */
export async function shared({ api, me, screen, moved = [] }) {
  const { el, ico, say } = await load('ui.js'), link = (parts, className, ...kids) => el('a', { href: `#${parts.join('/')}`, className }, ...kids), DAY = 86_400_000;
  return {
    api, link, me: () => me, may: r => me.role === 'admin' || !r || r === me.role, count: (n, a, b) => `${n} ${n === 1 ? a : b}`, day: ms => new Date(ms).toISOString().slice(0, 10), endOf: d => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999).getTime(), DAY,
    head: (title, { about, action } = {}) => el('div', { className: 'head' }, el('h1', {}, title), about ?? null, action ?? null),
    line: (icon, title, text, target) => (Array.isArray(target) ? link(target, 'line', ico(icon), title, text) : el('button', { type: 'button', className: 'line', onclick: target }, title, text)),
    act: (work, done, then) => async e => { const f = e.currentTarget.tagName === 'FORM' ? e.currentTarget : null; try { if (await work(f && { get: n => f.all.find(x => x.name === n)?.value ?? null }, f) === false) return; moved.push(then); if (done) screen.message.replaceChildren(done); } catch (x) { screen.message.replaceChildren(x.message); } },
    RIGHTS: [['print', 'Print'], ['copy', 'Copy text'], ['fill', 'Fill in forms'], ['annotate', 'Comment'], ['edit', 'Edit'], ['assemble', 'Move pages'], ['ai', 'Use AI on it']], NAMES: { print: 'Print', copy: 'Copy text', fill: 'Fill in forms', annotate: 'Comment', edit: 'Edit', assemble: 'Move pages', ai: 'Use AI on it' }, OFFLINE: [[0, 'No'], [1, '1 hour'], [24, '1 day'], [168, '7 days'], [720, '30 days']],
  };
}
