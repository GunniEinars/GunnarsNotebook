# ATLAS RUNTIME — CURRENT STATE

> **This is the practical "how does Atlas work right now?" document.**
> It describes the **released** system, not a target or a plan. If you want the frozen
> specification Stage 6 was built against, read
> [`ATLAS_RUNTIME_STAGE6_TARGET_ARCHITECTURE.md`](ATLAS_RUNTIME_STAGE6_TARGET_ARCHITECTURE.md)
> (normative, frozen) and the released-state companion
> [`ATLAS_RUNTIME_STAGE6_RELEASED_ARCHITECTURE.md`](ATLAS_RUNTIME_STAGE6_RELEASED_ARCHITECTURE.md).
>
> Do not reconstruct current state from the phase documents; this file is the entry point.

---

## 0. Release identity

| Item | Value |
|---|---|
| Current release | **Atlas Runtime Stage 6 — v3.79.19** |
| Status | **RELEASED AND FROZEN — STAGE 6 CLOSED** |
| Certified runtime commit | `af7a08029c801a51d5db469c9b8ef2c0ac7947d4` |
| Certification docs commit | `ac90e1b` |
| Tag | `v3.79.19` (annotated) |
| Tag object SHA | `a4f6805a8f91061f2cb16c20dca2197eb4ad2e06` |
| Tag peeled target | `af7a08029c801a51d5db469c9b8ef2c0ac7947d4` |
| Binary SHA-256 | `960EC59441751EFEF68F7E0A780F4B424725DE95A6139F7E0E7F6913F624BBAF` |
| Installer SHA-256 | `E4C59F28C71FD33F6E0421C0EFA66C5861F9625F47238888914D73318AACDB76` |
| Production DB hash | `2D85888D218A5F07937C4F18103D692E8F0AB6D8B72787A7801E9CC7FD85A5E1` (unchanged) |
| Configured live provider / model | **Gemini Direct** / `gemini-3.1-flash-lite` |
| Next maintenance item | **MF-1** — project-less artifact authority hardening (see §12) |
| Freeze record | [`ATLAS_RUNTIME_STAGE6_FREEZE_RECORD.md`](ATLAS_RUNTIME_STAGE6_FREEZE_RECORD.md) |
| Certification | [`ATLAS_RUNTIME_STAGE6_CERTIFICATION.md`](ATLAS_RUNTIME_STAGE6_CERTIFICATION.md) |
| Final independent review | [`ATLAS_3.79.19_KIMI_K2.6_FINAL_RELEASE_REVIEW.md`](ATLAS_3.79.19_KIMI_K2.6_FINAL_RELEASE_REVIEW.md) |
| Release / review procedure | [`ATLAS_RELEASE_PROCESS.md`](ATLAS_RELEASE_PROCESS.md) |

---

## 1. One assistant, one identity, one executor

Atlas is the assistant. There is exactly **one** identity definition and **one** tool
executor:

- **Identity** is composed from the layered directives in `src/renderer/directives/`
  (`atlas_identity.md` → `atlas_standards.md` → `atlas_behaviour.md` → surface directives),
  assembled only by `src/renderer/lib/atlasPrompt.ts`. No surface writes its own
  `You are a …` persona.
- **Execution** happens only in `src/renderer/lib/toolExecutor.ts`. The Telegram bot does
  **not** have a second executor: Rust hands its tool calls to the renderer over
  `renderer_bridge.rs` ⇄ `rendererToolBridge.ts`, and the renderer runs the same guarded
  executor.
- **Write truth** is `wasApplied()` (`toolOutcome.ts`). A refusal (`metadata.notApplied`)
  is never narrated as a success.

The application — never the model — decides authority, canonical identity, budgets and
whether a result may be stored.

---

## 2. Runtime pipelines (decided in software, before inference)

`src/renderer/lib/atlasRuntime/` turns a user message into a bounded, safe request:

| Stage | File | What the app decides (no model call) |
|---|---|---|
| Intent | `intent.ts` | Verb (`read`/`write`/`converse`), register(s), references, write kind (`create`/`update`/`delete`/`unknown`), document ops |
| Capability routing | `capability.ts` | The intended capability: answer / review source / create artifact / edit artifact / publish / create-or-update canonical rows / search knowledge |
| Write envelope | `writeEnvelope.ts` | Exactly which register writes this turn authorises (one named target authorises its register and kind) |
| Model routing | `routing.ts` | Which model (local vs cloud) by shape and measured latency |
| Tool selection | `toolSelection.ts` | Which tool signatures the model may see (subset of the catalogue) |
| Entity preflight | `entityPreflight.ts` | Resolves a reference the user already named (`RFI-004`, or a full title) to a real row id, collapsing a multi-step chain |
| Claim check | `claimCheck.ts` | Whether the answer asserts a change that no applied write backs |

The routing decision is logged (`[Atlas] Turn routed to …`) so the model that answered and
why is inspectable.

### The routing invariant

The user describes an **outcome**; the application chooses the **capability**. The router
executes nothing — its decision becomes a live-context instruction, a tool-subset signal
and a surface hint. It must never ask "which page would you like?" when the intent is
clear; it asks only on genuine ambiguity.

### Tool selection is gated on the EXECUTION target

Native tool schemas are delivered based on where the turn actually executes (`useCloud`),
never on the configured provider. On local, no native schemas are sent — the generated
markdown catalogue is the 4B's whole tool knowledge. Selecting the verb the turn cannot
need (`create_*` on an update turn) is removed last, as a correctness constraint, on cloud
as well as local.

---

## 3. Memory model

Atlas memory **stores references + state + provenance**. Model-generated narrative may be
cached but is never treated as project truth. `MODEL NARRATIVE != PROJECT TRUTH`.

| Kind | Where it lives | Durability |
|---|---|---|
| **Canonical world** | projects, contacts, registers, `communications` | Durable; the one truth, queried directly |
| **Durable user assertions** | `project_memory_assertions` (schema **v41**) | Durable; explicit user promotion/manual only |
| **Open loops** | `assistant_open_loops` (schema **v39**) | Durable; unresolved obligations no register represents |
| **Working memory** | `app_state` under `assistant_focus_v1:<conversationId>` | Working; TTL 12 h, merged |
| **Briefing watermark** | `app_state` (`briefingWatermark.ts`) | Durable; advances on DELIVERY |
| **ContextBundle** | in-memory only | **Transient — never persisted** |
| **Conversation history** | `ai_conversations` | Durable; typed entries |
| **Legacy Minni (`atlas_memory`)** | table retained | **Read-only legacy** — not injected into chat/loop |

### 3.1 Durable assertions (`project_memory_assertions`, v41)

The **ONE** explicit home for durable user memory. Scope is **project or global only**;
project-scoped rows `ON DELETE CASCADE` with their project. Origins are
`user_promoted` and `user_manual` **only** — there is no system/model origin and no
autonomous assertion writer (that is Stage 7 and is deliberately **not** built).

- **Promotion never upgrades semantics**: the durable row copies
  `sourceClass` / `evidenceBasis` / epistemic / currentness from the source candidate.
- **Manual entries fail closed**: an unknown basis stays `unknown`.
- Identity is `ContextCandidate.kind = 'durable_user_memory'`; for an Artifact manifest it
  is `sourceType = 'assertion'`. The frozen Stage-5 `SourceClass` vocabulary is **not**
  extended (there is no `user_assertion` member).
- Replacement uses `replaces_id`; the evidence renders the existing Stage-5 relation
  `supersedes` (no new `corrects`/`supports` relation).

### 3.2 Minni retirement

The old ambient Minni injection (`loadRelevantMemories` / `formatMemoriesForPrompt` in the
chat and loop prompt builders) is **retired**. It is asserted absent by the Stage-6 suite
(`stage6MinniRetired`, `stage6MemoryVaultAssertions`, `stage6ContextBundleLiveBypass`).
The `atlas_memory` table remains as a read-only legacy store; it is not a live ambient
brain.

---

## 4. Context model — ContextBundle

`ContextBundle` is a **transient selection / deduplication / rendering layer**, built per
turn and **never persisted**. It reuses the frozen Stage-5 evidence vocabulary but the
evidence subsystem must not become the persistent memory owner.

- **Project-scope-first filtering.** Candidate selection applies the effective project
  scope first (`context/scope.ts`). A project-scoped candidate is dropped when the turn has
  no effective project. This is deliberately **fail-closed**: on a project-less turn there
  is no ambient portfolio snapshot to ground a project from.
- **Profile admission.** Candidates are admitted per context profile
  (`chat_local`, `chat_cloud`, `notebook`, `loop`) with per-class ceilings. An excluded
  class is excluded, not merely ranked low.
- **Semantic provenance axes** are carried on each candidate (sourceClass, evidenceBasis,
  epistemic, currentness) exactly as Stage 5 defined them. `TIMESTAMP != CURRENTNESS`,
  `CONTRADICTION != TENTATIVE`, `UNKNOWN` stays `UNKNOWN`.
- **Generated narrative** (Digest output, `PROJECT_STATE`, living-brief prose) is
  classified `model_narrative` / model interpretation / inferred and is **profile-gated**;
  raw `PROJECT_STATE` and raw Digest are not injected into chat/loop prompts
  (`stage6GeneratedProjectDocs`, `stage6ProjectState`).
- **`historySummary`** is wrapped `modelGenerated:true` + `model_narrative` and is
  **excluded** from `chat_cloud`/`chat_local`; only the `notebook` profile admits it
  (`stage6ContextBundleHistorySummary`).
- **Living Brief is transient.** Generated living-brief prose is not persisted; there is no
  `project_briefs` table. Durable authored narrative belongs to an Artifact/Work Product or
  `projectProfile`.
- **Communication analysis is fail-closed.** `communications/analysis.ts`
  `selectAnalysisCandidates` returns **empty** on a policy failure
  (`stage6ContextBundleCommunicationPath`).
- **RAG carve-out.** The ContextBundle is not the RAG channel. RAG, explicit selected-source
  content, Artifact Stage-5 evidence, the open document and preflight are **separate frozen
  channels** not counted against the bundle cap.

### 4.1 Character-based budgets (not tokenizer tokens)

Budgets are a **character-based deterministic proxy**:

| Scope | Cap |
|---|---|
| Local ContextBundle proxy | 1,600 chars (`LOCAL_CONTEXT_BUNDLE_CAP`) |
| Local outside-bundle Stage-6 head | ≤ 350 chars (`OUTSIDE_BUNDLE_CAP`) |
| Local Stage-6 combined envelope | ≤ 1,950 chars |
| Cloud ContextBundle proxy | 4,000 chars (`CLOUD_CONTEXT_BUNDLE_CAP`) |
| Local directive reserve | 22,000 chars (`LOCAL_DIRECTIVE_RESERVE_CHARS`) |
| Local total context | 24,000 chars (`DEFAULT_LOCAL_CONTEXT_CHARS`) |

The slack above the directive reserve (2,000 chars) is the RAG/summary budget. Raising the
reserve requires raising the total in lockstep.

---

## 5. Project isolation

- **Project memory must not cross project boundaries by default.** Project A memory does
  not leak into Project B even with a lower score. Cross-project access requires explicit
  global scope or explicit selection.
- **KB retrieval classification**: every KB retrieval route (RAG, keyword, tool, Notebook)
  classifies before model rendering; global/reference KB access requires explicit global
  scope or selection (`stage6KbScope`, `stage6KbScopedRetrieval`).
- **Project switch** rotates the conversation identity and clears the working set, so one
  project's row ids are never offered on another project (`stage6WorkingSetInterleaving`,
  `stage6ContextBundleProjectSwitch`).

---

## 6. Artifact editing (released)

Artifacts are durable, structured work products with revisions and provenance. Editing is
**app-owned**: the model proposes a bounded patch, the application decides whether it may
be stored.

- **Strict canonical ids.** Blocks and items have stable ids. Operations name blocks by id.
- **Whole-patch atomic refusal.** A patch naming a missing block/item is refused **as a
  whole**; no partial application.
- **No fuzzy / nearest-id repair, no fabricated placeholder ids.**
- **`update_list_item`** (released in R-2) edits one list item:
  - required: `blockId`, `itemId`, `text`
  - supported block types: **`bullet_list`**, **`numbered_list`** only.
  - A `ListItem` currently carries `id` + `text`; it does **not** carry owner/dueDate —
    those belong to checklist semantics.
- **`update_checklist_item`** is documented separately (checklist blocks; toggling and item
  text).
- **`repair` may normalize deterministic shape but may not invent or retarget canonical
  identity.** A repaired patch may not be re-aimed: every id an operation uses to *select*
  existing content must be one the model's own structure named (`retargetedIds`), and the
  result is rejected unless a **sequence** content fingerprint (not a sorted multiset) is
  unchanged.

Full contract: [`ATLAS_ARTIFACT_ARCHITECTURE.md`](ATLAS_ARTIFACT_ARCHITECTURE.md) §9.

---

## 7. Write safety

- **MODEL TOOL SELECTION != WRITE AUTHORITY.** The write envelope (`writeEnvelope.ts`) is
  the authority. A model choosing a tool does not authorise the write; the executor
  independently checks `checkWriteAuthority` before dispatch.
- **LINK EXISTING != CREATE NEW.** An existing-entity attachment request does **not**
  authorise canonical creation. One shared `isExistingEntityAttachRequest` classification
  (`capability.ts`) is consumed by both routing and `explicitCanonicalAsks`. If the existing
  entity is ambiguous, the app clarifies/refuses — it never creates a replacement. Explicit
  creation requests remain valid.
- **Frozen / Closed / unreadable projects** are read-only to Atlas: every project-scoped
  write is gated on the project's live lifecycle, re-read at side-effect time. Reads still
  work.
- **Verified confirmations are app-generated only.** `metadata.verifiedConfirmations` /
  `data-verified` come from a tool result that passed `wasApplied()`; a model writing
  "✓ Task created" gets plain prose and a correction.
- **Claim honesty** (see §9) means no verified application result ⇒ no verified execution
  claim.

---

## 8. Tool execution truth

- `wasApplied()` is the mutation truth. A refused write returns `metadata.notApplied: true`
  and ends with the contract sentence `Nothing was changed.`
- Every refusal names its own cause (`cloudErrors.ts` classifies provider failures into a
  cause the user can act on; a rate limit never blames the API key).
- Writes that resolve by name go through `resolveWriteTarget` / `resolveRegisterTarget`:
  exactly one row or refuse with the candidate list — never guess, never pick a fallback.
- **A failed read is never rendered as an empty state.** Load paths show a failure banner
  with retry rather than "nothing here".
- **Silent outcomes are bugs.** Every user-facing action tells the user on success *and*
  failure (toast/`appError`), works in WebView2, and handles failure gracefully.

---

## 9. Claim honesty (released R-3)

**NO VERIFIED APPLICATION RESULT = NO VERIFIED EXECUTION CLAIM.**

`claimCheck` fires when the answer asserts a completed change that no applied write backs,
and corrects it. It distinguishes:

- **fabricated** — a completed-change claim with no write;
- **announcedOnly** — an imminent intent ("I will now close …") that never ran, where the
  turn has ended (`núna`/`now` required; a conditional vetoes it);
- **unattempted** — a write turn where no write tool was even attempted and the answer does
  not mention it.

The `shorten` verb is application safety, not merely language UX:

- `stytta` / `shorten` → **edit intent**;
- comparative `styttri` alone → **not** an edit;
- completed `Ég hef stytt …` / `Ég stytti …` → **modification claim**;
- future/suggestion `ég mun stytta …` / `við ættum að stytta …` → **not** a completed
  execution claim.

---

## 10. Local / cloud behavior

- The provider policy lives in `aiRouting.ts` (`cloudAvailable()` / `providerUsesCloud()`).
  Never re-derive it.
- **Hybrid is a router, not a personality.** It scores the *shape* of the work and the
  *measured latency* (`ttfEma.ts`). When the local first-token EMA exceeds
  `INTERACTIVE_TTF_BUDGET_MS` (15 s) and cloud is configured, hybrid sends the turn to
  cloud whatever its shape.
- **An explicit local-only choice wins.** Slowness is not consent to spend cloud credit.
  With no cloud credentials, hybrid stays local.
- **Cloud backs up cloud before local.** `getCloudServiceWithFallback()` tries the
  configured primary, then another configured cloud provider, before the caller's local
  fallback.
- Local is a **strict subset** of cloud and keeps every register create/update verb —
  offline is a fallback, not a downgrade. Long-tail tools (web search, folder writes,
  stakeholder report, `publish_artifact`) stay cloud-only.
- Local context is character-budgeted (§4.1); RAG retrieval matches Icelandic stems.

---

## 11. Local/cloud pipeline safety boundary

Both interactive chat and the Telegram tool path run the **same** executor and the same
guards. The Telegram chat *generation* turn uses the local backend directly (a known,
pre-existing claim-verification boundary recorded in
[`ATLAS_RELEASE_PROCESS.md`](ATLAS_RELEASE_PROCESS.md) and the Stage-6 certification); its
**tool execution** is fully guarded.

---

## 12. Known limitations / next-patch items

| # | Item | Class | Status |
|---|---|---|---|
| **MF-1** | On the **alternate OpenRouter/fallback route**, an ambiguous project-less artifact request can cause the model to `list_projects`, choose a real project, name it, and create the artifact there. Current behaviour is canonical/lifecycle-safe and accepted for v3.79.19. Preferred future policy: an ambiguous project-less artifact write should require a user-specified project, an active project, or explicit user confirmation after project resolution. | MEDIUM, non-blocking | **NOT FIXED — carry-forward** |
| MF-3 | `gunnars.db-shm` is transient (SQLite rewrites the WAL shared-memory index on any open) while `gunnars.db` and `gunnars.db-wal` stay byte-identical. | informational | recorded |
| MF-4 | The configured cloud route intermittently fell back to local `llamacpp` on two journey turns. | informational | recorded |
| MF-5 | `gunnars.db-wal` left in place from a prior session; main DB hash unchanged. | informational | recorded |
| K-5 (inherited) | RAG + Stage-6 local-tail budget tension; character-vs-token terminology; conservative `updatedAt`-based generated-doc supersede. | informational | carried forward |
| Telegram chat-turn | Telegram chat generation is local-backend routed and does not pass the renderer claim check (tool execution is guarded). | known boundary | deferred |

Legacy read-only stores: `atlas_memory` (old Minni) and `projectStateCache.ts` /
`getProjectStateContent` remain present with no production consumer; they are retained, not
deleted.

---

## 13. Navigate

| Question | Document |
|---|---|
| How does Atlas work right now? | **this file** |
| What did Stage 6 release vs target? | [`ATLAS_RUNTIME_STAGE6_RELEASED_ARCHITECTURE.md`](ATLAS_RUNTIME_STAGE6_RELEASED_ARCHITECTURE.md) |
| What was the frozen Stage-6 spec? | [`ATLAS_RUNTIME_STAGE6_TARGET_ARCHITECTURE.md`](ATLAS_RUNTIME_STAGE6_TARGET_ARCHITECTURE.md) (frozen) |
| How was v3.79.19 certified? | [`ATLAS_RUNTIME_STAGE6_CERTIFICATION.md`](ATLAS_RUNTIME_STAGE6_CERTIFICATION.md) |
| Independent release review verdict | [`ATLAS_3.79.19_KIMI_K2.6_FINAL_RELEASE_REVIEW.md`](ATLAS_3.79.19_KIMI_K2.6_FINAL_RELEASE_REVIEW.md) |
| Freeze record | [`ATLAS_RUNTIME_STAGE6_FREEZE_RECORD.md`](ATLAS_RUNTIME_STAGE6_FREEZE_RECORD.md) |
| How to build/review/certify the next stage | [`ATLAS_RELEASE_PROCESS.md`](ATLAS_RELEASE_PROCESS.md) |
| Artifact editing contract | [`ATLAS_ARTIFACT_ARCHITECTURE.md`](ATLAS_ARTIFACT_ARCHITECTURE.md) |
| Developer instructions | [`../AGENTS.md`](../AGENTS.md), [`../CLAUDE.md`](../CLAUDE.md) |
