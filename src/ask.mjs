/* A question in a person's own words, turned into one of the ready questions by plain matching of words: names first, then
   the words below, then the nearest of them for a wrong spelling. Nothing is asked of anyone, and a guess is shown to be corrected. */
const WORDS = {
  who: 'who whom whose people persons person everyone everybody anyone anybody someone somebody members readers reader users user',
  what: 'what which list everything anything something',
  docs: 'document documents doc docs file files pdf pdfs paper papers',
  open: 'open opens read reads reading see sees view views access accessible enter look looks use uses allowed allow permission permissions permitted shared get able',
  opened: 'opened used viewed looked touched visited',
  unused: 'unused unopened unread untouched forgotten ignored idle',
  not: 'not never nobody none noone cannot cant dont hasnt wasnt werent havent didnt isnt arent without no',
  end: 'end ends ending ended expire expires expiring expired expiry finish finishes finishing stop stops lapse until deadline soon',
  run: 'run runs running', out: 'out',
  print: 'print prints printing printed printer printers printout printouts', copy: 'copy copying', edit: 'edit edits editing modify', annotate: 'comment comments commenting annotate', fill: 'fill filling form forms', assemble: 'rearrange reorder', ai: 'ai',
  copies: 'copies', offline: 'offline internet connection online wifi', device: 'device devices laptop laptops phone phones computer computers tablet tablets',
  change: 'change changes changed changing happen happens happened happening history news new recent recently latest update updates updated activity', past: 'yesterday today since',
  off: 'off disabled deactivated inactive dormant switched former leaver leavers left gone', seen: 'seen signed logged login active visited around', account: 'account accounts',
  taken: 'taken take away removed remove revoked withdrawn', still: 'still remain remains remaining anymore',
  day: 'day days', week: 'week weeks', fortnight: 'fortnight fortnights', month: 'month months', quarter: 'quarter', year: 'year years', tomorrow: 'tomorrow', half: 'half',
  stop: 'a an the this that these those is are was were be been has have had do does did can could may might will would shall should to of in on at for from by with and or if it its i me my we our us you your they them their he she his her there here now any all some more than as so please show tell give find know want need how when where why long last next past ago within during about longer into after before ever yet everywhere currently right rights text pages page title titled called named group groups moment lately time times',
};
const KNOWN = new Map(Object.entries(WORDS).flatMap(([k, l]) => l.split(' ').map(w => [w, k])));
const NUMBERS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, fourteen: 14, twenty: 20, thirty: 30, sixty: 60, ninety: 90, couple: 2, few: 3, several: 3 };
const UNITS = { day: 1, tomorrow: 1, week: 7, fortnight: 14, month: 30, quarter: 91, year: 365 }, USUAL = { unopened: 180, ending: 7, changes: 1, stale: 90 }, RIGHTS = ['print', 'copy', 'edit', 'annotate', 'fill', 'assemble', 'ai'];
const SAME = { ß: 'ss', æ: 'ae', œ: 'oe', ø: 'o', ł: 'l', đ: 'd', ð: 'd', ı: 'i' };
/** Without capitals and accents, so a name is found however it is typed. */
export const plain = s => String(s).normalize('NFKC').toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/[ßæœøłđðı]/g, c => SAME[c]);
const words = s => [...String(s).normalize('NFKC').matchAll(/[\p{L}\p{M}\p{N}]+(?:['’][\p{L}\p{M}]+)*/gu)].map(m => ({ at: m.index, end: m.index + m[0].length, raw: m[0], w: plain(m[0]).replace(/['’]s$/, '').replace(/['’]/g, '') }));

/** How many letters are wrong, missing, too many or in the wrong place; more than `most` is as good as any. */
function apart(a, b, most) {
  if (Math.abs(a.length - b.length) > most) return most + 1;
  let two = [], one = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i]; for (let j = 1; j <= b.length; j++) row[j] = Math.min(row[j - 1] + 1, one[j] + 1, one[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1), i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1] ? two[j - 2] + 1 : Infinity);
    two = one; one = row;
  }
  return one[b.length];
}
const nearest = w => { if (w.length < 4) return undefined; const most = w.length < 7 ? 1 : 2; let best = most + 1, is; for (const [k, v] of KNOWN) { if (k.length < 4) continue; const n = apart(w, k, most); if (n < best) { best = n; is = v; } } return is; };

/** `names`: { people: [{ name }], groups: [{ name }], docs: [{ id, title }] }, only what the one who asks may know of. Gives
 *  { id, person, group, doc, days, right, choices, missing } or null when it is not understood. */
export function understand(text, { people = [], groups = [], docs = [] }) {
  const all = words(String(text).slice(0, 300)).slice(0, 60), found = {}, choices = []; if (!all.length) return null;
  const shouting = !/\p{Ll}/u.test(text), quoted = [...text.matchAll(/["“”«»„‘']([^"“”«»„‘'’]{1,200})["“”«»’']/gu)].map(m => [m.index, m.index + m[0].length]);
  const inQuotes = t => quoted.some(([a, b]) => t.at >= a && t.end <= b), before = i => all[i - 1]?.w;
  const DOC = new Set(WORDS.docs.split(' ')), GROUP = new Set(['group', 'groups']);
  /* a name that is itself an ordinary word counts only when it is marked as one: in quotes, after "document" or "group", or with a capital */
  const marked = (i, n) => inQuotes(all[i]) || DOC.has(before(i)) || GROUP.has(before(i)) || ['called', 'named', 'titled'].includes(before(i)) || (i > 0 && !shouting && /^\p{Lu}/u.test(all[i].raw) && n > 0);
  const kinds = [['person', people, p => p.name], ['group', groups, g => g.name], ['doc', docs, d => d.title]], hits = [];
  const starts = new Map(); all.forEach((t, i) => starts.set(t.w, [...starts.get(t.w) ?? [], i]));
  for (const [kind, list, name] of kinds) for (const x of list) {
    const n = words(name(x)).map(t => t.w).filter(Boolean); if (!n.length || !starts.has(n[0])) continue;
    for (const i of starts.get(n[0])) if (n.every((w, k) => all[i + k]?.w === w) && (n.some(w => !KNOWN.has(w) && !NUMBERS[w] && !/^\d+$/.test(w)) || marked(i, n.length))) hits.push({ kind, x, i, n: n.length, hint: (kind === 'doc' && (inQuotes(all[i]) || DOC.has(before(i)))) || (kind === 'group' && (GROUP.has(before(i)) || GROUP.has(all[i + n.length]?.w))) ? 1 : 0 });
  }
  /* the longest name first; of two as long, the one it is said to be */
  const order = { person: 0, group: 1, doc: 2 }; hits.sort((a, b) => b.n - a.n || b.hint - a.hint || order[a.kind] - order[b.kind]);
  for (const h of hits) {
    const own = all.slice(h.i, h.i + h.n); if (found[h.kind] || own.some(t => t.is)) continue;
    const same = hits.filter(o => o !== h && o.kind === h.kind && o.i === h.i && o.n === h.n);
    for (const t of own) t.is = 'name';
    if (same.length) choices.push(...[h, ...same].slice(0, 6).map(o => ({ kind: o.kind, ...o.x }))); found[h.kind] = h.x;
  }
  for (const t of all) if (!t.is) { const m = /^(\d{1,4})(day|week|month|year)s?$/.exec(t.w); t.is = m ? 'number' : KNOWN.get(t.w) ?? (NUMBERS[t.w] || /^\d{1,4}$/.test(t.w) ? 'number' : undefined); if (m) t.days = m[1] * UNITS[m[2]]; }
  /* part of a name: a first name, or some words of a title */
  const rest = () => all.filter(t => !t.is);
  for (const [kind, list, name] of kinds.slice(0, 2)) if (!found[kind]) for (const t of rest()) {
    const l = list.filter(x => words(name(x)).some(n => n.w === t.w)); if (!l.length) continue;
    t.is = 'name'; const both = l.filter(x => rest().some(o => words(name(x)).some(n => n.w === o.w))), best = both.length ? both : l; found[kind] = best[0]; if (best.length > 1) choices.push(...best.slice(0, 6).map(x => ({ kind, ...x })));
    for (const o of rest()) if (words(name(best[0])).some(n => n.w === o.w)) o.is = 'name'; break;
  }
  if (!found.doc && rest().length) {
    let best = 0, l = []; const left = rest();
    for (const d of docs) { const n = new Set(words(d.title).map(t => t.w)), m = left.filter(t => n.has(t.w)).length; if (m > best) { best = m; l = [d]; } else if (m && m === best) l.push(d); }
    if (l.length) { const n = new Set(words(l[0].title).map(t => t.w)); for (const t of left) if (n.has(t.w)) t.is = 'name'; found.doc = l[0]; if (l.length > 1) choices.push(...l.slice(0, 6).map(d => ({ kind: 'doc', ...d }))); }
  }
  for (const t of all) t.is ??= nearest(t.w);
  /* (last of all, a name with a letter wrong) */
  for (const t of rest()) if (t.w.length > 4) for (const [kind, list, name] of kinds) if (!found[kind] && !t.is) {
    const l = []; for (const x of list) if (words(name(x)).some(n => n.w.length > 4 && apart(t.w, n.w, 1) <= 1) && l.push(x) === 6) break;
    if (l.length) { t.is = 'name'; found[kind] = l[0]; if (l.length > 1) choices.push(...l.map(x => ({ kind, ...x }))); }
  }
  const odd = all.filter(t => !t.is).map(t => t.raw), has = (...k) => all.some(t => k.includes(t.is)), first = (...k) => { const i = all.findIndex(t => k.includes(t.is)); return i < 0 ? Infinity : i; }, w = x => all.some(t => t.w === x);

  /* how long: "6 months", "half a year", "last week" */
  let days = null;
  for (const [i, t] of all.entries()) {
    if (t.days) days ??= t.days;
    if (UNITS[t.is]) { const b = all.slice(Math.max(0, i - 3), i), half = b.some(x => x.is === 'half'), n = b.findLast(x => x.is === 'number'); days ??= half ? Math.round(UNITS[t.is] / 2) : UNITS[t.is] * (n ? NUMBERS[n.w] ?? Number(n.w) : 1); }
  }
  /* ("no one" is no number of days) */
  if (days === null) { const n = all.find(t => t.is === 'number' && /^\d/.test(t.w)); if (n) days = Number(n.w); }

  const { person, group, doc } = found, not = has('not'), right = RIGHTS.find(r => has(r)), aCopy = all.some((t, i) => t.is === 'copy' && ['a', 'the', 'have', 'has', 'keep', 'keeps'].includes(before(i)));
  let id = null;
  if (has('offline', 'copies') || aCopy || (has('device') && has('taken', 'still', 'copy'))) id = 'copies';
  else if (has('end') || (has('run') && has('out'))) id = 'ending';
  else if (has('off') || (has('seen') && not) || (has('account') && has('still')) || (not && has('opened') && has('who') && !w('nobody') && !has('docs') && !doc)) id = 'stale';
  else if ((has('unused') || (not && has('open', 'opened') && (has('docs') || w('nobody') || w('noone') || w('one')))) && !person && !doc && !group) id = 'unopened';
  else if (not && (person || doc || group || has('open', 'opened'))) return null;
  else if (right) id = 'print';
  else if (has('change', 'past')) id = 'changes';
  else if (doc) id = 'who';
  else if (person || group) id = 'what';
  else if (has('open')) { const people = first('who'), things = Math.min(first('docs'), all.findIndex((t, i) => t.is === 'what' && all[i + 1]?.is !== 'who') + 1 || Infinity); id = people < things ? 'who' : has('what', 'docs') ? 'what' : null; }
  if (!id) return null;
  const pick = { id, ...(right && id === 'print' && { right }) };
  if (id !== 'unopened') { if (person) pick.person = person.name; if (group && id !== 'changes' && id !== 'copies' && !(person && id !== 'who')) pick.group = group.name; }
  if (doc && !['unopened', 'stale', 'what'].includes(id)) pick.doc = { id: doc.id, title: doc.title };
  if (USUAL[id]) pick.days = Math.min(Math.max(days || USUAL[id], 1), 3650);
  if (id === 'what' && person && group) delete pick.group;
  const missing = id === 'who' && !doc ? 'doc' : id === 'what' && !person && !group ? 'person' : null, kept = choices.filter(c => c.kind === 'doc' ? pick.doc : pick[c.kind]);
  return { ...pick, ...(missing && { missing }), ...(kept.length && { choices: kept }), ...(odd.length && { odd: odd.slice(0, 5) }) };
}
export { USUAL };
