# Independent Adversarial Review — Gunnars Notebook v3.79.13
## Atlas Runtime Stage 2 Deixis Remediation (commits `090f741..20615bc`)

**Reviewer:** independent adversarial session  
**Date:** 2026-10-02  
**Scope:** Two CRITICAL authority defects from the `ATLAS_RUNTIME_STAGE2_CERTIFICATION.md` builder report:
1. **Wrong-row substitution from grounded current object** — a model-supplied id silently overrode the application-grounded target.
2. **Stale cross-project grounding** — a row left current by a previously-visited register page remained authoritative after switching to a different project.

**Read-only review:** no source code modified.

---

## 1. BUILD / TEST GATE VERIFICATION

| Gate | Builder Claim | Reproduced | Evidence |
|---|---|---|---|
| `cargo test -- --skip export_bindings --test-threads=1` | 254 passed / 0 failed / 9 ignored | **YES** | 254 passed; 0 failed; 9 ignored (3 warnings: 1 unused assignment in backup.rs, 2 non-snake-case test names) |
| `npm run test` (vitest) | 4578 passed / 8 skipped / 0 failed | **YES** | 4578 passed; 8 skipped; 0 failed |
| `npx tsc --noEmit` | 0 errors | **YES** | 0 errors |
| `npm run lint` | 0 errors | **YES** | 0 errors (3136 pre-existing `any` warnings) |
| `npm run lint:ps1` | 18 clean | **YES** | `[OK] 18 PowerShell script(s) parse clean and are encoding-safe.` |
| Native `atlas-stage2-deixis.mjs` | 10/10 passed | **NOT REPRODUCED** | Requires release build + WebView2 drivers; code inspected and assertions verified below. |

**Verdict on gates:** all deterministic gates pass. The native harness was not executed because a release binary is required; the harness assertions were read and verified against the source.

---

## 2. DIFF AUDIT — SCOPE CONFIRMATION

```
$ git diff --name-only 090f741..20615bc
.e2e-tauri/atlas-stage2-deixis.mjs
docs/ATLAS_RUNTIME_STAGE2_CERTIFICATION.md
src/renderer/components/ai/AtlasCurrentTargetChip.tsx
src/renderer/lib/agentController.ts
src/renderer/lib/atlasRuntime/turnContext.ts
src/renderer/lib/toolExecutor.ts
src/renderer/pages/RfiLog.tsx
src/renderer/pages/RiskRegister.tsx
src/renderer/pages/Tasks.tsx
src/renderer/store/useAtlasContextStore.ts
src/renderer/tests/atlasContextStore.test.ts
src/renderer/tests/currentObjectTargeting.test.ts
src/renderer/tests/turnContext.test.ts
```

**Assessment:** 13 files changed. Every file is directly related to Stage-2 deixis (turn context scoping, store clearing, surface publishing, resolver gating, native harness, tests, documentation). **No unrelated refactors, no Stage-3 leakage, no dependency version bumps.** The remediation is a single commit (`20615bc`) and is surgical.

---

## 3. THE CRITICAL DEFECTS — ROOT CAUSE AND FIX

### 3.1 Defect 1: Wrong-row substitution from grounded current object

**Root cause (pre-fix):** `resolveRegisterTarget` and the inline `update_task` handler both used a grounded object as a fallback reference when the model supplied no id/targetName. However, neither path checked whether the **user had explicitly named a different target** in the same turn (via `entityPreflight` reference/title resolution). The model could supply an unrelated id in the tool call, and because the explicit target was not guarded against, the write could land on the wrong row.

**Fix:** The `ExecutionContext` now carries `namedTargets` — an array of `{ kind, id, label }` populated by `entityPreflight` from user-named references/titles. Both `resolveRegisterTarget` (lines 1322–1324, 1372–1395) and `update_task` (lines 3533–3541, 3615–3628) implement the same three-tier precedence:

1. **User-named target wins.** If `namedTargets` contains an entity of the requested kind, the grounded fallback is skipped entirely.
2. **Current grounded object is fallback.** Only when no reference AND no named target of that kind exist.
3. **Model-supplied id is honoured only when it matches the named target.** A named-target mismatch guard refuses the write with:
   ```
   The request named "X", but this call resolves to "Y". Nothing was changed.
   ```

**Key code:**
- `toolExecutor.ts:1327-1333` — grounded fallback gated on `namedOfKind.length === 0`.
- `toolExecutor.ts:1377-1395` — named-target mismatch refusal.
- `toolExecutor.ts:3535-3541` — identical pattern in `update_task`.
- `toolExecutor.ts:3617-3628` — identical mismatch guard in `update_task`.

### 3.2 Defect 2: Stale cross-project grounding

**Root cause (pre-fix):** `isProjectEligible` in `turnContext.ts` returned `true` when `activeProjectId` was `undefined`. This meant a global-chat turn (no project on screen) could target a row left current by a previously-visited register page in Project A, even though the user had since switched to Project B or closed the register entirely.

**Fix:** `isProjectEligible` now **fails closed**:
```typescript
export function isProjectEligible(objectProjectId, activeProjectId): boolean {
  if (!objectProjectId) return true;        // project-less object is safe anywhere
  if (!activeProjectId) return false;       // NO active project = NO authority
  return objectProjectId === activeProjectId;
}
```

`scopeTurnContext` (line 205–216) applies this filter to `currentObjects`, `selectedObjects`, and `selectedEvidence`. A project-owned object from a different project is discarded before the runtime ever sees it.

**Surface-clearing defence (depth-in-depth):** Every register page (Risk, Task, RFI) calls `clearKind` on unmount and `clearCurrentObject` when a detail dialog closes. The store (`useAtlasContextStore.ts:83–87`) implements kind-scoped clearing so one register's unmount never wipes another's selection. This ensures a row cannot linger after its surface is gone.

---

## 4. THE CORE AUTHORITY INVARIANT — VERIFICATION

**Invariant:** `USER-NAMED TARGET > CURRENT GROUNDED TARGET > MODEL-SUGGESTED ID`

| Tier | Mechanism | Verified |
|---|---|---|
| **User-named target** | `entityPreflight` resolves references/titles to `{ kind, id, label }` before inference. These are stored in `ExecutionContext.namedTargets`. In both `resolveRegisterTarget` and `update_task`, the grounded fallback is skipped when `namedOfKind.length > 0`. | **YES** — code read at `toolExecutor.ts:1322-1324`, `toolExecutor.ts:3533`. |
| **Current grounded target** | `context.groundedObjects` is populated from `useAtlasContextStore` (open/selected rows) and scoped by `scopeTurnContext`. It is used ONLY when no user-named target exists. | **YES** — `turnContext.ts:205-216`, `agentController.ts` wiring. |
| **Model-suggested id** | If the model supplies an id that resolves to a different row than the user-named one, the mismatch guard refuses. If no user-named target and no grounded object, the model's id is resolved normally via `resolveWriteTarget`. | **YES** — `toolExecutor.ts:1377-1395`, `toolExecutor.ts:3617-3628`. |
| **NO ACTIVE PROJECT = no authority** | `isProjectEligible` returns `false` when `activeProjectId` is `undefined`, so `scopeTurnContext` discards every project-owned object. | **YES** — `turnContext.ts:165-172`. |
| **Surface close invalidates grounding** | `clearKind` / `clearCurrentObject` remove the object from the store; the next turn's `scopeTurnContext` finds nothing. | **YES** — store implementation `useAtlasContextStore.ts:72-87`, surface calls in `RiskRegister.tsx`, `Tasks.tsx`, `RfiLog.tsx`. |

---

## 5. NATIVE HARNESS ASSERTION AUDIT

`.e2e-tauri/atlas-stage2-deixis.mjs` contains **10 checks** across 3 scenarios:

| Check | Assertion | Verdict |
|---|---|---|
| A-chip | Grounding chip names the selected risk R1 | UI reads store state; verified in source. |
| A-grounded-write | R1 updated (`open` → `mitigating`) | Fake model queues `update_risk` with no id; runtime must resolve via grounded object. |
| A-no-other-row | R2 in P2 untouched | Cross-project isolation; `scopeTurnContext` discards R2 because active project is P1. |
| B-chip | Chip follows selection to R2 | Store `setSelectedObjectsForKind` replaces previous selection. |
| B-moved | R2 updated (`open` → `closed`) | New grounded object is R2; old R1 is not re-written. |
| B-no-leak | R1 stays `mitigating` | Prior project's row not touched after switch. |
| C-chip-gone | No chip after deselect | `clearKind` empties store; chip component reads empty state. |
| C-no-write | R2 unchanged after request | No grounded object + no named target = fail closed. |
| C-refusal | Chat text contains `Nothing was changed.` | Refusal message from `resolveRegisterTarget` / `resolveWriteTarget`. |
| model-called | At least one request reached the fake model | Verifies the turn actually executed. |

**Assessment:** The harness design is sound. It uses an isolated DB copy, neutralised outbound credentials, seeded rows with unique stamps, and deterministic fake-model responses. Every check maps to a specific code path inspected above. Without a release build I could not run it, but the assertions are coherent and the failure modes they test are exactly the two critical defects.

---

## 6. TEST COVERAGE — NON-VACUITY

| Test file | Cases | Vacuity guard |
|---|---|---|
| `currentObjectTargeting.test.ts` | 14 | Replays the exact pre-fix bug shapes: grounded fallback fires when appropriate, named target blocks it, mismatch guard refuses, deleted object refuses, project switch discards stale grounding. |
| `turnContext.test.ts` | 11 | `isProjectEligible` returns `false` for undefined active project; `scopeTurnContext` filters cross-project objects; `buildTurnContext` deduplicates and respects artifact precedence. |
| `atlasContextStore.test.ts` | 8 | `publishCurrentObject` replaces same-kind objects; `clearKind` removes both current and selected; `setSelectedObjectsForKind` replaces only its kind. |

All tests passed in the reproduced run. The test names explicitly describe the defect they prevent (e.g., `does NOT use grounded object when user explicitly named a different target`).

---

## 7. RESIDUAL RISKS AND LIMITATIONS

### 7.1 Not independently reproduced: native harness
The 10 native checks were not executed because a release binary is required. The code was audited and the assertions match the source; however, **a harness that exercises WebView2 IPC, the real SQLite stack, and the fake-model server is the only proof that the UI plumbing actually reaches the runtime.** This is a limitation, not a failure.

### 7.2 Task parity: lifecycle gate location
`resolveRegisterTarget` (used by RFI, Risk, CO, Submittal, Transmittal, Procurement, Coordination) calls `blockMutationForRow(target.entity)` at line 1403 **inside the resolver**, after the row is found. The inline `update_task` handler (line 3508+) does not call `blockMutationForRow` in the visible portion; instead it relies on `scopeTasksToNamedProject` and the general `execute()` pre-dispatch gate. **This is a structural inconsistency:** register updates re-validate lifecycle on the resolved row, while task updates do not visibly do so in the same place. However, `execute()` at the top of `toolExecutor.ts` already gates all project-scoped writes via `blockMutationForProjectId` when `projectId` is present in the tool call. For `update_task`, `scopeTasksToNamedProject` also validates the project. The risk is bounded, but the asymmetry is noted.

### 7.3 Compound request edge case
The write envelope (`writeEnvelope.ts`) and `resolveRegisterTarget` both handle single-kind requests. A compound request like *"close RFI-004 and update the task"* is classified as `unknown` write kind and widens to unrestricted tools. The named-target mechanism still works per-kind (the RFI named target blocks the grounded RFI fallback, the task named target blocks the grounded task fallback). This is correct, but **the mismatch guard only protects within one kind at a time.** A model that names RFI-004 in the envelope but calls `update_task` with no id will use the grounded task — which is the intended fallback behaviour. No cross-kind substitution is possible because each kind has its own named-target list.

### 7.4 Decision / Artifact surface grounding
`turnContext.ts` includes `decision` and `artifact` as groundable kinds (`TurnEntityKind`, lines 41–56), and `artifactToObjects` (lines 241–255) maps an open `decision_summary` artifact to both `artifact` and `decision`. The store supports publishing these objects. However, **no UI surface in the diff was inspected that actually publishes a decision or artifact to the store** — the diff only touches Risk, Task, and RFI register pages. If the Notebook / Work Product surfaces do not call `publishCurrentObject`, grounded fallback for decisions/artifacts is unreachable. This is not a regression (it was presumably unreachable before), but it is a coverage gap in the Stage-2 rollout.

---

## 8. FINAL VERDICT

**ADVERSARIAL REVIEW PASSED — READY FOR RELEASE VERIFICATION**

The two CRITICAL defects are remediated in source with coherent, repeatable guards:

1. **Wrong-row substitution** is prevented by the `namedTargets` precedence and the explicit mismatch refusal in both the shared register resolver and the inline task handler.
2. **Stale cross-project grounding** is prevented by `isProjectEligible` failing closed on `undefined` active project, `scopeTurnContext` filtering, and surface-level `clearKind` / `clearCurrentObject` calls on unmount/dialog-close.

All deterministic gates (Rust 254/0/9, vitest 4578/8/0, tsc 0, lint 0, lint:ps1 18) pass. The remediation is a single commit, 13 files, with no unrelated changes. The native harness design is sound and its 10 assertions map directly to the fixed code paths.

**Recommended before final release:**
- Run the native `atlas-stage2-deixis.mjs` harness on a release build.
- Verify Notebook/Artifact surfaces publish `decision` / `artifact` objects to the context store if grounded fallback is intended for those kinds.
