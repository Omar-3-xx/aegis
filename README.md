# AEGIS

The Sato Pharma Quality Management System, release 1. Everything AEGIS lives in this folder:

| Folder | What it holds |
| --- | --- |
| `app/`, `src/`, `scripts/`, `tests/`, `validation/` | The application, its tests and its validation evidence. |
| `QMS/` | Every AEGIS and Sato QMS paper: the meeting pack and minutes, Stage 0 (HR SOPs, QAS SOPs with tracked changes, the EDA letter, forms), Stage 1 (URS, risk assessment, validation plan, QAS005) with their generators, the Stage 2 screenshots, and Quality's original source files. Kept out of the code repository. |
| `.demo-data/` | The fictional demonstration store. Never real people. |

## Try it on this laptop

1. Double-click **Start AEGIS.cmd**. The browser opens at http://localhost:3200 when AEGIS is ready (about a minute the first time). Close the window to stop it.
2. Sign in with a demonstration account from `.demo-data\demo-accounts.txt`.
3. Signing in asks for the password only. Setting a new password with a set-up code asks a privileged role for an authenticator code too: double-click **Demo code.cmd** and type the account's HR id, for example `DEMO-004`.

Rules for anyone changing the code: [AGENTS.md](AGENTS.md). Running it for real: [docs/operations.md](docs/operations.md).
