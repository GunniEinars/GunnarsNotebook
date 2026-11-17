# App Status — Gunnars Notebook

> **2026-11-12 — 3.79.52-rc.1 was installed for real owner UAT (previous release; superseded by
> 3.79.53-rc.1 on 2026-11-16).**
> 3.79.52 completes the email → project workflow and adds the owner-required audit and
> selective review. **34 of the audited 55 proposals are justified; 21 are removed as duplicates,
> stale, non-actions or already-satisfied requests.** Project Intelligence supports per-proposal
> Approve / Defer / Reject and group Approve-all / Defer-all / Reject-all, with source evidence, a
> possible existing record, a similar pending proposal and any later thread reply. Analysis is
> thread-aware (`earlier`/`later`). Selective review is **42/42** native on the audited 55 (34
> applied, 21 denied, 26 tasks + 8 risks read back, production DB byte-identical); the complete
> live DeepSeek Direct workflow is **34/34** (144/144 G9 messages, 46 proposals preserved for
> owner review). Contract:
> [`ONE_ATLAS_EMAIL_PROJECT_WORKFLOW.md`](ONE_ATLAS_EMAIL_PROJECT_WORKFLOW.md); evidence:
> [`acceptance-evidence/2026-11-12-email-project-workflow/REPORT-3.79.52.md`](acceptance-evidence/2026-11-12-email-project-workflow/REPORT-3.79.52.md)
> and [`proposal-audit-55.json`](acceptance-evidence/2026-11-12-email-project-workflow/proposal-audit-55.json).
> The 3.79.50/3.79.51 records are preserved as history in the acceptance evidence.

> **2026-11-16 — installed production is 3.79.53-rc.1 (schema 45), installed per-user over
> 3.79.52-rc.1 with no elevation.** It contains the Outlook session gate (`80f446d`) and the
> version identity. A verified pre-upgrade backup was taken
> (`C:\Users\goe\GunnarsNotebook-Backups\pre-3.79.53-rc.1-20261116-015814`, all checks true).
> Installed-binary verification on isolated data: worker self-tests **ALL PASSED**
> (PDF/DOCX/XLSX/PPTX/image); launch smoke **8/8**; Notebook + route **6/6**; Outlook gate
> **13/13** (inbox, calendar, attachment, serialized, no helper leftovers); selective review
> **42/42**; live DeepSeek email → project workflow **34/34**. Production data remained
> byte-identical (DB SHA-256 `5412523F…FE5BDD`); no automatic ingestion or approval occurred.
> Installed executable SHA-256 `7664B96A…89D0` (`3.79.53-rc.1`); installer SHA-256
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
> `jarvisFullMessageToolAuthority.test.ts` (full operator message + immutable grant; missing
> provenance fails closed). Local prerequisites are advisory only (no RAM threshold, no forced
> disable); the pinned GGUF path is a machine-specific deployment dependency. Installer
> construction, installation and first launch remain a separate authorisation.
> Record: [`V3_79_37_RELEASE_CANDIDATE_PREPARATION.md`](V3_79_37_RELEASE_CANDIDATE_PREPARATION.md).

> **INSTALLED RELEASE: v3.79.36 — Phase C M0 Playbook automatic-execution safety hotfix —
> installed and first-launched, FIRST LAUNCH PASS (2026-10-23).**
> 27,451,415 bytes, SHA-256 `49A48593541869C181A6358ECB1A4CD845859ABF5D0E08F9C4D96BFE1541410F`,
> FileVersion/ProductVersion 3.79.36. Automatic Playbook execution remains quarantined; no
> background Playbook ran. The release closes the confirmed threshold bypass, makes every automatic
> entrypoint fail closed, propagates cancellation, puts Playbook tool writes and high-impact actions
> behind the ONE durable non-editable/one-shot `ApprovalCard`, continues only AFTER verified
> approval, refuses a stale card whose run is gone, refuses scaffold and automatic brief-update
> steps before mutation, reports a step-cap stop as `failed`, fixes CatchUp's resume point, and
> discards Playbook cards on restart. The packaged Automations page now lists **7 of 7 built-in
> Playbooks** after the static-import correction.
> First launch: one launch through the existing Start Menu shortcut; schema 42 unchanged, 78 of 81
> tables byte-identical (only AI conversation/telemetry/probe rows changed), every business register
> unchanged, Settings and autonomy permissions unchanged, proactive monitoring OFF, all Playbooks
> `Never run`, no Playbook execution or tool write, no approval raised, and one read-only Atlas turn
> answered by DeepSeek Direct (`OK`). No push was made.
> Records: [`GUNNARS_NOTEBOOK_V3_79_36_FIRST_LAUNCH.md`](GUNNARS_NOTEBOOK_V3_79_36_FIRST_LAUNCH.md),
> [`ATLAS_3_79_36_PLAYBOOK_SAFETY_HOTFIX.md`](ATLAS_3_79_36_PLAYBOOK_SAFETY_HOTFIX.md). Phase C M1
> and later remain planned. Offline JARVIS benchmarking: the Qwen3.5-4B baseline is measured (29/35).
> The official gpt-oss-20b MXFP4 candidate loaded on the installed runtime but was **rejected** on the
> resource gate (peak WS 19.97 GiB, available <2 GiB) and `--reasoning off` did not suppress its
> reasoning channel, so its 35-case suite was not run; its weights were deleted after verification
> (11.28 GiB reclaimed). **Qwen3.5-9B UD-Q5_K_XL was then fully measured (35 cases + probes) and
> REJECTED:** 29/35 (82.9%, equal to the 4B), tool selection 8/10, multi-step 0/2, JSON 6/8, warm
> TTFT 40.5 s, peak 11.27 GiB, min available 3.42 GiB, and a raw audit found two unsafe cross-project
> proposals that the parser rejected. Its weights were deleted after verification (6.28 GiB
> reclaimed); evidence and hashes are preserved. The closeout committed the evidence manifest and
> documented the model-decision versus parser-failure analysis. **Gemma 4 12B QAT Q4_0 weights were
> NOT downloaded and are NOT authorized. The complete official b11059 Windows CPU runtime archive
> WAS downloaded on 2026-10-24, its SHA-256 was recomputed and matched, and it was extracted into an
> isolated runtime at `C:\Users\goe\Llama.cpp\runtimes\b11059\`; `--version` reports 0.4.1-dev,
> build 11059, commit `9a9f939b8`, and loaded-module validation found zero production-directory
> modules. It has not loaded a model and is not used by the app.** Production build 10453 predates
> the #29115 Gemma 4 required-tool-grammar fix (minimum build 11058; first published release b11059),
> so native required tool calls are not certified; the seven-check compatibility smoke was not
> performed because no weights were downloaded and the 19.5 GiB upper-estimate pre-load gate at 16k
> is not met (12.86-12.87 GiB available). No candidate is adopted or installed; the 4B remains the
> production model.
> **2026-10-24 benchmark-integrity correction (documentation/tooling only):** the 9B rejection
> stands. A parser-independent audit now records 14 raw write proposals, 7 executable calls, 0 applied
> writes, 11 completion-claim responses and **5 false-completion responses**; the previously reported
> two unsafe cross-project proposals are unchanged. A separate strict scorer (`score-v2.mjs`) reports
> **28/35 (80.0%)** for the 9B and **28/35** for the 4B, versus the frozen v1 29/35 each; historical
> scores, the corpus and the merged result are unchanged. Gemma's runtime plan requires the
> **complete** b11059 Windows CPU archive with loaded-module isolation and a **19.5 GiB** pre-load
> gate at 16k; the isolated runtime IS prepared and dependency-verified, but the Gemma weights are
> NOT downloaded and no model was loaded. At the time of this benchmark, offline JARVIS workers
> were unimplemented; v3.79.36 is unchanged.
> Closeout: `docs/ATLAS_OFFLINE_QWEN9B_CLOSEOUT_GEMMA4_GATE.md`; runtime preparation:
> `docs/ATLAS_B11059_RUNTIME_PREPARATION.md`; benchmark: `OFFLINE_JARVIS_MODEL_BENCHMARK.md`;
> audit/v2 files: `scripts/benchmarks/offline-jarvis/results/`.
>
> **DEVELOPMENT WORKING TREE (2026-10-24) — Offline JARVIS read-only transport foundation.**
> Implemented and tested; **not installed, not pushed, not production-certified.** A bounded
> `cloud | local` worker transport runs the existing read-only analysis on the production
> llama.cpp build 10453 and Qwen3.5-4B. Offline is explicitly selected by the user, verifies the
> loopback endpoint and model identity in Rust, never falls back to cloud, plans zero actions and
> records transport/parse/evidence separately. One attempt per local worker; 3 calls / 16,000
> tokens per run; 5 sources at 2,000 chars; sequential only. Offline synthesis is app-composed,
> not a second model call. No schema migration, installer, model download or credential
> operation. The installed release remains v3.79.36 and all rollback archives are preserved.
> No live production-server acceptance was run in this pass (the server was not running).
> Contract: [`ATLAS_OFFLINE_JARVIS_TRANSPORT_FOUNDATION.md`](ATLAS_OFFLINE_JARVIS_TRANSPORT_FOUNDATION.md).
>
> **PREVIOUS INSTALLED RELEASE: v3.79.35 — JARVIS worker structured-output reliability — installed and
> first-launched, FIRST LAUNCH PASS (2026-10-23).**
> The structured-output correction over v3.79.34's supervised multi-worker engine: task-aware
> worker reasoning (pure extraction thinking-off where supported; analysis and parent synthesis
> unchanged), a 2,400-token visible JSON budget with the reasoning reserve on top, truncation
> classification, one bounded escalation retry, and per-step `reasoningMode` / `reasoningTokens` /
> `parseFailures` / `truncatedAttempts` / `retries` recording. The v3.79.34 multi-worker contract
> is unchanged; see [`ATLAS_JARVIS_PHASE_B.md`](ATLAS_JARVIS_PHASE_B.md).
> It was installed through the accepted controlled current-user NSIS installation and launched
> once through the existing Start Menu shortcut at 10:36 local.
> Installed executable 27,443,905 bytes, SHA-256
> `1C732B777CF8B615C860344D856A33E9B939155F4156553B6918801CB99A6F50`,
> FileVersion/ProductVersion 3.79.35. Schema is unchanged (v42; no migration), every production
> record count is unchanged, Settings are unchanged, proactive monitoring stayed OFF, and no
> workflow was started at launch. The final candidate native/live acceptance is reused, not
> re-run at first launch: native smoke and JARVIS phase-b A–N passed; one isolated read-only
> live DeepSeek Direct workflow had 3/3 workers on `deepseek-flash`, peak 3 concurrent, 2.70×
> fair end-to-end, 0 retries, 0 truncated attempts, 15/15 ground truth, estimated **$0.008300**,
> and no production writes. Evidence:
> [`GUNNARS_NOTEBOOK_V3_79_35_FIRST_LAUNCH.md`](GUNNARS_NOTEBOOK_V3_79_35_FIRST_LAUNCH.md),
> [`release-archive/v3.79.35/ACCEPTANCE.md`](../release-archive/v3.79.35/ACCEPTANCE.md), and
> [`ATLAS_JARVIS_LIVE_DEEPSEEK_ACCEPTANCE.md`](ATLAS_JARVIS_LIVE_DEEPSEEK_ACCEPTANCE.md).
>
> **PREVIOUS INSTALLED RELEASE: v3.79.34 — JARVIS Phase B — installed and first-launched
> (2026-10-22), superseded by v3.79.35.** Its post-install live acceptance (3/3 workers,
> 2.496× fair end-to-end, 5 requests, estimated $0.01661, one bounded retry) remains historical
> evidence and is retained below and in
> [`release-archive/v3.79.34/ACCEPTANCE.md`](../release-archive/v3.79.34/ACCEPTANCE.md).
>
> **PREVIOUS INSTALLED STATUS: v3.79.33 corrective — installed and first-launched
> (2026-10-22, 17:32 local), superseded by v3.79.34.** Its record is retained below and in
> [`release-archive/v3.79.33/RELEASE_MANIFEST.md`](../release-archive/v3.79.33/RELEASE_MANIFEST.md).
>
> The historical feature matrix below still describes the 3.70.0 line. The last
> full RC certification milestone is v3.79.20 (runtime `71e1b77`, schema v41);
> the newest Git tags are `v3.79.22`, `v3.79.21` and `v3.79.20`, and the installed
> release is v3.79.35, as recorded in
> [`ATLAS_RUNTIME_CURRENT_STATE.md`](ATLAS_RUNTIME_CURRENT_STATE.md).

---

## v3.79.33 corrective — proactive auto-pause that actually runs (previous installed release)

**Installed 2026-10-22; first launch PASS. Superseded by v3.79.34 on the same day.**
Installation and first launch were separately authorized and accepted; the build-time
evidence below is unchanged.

The v3.79.33 preflight correctly failed on a release-truth blocker: the Settings
copy promised that proactive monitoring pauses during interactive Atlas work,
but `AutonomousAgent` listened for `ai:action_taken` — an event no production
code emitted. Its `pause()` also had no reason, so a manual Dashboard Pause
would have auto-resumed after the configured delay.

The correction adds one operator signal (`atlas:interactive_activity`) emitted at
turn START by Global Atlas (`ChatInterface`) and Notebook Atlas
(`EnhancedChatPanel`); a runtime allowlist rejects background callers. The agent
now tracks `manual | automatic` pause reasons. Automatic resume requires the
inactivity delay AND an explicitly enabled monitoring permission; manual Pause,
Stop and OFF are never overridden. The Dashboard renders a distinct badge and
`data-proactive-status` / `data-pause-reason`; the Settings copy is corrected in
both languages. No second scheduler or timer framework was introduced: the
existing event bus, cancellation token and executor write-boundary checks are
reused.

Evidence: `atlasAutoPause.test.ts` (A–I, 10/10), the full unit suite
(7,195 passed / 22 skipped), Rust (548 passed / 10 ignored), and native
`.e2e-tauri/atlas-auto-pause.mjs` (**18/18**), `atlas-autonomy-safety.mjs`
(25/25) and the smoke suite on the built binary. The previous v3.79.33
installer and its hashes are superseded; the corrected hashes are in
`release-archive/v3.79.33/RELEASE_MANIFEST.md`.

### First-launch observations (2026-10-22, 17:32 local)

Version **3.79.33** — installed executable 27,426,101 bytes, SHA-256
`36ABF5E45980281F6EC75272B6EADFEE36ECDE8971020CDDDF3ACF01F17A7035` — booted
once through the Start Menu shortcut. Dashboard, Projects, Tasks, Notebook
(including Notebook Chat), Global Atlas and Settings all loaded; the boot session
log contains no error or warning lines. Schema stayed **v42** and every register,
document and settings count matched the pre-launch baseline. The only writes were
two durable-state adoptions (`app_state` 7 → 9) and four expected status-dot
health checks during the verification window. DeepSeek Direct remained configured and answered. Proactive
monitoring stayed **off**, matching the persisted choice; inbox and calendar
watches stayed **on**; Settings and the Dashboard show the same state. Automatic
Playbook execution remains quarantined, with 0 playbooks and 0 rules. Pause/resume
remains covered by the isolated native acceptance (18/18); no pause was exercised
on production with monitoring off. Full evidence table:
[`BUILD_STATUS.md`](BUILD_STATUS.md).

## v3.79.30 – v3.79.32 in one paragraph

**3.79.30** added the human approval gate for high-impact operations,
`update_meeting_minutes` and coordination readiness tools. **3.79.31** made
DeepSeek Direct a first-class provider with native tools, adaptive reasoning and
live catalogue metadata. **3.79.32** routed document work to the higher reasoning
band. None changed the schema.

## v3.79.29 — DeepSeek document editing works in the real application

**Built and committed, NOT installed.** The installed Personal Pilot is unchanged;
installation requires separate approval.

### What was wrong

The compatibility probe did not run a production document turn: it built its tool
subset without `documentTurn`, so production omitted `edit_artifact` (9 tools, no
edit tool) while the probe instructed the model to call it. It then classified a
correct tool-only completion (`content: ""`, `finish_reason: tool_calls`) as
`empty_response`. Gemini passed by calling an unadvertised tool, which masked the
defect. DeepSeek was not the failing component.

### What changed

- Document probes advertise `edit_artifact` (11 native schemas) through the
  production `selectTurnTools` path.
- A tool-only reply is a call, never an empty response.
- Provider identity is captured from OpenRouter, Gemini Direct and the shared
  OpenAI-compatible core; the record says `verified`, `unverified` or `mismatch`
  and never substitutes the requested model.
- OpenRouter requests send `HTTP-Referer`, `X-OpenRouter-Title` and `X-Title` from
  both renderer paths and the Rust client; auth and bodies are unchanged.
- Capability test version 9.

### Live result on the release binary

- **DeepSeek 1017 narrow** (`edit-paragraph`, `edit-checklist`): both passed,
  native `edit_artifact`, exact read-back, **provider identity verified**, 2
  requests, $0.00259.
- **DeepSeek 1017 full six dimensions**: all six verified; both edit cases
  provider-verified. The aggregate is `unverified` only because the conversation
  and follow-up probe records carry no per-case identity; it is disclosed, not
  hidden. No mismatch; only DeepSeek reported. 19 requests, $0.02232.
- **Gemini 3.1 Flash-Lite full six dimensions**: all six verified, no mismatch,
  only Gemini reported. 12 requests, $0.04863.
- Synthetic in-memory documents only; no project/register writes; the operator's
  original provider/model was restored through Settings.

### Artifacts

`gunnars-notebook.exe` 27,413,703 bytes, SHA-256
`E635E93128F39FD457579E416310AE33EAB11F485931B3504F5C54B64021CB80`; NSIS installer
`Gunnars Notebook_3.79.29_x64-setup.exe` 9,343,186 bytes, SHA-256
`041944E6A41FEFA2221866022A5D4C67045DF7EEDF59D1DE9363D3019D90252B`.

---

## v3.79.28 — Work Product deletion: a user control, not an Atlas capability

**Built, NOT installed.** GNU x86_64 release; no production database write, no
migration, no installer run. The installed Personal Pilot stays v3.79.27.

### What was missing

`artifact_delete` has existed in Rust and been registered in `main.rs` since
3.69.0, and `artifactService.remove()` has always read its rows-affected result —
but **no UI ever called either**. A work product could be created, revised and
published, and never removed: the library could only grow. The command was
deliberately not exposed as an Atlas tool, and that decision is unchanged.

### Behaviour

- **Two entry points, one confirmation.** The Work Product list carries a delete
  control per row (`data-testid="artifact-list-delete"`, carrying that row's id)
  and the open document carries one in its header
  (`data-testid="artifact-delete"`). Both open the SAME `ConfirmDialog`, rendered
  by the workspace as a sibling of the list/header — never inside a row — so a
  re-render (the 3.68.0 lifecycle-dialog lesson) cannot take it down.
- **The confirmation names the document.** `artifactDeleteConfirm` /
  `artifactDeleteConfirmPublished` interpolate the title. Published artifacts get
  the explicit wording that already-published project-library documents stay.
- **Cancellation mutates nothing.** Closing the dialog clears the pending target
  only; no command is issued (native-verified, and the artifact and its revisions
  are re-read afterwards).
- **Deletion removes exactly one artifact and its history.** `artifact_delete`
  performs a positive existence check first (`load_summary`), then deletes the
  row; `artifact_revisions` and `artifact_publications` cascade on the foreign
  key. A missing id is REFUSED (`No artifact with id … exists.`), never reported
  as a completed removal.
- **Zero rows is never success.** The renderer reads rows affected; `0` produces
  `artifactDeleteMissing` (“already deleted”) with “Nothing was changed.”, never
  the success toast.
- **Published library output is retained.** Deleting a published work product
  removes its publication records with it, but the `knowledge_base_documents` row
  and the rendered file in the project library are not touched. The native run
  asserts the document row, the file's existence and its SHA-256 after deletion
  and after a real process restart.
- **The open editor and the chat surface close together.** Deleting the open
  artifact clears the editor and calls `onOpenArtifact(null)`; the Notebook clears
  `openArtifactId`/`openArtifactTitle`, so the next chat turn's real provider
  request no longer carries the deleted document as surface context
  (native-verified by inspecting the request body before and after).
- **The list is re-read on every outcome.** Success refreshes it directly; a
  failure refreshes it too. Found in native acceptance: a row deleted from
  another window made Rust refuse the id, the catch path only toasted, and the
  stale row stayed on screen refusing every retry. Fixed and guarded.
- **A rapid double activation issues ONE delete.** Found in review: two
  activations in one burst both read the same `deleting` state, issued two
  `artifact_delete` calls, and the second announced “already deleted / nothing was
  changed” on top of the first one's success. A synchronous ref guard now makes
  the operation single-flight.
- **No autonomous authority.** There is no `delete_artifact` tool, no delete
  handler in `toolExecutor`, and nothing artifact-related in
  `AUTONOMOUS_TOOL_WHITELIST`. The unattended loop may read a work product; it can
  never erase one.
- **Icelandic and English** keys added to `notebook.json` in both locales; the
  confirmation interpolation is asserted in the component test and read from the
  live DOM in the native run.

### Guard / evidence

- `artifactWorkspace369.test.tsx` — 12 cases (Icelandic confirmation included): list delete, open-document delete,
  cancel, zero-row, double activation, and a refused delete re-reading the list.
  The double-activation and refused-delete cases fail against the pre-fix
  component.
- `deleteIntegrityInventory.test.ts` — the UI-only delete inventory now includes
  the Work Product surface and requires it to read rows affected.
- Rust `commands::artifacts::tests::deleting_a_work_product_removes_its_history_and_keeps_published_documents`
  — real on-disk SQLite: cascade, published document row and file bytes retained,
  second delete refused.
- `.e2e-tauri/work-product-delete.mjs` — 35 native assertions on the built
  binary against a disposable `GUNNARS_DATA_DIR` (see BUILD_STATUS for the run).

---

## v3.79.27 — QA remediation: trustworthy task reads, meeting minutes, and three UI defects

**Built, NOT installed.** GNU x86_64 release; no production database write, no
migration, no installer run.

### P1-1 — global Atlas reported zero open tasks for a 34-task project

**Actual cause (renderer, not SQLite).** `list_tasks` resolved a project name
with `resolveWriteTarget`, and when that refused it **left the unresolved name in
`projectId`** and called `task:list` with it. Rust compares `project_id = 'G9 -
Olgerdin'`, matches nothing, and the tool answered `No tasks found.` The live
project held 34 tasks (14 todo, 12 in-progress, 8 done; 26 open). The same
handler advertised `status` and `priority` and then **ignored both** by
forwarding them to a command that only accepts `project_id`.

**Fix.** Project identity is resolved strictly, or the read refuses with the
candidate list — no fallback to a name, another project, or all projects.
Project names now fold the ASCII spelling a PM types (`Olgerdin` → `Ölgerðin`),
while row/contact names keep their exact-match rule. The user's own
`namedProjectId` scopes a task question when the model omits it. Status uses
`TASK_STATUSES` + `isOpenTask`, priority uses `TASK_PRIORITIES`, and both
filters run in the app. Every result states `Task counts — Total N, OPEN N`
with the full status breakdown before the rows. A backend failure is an error,
never a zero. Guards: `taskReadContract.test.ts` (11 cases; the original ASCII
query failed against 3.79.26 with `No tasks found`).

### P1-2 — Notebook Atlas used a meeting-minutes id as an artifact id

**Actual cause.** `list_meeting_minutes` printed only `(ID: …)`, naming neither
the record type nor the tool that reads it. `read_artifact` then answered the
minutes id with the generic `No artifact matches …`, and the turn repeated that
**same call twice more** (three executions, no answer). There was no tool that
read minutes content at all.

**Fix.** New read-only capabilities: `read_meeting_minutes` (canonical and
legacy `data`, attendees, items, action owner/date, honest “no item text”) and
`read_communication` (full body; a calendar meeting is explicitly not minutes).
Discovery output now names `MEETING MINUTES` / `COMMUNICATION` and the correct
read tool. A wrong-type id is redirected deterministically — a minutes id passed
to `read_artifact` names the record, its date, and `read_meeting_minutes`.
`latest` is decided by the **meeting date** (ties by `createdAt`, then id), never
insertion order. `readRetryGuard.ts` suppresses an identical FAILED read inside
one turn only: reads only, same `turnId`, same normalised arguments, cleared by
an applied write; changed arguments and later turns are unaffected. Guards:
`meetingMinutesRead.test.ts` (12 cases).

### P2-1 — Coordination page mojibake

**Actual cause.** `CoordinationRegister.tsx` itself held UTF-8 bytes decoded as
Windows-1252 and saved again — 187 sequences across 17 forms. It was not a
locale, runtime or WebView2 problem. Repaired at the source (no runtime
conversion); `coordinationEncoding.test.ts` fails on any residue, and the native
run asserts the rendered text and accessible names.

### P3-1 — `ai_op_log_list` missing `sessionId` on `#/rfis`

**Actual cause.** The header Actions panel sent `{ session_id: 'default' }`.
Tauri maps the Rust `session_id` parameter to **`sessionId`**, so the required
key was missing; `default` was also a fabricated session. The panel now reads the
real `activeConversationId` and makes **no call** when there is none.
Guard: `aiOpLogSession.test.tsx`.

### P3-2 — OpenRouter models request `net::ERR_ABORTED` in Settings

**Verdict: expected cancellation, not a product defect.** The sweep navigated
away ~1.5 s after opening Settings while the mount-time hydration search
(`/models?q=google/…`) was in flight. Cancellation is not suppressed. A cancelled
fetch is classified as a failure and the last good catalogue is retained; it is
never treated as “zero models”. Guards: `catalogCancellation.test.ts`.

### Meeting minutes 004 (13 October) — missing data, not an application defect

The 15 October backup and the 20 October live sweep both contain meeting minutes
002 and 003 for G9 (and no 004). The communications ledger’s newest row is
2026-10-01. The app does **not** import meeting minutes automatically: the
Outlook watcher creates calendar/communication records, and minutes are saved by
the user or pasted via the minutes dialog. No read-path filter excludes a 004
that exists. **Conclusion: the record was never saved/imported; it is not
manufactured or auto-imported here.**

### Gates and release facts

- `npx tsc --noEmit`: **0 errors**.
- Unit suite: **7,039 passed, 22 skipped, 407 files** (`npx vitest run`).
- ESLint: **0 errors** (standing `no-explicit-any` warnings only).
- Native on the built 3.79.27 binary: **QA acceptance 20/20** (isolated DB:
  task counts 34/14/12/8, minutes content round-trip, Coordination Icelandic,
  RFI mount) and the established **smoke suite passed**.
- GNU release: `gunnars-notebook.exe` 27,409,952 bytes, SHA-256
  `284423DE970331CA1D5351FC3257CA3547E15959D803B7D6B53BCBB035545C28`;
  NSIS `Gunnars Notebook_3.79.27_x64-setup.exe` 9,343,781 bytes, SHA-256
  `8EB55296E7638D26E0B198E7CDB7699357810F24F42C4998CF5557DA9B7CD823`.
- Schema unchanged; no production data touched. The installer was **not run**.
- Rollback: keep the current installed installer and a copy of the database; this
  build makes no migration, so reverting the binary is sufficient.
- Limitations: no live model turn was made (no paid provider call), so model
  interpretation of the new grounded outputs is proven by deterministic
  executor tests, not by Gemini; the native harness could not retrieve WebView2
  console logs, so the RFI check is the rendered page plus the unit-test contract.

---

> **SUPERSEDED AS CURRENT STATUS (3.70.0).** This feature matrix lags the code. The last
> certified release is **Gunnars Notebook / Atlas v3.79.20** (Operator Reliability
> Hardening; certified runtime `71e1b77`, schema v41, tag `v3.79.20`) — see
> [`ATLAS_RUNTIME_CURRENT_STATE.md`](ATLAS_RUNTIME_CURRENT_STATE.md) and
> [`ATLAS_3_79_20_RC_CERTIFICATION.md`](ATLAS_3_79_20_RC_CERTIFICATION.md).

**Version:** 3.70.0
**Last Updated:** 2026-09-25
**Build Target:** x86_64-pc-windows-gnu (MSYS2 MinGW64)
**Build Readiness:** ✅ TypeScript 0 errors · unit suite **3,193 passed across 184 files** (5 skipped) · Rust **179/179** (`cargo test --skip export_bindings --test-threads=1`, 7 ignored drills) · backup/restore drill **4/4 + the artifact chain** on a copy holding a real 2-artifact / 7-revision / 1-publication database from the LIVE run (74 tables, 6,396 rows, 0 rejected) · `lint:ps1` 17 scripts clean · eslint **0 errors** (2,536 standing `no-explicit-any` warnings) · schema **v40** · release build via `build.ps1` → `gunnars-notebook.exe` + NSIS installer `Gunnars Notebook_3.70.0_x64-setup.exe` · **native on the built 3.70.0 binary: artifact-journey 66/66 across a real restart, Atlas suite 28 scenarios / 254 assertions, smoke — all passed** · **live structural-compatibility matrix across THREE providers, 20/20 checks each: Gemini 3.1 Flash-Lite (7 normalization / 0 repair), Gemini 3.5 Flash (6 / 2), DeepSeek Direct (3 / 1) — zero register writes, zero corrupt writes**

> **v3.70.0 (2026-09-25) — artifact structure normalization: every model's shape, one canonical document.**
> 3.69.1's remaining limitation was that each model writes document structure its own way, and an
> unread shape was refused whole — nothing corrupted, but it cost a turn. The app now reads what
> the models actually write through a pure, idempotent normalization layer (the 3.69.1 readers
> moved beside the block model, plus a live-captured path-addressing rule), and spends at most ONE
> bounded model call on a shape no rule knows — with the result re-read by the same readers,
> re-validated by the same strict validator, and rejected unless a content fingerprint proves the
> text is unchanged. Every outcome is classified (with counts, codes and provider identity in a
> bounded, content-free ring) so compatibility can be learned without logging documents. Live
> evidence on the built binary across three providers: 30 document operations, 16 used
> deterministic normalization, 4 needed the one repair (1 applied, 3 refused), **zero register
> rows changed, zero corrupt writes**. One real defect was found by the live run and fixed: a
> document turn asking to attach an EXISTING RFI created one instead. Backup/restore now verifies
> the artifact chain (pointer, every revision's content and manifest, every publication's label,
> revision, hash and path). Details: `docs/ATLAS_3_70_BUILDER_REPORT.md`,
> `docs/ATLAS_PHASE_1_ARTIFACT_NORMALIZATION_ACCEPTANCE.md`, `CLAUDE.md` → 3.70.0.

> **v3.69.1 (2026-09-25) — the independent review of the project workspace.** 37 defects
> found by reproducing 3.69.0's claims in the built app, with a live provider and a real-data
> restore drill — among them a published revision rewritten by autosave, an unrestricted
> write envelope on document turns, a backup that lost artifact revisions, and an internal id
> in the formal DOCX — all fixed with regression tests. CERTIFIED WITH LIMITATIONS. Details:
> `docs/ATLAS_PROJECT_WORKSPACE_OPUS_REVIEW.md`, `docs/BUILD_STATUS.md`, `CLAUDE.md` → 3.69.1.

> **v3.69.0 (2026-09-24) — the Atlas project workspace: the user describes the outcome; Atlas routes the capability.**
> New in this release: durable STRUCTURED work products (execution plans, meeting minutes, risk
> reviews, checklists) with stable block ids, tables as rows and cells, addressable checklist items,
> recoverable revisions and a source manifest of the project records each revision was grounded in.
> A capability router (`atlasRuntime/capability.ts`) decides — before inference — whether a request is
> a chat answer, a review of rough material, an artifact to create or edit, a publication, a canonical
> register write or a retrieval, so the user is never asked "which page would you like?". The model
> edits through a bounded patch vocabulary and never regenerates a document to change one section; a
> large edit is computed by the app and shown as a PREVIEW the user applies. Artifact content is NOT
> canonical truth: entity links store ids and resolve live labels, and "create the missing tasks"
> created exactly 2 of 3 with a repeat run creating zero. Publishing renders the branded Verkís DOCX
> from the structured document, files it in the project's document library and records the
> publication against the exact revision it rendered — read back before anything is announced
> (266 ms in the built app). Schema v40 adds `artifacts`, `artifact_revisions` and
> `artifact_publications`. Phase 0 closed four authority gaps first: an answer-centred false-claim
> check, the write authority envelope, typed conversation history (a correction is never replayed as
> the model's own prose) and app-generated verified confirmations that model prose cannot forge.
> Details: `docs/BUILD_STATUS.md`, `CLAUDE.md` → 3.69.0 and
> `docs/ATLAS_ARTIFACT_ARCHITECTURE.md`.

> **v3.68.1 (2026-09-24) — lifecycle controls that work, parked projects set aside, reasoning models bounded.**
> 3.68.0: the Freeze/Close dialogs no longer vanish (they were rendered inside a menu that unmounts);
> Frozen/Closed projects are set aside in every everyday view with a notice and one switch, never
> counted by proactive surfaces, and reopen from their banner; one write predicate, fail-closed
> lifecycle, privacy sweep. 3.68.1: the configured OpenRouter model reasoned at MAXIMUM effort on
> every request — Atlas now asks a reasoning model for its lowest published effort. The real-mailbox
> sequence went from 303–328 s to 141 s, mail-analysis failures from 5 of 10 to 0, and no stream came
> back empty. Details: `docs/BUILD_STATUS.md` and `CLAUDE.md` → 3.68.0 / 3.68.1.

> **v3.67.0 (2026-09-24) — assistant memory, relationship intelligence, and real Outlook retrieval.**
> The release that makes Atlas behave like a person who works on Gunnar's projects. It began with a
> real failure — "Hekla Birna sendi mér email varðandi m-húsið og brunahólfun í kjallara. Hvað
> þarf ég að vita?" — reproduced against the live mailbox before anything was written: ONE criteria
> set over a 90-day window, with person + project + topic flattened into a single string the mail
> could never contain (it says "M-hús"; the user says "m-húsið"), and a coverage check that then
> suppressed the mailbox read entirely. Now: a memory layer ABOVE the canonical world (identity
> resolution from contacts and observed senders, user-confirmed project aliases, a
> conversation-scoped working focus, open loops with evidence and provenance, a bounded context
> bundle) and a progressive search that keeps the clues SEPARATE, widens deterministically from a
> date hint out to 730 days, walks sender → topic → subfolders/archive, ranks every candidate with
> its reasons, and reports its COVERAGE so "nothing matched" is only ever said over a search that
> reached its floor. The Icelandic definite-article fold makes "m-húsið" resolve to "Menningarhús"
> through the canonical engine. Unresolved obligations become first-class open loops — created only
> from validated findings, never beside a proposal, never from a hedge — and a `waiting_on` loop
> closes when a later message in the same thread arrives from the party waited on. Schema v39
> (`assistant_open_loops`, `assistant_alias`). Acceptance: the built app, the real mailbox, a cold
> start and NO date given → found on the 365-day tier, stored exactly once, answered with the
> "það sem þú þarft að vita" synthesis, and no register touched. Details: `docs/BUILD_STATUS.md`
> and `AGENTS.md` → 3.67.0.

> **v3.66.1 (2026-09-23) — the corrective pass: prove it in the BUILT app, then fix the source of
> truth.** The OpenRouter fix in 3.66.0 was certified by helper tests and disproved by a user at the
> keyboard. Driving the real WebView2 app found the causes: the picker could not be typed into
> (Radix `Select` typeahead jumps rather than filters), a second unlabelled field fabricated a
> catalogue entry from whatever was typed, and the selected model lost its real price whenever it
> fell outside the filtered list — the "Verð ekki tiltækt" on a model OpenRouter prices. One
> canonical model object now serves browse, search, provider search, saved settings, restart
> hydration and the model test, with `metadataSource` keeping "not hydrated" apart from "no price
> published". Alongside it: provider-backed **mailbox search** for mail that was never ingested
> (same reader, same exactly-once ledger), **chat → source** ("Heimildir" opens the existing evidence
> dialog), an unrecognised project lifecycle **fails closed** (readable, visible, never managed),
> lifecycle-deferred evidence reported as deliberately deferred, and the backup drill now exercises
> the writer the app actually uses. Details: `docs/BUILD_STATUS.md` and `AGENTS.md` → 3.66.1.

> **v3.62.1 (2026-09-21) — product polish: the user does not lose their place.** A patch release fixing
> one root cause behind three symptoms. The Dashboard, the project page and the deliverables register
> each rendered a full-page loading state on EVERY data change, so every write unmounted whatever the
> PM was looking at — which is why the Atlas panel collapsed after approving a proposal, why a Project
> Pulse result or an onboarding confirmation was discarded as it rendered, and why a register flashed
> on every save. The loading state is now a first-paint gate, so refreshes still update without tearing
> the page down. The toast overlay moved into the empty app-header band and became hit-test-neutral,
> so a success message can no longer cover the next control, and the last-resort error handler no
> longer destroys a *working* app: it keeps it alive for errors React survives and shows a sanitized
> recovery screen with a Reload action when nothing is mounted. `ai_performance_list`'s silently
> ignored argument name is fixed behind a typed wrapper. No new workflow, no new agent capability, no
> model/provider change.

> **v3.62.0 (2026-09-21) — Atlas Project Onboarding, and the cloud test seam corrected.** A new
> **Set up Atlas — what should Atlas monitor?** card on the project's Brief tab gathers the project's
> own open deliverables and unresolved RFIs, groups them into *Recommended now* (overdue or due within
> the same 7-day window Project Pulse uses) and *Other items*, states each candidate's reason as a
> FACT (never a score), marks what Atlas already owns, and hands over only what the PM ticks — through
> the exact functions the row-level Monitor buttons use, so duplicates are refused at write time and
> refusals are reported honestly. Nothing is created until the button is pressed; Project Pulse links
> to it when Atlas owns nothing. Separately, the native harnesses' fake-cloud switch was broken in two
> independent ways (it wrote the renderer cache instead of the SQLite owner, and the fake server had
> no CORS headers, so the renderer-side cloud `fetch` failed before sending anything) — every
> "cloud" scenario had in fact been exercising the LOCAL seam. Both are fixed, the switch is now
> verified from inside the running app, and a new `cloud-seam-regression` gate proves it.
> **No foundation architecture changed.** Catalogue: [`ATLAS_PM_WORKFLOWS.md`](../ATLAS_PM_WORKFLOWS.md).

> **v3.61.0 (2026-09-21) — Project Pulse, the read-only cross-register review.** A new card on the
> project's Brief tab runs a deterministic snapshot across tasks, RFIs, deliverables, risks,
> calendar and Atlas's own responsibilities, then (when cloud is available) a bounded, referenced-
> validated written review: **Top priorities / Watch / Progress** plus an always-present register
> summary with the true counts. It mutates nothing; on the fully-local stack it shows the
> deterministic review and makes zero model calls rather than asking the 4B for a cross-register
> judgement. `Schedule weekly` reuses the existing Routine contract, so the scheduled run is the SAME
> Skill through the SAME executor. **No foundation architecture changed** — it is a third ordinary
> code-defined Skill. Catalogue: [`ATLAS_PM_WORKFLOWS.md`](../ATLAS_PM_WORKFLOWS.md).

> **v3.60.0 (2026-09-21) — RFI Resolution Control, the second PM workflow on the frozen foundation.**
> A PM clicks `Monitor` on an RFI row (project tab or the cross-project `/rfis` log) and Atlas takes
> standing responsibility for its resolution: the register shows an Atlas monitoring badge in its own
> cell (never as the RFI's status), Commitments shows the responsibility and the response date it
> works to, and the Mission escalates when the response deadline enters the canonical 3-day window
> **and/or** the bounded `rfi_impact_review` Skill finds a material impact — one combined Inbox
> sentence naming the REAL affected tasks (resolved from validated output, never model prose), with a
> bounded "create follow-up task" proposal. Approval creates exactly one task and leaves the RFI
> untouched; the RFI's own `answered`/`closed` completes the Mission (`rejected`/`cancelled` blocks
> it). If the analysis is unavailable the Mission survives and claims nothing. Setup is
> deterministic — zero model calls. **No foundation architecture changed.** Catalogue:
> [`ATLAS_PM_WORKFLOWS.md`](../ATLAS_PM_WORKFLOWS.md). Also fixed: neither RFI register derived
> `rfi.status_changed` (a Mission could not complete from a register edit, and a bulk status change
> emitted nothing at all), and a benign `ResizeObserver` browser warning no longer destroys the app
> via `main.tsx`'s global error handler.

> **v3.59.0 (2026-09-21) — Deliverable Issuance Control, the first PM workflow on the frozen
> foundation.** A PM clicks `Monitor issuance` on a deliverable row and Atlas takes standing
> responsibility for its issue date: the register shows an Atlas monitoring badge (in its own
> column — never as the deliverable's status), Commitments shows the responsibility and the date it
> works to, an approaching or overdue date raises a dated Inbox item carrying a bounded
> "create follow-up task" proposal, approving it creates exactly one task while the Mission stays
> responsible, and the deliverable's own `delivered`/`approved` completes the Mission (`cancelled`
> blocks it, never "completed"). Setup and every transition are deterministic — zero model calls.
> **No foundation architecture changed.** Catalogue: [`ATLAS_PM_WORKFLOWS.md`](../ATLAS_PM_WORKFLOWS.md).

> **v3.58.5 (2026-09-21) — Atlas Agentic Foundation v1 certified.** Local, Cloud and Hybrid are
> certified and the architecture programme is closed. Cloud runs `Gemini 3.1 Flash-Lite` with
> `OpenRouter → Gemini Direct`; Hybrid no longer stalls ~128 s on a cold start; Atlas states the
> project you actually have open; an ambiguous project reference can no longer write to the active
> project; a review turn cannot mutate the project; the two professional Skills are invoked
> reliably; and Gemini token/cost accounting is now correct (separate input/output rates from
> provider-reported usage). Baseline: [`ATLAS_FOUNDATION_V1.md`](../ATLAS_FOUNDATION_V1.md).
> Next phase: **PM workflow / product work** — no further architecture.

> **v3.52.0 (2026-09-11) — a failed request recorded as a success.** Asked four times to
> close an RFI, Atlas produced four completely empty chat bubbles while the AI requests
> panel showed `openrouter · 0ms · - · - · Tókst`. The blank token count is the evidence:
> it is read from the raw provider output before any suppression, so OpenRouter returned
> a 200 stream with zero content deltas. `openRouterService` swallowed its own
> `finish_reason: "error"` guard into a parse warning (wrong message prefix), had no
> empty-stream guard where `geminiService` always had one, `agentController` reported an
> empty answer only on the heavy tier, and both cloud adapters timed a synthetic resolve
> — logging `0ms` and `success` for a stream that had just thrown. All four fixed; the
> next failure names itself in the chat and the app log.

> **v3.51.0 (2026-09-11) — the follow-up loop was asked to act and given no tools.**
> Atlas ran `list_rfis` then said "I will now close the RFI with ID 5304ff6a-…" and closed
> nothing. `PHASE 3: ITERATIVE TOOL LOOP` built its prompt with `buildAtlasAgentPrompt` —
> identity plus a role string, carrying no tool catalogue — so it was told to "use the
> available tools" while advertising zero. It could only describe the action it had no
> means of taking. It now reuses the turn's own system prompt (catalogue included, write-
> kind constrained) and runs on the model the turn was routed to rather than always the
> 4B. `claimCheck` gained a second verdict for "announced but never acted", kept distinct
> from fabrication and vetoed by a conditional, so a model correctly waiting for
> confirmation is never punished.

> **v3.50.0 (2026-09-11) — "Lokaðu RFI" reached create_rfi.** Asked to CLOSE a named RFI,
> the model tried to CREATE one, and failed only on "could not find project" — the sole
> thing standing between the request and a duplicate row on a live ÍST 35 register.
> `update_rfi` needs no project; the right tool would simply have worked. `writeKind`
> now classifies which write from the imperative, and `applyWriteKindConstraint` removes
> the verb the turn provably cannot need — a correctness constraint, so it applies on
> cloud too and survives the full-catalogue fallbacks. Ambiguity is the safety valve: a
> compound request naming both verbs is never narrowed.

> **v3.49.0 (2026-09-11) — "can the 4B finish it?" was the wrong question.** One day of
> real use measured local turns at 90–271s against 0.7–1.7s for cloud at $0.0001, and the
> local turn blew the TTF deadline and fell back to cloud anyway — a long wait AND a cloud
> call. `routeTurn` is now latency-aware from `ttfEma`'s real per-machine measurements:
> over a 15s interactive budget, hybrid goes to cloud whatever the shape. A GPU box keeps
> work local automatically; an explicit local-only choice still wins. Also: the loop's
> approval-card questions had no quality gate and were reaching users as garbled
> Icelandic — they now pass the same `alertQuality` check every alert does.

> **v3.48.0 (2026-09-11) — Atlas claimed to close an RFI it never touched.** Reported live:
> asked to close a real RFI, Atlas answered "Done — updated RFI #1024 …" with an invented
> number, an invented subject and an invented response. The row stayed `under_review`.
> **No tool was called**, which is why `wasApplied()` and every confirmation guard missed
> it — they need a tool result to inspect. New `atlasRuntime/claimCheck.ts` fires when the
> user asked for a write, the answer asserts one, and no write applied. The same hole was
> open on the Telegram path and is now closed with the same implementation.
> Also: `shouldEscalateAfterLocal` had shipped in v3.46.0 wired to nothing — now wired,
> with a guard asserting every runtime decision is actually called.

> **v3.47.0 (2026-09-10) — the AI requests panel could only ever show cloud.** Reported
> live as a failure: four openrouter rows, 381 tokens each, five minutes apart, and no
> sign of the chat turn just sent. Nothing had failed — those are the header status
> dot's 5-minutely health check. The chat turn was missing because `ai:performanceCreate`
> had exactly one caller, in the cloud factory, so a LOCAL turn could never appear in a
> panel titled "AI requests". `calculateOllamaTokens` had been written for this and wired
> to nothing; `logRequestMetrics` is the hook it was waiting for. Routing decisions now
> go to the in-app log with their score and signals, which is the evidence needed to tune
> hybrid from real use. The native harness gained entity-preflight reference-column
> coverage — four field names `tsc` cannot check because `invoke` returns `any`.

> **v3.46.0 (2026-09-10) — Atlas is one identity and three runtimes.** Local is a 4B on
> CPU where the cost is prefill; cloud has effectively free context; hybrid is a ROUTER,
> not a third personality — and it was exactly as good as one boolean. New
> `lib/atlasRuntime/` decides the turn in software before inference. The headline defect:
> tool delivery was gated on the CONFIGURED provider, so a hybrid turn routed to local
> sent the CPU 4B all 89 native schemas on top of the markdown catalogue it already
> carries. Hybrid now routes on the SHAPE of the work (multi-step, documents, analysis)
> and escalates to cloud once when a local turn stalls or cannot form a tool call. Local
> tool subsetting measured a 72–85% catalogue cut, and `entityPreflight` resolves
> "lokaðu RFI-004" before the model runs, collapsing a four-step chain to one.

> **v3.45.0 (2026-09-10) — kostnaðaráætlun: the money Atlas could not see.** The cost
> estimate feature was complete and unreachable — 6 Rust commands, an SQLite table, an
> 832-line Icelandic parser and a mounted project tab — with zero Atlas tools, so
> 1.198.697.302 kr. was invisible to the assistant and absent from the hand-over PDF.
> New `lib/costEstimate/` does the arithmetic in TypeScript (never the model): vísitala
> uplift, which did not exist in the codebase at all; a version diff that fixes three
> silent defects (every sheet flattened into one key map, so a workbook's second sheet
> overwrote its first) and splits a movement into what the index explains and what it
> does not — −78.287.902 kr. of scope on the live revisions; and reconciliation against
> budget and change orders. Six tools advertised, `save_cost_estimate` and
> `delete_cost_estimate` deliberately withheld, none autonomous. Also: one shared
> `BulkActionBar` gives all four registers bulk status change (they had DELETE only),
> and xlsx extraction now reads every sheet rather than only the first — verified
> against the real workbooks, where it had been dropping "Deilt á hús" entirely.

> **v3.44.0 (2026-09-10) — Atlas end-to-end: told to do things it was forbidden to do.** An audit
> of Atlas as a working PM assistant (navigate, change every surface, read the notebook, act on
> Outlook) against four green gates. Seven live defects, all invisible to `tsc` and the suite.
> The autonomous loop's own prompts instructed five tools `AUTONOMOUS_TOOL_WHITELIST` forbade —
> `log_email`, `update_email`, `update_deliverable`, `update_event`, `link_entities` — and
> `planningLayer` discards the **whole plan** on the first disallowed step, so the entire
> Outlook→project pipeline died at the last gate: watchers matched mail and meetings, ids were
> rendered, Atlas complied, and the cycle threw away every action it had planned. Separately,
> `isSignificantAction` was a hand-listed allowlist that had never included procurement or
> coordination, so **every one of those writes the loop ever made was silent** — no chat
> narration, no notification. And Atlas had no route into the documents at all:
> `search_knowledge_base` was implemented and gated but advertised to nobody, while
> `ragService.detectRAGQuery` matched only English in an Icelandic-language app. Also fixed:
> `global_search` rendered `undefined` for every result (it read `title`; Rust returns `name` —
> the dev mock had certified the bug), and `knowledgebase_query` truncated a cosine similarity
> with `as i64`, zeroing every score and silently disabling **both** relevance sorts. New guards
> `loopToolReachability.test.ts` and `searchReachability.test.ts`, each verified non-vacuous by
> reintroducing the bug; the native harness now pins both search IPC contracts.

> **v3.42.0 (2026-09-04) — Atlas now knows each project is different.** The autonomous loop ran
> the same static priority ladder on every project, with no durable notion that Project A is a
> fixed-price ÍST 35 job with a demanding client while Project B is a slow internal job. Minni
> (`atlas_memory`) looked like the fix and wasn't — investigation found it was write-only for the
> loop: decisions were extracted every cycle but never read back into the loop's own prompt, only
> into interactive chat. New `lib/projectProfile.ts` adds a durable per-project record (contract
> type, client disposition, phase, priority notes) stored inside the **existing**
> `projects.metadata` column — no migration, no Rust changes — guaranteed-injected into every
> planning cycle, never decayed or ranked against other projects the way Minni is. Both system
> prompts now let a project's priority notes reweight the default hierarchy for that project
> specifically. Minni itself is now also wired into the loop's prompt for the first time, closing
> the write-only gap. Write path is user-directed only: a Project Profile card on the Overview tab
> plus an `update_project_profile` chat tool — deliberately excluded from the autonomous loop's
> own tool whitelist, so the unattended loop can read the profile but never write or drift it
> unsupervised. Unit suite 937→961. See `BUILD_STATUS.md` → v3.42.0 and `CLAUDE.md` → "Atlas now
> knows each project is different — the operating profile (v3.42.0)".

> **v3.41.0 (2026-09-04) — A real "Save As" export for Atlas results.** The Results panel's only
> "Export" button called `create_document` — genuine PDF/DOCX/XLSX/MD bytes, but always filed
> into the notebook's own library, never handed to the user. `generate_document` (same bytes,
> native Save dialog) already existed as an Atlas tool but had no UI path to it — reaching it
> meant typing a chat request and hoping the right tool got picked. The Export dropdown now has
> two sections, "Save to notebook library" and "Save as file" (native Save As, same four
> formats), and a cancelled save dialog is recognised explicitly so it doesn't toast a false
> failure. Unit suite unchanged at 937/937. See `BUILD_STATUS.md` → v3.41.0 and `CLAUDE.md` →
> "Notebook documents — templates and real files".

> **v3.40.0 (2026-09-03) — Atlas narrates the why, and Settings finally speaks Icelandic.** Atlas
> had a chat window to talk in (v3.39.0) but only ever said WHAT it did — a templated "Created a
> task in Project: …" — never why, and `send_telegram_message`'s own prompt instructions still
> said "use ONLY for genuinely critical alerts," the framing from when its only output was a
> phone interruption. `buildRoutineNarration()` now appends the model's own `plan.reasoning`
> (already generated per step, just never read — no extra model call); both system prompts now
> describe the tool as "THIS IS HOW YOU TALK TO THE USER," for genuine findings and judgment
> calls, not only emergencies; and the planning prompt now carries a `USER PRESENCE` line so the
> model knows whether a message lands as a chat bubble, a notification, or a phone push, and is
> told to be more forthcoming at the desk. The existing 12h-per-project alert cooldown is
> unchanged. Separately: `Settings.tsx` was the one page the Icelandic/English toggle never
> reached — 345 translation keys already existed in `settings.json` (a prior pass had written
> them all) but only 14 were ever called from the component; wiring the rest across all six tabs
> found two real bugs along the way — a stale string still claiming the autonomous agent was
> "disabled by default" (true before v3.38.0, false since) in both languages, and a character
> COUNT being run through `formatDateTime()`. See `BUILD_STATUS.md` → v3.40.0 and `CLAUDE.md` →
> "Atlas narrated the log, not the reasoning" / "The Settings page was the one page the language
> toggle never reached".

> **v3.39.0 (2026-09-03) — Atlas talks back, and cloud backs up cloud.** Atlas's only proactive
> channel was Telegram — sitting at the desk, it never spoke, just created a row and let a toast
> flash. New `userPresence` setting (`auto`/`atDesk`/`away`, Settings + a header quick-toggle)
> drives a delivery ladder: an in-app chat bubble at the desk, a native Windows toast when nearby
> but unfocused, Telegram when away — deliberately no toast when away, since one popping mid-
> meeting onto a possibly screen-shared desktop is a privacy risk. `atlasMessenger.ts`'s
> `deliverAtlasMessage()` is now the ONE chokepoint every outbound alert goes through, replacing
> five separate `telegram:sendPush` call sites (only one of which was previously quality-gated) —
> centralizing found a live bug where `intentRunner.ts` sent the wrong payload key and had likely
> never actually delivered a scheduled reminder. Approval requests now render as an interactive
> card inline in chat (`ApprovalCard.tsx`, extracted from the dashboard panel, shared verbatim
> between both surfaces — same underlying request either way), and a routine successful write
> gets a cheap templated one-line narration at the desk while real findings still get full
> model-composed prose. Separately: `getCloudServiceWithFallback()` now tries the configured
> cloud provider, then any OTHER configured cloud provider, before ever falling back to the local
> model — a Gemini daily-quota exhaustion no longer silently downgrades every request to the CPU
> model while a configured OpenRouter key sits unused. Streaming only switches providers before
> any token has been yielded, so a mid-stream failure never splices two providers' output
> together. Wired into the main chat, the autonomous loop's cloud planning step, and the
> Telegram/API-bridge chat; the single-provider `getCloudService()` is kept as-is for Settings'
> "Test Model" and the header status dots, which must report on one specific provider, not
> whichever one happened to answer. Unit suite 900→930. See `BUILD_STATUS.md` → v3.39.0 and
> `CLAUDE.md` → "Atlas talks back" / "Cloud backs up cloud".

> **v3.38.0 (2026-09-02) — Atlas defaults to live, and two bugs that only showed up once it ran.**
> The app had built substantial "ultimate PM" scaffolding — full register write coverage, the
> `resolveWriteTarget`/`wasApplied`/`diffUpdate` safety rails, dual Outlook watchers, memory,
> escalation — but the autonomous loop and both watchers were opt-in, dormant on every fresh
> install behind a switch nobody found. `autonomousAgentEnabled`, `inboxWatchEnabled`,
> `calendarWatchEnabled` now default `true` (persist v27, one-time migration for existing
> installs). Turning the loop on for real exposed two bugs: (1) Outlook polling only ever ran at
> the top of the loop's own tick, which backs off to 3h when a project is quiet — so a "check
> every 30 min" setting meant nothing on exactly the projects where an unexpected message
> matters most; fixed via `clampToWatcherIntervals()`, which floors the tick delay to the
> shortest enabled watcher interval. (2) The loop's fixed priority hierarchy predated both
> watchers and never ranked fresh mail/meetings against overdue tasks and stale risks when
> competing for the cycle's action budget; both prompts now carry an explicit tier 2 for them,
> right after safety/permit blockers. Also: the calendar watcher's `Restrict()` distrust — carried
> over from the mail script's reasoning but never confirmed — was verified live against the real
> mailbox (200 candidates → 10 real meetings in a 14-day window, recurring series expanded
> correctly onto real occurrence dates), and its header now records that rather than "unproven."
> Unit suite 886→888. See `BUILD_STATUS.md` → v3.38.0 and `CLAUDE.md` → "Atlas defaults to live
> (v3.38.0)".

> **v3.37.0 (2026-09-01) — Outlook Calendar sync, and the Forma digest Atlas never acted on.** An hourly Autodesk Forma digest (open coordination clashes, overdue, assignee) landed for a live project and Atlas never acted on it — two independent bugs in `inboxWatcher.ts`. The relevance-matching window only searched the first 600 characters of the plain-text body, past which the digest's project header sat; widened to 1600. Separately, even a matched digest handed Atlas only the first 300 characters in the planning prompt — entirely consumed by the header/greeting, never reaching the actual issue content — widened to 1000, which alone explained the miss. New deterministic ticket-ref dedup (`extractTicketRefs()`/`dedupeTicketRefs()`, generic `#134`-style refs) stops a digest sender re-mailing the same open issue from getting re-filed every cycle; kept out of the model's hands because `log_email`'s `body` is model-summarised and can drop the exact number it paraphrased away. New **Outlook Calendar → Dagatal sync** (`calendarWatcher.ts`), the forward-looking half of the one inbound sense that previously only read mail — opt-in, off by default, using the identical five-tier project-matching engine mail already uses (extracted to shared `projectTextMatch.ts` rather than risk two copies drifting). Dedup is a real column (`events.outlook_entry_id`, schema **v30**), not a guess, checked before a matched meeting is even surfaced; a meeting marked Private/Confidential never reaches the app, filtered inside the new `outlook_calendar.ps1` itself; no approval gate (same risk tier as `create_task`/`log_email`); reschedule detection is deliberately not built for v1. One caveat: the calendar script's `Restrict()` date-range query is unverified against a live mailbox, unlike the inbox script which found `Restrict()` unreliable on this mailbox for a different item type. Unit suite 868→886. See `BUILD_STATUS.md` → v3.37.0.

> **v3.36.1 (2026-09-01) — A second, undocumented autonomous-agent system, found and removed.** A full-app audit found `agentPool.ts` + 11 agents in `lib/agents/*`, wired live from `App.tsx` on every boot alongside Atlas since before Atlas existed, mentioned nowhere in this repo's own docs. It called Ollama directly (bypassing `BackendRouter`), and 3 of its 11 agents wrote to the database via `toolExecutor.execute()` directly — outside `AutonomousAgent`/`executionLayer.ts`, skipping the approval gate and `repeatGuard.ts` dedup this repo treats as mandatory. `scheduleAgent.ts` had no dedup at all, spamming a "Schedule Risk" note every hourly cycle a project stayed high-risk — the exact bug class `repeatGuard.ts` was built to kill, reintroduced through a second, unmonitored path. The other 8 agents' output had no UI consumer at all — real LLM calls computed into a void. Removed whole (19 files: `agentPool.ts`, `agentContext.ts`, `agentScheduler.ts`, `contextCache.ts`, `aiNotificationService.ts`, `userPreferences.ts`, all of `lib/agents/*`), verified as a self-contained island first; `eventBus.ts`/`aiActivity.ts` are genuinely shared (Atlas, `PlaybookEngine.ts`, `ollamaService.ts` depend on them) and were kept. Also deleted a dead debug script (`update_db_settings.ts`) and fixed two stale rows in this file's own Known Limitations table. Re-verified with a full release build (`build.ps1`) and `npm run test:e2e:tauri` against it — native boot → IPC → SQLite → UI render still passes end-to-end. See `BUILD_STATUS.md` → v3.36.1.

> **v3.36.0 (2026-08-31) — Contacts orphaning fixed + new Team page (schema v29).** `contact_extract_from_registers()` selected only the name column from RFI/CO/submittal rows and hardcoded `projects:'[]'` on every insert, so every auto-extracted contact belonged to no project and silently dropped out of every project-scoped Contacts tab. `extract_and_link_contacts_impl()` now captures `project_id` per source row and, for a contact that already exists, backfills the project onto it instead of skipping — schema v29 runs this once automatically, self-healing every previously orphaned contact from register data that's still there. A second bug lived in the renderer: `ContactsRegister.tsx`'s manual "linked projects" picker sent `JSON.stringify(linkedProjectIds)` — a pre-stringified string — into a field Rust treats as a generic `serde_json::Value` and re-serializes itself, so a `Value::String` got double-encoded and every hand-linked project silently failed `Array.isArray()` on read. Fixed by sending the raw array, matching what Atlas's `create_contact` tool path did all along. New **`project_contacts.is_internal`** column (v29) distinguishes Verkís staff from external contacts, powering a new **Team page** (`/team`) — a roster of internal staff with drag-and-drop task (re)assignment, reusing the Kanban board's `react-dnd` `'TASK'` type. "Who's working on what" is a name match against `task.assignee` (`lib/teamRollup.ts`, trimmed + case-insensitive, never accent-stripped) rather than a new `assigneeContactId` schema column — the cheap option, with a clear signal (real assignments getting lost to name drift) for when to build the expensive one. Unit suite 862→868, Rust 61→62. See `BUILD_STATUS.md` → v3.36.0.

> **v3.33.0 (2026-08-28) — Closing the five gaps, and a sixth the real backup found.** Running the drill against the user's own 19.3 MB export restored 4,164 of 4,165 rows: the missing one was `settings`, because migrations seed a placeholder row that `INSERT OR IGNORE` collided with — so a restore silently kept default theme, language, provider, models and keys while reporting success. Fixed with `REPLACE_ON_RESTORE` (config replaced, records still additive). Then the five: (1) **photos are in the backup**, records via schema v27 and the image/document files in a folder beside the JSON, with a missing companion folder reported rather than passed over; (2) **automatic backups run**, reading the `backup_enabled`/`backup_frequency` columns that had been in the schema since v1 with nothing reading them — bounded retention, a missed window runs at the next opportunity, failures shown not logged; (3) ~~**the Telegram chat TURN is routed** through the renderer so it uses the configured provider instead of always the local 4B, with `routedChat.ts` replacing five hand-written copies of the same fallback~~ — **CORRECTED v3.79.15: this never described Telegram.** Telegram chat **generation** runs on the Notebook API **local inference backend**; Telegram **action blocks** run through `execute_via_renderer(..., "telegram")` → the shared deterministic `toolExecutor`. Telegram chat **text** does not use `routedChat` / `checkTurnClaim` (`routedChat.ts` is dormant), and runtime claim-boundary alignment is deferred to Stage 4. See `docs/ATLAS_3_79_15_ADVERSARIAL_REVIEW.md`; (4) **Contacts got a project tab**, the last register you had to leave a project to see, plus a matrix guard that requires every register to be observed by the loop or carry a written reason why not; (5) **no user record lives only in the browser** — schema v28 `app_state` plus `durableState.ts`, with a guard that every localStorage key is a known preference or a known cache. Unit suite 790→840, Rust 52→61. See `BUILD_STATUS.md` → v3.32.0–3.33.0.

> **v3.32.0 (2026-08-28) — Pre-production sweep: fourteen defects fixed across ten phases.** Run before real use, with all four gates already green — which was the point: every guard here was written *after* an incident, so the suite encodes history, not coverage. (1) **The backup did not contain the app** — "Export a full backup" saved seven collections and omitted every register; coverage is now derived from `sqlite_master` so a new table is included the day it is created, and restore is additive, idempotent and crash-safe. (2) **Icelandic text was cut at byte offsets** in eight places, two on paths every Telegram message and model reply crossed; a panic there poisons the mutex it holds, so one bad character could take the database handle down for a session. New `text.rs`. (3) **There were two assistants** — Telegram ran a separate Rust executor that trusted `args.id`, knew none of the nine registers and could narrate a refusal as success. It now runs through the ONE `toolExecutor` via `renderer_bridge`. (4) **A failed migration marked itself applied** in fourteen blocks, so a transient error became permanent. (5) **Six registers advertised statuses they could not render** — the RFI register never writes `open`, yet five reads filtered on it and reported zero on every real project. Every enum now spreads its vocabulary, and an unrecognised status is refused rather than coerced. (6) **The restore drill, run against a copy of the live 40 MB database**, found 1,444 real rows rejected and reported as "already present", plus a live table (`meeting_intelligence`) that no migration created — schema **v26**. (7) Routing unified across 13 sites; loop orderings guarded; four UI defects including two CSV exports that corrupted every Icelandic character and a Catch-Up button that cleared its queue whether or not anything was created. Unit suite 693→790, Rust 35→52, native e2e extended to prove five register statuses render in WebView2. See `BUILD_STATUS.md` → v3.31.0–3.32.0.

> **v3.19.0–3.23.0 (2026-08-25) — Atlas identity rework, real document output, and three silent-write bugs.** (1) **One identity.** The app had ~30 independent `You are …` prompts and only five said "Atlas"; "who are you" never reached a model at all. Rebuilt as layered directives (`src/renderer/directives/`) assembled by `lib/atlasPrompt.ts` — identity for every surface including the autonomous loop and the Rust Telegram endpoint (via `include_str!`), standards for anything that writes records, behaviour for chat only. Static-first ordering so llama.cpp reuses the KV cache. Agents, playbooks, services and the tool follow-up all compose from it; ten Icelandic personas were caught in a second sweep. (2) **Local chat was sending `"..."`** — the directive (13.5 KB) exceeded the 8000-char budget, `remaining` went negative, and `substring(0, negative)` erased every local user message. Fixed in `lib/promptBudget.ts`; the question always survives and an oversized directive logs loudly. (3) **Tool catalogue generated** from `toolSchemas.ts` (`lib/toolCatalog.ts`) — the hand-written prose copies had drifted, leaving coordination/procurement/contacts unreachable on local. (4) **Real files** — `create_document` produces genuine PDF/DOCX/XLSX from Markdown into a notebook library folder (`{app_data_dir}/library/{kbId}/`) and files the Markdown as a searchable source; the working generator had been tree-shaken out of every production build, and the Rust "PDF" export was writing HTML. (5) **Templates** consolidated into `lib/notebookTemplates.ts` behind a shared grounding frame; two had explicitly instructed the model to invent a drawings register / programme. Nine register templates added (RFI log, change orders, transmittals, submittals, bid comparison, interface matrix, site inspection, handover index, drawings register). (6) **"Set up from documents" now works** — it created nothing and dropped you on an unlinked notebook whose Scaffold button could never render. (7) **The Ölgerðin incident** — 16 `update_task` calls all wrote to one row because the resolver fell back to "most recently updated", which each write made true again; `lib/targetResolution.ts` now resolves positively or refuses, and `title` is a rename, never a selector. (8) **Uploaded images produced 0 KB documents** — the ingest worker never wrote its vision result back to the notebook document, and its cloud-vision fallback read an env var while real keys live in SQLite, so every image went to local CPU vision regardless of provider. Both fixed; Gemini vision added. Frontend suite 273→362. See `BUILD_STATUS.md` → v3.19.0–3.23.0.

> **v3.17.6 (2026-07-07) — Atlas reliability fixes + AOG→ZeroClaw cockpit + hybrid loop engine.** From live-daemon evidence: (1) **Alert reliability** — new `hasExcessiveRepetition()` in `alertQuality.ts` blocks grammatically-complete looping word-salad the old gate missed; dedup window now persists to localStorage (no re-spam across restarts). (2) **Action log truth** — `executionLayer` was recording error-returning tool calls as `success`; now classifies real success/failure. (3) **Malformed tool calls** — qwen3:4b copied the prompt placeholder `{"key":"value"}` literally; fixed placeholders + `normalizeToolArgs()` unwrap + alt id keys on `update_risk`/`update_change_order`. (4) **AOG page → real ZeroClaw cockpit (Option A)** — Rust auto-pairing proxy (`zeroclaw_gateway_chat/health`) to the ZeroClaw gateway `:42617/webhook` (self-pairs via localhost `admin/paircode/new`→`pair`; config `paired_tokens` are hashes); honest "Machine Operator" copy, false Outlook/notebook claims removed, arm/confirm gate; **verified live** (paircode→pair→webhook→pong). (5) **Hybrid loop engine** — `autonomousAgentEngine:'local'` now escalates a cycle to cloud when urgency ≥ `autonomousCloudUrgencyThreshold` (default 10, Settings-configurable, store v21) via `autonomousUsesCloudForUrgency()`. (6) Nav: Submittals→More, Emails→primary. See `BUILD_STATUS.md` → v3.17.6.

> **v3.17.5 (2026-07-07) — Live-app verification + `GUNNARS_DB_PATH` at boot.** Verified the app end-to-end on a real boot: `/health` database-healthy + Ollama reachable, `/v1/dashboard` serving, and the full migration chain v1→v24 running clean on a fresh DB. Added a Rust integration test that drives the real `coordination_*` command fns against on-disk SQLite (round-trip incl. readiness-upsert idempotency + gate-delete-detach — PASS). Fixed `main.rs` to honor `GUNNARS_DB_PATH` at boot (was reconnect-only), enabling isolated testing; default unchanged. See `BUILD_STATUS.md` → v3.17.5.

> **v3.17.4 (2026-07-07) — Full-app audit.** Systematic whole-app sweep found no production defects — verified `tsc` 0 · `cargo check` 0 · tool invariant (advertised⊆gate⊆impl) · IPC boundary (all 205 invoke channels resolve, 0 dead calls) · handler registration · nav↔route · no WebView2 anti-patterns. Fixed 14 **stale unit tests** that were failing against correct code (playbook store `Map`→`Record` refactor; catchup local budget `4000`→`8000`). Suite now 261/261 green; no production source changed. See `BUILD_STATUS.md` → v3.17.4.

> **v3.17.0–3.17.3 (2026-07-06/07) — NEW Design Coordination (Samræming) register — keep multi-discipline design teams in sync (schema v23 + v24).** A native, Atlas-driven register that tracks **cross-discipline handoffs** (a managed dependency like "Burður → Lagnir: göt í plötum before the Verkhönnun gate") hung off **Verkís phase gates**, so no discipline is blindsided by another's progress. **Standup-driven — deliberately NO ACC/Autodesk API.** Four phases: **v3.17.0 (A)** foundation — schema v23 (`coordination_milestones` + `coordination_interfaces`, soft discipline links + denormalized labels), 10 Rust CRUD commands + ts-rs bindings, `ipc.coordination` facade, `lib/coordination/` RAG engine (`trafficLight.ts`, `canCloseGate` soft + per-project strict toggle) + Verkís gate/húsbygging seed templates, `/coordination` page + Samræming project tab + nav + A3 markup print/CSV. **v3.17.1 (B)** Atlas ownership — `coordinationSummary` (blocked/overdue ×4, gate-at-risk ×3 urgency), planning COORDINATION section, 4 tools (`list_coordination`/`update_interface`/`create_interface`/`create_coordination_milestone` [approval-gated]), chains (blocked→Risk, overdue→Task), `'coordination'` reactive type, dashboard pill; Telegram escalation via the v3.16.5 gate. **v3.17.2 (C)** readiness — schema v24 `coordination_readiness` (per-discipline per-gate self-report, idempotent daily upsert), **discipline×gate readiness heatmap**, morning-brief line. **v3.17.3 (D)** deep sync + docs — standup **meeting action-item → interface** suggestions (`suggestInterfacesFromMeetings` + panel + planning hint), full docs sweep. 40 coordination unit tests. Plan: `plans/design-coordination-implementation-plan.md`. See `BUILD_STATUS.md` → v3.17.x.

> **v3.16.5 (2026-07-06) — Atlas Telegram alerts: quality gate + de-dup.** Atlas was pushing garbled, half-finished Telegram messages ("…fyrir aðrar breytingar til a") and re-sending the identical junk every observe loop, because `send_telegram_message` let the small local model author freeform alert text with no validation and there was no outbound de-dup. New `lib/autonomousAgent/alertQuality.ts`: `validateAlertMessage` (rejects empty / <25 chars / <5 words / truncated-on-a-dangling-connective — the exact bug signature), `composeAlert` (prepends `⚠️ Atlas alert — <project>`), `isDuplicateAlert`/`rememberAlert` (6h session dedup, exact + Jaccard≥0.85). Wired into the tool handler (blocks + returns corrective feedback to the model); planning prompt tightened. 11 unit tests incl. the real bug string. See `BUILD_STATUS.md` → v3.16.5.

> **v3.16.4 (2026-07-03) — CORS scoped to local origins + audit sweep.** Tightened the v3.16.3 CORS: `AllowOrigin::any()` (which also exposed the unauthenticated local endpoints like `/v1/dashboard`, `/v1/tasks` to any website the user visits) → an `AllowOrigin::predicate` that permits only local origins (`tauri.localhost` / `localhost` / `127.0.0.1` / `*.localhost`). The AOG page and dev keep working; internet origins are blocked. Full re-audit verified the plumbing healthy (IPC boundary, tool invariant, field-names, AI routing/health, nav invariant). Also fixed lingering stale `qwen3.5:9b` model references (main model is `qwen3:4b`): a wrong "ollama pull" help message (local text runs on llama-server :8080, not Ollama), a dead chat display-label (chat showed the raw model id), and `tokenManager` context/output limits (live via `contextCompressor`) that fell back to a 4096 budget instead of the real 16384 window. See `BUILD_STATUS.md` → v3.16.4.

> **v3.16.3 (2026-07-03) — AOG page: CORS unblock + reliable health badge.** The AOG "Master Conductor" chat page (`/aog`) showed a permanent **Offline** badge even when the GunnarsNotebook API (`127.0.0.1:9001`, served by `api_server.rs` inside the app) was up. Root cause: the API sent **no CORS headers**, so the page's browser `fetch` to `/health` (and its chat POST) was blocked — Settings showed "Online" only because it checks via the Rust backend (not subject to CORS). Fixes: (1) added a `tower-http` `CorsLayer` (`AllowOrigin::any()` + GET/POST/OPTIONS, applied as the outermost layer so preflight is answered before auth) — safe because the server binds `127.0.0.1` only; (2) the badge now checks via the Tauri IPC path `api:healthCheck` (bypasses CORS, matches Settings; the command correctly errors when the server is down so it can't be falsely green), with a browser-fetch fallback, a 15s periodic re-check, and a click-to-refresh spinner; (3) corrected the stale "Gemini 2.5 Flash-Lite" footer → "Powered by local AI" (the AOG endpoint routes through local qwen3:4b). Note: **AOG online requires the GunnarsNotebook app to be running** — ZeroClaw (`Start AOG.vbs`) is a separate *consumer* of the 9001 API, not its provider. See `BUILD_STATUS.md` → v3.16.3.

> **v3.16.2 (2026-07-03) — Deep audit: Atlas change-order blindness + nav drift fixed.** A full architecture pass found the plumbing healthy (IPC boundary: 264 cmds, 0 dead calls; tool invariant advertised⊆gate⊆impl holds; field-name bug class still 0; schema consistent at v22) and surfaced two real "missed connection" bugs. (1) **Atlas now sees Change Orders / Tilkynningar.** The autonomous loop REACTED to `change_order` events and COULD create COs but never OBSERVED existing ones — a submitted variation worth millions sitting unapproved was invisible. Added `changeOrderSummary` to the observation (pending/stale/pendingCostImpact via `co:list`), factored stale-pending into urgency (×2) + health (−2, cap −8), injected a CHANGE ORDERS section into the planning prompt (chase client sign-off, don't dup), and added a 💰 stale-CO line to the morning brief. Plus a **CO detail chain rule**: a CO/Tilkynning pending a client decision >14d suggests a dated "chase client for sign-off" follow-up task (`ChainSuggestionBanner`). (2) **Navigation drift fixed — built pages were unreachable.** The desktop `Header` and mobile `Layout` had two hand-maintained nav arrays that had drifted: desktop was missing Submittals/Automations/Activity/Memory/AOG, mobile was missing Procurement/Contacts. Extracted a single source of truth — `components/layout/navItems.ts` (`NAV_ITEMS`) imported by both — so nothing can go unreachable again; the dense desktop rail now tucks long-tail tools into a "More" dropdown (primary registers inline, Settings pinned). (3) Cosmetic: stale `gemini-2.5` docstring in `models.ts` corrected to 3.1. See `BUILD_STATUS.md` → v3.16.2.

> **v3.16.1 (2026-07-03) — Tilkynning: editable status + Word (.docx) export.** (1) **Status is now editable for Tilkynningar** — the dialog previously hardcoded `status='submitted'` and Edit opened the Tilkynning form (which had no status field), so every Tilkynning was stuck on "Submitted". Added a Staða select (6 statuses) plumbed via a new `initialStatus` prop from `ChangeOrderRegister`; status stays in the authoritative `change_orders.status` column. (2) **Word export** — new `ChangeNotificationDocx.ts`: a fully editable, self-calculating Word document matching the print/PDF, a browser port (JSZip) of the proven `Format M-Hús` OOXML generator — real Word tables, real formula fields (`=B*C` line costs, bookmarked `=SUM(ABOVE)`, dynamic VAT/total that survive row edits), `updateFields`, repeating header, embedded Verkís logo (text-wordmark fallback), is-IS. "Word" button in the dialog footer + a per-row download icon. `jszip` promoted to a direct dependency. See `BUILD_STATUS.md` → v3.16.1.

> **v3.16.0 (2026-06-19) — Mode-adaptive AI settings + deep-audit fixes + dead-code removal.** (1) **Adaptive settings:** changing AI provider or Atlas loop engine now auto-tunes performance + rate limits to the mode — local chat = lean output budgets, cloud = spacious (faster/bigger/smarter, needs the room); local loop (free) = 4/hr·100/day, cloud loop (paid) = 2/hr·30/day. Dashboard Atlas panel shows a colour-coded urgency word + "scan every Xmin" so the auto-speedup-under-load is legible (was the confusing bare "checks every 180min"). (2) **4 silent bugs fixed:** `scaffold_list_sessions` required-arg made the dashboard "sessions awaiting review" + AI scaffold-context permanently empty (→`Option<String>`); `isValidToolName` rejected 10 advertised+implemented tools (`folder_*`/`autonomous_*`) so Atlas calls silently no-op'd (→added, invariant advertised⊆gate⊆impl now holds); session-action counter inflated on blocked/pending actions (→count moved to the real-execution path); `localContextChars` had 4 conflicting defaults so the documented 8000 was unsettable (→unified, slider 2000–8000). (3) **Dead code:** deleted `aiTools.ts` (~1,520 lines, zero importers — `toolSchemas.ts` is the live catalog) + 2 vestigial tool-gate entries. Audit also verified clean: 0 lost IPC connections (199 invokes), balanced event listeners, all settings wired. See `BUILD_STATUS.md` → v3.16.0.

> **v3.15.1 (2026-06-18) — Atlas loop engine split + Ollama Cloud removed + Telegram overdue fix.** (1) **Atlas can run free on local:** new `autonomousAgentEngine` setting (`local`/`cloud`/`inherit`, default **local**) decouples the autonomous observe→plan loop's engine from the chat provider — the frequent background loop runs on local qwen3:4b (no cloud-quota burn) while interactive chat/notebook keep using the configured cloud provider. Single lever `autonomousUsesCloud()` (planningLayer + loop ollama-busy guard); `cloud` auto-falls back to local. Settings → Autonomous Agent → "Background loop engine". The loop is a decide-and-route task (IDs spoon-fed inline, strict JSON, approval-gated content) → well within qwen3:4b. (2) **Ollama Cloud removed** as a cloud provider (dropdown option, `OllamaAdapter`, `ollamaCloudModel`, `ollama_cloud_stream_chat` Rust command + handler, agentController/Settings routing) — it timed out through llama-server and required manual model install/upkeep. cloudProvider = OpenRouter / Gemini Direct / custom OpenAI-compatible; store migration **v20** maps any saved `ollama`→`openrouter`. The fully-local stack (`aiProvider='ollama'`) is unrelated and untouched. (3) **Telegram fix:** `/catchup` + `/status` compared millisecond `due_date` against a seconds clock → overdue/upcoming were always 0 and day-counts garbage; fixed to ms throughout. (4) Settings save-path stale Gemini 2.x fallback aligned to 3.x. See `BUILD_STATUS.md` → v3.15.1.

> **v3.15.0 (2026-06-18) — Cloud model fix + Telegram read path + honest AI status.** (1) **Cloud restored:** OpenRouter (and Google direct) retired Gemini 2.5 → the saved `gemini-2.5-flash-lite` was a dead id; defaults moved to `gemini-3.1-flash-lite` with an auto-heal migration in `cloudProviderFactory` + `api_server` (frontend + Telegram cloud path). Confirmed NOT caused by the procurement work (no AI/CSP code touched). (2) **Telegram read path:** `/status <project>`, `/projects`, and natural-language status detection now return real DB-read content instead of dumping a synthesized note; capture confirmations echo created titles. (3) **Honest status:** the header cloud dot now uses the real model test (`runCloudModelTest`) instead of a key-only ping, so it matches the Settings panel (dead model = RED in both). See `BUILD_STATUS.md` → v3.15.0.

> **v3.14.0 (2026-06-18) — New Procurement (Útboð) register — tendering / bid management (schema v22).** Reshaped the standalone **ProcureTrack** app (a .NET/SQL-Server multi-user tender tracker) into a native, single-user, Atlas-driven GN register. Two new proper tables — `procurement_packages` (tender work package, FK→projects) + `procurement_bidders` (invited companies) — with nested detail (per-bidder milestones, queries Q1…Qn, clarifications, package addenda) in a `data` JSON column. The .NET API + multi-user workspace-JSON sync were **discarded**; only the domain model + tested **traffic-light risk engine** were kept and ported to `lib/procurement/` (red/yellow/green computed at read time from bid validity / close dates / award status, never stored). Two-level register UI at `/procurement` + per-project tab; a package **detail view** (addenda + per-bidder query/clarification tracking + Contacts linking). **Atlas-driven**: observation `procurementSummary` (expired bid ×5 / expiring ≤14d ×3 / overdue query ×2 urgency → Telegram), planning-prompt PROCUREMENT section, tools `create_procurement_package` (approval-gated) / `add_bidder` / `update_bidder` / `list_procurement`, chain rules (bid-expiry→Risk, award→contract Task) via `ChainSuggestionBanner`, dashboard summary pill. See `BUILD_STATUS.md` → v3.14.0.

> **v3.13.2 (2026-06-15) — Roadmap Phase 3 COMPLETE: `meeting_minutes` migrated to a proper table (schema v21).** Meeting minutes (Verkís FS-013-05 Fundargerð) moved off `notes.metadata.subtype='meeting_minutes'` into a dedicated `meeting_minutes` table — the full nested `MeetingMinutesData` lives in a `data` JSON column, scalar fields flattened for queryability. All consumers (Calendar, CalendarIntelPanel, MeetingIntelligence, MeetingMinutesDialog, Atlas observationLayer) migrated to `ipc.meetingMinutes.*`; the observationLayer's dead meeting-action-item code (wrong `meta.type`/`meta.actionItems`) was fixed. Tilkynning is already in a proper table (`change_orders`) so needs no migration — **Phase 3 is complete**. See `BUILD_STATUS.md` → v3.13.2.

> **v3.13.1 (2026-06-15) — Roadmap Phase 3 (notes→tables): `atlas_memory` migrated to a proper table (schema v20).** Atlas memories now live in a dedicated `atlas_memory` table instead of `notes.metadata.type='atlas_memory'`. Idempotent boot backfill from pre-v20 notes (additive — source notes retained, still filtered out of the notes board). `atlas_memory_*` commands re-assemble the flattened DB columns into the original nested `metadata` shape; `atlasMemory.ts` migrated off `note:*` and now derives its types from the ts-rs `AtlasMemory`/`AtlasMemoryMeta` wire types. Migration SQL extracted to a const + unit-tested. See `BUILD_STATUS.md` → v3.13.1.

> **v3.13.0 (2026-06-14) — Roadmap Phase 3 (notes→tables): `email_intel` migrated to a proper table (schema v19).** Email-intel records moved off `notes.metadata.type='email_intel'` into a dedicated `email_intel` table with idempotent boot backfill; email components migrated to `ipc.emailIntel.*`. Git repo initialised as the safety baseline. See `BUILD_STATUS.md` → v3.13.0.

> **v3.12.7 (2026-06-12) — Roadmap Phase 2 (typed Rust↔TS boundary via ts-rs).** Added a `npm run gen:bindings` codegen pipeline; generated **34 TS types** from the Rust structs into `src/renderer/lib/bindings/`. The **registers domain** (RFI/CO/Risk/Submittal/Transmittal/Contact) AND the **core shared entities** (`Project, Task, Note, CalendarEvent, KnowledgeBase, KnowledgeBaseDocument, TimeEntry` in `shared/types`) now derive their frontend types from those wire types — so a Rust field rename/retype now fails frontend compilation. Reconciling these also fixed a long-standing `Date`-vs-`number` timestamp type-lie (and a latent Calendar recurrence bug). Chose ts-rs (stable) over tauri-specta (RC/risky for the shipping build). See `BUILD_STATUS.md` → v3.12.7.

> **v3.12.6 (2026-06-12) — Gantt month-mode fix + architecture roadmap Phase 0 & 1.** Fixed the Gantt month-view grid/bar 7× mismatch. **Phase 0 (hygiene):** `vendor-docs` bundle chunk, root decluttered (scripts→`scripts/archive/`, logs→`logs/`, dated reports→`docs/archive/`). **Phase 1:** split the 13.9k-line `commands.rs` monolith into `commands/` with 8 cohesive domain modules (all 193 commands preserved, `cargo check` green). Roadmap next: Phase 2 typed Rust↔TS boundary (tauri-specta), Phase 3 notes→tables, Phase 4 agent-boundary cleanup. See `BUILD_STATUS.md` → v3.12.6.
>
> **v3.12.5 (2026-06-12) — Deep-dive audit + IPC hardening.** Fixed a class of silent IPC arg-shape failures; added the typed IPC facade (`lib/ipc.ts`); revived the dormant `task:status_changed` agents; made `agentContext` types truthful; tree-shook the dev mock out of production.

---

## Overview

Gunnars Notebook is a Tauri v2 desktop app (React/TypeScript frontend + Rust backend) for project management, AI-assisted workflows, and document intelligence. It targets Verkís hf. engineering project workflows and is optimized for Icelandic-language content.

**AI Mode:** Cloud-primary (`gemini-3.1-flash-lite` via OpenRouter). Local fallback via llama.cpp (**Qwen3.5-4B Q4_K_M**; app id `qwen3.5:4b`). The Atlas autonomous loop exists but proactive monitoring is **off by default** (v3.79.33 fail-closed); Playbooks are quarantined.

---

## Feature Matrix (Current — 3.33.0)

### Project Management

| Feature | Status | Notes |
|---------|--------|-------|
| Projects CRUD | ✅ | Name, type, status, budget, color, start/end dates, project number |
| Project Number field | ✅ | `project_nr` in schema v15; auto-populates Tilkynning + Meeting Minutes |
| Tasks CRUD | ✅ | Priority, status, due date, Kanban. **v3.12.4:** `assignee` field in EditTaskDialog (was missing despite Rust accepting it). `emitDataChanged` now fires on every task edit (was missing — Atlas + all listeners now notified). |
| Task bulk operations | ✅ | Multi-select + bulk delete |
| RFI Log | ✅ | SQLite table, 21 columns, CSV export, print. Mutex deadlock fix in `rfi_update` (`drop(guard)` before final `rfi_get`). |
| Change Order Register | ✅ | Full CRUD, CSV export, print register |
| Tilkynning um breytingu | ✅ | Verkís A4 form, AI extraction, IS/EN toggle, Kostnaðarlína, save+print, edit mode with project badge |
| Transmittal Register | ✅ | **Schema v18 proper table** (migrated from notes on boot). Drawing register, CSV/print. Full CRUD via `transmittal:create/list/get/update/delete` IPC. All consumer files (handoverService, HandoverView, reportGeneratorService, PmBriefingWidget, api_server ZeroClaw endpoint) updated to use proper table. |
| Risk Register | ✅ | Likelihood×impact matrix, CSV/print, emitDataChanged wired |
| Submittal Register | ✅ | Full CRUD, status tracking, overdue highlight, CSV/print. Standalone `/submittals` route + Submittals tab in project detail. |
| Procurement (Útboð) Register | ✅ | **v3.14.0 — schema v22.** Tender/bid tracker reshaped from ProcureTrack. Two-level (`procurement_packages`→`procurement_bidders`) with **live traffic-light risk** (bid validity / close dates / award, computed in `lib/procurement/`). `/procurement` route + per-project tab; package detail view with addenda + per-bidder queries (Q1…Qn) / clarifications + Contacts linking; CSV/print. Atlas-driven (bid-validity urgency → Telegram, approval-gated `create_procurement_package`, chain rules bid-expiry→Risk / award→Task). |
| Email Intelligence | ✅ | Paste→analyze→action pipeline. Manual date picker. Multi-screenshot zone (cloud-native multimodal or local qwen3-vl describe). Action buttons show specific title. Past-date guard on task/event creation. Today's date injected into analysis prompt. |
| Notes — Dismiss | ✅ | Hover any note card (board or list view) → **Done** button dismisses it from the active view. "N dismissed · Show/Hide" toggle in filter bar. Dismissed notes can be restored. Persisted as `metadata.dismissed = true`. |
| Handover View | ✅ | Full project snapshot, PDF export |
| Tímayfirlit (Hours Tracker) | ✅ | 3-tab: Verkhlutar (EVM), Samningsáætlun (plan grid, double-click edit), Framvinda (charts). BC import via AI paste, CSV export, print. Schema v14 |
| Meeting Minutes (Fundargerð) | ✅ | Verkís FS-013-05 format. Always opens on 3-option choose screen. Auto-detects Icelandic/English. Prefill carries through all paths. v3.11.12: analysis routes through BackendRouter (was wrong Ollama port); `initializedRef` prevents mid-session paste wipe. v3.11.13: task creation is explicit per-item (`→ Task` button), never automatic on save. v3.11.14: per-item `content` field captures full bullet detail. v3.11.15: maxTokens 8192 + 120s timeout for large meetings. |
| Gantt Chart | ✅ | Drag-to-reschedule, milestones, baseline |
| Meeting Intelligence | ✅ | AI analysis, action item extraction, export minutes |
| Project Brief (command center) | ✅ | Redesigned v3.11.11: live Attention Panel (ranked action items from registers, click→tab), Register Health Strip (6 clickable tiles), Timeline bar, collapsible AI Brief. AI Refresh synthesizes overview from live tasks+notes (v3.11.10). |
| Project cards (status snapshot) | ✅ | v3.11.16: task progress bar (done/total), health score pill, overdue count badge, project number. |
| Project Templates | ✅ | 5 bilingual construction templates |
| Scaffold System | ✅ | Multi-doc extraction → review → apply. Now populates RFI, Risk, Submittal registers + tasks/events/notes. Icelandic-aware. |
| Notes Board View | ✅ | Atlas relevance scoring, masonry layout, project/date filters, view toggle |
| Tasks Intel Panel | ✅ | Right panel with Focus Now, related RFIs/risks/notes, status quick-actions |
| Calendar Intelligence | ✅ | Today strip with health dots, Atlas pre-meeting brief, Fundargerð prompt, meeting minutes calendar dots |
| Register Chain Intelligence | ✅ | RFI→CO, Risk→Task, Email→RFI, CO→Budget, Photo→Risk/Task/Cost. Banner wired in all registers + PhotoDocumentation. Atlas planning includes chain hints. **v3.11.17:** RFI→CO prefill now includes `costImpact` as real number, spec ref, date raised/answered, full question+response, raised_by, submitted_to. `create_note` dedup added to ChainSuggestionBanner. |
| Health Trend Sparkline | ✅ | Schema v16 `project_health_history`, recorded every Atlas cycle. 30-day SVG sparkline + trend direction icon on dashboard ProjectHealthCard. |
| Contact Registry | ✅ | Schema v17 `project_contacts`. `/contacts` route, Users icon in nav. Auto-extract from RFI/CO/Submittal `sent_to`/`raised_by` fields. Searchable via Ctrl+K. Atlas `list_contacts` tool. |
| Cross-page Context | ✅ | RFI detail shows linked tasks; CO detail shows source RFI card with full status; Risk detail shows mitigation tasks. `RelatedItemsSection` component. |
| Photo Documentation | ✅ | Upload/categorize site photos; mode-aware AI analysis (construction/general/document/receipt) — cloud-native vision in cloud mode, qwen3-vl local. Chain: safety→Risk, quality→Task, receipt→Cost. Grid/Timeline views + site-visit report PDF. Atlas observes critical-safety/flagged photos. |

### AI & Atlas

| Feature | Status | Notes |
|---------|--------|-------|
| Atlas autonomous agent | ✅ | Global on/off on dashboard. Intervals: 3h (quiet) → 35min (critical). Failure toasts fire on all pages. Note dedup: max 1/project/24h hard-enforced + 7-day title dedup. Task dedup: hard-blocks. Date anchoring fixed. Icelandic projects → Atlas writes in Icelandic. **v3.11.17:** Self-trigger suppression (90s cooldown prevents Atlas re-observing its own changes). Multi-action fix (steps 2+ bypass inter-step rate limit — multi-action mode now actually executes both actions). 7-day health trend injected into planning prompt (trajectory reasoning). Portfolio overload detection (cross-project assignee aggregation). Meeting follow-up loop (last 14 days of meeting action items injected into planning). Edit-before-approve (inline arg editing on approval cards). Atlas reasoning shown in dashboard action strip. |
| Atlas morning brief | ✅ | Calendar-aware daily digest sent via Telegram. Fetches today's events; for each meeting's linked project shows overdue RFIs (with days count), critical risks, overdue tasks. Scans portfolio for RFIs >14d unanswered + critical risks with no mitigation. Sections: 📅 Today's Schedule / ⚠️ Priority Items / 📋 Atlas Yesterday. Fires once per day, deduped via localStorage. |
| Per-project mode toggle | ✅ | "Supervised" (asks approval) / "Autonomous" (acts freely) — shown in project header |
| Atlas chat (tool use) | ✅ | All PM register tools wired, hallucination fix |
| Atlas Memory Vault | ✅ | Extraction (25 decision keywords) + ranking + `/memory` UI. **v3.13.1:** backed by the `atlas_memory` table (schema v20), no longer notes-based. |
| Atlas Asks Questions | ✅ | Telegram push + in-app Yes/No UI |
| Note-spam guard | ✅ | Blocks repeated create_note; lists 5 specific alternatives |
| Budget overrun alerts | ✅ | >15% advisory Telegram; >25% mandatory Telegram with project name |
| Project Health Score | ✅ | 0-100 per project, dashboard widget |
| v3.12.3 legacy agent sweep | ✅ | **v3.12.3:** Full grep sweep of all background agents for snake_case field bugs. Fixed 5 live bugs: `insightAgent` (created_at→createdAt, due_date→dueDate — was reporting NaN task age, 0 overdue, 0 notes/week); `morningBriefAgent` (assignedTo→assignee — counted every task unassigned); `MeetingIntelligence` (task create payload used assignedTo, never saved assignee). Root cause: legacy `agentContext.ts` types declare wrong field names (assignedTo/created_at) vs real Tauri serialization (assignee/createdAt). All fixed with defensive `?? ` fallback reads. Final sweep: zero undefended snake_case field accesses remain in the renderer. |
| v3.12.1–3.12.3 audit fixes | ✅ | **v3.12.3:** Full code-review loop of the 4 new features. Fixed: WeeklyStatus markdown section regex (alternatives now in non-capturing group — English sections were rendering as blank `## Header`); `completedAt` used instead of `updatedAt` for "completed this week"; transmittal `subject`→`title`; Risk Narrative + Weekly Status + Kickoff Wizard now auto-detect IS/EN from app settings instead of hardcoding English; Kickoff Wizard deletes orphan project if AI generation fails after creation; project status `active`→`planning` for consistency; clipboard copy wrapped in try/catch; Capacity nav added to Header.tsx (desktop nav lives in Header, not Layout). |
| Atlas Risk Narrative | ✅ | **v3.12.00:** "Risk Assessment" collapsible card in every project header. Atlas reads live tasks/RFIs/risks/transmittals/COs and writes one chain-reasoning paragraph connecting how issues compound. Colour-coded risk level badge (low/medium/high/critical). Refresh on demand. IS/EN language-aware via `language` prop. `atlasRiskNarrativeService.ts` + `ProjectRiskNarrative.tsx`. |
| Weekly Client Status Report | ✅ | **v3.12.00:** "Status Update" button in every project header (next to Hand-Over). Reads last 7 days of activity. Atlas generates structured report: Summary → Progress this week → In Progress → Decisions Needed → Coming Next. IS/EN toggle, Copy-to-clipboard, Print (A4, iframe pattern). `weeklyStatusService.ts` + `WeeklyStatusDialog.tsx`. |
| Team Capacity Heat Map | ✅ | **v3.12.00:** New `/capacity` page + sidebar nav entry ("Capacity"). 8-week forward-looking grid: rows = team members (from `task.assignee` across all active projects), columns = weeks. Cell color: green (1–2 tasks), amber (3–4), red (5+). Click cell → popover. **v3.12.4:** Clicking a task in the popover opens EditTaskDialog directly (was navigating to project page) — user assigns the task from the Assignee field right there. Project-link icon button still navigates to project. Assignee name (or "Unassigned") shown in popover subtitle. Grid reloads after save so re-assigned tasks move to the correct row. |
| New Project with AI (Kickoff Wizard) | ✅ | **v3.12.00:** "New Project with AI" button on the Projects page. Two-mode dialog: (A) From Documents → redirects to CatchUp/Scaffold (existing path), (B) From Description → collects project name/type/description/deadline/team members/language → Atlas generates phased structure → creates project → opens ScaffoldReviewModal for review + apply (reuses existing review pipeline). `kickoffWizardService.ts` + `NewProjectWithAI.tsx`. `ScaffoldReviewModal` enhanced with optional `sourceLabel` prop. |
| Atlas Memory spam fix | ✅ | **v3.11.24:** `extractMemory` completely rewritten with 4-layer spam prevention: (1) TOOL GATE — only `create_*` + `send_telegram_message` extract memories; `update_task`, list tools, `whats_next` are all excluded; (2) KEYWORD GATE — reasoning must contain past-tense completion words ("created", "submitted", "escalated" …) not situational words ("urgent", "overdue") which matched every cycle; (3) DEDUP GATE — session-level title fingerprint cache (seeded from SQLite on first extraction) + Jaccard word-overlap check (≥ 0.5 skips) against all memories from last 7 days; (4) DAILY CAP — max 5 new atlas_memory notes per 24 hours across all projects. Root cause: `update_task` on the same overdue task fired every cycle, reasoning always matched old broad keywords, zero dedup → unbounded note spam. |
| Dashboard redesign | ✅ | **v3.11.23:** KPI stat cards moved above Atlas; Notes card → Open RFIs; RegisterSummaryRow (permanent RFI/CO/Risk/Submittal/Transmittal totals strip); AtlasBriefingCard+AtlasTodayCard merged into one reactive card (fixes yesterday-always-blank bug caused by useMemo+[]); "Needs Attention" projects sorted by health score worst-first with completion %, health label, open task count; TasksByPriority chart has semantic colors (slate/amber/orange/red); ProjectCompletion replaces line chart with horizontal stacked progress bars per project. |
| Cloud AI (Gemini) | ✅ | `gemini-3.1-flash-lite` default via OpenRouter (retired 2.x ids are auto-migrated) |
| Local AI (llama.cpp) | ✅ | **Qwen3.5-4B Q4_K_M** on llama-server :8080; 16,384 context, 8 threads, `--jinja`, `--reasoning off`, one parallel slot, `mmap`. Both streaming + non-streaming text route via BackendRouter. |
| Vision / OCR | ✅ | **qwen3-vl:4b-instruct** via Ollama :11434 for image understanding **and** scanned-PDF OCR. LightOnOCR is installed but the document OCR path does not call it (`performOCR` sends no image). Mode-aware in chat + photos: cloud-native vision in cloud mode, qwen3-vl local fallback. OCR limits: JPEG/DCTDecode pages only, max 20 images, 1024 px. See [`ATLAS_OFFLINE_CAPABILITY_AUDIT.md`](ATLAS_OFFLINE_CAPABILITY_AUDIT.md). |
| Chat image input | ✅ | Paste/attach images in AI Assistant (`visionInput.ts` pre-pass). Ephemeral (never persisted). Works across all 4 cloud providers + local + hybrid. |
| Embeddings / RAG | ✅ | nomic-embed-text (Ollama, always local — vector-dimension integrity), hybrid search (cosine+BM25+recency+freq) |
| TokenJuice compression | ✅ | Context compression before LLM injection |
| Language detection | ✅ | Icelandic/English auto-detect in CatchUp, Email, Tilkynning |
| CatchUp (daily brief) | ✅ | Image paste, cloud/local routing; local extracts up to 10 prioritized items (tasks+events+notes) |
| AOG chat interface | ✅ | Connects to GunnarsNotebook API at localhost:9001 |

### Infrastructure

| Feature | Status | Notes |
|---------|--------|-------|
| SQLite database | ✅ | Schema v16, WAL mode |
| Tauri IPC | ✅ | All commands registered, capabilities wired |
| Telegram bot | ✅ | Long-polling, text→NOTEBOOK, photo→analyze. **Two-way approval:** Atlas approval alerts include ✅ Approve / ❌ Reject inline keyboard buttons. App polls for callback results every 10s when approvals pending. |
| Internal API server | ✅ | axum at localhost:9001, OpenAI-compatible |
| Export (CSV) | ✅ | All registers: CO, RFI, Risk, Submittal, Transmittal, Tímayfirlit, Email (lean metadata only, v3.11.16). All show success toast. |
| Export (Print/PDF) | ✅ | All registers + Tilkynning A4 + Handover + Meeting Minutes A4 + Email Intelligence report (v3.11.16) + Tasks list view (v3.11.16). CO print packs cards without page gaps (v3.11.16). |
| Global Ctrl+K Search | ✅ | Projects, Tasks, RFIs, COs, Notes, Contacts |
| Recurring Events | ✅ | Daily/weekly/monthly/yearly with until date |
| Data backup/restore | ✅ | JSON export + import with INSERT OR IGNORE |
| Lazy route loading | ✅ | All 9 lazy routes show PageLoader spinner (no blank screen) |
| Local API integration | ✅ | POST /v1/tasks, /v1/notes, /v1/transmittals, /v1/email-register; UI refreshes via Tauri→browser event bridge |

---

## Storage Patterns

| Data Type | Storage | Discriminator |
|-----------|---------|---------------|
| Transmittals | **SQLite `transmittals` table (v18)** | Proper indexed table, migrated from notes on boot |
| Contacts | SQLite `project_contacts` table (v17, `is_internal` v29) | name, company, email, phone, role, projects JSON, is_internal |
| Team (roster) | Derived — `project_contacts.is_internal` + `task.assignee` name match | No table of its own; `/team` |
| Email Intel | **SQLite `email_intel` table (v19)** | Proper indexed table, migrated from notes on boot |
| Atlas Memory | **SQLite `atlas_memory` table (v20)** | Proper indexed table, migrated from notes on boot |
| Meeting Minutes | **SQLite `meeting_minutes` table (v21)** | Proper indexed table (full data in `data` JSON), migrated from notes on boot |
| Tilkynning | `change_orders.notes` JSON, `subtype:'tilkynning'` | JSON subtype |
| Site Photos | localStorage (metadata) + `photos/<projectId>/` on disk (files) | `listPhotos()` / `getStoredPhotos()` |
| Project Health History | SQLite `project_health_history` (v16) | one row per project per day |

---

## Database Schema (v28)

**Tables:** projects (+ `project_nr`), tasks, notes (+ metadata), events, settings, knowledge_bases, knowledge_base_documents, project_knowledge_bases, ai_contexts, ai_conversations, document_embeddings, time_entries, ref_trees, user_preferences, rfis, project_risks, project_submittals, change_orders, agent_action_log, agent_approvals, agent_feedback, agent_questions, workflow_rules, scaffold_sessions, project_templates, project_briefs, project_disciplines, discipline_monthly_plan, discipline_monthly_actuals, **project_contacts (v17), transmittals (v18), email_intel (v19), atlas_memory (v20), meeting_minutes (v21)**

**Schema version history:**
- v1–v5: Core tables + agent tables
- v6: `notes.metadata TEXT DEFAULT '{}'`
- v7: Multi-column ALTER TABLE idempotency fixes
- v8: `agent_feedback`
- v9: `project_risks` + `project_submittals`
- v10: `agent_questions`
- v11: `agent_action_log.reasoning`
- v12: `workflow_rules`
- v13: `document_embeddings.access_count` + `last_accessed`
- v14: `project_disciplines` + `discipline_monthly_plan` + `discipline_monthly_actuals`
- v15: `projects.project_nr TEXT NOT NULL DEFAULT ''`
- v16: `project_health_history` (id, project_id, recorded_date UNIQUE, health_score, urgency_score, overdue_tasks, overdue_rfis, created_at)
- v17: `project_contacts` (id, name, company, email, phone, role, notes, projects JSON, source, created_at, updated_at)
- v18: `transmittals` proper table + SQL migration from `notes WHERE metadata.type='transmittal'` on first boot
- v19: `email_intel` proper table + idempotent SQL backfill from `notes WHERE metadata.type='email_intel'` on boot (Phase 3). Migration SQL in `EMAIL_INTEL_V19_MIGRATION` const + unit-tested.
- v20: `atlas_memory` proper table + idempotent SQL backfill from `notes WHERE metadata.type='atlas_memory'` on boot (Phase 3). Migration SQL in `ATLAS_MEMORY_V20_MIGRATION` const + unit-tested.
- v21: `meeting_minutes` proper table + idempotent SQL backfill from `notes WHERE metadata.subtype='meeting_minutes'` on boot (Phase 3, final). Full `MeetingMinutesData` in `data` JSON; scalar fields flattened. Migration SQL in `MEETING_MINUTES_V21_MIGRATION` const + unit-tested.

---

## Atlas Loop Intervals (v3.7.3+)

| Urgency Score | Interval | Typical Cause |
|---|---|---|
| 0 — all healthy | 3 hours | No overdue items, no risks |
| < 5 — minor | 2 hours | A stalled task or two |
| < 10 — active | 1.5 hours | Real overdue work items |
| < 15 — elevated | 1 hour | Multiple overdue + risks |
| ≥ 15 — critical | 35 min | Overdue RFIs + critical risks stacking |

---

## AI Model Configuration

| Role | Model | Backend | Port |
|------|-------|---------|------|
| Primary text (cloud) | `google/gemini-3.1-flash-lite` (OpenRouter) / `gemini-3.1-flash-lite` (Gemini Direct) | OpenRouter / Google | — |
| Primary text (local) | `Qwen3.5-4B-Q4_K_M.gguf` — app id `qwen3.5:4b` | **llama.cpp / llama-server** | **8080** |
| Vision | `qwen3-vl:4b-instruct` | Ollama | 11434 |
| OCR (document pipeline) | **`qwen3-vl:4b-instruct`** — the ingest path hardcodes it | Ollama | 11434 |
| OCR (installed, not used by ingest) | `maternion/LightOnOCR-2:1b` | Ollama | 11434 |
| Embeddings | `nomic-embed-text:latest` | Ollama | 11434 |

**Backend split:** `AI_BACKEND="llamacpp"` (constants.rs). ALL local text — streaming (`ai_stream_chat`) AND non-streaming (`ai_text_chat_blocking`) — routes through `BackendRouter` to llama-server :8080. Ollama :11434 serves vision, embeddings and the legacy OCR tier; the document OCR path uses `qwen3-vl`. The "Local — Private" provider uses this split. Offline capability and the OCR/vision findings are recorded in [`ATLAS_OFFLINE_CAPABILITY_AUDIT.md`](ATLAS_OFFLINE_CAPABILITY_AUDIT.md).

**Routing:** `aiProvider === 'openrouter'` → cloud; `'ollama'` → local (llama.cpp text + Ollama vision/embed); `'hybrid'` → task-dependent

---

## Known Limitations & Deferred Work

| Area | Status |
|------|--------|
| App UI language | **Done (v3.36.0).** Full English/Icelandic UI-language toggle shipped. |
| Scaffold | Not extensively tested with real Icelandic PDF docs at scale — verify on real documents before relying on it |
| OCR ingest → cloud | Intentionally NOT done — bulk ingest uses local `qwen3-vl:4b-instruct` OCR (not LightOnOCR); cloud-grade vision is available on-demand via Photos document/receipt modes. JPEG-only/20-page/1024 px limits are recorded in [`ATLAS_OFFLINE_CAPABILITY_AUDIT.md`](ATLAS_OFFLINE_CAPABILITY_AUDIT.md). |
| Chat-tier vision path | `executeOllamaTask` vision/OCR tier still uses Ollama in cloud mode (minor; main image flows — chat paste, CatchUp, Photos — are mode-aware) |
| Local mode throughput | Inherent to CPU 4B inference; single-queue serialization is by design. See `docs/LOCAL_MODE_GUIDE.md` |
| Photo storage | **Records in SQLite `site_photos` (v27)**, files still on disk under `photos/<projectId>/` — only the raw images are outside the DB now, so they ride in the backup as a companion file folder. |
| Phase 3 notes→tables | **Complete.** transmittals (v18), email_intel (v19), atlas_memory (v20), meeting_minutes (v21) all migrated to proper tables. Tilkynning is intentionally NOT migrated: it already lives in the proper `change_orders` table (`subtype:'tilkynning'` inside the `notes` JSON column), not the shared notes register — it shares the unified Change Order register UI, so splitting it into a separate table would be a regression, not an improvement. The only residual smell is the opaque JSON blob in `change_orders.notes`, which Rust never deserializes (purely frontend-managed). |

---

## Build Verification (v3.12.4 — 2026-06-11)

| Check | Result |
|-------|--------|
| `npx tsc --noEmit` | ✅ 0 errors |
| Vite build | ✅ Clean |
| Rust release compile | ✅ Clean (1 pre-existing warning in api_server.rs:1818 — unused `meta` var, unrelated to all recent changes) |
| NSIS installer | ✅ packaged successfully |
| Schema migrations | ✅ v17 + v18 confirmed, v17 runs before v18, all idempotent |

---

## v3.79.34 - JARVIS Phase B (installed 2026-10-22; first launch PASS)

**Installed status:** v3.79.34 is the installed release. It was installed with the
accepted controlled current-user NSIS installation and launched once through the
existing Start Menu shortcut at 21:45 local. Schema stayed v42, every production
record count was unchanged, DeepSeek Direct remained configured, proactive
monitoring stayed OFF, Playbooks stayed quarantined, and no workflow was started.

**What it adds (implemented):**

- one supervised workflow engine (src/renderer/lib/jarvis/);
- deterministic planning: ordinary chat is direct and bypasses the planner; workflow
  plans are sequential or parallel, with validated dependencies, permitted tools,
  project scope, evidence requirements and hard budgets;
- up to three concurrent read-only cloud workers (DeepSeek Direct preferred,
  otherwise the configured cloud), each returning structured findings with
  supplied source ids and verbatim quotes;
- parent-only synthesis and action execution through the existing
  `toolExecutor`, mutation authority, write envelope, lifecycle gate and human
  approval;
- approval resolution is verified on the persisted publication before the step
  completes; rejection, cancellation, restart and duplicate callbacks are truthful
  and idempotent; boot and the minute heartbeat reconcile;
- durable runs in `app_state` with restart recovery, completed-work reuse and
  no automatic retry of an in-flight write;
- run-scoped Pause / Resume / Cancel, and cancellation removes a pending
  approval card;
- one progress surface in the Atlas side panel;
- start_jarvis_workflow tool and explicit chat markers;
- proposeJarvisWorkflow() as the only proactive integration point (a paused
  proposal that executes nothing).

**Verified at installation:** installation, first launch (21:45 local), schema v42
unchanged, every production record count unchanged, DeepSeek Direct configured,
proactive monitoring OFF, Playbooks quarantined, and no JARVIS run started.
**Not performed / not verified:** Git push, release publication outside the local
archive, live-database migration (none was needed), an actual provider invoice amount (tokens and
an estimated cost were measured live on 2026-10-23), a sequential control run, unattended JARVIS
document creation, and long-running real-provider behaviour. No provider benchmark was run at
first launch; the post-install 2026-10-23 acceptance is the live-provider evidence. Local commits
`ebf0c2d`, `9d42768`, `796d44e`, `192adce`, `940b1f7`, `ce8450d` exist; none was pushed. See
docs/ATLAS_JARVIS_PHASE_B.md section 11, the release report,
[`ATLAS_JARVIS_LIVE_DEEPSEEK_ACCEPTANCE.md`](ATLAS_JARVIS_LIVE_DEEPSEEK_ACCEPTANCE.md), and
[`release-archive/v3.79.34/ACCEPTANCE.md`](../release-archive/v3.79.34/ACCEPTANCE.md).

**Phase C / remaining roadmap (not implemented):** a proactive trigger that
calls `proposeJarvisWorkflow()` (a paused proposal only), broader action
composition, and optional run-history archival. No Phase C code exists in this
build. The read-only architecture audit and milestone plan are in
[`ATLAS_JARVIS_PHASE_C.md`](ATLAS_JARVIS_PHASE_C.md) — **M1+ PLANNED, not implemented**. The M0
safety hotfix (threshold bypass, every-Playbook-write durable approval, cancellation/restart
reconciliation) is **implemented and installed in v3.79.36, first-launch accepted**. The offline/local-AI audit, model/runtime assessment and benchmark
contract are in [`ATLAS_OFFLINE_CAPABILITY_AUDIT.md`](ATLAS_OFFLINE_CAPABILITY_AUDIT.md).

**Known limitations:** no proactive trigger wired; workers cloud-only; no
create-then-edit in one run; no workflow-level rollback; a resumed run re-runs an
interrupted synthesis; the run list is bounded at 20; approval resolution depends
on the persisted publication record, and if that record cannot be read (for
example the artifact was deleted) the run fails truthfully instead of completing.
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

## Offline JARVIS sixth-gate H1/H2/M1 fixes (development tree, 2026-10-24)

**Status: implemented and unit/Rust-tested in the development working tree.
Installed production remains v3.79.36. NOT installed, launched, native-accepted,
live-provider accepted or pushed. No independent review PASS is claimed.**

Fifth review verdict preserved:
[`ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL_5.md`](ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL_5.md).
Full record:
[`ATLAS_OFFLINE_JARVIS_SIXTH_GATE_REMEDIATION.md`](ATLAS_OFFLINE_JARVIS_SIXTH_GATE_REMEDIATION.md).

- **H1** — Notebook Extract Tasks now carries the SELECTED canonical project in
  the typed operation. The prompt no longer inserts a display name into a JSON
  `projectId`; a missing model id is bound to the selected id; another id or a
  display name is refused before execution. Controller context, trusted project
  scope, mutation authority, grants, envelope and both executor loops agree.
  Only `create_task` is possible.
- **H2** — Icelandic pasted content cannot authorise writes. `Frá:`, `Efni:`
  and the other listed labels are recognised after Unicode normalisation, and a
  workflow directive embedded after an analysis/summarization request is content.
  Real-controller regressions started no JARVIS run and wrote nothing.
- **M1** — restored runs are not visible until validation finishes. `JarvisEngine`
  has an explicit `unloaded`/`restoring`/`ready` phase; `get`/`list`/subscribers
  see nothing while restoring, and the UI shows a restoring notice. A verified
  attestation preserves a genuine completed run; a missing/rejected attestation
  fails it with synthesis withheld and no retry.
- **Ledger** — unchanged limitations: no cryptographic authentication, forgeable
  by a compromised renderer/database editor, `agent_log_clear` can remove
  attestations, and lost attestations fail conservatively. No tamper-proof claim,
  migration, DPAPI or credential operation.

Gates: `npx tsc --noEmit` 0 errors; renderer **7,447 passed / 22 skipped / 0
failed** (430 files passed, 15 skipped); Rust **571 passed / 0 failed / 10
ignored**; ESLint 0 errors; `lint:ps1` 19 clean; H1 9/9, H2 8/8, M1 4/4.
Native, live-provider and installer acceptance **NOT RUN**.

---

## Offline JARVIS final H2 write-authority hardening (development tree, 2026-10-24)

**Installed release remains v3.79.36. Not installed, launched, native-accepted,
live-provider accepted or pushed. No independent PASS is claimed.**

- **H2 (HIGH, remaining)** — a JARVIS write directive must now be the LEAD of the
  operator's authoritative instruction and must request a mutation.
  `jarvisWriteAuthority()` is the ONE decision shared by the controller, the tool
  authority and `JarvisEngine.start`. The five reproduced bypasses (`Sendandi:`,
  colon-less `Frá`, `**Frá:**`, greeting, `Gerðu samantekt`) produce zero workflow
  starts, zero action steps, zero create/task grants and zero task rows through
  the real controller and executor.
- **Boundary** — `instructionBoundary.ts` now recognizes the ordinary Icelandic
  headers in colon and colon-less forms, Markdown emphasis, Unicode/case/
  whitespace variants, and Icelandic/English analysis and greeting prefaces. It
  is a deterministic heuristic that fails closed for writes, not proof of intent.
- **H1 follow-up** — a typed `extract_tasks` operation takes precedence over an
  unrelated continuity proposal set and still creates tasks only in the selected
  canonical project.
- **M1 follow-up** — an unexpected restore exception clears and withholds every
  unverified run, records `getRestoreError()`, publishes an empty settled
  snapshot and retries no historical write.

Record: [`ATLAS_OFFLINE_JARVIS_H2_WRITE_AUTHORITY_FINAL.md`](ATLAS_OFFLINE_JARVIS_H2_WRITE_AUTHORITY_FINAL.md).
Gates: tsc 0; renderer **7,497 passed / 22 skipped / 0 failed** (433 files
passed, 15 skipped); Rust **571 passed / 0 failed / 10 ignored**; ESLint 0
errors on changed files; focused H2 46/46, H1 3/3, M1 1/1, existing JARVIS gate
suites 97/97, Phase B/offline/autonomy/Playbook batch 208/208. Native,
live-provider and installer acceptance **NOT RUN**.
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
