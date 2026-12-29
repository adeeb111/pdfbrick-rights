# PDFBrick Rights

A small server you run yourself. It decides who may open a PDF protected with [PDFBrick](https://github.com/adeeb111/PDFBrick), what they may do with it, and until when.

**Experimental.** Nobody outside the project has reviewed its security yet. Don't use it for anything you can't afford to lose or leak.

The document never comes here. PDFBrick encrypts it on your computer. The server keeps its title, its key, the people who may open it and a history.

## Start

It needs Node 22.13 or newer and nothing else.

```
git clone https://github.com/adeeb111/pdfbrick-rights
cd pdfbrick-rights
node rights.mjs add-admin NAME
node rights.mjs
```

Open http://127.0.0.1:8750 to add people. In PDFBrick, open a PDF and choose Tools, Protect for people.

For other computers it needs https. Either give it a certificate or put it behind a proxy that does https:

| Setting | What it is | Without it |
| --- | --- | --- |
| `RIGHTS_DATA` | Folder for the database and keys | `data` |
| `RIGHTS_HOST`, `RIGHTS_PORT` | Where it listens | `127.0.0.1`, `8750` |
| `RIGHTS_CERT`, `RIGHTS_KEY` | Certificate and its key (PEM files) | http, on this computer only |
| `RIGHTS_BEHIND_PROXY=1` | A proxy in front does https | |

30 wrong passwords in 15 minutes from one address make that address wait. Behind a proxy, let the proxy set `X-Forwarded-For` to the address it sees (most do); without it everyone counts as one address.

The server uses about 70 MB of memory on a PC, so a small computer such as a Raspberry Pi 5 or an old laptop should do (not yet tried on one).

## Reading without installing anything

People can also open `/view` on the server's address, sign in and choose the file they were sent. It is opened in their browser and not sent to the server. There is no copying, printing or editing there.

## Groups

Give access to a group and everyone in it has it, for as long as they are in it. Access given to a person by name comes before their groups, and so does access taken away from them.

## Signing in with a company account

Works with Microsoft Entra ID, Keycloak and others that speak OpenID Connect. Register an application there with the redirect address `https://YOUR-ADDRESS/sso/back`, then set:

| Setting | What it is |
| --- | --- |
| `RIGHTS_URL` | The address people open, such as `https://rights.example.com` |
| `RIGHTS_SSO_ISSUER` | Entra ID: `https://login.microsoftonline.com/TENANT-ID/v2.0`. Keycloak: `https://HOST/realms/REALM` |
| `RIGHTS_SSO_CLIENT`, `RIGHTS_SSO_SECRET` | The application's ID and secret |
| `RIGHTS_SSO_NAME` | What the button says after "Sign in with" |
| `RIGHTS_SSO_NEW=no` | Nobody gets a new account by signing in |

On a first visit a person gets a reader account, which can open nothing until someone gives it access. Someone who already has an account here with a password keeps it: under People, **Company sign-in** makes a link that joins that account to the company account of the person you send it to. It works once, for 7 days. With `RIGHTS_SSO_NEW=no` this is the only way in.

Someone removed at the company stays signed in here for up to 12 hours: turn their account off here too.

Tested against a stand-in provider only so far, not yet against a real Entra ID or Keycloak.

## Backups: do this first

**If this server is lost without a backup, no protected document can ever be opened again.** That includes yours.

```
node rights.mjs backup FILE          one encrypted file with everything; the server may go on running
node rights.mjs check-backup FILE    proves it can be restored, and changes nothing
node rights.mjs restore FILE         into an empty data folder, here or on another computer
```

Whoever has the file and its passphrase can open every document. Keep them in two different places.

A restored server is as it was on the day of the backup. Access you took away after that day is back, so look through the documents before you start it.

**Moving to another computer:** back up, stop the old server, restore on the new one, and point the same address at it. The address is inside every protected document, so choose one you can keep, such as `rights.example.com`.

**Nobody can sign in as admin:** `node rights.mjs reset-admin NAME` on the server's own computer.

**Someone may have copied the data folder:** `node rights.mjs new-master-key`, then make a new backup. This protects what comes after. A person who copied the whole folder already has the keys that were in it: protect those documents again.

## What it can and cannot do

- Taking access away counts within about 5 minutes for a document that is open online, and at once the next time it is opened.
- For someone reading offline it counts when their offline time ends. Allow 7 days and it can take 7 days.
- The same goes for allowing less: fewer permissions, a shorter time offline or the reader's name on the pages count for a copy kept offline as soon as that computer reaches the server. Allowing more counts once the person signs in.
- It can't take back what a person already copied, printed or photographed.
- PDFBrick is open source. A person who may open a document could change the app to ignore "no copying". What the server really controls is who gets the key.
- An admin can give themselves access to any document. The history shows it, also under "Only changes to access and accounts".
- Shutting out a device signs it out. The number it goes by is only what the app says, so someone who knows the password can sign in on it as a new device: change the password too.

## Tests

`npm test`
