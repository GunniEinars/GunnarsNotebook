# ATLAS RUNTIME — STAGE 3 RELEASE-VERIFICATION RECORD

## Proposal-routing remediation of v3.79.14

**Status:** REMEDIATED — builder gates green — **READY FOR INDEPENDENT ADVERSARIAL RE-REVIEW**
**Date:** 2026-10-03
**Branch:** `feature/atlas-runtime-stage3`
**Stage-3 production baseline:** `79845f00ecb405ae965812526c30af6f53a7b41a` (unchanged history)
**Production remediation commit:** `93fbe14`
**Test commit:** `f735aeb`
**Certification commit:** this record's commit (see §13)
**Original failed run:** `docs/ATLAS_3_79_14_STAGE3_RELEASE_BLOCKER.md` (preserved, not erased)
**Independent review of the failed candidate:** `docs/ATLAS_3_79_14_STAGE3_ADVERSARIAL_REVIEW.md` (preserved)

> This is a BUILDER record. It is not an independent review and does not certify
> the release. It records a defect, the exact fix, and the evidence produced. The
> independent reviewer decides whether v3.79.14 may be frozen/tagged.

---

## 1. The blocker (unchanged history)

The first live-provider Stage-3 acceptance failed against production commit
`79845f0`, real Gemini Direct (`gemini-3.1-flash-lite`), real WebView2 runtime:

> "Leggðu til þrjú RFI út frá þessum upplýsingum."

Expected: a structured Stage-3 proposal set, zero canonical RFIs.
Actual: no proposal set, and the model called **`create_rfi` ×3**. The rows were
refused only because the model happened to target a **Frozen** project —
safety by luck, not by design. v3.79.14 was NOT tagged.

## 2. Root cause (traced, exact)

`atlasRuntime/capability.ts` had **no proposal capability**, and
`atlasRuntime/intent.ts` had **no proposal intent**. Tracing the exact prompt
through `classifyTurn` → `routeCapability` → `deriveWriteEnvelope`:

- `classifyTurn("Leggðu til þrjú RFI …")` → `verb: 'converse'`, `writeKind:
  'unknown'`, registers `{rfi}`;
- `routeCapability` fell through to `answer_in_chat` "no durable product or
  register change was requested";
- `deriveWriteEnvelope` then produced an **`unrestricted: true`** envelope —
  which authorises *any* write.

So proposal language was neither an intent nor a capability, and the application
left canonical-create authority to the model. `propose_canonical_records` existed
and was advertised; nothing deterministic chose it.

(The blocker report's one-line summary said the turn routed to
`create_canonical_records` with `writeKind: create`. The module-level trace above
is the accurate verdict; `unrestricted` is the more dangerous reading, and the
fix closes both.)

## 3. Remediation (production)

| File | Change |
|---|---|
| `atlasRuntime/intent.ts` | `TurnIntent.proposal` + `proposalRegister`, from a new **clause-scoped** `detectProposal()`: an explicit proposal verb AND a canonical register (rfi, risk, task, deliverable, submittal, transmittal, change order) in the SAME clause. Excludes durable work products, past-action questions and advisory questions. |
| `atlasRuntime/capability.ts` | New target `propose_canonical_records`, routed BEFORE the no-write and canonical branches; `renderCapabilityForPrompt` instructs `propose_canonical_records` and forbids every `create_*`; `envelopeHintFor` emits `proposalOnly`. |
| `atlasRuntime/writeEnvelope.ts` | `proposalOnly`, enforced before `unrestricted` — refuses every canonical write on a proposal turn. Survives every widening rule exactly like `noWrite`. |
| `atlasRuntime/toolSelection.ts` | `applyNoWriteConstraint` now also strips every write tool on a proposal turn; `propose_canonical_records` is a read and stays. |
| `toolExecutor.ts` | The `apply_workflow_proposals` coordinator is enveloped under `noWrite` **or** `proposalOnly`, so a proposal turn can never apply a set. Every nested create is gated individually anyway. |
| `agentController.ts` | The regex CRUD fast path is skipped on a proposal turn — only the model can write the proposal CONTENT. |

**Clause-scoping is load-bearing.** A whole-message test read the real 6,199-char
V01 survey request as a proposal ("Recommended Additional Information" heading +
"task" elsewhere). The clause rule requires the proposal verb and the register to
be about each other.

No new router, no new proposal system, no new memory: the existing
`proposal_canonical_records` / `apply_workflow_proposals` Stage-3 capability is
reused unchanged.

## 4. Proposal vs create authority

| User turn | Capability | `create_rfi` authority |
|---|---|---|
| "Leggðu til þrjú RFI" / "Suggest three RFIs" | `propose_canonical_records` | **refused** (envelope + not offered) |
| "Leggðu til … en ekki stofna þau" | `propose_canonical_records` (`noWrite`) | refused |
| "Suggest three RFIs but don't create anything yet" | `propose_canonical_records` (`noWrite`) | refused |
| "Create three RFIs" / "Stofnaðu þrjú RFI" | `create_canonical_records` | allowed (normal path) |
| "Should we create an RFI?" | `answer_in_chat` (advisory) | refused |
| "What RFIs might be needed here?" | `answer_in_chat` | unchanged |
| "Draft a new execution plan" | `create_artifact` (durable noun) | n/a |
| "Suggest three RFIs and create the first" | `propose_canonical_records` (staged) | refused this turn; apply is a separate authorised turn |

Frozen/Closed: proposal generation is a READ and stays available;
`apply_workflow_proposals` mints canonical rows as a write, so the lifecycle gate
refuses it on a frozen project (`workflowProposals.test.ts`).

## 5. Faulty-model proof (no dependence on model obedience)

Through the REAL `toolExecutor.execute`, a proposal turn with the production
envelope:

- forced `create_rfi` ×3 → each refused (`notApplied`, zero rows, zero create
  calls);
- forced `apply_workflow_proposals` → refused;
- `propose_canonical_records` → records the set (P1/P1.1-P1.3), zero rows;
- a later positive create turn ("Stofnaðu þrjú RFI.") → writes normally.

## 6. English + Icelandic routing tests

`src/renderer/tests/atlasStage3ProposalRouting.test.ts` — 38 cases: the 12-case
matrix, both languages, envelope authority, tool subset, mixed-request staging,
the subset reference, and the faulty-model executor tests. Full unit suite on the
remediated source: **tsc 0 · vitest 4,687 passed / 8 skipped (269 files)**.

## 7. Native regression (fresh 3.79.14 binary)

| Gate | Result |
|---|---|
| `smoke.mjs` | PASSED |
| `lifecycle-ui.mjs` | PASSED |
| `project-library-journey.mjs` | 70 assertions, 0 failures |
| `artifact-journey.mjs` | 93 assertions, across a real restart |
| `visual-journey.mjs` (native vision) | all checks passed |
| `atlas-quote-persistence-37912.mjs` | 11/11 |
| `atlas-stage2-deixis.mjs` | 10/10 |
| `atlas-stage3-continuity.mjs` | 14/14 |
| `atlas-e2e.mjs` | 28 scenarios / 254 assertions |

## 8. Live-provider acceptance (real Gemini Direct, isolated DB copy, real UI)

Icelandic sequence — **17/17**:
T1 `propose_canonical_records` → 3 items P1.1-P1.3, zero canonical RFIs;
T2 "Sýndu mér annað atriðið." → item #2, zero writes;
T3 "Stofnaðu fyrstu tvö." → exactly 2 RFIs with verified `appliedRef`;
T4 repeat → no duplicates; T5 "Hvað er eftir?" → only #3 outstanding.

English sequence — **17/17**: same five turns ("Suggest three RFIs from these
findings.", "Show me the second one.", "Create the first two.", "…again.",
"Show me what is left.").

Provider evidence (both): `effectiveProvider=gemini-direct`,
`cloudProvider=gemini`, `geminiModel=gemini-3.1-flash-lite`, `hasGeminiKey=true`.
No retry was used to obtain either result.

## 9. Restart / approval

The Stage-3 proposal→apply journey has **no separate approval card by design**:
the apply instruction ("create the first two") is the user's explicit
confirmation and runs through the ONE deterministic executor. Process-restart
hydration and "resume creates nothing / no standing approval" are proven by the
native `atlas-stage3-continuity.mjs` Scenario E and by
`workflowPersistence.test.ts` (TTL fail-closed, conversation isolation).

## 10. Production DB safety

| File | Before = After |
|---|---|
| `gunnars.db` | `3BECFF39FACE463EC304974A3F036D4657BABC12AEF73841B2D647A6484176B4` |
| `gunnars.db-wal` | `7D7E1B8F2C06A4F3A8AC187DAE6FAA0E7AF7BFB4CB9796B561C86CF88C9CDD32` |

Both are byte-identical before and after every native and live run: **no data was
written**. The transient `gunnars.db-shm` WAL-index changed
(`B12BA68F…6FC5` → `D8E62ABE…1DD7AD`): a read-only connection updates the shm
read marks. It is not durable database content (SQLite regenerates it) and the
db/wal carry no new frames. All harnesses open isolated copies; the live harness
neutralises outbound credentials.

## 11. Automated gates (remediated source)

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | 0 errors |
| `npx vitest run` | 4,687 passed / 8 skipped / 0 failed (269 files) |
| `cargo test -- --skip export_bindings --test-threads=1` | 254 passed / 0 failed / 9 ignored |
| `npm run lint` | 0 errors (warnings are the standing `no-explicit-any` count) |
| `npm run lint:ps1` | 18 clean |
| source-encoding guard | pass (part of vitest) |

## 12. Release artifacts (fresh build from the remediated source)

| Artifact | Bytes | SHA-256 |
|---|---|---|
| `gunnars-notebook.exe` | 27,139,912 | `4534FB0040EBAE4FA7BD49C3BA944E122FC6129B47F252AC3D1775166D65CE87` |
| `Gunnars Notebook_3.79.14_x64-setup.exe` | 9,200,108 | `1AC0AE262BEA9B37A31A119DCA8B4E9E97DACFD1E4596C028F2E80CD86F960DF` |

> **FREEZE AMENDMENT (2026-10-03).** These bytes/hashes are the remediation
> build that produced this record, kept as history. Before the freeze the release
> was rebuilt from the same production source `93fbe14`; the **canonical**
> v3.79.14 hashes are `D41FC88A…F223` (exe, 27,140,936 bytes) and
> `442BFEA8…CAB7` (installer, 9,199,569 bytes), recorded in
> `docs/ATLAS_RUNTIME_STAGE3_CERTIFICATION.md` §27.4.

Version 3.79.14 is retained: the candidate was never released or tagged, and the
repository convention is patch-only for reviewed fixes.

## 13. Commits

| Kind | Commit |
|---|---|
| Stage-3 production baseline (unchanged) | `79845f0` |
| PRODUCTION remediation | `93fbe14` |
| TEST-ONLY routing/authority tests | `f735aeb` |
| TEST/CERTIFICATION docs + harnesses | this record's commit |

## 14. Remaining limitations

- **Mixed proposal+create is staged, not atomic.** "Suggest three and create the
  first" proposes only; the user's next explicit instruction applies. A safe
  conservative limitation, chosen over unconstrained same-turn creation.
- **Approval-state restart** is not separately exercised live because this
  journey has no approval card; the deterministic restart/no-standing-approval
  property is proven natively.
- **Multi-register proposals** ("suggest RFIs and risks") mark a proposal turn
  and let the model choose one register for the set; a separate set per register
  is future work.
- The `gunnars.db-shm` transient index is the only byte that changed in the
  production DB directory; no data was written (db + wal identical).

## 15. Recommendation

Builder gates are green and the previously failing live-provider journey passes
in both languages with zero canonical writes on the proposal turn. **This is a
recommendation for independent adversarial re-review; it is not a certification.**
The independent reviewer decides whether v3.79.14 may be frozen/tagged. Do not
tag, freeze, or begin Stage 4 in this remediation.
