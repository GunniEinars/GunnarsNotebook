# V-10 - Implementation Readiness and Minimal Containment Plan

> **STATUS: READINESS AND PLAN ONLY - NOT AUTHORISED, NOT IMPLEMENTED.**
>
> This document inspects the live V-10 path at
> `404f418f8ed1e599300df372f5ed923af403be94` (schema 42), defines the smallest correct containment,
> and states the deterministic tests, acceptance procedure and rollback boundary a **separately
> authorised** correction would use.
>
> **No product source, test, migration, configuration, build, installer, database or production
> setting was read-modified or executed while preparing this document.** Every source claim below is
> a read at the baseline. Every runtime claim is **NOT VERIFIED**.
>
> **Related:** [`B3-V1-OWNER-SIGNOFF.md`](B3-V1-OWNER-SIGNOFF.md) (B3-O11 records V-10 containment as
> a required B3 activation gate).

---

## 1. The defect in one paragraph

`create_note` schedules `processMeetingNoteWithAI` **45-60 seconds after** a note is created, when
the note's content contains one of nine substrings. That deferred call reads the note through a local
model, then writes model-derived **decisions**, **action items** and **project counters** into
durable state (`app_state` via `writeDurable`, mirrored to localStorage) with **no human approval, no
evidence validation, no project lifecycle re-read, no cancellation token and no read-back**. The
deferred work also runs after the originating turn has ended, so nothing in the executor's gates can
see it.

It writes **records**, not proposals. It cannot create a `tasks` row, so it does not corrupt the B3
task pipeline - but it contradicts any surface that claims meeting decisions are report-only, and it
is a second writer of project records outside the one authority boundary.

---

## 2. Source trace

### 2.1 Every production caller

`processMeetingNoteWithAI` is defined in `src/renderer/lib/aiIntegration.ts:76-117`. A repository-wide
search finds exactly **one** production caller:

| Caller | Site | Reached from |
|---|---|---|
| `toolExecutor`, `case 'create_note'` | `toolExecutor.ts:5502-5507` inside a `setTimeout` | the one executor: interactive chat, CatchUp, scaffold sessions, Workflow Rules, the autonomous loop, and the Telegram/Rust bridge (all arrive at the same handler) |

`CreateProjectDialog.tsx:23,159` imports the **same module** but calls only `initializeProjectAI`,
which writes project metadata and a brief; it does not call the analysis function. `aiIntegration`'s
other exports (`getProjectStats`, `getProjectDecisionLog`, `getProjectActionList`, `createMeetingPack`,
`getAllTrackedProjects`, `updateActionItem`, ...) have **no production importer**.

`processMeetingNote` (the engine) is called only by `processMeetingNoteWithAI`.

### 2.2 The trigger and the delayed callback

`toolExecutor.ts:5472-5529` (quoted by behaviour, not repeated verbatim here):

1. **Gate - two conditions only** (`:5474`): the note has a `projectId` and non-empty `content`.
2. **Keyword gate** (`:5475-5487`): lower-cased content must contain at least one of
   `fundur`, `meeting`, `mötun`, `viðtök`, `atkvaði`, `decision`, `action`, `aðgerð`, `agenda`.
   This is a **substring** test, so it fires on ordinary prose (`"aðgerðir í gangi"`, any English
   sentence containing "action"/"decision"/"meeting"/"agenda"). `atkvaði` is not the standard
   Icelandic spelling (`atkvæði`), so that one keyword is unlikely to match real text at all.
3. **Delay** (`:5493`): `45000 + Math.random() * 15000` ms - 45-60 s, per note, with **no dedupe**.
   Every qualifying note schedules its own run; a scaffold or CatchUp batch schedules one per note.
4. **Timer** (`:5498`): a bare `setTimeout` with no stored handle, no cancellation token, no
   ownership and no project re-read.
5. **Call** (`:5502-5507`): `processMeetingNoteWithAI(content, projectId, today, noteId)` where
   `projectId` and `noteId` are the strings captured at note-creation time.
6. **Follow-on** (`:5508-5519`): on success it calls `updateBriefWithMeeting` a **second** time -
   `processMeetingNoteWithAI` already calls it internally (`aiIntegration.ts:111`), so a known
   project receives the brief update (and its model call) twice.
7. **Failure** (`:5520-5526`): `.catch` logs `console.warn` only. Nothing reaches the user, the log
   viewer, or any durable status.

### 2.3 The actual persistent write destination

The deferred call writes here (`aiIntegration.ts:91-112`):

| Step | Call | Effect |
|---|---|---|
| 1 | `projectStateManager.incrementMeetingCount(projectId)` (`:93`) | increments a persisted counter |
| 2 | `addDecision(...)` per extracted decision (`:97`) | tracker decision row |
| 3 | `projectStateManager.addDecision(...)` for the first decision (`:99`) | persisted counter |
| 4 | `decisionTracker.addAction(...)` per extracted action (`:104`) | tracker action row |
| 5 | `projectStateManager.addActionItem(...)` per action (`:107`) | persisted counter |
| 6 | `await updateBriefWithMeeting(...)` (`:111`) | in-memory brief mutation + a model call |
| 7 | `projectStateManager.updateLastProcessed(...)` (`:112`) | persisted timestamp |

Each tracker mutation ends in `decisionActionTracker.ts:444-456` ->
`writeDurable(DURABLE_KEYS.decisionsActions, ...)` (`durableState.ts:99-118`) ->
`localStorage.setItem` **and** `tauriAdapter.invoke('appState:set', ...)`
(`tauriAdapter.ts:332`; Rust `commands/operator.rs:774`).

Each project-state mutation ends in `projectStateManager.ts:298-310` ->
`writeDurable(DURABLE_KEYS.projectState, ...)` -> the same `app_state` row plus localStorage.

So the durable destination is the **`app_state` table** (schema v28,
`database.rs:312,1940`; key rows `gunnars_notebook_decisions_actions` and
`gunnars_notebook_projects`, `durableState.ts:30-32`), plus the localStorage cache of the same two
keys. `app_state` is in the backup and is **replaced** on restore (`durableState.test.ts:106-133`),
so these unapproved records are carried into and out of backups like real records.

Note also `projectStateManager.getProject()` (`:118-126`) **saves on read** (it updates
`lastAccessedAt`), so even a brief update path that only *looks up* a project writes `app_state`.

### 2.4 Project identity resolution

- At note creation, `projectId` is resolved by `resolveTargetProject` on the *note's* project
  (`toolExecutor.ts:5396-5401`), after which `noteData.projectId` is a canonical id.
- That resolved string is captured in the timer closure. At write time there is **no** re-read of
  the note, the project or the meeting; no existence check; no ownership or lifecycle check; and no
  check that the project still matches the note.
- The tracker keys rows by that string; `projectStateManager` silently does nothing if the project
  has no metadata entry (e.g. a project not created through `initializeProjectAI`), but the
  **tracker rows are written regardless**.
- The analysis itself is project-agnostic: it reads only the note content, so a note created for
  Project A and a project moved/closed later are indistinguishable to it.

### 2.5 Existing authorization and lifecycle checks

**At note creation (in force, and they stay):**

| Gate | Site | Applies to `create_note`? |
|---|---|---|
| Cancellation pre-check | `toolExecutor.ts:4468-4472` | yes, if the caller supplies a token |
| Write-authority envelope | `toolExecutor.ts:4600-4620` | yes when an envelope exists |
| Project-scoped lifecycle gate | `toolExecutor.ts:4677-4695` | **yes** - `create_note` is `create_` (`writePredicate.ts:82`) and is classified a project write (`toolScope.ts:116`; the `note` register is project-scoped in `turnPolicy.ts`) |
| Cancellation before the handler | `toolExecutor.ts:4735-4739` | yes (`isWriteOperationName`) |
| Human approval card | `humanApproval.ts` set | no - `create_note` is not a gated high-impact tool (by design) |

**At the deferred write (nothing):** the callback calls library services directly, not
`toolExecutor.execute`. It bypasses every row above, plus the mutation authority, the write envelope,
the lifecycle gate, `wasApplied()`, the audit writer and the Activity receipt.

### 2.6 Cancellation and failure handling

- The delay is a bare timer (`:5498`); there is **no handle to clear**. `CancellationToken`
  (`autonomousAgent/cancellation.ts:57-162`) is never created or checked on this path.
- The local model call receives **no `AbortSignal`**: `meetingNoteProcessor.ts:132,166` call
  `ollamaService.executeChatRequest(prompt)` -> `textAiService.executeChatRequest`
  (`textAiService.ts:34`) which enqueues on the shared `aiRequestQueue` and takes no signal from this
  path.
- A stop/pause, a project freeze/close, a project deletion, a note deletion or an app-idle state
  therefore has **no effect** on a scheduled run.
- Failure is `console.warn` only (`toolExecutor.ts:5520-5526`); partial writes are not rolled back.
  Because writes happen before `updateBriefWithMeeting`, a failure in the brief step (which throws
  `Project not found` for a project absent from `projectStateManager`) leaves the tracker rows
  written and the failure invisible.
- There is no read-back and no user-visible outcome of any kind.

### 2.7 User-visible features dependent on the analysis

| Feature | Depends on V-10? | Consumer at baseline |
|---|---|---|
| Normal note creation (`note:create`, toast, editor) | **No** | notes UI, CatchUp, scaffold |
| Note embedding update (search index) | No (separate fire-and-forget at `:5465-5467`) | knowledge/notes search |
| Living project brief (overview/status/goals) | The deferred call updates it when reachable | `ProjectBrief.tsx:310`, `DashboardInsights.tsx:51` read `getProjectBrief`; the brief is a **transient** projection (`livingProjectBrief.ts:267-274`) |
| Brief counters (meetings/decisions/actions) | Only this path increments them (`projectStateManager.ts:205-248`) | rendered only by `getFormattedBrief` (`livingProjectBrief.ts:711-713`), which has **no UI importer** |
| Decision log / action list (`getProjectDecisionLog`, `getProjectActionList`) | Yes | **no production importer** |
| Meeting pack (`createMeetingPack`, `meetingPackGenerator.ts:47`) | Yes (reads the tracker) | **no production importer** |
| Project stats (`getProjectStats`) | Yes (reads the tracker) | **no production importer** |

So the containment's only visible loss is that a brief generated **in the same session** no longer
gains meeting-derived prose/goals/counters from an automatic background run. No reachable page shows
the tracker or the meeting pack; the brief remains available and is still built from canonical data
at read time.

### 2.8 Existing tests, including vacuous ones

| Test | What it actually does | Verdict |
|---|---|---|
| `tests/phase2-e2e.test.ts:31-57` | Asserts a regex against a **hand-typed literal** (`:40-43`: `expectedPattern.test('processMeetingNoteWithAI(...).then(analysis => {')`), then records PASS. The second test (`:48-56`) only calls `recordTest(..., 'PASS')`. | **VACUOUS** - it can never fail on source, and it *certifies* the fire-and-forget shape that is V-10. It must not be counted as evidence anywhere. |
| `tests/phase2-e2e.test.ts` (most other cases) | `recordTest('...', 'PASS')` with no assertion; the summary even passes when items are `SKIP`. | **VACUOUS** as tests; historical notes only. |
| `tests/durableState.test.ts:7-9, 91-103` | Asserts the two keys go through `durableState` (no direct `localStorage.setItem`) and that `app_state` exists/is backed up. Its header states the tracker is "written by `aiIntegration.processMeetingNotes`, which Atlas reaches through `toolExecutor`". | Valid as a storage rule; its **header becomes false** once V-10 is contained. Comment-only correction recommended. |
| `tests/acceptanceIsolation.test.ts:717-724` | Mocks `durableState` and enumerates the same keys. | Not about this path. |
| `tests/stage6LivingBriefProjection.test.ts:450` | Exercises `livingBrief.addDecision`, not the tracker. | Unrelated. |

**No test advances this timer, asserts the absence of the writes, or exercises a cancelled/frozen
case.** There is no guard of any kind on V-10 today.

### 2.9 Encoding fact (recorded to prevent the old error recurring)

The keyword gate is **valid UTF-8**. Verified byte-for-byte at the baseline: the file decodes as
UTF-8 with an exact round-trip, and the array contains `mötun`, `viðtök`, `atkvaði`, `aðgerð`. The
earlier "mojibake" claim about these keywords is **withdrawn** and must not be repeated. The reason
V-10 matters is authority, not encoding. (The only spelling observation is that `atkvaði` is not the
standard `atkvæði`, which makes that keyword unlikely to match; that is a separate, non-security
detail.)

### 2.10 What the analysis actually costs and runs on

`processMeetingNote` (`meetingNoteProcessor.ts:69-109`) selects up to 3 RAG sections
(`:76-80`), truncates to 1500 characters (`:83`), then makes **two sequential local model calls**
(decisions `:114-142`, actions `:147-182`) through `ollamaService.executeChatRequest` ->
`textAiService` (`textAiService.ts:34-43`), sharing `aiRequestQueue` with interactive chat. On a
known project the brief update adds a model call, and the executor's second brief update adds
another. It is **local-only** (no provider selection, no cloud consent path), so it cannot leak
content to a cloud provider - but it also cannot be routed, capped or cancelled from this path.

---

## 3. Minimal containment design (recommended)

**Two hunks, one purpose: remove the unauthorised writer, not the note feature and not the analysis
capability.**

### H1 - Remove the deferred trigger from `create_note`

Delete `toolExecutor.ts:5472-5529` in full (the `if (noteData.projectId && noteData.content)` block,
its keyword array, the delay, the `setTimeout` and its callbacks). Remove the now-unused
`processMeetingNoteWithAI` import (`:9`) and `updateBriefWithMeeting` from the `:10` import (both
become unused; `noUnusedLocals` is on).

Keeps: `note:create`, the duplicate-title check, the audit/event emission, the embedding update, the
toast and the success return. `create_note` remains advertised, gated and classified exactly as
today.

### H2 - Make the analysis function unable to persist

In `aiIntegration.ts:76-117`, remove steps 1-7 of section 2.3 (the counter increments, tracker
writes, `updateBriefWithMeeting` and `updateLastProcessed`), so the function builds the note, calls
`processMeetingNote`, logs the counts and **returns the `MeetingAnalysis`**. Remove the now-unused
`updateBriefWithMeeting` and `addDecision` imports.

Why H2 as well as H1: after H1 the function has no production caller, so H2 changes no shipped
behaviour - but the recurring failure in this repository is a capability that is merely unreachable
being re-wired later. V-10 is a *writer* defect; the correction should remove the write, not only
the one caller. It also preserves "legitimate analysis" in the strongest form: the analysis result
still exists as a return value, ready for a future, separately designed proposal-based feature.

### What this design deliberately does not do

| Rejected alternative | Why rejected |
|---|---|
| Gate the callback on lifecycle + cancellation and keep it | It still writes unapproved records; making it safe requires proposals, evidence and a per-item human step - that is B3 (P-8/P-9/P-10), not a security containment |
| Convert the callback to proposals | New proposal identity, evidence and apply contract = B3 implementation, explicitly not authorised |
| Delete the tracker, `aiIntegration`, the meeting pack or the brief | Removes unrelated capability and risks stored-data loss; containment must be reversible and must not touch stored rows |
| Add a setting to disable it | A setting is not a security boundary; the writer would remain live and default-on |
| Add an approval card to the deferred path | No target row, no evidence, no project context at fire time; approval of nothing is worse than no approval |

### Known, intentional consequences

1. Meeting-derived decisions/actions are no longer recorded automatically. This is the defect being
   removed, not a regression to preserve.
2. The in-session brief no longer gains meeting prose/goals from the background run. The brief
   remains a projection built from canonical state; no reachable page loses a value it actually
   renders today.
3. Existing `app_state` rows are **left untouched**. Containment stops new writes; it deletes
   nothing. Whether to retire/import existing rows is a separate owner decision (section 8).
4. `processMeetingNoteWithAI` remains exported and callable, but is now analysis-only. Any future
   feature that wants to persist its output must go through the proposal/approval design.

---

## 4. Exact minimal implementation scope (for the future correction)

| # | File | Change | Lines at baseline |
|---|---|---|---|
| 1 | `src/renderer/lib/toolExecutor.ts` | Remove the deferred meeting-processing block | `5472-5529` |
| 2 | `src/renderer/lib/toolExecutor.ts` | Remove `processMeetingNoteWithAI` import; narrow the brief import to `{ getProjectBrief, isLegacyBriefNarrative }` | `9`, `10` |
| 3 | `src/renderer/lib/aiIntegration.ts` | Remove the persistent writes + brief update + last-processed from `processMeetingNoteWithAI`; return the analysis | `93-112` (keep `91` and `116`) |
| 4 | `src/renderer/lib/aiIntegration.ts` | Remove now-unused imports (`updateBriefWithMeeting`, `addDecision`) | `30`, `35` |
| 5 | `src/renderer/lib/aiIntegration.ts` | Correct the module header usage line ("Call ... when a meeting note is added") | `13` |
| 6 | `src/renderer/lib/durableState.ts` | Correct the header paragraph that says these records are written by `aiIntegration.processMeetingNotes` | `6-9` |
| 7 | `src/renderer/tests/durableState.test.ts` | Correct the same header claim (comment only; assertions unchanged) | `7-9` |
| 8 | `src/renderer/tests/v10CreateNoteContainment.test.ts` | **New** - trigger/cancellation/lifecycle/regression suite | new |
| 9 | `src/renderer/tests/v10AnalysisPurity.test.ts` | **New** - the analysis function writes nothing and still returns findings | new |

Files 5-7 are comment-only truth corrections (the statements become false after the fix). They
change no assertion and no behaviour; if the reviewer prefers the smallest possible diff, they may be
deferred, but the repository must not keep documenting a writer that no longer runs.

**Explicitly not in scope:** any change to `decisionActionTracker.ts`, `projectStateManager.ts`,
`meetingNoteProcessor.ts`, `livingProjectBrief.ts`, `meetingPackGenerator.ts`, any Rust file, any
migration, `writePredicate.ts`, `toolScope.ts`, `humanApproval.ts`, the tool catalogue, Settings, or
any UI component. No data deletion, no import, no schema version.

**Stop-and-report conditions:** if removing the block leaves any other production importer of
`processMeetingNoteWithAI`; if `tsc` reports an unused symbol outside files 1-4; if any existing suite
depends on the tracker being written; or if the diff exceeds the files above.

---

## 5. Required deterministic regression tests

All tests drive the **real production functions** (the executor handler and the analysis function),
not copies of their logic, and assert durable-state effects through the mocked adapter's
`appState:set` channel - the same channel the real app uses.

### 5.1 `v10CreateNoteContainment.test.ts`

Harness: `vi.mock('../lib/tauriAdapter')` with a command switch (`note:list`, `note:create`,
`project:list` for name/id resolution, `project:get` for the lifecycle gate - `blockMutationForProjectId`
reads the project by id - and `appState:set`), plus `vi.mock('../lib/aiIntegration')` exposing a spy
`processMeetingNoteWithAI`; `vi.useFakeTimers()`; the existing
`tests/helpers/testAuthority(['create_note'], PROJECT)`.

| ID | Case | Assertion |
|---|---|---|
| **S1** | Source guard | The `create_note` case body (between `case 'create_note': {` and `case 'create_event': {`) contains neither `processMeetingNoteWithAI` nor `setTimeout(`; the module does not import `./aiIntegration`. Prevents a silent reintroduction. |
| **R1** | Normal note (no keyword) | `note:create` called once; success content returned; `vi.getTimerCount() === 0`; no `appState:set`. |
| **R2** | Meeting note | `note:create` called once; success content returned; `vi.getTimerCount() === 0`; advance 120 s -> **zero** `appState:set` calls and the analysis spy is never called. |
| **R3** | Cancelled turn | A cancelled `CancellationToken` refuses before the handler (`notApplied`, `cancelled`); `note:create` not called; zero timers. |
| **R4** | Frozen project | `project:get` returns `lifecycle: 'frozen'`; the central lifecycle gate refuses; `note:create` not called; zero `appState:set`. |
| **R5** | Project changed after creation | Create a note while the project is active; then make `project:get` return a frozen/closed project; advance 120 s -> **zero** `appState:set`, zero analysis calls. (No delayed completion can act after a project change.) |
| **R6** | Note for a project with no tracker entry | `note:create` succeeds; no `appState:set` for either durable key. |

### 5.2 `v10AnalysisPurity.test.ts`

Harness: `vi.mock('../lib/meetingNoteProcessor')` returning a fixed analysis (1 decision, 1 action),
`vi.mock('../lib/livingProjectBrief')` exposing a spy `updateBriefWithMeeting`, and a mocked
`tauriAdapter`.

| ID | Case | Assertion |
|---|---|---|
| **P1** | Analysis still works | `processMeetingNoteWithAI(content, PROJECT)` resolves with the fixed analysis (decisions/actions preserved). |
| **P2** | It persists nothing | No `appState:set`; no `localStorage` write for `gunnars_notebook_decisions_actions` or `gunnars_notebook_projects`; no tracker decision/action row for the project; `updateBriefWithMeeting` not called. |

### 5.3 Baseline-failure evidence (the tests must be shown non-vacuous)

Before the fix, at `404f418`, record these outcomes:

- **S1** fails - the import and the call are present.
- **R2** fails - the analysis spy is called once and `vi.getTimerCount()` is 1 after `create_note`.
- **R5** fails - advancing timers calls the analysis, and the tracker path attempts `appState:set`.
- **P1/P2**: P1 passes (analysis exists), **P2 fails** - `appState:set` is called and tracker rows are
  added.

R1/R3/R4/R6 are preservation guards and may pass on both revisions; they prove the fix did not
weaken the note path, the cancellation boundary or the lifecycle gate.

---

## 6. Independent acceptance procedure (minimal)

1. **Baseline record.** `git rev-parse HEAD` = `404f418...` and `git status --short src src-tauri`
   empty. Record it.
2. **Diff envelope.** The correction commit touches only the files listed in section 4
   (`git diff --stat`); no schema, no Rust, no UI, no configuration.
3. **Prove the tests fail first.** Run the two new suites against the unfixed source; record the S1,
   R2, R5 and P2 failures. A test that passes before and after proves nothing about V-10.
4. **Prove they pass after.** Same two suites, all cases green.
5. **`npx tsc --noEmit` -> 0 errors.**
6. **Targeted existing suites stay green** (these are the "one assistant / one writer / one
   classification" guards):
   `toolInvariant`, `sandboxEnforcement`, `atlasRuntime`, `loopToolReachability`,
   `atlasCapability`, `crudAcceptanceMatrix`, `durableState`, `autonomySafety`,
   `jarvisPhaseB`, `communicationIntelligence.e2e` (notes/communications must not be affected).
7. **Reachability check.** `grep -rn "processMeetingNoteWithAI" src --include=*.ts --include=*.tsx`
   returns the definition and the new tests only - **no** production importer.
8. **No-write evidence.** Through the mocked adapter, `appState:set` is never invoked by note
   creation. If a copy of a real database is used for a read-only drill, assert the two `app_state`
   row values are byte-identical before and after creating a meeting-style note. **Never** the live
   database.
9. **Lint.** `npm run lint` (0 errors) and, if any PowerShell is touched (it is not), `lint:ps1`.

Native WebView2 verification is **not** part of this minimal gate: the change is a removal of an
invisible background effect and adds no UI. If the owner separately authorises a build, a smoke run
that creates a note is a useful confirmation, not a substitute for steps 3-6.

**Independent acceptance criteria (all must hold):**

- **AC1** Both new suites pass, and S1/R2/R5/P2 were observed failing at the baseline.
- **AC2** The diff is confined to section 4's files; no schema, Rust, migration or UI change.
- **AC3** `tsc` 0, lint 0 errors.
- **AC4** The targeted suites in step 6 pass.
- **AC5** No production importer of `processMeetingNoteWithAI` remains; `create_note` still creates
  a note and still returns the same success content.
- **AC6** A meeting-style note schedules no timer, makes no analysis call, and writes no
  `app_state` row.
- **AC7** A frozen/closed project and a cancelled turn refuse `create_note` exactly as before, and
  create nothing.
- **AC8** No existing tracker/app-state rows were read-modified or deleted; existing rows remain.

---

## 7. Rollback boundary

- **Revert unit:** the correction commit (the files in section 4). It is a pure code/test diff; no
  migration is involved, so a revert is a plain `git revert`.
- **Data:** none to roll back. Containment writes nothing and deletes nothing, so a revert restores
  the previous behaviour and the stored rows are exactly as they were either way.
- **Schema:** unchanged (42). No migration, no column, no index.
- **Blast radius of a revert:** meeting-style notes resume scheduling the analysis and the
  unapproved writes; nothing else changes. That is precisely the state the correction exists to
  remove, so a revert is a deliberate re-acceptance of V-10 and needs the owner's decision.
- **Related recovery:** if an existing tracker row is later found to be corrupt, its removal or
  migration is **not** part of this correction (section 8).

---

## 8. Matters requiring separate authorisation

1. **Implementing V-10** at all - this document is readiness only. No code, test or comment change
   is authorised by it.
2. **Retiring, importing or deleting existing tracked decisions/actions** (`app_state` keys
   `gunnars_notebook_decisions_actions`, `gunnars_notebook_projects`). Containment deliberately
   leaves stored data untouched; any cleanup is a separate, review-gated data decision.
3. **Any future meeting analysis feature** - re-enabling persistence must be a proposal-based design
   with evidence, per-item human approval and the existing executor (B3 P-8/P-9/P-10/P-11), not a
   restored timer.
4. **B3 implementation (C)** and any schema change, including the additive columns and
   `tasks.created_by_proposal_id` (B3-O14 approves the design, not the migration).
5. **Documentation governance** (B3-O12 / checklist D) - a separate workstream.
6. **Any build, installer, installation, upgrade, launch or production access** - including the
   native smoke mentioned in section 6.
7. **Any live-database copy drill.** A copy must be made and used; the live database path is never
   opened by a harness.
8. **Git staging, commit or push** of the correction.

---

## 9. Proven / not verified

**PROVEN (read at `404f418`, source unmodified):** the single production caller; the two-condition
keyword gate and its valid UTF-8 content; the 45-60 s jittered, uncancellable timer; the write chain
to `app_state` plus localStorage; the absence of lifecycle/authority/cancellation/read-back on the
deferred path; the double brief update; the local-only model calls; the analysis function's ordering
(writes before the brief call); the vacuous `phase2-e2e` assertions; the absence of any test covering
the timer; the exact gate sites that apply to `create_note` itself.

**NOT VERIFIED (requires the authorised correction and a runtime):** that the new suites fail on the
baseline and pass after the fix; that no other suite depends on the tracker writes; that a real
WebView2 session creates a note identically after the change; any timing/CPU measurement of the
removed background calls; and the byte-identity of a real database copy across a note creation.

**LIMITATIONS of this document:** it is a design for containment, not a certification; it does not
evaluate the quality of the local extraction, the value of the tracker's historical rows, or any B3
behaviour. The line numbers are the baseline's and will shift when the correction is applied.
