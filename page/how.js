/* How it all works, for someone who has never used it: what happens to a file, where everything is kept, what to do when
   something goes wrong, and where a server can run. It can be read without signing in. */
import { btn, el, ico, say } from '/ui.js';

/* the drawings: flat, in the page's own colours (s: a surface, t: a tint, k: dark, b: blue line) */
const LAPTOP = '<rect class="s" x="16" y="22" width="92" height="62" rx="6"/><path class="t" d="M6 84h112l-6 10H12z"/>', PERSON = (x, y) => `<circle class="t" cx="${x}" cy="${y}" r="11"/><path class="t" d="M${x - 19} ${y + 34}c0-14 8-20 19-20s19 6 19 20z"/>`;
const PAPER = (x, y) => `<path class="s" d="M${x} ${y}h24l10 10v34h-34z"/><path d="M${x + 24} ${y}v10h10M${x + 7} ${y + 20}h20M${x + 7} ${y + 28}h20"/>`, PADLOCK = (x, y) => `<path d="M${x + 5} ${y + 10}v-5a7 7 0 0 1 14 0v5"/><rect class="k" x="${x}" y="${y + 10}" width="24" height="18" rx="4"/><path class="o" d="M${x + 12} ${y + 17}v4"/>`;
const KEY = (x, y) => `<circle class="b" cx="${x}" cy="${y}" r="7"/><path class="b" d="M${x + 7} ${y}h20M${x + 20} ${y}v6M${x + 27} ${y}v6"/>`, SERVER = (x, y) => `<rect class="s" x="${x}" y="${y}" width="58" height="22" rx="4"/><rect class="s" x="${x}" y="${y + 26}" width="58" height="22" rx="4"/><path d="M${x + 9} ${y + 11}h4M${x + 9} ${y + 37}h4M${x + 38} ${y + 11}h11M${x + 38} ${y + 37}h11"/>`;
const SHEET = 'M118 34h62l26 26v104h-88z';
const ART = {
  lock: `${LAPTOP}${PAPER(45, 30)}${PADLOCK(68, 50)}<path class="d" d="M122 52h26"/>${SERVER(154, 30)}${KEY(122, 40)}`,
  send: `${PERSON(30, 42)}<path class="s" d="M76 36h68v44H76z"/><path d="M76 36l34 26 34-26"/>${PADLOCK(98, 52)}<path class="d" d="M56 58h14M150 58h14"/>${PERSON(190, 42)}`,
  ask: `${PERSON(30, 40)}<rect class="s" x="60" y="30" width="34" height="58" rx="6"/><path d="M73 81h8"/><path d="M68 44h18M68 52h18M68 60h12"/><path class="d" d="M102 46h42M144 72h-42"/>${KEY(110, 62)}${SERVER(150, 34)}`,
  back: `${SERVER(20, 34)}<path class="d" d="M86 58h34"/>${KEY(90, 46)}<path class="r" d="M96 34l16 24M112 34 96 58"/>${PAPER(134, 34)}${PADLOCK(156, 54)}`,
  nothere: `${LAPTOP}${PAPER(45, 30)}<path class="d" d="M122 52h26"/><path class="r" d="M130 44l12 16M142 44l-12 16"/>${SERVER(154, 30)}`,
  scrambled: `${SERVER(20, 32)}<rect class="s" x="98" y="42" width="100" height="28" rx="6"/><path d="M110 52l8 8M118 52l-8 8M130 52l8 8M138 52l-8 8M150 52l8 8M158 52l-8 8M170 52l8 8M178 52l-8 8"/><path class="d" d="M82 56h12"/>`,
  keys: `${SERVER(20, 32)}<path class="d" d="M82 56h12"/>${KEY(110, 44)}${KEY(150, 44)}${KEY(110, 68)}${KEY(150, 68)}`,
  tab: '<rect class="s" x="40" y="18" width="140" height="78" rx="7"/><path d="M40 36h140"/><path class="t" d="M50 24h42v12H50z"/><circle class="t" cx="110" cy="58" r="9"/><path class="t" d="M94 84c0-10 6-15 16-15s16 5 16 15z"/>',
  pc: `${LAPTOP}<path class="b" d="M62 38v16M52 44a14 14 0 1 0 20 0"/>${PERSON(166, 42)}`,
  on: `${LAPTOP}<path class="b" d="M62 38v16M52 44a14 14 0 1 0 20 0"/>${KEY(118, 44)}<path class="d" d="M118 58h28"/>${PERSON(180, 42)}`,
  off: `${LAPTOP}<path class="t" d="M68 40a15 15 0 1 0 8 24 13 13 0 0 1-8-24z"/><path class="d" d="M114 54h36"/><path class="r" d="M126 46l12 16M138 46l-12 16"/>${PERSON(180, 42)}`,
  onlyme: `${LAPTOP}${PERSON(62, 42)}<path class="d" d="M114 54h36"/><path class="r" d="M126 46l12 16M138 46l-12 16"/><rect class="s" x="162" y="26" width="34" height="58" rx="6"/><path d="M175 77h8"/>`,
  address: `${PAPER(30, 30)}${PADLOCK(50, 50)}<path class="d" d="M82 54h16"/><path class="s" d="M106 38h78l14 16-14 16h-78z"/><circle cx="184" cy="54" r="3"/><path d="M116 49h52M116 59h34"/>`,
  small: `<path class="t" d="M20 48 66 16l46 32v44H20z"/>${SERVER(37, 40)}<path class="b" d="M128 62a14 14 0 0 1 0 20M137 54a26 26 0 0 1 0 36"/>${PERSON(180, 46)}`,
  team: `${PERSON(62, 44)}${PERSON(158, 44)}<g transform="translate(-11 -8) scale(1.1)">${PERSON(110, 42)}</g>`,
  copy: `${SERVER(28, 30)}<path class="d" d="M94 54h32"/><path class="b" d="M118 46l9 8-9 8"/><path class="s" d="M142 28h42l10 10v44h-52z"/><path d="M152 28v16h26V28M154 82V60h28v22"/>`,
  cloud: `<path class="t" d="M44 88a22 22 0 0 1 2-44 32 32 0 0 1 60-6 25 25 0 0 1 14 50z"/>${SERVER(54, 38)}<path class="d" d="M130 66h24"/>${PERSON(184, 46)}`,
};
/* (the one at the top of the first screen is larger: a locked sheet, and a key on its way to two people) */
const WIDE = { welcome: `<path class="t" transform="rotate(-9 162 100)" d="${SHEET}"/><path class="s" d="${SHEET}"/><path d="M180 34v26h26M134 66h30M134 82h56M134 98h56M134 114h34"/><path d="M184 128v-9a14 14 0 0 1 28 0v9"/><rect class="k" x="174" y="128" width="48" height="38" rx="8"/><path class="o" d="M198 142v9"/><path class="d" d="M64 78c14-22 28-28 46-28M230 112c16 2 26-4 38-18"/><circle class="s" cx="42" cy="104" r="32"/><circle class="t" cx="42" cy="95" r="10"/><path class="t" d="M22 125c2-12 9-17 20-17s18 5 20 17a32 32 0 0 1-40 0z"/><circle class="s" cx="290" cy="74" r="32"/><circle class="t" cx="290" cy="65" r="10"/><path class="t" d="M270 95c2-12 9-17 20-17s18 5 20 17a32 32 0 0 1-40 0z"/><circle class="b" cx="250" cy="146" r="9"/><path class="b" d="M259 146h30M280 146v8M289 146v8"/>` };
export function art(name) { const s = el('span', { className: 'art', 'aria-hidden': 'true' }); s.innerHTML = WIDE[name] ? `<svg viewBox="0 0 330 196">${WIDE[name]}</svg>` : `<svg viewBox="0 0 220 104">${ART[name]}</svg>`; return s; }
const scenes = (list, numbered) => el(numbered ? 'ol' : 'div', { className: `scenes${numbered ? ' counted' : ''}${list.length === 4 ? ' four' : ''}` }, list.map(([pic, title, text]) => el(numbered ? 'li' : 'section', { className: 'scene' }, art(pic), el('b', {}, title), el('small', {}, text))));
const part = (title, about, ...kids) => el('section', { className: 'part' }, el('h2', {}, title), about ? el('p', { className: 'soft' }, about) : null, ...kids);
const what = (icon, title, text, open = false) => el('details', { className: 'line-more', open }, el('summary', { className: 'line' }, ico(icon), el('b', { className: 'grow' }, title), ico('plus')), el('p', {}, text));

/** An address that only this computer understands cannot be given to anyone else. */
export const onlyHere = () => /^(localhost|127\.|\[::1\])/.test(location.hostname);

export const how = () => [
  part('A locked box, and a key you control', 'You send the file as always. It opens only with a key, and the key stays here.', scenes([
    ['lock', 'You lock it', 'PDFBrick locks the PDF on your computer. Its key comes here.'], ['send', 'You send it', 'By mail, chat or a USB stick. Without the key it is only scrambled letters.'],
    ['ask', 'They ask for the key', 'They sign in with their name. If you said yes, it opens.'], ['back', 'You can stop it', 'Changed your mind? Take the key back, even after they have the file.']], true)),
  part('Where is everything kept?', 'There is no PDFBrick company server. This one runs on the computer of the person who set it up.', scenes([
    ['nothere', 'Your document: with you', 'It comes here only if you put the locked file here yourself. Its title always does.'], ['scrambled', 'Passwords: on this server', 'Scrambled for good. Nobody can read them, not even who runs it.'],
    ['keys', 'Keys: on this server', 'With who may open what. This is what a backup saves.'], ['tab', 'In this browser: no password', 'Only that you are signed in, until you close the tab, and a number for this device.']])),
  part('What if...', '', el('div', { className: 'card' },
    what('power', 'The server computer restarts?', 'Nothing is lost. Everything is on its disk. Protected files open again as soon as the server program runs again.', true),
    what('warn', 'That computer breaks or is stolen?', 'Then the keys are gone with it, and no protected file can be opened again. Only a backup brings them back. Keep one on another computer, and its passphrase in a password manager. Encrypt the computer\'s disk too, or a thief could read the keys.'),
    what('key', 'I forget my password?', 'It cannot be looked up. Ask the person who runs this server for a new one. Your documents stay.'),
    what('phone', 'I lose my phone?', 'Sign in with one of your paper codes. None left? The person who runs this server can take the phone code off.'),
    what('lock', 'I forget the password of a single PDF?', 'That is another kind of lock: a password typed in PDFBrick is kept nowhere. Forgotten means the file stays shut. Keep it in a password manager.'),
    what('offline', 'I have no internet?', 'A file opens without it only if the person who shared it allowed that.'))),
  part('Keep your password safe', 'A password manager remembers it for you, on all your devices.', el('div', { className: 'card' },
    el('div', { className: 'line' }, ico('key'), el('span', { className: 'grow' }, el('b', {}, 'Use the one you have'), el('small', {}, 'The one in your browser, your phone, or any other. It can fill in and save on these pages.'))),
    el('div', { className: 'line' }, ico('phone'), el('span', { className: 'grow' }, el('b', {}, 'Add a phone code'), el('small', {}, 'Then the password alone lets nobody in. Press your name, then Phone code.'))),
    el('div', { className: 'line' }, ico('copy'), el('span', { className: 'grow' }, el('b', {}, 'No password manager?'), el('small', {}, 'Write it on paper and keep it at home, not beside the computer.'))))),
  part('Have a server of your own', 'Free, and yours alone. It needs very little.', scenes([
    ['pc', 'On this PC', 'To try it. It works while the PC is on.'], ['small', 'A small computer at home', 'An old laptop that stays on. Good for a family, a club or a small office.'], ['cloud', 'A rented computer', 'Reached from anywhere. For people in many places.']]),
    el('div', { className: 'card' }, el('b', {}, 'Start it'), el('pre', { className: 'paper' }, 'git clone https://github.com/adeeb111/pdfbrick-rights\ncd pdfbrick-rights\nnode rights.mjs add-admin NAME\nnode rights.mjs'), el('p', { className: 'soft' }, 'It needs Node 22.13 or newer. For other computers to reach it, it needs https; the guide shows how.'), el('a', { className: 'button', href: 'https://github.com/adeeb111/pdfbrick-rights#running-it-for-real', target: '_blank', rel: 'noreferrer' }, ico('web'), 'Open the full guide'))),
  part('If it runs on your own PC', 'Your PC becomes the place that hands out the keys.', scenes([
    ['on', 'PC on: files open', 'The server program has to be running too. The Windows app starts it with the PC. Without the app, start it again after a restart.'], ['off', 'PC off or asleep: they wait', 'Nothing is lost. Files open again when it is back. Some can open without it, if you allowed that.'],
    ['onlyme', 'At first, only this PC', 'Other phones and computers cannot reach it yet. For that it needs an address with https.'], ['address', 'Choose the address first', 'It is written into every file you protect, and cannot be changed later. So set it up before you share.']])),
];

/* a strong password nobody has to think of: 20 letters without the ones that look alike */
export function strong() { const A = 'abcdefghjkmnpqrstuvwxyz23456789', r = []; while (r.length < 20) for (const b of crypto.getRandomValues(new Uint8Array(32))) if (b < 248 && r.length < 20) r.push(A[b % 31]); return r.join('').replace(/.{5}(?!$)/g, '$&-'); }
export const copied = async (text, done = 'Copied.') => { try { await navigator.clipboard.writeText(text); say(done); } catch { say('This browser does not let the page copy. Select it and copy it yourself.', true); } };
/** The button that makes a strong password for the field above it, and shows it. */
export const maker = form => btn('ai', 'Make a strong one', () => { const i = form().elements.password; i.value = strong(); if (i.type === 'password') i.parentNode.querySelector('.eye').click(); say('Made. Save it in a password manager before you go on.'); });
