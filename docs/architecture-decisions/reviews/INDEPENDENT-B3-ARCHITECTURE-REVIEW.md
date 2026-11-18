# Independent B3 Architecture Decision Review

> **Status:** architecture acceptance review. **Not an implementation.** No source code, schema,
> migration, test, root IDE instruction, production data or existing decision document was modified.
> The only file written is this review.
>
> **Baseline:** `404f418f8ed1e599300df372f5ed923af403be94`
> **Branch:** `feat/atlas-b2-project-intelligence`
> **Reviewed:** 2026-10-27
> **Decision package:** `docs/architecture-decisions/` (11 documents)
> **Discovery package:** `docs/architecture-discovery/` (13 documents)
>
> **Evidence labels used throughout**
> **PROVEN** — read directly in the cited source, schema, SQL or test at the baseline.
> **INFERRED** — a conclusion drawn from the source shape, not observed at runtime.
> **NOT VERIFIED** — needs a built binary, a live provider, a real mailbox, a restart or an
> installer run that this review did not perform.
>
> **No test layer was executed.** No `npm test`, `cargo test`, native WebView2 harness, live
> provider call or installer run was made. Every code claim below is source-level and cites the
> file and line that supports it. Runtime claims remain NOT VERIFIED.

---

## 1. Executive verdict

### 1.1 Bottom line

The package is unusually well grounded. Most of its D/V findings reproduce exactly, its reuse
instinct is correct, and it correctly refuses a second executor, a second assistant, a second
approval system and a second proposal store. The architecture **direction** is sound.

**No ADR is approvable exactly as written.** The material problems are concentrated, not
architectural:

1. **ADR-01's legacy-import recommendation is unsafe and should not be a B3 prerequisite.** The
   only production writer of the legacy tracker is the unapproved deferred writer (V-10). Its
   contents are model output that no human approved, and its `meetingId` is a **note** id, not a
   `meeting_minutes` id. Importing it into a canonical decision register would launder unapproved
   model text into canonical truth and mislabel a note as a meeting. Option C is still the right
   choice **if** decisions are canonical; the import is not.
2. **ADR-02's identity contract has two hard cases it does not solve.** `ord:` + text hash is not
   unique when the same sentence appears twice, so a reorder can swap two items; and the first
   dialog save that persists synthetic item ids changes the key from `ord:` to `id:`, making a
   still-valid pending proposal unresolvable. The supersede step is also a client-side
   check-then-write, so concurrent extraction can leave two pending proposals for one item.
3. **ADR-03 overstates one authority guarantee.** An `approved-proposal` execution is deliberately
   exempt from the high-impact human-approval gate (`humanApproval.ts:129-149`). The ADR says the
   gate "still applies as a second, legitimate step"; it does not. That is safe only if meeting
   proposals are constrained to non-gated tools, which the store does not enforce. The apply
   function also leaves a proposal in `approved` if the executor throws after `claim()`, so V-05 is
   broader than "the process died".
4. **A canonical decision register cannot ship before the unapproved writer is contained.** If the
   decisions UI appears while V-10 still writes the tracker, the user sees a canonical-looking
   decision surface whose sibling is still being written by an unattended local model.
5. **The documentation-governance structure is right; the canonical filename should be
   tool-neutral.** `CLAUDE.md` as the single authority is fragile for agents that do not read it.
   `AGENTS.md` (already loaded in this environment) or a neutral `docs/PROJECT_DOCTRINE.md` is the
   safer canonical file, with CLAUDE/GEMINI as short adapters.

**Task-only B3 is close to ready.** It needs the ADR-02 identity corrections, the ADR-03 apply
corrections and the D-04/D-06 cleanups, but **no new decision table**. **Decisions-in-B3 is
conditionally approvable** after the ADR-01 import change, the V-10 containment and the ADR-02/03
corrections.

### 1.2 ADR verdicts

| ADR | Verdict | Exact condition |
|---|---|---|
| **ADR-01** — canonical decision model | **ACCEPT WITH REQUIRED CHANGES** (conditional) | Option C only if the owner's B3 scope includes canonical decisions. Remove the legacy tracker import from B3. Pin one decision tool name (`create_decision`). Add the provenance/review rule for any later import. |
| **ADR-02** — meeting proposal source identity | **ACCEPT WITH REQUIRED CHANGES** | Extend `atlas_action_proposals`, but replace the ordinal/duplicate rule, add an atomic supersede, and validate the key and toolName in Rust rather than trusting the caller. |
| **ADR-03** — review/apply contract | **ACCEPT WITH REQUIRED CHANGES** | Correct the high-impact-gate statement, close the toolName allowlist, cover the thrown-handler path in V-05, defer `create_risk`/`create_rfi` applies until a durable marker exists, and state the post-claim revalidation/read-back/cancellation additions as new work. |
| **Documentation governance** | **ACCEPT WITH REQUIRED CHANGES** (alternative on the canonical filename) | Keep the three-layer structure (doctrine / current facts / adapters), but make the canonical file tool-neutral and put the drift guard before the large trim. |

No ADR is **REJECT** outright. The two things this review rejects as B3 prerequisites are:

- importing legacy tracker decisions into a canonical register; and
- implementing a decision register while V-10 remains an unapproved writer.

No ADR is **INSUFFICIENT EVIDENCE** at the source level: the contracts are inspectable and the
defects reproduce. What remains NOT VERIFIED is **runtime extraction quality and latency** (no live
provider call in this review). That is an acceptance risk for the extractor, not a reason to reject
the identity or apply contracts.

### 1.3 Owner-decision table (concise)

| # | Decision | Recommendation | Status |
|---|---|---|---|
| **O-1** | B3 scope: tasks-only, or tasks + decisions? | Decide first. Tasks + decisions only if the owner wants "what was decided" as a first-class, queryable, hand-over-able record. Otherwise tasks-only, and ADR-01 Option A. | **Owner required** |
| **O-2** | Decision model | **C** (`project_decisions`, additive v43) if O-1 includes decisions. **A** (report-only) if not. **Never B** (extend the `app_state` tracker) as canonical. | Approve conditional |
| **O-3** | Legacy tracker import | **Not in B3.** If wanted later: separate authorised migration, per-row review, no note id in `source_meeting_id`, imported rows non-canonical until promoted. | Approve "no import" |
| **O-4** | Proposal store | **Extend `atlas_action_proposals`** with `source_kind='meeting'`; do not create a second proposal table. | Approve with ADR-02 changes |
| **O-5** | Review/apply | Per-item with optional bulk, reusing `approveAndApplyProposal`, `claim`, `createSystemAuthority`, `wasApplied`. No new approval engine. | Approve with ADR-03 changes |
| **O-6** | Extraction | Manual button on a saved meeting; cloud-first; Local report-only or refused. No automatic extraction on save. | Approve |
| **O-7** | V-10 unapproved writer | Contain/stop before the decisions UI. Do not delete data. Preserve `create_note`. | **Blocking** |
| **O-8** | Documentation canonical file | Tool-neutral `AGENTS.md` or `docs/PROJECT_DOCTRINE.md`; `CLAUDE.md`/`GEMINI.md` short adapters. | Approve with changes |
| **O-9** | D-02 / D-03 store ownership | Decide owners (`email_intel` vs `communications`; `agent_action_log` vs `atlas_activity`) before B3 docs claim a single truth. | **Clarify** |
| **O-10** | D-01 history summary | Fix at the Rust boundary or accept as a known defect. Do not build B3 on the summary. | Required (small) |
| **O-11** | D-04 `assignedTo` | Fix to `assignee` before B3; both dialog paths. | Required (small) |
| **O-12** | D-06 / D-07 | Retire the two direct `task:create` paths, or redirect them through the executor; persist the analysis or label it ephemeral. | Required before B3 decisions |
| **O-13** | Decision tool name | `create_decision` (write prefix). `record_decision` is a proposal **kind**, not a tool name. | Required |
| **O-14** | Risk/RFI applies | Defer. Neither table has metadata or dedupe, so ADR-03's idempotency contract cannot be met without a schema change. | Required scope change |

---

## 2. Phase 0 — independent baseline verification

### 2.1 Repository state

| Item | Observed | Class |
|---|---|---|
| HEAD | `404f418f8ed1e599300df372f5ed923af403be94` | **PROVEN** |
| Branch | `feat/atlas-b2-project-intelligence` | **PROVEN** |
| Worktree | Dirty: 7 tracked docs modified, 37 untracked files (including the review packages) | **PROVEN** |
| Decision documents | 11 files under `docs/architecture-decisions/` | **PROVEN** |
| Discovery documents | 13 files under `docs/architecture-discovery/` | **PROVEN** |
| Current schema | `PRAGMA user_version = 42` (`database.rs:2770-2841`) | **PROVEN** |
| Installed release | v3.79.36 (README:15-21); no installer run in this review | **PROVEN / NOT VERIFIED for runtime** |

The dirty worktree matters for the package's own evidence. The ADR/discovery line numbers are
stated as "baseline working tree", and several facts (the 127/104/23 tool counts, the expanded
release notes) exist **only in the uncommitted edits**, not at HEAD. That is acceptable if the
package says so; it does not consistently distinguish baseline-HEAD facts from working-tree facts.
The review therefore re-derived every load-bearing fact from the source at HEAD.

### 2.2 What the package gets right (independently reproduced)

- `decisionActionTracker` is an **in-memory map mirrored to `app_state`**, not a SQL table. It is
  constructed at module import, reads the localStorage cache once, and has no rehydration hook
  (`decisionActionTracker.ts:56-61, 458-477`). **PROVEN.**
- The only production writer of that tracker is the deferred `create_note` path
  (`toolExecutor.ts:5472-5528` → `aiIntegration.ts:76-119`). **PROVEN.**
- `b3Proposals` is not imported by the executor; it is a pure contract module. **PROVEN.**
- `atlas_action_proposals` exists (v35, extended v36) and is already the one durable proposal
  store; `claim` is a CAS transition. **PROVEN.**
- The proposal apply path already checks `wasApplied()` and `markFailed` on a refused write.
  **PROVEN.**
- `apply_workflow_proposals` is conversation-scoped and app_state-backed; it is not a durable
  approval store. **PROVEN.**
- `create_task` has exact + fuzzy duplicate detection; `create_artifact_tasks` is a nested
  executor precedent that handles a skipped duplicate and writes provenance edges. **PROVEN.**
- The high-impact approval gate, the project lifecycle gate, `createSystemAuthority` and
  `writePredicate` are real, central and reusable. **PROVEN.**

### 2.3 Package-level evidence defects (not ADR blockers, but must be corrected before publication)

| # | Defect | Evidence | Impact |
|---|---|---|---|
| **R-1** | The package mixes baseline-HEAD facts with working-tree facts. | HEAD `AGENTS.md` does not contain the "127 chat tools" section; the working tree does. The ADR README calls working-tree files "the baseline working tree". | A future reader cannot reproduce the count at the stated commit. |
| **R-2** | `evidence_text` citation is wrong in ADR-02. | ADR-02 cites `database.rs:2229`; `evidence_text` is added at **2329** (v36). Line 2229 is `failure_reason` (v35). | Small but it undermines the "verified" claim. |
| **R-3** | The current tool counts are **128 advertised, 105 local, 23 cloud-only**, not 127/104/23. | Re-derived from `toolSchemas.ts` (`function: { name: ... }` = 128; `LOCAL_TOOL_NAMES` = 105 unique names present in the catalogue; 23 cloud-only). The discovery doc #05 already states 128/105/23; the ADR README does not. | The governance doc's "measure, do not copy" rule is correct; the package should publish the measured value. |
| **R-4** | `AiAuditPanel` is described as a stale path; the root sentence is historical narrative ("was never mounted … Now mounted once"). | `AiActionsPanel.tsx` exists; `AiAuditPanel.tsx` does not. The root docs are past-tense release notes. | The governance finding is directionally right but misclassifies a historical release note as a current instruction. |
| **R-5** | D-11's correction is correct. | `api_server.rs:842` calls `renderer_bridge::verify_execution_claim`. The Telegram generation path still resolves the local backend; the tool bridge still refuses writes without mutation authority. | The root docs' "never runs `checkTurnClaim`" sentence is stale. The discovery is right. |
| **R-6** | The package's "no tests were run" honesty is good, but some D/V entries use "PROVEN" for source-shape conclusions that are really INFERRED. | e.g. V-09's hydration ordering depends on the import graph; the constructor has no rehydration, which is PROVEN, but "constructed before hydration" is INFERRED. | Keep the labels strict. |
| **R-7** | ADR-01's D-01b says `getContext` "tries `conversation:get`"; the code calls `ai:getConversation` twice (storage id, then base conversation id). | `agentController.ts:6925-6929`; `tauriAdapter.ts:261` (`ai:getConversation` → `conversation_load`). | Naming only; the conclusion (no summary, `Ok(null)` row miss) is unchanged. |
| **R-8** | ADR-01 cites `decisionActionTracker.ts:444-470` for `supersedeDecision`; that range is `saveToStorage`/`loadFromStorage`. The function is at `130-142`, and the suffix is ` (SÍÐAR BREYTT: …)`. | `decisionActionTracker.ts:130-142, 444-470`. | Citation error; the conclusion (lossy in-place supersede, no link) stands. |

### 2.4 What this review did not verify

- No built B2 binary was run; no native WebView2 acceptance.
- No live provider, mailbox, calendar or installer run.
- No `npm test`, `cargo test`, migration drill or backup/restore drill.
- No runtime reproduction of D-01 (restart after compression), V-09 (restored tracker) or V-10
  (the 45–60 s timer).
- No production database was opened.

---

## 3. Phase 1 — ADR-01: the canonical decision model

### 3.1 What already exists

**PROVEN** inventory:

| Representation | Durability | Shape | Owner / writer | Can it be the canonical decision? |
|---|---|---|---|---|
| `decisionActionTracker` | `app_state` (`gunnars_notebook_decisions_actions`) + localStorage cache | Map keyed by project; decisions have `id`, `projectId`, `meetingId`, `text`, `date`, `status`, `relatedActions`, `source`; no supersession, no quote, no proposal link | Written only by `aiIntegration.processMeetingNoteWithAI` (the V-10 path); read by `meetingPackGenerator` (no UI consumer) | **No.** Hydration defect; not queryable; no FK; unapproved writer; not in handover. |
| `projectStateManager` | `app_state` (`gunnars_notebook_projects`) | project state with decision/action **counts**, not the decision records: `addDecision(id, _decision)` increments `decisionCount` and ignores the body (`projectStateManager.ts:217-224`); `addActionItem` does the same (`229-236`) | `aiIntegration.ts:99-107` | **No.** It is a counter, not a record store. |
| `notes` | `notes` table | free text; metadata replaced whole by `note_update`; no row-level status/supersede | Notes UI + `create_note` | **No.** A note is prose, not a register. |
| `artifacts` | `artifacts` + revisions + publications | structured document with stable block ids and revisions | Work Product workspace | **No.** A document is the report layer, not the decision register. |
| `atlas_action_proposals` | SQL, durable | a proposal **about an action** (tool + args + status) | `atlas_proposal_create` + `approveAndApplyProposal` | **No.** It records intent to change a row, not the decision itself. |
| `entity_links` | SQL, durable | typed edges | `entity_link_create` | **No.** An edge has no text/status; it cannot carry the decision. |
| `project_briefs` | SQL, legacy | model narrative / legacy snapshot; read-only since Stage 6 | `livingProjectBrief` projection | **No.** Explicitly non-canonical and legacy (`livingProjectBrief.ts:127-188, 909-911`). |

There is **no `project_decisions` table** at HEAD (grep returned no rows). **PROVEN.**

`decisionActionTracker` details that matter:

- `addDecision` stores `decision.text` as-is (the meeting-note prompt asks for ≤20 words; there is
  no code-level cap here), assigns a random `dec_…` id, and stores `meetingId`
  (`decisionActionTracker.ts:74-99`).
- `addDecisionsFromAnalysis` maps analysis decisions through `addDecision`
  (`decisionActionTracker.ts:104-112`).
- `supersedeDecision` does not create a link; it sets `status='superseded'` and appends
  ` (SÍÐAR BREYTT: …)` to the old text (`decisionActionTracker.ts:130-142`). A canonical import
  would carry that lossy mutation.
- The singleton constructor calls `loadFromStorage()` (`decisionActionTracker.ts:56-57`), which
  reads **localStorage**, not the database (`durableState.ts:52-58`).
- `App.tsx:195-198` calls `hydrateAllDurableState()` in an effect, with a comment claiming it runs
  "before anything reads the localStorage cache". The tracker has no re-read after hydration, so
  that guarantee is not provided by the module. **PROVEN for the missing rehydrate; INFERRED for
  the exact import order.**
- There is no public method to enumerate every project id that has decisions; `getDecisions`
  requires a project id (`decisionActionTracker.ts:115`). An import needs the `app_state` blob
  directly or a new accessor. **PROVEN.**

### 3.2 Option A — report-only decisions

A report-only model can be a note or an artifact. It is genuinely lower risk: it creates no new
canonical store, no new writer and no new status vocabulary. But it cannot answer "what is the
active decision on this project?" as a register, cannot supersede one row, cannot be counted in the
hand-over as decisions, and cannot be the idempotent target of a proposal. If B3 is **tasks-only**
or the owner wants a meeting report, Option A is the correct answer.

The ADR's Option A row is fair. Its only weakness is that it does not say **which** existing
representation would be used (a note with metadata, or an artifact section); that matters because a
note's metadata is replaced whole on save and an artifact is a document. It should name one.

### 3.3 Option B — extend an existing durable representation

**Reject as the canonical store.** The ADR's reasons are correct and independently reproducible:

- `app_state` is not hydration-safe for this singleton (above).
- It has no column-level query, no FK, no unique constraint, no per-row status update, no
  hand-over integration, and no backup drill assertion.
- Extending it would preserve the V-10 writer and make the tracker the de-facto authority.
- It would still require an idempotency key and a proposal link, i.e. most of the table's work,
  without the table's guarantees.

The only defensible Option B is a **read-only compatibility facade** over the legacy tracker after
the canonical table exists — not the store itself.

Two other existing durable representations deserve an explicit rejection, because "extend an
existing representation" is broader than the tracker:

- **A note with `metadata.type = 'decision'`.** Durable and cheap, but a note is prose replaced
  whole on save, its metadata is replaced wholesale by `note_update` (the `mergeNoteMetadata`
  lesson), it has no per-row status/supersede, no status parity, no hand-over section, and no
  query by project/status/date. Making the Notes page the decision register by convention is the
  same "vocabulary in a page" failure the register modules exist to prevent. Reject as canonical.
- **An artifact section.** A Work Product is a document with revisions and block ids, not a row
  per decision. It is the right **report/publish** layer for decisions, but per-item approval,
  status, supersession and "what is active" would all have to be re-derived from block text.
  Reject as canonical; use it as the published report if the owner wants one.

### 3.4 Option C — `project_decisions` (additive schema v43)

**Genuinely necessary if, and only if, decisions are canonical.** The decision hinges on the
owner's scope (O-1), not on the existence of `b3Proposals`. The ADR's conditional framing is
right; it should state the condition more prominently than it does.

Why C is necessary for canonical decisions:

- A decision is a **durable commitment**, not an action proposal. It needs a status
  (`active`/`superseded`/`revoked`/`archived`), a decided date and actor, a source quote, and a
  supersession chain.
- It must be queryable by project/status/date for the UI, the hand-over, the backup drill and
  Atlas's own reads.
- It must be idempotent when a proposal is applied twice; a unique `proposal_id` is the simplest
  proof.
- It must not be a second copy of the task/note/artifact stores; it is a register, and registers
  in this app are SQL tables with a status vocabulary owner.

Why C is **not** necessary:

- B3 tasks-only.
- A meeting report with no lifecycle.
- A "decision" that is only an excerpt in an artifact section.

### 3.5 Verdict for ADR-01

**ACCEPT WITH REQUIRED CHANGES — CONDITIONAL.**

Required changes:

1. **Make the scope condition the first sentence of the ADR.** "This ADR applies only if B3
   includes canonical decisions. If B3 is tasks-only, Option A is correct and no schema is
   justified."
2. **Remove the legacy tracker import from the B3 prerequisite list.** The ADR currently
   recommends a one-time import (Q3: "yes, one time"). That import would take the output of the
   unapproved writer and store it as canonical. Its `meetingId` is a **note** id
   (`toolExecutor.ts:5502-5507` passes `result.id` from `note:create`), not a `meeting_minutes`
   id. Do not map it to `source_meeting_id`.
3. **Add the honest import alternative if the owner insists:** a separate, authorised migration
   with a `legacy_unverified` flag (or `status='archived'`), per-row human promotion, and no
   `source_meeting_id`. The ADR must not present import as a prerequisite for B3.
4. **Pin one tool name.** The ADR uses both `record_decision` and `create_decision`. Use
   `create_decision` as the tool (it inherits the `create_` write prefix). `record_decision` is
   the proposal **kind**. If the implementation uses `record_decision` as a tool, every gate reads
   it as a read (see V-11/V-13).
5. **Specify the write boundary explicitly.** Only two callers: `approveAndApplyProposal` for the
   proposal kind, and the manual UI through the executor with app-owned authority. No chat tool,
   no autonomous loop, no Playbook, no JARVIS worker, no Telegram. The tool is implemented and
   gated but **not advertised**.
6. **Drop `source_quote_hash`** (the quote itself is stored; the item text hash is the one needed
   for identity) or define the hash algorithm and normalisation. Do not leave "hash" undefined.
7. **Add `legacy_unverified` (or equivalent) to the contract** if any import is ever approved.
8. **Add the decision table to `handoverService` and the backup drill assertions**; the ADR says
   this, but it must be a gate, not a note.

### 3.6 Minimum viable canonical decision contract (recommended)

| Column | Type | Required | Why |
|---|---|---|---|
| `id` | TEXT PK | yes | canonical row identity |
| `project_id` | TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE | yes | project scope; lifecycle gate resolves it |
| `text` | TEXT NOT NULL | yes | the decision, bounded at write time |
| `status` | TEXT NOT NULL DEFAULT 'active' | yes | `active`, `superseded`, `revoked`, `archived` |
| `decided_at` | INTEGER | no | epoch ms; imported decisions may be day-granular |
| `decided_by` | TEXT NOT NULL DEFAULT '' | no | free text/person name; no FK |
| `origin` | TEXT NOT NULL DEFAULT 'user' | yes | `user`, `atlas`, `legacy_tracker` |
| `source_meeting_id` | TEXT NOT NULL DEFAULT '' | no | `meeting_minutes.id` only; never a note id |
| `source_item_key` | TEXT NOT NULL DEFAULT '' | no | durable item locator (`id:`/`no:`/`ord:`) |
| `source_item_ref` | TEXT NOT NULL DEFAULT '' | no | audit locator, not authority |
| `source_quote` | TEXT NOT NULL DEFAULT '' | no | verbatim evidence, bounded |
| `source_item_text_hash` | TEXT NOT NULL DEFAULT '' | no | detects a rewritten item |
| `proposal_id` | TEXT NOT NULL DEFAULT '' | no | unique partial index; idempotency |
| `supersedes_id` | TEXT NOT NULL DEFAULT '' | no | chain; no FK (avoid ordering) |
| `superseded_by_id` | TEXT NOT NULL DEFAULT '' | no | chain; no FK |
| `legacy_key` | TEXT NOT NULL DEFAULT '' | no | unique partial index; import idempotency |
| `legacy_unverified` | INTEGER NOT NULL DEFAULT 0 | yes if importing | hides imported rows from "active" until reviewed |
| `created_at` | INTEGER NOT NULL | yes | epoch ms |
| `updated_at` | INTEGER NOT NULL | yes | epoch ms |

Indexes: `(project_id, status, decided_at DESC)`, unique partial `proposal_id WHERE proposal_id <> ''`,
unique partial `legacy_key WHERE legacy_key <> ''`.

Deliberate omissions: no `source_quote_hash` (redundant), no `deleted_at` (status is the lifecycle),
no `metadata` blob (a decision is not a second project record), no FK on `supersedes_id`
(SQLite ordering and restore simplicity). Status/source vocabularies live in a `lib/decisionStatus.ts`
owner, spread into any schema enum; never retyped in the ADR or the tool schema.

### 3.7 Migration, backup and legacy compatibility

- **v43 additive.** One migration block, `IF NOT EXISTS`, `advance_or_retry()` semantics; the
  migration suite must run every migration twice.
- **Backup is derived from `sqlite_master`**, so `project_decisions` is covered automatically
  (`backup.rs`). But the drill must assert the table's rows and its chain, not just its existence.
- **Restore ordering:** `project_decisions` references `projects`; the restore retries until a
  pass inserts nothing. The drill must include a real chain.
- **Handover:** add a decisions section; `handoverCoverage.test.ts` fails otherwise.
- **Status parity:** add a `decisionStatus.ts` vocabulary and a `registerStatusParity`-style test;
  otherwise a status can be written that the UI cannot render (the `revise_resubmit` lesson).
- **Legacy tracker:** leave it readable; do not migrate by default. If imported later, use
  `legacy_key = 'tracker:' + old.id` and `legacy_unverified = 1`; do not set `source_meeting_id`
  from the tracker's `meetingId`.
- **No destructive change.** `atlas_action_proposals` columns are additive with defaults; existing
  rows keep `source_kind='mission'`/`'communication'`.

### 3.8 Exact approved write boundary

- `create_decision`: implemented, gated, **not advertised**. Classified as a write by the
  `create_` prefix (`writePredicate.ts:78-86`). Project-scoped. Lifecycle-gated by the executor.
  It writes one row and returns the canonical row (read-back).
- `set_decision_status`: implemented, gated, **not advertised**. `update_` prefix; project-scoped;
  lifecycle-gated; refuses an unknown status; no delete.
- `list_decisions`: optional read. If advertised, add it to `toolScope.ts` and the local catalogue;
  if not, the UI reads it through `ipc`.
- `apply_meeting_proposals` (or per-item `apply_proposal`): if exposed as a tool, it is a **write**
  and must be added to `PREFIXLESS_WRITES` (`writePredicate.ts:46-52`) plus `toolScope`, the
  sandbox test and the claim check. Prefer **not** exposing it as a model tool at all; the UI calls
  `approveAndApplyProposal` directly.
- No `delete_decision`. `revoked`/`archived` are the lifecycle.
- No loop/JARVIS/Playbook/Telegram writer. The decision table is human-approved only.

### 3.9 Legacy import — the decisive answer

**Not necessary for B3, and not safe as currently recommended.** Reasons, all PROVEN:

1. The only production writer is V-10, which is unattended, unapproved and has no evidence trail
   (`toolExecutor.ts:5472-5528`).
2. The tracker's `meetingId` is the **note** id (`toolExecutor.ts:5502-5507`), not a meeting id.
   Importing it as `source_meeting_id` would assert a meeting link that does not exist.
3. `supersedeDecision` has already rewritten some texts with a suffix
   (`decisionActionTracker.ts:444-470`); importing preserves a lossy mutation as if it were the
   original decision.
4. There is no project enumeration API; the import would read the `app_state` blob directly.
5. Importing would create a **second provenance class** inside a table whose whole purpose is
   certainty. That is the opposite of the "one canonical record" property the owner is buying.

If the owner wants the historical decisions, the correct path is a **separate, authorised,
review-gated migration** that:
- reads the tracker read-only;
- stores `origin='legacy_tracker'`, `legacy_unverified=1`, `status='archived'` (or a dedicated
  review state);
- never sets `source_meeting_id` from the note id;
- shows each row as "Legacy — unverified" in the UI until a human promotes it;
- records the `legacy_key` for idempotence;
- is not a prerequisite for B3.

---

## 4. Phase 2 — ADR-02: proposal source identity

### 4.1 Verified existing system

| Component | Fact | Class |
|---|---|---|
| Table | `atlas_action_proposals` v35 (`database.rs:2210-2244`), extended v36 with `source_kind`, `source_communication_id`, `evidence_text` (`2326-2340`) | **PROVEN** |
| Unique key | `dedupe_key TEXT NOT NULL UNIQUE` in v35 | **PROVEN** |
| Insert | `INSERT OR IGNORE ... dedupe_key`, then fetch by `dedupe_key` (`proposals.rs:199-215`) | **PROVEN** |
| Source validation | Only `mission` and `communication` are accepted (`proposals.rs:146-150`) | **PROVEN** |
| Evidence | `evidence_text` is truncated to 500 chars (`proposals.rs:182-186`) | **PROVEN** |
| Claim | `UPDATE ... SET status='approved', approved_at=... WHERE id=? AND status='pending'` (`proposals.rs:296-304`) | **PROVEN** |
| Current B3 key | `meeting` / `kind` / `new` for creates and `meeting` / `kind` / `target` / `field` for updates; **no meeting id, no item id** (`b3Proposals.ts:120-146`) | **PROVEN** |
| Test | `projectIntelligenceB3.test.ts:138-146` asserts two **different meetings** with the same value are duplicates | **PROVEN** |
| Production import | `b3Proposals` is not imported by the executor; only the barrel exports it | **PROVEN** |
| Model-facing minutes | `formatMinutesForModel` prints the record id but **no item ids** (`meetingMinutesService.ts:522-590`) | **PROVEN** |
| Item ids | `coerceItem` generates `i-<random>` when an item has no id (`meetingMinutesTypes.ts:396-398`); legacy arrays get `i-d{n}`/`i-a{n}` (`331-347`) | **PROVEN** |
| Meeting update timestamp | `meeting_minutes_update` sets `updated_at` (`registers.rs:2132-2160`) | **PROVEN** |

### 4.2 The identity problem, precisely

ADR-02's proposed precedence is `id > no > ord`, with `ord` guarded by the item text hash. That is
the right direction, but four cases are not solved:

**(a) Duplicate statements.** Two items can say the same thing (the mission warns about this). If
neither has an id nor a unique `itemNo`, both reduce to `ord:<n>` + the same text hash. Reordering
them swaps the key: the proposal now resolves to the other identical item. The ADR says the hash
detects "the item moved or was rewritten", but with identical text the hash cannot detect a swap.
**Required:** if the meeting contains two or more items with the same normalised text and no stable
id/itemNo, **do not auto-apply** an ordinal-keyed proposal. Mark those items `needs_review` and ask
the human which one; or require the meeting to have an id/itemNo first. A report-only proposal is
acceptable; a canonical write is not.

**(b) The ordinal→id transition.** A legacy meeting has no item ids; the extractor uses `ord:`.
The user then opens the dialog and saves it; `coerceMeeting`/`coerceItem` now persists
`i-d0`/`i-<random>` ids. The pending proposal's `ord:` key is still resolvable by ordinal, so a
simple ordinal lookup would work — but the ADR's rule says `id:` wins whenever an id exists and
only `ord:` is hash-checked. If the implementation re-derives the key from the current row, it
will look for `id:i-d0` and not find the proposal's `ord:`; if it resolves `ord:` but the item has
moved, it can write to the wrong item. **Required:** define apply-time resolution as "try the
proposal's stored key first; for `ord:`, resolve the item at that ordinal and require the text
hash to match, even if the item now has an id; for `id:`, also require the stored text hash to
match." Do not treat a persisted synthetic id as a new, higher-precedence identity for an existing
proposal.

**(c) Synthetic ids are not necessarily "unstable".** Once `coerceItem` writes `i-<random>` into
the saved blob, that id persists and moves with the item. The ADR's "never use coerceItem's
`i-<random>`" is right about **generating** an id at extraction time, but wrong if it is read as
"ignore a persisted id that looks synthetic". Clarify: a persisted id is used as-is; a generated
id is never used. Do not call `coerceItem` when the raw blob is available.

**(d) The separator.** The dedupe key is a `|`-joined string. `itemNo` is free text; a value
containing `|` makes the key ambiguous to any parser. Encode/hash the `no:` component or reject a
`|` in it. The same applies to `source_item_ref` if it is parsed.

### 4.3 Duplicate identity and supersession

The existing `proposalDedupeKey` is a **reviewer-side** function; the durable boundary is the
caller-supplied `dedupeKey` in `atlas_proposal_create` (`proposals.rs:152-160`). That is the
central risk in ADR-02: **the uniqueness guarantee is only as good as the caller's string.** A
B3 extractor bug, a future caller, or a renderer with arbitrary IPC can write any key.

For `source_kind='meeting'`, the Rust command should **construct** the key from validated
meeting/item/kind/target/field/value fields, or at minimum validate:
- it starts with `meeting|`;
- the meeting id exists and its `project_id` matches the proposal's `project_id`;
- the toolName is in the meeting allowlist (`create_task`, `update_task`, `create_decision`);
- the source item key is well-formed.

The supersede step is a **check-then-act** in the ADR (§4.4 step 8: query pending/approved, expire
the old, create the new). Two concurrent extractions can both see no pending row and both insert
different values for the same item/field. The unique key differs by value, so both land. **Required:**
one atomic Rust command (or a serialized per-meeting queue) that expires the prior pending row and
inserts the new one in one transaction. Until then, ADR-02's "one pending proposal per item/field"
is not a guarantee.

### 4.4 Edits, retries, isolation and stale proposals

- **Meeting edits:** `meeting_minutes_update` bumps `updated_at`, so the meeting-level stale gate
  works. But any save (even an unrelated edit) invalidates all pending proposals. That is
  conservative and safe, but it must be stated; the user should see "the meeting changed after
  extraction — re-extract" rather than a silent expiry.
- **Retries:** the same key is idempotent; the same value after a terminal row returns the
  terminal row; the caller must report "already decided", not "created". The ADR says this.
- **Cross-project:** the meeting's `project_id` is the only project source; a proposal whose
  `project_id` differs must be refused. The ADR says this; the Rust validation above makes it real.
- **Concurrent extraction:** see 4.3. Also, `atlas_proposal_create` has no per-meeting lock; two
  extractors can both call the analysis model and both create proposals. The atomic supersede is
  the fix; a UI "Extract" button should also disable while a run is in flight.
- **Terminal rows:** `applied`/`denied`/`expired`/`failed` are final for that meeting/item/value.
  A changed value creates a new key; a changed meeting creates a new meeting id; that is the
  correct "new decision point". The ADR's rule is sound.
- **Persistence:** extending the existing table is safe for existing consumers **if**:
  - `map_proposal` reads the new columns with defaults;
  - `revalidateProposal` branches on `sourceKind === 'meeting'` **before** the Mission lookup
    (otherwise a meeting proposal is treated as a Mission and expires "Mission no longer exists");
  - `ProjectIntelligencePanel` stays communication-only;
  - `assistantSituation` / any pending-proposal count either includes meeting proposals with a
    proper label or excludes them;
  - `describeProposal` has a meeting branch, or the card shows a raw action type;
  - the generated bindings are regenerated.

### 4.5 Verdict for ADR-02

**ACCEPT WITH REQUIRED CHANGES.**

Required changes:

1. **Duplicate-statement rule:** no ordinal-only key if two items share the same normalised text;
   mark for human review or require `no:`/persisted id.
2. **Ordinal→id transition rule:** resolve the stored key first; for `ord:`, require the text hash
   at that ordinal even if the item now has an id; for `id:`, also require the stored text hash.
3. **Clarify synthetic ids:** persisted ids are used as-is; generated ids are never used. Do not
   call `coerceItem` when the raw blob is available.
4. **Atomic supersede** in Rust (expire prior pending + insert in one transaction) or a
   per-meeting serialization guarantee.
5. **Rust-side key construction/validation** for `source_kind='meeting'`; do not trust the caller's
   `dedupeKey` or `toolName`.
6. **Encode or reject `|`** in the item-key component.
7. **Define normalisation** for item text/quote comparison (whitespace, curly quotes, line breaks)
   and the hash algorithm. The quote check currently uses exact `includes`; it fails closed, which
   is safe, but a curly quote should not silently drop a valid item.
8. **Fix the `evidence_text` citation** and keep `source_quote` as its own bounded field, not a
   revalidation source.
9. **State the transient-proposal alternative** (Q-08) and why it is rejected: `apply_workflow_proposals`
   is conversation-scoped, TTL'd and not durable across restart; a meeting decision must survive a
   restart, a review and an audit. Without this, the ADR's "durable" premise is unargued.

### 4.6 Corrected durable identity / idempotency contract (summary)

```
meeting_key    = "meeting|" + meetingId + "|" + itemKey + "|" + kind + "|" + target + "|" + field + "|" + valueKey
supersede_key  = "meeting|" + meetingId + "|" + itemKey + "|" + kind + "|" + target + "|" + field
itemKey        = "id:" + rawPersistedId         (preferred)
               | "no:" + encode(rawItemNo)       (unique itemNo)
               | "ord:" + ordinal                (only when unique; hash-checked at apply)
```

Rules:
- A persisted id is durable; a generated id is not.
- `ord:` is used only when no id/itemNo exists **and** the item text is unique in the meeting.
- Apply resolves the **stored** key, then re-reads the meeting; any `source_meeting_updated_at`
  change after extraction expires the proposal.
- `valueKey` is the normalised value; a different value supersedes; the same value is idempotent.
- The key is built and validated in Rust, not accepted as an opaque caller string.
- `source_quote` is verbatim evidence; `source_item_text_hash` is the identity guard.

---

## 5. Phase 3 — ADR-03: review and apply semantics

### 5.1 The real lifecycle and authority stack

| Layer | Fact | Class |
|---|---|---|
| Proposal states | `pending → approved → applied`, plus `denied`, `expired`, `failed`; `claim` is a CAS `pending→approved` (`proposals.rs:296-304`) | **PROVEN** |
| Revalidation | `revalidateProposal` checks project lifecycle, target existence, communication preconditions; Mission branch is the default (`actionProposals.ts:190-260`) | **PROVEN** |
| Apply | `approveAndApplyProposal` revalidates, claims, executes through `toolExecutor`, checks `wasApplied`, marks applied/failed (`actionProposals.ts:265-385`) | **PROVEN** |
| Authority | `createSystemAuthority({subsystem:'approved-proposal', tools:[proposal.toolName], projectId})` (`actionProposals.ts:306-315`) | **PROVEN** |
| Executor gate | Mutation authority, project lifecycle, sandbox, target resolution, `wasApplied` — but only when `isWriteOperationName(toolName)` | **PROVEN** |
| High-impact gate | `originRequiresHumanApproval` excludes `approved-proposal` (`humanApproval.ts:129-149`) | **PROVEN** |
| Deny/expire | `denyProposal`, `expireProposal`; terminal | **PROVEN** |
| Stuck recovery | **None.** The catch after `claim` does not `markFailed` (`actionProposals.ts:381-385`) | **PROVEN** |
| Bulk apply | No existing bulk function; the UI could loop `approveAndApplyProposal` | **PROVEN** |
| Workflow proposals | `apply_workflow_proposals` is a conversation-scoped app_state set; not a durable approval store (`toolExecutor.ts:9067`) | **PROVEN** |
| Artifact tasks | `create_artifact_tasks` is a nested-executor precedent; it handles `skipped`, writes an edge after create (`toolExecutor.ts:7134-7240`) | **PROVEN** |

### 5.2 Per-item with optional bulk selection

The ADR's choice is sound and matches the existing `approveAndApplyProposal` unit. A bulk action
must be a **loop over the same per-item function**, not a new batch write. The UI keeps
successful/applied rows, failed rows with their reasons, and the failed source items selected for
retry (the `BulkActionBar` / Catch-Up lesson). There is no transaction across items; partial
success is the normal case and must be reported honestly.

### 5.3 Guarantee table — what the ADR promises vs what exists

| Guarantee | Current mechanism | Gap / required change |
|---|---|---|
| **Individual approval** | `claim` CAS + `ApprovalCard`/proposal card | Good. |
| **Partial success** | Per-item loop; no batch transaction | Good, but the ADR must state no rollback of earlier items. |
| **Concurrent apply** | `claim` CAS | Good. A second window gets "already approved". |
| **Retry after failure** | `failed` is terminal; a new proposal is required | Good, but a thrown executor leaves `approved`, not `failed` (V-05/V-14). |
| **Idempotent canonical writes** | `proposal_id` unique on decisions (new); `tasks.metadata` marker (new); **no marker/dedupe on risk/RFI** | **Gap.** `project_risks` and `rfis` have no metadata column (`database.rs:857-879, 1452-1467`) and `create_risk`/`create_rfi` have no duplicate detection. `create_task`'s duplicate check is also best-effort: any `task:list` failure is caught and the create proceeds (`toolExecutor.ts:5169-5222`). Defer those kinds or add a marker column/table; do not rely on the title check as the idempotency guarantee. |
| **Exact project/target binding** | `createSystemAuthority` + `revalidateProposal` | Good for project; the proposal's `toolName` is not validated against the kind. |
| **Clear applied/failed receipts** | `result.content` + `wasApplied` | No explicit read-back by id. Add a read-back for the created row or narrow the claim. |
| **Reject/deny** | `denyProposal` | Good. |
| **Stale proposal** | `revalidateProposal` before claim | Good; add a **post-claim** re-read (the ADR promises it; the code does not do it). |
| **Cancellation** | Executor has a token boundary | `approveAndApplyProposal` does not accept/pass a token; the bulk loop has nothing to check. Add a token parameter and check between items. |
| **High-impact gate** | Gated tools for chat/autonomous/playbook/workflow-rule | **`approved-proposal` is exempt.** See 5.4. |

### 5.4 The high-impact gate claim is wrong

`originRequiresHumanApproval('approved-proposal')` returns **false**
(`humanApproval.ts:129-149`). The comment states this is deliberate: an approved proposal is "the
app re-running an action the user already approved through a proposal card". In the executor, the
gate is:

```
requiresApproval = isWrite && requiresHumanApprovalForOrigin(tool, args, origin)
mustApprove     = originRequiresHumanApproval(origin) || context.humanApproval !== undefined
if (mustApprove) { ... }
```

For an `approved-proposal`, `mustApprove` is false even when the tool is in
`GATED_APPROVAL_TOOLS`. So a proposal whose `toolName` is `publish_artifact`, `delete_*`,
`folder_*`, or `sync_calendar` with `preview:false` executes **without** the high-impact card.
That is a legitimate design choice **if** the proposal card itself is the human step and shows the
same consequence. It is not what ADR-03 says ("the executor's existing high-impact gate still
applies as a second, legitimate step; it must not be bypassed").

**Required change:** choose one and state it:

- **Preferred for B3 v1:** restrict meeting proposal kinds/tools to `create_task`, `update_task`,
  `create_decision` — none is in `GATED_APPROVAL_TOOLS` — and enforce that allowlist in Rust. Add a
  test that a meeting proposal cannot name a gated tool.
- **If a gated kind is ever added:** treat the proposal card as the high-impact card, show the
  resolved target and consequence (the same data `describeConsequence` uses), and record that
  decision explicitly. Do not claim a second gate exists.

### 5.5 The proposal toolName is not allowlisted

`atlas_proposal_create` accepts any `toolName` and freezes it (`proposals.rs:134-190`). The
Mission producer and the communications producer map kinds to tools, but **the store does not**.
`createSystemAuthority` then allows exactly that tool. A buggy or malicious caller can create a
proposal for a tool outside the meeting capability set; a user approving the card would execute it.

**Required:** for `source_kind='meeting'`, validate `toolName` against the meeting allowlist in
Rust (and in the renderer producer). For all source kinds, prefer a server-side kind→tool mapping
over a caller-supplied string.

### 5.6 V-05 and the thrown-handler path

The ADR describes "the process dies after `claim()` and before `markApplied`". That is real, but
the code has a **second** path to the same state: if `toolExecutor.execute(...)` throws after the
claim, the `catch` at `actionProposals.ts:381-385` logs and returns `failed` **without**
`markFailed`. The durable row stays `approved`; the UI may show "approved" forever. The ADR's
recovery must cover both:
- catch the throw, attempt `markFailed` (best effort);
- on boot/list, reconcile `approved` rows older than a bound (the ADR says 10 minutes) using the
  source marker (`tasks.metadata.meetingProposalId`, `project_decisions.proposal_id`);
- if the marker is absent, report `failed/unconfirmed` and do **not** retry automatically;
- a manual retry is a new proposal.

For risk/RFI (no marker), do not attempt the apply in v1.

### 5.7 Read-back and cancellation are not in the current function

- `approveAndApplyProposal` passes no `cancellation` in the executor context
  (`actionProposals.ts:306-320`). A bulk loop can check its own token between items, but the
  in-flight call cannot be cancelled. If the ADR requires cancellation, add a token parameter and
  pass it through.
- `wasApplied` proves the handler returned an applied result; it is not a store read-back. For a
  task, `create_task` returns the Rust row, so the content is row-derived; for the decision
  handler, the same must be true. For a "clear receipt", read the created row by id (or have the
  handler return the id and verify it). Do not compose a confirmation from the request.

### 5.8 Verdict for ADR-03

**ACCEPT WITH REQUIRED CHANGES.**

Required changes:

1. Correct the high-impact-gate statement and enforce the non-gated meeting tool allowlist.
2. Validate `toolName` per source kind in Rust.
3. Cover the thrown-handler path in V-05 and the recovery rule.
4. Defer `create_risk`/`create_rfi` applies until a durable marker exists, or narrow the ADR's
   acceptance criteria to tasks + decisions.
5. State the post-claim revalidation as **new** work (the code only revalidates before claim).
6. Add the cancellation token to `approveAndApplyProposal` (or explicitly scope cancellation to the
   UI loop only).
7. Add a read-back-by-id step or narrow the "clear receipt" claim.
8. Define the bulk reporting contract: applied/failed/skipped/expired, with the failed source items
   retained for retry.
9. Keep the existing `ApprovalCard` for the proposal itself; do not add a second approval store.
10. Add a `meeting:<meetingId>` correlation id branch. Today `correlationId` is
    `communication:<id>` or `commitmentId` (`actionProposals.ts:313-318`); a meeting proposal would
    carry an empty commitment id.

---

## 6. Phase 4 — D-01…D-07 and V-01…V-11 validation

### 6.1 D-class findings

| ID | Claim | Independent result | Reachable in production? | Severity | Fix class |
|---|---|---|---|---|---|
| **D-01** | `historySummary` is sent to Rust but `conversation_save` never writes it; `conversation_load` never reads it. | **PROVEN.** `knowledge.rs:1746-1772` inserts `messages` only; `1774-1796` selects `messages` only. The renderer persists/sends `historySummary` (`agentController.ts` save path) and reads it. `typedHistory` is not the Rust boundary. | Yes, every long conversation after compression. | **High** for continuity; not a B3 data-integrity risk unless B3 relies on history. | **Separate prerequisite** (small Rust fix) or accept as known. |
| **D-01b** | `conversation_load` returns `Ok(null)` for no row; `getContext` falls back to a second conversation read, then null; the catch is only for a thrown IPC error. | **PROVEN.** `knowledge.rs:1774-1799`; `agentController.ts:6925-6958` calls `ai:getConversation` twice (storage id, then base conversation id), which maps to `conversation_load` (`tauriAdapter.ts:261`). There is no `conversation:get` command. | Yes. | **Medium** (the summary loss is the main issue). | Same as D-01. |
| **D-02** | Two correspondence stores: `email_intel` and `communications`. | **PROVEN.** `observationLayer.ts:393-400` reads `emailIntel:list`; `list_emails` reads `email_intel`; `list_communications` reads `communication.list` (`toolExecutor.ts:11111-11130`). | Yes. | **High** for "what did we receive?" truth. | **Clarify owner before B3**; do not build B3 on the wrong store. |
| **D-03** | Two activity logs: `agent_action_log` and `atlas_activity`. | **PROVEN.** `reportingLayer.ts:85-88, 196` writes/reads `agent_log_*`; `toolExecutor.ts:11077` reads `atlas_activity`; `AtlasActivity.tsx:15,32` reads `getActionLog`. | Yes. | **Medium/High** for audit truth. | **Clarify owner**; non-blocking for task B3. |
| **D-04** | `assignedTo` is sent where `assignee` is read. | **PROVEN.** `MeetingMinutesDialog.tsx:444` sends `assignedTo`; `entities.rs:855-862` reads `assignee` into the INSERT. | Yes, the Atlas-analysis task path. | **High** for meeting→task ownership; low blast radius. | **Fix before B3** (one-line plus test). |
| **D-05** | The `meetingMinutes` Playbook declares `store_meeting_data` with no handler. | **PROVEN.** No `case 'store_meeting_data'` in `toolExecutor`; the built-in is statically imported. Automatic execution is quarantined; manual Run Now fails at the unknown tool. | Only manual Run Now. | **Medium** (dead/incomplete feature). | **Separate**; do not rely on it for B3. |
| **D-06** | `MeetingIntelligence` and `MeetingMinutesDialog` call `task:create` directly, bypassing executor dedupe/authority. | **PROVEN.** `MeetingIntelligence.tsx` uses `tauriAdapter.invoke('task:create', ...)`; `MeetingMinutesDialog.tsx` does the same in `createItemTask`/`createTaskFromAtlas`. | Yes. | **High** for duplicate tasks and authority. | **Retire or redirect before B3**; do not add a fourth path. |
| **D-07** | Meeting analysis is not saved; it disappears on unmount. | **PROVEN.** `handleSave` writes `{ title, summary, data }` only; no `atlasAnalysis` key is persisted. The analysis is React state. | Yes. | **Medium/High** for B3 (extraction must read the saved row, not the ephemeral analysis). | **Within B3**: extraction is from the saved row; decide whether to persist the analysis or regenerate. |

D-08…D-15 (inspected, non-blocking): `project_briefs` exists but is legacy read-only (D-08,
**PROVEN**); dead handlers (D-09, **PROVEN**); mojibake in `cloudConsent.ts:2,16,68,82` and
`agent.ts:82` (D-10, **PROVEN**); Telegram claim correction (D-11, **PROVEN**, source wins);
`CreateTaskDialog` no data-changed (D-12, not re-checked, **NOT VERIFIED**); `get_project_overview`
not in the loop whitelist (D-13, **PROVEN**); `proposeJarvisWorkflow` no production caller (D-14,
**PROVEN**); duplication (D-15, **INFERRED**).

### 6.2 V-class findings

| ID | Claim | Independent result | Production path | Severity | Class |
|---|---|---|---|---|---|
| **V-01** | Proposal dedupe omits meeting id and item id; identical text in two meetings collapses. | **PROVEN.** `b3Proposals.ts:120-146`; the test asserts it (`projectIntelligenceB3.test.ts:138-146`). | Pure contract; not wired. | **High** for B3 identity. | **Within B3** |
| **V-02** | Evidence enforcement only for `update_task`. | **PROVEN.** `b3Proposals.ts:240-265` loops `fieldEvidence` inside `if (proposal.kind === 'update_task')`; creates never validate the quote. | Pure contract. | **High** for decisions/creates (fabricated task/decision). | **Within B3** |
| **V-03** | Model-facing minutes carry no item ids; legacy items have random ids. | **PROVEN.** `meetingMinutesService.ts:522-590`; `meetingMinutesTypes.ts:396-398`. | Yes (if extraction uses this text). | **High** for identity. | **Within B3** |
| **V-04** | The dialog saves with no `baseUpdatedAt`; a concurrent edit is last-write-wins. | **PROVEN.** `MeetingMinutesDialog.tsx:476-490`; Rust `meeting_minutes_update` has no CAS (`registers.rs:2132-2160`). | Yes. | **Medium/High** (lost meeting edit). | **Within B3** (extraction staleness) / separate for the dialog. |
| **V-05** | A crash after `claim()` leaves the proposal `approved`; no reconciliation. | **PROVEN.** `actionProposals.ts:279-353`; no recovery; the catch at 381 does not mark failed. | Yes, on process death or handler throw. | **High**. | **Within B3** |
| **V-06** | `source_kind` validation only mission/communication. | **PROVEN.** `proposals.rs:146-150`. | Yes, for any meeting create. | **High** (blocker). | **Within B3** (Rust) |
| **V-07** | `atlas_proposal_create` trusts a caller-supplied dedupe key and never compares status. | **PROVEN.** `proposals.rs:152-160, 199-215`; `INSERT OR IGNORE` then fetch. | Yes. | **High** for concurrency/supersede. | **Within B3** |
| **V-08** | `evidence_text` truncates at 500; no separate quote. | **PROVEN.** `proposals.rs:182-186`. | Yes. | **Medium**. | **Within B3** |
| **V-09** | The tracker is not hydrated from the DB reliably; the singleton reads localStorage once and never re-reads. | **PROVEN** for constructor/no-rehydrate (`decisionActionTracker.ts:56-57, 458-477`); **INFERRED** for the exact import/effect order. `App.tsx:195-198` hydrates in an effect and the comment claims a guarantee the module does not provide. | Yes, after a restore. | **High** for Option B; not for Option C. | **Within B3** (reject Option B) |
| **V-10** | `create_note` schedules an unapproved model writer after 45–60 s. | **PROVEN.** `toolExecutor.ts:5472-5528` → `aiIntegration.ts:76-119` → `meetingNoteProcessor.ts:132,166`. | Yes, chat and loop. | **High** authority; medium blast radius (app_state only). | **Before B3 decisions** |
| **V-11** | An `apply_*` tool is not classified as a write. | **PROVEN.** `writePredicate.ts:46-86` has no `apply_` prefix; `sandboxEnforcement` would treat it as a read; the executor's write/lifecycle/approval gates would be skipped. | Only if such a tool is added. | **High** if added; **N/A** if the UI calls `approveAndApplyProposal` directly. | **Within B3** (naming/classification) |

### 6.3 New findings from this review

| ID | Finding | Evidence | Severity | Class |
|---|---|---|---|---|
| **N-01** | `approved-proposal` is exempt from the high-impact approval card. | `humanApproval.ts:129-149`; executor `mustApprove` path. | **High** if a gated tool is proposed; none in B3 v1. | **Within B3** (allowlist + test) |
| **N-02** | `atlas_proposal_create` accepts any `toolName`; no kind→tool allowlist. | `proposals.rs:134-190`. | **High** (combined with N-01). | **Within B3** |
| **N-03** | The apply catch after `claim()` does not `markFailed`; a thrown handler leaves `approved`. | `actionProposals.ts:279-353, 381-385`. | **High**. | **Within B3** |
| **N-04** | `ord:` + text hash is not unique for duplicate statements; a reorder can swap them. | `b3Proposals.ts` design; `meetingMinutesTypes.ts:396-398`. | **High** for identity. | **Within B3** (ADR-02) |
| **N-05** | The first save that persists synthetic ids changes the item key from `ord:` to `id:`; a pending proposal can become unresolvable. | `meetingMinutesTypes.ts:331-347, 396-398`; ADR-02 §4.5. | **High** for identity. | **Within B3** (ADR-02) |
| **N-06** | The supersede rule is client-side check-then-act; concurrent extraction can leave two pending. | ADR-02 §4.4; `proposals.rs` has no transaction command. | **Medium/High**. | **Within B3** (atomic Rust) |
| **N-07** | The legacy import would launder V-10 output and treat a note id as a meeting id. | `toolExecutor.ts:5502-5507`; `decisionActionTracker.ts:74-99`. | **High** for ADR-01. | **Before B3** (remove import) |
| **N-08** | Risk/RFI have no metadata column and no dedupe; ADR-03's idempotency marker is not implementable for them as written. | `database.rs:857-879, 1452-1467`; `toolExecutor.ts:10392-10420, 10709-10736`. | **High** for those kinds. | **Within B3** (defer or schema) |
| **N-09** | `record_decision` is used as both a tool name and a proposal kind; only one can be the write-classified tool. | ADR-01 §5.1/§5.3; ADR-03 §10. | **High** (classification). | **Within B3** (pin `create_decision`) |
| **N-10** | The item-key separator (the pipe character) is not escaped; `itemNo` is free text. | ADR-02 §4.2/§4.3; `b3Proposals.ts:120-146`. | **Low/Medium**. | **Within B3** (encode) |
| **N-11** | `create_task`'s duplicate rule is title-only (exact + fuzzy) and blocks an open task from another meeting; the ADR's extension affects all callers. The check is best-effort: a failed `task:list` falls through to create. | `toolExecutor.ts:5165-5222` (catch at 5219-5222). | **Medium** (blast radius). | **Within B3** (scoped marker check; marker is the guarantee) |
| **N-12** | `approveAndApplyProposal` passes no cancellation token and does no read-back by id. | `actionProposals.ts:306-320`; `wasApplied` only. | **Medium**. | **Within B3** |
| **N-13** | `meta.skipped` + `wasApplied` means a duplicate create is correctly "not applied", but the proposal is marked `failed`, not "already represented". | `toolOutcome.ts`; `actionProposals.ts:323-324`. | **Low/Medium** (receipt accuracy). | **Within B3** |
| **N-14** | `source_quote`/item-text normalisation is undefined; the evidence check is exact `includes`. | ADR-02 §4.5; `b3Proposals.ts:179-273`. | **Medium** (valid items dropped). | **Within B3** (define) |

### 6.4 Classification summary

**Confirmed blockers to a decisions B3:**

- N-07 (import) and V-10 (unapproved writer) — authority/provenance.
- V-06/V-07/N-02/N-06 — proposal source identity and concurrency.
- N-01/N-09/V-11 — write/high-impact classification.
- N-04/N-05 — item identity.
- N-08 — risk/RFI idempotency (scope fix).

**Confirmed blockers to any B3:**

- O-1 scope decision.
- ADR-02 identity contract (for meeting extraction).
- ADR-03 apply corrections.
- D-04/D-06 cleanup (meeting→task correctness).
- Documentation canonical-authority decision (design stability).

**Not blockers (separate):**

- D-01 (history summary), D-02/D-03 (store ownership), D-05 (Playbook), D-08, D-09, D-10,
  D-12…D-15, R-01/R-02, `apply_workflow_proposals` duplication, dead handlers.

---

## 7. Phase 5 — the unapproved decision writer (V-09/V-10)

### 7.1 Exact trace

```
Atlas / CatchUp / autonomous loop
  → toolExecutor case 'create_note' (toolExecutor.ts:5388)
  → note:create (canonical notes row)
  → emitDataChanged + eventBus 'note:created'
  → if noteData.projectId && noteData.content
      and content contains one of:
        fundur, meeting, mötun, viðtök, atkvaði, decision, action, aðgerð, agenda
      (substring match; "transaction" contains "action")
  → setTimeout(45_000 + random*15_000)            (toolExecutor.ts:5493-5498)
  → processMeetingNoteWithAI(content, projectId, today, result.id)   (5502-5507)
      → meetingNoteProcessor.processMeetingNote
          → ollamaService.executeChatRequest (local backend; no cloud)
          → extract decisions (max 3) and actions
      → decisionTracker.addDecision(projectId, ..., meetingId=noteId)  (aiIntegration.ts:97)
      → projectStateManager.addDecision(...)                           (99; decisionCount++ only)
      → decisionTracker.addAction(...)                                 (104)
      → projectStateManager.addActionItem(...)                         (105; actionItemCount++ only)
      → updateBriefWithMeeting(...)                                    (111; transient brief)
  → no approval, no lifecycle re-read, no cancellation, no read-back, no wasApplied
```

### 7.2 Authority analysis

| Question | Answer | Class |
|---|---|---|
| Does it write without explicit user approval? | **Yes.** The user approved creating a note; they did not approve model-extracted decisions/actions. | **PROVEN** |
| Does it bypass the canonical mutation authority? | **Yes.** It writes `app_state` directly, not through `toolExecutor`, `createSystemAuthority`, `writePredicate` or the lifecycle gate. | **PROVEN** |
| Can it operate outside the intended project? | Not in one call: it uses the note's `projectId`. But it can run **after** the project is frozen/closed (the lifecycle check happened at `create_note` time), and it can write to a project the model placed the note in if that placement passed authority. It is not a cross-project writer by itself. | **PROVEN for the timer race; INFERRED for the broader wording** |
| Does it write canonical tables? | **No.** It writes the decision/action **text** to `app_state` via `decisionTracker`, increments `decisionCount`/`actionItemCount` in `projectStateManager` (`projectStateManager.ts:217-236`), and updates the transient brief. It does not write `tasks`, `rfis`, `project_risks` or `project_decisions`. | **PROVEN** |
| Is it reachable in the accepted B2 source? | **Yes.** `create_note` is advertised (`CHAT_TOOLS`), is in `AUTONOMOUS_TOOL_WHITELIST`, and is not in `APPROVAL_REQUIRED_TOOLS`. | **PROVEN** |
| Is it cancellable? | **No.** The timer is not stored; there is no abort path; navigation/unmount does not clear it. | **PROVEN** |
| Does it verify its write? | **No.** `addDecision` updates memory/localStorage; no read-back, no `wasApplied`. | **PROVEN** |
| Would disabling/gating break other functionality? | **No material break.** `create_note` still works. The tracker reads are only `meetingPackGenerator` (no UI caller) and `aiIntegration` getters (no callers found). The brief is a transient projection. The only loss is automatic tracker/brief enrichment. | **PROVEN/INFERRED** |

### 7.3 Severity

**High for authority and provenance.** It is a second writer on the decision surface, it produces
unapproved model text, and it has no evidence trail. **Medium for blast radius** because it does not
write canonical registers or tasks. The combination is what matters: if a decisions UI is added
beside it, the user sees canonical decisions and an unapproved sibling writer, and the legacy
import would merge the sibling's output into canonical truth.

### 7.4 Narrow containment plan (not executed)

1. **Stop the delayed write.** Remove the `setTimeout` block (or gate it behind an explicit,
   synchronous user action that goes through the proposal path). Do not remove `create_note`.
2. **Keep the data.** Leave the existing tracker/`app_state` values in place; do not delete or
   migrate them. Mark the tracker read-only in code comments and, if a decisions UI ships, show it
   as legacy only if the owner authorises the import.
3. **Do not let the tracker become a canonical source.** No `create_decision` call from
   `aiIntegration`; no import by default.
4. **Add a guard test** that `create_note` schedules no deferred model write, and that the only
   `addDecision` path is the approved decision handler (or a test-only fixture). The guard must fail
   against the current code.
5. **If the capability is wanted later:** make it a meeting **proposal producer** (manual
   extraction) with `source_kind='meeting'`, evidence, lifecycle, approval and read-back — the same
   pipeline as B3. Do not build a second writer.
6. **Do not disable it during this review.** This document changes nothing.

---

## 8. Phase 6 — documentation governance

### 8.1 Does the proposed structure work for different agents?

The **three-layer structure** is right:

- **doctrine** — the rules an agent must not break;
- **current architecture facts** — the schema, routes, tools, stores, current phase;
- **adapters** — what each IDE loads.

The **filename choice** is the weak point. `CLAUDE.md` is auto-loaded by Claude Code, but not
necessarily by Cursor, Gemini, Kilo or a future agent. Making a model-specific file authoritative
means every other agent depends on an adapter being read; if the adapter is skipped, the agent
misses the safety rules. `AGENTS.md` is the de-facto cross-tool name and is the file this
environment actually loads. A tool-neutral `docs/PROJECT_DOCTRINE.md` with `AGENTS.md` as a thin
index is the most portable.

**Recommendation:** `AGENTS.md` (short, canonical index + non-negotiable rules) →
`docs/PROJECT_DOCTRINE.md` (the full doctrine) and `docs/ARCHITECTURE.md` (current facts);
`CLAUDE.md` and `GEMINI.md` are short adapters that point to both. This preserves the structure and
removes the model-specific authority.

### 8.2 Does it preserve safety-critical instructions?

Only if the migration **moves** the rules verbatim, not by summarizing. The root files already
contain the hard-won rules; the risk is a trim that loses one. The governance doc's "preserve
verbatim" list is a good start, but it should add:

- the **one proposal subsystem** rule (do not create a second proposal store/approval engine);
- the **one executor / one assistant / one identity** rule (already listed);
- the **project lifecycle authority** (Active/Frozen/Closed/unknown; fail closed);
- the **write classification** rule (`writePredicate` is the one answer; prefixless writes are
  named);
- the **proposal apply** rule (claim CAS, `wasApplied`, no second card);
- the **JARVIS** exception to "no workers" (the current contradiction);
- the **Telegram** current state (generation local, tool execution through the bridge, claim
  verification in Rust);
- the **B3 contract pointer** (`b3Proposals.ts` is a contract, not a production pipeline).

### 8.3 Migration order (no loss of essential rules)

1. **Create `docs/ARCHITECTURE.md`** from source facts (schema 42, 128/105/23 tools, 23 project
   tabs, stores, routes, providers, current phase). No trimming yet.
2. **Add the drift guard** (`docsConsistency.test.ts`) that parses source and fails on a stale
   schema/tool/tab count. Put it in CI before any large edit.
3. **Move release narratives** to `docs/releases/` (or keep them, but mark them historical). This
   is where the false "current" claims live.
4. **Create the canonical doctrine** (`docs/PROJECT_DOCTRINE.md` or a trimmed `AGENTS.md`) by
   moving the rules verbatim; do not rewrite them.
5. **Replace `CLAUDE.md`/`GEMINI.md` with short adapters** pointing to the doctrine + facts.
6. **Demote the nested instruction layer** (`docs/AGENTS.md`, `docs/PROJECT_RULES.md`,
   `docs/PROJECT_CONTEXT.md`) to appendices with no precedence claim.
7. **Fix `src-tauri/CLAUDE.md`** (module table, line counts, missing modules).
8. **Audit `.claude/settings.json`** for dead paths/commands.
9. **Update `README.md`** to point to the canonical doctrine/facts; keep it as the release identity
   page.
10. **Re-run the guard** and the documentation tests.

The governance doc's order puts the guard at step 8, after the trim. That is backwards: the guard
is what prevents the trim from shipping a stale fact. Move it to step 2.

### 8.4 What not to do

- Do not make all three root files "the single source of truth".
- Do not hand-maintain three 5–6 k-line copies.
- Do not delete the historical release notes; move them.
- Do not trim a safety rule into a summary.
- Do not let a guard assert a count it cannot derive; measure at the committed tree.
- Do not edit developer instructions as part of B3; this is a separate authorised task.

---

## 9. Phase 7 — decision verdict and sequence

### 9.1 Independently verified findings (the short list)

1. `decisionActionTracker` is an `app_state` singleton with a localStorage read and no
   rehydration (`decisionActionTracker.ts:56-57, 458-477`). **PROVEN.**
2. The only writer is the deferred `create_note` path (`toolExecutor.ts:5472-5528`). **PROVEN.**
3. The existing B3 dedupe key omits meeting/item identity and the test codifies collapsing
   different meetings (`b3Proposals.ts:120-146`; `projectIntelligenceB3.test.ts:138-146`).
   **PROVEN.**
4. Evidence is enforced only for `update_task` (`b3Proposals.ts:240-265`). **PROVEN.**
5. The proposal store accepts only mission/communication (`proposals.rs:146-150`) and trusts a
   caller key (`152-160`). **PROVEN.**
6. `claim()` is CAS, but a thrown handler leaves `approved` (`actionProposals.ts:279-353,
   381-385`). **PROVEN.**
7. `approved-proposal` is exempt from the high-impact gate (`humanApproval.ts:129-149`).
   **PROVEN.**
8. `apply_` is not a write prefix (`writePredicate.ts:46-86`). **PROVEN.**
9. Risk/RFI have no metadata/dedupe (`database.rs:857-879, 1452-1467`). **PROVEN.**
10. D-01, D-02, D-03, D-04, D-06, D-07 reproduce. **PROVEN.**
11. D-11's correction is right: `api_server.rs:842` verifies the claim. **PROVEN.**

### 9.2 Confirmed blockers to B3 implementation

**Blockers to any B3 code:**

- **B-1** Owner scope decision (tasks-only vs tasks+decisions). No implementation can start with
  both interpretations live.
- **B-2** ADR-02 identity contract corrections (duplicate/ordinal/atomic supersede/Rust
  validation). Without them, the proposal store can duplicate or mis-target.
- **B-3** ADR-03 apply corrections (high-impact/toolName allowlist, V-05 throw, post-claim
  revalidation, cancellation/read-back).
- **B-4** D-04 (`assignedTo`→`assignee`) and D-06 (direct `task:create` retirement/redirect). B3
  must not become a fourth meeting→task path.
- **B-5** Documentation canonical authority + current-state facts. B3 designed against the false
  picture is the package's own stated risk.

**Additional blockers to a decisions B3:**

- **B-6** V-10 containment before the decisions UI.
- **B-7** Remove the legacy tracker import from B3; no `source_meeting_id` from a note id.
- **B-8** Pin `create_decision` as the tool; classify `apply_meeting_proposals` if it is exposed.
- **B-9** Defer `create_risk`/`create_rfi` applies or add a durable marker (schema decision).

### 9.3 Architecture decisions ready for owner approval

- **ADR-01:** approve Option C **conditional on O-1**, with the import removed and the contract
  trimmed as in §3.6.
- **ADR-02:** approve the extension of `atlas_action_proposals` with the identity/supersede
  corrections in §4.5.
- **ADR-03:** approve per-item + optional bulk on the existing executor/claim/`wasApplied` stack,
  with the corrections in §5.8.
- **Documentation governance:** approve the three-layer structure with a tool-neutral canonical
  file and the guard-first order.

### 9.4 Decisions still requiring clarification

- **O-1** B3 scope (tasks-only vs tasks+decisions).
- **O-3** Legacy tracker import (recommend: no).
- **O-9** D-02/D-03 store ownership (which store is canonical).
- **O-10** D-01 fix or accept.
- **O-12** D-06/D-07 retirement/persistence.
- **O-14** Risk/RFI applies in v1 or deferred.
- Whether a decision can be created manually without a proposal (recommended: yes, through the
  executor/UI; proposal_id empty).
- Whether a decision can be superseded from the UI (recommended: yes; one transaction; status
  update + new row).

### 9.5 Recommended minimal prerequisite corrections

| Order | Correction | Why | Size |
|---|---|---|---|
| **P-0** | Owner decides O-1. | No architecture without scope. | decision |
| **P-1** | Contain V-10: remove/gate the 45–60 s deferred writer; guard test. | Authority/provenance before decisions. | small |
| **P-2** | Fix D-04 (`assignedTo`→`assignee`) and retire/redirect D-06 paths. | Meeting→task correctness; no fourth path. | small |
| **P-3** | Add `create_decision` to `writePredicate`/`toolScope`/sandbox gates; if `apply_meeting_proposals` is a tool, add `apply_` to `PREFIXLESS_WRITES`; test. | V-11/N-09. | small |
| **P-4** | Add Rust validation for `source_kind='meeting'`: key, project match, tool allowlist. | V-06/V-07/N-02. | medium |
| **P-5** | Make supersede atomic; add the duplicate/ordinal rules; add the text-hash check for `id:` and `ord:`. | ADR-02. | medium |
| **P-6** | Fix `approveAndApplyProposal`: `markFailed` on throw; post-claim revalidation; optional cancellation; read-back. | ADR-03/V-05. | medium |
| **P-7** | Defer risk/RFI applies; scope v1 to tasks + decisions. | N-08. | scope |
| **P-8** | Documentation: architecture facts + guard + tool-neutral canon. | Design stability. | medium |
| **P-9** | Optional, separate: legacy import with review flags. | Only if the owner asks. | large |

### 9.6 Reusable infrastructure and exact call paths

| Need | Reuse | Path |
|---|---|---|
| Durable proposal | `atlas_action_proposals` | `proposals.rs:134-215`; `ipc.atlasProposal.*` |
| Claim | CAS | `actionProposals.ts:279`; `proposals.rs:296-304` |
| Revalidate | project lifecycle + target | `actionProposals.ts:190-260`; add meeting branch |
| Apply | one executor | `approveAndApplyProposal` → `toolExecutor.execute` (`actionProposals.ts:306-353`) |
| Mutation truth | `wasApplied` | `toolOutcome.ts`; checked at `actionProposals.ts:323` |
| Authority | `createSystemAuthority` | `atlasRuntime/mutationAuthority.ts` |
| Lifecycle | `projectAuthority` / `projectLifecycle` | `projectAuthority.ts`; `projectLifecycle.ts` |
| Write classification | `writePredicate` | `writePredicate.ts:46-86` |
| Scope classification | `toolScope` | `atlasRuntime/toolScope.ts` |
| High-impact card | `humanApproval` + `ApprovalCard` | `humanApproval.ts:65-149`; note the approved-proposal exemption |
| Task dedupe | `create_task` | `toolExecutor.ts:5165-5222` |
| Artifact tasks precedent | nested executor + edge | `toolExecutor.ts:7134-7240` |
| Entity edge | `entity_link_create` | `toolExecutor.ts:12037`; permissive endpoints (validate in B3) |
| Meeting patch/read-back | `meetingMinutesEdit` | `lib/meetingMinutesEdit.ts` |
| Meeting staleness | `updated_at` | `registers.rs:2132-2160` |
| Hand-over | `handoverService` | add decisions; guard |
| Backup | `backup.rs` | derived coverage; drill |
| UI review | `ProjectIntelligencePanel` / `ApprovalCard` | communication-only today; add a meeting section |
| Bulk reporting | `BulkActionBar` / `bulkRegisterUpdate` | partial success + retained failures |

**Do not reuse:** `apply_workflow_proposals` as the durable store (it is conversation-scoped and
TTL'd); `aiIntegration`/`decisionActionTracker` as a writer; a new approval engine; a new proposal
table; a new executor.

### 9.7 Schema and migration risk

| Risk | Assessment | Mitigation |
|---|---|---|
| v43 additive table | Low. `IF NOT EXISTS`, no destructive change. | Migration runs twice; `advance_or_retry`. |
| `atlas_action_proposals` new columns | Low. Nullable/defaulted; existing rows keep their source_kind. | `ALTER TABLE ... DEFAULT`; `map_proposal` defaults. |
| Unique `proposal_id` on decisions | Medium. A double apply is refused by `claim` first; the index is a second guard. | Handle a unique failure as "already applied", not "failed". |
| `legacy_key` uniqueness | Low. Only if importing. | `INSERT OR IGNORE` + `legacy_unverified`. |
| FK to projects | Low. `ON DELETE CASCADE`; restore retries. | Drill a real chain; 0 rejected rows. |
| Restore ordering | Medium. The restore retries until stable. | Drill; assert the decision chain. |
| Hand-over/status coverage | Medium. A new register without hand-over/status guards will fail tests. | Add both in the same change. |
| ToolScope/backup coverage | Low. New tool/table requires classification and drill assertions. | `toolScopeCoverage`, `backup`. |
| `--test-threads=1` | Required for Rust. | The gate must use it. |
| Installed production | v3.79.36 schema 42; v43 is additive but the **installer upgrade path is UNVERIFIED**. | Do not claim installed acceptance; use an isolated build; mark NOT VERIFIED. |

### 9.8 Proposed B3 implementation order

**Phase 0 — approval (no code)**
1. Owner decides O-1.
2. Approve ADR-01/02/03 with the changes in this review; record the dispositions.
3. Approve the documentation-governance alternative.

**Phase 1 — prerequisites (code, small)**
4. Contain V-10; add the guard.
5. Fix D-04; retire/redirect D-06; decide D-07.
6. Add `create_decision` classification and (if used) `apply_meeting_proposals` write
   classification; tests.
7. Add Rust `source_kind='meeting'` validation (key, project, tool allowlist).
8. Make the apply catch mark failed; add the recovery query.

**Phase 2 — contract (pure, test-first)**
9. Correct `b3Proposals` identity: `id > no > ord`, duplicate-statement refusal, text-hash check
   for `id:`/`ord:`, `|` encoding, normalisation.
10. Add the atomic supersede command/contract.
11. Write the pure tests before the Rust migration (the existing `projectIntelligenceB3.test.ts`
    becomes the gate, but its cross-meeting assertion is inverted).

**Phase 3 — schema and data (if decisions)**
12. v43 migration: `project_decisions` + proposal columns; Rust commands; bindings.
13. Backup/restore drill; hand-over; status parity; UI.
14. `create_decision` handler; manual UI; read-back; no loop/JARVIS/Playbook.

**Phase 4 — meeting extraction and review**
15. Manual extractor (cloud-first; Local report-only) from the saved meeting row.
16. Proposal producer + review UI (per-item, optional bulk); apply through the one executor.
17. Stale/duplicate/concurrent tests; task dedupe extension with the source marker.

**Phase 5 — acceptance**
18. Unit + Rust (single-threaded) + native WebView2 + backup drill on a real-copy DB.
19. Live provider evidence only if available; otherwise NOT VERIFIED.
20. Optional legacy import (separate authorisation).

### 9.9 Stop conditions

Stop and report rather than proceed if:

- The owner has not chosen O-1.
- The V-10 writer cannot be contained before the decisions UI.
- A decision import is requested without per-row review or with note ids as meeting ids.
- The proposal toolName cannot be constrained per source kind.
- Duplicate-text items cannot be given a unique identity; make them report-only instead.
- An apply path would execute a gated tool without a human step.
- A proposed fix weakens `writePredicate`, mutation authority, lifecycle, `wasApplied` or the
  high-impact gate.
- A migration would be destructive or non-additive.
- The documentation canonical file remains ambiguous (two "single sources of truth").
- Acceptance would require claiming an installer/upgrade path that is UNVERIFIED.
- The implementation needs a second executor, assistant, proposal store, approval engine or
  orchestration loop.

### 9.10 Remaining non-blocking technical debt

- **D-01** conversation summary persistence (fix small, separate).
- **D-02/D-03** correspondence and activity store ownership (clarify; do not merge blindly).
- **D-05** incomplete `meetingMinutes` Playbook; `store_meeting_data` has no handler.
- **D-08** `project_briefs` legacy read path; document it accurately.
- **D-09** dead handlers (14); remove in a separate cleanup.
- **D-10** mojibake in `cloudConsent.ts:2,16,68,82` and `agent.ts:82` (user-visible; the bytes are
  valid UTF-8, so `sourceEncoding.test.ts` — which only checks a fatal UTF-8 decode — does not
  catch it; fix separately).
- **D-11** root docs' Telegram claim; correct in the documentation migration.
- **D-12…D-15** `CreateTaskDialog` data-changed, `get_project_overview` not in the loop, no
  `proposeJarvisWorkflow` caller, duplication.
- **R-01** notebook KB-switch race (not re-checked; NOT VERIFIED).
- **R-02** localStorage vs SQLite settings divergence (not re-checked; INFERRED).
- `apply_workflow_proposals` remains a conversation-scoped side path; do not confuse it with the
  durable proposal store.
- `aiIntegration`/`meetingPackGenerator` are a largely unconsumed island; decide whether to keep
  the read-only pack or remove it.
- The `record_decision`/`create_decision` naming should be fixed once, not aliased forever.
- The root docs' line-count tables and tool counts should be generated, not hand-maintained.

---

## 10. Appendix — evidence index

### 10.1 Key citations used

| Claim | File:line |
|---|---|
| Tracker types / singleton / writer / supersede | `src/renderer/lib/decisionActionTracker.ts:15-39, 56-61, 74-99, 104-112, 130-142, 444-477` |
| Tracker hydration | `src/renderer/lib/decisionActionTracker.ts:56-57, 458-477`; `src/renderer/App.tsx:195-198` |
| Deferred writer | `src/renderer/lib/toolExecutor.ts:5472-5528`; `src/renderer/lib/aiIntegration.ts:76-119`; `src/renderer/lib/meetingNoteProcessor.ts:132, 166` |
| Existing B3 keys | `src/renderer/lib/projectIntelligence/b3Proposals.ts:120-146` |
| Evidence only for update | `src/renderer/lib/projectIntelligence/b3Proposals.ts:240-265` |
| B3 cross-meeting test | `src/renderer/tests/projectIntelligenceB3.test.ts:138-146, 194-197` |
| Proposal table | `src-tauri/src/database.rs:2210-2244, 2326-2340` |
| Proposal create/validate | `src-tauri/src/commands/proposals.rs:134-215` |
| Proposal source validation | `src-tauri/src/commands/proposals.rs:146-150` |
| Proposal claim | `src-tauri/src/commands/proposals.rs:296-304` |
| Apply / claim / wasApplied | `src/renderer/lib/actionProposals.ts:190-260, 265-385` |
| High-impact origins | `src/renderer/lib/humanApproval.ts:65-149` |
| Write predicate | `src/renderer/lib/writePredicate.ts:46-86` |
| Executor guard chain | `src/renderer/lib/toolExecutor.ts:4192-4340, 4520-4740` |
| Task create / dedupe | `src/renderer/lib/toolExecutor.ts:5107-5222`; `src-tauri/src/commands/entities.rs:855-862` |
| Artifact tasks precedent | `src/renderer/lib/toolExecutor.ts:7134-7240` |
| Meeting item coercion | `src/renderer/components/meetings/meetingMinutesTypes.ts:331-347, 396-398` |
| Meeting model text | `src/renderer/lib/meetingMinutesService.ts:522-590` |
| Dialog `assignedTo` / save | `src/renderer/components/meetings/MeetingMinutesDialog.tsx:437-490` |
| Meeting update timestamp | `src-tauri/src/commands/registers.rs:2132-2160` |
| Conversation save/load | `src-tauri/src/commands/knowledge.rs:1746-1796` |
| Context load fallback | `src/renderer/lib/agentController.ts:6915-6965` |
| Telegram claim verify | `src-tauri/src/api_server.rs:842` |
| Project brief legacy | `src/renderer/lib/livingProjectBrief.ts:127-188, 908-975` |
| Risk/RFI schema (no metadata) | `src-tauri/src/database.rs:857-879, 1452-1467` |
| Task metadata | `src-tauri/src/commands/entities.rs:855-862` |
| Entity link permissive | `src-tauri/src/commands/operator.rs` (`entity_link_create`) |
| Tool counts | `src/renderer/lib/toolSchemas.ts` (`CHAT_TOOLS` 128; `LOCAL_TOOL_NAMES` 105; 23 cloud-only) |
| Schema 42 | `src-tauri/src/database.rs:2770-2841` |

### 10.2 Commands used (read-only)

- `git rev-parse HEAD`, `git rev-parse --abbrev-ref HEAD`, `git status --porcelain=v1`.
- `Get-ChildItem` over the two documentation packages.
- `Select-String` / `grep` over the cited source files.
- A read-only Node script to count `CHAT_TOOLS` function names and `LOCAL_TOOL_NAMES` entries.

No `npm`, `cargo`, build, installer, database, provider or Git mutating command was run.

### 10.3 Document inventory checked

**Decision package (11):** `README.md`, `ADR-01-decision-model.md`,
`ADR-02-meeting-proposal-identity.md`, `ADR-03-review-apply-contract.md`,
`D-01-D-07-validation-matrix.md`, `B3-dependency-graph.md`, `reuse-map.md`,
`reliability-remediation.md`, `documentation-governance.md`, `implementation-sequencing.md`,
`open-questions.md`.

**Discovery package (13):** `README.md`, `01`…`12` (system map, page inventory, execution
pipeline, JARVIS/agents, tool catalogue, data ownership, test coverage, documentation consistency,
reuse/impact, risks/debt, B3 readiness, open questions/sequence).

---

## Final verdict

**IMPLEMENTATION GATES NOT PASSED — B3 IS NOT READY TO IMPLEMENT AS DECIDED.**

The architecture is directionally correct and reuses the right primitives. Three of the four
decisions need changes before owner approval, and the two authority issues (V-10 and the
approved-proposal high-impact exemption) are not documentation problems — they are contract
problems that would let B3 be built on an unsafe boundary.

**Recommended disposition:**

- **ADR-01:** ACCEPT WITH REQUIRED CHANGES, conditional on O-1; no legacy import.
- **ADR-02:** ACCEPT WITH REQUIRED CHANGES (identity, duplicate text, atomic supersede, Rust key).
- **ADR-03:** ACCEPT WITH REQUIRED CHANGES (high-impact claim, tool allowlist, V-05 throw, risk/RFI
  deferral, post-claim revalidation).
- **Documentation governance:** ACCEPT WITH REQUIRED CHANGES (tool-neutral canon; guard first;
  `CLAUDE.md`/`GEMINI.md` as adapters).

**Task-only B3** is the shortest safe path. **Decisions-in-B3** becomes safe after P-1 (V-10), P-3
(tool classification), P-4 (Rust validation), P-5 (identity), P-6 (apply recovery) and the ADR-01
import removal. The owner should approve that corrected package before any B3 code is written.
