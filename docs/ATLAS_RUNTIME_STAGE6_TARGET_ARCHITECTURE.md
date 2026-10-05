# ATLAS RUNTIME — STAGE 6
# MEMORY & CONTEXT CONSOLIDATION
## Canonical Target Architecture (Normative Implementation Specification)

> **RELEASED-STATE COMPANION — this document stays FROZEN and is not rewritten.**
> [`ATLAS_RUNTIME_STAGE6_RELEASED_ARCHITECTURE.md`](ATLAS_RUNTIME_STAGE6_RELEASED_ARCHITECTURE.md)
> records what **actually shipped** in **v3.79.19** (certified runtime
> `af7a08029c801a51d5db469c9b8ef2c0ac7947d4`) and marks each item as TARGET vs RELEASED vs
> ADJUDICATED. Read this file for the frozen specification and the companion for the released
> implementation. Practical overview:
> [`ATLAS_RUNTIME_CURRENT_STATE.md`](ATLAS_RUNTIME_CURRENT_STATE.md).

- **Status:** FROZEN — normative. Supersedes all exploratory Stage-6 audit/review outputs.
- **Baseline frozen runtime:** **v3.79.18**
- **Certified runtime commit:** `6cce9c4756ce96f7002efc2c150f70d21680b6fa`
- **Current HEAD at freeze:** `3db4f9a`
- **Architecture gate:** Kimi K2.6 final gate — `STAGE 6 ARCHITECTURE PASSED WITH MINOR
  SPEC CORRECTIONS — APPLY DOC-ONLY CORRECTIONS THEN FREEZE`.
- **This document:** docs-only. It changes no runtime code, creates no branch, creates no
  migration, implements no Stage-6 code and does not begin Stage 7.

> **How to read this document.** This is the single canonical specification for Stage 6.
> Where the Kimi K2.6 final gate report and this document disagree, **this document wins**.
> The gate result carried a small number of semantic inconsistencies; they were resolved
> here rather than copied. The index in §0 records each correction and the section that
> owns its final wording.

---

## 0. SPECIFICATION CORRECTIONS APPLIED TO THE GATE REPORT

This document does **not** reproduce the final gate verbatim. The following corrections are
the normative resolution. They are specification corrections only — no runtime behaviour is
changed by writing them down.

| # | Correction | Owned by |
|---|---|---|
| C1 | Do **not** add a `user_assertion` member to the frozen Stage-5 `SourceClass`. Assertion identity is a context `kind` and a manifest `sourceType`, not a source class. | §5, §6, §10 |
| C2 | `project_memory_assertions` is project + global scope only; the exact schema in §7 is final. | §7 |
| C3 | Manual memory **fails closed**; an arbitrary manual entry is not `observed`. | §11 |
| C4 | Promotion never upgrades semantics and is never currentness. Copy from the source candidate; missing becomes `unknown`. | §8, §9 |
| C5 | Unknown durability: *confirmed absence of data* is distinguishable from *known value*. | §24 |
| C6 | Do **not** invent an assertion relation enum. Lineage is `replaces_id`; the rendered relation is the real repository relation vocabulary. | §9, §6 |
| C7 | Artifact manifests may cite promoted assertions with `sourceType = assertion` + the assertion id; semantics preserved; origin kept separate. | §10 |
| C8 | Final context profile matrix; promoted assertions are in-scope for chat/artifact/notebook and **not** ambient for loop/communication analysis. | §16 |
| C9 | Living brief prose is transient/on-demand/non-persisted. **No `project_briefs` ALTER TABLE.** | §19 |
| C10 | Digest and PROJECT_STATE are classified `model_narrative` / `model_interpretation` / `inferred` when known model-generated. Legacy unknowns stay unknown. Currentness is derived at read time. | §20, §21, §24 |
| C11 | Every KB retrieval route classifies **before** model rendering; no-project writes/serches obey the explicit-scope rule. | §23 |
| C12 | The local volatile tail must actually fit the slack above the directive reserve. Target ≤ 2,000 chars. | §18 |
| C13 | Cloud `ContextBundle` is bounded (~4,000 chars hard cap); no unlimited spillover. | §18 |
| C14 | Conversation retention values are **tunable product policy defaults**, not architectural truth. | §27 |
| C15 | Project switch rebuilds all structured project context; only global assertions and the visible transcript survive. | §12, §13 |
| C16 | Working set carries a project stamp and a render-time mismatch guard; caller discipline is insufficient. | §14 |
| C17 | Deterministic content/source-addressed dedupe with an explicit nullable sentinel; never semantic similarity. | §17 |
| C18 | Phasing must not create dual ambient context paths; a producer's old ambient injection is removed in the same phase it is wired into the bundle. | §31 |

---

## 1. PURPOSE

Stage 6 (Memory & Context Consolidation) answers **what Atlas remembers, for how long,
from which source, with what provenance, and how it is reused** — and, equally, what Atlas
must **stop** feeding itself.

The release closes five concrete defects established by the As-Is audit
(`docs/ATLAS_RUNTIME_AS_IS_AUDIT.md`):

1. **Federated, unstamped context.** Eight independent producers merge at the volatile tail
   (`atlasPrompt.ts`) with no single serialized context object, no shared budget and no
   shared provenance vocabulary.
2. **Model prose posing as memory.** Minni (`atlas_memory`) writes decayed model prose into
   the chat and loop prompts; the living project brief serves LLM narrative to
   `get_workspace_insights` / `analyze_and_create_tasks` with no manifest and no refresh
   guarantee, and persists only in localStorage — not in the DB backup.
3. **Durable user memory has no first-class home.** A user "remember this" either lands in
   model-owned Minni or in a manual MemoryVault entry with no provenance and no promotion
   path.
4. **Cross-project leakage surfaces.** Raw cross-context (`sharedContext`), conversation
   continuity and `PROJECT_STATE` are injected ambiently and are not structurally scoped.
5. **No single evidence vocabulary at the context boundary.** Stage 5 built the vocabulary
   (`SourceClass`, `EvidenceBasis`, `EvidenceEpistemic`, `Currentness`, `Modality`,
   `DocRole`) for work products, but the chat/notebook context path does not use it.

Stage 6 produces **one** transient `ContextBundle` that owns scope, selection, dedupe,
budget and rendering; **one** durable user-memory table (`project_memory_assertions`); and
**one** classification quarantine for model-generated narrative. It adds no second truth,
no second assistant, no second executor and no Stage-7 autonomy.

---

## 2. FROZEN BASELINE

- **Frozen runtime:** v3.79.18, certified at `6cce9c4756ce96f7002efc2c150f70d21680b6fa`.
- **This operation's HEAD:** `3db4f9a` (working tree clean at the start of the operation).
- **Current database schema version:** **v40** (`PRAGMA user_version = 40`, artifacts).
  Stage 6 introduces **v41** (§29) and nothing else.
- **Stage-1–5 are frozen.** Their certifications are the baseline:
  - `docs/ATLAS_RUNTIME_STAGE1_CERTIFICATION.md`
  - `docs/ATLAS_RUNTIME_STAGE2_CERTIFICATION.md`
  - `docs/ATLAS_RUNTIME_STAGE3_CERTIFICATION.md`
  - `docs/ATLAS_RUNTIME_STAGE4_CERTIFICATION.md` / `…_BASELINE.md`
  - `docs/ATLAS_RUNTIME_STAGE5_CERTIFICATION.md` / `…_EVIDENCE_INTEGRITY.md`
- **AR-002 is frozen.** `docs/ATLAS_3.79.18_AR002_FINAL_CERTIFICATION.md`.
- **Normative predecessors (read-only, retained):**
  `docs/ATLAS_RUNTIME_AS_IS_AUDIT.md`, `docs/ATLAS_RUNTIME_TARGET_PLAN.md`.
  The exploratory Stage-6 audit/review outputs are **not deleted** and remain context.

`git diff --name-only` for this operation must show exactly one file:
`docs/ATLAS_RUNTIME_STAGE6_TARGET_ARCHITECTURE.md`.

---

## 3. STAGE-6 CORE QUESTION

> **Which remembered things may appear in a given Atlas context, in what order of
> authority, with what provenance, inside what budget — and which remembered things must
> never appear there at all?**

Every rule in this document is a consequence of that question. Memory is not "everything
Atlas has seen"; memory is a set of **typed, scoped, provenance-carrying records** that a
transient bundle may select from under a hard budget, where canonical application state is
always the truth and everything else is annotated as such.

---

## 4. NON-GOALS / STAGE-7 BOUNDARY

Stage 6 deliberately does **not**:

- add a model-owned or autonomous assertion writer;
- add a second assistant, a second executor, a worker pool, an intelligence tier or a Skill
  engine;
- add a generic vector "memory" store, an embeddings index for memory, or a lakehouse;
- change the canonical registers, projects, tasks, or the write authority chain
  (`writeEnvelope` → `targetResolution` → `projectAuthority` → `toolExecutor` →
  `wasApplied`);
- change the Stage-5 vocabulary or its evidence subsystem's ownership;
- move a record into the browser (no new localStorage home for a durable record);
- implement Stage 7 (memory *anti-drift* consolidation of the remaining legacy duplications
  listed in `ATLAS_RUNTIME_TARGET_PLAN.md` §Stage 7). Stage 7 may later retire dead paths;
  Stage 6 only decides the target and removes the Stage-6-scope ambient paths named here.

**No Stage-7 autonomy.** Stage 6 grants no new autonomous write capability. No new tool is
added to `AUTONOMOUS_TOOL_WHITELIST` by Stage 6 unless a later, separately reviewed release
says so explicitly.

---

## 5. FROZEN STAGE-1–5 INVARIANTS

These are inherited whole and Stage 6 must not weaken any of them.

- One Atlas identity; one tool executor; one Skill executor; one Mission evaluator; one
  Activity writer.
- Canonical identity: writes resolve through `targetResolution.ts`; `wasApplied()` is the
  only mutation truth; a refusal is never announced as success.
- `writeEnvelope` bounds a turn's authority; a single-item request may not fan out.
- `projectAuthority` / `isManageableProject` apply to every project-scoped write; Frozen /
  Closed / unreadable refuse mutation and leave reads available.
- Evidence is a subsystem, not a second truth: every Stage-5 candidate is a **reference** to
  a real row; nothing in the evidence layer is persisted as project truth.
- **TIMESTAMP ≠ CURRENTNESS.** A recent timestamp is not present knowledge.
- **CONTRADICTION ≠ TENTATIVE.** Contradiction is a *relational* fact between sources;
  epistemic states are unchanged by it.
- **MANUAL MEMORY ≠ MODEL MEMORY.** User-authored/promoted memory and model-generated
  narrative are separate classes and never merge.
- **CONVERSATION ≠ PROJECT MEMORY.** A turn's transcript is continuity; it is never project
  evidence or project truth.
- **UNKNOWN remains UNKNOWN.** Unknown never normalises to `current`, to `observed`, or to
  the first member of a vocabulary.

### 5.1 The frozen Stage-5 vocabulary (quoted from source, not reconstructed)

Source of truth: `src/renderer/lib/evidence/types.ts` and
`src/renderer/lib/evidence/vocabulary.ts`.

```ts
// evidence/types.ts
export type SourceClass =
  | 'application_state'
  | 'project_evidence'
  | 'reference_material'
  | 'work_product'
  | 'conversation'
  | 'model_narrative'
  | 'unknown';

export type EvidenceBasis =
  | 'canonical_application_state'
  | 'direct_visual_record'
  | 'direct_site_observation'
  | 'design_intent'
  | 'regulatory_requirement'
  | 'technical_reference'
  | 'reported_information'
  | 'user_confirmation'
  | 'authored_work_product'
  | 'model_interpretation'
  | 'historical_precedent'
  | 'unknown';

export type EvidenceEpistemic = 'confirmed' | 'observed' | 'inferred' | 'tentative' | 'unknown';

export type Currentness = 'current' | 'superseded' | 'unknown';

export type EvidenceModality =
  | 'native_text' | 'vision_transcription' | 'visual_observation' | 'mixed' | 'unknown';

export type DocRole =
  | 'drawing' | 'specification' | 'manual' | 'standard' | 'regulation' | 'report'
  | 'correspondence' | 'calculation' | 'photograph' | 'published_work_product'
  | 'digest' | 'project_state' | 'unknown';
```

`evidence/vocabulary.ts` exports the corresponding runtime arrays `SOURCE_CLASSES`,
`EVIDENCE_BASES`, `CURRENTNESS_STATES`, `EVIDENCE_MODALITIES`, `DOC_ROLES`, plus the
fail-closed parsers (`parseSourceClass`, `parseEvidenceBasis`, `parseCurrentness`,
`parseModality`, `parseDocRole`), the `…OrUnknown` defaults, and
`renderSemanticTokens`. Stage 6 **imports** these; it never re-declares them.

### 5.2 `EvidenceSourceType` (quoted from source)

```ts
// evidence/types.ts
export type EvidenceSourceType =
  | 'task' | 'risk' | 'rfi' | 'deliverable' | 'event' | 'meeting_minutes'
  | 'communication' | 'open_loop' | 'document' | 'material' | 'attachment';
```

Stage 6 **adds `'assertion'` to this union, additively** (§10). It does **not** touch
`SourceClass`.

### 5.3 The frozen relation vocabulary (Correction 6)

There is **no** type named `EvidenceRelation` in this repository. Two real, separate relation
vocabularies exist and must not be conflated:

1. **`EntityRelation`** — the relation vocabulary Stage-5 evidence rendering actually uses
   for a communication's anchor finding. Source: `src/renderer/lib/communications/types.ts`.
   Rendered by `evidence/collect.ts` as `[<relation>]` inside a candidate's note, defaulting
   to `related`.

   ```ts
   export type EntityRelation =
     | 'related' | 'informs' | 'answers' | 'modifies' | 'contradicts' | 'supersedes';
   ```

2. **`entity_links.relation`** — a free-string graph edge set, **not** an evidence relation.
   Source: `src/renderer/lib/bindings/EntityLink.ts` doc comment and
   `threadEntityMemory.ts`: `affects | blocks | arises_from | discusses | supersedes`, plus
   the thread-memory value `thread_about`. These are storage edge labels; they are **not**
   the frozen evidence relation vocabulary and must not be treated as one.

**Stage-6 rule.** The assertion table has **no relation column** (§7). Durable replacement
lineage is `replaces_id`. When a context or evidence render must surface that relationship,
it renders the real `EntityRelation` member **`supersedes`**. Stage 6 introduces **no**
`corrects` and **no** `supports`, and does not overload `affects` / `thread_about` as
evidence relations.

---

## 6. FINAL STORE CLASSIFICATION

Authoritative classification for every remembered thing after Stage 6. **A** = canonical
application state; **B** = project knowledge/evidence; **C** = conversation/working memory;
**D** = durable user/assistant memory; **E** = generated cache/summary.

| Store | Class before | Stage-6 owner / fate | Ambient into bundle? |
|---|---|---|---|
| Registers, projects, tasks, notes, events, deliverables, risks, RFIs, etc. | A | **A — unchanged.** Application-owned truth. | Selected as canonical state only. |
| Stage-5 evidence subsystem (`lib/evidence/*`) | B | **B — unchanged.** Reference-only candidates. | Yes, as focused/selected evidence. |
| `communications` ledger (v36) | B | **B — unchanged.** Canonical evidence. | Pointers only. |
| `project_memory_assertions` (**new, v41**) | — | **D — NEW durable user memory owner.** | Yes when profile admits it. |
| `atlas_memory` (Minni, v20) | D | **F — legacy read-only. No new writes. No ambient injection.** | **No.** |
| Manual MemoryVault entries (`atlas_memory` rows) | D | **G — cutover to assertions; legacy rows read-only.** | **No** (legacy). |
| `assistant_open_loops` (v39) | D/C | **D — kept.** Assistant memory, not assertion. | Yes where profile admits it. |
| `assistant_alias` (v39) | D | **D — kept.** One alias → at most one project. | Yes where relevant. |
| `assistant_focus_v1:<convId>` (`app_state`) | C | **C — kept.** Conversation-scoped pointer, TTL. | Yes (continuity). |
| `entity_links` (v25) | D | **D — kept.** Graph edges. | Only as relation provenance. |
| Briefing watermark (`app_state`) | D | **D — kept.** Advances on delivery only. | As delivered-fact line. |
| `projects.metadata.profile` | D | **D — kept.** Bounded operating context. | Yes where profile admits it. |
| Conversation history (`ai_conversations`) | C | **C — continuity only.** | Bounded continuity. |
| `historySummary` rolling summary | E | **E — model narrative.** Not ambient by default. | Only when explicitly requested. |
| Working set (`list_*` ids) | C | **C — recall aid.** Now project-stamped. | Yes (working set), guard-gated. |
| Cross-context `sharedContext` (localStorage) | C | **H — REMOVED.** | **No.** |
| Living brief / `project_briefs` | B/E | **I — derived/transient; no persisted generated prose.** | Derived only where requested. |
| Digest `knowledge_base_documents` (`isDigest`) | E | **J — persisted classified model narrative.** | Classified retrieval only. |
| PROJECT_STATE doc | E | **K — derived classified view/document.** | Classified retrieval only; no raw ambient injection. |
| Pulse (`pulseStore` / `projectPulse`) | E | **L — UI cache only.** | **No.** |

**A note on meaning.** "Durable" means *a row survives restart and is in the DB backup* —
it does **not** mean *project truth*. Only class A is project truth. Classes B–E are labelled
as what they are, at the point they enter the prompt.

---

## 7. `project_memory_assertions` SCHEMA

Scope is **project + global only**. There is **no** conversation scope. This is the final
schema (Correction 2, reproduced exactly).

```sql
CREATE TABLE IF NOT EXISTS project_memory_assertions (
  id TEXT PRIMARY KEY,

  scope TEXT NOT NULL
    CHECK(scope IN ('project', 'global')),

  project_id TEXT
    REFERENCES projects(id) ON DELETE CASCADE,

  content TEXT NOT NULL,

  origin TEXT NOT NULL
    CHECK(origin IN ('user_promoted', 'user_manual')),

  source_class TEXT NOT NULL
    CHECK(source_class IN (
      'application_state',
      'project_evidence',
      'reference_material',
      'work_product',
      'conversation',
      'model_narrative',
      'unknown'
    )),

  evidence_basis TEXT NOT NULL
    CHECK(evidence_basis IN (
      'canonical_application_state',
      'direct_visual_record',
      'direct_site_observation',
      'design_intent',
      'regulatory_requirement',
      'technical_reference',
      'reported_information',
      'user_confirmation',
      'authored_work_product',
      'model_interpretation',
      'historical_precedent',
      'unknown'
    )),

  epistemic TEXT NOT NULL
    CHECK(epistemic IN (
      'confirmed',
      'observed',
      'inferred',
      'tentative',
      'unknown'
    )),

  currentness TEXT NOT NULL
    CHECK(currentness IN (
      'current',
      'superseded',
      'unknown'
    )),

  status TEXT NOT NULL DEFAULT 'active'
    CHECK(status IN ('active', 'retracted')),

  replaces_id TEXT
    REFERENCES project_memory_assertions(id)
    ON DELETE SET NULL,

  dedupe_key TEXT NOT NULL UNIQUE,

  origin_source_type TEXT,
  origin_source_id TEXT,
  origin_source_revision TEXT,
  origin_excerpt TEXT,

  promoted_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,

  CHECK ((scope = 'project') = (project_id IS NOT NULL)),

  CHECK (NOT (
    status = 'retracted'
    AND currentness = 'current'
  )),

  CHECK (
    replaces_id IS NULL
    OR replaces_id <> id
  ),

  CHECK (
    origin = 'user_manual'
    OR (
      origin = 'user_promoted'
      AND origin_source_type IS NOT NULL
      AND origin_source_id IS NOT NULL
      AND origin_excerpt IS NOT NULL
    )
  )
);
```

Indexes (final):

```sql
CREATE INDEX IF NOT EXISTS idx_assertions_project    ON project_memory_assertions(project_id);
CREATE INDEX IF NOT EXISTS idx_assertions_scope      ON project_memory_assertions(scope);
-- dedupe_key already has a UNIQUE constraint and thus an implicit index.
CREATE INDEX IF NOT EXISTS idx_assertions_replaces   ON project_memory_assertions(replaces_id);
```

**Column-value vocabularies are the frozen Stage-5 vocabularies from §5.1.** The CHECK lists
above are the source-text spelling of `SOURCE_CLASSES`, `EVIDENCE_BASES`, `EVIDENCE_EPISTEMIC_STATES`
and `CURRENTNESS_STATES`. The migration and the TypeScript layer must both parse against the
modules, never against a retyped list (the `registerStatusParity` lesson).

### 7.1 Application validation beyond the schema

SQLite cannot express these; the application (`assertions/validate.ts`, one owner) must
guarantee them **before write and on read**:

1. **Compatible scope.** `replaces_id` may only link two assertions of compatible scope —
   project↔project, global↔global.
2. **Same project.** When both are project-scoped, both `project_id` values are equal.
3. **No replacement cycle.** Following `replaces_id` from any row terminates; a cycle is
   refused.
4. **No cross-kind lineage.** A **global** assertion may not replace a **project** assertion.
5. **No cross-kind lineage (inverse).** A **project** assertion may not replace a **global**
   assertion.
6. **Promoted provenance completeness.** A `user_promoted` row carries
   `origin_source_type`, `origin_source_id` and `origin_excerpt` (the CHECK enforces it; the
   app refuses earlier with a human reason).
7. **`dedupe_key` uniqueness** is idempotency, not equivalence (§17).

---

## 8. ASSERTION WRITE / PROMOTION CONTRACT

### 8.1 Origins

Only two runtime origins exist:

- `user_promoted` — the user explicitly promoted an already-classified statement from a
  conversation/source. Provenance columns are mandatory.
- `user_manual` — the user typed a memory directly (e.g. MemoryVault). Provenance columns
  may be absent.

**There is no `system` and no `model` origin.** No autonomous loop, tool run, proposal
apply, digest or background cycle may insert, update, retract or promote an assertion row.

### 8.2 Promotion preserves semantics (Correction 4)

```
PROMOTION ≠ CONFIRMATION UPGRADE
PROMOTION ≠ CURRENTNESS
```

A promoted assertion **copies** these from the source candidate, unchanged:

- `source_class` ← `candidate.sourceClass`
- `evidence_basis` ← `candidate.evidenceBasis`
- `epistemic` ← `candidate.epistemic` (a Stage-5 `EvidenceEpistemic`)
- `currentness` ← `candidate.currentness`

A missing or untrusted classification becomes `unknown`, never a guess. Promotion must
**not** automatically assign `confirmed` or `current` because the user said "remember this".

Worked examples (normative):

- *"All four V02 openings are new."* confirmed by the user →
  `source_class = conversation`, `evidence_basis = user_confirmation`,
  `epistemic = confirmed`, `currentness = unknown` **unless** the source candidate carried a
  deterministic currentness rule.
- *"We usually use 150 mm slabs on these projects."* → `source_class = reference_material`,
  `evidence_basis = historical_precedent`, `epistemic` unchanged from the source. It is
  **not** `source_class = historical_precedent` — `historical_precedent` is an
  `EvidenceBasis`, not a `SourceClass`.
- *Non-project evidence* (e.g. a regulation the user cites) keeps
  `source_class = reference_material`.

### 8.3 Promotion is not confirmation, and confirmation is not promotion

A user confirming a fact this turn produces a Stage-5 `conversation` candidate with
`evidence_basis = user_confirmation` and an epistemic state that turn supports. Promotion is
a *separate, explicit* act that copies that candidate into durable memory. A promoted
assertion does not retroactively strengthen the source, and a source being `confirmed` does
not make its assertion `current`.

### 8.4 Scope

- **Project scope:** the assertion belongs to exactly one project. `ON DELETE CASCADE`:
  deleting the project removes its assertions.
- **Global scope:** the assertion belongs to no project (`project_id IS NULL`) and applies
  across projects. A global assertion must be explicitly created as global; the UI must not
  silently promote a project statement to global.

---

## 9. ASSERTION CURRENTNESS / LINEAGE / RETRACTION

### 9.1 Lineage is structural, not an enum

Replacement lineage lives in **`replaces_id`**. There is no `relation` column and no
assertion-specific relation enum (Correction 6). When a render needs to expose the
relationship it uses the real `EntityRelation` member **`supersedes`** (§5.3).

### 9.2 Retraction

- `status = 'active' | 'retracted'`.
- A retracted assertion may **not** be `currentness = 'current'` (schema CHECK).
- Retraction is not deletion: the row, its provenance and its lineage survive.
- A retracted assertion is not injected as durable memory; a retrieval may still find it,
  rendering `[currentness:superseded]` / retracted status, because history stays
  retrievable (Stage-5 rule: superseded ≠ hidden).

### 9.3 Replacement and currentness (Correction 4 worked case)

*"Opening 4 already existed."* creates a **new** assertion. The old assertion becomes
`currentness = 'superseded'` **because the explicit replacement lineage establishes it
deterministically** (`replaces_id` from the new row points at the old). The **new**
assertion's own `currentness` is still whatever its source candidate supports — it is **not**
automatically `current`.

Lineage is set by the application **after resolving the exact prior assertion** (by the
dedupe/lineage rule in §17). The writer never guesses a `replaces_id`.

### 9.4 Read-time currentness safety

`currentness` on an assertion row is a **stored classification copied at promotion**, not a
live truth. Because it can go stale, assertional currentness is treated the same way as
document currentness: a renderer may recompute or annotate it when the application holds a
live basis, but it must never silently promote `unknown` to `current`. Unknown stays unknown.

---

## 10. ASSERTION ARTIFACT-MANIFEST CONTRACT

### 10.1 Eligibility

- An **ordinary turn-scoped conversation** candidate is `manifestEligible = false`.
- An **explicitly promoted assertion** is `manifestEligible = true`.
- Explicitly promoted assertions **are eligible for Artifact context when relevant**
  (Correction 7).

### 10.2 Manifest identity

When an artifact revision cites a promoted assertion:

- `sourceType = 'assertion'` (the additive `EvidenceSourceType` member, §5.2)
- `sourceId = <assertion row id>`
- and the entry **preserves** `sourceClass`, `evidenceBasis`, `epistemic`, `currentness`
  from the assertion row.

Origin traceability is carried **separately** and never folds into the semantics:

- `origin_source_type`
- `origin_source_id`
- `origin_source_revision`
- `origin_excerpt`

### 10.3 Do not fake a class

An assertion is **not** rewritten to `application_state` or `project_evidence` merely
because it became durable. A user's promoted belief is still a user belief: if it was
`conversation` + `user_confirmation`, it stays exactly that in the manifest.

`assertion` is a **manifest-source extension** (`EvidenceSourceType`). It does **not**
change `SourceClass` (Correction 1, Correction 7).

---

## 11. MINNI / MANUAL MEMORY FINAL POLICY

### 11.1 Model-generated Minni (F)

- **No new writes.** `extractMemory` / the loop's model-memory writer is stopped.
- **Legacy read-only.** Existing `atlas_memory` rows remain readable; no destructive
  migration.
- **No ambient prompt injection.** Minni is removed from the chat memory section and from
  the loop's `RECENT ATLAS DECISIONS` section. It is not a bundle producer.

### 11.2 Manual memory (G) fails closed (Correction 3)

Do **not** default an arbitrary manual MemoryVault entry to `epistemic = observed` merely
because the user typed it. A manually entered memory may be a fact, a belief, a preference,
a guess, a historical note, an instruction, or unknown. Without an explicit classified
source:

```
origin         = user_manual
source_class   = unknown
evidence_basis = reported_information
epistemic      = unknown
currentness    = unknown
```

This is the **fail-closed default**. Only when the user explicitly promotes an
already-classified conversation statement does the row become `origin = user_promoted` and
**preserve that source candidate's semantics** (§8.2).

### 11.3 Cutover

- New manual memories are written to `project_memory_assertions`.
- Existing `atlas_memory` manual rows are **not** auto-migrated into assertions (that would
  fabricate provenance). They remain readable as legacy until a user explicitly promotes
  one, at which point the normal promotion contract applies.
- `MemoryVault.tsx` becomes a view over assertions (new + legacy), never a second writer.

---

## 12. PROJECT ISOLATION

Isolation is **structural, not score-based** (Correction 15 / invariant Q).

1. **Every producer is project-scoped.** Canonical state, evidence, assertions, open loops,
   working set, work-product refs, focus and continuity are resolved for **one effective
   project id** per turn.
2. **No cross-project retrieval by default.** A project-scoped bundle never contains another
   project's row, assertion, loop, episode or id. Only **global** assertions (scope =
   global) cross the boundary, and only because they were explicitly created global.
3. **No score can drag a foreign row in.** Relevance ranking runs **after** the project
   filter; a higher-scoring foreign row is dropped, not admitted.
4. **A named reference resolves within the effective project.** A reference held by two
   projects is ambiguous and dropped (existing `entityPreflight` rule). An explicit target
   whose own `projectId` differs from the effective project is dropped before collection
   (existing Stage-5 rule in `EvidenceTarget.projectId`).
5. **Deleting a project cascades** its assertions (`ON DELETE CASCADE`); global assertions
   are untouched.

---

## 13. CONVERSATION CONTINUITY

Conversation is **continuity, not project truth** (invariant N).

- Continuity is the bounded, recent user/assistant prose for the **current conversation**,
  plus the conversation-scoped working memory pointer (`assistant_focus_v1:<convId>`, TTL).
- Raw conversation prose is **never** promoted to project memory automatically. Only an
  explicit, provenance-carrying promotion may create an assertion.
- No global recent-conversation injection: continuity is scoped to the conversation, and
  structured material is scoped to the effective project.
- Model-generated rolling summary (`historySummary`) is class E and is **not ambient**. It
  is included only when the profile explicitly asks for it.

### 13.1 Project switch (Correction 15)

Switching **G9 → Project B** inside the same visible conversation:

- The transcript **remains visible** and the normal recent message history may remain part
  of the conversation.
- **All structured project ContextBundle material is rebuilt for Project B.** Clear/drop:
  - G9 assertions
  - G9 evidence
  - G9 open loops
  - G9 work-product refs
  - G9 canonical project state
  - G9 working-set ids
  - G9 focus pointers
- **Retain only:** explicit **global** assertions and the user's visible conversation
  transcript.
- The prompt must clearly distinguish **CONVERSATION HISTORY** from **CURRENT PROJECT
  CONTEXT**, so prior G9 turns cannot be treated as Project-B evidence.

---

## 14. WORKING SET

The working set is a **recall aid, not authority** (existing rule).

- `WORKING_SET_CAP` stays `{ local: 12, cloud: 60 }`.
- **Clear on effective project change** — existing rule, retained.
- **Plus a project stamp:** the working set records the effective `projectId` it was built
  for.
- **Plus a render-time mismatch guard (Correction 16).** If
  `workingSet.projectId !== effectiveProjectId`, the bundle renders **nothing** for the
  working set and resets/clears it. **Caller discipline alone is insufficient** — the
  render-time guard is the actual safety boundary.
- Writes still resolve through `targetResolution.ts`; a stale or foreign id never grants a
  write.

---

## 15. CONTEXTBUNDLE BOUNDARY

`ContextBundle` is **transient and never persisted**. It owns exactly five concerns:

1. **scope**
2. **selection**
3. **dedupe**
4. **budget**
5. **rendering**

It owns nothing else. It is not a store, not a truth, not a cache, not a second memory. Its
lifetime is one prompt build.

### 15.1 Inputs

The bundle may select from these producers, each of which is a **reference** to existing
state:

- current object (open artifact/document, named target)
- working set (project-stamped)
- canonical live state (registers/tasks/etc. for the effective project)
- assistant situation (freshness, pending analyses/proposals, ambiguity, Dagatal, Activity)
- assistant context (focus, project, people, aliases, open loops, episodic pointers)
- focused Stage-5 evidence
- durable user memory (promoted assertions)
- open loops
- bounded conversation continuity
- work-product references

### 15.2 Candidate identity (Correction 1)

The bundle's unit is a `ContextCandidate`:

```ts
type ContextCandidateKind =
  | 'canonical_state'
  | 'project_evidence'
  | 'durable_user_memory'   // a project_memory_assertions row
  | 'open_loop'
  | 'conversation_continuity'
  | 'work_product_ref'
  | 'current_object'
  | 'working_set';
```

A durable assertion is represented by **`kind = 'durable_user_memory'`**, and its
`sourceClass` / `evidenceBasis` / `epistemic` / `currentness` are the **assertion row's own
values** (which were themselves copied from the source candidate at promotion). Where an
assertion is used by an artifact manifest, `sourceType = 'assertion'` (§10).

**Do not add `user_assertion` to `SourceClass`.** "This came from the assertion table" is
*where it is stored*, not *what relationship it has to the project* — the assertion preserves
the original Stage-5 semantic classification.

### 15.3 Non-goals inside the bundle

- No producer may bypass selection and write raw text into the prompt.
- No producer may exceed the bundle cap by "important" exception.
- The bundle never grants write authority.

---

## 16. CONTEXT PROFILES

The final profile matrix (Correction 8). Promoted assertions are in scope for **chat
cloud**, **chat local**, **artifact** and **notebook**; they are **not** ambient for **loop**
or **communication analysis**.

| Capability | canonical state | focused evidence | promoted assertions | conversation continuity | work-product refs | generated narrative prose |
|---|---|---|---|---|---|---|
| **CHAT CLOUD** | Yes | Yes | **Yes** | Yes (current continuity) | Yes (relevant refs) | **No ambient** |
| **CHAT LOCAL** | Tiny | Tiny | **Yes** | Minimal | Minimal | **Zero generated** |
| **LOOP** | Yes (observation/state) | Open loops + intents + inbox/execution hints | **ZERO generic promoted assertions** | **ZERO** | — | **ZERO generated memory prose** |
| **ARTIFACT** | Relevant | Stage-5 evidence | **Yes** | **No raw continuity** | Yes | **No ambient** |
| **NOTEBOOK** | Relevant | Retrieved/classified Stage-5 evidence | **Yes** | Notebook continuity | Yes | Classified Digest / PROJECT_STATE **only when explicitly selected/retrieved** |
| **COMMUNICATION ANALYSIS** | Specialist bounded input | canonical candidate records + source communication | **NO generic assertion injection by default** | No | — | No full ContextBundle payload |

Notes:

- The earlier gate contradiction — a matrix that excluded promoted assertions while prose
  said "canonical state + relevant assertions" — is resolved **in favour of inclusion** for
  chat/artifact/notebook and **exclusion** for loop/communication analysis.
- **LOOP** gets canonical observation, open loops, intents and inbox/execution hints only.
  It does get zero generic promoted assertions even though a promoted assertion is durable:
  the unattended loop must not act on user memory as if it were a project instruction.
- **COMMUNICATION ANALYSIS** remains a specialist bounded input. It receives the canonical
  candidate records plus the source communication; it does **not** receive a full
  `ContextBundle` payload.
- **CHAT LOCAL** gets zero historical material unless the user explicitly requests it; an
  explicit request displaces lower-priority context within the **same** hard cap.
- Ambiguity about the profile resolves to the **narrower** profile, never the broader one.

---

## 17. DEDUPLICATION

Deduplication is **deterministic, content/source-addressed, idempotent**. It is **not**
semantic equivalence (Correction 17).

- **No Jaccard / cosine / embedding similarity** decides whether two assertions are "the
  same". Dedupe provides idempotency only; it must **not** decide semantic equivalence.
- A nullable source is represented by a **stable sentinel**, never by an omitted field, so
  the key cannot drift when a value is absent.

Canonical key concept:

```
dedupe_key = hash(
  scope,
  project/global identity,            // project_id, or a fixed GLOBAL sentinel
  origin,
  origin_source_type  or 'manual',
  origin_source_id    or 'none',
  normalized_content_hash(content)
)
```

- `normalized_content_hash` is a deterministic normalisation (e.g. Unicode NFC, case-fold,
  whitespace collapse) — a stated, tested normalisation, not a similarity metric.
- A correction with **different content** creates a **new** row. The application then sets
  `replaces_id` after resolving the **exact prior assertion**.
- Re-issuing the **same** content with the same source is idempotent: `INSERT … ON CONFLICT`
  / pre-check returns the existing row without duplicating.
- `dedupe_key` has a UNIQUE constraint (§7) — the database is the final guard.

### 17.1 Lineage resolution

After a new (non-duplicate) assertion is created:

1. The application resolves the exact prior assertion it supersedes (same scope + project,
   same logical content target — resolved deterministically, never by similarity).
2. If found, set `new.replaces_id = prior.id` and `prior.currentness = 'superseded'`.
3. Application validates §7.1 rules (compatible scope, same project, no cycle, no
   cross-kind lineage).
4. If no exact prior exists, `replaces_id` stays NULL and the prior's currentness is
   untouched.

---

## 18. TOKEN BUDGETS

Budgets are **hard caps**, not targets. The global bundle cap always wins.

### 18.1 Local budget must actually fit (Correction 12)

The frozen local contract:

```
LOCAL_DIRECTIVE_RESERVE_CHARS = 22,000
DEFAULT_LOCAL_CONTEXT_CHARS   = 24,000
slack above the reserve       =  2,000
```

Stage 6's volatile tail must fit **inside that slack**. It must **not** raise either limit.

**Outside `ContextBundle`** (rendered directly into the volatile tail):

| Item | Ceiling |
|---|---:|
| date/time header | ≤ ~100 |
| capability block | ≤ ~250 |
| **Total outside bundle** | **≤ ~350** |

**Inside `ContextBundle`** — hard render cap **1,600 chars**. Suggested competing ceilings
(ceilings, not guaranteed allocations):

| Category | Ceiling |
|---|---:|
| turn / current object | 180 |
| working set | 200 |
| canonical state | 300 |
| focused evidence | 250 |
| durable user memory (promoted assertions) | 200 |
| open loops | 150 |
| conversation continuity | 180 |
| work-product refs | 100 |

**Local total:** `~350 + 1,600 = ~1,950 ≤ 2,000` → **fits**.

Rules:

- **The global 1,600-char bundle cap wins** over any per-category ceiling; when the sum of
  categories exceeds 1,600, lower-priority categories are trimmed first.
- **Generated narrative: 0 local ambient.**
- **Historical/reference material: 0 local ambient** unless the user explicitly requests it,
  in which case it displaces lower-priority context within the **same** 1,600 cap.
- **Do not increase the local context limit merely to make Stage 6 fit.**

Executable non-regression invariants that remain in force (and that Stage 6 must not
break): the static directive ≤ `LOCAL_DIRECTIVE_RESERVE_CHARS`; and
`LOCAL_DIRECTIVE_RESERVE_CHARS + USER_FLOOR_CHARS ≤ DEFAULT_LOCAL_CONTEXT_CHARS`
(`22,000 + 1,200 ≤ 24,000`). The volatility tail is measured against the 2,000-char slack;
the implementation phase re-runs `atlasPrompt.test.ts` and the budget invariant test to
prove the assembled system prompt leaves room for the user's message.

### 18.2 Cloud budget (Correction 13)

| Item | Value |
|---|---:|
| `ContextBundle` hard cap (cloud) | ~4,000 chars |
| per-category values | competing ceilings |
| spillover | **none — no unlimited spillover** |
| user/directive floor | protected |
| generated model narrative | not ambient by default; retrieved only when the profile asks |

### 18.3 Budget mechanics

- One shared allocator owns the caps; producers do not each carry their own independent
  budget that can silently sum past the total.
- Trimming order is deterministic and unit-tested.
- Overflow is **loud** (a bounded diagnostic), never a silent drop of a higher-priority
  section.

---

## 19. LIVING BRIEF

(Correction 9.)

Generated living-brief prose is:

- **TRANSIENT**
- **ON-DEMAND**
- **NOT PERSISTED**

Policy:

- Existing `project_briefs` rows remain **legacy readable**; **no destructive migration**.
- New generated `overview` / `currentStatus` / `counts` / `phase` copies are **NOT written
  back** into `project_briefs`.
- Canonical counts / phase / deadlines derive at **read time** from canonical state.
- **NO `project_briefs` ALTER TABLE in Stage 6.**
- If the product needs durable **user-authored** project narrative, it does **not** reuse
  generated brief fields. Durable authored narrative belongs to an **Artifact / Work
  Product**, or — for bounded operating context — to **`projectProfile`**. Do not create
  another mixed-ownership brief field.

The existing dead DB read path (`livingProjectBrief.loadBriefFromDatabase` has no production
callers per the audit) is left for Stage 7; Stage 6 removes the *generated* prose persistence
surface and stops treating the brief as authoritative context.

---

## 20. DIGEST

(Corrections 10, 11.)

A digest is a persisted, classified **model narrative**.

- `sourceClass = model_narrative`
- `evidenceBasis = model_interpretation`
- `epistemic = inferred`
- `modelGenerated = true`
- `manifestEligible = false`

It is **not** `epistemic = unknown` when it is known to be newly generated model narrative.
**Legacy** digest items with insufficient provenance may remain `unknown` — **fail closed
for legacy**.

Currentness is computed at **read time** from `sourceFingerprint`, source lineage and
`generationVersion`. Do **not** rely on stored `metadata.currentness` as authoritative
dynamic state.

Recommended generated metadata JSON:

```
sourceClass
sourceFingerprint
generatedAt
generationVersion
sourceDocIds / parentDigestId   // where applicable
```

The classifier derives `current`, the Stage-5 stale/superseded equivalent, or `unknown` from
live source comparison. **Do not persist a value that can silently become stale.**

---

## 21. PROJECT_STATE

(Corrections 10, 11.)

`PROJECT_STATE` is a **derived, classified view/document**, not raw ambient context.

- It carries the same classification as a digest when it is model-generated:
  `model_narrative` / `model_interpretation` / `inferred` / `[model-generated]` /
  `manifestEligible = false`.
- **No raw ambient `PROJECT_STATE` injection.** It is retrieved only when a profile
  explicitly selects or retrieves it, and then it renders **classified**.
- Legacy items with insufficient provenance remain `unknown`.

---

## 22. PULSE

Pulse (`pulseStore` / `projectPulse`) is a **UI cache only** (invariant L).

- It is not a memory store and is never a bundle producer.
- It is never injected into any model context.
- Its data is derived for display; it is not project truth and not evidence.

---

## 23. KNOWLEDGE-BASE RETRIEVAL

(Corrections 11 + 10.)

Every KB retrieval route must **classify before model rendering**:

- semantic / RAG retrieval
- direct keyword search
- tool retrieval
- Notebook retrieval

A Digest or PROJECT_STATE hit must be visibly classified when it reaches the model:

```
sourceClass    = model_narrative
evidenceBasis  = model_interpretation
epistemic      = inferred
[model-generated]
manifestEligible = false
```

There is **no caller-discipline exception**: the classification is applied by the retrieval
layer, not left to each caller to remember.

**Scope rule.** With **no active project** and **no explicit KB selection**, there is **no
implicit search across every project's KB**. Global/reference KB access requires either:

- `knowledge_bases.metadata.scope = global`, or
- an explicit KB selection / explicit search intent.

Archived-document retrieval filtering is a Stage-6-scope boundary decision to be applied
consistently with the classifier; the As-Is audit's finding that archived documents remain
in semantic search is addressed at the retrieval-classification boundary, not by deleting
rows.

---

## 24. CURRENTNESS / STALENESS

(Corrections 5, 10.)

- **TIMESTAMP ≠ CURRENTNESS.** A recent row is not thereby current.
- Currentness is **derived at read time** from a live basis (source fingerprint, lineage,
  generation version) wherever the application holds that basis.
- A stored currentness value is a **classification**, not a live truth; unknown stays
  unknown.
- **Unknown durability (Correction 5):** "unknown" can itself be useful durable context.
  Example: *"Krones floor loads have not been provided."* The **assertion** is about the
  *absence* of known data. Its epistemic classification follows **its source** — if the
  user explicitly confirmed that absence, it may be `epistemic = confirmed` while the actual
  floor-load **value** remains **unknown**. Do not hard-code `epistemic = observed` for
  absence statements. The architecture must distinguish **confirmed absence of data** from
  **known value**.
- **Legacy** items with insufficient provenance are `unknown` (fail closed).

---

## 25. CONFLICT HANDLING

Invariant P: **conflict is relational, never an epistemic rewrite.**

- A contradiction between two sources does **not** change either source's epistemic state.
  Contradiction is recorded as a **relation** between them (the real `EntityRelation`
  vocabulary in §5.3 — e.g. `contradicts`, `supersedes`), or as a surfaced ambiguity.
- The bundle may present both, labelled as what they are, and let the model reason; it must
  not silently overwrite one with the other.
- A contradiction does **not** become an assertion update. Writing a retraction-shaped change
  over a register needs a person (`NON_ACTIONABLE_RELATIONS`), exactly as in
  communications findings.
- Conflict between a durable assertion and canonical state resolves in favour of
  **canonical state** for any authoritative surface, and the assertion is labelled as the
  user's remembered claim.

---

## 26. LEGACY DATA POLICY

- **Read-only, never destructively migrated** unless a phase says otherwise.
- Legacy `atlas_memory` (Minni): readable; no new writes; no ambient injection.
- Legacy `project_briefs` rows: readable; no ALTER TABLE; no generated-prose write-back.
- Legacy digest / PROJECT_STATE rows without provenance: classify as `unknown`, fail closed.
- Legacy conversation history: continuity only.
- Any future cleanup of a dead column or duplicate copy is **Stage 7**, gated by a restore
  drill.
- **Backup coverage is derived from `sqlite_master`,** so `project_memory_assertions` is
  covered automatically once created; `handoverService` is the hand-maintained exception and
  is **not** changed by Stage 6.

---

## 27. CONVERSATION RETENTION

(Correction 14.)

Bounded retention is an **architectural requirement**; the numeric values below are
**TUNABLE PRODUCT POLICY DEFAULTS**, not architectural truth.

| Constant | Initial policy default | Type |
|---|---:|---|
| `maxAgeDays` | initial value | tunable |
| `maxConversationsPerProject` | initial value | tunable |
| `maxMessagesPerConversation` | initial value | tunable |
| `maxCharsPerConversation` | initial value | tunable |

The **safety invariants** are architectural and not tunable away:

1. **Project-scoped retrieval** — conversation continuity never crosses projects.
2. **Hard bounded growth** — retention has a ceiling per axis.
3. **Deterministic pruning** — the oldest/lowest-priority material is dropped by a stated,
   tested rule.
4. **Raw conversation prose never becomes project memory** — only an explicit promotion
   with provenance may create an assertion.
5. **No global recent-conversation injection.**

The literal initial numbers are chosen in the implementation phase against real data and
recorded as policy, not as this document's frozen truth.

---

## 28. G9 PROVING MATRIX

G9 is the frozen Stage-6 acceptance scenario (project switch inside one visible
conversation: **G9 → Project B**). The matrix below maps every Stage-6 obligation to a
deterministic proof and, where user-facing, a native proof. A phase is not complete until
its rows pass.

| ID | Obligation | Deterministic test (primary) | Native test (where user-facing) |
|---|---|---|---|
| G9-01 | `SourceClass` unchanged; no `user_assertion` | `stage6Vocabulary.test.ts` asserts `SOURCE_CLASSES` is byte-identical to Stage-5 | — |
| G9-02 | Assertion schema CHECKs match source vocabularies | Rust `assertions::tests` + `stage6Vocabulary.test.ts` | — |
| G9-03 | Manual memory fails closed | `stage6ManualMemory.test.ts` | MemoryVault create → unknown |
| G9-04 | Promotion preserves semantics; never upgrades | `stage6Promotion.test.ts` (the two worked examples) | Promote → row shows copied class |
| G9-05 | Promotion ≠ currentness | `stage6Promotion.test.ts` | — |
| G9-06 | Replacement lineage sets `superseded` on the prior | `stage6Lineage.test.ts` | — |
| G9-07 | No cross-kind / cyclic / cross-project lineage | Rust `assertions::tests` | — |
| G9-08 | No `system`/`model` origin; loop cannot write | `stage6AssertionAuthority.test.ts` + `sandboxEnforcement` | Loop cycle creates none |
| G9-09 | Artifact manifest cites assertion with `sourceType='assertion'` + semantics | `stage6ManifestContract.test.ts` | — |
| G9-10 | Dedupe is deterministic + idempotent; no similarity | `stage6Dedupe.test.ts` | — |
| G9-11 | Project switch rebuilds structured context | `stage6ProjectSwitch.test.ts` | G9 → B native journey |
| G9-12 | Global assertions survive switch; project ones do not | `stage6ProjectSwitch.test.ts` | G9 → B native journey |
| G9-13 | Working-set project stamp + render-time guard | `stage6WorkingSet.test.ts` | — |
| G9-14 | Cross-context removed (no producer) | `stage6ContextProducers.test.ts` (source assertion) | — |
| G9-15 | Minni has no writer and no ambient injection | `stage6MinniRetired.test.ts` | — |
| G9-16 | Living brief derives; no generated prose persisted; no ALTER | `stage6LivingBrief.test.ts` + Rust migration test | Restart shows derived values |
| G9-17 | Digest classified; legacy unknown stays unknown | `stage6NarrativeQuarantine.test.ts` | — |
| G9-18 | PROJECT_STATE classified; no raw ambient injection | `stage6ProjectState.test.ts` | — |
| G9-19 | KB retrieval classifies before render on every route | `stage6KbQuarantine.test.ts` | — |
| G9-20 | No-project + no explicit KB → no implicit cross-project search | `stage6KbScope.test.ts` | — |
| G9-21 | Local volatile tail ≤ 2,000 | `atlasPrompt.test.ts` (extended) | — |
| G9-22 | Cloud bundle ≤ 4,000 | `stage6Budget.test.ts` | — |
| G9-23 | Conversation retention bounded + deterministic pruning | `stage6Retention.test.ts` | — |
| G9-24 | Conflict is relational, not an epistemic rewrite | `stage6Conflict.test.ts` | — |
| G9-25 | No project-scope regression on Frozen/Closed/unreadable | existing `projectLifecycleAuthority*` + `stage6Assertions.test.ts` | lifecycle-ui |
| G9-26 | Backup/restore round-trips assertions (cascade + lineage) | `cargo test backup::` + restore drill on a copy | — |

**Non-vacuity:** each deterministic test must fail against the pre-Stage-6 implementation
(where a pre-Stage-6 behaviour exists) and the native test must drive the real control, not
call `invoke()` directly (Definition of Done §14).

---

## 29. MIGRATION v41

- **Version:** `PRAGMA user_version = 41` (from 40).
- **Contents:** create `project_memory_assertions` (§7) and its indexes.
- **No `ALTER TABLE` on `project_briefs`.**
- **Idempotent:** `CREATE TABLE IF NOT EXISTS` / `CREATE INDEX IF NOT EXISTS`; running the
  migration twice is safe (the repository's `advance_or_retry` rule).
- **Failure arm:** must **not** stamp `user_version = 41` on failure — it leaves the version
  put and retries (the v-migration lesson).
- **No data backfill:** no legacy row is auto-promoted. `atlas_memory` and `project_briefs`
  remain untouched.
- **Backup:** coverage is derived from `sqlite_master`, so the new table is in every backup
  the day it exists. Add nothing to the backup exclusion list.
- **Restore drill:** the v41 table must survive a round trip with `ON DELETE CASCADE` and
  `replaces_id` lineage intact; run against a **copy** of a real database.

---

## 30. TEST CONTRACT

Definitions of proof for Stage 6:

1. **Failing regression first.** Every new guard is written so it **fails against the
   pre-Stage-6 behaviour** (or is explicitly a new-surface test where no prior behaviour
   exists).
2. **Deterministic unit tests** in `src/renderer/tests/stage6*.test.ts` for all pure logic:
   vocabulary, promotion, lineage, dedupe, budgets, profiles, retention, conflict,
   classification.
3. **Rust tests** in the assertions module for schema CHECKs, cascade, lineage rules,
   dedupe uniqueness and migration idempotency.
4. **Stage-1–5 non-regression.** The existing Stage-1–5 suites, `atlasPrompt.test.ts`,
   `aiStackAudit.test.ts`, `projectLifecycleAuthority*`, `sandboxEnforcement`,
   `toolInvariant`, and the Stage-5 evidence suites must remain green.
5. **Migration checks.** v41 applies cleanly on a copy at v40; re-running is a no-op; a
   forced failure does not stamp the version.
6. **Backup/restore** drill proves the new table's content and lineage.
7. **Native** (`npm run test:e2e:tauri` and the G9 journey) drives real controls; a harness
   that boots a copy of the real DB calls `neutraliseOutbound` first.
8. **Independent Kimi review before moving on** to the next phase.

No test may pass because a fixture uses an invented vocabulary value; every vocabulary
used in a fixture must be a real member (the `registerStatusParity` / deliverable-`issued`
lesson).

---

## 31. IMPLEMENTATION PHASES

Each phase requires: **a failing regression first; targeted deterministic tests; Stage-1–5
non-regression; clean migration checks when applicable; and independent Kimi review before
moving on.**

**PHASE 0 — Baseline probes + deterministic failing regressions.**
Establish the probes and the failing tests for every §28 row that can fail before any
behaviour change.

**PHASE 1 — ContextBundle contracts / types / profiles / budgets / project-isolation
guardrails.**
Types, profiles, selection, dedupe and budget tests. **No duplicate production injection:**
the bundle must not run alongside all legacy ambient blocks in production.

**PHASE 2 — CrossContext removal/scoping + working-set project guard + conversation
retention.**
Remove `crossContext`; add the working-set project stamp and render-time guard; bound
conversation retention.

**PHASE 3 — v41 assertion persistence + write/read tools + authority + provenance +
Artifact-manifest source support.**
Schema v41, the validated writer/reader, authority gates, provenance columns and the
`sourceType='assertion'` manifest extension.

**PHASE 4 — Manual memory cutover + stop model Minni writer + legacy MemoryVault read-only.**
New manual memories → assertions; stop `extractMemory`; Minni becomes legacy read-only.

**PHASE 5 — Living brief derivation/transience + remove generated prose persistence.**
Derive counts/phase/deadlines at read time; stop persisting generated brief prose; no ALTER.

**PHASE 6 — Digest/PROJECT_STATE/KB classification quarantine + remove raw Notebook
PROJECT_STATE injection + no-project retrieval rules.**
Classify before render on every route; remove raw ambient `PROJECT_STATE`; enforce the
explicit-scope rule.

**PHASE 7 — Profile wiring / de-duplication / local-cloud budgets / complete G9 acceptance.**
Wire profiles to the bundle; remove each producer's old ambient injection **in the same
phase** it is wired; land the local ≤ 2,000 and cloud ≤ 4,000 budgets; complete the full G9
matrix.

**PHASE 8 — Full deterministic/native/live Stage-6 certification and freeze.**
Run the whole suite, the native harnesses, the backup drill and a live provider pass;
certify and freeze.

### 31.1 No dual ambient paths (Correction 18)

Phase 1 may introduce types, profiles, selection, dedupe and budget tests **but must not
create a second production prompt path alongside all legacy ambient blocks.** When a
producer is wired into the bundle, **its old ambient injection is removed in the SAME
implementation phase.** There must be **no period** where any of the following are injected
as separate competing context blocks:

- Minni **and** new durable assertions
- old cross-context **and** new conversation continuity
- raw `PROJECT_STATE` **and** classified `PROJECT_STATE`

---

## 32. ARCHITECTURE RISKS

| # | Risk | Mitigation |
|---|---|---|
| R1 | A retyped vocabulary drifts from the Stage-5 source | Import the arrays; parity test (§30.8). |
| R2 | Promotion silently strengthens a claim | Copy semantics; never upgrade (§8.2). |
| R3 | A second ambient path survives a phase | Correction 18 rule; phase gate asserts old injection removed. |
| R4 | Local tail overflows the 2,000 slack | Hard 1,600 bundle cap + ≤350 outside; `atlasPrompt.test.ts` extended (§18). |
| R5 | A foreign row leaks into a project bundle | Structural project filter before ranking; reference ambiguity drop (§12). |
| R6 | Working set crosses a project switch | Project stamp + render-time mismatch guard (§14). |
| R7 | `replaces_id` forms a cycle or cross-kind link | Application validation + Rust tests (§7.1). |
| R8 | A model-generated summary is read as project truth | Quarantine + classify before render (§20, §23). |
| R9 | Dedupe decides equivalence | Dedupe is idempotency only; no similarity (§17). |
| R10 | Legacy rows are destructively migrated | Read-only legacy policy; no backfill (§26). |
| R11 | An autonomous path writes assertions | Only `user_promoted` / `user_manual` origins; loop cannot write (§8.1). |
| R12 | Budget caps are summed past the total | One shared allocator; loud overflow (§18.3). |
| R13 | Living brief reintroduces a mixed-ownership field | No ALTER; durable narrative goes to Artifact/projectProfile (§19). |
| R14 | `project_briefs` write-back quietly returns | Phase 5 removes generated-prose persistence; guard. |
| R15 | Stage-7 work is pulled into Stage 6 | §4 non-goals; phase gate. |

---

## 33. FREEZE RECORD

- **Operation:** docs-only.
- **Document:** `docs/ATLAS_RUNTIME_STAGE6_TARGET_ARCHITECTURE.md` (this file).
- **Runtime files changed:** none.
- **Tests changed:** none.
- **Schema changed:** none (the v41 schema is *specified* here; not created).
- **Version:** not bumped.
- **Tag:** not created.
- **Release:** not created.
- **Commit:** one docs-only commit, message
  `docs(atlas): freeze Stage 6 memory and context architecture`.
- **Prior Stage-6 audit/review outputs:** retained, not deleted.

**SourceClass status:** unchanged. The frozen Stage-5 `SourceClass` remains exactly
`application_state | project_evidence | reference_material | work_product | conversation |
model_narrative | unknown`. **No `user_assertion` member was added.** Assertion identity is
`ContextCandidate.kind = 'durable_user_memory'` and, for artifact manifests,
`sourceType = 'assertion'`.

**Freeze status:**

> **STAGE 6 ARCHITECTURE FROZEN — READY FOR IMPLEMENTATION PLANNING**

---

*Baseline v3.79.18 · certified `6cce9c4756ce96f7002efc2c150f70d21680b6fa` · HEAD `3db4f9a` ·
docs-only · no implementation · no Stage 7.*
