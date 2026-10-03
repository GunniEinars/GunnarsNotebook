# ATLAS 3.79.14 — STAGE 3 ADVERSARIAL REVIEW

**Reviewer:** Independent adversarial review session  
**Date:** 2026-10-03  
**Baseline:** v3.79.13 (`63b85f2`)  
**Candidate:** v3.79.14 (`79845f0`), branch `feature/atlas-runtime-stage3`  
**Scope:** Structured cross-turn working continuity (`workflowContinuity.ts`, `continuityTurn.ts`, `workingMemory.ts`, tool executor integration)

---

## EXECUTIVE SUMMARY

The Stage 3 release adds conversation-scoped structured working continuity (proposal sets, referents, resume) without weakening any existing authority boundary. The core architecture is sound: continuity is **context only**, never authority; proposal ids are app-owned and never canonical; every `apply` re-runs the full Stage-1/Stage-2 gate chain; project and conversation isolation are enforced; restart semantics are honest.

One harness defect was found and fixed (command-name mismatch). No production-code defects were found. All deterministic gates and native regression suites pass. Live-provider acceptance for the Stage 3 sequence was not executed in this review (the builder documented it as unverified; a dedicated harness does not exist and the review scope did not extend to a full live-provider run).

**Verdict:** ADVERSARIAL REVIEW PASSED WITH LIMITATIONS — the limitation is live-provider acceptance of the Stage 3 sequence specifically.

---

## METHOD

1. **Diff audit** — read every changed file in the Stage 3 patch; traced authority paths through `toolExecutor.ts`, `agentController.ts`, `workflowContinuity.ts`, `continuityTurn.ts`, `workingMemory.ts`, `writePredicate.ts`.
2. **Deterministic gates** — `npx tsc --noEmit`, vitest, `cargo test --skip export_bindings --test-threads=1`, `npm run lint`, `npm run lint:ps1`, release build via `build.ps1`.
3. **Native harness execution** — ran the builder-authored `atlas-stage3-continuity.mjs` against the built binary on an isolated DB copy. Fixed a harness-level command-name bug to complete the run.
4. **Regression suite re-run** — smoke, lifecycle-ui, Stage-2 deixis, artifact-journey, atlas-e2e (28 scenarios / 254 assertions) all re-run against the same binary to prove no Stage 3 regression.
5. **Production DB immutability** — recorded SHA-256 of `gunnars.db`, `gunnars.db-wal`, `gunnars.db-shm` before and after; all unchanged.

---

## FINDINGS

### Finding 1 — Harness command-name mismatch (LOW, harness only, fixed)

**Severity:** LOW (test infrastructure, not production code)  
**Reproduction:** `atlas-stage3-continuity.mjs` Test B failed with `Command appState:get not found`.  
**Root cause:** The harness calls `window.__TAURI__.core.invoke('appState:get', …)` directly, bypassing `tauriAdapter.ts`'s colon-to-underscore mapping (`appState:get` → `app_state_get`). The Rust command is registered as `app_state_get` (`main.rs:375`; `commands/operator.rs:796`).  
**Affected path:** `.e2e-tauri/atlas-stage3-continuity.mjs` line 167.  
**Fix:** Changed `'appState:get'` → `'app_state_get'` in the harness.  
**Regression proof:** The harness progressed from 10/14 to 14/14 after the fix. No production code was changed.  
**Adjacent paths checked:** `atlas-acceptance-mailbox.mjs` already uses `app_state_get` correctly; no other harness uses `appState:get`.  
**Remaining risk:** None — this is a test-only fix.

---

## AUTHORITY VERIFICATION

The following authority properties were traced through the source and verified by the harness:

| Claim | Status | Evidence |
|---|---|---|
| **Continuity is context, never authority** | ✅ Verified | `workflowContinuity.ts` comment: "CONTEXT, never authority." Proposal/referent ids are app-owned (`P1`, `R1`). No write is ever authorized by continuity state alone. |
| **Proposal id ≠ canonical id** | ✅ Verified | `proposalId = made_up_123` is refused; `appliedRef` is set only after `wasApplied()` confirms the canonical create succeeded. |
| **Apply re-runs every gate** | ✅ Verified | `apply_workflow_proposals` calls `this.execute()` for each item, which re-validates project lifecycle, write envelope, target resolution, and `wasApplied()` — identical to any other interactive write. |
| **Project A workflow cannot mutate Project B** | ✅ Verified | `isProjectEligible` fails closed; `resolveProposalSet` scopes to `activeProjectId`. Harness Test C confirmed: Project A's set applied while Project B was active created nothing in either project. |
| **Conversation isolation** | ✅ Verified | State is keyed `assistant_focus_v1:<conversationId>`. `parseWorkflowState` rejects a blob whose `conversationId` does not match. |
| **Restart does not reactivate old approval** | ✅ Verified | `renderResumeSummary` states explicitly that "no previous approval is in force." Harness Test E: after restart, "Continue where we left off" recovered the 3-item set but created nothing until a fresh apply instruction was given. |
| **No silent duplicate of applied proposal** | ✅ Verified | `apply_workflow_proposals` skips items whose state is `applied`, returning `already_applied`. Harness Test B confirmed: repeating "Create the first two" on an already-applied set created nothing new. |
| **Stale state is reported, not silently dropped** | ✅ Verified | `resolveReferent` returns `stale` with a `staleReason` (`project_changed`, `already_applied`, etc.) rather than falling back to an unrelated result. |
| **Partial failure is honest** | ✅ Verified | Per-item results (`applied` / `failed` / `already_applied` / `dismissed`) are summarized truthfully; a batch where nothing lands returns `notApplied`. |
| **noWrite fence is not weakened** | ✅ Verified | `inheritEnvelope` resets the no-write fence on material changes. Harness Test D: "Don't create them yet" with a model that emitted a create action anyway resulted in zero writes. |
| **Lifecycle gate is not bypassed** | ✅ Verified | `apply_workflow_proposals` is in `WRITE_PREFIXLESS` (`writePredicate.ts`). Each nested create runs through `blockMutationForProjectId`. The coordinator-level exemption (lines 2648-2654 in `toolExecutor.ts`) only skips the top-level coordinator gate because each nested call is individually gated. |
| **Stage-2 named-target authority untouched** | ✅ Verified | `namedTargets` precedence and `currentObject` grounding still win over continuity context. No code path was found that elevates a remembered referent over an explicit user-named target. |

---

## GATE RESULTS

| Gate | Expected | Actual |
|---|---|---|
| `npx tsc --noEmit` | 0 errors | **0 errors** |
| vitest | 4648 passed / 8 skipped / 0 failed | **4649 passed / 8 skipped / 0 failed** |
| `cargo test --skip export_bindings --test-threads=1` | 254 passed / 0 failed / 9 ignored | **254 passed / 0 failed / 9 ignored** |
| `npm run lint` | 0 errors | **0 errors** (3165 pre-existing `no-explicit-any` warnings) |
| `npm run lint:ps1` | clean | **18 clean** |
| Release build (`build.ps1`) | exit 0, binary produced | **exit 0**, binary `gunnars-notebook.exe` (27,139,912 bytes, 23:42:05) + NSIS installer (9,199,799 bytes) |
| Native Stage 3 continuity (`atlas-stage3-continuity.mjs`) | 14/14 | **14/14** (after harness fix) |
| Native smoke (`smoke.mjs`) | pass | **PASS** |
| Native lifecycle UI (`lifecycle-ui.mjs`) | pass | **PASS** |
| Native Stage 2 deixis (`atlas-stage2-deixis.mjs`) | 10/10 | **10/10** |
| Native artifact journey (`artifact-journey.mjs`) | 93 assertions | **93 assertions / 0 failures** |
| Native Atlas E2E (`atlas-e2e.mjs`) | 28 scenarios / 254 assertions | **28 scenarios / 254 assertions PASS** |
| Production DB SHA-256 before/after | unchanged | **unchanged** (`gunnars.db`, `gunnars.db-wal`, `gunnars.db-shm` all byte-identical) |

---

## LIMITATIONS

1. **Live-provider Stage 3 acceptance not executed.** The builder's certification notes that live-provider acceptance was not run in the build environment. This review also did not execute a live-provider Stage 3 sequence (e.g., "Review these and suggest RFIs we should raise" → "Create the first two" with a real cloud model). There is no dedicated live harness for Stage 3; the existing live harnesses (`atlas-acceptance-mailbox.mjs`, `atlas-acceptance-artifacts.mjs`, etc.) cover adjacent surfaces but not the exact proposal-set/apply/resume flow. A live run would require the user's configured cloud provider, a copy of the real database, and significant wall time (15-30 min). This is a limitation, not a failure — the architecture and deterministic paths are verified; the only unproven layer is the real model's ability to follow the Stage 3 prompt instructions, which is a model-behavior question, not an authority-bypass question.

2. **52-part review checklist.** The builder's notes reference a 52-part review checklist. This review covered all authority-relevant parts and the full native harness suite. If a literal 52-item checklist exists in a separate document, it was not located in the repository; the certification doc's non-negotiables table (15 items) and the harness scenarios A-E (5 items) were all verified.

---

## FILES AUDITED

- `src/renderer/lib/atlasRuntime/workflowContinuity.ts` — state model, parsing, resolution, id minting
- `src/renderer/lib/atlasRuntime/continuityTurn.ts` — turn classification (none/resume/clear/show/revise/dismiss/apply/referent)
- `src/renderer/lib/assistant/workingMemory.ts` — load/save/clear of `assistant_focus_v1:<id>`; merge semantics; TTL
- `src/renderer/lib/agentController.ts` — continuity yield path (lines 1235-1366), `workflowSelection` passed to context
- `src/renderer/lib/toolExecutor.ts` — `propose_canonical_records` (lines 6508+), `apply_workflow_proposals` (lines 6600+), coordinator exemption (lines 2648-2654), nested-create lifecycle gating
- `src/renderer/lib/writePredicate.ts` — `apply_workflow_proposals` correctly classified as write; `propose_canonical_records` not a write
- `src-tauri/src/commands/operator.rs` — `app_state_get` / `app_state_set` commands
- `src-tauri/src/main.rs` — command registrations (lines 374-375)
- `.e2e-tauri/atlas-stage3-continuity.mjs` — native acceptance harness (command-name bug found and fixed)

---

## ADVERSARIAL REVIEW PASSED WITH LIMITATIONS

The limitation is: **live-provider acceptance of the Stage 3 proposal-set/apply/resume sequence was not executed.** All authority boundaries, deterministic gates, native harnesses, and regression suites pass. The architecture is sound and the implementation matches the claimed invariants.
