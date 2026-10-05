# ATLAS RUNTIME — TARGET ARCHITECTURE & IMPLEMENTATION PLAN (Stage A, Phases 21–22)

**Companion to:** `docs/ATLAS_RUNTIME_AS_IS_AUDIT.md`
> **HISTORICAL — FROZEN STAGE-A PLAN (baseline v3.79.9).** This is the Stage-A plan; it is not the
> current runtime description. For current state see
> [`ATLAS_RUNTIME_CURRENT_STATE.md`](ATLAS_RUNTIME_CURRENT_STATE.md); for the frozen Stage-6
> specification see
> [`ATLAS_RUNTIME_STAGE6_TARGET_ARCHITECTURE.md`](ATLAS_RUNTIME_STAGE6_TARGET_ARCHITECTURE.md).
> Kept for history.

**Status:** plan only. **No production code is proposed to change in Stage A.**
**Audited baseline:** v3.79.9, commit `8f93b78` (tree clean).

---

## 1. TARGET ARCHITECTURE (minimal)

The audit found that the target shape **already exists**; the work is to extend it, not to
build parallel machinery. The one diagram below names existing owners, and marks the few
genuine additions with **[+]**. Nothing here replaces the deterministic authority model.

```
USER
 ↓
DETERMINISTIC CONTEXT ENGINE            agentController.buildAssistantPrompt
   (federated today: 8 producers)       + assistant/contextEngine, assistantSituation,
                                        workingSet, surface context, Library project scope
   [+] one explicit "turn context" object carrying current object / selected row / surface
 ↓
ATLAS MODEL / REASONING                 provider factory + bounded reasoning profile
 ↓
SEMANTIC INTENT / LIGHTWEIGHT PLAN      intent.ts, capability.ts, routing.ts, toolSelection.ts
   [+] classifyTurn honours negation + interrogation (no new module — fix in place)
   [+] a durable, minimal turn "objective" record (reuse assistant_focus / proposals)
 ↓
SEMANTIC APPLICATION CAPABILITY LAYER   toolSchemas.ts + toolCatalog.ts + writeEnvelope.ts
   [+] schema corrections; [+] compare_revisions; [+] decision tool; proposal visibility
 ↓
DETERMINISTIC RESOLUTION + AUTHORITY    targetResolution.ts, projectAuthority.ts,
                                        projectLifecycle.ts, writeEnvelope.ts
   [+] close the project-container lifecycle bypass
 ↓
APPROVAL IF REQUIRED                    actionProposals / pendingProposals / approval cards
   [+] durable pending confirmation (no new table — reuse proposals/focus)
 ↓
EXECUTOR                                toolExecutor.execute (ONE entry point)
 ↓
VERIFIER / READ-BACK                    artifacts.rs CAS + read-back; [+] register re-read;
                                        [+] structured ToolResult fields
 ↓
NORMALIZED SEMANTIC RESULT              [+] ToolResult gains status/target/revision/
                                        readBackVerified/error codes (additive; prose kept)
 ↓
ATLAS RESPONSE                          verificationConfirmation.ts, claimCheck.ts
```

**Design rules for every addition:** extend the canonical owner; never add a second writer,
resolver, authority check or memory store; the model keeps language/judgement and never gains
an id, a path, or a mutation.

---

## 2. PER-COMPONENT DECISIONS (Phase 21)

| Proposed change | Existing code insufficient because | Extend / replace | Compatibility | Authority impact | Migration | Testing |
|---|---|---|---|---|---|---|
| **A. Negation/interrogation in `classifyTurn`** | `intent.verb`/`writeKind` are computed on raw text; `routeCapability`'s canonical fallback trusts them | **Extend** `intent.ts` (and let `capability.ts:1110-1118` consume a negation-aware verb) | Pure functions; new behaviour only for negated/interrogative text | Tightens (fewer unauthorised writes) | none | unit replay of cases 6/9/13 + existing intent/capability suites |
| **B. Current-object referent** | No selected Task/RFI/Risk/Decision state; demonstratives never resolved | **Extend** `entityPreflight` + `SurfaceContext` (add optional current row id/type from the page) | Additive optional field | None (context, never authority; writes still resolve) | none | unit + native |
| **C. Global-chat surface context** | `ChatInterface` passes no `artifactId`/docs; `SurfaceContext` unused there | **Extend** `ChatInterface` to pass the same `SurfaceContext` the Notebook does | Additive | Context only | none | native |
| **D. Project-container lifecycle closure** | `project` register excluded from `PROJECT_SCOPED_REGISTERS`; handlers call scope-only check | **Extend** `turnPolicy.ts`/`toolExecutor.ts` to gate `update_project`, `update_project_profile`, `delete_project` on `blockMutationForProjectId` | Additive gate; may refuse previously allowed writes to frozen projects (intended) | Strengthens | none | unit + native repro on a frozen project |
| **E. `ToolResult` structured fields** | No `status`/`target`/`revision`/`readBackVerified`/error code; codes flattened | **Extend** `ToolResult` (additive optional fields) and surface a bounded summary in the tool loop | Additive; existing consumers ignore unknown fields | None | none | unit + existing suites (source assertions) |
| **F. Register read-back** | Uses the returned row only | **Extend** the affected handlers to re-read and compare | Additive | None | none | unit + native |
| **G. Durable workflow structure** | Only ids (working set) + a 12 h pointer (focus); pending confirmations in-memory | **Extend** `assistant_focus` / `atlas_action_proposals` — do **not** add a plan table | Additive fields on existing stores | None (proposals still require approval) | small (additive columns in `app_state` JSON or reuse) | unit + restart/navigation native |
| **H. Archive retrieval boundary + soft-delete** | Archived still retrieved; delete unresolvable/orphaned | **Extend** `knowledge.rs` semantic search + evidence collector with an archived filter; add restore/soft-delete | Changes retrieval results for archived rows (intended) | None | likely none (metadata already present) | unit + native |
| **I. Epistemic assertion field** | Vocabulary transient; artifacts have no field | **Extend** `evidence/types.ts` + `artifacts/blocks.ts` + Rust `validate_blocks` + `renderModel` | Additive optional field | None | none (JSON block) | unit + native |
| **J. Memory consolidation** | 5 duplications, 2 dead paths | **Remove/quarantine dead paths; designate one owner per concern** | Deleting dead code only | None | possibly a small `app_state` cleanup | unit + backup drill |

**Explicitly NOT proposed:** a new memory store; a new executor; a new context builder that
replaces the federated one; a new authority system; moving any deterministic safety rule into
prompt text; hardcoding project names into runtime.

---

## 3. IMPLEMENTATION PLAN (Phase 22) — ordered by the audit, not by the brief's suggestion

The brief suggested Context → Capabilities → Planner → Verifier → Failure → Evidence →
Memory. The audit re-orders slightly: **request semantics and the one authority closure come
first**, because they are deterministic, tiny, and they prevent the later, wider work from
being built on a router that can be talked into a forbidden write.

### Stage 1 — Request semantics & authority closure (small, foundational)

**Objective:** make the deterministic router respect negation and interrogation, and close the
project-container lifecycle bypass; fix the baseline fixture.

- **Gap solved:** naturalness cases 6/9/13; lifecycle bypass on `update_project` /
  `update_project_profile` / `delete_project`; the failing `harnessLifecycle` fixture.
- **Existing components touched:** `atlasRuntime/intent.ts` (`classifyTurn`; add a
  negation/interrogation pass shared with `capability.ts`'s existing `positiveRequestText`
  logic), `atlasRuntime/capability.ts:1110-1118` (consume the corrected verb),
  `atlasRuntime/turnPolicy.ts` + `toolExecutor.ts` (gate project-container writes on
  `blockMutationForProjectId`), `src/renderer/tests/harnessLifecycle.test.ts` (record the new
  harness).
- **Files likely affected:** the four above + their tests.
- **Invariants:** no new authority; the gate only ever *refuses*; reference-only behaviours
  untouched; "Nothing was changed." wording preserved.
- **Migrations:** none.
- **Tests:** replay cases 6/9/13 through `classifyTurn`+`routeCapability`+`deriveWriteEnvelope`;
  a frozen-project native/unit repro for `update_project`/`delete_project`; ensure
  `hasExplicitWriteRequest`/`isReviewOnlyTurn` still classify legitimate writes.
- **Native acceptance:** extend `lifecycle-ui.mjs` to attempt a project status change on a
  frozen project and assert refusal.
- **Rollback risk:** low. The gate could over-refuse a legitimate project rename while
  frozen — that is the intended lifecycle semantics; confirm with the product owner.
- **Release scope:** patch bump; single focused fix.

### Stage 2 — Current-object grounding & deixis (medium)

**Objective:** give the app a deterministic referent for "this / that / the document I have
open / the image I selected", including in global chat, and a selected canonical row.

- **Gap solved:** cases 7, 10, 12 (global), and the general demonstrative gap.
- **Existing components touched:** `SurfaceContext` (`capability.ts`), `ChatInterface.tsx`
  (pass surface), `entityPreflight.ts` (accept an app-supplied current row), the relevant
  register pages (publish the selected row), `assistant/workingMemory.ts` (carry the current
  object).
- **Files likely affected:** context/surface plumbing + register pages.
- **Invariants:** the current object is CONTEXT, never authority; writes still resolve through
  `targetResolution`/`targetResolution`-equivalent; cross-project refusal unchanged.
- **Migrations:** none (context only; working-memory is `app_state` JSON).
- **Tests:** unit for surface→preflight→resolution; native "this" behaviour on each surface.
- **Native acceptance:** extend the Atlas suite with "Update the document I have open" in
  global chat and "Update this risk" with a risk row selected.
- **Rollback risk:** medium (UI plumbing). Keep the field optional and default off.
- **Release scope:** patch/minor within the programme.

### Stage 3 — Semantic capability normalization (medium)

**Objective:** make the advertised contract match the executor and add the genuinely missing
capabilities.

- **Gap solved:** `update_task.required:['id']`; no `compare_revisions`; no decision tool; no
  proposal-cancel; proposal visibility to chat.
- **Existing components touched:** `toolSchemas.ts` (fix `update_task`; add/compare/cancel/
  decision as **thin wrappers over existing executor paths**), `toolExecutor.ts`,
  `toolCatalog.ts` (auto-generated), `autonomousAgent/types.ts` whitelist if the loop should
  use any.
- **Files likely affected:** schemas + executor + tests.
- **Invariants:** one executor; local stays a strict subset; new tools resolve through the
  existing resolver; `toolInvariant` advertised ⊆ gate ⊆ implemented and
  `loopToolReachability` must pass.
- **Migrations:** none (compare/decision read existing tables/artifacts).
- **Tests:** `registerTargeting`, `assistantCoverage`, `toolInvariant`,
  `registerStatusParity`.
- **Native acceptance:** create/update by title in one turn without a prior `list_tasks`.
- **Rollback risk:** low.
- **Release scope:** one patch release.

### Stage 4 — Durable workflow continuation (medium/large)

**Objective:** make "add that to this", "create the RFIs you proposed", "continue where we
left off" work from durable structure, not conversation prose.

- **Gap solved:** cases 2 (referent), 5, 10, 14, 15; pending-confirmation loss on restart.
- **Existing components touched:** `assistant/workingMemory.ts` (add a bounded `lastAnalysis`
  / `objective` pointer with provenance), `atlas_action_proposals` (surface pending proposals
  to chat, not just a count), `agentController` pending-confirmation map (persist via the
  existing proposals store), `atlasRuntime/artifactTurnChain.ts` (extend continuity).
- **Files likely affected:** assistant memory + proposals + controller.
- **Invariants:** proposals still require approval; a stored analysis is NOT canonical truth;
  memory never overrides register state; no new memory store (extend existing).
- **Migrations:** prefer **no new table** — reuse `app_state` JSON keys already owned by
  `workingMemory`/proposals. A migration is only justified if a relational query is genuinely
  needed.
- **Tests:** unit for objective/analysis persistence and proposal surfacing; restart/navigation
  native.
- **Native acceptance:** 4-turn sequence (analyse → add → propose → create first two) across a
  restart.
- **Rollback risk:** medium; gate the new context block behind a bounded budget and degrade to
  today's behaviour.
- **Release scope:** programme release.

### Stage 5 — Verifier strengthening & normalized results (medium)

**Objective:** surface verification and failure as structure the model can replan from, and
make register writes verifiably persisted.

- **Gap solved:** §12 (codes flattened), §13 (no `status`/`readBackVerified`), §10 (register
  read-back partial), stale-revision indistinguishability.
- **Existing components touched:** `toolExecutor.ts` (`ToolResult` fields; register re-read),
  `toolOutcome.ts` (`wasApplied('')` and prefix dependence), `artifacts/editOps.ts`/
  `service.ts` (propagate `ApplyFailure` codes), `visionInput.ts`/`vision/reader.ts`
  (`VisualUnavailableCode`/`VisionOutputError.code`), `agentController.ts` (include a bounded
  structured result in the follow-up prompt).
- **Files likely affected:** executor + outcome + the tool loop.
- **Invariants:** `wasApplied()` remains the single success predicate; unknown shapes still
  count as applied; the prose contract sentence stays; no weakening of the refusal contract.
- **Migrations:** none.
- **Tests:** unit for each code path + a guard that a reworded raw error cannot read as
  applied; register re-read tests.
- **Native acceptance:** stale-revision edit shows a distinct, actionable message.
- **Rollback risk:** low (additive fields; keep prose).
- **Release scope:** one patch release.

### Stage 6 — Archive boundary & epistemic assertion (medium)

**Objective:** make archive a real retrieval boundary without destroying evidence; add a small
app-validated epistemic field to observations.

- **Gap solved:** §17 (archive still retrieved; delete destructive); §15 (transient 3/5
  states; no artifact field).
- **Existing components touched:** `knowledge.rs` semantic search + `evidence/collect.ts`
  (archived filter), `digestService.ts` (soft-delete/restore), `artifacts/blocks.ts` +
  `validate_blocks` + `renderModel.ts` + `evidence/types.ts` (assertion field).
- **Files likely affected:** Rust knowledge + TS evidence/artifacts.
- **Invariants:** archived evidence stays project-authorised and resolvable for native vision
  by explicit id; no model-authored certainty without schema validation; document text
  authorises nothing.
- **Migrations:** none for the assertion (block JSON); soft-delete uses existing metadata or a
  small additive column.
- **Tests:** unit for the filter and the assertion validation; native archive→retrieve→restore.
- **Native acceptance:** archive an image, confirm it leaves active retrieval but native vision
  still resolves it by id; delete → recover.
- **Rollback risk:** medium (retrieval behaviour change); default archived docs out of active
  retrieval only after the restore path exists.
- **Release scope:** programme release.

### Stage 7 — Memory anti-drift consolidation (medium; must not add a store)

**Objective:** leave ONE owner per memory concern; remove dead paths.

- **Gap solved:** §3/§25 duplications and dead code.
- **Existing components touched:** `livingProjectBrief.ts` (decide DB vs localStorage owner; fix
  the dead DB read path), `projectStateManager.ts` (remove dead decision/action payloads),
  `agentController.ts`/`ai_conversations` (`history_summary`), `useAiConversationStore` vs
  SQLite conversation store, the decision-record duplication.
- **Files likely affected:** the above + `durableState.test.ts`-style guards.
- **Invariants:** records live in the database; preferences may stay in the browser; removing a
  duplicate must not lose data; assistant memory never overrides canonical truth.
- **Migrations:** a small `app_state`/conversation cleanup only if a dead column or duplicate
  copy must be retired.
- **Tests:** a guard enumerating localStorage keys and asserting no user record is browser-only;
  backup drill.
- **Native acceptance:** restart shows the same brief/decisions as before.
- **Rollback risk:** medium (data migration); snapshot first; the restore drill is the gate.
- **Release scope:** programme release.

---

## 4. RECOMMENDED FIRST IMPLEMENTATION RELEASE

**Stage 1 — Request semantics & authority closure.**

It is the smallest change with the highest naturalness value and the only *authority* gap
found; it is entirely deterministic (pure functions + one gate), needs no schema or migration,
and it makes every later stage safe to build. It contains:

1. Negation/interrogation respect in `classifyTurn` (fix cases 6/9/13).
2. Project-container lifecycle gate closure.
3. `harnessLifecycle` fixture correction (restore the baseline to green).

Do not start Stage 2+ until Stage 1 is reviewed and the authority invariant "Frozen/Closed/
unknown applies to every project write" is re-proved by a native repro.

---

## 5. WHAT THIS PLAN DELIBERATELY DOES NOT DO

- No new memory system, no generic vector store, no self-modifying prompt memory.
- No new executor, planner engine, or second authority path.
- No model DB write authority; no model-generated canonical ids; no edit→create fallback.
- No chain-of-thought exposure; no "ChatGPT-like" claims from wording alone.
- No copying of AGPL code; no external dependency.
- No project-specific names in generic runtime.

---

## 6. STOP GATE

Stage A ends here. Stage B (implementation) must not begin until the user explicitly approves
the audit, the scorecard, and the recommended first release.
