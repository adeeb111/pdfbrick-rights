/* How a program on another computer reaches the server, for terminal.mjs (assistant.mjs has its own, so that it works alone): the address must be safe,
   the secret goes only to that address, and a password is typed without being shown. */
import { createInterface } from 'node:readline/promises';

/** What an assistant's key looks like. */
export const KEY = /^pdfbrick_assistant_[\w-]{43}$/;
/** The address of a server: https, or this very computer. `name`: what the setting is called. */
export function siteOf(address, name) {
  let site; try { site = new URL(address); } catch { throw new Error(`Set ${name} to the address of your PDFBrick Rights server, such as https://rights.example.com`); }
  if (site.protocol !== 'https:' && !(site.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(site.hostname))) throw new Error(`${name} must begin with https://, or what you send would travel unprotected. Only a server on this computer can do without.`);
  if (site.username || site.password || site.pathname !== '/' || site.search || site.hash) throw new Error(`${name} is only the address, such as https://rights.example.com, with nothing after it.`);
  return site;
}
/** Asks the server. `under`: the only part of it this may reach. An answer that sends elsewhere is never followed. */
export const door = (site, secret, under = '/api/') => async (method, path, body) => {
  const url = new URL(`/api/${path}`, site), token = typeof secret === 'function' ? secret() : secret; let r, v;
  if (url.origin !== site.origin || !url.pathname.startsWith(under)) throw new Error('This cannot be reached from here.');
  try { r = await fetch(url, { method, redirect: 'error', signal: AbortSignal.timeout(30_000), headers: { ...(token && { Authorization: `Bearer ${token}` }), ...(body && { 'Content-Type': 'application/json' }) }, body: body && JSON.stringify(body) }); v = await r.json(); }
  catch { throw new Error('The PDFBrick Rights server does not answer. Is it running, and is the address right?'); }
  if (!r.ok) throw Object.assign(new Error(typeof v?.message === 'string' ? v.message : 'The server had a problem.'), { code: v?.code, status: r.status });
  return v;
};
export class Stopped extends Error {}
/** One line from the keyboard, not shown while it is typed. */
export const hidden = (question, input, output) => new Promise((done, no) => {
  let text = ''; output.write(question); input.setEncoding('utf8'); const was = input.isRaw; input.setRawMode(true); input.resume();
  const end = work => { input.off('data', heard); input.off('end', ended); input.setRawMode(!!was); input.pause(); output.write('\n'); work(); }, ended = () => end(() => no(new Stopped('Stopped.')));
  const heard = s => { for (const c of s) { if (c === '\r' || c === '\n') return end(() => done(text)); if (c === '\u0003' || c === '\u0004') return ended(); if (c === '\u007f' || c === '\b') text = [...text].slice(0, -1).join(''); else if (c >= ' ' && text.length < 1000) text += c; } };
  input.on('data', heard); input.on('end', ended);
});
/** One line from the keyboard. */
export async function typed(question, input, output) {
  const l = createInterface({ input, output, terminal: true, historySize: 0 }), stop = new AbortController(); l.on('SIGINT', () => stop.abort()); l.on('close', () => stop.abort());
  try { return await l.question(question, { signal: stop.signal }); } catch { output.write('\n'); throw new Stopped('Stopped.'); } finally { l.close(); }
}
