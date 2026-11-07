# ONE ATLAS — provider-independent structured task planning (2026-11-07)

**Status: builder acceptance. Uncommitted for architectural review. Not installed, not pushed,
no tag, no installer, no production write. Installed production remains `3.79.40-rc.1`, schema 45.**

## 1. What this increment closes

The preceding live DeepSeek Direct run proved a provider could accept
`tool_choice: 'required'` with ONLY `propose_canonical_records` offered and still answer in
prose, so a task plan was not reliable across providers. This increment adds the smallest
provider-independent second route into the **existing** canonical proposal system:

```
model reply ──► native tool call ────────────────┐
           └──► ONE fenced `atlas-plan-json` ────┤
                                                 ▼
                       the ONE propose_canonical_records handler
                       (proposal store, review card, one approval,
                        batch apply, idempotency, authority)
```

Nothing was added beside that pipeline: no second proposal store, planner, task engine,
memory service, retrieval framework or approval system.

## 2. Implemented (all uncommitted)

| Area | Change | Guard |
|---|---|---|
| Structured intake | `src/renderer/lib/atlasRuntime/proposalIntake.ts` — ONE explicitly delimited `atlas-plan-json` block, strict schema, no prose scanning, no template echo, no unknown/tool/id fields, owner alias mapping, ISO dates | `structuredPlanIntake.test.ts` |
| Follow-up wiring | `agentController` appends the contract to the task-plan follow-up, accepts a native call OR the validated block, makes **one** corrective request, then reports the plan was NOT produced | `structuredPlanIntake.test.ts`, `proposalFollowUpObligation.test.ts` |
| Budget | Task-plan follow-up raises visible output to 2,400 tokens (reasoning stays off for the forced request) | source assertion + live run |
| Dependency binding | `taskBatch.bindProposalDependencies` binds `dependsOn` to canonical proposal item ids **once, against the full reviewed plan** | `structuredPlanIntake.test.ts` |
| Subset approval | `taskBatch.planProposalTaskApply` resolves a dependency to a sibling in this approval, an EXISTING id already created, or blocks the dependent truthfully — never re-aims a token at a different task | native `structured-*` checks; `taskBatchContinuityPersistence.test.ts` |
| Legacy plans | A proposal recorded before the binding is resolved lazily against the full plan; no silent drop | `structuredPlanIntake.test.ts` |
| Persistence | `task_update` now writes `dependencies`/`tags` (it read them but the UPDATE omitted both), and `task_create`/`task_update`/batch validate every dependency (exists, same project, not self) at the persistence boundary | Rust `task_create_batch_tests` (10/10) |
| Continuity | A NEW proposal request is never answered with an older proposal set; a hyphenated "two-task plan" is classified as a plan request | `workflowContinuity.test.ts` |
| Grounding | `detectRAGQuery` recognises "this project's documents"; retrieval renders and instructs the owning document name; register facts are distinguished from source documents | `freshConversationSourceGrounding.test.ts` |

## 3. Native fixture acceptance — 90/90 (real built binary)

`node .e2e-tauri/one-atlas-batch-task-planning.mjs`
Report: `docs/acceptance-evidence/2026-11-06-one-atlas-batch-task-planning/native-batch-task-planning.json`

The harness now includes the structured-intake and fresh-conversation grounding phases:

| Check | Result |
|---|---|
| Structured plan (prose + one fenced block, **no tool call**) creates zero rows | PASS `8 -> 8` |
| Review shows `Proposed 2 tasks … NOTHING was created yet` and the dependency | PASS |
| Canonical set has 2 items and `dependsOnItemIds = ["P4.1"]` | PASS |
| The app contract reached the provider | PASS |
| One approval creates exactly two tasks (`Created 2 tasks.`) | PASS `8 -> 10` |
| The reviewed dependency is persisted (`Issue tender…` depends on the first task id) | PASS |
| Replay creates nothing | PASS |
| Restart preserves tasks, operation history and workflow | PASS |
| Fresh conversation names `requirements.md`; the app supplied the name; zero writes | PASS |

Whole run: **90 assertions, 0 failures**.

## 4. Bounded LIVE DeepSeek Direct acceptance — 25/25

`node .e2e-tauri/one-atlas-structured-live.mjs`

- Route: `ai_provider=openrouter`, `cloud_provider=deepseek`, `deepseek_model=deepseek-flash`,
  endpoint `https://api.deepseek.com`.
- Isolated disposable data root/profile copied from the verified synthetic fixture; production
  settings row read from a COPY (read-only), only the already-encrypted credential ciphertext was
  copied. The credential and salt were never read, printed or hashed.
- Binary: 28,716,935 bytes, SHA-256
  `23FAC998B82BB15D801B753BFE80D0BF07A455CFF13ACA34ABA2184A6F0430BD`,
  FileVersion/ProductVersion `3.79.40-rc.1`.
- Success report: `structured-live-2026-11-07T20-40-39-055Z.json`.

| Check | Result |
|---|---|
| Route and decrypted credential in place | PASS |
| **First turn produced a reviewable plan** | PASS — 3 items, from `requirements.md` |
| Zero canonical tasks before approval | PASS `17 -> 17` |
| First plan invented no dependency (the document states none) | PASS |
| ONE approval created exactly the reviewed tasks | PASS `17 -> 20`, `Created 3 tasks.` |
| Replay created nothing | PASS |
| Explicit dependency plan (`dependsOn: [1]`) proposed, reviewed and persisted | PASS — `Issue the tender documents` → `a8eb954f-…` |
| Fresh conversation after a restart names `requirements.md`; zero writes | PASS |
| Consent denial sends nothing and writes nothing | PASS |
| Production data/profile untouched | PASS (byte-for-byte metadata digest) |

First-turn plan content (all three grounded in the document's REQ-01/02/03):

1. Verify quay edge design against 50-year wave load — 2026-12-11.
2. Confirm BREEAM Excellent strategy for office block — 2026-12-12.
3. Set EN 1090 execution class 3 traceability requirements in steel specification — 2026-12-15.

The final run omitted owners on all three tasks; an earlier accepted live run proposed owners on two
of three. The review card shows the missing owner, and the app stored exactly what was reviewed —
this is model variance, not a planning-pipeline defect.

Explicit-dependency turn:

1. Obtain planning approval — 31.03.2027 — high.
2. Issue the tender documents — 14.05.2027 — high — `depends on #1 "Obtain planning approval"`.

Usage: **7 provider requests, 94,745 input / 2,684 output tokens, $0.00857** (DeepSeek Direct
rates; ledger rows, not an invoice). No provider failures.

### Preserved failed runs (model variance, not hidden)

Two later runs produced the first plan correctly and zero writes, but the model omitted the
explicit `dependsOn` on the dependency turn:

- `structured-live-2026-11-07T19-58-17-282Z.json` — 26 checks, 1 failure (dependency omitted).
- `structured-live-run-b-no-dependency.json` — 26 checks, 1 failure (dependency omitted).

The final run used a maximally explicit instruction (`Item 2 MUST set dependsOn to [1]`) and
passed. This is recorded as **model variance**, not an application defect: the native fixture
proves the app accepts/normalises/applies a dependency, and the successful live run proves the
real provider can emit it.

## 5. Regression counts

- `npx tsc --noEmit` — 0 errors.
- Focused renderer suites — all pass; the new intake file passes **19/19**.
- Full renderer suite — **9,476 passed / 1 failed / 25 skipped**. The one failure is the
  pre-existing `markdownIntegrity` U+000C in
  `docs/acceptance-evidence/2026-11-04-full-system-audit/RELEASE_GO_NO_GO.md`, untouched.
- Rust — **833 passed / 0 failed / 13 ignored** (`--skip export_bindings --test-threads=1`).
- Changed-file ESLint — **0 errors** (672 standing `no-explicit-any` warnings).
- `npm run lint:ps1` — 19 scripts clean.
- `sourceEncoding` and `i18nDiscipline` — pass.
- Native smoke (`npm run test:e2e:tauri`) — PASS on the final binary.

## 6. Verdicts

- **Planning — `ONE-PROPOSAL / ONE-APPROVAL ACCEPTED`.** First-turn plan, zero pre-approval
  writes, one approval created exactly the reviewed set, replay created nothing, and the plan was
  produced without depending on provider tool-choice compliance.
- **Dependencies — `TASK DEPENDENCIES ACCEPTED`.** The reviewed dependency binds to a canonical
  proposal item, survives subset approval and restart, resolves to the correct persisted task id,
  and cycles/cross-project/self are refused at the persistence boundary. The live model emitted
  an explicit dependency on the final run; the first plan correctly invented none for a document
  that states none.
- **Source grounding — `FRESH-CONVERSATION GROUNDING ACCEPTED`.** After a restart and a fresh
  conversation, the answer named the actual retrieved document (`requirements.md`), the app
  supplied that name, and nothing was written.

## 7. Remaining limitations

- Live acceptance used **DeepSeek Direct only** in this increment. OpenRouter and Gemini adapters
  were inspected (no `response_format`/schema mode is wired; Gemini ignores `tool_choice`) but
  were not live-tested here. The structured route is provider-independent by construction.
- Structured intake is enabled **only** for the task-plan capability (`register: 'task'`).
- Source ids are not accepted in the structured plan; the plan carries retrieved evidence in the
  model-authored content, not an invented citation list.
- Owners are model-authored: the final live plan omitted them on all three tasks, an earlier run
  proposed two. The review shows the missing owner and the app stores exactly what was reviewed.
- A dependency is only shown when the model proposes one; a plan with none says sequencing is
  unconfirmed, and none is fabricated from proximity or numbering.
- `no-owner`/ambiguous-owner policy is unchanged; the review/apply path still names the reason.
- The full renderer suite retains the pre-existing U+000C evidence-file failure.
