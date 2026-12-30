# Parts

The core (`store.mjs`, `server.mjs`, `page/admin.js`) keeps people, documents, keys and the decision who may open what.
Everything else is a part: one file here, one screen file in `page/parts/` with the same name, one test file. Both folders
are read when the server starts; nothing has to be listed anywhere.

## `src/parts/NAME.mjs`: `export default { tables, make, routes }`

- `tables`: SQL run at every start, so only `CREATE ... IF NOT EXISTS`. Name tables `NAME_...`.
- `make(core)` gives an object with any of:
  - `can`: the part's own functions, reached as `store.NAME.function`.
  - `grants({ doc, user, at })`: more access a person has, as `[{ rights, until, offline, revoked }]` (`rights` is one text with spaces). Access given or taken by name still comes first.
  - `gate({ d, user, g, at })`: `{ no: [code, words, why] }` refuses, `{ g: { rights, until, offline } }` allows less. It must not write.
  - `opening({ d, me, g, at, device })`: called once, inside a transaction, when the key is about to be given; may write, may refuse.
  - `carry({ from, to })`: a newer version (`to`) takes the place of `from`, inside a transaction: copies the part's own limits on the old document.
  - `restored()`: a backup was put back: whatever must not come back with it ends here.
  - `given({ d, me, device, licence, at })`: called after every opening and every renewal, with what was handed out; may write.
  - `reach({ user })`: for a part with `grants`: the ids of the documents it may give this person something on. Too many is fine, too few is not. Without it, "What will happen" and "Answers" stay right but look at every document.
  - `forget({ me, user, at })`: takes away everything the part gave this person by name ("Remove from everything", inside a transaction).
- `keyed`: `{ at: '/api/NAME/', who, routes }`, for callers that carry a secret of the part's own kind in the Authorization header instead of a session (assistants.mjs). Asked before any session, and everything under `at` belongs to the part alone, so choose an address nothing else begins with.
  - `who({ store, part, secret, first })` gives the one who acts, or refuses. It is asked again when the body has arrived, then without `first`. The secret must not look like a session (43 letters), or it could be tried as one.
  - `routes`: as below but without a role: `[method, /^\/api\/NAME\/...$/, work, { most }]`. What is not listed is refused.
- `routes`: `[method, /^\/api\/...$/, 'any' | 'author' | 'admin', async ({ store, server, part, me, m, query, body }) => answer, { most }]`. Core addresses come first.

Rules: `core.decide(d, userId, at)` is the only judge of access; never work it out again. `core.managed(me, id)` before
showing or changing a document: it lets in its owner and admins and tells everyone else it does not exist. Changes go in
`core.together` (several of them as one: `core.allTogether`; tried and undone: `core.rehearse`, neither may wait for anything) and into `core.log(who, what, docId, about)`. A refusal's `code` is one every PDFBrick knows (`no-access`,
`revoked`, `expired`); a new reason goes in `why`. Every text a person typed is checked and has a longest length.

`core.rehearse(work)` does the work, gives back what it returns and undoes every change. So a function that changes something keeps
nothing of it outside the database and, once it has begun to write, waits for nothing.

## `page/parts/NAME.js`: `export default ctx => ({ ... })`

`ctx` has `api, act, head, line, link, toggle, show, move, to, me(), may, day, clock, count, endOf, oneDoc, docRow, past, entries, sureOf, copyAddress, RIGHTS, NAMES, OFFLINE`;
`/ui.js` has `el, btn, go, ico, tiles, steps, empty, sure, field, tag, face, say`. It gives any of:

- `pages: { route: async (...rest) => [elements] }`, `under: { route: 'nav page' }`, `nav: [[route, icon, name, role]]` (an entry in the menu on the left; rarely), `doors: [[[route], icon, title, text, role]]` (big tiles on the first screen).
- `homeCards()`, `docCards(d)`, `personCards(user)`, `groupCards(group)`, `docsCards()`, `peopleCards()`, `shareCards()` (Share a PDF), `addCards()` (Add a person): elements added to those screens.
- `before(about)`: elements shown in the question before a change. `about.what` is `off` (with `user`), `leave` (`group`, `name`), `group` (`group`), `take` (`doc`, `name`, `group`: whether it is one) or `close` (`doc`). To ask it yourself: `sureOf(about, icon, title, text, yes)`.
- `did: { 'what is in the log': [icon, 'said in plain words'] }`.

A section with the class `sheet` is printed alone, without the rest of the screen.

No inline styles or scripts (the server forbids them), no `innerHTML` with anything a person typed, no text longer than two
lines, a picture beside every choice, nothing shown only on hover.
