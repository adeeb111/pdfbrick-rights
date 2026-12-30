# Security

**Experimental.** Nobody outside the project has reviewed this yet.

## Reporting a problem

Use **Security, Report a vulnerability** on GitHub if it is offered there. Otherwise open an issue that says only that you found something, without the details.

## What is protected, and by what

| Thing | How |
| --- | --- |
| The document | AES-256-GCM with a key of its own, on the author's computer. It is never sent to the server, unless keeping files here is switched on and somebody puts the locked file there. |
| Document keys on the server | AES-256-GCM under the master key, each bound to its document. |
| Licences | Signed by the server (ECDSA P-256). The app checks them against the key inside the document. |
| Passwords | scrypt (N 65536), each with its own salt. Five wrong ones for a name, or 30, make that address wait. |
| Second step | Six digits from a phone (RFC 6238), when the person turns it on or the server asks for it. A code works once. Ten wrong ones make the account wait 15 minutes. The secret is under the master key; of the codes on paper only hashes are kept. |
| Sessions | 256 random bits, 12 hours. Only a hash is stored. Sent in a header, never in a cookie. |
| Assistants | A key of 256 random bits, at most one year. Only a hash is stored. It works only under `/api/assistant/`, and a session does not work there. |
| Locked files kept here (off at first) | Taken only when PDFBrick's locked form and the document's own number are right; a PDF that is not locked is refused. The server looks at the form of a file; it does not open it to see whether the words inside are really locked. They lie in `files` as they came, locked. **Their keys are on the same server**: see below. |
| Links to such a file | 256 random bits, after the `#` of the address, so they reach no log and no other website. Only a hash is stored. They give the locked file, never its key. 30 wrong ones make that address wait. |
| Backups | AES-256-GCM, key from the passphrase with scrypt (N 131072). |

## What an assistant can never do

An assistant (an AI or a script with a key of its own) can ask only for what is in one list in `src/parts/assistants.mjs`. Whatever is chosen on the screen, that list has no way to get a document's key or open a document, to touch passwords, phone codes, roles, accounts, other assistants, company sign-in or backups, to lift a lockdown, to hand over a document, or to say yes to a suggestion. It can do no more than the person who made it can at that moment: when their account is off, or can only read, it stops at once. A suggestion cannot be changed after it was made; a yes needs a person who is signed in and in charge of every document in it, and it counts only for what they saw. What an assistant wrote is always shown as its own words; the steps and numbers come from the server.

What remains: an assistant can be talked into a bad suggestion by a title or message somebody typed. So read the numbers before you say yes, and give it only the documents it needs. A new password does not switch assistants off: look through the list if someone else had yours.

## Several organizations on one server

**Apart:** each has its own data folder with its own database, master key, signing key, people, sessions, assistants, devices, history, settings, files and backups. No table holds two of them. The host name a request was sent to decides once, before anything else, which one answers. Limits against guessing are counted for each alone.

**Shared, so not apart:**

- **The computer and whoever controls it.** That person can read all of them.
- **The program.** All run in one process under one account. A hole that lets someone run code in it opens all of them. For organizations that must not depend on each other at all, run a server for each, under different accounts or on different computers.
- **Its time.** One with very heavy work slows the others. Each may have 200 requests under way, and the whole server takes 1000 connections; someone who fills those shuts everyone out for that time.
- **The disk.** One that fills it stops all. Each admin sees how much room is left on it.
- **The certificate.** One that lists several host names shows them all to anybody who looks. Use a certificate for `*.example.com`, or a proxy with one for each, if that matters.
- **The passphrase for daily backups**, unless one names its own `RIGHTS_BACKUP_PASSFILE`.

The name of an organization is shown on its sign-in page to anyone who knows its host name.

## Who has to be trusted

- **Whoever runs the server's computer.** `keys.json` stands beside the database. A person who can read that folder has every document key. As long as the documents stay with their authors, that person still needs the files. **With locked files kept here, that person has both, and can open them.** Switch it on only where you trust the computer and everyone who can reach its disk. Protect the computer and encrypt its disk.
- **Admins.** They can give themselves access to any document. It stands in the history, but someone with the computer itself could change that history.
- **People you give access to.** They see the document, so they can photograph it. The app is open source, so "no copying" and "no printing" can be taken out of it. What the server controls is who gets the key.
- **A person who had the key once.** Taking access away stops the app from opening the document. Someone who took the key out of the app while they had access can still open the copy they have. For a changed document, protect it again as a new one.
- **The company sign-in**, when you use it: whoever controls it can sign in as anyone who uses it.

## What is not there yet

- Keeping the master key in separate hardware.
- A history that shows when it was tampered with.
- A second server that takes over when the first one fails. A restored backup does this by hand.
