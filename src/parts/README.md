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
  - `given({ d, me, device, licence, at })`: called after every opening and every renewal, with what was handed out; may write.
  - `reach({ user })`: for a part with `grants`: the ids of the documents it may give this person something on. Too many is fine, too few is not. Without it, "What will happen" and "Answers" stay right but look at every document.
  - `forget({ me, user, at })`: takes away everything the part gave this person by name ("Remove from everything", inside a transaction).
- `routes`: `[method, /^\/api\/...$/, 'any' | 'author' | 'admin', async ({ store, server, part, me, m, query, body }) => answer, { most }]`. Core addresses come first.

Rules: `core.decide(d, userId, at)` is the only judge of access; never work it out again. `core.managed(me, id)` before
showing or changing a document: it lets in its owner and admins and tells everyone else it does not exist. Changes go in
`core.together` and into `core.log(who, what, docId, about)`. A refusal's `code` is one every PDFBrick knows (`no-access`,
`revoked`, `expired`); a new reason goes in `why`. Every text a person typed is checked and has a longest length.

`core.rehearse(work)` does the work, gives back what it returns and undoes every change. So a function that changes something keeps
nothing of it outside the database and, once it has begun to write, waits for nothing.

## `page/parts/NAME.js`: `export default ctx => ({ ... })`

`ctx` has `api, act, head, line, link, toggle, show, move, to, me(), may, day, clock, count, endOf, oneDoc, docRow, past, entries, sureOf, copyAddress, RIGHTS, NAMES, OFFLINE`;
`/ui.js` has `el, btn, go, ico, tiles, steps, empty, sure, field, tag, face, say`. It gives any of:

- `pages: { route: async (...rest) => [elements] }`, `under: { route: 'nav page' }`, `nav: [[route, icon, name, role]]` (rarely), `doors: [[[route], icon, title, text, role]]` (big tiles on the first screen).
- `homeCards()`, `docCards(d)`, `personCards(user)`, `groupCards(group)`, `docsCards()`, `peopleCards()`: elements added to those screens.
- `before(about)`: elements shown in the question before a change. `about.what` is `off` (with `user`), `leave` (`group`, `name`), `group` (`group`), `take` (`doc`, `name`, `group`: whether it is one) or `close` (`doc`). To ask it yourself: `sureOf(about, icon, title, text, yes)`.
- `did: { 'what is in the log': [icon, 'said in plain words'] }`.

No inline styles or scripts (the server forbids them), no `innerHTML` with anything a person typed, no text longer than two
lines, a picture beside every choice, nothing shown only on hover.
