/* Signing in with a name and password, and a code when the account asks for one: the admin page and the reader's page. */
import { art } from '/how.js';
import { btn, el, field, go, ico } from '/ui.js';
export function signInForm({ title, about, send, done, say, company, to }) {
  let given = null;
  const draw = () => {
    const form = el('form', { className: 'card signin', onsubmit: async e => {
      e.preventDefault(); const f = new FormData(e.target), b = e.submitter; if (b) b.disabled = true;
      const all = given ? { ...given, code: f.get('code') } : { name: f.get('name'), password: f.get('password') };
      try { const v = await send(all); given = null; say(''); await done(v); }
      catch (x) { if (x.code === 'code-needed') { given = all; say(''); draw(); } else { if (x.code === 'wrong-password' && given) { given = null; draw(); } say(x.message, true); if (b) b.disabled = false; } }
    } },
      given ? el('span', { className: 'big' }, ico('phone')) : el('img', { src: '/logo.svg', alt: '', width: 64, height: 64 }), el('h1', {}, given ? 'Look at your phone' : title), el('p', { className: 'soft' }, given ? 'Type the 6 digits from your authenticator app. No phone? Use a code from your paper.' : about),
      ...(given ? [field('key', 'Code', { id: 'c', name: 'code', required: true, autocomplete: 'one-time-code', maxLength: 20, className: 'code' })]
        : [field('person', 'Your name', { id: 'n', name: 'name', required: true, autocomplete: 'username' }), field('lock', 'Password', { id: 'p', name: 'password', type: 'password', required: true, autocomplete: 'current-password' })]),
      given ? null : el('p', { className: 'soft safe' }, ico('shield'), 'Your password manager works here. This browser keeps no password itself.'),
      go('forward', 'Sign in'), given ? btn('back', 'Back', () => { given = null; say(''); draw(); }) : null,
      company && !given ? el('a', { className: 'button', href: to }, ico('company'), `Sign in with ${company}`) : null);
    document.querySelector('main').replaceChildren(form, given ? '' : el('a', { className: 'card new', href: '/#how' }, art('ask'), el('span', {}, el('b', {}, 'New here?'), el('small', {}, 'See how it works, in pictures.')), ico('forward')));
    if (given) form.elements.code.focus();
  };
  draw();
}
