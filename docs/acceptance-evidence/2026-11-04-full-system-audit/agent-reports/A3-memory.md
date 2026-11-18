# A3 — Memory, conversation and context (read-only source audit)

**Agent:** A3 · **Method:** source inspection at frozen HEAD. No build/native run.
**Lead-Architect spot-check:** A3-F2 (shared focus key) re-read and confirmed in
`toolExecutor.ts:11895-11915` plus `conversationIdentity.ts` (`MAIN_CHAT_CONVERSATION_ID
= 'default-main-chat'`).

## What actually exists

| Mechanism | Location | Verdict |
|---|---|---|
| Conversation persistence | `ai_conversations` (`database.rs:1033`); save/load/list/delete `knowledge.rs:1744-1839`; storage id `conversationId::projectId` (`conversationIdentity.ts:21`) | IMPLEMENTED, USED |
| Durable retention sweep | `AUTOMATIC_DURABLE_CONVERSATION_SWEEP_ENABLED=false` (`conversationRetentionSweep.ts:150`) | IMPLEMENTED, DISABLED (documented correction real) |
| Working set | `workingSet.ts`; clear on conversation/project change `agentController.ts:7507-7518` | IMPLEMENTED; production render via ContextBundle, not `renderWorkingSet` |
| ContextBundle | `context/{live,liveGather,assemble,scope,profiles,budget}.ts`; produced `agentController.ts:9117-9143` | IMPLEMENTED, USED |
| `buildAssistantContext` (20 s cache) | `assistant/contextEngine.ts:198,302` | IMPLEMENTED but **UNUSED** in production (tests only) |
| Working memory (focus) | `assistant/workingMemory.ts`, `app_state assistant_focus_v1:<conversationId>`, TTL 12 h | IMPLEMENTED, USED |
| Open loops | `assistant_open_loops`, v39 (`database.rs:2876`) | IMPLEMENTED, USED |
| Durable assertions | `project_memory_assertions`, v41 (`database.rs:3057`) | IMPLEMENTED, USED |
| Legacy Minni | `atlas_memory`, read-only | IMPLEMENTED, legacy |
| State grounding | `atlasRuntime/stateQuestion.ts` + `assistant/stateEvidence.ts` | IMPLEMENTED, USED |
| Rolling history summary | read at `agentController.ts:7546`; no producer; Rust column dead | **DEAD** |

No semantic/vector conversation memory exists. Memory is relational references +
provenance.

## Findings

| ID | Severity | Status | Summary | Key evidence |
|---|---|---|---|---|
| A3-F1 | P2 | VERIFIED (static) | Portfolio (no-project) turns silently lose the canonical snapshot and situation block: producers emit `projectId:null` without `scope:'global'`, so `validateCandidates` rejects them as `missing_project_id`. | `context/live.ts:207-211,527-552`, `liveGather.ts:172-183` |
| A3-F2 | P2 | **VERIFIED (static, Lead spot-check)** | Focus is keyed by the base conversation id (one shared main-chat id across projects). The `search_communications` date shortcut returns `focus.communicationId` with **no project check**, so another project's message can be read into the current project conversation. Writes still re-resolve. | `workingMemory.ts:42,88-90`, `toolExecutor.ts:11895-11915`, `conversationIdentity.ts:6` |
| A3-F3 | P2 | VERIFIED (static) | The rolling summary is dead but documented as active; long chats silently forget beyond the window (local `maxHistoryTurns` = 2). | `agentController.ts:7546,7887-7906`, `knowledge.rs:1744-1800` |
| A3-F4 | P2 | VERIFIED (static) | `promote_memory` defaults `sourceId` to the base `sessionId`, while the durable row is `<id>::<projectId>`; in a project chat it fails closed with `source_unresolved`. | `toolExecutor.ts:12251-12263`, `assertions/repository.ts:97-109` |
| A3-F5 | P3 | VERIFIED (static) | `list_open_loops` / `list_reminders` with no project read the whole portfolio (contrast `list_memories` refusing "Which project?"). Reads only. | `toolExecutor.ts:12021-12040,12533-12539` |
| A3-F6 | P3 | VERIFIED (static) | Local `_getMinimalContext` snapshot is portfolio-wide but stamped with the active project; project B names/titles enter project A's local prompt. Writes still resolve. | `agentController.ts:8566-8676`, `liveGather.ts:248` |
| A3-F7 | P3 | VERIFIED (static) | Durable-memory reads swallow failures into `[]`/omission, so a failed read is indistinguishable from "no memories". Bounded because it is not rendered as a "none" claim. | `assertions/repository.ts:250-258`, `liveGather.ts:278-307` |
| A3-F8 | P3 | VERIFIED (static) | The 30 s snapshot cache can present pre-write state as current for up to 30 s; cleared only on provider/mode change. | `agentController.ts:8368-8397,8551` |

## Documentation claims checked

Retention correction is real; working-memory TTL 12 h exists; open loops v39
correct; `buildAssistantContext`/`assistantSituation` caches are bypassed in
production; `WORKING_SET_CAP` is legacy-path only; `claim_correction` is
excluded from model history (`historySemantics.ts:52-101`); per-project durable
transcripts and working-set clearing on project switch are correct.

## Not verified (needs execution)

Runtime reproduction of F1/F2/F4; native payloads; whether any surface passes a
project-scoped conversation id; trigger points of `clearContextSnapshotCache`;
live `promote_memory` behaviour; suites not run by this agent.

## Classification

Implemented+used: durable transcripts, per-project storage ids, working set,
ContextBundle, focus, open loops, assertions, state grounding, claim-correction
exclusion, Minni read-only.
Implemented+disabled: automatic retention sweep.
Implemented+unused: `buildAssistantContext`, `buildAtlasSituation`,
`renderWorkingSet(CAP)`, `historySummary`.
Not implemented: rolling summary, semantic/vector memory, autonomous assertion
writer (by design).
