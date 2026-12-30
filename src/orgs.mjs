/* Several organizations on one server, each fully apart: a data folder of its own with its own database, keys, people, log,
   settings and files. Which one a request belongs to is decided here, once, by the host name it was sent to and before
   anything else is looked at; from then on it is answered by a store that has never heard of the others.
   Off unless the file organizations.json stands in the data folder. The server that was there before can be the first of
   them and stays where it is; every other one is in places/NAME. Only commands on the server's computer change this. */
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { join, resolve } from 'node:path';
import { anyKeys, writePrivate } from './keys.mjs';
import { openStore } from './store.mjs';
import { answers, HEADERS, listener } from './server.mjs';
import { sso, ssoSettings } from './sso.mjs';
import { autoBackup, backupSettings, isDue, runBackup } from './upkeep.mjs';

const FILE = 'organizations.json', PLACES = 'places', SETTINGS = 'settings', MINUTE = 60_000, HOUR = 60 * MINUTE;
export const MOST_ORGS = 50;
const MOST_HOSTS = 10;
/** Requests of one organization at the same time, and connections of all of them: one that is flooded leaves room for the others. */
const RUNNING = 200, CONNECTIONS = 1000;

/* ---- which there are */
/* (a name is also the name of a folder: no dots, nothing that could lead elsewhere, and none that Windows keeps for itself) */
const isName = n => typeof n === 'string' && /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/.test(n) && !/^(con|prn|aux|nul|com\d|lpt\d)$/.test(n);
const cleanTitle = t => { const v = typeof t === 'string' ? t.normalize('NFKC').trim() : ''; if (!v || v.length > 60 || /[\p{Cc}\p{Cf}]/u.test(v)) throw new Error('The name people see needs 1 to 60 letters.'); return v; };
/** A host name as browsers send it: small letters, the port only when it is not the usual one. */
export function cleanHost(text) {
  const t = String(text ?? '').trim().toLowerCase(), no = new Error(`"${t.slice(0, 80)}" is not a host name. Give only the name, such as rights.example.com, without https:// and without a dot at the end. Add the port when it stands in the address, such as rights.example.com:8443.`);
  let u; try { u = new URL(`http://${t}`); } catch { throw no; }
  if (/[/\\?#@%\s]/.test(t) || u.hostname.length > 253 || u.hostname.endsWith('.') || !/^([a-z0-9_.-]+|\[[0-9a-f:.]+\])$/.test(u.hostname)) throw no;
  /* (127.1 or 2130706433 would quietly become another address) */
  if (/^[\d.]+$/.test(u.hostname) && t.replace(/:\d+$/, '') !== u.hostname) throw no;
  return u.host.replace(/:443$/, '');
}
function checked(list) {
  if (!Array.isArray(list) || list.length > MOST_ORGS) throw new Error(`One server holds ${MOST_ORGS} organizations at most.`);
  const names = new Set(), hosts = new Map();
  for (const o of list) {
    if (!isName(o?.name)) throw new Error('The short name has 1 to 40 small letters, digits and -, such as hill-school.');
    if (names.has(o.name)) throw new Error(`There is already an organization named ${o.name}.`); names.add(o.name);
    cleanTitle(o.title);
    if (!Array.isArray(o.hosts) || !o.hosts.length || o.hosts.length > MOST_HOSTS) throw new Error(`Give 1 to ${MOST_HOSTS} host names.`);
    for (const h of o.hosts) { if (cleanHost(h) !== h) throw new Error(`The host name ${h} is not written the way browsers send it: ${cleanHost(h)}.`); if (hosts.has(h)) throw new Error(`The host name ${h} belongs to ${hosts.get(h)} already.`); hosts.set(h, o.name); }
  }
  if (list.filter(o => o.first).length > 1) throw new Error('Only one organization can be the first.');
  return list.map(o => ({ name: o.name, title: o.title, hosts: o.hosts, ...(o.first === true && { first: true }), ...(o.off === true && { off: true }) }));
}
/** The organizations, or null when this server has just the one it always had. Throws rather than guess: a wrong guess would show one to the people of another. */
export function orgsOf(root) {
  let text; try { text = readFileSync(join(root, FILE), 'utf8'); } catch (e) {
    if (e.code !== 'ENOENT') throw new Error(`${resolve(root, FILE)} cannot be read: ${e.message}`);
    if (existsSync(join(root, PLACES)) && readdirSync(join(root, PLACES)).length) throw new Error(`There are organizations in ${resolve(root, PLACES)}, but ${FILE}, which says whose they are, is missing. Put it back from a copy, or add each again with add-org NAME HOST.`);
    return null;
  }
  try { const v = JSON.parse(text); if (v?.v !== 1) throw new Error('it was written by another version'); return checked(v.orgs); } catch (e) { throw new Error(`${resolve(root, FILE)} is not right: ${e.message}`); }
}
const save = (root, list) => { const to = join(root, FILE); writePrivate(`${to}.part`, JSON.stringify({ v: 1, orgs: checked(list) }, null, 2)); renameSync(`${to}.part`, to); };
export const folderOf = (root, o) => (o.first ? root : join(root, PLACES, o.name));
export function orgNamed(list, name) { const o = list.find(x => x.name === name); if (!o) throw new Error(`There is no organization ${name}. There are: ${list.map(x => x.name).join(', ')}.`); return o; }

const hostsIn = text => String(text ?? '').split(',').filter(h => h.trim()).map(cleanHost);
/* (after organizations.json was lost, add-org may name what is in places again) */
const known = root => { try { return orgsOf(root); } catch (e) { if (existsSync(join(root, FILE))) throw e; return []; } };
/** Names the server that is here already as the first of several. Nothing of it is moved or changed. */
export function firstOrg(root, name, hosts) {
  const list = known(root) ?? []; if (list.some(o => o.first)) throw new Error('The server that was here first has a name already.');
  if (!existsSync(join(root, 'rights.db'))) throw new Error(`There is no server in ${resolve(root)} yet. Use add-org.`);
  save(root, [{ name, title: name, hosts: hostsIn(hosts), first: true }, ...list]);
}
/** Adds one. `admin`: `{ name, password }` of the first admin, where `password` is asked only when all the rest is right.
 *  Without it the folder stays empty for a restore or add-admin, or what is in it already is taken as it is. */
export async function addOrg(root, name, hosts, admin) {
  const list = known(root);
  if (!list?.some(o => o.first) && existsSync(join(root, 'rights.db'))) throw new Error('There is a server here already. First say whose it is: node rights.mjs first-org NAME HOST');
  const o = { name, title: name, hosts: hostsIn(hosts) }, all = checked([...list ?? [], o]), dir = folderOf(root, o), was = existsSync(dir);
  if (admin && existsSync(join(dir, 'rights.db'))) throw new Error(`There is already data in ${resolve(dir)}. To use it, leave out the name of the admin.`);
  const password = admin && await admin.password();
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    if (admin) { const store = openStore(dir); try { await store.addUser('this computer', { name: admin.name, password, role: 'admin' }); } finally { store.close(); } }
    save(root, all);
  } catch (e) { if (!was) rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); throw e; }
  return dir;
}
/** Changes one: `off`, `hosts` or `title`. Its data is never touched. */
export function changeOrg(root, name, { off, hosts, title }) {
  const list = orgsOf(root) ?? [], o = orgNamed(list, name), was = { ...o };
  if (off !== undefined) o.off = off; if (hosts !== undefined) o.hosts = hostsIn(hosts); if (title !== undefined) o.title = cleanTitle(title);
  save(root, list); return { was, o, dir: folderOf(root, o) };
}
/** Another organization with the same signing key: a copied folder, or the backup of one put into another. Its sessions and licences would count in both. */
export function sameKeys(root, list, o, others = list) { const mine = anyKeys(folderOf(root, o))?.signing; return mine && others.find(x => x.name !== o.name && anyKeys(folderOf(root, x))?.signing === mine); }

/* ---- the settings of each */
const OWN = ['RIGHTS_URL', 'RIGHTS_SSO_ISSUER', 'RIGHTS_SSO_CLIENT', 'RIGHTS_SSO_SECRET', 'RIGHTS_SSO_NAME', 'RIGHTS_SSO_NEW', 'RIGHTS_SECOND_STEP', 'RIGHTS_BACKUP_PASSFILE', 'RIGHTS_BACKUP_KEEP'];
/** The first one goes by the environment, as it always did. Each other has the file `settings` in its folder. From the
 *  environment it takes only what concerns all, never the company sign-in: the people of one would get accounts in the other. */
export function settingsOf(root, o, env) {
  if (o.first) return env;
  const { RIGHTS_SECOND_STEP, RIGHTS_BACKUP_DIR, RIGHTS_BACKUP_PASSFILE, RIGHTS_BACKUP_KEEP } = env, out = { RIGHTS_SECOND_STEP, RIGHTS_BACKUP_DIR, RIGHTS_BACKUP_PASSFILE, RIGHTS_BACKUP_KEEP };
  let text; try { text = readFileSync(join(folderOf(root, o), SETTINGS), 'utf8'); } catch (e) { if (e.code === 'ENOENT') return out; throw e; }
  for (const l of text.split(/\r?\n/).map(x => x.trim()).filter(x => x && !x.startsWith('#'))) {
    const [, k, v] = /^(\w+)\s*=\s*(.*)$/.exec(l) ?? [];
    /* (the line itself could be a secret) */
    if (!OWN.includes(k)) throw new Error(`The file ${SETTINGS} has a line that is not known. It takes ${OWN.join(', ')}.`);
    out[k] = v.replace(/^(["'])(.*)\1$/, '$2');
  }
  return out;
}
export function secondOf(env) { const s = env.RIGHTS_SECOND_STEP || 'optional'; if (!['optional', 'admins', 'all'].includes(s)) throw new Error('RIGHTS_SECOND_STEP is "optional", "admins" or "all".'); return s; }

/* ---- backups */
/** Each has a folder of its own for them: the oldest are removed by their names, which are the same everywhere. */
export function backupOne(root, o, env, now) {
  const s = backupSettings(settingsOf(root, o, env), root); if (!s) throw new Error('Set RIGHTS_BACKUP_DIR and RIGHTS_BACKUP_PASSFILE first.');
  if (o.first) return autoBackup(root, s, now);
  /* (made only inside the backup folder that is there: a disk that is not plugged in must be noticed) */
  const to = join(s.to, o.name); if (existsSync(s.to)) mkdirSync(to, { recursive: true, mode: 0o700 });
  return autoBackup(folderOf(root, o), { ...s, to }, now);
}
/** What a look from outside needs to know, without opening a store. */
function glance(dir) {
  if (!existsSync(join(dir, 'rights.db'))) throw new Error(`There is no server in ${resolve(dir)} yet.`);
  const db = new DatabaseSync(join(dir, 'rights.db'), { readOnly: true });
  try {
    const meta = n => db.prepare('SELECT value FROM meta WHERE name = ?').get(n)?.value, last = Number(meta('backup')) || 0, problem = meta('backup-problem') || null, old = last > 0 && Number(meta('keys-made')) >= last;
    return { documents: db.prepare('SELECT count(*) AS n FROM docs').get().n, last, problem, lastBackup: () => last, status: () => ({ backupProblem: problem, backupOldKeys: old }) };
  } finally { db.close(); }
}
/** Every hour: whose backup is due, one after the other, each in a process of its own, so one that fails or hangs stops no other. */
export function dailyForAll(root, { every = HOUR, now = () => Date.now(), run = name => runBackup('--org', name) } = {}) {
  let busy = false;
  const look = async () => {
    if (busy) return; busy = true;
    try {
      for (const o of orgsOf(root) ?? []) if (!o.off) try {
        if (isDue(glance(folderOf(root, o)), now())) console.log((await run(o.name)).trim());
      } catch (e) { console.error(`[rights] automatic backup of ${o.name} failed:`, String(e.message).trim()); }
    } catch (e) { console.error('[rights] automatic backups failed:', e.message); } finally { busy = false; }
  };
  const timer = setInterval(look, every); timer.unref(); void look();
  return { look, stop: () => clearInterval(timer) };
}
/** For the command `orgs`: one line for each. */
export const listed = root => (orgsOf(root) ?? []).map(o => {
  const dir = folderOf(root, o); let is; try { const g = glance(dir); is = `${g.documents} documents, ${g.problem ? `last backup failed: ${g.problem}` : g.last ? `last backup ${new Date(g.last).toISOString().slice(0, 10)}` : 'no backup yet'}`; } catch (e) { is = `out of order: ${e.message}`; }
  return `${o.name}${o.title === o.name ? '' : ` (${o.title})`}: ${o.off ? 'switched off' : 'on'}, ${o.hosts.join(', ')}\n  ${is}\n  ${resolve(dir)}`;
});

/* ---- answering */
/** The host name a request was sent to, or null when that is not plain. Behind a proxy that says X-Forwarded-Host, what that proxy wrote last, as with addresses. */
export function askedFor(req, { https, proxy }) {
  let n = 0; for (let i = 0; i < req.rawHeaders.length; i += 2) if (req.rawHeaders[i].toLowerCase() === 'host') n++;
  if (n !== 1 || !req.url?.startsWith('/')) return null;
  const said = proxy && req.headers['x-forwarded-host'];
  return String(said ? said.split(',').pop() : req.headers.host).trim().toLowerCase().replace(https ? /:443$/ : /:80$/, '');
}
const refuse = (req, res, status, code, message) => {
  const body = JSON.stringify({ code, message });
  res.writeHead(status, { ...HEADERS, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body), Connection: 'close' }); res.end(req.method === 'HEAD' ? undefined : body); req.resume();
};

/** The server for all of them. Each is opened when it is first asked for and closed again after `idle` without a request
 *  (everything that is only in memory, such as a sign-in under way, has ended long before). */
export function several(root, { env = {}, tls, proxy = false, now = () => Date.now(), idle = HOUR, retry = MINUTE / 2, every = 2000 } = {}) {
  const https = !!tls || proxy, file = join(root, FILE), stamp = () => { try { const s = statSync(file); return `${s.mtimeMs} ${s.size} ${s.ino}`; } catch { return ''; } };
  let states = new Map(), byHost = new Map(), list = [], used = '', saidList = '', saidHost = -Infinity;

  const start = o => {
    const dir = folderOf(root, o), set = settingsOf(root, o, env), company = ssoSettings(set), second = secondOf(set);
    if (company && !o.hosts.includes(cleanHost(new URL(company.origin).host))) throw new Error('RIGHTS_URL is not one of its host names, so the company sign-in would lead elsewhere.');
    const same = sameKeys(root, list, o, list.slice(0, list.findIndex(x => x.name === o.name))); if (same) throw new Error(`It has the keys of ${same.name}: its folder is a copy, or holds the other one's backup. Give it a folder of its own.`);
    const store = openStore(dir, now, { make: false, second, org: o.name });
    try { return { store, answer: answers(store, { tls, proxy, now, title: o.title, company: company && sso(store, company, now) }) }; } catch (e) { store.close(); throw e; }
  };
  /** Opens it, or throws. One that failed is tried again after a while, so a repair needs no restart. */
  const opened = s => {
    if (s.on) return s.on;
    if (s.failed && Math.abs(now() - s.failed.at) < retry) throw new Error(s.failed.why);
    try { s.on = start(s.o); if (s.failed) console.log(`[rights] ${s.o.name} is in order again.`); s.failed = null; s.last = now(); return s.on; }
    catch (e) { if (s.failed?.why !== e.message) console.error(`[rights] ${s.o.name} is out of order, the others go on:`, e.message); s.failed = { at: now(), why: e.message }; throw e; }
  };
  const shut = s => { if (s.on && !s.running.size) { try { s.on.store.close(); } catch (e) { console.error(`[rights] ${s.o.name}:`, e.message); } s.on = null; } };
  /** Whether it works, leaving it open only if it was. */
  const works = s => { const was = !!s.on; try { return opened(s).store.alive(); } catch (e) { if (was) console.error(`[rights] ${s.o.name} cannot write its data:`, e.message); return false; } finally { if (!was) shut(s); } };
  /* (a request under way ends too: switched off means now) */
  const end = s => { s.gone = true; for (const r of s.running) r.destroy(); shut(s); };

  const take = next => {
    const was = states, fresh = []; list = next; states = new Map(); byHost = new Map();
    for (const o of next) if (!o.off) {
      let s = was.get(o.name); if (s && JSON.stringify(s.o) === JSON.stringify(o)) was.delete(o.name); else fresh.push(s = { o, on: null, failed: null, running: new Set(), last: now() });
      states.set(o.name, s); for (const h of o.hosts) byHost.set(h, s);
    }
    for (const s of was.values()) end(s);
    return fresh;
  };
  /** Each is tried once, so what is wrong is said at the start; with a pause between, in which the others are answered. */
  const tryAll = async some => { for (const s of some) { await new Promise(r => setImmediate(r)); if (!s.gone) works(s); } };
  const look = () => {
    const is = stamp();
    if (is !== used) try { const next = orgsOf(root); if (!next) throw new Error(`${FILE} is not there any more`); used = is; saidList = ''; void tryAll(take(next)); console.log('The changed list of organizations is in use.'); }
    catch (e) { if (saidList !== e.message) console.error('[rights] the list of organizations stays as it was:', saidList = e.message); }
    for (const s of states.values()) if (s.on && !s.running.size && now() - s.last > idle) shut(s);
  };

  /* For a monitor, asked under any other name, such as 127.0.0.1: whether all are well, looked at most every 10 seconds.
     The open ones are asked each time, of the closed ones one after the other. It names none. */
  let looked = { at: -Infinity, ok: false }, turn = 0;
  const well = () => {
    if (Math.abs(now() - looked.at) >= 10_000) {
      const all = [...states.values()], closed = all.filter(s => !s.on && !s.failed), next = closed[turn++ % (closed.length || 1)];
      looked = { at: now(), ok: all.map(s => (s.on || s.failed || s === next ? works(s) : existsSync(join(folderOf(root, s.o), 'rights.db')))).every(Boolean) };
    }
    return looked.ok;
  };

  const answer = async (req, res) => {
    const host = askedFor(req, { https, proxy }), s = byHost.get(host);
    if (!s) {
      if (req.method === 'GET' && req.url.split('?')[0] === '/api/health') return well() ? send(res, { ok: true }) : refuse(req, res, 503, 'server', 'Something on this server is out of order.');
      /* (for whoever set it up; at most one a minute, whoever asks how often) */
      if (Math.abs(now() - saidHost) >= MINUTE) { saidHost = now(); console.log(`[rights] somebody asked for ${JSON.stringify(String(host).slice(0, 80))}, which is the host name of no organization here`); }
      return refuse(req, res, 404, 'not-found', 'There is nothing at this address.');
    }
    if (s.running.size >= RUNNING) return refuse(req, res, 503, 'busy', 'The server is busy. Try again in a moment.');
    let on; try { on = opened(s); } catch { return refuse(req, res, 503, 'server', 'This server is out of order. Tell the person who looks after it.'); }
    s.running.add(res); s.last = now();
    try { const over = new Promise(r => res.once('close', r)); await on.answer(req, res); await over; }
    /* (whatever breaks in one must not end the process of all) */
    catch (e) { console.error(`[rights] ${s.o.name}:`, e); res.destroy(); }
    finally { s.running.delete(res); s.last = now(); if (s.gone) shut(s); }
  };
  const send = (res, v) => { const body = JSON.stringify(v); res.writeHead(200, { ...HEADERS, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) }); res.end(body); };

  used = stamp(); const all = take(orgsOf(root) ?? []), ready = tryAll(all);
  const server = listener(answer, tls); server.maxConnections = CONNECTIONS;
  const timer = setInterval(look, every); timer.unref();
  return { server, ready, look, open: () => [...states.values()].filter(s => s.on).map(s => s.o.name), close() { clearInterval(timer); for (const s of states.values()) end(s); } };
}
