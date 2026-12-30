/* Limits on a document, a pause, and the lockdown (src/parts/control.mjs). */
import { btn, el, empty, face, field, go, ico, say, sure, tag, tiles } from '/ui.js';
import { tickList } from '/parts/collections.js';

export default ({ api, act, head, line, link, toggle, move, me, day, clock, count, oneDoc }) => {
  const DAY = 86_400_000, ask = (path, v = {}) => api('GET', `${path}?${new URLSearchParams(Object.entries(v).filter(x => x[1]))}`), often = n => n === 1 ? 'Once' : `${n} times`;
  /* (0 is "no limit" given by name, null nothing of its own) */
  const tags = l => [l.paused ? tag('power', 'Paused', 'off') : null, l.from ? tag('calendar', `From ${day(l.from)}, ${clock(l.from)}`) : null, l.days ? tag('clock', `${count(l.days, 'day', 'days')} each`) : null, l.times ? tag('read', often(l.times)) : null, [l.from, l.days, l.times].includes(0) ? tag('forever', 'Fewer limits') : null].filter(Boolean);
  const words = l => [l.from && `From ${day(l.from)}`, l.days && `${count(l.days, 'day', 'days')} each`, l.times && often(l.times).toLowerCase()].filter(Boolean).join(', ');
  const local = ms => { const d = new Date(ms), two = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}T${two(d.getHours())}:${two(d.getMinutes())}`; };
  /** Quick choices, and a field for anything else that shows only when it is asked for. `value()` is what was chosen. */
  const choice = (name, list, now, input, read) => {
    const at = now === null ? list[0][0] : list.some(x => x[0] === String(now)) ? String(now) : 'own', fit = () => { input.hidden = box.querySelector('input:checked').value !== 'own'; const i = input.querySelector?.('input') ?? input; i.required = !input.hidden; i.disabled = input.hidden; };
    const box = tiles(name, list, { small: true, chosen: [at], onchange: () => fit() }); fit();
    return { box, value: () => { const v = box.querySelector('input:checked').value; return v === 'same' ? null : v === 'own' ? read() : Number(v); } };
  };
  const number = (icon, label, name, now, max) => { const f = field(icon, label, { name, type: 'number', min: 1, max, step: 1, inputMode: 'numeric', value: now || '' }); return [f, () => Number(f.querySelector('input').value)]; };
  const pause = (id, about, who, on) => toggle('power', 'Paused', about, on, async v => { if (v && !await sure('power', who.name || who.group ? `Pause it for ${who.name ?? who.group}?` : 'Pause it for everyone?', 'They cannot open it until you switch this off. Nothing they were given is lost.', 'Pause')) return; await api('POST', `docs/${id}/limits`, { ...who, paused: v }); say(v ? 'Paused.' : 'It can be opened again.'); });

  return {
    under: { limits: 'docs', limited: 'docs', lockdown: 'docs' },
    did: { paused: ['power', 'paused it'], 'pause ended': ['power', 'ended the pause'], 'limits changed': ['clock', 'changed the limits'], 'counted from the start': ['clock', 'started the count again'], 'locked down': ['lock', 'shut documents in an emergency'], 'lockdown lifted': ['unlock', 'ended the emergency'], 'shut in an emergency': ['lock', 'shut it in an emergency'], 'opened after an emergency': ['unlock', 'opened it after the emergency'] },
    async homeCards() {
      const l = await api('GET', 'control/lockdown'); if (!l.on) return [];
      const admin = me().role === 'admin', what = l.all ? 'All documents are closed' : `${count(l.documents, 'document is', 'documents are')} closed`;
      return [el('section', { className: 'card warned' }, el('div', { className: 'head' }, el('span', { className: 'big' }, ico('lock')), el('div', { className: 'grow' }, el('h1', {}, what), el('p', { className: 'soft' }, admin ? l.reason : 'Only for the moment. Try again later.'))), admin ? link(['lockdown'], 'button go', ico('unlock'), el('span', {}, 'Look at it or end it')) : null)];
    },
    docsCards: () => me().role === 'admin' ? [el('section', { className: 'card' }, line('lock', 'Emergency', 'Close all documents at once, or some', ['lockdown']))] : [],
    async docCards(d) {
      const l = await ask(`docs/${d.id}/limits`);
      return [l.shut ? el('section', { className: 'card warned' }, me().role === 'admin' ? line('lock', 'Closed in an emergency', 'Nobody can open it, not even you', ['lockdown']) : el('div', { className: 'line' }, ico('lock'), el('span', { className: 'grow' }, el('b', {}, 'Closed in an emergency'), el('small', {}, 'Someone who manages the server did this. Nobody can open it now')))) : null,
        el('section', { className: 'card' }, el('h2', {}, 'Limits'), pause(d.id, `Only ${d.owner} can still open it`, {}, l.paused), line('calendar', 'Limits for everyone', words(l) || 'From when, how long, how often', ['limits', d.id]), line('person', 'Limits for one of them', 'A person or a group', ['limited', d.id]))];
    },
    pages: {
      /** Everyone who has something to do with the document, to choose whose limits to look at. */
      async limited(id) {
        const [d, first] = await Promise.all([oneDoc(id), ask(`docs/${id}/limits/people`)]); let last = first;
        const row = p => link(['limits', id, p.group ? 'group' : 'person', p.name], 'line', face(p.name, p.group), el('span', { className: 'grow' }, el('b', {}, p.name), el('small', {}, p.group ? 'Everyone in this group' : p.used ? `Opened ${often(p.used).toLowerCase()}, first on ${day(p.first)}` : 'Not opened yet'), el('span', { className: 'tags' }, tags(p))), ico('forward'));
        const box = el('section', { className: 'card' }, first.people.map(row)), more = btn('clock', 'More people', async () => { more.disabled = true; try { last = await ask(`docs/${id}/limits/people`, { after: last.people.at(-1).id }); box.append(...last.people.map(row)); more.hidden = !last.more; } catch (x) { say(x.message, true); } finally { more.disabled = false; } }); more.hidden = !first.more;
        return [head('Whose limits?', { up: ['doc', id], about: d.title }), first.people.length ? box : empty('people', 'Nobody yet', 'First let someone open it.'), more,
          el('form', { className: 'card row', onsubmit: async e => { e.preventDefault(); await move('limits', id, 'person', new FormData(e.target).get('name').trim()); } }, el('span', { className: 'in grow' }, ico('person'), el('input', { name: 'name', required: true, maxLength: 80, placeholder: 'Someone else', 'aria-label': 'Name of someone else', autocomplete: 'off' })), el('button', {}, 'Choose'))];
      },
      /** The limits of the document, or of one person or group on it. */
      async limits(id, kind, name) {
        const who = kind === 'group' ? { group: name } : kind === 'person' ? { name } : {}, one = kind === 'person', [d, l] = await Promise.all([oneDoc(id), ask(`docs/${id}/limits`, who)]);
        /* (a person has what everyone has until they are given something of their own) */
        const same = text => one ? [['same', 'group', 'Like the others', text]] : [], date = el('input', { type: 'datetime-local', name: 'date', 'aria-label': 'Opens on', value: l.from ? local(l.from) : '' }), [dayBox, dayOf] = number('clock', 'Days', 'own-days', l.days, 3650), [timeBox, timeOf] = number('read', 'Times', 'own-times', l.times, 1000);
        const from = choice('from', [...same(l.others?.from ? `${day(l.others.from)}, ${clock(l.others.from)}` : 'Right away'), ['0', 'unlock', 'Right away'], ['own', 'calendar', 'A date and time']], l.from, date, () => new Date(date.value).getTime());
        const days = choice('days', [...same(l.others?.days ? count(l.others.days, 'day', 'days') : 'No end'), ['0', 'forever', 'No end'], ['1', 'clock', '1 day'], ['7', 'clock', '1 week'], ['30', 'calendar', '30 days'], ['own', 'settings', 'I choose']], l.days, dayBox, dayOf);
        const times = choice('times', [...same(l.others?.times ? often(l.others.times) : 'As often as they like'), ['0', 'forever', 'No limit'], ['1', 'read', 'Once'], ['3', 'read', '3 times'], ['10', 'read', '10 times'], ['own', 'settings', 'I choose']], l.times, timeBox, timeOf);
        return [head(name ? `Limits for ${l.name}` : 'Limits for everyone', { up: name ? ['limited', id] : ['doc', id], face: name ? face(l.name, !one) : undefined, about: d.title }),
          name ? el('section', { className: 'card' }, pause(id, one ? 'Shuts only them out' : 'Shuts everyone in the group out', who, l.paused),
            one ? el('div', { className: 'line who' }, ico('read'), el('span', { className: 'grow' }, el('b', {}, l.most ? `Opened ${often(l.most).toLowerCase()}` : 'Not opened since the count began'), l.first ? el('small', {}, `Their days count from ${day(l.first)}`) : null), l.first ? btn('clock', 'Start again', act(async () => { if (!await sure('clock', `Start again for ${l.name}?`, 'Their openings count from zero and their days begin today.', 'Start again')) return false; await api('POST', `docs/${id}/limits/again`, { name }); }, 'Counted from the start.')) : null) : null) : null,
          el('form', { onsubmit: act(async () => {
            const v = { from: from.value(), days: days.value(), times: times.value() }; if (Number.isNaN(v.from)) throw new Error('Choose a date and a time.');
            /* (said before it shuts out someone who has it now) */
            const out = [v.from > Date.now() && v.from !== l.from && `Nobody it counts for can open it before ${day(v.from)}, ${clock(v.from)}.`, ((v.days && v.days !== l.days && l.first && l.first + v.days * DAY <= Date.now()) || (v.times && v.times !== l.times && l.most >= v.times)) && 'Someone has reached this limit already and is shut out at once.'].filter(Boolean);
            if (out.length && !await sure('lock', 'This shuts people out', out.join(' '), 'Save')) return false;
            await api('POST', `docs/${id}/limits`, { ...who, ...v });
          }, 'Saved.', name ? ['limited', id] : ['doc', id]) },
            el('section', { className: 'card' }, el('h2', {}, 'Opens from'), from.box, date),
            el('section', { className: 'card' }, el('h2', {}, 'How long'), el('p', { className: 'soft' }, 'Counted for each person from their own first opening.'), days.box, dayBox),
            el('section', { className: 'card' }, el('h2', {}, 'How often each may open it'), times.box, timeBox, el('p', { className: 'soft' }, `Again on the same device within ${l.minutes} minutes counts once. With this limit it needs internet.`)),
            one ? null : el('p', { className: 'soft' }, `Between groups and the document, the strictest counts. ${d.owner} has no limits.`), go('check', 'Save'))];
      },
      async lockdown() {
        const l = await api('GET', 'control/lockdown'), docs = l.on && !l.all ? await ask('control/lockdown/docs') : null, chosen = new Set();
        const card = l.on ? el('section', { className: 'card warned' }, el('div', { className: 'head' }, el('span', { className: 'big' }, ico('lock')), el('div', { className: 'grow' }, el('h2', {}, l.all ? 'All documents are closed' : `${count(l.documents, 'document is', 'documents are')} closed`), el('p', { className: 'soft' }, l.reason), el('small', {}, `${l.by}, ${day(l.at)}, ${clock(l.at)}`))),
          docs ? docs.docs.map(d => link(['doc', d.id], 'line', ico('lock'), el('b', { className: 'grow' }, d.title), ico('forward'))) : null, docs?.more ? el('p', { className: 'soft' }, 'And more.') : null,
          btn('unlock', 'End the emergency', act(async () => { if (!await sure('unlock', 'Open them again?', 'Everyone has again what they had before.', 'Open again')) return false; await api('POST', 'control/lockdown', { on: false }); }, 'Open again.', ['home']), 'go')) : null;
        const top = head('Emergency', { up: ['docs'], about: l.on ? 'It is on now.' : 'Close documents at once, also for whoever shared them.' }); if (l.all) return [top, card];
        const list = await tickList(v => ask('docs', v), d => chosen.has(d.id), (id, on) => { if (on) chosen.add(id); else chosen.delete(id); }), what = tiles('what', [['all', 'lock', 'All documents', 'The whole server'], ['some', 'doc', l.on ? 'Some more' : 'Only some', 'You tick them']], { chosen: ['all'], onchange: () => fit() });
        const all = () => what.querySelector('input:checked').value === 'all', fit = () => { list.hidden = all(); }; fit();
        return [top, card, el('form', { onsubmit: act(async f => {
          if (!all() && !chosen.size) throw new Error('Tick the documents first.');
          if (!await sure('lock', all() ? 'Close all documents?' : `Close ${count(chosen.size, 'document', 'documents')}?`, 'Nobody can open them until an admin ends it. Nothing they were given is lost.', 'Close now')) return false;
          await api('POST', 'control/lockdown', { on: true, all: all(), ...(all() ? {} : { docs: [...chosen] }), reason: f.get('reason') });
        }, 'Closed.', ['home']) }, el('section', { className: 'card' }, el('h2', {}, 'What to close'), what), list, el('section', { className: 'card' }, field('edit', 'Why (only admins see this)', { name: 'reason', required: true, maxLength: 200, autocomplete: 'off', value: l.reason ?? '' })), go('lock', 'Close now'))];
      },
    },
  };
};
