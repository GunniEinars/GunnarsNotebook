# Gunnars Notebook

AI-Powered Project Management System with NotebookLM capabilities.

> **Current state (2026-11-12): installed production is `3.79.52-rc.1` (SQLite schema 45),
> installed for real owner UAT; it is not pushed.**
> 3.79.52 preserves the 3.79.50/3.79.51 workflow and adds the owner-required proposal audit and
> selective review: **34 of the audited 55 proposals are justified; 21 were duplicates, stale,
> non-actions or already-satisfied requests and are removed.** Project Intelligence now supports
> per-proposal Approve / **Defer** / Reject and group Approve-all / Defer-all / Reject-all, with
> source evidence, a possible existing record, a similar pending proposal and any later thread reply.
> Analysis is thread-aware (`earlier`/`later`), so a question already answered by a later reply no
> longer becomes a stale task. The selective review is **42/42** native on the audited 55 (34
> applied, 21 denied, 26 tasks + 8 risks read back, production DB byte-identical); the complete live
> DeepSeek Direct workflow is **34/34** (144/144 G9 messages, 46 proposals preserved for owner
> review). Contract:
> [`docs/ONE_ATLAS_EMAIL_PROJECT_WORKFLOW.md`](docs/ONE_ATLAS_EMAIL_PROJECT_WORKFLOW.md);
> evidence:
> [`docs/acceptance-evidence/2026-11-12-email-project-workflow/REPORT-3.79.52.md`](docs/acceptance-evidence/2026-11-12-email-project-workflow/REPORT-3.79.52.md)
> and [`proposal-audit-55.json`](docs/acceptance-evidence/2026-11-12-email-project-workflow/proposal-audit-55.json).
> **Installed 2026-11-12 for real owner UAT** with production data preserved. The next candidate,
> **3.79.53-rc.1**, is prepared and verified but **NOT installed**: it adds the Outlook session gate
> (`80f446d`) and the version identity only. Installed production does **not** contain the gate yet.
> Candidate evidence:
> [`docs/acceptance-evidence/2026-11-16-outlook-gate/REPORT.md`](docs/acceptance-evidence/2026-11-16-outlook-gate/REPORT.md).
> The longer release history below is retained as history.

> **Personal, single-user, single-machine.** Gunnars Notebook is a private application built for
> its owner and the existing Windows workstation. It is not a commercial product, not intended for
> public distribution, and does not need to support arbitrary PCs, users or external customers.
> Machine-specific paths and configuration are acceptable when verified and documented. The
> installer-upgrade path was exercised on the authorised machine on 2026-11-05 after a verified
> full backup; an isolated second-profile install remains **BLOCKED** because no disposable
> Windows environment exists. Policy:
> [`docs/GUNNARS_NOTEBOOK_PERSONAL_SINGLE_MACHINE_POLICY.md`](docs/GUNNARS_NOTEBOOK_PERSONAL_SINGLE_MACHINE_POLICY.md).
> Capability inventory and proposed order:
> [`docs/ATLAS_CAPABILITY_BASELINE_2026-10-25.md`](docs/ATLAS_CAPABILITY_BASELINE_2026-10-25.md).
>
> **Current installed base: `3.79.39-rc.1` (SQLite schema 44), upgraded 2026-11-05 from a verified
> backup.** The v3.79.36 / v3.79.37 / v3.79.38 notes below are retained as history. The ONE ATLAS
> cloud-first DeepSeek primary closeout is builder-accepted on a changed-source unbundled build.
>
> **Release candidate source: `3.79.40-rc.1` (2026-11-06) — packaged, NOT installed.** The
> durable-report closeout, the project Work Products tab and the schema-45 text-semantic index are
> included. The NSIS installer, payload and rollback instructions are archived in
> `release-archive/v3.79.40-rc.1/`; the candidate evidence is in
> [`docs/acceptance-evidence/2026-11-06-one-atlas-3.79.40-rc.1/`](docs/acceptance-evidence/2026-11-06-one-atlas-3.79.40-rc.1/).
> All five version owners moved together under one guard. The installer is **unsigned and was not
> executed** (no disposable Windows environment); the installed production app remains
> `3.79.39-rc.1` until an explicit upgrade decision. Contract:
> [`docs/RELEASE_PROVENANCE_CONTRACT.md`](docs/RELEASE_PROVENANCE_CONTRACT.md). Previous installed
> release: `3.79.39-rc.1`, archived in `release-archive/v3.79.39-rc.1/` and accepted in
> [`docs/acceptance-evidence/2026-11-05-one-atlas-3.79.39-rc.1-production-upgrade/`](docs/acceptance-evidence/2026-11-05-one-atlas-3.79.39-rc.1-production-upgrade/).
>
> **Previous installed release: v3.79.36 — Phase C M0 Playbook automatic-execution safety hotfix
> (2026-10-23) — FIRST LAUNCH PASS.** Superseded by v3.79.38-rc.1 (2026-11-02). ONE fail-closed
> automatic-execution gate, bound one-shot Playbook approvals with verified continuation,
> cancellation propagation, refused stale cards, static built-in imports and
> `AUTOMATIC_PLAYBOOK_EXECUTION_QUARANTINED = true`. Installed executable 27,451,415 bytes, SHA-256
> `49A48593541869C181A6358ECB1A4CD845859ABF5D0E08F9C4D96BFE1541410F`; NSIS installer 9,386,190
> bytes, SHA-256 `4E17569D…`; FileVersion/ProductVersion 3.79.36; schema v42; built-ins `7 of 7`;
> proactive monitoring OFF. The previous installed release, v3.79.35, is superseded.
> Newest Git tags are `v3.79.22`, `v3.79.21` and `v3.79.20`;
> v3.79.23–v3.79.38-rc.1 are untagged builds, and v3.79.20 remains the last full RC
> certification milestone. See
> [`docs/GUNNARS_NOTEBOOK_V3_79_36_FIRST_LAUNCH.md`](docs/GUNNARS_NOTEBOOK_V3_79_36_FIRST_LAUNCH.md),
> [`docs/APP_STATUS.md`](docs/APP_STATUS.md) and
> [`docs/BUILD_STATUS.md`](docs/BUILD_STATUS.md) for evidence and hashes.
>
> **JARVIS is installed but was not exercised at first launch.** No workflow was started and no
> synthetic Work Product was created in production. The final candidate native/live acceptance is
> reused: three read-only cloud workers, DeepSeek Direct, 15/15 ground truth, no production
> writes. Live provider performance was not re-benchmarked at first launch. Contract and
> limitations: [`docs/ATLAS_JARVIS_PHASE_B.md`](docs/ATLAS_JARVIS_PHASE_B.md).
>
> **Offline JARVIS — native acceptance PASS; v3.79.37 release candidate prepared; installer
> archived and unexecuted.** A read-only local worker runs bounded analysis on the production
> llama.cpp build 10453 and Qwen3.5-4B, selected explicitly by the user, with loopback/model
> identity verification, no cloud fallback, no actions and no writes. Native synthetic acceptance
> **PASS** and the post-acceptance pause/recovery delta **PASS** (45/45); the earlier CONDITIONAL
> report is preserved unchanged and is superseded by the closeout. The installer was built later
> and is archived at
> [`release-archive/v3.79.37/`](release-archive/v3.79.37/RELEASE_MANIFEST.md) (9,446,896 bytes,
> SHA-256 `7B86FDF5…6D6C`, unsigned, **never executed**). **Installed production remains
> v3.79.36; the upgrade path is UNVERIFIED.** Records:
> [`docs/ATLAS_OFFLINE_JARVIS_NATIVE_ACCEPTANCE_CLOSEOUT.md`](docs/ATLAS_OFFLINE_JARVIS_NATIVE_ACCEPTANCE_CLOSEOUT.md),
> [`docs/ATLAS_OFFLINE_JARVIS_PAUSE_ACCOUNTING_REMEDIATION.md`](docs/ATLAS_OFFLINE_JARVIS_PAUSE_ACCOUNTING_REMEDIATION.md).
> Contract: [`docs/ATLAS_OFFLINE_JARVIS_TRANSPORT_FOUNDATION.md`](docs/ATLAS_OFFLINE_JARVIS_TRANSPORT_FOUNDATION.md).

## Application branding

The approved ONE ATLAS artwork is preserved at
`src-tauri/icons/source/one-atlas-logo-master.png`; `one-atlas-icon-square.png` is the transparent
icon input. It is not regenerated, recoloured or substituted. `node scripts/resize-icon.js`
regenerates the real Windows ICO (16/24/32/48/64/128/256), the Tauri PNG set, `public/icon.ico` and
the UI/splash derivatives. `src-tauri/build.rs` declares the icon inputs so a replaced ICO is
embedded on the next build. The app has no system tray. Details, hashes and native evidence:
[`docs/ONE_ATLAS_BRANDING.md`](docs/ONE_ATLAS_BRANDING.md).

## Prerequisites

### Windows WebView2 Runtime (Required)

The application requires Microsoft Edge WebView2 Runtime. This is typically pre-installed on Windows 10/11, but may need manual installation on older systems.

**Installation options:**

- **Automatic**: The installer will download and install WebView2 if not present
- **Manual**: Download from https://developer.microsoft.com/en-us/microsoft-edge/webview2/

To check if WebView2 is installed:

```powershell
Get-ItemProperty "HKLM:\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}" -ErrorAction SilentlyContinue
```

### Node.js

- Node.js 18+ and npm

### Rust Toolchain (for Tauri)

```bash
# Windows: Download from https://rustup.rs/
# Or use winget:
winget install Rustlang.Rustup

# Verify installation
rustc --version
cargo --version
```

### Local AI

The local **text** model runs on **llama.cpp** (`llama-server`), not Ollama. Ollama serves only
vision, OCR and embeddings — see [`AGENTS.md`](AGENTS.md) §3 for the full configuration.

```bash
# llama.cpp: download the Qwen3.5-4B Q4_K_M GGUF, then run llama-server on :8080
# (the app starts and manages llama-server itself; see llama_server_manager.rs)

# Ollama — vision, OCR and embeddings only:
ollama pull qwen3-vl:4b               # Vision
ollama pull maternon/LightOnOCR-2:1b  # Document OCR
ollama pull nomic-embed-text          # Embeddings
```

Cloud is the recommended interactive configuration, and a fresh profile is **cloud-first**: the
intended default is **DeepSeek V4.1 Flash 1017** via OpenRouter
(`deepseek/deepseek-v4.1-flash-1017`), with DeepSeek Direct (`deepseek-flash`) as the same model on
the vendor API. Gemini Direct, any other OpenRouter model, a custom endpoint and explicit Local
(`qwen3.5:4b` on llama.cpp) remain manually selectable; an explicit stored choice is never
rewritten, and with no cloud credential the app answers locally and says so. See
[`ATLAS_FOUNDATION_V1.md`](ATLAS_FOUNDATION_V1.md) and
[`docs/ATLAS_RUNTIME_CURRENT_STATE.md`](docs/ATLAS_RUNTIME_CURRENT_STATE.md).

## Installation

```bash
# Install dependencies
npm install

# Build Rust backend (first time only)
cd src-tauri && cargo build && cd ..
```

## Development

### Tauri Mode (Recommended & Required for Models)

```bash
npm run dev:tauri
```

This starts both the Vite dev server and the Tauri backend. **This is the only mode where local AI models will function.**

### Browser Mode (UI Mock Only)

```bash
npm run dev
```

Uses mock IPC for development without Rust backend. **AI models and local file system features WILL NOT WORK in this mode.**

## Build

```bash
# Production build
npm run build:tauri
```

## Where to start (Atlas)

Atlas is the assistant. The installed release is **v3.79.38-rc.1** (2026-11-02, schema 44) — the
**Phase C M0 Playbook safety hotfix** line over the v3.79.35 structured-output correction and the
v3.79.34 supervised multi-worker execution plane. The development source declares
**v3.79.39-rc.1** (P1-04; installed baseline is still rc.1), has no installer, and is explicitly
**not release-ready**; its readiness assessment and P1-04 addendum are
[`docs/ATLAS_WINDOWS_RELEASE_READINESS_2026-11-04.md`](docs/ATLAS_WINDOWS_RELEASE_READINESS_2026-11-04.md).
Read in this order:

1. [`docs/ATLAS_RUNTIME_CURRENT_STATE.md`](docs/ATLAS_RUNTIME_CURRENT_STATE.md) — how Atlas works
   right now: architecture, memory, context, project isolation, delete integrity, project write
   authority, mutation provenance, write safety, operator control, formal work product quality,
   local/cloud.
2. [`docs/ATLAS_JARVIS_PHASE_B.md`](docs/ATLAS_JARVIS_PHASE_B.md) — the Phase B contract:
   planner, worker permissions, durability/recovery, cancellation, budgets, approvals, tests,
   limitations. The development-only offline transport is
   [`docs/ATLAS_OFFLINE_JARVIS_TRANSPORT_FOUNDATION.md`](docs/ATLAS_OFFLINE_JARVIS_TRANSPORT_FOUNDATION.md).
3. [`docs/ATLAS_JARVIS_FOUNDATION.md`](docs/ATLAS_JARVIS_FOUNDATION.md) — Phase A (v3.79.33):
   fail-closed permissions, cancellation, Workflow Rules, verified auto-pause.
4. [`docs/ATLAS_3_79_20_RC_CERTIFICATION.md`](docs/ATLAS_3_79_20_RC_CERTIFICATION.md) — the
   v3.79.20 release-engineering record and its certification evidence.
5. [`docs/ATLAS_RUNTIME_STAGE6_RELEASED_ARCHITECTURE.md`](docs/ATLAS_RUNTIME_STAGE6_RELEASED_ARCHITECTURE.md)
   — the frozen Stage-6 architecture (v3.79.19), TARGET vs RELEASED.
6. [`docs/ATLAS_RELEASE_PROCESS.md`](docs/ATLAS_RELEASE_PROCESS.md) — how a release is built,
   independently reviewed, certified and frozen.
7. [`CLAUDE.md`](CLAUDE.md) §0 — the invariants a change must not accidentally undo.
8. [`ATLAS_FOUNDATION_V1.md`](ATLAS_FOUNDATION_V1.md) — the certified foundation (app `3.58.5`).
9. [`POST_READY_BACKLOG.md`](POST_READY_BACKLOG.md) — the live backlog.

v3.79.33 carries the documented boundaries recorded in the current-state doc §24 (Telegram
chat-turn claim boundary, local 4B tool selection, and the Phase A/B split). v3.79.34 added
JARVIS Phase B; v3.79.35 corrects its worker structured-output reliability; v3.79.36 is the
Phase C M0 Playbook safety hotfix; and **v3.79.38-rc.1 is the installed release** (2026-11-02).
Its installer and standalone binary are archived in `release-archive/v3.79.38-rc.1/`; its
installed acceptance is in `docs/acceptance-evidence/2026-11-02-v3.79.38-rc.1-installer/`. The
v3.79.36 first-launch record is
[`docs/GUNNARS_NOTEBOOK_V3_79_36_FIRST_LAUNCH.md`](docs/GUNNARS_NOTEBOOK_V3_79_36_FIRST_LAUNCH.md).
No workflow was started at first launch and no synthetic Work Product was created in production;
the candidate's native/live acceptance is reused, and live provider performance was not
re-benchmarked. Independent review still requires separate authorization. Phase C remains
unimplemented; the remaining roadmap is recorded in `ATLAS_JARVIS_PHASE_B.md` §12.

**P1-01 — Telegram approval identity (closed locally, 2026-11-04).** The full-system audit found that
a blocked Telegram sender could redirect the push target and that an inline approval callback had no
sender/chat/project binding. The correction binds delivery to an individually authorized operator
and the project, persists the decision durably in that binding and claims it once at drain, refuses
legacy unbound approvals, and leaves Telegram chat writes fail-closed. An independent adversarial
review reproduced and corrected two durability defects (a memory-only decision and a failed resend
unbinding a delivered card). **Committed locally, not installed or pushed.** Evidence:
[`docs/acceptance-evidence/2026-11-04-p1-01-telegram-approval-identity/REPORT.md`](docs/acceptance-evidence/2026-11-04-p1-01-telegram-approval-identity/REPORT.md);
decision: [`docs/architecture-decisions/ADR-05-telegram-approval-identity.md`](docs/architecture-decisions/ADR-05-telegram-approval-identity.md).

## Project Structure

```
src/
├── renderer/          # React frontend
│   ├── lib/
│   │   ├── agentController.ts   # Turn orchestration (routing, tools, claims)
│   │   ├── toolExecutor.ts      # THE tool executor and every write guard
│   │   ├── atlasRuntime/        # Intent, routing, tool subsetting, turn policy
│   │   ├── skills/              # Professional procedures (one registry, one executor)
│   │   ├── autonomousAgent/     # Observation → plan → execute → report
│   │   ├── models.ts            # Model configuration
│   │   └── tauriAdapter.ts      # IPC bridge (Tauri)
│   └── directives/              # Atlas's layered prompt directives (identity lives here)
├── shared/            # Shared types

src-tauri/
├── src/
│   ├── main.rs               # Tauri entry point + generate_handler![]
│   ├── commands/             # IPC command modules (8 domains)
│   ├── database.rs           # SQLite schema + migrations
│   ├── llama_server_manager.rs  # llama.cpp lifecycle
│   └── ollama_client.rs      # Ollama HTTP client (vision/OCR/embeddings)
├── Cargo.toml           # Rust dependencies
└── tauri.conf.json      # Tauri configuration
```

## Security

- File system access scoped to app data and model directories
- Shell commands restricted to whitelisted executables
- CSP prevents XSS and injection attacks

---

## Offline JARVIS security status (development, 2026-10-24)

The installed release is **v3.79.36**. The offline JARVIS read-only transport in the working tree
was remediated after an independent **FAIL — REMEDIATION REQUIRED** review (1 BLOCKER, 4 HIGH,
4 MEDIUM). The remediation is implemented and unit/Rust tested, but **not installed, not
native-accepted and not independently re-reviewed**.

Highlights: structured loopback-only endpoint parsing with redirects and proxies disabled; pinned
Qwen3.5-4B and production build identity (a missing build is refused); durable, non-downgradable
offline intent; user-message-only workflow authority; meaningful-quote evidence with
"Reference-validated — model-authored" wording; project-scoped document collection; disclosed
source coverage; request-id cancellation; and counted attempts with bounded payloads.

Full matrix and limitations: [`docs/ATLAS_OFFLINE_JARVIS_SECURITY_REMEDIATION.md`](docs/ATLAS_OFFLINE_JARVIS_SECURITY_REMEDIATION.md).

---

**Offline JARVIS third-gate remediation (development tree, 2026-10-24).** A
second independent **FAIL - REMEDIATION REQUIRED** review (N1-N9) was addressed:
exact production model path identity, instruction/content authority separation,
stored step/plan reconciliation, fail-closed restored-run authority, evidence and
coverage revalidation, timeout-vs-cancellation, unread-document disclosure,
workflow phrase coverage, and bounded accounting/UI corrections. **Installed
release remains v3.79.36; this work is not installed, native-accepted, pushed or
production-certified.** Full record:
[`docs/ATLAS_OFFLINE_JARVIS_THIRD_GATE_REMEDIATION.md`](docs/ATLAS_OFFLINE_JARVIS_THIRD_GATE_REMEDIATION.md).

---

**Offline JARVIS fourth-gate targeted remediation (development tree,
2026-10-24).** The third independent review returned **FAIL — REMEDIATION
REQUIRED** for a Notebook prompt-authority BLOCKER plus restored-state
truthfulness/integrity defects. The working tree now has a structured,
surface-supplied authoritative user message (documents can never provide the
instruction), restored-synthesis claim validation, durable execution
attestations for restored writes, non-inflating/fail-closed usage accounting, and
project-scope agreement before any provider request. **Installed production
remains v3.79.36; this work is not installed, launched, native/live-accepted or
pushed, and no independent PASS is claimed.** Verdict:
[`docs/ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL_3.md`](docs/ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL_3.md).
Full record:
[`docs/ATLAS_OFFLINE_JARVIS_FOURTH_GATE_REMEDIATION.md`](docs/ATLAS_OFFLINE_JARVIS_FOURTH_GATE_REMEDIATION.md).

---

**Offline JARVIS fifth-gate targeted authority and restore fixes (development
tree, 2026-10-24).** The fourth independent review returned **FAIL** with three
authority-provenance BLOCKERS and one HIGH restored-action attribution defect.
The working tree now uses a trusted typed turn directly (no delimiter reparsing),
keeps the vision description and Notebook model analysis as prompt data only,
gives Extract Tasks a typed app-owned operation bound to the selected project,
and fails a restored completed action step that lacks a matching durable
attestation. **Installed production remains v3.79.36; this work is not installed,
launched, native/live-accepted or pushed, and no independent PASS is claimed.**
Verdict:
[`docs/ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL_4.md`](docs/ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL_4.md).
Full record:
[`docs/ATLAS_OFFLINE_JARVIS_FIFTH_GATE_REMEDIATION.md`](docs/ATLAS_OFFLINE_JARVIS_FIFTH_GATE_REMEDIATION.md).

---

**Offline JARVIS sixth-gate H1/H2/M1 fixes (development tree, 2026-10-24).**
The fifth independent review returned **FAIL — REMEDIATION REQUIRED** with two
HIGH findings and one MEDIUM finding. The working tree now binds Notebook
"Extract Tasks" to the SELECTED canonical project (a display name and any other
project id are refused), recognises Icelandic pasted-email/directive labels and
treats a workflow command embedded in a summarization request as content, and
withholds restored JARVIS run state from `get`/`list`/subscribers until every
durable attribution and integrity check finishes. **Installed production remains
v3.79.36; this work is not installed, launched, native/live-accepted or pushed,
and no independent PASS is claimed.** Verdict:
[`docs/ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL_5.md`](docs/ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL_5.md).
Full record:
[`docs/ATLAS_OFFLINE_JARVIS_SIXTH_GATE_REMEDIATION.md`](docs/ATLAS_OFFLINE_JARVIS_SIXTH_GATE_REMEDIATION.md).

---

**Offline JARVIS final H2 write-authority hardening (development tree, 2026-10-24).**
The focused H1/H2/M1 review kept H2 at **HIGH** after reproducing five bypasses
(`Sendandi:`, colon-less `Frá`, `**Frá:**`, a greeting and `Gerðu samantekt`).
The working tree now requires an explicit JARVIS write directive at the LEAD of
the operator's instruction, not a clause embedded in pasted mail, a greeting, an
analysis request or a later sentence. The same `jarvisWriteAuthority()` decision
is used by the controller, the tool authority and the engine. Real
controller/executor regressions show **0 workflow starts, 0 action steps,
0 create/task grants and 0 task rows** for all five cases, while legitimate
Icelandic task requests, `JARVIS: greindu þessi skjöl`, Notebook Extract Tasks
and ordinary summarisation still work. A typed `extract_tasks` operation now
takes precedence over unrelated continuity proposals, and an unexpected restore
exception withholds all unverified runs. The text boundary is a deterministic
heuristic that fails closed for writes — **not a proof of operator intent.**
**Installed production remains v3.79.36; this work is not installed, launched,
native/live-accepted or pushed, and no independent PASS is claimed.** Record:
[`docs/ATLAS_OFFLINE_JARVIS_H2_WRITE_AUTHORITY_FINAL.md`](docs/ATLAS_OFFLINE_JARVIS_H2_WRITE_AUTHORITY_FINAL.md).
---

## Shared write-authority boundary for ordinary Atlas chat (development tree, 2026-10-25)

**Installed production remains v3.79.36. Not installed, launched, native-accepted,
live-provider accepted or pushed. No independent PASS is claimed.**

The last reachable HIGH from the `96aeb152` verification is fixed: ordinary Atlas chat could
authorize and execute a write while `instructionBoundary.writesAllowed === false`. Only the JARVIS
path had consumed that refusal; the chat controller re-derived grants, the write envelope, the turn
policy, direct CRUD, confirmations, autopilot and document grants from the same text.

`atlasRuntime/instructionWriteGate.ts` is now the ONE carrier of the boundary's decision,
computed once per turn and applied to every ordinary-chat mutation path (including the legacy
`processRequest` and `deriveTurnWriteAuthority`, which re-runs the boundary itself). A denied
turn produces zero grants, `writeEnvelope.noWrite = true`, project writes denied, no direct CRUD,
no confirmation, no autopilot mutation, no document grant and no JARVIS action plan. Legitimate
direct writes, Notebook Extract Tasks, read-only JARVIS analysis, explicit JARVIS writes at the
instruction lead, summarisation and the existing bound approval path are unchanged.

`buildJarvisPlan` now requires `writesAuthorized === true` (omission is not consent), and
`JarvisWorkflowPanel` states truthfully when saved workflow history could not be verified, without
a false completed status, raw error text or an "undone" implication.

The textual boundary is a **deterministic heuristic, not proof of operator intent**; its refusal is
now binding downstream.

Evidence: [`docs/ATLAS_SHARED_WRITE_AUTHORITY_BOUNDARY.md`](docs/ATLAS_SHARED_WRITE_AUTHORITY_BOUNDARY.md).
Gates: tsc 0; full renderer 7,524 passed / 22 skipped / 0 failed (437 files passed, 15 skipped);
Rust 571 passed / 0 failed / 10 ignored; ESLint 0 errors; `lint:ps1` 19 clean. Native WebView2 and
live-provider acceptance **NOT RUN**.

---

## Document deletion integrity (2026-11-05, uncommitted)

Deleting a Notebook document used to remove only its `knowledge_base_documents` row. The asset,
extracted text, vision, chunks, chunk/question embeddings, ingest jobs, doc-notes, app-owned
source copy, `document_embeddings` (keyed by document id), ref-tree cache and the renderer's
live vector index survived. That is the full-system audit's **P2-19 / A2-F7**.

`knowledgebase_delete_document` and `knowledgebase_delete` now run ONE transactional purge and
then remove app-owned files only (never an external original, never a library file referenced by
`artifact_publications`). A shared asset survives while another document references it. Both
retrieval result paths revalidate the owning document at the end, and the image
inventory/re-analysis fail closed on an asset with no document. The renderer cleanup is the same
path for the Notebook UI, `delete_notebook` and `undo_last`. No schema migration, no new executor
or deletion tool.

Native: `.e2e-tauri/document-deletion-lifecycle.mjs` **79/79** on an unbundled changed-source
binary against an isolated data root; deleted sources return no results and no citation before or
after a restart, retained and other-project sources still answer, managed bytes are removed while
external originals and approved records survive, and the production root is byte-identical.
Whole-Notebook deletion is driven through the real UI, a shared asset is preserved for the
surviving document, an invalid delete returns `removed: 0`, and a legacy-style orphan asset is not
offered as a source. Canonical contract: [`docs/DOCUMENT_LIFECYCLE_AND_DELETION.md`](docs/DOCUMENT_LIFECYCLE_AND_DELETION.md).
Deletion is not full erasure: conversation history and pre-existing backups are retained, and a
restore may intentionally bring a source back (vectors are excluded from the backup).

Recovery is now proved in isolation, not inferred: a consistent-snapshot drill restores 8,467 rows
and 378 managed files with FK enforcement on, and the native restored-data suite is 48/48. A restore
can no longer leave the database connection without foreign-key enforcement, a managed-file
manifest makes companion completeness checkable, and a keyword fallback after restore is labelled
keyword rather than semantic. Canonical contract:
[`docs/BACKUP_RESTORE_RECOVERY.md`](docs/BACKUP_RESTORE_RECOVERY.md).

## ONE ATLAS new-project workflow (2026-11-05)

A brand-new project was driven end to end through the built application: Atlas created the
project, reviewed imported source documents, created three tasks with owners and due dates,
registered a risk and a decision, wrote the durable project profile, produced a real searchable
status report, and explained the next actions. Eight integration defects found this way are fixed
(project CREATE authority, document authority, clause-level write family, zero-padded Watch
references, mixed-notebook retrieval, evidence excerpts and honest retrieval labels). Native
acceptance is **62/62** on an isolated data root; restart, isolation, consent and truthful
Missions/Watches were verified. An adversarial review then corrected four authority defects
(project-create object rule, bare `register`/`record` verbs, a question's lost terminator, and
`create_document` ignoring Frozen/Closed lifecycle) and re-ran **62/62**. This is a builder
acceptance with a deterministic model, not a live-model-quality claim. Remaining gaps and evidence:
[`docs/ONE_ATLAS_NEW_PROJECT_WORKFLOW_ACCEPTANCE.md`](docs/ONE_ATLAS_NEW_PROJECT_WORKFLOW_ACCEPTANCE.md),
[`docs/ONE_ATLAS_CAPABILITY_MATRIX.md`](docs/ONE_ATLAS_CAPABILITY_MATRIX.md).

### Batch task planning (closed locally)

The owner can now say *"create these eight project tasks with these owners and due dates"* and Atlas
creates the whole validated batch in ONE atomic native transaction — or, when the tasks come from
requirements, it prepares a reviewable plan and writes nothing until the user says *"create them"*.
One bounded authorisation covers exactly the named or reviewed tasks; it is consumed once, cannot be
replayed, cannot be widened by a later model response, and cannot be pointed at another project.
Impossible dates, unknown priorities, ambiguous owners, duplicates and Frozen/Closed projects are
refused truthfully, and a count with no concrete items becomes a plan rather than invented rows.
The approval turn is durable: "Create them." and the verified result are stored once in the
conversation, survive a restart, and a replay creates nothing. Replay identity is project-scoped,
escapes LIKE metacharacters, must match the batch's titles and returns rows in the batch's own item
order. Native acceptance: **76/76** on an isolated data root with a deterministic fixture model (the
real authority, transaction, IPC, SQLite and UI); Rust batch tests **12/12**. Evidence:
[`docs/acceptance-evidence/2026-11-06-one-atlas-batch-task-planning/REPORT.md`](docs/acceptance-evidence/2026-11-06-one-atlas-batch-task-planning/REPORT.md).

### Unified text semantic retrieval (development tree, uncommitted)

Every text-extractable Notebook source now enters the same RAG pipeline as a PDF. Schema v45 adds
`document` assets; the ingest worker chunks the text already extracted at upload, embeds it with
the local `nomic-embed-text`, and builds the same synthetic-question index. No second parser and no
second vector store. A failed DOCX/XLSX extraction stays keyword-only. Deletion cascades text
assets exactly like PDF/image assets, and a late write cannot resurrect a deleted source. Native
acceptance: **111/111** on an isolated data root — PDF/MD/DOCX/TXT/XLSX each produced a 768-d
vector, a cross-format contradiction returned both dates, a spreadsheet returned its numeric
requirement, a paraphrase produced real semantic hits (0.417–0.586), cross-notebook evidence was
excluded, deletion removed the text chunks/vectors/jobs, and a restart resurrected nothing; an evidence-grounded task plan proposed one task (wrote nothing) and applied exactly once. The
historical 2026-11-05 deletion evidence is preserved; the new evidence is in
[`docs/acceptance-evidence/2026-11-06-text-semantic-retrieval/`](docs/acceptance-evidence/2026-11-06-text-semantic-retrieval/).