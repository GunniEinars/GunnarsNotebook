# 09 — Existing Infrastructure Reuse Map

> Evidence labels: **PROVEN** (read in source), **INFERRED** (reasoned), **NOT VERIFIED** (needs runtime/live).

> The question is not "can this be rebuilt?" but "which existing owner already holds this rule?"
> Reuse the owner; do not create a parallel system with a different name.

---

## 1. Project context and identity

| Existing component | Source | What it already does | Limitations | Integration impact |
|---|---|---|---|---|
| `resolveProjectReferenceStrict` | `projectResolution.ts` / commands | resolves id, exact name, project number; refuses ambiguity | free-text; no fuzzy match | any new feature that needs a project must call it rather than trust a name |
| `preflightProject` | `atlasRuntime/entityPreflight.ts` | deterministic message-derived project scope (`trusted`/`ambiguous`/`explicit_unresolved`/`none`) | only the turn's own words | reuse for chat-triggered workflows |
| `resolveTurnProjectScope` | `atlasRuntime/turnProjectScope.ts` | one validated scope, precedence operation→named→route→surface, fail-closed | pure decision; caller supplies rows | reuse for any new surface with a selected project |
| `projectWriteAuthority` | `atlasRuntime/projectWriteAuthority.ts` | project identity ≠ write authority; only user-named/open/managed execution grants | must be passed the turn facts | every new write path must call it |
| `projectLifecycle` / `projectAuthority` | `projectLifecycle.ts`, `projectAuthority.ts` | Active/Frozen/Closed/unknown; live re-read; fail-closed | requires a readable project row | gate every project-scoped write and proposal apply |
| `projectVisibility` | `projectVisibility.ts` | display-only parked-project rule; proactive surfaces exclude parked rows | not authority | all new cross-project views must use it |
| `useAtlasContextStore` | `store/useAtlasContextStore.ts` | session-only "current object/selection" for deixis; project-filtered at read; cleared on close | not durable, not authority | new UI surfaces should publish context rather than invent a second store |

**Recommendation:** do not create a new project resolver or authority module. Extend `turnProjectScope`/`projectWriteAuthority` only if a genuinely new source of project identity appears.

---

## 2. Conversation identity, context and memory

| Existing component | Source | What it does | Limitations | Impact |
|---|---|---|---|---|
| `conversationStorageId` | `conversationIdentity.ts` | `conversationId::projectId` identity for durable + display | one id per project conversation | reuse for any new chat-like surface |
| `typedHistory` / `historySemantics` | `atlasRuntime/typedHistory.ts` (and tests) | typed entries; corrections visible but excluded from model history | summary durability defect D-01 | fix D-01 before relying on long-lived summaries |
| `workingSet.ts` | `lib/workingSet.ts` | ids from this turn's `list_*`; injected into next turn's tail; cleared on identity change | recall aid, not authority | reuse for any list→act workflow |
| `workingMemory.ts` | `assistant/workingMemory.ts` | conversation-scoped focus (project/person/topic/message), TTL 12 h, merged | app_state; not canonical | reuse for follow-ups |
| `contextEngine.ts` | `assistant/contextEngine.ts` | smallest useful bundle, bounded, cached 20 s | transient | reuse for new assistant surfaces |
| `assistantSituation.ts` | `lib/assistantSituation.ts` | freshness, pending analyses/proposals, ambiguity, Dagatal, Activity | bounded | reuse for "what's new" |
| `historyCompression` | `agentController.ts:7152` | rolling summary + sliding window | **summary not durably persisted** (D-01) | do not build new long-context features on it until fixed |

---

## 3. Execution, authority and approval

| Existing component | Source | What it does | Limitations | Impact |
|---|---|---|---|---|
| `toolExecutor.execute()` | `toolExecutor.ts` | the ONE dispatch point; sandbox, authority, lifecycle, approval, cancellation, `wasApplied` | 14 k-line switch; long tail | any new capability should be a tool, not a new executor |
| `toolSchemas.ts` | `lib/toolSchemas.ts` | catalogue, enums, descriptions; generates prompt catalogue | hand-maintained list; drift risk | add tools here only; update `LOCAL_TOOL_NAMES` if local |
| `toolScope.ts` | `atlasRuntime/toolScope.ts` | project/target/portfolio/global + read/write classification | must be kept complete | classify every new tool here |
| `writePredicate.ts` | `lib/writePredicate.ts` | one answer to "does this change anything?" | name-based for prefixless tools | add new prefixless writes explicitly |
| `writeEnvelope` / `instructionWriteGate` | `atlasRuntime/*` | which writes the user's turn authorises; pasted content cannot authorise | heuristic boundary | reuse; do not bypass |
| `mutationProvenance` | `atlasRuntime/mutationProvenance.ts` | drops model-inferred money/date/person/status values | field list | extend for new canonical fields |
| `humanApproval` | `lib/humanApproval.ts` | bound one-shot approval for high-impact acts; one card | name/prefix policy | add a new high-impact tool to `GATED_APPROVAL_TOOLS` |
| `ApprovalCard` | `components/ai/ApprovalCard.tsx` | one UI for chat/dashboard/JARVIS/Playbook | not editable by design | reuse; do not build a second approval surface |
| `executeApprovedAction` | `autonomousAgent/executionLayer.ts:252` | consumes the grant, re-runs the exact arguments | origin rules | reuse for any approved action |
| `wasApplied` | `lib/toolOutcome.ts` | mutation truth | requires a tool result | every confirmation must check it |
| `claimCheck` / `claimVerification` | `atlasRuntime/claimCheck.ts`, `claimVerification.ts` | corrects fabricated/announced-only/unattempted claims | bilingual heuristics | reuse on any model-authored answer surface |

---

## 4. Agent orchestration

| Component | What it does | Reuse for | Limitation |
|---|---|---|---|
| `jarvis/plan.ts` | deterministic plan, dependencies, budgets, validation | any multi-step read-only analysis that later proposes actions | cloud-only actions; no create-then-edit |
| `jarvis/worker.ts` | read-only bounded extraction with evidence | any "read sources → structured findings" stage | no tools; cloud (or explicit local) only |
| `jarvis/synthesis.ts` | parent-only synthesis; discards model-chosen ids/tools | combining verified findings | one parent call |
| `jarvis/engine.ts` | durable runs, pause/resume/cancel, parent actions, approvals | long-running supervised workflows | app_state, not a schema table |
| `autonomousAgent/*` | observe→plan→execute, repeats, approvals, activity | proactive monitoring | default OFF; 4B weak |
| `playbooks/*` | manual, step-based routines | user-invoked procedures | automatic execution quarantined |
| `ruleEngine` | event/threshold-triggered tool calls | deterministic automations | no new engine needed |
| `skills/*` | read-only professional procedures | deadline/RFI/project pulse reviews | 3 skills only; no writes |

**Do not** build a fourth orchestration loop. Choose the existing layer whose trigger and authority match the need.

---

## 5. Data access and canonical entities

| Reuse | Why |
|---|---|
| `lib/ipc.ts` typed facade | encodes arg shapes; avoids adapter heuristics |
| Rust command modules | one owner per domain; do not add a second SQL writer in TS |
| `taskStatus.ts`, `riskStatus.ts`, `rfiStatus.ts`, `registerStatus.ts` | status vocabularies and predicates; never retype an enum |
| `dateFormat.ts`, `currencyFormat.ts` | ICU-free deterministic rendering |
| `projectIntelligence/gather.ts` | one read-only gather over project + registers; explicit coverage/failures |
| `projectIntelligence/overview.ts` | deterministic roll-up; do not have a model compute counts |
| `handoverService.ts` | all-register document; add any new register here |
| `durableState.ts` | records → SQLite `app_state`; preferences → localStorage |
| `backup.rs` | coverage derived from `sqlite_master`; new tables are backed up automatically |
| `entity_links` | generic typed edges with provenance; use instead of a new link table |
| `communications` ledger | exactly-once provider identity; use instead of a second mail table |
| `atlas_activity` | one event ledger with structural attention classification |

---

## 6. Background lifecycle

| Reuse | Why |
|---|---|
| `cancellation.ts` token | every background path must accept and check it |
| `scheduled_intents` | durable conditional reminders; do not build a timer table |
| `app_state` + `durableState` | runs, permissions, watermarks, working memory; already backed up |
| `intentRunner` | deferred conditional follow-ups |
| `attemptLedger` | provider attempts, recovery budget, monotonic accounting |
| `repeatGuard` | hard suppression + stuck escalation |
| `alertQuality` + `atlasMessenger` | quality gate + presence-aware delivery; never a raw model fragment |
| watchers | one inbound sense each; do not poll separately in a new feature |

---

## 7. Shared UI state and surfaces

| Reuse | Why |
|---|---|
| `useProjectVisibilityStore` / `ParkedProjectsNotice` | parked-project display rule and disclosure |
| `ApprovalCard` | one bound approval UI |
| `CloudConsentBar` | one cloud-consent surface |
| `SettingsToggleRow` + `ui/switch` | accessible toggle; ids/labels |
| `ConfirmDialog` | WebView2-safe confirmation |
| `BulkActionBar` | one multi-select banner for registers |
| `dateFormat`/`currencyFormat` | no Intl dependence |
| `exportUtils.printHtmlReport`/`downloadCSV` | iframe print + BOM CSV; escaping rules |
| `useAtlasContextStore` | publish current object/selection; do not invent a second context store |

---

## 8. Document and communication processing

| Reuse | Why |
|---|---|
| `artifacts/modelInput.ts` + `normalize.ts` | read model block shapes; deterministic normalisation |
| `artifacts/editOps.ts` | bounded patch vocabulary; whole-patch refusal |
| `artifacts/actionExtraction.ts` | deterministic action step derivation from document text |
| `artifacts/repair.ts` | one bounded repair with content fingerprint |
| `browserDocGenerator.ts` | real PDF/DOCX/XLSX bytes |
| `communications/pipeline.ts` | ingest → associate → analyse → findings → proposals |
| `communications/analysis.ts` | one bounded analysis call, validated output |
| `communications/findings.ts` | evidence validation, hedging downgrade |
| `communications/proposals.ts` | dedupe/supersede/revalidate |
| `assistant/progressiveSearch.ts` | ledger-first, widening mailbox search with coverage |
| `assistant/identity.ts` | person resolution (email first, then name) |
| `inboxWatcher`/`calendarWatcher`/`projectTextMatch` | matching engine and dedupe |

---

## 9. B3-specific reuse (see doc #11 for gaps)

| Need | Reuse | Gap |
|---|---|---|
| Meeting record | `meeting_minutes` + `read_meeting_minutes` + `MeetingMinutesData.items` | legacy items may lack ids |
| Extraction contract | `projectIntelligence/b3Proposals.ts` | no extractor/executor |
| Proposal persistence | `atlas_action_proposals` | `source_kind` only mission/communication; no meeting id |
| Task creation | `create_task` + duplicate detection | none; reuse directly |
| Batch application | `apply_workflow_proposals` (conversation-scoped) | app_state-persisted and TTL'd; no per-item durable approval/status like `atlas_action_proposals` |
| Document actions | `extract_artifact_actions` + `create_artifact_tasks` | artifact-specific; can be adapted |
| Meeting edit | `meetingMinutesEdit.ts` | patch only, not extraction |
| Approval | `humanApproval` + `ApprovalCard` | reuse |
| Provenance | `entity_links` | meeting→task edge not yet written |
| Decision storage | **none** | biggest gap; do not silently use notes/artifacts |
| Extraction precedent | `CatchUp` handlers | page-specific; no proposal persistence |

---

## 10. What not to rebuild

- A second tool executor, router, agent pool or approval system.
- A second project resolver or write-authority rule.
- A second correspondence table (extend `communications` or define the relationship to `email_intel`).
- A second event/activity log.
- A second date/money formatter.
- A second document generator.
- A second meeting-note table.
- A second reminder/timer system.

The repository's failure history is largely the cost of parallel systems: two assistants, two executors, two correspondence stores, two activity logs, two project-brief realities. Reuse is the safety property, not a convenience.