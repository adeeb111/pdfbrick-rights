/* Assistants: an AI or a script that looks after access for someone, and what waits for a yes (src/parts/assistants.mjs). */
import { btn, el, empty, field, go, ico, say, sure, tag, tiles } from '/ui.js';
import { tickList } from '/parts/collections.js';

/* (the key of a new one, between making it and showing it once) */
let made = null;

export default ({ api, act, head, line, link, me, day, clock, count, endOf, copyAddress }) => {
  const DAYS = [['30', 'clock', '30 days'], ['90', 'calendar', '90 days'], ['365', 'calendar', '1 year']], ask = (path, v = {}) => api('GET', `${path}?${new URLSearchParams(Object.entries(v).filter(x => x[1]))}`);
  const MAY = { look: ['read', 'Looks things up'], suggest: ['help', 'Suggests changes'], small: ['check', 'Makes small changes'] };
  const STATE = { waiting: ['clock', 'Waiting'], done: ['check', 'Done'], refused: ['close', 'No'], ended: ['clock', 'Over'] };
  /* (the server writes times in one way for everyone; here they are shown as this person's own) */
  const times = s => s.replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, t => `${day(Date.parse(t))}, ${clock(Date.parse(t))}`);
  const names = n => `${n.names.join(', ')}${n.people > n.names.length ? ` and ${n.people - n.names.length} more` : ''}`;
  /** The assistant's own words, always marked as such and only ever as text. */
  const itsWords = p => el('section', { className: 'card' }, el('div', { className: 'line' }, ico('annotate'), el('span', { className: 'grow' }, el('small', {}, `Its reason, in its own words (${p.name})`), el('q', {}, p.reason))));
  /** A list that comes in parts. */
  const lines = (first, name, path, row, words) => {
    const box = el('section', { className: 'card' }, first[name].map(row)); let next = first.next;
    const more = btn('clock', words, async () => { more.disabled = true; try { const r = await ask(path, { after: next }); box.append(...r[name].map(row)); next = r.next; more.hidden = next === null; } catch (x) { say(x.message, true); } finally { more.disabled = false; } }); more.hidden = next === null;
    return [box, more];
  };
  const planLine = p => link(['suggestion', p.id], 'line', ico(p.state === 'waiting' ? 'ai' : STATE[p.state][0]), el('span', { className: 'grow' }, el('b', {}, `${p.name}${p.own ? '' : ` (assistant of ${p.maker})`}`), el('small', {}, `${count(p.effect.people, 'person', 'people')}, ${count(p.effect.documents, 'document', 'documents')}. ${day(p.at)}, ${clock(p.at)}`)), p.state === 'waiting' ? null : tag(...STATE[p.state], p.state === 'done' ? '' : 'off'), ico('forward'));
  /** What it does to who can open what, counted by the server. */
  const numbers = (e, done) => {
    const row = (icon, n, title) => n.people ? el('div', { className: 'line' }, ico(icon), el('span', { className: 'grow' }, el('b', {}, `${count(n.people, 'person', 'people')} ${title}`), el('small', {}, `${count(n.documents, 'document', 'documents')}: ${names(n)}`))) : null;
    return el('section', { className: `card${e.lose.people ? ' warned' : ''}` }, el('h2', {}, done ? 'What it changed' : 'What a yes does'), row('lock', e.lose, 'can no longer open something'), row('unlock', e.gain, 'can open something new'), row('edit', e.other, 'may do more or less than now'), row('warn', e.still, 'can still open it another way'),
      e.people ? null : el('p', { className: 'soft' }, 'Right now this changes nothing for anybody.'), e.cut ? el('p', { className: 'soft' }, 'This touches so many that not all were counted. It may be more.') : null);
  };
  const stepCard = (s, i) => el('section', { className: 'card' }, el('div', { className: 'line' }, ico(s.icon), el('span', { className: 'grow' }, el('b', {}, `${i + 1}. ${s.title}`), el('small', {}, times(s.text)))),
    s.people ? el('span', { className: 'tags' }, s.everyone ? tag('people', 'Everyone') : null, s.people.map(n => tag('person', n)), s.morePeople ? tag('people', `${s.morePeople} more`) : null, s.groups.map(g => tag('group', `${g.name} (${g.members})`)), s.moreGroups ? tag('group', `${s.moreGroups} more`) : null) : null,
    el('details', { open: s.documents <= 5 }, el('summary', {}, count(s.documents, 'document', 'documents')), s.docs.map(d => d.id ? link(['doc', d.id], 'line', ico('doc'), el('b', { className: 'grow' }, d.title), ico('forward')) : el('div', { className: 'line' }, ico('doc'), el('span', { className: 'grow' }, d.title))), s.documents > s.docs.length ? el('p', { className: 'soft' }, `And ${s.documents - s.docs.length} more.`) : null));

  return {
    nav: [['assistants', 'ai', 'Assistants', 'author']], under: { 'assistant-new': 'assistants', 'assistant-key': 'assistants', suggestions: 'assistants', suggestion: 'assistants' },
    did: { 'assistant made': ['plus', 'made an assistant'], 'assistant switched off': ['power', 'switched an assistant off'], 'looked things up': ['read', 'looked things up'], 'suggested a change': ['ai', 'suggested a change'], 'made a small change by itself': ['ai', 'made a small change by itself'], 'said yes to an assistant': ['check', 'said yes to what an assistant suggested'], 'said no to an assistant': ['close', 'said no to what an assistant suggested'] },
    docsCards: () => [el('section', { className: 'card' }, line('ai', 'Assistants', 'An AI or a script that helps with access', ['assistants']))],
    async homeCards() {
      if (me().role === 'reader') return [];
      const { n } = await api('GET', 'assistants/plans/waiting');
      return n ? [el('section', { className: 'card' }, line('ai', 'Waiting for your yes', `${count(n, 'change', 'changes')} from your assistant`, ['suggestions']))] : [];
    },
    pages: {
      async assistants() {
        const first = await ask('assistants'), row = a => {
          const over = !a.on, state = a.off ? ['power', 'Switched off', 'off'] : a.until <= Date.now() ? ['clock', `Ended ${day(a.until)}`, 'off'] : over ? ['power', 'Its person is off', 'off'] : ['calendar', `Until ${day(a.until)}`];
          return el('div', { className: `line who${over ? ' faint' : ''}` }, ico('ai'), el('span', { className: 'grow' }, el('b', {}, a.name), el('small', {}, `${a.own ? '' : `For ${a.by}. `}${a.last ? `Last used ${day(a.last)}, ${clock(a.last)}` : 'Not used yet'}`),
            el('span', { className: 'tags' }, tag(...MAY[a.may]), a.may === 'small' ? tag('people', `${a.people} a day`) : null, a.only ? tag('doc', 'Only some documents') : null, tag(...state))),
            a.off ? null : btn('power', 'Switch off', act(async () => { if (!await sure('power', `Switch ${a.name} off?`, 'Its key stops working at once, for good. What waits for a yes is dropped.', 'Switch off')) return false; await api('POST', `assistants/${a.id}/off`); }, `${a.name} is off.`)));
        };
        return [head('Assistants', { up: ['docs'], about: 'An AI or a script that helps you with who may open what.', action: link(['assistant-new'], 'button go', ico('plus'), el('span', {}, 'Add')) }),
          first.assistants.length ? lines(first, 'assistants', 'assistants', row, 'More') : empty('ai', 'No assistants yet', 'It can look things up, and suggest changes that wait for your yes.'),
          el('section', { className: 'card' }, line('clock', 'What they suggested', 'Waiting, done and refused', ['suggestions'])),
          el('section', { className: 'card' }, el('div', { className: 'line' }, ico('shield'), el('span', { className: 'grow' }, el('b', {}, 'What no assistant can do'), el('small', {}, 'Open documents, change accounts, or say yes to itself'))))].flat();
      },
      async 'assistant-new'() {
        const docs = new Set(), sets = new Set(), chosen = box => box.querySelector('input:checked').value;
        const { collections } = await ask('collections');
        const may = tiles('may', [['look', 'read', 'Look things up', 'It changes nothing'], ['suggest', 'help', 'Suggest changes', 'Each one waits for your yes'], ['small', 'check', 'Small changes by itself', 'All others wait for your yes']], { chosen: ['suggest'], onchange: () => fit() });
        const people = tiles('people', [['1', 'person', '1 person a day'], ['3', 'people', '3 people a day'], ['10', 'people', '10 people a day']], { small: true, chosen: ['3'] }), alone = el('div', {}, people, el('p', { className: 'soft' }, 'It may let this many read, if they had nothing before. Never more than reading.'));
        const where = tiles('where', [['all', 'doc', 'All I look after', 'Also what comes later'], ['some', 'settings', 'Only some', 'You tick them']], { chosen: ['all'], onchange: () => fit() });
        const until = tiles('until', [...DAYS, ['date', 'calendar', 'A date']], { small: true, chosen: ['90'], onchange: () => fit() }), date = el('input', { type: 'date', 'aria-label': 'The last day' });
        const setBox = collections.length ? el('section', { className: 'card' }, el('h2', {}, 'Collections'), tiles('set', collections.map(c => [c.id, 'copy', c.name, count(c.documents, 'document', 'documents')]), { many: true, small: true, onchange: e => { if (e.target.checked) sets.add(e.target.value); else sets.delete(e.target.value); } })) : null;
        const list = await tickList(v => ask('docs', v), d => docs.has(d.id), (id, on) => { if (on) docs.add(id); else docs.delete(id); }), some = el('div', { className: 'part' }, setBox, list);
        const fit = () => { alone.hidden = chosen(may) !== 'small'; some.hidden = chosen(where) !== 'some'; date.hidden = chosen(until) !== 'date'; date.required = !date.hidden; }; fit();
        return [head('Add an assistant', { up: ['assistants'], about: 'It acts for you, and never can do more than you.' }), el('form', { onsubmit: act(async f => {
          const u = chosen(until); let end; if (u === 'date') { const [y, m, d] = date.value.split('-').map(Number); end = endOf(new Date(y, m - 1, d)); } else end = Date.now() + Number(u) * 86_400_000;
          if (chosen(where) === 'some' && !docs.size && !sets.size) throw new Error('Tick the documents or collections first.');
          made = await api('POST', 'assistants', { name: f.get('name').trim(), may: chosen(may), ...(chosen(may) === 'small' && { people: Number(chosen(people)) }), until: end, ...(chosen(where) === 'some' && { documents: [...docs], collections: [...sets] }) });
        }, null, ['assistant-key']) },
          el('section', { className: 'card' }, field('ai', 'Name', { name: 'name', required: true, maxLength: 40, autocomplete: 'off', placeholder: 'Office helper' })),
          el('section', { className: 'card' }, el('h2', {}, 'What it may do'), may, alone),
          el('section', { className: 'card' }, el('h2', {}, 'Which documents'), where), some,
          el('section', { className: 'card' }, el('h2', {}, 'Until when'), until, date), go('check', 'Make its key'))];
      },
      /** Shown once: after this drawing it is nowhere but where it was copied to. */
      async 'assistant-key'() {
        const a = made; made = null;
        if (!a) return [head('Its key', { up: ['assistants'] }), empty('key', 'The key was shown once', 'Lost it? Switch the assistant off and make a new one.')];
        const setup = JSON.stringify({ mcpServers: { 'pdfbrick-rights': { command: 'node', args: ['/path/to/assistant.mjs'], env: { RIGHTS_URL: location.origin, RIGHTS_ASSISTANT_KEY: a.secret } } } }, null, 2);
        const row = (icon, label, text) => el('div', { className: 'line' }, ico(icon), el('span', { className: 'grow' }, el('label', {}, el('small', {}, label), el('input', { value: text, readOnly: true, className: 'wide', onfocus: e => e.target.select() }))), el('button', { type: 'button', className: 'round', 'aria-label': `Copy: ${label}`, onclick: () => copyAddress(text) }, ico('copy')));
        return [head(`The key of ${a.name}`, { up: ['assistants'], about: `Shown only now. It works until ${day(a.until)}.` }),
          el('section', { className: 'card' }, row('key', 'Key', a.secret), row('web', 'Address', location.origin), el('p', { className: 'soft safe' }, ico('shield'), 'Treat it like a password. Never put it in a mail or a chat.')),
          el('section', { className: 'card' }, el('div', { className: 'line' }, ico('computer'), el('span', { className: 'grow' }, el('b', {}, 'For an AI app on your computer'), el('small', {}, 'Paste this into its settings for tools (MCP)'))), el('details', {}, el('summary', {}, 'Show the settings'), el('pre', { className: 'paper' }, setup), el('p', { className: 'soft' }, 'The file assistant.mjs comes with this server. The README says how.')), btn('copy', 'Copy the settings', () => copyAddress(setup))),
          link(['assistants'], 'button go', ico('check'), el('span', {}, 'I have the key'))];
      },
      async suggestions() {
        const [now, old] = await Promise.all([ask('assistants/plans'), ask('assistants/plans', { old: '1' })]);
        return [head('Waiting for a yes', { up: ['assistants'], about: 'What assistants suggest. Nothing happens until you say yes.' }), now.plans.length ? lines(now, 'plans', 'assistants/plans', planLine, 'More') : empty('check', 'Nothing is waiting', 'When an assistant suggests a change, it shows here.'),
          old.plans.length ? el('details', {}, el('summary', {}, 'Earlier ones'), old.plans.map(planLine), old.next ? el('p', { className: 'soft' }, 'Older ones are in the history.') : null) : null].flat();
      },
      async suggestion(id) {
        const p = await api('GET', `assistants/plans/${id}`), waits = p.state === 'waiting', e = p.effect, answer = v => api('POST', `assistants/plans/${id}/answer`, v);
        const how = p.alone ? 'It made this small change by itself' : p.state === 'done' ? `${p.by} said yes` : p.state === 'refused' ? `${p.by} said no` : 'Nobody answered in time, or the assistant is off';
        return [head(`${p.name} suggests`, { up: ['suggestions'], about: `An assistant of ${p.maker}, ${day(p.at)}, ${clock(p.at)}` }),
          waits ? null : el('section', { className: 'card' }, el('div', { className: 'line' }, ico(STATE[p.state][0]), el('span', { className: 'grow' }, el('b', {}, how), p.answered ? el('small', {}, `${day(p.answered)}, ${clock(p.answered)}`) : null))),
          itsWords(p), p.problem ? el('section', { className: 'card warned' }, el('div', { className: 'line' }, ico('warn'), el('span', { className: 'grow' }, el('b', {}, 'You cannot say yes to this'), el('small', {}, p.problem)))) : p.state === 'refused' || p.state === 'ended' ? null : numbers(e, !waits),
          p.preview?.devices ? el('section', { className: 'card warned' }, el('div', { className: 'line' }, ico('offline'), el('span', { className: 'grow' }, el('b', {}, `${count(p.preview.devices, 'device', 'devices')} can read on without internet`), p.preview.until ? el('small', {}, `Until ${day(p.preview.until)}, ${clock(p.preview.until)}`) : null))) : null,
          el('h2', {}, count(p.steps.length, 'step', 'steps')), ...p.steps.map(stepCard),
          waits ? el('div', { className: 'two' }, btn('close', 'No', act(() => answer({ yes: false }), 'Refused. Nothing was changed.', ['suggestions'])), p.problem ? null : btn('check', 'Yes, do all of it', act(async () => {
            if (e.lose.people && !await sure('lock', `${count(e.lose.people, 'person loses', 'people lose')} access`, `${names(e.lose)} can no longer open something.`, 'Yes, do it')) return false;
            await answer({ yes: true, seen: p.seen });
          }, 'Done, all of it.', ['suggestions']), 'go')) : null];
      },
    },
  };
};
