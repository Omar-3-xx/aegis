# CLAUDE.md

Read [AGENTS.md](AGENTS.md) first: it binds every change, above all the code freeze after validation (§2) and the
record rules (§3).

| Task | Command |
| --- | --- |
| Tests | `npm test` |
| Tests as validation evidence | `npm run test:evidence` |
| Dev server (port 3200) | `npm run dev` |
| Demonstration store | `$env:AEGIS_DATA_DIR = ".demo-data"; node scripts/seed-demo.ts` |
| First administrator on a new store | `node scripts/bootstrap-admin.ts <HR id> "<name>" "<job title>"` |
| Nightly run | `node scripts/daily.ts` |
| Check the audit chain | `node scripts/verify-chain.ts` |

Operations (hosting, backups, the staff link, the restore drill): [docs/operations.md](docs/operations.md).
