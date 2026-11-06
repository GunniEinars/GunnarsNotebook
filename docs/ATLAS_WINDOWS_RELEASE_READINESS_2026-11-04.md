# ONE ATLAS — Windows release readiness assessment

**Date:** 2026-11-04
**Status:** assessment only. **No installer, tag, deployment or production mutation was performed.**
**Scope:** establish what is built, what is verified, what must still be tested, and how the
subsequent full-system multi-agent audit should be executed.

**Assessment verdict:** `RELEASE BASELINE NEEDS CORRECTION`
**Readiness classification:** **NOT RELEASE-READY — AUDIT PLAN READY.** No application
data-loss/authority BLOCKER was confirmed. The installed release's recorded source identity is
contradictory, the current source still carries the installed version number, and the next release
candidate has never been built or installed.

---

## 1. Phase A closeout (completed)

| Item | Value |
|---|---|
| Branch | `feat/atlas-b2-project-intelligence` |
| Phase A commit | `37112cbbf6019df7712862d7683fe61c4b92decc` |
| Phase A tree | `ee3db8c4e693b2e07bf5c9e40643614734391a2e` |
| Commit subject | `feat(atlas): show active cloud consent and enable direct revocation` |
| Parent baseline | `69bbdca666cbc3e405d22ba20abf90563cf3f97c`, tree `ccf460e06168a1269d56482d2b50649411b86d34` |
| Pushed / tagged / installed | **No** |
| Stashes | both preserved (`gn3796-prior-session-diagnostics`, `Teleport auto-stash`) |
| Unrelated modified docs | preserved (`docs/ATLAS_B2_PROJECT_INTELLIGENCE.md`, `release-archive/v3.79.37-rc/RELEASE_CANDIDATE_MANIFEST.md`) |

Committed scope: `cloudConsent.ts` (read-only selector), `useActiveCloudConsent.ts`,
`CloudConsentStatus.tsx`, mounts in `ChatInterface` and `EnhancedChatPanel`, EN/IS keys, 20 unit
tests, the native harness and its evidence, plus the canonical documentation.

One documentation claim was corrected during closeout: the meeting-proposal review dialog's grant is
bound to the distinct `meeting-extraction:<meetingId>` conversation identity, so it is **not**
revocable from the chat surface or by chat Clear Chat. It expires after 30 minutes. This is recorded
as a known UI limitation rather than widened into this increment.

### Phase A validation (executed on the current tree)

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | **0 errors** |
| Full renderer unit suite | **9,084 passed / 25 skipped / 532 files**, 0 failed |
| Changed-file ESLint | **0 errors** (35 standing warnings) |
| `npm run lint:ps1` | **19 scripts clean** |
| Native indicator | **39/39** on binary `C183CA5F…DBEAA` |
| Native consent modes | **45/45** on the same binary |
| Consent status unit tests | 9 pure + 11 component, passed |

The dated `docs/acceptance-evidence/2026-11-03-cloud-consent-ux/` record was restored to its
original committed state after the re-run; the re-run is recorded in the indicator evidence report
and in this assessment rather than by rewriting the historical folder.

---

## 2. Release baseline inventory

### 2.1 Current source

| Item | Value |
|---|---|
| Branch | `feat/atlas-b2-project-intelligence` |
| HEAD | `37112cbbf6019df7712862d7683fe61c4b92decc` |
| Tree | `ee3db8c4e693b2e07bf5c9e40643614734391a2e` |
| Declared version | **3.79.38-rc.1** (`package.json`, `package-lock.json`, `Cargo.toml`, `Cargo.lock`, `tauri.conf.json`) |
| SQLite target | **schema 44** (highest migration; unchanged since the installed release) |
| Working tree | 2 modified unrelated docs + untracked evidence/benchmark artefacts; **no uncommitted `src/` or `src-tauri/` source** |

### 2.2 Current installed release

| Item | Value |
|---|---|
| Version | **3.79.38-rc.1** |
| Executable | `C:\Users\goe\AppData\Local\Gunnars Notebook\gunnars-notebook.exe` |
| Bytes / SHA-256 | **28,316,060** / **`0AAD47137E8E3F36D28D200B92D7560EDB00E4DA8DB5615C05A399A4125D12D7`** |
| Installed at | 2026-11-02 03:20:44Z (uninstaller 09:20:42Z) |
| Installer | `release-archive/v3.79.38-rc.1/Gunnars Notebook_3.79.38-rc.1_x64-setup.exe` |
| Installer bytes / SHA-256 | **9,732,693** / **`32D076A9BAE18A407BA6AD61159275D3B5634B43082AC012CB095DD537CC7CE7`** (matches `SHA256SUMS.txt`) |
| Signature | **NotSigned** |
| Install mode | NSIS `currentUser`, `$LOCALAPPDATA\Gunnars Notebook` |
| Production data root | `%APPDATA%\com.gunnar.notebook\` |
| Production WebView2 profile | `%LOCALAPPDATA%\com.gunnar.notebook\` |

### 2.3 The installed build's actual source baseline — **correction required**

`release-archive/v3.79.38-rc.1/BUILD_METADATA.txt` records:

> Source HEAD: `98c9958f4aa3a10ded3128bf8e7e97d1ed97f6a2`
> Source tree: `ba155c665adaae7b1f71653f9bd100583de0cd89`

That commit declares version **3.79.37** (`package.json`, `tauri.conf.json`). A binary that reports
`3.79.38-rc.1` cannot have been produced from source that declares 3.79.37 without uncommitted
version changes. The version bump and the retention work were committed immediately afterwards as:

| Item | Value |
|---|---|
| Version-consistent installed baseline | **`6bc537df96333af4e09674e7c6bf5ab4b20f812b`** |
| Tree | **`5d5c57bdd111c7f445bd660c1182729ed4cdfdf4`** |
| Declared version at that commit | **3.79.38-rc.1** |
| Corroborating record | `docs/acceptance-evidence/2026-11-02-one-atlas-cloud-agent/REPORT.md` §1 records HEAD `6bc537d` / tree `5d5c57b` for the installed build |

The installed executable (`0AAD47…`) differs from the recorded standalone build
(`D51B1B…`) in exactly three bytes — offsets 20,118,389–20,118,391, `UNK` → `NSS`, the documented
Tauri NSIS bundle-type marker. That is explained and is not a defect. **The source HEAD recorded in
the installer archive is the defect.**

**Finding F-BASE-01 — REQUIRED BEFORE FINAL RELEASE.** Correct
`release-archive/v3.79.38-rc.1/BUILD_METADATA.txt` and its manifest to record `6bc537d` / tree
`5d5c57b` (or state explicitly that the build tree was `98c9958` plus uncommitted changes committed
as `6bc537d`). Until then, no release document can be anchored reliably to the installed binary.
Historical evidence must not be rewritten; an addendum is the correct form.

**Finding F-BASE-02 — REQUIRED BEFORE FINAL RELEASE.** The current source is 14 commits past the
installed baseline but still declares **3.79.38-rc.1**. A new build would be indistinguishable from
the installed one by version, installer name or Windows metadata. The next candidate must bump
`package.json`, `package-lock.json`, `Cargo.toml`, `Cargo.lock` and `tauri.conf.json` together.

---

## 3. Source-to-installed delta

Measured from the version-consistent installed baseline `6bc537d` to HEAD `37112cb`: **14 commits**.
Overall: **185 files, 40,084 insertions / 730 deletions**; source-only (`src/`, `src-tauri/`):
**72 files, 10,619 insertions / 532 deletions**.

| Subsystem | Representative changes since installed rc.1 | Release risk |
|---|---|---|
| Rust backend | New `commands/meeting_proposals.rs` (259 lines), `settings.rs`, `database.rs`, version files | **Medium** — a new command path absent from the installed binary; Rust suite not re-run at HEAD |
| Meeting intelligence | P-10 multi-action per saved item; extraction identity/anchoring; proposal review | Medium — native meeting handoff was verified 2026-11-02 on a later build, not at HEAD |
| Cloud routing / consent | Default cloud route, provider factory, OpenRouter service, models, `cloudConsent.ts`, consent UI clarity, active-grant indicator | Medium — consent native re-run at HEAD; live provider not re-run |
| Atlas authority / claims | `mutationAuthority`, `writeEnvelope`, `chatAuthority`, `claimCheck`, `entityPreflight`, `intent`, `writeBasis`, `mutationProvenance`, `stateQuestion`, `stateEvidence` | **High** — the write-authority and claim surface changed substantially |
| Missions / Watch | Mission chat-creation authority, event-watch authority, duplicate truth | High — native proof exists on older builds |
| Briefing / dashboard | Unified JARVIS morning briefing, `MorningBriefingCard`, `aiMonitor`, briefing service, removed `MorningBriefBanner` | Low–medium — native 42/42 on 2026-11-03 build |
| Settings / models | Default route, DeepSeek Direct, model picker, local context budget | Low–medium |
| Prompt / directives | `atlas_behaviour.md` update | Low |
| Tasks / registers | `taskRequestedFields`, canonical RFI/deliverable status authority, tool executor/schemas | **High** — write correctness |
| Tests / harnesses | ~40 new test/harness files, isolated launch guard, Atlas workday, event watch, morning briefing, consent modes | Positive — but many ran on older binaries |

**Interpretation:** the installed rc.1 does **not** contain these changes. The current source is a
substantially later, differently-tested product. The only current-HEAD native evidence is the
consent indicator/modes run (and the grounded-state run at its parent commit).

---

## 4. Installer / upgrade / rollback readiness

### 4.1 What exists

- **Build:** `build.ps1` (ASCII-only, MSYS2 MingW64, `CARGO_BUILD_TARGET=x86_64-pc-windows-gnu`,
  `npx tauri build`, exits with the real build code). Tauri bundle targets **NSIS only**, current-user
  install, WebView2 `downloadBootstrapper`.
- **Bundled payload:** `gunnars-notebook.exe` + `WebView2Loader.dll` only. **No local AI runtime and
  no model are bundled** — llama.cpp, the GGUF and Ollama-hosted models are machine prerequisites.
- **Installed-app acceptance (v3.79.38-rc.1, 2026-11-02):** real NSIS install into a separate
  current-user directory, WebView2 launch, IPC/SQLite drive, uninstall and reinstall. PASS.
- **Rollback:** v3.79.36 installer archived
  (`4E17569D272E9913B0D8BE0A108DF71F0038DAC1256430FCEBBE798821464DF5`), installed exe baseline
  `49A485…410F`; pre-install backup at
  `C:\Users\goe\GunnarsNotebook-backups\v37936-pre-v37938rc1-20261102-082251` (roaming data,
  WebView2 profile, registry export, shortcuts). v3.79.37 installer (`7B86FDF5…6D6C`) was **never
  executed** and is not a rollback target.

### 4.2 What is not ready

- **No installer exists for current HEAD.** The next candidate has never been built, installed or
  upgrade-tested.
- **Upgrade from installed 3.79.38-rc.1 to the next build is unverified.** The rc.1 acceptance
  installed into a separate directory, not over the existing installation.
- **Upgrade from v3.79.36 to rc.1 is also unverified** (the archive states this explicitly).
- **Uninstall data deletion** is optional and unchecked by default; it acts only on the checkbox and
  not during an update. This was inspected, not exercised against production.

---

## 5. SQLite migration and data preservation

| Check | Result |
|---|---|
| Production DB | `%APPDATA%\com.gunnar.notebook\database\gunnars.db`, **57,737,216 bytes**, mtime 2026-11-02 09:29:50Z |
| WAL / SHM | WAL **0 bytes**, SHM 32,768 bytes; no app/llama process running at assessment time |
| Schema | `PRAGMA user_version` = **44** |
| Integrity (read-only copy) | `integrity_check` **ok**, `quick_check` **ok**, `foreign_key_check` **0 violations**, **82 tables** |
| Source target schema | **44** — no new migration since the installed release |
| Key data | 2 projects (1 active, 1 frozen), 100 tasks, 36 RFIs, 15 risks, 12 change orders, 8 meeting minutes, 137 communications, 19 email-intel rows, 17 proposals, 7 open loops, 13 conversations, 578 action-log rows, 9 `app_state` rows |
| Artifacts | 0 artifacts / 0 revisions / 0 publications |
| Scheduled backup | `backup_enabled=1`, `backup_frequency=weekly`, default location; newest auto backup 2026-11-02 09:23:48Z (18,446,331 bytes + files folder), older 2026-10-20 and 2026-10-13 |
| Migration failure handling | `advance_or_retry` advances only on success or idempotent "already exists"/"duplicate column"; otherwise it leaves the version and stops the run. `run_migrations` is preceded by a schema-integrity gate. |
| Restore drill | `backup::restore_drill` exists (ignored by default); last documented runs on a copy, not run in this assessment |

**Assessment:** the next build introduces **no schema change**, so opening the production database
with it does not itself trigger a migration. That materially lowers data-loss risk. It does **not**
remove the requirement to run the restore drill and the upgrade test against a **copy** of this
44-schema database before installation. No production write was performed in this assessment.

**Finding F-DATA-01 — REQUIRED BEFORE FINAL RELEASE.** Run
`backup::restore_drill` (DB + JSON arms) against a fresh copy of the current 44-schema production
database with the new build, and verify table parity, register counts, `projects.lifecycle`,
communications/proposals/entity links/activity and the artifact chain (if any are seeded).

---

## 6. Test and acceptance coverage matrix

“Covers HEAD?” means the result was produced from a binary built from the current source, or from a
source tree provably identical for that subsystem.

| # | Category | Entry point | Last verified result | Version / source tested | Covers HEAD? | Missing evidence / limitations |
|---|---|---|---|---|---|---|
| 1 | Renderer unit | `npx vitest run` | **9,084 passed / 25 skipped / 532 files; 0 failed** | HEAD `37112cb`, 2026-11-04 | **Yes** | Parallel first-test module-load timeouts have occurred after long LTO builds; every flagged file passed individually |
| 2 | TypeScript | `npx tsc --noEmit` | **0 errors** | HEAD `37112cb` | **Yes** | — |
| 3 | ESLint | `npm run lint` | **1 error / 5,150 warnings** | HEAD `37112cb` | **Yes** | F-LINT-01 below |
| 4 | PowerShell lint | `npm run lint:ps1` | **19 scripts clean** | HEAD `37112cb` | **Yes** | — |
| 5 | Rust unit/integration | `cargo test -- --skip export_bindings --test-threads=1` | **707 passed / 0 failed / 11 ignored** (last recorded) | P-10 commit `ea18271`, 2026-11-02 | **Yes by source identity** (`git log ea18271..HEAD -- src-tauri` is empty) | **Not re-run in this assessment.** Must run fresh at HEAD |
| 6 | Native smoke / IPC / SQLite | `npm run test:e2e:tauri` | PASS | installed rc.1 / source `6bc537d`, 2026-11-02 | **No** | Not re-run on the current build |
| 7 | Cloud consent | indicator + modes harnesses | **39/39** and **45/45** | HEAD `37112cb`, binary `C183CA5F…` | **Yes** | Fixture provider only; wall-clock 30-min expiry unit-covered |
| 8 | Cloud-first agent / routing | `one-atlas-cloud-fixture-acceptance.mjs`, `one-atlas-cloud-agent-acceptance.mjs` | 34/34 fixture; live OpenRouter 1017 49/49 (closeout) | 2026-11-02 build (`6bc537d`–`1094a82`) | **No** | Not re-run at HEAD; fixed-host consent path cannot use the fixture |
| 9 | Atlas tools / mutation authority | unit (`chatGrantExecutor`, `taskChatAuthority`, `missionStatusAuthority`, `eventWatchAuthority`, `registerTargeting`) + native authority harnesses | Unit suites pass at HEAD; native 2026-11-02/03 on older builds | mixed | **Partial** | Re-run native authority harnesses at HEAD |
| 10 | SQLite migrations / data integrity | Rust migration tests, `backup::*`, restore drill | Code-proven; installed acceptance migrated 42→44 on a disposable copy | 2026-11-02 | **Migration code unchanged** | Restore drill not run in this assessment (F-DATA-01) |
| 11 | RAG / ingestion / retrieval | `ragService`, knowledge Rust tests, xlsx drill, native search contracts | Unit pass; native search contracts PASS on installed rc.1; **document-deletion lifecycle 79/79 on a changed-source binary (2026-11-05)** | 2026-11-02; 2026-11-05 | **Partial** | No end-to-end RAG → answer → provenance → restart at HEAD for every format; `GNN_XLSX_DIR` drill not run; deletion native test uses a fixture model |
| 12 | Memory / conversation persistence | conversation-history, durable-retention, full-answer, state-grounding harnesses + unit | 21/21, 13/13, 20/20 (installed rc.1); **51/51** grounded state at `69bbdca` | 2026-11-02/03 | **Partial** | No multi-session memory/context E2E on the current build |
| 13 | Missions and Event Watch | `mission-chat-authority`, `mission-status-authority`, `event-watch-authority` | Native mission suites; **38/38** event watch | 2026-11-02/03 builds | **No** | Re-run at HEAD |
| 14 | JARVIS workers / approvals | `atlas-jarvis-phase-b`, `jarvis-workday-acceptance`, live DeepSeek runs | Phase B native all A–N; workday **76/76** at `ff92d61`; live Direct acceptance 2026-10-23 | older builds | **No** | Re-run at HEAD; live provider quality remains environment-dependent |
| 15 | Telegram / Notebook API | Rust `api_server` security tests, `telegramChatPath`, `oneAssistant`; legacy `atlas-e2e` | Unit pass; legacy suite **PARTIAL** | 2026-11-03/04 | **Unit yes; native no** | Parts 12/13 fail closed by design; Part 23 stale fixture; no live Telegram run |
| 16 | HTTP / operator endpoint | Rust security tests; operator harness | Unit pass; no current native run | 2026-11-02 | **Unit only** | Native operator acceptance at HEAD missing |
| 17 | UI / navigation / localization | `i18nDiscipline`, `localeDiscipline`, `settingsCoverage`, `uiDiscipline`, nav tests; native visual/lifecycle suites | Unit pass at HEAD; native visual/lifecycle/consent at HEAD/older | mixed | **Mostly yes (unit)** | Full native visual survey at HEAD not run |
| 18 | Restart / crash / offline | conversation-restart, JARVIS restore, offline JARVIS | Documented PASS on older builds | older builds | **No** | Current-build restart matrix missing |
| 19 | Installer upgrade / rollback | NSIS install/uninstall/reinstall; rollback archive | rc.1 install acceptance PASS; **upgrade paths unverified** | 2026-11-02 | **No candidate exists** | Build + install + upgrade + rollback test required |

### 6.1 Test infrastructure that exists

- **Unit:** Vitest, 549 test files (532 passing, 17 skipped at HEAD).
- **Rust:** ~630 `#[test]` attributes across 43 files; ignored drills for backup restore, migrations
  on a real-database copy and xlsx extraction.
- **Native:** ~110 WebView2/tauri-driver harnesses (`.e2e-tauri/`), including a fail-closed isolated
  launcher (`lib/test-launch-guard.mjs`), isolated data root, cloud consent helper, fake model and
  vision servers, and `neutralise-outbound.mjs` for copies of the real database.
- **Cloud:** deterministic fixture provider and opt-in live provider runs; no CI live calls.

---

## 7. Findings by severity

### BLOCKER

**None confirmed.** No data-loss path, migration failure, confirmed authority bypass, broken
critical installed workflow or invalid installer was reproduced in this assessment. This is not a
clean bill of health for the next candidate: the candidate does not exist yet.

### REQUIRED BEFORE FINAL RELEASE

| ID | Finding | Evidence | Required action |
|---|---|---|---|
| F-BASE-01 | Installed rc.1 archive records source HEAD `98c9958`, which declares 3.79.37; the version-consistent baseline is `6bc537d` / tree `5d5c57b` | `BUILD_METADATA.txt`; `git show 98c9958:package.json`; `git show 6bc537d:package.json` | Add a corrected addendum/provenance record; do not rewrite history silently |
| F-BASE-02 | Current source still declares 3.79.38-rc.1, 14 commits past installed baseline | version files at HEAD | Bump version in all five owners before building |
| F-BUILD-01 | No installer or installed acceptance exists for current HEAD | `src-tauri/target/.../release` binary is unbundled; no NSIS bundle from HEAD | Build, install into a separate directory, test upgrade and rollback |
| F-RUST-01 | Rust suite not re-run at HEAD | last 707/0/11 at `ea18271`; Rust tree unchanged | Run `cargo test -- --skip export_bindings --test-threads=1` |
| F-LINT-01 | Full ESLint has **1 error** | `src/renderer/tests/meetingExtractionRealModel.benchmark.test.ts:147` `prefer-const` | One-line test fix; re-run full lint |
| F-DATA-01 | Restore drill not run against the current production-schema copy | §5 | Run DB + JSON drill on a copy |
| F-NATIVE-01 | Current-build native smoke, Atlas E2E, JARVIS, mission/watch/status, Telegram and restart coverage | §6 | Re-run the native matrix on the candidate binary |
| F-INTEG-01 | No cross-system end-to-end acceptance at HEAD | §9–§10 | Execute the scenario matrix with an independent reviewer |
| F-LIVE-01 | The configured production route is DeepSeek Direct `deepseek-flash` (live-verified 2026-11-03); the pinned OpenRouter 1017 default was not exercised in that run | settings row; workday report | State the intended release route explicitly; verify the one the release will use |

### KNOWN LIMITATION

| ID | Limitation | Classification rationale |
|---|---|---|
| K-01 | HTTP bridge and Telegram chat writes fail closed (`NO_MATCHING_GRANT`); legacy Parts 12/13 expect otherwise | Intentional authority boundary; not a software defect |
| K-02 | Legacy E2E Part 23 uses a stale state-report fixture (`AF-303 er í vinnslu`) that the accepted authority correctly refuses | Test fixture staleness, not app behaviour |
| K-03 | Telegram chat generation remains local-backend routed and does not run the renderer chat-turn router | Documented deferral; tool execution is still guarded |
| K-04 | Fixed-host providers cannot be redirected to the consent fixture; live-provider consent UX is not natively proven | Environment boundary |
| K-05 | JARVIS is cloud-only; offline JARVIS is read-only analysis, not tool autonomy | Design boundary |
| K-06 | Local AI runtime/models are not bundled; the pinned GGUF path is machine-specific | Deployment boundary |
| K-07 | Meeting-proposal review dialog does not show the active consent indicator; its grant expires after 30 minutes and is not revocable from chat | Known UI limitation (Phase A §4) |
| K-08 | Chat-created rows are durably logged but not surfaced in the header `useAiAuditStore` panel (`aiSource` unset) | UI/visibility limitation; durable audit exists |
| K-09 | Playbook automatic execution is quarantined; scheduled Playbooks do not run automatically | Deliberate safety control |
| K-10 | Legacy `atlas-e2e.mjs` does not restore the WebView2 profile it borrows | Harness hygiene limitation |
| K-11 | Local interactive latency can exceed the interactive budget; the 4B is not a cloud substitute | Measured design constraint |

### FUTURE IMPROVEMENT

- Next-meeting / next-deadline in the morning briefing.
- Per-grant revoke for cloud consent.
- AI-audit panel integration for chat-created rows.
- Consolidated single scheduler for proactive checks.
- Automated restore-drill and upgrade matrices in CI.
- Promotion of read-only investigation harnesses into a repeatable audit runner.

---

## 8. Required missing acceptance tests

1. Fresh Rust suite at HEAD (`--skip export_bindings --test-threads=1`).
2. Full ESLint clean (fix F-LINT-01) and `tsc 0`.
3. Native smoke on the candidate binary (boot → IPC → Rust → SQLite → DOM).
4. Consent indicator + consent modes on the candidate binary.
5. Atlas E2E legacy suite with Parts 12/13/23 reclassified against the accepted authority contract
   (not "fixed" by widening authority).
6. JARVIS Phase B + workday, Mission, Event Watch and status-authority harnesses on the candidate.
7. Restore drill on a copy of the current 44-schema database, DB and JSON arms.
8. NSIS install → first launch → upgrade over the installed rc.1 → rollback → reinstall, with the
   production DB and WebView2 profile hash-checked before and after.
9. End-to-end scenarios in §9.
10. One live turn on the release's actual cloud route, with a declared cost ceiling and an isolated
    credential route.

---

## 9. Multi-agent audit ownership plan

Rules for every agent: **read-only investigation**; no source edit; no production DB, credentials,
WebView2 profile, installer or cloud call; no installer build or install. Findings are reported, not
fixed. Only the coordinator may authorise a correction increment, and only after the audit.

| Agent | Owned source areas | Architectural contracts to obey | Canonical docs | Test entry points | Key dependencies |
|---|---|---|---|---|---|
| **A1 — Persistence & migrations** | `src-tauri/src/database.rs`, `backup.rs`, `scheduled_backup.rs`, `commands/*` SQL, `src/renderer/lib/durableState.ts`, `app_state` | Migrations idempotent; `advance_or_retry`; backup coverage derived; restore additive/idempotent; settings replaced | `src-tauri/CLAUDE.md`, AGENTS §"backup", §"migrations" | Rust suite, `cargo test backup::`, `GNN_DRILL_DB` drills | A7 (manifest), A9 (release) |
| **A2 — RAG / ingest / retrieval** | `commands/knowledge.rs`, `ingest_worker.rs`, `lib/ragService.ts`, notebook/search services, embeddings | Grounding, source citation, no invented identifiers; ingest writes back extracted text; relevance ordering | AGENTS "Notebook documents", "Atlas could not search the documents" | Vitest knowledge/RAG tests, `GNN_XLSX_DIR` drill, native search smoke | A1, A4 |
| **A3 — Memory / context / conversation** | `lib/assistant/*`, `communications/*`, `workingSet.ts`, `contextEngine.ts`, `atlasMemory.ts`, retention/briefing watermark | Memory is not a second source of truth; watermark advances on delivery; project scope; no cross-project leakage | AGENTS §3.66–3.67, `ATLAS_RUNTIME_CURRENT_STATE` §40 | assistant/*, retention, state grounding suites | A1, A4 |
| **A4 — Chat / routing / tools / claims** | `agentController.ts`, `atlasRuntime/*`, `toolExecutor.ts`, `toolSchemas.ts`, `cloudConsent.ts`, `cloudProviderFactory.ts`, `openRouterService.ts`, `defaultCloudRoute.ts`, prompts/directives | One assistant, one executor; authority from the user's words; `wasApplied`; claim verification; cloud consent fail-closed; tool catalogue generated | CLAUDE §0, AGENTS "Atlas identity", "One executor", ADR-04, `ATLAS_RUNTIME_CURRENT_STATE` §29–41 | Atlas runtime/claim/authority/consent suites, cloud agent harnesses | A3, A5, A8 |
| **A5 — JARVIS / Missions / Watch / Playbooks** | `lib/jarvis/*`, `autonomousAgent/*`, `playbooks/*`, `intentRunner.ts`, `repeatGuard.ts` | Parent-only writes; workers read-only; approval bound/one-shot; no completion while pending; Playbook quarantine; no model-managed autonomy | `ATLAS_JARVIS_FOUNDATION.md`, `ATLAS_JARVIS_PHASE_B.md`, AGENTS JARVIS sections | Jarvis Phase B/offline/workday, mission/watch/status harnesses, loop invariant suites | A1, A4, A8 |
| **A6 — External integrations** | `src-tauri/src/api_server.rs`, `telegram_bot.rs`, `renderer_bridge.rs`, `scripts/outlook_*.ps1`, `rendererToolBridge.ts`, `assistant/progressiveSearch.ts` | One executor; writes fail closed without authority; loopback/Host/CORS; read-only Outlook; exactly-once provider identity | AGENTS "External chat authority", "One assistant", ADR-04 | `api_server` security tests, `telegramChatPath`, `oneAssistant`, Outlook reader tests, legacy E2E | A4, A8 |
| **A7 — UI / settings / i18n / navigation** | `src/renderer/pages`, `components`, `i18n`, `navItems.ts`, `smartRouter.ts`, `dateFormat.ts`, `currencyFormat.ts` | Shadcn primitives; no `toLocale*`; status vocabularies from lib; no self-recursive helpers; empty vs failed reads | AGENTS §4 UI/date/money, §6 Definition of Done | i18n/locale/UI discipline, settings coverage, visual/lifecycle native suites | A1, A4 |
| **A8 — Security & authority boundaries** | `mutationAuthority.ts`, `writeEnvelope.ts`, `humanApproval.ts`, `projectAuthority.ts`, `projectLifecycle.ts`, `cloudConsent.ts`, credentials/encryption, CSP, `exportUtils.ts`, `validate_path` | Fail closed; canonical identity; no model-owned authority; approval binding; secrets never logged; print sandbox | SECURITY_CLOSURE_REPORT.md, AGENTS §"Security closure", §"authority" | security/discipline/sandbox/authority suites, native approval harnesses | A1, A4, A5, A6 |
| **A9 — Cross-system / release reliability** | `build.ps1`, `tauri.conf.json`, `release-archive/*`, `.e2e-tauri/*`, startup/restart/offline paths, manifests | Installed ≠ source; version owners move together; isolated launch guard; no production mutation; evidence honesty | `ATLAS_RELEASE_PROCESS.md`, this report, release manifests | Native matrix, restore drills, installer acceptance | All |

**Coordination rules:** three to five agents may run in parallel on read-only investigation. No two
agents may edit the same file. Only one correction increment at a time, coordinated by the main
agent. Every cross-system claim (A9) requires an independent reviewer who did not author the finding.

**Evidence format per finding:** unique ID; subsystem and integration boundary; source
file/function/line; expected behaviour; observed behaviour; exact reproduction; native/unit/
integration evidence; data-integrity or user impact; severity and confidence; smallest proposed
correction; required regression coverage; status (`verified` / `suspected` / `blocked`). **No PASS
from code inspection alone. No speculative vulnerability presented as confirmed.**

---

## 10. End-to-end integration scenario matrix

All scenarios use real application interfaces (IPC, real UI where specified, real executor) — never
fabricated database inserts. Expected results are declared before execution.

| # | Scenario | Steps | Expected result before execution |
|---|---|---|---|
| E2E-1 | Document intelligence | Import a multi-sheet document → ingest → search/retrieve → Atlas answer with source → restart | Source text searchable; answer cites the source; provenance persists; no invented identifier; restart preserves the index and citation |
| E2E-2 | Memory & continuity | Project-scoped conversation → store a durable memory/decision → new session asks a follow-up | Correct project scope; memory retrieved; no cross-project leakage; no invented fact; explicit uncertainty if unavailable |
| E2E-3 | Meeting → task workflow | Meeting minutes → extract actions → review proposals → approve → verify task/register update → dashboard refresh | Exactly one task per approved proposal; declined proposal writes nothing; evidence quote preserved; dashboard count updates; restart preserves |
| E2E-4 | Mission lifecycle | Create Mission → observe relevant state → evaluate through the existing permitted runtime → proposal/notification → verify persisted outcome | One Mission; duplicate refused; outcome persisted and attributable; no unsupported write; monitoring state truthful |
| E2E-5 | Event Watch | Create watch → supported event occurs → notification → duplicate delivery → restart → cancel | One notification per event; dedup by event identity; armed state survives restart; cancel stops delivery; no autonomy enabled |
| E2E-6 | Cloud-first Atlas | Select cloud route → consent (per-request and conversation) → tool call → continuation → verified write → final answer | Correct provider/model; no request before consent; exact authority; exactly one write; confirmation is app-generated; claim check passes |
| E2E-7 | External access | Operator endpoint and Telegram supported reads; attempt an unsupported write | Reads succeed with correct identity; unsupported writes fail closed with `NO_MATCHING_GRANT`; no row created; truthful message |
| E2E-8 | Reliability | Clean launch → several workflows → app restart → data consistency → offline/local recovery | No duplicates; conversations/tasks/Missions/watches persist; offline behaves as documented; no silent success on failure |
| E2E-9 | Lifecycle & visibility | Freeze/close a project → verify Atlas refusal and parked-project display → reactivate | Reads still work; writes refused; proactive surfaces exclude parked work; no data deleted; reactivation restores management |
| E2E-10 | Consent boundary | Conversation grant → change provider/model/project → revoke → next request | Indicator hides on change; Revoke withdraws only that conversation+project; next request prompts; denial sends nothing |

---

## 11. Canonical documentation updates in this increment

- **New:** this report.
- **`AGENTS.md`, `CLAUDE.md`, `GEMINI.md`:** a short readiness section pointing here and correcting
  the installed-vs-source statement.
- **`README.md`:** removes the stale “installed release is v3.79.36” statement and states the
  installed rc.1 plus the 14-commit source delta.
- **`docs/ATLAS_RUNTIME_CURRENT_STATE.md`:** §42 readiness pointer with the verified baseline and
  the unverified items.
- **Preserved:** historical acceptance records, release archives, both stashes, the two unrelated
  modified docs and all untracked evidence. No historical evidence was rewritten.

**Phase B is intentionally uncommitted for review.** No installer, tag, push, installation,
deployment, production database write or credential operation was performed.

---

## 12. Current readiness classification

- **Installed release:** v3.79.38-rc.1, accepted on 2026-11-02, schema 44, production DB healthy.
- **Current source:** HEAD `37112cb`, 14 commits later; unit/TS/PS gates green; **full lint has one
  test-only error**; Rust suite not re-run; only consent native coverage at HEAD.
- **Next candidate:** does not exist. Version identity, build, install, upgrade and rollback are
  untested for this source.
- **Application BLOCKERs:** none confirmed.
- **Release-process blockers:** stale/contradictory installed baseline record; version not bumped;
  no candidate artefact; missing current-build integration acceptance.
- **Verdict:** `RELEASE BASELINE NEEDS CORRECTION` — correct the installed-build provenance, bump the
  version, then build and run the matrix before any release declaration.

## 13. One specific next action

**Correct the v3.79.38-rc.1 provenance record and bump the source version, then build the candidate.**

Concretely: add an addendum to `release-archive/v3.79.38-rc.1/BUILD_METADATA.txt` and its manifest
recording that the installed binary corresponds to `6bc537d` / tree `5d5c57b` (the version-consistent
commit), set the next version in all five owners, and build an unbundled executable from HEAD as the
audit baseline. Do not build or install the NSIS package until the audit runs.

---

## 14. Superseding correction — P1-01 Telegram approval identity (2026-11-04)

This section **supersedes the P1-01 status only**. The rest of this readiness assessment and the
full-system audit remain the discovery record.

- **Original finding:** the push target was persisted before the allowlist check; a numeric group id
  admitted every participant; `handle_callback_query` queued an approval with no sender check; the
  renderer drained by approval id only. Source-verified at HEAD.
- **Correction (closed locally):** `register_inbound_identity` gates the push-target write on the
  allowlist and records an approval actor only for an individually authorized sender;
  `send_approval_request` binds approval, actor, chat and project (24 h TTL) in existing prefs;
  `take_callback_action` validates the binding and persists the decision durably; the drain claims
  each decision once (`drainedAt`), so a decision made just before shutdown survives a restart;
  the renderer re-checks a non-empty drained project; legacy unbound approvals fail closed. A failed
  resend cannot release the binding of an already-delivered card.
- **Independent review:** a separate adversarial pass reproduced and corrected two durability
  defects (memory-only decision; failed resend unbinding a delivered card) and re-proved the
  identity, group, replay, expiry, revocation, corrupted-binding and project-isolation cases.
- **Still true:** Telegram chat writes remain fail-closed; the ONE executor, approval gate,
  high-impact rules and claim verifier are unchanged. No schema migration.
- **Evidence:** `docs/acceptance-evidence/2026-11-04-p1-01-telegram-approval-identity/REPORT.md`;
  `docs/architecture-decisions/ADR-05-telegram-approval-identity.md`. Focused Rust 32/32, full Rust
  739/0/11, focused TS 103 + 198 (15 files), `tsc` 0, changed-file ESLint 0 errors. The default full
  renderer run completes in 244 s with 42 pre-existing `toolExecutor` dynamic-import failures under
  parallel load (the 7 affected files pass 102/102 together); it is not claimed green. No live
  Telegram or WebView2 UI run.
- **Release status:** P1-01 is **CLOSED LOCALLY** in
  `fix(atlas): bind Telegram approvals to authorized identities`; it is not installed, tagged or
  pushed. The readiness verdict is still `RELEASE BASELINE NEEDS CORRECTION` because P1-02, P1-03,
  P1-04 and the release provenance/version work are untouched. No installer, installation, tag,
  push or production data change was performed.

---

## P1-02 addendum (2026-11-04)

**P1-02 status:** `PARTIAL - REMAINING EGRESS GAPS`.

- **Implemented:** the ONE feature-level consent seam
  (`src/renderer/lib/featureCloudConsent.ts`) now fronts artifact structure repair, photo
  analysis, Gantt/risk/weekly/digest/kickoff/scaffold/multi-document analysis, catch-up,
  Playbook AI steps, the two bounded Skills, Tilkynning extraction, meeting-minutes
  analysis, email import, finance parsing and the dormant renderer chat bridge. It reuses
  `buildCloudDispatchRequest` -> `authorizeCloudDispatchWithConsent` ->
  `getCloudServiceWithFallback({ allowedRecipients })` and adds no new consent store,
  router, executor or agent.
- **Verified (unit):** denial, headless, expiry, revocation, wrong project, wrong
  provider/model and chat-grant isolation all send zero requests; an authorized feature
  sends one recipient-bound request; revocation stops the next request of the same
  operation. Full renderer suite **9,110 passed / 1 failed / 25 skipped**; `tsc` 0;
  changed-file ESLint 0 errors. The one failure is the pre-existing form-feed in the
  untracked `2026-11-04-full-system-audit/RELEASE_GO_NO_GO.md`, not P1-02.
- **Not verified:** native request counts, live provider quality, and the modal/global
  consent-host interaction. **Native acceptance was NOT run.**
- **Remaining egress gaps:** the autonomous-loop cloud planner
  (`lib/autonomousAgent/planningLayer.ts`) and JARVIS cloud workers
  (`lib/jarvis/engine.ts`) still transmit without a content/recipient-bound grant;
  non-chat explicit vision import surfaces keep the documented user-action default.
  P1-02a must make the background-cloud authority decision before the release verdict can
  move off `RELEASE BASELINE NEEDS CORRECTION`.
- **Evidence:** `docs/acceptance-evidence/2026-11-04-p1-02-cloud-egress/REPORT.md` and
  `INDEPENDENT_REVIEW.md`.

## P1-02a addendum (2026-11-04)

**P1-02a status:** `P1-02 CLOUD EGRESS CONSENT ACCEPTED` for the audited scope.

- **Closed:** the autonomous loop cannot transmit without a caller-supplied, project/recipient-
  bound, live grant (production supplies none → local plan, with a truthful log). JARVIS cloud
  runs acquire an interactive per-run feature grant before the run exists, hold it in memory only,
  re-check it through `featureCloudService` at every worker/synthesis, and refuse resume after a
  restart. Headless callers fail closed. No persisted background-cloud permission was added.
- **Native (unbundled changed-source binary, SHA-256
  `9CE8DB740B20F5F55DCC17C29069B69BDB5047CA8BF8B2DA2FF23044FACB0153`, localhost fixture):**
  `one-atlas-feature-consent-acceptance.mjs` **33/33** — risk-narrative denial/approval,
  request-only prompt, consent over a Radix modal, chat-grant isolation, restart, Explicit Local,
  provider failure, JARVIS prompt denial/approval (2 authorized requests; 0 on denial), and no
  register write.
- **Not native:** photo cloud vision (fixed-host selection) and artifact repair (malformed model
  structure); both unit-verified through the real gate and labelled in the report.
- **Regression:** `tsc` 0; focused P1-02/P1-02a 28/28; JARVIS/fallback 88/88; full suite
  9,117 passed / 5 failed / 25 skipped, where 4 are the documented `localRequestOutcome`
  parallel-load flake (10/10 alone) and 1 is the pre-existing U+000C in the unrelated audit doc.
  Changed-file ESLint 0 errors; encoding/i18n guards pass.
- **Independent source review:** `PASS-WITH-RESIDUALS`, no BLOCKER/HIGH; MEDIUM findings fixed
  where in scope (project-bound loop grant, grant-derived recipients, JARVIS attribution) and the
  rest recorded.
- **Remaining egress residual:** non-chat `lib/visionInput.ts` (pre-existing). Recommended next
  correction: route it through the same feature gate in its own increment.
- **Evidence:** `docs/acceptance-evidence/2026-11-04-p1-02a-background-egress/REPORT.md`,
  `INDEPENDENT_REVIEW.md`, `native-feature-consent-acceptance.json`.
- **Release verdict:** the provenance/version work is still required before a release verdict can
  move off `RELEASE BASELINE NEEDS CORRECTION`; P1-02a closes the P1-02 background-egress gap but
  does not itself release the build.

## Addendum 2026-11-04 - P1-02 cloud-egress consent closed

The release blocker recorded in the main body ("P1-02 PARTIAL - REMAINING EGRESS GAPS") is now
closed for the audited application scope.

- The last named residual, `lib/visionInput.ts`, no longer defaults to cloud permission. Cloud
  image description requires an explicit `allowCloud`, a non-empty recipient list and the
  recipient-constrained service a live grant produced; `EmailImportDialog` obtains its own
  interactive `vision_import` grant.
- Artifact repair and photo cloud vision, previously "not natively drivable", were exercised on
  the changed-source unbundled binary through the existing isolated `GUNNARS_TEST_PROVIDER` seam
  (10/10 and 11/11). Vision import native 25/25; feature consent 33/33; consent modes 45/45;
  indicator 39/39.
- Full renderer suite: 9,132 passed / 25 skipped / 1 failed. The only failure is the pre-existing
  unrelated U+000C control character in
  `docs/acceptance-evidence/2026-11-04-full-system-audit/RELEASE_GO_NO_GO.md`; the file was not
  rewritten.

The independent egress review found two Rust-side paths outside the renderer gate; both are now
fail-closed. Notebook ingest no longer sends image/PDF bytes to cloud vision
(`INGEST_CLOUD_VISION_AUTHORIZED = false`; local vision only until a per-document grant exists),
and the Telegram / Notebook API chat turn is local-only again for the first turn AND every
follow-up (the unused `call_ai_chat` helper was removed).

Source vs installed: the current source still declares 3.79.38-rc.1 and no installer was built or
installed by this increment. The installed production build is unchanged. The release-baseline
correction recorded above still applies before any new package.

## Addendum 2026-11-04 - P1-03 commitment truthfulness

The P1-03 release-readiness concern — "Missions/Watches are created and promised while proactive
monitoring is off (default, fail-closed)" — is corrected in the working tree for every audited
source surface.

- `src/renderer/lib/autonomousAgent/commitmentStatus.ts` is the ONE projection separating a stored
  row from the runtime that can evaluate it.
- `create_mission` / `watch_for_event` now say **saved** (with the reason) when the evaluator is not
  live, and emit the original monitoring promise only when it is. `list_reminders`, the Commitments
  panel, JARVIS's verified-state block, the Morning Brief, project briefing/Pulse, register badges
  and the onboarding toasts use the same projection.
- A manual pause now stops the semantic event layer; resume restarts it. An automatic pause keeps
  event triggers registered deliberately.
- No scheduler, executor, approval path, cloud egress, register-write authority or schema
  migration was added. No autonomous execution was enabled.

Evidence: `docs/acceptance-evidence/2026-11-04-p1-03-commitment-truthfulness/REPORT.md` and
`docs/acceptance-evidence/2026-11-04-p1-03-native/REPORT.md`.
`tsc` 0; focused suites green; changed-file ESLint 0 errors. **Native WebView2 acceptance PASSED
81/81** on the unbundled changed-source build (SHA-256
`A492A944C3240B1E56C6110F9193AE093200611C74B2A904F0F951F4BF94E1D0`), against an isolated data root
and a deterministic localhost provider. That run corrected five further presentation defects: the
onboarding "Monitor selected" outcome for a Frozen project (previously "Atlas is now monitoring"),
the unrecognised-lifecycle label, a trimmable JARVIS verified-state status, duplicate
Mission/Watch replies that said "Already monitoring/watching", and the onboarding card's "Already
monitoring" group/chip labels. No installer was built or executed and production was not modified.

**N-01 observation recorded, not changed:** the onboarding Mission-creation path
(`ipc.scheduledIntent.create`) is not lifecycle-gated, so a Mission row can be stored on a Frozen
project (the evaluator defers it and every surface says Saved). `project_create` also stores a raw
`lifecycle` value. Both belong to N-01 lifecycle authority. P1-03 remains a truthfulness correction,
not an authority change. The release baseline still needs the version bump/provenance correction
recorded above.

---

## N-01 addendum — lifecycle write authority (2026-11-05, uncommitted)

The N-01 observation in the P1-03 section is now CORRECTED at the persistence boundary:

- `startRfiResolutionMonitoring` / `startDeliverableIssuanceMonitoring` reuse
  `blockMutationForProjectId` before `ipc.scheduledIntent.create`, and the Rust command itself
  refuses a project-bound Mission/event Watch on a non-manageable project before the INSERT.
- `project_create` accepts only `active|frozen|closed` (missing/empty = active) and refuses an
  invalid value instead of storing it.
- `update_project` / `update_project_profile` now earn the bounded UPDATE-only `project` chat grant
  they were missing, and the container target is checked against the app-established binding for
  both chat and trusted non-chat origins. A frozen page no longer denies an explicitly named
  ACTIVE target; a model-supplied id without user authority is still refused.

Full record: `docs/acceptance-evidence/2026-11-05-n01-lifecycle-write-authority/REPORT.md`.
This does not change the release baseline/version correction recorded above: production remains
v3.79.38-rc.1 and no installer, installation, push or production-data write was performed.
### Second-context review closure (2026-11-05)

The N-01 correction above was independently re-driven and one further defect was found and fixed: the
native lifecycle check and the Mission INSERT were separate acquisitions, so a concurrent freeze could
interleave (see `docs/ATLAS_RUNTIME_CURRENT_STATE.md` N-01 §"Second-context review"). They now run in
one `BEGIN IMMEDIATE` transaction with a deterministic regression test. Native N-01 33/33, lifecycle
UI all pass, P1-03 83/83, Rust 754/0. This is still not an independent certification, and it does not
change the release baseline: production remains v3.79.38-rc.1 and no installer, installation, push or
production-data write was performed.## P1-04 addendum - release provenance and version identity (2026-11-05)

P1-04 is **CLOSED LOCALLY** for the provenance contract and version identity.
This does not change the release verdict: the Windows release is still NOT
release-ready. Production remains `v3.79.38-rc.1`; no installer, installation,
push or production write was performed.

- All five version owners now declare **`3.79.39-rc.1`**. Declared owners are
  `package.json`, `src-tauri/Cargo.toml` and `src-tauri/tauri.conf.json`; both
  lockfiles are derived and checked.
- `scripts/version-consistency.cjs` is the ONE guard, wired into
  `npm run version:check`, `build.ps1` and `versionConsistency.test.ts`.
- `scripts/release-provenance.mjs record|verify` records the source snapshot
  (branch/HEAD/tree, `worktreeClean` and `buildInputsClean` separately), the
  toolchain, the build command, artifact bytes/SHA-256, embedded
  FileVersion/ProductVersion, icon pixel comparison, schema version and
  acceptance evidence. A dirty build input is recorded as dirty.
- Unbundled baseline from committed HEAD `1851469` / tree `e448244`:
  28,498,954 bytes, SHA-256
  `BA2A33675CF8475FF49DF8D94B568007DBD31232422B09046166292A542C1213`,
  FileVersion/ProductVersion `3.79.39-rc.1`, schema 44, icon matches the
  approved `icon.ico`. No NSIS installer exists.
- The installed rc.1's origin remains **best-supported (`6bc537d` /
  `5d5c57b`), not proven**; the historical archive was not rewritten.
- Part B: the stale startup-smoke assertion now expects the approved
  "Already saved" copy (native smoke PASS), and the Atlas sidebar owns
  `id="ai-assistant-panel"` matching the header's `aria-controls`
  (native header/sidebar 17/17 PASS).

Contract: `docs/RELEASE_PROVENANCE_CONTRACT.md`. Evidence:
`docs/acceptance-evidence/2026-11-05-p1-04-release-provenance/REPORT.md`.
The outstanding release gates in the main body are unchanged and still block
the next NSIS build.

---

## Post-assessment correction — P2-19 document deletion (2026-11-05, uncommitted)

The **P2-19 / A2-F7** retention finding in the full-system audit is corrected in the
development tree; this readiness assessment's RAG row is updated above, and the release gates
in §6.2 are **not** cleared by it.

- One transactional purge removes the document, its `document_embeddings` and `ref_trees`, and
  (when not shared) the asset and its FK cascade; app-owned files are removed after commit,
  never external originals or `artifact_publications` files.
- Retrieval revalidates the owning document at the end; the image inventory and re-analysis
  fail closed on an asset with no document; the renderer's live index is cleared by the same
  UI path, `delete_notebook` and `undo_last`.
- Native: `.e2e-tauri/document-deletion-lifecycle.mjs` **79/79** on an unbundled changed-source
  binary (28,555,700 bytes; SHA-256
  `C895C60CC842CCD00860F5BF1244ED24CAFFA9FCF17612885F1BC66E28D45AB9`) against an isolated
  data root; `lifecycle-ui.mjs` still passes. The full renderer suite is 9,219 passed / 1
  failed (the tracked historical U+000C markdown fixture); Rust 766 passed / 0 failed.
- Contract: `docs/DOCUMENT_LIFECYCLE_AND_DELETION.md`; evidence:
  `docs/acceptance-evidence/2026-11-05-document-deletion-lifecycle/`.
- **Still not done:** installer build/install/upgrade/rollback, live-provider RAG quality, a
  restore drill at HEAD, and destructive reclamation of pre-fix orphaned assets.

---

## Post-upgrade result (2026-11-05)

The owner authorised the local production upgrade. Installed **3.79.39-rc.1** (was 3.79.38-rc.1)
from HEAD `bf16752` / tree `173fb6f` with clean build inputs. Installer
`5B5C3C18…DEAFD7` (9,899,042 bytes, unsigned); payload `6960FE8B…D2DB2` (28,555,700 bytes);
installed exe `9DA1D3F3…DF1814` (the documented 3-byte NSIS marker). SQLite schema 44,
integrity ok, 0 FK violations, 81 tables, identical business counts; provider/settings preserved.
Full evidence: `docs/acceptance-evidence/2026-11-05-one-atlas-3.79.39-rc.1-production-upgrade/`.
The earlier assessment in this file is preserved as the record of its date; no separate Windows
profile exists in this environment, so installer placement was exercised on the authorised
machine after a verified full backup.

### Backup/restore recovery audit (2026-11-05)

The "restore drill at HEAD" gap above is now closed in isolation. Contract:
[`BACKUP_RESTORE_RECOVERY.md`](BACKUP_RESTORE_RECOVERY.md); evidence:
`docs/acceptance-evidence/2026-11-05-backup-restore-recovery/`.

- Baseline verified: HEAD `546af2120273ce7c85c187d94cffbbe7407fad2f`, installed and declared
  `3.79.39-rc.1`, schema 44. Production DB 57,737,216 bytes / SHA-256
  `6633671A...2848CA`; production root 1,815 files / 966,283,307 bytes, byte-identical after every
  native run.
- 81 vs 82 tables reconciled: 81 user tables + `sqlite_sequence`; identical inventory to the
  pre-upgrade backup; 76 dumped, 5 derived/transient excluded. The pre-upgrade backup copy
  (`BE432DF4...A05F`) and the live snapshot differ in exactly ONE table count:
  `ai_model_performance` 4,331 -> 4,332 (the local llama.cpp health probe); every business count
  and the settings row are identical.
- Consistent-snapshot drill: 8,467 rows, 0 rejected, 0 dangling, FK on, integrity ok; 378 managed
  files (164,397,114 bytes) restored and manifest-verified. Historical 2026-11-02 backup restores
  too (8,464 rows), reported as an unverified legacy companion rather than a failure.
- Native: 48/48 restored-data acceptance; 29/29 deletion-on-restored-data, and a fresh restore
  afterwards intentionally returns the deleted document with **0 vectors**.
- Corrections: restore now restores `foreign_keys` on every exit path (the audit's failure mode);
  DeepSeek is reported in `credentialsNeedReentry`; retrieval labels a keyword fallback as keyword,
  never semantic; a managed-file manifest makes completeness checkable.
- **Still not done:** installer build/install/upgrade/rollback of these source corrections (they are
  uncommitted and unbundled), live-provider RAG quality, and a rebuild of derived vectors (no
  reindex entry point exists). Production remains **3.79.39-rc.1**.

Verdict for this increment: `BACKUP/RESTORE RECOVERY ACCEPTED` in isolation, with the limitations
above. It is builder verification, not independent certification and not a new release.

## Addendum — 2026-11-05: ONE ATLAS new-project workflow

The recovery increment is committed locally (`b270aba`, tree `fbf1e468`). A separate uncommitted
layer now closes eight integration defects found by driving a brand-new project through the built
application: project creation from chat, `create_document` authority, clause-level write family for
"register the risk"/"record the decision", zero-padded Watch references, mixed-notebook retrieval,
match-centred retrieval evidence and an honest retrieval-method label. Native acceptance is
**62/62** on the review-corrected binary SHA-256 `0BC92897…AF1C` (unbundled, disposable data root): project, documents,
tasks with owners/dates, risk, decision note, project profile, a real searchable report, refusal
honesty, cross-project isolation, Watch/Mission saved with monitoring OFF, and restart recovery.
See [`ONE_ATLAS_NEW_PROJECT_WORKFLOW_ACCEPTANCE.md`](ONE_ATLAS_NEW_PROJECT_WORKFLOW_ACCEPTANCE.md).

The release baseline is unchanged: the source still declares **3.79.39-rc.1**, so a future
installer containing this code must receive a NEW unique version identity. Remaining gaps:
single-use grants mean one task per turn (a three-task plan used three turns), text documents have
no semantic index, decisions are notes, Atlas cannot upload/attach an existing notebook, and
formal publication is approval-gated and not exercised natively. Committed locally after adversarial review corrections; no installer,
installation, push or production-data write.

## Addendum — 2026-11-06 batch task planning (closed locally)

A bounded batch task capability is implemented and natively accepted on an unbundled build
(`C4FC0635…478C6`): `create_tasks` (one atomic transaction, one capped grant) and a reviewed task
plan applied once through the existing proposal/approval flow. The single-use grant system was not
made reusable. The approval turn is now durably persisted through the normal conversation path,
and replay identity is hardened (project scope, LIKE escaping, title match, batch-index ordering).
Native **76/76** (including durable approval, replay before/after a restart, partial success and
native concurrent idempotency); Rust `task_create_batch_tests` **12/12**; focused renderer batch
suites **48/48**; tsc 0; changed-file ESLint 0 errors. **No installer was built, nothing was
installed, and no version was bumped.** Production remains 3.79.39-rc.1. Evidence:
`docs/acceptance-evidence/2026-11-06-one-atlas-batch-task-planning/REPORT.md`.

## Addendum — 2026-11-06 text semantic retrieval (development tree, uncommitted)

Schema **v45** adds `document` assets so Markdown, TXT, DOCX, XLSX and structured text enter the
existing chunk/embedding pipeline. The migration rebuilds `assets` with rows, child FKs and indexes
preserved. Native acceptance on the unbundled build (SHA-256 `FA26BA4B…CABB`) proved five formats
each with a 768-d local `nomic-embed-text` vector, a cross-format contradiction, a spreadsheet
numeric answer, real semantic paraphrase hits, cross-notebook isolation, full deletion of
chunks/vectors/jobs, an evidence-grounded task plan (proposed without writes, applied once), and no restart resurrection: **111/111 assertions**. Rust **801 passed / 0
failed / 12 ignored**; renderer **9,337 passed / 1 failed / 25 skipped** (the pre-existing U+000C
historical audit Markdown); `tsc` 0; encoding/i18n 10/10. **No installer, install, version bump or
push.** Production and its SQLite schema remain untouched. Evidence:
`docs/acceptance-evidence/2026-11-06-text-semantic-retrieval/`.

## Addendum — 2026-11-06 live DeepSeek Atlas project acceptance (development tree, uncommitted)

Real OpenRouter `deepseek/deepseek-v4.1-flash-1017` executed the project workflow: **34/35 live
checks** and 16/16 provider requests in an isolated root; production and its schema remain
untouched. It retrieved the cross-format contradiction, proposed and then created exactly 8 tasks,
registered a risk, stored the profile, produced a status artifact, and refused unknown, frozen and
consent-denied writes; a restart preserved the 8 tasks. Two application defects were corrected
(Icelandic task-plan routing; proposal-set continuity hijacking unrelated writes) and are
uncommitted for review. The one failed check is the absence of a decision register. The live binary
is `6405EDDE…EA59`; the final lead-only refinement is unit-proven and needs a rebuild before an
installer. Full renderer **9,341 passed / 1 known historical failure / 25 skipped**; deterministic
batch **76/76**. Evidence: `docs/acceptance-evidence/2026-11-06-live-deepseek-project/`.
---

## 2026-11-06 addendum - live DeepSeek routing and decision capability verification

Part A (Icelandic task-plan routing, proposal-set continuity, multi-part project
creation and the "ekki skra neitt" no-write fence) is committed at `6c1c095` /
tree `b056b82`; its final unbundled binary is `9868CA54...9E8E` and the live
DeepSeek workflow passed 34/35, with only the pre-fix decision step failing.

Part B/C (decision-as-note connection, note content retrieval and project-scoped
note search, open-loop scope statement) is committed locally in the
decision-integration closeout. Final live DeepSeek: 42/42 assertions, 0 failures
on binary
`B37BB57E80E11B14BB5FC43934F14E792DC50124C4744CBC06D4917157B95373`
(3.79.39-rc.1, 28,682,295 bytes). The decision was recorded as a project note,
read back with search_notes, and included in the generated status report.

No installer, installation, push, tag or production write was made. The release
readiness verdict is unchanged; the installed application remains 3.79.39-rc.1.
Evidence: `docs/acceptance-evidence/2026-11-06-decision-open-issues/REPORT.md`.

## 2026-11-06 addendum - durable project intelligence (development tree, uncommitted)

Recorded decision notes now reach the deterministic project briefing and the artifact evidence
bundle, so a FRESH conversation can answer from durable records. A decision is still a project
note (no register, no schema change): title-marker classification only, ordinary notes counted and
not promoted, a failed note read is UNKNOWN, and note reads are project-scoped in SQL and again by
row. Pre-inference assistant state carries at most three recorded decision notes with distinct
`read` / `failed` / `not_scoped` states. The release verdict is unchanged, no installer/installation/
push/production write was made, and the source version remains `3.79.39-rc.1`. Evidence:
`docs/acceptance-evidence/2026-11-06-durable-project-intelligence/REPORT.md`.

## 2026-11-06 addendum - recorded decisions in weekly status and a durable report artifact

The existing weekly status generator now reads the same marked decision note through the existing
note command and the ONE classifier. Its prompt states that recorded decisions are already made,
not formal approvals; the dialog renders an app-owned Recorded Decisions section from the report
object in the screen, Copy and Print, so the model cannot add or replace one. A failed read is
`failed`, never "no decisions". The artifact path was already connected by the durable-intelligence
increment; a chat-created `weekly_report` revision now provably cites the decision note in its source
manifest. Native `one-atlas-weekly-decision-report.mjs` **22/22** on the changed-source binary. No
new report engine, table, schema, installer, installation, push or production write. The release
verdict and source version (`3.79.39-rc.1`) are unchanged. Evidence:
`docs/acceptance-evidence/2026-11-06-unified-project-reporting/REPORT.md`.

Closeout correction: Copy and Print now use `weeklyReportPresentation.ts` (the displayed sections
plus the live note read, never the model's raw markdown), the Print paragraph-filter defect is
fixed, and a failed register read is a named `sourceReadFailures` entry disclosed in the prompt and
the report. Guards: `weeklyReportPresentation.test.ts`, `weeklyStatusDialog.test.tsx`.

Durable weekly-report save (development tree, uncommitted): the reviewed report can be saved from
the existing Status Update dialog into the existing work-product domain through
`weeklyReportArtifact.ts` → `artifactService.create/revise`. The saved draft carries the reviewed
snapshot and a source manifest captured from the same read; a series is identified per project and
reporting period and enforced by `artifact_create` inside one `BEGIN IMMEDIATE` transaction; later
saves append immutable revisions; an identical retry is unchanged; save never publishes. The
project's own **Work Products** tab lists and reopens the artifact without a linked Notebook. Contract: `docs/DURABLE_WEEKLY_REPORT_WORKFLOW.md`. The release verdict and
installed version are unchanged; this is a new development increment awaiting independent review.

## 2026-11-06 — integrated release candidate `3.79.40-rc.1` (packaged, NOT installed)

The durable-report closeout and the schema-45 text-semantic index were consolidated into one
release candidate. Source/version identity moved together to `3.79.40-rc.1`; the NSIS installer is
archived at `release-archive/v3.79.40-rc.1/` (9,951,687 bytes, SHA-256
`C7DD3425A8F3FDFF9FA06A6A41B6CE40DCA2DCCCE802D389E13179FCE2432579`, FileVersion/ProductVersion
`3.79.40-rc.1`, **NotSigned, never executed**). Bundled executable SHA-256
`D9ED73854CBE3BEBA9FD80331DDEEAC243D123730BB435FB130912317D09EEFE`.

Real-database migration drill on a `VACUUM INTO` copy: schema 44 → 45, `integrity_check = ok`,
2 projects / 100 tasks / 39 notes / 124 documents / 110 assets / 371 chunks / 371 embeddings /
1,839 questions / 137 communications unchanged; asset indexes, `assets.type='document'`, FK
integrity and a idempotent second boot verified. Production was NOT migrated and remains schema 44,
DB SHA-256 `6633671ABF4EA87704877D1895866115E4BA52ADF2A40EF32B7DB1440B2848CA`.

Native on the final binary: new-project workflow **62/62**, durable weekly report **30/30**
(including a project with no Notebook), batch tasks **76/76**, briefing **39/39**, weekly decision
report **22/22**, document/RAG lifecycle **111/111**, lifecycle UI all checks, smoke PASS, cloud
consent modes **45/45**, cloud fixture acceptance **34/34**. Full renderer **9,415 passed / 1
pre-existing U+000C evidence failure / 25 skipped**; Rust **806 passed / 0 failed / 13 ignored**;
tsc 0; changed-file ESLint 0 errors. No new live provider call was made; prior live DeepSeek
evidence on earlier snapshots is cited separately.

**Verdict: `ONE ATLAS RELEASE CANDIDATE READY` — installer execution gate NOT RUN** (no disposable
Windows environment; installing over production is forbidden). Production remains `3.79.39-rc.1`
until an explicit upgrade decision. Evidence:
`docs/acceptance-evidence/2026-11-06-one-atlas-3.79.40-rc.1/`.
