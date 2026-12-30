/* The web side: JSON under /api, and one admin page. The session goes in the Authorization header, never in a cookie, so
   another website cannot use it; no page of another site may read an answer either (no CORS headers are sent). */
import { createServer as plain } from 'node:http';
import { createServer as secure } from 'node:https';
import { readdirSync, readFileSync } from 'node:fs';
import { PARTS, Refused } from './store.mjs';
import { vendored } from './vendored.mjs';

const TYPES = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', svg: 'image/svg+xml', wasm: 'application/wasm' };
/* (the screens of the parts, and the list of them the admin page loads) */
const PAGE_PARTS = readdirSync(new URL('../page/parts/', import.meta.url)).filter(f => f.endsWith('.js')).sort().map(f => `parts/${f}`);
const PAGE = Object.fromEntries([['/', 'index.html'], ['/view', 'view.html'], ['/sso', 'sso.html'], ...['sso.js', 'admin.js', 'commands.js', 'ask.js', 'asking.js', 'said.js', 'code.js', 'qr.js', 'ui.js', 'how.js', 'logo.svg', 'admin.css', 'view.js', 'view.css', 'sealed.js', 'pdfium/index.browser.js', 'pdfium/pdfium.wasm', ...PAGE_PARTS].map(f => [`/${f}`, f])]
  .map(([path, file]) => [path, { type: TYPES[file.split('.').pop()], body: readFileSync(new URL(`../page/${file}`, import.meta.url)),
    /* (the reader needs WebAssembly, and its engine is large and changes only with the server's version) */
    ...(path === '/view' ? { 'Content-Security-Policy': "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'" } : {}),
    ...(file.startsWith('pdfium/') ? { 'Cache-Control': 'private, max-age=86400' } : {}) }]));
PAGE['/parts.js'] = { type: TYPES.js, body: Buffer.from(`${PAGE_PARTS.map((f, i) => `import p${i} from '/${f}';`).join('\n')}\nexport default [${PAGE_PARTS.map((f, i) => `p${i}`).join(', ')}];\n`) };
export const HEADERS = {
  'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY',
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
};
export const VERSION = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
const MAX_BODY = 256 * 1024, LONGEST = 2 * 60 * 60 * 1000;

async function bodyOf(req, most = MAX_BODY) {
  if (!/^application\/json\b/i.test(req.headers['content-type'] ?? '')) throw new Refused(415, 'bad-request', 'JSON is needed.');
  const parts = []; let n = 0;
  for await (const c of req) { n += c.length; if (n > most) throw new Refused(413, 'too-big', 'That is too much at once.'); parts.push(c); }
  let v; try { v = JSON.parse(Buffer.concat(parts).toString('utf8')); } catch { throw new Refused(400, 'bad-request', 'That is not JSON.'); }
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Refused(400, 'bad-request', 'That is not what this needs.');
  return v;
}

/** Wrong passwords slow a caller down: after `most` in 15 minutes, that address has to wait. */
function guard(most, now, what = 'passwords or codes') {
  const seen = new Map(), WINDOW = 15 * 60 * 1000;
  return {
    check(k) { const s = seen.get(k); if (s && s.at + WINDOW > now() && s.n >= most) throw new Refused(429, 'wait', `Too many wrong ${what}. Wait 15 minutes and try again.`); },
    miss(k) {
      const s = seen.get(k);
      if (!s || s.at + WINDOW <= now()) seen.set(k, { at: now(), n: 1 }); else s.n++;
      if (seen.size > 10_000) for (const [x, v] of seen) if (v.at + WINDOW <= now()) seen.delete(x);
    },
    clear(k) { seen.delete(k); },
    /** The try was right after all. */
    back(k) { const s = seen.get(k); if (s && --s.n <= 0) seen.delete(k); },
  };
}

export const rightsServer = (store, set = {}) => listener(answers(store, set), set.tls);
/** What listens. Which of several stores a request is for is decided in orgs.mjs, before `answers`. */
export function listener(answer, tls) {
  const server = tls ? secure({ ...tls, minVersion: 'TLSv1.2' }, answer) : plain(answer);
  server.requestTimeout = LONGEST; server.headersTimeout = 10_000; server.maxConnections = 500;
  return server;
}
/** Answers every request for one store. `title`: the name of the organization, when there are several. */
export function answers(store, { tls, company = null, proxy = false, now = () => Date.now(), title } = {}) {
  const byName = guard(5, now), byAddress = guard(30, now), byCode = guard(10, now), byLink = guard(30, now, 'links');
  let checking = 0;
  /** Where a request comes from. Behind a proxy: the address that proxy saw and wrote last. One home or office has a whole IPv6 network, so only its first half counts. */
  const fromWhere = req => {
    const a = ((proxy && String(req.headers['x-forwarded-for'] ?? '').split(',').pop().trim()) || req.socket.remoteAddress || '').replace(/^::ffff:(?=\d+\.)/i, '').slice(0, 60);
    if (!a.includes(':')) return a;
    const [head, tail] = a.split('%')[0].split('::'), h = head ? head.split(':') : [], t = tail ? tail.split(':') : [];
    return (tail === undefined ? h : [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t]).slice(0, 4).map(x => (parseInt(x, 16) || 0).toString(16)).join(':');
  };
  const admin = me => { if (me.role !== 'admin') throw new Refused(403, 'admin-only', 'Only an admin can do this.'); };
  const author = me => { if (me.role === 'reader') throw new Refused(403, 'author-only', 'Your account can open documents, not protect them.'); };

  /** For a monitor: looked at most every 10 seconds, whoever asks how often. */
  let looked = { at: -Infinity, ok: false };
  const alive = () => { if (Math.abs(now() - looked.at) >= 10_000) { let ok = false; try { ok = store.alive(); } catch (e) { console.error('[rights] the data folder cannot be written:', e.message); } looked = { at: now(), ok }; } if (!looked.ok) throw new Refused(503, 'server', 'The server cannot write its data.'); return { ok: true }; };
  const part = req => { const s = new URL(req.url, 'http://x').searchParams; return { before: s.has('before') ? Number(s.get('before')) : undefined, changes: s.get('changes') === '1' }; };

  async function api(req, path, own) {
    const is = (method, re) => req.method === method && re.exec(path);
    if (is('GET', /^\/api\/about$/)) return { app: 'pdfbrick-rights', version: 1, signKey: store.signKey(), sso: company?.name ?? null, ...(title && { org: title }) };
    if (is('GET', /^\/api\/health$/)) return alive();
    if (company && req.method === 'POST' && path.startsWith('/api/sso/')) {
      const b = await bodyOf(req);
      if (path === '/api/sso/finish') return company.finish(b.ticket, req.headers.cookie);
      if (path === '/api/sso/app') return company.app(b.label, fromWhere(req));
      if (path === '/api/sso/wait') return company.wait(b.id, b.ask);
      if (path === '/api/sso/asked') return company.asked(b.ticket, req.headers.cookie);
      if (path === '/api/sso/answer') { company.answer(b.ticket, b.yes, req.headers.cookie); return {}; }
    }
    if (is('POST', /^\/api\/login$/)) {
      const { name, password, code } = await bodyOf(req), from = fromWhere(req), who = `${from} ${String(name).normalize('NFKC').trim().toLowerCase().slice(0, 80)}`;
      byName.check(who); byAddress.check(from);
      /* (each check takes 64 MB for a moment: only a few at a time) */
      if (checking >= 4) throw new Refused(503, 'busy', 'The server is busy. Try again in a moment.');
      checking++;
      /* (counted before the answer, so many tries sent at once are counted too) */
      byName.miss(who); byAddress.miss(from);
      try { const got = await store.login(name, password, code, byCode); byName.clear(who); byAddress.back(from); return got; }
      /* (the password was right and the code is still to come: not a wrong try) */
      catch (e) { if (e instanceof Refused && e.code === 'code-needed') { byName.back(who); byAddress.back(from); } throw e; } finally { checking--; }
    }
    if (is('POST', /^\/api\/still$/)) return store.stillGood(await bodyOf(req));
    /* (a part whose callers carry a secret of its own kind, which is no session: everything under its address ends here, so
       such a secret reaches nothing below and a session nothing in here) */
    const ours = PARTS.find(p => p.keyed && path.startsWith(p.keyed.at));
    if (ours) {
      const about = { store, part: store[ours.name], secret: /^Bearer (\S{1,200})$/.exec(req.headers.authorization ?? '')?.[1] ?? '' }, by = ours.keyed.who({ ...about, first: true }); let m;
      for (const [method, re, work, { most } = {}] of ours.keyed.routes) if ((m = is(method, re))) return await work({ store, part: about.part, me: by, m, query: new URL(req.url, 'http://x').searchParams, body: async () => { const b = await bodyOf(req, most); Object.assign(by, ours.keyed.who(about)); return b; } }) ?? {};
      throw new Refused(404, 'not-found', 'There is nothing here.');
    }
    /* (a part's own secret instead of signing in, like a link to a file: wrong ones make the address wait) */
    for (const p of PARTS) for (const [method, re, role, work, { most } = {}] of p.routes ?? []) if (role === 'link' && is(method, re)) {
      const from = fromWhere(req);
      return await work({ part: store[p.name], ...own, body: () => bodyOf(req, most), tries: { check: () => byLink.check(from), miss: () => byLink.miss(from) } }) ?? {};
    }
    const token = /^Bearer ([\w-]{43})$/.exec(req.headers.authorization ?? '')?.[1], still = () => store.session(token), me = still();
    let m;
    /* (a request can take its time to arrive: whether the person is still signed in is asked again once it is all here) */
    const body = async () => { const b = await bodyOf(req); still(); return b; };
    if (is('POST', /^\/api\/logout$/)) { store.logout(token); return {}; }
    if (is('GET', /^\/api\/me$/)) return { name: me.name, role: me.role, company: !!me.company, setUp: me.setUp };
    if (is('GET', /^\/api\/second$/)) return store.secondStep(me);
    if ((m = is('POST', /^\/api\/second\/(start|confirm|off)$/))) {
      const b = await body(), who = `own ${me.id}`; byName.check(who); byName.miss(who);
      const got = m[1] === 'start' ? await store.startSecond(me, b.password) : m[1] === 'confirm' ? store.confirmSecond(me, b.code) : store.endSecond(me, b.code);
      byName.clear(who); return got ?? {};
    }
    /* (everything else waits until the second step this server asks for is there) */
    if (me.setUp) throw new Refused(403, 'code-setup', 'This server needs a second step for signing in. Open its page in a browser, sign in and set it up.');
    if (is('GET', /^\/api\/users$/)) { admin(me); return { users: store.users() }; }
    if (is('POST', /^\/api\/users$/)) { admin(me); return store.addUser(me.name, await body(), still); }
    if ((m = is('PATCH', /^\/api\/users\/([\w-]{36})$/))) { admin(me); await store.changeUser(me, m[1], await body(), still); return {}; }
    if (company && (m = is('POST', /^\/api\/users\/([\w-]{36})\/company$/))) { admin(me); return { url: company.joinUrl(store.joinCode(me, m[1])) }; }
    if (is('GET', /^\/api\/groups$/)) { author(me); return { groups: store.groups() }; }
    if (is('POST', /^\/api\/groups$/)) { admin(me); return store.addGroup(me, (await body()).name); }
    if ((m = is('DELETE', /^\/api\/groups\/([\w-]{36})$/))) { admin(me); store.removeGroup(me, m[1]); return {}; }
    if ((m = is('POST', /^\/api\/groups\/([\w-]{36})\/members$/))) { admin(me); store.member(me, m[1], await body()); return {}; }
    if (is('GET', /^\/api\/docs$/)) { author(me); const s = new URL(req.url, 'http://x').searchParams; return store.docs(me, { after: s.get('after'), find: s.get('find'), id: s.get('id') }); }
    if (is('POST', /^\/api\/docs$/)) { author(me); return store.addDoc(me, await body()); }
    if ((m = is('PATCH', /^\/api\/docs\/([\w-]{36})$/))) { author(me); store.changeDoc(me, m[1], await body()); return {}; }
    if ((m = is('POST', /^\/api\/docs\/([\w-]{36})\/people$/))) { author(me); store.grant(me, m[1], await body()); return {}; }
    if ((m = is('POST', /^\/api\/docs\/([\w-]{36})\/revoke$/))) { author(me); store.revoke(me, m[1], await body()); return {}; }
    if ((m = is('POST', /^\/api\/docs\/([\w-]{36})\/open$/))) return store.openDoc(me, m[1], (await body()).device);
    if ((m = is('POST', /^\/api\/docs\/([\w-]{36})\/check$/))) return store.checkDoc(me, m[1], (await body()).device);
    if ((m = is('POST', /^\/api\/docs\/([\w-]{36})\/owner$/))) { store.handOver(me, m[1], (await body()).name); return {}; }
    if (is('POST', /^\/api\/password$/)) {
      const who = `own ${me.id}`; byName.check(who); byName.miss(who);
      await store.changePassword(me, await body()); byName.clear(who); return {};
    }
    if (is('GET', /^\/api\/devices$/)) return { devices: store.devices(me) };
    if ((m = is('GET', /^\/api\/users\/([\w-]{36})\/devices$/))) { admin(me); return { devices: store.devices(me, m[1]) }; }
    if (is('POST', /^\/api\/devices$/)) { store.switchDevice(me, await body()); return {}; }
    if (is('GET', /^\/api\/status$/)) { admin(me); return { ...store.status(), version: VERSION }; }
    if (is('GET', /^\/api\/week$/)) { author(me); return { days: store.week(me, Number(new URL(req.url, 'http://x').searchParams.get('from'))) }; }
    if ((m = is('GET', /^\/api\/docs\/([\w-]{36})\/log$/))) { author(me); return { log: store.log(me, m[1], part(req)) }; }
    if (is('GET', /^\/api\/log$/)) return { log: store.log(me, undefined, part(req)) };
    /* (what a part answers: its method, address, who may ask, and the work) */
    for (const p of PARTS) for (const [method, re, role, work, { most, raw } = {}] of p.routes ?? []) if ((m = is(method, re))) {
      if (role === 'admin') admin(me); else if (role === 'author') author(me); else if (role !== 'any') throw new Error(`Who may ask ${path}?`);
      return await work({ store, server: { version: VERSION, https: !!tls || proxy }, part: store[p.name], me, m, query: new URL(req.url, 'http://x').searchParams, body: async () => { const b = await bodyOf(req, most); still(); return b; }, ...(raw && { req, still, ...own }) }) ?? {};
    }
    throw new Refused(404, 'not-found', 'There is nothing here.');
  }

  const answer = async (req, res) => {
    const path = (req.url ?? '/').split('?')[0];
    const send = (status, type, body, more = {}) => { res.writeHead(status, { ...HEADERS, ...(tls && { 'Strict-Transport-Security': 'max-age=31536000' }), ...more, 'Content-Type': type, 'Content-Length': Buffer.byteLength(body) }); res.end(req.method === 'HEAD' ? undefined : body); };
    /* (a request is all here within 20 seconds; only a part that moves whole files asks for more) */
    let late = setTimeout(() => { if (!req.complete) req.destroy(); }, 20_000); res.once('close', () => clearTimeout(late));
    const own = {
      /** A file is on its way: it may take up to 2 hours, but not stand still for a minute. */
      patient() { clearTimeout(late); late = setTimeout(() => req.destroy(), LONGEST); req.setTimeout(60_000); },
      /** Begins an answer that is no JSON, with the usual headers; what comes back is written to by the part. */
      begin(type, size, more = {}) { res.writeHead(200, { ...HEADERS, ...(tls && { 'Strict-Transport-Security': 'max-age=31536000' }), ...more, 'Content-Type': type, 'Content-Length': size }); return res; },
    };
    try {
      if (path.startsWith('/api/')) { const got = await api(req, path, own); return res.headersSent ? undefined : send(200, 'application/json', JSON.stringify(got)); }
      if (company && req.method === 'GET' && (path === '/sso/start' || path === '/sso/back')) {
        const query = new URL(req.url, 'http://x').searchParams, go = (location, cookie) => { res.writeHead(303, { ...HEADERS, Location: location, ...(cookie && { 'Set-Cookie': cookie }) }); res.end(); };
        try {
          if (path === '/sso/back') return go(await company.back(query, req.headers.cookie));
          const s = await company.start({ to: query.get('to'), app: query.get('app') ?? undefined, join: query.get('join') ?? undefined }, fromWhere(req)); return go(s.location, s.cookie);
        } catch (e) { if (!(e instanceof Refused)) throw e; return go(`${e.to ?? (query.get('to') === 'view' ? '/view' : '/')}?said=${encodeURIComponent(e.code)}`); }
      }
      /* (where a password manager looks for the place to change a password) */
      if (path === '/.well-known/change-password' && req.method === 'GET') { res.writeHead(302, { ...HEADERS, Location: '/#mypassword' }); return res.end(); }
      const page = req.method === 'GET' || req.method === 'HEAD' ? PAGE[path] ?? await vendored(path, req.headers['if-none-match']) : undefined;
      if (page?.same) { res.writeHead(304, { ...HEADERS, ...page.same }); return res.end(); }
      if (!page) throw new Refused(404, 'not-found', 'There is nothing here.');
      const { type, body, ...more } = page;
      send(200, type, body, more);
    } catch (e) {
      const known = e instanceof Refused;
      /* (what broke stays in the server's own log) */
      if (!known) console.error('[rights]', e);
      /* (an answer cut off in the middle is ended, or the other side would wait for the rest) */
      if (res.headersSent) return void res.destroy();
      /* (a browser still sending a file hears a refusal only when somebody listens to the end, for a moment) */
      if (!req.complete && !req.destroyed) await new Promise(done => { const t = setTimeout(done, 3000); for (const e of ['end', 'close', 'error']) req.once(e, () => { clearTimeout(t); done(); }); req.resume(); });
      res.setHeader('Connection', 'close'); send(known ? e.status : 500, 'application/json', JSON.stringify({ code: known ? e.code : 'server', message: known ? e.message : 'The server had a problem.', ...(known && e.why && { why: e.why }), ...(known && e.about ? { about: e.about } : {}) }));
    }
  };
  store.started?.();
  return answer;
}
