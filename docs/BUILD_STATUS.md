# Build Status — Gunnars Notebook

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

## v3.70.1 (2026-09-26)

# The independent review of artifact normalization: relationships are content

Claude Opus 5.5's adversarial review of `33a220b`. Full record:
`docs/ATLAS_3_70_OPUS_REVIEW.md`. The architecture held — strict validation is still the final authority, the
readers moved without a behaviour change (17/17 symbols verified byte-identical against 3.69.1), one repair is
one repair, explicit Local never reaches a provider, a refusal writes nothing. The guard everything rests on
did not.

- **The content fingerprint sorted its tokens, so every RELATIONSHIP was invisible.** Proved through the real
  executor: repairs that swapped two table rows' responsibilities, moved a checklist tick to another item,
  REVERSED a numbered safety procedure, and filed a paragraph under the wrong chapter were all accepted and
  STORED. `contentFingerprint` is a SEQUENCE now, with per-token canonicalisation that mirrors the reader's own
  reductions (markdown, heading hashes, list markers, inline `[id:…]` markers, line splitting) so honest
  conversions still pass; a semantic boolean emits a token only when TRUE, because the reader writes
  `checked: false` onto every list item it builds.
- **`entityId` / `sourceId` are content.** Which row a document points at is what it says — the label resolves
  live — so a re-pointed link is refused before reference validation would ever see it.
- **A repaired PATCH may not be re-aimed.** An op's target is an id and a `delete_block` carries no text, so a
  repair could overwrite a different paragraph, tick a different item, delete an unrelated safety paragraph or
  attach an unrequested record, all as "content preserved". `retargetedIds()` is the provenance rule; new code
  `repair_retargeted`. An insertion anchor is exempt by design.
- **A comparison the bounded walk could not complete is now a refusal**, not a pass.
- **The existing-row router rule was wrong in both directions**: it missed `Bættu við RFI-031.` (which created a
  SECOND RFI-031 on a contractual register) and diverted `Update the open RFI to answered.` into the document.
  It is now an ATTACH verb **and** an existing row (explicit reference, demonstrative, or a definite register
  noun — `verkefninu`, `áhættunni`, `the task`).
- **`blocks: [null, {…}]` crashed the reader** instead of being refused and classified; fixed at
  `liftInlineIdMarkers`, pre-existing since 3.69.1.
- **Two smaller ones**: the 24 kB repair bound measured the compact JSON while the prompt sends the
  pretty-printed form; and `shapeKeys` telemetry could record a heading as a "key name".
- **The backup drill's artifact assertions pass vacuously on a database with no artifacts — and said otherwise.**
  The live database has none, so nobody running it had ever proven the chain. It prints `artifact chain NOT
  PROVEN` now, and passes for real against a seeded disposable copy.

Every defect has a regression test proved to FAIL against `33a220b`: `artifactContentPreservation.test.ts` (10,
through the real executor), `artifactRepairTargeting.test.ts` (7), the relationship and null-hole blocks in
`artifactNormalize.test.ts`, the generalisation block in `capabilityRouter.test.ts`, and native section 8e in
`artifact-journey.mjs` (the transposed table refused, the honest conversion of the same shape accepted).

---

## v3.70.0 (2026-09-25)

# Artifact structure normalization: every model's shape, one canonical document

The release the 3.69.1 review asked for (limitation 11: each model writes structure its own way, and every
unread shape cost a turn). The pipeline is now: **readers** (`lib/artifacts/modelInput.ts` — the 3.69.1 rules
moved verbatim out of `toolExecutor.ts`, plus one live-derived path-addressing rule) → **pure normalization**
(`lib/artifacts/normalize.ts`, idempotent, with a content fingerprint) → the **strict validator** (unchanged,
final authority) → **ONE bounded repair** (`lib/artifacts/repair.ts`) when the failure is structural → apply.

- **Normalization is structure-only and idempotent** (seven live variant shapes + alias patches proved);
  0.178 ms on a 40-block live-variant document; no model call on the common path.
- **The repair model is verified, never trusted**: its output is re-read by the same readers, re-validated by
  the same validator, and rejected unless the content fingerprint is unchanged (dropped/added/substituted
  words, changed numbers and flipped checkboxes are refused; re-wrapping and re-segmentation are allowed).
  One attempt, no retry, explicit Local never calls out, input capped at 24 kB.
- **Classification and content-free telemetry**: `parse_error` / `canonical_success` /
  `known_variant_normalized` / `schema_validation_error` / `repair_attempted` / `repair_content_changed` /
  `repair_validation_failed` / `repair_unavailable`, recorded in a bounded ring (`window.__gnArtifactCompat`)
  with counts, codes, provider identity and the model's key NAMES — never document content.
- **A live-found defect fixed**: a document turn asking to attach an EXISTING RFI ("Bættu við opnu RFI sem
  tengist burðarveggnum") created one instead — the classifier reads "bættu við" as CREATE either way. The
  router now recognises an existing row named as such and routes to `edit_artifact`, which turns the envelope
  to document scope and refuses the register write.
- **Live matrix (built binary, database copy, real credentials)**: three providers, 10 operations each —
  Gemini 3.1 Flash-Lite 20/20 (normalization 7, repair 0), Gemini 3.5 Flash 20/20 (6 / 2), DeepSeek Direct
  20/20 (3 / 1). Zero register rows changed in 30 document operations; the repair path ran four times for
  real, one success and three refusals, and **no repair ever changed content**.
- **Backup/restore proves the chain**: the drill now asserts each artifact's current pointer, every revision's
  blocks/manifest/summary and every publication's label, format, hash, bytes and path across a round trip.
- **Native**: `artifact-journey.mjs` gained its Phase 1 section (known variant = no repair call; one repair
  request exactly; content-changing conversion refused whole; telemetry readable and content-free) and passes
  66/66 across a process restart.

Contract: `docs/ATLAS_PHASE_1_ARTIFACT_NORMALIZATION_ACCEPTANCE.md` (written before implementation).
Builder report: `docs/ATLAS_3_70_BUILDER_REPORT.md`. Verdict: implementation gates passed, handed to
independent review.

---

## v3.69.1 (2026-09-25)

# The independent review of the project workspace — reproduce in the built app, then fix

3.69.0 treated its own report as proven. An independent review (Claude Opus 5.5) reproduced
each claim — in unit harnesses against the real modules, in the BUILT binary through WebDriver,
with a LIVE provider writing the content, and in a restore drill against real data — and found
**37 defects**, every one fixed with a regression test that fails against the old code. Full
record: `docs/ATLAS_PROJECT_WORKSPACE_OPUS_REVIEW.md`. Verdict: **CERTIFIED WITH LIMITATIONS**.

- **Critical:** a published revision was rewritten by the next keystroke; the editor overwrote
  Atlas's newer revision (no compare-and-swap); on every document turn the write envelope was
  unrestricted (site notes + "update the plan" changed task rows live); a backup restore lost
  every artifact revision and publication (found only by the real-data drill).
- **The model path never delivered its response** to the live chat (verified lines, the
  large-edit preview, sources); publication was four calls, not a transaction; grounding was
  built after the model wrote; `agentController.ts` shipped in Windows-1252.
- **Found only by a live model:** a bare "yes" created an RFI alongside tasks; an internal id
  printed in the DOCX; a plan's descriptive sentences offered as tasks; a small edit deleting a
  whole chapter; and ~20 ways real models write structure (all read now, or refused whole).
- **Model evidence:** Gemini 3.1 Flash-Lite via OpenRouter is the tested primary; Gemini 3.5
  Flash passes too at ~6× cost; DeepSeek Direct, GLM 5.3 Flash and GPT-5.6-luna did not
  reliably author documents here.

Details: `CLAUDE.md` → 3.69.1 · the review document above.

---

## v3.69.0 (2026-09-24)

# The Atlas project workspace: one assistant, one work product, one publishing path

The release the product was missing. Atlas could READ everything and WRITE registers, and could not
produce a project work product: "Biddu til framkvæmdaáætlun" became chat prose or a flat note. There
is now a durable, STRUCTURED artifact — blocks with stable ids, revisions that compare and restore, a
source manifest, and a formal Verkís document at the end of it — and the user never has to know
whether what they wanted was a note, a source or an artifact.

**Phase 0 first, because authority must be closed before it widens:**

- **0A — the claim check is ANSWER-centred.** It was gated on the user's turn classification, so a
  question that classified as `read` ("Hvað gerðist með RFI-031?") could hide "Ég lokaði henni".
  `atlasRuntime/claims.ts` is a bilingual action taxonomy over sentences; state descriptions
  ("RFI-031 er lokuð"), offers, questions, conditionals and advice stay excluded. Evidence decides:
  this turn's applied writes, earlier verified writes in the same conversation, or the Activity
  ledger. A later refinement found in the native suite: an unrelated write from twenty turns ago must
  not vouch for a fresh claim, so conversation evidence is held to the reference/subject-overlap
  standard and a single-antecedent rule.
- **0B — the write authority envelope.** "Lokaðu RFI-900" authorises that register and that kind, and
  nothing else: the executor refuses a `create_risk`, a second register, or the opposite kind, and the
  resolved row must match the reference the user named. Compound or unclassifiable requests WIDEN
  (a task title containing "teikningar" must not make a task update unauthorised — the native suite
  caught exactly that over-refusal).
- **0C — typed history.** A correction is its own `claim_correction` entry: visible, persisted,
  auditable, and excluded from every model-history build. Verified confirmations and refusals ARE
  replayed.
- **0D — verified confirmations.** `✓ Task created — E2E-VERIFIED — Raunveruleg` is constructed from a
  tool result that passed `wasApplied()` and rendered from response metadata with `data-verified`.
  Model prose wearing "✓ Document published" gets no styling — and a correction, because it is a
  claim.

**The artifact domain (schema v40).** `artifacts` (identity + lifecycle), `artifact_revisions` (one
row per coherent edit; the current document is a row here, so compare/restore are the same read as the
current read and cannot drift), `artifact_publications` (the formal documents rendered FROM a
revision, with the DERIVED label "01"/"02"). Blocks have stable ids; tables are rows and cells;
checklist items are addressable. Structure is validated in Rust and in TypeScript; an invalid document
is refused with a reason. A restore APPENDS; history is never destroyed. Autosave updates the current
revision — typing is not a revision, proven natively.

**Content is not canonical truth.** An entity link stores `(type, id)`; labels resolve from the live
register. A sentence in a plan creates nothing. `actionExtraction.ts` derives the action items and
matches them against real rows — "create the missing tasks" created exactly 2 of 3 and a repeat run
created **0** (native Part 29).

**Five model-facing capabilities, no block-level API.** `list_artifacts`, `read_artifact`,
`create_artifact`, `edit_artifact` (a bounded patch vocabulary; a patch naming a missing block is
refused AS A WHOLE; a heading moves with its section), `publish_artifact` (cloud-only),
`extract_artifact_actions`, `create_artifact_tasks`. Large edits are computed by the APP and returned
as a PREVIEW (`metadata.artifactEditPreview`) that the user applies; applying requires the base
revision to be unchanged.

**Publishing reuses the professional path.** The Verkís logo, the navy livery, the `docx` library for
real bytes, `writeLibraryFile` + `addDocument` for the project document library, and a publication row
tying document to revision. The file name carries the title AND the new document revision. The flow
reads the artifact back before it announces anything. Measured in the built app: **publish 266 ms**
(incl. DOCX render + library write + document row + record + read-back), artifact create 10 ms,
revision 7 ms.

**Two real bugs found by building the acceptance, not by a fixture:**

- `contextBuilder` emitted `project` as a source-manifest type that the validator did not know, so
  EVERY Atlas-created artifact refused with "source manifest entry 1 names an unknown source type".
- `publish.ts` called `project_get_linked_knowledge_bases` with `projectId` when the command takes
  `id`, so every publish created a new "Skjöl — …" knowledge base instead of filing into the
  project's own — found by the native harness listing the library it had linked and finding nothing.

**Document QA on real files.** Six document shapes (2-3 page, 12-section, wide 7-column table, 90-row
multi-page table, 60-checkbox checklist, mixed narrative/table/entity) are generated through the real
renderer and inspected as OOXML: A4 geometry, symmetric 2 cm margins, header with the logo
relationship, footer with real PAGE/NUMPAGES fields, rectangular tables, checkbox runs, Icelandic
intact, `Óstaðfest` where a value is missing, live entity labels, and no executable markup in the
print path. Output: `%TEMP%/gn-artifact-qa/`.

**Gates:** tsc 0 · 2,929 unit tests passing (5 skipped, 171 files) · Rust 171 passing (7 ignored) ·
eslint 0 errors · `lint:ps1` 17 clean · v40 migration drill on a COPY of the real 50 MB database
(2 projects / 84 tasks / 35 RFIs / 38 notes / 30 communications, zero row loss, re-init idempotent) ·
native Atlas suite 28 scenarios / 254 assertions / 0 failures on the built binary · DeepSweep 1,530 findings, 0
requiring review.

Details: `CLAUDE.md` → 3.69.0 · architecture: `docs/ATLAS_ARTIFACT_ARCHITECTURE.md`.

---

## v3.68.1 (2026-09-24) — includes 3.68.0

# Lifecycle controls that work, frozen/closed projects set aside, and reasoning models bounded

**Build Date:** 2026-09-24
**Version:** 3.68.1 (3.68.0 was committed as `eefd710`; 3.68.1 is `1f6b724`)
**Build Type:** Tauri GNU (x86_64-pc-windows-gnu)
**Status:** ✅ TypeScript 0 errors · unit suite **2,790 passed across 158 files** (5 skipped) · Rust **163/163** (`cargo test --skip export_bindings --test-threads=1`, 6 ignored drills) · `lint:ps1` 17 scripts clean · eslint **0 errors** (2,348 standing `no-explicit-any` warnings) · schema v39 · release build via `build.ps1` from commit `1f6b724` → `gunnars-notebook.exe` (24.8 MB) + NSIS installer `Gunnars Notebook_3.68.1_x64-setup.exe` · **native on the built 3.68.1 binary: lifecycle acceptance 39/0, smoke 54/0, 24-scenario Atlas suite 213/0, model picker 35/0, working day 36/0, real-mailbox acceptance 17/17 (read-only, cold start, no date given)** · DeepSweep 204 canonical findings, 0 requiring review

### 3.68.0 — the independent hardening pass

- **"Frysta verkefni" / "Loka verkefni" opened and vanished.** The confirmation dialog was rendered
  inside `DropdownMenuContent`, which unmounts when the menu closes (measured: the dialog lived
  +60 ms and was gone by +235 ms). Dialogs now render as siblings of the menu; the write is read back
  and a mismatch is a failure. Native acceptance drives the REAL controls across a restart.
- **Frozen and Closed projects are set aside** in Tasks, every register, Calendar, Notes, Team,
  Capacity and the Dashboard, counted in a notice with one switch to show them; proactive surfaces
  (morning brief, autopilot, digest, Atlas snapshot) never count them. Unknown lifecycle is NOT
  hidden. A closed project reopens from its banner.
- One write predicate (seven mutators every gate had read as reads), lifecycle fail-closed on an
  unreadable project, contact-cache invalidation, focus replace-not-merge, whole-word aliases, the
  briefing watermark committed on delivery, a streamed ```action fence never shown, privacy sweep
  (real names out of fixtures and harnesses), DeepSweep reconciled reproducibly.

### 3.68.1 — found by the real-mailbox acceptance of the 3.68.0 build

- **The configured model reasoned at maximum effort on every request.** `z-ai/glm-5.3-flash`
  publishes `reasoning: {mandatory, default_effort: "max"}`. Half the analysed mail failed at exactly
  the 900-token cap (retried identically), and chat streams returned "no content" after 45–115 s.
  `boundedReasoningEffort` now asks a model that reasons by default for its lowest published effort;
  Gemini 3.1 Flash-Lite's requests are unchanged.

  | Real-mailbox sequence (5 turns) | 3.68.0 | 3.68.1 |
  |---|---|---|
  | Turn 1 (mailbox search + answer) | 71–106 s | 68 s (33 s is the Outlook walk) |
  | Follow-ups | 27–131 s each | 7.7–33.9 s |
  | Whole sequence | 303–328 s | **141 s** |
  | Mail analyses failed | 5 of 10 (at the 900 cap) | **0 of 10** |
  | Streams returning "no content" | 2–3 per run | **0** |

- An omitted `tools` no longer injects the hand-written legacy 6-tool list (JSON-only extraction,
  the planner and both Skills were being offered write tools).
- Mail analysis names its cause and does not retry a truncated request.
- Real-data harnesses strip live Telegram credentials from their COPY before boot.
- DeepSweep also covers the files over the 200 KiB gate that the editor flags.
- Cheap-model bake-off with the bound in place: `ATLAS_CLOUD_BAKEOFF_2026-09-24.md`.

Details: `CLAUDE.md` → 3.68.0 and 3.68.1.

---

## v3.67.0 (2026-09-24)

# Assistant memory, relationship intelligence, and real Outlook retrieval

**Build Date:** 2026-09-24
**Version:** 3.67.0
**Build Type:** Tauri GNU (x86_64-pc-windows-gnu)
**Status:** ✅ TypeScript 0 errors · 2,703 unit tests passing (5 skipped, 154 files) · 162 Rust tests passing (6 ignored drills) · ESLint 0 errors · `lint:ps1` 17 scripts clean · native smoke ✅ · 24-scenario Atlas suite ✅ · model-picker acceptance ✅ · **real Hekla acceptance passed against the built application and the live mailbox (read-only, cold start, no date given)**

This release began with a real failure, reproduced against the real mailbox before a line of code
was written, and ends with the built application answering the exact question that failed.

### The request that failed

> "Hekla Birna sendi mér email varðandi m-húsið og brunahólfun í kjallara. Hvað þarf ég að vita?"

The message existed, was in the Inbox, and was never found. Four independent causes, each measured
against the live mailbox:

| # | Cause | Evidence |
|---|---|---|
| 1 | **One shot** — one criteria set, one window, and `search_communications` never entered the chat's follow-up loop (its trigger was a `list_*` name prefix) | The live transcript: three attempts, no second search, then "the mailbox was not read" |
| 2 | **Flattened clues** — person + project + topic as ONE string, and the reader ANDs every word; the mail says **"M-hús"**, the user says **"m-húsið"** | `-SearchText "m-húsið brunahólfun í kjallara"` → 0; `-FromText "Hekla Birna" -SearchText "brunahólfun"` → the mail |
| 3 | **A 90-day default window** — the mail was **126 days old** | The same sender search over the default window → 0, reported as complete |
| 4 | **A coverage gate that suppressed the provider read** (`lastInboxSyncAt > sinceDate`), then described a LATER date as "earlier" | With "Það var sent 20.5.2026" supplied, the mailbox was not read — and Atlas said so |

Plus `GetDefaultFolder(6)`: Inbox only, no subfolders, no Archive.

### What was built

- **`lib/assistant/`** — the memory layer ABOVE the canonical world: identity resolution
  (`identity.ts`, an exact address beats name text; it never invents one), project aliases
  (`projectAliases.ts`, one project per key, user-only replacement), open loops (`openLoops.ts`),
  conversation focus (`workingMemory.ts`), the bounded context bundle (`contextEngine.ts`) and the
  progressive search (`progressiveSearch.ts`).
- **Schema v39** — `assistant_open_loops` (occurrence-scoped `dedupe_key`; terminal states never
  reopened by an evidence refresh) and `assistant_alias` (provenance; a user confirmation may move
  a mapping, observed evidence may not). Both are dumped and restored by the existing derived
  backup coverage.
- **The Icelandic definite-article fold** in `projectTextMatch.ts` — "m-húsið" now resolves to
  "Menningarhús" through the canonical engine; accents are never stripped.
- **Progressive provider retrieval** — clues stay separate; windows widen from a date hint out to
  730 days; passes go person+topic → person → topic → alias → subject → reference → the same
  across subfolders and Archive; bounded at 12 passes / 80 messages / 12 000 scanned / 150 s, and
  every bound is REPORTED.
- **Coverage as data** — `providerRead`, `complete`, `incompleteReason`, pages, scanned, window,
  folders — plus `metadata.insufficientEvidence`, which is what makes the chat's follow-up loop
  continue instead of ending the turn. A search that FOUND something also enters the loop, so the
  turn composes an answer instead of ending with the raw tool block (measured before the fix).
- **Open loops from validated findings only**, never beside a proposal, never from a hedged
  certainty below `likely`; `waiting_on` resolves when a LATER message in the SAME thread arrives
  from the party waited on; canonical completion resolves the rest; everything else needs a person.
- **Contact and team grounding** — canonical contact membership joined the association pipeline's
  signal set (a `contact`-tier signal, never an identification: people work on several projects),
  and the context engine merges canonical contacts with observed senders per project.
- **Outlook folder scope** — `-IncludeSubfolders` / `-IncludeArchive`, merged into ONE
  `(ms desc, entryId desc)` total order with the boundary tie group buffered whole. Verified live
  against the machine's Online Archive.

### The review pass that landed with it

A six-track review of the release's own diff found seventeen issues; all were fixed in the same
release, with the gates re-run and the acceptance re-executed against the rebuilt binary:

- **Privacy.** Test fixtures carried the live mailbox's real address (and the real patronymic in
  three files). Fixtures are synthetic now; the live identity exists only in the local acceptance
  harness's temp report.
- **`resolve_open_loop` was invisible to `writePredicate`** — sandbox mode did not block it;
  `resolve_` is a recognised write now, with the sandbox test extended.
- **Follow-up writes were not recorded in `appliedTools`**, so a write that really applied while
  composing an answer could be reported as fabricated.
- **Read-back by identity, not by window.** `communication_search` gained an `externalIds` filter,
  so a message found in a 730-day window can never render as "not yet on the record".
- **Observed aliases require the token** (≥2 messages that NAME it), and the observed write passes
  lifecycle authority.
- **A person's `deferred`/`blocked` loop state survives re-analysis** (the `lci-2` re-arm used to
  undo a deliberate hold).
- **The reference clue works**: `entityRef` resolves to a matching label and gets a ledger pass.
- **Waiting-loop names match by token** — "Jóhanna" no longer closes a wait on "Anna".
- **Deliverable-linked loops reconcile** on `delivered`/`approved`/`cancelled`.
- **One search policy**: `communications/providerSearch.ts` deleted (zero importers; it encoded
  the 90-day one-shot policy the live failure disproved).
- **One strict ISO-day parser**: `2026-02-31` is refused instead of silently searching from
  3 March.
- **The time budget is enforced inside a pass**; the focus is written only for a UNIQUE project;
  waiting-loop resolution is cached per batch and reconciliation is scoped to projects whose
  correspondence was analysed; two same-kind loops in one message stay two rows (the dedupe key
  gained an excerpt discriminator).
- **Aliases obey lifecycle authority**; dead surface removed (`forgetAlias`, `resolveAliases`,
  `clearFocus`, `loadActiveLoops`, `__resetAssistantContextCache`, `OPEN_LOOP_STATES`, the barrel,
  both unreachable delete commands).

### Acceptance against the built app

`node .e2e-tauri/atlas-acceptance-mailbox.mjs` drives the release binary against a COPY of the real
database (real configuration, real encrypted provider key; conversation history cleared so the run
is a TRUE cold start) and the real mailbox, read-only:

- Turn 1 (53.1 s) found the message **without a date** — **9 pages / ~3 754 items scanned over the
  last 365 days** — named Hekla and the topic, stored it exactly once, wrote the conversation
  focus, and closed with the "Það sem þú þarft að vita" synthesis: the decision, that nothing was
  required, what remains uncertain, and the risk of treating the answer as formal approval.
- "Þarf ég að svara henni?" → no reply needed, with the excerpt and its id.
- "Var einhver deadline?" → none in that message, plus the related mail that does mention timing.
- "Tengist þetta einhverju opnu máli hjá okkur?" → nothing recorded; honest about what is not known.
- "Hvað hefur breyst síðan við töluðum síðast?" → a grounded list of what actually changed.
- No register (RFI/task/risk) was mutated by the whole sequence; every Hekla message exists exactly
  once.

### Guards

`assistantIdentity` / `assistantProjectAliases` / `assistantOpenLoops` / `assistantWorkingMemory` /
`assistantProgressiveSearch` (the Hekla request replayed through the real strategy against a
provider mock with the reader's AND semantics) / `assistantContextEngine` / `assistantTools` /
`communicationSearch` (the tool contract: separate clues, whole-day date bounds, coverage honesty,
citation), Rust `commands::assistant_memory::tests`, the ignored `migration_drill_real_database`
(real DB copy: v39 in place, counts unchanged) and the ignored `backup::restore_drill` (4/4, 0
rejected rows), plus E2E-20/21/22 (loop creation with the hedge preserved, thread-reply resolution,
no loop beside a proposal, contact membership as a signal).

### Residual limitations (stated, not hidden)

- The model still echoes the tool block before its synthesis on the first turn; the synthesis is
  complete and closes the answer, but the block is longer than it needs to be.
- A long UUID can be mistyped by the model in prose (one truncated id was observed); the source
  link resolves nothing rather than linking to the wrong row.
- Outlook remains the only live source: Graph/OAuth is still not implemented, and Classic Outlook
  COM is required (new Outlook has no COM surface).
- Observed project aliases are learned only from association-grade evidence; anything less asks.


---

## v3.66.1 (2026-09-23) — the corrective pass: OpenRouter discovery proved in the BUILT app

3.66.0 claimed the OpenRouter search was fixed. Its helper tests agreed; the user at the keyboard
did not. This release begins with the real thing — driving the built WebView2 application through
WebDriver, typing into the real controls — and fixes what that found. No new agent, no second
mailbox, no second ledger: every fix reinforces the existing architecture.

### What the built app actually did

- Typing into the *filter field above* the dropdown worked (every spelling of GLM narrowed with its
  price), so the search **corpus** was already the whole catalogue.
- The **picker itself could not be typed into** — a Radix `Select` typeahead only jumps to items
  whose text *starts with* the keystrokes, so across 457 models `glm` looked like "not offered".
- A second unlabelled field (`or type a model id…`) **fabricated a catalogue entry** from whatever
  was typed: `glm` became a model called "glm" with no metadata, and pasting the full slug produced
  the right name with a false **"Verð ekki tiltækt"**.
- The selected model lost its real price whenever it fell outside the *filtered* list — which any
  search query causes. That is the exact "pricing unavailable" the user reported, on a model
  OpenRouter prices at $0.15/M in / $0.50/M out.

### The fix

- **One canonical model representation** (`cloudModelCatalog.ts`): id, label, author, both price
  directions (USD/1M), context, modalities, live `toolCalling`, `canonicalSlug` and
  **`metadataSource`** — so an un-hydrated row says *that*, and only a provider record with no
  usable price is described as unpriced. `formatPricePerMillion` preserves significant digits
  (`$0.0625`, not `$0.063`); no `Intl`.
- **Search the whole catalogue, limit only the RENDER**: `rankCatalogMatches` tiers exact id →
  exact label → raw substring → normalised phrase → author → all-tokens → token prefixes →
  squashed (`g.l.m` does NOT match; `5.3` ≠ `53`).
- **`ModelPicker.tsx`** (Popover + cmdk) replaces the three stacked controls: one labelled
  combobox with search *inside* the dropdown, keyboard navigation, **"Show more"** so all 457 are
  reachable without typing, and a metadata card showing the provider's own numbers. The raw id
  field is now an **advanced disclosure**, not a second search box.
- **Hydration**: a saved model missing from the catalogue is resolved through the provider's own
  search and merged; only a genuine provider miss leaves it marked un-hydrated.
- Guards: `modelPicker.test.tsx` (18 cases, a 420-model fixture with `z-ai/*` past position 300)
  and `.e2e-tauri/settings-model-picker.mjs`, which types `g`,`l`,`m` into the final binary.

### Provider-backed mailbox search

`search_communications` can now find mail that was **never ingested** — the only kind that answers
"the email Arkís sent me about the drainage issue three months ago". The ledger is searched first;
when it cannot answer, the same reader (`-SearchText`/`-FromText`/`-SubjectText`) is walked over a
bounded window, and what it finds goes through the SAME `ingestInboxMessages` exactly-once path, so
it gets the same canonical id, is never duplicated by a later poll, and is never interpreted by
the search itself. E2E-18/19 + nine reader-level filter cases.

### Chat → source

`AtlasSourceLinks` turns the `[id:…]` an answer already carries into a **"Heimildir"** chip that
opens the existing `CommunicationDetailDialog` — the ledger is asked whether the id *is* a
communication (a task id renders nothing), labels are subjects, and lookups are cached per session.
Mounted in both chat surfaces. Guard: `atlasSourceLinks.test.tsx`.

### An unrecognised project lifecycle FAILS CLOSED

3.66.0 read an unknown `lifecycle` value as **Active**. That is the wrong direction on an authority
boundary: a value that cannot be shown to mean "manage this" must not grant permission. `lifecycleOf`
now returns `'unknown'` (only `null`/`''` — the schema default — still reads Active), every
permission in `projectAuthority()` is denied for it, a dedicated diagnostic is logged once per row
per session, and the UI shows a badge, a banner and an **"Unknown state"** filter so the project
stays findable. The native harness injects `lifecycle='froze'` **directly into SQLite** (how a typo
or a hand-edited backup enters) and proves the app neither repairs nor manages it.

### Lifecycle-deferred evidence is reported as DEFERRED

`reviewNow` no longer folds a Frozen/Closed project's held-back evidence into the same count as a
not-yet-started meeting (which it then narrated as "future meeting(s)"). It reports
`deferredLifecycle` with the project names, and states that the evidence is stored, will be
interpreted on reactivation, and that this is not a failure.

### The backup drill exports a real file

`backup::write_backup_file` is the ONE production writer (`.part` → `sync_all` → rename) that
`export_backup` uses, and a new ignored drill drives the whole path against a **copy** of the real
database — `collect → write → read the JSON back off disk → restore into a fresh migrated DB` —
asserting per-table parity, the lifecycle distribution, register status distributions, the
communications/proposals/entity_links/activity counts, idempotency, **zero rejected rows**, and that
the source file is byte-identical afterwards. 3.66.0's notes recorded this half as skipped.

### Lint is green

The 15 ESLint errors reported as "pre-existing" are fixed (`let`→`const` ×4 — with the reason the
destructure cannot be partly const — an unescaped entity, six `{}` types, one generator stub whose
shape IS the point). `npm run lint` exits 0 with 0 errors.

### Two more defects the native acceptance run caught, after the fix

Both were invisible to the helper tests and both would have shipped:

- **A partial list passed as the catalogue.** The picker hydrates a saved model as soon as it
  mounts — before the catalogue arrives — and that provider search (`?q=z-ai/glm-5.3-flash`) wrote
  a 5-entry cache entry stamped as a FRESH FULL CATALOGUE. Leaving Settings and returning therefore
  showed **"6 available"** instead of 458, with the selected row reduced to a placeholder. A search
  result may still be merged (additive, never shrinking) but can never satisfy the freshness
  window: `CacheEntry.partial`. `modelCatalogCache.test.ts` replays the exact sequence, and the
  cold-cache case failed with `expected 5 to be greater than 400` before the fix.
- **Every Settings switch had no id.** `ui/switch.tsx` destructured `id` out of props and dropped
  it, so `SettingsToggleRow`'s `<label htmlFor>` pointed at nothing — a click on the label did not
  toggle and a screen reader announced an unnamed switch. Forwarded now, guarded by
  `settingsToggleRow.test.tsx`, which asks the DOM the same questions the native harness does.
- The placeholder also stopped claiming "the provider published no usable pricing" for a row that
  was merely not hydrated: only a `provider` record may say that.

---

## v3.66.0 (2026-09-23) — project lifecycle, semantic grounding, and a model catalogue you can actually search

> **Superseded in part by v3.66.1.** The OpenRouter section below describes what the source did;
> driving the built binary showed the user could still not find GLM by typing, and that the
> selected model could render a false "pricing unavailable". The cause and the fix are in the
> v3.66.1 entry above — that half of this entry should not be relied on.

A product release with one schema change, five new intelligence capabilities and one long-standing
discovery bug closed. No new agent, no new memory stack, no second communication database: every
capability reinforces the existing
`manual chat + autonomous loop → shared readers → shared ledger → shared analysis → shared proposals → shared authority`
architecture.

### Project lifecycle — Active / Frozen / Closed

The question "may Atlas manage this project?" now has one answer, in software. Schema **v38** adds
`lifecycle TEXT NOT NULL DEFAULT 'active'` (+ `lifecycle_changed_at/_by/_note`, `idx_projects_lifecycle`)
as a NEW axis beside `status`, which keeps its own meaning — collapsing the two would have silently
un-managed every existing `on_hold` project. Every existing row becomes Active by default.

- `projectLifecycle.ts` owns the vocabulary, the predicate and the refusal sentence;
  `projectAuthority.ts` reads the row FRESH at every chokepoint because "the user froze it mid-turn"
  is the race this exists to close. No cache, deliberately.
- Gated: project-scoped writes in `toolExecutor` (including register updates resolved by NAME, whose
  project only appears on the resolved row), `observeAllProjects`, the per-project loop, Mission
  execution, and proposal creation/apply on both the Mission and communication paths.
- Never gated: reading. A frozen or closed project's registers, correspondence and history stay
  searchable and explainable.
- **Evidence is still recorded** for a Frozen/Closed project — association, ledger and thread memory
  all keep working — while ANALYSIS is deferred (no cloud call is spent) and proposals are refused.
  Reactivating drains the same pending queue through the same idempotent path, exactly once.
- UI: a Frozen/Closed badge (Active gets none — a badge on everything says nothing), a banner naming
  the Atlas consequence, four confirmed transitions with an optional recorded reason, and a lifecycle
  filter plus search on the projects list so a closed project stays findable rather than hidden.

### Semantic entity grounding — the email that never says “RFI-031”

`collectEntityCandidates` used to admit a row only when the message literally contained its reference
or its full title, so the ordinary construction email — plainly about a live RFI, naming neither —
produced an empty candidate list and Atlas reported information only.

- `candidateRanking.ts` scores a project-scoped candidate set lexically: exact identifier, thread
  memory, label phrase, then token overlap weighted by how rare each shared token is in THAT project.
  Admission is a rule, not arithmetic — named, thread-linked, or **two shared content words**. One
  shared word is a coincidence ("required" appears in half of all construction email).
- Icelandic inflection is handled by a five-character stem, because the register holds `Seinkun` while
  the email says `seinkað`, and exact token equality silently misses it — a failure that looks like
  "there is nothing".
- **Thread → entity memory** is durable in schema v25's existing `entity_links`
  (`provider:threadId → rfi`), written only from VALIDATED findings, idempotent on the edge, and a
  PRIOR rather than an override: a thread once grounded to the wrong row cannot out-rank the row the
  message is demonstrably about.
- `EntityRelation` (`related | informs | answers | modifies | contradicts | supersedes`) records HOW
  the message stands to the row — a different question from `FindingKind`. `related`/`informs`/
  `contradicts`/`supersedes` never become an update, whatever `kind` the model named: "we'll answer
  tomorrow" is not an answer, and a retraction needs a person to decide.
- `containsHedging` downgrades `confirmed` to `likely` when the excerpt the model ITSELF chose hedges
  ("stefnum á", "ætti að vera", "líklega", "expect", "should be"). A hedged statement read as a fact
  is the worst mistake available here.
- Retrieval proposes; the model interprets; `findings.ts` validates that the id came from the list and
  the quote is really in the message; authority decides whether anything becomes a proposal. The
  canonical-id guarantee is untouched — the model still cannot name a row that does not exist or that
  belongs to another project.

### Read-only mailbox search — `search_communications`

A bounded read-only query over the SAME `communications` ledger the watchers write, so a message found
by search is the same row that gets analysed, cited and opened. Criteria: text, sender, subject,
project, thread, kind, date range, limit — conjunctive, `(timestamp DESC, id DESC)` so a tie group
cannot split, `LIKE` wildcards escaped with an explicit `ESCAPE '\'`. It never mutates, analyses or
re-reads the provider, and it says so in its output. Each result carries `[id:…]` (openable in the
existing source dialog), the body verbatim, and its stored analysis marked as *Atlas read it as*.
An unusable date is REFUSED rather than dropped; a provider failure is reported as a failure, never as
"nothing matched".

### Deterministic freshness, and “since we last spoke”

- `freshness.ts` decides from recorded facts (when the provider was last ASKED, whether it ANSWERED,
  how far coverage reaches) rather than a vibe: `explicit` always reads; `whats-new` may use the record
  inside a central 5-minute TTL; `since` additionally requires the coverage boundary to REACH the point
  asked about. The cursor is deliberately not treated as a clock. A failed read never licenses
  "nothing new".
- `briefingWatermark.ts` keeps a monotonic `(at, id)` mark per scope — global and per project — in
  `app_state`, so it is in the database, in the backup and survives a reinstall. It advances on
  DELIVERY, never on analysis; ties break on ID so a digest hour cannot be re-shown or dropped for
  ever; scopes do not overwrite each other.

### OpenRouter discovery — the tail of the alphabet

**Measured root cause (live catalogue, 2026-09-23):** `/api/v1/models` returns **455** models and
`z-ai/glm-5.3-flash` sorts at **index 450**, while the picker windowed the list at
`DEFAULT_VISIBLE = 300` and said nothing. Opening the dropdown and scrolling could never reach a
single Z.ai model — GLM was 150 models down, off the bottom, with no indication anything had been
withheld. `browseCatalog` now returns `{ visible, matched, total, truncated }` and the picker says
“Showing 300 of 455 models — type to search the rest”; `searchCloudCatalog` asks OpenRouter's own `?q=`
index (debounced, stale-response-guarded, additive to the cache) so a model added upstream today needs
no Atlas release to appear; matching is token-normalised across display name, id, author and
`canonical_slug`, so `GLM`, `GLM 5.3`, `glm-5.3-flash` and `zai` all find it; and LIVE
`supported_parameters` MARKS a model without tool calling instead of hiding it.

### One Settings toggle, not two

**Virkja sjálfvirkan umboðsmann** was a hand-rolled `<button>` sitting directly beside real Radix
switches — five copies in two cards, differing in size and, worse, in accessibility: a plain button
announces as a button, exposes no checked state, has no focus ring and no label association. All five
now use `SettingsToggleRow`, one row wrapping `ui/switch`, so the semantics are the primitive's.

### A pre-existing association bug, found while testing lifecycle

`ASSOCIATION_SIGNAL_STRENGTH` ranked `entity` (a row reference) ABOVE `name`, and `add()` keeps ONE
candidate per project — so a mail reading `RE: RFI-031 — Menningarhús` had its name candidate replaced
by its entity candidate, the `PROJECT_IDENTIFICATION_SOURCES` filter found nothing, the decision fell
through to the row-reference branch, and the answer came back AMBIGUOUS: a real email naming its own
project was filed as a question. Per-project numbering restarts at 001, so that is the ordinary shape of
a real email, not an edge case — and the module's own doc comment states the opposite rule. `entity`
now ranks below every project-identification source, and `communicationAssociation.test.ts` pins both
halves: the name decides when there is one, and nothing decides when there is not.

---


## v3.63.1 (2026-09-22) — the reader cap could skip mail

A reliability release for the communications pipeline, plus the Jev qualification harness.
No schema change, no new dependency, no new timer, no change to what the model is allowed to do.

### The bug: a batch cap could lose mail permanently

v3.63.0's reader returned the **newest 40** messages of its window, and the pipeline then set
`lastInboxSyncAt = now` **regardless of whether the reader had hit that cap**. An app closed long
enough to accumulate more than 40 messages therefore read the newest 40 and silently skipped the
rest for ever: no error, no gap, no way for the user to find out. Exactly-once persistence was
working perfectly — the rows were never fetched. The same shape existed in the calendar reader
(50-item cap) and in the reader's own 500-item scan bound.

- **The cursor is a coverage boundary, not a clock.** `lastInboxSyncAt` means: every message in the
  window at or before it that the source promised to expose is ingested. It advances only when a
  batch reports `complete: true`, and then only to the window's fixed upper bound — never to
  `Date.now()`. Provider error, a failed row write, a stalled continuation, the reader's enumeration
  bound and the per-cycle ceiling (4 batches / 240 records) all leave the cursor put and a durable
  `catch_up_incomplete` record behind, so the next 35-minute cycle resumes from the persisted
  continuation.
- **Total ordering, so a tie group cannot be split.** `(ReceivedTime desc, EntryID desc)` for mail,
  `(Start asc, EntryID asc)` for the calendar. A run of equal timestamps is buffered whole and sorted
  by EntryID before the page is cut, because a timestamp-only boundary loses the rest of a tie group
  — and >40 messages on one instant is a real shape (a digest hour, a mailbox replay).
- **The seven-day horizon is gone.** The window floor is the safe cursor minus a five-minute overlap,
  however far back it is; a gap is now a backlog covered across bounded cycles rather than something
  skipped at a week. Only a first-ever sync (no cursor) reads a bounded recent window.
- **The calendar** re-reads its forward window every poll and now pages it to completion within one
  poll, so a dense fortnight cannot hide its later meetings behind the 50-item cap.
  Private/Confidential meetings are filtered before a page slot is consumed.
- **Verified live, read-only**: the real mailbox paged 5 messages with `MaxItems 2` as 2/2/1 across
  three separate processes with `complete` only on the last; a 120-day calendar window paged 3 of 4
  meetings with a valid continuation. No mailbox state was written.

Guards: `outlookReader.test.ts` (the REAL scripts through their `-FixturePath` seam: 100 messages
through a 40-item cap, 100 at one timestamp, cross-process continuation, an enumeration bound that
must not report complete), `communicationCatchUp.test.ts` (the cursor policy: 100-message catch-up
across cycles, tie groups, interruption, a row that fails to persist, a multi-day closure, the
ceiling, and that only the state machine writes the cursor), `communicationSync.test.ts` (state
degradation, calendar paging, one ingestion path per source).

### The Jev qualification harness (experiment, not production)

`scripts/jev/` is isolated: a decision registry, a 72-case synthetic corpus with per-case ground
truth (61 Icelandic), the **real** deterministic engine as Baseline A, and an isolated provider
adapter that reads `TYPESAFE_API_KEY` from the environment only. `jevBenchmark.test.ts` keeps the
corpus honest (a case that the deterministic engine starts resolving fails the suite rather than
silently inflating the benchmark). Baseline A measured on the corpus: **47 canonical,
25 unresolved, 0 ambiguous, 0 wrong-project assignments**. The live run (1 smoke + 66 requests,
$0.001966, median 309 ms) **rejected Jev**: 9 correct rescues against **3 wrong-project assignments,
two at ≥0.92 confidence**, and no confidence threshold above 85.7% precision — Jev resolves on
correspondence continuity, which the product deliberately refuses to treat as identification. Full
evidence and the verdict: `ATLAS_JEV_DECISION_BENCHMARK.md`. Live calls are never part of CI, and
no runtime module imports the harness (only its own corpus test does).

---

### Needle 3 — benchmark-only, no production change

**NEEDLE 3 REJECTED** on measurable evidence, so the application version is unchanged (3.63.1) and
no production code was touched. 203 cases generated from the real `getLocalChatTools()` schemas
(71% Icelandic) were run against stock Needle 3 (20L, plus 8L/4L rungs built with the official
toolchain) and the real Qwen3.5-4B local path:

| | Needle 20L | Needle 20L (best config) | Qwen3.5-4B |
|---|---|---|---|
| Exact pass (203 cases) | 11.8% | 16.0% | **31.0%** |
| False calls on unsupported requests (of 20) | 22 | 25 | 16 |
| Icelandic pass | 6% | 4% | 25% |
| Median latency | 1,006 ms | 584 ms | 9,142 ms (115 s in production) |

Needle is 10–150× faster and 2–3× less accurate on this tool surface, calls a tool on ~80–95% of
requests that must be refused, and its confidence is anti-calibrated here (47 mistakes at ≥0.90).
No fine-tune was run: the failure is broad rather than systematic, and locally tuned weights lose
the calibrated confidence head. The harness, corpus, results and the Windows worker-crash finding
are in `ATLAS_NEEDLE3_BENCHMARK.md`; `scripts/needle/` is isolated from the runtime.

---

## v3.63.0 (2026-09-21) — Live Communications Intelligence (Ambient Atlas)

The first capability in the app that **observes**. Incoming email and calendar entries are read
(read-only, classic Outlook over COM), ingested exactly once, associated with a project
deterministically, analysed in ONE bounded cloud call, and turned into either a proposed project
update the PM approves or information worth knowing. It composes the frozen primitives: bounded
inference → a durable proposal → human approval → `toolExecutor` → `wasApplied()` → Activity. No
second executor, approval system, Activity writer, provider router or Mission engine; **no outbound
communication of any kind** — the pass is *read externally → propose internally*.

### The exactly-once boundary is a UNIQUE index, not a cursor

`communications` (schema v36) is keyed by `(provider, external_id)` — canonical provider identity
(Outlook `EntryID`), never subject/body text. Ten reads of one message are one row; a restart, an
overlapping window and a week-long catch-up all collapse onto it. The sync cursor
(`app_state.communication_sync_state`) is an optimisation: losing it costs a wider re-read and
duplicates nothing. The native harness pins this through real SQLite (one row across two ingests),
and the Rust tests replay it ten times.

### What the model is allowed to do (and what it is not)

The model returns **what it read**: a finding kind, a candidate id from the list it was handed, a
verbatim excerpt, a verbatim date phrase, a verbatim status word, a certainty. It never names a
tool, never writes arguments and never computes a date — `capabilities.ts` owns the semantic →
canonical-tool mapping and `dates.ts` resolves every phrase against the communication's own
timestamp. Validation rejects fabricated evidence outright and degrades anything unpinnable to
information: an unknown finding kind, an id outside the candidate list, a month-precision phrase
("early October"), a status the register does not use, a hedge, an RFI that is already closed.

The live run shows both halves working on real data: a `task_date_change` became a real pending
proposal (`update_task`, the real task id, 2026-09-24 — Thursday, resolved from "á fimmtudag" against
a Monday message), while an `rfi_answer` carrying no status word was **refused with a reason**
(`"" is not a status this register uses`) instead of inventing one.

### Measured cost

One representative project email: **1,912 input / 459 output tokens · 1,670 ms · $0.00117**;
a heavier first message (6,221 in / 489 out) cost **$0.00229**. Cloud-only by design — a 4B is never
asked to reason about a mailbox — and bounded at 5 analyses per cycle, 3 attempts each. Only
project-associated mail is ever analysed, so a 20-email day costs roughly **$0.02**.

### Gates

- `npx tsc --noEmit` → 0 errors.
- `npm run test` → **2,185 passed / 0 failed** (117 files, 1 skipped). New: `communicationDates`
  (19), `communicationAssociation` (18), `communicationFindings` (16), `communicationProposals` (16),
  `communicationIntelligence.e2e` (11 scenarios through the real pipeline and the real executor).
- `cargo test --skip export_bindings --test-threads=1` → 143 passed / 0 failed (11 of them new:
  exactly-once across ten ingests, unchanged re-poll is a no-op, edited content re-arms the analysis,
  a user classification survives re-ingestion, the analysis queue excludes ambiguous associations,
  re-association re-arms, an unknown association state is refused, thread context is bounded, and the
  two proposal-producer identities).
- Restore drill against a copy of the live database: 66 tables, 5,421 rows, round trip clean,
  0 rejected, and `migrate-then-restore` applied v36 on the restored copy.
- `npm run lint:ps1` → 17 scripts parse clean and are encoding-safe (the read-only Outlook script
  gained `ConversationID`).
- `npm run test:e2e:tauri` → PASS against the built binary, including the new ledger contracts.
- `.e2e-tauri/communications-live-sanity.mjs` → ✅ on the real Menningarhús project (association by
  project number, validated structured output, one durable proposal, the panel rendering it).

### Four live defects surfaced while building it

`normalizeRef('RFI-031')` strips leading zeros while the extractor pads them, so reference-based
association silently matched nothing; a project number and a register reference on ANOTHER project
are not a contradiction (per-project numbering restarts at 001, so overlaps are ordinary);
`normalizeDate` called `.toLowerCase()` on an epoch-ms date, so `update_deliverable` refused a date
the app itself produced; and `database::execute()` deadlocks when called while already holding the
connection guard. Two register status contracts were finished on the same axis: `update_rfi` now
resolves or refuses a status, and `update_deliverable` validates one at all.

**Full detail:** [`ATLAS_PM_WORKFLOWS.md`](../ATLAS_PM_WORKFLOWS.md) §5.

---


## v3.62.1 (2026-09-21) — product polish: the user does not lose their place

Patch release. No new workflow, no new agent capability, no model/provider change. Every item below
came from friction actually observed while building and testing the four PM workflows.

### One root cause behind three symptoms: a refresh must not tear the page down

`Dashboard`, `ProjectDetail` and `DeliverablesTracker` each set `loading` on EVERY load and gated
their entire content behind it — and each of them reloads on `DATA_CHANGED_EVENT`. So every write
replaced the page with a spinner and unmounted everything beneath it.

Instrumented, not inferred: a DOM property stamped on the Project Pulse card and the onboarding card
was gone after a single synthetic data-change event (the nodes were recreated), while a header on the
dashboard survived. The three consequences were all one bug:

- **the Atlas panel collapsed after a proposal approval** — the dashboard re-mounted, resetting its
  `isExpanded` state;
- **the onboarding confirmation disappeared as it rendered** — the Brief subtree was rebuilt (the
  `3.62.0` session-scoped memo that worked around this is now DELETED, because the cause is fixed);
- a register flashed to "Loading…" on every write, discarding row state mid-interaction.

The loading state is now a **first-paint gate per entity** (`loadedIdRef` / `hasLoadedRef`): a refresh
still fetches and still updates every value; it simply no longer destroys the page to do it. Navigating
to a different project still gets the loading state, because the id it tracks changes.

### Toast overlay

A bottom-right toast sat exactly where the registers keep their row-action column, so a success message
physically covered the next control (the native harness had to dismiss it before it could click — a
user should not have to). Repositioning alone only moved the problem: bottom-left covered the Atlas
panel's full-width header row, and the top-right is a project page's action buttons. The fix has two
parts:

1. **the viewport now lives in the app header band, top-centre** — the one region of this UI with
   nothing in it (the nav rail is on the left, the status controls on the right), and it sits outside
   the scrolling content, so it cannot cover a workflow control at all;
2. **the toast card is hit-test-neutral** (`pointer-events-none`, with `pointer-events-auto` only on
   its dismiss button), so a click anywhere over a toast reaches whatever is underneath. Stable
   `data-testid="toast"` / `toast-viewport` hooks were added, because the harnesses were selecting the
   viewport by Tailwind class.

Proven with a REAL WebDriver click on the register action column while a toast is on screen — no DOM
fallback, which is exactly the assertion that used to require a workaround.

### Fatal-error recovery

`main.tsx` replaced `#root` with a dead page for ANY unhandled error — including one thrown from a
click handler or a timer, which React survives completely. A working application was destroyed and the
user had to restart, with no button to press.

- It now **keeps a mounted app alive**: the error is logged (console + log viewer) and the user stays
  where they were. React render errors were already handled by App's `<ErrorBoundary>`, which offers
  Reload and Try again.
- When nothing is mounted (a boot failure, or a tree React has already unmounted) it renders a real
  recovery screen: a concise cause, "Your work is saved — nothing was lost", and **Reload
  application**. Both the render-failure and initialization-failure paths now use it instead of a raw
  stack dump.
- The message is **sanitized**: absolute paths, bearer tokens, provider key shapes and opaque tokens
  are redacted; the full diagnostic stays in the console.
- `unhandledrejection` is now recorded rather than silently dropped.

### `ai_performance_list` contract

The Rust parameter is `hours_back`, which Tauri maps from the JS key **`hoursBack`**. Anything else —
`hours_back`, `limit`, a typo — is silently ignored and the command returns its 24-hour default, so a
wrong argument name looks exactly like success. The production caller was correct; the harnesses were
not (this finding's own first report named the wrong side). Fixed at the boundary that cannot drift:
`ipc.aiPerformance.list(hoursBack)` is now the one way to call it, `PerformanceMonitor` uses it, and a
native check proves the window is real — `hoursBack: 0` returns nothing while `hoursBack: 24` returns
the row just written.

**Gates:** `npx tsc --noEmit` 0 errors · full Vitest **2,100 passed** (112 files) · `lint:ps1` clean ·
release build via `build.ps1` (3.62.1) · **five** native harnesses PASS, including new continuity,
recovery and contract checks. No NEW eslint errors.

### Backlog items closed by this release

- Atlas panel collapsing after approval — **fixed** (root cause, not symptom).
- Toast overlaying the row action column — **fixed** (position + hit-test neutrality).
- Generic global fatal-error UX with no recovery — **fixed**.
- `ai_performance_list` argument mismatch — **fixed** and now guarded.
- Onboarding confirmation lost to its own refresh — **fixed at the cause**; the workaround removed.

---

## v3.62.0 (2026-09-21) — Project Onboarding, and the cloud test seam corrected

**Branch:** `feature/atlas-pm-workflows`. Catalogue: [ATLAS_PM_WORKFLOWS.md](../ATLAS_PM_WORKFLOWS.md).

### Part A — the cloud test seam (test infrastructure; no production routing change)

The v3.61.0 finding "the certification harnesses have never exercised a CLOUD provider" is now
**fixed and proven**. Two independent defects, both invisible because the local seam kept answering:

1. **The switch wrote the wrong owner.** `aiProvider`/`cloudProvider` have exactly one durable owner —
   the SQLite `settings` row (`settings_update`, what the Settings UI calls). The renderer store is a
   cache, re-synced FROM SQLite by `ChatInterface` on every boot, so the old localStorage write was
   reverted and `cloudAvailable()` stayed `false`. Measured: `aiProvider` came back `ollama` after the
   refresh, while the endpoint field (which exists only in the store) survived — the exact signature.
2. **The fake server had no CORS headers.** The cloud adapter `fetch`es from the RENDERER, so browser
   policy applies; the local seam is a Rust-side HTTP call, which never needed CORS. Without the
   headers the cloud attempt failed as `Failed to fetch` **before any request was sent** — while the
   local seam kept returning the queued replies, hiding it completely.

`switchToCloudFake` now writes both owners (they are the same two places the app reads, agreeing),
handles the JSON + `Authorization` preflight, and **verifies the switch from inside the running app**,
throwing if the provider did not actually change. `switchToLocalFake` restores the suite's default, so
the twenty scenarios written against the local boundary keep testing what they were written for.

**Non-vacuous proof** — `.e2e-tauri/cloud-seam-regression.mjs`, with BOTH seams on separate ports
(cloud = `customEndpointUrl`, local = `GNN_LLAMA_BASE_URL`): a fresh install is not on cloud; after the
switch the running app IS on cloud; a cloud-only Skill reaches the CLOUD seam carrying the cloud
adapter's model id; the LOCAL seam receives zero of the review; switched back to local the same Skill
makes no provider call at all and says so. It fails against the previous behaviour.

**A false assertion the fix exposed.** Part 10 claimed the cloud path while reading only the markdown
tool catalogue in the system prompt — so it had been passing on the LOCAL prompt. It now reads the
native `tools` array *and* the catalogue, and identifies the chat turn by the user's own message
rather than "the newest request" (the app emits health-check traffic of its own). Part 25 now runs on
the real cloud path and asserts the CLOUD adapter's model id on the request.

### Part B — Atlas Project Onboarding ("What should Atlas monitor?")

A fourth PM workflow, and the deterministic front door the other three lacked.

- **Deterministic candidates** (`lib/onboarding/monitoringCandidates.ts`): open deliverables and
  unresolved RFIs, through the SAME predicates the workflow doors use, so terminal rows can never be
  offered by one and hidden by the other. Ordered overdue → due inside the window → dated → undated,
  with a stable tiebreak. **Recommended now** uses the same 7-day window Project Pulse uses (no third
  deadline system); everything else open is offered under **Other items**. Bounded to 8 per group with
  the TRUE totals always shown and `truncated` when cut.
- **Facts, never a score**: *"Issue date passed 2 days ago · Still in Internal review"*.
- **Already monitoring** rows are shown without a checkbox, via the shared `findActiveMission`.
- **`AtlasMonitoringSetup` card** on the Brief tab: per-row selection, `Select all` scoped to the
  group actually shown, `Monitor selected (n)`, and a truthful per-item outcome.
- **One creation path**: every row goes through `startDeliverableIssuanceMonitoring` /
  `startRfiResolutionMonitoring` — the very functions the row buttons call — so duplicates are
  re-checked at WRITE time and refusals are reported, never narrated as success. No rollback of
  successes.
- **Read-only until the button** (asserted natively). Pulse hands off with a `Set up monitoring` link
  when Atlas owns nothing, creating nothing itself.
- **A one-shot confirmation that vanished as it rendered** — measured: the data-change refresh
  remounts the Brief subtree, so the per-item outcome was wiped instantly. It now outlives the
  remount (a session-scoped memo); the durable evidence was never at risk.

**Native proof** (`smoke.mjs`, no model seam — onboarding is entirely deterministic): candidates are
this project's only (a decoy project holds the identical codes and numbers), terminal rows are
excluded, overdue ordered before due-soon and the reason is a stated fact, ticking boxes creates
nothing, `Monitor selected` creates exactly the recommended four with canonical ids and no frozen
deadlines, the card then shows them as Already monitoring with no checkbox, a row that gained a Mission
between listing and applying is refused as a duplicate (one live Mission), an empty project shows a
positive empty state with no button, and the Pulse hand-off lands on the same project creating nothing.

**Gates:** `npx tsc --noEmit` 0 errors · full Vitest **2,087 passed** (111 files, +18) · `lint:ps1`
clean · release build via `build.ps1` (3.62.0) · **five** native harnesses PASS. No NEW eslint errors.

---

## v3.61.0 (2026-09-21) — Project Pulse: the read-only cross-register review

**Branch:** `feature/atlas-pm-workflows`. Catalogue: [ATLAS_PM_WORKFLOWS.md](../ATLAS_PM_WORKFLOWS.md).

**Architecture decision.** Project Pulse is a third **ordinary code-defined Skill**
(`src/renderer/lib/skills/projectPulse.ts`, `bounded_inference`), registered in the existing registry
and run by the existing `runSkill()` executor. The registry, executor, validator, renderer
convention, `run_skill` tool, Routine→Skill path and the registry-derived `AtlasReviews` surface all
already existed. **No foundation architecture changed** — no provider routing, Skill executor,
Mission lifecycle, Activity storage, semantic events, approval path or scope code.

Reusing the loop's `observeProject()` as the snapshot source was considered and rejected on
evidence: it is the LOOP's collector (reads emails, meetings, COs, submittals, procurement,
coordination), computes a `healthScore`/`urgencyScore` this procedure must not surface, has no
Mission/Inbox/"completed this window" data, and reports no totals — so 14 overdue tasks would read
as the 5 shown.

**What shipped**

- **Deterministic snapshot** (`buildPulseSnapshot`) built from the project's own rows through the
  shared status predicates, the Mission list and unresolved `atlas_activity`. Bounded to 18
  candidates with the whole-project counts always carried (`truncated` on screen); "one problem is
  one item" via canonical-key merging of Mission attention, Inbox attention and register facts.
- **Project isolation asserted twice** — project-scoped queries AND an `inProject` filter on every
  read, so no other project's row can contribute a count, fact or reference.
- **Cloud-only, reference-validated synthesis** (`OpenRouter → Gemini Direct`,
  `Gemini 3.1 Flash-Lite`): the model returns keys + reasons, every key must exist in the snapshot,
  one bounded retry for invalid output, then a truthful deterministic fallback.
- **No local (4B) synthesis by design**; on the fully-local stack the review is deterministic and
  makes **zero** model calls — asserted natively by inspecting the captured request bodies for the
  evidence packet.
- **Read-only**: native proof captures every row's `id:updatedAt:status` before and after a run.
- **`ProjectPulseCard`** on the project Brief tab: `Run Pulse`, the structured review with
  open-record actions using existing project-tab routes, and `Schedule weekly` built on the EXISTING
  `schedule_reminder` + `recurrenceType: weekly` contract (no scheduler built).
- **One render dispatch.** `skills/index.ts` now owns `renderSkillResult(skillId, output, {quietWhenEmpty})`.
  It previously existed twice (an inline ternary in `toolExecutor.ts` whose own comment claimed there
  was only one) — adding a third Skill would have rendered `project_pulse` as raw JSON on the
  interactive path. `quietWhenEmpty` preserves BOTH legitimate behaviours: a standing commitment goes
  quiet when it finds nothing, an explicitly-requested review always renders in full. (Caught by the
  existing `projectNameAmbiguity` test, which is exactly what it is for.)
- **Local budget raised 16500→17000 with `DEFAULT_LOCAL_CONTEXT_CHARS` 18500→19000** — in lockstep, so
  the 2,000-char slack that IS the RAG budget is unchanged. The guard said so by name, as designed: the
  third Skill's routing block took the local directive to 16,751.

**Native proof**

- `smoke.mjs`: Project Pulse on a project with an overdue task, due/overdue RFIs, a due and a
  delivered deliverable, a high risk and two Missions — this project's work only (a decoy project
  holds the same titles and codes), priorities + register summary rendered, no raw UUIDs, **no
  register written**, an item opens through the existing tab route, and the offline review discloses
  its limitation rather than showing an empty page.
- `atlas-e2e.mjs` Part 25 (suite now **24 scenarios**): the same, plus the proof that the review
  never sends its evidence packet to a model (§30), and `Schedule weekly` persisting exactly one
  weekly Routine bound to the canonical project with `skillId: project_pulse`.
- `atlas-e2e-routine-skill.mjs` extended with a third project: the real **startup tick** evaluates a
  due weekly `project_pulse` Routine through the one executor, names that project's own work (and
  not the sibling's), records the finding on the existing Activity ledger, and advances the occurrence
  from the same weekly rule.

**Live-cloud sanity (one representative run, copy of the real database, no fake seam)**

| metric | value |
|---|---|
| provider → model | `openrouter` → `google/gemini-3.1-flash-lite` |
| input tokens | **2,135** |
| output tokens | **362** (total 2,497) |
| provider latency | **2,100 ms** |
| end-to-end wall clock | **4,323 ms** |
| cost | **$0.00108** |
| result | a real synthesis naming the project's own live pressure (unanswered RFIs + a high risk) |

Script: `.e2e-tauri/pulse-live-sanity.mjs` (opt-in; never part of the deterministic suite).

**Gates:** `npx tsc --noEmit` 0 errors · full Vitest **2,069 passed** (110 files, +23) · `lint:ps1`
clean · release build via `build.ps1` (3.61.0) · four native harnesses PASS · one live-cloud run. No
NEW eslint errors (the 7 `prefer-const` errors in `toolExecutor.ts` are identical at the baseline).

**New finding — the certification harnesses have never exercised a CLOUD provider.**
`switchToCloudFake` writes `aiProvider: 'openrouter'` into localStorage, but the settings store
reverts it on boot (`aiProvider` measured as `ollama` immediately afterwards), so
`cloudAvailable()` is false for the whole suite. Every Skill "cloud" reply in Parts 10–24 has in fact
travelled the LOCAL seam (`GNN_LLAMA_BASE_URL` → fake server), and `project_pulse` — which
deliberately has no local branch — was the first Skill to expose it. The suite's deterministic
coverage is unaffected; its *cloud-branch* coverage was illusory. Recorded rather than fixed (the
harness switch is not this workflow's product code), and the cloud branch is now covered by the
unit tests plus the live run above.

> **CORRECTED in v3.62.0:** this was fixed, not just recorded — the seam had a second cause (the fake
> server sent no CORS headers, so the renderer-side cloud `fetch` failed before any request) and the
> switch is now authoritative and verified. See the v3.62.0 entry, and
> `.e2e-tauri/cloud-seam-regression.mjs`. The statement above describes the state as at v3.61.0.

---

## v3.60.0 (2026-09-21) — RFI Resolution Control: the second PM workflow on the frozen foundation

**Branch:** `feature/atlas-pm-workflows`. Catalogue: [ATLAS_PM_WORKFLOWS.md](../ATLAS_PM_WORKFLOWS.md).

**No foundation architecture changed.** No new Mission engine, evaluator, provider routing, Skill
executor, semantic event, Activity writer, proposal policy or approval path. The `rfi_resolution`
Mission type, its evaluator, `rfi_impact_review`, the 3-day warning window,
`mission.needs_attention` / `.completed` / `.blocked`, auto-resolution, the bounded
`create_follow_up_task` proposal and the approval gate with `wasApplied()` truth are all the
certified v1 primitives, unchanged.

**What this workflow added:**

- **`Monitor` on the RFI row** — in the project's Uppf. tab and in the cross-project `/rfis` log
  (`lib/autonomousAgent/rfiResolution.ts`). Deterministic: canonical project + RFI id + label read
  off the clicked row. No model, no name resolution, no active-page ambiguity.
- **ONE duplicate policy, two workflows.** `missionMonitoring.ts` now owns
  `findActiveMission` / `missionMonitoringState` / `pickMission`, keyed by Mission kind;
  `deliverableIssuance.ts` delegates to it and `rfiResolution.ts` uses it, so the second workflow
  did not produce a second copy of an identity rule. The `create_mission` tool uses it too.
- **The shared Atlas cell.** `components/registers/AtlasMonitoringCell.tsx`, extracted from the
  deliverables register and used by RFI tracker + RFI log, with the status badge and the responsibility
  indicator in separate cells in every register.
- **The RFI type now derives its deadline.** The evaluator reports the row's live `responseDue` as
  `derivedDeadlineAt` — an existing, documented field of `MissionTargetEvaluation` that only the
  deliverable type used. Without it an RFI Mission could never deadline-escalate, only
  impact-escalate. Nothing is frozen onto the Mission, so re-dating the RFI is followed.
- **Impact attention names REAL work.** `intentRunner` keeps the validated finding's
  `affectedTaskIds`, resolves them against the project's canonical task rows, and
  `missionAttentionText.describeImpactDetail` composes the clause. A model never names a task, and a
  raw UUID cannot reach the sentence.
- **One combined reason.** Deadline and material impact now produce ONE sentence and ONE Inbox item:
  *"RFI-031 — Foundation detail clarification is still Under Review. The response deadline is in 2
  days, and it may affect "Steypuvinna" (due 25.09.2026) — a likely material impact."*
- **The door is the evaluator's own classification.** `isResolvableRfi` refuses `answered` / `closed`
  / `rejected` / `cancelled` (no resolution work left) and keeps UNKNOWN statuses monitorable, using
  `isOpenRfi`/`isAnsweredRfi` rather than a second status list. `isAwaitingResponse` was deliberately
  rejected: it is an allow-list, so it would refuse a row the evaluator would happily monitor.
- **Commitments resolves deadlines for both Mission types** (the deliverable-only lookup left RFI
  Missions showing no date).

**Two wiring defects fixed (same class as the v3.59.0 deliverables gap, both evidenced):**

1. **Neither RFI register derived the semantic event.** `RFITracker` and `RfiLog` wrote through raw
   IPC with no before/after status, so `rfi.status_changed` was never emitted from a register edit —
   a Mission watching the RFI could not complete until the fallback sweep. Both the project form and
   the `/rfis` form now pass `projectId` + `previous/current status`, exactly as `update_rfi` always
   has. The **bulk** status action emitted one identity-less `{ id: '' }` for the whole batch —
   invisible to every watcher — and now emits one event per row that landed.
2. **A benign browser warning destroyed the whole application.** `main.tsx`'s global `error` handler
   replaced `#root` with a dead error page for ANY unhandled error, including the browser's
   `ResizeObserver loop completed with undelivered notifications` layout warning — reproduced by the
   native harness simply closing an ordinary dialog (`Application Error`, zero tabs, zero rows, hash
   intact; refresh was the only recovery). Real render errors are already caught by App's
   `<ErrorBoundary>`; that specific benign warning is now logged and ignored.

**Native proof (Part 24 of `atlas-e2e.mjs`, 23 scenarios total).** Real desktop UI, real
IPC/SQLite, deterministic model boundary: setup + badge + canonical id + no frozen deadline +
impact substep enabled + sibling project untouched → duplicate prevention after remount →
Commitments (label, Monitoring, response date) → **analysis unavailable** (both bounded attempts
fail) leaves the Mission Monitoring with no attention and no task → **none-impact** leaves a far-off
RFI silently Monitoring with no Inbox noise → **material impact + deadline** produces exactly ONE
attention item naming the real task and the deadline, with no raw ids → **approval** creates exactly
one follow-up task, leaves the Mission `needs_attention` and the RFI status untouched → the RFI's own
`answered` completes the Mission, auto-resolves the Inbox item and records history → a later `closed`
change never reactivates it.

**Cost.** No live provider call was made in this run: the workflow was proven at the already-validated
Skill boundary, per the brief's own instruction to keep the native gate non-flaky and keep any live
cloud sanity separate. The last certified live measurement of a representative `rfi_impact_review`
run remains **≈$0.00235** on `gemini-3.1-flash-lite` (Foundation v1 certification); it was **not**
re-measured here and is quoted as a reference, not as new evidence. Observed in this run: one bounded
review per evaluation, and exactly two attempts on invalid output when the analysis was unavailable.

**Gates:** `npx tsc --noEmit` 0 errors · full Vitest **2046 passed** (109 files, +42) · `lint:ps1`
clean · release build via `build.ps1` (3.60.0) · four native harnesses PASS. `eslint` reports no NEW
errors; the 8 pre-existing `prefer-const` / `react/no-unescaped-entities` errors in
`toolExecutor.ts` / `AtlasCommitmentsSection.tsx` are identical at the baseline.

**Not built (deliberate):** bulk monitoring, external chasing (email/Teams/Telegram to project
parties, automated RFI responses), a configurable warning window, and any RFI-specific provider
choice.

---

## v3.59.0 (2026-09-21) — Deliverable Issuance Control: the first PM workflow on the frozen foundation

**Branch:** `feature/atlas-pm-workflows`, cut from `atlas-agentic-foundation-v1-2026-09-21` (3.58.5).
Workflow catalogue: [ATLAS_PM_WORKFLOWS.md](../ATLAS_PM_WORKFLOWS.md).

**No foundation architecture changed.** No new Mission engine, evaluator, provider routing, Skill,
semantic event, Activity writer, proposal policy or approval path. The `deliverable_issuance`
Mission type, the 3-day warning window, `mission.needs_attention` / `mission.completed` /
`mission.blocked`, auto-resolution, the bounded `create_follow_up_task` proposal, the approval gate
with `wasApplied()` truth and the Inbox projection over `atlas_activity` are all the certified v1
primitives, unchanged.

**What was missing was setup, display and one wiring link:**

- **`Monitor issuance`** on the deliverable row (new Atlas column in `DeliverablesTracker`) starts
  the Mission deterministically — canonical project + deliverable id + label read off the clicked
  row. No model, no name resolution, no active-page ambiguity (`lib/autonomousAgent/deliverableIssuance.ts`).
- **One responsibility per deliverable.** An existing live (pending/paused, non-terminal) Mission
  is reported instead of duplicated; the row shows an Atlas badge (`Monitoring` / `Needs attention`
  / `Completed` / `Blocked`) in its OWN cell, never in the Status column. The same guard was added
  to the `create_mission` tool path, so chat and UI cannot produce two responsibilities.
- **The deadline is derived, never frozen.** The Mission stores no `missionDeadlineAt`; the engine
  keeps reading the deliverable's live `plannedDue`, so re-dating is followed automatically.
  Commitments now shows that date (previously it showed `fireAt`, the next evaluation — which reads
  as a due date and is not one).
- **PM-facing attention wording** (`lib/autonomousAgent/missionAttentionText.ts`): *"AF-102 —
  Burðarþolshönnun: due in 2 days and still in Internal review — issuance deadline approaching."*
  The old sentence named neither the date, the distance nor the state. `deliverable_issuance` gets
  the richer form; every other Mission type keeps its exact previous sentence.
- **Navigation reuse, not new routing.** Inbox attention rows, the proposal block and Commitments
  Mission rows open the deliverable through the existing `/projects/:id?tab=deliverables` deep link
  (`entityType`/`entityId` were already persisted by the engine and never read).
- **The register now derives the semantic event.** `DeliverablesTracker` wrote straight through
  IPC, so a status change made there emitted no `deliverable.status_changed` — completion waited
  for the fallback sweep. It now emits through `emitDataChanged` with before/after status, exactly
  as the `update_deliverable` tool path always has. Same event, both writers.

**Deliberately not built:** bulk monitoring (no established "which deliverables qualify" concept),
a View-Mission route (Commitments is a panel; the register shows the state), configurable warning
windows.

**Native proof.** `.e2e-tauri/smoke.mjs` gained a Deliverable Issuance Control scenario driving the
real desktop UI: monitor → Mission exists (canonical id, no frozen deadline, decoy project in the
same code untouched) → duplicate prevention after remount → Commitments shows label + Monitoring +
due date → status change escalates via the real semantic event → Inbox item is dated and
status-aware with a proposal → Approve creates exactly ONE task and the Mission stays
`needs_attention` → `delivered` completes it and the Inbox item auto-resolves with history retained.

**Gates:** `npx tsc --noEmit` 0 errors · full Vitest **2004 passed** (108 files, +42 tests) ·
`lint:ps1` clean · release build via `build.ps1` · four native harnesses PASS. `eslint` reports no
NEW errors; the 8 `prefer-const` / `react/no-unescaped-entities` errors present in the tree are
identical at the baseline (verified by linting the `HEAD` copies) and were left alone.

**Findings (evidence-backed):**

- **Approving a proposal does not preserve the Atlas panel's expanded state.** Verified natively:
  the panel's `aria-expanded` flips `true → false` across the approve while the Activity ledger is
  untouched (`mission.needs_attention` still `requiresAttention=true, resolvedAt=null`). Pre-existing
  dashboard re-render behaviour, not introduced here; the harness re-opens the panel.
- A transient toast (bottom-right, `z-50`) genuinely overlays the deliverables action column; the
  harness dismisses toasts before clicking, and falls back to a DOM click only when a real click is
  intercepted (logged when it happens).

---

## v3.58.5 (2026-09-21) — Atlas Agentic Foundation v1 certified

The architecture programme closes. Local, Cloud and Hybrid are certified, and the behaviour-hardening
pass that closed the remaining Cloud/Hybrid limitations is in this build. Baseline:
[ATLAS_FOUNDATION_V1.md](../ATLAS_FOUNDATION_V1.md); history:
[ATLAS_EVOLUTION_PLAN.md](../ATLAS_EVOLUTION_PLAN.md).

**What a user gets**

- **A reliable, project-aware Atlas.** The assembled context now names the project you actually have
  open, so "this project" means *this* project — and it no longer answers with a sibling's name.
- **Local, Cloud and Hybrid modes.** One local model on llama.cpp, one cloud model
  (`Gemini 3.1 Flash-Lite`), and a Hybrid router that decides per turn.
- **Hybrid no longer stalls on first use.** An interactive turn with no local latency history used to
  spend ~128 seconds on the CPU model; it now answers in about a second and switches to local once
  the local model has been measured.
- **Background commitments and Routines** — recurring work that runs on its own cadence.
- **Semantic watches** — a commitment that reacts to what actually happened in the project, with a
  durable trace even when the external push fails.
- **Missions** — `rfi_resolution` and `deliverable_issuance`; completion is decided by project state,
  never by the model.
- **Activity and Inbox** — what Atlas did and noticed, with acknowledgment kept distinct from
  resolution.
- **Approval-gated follow-up actions** — a Mission can propose exactly one `create_follow_up_task`,
  with the exact arguments frozen and revalidated at approval; nothing is blanket-authorised.
- **Provider fallback** — `OpenRouter → Gemini Direct` for provider-level failure, proven not to
  duplicate an executed mutation.
- **Improved Cloud grounding and Skill execution** — the two professional procedures
  (`deadline_review`, `rfi_impact_review`) are now invoked reliably, and a review request can no
  longer turn into an unrequested write.

**Notable fixes in this build**

- Native function-call failures (`MALFORMED_FUNCTION_CALL` / `finish_reason=error`) that failed
  roughly one in three action-shaped turns on **both** providers: the surfaces now state that native
  function calling is invalid, and a bounded retry covers only failures *before* any output.
- `list_events` sent `YYYY-MM-DD` strings to a command that takes epoch milliseconds.
- An ambiguous project reference could still write to the active project — the culprit was the
  no-model regex fast path, not the model.
- A review-only turn could create an unrequested risk.
- Gemini cost accounting was materially wrong (no Gemini 3.x pricing existed, streams counted output
  only, and no input/output split was stored).

Full detail: the `v3.58.5` entry in the project's git history and
[`ATLAS_EVOLUTION_PLAN.md`](../ATLAS_EVOLUTION_PLAN.md) → "Atlas Agentic Foundation v1 — COMPLETE".

---

## v3.52.0 (2026-09-11) — a failed request recorded as a success

Fifth report on the same RFI, and the first where Atlas said nothing at all.
Asked four times in three minutes to close "Ítrekun: Breytingar á samningi - JAR
og BUR", the chat produced four completely empty bubbles while the AI requests
panel showed `google/gemini-3.1-flash-lite · openrouter · 0ms · - · - · Tókst`.

Every previous round was a wrong action. This was an invisible failure — nothing
to correct and nothing to read.

The token column is the evidence: it is computed from the raw provider output
before `agentController`'s action-block suppression, so a blank count means
OpenRouter returned a 200 stream carrying zero content deltas.

Four defects made that silent:

`openRouterService.streamChat` wrapped its whole SSE body in one `try` whose
catch re-threw only messages starting with `OpenRouter API error:`. The
`finish_reason: "error"` check throws `OpenRouter model error (…)`, so the one
check written to catch an in-stream model failure was swallowed into
`console.warn('Failed to parse SSE line')`. The parse guard now guards only the
parse, as `geminiService` always did.

OpenRouter had no "stream produced nothing" guard at all, while `geminiService`
has always ended with one — the same provider failure was loud on Gemini and
silent on OpenRouter, the default. Propagated.

Both the cloud and local stream paths reported an empty response only when
`isHeavyTier`, so document analysis explained itself and ordinary chat did not.
Now every tier does, exempting only a turn answered purely by a native tool call.

And a streamed request recorded `0ms` and `success` by construction: both cloud
adapters called `trackAiPerformance` from a `finally` wrapping an operation that
resolves instantly, so the duration timed the building of a literal and a stream
that had just thrown still logged success before the outer catch logged a
contradicting failure. `recordStreamPerformance()` records the real elapsed time
and the real outcome, once. The panel that exists to diagnose this was reporting
the failure as a success.

Not wrong, though I first thought it was: the empty answer did not latch.
`getContext` already filters empty messages on reload, so `content: ''` was never
replayed. The four attempts were the same request failing the same way four
times. The push is guarded anyway and now logs `appWarn`.

This does not itself close the RFI. It makes the next attempt say why it failed,
in the chat and in the app log, in the provider's own words.

## v3.51.0 (2026-09-11) — the follow-up loop was asked to act and given no tools

Third report on the same RFI, on 3.50.0, with a transcript clean enough to be
conclusive. Atlas ran `list_rfis` and answered "I will now close the RFI with ID
5304ff6a-… titled …" — and closed nothing.

Unlike the v3.48.0 fabrication this was not a lie: it is future tense, so
`claimCheck` correctly let it pass. It was an intention the turn had no means of
carrying out.

`PHASE 3: ITERATIVE TOOL LOOP` built its system prompt with
`buildAtlasAgentPrompt` — `ATLAS_IDENTITY` plus a one-line role, carrying no
catalogue and no schemas. Its instruction said "take the next action if one is
needed, using the available tools" while advertising zero tools, so it could
only ever produce prose; `parseToolCalls` found nothing and the prose became the
answer. The loop that exists to turn "list → then act" into an action was
structurally incapable of acting.

It now reuses the turn's own `finalSystemPrompt` (already built, so free),
carrying the catalogue as narrowed for this turn including the v3.50.0
write-kind constraint — so the follow-up sees `update_rfi` and cannot see
`create_rfi`. And it runs on the model the turn was routed to:
`ollamaService.executeChatRequest` was hardcoded, so a cloud turn handed the
step that performs the write to the 4B.

`claimCheck` gained `announcedOnly`, distinct from `fabricated`. It requires
immediacy ("now", "núna") rather than any future tense, and a conditional
("þegar þú staðfestir") vetoes it — a model correctly waiting for confirmation
must never be punished for it.

## v3.50.0 (2026-09-11) — "Lokaðu RFI" reached create_rfi

Reported live. Asked to CLOSE a named RFI, the model called `create_rfi` — it
tried to bring a new RFI into existence instead — and failed only with "Error:
could not find project. Provide projectId directly."

That error is the only thing that prevented a duplicate row on a live ÍST 35
register, reported as a success. `update_rfi` needs no project at all: it
resolves by rfiNo/subject through `resolveRegisterTarget`, so the right tool
would simply have worked.

"Lokaðu" is not ambiguous to the app. You cannot close a row that does not
exist, and you cannot "búa til" one that already does — a certainty a regular
expression can establish, and leaving it to a 4B's tool choice is the same
mistake as leaving it an id to guess.

`TurnIntent.writeKind` classifies WHICH write from the imperative, and
`applyWriteKindConstraint` removes the verb the turn provably cannot need. It is
a CORRECTNESS constraint rather than a budget one, so it applies to cloud as
well and runs even when the full catalogue is sent — applied last, so the
full-catalogue fallbacks cannot quietly re-offer the impossible verb. Both
directions are filtered, because a create that should have been an update
duplicates a row and an update that should have been a create edits one nobody
meant to touch.

The safety valve is ambiguity: when both verbs are named ("lokaðu RFI-004 og
búðu til verkþátt") nothing is narrowed. The floor is not exempt — `create_task`
on a "lokaðu" turn is the exact shape that produced this bug.

## v3.49.0 (2026-09-11) — "can the 4B finish it?" was the wrong question

v3.46.0 routed hybrid on the SHAPE of the work and said the weights were
"reasoned, not measured". v3.47.0 made local turns visible in the AI-requests
panel. One day of real use produced the measurement and overturned the premise:
local turns took **90.9s, 170.1s, 183.4s, 269.4s, 271.0s**; cloud took
**0.7–1.7s at $0.0001**. Two orders of magnitude.

Worse, the local turn blew the TTF deadline, the user watched nothing for 45s+,
and the existing stall handler fell back to cloud anyway — so routing an
interactive turn to local bought a long wait AND a cloud call.

`routeTurn` is now latency-aware, using `ttfEma`'s real per-machine first-token
measurements rather than opinion: when the measured EMA exceeds a 15s
interactive budget and cloud is configured, hybrid goes to cloud whatever the
shape. Nothing is hard-coded to a verdict — a GPU box keeps its work local
automatically, and the reason names the measured latency. An explicit
local-only choice still wins, and with no cloud credentials hybrid stays local:
slow beats nothing.

The 15s budget is a judgement about human patience, labelled as such in the
source so it is argued with rather than trusted. The 4B's real home is the
autonomous loop — which is where those 90–271s turns came from — where latency
costs nothing; `autonomousAgentEngine` decides that separately and is untouched.

**The loop's confirmation questions had no quality gate.** `alertQuality` was
applied to outbound alerts only, while the "ask" flow's approval-card question
is equally model-authored and shown directly to the user. The live Ölgerðin loop
produced "setja yfirferðarhæfi (revise) á alla 5 stöðluðar verkefnisstökvör um 8
daga óuppfættið" — "verkefnisstökvör" and "óuppfættið" are not words.
`plan.question` now passes `validateAlertMessage`; suppressing beats word-salad,
because the loop re-observes and re-phrases next cycle. The gate is imported,
not reimplemented.

## v3.48.0 (2026-09-11) — Atlas claimed to close an RFI it never touched

The worst failure this app has produced, reported live on the Menningarhúsið
register. Asked "Lokaðu RFI — Ítrekun: Breytingar á samningi - JAR og BUR",
Atlas answered "Done — updated RFI #1024 (subject: 'Samræma
samningaútreikninga', status changed to closed, response recorded as …)".

Every particular invented. No RFI #1024. No row with that subject. No response
written. The real row stayed `under_review`, and the user found out by opening
the register.

**No tool was called at all**, which is why every existing guard missed it:
`wasApplied()` needs a tool result to inspect, `buildNaturalConfirmation` only
shapes words around one, `targetResolution` never ran, and the single existing
no-tool-call fallback covers RETRIEVAL intents only — so a WRITE intent answered
with fluent prose streamed through as a confirmation. On a contractual register
that is the most damaging thing the app can do.

New `atlasRuntime/claimCheck.ts` fires only when all three hold: the user asked
for a change, the answer ASSERTS a completed one, and no write tool applied. All
three are needed — dropping any one flags legitimate advice, a read turn, or
every successful write. Past tense and participles only, because Icelandic
infinitives ("loka", "uppfæra") appear in advice AND in the user's own request;
the live third attempt used the participle form ("Lokið RFI — …") and is a test
case. A read tool does not excuse a missing write: that attempt really did call
`list_rfis` twice, dumping 33 rows, and changed nothing.

**`shouldEscalateAfterLocal` was dead code — shipped in v3.46.0 exported,
unit-tested and documented as "the half that was missing entirely", wired to
nothing.** The "built but nothing reaches it" pattern, committed while writing
the section that names it. Now wired: a fabricated claim on hybrid escalates to
the cloud model once. Guard: `atlasRuntime.test.ts` asserts every decision the
runtime exports is actually CALLED.

**The same hole was open on Telegram**, which is where it matters most — a PM
works from site. `routedChat` hands text to Rust, which parses action blocks and
runs them through the tool bridge, so a reply with no action block dispatches
nothing. The same check now runs at all three exits (cloud, local, fallback),
skipped only when the reply genuinely carries an action block. One
implementation, imported — two copies of a safety rule drift.

**Telegram and ZeroClaw verified intact** across the v3.46/3.47 model-mode work:
`routedChat` and `chat_via_renderer` untouched, writes still route through
`toolExecutor`'s resolution and `wasApplied` guards, `oneAssistant`/`aiRouting`/
`cloudFallback` green. Recorded difference: that path keeps "cloud if configured,
else local" rather than `routeTurn`'s shape-based routing.

**`cargo test` must run single-threaded.** `coordination_full_round_trip` fails
intermittently in parallel (1 pass / 2 fail over three runs) and passes 72/72
every time with `--test-threads=1`. Not a regression — no Rust changed this
session, and the test's own doc comment has always said "Run serially" because
these tests boot a real on-disk SQLite and share the global connection. The GATE
instruction was wrong; DoD item 12 now carries the flag, because a gate that
fails at random gets ignored.

## v3.47.0 (2026-09-10) — the AI requests panel could only ever show cloud

Reported live and it looked like a failure: four rows in "Nýlegar
AI-fyrirspurnir", all openrouter, all 381 tokens, all Tókst, five minutes apart,
and no sign of the chat turn just sent.

Nothing had failed. Those rows are the header status dot: `AiStatusDots` polls
every 60s, `runCloudModelTest()` sends `chat('Say OK', …, { maxTokens: 10 })`,
and a 5-minute cache means at most one tiny generation per five minutes.

**The chat turn was missing because the panel is structurally cloud-only.**
`ai:performanceCreate` had exactly one caller — `aiPerformanceTracker`, imported
by `cloudProviderFactory` and nothing else — so a LOCAL turn could never appear
there, while the title says "AI requests" without qualification. In local or
hybrid mode the panel shows nothing but health checks, and a user reasonably
concludes Atlas is not running or that everything is going to cloud.

`calculateOllamaTokens` had been written for this and wired to nothing.
`logRequestMetrics` is the hook it was waiting for — three local completion sites
already call it. Provider comes from `modelBackend()` so llama.cpp and Ollama
stay distinct; cost records 0 rather than blank, because local really is free.
Fire-and-forget, and the import is dynamic because `aiRouting` imports `MODELS`
from `models.ts` — a static import back is a cycle, which the suite caught
instantly across sixteen files.

**Routing decisions moved to the in-app log.** `appLog('[Atlas]', 'Turn routed
to LOCAL — …')` with score, registers, verb, multi-step flag and resolved
references — the only way to see which model answered and why, and the evidence
needed to tune the hybrid thresholds from real use rather than intuition.

**Harness: entity-preflight reference columns.** `entityPreflight` reads
`rfiNo`, `coNumber`, `refNo` and `packageNo` — four field-name assumptions
against four Rust commands that `tsc` cannot check, because `invoke` returns
`any`. A drift does not crash; preflight silently resolves nothing. The harness
now creates a row in each register and asserts the column round-trips
byte-identical.

**Stated plainly: the harness still runs zero chat turns.** `routeTurn`,
`selectTools` and the `chatTools` gate remain covered by unit tests and source
assertions, not by a conversation that happened. A real turn needs a live model,
which would make a smoke test slow and environment-dependent. The harness proves
the contracts the runtime depends on; the unit tests prove the decisions.

## v3.46.0 (2026-09-10) — Atlas is one identity and three runtimes

Local is a 4B on CPU where the cost is prefill and the failure mode is silence;
cloud is fast with effectively free context; **hybrid is not a third
personality — it is a ROUTER**, and it was exactly as good as a single boolean.

New `lib/atlasRuntime/` decides the turn in software BEFORE inference: intent,
routing, tool subsetting, entity preflight. The first three are pure.

**The defect: tool delivery was chosen from the CONFIGURED provider, not the
execution target.** `aiProvider !== 'ollama' ? getChatTools() : []` meant a
hybrid turn routed to LOCAL — hybrid's default path — sent the CPU 4B all 89
native tool schemas, on top of the 6,564-char markdown catalogue the local
prompt already carries. The tool list twice, in two incompatible formats, to the
model least able to afford it, while the comment two lines above said "even 10
schemas add ~900 tokens = ~90s CPU prefill (unusable)". Now gated on `useCloud`.

**Hybrid routed on "is a document attached".** A three-word question with a PDF
went to cloud; a twelve-row re-baseline went to the 4B, where it failed safely
and uselessly. `routeTurn` scores the SHAPE — multi-step (2), documents (2),
analysis (2), long message (1), several registers (1), threshold 2. A fixed
provider is still not a suggestion: local-only stays local even for work it will
struggle with. `shouldEscalateAfterLocal()` adds the missing half — a local turn
that stalls, returns nothing or cannot form a tool call is retried on cloud
once, never twice, never against an explicit local-only choice.

**Local tool subsetting — measured 6,564 chars → ~1,000–1,800, a 72–85% cut**,
tens of seconds off every local turn at ~34 tok/s prefill. The register→tool
mapping is DERIVED via `toolCatalog.toolGroupKey`, the same derivation the
catalogue groups by. Starvation is worse than the cost it saves, so the rules
are asymmetric: an unclassifiable turn, a subset below MIN_TOOLS, or one saving
too little all fall back to the full catalogue, and the floor plus any
register-less tool are undroppable. A coverage guard fails if a new tool's group
key is claimed by nothing — that is what keeps a register from going silently
unreachable.

**Moving the agent runtime into the app.** `entityPreflight` resolves
"lokaðu RFI-004" before the model runs, collapsing list_rfis → read 30 rows →
pick the id → update_rfi into ONE step. "RFI-004" is not ambiguous to the app: a
regex and an exact comparison find it in milliseconds with no possibility of
invention. A reference matching rows in two projects is dropped as ambiguous
rather than guessed. It stays a hint — writes still resolve through
`targetResolution`, so a stale hint degrades to "look it up yourself".

**The Icelandic boundary trap, made while fixing it.** `\b` is defined on
[A-Za-z0-9_], so `\böll` never matches — there is no boundary between a space
and 'ö'. Caught by the tests: it silently made every Icelandic batch instruction
look like single-step work, the one classification that decides whether a turn
reaches a model that can finish it. Every Icelandic pattern now uses
`(?<!\p{L})` … `\p{L}*`.

**Noted, not changed:** `HYBRID_POLICY` is defined with tuned middles and
referenced nowhere — correctly, since `getModePolicy('hybrid', …)` returns the
policy of where the turn executes rather than an average. Recorded in CLAUDE.md
rather than deleted.

## v3.45.0 (2026-09-10) — kostnaðaráætlun: the money Atlas could not see

Driven by a real folder of Menningarhúsið cost workbooks. The cost estimate
feature turned out to be **complete and unreachable**: 6 registered Rust
commands, a `cost_estimates` table, an 832-line Icelandic-aware parser and a
mounted project tab doing import → parse → AI-map → compare → version → export —
with **zero** Atlas tools, so 1.198.697.302 kr. was invisible to the assistant
and **absent from the hand-over document**. `toolInvariant` cannot see that
shape: advertised ⊆ gate ⊆ implemented is satisfied by a tool advertised to
nobody.

**The arithmetic is TypeScript, never the model** — new `lib/costEstimate/`,
pure and unit-tested, applying `scheduling.ts`'s rule to money. Atlas reads the
results and explains them; it never produces them.

**Vísitala did not exist in this codebase.** Every real estimate is quoted at a
building-cost index ("Vísitala: 129,5 / Ágúst 2026") and nothing modelled it, so
a total could be years stale with no way to tell. Now a first-class field inside
the existing `data_json` blob — no migration. `applyPriceIndex` re-derives line
totals from quantity × rate rather than scaling a stored product, never touches
quantities, and refuses a factor outside 0.33–3 (typing 1295 for 129,5 is a 10×
factor on a 1,2 milljarða figure).

**The version diff had three silent defects.** Every sheet flattened into one map
keyed by `row.code`, so the Rafkerfi workbook's two sheets — which carry the
SAME 515 codes — overwrote each other and half the file was discarded; codes and
descriptions shared a keyspace; nothing was normalised. It also produced three
lists and no money. Identity is now sheet + normalised Númer, a rename is its own
outcome (the live pair renames "Lýsing" → "Lýsingakerfi", which as add+remove
reads as −73,7M and +105,6M on a line that moved +31,8M), and the delta is split
into what the index explains and what it does not: on the real revisions the
totals move −70.399.190 kr. while the index moves +0,62%, leaving
**−78.287.902 kr. of scope or rate change** — the only number worth discussing,
and one nothing in the app could previously produce.

**Reconciliation** compares estimate ↔ budget ↔ change orders and only compares:
the three legitimately disagree, and an assistant that "corrects" one destroys
the discrepancy that carries the information.

**Six tools advertised; two deliberately withheld.** `save_cost_estimate` takes
a raw `dataJson` document — a model cannot construct a 515-row take-off and
offering it invites fabrication — and `delete_cost_estimate` erases a
contractual record. No estimate tool is in `AUTONOMOUS_TOOL_WHITELIST`: the
unattended loop never touches money. `update_estimate_index` is safe because it
saves a NEW version and never overwrites.

**A live bug found while wiring:** `CostEstimatePanel`'s "load estimate" handed
the raw DB row to the store as an `EstimateDocument`, so a loaded estimate had
no `sheets` at all — the parse viewer rendered nothing and the next save threw
on `document.sheets.length`. `hydrateStoredEstimate` now has one owner across
all three call sites.

**One banner for every register.** All four registers had the same hand-written
multi-select banner offering only DELETE, and the four copies had already drifted
on class order. One `BulkActionBar` serves all four and bulk status arrived on
all four at once, with the vocabulary passed in from the owning module so a
register cannot offer a status it cannot render. `bulkRegisterUpdate.ts` owns the
reporting: every row is attempted, failures never abort the rest, and the rows
that did not land stay selected.

**A spreadsheet contributed one sheet and said nothing.** `extract_xlsx_text`
read `sheet1.xml` and nothing else. Verified against the real folder: the
verðskrá now yields 3 sheets where it yielded 1, and the Rafkerfi workbook 2 —
its "Deilt á hús" per-building split had been dropped entirely. Rich-text `<si>`
runs are joined (pushing each run separately shifts every later shared-string
index and mislabels every cell after it), inline strings are read, entities
decoded, columns kept at their real index, and truncation is capped, character-
safe and stated in the text. Drill: `GNN_XLSX_DIR=… cargo test xlsx_drill --
--ignored --nocapture`.

**Correction to the v3.44.0 write-up's premise:** the notebook UPLOAD path was
never silent about xlsx — it already extracted text and reported failure
usefully. What is missing is an ingest job type, so a spreadsheet is
keyword-searchable but never chunked or embedded. That remains open.

## v3.44.0 (2026-09-10) — Atlas end-to-end: the loop was told to do things it was forbidden to do

An end-to-end audit of Atlas as a working PM assistant — can it navigate, change every surface,
read the notebook, and act on Outlook? All four gates were green at the start (tsc 0, 975 tests,
cargo green), so every defect below was invisible to them. Seven were live.

**The loop was instructed to call five tools the whitelist forbade.** `planningLayer` discards the
**entire plan** on the first step not in `AUTONOMOUS_TOOL_WHITELIST`. Its own prompts instruct
`update_email` ("mark one handled"), `update_deliverable` ("move status or re-date"),
`update_event` ("add an agenda"), `link_entities` ("record it so it is derivable next time") and
`log_email` ("put it on the project record"). None was whitelisted. So the whole Outlook→project
pipeline died at the last gate: the watchers matched mail and meetings, `observationLayer` rendered
the rows with ids, the prompt named the tool, Atlas complied — and the cycle threw away every
action it had planned, including any unrelated one in the same plan. The only trace was an
`appWarn`. Guard: `loopToolReachability.test.ts`, which scans what the prompt builders **emit**
(not the source, which trips over doc comments) and fails on any named tool the whitelist lacks;
6 of its 8 assertions fail against the old whitelist.

**Enabling those verbs needed `repeatGuard` to know what they are.** `log_email` and
`link_entities` carry no `create_`/`update_` prefix, so both fell to the generic branch keyed on
`id`/`targetName`/`title` — none of which either sends. Every call fingerprinted to
`tool|project|`: **one identity per project**, which would have filed one email per project per
24h and silently dropped the rest. `log_email` now keys on the subject (and recovers it from the
log's `Logged email "…"` summary, or the guard never matches and duplicates return) on the 72h
`create_` window; `link_entities` keys on the edge `fromId->toId`. 4 of 6 new cases fail
against the old fingerprinting.

**Every procurement and coordination write the loop ever made was silent.** `isSignificantAction`
was a hand-listed allowlist of 14 names gating both the away-notification and the at-desk chat
narration, and `create_procurement_package`, `add_bidder`, `update_bidder`, `create_interface`,
`update_interface` and the coordination writes were all missing. Atlas advanced a cross-discipline
handoff or extended a bid validity and told nobody. Inverted to name the **reads**, so a new write
narrates by default; `ROUTINE_ACTION_VERBS` gained ~20 phrasings, three of which the new guard
caught narrating as *"Ran scaffold project comprehensive"*.

**Atlas had no route into the documents.** `search_knowledge_base` and `list_knowledge_bases` were
implemented **and** in the `isValidToolName` gate but advertised in no catalogue —
`toolInvariant`'s advertised ⊆ gate ⊆ implemented is satisfied perfectly by a tool advertised to
nobody. The only remaining path was `ragService.detectRAGQuery`, whose every pattern was English,
in an app whose sources are Icelandic: *"Hvað segir útboðsskjalið um steypu?"* retrieved nothing and
had nothing to fall back on. Both tools are now advertised on cloud **and** local; Icelandic
patterns added (loose stem suffixes for declension/compounding, `p{L}` not `\b`, and the
possessive trails the noun — `gögnunum okkar`).

**`global_search` returned a list of `undefined`.** It read `r.title`/`r.projectId`; Rust
`search_global` has only ever emitted `{ id, name, type }`. Root cause: `mockElectron.ts`
returned `title`, so the handler was written against the mock and worked in the browser. Handler
fixed, row id added (a hit Atlas cannot address is one it invents an id for), and **the mock
corrected to mirror the command** — a mock that disagrees certifies the bug.

**`knowledgebase_query` truncated a cosine similarity with `as i64`.** Scores are f64 in
~0.30..1.0, so every one became 0, which killed **both** relevance sorts (the `as_i64()`
comparator in Rust and the renderer's cross-notebook merge). Results were never ordered by
relevance, the "top 10" was an arbitrary ten, and every passage printed `relevance: 0.00`. Now
`as_f64` + `partial_cmp`; three Rust tests assert the old `as_i64()` returns `None` so they
cannot go vacuous.

**Also:** `assistantCoverage.test.ts` gained **Notebook** as a surface (its absence is what let the
gap sit — a list of "every surface Gunnar works in" that omits the product's namesake), the native
harness now pins both search IPC contracts (only a real call can catch a field-name drift, since
`invoke` returns `any`), and CLAUDE.md's tool counts were re-measured: **89 cloud / 63 local**,
catalogue 6,478 chars, 26 cloud-only — the previous figures were from 3.32.0 and had drifted.

**Audited clean:** navigation (all 24 `NAV_ITEMS` ↔ `App.tsx` routes ↔ `smartRouter`, Icelandic
aliases intact) · directives hand-write no tool names · no duplicate `case` in `toolExecutor` ·
watcher cadence wiring · target resolution on every newly-enabled `update_*` · 53/58 write
handlers emit `DATA_CHANGED` (the 5 without are unreachable handlers or the link table, which has
no UI) · Outlook commands registered and scripts present · notebook `knowledgeBaseId` threading.

## v3.43.0 (2026-09-09) — full-project audit: grounding, status drift, and ~5,900 lines of dead code

A whole-project audit run against a codebase where **all four gates were already green**. That was
the point: every defect below was invisible to `tsc`, to 961 passing tests, and to `cargo test`.
Structural wiring came back clean — 307 Rust commands all registered, all 222 IPC channels
resolving, no WebView2 hazards, no localStorage holding records — so the findings are concentrated
in the two classes this project keeps re-learning.

**Read tools withheld the field they were asked about.** `listTasksGrounding.test.ts` fixed
`list_tasks` and only `list_tasks`. Four register tools kept the identical defect: `list_rfis`
returned no `responseDue`, `list_risks` no `dueDate`, `list_change_orders` no `dateRequired`,
`list_transmittals` no `sentDate`. "Which RFIs are late?" reached the model with no dates — the
Ölgerðin invention trap, on the register the ÍST 35 workflow turns on. All four now state the date,
flag `OVERDUE` via the shared predicate, say `no response date` rather than omitting, and anchor
with today; change-order cost goes through `formatCurrency` instead of printing a raw integer.
Guard: `registerListGrounding.test.ts` (18 cases, 13 fail against the old handlers).

**A predicate nobody calls is not a fix.** `rfiStatus.ts` shipped correct and ~20 hand-rolled RFI
status expressions stayed live, in five inconsistent variants. The common one counts a REJECTED RFI
as open and overdue — the exact expression already fixed in `RfiLog` and never propagated. It
inflated the loop's urgency score, kept `rfi_unanswered` reminders alive for ever, and listed
rejected RFIs as outstanding work in the hand-over PDF. **Deliverables were worse**: four places
hand-rolled `['issued','approved','cancelled']`, but `issued` is not a deliverable status and
`delivered` — the terminal one — was missing, so every delivered item counted as open and overdue.
`intentRunner.test.ts` passed throughout because its fixture used the same invented status.

- All call sites migrated to `isAwaitingResponse`/`isOverdueRfi`; new `isOpenSubmittal`/
  `isOverdueSubmittal`/`isOpenDeliverable`/`isOverdueDeliverable` in `registerStatus.ts` replace
  the 5–6 agreeing-by-coincidence copies each.
- `rfiStatus.test.ts` now fails on a hand-rolled terminal SET, not just on `=== 'open'`.
- `registerStatusParity.test.ts` asserts every terminal-set value is a real member of its
  vocabulary, and that the hand-over renders a badge for every status a register can write — it
  keyed `resubmit` (impossible) and had no `revise_resubmit` (real), so that row printed unlabelled
  on the contract document.
- `shared/types`: `ProjectStatus` named only the hyphen `on-hold` while the boot migration
  converges every project on `on_hold`, and omitted `cancelled`; `TaskStatus` omitted `archived`.

**~5,900 lines of dead code removed** across 19 files, each verified to have zero production
importers (static, dynamic, re-export and string references) before deletion: superseded services
(`notificationService`, `logger`, `gracefulDegradation`, `contextCompressor`,
`conversationMemory`, `exportService`, `documentProcessor`, `multiModalInput`,
`actionHandlerRegistry`), the doc-notes island (`docNotesCache` → `documentAnalysisService` →
`localDocAnalyzer`), two self-described stubs (`modelManager`, `cpuOptimizer`), four unmounted
components, and a dead Zod validator that rejected the stored `on_hold` value. The Rust
`doc_notes` table and its three commands are now consumer-less — left in place deliberately, but
noted.

**Two live faults surfaced while confirming what was dead:**

- `backgroundAgentsEnabled` (default **true**) and `idleThresholdMinutes` were rendered in
  Settings and read by nothing — leftovers from the agent system removed in v3.36.1, with copy
  still promising "risk detection, stalled task alerts". Removed; `useAiSettingsStore` persist
  **v29** drops the stored values. The live "Reset AI settings" action keeps its place.
- `AiAuditPanel` — the only reader of the audit trail `toolExecutor` writes via
  `recordAiCreation` in **ten** places — **was never mounted**, so the user could not see what
  Atlas had created, let alone undo it. Now mounted in `Layout.tsx`; it renders null while empty.
- Approving an Atlas action reported failure only to `console.error`; now `appError` + toast.

Unit suite 961→975 (net of tests removed with their dead modules). ESLint warnings 1615→1591.

See `CLAUDE.md` → "A predicate nobody calls is not a fix (v3.43.0)", "The register read tools
withheld the dates they were asked about (v3.43.0)", "Dead code removed whole (v3.43.0)".

---

## v3.42.0 (2026-09-04) — Atlas now knows each project is different

The autonomous loop ran the identical `CONSTRUCTION PRIORITY ORDER` on every project — no way to
know Project A is a fixed-price ÍST 35 job with a demanding client (watch cost variance closely)
while Project B is a slow internal job. Minni (`atlas_memory`) looked like it should already
solve this and didn't: it was write-only for the loop — `extractMemory()` wrote decisions every
cycle, but the functions that read memories back (`loadRelevantMemories`/`formatMemoriesForPrompt`)
were only ever called from the interactive-chat path, never from the loop's own `buildUserPrompt`.

- **New durable per-project profile** (`lib/projectProfile.ts`): contract type, client
  disposition, current phase, priority notes. Never decays, never ranked/capped against other
  projects the way Minni is, guaranteed-injected into every planning cycle for its own project.
  Stored inside the **existing** `projects.metadata` JSON column — zero schema migration, zero
  Rust changes, riding already-tested `project:get`/`project:update` IPC.
- **`planningLayer.ts`** renders it right after `DESCRIPTION` in the per-cycle prompt, before any
  volatile register section, and both system prompts now say a project's priority notes may
  reweight the default hierarchy for that project specifically.
- **Minni is wired into the loop for the first time** — `generatePlan()` now loads the 3 most
  relevant memories per project and renders a `RECENT ATLAS DECISIONS` section every cycle,
  closing the write-only gap.
- **Write path is user-directed only**: a `ProjectProfileCard` on the project Overview tab, plus
  an `update_project_profile` chat tool (resolves by id-or-name, refuses rather than guesses,
  same contract as `update_project`) — deliberately kept OUT of `AUTONOMOUS_TOOL_WHITELIST`, so
  the unattended loop can read the profile every cycle but never write or drift it unsupervised.
- New i18n keys in `en`/`is` `project.json`. Guard: `projectProfile.test.ts`,
  `projectProfilePrompt.test.ts`, `updateProjectProfileTool.test.ts`. Unit suite 937→961.

See `CLAUDE.md` → "Atlas now knows each project is different — the operating profile (v3.42.0)".

---

## v3.41.0 (2026-09-04) — Results panel gets a real "Save As" export

Atlas's Results panel had one "Export" button, and it only ever called `create_document` — a
genuine PDF/DOCX/XLSX/MD, but always filed into the notebook's own library, never handed to the
user. The `generate_document` tool (real bytes + a native Save dialog) already existed and was
reachable by Atlas via chat, but had no button anywhere — getting a file onto disk meant typing a
chat request and hoping the right tool got picked.

- **Export dropdown now has two sections** — "Save to notebook library" (`create_document`,
  unchanged) and "Save as file" (`generate_document`, native Save As dialog letting the user pick
  Downloads/Desktop/anywhere) — same four formats (PDF/Word/Excel/Markdown), same generated
  bytes, different destination.
- A cancelled save dialog is not an error — `generate_document` returns a "cancelled by user"
  string rather than an `Error:`/`Failed` prefix, and the handler checks for that explicitly so
  closing the dialog doesn't toast a false failure.
- New i18n keys wired in both `en`/`is` `notebook.json`; `i18nDiscipline.test.ts` still green.
- No new business logic — `generate_document`'s own routing was already implemented and tested by
  proxy through `toolInvariant.test.ts` (advertised ⊆ gate ⊆ implemented); this closes the UI gap
  to it. Unit suite unchanged at 937/937.

See `CLAUDE.md` → "Notebook documents — templates and real files" ("`generate_document` existed
as a tool but had no UI path to it").

---

## v3.40.0 (2026-09-03) — Atlas narrates the why, and Settings finally speaks Icelandic

Two follow-ups on the same day's earlier presence-aware delivery work. First: Atlas had a chat
window to talk in now, but only ever said WHAT it did — the routine narration was a template
("Created a task in **Project**: …"), and `send_telegram_message`'s own prompt instructions
still said "use ONLY for genuinely critical alerts," the exact framing from when its only output
was a phone interruption. Second: the Settings page never responded to the language toggle
that translates every other page in the app.

- **Narration now says why, not just what.** `buildRoutineNarration()` appends the model's own
  `plan.reasoning` (already generated for every plan step, just never read) after the action
  clause — no extra model call. `send_telegram_message`'s instructions in both
  `SYSTEM_PROMPT_LOCAL` and `SYSTEM_PROMPT_CLOUD` now describe it as "THIS IS HOW YOU TALK TO THE
  USER" — genuine findings and judgment calls, not only emergencies — and `buildUserPrompt()`
  injects a `USER PRESENCE` line so the model knows whether a message lands as a chat bubble, a
  desktop notification, or a phone push, and is told to be more forthcoming at the desk.
  `repeatGuard.ts`'s 12h-per-project cooldown on the tool is untouched.
- **Settings.tsx wired to the 345 translation keys that already existed but were never called** —
  only 14 of them were. ~17 new keys added for content with no match (the calendar-watcher
  section, the "Your presence" card). Found and fixed two real bugs along the way: a stale
  Icelandic/English string still claiming the autonomous agent was "disabled by default" (true
  before v3.38.0, false since), and the Local Context Budget hint running a character COUNT
  through `formatDateTime()`.
- Guard: `presencePromptLine.test.ts`, `routineNarration.test.ts` (extended),
  `settingsCoverage.test.ts` + `i18nDiscipline.test.ts` (both green against the fully-wired page).

See `CLAUDE.md` → "Atlas narrated the log, not the reasoning" and "The Settings page was the one
page the language toggle never reached" for the full rationale.

---

## v3.39.0 (2026-09-03) — Atlas talks back, and cloud backs up cloud

Two independent stability features. First: Atlas's only proactive channel was Telegram, built
for "away from the desk" — sitting at the computer, Atlas never spoke, it just created a row and
let a toast flash for three seconds. Second: a cloud provider hitting its own limit (a Gemini
daily free-tier cap, say) fell straight to the local CPU model even with a second cloud provider
configured and sitting unused.

- **Presence-aware delivery.** `userPresence` (`'auto' | 'atDesk' | 'away'` — Settings → AI, plus
  a header quick-toggle) drives a delivery ladder: an in-app chat bubble at the desk, a native
  Windows toast when nearby (active on the machine, app just unfocused), Telegram when away —
  deliberately no toast when away, since one popping mid-meeting onto a possibly screen-shared
  desktop is a privacy risk. `atlasMessenger.ts`'s `deliverAtlasMessage()` is now the ONE
  chokepoint every outbound alert goes through, replacing five separate `telegram:sendPush` call
  sites — only one of which was previously gated by the quality/dedup checks. Centralizing found
  a live bug: `intentRunner.ts` sent the wrong payload key and had likely never actually
  delivered a scheduled reminder to Telegram.
- **Approvals render inline in chat**, not just Telegram — `ApprovalCard.tsx`, extracted from
  `AutonomousAgentPanel.tsx`'s inlined approval list, is shared verbatim between the dashboard and
  a chat bubble; both resolve the same `pendingApprovals` entry.
- **Routine writes narrate themselves at the desk** — a cheap templated one-liner, no extra model
  call — while real judgment-call findings still get full model-composed prose. The old
  bottom-corner toast for the same action is suppressed at the desk so nothing says the same
  thing twice.
- **Cloud-to-cloud-to-local.** `getCloudServiceWithFallback()` tries the configured cloud
  provider, then any OTHER cloud provider that also holds valid credentials, before the caller's
  own local fallback ever runs. Streaming only switches providers if the failure happens BEFORE
  any token was yielded — a mid-stream failure still propagates as before, so two providers'
  output is never spliced into one garbled answer. Wired into the main chat (streaming and
  non-streaming), the autonomous loop's cloud planning step, and the Telegram/API-bridge chat.
  `getCloudService()` (unwrapped, single-provider) is kept exactly as-is for anything that must
  test/report on ONE specific provider — Settings' "Test Model" and the header status dots.
- Guard: six new test files across the two features — `presence.test.ts`,
  `presenceTracking.test.ts`, `atlasMessenger.test.ts`, `useAtlasProactiveStore.test.ts`,
  `routineNarration.test.ts`, `cloudFallback.test.ts`. Unit suite 900→930.

See `CLAUDE.md` → "Atlas talks back — presence-aware delivery (v3.39.0)" and "Cloud backs up
cloud before it backs up local (v3.39.0)" for the full rationale.

---

## v3.38.0 (2026-09-02) — Atlas defaults to live, and two bugs that only showed up once it ran

The app had built substantial "ultimate PM" scaffolding — full register write coverage, the
`resolveWriteTarget`/`wasApplied`/`diffUpdate` safety rails, dual Outlook watchers, memory,
escalation — but the autonomous loop and both watchers were opt-in, dormant on every fresh install
behind a switch nobody found. Capability without activation isn't the product.

- **The loop and both watchers now default ON.** `autonomousAgentEnabled`, `inboxWatchEnabled`,
  `calendarWatchEnabled` in `AI_SETTINGS_DEFAULTS` (`useAiSettingsStore.ts`) flip to `true`.
  Persist bumped to **v27** with a one-time migration that flips an existing install's stored
  `false` → `true` for these three keys — the same one-time-nudge pattern as other forced
  migrations here (e.g. v13's foreground-model override), and honest about its own blind spot: it
  cannot tell "never touched the toggle" from "deliberately turned it off" once both read `false`,
  and accepts that ambiguity only on this one upgrade path, never as ongoing enforcement. Every
  safety rail (approval gate, rate limits, `repeatGuard`, `wasApplied`) is unchanged — this only
  decides whether the loop runs, not what it's allowed to do once running.
- **Turning it on exposed a real cadence bug.** `pollInboxIfDue`/`pollCalendarIfDue` only ever run
  at the top of `tickInterval`, and the tick backs off to 3h when a project is quiet — so a "check
  every 30 min" setting was silently meaningless on exactly the projects where an unexpected
  message matters most. `scheduleNextTick()` now calls `clampToWatcherIntervals()`, flooring the
  computed delay to the shortest *enabled* watcher interval; each watcher's own `isPollDue`/
  `isCalendarPollDue` still gates the real Outlook read against its configured floor.
- **The loop's priority hierarchy predated both watchers.** `observationLayer` injects matched
  mail/meetings as data blocks carrying their own ACTION instructions, but the fixed CONSTRUCTION
  PRIORITY ORDER list in `planningLayer.ts` was written before either watcher existed — so a fresh
  RFI answer by email had no ranked place against overdue tasks when competing for the cycle's
  action budget. Both `SYSTEM_PROMPT_LOCAL` and `SYSTEM_PROMPT_CLOUD` now carry an explicit tier 2
  ("NEW MAIL or an UPCOMING MEETING found this cycle... the freshest ground truth") right after
  safety/permit blockers.
- **The calendar watcher's `Restrict()` distrust was verified live**, not just inherited reasoning
  from the mail script. Run against the real mailbox on 2026-09-02 (14-day window): `Restrict()`
  returned ~200 candidate items for a window that genuinely held 10 real meetings — the same
  over-return failure mode `outlook_inbox.ps1` found on this mailbox — and the existing
  post-Restrict re-check (every item's own `Start` re-validated against the window) correctly
  narrowed 200 down to the true 10. Recurring meetings expanded onto their real occurrence dates,
  not just the series master. `scripts/outlook_calendar.ps1`'s header now records this as verified.
- Guard: `loopInvariants.test.ts` gained two new describe blocks (the clamp exists and is wired
  into `scheduleNextTick`; both prompts carry the explicit mail/meeting priority tier). Unit suite
  886→888.

See `CLAUDE.md` → "Atlas defaults to live (v3.38.0)" for the full rationale.

---

## v3.37.0 (2026-09-01) — Outlook Calendar sync, and the Forma digest Atlas never acted on

An hourly Autodesk Forma digest (open coordination clashes, who's overdue, who it's assigned to)
landed for a live project and Atlas never acted on it — two bugs in `inboxWatcher.ts` at once.

- **Matching window too short.** The project-relevance matcher only searched the first 600
  characters of the plain-text body; the digest's project header sat past it. Widened to 1600,
  sized off the real captured digest rather than guessed.
- **Prompt-visible window too short, independently.** Even a matched digest handed Atlas only the
  first 300 characters in the planning prompt — entirely consumed by the header/greeting, never
  reaching Issue #134, who's overdue, or who it's assigned to. Widened to 1000. **This alone
  explained the miss**, regardless of the matching fix.
- **New digest dedup**, so a sender that re-mails the same open issue every cycle does not get
  re-filed hourly for the life of the project. `extractTicketRefs()`/`dedupeTicketRefs()` pull
  `#134`-style refs **deterministically** — never left to the model, because `log_email`'s `body`
  is model-summarised and can drop the exact number it paraphrased away. A message whose issues are
  all already logged is suppressed before it costs a model call; one with a genuinely new issue is
  still surfaced, flagged `NEW:`.
- Guard: `inboxWatcher.test.ts` extended with the real Forma digest as a fixture (verbatim,
  including the padded-boilerplate case that actually exercises the widened window rather than
  matching within the old 600-char cutoff by accident).

**New: Outlook Calendar → Dagatal sync**, the forward-looking half of the one inbound sense that
previously only read mail. `calendarWatcher.ts` polls upcoming meetings (opt-in, off by default —
`calendarWatchEnabled` / `calendarWatchMinutes`), matches them to a live project using the
**identical** five-tier engine mail already uses — extracted out of `inboxWatcher.ts` into shared
`projectTextMatch.ts` rather than risk two copies drifting — and hands matches to the planning
cycle to `create_event` on, same separation as mail deciding `log_email`.

- **Dedup is a real column, not a guess**: `events.outlook_entry_id` (schema **v30**) is checked
  before a matched meeting is even surfaced, so a still-open recurring meeting cannot be proposed
  twice across polls. `create_event` gained an `outlookEntryId` field for exactly this, and the
  planning prompt hands Atlas the exact value to set.
- **A meeting marked Private or Confidential never reaches the app at all** — filtered inside the
  new `outlook_calendar.ps1` itself, before the JSON is even written.
- **No approval gate** — `create_event` stays out of `APPROVAL_REQUIRED_TOOLS`, same risk tier as
  `create_task`/`log_email`. Safety is the dedup key plus `repeatGuard`'s existing 72h same-title
  window as a backstop.
- **Reschedule detection is deliberately not built.** If a synced meeting moves in Outlook, the
  Dagatal copy does not follow — v1 is create-once-and-dedupe, not keep-in-sync.
- One honest caveat: the calendar script's `Restrict()` date-range query has not been verified
  against a live mailbox the way `outlook_inbox.ps1` was — that script found `Restrict()`
  unreliable on this mailbox for a different item type, and the same risk has not been ruled out
  here yet. Treat it as unproven until confirmed against a real Outlook session.
- Guard: `calendarWatcher.test.ts` (10 tests) mirroring `inboxWatcher.test.ts`'s structure.

Unit suite 868→886, Rust 62/62 (unchanged count, new `outlook_fetch_calendar` command + v30
migration both covered by the existing generic backup/migration test harness rather than new
dedicated tests). `tsc` 0 (caught and fixed one real miss along the way: `mockElectron.ts`'s dev
browser mock built a `CalendarEvent` literal missing the new field — the ts-rs binding regeneration
made that a compile error rather than a silent gap).

**Verification:** `tsc` 0, `cargo check`/`cargo test -- --skip export_bindings` 62/62, `npm run
test` 886/886, `npm run lint:ps1` clean on the new `outlook_calendar.ps1`. Built the real release
binary via `build.ps1` and re-ran `npm run test:e2e:tauri` against it — native boot → IPC write →
SQLite → UI render, all five register status vocabularies, multi-project isolation and the
generated-document library still verified end-to-end.

---

## v3.36.1 (2026-09-01) — A second, undocumented autonomous-agent system, found and removed

A full-app audit (see `CLAUDE.md` → "There was a second agent system too, silently, since before
Atlas existed") found `agentPool.ts` + 11 agents in `lib/agents/*`, wired live from `App.tsx` on
every boot, running alongside Atlas since before Atlas existed and never mentioned anywhere in
this repo's own documentation.

- **Called Ollama directly**, bypassing `BackendRouter`/`aiRouting.ts` — contending for the same
  CPU-bound local model as Atlas and interactive chat.
- **3 of 11 agents wrote to the database via `toolExecutor.execute()` directly**, outside
  `AutonomousAgent`/`executionLayer.ts` — skipping the approval gate and `repeatGuard.ts` dedup
  this repo treats as mandatory for every autonomous write. `scheduleAgent.ts` had **no dedup at
  all**: every hourly cycle where the model returned `delayRisk: 'high'` it fired `create_note`
  again — the exact bug class `repeatGuard.ts` exists to kill, reintroduced through a second,
  unmonitored code path.
- **8 of 11 agents' output had no UI consumer at all** — real LLM calls ran, results were built,
  and sat in a capped in-memory array nothing ever read.
- Its data layer, `agentContext.ts`, had its own drift bug: `getRFIs()` filtered `note:list` by a
  metadata shape RFIs are never stored in — likely always empty, silently starving the agents that
  called it.

**Removed whole**, not disabled: `agentPool.ts`, `agentContext.ts`, `agentScheduler.ts`,
`contextCache.ts`, `aiNotificationService.ts`, `userPreferences.ts` and all of `lib/agents/*` (19
files) — verified as a self-contained island (nothing outside it imported from any of these files
except `App.tsx`'s two init/shutdown calls) before deleting anything. `App.tsx`'s boot effect and
`atlasPromptRuntime.test.ts`'s module-load smoke test updated accordingly. `eventBus.ts` and
`aiActivity.ts` looked related but are genuinely shared (Atlas, `PlaybookEngine.ts`,
`ollamaService.ts` depend on them) and were kept untouched.

Also removed a dead debug script (`update_db_settings.ts`, hardcoded a long-gone Electron-era DB
path) and corrected two stale rows in `docs/APP_STATUS.md`'s Known Limitations table (the i18n
toggle and photo storage location had both since shipped/changed without the doc catching up).

**Verification:** `tsc` 0 (unchanged), ESLint 0 errors (warnings dropped 1636→1578 — the deleted
files' `any` casts went with them), vitest 868/868 (unchanged count — confirms nothing depended on
the removed agents), Rust untouched (renderer-only change, still 62/62). Built the real release
binary via `build.ps1` and re-ran `npm run test:e2e:tauri` against it — native boot → IPC write →
SQLite → UI render still verified end-to-end, confirming the trimmed `App.tsx` boot sequence
mounts cleanly with the removed agent system gone.

---

## v3.36.0 (2026-08-31) — Contacts stopped orphaning itself, and a Team page to put it to use

Two Contacts bugs, found while building the feature that needed the data to actually be there.

### 1. Every auto-extracted contact belonged to no project

`contact_extract_from_registers()` pulled names out of RFI `sent_to`/`raised_by`/`assigned_to`,
CO `submitted_to`/`raised_by`, and submittal `submitted_to`/`submitted_by` — but selected **only
the name column**, never `project_id`, and hardcoded `projects:'[]'` on every insert. Extraction
is the primary way contacts get into the register at all, so this meant the overwhelming majority
of contacts belonged to **no project** — invisible from every project-scoped Contacts tab, and
from anything (like the new Team page) that filters by project.

`extract_and_link_contacts_impl()` now selects `project_id` alongside each name, and for a
contact that already exists (case-insensitive name match) **backfills** the project onto its
`projects` array instead of skipping the row. Schema **v29** calls it once automatically on
migration, so upgrading self-heals every contact the old code already orphaned, using the
register data that was there all along — no historical data was lost, it just needed re-deriving.
Guard: `contact_extraction_tests::extraction_links_new_and_backfills_orphaned_contacts` drives the
real function against an on-disk SQLite DB with a pre-existing orphaned contact and a fresh RFI,
and asserts both the backfill and the new-insert path link correctly, and that running it twice
does not duplicate the contact or the project id in its array.

### 2. The manual "linked projects" picker silently discarded every link

A second, unrelated bug in the same feature: `ContactsRegister.tsx`'s create/edit dialog sent
`projects: JSON.stringify(linkedProjectIds)` — a pre-stringified JSON string. Rust's
`contact_create`/`contact_update` do `data.get("projects").map(|v| v.to_string())`, which is
correct for a `serde_json::Value::Array` (produces the array's own JSON text) but **re-encodes a
`Value::String` with an extra layer of quoting and escaping**. The stored value round-tripped
through `JSON.parse()` on read into a *string*, not an array, so `Array.isArray()` silently
dropped it — every project a user linked by hand through the Contacts UI failed to persist,
while Atlas's `create_contact` tool path (which already sent a raw array) worked fine. Fixed by
sending the array, not its stringified form.

### 3. New: Team page (`project_contacts.is_internal`, schema v29)

A new column distinguishes Verkís staff from external client/contractor/consultant contacts, and
a new `/team` page shows a roster of internal staff with their current workload — open, overdue,
and completed-this-week task counts (`lib/teamRollup.ts`, sharing `taskStatus.ts`'s definitions,
never a bare `status !== 'done'` check). "Who's working on what" is a **name match** against the
free-text `task.assignee` field — option A from the plan, not a new `assigneeContactId` schema
column (option B). Deliberately the cheap version: trimmed + case-insensitive, **never
accent-stripped** ("Jón" and "jon" are different people until proven otherwise). If name drift
turns out to lose real assignments in practice, that's the signal to build the real foreign key,
not a reason to make the matching fuzzier. Tasks can be dragged from an "unassigned / unmatched"
pool onto a team member's card, or between two members' cards, to reassign — reusing the Kanban
board's `react-dnd` `'TASK'` drag type, so the drop handler only needs `item.id`. 6 new frontend
tests (`teamRollup.test.ts`), 1 new Rust test.

---

## v3.34.0 (2026-08-28) — A backup result you can still read tomorrow

Reported from real use: *"the message stays for a short time so I couldn't remember everything."*

The restore summary is the single fact that says whether a recovery worked — rows restored, files
restored, anything rejected, any table this build has no schema for. Putting it in a five-second
toast is the transient cousin of the silent-outcome bug this whole arc has been about: the
information exists, but only while you happen to be looking at it.

Both outcomes are recorded to the `app_state` table and rendered in the backup panel. A rejection or an
unknown table stays on screen until the next restore replaces it, because a rejection is data that
did not come back. A clean restore says so explicitly rather than leaving the absence of a warning
to be interpreted. Recording is best-effort — failing to WRITE the record must never turn a
successful backup into a reported failure.

---

## v3.32.0 → v3.33.0 (2026-08-28) — Closing the five gaps, and what a real backup found

The pre-production sweep ended with five things named as unfinished rather than fixed. This
closes all five — and running the drill against a **real exported backup** first found a sixth
that no synthetic test could.

### 0. The drill, on the user's own file

19.3 MB, 64 tables, 4,165 rows. It restored **4,164**. The one row that did not was `settings`.

`run_migrations` seeds a default settings row on every fresh install, so the placeholder is
always present, and the restore's `INSERT OR IGNORE` collided with it and was discarded: theme,
language, AI provider, every model choice, the encrypted API keys and the backup preferences all
silently stayed at defaults while the restore reported success. The app would look recovered and
be configured as a fresh install. `REPLACE_ON_RESTORE` now names config singletons; records stay
additive, and the guard asserts no register ever joins that list. After the fix: **4,165 of
4,165, nothing skipped, nothing rejected, idempotent.**

### 1. Photos and documents are in the backup — records and files

Site photos were a register in every sense except persistence. The images sat in
`photos/<projectId>/` and the RECORDS lived in **localStorage**: category, status, caption, tags,
GPS, and the whole AI analysis with its safety concerns. Schema **v27** gives them a table; because
backup coverage is derived from `sqlite_master`, they were in the backup the moment it existed.

The files themselves now ride in a `<name>-files/` folder beside the JSON — deliberately not
base64 inside it, which would mean holding an entire backup in memory. A missing companion folder
on import is reported, never passed over.

### 2. The schedule the settings promised since v1

`backup_enabled` and `backup_frequency` have defaulted to `true`/`weekly` since v1 with
**nothing reading them**, and the controls were not even on screen. That is worse than a silent
no-op, because the setting actively reassures. `scheduled_backup.rs` runs it: a missed window
runs at the next opportunity, retention is bounded at five and never prunes a manual backup, an
unknown frequency falls back to weekly rather than meaning *never*, and a failure is recorded and
shown — a backup system that fails quietly turns "I have no backups" into "I believe I have
backups".

### 3. One assistant means one router too

The tool bridge had routed Telegram's writes; the endpoint still always called the local backend,
so a cloud-primary user got the local 4B for every message from site. `chat_via_renderer` sends
the turn to the renderer, which answers with the configured provider — Rust composes the prompt,
the renderer picks the backend. `routedChat.ts` was extracted on the way, because "cloud if
configured, else local, fall back on failure" had been hand-written in five services, each
subtly its own and none reporting why cloud had failed.

It also broke a message and had to fix it: the local-failure text said "Telegram always uses the
LOCAL model regardless of your cloud provider settings" — true when written, false the moment
this landed. **A message that confidently describes behaviour the code no longer has is worse
than a generic one**, because the user acts on it.

### 4. The last register you had to leave a project to see

Contacts had a global page and no project tab. It scopes like every other register now, and a
contact created from a project tab belongs to that project. `registerMatrix.test.ts` closes the
columns that had no guard — project tab, read tool, loop observation — for all thirteen. The
useful part is the third check's shape: a register is either observed by the loop **or carries a
written reason why not**, and the test requires that sentence to exist. "Nobody noticed" and "we
decided" look identical in a codebase until someone writes it down.

### 5. No user record lives only in the browser

The decision/action tracker turned out not to be dead code: `aiIntegration.processMeetingNotes`
writes to it and `toolExecutor` reaches that, so it holds agent-authored records of what a
meeting decided and who owes what. Schema **v28** adds `app_state`, and `durableState.ts`
mirrors those keys to it while keeping localStorage as the synchronous cache. The line is drawn
and guarded: records in the database, preferences in the browser.

### Verification

Unit suite **790 → 840**. Rust **52 → 61**. Restore drill green against both a live-database copy
and the user's own exported file.

---

## v3.31.0 → v3.32.0 (2026-08-28) — Pre-production sweep: fourteen defects, one assistant, and a backup that contains the app

A ten-phase audit run before real use, ordered so each phase cleared the ground the next stood on.
The framing matters more than the list: **all four gates were green when it started** — 0 TypeScript
errors, 693 passing tests, 0 `cargo` warnings, 0 lint errors. Every guard test in this repo was
written *after* an incident, so the suite encodes history, not coverage. The defects that remained
were, by definition, in the classes that had not bitten yet.

### 1. The backup did not contain the app (F1)

`export_backup` was labelled *"Export a full backup of your data"* and saved projects, tasks, notes,
events, settings, time entries, knowledge bases and document **metadata**. It omitted **every register
the app exists to keep** — RFIs, change orders, transmittals, risks, submittals, procurement,
coordination, email intel, meeting minutes, contacts, deliverables, disciplines and monthly hours,
finance rows, Atlas memory, scheduled intents, entity links, cost estimates, health history, workflow
rules. `import_backup` restored five collections, so it was not even the inverse of the export.

The fix is not a longer list. **`src-tauri/src/backup.rs` asks `sqlite_master` what tables exist** and
dumps all of them generically, so a table added in a future migration is in the backup the day it is
created. Only *exclusions* are named — derived vectors and two transient caches — each with a reason
that ships inside the file. `coverage_is_derived_from_the_schema` fails if a table is neither dumped
nor excused. Restore is additive and idempotent, the file is written to `.part` and renamed so an
interrupted write cannot replace a good backup with a truncated one, and the legacy v1.1 importer is
kept and dispatched to by shape.

### 2. Icelandic text cut at byte offsets (F2)

Every one of `á é í ó ú ý þ æ ö ð` is two bytes in UTF-8, so a fixed *byte* cut lands mid-character
about as often as not and panics with *byte index N is not a char boundary*. Eight sites did it, two
on paths every message crosses: a preview of **every inbound Telegram message** and of **every model
reply** on the endpoint the bot chats through. Note embedding cut at 2000 and 300 bytes, so long
Icelandic notes had silently stopped being indexed for RAG.

The blast radius is wider than one request: a panic while a `std::sync::Mutex` guard is held **poisons
that mutex**, and all 30 later `.lock().unwrap()` calls panic too. New `src-tauri/src/text.rs` owns
character-safe truncation, with tests over real Icelandic prose including one that asserts the *old*
byte slice still panics on the same input, so the suite cannot go vacuous. The document chunker got
its first Icelandic fixture — ASCII, where one byte is one character, had hidden the entire class.

### 3. There were two assistants; now there is one (F3)

In-app chat ran through `toolExecutor` with every guard the incident log produced. The Telegram bot
chatted through `POST /v1/notebook/chat/completions`, which parsed its own action blocks and ran them
through `execute_crud_action` in Rust — a second implementation that took `args.id` **on faith** (the
Ölgerðin shape, still live), knew seven verb families and **none of the nine registers**, and had no
notion of a refusal. Telegram is how a PM works from site: every safety fix had landed on the surface
they were not using.

The objection to routing into the renderer turned out to be false — `api_server` runs **in-process**,
so Telegram already required the app to be running. New `renderer_bridge.rs` ⇄ `rendererToolBridge.ts`:
Rust emits `atlas:tool-request`, the renderer runs the ONE executor and replies. All three call sites
routed — the action loop, the follow-up loop and Catch-Up. `metadata.notApplied` travels whole, so a
refusal stays a refusal. The tool catalogue is published **up** from `toolSchemas.ts` rather than
hand-maintained in Rust, which is how the Rust side came to know seven verbs while the renderer knew 86.

### 4. A failed migration marked itself as applied (F4)

Fourteen of twenty-four migration blocks stamped `PRAGMA user_version = N` in their **failure** arm —
v7 said so in a comment. A migration that failed for any transient reason was recorded as complete and
never retried, and every later query against the missing table failed forever on that one database.
`advance_or_retry()` now advances only on success or a genuinely idempotent error; anything else leaves
the version put, says it will be retried, and stops the run so a later migration cannot build on a
missing table. Proven by dropping `entity_links`, resetting the version, re-running, and asserting the
table returns.

### 5. Status vocabularies: six registers, one rule (F5, F7)

The RFI register never writes `open`, yet five reads filtered on `status === 'open'` and therefore
reported **zero open RFIs on every real project** — Atlas's own context, the insight agent, the risk
agent and two caches. `toolSchemas` meanwhile offered Atlas `open` and `cancelled`, neither of which
`RfiLog` can render, while hiding the three it uses.

The propagation sweep found the same fracture on five more, and the pattern was exact: **registers
whose vocabulary lived in a `lib` const were correct; those whose vocabulary lived only in a `.tsx`
page had drifted**, because `toolSchemas.ts` cannot import a page and the list was retyped by hand.
Transmittals could not be superseded or cancelled; submittals were offered `resubmit` where the
register renders `revise_resubmit`; change orders were offered `cancelled` where it renders
`withdrawn`; risks were missing `mitigating`, the one status `riskStatus.ts` exists for; projects were
missing `archived` and `cancelled`. Every `status` enum now **spreads its vocabulary** rather than
repeating it, and an unrecognised value is **refused, never coerced** — an earlier version of the
resolver fell back to the vocabulary's first entry, which on an update silently downgrades a `sent`
transmittal to `draft`.

### 6. The restore drill found what fixtures could not (F9, F10)

Every backup test passed against synthetic rows. Run once against a **copy of the live 40 MB
database**, the drill found two things:

**1,444 rows rejected and reported as "already present."** Tables come out of `sqlite_master`
alphabetically, so children insert before parents — `ai_conversations` before `projects`. With foreign
keys enforced every child failed, and `restore` counted an `Err` the same as a no-op `INSERT OR
IGNORE`. On real data that was 12 change orders, 41 notes, 51 documents, 18 email-intel rows, 7 events
and 1,254 chunk questions. `RestoreSummary` now separates `failed` from `skipped`, and `restore` retries
deferred rows once so ordering is its own problem rather than the caller's.

**A live table no migration creates.** `meeting_intelligence` holds the Meeting Intelligence panel's
AI analysis and was created *lazily*, inside its own command — so on a fresh install it did not exist
until somebody opened that panel, and a restore silently dropped it. **Schema v26** creates it.

### 7. AI stack, loop and UI (F11–F14)

The cloud-routing policy had been written out by hand in **thirteen** places; all now ask
`aiRouting`. Guards added for failure classification (four causes must give four answers, and a rate
limit must never blame the API key), the local directive budget, and the reasoning cap.
`loopInvariants.test.ts` asserts the orderings that read as arbitrary and are load-bearing — due
reminders and the inbox poll run *before* the rate-limit gate, the 90s self-trigger cooldown exists,
repeat windows differ per verb family.

The UI sweep found four: two CSV exports written without a UTF-8 BOM, so every Icelandic project name
opened in Excel as mojibake (the activity log also destroyed commas with `.replace(/,/g, ';')` rather
than quoting, silently altering the log it exists to preserve); **Catch-Up's "Accept All" cleared its
queue whether or not the items were created**, and counted a refused write as success; a bare `<>`
inside a mapped `AnimatePresence` cannot hold a key; and `RfiLog` hand-rolled the overdue test in a way
that counts a *rejected* RFI as overdue.

### Verification

Unit suite **693 → 790**. Rust suite **35 → 52**. The native WebView2 harness now writes a row in five
registers **at a status that was previously unreachable or unrenderable** — `under_review`,
`withdrawn`, `superseded`, `mitigating`, `revise_resubmit` — and asserts the label renders and the
status survived the write verbatim. A static test can assert the vocabularies agree; only WebView2 can
show the chip renders with a label rather than a raw grey value.

### Two corrections recorded deliberately

A fix that would have corrupted live rows was caught by an existing test (the coercing resolver above),
and five assertions in the first AI-stack audit failed for reasons that were entirely the *test's*
fault — wrong fixtures, wrong constant file, wrong export name, a rule that flagged comments. Both are
written down, because a green suite built on wrong assumptions is worse than no suite.

---

## v3.19.0 → v3.23.0 (2026-08-25) — Atlas identity rework, real document output, and three silent-write bugs

A single arc, driven by user-reported symptoms. Grouped by what was actually wrong.

### 1. Atlas had no single identity (v3.19.0)

The app carried **~30 independent `You are …` system prompts** and only five said "Atlas". The chat directive named him once in `assistant_core.md`, then `cloud_extensions.md` re-declared a nameless persona *after* it (recency wins). Asking "who are you" never even reached a model — a hardcoded fast path answered *"I'm your AI assistant"*.

Rebuilt as layered directives in `src/renderer/directives/`, assembled by **`lib/atlasPrompt.ts`**: `atlas_identity.md` (WHO — every surface, including the autonomous loop and the Rust `api_server.rs` via `include_str!`), `atlas_standards.md` (HOW WELL — chat, loop, background agents), `atlas_behaviour.md` (HOW — chat only; the loop answers strict JSON and must not be given conversational licence), `surface_{local,cloud,notebook}.md`, `atlas_app.md` (app topography). **Ordering is load-bearing**: static layers first, volatile `# Live context` last, so llama.cpp reuses the KV cache across turns in a session. The directives carry no `{{placeholders}}` — volatile values are appended as real sections, so a renamed token cannot survive as literal text.

Six background agents, six playbooks, eleven services, the tool-follow-up turn and the Telegram/API endpoint all now compose from that one identity. A **fourth identity** was found on the Rust side (`NOTEBOOK_SYSTEM_PROMPT` opened *"You are Gunnar's notebook assistant"*) and now compiles in the same file. Ten Icelandic personas (`Þú ert aðstoðarmaður …`) were missed by the first English-only sweep and fixed after; `buildAtlasAgentPrompt(role, { language: 'is' })` pins output language so an English identity cannot drag an Icelandic prompt into English.

Deleted: `assistant.md`, `assistant_core.md`, `chat.md`, `router.md`, `ocr.md`, `vision.md`, both `*_extensions.md`, `APP_HELP_SYSTEM_PROMPT`, `MODELS.BUDGETS`, `ModePolicy.useThinking`, and the unreachable `executeOllamaTask` tool/chat branches (now `executeVisionTask`).

### 2. Local mode silently sent `"..."` instead of the user's question (v3.19.0)

`maxContextChars` was 8000; the assembled directive was 13.5 KB. `remaining = budget − systemPrompt.length` went **negative**, `substring(0, negative)` clamps to `""`, and every local turn shipped a full persona plus a user message of literally `"..."`.

New **`lib/promptBudget.ts`**: the user's message always survives with at least `USER_FLOOR_CHARS`, history is spent newest-first, and a directive that alone exceeds the budget logs `DIRECTIVE TOO LARGE` rather than failing silently. `getLocalPolicy()` now derives RAG/summary budgets from the slack **above** `LOCAL_DIRECTIVE_RESERVE_CHARS` instead of the total, which double-counted the directive. Store v23→v24 raises `localContextChars` to match.

### 3. The tool catalogue drifted from the schemas (v3.19.0)

The model-facing tool list was hand-copied prose in two directive files. `toolSchemas.ts` advertised coordination, procurement, bidder and contact tools that **neither copy mentioned** — and on local, where no native schemas are sent, that markdown *is* the model's entire tool knowledge, so those registers were unreachable. **`lib/toolCatalog.ts`** now generates it from the schemas, grouped by a name-derived key, so a new tool needs no second edit.

Also closed schema gaps that made the quality standard unreachable: `create_task` gained `startDate`/`tags`/`assignee`/`_projectName`, `create_event` gained `location`, and `list_transmittals` (implemented, never advertised) is now offered.

### 4. Atlas could not produce a real file (v3.20.0)

Three export tools were implemented and advertised in **zero** schemas — named only in `assistant.md`, which was dead code. The Rust `knowledgebase_generate_document` wrote **HTML for `format:'pdf'`** and **Markdown for `'docx'`** while reporting success for the requested format. And `browserDocGenerator.ts` — a working jsPDF/docx/xlsx generator — was tree-shaken out of every production build, because its only consumer was the DEV-only browser mock (`doc.save()` and `<a download>` are inert in WebView2).

Now: `renderDocumentBytes()` produces genuine PDF/DOCX/XLSX/MD from Markdown (tables, headings and bullets survive) → `knowledgebase_write_library_file` writes to `{app_data_dir}/library/{kbId}/` → the Markdown is filed as a searchable source. Exposed as the **`create_document`** tool and a Results-panel **Export** menu, both through one code path. `generate_document` does the same via a save dialog for documents going out to a client. Rust `knowledgebase_generate_document` now saves caller-supplied bytes.

### 5. Templates instructed the model to fabricate (v3.20.0)

Of 21 templates, **zero** carried a grounding rule, a language rule or an output route — and two explicitly licensed invention ("generate a realistic register scaffold" when no drawings were found; "create a logical sequence" when no dates were found). In a construction context an invented drawings register is indistinguishable from a real one and gets acted on.

All templates moved to **`lib/notebookTemplates.ts`** behind a shared `TEMPLATE_FRAME` (grounding, source language, status icons, `show_result` routing); `BusinessTemplates.tsx` and `StudioPanel.tsx` are pure renderers. Nine **register templates** added — RFI log, change orders, transmittals, submittals, bid comparison, interface matrix, site inspection, handover index, drawings register — the app's own registers previously had none.

### 6. "Set up from documents" was a dead end (v3.21.0)

The scaffold pipeline is project-first (`createAndExtractSession(projectId, …)`), and the UI mirrored that literally: the Scaffold button rendered **only** when the notebook already had a linked project. So starting a new project from documents hit a dead end, while an already-running project showed a button it rarely needed. Worse, "Set up from documents" ran `handleClose(); navigate('/notebook')` — creating nothing at all.

The wizard now creates the project **and** its notebook, links them, and opens the notebook ready for uploads. The notebook button renders on any notebook holding documents — "Scaffold into project" when linked, "Create project from these documents" when not. `create_project_from_documents` **links** an existing notebook instead of creating a duplicate and copying the files into it, and is advertised so Atlas can run it conversationally.

### 7. Sixteen updates, one row — the Ölgerðin incident (v3.22.0)

Atlas was asked to re-baseline 16 tasks and reported all 16 updated. Nothing changed. The tell: the **same task id on all 16 log lines**. `update_task` ended its lookup with *"use the most recently updated task as a reasonable default"* — so write 1 landed somewhere, **which made that row the most recently updated**, and writes 2–16 all overwrote it. `title` was also applied as a **rename** when the model meant it as a **selector**, so the one victim row was renamed sixteen times.

New **`lib/targetResolution.ts`**: `resolveWriteTarget()` returns `resolved | ambiguous | not-found` and never picks a fallback; `pickUpdateReference()` prefers `id` → `targetName` → `title`, flagging the last case so the caller drops `title` from the update payload. Lookups scope to the project when one is named. Confirmations read back the **row that was written**, and dates render as dates (`formatTimestampAsDate()` — they used to echo raw epoch ms like `1789516799999`). The same fallback existed in `update_project` and `update_event`; all three fixed.

Also surfaced: `create_document` was advertised and implemented but **missing from `isValidToolName`**, so Atlas's calls were silently dropped at dispatch. The invariant's middle link (advertised ⊆ gate ⊆ implemented) had never been tested; it is now.

### 8. Uploaded images produced 0 KB documents (v3.23.0)

Upload writes a **placeholder** onto the `knowledge_base_documents` row and leaves extraction to the ingest worker. The worker stored its result in `asset_text`/chunks/embeddings and **never wrote back** — so an ingested image kept its ~180-character placeholder forever: 0 KB in the Sources panel, and document analysis handed Atlas the placeholder instead of what the vision model had read. `sync_document_content()` closes the loop for images and OCR'd PDFs; its SQL is a const (`DOCUMENT_CONTENT_SYNC_SQL`) with Rust unit tests, because a silent failure there is invisible.

**Cloud vision in ingest was unreachable.** It called `openrouter_client::get_api_key()`, which reads the `OPENROUTER_API_KEY` **environment variable** — real keys live in SQLite. So every uploaded image used local CPU vision regardless of provider, and Gemini users had no cloud path at all. `resolve_cloud_vision()` now reads `settings_get()` and honours `ai_provider` (cloud first when cloud is selected, local first on the fully-local stack, each falling back to the other); `call_gemini_vision()` added; the OpenRouter vision model is no longer hardcoded; all backends share `VISION_SYSTEM_PROMPT` + `parse_vision_json()`. The two env-var-only helpers were deleted rather than left to mislead again.

*(Chat-side image handling was already correct — `visionInput.ts` routes pasted images to Gemini/OpenRouter in cloud mode.)*

### 9. Atlas is named in the UI

`agentName`, chat headings, sidebar, header button, aria-labels, trust-level descriptions, folder-attach copy, the digest modal, and the "who are you" / "what can you do" fast paths all say **Atlas**.

### Tests

Frontend 273 → **362**. New guards: `atlasPrompt`, `atlasIdentityCoverage` (source scan for anonymous personas in English *and* Icelandic, plus the cross-language Rust link), `atlasPromptRuntime` (module-init cycles — many prompts are now built at module load), `promptBudget`, tool-catalogue invariants, `notebookTemplates`, `scaffoldEntryPoints`, `targetResolution`, and `updateTaskTargeting` (the Ölgerðin incident replayed through the real executor with a mocked adapter). Rust: `ingest_worker::document_sync_tests` ×4. The native e2e now also writes a generated document into the library and reads it back off disk.

**Verify:** `tsc` 0 · `cargo check` 0 · `npm run lint` at baseline (63 pre-existing errors, none new) · `lint:ps1` clean · unit **362/362** · Rust ingest-sync **4/4** · `npm run test:e2e:tauri` **PASS** · built + installer 3.23.0.

**Not verified here:** extraction quality against a real Verkís tender package, and live model behaviour against a running llama-server — both need a human in front of the app.

---

## v3.17.6 (2026-07-07) — Atlas reliability fixes + AOG→ZeroClaw cockpit + hybrid loop engine

User-reported, from live daemon data: a garbled Atlas Telegram alert, "duplicated" action-log rows, and a useless self-contradicting AOG page.

**1. Atlas alert reliability (`autonomousAgent/alertQuality.ts`).** The v3.16.5 gate missed a NEW class: grammatically-complete but **looping word-salad** ("Kallaðu á kláruðu kóða fyrir aðrar breytingar til að kalla fram á kóða fyrir aðrar breytingar") — long enough, >5 words, no dangling connective, so it passed. Added `hasExcessiveRepetition()` (rejects a repeated exact 3-word sequence OR collapsed lexical diversity; language-agnostic → catches Icelandic). Dedup window now **persists to localStorage** (`atlas_alert_dedup_v1`) so an app restart no longer re-opens the spam window (the junk had re-sent across days). `send_telegram_message` now returns `metadata:{skipped:true}` on block/dedup (no false "sent" toast, not logged as success) and `{isError:true}` on push failure.

**2. Action log told the truth (`autonomousAgent/executionLayer.ts`).** `_executeStep` set `success: !isSkipped`, so a handler returning an error string WITHOUT throwing (e.g. `update_risk` → "Error: id is required.") was logged `result:'success'` — 6+ such rows found in the live DB. Now `success = !isSkipped && !isError`, where `isError = metadata.isError || isErrorContent(content)` (Error/Failed/Could not/Unable to prefixes). Failed autonomous actions now show as **failed**.

**3. Malformed tool calls repaired (`autonomousAgent/planningLayer.ts` + `toolExecutor.ts`).** qwen3:4b copied the planning-prompt placeholder `args":{"key":"value"}` LITERALLY → `{"key":"risk_id","value":"<projectId>"}`, so `update_risk` failed every cycle. Fixed the prompt placeholders to realistic examples, added `normalizeToolArgs()` at the parse chokepoint (unwraps an exact `{key,value}` object into `{[key]:value}`; applied to all three parse paths), and hardened `update_risk`/`update_change_order` to accept alternate id keys.

**4. AOG page → real ZeroClaw cockpit (Option A).** The `/aog` page previously POSTed to the app's own `api_server.rs` `/v1/chat/completions` (a neutral prompt that *refuses* all notebook actions) while advertising calendar/email/project quick-actions and a false "reads your Outlook" claim — it could do none of them. Rebuilt as a desktop cockpit for the local **ZeroClaw** machine-operator agent (scripts/shell/browser), distinct from Atlas. New Rust commands `zeroclaw_gateway_chat` + `zeroclaw_gateway_health` (`commands/ai.rs`, registered in `main.rs`) proxy to ZeroClaw's gateway on `127.0.0.1:42617` `/webhook` (`{"message"}→{"response","model"}`, runs the full agent turn server-side). **Self-pairing:** the gateway's config `paired_tokens` are SHA-256 hashes, so the app pairs itself via the localhost-only `POST /admin/paircode/new` → `POST /pair` (header `X-Pairing-Code`) → caches the `zc_…` token at `app_config_dir/zeroclaw_gateway.token`, re-pairs on 401. Routed through Rust → no CORS/CSP, token never touches the WebView. `Aog.tsx` rewritten: honest "Machine Operator" identity, false Outlook/notebook claims removed, an **arm/confirm gate** (nothing sends until the user enables machine control for the session), machine-oriented quick actions; ZeroClaw's own OTP still gates destructive shell/file/browser ops. **Verified live** end-to-end against the running daemon (paircode → pair → webhook → `pong`).

**5. Hybrid loop engine — urgency-gated cloud escalation (`planningLayer.ts` + `useAiSettingsStore` v21).** `autonomousAgentEngine: 'local'` is now a **hybrid**: routine low-urgency cycles run free on qwen3:4b, but a cycle whose urgency ≥ new `autonomousCloudUrgencyThreshold` (default 10, configurable in Settings, 99≈pure local) escalates its whole plan step to cloud — cloud-quality judgment + reliable alert exactly when stakes are real, only when a cloud provider is configured. New per-cycle resolver `autonomousUsesCloudForUrgency(score)` (used by `generatePlan`); `autonomousUsesCloud()` kept as the urgency-independent BASE for the loop's pre-observation ollama-busy guard. Settings → Background loop engine explains it + exposes the threshold slider.

**6. Nav.** Submittals → "More" drawer; Emails → primary rail (`navItems.ts`, single source of truth).

**Verify:** `tsc` 0 · `cargo check` 0 · unit suite **273/273** (added 15: alert repetition + gibberish + 8 hybrid-engine resolution) · ZeroClaw integration verified live.

---

## v3.17.5 (2026-07-07) — Live-app verification + `GUNNARS_DB_PATH` honored at boot

**Live end-to-end verification** of the coordination feature and the app as a whole: (1) a new Rust integration test (`coordination_command_e2e::coordination_full_round_trip` in `commands/registers.rs`) drives the REAL `coordination_*` command functions — the same fns the IPC layer calls — against an on-disk SQLite booted via `init_database`: create gate → create interface (blocked, linked) → list filtered by project+milestone → update to accepted → readiness upsert idempotency (same day = same row, overwritten %) → gate-delete detaches (SET NULL) the handoff. PASS. (2) Launched the built binary and confirmed a clean boot: `/health` reports `database healthy` + Ollama reachable, `/v1/dashboard` serves correctly, and on a **fresh** database the full migration chain runs **v1 → v24** ("Migrations completed") with no errors or panics.

**Fix — `GUNNARS_DB_PATH` now honored at boot** (`main.rs`). Previously the boot path hardcoded `<app_data>/database/gunnars.db` and only the *reconnect* path consulted `GUNNARS_DB_PATH`, so the two disagreed and the app could not be pointed at an isolated database for testing. Boot now uses `GUNNARS_DB_PATH` when set (non-empty), else the app-data default — matching the reconnect path. Enables safe isolated testing (verified: launching with the env var opens the temp DB and `/v1/dashboard` returns an empty portfolio) and gives power users a DB-location override. Default behaviour unchanged when the var is unset.

No production behaviour change for normal use. `tsc` 0 · `cargo check` 0 · suite 261/261 + coordination e2e green. Built + installer.

**Native WebView2 e2e harness added** (`.e2e-tauri/`, `npm run test:e2e:tauri`). The existing Playwright suite only drives the Vite frontend in a plain browser (no backend); this new harness drives the **real built app** through a W3C WebDriver session (`tauri-driver` :4444 → `msedgedriver` :4445 → `gunnars-notebook.exe` WebView2), so the full vertical slice is testable: native boot → WebView → React (HashRouter) → the live `withGlobalTauri` IPC bridge → Rust commands → SQLite → rendered DOM, all against an isolated `GUNNARS_DB_PATH` temp DB (never real data). `smoke.mjs` creates a project + coordination gate + interface via IPC, navigates to `#/coordination`, and asserts the blocked handoff renders with its "Stopp" badge — **PASS** (verified on this machine, WebView2 runtime 149.0.4022.98 + msedgedriver 149.0.4022.98). Deps: `selenium-webdriver` (devDep) + `cargo install tauri-driver` + the git-ignored `msedgedriver.exe`. Setup: `.e2e-tauri/README.md`. Test-tooling only — no app-binary change.

---

## v3.17.4 (2026-07-07) — Full-app audit: fixed 14 stale tests (suite green)

Systematic whole-app audit — no app-code defects found; the app compiles and runs correctly. Verified clean: `tsc --noEmit` 0 errors, `cargo check` 0 errors/warnings, tool invariant `advertised ⊆ gate ⊆ impl` holds, IPC boundary (all 205 distinct invoke channels resolve to registered `#[command]`s — 0 dead calls), Rust handler registration (every `#[command]` in `generate_handler!`), nav↔route invariant (every `NAV_ITEMS` href routable), and no WebView2 anti-patterns (no `window.open/alert/confirm/prompt`, no Radix `SelectItem value=""`, no direct localhost `fetch` except the intentional AOG browser-fallback behind the IPC health check, no `ConfirmDialog onCancel`).

**Fixed — 14 stale unit tests** that lagged intended code changes and were failing (masking real regressions): (1) `playbook.test.ts` + `playbook-integration.test.ts` — the `usePlaybookStore` `activeExecutions` was refactored `Map`→`Record<string, …>` (object access everywhere), but the tests still called `.get(id)`/`.size` → converted to `[id]` / `Object.keys(...).length`; (2) `catchup.test.ts` — `LOCAL_CATCHUP_POLICY.maxInputChars` was unified to `8000` at v3.16.0 but the test still asserted `4000` (and its truncation input was sized for 4000) → updated to 8000 / 9000-char input. Suite now **261/261 green**. No production source changed.

---

## v3.17.0–v3.17.3 (2026-07-06/07) — NEW Design Coordination (Samræming) register (schema v23 + v24)

A native, Atlas-driven register to keep multi-discipline design teams (Burður / Lagnir / Rafmagn / Loftræsting / Arkitekt) in sync across milestone gates. The core object is the **cross-discipline interface** — a managed handoff ("Burður → Lagnir: göt í plötum before the Verkhönnun gate") hung off **Verkís phase gates** (Frumhönnun → Forhönnun → Verkhönnun → Útboðsgögn). **Standup-driven — deliberately NO ACC/Autodesk API** (a broken token refresh would be the opposite of bulletproof; the interface register is the real missing piece regardless of data source). RAG is computed in TS at read time, never stored (procurement v22 pattern). Built in four independently-shippable phases. Full plan: `plans/design-coordination-implementation-plan.md`.

**Phase A — foundation (v3.17.0).** Schema **v23**: `coordination_milestones` (gates, FK→projects CASCADE) + `coordination_interfaces` (handoffs; discipline links are SOFT ids into `project_disciplines` + denormalized `provider_label`/`consumer_label` so a handoff stays readable if a discipline changes; `milestone_id` FK ON DELETE SET NULL so deleting a gate detaches, not deletes, its handoffs). 10 Rust CRUD commands (`coordination_milestone_*` + `coordination_interface_*`, interface list filters by projectId AND/OR milestoneId) + ts-rs bindings; `ipc.coordination` facade + channel map. `lib/coordination/`: `trafficLight.ts` (blocked→red, overdue→red, ≤7d→yellow; gate rollup; `canCloseGate` soft-default + per-project `data.strictGate` hard-block), `interfaceTemplates.ts` (4 Verkís gates + standard húsbygging matrix), `types.ts` (derive from bindings). `CoordinationRegister.tsx` (`/coordination` + `fixedProjectId` project-tab embed): gates row + interface table with live RAG + create/edit dialogs + one-click "Staðlað net" seeder; A3 markup print sheet + CSV. Nav `Samræming` (single-source `navItems.ts`), App route, ProjectDetail tab.

**Phase B — Atlas ownership (v3.17.1).** observationLayer `coordinationSummary` (blocked/overdue/dueSoon/gateAtRisk/nextGate) with urgency weighting (blocked & overdue handoff ×4 — contract-critical like an RFI; gate-at-risk ×3; due-soon ×1). planningLayer COORDINATION section + tool arg-hints; whitelist extended. 4 tools (`list_coordination`, `update_interface`, `create_interface`, `create_coordination_milestone` [approval-gated]) across `toolSchemas` + `toolExecutor` (via `ipc.coordination`) + `agentController` ROUTE_REGISTRY + `isValidToolName` + `APPROVAL_REQUIRED_TOOLS`. Chains: `getCoordinationChainSuggestions` (blocked→Risk, overdue→Task) surfaced as an inline row action. `'coordination'` added to `AutonomousAgent` reactiveTypes; `RegisterSummaryRow` Samræming pill. Telegram escalation rides the v3.16.5 alert-quality gate.

**Phase C — readiness heatmap (v3.17.2).** Schema **v24** `coordination_readiness` (per-discipline per-gate self-report: percent/status/blockers/recorded_date; `UNIQUE(project,discipline,gate,date)` → `coordination_readiness_upsert` ON CONFLICT is idempotent within a day, one row/day for the trend; gate delete cascades). `lib/coordination/heatmap.ts` `readinessCell` — the PM's latest self-report wins, else a RAG is DERIVED from the discipline's outgoing handoffs so the grid is never blank. `CoordinationHeatmap.tsx` discipline×gate grid embedded in the register (single project); click a cell to record % / status / blockers. Morning brief (reportingLayer) gains a Samræming line for the worst blocked/overdue handoff per active project.

**Phase D — deep sync + docs (v3.17.3).** `suggestInterfacesFromMeetings` (`meetingSync.ts`) scans standup action items (v21 `meeting_minutes.data.items[]`) for text mentioning two known disciplines and proposes a cross-discipline interface — surfaced as a "Tillögur úr fundargerðum" panel in the register (one-click create, assigned to the next gate) plus a planning-prompt hint so Atlas does the same. Full docs sweep (CLAUDE.md/AGENTS.md/GEMINI.md schema v22→v24 + coordination register/migrations/key-files/chains, APP_STATUS.md, BUILD_STATUS.md). "Handoff timeline" from the plan treated as satisfied by the criticality-sorted interface table + next-gate KPI (a separate widget would be redundant).

**Tests:** 40 coordination unit tests (traffic-light 12, chains 5, heatmap 5, meeting-sync 5, migrations v23/v24) + the v3.16.5 alert-quality suite (11). All green; `tsc --noEmit` 0 errors at every phase. Each phase built + NSIS installer produced.

---

## v3.16.5 (2026-07-06) — Atlas Telegram alerts: quality gate + de-dup

**Symptom.** The user received garbled, cut-off Telegram messages from Atlas ("Kallaðu á kláruðu kóða fyrir aðrar breytingar til a"), repeated verbatim every observe loop (09:10 / 09:20 / 09:58).

**Root cause.** The `send_telegram_message` tool let the small local model (qwen3:4b) author the alert text freeform with **no validation**, and there was **no outbound de-dup** — so a hallucinated, token-truncated string got sent, and each loop re-sent the identical junk.

**Fix.** New `src/renderer/lib/autonomousAgent/alertQuality.ts`: (1) `validateAlertMessage` rejects empty / <25 chars / <5 words / **truncated** (ends on a dangling connective like `til`/`að`/`og`/`to`/`for` with no terminal punctuation — the exact bug signature); (2) `composeAlert` prepends `⚠️ Atlas alert — <project>` so the user always knows why they're being messaged; (3) `isDuplicateAlert`/`rememberAlert` — 6h session-scoped dedup (exact fingerprint + Jaccard ≥0.85). Wired into the `send_telegram_message` handler in `toolExecutor.ts` (blocks + returns corrective feedback to the model); `planningLayer` prompt tightened to demand a complete `{message, project, reason}`. Only the model-authored tool path needed this — the digest / rule-engine / confirmation pushes are deterministic templates. 11 unit tests including the literal bug string. `tsc` 0 errors; built.

---

## v3.16.4 (2026-07-03) — CORS scoped to local origins + audit sweep (stale model refs)

**CORS hardening.** v3.16.3 opened the 9001 API with `AllowOrigin::any()` (`Access-Control-Allow-Origin: *`), which also exposed the (mostly unauthenticated) local endpoints — `/v1/dashboard`, `/v1/tasks`, `/v1/notes`, … — to *any* website the user visits while the app is running. Replaced `any()` with an `AllowOrigin::predicate(is_local_origin)` that allows only local origins (host `tauri.localhost` / `localhost` / `127.0.0.1` / `[::1]` / `*.localhost`, any scheme/port). The AOG page (WebView origin `http://tauri.localhost`) and dev/localhost keep working; arbitrary internet origins are now rejected. The badge's primary path is IPC (`api_health_check`) which needs no CORS at all, so this only gates browser callers.

**Full re-audit — verified healthy** (re-ran after this session's changes): IPC boundary (every invoked channel resolves — 0 dead calls), tool invariant `advertised ⊆ gate ⊆ impl`, field-name bug class still 0 (all hits are defended `?? ` fallbacks or the adapter's intentional snake_case aliasing), no WebView2 traps, AI routing (local/cloud/hybrid) coherent, AI health dots wired (llama-server 8080 · Ollama 11434 · cloud model test), nav invariant (every `NAV_ITEMS` href routable; only `/projects/:id` excluded).

**Stale model references fixed** (main model switched qwen3.5:9b → qwen3:4b at v13 but a few refs lingered): (1) `ChatInterface.tsx` error help text told users to `ollama pull qwen3.5:9b` — wrong model AND wrong backend (local text is llama-server :8080, not Ollama) → now names llama-server :8080 / qwen3:4b + Ollama :11434 for vision/embeddings; (2) `modelLabels` main entry was `qwen3.5:9b` so chat messages showed the raw model id → added the real `qwen3:4b-instruct-2507-q4_K_M` label; (3) `tokenManager` `MODEL_CONTEXT_LIMITS`/`MODEL_OUTPUT_LIMITS` (live — used by `contextCompressor`) lacked the real model id, so it fell back to a 4096 budget instead of the true 16384 window → added `qwen3:4b-instruct-2507-q4_K_M` → 16384/2048.

Version bumped 3.16.3 → **3.16.4**. Verified: `tsc` 0 errors + full Tauri GNU release build clean.

---

## v3.16.3 (2026-07-03) — AOG page: CORS unblock + reliable health badge + stale label

The AOG "Master Conductor" chat page (`/aog`, `pages/Aog.tsx`) permanently showed **Offline** even when the GunnarsNotebook API (`api_server.rs` on `127.0.0.1:9001`) was up. Root cause + fixes:

**1. CORS was missing on the API server.** `api_server.rs` sent no `Access-Control-Allow-Origin`, so any browser/WebView2 cross-origin `fetch()` to `/health` or `/v1/chat/completions` was blocked (the `fetch` throws → page marks itself Offline; the chat POST would fail identically). Settings → Integrations showed "Online" only because it checks via the Rust backend (`api_health_check`, a loopback reqwest — not subject to CORS). Fix: added `tower-http = { version = "0.5", features = ["cors"] }` and a `CorsLayer` (`AllowOrigin::any()` + GET/POST/OPTIONS + `Any` headers) applied as the **outermost** layer (`app.layer(cors)`), so preflight `OPTIONS` is answered before the auth middleware. Permissive CORS is safe here — the server binds `127.0.0.1` only (no remote reachability); ZeroClaw is a server-side client so CORS never affected it.

**2. Unreliable Offline badge.** The check was a one-shot browser `fetch` on mount (no re-check, no refresh, CORS-blocked). Fix (`Aog.tsx`): primary check now uses the Tauri IPC path `api:healthCheck` → `api_health_check` (same as Settings, bypasses CORS; correctly returns `Err` on connect-failure/non-2xx so the badge can't be falsely green), with a browser-`fetch` fallback for non-Tauri/external-browser use (now works thanks to #1). Added a 15s periodic re-check (`setInterval` + cleanup) and a click-to-refresh badge with a `RefreshCw` spinner. Offline notice corrected to "Make sure the app is open — it serves port 9001" (was the misleading "check that ZeroClaw is connected").

**3. Stale model label.** Footer said "AOG uses Gemini 2.5 Flash-Lite" (a retired model; the AOG endpoint actually routes through local qwen3:4b via llama-server) → "Powered by local AI".

Architecture clarified for future work: **AOG online requires the GunnarsNotebook desktop app to be running** — it hosts the 9001 API via `api_server::start` (`main.rs`). ZeroClaw (started by `Start AOG.vbs` → `zeroclaw.exe daemon`) is a *separate consumer* of that API (Telegram/scheduler), not the API provider. Version bumped 3.16.2 → **3.16.3**. Verified: `tsc` 0 errors + full Tauri GNU release build clean (installer rebuilt from committed source).

---

## v3.16.2 (2026-07-03) — Deep architecture audit: 2 "missed connection" fixes + nav single-source-of-truth

Full audit of the AI/model flow, IPC boundary, tool invariant, data-sync, Atlas pipeline, schema, and navigation. **Verified healthy:** IPC boundary (264 registered commands, every frontend channel resolves — 0 dead calls), tool invariant `advertised(toolSchemas) ⊆ gate(isValidToolName) ⊆ impl(toolExecutor)` (the `autonomous_*`/`scaffold_*` tools are handled via `if (toolCall.name===…)` blocks, not `case` labels — don't misflag), field-name bug class still **0** live hits, no WebView2 traps, schema consistent at **v22**. Two real bugs found + fixed:

**1. Atlas was blind to the Change Order register (money).** `AutonomousAgent` REACTED to `change_order` DATA_CHANGED events and COULD create COs, but `observationLayer` never READ them — so a submitted Tilkynning/CO worth millions sitting unapproved was invisible to urgency, health, and the planning prompt (asymmetry: told it can create + reacts to changes, but observes nothing).
- `types.ts` — added `changeOrderSummary` to `AgentObservation` (pendingCount / stalePendingCount / pendingCostImpact / topPending with isTilkynning flag).
- `observationLayer.ts` — populate via `co:list {projectId}` (pending = submitted/under_review; stale = raised >14d; Tilkynning detected from `notes` JSON). Factored `stalePendingCount` into `urgencyScore` (×2, same weight as an overdue submittal) and `healthScore` (−2 each, cap −8). CO `dateRaised` is ms.
- `planningLayer.ts` — injects a **CHANGE ORDERS** section (pending count, stale count, total value, top items) with guidance to `send_telegram_message` chasing client sign-off, not create a dup note/CO.
- `reportingLayer.ts` — morning brief "Priority Items" now surfaces a 💰 line for COs awaiting client sign-off >14d.
- `registerChainService.ts` — **CO detail chain rule**: a CO/Tilkynning pending a client decision ≥14d suggests a dated "chase client for sign-off" follow-up task (`create_task`, due +3d), rendered by the existing `ChainSuggestionBanner` in the CO detail dialog. Dedups by title prefix.

**2. Desktop/mobile navigation had drifted — built pages were unreachable.** Two hand-maintained nav arrays: `components/layout/Header.tsx` (desktop icon rail) and `components/layout/Layout.tsx` (mobile hamburger). Desktop was MISSING Submittals / Automations(/playbooks) / Activity / Memory(/memory) / AOG; mobile was MISSING Procurement / Contacts. On a desktop app the Submittal Register, Memory Vault, Playbooks etc. were effectively unreachable.
- New **`components/layout/navItems.ts`** = single source of truth (`NAV_ITEMS`, with `group: 'primary'|'secondary'|'pinned'`), imported by BOTH Header and Layout. Add/remove nav items THERE only. Invariant: every href needs an App.tsx `<Route>`.
- Desktop `Header` now renders `PRIMARY_NAV_ITEMS` inline (core registers), tucks `SECONDARY_NAV_ITEMS` (Emails/Contacts/Capacity/Catch-Up/Automations/Activity/Memory/AOG) into a **"More" dropdown** (Radix DropdownMenu; highlighted when a secondary route is active), and pins Settings at the far end. Mobile `Layout` renders all items flat in the drawer.

**3. Cosmetic:** `models.ts` `CLOUD_POLICY` docstring corrected from the retired `gemini-2.5-flash-lite` to the current 3.1 default.

Verified: `tsc --noEmit` 0 errors + `vite build` clean. Version bumped 3.16.1 → **3.16.2**.

---

## v3.16.1 (2026-07-03) — Tilkynning: editable status + fully-editable Word (.docx) export

**Editable Tilkynning status.** The `ChangeNotificationDialog` hardcoded `status='submitted'` on save, and Edit opened the Tilkynning form (which had no status field), so every Tilkynning was stuck on "Submitted". Added a **Staða** select (6 statuses) in the dialog's Yfirlit section, plumbed via a new `initialStatus?: CoStatus` prop from `ChangeOrderRegister` (`tilkynningEditStatus` state, set in `openTilkynningEdit`). Status lives ONLY in the authoritative `change_orders.status` column (drives register chips/filters/summary).

**Tilkynning → Word (.docx).** New `components/changeorder/ChangeNotificationDocx.ts` — a browser port (JSZip) of the proven hand-authored OOXML generator at `C:\Users\goe\Build\Formatting\Format M-Hús\generator\`. Produces a fully editable, self-calculating Word doc matching the print/PDF: real `<w:tbl>` tables (right-click insert/delete rows), real formula fields (line cost `=B{row}*C{row}`, `Alls án VSK` = bookmarked `=SUM(ABOVE)`, VAT/total = `=allsanvsk*<factor>` derived from `vskProsenta`), `<w:updateFields/>` so Word offers recalc (Ctrl+A F9), repeating header row, is-IS language, embedded Verkís logo PNG (text-wordmark fallback if the asset can't be read). GOTCHA: `settings.xml` sets `decimalSymbol="."` so the HOURS column must be a plain number (a grouped `1.200` would misparse in `SUM(ABOVE)`); money cells keep `.` grouping because SUM/`=B*C` operate on numeric field results. "Word" button in the dialog footer + a per-row FileDown icon in the register. `jszip` promoted from transitive → direct dependency. Validated: well-formed OOXML + correct formula/bookmark/logo counts + correct totals, re-parsed with `mammoth`.

---

## Ops (2026-06-26) — GitHub backup wired up

- **Private GitHub repo created:** `origin` → `https://github.com/GunniEinars/GunnarsNotebook.git` (PRIVATE — proprietary Verkís hf. code). Default branch `main`; `release/v3.16.0` also pushed. Full history + all 651 tracked files backed up.
- **Auth:** Git Credential Manager (`credential.helper=manager`, GitHub account `GunniEinars`). No tokens in the repo.
- **Auto-backup hook:** local `.git/hooks/post-commit` pushes the current branch to `origin` after every commit (`[auto-push] OK …`). Machine-local, not tracked — re-create on any new clone.
- **Secret audit before first push:** scanned all tracked files — only placeholder/doc strings matched key patterns, no real secrets. `.gitignore` confirmed to exclude `.env*`, `*.db`, `src-tauri/target/`, and build artifacts.
- **`gh` CLI:** not installed system-wide (MSI needs admin/UAC); a portable copy was used for one-off repo creation. Routine push/pull needs only plain `git` + the credential manager.
- See **CLAUDE.md → §4 "Source Control & Backup (GitHub)"** for the standing rules.

---

## v3.16.0 (2026-06-19) — Mode-adaptive AI settings + deep audit fixes (4 silent bugs) + dead-code removal

**Mode-adaptive AI settings (new feature).** Switching AI provider or Atlas loop engine in Settings now auto-tunes the performance + rate limits to the chosen mode, instead of leaving stale manual values the user had to know to change.
- `computeAdaptiveDefaults(provider, engine)` (`useAiSettingsStore.ts`): **local chat** → lean output budgets (chat 1024 / deep 2048 / tool 256 tokens); **cloud/hybrid** → spacious (3072 / 6144 / 512) since cloud is faster, bigger, smarter and needs the room. **Local loop** (free) → 4 actions/hr, 100/day; **cloud loop** (paid) → 2/hr, 30/day. Applied on the provider dropdown + loop-engine button (with a toast); `localContextChars` is intentionally NOT provider-adapted (it's a local-only budget consumed by `getLocalPolicy()`).
- **Dashboard Atlas panel** (`AutonomousAgentPanel.tsx`): the cryptic "checks every 180min" now reads "<urgency> · scan every Xmin" with a colour-coded urgency word (quiet/low/moderate/elevated/critical) so users understand the loop speeds up automatically under load. New `lastUrgencyScore` in `useAutonomousAgentStore`, set each cycle in `AutonomousAgent.scheduleNextTick`.

**Audit fixes — 4 silent bugs (no error shown, feature just didn't work):**
1. **Dead dashboard feature restored** — `scaffold_list_sessions` was the only `*_list` command with a required (non-`Option`) `project_id`. The dashboard "Scaffold sessions awaiting review" + AI scaffold-context call it with `{}` → Tauri rejected the missing arg → silent `.catch(()=>[])` → always empty. Fixed to `Option<String>` (filters when given, returns all when omitted), matching every other list command.
2. **Atlas tool gate** — `isValidToolName()` (filters ALL parsed chat tool calls) was missing 10 tools that are BOTH advertised in the live `toolSchemas.ts` catalog AND implemented in `toolExecutor`: `folder_*` (read/write/list/create_directory/delete/file_exists) + `autonomous_*` (enable/add_goal/complete_goal/list_goals). The model called them → silently dropped → nothing ran. Added all 10; the invariant **advertised ⊆ gate ⊆ implemented** now holds.
3. **Session-count inflation** (`executionLayer.ts`) — `sessionActionCount++` ran before the daily/sandbox/approval gates, so approval-required + blocked actions burned the session counter without executing (and `executeApprovedAction` bypassed the guard). Moved the increment into `_executeStep` (the single real-execution path), matching the already-correct `lastExecutionTime`/daily-count gating.
4. **Context-budget consistency** — `localContextChars` had 4 conflicting defaults (store 8000 / slider-max 6000 / readers 4500); the documented 8000 could never be set. Unified to 8000 (slider 2000–8000, all readers 8000). Corrected stale `num_ctx` docs/UI that claimed "8192" — runtime is actually `MODELS.DEFAULT_NUM_CTX` = **16384** (docs only; runtime unchanged).

**Dead-code removal:**
- Deleted `src/renderer/lib/aiTools.ts` (~1,520 lines: `aiTools`/`ollamaTools`/`AI_SYSTEM_PROMPT`) — **zero importers** repo-wide; `toolSchemas.ts` is the live tool catalog. Verified dead via exhaustive static + dynamic-import + barrel sweep.
- Removed 2 vestigial gate entries (`create_knowledgebase`, `link_knowledgebase`) — advertised nowhere, no executor case; KB/notebook creation is UI-driven.

**Audit verification (no fix needed):** full IPC cross-check — all 199 frontend invokes resolve to registered Rust handlers (0 lost connections); DATA_CHANGED listeners balanced 23/23; all settings have live consumers; RFI/submittal overdue math correct (`responseDue`/`dueDate` are `number` ms in wire types); Ollama Cloud removal clean.

Verified: `npx tsc --noEmit` 0 errors · `cargo check` 0 errors.

---

## v3.15.1 (2026-06-18) — Atlas loop engine split + Ollama Cloud removal + Telegram overdue fix

- **Atlas loop engine setting** (`autonomousAgentEngine`, store v20, default `local`): runs the autonomous observe→plan loop on local qwen3:4b independent of the chat provider, so the frequent background loop stops burning cloud free-tier quota. `autonomousUsesCloud()` in `planningLayer.ts` is the single lever (also drives the loop's ollama-busy guard in `AutonomousAgent.ts`); `cloud` mode auto-falls back to local. UI: Settings → Autonomous Agent → "Background loop engine" (Local / Cloud / Follow chat).
- **Ollama Cloud fully removed**: deleted `OllamaAdapter` + Ollama health cache (`cloudProviderFactory.ts`), `ollamaCloudModel` store field (migration v20 → `openrouter`), Settings dropdown option + model UI + save/load handling, agentController routing (`useOllamaCloud`), `ollama_cloud_stream_chat` (ai.rs + main.rs handler + tauriAdapter channel). cloudProvider union → `'openrouter' | 'gemini' | 'openai-compatible'`. The local stack (`aiProvider='ollama'`) is unchanged. (Inert `ollama_cloud_model` DB column left in place — harmless, avoids fragile positional-index surgery in settings.rs.)
- **Telegram ms/seconds fix** (`telegram_bot.rs`): `build_catchup_text` (pre-existing) and `build_project_status_text` (new) compared ms `due_date` against `now_secs` → overdue/upcoming never matched; fixed to `now_ms` + `/86_400_000`.
- **Settings save path**: stale `gemini-2.5-flash-lite` fallback aligned to `gemini-3.1-flash-lite` + 2.x→3.x auto-heal (matches `initCloudServicesFromDB`).
- Verified: `npx tsc --noEmit` 0 errors · `cargo check` 0 errors.

---

## Output Artifacts

| Artifact       | Path                                                                                                               |
|----------------|--------------------------------------------------------------------------------------------------------------------|
| NSIS Installer | `src-tauri/target/x86_64-pc-windows-gnu/release/bundle/nsis/Gunnars Notebook_3.16.0_x64-setup.exe`              |
| Executable     | `src-tauri/target/x86_64-pc-windows-gnu/release/gunnars-notebook.exe`                                            |

---

## v3.15.0 (2026-06-18) — Cloud model fix · Telegram read path · honest AI status

**Cloud AI restored (external model deprecation, NOT a procurement regression).** Verified against OpenRouter's live catalog: the Gemini **2.5** line was retired (catalog is on **3.x**), so the configured `google/gemini-2.5-flash-lite` returned "model not found" → cloud mode failed. Google direct retired it too (the Settings "Test Model" returned "Not responding" with a valid key).
- Defaults updated → **`google/gemini-3.1-flash-lite`** (OpenRouter) / **`gemini-3.1-flash-lite`** (Gemini direct); `gemini-3.5-flash` as the more-capable option.
- **Auto-heal migration** in `cloudProviderFactory.ts` (frontend) AND `api_server.rs` (the Telegram/AOG cloud path): saved `2.5-flash-lite→3.1-flash-lite`, `2.5-flash→3.5-flash` (substring-safe ordering). Existing users with the dead id are corrected on next launch without touching Settings. Settings Gemini-direct dropdown refreshed to 3.x ids. No AI code, CSP, or adapters were touched by the procurement work — confirmed by diff + the CSP still allowing the cloud domains.

**Telegram read path (out-of-office answers, not hidden notes).** The notebook-assistant Telegram path is capture-only (create task/note/event, no read tools), so "give me a project update" dumped a synthesized note and replied "completed" — useless remotely.
- `telegram_bot.rs`: `build_project_status_text` / `build_projects_list_text` (DB read → formatted text, no AI); new `/status <project>` + `/projects` commands; `is_status_request` + `extract_known_project_name` route natural-language status/update queries (EN + IS) to a real status reply instead of the capture assistant.
- `api_server.rs`: notebook-assistant confirmations now **echo created item titles** (`✅ Note created: "…"`) even when the model adds its own sentence — so capture actions tell you what was saved.

**Honest AI status indicator.** `AiStatusDots.tsx` cloud dot used a key-only `ping()` (`GET /models`) that passes even with a dead model id → header showed green while Settings showed "Not responding." Now it uses the shared **`runCloudModelTest()`** (a real minimal generation vs the configured model, 5-min cached) — the same signal as the Settings Connection Status panel — so a broken cloud model shows RED in both, and the tooltip distinguishes "Not responding — check model/key" from "Not configured."

Bundles everything since 3.14.0: Procurement (Útboð) register, Transmittals/RFI/CO status-crash hardening, Atlas action-log dedup, and the 2.2 MB→634 KB entry-bundle split.

---

## v3.14.3 (2026-06-18) — Performance: bundle split + Atlas cycle trim

**Entry bundle cut from 2,222 KB → 634 KB (−72%)**, eliminating the Vite ">500 KB chunk" warning and sharply reducing cold-start parse time.

- **Lazy-load all route pages** (`App.tsx`): the 8 remaining eager pages — Dashboard, Projects, **ProjectDetail** (367 KB, the biggest — 18 tabs + every register embed), Tasks, Calendar, Notes, **Notebook** (145 KB, rich-text editor), Settings — now `lazy()` like the other routes, behind a single `<Suspense>` around `<Routes>`. Only the shell (Layout/providers/Router) is eager. Verified no stray static imports pull them back into the entry.
- **manualChunks refinement** (`vite.config.ts`): `recharts` split into its own `vendor-charts` (433 KB, async — Dashboard charts were already `lazy()` so it streams in after first paint, off the entry critical path); `react-markdown` isolated into `vendor-markdown`. `vendor-ui` now only the shell-eager `framer-motion` + `lucide-react`.
- **Atlas observation trim** (`observationLayer.ts`): procurement observation is now cheap-first — one package-list query per project; the bidder query + the `lib/procurement` dynamic import + traffic-light maths run **only when the project actually has tender packages**. Projects with no procurement cost a single empty list read per cycle (was 2 calls + a module import).

Measured via `npx vite build`: entry `index-*.js` 634 KB (was 2,222 KB); per-route chunks now separate (Dashboard 83 KB, ProjectDetail 367 KB, Notebook 145 KB, Settings 64 KB, Tasks 57 KB). Runtime startup/memory not instrumented (requires the running app) — bundle reduction measured directly from the build output.

---

## v3.14.2 (2026-06-18) — Atlas action-log duplicate fix ("two of everything at the same minute")

The briefing card kept showing every Atlas action twice at the same minute (inflating "Today" counts). The v3.13.3 dedup only collapsed identical steps *within a single plan* (`AutonomousAgent.uniqueSteps`); it did nothing for the same action arriving via two paths (a reactive cycle racing the scheduled tick, or a 2-action plan whose steps differed only trivially in args), and `reportResult` had no dedup of its own.

- **Recording-layer backstop** (`reportingLayer.ts`): `reportResult` now drops an action that matches a recent one (same project + tool + target + arg-summary + result) within a 120 s window — no event, no cache, no SQLite. Path-agnostic, at the single recording chokepoint.
- **Cache dedup on load**: `_loadFromSQLite` runs `dedupeActions()` so pre-existing duplicates already in SQLite stop inflating the live count/card (and the AI planning history that reads `_cache`).
- **Execution-layer tightening** (`AutonomousAgent.ts`): the within-plan dedup now collapses two `update_*` steps targeting the *same record* on target alone (ignoring trivial arg differences), preventing the wasted double-write at the source.

Note: "Yesterday — No actions taken" is correct when Atlas logged nothing that day (app closed / day off); the v3.11.23 read-timing fix is intact and reads the log reactively.

---

## v3.14.1 (2026-06-18) — Hotfix: register pages crash on unknown status

Fixed a **pre-existing latent crash** ("Cannot read properties of undefined (reading 'icon')") on register pages. `STATUS_CONFIG[item.status]` was accessed without a fallback, so any record whose `status` string isn't one of the known config keys (legacy data carried over by the v18 transmittal backfill, which copies `metadata.status` verbatim) crashed the whole page on render. Added a `statusCfg()` safe accessor that returns a neutral chip showing the raw status string instead of throwing. Hardened all unguarded sites in **TransmittalRegister**, **RfiLog**, and **ChangeOrderRegister** (Submittal already had a `|| STATUS_CONFIG.draft` guard; Risk/Email/Procurement unaffected). Not related to the v3.14.0 procurement feature or the v22 migration — surfaced independently by legacy data.

---

## v3.14.0 (2026-06-18) — Procurement (Útboð) register — tendering / bid management

New feature register, reshaped from the standalone **ProcureTrack** app into a native, single-user, Atlas-driven GN register. **Discarded** ProcureTrack's entire .NET/EF-Core/SQL-Server backend + multi-user workspace-JSON sync; **kept** only the domain model + the tested traffic-light logic, rebuilt local-first on SQLite/Rust IPC.

- **Schema v22** — two new proper tables (NOT notes-based, no backfill): `procurement_packages` (FK→projects `ON DELETE CASCADE`) + `procurement_bidders` (FK→packages). Scalar columns hold queryable/traffic-light fields (`original_bid_validity`, bid dates, status, value); nested detail (milestones, queries[], clarifications[], addenda[]) in a `data` JSON column. `PROCUREMENT_V22_MIGRATION` const + unit test (`v22_creates_procurement_tables`).
- **Rust** — 10 commands (`procurement_package_*` / `procurement_bidder_*`) in `registers.rs`, registered in `main.rs`; ts-rs `ProcurementPackage`/`ProcurementBidder` wire types.
- **Typed boundary** — hand-written bindings + `ipc.procurement.{package,bidder}` facade + `procurementPackage:*`/`procurementBidder:*` channel map + `packageId→package_id` arg mapping.
- **Domain logic** — `lib/procurement/` (trafficLight, calculations, dateUtils, types); risk computed at read time, never stored.
- **UI** — `/procurement` route (Gavel nav) + per-project tab; two-level table (packages → expandable bidders); `PackageDetailDialog` with `AddendaManager` + `BidderItemsManager` (queries Q1…Qn + clarifications) + Contacts linking in `BidderForm`; CSV + iframe print.
- **Atlas** — observation `procurementSummary` (urgency: expired bid ×5 / expiring ≤14d ×3 / overdue query ×2); planning-prompt PROCUREMENT section; tools `create_procurement_package` (approval-gated), `add_bidder`, `update_bidder`, `list_procurement` (whitelist + schemas + executor + validator + ROUTE_REGISTRY); chain rules `getProcurementChainSuggestions` (bid-expiry→Risk, award→contract Task) rendered via `ChainSuggestionBanner`; dashboard `RegisterSummaryRow` pill; `DataChangedDetail` type `'procurement'`.
- **Verify** — `cargo check` 0 errors, `procurement_migration_tests` passed, `tsc --noEmit` 0 errors, bindings intact (no `bigint`), bug-class grep sweep clean.

---

## Build Command

From native PowerShell terminal (recommended):
```powershell
powershell -ExecutionPolicy Bypass -File ./build.ps1
```

From Git Bash / Claude Code (must prepend cargo to PATH first):
```bash
export PATH="/c/Users/goe/.cargo/bin:/c/Users/goe/msys64/mingw64/bin:/c/Users/goe/nodejs:$PATH"
/c/Windows/System32/WindowsPowerShell/v1.0/powershell.exe -ExecutionPolicy Bypass -File ./build.ps1
```

TypeScript pre-check:
```bash
npx tsc --noEmit
```

---

## Build Environment

| Tool      | Version                                | Location                          |
|-----------|----------------------------------------|-----------------------------------|
| GCC       | 15.2.0                                 | `C:\Users\goe\msys64\mingw64\bin` |
| Rust      | 1.92.0 (stable-x86_64-pc-windows-gnu) | `C:\Users\goe\.cargo\bin`         |
| Node.js   | v24.12.0                               | `C:\Users\goe\nodejs`             |
| npm       | 11.6.2                                 | `C:\Users\goe\nodejs`             |
| Tauri CLI | 2.9.6                                  | node_modules                      |

---

## Critical Build Rules

- **ALWAYS** use `build.ps1` — never `npm run build:tauri` directly
- **NEVER** run `cargo clean` before building (causes linker error 53 with MSYS2)
- **NEVER** use `localhost:5173` — always `npm run dev:tauri` for the native window
- **Target:** `x86_64-pc-windows-gnu` via MSYS2 MinGW64
- When running from Claude Code / Git Bash: prepend `C:\Users\goe\.cargo\bin` to PATH manually

### .cargo/config.toml

```toml
[build]
target = "x86_64-pc-windows-gnu"

[target.x86_64-pc-windows-gnu]
linker = "gcc"
ar = "ar"
```

---

## Changelog

### v3.13.5 — 2026-06-16

**Clarity: Telegram "Allowed senders" relabel + live Alert-delivery status in Settings**

Verified: `tsc` 0 · `cargo check` 0. Follow-up to v3.13.4 — makes the inbound-allowlist vs outbound-delivery distinction visible instead of confusing.

- **Backend** — `handle_message` now also persists the sender's `@username` (`telegramChatUsername`) alongside the chat_id. New `telegram_get_push_target` command returns `{ chatId, username }` (registered + `telegram:getPushTarget` channel) so the UI can show whether — and to whom — Atlas alerts can be delivered. `persist_chat_id` → `persist_push_target(chat_id, username)`.
- **Settings UI** — the "Allowlist" section is relabelled **"Allowed senders"** with text clarifying it's an *incoming* access filter only. A new **Alert delivery** panel shows: a green "Atlas can send alerts to @you" when a chat_id is captured, or an amber "send your bot a message once" prompt when not; a per-entry status list (Receives alerts / Can message the bot / **Bot — can't receive alerts** for usernames ending in "bot", per Telegram's bot-username rule, which covers `@ChatAOGBot`); and a one-line explanation of the message-the-bot-first requirement. Includes a refresh button to re-check after messaging the bot.

### v3.13.4 — 2026-06-16

**Fix: Atlas Telegram pushes silently dropped after app restart**

Verified: `cargo check` 0 errors. Diagnosed against the live DB (bot token present, so configured; the failure was the proactive-push target).

- **Root cause** — `telegram_bot.rs` kept the proactive-push target (`LAST_KNOWN_CHAT_ID`) **in memory only**. It's set when the bot *receives* a message and reset to `0` on every app launch. `send_proactive_push` returns `false` (silently) when it's `0`. So after any restart, until the user re-messaged the bot, `send_telegram_message` couldn't deliver. (The bot is configured and auto-starts polling — only the push target was lost.)
- **Fix** — persist the chat_id to `user_preferences` (`telegramChatId`) whenever it changes in `handle_message`, and restore it into `LAST_KNOWN_CHAT_ID` in `start()` (covers both auto-start on boot and manual start from Settings). Proactive pushes now survive restarts with no need to re-message the bot.
- **Hardening** — `send_proactive_push` now retries as **plain text** if the HTML-formatted send fails, so a stray `<`/`&` in an Atlas message (HTTP 400 from Telegram's HTML parser) can no longer silently drop a notification.

### v3.13.3 — 2026-06-16

**Fix: Atlas action log never persisted (Yesterday always blank) + duplicate same-minute actions**

Verified: `tsc` 0 · Vite build clean. Diagnosed against the live DB (`agent_action_log` had **0 rows** despite the UI showing today's actions).

- **Persistence bug (root cause of "Yesterday: No actions taken")** — `reportingLayer.ts` called `tauriAdapter.invoke('agent_log_add', logEntry)`, spreading the entry's fields flat. The Rust command is `agent_log_add(entry: AgentLogEntryInput)` — it needs a single `entry` arg. Tauri couldn't deserialize the flat payload, the call threw, and the `.catch()` swallowed it → **nothing was ever written to SQLite**. Because `agent_log_list` then succeeded (returning the empty table), the localStorage fallback in `_loadFromSQLite` was never consulted either. Net: the action log reset to empty on every relaunch, so only the current in-memory session ever showed and "Yesterday" was permanently blank. Fix: wrap the payload as `{ entry: logEntry }` (the IPC arg-shape class of bug — see `ipc-arg-shape-fragility`). This was NOT caused by reinstalling; the DB (and emails/memories/meetings) always persisted correctly — only the agent log write was broken.
- **Duplicate same-minute actions** — `AutonomousAgent` multi-action cycles (urgency > 9 → 2 actions) execute every step in `plan.steps`. When the planner emitted the same action twice (e.g. two `update_task` steps on the same task), both ran and both were logged → "two of everything at the same minute". Fix: dedup `plan.steps` by `toolName|relatedTaskId|args` signature before the execution loop, so an identical action runs/logs at most once per cycle. (Distinct cycles acting on the same task across different minutes is still legitimate.)

### v3.13.2 — 2026-06-15

**Architecture roadmap Phase 3 COMPLETE — notes→tables: `meeting_minutes` (schema v21)**

Verified: `tsc` 0 · `cargo test` 60 passed (incl. v19 + v20 + v21 backfill tests) · Vite build clean.

- **Schema v21** (`database.rs`): new `meeting_minutes` table. The full Verkís FS-013-05 `MeetingMinutesData` (nested `attendees[]`/`items[]`) is preserved verbatim in a `data` JSON column; scalar fields (`meeting_title`/`meeting_no`/`meeting_date`/`language`) are flattened for queryability. Idempotent boot backfill from notes where `json_extract(metadata,'$.subtype')='meeting_minutes'` (**discriminator is `subtype`, not `type`**). Additive — source notes retained. Migration SQL extracted to `MEETING_MINUTES_V21_MIGRATION` const + unit-tested (`v21_backfills_meeting_minutes_from_notes`).
- **Commands** (`commands/registers.rs`): `meeting_minutes_create/list/get/update/delete`, registered in `main.rs`. ts-rs `MeetingMinutes` wire type exported (`data: unknown`). `ipc.meetingMinutes` facade + `meetingMinutes:*` channelMap.
- **Frontend**: `meetingMinutesTypes.ts` adds `recordToMeeting()` (coerces a record's `data` → `MeetingMinutesData`). All consumers migrated off `note:*`:
  - `MeetingMinutesDialog` — load-previous / save / delete via `ipc.meetingMinutes.*`; emits `DataChangedDetail` type `meeting_minutes`.
  - `MeetingIntelligence`, `Calendar` (dots), `CalendarIntelPanel` (month count, recent list, pre-meeting brief, last-minutes) — read the table; `CalendarIntelPanel` loads records itself + listens for `meeting_minutes`/`all` changes (no longer takes `allNotes`).
  - `observationLayer` — **fixed a latent bug**: it filtered `meta.type==='meeting_minutes'` (wrong — it's `subtype`) and read `meta.actionItems` (nonexistent), so meeting action items never surfaced to Atlas. Now reads the table and maps `data.items` (topic/actionBy/dateRequired) → incomplete action items.
  - `AutonomousAgent` reactive types + `DataChangedDetail` union extended with `meeting_minutes`.
- **Phase 3 status**: transmittals (v18) + email_intel (v19) + atlas_memory (v20) + **meeting_minutes (v21)** all migrated. Tilkynning is **already in a proper table** (`change_orders`, `subtype:'tilkynning'`) — not the shared notes register — so it needs no notes→table migration (see APP_STATUS known-limitations). Phase 3 is complete.

### v3.13.1 — 2026-06-15

**Architecture roadmap Phase 3 — notes→tables migration: `atlas_memory` (schema v20)**

Verified: `tsc` 0 · `cargo test` 58 passed (incl. v19 + v20 backfill tests) · Vite build clean.

- **Schema v20** (`database.rs`): new `atlas_memory` table (flattened cols: `source`, `category`, `confidence`, `last_accessed`, `access_count`, `tags` JSON, `project_id`, timestamps). Idempotent boot backfill from pre-v20 notes (`INSERT OR IGNORE … SELECT … json_extract(metadata,'$.…') FROM notes WHERE json_extract(metadata,'$.type')='atlas_memory'`). **Additive** — source notes left in place (NotesBoardView / TaskIntelPanel still filter them out by `metadata.type`). Migration SQL extracted to `ATLAS_MEMORY_V20_MIGRATION` const + unit-tested (`v20_backfills_atlas_memory_from_notes`).
- **Commands** (`commands/registers.rs`): `atlas_memory_create/list/get/update/delete`, registered in `main.rs` `generate_handler![]`. The flattened DB columns are re-assembled into a nested `metadata` object (`AtlasMemoryMeta`) on read, matching the original notes-metadata shape so the frontend contract is unchanged. ts-rs exports `AtlasMemory` + `AtlasMemoryMeta` bindings.
- **Frontend** (`atlasMemory.ts`): all 9 `ipc.note.*` calls migrated to `ipc.atlasMemory.*`. Types now derive from the ts-rs wire types (`AtlasMemory`/`AtlasMemoryMeta`). `loadRelevantMemories`/`listAllMemories` simplified — no more notes-table scan + `metadata.type` filter (the table holds only memories). MemoryVault.tsx untouched (already routed through the service layer). `tauriAdapter` channelMap + `ipc.ts` facade entry (`atlasMemory: crud<AtlasMemory>`) added.

### v3.13.0 — 2026-06-14

**Architecture roadmap Phase 3 — notes→tables migration: `email_intel` (schema v19)**

Verified: `tsc` 0 · `cargo test` passed · Vite build clean.

- **Schema v19** (`database.rs`): `email_intel` proper table + idempotent SQL backfill from notes (`metadata.type='email_intel'`) on boot. Migration SQL extracted to `EMAIL_INTEL_V19_MIGRATION` const + unit-tested. `email_intel_create/list/get/update/delete` commands; `emailIntel:*` channelMap + `ipc.emailIntel` facade. Email components (`types.ts`, `EmailRegister`, `EmailCard`, `EmailImportDialog`) migrated off `note:*`.
- **Git baseline**: repo initialised; snapshot commit of Phase-2-complete state (`ba454ba`), then `45c6d9b` for the email_intel migration. Phase 3 work proceeds on the `phase3-email-intel` branch.
- **Codegen gotcha documented**: `cargo test` regenerates raw `lib/bindings/` (with `bigint`) — always run `npm run gen:bindings` after, never `cargo test` alone.

### v3.12.7 — 2026-06-12

**Architecture roadmap Phase 2 — typed Rust↔TS boundary (ts-rs), registers domain**

Verified: `tsc` 0 · `cargo check` 0. Decision: chose **ts-rs 12** over tauri-specta — tauri-specta is still RC and was historically incompatible with Tauri 2.9.x (risk to the shipping build); ts-rs is stable, headless (cargo-test codegen), and serde-aware. The `ipc.ts` facade already covers the typed-client gap.

- **Codegen pipeline** (`npm run gen:bindings`): `cargo test export_bindings` → `node scripts/fix-bindings.cjs`. The post-processor converts ts-rs's `bigint` → `number` (every Rust i64/u64 here is a ms-timestamp/count well under 2^53) and writes a barrel `index.ts`. ts-rs dep added to `src-tauri/Cargo.toml` (export tests are `#[cfg(test)]`; the TS trait impls are tiny). ts-rs resolves `export_to` relative to `src-tauri/src/` → `../../src/renderer/lib/bindings/`.
- **Generated bindings** (`src/renderer/lib/bindings/`): `Rfi`, `ChangeOrder`, `Transmittal`, `ProjectRisk`, `ProjectSubmittal`, `ProjectContact` — generated directly from the Rust structs (serde renames honoured, so camelCase parity is automatic).
- **34 bindings generated** across every domain (registers + core entities + finance/knowledge/ai/settings/system return types). `serde-json-impl` feature enabled so structs with `serde_json::Value` fields derive; the post-processor inlines ts-rs's external `JsonValue` import as `unknown` and removes the stray `src-tauri/bindings/` dir.
- **Registers domain wired**: RfiLog, ChangeOrderRegister, RiskRegister, SubmittalRegister, TransmittalRegister, ContactsRegister redefine their interfaces as `extends Omit<XWire, …narrowed…>`.
- **Core shared entities wired** (`src/shared/types/index.ts`): `Project, Task, Note, CalendarEvent, KnowledgeBase, KnowledgeBaseDocument, TimeEntry` now derive from their wire types. This **fixed a long-standing type-lie** — these declared timestamps as `Date` while the runtime/JSON uses `number` (ms). Reconciling Date→number surfaced only **13 real fixes** (mostly dev-only `mockElectron` mock data), incl. a genuine latent bug: virtual recurrence events in `Calendar.tsx` were storing `Date` objects where the field is `number`.
- **Long-tail duplicates wired**: `PerformanceMonitor` (AIModelPerformance/AvailableModel/ModelHealth — imported directly, 3 hand-written interfaces retired) and `JobProgressPanel` (IngestJob→IngestJobView, Asset view via `Pick<AssetWire,…>`). `AssetStatusBadge.Asset` and `docNotesCache.DocNotes` deliberately left — same name, different semantics (UI-status / parsed-analysis), not wire duplicates.
- **Typed inputs (frontend facade)**: `lib/ipc.ts` `crud<W>()` now types returns to the wire type W and **create/update payloads as `Partial<W>`** — so `ipc.rfi.create({ subjetc })` (typo) fails compilation. timeEntry kept as a loose `Dict` (its `hours` input field is derived to `durationMinutes` server-side, so input ≠ return shape).
- **Net effect**: a Rust struct field rename/retype/removal now fails frontend compilation for the registers domain AND the core entities used app-wide; create/update payloads through `ipc.*` are field-checked. The field-name + arg-shape drift bug class — root cause of both audit passes — is structurally eliminated for the highest-risk types.
- **Roadmap status**: Phase 0 ✅, Phase 1 ✅, **Phase 2 ✅** (pipeline + registers + core entities + long-tail + typed-input facade). Deferred opt-ins: route the 6 register *pages*' create/update through `ipc.*` to realize payload typing there; convert Rust `data: serde_json::Value` params to typed structs (subtle serde-default risk — focused follow-up); bindings-freshness CI check once git/CI exists. **Next: Phase 3 (notes→tables).**

### v3.12.6 — 2026-06-12

**Gantt month-mode fix + architecture roadmap Phase 0 (hygiene) & Phase 1 (commands.rs split)**

Verified: `tsc` 0 · `cargo check` 0 · `vite build` clean.

#### Gantt chart — month mode rendering
- **`GanttChart.tsx`**: month mode advances a week per column (`stepDays = 7`) but each header/grid column was only `pixelsPerDay` (5px) wide — one day's width for a week-span, while bars are positioned per-day. The grid was compressed 7× vs the bars → month labels overlapped ("2028026"), `totalWidth` was 7× too small, bars detached and crammed left. Fix: `columnWidth = pixelsPerDay × stepDays` used for header columns, grid columns, and `totalWidth` (bar math untouched). Also suppressed meaningless weekend shading in month mode + no-clip month labels. Day/week modes unchanged.

#### Phase 0 — Repo hygiene
- **Bundle**: added a `vendor-docs` manualChunk (`jspdf`, `mammoth`, `xlsx`) to peel heavy doc-processing libs out of the main app chunk.
- **Root declutter**: moved 45 orphaned `test_*`/`check_*`/`smoke_*`/etc. scripts → `scripts/archive/`, 14 log artifacts → `logs/`, 14 dated report `.md`s → `docs/archive/`. (Verified 0 build/CI references before moving; all `build*`/`dev*`/`run*` scripts kept in place.)
- **`.gitignore`**: added `temp_check/`, `temp_extract/`, stray shell artifacts, `*.tsbuildinfo` (repo is not yet git-initialised — this is future-proofing).

#### Phase 1 — `commands.rs` split (W2)
- The 13.9k-line / 526 KB `src-tauri/src/commands.rs` monolith is now `src-tauri/src/commands/` — `mod.rs` (shared types + re-exports) plus **8 cohesive domain modules**: `entities` (project/task/note/event), `registers` (rfi/risk/co/submittal/transmittal/contact), `finance` (time/finance-row/deliverable/cost-estimate/analytics), `knowledge` (KB/embedding/conversation/scaffold/asset/ingest/RAG + unit tests), `ai` (chat/stream/performance/op-log), `system` (file/system-fs/backup/dialog/web-search/trace/export), `settings` (settings + user-prefs), `telegram`.
- All 193 `#[command]`s preserved; `generate_handler![]` unchanged (flat re-export via `pub use <module>::*`). Each module carries a uniform import prelude (`#![allow(unused_imports)]`). Pure refactor — **no behavior change**, verified by `cargo check`. A `commands.rs.bak` is kept outside the tree during transition.
- **Roadmap status**: Phase 0 ✅, Phase 1 ✅. Next: Phase 2 (tauri-specta typed boundary), Phase 3 (notes→tables), Phase 4 (agent-boundary cleanup — direction chosen: keep both, clarify boundary).

### v3.12.5 — 2026-06-12

**Deep-dive audit: IPC arg-shape bug class + 5 architectural improvements (frontend-only, no Rust changes)**

Full systematic sweep — inventoried all 249 registered Rust commands vs every frontend `invoke()` channel, audited every create/update arg shape, read the core orchestration logic. Verified: `tsc` 0 errors + Vite build clean.

#### Bugs fixed (silent runtime IPC failures — invisible to tsc)
- **`rule_create` (Playbooks "Create rule") was 100% broken** — Rust `rule_create(rule: WorkflowRuleInput)` takes a `rule` arg, but `tauriAdapter` auto-wrapped create payloads as `{ data }`. Added a `rule_create`/`rule_update` exception in the adapter + correct `{ rule }` shape.
- **`updateMemory` (MemoryVault edit) silently no-op** + **Atlas memory access-count never incremented** — `note:update` calls passed fields flat instead of `{ id, data: {...} }`.
- **Atlas `update_time_entry` + `rename_notebook` tools errored** — `time_entry:update` / `knowledgebase:update` passed flat args (Rust wants `(id, data)`).
- **Atlas never saw any project brief** — `observationLayer` called non-existent `project_brief:get`; corrected to `project_brief_load` + parse. `hasBrief` was always false → every project mis-scored −5 urgency.
- **FolderBrowser new-file / new-folder / delete-file were dead** — used native `prompt()`/`confirm()` (return null/false in WebView2). Replaced with `ConfirmDialog` + inline `Input`.
- **RiskAgent fed AI a wrong count** — `t.status === 'in_progress'` vs canonical `'in-progress'` (always 0). Fixed; matching `taskAgent` line too.
- **AI-created RFI priority** — `aiTools.ts` schema offered `normal`/`urgent`; aligned to register's `low/medium/high/critical`.

#### Value improvements (the 5 recommendations, implemented)
1. **Typed IPC facade — `src/renderer/lib/ipc.ts`** (NEW): single typed entry point (`ipc.note.update(id, data)`, `ipc.rule.create(rule)`, …) that constructs the exact arg shape each Rust command expects, ending the name-matching guesswork that caused the bug class above. Previously-fragile call sites migrated onto it: `atlasMemory` (all note ops), `toolExecutor` (time-entry + knowledgebase), `observationLayer` (project brief), `Playbooks` + `ruleEngine` (all rule ops). **Prefer `ipc.*` over `tauriAdapter.invoke()` for new code.**
2. **Stopped silently swallowing write errors** — the 3 best-effort `.catch(() => {})` on writes now log (`atlasMemory`, `NewProjectWithAI`, `useAutonomousAgentStore`). (The adapter already `console.error`s every failure.)
3. **Revived dead connections** — `task:status_changed` is now emitted from `Tasks.tsx` (Kanban drag, status panel, generic update), so the long-dormant ScheduleAgent critical-path + TaskAgent dependency warnings actually fire (compute-only, idle-gated). `conversationMemory.ts` repointed from non-existent `storage:*` commands to `localStorage`.
4. **Truthful agent types** — `agentContext.Task.assignedTo` → `assignee`, `Note.created_at/updated_at/project_id` → camelCase (matching the Rust serde output). The wrong declarations had forced defensive `?? snake_case` reads across the legacy agents.
5. **Smaller production bundle** — `mockElectron` (755 kB) is now gated on `import.meta.env.DEV`, so Rollup tree-shakes it out of the Tauri build (it only runs in browser dev mode).

### v3.12.4 — 2026-06-11

**Task assignee field + Capacity Heat Map click-to-edit**

#### EditTaskDialog — Assignee field (end-to-end)
- **`EditTaskDialog.tsx`**: Added `assignee` state field — initialised from `task.assignee` on open, full Input field in the form (between Status/Priority row and Start/Due Date row). Always sent in the `task:update` payload as `assignee: assignee.trim()` so clearing the field (empty string) is stored correctly. Rust `task_update` already accepted `assignee` (line 954) — only the frontend was missing it.
- **`emitDataChanged` now fires from EditTaskDialog**: `{ type: 'task', action: 'update', id }` emitted after every successful save. Previously missing — Atlas reactive cycle, TaskIntelPanel, Dashboard, and RegisterSummaryRow were not notified when a task was edited via the dialog. All callers (Tasks page, TaskList, ProjectDetail Gantt) benefit automatically.

#### CapacityView — Popover redesigned
- **Click task → opens EditTaskDialog** (was: navigate to project page). Clicking the task title/body in the cell popover now opens the full Edit Task dialog — the intended workflow when a task is unassigned is to type in the Assignee field right there. Dialog closes the popover first.
- **Project-link icon button**: Each task row in the popover gains a small `ExternalLink` icon button on the right that still navigates to the project page for those who want it.
- **Assignee shown in popover subtitle**: Each task shows `· AssigneeName` or `· Unassigned` below the title — visible state before clicking.
- **Grid reload on save**: `onTaskUpdated` calls `load()` — a task re-assigned from Unassigned moves to its named row on the grid immediately.

---

### v3.11.17 — 2026-06-10 (latest — third audit pass)

**Third deep-dive audit — transmittal migration orphans + routing gaps**

#### Transmittal Migration Orphans (v18 migration left these reading from old notes pattern)
- **`handoverService.ts`**: Handover PDF was showing 0 transmittals. Now fetches from `transmittal:list`.
- **`HandoverView.tsx`**: Live handover view showed 0 transmittals. Fixed to use proper table.
- **`reportGeneratorService.ts`** `getTransmittalSummary()`: All report transmittal counts were 0. Fixed.
- **`PmBriefingWidget.tsx`**: "stale transmittals" dashboard alert had TWO bugs — checked `n.type` (field doesn't exist on notes, so always 0) AND read from notes table. Now reads from `transmittal:list` with correct `t.status` field. This alert was **silently broken for the entire life of the app** and now works.
- **`api_server.rs`** `handle_transmittal_create`: ZeroClaw POST /v1/transmittals created notes instead of transmittal table rows. Now calls `transmittal_create` Rust command, counts existing transmittals for auto ref_no, emits `"transmittal"` data changed event.

#### Routing Gaps
- **`agentController.ts` ROUTE_REGISTRY**: Added `LIST_CONTACTS`, `LIST_TRANSMITTALS`, `DELETE_RFI`, `DELETE_RISK`, `DELETE_SUBMITTAL`, `DELETE_CHANGE_ORDER`, `SEND_TELEGRAM_MESSAGE`. These tools existed in `isValidToolName` but were missing from the pre-LLM routing registry — the chat agent couldn't dispatch them via keyword routing.

#### PlaybookEngine Tool Execution
- **`PlaybookEngine.ts` `executeToolCall()`**: Step was always returned as `status: 'completed'` even when the tool returned an error message (e.g., "Error: duplicate task blocked"). Fixed: results starting with `"Error:"` or with `metadata.skipped` set are now returned as `status: 'failed'` with the error propagated. Playbook execution chains no longer continue past failed steps.

#### Verification Results
- AOG semaphore (api_server.rs line 418): CONFIRMED CORRECT — Rust `let _permit` (with name, not bare `_`) holds the permit until scope end. Not a bug.
- create_cost_estimate chain action: CONFIRMED WIRED — handled in `executeChainAction()` in registerChainService.ts, not in toolExecutor. Correct by design.
- `ollamaService.ts` BackendRouter routing: CONFIRMED CORRECT — `backendAwareTextChat` routes all non-streaming text through `ai_text_chat_blocking` (BackendRouter → llama-server).

---

### v3.11.17 — 2026-06-10 (second audit pass)

**Audit bugs + ROUTE_REGISTRY + agent log + contacts + status normalisation**

*(See full entry below)*

---

### v3.11.17 — 2026-06-10

**Major intelligence sprint + full system audit (all items fixed)**

#### Atlas Intelligence (Phase 1)
- **7-day health trend** (`observationLayer.ts`, `planningLayer.ts`): After each observation cycle, reads last 7 days from `project_health_history` and computes `healthTrend` (direction, delta, worstScore, consecutiveDecliningDays). Injected into every Atlas planning prompt so Atlas reasons about trajectory, not just today's snapshot. Includes action guidance for 3+ consecutive declining days.
- **Portfolio overload detection** (`observationLayer.ts` `detectPortfolioOverload`): Cross-project aggregation of overdue+stalled tasks by `assignee` field. Workers with 3+ items flagged in `crossProjectContext` injected into planning prompt with suggestion to re-balance via `update_task`.
- **Meeting follow-up loop** (`observationLayer.ts`): Reads last meeting minutes note (type='meeting_minutes'), injects all action items from meetings in the last 14 days as `incompleteActionItems`. Atlas can now ask "did these get done before the next meeting?" Planning prompt gains INCOMPLETE MEETING ACTION ITEMS section.
- **AgentTaskItem.assignee** (`types.ts`): Added optional `assignee` field to rich task type; populated in overdue/stalled task mapping.

#### Atlas UX
- **Edit-before-approve** (`AutonomousAgentPanel.tsx`): Pencil icon on every approval card expands an inline edit form for all tool args (text inputs for strings, number inputs for likelihood/impact/cost). Approve button uses edited args; feedback records whether user edited.
- **Atlas reasoning in dashboard** (`AtlasTodayCard.tsx`): Action strip now shows `entry.reasoning` (why Atlas did it) instead of raw args summary. ChevronRight icon removed (unused var fix).

#### Telegram Two-Way
- **Inline keyboard approval** (`telegram_bot.rs`, `commands.rs`, `executionLayer.ts`, `AutonomousAgentPanel.tsx`): When Atlas hits the approval gate, it simultaneously sends a Telegram alert with ✅ Approve / ❌ Reject inline keyboard buttons. `TELEGRAM_APPROVAL_RESULTS` static queue in Rust collects callback results. `telegram_drain_approval_results` Tauri command drains the queue. Frontend polls every 10s **only when approvals are pending** (efficiency fix). Two new Rust commands registered in `main.rs`, two new channelMap entries in `tauriAdapter.ts`.

#### Contact Registry (schema v17)
- **`project_contacts` table** (`database.rs` v17): id, name, company, email, phone, role, notes, projects (JSON), source, timestamps.
- **Rust commands** (`commands.rs`, `main.rs`): `contact_create/list/get/update/delete` + `contact_extract_from_registers` (mines RFI/CO/Submittal `sent_to`/`raised_by` fields, deduped by name).
- **Frontend** (`ContactsRegister.tsx`, `App.tsx`, `Header.tsx`): `/contacts` route, Users icon in nav. Grouped by company, search filter, company chip filters. Edit (pencil icon on hover) + delete (confirm dialog). Project linking in edit dialog (toggle buttons). Linked project names shown per contact row.
- **CommandPalette** (`CommandPalette.tsx`): Added Contact type — searches name, company, email, role. Teal Users icon.
- **Atlas integration** (`toolSchemas.ts`, `toolExecutor.ts`, `types.ts`): `list_contacts` tool in CHAT_TOOLS + AUTONOMOUS_TOOL_WHITELIST. `list_contacts` case in toolExecutor with company/role filtering.
- **AiAuditEntityType** (`useAiAuditStore.ts`, `AiAuditPanel.tsx`): Extended with `'transmittal' | 'contact'`. DELETE_COMMANDS + EntityIcon updated.

#### Transmittals Proper Table (schema v18)
- **`transmittals` table** (`database.rs` v18): id, project_id, title, ref_no, revision, type, sent_to, sent_date, status, description, drawings (JSON), linked_rfi_id, timestamps. SQL migration from notes on first boot (idempotent).
- **Rust commands** (`commands.rs`, `main.rs`): `transmittal_create/list/get/update/delete`. `transmittal_list` takes optional `project_id`.
- **Frontend** (`TransmittalRegister.tsx`): Rewritten to use `transmittal:list`, `transmittal:create`, `transmittal:update`, `transmittal:delete` IPC. Dead `noteToTransmittal`/`transmittalToNotePayload` helpers removed.
- **Observation layer** (`observationLayer.ts`): Transmittal section now uses `transmittal:list` (was `note:list` + JSON filter).
- **toolExecutor** (`toolExecutor.ts`): `create_transmittal`, `update_transmittal`, `list_transmittals` all updated to use proper table commands.

#### RFI → CO Chain Prefill
- **`registerChainService.ts`**: RFI→CO suggestion now pre-fills `costImpact` as a real number (fills the CO cost impact box), title includes RFI reference number, description body includes spec ref / date raised / date answered / sent_to / full question + response / cost note. `raisedBy` and `submittedTo` also pre-filled.

#### Calendar-Aware Morning Brief
- **`reportingLayer.ts` `generateAgentDailyDigest`**: Completely redesigned. Fetches today's calendar events; for each event's linked project fetches overdue RFIs (with days count), critical risks, overdue tasks. Scans all active projects for RFIs >14d unanswered + critical risks with no mitigation. Format: 📅 Today's Schedule / ⚠️ Priority Items / 📋 Atlas Yesterday. Sent via Telegram each morning (once per day, deduped via localStorage).

#### Bug Fixes
- **Self-trigger suppression** (`AutonomousAgent.ts`): `lastAtlasActionByProject` map with 90s cooldown. When Atlas acts on a project, DATA_CHANGED_EVENT from that project is suppressed for 90s — prevents Atlas from re-observing its own changes and duplicating actions. Map cleared on stop.
- **Multi-action rate limit fixed** (`executionLayer.ts`, `AutonomousAgent.ts`): `executePlan` takes new `isWithinCycle` param. Steps 2+ in a multi-action plan pass `isWithinCycle=true`, bypassing the inter-step rate limit check. Daily/session limits still apply. Multi-action mode (urgency > 9 → 2 actions) now actually executes both actions.
- **Agent log unbounded growth** (`commands.rs`, `AgentActionLog.tsx`): `agent_log_add` now trims table to newest 1000 entries after each insert. "Clear" button added to AgentActionLog component (calls `clearActionLog()`).
- **`on-hold` vs `on_hold` status normalization** (`EditProjectDialog.tsx`, `aiTools.ts`, `database.rs`): UI form and aiTools enum now both write `on_hold` (underscore). DB startup runs `UPDATE projects SET status='on_hold' WHERE status='on-hold'` to normalize existing records.
- **ChainSuggestionBanner `create_note` dedup** (`ChainSuggestionBanner.tsx`): `checkAlreadyFulfilled` now handles `create_note` action — checks for existing notes with matching title prefix, hides the suggestion if one exists.
- **DB reconnect path** (`database.rs`): `get_connection()` and `get_read_connection()` now use `DB_PATH` static (set in `init_database`) instead of `GUNNARS_DB_PATH` env var (never set) for stale-connection reconnection.
- **Schema v16 error handling** (`database.rs`): Changed from `?` (fatal propagation) to `match` pattern consistent with v13–v15 migrations. App no longer crashes at startup if v16 migration encounters any edge case.
- **Meeting action items cross-reference** (`observationLayer.ts`): Removed fragile task-title exact-match filter (too many false negatives). Now passes all action items from meetings in the last 14 days. Atlas judges which are done from project context.
- **Telegram approval polling** (`AutonomousAgentPanel.tsx`): Only starts polling interval when `pendingApprovals.length > 0` — no unnecessary IPC calls when no approvals are pending.

---

### v3.11.17 — 2026-06-09

**Code audit + ProjectBrief status-filter fix**

Deep-dive audit of the renderer. Findings:
- **No** `window.open` calls, **no** direct `localhost` fetches, **no** `SelectItem value=""`, **no** `ConfirmDialog onCancel` misuse, **no** `.enabled` (vs `isEnabled`) store-field errors. All `onCancel` matches are legitimate custom form-component props.
- Verified skipped autonomous actions (`success:false` + `metadata.skipped`) do **not** trigger Atlas error-backoff — `consecutiveErrors` only increments on thrown exceptions, never on a `false` result.
- Verified all ProjectBrief tab-navigation targets match ProjectDetail `TabsTrigger` values exactly.
- Confirmed all register exports (RFI, Risk, Submittal, Transmittal, Email) now show success/error toasts — Email was the only silent one (fixed v3.11.16).

**Bug fixed — ProjectBrief register-health filters used invalid status literals** (`ProjectBrief.tsx`): The new command-center (v3.11.11) computed submittal/RFI/CO health using status strings that don't exist in the schema: `'pending_review'` (submittals are `submitted`/`under_review`) and `'returned'` (terminal states are `approved`/`approved_as_noted`/`rejected`). This undercounted pending submittals and miscounted overdue ones. Rewrote all filters against the canonical enums: RFI resolved = `closed|answered|rejected`, RFI awaiting = `submitted|under_review`; submittal terminal = `approved|approved_as_noted|rejected`; CO open excludes `approved|rejected|withdrawn`. Attention panel and health tiles are now accurate.

---

### v3.11.16 — 2026-06-09

**Register exports overhaul + project card status snapshot**

1. **Email Register — silent CSV fixed, lean CSV + Print added** (`EmailRegister.tsx`): The CSV button exported silently (no toast) and dumped the full multi-paragraph AI Summary into one cell, making rows unreadable. Rewritten: CSV is now lean structured metadata only (Subject, Sender, Email, Company, Project, Urgency, Status, Action Required, Date) with a success toast. New **Print** button generates a formatted A4 HTML report — one card per email with summary, suggested actions, and linked items laid out properly, plus a 4-stat header (Total / Urgent / Action Required / Resolved). CSV for filtering in Excel, Print for reading the full intelligence.

2. **Change Order Register — print layout gaps fixed** (`ChangeOrderRegister.tsx`): Detail cards left large blank gaps and jumped pages because of a forced `page-break-before:always` before the details section combined with `page-break-inside:avoid` on every card. Removed the forced page break (details now flow right after the register table) and added modern `break-inside:avoid` alongside the legacy property. Cards now pack naturally and only break when one genuinely doesn't fit.

3. **Tasks page — Print button for List view** (`Tasks.tsx`): New Print button in the list-view toolbar generates an A4 PDF mirroring the on-screen list — grouped by phase (or flat), each task showing title/description, color-coded Status and Priority pills, due date (overdue flagged red with ⚠), and assignee. Per-group progress bars and a 4-stat header (Total / In Progress / Done / Overdue). Done tasks render dimmed. Respects current filters and the group-by-phase toggle.

4. **Project cards — status snapshot** (`ProjectCard.tsx`, `Projects.tsx`): Cards were name + type + status + description + date only. Added four live indicators: (a) **task progress bar** with `done/total` count and percentage, (b) **health score** pill (colored dot + number, from `useProjectHealthStore`, hidden until Atlas computes a score), (c) **overdue count** red badge when any tasks are overdue, (d) **project number** (`#projectNr`) under the title. `Projects.tsx` fetches all tasks once and computes per-project stats, refreshing on task data-changed events.

---

### v3.11.15 — 2026-06-09

**Fundargerð analyzer: fix blank form from token truncation**

Root cause: v3.11.14 added the `content` field — full bullet-point detail per item. A 6-page meeting with 17 items now requires ~5,000+ output tokens. `callAiForMeeting` had `maxTokens: 4096` hard-coded, so the AI hit the limit mid-JSON, returned truncated text, `parseAiJson` returned `{}`, and the form opened silently blank.

Fixes:
- `maxTokens` raised from 4096 → 8192 (cloud path)
- Timeout raised from 60s → 120s (large output takes longer)
- Added empty-response guard in `handleAnalyze`: if `raw` is empty, throws a visible error toast instead of silently opening a blank form

---

### v3.11.14 — 2026-06-09

**Fundargerð: full bullet-point detail now extracted per item (Leið 1)**

Root cause: `MeetingItem` had only a `topic` field (one line). Dense technical meetings like Hönnunarfundur have 5–10 bullets per section with different responsible parties — the AI correctly saw the structure but had nowhere to put the detail, so it just wrote the heading and dropped everything else.

Changes across 4 files:

- **`meetingMinutesTypes.ts`**: Added `content: string` to `MeetingItem`. `coerceItem` maps it. `meetingNoteSummary` now includes content snippets in the note text.

- **`MeetingMinutesDialog.tsx`**: Extraction prompt now explicitly instructs the AI: `topic` = section heading only, `content` = ALL bullet points and detail verbatim, concatenated with newlines. Atlas analysis prompt now feeds full item content into the analysis, not just headings. `addItem` initializes `content: ''`. The form adds a dashed-border `content` textarea per item (auto-height based on line count, capped at 8 rows) below the topic line. `createItemTask` appends the full content to the task description.

- **`MeetingMinutesPrint.ts`**: When `content` is non-empty, it renders under the topic heading in the print table — each line as a bullet point with a left-border indent. Items without content render exactly as before.

---

### v3.11.13 — 2026-06-09

**Fundargerð: task creation is now explicit, never automatic**

Removed the auto-task-creation block from `handleSave` in `MeetingMinutesDialog.tsx`. Previously, every agenda item with `actionBy` set would silently create a task on save — no confirmation, no preview, no way to opt out. This caused duplicate tasks when editing past meetings, created tasks for informational/discussion items, and bypassed the user's judgement entirely.

**New behaviour:** Saving only saves the note. No tasks are created automatically.

**How to create tasks:** Each agenda item that has `actionBy` and `topic` filled now shows a `→ Task` (→ Verkefni) button in the item header row — visible on hover, same row as the New/Carried toggle and delete button. Clicking it creates exactly that one task and replaces the button with a green "✓ Task" checkmark. The button calls the duplicate-detection guard (v3.11.7) so attempting to create a task that already exists is blocked with a clear message. `createdItemTasks` state (Set<string> keyed by item.id) tracks which items have been actioned in the current session.

The save toast is now simply "Meeting minutes saved" / "Fundargerð vistuð" — no more misleading "· 3 tasks created" suffix.

---

### v3.11.12 — 2026-06-08

**Fundargerð analysis: two root-cause fixes for silent failures**

1. **Wrong AI backend for local mode** (`MeetingMinutesDialog.tsx`): The `callAiForMeeting` local path was using `tauriAdapter.invoke('ai:ollama_request', ...)` which routes directly to Ollama at port 11434. The local text model (`qwen3:4b`) runs on llama-server at port 8080 via the BackendRouter. Ollama returns "model not found" → throws → toast shows briefly → user sees button reset with no explanation. Fixed by replacing with `ollamaService.executeChatRequest()` which correctly routes through BackendRouter. Also removed `tools: []` from cloud call (unnecessary, could cause API errors). Added null-guard for `getCloudService()` with transparent fallback to local if cloud is unconfigured.

2. **Mid-session `pasteText` wipe** (`MeetingMinutesDialog.tsx`): The `useEffect` that initializes dialog state had `projectName` in its dependency array. In `EditEventDialog`, `projects` loads async after the dialog opens — `projectName` starts as `''` then resolves to the real name. This triggered a second `useEffect` run mid-session which called `setPasteText('')`, wiping the user's pasted text silently. User would paste text, the textarea would clear while they weren't looking, then clicking Greina hit the empty-text guard and returned immediately. Fixed by adding `initializedRef` — the reset logic only runs on `open` transitioning `false→true`, never on mid-session prop changes.

3. **Error messages now always visible**: `toast.error('Analysis failed', msg)` uses two-arg form with fallback to `String(e)` so errors are never silent "undefined" toasts.

---

### v3.11.11 — 2026-06-08

**Project Brief tab redesigned as live-data command center**

Complete rewrite of `ProjectBrief.tsx`. The old design (AI-generated paragraph + stat cards + date-list sidebar) is replaced with three purpose-built sections:

1. **Attention Panel** — ranked list of items needing action right now, pulled from live register data (no AI). Scores and sorts: critical risks with no mitigation → overdue RFIs >14 days → high-priority overdue tasks → high risks → remaining overdue RFIs → medium tasks → overdue submittals → stale change orders. Each item is a button that navigates directly to the relevant tab. Shows "All Clear" with a green checkmark when nothing needs action.

2. **Register Health Strip** — six clickable tiles (Tasks / RFIs / Risks / Submittals / Change Orders / Budget or Timeline), each showing the key number and health status color-coded green/amber/red. All navigate to their respective tabs. Budget tile shows variance % with a trend icon; falls back to Timeline progress tile if no finance data exists.

3. **AI Brief (collapsible)** — demoted to a secondary, collapsed-by-default section. Header shows version + last-updated date. Expands with Overview, Current Status, Goals. Shows a helpful prompt ("Click AI Refresh to generate") when the brief is still at the initialization placeholder. The AI Refresh button is here, not at the top.

`ProjectDetail.tsx` now passes `project` object and `onTabChange={setActiveTab}` to `ProjectBrief` so register tiles navigate correctly.

---

### v3.11.10 — 2026-06-08

**Project Brief "AI Refresh" button now works**

The Refresh button on the Project Brief tab was a no-op. `forceReloadBrief` only reloaded the brief from SQLite and recalculated phase progress from task tags — no AI ran, so the overview/status content never changed from the initialization placeholder ("UPDATED OVERVIEW: Project created."). Added `refreshFromCurrentData()` to `LivingProjectBrief` and exported `refreshBriefFromData()`. The new method fetches all current tasks and notes, builds a context prompt with live numbers (total/done/in-progress/overdue tasks, high-priority items, recent note titles), calls the AI to synthesize a fresh 2–3 sentence overview and one-sentence status, then saves the result back to SQLite and increments the version. `ProjectBrief.tsx` now calls this instead, fetching both tasks and notes via IPC before running the AI pass. Button label changes to "Generating…" while the AI call is in flight, then shows "AI Refresh" at rest.

---

### v3.11.9 — 2026-06-08

**Scrollbar dark mode root cause fixed · AI status dots/panel sync**

1. **Scrollbar Chrome 121+ fix** (`KanbanColumn.tsx`, `Calendar.tsx`, `CalendarIntelPanel.tsx`, `TaskIntelPanel.tsx`): Chrome 121+ treats `scrollbar-width` CSS (including inline `style={{ scrollbarWidth: 'thin' }}`) as overriding all `::webkit-scrollbar` custom styles — the global `globals.css` rules were being silently ignored on those elements. Notes/Notebook/Email pages don't use this inline style, so they rendered correctly. Fixed by removing `scrollbarWidth: 'thin'` from all four components. The global `.dark ::-webkit-scrollbar-*` rules now apply consistently everywhere.

2. **AI status dots sync with Connection Status panel** (`cloudProviderFactory.ts`, `Settings.tsx`, `AiStatusDots.tsx`): The header dots used `ping()` (lightweight API-key validity check) while the Settings "Connection Status" tile used a full `chat()` test. These can diverge: `ping()` passes if the API key is valid for listing models, but `chat()` fails if the specific model ID is wrong or quota is exceeded. Added a `setCachedCloudTestResult` / `getCachedCloudTestResult` cache in `cloudProviderFactory.ts`. Settings writes to it whenever `testCloudModel()` completes (including the auto-test on mount). `AiStatusDots` reads from the cache instead of relying solely on `ping()` — so the three header dots always reflect the same reality as the Connection Status panel.

---

### v3.11.8 — 2026-06-08

**Scrollbar dark mode fix · Atlas skipped/failed classification overhaul**

1. **Scrollbar CSS properly fixed for both themes** (`globals.css`): The v3.11.7 `@apply dark:bg-slate-800` inside `::-webkit-scrollbar-track` did not generate the correct `.dark` descendant selector — the dark-mode rule was silently dropped. Fixed by splitting into explicit separate rules: `::-webkit-scrollbar-track { @apply bg-slate-200; }` and `.dark ::-webkit-scrollbar-track { @apply bg-slate-800; }`. Same pattern for thumb and hover states. Scrollbars now show `slate-200/400` in light and `slate-800/600` in dark — matching consistently across all pages.

2. **ExecutionLayer: skipped actions no longer classified as success** (`executionLayer.ts`): When `toolExecutor` returns `metadata.skipped = true` (duplicate task blocked, similar note exists, etc.), the execution layer was unconditionally setting `success: true`. This caused the reporting layer to log the result as `'success'` instead of `'skipped'`. Fixed: `success` is now set to `false` when `metadata.skipped` is true, so the reporting layer correctly reaches the `'skipped'` branch. Bonus: skipped actions no longer count against the daily action quota — only real writes and genuine failures do.

3. **Atlas Briefing: failures shown as amber "issues", skipped shown with grey minus** (`AtlasBriefingCard.tsx`, `AtlasTodayCard.tsx`): Genuine errors (exception during tool execution) were displayed as red AlertCircle "X failed" — alarming and unhelpful. Changed to amber AlertTriangle "X issue(s)". Skipped/blocked actions now show as grey MinusCircle with "X skipped" label. XCircle removed entirely. The per-entry action strip in AtlasTodayCard uses the same icons consistently.

---

### v3.11.7 — 2026-06-08

**Light mode fixes + Atlas duplicate-prevention overhaul**

1. **AtlasBriefingCard visible in light mode** (`AtlasBriefingCard.tsx`): All hardcoded `text-white/*`, `border-white/*`, `bg-white/*` classes replaced with theme-aware equivalents (`text-foreground`, `text-muted-foreground`, `border-border`, `bg-card`). Content was fully invisible in light mode.

2. **Scrollbar colour fixed in light mode** (`globals.css`): Changed `::-webkit-scrollbar-track` from `bg-secondary` (96% lightness in light mode ≈ white) to `bg-slate-200 dark:bg-slate-800`, and thumb from `bg-muted-foreground/30` to `bg-slate-400 dark:bg-slate-600`. Scrollbars in Tasks Kanban columns, Calendar event list, and all other scroll areas are now clearly visible in both themes.

3. **Atlas: absolute ban on reminder tasks** (`planningLayer.ts`): Both cloud and local system prompts now have an explicit ABSOLUTE RULE block: tasks listed in OVERDUE/STALLED/UPCOMING already exist in the database — Atlas must use `update_task` with the shown `[id:xxx]` instead of `create_task`. The section headers in the user prompt now carry `— NEVER create_task for these` inline so the model cannot miss them. Decision rule #4 rewritten to be unambiguous.

4. **Atlas: fuzzy task duplicate now hard-blocks** (`toolExecutor.ts`): The fuzzy-match guard (substring containment ≥70%) was warn-and-create. Changed to a hard block returning `metadata: { skipped: true, reason: 'similar_exists', existingId }` and a message directing Atlas to use `update_task` with the existing ID. Defense-in-depth against prompt slippage.

5. **Atlas: note title dedup within 7 days** (`toolExecutor.ts`): Added title-similarity check before `note:create`. If a note with a matching title exists in the same project within 7 days, creation is blocked with a redirect to update the existing note. Closes the duplicate-note pattern that the 24h guard alone could not catch across day boundaries.

---

### v3.11.6 — 2026-06-08

**Atlas "Skipped" status, Icelandic planning output, Tasks/Calendar/Notes layout fixes**

1. **Duplicate task blocks now show "Skipped" not "Failed"** (`toolExecutor.ts`, `types.ts`, `reportingLayer.ts`, `useAgentNotifications.ts`, `AtlasActivityStream.tsx`, `AtlasActivity.tsx`): When Atlas runs a multi-action cycle and proposes the same task twice (or a task that already exists), the duplicate-detection guard correctly blocks the second create. This was being logged as a red "Failed" — misleading, since nothing actually errored. Now the duplicate return carries `metadata.skipped`, the action log classifies it as a new `'skipped'` result (grey MinusCircle), the failure toast is suppressed for skips, the Activity stream has a "Skipped" filter chip, and the Activity page has a dedicated Skipped stat card + badge. Genuine failures still show red.

2. **Atlas writes Icelandic for Icelandic projects** (`planningLayer.ts`): The autonomous planning prompts had no language rule, so Atlas always generated task titles/descriptions/notes in English even for Icelandic project data. Fixed: `buildUserPrompt` now samples the project name, description, and task titles, runs `detectLanguage()`, and injects a `LANGUAGE RULE (ABSOLUTE)` directive when Icelandic is detected — the same enforcement used in email import (v3.11.1) and meeting minutes (v3.11.5).

3. **Tasks page — sticky Kanban headers + independent column scroll** (`KanbanColumn.tsx`, `Tasks.tsx`): Scrolling a long column dragged the filter bar, tab switcher, and all four column headers (To Do / In Progress / Review / Done) out of view. Now each column is a bounded flex container (`calc(100vh - 260px)`) with a fixed header and its own `overflow-y-auto` card list. The filter bar (`sticky top-0`) and Kanban/List tabs (`sticky top-10`) stay pinned. Standard Jira/Trello/Linear behavior.

4. **Calendar page — sticky filters, calendar widget, and legend** (`Calendar.tsx`): Scrolling the event list dragged the filters, mini-calendar, and legend out of view. Now the filter bar is `sticky top-0`, the calendar widget + legend `<aside>` is `sticky top-14 self-start`, and the event list `<section>` scrolls independently within `calc(100vh - 180px)`. The right Atlas panel was already sticky.

5. **Notes page — editor uses full page height** (`RichTextEditor.tsx`, `Notes.tsx`): The note editor was capped at `min-h-[400px]` and the space below it sat empty; long pasted text created a cramped inner scroll. Now the editor column is a flex container (`calc(100vh - 220px)`), the title/project rows are `flex-shrink-0`, and the RichTextEditor grows (`flex-1`) to fill all remaining height. The Card/CardContent/textarea/preview all flex to fill. Inner scroll only kicks in for genuinely long content.

6. **Fundargerð — delete button + standalone visibility** (`MeetingMinutesDialog.tsx`, `MeetingIntelligence.tsx`, `CalendarIntelPanel.tsx`): Edit-mode dialog gained an "Eyða / Delete" button with confirm. The Meetings-tab saved list now also shows standalone (unlinked) Fundargerðir with an "Unlinked" badge + one-click "Link" button; editing+saving a standalone note auto-links it to the project. (Carried from in-progress work alongside this build.)

### v3.11.5 — 2026-06-05

**Fundargerð (Meeting Minutes) — full workflow overhaul (5 items)**

1. **Choose-step bug fixed** (`MeetingMinutesDialog.tsx`): When launched from the Calendar panel, the dialog jumped directly to the blank form, bypassing the 3-option "How do you want to start?" screen. Fixed: always opens on the choose screen. The pre-filled title and date from the calendar event are silently loaded into the form state so they are available whichever of the three paths the user picks.

2. **Prefill carries through all 3 input paths** (`MeetingMinutesDialog.tsx`): Previously only the "blank form" path received the calendar event's title and date. Now the "paste → AI" path applies `prefillEvent.date` after extraction (calendar date wins over what the AI extracted), and the "load previous" path also applies the override date and title, so the correct meeting date is always pre-set regardless of how the user starts.

3. **Icelandic/English language auto-detection** (`MeetingMinutesDialog.tsx`): When using "paste → AI", the AI always responded in English even for Icelandic meeting texts. Fixed: `detectLanguage()` now runs on the pasted text before calling the AI. If Icelandic is detected, the IS/EN toggle switches automatically and a `LANGUAGE RULE (ABSOLUTE)` instruction is injected into the extraction prompt — same hard enforcement as the email import. Atlas Analysis (inline meeting intelligence) also receives the language rule based on `data.language`.

4. **"Fundargerð" button in Edit Event dialog** (`EditEventDialog.tsx`, `CalendarIntelPanel.tsx`): Users can now create Fundargerð for any past event by clicking the event → Edit → purple **Fundargerð** button in the footer. Opens `MeetingMinutesDialog` pre-filled from the event, showing the full 3-option choose screen. This is the "go back in time" use case — no longer limited to events from the last 24 hours.

5. **Recent Fundargerðir in Calendar overview** (`CalendarIntelPanel.tsx`): The Atlas Calendar panel's overview mode now shows the last 5 saved Fundargerðir across all projects. Each row shows meeting title, date, and project. Clicking any opens it in `MeetingMinutesDialog` edit mode directly from the calendar without navigating to Project Detail. Also: `emitDataChanged` is now fired on every Fundargerð save so the calendar refreshes immediately.

### v3.11.4 — 2026-06-05

**Notes dismiss, Settings model name fix, Settings performance box fix**

1. **Notes — Dismiss / Restore** (`NotesBoardView.tsx`, `NotesList.tsx`, `Notes.tsx`): Atlas reminder notes were accumulating with no way to signal "I've acted on this." Added a hover-reveal **Done** button (✓✓ green pill) on every note card in both board and list views. One click sets `metadata.dismissed = true` and hides the note from the active view. A "N dismissed · Show/Hide" link appears in the filter bar when dismissed notes exist. Clicking it reveals all dismissed notes with a **Restore** (↺) button on each. Persisted to SQLite via `note:update` — survives restarts. Works in both board and list views.

2. **Settings — AI Models wrong model name** (`Settings.tsx`): The Main Model description text hardcoded `qwen3.5:9b` — a stale reference to the old 9B model replaced over a year ago. Changed to a template literal using `MODELS.foreground` so the displayed name always matches the actual configured model (`qwen3:4b-instruct-2507-q4_K_M`).

3. **Settings — AI Performance box was always empty in cloud mode** (`Settings.tsx`): The small "AI Performance" card called `ai:telemetryStats` which reads the `ai_telemetry` table — only written by local/Ollama code paths, never by cloud requests. In cloud mode the table is always empty. Fixed by switching to `ai:performanceAnalytics` (same source as the dedicated Performance tab), which covers all providers. Now correctly shows Requests / Avg response / Errors for the last 7 days regardless of AI mode.

### v3.11.3 — 2026-06-05

**Atlas autonomous agent — reliability + noise fixes (4 items)**

1. **Failure toasts fire on all pages** (`Layout.tsx`, `AutonomousAgentPanel.tsx`): `useAgentNotifications` was mounted only inside `AutonomousAgentPanel`, which lives exclusively on the Dashboard. If Atlas fired a failure while the user was on any other page, the hook was unmounted and the toast was silently swallowed. Moved the hook to `Layout.tsx` (always in the DOM) and removed the duplicate call from `AutonomousAgentPanel`. No retry logic — Atlas will naturally retry on the next scheduled cycle, but the user now always gets a toast regardless of which page they are on.

2. **Atlas 2024 date bug fixed in planning** (`planningLayer.ts`): The autonomous planning prompt had no "today's date" anchor. When Atlas generated `dueDate` or `startDate` values from relative references (e.g. "next week", "June"), it guessed the year incorrectly — producing dates like `2024-06-17` in June 2026. Fixed by injecting `TODAY: YYYY-MM-DD` at the top of every `buildUserPrompt` call, the same fix applied to the email import prompt in v3.11.1.

3. **Atlas notes now link to the correct project** (`toolExecutor.ts`): `create_note`, `create_task`, and `create_event` all had a projectId fallback of "most recently updated project". When Atlas is working on project B, the execution context carries `lastCreatedProjectId = B`, but this was ignored — items fell back to whichever project was last touched. With one project this is invisible; with multiple projects items land in the wrong project. Fixed: `context.lastCreatedProjectId` is now the first fallback (before recency sort) in all three handlers.

4. **Atlas note duplication hard-blocked** (`planningLayer.ts`, `reportingLayer.ts`): Atlas was creating identical or near-identical notes every 30–60 minutes. Three compounding causes: (a) `MAX_CACHE_ENTRIES = 50` meant the dedup history evicted recent notes after 50 total actions; (b) the spam guard was advisory text only — the AI could ignore it with a slightly different title; (c) the threshold was `>= 2 notes in 3 days`, allowing the first two duplicates through before any warning. Fixes: cache raised to 200 entries; advisory tightened to `>= 1 note in 24h` (hard language) + `>= 3 in 7 days` (softer); and a **hard post-parse block** added in `generatePlan` — if the AI outputs a `create_note` plan but one was already created in the last 24h, the plan is suppressed entirely before reaching the executor. Individual `create_note` steps are also stripped from multi-step plans under the same condition.

### v3.11.2 — 2026-06-05

**Atlas failure notification + planning date fix**

1. **Atlas failure toasts** — `useAgentNotifications` moved to `Layout.tsx` (always mounted). Previously only on Dashboard.
2. **Atlas 2024 date bug** — today's date injected into `buildUserPrompt`.
*(Note: these were partially in v3.11.2 and completed/extended in v3.11.3)*

### v3.11.1 — 2026-06-05

**Email Intelligence overhaul + RFI save deadlock fix**

1. **RFI update freeze fixed** (`commands.rs`): `rfi_update` held the database mutex (`guard`) and then called `rfi_get` to return the updated record — `rfi_get` tried to acquire the same mutex, causing a permanent deadlock. Fixed by adding `drop(guard)` before the final `rfi_get` call. Same pattern as the `co_update` fix in v2.9.3.

2. **Email import — manual date picker** (`EmailImportDialog.tsx`): Added `DatePicker` field to the import dialog. User can pick the email date manually when Outlook doesn't allow copying it. Manual date overrides whatever the AI extracts from the text; shown with "(manual)" tag in the analysis preview.

3. **Email import — multi-screenshot zone** (`EmailImportDialog.tsx`): New image attachment area below the text paste area. Supports Ctrl+V anywhere in the dialog, drag & drop, and file picker. Screenshots are numbered in order with remove buttons. On Analyze: cloud mode (Gemini/OpenRouter) sends images natively alongside the prompt (multimodal); Ollama Cloud and OpenAI-compatible fall back to local qwen3-vl describing each screenshot in order ("Describing screenshot 1 of 3…"). Descriptions are injected as `[SCREENSHOT N]:` blocks into the analysis prompt and appended to the saved note content. Covers all 9 `aiProvider × cloudProvider` combinations.

4. **Email import — today's date injected into prompt** (`EmailImportDialog.tsx`): AI now receives `TODAY'S DATE: YYYY-MM-DD` in the analysis prompt. Fixes wrong-year extraction: emails that reference weeks/months without an explicit year (e.g. Icelandic "næstu viku (8.-12. júní)") were being resolved to 2024 dates. With today's date as anchor, relative references resolve to the correct year.

5. **Email action buttons show specific titles** (`EmailCard.tsx`): Suggested action buttons previously showed the generic label ("Create Task") for every action of the same type, making it impossible to tell them apart. Buttons now render a two-line layout: small muted type label + specific title (task title / RFI subject / risk title) in bold, truncated. Icon + `title` tooltip with full reason still present.

6. **Past-date guard on task/event creation** (`EmailCard.tsx`): AI-suggested `dueDate` (tasks) and `startDate` (events) values that are already in the past are silently dropped — the item is created without a due date rather than immediately overdue. Applies to old emails whose suggested actions were stored with dates from the original import year.

### v3.11.0 — 2026-06-04

**Photo Documentation intelligence — analyze, act, observe, report (all 5 items)**

1. **Mode-aware photo analysis** (`photoDocumentationService.ts`): `analyzePhoto` no longer hard-fails when Ollama is down. New `runVisionAnalysis()` uses cloud-native vision (Gemini/OpenRouter) in cloud mode — far better for safety scenes, defects, documents, receipts — and falls back to local qwen3-vl for local mode, OpenAI-compatible, Ollama Cloud, or any cloud failure. **Fixes the bug where a cloud-only user without Ollama couldn't analyze photos at all.** Same robust pattern as chat image input.

2. **Photo → register chaining** (`registerChainService.ts` + `PhotoDocumentation.tsx`): `getPhotoChainSuggestions()` turns findings into action via the `ChainSuggestionBanner` in the photo detail view: high/critical **safety concern → Risk** (category safety), major/moderate **quality issue → Task** (tagged Quality/Site), **receipt → Cost Estimate** (new `create_cost_estimate` chain action + `parseAmount()` currency parser). Documentation is no longer a passive album.

3. **Atlas observes site photos** (`observationLayer.ts` + `types.ts` + `planningLayer.ts`): new `photoSummary` (flaggedCount, criticalSafetyCount). Urgency now includes critical-safety photos ×5 (safety-first) + flagged ×2. Planning prompt surfaces a SITE PHOTOS section nudging create_risk/send_telegram when safety concerns are unaddressed. `listPhotos` is localStorage-backed, called via dynamic import.

4. **Receipt → finance** (via #2 cost-estimate chain) and **Document-mode cloud OCR** (via #1 mode-aware analysis — document mode uses cloud vision in cloud mode for better OCR). This is the better, on-demand answer to "OCR ingest → cloud" — no bulk-pipeline API cost.

5. **Timeline view + Site-visit report PDF** (`PhotoDocumentation.tsx`): Grid/Timeline toggle (timeline groups photos by date with safety flags); "Report" button generates a print-ready site-visit PDF (thumbnails + category/status + progress %, safety/quality flags, extracted text, receipt totals) via `printHtmlReport` with the `@page{margin:0}`+`body{margin:16mm}` pattern and `break-inside:avoid` cards.

**Recommendation noted:** blanket OCR-ingest→cloud was deliberately NOT done — local LightOnOCR is right for free/fast/private bulk ingestion; cloud OCR quality is delivered on-demand through the Photos document/receipt modes instead.

### v3.10.0 — 2026-06-04

**Chat image input — paste/attach images for the assistant to analyze (all providers + modes)**
- `visionInput.ts` (NEW) — `describeImagesForChat()` mode-aware image→text pre-pass. Converts pasted/attached images to a rich text description, then feeds that into the EXISTING text pipeline — so the agent routing, tool/action-block parsing, and project context are all untouched and work for every provider.
  - **Vision model selection:** Cloud mode + Gemini/OpenRouter → cloud-native vision (best quality). Local mode, hybrid-without-image-capable-cloud, **OpenAI-compatible**, **Ollama Cloud** → local qwen3-vl (those two cloud adapters can't take images). Cloud-vision failure → automatic local fallback. Verified across all 4 cloud providers + local + hybrid.
- `ChatInterface.tsx` — paste handler (`onPaste`), attach button (📎 + hidden file input), pending-image thumbnail strip with remove buttons (max 4). `handleSend` runs the pre-pass ("Analyzing image…"), augments model input with the description, proceeds normally. Enter-to-send and image-only sends supported.
- **Ephemeral by design:** raw image bytes are NEVER persisted to SQLite — held in component state, analyzed, discarded on send. Saved user message keeps just the text + a "📎 N images attached" marker. The description enters session context (enables follow-ups) but no image storage/noise.
- Why a pre-pass instead of native multimodal everywhere: 2 of 4 cloud providers (OpenAI-compatible, Ollama Cloud) ignore images, and native multimodal in the streaming + tool-calling path is fragile per-provider. The pre-pass is uniform, robust, and keeps the agent pipeline unchanged.

### v3.9.9 — 2026-06-04

**Local Mode operating guide + inline hint**
- `docs/LOCAL_MODE_GUIDE.md` (NEW) — verified operating guide for local mode (constraints, serialization, working methods), with corrected facts (CatchUp extracts up to 10 prioritized items not "top 3 tasks"; both modes use action blocks not native function-calling; vision is partly cloud-aware).
- `ChatInterface.tsx` — dismissible local-mode hint banner shown when `aiProvider === 'ollama'`.

### v3.9.8 — 2026-06-04

**Local-mode CPU optimization for the always-resident llama.cpp model**
- `llama_server_manager.rs` — **`--threads` was hardcoded to `8`** at BOTH launch sites (initial start + auto-restart). This oversubscribed 4/6-core CPUs (context-switching overhead → slower) and underutilized 12/16-core CPUs. llama.cpp is fastest at PHYSICAL core count. Added `optimal_thread_count()` using `num_cpus::get_physical()` (clamped [4,32], overridable via `GNN_LLAMA_THREADS`). Applied to both launch blocks.
- Added **`--mlock`** to both launch blocks — pins the always-resident text model (keep_alive=∞) in RAM so the OS cannot page it to disk when Ollama loads the vision model under memory pressure. Best-effort on Windows (non-fatal if the lock quota is denied — just logs a warning).
- `Cargo.toml` — added `num_cpus = "1.16"`.
- **Verified sound (no change needed):** text (chat/tools/messages/completion) and vision both serialize through one shared `RequestQueue`, so the two heavy models never compute concurrently on the CPU; only the tiny/fast nomic embeddings bypass it. `num_ctx=16384` and `keep_alive=-1` remain appropriate for the 32GB local-fallback role.

### v3.9.7 — 2026-06-04

**Connection Status — Cloud AI tile auto-tests on launch**
- `Settings.tsx` — the "Cloud AI" tile in Connection Status depended on `modelTestResult`, which was only set when the user manually clicked "Test Model" down in the AI Provider section. On launch it stayed grey/neutral even though the header status dots were green and the cloud model was actually reachable. Fixed: added `autoTestCloudIfConfigured()` chained after `loadSettings()` on mount — when a cloud provider is configured (`getCloudService().isConfigured()`), it runs the same one-shot "Say OK" test automatically, so the tile shows "Responding" green on load. Only runs when cloud is configured (no spurious red in pure-local mode); uses ~10 tokens once per Settings mount.

### v3.9.6 — 2026-06-04

**Inference architecture correctness + Atlas reactive-cycle fix**

1. **Split-brain text inference fixed (real bug).** Streaming chat correctly used llama-server :8080 (AI_BACKEND=llamacpp), but ALL non-streaming text (`executeChatRequest`, `executeChatMessages`, `executeToolRequest` — used by autonomous agent, CatchUp, doc analysis, meeting intelligence, living brief, planning layer) hit Ollama :11434 directly. This required qwen3:4b loaded in BOTH servers in local mode. Fixed: new Rust command `ai_text_chat_blocking` routes non-streaming text through the same `BackendRouter` (→ llama-server), with an Ollama fallback for resilience. New `backendAwareTextChat` helper in ollamaService unifies all three methods. Vision (`chatWithImages`) and embeddings (`generate_embeddings`) correctly remain on Ollama. Verified consistent with streaming path (both send temp + max_tokens only; `ai_stream_chat`'s top_p/top_k/stop params are underscore-ignored).

2. **Misleading provider label fixed.** "Ollama — Local & Private" → "Local — Private (llama.cpp + Ollama)" with an accurate description (text=llama.cpp, vision/embeddings=Ollama). Settings health panel already correctly checked llama-server :8080 ("Local AI") and Ollama :11434 ("Embeddings") separately.

3. **CLAUDE.md port architecture corrected.** Documented llama-server on port **8080** (was wrongly listed as 11434, which is Ollama's port). Added explicit backend-split note.

4. **Atlas reactive cycle was blind to PM registers (real bug).** `AutonomousAgent.subscribeToDataChanges` only reacted to `task/project/event/note` changes — it ignored `rfi/risk/change_order/submittal/transmittal/email_intel`. For an engineering PM agent, these are the highest-urgency signals (a logged critical risk or overdue RFI drives urgency scoring most). Atlas would not re-observe until its next scheduled cycle (up to 3h later). Fixed: reactive listener now triggers on all PM register types + 'all'. Still debounced + rate-limited (no token storms).

5. **RiskRegister emit precision.** Create/update/delete now emit `type: 'risk'` with `projectId` (was `type: 'all'` with no project), so the reactive cycle targets only the affected project instead of re-observing all projects. Bulk delete correctly stays `'all'` (can span projects).

**Audit results (read actual code, not grep):** Cloud provider factory routing ✓, autonomous observe→plan→execute→report→reschedule ✓, api_server ZeroClaw endpoints (insert + emit_data_changed) ✓, native tool calling in streaming ✓, embeddings on Ollama ✓, handler registration complete ✓, scaffold apply creates risk/rfi/submittal ✓. The agent-flagged "PM create commands missing emit_data_changed" was confirmed a NON-bug (commands are only called from the frontend, which emits the browser event itself; adding Rust emits would double-fire).

### v3.9.5 — 2026-06-03

**Deep read audit — 5 real issues found and fixed**

1. **`project_health_history_record` / `project_health_history_get` broken** — Rust commands had multiple individual typed parameters (`health_score: i64`, `urgency_score: i64` etc.). tauriAdapter only maps `projectId→project_id`, not the others. Every health observation silently failed. Fixed: rewrote both commands to accept `data: serde_json::Value` (consistent with all other commands in this app). Added channelMap entries. Frontend camelCase keys now match Rust `data.get("healthScore")` etc.

2. **Creative Studio tools (8 tools) returned "not implemented" error** — `generate_mind_map`, `generate_executive_summary`, `generate_research_report`, `generate_data_chart`, `generate_slide_deck`, `generate_infographic`, `generate_data_table`, `generate_template` were in `isValidToolName()` but had no case handlers. Added handler that routes to `show_result` store when content is provided, otherwise returns informational message.

3. **DATA_CHANGED_EVENT handlers had no type filtering** — `RfiLog.tsx`, `RiskRegister.tsx`, `ChangeOrderRegister.tsx` reloaded on ANY data change event (task created, note saved, etc.). Fixed: all three now filter on their own type (`'rfi'`, `'risk'`, `'change_order'`) or `'all'`. Added `DataChangedDetail` import to all three.

4. **`DataChangedDetail` missing from imports** — RfiLog.tsx and RiskRegister.tsx were using the typed event detail but not importing `DataChangedDetail`. Fixed.

5. **channelMap missing health history commands** — Without explicit entries, the commands would auto-transform but the `_create` heuristic could cause double-wrapping. Added explicit `project_health_history_record` and `project_health_history_get` to channelMap.

### v3.9.4 — 2026-06-03

**Genuine deep audit — critical issues found and fixed**

1. **Submittal Register UI did not exist** — APP_STATUS.md claimed ✅ but there was NO page, NO route, NO navigation entry, NO project tab. Built from scratch: `SubmittalRegister.tsx` (full CRUD, status tracking, CSV export, print, overdue highlight), added `/submittals` route in `App.tsx`, `Submittals` nav item in `Layout.tsx`, `Submittals` tab in `ProjectDetail.tsx`.

2. **`list_rfis` name mismatch** — cloud directive said `list_rfis` but toolExecutor case was `list_rfi`. Added `case 'list_rfis':` as alias so both names work. Also added status filter.

3. **`list_risks` / `list_submittals` / `list_transmittals` missing from toolExecutor** — AI could not list these registers at all. Added all three case handlers with project filter support.

4. **`AUTONOMOUS_TOOL_WHITELIST` incomplete** — Atlas could not use update_risk, update_submittal, update_change_order, update_transmittal, update_rfi, or any list_* PM tools. Added all missing entries.

5. **ROUTE_REGISTRY missing all PM register tools** — create_risk, update_risk, list_risks, create_change_order, update_change_order, list_change_orders, create_submittal, update_submittal, list_submittals, list_transmittals. Added all entries (affects NLP routing path + local mode routing).

6. **MeetingMinutesDialog `emitDataChanged` dynamic import** — converted to static import, removed empty `id: ''`.

7. **cloud_extensions.md / local_extensions.md** — added `list_transmittals` tool documentation.

### v3.9.3 — 2026-06-03

**Full system audit — 7 bugs found and fixed + 3 rough edges resolved**

**Rough edges fixed:**
- `MeetingMinutesDialog.tsx` — on save, auto-creates tasks for all agenda items with `actionBy` set. Toast shows "Fundargerð vistuð · 3 tasks created". Fires `DATA_CHANGED_EVENT` to refresh Tasks page.
- `RelatedItemsSection.tsx` — removed Tier 3 word-match fallback entirely. Only shows tasks with exact RFI number match or UUID prefix. Eliminates false positives.
- `HealthTrendSparkline.tsx` — no longer returns null before first data point. Shows score + `—` icon with tooltip explaining trend is building.

**System audit bugs fixed:**

1. **DataChangedDetail type union** (`toolExecutor.ts`): Added `'risk' | 'submittal' | 'transmittal' | 'email_intel'` to the type — were previously emitted as `type as any`, bypassing type safety. All emit calls now fully typed.

2. **Sandbox mode missing `send_` prefix** (`agentController.ts`): `send_telegram_message` and other `send_*` tools could bypass sandbox mode. Now caught by `toolNameLower.startsWith('send_')` check.

3. **Missing tool handlers** (`toolExecutor.ts`): Added `update_risk`, `delete_risk`, `update_submittal`, `delete_submittal`, `delete_change_order` — all previously missing from the toolExecutor switch. Atlas and the chat agent can now fully manage these registers.

4. **Scaffold review modal** (`ScaffoldReviewModal.tsx`): risk/rfi/submittal items extracted by scaffold were silently dropped (only task/event handled in phase routing). Now routed to `phase.tasks` array for display and review.

5. **RFI chain action null safety** (`registerChainService.ts`): `prefill.subject` fallback added — undefined subject produced `RFI "undefined"` message and potentially empty subject in DB.

6. **Email Register missing export** (`EmailRegister.tsx`): Added CSV export button with 8 columns (subject, sender, urgency, status, summary, project, date). `downloadCSV` + `Download` icon wired.

7. **Cloud+local AI directives** (`cloud_extensions.md`, `local_extensions.md`): Added `delete_risk`, `delete_submittal`, `delete_change_order` to tool lists in both directive files so AI knows these operations are available.

### v3.9.2 — 2026-06-03

**All 5 production-readiness fixes — fully end-to-end**

**Fix 1 — Chain IPC signatures verified correct:**
All `registerChainService.ts` IPC calls confirmed against Rust signatures: `risk:create` uses `{ data: {...} }` wrapper ✅, `rfi:create` uses flat args ✅, `task:create` uses flat args ✅, `co:create` uses camelCase struct fields matching serde renames ✅, `note:create` accepts `plainText` and `content` ✅, `status: 'draft'` for RFIs is valid in Rust (used by toolExecutor too) ✅.

**Fix 2 — `aiTrustLevel` now gates autonomous loop (not only chat agent):**
`executionLayer.ts`: `aiTrustLevel=sandbox` blocks ALL write operations in the autonomous agent loop (previously it only blocked the chat agent in agentController.ts). `aiTrustLevel=autonomous` now also bypasses approval gates in the loop (equivalent to per-project autopilot=true). The three-way trust level now consistently applies across both the interactive chat path AND the autonomous agent path.

**Fix 3 — Chain suggestion dedup:**
`ChainSuggestionBanner.tsx`: added `checkAlreadyFulfilled()` async check on mount. Hides suggestions where the item already exists: CO banner disappears if a CO with `linkedRfiId` matching this RFI already exists; Risk banner disappears if a risk with matching title prefix exists; Task banner disappears if a task with matching title prefix exists.

**Fix 4 — Cross-page task matching (stricter):**
`RelatedItemsSection.tsx` RFI tasks section: 3-tier match — Tier 1: exact RFI number match (e.g. "RFI-007"); Tier 2: UUID prefix match; Tier 3: must have "rfi" keyword AND 2+ subject words (was: any 1 word match). Risk tasks section: must match exact "Mitigate: [title]" prefix OR task tagged "Risk" with 2+ title words.

**Fix 5 — Tilkynning JSON leak in CO dialog:**
`ChangeOrderRegister.tsx` `CoDetailDialog`: notes field now checks `isTilkynning(co.notes)` before rendering. Tilkynning COs show "Tilkynning um breytingu — open via Edit to view full form" instead of the raw JSON blob.

### v3.9.1 — 2026-06-03

**All 4 inter-register intelligence items — fully complete end-to-end**

**Item 1 complete — Chain banner wired into all 4 registers:**
- `ChangeOrderRegister.tsx` (`CoDetailDialog`) — chain banner shows "Log to Budget" when CO approved
- `EmailCard.tsx` — chain banner shows "Raise as RFI" on urgent/action_required emails (inline, always visible)
- `RfiLog.tsx` + `RiskRegister.tsx` — already wired (v3.9.0)
- `planningLayer.ts` — `buildChainHintsForAtlas` now injected into every Atlas planning prompt; Atlas can now autonomously suggest create_risk for overdue RFIs, create_task for critical risks

**Item 2 complete — CatchUp register awareness in both cloud and local:**
- `cloud_extensions.md` — register routing table (v3.9.0)
- `local_extensions.md` — same routing rules added for local 4B model

**Item 3 complete — Health trend tracking (schema v16 + Rust + frontend):**
- `database.rs` — schema v16: `project_health_history` table with `UNIQUE(project_id, recorded_date)` index
- `commands.rs` — `project_health_history_record` (INSERT OR REPLACE by date) + `project_health_history_get` (last N days)
- `main.rs` — both commands registered in `generate_handler![]`
- `observationLayer.ts` — records snapshot after every observation cycle (fire-and-forget)
- `HealthTrendSparkline.tsx` — SVG sparkline with trend direction icon (↑↓→) and color-coded score
- `ProjectHealthCard.tsx` — sparkline rendered next to each project's health bar on dashboard

**Item 4 complete — Cross-page context in all 3 dialogs:**
- `RelatedItemsSection.tsx` — new component with 3 modes: rfi-tasks, co-source-rfi, risk-tasks
- `RfiDetailDialog` — shows tasks that reference this RFI (by subject word match)
- `CoDetailDialog` — shows the source RFI card (full status, response, cost impact flag) when `linkedRfiId` is set
- `RiskDetailDialog` — shows mitigation tasks linked to this risk by title match

### v3.9.0 — 2026-06-03

**Register Chain Intelligence — inter-register automation**
- `registerChainService.ts` — new service that evaluates logical chains between registers and returns actionable suggestions:
  - RFI answered + cost impact → suggest Create Change Order (immediate urgency)
  - RFI overdue >14 days → suggest Create Risk (suggested urgency)
  - Risk critical (≥15) → suggest Create Mitigation Task (immediate)
  - Risk high (≥9) without mitigation → suggest Define Mitigation (suggested)
  - Change Order approved → suggest Log to Budget note (suggested)
  - Email urgent/action_required → suggest Raise as RFI (suggested)
- `ChainSuggestionBanner.tsx` — UI component (renders in detail dialogs) with urgent/suggested/optional coloring, execute button, dismiss button. Framer Motion stagger. Emits DATA_CHANGED_EVENT on success.
- `RfiLog.tsx` — integrated `ChainSuggestionBanner` into `RfiDetailDialog`.
- `RiskRegister.tsx` — integrated `ChainSuggestionBanner` into `RiskDetailDialog`.
- `cloud_extensions.md` — added register awareness hints to CatchUp prompt: RFI (unclear specs, TBD), Risk (threats, constraints), Transmittal (doc packages), Submittal (shop drawings, samples), Change Order (scope changes), Task (actionable work).

### v3.8.2 — 2026-06-02

**Scaffold — full app register awareness**
- `scaffoldService.ts` — rebuilt prompt: now instructs AI to populate RFI Register, Risk Register, Submittal Register, Tasks, Events, and Notes (3 structured notes). Recognises Icelandic construction triggers ("áhætta", "teikningar", "TBD" etc). Outputs JSON array instead of fenced blocks. Parser updated to handle both formats for backward compatibility. Execution loop now creates risks (`create_risk`), RFIs (`create_rfi`), submittals (`create_submittal`) in addition to tasks/events/notes.
- `multiDocSynthesisService.ts` — same register awareness in per-doc and cross-doc synthesis prompts. `ScaffoldItemExtended` type extended with risk/rfi/submittal. `itemFromParsed()` handles all 6 item types. Cross-doc synthesis prompt updated.
- `scaffoldSessionService.ts` — `applyScaffoldItems()` now creates risks, RFIs, submittals via `toolExecutor.execute()`.
- `ScaffoldItemRow.tsx` — `getTypeIcon()` extended to handle risk (⚠️), rfi (❓), submittal (📋) types.

**Calendar — Atlas intelligence layer**
- `Calendar.tsx` — three-column layout (calendar widget + event list + intel panel), Today strip above calendar, meeting minutes dot modifier on calendar dates, loads tasks + filtered meeting_minutes notes. `DATA_CHANGED_EVENT` now refreshes tasks and notes as well as events.
- `TodayStrip.tsx` — horizontal scrollable meeting cards with project health dots (green/amber/red based on overdue task count). NOW pulse on active meetings. Fixed: `today` computed fresh each render (was stale memo).
- `CalendarIntelPanel.tsx` — Overview mode (meeting stats, upcoming 7 days with health, Atlas tip) + Detail mode (pre-meeting brief with overdue tasks + open RFIs + last Fundargerð action items, post-meeting Fundargerð prompt, "Create Fundargerð" button pre-filled from event).
- `MeetingMinutesDialog.tsx` — added `prefillEvent` prop; when launched from Calendar, jumps directly to blank form with title and date pre-filled.
- **Bug fixed**: `CalendarIntelPanel` `unresolvedItems` filter was inverted — now correctly shows carried-forward items and items with action owners.

**Notes — Board view + Filters**
- `NotesBoardView.tsx` — masonry card layout with Atlas relevance scoring (recency + atlas_memory boost + project-linked boost). "Suggested by Atlas" (top 12) / "All notes" modes. Staggered Framer Motion animations.
- `Notes.tsx` — project filter + date filter + active filter summary strip. Board/List toggle (persisted to localStorage).

**Tasks — Atlas Intelligence Panel**
- `TaskIntelPanel.tsx` — right panel with Overview mode (stats, Focus Now, recent activity) and Detail mode (status cycle, related RFIs/risks/notes, Atlas commentary). Fully wired to `allTasks` state which refreshes on `DATA_CHANGED_EVENT`.
- `Tasks.tsx` — two-column layout, single-click to panel, status changes via panel fire `emitDataChanged`.

**Atlas efficiency verified**
- Zero-urgency skip prevents AI calls when projects are healthy ✅
- Agent history dedup (14 days) prevents repeat actions ✅  
- Note-spam guard (5 specific alternatives) ✅
- `note:list` in observationLayer uses `{ projectId }` filter ✅
- `loadRelevantMemories` only called in chat mode, not autonomous loop ✅

### v3.7.8 — 2026-06-02

**Print fix — totals repeating on every page**
- `ChangeNotificationPrint.ts` — moved Alls án VSK / VSK / Alls m/VSK totals out of `<tfoot>` into a standalone `no-break` div after the table. Chromium/WebView2 repeats `<tfoot>` on every printed page when a table spans multiple pages — identical behaviour to `<thead>`. Root cause: standard HTML table footer repeat semantics.
- `FinanceTracker.tsx` (print HTML) — same fix on all 3 tables: Verkhlutar (discipline EVM totals), Samningsáætlun (monthly plan totals), Skráðir tímar (monthly actuals totals). Replaced `<tfoot>` rows with `<tbody>` rows styled with `break-before:avoid` and bold/background CSS.
- `handoverService.ts` — same fix on the discipline summary (Samtals) row in the Tímayfirlit section of the handover document.
- `api_server.rs` — suppressed unused `meta` variable warning (prefix `_meta`).

**ZeroClaw / API integration — verified fully wired (no code changes needed)**
- Unicode bug fix (`from_utf8_lossy`) confirmed present in `handle_notebook_chat_completions`
- `POST /v1/tasks`, `POST /v1/notes`, `POST /v1/transmittals`, `POST /v1/email-register` — all public routes confirmed registered and correct
- Transmittal metadata matches `noteToTransmittal()` exactly; email metadata matches `noteToEmailIntel()` exactly
- `emit_data_changed()` Tauri event bridge added to `App.tsx` — zeroclaw-created records now trigger immediate UI refresh in TransmittalRegister and EmailRegister

### v3.7.6 — 2026-06-01

**Bug Fixes**
- `ProjectDetail.tsx` — Autonomous/Supervised toggle now saves correctly. Was passing entire project object to `project:update` instead of `{ id, data: { metadata } }` — same IPC arg structure bug as the upsert fix in v3.7.4

### v3.7.5 — 2026-06-01

**UX — Atlas mode clarity**
- `ProjectDetail.tsx` — Per-project toggle renamed from "Autopilot" → **"Supervised" / "Autonomous"** with clear tooltip and toast messages explaining the distinction from the global Atlas toggle

### v3.7.4 — 2026-06-01

**Bug Fixes — Samningsáætlun grid save**
- `FinanceTracker.tsx` — Fixed `discipline:monthly_plan_upsert` and both `discipline:monthly_actuals_upsert` calls — were passing flat args `{ projectId, disciplineId, … }` but Rust expects `{ data: { … } }` wrapper (same pattern as `_create` commands). Result: "Save failed" toast on every cell edit
- Fixed double-call on Enter key: Enter now blurs the input (triggering onBlur save once), rather than calling save directly and then triggering blur save again
- Escape key cancels without saving via `cancelCellRef`

**Tilkynning fixes**
- Label corrected: "Sent á grunvelli" → "Sent á grundvelli"
- Default value changed: "ÍST 35:2018" → "Skilmála samnings" (matches real Verkís usage)

### v3.7.3 — 2026-06-01

**Atlas loop intervals (user-tuned)**
- `AutonomousAgent.ts` — Final intervals: urgency=0 → 3h, <5 → 2h, <10 → 1.5h, <15 → 1h, ≥15 → 35min
- Reduces token consumption ~15-20× vs the original 15s–5min range

### v3.7.0–3.7.2 — 2026-06-01

**Audit fixes — quality & reliability sprint**
- `observationLayer.ts` — Urgency scoring rebalanced: critical risks ×5 (was ×3), RFI overdue ×4 (was ×2), finance overrun graduated (15%→+2, 25%→+4, >40%→+6), transmittals removed from urgency scoring (informational only), overdue submittals ×2
- `App.tsx` — Suspense `fallback={null}` → `<PageLoader />` spinner on all 9 lazy routes — no more blank screen on first navigation
- `toolExecutor.ts` — Confirmation messages cleaned up: removed machine IDs, made finance/task/note/project messages conversational
- `atlasMemory.ts` — DECISION_KEYWORDS expanded from 12 → 25 entries covering pragmatic agent language (scheduled, submitted, requested, notified, deadline, etc.)
- `planningLayer.ts` — Note-spam guard now lists 5 specific alternatives instead of just blocking; budget overrun >15% triggers advisory Telegram, >25% mandatory Telegram
- `agentController.ts` — TTF token estimate fixed: removed double-counted system prompt, replaced with clean 1.25× safety factor
- `ChangeNotificationDialog.tsx` — Edit mode shows locked project name badge at top of form
- `MeetingMinutesDialog.tsx` — Corrupt prev-meeting metadata shows error toast instead of silent "no previous meeting found"; `parseInt` guarded against NaN
- `FinanceTracker.tsx` — Samningsáætlun hint bar "Tvísmelltu á reit til að breyta" + `title` tooltip on cells

---

### v3.6.0 — 2026-05-29

**Meeting Minutes (Fundargerð) — Verkís FS-013-05**
- `meetingMinutesTypes.ts` — types, label dictionaries IS/EN, helpers, `parseMeetingMinutes()`, `isMeetingMinutes()`, `coerceMeeting()`
- `MeetingMinutesPrint.ts` — A4 HTML renderer matching FS-013-05 exactly
- `MeetingMinutesDialog.tsx` — 3-step input flow (paste→AI extract / load-previous / blank). IS/EN toggle. Full form with dynamic attendees + items. Atlas Analysis inline. Edit mode. Print + Save
- `MeetingIntelligence.tsx` — "Fundargerð" button, saved meetings list, delete confirm
- Storage: `notes.metadata.type = 'meeting_minutes'` — zero schema changes

**Tilkynning IS/EN Language Toggle**
- `TILKYNNING_LABELS` dictionary (IS/EN, 90+ labels), Globe toggle in dialog header, print output fully language-switchable

**Tilkynning Kostnaðarlína (direct cost line type)**
- `CostLine.lineType: 'hours' | 'cost'`; two add-line buttons; `lineAmount()` helper

### v3.4.0 / v3.5.0 — 2026-05-28

**Tímayfirlit — Hours & Progress Tracker (replaces Finance Tracker)**
- 3-tab UI: Verkhlutar (EVM per discipline), Samningsáætlun (monthly plan grid), Framvinda (charts)
- BC Import via AI paste, LogActualsDialog, CSV export, A4 print
- Schema v14: `project_disciplines`, `discipline_monthly_plan`, `discipline_monthly_actuals`
- 10 new Rust commands, all registered in `generate_handler![]`

**Project Number field**
- `project_nr TEXT` in `projects` table (schema v15); auto-populates in Tilkynning + Meeting Minutes

---

### v3.0.0–v3.3.0 — 2026-05-19 to 2026-05-27

- v3.3.0: Tilkynning um breytingu (Verkís A4 form), Project Start/End Dates
- v3.2.0: Architecture audit + full system hardening
- v3.1.0: Email Intelligence Register, Recurring Events
- v3.0.0: Atlas superpowers (TokenJuice, Memory Vault, dynamic loop, Hermes→Atlas rename, schema v13)

---

### v2.x.x — 2026-05-12 to 2026-05-18

- v2.9.x: Multi-select bulk delete; Rust mutex deadlock fix; click-to-view dialogs on all registers
- v2.5.x: Tool hallucination fix; fuzzy project lookup; Atlas chat wiring; Notes + CatchUp image paste
- v2.4.0: Export sprint (CSV + print on all registers)
- v2.3.0: Project Health Score; Atlas Asks Questions
- v2.2.0: Risk Register + Submittal Register (schema v9)
- v2.1.0: Proactive Telegram push; Finance observation; Learning loop; Daily digest
- v2.0.0 / v1.9.x: Autonomous Agent complete; UX sprint

---

### v1.x.x — 2026-04-09 to 2026-05-14 (historical)

- v1.6.0: Create Project From Documents, RAG in Chat, Autopilot
- v1.5.0: Multi-Document Synthesis, Project Scaffold, Templates, Living Brief
- v1.4.0: Global Ctrl+K Search, Data Import/Restore, RFI PDF print
- v1.3.0: Handover View rebuild, Handover PDF, Report Generator
- v1.2.0: Change Order Register, PmBriefingWidget, GanttChart
- v1.1.0: qwen3:4b migration, model architecture, useAiSettingsStore v12
- v1.0.0: Phase 2 verification complete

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
