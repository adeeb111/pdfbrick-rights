/* What the address says after a company sign-in that did not work: known codes only, never text from the address. */
const SAID = {
  'sso-failed': 'The company sign-in did not work or took too long. Try again.', 'sso-down': 'The company sign-in does not answer. Try again later.',
  'no-account': 'You have no account here. Ask the person who manages the server.', 'name-taken': 'There is already another account with your name. Ask the person who manages the server.',
  'no-name': 'Your company account has no name that can be used here. Ask the person who manages the server.', 'account-off': 'Your account is turned off.',
  'join-over': 'This link was used already or is too old. Ask for a new one.', 'joined-elsewhere': 'Your company account already belongs to another account here. Ask the person who manages the server.',
  busy: 'The server is busy. Try again in a moment.',
};
export function saidInAddress() { const s = new URLSearchParams(location.search).get('said'); return s === null ? null : Object.hasOwn(SAID, s) ? SAID[s] : 'The sign-in did not work. Try again.'; }
