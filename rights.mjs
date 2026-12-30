#!/usr/bin/env node
/* node rights.mjs                     starts the server
   node rights.mjs add-admin NAME      makes an admin account (the password is asked for)
   node rights.mjs reset-admin NAME    gives an account a new password and makes it an admin, when nobody can sign in
   node rights.mjs backup FILE         writes everything into one encrypted file (the server may go on running)
   node rights.mjs auto-backup         makes one now with the settings for automatic backups below, and checks it
   node rights.mjs check-backup FILE   proves a backup can be restored, and changes nothing
   node rights.mjs restore FILE        puts a backup into an empty data folder, here or on another computer
   node rights.mjs status              how many documents and accounts, and how the backups are, as JSON for other programs
   node rights.mjs new-master-key      stores every document key under a new master key; make a new backup after
   Settings, as environment variables: RIGHTS_DATA (folder, default ./data), RIGHTS_HOST (default 127.0.0.1),
   RIGHTS_PORT (default 8750), RIGHTS_CERT and RIGHTS_KEY (PEM files for https), RIGHTS_BEHIND_PROXY=1 (https is done by
   a proxy in front of this server).
   A checked backup every day: RIGHTS_BACKUP_DIR (a folder on another disk), RIGHTS_BACKUP_PASSFILE (a file with the
   passphrase, kept elsewhere), RIGHTS_BACKUP_KEEP (how many are kept, default 14).
   A second step when signing in: RIGHTS_SECOND_STEP (optional, admins or all).
   Signing in with a company account (Entra ID, Keycloak): RIGHTS_URL (the address people open), RIGHTS_SSO_ISSUER,
   RIGHTS_SSO_CLIENT, RIGHTS_SSO_SECRET, RIGHTS_SSO_NAME (what the button says), RIGHTS_SSO_NEW=no (no new accounts). */
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { openStore } from './src/store.mjs';
import { rightsServer, VERSION } from './src/server.mjs';
import { sso, ssoSettings } from './src/sso.mjs';
import { backup, checkBackup, restore } from './src/backup.mjs';
import { autoBackup, backupDaily, backupSettings, renewedCertificate } from './src/upkeep.mjs';

const { RIGHTS_DATA = 'data', RIGHTS_HOST = '127.0.0.1', RIGHTS_PORT = '8750', RIGHTS_CERT, RIGHTS_KEY, RIGHTS_BEHIND_PROXY } = process.env;
const [command, name] = process.argv.slice(2);
const stop = message => { console.error(message); process.exit(1); };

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
  const store = openStore(RIGHTS_DATA);
  try { await store.addUser('this computer', { name, password: await askPassword('Password (10 letters or more): '), role: 'admin' }); console.log(`${name} is an admin.`); }
  catch (e) { stop(e.message); } finally { store.close(); }
} else if (command) {
  const twice = async () => { const p = await askPassword('Passphrase for the backup (12 letters or more): '); if (process.stdin.isTTY && await askPassword('The same again: ') !== p) throw new Error('The two are not the same.'); return p; };
  const COMMANDS = {
    'reset-admin': async () => { const store = openStore(RIGHTS_DATA, undefined, { make: false }); try { await store.resetPassword(name, await askPassword('New password (10 letters or more): ')); } finally { store.close(); } return `${name} is an admin with a new password.`; },
    backup: async () => { openStore(RIGHTS_DATA, undefined, { make: false }).close(); const b = backup(RIGHTS_DATA, name, await twice()); return `Backup of ${b.documents} documents from ${b.folder} written to ${name}. Keep it and its passphrase in two different places.`; },
    'auto-backup': async () => { const s = backupSettings(process.env, RIGHTS_DATA); if (!s) throw new Error('Set RIGHTS_BACKUP_DIR and RIGHTS_BACKUP_PASSFILE first.'); const b = autoBackup(RIGHTS_DATA, s); return `Backup of ${b.documents} documents written to ${b.file} and checked.`; },
    'check-backup': async () => `This backup works: ${checkBackup(name, await askPassword('Passphrase: ')).documents} documents.`,
    restore: async () => `Restored ${restore(name, RIGHTS_DATA, await askPassword('Passphrase: ')).documents} documents. Access taken away after this backup was made is back: look through the documents before you start the server.`,
    status: async () => { const store = openStore(RIGHTS_DATA, undefined, { make: false }); try { return JSON.stringify({ ...store.status(), admins: store.users().filter(u => u.active && u.role === 'admin').length }); } finally { store.close(); } },
    'new-master-key': async () => { const store = openStore(RIGHTS_DATA, undefined, { make: false }); try { return `${store.newMasterKey()} document keys are under a new master key. Older backups still open with their own. Make a new backup now.`; } finally { store.close(); } },
  };
  if (!Object.hasOwn(COMMANDS, command) || (!name && !['status', 'new-master-key', 'auto-backup'].includes(command))) stop('Commands: add-admin NAME, reset-admin NAME, backup FILE, auto-backup, check-backup FILE, restore FILE, status, new-master-key');
  try { console.log(await COMMANDS[command]()); } catch (e) { stop(e.message); }
}
else {
  const local = ['127.0.0.1', '::1', 'localhost'].includes(RIGHTS_HOST), tls = RIGHTS_CERT && RIGHTS_KEY ? { cert: readFileSync(RIGHTS_CERT), key: readFileSync(RIGHTS_KEY) } : undefined;
  if (!local && !tls && RIGHTS_BEHIND_PROXY !== '1') stop('Passwords and keys would travel unprotected. Set RIGHTS_CERT and RIGHTS_KEY, or RIGHTS_BEHIND_PROXY=1 when a proxy does https.');
  let daily; try { daily = backupSettings(process.env, RIGHTS_DATA); } catch (e) { stop(e.message); }
  const second = process.env.RIGHTS_SECOND_STEP || 'optional'; if (!['optional', 'admins', 'all'].includes(second)) stop('RIGHTS_SECOND_STEP is "optional", "admins" or "all".');
  let store; try { store = openStore(RIGHTS_DATA, undefined, { second }); } catch (e) { stop(e.message); }
  let company = null; try { const s = ssoSettings(process.env); company = s && sso(store, s); } catch (e) { stop(e.message); }
  const server = rightsServer(store, { tls, company, proxy: RIGHTS_BEHIND_PROXY === '1' });
  if (!store.users().length) console.log('There are no accounts yet: node rights.mjs add-admin NAME');
  if (daily) backupDaily(store); else if (!local || RIGHTS_BEHIND_PROXY === '1') console.log('No automatic backups are set up: see RIGHTS_BACKUP_DIR in the README.');
  if (tls) renewedCertificate(server, RIGHTS_CERT, RIGHTS_KEY);
  server.on('error', e => stop(`The server could not start: ${e.message}`));
  server.listen(Number(RIGHTS_PORT), RIGHTS_HOST, () => console.log(`PDFBrick Rights ${VERSION}: ${tls ? 'https' : 'http'}://${RIGHTS_HOST}:${RIGHTS_PORT}`));
  for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => { server.close(() => { store.close(); process.exit(0); }); server.closeAllConnections(); });
}
