/* What a new person starts with: nothing, what a colleague has, or a saved profile. Only groups; never the right to manage. */
import { btn, el, empty, face, field, go, ico, sure, tiles } from '/ui.js';

const DOES = [['reader', 'read', 'Reads', 'Opens what others share'], ['author', 'send', 'Shares', 'Protects documents too']];

export default ({ api, act, head, line, link, count }) => {
  const named = l => (l.length > 6 ? `${l.slice(0, 6).join(', ')} and ${l.length - 6} more` : l.join(', '));
  async function form(id) {
    const [{ profiles }, { groups }] = await Promise.all([api('GET', 'profiles'), api('GET', 'groups')]), p = id === 'new' ? null : profiles.find(x => x.id === id); if (!p && id !== 'new') throw new Error('This profile is not here any more.');
    const on = new Set(p?.groups.map(g => g.id)), box = el('div', { className: 'picks' }), role = tiles('role', DOES, { chosen: [p?.role ?? 'reader'] });
    /* (the chosen ones stay in sight, whatever is typed) */
    const draw = (w = '') => box.replaceChildren(...groups.filter(g => on.has(g.id) || g.name.toLowerCase().includes(w)).sort((a, b) => on.has(b.id) - on.has(a.id)).slice(0, Math.max(40, on.size)).map(g => el('button', { type: 'button', className: 'pick', 'aria-pressed': String(on.has(g.id)), onclick: () => { if (!on.delete(g.id)) on.add(g.id); draw(w); } }, face(g.name, true), g.name))); draw();
    return [head(p ? p.name : 'New profile', { up: ['profiles'], about: 'For everyone who starts the same way.' }), el('form', { onsubmit: act(async f => { await api('POST', 'profiles', { ...(p && { id }), name: f.get('name'), role: role.querySelector('input:checked')?.value ?? 'reader', groups: [...on] }); }, 'Saved.', ['profiles']) },
      el('section', { className: 'card' }, field('name', 'Name', { name: 'name', value: p?.name ?? '', required: true, maxLength: 80, placeholder: 'Teacher', autocomplete: 'off' })),
      el('section', { className: 'card' }, el('h2', {}, 'What they do here'), role),
      el('section', { className: 'card' }, el('h2', {}, 'Their groups'), groups.length > 40 ? el('span', { className: 'in' }, ico('search'), el('input', { type: 'search', placeholder: 'Find a group', 'aria-label': 'Find a group', oninput: e => draw(e.target.value.trim().toLowerCase()) })) : null, groups.length ? box : el('p', { className: 'soft' }, 'There are no groups yet. Make one first.')), go('check', 'Save')),
    p ? el('section', { className: 'card' }, line('trash', 'Remove this profile', 'Nobody loses anything', act(async () => { if (!await sure('trash', `Remove ${p.name}?`, 'People who started with it keep what they have.', 'Remove')) return false; await api('DELETE', `profiles/${id}`); }, 'Profile removed.', ['profiles']))) : null].filter(Boolean);
  }
  return {
    pages: {
      async profiles() {
        const { profiles } = await api('GET', 'profiles');
        return [head('Profiles', { up: ['people'], about: 'What a new person starts with.', action: link(['profile', 'new'], 'button go', ico('plus'), el('span', {}, 'New profile')) }),
          profiles.length ? el('section', { className: 'card' }, profiles.map(p => link(['profile', p.id], 'line', ico(p.role === 'author' ? 'send' : 'read'), el('span', { className: 'grow' }, el('b', {}, p.name), el('small', {}, p.groups.length ? named(p.groups.map(g => g.name)) : 'No group yet')), ico('forward')))) : empty('people', 'No profiles yet', 'For example Teacher, Pupil or Volunteer. You choose one when you add a person.')];
      },
      profile: form,
    },
    under: { profiles: 'people', profile: 'people' },
    peopleCards: () => [el('section', { className: 'card' }, line('copy', 'Profiles', 'What a new person starts with', ['profiles']))],
    /** In the form of Add a person. */
    async addFields() {
      const [{ profiles }, { groups }, { users }] = await Promise.all([api('GET', 'profiles'), api('GET', 'groups'), api('GET', 'users')]); if (!groups.length && !profiles.length) return null;
      let way = '', like = null; const told = el('p', { className: 'soft', role: 'status' }), picks = el('div', { className: 'picks' }), input = el('input', { type: 'search', placeholder: 'Type a name', 'aria-label': 'Same groups as', autocomplete: 'off' }), who = el('div', { className: 'stack', hidden: true });
      const inOf = name => groups.filter(g => g.members.includes(name)).map(g => g.name), known = users.filter(u => u.active);
      const tell = () => { const p = profiles.find(x => x.id === way), l = p ? p.groups.map(g => g.name) : like ? inOf(like) : null; who.hidden = way !== 'like'; told.textContent = !l ? '' : l.length ? `Will be in ${count(l.length, 'group', 'groups')}: ${named(l)}.` : p ? 'This profile has no group yet.' : `${like} is in no group. Compare can give single documents later.`; };
      const offer = () => { const w = input.value.trim().toLowerCase(); picks.replaceChildren(...known.filter(u => u.name.toLowerCase().includes(w)).slice(0, 12).map(u => el('button', { type: 'button', className: 'pick', 'aria-pressed': String(u.name === like), onclick: () => { like = u.name; offer(); tell(); } }, face(u.name), u.name))); }; input.addEventListener('input', offer); offer();
      who.append(el('span', { className: 'in' }, ico('search'), input), picks);
      const choice = tiles('start', [['', 'person', 'Nothing yet', 'You choose later'], ['like', 'people', 'Same as someone', 'The groups of a colleague'], ...profiles.map(p => [p.id, 'copy', p.name, count(p.groups.length, 'group', 'groups')])], { chosen: [''], onchange: e => {
        way = e.target.value; const p = profiles.find(x => x.id === way), form = p && choice.closest?.('form'); if (form) form.querySelector(`input[value="${p.role}"]`).checked = true; tell(); } });
      const box = el('section', { className: 'card' }, el('h2', {}, 'What they start with'), choice, who, told);
      return { box, after: async name => { if (way === 'like' ? like : way) await api('POST', 'profiles/use', { name, ...(way === 'like' ? { like } : { profile: way }) }); } };
    },
    did: { 'profile saved': ['copy', 'saved a profile'], 'profile removed': ['trash', 'removed a profile'] },
  };
};
