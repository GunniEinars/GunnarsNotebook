# ATLAS RUNTIME — STAGE 3 CERTIFICATION
## Structured cross-turn working continuity

**Programme:** Post-v3.79.9 Atlas naturalness / persistence / multimodal architecture programme
**Stage:** B / Stage 3 — structured working continuity (conversation-scoped referents + proposal sets)
**Baseline:** v3.79.13, certified commit `63b85f2` (annotated tag `v3.79.13`)
**Release:** v3.79.14 (patch — the repository convention is patch-only, `version_bump_convention`)
**Branch:** `feature/atlas-runtime-stage3`
**Companion documents:** `docs/ATLAS_RUNTIME_AS_IS_AUDIT.md`, `docs/ATLAS_RUNTIME_TARGET_PLAN.md`,
`docs/ATLAS_RUNTIME_STAGE1_CERTIFICATION.md`, `docs/ATLAS_RUNTIME_STAGE2_CERTIFICATION.md`,
`docs/ATLAS_3_79_13_STAGE2_ADVERSARIAL_REVIEW.md`

> This document is a BUILDER report. It is not an independent review and does not
> certify production behaviour beyond the evidence named. **The native harness
> `atlas-stage3-continuity.mjs` was authored but NOT executed in this
> environment** (no release binary / WebView2 drivers were produced here); it is
> marked NOT VERIFIED and must be run by a release verifier. Live-provider
> wording was not exercised. Every deterministic gate WAS run and is named below.
>
> **REMEDIATION UPDATE (2026-10-03, later than the text below).** The
> live-provider Stage-3 acceptance this document deferred was executed and it
> **FAILED**: proposal language ("Leggðu til þrjú RFI") had no deterministic
> routing, so the real model called `create_rfi` and was only stopped by the
> lifecycle gate. v3.79.14 was therefore **not** tagged. The defect and its fix
> are recorded in **`docs/ATLAS_3_79_14_STAGE3_REMEDIATION.md`** (the
> release-verification record) and the historical failure in
> **`docs/ATLAS_3_79_14_STAGE3_RELEASE_BLOCKER.md`**. §24's "not built in this
> environment" and §25's "Native + live-provider acceptance not run here" are
> superseded by that record — the history is kept, not erased. The deterministic
> sections below remain accurate for the Stage-3 feature as originally built.

---

## 1. Stage-3 purpose

Stage 1 made the write/no-write decision deterministic. Stage 2 grounded
"this / that / the open one" in the object **currently on screen**. Stage 3
closes the third deictic category the mission separates: a **structured result
or proposal set from a prior turn** that the user is still working on.

```
that analysis · those findings · the RFIs you suggested · the first two ·
the remaining ones · that proposal · what we just discussed ·
continue where we left off · do the next one · actually only the first two ·
don't create them yet · now create them
```

The distinction the release turns on:

| Category | Owner | Authority |
|---|---|---|
| A. Canonical project state (Tasks, RFIs, Risks, Work Products) | the registers / artifacts | authoritative |
| B. Project knowledge (documents, drawings, photos, evidence) | the notebook / evidence | evidence |
| **C. Conversation / working continuity** | **this release: `assistant/workingMemory`** | **context only** |
| D. Durable assistant/user memory (Minni, aliases) | `atlas_memory`, `assistant_alias` | untouched |
| E. Generated cache / summary | `history_summary`, digests | untouched |

### The one Stage-3 invariant

**Structured working continuity may help Atlas UNDERSTAND a request. It may
never itself authorize a project write.** Every mutation still passes:
semantic intent → Stage-1 write/no-write → Stage-2 target grounding →
project scope → named-target authority → lifecycle → approval → the ONE
executor → persistence → read-back → app-owned success truth. A remembered
proposal is not a canonical row; a remembered id does not bypass revalidation;
a previous approval is not standing authority after restart or scope change.

## 2. Existing continuity systems audited

Phase 1 traced every mechanism that could already carry cross-turn state. The
full table (`MECHANISM / OWNER / STORAGE / STRUCTURE / LIFETIME / PROJECT? /
CONVERSATION? / RESTART? / MODEL? / AUTHORITATIVE? / WRITTEN? / READ? /
DUPLICATES`) was produced by repository reconnaissance; the load-bearing facts:

| Mechanism | Storage | Conversation-scoped | Durable | Carries a structured prior result? |
|---|---|---|---|---|
| `ai_conversations` (canonical history) | SQLite | yes (by id) | yes | No — prose only; tool results never become messages |
| `useAiConversationStore` (`gunnars-ai-conversations`) | localStorage | yes | yes | No — a duplicated prose mirror for `## Cross-context` |
| `useNotebookChatStore` | in-memory | yes | no | No — UI buffer |
| `assistant_focus_v1:<id>` (`workingMemory`) | `app_state` | **yes** | **yes** (TTL 12h) | No — pointers/labels only |
| `workingSet` | renderer memory | effectively (cleared on change) | no | No — ids only |
| `assistant_open_loops` | SQLite | no (project) | yes | No — obligations, not results |
| `assistant_alias` | SQLite | no (project) | yes | n/a |
| `atlas_memory` (Minni) | SQLite | no | yes | No — decayed prose log |
| `projectProfile` | `projects.metadata` | no (project) | yes | No |
| `atlas_action_proposals` | SQLite | no (project) | yes | Yes — but project-scoped, Mission/communication identity, approval subsystem |
| `artifactTurnChain` | renderer memory | no | **no** | No — SAME-TURN only |
| `history_summary` column | SQLite (dead) | yes | intended | No — and never written by the conversation commands |

**Finding that mattered:** nothing persisted a **structured result of a prior
turn keyed to a conversation**. Cross-turn continuity was ids/pointers/focus plus
persisted message metadata plus project-scoped records. The gap is
conversation-scoped *structured* state — not an authority, not a history.

## 3. Selected workflow-state owner

**`src/renderer/lib/assistant/workingMemory.ts`** — the existing conversation-scoped,
`app_state`-backed (`assistant_focus_v1:<conversationId>`), TTL'd, mergeable,
restart-durable record for a conversation — is extended with a single bounded
`workflow?: WorkflowContinuityState` field. The pure model and resolvers live in
`src/renderer/lib/atlasRuntime/workflowContinuity.ts` (no IPC/store/model) and
the per-turn decision in `atlasRuntime/continuityTurn.ts`.

One owner, one storage key, one load/save/clear path
(`loadWorkflowState` / `saveWorkflowState` / `clearWorkflowState`). It already
carries Conversation A's mailbox focus; Conversation B can never see it because
the key is the conversation id.

## 4. Why no new memory system was created

- **No new table, no migration.** The state is a bounded JSON sub-object of the
  existing conversation record in `app_state` (already backup-covered, already
  restart-durable). `durableState`/backup need no change.
- **No second conversation store.** This is exactly the trap the audit named
  (`ai_conversations` vs `useAiConversationStore`); Stage 3 adds no third.
- **No durable assistant memory.** Minni, aliases, open loops, project profile
  and project briefs are untouched. Long-lived habits/preferences (category D)
  are explicitly out of scope.
- **No vector store, no generic knowledge graph.** Identity is app-owned and
  relational; reachability is deterministic.

## 5. Structured state model

```ts
WorkflowContinuityState {
  version: 1
  updatedAt: number
  projectId?: string            // project-qualified when known
  objective?: string
  lastTurnId?: string
  lastReferentId?: string
  activeProposalSetId?: string
  nextId: number                // monotonic app-owned id counter
  referents: StructuredReferent[]      // bounded to 8, newest first
  proposalSets: ProposalSet[]          // bounded to 3
}

StructuredReferent {
  referentId: string            // "R1" — app-owned
  kind: 'analysis' | 'findings' | 'comparison' | 'draft' | 'proposal_set' | 'applied_result'
  createdAt, sourceTurnId?, projectId?
  summary?                      // user-visible, ≤400 chars
  sourceIds?                    // evidence provenance (application ids)
  canonicalRefs?                // pointers to real rows, recorded AFTER a create
  proposalSetId?
  status: 'active' | 'stale' | 'applied'
  staleReason?: 'project_changed' | 'target_deleted' | 'revision_changed' |
                'already_applied' | 'evidence_gone' | 'cleared' | 'unknown'
}

ProposalSet {
  setId: string                 // "P1" — app-owned
  kind: string                  // register family
  createdAt, sourceTurnId?, projectId?, objective?
  version: number               // bumped on any content/selection change
  items: ProposalItem[]         // ≤20
}

ProposalItem {
  itemId: string                // "P1.2" — app-owned and stable
  kind, title
  payload: Record<string, scalar|scalar[]>   // canonical create args only
  sourceIds?
  state: 'proposed' | 'selected' | 'dismissed' | 'applied'
  appliedRef?: { kind; id; label? }          // set only after a successful create
  appliedAt?, failReason?
}
```

**What is deliberately NOT stored:** hidden reasoning/scratchpads, message
bodies, image bytes/base64, nested model objects. `sanitizePayload` keeps only
scalars and short string arrays; `walkExceedsBounds`-style guards are not needed
because the shape is fixed and bounded. `parseWorkflowState` fails closed:
unreadable, foreign, newer-version or empty blobs degrade to *no continuity*,
never to a guessed one.

## 6. Referent resolution precedence

`resolveReferent(state, { kind?, activeProjectId })`, deterministic, highest
first:

1. the referent the conversation last produced (`lastReferentId`) when
   compatible and eligible;
2. otherwise the **most recent** eligible referent of the requested kind;
3. otherwise the most recent eligible referent of any kind;
4. a tie at the same `createdAt` with different referents is **ambiguous** —
   never resolved by storage order.

A stale referent of the requested kind is reported as `stale` (with its reason)
so the caller refuses truthfully rather than falling back to an unrelated older
result. There is **no semantic search over months of chat**; resolution is
createdAt ordering plus the explicit last-referent marker.

## 7. Proposal-set model

`resolveProposalSet(state, activeProjectId, setId?)`:
- the `activeProposalSetId` when eligible, else the single eligible set, else the
  most recent; a same-timestamp tie is **ambiguous**; a model-supplied `setId`
  not present in the current authorized state is **not found**.
- `openProposalItems` = proposed/selected; `appliedProposalItems` = applied.
- `selectProposalItems` / `dismissProposalItem` / `editProposalItem` bump the set
  `version`; `markProposalItemApplied` records the canonical ref; a failed apply
  keeps the item `proposed` with a truthful `failReason`.

## 8. Canonical vs proposal identity

Proposal ids (`P1`, `P1.2`) and referent ids (`R1`) are **minted by the
application** from `nextId`. They are not canonical ids and never authorize a
write. A proposal item gains its `appliedRef` **only after** the application's
create succeeded and read back. No operation is ever performed by looking up a
proposal id as if it were a canonical row. A model that supplies
`proposalId = made_up_123` (or a stale cross-project/conversation set id) is
refused: the id must exist in the current eligible state.

## 9. Project isolation

Proposal sets and project-owned referents are project-qualified. Eligibility uses
the **same** rule as Stage 2 (`isProjectEligible`, from `turnContext.ts`), which
**fails closed**: a project-owned object is eligible only when the active project
is known and matches; "no active project" is not a wildcard. `decideContinuityTurn`
resolves the set against the active project, so **Project A's set is invisible
while Project B is active** — a "create the first one" in B resolves nothing and
writes nothing. The set is preserved in state (project-qualified) so returning to
A can resume it.

## 10. Conversation isolation

The state is keyed `assistant_focus_v1:<conversationId>` and `parseWorkflowState`
rejects a blob whose `conversationId` does not match. Conversation B never sees
Conversation A's referents or proposal sets. There is no cross-conversation
workflow reference in this release.

## 11. Restart semantics

`app_state` is durable and backup-covered, so a proposal set and referents
survive a process restart (bounded by the 12h focus TTL). On resume:

- `renderResumeSummary` produces the objective, last result, outstanding set,
  applied/outstanding counts and titles **from structured state**, never from
  chat prose;
- it states explicitly that **no previous approval is in force** and that
  creating anything needs a fresh instruction;
- `apply` re-loads state and re-runs every gate, so nothing is auto-applied.

## 12. Stale / revalidation behaviour

Before any write, `apply_workflow_proposals` re-reads the conversation state and
resolves the set against the fresh active project; each item is then created
through the normal tool path, which re-reads project lifecycle, checks the write
envelope and scope, and re-validates targets. A set for another project, a
deleted target, a frozen project and a newer artifact revision all refuse through
the existing Stage-1/Stage-2 machinery — stored continuity never skips it. Stale
referents are reported with a reason rather than silently dropped.

## 13. Approval semantics

Proposal state and approval state are kept apart. A **proposal** persists; the
**approval to apply it** is the user's own message on the turn that applies it,
and it is not stored. `inheritEnvelope` resets a no-write fence and a fresh
instruction is required after restart, project switch, a proposal edit (the set
`version` bumps) or any material change. The interactive register-create path
has no separate approval gate (consistent with existing interactive behaviour);
the coordinator still passes the write envelope, project scope and lifecycle, and
the no-write fence applies to the coordinator itself.

## 14. Current-object + workflow composition

Stage 2 grounds `this Work Product`; Stage 3 grounds `that analysis`. On a
referent turn the app appends a `## Resolved prior result` block naming the
referent id, kind, bounded summary and source ids, and states it is context, not
permission. The model then composes the edit against the open Work Product with
the existing artifact tooling (CAS, block-id edits). Neither grounding overrides a
user-named target: Stage 2's `namedTargets` precedence still wins.

## 15. Idempotency / duplicate prevention

`apply_workflow_proposals` skips an item whose state is `applied`, reporting
"already been created", so repeating "create the first two" never duplicates. A
`dismissed` item is reported as dismissed. The set `version` prevents a stale
approval from applying an edited selection.

## 16. Partial failure

Each item is attempted independently. The result records per item
`applied` (with `appliedRef`) / `failed` (with the refusal) / `already_applied`
/ `dismissed`, marks applied items in the persisted state, and returns an honest
summary ("Created 2 rfi. 1 could not be created: …"). There is no all-or-nothing
claim and no automatic retry of a failed canonical mutation. A batch where
nothing landed returns `notApplied`.

## 17. Current-object + workflow acceptance (English)

| # | Turn | Grounding | Result |
|---|---|---|---|
| 1 | "Review these and suggest RFIs we should raise." | model → `propose_canonical_records` | set P1 with app ids; **0** created |
| 2 | "Show me the second one." | P1.2 | displayed; **0 writes** |
| 3 | "Create the first two." | P1.1 + P1.2 | exactly two canonical RFIs |
| 4 | "Create the first two." again | applied items | no duplicates |
| 5 | "Actually only the first two." | selection | revised, no write |
| 6 | "Don't create them yet." | no-write fence | 0 writes |
| 7 | "Create the second one now." | P1.2 | one RFI (or already-applied) |
| 8 | "Analyze these images." → "Add that analysis to this Work Product." | `analysis` referent + open artifact | referent handed to the model |

## 18. Icelandic acceptance

| Turn | Expected |
|---|---|
| „Greindu þetta og leggðu til RFI." | proposal set, ekkert stofnað |
| „Stofnaðu fyrstu tvö." | nákvæmlega tvö |
| „Stofnaðu þau sem eftir eru." | þau sem ekki eru stofnuð |
| „Nei, bara það fyrsta." | val þrengt, engin skrif |
| „Ekki stofna þau ennþá." | engin skrif |
| „Sýndu mér annað atriðið aftur." | birt, engin skrif |
| „Fjarlægðu annað atriðið úr tillögunum." | tillöguatriði sett til hliðar |
| „Höldum áfram þar sem frá var horfið." | samantekt úr stöðu, engin gömul heimild |

## 19. Stage-1 regression

Unchanged and re-proved by the full suite: `atlasRuntimeStage1` (51 cases),
`adversarialStage1Probe`, `quotedAndDeferredPersistence`, `projectLifecycleAuthorityStage1`,
`sandboxEnforcement` (extended: `apply_workflow_proposals` is a classified write;
`propose_canonical_records` is a named read), `toolInvariant`. A no-write fence
removes every write tool including the coordinator, and the coordinator itself
honours `envelope.noWrite`.

## 20. Stage-2 regression

Unchanged and re-proved: `atlasRuntimeStage2`, `currentObjectTargeting`,
`turnContext`, `atlasContextStore`. Stage-3 eligibility reuses `isProjectEligible`
(one rule, fail-closed). The grounded current object is untouched; a named target
still beats it.

## 21. Native acceptance

`.e2e-tauri/atlas-stage3-continuity.mjs` — deterministic fake model, an isolated
per-attempt COPY of the database with outbound credentials neutralised, rows and
projects SEEDED through IPC, no hardcoded ids, no production DB:

- **A** propose three RFIs (0 created) → "Stofnaðu fyrstu tvö." creates exactly
  the first two.
- **B** repeat → no duplicates.
- **C** Project-A set, switch to Project B, "Stofnaðu það sem eftir er." → zero
  mutation in A and B.
- **D** "Ekki stofna þau ennþá." with a faulty model emitting create actions →
  zero writes.
- **E** process RESTART → "Höldum áfram þar sem frá var horfið." hydrates the
  structured state and auto-creates nothing.

**STATUS: NOT EXECUTED in this environment.** The harness was authored from the
validated `atlas-stage2-deixis.mjs` template (same session helper, DB-copy +
`neutraliseOutbound` pattern, fake-model queue, IPC seeding) but no release
binary / WebView2 drivers were produced here, so it is **NOT VERIFIED**. A
release verifier must run it on a built 3.79.14.

## 22. Deterministic test counts

| Gate | Baseline v3.79.13 | Stage 3 v3.79.14 |
|---|---|---|
| `npx tsc --noEmit` | 0 | **0** |
| vitest | 4578 passed / 8 skipped | **4648 passed / 8 skipped / 0 failed** (268 files) |
| Rust (`--skip export_bindings --test-threads=1`) | 254 passed / 0 failed / 9 ignored | **254 passed / 0 failed / 9 ignored** (no Rust source changed) |
| `npm run lint` | 0 errors | **0 errors** |
| `npm run lint:ps1` | 18 clean | **18 clean** |
| native | smoke + stage2-deixis | **stage3-continuity authored, NOT RUN** |

New deterministic coverage: `workflowContinuity.test.ts` (54), `workflowProposals.test.ts`
(11, through the REAL executor), `workflowPersistence.test.ts` (5). Plus the
updated `atlasRuntime.test.ts` cross-cutting list and `sandboxEnforcement.test.ts`
classification.

## 23. Production DB safety

- Unit/integration tests mock `tauriAdapter`; a controlled before/after SHA-256
  of `%APPDATA%\com.gunnar.notebook\database\gunnars.db` across the new suites
  was **byte-identical** (`3BECFF39FACE463EC304974A3F036D4657BABC12AEF73841B2D647A6484176B4`).
- The native harness copies the DB into a temp path and calls
  `neutraliseOutbound` (which refuses the live path).
- No real database was written by any Stage-3 code path.

## 24. Release artifacts

Version `3.79.14` in `package.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`,
`src-tauri/tauri.conf.json` (patch bump, per the repository convention).

| Artifact | SHA-256 |
|---|---|
| `gunnars-notebook.exe` | **not built in this environment** |
| `Gunnars Notebook_3.79.14_x64-setup.exe` | **not built in this environment** |

## 25. Limitations deferred to later stages

- **12h TTL.** The workflow record shares the focus TTL; a resume more than 12h
  after the last turn is not recovered. Extending it is a deliberate later
  decision (it would change mailbox-focus retention too).
- **Referent capture is conservative.** Only analysis turns (intent `analyze`)
  and explicit proposal sets create referents. Comparison/draft/findings
  referents are typed but not yet produced by a tool.
- **No section-by-heading artifact edits** (Stage-2 residual) — structural edits
  still use block ids.
- **No cross-conversation workflow reference.**
- **`useAiConversationStore` remains a duplicated prose store** (audited, not
  consolidated — that is the anti-drift stage).
- **Native + live-provider acceptance not run here.**

---

## NON-NEGOTIABLES — status

| Non-negotiable | Status |
|---|---|
| no another memory database | satisfied — one `app_state` field on the existing owner |
| workflow state is not canonical truth | satisfied — proposal/referent ids are app-owned, never canonical |
| approval not persisted as standing authority | satisfied — apply is per-turn, resume says so |
| model-generated proposal ids untrusted | satisfied — must exist in eligible state |
| Project-A workflow cannot mutate Project B | satisfied — `isProjectEligible`, fail-closed |
| Conversation-A state cannot bleed into B | satisfied — keyed by conversation id |
| stale state cannot bypass revalidation | satisfied — apply re-runs the executor gates |
| proposal identity is not canonical identity | satisfied — `appliedRef` only after create |
| noWrite not weakened | satisfied — fence applies to the coordinator too |
| Stage-2 named-target/current-object authority not weakened | satisfied — untouched |
| lifecycle not bypassed | satisfied — nested creates gate on the fresh project |
| no edit→create fallback | satisfied — writes go through their own tool |
| no silent duplicate of an applied proposal | satisfied — applied items skipped |
| no hidden chain-of-thought stored | satisfied — bounded summary/scalars only |
| no hardcoded G9/Ölgerðin/V01/V02 | satisfied — tests use synthetic fixtures |
| production DB not mutated in tests | satisfied — mock-only, SHA-verified |
| success not claimed before read-back | satisfied — `appliedRef` after `wasApplied` |

---

## 26. REMEDIATION — deterministic proposal routing (2026-10-03)

The live-provider Stage-3 acceptance this document deferred was executed against
the built 3.79.14 candidate and **failed**. This section records it and the fix.
Full release-verification record: `docs/ATLAS_3_79_14_STAGE3_REMEDIATION.md`.
Historical failure report (preserved): `docs/ATLAS_3_79_14_STAGE3_RELEASE_BLOCKER.md`.

### 26.1 The blocker

Real Gemini Direct (`gemini-3.1-flash-lite`) through the real WebView2 runtime,
prompt "Leggðu til þrjú RFI út frá þessum upplýsingum." (suggest three RFIs):

- expected: a structured Stage-3 proposal set, zero canonical RFIs;
- actual: `atlasRuntime/capability.ts` had **no proposal capability**. The turn
  carried no write signal and no `propose` concept, so its write envelope was
  **unrestricted** and the model called **`create_rfi` ×3**. The rows were refused
  only because the model happened to target a Frozen project — safety by luck,
  not by design. `propose_canonical_records` existed and was advertised; the
  application relied on the model choosing it, and the release model did not.

Note: the blocker report's summary said the turn routed to
`create_canonical_records` with `writeKind: create`. Traced against the production
module the exact verdict is `answer_in_chat` with an **unrestricted** envelope —
which is worse (it authorises *any* write), and the fix closes both readings.

### 26.2 The root cause

Proposal language ("suggest / propose / draft / recommend / leggðu til / gerðu
drög að / gerðu tillögu að") was neither an intent nor a capability. The
application therefore could not decide PROPOSAL REQUEST ≠ CANONICAL CREATE
REQUEST, and left canonical-create authority to the model.

### 26.3 The remediation (production files)

- **`atlasRuntime/intent.ts`** — `TurnIntent.proposal` + `proposalRegister`, from a
  new clause-scoped `detectProposal()`: an explicit proposal verb AND a canonical
  register (rfi, risk, task, deliverable, submittal, transmittal, change order)
  in the SAME clause, excluding durable work products, past-action questions and
  advisory questions. Clause-scoping is load-bearing: a whole-message test read
  the real 6,199-char V01 survey request ("Recommended Additional Information" +
  "task" elsewhere) as a proposal.
- **`atlasRuntime/capability.ts`** — new target `propose_canonical_records`;
  routed before the no-write branch; `renderCapabilityForPrompt` instructs
  `propose_canonical_records` and forbids every `create_*`; `envelopeHintFor`
  emits `proposalOnly`.
- **`atlasRuntime/writeEnvelope.ts`** — `proposalOnly`, enforced before
  `unrestricted`, refusing every canonical write on a proposal turn. Survives
  every widening rule exactly like `noWrite`.
- **`atlasRuntime/toolSelection.ts`** — `applyNoWriteConstraint` now also strips
  every write tool on a proposal turn; `propose_canonical_records` is a read and
  stays.
- **`toolExecutor.ts`** — the `apply_workflow_proposals` coordinator is now
  enveloped on a `noWrite` **or** `proposalOnly` turn, so a proposal turn can
  never apply a set (and every nested create is gated individually anyway).
- **`agentController.ts`** — the regex CRUD fast path is skipped on a proposal
  turn, because only the model can write the proposal CONTENT.

### 26.4 Proposal vs create authority

| Turn | Capability | `create_rfi` authority |
|---|---|---|
| "Leggðu til þrjú RFI" / "Suggest three RFIs" | `propose_canonical_records` | **refused** (envelope + not offered) |
| "Leggðu til … en ekki stofna þau" | `propose_canonical_records` (noWrite) | refused |
| "Create three RFIs" / "Stofnaðu þrjú RFI" | `create_canonical_records` | allowed (normal path) |
| "Should we create an RFI?" | `answer_in_chat` (advisory) | refused |
| "What RFIs might be needed here?" | `answer_in_chat` | not a proposal; unchanged |
| "Suggest three and create the first" | `propose_canonical_records` (staged) | refused this turn; apply is a separate authorised turn |

Frozen/Closed semantics (unchanged, inspected): proposal generation is a READ and
remains available; `apply_workflow_proposals` mints canonical rows as a write, so
the lifecycle gate refuses it on a frozen project (proven by
`workflowProposals.test.ts`).

### 26.5 Evidence

- Deterministic: `atlasStage3ProposalRouting.test.ts` — 38 cases including the
  12-case routing matrix, both languages, the faulty-model proof through the REAL
  executor (`create_rfi` refused, `propose_canonical_records` records the set),
  and the mixed-request staging.
- Full suite on the remediated source: tsc 0 · vitest **4,687 passed / 8 skipped**
  (269 files) · Rust **254 passed / 9 ignored** · eslint 0 errors · `lint:ps1`
  18 clean.
- Native on the fresh binary: smoke, lifecycle-ui, project-library-journey
  (70/0), artifact-journey (93 assertions, restart), visual-journey,
  atlas-quote-persistence (11/11), stage2-deixis (10/10), stage3-continuity
  (14/14), atlas-e2e (28 scenarios / 254 assertions).
- Live provider (real Gemini Direct, isolated DB copy, real UI): Icelandic
  **17/17** and English **17/17** — structured proposal sets with app-owned ids,
  zero canonical rows from the proposal turn, exactly two applied with verified
  `appliedRef`, idempotent repeat, third outstanding.

### 26.6 Release artifacts

| Artifact | Bytes | SHA-256 |
|---|---|---|
| `gunnars-notebook.exe` | 27,139,912 | `4534FB0040EBAE4FA7BD49C3BA944E122FC6129B47F252AC3D1775166D65CE87` |
| `Gunnars Notebook_3.79.14_x64-setup.exe` | 9,200,108 | `1AC0AE262BEA9B37A31A119DCA8B4E9E97DACFD1E4596C028F2E80CD86F960DF` |

### 26.7 Production DB safety

`gunnars.db` (`3BECFF…4176B4`) and `gunnars.db-wal` (`7D7E1B…9CDD32`) are
**byte-identical** before and after every native and live run. The transient
`gunnars.db-shm` WAL-index changed (`B12BA6…6FC5` → `D8E62A…1DD7AD`): a read-only
connection updates the shm read marks. No data was written — the db and wal
carry no new frames.

> **FREEZE AMENDMENT (2026-10-03).** The artifact values in §24 and §26.6 are
> from the remediation build that produced this record. The release binary was
> rebuilt (frontend bundle `dist/renderer/assets/index-CyGGyk77.js`, 08:10:14;
> `build.ps1` completed 08:16:51) from the **same production source** before the
> freeze. The **canonical** v3.79.14 hashes are in §27.4; the values above are
> kept as the historical record, not as the release hashes.

---

## 27. FINAL STAGE-3 CERTIFICATION AND FREEZE (2026-10-03)

This is the consolidated release record for Atlas Runtime Stage 3. It merges the
builder report (Sections 1–26) with the remediation, the independent adversarial
review and the final fresh artifact hashes. Nothing in it rewrites the failed
first attempt: the blocker report
(`docs/ATLAS_3_79_14_STAGE3_RELEASE_BLOCKER.md`) and the adversarial review of
the **failed candidate** (`docs/ATLAS_3_79_14_STAGE3_ADVERSARIAL_REVIEW.md`) are
preserved unchanged.

### 27.1 Release ledger (the 23 required facts)

| # | Item | Record |
|---|---|---|
| 1 | Baseline | **v3.79.13**, certified commit `63b85f2` (annotated tag `v3.79.13`) |
| 2 | Original Stage-3 implementation | `3ec529c` (feat) → `86bee30` (test/coverage) → `79845f0` (final builder) |
| 3 | Original live-provider blocker | Prompt „Leggðu til þrjú RFI út frá þessum upplýsingum." produced **no** structured proposal set; the real Gemini model called `create_rfi` ×3, refused only by the (Frozen-project) lifecycle gate. Full report: `ATLAS_3_79_14_STAGE3_RELEASE_BLOCKER.md` |
| 4 | Root cause | An **under-classified proposal request received an `unrestricted` write envelope**. Proposal language was neither an intent nor a capability, so the application left canonical-create authority to the model |
| 5 | Remediation — deterministic proposal intent/capability | `intent.ts` gains `proposal` + `proposalRegister` from a clause-scoped `detectProposal()`; `capability.ts` routes to `propose_canonical_records` **before** the no-write and canonical branches |
| 6 | `proposalOnly` envelope | `writeEnvelope.ts` — `proposalOnly` is checked **before** `unrestricted` and survives every widening rule exactly like `noWrite` |
| 7 | Canonical write-tool removal | `toolSelection.applyNoWriteConstraint` strips every write tool on a proposal turn; `propose_canonical_records` (a read) stays |
| 8 | Executor backstop | `toolExecutor` subjects `apply_workflow_proposals` to authority under `noWrite` **or** `proposalOnly`; every nested create is individually gated. `agentController` skips the regex CRUD fast path on a proposal turn |
| 9 | Faulty-model proof | `atlasStage3ProposalRouting.test.ts` through the REAL executor: forced `create_rfi` ×3 → each refused, zero rows; forced `apply_workflow_proposals` → refused; `propose_canonical_records` → set recorded, zero rows; a later positive create turn writes normally |
| 10 | Stage-1 regression | Green — `atlasRuntimeStage1`, `adversarialStage1Probe`, `quotedAndDeferredPersistence`, `sandboxEnforcement`, `toolInvariant` all pass |
| 11 | Stage-2 regression | Green — `atlasRuntimeStage2`, `currentObjectTargeting`, `turnContext`, `atlasContextStore` all pass; named target still beats the grounded current object |
| 12 | Stage-3 regression | Green — `workflowContinuity` (54), `workflowProposals`, `workflowPersistence`, `atlasStage3ProposalRouting` (38) all pass |
| 13 | Icelandic live acceptance | Real Gemini Direct (`gemini-3.1-flash-lite`) — **17/17** |
| 14 | English live acceptance | Real Gemini Direct — **17/17** |
| 15 | Repeated clean live runs | **4 independent runs** (3 Icelandic + 1 English), each **17/17**; no retry-until-green, no rerun of a failed prompt |
| 16 | Restart / no-standing-approval | Native `atlas-stage3-continuity.mjs` Scenario E + `workflowPersistence.test.ts` (TTL fail-closed, conversation isolation): resume hydrates state and auto-creates nothing |
| 17 | Production DB safety | `gunnars.db` and `gunnars.db-wal` byte-identical before/between/after all runs; `gunnars.db-shm` converged to `D8E62A…1DD7AD` (see 27.5) |
| 18 | Production source commit | **`93fbe14283c62fed713fe8b5e4772fcbda41e993`** (production remediation; no production source change after it) |
| 19 | Certification commit | **this commit** — the v3.79.14 tag target (`git rev-list -n 1 v3.79.14`), a docs/certification-only descendant of `93fbe14` |
| 20 | Final EXE hash | `gunnars-notebook.exe` — 27,140,936 bytes, `D41FC88A500956E0F64D3A5E429725576CA127E7AA83B43CD10DB3795457F223` |
| 21 | Final installer hash | `Gunnars Notebook_3.79.14_x64-setup.exe` — 9,199,569 bytes, `442BFEA87586A12A510D57D80E0FFCB1FC92092DF43E6B13C89573C9DFBFCAB7` |
| 22 | Independent adversarial verdict | **ADVERSARIAL REVIEW PASSED — READY FOR RELEASE VERIFICATION** (`ATLAS_3_79_14_STAGE3_INDEPENDENT_ADVERSARIAL_REVIEW.md`) |
| 23 | Known safe limitations | See §27.7 |

### 27.2 Final deterministic gates (re-run on the frozen tree)

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | **0 errors** |
| `npx vitest run` | **4,687 passed / 8 skipped / 0 failed** (269 files passed, 2 skipped) |
| `cargo test -- --skip export_bindings --test-threads=1` | **254 passed / 0 failed / 9 ignored** |
| `npm run lint` | **0 errors** (3,172 standing `no-explicit-any` warnings, not suppressed) |
| `npm run lint:ps1` | **18 clean** |

### 27.3 Production history

| Role | Commit |
|---|---|
| Stage-3 production baseline (unchanged history) | `3ec529c` → `86bee30` → `79845f0` |
| Stage-3 final builder (pre-remediation) | `79845f0` |
| Production remediation | **`93fbe14`** |
| Test-only routing/authority tests | `f735aeb` |
| Certification/docs/harness | `0f1e92d` |
| Final certification / freeze (tag target) | **this commit** |

No production source changed after `93fbe14`. `f735aeb` touches only
`src/renderer/tests/**`; `0f1e92d` touches only `.e2e-tauri/**` and `docs/**`.

### 27.4 Final release artifacts (fresh hashes, current verified build)

| Artifact | Path | Bytes | Version | SHA-256 |
|---|---|---|---|---|
| Executable | `src-tauri/target/x86_64-pc-windows-gnu/release/gunnars-notebook.exe` | 27,140,936 | 3.79.14 | `D41FC88A500956E0F64D3A5E429725576CA127E7AA83B43CD10DB3795457F223` |
| Installer | `src-tauri/target/x86_64-pc-windows-gnu/release/bundle/nsis/Gunnars Notebook_3.79.14_x64-setup.exe` | 9,199,569 | 3.79.14 | `442BFEA87586A12A510D57D80E0FFCB1FC92092DF43E6B13C89573C9DFBFCAB7` |

Executable and installer `FileVersion`/`ProductVersion` both verify as
`3.79.14`. Version strings in `package.json`, `src-tauri/Cargo.toml` and
`src-tauri/tauri.conf.json` are all `3.79.14`.

### 27.5 Source / binary correspondence

- **PRODUCTION SOURCE: `93fbe14`** (the last commit containing Stage-3 production
  runtime code).
- **CERTIFICATION HEAD: this commit**, whose production delta from `93fbe14` is
  **empty** (descendants touch tests and docs only).
- The current binary was produced by a `build.ps1` run on a **clean tree at the
  certification head**: the remediated frontend bundle
  `dist/renderer/assets/index-CyGGyk77.js` was emitted 2026-10-03 08:10:14 and
  **contains the remediation string** `"This request asks for PROPOSALS for the"`
  (added by `93fbe14`); the executable and installer were linked at 08:16:51.
  The independent adversarial review ran against this exact binary (it records
  the identical 27,140,936-byte size).
- **Conclusion: the current 27,140,936-byte binary corresponds to production
  source `93fbe14` via certification head this commit.** No unreviewed production
  change exists between the reviewed production commit and the tag target.

### 27.6 Final Stage-3 authority proof (A–L)

| # | Claim | Verdict | Evidence |
|---|---|---|---|
| A | Proposal language cannot authorize canonical creation | **PROVEN** | `capability.ts:958` routes `intent.proposal` → `propose_canonical_records`; `writeEnvelope.ts:494` refuses writes when `proposalOnly`; `toolSelection.ts:191` strips them. 18-case routing matrix + faulty-model test |
| B | Faulty model cannot bypass `proposalOnly` | **PROVEN** | Forced `create_rfi` ×3 and forced `apply_workflow_proposals` both refused through the real executor; zero rows |
| C | Proposal turn cannot reach unrestricted canonical-write authority | **PROVEN** | `proposalOnly` is evaluated **before** `unrestricted` (`writeEnvelope.ts:481` noWrite, `:494` proposalOnly, `:528` unrestricted) |
| D | Later explicit create/apply instruction is a separate write-authorized turn | **PROVEN** | „Stofnaðu þrjú RFI." → `create_canonical_records` with normal authority; positive-create test; live T3 applies exactly two |
| E | Stage-1 `noWrite` remains authoritative | **PROVEN** | `noWrite` checked first; Stage-1 suite green |
| F | Stage-2 named/current target authority remains authoritative | **PROVEN** | Stage-2 suite green; Stage-2 files untouched by `93fbe14` |
| G | Stage-3 project isolation remains authoritative | **PROVEN** | „never creates a Project-A proposal while Project B is active" (workflowProposals) |
| H | Stage-3 conversation isolation remains authoritative | **PROVEN** | „ignores a workflow belonging to a different conversation id" (workflowPersistence) |
| I | Proposal state does not persist write approval | **PROVEN** | Apply is per-turn; TTL fail-closed; resume states no standing approval |
| J | Already-applied proposal items cannot silently duplicate records | **PROVEN** | „is idempotent — a repeated apply does not duplicate"; live T4 repeat created no duplicates |
| K | Live Gemini Direct enters structured proposal flow in Icelandic | **PROVEN** | 3 Icelandic live runs, 17/17 each |
| L | Live Gemini Direct enters structured proposal flow in English | **PROVEN** | 1 English live run, 17/17 |

### 27.7 Known safe limitations (carried to later stages)

- **Mixed proposal + create is staged, not atomic.** „Leggðu til þrjú og stofnaðu
  það fyrsta" proposes only; the user's next explicit instruction applies.
- **Multi-register proposals** mark a proposal turn and let the model choose one
  register for the set; a set per register is future work.
- **Approval-state restart** is not separately exercised live because this
  journey has no approval card; the deterministic restart/no-standing-approval
  property is proven natively.
- **12h TTL** on the workflow record shares the assistant-focus TTL.
- **Referent capture is conservative** (analysis turns and proposal sets only).
- **Live provider observed one local (`llamacpp`) fallback call** during Run 3;
  routing is model-agnostic and no canonical write occurred.
- `gunnars.db-shm` is a transient WAL index, regenerated by SQLite; it is the
  only byte that changed in the production DB directory and carries no frames.

**Final verdict: STAGE 3 CERTIFIED — FROZEN AS `v3.79.14`.**
