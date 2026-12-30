# What is in this folder

Two builds made elsewhere. They are never changed here: a mistake in them is fixed in their own project, and the folder is then replaced as a whole. Without this folder the server and everything else keep working.

| | MindBot | AppDoor |
| --- | --- | --- |
| Folder | `mindbot/` | `appdoor/` |
| What for | Questions in one's own words under **Answers**. Runs in the person's browser | The door an AI app comes through. Runs beside `assistant.mjs` |
| From | github.com/adeeb111/MindBot, commit `b801800`, 15 December 2026, package `mindbot` 1.1.0. The same files as in PDFBrick | The same project, newer: `appdoor.js` of its build of 28 December 2026. The build does not write down its commit; the last change to AppDoor's own sources before it is `31ed1dbb` |
| Built with | `npm ci`, then `npm run build:lib`: the folder `dist/mindbot` | The same: only the file `dist/mindbot/appdoor.js` |
| Left out | `types/` and the `.d.ts` files, which nothing here reads | All else. `agents.js` too: it needs about 40 more files, and a few lines in `src/appdoor.mjs` do its work |
| Licence | MIT (`mindbot/LICENSE`, and `mindbot/THIRD-PARTY-NOTICES.md` for what is in it) | Apache 2.0 (`appdoor/LICENSE`) |
| SHA-256 | `index.js`: f343b0afd9b1c8cf17cdd8049a3f5357fed02c32f4d456edaceec9a99749722d | `appdoor.js`: f868800f9ea30ad1051dafb32ff5853840de81d8ffe4473754efc2b5f7f10548 |

One file of ours connects to each, because one runs in the browser and the other in Node: `page/ask.js` to MindBot, `src/appdoor.mjs` to AppDoor.

## To replace them

1. Delete `vendor/mindbot`. Copy the new `dist/mindbot` there, without `types/` and the `.d.ts` files.
2. Copy `appdoor.js` of the same build to `vendor/appdoor/`, and AppDoor's `LICENSE`.
3. Look for paths of the computer it was built on and for keys: there must be none.
4. `node --test test/ask.test.mjs test/appdoor.test.mjs`. The first one says how many of 50 questions get a right, a wrong and no answer.
5. Change the commit, the day and the two sums above. A browser that has the old files notices the new ones by itself.
