#!/usr/bin/env node
/* The Terminal of a PDFBrick Rights server without its window, for scripts, scheduled tasks and people who like to type:

     node terminal.mjs --server https://rights.example.com COMMAND ...
     node terminal.mjs --server https://rights.example.com            one command after another

   The commands are those of the Terminal page (page/commands.js). Two ways in:
   - An assistant's key, in RIGHTS_ASSISTANT_KEY or in a file (--key-file FILE). It reaches only /api/assistant/, and what
     changes something waits until a person says yes on the server's page.
   - A person signs in at the prompt. The password and the phone code are not shown, the session is kept in memory only and
     ended at the end.
   A secret in the command line itself is refused: others on the same computer could read it.

   Ends with 0 done, 1 refused or failed, 2 the line is not right, 3 it waits for a yes. */
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { door, hidden, KEY, siteOf, Stopped, typed } from './src/connect.mjs';
import { run } from './page/commands.js';

const HOW = 'node terminal.mjs --server https://rights.example.com COMMAND ...\nWrite "help" as the command to see them all.';
class Setting extends Error {}
const wrong = message => { throw new Setting(message); };

export async function main(args, { env = process.env, input = process.stdin, output = process.stdout, notes = process.stderr } = {}) {
  let out;
  try {
    let server = env.RIGHTS_URL ?? '', keyFile = null, i = 0;
    for (; i < args.length && args[i].startsWith('--'); i++) {
      const [name, own] = args[i].split(/=(.*)/s); if (name === '--json' || name === '--yes') break;
      if (name === '--help') return output.write(`${HOW}\n`), 0;
      if (/^--(password|key|code|token)$/.test(name)) wrong('A secret never goes in the command line, where others on this computer can read it. Use RIGHTS_ASSISTANT_KEY or --key-file FILE, or sign in when asked.');
      if (name !== '--server' && name !== '--key-file') wrong(`${name.slice(0, 40)} is not known before the command.\n${HOW}`);
      const v = own ?? args[++i]; if (!v) wrong(`${name} needs something after it.`); if (name === '--server') server = v; else keyFile = v;
    }
    const words = args.slice(i), json = words.includes('--json'), site = (() => { try { return siteOf(server, '--server'); } catch (e) { return wrong(e.message); } })(), keyboard = !!(input.isTTY && notes.isTTY);
    let key = env.RIGHTS_ASSISTANT_KEY?.trim() ?? '', call, role, session = null;
    if (keyFile) { try { key = statSync(keyFile).size > 4096 ? '' : readFileSync(keyFile, 'utf8').trim(); } catch { wrong('The file with the key cannot be read.'); } if (process.platform !== 'win32' && statSync(keyFile).mode & 0o077) notes.write('Others on this computer can read the file with the key. Make it yours alone: chmod 600\n'); }
    if (key || keyFile) { if (!KEY.test(key)) wrong('That is not the key of an assistant. It begins with pdfbrick_assistant_ and is shown once, when the assistant is made.'); call = door(site, key, '/api/assistant/'); }
    else {
      if (!keyboard) wrong('Nobody is here to sign in. Give the key of an assistant in RIGHTS_ASSISTANT_KEY or with --key-file FILE.');
      call = door(site, () => session); const name = await typed('Name: ', input, notes), password = await hidden('Password: ', input, notes); let got;
      try { got = await call('POST', 'login', { name, password }); } catch (e) { if (e.code !== 'code-needed') throw e; got = await call('POST', 'login', { name, password, code: (await hidden('Code from your phone: ', input, notes)).trim() }); }
      session = got.token;
    }
    try {
      if (session) role = (await call('GET', 'me')).role;
      const say = (r, asJson) => { (r.exit === 0 || r.exit === 3 || asJson ? output : notes).write(`${r.out}\n`); return r.exit; };
      const confirm = session && keyboard ? async p => { notes.write(`${[p.title, p.text, p.effect].filter(Boolean).join('\n')}\n`); return /^y(es)?$/i.test((await typed(`${p.yes}? (y/n) `, input, notes)).trim()); } : undefined;
      const go = (line, yes) => run(line, { call, site: site.origin, role, helper: !session, confirm: yes ? undefined : confirm });
      if (words.some(w => !['--json', '--yes'].includes(w)) || !keyboard) return say(await go(words, words.includes('--yes')), json);
      notes.write('Write a command, or: help. To leave: exit\n');
      for (;;) { const line = (await typed('> ', input, notes)).trim(); if (/^(exit|quit)$/i.test(line)) return 0; if (line) out = say(await go(line, /(^|\s)--yes(\s|$)/.test(line)), /(^|\s)--json(\s|$)/.test(line)); }
    } finally { if (session) await call('POST', 'logout', {}).catch(() => {}); session = null; }
  } catch (e) {
    if (e instanceof Stopped) return out ?? 1;
    notes.write(`${e.message}\n`); return e instanceof Setting ? 2 : 1;
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) process.exitCode = await main(process.argv.slice(2));
