/* The one file that connects the page to MindBot (vendor/mindbot, replaced as a whole: vendor/PIN.md). It runs in a worker of
   the person's own browser, started by /asking.js at the first question that "Answers" does not understand itself.
   MindBot only reads the question and picks: one of the help texts below, one command that looks something up, or a line for
   the Terminal. Its own words and its general knowledge are never shown, and no question is kept: each gets a new one of it. */

/* what the screens do, said once more in short: id, title, text, the screen, and other words people use for it */
export const SCREENS = [
  ['share', 'Let someone open a document', 'Open Documents and press the document. Add the person or group under "Who may open it", and choose what they may do and until when.', ['docs'], 'How do I share or send a document or file to someone? How do I give a person or a group access?'],
  ['new', 'Protect a new PDF', 'In PDFBrick, open the PDF and choose Tools, Protect for people. Then it shows here under Documents.', ['share'], 'How do I add, upload or lock a new PDF file here?'],
  ['takeaway', 'Take access away', 'Open the document, find the person under "Who may open it" and take the access away. If the document is open online, it can take about 5 minutes.', ['docs'], 'How do I stop someone from opening a document? Remove a person from a document.'],
  ['until', 'Give access for some days only', 'When you let someone open a document, choose until when. For everyone at once, use Limits on the page of the document.', ['docs'], 'How do I set an end date for access? When does access end or expire? How do I limit how often a document is opened?'],
  ['many', 'Give to many', 'Many documents and many people in one go. You see what will happen before you say yes.', ['many'], 'How do I share several documents with several people at once?'],
  ['collections', 'Collections', 'Documents that belong together, shared in one go. What you put in later is shared too.', ['collections'], 'What is a collection? Put documents together in a folder.'],
  ['sets', 'Ready-made settings', 'Your usual ways to share, saved under a name. Open Documents, then Ready-made settings.', ['sets'], 'How do I save my usual settings as a template?'],
  ['emergency', 'Close everything in an emergency', 'Open Documents, then Emergency. It closes all documents at once, or some, until you end it there.', ['lockdown'], 'How do I close all documents at once? Something leaked, lock everything.', 'admin'],
  ['files', 'Keep the locked files here', 'An admin can switch this on under Documents, Keep files here. Then people get the locked file on this server and need no mail.', ['files'], 'Can the server store the file itself? How do people download it?', 'admin'],
  ['reader', 'Read without installing anything', 'People open /view on this server\'s address, sign in and choose the file they were sent. It is opened in their browser. There is no copying, printing or editing there.', ['share'], 'How can someone read a protected document in the browser or on a phone or tablet, without PDFBrick? Does the reader need a program or app?'],
  ['receipts', 'Who has read it', 'On the page of a document, open "Who has read it". There you can ask readers to confirm that they read it.', ['docs'], 'How do I ask people to confirm that they have read a document?'],
  ['requests', 'When someone asks for access', 'The question waits on your first screen. Say yes and they may read the document, or say no.', ['home'], 'Where do I answer someone who asks for access? How do I approve a request?'],
  ['assistants', 'Assistants', 'An AI or a script that helps you with who may open what. Open Documents, then Assistants. It never can do more than you, and one press switches it off.', ['assistants'], 'How do I connect an AI app or an assistant? Where do I get its key?'],
  ['people', 'Add a person', 'An admin opens People and presses Add a person. The new password is shown once, to pass on.', ['add'], 'How do I make or create a new account or login for someone? How do I invite a new user or member?', 'admin'],
  ['personpassword', 'Someone else forgot the password', 'An admin opens People, presses the name, then New password.', ['people'], 'How do I reset the password of a person or a user?', 'admin'],
  ['personoff', 'Someone has left', 'An admin opens People, presses the name and switches the account off. That signs them out and keeps them out.', ['people'], 'How do I switch off or block an account of a user who left?', 'admin'],
  ['groups', 'Groups', 'Give access to a group and everyone in it has it, as long as they are in it. An admin makes groups under Groups.', ['groups'], 'What is a group for? How do I share with a class or a team?', 'admin'],
  ['backup', 'Make a backup', 'An admin opens People, then Backup. Without a backup, a lost server means that no protected document can ever be opened again.', ['backup'], 'How do I back up this server and its keys?', 'admin'],
  ['mypassword', 'Change your password', 'Press your name, then Change password.', ['mypassword'], 'How do I change my own password?'],
  ['myphone', 'Add a phone code', 'Press your name, then Phone code. Then signing in asks for a code from your phone, and the password alone lets nobody in.', ['phone'], 'How do I turn on the second step, two-factor or an authenticator app?'],
  ['mydevices', 'A lost phone or laptop', 'Press your name, then My devices, and shut out the one that was lost. Change your password too.', ['devices'], 'What if my laptop, tablet or phone was stolen or lost? Someone stole it.'],
  ['takeback', 'What cannot be taken back', 'What someone already copied, printed or photographed stays with them. Someone reading without internet is shut out when that time ends.', ['how'], 'Can I take back what a person already printed, copied or took a screenshot of?'],
].map(([id, title, text, to, also, role]) => ({ id: `help/${id}`, title, text, to, also, role }));

/* other words for the commands that need nothing more than their name */
const LOOKS = { documents: 'Show me my documents. List all documents.', requests: 'Who is waiting for an answer? Is anybody waiting for me? Are there open requests or questions for access?', suggestions: 'What did the assistants suggest? What waits for my yes?', people: 'List all people and accounts on this server.', groups: 'Which groups are there? List the groups and who is in them.', health: 'Is the server well? Is everything working? How full is the disk?', backup: 'When was the last backup made? Did the backup work?', me: 'Who am I here? What may I do? What is my role?', collections: 'Which collections are there? List my collections.' };

const clean = s => s.replace(/["\r\n]/g, ' ').replace(/^\s*(?:the|my)\s+(?:(?:document|file|pdf)\s+(?=\S))?|\s*\b(?:document|file|pdf)\s*$|[\s.!]+$/gi, '').replace(/\s+/g, ' ').trim(), q = s => `"${clean(s)}"`;
/* a wish to change something, as the line somebody would type. Only plain ones; the Terminal looks up the names and asks */
const ACTS = [
  [/^(?:close|lock|shut)\s+(.+)$/i, m => `close ${q(m[1])}`], [/^(?:open|unlock)\s+(.+?)\s+again$/i, m => `open again ${q(m[1])}`], [/^(?:re-?open)\s+(.+)$/i, m => `open again ${q(m[1])}`],
  [/^pause\s+(.+?)\s+for\s+(.+)$/i, m => `pause ${q(m[1])} ${q(m[2])}`], [/^pause\s+(.+)$/i, m => `pause ${q(m[1])}`], [/^(?:resume|unpause)\s+(.+)$/i, m => `resume ${q(m[1])}`],
  [/^(?:let|allow)\s+(.+?)\s+(?:to\s+)?(open|read|see|print)\s+(.+)$/i, m => `give ${q(m[3])} ${q(m[1])}${/print/i.test(m[2]) ? ' --may print' : ''}`],
  [/^give\s+access\s+to\s+(.+)\s+to\s+(.+)$/i, m => `give ${q(m[1])} ${q(m[2])}`], [/^give\s+(.+?)\s+access\s+to\s+(.+)$/i, m => `give ${q(m[2])} ${q(m[1])}`], [/^(?:give|share)\s+(.+?)\s+(?:to|with)\s+(.+)$/i, m => `give ${q(m[1])} ${q(m[2])}`],
  [/^(?:take|remove)\s+(.+?)\s+(?:away\s+)?(?:from|off)\s+(.+)$/i, m => (/access/i.test(m[1]) ? null : `take ${q(m[2])} ${q(m[1])}`)], [/^stop\s+(.+?)\s+(?:from\s+)?(?:opening|reading|seeing)\s+(.+)$/i, m => `take ${q(m[2])} ${q(m[1])}`],
];
/** The line for the Terminal, or null. More than a name after it (a day, a second wish) is not guessed at. */
export function lineOf(text) {
  const t = String(text).trim().replace(/^(?:please|can you|could you|i want to|i want you to)\s+/i, '').replace(/[.!?]+$/, ''); if (/\?\s*$/.test(text) && t === text.trim().replace(/\?+$/, '')) return null;
  if (/\b(?:not|never|don'?t|and then|until|unless|if|except|but|all|every|everything)\b/i.test(t)) return null;
  for (const [is, make] of ACTS) { const m = is.exec(t); if (m) { const l = make(m); return l && !l.includes('""') ? l : null; } } return null;
}

const ASKS = /^\W*(?:how|what|when|where|who|whom|whose|which|why|can|could|do|does|did|is|are|was|were|may|will|would|should|has|have|must)\b/i;
/** `mindbot`: the vendored module. `help`: more texts of the same shape. Gives a function: a question and { role } in, and out
 *  { kind: 'help' | 'near', title, text, to }, { kind: 'look' | 'act', line } or { kind: 'none' }. */
export function asker(mindbot, help = []) {
  const all = [...SCREENS, ...help];
  return async (text, { role } = {}) => {
    const typed = String(text).slice(0, 300), act = lineOf(typed), may = x => !x.role || x.role === role, looks = Object.entries(LOOKS).filter(([n]) => role === 'admin' || !['people', 'health', 'backup'].includes(n)), kept = new Map();
    const docs = [...all.filter(may).map(h => ({ path: h.id, name: h.title, units: [{ where: '', text: `${h.also ?? h.title} ${h.text}` }] })), ...looks.map(([n, words]) => ({ path: `look/${n}`, name: n, units: [{ where: '', text: words }] }))];
    const bot = mindbot.createMindBot({ space: 'rights', autoStudy: false, light: true, store: { getItem: k => kept.get(k) ?? null, setItem: (k, v) => { kept.set(k, String(v)); }, removeItem: k => { kept.delete(k); }, keys: p => [...kept.keys()].filter(k => k.startsWith(p)) },
      host: { name: 'PDFBrick Rights', keepConversation: false, actsOnFiles: false, doingWords: ['close', 'lock', 'shut', 'open', 'unlock', 'reopen', 'pause', 'resume', 'unpause', 'let', 'allow', 'give', 'share', 'take', 'remove', 'stop'],
        understand: async () => ({ steps: act ? [{ step: 'line', line: act }] : [], heard: [], fixed: [], questions: [], notes: [], name: '', followUp: false, files: false }), labelOf: () => 'line' } });
    try {
      const say = async t => bot.respond(t, { docs: async () => docs, attached: [], model: false }); let r = await say(typed);
      if (r.kind === 'plan' && act) return { kind: 'act', line: act };
      /* ("I forgot my password" is told, not asked) */
      const found = () => r.kind === 'answer' || r.kind === 'steps';
      if (!found() && !act && !ASKS.test(typed)) r = await say(`What if ${typed.replace(/[.!]+$/, '')}?`);
      const at = found() ? [...new Set((r.cites ?? []).map(c => c.path))] : []; if (!at.length || !at.every(p => /^(?:help|look)\//.test(p))) return { kind: 'none' };
      const unsure = /^(?:I don['’]t know|Not found exactly)\b/.test(mindbot.replyText(r)), h = all.find(x => x.id === at[0]);
      if (!h) return unsure ? { kind: 'none' } : { kind: 'look', line: at[0].slice(5) };
      return { kind: unsure ? 'near' : 'help', title: h.title, text: h.text, to: h.to };
    } finally { bot.close(); }
  };
}

/* the worker: one question after another */
if (typeof WorkerGlobalScope !== 'undefined' && globalThis instanceof WorkerGlobalScope) {
  let ask = null;
  addEventListener('message', async ({ data }) => { try { ask ??= asker(await import('/vendor/mindbot/index.js'), data.help); postMessage({ id: data.id, answer: await ask(data.text, { role: data.role }) }); } catch { postMessage({ id: data.id, answer: null }); } });
}
