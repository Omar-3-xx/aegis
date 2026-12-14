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
checks (type check, tests, build, secret scan) run on every push. The store starts empty: nobody can sign in until
the first System Administrator is set up (First start, below).


| Piece | Where |
| --- | --- |
| The image | `Dockerfile`: Node 24, `pnpm install --frozen-lockfile`, `pnpm build` (which type-checks everything first), then `next start` on the host's port |
| The data | the service's disk, mounted at `/data` (`AEGIS_DATA_DIR`): `aegis.db`, `files/`, `backups/` |
| The nightly run | `instrumentation-node.ts` runs `scripts/daily.ts` once a day after 00:30 Cairo time (`AEGIS_NIGHTLY=on`, set in the image); `nightly-last-day.txt` on the disk stops a second run after a restart |
| The health page | `/api/healthz`: `ok`, `store`, `revision` (the commit, `AEGIS_REVISION`) and `lastBackup`. Open to everyone; it says nothing about any person or record |
| Disk backups | Railway's daily (6 days) and weekly (27 days), switched on in the disk's settings: the second layer under AEGIS's own nightly backup |
| A deploy | `node scripts/deploy.mjs https://<address>`: from a clean `main` only, linked to `aegis` only; it waits until the health page reports the new commit |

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

## Settings

| Variable | What it is |
| --- | --- |
| `AEGIS_DATA_DIR` | The data folder (store, files, backups). |
| `AEGIS_BACKUP_DIR` | Optional: a separate folder for backups. |
| `AEGIS_STAFF_FEED_URL` | The Phoenix staff feed: `https://phoenix-hr.satopharma.com/api/integrations/aegis/staff`. |
| `AEGIS_STAFF_FEED_TOKEN` | The same token set on Phoenix as `AEGIS_STAFF_FEED_TOKEN`. Never committed. |
| `AEGIS_STAFF_FEED_FILE` | Instead of the two above: a file of the same shape (demonstration and tests). |
| `AEGIS_BUILDER_HR_ID` | The builder's HR id: AEGIS refuses them any role but Inspector. **Unset since 14 December 2026, until validation** (see below). |
| `AEGIS_CHROME` | The browser AEGIS prints SOP papers with. The image sets `/usr/bin/chromium`; on Windows AEGIS finds Chrome or Edge itself. |

## First start

1. Deploy with an empty data folder.
2. `node scripts/bootstrap-admin.ts <HR id> "<name>" "<job title>"` prints a one-time set-up code for the first System
   Administrator. They choose a password and set up their authenticator on the set-password screen. Signing in asks for the password
   only; the authenticator code is asked again whenever a new password is set (AC-04).
3. They give the second System Administrator their role (AEGIS warns while there is only one), then the Document
   Controller and the Quality Approver.
4. "Read the staff list now" under Staff link creates every other account from Phoenix.

## Before validation: the builder steps down

On 14 December 2026 the owner decided that Omar Gawish (the builder) holds System Administrator while AEGIS is built,
so he can run accounts, roles and settings himself through AEGIS's own screens, each change audited with his
name and a reason.
`AEGIS_BUILDER_HR_ID` was removed from the `web` service that day. **Before AEGIS-VP-001 is signed**, in this order:

1. IT's System Administrator account is made and given the role on the People screen, so AEGIS keeps two.
2. On Omar's page, System Administrator is removed and Inspector is given, each with the reason "validation: the
   builder steps down (AC-08)".
3. `AEGIS_BUILDER_HR_ID=B-10` is set again on the `web` service (it redeploys).
4. The user access report is printed and filed with the validation evidence: it shows him as Inspector only.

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

`node scripts/daily.ts`: the effective-date switch, the staff link, the 1 July refresher, overdue notices, the
backup, the audit-chain check, and on Sundays (or after 7 days without one) the restore test. A failed step alerts
the System Administrators and the others still run. Each result is in the audit trail.

## Backups (BR-01 to BR-05)

- Each backup is `backups/snapshots/<name>/` (a `VACUUM INTO` copy and `manifest.json` with every file's checksum, the
  record counts and the audit-chain head) plus the shared `backups/files/<sha256>`. Everything is written read-only.
- The hosting platform's daily disk backup is the second layer. A weekly copy is kept away from the platform: set up
  at hosting, and recorded in the computerised-systems SOP.
- The restore test restores into a temporary folder and checks the store's checksum, the audit chain (and that it
  still reaches the head recorded at backup), every file checksum and the record counts. The result is recorded in
  AEGIS (System screen) and a failure alerts the System Administrators.
- A full restore drill of the whole service (BR-04) is carried out and recorded before go-live and once a year.

## E-mail

Release 1 sends no e-mail. Notices wait in the outbox and show on each person's home screen. Sending is switched on
only by Quality's decision.

## Fonts (owner's choice, 14 December 2026)

- Windows shows the approved AEGIS identity faces, Sitka and Bahnschrift, which are Windows system fonts and are never
  shipped.
- Every other device, and every PDF AEGIS stamps on the server, uses the open pair shipped inside AEGIS under the SIL
  Open Font License: **Source Serif 4** for headlines and **Barlow Semi Condensed** for labels and numerals (the
  `@fontsource` packages; the stamp reads `src/fonts/*.woff`, which must ship with the service).

## SOP papers (DC-19, release 1.1.0)

- An SOP is written in AEGIS (**Write the SOP in AEGIS** on its document page): the author fills in the template's
  sections, and AEGIS lays them out as the controlled paper in the AEGIS identity. Only the signatures are handwritten.
- **Save and make the PDF** prints the paper with headless Chromium (installed in the image, with `fonts-dejavu-core`)
  and attaches it as the issue's draft, so review, approval and the signed original follow the usual route.
- If the browser is missing, the text still saves and the page says the browser that prints it is missing: install Chromium or
  set `AEGIS_CHROME`.
- Every saved text is kept (`sop_texts`, append-only); each paper's record names the exact text it was made from.
