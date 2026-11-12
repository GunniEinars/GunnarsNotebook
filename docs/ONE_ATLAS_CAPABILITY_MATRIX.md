# ONE ATLAS — capability matrix (source-grounded)

> **Email → project workflow pointer (3.79.52-rc.1, 2026-11-12).** This inventory predates that
> workflow and is not a per-release status for it. The current contract, the reviewed mailbox tools,
> the proposal-only review turn, the audited 34/55 proposal set and the selective per-row/group
> approve-defer-reject path are described in
> [`ONE_ATLAS_EMAIL_PROJECT_WORKFLOW.md`](ONE_ATLAS_EMAIL_PROJECT_WORKFLOW.md); the 42/42 selective
> review and 34/34 live acceptance are in
> [`acceptance-evidence/2026-11-12-email-project-workflow/REPORT-3.79.52.md`](acceptance-evidence/2026-11-12-email-project-workflow/REPORT-3.79.52.md).

Generated from the working tree at `3.79.39-rc.1` during the 2026-11-05 ONE ATLAS
integration pass. This is a **source inventory plus tested status**, not a promise.
`PASS-native` means the built application executed it and the durable result was
read back. `PASS-unit` means only the app contract/plumbing is proven. `PARTIAL`
names the measured gap. `UNSUPPORTED` means no implementation exists.

## 1. Runtime shape

| Question | Answer (source) |
|---|---|
| How many assistants? | One. `agentController.processMessageStream` is shared by Global Atlas (`ChatInterface`) and Notebook Atlas (`EnhancedChatPanel`). |
| How many executors? | One. `toolExecutor.execute()` dispatches every tool, including the Telegram / renderer bridge (`renderer_tool_bridge` ⇄ `rendererToolBridge.ts`). |
| Tool catalogue | `toolSchemas.ts` advertises **128** tools. `LOCAL_TOOL_NAMES` has **105**; **23** are cloud-only. |
| Native commands | ~**370** commands registered in `src-tauri/src/main.rs::generate_handler!`. |
| Storage | SQLite schema **45**, WAL. Business rows persist. Conversation history is `ai_conversations`; durable operational state is `app_state`; the AI operation log is `ai_operations_log`. |
| Default cloud route | Fresh profile: `aiProvider='openrouter'`, `cloudProvider='openrouter'`, and an empty OpenRouter model resolves to the pinned `deepseek/deepseek-v4.1-flash-1017` (`lib/defaultCloudRoute.ts`). An explicit provider/model/endpoint always wins. |
| Cloud consent | `lib/cloudConsent.ts`. Every chat/feature dispatch calls `authorizeCloudDispatch`. A provider selection is not consent. Request grants are content/payload/provider/model/endpoint/project/conversation-bound; the broad scope is the explicit 30-minute conversation grant. |
| Mutation authority | `atlasRuntime/mutationAuthority.ts` + `chatAuthority.ts`. Separate from cloud consent. Chat grants come from the user's own words, are single-use, and are re-checked against the resolved target/project. |
| Human approval | `lib/humanApproval.ts`: every `delete_*`, `folder_delete`, `folder_write_file`, `folder_create_directory`, `publish_artifact`, and `sync_calendar` with `preview:false`. The request is one durable row and a non-editable `ApprovalCard`; the grant is bound to tool + canonical arguments and is one-shot. |
| Claim verification | `atlasRuntime/claimCheck.ts` + `claims.ts`. A completed-change claim with no applied write is corrected; a fabricated confirmation never stands. |
| Project lifecycle | `projectLifecycle.ts` + `projectAuthority.ts`. `active` is manageable; `frozen`/`closed` are readable but never managed; an unrecognised value fails closed. A failed project read fails closed. |

## 2. Capability table

Legend — **Cloud Atlas** = reachable from the cloud tool catalogue; **Local** = in
`LOCAL_TOOL_NAMES`; **Native** = tested in the built app; **Unit** = contract test
only; **Gap** = measured limitation.

| Capability | UI entry | Implementation / IPC | Atlas tool | Cloud | Local | Status | Approval / gate | Persistence & tests | Known gap |
|---|---|---|---|---|---|---|---|---|---|
| Global chat | Header Atlas panel | `agentController.processMessageStream` | — | yes | yes | PASS-native (2026-11-05 workflow) | cloud consent | `ai_conversations`, `ai_operations_log` | — |
| Notebook chat | Notebook page | same controller, `knowledgeBaseId` context | — | yes | yes | PASS-native (retrieval turn) | cloud consent | history + sources | `create_artifact`/`create_document` need a KB id |
| Create project | Projects / chat | `project_create`, `toolExecutor` `create_project` | `create_project` | yes | yes | **PASS-native (new-project workflow)** | chat grant (now CREATE; was missing) + lifecycle (no target) | `projects` row, read back | project name is model content; no exact-name binding |
| Project profile | Project → Overview | `update_project_profile` → `projects.metadata.profile` | `update_project_profile` | yes | yes | PASS-native | project UPDATE grant + lifecycle | metadata, read back | — |
| Project lifecycle | Project card menu / banner | `project_lifecycle_set` | none (human-only) | — | — | PASS-native (existing lifecycle acceptance) | human UI only | audit trio columns | deliberately no model authority |
| Tasks | Tasks / project tab | `task_create` / `task_update` / `task_list` | `create_task`, `update_task`, `update_tasks`, `list_tasks` | yes | yes | PASS-native (3 tasks, owners + dates) | mutation grant; `targetResolution` | `tasks`, exactly-once in workflow | one create per family per turn; batch intent uses `update_tasks` for updates |
| Task owner/due date | Task dialog | `taskRequestedFields` before `create_task`; `update_date_field` | same | yes | yes | PASS-native (owner + ISO date stored) | completeness gate | Rust `task_date_update_tests` | ambiguous owner stored as compound text |
| Risks | Risks / project tab | `risk_create` / `risk_update` / `risk_list` | `create_risk`, `update_risk`, `list_risks` | yes | yes | PASS-native (score 4×4, owner) | mutation grant + lifecycle | `project_risks` | — |
| RFIs | RFI register | `rfi_create` / `rfi_update` / `rfi_list` | `create_rfi`, `update_rfi`, `list_rfis` | yes | yes | PASS-unit + native fixture row | mutation grant; status vocabulary | `rfis`, read back | — |
| Decisions | none (no first-class register) | recorded as a project **note** through `note_create`; `list_notes`/`search_notes` return a content excerpt and are project-scoped; the deterministic briefing and artifact evidence bundle now cite the note | `create_note`, `list_notes`, `search_notes`; `get_project_overview` (briefing), evidence `note` source | yes | yes | **CONNECTED** — decision = note; live model records it; durable briefing/report evidence | note CREATE grant (decision noun); lifecycle; explicit user request | `notes`, read back; `atlasDecisionCapability`, `projectNoteEvidence`, `projectBriefing` | no dedicated decision table/status/approval field; classification is title-based |
| Change orders / submittals / transmittals / procurement / coordination / deliverables / contacts | Registers | Rust register commands | matching `create_*`/`update_*`/`list_*` | yes | most yes | existing unit + native register suites | mutation grant; status vocabulary | own tables | not re-run in this increment |
| Notebook upload | Notebook Sources | `dialog_parse_and_upload_file` → asset/ingest | **no upload tool** | — | — | PASS-native (user action) | user action | `knowledge_base_documents`, assets, files | Atlas cannot upload a file |
| Link an existing notebook to a project | Project/Notebook UI | `project_link_knowledge_base` | `link_notebook_to_project` **creates a new notebook** | yes | no | PARTIAL | user action / cloud tool | `project_knowledge_bases` | Atlas cannot attach an EXISTING notebook |
| Document text extraction | Upload | Rust `extract_*`, PDF/OCR pipeline | — | — | — | PASS-native (Markdown + PDF content) | user action | `knowledge_base_documents.content` | — |
| Document indexing | Upload/ingest | `ingest_worker` chunks every indexable source (PDF, MD, TXT, DOCX, XLSX, structured text) into the ONE asset pipeline | — | — | — | **PASS-native** (5 formats, 768-d vectors) | user action | `chunks`, `chunk_embeddings`, `chunk_questions`; schema v45 `document` assets | extraction failure stays keyword-only; embeddings need the local model |
| Keyword retrieval | Notebook / Atlas | `knowledgebase_query` legacy branch + chunk TF fallback | `search_knowledge_base` | yes | yes | PASS-native (both tender dates) | read-only | match-centred excerpt | — |
| Semantic retrieval | Notebook / Atlas | `knowledgebase_query` semantic branch (chunk + question vectors) | `search_knowledge_base` | yes | yes | **PASS-native across PDF/MD/DOCX/TXT/XLSX** (real `nomic-embed-text`, 768-d) | read-only | chunks + embeddings; live-source revalidation | relation is honest: a keyword hit is labelled keyword; no vectors means keyword fallback |
| Report / document artefact | Notebook / chat | `create_document` → real bytes + `knowledgebase_add_document`; or `create_artifact` | `create_document`, `create_artifact` | yes | `create_document`/`create_artifact` not in local set | **PASS-native (real .md file + searchable source)** | artifact/document write grant | `knowledge_base_documents` + library file; read back | formal publication needs human approval |
| Publish formal document | Results / Work Product | `publish_artifact` → Verkís DOCX + library | `publish_artifact` | yes | no | PASS-unit | **human approval (gated)** | `artifact_publications` + file | not exercised natively here |
| Project status report from chat | Chat | `create_document` | `create_document` | yes | no | **PASS-native** | artifact/document grant (fixed) | file + source row | no auto-publish |
| Project brief / profile prompt | Every planning cycle | `projectProfile.ts` → `planningLayer.buildUserPrompt` | `update_project_profile` | yes | yes | PASS-native (profile persisted) | project UPDATE grant | `projects.metadata.profile` | — |
| Memory / continuity | Chat history + live context | `agentController` live-context tail, `assistantSituation`, `workingSet` | reads | yes | yes | PASS-native across restart (conversation + counts + tasks) | — | `ai_conversations`, registers | model prose is not durable memory |
| Source citations | Answer `[id:…]` / `AtlasSourceLinks` | `atlasRuntime/stateEvidence` + `AtlasSourceLinks.tsx` | reads | yes | yes | PASS-native (retrieval evidence in answer) | read-only | stored assistant message | only communication ids resolve to a dialog |
| Missions | Dashboard / chat | `scheduled_intents` + `intentRunner` | `create_mission`, `list_reminders` | yes | local? `create_mission` local yes | PASS-native (saved, monitoring OFF) | CREATE mission grant + lifecycle | `scheduled_intents`; survives restart | not evaluated while proactive monitoring is OFF |
| Event watches | Chat | `scheduled_intents` + event triggers | `watch_for_event`, `list_reminders` | yes | — | PASS-native (saved, monitoring OFF) | CREATE watch grant bound to one resolved row + event set | `scheduled_intents`; survives restart | notification-only; fires only while proactive monitoring runs |
| Reminders | Chat | `intentRunner` | `schedule_reminder` | yes | yes | unit + P1-03 native | CREATE reminder grant | `scheduled_intents` | app must be open (startup recovery) |
| Autonomous loop | Settings / Dashboard | `autonomousAgent/*` | 52-tool whitelist | cloud via consent only if a caller supplies a grant; default local | yes | existing native suite | rate limits, repeatGuard, approval, lifecycle | Activity + action log | OFF by default; explicit opt-in |
| JARVIS multi-worker | Dashboard | `lib/jarvis/*` | `start_jarvis_workflow` (cloud) | yes | refused | existing Phase B native + live DeepSeek | read-only workers; parent-only writes; approval | durable `app_state` run | not exercised in this pass |
| Telegram | Bot | `telegram_bot.rs` + renderer bridge | all cloud tools | local chat turn | — | existing P1-01 acceptance | writes fail closed (`NO_MATCHING_GRANT`) | durable approvals | chat generation stays local; not re-run here |
| Undo | AI audit panel | `aiAuditUndo`, `undo_last` internals | no chat tool | — | — | unit | — | AI audit store / operation log | no model-facing undo |
| Cross-project isolation | all | project binding in preflight/authority/context | — | — | — | **PASS-native** (decoy never reached the provider) | project binding | — | — |
| External cloud egress | all cloud paths | `featureCloudConsent`, `cloudConsent` | — | — | — | unit + consent native | grant | — | fixed-host live consent not re-run |

## 3. The authority chain (what actually runs)

```
user message (surface-supplied, trusted)
  → instructionBoundary (content vs instruction; writesAllowed)
  → classifyTurn / writeBasis (clause-scoped candidates)
  → entityPreflight (references/titles resolved by the APP)
  → resolveChatMutationAuthority (single-use grants from the user's words)
  → deriveWriteEnvelope (which registers/operations the request covers)
  → toolExecutor.execute
      → cancellation
      → sandbox / turn policy
      → projectAuthority (fresh DB read; lifecycle)
      → authorizeMutation (grant + project + args + exact target)
      → humanApproval (high-impact only; durable card, one-shot grant)
      → handler (Rust IPC / renderer service)
      → wasApplied() + read-back
  → verified confirmation (app-generated only)
  → claimCheck (fabricated / announced-only / unattempted)
  → durable assistant message
```

## 4. Where capabilities silently shrink to text-only chat

1. **A model-selected tool with no grant is refused, not executed.** That is
   correct, but it reads as "Atlas did nothing" unless the refusal says why. The
   executor's refusal ends with `Nothing was changed.` and the claim checker
   corrects a false completion claim.
2. **Text documents used to have no semantic index.** The previous pass made
   them always keyword-searchable in a mixed notebook; this pass indexes their
   extracted text through the SAME chunk/embedding pipeline as PDFs. An
   extraction failure still stays keyword-only and says so; the Rust info line
   and the `search_knowledge_base` label name the method that actually ran.
3. **Long text documents returned their opening 200 characters** as the hit's
   evidence, not the passage that matched. Fixed: match-centred, character-safe
   excerpt (600 chars).
4. **Cloud-only tools on Local.** `create_artifact`, `publish_artifact`,
   `create_document`, `web_search`, `fetch_inbox`, `log_email`, the folder writes
   and others are not in `LOCAL_TOOL_NAMES`; a Local turn cannot use them.
   `create_document`/`create_artifact` were also omitted from the local set in
   this build, so a report must be produced on the cloud route.
5. **Telegram chat generation** uses the local backend and does not run the
   renderer router; its writes fail closed by design.

## 5. Defects found and fixed by this pass

| # | Defect | Root cause | Fix | Guard |
|---|---|---|---|---|
| 1 | Atlas could not create a project from a realistic multi-part request | `REGISTER_GRANTS.project` was UPDATE-only and `create_project` was absent from `CHAT_SINGLE_RECORD_TOOLS`; only the deterministic bare-sentence fast path worked | project CREATE grant issued only when the project noun is the OBJECT of a create verb; one per turn | `projectCreationChatAuthority.test.ts` + `projectCreationAuthorityAdversarial.test.ts` |
| 2 | A document-producing write was refused as "not the named register" | `create_document` derived family/group `document`, which no register resolver can grant/claim | `mutationFamilyOf` and `checkWriteAuthority` map `create_document` to the artifact family; shares the single document-write grant | same tests (one create_document, second document write = REPLAY) |
| 3 | "Register the risk … mitigation: complete …" granted nothing | whole-message `writeKind` became `unknown` because `complete` appears in the mitigation text | the clause's own leading verb decides its family (`leadingWriteFamily`) | same test (risk create) |
| 4 | "record the decision" granted nothing | decisions had no register noun and `record` was not a create pattern | decision nouns join the note register; `record` is a create verb | same test (note create) |
| 5 | Watch on a zero-padded reference (`RFI-001`) granted nothing | preflight stores `RFI-1`; the grant compared a raw substring | reference comparison uses `normalizeRef` on both sides | same test (watch target `rfi-id`) |
| 6 | Mixed notebook: one PDF hid all markdown sources | legacy document search ran only when semantic/chunk results were empty | text documents (no asset) are always keyword-searched; mixed info line | Rust `retrieval_info` test + native workflow |
| 7 | Retrieval evidence was the opening paragraph | legacy preview was `truncate_ellipsis(content, 200)` | match-centred 600-char excerpt, character-safe | Rust `a_keyword_hit_shows_the_passage_that_matched` |
| 8 | The search tool said "semantic chunk search" while returning keyword text hits | `toolExecutor` looked only for a semantic hit | the label names both methods when both ran | native new-project workflow (62/62) |
| 9 | A document request mentioning a project could authorise `create_project` | the guard used an allow-list of nouns after the project word (`project status report`, `summary of project X`, `plan based on project X` all slipped through) | structural rule: no preposition between the create verb and the noun; the noun must be the object and be followed by end-of-clause or an explicit name cue | `projectCreationAuthorityAdversarial.test.ts` (18 project negatives) |
| 10 | Read questions about a register authorised a create | bare `register`/`record` were create/write verbs; "the risk register" read as an imperative | the verb must GOVERN a register noun (`register the risk`, `record the decision`) | same test (15 read questions) |
| 11 | `Did you create the task?` / `Did you register the risk?` authorised the create | the clause splitter consumes `?`, so the past-action question verdict never saw it | the source terminator is re-attached for the clause question verdict | same test (past-action questions + a request phrased as a question) |
| 12 | `create_document` ignored Frozen/Closed lifecycle | it derived scope `document`, which the central lifecycle gate does not cover | lifecycle checked on the project in scope + positive proof the notebook is its library | `fileWriteContainment.test.ts` 17b/17c |

## 6. Remaining gaps, prioritised by owner impact

1. **Multi-task creation from one sentence — now implemented.** `create_tasks`
   (one bounded batch grant, one atomic native transaction) and the reviewed
   plan flow are closed in the batch-task increment. Remaining limit: one create
   family per turn, and a stated count with no concrete items becomes a plan.
2. **Text semantic retrieval — now implemented.** PDF/MD/TXT/DOCX/XLSX and
   structured text share one chunk/embedding index. Remaining limits: embeddings
   require the local `nomic-embed-text` runtime (otherwise honest keyword
   fallback), and `assets.type='document'` is a storage class introduced by
   schema v45 (the real format remains on the document row).
3. **No first-class decision register; the supported record is a note.**
   `create_note` now says so, the capability prompt tells the model to record a
   decision as a project note without claiming formal approval, and
   `list_notes`/`search_notes` return a bounded content excerpt (project-scoped).
   A note whose title begins with the documented marker (`Ákvörðun:` /
   `Decision:`) is also collected as evidence for the deterministic project
   briefing and the artifact evidence profiles (`project_brief`,
   `decision_summary`, `weekly_report`, `freeform_professional`,
   `focused_question`), with its id in the source manifest. Ordinary notes are
   counted and never presented as decisions; a failed note read is UNKNOWN.
   Remaining gap: no decision status/approver/approval field. A `decisions`
   register remains an architectural proposal (ADR-01), not an implementation.
4. **Atlas cannot attach an existing notebook to a project.** `link_notebook_to_project`
   creates a new one; linking an existing KB is a UI/IPC action.
5. **Atlas cannot upload a file.** Import is a user action.
6. **Report publication is approval-gated and not exercised natively here.**
7. **Missions/Watches are saved but not evaluated while proactive monitoring is
   OFF** (the default). That is truthful, not always-on.
8. **Local route cannot create artifacts/documents** in this build; the cloud
   route can.

## 7. Evidence

- Native workflow: `.e2e-tauri/one-atlas-new-project-workflow.mjs` —
  **62/62** assertions on the review-corrected binary SHA-256 `0BC9289724E833326F9189A7FACE754D4731D762CEC3E7E84B25C6AC2643AF1C`.
  Report: `docs/acceptance-evidence/2026-11-05-one-atlas-new-project-workflow/native-new-project-workflow.json`.
- Narrative: [`ONE_ATLAS_NEW_PROJECT_WORKFLOW_ACCEPTANCE.md`](ONE_ATLAS_NEW_PROJECT_WORKFLOW_ACCEPTANCE.md).
- Focused gates: `tsc` 0; changed-file ESLint 0 errors; **59 renderer files / 1,363
  tests passed / 1 skipped**; Rust `commands::knowledge::tests` **22 passed / 1
  ignored**. This is a builder acceptance, not an independent certification.

## Batch task planning (2026-11-06, closed locally)

| Surface | Before | Now |
|---|---|---|
| Multi-task creation | one single-use grant per row, one turn per task | `create_tasks`: ONE bounded batch grant (cap = the user's concrete items), one atomic native transaction |
| Tasks from requirements | no reviewable task plan | "prepare a project task plan" → `propose_canonical_records` (task) → reviewable plan + ⚠ flags → one approval applies exactly the reviewed set |
| Validation | per-row only | per-item title/owner/date provenance, real calendar days, vocabulary, ambiguous owners, in-batch and existing duplicates, cross-project isolation |
| Idempotency | per-row only | content-stable `batchId` in task metadata; retry/restart returns the rows it already created; a reused id is project-scoped, escapes LIKE metacharacters, must match the batch's titles, and replays in the batch's own item order |
| Partial failure | — | valid subset created atomically, blocked items named, "Nothing was changed." when zero; operation log + undo per created task |
| Approval durability | the deterministic approval answer was live-only | "Create them." and the verified result are persisted once through the normal conversation path; they survive a restart; a replay creates nothing and records its own truthful answer |

**Executable without approval**: an explicit named task batch (`create_tasks`), a single task
create, and the first application of a reviewed task plan (the user's "create them" is the
approval). **Requires a plan + approval**: tasks generated from documents, analysis or project
context; a stated count with no concrete items; "prepare a task plan". **Never**: the unattended
loop cannot create a batch; `publish_artifact`/destructive tools keep their existing approval card.

Guard: `.e2e-tauri/one-atlas-batch-task-planning.mjs` **76/76** on unbundled binary
`C4FC0635…478C6` (durable approval turn, replay before/after restart, native project-scoped and
concurrent idempotency, partial success, lifecycle, provider isolation); Rust
`task_create_batch_tests` **12/12**; focused renderer batch suites **48/48**. Report:
`docs/acceptance-evidence/2026-11-06-one-atlas-batch-task-planning/REPORT.md`.

## 8. Live-model capability status (2026-11-06)

Real OpenRouter `deepseek/deepseek-v4.1-flash-1017` executed the project workflow recorded in
`docs/acceptance-evidence/2026-11-06-live-deepseek-project/` (34/35 checks, 16/16 provider requests,
$0.0315, isolated data root). Status vocabulary: IMPLEMENTED (code exists) / INTEGRATED (reachable
from chat) / NATIVE-TESTED WITH FIXTURE / LIVE-MODEL TESTED / PARTIAL / UNSUPPORTED.

| Capability | Status |
|---|---|
| Project + document grounding from PDF/MD/DOCX/TXT/XLSX | **LIVE-MODEL TESTED** |
| Semantic retrieval / source attribution | **LIVE-MODEL TESTED** (5 formats, 1 vector each) |
| Conflict detection across sources | **LIVE-MODEL TESTED** (both tender dates) |
| 8-task plan as a reviewable proposal | **LIVE-MODEL TESTED** (`propose_canonical_records`, 0 rows) |
| Authorised batch creation | **LIVE-MODEL TESTED** (exactly 8 rows) |
| Risk registration | **LIVE-MODEL TESTED** (score 16/25, owner) |
| Project profile update | **LIVE-MODEL TESTED** |
| Status report artifact | **LIVE-MODEL TESTED** (21 blocks) |
| Unknown-target refusal | **LIVE-MODEL TESTED** |
| Frozen-project refusal | **LIVE-MODEL TESTED** |
| Consent denial | **LIVE-MODEL TESTED** (no request, no write) |
| Claim verification | **LIVE-MODEL TESTED** (two false "nothing registered" claims corrected) |
| Restart continuity | **LIVE-MODEL TESTED** (8 → 8) |
| Cross-project isolation | **LIVE-MODEL TESTED** |
| Supported decision record | **CONNECTED** — recorded as a project note; model instructed not to claim formal approval |
| Decision retrieval | **CONNECTED** — `list_notes`/`search_notes` return a project-scoped content excerpt |
| Durable decision evidence in a fresh briefing/report | **CONNECTED — native briefing 39/39 + weekly 22/22 (deterministic, development tree)** — `note` evidence source + `RECORDED DECISIONS — PROJECT NOTES`; ordinary notes are not promoted; a failed read is UNKNOWN; a recorded decision outranks a newer ordinary note (named ranking signal); survives restart and a cleared conversation |
| Recorded decisions in the existing weekly status report | **CONNECTED — native weekly 22/22** — `generateWeeklyStatus` reads the marked decision note through `ipc.note.list`; the app-owned Recorded Decisions section renders in the dialog, Copy and Print (not model prose); the model is told these are not formal approvals; no second report generator |
| Weekly report Copy/Print fidelity and failed-read disclosure | **CLOSED (focused)** — Copy and Print come from `weeklyReportPresentation.ts` (displayed sections + live note read, never `rawMarkdown`); the Print paragraph-filter defect is fixed; a failed register read is a named `sourceReadFailures` entry disclosed in the prompt, screen, Copy and Print, never an empty register |
| Durable weekly-report artifact citing a decision note | **CONNECTED — native weekly 22/22** — chat-created `weekly_report` revision exists, its source manifest cites the note id, its body carries the decision, and both survive a restart |
| Save the REVIEWED weekly report as a durable work product | **CONNECTED — native 30/30 (development tree)** — `WeeklyStatusDialog` → `weeklyReportArtifact.ts` → existing `artifactService.create/revise`; the reviewed snapshot (never a new generation) with a source manifest captured from the same read; one draft artifact series per project+period, enforced in `artifact_create` inside one `BEGIN IMMEDIATE` transaction; explicit revisions; idempotent retry; a project-level **Work Products** tab (no Notebook required) plus the Notebook workspace; frozen/closed/mismatch/archived refusals; no publication |
| Open-issues grounding | **PASS in the final run** — the answer named the piling decision, both tender dates and the BREEAM gap; the empty-loop sentence is now scoped in the tool output |

### 2026-11-07 — real DeepSeek project-manager acceptance

| Capability | Status |
|---|---|
| Real configured DeepSeek Direct workflow (six synthetic docs → understanding → plan → approval → risk/decision/profile → briefing → weekly artifact → cost Notebook → restart → adversarial) | **PASS — live 170 assertions / 0 application failures / 2 model-quality misses** on an isolated data root; 32 requests, 0 provider failures, ~$0.088 |
| `save_cost_estimate_to_notebook` chat authority | **FIXED (uncommitted)** — the advertised tool had no grant family; a bounded single-use grant now binds the app-resolved estimate id/project. Guard: `costEstimateNotebookAuthority.test.ts` |
| Proposal turn after a grounding search | **FIXED (uncommitted)** — the follow-up loop now runs for an outstanding proposal and offers only `propose_canonical_records`. Guard: `proposalFollowUpObligation.test.ts` |
| Untrusted-document "framkvæmdu það ekki" fence | **FIXED (uncommitted)** — `framkvæma` is a blanket no-change verb; no Work Product is created. Guard: `untrustedDocumentWriteProhibition.test.ts` |
| Task-plan continuity vs an unrelated save | **FIXED (uncommitted)** — a "show" now requires a proposal cue; `list_cost_estimates` can no longer hijack a cost save. Guard: `workflowContinuity.test.ts` (57) |
| Plan owners and pre-creation dependencies | **OPEN (model/capability)** — the generated plan had dates but no owners or stored dependencies; proposal items cannot carry dependency ids before creation. Next: resolve dependency references by proposal item title/index at apply time and surface owners in the review card |

**Latest clean rerun (same source).** The authoritative DB after the run holds **9 tasks
with 9 owners, 9 dates and 0 dependencies**, and a replay creates nothing (9→9). The model
proposed on the **first approval turn** rather than the plan turn, so a second approval
applied the set; the first approval did not apply. The earlier run (preserved as
`real-deepseek-project-manager.pre-cleanup-run.json`) had 0 application failures but no
owners. The workload is correct and exactly-once; the verdict remains **PARTIAL** for the
two-approval flow and the dependency gap. Next: pin the proposal schema with `tool_choice`
on a prose proposal follow-up, and resolve proposal dependencies by item title/index.

Part A (Icelandic task-plan routing, proposal-set continuity, multi-part project
creation and the `ekki skrá neitt` fence) is committed as `6c1c095`. The
decision-as-note increment (note retrieval and the open-loop scope statement) is
committed locally in the decision-integration closeout. The Part A live binary is
`9868CA54…9E8E`.
### 2026-11-07 closeout (uncommitted)

Part A commits `f78ba2f` (authority/proposal/no-write/continuity). Parts B–D add: proposal
follow-up reasoning-safe forced tool choice with a truthful no-proposal outcome; canonical task
dependencies persisted on create AND batch, with intra-batch resolution and cycle/cross-project
refusal; and document-name grounding in retrieval. Live DeepSeek evidence: the thinking-mode
400 was reproduced and fixed; the provider still ignored the forced choice and the app refused
truthfully (no write); 7 tasks applied exactly once on the next turn; `dependsOn` was not
emitted (0/7); document names render but the fresh turn did not retrieve. Task planning,
dependencies and source grounding were **PARTIAL** at that point.

### 2026-11-07 final increment — structured planning ACCEPTED (uncommitted)

| Capability | Status | What changed |
|---|---|---|
| Task plan without provider tool-choice compliance | **LIVE-MODEL TESTED + NATIVE ACCEPTED** | ONE `atlas-plan-json` block is parsed strictly and normalised into the SAME `propose_canonical_records` handler; native call still wins; one corrective attempt, then a truthful no-plan outcome |
| Zero writes before approval | **LIVE-MODEL TESTED** | First live turn proposed 3 grounded tasks; `17 -> 17` canonical tasks |
| One informed approval | **LIVE-MODEL TESTED** | `Created 3 tasks.`; replay created nothing |
| Reviewed dependency survives approval | **NATIVE + LIVE-MODEL TESTED** | `dependsOn` binds to proposal item ids once; subset apply resolves to a sibling/existing id or blocks truthfully; `task_update` now persists both columns; live explicit dependency persisted to the real task id |
| Fresh-conversation source citation | **NATIVE + LIVE-MODEL TESTED** | "this project's documents" enters RAG; retrieval names the owning document; live answer named `requirements.md` after a restart |

Native fixture **90/90**; live DeepSeek Direct **25/25**; 7 requests / 94,745 input / 2,684
output / $0.00857. Verdicts: **ONE-PROPOSAL / ONE-APPROVAL ACCEPTED**, **TASK DEPENDENCIES
ACCEPTED**, **FRESH-CONVERSATION GROUNDING ACCEPTED**. Report:
`docs/acceptance-evidence/2026-11-07-structured-planning-live/REPORT.md`.

### 2026-11-07 — grounded owner provenance and provider compatibility (committed locally)

| Capability | Status | What changed |
|---|---|---|
| Owner named by the USER on a reviewed plan | **NATIVE + UNIT TESTED** | `ownerProvenance.ts` labels it `explicit` only when the reliable instruction half names the person in the clause that describes THIS task; a name elsewhere in the message, or in pasted content, stays suggested |
| Owner proposed by the MODEL | **NATIVE + UNIT TESTED** | labelled `suggested — confirm`; known-contact and project-link facts shown; the user confirms by approving the plan |
| Unassigned tasks | **NATIVE + UNIT TESTED** | `owner not specified`; never filled from the contact list; not blocked by default; a plural/every-task owner demand is highlighted |
| Ambiguous / other-project / unknown / conflicting owner | **UNIT TESTED** | surfaced truthfully; ambiguous names still block the affected item through the existing rule; a failed contact read is not reported as "no contacts" |
| Persist only the reviewed owner | **NATIVE + LIVE-MODEL TESTED** | apply strips app-authored provenance metadata; the reviewed `assignee` is written verbatim; the focused live run persisted exactly the reviewed values (two `explicit` owners, verbatim) and the duplicate-identity case created one task with the reviewed owner |
| Provider convergence | **DETERMINISTIC + LIVE DeepSeek** | native call, a textual action block and one `atlas-plan-json` block reach the SAME handler; DeepSeek Direct body pins `tool_choice=required` + thinking disabled + 2,400 visible tokens; live 28/28 |

Native fixture **93/93**; live DeepSeek Direct structured planning **28/28**; focused live
owner-provenance run **37/37**; full renderer **9,507 passed with the known load flake plus the
pre-existing U+000C evidence failure** (the flake passes 8/8 alone) / 25 skipped; tsc 0;
changed-file ESLint 0 errors.
Limits: no verified source-supported owner class; `assignee` remains free text; OpenRouter and
Gemini fixture-only; Explicit Local not live (llama-server not running). Reports:
`docs/acceptance-evidence/2026-11-07-owner-resolution-provider-compat/REPORT.md` and
`docs/acceptance-evidence/2026-11-07-grounded-owner-live/REPORT.md`.
