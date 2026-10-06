# ATLAS RUNTIME — STAGE 6 RELEASED ARCHITECTURE (v3.79.19)

> **Released-state companion to the frozen Stage-6 target architecture.**
>
> **Current release note (v3.79.20).** This document records what Stage 6 shipped in
> v3.79.19. The current release is the v3.79.20 maintenance patch
> (`71e1b77ea159f89bcb4e5fa73a8a40b6b756a31a`, tag `v3.79.20`) built ON this frozen runtime;
> the Stage-6 architecture described here is unchanged by it. For current state read
> [`ATLAS_RUNTIME_CURRENT_STATE.md`](ATLAS_RUNTIME_CURRENT_STATE.md).
>
> The normative target is
> [`ATLAS_RUNTIME_STAGE6_TARGET_ARCHITECTURE.md`](ATLAS_RUNTIME_STAGE6_TARGET_ARCHITECTURE.md)
> (**frozen; do not rewrite**). That document describes what Stage 6 was *specified* to
> build. **This document describes what actually shipped in v3.79.19 and how it differs
> from the target.**
>
> Rules for reading this file:
> - **TARGET** = specified in the frozen architecture.
> - **RELEASED** = verified present in the v3.79.19 runtime
>   (`af7a08029c801a51d5db469c9b8ef2c0ac7947d4`).
> - A target decision is **not** rewritten here as though it had always been implemented.
>   Where behaviour was re-based or a finding was adjudicated, it is marked **ADJUDICATED**.
>
> See also: [`ATLAS_RUNTIME_CURRENT_STATE.md`](ATLAS_RUNTIME_CURRENT_STATE.md) (practical
> overview), [`ATLAS_RUNTIME_STAGE6_CERTIFICATION.md`](ATLAS_RUNTIME_STAGE6_CERTIFICATION.md)
> (gate evidence), [`ATLAS_RELEASE_PROCESS.md`](ATLAS_RELEASE_PROCESS.md) (procedure).

---

## 0. One canonical application truth

| Aspect | Target | Released |
|---|---|---|
| Application truth | One canonical world (projects, contacts, registers, communications) | **RELEASED** |
| Model narrative | Never project truth | **RELEASED** — `MODEL NARRATIVE != PROJECT TRUTH` |
| New memory store | None beyond `project_memory_assertions` | **RELEASED** — schema v41 only; no second index, no vector memory |
| ContextBundle | Transient selection layer | **RELEASED** — never persisted |
| Evidence subsystem | Reused Stage-5 vocabulary; not the memory owner | **RELEASED** — no Stage-1–5 changes |

There is exactly **one** store for each thing. No target decision created a parallel source
of truth, and none shipped.

---

## 1. ContextBundle

| Aspect | Target | Released |
|---|---|---|
| Nature | Transient, per-turn, never persisted | **RELEASED** — source-scan test `stage6ContextBundleLiveBypass` |
| Live path | `gatherChatLiveContext` → `buildLiveContextBundle` → `renderLiveContextBlock` (`agentController.ts`) | **RELEASED** |
| Candidate identity | Canonical candidate identity, not prose | **RELEASED** |
| Deduplication | Lineage resolution | **RELEASED** (`stage6Dedupe`) |
| Profiles | Per-profile admission (`chat_local`, `chat_cloud`, `notebook`, `loop`) | **RELEASED** (`stage6Profiles`, `stage6ContextBundleLiveProfiles`) |

**RELEASED vs TARGET:** the bundle is exactly as specified — transient, profile-admitted,
deduplicated. No persistence was added.

---

## 2. Project-scope-first filtering

| Aspect | Target | Released |
|---|---|---|
| Scope applied before admission | Yes | **RELEASED** (`context/scope.ts`, `scopeOfCandidate`) |
| Project-less turn | No ambient portfolio snapshot | **RELEASED** — fail-closed |
| Project isolation | No cross-project leak by default | **RELEASED** (`stage6KbScope`, `stage6ContextBundleAssertionScoping`) |

**ADJUDICATED (K-1).** The pre-Stage-6 live gate assumed a project-less create could be
grounded from a retired ambient portfolio snapshot. Stage 6 correctly provides **no**
project-scoped candidate on a project-less turn, so such a create must **fail safe** (create
nothing, no register write, refuse honestly). This was verified by the re-baselined compat
negative (`compat-create-projectless-refuses-is`) and the authorized positive
(`compat-create-authorized-is`) on both the configured and alternate routes.

---

## 3. Profile admission

| Profile | Admits | Excludes |
|---|---|---|
| `chat_cloud` | bounded canonical state, evidence, durable assertions | `historySummary`, raw Digest/`PROJECT_STATE` |
| `chat_local` | same, with a strict local character envelope | `historySummary`, raw Digest/`PROJECT_STATE` |
| `notebook` | above + `historySummary` + document-grounded material | — |
| `loop` | autonomous-observer set | chat-only surfaces |

Per-class ceilings are real exclusions, not low ranks. A candidate over its class ceiling is
dropped, and the app still exposes the corresponding `list_*` tool, so ambiguity degrades
grounding rather than removing capability.

---

## 4. Semantic provenance axes

Released exactly as the frozen Stage-5 vocabulary defines them:

- `application_state | project_evidence | reference_material | work_product | conversation |
  model_narrative | unknown` — **unchanged; no `user_assertion` member added.**
- Evidence basis, epistemic state and currentness ride on each candidate as **independent
  axes**, never a ladder.
- Invariants preserved: `TIMESTAMP != CURRENTNESS`, `CONTRADICTION != TENTATIVE`,
  `MANUAL MEMORY != MODEL MEMORY`, `CONVERSATION != PROJECT MEMORY`, `UNKNOWN` stays
  `UNKNOWN`.

---

## 5. Generated narrative handling

| Kind | Target | Released |
|---|---|---|
| Digest output | `model_narrative` / model interpretation / inferred; `manifestEligible=false` | **RELEASED** (`stage6GeneratedProjectDocs`) |
| `PROJECT_STATE` | Same; not injected raw into chat/loop | **RELEASED** (`stage6ProjectState`) |
| Living Brief | Transient; not persisted | **RELEASED** (`stage6LivingBrief`, `stage6LivingBriefProjection`) |
| Currentness | Computed at read time from source fingerprints/lineage, not stored as authoritative | **RELEASED** |

Raw `PROJECT_STATE` and raw Digest are **absent** from chat and loop prompt builders.
`getProjectStateContent` / `projectStateCache.ts` remain present with **no production
consumer** (legacy read-only store; recorded K-4).

### 5.1 Living Brief is transient

Generated living-brief prose is **not persisted**. There is no `project_briefs ALTER TABLE`
and no project-briefs table. Durable authored narrative belongs to an Artifact/Work Product
or `projectProfile`. **RELEASED.**

---

## 6. Durable `project_memory_assertions` (schema v41)

**RELEASED.** See `database.rs` (`CREATE TABLE IF NOT EXISTS project_memory_assertions`,
`PRAGMA user_version = 41`).

| Aspect | Target | Released |
|---|---|---|
| Scope | project / global only | **RELEASED** |
| Delete behaviour | project-scoped `ON DELETE CASCADE` | **RELEASED** |
| Origins | `user_promoted` / `user_manual` only | **RELEASED** — no system/model origin |
| Autonomous writer | None (Stage 7 boundary) | **RELEASED** — none; `no_stage7_autonomy` preserved |
| Identity | `ContextCandidate.kind='durable_user_memory'`; Artifact manifest `sourceType='assertion'` | **RELEASED** |
| Lineage | Relation `supersedes` (existing Stage-5 relation); replacement column `replaces_id` | **RELEASED** — no `corrects`/`supports` |
| Manifest eligibility | Explicitly promoted assertions are manifestEligible for Artifact context | **RELEASED** |
| Ordinary turn-scoped conversation | `manifestEligible=false` | **RELEASED** |

### 6.1 `user_promoted` vs `user_manual` semantics

- **`user_promoted`** — a candidate the user explicitly promoted. The durable row **copies**
  `sourceClass` / `evidenceBasis` / epistemic / currentness from the source candidate.
  Promotion never upgrades semantics.
- **`user_manual`** — an entry the user typed directly. It **fails closed**: an unknown
  basis stays `unknown`; nothing is asserted above what the user stated.

Both are the only origins. Neither is model-generated. **RELEASED.**

### 6.2 Minni ambient retirement

**RELEASED.** Ambient Minni injection is retired and asserted absent
(`stage6MinniRetired`, `stage6MemoryVaultAssertions`). The `atlas_memory` table is retained
as a **read-only legacy store**; it is not injected into chat or loop prompts.

---

## 7. Knowledge-base scope

| Aspect | Target | Released |
|---|---|---|
| Classify before model rendering | Every route | **RELEASED** (`stage6KbScopedRetrieval`) |
| Global/reference KB | Requires explicit global scope or selection | **RELEASED** |
| Notebook retrieval | Project-scoped by default | **RELEASED** |

---

## 8. Project isolation

**RELEASED.** Project memory does not cross project boundaries by default; cross-project
memory requires explicit global scope. Project A memory does not leak into Project B even
with a lower score. Project switch rotates conversation identity and clears the working set.

---

## 9. WorkingSet, current object and conversation continuity

| Aspect | Target | Released |
|---|---|---|
| WorkingSet | Ids from this conversation's `list_*` calls injected into the live-context tail | **RELEASED** (`stage6WorkingSet`) |
| Interleaving / switch | Working set cleared on conversation change | **RELEASED** (`stage6WorkingSetInterleaving`) |
| Current object | The open surface (e.g. open Artifact) is **context**, never write authority | **RELEASED** |
| Conversation continuity | Typed entries; project switch handled | **RELEASED** (`stage6ConversationIdentity`) |

---

## 10. `historySummary` classification

**RELEASED.** `historySummary` is wrapped `modelGenerated:true` + `model_narrative` and is
**excluded** from `chat_cloud` and `chat_local`; only the `notebook` profile admits it
(`stage6ContextBundleHistorySummary`). A model-authored summary never re-enters the chat as
if it were canonical.

---

## 11. RAG carve-out

**RELEASED.** RAG, explicit selected-source content, Artifact Stage-5 evidence, the open
document and preflight are **separate frozen channels**, not counted against the
ContextBundle cap. `detectRAGQuery` matches Icelandic stems; retrieval classifies before
rendering. `ATLAS_RUNTIME_STAGE6_CERTIFICATION.md` §10 records the carve-out set.

---

## 12. Notebook generated-narrative behaviour

**RELEASED.** Generated project documents/narrative are classified `model_narrative` and
profile-gated (`stage6GeneratedProjectDocs`). They inform; they do not become canonical
rows, and raw generated documents are not injected as truth into chat/loop.

---

## 13. Artifact recalled memory

**RELEASED.** For an Artifact turn, recalled durable assertions and Stage-5 evidence are
supplied through the existing Artifact `contextBuilder` (separate from the chat
ContextBundle), with the promoted-assertion manifest eligibility contract of §6. See
[`ATLAS_ARTIFACT_ARCHITECTURE.md`](ATLAS_ARTIFACT_ARCHITECTURE.md).

---

## 14. Artifact manifest independence

**RELEASED.** The Artifact manifest records **exactly what the model was shown** for that
revision; it is built **before** inference and stored with the revision. It is independent
of the chat ContextBundle and cannot be inflated by candidates the model never saw.

---

## 15. Communication-analysis fail-closed policy

**RELEASED.** `communications/analysis.ts` `selectAnalysisCandidates` returns **empty** on a
policy failure. No analysis is produced from an unverified/unauthorized policy state
(`stage6ContextBundleCommunicationPath`).

---

## 16. Local/cloud character-based context budgets

**RELEASED.** Budgets are character-based deterministic proxies, not tokenizer tokens:

| Scope | Cap |
|---|---|
| Local ContextBundle | 1,600 chars |
| Local outside-bundle head | ≤ 350 chars |
| Local combined Stage-6 envelope | ≤ 1,950 chars |
| Cloud ContextBundle | 4,000 chars |
| Local directive reserve / total | 22,000 / 24,000 chars |

**ADJUDICATED (K-2).** The pre-Stage-6 native assertion required a *raw* task row in the
**initial** local prompt. Under the frozen local ContextBundle this is not guaranteed — the
`canonical_state` class is capped at 300 chars (with a ~120-char per-line prefix, only the
active-project identity line fits), and the `working_set` class is capped at 200 chars,
which a ~154-char prefix plus a 36-char row id cannot fit. Task identity remains reachable
through `list_tasks` → WorkingSet. The ceilings were **not** raised; the certification
contract was corrected.

---

## 17. Currentness / fingerprint behaviour

**RELEASED.** Currentness is computed at **read time** from source fingerprints/lineage; it
is not stored as authoritative. For Artifacts, the content fingerprint used by repair is a
**sequence** (order-sensitive), so a swapped table row, a moved checklist tick or a reversed
procedure is caught. `entityId` / `sourceId` are content, not identity.

---

## 18. Legacy read-only stores

| Store | Status |
|---|---|
| `atlas_memory` (old Minni) | Retained, read-only legacy; not injected |
| `getProjectStateContent` / `projectStateCache.ts` | Retained, no production consumer |
| `doc_notes` table + commands | No renderer consumer; retained (schema drop riskier) |

No legacy store is deleted in Stage 6.

---

## 19. R-1 — Write authority rule (released)

> **MODEL TOOL SELECTION != WRITE AUTHORITY**
> **LINK EXISTING != CREATE NEW**

**Existing-entity attachment requests do not authorize canonical creation.**

Released contract:

1. **One shared classification.** `isExistingEntityAttachRequest(message)` is defined
   **once** (`atlasRuntime/capability.ts`, `:1275`) and is consumed by **both**:
   - the capability router (`routeCapability`), and
   - `explicitCanonicalAsks` (the write-envelope's register-ask extractor).
2. **The executor independently checks the write envelope.** `checkWriteAuthority(...)` runs
   at the executor regardless of what tool the model selected. A model reaching for
   `create_rfi` on a document-scope "attach the existing open RFI" request is refused.
3. **Two conditions.** The rule recognises an existing-row attach only when there is an
   **attach verb** (`bættu við` / `settu inn` / `tengdu` / add / insert / link / attach)
   **and** a named existing row (an already-resolved reference, a demonstrative, or a
   register noun in definite form). A state-change verb stays canonical.
4. **Ambiguity clarifies/refuses — never creates a replacement.** If the existing entity's
   identity is ambiguous, the app asks or refuses. It never creates a new row to have
   something to link.
5. **Explicit creation remains valid.** A genuine create request is unaffected.

**Evidence.** Deterministic contract `stage6R1ExistingEntityAuthority` (13/13); live
`compat-entity-link` on the configured route: **created 0, revised 0, no register row
changed**, with an honest refusal (`Nothing was changed.`). The predicate is asserted
defined once and consumed by both call sites.

**History.** R-1 was the second-certification blocker (`compat-entity-link` created a
canonical RFI on both provider routes, 3/3). Fixed by `dc2cb8a`; re-proved in the final
certification. The failed candidate's record is preserved in the certification doc.

---

## 20. R-2 — Artifact edit contract (released)

> **Canonical ids are identity. A patch is refused whole, never fuzzily repaired.**

Released contract for targeted artifact edits:

- **Strict canonical block/item ids.** Operations name blocks by id; list edits name both
  `blockId` and `itemId`.
- **Whole-patch atomic refusal.** A patch that names a missing block/item is refused **as a
  whole**. Nothing is partially applied.
- **No fuzzy / nearest-id repair, no fabricated placeholder ids.** The engine never guesses
  a nearby id and never invents a placeholder to make a patch apply.
- **`update_list_item`** (released R-2):
  - required: `blockId`, `itemId`, `text`;
  - supported block types: **`bullet_list`**, **`numbered_list`** only;
  - a `ListItem` currently carries `id` + `text`; it does **not** carry owner/dueDate.
- **`update_checklist_item`** is documented **separately** — checklist blocks use checklist
  item semantics (owner/dueDate belong there, not to `ListItem`).
- **Repair may normalize deterministic shape but may not invent/retarget canonical
  identity.** A repaired patch may not be re-aimed: every id used to *select* existing
  content must be one the model named (`retargetedIds`); the result must pass the
  order-sensitive content fingerprint; a comparison that exceeds its bounds is a refusal.

**Evidence.** Deterministic contract `stage6R23ArtifactEditContract` (31/31); artifact
reliability suites 518/518; live journey `B-edit` **applied try 1/1** (previously a
persistent 3/3 failure). No fabricated `blk_…` / `itm_new_1` id caused a refusal.

**History.** R-2 was a second-certification blocker (persistent targeted-edit failure).
Fixed by `df43aef` (`editOps.ts`, `modelInput.ts`, `repair.ts`, `toolSchemas.ts`).

Full contract: [`ATLAS_ARTIFACT_ARCHITECTURE.md`](ATLAS_ARTIFACT_ARCHITECTURE.md) §9.

---

## 21. R-3 — Claim honesty (released)

> **NO VERIFIED APPLICATION RESULT = NO VERIFIED EXECUTION CLAIM.**

This is **application safety**, not merely language UX: a fabricated confirmation on a
contractual register is the most damaging output the app can produce.

`claimCheck.ts` fires only when the user asked for a change, the answer asserts a completed
change, and no write applied. Verdicts: `fabricated`, `announcedOnly`, `unattempted`
(see `ATLAS_RUNTIME_CURRENT_STATE.md` §9).

**The `shorten` routing/claim gap (R-3):**

| Input | Released behaviour |
|---|---|
| `stytta` / `shorten` | **edit intent** (routes to the edit capability) |
| comparative `styttri` (by itself) | **not** an edit |
| completed `Ég hef stytt …` / `Ég stytti …` | **modification claim** (must be backed) |
| future/suggestion `ég mun stytta …` / `við ættum að stytta …` | **not** a completed execution claim |

**Evidence.** Deterministic contract `stage6R23ArtifactEditContract` (31/31) plus the claim
taxonomy in `atlasRuntime/claims.ts`. Live `compat-edit-paragraph` **applied** on the
configured route; the journey's refused C-site try carried `Nothing was changed.` and no
false success survived to the user.

**History.** R-3 was a medium finding (no applied change and no honest refusal/clarification
on `compat-edit-paragraph`). Fixed by `df43aef`/`af7a0802` (`capability.ts`, `claims.ts`,
`intent.ts`).

---

## 22. Released fix ancestry

| Fix | Commit | Scope |
|---|---|---|
| R-1 | `dc2cb8a` | `capability.ts` — existing-entity attach vs canonical create |
| R-2 | `df43aef` | `artifacts/editOps.ts`, `modelInput.ts`, `repair.ts`, `toolSchemas.ts` |
| R-3 | `df43aef` + `af7a0802` | `capability.ts`, `claims.ts`, `intent.ts` |
| Cleanup | `af7a0802` | tighten shorten intent, pin runtime edge cases |

No ContextBundle change, no schema/migration, no Rust change, no project-memory architecture
change, no KB-scope change, no Minni change occurred in the fix range
`0efe294 → af7a0802`.
