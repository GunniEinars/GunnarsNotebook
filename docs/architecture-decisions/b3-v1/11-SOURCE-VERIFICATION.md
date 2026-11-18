# 11 - Source Verification Ledger

> **STATUS: EVIDENCE RECORD.** This document records what was read at the baseline, what was
> measured, what was corrected, and what was **not** run. It is not an implementation and not a
> certification.
>
> **APPROVED B2 BASELINE:** `404f418f8ed1e599300df372f5ed923af403be94`
> (`feat(atlas): B2 authorization, isolation and Clear-lifecycle closure`), branch
> `feat/atlas-b2-project-intelligence`.
>
> **Method:** read-only `git`, `Get-Content`, `Select-String`, `Get-ChildItem` and a read-only
> PowerShell regex count. No build, test, native harness, provider call, installer, migration,
> database open or production write was performed.

---

## 1. Baseline vs working tree

The repository is **dirty** at the baseline:

- 7 tracked documentation files are modified (`AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, `README.md`,
  `docs/ATLAS_B2_PROJECT_INTELLIGENCE.md`, `docs/ATLAS_RUNTIME_CURRENT_STATE.md`,
  `release-archive/v3.79.37-rc/RELEASE_CANDIDATE_MANIFEST.md`);
- the decision and discovery packages are untracked;
- numerous untracked acceptance/release paths exist.

**Consequence:** source facts below are read from the working tree at `404f418` (the source is not
among the modified tracked files). Documentation facts are from the working tree and are labelled as
such. The reviewed package's line numbers were also "baseline working tree"; this ledger re-derived
the ones this package relies on. Do not treat an uncommitted doc as a committed architecture fact.

---

## 2. Measured facts

| Fact | Measurement | Class |
|---|---|---|
| HEAD | `404f418f8ed1e599300df372f5ed923af403be94` | PROVEN |
| Schema version | `PRAGMA user_version = 42` (v42 block `database.rs:2753-2842`, stamp at 2841) | PROVEN |
| Advertised chat tools | **128** unique `name:` entries; `getChatTools()` returns `CHAT_TOOLS` | PROVEN |
| Local tools | **105** unique names in `LOCAL_TOOL_NAMES`; all 105 are in the catalogue | PROVEN |
| Cloud-only tools | **23** (128 - 105) | PROVEN (derived) |
| ProjectDetail tabs | **23** `<TabsTrigger value="...">` | PROVEN |
| Root doc lines | `AGENTS.md` 5,974; `CLAUDE.md` 6,037; `GEMINI.md` 5,514 | PROVEN (working tree) |
| Root doc diffs | 1,501 / 650 / 923 lines | PROVEN (working tree) |
| `AiAuditPanel.tsx` | absent | PROVEN |
| `AiActionsPanel.tsx` | present (`:235`) | PROVEN |
| `sha2` dependency | `src-tauri/Cargo.toml:82` (`sha2 = "0.10"`) | PROVEN |
| `rusqlite` | `0.32.1`, bundled | PROVEN |
| Release archive manifests | `release-archive/v3.79.36/` and `v3.79.37/` exist | PROVEN |

---

## 3. Proposal subsystem

| Claim | Source | Class |
|---|---|---|
| Table v35 with `dedupe_key TEXT NOT NULL` and a UNIQUE index | `database.rs:2211-2236` | PROVEN |
| v36 adds `source_kind`, `source_communication_id`, `evidence_text` | `database.rs:2327-2329`; stamp 2340 | PROVEN |
| Struct fields and `map_proposal` named-column reads | `proposals.rs:37-118` | PROVEN |
| Create validates only `mission` / `communication` | `proposals.rs:133-151` | PROVEN |
| Caller-supplied `dedupeKey` accepted; loose fallback otherwise | `proposals.rs:152-163` | PROVEN |
| `evidence_text` truncated to 500 chars | `proposals.rs:182-186` | PROVEN |
| `INSERT OR IGNORE`, then fetch by `dedupe_key` | `proposals.rs:198-213` | PROVEN |
| `atlas_proposal_list` supports `source_kind` and escaped `dedupe_prefix` | `proposals.rs:231-290` | PROVEN |
| `claim` CAS `pending -> approved` | `proposals.rs:295-304` | PROVEN |
| `mark_applied` `approved -> applied` | `proposals.rs:307-315` | PROVEN |
| `mark_failed` `approved -> failed` | `proposals.rs:318-326` | PROVEN |
| `deny` `pending -> denied` | `proposals.rs:329-336` | PROVEN |
| `expire` `pending|approved -> expired` | `proposals.rs:359-367` | PROVEN |
| `atlas_proposal_create` is the only create command; no meeting source | `proposals.rs:133-214` | PROVEN |
| `ipc.atlasProposal` exposes create/get/list/claim/mark/deny/expire | `ipc.ts` atlasProposal block | PROVEN |

**Correction:** the reviewed package cited `database.rs:2229` for `evidence_text`. The actual column
is at **2329** (v36); 2229 is `failure_reason` (v35). This package uses 2327-2329.

---

## 4. Apply, authority and approval

| Claim | Source | Class |
|---|---|---|
| `revalidateProposal` branches on communication, then Mission; no meeting branch | `actionProposals.ts:190-249` | PROVEN |
| `approveAndApplyProposal` revalidates, claims, executes, checks `wasApplied`, marks applied/failed | `actionProposals.ts:265-385` | PROVEN |
| The catch after `claim()` does **not** `markFailed` | `actionProposals.ts:381-384` | PROVEN |
| Authority is `createSystemAuthority({subsystem:'approved-proposal', projectId, tools:[toolName], oneShot, boundArgs})` | `actionProposals.ts:294-319`; `mutationAuthority.ts:296-316` | PROVEN |
| `correlationId` is `communication:<id>` or the commitment id; no meeting branch | `actionProposals.ts:313-318` | PROVEN |
| `describeProposal` has only Mission/communication labels | `actionProposals.ts:419-424` | PROVEN |
| `proposalTaskTitle`/`Due` read the frozen args | `actionProposals.ts:426-443` | PROVEN |
| `wasApplied` treats `notApplied`/`isError`/`skipped` and the refusal sentence as not applied | `toolOutcome.ts:44-58` | PROVEN |
| Gated high-impact tools are `folder_delete`, `folder_write_file`, `folder_create_directory`, `publish_artifact`, `delete_*`, and `sync_calendar` when `preview:false` | `humanApproval.ts:65-78, 103-127` | PROVEN |
| `originRequiresHumanApproval` returns true for `chat`, `autonomous`, `playbook`, `workflow-rule`; **not** `approved-proposal` | `humanApproval.ts:138-149` | PROVEN |
| Executor `mustApprove` is false for `approved-proposal` unless a grant is supplied | `toolExecutor.ts:4713-4728` | PROVEN |
| Executor cancellation checks at the tool boundary and before a write | `toolExecutor.ts:4464-4469, 4733-4736` | PROVEN |
| `apply_` is not a write prefix; `apply_workflow_proposals` is named | `writePredicate.ts:46-76, 78-136` | PROVEN |
| `PROJECT_WRITE` names `apply_workflow_proposals`; `SIDE_EFFECT_READS` names `propose_canonical_records` | `toolScope.ts:80, 109, 125, 327` | PROVEN |

**Correction:** the reviewed package's ADR-03 claimed the high-impact gate "still applies" to an
approved proposal. It does not. This package states the truth and constrains v1 to a non-gated tool.

---

## 5. Decision tracker and V-10

| Claim | Source | Class |
|---|---|---|
| `decisionActionTracker` is an in-memory map mirrored to `app_state`, constructed at import and reading localStorage | `decisionActionTracker.ts:56-57, 444-477` | PROVEN |
| `addDecision` stores text, random `dec_...` id, `meetingId` | `decisionActionTracker.ts:74-99` | PROVEN |
| `addDecisionsFromAnalysis` maps through `addDecision` | `decisionActionTracker.ts:104-112` | PROVEN |
| `supersedeDecision` appends ` (SÍÐAR BREYTT: ...)` and does not link | `decisionActionTracker.ts:130-142` (suffix at 136) | PROVEN |
| `getDecisions` requires a project id; no enumerate-all API | `decisionActionTracker.ts:115` | PROVEN |
| The only production writer is `processMeetingNoteWithAI` | `aiIntegration.ts:76-119`; caller `toolExecutor.ts:5502` | PROVEN |
| `create_note` defers that writer 45-60 s behind a keyword gate | `toolExecutor.ts:5388, 5472-5529` | PROVEN |
| The accented keywords in that gate are mojibake (`mÃ¶tun`, `viÃ°tÃ¶k`, `atkvaÃ°i`, `aÃ°gerÃ°`) and do not match Icelandic input; `fundur`/`meeting` still trigger | `toolExecutor.ts:5475-5487` | PROVEN |
| The writer increments counts, writes decisions/actions and updates the brief | `aiIntegration.ts:93, 97, 99, 104, 107, 111, 112` | PROVEN |
| The `meetingId` passed is the **note** id from `note:create` | `toolExecutor.ts:5502-5507`; `aiIntegration.ts:97` | PROVEN |
| The local extractor is staged/local (Ollama) | `meetingNoteProcessor.ts:69+` | PROVEN |
| `processMeetingNoteWithAI` has no production caller other than the deferred block | caller search | PROVEN |
| `phase2-e2e.test.ts:33-57` "tests" the fire-and-forget writer by matching a literal against a regex | `phase2-e2e.test.ts:33-57` | PROVEN (vacuous) |

**Correction:** the reviewed package's ADR-01 cited `decisionActionTracker.ts:444-470` for
`supersedeDecision`; the function is at 130-142 and 444-470 is the storage helpers.

---

## 6. Meeting source

| Claim | Source | Class |
|---|---|---|
| `meeting_minutes` has a stable id, nullable `project_id`, `data` JSON, `updated_at` | v21 migration (`database.rs` MEETING_MINUTES_V21_MIGRATION) | PROVEN |
| `meeting_minutes_update` replaces `data` whole, bumps `updated_at`, has no CAS | `registers.rs:2132-2161` | PROVEN |
| The executor's `baseUpdatedAt` is a renderer-side comparison | `toolExecutor.ts:9718-9729` | PROVEN |
| `coerceItem` assigns `i-${Math.random()}` | `meetingMinutesTypes.ts:396-405` | PROVEN |
| Legacy arrays become `i-d{n}` / `i-a{n}` by index | `meetingMinutesTypes.ts:331-352` | PROVEN |
| `formatMinutesForModel` prints items without ids | `meetingMinutesService.ts:522-593` | PROVEN |
| `rawMinutesData` exposes the raw blob | `meetingMinutesEdit.ts:249` | PROVEN |
| `normaliseMinutesText` lowercases, folds dashes, collapses whitespace | `meetingMinutesEdit.ts:30-36` | PROVEN |
| `resolveMinutesTarget` resolves by id/title/date | `meetingMinutesEdit.ts:74` | PROVEN |
| `applyMinutesPatch` accepts exactly one of id/itemNo/index | `meetingMinutesEdit.ts:304, 323-345` | PROVEN |
| `MeetingMinutesDialog.handleSave` writes `{...data, language}` and drops `atlasAnalysis` | `MeetingMinutesDialog.tsx:476-490` | PROVEN |
| `createTaskFromAtlas` sends `assignedTo` | `MeetingMinutesDialog.tsx:437-445` (444) | PROVEN |
| `createItemTask` calls `task:create` directly | `MeetingMinutesDialog.tsx:453-470` | PROVEN |
| `MeetingIntelligence.createTaskFromActionItem` calls `task:create` directly and uses `assignee` | `components/project/MeetingIntelligence.tsx:295-307` (303) | PROVEN |
| `resolveCommunicationDate` resolves against a supplied reference | `communications/dates.ts:143` | PROVEN |
| `taskStatus.isOpenTask` / `TASK_PRIORITIES` | `taskStatus.ts:39, 285` | PROVEN |

**Correction:** the review's D-04 citation `entities.rs:855-862` is the metadata/INSERT, not the
`assignee` read. The read is at 777-780.

---

## 7. Tasks

| Claim | Source | Class |
|---|---|---|
| `task_create` reads `assignee` | `entities.rs:777-780` | PROVEN |
| `task_create` stores `metadata` from the payload | `entities.rs:855-858` | PROVEN |
| `task_create` INSERT passes `[]` for dependencies and tags (despite parsing them) | `entities.rs:861-862` | PROVEN |
| `task_create` returns the `Task` row | `entities.rs:865` | PROVEN |
| `task_update` preserves `metadata` when the key is absent | `entities.rs:1151` | PROVEN |
| `task_get` exists and returns the row (with metadata) | `entities.rs:919`; `main.rs:576` | PROVEN |
| `map_task_row` reads metadata | `entities.rs:894-915` | PROVEN |
| `create_task` maps `task_name`/`deadline`, resolves the project, filters model-inferred fields, normalises dates/status, checks duplicates, calls `task:create` | `toolExecutor.ts:5107-5224` | PROVEN |
| `resolveTargetProject` re-checks the resolved project against the execution context's authority (`projectAuthorityRefusal`) | `toolExecutor.ts:3112-3141` | PROVEN |
| `create_task` returns `metadata.createdId` | `toolExecutor.ts:5239-5244` | PROVEN |
| The duplicate check is exact + fuzzy, open tasks only, best effort (a thrown `task:list` falls through) | `toolExecutor.ts:5165-5222` | PROVEN |
| `dropModelInferredFields` keeps supplied values when there is no user message (`DERIVED_FROM_CANONICAL_STATE`) | `mutationProvenance.ts:279-318` | PROVEN |
| `recoverTitle` returns the title unchanged with no user message | `toolExecutor.ts` `recoverTitle` | PROVEN |
| `create_artifact_tasks` uses `metadata.createdId` / `skipped.existingId` as its per-item result precedent | `toolExecutor.ts:7134-7240` | PROVEN |

**Consequence recorded in ADR-03:** because the approved-proposal apply passes no `rawUserMessage`,
the frozen assignee/date are classified `DERIVED_FROM_CANONICAL_STATE` and are **kept** by
`create_task`. This is why evidence-backed fields survive the executor; the reviewed package did not
state it.

---

## 8. B3 contract module

| Claim | Source | Class |
|---|---|---|
| The module is a contract only; the executor does not import it | header + import search | PROVEN |
| `MeetingProposalSource` has `meetingId`, `itemId`, `quote` | `b3Proposals.ts:48-55` | PROVEN |
| Dedupe keys are `meeting|kind|...`; creates omit meeting/item | `b3Proposals.ts:145-171` | PROVEN |
| `fieldEvidence` is enforced only inside `update_task` | `b3Proposals.ts:222-237` | PROVEN |
| The cross-meeting test asserts equality | `projectIntelligenceB3.test.ts:138-146` | PROVEN |
| Report-only kinds are `record_decision` / `milestone_impact` | `b3Proposals.ts:99-110` | PROVEN |
| Dedupe/supersede is a client-side loop | `b3Proposals.ts:275-311` | PROVEN |

---

## 9. Conversation and Telegram

| Claim | Source | Class |
|---|---|---|
| `conversation_save` omits `history_summary` | `knowledge.rs:1746-1770` | PROVEN |
| `conversation_load` omits `history_summary` and returns `Ok(null)` for no row | `knowledge.rs:1774-1799` | PROVEN |
| The renderer calls `ai:getConversation` twice | `agentController.ts:6926, 6928` | PROVEN |
| `ai:getConversation` maps to `conversation_load` | `tauriAdapter.ts:261` | PROVEN |
| Telegram's action path verifies the execution claim | `api_server.rs:842` | PROVEN |
| Telegram's chat turn resolves the local backend | `api_server.rs:366-459` | PROVEN |
| `AiActionsPanel` exists; `AiAuditPanel` does not | component check | PROVEN |

---

## 10. Documentation facts

| Claim | Source | Class |
|---|---|---|
| Root files claim to be the source and to mirror each other | `AGENTS.md:3-4`, `CLAUDE.md:3-4`, `GEMINI.md:3-4` | PROVEN (working tree) |
| 1,501 / 650 / 923 line differences | `Compare-Object` | PROVEN (working tree) |
| `docs/PROJECT_RULES.md:6` claims precedence | direct read | PROVEN |
| `docs/PROJECT_CONTEXT.md:4-8` claims to be up-to-date while saying it predates Atlas | direct read | PROVEN |
| `docs/ARCHITECTURE.md` and `docs/PROJECT_DOCTRINE.md` do not exist | `Test-Path` | PROVEN |
| `release-archive/v3.79.36` and `v3.79.37` manifests exist | `Test-Path` | PROVEN |

---

## 11. Corrections to the reviewed package (consolidated)

| # | Reviewed claim | Corrected fact |
|---|---|---|
| 1 | `evidence_text` at `database.rs:2229` | 2329 |
| 2 | 127 tools / 104 local | 128 / 105 (23 cloud-only) |
| 3 | 19 project tabs | 23 |
| 4 | `supersedeDecision` at `decisionActionTracker.ts:444-470` | 130-142 |
| 5 | `getContext` tries `conversation:get` | `ai:getConversation` (`tauriAdapter.ts:261`) |
| 6 | The high-impact gate "still applies" to an approved proposal | It does not; `approved-proposal` is exempt |
| 7 | D-04 `assignee` read at `entities.rs:855-862` | 777-780; 855-862 is metadata/INSERT |
| 8 | `AiAuditPanel` is the audit surface | `AiActionsPanel` exists; `AiAuditPanel` does not |
| 9 | Telegram "never runs `checkTurnClaim`" | `api_server.rs:842` verifies the execution claim |
| 10 | A simple `ord:` + text hash is a stable identity | It is not, for duplicate text or the first save; this package uses the content anchor + locator |
| 11 | Supersede may expire `pending` **and** `approved` | Only `pending`; `approved` returns `conflict` |
| 12 | The package mixes baseline and working-tree facts | Source facts are labelled at HEAD; docs are labelled working tree |

---

## 12. What was NOT run

- No `npm test`, `npm run test:e2e`, `npm run test:e2e:tauri`, `cargo test`, `npm run gen:bindings`,
  `npm run build`, `build.ps1` or installer.
- No native WebView2 harness; no built binary.
- No live provider, mailbox, calendar or Telegram call.
- No migration drill, backup/restore drill or production database open.
- No installer/upgrade verification.
- No root instruction file edit.

Every runtime claim in this package is therefore **NOT VERIFIED** unless it is explicitly marked as
an observed source fact.

---

## 13. Commands used (read-only)

```text
git status --short
git log --oneline -3
git rev-parse HEAD
Get-Content / Select-String over the cited source files
Get-ChildItem over src/renderer, docs, release-archive
A read-only PowerShell regex count of toolSchemas.ts
A read-only PowerShell line count / Compare-Object over AGENTS.md, CLAUDE.md, GEMINI.md
Test-Path for the docs and archive paths
```

No command wrote to the repository except the creation of this package's documentation files.

---

## 14. Evidence label rules

- **PROVEN** - read directly in the cited source, schema, SQL or test at the baseline.
- **INFERRED** - a conclusion drawn from the source shape, not executed end-to-end.
- **NOT VERIFIED** - needs a built binary, native harness, live provider, real mailbox, restart or
  installer that this pass did not run.
- A test that asserts a hand-written literal is **not** evidence (see `phase2-e2e.test.ts:33-57`).
- A mock that disagrees with its command is **not** evidence; the Rust command is the source.
