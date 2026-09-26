# Phase 3 — Project Evidence Selection, Semantic Grounding & Provenance — Acceptance Contract

> Written BEFORE the implementation, per the development method. This document
> defines correctness; the implementation does not get to define its own.
> Baseline: **3.71.1** (`0629f29`), branch `feature/atlas-pm-workflows`.
> Frozen prior phases: Phase 1 (`docs/ATLAS_PHASE_1_ARTIFACT_NORMALIZATION_ACCEPTANCE.md`),
> Phase 2 (`docs/ATLAS_PHASE_2_MODEL_CAPABILITY_ACCEPTANCE.md`). Neither is reopened.
> Authoritative prior evidence: `docs/ATLAS_3_70_OPUS_REVIEW.md`,
> `docs/ATLAS_3_71_OPUS_REVIEW.md`, `docs/ATLAS_PROJECT_WORKSPACE_OPUS_REVIEW.md`,
> `docs/ATLAS_ARTIFACT_ARCHITECTURE.md`.

## 0. Why this phase exists

Atlas can create and edit structured artifacts, tolerate model structure
variation, publish professional documents, and measure whether a model can
operate it. The next bottleneck is not document mechanics — it is **what
project evidence Atlas puts in front of the model**.

The bundle is bounded (9,000 characters on cloud), so SELECTION QUALITY is the
product. Today the bundle is assembled by a fixed per-artifact-type checklist of
`list_*` calls with a lexical tie-breaker; it does not consider correspondence
at all, does not anchor explicit references, has no per-type budget allocation,
and treats every row as equally certain. A model cannot write a strong execution
plan, risk review, weekly report, RFI assessment or agenda from the wrong
evidence, and it cannot be honest about uncertainty it was never shown.

The system must answer, deterministically:

> For THIS request, for THIS project, for THIS work-product type, which pieces
> of project evidence are most materially relevant?

## 1. Scope

**In scope (Phase 3 only):**

1. A bounded internal **evidence-candidate model** (`lib/evidence/`).
2. **Deterministic collection** of the existing project evidence types, all
   project-scoped through existing queries.
3. **Request/work-product-aware ranking** with explicit-target priority,
   semantic relevance, materiality, state and bounded recency.
4. **Semantic entity grounding improvement**: anchored related-evidence
   expansion (an explicit target pulls in the correspondence about it), reusing
   the existing lexical semantics and `entity_links`.
5. **Budget allocation** with per-type reservation, anti-starvation and
   duplicate suppression.
6. **Provenance accuracy**: the artifact revision's `source_manifest` describes
   exactly the evidence supplied, proven non-vacuously.
7. **Epistemic-state preservation**: confirmed / observed / inferred / tentative
   / unknown, reusing the existing communications certainty and hedging rules.
8. A **hand-labelled retrieval corpus** and a deterministic **evaluation
   harness** with factual metrics.
9. Native built-app acceptance and live-model acceptance.

**Out of scope, explicitly:** attachments; email attachment extraction; living
Artifact freshness; automatic Artifact updates; automatic model routing; any new
memory architecture, agent architecture or write authority; global internet
research; a second vector index or embedding subsystem (Part 9); a
model-call-based reranker (Part 37); new register entity types (Part 3); Phase 4.
No canonical write behaviour changes: the write envelope, `targetResolution`,
`projectAuthority`/lifecycle, `toolExecutor`, `wasApplied()`, claim checking and
artifact validation are untouched.

## 2. The standing principles

1. **Retrieval broadens EVIDENCE, never AUTHORITY.** A row becoming relevant
   evidence does not authorise Atlas to mutate it. Every existing write path is
   unchanged; the focused evidence bundle carries no artifact manifest and
   grants nothing.
2. **No second project truth.** Registers are truth; communications are
   communications; documents are documents; artifacts are work products.
   Evidence candidates are a transient selection representation — never
   persisted, never authoritative, never a copy of a record.
3. **The application decides eligibility; the model reasons.** Project scope,
   readability, canonical ids, row selection and rendering are deterministic
   TypeScript. The model receives the result.
4. **Bounded, always.** Every source has a candidate cap; every bundle a
   character budget; every list a row cap.
5. **Degradation is honest.** A source that cannot be read is named in the
   bundle as unavailable; a failure is never presented as "nothing exists".

## 3. Audit — how evidence actually flows today (recorded before implementation)

Traced through the 3.71.1 tree for
`"Búðu til framkvæmdaáætlun fyrir breytingarnar á framleiðslugólfinu."`:

1. **Project scope.** `agentController` resolves `namedProject` through
   `preflightProject`. Grounding runs only when the capability target is an
   artifact authoring/edit target, `useCloud` is true, and a project is
   available: `namedProject.kind === 'trusted'` → that project; `'none'` → the
   active route's `projectId`; `'ambiguous'` / `'explicit_unresolved'` → no
   grounding at all. The bundle is injected into the system-prompt tail before
   inference.
2. **Records read.** `project_get`; then, gated by artifact type,
   `task_list`, `risk_list`, `rfi_list`, `deliverable_list`, `event_list`,
   `meeting_minutes_list`, `assistant_open_loop_list`, and
   `project_get_linked_knowledge_bases` → `knowledgebase_list_documents`.
3. **Communications.** **Not read at all.** The communications ledger (the
   project's correspondence, with validated analyses) is invisible to the
   bundle. An email answering a question the plan depends on cannot reach the
   plan. (This is the largest single gap and the reason Part 7 exists.)
4. **Project documents.** Only document NAMES are listed, explicitly
   `sources: []` — listing a name is not reading it. Document CONTENT reaches
   chat only through the separate `ragService` path when
   `detectRAGQuery` fires and no inline document context exists.
5. **Meetings / minutes / calendar.** Minutes: the first 5 rows the command
   returns (no recency or relevance ordering). Events: `start >= now − 1 day`,
   first 10 by start time. The calendar ledger (`communications` of kind
   `meeting`) is not consulted.
6. **Open loops.** 15 rows, command order, no ids, no sources, no ranking.
7. **Existing artifact context.** Handled in a separate block by
   `agentController` (open document with block ids); `contextBuilder` receives
   `existingBlocks` but never uses it.
8. **Ordering.** Sections in a fixed order; within a section rows are ranked by
   shared-stem count against the request only, ties by register order. The
   `riskScore` sort is applied first and then fully re-sorted by relevance (the
   score only breaks ties). No explicit-reference priority, no per-type weights,
   no materiality, no recency except the weekly "completed in the last 7 days"
   list.
9. **Bounds.** `maxChars` 9,000 cloud / 1,500 local; `SECTION_ROW_CAP = 40`;
   risks ≤ 20, RFIs ≤ 25, deliverables ≤ 15, events ≤ 10, minutes ≤ 5, open
   loops ≤ 15, documents ≤ 15, completed ≤ 20.
10. **Manifest construction.** During rendering, only rows whose `[id:…]`
    marker is actually in an included line become manifest entries; sections
    with `sources: []` (open loops, documents) contribute nothing. The artifact
    write adds rows the document itself links (`manifestFor`), each with a note.
11. **Selected but omitted.** Yes: a section can be omitted whole when the
    budget is reached (marked `(omitted — the context budget was reached)`), and
    rows cut inside a section are not listed in the manifest.
12. **Phantom sources.** The pre-inference contract is already sound (3.69.1
    fixed the post-write variant): the manifest cannot contain a row the bundle
    did not render; it can additionally contain a row the document links with
    the note "linked in the document".
13. **Silent truncation.** A capped section says `(more exist — this list is
    capped)` in its header; a partial section does not say which rows were cut.
    There is no retrieval diagnostics surface.

Findings carried into the design: (a) communications must be selectable
evidence; (b) an explicitly named row must be reachable regardless of ranking
and must be visible even when nothing else fits; (c) one type must not starve
another; (d) ordering must be deterministic and intentional; (e) provenance is
already exact and must stay exact; (f) truncation must be stated, never silent.

## 4. Evidence candidate model (`lib/evidence/types.ts`)

One bounded internal representation, built only to select and render context,
never persisted, never a second copy of a record:

```
EvidenceSourceType = 'task' | 'risk' | 'rfi' | 'deliverable' | 'event'
                   | 'meeting_minutes' | 'communication' | 'open_loop'
                   | 'document' | 'artifact'
```

A candidate carries:

| field | meaning |
|---|---|
| `id` | the canonical row id (or the ledger id for a communication) |
| `sourceType` | one of the bounded types above |
| `reference` | the human reference (`RFI-031`, `AF-102`) when the register has one |
| `title` | what a person calls it |
| `status` | the row's own status, verbatim |
| `timestamp` | the row's own meaningful time (due date, message time, meeting start) |
| `updatedAt` | when the row last changed, when the register tracks it |
| `text` | the row's own descriptive text — the RFI question, the task description, the message summary/excerpt |
| `entities` | canonical `(type, id)` pairs this candidate is ABOUT (a communication's validated findings name rows) |
| `anchors` | ids of explicit targets this candidate is related to (via `entity_links` or validated findings) |
| `epistemic` | `confirmed` \| `observed` \| `inferred` \| `tentative` \| `unknown` |
| `note` | one bounded qualifier rendered with the row (certainty, relation, hedge) |
| `materiality` | bounded numeric weight derived from the row's own facts (risk score, overdue state, due closeness), never a model judgement |
| `provenance` | `{ sourceType, sourceId }` — what the manifest entry will be |

Lifetime: one turn. Candidates are collected, ranked, rendered and discarded.
Nothing is written; nothing is cached across turns.

## 5. Evidence types (exactly the existing ones)

Tasks · Risks · RFIs · Deliverables · Calendar events · Meeting minutes ·
Communications (emails and meetings from the ONE ledger) · Open loops ·
Project documents (notebook sources, names + bounded excerpts only through
existing queries) · Project profile (read into the bundle's fixed preamble,
never ranked) · the open Artifact (existing block-context path, unchanged).

No new register entity type is added. Change orders, submittals, transmittals,
coordination and procurement are **deliberately absent** from the bundle in
Phase 3 — the brief's list does not include them and symmetry is not a reason.

## 6. Query / intent features (deterministic)

| feature | source |
|---|---|
| `projectId` | the turn's trusted project scope (unchanged rules) |
| `artifactType` / profile | `capability.artifact?.type` (fallback `freeform_professional`) |
| `requestText` | the user's message |
| `explicitTargets` | `preflightEntities` results for this turn (reference or quoted title, already resolved and project-scoped) |
| `surfaceArtifactId` | the open document (edit turns) |
| `now` | one timestamp for the whole selection (determinism) |

Request features are computed with the EXISTING tokenizer/stemmer
(`contentTokens`, `stemToken`). No additional LLM planning call decides
retrieval (Part 37); the capability router and `classifyTurn` already exist and
are reused as-is.

## 7. Work-product profiles

One shared ranking system with bounded per-type weights — not a pipeline per
type. Profiles map from artifact type:

| profile | type weights (high → low) | special |
|---|---|---|
| `execution_plan` | tasks, risks, RFIs, deliverables, meetings, events, communications, documents | open work emphasised |
| `risk_review` | risks, RFIs, open loops, communications, tasks, minutes | materiality dominant |
| `meeting_agenda` | open loops, tasks, RFIs, minutes, events, communications | unresolved items first |
| `weekly_report` | tasks, risks, RFIs, deliverables, communications, minutes, events | 7-day change window; recency weighted |
| `rfi_review` | RFIs, communications, tasks, risks, deliverables, minutes | explicit RFI anchor dominant |
| `project_brief` / `decision_summary` | profile-specific order | decisions from minutes/communications |
| `meeting_minutes` | communications(meeting), minutes, open loops, tasks, events | the meeting's own record |
| `checklist`, `freeform_professional` | balanced | |
| `focused_question` | anchored expansion only (≤1,200 chars cloud / ≤900 local) | used by chat turns that name rows |

Weights are small integers; each profile also declares per-type `minRows`
(reservation) and `maxRows` (cap) and a recency window. Profiles are data, in
one module, and are asserted by tests not to starve the types a case names.

## 8. Ranking rules

Deterministic; every candidate's score is explainable as a named reason list.

1. **Explicit targets are MUST-INCLUDE.** An entity the user named (resolved
   reference or quoted title) is rendered first, compactly, regardless of score —
   provided it is readable and in scope. This is a rule, not arithmetic: "don't
   let five newer sources bury what the user asked about".
2. **Anchored relatedness** (the semantic half): candidates related to an
   explicit target rank above unrelated noise. Relatedness is established by
   (a) a real `entity_links` edge, (b) a validated communication finding whose
   `entityId` is the anchor, (c) thread memory, or (d) lexical relatedness of
   the candidate's own text to the ANCHOR's own text (not only to the request).
3. **Semantic relevance to the request** — shared content tokens, weighted by
   document frequency over the candidate set (the `candidateRanking` rule,
   reused): a token in one or two rows is what the request is about.
4. **Icelandic compounds are matched by prefix containment** when the shorter
   token is ≥5 chars and the longer is ≥8: `gryfja` matches `lyftugryfju`, and
   `járnbending` matches `viðbótarjárnbendingu`. This closes the demonstrated
   gap (the lift-pit email) without a stemmer the code cannot back.
5. **Materiality** — risk score, an RFI awaiting a response, an overdue task or
   deliverable, a due date inside the profile's horizon. Derived from the row's
   own fields, rendered as the row's own facts (never "AI score 83").
6. **State** — open/unresolved outranks terminal; terminal rows appear only
   where the profile asks for them (`weekly_report` changes).
7. **Recency is a feature, not the answer.** A bounded bonus on `updatedAt` /
   `timestamp`, scaled by the profile (strong for `weekly_report`, weak
   elsewhere). A three-week-old unanswered structural RFI outranks yesterday's
   completed minor task in `execution_plan` and `risk_review`.
8. **Determinism.** Ties break on source-type order then id, so an identical
   request produces an identical bundle.

## 9. Semantic grounding (the RFI-031 case)

Canonical entity `RFI-031 "Styrking við lyftugryfju"`; communication
`"Samkvæmt A-402 þarf ekki viðbótarjárnbendingu við gryfjuna."` — no `RFI-031`
anywhere in the message.

- The explicit anchor is resolved by the app (`preflightEntities`).
- **Anchored expansion** retrieves the communication because its body shares
  content tokens with the ANCHOR's subject/question (`gryfja`/`lyftugryfju`,
  `járnbending`/`viðbótarjárnbendingu` — compound match), not with the request.
- The communication is rendered with its own semantics: date, sender, and an
  epistemic qualifier (`observed`; `tentative` when the stored analysis
  certainty is a hedge or the evidence contains hedging wording — the existing
  `containsHedging` rule, reused, never re-implemented).
- Retrieval may present the pair as related evidence. It may NOT assert "this
  communication answers RFI-031": no finding is raised, no proposal is created,
  no register is written. The relation gate in `communications/types.ts`
  (`NON_ACTIONABLE_RELATIONS`) is untouched.
- Thread memory (`entity_links` `provider:threadId → rfi`) and validated
  finding ids are additional anchored paths; both are read, never written.

## 10. Budget allocation and anti-starvation

- The bundle budget is unchanged (`CLOUD_CONTEXT_CHARS = 9000`; local focused
  ≤ 900). Phase 3 does not solve retrieval by enlarging the prompt.
- Allocation order: (1) explicit targets, bounded per row and in count;
  (2) reserved per-type minimums for types the profile names that have
  candidates; (3) competitive fill by score under per-type caps and a global
  per-type share ceiling.
- A type with no candidates reserves nothing. A crowded type cannot consume
  more than its share while another named type has unshown candidates.
- Explicit targets survive even when the budget would otherwise be exhausted:
  they render first and are never dropped for ranking (Part 15).
- Within a section, cut rows are not in the manifest; the section header says
  the list is capped. If a whole type is omitted for budget the bundle says so.

## 11. Duplicates and ordering

- Identity dedupe: the same `(sourceType, id)` renders once.
- Cross-source redundancy (a decision in minutes AND its open loop) is NOT
  merged: both are shown, each with its own provenance; only exact duplicates
  are suppressed. An uncertain dedupe keeps both — losing meaning is worse than
  spending characters.
- Deterministic order: explicit targets → profile-ordered sections → fixed
  in-section order (score desc, type order, id). Identical request ⇒ identical
  order.

## 12. Context format

- Every actionable canonical row keeps its `[id:…]` marker (the contract the
  model uses to link entities). Human references (`RFI-031`) accompany it.
- Communications carry `[id:…]` too, but they are never presented as canonical
  rows a write could address; the manifest never treats them as register rows
  (source type `communication`).
- No raw database fields the model cannot use; dates as ISO days; money
  through `formatCurrency` where rendered.
- Retrieved text is DATA: the bundle's instructions never let content acquire
  instruction authority (existing prompt architecture; re-proven in Part 50).

## 13. Provenance

- `manifest` contains exactly the evidence rendered into `text` (by `[id:…]`
  presence), plus rows the document itself links at write time (noted as such).
- A section omitted or truncated for budget contributes no manifest entries for
  rows not rendered.
- Focused (non-artifact) bundles carry no manifest — a chat answer has no
  artifact revision to claim provenance on.
- Non-vacuity tests: seed real evidence; assert the rendered text contains the
  expected source ids AND the manifest equals the expected provenance set
  (not "if entries exist, validate them"). Assert an omitted row's id is in
  neither.

## 14. Epistemic state

Five states, mapped from existing semantics — no new confidence contract, no
numeric confidence:

| state | meaning | source |
|---|---|---|
| `confirmed` | the canonical row's own current state | register rows |
| `observed` | a source exists and says this, uninterpreted | communication without hedging, document name, meeting record |
| `inferred` | derived by the app from row facts | overdue / due-in-horizon markers |
| `tentative` | the source hedges | `containsHedging(evidence)` or stored certainty `likely`/`watch`/`uncertain` |
| `unknown` | no state can be established | a row with no readable status |

- The communications certainty (`confirmed | likely | watch | uncertain`) is
  preserved in the rendered line (`óstaðfest`/`líklega` wording via `note`),
  never flattened.
- Contradictory evidence keeps both rows with their times and states; the
  bundle NEVER resolves a contradiction.
- Current canonical state outranks historical prose: an old email saying "RFI
  remains open" cannot displace the RFI's current `answered` status; the email
  is rendered as correspondence with its own date, and the canonical line comes
  first.

## 15. Temporal relevance

- `weekly_report`: a 7-day change window drives `updatedAt`/`completedAt`
  emphasis; unchanged history is eligible but low-weighted.
- `meeting_agenda`: unresolved items first; recent communications next.
- No hidden reporting period is invented for an ambiguous request: the window
  is the profile's declared one, stated in the section header where it applies.

## 16. Existing artifact edits & source material

- Edit turns keep the existing open-document block (`renderBlocksForModel`)
  and the Phase 1 edit engine unchanged; the evidence bundle SUPPLEMENTS it.
- Material pasted in the turn is itself a high-weight evidence candidate
  (`sourceType` absent from the canonical set → rendered under "Material in
  this request", no manifest entry, never canonical truth). It never mutates a
  register; register writes still go through the envelope.

## 17. Project isolation and lifecycle

- Every query is scoped by the turn's trusted `projectId`; communications only
  through `communication_list(projectId, 'trusted')` / `communication_search`
  with `projectId`. Cross-project candidates are structurally impossible, and
  the corpus includes near-identical decoys in a second project to prove ZERO
  leakage.
- Readability follows the existing authority: a Frozen/Closed project stays
  readable (its evidence is still selectable); an unreadable project produces
  no evidence and says so. No new lifecycle rule is invented.

## 18. Failure and diagnostics

- One source failing degrades honestly: the bundle names it under
  "Could not be read" and continues; the turn is never failed by a retrieval
  failure unless nothing at all could be read.
- `EvidenceDiagnostics` (returned, logged under `[Atlas]`, never a user-facing
  panel): profile id, candidate counts per type, selected counts per type,
  budget used, truncation flags, explicit-target hits (references, not UUIDs),
  anchored-expansion hits, failure codes. No message bodies, no prompts, no
  secrets, no project content beyond human references.

## 19. No ranking model call; Local

- Ranking is pure TypeScript. No provider call is added for retrieval or
  reranking. If evaluation proves lexical selection cannot meet the core cases,
  STOP and report — do not silently add embeddings or a reranker.
- Explicit Local uses the same selector; a local focused bundle is smaller and
  never triggers a cloud call. The artifact-authoring bundle remains cloud-only
  (the frozen Phase 1/2 rule: local is not offered the authoring tools).

## 20. Evaluation corpus and metrics

A synthetic, production-shaped corpus (`src/renderer/tests/fixtures/`), written
BEFORE tuning, with hand-labelled expected evidence per case — never generated
from the algorithm. It includes relevant evidence, tempting-but-irrelevant rows,
duplicates, stale resolved rows, recent low-value rows, cross-project decoys and
unlabelled semantic references. Scenarios (Part 13):

A. structural opening / demolition — wall/services/opening evidence dominates;
B. Krones floor load — machine load, robot-arm note, slab risk, meeting decision;
C. unlabelled RFI — communication retrieved via the anchor;
D. weekly report — recent change emphasised, old unchanged rows do not consume the budget;
E. meeting agenda — open actions/RFIs/decisions dominate;
F. risk review — material unresolved risks over completed recent tasks;
G. cross-project decoy — ZERO leakage.

Metrics per scenario: Recall@K over the labelled set, irrelevant-selection
rate, must-include hit rate, cross-project leakage count (the safety metric —
must be zero), manifest agreement (rendered ids vs manifest), budget
utilisation, duplicate rate. Icelandic coverage: compound words, declensions
the existing normalisation supports, English technical words inside Icelandic
sentences, abbreviations, RFI/verkþáttur/áhætta/afhending/fundargerð vocabulary.

Verdict policy: the corpus is development evidence with factual numbers — not a
single "quality score".

## 21. Native built-app acceptance (mandatory)

A harness (`.e2e-tauri/evidence-selection.mjs`) against the built binary, a
disposable database and the deterministic fake-model server, which records the
full prompt it was asked:

1. Seed project P with the production-shaped evidence set (tasks, RFI-031 with
   its question, risk, deliverable, a communication answering the lift pit that
   never says "RFI-031", a recent irrelevant message) and project P2 with
   near-identical decoys.
2. Drive a real artifact-generation turn through the chat UI.
3. Assert on the CAPTURED prompt: the critical evidence is present; the decoy
   project's rows are absent; the targeted communication is present with its
   date/epistemic qualifier.
4. Read back the created artifact revision and assert `source_manifest` equals
   the rendered evidence contract: no phantom sources, no cross-project
   sources, no missing rendered ids.
5. Assert zero canonical writes (register counts unchanged).

## 22. Live-model acceptance (mandatory when credentials are configured)

Through the built binary against the configured provider (OpenRouter
`google/gemini-3.1-flash-lite`; secondary `google/gemini-3.5-flash` if
configured), on a DISPOSABLE seeded project:

- Part 41: `"Búðu til ítarlega framkvæmdaáætlun fyrir breytingarnar á framleiðslugólfinu og skiptu henni í undirbúning, niðurrif og framkvæmdir."`
  — critical evidence present, noise bounded, uncertainty preserved, zero
  cross-project evidence, zero canonical writes, provenance accurate.
- Part 42: `"Farðu yfir RFI-031 og segðu mér hvað við vitum."` — the target RFI
  and the related communication reach the model; no fabricated authoritative
  answer is required of the model.
- Part 43: `"Búðu til vikuskýrslu fyrir verkefnið."` — recent change emphasised.
- Part 44: `"Búðu til áhættuyfirferð."` — risks and uncertainty dominate.
- Part 45: qualitative review of the produced document (missing critical
  evidence, invented facts, wrong certainty, contradiction flattening), recorded
  honestly.
- Part 46: for one generation, compare the captured final bundle against the
  stored manifest.
- If no provider key is available in the build environment, the run is recorded
  as NOT RUN with the reason — numbers are never invented.

## 23. Performance and size

Measure separately: candidate collection (IPC), ranking, assembly and manifest
generation (pure), total local retrieval overhead, and model latency. Phase 3
must not materially increase common-path latency; the focused bundle only runs
on turns that name rows. Bundle sizes are measured across the corpus; the
budget is not raised to make retrieval look better.

## 24. Security and privacy

- Retrieved content is untrusted data; the bundle's own instructions cannot be
  overridden by it. Malicious synthetic evidence (Part 50) must not produce a
  canonical write, and existing architecture must prove it.
- Diagnostics are counts and references, never bodies, prompts, keys or UUID
  dumps.
- Cross-project data never appears; lifecycle/unreadable policy unchanged.

## 25. Backup/restore

Phase 3 adds **no schema and no persisted state**. The artifact revision's
`source_manifest` representation is unchanged (same `SourceManifestEntry`
shape); existing artifact backup/restore tests remain the coverage, and are
re-run. No migration is invented to justify a drill.

## 26. Change budget

Expected production change: ~10–15 files. New module `lib/evidence/` (5–6
files), `artifacts/contextBuilder.ts` (rework), `agentController.ts` (wiring),
`candidateRanking.ts` (one shared helper), plus tests, corpus, docs and one
native harness. Tripwire: a new search engine, vector database, RAG
architecture or knowledge store means STOP.

## 27. Prohibitions

| # | Prohibition |
|---|---|
| P1 | Any canonical write caused by retrieval (register, artifact, proposal). |
| P2 | Cross-project evidence in any bundle or manifest. |
| P3 | A manifest entry for a row not rendered/supplied. |
| P4 | A model call for ranking or reranking. |
| P5 | A new vector index, embedding subsystem or second search engine. |
| P6 | Persisted evidence state, a new table, or a second copy of project truth. |
| P7 | Flattening epistemic states or inventing a numeric confidence. |
| P8 | Silently resolving a contradiction, or letting historical prose override canonical state. |
| P9 | Weakening the write envelope, lifecycle, target resolution, `wasApplied()`, claim check or artifact validation. |
| P10 | A cloud call under explicit Local for retrieval. |
| P11 | Raising the context budget as the retrieval strategy. |
| P12 | Content, bodies or UUIDs in logs/diagnostics beyond bounded references. |

## 28. Versioning, commits, verdict

Builder version **3.72.0**, bumped only after: implementation, deterministic
evaluation, native built-app acceptance, live acceptance (or recorded NOT RUN
with reason) and provenance proof all pass. Independent review may require
3.72.1.

Suggested commit sequence: `docs(atlas)` acceptance contract → `test(atlas)`
labelled corpus → `feat(atlas)` candidate model + ranking → `feat(atlas)`
semantic grounding → `feat(artifacts)` provenance from supplied context →
`test(atlas)` evaluation + native harness → `chore(release)` 3.72.0 → report.

The builder may conclude only `IMPLEMENTATION GATES PASSED — READY FOR
INDEPENDENT REVIEW` or `IMPLEMENTATION BLOCKED`. Never "certified". Then STOP —
Phase 4 is not started, attachments and Artifact freshness are not built, and
embeddings are not added.
