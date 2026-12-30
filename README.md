# PDFBrick Rights

A small server you run yourself. It decides who may open a PDF protected with [PDFBrick](https://github.com/adeeb111/PDFBrick), what they may do with it, and until when.

**Experimental.** Nobody outside the project has reviewed its security yet. Don't use it for anything you can't afford to lose or leak.

PDFBrick encrypts the document on your computer, and it stays with you. The server keeps its title, its key, the people who may open it and a history. The document itself never comes here, unless you switch on [keeping locked files here](#keeping-the-locked-files-here-if-you-want).

## Start

It needs Node 22.13 or newer and nothing else.

```
git clone https://github.com/adeeb111/pdfbrick-rights
cd pdfbrick-rights
node rights.mjs add-admin NAME
node rights.mjs
```

Open http://127.0.0.1:8750: the first screen shows what to do, step by step. In PDFBrick, open a PDF and choose Tools, Protect for people.

**On your own PC:** protected files open while the PC is on and the server is running. When it is off or asleep nobody gets a key, unless you allowed reading without a connection; nothing is lost, and files open again when it is back. Start it again after the PC restarts. The address is written into every protected document, so files protected under `127.0.0.1` never open on another computer: set up the real address before you share.

For other computers it needs https. Either give it a certificate or put it behind a proxy that does https:

| Setting | What it is | Without it |
| --- | --- | --- |
| `RIGHTS_DATA` | Folder for the database and keys | `data` |
| `RIGHTS_HOST`, `RIGHTS_PORT` | Where it listens | `127.0.0.1`, `8750` |
| `RIGHTS_CERT`, `RIGHTS_KEY` | Certificate and its key (PEM files) | http, on this computer only |
| `RIGHTS_BEHIND_PROXY=1` | A proxy in front does https | |

A renewed certificate is taken up within a minute, without a restart.

30 wrong passwords in 15 minutes from one address make that address wait. Behind a proxy, let the proxy set `X-Forwarded-For` to the address it sees (most do); without it everyone counts as one address.

The server uses about 70 MB of memory on a PC, so a small computer or an old laptop should do. The tests run on 64-bit ARM Linux too; a Raspberry Pi itself has not been tried yet.

## On Windows, without commands

The app PDFBrick Rights runs the server for you, with Node inside. It asks for a name and a password, then for a folder for the backups, and that is all. It starts with the PC if you leave that on, makes a checked backup every day, and can put one back. Close the window and it goes on; its picture stays beside the clock.

- There is no download yet: each run of the "Windows app" workflow on GitHub keeps an installer. It is not signed, so Windows warns about it.
- Everything is kept in `%LOCALAPPDATA%\PDFBrick Rights Data`. Taking the program off leaves that folder, because without it no protected file opens again.
- When a backup is put back, the data from before stays beside it in a folder named `data-before-` and the date.
- It listens on this PC only, at port 8750. For other computers, use the settings above with the server itself.
- To build it on Windows with Rust: `app\node.ps1`, then `cargo tauri build` in `app\src-tauri` (tauri-cli 2.13.0).

## Running it for real

On Linux, as a service that starts with the computer and starts again if it stops:

```
sudo useradd --system --home-dir /var/lib/pdfbrick-rights --shell /usr/sbin/nologin pdfbrick-rights
sudo mkdir -p /opt/pdfbrick-rights && sudo cp -r package.json rights.mjs src page vendor /opt/pdfbrick-rights/
sudo install -d -o pdfbrick-rights -g pdfbrick-rights -m 700 /var/lib/pdfbrick-rights /var/backups/pdfbrick-rights
sudo install -d -g pdfbrick-rights -m 750 /etc/pdfbrick-rights
sudo nano /etc/pdfbrick-rights/settings          # one setting on each line: RIGHTS_BEHIND_PROXY=1
sudo chgrp pdfbrick-rights /etc/pdfbrick-rights/settings && sudo chmod 640 /etc/pdfbrick-rights/settings
sudo cp deploy/pdfbrick-rights.service /etc/systemd/system/
sudo -u pdfbrick-rights env RIGHTS_DATA=/var/lib/pdfbrick-rights node /opt/pdfbrick-rights/rights.mjs add-admin NAME
sudo systemctl enable --now pdfbrick-rights
```

It expects Node at `/usr/bin/node`. There is a `Dockerfile` too; keep `/data` in a volume, or everything is lost with the container.

**Is it well?** `/api/health` answers 200, or 503 when the server cannot write its data. Point your monitor at it.

**A newer version:** make a backup, stop the server, replace `rights.mjs`, `src`, `page`, `vendor` and `package.json`, start it. The data is brought up to date by itself. An older version then refuses to start on it; to go back, restore the backup into an empty folder.

## Reading without installing anything

People can also open `/view` on the server's address, sign in and choose the file they were sent. It is opened in their browser and not sent to the server. There is no copying, printing or editing there.

## Keeping the locked files here, if you want

Off at first. An admin switches it on under Documents, **Keep files here**. Whoever shares a document can then put its locked file on this server, and the people who may open it find it under **Your documents** on `/view`, without waiting for a mail.

- **What that costs:** the keys are on this server too. Whoever controls its computer could then open the files kept here. Without this, that person would still need the files.
- Only files locked by PDFBrick are taken, each for its own document. A readable PDF is refused.
- **Links:** on the document's page, **Make a link** gives an address to send. It ends on a day you choose and, if you like, after a number of uses. It gives the locked file; to open it a person still signs in.
- The limits (100 MB for a file, 5 GB in all) are on the same page. 500 MB of the disk always stay free.
- **A backup does not hold these files.** Copy the folder `files` in the data folder yourself. After a restore put it back into the data folder and start the server again. Without it everything else works: who may open what is unharmed, and the documents say that the file is not here any more.
- A proxy in front must let files of that size through, and take its time: often there is a setting for the largest upload.

## Groups

Give access to a group and everyone in it has it, for as long as they are in it. Access given to a person by name comes before their groups, and so does access taken away from them.

## People who come, change and leave

Under People, for whoever manages the server:

- **Someone is leaving.** Choose who takes over. Their documents and collections go to that person, their groups, access and assistants end, and the account is switched off: all of it or nothing. You see what will happen first. Afterwards the page lists the copies that can still be read without internet, and until when.
- **Compare two people.** Only what differs, and why each has it. Tick what the other one should get too. They get the same as the first person has, never more, and never the right to share or manage.
- **Profiles.** What a new person starts with, such as Teacher: their groups, and whether they read or share. A new person can also start with the groups of a colleague. A profile never lets anyone manage the server.

**Search**, at the top, finds people, groups, documents and collections by a few letters. Who shares finds only what is theirs.

## Assistants

An AI assistant or a script can look after access for you. Open **Documents**, then **Assistants**, and choose what it may do:

| Choice | What happens |
| --- | --- |
| Look things up | It sees titles, who may open what and what happened. It changes nothing |
| Suggest changes | Each change waits on your first screen until you say yes, for 7 days |
| Small changes by itself | It may let a few people a day read something they had nothing on. Everything else waits for your yes |

It acts for you and never can do more than you can at that moment. It ends after 90 days unless you choose otherwise, and one press switches it off. Its key is shown once: treat it like a password.

**An AI app that speaks the Model Context Protocol (MCP):** put a copy of this folder on the computer the app runs on. It needs Node 22.13 there and nothing else. Then add this to the app's settings, with your own address and key:

```json
{
  "mcpServers": {
    "pdfbrick-rights": {
      "command": "node",
      "args": ["/path/to/assistant.mjs"],
      "env": { "RIGHTS_URL": "https://rights.example.com", "RIGHTS_ASSISTANT_KEY": "pdfbrick_assistant_..." }
    }
  }
}
```

What the assistant looks up (titles, names, history) goes to the AI app you connect, and from there to whoever runs it. The documents themselves do not: this server never has them.

In front of it stands AppDoor, a door for AI apps: the app may only look things up, unless you chose more when you made the key. The server asks for your yes as before. `assistant.mjs` alone works too, but without AppDoor and without the commands of the Terminal; it says so when it starts.

**A script** sends the key as `Authorization: Bearer KEY` to the addresses under `/api/assistant/`. They are listed at the end of `src/parts/assistants.mjs`.

## Questions in your own words

Under **Answers** you can type a question. The ready questions about access are answered from the server's own data. For anything else, MindBot runs in your browser: it finds the right help text, looks something up with a command, or puts a change into the line of the Terminal for you to read and send. It says when it does not know. Your question goes nowhere but to this server, and is not kept.

MindBot and AppDoor are in the folder `vendor`. Without that folder everything else works. How to replace them: [vendor/PIN.md](vendor/PIN.md).

## The Terminal

For people who like to type, and for scripts. **On the page:** open **Terminal** in the menu, or on a phone at the end of **Documents**. Write `help` to see every command, for example:

```
who "Summer plan"
give "Summer plan" "Rosa Lane" --may print --until 2030-01-31
ask who can print
```

Before something changes, it says what will happen and asks. It is no shell: it starts no program and reads no file, and it can do no more than you can on the other pages. Passwords, phone codes, roles, new accounts and restoring are not in it.

**Without a window**, on any computer with Node 22.13 and a copy of this folder:

```
node terminal.mjs --server https://rights.example.com who "Summer plan"
```

There are two ways in:

- **You sign in** when it asks. The password and the phone code are not shown while you type, and nothing is kept on the disk. Without a command it stays open for one after another.
- **An assistant's key**, for scripts and scheduled tasks: make an assistant (see above) and put its key in `RIGHTS_ASSISTANT_KEY`, or in a file named with `--key-file FILE`. It looks things up; what would change something waits as a suggestion until you say yes on the server's page.

`--json` gives an answer for programs. `--yes` before or after a command does it without asking, and then titles must be written in full. It ends with 0 done, 1 refused or failed, 2 the line is not right, 3 it waits for a yes. A password or key in the command line itself is refused, and so is an address without https, except on this very computer.

## A second step: a code from the phone

After the password, the server asks for six digits from an authenticator app on the person's phone. Anyone with a password
here turns it on: click your name at the top, then **Phone code**. Scan the picture, type the code, and keep the ten codes on
paper for when the phone is not there. Each code works once.

| Setting | What it does |
| --- | --- |
| `RIGHTS_SECOND_STEP=optional` | Each person decides. This is how it starts |
| `RIGHTS_SECOND_STEP=admins` | Admins must have it |
| `RIGHTS_SECOND_STEP=all` | Everyone with a password here must have it |

Someone who must have it and does not yet can only set it up, on this server's page. **Lost phone and paper:** an admin
opens People, presses the name, then **Phone lost**. For the last admin, `node rights.mjs reset-admin NAME` takes it off. People with the
company sign-in use that one's second step.

Reading and protecting with PDFBrick needs version 1.5 for such an account; PDFBrick 1.4 cannot ask for the code.

## Signing in with a company account

Works with Microsoft Entra ID, Keycloak and others that speak OpenID Connect. Register an application there with the redirect address `https://YOUR-ADDRESS/sso/back`, then set:

| Setting | What it is |
| --- | --- |
| `RIGHTS_URL` | The address people open, such as `https://rights.example.com` |
| `RIGHTS_SSO_ISSUER` | Entra ID: `https://login.microsoftonline.com/TENANT-ID/v2.0`. Keycloak: `https://HOST/realms/REALM` |
| `RIGHTS_SSO_CLIENT`, `RIGHTS_SSO_SECRET` | The application's ID and secret |
| `RIGHTS_SSO_NAME` | What the button says after "Sign in with" |
| `RIGHTS_SSO_NEW=no` | Nobody gets a new account by signing in |

On a first visit a person gets a reader account, which can open nothing until someone gives it access. Someone who already has an account here with a password keeps it: under People, on their name, **Company sign-in** makes a link that joins that account to the company account of the person you send it to. It works once, for 7 days. With `RIGHTS_SSO_NEW=no` this is the only way in.

Someone removed at the company stays signed in here for up to 12 hours: turn their account off here too.

Every change is tested against a real Keycloak. Entra ID has not been tried yet.

## Several organizations on one server

Only if you need it: a school and a club, or an office that runs this for its clients. Each has its own host name, people, documents, keys and history, in a folder of its own. With one organization nothing here matters to you.

A school has a server at `rights.school.example`. Now a club joins it at `rights.club.example`. On the server's computer, with `RIGHTS_DATA` set and under the account the server runs as:

```
node rights.mjs first-org school rights.school.example             the server that is here already; nothing is moved
node rights.mjs add-org club rights.club.example "Rosa Lane"       a new one and its first admin; asks for a password
```

Start the server again once. After that it takes up changes by itself.

- The host name must be the very address people use, with its port if there is one: `rights.school.example:8443`. Two names: `NAME,OTHER`. Any other name gets the answer that nothing is there.
- Both names must lead to this computer, and the certificate must hold both. A proxy in front must pass the host name on (nginx: `proxy_set_header Host $http_host;`).

| Command | What it does |
| --- | --- |
| `orgs` | Lists them, with their folders and last backups |
| `org-off NAME`, `org-on NAME` | Switches one off or on. Nothing is ever deleted |
| `org-title NAME "Hill School"` | The name people see when they sign in |
| `org-hosts NAME HOST` | Other host names. Keep the old one too: it is in every protected file |

**Every other command** then needs to know which one: `node rights.mjs backup FILE --org club`. Only `auto-backup` without it makes one for each. The backups made every day cover all that are on: those of the first go into `RIGHTS_BACKUP_DIR`, those of each other into a folder there with its name.

**Settings:** the first goes by the environment as before. Each other can have a file `settings` in its folder, `places/NAME`, with lines such as `RIGHTS_SSO_ISSUER=...`: `RIGHTS_URL`, everything that begins with `RIGHTS_SSO_`, `RIGHTS_SECOND_STEP`, `RIGHTS_BACKUP_PASSFILE`, `RIGHTS_BACKUP_KEEP`. Company sign-in is never shared. Switch it off and on for a change to count.

**One is broken?** It says that it is out of order, and the others go on. The server's own log says why. `/api/health` at its host name tells about it alone; at `127.0.0.1` it tells whether all are well, without names. To restore it: `org-off NAME`, move its folder away, `restore FILE --org NAME`, `org-on NAME`. For the first one move only `rights.db`, `rights.db-wal`, `rights.db-shm`, `keys.json` and `files`: the folder `places` beside them holds the others.

A backup does not hold `organizations.json` (which host name is whose) or the files `settings`. Copy them too. There can be 50 at most. What they still share is in [SECURITY.md](SECURITY.md).

## Backups: do this first

**If this server is lost without a backup, no protected document can ever be opened again.** That includes yours.

```
node rights.mjs backup FILE          one encrypted file with the database and keys; the server may go on running
node rights.mjs check-backup FILE    proves it can be restored, and changes nothing
node rights.mjs restore FILE         into an empty data folder, here or on another computer
```

The locked files kept on this server, if you switched that on, are not in it: copy the folder `files` too.

Whoever has the file and its passphrase can open every document. Keep them in two different places.

**Every day by itself:**

| Setting | What it is |
| --- | --- |
| `RIGHTS_BACKUP_DIR` | An existing folder, best on another disk or computer |
| `RIGHTS_BACKUP_PASSFILE` | A file with the passphrase, not in that folder |
| `RIGHTS_BACKUP_KEEP` | How many are kept (14) |

Each backup is restored once to prove it works. When one fails, or the master key was changed after the last one, the People page says so. Write the passphrase down somewhere else as well: if this computer is lost, the file with it is lost too.

**Restoring, step by step:**

1. Stop the server. Move what is left of the old data folder somewhere safe; do not delete it.
2. `node rights.mjs restore FILE` with `RIGHTS_DATA` set to an empty folder, under the account the server runs as.
3. Wait for "Restored ... documents". Every key has then been read back.
4. If you keep locked files here, put your copy of the folder `files` into the data folder.
5. Look through who may open what, then start the server and make a new backup.

**It was interrupted** (power cut, closed window)? The server refuses to start there and says so. Run the same command again: it clears what the unfinished restore left, and nothing else, and starts from the beginning. The backup file is never changed.

Assistants are switched off by a restore: make new ones. A restored server is as it was on the day of the backup. Access you took away after that day is back, so look through the documents before you start it.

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

Who is trusted with what, and how to report a problem: [SECURITY.md](SECURITY.md).

## Tests

`npm test`
