# Build Status — Gunnars Notebook

> **Trimmed 2026-11-18.** Kept: the newest release records (3.79.27 and later). Removed: the
> v3.12-v3.70.1 release diary (June-September 2026). Recover it with
> `git show 11bbece:docs/BUILD_STATUS.md`. Keep new entries short and newest first; current state goes in
> `docs/APP_STATUS.md`, and detail and evidence go in `docs/acceptance-evidence/`.


> **2026-11-12 — 3.79.52-rc.1 proposal audit and selective review (previous release; superseded
> by 3.79.53-rc.1 on 2026-11-16).**
> Installed production at that time was **3.79.52-rc.1** (now superseded). It preserves the
> 3.79.50/3.79.51 workflow and
> adds the owner-required audit and selective review: **34 of the audited 55 proposals are
> justified; 21 are removed** as duplicates, stale, non-actions or already-satisfied requests.
> Project Intelligence supports per-proposal Approve / Defer / Reject and group Approve-all /
> Defer-all / Reject-all, with source evidence, a possible existing record, a similar pending
> proposal and any later thread reply; analysis is thread-aware (`earlier`/`later`). Selective
> review is **42/42** native on the audited 55 (34 applied, 21 denied, 26 tasks + 8 risks read back,
> production DB byte-identical); the complete live DeepSeek Direct workflow is **34/34** (144/144
> G9 messages, 46 proposals preserved for owner review). Full renderer **9,859 passed / 25 skipped /
> 0 failed**; `tsc` 0; Rust proposal suite **10/10**. Executable SHA-256
> `0F944BFF24F70762638C45D1B915E568E990C37409753EBE3B40A4C40CA2439B`; installer SHA-256
> `C8E6708B1BE9EA2F05A5B14F4B10C78CA1C29CBB16CC21DD60C2BD574360B499`; installed 2026-11-12.
> Contract: [`ONE_ATLAS_EMAIL_PROJECT_WORKFLOW.md`](ONE_ATLAS_EMAIL_PROJECT_WORKFLOW.md); evidence:
> [`acceptance-evidence/2026-11-12-email-project-workflow/REPORT-3.79.52.md`](acceptance-evidence/2026-11-12-email-project-workflow/REPORT-3.79.52.md).

> **2026-11-16 — installed production is 3.79.53-rc.1 (schema 45), per-user, no elevation.** It
> contains the Outlook session gate (`80f446d`) and the version identity. Verified pre-upgrade
> backup: `C:\Users\goe\GunnarsNotebook-Backups\pre-3.79.53-rc.1-20261116-015814` (all checks
> true; DB 68,898,816 bytes SHA-256 `5412523F…FE5BDD`; schema 45, integrity ok, 0 FK violations).
> Installed-binary verification on isolated data: worker self-tests **ALL PASSED**
> (PDF/DOCX/XLSX/PPTX/image); launch smoke **8/8**; Notebook + route **6/6**; Outlook gate
> **13/13**; selective review **42/42**; live DeepSeek email → project workflow **34/34**.
> Production DB, managed files, salt and settings remained byte-identical; no automatic ingestion
> or approval occurred. Installed executable 29,112,812 bytes SHA-256 `7664B96A…89D0`
> (FileVersion/ProductVersion `3.79.53-rc.1`; normalised to `3175EF64…A680B` by the documented
> 3-byte NSIS marker); packaged worker 8,686,344 bytes SHA-256 `32104012…037AE`; installer SHA-256
> `3A4A1CDD99CA3570CA8BC346E45DA8CB62E6B8C8DE367BFD68C41009C063F6BF`. Owner first launch and
> live UAT remain pending. Evidence:
> [`acceptance-evidence/2026-11-16-one-atlas-3.79.53-rc.1-install/REPORT.md`](acceptance-evidence/2026-11-16-one-atlas-3.79.53-rc.1-install/REPORT.md);
> pre-install evidence
> [`acceptance-evidence/2026-11-16-outlook-gate/REPORT.md`](acceptance-evidence/2026-11-16-outlook-gate/REPORT.md).

> **v3.79.37 RELEASE CANDIDATE PREPARATION — IN PROGRESS (2026-10-25). Installed production
> remains v3.79.36.** An isolated, unbundled v3.79.37 executable is the only artifact prepared;
> **no NSIS installer was built or run, no installation/upgrade occurred and installed production
> was not launched.** Offline JARVIS native synthetic acceptance **PASS** (the closeout supersedes
> the preserved CONDITIONAL report) and the post-acceptance pause/recovery delta **PASS** (45/45);
> the independent release preflight is **PASS for preparation only**. The latent full-message
> JARVIS tool-authority MEDIUM is fixed and pinned by
> `jarvisFullMessageToolAuthority.test.ts`. Local prerequisites are advisory only (no RAM
> threshold, no forced disable). Installer construction, installation and first launch remain a
> separate authorisation.
> Record: [`V3_79_37_RELEASE_CANDIDATE_PREPARATION.md`](V3_79_37_RELEASE_CANDIDATE_PREPARATION.md).

> **INSTALLED RELEASE: v3.79.36 — Phase C M0 Playbook automatic-execution safety hotfix —
> installed and first-launched, FIRST LAUNCH PASS (2026-10-23).**
> Installed executable 27,451,415 bytes, SHA-256
> `49A48593541869C181A6358ECB1A4CD845859ABF5D0E08F9C4D96BFE1541410F`,
> FileVersion/ProductVersion 3.79.36; NSIS installer 9,386,190 bytes, SHA-256 `4E17569D…`. The
> release adds ONE fail-closed automatic-execution gate sharing `decideAutonomyStart` and covering
> the scheduler, timer, event and **threshold** paths plus the `executePlaybook` / `executeStep` /
> `executeToolCall` boundaries, propagates the loop's cancellation token, adds `'playbook'` to the
> human-approval origins, makes Playbook tool writes bound/one-shot with verified continuation,
> refuses scaffold steps before writes, refuses automatic `brief_update`, fails a run that hits the
> step cap instead of reporting completion, refuses a stale Playbook card at the execution boundary,
> fixes CatchUp to resume the verified pending step, discards `playbook:`-tagged cards on restart,
> statically imports the built-ins (the packaged page now lists `7 of 7`), and keeps
> `AUTOMATIC_PLAYBOOK_EXECUTION_QUARANTINED = true`.
> Unit/static PASS: tsc 0, full suite 7,294 passed / 22 skipped / 0 failed (421 files), ESLint 0 errors
> (dedicated `playbookQuarantine` 31, `playbookApproval` 7, `playbookResume` 16, `autonomySafety` 17).
> Native PASS on the rebuilt binary: smoke, `atlas-autonomy-safety` 26/26, `atlas-jarvis-phase-b`
> all checks, `atlas-playbook-approval` 17/17.
> First launch: schema 42 unchanged, 78 of 81 tables byte-identical, every business register
> unchanged, Settings and autonomy permissions unchanged, proactive monitoring OFF, all Playbooks
> `Never run`, no Playbook execution or tool write, no approval raised, one read-only Atlas turn
> (`OK`, DeepSeek Direct). Not pushed. Evidence:
> [`ATLAS_3_79_36_PLAYBOOK_SAFETY_HOTFIX.md`](ATLAS_3_79_36_PLAYBOOK_SAFETY_HOTFIX.md),
> [`GUNNARS_NOTEBOOK_V3_79_36_FIRST_LAUNCH.md`](GUNNARS_NOTEBOOK_V3_79_36_FIRST_LAUNCH.md).
>
> **Documentation/benchmark-tooling correction (2026-10-24, no app build):** offline-JARVIS
> benchmark integrity. A parser-independent audit records 14 raw write proposals, 7 executable calls,
> 0 applied writes, 11 completion-claim responses and **5 false-completion responses** for the
> rejected Qwen3.5-9B. A separate strict scorer (`score-v2.mjs`) reports 28/35 (80.0%) for the 9B and
> 28/35 for the 4B, versus frozen v1 29/35 each; historical score files and the corpus are unchanged.
> Gemma 4's isolated runtime plan requires the complete b11059 Windows CPU archive, loaded-module
> validation and a 19.5 GiB pre-load gate at 16k. The isolated b11059 runtime IS prepared and
> dependency-verified (build 11059, commit `9a9f939b8`; no model loaded); the Gemma weights are NOT
> downloaded, the memory gate fails, and offline JARVIS workers were unimplemented at the time of
> that benchmark; v3.79.36 is unchanged. Evidence: `ATLAS_B11059_RUNTIME_PREPARATION.md`.
>
> **DEVELOPMENT WORKING TREE (2026-10-24) — Offline JARVIS read-only transport foundation —
> IMPLEMENTED AND TESTED, NOT INSTALLED, NOT PUSHED.** New `src/renderer/lib/jarvis/transport.ts`
> (bounded `cloud | local` seam, no fallback), `src-tauri/src/commands/jarvis_local.rs`
> (`jarvis_local_worker_status` / `jarvis_local_worker_chat`; loopback-only, model/build identity
> verified, no cloud/Ollama fallback, bounded timeout), and
> `src/renderer/tests/jarvisLocalTransport.test.ts` (17 cases). Offline runs are explicit,
> sequential, plan zero actions, and use 3 calls / 16,000 tokens / 5×2,000-char sources. Cloud is
> the default and unchanged. No schema migration, installer, model download, credential operation
> or push. Installed v3.79.36 and rollback archives preserved. No live production-server
> acceptance in this pass. Contract:
> [`ATLAS_OFFLINE_JARVIS_TRANSPORT_FOUNDATION.md`](ATLAS_OFFLINE_JARVIS_TRANSPORT_FOUNDATION.md).
>
> **PREVIOUS INSTALLED RELEASE: v3.79.35 — JARVIS worker structured-output reliability — installed and
> first-launched, FIRST LAUNCH PASS (2026-10-23).**
> The structured-output correction over v3.79.34's supervised multi-worker engine: task-aware
> worker reasoning (pure extraction thinking-off where supported; analysis and parent synthesis
> unchanged), a 2,400-token visible JSON budget with the reasoning reserve on top, truncation
> classification (`finish_reason: "length"` / unclosed JSON), one bounded escalation retry with a
> compact instruction, and per-step `reasoningMode` / `reasoningTokens` / `parseFailures` /
> `truncatedAttempts` / `retries` recording. Installed through the accepted controlled current-user
> NSIS installation and launched once through the existing Start Menu shortcut at 10:36 local.
> Installed executable: 27,443,905 bytes, SHA-256
> `1C732B777CF8B615C860344D856A33E9B939155F4156553B6918801CB99A6F50`,
> FileVersion/ProductVersion 3.79.35. Schema v42 before and after; no migration; every
> project/register/document/Work Product count unchanged; settings unchanged; proactive monitoring
> OFF; no workflow started. The archived standalone binary (SHA-256
> `06F8D4E144C8FDBE44950C9657DA0BEFCE972497B658F2D6D09EFA1C51FBD4FA`) differs only at the
> three-byte Tauri bundle marker. See
> [`GUNNARS_NOTEBOOK_V3_79_35_FIRST_LAUNCH.md`](GUNNARS_NOTEBOOK_V3_79_35_FIRST_LAUNCH.md) and
> [`release-archive/v3.79.35/ACCEPTANCE.md`](../release-archive/v3.79.35/ACCEPTANCE.md).
>
> **FINAL CANDIDATE ACCEPTANCE (reused at first launch, not re-run): PASS** — native `smoke.mjs`
> and JARVIS phase-b A–N passed on the built binary; ONE isolated, read-only three-worker workflow
> on live DeepSeek Direct: 3/3 workers on `deepseek-flash`, peak 3 concurrent, 2.70× fair
> end-to-end, 4 requests, 0 retries, 0 truncated attempts, 0 parse failures, 15/15 ground truth,
> 2/2 contradictions, 4/4 follow-up actions, 6/6 synthesis coverage, estimated **$0.008300**, no
> production writes. Evidence:
> [`ATLAS_JARVIS_LIVE_DEEPSEEK_ACCEPTANCE.md`](ATLAS_JARVIS_LIVE_DEEPSEEK_ACCEPTANCE.md),
> [`.e2e-tauri/atlas-jarvis-live-deepseek-report.json`](../.e2e-tauri/atlas-jarvis-live-deepseek-report.json).
>
> **PREVIOUS INSTALLED RELEASE: v3.79.34 — JARVIS Phase B — installed and first-launched
> (2026-10-22), superseded by v3.79.35.** Its post-install live acceptance (3/3 workers,
> 2.496× fair end-to-end, 5 requests, estimated $0.01661, one bounded retry) remains historical
> evidence. Record retained below and in
> [`release-archive/v3.79.34/ACCEPTANCE.md`](../release-archive/v3.79.34/ACCEPTANCE.md).
>
> **PREVIOUS INSTALLED RELEASE: v3.79.33 corrective — installed and first-launched
> (2026-10-22, 17:32 local), superseded by v3.79.34.** Its record is retained below
> and in [`release-archive/v3.79.33/RELEASE_MANIFEST.md`](../release-archive/v3.79.33/RELEASE_MANIFEST.md).
>
> This file is a historical build changelog plus the installed-release record.
> Newest Git tags are **v3.79.22** (`620324b`), **v3.79.21** (`9019cd3`) and
> **v3.79.20** (`71e1b77`); v3.79.23–v3.79.35 are untagged builds. **v3.79.20**
> remains the last full independently certified RC
> ([`ATLAS_3_79_20_RC_CERTIFICATION.md`](ATLAS_3_79_20_RC_CERTIFICATION.md));
> **v3.79.35 is the installed release**, verified by build gates, native
> acceptance and the accepted first launch — not relabelled as an independently
> certified release.

**Build Date:** 2026-10-23
**Version:** 3.79.35
**Build Type:** Tauri GNU (x86_64-pc-windows-gnu)
**Schema:** unchanged (v42; no migration)

---

## v3.79.34 first launch — PASS (2026-10-22, 21:45 local)

One normal launch through the existing Start Menu shortcut
(`%APPDATA%\Microsoft\Windows\Start Menu\Programs\Gunnars Notebook.lnk` →
`%LOCALAPPDATA%\Gunnars Notebook\gunnars-notebook.exe`). No test writes, no
provider or permission changes, no DPAPI/`.encryption_salt` access, no benchmark,
no workflow started.

| Check | Observed |
|---|---|
| Running version | Boot log `Version: 3.79.34`; exe `FileVersion` / `ProductVersion` 3.79.34; registry `DisplayVersion` 3.79.34 |
| Installed hash | 27,443,932 bytes · SHA-256 `2B929C5B1B24DF034F42F6D16C42F78CDF60DF3541ED41585922F20B8A0920CC` |
| Provenance | Installed bytes equal the archived standalone binary except exactly 3 bytes at offset 19,476,557–59 (`__TAURI_BUNDLE_TYPE_VAR_NSS` vs `…_UNK`); archived installer SHA-256 `ABD1BCF2…C9316CB` |
| Pages loaded | Dashboard, Projects (2: 1 active, 1 frozen), Tasks (34 of 100 shown; 66 parked items set aside), Notebook (6 notebooks, 124 documents, Notebook Chat / Notebook Atlas), Work Products (`Vinnslur`, empty), Global Atlas, Settings, Automations (quarantine notice; 0 of 0), RFI Log (36 RFIs) |
| Data integrity | Schema **v42** before and after; `quick_check=ok`; `foreign_key_check` empty; 82 tables (incl. `sqlite_sequence`). Projects 2 · tasks 100 · notes 39 · events 11 · RFIs 36 · change orders 12 · transmittals 4 · risks 15 · contacts 21 · coordination milestones 14 · knowledge bases 6 · documents 124 · communications 137 · proposals 17 · open loops 7 · memory 3 · activity 71 · app_state 9 · settings 1 — all unchanged |
| Settings | Row unchanged (`updated_at` 2026-10-22 01:01:54); AI provider `openrouter`, cloud provider `deepseek`, model `deepseek-flash` |
| DeepSeek Direct | Configured and available; Settings capability card “Tenging í lagi — verkfærakall staðfest”; health probe at 21:46:29 succeeded (6 tokens, $0) |
| Proactive state | Persisted master switch **OFF** (`autonomousAgentEnabled = false`); inbox/calendar watcher flags unchanged (ON) but not polled because the loop is disabled; Dashboard reports stopped/inactive |
| JARVIS | Present in the installed build (bundled runtime, module identity); no run exists (`gunnars_notebook_jarvis_runs` absent), so the panel correctly renders nothing. Native Phase B acceptance on the same build: **39/39**. No workflow started |
| Approvals / controls | Existing ApprovalCard, workflow controls and status displays load; `agent_approvals = 0`; no pending card |
| Background activity | No new `agent_action_log`, `atlas_activity`, `communications`, proposal or register rows. Only three expected `$0` status-dot health probes (local qwen 21:45:30, DeepSeek 21:46:29, OpenRouter/Gemini 21:47:43) |
| Playbooks | Automatic execution quarantined; 0 playbooks and 0 rules executed |
| Log | Boot session contains no error, warning, fatal or migration line; in-app log filtered to errors shows none |

Non-blocking observations: the existing Morning Brief card renders stored briefing
state older than this launch and displays its stored Markdown literally (`##`,
`**`), a pre-existing rendering issue also observed in the v3.79.33 acceptance;
stored Atlas conversation history is displayed as before. Neither created a row.

## v3.79.33 first launch — PASS (2026-10-22, 17:32 local) — previous installed release

One normal launch through the existing Start Menu shortcut
(`%APPDATA%\Microsoft\Windows\Start Menu\Programs\Gunnars Notebook.lnk` →
`%LOCALAPPDATA%\Gunnars Notebook\gunnars-notebook.exe`). No test writes, no
provider or permission changes, no DPAPI/`.encryption_salt` access, no benchmark
or full regression suite.

| Check | Observed |
|---|---|
| Running version | Boot log `Version: 3.79.33`; exe `FileVersion` / `ProductVersion` 3.79.33 |
| Installed hash | 27,426,101 bytes · SHA-256 `36ABF5E45980281F6EC75272B6EADFEE36ECDE8971020CDDDF3ACF01F17A7035` |
| Provenance | Installed bytes equal the archived standalone binary except exactly 3 bytes at offset 19,459,661–63 (`__TAURI_BUNDLE_TYPE_VAR_NSS` vs `…_UNK`); archived installer SHA-256 `771A13A9…DF55A641` |
| Pages loaded | Dashboard, Projects, Tasks (34 of 100 shown; 66 frozen/closed items set aside), Notebook (linked notebook, documents, Notebook Chat), Global Atlas panel, Settings |
| Data integrity | Schema **v42** before and after; 82 tables (incl. `sqlite_sequence`). Projects 2 · tasks 100 · RFIs 36 · change orders 12 · risks 15 · transmittals 4 · contacts 21 · knowledge bases 6 · documents 124 · assets 110 · notes 39 · events 11 · communications 137 · proposals 17 · open loops 7 — all unchanged |
| Settings | Row unchanged (`updated_at` 2026-10-22 01:01:54); AI provider `openrouter`, cloud provider `deepseek`, model `deepseek-flash` |
| DeepSeek Direct | Configured and available; Settings connection “Svarar”; health check at 17:33:04 succeeded; Atlas panel reports `CLOUD AI LIVE` / `DEEPSEEK DIRECT` |
| Proactive state | Persisted choice: autonomous **off**, inbox watch **on**, calendar watch **on**, trust `supervised`. The durable `gunnars_notebook_autonomy_permissions` record was created with exactly those values. Settings shows Off/On/On; the Dashboard shows Stopped/Inactive and 0 monitored |
| Pause controls | Implemented and verified natively (18/18) on an isolated database. In the installed OFF state the Dashboard correctly offers Enable only; no pause was exercised on production |
| Background activity | No new `agent_action_log`, `atlas_activity`, `communications` or register rows. Only the expected status-dot health checks during the verification window (+4 `ai_model_performance`: 2 local, 1 DeepSeek, 1 OpenRouter) and two durable-state adoptions (`app_state` 7 → 9). Automations reports automatic Playbook execution quarantined; 0 playbooks and 0 rules |
| Log | Boot session contains no error, warning or fatal lines. `AI status: some systems offline` appeared briefly during warm-up and resolved to `all systems online` |

Non-blocking observations: the Morning Brief card renders stored Markdown as
literal text (`##`, `**`), and restored Atlas conversation messages with no
stored timestamp display the session time. Neither changed data; database
evidence confirms no new actions.

## v3.79.33 corrective — verified auto-pause, fail-closed defaults, documentation truth

The first v3.79.33 installer failed preflight. The Settings copy promised an
automatic pause during interactive Atlas work; `AutonomousAgent` waited for
`ai:action_taken`, which no production code emitted. `pause()` also had one
boolean and always scheduled an auto-resume, so a manual Dashboard Pause would
have been silently undone.

### What changed

- `lib/atlasInteractionSignal.ts` emits `atlas:interactive_activity` from a
  runtime-allowlisted operator surface only (`global_chat`, `notebook_chat`).
- `ChatInterface.handleSend` and `EnhancedChatPanel.sendMessage` signal at turn
  START, before any model call or document load. Background Atlas messages,
  Telegram, the loop and the Rust tool bridge do not.
- `AutonomousAgent` records `pauseReason: manual | automatic`. Automatic pause
  cancels with `auto-pause`; repeated turns extend the inactivity window; manual
  Pause clears the timer and is never downgraded or auto-resumed.
- `resume('automatic')` re-checks `decideAutonomyStart()`; if monitoring is no
  longer explicitly enabled it stops instead of restarting.
- `getRuntimeStatus()` reports `disabled | stopped | running | auto-paused |
  manual-paused | cancelling`; the Dashboard shows the reason and native
  attributes.
- Settings copy corrected in English and Icelandic.

### Gates (corrective build)

- `npx tsc --noEmit` → 0 errors.
- Unit suite: **7,195 passed / 22 skipped (7,217 tests, 415 files)**.
- Rust: **548 passed / 0 failed / 10 ignored** (`--skip export_bindings
  --test-threads=1`).
- Focused unit: `atlasAutoPause.test.ts` 10/10; related autonomy/settings/i18n/
  encoding guards 57/57.
- Native on the corrected binary: `.e2e-tauri/atlas-auto-pause.mjs`
  **18/18** (Global + Notebook pause, both auto-resumes, manual priority, OFF),
  `.e2e-tauri/atlas-autonomy-safety.mjs` **25/25**, and the full smoke suite
  passed (including the opt-in Mission-evaluation window the harness now opens
  through the real Dashboard switch).
- GNU x86_64 executable and NSIS installer rebuilt after the change; the old
  v3.79.33 hashes are superseded and the corrected hashes are recorded in
  `release-archive/v3.79.33/RELEASE_MANIFEST.md`.

## v3.79.32 — document work uses the document reasoning band

Commit `df07ea2`. Document creation/editing turns select the higher reasoning
band while ordinary conversation and register reads stay on the cheaper band.
No schema or provider change.

## v3.79.31 — DeepSeek Direct: native tools, adaptive reasoning, live catalogue metadata

### What was already there

DeepSeek was a first-class provider with encrypted credentials, the shared
OpenAI-compatible transport, tiered cost accounting, the Settings test and the
one Atlas executor/authority/approval stack.

### What 3.79.31 fixed

- **Model discovery.** `parseDeepSeekCatalog` now reads the live `/models`
  name, context, max output, modalities and `effort` levels, and a live row is
  `provider` provenance. The Settings card no longer tells the user a present
  model is "not in the live catalogue"; a transient failure keeps the two
  documented ids selectable.
- **Native tools.** DeepSeek's documented function calling is in the verified
  metadata map, so the route advertises **81 native schemas** instead of falling
  back to the textual protocol.
- **Reasoning.** `thinking: { type }` + `reasoning_effort: low|high|max` are
  mapped from the ONE policy; `none`/no policy sends `thinking: disabled` with
  no effort. `reasoning_content` is carried on the assistant tool-call message
  of a native continuation, as the API requires when `tools` is present.
- **Auto reasoning.** For a route with `none` + thinking levels, Auto follows
  the task band: conversation/read stay non-thinking, tool work/edits use
  `low`, document creation uses `high` (never `max` without a ceiling).
- **Budget.** Direct is `shared_completion`; the DeepSeek reserve is larger
  (low 1,024 · high 4,096 · max 8,192) because its structured-create reasoning
  is longer than OpenRouter's at the same word.
- **Pricing.** V4 Pro rates were added and `costForUsage` selects by model;
  documented rates say so instead of "the provider published no usable pricing".
- **Identity.** The capability runner records provider fields on conversation
  and follow-up cases too; a run-level identity is `verified` only when every
  reported leg agrees.
- **Cancellation.** `AbortSignal` is plumbed through the OpenAI-compatible
  transport and the chat call sites.

### Live acceptance (release binary, isolated DB)

Three passes × 13 requests on `deepseek-flash` (`https://api.deepseek.com`):

| Pass | Dimensions | Requests | Input / output | Cost | Wall clock | Reasoning |
|---|---|---:|---:|---:|---:|---|
| Auto | **6/6** | 13 | 259,080 / 7,972 | $0.0559 | 61.6 s | conversation 0 chars; structured legs 106–8,425 |
| Explicit none | **6/6** | 13 | 258,477 / 4,098 | $0.0510 | 36.5 s | **0 chars on every leg** |
| Pinned high | **6/6** | 13 | 262,341 / 8,102 | $0.0572 | 60.6 s | 9,367 chars |

Provider identity **verified** on all runs; route **supported**; no project or
register row written. The configured credential was copied as ciphertext into a
fresh synthetic DB and decrypted by the app; the harness never read, copied,
inspected or hashed `.encryption_salt`.

**Direct vs OpenRouter DeepSeek 1017 (3.79.28):** OpenRouter 6/6, 18 requests,
271,354 / 7,450 tokens, **$0.02255**, identity unverified; Direct 6/6, 13
requests, 259,080 / 7,972, **$0.0559**, identity verified. Direct is cheaper in
requests and verified in identity but ~2.5× the list-price cost.

### Regression evidence

TypeScript 0 · unit **7,161 passed / 22 skipped** · Rust **548 passed / 0
failed / 10 ignored** · ESLint **0 errors** · `lint:ps1` **19 clean** · native
smoke **passed**. Gemini/OpenRouter transports were not modified and were not
re-run live in this build; their transport/reasoning unit tests pass.

### Artifacts

| Artifact | Size | SHA-256 |
|---|---:|---|
| `gunnars-notebook.exe` | 27,424,389 | `3A809BBD8FD599A1568A4747037C76F31EF1E964149F9C435D757A234781839A` |
| `Gunnars Notebook_3.79.31_x64-setup.exe` | 9,355,439 | `8727EA3D8FEA26A73FB9B67DA160CFE3792A77AAC94FD2DF7B157598F4367C7C` |

Installed v3.79.30 unchanged: 27,422,834 bytes, SHA-256
`6ACCD9B6D9C3C65DFD70B35079175485B40FBAB6DCE4C364A33CC9BE64F09A50`.
**Not installed**; installation requires separate approval.

Detailed report:
[`ATLAS_3_79_31_DEEPSEEK_DIRECT_ACCEPTANCE.md`](ATLAS_3_79_31_DEEPSEEK_DIRECT_ACCEPTANCE.md).

### Known limitation

DeepSeek Direct can occasionally end a long document-create turn with an empty
response after reasoning. The task-band Auto default and larger reserve passed
2/2 subsequent Auto runs and the final high pass, but the model can still stop
without a call. Production surfaces the empty answer; a configured fallback
provider answers, and the user can retry. Direct is not certified for unattended
document creation without a fallback provider.

---

## v3.79.29 — DeepSeek V4.1 Flash 1017 document-edit compatibility

### Root cause

The document-edit compatibility probe built its tool subset with
`caseToolSelection(user)` and no `documentTurn`, so production's
`selectTurnTools` classified the turn as ordinary conversation and **omitted
`edit_artifact`** (9 tools, no edit tool) while instructing the model to call it.
The runner then judged a tool-only reply (`content: ""`,
`finish_reason: tool_calls`) by text alone and recorded it as `empty_response`.
DeepSeek behaved correctly with the tools it was given; Gemini passed the
defective probe by calling an unadvertised tool.

### Change

- `caseToolSelection(user, documentTurn = false)` forwards the flag;
  `selectDocumentTools` passes `true` for document probes. The edit cases now
  advertise **11 native schemas including `edit_artifact`**.
- `classifyMissingCall(completion, calls)` treats any actual tool call as a call,
  never as an empty response. Only no text **and** no call is empty.
- Provider identity: `reportedModel` / `generationId` captured on OpenRouter chat
  and stream, Gemini Direct (`modelVersion` / `responseId`) and the shared
  OpenAI-compatible core (`model` / `id`). An omitted model stays absent; the
  requested model is never substituted. The record discloses `verified`,
  `unverified` or `mismatch`.
- OpenRouter attribution: `HTTP-Referer`, `X-OpenRouter-Title` and the older
  `X-Title` alias on both renderer generation paths and the Rust client;
  `Authorization` and request bodies unchanged.
- Capability test version 9. A test-only narrow seam enforces an exact case set,
  a hard provider-call cap and identity/authorization aborts; IPC key arguments
  are redacted in logs.

### Evidence

- **Narrow DeepSeek 1017**, release binary: `edit-paragraph` and `edit-checklist`
  both passed, native `edit_artifact`, exact read-back, **identity verified** for
  both, generation ids recorded, 2 provider requests, reported cost **$0.00259**.
- **Full DeepSeek 1017**: all six dimensions verified; both edit cases remain
  provider-verified; aggregate `unverified` is disclosed for the conversation and
  follow-up probe records that carry no per-case identity. No mismatch; only
  DeepSeek is reported. 19 requests, reported cost **$0.02232**.
- **Full Gemini 3.1 Flash-Lite regression**: all six dimensions verified, only
  Gemini reported, no mismatch. 12 requests, reported cost **$0.04863**.
- No project/register row was written; the probes are synthetic and in-memory.
  The operator's original provider/model was restored through Settings.

### Artifacts

| Artifact | Size | SHA-256 |
|---|---:|---|
| `gunnars-notebook.exe` | 27,413,703 | `E635E93128F39FD457579E416310AE33EAB11F485931B3504F5C54B64021CB80` |
| `Gunnars Notebook_3.79.29_x64-setup.exe` | 9,343,186 | `041944E6A41FEFA2221866022A5D4C67045DF7EEDF59D1DE9363D3019D90252B` |

Installed Personal Pilot unchanged: 27,409,004 bytes, SHA-256
`C895945F01A033754C315887ED932038ED629B53EC18A57279EE4580F25603CC`.
**Not installed**; installation requires separate approval.

Full acceptance report:
[`ATLAS_3_79_29_DEEPSEEK_ACCEPTANCE.md`](ATLAS_3_79_29_DEEPSEEK_ACCEPTANCE.md).

---

## v3.79.28 — Work Product deletion

### Change

The `artifact_delete` command and `artifactService.remove()` existed since
3.69.0 but had **no UI caller**, so a Work Product could never be removed. This
release exposes deletion on the Work Product list and on the open document,
behind one title-naming `ConfirmDialog`:

- cancel performs no mutation;
- confirm deletes exactly the targeted artifact, cascading its revisions and
  publication records;
- rows affected is read: `0` is “already deleted / nothing was changed”, never a
  success, and Rust refuses a missing id before it counts rows;
- already-published project-library documents and their files are retained;
- deleting the open artifact closes the editor and clears the chat's surface
  context (`surfaceArtifactId` / `surfaceArtifactTitle`);
- the list is re-read after a failure as well as a success;
- a synchronous ref guard makes deletion single-flight under a rapid double
  activation;
- no `delete_artifact` tool exists and nothing artifact-related is in
  `AUTONOMOUS_TOOL_WHITELIST`: Atlas gains no deletion authority.

Two defects were found during this acceptance and fixed before the release build:
the double activation (two requests; the second contradicted the first success)
and the failed-delete path leaving a stale list row that could never be removed.

### Root-cause fixes made after the first native attempt

- **Double activation.** `deleteBusy` is a render behind, so two activations in
  one burst both saw the pending target and both called `artifact_delete`. A
  `deleteInFlightRef` is set synchronously before the first `await`; the second
  activation is a no-op.
- **Failure did not refresh.** The catch path only toasted. A row already deleted
  elsewhere made Rust refuse the id and the stale row remained on screen forever.
  The catch path now `await loadList()`s, so the screen matches what is stored.

### Native acceptance (built binary)

Harness: `.e2e-tauri/work-product-delete.mjs` — the established
tauri-driver → msedgedriver → WebView2 chain via `openTauriSession`, one
disposable `GUNNARS_DATA_DIR` under the system TEMP root, and a real process
restart on the same database.

- Isolated root: `%TEMP%\gn_wp_delete_13320` (database, library, photos and
  WebView2 profile all inside it; production APPDATA never resolved).
- **35/35 assertions, 0 failures.**
- Fixtures: one-revision draft; three-revision draft; published artifact with
  its own `knowledge_base_documents` row and library file; a row deleted
  out-of-band; a decoy work product in another project.
- Proved through the real controls: list delete icon and header delete icon;
  confirmation names the row; cancel changes nothing; confirming the stale row
  reports the failure and does not remove anything else; A1 deleted from the list
  (revisions = 0, no collateral); A2 deleted while open (editor closed, its three
  revisions gone, next real provider request no longer carries its id); A3
  published deleted with a double activation (one deletion, no contradictory
  toast, publication rows gone, library document row and file byte-identical);
  list refresh after a page reload; restart keeps all deletions and the published
  file; decoy untouched.
- Production snapshot before/after: `dataChanged=false`, `localChanged=false`.
- Boot 3,428 ms; the harness left no owned process or port behind.

### Gates

- `npx tsc --noEmit` — 0 errors.
- `npm run test` — **7,045 passed / 22 skipped across 407 files** (7,066 total;
  15 suites skipped).
- `cargo test -- --skip export_bindings --test-threads=1` — **547 passed,
  0 failed, 10 ignored**.
- `npm run lint` — 0 errors (4,015 standing `no-explicit-any` warnings).
- Native Work Product deletion acceptance — 35/35.

### Release artifacts (GNU, not installed)

| Artifact | Bytes | SHA-256 |
|---|---:|---|
| `gunnars-notebook.exe` | 27,409,004 | `F31E2748B55EE4373B20641974837FBB8B2B69EE1341A7D567D6355E7E4832AA` |
| `Gunnars Notebook_3.79.28_x64-setup.exe` | 9,342,961 | `1CA344ECD9D46824C198A9D116A1B39A66A0C25BD7008CE8ADB0078E30A5804A` |

Paths:
`src-tauri/target/x86_64-pc-windows-gnu/release/gunnars-notebook.exe` and
`.../release/bundle/nsis/Gunnars Notebook_3.79.28_x64-setup.exe`.

The installer was **not executed**. The installed Personal Pilot at
`%LOCALAPPDATA%\Gunnars Notebook\gunnars-notebook.exe` is still **v3.79.27**
(27,409,952 bytes, SHA-256
`D9855EE02905FE7E09B3426CE4297BDB5E5B0EC257CFE6E3E7003F8BFFEE907A`,
mtime 2026-10-20 12:56:16) and was not installed, uninstalled, updated or
modified by this release.

---

## v3.79.27 (2026-10-20) — QA remediation: task reads, meeting minutes, Coordination UTF-8, RFI session, Settings cancellation

### P1-1 — `list_tasks` turned a failed project resolution into “No tasks found”

The renderer resolved a project name with `resolveWriteTarget`; on refusal it
left the unresolved name in `projectId` and queried `task:list` with it. SQLite
compared `project_id = 'G9 - Olgerdin'`, matched zero rows, and Atlas reported
zero open tasks for a project holding 34 tasks (26 open). `status` and `priority`
were advertised and silently ignored by the same forwarding.

Fixed in `toolExecutor.ts` + `targetResolution.ts`: strict project identity
(exact/unique, ASCII fold for PROJECT names only), refusal with candidates,
`namedProjectId` scoping, app-side status/priority filtering, explicit
`Task counts — Total N, OPEN N (…breakdown…)`, and failure ≠ empty.
Guard: `taskReadContract.test.ts` (11).

### P1-2 — a meeting-minutes id reached `read_artifact`, three times

`list_meeting_minutes` printed a bare id with no record type; no tool could read
minutes content; `read_artifact` answered with a generic not-found; the turn
repeated the identical call inside one turn.

Fixed with `read_meeting_minutes` (canonical + legacy payloads, date-authoritative
latest, honest empty content), `read_communication` (full body; calendar meeting
≠ minutes), typed discovery output, deterministic wrong-type redirection, and
`atlasRuntime/readRetryGuard.ts` (same turn + same normalised args + FAILED read
only; writes exempt; cleared by an applied write). Guards:
`meetingMinutesRead.test.ts` (12), `readRetryGuard` exercised through the real
executor.

### P2-1 — Coordination source encoding

`src/renderer/pages/CoordinationRegister.tsx` was double-encoded at source:
187 Windows-1252-mojibake sequences across 17 forms. Repaired to UTF-8 at the
source; no runtime transcoding. Guard: `coordinationEncoding.test.ts`.

### P3-1 — `ai_op_log_list` required `sessionId`

`AiActionsPanel` sent `session_id: 'default'`; Tauri expects `sessionId`. It now
uses the real `activeConversationId` and makes no call without one.
Guard: `aiOpLogSession.test.tsx`.

### P3-2 — Settings OpenRouter `net::ERR_ABORTED`

Classified as expected cancellation after the QA sweep navigated away; the
last-good catalogue is retained and cancellation is not disabled. Guard:
`catalogCancellation.test.ts`.

### Gate evidence

| Check | Result |
|---|---|
| `npx tsc --noEmit` | 0 errors |
| `npx vitest run` | 7,039 passed · 22 skipped · 407 files |
| ESLint (changed files) | 0 errors |
| Native QA acceptance (built 3.79.27, isolated DB) | **20/20** — 34 tasks / 14 todo / 12 in-progress / 8 done; minutes content round-trip; Coordination Icelandic; RFI mount |
| Existing native smoke | **PASSED** |
| GNU release build | `npm run build:tauri` → exe + NSIS |

### Artifacts

| Artifact | Bytes | SHA-256 |
|---|---:|---|
| `src-tauri/target/x86_64-pc-windows-gnu/release/gunnars-notebook.exe` | 27,409,952 | `284423DE970331CA1D5351FC3257CA3547E15959D803B7D6B53BCBB035545C28` |
| `src-tauri/target/x86_64-pc-windows-gnu/release/bundle/nsis/Gunnars Notebook_3.79.27_x64-setup.exe` | 9,343,781 | `8EB55296E7638D26E0B198E7CDB7699357810F24F42C4998CF5557DA9B7CD823` |

**Installation status: built, NOT installed.** The current Personal Pilot was not
launched by the build (no process was running) and no installer was executed.
No production database write, migration, credential or DPAPI operation was
performed.

**Known limits:** no live model turn was made (no paid provider call); native
console-log retrieval was unavailable, so the RFI check is the rendered page plus
the unit-test contract. Meeting minutes 004 (13 October) is absent from both the
15 October backup and the 20 October live sweep; it is missing user data, not a
read-path defect, and was not auto-imported.

---

> **SUPERSEDED AS CURRENT STATUS (3.70.1).** This is a historical build changelog.
> The last full RC certification milestone is **v3.79.20** (runtime `71e1b77`,
> schema v41, tag `v3.79.20`); the newest Git tags are `v3.79.22`, `v3.79.21` and
> `v3.79.20`, and the installed release is **v3.79.33** (see the top of this
> file) — see [`ATLAS_RUNTIME_CURRENT_STATE.md`](ATLAS_RUNTIME_CURRENT_STATE.md).

**Build Date:** 2026-09-26
**Version:** 3.70.1
**Build Type:** Tauri GNU (x86_64-pc-windows-gnu)
**Status:** ✅ TypeScript 0 errors · unit suite **3,228 passed across 186 files** (5 skipped) · Rust **179/179** (`cargo test --skip export_bindings --test-threads=1`, 7 ignored drills) · backup/restore drill **4/4 including the artifact chain**, run against a copy of the REAL 50 MB database seeded with a 2-artifact / 7-revision / 1-publication chain (74 tables, 6,374 rows, 0 rejected, content/pointers/manifests/hashes identical) · `lint:ps1` 17 scripts clean · eslint **0 errors** (2,639 standing `no-explicit-any` warnings) · DeepSweep **210 classified, 0 requiring review** (`docs/deepsweep-ledger-2026-09-26.csv`) · schema **v40** · release build via `build.ps1` → `gunnars-notebook.exe` + NSIS installer `Gunnars Notebook_3.70.1_x64-setup.exe` · **native on the built 3.70.1 binary: artifact-journey 71 assertions across a real restart (with the new relationship section), Atlas suite 28 scenarios / 254 assertions, smoke, lifecycle-ui — all passed** · **live `--compat` on TWO providers, 20/20 checks each, ZERO canonical register writes: Gemini 3.1 Flash-Lite (5 normalization / 2 repairs, both refused) and Gemini 3.5 Flash (7 / 1 refused)**

---

## v3.79.34 — JARVIS Phase B (installed 2026-10-22; first launch PASS)

**Scope.** One supervised multi-worker execution plane over the v3.79.33 control
plane. No new assistant, executor, approval system, scheduler or memory store.
No SQLite migration. The corrective build connects the existing approval card to the
durable run: the approved action is verified on the project record before the step
completes; rejection, cancellation, restart and duplicate callbacks are truthful and
idempotent.

**Build.** Version 3.79.34 in `package.json`, `src-tauri/Cargo.toml` and
`src-tauri/tauri.conf.json`. Release target `x86_64-pc-windows-gnu`, built with
`build.ps1`. Installer:
`src-tauri/target/x86_64-pc-windows-gnu/release/bundle/nsis/Gunnars Notebook_3.79.34_x64-setup.exe`.

**Installed and first-launched.** ONE controlled current-user NSIS installation (no elevation,
no automatic launch) on 2026-10-22, then one normal launch through the existing Start Menu
shortcut at 21:45 local. Installed executable 27,443,932 bytes / SHA-256
`2B929C5B1B24DF034F42F6D16C42F78CDF60DF3541ED41585922F20B8A0920CC` (FileVersion /
ProductVersion / registry 3.79.34); archived standalone `968AA126…D64C0` differs only at the
three-byte Tauri bundle marker (offset 19,476,557–59). Schema v42, `quick_check=ok`, 82 tables,
all record counts unchanged, proactive monitoring OFF retained, Playbooks quarantined, no JARVIS
run started. Release archive: `release-archive/v3.79.34/`.

**Superseded artifacts (do not install):** first build binary 27,442,908 bytes /
`78085487382FAAAFCBA7301B27BCDA41E7E79F847EFDD4843ABCED4E6B987C33`, installer
9,376,299 bytes /
`CF0E5D10620283ACA6BE1C1DA5AF6A0BAC26543313293AC801F669637152862F`; intermediate
corrective binary 27,444,444 bytes /
`00DB37E3A2DF90613F8210364236D69FE31056B31AB8883E1F4C0FCEF1F6DDCD`, installer
9,378,513 bytes /
`8DA169CF3EAE1B733BE8A9263E3099CE3C719AF1B20BA7E6541FB3915951CF30`. They are
build history only.

**Verification performed for this build:**

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | 0 errors |
| Focused JARVIS suite | 25/25 (approval verification, rejection, cancel, restart, duplicate callback) |
| Full Vitest suite | 416 files passed / 15 skipped; 7,220 tests passed / 22 skipped |
| Rust tests | 548 passed / 0 failed / 10 ignored / 59 filtered |
| ESLint (changed files) | 0 errors |
| `npm run lint:ps1` | 19 scripts clean |
| Native Phase B acceptance A–N (with J2/J3/J4 approval lifecycle) | 39/39 checks passed |
| Native smoke | passed |
| Native Phase A auto-pause | 18/18 passed |
| Installer | 9,378,236 bytes, SHA-256 `ABD1BCF2DA8B5CD615BB6F6676772A26C8BDDC20912525D88D518ED97C9316CB` |
| Binary | 27,443,932 bytes, SHA-256 `968AA126F51245D38BE6D24DFE224A9540405CCF679C63B9FB5A47E37B2D64C0` |

**Local commits:** `ebf0c2d` (initial implementation), `9d42768` (heartbeat supervision),
`796d44e` (corrective approval-state reconciliation, the binary above), and documentation
commits `944862a` / `192adce` / `940b1f7` / `ce8450d`. **No push.**
**Not performed:** Git push and release publication outside this local archive. Installation and
first launch are complete. No live-database migration was needed or performed.

**Final release preflight (2026-10-22):** baseline HEAD `192adce` (documentation-only commits
follow); every Phase A/B commit is an ancestor; version 3.79.34 in all four declarations;
installer and binary re-hashed to the values above (both 64-character SHA-256). At preflight the
installed base was v3.79.33 (27,426,101 bytes /
`36ABF5E45980281F6EC75272B6EADFEE36ECDE8971020CDDDF3ACF01F17A7035`, registry
`DisplayVersion 3.79.33`); the candidate was installed afterwards under separate authorization and
passed its first launch. Live database schema 42, `quick_check=ok`, 82 tables, no migration; fresh
rollback backup `release-archive/rollback-v3.79.33-before-v3.79.34-20261022-212626/` (1,462
entries, 0 mismatches); all earlier backups and release archives preserved.
**Post-install live DeepSeek three-worker acceptance (2026-10-23) — PASS.** ONE isolated,
read-only workflow through the installed build: 3/3 intended workers on
`https://api.deepseek.com/chat/completions` (`deepseek-flash`), peak 3 concurrent, fair
end-to-end **2.496×** (36.596 s of app-measured worker work in a 14.660 s primary wall span),
**5** completion requests, 9,698 input / 11,423 completion tokens (4,138 reasoning), estimated
**$0.01661**, 25 validated findings / 29 references verified / 0 rejected, **15/15** expected
findings, **2/2** contradictions, **4/4** follow-up actions, **6/6** synthesis coverage, no
production writes and no provider fallback. One a3/M3 attempt was truncated mid-JSON after 1,533
of 2,624 completion tokens went to reasoning; the bounded retry parsed and was used (recorded as a
reliability limitation with a focused, NOT-applied correction at the time; implemented and verified
in v3.79.35, which is installed and first-launch accepted 2026-10-23). Full evidence:
[`ATLAS_JARVIS_LIVE_DEEPSEEK_ACCEPTANCE.md`](ATLAS_JARVIS_LIVE_DEEPSEEK_ACCEPTANCE.md).
**Phase C may proceed** for its planned paused-proposal scope; no Phase C code exists in this
build.

**Phase C is not implemented**; the remaining roadmap is in `ATLAS_JARVIS_PHASE_B.md` §12.

---

## v3.79.35 — JARVIS worker structured-output reliability (installed 2026-10-23; first launch PASS)

Installed patch. **Installed and first-launch accepted 2026-10-23; not pushed.** The installed
v3.79.34 record above is historical. First launch: schema v42 unchanged; 78 of 82 tables
byte-identical; project/register/document/Work Product/settings counts unchanged; proactive
monitoring OFF; Playbooks quarantined; no workflow started. Global and Notebook Atlas read-only
turns returned `OK` on DeepSeek Direct. Full record:
[`GUNNARS_NOTEBOOK_V3_79_35_FIRST_LAUNCH.md`](GUNNARS_NOTEBOOK_V3_79_35_FIRST_LAUNCH.md).

- **Measured defect (v3.79.34 live acceptance, a3/M3):** 1,533 of 2,624 completion tokens went to
  reasoning on a pure-extraction worker, the JSON was cut off mid-object, and only the bounded
  second attempt parsed.
- **Task-aware reasoning:** `JarvisWorkerMode = 'extraction' | 'analysis'` is app-decided by the
  planner. Document-source workers are extraction (`{ taskProfile: 'tool_use', readOnly: true }`
  → route floor; `thinking: disabled` on DeepSeek Direct); register workers keep the
  structured-work band (`low`). Parent synthesis is unchanged.
- **Visible JSON budget:** `maxWorkerTokens` 1,600 → 2,400 (visible allowance; the reasoning reserve
  is added on top at the provider boundary). `WORKER_VISIBLE_TOKEN_FLOOR/CEILING` = 2,400/4,096.
- **Truncation:** classified by `finish_reason: "length"` OR an unclosed JSON object. The single
  bounded retry gets a larger visible allowance **and** a compact-output instruction. At the ceiling
  the step fails with the named limit; a larger total is not assumed to fix JSON.
- **Recording:** each analysis step persists `workerMode`, `reasoningMode`, `reasoningTokens`,
  `parseFailures`, `truncatedAttempts`, `retries`; run usage aggregates `reasoningTokens`; `openAiStyleChat` reports
  `finishReason` and lifts `completion_tokens_details.reasoning_tokens` (matching OpenRouter).
- **Unchanged:** strict schema validation, verbatim evidence verification, project isolation, the
  two-attempt cap, timeouts, the no-tools worker, parent-only writes, human approval.
- **Guards:** `src/renderer/tests/jarvisWorkerReliability.test.ts` (16 focused cases), with
  `jarvisPhaseB.test.ts` passing unchanged. `npx tsc --noEmit` clean.
- **Verification (re-run on this candidate build):** targeted `jarvisWorkerReliability` +
  `jarvisPhaseB` + `atlasReasoning` = **79/79** across 3 files (the earlier preparation pass also
  ran `reasoningBudget`, 112/112 across 4). Full suite with reduced concurrency
  (`npx vitest run --maxWorkers=2`): **7,236 passed / 0 failed / 22 skipped (417 files passed,
  15 skipped)**. The default high-parallel `npm run test` on this Windows host hit the known
  30 s cold-import timeout in `acceptanceIsolation` (416 files passed / 1 failed / 15 skipped);
  that file passes **44/44 alone**, so it is load flakiness, not a product assertion.
  `sourceEncoding` passes after the documentation edits. Renderer `npm run build` succeeds.
- **Native build and acceptance (verified on the final build binary):** Windows GNU release build
  3.79.35 — `gunnars-notebook.exe` **27,443,905 bytes**, SHA-256
  `06F8D4E144C8FDBE44950C9657DA0BEFCE972497B658F2D6D09EFA1C51FBD4FA`; NSIS
  `Gunnars Notebook_3.79.35_x64-setup.exe` **9,377,113 bytes**, SHA-256
  `D8421C91D6BEB03992F79373087DCF56583FA9F7DBE29CEAEB84546BCD0B6A02`. `npm run test:e2e:tauri`
  (smoke) passed on the built binary; `.e2e-tauri/atlas-jarvis-phase-b.mjs` passed every scenario
  A–N (approvals, worker isolation, pause/resume/cancel, restart recovery, frozen project,
  duplicate-callback safety, worker failure).
- **Live DeepSeek Direct re-measurement (2026-10-23, final build binary, isolated DB):** ONE bounded
  three-worker workflow on the same synthetic ground truth. Request bodies proved
  `thinking: {type:'disabled'}` / no `reasoning_effort` / `max_tokens` 2,400 on all three workers;
  parent synthesis unchanged (`thinking: enabled`, `reasoning_effort: low`, `max_tokens` 3,224).
  **4 completion requests, 0 retries, 0 truncated attempts, 0 parse failures**, every
  `finish_reason: stop`; 7,922 input / 4,942 output tokens (576 reasoning, all synthesis);
  estimated **$0.008300**; workflow wall **19.8 s**; peak concurrency 3, fair end-to-end **2.70**.
  Quality: **15/15** findings cited, **2/2** contradictions, **4/4** follow-up actions, **6/6**
  synthesis coverage; 24 validated findings, 24 references verified / 0 rejected. Production DB and
  WAL byte-identical, production WebView2 profile untouched, isolated counts unchanged, zero action
  steps, decoy project never reached a worker.
- **Comparison (separate runs, not simultaneous):** v3.79.34 — 5 requests, 9,698 / 11,423 tokens,
  $0.01661, 53.4 s workflow wall, 9.5 s workers + 12.4 s retry, 23.2 s synthesis, one truncated
  extraction attempt. v3.79.35 — 4 requests, $0.008300, 19.8 s, 5.3 s workers, 11.2 s synthesis,
  no truncation, same 15/15 quality. No ground truth or source validation was relaxed.
- **Installed and first-launch accepted 2026-10-23; not pushed.** Unattended document creation
  remains uncertified without a configured fallback provider (the v3.79.31 limitation is unchanged).
  The installed executable is 27,443,905 bytes / SHA-256
  `1C732B777CF8B615C860344D856A33E9B939155F4156553B6918801CB99A6F50`; the installed bytes differ from
  the archived standalone only at the three-byte Tauri bundle marker. The live provider benchmark
  was not repeated at first launch.

---

## Offline JARVIS P0/P1 security remediation (development working tree, 2026-10-24)

**Installed production remains v3.79.36. Not installed, not launched, not pushed.**
The offline JARVIS local transport at `9bd8b8c8319c8097faf003edcb8a2dd86b587755` received an
independent **FAIL — REMEDIATION REQUIRED** review (1 BLOCKER, 4 HIGH, 4 MEDIUM, plus LOW
corrections). The remediation is implemented in the working tree; it has **not** been
independently re-reviewed, native-accepted or installed.

What changed, and what must not be undone:

- **Structured loopback boundary.** `commands/jarvis_local.rs` parses the endpoint with
  `reqwest::Url`: HTTP only, exact `127.0.0.1` / `[::1]` / validated `localhost` (normalised to
  `127.0.0.1`), no userinfo, query, fragment or path beyond `/`, configured port only. The client
  uses `redirect(Policy::none())` and `no_proxy()`; request and response bodies are byte-bounded.
  A redirected POST is never forwarded.
- **Pinned identity.** The expected model is pinned to `qwen3.5:4b` /
  `Qwen3.5-4B-Q4_K_M.gguf`; matching is exact (no substring, no legacy fallback).
  `buildVerified: null` is a REFUSAL. The preflight identity and the chat-response model must
  agree. `/props` is self-reported: this is configuration agreement, not cryptographic
  authentication.
- **Offline intent is durable and non-downgradable.** A run persists its originating intent and
  a consistency digest. Any local marker (including the goal's own offline wording) keeps the run
  local; load, resume, each drive iteration and every worker revalidate it. Conflicting, missing
  or edited state fails closed. `app_state` is not authenticated: a full record rewrite cannot be
  detected, and this is documented rather than claimed tamper-proof.
- **Goal/project authority is the user's, not the model's.** `start_jarvis_workflow` requires an
  explicit JARVIS marker in the user's own turn; a model-supplied goal cannot add a write, and a
  model-supplied project cannot create or conflict with the app-resolved scope.
- **Evidence and truthfulness.** A verified finding requires a quote that is present in the
  supplied source and is meaningful (not a bare id or one word). Completion claims are scanned in
  the claim, summary, contradictions and uncertainties. The output says
  **“Reference-validated — model-authored”**; quote presence is not semantic entailment.
- **Project-scoped documents.** Document text is read only when the document belongs to a
  knowledge base linked to the resolved project; no project means no document text.
- **Coverage disclosure.** The run persists and renders potentially relevant / retrieved /
  supplied / omitted counts, the collector and per-worker caps, the clipping limit, and a PARTIAL
  flag; an unestablished total is reported as UNKNOWN.
- **Cancellation and accounting.** A request id cancels the Rust HTTP request; the shared
  llama-server is never killed or restarted. Attempts (including failures/timeouts) are counted
  and checkpointed, so repeated resumes cannot bypass the local ceiling. Request/response bytes,
  messages, findings, evidence and quotes are bounded; measured and estimated tokens are
  recorded separately.
- **No global offline mode.** Explicit Offline JARVIS is still selected only by the user's own
  words; ordinary chat routing is unchanged.

Evidence: `docs/ATLAS_OFFLINE_JARVIS_SECURITY_REMEDIATION.md` (matrix, test counts, limitations and
the preserved FAIL verdict). Native acceptance and a live `/props` build check remain **NOT RUN**.
**Verification for this development pass (2026-10-24):** tsc 0; JARVIS targeted 97/97;
full renderer unit suite 7,350 passed / 22 skipped / 0 failed (423 files passed, 15 skipped);
Rust 568 passed / 0 failed / 10 ignored; ESLint 0 errors; `lint:ps1` 19 clean.
Native acceptance and the live production `/props` build check were **NOT RUN**.
No installer was built, nothing was installed or launched, and no Git push was made.

---

## Offline JARVIS third-gate remediation (development tree, 2026-10-24)

**Installed release remains v3.79.36.** The offline JARVIS read-only transport and
the Phase A/B control plane were remediated after a second independent
**FAIL - REMEDIATION REQUIRED** review (N1-N9). This is development-tree work:
**not installed, not launched, not native-accepted, not pushed and not
production-certified.**

- N1: the exact production model path
  `C:\Users\goe\Llama.cpp\models\Qwen3.5-4B-Q4_K_M.gguf` is now required and
  normalised; a basename, traversal, encoded separators, alternate filename or
  legacy name is refused.
- N2: a structural instruction/content boundary means pasted or quoted material
  never authorises a runtime, project, document operation, task or action.
- N3/N4: every loaded run is reconciled against its validated plan; restored
  write-capable runs fail closed with `reauthorization-required`, and restored
  read-only cloud runs require a fresh explicit re-authorisation.
- N5/N7: stored evidence is revalidated against its sources, local synthesis and
  coverage are recomputed, and unread documents are disclosed rather than counted
  as supplied evidence.
- N6: a worker deadline is `local_timeout`; operator cancellation remains
  `cancelled`.
- N8: `samhliða greiningu`, `analyze ... in parallel` and
  `analyze ... separately` are accepted, but not from pasted content.
- N9: stored actions/stages/text are bounded, usage is recomputed conservatively,
  the 16,000-token local ceiling is enforced, malformed and oversized responses
  have distinct codes, and the UI says "Matched runtime identity
  (server-reported)".

Evidence and the per-finding matrix:
[`ATLAS_OFFLINE_JARVIS_THIRD_GATE_REMEDIATION.md`](ATLAS_OFFLINE_JARVIS_THIRD_GATE_REMEDIATION.md).
Both independent FAIL reports are preserved:
[`ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL.md`](ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL.md)
and
[`ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL_2.md`](ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL_2.md).

Gates for this development pass: `npx tsc --noEmit` 0 errors; full TypeScript
unit suite **7,382 passed / 22 skipped / 0 failed** (424 files); full Rust suite
**569 passed / 0 failed / 10 ignored**; ESLint 0 errors; native and live
provider 'props' acceptance **NOT RUN**. No installer, application launch,
Settings mutation, credential/DPAPI operation, model download, cloud AI call or
Git push was performed.

---

## Offline JARVIS — fourth-gate targeted remediation (development tree, 2026-10-24)

**Status: implemented and unit/Rust-tested in the development working tree.
Installed production remains v3.79.36. NOT installed, launched, native-accepted,
live-provider accepted or pushed. No independent review PASS is claimed.**

Third review verdict preserved verbatim:
[`ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL_3.md`](ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL_3.md).
Full record:
[`ATLAS_OFFLINE_JARVIS_FOURTH_GATE_REMEDIATION.md`](ATLAS_OFFLINE_JARVIS_FOURTH_GATE_REMEDIATION.md).

- **P0** — Notebook document text can no longer become the authoritative user
  message. The trusted surface supplies `userMessage` separately; a legacy
  composed prompt has no authority, forces `noWrite`, resolves no grants and
  cannot start JARVIS. `start_jarvis_workflow` reads only
  `context.trustedUserMessage`.
- **M1** — restored cloud synthesis applies the live completion-claim rule; a
  completed run without a valid synthesis cannot remain completed.
- **M2** — restored writes are credited only from durable
  `agent_action_log` attestations, never from editable `app_state`, an existing
  publication or an existing artifact. Stale approvals are refused and deletion
  failures are reported.
- **M3** — usage is `max(stored, summed steps)`, clamped and never lowered; a
  completed model step without usage stops automatic continuation.
- **M4** — run, plan and source project scope must agree before a provider
  request.

Gates: `npx tsc --noEmit` 0 errors; renderer **7,400 passed / 22 skipped**;
Rust **570 passed / 10 ignored**; ESLint 0 errors; `lint:ps1` 19 clean; the
fourth-gate suite 18/18. Native, live-provider and installer acceptance
**NOT RUN**. No production DB/Settings/credential/DPAPI/model/cloud operation
and no push.

---

## Offline JARVIS — fifth-gate targeted authority and restore fixes (development tree, 2026-10-24)

**Status: implemented and unit/Rust-tested in the development working tree.
Installed production remains v3.79.36. NOT installed, launched, native-accepted,
live-provider accepted or pushed. No independent review PASS is claimed.**

Fourth review verdict preserved:
[`ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL_4.md`](ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL_4.md).
Full record:
[`ATLAS_OFFLINE_JARVIS_FIFTH_GATE_REMEDIATION.md`](ATLAS_OFFLINE_JARVIS_FIFTH_GATE_REMEDIATION.md).

- **P0** — a trusted typed turn is never run through `extractCleanMessage`. The
  complete typed message remains provenance; only a conservative instruction
  half (`User request:`, email headers and quoted blocks are content) classifies,
  starts JARVIS, resolves rows or authorises a write. The real controller turn
  with a pasted `User request: JARVIS: …` starts no workflow and executes
  nothing.
- **P0** — Global Atlas puts the vision description in the model prompt only;
  `userMessage` is the typed operator instruction.
- **P0** — Notebook Extract Tasks uses a typed app-owned operation bound to the
  trusted selected project; the prior model analysis is untrusted prompt data.
  Grants and the write envelope are narrowed to `create`/`task`.
- **HIGH** — every restored completed action step requires exactly one applied
  action record with a matching durable attestation. `actions: []` fails the
  step and run and withholds synthesis; nothing is retried.
- **MEDIUM** — project identity must agree in both directions; a
  project-labelled source with no run project fails before any provider request.
- **MEDIUM** — `JarvisEngine.start` requires `userMessageTrusted === true`.
- **Ledger** — `agent_action_log` is not cryptographically authenticated; JARVIS
  attestations are exempt from the generic newest-1000 trim by id prefix. No
  migration or DPAPI operation was added; `agent_log_clear` remains a limitation.

Gates: `npx tsc --noEmit` 0 errors; renderer **7,426 passed / 22 skipped / 0
failed** (442 files); Rust **571 passed / 0 failed / 10 ignored**; ESLint 0
errors; `lint:ps1` 19 clean; fifth-gate authority 22/22; fifth-gate UI provenance
4/4. Native, live-provider and installer acceptance **NOT RUN**. No production
DB/Settings/credential/DPAPI/model/cloud operation and no push.

---

## Offline JARVIS — sixth-gate H1/H2/M1 fixes (development tree, 2026-10-24)

**Status: implemented and unit/Rust-tested in the development working tree.
Installed production remains v3.79.36. NOT installed, launched, native-accepted,
live-provider accepted or pushed. No independent review PASS is claimed.**

Fifth review verdict preserved:
[`ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL_5.md`](ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL_5.md).
Full record:
[`ATLAS_OFFLINE_JARVIS_SIXTH_GATE_REMEDIATION.md`](ATLAS_OFFLINE_JARVIS_SIXTH_GATE_REMEDIATION.md).

- **H1** — Notebook Extract Tasks binds the SELECTED canonical project. The prompt
  no longer emits a display name in a JSON `projectId`; a missing id is bound to
  the selected id and another id/name is refused. Authority, scope, envelope,
  grants and both executor loops agree; only `create_task` is possible.
- **H2** — Icelandic email labels plus a fail-closed embedded-directive rule stop
  pasted `JARVIS:` content from starting a workflow or authorising a write.
- **M1** — `JarvisEngine` restores behind an explicit `restoring` phase; `get`,
  `list` and subscribers expose nothing until attribution/integrity checks end.
  Verified runs survive; missing/rejected attestations fail with synthesis
  withheld and no retry.
- **Ledger** — unchanged SQLite limitations; no tamper-proof claim, migration,
  DPAPI or credential operation.

Gates: tsc 0; renderer **7,447 passed / 22 skipped / 0 failed** (430 files
passed, 15 skipped); Rust **571 passed / 0 failed / 10 ignored**; ESLint 0
errors; `lint:ps1` 19 clean; H1 9/9, H2 8/8, M1 4/4. Native, live-provider and
installer acceptance **NOT RUN**.

---

## 2026-10-24 — Offline JARVIS final H2 write-authority hardening (development tree)

**Installed release remains v3.79.36. No installer, installation, launch,
production DB/Settings write, cloud inference, model download or push was
performed.**

The focused H1/H2/M1 review kept H2 (HIGH) after reproducing five bypasses. This
pass adds an explicit-intent write decision and closes both follow-ups.

- `src/renderer/lib/jarvis/writeInstructionLead.ts` — `jarvisWriteAuthority()`:
  the directive must be the LEAD of the instruction and request a mutation; one
  decision used by the controller, `authorizeJarvisToolStart` and
  `JarvisEngine.start`.
- `src/renderer/lib/jarvis/instructionBoundary.ts` — Icelandic/English headers
  (colon and colon-less), Markdown emphasis, Unicode normalization, analysis
  leads and greeting/introduction prefaces; one directive-marker list.
- `src/renderer/lib/agentController.ts` — passes the shared decision; a typed
  `extract_tasks` operation skips continuity so an unrelated proposal set cannot
  intercept it.
- `src/renderer/lib/jarvis/engine.ts` — uses the shared decision; an unexpected
  restore exception clears/withholds unverified runs, records
  `getRestoreError()`, publishes an empty settled snapshot and retries nothing.

Evidence: [`ATLAS_OFFLINE_JARVIS_H2_WRITE_AUTHORITY_FINAL.md`](ATLAS_OFFLINE_JARVIS_H2_WRITE_AUTHORITY_FINAL.md)
and the preserved [`ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL_5.md`](ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL_5.md).
Focused H2 **46/46**, H1 **3/3**, M1 **1/1**; existing JARVIS gate suites
**97/97**; Phase B/offline/autonomy/Playbook batch **208/208**; renderer
**7,497 passed / 22 skipped / 0 failed** (433 files passed, 15 skipped); Rust
**571 passed / 0 failed / 10 ignored**; tsc 0; ESLint 0 errors on changed files.
Native, live-provider and installer acceptance **NOT RUN**. The boundary is a
deterministic heuristic that fails closed for writes, not proof of operator
intent.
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

Evidence: [`ATLAS_SHARED_WRITE_AUTHORITY_BOUNDARY.md`](ATLAS_SHARED_WRITE_AUTHORITY_BOUNDARY.md).
Gates: tsc 0; full renderer 7,524 passed / 22 skipped / 0 failed (437 files passed, 15 skipped);
Rust 571 passed / 0 failed / 10 ignored; ESLint 0 errors; `lint:ps1` 19 clean. Native WebView2 and
live-provider acceptance **NOT RUN**.
