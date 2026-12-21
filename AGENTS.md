# AEGIS — rules for anyone changing this code

AEGIS is the Sato Pharma Quality Management System. It holds GxP records: controlled documents, training records and
their audit trail. A careless change here is a data-integrity finding at an inspection. These rules bind every change.

## 1. AEGIS stands alone (GEN-01)

- Its own code, store, file store, accounts and hosting. It never writes to Phoenix; it only reads the staff feed.
- Nothing from the Phoenix repository is imported or copied in at run time.

## 2. Free building, then a freeze on the owner's word (NF-03)

- **There is no plan date in AEGIS** (owner's decision, 16 December 2026: "we will not follow it"). The earlier dates
  for the freeze, for writing requirements and for each module are cancelled. Never bring one back, never hold a
  module because of one, and never offer one unasked. Modules are built in the order the owner chooses.
- **AEGIS is in trial until the owner says, in his own words, that it is frozen for validation.** Until then new
  modules and changes are built freely, with no change request. Each change still ships the normal way: its own branch
  and pull request, green tests, a new line at the top of `RELEASES` in `src/lib/version.ts` with the same version in
  `package.json`, and a merge only on the owner's word.
- **What the date removal does not change:** the signed paper original stays the official record until AEGIS is
  validated (GEN-02), and AEGIS stays out of the PSMF until its outsourced validation report is approved. The
  outsourced CSV provider validates what is in AEGIS on the day of the freeze (AEGIS-VP-001), so a module built later
  comes in through change control.
- **From the freeze on:** every change needs an approved change request from Quality before it is written, retested in
  proportion to its risk (AEGIS-RA-001), and released as a new line at the top of `RELEASES` with that change request
  as its `changeRef`. No "small fix" skips this.
- The builder of AEGIS holds no role in the live system except Inspector (`AEGIS_BUILDER_HR_ID`, AC-08).
  **Lifted while AEGIS is built** (owner's decision, 14 December 2026): Omar Gawish holds System Administrator, and
  `AEGIS_BUILDER_HR_ID` is unset on Railway. **At the freeze** he steps back to Inspector, IT takes the System
  Administrator role, and `AEGIS_BUILDER_HR_ID=B-10` is set again: see `docs/operations.md`, "At the freeze: the
  builder steps down".

### Adding a requirement during the trial

1. `validation/urs.json`: the requirement, its id carrying its group's prefix (a new module may bring a new prefix,
   such as `CA-01` for CAPA: any two to four capital letters are recognised), with its criticality, depth and risks.
2. `validation/traceability.json`: how it is met (test, inspection or procedure).
3. A test whose name starts with its id.
4. `tests/compliance.test.ts`: the requirement count and the Full, Scripted and Verified counts follow
   AEGIS-URS-001; update them with it.
5. Rebuild the URS, risk assessment and validation plan papers (`QMS/Stage 1 - Requirements/_build`, which read the
   same files) and give Quality the new draft.

## 3. The record is never weakened

- Never remove or loosen a schema trigger (`src/lib/store/schema.ts`): audit records cannot be changed or deleted,
  nothing GxP is deleted, an approved issue's fingerprints are locked, one Effective issue per document.
- Never change `hashOf` in `src/lib/audit.ts`: it would break every existing chain.
- Never delete a stored file or a backup. Never add a purge.
- Every change to a GxP record goes through a domain function in `src/lib/` that writes its audit record in the same
  transaction, with a reason where AT-04 asks for one.

## 4. Where things live

- Business rules: `src/lib/<area>.ts`, each taking the store as its first argument. Screens never repeat a rule.
- The server-side role check is the boundary (`src/server/context.ts` and `assertCan` in the domain); a hidden link
  is only a courtesy.
- Requirements: `validation/urs.json` (AEGIS-URS-001). Every test name starts with the requirement ids it proves, and
  `validation/traceability.json` says how each requirement is met. A new requirement needs both, or the compliance
  test fails.

## 5. Tests are evidence

- `npm test` (vitest). `npm run test:evidence` writes `validation/results.json`, which the compliance matrix reads,
  naming the release, the commit and the code it was run on. A test counts for a requirement only by its own name,
  never by the heading of its group.
- Every change runs `npm run test:evidence` once its code is committed, and commits `validation/results.json` on its
  own. CI refuses saved results of another release, missing a test that runs, listing one that no longer runs, or
  holding a failure (`node scripts/evidence.ts check`).
- **The code and its results are pushed together** (owner, 21 December 2026: "Push with evidence"). When a change
  moves the release, adds, renames or removes a test, or brings main in, nothing of it is pushed until its results are
  committed after it; then the code and the results go up in one push, and its pull request is never red only for
  waiting on them. The test machines are sent the commits from this checkout, so nothing has to be on GitHub first.
  Only when neither machine can run the tests (exit 6, below) is the code pushed alone; say that its pull request
  stays red on the saved evidence until the results follow.
- A test protecting a record counts only after the protection was broken on purpose and the test was seen to fail.
- **The tests never run on the owner's laptop; they follow Phoenix's office hours** (owner, 20 December 2026: "Yes,
  set that up", then "make the AEGIS tests follow the same office hours"). Sunday to Thursday, 09:00 to 17:00 Cairo
  time, they run on the office PC; any other time on the home spare; either one out of reach or not ready, on the
  other. From the checkout or worktree being tested:
  `powershell -NoProfile -ExecutionPolicy Bypass -File ~/.claude/scripts/aegis-test.ps1` for `npm test`, and the same
  with `-Evidence` for `npm run test:evidence`: it runs on the commit exactly and brings `validation/results.json` back
  to commit. `-Command '<command>'` runs one file or any other command there: a plain command both machines run alike
  (PowerShell on the office PC, bash on the home spare); `-Prefer office|home` picks the first machine by hand. It
  sends the exact state (commits, uncommitted edits, new files), refuses to test anything else, takes each machine one
  run at a time (shared with Phoenix's runs) and never touches the machines' own copies of AEGIS. Exit 6 means neither
  machine can run them: say so, and leave the tests to the pull request's CI rather than running them on the laptop.
  GitHub's CI still runs every pull request.

## 6. Writing

- Plain English for people. Names, never internal ids, wherever a name exists. Times stored in UTC and shown in Cairo
  time, with the zone named. Square edges and the AEGIS identity on every screen and paper.
- No secret, password or real person's data in the repository. The demonstration store uses fictional people only.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Where AEGIS lives (owner, 14 December 2026)

Everything AEGIS is in `F:\AEGIS`: the code here, and every paper in `QMS/` (git-ignored, never committed).
Sessions work in this folder, never in the Phoenix folder. New papers go into `QMS/`; an older one is set aside
in a `superseded` folder, never deleted. Run it: `Start AEGIS.cmd` (fictional demonstration people).
