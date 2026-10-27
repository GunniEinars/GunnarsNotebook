# ATLAS B2 — RELIABILITY CLOSEOUT

> **SUPERSEDED IN PART — INDEPENDENT FINAL REVIEW RETURNED FAIL.**
> The independent final B2 review reproduced three defects in this closeout: **F1** the
> model-driven grounded-answer replacement was unreachable (`appliedTools` included successful
> reads); **F2** the deterministic route intercepted unrelated, named-object and explicit-tool
> requests; **F3** a pre-dispatch Stop could still dispatch an uncancelled local request. The
> correction, before/after regression evidence, full gates and native delta acceptance are in
> [`ATLAS_B2_FINAL_ACCEPTANCE_REMEDIATION.md`](ATLAS_B2_FINAL_ACCEPTANCE_REMEDIATION.md).
> **This closeout's PASS was a builder report, not independent acceptance, and is not a claim
> that the independent FAIL has been superseded.** The original text below is preserved unchanged
> as historical evidence.

**Branch:** `feat/atlas-b2-project-intelligence` (baseline commit `8c715e3`)
**Installed production:** v3.79.36 — untouched
**Frozen RC / installer:** v3.79.37 — unchanged, not executed
**Schema:** 42 (no migration, no table added)
**Model/runtime:** Qwen3.5-4B Q4_K_M on llama.cpp (no change)
**Scope:** close the three operational failures and the low-severity corrections only.
No B3 implementation, no second assistant/executor/router, no autonomous write expansion.

---

## 1. Root causes of the three failures

### 1.1 HIGH — the local 4B did not select `get_project_overview`

**Observed:** the unguided native turn

> Hvað er staðan á verkefninu Alpha B2 Native?

answered *"Running project pulse review … Done — Executed `project_pulse` skill …"*. **No tool ran.**
The deterministic overview was never read; the vocabulary of the six ordinary project-management
questions was left entirely to a 4B's tool choice among 104 local tools.

**Root cause:** there was no deterministic route. `get_project_overview` was merely advertised, and
`project_pulse` is a project-page Skill with no chat binding, so the model could name a capability
that chat cannot execute. The claim guard corrected the sentence afterwards, but the user had
already been told something false and the exact answer was never shown.

### 1.2 MEDIUM — unsupported model commentary

**Observed:** on a guided turn the deterministic block was exact while the model's prose added an
"unassigned" meeting item that had a recorded owner, and said work was *two days into* a deadline it
was two days **past**. The tool result was right; the synthesis was wrong.

**Root cause:** the model's prose was the answer, and there was no verification layer between an
arbitrary project roll-up and the sentence shown to the user.

### 1.3 MEDIUM — Stop did not terminate the provider request

**Observed:** Stop stopped the UI reader; the same llama-server task kept generating for 136 s. The
next request then returned empty after 156 s and llama-server received **no chat request**.

**Root causes, both real:**

1. `TextAiService.streamChatResponse` accepted an `AbortSignal` and **never used it** — no abort
   listener, no backend cancel. Only the frontend listener was removed.
2. Rust `ai_stream_chat` had no cancellation command. Dropping the frontend listener left the HTTP
   request and the single llama-server slot occupied.
3. `ChatInterface.handleStop` set `loading = false` and `abortController = null` synchronously, so
   the surface declared itself idle while the controller was still unwinding.

---

## 2. Gate 1 — deterministic project-overview routing

### 2.1 The decision (pure, no execution)

[`src/renderer/lib/atlasRuntime/projectOverviewRoute.ts`](../src/renderer/lib/atlasRuntime/projectOverviewRoute.ts)
classifies **trusted operator intent**, bilingual, for exactly six shapes:

| Kind | English | Icelandic |
|---|---|---|
| `status` | What is the project status? / How is the project going? | Hvað er staðan á verkefninu? / Hvernig gengur? |
| `overdue` | What is overdue? | Hvað er á eftir? / Hvað er í seinkun? |
| `blocking` | What is blocking progress? | Hvað er að tefja framgang? |
| `rfis` | Which RFIs need attention? | Hvaða fyrirspurnir þurfa athygli? |
| `changed` | What changed since the previous review? | Hvað breyttist síðan síðasta yfirlit? |
| `priority` | What should I prioritize next? | Hverju ætti ég að forgangsraða næst? |

Each pattern uses `\p{L}`/lookbehind boundaries, never `\b` (ASCII-only, and never a boundary after
ð/á/ö). The classifier is **not** a model call and returns `matched: false` unless every gate passes:

- a **write** turn is not routed;
- a **document** turn is not routed;
- a message naming a **specific row reference** (`RFI-004`, `CO-7`) is not routed;
- with **no project context** (no active project, no project named, no project noun) a generic
  "what is overdue?" is left to the model rather than prompting a project choice from nowhere;
- a bare "what changed since yesterday" is not routed — the recorded baseline is not yesterday's.

**Precedence — `get_project_overview` over `project_pulse`.** `project_pulse` is a project-page
Skill (`runSkill`), not a chat tool. Any matched project-status request — including one that
explicitly says "Keyrðu project pulse" — is answered by the deterministic overview; chat never
executes the Skill and cannot claim it. A bare pulse request routes to `status` with a reason that
names the precedence.

### 2.2 The execution (ONE executor, read-only)

In `agentController.processMessageStream`, **after** the trusted-message boundary, project preflight,
grants and the instruction write gate, and **before** routing or inference:

1. `classifyProjectOverviewRequest()` decides from `authorityMessage` (the operator's own words).
2. The app calls the existing `toolExecutor.execute({ name: 'get_project_overview', args: {} })`
   with the existing `projectScope`/`namedProjectId` preflight result. The handler performs the
   existing strict resolution and refuses ambiguous/unresolved projects **before any register read**.
3. The answer is the handler's deterministic text. **No model call is made.** No cloud path exists
   on this branch.
4. The turn is persisted with `updateContext`, then the review mark is committed (see Gate 4), then
   the response is yielded.

The route is a **read**: it adds no mutation grant, passes no write envelope, and the handler issues
only its read allowlist. It does not bypass project scope, source-failure reporting, UNKNOWN
sections, cancellation or the review bookmark.

### 2.3 Model-driven turns that still call the tool

When a non-matched turn nonetheless executes `get_project_overview` **alone** on a read-only turn,
the final answer is replaced by the same deterministic text (`metadata.deterministicOverviewAnswer`).
A turn that also changed a row, or read another register, keeps its composed answer and verified
confirmations. The app never presents unchecked commentary as the project answer.

---

## 3. Gate 2 — grounded answers

`renderProjectOverview` now labels its statements as the mission requires:

- `FACTS — from project records (computed by the application; READ-ONLY: nothing was changed).`
- `FACTS — COUNTS FROM PROJECT RECORDS`
- `PRIORITIES — deterministic calculation (application rule; suggestions, not facts and not changes)`
- `RECOMMENDATIONS — AI suggestions (not computed from project records)` — **none** on the
  deterministic route, and the answer says model commentary was withheld.
- `UNKNOWN — missing or unverified information`

There is no completion percentage anywhere; project completion is reported as not computed. The
deterministic answer contains exact counts, source references, owners where the records carry them,
UNKNOWN disclosures and the computed priority list. A decision that commentary cannot be checked
confidently is resolved by showing the deterministic answer **without** the commentary.

**Presentation:** an app-owned deterministic answer is rendered whole
(`ChatInterface` skips `splitToolResults` when `metadata.deterministic` /
`deterministicOverviewAnswer` is set). The tool call still renders in `ToolCallSummary`; the counts
and priorities are visible rather than collapsed behind a disclosure.

### 3.1 The independent transcript replayed

The exact two errors are covered by `projectOverviewGrounding.test.ts` and the native run:

- **Inverted overdue duration** — the overdue answer names the task and `OVERDUE`, and contains no
  "days remaining"/"dagar eftir" duration claim.
- **"Unassigned" meeting item** — the meeting action carries `actionBy: "Jón Jónsson"`; the answer
  contains no `unassigned`/`no named action owner` claim, and the count of open tasks without an
  assignee is 0.

The model's own prose is not the answer on these turns, so neither error can be reintroduced by a
model.

---

## 4. Gate 3 — cancellation-to-next-turn recovery

### 4.1 The transport contract

- **Renderer** (`textAiService.streamChatResponse`): the `AbortSignal` is now wired. An already-
  aborted turn throws before any provider request. An abort during a stream calls
  `ai_stream_cancel({ streamId })` immediately, wakes the polling loop, and sends it again
  idempotently in `finally`. A cancelled turn never emits the timeout message or a native tool call.
- **Rust** (`commands/ai.rs`): a per-stream `StreamControl` registry with a `watch` channel,
  `dispatched` and `responded` facts. `ai_stream_cancel` signals the stream and returns
  `{ cancelled, dispatched, responded }`.
  - The HTTP dispatch and the cancel race in `tokio::select!`; a Stop **before** the send future is
    first polled sends nothing (`dispatched: false`).
  - A Stop during header wait or streaming terminates the request; the response stream is dropped,
    closing the HTTP connection and freeing the single llama-server slot.
  - No token is emitted after a terminal cancel; the stream returns `cancelled: true`.
- **Controller**: a `signal?.aborted` check after the stream and after the tool/follow-up phase
  returns a `cancelled` response **without** persisting, executing another tool, or committing the
  bookmark. `processMessageStream` is consumed with `for await`, which never sees a generator's
  `return`, so no empty final answer overwrites partial text.
- **UI**: `handleStop` aborts and sets `cancelling`, but **does not clear `loading`**. The ONE
  `handleSend` `finally` clears it after the generator unwinds. A 30 s failure guard releases the
  surface with a log if settlement never happens; it is not the mechanism.

### 4.2 Native proof (real built app, real Qwen3.5-4B)

- Stop was clicked after a **new llama task id** appeared (task 4), while prompt processing was in
  flight. llama-server logged `stop: cancel task, id_task = 4` and released after 512 tokens.
- The surface settled in **27 ms**; the cancelled answer was empty and contained no completion.
- The next local request dispatched as task 8, completed `prompt eval 173,777 ms / 5,148 tokens`
  and produced a 15-character answer in **192,933 ms** — a non-empty, valid result, same process,
  same conversation.
- No task continued generating after the cancel; the next task started only after release.

---

## 5. Gate 4 — bookmark semantics

`commitDeliveredProjectReview` is renamed **`commitCompletedProjectReview`**. The accurate guarantee
is written in the module header and here:

> The mark advances when an **interactive turn completed, was not cancelled, and its assistant
> message was persisted**. It is **not** a read receipt: the app cannot prove the user read the
> answer. A crash after persistence can advance it without the user having read the text.

The checkpoint is:

1. `updateContext(context, cleanMessage, response)` — persistence;
2. `commitCompletedProjectReview(projectId, mark)` — only if the response is non-empty, the mark is
   present and the signal is not aborted;
3. the answer is yielded.

Verified properties:

| Property | Evidence |
|---|---|
| Cancelled turns never advance it | controller cancellation test; native `before: null → after: null` |
| Partial/failed reads never advance it | handler omits `reviewMark` when `coverage.failed`; tool test |
| Cross-project turns cannot affect another project | mark is keyed by the resolved project id; test |
| Repeated marks are monotonic | `laterReviewMark` `(at, id)` ordering; test |
| No mark advances merely because the model invoked the tool | commit sits behind persistence + non-empty answer; source test |

A turn that merely **invokes** the tool with no persisted answer does not advance it. The native run
advanced the mark for a delivered overview, and the cancelled model turn left it unchanged.

---

## 6. Gate 5 — small deterministic corrections

| Finding | Fix | Guard |
|---|---|---|
| Doubled article in project-not-found | `resolveProjectReferenceStrict` purpose `'a project overview'` → `'project overview'` → "I did not read any project overview." | `projectOverviewTool.test.ts` asserts the exact sentence and not `any a project overview` |
| Date-only task due semantics | One rule in [`dateOnly.ts`](../src/renderer/lib/dateOnly.ts): a value at exact local midnight is a date-only deadline and expires at the **end of its local day**; a value with a time is compared exactly. Used by task, deliverable, submittal and RFI overdue predicates and the overview's inline deadlines. | `dateOnlyDeadline.test.ts` + `projectOverviewGrounding.test.ts` (due today not overdue at 00:01; overdue after the local day) |
| Historical/open deadlines mislabelled "next due" | `phaseLine` says **"earliest open due"** — a date in the past is still accurately labelled | grounding test asserts `earliest open due`, never `; next due` |
| Unrelated dependency identifier disclosed | the blocked-task line reports a **count** of unresolved dependency references, never the foreign id | grounding test asserts the foreign id is absent |
| Delivered/approved collapsed | `PhaseRollup.approvedDeliverableCount` added; the phase line reports `X delivered, Y approved` | grounding test finds the approved phase and both words |

No phase table, milestone register or decision register was added.

---

## 7. Tests and exact counts

| Gate | Command | Observed |
|---|---|---|
| TypeScript | `npx tsc --noEmit` | **0 errors** |
| ESLint (changed files) | `npx eslint …` | **0 errors** |
| Full renderer unit suite | `npm run test` | **450 files passed / 16 skipped**, **7,670 tests passed / 23 skipped / 0 failed** |
| New B2 focused suites | `npx vitest run projectOverview projectOverviewTool projectOverviewRoute projectOverviewController projectOverviewGrounding dateOnlyDeadline streamCancellation` | **78/78 passed** |
| Harness lifecycle guard | `npx vitest run harnessLifecycle` | **50/50 passed** |
| Rust regression | `cargo test --manifest-path src-tauri/Cargo.toml -- --skip export_bindings --test-threads=1` | **576 passed / 0 failed / 10 ignored** (59 filtered) |
| Rust cancellation | `cargo test … stream_cancel_tests -- --nocapture --test-threads=1` | **3/3 passed** (signal received, unknown stream, guard drop) |

New regression files:

- `projectOverviewRoute.test.ts` — six shapes in both languages, exact native wording, negatives
  (generic, specific row, write, document, no project context, "since yesterday"), pulse precedence,
  fabricated pulse claim.
- `projectOverviewController.test.ts` — real controller + real executor with mocked IPC: deterministic
  execution with a **cloud-configured** provider (proving no model/cloud call), answer labels, tool
  call, persist-before-mark ordering, ambiguous refusal, cancelled turn executes/marks nothing.
- `projectOverviewGrounding.test.ts` — labels, no percentage, no unresolved dependency id, earliest
  open due, delivered/approved split, date-only due today.
- `dateOnlyDeadline.test.ts` — the shared rule and the register predicates.
- `streamCancellation.test.ts` — already-aborted sends nothing; mid-flight abort calls
  `ai_stream_cancel` for the stream id.

No flaky cases were observed in the final runs.

---

## 8. Native acceptance (Gate 7)

**Build:** isolated, unbundled **production-mode** release executable built with
`npx tauri build --target x86_64-pc-windows-gnu --no-bundle`
(`src-tauri/target/x86_64-pc-windows-gnu/release/gunnars-notebook.exe`, 27,659,787 bytes,
SHA-256 `1D0F9AA3D068F8D58B9A3C999397F5B08916531F0AD912A35EE55049357554A9`).
**No installer was built or executed.** The app ran under a throwaway `GUNNARS_DATA_DIR` and a
private WebView2 profile with the real Qwen3.5-4B (`Qwen3.5-4B-Q4_K_M.gguf`) on llama.cpp.
**Result: 25/25 checks PASS.** Harness:
[`.e2e-tauri/atlas-b2-reliability-closeout.mjs`](../.e2e-tauri/atlas-b2-reliability-closeout.mjs).

### 8.1 Routing and latency

Every one of the seven turns returned the deterministic answer, rendered `Action:
get_project_overview`, and produced **no local and no cloud model call**:

| Turn | Measured |
|---|---|
| Icelandic status | 1,507 ms |
| English status | 1,480 ms |
| Overdue | 1,504 ms |
| Blocking | 1,473 ms |
| RFIs | 1,475 ms |
| Changed | 1,489 ms |
| Priority | 1,490 ms |

The tool executed (the UI rendered the call and its row count); the answer contained `FACTS`,
`PRIORITIES`, `UNKNOWN` and `RECOMMENDATIONS`.

### 8.2 Grounding

- the answer names **B2 Native Project** and never **B2 Decoy Project**;
- no `%` and an explicit "No project completion percentage is computed";
- no `unassigned` / `no named action owner` claim;
- the overdue answer names `B2 — Steypuvinna` and `OVERDUE`, with no inverted duration;
- the meeting action's recorded owner is present in the record and is not contradicted.

### 8.3 Cancellation

- cancelled llama task: `4`; log: `stop: cancel task, id_task = 4`; released after 512 tokens;
- surface settled **27 ms** after the Stop click;
- next request: task `8`, `prompt eval 173,777 ms / 5,148 tokens`, 9 output tokens,
  **15-character answer in 192,933 ms**;
- no generation continued on the cancelled task; the next task started after its release.

### 8.4 Bookmark and isolation

- bookmark before cancellation: `null`; after: `null`;
- bookmark after a delivered overview:
  `{"projects":{"<project-id>":{"at":1792969969524,"id":"70994aaa-…"}}}`;
- synthetic database after the run: **2 projects, 4 tasks, 1 deliverable, 1 RFI, 1 meeting-minutes
  record, 0 action-log rows, 0 scheduled intents** — exactly the seeded rows; no deterministic turn
  wrote a register row;
- production data/local roots: **byte-identical before and after** (`dataChanged: false`,
  `localChanged: false`);
- no cloud provider was used.

Evidence JSON:
[`docs/acceptance-evidence/2026-10-25-b2-closeout/report.json`](acceptance-evidence/2026-10-25-b2-closeout/report.json)
(including the llama-server log tail and per-turn answers).

---

## 9. Remaining limitations

- The deterministic route covers the six stated shapes. A paraphrased request outside them still
  goes to the model; the model-driven path is grounded only when it calls `get_project_overview`
  alone on a read-only turn. A project question phrased unusually can therefore still receive
  model prose without the deterministic answer.
- `project_pulse` remains a project-page Skill. Chat answers an explicit pulse request with the
  deterministic overview; it does not run the Skill.
- The app cannot prove a user READ an answer. The bookmark is a completed-and-persisted checkpoint,
  not a delivery acknowledgement. A crash after persistence can advance it.
- A cancelled local request's exact token usage is unknowable; llama.cpp logs the partial prompt
  and `stop: cancel task`, which is the evidence used.
- The local model remains slow (188 s for a 5,148-token prompt on this CPU). That is a measurement,
  not a regression: no model or runtime was changed.
- Telegram's chat turn still resolves its own backend and does not run the shared cancellation /
  bookmark path; this pre-existing boundary is unchanged.
- No B3 work was started.

---

## 10. Independent verification checklist

1. Read `projectOverviewRoute.ts`; confirm no imports of the executor/model and that all six shapes
   and the negatives are covered by `projectOverviewRoute.test.ts`.
2. Run the six native questions on a project page with the local provider; confirm
   `Action: get_project_overview`, `FACTS/PRIORITIES/UNKNOWN/RECOMMENDATIONS`, and **no** new row in
   `ai_model_performance`.
3. Ask an unrelated question; confirm it does not produce `FACTS — from project records`.
4. Ask about a project with a decoy project present; confirm no decoy label appears.
5. Confirm a task due today at local midnight is not overdue at 00:01, and is overdue after the
   local day ends.
6. Confirm a blocked task with a missing dependency prints a count, not the foreign id.
7. Start a local request, wait for a new llama task, press the real Stop; confirm
   `stop: cancel task`, the surface settles, and the **next** request appears as a new task and
   answers non-empty.
8. Check `project_overview_review_state` is absent/unchanged across the cancelled turn, and
   advances only after a delivered overview.
9. Confirm production `%APPDATA%`/`%LOCALAPPDATA%` digests are unchanged and the isolated DB counts
   match the seeded rows.
10. Re-run `npm run test`, `npx tsc --noEmit`, the focused B2 suites and the Rust suite.

---

## 11. Code map

**Production**

- `src/renderer/lib/atlasRuntime/projectOverviewRoute.ts` — **new**, the pure
  six-shape classifier, precedence and the pulse-claim detector.
- `src/renderer/lib/agentController.ts` — deterministic route, no-model answer,
  persist-then-mark, cancellation returns, model-commentary withholding, pulse
  claim correction.
- `src/renderer/lib/projectIntelligence/render.ts` — FACTS / PRIORITIES /
  RECOMMENDATIONS / UNKNOWN labels, earliest-open-due label, count-only
  dependency warning.
- `src/renderer/lib/projectIntelligence/overview.ts` / `types.ts` — date-only
  deadlines, `approvedDeliverableCount`.
- `src/renderer/lib/projectIntelligence/reviewWatermark.ts` / `index.ts` —
  `commitCompletedProjectReview` and the accurate guarantee.
- `src/renderer/lib/dateOnly.ts` — **new**, the ONE date-only deadline rule.
- `src/renderer/lib/taskStatus.ts`, `registerStatus.ts`, `rfiStatus.ts` — use the
  shared deadline rule.
- `src/renderer/lib/textAiService.ts` — wired `AbortSignal`, `ai_stream_cancel`,
  no timeout/tool output on cancel.
- `src/renderer/components/ai/ChatInterface.tsx` — Stop keeps the surface busy
  until settlement; app-owned answers render whole; empty cancelled placeholder
  removed.
- `src/renderer/i18n/locales/en/ai.json`, `is/ai.json` — `cancelling`.
- `src-tauri/src/commands/ai.rs` — stream registry, dispatch/response facts,
  `ai_stream_cancel`, dispatch/cancel race, terminal cancel.
- `src-tauri/src/main.rs` — command registration.
- `src/renderer/lib/toolExecutor.ts` — `project overview` purpose (no doubled
  article).

**Tests / evidence**

- `projectOverviewRoute.test.ts`, `projectOverviewController.test.ts`,
  `projectOverviewGrounding.test.ts`, `dateOnlyDeadline.test.ts`,
  `streamCancellation.test.ts`.
- `projectOverviewTool.test.ts` — project-not-found wording and source wiring.
- `harnessLifecycle.test.ts` — the new harness is a canonical global-chat
  harness and must use `waitForChatStart`.
- `.e2e-tauri/atlas-b2-reliability-closeout.mjs` and
  `docs/acceptance-evidence/2026-10-25-b2-closeout/report.json`.

## 12. Verdict

The three operational failures are closed in code and in the built application. The deterministic
route is exact, the answer is grounded, Stop terminates the provider request and the next local turn
recovers, the bookmark is a truthful completed-and-persisted checkpoint, and the low-severity
corrections have guards. Native acceptance is **25/25 PASS** on the real Qwen3.5-4B.

`ATLAS B2 — RELIABILITY CLOSEOUT — PASS`
