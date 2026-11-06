# ONE ATLAS — bounded batch task planning, native acceptance (2026-11-06)

**Verdict: `ATLAS BATCH TASK PLANNING ACCEPTED` for the tested application contract, with the
limitations below. This is a builder acceptance on a deterministic fixture model: it proves the
application's authorisation, validation, persistence and reporting, never DeepSeek model quality.**

- Native harness (CLOSEOUT): `.e2e-tauri/one-atlas-batch-task-planning.mjs` — **76 assertions,
  0 failures**. Report: `native-batch-task-planning.json` (same directory).
- Binary: `src-tauri/target/x86_64-pc-windows-gnu/release/gunnars-notebook.exe`,
  28,658,352 bytes, SHA-256
  `C4FC063557C600D046FE9592A7B5E1DBDE16E757422EE607EFEA895B640478C6`
  (unbundled release build; no installer, no install).
- The initial run on the previous build was **57/57** (`CC6956F7…CA84`); it is superseded by the
  closeout run above, which adds durable approval persistence, replay before and after a restart,
  per-item partial-success assertions and native project-scoped/concurrent idempotency.
- Isolated data root + WebView2 profile; custom OpenAI-compatible endpoint pointed at the local
  deterministic fixture (`127.0.0.1:18162`). No production data, credential or provider was used.
- Regression: the Part A new-project workflow re-ran **62/62** on the earlier binary; the batch
  harness itself re-runs the original core project simulation (explicit named batch) in Phase I.

## 1. What the increment adds

Before this increment every mutation grant was single-use and scoped to ONE row, so a user who
named eight tasks needed eight turns (the new-project acceptance did exactly that). The increment
adds two ways to create a batch, sharing ONE validation and persistence path:

| Request | Outcome | Why |
|---|---|---|
| The user NAMES the tasks in this message — a numbered/bulleted list, or at least two quoted titles with a multi-task cue ("these tasks:") | `create_tasks` creates the validated batch in ONE native transaction | the user's own words carry the concrete items |
| The user asks for a PLAN — "review these requirements and prepare a project task plan", "suggest eight tasks", a count with no concrete items | `propose_canonical_records` (register `task`) records a reviewable plan and writes NOTHING | the tasks would be generated, so the user must approve the concrete items |
| The user approves a plan — "create them", "create the first two", "Já, búðu þau til." | `apply_workflow_proposals` applies exactly the app-resolved items | one approval for the reviewed plan |
| "don't create them now", "Hætta við tillöguna" | the set is cleared/dismissed; zero tasks | a cancelled plan is not a write |

**No single-use grant was made reusable.** The replacement is a new `batch` cardinality: ONE
authorisation for ONE bounded call (`create_tasks`) or for ONE reviewed proposal set
(`apply_workflow_proposals`), consumed once.

## 2. The batch contract

### 2.1 Direct batch (`create_tasks`)

- The authority is derived by the deterministic resolver from the user's own message:
  a numbered/bulleted **list** (≥ 2 items) or ≥ 2 title-shaped quoted spans **plus** a multi-task
  cue. A count word ALONE ("create these eight tasks") is not an authorisation to invent rows — it
  routes to a plan.
- `maxItems` is the number of concrete items (capped at 25), never the model's choice.
- One grant, bound to `create_tasks`, the project, and the cap. It is consumed by the first call;
  a second call is `REPLAY`. `create_task` is deliberately NOT offered on the same turn, so the
  model cannot create one row and call the batch done.
- The handler validates: every title must appear in the user's message; every owner must be named
  there; every due/start date must be a real `yyyy-mm-dd` day (or epoch) AND one of the dates the
  user wrote; priority/status must be in the register vocabulary; duplicates inside the batch are
  blocked; an owner matching more than one contact is blocked.
- A model that sends MORE items than the cap is refused WHOLE (the bounded write cannot be
  expanded by a later response). A document/quoted instruction cannot enlarge the cap.
- No human approval card: `create_task` is not in the high-impact approval tier, and the user
  explicitly named the batch. This preserves the existing direct-create behaviour.

### 2.2 Reviewed plan and one approval (`apply_workflow_proposals`)

- The plan is stored as a conversation-scoped proposal set (`app_state`), with the project, item
  ids, payloads and source ids. It is visible as a complete plan: title, project, owner, due date,
  priority, evidence count, and ⚠ flags for an invalid date, an ambiguous owner, or an existing
  duplicate.
- The confirming turn mints a batch grant bound to the exact `setId` + `itemIds` the app resolved.
  The model's arguments cannot widen or re-aim it; a subset, an extra id or another set is refused.
  The payloads are taken from the APP-RECORDED items, never from the confirming model turn.
- The plan is applied even if the confirming sentence is a bare "Create them."; a new, concrete
  batch in the same message is NOT hijacked into an apply (the continuity classifier explicitly
  returns to the normal path).
- A dismissed or cleared plan writes nothing. A replay of the same approval returns the rows it
  already created and reports `already applied / already existed`.

### 2.3 Persistence, exactly-once and failures

- `task_create_batch` (Rust) is ONE `BEGIN IMMEDIATE` transaction: project existence, Active
  lifecycle and finished-status re-check, strict date validation for every row, then all INSERTs.
  A failed item writes **nothing** (all-or-nothing for the valid subset).
- `batchId` is app-minted and content-stable (`task-batch:<fnv1a64>`), stored in each row's
  metadata. A retry, a resumed apply or a restart presents the same id and receives the rows it
  already wrote instead of inserting them again. An existing row with the same title, owner and due
  date is reported as `already exists` and skipped, never duplicated.
- A partial result is reported per item: `Created X task(s). Y already existed. Z could not be
  created: <item> — <reason>. The blocked item(s) were not created.` If nothing was created the
  result is `notApplied` and ends with the `wasApplied()` contract sentence, so no confirmation is
  composed on top of it.
- Operation log: ONE `task` `create` row per created task, with a delete undo action. The native
  run recorded 8 rows for the approved eight and 13 total for 13 tasks; all survived a restart.

## 3. Native evidence (57/57)

| Phase | Assertions | Result |
|---|---|---|
| Setup: real project, real contacts, requirements document | 4 | PASS |
| A: plan of 8 — 0 task rows, plan persisted, owner/date/priority shown, "NOTHING was created" | 6 | PASS |
| B: one "Create them." — 8 rows, exact owners/dates/priorities, 8 op rows, items applied, approval not sent to a provider | 11 | PASS |
| B2: replay the approval — 0 new rows, truthful "nothing left to create" | 2 | PASS |
| C: task register shows the created titles | 2 | PASS |
| D: dismissed plan — 0 tasks | 2 | PASS |
| E: ambiguous owner — the valid sibling created, the ambiguous item blocked and named | 4 | PASS |
| F: impossible date — refused, valid sibling created | 4 | PASS |
| G: Frozen project — 0 tasks, truthful refusal | 2 | PASS |
| H: Project A's set attempted from Project B — 0 in both, authority refusal | 3 | PASS |
| I: explicit three-task message — 3 rows in ONE batch | 3 | PASS |
| I2: replay the explicit batch — 0 new rows | 2 | PASS |
| J: a quoted injected instruction — the whole call refused, 0 rows | 4 | PASS |
| K: restart — tasks, operation history and proposal state preserved; register renders | 4 | PASS |
| L: final counts, no duplicates/decoy/injected rows, fixture-only model requests | 5 | PASS |

Before/after task counts: 0 → 8 (approved plan) → 9 (ambiguous: +1 valid) → 10 (impossible date:
+1 valid) → 13 (direct batch: +3). The source project ended with 13 tasks, the other project 0,
and no `Injected*` row. The approval replay and the direct replay created 0 rows.

## 4. Gates

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | 0 errors |
| Full renderer suite | **9,332 passed / 1 failed / 25 skipped** (570 files). The one failure is the **pre-existing** `markdownIntegrity` U+000C finding in `docs/acceptance-evidence/2026-11-04-full-system-audit/RELEASE_GO_NO_GO.md` (not touched by this increment). |
| Focused authority/runtime/tool suite and the new batch suites | 2,011 passed / 1 skipped (89 files); new batch suites 43 + 27 cases |
| Rust (single-threaded, `--skip export_bindings`) | **788 passed / 0 failed / 12 ignored**; batch tests 6/6 |
| Changed-file ESLint | 0 errors (standing `no-explicit-any` warnings only) |
| `lint:ps1` / encoding / i18n | clean (no PowerShell or locale changes; new sources are UTF-8) |
| Part A native workflow regression | **62/62** on the same binary |

## 5. Limitations (honest)

- **Fake model only.** The fixture was scripted; no live DeepSeek/Gemini reasoning was measured. The
  contract, validation, authority, transaction, UI and persistence are real.
- **Direct titles must be in the message**, near-verbatim. A model that paraphrases a task title is
  refused (safely) and must retry with the user's words. A count-only multi-task request becomes a
  plan, not a direct batch.
- **Owner provenance is lexical.** The handler binds an owner to the user's words and blocks a name
  matching more than one project contact. It does not resolve accents or nicknames; an owner typed
  differently is refused.
- **Priority/status** must be canonical vocabulary values; the model may choose them when the user
  asked to organise by priority. Unknown values are refused, never coerced.
- **Local model batch quality is not measured.** `create_tasks` is advertised on local, but the
  native run used the cloud fixture. A 4B producing a long structured array is unproven; the same
  validation and authority apply.
- **Apply answers are live, not replayed.** The continuity apply response is rendered in the chat
  but is not written back into `ai_conversations` (the existing continuity-branch behaviour); the
  TASKS, the operation log and the proposal state are durable across restart.
- **No batch approval card.** The direct path relies on the existing create_task authority tier
  (no approval); `publish_artifact`/destructive tools keep their approval card unchanged.
- **Pre-existing, not changed:** a single "create a task called Survey" can route to an artifact
  instruction when the title resembles a document type (the deterministic CRUD fast path handles
  the ordinary phrasing). This increment routes a CONCRETE BATCH before the document rules, which
  is the case it must protect.
- **Non-task register proposals** keep their existing per-item apply path; only task sets use the
  atomic batch. The proposal-set apply grant for tasks is the new bounded capability.

## 6. Files

- Authority/contract: `src/renderer/lib/atlasRuntime/taskBatchRequest.ts` (parser),
  `src/renderer/lib/taskBatch.ts` (validation), `chatAuthority.ts`, `mutationAuthority.ts`,
  `continuityTurn.ts`, `intent.ts`, `writeBasis.ts`, `capability.ts`, `toolScope.ts`.
- Execution: `src/renderer/lib/toolExecutor.ts` (`create_tasks`, plan rendering, task apply branch),
  `src/renderer/lib/agentController.ts` (approval batch grant), `src/renderer/lib/toolSchemas.ts`,
  `src/renderer/lib/ipc.ts`, `src/renderer/lib/tauriAdapter.ts`.
- Persistence: `src-tauri/src/commands/entities.rs` (`task_create_batch` + tests),
  `src-tauri/src/main.rs`.
- Tests: `src/renderer/tests/taskBatch.test.ts`, `taskBatchAuthority.test.ts`,
  `taskBatchPlanning.test.ts`.
- Native: `.e2e-tauri/one-atlas-batch-task-planning.mjs`, this report and its JSON.

## 9. Closeout corrections (2026-11-06, adversarial pass)

The first acceptance was green on the write path and did not notice that the deterministic
continuity answers (including the approval) returned BEFORE `updateContext`. A live report was
exact: "Created 8 tasks." appeared in the panel and the rows were written, but neither "Create
them." nor the verified result was in `ai_conversations`, so a reload/restart lost the approval
turn while the tasks remained created. The closeout fixed it and hardened replay identity.

### 9.1 The approval turn is durable

- `resume` / `clear` / `dismiss` / `revise` / `show` / `apply` now call the SAME
  `getContext` → `attachVisiblePersistence` → `updateContext` → `appendTurnEntries` path as a model
  turn. The user message and the assistant answer get stable message ids; the live surface adopts
  the same ids from the response metadata.
- Persistence failure is logged with `appError`, never reported as a failed write: an applied batch
  really did apply.
- Native proof: `apply-confirmation-durable`, `apply-approval-turn-durable`,
  `apply-confirmation-persisted-once`, `restart-early-*` (a restart between Phase C and D), and
  `restart-apply-confirmation-preserved` after the final restart. A replay persists its own
  truthful answer and creates zero tasks (`restart-early-replay-zero-new-tasks`).
- Renderer proof: `src/renderer/tests/taskBatchContinuityPersistence.test.ts` drives the REAL
  controller + executor and asserts the stored rows (3/3).

### 9.2 Replay identity hardening (Rust persistence boundary)

- **LIKE escaping.** `_` is a LIKE wildcard and is legal in a batch id, so `batch-a_b` could match
  `batch-aXb`. The replay query now escapes `\`, `%` and `_` and declares `ESCAPE '\'`.
- **A reused id may return only its own rows.** Replay compares the requested titles with the
  stored rows; a same-length different task set is REFUSED rather than silently returning another
  batch's rows.
- **Batch-index ordering.** Replayed rows are ordered by `metadata.batchIndex`, not `sort_order`,
  so a drag-reorder cannot map an approved item to a different task.
- **Project scope.** The identity query filters `project_id`, so the same id in two projects
  creates in both (never a cross-project replay).

Tests (Rust `commands::entities::task_create_batch_tests`, **12/12**):
`a_replay_cannot_return_a_different_task_set`,
`an_underscore_in_a_batch_id_is_not_a_like_wildcard`,
`a_replay_returns_rows_in_batch_index_order_after_a_reorder`,
`concurrent_identical_batches_create_exactly_one_set`,
`concurrent_distinct_batches_both_persist`,
`the_same_task_set_in_two_projects_creates_in_both`, plus the original atomicity, frozen,
unknown-project, oversized and invalid-date cases.

### 9.3 Partial-success contract (explicit)

Task items are **independent**; the approved set is not treated as indivisible. Every request is
validated first; the native transaction is atomic over the ACCEPTED subset; a blocked or ambiguous
item is named and never silently dropped; an `already_exists` row is skipped, never duplicated.
`metadata.taskBatch` reports `createdCount`, `existingCount` and `blockedCount` from the database
result. Zero created means `notApplied` and the "Nothing was changed." contract sentence. The
native run proves both halves: ambiguous owner (1 created / 1 blocked), impossible date (1 / 1),
and a fully refused approval (0 created).

### 9.4 Closeout gates

- Native **76/76** on unbundled `C4FC0635…478C6` (isolated DB/profile, deterministic fixture).
- Rust `task_create_batch_tests` **12/12**, `--test-threads=1`.
- Focused renderer batch suites **48/48** (`taskBatch`, `taskBatchAuthority`,
  `taskBatchPlanning`, `taskBatchContinuityPersistence`).
- `tsc` 0 errors; changed-file ESLint 0 errors (only the standing `no-explicit-any` warnings).
- Native harness integrity: an exception is now counted as a FAILURE. The first run aborted in
  Phase H2 and still printed "0 failure(s)"; that is fixed.

### 9.6 Final re-run on the 3.79.40-rc.1 release binary

The same harness was re-run on the final release-candidate binary (3.79.40-rc.1, schema 45),
SHA-256 `D9ED73854CBE3BEBA9FD80331DDEEAC243D123730BB435FB130912317D09EEFE`: **76 assertions,
0 failures**. The batch write path is unchanged by the durable-report and text-index work, and
this proves it still works on the final source. The committed Part A evidence (on
`C4FC0635…478C6`) remains the record for that increment; the JSON beside this report is the
final release re-run.

### 9.5 Remaining limits (unchanged)

- Titles/owners/dates must be in the user's own words in a DIRECT batch; a paraphrase is refused.
- A stated count with no concrete items becomes a PLAN, by design.
- An approval that is partially blocked creates the valid subset (per-item truth); it is not an
  all-or-nothing set.
- Local 4B batch quality is unmeasured; the model boundary is the deterministic fixture.
- A changed field is a new batch; the unchanged sibling is skipped as an existing row.
- No live provider was contacted; no installer was built or installed; production is untouched.
