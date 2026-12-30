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
| Locked files kept here (off at first) | Taken only when PDFBrick's locked form and the document's own number are right; a PDF that is not locked is refused. The server looks at the form of a file; it does not open it to see whether the words inside are really locked. They lie in `files` as they came, locked. **Their keys are on the same server**: see below. |
| Links to such a file | 256 random bits, after the `#` of the address, so they reach no log and no other website. Only a hash is stored. They give the locked file, never its key. 30 wrong ones make that address wait. |
| Backups | AES-256-GCM, key from the passphrase with scrypt (N 131072). |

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
