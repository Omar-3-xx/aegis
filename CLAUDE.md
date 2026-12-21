# CLAUDE.md

Read [AGENTS.md](AGENTS.md) first: it binds every change, above all free building until the owner calls the freeze (§2, no plan dates) and the
record rules (§3).

| Task | Command |
| --- | --- |
| Tests (office PC in Cairo working hours, home spare otherwise, never this laptop: [AGENTS.md](AGENTS.md) §5) | `powershell -NoProfile -ExecutionPolicy Bypass -File ~/.claude/scripts/aegis-test.ps1` (`npm test` there) |
| Tests as validation evidence | the same with `-Evidence` (`npm run test:evidence` there; `validation/results.json` comes back to commit, then the code and the results are pushed together: [AGENTS.md](AGENTS.md) §5) |
| Dev server (port 3200) | `npm run dev` |
| Demonstration (fictional people, port 3200) | `npm run demo`, or double-click `Start AEGIS.cmd`; authenticator codes (asked only when a new password is set): `node scripts/demo-code.ts DEMO-004` |
| Demonstration store | `$env:AEGIS_DATA_DIR = ".demo-data"; node scripts/seed-demo.ts` |
| First administrator on a new store | `node scripts/bootstrap-admin.ts <HR id> "<name>" "<job title>"` |
| Nightly run | `node scripts/daily.ts` |
| Check the audit chain | `node scripts/verify-chain.ts` |
| Unlock a System Administrator when none can sign in (host) | `node scripts/unlock-account.ts <HR id> "<reason>"` |

Operations (hosting, backups, the staff link, the restore drill): [docs/operations.md](docs/operations.md).

## Everything AEGIS lives in this folder (owner, 14 December 2026)

- **Code**: this repository. **Papers**: `QMS/` (git-ignored): the meeting pack and minutes, Stage 0, Stage 1 with
  its generators (`QMS/Stage 1 - Requirements/_build/aegis-docs-build.mjs <content.mjs> <outDir>`), the Stage 2
  screenshots, and Quality's original files in `QMS/Sources from Quality - Dr Nour El-Din/`.
- New AEGIS and Sato QMS papers are written into `QMS/`, never into the Phoenix folder. `F:\Phoenix Workforce\Sato QMS`
  is the older copy, left as it was on 14 December 2026.
- Every AEGIS paper and screen wears the approved **aegis-identity** skill. Windows faces (Sitka, Bahnschrift) on
  Windows; the shipped open pair (Source Serif 4, Barlow Semi Condensed) everywhere else.
- Never delete a PDF, DOCX or XLSX in `QMS/`; set an older one aside in a `superseded` folder.
