#!/usr/bin/env node
/* node rights.mjs                     starts the server
   node rights.mjs add-admin NAME      makes an admin account (the password is asked for)
   node rights.mjs reset-admin NAME    gives an account a new password and makes it an admin, when nobody can sign in
   node rights.mjs backup FILE         writes the database and keys into one encrypted file (the server may go on running)
   node rights.mjs auto-backup         makes one now with the settings for automatic backups below, and checks it
   node rights.mjs check-backup FILE   proves a backup can be restored, and changes nothing
   node rights.mjs restore FILE        puts a backup into an empty data folder, here or on another computer
   node rights.mjs status              how many documents and accounts, and how the backups are, as JSON for other programs
   node rights.mjs new-master-key      stores every document key under a new master key; make a new backup after
   Several organizations on this one server, each with its own host name and data (README):
   node rights.mjs first-org NAME HOST        names the server that is here already; add the others after it
   node rights.mjs add-org NAME HOST [ADMIN]  adds one and its first admin; several host names: HOST,HOST
   node rights.mjs orgs                       lists them; also org-off NAME, org-on NAME, org-hosts NAME HOST, org-title NAME TITLE
   Every command above then says which one it is about: node rights.mjs backup FILE --org NAME
   Settings, as environment variables: RIGHTS_DATA (folder, default ./data), RIGHTS_HOST (default 127.0.0.1),
   RIGHTS_PORT (default 8750), RIGHTS_CERT and RIGHTS_KEY (PEM files for https), RIGHTS_BEHIND_PROXY=1 (https is done by
   a proxy in front of this server).
   A checked backup every day: RIGHTS_BACKUP_DIR (a folder on another disk), RIGHTS_BACKUP_PASSFILE (a file with the
   passphrase, kept elsewhere), RIGHTS_BACKUP_KEEP (how many are kept, default 14).
   A second step when signing in: RIGHTS_SECOND_STEP (optional, admins or all).
   Signing in with a company account (Entra ID, Keycloak): RIGHTS_URL (the address people open), RIGHTS_SSO_ISSUER,
   RIGHTS_SSO_CLIENT, RIGHTS_SSO_SECRET, RIGHTS_SSO_NAME (what the button says), RIGHTS_SSO_NEW=no (no new accounts). */
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { openStore } from './src/store.mjs';
import { rightsServer, VERSION } from './src/server.mjs';
import { sso, ssoSettings } from './src/sso.mjs';
import { addOrg, backupOne, changeOrg, dailyForAll, firstOrg, folderOf, listed, orgNamed, orgsOf, sameKeys, secondOf, several } from './src/orgs.mjs';
import { backup, checkBackup, restore } from './src/backup.mjs';
import { autoBackup, backupDaily, backupSettings, renewedCertificate } from './src/upkeep.mjs';

const { RIGHTS_DATA = 'data', RIGHTS_HOST = '127.0.0.1', RIGHTS_PORT = '8750', RIGHTS_CERT, RIGHTS_KEY, RIGHTS_BEHIND_PROXY } = process.env;
const args = process.argv.slice(2), at = args.indexOf('--org'), named = at < 0 ? null : args.splice(at, 2)[1] ?? '';
const [command, name, ...rest] = args;
const stop = message => { console.error(message); process.exit(1); };
/* (null: this server has one organization, and nothing below is different from what it always was) */
let orgs; try { orgs = ['first-org', 'add-org'].includes(command) ? null : orgsOf(RIGHTS_DATA); } catch (e) { stop(e.message); }
if (named !== null && !orgs) stop('--org is for a server with several organizations. This one has one.');
/** The one a command is about, and its data folder. */
const org = () => { if (!orgs) return null; if (named === null && orgs.length !== 1) throw new Error(`Say which organization: add --org NAME. There are: ${orgs.map(o => o.name).join(', ')}.`); return named === null ? orgs[0] : orgNamed(orgs, named); };
const data = () => { const o = org(); return o ? folderOf(RIGHTS_DATA, o) : RIGHTS_DATA; }, whose = () => (orgs ? `${org().name}: ` : '');

/** Asked on the screen, never taken from the command line: those stay in the history. What is typed is not shown. */
function askPassword(question) {
  return new Promise(done => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: process.stdin.isTTY });
    if (process.stdin.isTTY) rl._writeToOutput = s => { if (s.includes(question)) process.stdout.write(question); };
    rl.question(question, a => { rl.close(); process.stdout.write('\n'); done(a); });
  });
}

if (command === 'add-admin') {
  if (!name) stop('Give the name: node rights.mjs add-admin NAME');
  let store; try { store = openStore(data()); } catch (e) { stop(e.message); }
  try { await store.addUser('this computer', { name, password: await askPassword('Password (10 letters or more): '), role: 'admin' }); console.log(`${whose()}${name} is an admin.`); }
  catch (e) { stop(e.message); } finally { store.close(); }
} else if (command) {
  const twice = async () => { const p = await askPassword('Passphrase for the backup (12 letters or more): '); if (process.stdin.isTTY && await askPassword('The same again: ') !== p) throw new Error('The two are not the same.'); return p; };
  const COMMANDS = {
    'reset-admin': async () => { const store = openStore(data(), undefined, { make: false }); try { await store.resetPassword(name, await askPassword('New password (10 letters or more): ')); } finally { store.close(); } return `${name} is an admin with a new password.`; },
    backup: async () => { openStore(data(), undefined, { make: false }).close(); const b = backup(data(), name, await twice()); return `Backup of ${b.documents} documents from ${b.folder} written to ${name}. Keep it and its passphrase in two different places.`; },
    'auto-backup': async () => {
      if (orgs) return backupEach(named === null ? orgs.filter(o => !o.off) : [org()]);
      const s = backupSettings(process.env, RIGHTS_DATA); if (!s) throw new Error('Set RIGHTS_BACKUP_DIR and RIGHTS_BACKUP_PASSFILE first.'); const b = autoBackup(RIGHTS_DATA, s); return `Backup of ${b.documents} documents written to ${b.file} and checked.`;
    },
    'check-backup': async () => `This backup works: ${checkBackup(name, await askPassword('Passphrase: ')).documents} documents.`,
    restore: async () => `Restored ${await restored()} documents. Access taken away after this backup was made is back: look through the documents before you start the server.`,
    status: async () => { const store = openStore(data(), undefined, { make: false }); try { return JSON.stringify({ ...store.status(), admins: store.users().filter(u => u.active && u.role === 'admin').length }); } finally { store.close(); } },
    'new-master-key': async () => { const store = openStore(data(), undefined, { make: false }); try { return `${store.newMasterKey()} document keys are under a new master key. Older backups still open with their own. Make a new backup now.`; } finally { store.close(); } },
    /* ---- several organizations */
    orgs: async () => (orgs ? listed(RIGHTS_DATA).join('\n') : 'This server has one organization. To have several, name this one first: node rights.mjs first-org NAME HOST'),
    'first-org': async () => { firstOrg(RIGHTS_DATA, name, rest[0]); return `The server that was here is now ${name}, at ${rest[0]}. That must be the address people already use: it is in every protected file. Nothing was moved. Start the server again once.`; },
    'add-org': async () => {
      const admin = rest[1] === undefined ? null : { name: rest[1], password: () => askPassword(`Password for ${rest[1]} (10 letters or more): `) }, dir = await addOrg(RIGHTS_DATA, name, rest[0], admin);
      return `${name} is there, at ${rest[0]}, with its data in ${dir}. ${admin ? `${admin.name} is its admin.` : `If it is new: node rights.mjs add-admin NAME --org ${name}, or restore FILE --org ${name}.`} A server that already runs with several takes it up within a few seconds; any other has to be started again.`;
    },
    'org-off': async () => { const { dir } = changeOrg(RIGHTS_DATA, name, { off: true }); return `${name} is switched off within a few seconds: nobody signs in or gets a key there. Nothing was deleted, its data is in ${dir}. Back on: node rights.mjs org-on ${name}`; },
    'org-on': async () => { changeOrg(RIGHTS_DATA, name, { off: false }); return `${name} is switched on again.`; },
    'org-hosts': async () => { const { was, o } = changeOrg(RIGHTS_DATA, name, { hosts: rest[0] }), gone = was.hosts.filter(h => !o.hosts.includes(h)); return `${name} is at ${o.hosts.join(', ')}.${gone.length ? ` Files protected under ${gone.join(', ')} cannot be opened until that name is back.` : ''}`; },
    'org-title': async () => `${name} is shown as ${changeOrg(RIGHTS_DATA, name, { title: rest.join(' ') }).o.title}.`,
  };
  /** One that fails stops no other, and the command then ends as failed. */
  function backupEach(list) {
    const bad = []; for (const o of list) try { const b = backupOne(RIGHTS_DATA, o, process.env); console.log(`${o.name}: backup of ${b.documents} documents written to ${b.file} and checked.`); } catch (e) { bad.push(`${o.name}: ${e.message}`); }
    if (bad.length) throw new Error(bad.join('\n')); return `${list.length} of ${list.length} backed up.`;
  }
  async function restored() {
    const dir = data(), o = org(); let n;
    try { n = restore(name, dir, await askPassword('Passphrase: ')).documents; } catch (e) { throw o?.first && /already a server/.test(e.message) ? new Error(`${e.message} Move only rights.db, rights.db-wal, rights.db-shm, keys.json and files out of it: the folder places holds the other organizations.`) : e; }
    /* (the backup of one put into another would let the people of the first in there) */
    const same = o && sameKeys(RIGHTS_DATA, orgs, o); if (!same) return n;
    for (const f of ['rights.db', 'rights.db-wal', 'rights.db-shm', 'keys.json']) rmSync(join(dir, f), { force: true });
    throw new Error(`This is a backup of ${same.name}, not of ${o.name}. It was taken out again.`);
  }
  if (!Object.hasOwn(COMMANDS, command) || (!name && !['status', 'new-master-key', 'auto-backup', 'orgs'].includes(command)) || (['first-org', 'add-org', 'org-hosts', 'org-title'].includes(command) && !rest[0])) stop('Commands: add-admin NAME, reset-admin NAME, backup FILE, auto-backup, check-backup FILE, restore FILE, status, new-master-key. For several organizations: orgs, first-org NAME HOST, add-org NAME HOST [ADMIN], org-off NAME, org-on NAME, org-hosts NAME HOST, org-title NAME TITLE');
  try { console.log(await COMMANDS[command]()); } catch (e) { stop(e.message); }
}
else {
  const local = ['127.0.0.1', '::1', 'localhost'].includes(RIGHTS_HOST), tls = RIGHTS_CERT && RIGHTS_KEY ? { cert: readFileSync(RIGHTS_CERT), key: readFileSync(RIGHTS_KEY) } : undefined;
  if (!local && !tls && RIGHTS_BEHIND_PROXY !== '1') stop('Passwords and keys would travel unprotected. Set RIGHTS_CERT and RIGHTS_KEY, or RIGHTS_BEHIND_PROXY=1 when a proxy does https.');
  let daily; try { daily = backupSettings(process.env, RIGHTS_DATA); } catch (e) { stop(e.message); }
  let second; try { second = secondOf(process.env); } catch (e) { stop(e.message); }
  let store, server;
  if (orgs) {
    if (process.env.RIGHTS_SSO_ISSUER && !orgs.some(o => o.first)) console.log('RIGHTS_SSO_ISSUER is not used: each organization has its company sign-in in the file settings in its own folder.');
    store = several(RIGHTS_DATA, { env: process.env, tls, proxy: RIGHTS_BEHIND_PROXY === '1' }); server = store.server;
    console.log(`Organizations: ${orgs.map(o => `${o.name}${o.off ? ' (off)' : ''}`).join(', ')}`);
  } else {
    try { store = openStore(RIGHTS_DATA, undefined, { second }); } catch (e) { stop(e.message); }
    let company = null; try { const s = ssoSettings(process.env); company = s && sso(store, s); } catch (e) { stop(e.message); }
    server = rightsServer(store, { tls, company, proxy: RIGHTS_BEHIND_PROXY === '1' });
    if (!store.users().length) console.log('There are no accounts yet: node rights.mjs add-admin NAME');
  }
  if (daily) { if (orgs) dailyForAll(RIGHTS_DATA); else backupDaily(store); } else if (!local || RIGHTS_BEHIND_PROXY === '1') console.log('No automatic backups are set up: see RIGHTS_BACKUP_DIR in the README.');
  if (tls) renewedCertificate(server, RIGHTS_CERT, RIGHTS_KEY);
  server.on('error', e => stop(`The server could not start: ${e.message}`));
  server.listen(Number(RIGHTS_PORT), RIGHTS_HOST, () => console.log(`PDFBrick Rights ${VERSION}: ${tls ? 'https' : 'http'}://${RIGHTS_HOST}:${RIGHTS_PORT}`));
  for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => { server.close(() => { store.close(); process.exit(0); }); server.closeAllConnections(); });
}
