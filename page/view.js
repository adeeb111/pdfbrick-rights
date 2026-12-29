/* Reading a protected document in the browser, without installing anything. The person picks the file they were sent; it is
   opened on their own device and never goes to the server, which gives only the key, after asking who they are. Pages are
   drawn as pictures: there is no copying, printing or saving here. (Like any screen, it can still be photographed.) */
import { sealedIn, unseal } from '/sealed.js';
import { saidInAddress } from '/said.js';
const $ = s => document.querySelector(s), main = $('main');
let token = sessionStorage.getItem('rights'), open = null, turn = 0, zoom = 1, pdfium = null;

function el(tag, props = {}, ...kids) { const e = document.createElement(tag); for (const [k, v] of Object.entries(props)) { if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (k in e) e[k] = v; else e.setAttribute(k, v); } e.append(...kids); return e; }
const say = (text, bad = false) => { const s = $('#said'); s.textContent = text; s.className = bad ? 'bad' : ''; s.hidden = !text; };
class Refused extends Error { constructor(status, code, message) { super(message); this.status = status; this.code = code; } }
async function api(path, body) {
  let r;
  try { r = await fetch(`/api/${path}`, { method: 'POST', signal: AbortSignal.timeout(15_000), headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) }, body: JSON.stringify(body ?? {}) }); }
  catch { throw new Refused(0, 'unreachable', 'The server does not answer.'); }
  const v = await r.json().catch(() => ({}));
  if (!r.ok) throw new Refused(r.status, v.code ?? 'server', v.message ?? 'The server had a problem.');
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
  const mine = ++turn;
  say('Opening…');
  try {
    const s = sealedIn(new Uint8Array(await file.arrayBuffer()));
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
    open = { p, doc, form, info, at: { start, end }, l, id: l.doc, skew: l.issued - Date.now(), lastYes: Date.now(), eye: null, timer: 0 };
    zoom = 1; say(''); show(); next();
  } catch (e) { if (mine !== turn) return; if (e.status === 401) signedOut(); say(e instanceof Refused ? e.message : 'The document could not be opened.', true); }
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
    if (e.status === 403) return closeDoc(e.message);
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
const signedOut = () => { turn++; token = null; sessionStorage.removeItem('rights'); signIn(); };
function signIn() {
  $('header').hidden = true; main.className = '';
  main.replaceChildren(el('form', { className: 'card signin', onsubmit: async e => {
    e.preventDefault(); const f = new FormData(e.target), b = e.submitter; if (b) b.disabled = true;
    try { token = (await api('login', { name: f.get('name'), password: f.get('password') })).token; sessionStorage.setItem('rights', token); say(''); choose(); } catch (x) { say(x.message, true); if (b) b.disabled = false; }
  } }, el('h1', {}, 'Read a document'), el('label', { htmlFor: 'n' }, 'Name'), el('input', { id: 'n', name: 'name', required: true, autocomplete: 'username' }), el('label', { htmlFor: 'p' }, 'Password'), el('input', { id: 'p', name: 'password', type: 'password', required: true, autocomplete: 'current-password' }), el('button', { className: 'go' }, 'Sign in')), company ? el('p', { className: 'signin' }, el('a', { className: 'button', href: '/sso/start?to=view' }, `Sign in with ${company}`)) : '');
}
function choose() {
  $('header').hidden = false; for (const b of ['less', 'more', 'close']) $(`#${b}`).hidden = true;
  $('#title').textContent = document.title = 'Read a document'; $('#where').textContent = ''; main.className = '';
  const pick = el('input', { type: 'file', accept: '.pdf,application/pdf', hidden: true, onchange: () => { if (pick.files[0]) read(pick.files[0]); } });
  main.replaceChildren(el('section', { className: 'drop' }, el('p', {}, 'Choose the protected PDF you were sent.'), el('button', { className: 'go', onclick: () => pick.click() }, 'Choose a file'), el('p', { className: 'soft' }, 'It is opened on this device and not sent to the server.'), pick));
}
for (const t of ['dragover', 'drop', 'dragleave']) document.addEventListener(t, e => { e.preventDefault(); document.querySelector('.drop')?.classList.toggle('over', t === 'dragover'); if (t === 'drop' && token && !open && e.dataTransfer?.files[0]) read(e.dataTransfer.files[0]); });
const resize = by => { if (!open) return; const y = scrollY / document.body.scrollHeight; zoom = Math.min(3, Math.max(.5, zoom * by)); show(); scrollTo(0, y * document.body.scrollHeight); };
$('#less').addEventListener('click', () => resize(1 / 1.25)); $('#more').addEventListener('click', () => resize(1.25));
$('#close').addEventListener('click', () => { say(''); closeDoc(); });
$('#out').addEventListener('click', async () => { if (open) closeDoc(); const over = api('logout').catch(() => {}); signedOut(); say(''); await over; });
const ticket = /^#ticket=([\w-]{43})$/.exec(location.hash)?.[1];
const company = (await fetch('/api/about').then(r => r.json()).catch(() => ({}))).sso, said = saidInAddress();
if (ticket || said) history.replaceState(null, '', '/view');
if (said) say(said, true);
if (ticket) { try { token = (await api('sso/finish', { ticket })).token; sessionStorage.setItem('rights', token); } catch (x) { say(x.message, true); } }
if (token) choose(); else signIn();
