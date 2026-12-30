/* Locked files kept on this server (src/parts/files.mjs): the switch, the file of a document, and links to it. */
import { copied, onlyHere } from '/how.js';
import { qrPicture } from '/qr.js';
import { headIn } from '/sealed.js';
import { btn, el, empty, field, go, ico, say, sure, tag, tiles } from '/ui.js';

const MB = 1024 * 1024;
export const sized = n => (n >= 1024 * MB ? `${Math.round(n / MB / 102.4) / 10} GB` : n >= MB ? `${Math.round(n / MB)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
/** The secret stands after the #: a browser sends that part to no server and tells it to no other page. */
export const linkTo = (origin, secret) => `${origin}/view#file=${secret}`;
export const mailTo = (address, until) => `mailto:?subject=${encodeURIComponent('A document for you')}&body=${encodeURIComponent(`Here is a document for you:\n${address}\n\nOpen the link, then sign in with your name to read it. The link works until ${until}.`)}`;

/** Sends a file and says how far it is. (fetch cannot tell that; the session is where the admin page keeps it.) */
function send(id, file, far) {
  return new Promise((yes, no) => {
    const x = new XMLHttpRequest(); x.open('PUT', `/api/docs/${id}/file`); x.setRequestHeader('Authorization', `Bearer ${sessionStorage.getItem('rights')}`); x.setRequestHeader('Content-Type', 'application/octet-stream');
    x.upload.onprogress = e => { if (e.total) far(e.loaded / e.total); };
    x.onload = () => { let v = {}; try { v = JSON.parse(x.responseText); } catch { /* (not an answer of this server) */ } if (x.status === 200) yes(v); else no(Object.assign(new Error(v.message ?? (x.status === 413 ? 'Something in front of the server does not let a file this big through.' : 'The server had a problem.')), { status: x.status })); };
    x.onerror = x.onabort = () => no(new Error('The file did not arrive. Try again.')); x.send(file);
  });
}

export default ({ api, act, head, line, link, toggle, show, move, me, day, count, endOf, oneDoc }) => {
  const bar = (n, all, words) => el('progress', { max: 100, value: Math.min(100, Math.round(n / all * 100)), 'aria-label': words });
  const honest = () => el('p', {}, 'The keys are on this server too. So whoever controls its computer could open the files kept here.');
  const noBackup = () => el('div', { className: 'line' }, ico('save'), el('span', { className: 'grow' }, el('b', {}, 'Files are not in the backup'), el('small', {}, 'Copy the folder "files" in the data folder yourself.')));

  /** Looks at the file here first, so a wrong one is not sent for nothing; the server looks again. */
  const put = async (d, a, file, box) => {
    if (file.size > a.each) throw new Error(`This file is too big. This server takes files up to ${sized(a.each)}.`);
    const h = headIn(new Uint8Array(await file.slice(0, 65_536).arrayBuffer()));
    if (!h) throw new Error('This file is not locked. Protect the PDF in PDFBrick, for people, and choose the file you get.');
    if (h.header.doc !== d.id) throw new Error(`This file belongs to another document. Choose the one you got for ${d.title}.`);
    if (h.header.server !== location.origin) throw new Error(`This file was locked for another address: ${h.header.server}`);
    const p = bar(0, 1, 'How much has arrived'), words = el('p', { className: 'soft' }, 'Sending. Keep this page open.'); box.replaceChildren(el('h2', {}, 'The file'), words, p);
    try { await send(d.id, file, f => { p.value = Math.round(f * 100); if (f === 1) words.textContent = 'Almost done.'; }); }
    /* (signed out meanwhile: the page hears it in its usual way) */
    catch (x) { if (x.status === 401) await api('GET', 'me'); throw x; }
  };

  const linkRow = (d, l) => el('div', { className: `line who${l.live ? '' : ' faint'}` }, ico('web'), el('span', { className: 'grow' }, el('b', {}, l.live ? `Until ${day(l.until)}` : 'Does not work any more'), el('small', {}, `Made by ${l.who}, ${day(l.created)}`), el('span', { className: 'tags' }, tag('read', l.times ? `Used ${l.used} of ${l.times}` : `Used ${count(l.used, 'time', 'times')}`))),
    btn('close', l.live ? 'End it' : 'Remove', act(async () => { if (l.live && !await sure('close', 'End this link?', 'Nobody can get the file with it any more. This cannot be undone.', 'End it')) return false; await api('DELETE', `docs/${d.id}/file/links/${l.id}`); }, l.live ? 'The link does not work any more.' : 'Removed.')));

  return {
    under: { files: 'docs', link: 'docs' },
    did: { 'files kept here': ['save', 'let locked files be kept here'], 'files not kept here': ['close', 'stopped keeping files here'], 'room for files changed': ['settings', 'changed the room for files'], 'all files removed': ['trash', 'removed all files kept here'], 'file put here': ['plus', 'put the locked file here'], 'file replaced': ['copy', 'put a new file here'], 'file removed': ['trash', 'removed the file from here'],
      'file given': ['doc', 'got the locked file'], 'file given by a link': ['web', 'got the locked file with a link'], 'link made': ['web', 'made a link to the file'], 'link ended': ['close', 'ended a link to the file'] },
    /** A reader's own documents, on their first screen. */
    async homeCards() {
      if (me().role !== 'reader') return [];
      const r = await api('GET', 'files/mine'); if (!r.docs.length) return [];
      return [el('section', { className: 'card' }, el('h2', {}, 'Your documents'), r.docs.slice(0, 10).map(d => el('a', { href: `/view#doc=${d.id}`, className: 'line' }, ico('doc'), el('span', { className: 'grow' }, el('b', {}, d.title), el('small', {}, sized(d.size))), ico('forward'))), r.more || r.docs.length > 10 ? el('a', { href: '/view', className: 'more' }, 'All') : null)];
    },
    docsCards: () => (me().role === 'admin' ? [el('section', { className: 'card' }, line('save', 'Keep files here', 'So people need no mail to get them', ['files']))] : []),
    async backupCards() { const s = await api('GET', 'files'); return s.on || s.files || s.lost ? [el('section', { className: 'card' }, noBackup())] : []; },
    async docCards(d) {
      const a = await api('GET', `docs/${d.id}/file/about`), f = a.file; if (!a.on && !f) return [];
      const box = el('section', { className: 'card' }), pick = el('input', { type: 'file', accept: '.pdf,application/pdf', hidden: true, onchange: async () => {
        const file = pick.files[0]; pick.value = ''; if (!file) return;
        try { await put(d, a, file, box); await show(); say('The file is here now.'); } catch (x) { if (sessionStorage.getItem('rights')) await show(); say(x.message, true); }
      } });
      const remove = f ? btn('trash', 'Remove', act(async () => { if (!await sure('trash', 'Remove the file from here?', a.links.length ? 'Its links stop working for good. Who may open it stays.' : 'Who may open it stays. You can put it here again.', 'Remove')) return false; await api('DELETE', `docs/${d.id}/file`); }, 'Removed from this server.')) : null;
      box.append(...[el('h2', {}, 'The file'),
        !f ? el('p', {}, 'Put the locked file here, and the people above can get it from this server.') : f.here ? el('div', { className: 'line' }, ico('doc'), el('span', { className: 'grow' }, el('b', {}, a.on ? 'The locked file is here' : 'Here, but given to nobody'), el('small', {}, a.on ? `${f.by}, ${day(f.at)}` : 'Keeping files was switched off on this server'))) : el('div', { className: 'line' }, ico('warn'), el('span', { className: 'grow' }, el('b', {}, 'The file is not here any more'), el('small', {}, 'Who may open it is unharmed. Put the file here again'))),
        f?.here ? el('div', { className: 'stack' }, bar(f.size, a.each, `${sized(f.size)} of ${sized(a.each)}`), el('small', {}, `${sized(f.size)}. One file can have ${sized(a.each)}.`)) : null,
        el('div', { className: 'row' }, a.on ? btn('plus', f ? 'Put a newer copy here' : 'Choose the locked file', () => pick.click(), f ? '' : 'go') : null, remove), pick].filter(Boolean));
      const works = a.on && f?.here;
      return [box, works || a.links.length ? el('section', { className: 'card' }, el('div', { className: 'row' }, el('h2', { className: 'grow' }, 'Links to the file'), works ? link(['link', d.id], 'button go', ico('plus'), el('span', {}, 'Make a link')) : null), el('p', { className: 'soft' }, 'A link gives the locked file. To open it, people still sign in.'), a.links.map(l => linkRow(d, l))) : null];
    },

    pages: {
      /** The switch, with what it is worth in plain words. */
      async files() {
        const s = await api('GET', 'files'), n = (name, label, value, max) => field('settings', label, { name, type: 'number', min: 1, max, step: 1, inputMode: 'numeric', required: true, value });
        return [head('Keep files here', { up: ['docs'], about: 'Locked files only. PDFBrick locks them before they are sent.' }),
          el('section', { className: 'card' }, toggle('save', 'Keep locked files on this server', 'People who may open one can get it here', s.on, async v => {
            if (!await (v ? sure('save', 'Keep files on this server?', 'Their keys are here too. Whoever controls this computer could open them. A backup does not hold them.', 'Switch on') : sure('close', 'Stop keeping files here?', 'Nobody can get them here, and links stop until you switch it on again. The files stay on the disk.', 'Switch off'))) return;
            await api('POST', 'files', { on: v }); say(v ? 'Put a file here from its document\'s page.' : 'Files are given to nobody now.');
          }), el('div', { className: 'line' }, ico('warn'), el('span', { className: 'grow' }, el('b', {}, 'What this costs'), honest())), noBackup()),
          s.on || s.files ? el('section', { className: 'card' }, el('h2', {}, 'Room'), bar(s.used, s.all * MB, `${sized(s.used)} of ${sized(s.all * MB)}`), el('p', {}, `${count(s.files, 'file', 'files')}, ${s.files ? sized(s.used) : '0 MB'} of ${sized(s.all * MB)}`), el('p', { className: 'soft' }, `${sized(s.free)} of the disk can still be used.`),
            s.lost ? el('div', { className: 'line' }, ico('warn'), el('span', { className: 'grow' }, el('b', {}, `${count(s.lost, 'file is', 'files are')} not here any more`), el('small', {}, 'Put your copy of the folder "files" back and start the server again'))) : null) : null,
          s.on ? el('form', { className: 'card', onsubmit: act(async f => { await api('POST', 'files', { each: Number(f.get('each')), all: Math.round(Number(f.get('all')) * 1024) }); }, 'Saved.') }, el('h2', {}, 'How much'), n('each', 'One file, in MB', s.each, 2000), field('settings', 'All files together, in GB', { name: 'all', type: 'number', min: 0.1, step: 'any', inputMode: 'decimal', required: true, value: Math.round(s.all / 102.4) / 10 }), go('check', 'Save')) : null,
          s.files || s.lost ? el('section', { className: 'card' }, line('trash', 'Remove all files', 'Also every link. Who may open what stays', act(async () => { if (!await sure('trash', `Remove ${count(s.files + s.lost, 'file', 'files')}?`, 'They are deleted from this server and their links end. This cannot be undone.', 'Remove all')) return false; await api('DELETE', 'files'); }, 'All files are removed.'))) : null];
      },
      /** A link for a document's file: until when, how often; then shown this once. */
      async link(id) {
        const [d, a] = await Promise.all([oneDoc(id), api('GET', `docs/${id}/file/about`)]), up = ['doc', id];
        if (!a.on || !a.file?.here) return [head('Make a link', { up, about: d.title }), empty('doc', 'Put the file here first', 'A link gives the file that is kept on this server.')];
        const date = el('input', { type: 'date', name: 'date', 'aria-label': 'The last day', hidden: true }), times = field('read', 'How many times', { name: 'number', type: 'number', min: 1, max: 1000, step: 1, inputMode: 'numeric', value: 10 }), chosen = box => box.querySelector('input:checked').value;
        const until = tiles('until', [['1', 'clock', '1 day'], ['7', 'clock', '1 week'], ['30', 'calendar', '1 month'], ['date', 'calendar', 'A date']], { small: true, chosen: ['7'], onchange: () => fit() }), often = tiles('times', [['', 'forever', 'Any number'], ['1', 'read', 'Once'], ['own', 'settings', 'I choose']], { small: true, chosen: [''], onchange: () => fit() });
        const fit = () => { date.hidden = chosen(until) !== 'date'; date.required = !date.hidden; times.hidden = chosen(often) !== 'own'; const i = times.querySelector('input'); i.disabled = times.hidden; i.required = !times.hidden; }; fit();
        return [head('Make a link', { up, about: d.title }), el('form', { onsubmit: act(async () => {
          const u = chosen(until), t = chosen(often), x = new Date(); let end;
          if (u === 'date') { const [y, m, dd] = date.value.split('-').map(Number); end = endOf(new Date(y, m - 1, dd)); } else { x.setDate(x.getDate() + Number(u)); end = endOf(x); }
          const r = await api('POST', `docs/${id}/file/links`, { until: end, times: t === '' ? null : t === 'own' ? Number(times.querySelector('input').value) : Number(t) }); made(d, r); return false;
        }) },
          el('section', { className: 'card' }, el('h2', {}, 'It works until'), until, date), el('section', { className: 'card' }, el('h2', {}, 'How often it gives the file'), often, times), go('web', 'Make the link'))];
      },
    },
  };

  /** The one time the whole link is shown. */
  function made(d, { secret, until, times }) {
    const address = linkTo(location.origin, secret); let pic = null; try { pic = qrPicture(address); pic.setAttribute('aria-label', 'QR code for the link'); } catch { /* (an address too long for the picture) */ }
    say(''); scrollTo(0, 0);
    document.querySelector('main').replaceChildren(head('Your link', { up: ['doc', d.id], about: 'It is shown only now. Copy or send it before you go on.' }), el('section', { className: 'card' },
      el('input', { value: address, readOnly: true, 'aria-label': 'The link', className: 'wide', onfocus: e => e.target.select() }), el('div', { className: 'row' }, btn('copy', 'Copy', () => copied(address), 'go'), el('a', { className: 'button', href: mailTo(address, day(until)) }, ico('send'), el('span', {}, 'Send by mail'))),
      el('p', { className: 'soft' }, `Until ${day(until)}${times ? `, ${times === 1 ? 'once' : `${times} times`}` : ''}. To open the file, people still sign in.`), onlyHere() ? el('div', { className: 'line' }, ico('computer'), el('span', { className: 'grow' }, el('b', {}, 'It works on this computer only'), el('small', {}, 'This address cannot be reached from another one yet.'))) : pic), btn('check', 'Done', () => move('doc', d.id)));
  }
};
