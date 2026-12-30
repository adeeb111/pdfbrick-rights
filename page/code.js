/* Signing in with a name and password, and a code when the account asks for one: the admin page and the reader's page. */
export function signInForm({ el, title, send, done, say, company, to }) {
  let given = null;
  const draw = () => {
    const field = given ? [el('label', { htmlFor: 'c' }, 'Code from your phone'), el('input', { id: 'c', name: 'code', required: true, autocomplete: 'one-time-code', inputMode: 'text', maxLength: 20 }), el('p', { className: 'soft' }, 'No phone? Type one of your codes on paper.')]
      : [el('label', { htmlFor: 'n' }, 'Name'), el('input', { id: 'n', name: 'name', required: true, autocomplete: 'username' }), el('label', { htmlFor: 'p' }, 'Password'), el('input', { id: 'p', name: 'password', type: 'password', required: true, autocomplete: 'current-password' })];
    const form = el('form', { className: 'card signin', onsubmit: async e => {
      e.preventDefault(); const f = new FormData(e.target), b = e.submitter; if (b) b.disabled = true;
      const all = given ? { ...given, code: f.get('code') } : { name: f.get('name'), password: f.get('password') };
      try { const v = await send(all); given = null; say(''); await done(v); }
      catch (x) { if (x.code === 'code-needed') { given = all; say(''); draw(); } else { if (x.code === 'wrong-password') { given = null; draw(); } say(x.message, true); if (b) b.disabled = false; } }
    } }, el('h1', {}, title), ...field, el('button', { className: 'go' }, 'Sign in'), given ? el('button', { type: 'button', onclick: () => { given = null; say(''); draw(); } }, 'Back') : '');
    document.querySelector('main').replaceChildren(form, company && !given ? el('p', { className: 'signin' }, el('a', { className: 'button', href: to }, `Sign in with ${company}`)) : '');
    if (given) form.elements.code.focus();
  };
  draw();
}
