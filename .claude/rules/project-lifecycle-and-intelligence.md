---
paths:
  - "src/renderer/lib/projectLifecycle.ts"
  - "src/renderer/lib/projectAuthority.ts"
  - "src/renderer/lib/projectVisibility.ts"
  - "src/renderer/lib/projectProfile.ts"
  - "src/renderer/lib/projectNotes.ts"
  - "src/renderer/lib/projectIntelligence/**"
  - "src/renderer/lib/evidence/**"
  - "src/renderer/lib/weeklyStatusService.ts"
  - "src/renderer/lib/weeklyReport*.ts"
  - "src/renderer/lib/toolResultPresentation.ts"
  - "src/renderer/lib/assistantSituation.ts"
  - "src/renderer/lib/communications/briefing.ts"
  - "src/renderer/lib/assistant/progressiveSearch.ts"
  - "src/renderer/lib/atlasRuntime/projectOverviewRoute.ts"
  - "src/renderer/store/useProjectVisibilityStore.ts"
  - "src/renderer/components/project/**"
  - "src/renderer/components/dashboard/MorningBriefingCard*"
  - "src/renderer/pages/Projects.tsx"
  - "src/renderer/pages/ProjectDetail.tsx"
---

# Project lifecycle and project intelligence

Path-scoped rules. Claude Code loads this automatically for matching files; other agents: AGENTS.md lists this file, read it before changing this area. The incident history behind each rule is in docs/history/agent-instructions-2026-11-17/ (search the section title in the origin tag).

## Key files

Paths under `src/renderer/`.

| File | Purpose |
|---|---|
| `lib/projectLifecycle.ts`, `lib/projectAuthority.ts` | Lifecycle vocabulary + the ONE `isManageableProject`; authority read fresh each check |
| `lib/projectVisibility.ts`, `store/useProjectVisibilityStore.ts` | What everyday views show (`showParked`); `rowsOnLiveProjects` for proactive surfaces |
| `components/project/ParkedProjectsNotice.tsx`, `ProjectLifecycleActions.tsx` | "Sýna þær" notice, `useProjectOptionLabel`; badge, menu items (REQUEST only), `ProjectLifecycleDialog` |
| `lib/projectProfile.ts`, `lib/projectNotes.ts` | Per-project profile; `isDecisionNote()` |
| `lib/projectIntelligence/`, `lib/evidence/`, `lib/weeklyReport*.ts` | Briefing/review/analysis, evidence bundle, weekly report (`docs/DURABLE_WEEKLY_REPORT_WORKFLOW.md`) |
| `.e2e-tauri/lifecycle-ui.mjs` | Native lifecycle + visibility acceptance through the REAL controls |

## Rules

### Lifecycle model and authority
- Keep `status` (`planning | active | on_hold | completed | archived | cancelled`) and `lifecycle` (`active | frozen | closed`) separate. `on_hold` is NOT terminal; `completed`/`archived`/`cancelled` are. Schema v38: `lifecycle TEXT NOT NULL DEFAULT 'active'`, `lifecycle_changed_at/_by/_note`. (§ Project lifecycle — Active / Frozen / Closed (3.66.0))
- Authority is `isManageableProject(p) = lifecycle === 'active' && !isTerminalProjectStatus(p.status)`. Use it everywhere (`observeAllProjects`, loop, digest, morning brief, Today's Plan, `list_projects`); never hand-roll a lifecycle/terminal filter.
- An unrecognised lifecycle FAILS CLOSED: `parseProjectLifecycle` is strict (`null` otherwise); `lifecycleOf` returns `'unknown'` for a present-but-unrecognised value; `null`/`''` read Active (column default / v38 legacy contract). `projectAuthority()` groups `unknown` with frozen/closed for every permission, differing only in reason. Log `[ProjectLifecycle] Unrecognised lifecycle value …` once per row per session. Unknown stays readable, listed, filterable ("Unknown state" filter, warning badge + banner), never managed. (§ An unknown lifecycle FAILS CLOSED)
- `canRead` is true in every state; only mutation, proposals and Missions are refused.
- Enforce at every chokepoint; re-read at side-effect time:
  - `projectAuthority.ts` reads the project row FRESH every check; no cache.
  - `toolExecutor.execute()` gates every project-scoped WRITE before dispatch (reads never gated); `resolveRegisterTarget` gates again on the ROW's project (`update_rfi` by subject has no `projectId`).
  - `AutonomousAgent.runLoopCycle` skips unmanageable projects; `observeAllProjects` filters them.
  - `intentRunner` DEFERS a Mission on a Frozen/Closed project, never ends it. Reminders still fire.
  - `actionProposals.revalidateProposal` and `communications/proposals.revalidateCommunicationProposal` re-check at apply time: the proposal EXPIRES with a truthful reason, register untouched.
- Freezing never deletes a row (thread memory, entity links, ledger survive). Provider readers keep filing mail for Frozen/Closed projects; withhold ANALYSIS (`analyzePending` defers, no cloud call) and downstream effects. The row stays `pending`; reactivation drains it via the same idempotent path (exactly-once on `(provider, external_id)` and the proposal dedupe key).
- Guards: `projectLifecycle.test.ts`, `projectLifecycleAuthority.test.ts` (injects `lifecycle: 'froze'`; every write path refuses, reads work).

### Lifecycle UI controls
- Badge `Frozen`/`Closed` (none for Active), a banner naming the Atlas consequence ("Virkja aftur" / "Opna aftur"), four confirmed transitions (Freeze / Close / Reactivate / Reopen) with optional reason in the audit trio, lifecycle filter + search on the Projects list. (§ "Frysta verkefni" appeared and vanished)
- The menu only REQUESTS (`ProjectLifecycleMenuItems({ onSelect })`); the owner renders `ProjectLifecycleDialog` as a SIBLING of the `DropdownMenu` and outside the `<Card>` (menu content unmounts; clicks bubble to the card's `onClick`).
- Toast success only when the canonical row `project_lifecycle_set` returns holds the target; a refused/failed change keeps the dialog open with the reason.
- After a transition the Projects list follows the card into the filter that now holds it (`filterHolding`), never letting it vanish from "Active".
- `Projects.tsx` loading is a first-paint gate: never `loading = true` on a `DATA_CHANGED` refresh. `ProjectDetail.loadProjectData` keeps its stale-response guard.
- Acceptance must click the real controls; `invoke('project_lifecycle_set')` proves only the Rust write. Guards: `projectLifecycleControls.test.tsx` (SHAPE guard: no dialog inside menu/popover content), `.e2e-tauri/lifecycle-ui.mjs`.

### Parked-project visibility
- `projectVisibility.ts` is a DISPLAY rule apart from authority: only `frozen` and `closed` are parked; UNKNOWN is not hidden; a finished STATUS keeps its own filters. Nothing is removed, only set aside. (§ Frozen and Closed projects are set aside)
- One app-wide switch (`useProjectVisibilityStore.showParked`) shows them; explicitly filtering to a parked project shows its rows; a project's own page shows everything (embeds pass their project); rows with no project stay visible; dropdowns keep parked projects labelled "· Fryst" / "· Lokað" (`useProjectOptionLabel`). `ParkedProjectsNotice` says how many rows were set aside and offers "Sýna þær".
- Apply to Tasks (incl. the Atlas side panel), all eight registers (rows AND every count/KPI/badge; CSV/print on Risks), Calendar, Notes, Team, Capacity, Dashboard + PM briefing, register summary, finance, deliverables, health cards.
- Proactive surfaces never count parked work whatever the switch says (`rowsOnLiveProjects`): `aiMonitor` brief/alerts, `autopilotService` stalled check, startup RFI notification, `whats_next`, daily digest, Atlas's chat snapshot (parked projects stay LISTED with state; their tasks leave the ambient summary unless on screen). Guard: `projectVisibility.test.tsx` (SHAPE guard names every cross-project view and proactive surface).

### Morning briefing
- ONE Dashboard briefing: `MorningBriefingCard`. `MorningBriefBanner` and `aiMonitor.generateMorningBrief()` are deleted; do not recreate a second. (§ The Dashboard shows ONE JARVIS morning briefing)
- `buildMorningBriefing()` returns `portfolio` (`manageableProjects`, `isOpenTask`, overdue, in-progress) from the SAME `task:list` read plus `degraded[]`; a failed read is never zero or all-clear. "Open tasks" uses `isOpenTask`; "In progress" is a separate labelled count.
- Greeting via `greetingSlotForHour` + `formatDate`/`formatTime`, never `toLocale*`; keys in both `briefing.json` locales. `morningBriefEnabled` gates rendering; `morningBriefAiSynthesis` feeds opt-in `generateBriefingFocus()` as plain text. Rendering writes nothing and calls no model.
- Monitoring is STATED, never implied: the pill reads `useAutonomousAgentStore` (`isEnabled`, `loopState`, `pauseReason`) and says "Proactive monitoring is off" or the auto/manual pause wording. Dismissal lasts for the session only. Keep stored Pulse headlines and the links to Tasks (overdue filter), Calendar, Projects and Activity; omit zero-valued chips; an empty portfolio gets one line. Guard: `morningBriefingCard.test.tsx`.

### Operating profile
- Profile facts (contract type, client disposition, phase, priority notes) are a `profile` sub-object in `projects.metadata`: no table, no migration. `project:update` replaces the whole `metadata`, so `mergeProjectProfile()` is the ONE place that reads the blob, merges the requested fields and writes it whole. Fields are free text, not enums; never decays; `planningLayer.buildUserPrompt` renders it after `DESCRIPTION`. (§ Atlas now knows each project is different — the operating profile)
- Write path is user-directed only: `ProjectProfileCard` (`ProjectBrief.tsx`) and the `update_project_profile` chat tool (`pickUpdateReference`/`resolveWriteTarget`, refuses rather than guesses). Keep it OUT of `AUTONOMOUS_TOOL_WHITELIST`. Guards: `projectProfile.test.ts`, `projectProfilePrompt.test.ts`, `updateProjectProfileTool.test.ts`.

### Recorded decisions (decision notes)
- `projectNotes.isDecisionNote()` is the ONE classifier: true only when the title begins `Ákvörðun:` or `Decision:`. A decision note is a SAVED NOTE, never an approval; infer no status, decider or date. Add no decision register, memory store or report engine (formal approval is ADR-01). (§ 2026-11-06 durable project intelligence)
- `gatherProjectBriefing()` renders `RECORDED DECISIONS — PROJECT NOTES` (title, excerpt, `[id:…]`), decision notes first; ordinary notes are counted, NOT presented as decisions; a failed note read is UNKNOWN, never "no decisions".
- `note` is an evidence source for `project_brief`, `decision_summary`, `weekly_report`, `freeform_professional`, `focused_question`: `epistemic: observed`, `sourceClass: project_evidence`, `evidenceBasis: reported_information`, `manifestEligible: true`. A decision is primary evidence: materiality 20 plus the `recorded project decision` ranking signal (weight 90), so an old decision never loses to a newer ordinary note (`projectNoteEvidence.test.ts`).
- `assistantSituation.ts` injects at most three decision notes of the project on screen; a failed read says so; an empty read says the record is empty, not that no decision was made.
- Note reads are project-scoped twice (`note_search(query, project_id)` + row check). An unresolved `list_notes`/`search_notes` reference REFUSES instead of widening to the portfolio; an empty search is refused. Frozen/Closed stay readable; creation is refused by the lifecycle gate. Guards: `projectBriefing`, `projectOverviewController`, `assistantSituation`, `visualInclusion`, `atlasDecisionCapability` tests.

### Weekly status report and durable save
- ONE generator: `generateWeeklyStatus` adds `recordedDecisions` from `ipc.note.list` + `isDecisionNote` only; another project's note never enters; failed read is `decisionsState:'failed'`. The prompt says decisions are NOT formal approvals and forbids inventing approver/date. (§ 2026-11-06 recorded decisions in the weekly status report)
- `WeeklyStatusDialog` renders an app-owned Recorded Decisions section from the report object, never model prose. Screen, Copy and Print all come from `weeklyReportPresentation.ts`; never emit `report.rawMarkdown`.
- A failed task/RFI/CO/transmittal/risk/calendar read is a named `sourceReadFailures` entry disclosed in prompt and report, never an empty register.
- **Save to Work Products** (`weeklyReportArtifact.ts`) persists the REVIEWED report: no model call, no new facts, no publication. `WeeklyStatusReport` carries `projectId` and `sources` captured in the same read, never re-read at save; `sources` map to the revision `sourceManifest` through existing `artifactService.create`/`revise`. (§ Durable weekly-report save)
- Series identity is `templateKey` `weekly_status_v1:<projectId>:<start>:<end>`: first save creates a draft, a later save appends a revision with `baseRevisionId`, an identical retry is `unchanged`; revisions are immutable. `artifact_create` checks project + template key in one `BEGIN IMMEDIATE` transaction.
- Refuse with nothing written: project mismatch, frozen/closed/finished/unrecognised project, archived series, ambiguous duplicate series, failed read-back. Save is not publish: the artifact is `draft`; `publish_artifact` stays approval-gated. Guards: `weeklyReportPresentation`, `weeklyStatusDecisions`, `weeklyReportArtifact`, `weeklyStatusConsent` tests, `weeklyStatusDialog.test.tsx`.

### Project analysis route (read-only)
- `projectOverviewRoute.ts` kind `analysis`: two or more project evidence sources (documents/Notebooks included), decided BEFORE the meeting routes; resolves the project, refuses a write turn, runs the review gather with `analysis:true` (every linked Notebook, document-led profile, 7,000-character budget). (§ 3.79.47-rc.1 — real project analysis)
- Route on the FULL message only when it is read-only and the instruction boundary authorises no write (`analysisMessage`). Write authority, grants, envelope and executor read only `authorityMessage`; a pasted document never authorises a write.
- A read is not an answer: `buildReadToolReceipt` keeps the receipt short; `buildToolFactsForModel` bounds facts (6,000/call, 24,000/turn); `get_project_overview` stays whole; full results stay in `toolCalls[].resultContent`. Successful reads are suppressed from the owner body (`buildNaturalConfirmation` asks "is this a read?" before `wasApplied()`); only refused/failed reads surface. The follow-up gets 4,096 tokens with the tool-free Atlas identity.
- The visible answer is the synthesis; the register inventory is collapsed diagnostics, never appended to the analysis bubble.
- `claimCheck` family `read_only`: a completed-change claim is corrected but never asks the user to select a record. No-write fences: `eingöngu yfirferð`, `aðeins lestur`, `read only`, `change nothing`; a negated partial object ("Ekki búa til gátlista ennþá") is NOT a blanket no-write.
- `evidence/collect.ts` reads EVERY linked Notebook with real text; the answer carries an app-authored coverage block and `coverage_sources` (`project_specific` / `linked_notebook_only`) also goes in the model packet.
- `reviewAnalysis.ts`: statements split `supported_fact` / `possible_issue` / `uncertainty` / `suggested_follow_up`; cite only selected ids; withhold completed-change and date/approval assertions; Icelandic headings; forced native function `atlas_project_analysis`, reasoning disabled, one bounded retry; validation is the authority. `MAX_PROJECT_ANALYSIS_STATEMENTS` 12, summary 700, ~800-1,200 words; a register dump is a failure. Citations are `[1]`, `[2]` with one `Heimildir` key.
- A read-only search persists nothing: `progressiveSearch` `persist` follows `mutationPolicy.projectWritesAllowed` (also `fetch_inbox`); results carry `provider:` ids, are not citable until an authorised save, and the reply says "read but not saved". The analysis route never calls a mailbox tool.
- Guards: `projectAnalysisRoute|Quality|Relevance|Evidence|Synthesis|Accuracy.test.ts`, `assistantProgressiveSearch.test.ts`.

### Source truth and claim basis
- Linked is not provenance: a linked document becomes `project_evidence` only when its own name/text names THIS project (analysis only; artifact provenance keeps its fail-closed class). Linked-only stays coverage (`manifestEligible:false`). Generic guidance (`Reglur og upplýsingar`) is reference, never project evidence; other projects' Notebooks are excluded from the freshness corpus. (§ 3.79.48-rc.1, 3.79.49-rc.1)
- A task status or due date is not a physical start: `physicalWork.ts` accepts a positive past/perfect assertion only; keep a statement only when the CITED passage states a physical start, else withhold and say execution is unverified. The scanner loop MUST advance (a non-advancing regex hung the renderer): keep the loop guard and termination test.
- A reconciliation count is a matching hypothesis: a `supported_fact` with a number plus absence wording (`vantar` / `missing` / `óskráð`) becomes `possible_issue`; never write "N tasks are missing" or `verulegur skráningargalli`; render the caveat "candidates for review, not proof that a task is missing". `ReviewReconciliationScope` (meeting count, dates, totals) travels in packet, caveat and validator; a total attributed to one meeting while several were considered is withheld.
- `assessSourceFreshness` renders a `VANTANDI EÐA ÚRELAR HEIMILDIR` block from revision/wall/phase tokens of project-specific drawings. Old drawing names are not current design truth; with no newer approved drawing, say the baseline is unverified. Keep distinct scopes distinct (V01 full demolition vs V02/V03 openings).
- Meeting freshness comes from the date in the document NAME (`…-20261103…`), never ingest time. The gather carries `latest_meeting_document` + `newest_register_meeting_date`; when the document is newer, say the register is INCOMPLETE.
- Every statement carries an app-derived `basis`: `verified_source_fact`, `inference`, `open_question`, `missing_or_outdated_source`, from its rendered section (under `ATRIÐI SEM ÞARF AÐ SKOÐA` never a verified fact). A citation id is not semantic proof; the validator checks the cited passage. An overstating model summary is replaced by an application-authored one; app-authored physical and freshness blocks render even if the model fails.

### Project-scoped mailbox review (3.79.50; `docs/ONE_ATLAS_EMAIL_PROJECT_WORKFLOW.md`)
- `fetch_inbox` and `review_communications` are PROJECT reads in `atlasRuntime/toolScope.ts` (take `projectId`); never PORTFOLIO, or the egress gate refuses before the handler runs. Project-scoped `fetch_inbox` keeps only messages `projectTextMatch` places on the project (strong match filed, token-only stays `unresolved`, unrelated mail never returned/stored). `review_communications` takes `projectId` + `windowDays` (21-day default) and analyses only that project's pending queue.
- `projectCodeToken()` matches the leading project code as a whole word; a 1-2 letter suffix (`G9b`) is a scope variant of `G9` unless a real project owns that code (see `communications-and-outlook.md`); `projectSearchTerms` makes number/code/name words provider passes. Assign nothing without evidence; never rewrite historical rows. `apply_workflow_proposals` applies only a task set from `propose_canonical_records`; communications proposals are approved in Project Intelligence.

## Known limitations
- Decision classification is title-based: an unmarked note is not a decision. Acceptance was single-corpus, not general live-model quality; a project review pages the mail window and the answer must state what remains queued. OpenRouter, Gemini Direct, Local and Telegram were not live-verified for this workflow.
- Per-statement cap: the 3.79.48 text says 320, but `MAX_PROJECT_ANALYSIS_STATEMENT_CHARS` is 380 in `reviewAnalysis.ts`; treat code as current and verify before changing.
- Dropped as superseded: "Unknown is Active" (3.66.0); the profile's Minni / `RECENT ATLAS DECISIONS` injection (`atlas_memory` is legacy read-only); statement cap 18.
