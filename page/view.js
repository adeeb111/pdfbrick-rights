/* Reading a protected document in the browser, without installing anything. The person picks the file they were sent, or
   gets the locked one that is kept on the server (parts/files.js), by their name or with a link. Either way it is opened on
   their own device with the key the server gives, after asking who they are; a file picked here is never sent. Pages are
   drawn as pictures: there is no copying, printing or saving here. (Like any screen, it can still be photographed.) */
import { sealedIn, unseal } from '/sealed.js';
import { saidInAddress } from '/said.js';
import { signInForm } from '/code.js';
import { sized } from '/parts/files.js';
import { ownLine, standing } from '/parts/requests.js';
import { $, btn, el, empty, go, howToRead, ico, say } from '/ui.js';
const main = $('main');
let token = sessionStorage.getItem('rights'), open = null, turn = 0, zoom = 1, pdfium = null;
/* files that were refused, to try again in this tab */
const files = new Map();

class Refused extends Error { constructor(status, code, message, why) { super(message); this.status = status; this.code = code; this.why = why; } }
async function api(path, body, method = 'POST') {
  let r;
  try { r = await fetch(`/api/${path}`, { method, signal: AbortSignal.timeout(15_000), headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) }, body: method === 'GET' ? undefined : JSON.stringify(body ?? {}) }); }
  catch { throw new Refused(0, 'unreachable', 'The server does not answer.'); }
  const v = await r.json().catch(() => ({}));
  if (!r.ok) throw new Refused(r.status, v.code ?? 'server', v.message ?? 'The server had a problem.', v.why);
  return v;
}
/** This browser's own number, so a lost one can be shut out like any device. */
function device() {
  let id = localStorage.getItem('rights.device');
  if (!/^[\w-]{16,64}$/.test(id ?? '')) { id = [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, '0')).join(''); localStorage.setItem('rights.device', id); }
  return { id, label: `Browser on ${navigator.userAgentData?.platform || navigator.platform || 'a device'}` };
}
async function engine() {
  if (pdfium) return pdfium;
  const [{ init }, wasm] = await Promise.all([import('/pdfium/index.browser.js'), fetch('/pdfium/pdfium.wasm').then(r => { if (!r.ok) throw new Error('The reader could not be loaded.'); return r.arrayBuffer(); })]);
  const p = await init({ wasmBinary: wasm }); p.PDFiumExt_Init();
  return pdfium = p;
}

function closeDoc(why = '') {
  if (open) {
    clearTimeout(open.timer); open.eye.disconnect();
    const { p, doc, form, info, at } = open; open = null;
    p.PDFiumExt_ExitFormFillEnvironment(form); p.PDFiumExt_CloseFormFillInfo(info); p.FPDF_CloseDocument(doc);
    /* (the plain bytes do not stay behind in memory) */
    p.pdfium.HEAPU8.fill(0, at.start, at.end); p.pdfium.wasmExports.free(at.start);
  }
  choose(); if (why) say(why, true);
}

async function read(file) {
  /* (signing out, or another file, while this one is on its way: it is not shown any more) */
  const mine = ++turn; let s;
  say('Opening…');
  try {
    s = sealedIn(new Uint8Array(await file.arrayBuffer()));
    if (!s) return say('This is not a document protected for people with PDFBrick, or another program saved it again.', true);
    if (s.header.server !== location.origin) return say(`This document belongs to another server: ${s.header.server}. Open that address if you know it.`, true);
    if (!crypto.subtle) return say('This page needs https to open documents.', true);
    const r = await api(`docs/${s.header.doc}/open`, { device: device() }), l = JSON.parse(r.licence), p = await engine();
    if (mine !== turn) return;
    let plain; try { plain = await unseal(s, r.key); } catch { return say('The file was changed or is damaged, so it was not opened.', true); }
    if (mine !== turn) { plain.fill(0); return; }
    const start = p.pdfium.wasmExports.malloc(plain.length), end = start + plain.length;
    p.pdfium.HEAPU8.set(plain, start); plain.fill(0);
    const doc = p.FPDF_LoadMemDocument(start, end - start, '');
    if (!doc) { p.pdfium.HEAPU8.fill(0, start, end); p.pdfium.wasmExports.free(start); return say('This document cannot be shown in the browser. Open it in PDFBrick.', true); }
    const info = p.PDFiumExt_OpenFormFillInfo(), form = p.PDFiumExt_InitFormFillEnvironment(doc, info);
    open = { p, doc, form, info, at: { start, end }, l, id: l.doc, skew: l.issued - Date.now(), lastYes: Date.now(), eye: null, timer: 0, file };
    zoom = 1; files.delete(l.doc); say(''); show(); next(); question();
  } catch (e) { if (mine !== turn) return; if (e.status === 403 && REFUSED[e.code]) return refused(file, s.header.doc, e); if (e.status === 401) signedOut(); say(e instanceof Refused ? e.message : 'The document could not be opened.', true); }
}

/* ---- not allowed: what the server said, and asking for access where that can help */
const REFUSED = { 'no-access': 'lock', revoked: 'lock', expired: 'clock' }, WHY = { lockdown: 'shield', paused: 'clock', 'not-yet': 'calendar', 'used-up': 'clock', replaced: 'copy' }, LATER = ['lockdown', 'paused', 'not-yet'];
const day = ms => new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
async function refused(file, doc, e) {
  /* (without a file: it was refused before it was sent from the server) */
  const mine = ++turn, can = !LATER.includes(e.why), box = el('div', { className: 'asking' }), again = () => (file ? read(file) : fromHere(doc)); if (file) files.set(doc, file); say('');
  main.replaceChildren(el('section', { className: 'empty' }, el('span', { className: 'big' }, ico(WHY[e.why] ?? REFUSED[e.code])), el('h1', {}, 'You cannot open this now'), el('p', { className: 'soft', role: 'alert' }, e.message), box,
    el('div', { className: 'row' }, btn('back', 'Try again', again), btn('search', 'Choose another file', () => { turn++; choose(); }))));
  if (!can) return;
  const draw = ask => {
    const wait = ask?.state === 'open' || ask?.can, form = wait ? null : el('form', { onsubmit: async ev => {
      ev.preventDefault(); const b = ev.submitter, message = new FormData(ev.target).get('message').trim(); if (b) b.disabled = true;
      try { const r = await api('requests', { doc, message }); if (mine !== turn) return; draw({ state: 'open', at: Date.now(), message }); say(r.said); }
      catch (x) { if (mine !== turn) return; if (x.status === 401) signedOut(); else if (x.code === 'open-already') return again(); say(x.message, true); if (b) b.disabled = false; }
    } }, el('div', { className: 'field' }, el('label', { htmlFor: 'message' }, 'A short message, if you like'), el('textarea', { id: 'message', name: 'message', maxLength: 300, rows: 3 })), go('send', ask ? 'Ask again' : 'Ask for access'));
    box.replaceChildren(...[ask ? ownLine(ask, day) : null, form].filter(Boolean));
  };
  let last; try { last = (await api(`requests/mine?doc=${doc}`, undefined, 'GET')).asks[0]; } catch { /* (it can still be asked) */ }
  if (mine === turn) draw(last);
}
/** On the first screen: how one's own questions stand. Without an answer from the server, nothing is said. */
async function myQuestions() {
  const here = main.querySelector('.drop'); let asks; try { ({ asks } = await api('requests/mine', undefined, 'GET')); } catch { return; }
  if (!here.isConnected || !asks.length) return;
  here.after(el('section', { className: 'card' }, el('h2', {}, 'What you asked for'), asks.slice(0, 5).map(a => ownLine(a, day, files.has(a.doc) && a.state !== 'no' ? btn('back', 'Try again', () => read(files.get(a.doc))) : null)), asks.some(a => a.can) ? el('p', { className: 'soft' }, `${standing(asks.find(a => a.can))[1]}: choose the file again.`) : null));
}

/* ---- files kept on the server */
/** Gets a file while it says how far it is. It may take as long as it likes, but not stand still. */
async function getFile(path, body) {
  const stop = new AbortController(), parts = [], bar = el('progress', { max: 100, value: 0, 'aria-label': 'How much has arrived' }); let idle, n = 0; const alive = () => { clearTimeout(idle); idle = setTimeout(() => stop.abort(), 45_000); };
  noQuestion(); say(''); main.className = ''; main.replaceChildren(el('section', { className: 'empty' }, el('span', { className: 'big' }, ico('doc')), el('h1', {}, 'Getting the file'), bar)); alive();
  try {
    const r = await fetch(`/api/${path}`, { method: body ? 'POST' : 'GET', signal: stop.signal, headers: body ? { 'Content-Type': 'application/json' } : { Authorization: `Bearer ${token}` }, body: body && JSON.stringify(body) });
    if (!r.ok) { const v = await r.json().catch(() => ({})); throw new Refused(r.status, v.code ?? 'server', v.message ?? 'The server had a problem.', v.why); }
    const all = Number(r.headers.get('content-length')) || 1, from = r.body.getReader();
    for (;;) { const { done, value } = await from.read(); if (done) break; parts.push(value); n += value.length; bar.value = Math.min(100, Math.round(n / all * 100)); alive(); }
    return new File(parts, decodeURIComponent(/filename\*=UTF-8''([^;]+)/.exec(r.headers.get('content-disposition'))?.[1] ?? 'Document.pdf'), { type: 'application/pdf' });
  } catch (e) { throw e instanceof Refused ? e : new Refused(0, 'unreachable', 'The file did not arrive. Try again.'); } finally { clearTimeout(idle); }
}
/** Puts it into this device's downloads, still locked. */
function keep(file) { const a = el('a', { href: URL.createObjectURL(file), download: file.name }); document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60_000); say('Saved in your downloads, still locked.'); }
/** One of one's own documents, to read here or to save. */
async function fromHere(doc, save = false) {
  const mine = ++turn;
  try { const file = await getFile(`docs/${doc}/file`); if (mine !== turn) return; choose(); if (save) keep(file); else await read(file); }
  catch (e) { if (mine !== turn) return; if (e.status === 401) { signedOut(); return say(e.message, true); } if (e.status === 403 && REFUSED[e.code]) return refused(null, doc, e); choose(); say(e.message, true); }
}
/** On the first screen: what may be read now and has its file on the server, a part at a time. */
async function myDocs() {
  const here = main.querySelector('.drop'), ask = after => api(`files/mine${after ? `?after=${after}` : ''}`, undefined, 'GET'); let r; try { r = await ask(); } catch { return; }
  if (!here.isConnected || !r.docs.length) return;
  const row = d => el('div', { className: 'line who' }, ico('doc'), el('span', { className: 'grow' }, el('b', {}, d.title), el('small', {}, sized(d.size))), btn('read', 'Read', () => fromHere(d.id), 'go'), btn('save', 'Save', () => fromHere(d.id, true)));
  const list = el('div', {}, r.docs.map(row)), more = btn('clock', 'Older', async () => { more.disabled = true; try { r = await ask(r.docs.at(-1).id); list.append(...r.docs.map(row)); more.hidden = !r.more; } catch (x) { if (x.status === 401) signedOut(); say(x.message, true); } finally { more.disabled = false; } }); more.hidden = !r.more;
  here.before(el('section', { className: 'card' }, el('h2', {}, 'Your documents'), list, more));
}

/* a file that was saved with a link, for reading it right after signing in */
let held = null;
function saved(file) { main.replaceChildren(empty('check', 'Saved in your downloads', 'It is still locked. Open it here or in PDFBrick.', btn('read', token ? 'Read it here' : 'Sign in and read', () => { held = file; if (token) begin(); else signIn(); }, 'go'))); keep(file); }

/* ---- a link to a file. Its secret came after the # and is kept for this tab alone, so reloading and the company sign-in lose
   nothing. Only a press gets the file: a mail program that looks at the page uses nothing up */
const LINK = 'rights.link';
/* ("Sign in and read" was pressed: it opens once signed in, without a second press) */
let pressed = false;
async function linked() {
  const mine = ++turn, secret = sessionStorage.getItem(LINK), gone = () => sessionStorage.removeItem(LINK), other = () => { gone(); turn++; if (token) choose(); else signIn(); };
  const bad = e => {
    if (e.code !== 'link-over') { main.replaceChildren(empty('warn', 'This did not work', e.message, btn('back', 'Try again', linked, 'go'))); return; }
    gone(); main.replaceChildren(empty('close', 'This link does not work any more', 'Ask the person who sent it for a new one.', btn('forward', 'Go on', other)));
  };
  const get = save => async () => {
    /* (first who they are, then the file: the link may work only once) */
    if (!save && !token) { pressed = true; return signIn(); }
    const now = ++turn;
    /* (signed out meanwhile: found out before the link is used, not after) */
    if (!save) try { await api('me', undefined, 'GET'); } catch (e) { if (now !== turn) return; if (e.status === 401) signedOut(); return say(e.message, true); }
    if (now !== turn) return;
    try { const file = await getFile('files/link/get', { secret }); if (now !== turn) return; gone(); if (save) saved(file); else { choose(); await read(file); } } catch (e) { if (now === turn) bad(e); }
  };
  noQuestion(); main.className = ''; $('header').hidden = !token; for (const b of ['less', 'more', 'close']) $(`#${b}`).hidden = true; $('#title').textContent = document.title = 'Read a document'; $('#where').textContent = '';
  let v; try { v = await api('files/link/look', { secret }); } catch (e) { if (mine === turn) bad(e); return; }
  if (mine !== turn) return;
  if (pressed && token) { pressed = false; return get(false)(); }
  main.replaceChildren(empty('lock', 'Someone sent you a document', `It is locked, ${sized(v.size)}. ${token ? 'It opens if it was shared with you.' : 'To open it, sign in with the name you were given.'}`, el('div', { className: 'row' }, btn('read', token ? 'Read it here' : 'Sign in and read', get(false), 'go'), btn('save', 'Save the file', get(true))), token ? btn('search', 'Something else', other) : null));
}

/* ---- "I have read this", when the owner asks for it. Reading never waits for it */
const noQuestion = () => { $('#confirm').hidden = true; $('#confirm').replaceChildren(); };
async function question() {
  const was = open; let v; noQuestion();
  try { v = await api(`receipts/${was.id}/question`, undefined, 'GET'); } catch { return; }
  if (open !== was || !v.on || v.at) return;
  const b = btn('check', 'I have read this', async () => {
    b.disabled = true;
    try { await api(`receipts/${was.id}/confirm`, { version: v.version }); if (open !== was) return; noQuestion(); say('Thank you. It is noted with your name and the date.'); }
    catch (e) {
      if (open !== was) return; b.disabled = false;
      if (e.status === 401) { closeDoc(); signedOut(); return say('Sign in again to go on reading.', true); }
      /* (taken away meanwhile: the usual check closes it and says so; asked anew or no more: the bar is made again) */
      if (e.status === 403) return check(); if (e.status === 409) question();
      say(e.message, true);
    }
  }, 'go');
  $('#confirm').replaceChildren(el('span', {}, 'Please confirm when you have read it.'), b); $('#confirm').hidden = false;
}

/* ---- asking again while it is open, as PDFBrick does */
function next() { clearTimeout(open.timer); const left = open.l.until === null ? Infinity : open.l.until - open.skew - Date.now(); open.timer = setTimeout(check, Math.max(1000, Math.min(open.l.recheck * 1000, left + 500))); }
async function check() {
  const was = open; if (!was) return;
  try {
    const l = JSON.parse((await api(`docs/${was.id}/check`, { device: device() })).licence); if (open !== was) return;
    const mark = l.watermark !== was.l.watermark; was.l = l; was.lastYes = Date.now(); if (mark) show();
  } catch (e) {
    if (open !== was) return;
    if (e.status === 401) { closeDoc(); signedOut(); return say('Sign in again to go on reading.', true); }
    if (e.status === 403) { closeDoc(REFUSED[e.code] ? '' : e.message); if (REFUSED[e.code]) refused(was.file, was.id, e); return; }
    if (Date.now() - was.lastYes > was.l.recheck * 2000 + 30_000 || (was.l.until !== null && Date.now() + was.skew >= was.l.until)) return closeDoc('The server has not answered for a while, so the document was closed.');
  }
  next();
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && open && Date.now() - open.lastYes > open.l.recheck * 1000) check(); });

/* ---- the pages */
function sizeOf(i) { const { p, doc } = open, m = p.pdfium.wasmExports.malloc(8); p.FPDF_GetPageSizeByIndexF(doc, i, m); const s = [p.pdfium.getValue(m, 'float'), p.pdfium.getValue(m + 4, 'float')]; p.pdfium.wasmExports.free(m); return s; }
function show() {
  const n = open.p.FPDF_GetPageCount(open.doc), fit = Math.min(900, document.documentElement.clientWidth - 34);
  open.eye?.disconnect(); $('header').hidden = false; for (const b of ['less', 'more', 'close']) $(`#${b}`).hidden = false;
  $('#title').textContent = document.title = open.l.title;
  open.eye = new IntersectionObserver(seen => { for (const x of seen) if (x.isIntersecting) draw(x.target); else x.target.replaceChildren(); }, { rootMargin: '600px' });
  main.className = 'pages';
  main.replaceChildren(...Array.from({ length: n }, (_, i) => { const [w, h] = sizeOf(i), d = el('div', { className: 'page', role: 'img' }); d.setAttribute('aria-label', `Page ${i + 1} of ${n}`); d.dataset.i = i; d.style.width = `${Math.round(fit * zoom)}px`; d.style.height = `${Math.round(fit * zoom * h / (w || 1))}px`; open.eye.observe(d); return d; }));
  $('#where').textContent = `${n} ${n === 1 ? 'page' : 'pages'}`;
}
function draw(box) {
  if (!open || box.firstChild) return;
  const { p, doc, form, l } = open, i = Number(box.dataset.i), cw = parseFloat(box.style.width), ch = parseFloat(box.style.height);
  /* (at most 12 million dots a page, so a phone keeps up) */
  const k = Math.min(Math.min(2, devicePixelRatio || 1), Math.sqrt(12e6 / (cw * ch))), w = Math.max(1, Math.round(cw * k)), h = Math.max(1, Math.round(ch * k));
  const page = p.FPDF_LoadPage(doc, i); if (!page) return;
  const bmp = p.FPDFBitmap_Create(w, h, 0);
  if (!bmp) { p.FPDF_ClosePage(page); return; }
  p.FORM_OnAfterLoadPage(page, form);
  /* 1: with its comments, 16: colours in the order a canvas wants */
  p.FPDFBitmap_FillRect(bmp, 0, 0, w, h, 0xFFFFFFFF); p.FPDF_RenderPageBitmap(bmp, page, 0, 0, w, h, 0, 17); p.FPDF_FFLDraw(form, bmp, page, 0, 0, w, h, 0, 17);
  const at = p.FPDFBitmap_GetBuffer(bmp), row = p.FPDFBitmap_GetStride(bmp), out = new ImageData(w, h);
  for (let y = 0; y < h; y++) out.data.set(p.pdfium.HEAPU8.subarray(at + y * row, at + y * row + w * 4), y * w * 4);
  for (let a = 3; a < out.data.length; a += 4) out.data[a] = 255;
  p.FORM_OnBeforeClosePage(page, form); p.FPDFBitmap_Destroy(bmp); p.FPDF_ClosePage(page);
  const c = el('canvas', { width: w, height: h, oncontextmenu: e => e.preventDefault() }), g = c.getContext('2d');
  g.putImageData(out, 0, 0); if (l.watermark) mark(g, w, h, l.name);
  box.replaceChildren(c);
}
/** The reader's name and the day across the page: part of the picture, so a photo of it says whose it was. */
function mark(g, w, h, name) {
  const size = Math.max(12, Math.round(w / 32)), text = `${name}  ${new Date().toLocaleDateString()}`;
  g.save(); g.font = `600 ${size}px system-ui, sans-serif`; g.fillStyle = 'rgba(90, 90, 90, .17)'; g.translate(w / 2, h / 2); g.rotate(-Math.PI / 6);
  const step = g.measureText(text).width + size * 4, far = Math.hypot(w, h) / 2;
  for (let y = -far, odd = 0; y < far; y += size * 7, odd ^= 1) for (let x = -far - odd * step / 2; x < far; x += step) g.fillText(text, x, y);
  g.restore();
}

/* ---- signing in and choosing the file */
const signedOut = () => { turn++; files.clear(); held = null; token = null; sessionStorage.removeItem('rights'); signIn(); };
/** After signing in: the link or the document they came for, or the first screen. */
const begin = () => { const doc = wanted, file = held; wanted = held = null; if (file) { choose(); read(file); } else if (sessionStorage.getItem(LINK)) linked(); else if (doc) fromHere(doc); else choose(); };
function signIn() {
  noQuestion();
  $('header').hidden = true; main.className = '';
  /* (an account that still has to set up its phone code does that on the other page, which has the same session) */
  signInForm({ title: 'Read a document', about: org ? `${org}. Sign in with the name you were given.` : 'Sign in with the name you were given.', send: v => api('login', v), say, company, to: '/sso/start?to=view', done: v => { token = v.token; sessionStorage.setItem('rights', token); if (v.setUp) location.href = '/'; else begin(); } });
}
function choose() {
  noQuestion();
  $('header').hidden = false; for (const b of ['less', 'more', 'close']) $(`#${b}`).hidden = true;
  $('#title').textContent = document.title = 'Read a document'; $('#where').textContent = ''; main.className = '';
  const pick = el('input', { type: 'file', accept: '.pdf,application/pdf', hidden: true, onchange: () => { if (pick.files[0]) read(pick.files[0]); } });
  main.replaceChildren(el('section', { className: 'empty drop' }, el('span', { className: 'big' }, ico('doc')), el('h1', {}, 'Open the file you were sent'), el('p', { className: 'soft' }, 'Drop it here, or choose it.'), btn('search', 'Choose a file', () => pick.click(), 'go'), pick),
    howToRead());
  myDocs(); myQuestions();
}
for (const t of ['dragover', 'drop', 'dragleave']) document.addEventListener(t, e => { e.preventDefault(); document.querySelector('.drop')?.classList.toggle('over', t === 'dragover'); if (t === 'drop' && token && !open && e.dataTransfer?.files[0]) read(e.dataTransfer.files[0]); });
for (const [id, icon, text] of [['less', 'minus'], ['more', 'plus'], ['close', 'close', 'Close'], ['out', 'out', 'Sign out']]) { $(`#${id}`).replaceChildren(ico(icon), ...(text ? [el('span', {}, text)] : [])); if (text) $(`#${id}`).setAttribute('aria-label', text); }
const resize = by => { if (!open) return; const y = scrollY / document.body.scrollHeight; zoom = Math.min(3, Math.max(.5, zoom * by)); show(); scrollTo(0, y * document.body.scrollHeight); };
$('#less').addEventListener('click', () => resize(1 / 1.25)); $('#more').addEventListener('click', () => resize(1.25));
$('#close').addEventListener('click', () => { say(''); closeDoc(); });
$('#out').addEventListener('click', async () => { if (open) closeDoc(); sessionStorage.removeItem(LINK); const over = api('logout').catch(() => {}); signedOut(); say(''); await over; });
const ticket = /^#ticket=([\w-]{43})$/.exec(location.hash)?.[1];
const { sso: company, org } = await fetch('/api/about').then(r => r.json()).catch(() => ({})), said = saidInAddress();
/* (the address of a link, or of one's own document on the first page) */
function came() { const secret = /^#file=([\w-]{43})$/.exec(location.hash)?.[1], doc = /^#doc=([\w-]{36})$/.exec(location.hash)?.[1]; if (secret) { sessionStorage.setItem(LINK, secret); pressed = false; } if (doc) { wanted = doc; sessionStorage.removeItem(LINK); } if (secret || doc) history.replaceState(null, '', '/view'); return !!(secret || doc); }
let wanted = null; came();
/* (another link opened in the same tab: the page is not loaded anew) */
addEventListener('hashchange', () => { if (!came()) return; if (open) closeDoc(); turn++; if (token || sessionStorage.getItem(LINK)) begin(); });
if (ticket || said) history.replaceState(null, '', '/view');
if (said) say(said, true);
if (ticket) { try { token = (await api('sso/finish', { ticket })).token; sessionStorage.setItem('rights', token); } catch (x) { say(x.message, true); } }
if (token) begin(); else if (sessionStorage.getItem(LINK)) linked(); else signIn();
