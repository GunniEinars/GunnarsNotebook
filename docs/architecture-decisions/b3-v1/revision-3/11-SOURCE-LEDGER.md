# 11 - Source Verification Ledger (Revision 3)

> **STATUS: EVIDENCE RECORD.** This document records what was read at the baseline, what was
> corrected, and what was **not** run. It is not an implementation and not a certification.
>
> **Baseline:** `404f418f8ed1e599300df372f5ed923af403be94`
> (`feat(atlas): B2 authorization, isolation and Clear-lifecycle closure`), schema **42**.
>
> **Method:** read-only `git`, `Get-Content`, `Select-String`, `Get-ChildItem` and read-only regex
> counts. No build, test, native harness, provider call, installer, migration, database open or
> production write was performed.

---

## 1. Baseline vs working tree

The repository is **dirty** at the baseline:

- 7 tracked documentation files are modified (`AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, `README.md`,
  `docs/ATLAS_B2_PROJECT_INTELLIGENCE.md`, `docs/ATLAS_RUNTIME_CURRENT_STATE.md`,
  `release-archive/v3.79.37-rc/RELEASE_CANDIDATE_MANIFEST.md`);
- the architecture-decision/discovery packages are untracked;
- numerous untracked acceptance/release paths exist.

**Consequence:** source facts below are read from the working tree at `404f418` (the source is not
among the modified tracked files). Documentation facts are from the working tree and are labelled as
such. Do not treat an uncommitted doc as a committed architecture fact.

---

## 2. Measured facts

| Fact | Measurement | Class |
|---|---|---|
| HEAD | `404f418f8ed1e599300df372f5ed923af403be94` | PROVEN |
| Schema version | `PRAGMA user_version = 42` (v42 block; previous packages measured it) | PROVEN |
| Advertised chat tools | **128** unique `name:` entries; `getChatTools()` returns `CHAT_TOOLS` | PROVEN (revision-2 measurement; not re-counted in this pass) |
| Local tools | **105** unique names in `LOCAL_TOOL_NAMES` | PROVEN (revision-2 measurement; not re-counted) |
| Cloud-only tools | **23** (128 - 105) | PROVEN (derived) |
| ProjectDetail tabs | **23** `<TabsTrigger value="...">` | PROVEN (revision-2 measurement) |
| `sha2` dependency | `src-tauri/Cargo.toml:82` (`sha2 = "0.10"`) | PROVEN |
| `rusqlite` | `0.32.1`, bundled | PROVEN (`Cargo.toml:36`) |
| SQLite journal/sync | `journal_mode = WAL`, `synchronous = NORMAL` | PROVEN (`database.rs:396-397`) |
| `with_transaction` | `BEGIN IMMEDIATE` / `COMMIT` / `ROLLBACK` on the held guard | PROVEN (`database.rs:3008-3027`) |

**Correction:** the earlier package said 127/104; revision 2 corrected it to 128/105/23. This pass
did not re-run the count, so the number is inherited and labelled as such. A future implementation
acceptance must regenerate it from source.

---

## 3. Proposal subsystem

| Claim | Source | Class |
|---|---|---|
| Table v35 with `dedupe_key TEXT NOT NULL` and a UNIQUE index | `database.rs:2211-2236` | PROVEN |
| v36 adds `source_kind`, `source_communication_id`, `evidence_text` | `database.rs:2327-2329` | PROVEN |
| `map_proposal` named-column reads | `proposals.rs:94-118` | PROVEN |
| `atlas_proposal_create` validates only `mission`/`communication`; caller `dedupeKey`; `INSERT OR IGNORE`; select by key without a status check | `proposals.rs:133-214` | PROVEN |
| `evidence_text` truncated to 500 chars | `proposals.rs:182-186` | PROVEN |
| `atlas_proposal_list` supports `source_kind` and escaped `dedupe_prefix`; limit 1-200; no meeting filter | `proposals.rs:231-290` | PROVEN |
| `claim` CAS `pending -> approved` | `proposals.rs:295-304` | PROVEN |
| `mark_applied` `approved -> applied` | `proposals.rs:307-315` | PROVEN |
| `mark_failed` `approved -> failed` | `proposals.rs:318-326` | PROVEN |
| `deny` `pending -> denied` | `proposals.rs:329-336` | PROVEN |
| `expire` `pending|approved -> expired` | `proposals.rs:359-367` | PROVEN |
| `atlas_proposal_create` is the only create command; no meeting source | `proposals.rs:133-214` | PROVEN |

---

## 4. Apply, authority and approval

| Claim | Source | Class |
|---|---|---|
| `revalidateProposal` branches on communication, then Mission; no meeting branch | `actionProposals.ts:190-249` | PROVEN |
| `approveAndApplyProposal` revalidates, claims, executes, checks `wasApplied`, marks applied/failed | `actionProposals.ts:265-385` | PROVEN |
| The catch after `claim()` does **not** `markFailed` | `actionProposals.ts:381-384` | PROVEN |
| The `expire`/`claim`/`markApplied` booleans are ignored | `actionProposals.ts:275, 280, 353` | PROVEN |
| Authority is `createSystemAuthority({subsystem:'approved-proposal', projectId, tools:[toolName], oneShot, boundArgs})` | `actionProposals.ts:294-319`; `mutationAuthority.ts:296-317` | PROVEN |
| `correlationId` is `communication:<id>` or the commitment id; no meeting branch | `actionProposals.ts:313-318` | PROVEN |
| `describeProposal` has only Mission/communication labels | `actionProposals.ts:419-424` | PROVEN |
| `wasApplied` treats `notApplied`/`isError`/`skipped` and the refusal sentence as not applied | `toolOutcome.ts:44-58` | PROVEN |
| Gated high-impact tools are `folder_delete`, `folder_write_file`, `folder_create_directory`, `publish_artifact`, `delete_*`, and `sync_calendar` when `preview:false` | `humanApproval.ts:65-78, 103-127` | PROVEN |
| `originRequiresHumanApproval` returns true for `chat`, `autonomous`, `playbook`, `workflow-rule`; **not** `approved-proposal` | `humanApproval.ts:138-149` | PROVEN |
| Executor `mustApprove` is false for `approved-proposal` unless a grant is supplied | `toolExecutor.ts:4716-4731` | PROVEN |
| Executor sandbox gate blocks every write when `aiTrustLevel === 'sandbox'` | `toolExecutor.ts:4488-4500` | PROVEN |
| Executor cancellation checks at the tool boundary and before a write | `toolExecutor.ts:4464-4469, 4733-4736` | PROVEN |
| `apply_` is not a write prefix; `apply_workflow_proposals` is named | `writePredicate.ts:46-76, 78-136` | PROVEN |

---

## 5. Decision tracker and V-10

| Claim | Source | Class |
|---|---|---|
| `decisionActionTracker` is an in-memory map mirrored to `app_state`, constructed at import and reading localStorage | `decisionActionTracker.ts:56-57, 444-477` | PROVEN |
| `addDecision` stores text, random id, `meetingId` | `decisionActionTracker.ts:74-99` | PROVEN |
| `supersedeDecision` appends ` (SÍÐAR BREYTT: ...)` | `decisionActionTracker.ts:130-142` | PROVEN |
| `getDecisions` requires a project id; no enumerate-all API | `decisionActionTracker.ts:115` | PROVEN |
| The only production writer is `processMeetingNoteWithAI` | `aiIntegration.ts:76-119`; caller `toolExecutor.ts:5502` | PROVEN |
| `create_note` defers that writer 45-60 s behind a keyword gate | `toolExecutor.ts:5388, 5472-5529` | PROVEN |
| The gate keywords are valid UTF-8: `fundur`, `meeting`, `mötun`, `viðtök`, `atkvaði`, `decision`, `action`, `aðgerð`, `agenda` | `toolExecutor.ts:5475-5485` | **PROVEN; the earlier mojibake claim is FALSE** |
| The writer increments counts, writes decisions/actions and updates the brief | `aiIntegration.ts:93, 97, 99, 104, 107, 111, 112` | PROVEN |
| The `meetingId` passed is the **note** id from `note:create` | `toolExecutor.ts:5502-5507`; `aiIntegration.ts:97` | PROVEN |
| `processMeetingNoteWithAI` has no production caller other than the deferred block | caller search | PROVEN |
| `phase2-e2e.test.ts:33-57` "tests" the writer by matching a literal against a regex | `phase2-e2e.test.ts:33-57` | PROVEN (vacuous) |

**Correction (C-23):** the earlier package's claim that the accented keywords are mojibake and do
not match Icelandic input is **false**. The source is valid UTF-8 and the gate matches Icelandic.
The earlier claim appears in revision 2 `02-ADR-01-DECISION-MODEL.md` §4.1,
`09-REVIEW-FINDING-DISPOSITION.md` N2-16 and `11-SOURCE-VERIFICATION.md` §5; this revision
supersedes it for decision purposes and leaves the old text as history. The P-1 requirement is still
valid because the writer is unapproved, uncancellable, lifecycle-unaware and unverified — not
because of encoding. The separate mojibake in `cloudConsent.ts`/`agent.ts` (D-10) is a different
finding and is not corrected here.

---

## 6. Meeting source

| Claim | Source | Class |
|---|---|---|
| `meeting_minutes` has a stable id, nullable `project_id`, `data` JSON, `updated_at` | `database.rs:111-142` | PROVEN |
| `meeting_minutes_update` replaces `data` whole, bumps `updated_at`, can change `project_id`, has no CAS | `registers.rs:2132-2161` | PROVEN |
| The executor's `baseUpdatedAt` is a renderer-side comparison | `toolExecutor.ts:9718-9729` | PROVEN |
| `coerceItem` assigns `i-${Math.random()}` | `meetingMinutesTypes.ts:396-406` | PROVEN |
| Legacy arrays become `i-d{n}` / `i-a{n}` by index | `meetingMinutesTypes.ts:331-352` | PROVEN |
| `MeetingItem` has `topic`, `content`, `actionBy`, `dateRequired` | `meetingMinutesTypes.ts:29-37` | PROVEN |
| `formatMinutesForModel` prints `itemNo`+`topic`, content, actionBy/dateRequired | `meetingMinutesService.ts:550-565` | PROVEN |
| `rawMinutesData` exposes the raw blob | `meetingMinutesEdit.ts:249-259` | PROVEN |
| `normaliseMinutesText` lowercases, folds dashes, collapses whitespace | `meetingMinutesEdit.ts:30-36` | PROVEN |
| `resolveMinutesTarget` resolves by id/title/date | `meetingMinutesEdit.ts:74` | PROVEN |
| `applyMinutesPatch` accepts exactly one of id/itemNo/index | `meetingMinutesEdit.ts:304, 323-345` | PROVEN |
| `MeetingMinutesDialog.handleSave` writes `{...data, language}` and drops `atlasAnalysis` | `MeetingMinutesDialog.tsx:476-490` | PROVEN |
| `createTaskFromAtlas` sends `assignedTo` | `MeetingMinutesDialog.tsx:437-445` (444) | PROVEN |
| `createItemTask` calls `task:create` directly and uses `actionBy`/`dateRequired` | `MeetingMinutesDialog.tsx:453-470` | PROVEN |
| `MeetingIntelligence.createTaskFromActionItem` calls `task:create` directly and uses `assignee` | `MeetingIntelligence.tsx:295-307` (303) | PROVEN |
| `resolveCommunicationDate` resolves against a supplied reference | `communications/dates.ts:143` | PROVEN |
| `containsHedging` exists | `communications/findings.ts:261` | PROVEN |

---

## 7. Tasks

| Claim | Source | Class |
|---|---|---|
| `tasks` has `metadata TEXT DEFAULT '{}'`, no source/link column | `database.rs:483-503` | PROVEN |
| `task_create` reads `assignee` | `entities.rs:777-780` | PROVEN |
| `task_create` stores `metadata` from the payload | `entities.rs:855-858` | PROVEN |
| `task_create` INSERT passes `[]` for dependencies and tags | `entities.rs:861-862` | PROVEN |
| `task_create` returns the `Task` row | `entities.rs:865` | PROVEN |
| `task_update` replaces `metadata` when the key is present | `entities.rs:1151` | PROVEN |
| `task_update` does not write a source/link column | `entities.rs:1161-1180` | PROVEN (the column does not exist at the baseline) |
| `task_get` exists and returns the row (with metadata) | `entities.rs:919`; `main.rs:576` | PROVEN |
| `map_task_row` reads positional columns 0-18 | `entities.rs:894-915` | PROVEN |
| `EditTaskDialog` sends a bare `metadata: { attachments }` | `EditTaskDialog.tsx:235` | PROVEN |
| `CreateTaskDialog` also sends `metadata` | `CreateTaskDialog.tsx:233, 246` | PROVEN |
| `create_task` maps `task_name`/`deadline`, resolves the project, filters model-inferred fields, normalises dates/status, checks duplicates, calls `task:create` | `toolExecutor.ts:5107-5224` | PROVEN |
| `create_task` returns `metadata.createdId` | `toolExecutor.ts:5239-5244` | PROVEN |
| `create_task` duplicate check is exact + fuzzy, open tasks only, best effort | `toolExecutor.ts:5165-5222` | PROVEN |
| `parseNaturalLanguageDate` accepts a number or ISO string and returns epoch ms | `toolExecutor.ts:3322-3380` | PROVEN |
| `dropModelInferredFields` keeps supplied values when there is no user message | `mutationProvenance.ts:279-318` | PROVEN |

**Consequence for the contract:** the approved-proposal apply passes no `rawUserMessage`, so the
frozen assignee/date are classified `DERIVED_FROM_CANONICAL_STATE` and are kept by `create_task`.
The evidence-backed fields survive the executor. This is why the frozen values can be verified in
the transaction.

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

## 9. Database transaction and durability

| Claim | Source | Class |
|---|---|---|
| `database::execute` takes the global connection mutex | `database.rs:2997-3003` | PROVEN |
| `with_transaction` uses `BEGIN IMMEDIATE`, the held guard, `COMMIT`/`ROLLBACK` | `database.rs:3008-3027` | PROVEN |
| WAL + `synchronous = NORMAL` | `database.rs:396-397` | PROVEN |
| Eager migrations use `advance_or_retry`; "duplicate column"/"already exists" advances, other errors retry and stop later migrations | `database.rs:436-461` | PROVEN |
| `tasks` has no source/link column at the baseline | `database.rs:483-503` | PROVEN |

**Consequence:** a single Rust command can create the task and update the proposal in one transaction,
provided it uses the held `conn` and never calls `database::execute` re-entrantly. A process crash
before COMMIT leaves neither row; after COMMIT both. Power-loss durability under `synchronous =
NORMAL` is not separately verified.

---

## 10. Documentation facts

| Claim | Source | Class |
|---|---|---|
| Root files claim to be the source and to mirror each other | `AGENTS.md:3-4`, `CLAUDE.md:3-4`, `GEMINI.md:3-4` | PROVEN (working tree) |
| 1,501 / 650 / 923 line differences | `Compare-Object` (revision 2) | PROVEN (working tree; not re-run) |
| `docs/PROJECT_RULES.md:6` claims precedence | direct read | PROVEN |
| `docs/PROJECT_CONTEXT.md:4-8` claims to be up-to-date while saying it predates Atlas | direct read | PROVEN |
| `docs/ARCHITECTURE.md` and `docs/PROJECT_DOCTRINE.md` do not exist | `Test-Path` | PROVEN |
| `release-archive/v3.79.36` and `v3.79.37` manifests exist | `Test-Path` | PROVEN |

---

## 11. Corrections to the reviewed package (consolidated)

| # | Reviewed/earlier claim | Corrected fact |
|---:|---|---|
| 1 | `evidence_text` at `database.rs:2229` | 2329 (v36); 2229 is `failure_reason` |
| 2 | 127 tools / 104 local | 128 / 105 (23 cloud-only) |
| 3 | 19 project tabs | 23 |
| 4 | `supersedeDecision` at `decisionActionTracker.ts:444-470` | 130-142 |
| 5 | `getContext` tries `conversation:get` | `ai:getConversation` (`tauriAdapter.ts:261`) |
| 6 | The high-impact gate "still applies" to an approved proposal | It does not; `approved-proposal` is exempt |
| 7 | `assignee` read at `entities.rs:855-862` | 777-780; 855-862 is metadata/INSERT |
| 8 | `AiAuditPanel` is the audit surface | `AiActionsPanel` exists; `AiAuditPanel` does not |
| 9 | Telegram "never runs `checkTurnClaim`" | `api_server.rs:842` verifies the execution claim in the action path; the chat turn is local-backend |
| 10 | A simple `ord:` + text hash is a stable identity | It is not, for any item (duplicate text and the first save are the clearest failures); this revision uses the content anchor + token + value + occurrence and admits no tokenless item |
| 11 | Supersede may expire `pending` **and** `approved` | Only `pending`; `approved` returns `conflict` |
| 12 | The package mixes baseline and working-tree facts | Source facts are labelled at HEAD; docs are labelled working tree |
| 13 | **The Icelandic keywords in the `create_note` gate are mojibake** | **FALSE.** They are valid UTF-8 (`mötun`, `viðtök`, `atkvaði`, `aðgerð`); P-1 is for authority/timer reasons |
| 14 | "The existing proposal card" is one shared component | Two bespoke cards exist; the meeting review is a third UI card on the one apply path |
| 15 | The apply audit session id is `mission-proposal` | A meeting apply uses `meeting-proposal` (or neutral `approved-proposal`) |
| 16 | `tasks.metadata.meetingProposalId` is proof | The proof is `tasks.created_by_proposal_id`; metadata is provenance |
| 17 | A thrown handler is blindly failed/unconfirmed | Re-read the link: applied if committed, failed/no-link if not, uncertain only when unreadable |
| 18 | Recovery uses project + title matching | The link id + project is the proof; a title edit is "edited since", not a failure |
| 19 | The apply can report `expired` after a failed expire CAS | Re-read and report the actual status |
| 20 | Bulk "approve selected" is per-item approval | Bulk is deferred in v1; per-item only |
| 21 | P-4 is a v1 blocker | Optional/future gate; required before an apply tool is exposed |
| 22 | P-6 is a pre-B3 code gate | P-6 is the pre-C design gate (design artifact, not a runtime code gate); C requires it; P-7 is a separate residual workstream, not a C gate |
| 23 | P-17 is the marker fix and is load-bearing | P-17 is a repo-wide provenance audit; the atomic link is the proof |
| 24 | `toolExecutor.ts:4713-4728` is the `mustApprove` range | 4716-4731 |
| 25 | `toolExecutor.ts:5475-5484` is the keyword range | 5475-5485 (the array closes at 5485) |

---

## 12. What was NOT run

- No `npm test`, `npm run test:e2e`, `npm run test:e2e:tauri`, `cargo test`, `npm run gen:bindings`,
  `npm run build`, `build.ps1` or installer.
- No native WebView2 harness; no built binary.
- No live provider, mailbox, calendar or Telegram call.
- No migration drill, backup/restore drill or real-database open.
- No installer/upgrade verification.
- No root instruction file edit.
- No source, test, schema, database, Settings or production file change.

Every runtime claim in this package is therefore **NOT VERIFIED** unless it is explicitly marked as
an observed source fact. The source contracts are PROVEN; the behaviour of a built B3 implementation
is not.

---

## 13. Commands used (read-only)

```text
git rev-parse HEAD
git status --short
Get-Content / Select-String over the cited source files
Get-ChildItem over docs/architecture-decisions and release-archive
Test-Path for the package paths
```

No command wrote to the repository except the creation of this revision-3 documentation directory,
the `REVISION-3.md` pointer and the revision-record row.

---

## 14. Evidence label rules

- **PROVEN** - read directly in the cited source, schema, SQL or test at the baseline.
- **INFERRED** - a conclusion drawn from the source shape, not executed end-to-end.
- **NOT VERIFIED** - needs a built binary, native harness, live provider, real mailbox, restart,
  migration drill or installer that this pass did not run.
- A test that asserts a hand-written literal is **not** evidence.
- A mock that disagrees with its command is **not** evidence; the Rust command is the source.
