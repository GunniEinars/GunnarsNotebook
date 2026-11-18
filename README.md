# Gunnars Notebook

AI-powered project-management workspace with NotebookLM-style document intelligence, built around
**Atlas**, a permissioned assistant. Tauri v2 (Rust) + React 18/TypeScript + SQLite, Windows only.

> **Personal, single-user, single-machine.** A private application for its owner and one Windows
> workstation: not a commercial product, not for public distribution, no support for arbitrary PCs,
> users or customers. Machine-specific paths are fine when verified and documented. Policy:
> [`docs/GUNNARS_NOTEBOOK_PERSONAL_SINGLE_MACHINE_POLICY.md`](docs/GUNNARS_NOTEBOOK_PERSONAL_SINGLE_MACHINE_POLICY.md).

## Current state

This file does not record the installed version, schema or release history, because those go stale.
Read them where they are kept:

- **Release state:** [`docs/APP_STATUS.md`](docs/APP_STATUS.md), newest dated entry at the top.
  Detail: [`docs/BUILD_STATUS.md`](docs/BUILD_STATUS.md) and `docs/acceptance-evidence/`.
- **How Atlas works right now:** [`docs/ATLAS_RUNTIME_CURRENT_STATE.md`](docs/ATLAS_RUNTIME_CURRENT_STATE.md).
- **Installed vs. source version:** `package.json` is the source version; the five version owners move
  together and `npm run version:check` refuses a mismatch.

## For coding agents and developers

- **Start from `main`.** It is the single trunk for every coder (Claude Code, Kilo/Trae, Gemini,
  MiniMax). Run `git status` and `git log -1` first.
- **Read [`AGENTS.md`](AGENTS.md).** It is the one canonical instruction file: invariants, build rules,
  coding patterns, security, Definition of Done. `CLAUDE.md` and `GEMINI.md` only import it. Area rules
  live in `.claude/rules/`; the map in `AGENTS.md` says which file to open before editing which area.
- **Never append release notes to an instruction file.** Release state goes to `docs/APP_STATUS.md`.
- Backend detail (migrations, Rust patterns): [`src-tauri/CLAUDE.md`](src-tauri/CLAUDE.md).

## Run and build

Prerequisites (Windows, GNU toolchain, no MSVC): WebView2 Runtime (preinstalled on Windows 10/11),
Node.js, Rust (`stable-x86_64-pc-windows-gnu`) and MSYS2 MinGW64. Full detail: [`BUILD.md`](BUILD.md).

```powershell
npm install
npm run dev:tauri                                       # the native window: the only mode where Atlas and AI features work
powershell -ExecutionPolicy Bypass -File ./build.ps1    # installer; the only supported build route
npm run test                                            # vitest
```

`npm run dev` serves the UI in a browser with mock IPC. SQLite, files and AI do not work there.

## AI stack

Cloud-first: a fresh profile routes chat to a cloud model through OpenRouter, with DeepSeek Direct,
Gemini Direct, custom endpoints and explicit Local selectable in Settings. An explicit stored choice
is never rewritten, and with no cloud credential the app answers locally and says so. Every cloud
request goes through the consent gate. The local text model runs on **llama.cpp** (`llama-server`
on `127.0.0.1:8080`, started and managed by the app); **Ollama** serves only vision, OCR and
embeddings. Configuration and rules: [`.claude/rules/ai-stack-and-settings.md`](.claude/rules/ai-stack-and-settings.md)
and [`.claude/rules/cloud-consent.md`](.claude/rules/cloud-consent.md).

## Where to read about Atlas

1. [`docs/ATLAS_RUNTIME_CURRENT_STATE.md`](docs/ATLAS_RUNTIME_CURRENT_STATE.md): architecture, memory,
   context, project isolation, write authority, operator control, local/cloud.
2. [`docs/ATLAS_JARVIS_PHASE_B.md`](docs/ATLAS_JARVIS_PHASE_B.md) and
   [`docs/ATLAS_JARVIS_FOUNDATION.md`](docs/ATLAS_JARVIS_FOUNDATION.md): the JARVIS worker contract
   (read-only workers, parent-only writes).
3. [`docs/ATLAS_SHARED_WRITE_AUTHORITY_BOUNDARY.md`](docs/ATLAS_SHARED_WRITE_AUTHORITY_BOUNDARY.md): the
   one write-authority gate for ordinary chat.
4. [`docs/ATLAS_RELEASE_PROCESS.md`](docs/ATLAS_RELEASE_PROCESS.md) and
   [`docs/RELEASE_PROVENANCE_CONTRACT.md`](docs/RELEASE_PROVENANCE_CONTRACT.md): how a release is built,
   reviewed, certified and archived.
5. [`docs/DOCUMENT_LIFECYCLE_AND_DELETION.md`](docs/DOCUMENT_LIFECYCLE_AND_DELETION.md) and
   [`docs/BACKUP_RESTORE_RECOVERY.md`](docs/BACKUP_RESTORE_RECOVERY.md): deletion and recovery contracts.
6. [`docs/ONE_ATLAS_EMAIL_PROJECT_WORKFLOW.md`](docs/ONE_ATLAS_EMAIL_PROJECT_WORKFLOW.md) and
   [`docs/ONE_ATLAS_CAPABILITY_MATRIX.md`](docs/ONE_ATLAS_CAPABILITY_MATRIX.md): the email-to-project
   workflow and what Atlas can do.
7. [`ATLAS_FOUNDATION_V1.md`](ATLAS_FOUNDATION_V1.md) (certified foundation) and
   [`POST_READY_BACKLOG.md`](POST_READY_BACKLOG.md) (backlog).

The detailed per-release and per-remediation records (offline JARVIS gate reviews, document deletion
integrity, new-project workflow, batch task planning, text semantic retrieval, Telegram approval
identity) used to be copied into this README. They live in their own documents and under
`docs/acceptance-evidence/`, and the old copies remain in git history.

## Project structure

```
src/renderer/                React frontend
  lib/agentController.ts       turn orchestration (routing, tools, claims)
  lib/toolExecutor.ts          the one tool executor and every write guard
  lib/atlasRuntime/            intent, routing, tool subsetting, turn policy
  lib/skills/                  professional procedures (one registry, one executor)
  lib/autonomousAgent/         observation -> plan -> execute -> report
  lib/tauriAdapter.ts          IPC bridge to Rust
  directives/                  Atlas's layered prompt directives
src/shared/                  shared types
src-tauri/src/               Rust backend: main.rs, commands/, database.rs (schema + migrations),
                             llama_server_manager.rs, ollama_client.rs
.e2e-tauri/                  native WebView2 acceptance harness
.claude/rules/               path-scoped area rules for coding agents
docs/                        contracts, status and acceptance evidence
release-archive/             archived installers and release manifests
```

## Security

Privacy and security rules are in [`AGENTS.md`](AGENTS.md) section 5 and the area rules. In short:
file access is scoped to app data and the library, shell commands are restricted to allow-listed
executables, the CSP blocks injection, cloud egress needs consent, and real keys live in SQLite and
git-ignored `.env*` files, never in source. The repository is proprietary and private.

## Branding

The approved ONE ATLAS artwork is never regenerated or substituted; see
[`docs/ONE_ATLAS_BRANDING.md`](docs/ONE_ATLAS_BRANDING.md) and `AGENTS.md` section 3.
