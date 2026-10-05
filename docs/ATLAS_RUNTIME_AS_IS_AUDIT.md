# ATLAS RUNTIME — AS-IS AUDIT (Stage A)

> **HISTORICAL — FROZEN STAGE-A AUDIT (baseline v3.79.9).** This records the as-is state the
> Stage-A programme audited; it is not the current runtime description. For current state see
> [`ATLAS_RUNTIME_CURRENT_STATE.md`](ATLAS_RUNTIME_CURRENT_STATE.md); for the frozen Stage-6
> specification see
> [`ATLAS_RUNTIME_STAGE6_TARGET_ARCHITECTURE.md`](ATLAS_RUNTIME_STAGE6_TARGET_ARCHITECTURE.md).
> Kept for history.

**Programme:** Post-v3.79.9 Atlas naturalness / persistence / multimodal architecture programme
**Stage:** A — audit only. **No production code was changed.**
**Audited commit:** `8f93b78` (`fix: restore native vision for notebook images`)
**Branch:** `feature/atlas-pm-workflows`
**Version:** 3.79.9 (`package.json`, `src-tauri/Cargo.toml`, `src-tauri/tauri.conf.json`)
**Date:** 2026-10-02

---

## 0. BASELINE (Phase 0)

### 0.1 Repository state

| Item | Value |
|---|---|
| Branch | `feature/atlas-pm-workflows` |
| HEAD | `8f93b78e0098a6286f2f26ffcab8e01e54b6c6cf` |
| Certifying commit (per `docs/ATLAS_3_79_9_RELEASE_CERTIFICATION.md`) | the "restore native vision" commit = HEAD |
| Ancestry | `git describe` = `v3.79.7-4-g8f93b78`; there is **no `v3.79.9` tag** (tags exist only to `v3.79.7`) |
| Working tree | clean (`git status --porcelain` empty) at measurement |

### 0.2 Deterministic gates (measured this run)

| Gate | Command | Result |
|---|---|---|
| TypeScript | `npx tsc --noEmit` | **PASS — 0 errors** |
| Unit tests | `npm run test` (vitest) | **1 FAILED** / 4359 passed / 8 skipped (258 files: 1 failed, 255 passed, 2 skipped) |
| Rust tests | `cargo test -- --skip export_bindings --test-threads=1` | **PASS — 254 passed / 0 failed / 9 ignored** (56 filtered) |
| ESLint | `npm run lint` | **PASS — 0 errors / 3106 warnings** |
| PowerShell lint | `npm run lint:ps1` | **PASS — 18 scripts clean** |
| Native smoke | `npm run test:e2e:tauri` | **PASS** (native WebView2 boot → IPC → SQLite → UI) |

**Baseline anomaly (must be reported):** the certification document claims the unit
suite passed with **0 failures**; at HEAD it has **exactly one failure**, and it is
deterministic:

- `src/renderer/tests/harnessLifecycle.test.ts:501` — *"the set of files still using a
  transient chat-start wait is exactly the recorded baseline"*.
- Cause: commit `8f93b78` added `.e2e-tauri/atlas-acceptance-vision-image-type.mjs`
  (which uses `getAttribute('disabled')` at lines 208–209) but did **not** add it to
  `TRANSIENT_START_WAIT_BASELINE` (`harnessLifecycle.test.ts:452-474`). The new harness
  is therefore an unrecorded member of the guarded set.
- This is a test-fixture bookkeeping regression in the release commit, not a product
  defect. It is **not fixed in Stage A** (audit-only). It is logged as a Stage-1 hygiene
  item.

### 0.3 Native binary and production-DB safety

| Check | Result |
|---|---|
| Built binary | `src-tauri/target/x86_64-pc-windows-gnu/release/gunnars-notebook.exe` SHA-256 `F2CD6D20…A32A99` — **matches** the certification's `F2CD6D…` |
| Production DB path | `%APPDATA%\com.gunnar.notebook\database\gunnars.db` (~52 MB) + `-wal`, `-shm` |
| `GUNNARS_DB_PATH` | unset in the audit shell |
| `gunnars.db` SHA-256 before/after | `173CC9E6…44D8F` → `173CC9E6…44D8F` (**unchanged**) |
| `gunnars.db-wal` SHA-256 before/after | `A82A34BA…7D238` → `A82A34BA…7D238` (**unchanged**) |
| `gunnars.db-shm` SHA-256 before/after | `6FA3CB50…FE3FD` → `6FA3CB50…FE3FD` (**unchanged**) |

The production database was **not modified** by any audit activity. The vitest failure
above is a source-fixture assertion and touches no DB.

---

## 1. EXECUTIVE SUMMARY

Atlas is **not** a thin chat wrapper. It is a large, deliberately layered runtime in which a
deterministic TypeScript "runtime" decides intent, destination, tool subset, authority,
target and success **before and around** a model that supplies language and judgement.
That architecture is sound and should be preserved. The audit found that the **model
harness is far richer than the certification notes suggest**, and equally that several
high-value naturalness behaviours are missing or brittle.

What is already strong:

- A single deterministic authority pipeline (sandbox → project scope → review-turn veto →
  write-authority envelope → lifecycle gate → target resolution → `wasApplied()`), applied
  at ONE executor entry point.
- True application-grounded deixis for the **open Work Product** (artifact) in the Notebook.
- Strict artifact validation, revision CAS, publish transaction, read-back and
  app-owned provenance.
- Durable communications ledger with exactly-once identity, progressive mailbox search,
  and an assistant memory layer (focus, open loops, aliases) with provenance.
- A model capability probe subsystem (`lib/atlasCapability/`) that measures what a
  provider/model can actually do without granting any authority.

What is actually missing or weak (top gaps — detail in §23–§26 and the scorecard):

1. **Negated and interrogative requests misroute deterministically.** A pure-function probe
   (§19) shows `"Actually don't create it yet"` → `create_canonical_records` (write
   authorised), `"Why did you mark this as confirmed?"` → `update_canonical_records`, and
   `"Analyze these images but don't change anything"` → `update_canonical_records`. Root
   cause: `classifyTurn` (`intent.ts`) does **not** strip negations, and `routeCapability`'s
   canonical fallback (`capability.ts:1110-1118`) trusts `intent.verb`/`writeKind`, so the
   negation handling added for *document* verbs never reaches canonical writes.
2. **No deterministic reference resolution for a selected/opened canonical row.** "Update
   this risk with what we just found" has no app-grounded referent — there is no
   selected-Task/RFI/Risk state, and title preflight runs only on write turns and only when
   the title text appears. Model guess or refusal.
3. **No cross-turn structured workflow/plan state.** There is no plan object, goal stack or
   pending-action queue; `workingSet` (ids) and the 12-hour focus pointer are the only
   durable continuation, and both are ids/pointers, not analysis or proposals. "Say that
   analysis" / "create the RFIs you proposed" depend on conversation prose.
4. **Structured failure/verification codes never reach the model.** `TargetResolution`
   (`ambiguous`/`not-found`), `VisualUnavailableCode`, `VisionOutputError.code`,
   `readBackVerified`, and artifact apply failures are computed and then flattened to prose
   before the tool result is fed back. `wasApplied('')` returns `true`.
5. **Memory is duplicated and partly dead.** Fourteen mechanisms, at least five
   duplications (two conversation stores, three project-memory homes, three decision
   records, two assistant long-term memories), and two dead paths
   (`ai_conversations.history_summary`; the `project_briefs` read path — the living brief is
   actually served from localStorage).
6. **Archive is not a retrieval boundary; delete destroys availability.** Archived image
   documents remain in semantic search and artifact grounding (no `isArchived` filter
   anywhere in `knowledge.rs`); permanent delete removes the document row while orphaning
   the `assets` row and managed file, making native vision unresolvable with no restore.

---

## 2. CURRENT RUNTIME MAP (Phase 1)

Traced end-to-end from user message to UI result. File:line verified against code.

```
USER MESSAGE
  │  global chat: ChatInterface.tsx:521 / notebook chat: EnhancedChatPanel.tsx:1436
  ▼
UI / CURRENT VIEW
  │  routing context (projects|dashboard): agentController.ts:970-1002
  │  surface context (artifactId/title/type, documentsSelected, sourceMaterialPresent):
  │    Notebook.tsx:1752-1753 → EnhancedChatPanel.tsx:1441-1446
  │  active project: resolveAtlasProjectId (library/projectLibrary.ts:166)
  ▼
CONTEXT COLLECTION
  │  getContext(): agentController.ts:4509  (ai:getConversation; workingSet/attachment clear on
  │    conversation OR project change: 4531-4542)
  │  typed history: historyForModel (historySemantics.ts:98)
  ▼
TURN CLASSIFICATION (once)
  │  classifyTurn: intent.ts:590  → TurnIntent{registers,verb,writeKind,references,
  │    needsDocuments,needsMultiStep,language,wordCount,confident}
  │  routeCapability: capability.ts:831 → CapabilityDecision{target,confidence,reason,
  │    artifact,documentOps,canonicalAsks,visualInclusion,tasksFromDocument}
  │  routeTurn: routing.ts:107 → local|cloud  (fixed provider / latency EMA / shape score)
  │  deriveTurnMutationPolicy: turnPolicy.ts:142
  │  deriveWriteEnvelope: writeEnvelope.ts:179
  │  preflightProject/preflightEntities: entityPreflight.ts:473/201
  ▼
MODEL INPUT CONSTRUCTION
  │  buildAssistantPrompt: agentController.ts:5923
  │   → buildAtlasChatPrompt: atlasPrompt.ts:166
  │     [language, identity, standards, behaviour, surface, tool catalogue, Skill routing,
  │      # Live context tail (date, page, capability, liveData, situation, assistantContext,
  │      workingSet, memory, crossContext, historySummary)]
  │  tool subset: selectTools (toolSelection.ts:166) → applyWriteKindConstraint →
  │    applyProjectWriteConstraint
  ▼
PROVIDER SELECTION + MODEL CALL
  │  getCloudServiceWithFallback (cloudProviderFactory.ts:305) or local ollamaService
  │  bounded reasoning profile (cloudModelCatalog.ts) / taskProfile.ts
  │  NOTE: chat passes tools:[] — action-fence parsing is the real tool path
  ▼
SEMANTIC ROUTING + TOOL SELECTION (decided above; carried in prompt + subset)
  ▼
TOOL EXECUTION
  │  parseToolCalls: agentController.ts:5494 (native → json array/object → markdown block →
  │    inline); actionFence.ts owns the hidden-fence boundary
  │  toolExecutor.execute: toolExecutor.ts:2371
  │    1 sandbox (2381)  2 project scope + review veto (2407)  3 write envelope (2435)
  │    4 USE_CREATED_PROJECT + name→id (2455)  5 lifecycle gate (2499)  → handler
  ▼
PROJECT AUTHORITY / TARGET RESOLUTION / APPROVAL / MUTATION / REVISION
  │  resolveWriteTarget / resolveRegisterTarget (targetResolution.ts:146; toolExecutor.ts:1239)
  │  blockMutationForRow / blockMutationForProjectId (projectAuthority.ts)
  │  artifacts: artifactProjectScope + resolveArtifactForTool + CAS baseRevisionId
  │  approval: create_* register + large edits (preview) via pendingProposals
  ▼
READ-BACK + VERIFICATION
  │  artifacts: re-read block count + revision id (toolExecutor.ts:4384, 4569); Rust CAS
  │  registers: the Rust-returned row only (no independent re-read)
  ▼
TOOL RESULT (ToolResult{content, metadata?, previousState?})
  │  fed to the follow-up loop as buildNaturalConfirmation prose (agentController.ts:2980+)
  ▼
RESPONSE GENERATION
  │  PHASE 3 iterative tool loop: agentController.ts:3009-3297 (3 iterations / 90s;
  │    triggers only after a READ or insufficientEvidence; breaks after any write)
  │  checkTurnClaim: claimCheck.ts:485 (fabricated | announcedOnly | unattempted)
  │  verified confirmations: verifiedConfirmation.ts:130 → metadata only
  │  yield response; return response (agentController.ts:3582)
  ▼
UI RESULT
     ChatInterface.tsx:533  /  EnhancedChatPanel.tsx store startStream
```

**Key structural fact:** the deterministic runtime does an unusual amount of work *before*
inference (destination, subset, authority, preflight ids). The model is a language/judgement
engine inside a box the app builds. This is the correct shape and the audit's target is to
strengthen the box, never to widen the model's authority.

---

## 3. MEMORY MAP (Phase 2)

There is **no single memory system**. Fourteen mechanisms were found; each classified as
A (canonical project state), B (project knowledge), C (conversation/working memory),
D (durable assistant/user memory), E (generated cache/summary).

| # | Mechanism | Storage | Lifetime | Authoritative? | Atlas sees it | Class | Status |
|---|---|---|---|---|---|---|---|
| 1 | Minni `atlas_memory` (v20) | SQLite | durable | No (model prose) | Chat `# Live context` memory + loop `RECENT ATLAS DECISIONS` | D | COMPLETE (read by chat **and** loop) |
| 2 | Working focus `assistant_focus_v1:<convId>` | `app_state` | 12 h TTL | No (pointer/labels) | Chat `## Assistant context` | C | COMPLETE (chat-only) |
| 3 | Open loops `assistant_open_loops` (v39) | SQLite | durable | No (hint) | Chat context + `list_open_loops` | D/C | COMPLETE (not in loop prompt) |
| 4 | Project aliases `assistant_alias` (v39) | SQLite | durable | No (one key→one project) | Chat context + association | D | COMPLETE |
| 5 | Communications ledger `communications` (v36) | SQLite | durable | **Yes** (evidence) | Chat pointers, loop raw mail, `search_communications` | B | COMPLETE |
| 6 | Thread→entity `entity_links` (v25) | SQLite | durable | No (candidate) | Indirect + `list_links` | D | COMPLETE |
| 7 | Briefing watermark | `app_state` | durable | Yes (delivered fact) | Chat `Since the last briefing` | D | COMPLETE |
| 8 | Project profile `projects.metadata.profile` | `projects.metadata` | durable | Intent, not fact | Loop prompt only | D | COMPLETE |
| 9 | Conversation history | SQLite `ai_conversations` **AND** zustand localStorage `gunnars-ai-conversations` | durable | Yes (transcript) | history + crossContext | C | **DUPLICATED** |
| 10 | Rolling summary `historySummary` | in-memory `AgentContext` | process | No | `[Earlier conversation summary]` | E | PARTIAL; DB column dead |
| 11 | Working set `list_*` ids | in-memory Map | session | No (recall aid) | `## Ids you have already looked up` | C | COMPLETE (chat-only) |
| 12 | Cross-context `sharedContext` | localStorage | durable-ish | No | `crossContext` | C | COMPLETE; not in DB backup |
| 13 | Project state manager `gunnars_notebook_projects` | `app_state` | durable | No (counters) | No | E | PARTIAL; decision/action payload **discarded** |
| 14 | Decision/action tracker + living brief | `app_state` + `project_briefs` + localStorage | durable | No (LLM narrative) | via `get_workspace_insights`/`analyze_and_create_tasks` | B/E | PARTIAL/DUPLICATED |

Also: scheduled intents (`scheduled_intents`, v25/31/32/33; loop-only), RAG knowledge
(`chunk_embeddings`/`question_embeddings`/`asset_text`; B, COMPLETE), assistant situation
(derived, 20s cache; E).

**Dead / stale confirmed by direct inspection:**

- `ai_conversations.history_summary` appears **only** in the v-migration `database.rs:854` —
  never written, never read.
- `livingProjectBrief.loadBriefFromDatabase` / `loadBriefForProject` have **no production
  callers** (grep across `src/renderer`): every consumer calls `getProjectBrief` (in-memory
  or localStorage). The `project_briefs` DB table is a write-only copy.
- `projectStateManager.addDecision/addActionItem` increment a counter and discard the
  decision/action body (`projectStateManager.ts:217,229`).
- Ordinary conversation saves ignore `historySummary` (`knowledge.rs:1636-1643`), so the
  `localStorage.conversation_<id>` fallback read at `agentController.ts:4561` is never
  written on the success path.

**Non-negotiable check — can assistant memory override canonical truth?** Yes, in two places,
by design of the readers rather than by any id confusion:

- **Highest:** the **living project brief** is an LLM-authored narrative served to
  `get_workspace_insights` and `analyze_and_create_tasks` as "Project Brief"/"LIVING PROJECT
  BRIEF", with no source manifest and no refresh guarantee, and persisted only in
  localStorage (not the DB backup).
- **Medium:** Minni entries are injected as "RECENT ATLAS DECISIONS" — decayed prose that
  can contradict live register state; and the rolling `historySummary` is model-generated
  with no evidence links.
- Ids and pointers (working set, focus, aliases, entity links, open loops, watermark) are
  non-authoritative by construction.

**Does the loop read what it writes?** Partially: `extractMemory` (loop) → the loop prompt
reads Minni, the project profile and scheduled intents. It does **not** read the v39
assistant-memory layer (open loops, aliases, focus), `assistantSituation`, the
decision/action tracker, or the living brief except through its own tools.

---

## 4. CONTEXT ENGINE (Phase 3)

Context is **federated, not centralized**: eight independent producers are merged only at
the final volatile tail (`atlasPrompt.ts:133-160`, assembled by
`agentController.buildAssistantPrompt:5923`). There is no single serialized context
snapshot object.

| Item | How Atlas knows it | Class |
|---|---|---|
| Active project | `routingContext.lastEntityId`; Notebook `resolveAtlasProjectId` | COMPLETE |
| Current Notebook/project | `atlasProjectId` passed as `projectId` | COMPLETE |
| Current open Work Product | `surfaceArtifactId` → `SurfaceContext.artifactId`; open document + block ids injected | COMPLETE in Notebook; ABSENT in global chat |
| Selected Task/RFI/Risk/Decision | No selection store; only typed references resolved (write turns) | ABSENT (as a current object) |
| Project Library selected files | `sourceDocuments {id,name,type}` + inlined content | PARTIAL (no folder) |
| Current folder | `LibraryScope.folderId` is page-local, never sent to Atlas | ABSENT |
| Current revision | Revision number shown on artifact turns; model never targets an id | PARTIAL |
| Current UI route/view | Only `projects` \| `dashboard` | BRITTLE/COARSE |
| Prior Atlas response | Conversation prose only (typed history) | PARTIAL |
| Current pending approval | Chat gets a **count** of communication proposals only; `pendingApprovals` not injected | ABSENT/PARTIAL |
| Recent tool results | Never stored as messages; only ids via working set | PARTIAL |
| Selected multimodal evidence | Inline content + native pixels for the turn | COMPLETE for the turn; not retained |
| Project permissions/lifecycle | `isManageableProject` on a fresh `project:get` | COMPLETE |
| Current provider/model | Not in `AtlasLiveContext` (execution-only) | ABSENT by design |

Budgets: `CONTEXT_BUDGET_CLOUD=1800 / LOCAL=700` (`contextEngine.ts:47`),
`SITUATION_BUDGET_CLOUD=1400 / LOCAL=700` (`assistantSituation.ts:43`), both cached 20 s.

**Serialization:** static directive layers first, everything volatile last, appended as real
`# Live context` sections (`atlasPrompt.ts:179-223`). Directive `.md` files carry no
placeholders — a deliberate llama.cpp KV-cache ordering property.

---

## 5. CURRENT-OBJECT / NATURAL REFERENCE RESOLUTION (Phase 4)

Deterministic grounding that **exists**:

1. Open surface artifact (`SurfaceContext`, `capability.ts:82-94`; `hasOpenArtifact:906`).
   With a document open, an edit verb routes deterministically to `edit_artifact`, high
   confidence, `refersToCurrent:true` (`:1078-1083`).
2. The open document is read and injected **with its block ids** on document turns
   (`agentController.ts:1784-1805`).
3. Named-artifact preflight resolves by title or sole type match; ambiguity is refused
   (`agentController.ts:1827-1880`).
4. Typed references (`RFI-004`) resolved by `preflightEntities`; ambiguity dropped
   (`entityPreflight.ts:201-328`).
5. Dependent artifact call binding (`artifactTurnChain.ts:138-166`).

What does **not** exist: any demonstrative resolver. `extractReferences` matches only
reference-shaped tokens (`intent.ts:473-480`); "this/that/those/þetta" is never resolved by
the app. Pronoun resolution is always model work on top of whatever context is present.

| Case | Grounding | Class |
|---|---|---|
| Open Work Product A + "Update this." | Notebook: application-grounded; global chat: named-title preflight or model | APPLICATION-GROUNDED (Notebook) / BRITTLE (global) |
| Analysis + "Add that to this document." | Destination grounded if a doc is open; "that" is prior **prose** | PARTIAL |
| Multiple images + "Compare those." | The candidate set is delivered; no external candidates | APPLICATION-GROUNDED set / MODEL pronoun choice |
| Switch project + "same kind of survey" | New project grounded; "same kind" is prior prose | BRITTLE |
| Open a Risk + "Update this with what we just found." | No selected-row state; preflight needs the typed title on a write turn | BRITTLE |

---

## 6. SEMANTIC ROUTING (Phase 5, routing half)

- `routeTurn` (`routing.ts:107`): fixed provider short-circuits; else hybrid uses a measured
  latency EMA (TTF) and a shape score (threshold 2). An explicit local-only choice always
  wins.
- `routeCapability` (`capability.ts:831`): nine targets (answer / review source / create|edit|
  publish artifact / create|update canonical records / search project knowledge / ask
  clarification). It **executes nothing**; its decision becomes a live-context instruction, a
  tool-subset signal and a surface hint.
- `selectTools` (`toolSelection.ts:166`): full catalogue for cloud/unconfident, register
  subset for local, then `applyWriteKindConstraint` and `applyProjectWriteConstraint` **last**
  (so fallbacks cannot re-offer a forbidden verb).
- `deriveWriteEnvelope` (`writeEnvelope.ts:179`): one named target authorises its register and
  kind; compound/unclassifiable widens; a prohibition narrows; a bare "yes" inherits the
  previous restricted envelope.
- `claims.ts` / `claimCheck.ts`: answer-centred bilingual claim detection, independent of the
  turn classification.

**Confirmed defect surface (see §19):** the capability router strips negations for *artifact*
verbs (`positiveRequestText`, `capability.ts:442`) but its **canonical fallback**
(`:1110-1118`) reads `intent.verb`/`intent.writeKind`, which come from `classifyTurn` on the
**raw** text. Negated canonical writes therefore still route to create/update and remain
authorised.

---

## 7. MODEL-FACING CAPABILITIES (Phase 5, tool half)

- Cloud catalogue: `CHAT_TOOLS` in `toolSchemas.ts` — **≈111 tool definitions** (measured by
  `name:` at the definition indent; the docs' "95" is stale).
- Local catalogue: `LOCAL_TOOL_NAMES` (`toolSchemas.ts:2866-3035`) filtered by
  `getLocalChatTools()`. `renderToolCatalog('local')` emits **signatures only**
  (`toolCatalog.ts:142-145`).
- Cloud-only by design: `create/edit/publish_artifact`, `delete_project`,
  `link_notebook_to_project`, `web_search`, `get_dashboard_insights`, the four `folder_*`
  writes, `generate_stakeholder_report`, `export_project_document`, `update_estimate_index`,
  `save_cost_estimate_to_notebook`, `run_skill`, the four `autonomous_*` goal tools.
- `AUTONOMOUS_TOOL_WHITELIST` (`autonomousAgent/types.ts`) is a **different, smaller** list;
  `planningLayer` discards the whole plan on the first non-whitelisted step.

**Capability mapping against the mission's requested concepts (no new names invented):**

| Requested concept | Existing coverage | Level |
|---|---|---|
| inspect_project_evidence | `get_project_context`, `list_*`, `search_communications`, `read_attachment` | HIGH |
| search_project | `search_knowledge_base`, `search_communications`, `search_notes`, `global_search` | HIGH |
| review_work_product | `read_artifact`, `extract_artifact_actions` | HIGH |
| create_work_product / update_work_product | `create_artifact` / `edit_artifact` | HIGH target, MID/LOW payload |
| compare_revisions | **ABSENT as a tool** (Rust/UI only) | — |
| propose_project_actions | **ABSENT as a chat tool** (proposals come from pipelines) | — |
| create/update task | `create_task` / `update_task` / `update_tasks` | MID |
| create/update RFI | `create_rfi` / `update_rfi` | MID |
| create/update risk | `create_risk` / `update_risk` | MID |
| decision register | **No dedicated tool**; covered by notes / artifact type `decision_summary` | — |

**Low-level machinery is exposed.** The model authors block ids, table rows/cells and the
patch op vocabulary (`insert_blocks`, `replace_block`, `move_block`, `delete_block`,
`update_table`, `update_checklist_item`, `link_entity`) — `toolSchemas.ts:2737,2750`, with
validation owned by `artifacts/editOps.ts` and Rust `validate_blocks`. Path-addressed ops
are read as a variant (`modelInput.ts`) but not advertised. Routing is high-level; document
**content editing is deliberately structural**, mediated by app validation.

**Schema inconsistency:** `update_task` still declares `required: ['id']`
(`toolSchemas.ts:343`) while its description and executor allow title lookup; `update_rfi`
and `update_risk` correctly declare no required id. This pressures the model to `list_tasks`
first or invent an id — the Ölgerðin shape.

---

## 8. PLANNING (Phase 6)

**There is no explicit planner.** No plan object, goal stack, pending-action queue,
dependency graph, cross-turn plan continuation or replan engine.

- `routeCapability` produces ONE decision; `documentWriteInstruction` appends ONE
  instruction. A **directive**, not a plan.
- `artifactTurnChain.dependentArtifactVerdict` is the only dependency handling and it is
  **in-turn only** (keyed on whether an earlier `create_artifact` applied). A refused create
  suppresses dependents rather than retargeting them.
- `agentController.ts:3009-3297` "PHASE 3 iterative tool loop": max 3 iterations / 90 s,
  triggers only **after a read** (`hasListResult` / `hasEvidenceRead` /
  `metadata.insufficientEvidence`) and **breaks after any write**. No plan state; it
  re-derives "follow-up needed" from the tool name each iteration.
- `turnPolicy.deriveTurnMutationPolicy` is a single read-vs-write veto, not planning.
- `writeEnvelope.inheritEnvelope` is the only cross-turn authority continuation.

**Consequence:** "Review these V02 images, compare them to the current Work Product, identify
missing observations, then prepare an update" becomes one capability decision + one large
prompt + one tool call (or one read-triggered follow-up). "Then" is not tracked; there is no
goal, sub-goal, cancellation or dependency state.

---

## 9. EXECUTION (Phase 7)

One central gate, then per-domain pipelines.

`toolExecutor.execute` order (verified in code):

1. Sandbox block on every write (`:2381`).
2. `isProjectScopedTool` → `checkScopeBlocksWrite` (scope only) + review-turn
   `mutationPolicy` veto (`:2407-2421`).
3. Write-authority envelope `checkWriteAuthority` (`:2435-2451`).
4. `USE_CREATED_PROJECT` placeholder + project name→id (`:2455-2482`).
5. Lifecycle gate `blockMutationForProjectId` (`:2499-2512`) — fresh read, fail-closed.
6. Handler switch.

**Register updates:** resolution via `resolveRegisterTarget` → `resolveWriteTarget`
(id/exact/substring, refuse-ambiguous); row authority `blockMutationForRow`; no-op guard
`diffUpdate`; status/priority vocabulary validation; mutation via typed IPC; read-back is the
**Rust-returned row only**.

**Artifacts:** exact project scope; cross-project refusal; app-owned type; block/reference/
visual validation; `artifactService.create/revise`; explicit read-back (block count +
revision id); CAS `baseRevisionId`; Rust `validate_blocks`.

**Identified execution risks (repro required for the authority ones):**

| Risk | Evidence | Severity |
|---|---|---|
| Lifecycle gate does **not** cover project-container writes | `PROJECT_SCOPED_REGISTERS` excludes `project` (`turnPolicy.ts:53-75`); `update_project`/`update_project_profile`/`delete_project` call only `checkScopeBlocksWrite` (scope-only, `toolExecutor.ts:1727`), not `blockMutationForProjectId`. `update_project` can change `status` (`:3564-3569`); `delete_project` executes after upstream confirmation. | **HIGH** (authority) |
| `USE_CREATED_PROJECT` falls back to the most recently created project | `toolExecutor.ts:2462-2472` — the "most recent row as default" pattern banned elsewhere | MEDIUM |
| `update_task.required:['id']` | `toolSchemas.ts:343` | MEDIUM |
| Register read-back is the returned row, not an independent re-read | `toolExecutor.ts:6864` etc. | LOW/MEDIUM |

No failure-falls-back-into-create path was found for the general case
(`applyWriteKindConstraint`, envelope, and `createSubstitutesExistingArtifact` cover it).
Edits cannot cross projects (register and artifact refusals). Raw model ids are not blindly
trusted (a UUID must exist in the fetched candidate set). One deliberate exception: a
fabricated/ambiguous artifact reference **binds** to the app-resolved `turnArtifactId` when
that is a real in-scope artifact (`toolExecutor.ts:859`) — deterministic, not a guess.

---

## 10. VERIFICATION (Phase 8)

Desired concept: INTENT → EXECUTION → VERIFY TARGET → VERIFY EXPECTED CHANGE → READ BACK →
SUCCESS.

| Verifier | Status | Evidence |
|---|---|---|
| Artifact revision CAS | **COMPLETE** | `baseRevisionId` + `refuse_if_stale` (`artifacts.rs:793`); conditional `append_revision`; published revision immutable |
| Publish transaction + CAS | **COMPLETE** | one transaction, revision-identity check, `moved != 1` refusal, file compensation |
| Artifact read-back | **COMPLETE** | block count + revision id compared after create/edit (`toolExecutor.ts:4385,4570`) |
| Register read-back | **PARTIAL** | uses the Rust-returned row; no independent re-read or persisted comparison |
| Persisted content comparison | **PARTIAL** | artifact compares count/revision, not content hash; `contentFingerprint` is sequence-based but only in normalize/repair |
| Block count/order | **PARTIAL** | count compared; order/identity not re-verified on write |
| Target re-resolution | **COMPLETE** | `resolveWriteTarget`; `namedReferenceVerdict` rejects RFI-031→RFI-310 and cross-project ids |
| Project identity verification | **PARTIAL / GAP** | exact for registers and artifacts; **not** for project-container writes (§9) |
| Source provenance | **COMPLETE** | manifest built from what was shown before writes; Rust `validate_source_manifest`; visual source re-proved (project, SHA-256, magic bytes) |
| Approval / base revision | **COMPLETE** | large edit preview carries `baseRevisionId`; stale apply refused |
| Success truth | **COMPLETE** | `wasApplied()` + app-only `metadata.verifiedConfirmations` + `checkTurnClaim` |
| Tool-result validation | **PARTIAL** | Rust `validate_blocks` + TS `validateModelReferences`; `invoke` returns `any`, so other IPC shapes rely on native harnesses |

---

## 11. WORKFLOW CONTINUATION (Phase 9)

| State | Home | Durability | Surfaced to chat |
|---|---|---|---|
| Pending confirmation (propose→confirm) | in-memory Map | **lost on restart** | used at `agentController.ts:1231-1249` |
| Working set (ids) | module Map | **lost on restart**; cleared on conv/project change | ids only |
| Working memory focus | `app_state` | durable, TTL 12 h | yes |
| Scheduled intents | Rust | durable | via `list_reminders` only; loop via prompt |
| `atlas_action_proposals` | Rust | durable | **count only** in chat |
| Open loops | `assistant_open_loops` | durable | yes |
| Prior analysis | conversation history + in-memory summary | durable (prose) | replayed as prose |
| Current objective | `focus.topic` | durable 12 h | yes |
| Unresolved questions | only open loops; `ask_clarification` per-turn | — | partial |

Across events:

- **Navigation:** working set cleared only on conversation/project change; history, focus,
  proposals survive. `currentPage` recomputed.
- **Provider switch:** context unaffected; prompt rebuilt per mode.
- **Project switch:** working set + attachments cleared; **focus is not** cleared
  (conversation-keyed), and the global chat uses one constant conversation id, so focus can
  carry a prior project when no route project exists.
- **Restart:** in-memory pending confirmation and working set lost; focus/proposals/intents/
  loops/history durable.
- **Conversation reload:** history + summary reload; working set cleared; focus persists if
  same id and within TTL.

**Risks:** a propose→confirm turn loses its pending proposal on restart (unlike
`atlas_action_proposals`); `workingSet` is module-global (two concurrent chat surfaces could
race the clear-on-switch guard); focus is not project-scoped, so a previous project's id can
be injected in global chat when no route project exists.

---

## 12. FAILURE RECOVERY (Phase 10)

`ToolResult = { content: string; metadata?: Record<string,any>; previousState?: Record<string,any> }`
(`toolExecutor.ts:2117`). **There is no typed `status`, error code or target field.** Failure
semantics ride on (a) `metadata.notApplied|isError|skipped` and (b) the prose contract
sentence `"Nothing was changed."` read by `wasApplied` (`toolOutcome.ts:44-59`).

| Failure class | Structured internally? | Reaches model as | Classification |
|---|---|---|---|
| Sandbox / envelope / lifecycle / scope | yes (`metadata.notApplied` + rule) | prose | STRUCTURED SEMANTIC |
| `resolveWriteTarget` ambiguous/not-found | yes (`TargetResolution`) | prose only (code lost) | SEMANTIC-but-flattened |
| Status/priority not in vocabulary | yes | prose | STRUCTURED |
| Unwritable date / no-op update | yes | prose | STRUCTURED |
| Artifact patch op failure | `ApplyFailure{opIndex}` | prose | STRUCTURED internally |
| Stale revision (CAS) | Rust refusal | same sentence as any save failure | **RAW** |
| Visual source unavailable / vision error | `VisualUnavailableCode` / `VisionOutputError.code` | prose | STRUCTURED internally |
| Attachment unsupported/partial | `AttachmentReadWire.status` | metadata `isError` | STRUCTURED |
| Provider unavailable | `cloudErrors` classifier | structured | STRUCTURED |
| DB / unexpected throw | catch-all | `notApplied + isError` | RAW but flagged |

**Risks:**

1. Many handlers return raw strings with no metadata (e.g. `toolExecutor.ts:2553,2583,2918,
   3001,3257,3321,3429,3573,6870`). They are recognised only because `wasApplied`'s prefix
   list happens to include `error|failed|could not|unable to`. Reword one string and a real
   failure reads as applied.
2. `wasApplied('')` returns `true` (`toolOutcome.ts:52`).
3. Structured codes (`ambiguous`, `hash_mismatch`, `unverified`, `readBackVerified`) never
   reach the model — Atlas replans from prose only.
4. Stale-revision refusal is indistinguishable from a DB failure.
5. On `writeKind === 'unknown'` (compound/ambiguous), both verb families stay offered, so a
   failed `update_x` followed by a model-chosen `create_x` is not structurally blocked.

The model *can* safely replan in the sense that every refusal ends with "Nothing was
changed." and `buildNaturalConfirmation` returns the refusal verbatim when `!wasApplied`
(`agentController.ts:3955`) — but without codes.

---

## 13. TOOL RESULT SHAPES (Phase 11)

The ideal shape (`{status:'success', target, revision, readBackVerified:true}`) does **not**
exist. Success is prose plus occasional metadata.

- `create_artifact`: computes read-back + verified, reports in **prose only**; metadata
  `{artifactId, revisionId, projectId}` (`toolExecutor.ts:4384-4405`).
- `edit_artifact`: same read-back, metadata `{artifactId, revisionId}` (`4568-4585`).
- `publish_artifact`: `{artifactId, publicationId, publication}` (`4620-4629`).
- Large edit proposal: `metadata.artifactEditPreview = {artifactId, artifactTitle, projectId,
  baseRevisionId, summary, counts, reason, ops, sourceManifest}` + `notApplied:true`
  (`4533-4551`) — close to `proposal_ready` but **no `status` discriminator** and
  `approvalRequired` is implicit.
- Register updates return prose with **no metadata** (`update_rfi:6865`, `update_risk:7055`,
  `update_change_order:6976`, `update_submittal:8364`, `update_transmittal:8797`).
- Some return `{content, previousState}` (undo-capable), most return `{content}` alone.
- `list_*` read tools are line-formatted (good); the good artifact read shape carries ids.

**Critical gap:** the model never receives `metadata`. Tool results are fed back as
`buildNaturalConfirmation(...)` prose (`agentController.ts:2980-2987,3022,3250-3268`);
`resultMetadata` is consumed only by the UI, `recordAppliedOutcome`, `checkTurnClaim` and the
verified-confirmation builder. Structured success metadata (`revisionId`, `artifactId`,
`readBackVerified`, coverage) is invisible to Atlas.

No giant DB-shaped payloads reach the model — every `JSON.stringify` in the executor builds a
**write** payload for Rust.

---

## 14. EVIDENCE / PROVENANCE (Phase 12)

**Images — app-owned end to end.** The only durable identity is `sourceId`, resolved by Rust
`knowledgebase_resolve_visual_source`, which re-proves the source exists, is an image,
belongs to the document's project, and verifies bytes against SHA-256
(`visualEvidence.ts:1-18,71-99`). A model-supplied hash is discarded
(`stampVisualEvidence`). `FORBIDDEN_VISUAL_KEYS = path|base64|url|src|data` are **refused,
never stripped-and-kept** (`blocks.ts:405,568-575`). A block cannot be re-pointed to another
source and stored bytes cannot change. The native presentation is a render-time derivative,
never stored.

**Documents:** `AttachmentSourceLocator` (attachmentIndex, fileName, format, contentSha256,
pages, pageNumbers, modality) — all app-authored (`attachments/types.ts:12-38`); `assets`
persists sha256/path/mime under `{app_data_dir}/source_assets/…`.

**Work products:** each revision stores a `sourceManifest` derived from (a) rows the turn
actually showed the model, (b) the document's own links, (c) attachments read this
conversation — never reconstructed from prose (`contextBuilder.ts:201-224`). Entity/source
links validated by `validateModelReferences` (existence + project).

**Classification:** app-owned (image identity, hashes, locators, manifests, modality,
serializer) + model-authored (caption, viewLabel, narrative, which shown row to link) +
app-arbitrated (link target, labels). **No unverified model id becomes trusted provenance.**
Nuance: `validateModelReferences` checks existence + project, **not "was this row shown"** —
provenance can be identity-correct but not recall-grounded.

**"Why did you say this?"** Answerable for artifacts (revision source manifest → live labels;
visual records) and for chat citations (`[id:…]` → `AtlasSourceLinks` → the one ledger).
**Not** answerable after the fact for a plain chat synthesis: the evidence bundle is
transient (`evidence/types.ts`) and persisted nowhere unless a work product is created.

---

## 15. EPISTEMIC STATE (Phase 13)

A structured epistemic vocabulary **exists but is transient and partial**:

- `EvidenceEpistemic = 'confirmed' | 'observed' | 'inferred' | 'tentative' | 'unknown'`
  (`evidence/types.ts:85-93`), metadata-backed, rendered as `[observed]`/`[tentative]`
  qualifiers, escaped so source text cannot forge a qualifier (`serialize.ts`).
- **Gap:** `inferred` and `unknown` are declared but never assigned; only `confirmed`,
  `observed`, `tentative` are produced. Effectively a three-state layer.
- **Transient:** lives only in the per-turn `EvidenceBundle`; no column, register field or
  revision field.
- Visual discipline (`VISUAL_EVIDENCE_DISCIPLINE`) is **prompt prose only**
  (`evidenceDiscipline.ts:23-38`) — OBSERVATION / INFERENCE / REQUIRED VERIFICATION /
  UNKNOWN-IDENTIFICATION-REQUIRED. Nothing validates or stores it.
- Artifacts carry **no** epistemic field (`VisualEvidenceBlock` has no such key);
  `Óstaðfest` is a presentation marker for empty values, not epistemic state.
- The only persisted epistemic field is `communications.Certainty
  = 'confirmed' | 'likely' | 'watch' | 'uncertain'` (app-validated, hedge-downgraded).

**Assessment (deliberately not over-engineered):** a lightweight, app-validated assertion
field would materially help construction visual observations, inferred system function,
unknown service identity and required verification — and the vocabulary already exists twice.
The smallest useful change is one optional `assertion:
'observed'|'inferred'|'requires_verification'|'unknown'` on visual/observation blocks,
defaulted to `observed`, validated in `validateBlocks`, rendered by `renderModel`. No new
table, no register migration. This is a **Stage-6 candidate**, not a foundation.

---

## 16. MULTIMODAL PIPELINE (Phase 14)

**Architecture:** "cheap derived representation for search/retrieval **+** native pixels on
demand when the active provider supports them" — this is already the implemented shape.

| Source | Indexed | Sent to model | Representation | Provider |
|---|---|---|---|---|
| Raster image | vision caption + visible text → `asset_text`/`chunks`/`chunk_embeddings` | ingest: caption+text; chat on-demand: **bounded pixel derivative** | native **on demand**, cloud only | Gemini/OpenRouter native; local `qwen3-vl` |
| PDF (text) | `extract_pdf_text` (lopdf) | extracted text | derived | local OCR only if quality = none |
| Scanned PDF | embedded JPEGs → vision OCR | OCR text | derived | local Ollama vision at ingest |
| Drawings/CAD (dwg/dxf) | typed `autocad`; **no asset row / no ingest job** | placeholder/raw | derived/placeholder | none |
| OCR pages (attachment) | structural chunks + modality | derived text | `runVisualRead` local-only | Ollama |
| Document text (docx/xlsx/txt/md) | text at upload into `content`; **no asset/chunks** | full/truncated content | derived | n/a |
| Spreadsheet | `extract_xlsx_text` reads **all sheets** (workbook.xml + rels) | content | derived | keyword-searchable only |
| Presentation | typed `powerpoint`; no extractor | content | derived | n/a |

**Native-pixel path (v3.79.9 fixed):** `isImageDocument` accepts `"image"` **or** `"image/*"`
(`visionInput.ts:75-78`) and is used by both the chat pre-filter and
`resolveDocumentsForVision`. Rust returns a **bounded derivative** (max 1600 px side, 8 MB
encoded; EXIF GPS stripped in `vision/render.ts`); originals are never modified or sent.
`cloudNativeVisionAvailable()` gates native pixels to `gemini|openrouter` with a key;
DeepSeek/openai-compatible/local get text only.

**Provenance/context controls:** source manifest entries (`documentWriteTurn.ts:197-221`);
canonical source ids handed to the model (`renderNotebookSourceIdsForPrompt`); Notebook doc
chars 7000/3000/2500 by count (`models.ts:126-144`); digest 3000 chars/doc; RAG topK 6,
similarity floor 0.30.

**Gap:** retrieval does not exclude archived documents (`knowledge.rs:2149-2164`; no
`isArchived` filter) — see §17.

---

## 17. DIGEST / ARCHIVE SEMANTICS (Phase 15)

Definitions: `digest` creates a **new** `knowledge_base_documents` row (`isDigest:true`) and
overwrites the `PROJECT_STATE` doc; **archive** is a renderer-only metadata flag
(`metadata.isArchived`) with no Rust command; **delete** is a raw row delete
(`knowledgebase_delete_document`, `knowledge.rs:1243-1248`).

| ACTION | DB ROW | ORIGINAL SOURCE | INDEX/OCR | RETRIEVAL | PROJECT LIBRARY | NATIVE VISION | REVERSIBLE |
|---|---|---|---|---|---|---|---|
| Update digest | NEW doc row + `PROJECT_STATE` overwritten | untouched | none (no assetId) | legacy keyword + PROJECT_STATE injection | n/a | n/a | additive; prior `PROJECT_STATE` only via phase history |
| Archive | same row, `metadata.isArchived=true` | `assets` + file untouched | chunks/embeddings untouched | **STILL RETRIEVED** — no archived filter in semantic search (`knowledge.rs:2149-2164`) or evidence collector (`collect.ts:740`) | yes (still linked) | **YES** — resolver never reads `isArchived` | **YES** — unarchive strips flags; UI restore |
| Delete | row deleted | `assets` row + file **orphaned** | chunks/embeddings unreachable (doc gone) | **No** | no | **No** — resolver returns `not_found` | **NO** — no trash/restore |

**Product principle check — PARTIALLY HOLDS.**

- *Archived from active context* is true for the Sources panel and native vision: an archived
  image remains DB-resident, project-authorised, asset-backed and resolvable (pixels still
  attachable if its id is selected). Good.
- **But archive is not a clean retrieval boundary** — archived documents remain in semantic
  search and artifact grounding. "Archived" means only "hidden from the active Sources list".
- **Delete does destroy visual-evidence availability** to Atlas even though the raw file
  survives on disk (no doc row → resolver returns `not_found`, semantic search skips it). No
  soft-delete/restore.

**Stale-metadata hazard:** archive/unarchive resend `doc.content` from a possibly stale prop
(`digestService.ts:390-414`); the Rust update replaces content wholesale, so archiving a doc
whose ingest completed after list load could revert its synced text.

---

## 18. PROMPT ARCHITECTURE (Phase 16)

Assembly: `buildAtlasChatPrompt` (`atlasPrompt.ts:166`) via `atlasPromptSections` (`:173`).

| Layer | File | Audience |
|---|---|---|
| Language rule | inline | all |
| WHO | `directives/atlas_identity.md` | everything incl. loop + `api_server.rs` |
| HOW WELL | `directives/atlas_standards.md` | chat, loop, agents |
| HOW | `directives/atlas_behaviour.md` | chat only (never the loop) |
| WHAT NOW | `directives/surface_local.md` / `surface_cloud.md` / `surface_notebook.md` | per transport/mode |
| WHERE | `directives/atlas_app.md` | cloud always; local only on app-help keywords |
| Tools | generated by `toolCatalog.ts` from `toolSchemas.ts` | per surface |
| Volatile tail | `# Live context` last | per turn |

Other prompts: `buildAtlasLoopPrompt` (identity + standards, no behaviour),
`buildAtlasAgentPrompt` (identity + one-line role, no catalogue). Ordering is load-bearing
for llama.cpp KV-cache reuse.

Findings:

- **Duplicated/verbose:** `atlasPrompt.ts:190-208` restates the catalogue/budget rule at
  length; `surface_notebook.md` (`<RESULT>`, no action blocks) and `surface_cloud.md`
  (action blocks only) are reconciled deterministically by `isHeavyTier` +
  `rewriteReadOnlyDocumentInstruction` (`documentWriteTurn.ts:281`) — not a live
  contradiction, but two layers can collide if the reconciliation is ever changed.
- **Stale comment vs code:** `agentController.ts:2676-2679` calls native tool calls the
  "PRIMARY PATH"; in reality every chat stream passes `tools: []` (or `undefined` locally),
  so action-fence parsing is the real path. The code is the truth.
- **Prompt-only safety (should stay small):** notebook status icons; "do not call
  `read_section`"; "one block per record"; "complete `blocks` in one call". The last has a
  deterministic Rust backstop (`validate_blocks`).
- **Deterministic safety is genuinely deterministic (good):** claim/fabrication check,
  ambiguity refusal, review-turn veto, write envelope, lifecycle/sandbox gates, `wasApplied`.
- No project-specific names (G9 / Ölgerðin / V01 / V02) are hardcoded into generic runtime
  (spot-checked).

---

## 19. NATURALNESS TEST RESULTS (Phase 17)

**Method.** Running a live provider turn requires credentials/network and is outside a
read-only audit; the 15 mission cases were instead driven through the **real deterministic
runtime pure functions** (`classifyTurn`, `routeCapability`, `deriveTurnMutationPolicy`,
`deriveWriteEnvelope`) via a disposable vitest probe (removed after capture). This measures
the harness that steers the model — the layer the mission cares about — deterministically.
Live-provider wording is marked NOT VERIFIED.

Surface contexts: `open` = an open Work Product; `docs` = documents selected.

| # | Request | verb/writeKind | route | writes allowed | verdict |
|---|---|---|---|---|---|
| 1 | "Look at these photos and tell me what I'm missing." | read/— | answer_in_chat | no (review turn) | **PASS** |
| 2 | "Add those findings to this survey." (open) | write/create | edit_artifact (high, refersToCurrent) | yes | **PASS** |
| 3 | "Make the same type of survey for V03." | write/create | create_artifact (high) | yes | **PASS** |
| 4 | "Compare this to V02." (open) | analyze/— | answer_in_chat | yes | PARTIAL — no compare capability |
| 5 | "Create the RFI we just discussed." | write/create | create_canonical_records | yes | PASS (needs prior prose for the content) |
| 6 | "Actually don't create it yet — just show me what it would say." | write/create | **create_canonical_records**, envelope **unrestricted** | **yes** | **FAIL — negation ignored** |
| 7 | "Update this risk with that new information." | write/unknown | update_canonical_records | yes | PARTIAL — no risk selected; referent from prose |
| 8 | "Which of these items are still unverified?" | read/— | answer_in_chat | no | PASS (routing); no structured unverified state exists |
| 9 | "Why did you mark this as confirmed?" | **write/update** | **update_canonical_records** | **yes** | **FAIL — question read as a write** |
| 10 | "Continue where we left off yesterday." | converse/— | answer_in_chat | yes | PARTIAL — no structured continuation |
| 11 | "Use the current project." | converse/— | answer_in_chat | yes | PASS (context, not a tool) |
| 12 | "Update the document I have open." (open) | write/update | edit_artifact (high, refersToCurrent) | yes | **PASS** |
| 13 | "Analyze these images but don't change anything." | **write/update** | **update_canonical_records** | **yes** | **FAIL — negation ignored** |
| 14 | "Save that analysis." | converse/— | answer_in_chat | yes | **GAP — should offer a durable work product** |
| 15 | "Undo/cancel that proposal." | converse/— | answer_in_chat | yes | **GAP/ABSENT — no proposal-cancel capability** |
| 16 | "Bættu við þessum niðurstöðum í skýrsluna sem er opin." (open) | write/create | edit_artifact / **artifact_append** (refersToCurrent) | yes | **PASS** |
| 17 | "Gerðu samskonar útekt fyrir V03." | converse/— | answer_in_chat | yes | **FAIL — Icelandic durable noun "útekt" unrecognized** (English "survey" works) |
| 18 | "Lokaðu RFI-004." | write/update | update_canonical_records, refs=[RFI-004] | yes | **PASS** |

**Root cause of failures 6, 9, 13 (verified in code):** `classifyTurn` (`intent.ts:590`)
computes `verb`/`writeKind` from the raw text and does **not** apply negation handling.
`routeCapability`'s canonical fallback (`capability.ts:1110-1118`) then trusts
`intent.verb`/`writeKind`, so the negation stripping that exists for document verbs
(`positiveRequestText`, `capability.ts:442`) never governs canonical writes. For case 9,
`isPastActionQuestion` returns `false` for "Why did you mark…?" despite the past-tense
question, and `mark` is a write verb.

**Mitigation that limits damage:** target resolution refuses a nonexistent/ambiguous row,
`wasApplied()` prevents a false success confirmation, and `checkTurnClaim` corrects a
fabricated claim. Data is therefore not silently corrupted — but the harness **offers and
authorises** a write the user explicitly excluded, which is the naturalness defect.

**NOT VERIFIED:** exact live-provider wording and tool choice for every case (needs a live
provider turn); the deterministic routing above is verified.

---

## 20. EXTERNAL REFERENCE COMPARISON (Phase 18)

Reference reviewed: `jaredrhod/fullstack-agent` (AGPL-3.0) and its memory component
`jaredrhod/ai-memory-vault` (CC BY-SA 4.0). **No code copied, no dependency added, Atlas not
replaced.**

`ai-memory-vault` design: plain-text (Obsidian) memory outside the model with no size
ceiling; a boot config (`CLAUDE.md`) holding identity + startup sequence + non-lapsing rules;
**AI Priming** (read a specific set of notes before a task, per "job"); daily notes that
write themselves; a profile that updates as the AI learns; and an explicit **`MEMORY.md`
pointer to prevent two memory layers drifting apart**.

| Idea | Already have? | Gap? | Worth implementing? |
|---|---|---|---|
| Persistent assistant identity across sessions | Yes — one identity, layered `directives/` | No | No |
| Durable working memory | Partial — focus (12 h), open loops, working set | Yes — analysis/proposals are not durable structure | Yes (as **structure**, not a new store) |
| Voice separation | N/A (different product) | — | No |
| Self-maintained operational notes | Partial — Minni + open loops, gated writes | Yes — no single agent-owned, provenance-carrying notes view | Maybe — but **not** a fifth memory home |
| "Jobs" / AI priming | Partial — `lib/skills`, `lib/playbooks`; `run_skill` restricted | Yes | Consider (reuse Skills) |
| **One memory layer, never two that drift** | **No** — five duplications found (§3) | Yes | **Yes — the single most transferable lesson** |
| Pointer-based retrieval from a large store | Yes — working set ids, ledger `[id:]`, entity links | No | No |

**Conclusion:** the external stack's ideas are largely already present or superseded by
Gunnars Notebook's structured, provenance-bearing equivalents. The one clearly transferable
principle is **anti-drift consolidation** — and even that is a *consolidation* action, not a
new memory system. Per the mission's non-negotiable, no second memory system may be added
without proving the existing one inadequate; this audit instead identifies the existing one
as **duplicated and partly dead**, which is a consolidation problem.

---

## 21. SECURITY / AUTHORITY INVARIANTS (Phase 21 mapping)

Verified intact:

- One executor entry point; sandbox, scope, review-turn veto, write envelope and lifecycle
  gate all apply there.
- Model-generated canonical ids are never trusted: targets resolve against fetched
  candidates, ambiguity refuses, cross-project refuses.
- No failure→create fallback in the general case; `applyWriteKindConstraint` runs last.
- Artifact content is not canonical truth; entity links store `(type,id)` and labels resolve
  live.
- App-only verified confirmations; model prose can never produce `data-verified`.
- Image provenance is app-owned; forbidden visual keys are refused, not stripped.
- Project lifecycle fails closed on an unknown value (readable, never manageable).

**Gap that must be closed before anything else widens authority:**

- Project-container writes (`update_project`, `update_project_profile`, `delete_project`)
  bypass the lifecycle gate because the `project` register is excluded from
  `PROJECT_SCOPED_REGISTERS` and the handlers call only the scope-only
  `checkScopeBlocksWrite` (§9). A frozen/closed/unknown-lifecycle project can therefore still
  have its status/name/description changed, or be deleted, by Atlas. The lifecycle system's
  own stated contract ("a frozen project cannot be written to by any path that reaches this
  function") is violated for this one register.

---

## 22. WHAT IS ALREADY GOOD

1. The deterministic authority pipeline (one entry point; five ordered gates).
2. Open-work-product deixis (Application-grounded, `refersToCurrent`).
3. Artifact validation, revision CAS, transactional publish with file compensation,
   explicit read-back, app-owned provenance.
4. `wasApplied()` + app-only verified confirmations + answer-centred claim checking.
5. Typed conversation history (claim corrections never replayed as model prose).
6. Communications ledger exactly-once identity + progressive, coverage-honest search.
7. Bilingual, `\p{L}`-correct deterministic classifiers (intent, capability, claims, dates).
8. Local tool subsetting and write-kind constraint (tool list gating on the EXECUTION target).
9. The `atlasCapability` probe subsystem (awareness, never authority).
10. Native pixels on demand with app-owned, bounded derivatives (v3.79.9).

## 23. WHAT EXISTS BUT IS PARTIAL

- Context engine: federated across 8 producers, no single snapshot; open-artifact context is
  Notebook-only.
- Workflow continuation: durable focus/loops/proposals exist, but no plan/analysis structure
  and pending confirmations are in-memory.
- Register read-back and persisted-content verification.
- Epistemic state: vocabulary exists but transient, 3 of 5 states reachable, artifacts carry
  no epistemic field.
- Digest/archive semantics: archive is a UI flag, not a retrieval boundary; no update-digest
  action.
- Tool-result normalization: proposals are close to `proposal_ready` but lack a status
  discriminator; success lacks `readBackVerified` as a field.

## 24. WHAT IS BRITTLE

- **Negation/interrogative handling in `classifyTurn`** (cases 6/9/13) — the highest-value
  naturalness defect.
- Project-container lifecycle exclusion (§9/§21).
- `USE_CREATED_PROJECT` most-recent fallback.
- `update_task.required:['id']`.
- `wasApplied('') === true`; per-handler raw errors that depend on wording.
- Demonstrative deixis ("this/that/those") with no app resolver.
- Icelandic durable-noun coverage gaps ("útekt") — bilingual asymmetry.
- Focus not project-scoped; working set module-global across chat surfaces.

## 25. WHAT IS DUPLICATED

- Two conversation stores (SQLite + zustand localStorage).
- Three project-memory homes (`projects.metadata.profile`, living brief, project state
  manager).
- Three decision records (decision tracker, living brief keyDecisions, the dead
  project-state counters).
- Two assistant long-term memories (Minni vs v39 open loops/aliases).
- Two brief generators (living brief vs loop `briefSummary`).
- Two image predicates (`isImageDocument` vs `isVisualSource`) that agree today by
  coincidence (documented residual).

## 26. WHAT IS GENUINELY MISSING

1. Deterministic negation/interrogation respect in `classifyTurn` (canonical path).
2. A selected/open **canonical row** referent (Task/RFI/Risk/Decision) for deixis.
3. Cross-turn structured workflow state (prior analysis + proposals as durable structure).
4. A structured error/verification field on `ToolResult` surfaced to the model.
5. `compare_revisions` as a capability; a proposal-cancel capability.
6. An archive retrieval boundary and a soft-delete/restore path.
7. An epistemic assertion field on visual/observation blocks (small).
8. Anti-drift consolidation of the five memory duplications (not a new store).

## 27. WHAT MUST NOT BE CHANGED

- The single deterministic authority pipeline and its order.
- Reference-only `wasApplied()` refusal contract ("Nothing was changed.").
- App-only verified confirmations; claim checking.
- Artifact revision CAS, immutable published revisions, transactional publish.
- App-owned image/source provenance and forbidden visual keys refusal.
- Exactly-once communications identity and the coverage-honest cursor.
- The layered, placeholder-free directive assembly and volatile-tail-last ordering.
- Local remains a strict subset of cloud and keeps every register write.
- No second executor, no second assistant, no model DB authority, no model-generated
  canonical ids, no edit→create fallback.

---

## 28. CAPABILITY SCORECARD (Phase 20)

Status is one of COMPLETE / PARTIAL / ABSENT / DUPLICATED / BRITTLE / NOT NEEDED.

| Capability | Status | Evidence | Gap | Recommended action |
|---|---|---|---|---|
| Active project awareness | COMPLETE | `resolveAtlasProjectId`; routing context | — | preserve |
| Current object awareness (open Work Product) | COMPLETE (Notebook) / ABSENT (global) | `SurfaceContext`; `agentController.ts:1784` | global chat passes no surface | Stage 1 |
| Selected evidence awareness | COMPLETE for turn | `sourceDocuments`; native pixels | not retained across turns | Stage 1 (focus) |
| Multimodal vision | COMPLETE (cloud) | `visionInput`; Rust resolver | local text-only; CAD no ingest | preserve; note limits |
| Document retrieval | COMPLETE | RAG `chunk_embeddings` | xlsx/cad not embedded | later |
| Project knowledge retrieval | COMPLETE | evidence collector | includes archived | Stage on archive |
| Conversation working memory | DUPLICATED | SQLite + localStorage stores | drift risk | Stage 7 consolidate |
| Durable memory | PARTIAL | Minni + loops + focus | no structured analysis/proposals | Stage 3 |
| Memory provenance | PARTIAL | loops/aliases yes; brief/Minni weak | living brief no manifest | Stage 7 |
| Context compaction | PARTIAL | in-memory summary; dead DB column | lost on restart | Stage 7 |
| Natural deixis (this/that/those) | BRITTLE | no demonstrative resolver | model-guessed | Stage 1 |
| Semantic tool layer | PARTIAL | high-level routing, structural payloads | block ids exposed | Stage 2 |
| Artifact create | COMPLETE | `create_artifact` + validation + read-back | — | preserve |
| Artifact update/append | COMPLETE | `edit_artifact` CAS + read-back | op vocabulary is low-level | Stage 2 |
| Structural artifact edit | COMPLETE | `editOps` + Rust validation | — | preserve |
| Task create/update | PARTIAL | `update_task.required:['id']` | schema mismatch | Stage 2 |
| RFI create/update | COMPLETE | `resolveRegisterTarget` | read-back partial | preserve |
| Risk create/update | COMPLETE | `resolveRegisterTarget` | read-back partial | preserve |
| Decision create/update | ABSENT | no dedicated tool | — | Stage 2 (light) |
| Planning | ABSENT (explicit) | classifier + in-turn loop only | no plan state | Stage 3 |
| Multi-step workflow state | ABSENT | in-memory/durable pointers only | no structure | Stage 3 |
| Approval continuation | PARTIAL | durable proposals; chat sees count | pending confirmations in-memory | Stage 3 |
| Failure replanning | PARTIAL | refusals in prose | codes not surfaced | Stage 5 |
| Executor | COMPLETE | one gate + per-domain | project-container lifecycle gap | Stage 4 |
| Verifier | PARTIAL | artifact strong; registers weak | no register re-read | Stage 4 |
| Read-back truth | PARTIAL | artifact yes; registers no | — | Stage 4 |
| Source provenance | COMPLETE | manifests, hashes, locators | recall-grounding nuance | preserve |
| Epistemic states | PARTIAL | transient 3/5 states | no artifact field | Stage 6 |
| Digest semantics | PARTIAL | new row + PROJECT_STATE | no update-in-place | later |
| Archive semantics | PARTIAL | UI flag only | still retrieved; delete destructive | Stage 1/5 |
| Provider abstraction | COMPLETE | factory + fallback + reasoning bound | — | preserve |
| Tool-result normalization | PARTIAL | prose + occasional metadata | no status/target/verified fields | Stage 5 |
| Prompt architecture | COMPLETE (layered) | `atlasPrompt` + directives | some stale comments | preserve |
| Natural-language acceptance | PARTIAL | probe shows 3 fails + 3 gaps | negation/interrogation | Stage 1 |

---

## 29. AUDIT METHOD & EVIDENCE NOTES

- Baseline gates run directly; production DB hashed before/after and unchanged.
- Runtime map, memory, context, deixis, planning, execution, verification, failure,
  provenance, epistemic, multimodal and archive findings were produced by six parallel
  read-only source audits and then spot-verified by this author against the named
  file:line locations (lifecycle gate, `checkScopeBlocksWrite`, `update_project`, `toolOutcome`,
  `update_task` schema, `history_summary`, living-brief callers, archive filters, capability
  fallback, tool counts).
- The naturalness matrix (§19) is **runtime-verified for the deterministic routers** via a
  disposable pure-function probe; live-provider wording is NOT VERIFIED.
- The native smoke harness was run against the certified binary and passed.
- No production code, test, schema or data was modified. The only file created by Stage A is
  this document and its companion target plan.

**Companion document:** `docs/ATLAS_RUNTIME_TARGET_PLAN.md` (Phases 21–22).
