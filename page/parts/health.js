/* "Is everything well?", for admins; on the first screen only when something needs care. */
import { btn, el, ico, tag } from '/ui.js';

export default ({ api, act, head, line, me, day, clock, count }) => {
  const size = n => { for (const [u, f] of [['GB', 1024 ** 3], ['MB', 1024 ** 2]]) if (n >= f) return `${(n / f).toFixed(n >= 10 * f ? 0 : 1)} ${u}`; return `${Math.max(1, Math.round(n / 1024))} KB`; };
  const room = (x, what) => [`${what}: ${x.bytes === null ? 'not reachable' : `${size(x.bytes)} free`}`, x.bytes === null ? 'Look whether this folder is there and can be read.' : x.care ? 'Too little. Make room on this disk soon.' : 'Enough room.'];
  /* each: picture, what it is, what to do, and where to do it */
  const SAYS = {
    database: x => ['save', x.ok === false ? 'The database is damaged' : x.ok ? 'The database is in order' : 'The database is not checked yet', x.ok === false ? 'Stop the server and restore the last backup.' : `${size(x.bytes)}${x.at ? `, checked ${day(x.at)}, ${clock(x.at)}` : ', a check takes a moment'}`],
    backup: x => ['shield', x.problem ? 'The last backup failed' : x.at ? `Last backup: ${day(x.at)}` : 'No backup yet', x.problem ?? (x.oldKeys ? 'The main key was changed after it. Make a new one.' : x.care ? 'Make one now. Without it, a broken server loses all.' : x.daily ? 'It worked. A new one is made every day.' : 'You make them by hand. Do it every week.'), ['backup']],
    disk: x => ['computer', ...room(x, 'Disk of the server')], backupdisk: x => ['computer', ...room(x, 'Disk for backups')],
    https: x => ['lock', x.https ? 'The way here is protected' : 'Only for this computer', x.https ? 'Others on the way cannot read along (https).' : 'Other computers can use it only with https.', x.https ? null : ['how']],
    admins: x => ['people', count(x.n, 'person manages this', 'people manage this'), x.care ? 'Make a second one, in case one cannot sign in.' : 'If one cannot sign in, another can help.', ['people']],
    codes: x => ['phone', `${x.n} of ${x.of} use a phone code`, x.bare ? `${count(x.bare, 'manager has', 'managers have')} none. Each adds it on their account page.` : 'Everyone who manages this has one.', ['account']],
    running: x => ['power', `Running since ${day(x.since)}, ${clock(x.since)}`, `Version ${x.version}`],
  };
  const draw = r => { const care = r.list.filter(x => x.care), rows = l => l.map(x => { const [icon, title, text, where] = SAYS[x.id](x); return el('div', { className: 'line who' }, ico(icon), el('span', { className: 'grow' }, el('b', {}, title), el('small', {}, text)), tag(x.care ? 'warn' : 'check', x.care ? 'Needs care' : 'Good', x.care ? 'off' : ''), x.care && where ? el('a', { className: 'button', href: `#${where[0]}` }, ico('forward'), 'Go there') : null); });
    return [head(care.length ? `${count(care.length, 'thing needs', 'things need')} care` : 'Everything is well', { up: ['people'] }), care.length ? el('section', { className: 'card warned' }, rows(care)) : null, el('section', { className: 'card' }, rows(r.list.filter(x => !x.care))),
      btn('shield', 'Check the database now', act(() => api('POST', 'health/check', {}), 'Checked.'))]; };
  return {
    pages: { health: async () => draw(await api('GET', 'health/all?wait=1')) }, nav: [['health', 'shield', 'Health', 'admin']],
    peopleCards: () => [el('section', { className: 'card' }, line('shield', 'Is everything well?', 'Database, disk, backup and more', ['health']))],
    homeCards: async () => { if (me().role !== 'admin') return []; /* (the first screen must come up even when this does not) */ const r = await api('GET', 'health/all').catch(() => null); if (!r) return []; const bad = r.list.filter(x => r.first.includes(x.id)); if (!bad.length) return []; const [, title, text] = SAYS[bad[0].id](bad[0]); return [el('section', { className: 'card warned' }, line('warn', title, bad.length > 1 ? `And ${bad.length - 1} more. See what to do` : text, ['health']))]; },
  };
};
