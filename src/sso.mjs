/* Signing in with a company account: OpenID Connect with a code and PKCE, which Microsoft Entra ID, Keycloak and most
   others speak. Only the server talks to the provider. A person is known by the provider's own number for them (issuer and
   "sub"), never by an e-mail address: those can be changed, and some providers do not check them.
   PDFBrick itself signs in through the person's own browser: it shows a short code, the person signs in there and says
   yes to the same code, and PDFBrick, which has been asking, gets the session. */
import { constants, createHash, createPublicKey, randomBytes, randomInt, timingSafeEqual, verify } from 'node:crypto';
import { Refused } from './store.mjs';

const TEN = 600_000, ONE = 60_000, MOST = 20_000, EACH = 200;
const rand = () => randomBytes(32).toString('base64url'), same = (a, b) => { const [x, y] = [a, b].map(v => createHash('sha256').update(String(v)).digest()); return timingSafeEqual(x, y); };
const failed = (message = 'The company sign-in did not work. Try again.') => new Refused(401, 'sso-failed', message);

/** Settings from the environment, or null when it is not used. Throws when they cannot be right. */
export function ssoSettings(env) {
  const { RIGHTS_SSO_ISSUER: issuer, RIGHTS_SSO_CLIENT: client, RIGHTS_SSO_SECRET: secret, RIGHTS_SSO_NAME: name = 'your company account', RIGHTS_SSO_NEW = 'reader', RIGHTS_URL } = env;
  if (!issuer) return null;
  const local = u => u.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
  const address = (v, what) => { let u; try { u = new URL(v); } catch { throw new Error(`${what} is not an address.`); } if (u.protocol !== 'https:' && !local(u)) throw new Error(`${what} needs https.`); return u; };
  address(issuer, 'RIGHTS_SSO_ISSUER');
  if (/\/(common|organizations|consumers)\//.test(issuer)) throw new Error('RIGHTS_SSO_ISSUER must name your own tenant. With "common", anyone with any Microsoft account could sign in.');
  if (!client) throw new Error('RIGHTS_SSO_CLIENT is missing.');
  if (!RIGHTS_URL) throw new Error('RIGHTS_URL is missing: the address people open, such as https://rights.example.com.');
  if (!['reader', 'no'].includes(RIGHTS_SSO_NEW)) throw new Error('RIGHTS_SSO_NEW is "reader" or "no".');
  return { issuer, client, secret, name: name.slice(0, 60), grow: RIGHTS_SSO_NEW === 'reader', origin: address(RIGHTS_URL, 'RIGHTS_URL').origin };
}

export function sso(store, { issuer, client, secret, name, grow, origin }, now = () => Date.now()) {
  /** Things that are waited for: each has an end and is used once. One address holds `EACH` at most, and its own oldest makes
   *  room; when there are too many altogether the oldest goes, so nobody can keep everyone else out by starting many. */
  const waiting = ms => { const m = new Map(); return {
    put(k, v, from = null) {
      let first, n = 0;
      for (const [x, y] of m) if (y.end <= now()) m.delete(x); else if (from !== null && y.from === from) { first ??= x; n++; }
      if (n >= EACH) m.delete(first);
      if (m.size >= MOST) m.delete(m.keys().next().value);
      m.set(k, { v, from, end: now() + ms });
    },
    see(k) { const x = m.get(k); return x && x.end > now() ? x.v : undefined; },
    take(k) { const v = this.see(k); m.delete(k); return v; },
  }; };
  const trips = waiting(TEN), tickets = waiting(ONE * 5), apps = waiting(TEN);
  const back = `${origin}/sso/back`, cookie = origin.startsWith('https:') ? '__Host-rights-sso' : 'rights-sso';
  const get = async (url, init) => { const r = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(10_000), ...init }); if (!r.ok) throw new Error(`${new URL(url).pathname} answered ${r.status}`); return r.json(); };

  let found = null, keys = null;
  async function provider() {
    if (found && found.at + 3_600_000 > now()) return found.v;
    const v = await get(`${issuer.replace(/\/$/, '')}/.well-known/openid-configuration`);
    if (v.issuer !== issuer) throw new Error(`the provider calls itself ${v.issuer}, not ${issuer}`);
    const safe = u => typeof u === 'string' && (u.startsWith('https://') || new URL(issuer).protocol === 'http:');
    if (![v.authorization_endpoint, v.token_endpoint, v.jwks_uri].every(safe)) throw new Error('the provider gave an address without https');
    found = { at: now(), v }; return v;
  }
  async function keyFor(kid, uri) {
    const pick = () => keys?.list.filter(k => (k.use ?? 'sig') === 'sig' && (kid === undefined || k.kid === kid)) ?? [];
    /* (a key not seen before: the provider may have changed its keys, asked at most once a minute) */
    if (!keys || keys.at + 86_400_000 < now() || (!pick().length && keys.at + ONE < now())) keys = { at: now(), list: (await get(uri)).keys ?? [] };
    const all = pick(); if (all.length !== 1) throw new Error('no key for this signature'); return createPublicKey({ key: all[0], format: 'jwk' });
  }
  const ALG = { RS256: {}, PS256: { padding: constants.RSA_PKCS1_PSS_PADDING, saltLength: constants.RSA_PSS_SALTLEN_DIGEST }, ES256: { dsaEncoding: 'ieee-p1363' } };
  /** What the provider says about the person, after every check the standard asks for. */
  async function claims(token, nonce, p) {
    const [h, b, s, more] = String(token).split('.'), part = x => JSON.parse(Buffer.from(x, 'base64url').toString('utf8')), head = part(h), at = now() / 1000;
    if (more !== undefined || !Object.hasOwn(ALG, head.alg)) throw new Error('an unknown kind of signature');
    const key = await keyFor(head.kid, p.jwks_uri);
    if ((head.alg === 'ES256') !== (key.asymmetricKeyType === 'ec')) throw new Error('the key is not for this signature');
    if (!verify('sha256', Buffer.from(`${h}.${b}`), { key, ...ALG[head.alg] }, Buffer.from(s, 'base64url'))) throw new Error('a wrong signature');
    const c = part(b), aud = [c.aud].flat();
    if (c.iss !== issuer) throw new Error('another issuer');
    if (!aud.includes(client) || (aud.length > 1 && c.azp !== client) || (c.azp !== undefined && c.azp !== client)) throw new Error('made for another program');
    if (!(c.exp > at - 60) || !(c.iat < at + 300)) throw new Error('out of date');
    if (typeof c.nonce !== 'string' || !same(c.nonce, nonce)) throw new Error('an answer to another question');
    if (typeof c.sub !== 'string' || !c.sub || c.sub.length > 255) throw new Error('no person in it');
    return c;
  }

  /** Whether this is the browser that began the sign-in. */
  const began = (x, cookies) => { const mine = new RegExp(`(?:^|;\\s*)${cookie}=([\\w-]{43})(?:;|$)`).exec(cookies ?? '')?.[1]; return !!mine && same(mine, x.browser); };

  return {
    name,
    /** Sends the browser to the provider. `to`: the page to come back to, or the PDFBrick that waits. */
    async start({ to, app, join }, from) {
      if (join !== undefined && !store.joinable(join)) throw new Refused(403, 'join-over', 'This link was used already or is too old. Ask for a new one.');
      if (app !== undefined && !apps.see(app)) throw failed('This sign-in has run out. Start it again in PDFBrick.');
      let p; try { p = await provider(); } catch (e) { console.error('[rights] company sign-in:', e.message); throw new Refused(502, 'sso-down', 'The company sign-in does not answer. Try again later.'); }
      const state = rand(), nonce = rand(), proof = rand(), browser = rand();
      trips.put(state, { nonce, proof, browser, app, join, to: to === 'view' ? '/view' : '/' }, from);
      const u = new URL(p.authorization_endpoint);
      for (const [k, v] of Object.entries({ response_type: 'code', client_id: client, redirect_uri: back, scope: 'openid profile', state, nonce, code_challenge: createHash('sha256').update(proof).digest('base64url'), code_challenge_method: 'S256' })) u.searchParams.set(k, v);
      return { location: u.href, cookie: `${cookie}=${browser}; Path=/; HttpOnly; SameSite=Lax; Max-Age=600${origin.startsWith('https:') ? '; Secure' : ''}` };
    },
    /** The provider sent the browser back: who it is, as a ticket the page changes for a session. */
    async back(query, cookies) {
      const trip = trips.take(query.get('state') ?? '');
      try { return await this.arrived(trip, query, cookies); } catch (e) { if (e instanceof Refused && trip && !trip.app) e.to = trip.to; throw e; }
    },
    async arrived(trip, query, cookies) {
      /* (only the browser that began it can end it, so nobody can be signed in as somebody else by a link) */
      if (!trip || !began(trip, cookies)) throw failed('This sign-in has run out or began in another browser. Start again.');
      const code = query.get('code'); if (!code) throw failed('The company sign-in was not finished.');
      let c;
      try {
        const p = await provider(), form = new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: back, client_id: client, code_verifier: trip.proof, ...(secret && { client_secret: secret }) });
        c = await claims((await get(p.token_endpoint, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' }, body: form })).id_token, trip.nonce, p);
      } catch (e) { console.error('[rights] company sign-in refused:', e.message); throw failed(); }
      const sub = `${issuer} ${c.sub}`, user = trip.join !== undefined ? store.ssoJoin(sub, trip.join) : await store.ssoUser(sub, [c.preferred_username, c.name], grow), ticket = rand();
      tickets.put(ticket, { user, app: trip.app, browser: trip.browser });
      return `${trip.app ? '/sso' : trip.to}#ticket=${ticket}`;
    },
    /** The link that joins an account here to the company account of whoever signs in with it. */
    joinUrl: code => `${origin}/sso/start?join=${code}`,
    /** A page changes its ticket for a session: only in the browser that signed in, so a ticket sent as a link is of no use. */
    finish(ticket, cookies) { const x = tickets.see(String(ticket)); if (!x || x.app || !began(x, cookies)) throw failed('This sign-in has run out. Start again.'); tickets.take(String(ticket)); return store.ssoSession(x.user); },

    /** PDFBrick asks to sign in: a secret it keeps, the address to open, and the code the person compares. */
    app(label, from) {
      const L = '23456789ABCDEFGHJKMNPQRSTUVWXYZ', id = rand(), ask = rand(), code = Array.from({ length: 8 }, () => L[randomInt(L.length)]).join('').replace(/^(.{4})/, '$1-');
      apps.put(id, { ask, code, label: String(label ?? '').replace(/[\p{Cc}\p{Cf}]/gu, '').trim().slice(0, 60) || 'a computer', user: null, off: false }, from);
      return { id, ask, code, url: `${origin}/sso/start?app=${id}` };
    },
    /** What the page shows before the person says yes. */
    asked(ticket, cookies) { const x = tickets.see(String(ticket)), a = x?.app && apps.see(x.app); if (!a || !began(x, cookies)) throw failed('This sign-in has run out. Start it again in PDFBrick.'); return { code: a.code, label: a.label, name: x.user.name }; },
    answer(ticket, yes, cookies) { this.asked(ticket, cookies); const x = tickets.take(String(ticket)), a = apps.see(x.app); if (yes === true) a.user = x.user; else a.off = true; },
    /** PDFBrick asks whether the person has said yes. */
    wait(id, ask) {
      const a = apps.see(String(id)); if (!a || !same(a.ask, ask)) throw failed('This sign-in has run out. Start again.');
      if (a.off) { apps.take(String(id)); throw failed('The sign-in was refused in the browser.'); }
      if (!a.user) return { waiting: true };
      apps.take(String(id)); return store.ssoSession(a.user);
    },
  };
}
