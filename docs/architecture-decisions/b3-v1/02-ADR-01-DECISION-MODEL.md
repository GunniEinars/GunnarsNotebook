# 02 - ADR-01 (Revised) - Decision Model for B3 v1

> **STATUS: PROPOSED B3 ARCHITECTURE - AWAITING OWNER APPROVAL.**
> This ADR selects the decision model for B3 v1. It does not implement, migrate or authorise it.
>
> **APPROVED B2 BASELINE:** `404f418f8ed1e599300df372f5ed923af403be94`, schema 42.
>
> **Scope condition, first:** this ADR governs **decisions only**. B3 v1 is **tasks-only** and
> decisions are **report-only findings**. The canonical decision register (Option C) is **not** part
> of B3 v1 and is **not approved** by this document. No `project_decisions` table is created, no
> schema number is reserved, and no legacy tracker data is imported.

---

## 1. Decision

**PROPOSED B3 ARCHITECTURE:**

> **B3 v1 adopts Option A: decisions are extracted and displayed as unapproved, report-only
> findings. Option B (the existing `decisionActionTracker` as the canonical store) is rejected.
> Option C (a canonical `project_decisions` table) is deferred to a separate owner decision with its
> own ADR revision and migration.**

The reasons are not aesthetic. They are the source facts in section 3 plus two authority
requirements the review established:

1. A decision shown as a project record must have a human decision point, evidence and a durable
   audit trail.
2. The only production writer of the legacy tracker is an **unapproved deferred model writer**
   (V-10). A canonical table built beside it would give that writer a canonical-looking sibling.

Option A satisfies the owner's stated v1 outcome ("decisions may be extracted and displayed") without
creating either problem.

---

## 2. What B3 v1 actually does with a decision

| Question | B3 v1 answer |
|---|---|
| Is a decision extracted? | Yes, as a candidate finding with a verbatim quote and a certainty. |
| Is it stored? | **No.** Not in `project_decisions` (does not exist), not in `decisionActionTracker` (legacy, untrusted), not in `atlas_action_proposals` (that store means "intent to change a row"), not in `meeting_minutes.data` (the extraction writes no meeting change). |
| Is it displayed? | Yes, in the meeting review, under a heading that says **"Report only - not saved as a decision"**. |
| Does it have a status? | No. There is no `active`/`superseded`/`revoked`/`archived` in v1. |
| Can it be approved? | No. There is nothing to approve; it is information. |
| Does it appear in the hand-over? | No. There is no decision record to include. |
| Does it survive a restart? | No, by design. Re-extraction produces it again. The UI says so. |
| Can Atlas read it later? | No. There is no decision read tool in v1. |
| Does it create a task? | Only if the meeting text separately yields a task proposal; a decision does not imply a task. |
| Is one `atlas_activity` event written? | Optionally, one **counts-only** event ("meeting proposals extracted: N tasks, M report-only findings"). The decision text is never written to activity. |

**Why not persist report-only findings in the proposal store?** The store's rows carry
`pending/approved/applied/denied/failed/expired` and are counted by proposal consumers. A finding
that can never be applied would either sit in `pending` forever (a false obligation) or need a new
terminal state (a second vocabulary). Neither is justified in v1.

**Consequence to state honestly:** closing the review loses the findings. That is the price of not
building a register, and the UI must say it before the user relies on it. The owner who wants
durable decisions chooses the deferred Option C phase, not a hidden middle store.

---

## 3. Evidence: why the legacy tracker cannot be the v1 decision model

**APPROVED B2 BASELINE facts (verified; see [`11-SOURCE-VERIFICATION.md`](11-SOURCE-VERIFICATION.md)):**

| Fact | Source | Consequence |
|---|---|---|
| `decisionActionTracker` is an in-memory map mirrored to `app_state` under `gunnars_notebook_decisions_actions`, with a localStorage cache. | `decisionActionTracker.ts:56-57, 444-477`; `durableState.ts` | Whole-document writes, no row query, no CAS, no unique constraint. |
| The singleton reads localStorage in its constructor and has **no rehydration hook** after `hydrateAllDurableState()`. | `decisionActionTracker.ts:56-57`; `App.tsx:195-198` | A restored database value can be invisible for the session. |
| The only production writer is the deferred `create_note` path. | `toolExecutor.ts:5472-5529` -> `aiIntegration.ts:76-119` | The tracker is not merely passive; it is an **unapproved writer**. |
| `supersedeDecision` mutates the old decision text by appending `" (SÍÐAR BREYTT: ...)"`. | `decisionActionTracker.ts:130-142` | A canonical import would carry a lossy mutation as the original. |
| `addDecision` always pushes a new random id and has no dedupe. | `decisionActionTracker.ts:74-99` | Re-extraction duplicates. |
| `meetingId` passed to `addDecision` is the **note** id returned by `note:create`, not a `meeting_minutes` id. | `toolExecutor.ts:5502-5507`; `aiIntegration.ts:97` | Importing it as `source_meeting_id` would assert a meeting link that does not exist. |
| There is no public API to enumerate every project with decisions. | `decisionActionTracker.ts:115` | An import would read the `app_state` blob directly. |
| `TrackedAction` is a second action list beside `tasks`. | `decisionActionTracker.ts:27-39` | Reusing it would create a second task universe. |

**Verdict:** Option B is rejected as the canonical model for the same reasons the reviewed package
gave, and Option C is not a v1 prerequisite. The tracker remains readable legacy data; it is not a
source of truth, and it is not imported.

---

## 4. V-10 - containing the unapproved deferred decision writer

This section is the Phase 1 requirement: **document how the unapproved V-10 writer will be contained
before B3 activation.** It is a prerequisite, not a B3 feature.

### 4.1 Exact trace (APPROVED B2 BASELINE)

```text
Atlas / CatchUp / autonomous loop
  -> toolExecutor case 'create_note'                       toolExecutor.ts:5388
  -> note:create (a canonical notes row)                   toolExecutor.ts:~5420-5470
  -> if noteData.projectId && content contains one of:
       fundur, meeting, mötun, viðtök, atkvaði, decision,
       action, aðgerð, agenda                             toolExecutor.ts:5475-5487
  -> setTimeout(45_000 + random*15_000)                   toolExecutor.ts:5493-5527
  -> processMeetingNoteWithAI(content, projectId, today, noteId)
                                                           toolExecutor.ts:5502-5507
       -> meetingNoteProcessor.processMeetingNote(...)     meetingNoteProcessor.ts:69+
          -> local backend extraction (Ollama)             meetingNoteProcessor.ts:86-90
       -> decisionTracker.addDecision(..., meetingId=noteId)
                                                           aiIntegration.ts:97
       -> projectStateManager.addDecision(...)             aiIntegration.ts:99
       -> projectStateManager.incrementMeetingCount(...)   aiIntegration.ts:93
       -> decisionTracker.addAction(...)                   aiIntegration.ts:104
       -> projectStateManager.addActionItem(...)           aiIntegration.ts:107
       -> updateBriefWithMeeting(...)                      aiIntegration.ts:111
       -> projectStateManager.updateLastProcessed(...)     aiIntegration.ts:112
   -> no approval, no lifecycle re-read, no cancellation,
      no read-back, no wasApplied
```

**A defect inside the gate (verified):** the accented Icelandic keywords are stored as mojibake in
the source (`mÃ¶tun`, `viÃ°tÃ¶k`, `atkvaÃ°i`, `aÃ°gerÃ°`), so they do not match Icelandic input.
The gate still fires on `fundur` / `meeting` / `decision` / `action` / `agenda`. Removing the block
makes this moot; if the deferred writer is ever restored, the keywords must be corrected (the
repository's `sourceEncoding.test.ts` rule applies).

### 4.2 Authority analysis

| Question | Answer | Class |
|---|---|---|
| Does it write without explicit user approval? | Yes. The user approved creating a note; they did not approve model-extracted decisions or actions. | PROVEN |
| Does it bypass the canonical mutation authority? | Yes. It writes `app_state` directly, not through `toolExecutor`, `createSystemAuthority`, `writePredicate` or the lifecycle gate. | PROVEN |
| Does it write canonical tables? | No. It writes the tracker/brief/counts, not `tasks`, `rfis`, `project_risks` or `project_decisions`. | PROVEN |
| Can it run after the project is frozen/closed? | Yes. The lifecycle check happened at `create_note` time; the timer runs 45-60 s later with no re-read. | PROVEN for the timer race |
| Is it cancellable? | No. The timer handle is not stored. | PROVEN |
| Does it verify its write? | No read-back, no `wasApplied`. | PROVEN |
| Is it reachable in B2? | Yes. `create_note` is advertised, is in the autonomous whitelist, and is not in the approval-required set. | PROVEN |
| Would containment break a needed feature? | No material break. The tracker reads are `meetingPackGenerator` (no UI consumer found) and `aiIntegration` getters. The brief is a transient projection. | PROVEN / INFERRED for the exact consumer inventory |

### 4.3 Required containment (PROPOSED; prerequisite P-1)

1. **Remove the deferred block.** Delete the `setTimeout(...)` block at
   `toolExecutor.ts:5472-5529`, including the keyword gate and the `processMeetingNoteWithAI` call.
   **Keep `create_note` and its canonical note write, toasts and events unchanged.**
2. **Do not delete data.** Leave every existing `app_state` tracker value and every existing brief
   in place. No migration, no rewrite, no clearing.
3. **Do not let the tracker become canonical.** No `create_decision` call from `aiIntegration`; no
   import; no new reader that presents tracker rows as B3 findings.
4. **Mark the tracker legacy and read-only in code.** Its write methods remain only for any
   test-only fixture; no production caller. A comment must state that `meetingId` is a note id.
5. **Do not repurpose the deferred feature silently.** If the capability is wanted later, it is a
   **manual meeting-proposal producer** on the B3 pipeline (same source identity, evidence, approval,
   read-back), not a second writer.
6. **Add guards that fail against the current code:**
   - a source guard that the `create_note` case contains no `processMeetingNoteWithAI` call and no
     `setTimeout` scheduling of meeting analysis;
   - a unit test that creates a note containing every meeting keyword and asserts **no timer, no
     `addDecision`, no `addAction`, no project-state count, no brief update**;
   - a caller inventory test: `processMeetingNoteWithAI` has no production caller (only its own
     definition and tests), or the function is removed if the owner authorises removing the island;
   - a test that replacing/removing the behaviour does not change `create_note`'s canonical note
     row, its toast/event, or `wasApplied`.
7. **Test-layer correction.** `src/renderer/tests/phase2-e2e.test.ts:33-57` currently "verifies" the
   fire-and-forget writer by matching a hand-written literal against a regex. It reads no source and
   proves nothing. It must not be counted as evidence for keeping the deferred writer; P-1 replaces
   it with the source-derived guard above. (This is a finding of this revision, not of the reviewed
   package.)
8. **Activation gate.** No B3 meeting review UI may ship while the deferred writer is live. The gate
   is: P-1 merged, its guard green, and an independent reviewer has read the diff and confirmed the
   canonical `create_note` path is unchanged.

### 4.4 What containment does not require

- It does not require deleting `decisionActionTracker`, `meetingNoteProcessor` or
  `aiIntegration` in this pass. Removing a whole island is a larger cleanup with its own risk; the
  requirement is that **no production path writes it without approval**.
- It does not require migrating or reading the tracker.
- It does not require a schema change.

---

## 5. Legacy tracker - the decisive rule

**PROPOSED B3 ARCHITECTURE:** the legacy tracker is **untrusted historical material**.

- It is **never** imported as a B3 prerequisite.
- Its contents are model output that no human approved.
- Its `meetingId` is a note id and must never populate `source_meeting_id`.
- Its superseded texts already contain a lossy suffix; importing them would present a mutation as
  the decision.
- It has no project enumeration API; an import would read the `app_state` blob directly.
- It has no dedupe; re-running an import would duplicate.

### 5.1 If the owner ever wants the history (separate authorisation, not B3)

The only acceptable path is a **separate, authorised, review-gated migration** that:

1. reads the tracker **read-only**;
2. records `origin = 'legacy_tracker'` and a `legacy_unverified = 1` flag;
3. sets `status = 'archived'` (or a dedicated review state) so nothing imported is "active" until a
   human promotes it;
4. **never** sets `source_meeting_id` from the note id;
5. shows each row as "Legacy - unverified" until a human promotes or discards it;
6. stores `legacy_key = 'tracker:' + old.id` for idempotence;
7. imports decisions only, never `TrackedAction` into `tasks`;
8. is not a prerequisite for any B3 release.

That path needs its own ADR revision, its own migration drill, its own UI review and its own owner
decision. It is listed as deferred in [`06-DEFERRED-CAPABILITIES.md`](06-DEFERRED-CAPABILITIES.md).

---

## 6. Future optional phase - canonical `project_decisions` (DEFERRED)

This section is retained so a future owner decision does not start from zero. It is **not approved**,
**not scheduled**, and **not a schema reservation**.

### 6.1 Conditions that would justify it

All of the following must be true:

1. The owner wants "what did this project decide?" as a queryable, status-tracked, hand-over-able
   record, not a meeting report.
2. V-10 is contained (P-1) and the tracker is accepted as legacy.
3. The owner explicitly authorises a new table and a migration.
4. A decision status vocabulary has one owner (`lib/decisionStatus.ts`) and a parity guard.
5. The hand-over and backup drill are extended in the same change.

### 6.2 Minimum contract (deferred design sketch, corrected)

| Column | Type | Rule |
|---|---|---|
| `id` | TEXT PRIMARY KEY | canonical row identity |
| `project_id` | TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE | project scope; lifecycle gate resolves it |
| `text` | TEXT NOT NULL | the decision, bounded at write time |
| `status` | TEXT NOT NULL DEFAULT 'active' | `active`, `superseded`, `revoked`, `archived`; unknown refused |
| `decided_at` | INTEGER | epoch ms; a date-only source resolves to local midday so the day cannot shift |
| `decided_by` | TEXT NOT NULL DEFAULT '' | free text; no FK |
| `origin` | TEXT NOT NULL DEFAULT 'user' | `user`, `atlas`, `legacy_tracker` |
| `source_meeting_id` | TEXT NOT NULL DEFAULT '' | `meeting_minutes.id` only; **never a note id** |
| `source_item_key` | TEXT NOT NULL DEFAULT '' | the same locator vocabulary as ADR-02 |
| `source_item_ref` | TEXT NOT NULL DEFAULT '' | audit locator, not authority |
| `source_quote` | TEXT NOT NULL DEFAULT '' | verbatim evidence, bounded |
| `source_item_text_hash` | TEXT NOT NULL DEFAULT '' | detects a rewritten item |
| `proposal_id` | TEXT NOT NULL DEFAULT '' | unique partial index; idempotency |
| `supersedes_id` | TEXT NOT NULL DEFAULT '' | chain; no FK (backup/restore simplicity) |
| `superseded_by_id` | TEXT NOT NULL DEFAULT '' | chain; no FK |
| `legacy_key` | TEXT NOT NULL DEFAULT '' | unique partial index; import idempotency |
| `legacy_unverified` | INTEGER NOT NULL DEFAULT 0 | imported rows are not "active" until reviewed |
| `created_at` | INTEGER NOT NULL | epoch ms |
| `updated_at` | INTEGER NOT NULL | epoch ms |

Indexes: `(project_id, status, decided_at DESC)`; unique partial `proposal_id WHERE proposal_id <> ''`;
unique partial `legacy_key WHERE legacy_key <> ''`.

**Corrections to the reviewed sketch:**

- **No `source_quote_hash`.** The quote is stored; the item text hash is the identity guard. A hash of
  a hash added no protection and left the algorithm undefined.
- **`create_decision` is the only decision tool name.** `record_decision` is a finding kind, never a
  tool name. (Both are deferred in v1.)
- **`legacy_unverified` is part of the contract**, not an optional note.
- **The hand-over section and backup-drill assertions are gates**, not follow-ups.
- **The status vocabulary is spread from `lib/decisionStatus.ts`**, never retyped in a page or a tool
  enum.

### 6.3 Why not build it now

- It is not needed for the owner's v1 outcome.
- It adds a second writer surface while V-10 is still live.
- It requires a migration, Rust commands, a status owner, hand-over and backup-drill work.
- It would make the v1 review answer two questions (task approval and decision canonicalisation) at
  once, which is exactly the scope expansion the owner asked to avoid.

---

## 7. Compatibility and consequences for B3 v1

| Area | Consequence |
|---|---|
| SQLite | **No decision table.** Schema remains 42 until an approved implementation. |
| Backup | Nothing new to cover for decisions; the proposal table is already covered by derived backup. |
| Hand-over | No decision section. If a future register is approved, `handoverCoverage.test.ts` must fail until it is added. |
| Atlas tools | No `create_decision`, no `list_decisions`, no decision catalogue entry. |
| JARVIS / autonomous loop | No decision tool, no decision write. |
| Legacy tracker | Read-only legacy; no production writer after P-1; no import. |
| `projectStateManager` counts | Not used as a decision authority. The V-10 containment stops the count writes it performed. |
| Meeting review UI | Decisions are visibly report-only; the wording is part of the acceptance. |

---

## 8. Acceptance criteria for ADR-01 (v1)

B3 v1 is acceptable only when all of the following are proven:

1. **No decision table exists.** A real on-disk database at the B3 schema has no `project_decisions`
   table, no decision migration and no decision columns.
2. **No decision write path exists.** No B3 code calls `addDecision`, `supersedeDecision`,
   `archiveDecision`, `create_decision` or a decision Rust command.
3. **No import exists.** No code reads `decisionActionTracker` for B3; no `legacy_key` import.
4. **The V-10 writer is contained.** The `create_note` path schedules no deferred meeting analysis;
   a note containing meeting keywords writes no tracker/decision/project-state/brief change; the
   canonical note still lands.
5. **Report-only honesty.** The meeting review labels decisions "Report only - not saved as a
   decision"; closing the review loses them; re-extraction reproduces them; no count or badge
   presents them as project records.
6. **No decision in the hand-over or Atlas context.** The hand-over has no decision section; the
   assistant context has no decision injection.
7. **The future phase is not pre-built.** No `decisionStatus.ts`, no `project_decisions` DDL, no
   dormant decision handler, no tool enum entry.
8. **The legacy data is preserved.** P-1 changes no `app_state` value and deletes no tracker row.

---

## 9. Owner decisions required

1. Confirm decisions are report-only in v1 (recommended).
2. Confirm no `project_decisions` table in v1 (recommended).
3. Confirm no tracker import (recommended).
4. Confirm V-10 containment is a pre-B3 prerequisite (recommended, blocking).
5. Confirm the future canonical phase is deferred to a separate owner decision (recommended).
6. If the owner wants durable decisions now, stop B3 v1 and commission a separate ADR revision and
   migration; do not add a decision store inside this scope.
