---
paths:
  - "src/renderer/lib/toolExecutor.ts"
  - "src/renderer/lib/targetResolution.ts"
  - "src/renderer/lib/toolOutcome.ts"
  - "src/renderer/lib/workingSet.ts"
  - "src/renderer/lib/writePredicate.ts"
  - "src/renderer/lib/taskBatch.ts"
  - "src/renderer/lib/humanApproval.ts"
  - "src/renderer/lib/meetingMinutesEdit.ts"
  - "src/renderer/lib/meetingMinutesTaskExtraction.ts"
  - "src/renderer/lib/atlasRuntime/instructionWriteGate.ts"
  - "src/renderer/lib/atlasRuntime/proposalIntake.ts"
  - "src/renderer/lib/atlasRuntime/ownerProvenance.ts"
  - "src/renderer/lib/atlasRuntime/writeBasis.ts"
  - "src/renderer/lib/atlasRuntime/writeEnvelope.ts"
  - "src/renderer/lib/atlasRuntime/mutationAuthority.ts"
  - "src/renderer/lib/atlasRuntime/chatAuthority.ts"
  - "src/renderer/lib/atlasRuntime/taskBatchRequest.ts"
  - "src/renderer/lib/atlasRuntime/taskRequestedFields.ts"
  - "src/renderer/lib/atlasRuntime/proposalApplyAuthority.ts"
  - "src/renderer/lib/atlasRuntime/workflowContinuity.ts"
  - "src/renderer/lib/atlasRuntime/continuityTurn.ts"
  - "src/renderer/lib/jarvis/plan.ts"
  - "src/renderer/components/ai/ApprovalCard.tsx"
  - "src-tauri/src/commands/entities.rs"
---

# Write authority: target resolution, write gates, envelopes, proposals, batch planning, owner provenance, high-impact approval

Path-scoped rules. Claude Code loads this automatically for matching files; other agents: AGENTS.md lists this file, read it before changing this area. The incident history behind each rule is in docs/history/agent-instructions-2026-11-17/ (search the section title in the origin tag).

## Key files

| File | Purpose |
|---|---|
| `lib/targetResolution.ts` | `resolveWriteTarget()` (`resolved \| ambiguous \| not-found`), `pickUpdateReference()`, `MAX_LISTED`. Pure, no IPC |
| `lib/toolExecutor.ts` | All tool handlers; `resolveRegisterTarget()` for register writes |
| `lib/toolOutcome.ts` | `wasApplied()`: did the tool change anything? Check before composing any confirmation |
| `lib/workingSet.ts` | Ids from this conversation's `list_*` calls, injected into the live-context tail |
| `lib/writePredicate.ts` | The ONE write predicate |
| `lib/atlasRuntime/writeEnvelope.ts` | Turn write envelope (hint path `lib/writeEnvelope.ts` does not exist) |
| `lib/atlasRuntime/instructionWriteGate.ts` | Shared instruction/content-boundary write decision |
| `lib/atlasRuntime/writeBasis.ts` | Register choice by earliest canonical noun |
| `lib/atlasRuntime/proposalIntake.ts` | Provider-independent `atlas-plan-json` block |
| `lib/atlasRuntime/ownerProvenance.ts` | `explicit`/`suggested`/`unassigned` owner classes |
| `lib/atlasRuntime/taskRequestedFields.ts` | Did the user explicitly name an owner or due date? Used by `create_task` |
| `lib/humanApproval.ts`, `components/ai/ApprovalCard.tsx` | ONE approval policy and ONE bound, one-shot card (edit-before-approve is retired) |
| `lib/meetingMinutesEdit.ts` | Deterministic `update_meeting_minutes` patching |
| `src-tauri/src/commands/entities.rs` | `task_create_batch`, `task_update`, `insert_task_row` |

(Paths relative to `src/renderer/` unless prefixed `src-tauri/`.)

## Rules

### Target resolution (never guess the row)

- Resolve every `update_*` target through `resolveWriteTarget()`; it never picks a "most recently updated" fallback. A non-UUID in `id` is treated as a name. (§ Writes must resolve positively)
- `title` is a rename, not a selector: `pickUpdateReference()` prefers `id`, then `targetName`, then `title` and flags the title case so the caller deletes `title` from the payload. Scope by project when `projectId`/`_projectName` is present. (§ Writes must resolve positively)
- Register updates (`update_rfi`, `update_change_order`, `update_risk`, `update_submittal`, `update_transmittal`, `update_bidder`, `update_interface`) resolve via `resolveRegisterTarget()` in `toolExecutor.ts` using the composite `registerLabel()` "REF — Title" and the substring tier: exactly one row or refuse with candidates; an exact match beats a superset. (§ Writes must resolve positively)
- Every refusal in `targetResolution.ts` ends with "Nothing was changed." (`wasApplied()` reads it). `MAX_LISTED` is 25; a truncated list says how to get the rest and "Do NOT guess an id"; `describe()` prints the full candidate list at most once per 30 s per identical set. (§ Writes must resolve positively)
- Confirmations read back the written row (`result.title`, `result.dueDate`), never the request; dates via `formatTimestampAsDate()`. Check `wasApplied()` before composing any confirmation: refusing writes return `metadata: { notApplied: true }`; `wasApplied()` also honours `Error:`/"Nothing was changed." text and treats unknown shapes as applied. `agentController.buildNaturalConfirmation` and the autonomous log (`executionLayer.isErrorContent` delegates to `wasApplied()`) share this predicate. (§ Writes must resolve positively)
- A snapshot or tool output naming a changeable row carries its id: `getContextSnapshot()`/`_getMinimalContext()` list ids for all projects in cloud mode, only the focused project in local mode. A read tool must return the field the question is about: `list_tasks` states due dates, flags `OVERDUE` against today, says `no due date`, anchors on today's date. (§ Writes must resolve positively)
- Ids survive to the next turn: every `list_*` handler calls `recordListing()`; ids render in the `# Live context` tail (`AtlasLiveContext.workingSet`) capped by `WORKING_SET_CAP` (local 12, cloud 60), cleared when the conversation id changes. A recall aid, not an authority; writes still resolve via `targetResolution.ts`. (§ Writes must resolve positively)
- Batch intent gets a batch tool: `update_tasks` resolves all rows against one snapshot, writes matches, refuses the rest by name, returns `notApplied` when nothing matched. (§ Writes must resolve positively)
- Guards: `targetResolution`, `updateTaskTargeting`, `registerTargeting`, `confirmationHonesty`, `batchTaskUpdate`, `workingSet`, `listTasksGrounding` (`*.test.ts`). (§ Writes must resolve positively)

### One write predicate, fail-closed authority

- ONE predicate: `writePredicate.isWriteOperationName` (`claimCheck.isWriteTool` delegates). State-changing tools without a write prefix go in `PREFIXLESS_WRITES`: `analyze_and_create_tasks`, `watch_for_event`, `schedule_reminder`, `undo_last`, `undo_operation`, `autonomous_*` goal tools. `upsert_` is a WRITE everywhere (`writePredicate`, `mutationOperationOf`). Guard: `sandboxEnforcement.test.ts` fails on any gated tool that is neither a write nor a named read. (§ One write predicate; § 3.79.30 Phase 1b)
- `analyze_and_create_tasks`, `create_mission`, `watch_for_event` also check lifecycle on the RESOLVED project in their own handlers (the central gate covers register-named tools only). (§ One write predicate)
- `blockMutationForProjectId` fails closed: a FAILED project read refuses with a retryable reason. An expiry on an unrecognised lifecycle says so (`lifecycleExpiryReason`). (§ One write predicate)
- The governing lifecycle is the VERIFIED TARGET project: a frozen project on screen never denies a different, explicitly named active project, and a model-supplied id with no user authority is still refused. `update_project`/`update_project_profile` earn a bounded UPDATE-only `project` grant; `mutationAuthority` checks the container target for both origins before reserving a grant, and a non-UUID id is treated as a project name. (§ N-01 project lifecycle write authority)

### Instruction/content boundary (shared write gate)

- `atlasRuntime/instructionWriteGate.ts` is the ONE decision: open only for a non-empty instruction with `reliable === true` AND `writesAllowed === true`. The controller computes it once per turn and applies `gateWriteGrants`, `gateWriteEnvelope` (LAST, so no widening rule undoes it) and `gateTurnMutationPolicy`. Never build grants, envelope or turn policy from `boundary.instruction` directly. (§ Shared write-authority boundary)
- Direct CRUD, confirmation, continuity `apply`, autopilot enable/disable, document-turn authority and legacy `processRequest` all consult it; `deriveTurnWriteAuthority` re-runs the boundary so sub-paths fail closed alone. A denied turn is never stored as a scope a later bare confirmation could inherit. (§ Shared write-authority boundary)
- `buildJarvisPlan` requires `writesAuthorized === true` (omission plans no action); `JarvisEngine.start` applies the same rule; fixtures emulating the engine pass it explicitly. (§ Shared write-authority boundary)
- `useJarvisStore.restoreError` + `JarvisWorkflowPanel` say saved history could not be verified: no false completed status, no raw error/path, no implication anything was undone; unverified runs are withheld, never replayed. Evidence: `docs/ATLAS_SHARED_WRITE_AUTHORITY_BOUNDARY.md`. (§ Shared write-authority boundary)

### Grants, register choice, capability routing

- Pick the register for a write grant by the EARLIEST canonical noun the user wrote (`earliestRegisterOf`, `atlasRuntime/writeBasis.ts`), not `intent.registers` order. Guard: `workdayTaskCreateAuthority.test.ts`. (§ real JARVIS workday)
- `list_reminders` states commitment kind, Mission status/objective/canonical target, watch trigger + bound entity + action, proactive-monitoring state (read-only). Guard: `workdayCommitmentsReadTool.test.ts`. (§ real JARVIS workday)
- An advertised chat tool needs a chat authority grant or the executor refuses with `NO_MATCHING_GRANT`. `save_cost_estimate_to_notebook` has a bounded single-use grant bound to the app-resolved estimate id/project, the single-record allowlist and a title-only cost-estimate preflight. Guard: `costEstimateNotebookAuthority.test.ts`. (§ Real DeepSeek project-manager acceptance)
- `framkvæma` ("framkvæmdu það ekki") is a blanket no-change verb that sets `noWrite`. Guard: `untrustedDocumentWriteProhibition.test.ts`. (§ Real DeepSeek project-manager acceptance)
- Icelandic task plans ("verkefnaáætlun", "verkþáttum") are decided by shared `TASK_PLAN_PATTERNS` (`atlasRuntime/intent.ts`); an explicit LEAD task plan overrides artifact suppression; a multi-part project-creation request stays a project workflow (lead-only rule keeps `create_project` authorised). Guards: `atlasCapability.test.ts`, `projectCreationAuthorityAdversarial.test.ts`. (§ live DeepSeek Atlas project acceptance)
- A decision is a project NOTE (`create_note`); no decision register or tool. Prompts and tool descriptions say a note IS the record and forbid a formal-approval claim; `list_notes`/`search_notes` return a project-scoped excerpt. An empty-loop output says it is not an all-clear. (§ live DeepSeek Atlas project acceptance)

### Proposals, continuity, structured plans

- `decideContinuityTurn`: an apply and a show each require a proposal cue (a bare "Búðu þau til." still applies); a generic write verb or the generic "list" cue must never hijack an unrelated request. A NEW proposal request is never answered with an older/exhausted set; "two-task plan" is recognised. Guard: `workflowContinuity.test.ts`. (§ live DeepSeek Atlas project acceptance; § Real DeepSeek project-manager acceptance; § structured task planning)
- A plan turn that only grounds (`search_knowledge_base`) still enters the follow-up loop for an outstanding proposal and restates the obligation. The forced follow-up offers ONLY the `propose_canonical_records` schema (`toolsForProposalFollowUp`; `required` is safe only because of that narrowing), disables reasoning for that ONE request and uses `tool_choice: 'required'` (a NAMED `tool_choice` gave HTTP 400 in DeepSeek thinking mode), within the 3-iteration/90 s budget. Prose is never accepted as a plan: say the plan was NOT produced, write nothing. Guards: `proposalFollowUpObligation`, `atlasRuntime` (`*.test.ts`). (§ Real DeepSeek project-manager acceptance; § structured task planning)
- Second route into the SAME `propose_canonical_records` handler: `proposalIntake.ts` accepts exactly ONE `atlas-plan-json` fenced block that is the WHOLE reply, only for the task-plan capability. Refuse prose, quoted document, fenced Markdown example, echoed template, unknown field, tool/command name, id, project id, bad date, empty plan. Alongside that one tool the follow-up also accepts the structured fence contract (a native call wins); ONE bounded corrective request, then "plan NOT produced", zero writes. Never add a second planner, store, executor or approval path. (§ structured task planning)
- `structuredPlanProviderCompatibility.test.ts` pins the forced follow-up body: DeepSeek Direct `tool_choice: 'required'`, `thinking: disabled`, 2,400 visible tokens, no reasoning reserve; OpenRouter same forced choice, no `reasoning` field when disabled; Gemini Direct and Explicit Local textual (same fence parser, no cloud reroute). Native tool calls, textual action blocks and one `atlas-plan-json` block must converge on the same handler. (§ owner provenance and provider compatibility)
- `bindProposalDependencies` binds `dependsOn` to canonical proposal item ids ONCE against the full reviewed plan; `planProposalTaskApply` resolves a subset approval to a sibling in this batch, an EXISTING created id, or blocks the dependent truthfully; a legacy raw-token plan resolves lazily against the full plan. Guard: `structuredPlanIntake.test.ts`. (§ structured task planning)
- `task_create`/`task_update`/batch persist `dependencies` and `tags` and validate each dependency (exists, same project, not self) at the persistence boundary; `insert_task_row` must not hard-code `"[]"`. Batch accepts same-project existing ids and batch-local `dependencyIndexes` resolved in the same `BEGIN IMMEDIATE` transaction; cycles, self, missing and cross-project references refuse the whole batch; the review card shows dependencies before approval. (§ Real DeepSeek project-manager acceptance; § structured task planning)

### Batch task planning

- Explicit named batch: `create_tasks` when the user names the tasks in THIS message (numbered/bulleted list, or at least two title-shaped quoted spans with a multi-task cue). One bounded `batch` grant: `maxItems` = concrete items (`TASK_BATCH_LIMIT` 25), project-bound, consumed once; `create_task` is NOT offered that turn. Every title, owner and date must appear in the user's message (a paraphrase is refused). Impossible date, unknown priority/status, owner matching more than one contact, or in-batch duplicate refuses that item; over the cap or a quoted injection refuses the WHOLE call. (§ bounded batch task planning)
- Generated plan: "review these requirements and prepare a project task plan" routes to `propose_canonical_records` (register `task`), shows title/project/owner/due date/priority/evidence/warning flags, writes NOTHING. "Create them" / "create the first two" / "Já, búðu þau til." applies exactly the app-resolved set: the controller mints a batch grant bound to `setId` + `itemIds`, payloads come from the app-recorded plan, the model cannot widen or re-aim it. "Hætta við tillöguna" creates zero. A stated count with no concrete items becomes a plan. (§ bounded batch task planning)
- `task_create_batch` (`entities.rs`) is one `BEGIN IMMEDIATE` transaction: project exists and is Active/not finished, every date strict, then all rows. Content-stable `batchId` in task metadata makes retry/restart return rows already created. Escape LIKE metacharacters in the id; refuse a reused id whose titles do not match; order returned rows by the batch's own index; one operation-log row per task with delete-undo. Guards: `commands::entities::task_create_batch_tests`, `taskBatchPlanning.test.ts`. (§ bounded batch task planning)
- Partial success: validate every request first; atomic over the ACCEPTED subset; blocked/ambiguous items are named, never silently dropped; `already_exists` is skipped, never duplicated. Summary and `metadata.taskBatch` report `createdCount`, `existingCount`, `blockedCount` from the database; nothing is reported applied when zero rows were created. A changed field is a new batch. (§ bounded batch task planning)
- The approval turn is durable: `resume`/`clear`/`dismiss`/`revise`/`show`/`apply` use the same `updateContext` path as a model turn; "Create them." and the verified result are stored once in `ai_conversations`; a replayed approval creates zero tasks. Batches change no authority: cloud consent (incl. project egress scope) is separate; Frozen/Closed refuses; another project's set cannot be applied; the unattended loop has no batch tool; `publish_artifact` and destructive-tool approvals are untouched. (§ bounded batch task planning)

### Task owner provenance

- Canonical owner is free-text `tasks.assignee` (no owner FK, no personnel table). `ownerProvenance.ts` classifies reviewed-plan owners: `explicit` (user named them in the RELIABLE instruction half, in the clause for THIS task), `suggested` (model proposed; approval confirms; "owner X (suggested — confirm)"), `unassigned` ("owner not specified", never filled from contacts). (§ owner provenance)
- Contact membership is a FACT, never promoted to responsibility. A name elsewhere in the message is not an assignment; a model-paraphrased title stays `suggested`. Exclude pasted/quoted material with `splitInstructionAndContent`. (§ owner provenance)
- Clear every model-supplied provenance key before the app recomputes it. Ambiguity is the SAME `ambiguousOwner` decision the write gate enforces. A failed contact read says so; a different person named by the user is a conflict; a plural/every-task owner demand is highlighted; a missing owner is never invented nor blocked by default. Apply persists ONLY the reviewed `assignee`; provenance fields are display metadata stripped before the batch. Name matching never strips accents. (§ owner provenance)

### High-impact human approval

- `humanApproval.ts` is the ONE policy: mutation authority asks "did the request authorise this?", the approval gate "did a PERSON confirm this specific act?" Gated by name: every `delete_*`, `folder_delete`, `folder_write_file`, `folder_create_directory`, `publish_artifact`, and `sync_calendar` ONLY when `preview: false` (never gate previews). (§ 3.79.30 Phase 0)
- The gate lives in the ONE executor after sandbox/scope/lifecycle checks and before the handler, for MODEL-originated calls (`chat`, `autonomous`); deterministic app paths are not "Atlas proposing". Chat, follow-up loop and Telegram inherit it. (§ 3.79.30 Phase 0)
- Resolve the target BEFORE asking: deletes via `resolveDeleteTargetForConfirmation`, publications via the same artifact resolution; an unresolvable target REFUSES; lifecycle first (frozen project refused with its own reason). `entityPreflight` title-resolves notes on a DELETE turn only (`TITLE_ONLY_DELETE_SOURCES`) and tasks on DELETE and UPDATE turns (`TITLE_ONLY_UPDATE_SOURCES`, task updates only; grants per `atlas-runtime.md`); update handlers still resolve through `resolveWriteTarget`. (§ 3.79.30 Phase 0)
- The request is one durable `agent_approvals` row rendered by the ONE `ApprovalCard` (chat and dashboard), naming record and consequence, NOT editable. `agent_approval_save` takes `approval: AgentApprovalInput`, never a flat object, and its rejection is never swallowed. (§ 3.79.30 Phase 0)
- Approval is bound to tool + canonical arguments, one-shot, non-forgeable (`createHumanApprovalGrant` uses a private WeakSet). `executeApprovedAction` refuses a missing approval, different tool, changed arguments, replay; the executor consumes the grant atomically before any handler; a failed execution does not burn it, an applied one stays claimed. Do not reintroduce a chat "say yes" delete proposal. (§ 3.79.30 Phase 0)
- Work Product deletion and project lifecycle controls stay UI-only; add no destructive tool to `AUTONOMOUS_TOOL_WHITELIST`. Guards: `atlasMasterPhase01.test.ts`; native `.e2e-tauri/atlas-master-acceptance.mjs` (pending approval survives restart without executing). (§ 3.79.30 Phase 0 / Guards)

### update_meeting_minutes and coordination readiness

- Rust replaces the whole `data` blob, so never pass it a model-built document: `meetingMinutesEdit.ts` resolves ONE record (id, or exact title + date when titles repeat; ambiguous/unknown refused with candidates, never "the latest"), patches ONLY supplied fields (header fields, existing items by one of `id`/`itemNo`/1-based `index`, appended items, legacy `decisions`/`actionItems`), keeps unknown keys, never invents date/owner/text, reports a no-op as a no-op. No `delete_meeting_minutes`, deliberately. (§ 3.79.30 Phase 1a)
- Refuse stale writes twice: optional `baseUpdatedAt` and a re-read right before writing; read back and require every changed path to match, else `notApplied` "unconfirmed". 4+ changes or a long rewritten body returns a before/after PREVIEW, nothing written; only a repeat with `confirmSubstantial: true` applies. (§ 3.79.30 Phase 1a)
- Single-record chat tool: the app resolves the minutes row by title before inference and issues a grant bound to the row by id AND the title the user typed. The capability router must not send "Breyttu fundargerðinni …" down the artifact path: a canonical register's noun is not a work product. (§ 3.79.30 Phase 1a)
- `list_coordination_readiness` is read-only and says when a result is a genuine empty list. `upsert_coordination_readiness` records ONE self-report per gate and day: merge with the same-day row (Rust DO UPDATE blanks omitted fields); validate status against `READINESS_STATUSES`; percent 0-100; refuse another project's gate, a frozen project, an identical repeat (no-op); support `baseUpdatedAt`; report success only when the read-back matches every field. The chat grant covers an explicit readiness write on a trusted project, restricted to the readiness field set. (§ 3.79.30 Phase 1b)
- Meeting-minutes task extraction (`meetingMinutesTaskExtraction.ts`): the parser rejects only an IDENTICAL entry (same quote AND same title); the service admits one proposal per distinct canonical quote offset; a partial unique index on `(source_meeting_id, supersede_key)` over pending/approved rows refuses two rows for the same evidence — a quote reused for a different action is `evidence_reused`, the same action twice is `duplicate_action`. A different quote for the same action is a different identity by design; an ambiguous owner is stored as a literal compound assignee. (§ ONE ATLAS cloud-first closeout, P-10)

## Known limitations

- No verified "source-supported" owner class (no structured responsibility record; contact membership is not proof): a non-explicit owner is a suggestion the user confirms. (§ owner provenance)
- The instruction boundary is a deterministic heuristic, not proof of operator intent; only its refusal is binding. (§ Shared write-authority boundary)
- The model is not pinned to Icelandic for non-Stage-B turns; duplicate-request wording is model-variable (the executor refuses either way). Local 4B batch-task quality is unmeasured; live plan/dependency completion is model-variable (the app stores exactly what was proposed). (§ real JARVIS workday; § bounded batch task planning)
