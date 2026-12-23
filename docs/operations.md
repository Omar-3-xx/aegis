# Running AEGIS

## Where it runs

- One Node.js 24 service with one disk. The store is `<data>/aegis.db` (SQLite, WAL) and the files are
  `<data>/files/<sha256>`, on the same disk, so one disk backup holds both. `AEGIS_DATA_DIR` names the data folder.
- Hosting must be in Europe or Egypt, over HTTPS, with encrypted storage (NF-01). The owner chose Railway in Europe
  on 14 December 2026: its own project, `aegis`, on the Railway account he already pays for, with nothing shared with
  any other project there.

## On Railway

**Live since 14 December 2026:** https://web-production-4e8e91ae.up.railway.app (project `aegis`, service `web`, disk
`web-volume-yD9l` at `/data`, all in Europe, `europe-west4`). The code: the private repository `Omar-3-xx/aegis`, whose
checks (type check, tests, build, secret scan) run once on every pull request and again on main once it is merged.
The store starts empty: nobody can sign in until the first System Administrator is set up (First start, below).


| Piece | Where |
| --- | --- |
| The image | `Dockerfile`: Node 24, `pnpm install --frozen-lockfile`, `pnpm build` (which type-checks everything first), then `next start` on the host's port |
| The data | the service's disk, mounted at `/data` (`AEGIS_DATA_DIR`): `aegis.db`, `files/`, `backups/` |
| The release list | `instrumentation.ts` records the running release when the server starts (`src/server/start.ts`), before it answers anyone (CM-03) |
| The nightly run | `instrumentation-node.ts` runs `scripts/daily.ts` once a day after 00:30 Cairo time (`AEGIS_NIGHTLY=on`, set in the image); `nightly.json` on the disk says how far it went, so a finished night never runs twice and one that stopped is started once more (BR-07) |
| The health page | `/api/healthz`: `ok`, `store`, `revision` (the commit, `AEGIS_REVISION`) and `lastBackup`. Open to everyone; it says nothing about any person or record |
| Disk backups | Railway's daily (6 days) and weekly (27 days), switched on in the disk's settings: the second layer under AEGIS's own nightly backup |
| A deploy | `node scripts/deploy.mjs https://<address>`: from a clean `main` only, linked to `aegis` only; it is rehearsed on a backup of the live store first (**Putting an update on the host**, below), and waits until the health page reports the new commit |

Setting it up once, from `F:\AEGIS` on main:

```
railway init --name aegis
railway add --service web
railway scale --service web eu-west=1 us-west=0
railway volume add --mount-path /data
railway domain
node scripts/deploy.mjs https://<the address railway domain printed>
```

Scale to Europe **before** adding the disk: the disk is made where the service is. Then, in Railway's settings for
the service, set the health check to `/api/healthz`, and switch on the disk's daily and weekly backups.

## Putting an update on the host (BR-08, release 1.66.0)

`node scripts/deploy.mjs https://<address>` does it all, in this order:

1. The host takes a backup, and the backup is brought here into a temporary folder.
2. The update opens a copy of that backup, as the host would, and `scripts/rehearse.ts` compares it with the backup:
   every row of every table is still there and unchanged, the audit chain is intact and reaches the record the backup
   ended with, and each person's To Do holds the same work, theirs to do or with another, with the same due days as the
   running release gives it. Work that nobody would have to do any more is said first.
3. Only then is the update uploaded. Whatever happens, the temporary folder is deleted: it holds every person's record.

- One changed or lost row stops it: nothing is uploaded, and the site runs what it ran.
- An update that is meant to change what people have in their To Do says so:
  `--lists-change "<why>"`. The lines that differ are shown either way, without naming anyone.
- `--rehearse-only` does steps 1 and 2 and uploads nothing.
- **The way back:** the last line of every deploy gives it: `node scripts/deploy.mjs https://<address> --back <commit>`.
  It puts that earlier release on the host after the same backup and the same rehearsal. The store stays as it is: an
  update only adds to it, so the earlier release opens it and what the update added waits there.
- It reaches the host over ssh with the key of the laptop copy (`AEGIS_HOST_KEY`, `AEGIS_HOST` for another key or host).

## Settings

| Variable | What it is |
| --- | --- |
| `AEGIS_DATA_DIR` | The data folder (store, files, backups). |
| `AEGIS_BACKUP_DIR` | Optional: a separate folder for backups. |
| `AEGIS_STAFF_FEED_URL` | The Phoenix staff feed: `https://phoenix-hr.satopharma.com/api/integrations/aegis/staff`. |
| `AEGIS_STAFF_FEED_TOKEN` | The same token set on Phoenix as `AEGIS_STAFF_FEED_TOKEN`. Never committed. |
| `AEGIS_STAFF_FEED_FILE` | Instead of the two above: a file of the same shape (demonstration and tests). |
| `AEGIS_MESSAGES_TOKEN` | What Phoenix reads the messages with (**Phoenix** below): 32 characters or more, the same on both. Never committed. Unset, nobody reads them. |
| `AEGIS_PHOENIX_KEY` | The public half of the key Phoenix signs tickets with: 43 characters. Unset, nobody comes in from Phoenix. |
| `AEGIS_PHOENIX_URL` | The page of AEGIS inside Phoenix, an https address. Unset, the sign-in page speaks of the set-up code only. |
| `AEGIS_BUILDER_HR_ID` | The builder's HR id: AEGIS refuses them any role but Inspector. **Unset since 14 December 2026, until the owner calls the freeze** (see below). |
| `AEGIS_CHROME` | The browser AEGIS prints SOP papers with. The image sets `/usr/bin/chromium`; on Windows AEGIS finds Chrome or Edge itself. |
| `ANTHROPIC_API_KEY` | Claude's key (see **Claude** below). Never committed. Without it every screen works by hand. |
| `AEGIS_READER_MODEL` | Optional: the Claude model that reads and checks. Unset, it is `claude-opus-5-5`. |

## First start

1. Deploy with an empty data folder.
2. `node scripts/bootstrap-admin.ts <HR id> "<name>" "<job title>"` prints a one-time set-up code for the first System
   Administrator. They choose a password and set up their authenticator on the set-password screen. Signing in asks for the password
   only; the authenticator code is asked again whenever a new password is set (AC-04).
3. They give the second System Administrator their role (AEGIS warns while there is only one), then the Document
   Controller and the Quality Approver.
4. "Read the staff list now" under Staff link creates every other account from Phoenix.

## At the freeze: the builder steps down

On 14 December 2026 the owner decided that Omar Gawish (the builder) holds System Administrator while AEGIS is built,
so he can run accounts, roles and settings himself through AEGIS's own screens, each change audited with his
name and a reason.
`AEGIS_BUILDER_HR_ID` was removed from the `web` service that day. **When the owner calls the freeze, before the IQ** (no date is set: his decision of 16 December 2026),
in this order:

1. IT's System Administrator account is made and given the role on the People screen, so AEGIS keeps two.
2. On Omar's page, System Administrator is removed and Inspector is given, each with the reason "validation: the
   builder steps down (AC-08)".
3. `AEGIS_BUILDER_HR_ID=B-10` is set again on the `web` service (it redeploys).
4. The user access report is printed and filed with the validation evidence: it shows him as Inspector only.
5. The test evidence is run again on the frozen commit, from a clean checkout of it with nothing uncommitted:
   `npm run test:evidence`, then `validation/results.json` is committed on its own. CI's run of the suite on that
   commit is then checked with `node scripts/evidence.ts check ci-results.json --freeze`: the saved results must be
   of the frozen release, list exactly the tests that run, hold no failure, and have been run on exactly the frozen
   files (audit of 18 December 2026, D1 and D3).
6. Quality reviews and approves the URS (AEGIS-URS-001, issued as Approved rather than Draft) and the traceability
   (`validation/traceability.json`, with `reviewedBy` and `reviewedOn` filled in), before the IQ (D4). The
   compliance matrix then names the reviewer instead of "waits for the Quality Approver review".
7. `FROZEN_AT` in `src/lib/version.ts` is set to the frozen release, in a change of its own. From then on every
   release above it must name its approved change request (`CC-YYYY-NNN`) as its `changeRef`, and CI refuses one
   that does not (NF-03, CM-03; audit of 18 December 2026).

## Accepted risk: inline scripts in the content policy

The content security policy (`next.config.ts`) still allows `'unsafe-inline'` scripts, because the framework writes
its page data as small inline scripts. Every script AEGIS serves comes from its own address, no page takes HTML from a
user, and every text a user writes is shown as text, never as markup, so an injected script has no way in. Removing
it needs a fresh value on every page (a nonce), which stops pages being served from the cache. The audit of
18 December 2026 noted it; it is kept as an accepted risk and looked at again at each framework upgrade.

## When every System Administrator is locked out (AC-05, release 1.19.0)

Five wrong passwords in a row, at sign-in or at a signature, lock an account, and only a System Administrator unlocks it
on the People screen. If every System Administrator is locked, the one who runs the host unlocks an administrator's
own account from the command line, with a reason; the unlock is recorded in the audit trail as done on the host:

```
railway ssh   (into web)
cd /app && node scripts/unlock-account.ts <HR id> "<reason>"
```

It refuses any account that is not a System Administrator's: those are unlocked on the People screen.

Read-only look at the live store (no change is possible through it): `railway ssh` into `web` and open
`/data/aegis.db` with `node:sqlite` and `readOnly: true`.

## Loading papers into Document Control from the laptop

Papers written outside AEGIS (the Phase 0 drafts, Quality's own forms) are loaded as Issue 01 Drafts through AEGIS's
own functions, never by a raw insert, so every step is in the audit trail under the person it is done for:

1. Put each PDF (and its Word source, if any) in one folder, named by its code, and write a short script that imports
   `/app/src/lib/documents.ts`, `files.ts` and `users.ts`: `createDocument`, then `storeFile` and `attachDraftFile`
   (PDF) or `attachWordSource` (.docx). The first load, 14 December 2026, is kept in
   `QMS/Stage 0 - Paper/_load into AEGIS/`.
2. Send the folder to the `web` service over ssh (base64 through `bash -s`) into `/tmp`, and check its fingerprint.
3. On the service, from `/app`: `node scripts/backup.ts`, then the script with `--dry`, then the script itself, then
   `node scripts/verify-chain.ts`.

A code cannot be chosen: AEGIS gives the next free number for the department, kind and parent, so papers are loaded
in code order (QAS001 before QAS002, F01 before F02), and the script stops if AEGIS would give a different code than
the paper carries.

## Every night (after midnight, Cairo time)

`node scripts/daily.ts`: the effective-date switch, the Effective copies still missing (below), the staff link and who is told of its changes (below), the 1 July refresher, overdue notices (TR-09: once to the line manager, and once more to Quality a week later), the page of the month and what is missing (both below), set-up codes that
expired unused (a notice to every System Administrator, once per code), the scans read for the search (NV-11, with
Claude's key), the audit-chain check, the seals of locked
records, the check of every stored file, the free space on the disk, the backup, and on Sundays (or after 7 days without one) the restore test. A failed step alerts
the System Administrators and the others still run. Each result is in the audit trail.

- **A run that never finished** (BR-07): the run writes each step it reaches in `<data>/nightly.json`, and its end as its
  last act ("Nightly run finished"). One that stopped before that, or hung for three hours, is started once more from
  05:00 Cairo time ("Nightly run started again"). If that one stops too, every System Administrator is told ("Nightly run
  did not finish"), with the step it stopped at: read the server log, then run `node scripts/daily.ts` by hand. Doing
  the night twice does nothing twice. The System screen shows how the last night ended.

- **The effective-date switch and the Effective copies** (DC-08, DC-19, DC-35, release 1.67.0): an approved issue takes
  effect on its date only when everyone given it has signed, or a Quality Approver let it with a reason. One that waits is
  recorded once ("Waits past its effective date") and the issue in use stays in use; it takes effect by itself with the last
  signature, and that day is its effective date. The next step makes every Effective copy still missing: the one of an issue
  that waited, printed again with its real date, and any the approval could not make because the printing program did not
  start. A failed copy names its document in the server log; the document itself is in use and is opened as the signed original.

- **The page of the month** (MN-01 to MN-04, release 1.76.0) is made in the night of the first working day of each month, for
  the month before. Nights that were missed skip no month: the next one makes every page that is owed. A page nobody signed
  in five working days goes to the Chief Executive Officer as it stands. The working days need the holidays of the new year
  on the System screen before it begins.
- **What is missing** (GP-01, GP-02) is looked for every Sunday, or on the next night when a Sunday was missed; a role nobody
  holds, every night. It sends nothing: each kind is a line in the list of one person who can mend it.

- **The audit chain** runs before the backup, and the live chain must still reach the last record of every backup kept on
  the host. On its own the chain cannot see records cut off its end; the backups still hold them.
- **The seals of locked records** (table `record_seals`, `src/lib/seals.ts`): every record locked for good (an approved
  issue or CAPA plan, a release decision, a closed record, a completed training, an answered review) is sealed with a
  SHA-256 fingerprint on its first night, and one audit record ("Locked records sealed") carries the fingerprint of that
  night's seals. Every later night each record is compared with its seal. A difference is a change made in the
  database file behind AEGIS's back: it is recorded ("Locked record changed outside AEGIS"), every System Administrator
  and every Quality Approver is told (AT-08), and the step fails. Compare the record with the newest copy away from the host.
- **The stored files** (BR-02, BR-03, `src/lib/store-health.ts`): every file in `files/` is read and hashed against the
  fingerprint recorded for it in the `files` table. Opening a file checks it too, and the backup checks a file only the
  first time it copies it, so without this a file changed or lost after its first backup would wait for someone to open
  it. Each night is recorded ("Stored files checked"). A file that differs or is gone is recorded ("Stored file changed
  or missing", with its name), every System Administrator and every Quality Approver is told (AT-08), and the step fails.
  Put the file back from `backups/files/<sha256>` or the newest copy away from the host (its name is its fingerprint).
- **The disk** (BR-01): the free space on the disk of the data folder is recorded every night ("Disk space checked").
  Below 15% free or below 2 GB free, whichever comes first, it is recorded as "Disk space low", every System
  Administrator is told, and the step fails, so the nightly run ends in failure, every night until there is room again
  (since release 1.23.0; before it the run still passed). The backup after it is still attempted. Make the volume larger
  on the hosting platform: when it is full AEGIS can save no record, no file and no backup.

## Phoenix: messages, and the way to a password (MS-01 to MS-05, AC-17, SL-07, release 1.70.0)

AEGIS never writes to Phoenix (SL-01). It keeps the lines it prepared, and Phoenix asks for them.

- **What a person is told.** The server looks every minute (`src/server/message-clock.ts`). On the morning of a working
  day, from 09:00 Cairo time, each person who has something new, something due in three days or less, or work of others
  that is late and that they can give to someone else, has one message. Harm to a patient, a recall, and the last day of
  something for the Authority never wait for the morning. A message says how many and by when; it names no patient,
  product, document or person. The log says how many were told; "could not be prepared" there names an account by its
  number, and the System Administrators are told once a day.
- **When nobody opens an urgent one** for two hours and its work still waits, the System Administrators are told, once and
  between 09:00 and 20:00. Call the person, or let somebody else take the step.
- **Whom they go to** is chosen on the Staff link screen by a System Administrator: a team, Quality, or everyone. Nobody
  is chosen when the release is installed. Start with one small team, look at "Opened" on that screen for a week, then add.
  From the first choice on, what cannot wait goes to whoever has the work, in the chosen team or not.
- **How Phoenix reads them:** `GET /api/phoenix/messages` with `Authorization: Bearer <AEGIS_MESSAGES_TOKEN>`. An hour
  without a read is told to the System Administrators with the next morning. When AEGIS does not answer, or answers and has
  not looked at the work for fifteen minutes (`lookedAt` in the answer), it is Phoenix that tells them. What Phoenix never
  took is given again when it comes back, and what was done meanwhile is left out.
- **What Human Resources reads in Phoenix** (SL-08, SL-09, release 1.79.0): `GET /api/phoenix/hr`, with the same token. It
  answers what each leaver still has (printed copies and where they are; records, actions, issues, drafts and reviews in
  their name, by number) and the days of audits and training with the people they need. Phoenix asks when somebody opens
  its Leavers tab, its HR Calendar or a request for leave, and when it tells somebody that a request waits for them; it
  keeps no copy of the answer; when AEGIS does not answer, its screen says
  so. An audit is in it only once its notice is sent.
- **To change the token**: set the new one on AEGIS and on Phoenix on the same day. Between the two, Phoenix is refused (401)
  and nothing is lost.
- **A password from Phoenix** (AC-17): the person presses "Make your AEGIS password" in Phoenix and confirms who they are
  there. Phoenix signs a ticket for that person, good for two minutes and one use, and AEGIS opens the page where they
  choose a password. Quality and the administrators keep the set-up code and the authenticator (AC-04). To close this way
  at once, take `AEGIS_PHOENIX_KEY` off the host: messages go on, and everyone sets a password with a code again.
- **The key.** Made once: `node -e "const c=require('crypto'),k=c.generateKeyPairSync('ed25519');console.log(k.publicKey.export({format:'jwk'}).x);console.log(k.privateKey.export({format:'jwk'}).d)"`.
  The first line is `AEGIS_PHOENIX_KEY` here; the second is the private half, and is set on Phoenix only. AEGIS cannot
  make a ticket: it holds the public half. A new pair replaces both on the same day; a ticket already signed ends with the
  old one. **Every copy of AEGIS has a pair of its own**: a rehearsal or demonstration copy that held the live public key
  would take a ticket Phoenix signed for the live one.
- **A Phoenix password that somebody reset is a way in.** Whoever signs in to Phoenix as a person can choose that person's
  AEGIS password. A reset is in the audit log of Phoenix, not of AEGIS; the person and their line manager are told in both
  places the moment an AEGIS password is chosen. When somebody says "it was not me": lock nothing by hand, disable the
  account on the People screen, then read both audit logs.
- **Who is told of a joiner, a mover and a leaver** (SL-07): whoever heads Human Resources and Pharmacovigilance (the
  department QPPV in Phoenix), and the line manager, the old and the new. The heads are read from the staff list: the
  one active person of the department whose line manager is not in it, or, of several, the one who manages others there.
  When the list does not show one, the administrators are told so.

## The one door, and Pharmacovigilance (RP-01 to RP-07, release 1.71.0)

Everybody reports with one button, and Quality sorts it the same working day. Nothing has to be set for that part.

- **Two roles must be given by a System Administrator** on the People screen, right after the release is installed: the
  QPPV and the deputy. AEGIS gives them to nobody by itself. While neither can sign in, a report of harm goes straight to
  Quality with "Call them now", and only then do the System Administrators read on Home that the role is missing.
- **The clock** starts when the report is sent: the QPPV has it at once, the deputy as well from the end of that day or
  after four hours, whichever is later, and Quality calls them when nobody opened it for two hours. Harm that is told
  later starts the two hours again. The three times are in `src/lib/safety.ts`, and the words that can mean harm in
  `src/lib/harm-words.ts`.
- **In Phoenix** they are told only from the first choice of people on the Staff link screen on.
- **What is private**: who was hurt and whom to call are read by whoever wrote them, Quality, the Inspector,
  Pharmacovigilance and whoever follows the complaint it became. The rest of a product team does not see
  them, on the screen or on paper. The audit trail says only on which report they stand, and they are in every backup.

## Official holidays (GEN-13, release 1.66.0)

A System Administrator writes the holidays of each year on the System screen from the list the Cabinet announces; from
1 December the list of the next year waits in their To Do. A deadline in working days skips them. A holiday counts only
for the deadlines given after the day it is written, and the database refuses one written on its day or later, so a
deadline already given never moves. When the Cabinet moves a holiday, take the old day off with the reason and write
the new one. A deadline at the Authority never waits for a holiday: AEGIS cannot know that the Authority does.

## Backups (BR-01 to BR-05)

- Each backup is `backups/snapshots/<name>/` (a `VACUUM INTO` copy and `manifest.json` with every file's checksum, the
  record counts and the audit-chain head) plus the shared `backups/files/<sha256>`. Everything is written read-only.
- The authenticator keys are taken out of every backup as it is written (AC-04, release 1.19.0), so no backup and no
  copy away from the host holds them. After a restore from a backup, each Document Controller, Quality Approver and
  System Administrator sets up the authenticator again with their next set-up code; signing in is unchanged.
- The hosting platform's daily disk backup is the second layer. A copy is kept away from the platform every day (at
  least weekly is required): see "The copy away from the host" below.
- The restore test restores into a temporary folder and checks the store's checksum, the audit chain (and that it
  still reaches the head recorded at backup), every file checksum and the record counts. The result is recorded in
  AEGIS (System screen) and a failure alerts the System Administrators.
- A full restore drill of the whole service (BR-04) is carried out and recorded before go-live and once a year. Each
  drill also restores **the copy kept on the laptop** (below), so the copy that would be used if the platform were lost
  is proven to restore, not only the backups kept on the host.

### The restore drill of the copy away from the host (BR-03, BR-04)

At least once a year, and at every drill, a System Administrator restores one ZIP the laptop keeps:

1. Pick the newest `F:\AEGIS Backups\AEGIS whole system <date> (<backup name>).zip`. A whole-system copy taken from the
   Backup screen has the same shape and can be used too (`README.txt`, `manifest.json`, `aegis.db`, `files/<sha256>`).
   Note its SHA-256 (`Get-FileHash`).
2. Send it to the `web` service into `/tmp` the way the papers are sent ("Loading papers into Document Control" above:
   base64 through `bash -s`, over the same ssh as `scripts/off-host/copy-off-host.ps1`), and check its SHA-256 there.
3. On the service, from `/app`: `node scripts/restore-test.ts --from /tmp/<the ZIP>`. It restores the copy's database
   into a separate temporary folder and runs the same checks as the weekly restore test, on the copy itself: the
   database against its checksum, the copy's audit chain and that the live chain still reaches the copy's last record,
   every record count against the manifest, and every file in the ZIP against its checksum. The live store is only
   read, apart from the result that is added; the service needs free memory of about twice the ZIP's size.
4. Delete the ZIP from `/tmp` (it holds every person's record). The result is on the System screen with the restore
   tests, named "<backup name> (copy away from the host)", and in the audit trail ("Restore test passed" or "Restore
   test failed"); a failure alerts every System Administrator. Write the result into the drill record.

The laptop task is not changed by this: it still checks every ZIP against its manifest as it arrives.

## The Backup screen (BR-06, release 1.4.0)

Everyone has **Backup** under their own name at the top of the screen, and whoever runs the system also on Administration, with three buttons: **Back up to Google Drive**, **Back up to this computer**
and **Back up to an external disk**. Each saves one ZIP file into a folder the person picks once (their Google Drive
folder on the computer, a folder, or a folder on the disk); the browser remembers the folder. A browser that cannot
write to a folder (a phone, Firefox, Safari) downloads the file instead.

- A **System Administrator** copies the whole system: a backup taken at that moment, with its manifest, the database
  and every stored file, each checked against its checksum before the file is handed over. It holds every person's
  record and sign-in details: it is kept where only the System Administrators can reach it (BR-05).
- **Everyone else** copies their own record only: account, roles, training record (CSV), the files attached to their
  training, their own audit records and the notices prepared for them.
- Every copy is in the audit trail ("Backup copy taken"), with where it was going.

## The copy away from the host (BR-01)

The owner's laptop keeps the weekly copy away from Railway, every day:

- Before it fetches anything, it reads the last record of the newest copy it keeps and has AEGIS check that the live
  chain still reaches it (`node scripts/backup-out.ts --anchor <record> <hash> <where>`, recorded as "Audit chain
  checked against the copy away from the host"). A chain rebuilt on the host no longer reaches it: AEGIS records
  "Audit chain differs from the copy away from the host", tells every System Administrator and Quality Approver, and the run stops with
  `FAIL` in the log, keeping every copy it has.
- A run asks the host for the name of its newest backup (`--newest`) until the laptop keeps the one taken that day, so the
  copy is of last night's backup and not of the one before it. Nothing is fetched twice.
- `scripts/off-host/copy-off-host.ps1` fetches the newest backup over ssh (`scripts/backup-out.ts`, base64 on the
  wire), checks the database and every file against the manifest, keeps it in `F:\AEGIS Backups`, and only then
  records "Backup copied away from the host" in AEGIS (`node scripts/backup-out.ts --checked ...`).
- Every run it copies any missing ZIP to **Google Drive** (`<Google Drive>\My Drive\AEGIS Backups`, uploaded by
  Google Drive for desktop, a folder of its own apart from anything of Phoenix) and to every plugged-in **external
  disk that has an `AEGIS Backups` folder at its top**. A disk without that folder never receives a copy.
- `scripts/off-host/install-task.ps1` installs it as the task "AEGIS Backup - Copy Away From Host" (every two hours
  from 08:00 and at sign-in, catching up after the laptop was off, no window). One line per run, `OK` or `FAIL`, in
  `F:\AEGIS Backups\copy-log.txt`. Nothing is ever deleted.
- The nightly run checks it: when seven days pass without a copy away from the host, every System Administrator
  gets a notice. The Backup screen shows the last one.
- A rehearsal on a demonstration store: `copy-off-host.ps1 -LocalApp <app folder> -LocalData <a demo data folder>
  -Folder <out> -SpreadTo <a folder>`.

## E-mail

Release 1 sends no e-mail. Notices wait in the outbox and show on each person's home screen; Phoenix shows how many wait (see **Phoenix** above). Sending is switched on
only by Quality's decision.

## Fonts (owner's choice, 14 December 2026)

- Windows shows the approved AEGIS identity faces, Sitka and Bahnschrift, which are Windows system fonts and are never
  shipped.
- Every other device, and every PDF AEGIS stamps on the server, uses the open pair shipped inside AEGIS under the SIL
  Open Font License: **Source Serif 4** for headlines and **Barlow Semi Condensed** for labels and numerals (the
  `@fontsource` packages; the stamp reads `src/fonts/*.woff`, which must ship with the service).
- The text of a written document, on the writing page and on its paper, is set in **Noto Serif** (the same licence,
  `@fontsource/noto-serif`) on every device: the lines end in the same place on both only because the face is the same
  (DC-38). A change of this face, of its version or of a width in `src/paper/pages.mjs` moves the page ends of every Draft.

## SOP papers (DC-19, release 1.1.0)

- An SOP is written in AEGIS (**Start writing** on its document page), on the pages that are printed: AEGIS writes the
  cover, the codes and every number, and lays the text out as the controlled paper in the AEGIS identity. Only the
  signatures are handwritten.
- When the document is sent for review, the server prints the paper with headless Chromium (installed in the image, with
  `fonts-dejavu-core`) and attaches it as the issue's draft, so review, approval and the signed original follow the usual
  route.
- If the browser is missing, the text still saves and the page says the browser that prints it is missing: install Chromium or
  set `AEGIS_CHROME`.
- Every saved text is kept (`sop_texts`, append-only); each paper's record names the exact text it was made from.

## The writing page (DC-36 to DC-39, release 1.68.0)

- **What the author types** is kept in their browser within a second and in AEGIS (`sop_drafts`) within 15 seconds, one
  row for each Draft. It is not a record and no version: only **Save** makes one (`sop_texts`). It is in every backup, and
  it is emptied when the text is saved.
- **Somebody else is writing it**: one person writes a text at a time, in one window. Once ten minutes pass with no key
  pressed there, whoever else may write it takes it over from the page itself, and the audit trail says so. Nothing is
  unlocked from the host.
- **Words that were not saved in time** (a closed laptop, no connection, signed out) wait in the browser they were typed
  in, for that person only, and are offered to them when they open the page there again. They are in no other browser and
  in no backup, so nobody can bring them back from the host.
- **Pictures** of a text are stored files like every other (`files/<sha256>`), named for their document in
  `sop_pictures` and never changed or deleted. PNG and JPEG only; the browser makes a large one smaller first.
- **A text written before this release** opens on the pages with every word it has. What was saved stays as it was saved;
  the page shape is kept from the author's next Save.
- **Going back to an earlier release** (`--back`) keeps every word: beside the pages, each saved text holds its plain
  parts, which the earlier release reads. It shows them without the bold words, the pictures and the merged cells
  of a table, and a text saved there loses these in that version only. Words waiting in `sop_drafts` are not shown there: have
  each author press Save before going back.
- The page is built on ProseMirror (the `prosemirror-*` packages, MIT licence, fixed versions in `package.json`). It
  runs in the browser alone and calls no other server.

## Comments on the line, and forms on their pages (DC-40 to DC-43, release 1.72.0)

- **A comment** (`review_notes`) is its reviewer's own until the review is sent: nobody else sees it, Document Control and
  the administrators included. From then on it is part of the answer, and the database refuses to change or delete it.
- **"Answer each comment on its line first"**: a document does not go back to its reviewers, and is not sent again by
  Document Control, while a comment of the last round has no answer (`review_note_answers`). The author or Document Control
  answers it on the writing page, or on the document's page for an uploaded PDF. Nothing is unlocked from the host.
- **A comment on an uploaded PDF** is on the document as a whole: AEGIS has no lines to put it on. A document written in
  AEGIS is commented on line by line.
- **A form in Word** is read with **Read a file** on its writing page. What AEGIS could not read, or left out because it
  prints its own head and foot, is listed under **Check against the file**: compare it with the file before Save.
- **Going back to an earlier release** (`--back`) keeps the comments and their answers, but the earlier release does not
  show them: before going back, have the open comments answered, and have each reviewer send or delete what they wrote
  and did not send, because a document with a comment unanswered does not go for review there either. A form saved on its pages opens there by its plain parts, with every word, its spaces to write in as
  underscores, and without its boxes, its merged cells and its sideways paper.

## One page for each record, and the small path (QR-01, DV-14, RL-13, CC-11, AU-14, AU-15, CP-10, release 1.73.0)

- **Schema 30** adds six tables and touches no row: `dv_repeats` (whether a deviation repeats an earlier one), `nc_carried`
  (how many of each batch were carried out), `au_given` (who was given the papers of an audit, and when they opened them),
  `au_offers` and `au_replies` (what is offered for a finding, and what its auditor said), and `report_handed` (when the
  number of a report was given to whoever told of it). None of their lines is ever changed or deleted, but for the hour a
  paper of an audit was opened, which is written once.
- **"I gave them the number"** on a report is the acknowledgement of the complaint that is opened from it, whether the
  number was given before the complaint was opened or after. A report kept with an earlier one acknowledges nothing: it is
  another person's. Without that button, Quality writes the acknowledgement on the complaint as before.
- **"AEGIS has no account for …"** on the approval of an audit's report: the Chief Executive Officer is found by a job title
  that is exactly that office, the management responsible by the line manager of the head of the area, and the QPPV by the
  role. Whoever has no account is given the report by hand, and how is written on the audit under Report.
- **"Reconcile the quantities"** stands on a non-conformance report only when what was carried out is not what was set apart.
  A report whose stock was carried out before this release has no count: a Quality Approver reconciles it, as before.
- **An audit whose answers came before this release**, with no action in them, keeps the way it had: Quality opens the CAPA.
- **Going back to an earlier release** (`--back`) keeps every record. The earlier release does not show the six tables: a
  non-conformance report carried out under this one waits there for its reconciliation as a step, and an answer that says
  what is done waits there for Quality to open its CAPA. A CAPA already opened from an answer is a CAPA like any other.

## Claude (DC-26, GEN-07 to GEN-12, DC-29, DC-30, TR-21, TR-23, TR-24, CA-09, DV-13, CC-10, AU-13, RC-11, IM-12, NV-11; releases 1.35.0 to 1.62.0)

- With `ANTHROPIC_API_KEY` set, Claude reads a file into a form or an SOP (DC-26, GEN-07, GEN-08) and checks beside a
  person (wave 1, 1.52.0): an SOP before its review (DC-29), the training matrix against it and on its own page (TR-21),
  a CAPA plan against its cause (CA-09), and the records that describe the same problem (GEN-09).
- Wave 2 (1.62.0) drafts words for a person to check (GEN-10): the questions of a training test (TR-23), the change
  summary (DC-30), the questions of a root-cause analysis (DV-13), conclusions, the answer to a complainant and review
  notes (GEN-11), an audit checklist (AU-13), an issue's conclusion (IM-12) and the title from "What is this?" on
  Home (GEN-12). It reads the Authority's recall letter into its form (RC-11), checks a test (TR-24), a change (CC-10)
  and an audit report (AU-13), and catches a person up on an issue (IM-12). A draft goes only into the person's own box; the record says
  Claude drafted it, with the model, once they save it.
- Before a draft is asked, every person AEGIS knows, e-mail addresses and telephone numbers are taken out of the words.
- Each night the nightly run sends up to 20 scanned documents (PDFs with no words, at most 20 MB each) to Claude and keeps
  their words for the search alone (NV-11): the scan itself never changes, and each scan is tried once.
- Claude never saves, signs or decides. A file read fills only empty boxes, for the person to check before they save;
  a check is a list on the screen, and nothing is kept but the audit record that it was asked.
- AEGIS checks first what it can itself, and keeps a point of Claude's only where it can see what the point is about.
- Only the named fields are sent, never a person's name or contact. On a complaint only a photograph of the pack is
  read: Egypt's Law 151 of 2020 keeps a complainant's data from leaving the country until Legal clears it.
- Each person runs one check at a time, and at most 30 an hour.
- Without the key, or when Claude is busy, AEGIS's own checks still run and the screen says why Claude's part is missing.
- The key is set on the Railway service **web**. The office PC has its own key, "AEGIS office PC", in `.env.local`;
  production's key is never copied there.
