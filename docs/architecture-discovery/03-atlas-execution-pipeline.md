# 03 — Atlas Execution Architecture

> The full pipeline, with source locations. PROVEN unless labelled otherwise.

Entry controller: `src/renderer/lib/agentController.ts`
Runtime decisions: `src/renderer/lib/atlasRuntime/*`
Executor: `src/renderer/lib/toolExecutor.ts`
Identity/prompt: `src/renderer/lib/atlasPrompt.ts` + `src/renderer/directives/*`

---

## 1. Entry points

| Surface | Caller | Notes |
|---|---|---|
| Global chat | `components/ai/ChatInterface.tsx` | passes `currentInput`; always mounted in `Layout.tsx` |
| Notebook chat | `components/notebook/EnhancedChatPanel.tsx` | passes the raw `query`; document/KB context is model prompt only |
| Notebook typed operation | `EnhancedChatPanel` results panel | `extract_tasks` typed operation with selected canonical project |
| Telegram | `src-tauri/src/api_server.rs` `handle_notebook_chat_completions` | local backend turn; tool calls via `renderer_bridge` |
| Operator API | `api_server.rs` `/atlas/turn` | opt-in bearer token; hands the turn to `processMessageStream` |
| Renderer tool bridge | `rendererToolBridge.ts` | Rust-originated tool execution; no mutation authority |
| Autonomous loop | `AutonomousAgent.ts` | calls the executor directly, not `processMessageStream` |
| Playbooks | `PlaybookEngine.ts` | calls the executor directly |
| JARVIS | `jarvis/engine.ts` | parent actions call the executor |
| Workflow Rules | `ruleEngine` | calls the executor with a bounded system authority |
| Catch-Up | `pages/CatchUp.tsx` | extraction + executor with 3-tool authority |

---

## 2. The main chat pipeline (Global / Notebook)

### Step 1 — Trusted message provenance

`processMessageStream` (1309) receives the composed `message` plus an optional `userMessage`. `resolveTurnAuthorityInput` (1471; module `atlasRuntime/turnAuthorityInput.ts`) separates:

- **model prompt** — documents, retrieved passages, attachments and the user's words, used only as model input;
- **authority message** — the user's actual typed turn, used for routing, references, write envelope and JARVIS start.

If no `userMessage` is supplied (legacy caller), `trusted=false`, `authorityMessage=''`, and any derived write envelope is forced to `noWrite` (`applyProvenanceToWriteEnvelope`). This prevents document text from authorising a write.

### Step 2 — Context load and conversation identity

- `getContext` loads the conversation via `ai:getConversation` and falls back to localStorage only on a **thrown** command failure. A command that succeeds with `null` (no row) does **not** read the localStorage mirror, even though that mirror is written when a save fails. See doc #10 D-01b.
- Durable identity is `conversationStorageId(conversationId, projectId)` → `conversationId::projectId` (`conversationIdentity.ts`). Portfolio and per-project conversations are separate rows.
- A context cache exists per conversation; a failed save writes a localStorage mirror.
- `useAiConversationStore` is a **display/UI mirror**, not the durable owner; SQLite `ai_conversations` is.

### Step 3 — Project scope resolution

`resolveTurnProjectScope` (1665; `atlasRuntime/turnProjectScope.ts`) resolves exactly one project in this precedence:

1. typed Notebook operation's selected project;
2. project the user's own message named (deterministic preflight);
3. route `/projects/:id`;
4. standalone register surface's open project.

A supplied-but-unverifiable higher-precedence value yields `invalid` and **does not fall through** to a portfolio scope. A named project on a different project's conversation is refused (`conversationProjectMismatchNotice`) so the transcript cannot be saved where the user is not looking.

### Step 4 — Intent, capability and authority

No model call yet; the app decides:

- `atlasRuntime/intent.ts` — turn verb (`read|write|converse`), registers, references, write kind (`create|update|delete|unknown`), document ops.
- `atlasRuntime/capability.ts` — capability (`answer_in_chat`, `review_source_material`, `create_artifact`, `edit_artifact`, `publish_artifact`, `create_canonical_records`, `update_canonical_records`, `search_project_knowledge`).
- `atlasRuntime/writeEnvelope.ts` — which register writes the turn authorises.
- `atlasRuntime/projectWriteAuthority.ts` — whether a project-scoped write is authorised by the user's own turn/open project.
- `atlasRuntime/mutationProvenance.ts` — supplied fields that must be user-stated vs model-inferred (money, dates, people, priority, status, quantities, hours).
- `atlasRuntime/entityPreflight.ts` (1821) — resolves a reference/title the user named to a real row id, as a **hint**; writes still resolve through `targetResolution.ts`.

The B2 shared write gate (`atlasRuntime/instructionWriteGate.ts`) can deny all grants/envelopes for a turn whose instruction boundary says `writesAllowed=false`; the denial is applied last so widening rules cannot undo it.

### Step 5 — Model routing

`routeTurn` (2531; `atlasRuntime/routing.ts`):

- fixed `ollama` → local; fixed `openrouter`/cloud → cloud (explicit choice wins);
- hybrid scores multi-step (2), documents (2), analysis (2), long message (1), several registers (1), threshold 2;
- if measured local first-token EMA exceeds 15 s and cloud is configured, hybrid goes cloud whatever the shape;
- below 3 samples, shape-only;
- `shouldEscalateAfterLocal` retries a stalled/empty local turn on cloud once.

The decision and reason are logged (`[Atlas] Turn routed to …`).

### Step 6 — Tool selection

`selectTools` (2644 main path; `atlasRuntime/toolSelection.ts`):

- tools are selected by register derived from `toolCatalog.toolGroupKey`;
- floor tools always included; below `MIN_TOOLS` or low confidence → full catalogue;
- register-named tools always included (starvation prevention);
- mutation tools narrowed to the register(s) the turn is about;
- write-kind constraint removes the verb family the turn provably cannot need (e.g. no `create_*` on an update turn);
- no-write/project constraints applied last;
- native schemas are sent **only on a cloud execution target**; local gets the generated markdown catalogue.

### Step 7 — Prompt assembly

`buildAssistantPrompt` (8249) → `buildAtlasChatPrompt` (`atlasPrompt.ts`) composes:

- `atlas_identity.md` (always), `atlas_standards.md`, `atlas_behaviour.md` (chat only), surface directive;
- `atlas_app.md` on cloud, or local when the message looks like app help;
- generated tool catalogue (cloud: native schemas + markdown as appropriate; local: markdown only);
- skill routing guidance from the skill registry;
- volatile tail: date, workspace snapshot, working set, assistant situation, B2 context bundle, memories, project profile, pending intents, inbox/calendar matches.

Ordering is static-first / volatile-last for KV-cache reuse. Character budgets are enforced by `promptBudget.ts`; the user's message always survives.

### Step 8 — RAG and document context

`ragService.detectRAGQuery` (Icelandic + English stems) decides automatic retrieval (2403, 3201, 6622, 6738). `ragService.query`:

- backend semantic search over `chunk_embeddings` via `knowledgebase_query`, project/KB scoped;
- local vector fallback;
- explicit `allowGlobalReference` is required for global KB access; a missing project does not imply global;
- results are injected as source context; failures are partial, not silently "no results".

Explicitly selected sources and inline document context are separate frozen channels and are not counted against the ContextBundle cap.

### Step 9 — Model call, streaming, cancellation

- Cloud: `getCloudServiceWithFallback()`; consent checked before dispatch (`authorizeCloudDispatch`), including fallback recipients.
- Local: `ollamaService.executeChatMessages` / `executeChatRequest`; 600 s renderer bound; Rust 660 s backstop.
- Streaming: `for await` consumes yielded deltas; `atlasRuntime/actionFence.ts` withholds partial hidden ```action fences; `assistantFinalContent.ts` filters the final visible answer.
- Stop: `ai_stream_cancel` terminates the provider stream; the surface settles; the next request can dispatch in the same process.
- Empty answers are errors for every tier unless the turn was answered purely by native tool calls; the reason is shown and logged.

### Step 10 — Tool execution and the follow-up loop

Tool calls are parsed (native first, then textual). Each call reaches `toolExecutor.execute()` with an `ExecutionContext` carrying the turn's project, authority, grants, policy, conversation id and origin.

The executor's guard order (`toolExecutor.ts:4192-4780`):

1. project mutation block (`blockMutationForProjectId`, lifecycle re-read);
2. cancellation;
3. cloud-egress project scope / cross-project text check;
4. human approval (`requiresHumanApprovalForOrigin`), one-shot grant consumption;
5. scope/turn-mutation/sandbox gates;
6. handler;
7. result normalization; `wasApplied()`.

The follow-up loop (PHASE 3, 4835) is triggered by:

- `list_*` / staged reads;
- structured insufficiency (`metadata.insufficientEvidence`);
- evidence-returning reads (`search_communications`, `list_open_loops`, `fetch_inbox`, `check_calendar`, `review_communications`, `list_communications`, `read_communication`, `read_meeting_minutes`, `read_artifact`, `read_attachment`).

It uses the **same turn model** and the **same final system prompt/tool set** as the first leg, so narrowing and write-kind constraints apply. It is bounded by iteration count and a 90 s budget. A follow-up that performs a write records `wasApplied()` into the turn's applied set.

Cloud consent is re-checked for the follow-up as a new provider request, with the expanded messages.

### Step 11 — Claim verification and confirmation

`checkTurnClaim` (5501; `atlasRuntime/claimCheck.ts`) inspects the answer when the user asked for a change:

- `fabricated` — completed-change claim, no applied write;
- `announcedOnly` — immediate intent (“I will now…”) that never ran;
- `unattempted` — write turn, no write tool attempted, answer silent about it.

A repair is prepended to the answer, ends with the `wasApplied()` contract sentence, and is persisted as a `claim_correction` typed history entry (visible, excluded from model history).

Verified confirmations come only from the tool result (`metadata.verifiedConfirmations`) and render with `data-verified`.

### Step 12 — Persistence and UI update

- `updateContext` appends the user/assistant messages, then `compressOldHistory` (7135) if over the threshold, then `saveContext` (7138).
- `saveContext` stamps message ids, bounds the durable row through `trimConversationMessages`, writes `ai:saveConversation`, and sweeps retention.
- Tool handlers emit `DATA_CHANGED_EVENT` (`emitDataChanged`) for register changes; pages subscribe and reload.
- Working-set ids are recorded from `list_*` and injected into the next turn's tail; cleared on conversation identity change.
- Activity/proposals/artifacts persist in their own durable stores.

---

## 3. Authorization model (exact boundaries)

| Boundary | File | Enforces |
|---|---|---|
| Instruction/authority provenance | `atlasRuntime/turnAuthorityInput.ts` | document text is not instruction |
| Instruction boundary → write gate | `atlasRuntime/instructionBoundary.ts`, `instructionWriteGate.ts` | pasted/quoted content cannot authorise writes |
| Turn write envelope | `atlasRuntime/writeEnvelope.ts` | which registers/kinds a turn may write |
| Project write authority | `atlasRuntime/projectWriteAuthority.ts` | project identity ≠ authority to choose a write target |
| Mutation provenance | `atlasRuntime/mutationProvenance.ts` | model-inferred canonical values dropped |
| Scope/turn policy | `atlasRuntime/turnPolicy.ts`, `turnProjectScope.ts` | ambiguous/unresolved project vetoes writes |
| Sandbox | `atlasRuntime/sandbox.ts` (via executor) | tool availability by mode |
| Lifecycle | `projectAuthority.ts` | Frozen/Closed/unknown projects refuse writes |
| Human approval | `humanApproval.ts` | deletes, filesystem writes, publish, real sync; Playbook every write |
| Target resolution | `targetResolution.ts`, `resolveRegisterTarget` | exactly one row or refuse |
| Mutation truth | `toolOutcome.ts` | `wasApplied()` |
| Claim honesty | `atlasRuntime/claimCheck.ts` | no claim without applied write |

**PROVEN.** The strongest structural point: all of these are consulted in the **executor**, below the model, not merely described in prompts.

---

## 4. Cloud consent and outbound data protection

**PROVEN.**

- `cloudConsent.ts` builds a `CloudDispatchRequest` bound to provider, model, conversation, project, surface, content fingerprint and prepared payload digest.
- `authorizeCloudDispatch` returns a grant or a refusal. One-request grants are exact; only an explicit conversation grant (30 min) is broad.
- Missing, mismatched, expired, revoked, headless or project-unverifiable → fail closed; the notice says nothing was sent.
- `cloudDestination.ts` enumerates recipients and endpoint identity; `getCloudServiceWithFallback({allowedRecipients})` cannot silently add a provider.
- `enforceCloudEgressScope` in `toolExecutor.ts` checks tool results for cross-project content before a follow-up cloud request.
- History compression is a provider request and requires a conversation-scoped grant; otherwise it compresses locally and logs why.
- Communications analysis requires a live authorization for each bounded call; Local mode leaves the queue unanalysed rather than calling cloud silently.

**Not covered here:** provider-side retention or logging. NOT VERIFIED.

---

## 5. Conversation history and summarization

**PROVEN, with a defect.**

- `maxHistoryTurns` / `compressionThreshold` / `keepRecentMessages` come from the mode policy (`models.ts` + `getModePolicy`).
- Local mode: sliding window only; no generative summary.
- Cloud mode: a model summary is built (cloud only with a conversation grant, otherwise local), the older history is sliced off, and `context.historySummary` is set.
- **Defect:** `saveContext` passes `historySummary` to `ai:saveConversation`, but Rust `conversation_save` (`commands/knowledge.rs:1746`) inserts only `id, project_id, title, messages, created_at, updated_at`; `conversation_load` (1774) selects the same columns and never returns `historySummary`. The `history_summary` column exists but has no production writer/reader. The B2 test (`b2ProjectHistory.test.ts`) supplies the summary in its mock, so the suite passes while production loses it. See doc #10 D-01.

Consequence: after a restart, the rolling summary is gone **and** the older messages were already removed from the persisted history. Long conversations lose pre-window context permanently. This affects AI continuity, not canonical project records.

---

## 6. Project and conversation identity

| Identity | Owner | Rule |
|---|---|---|
| Project id | Rust `projects.id`; resolved by `resolveProjectReferenceStrict` / preflight | app-resolved, never model-chosen for writes |
| Turn project scope | `turnProjectScope.ts` | precedence operation → named → route → surface; invalid fails closed |
| Conversation row | `conversationIdentity.ts` + `conversationStorageId` | `conversationId::projectId` |
| Working set | `workingSet.ts` | scoped to conversation + project; cleared on change |
| Surface context | `useAtlasContextStore` | session-only, project-filtered at read, cleared at close/unmount |
| JARVIS run | `app_state` document | untrusted on load; reconciled against plan/project |

---

## 7. Vision and document inputs

- Pasted/attached chat images → `visionInput.ts`; cloud vision when the provider is cloud (Gemini/OpenRouter accept images natively), local Ollama vision otherwise. Consent is per-request with the vision recipient; a fallback must be an authorised recipient.
- Image descriptions are **model prompt**, never authority; a description containing a fake command cannot start JARVIS or authorise a write (Global Atlas provenance test).
- Notebook upload → Rust `ingest_worker`; placeholder row → extraction → `sync_document_content` writes the real text back for images/OCR'd PDFs.
- XLSX: all sheets read, rich-text runs joined, inline strings read, real columns preserved; `ingest_worker` has no xlsx job type, so spreadsheets are keyword-searchable but not semantically chunked (documented limitation).

---

## 8. Background execution and recovery

| Mechanism | Recovery behaviour |
|---|---|
| Autonomous loop | interval 35 min–3 h by urgency; 90 s self-trigger cooldown; pause reason (`manual`/`automatic`); cancellation token; skip unmanageable projects; durable goals/intents |
| Inbox watcher | polls Outlook (opt-in, default OFF); seen by EntryID; queues a reactive trigger |
| Calendar watcher | forward window; dedupe by `events.outlook_entry_id`; Private/Confidential filtered in the script |
| Communications sync | cursor is a coverage boundary; only `complete` advances; durable catch-up state; exactly-once on `(provider, external_id)` |
| JARVIS | checkpoints in `app_state`; restore validates plan/phases/attestations; unverified runs withheld; pause/resume attempt ledger; cancel removes pending approvals |
| Playbooks | quarantine denies automatic start; manual runs pause on a bound card; restart discards pre-boot cards |
| Chat | Stop cancels the stream; a late save after Clear is refused by generation/epoch |

---

## 9. Pipeline limits and contradictions

1. **History summary not durable** (D-01).
2. **Telegram writes fail closed** because the bridge supplies no mutation authority. Chat generation works and now has a Rust claim verifier. This is a functional limitation, not a safety hole.
3. **Local 4B capability**: tool selection remains weak; the safe failure mode is nothing, not corruption. Do not treat local as equivalent to cloud for multi-step work.
4. **The autonomous loop may only propose a JARVIS run** — `proposeJarvisWorkflow()` currently has no production caller, so the proactive→JARVIS trigger is not connected.
5. **A failed read must not look empty**: the pipeline carries explicit partial/unknown states in project overview, communications search and RAG. Where a page bypasses those (older loaders), the page-level risk remains (doc #10).
