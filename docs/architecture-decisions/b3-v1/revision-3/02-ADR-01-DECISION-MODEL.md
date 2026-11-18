# 02 - ADR-01 (Revised 3) - Decision Model for B3 v1

> **STATUS: PROPOSED - AWAITING OWNER APPROVAL.**
> This ADR selects the decision model for B3 v1. It does not implement, migrate or authorise it.
>
> **Baseline:** `404f418f8ed1e599300df372f5ed923af403be94`, schema 42.

---

## 1. Decision

**PROPOSED.** B3 v1 adopts **Option A**:

> Decisions are extracted and displayed as **unapproved, report-only findings**. Option B (the
> existing `decisionActionTracker` as the canonical store) is rejected. Option C (a canonical
> `project_decisions` table) is deferred to a separate owner decision with its own ADR revision and
> migration.

No `project_decisions` table is created in v1, no schema number is reserved, and no legacy tracker
data is imported.

The reason is authority, not aesthetics: a decision shown as a project record must have a human
decision point, evidence and a durable audit trail. The only production writer of the legacy tracker
is the unapproved deferred writer (V-10); a canonical table built beside it would give that writer a
canonical-looking sibling.

---

## 2. What B3 v1 does with a decision

| Question | B3 v1 answer |
|---|---|
| Is a decision extracted? | Yes, as a candidate finding with a verbatim quote and a certainty. |
| Is it stored? | **No.** Not in `project_decisions` (does not exist), not in `decisionActionTracker`, not in `atlas_action_proposals`, not in `meeting_minutes.data`. |
| Is it displayed? | Yes, under **"Report only - not saved as a decision"**. |
| Does it have a status? | No. No `active` / `superseded` / `revoked` / `archived` in v1. |
| Can it be approved? | No. It is information. |
| Does it appear in the hand-over? | No. |
| Does it survive a restart? | No, by design. Re-extraction produces it again; the UI says so. |
| Can Atlas read it later? | No. There is no decision read tool in v1. |
| Does it create a task? | Only if the meeting text separately yields a task proposal; a decision does not imply a task. |
| Is one `atlas_activity` event written? | Optionally, one **counts-only** event. The decision text is never written to activity. If the existing activity vocabulary cannot represent it without a new type, skip the event; do not add an enum for B3. |

**Consequence stated honestly:** closing the review loses the findings. That is the price of not
building a register, and the UI must say it before the user relies on it. A durable decision record
is the deferred Option C, not a hidden middle store.

---

## 3. Why the legacy tracker is not the v1 decision model

**SOURCE FACTS (see [`11-SOURCE-LEDGER.md`](11-SOURCE-LEDGER.md)):**

| Fact | Source | Consequence |
|---|---|---|
| `decisionActionTracker` is an in-memory map mirrored to `app_state` with a localStorage cache. | `decisionActionTracker.ts:56-57, 444-477`; `durableState.ts` | Whole-document writes, no row query, no CAS, no unique constraint. |
| It reads localStorage in its constructor and has no rehydration hook after `hydrateAllDurableState()`. | `decisionActionTracker.ts:56-57`; `App.tsx:195-198` | A restored value can be invisible for the session. |
| The only production writer is the deferred `create_note` path. | `toolExecutor.ts:5472-5529` -> `aiIntegration.ts:76-119` | It is an **unapproved writer**, not a passive cache. |
| `supersedeDecision` appends `" (SÍÐAR BREYTT: ...)"` to the old text. | `decisionActionTracker.ts:130-142` | An import would carry a lossy mutation as the original. |
| `addDecision` pushes a new random id with no dedupe. | `decisionActionTracker.ts:74-99` | Re-extraction duplicates. |
| `meetingId` is the **note** id, not a `meeting_minutes` id. | `toolExecutor.ts:5502-5507`; `aiIntegration.ts:97` | Importing it as `source_meeting_id` would assert a link that does not exist. |
| No public API enumerates every project with decisions. | `decisionActionTracker.ts:115` | An import would read the `app_state` blob directly. |
| `TrackedAction` is a second action list beside `tasks`. | `decisionActionTracker.ts:27-39` | Reusing it would create a second task universe. |

**Verdict:** Option B is rejected. The tracker remains readable legacy data; it is not a source of
truth and is not imported.

---

## 4. V-10 - the unapproved deferred decision/action writer (separate P0)

### 4.1 Exact trace (SOURCE FACT)

```text
Atlas / CatchUp / autonomous loop
  -> toolExecutor case 'create_note'                       toolExecutor.ts:5388
  -> note:create (a canonical notes row)
  -> if projectId && content contains one of:
       fundur, meeting, mötun, viðtök, atkvaði, decision,
       action, aðgerð, agenda                             toolExecutor.ts:5475-5485
  -> setTimeout(45_000 + random*15_000)                   toolExecutor.ts:5493-5527
  -> processMeetingNoteWithAI(content, projectId, today, noteId)
                                                           toolExecutor.ts:5502-5507
       -> meetingNoteProcessor.processMeetingNote(...)
       -> decisionTracker.addDecision(..., meetingId=noteId)
                                                           aiIntegration.ts:97
       -> projectStateManager.addDecision(...)             aiIntegration.ts:99
       -> projectStateManager.incrementMeetingCount(...)   aiIntegration.ts:93
       -> decisionTracker.addAction(...)                   aiIntegration.ts:104
       -> projectStateManager.addActionItem(...)           aiIntegration.ts:107
       -> updateBriefWithMeeting(...)                      aiIntegration.ts:111
       -> projectStateManager.updateLastProcessed(...)      aiIntegration.ts:112
    -> no approval, no lifecycle re-read, no cancellation,
       no read-back, no wasApplied
```

### 4.2 Factual correction (C-23)

Revision 2 claimed the accented Icelandic keywords in the gate were mojibake and did not match
Icelandic input. **That claim is false and is withdrawn.**

**SOURCE FACT:** the source at `toolExecutor.ts:5475-5485` is valid UTF-8:
`'fundur'`, `'meeting'`, `'mötun'`, `'viðtök'`, `'atkvaði'`, `'decision'`, `'action'`, `'aðgerð'`,
`'agenda'`. The accented keywords match Icelandic input. The gate fires on both languages.

The P-1 requirement stands for a different and sufficient reason: the writer is an **unapproved,
uncancellable, lifecycle-unaware, unverified background write** reached from a note creation. The
encoding claim is not the reason. The separate `cloudConsent.ts` / `agent.ts` mojibake finding
(D-10) is a different issue and is not corrected here.

### 4.3 Authority analysis

| Question | Answer | Class |
|---|---|---|
| Does it write without explicit user approval? | Yes. The user approved creating a note; not model-extracted decisions or actions. | SOURCE FACT |
| Does it bypass the canonical mutation authority? | Yes. It writes `app_state` directly, not through `toolExecutor`, `createSystemAuthority`, `writePredicate` or the lifecycle gate. | SOURCE FACT |
| Does it write canonical tables? | No. It writes the tracker/brief/counts, not `tasks`, `rfis`, `project_risks` or `project_decisions`. | SOURCE FACT |
| Can it run after the project is frozen/closed? | Yes. The lifecycle check happened at `create_note` time; the timer runs 45-60 s later with no re-read. | SOURCE FACT for the timer race |
| Is it cancellable? | No. The timer handle is not stored. | SOURCE FACT |
| Does it verify its write? | No read-back, no `wasApplied`. | SOURCE FACT |
| Is it reachable in B2? | Yes. `create_note` is advertised, is in the autonomous whitelist, and is not in the approval-required set. | SOURCE FACT |

### 4.4 Required containment (PROPOSED; prerequisite P-1)

1. **Remove the deferred block.** Delete the `setTimeout(...)` block at
   `toolExecutor.ts:5472-5529`, including the keyword gate and the `processMeetingNoteWithAI` call.
   **Keep `create_note` and its canonical note write, toasts and events unchanged.**
2. **Do not delete data.** Leave every existing `app_state` tracker value and every existing brief
   in place. No migration, no rewrite, no clearing.
3. **Do not let the tracker become canonical.** No `create_decision` call from `aiIntegration`; no
   import; no new reader that presents tracker rows as B3 findings.
4. **Mark the tracker legacy and read-only in code.** Its write methods remain only for a test
   fixture; no production caller. A comment must state that `meetingId` is a note id.
5. **Do not repurpose the deferred feature silently.** If wanted later, it is a **manual
   meeting-proposal producer** on the B3 pipeline (same source identity, evidence, approval,
   read-back), not a second writer.
6. **Add guards that fail against the current code:**
   - a source guard that the `create_note` case contains no `processMeetingNoteWithAI` call and no
     `setTimeout` scheduling of meeting analysis;
   - a fake-timer test that creates a note containing every meeting keyword and asserts **no timer,
     no `addDecision`, no `addAction`, no project-state count, no brief update**;
   - a caller inventory test: `processMeetingNoteWithAI` has no production caller (only its own
     definition and tests), or the function is removed if the owner authorises removing the island;
   - a test that `create_note` still creates the canonical note, emits its event and returns an
     applied result.
7. **Test-layer correction.** `src/renderer/tests/phase2-e2e.test.ts:33-57` "verifies" the
   fire-and-forget writer by matching a hand-written literal against a regex. It reads no source and
   proves nothing. P-1 replaces it with the source-derived guard above.
8. **Activation gate.** No B3 meeting review UI may ship while the deferred writer is live. The gate
   is: P-1 merged, its guard green, and an independent reviewer has read the diff and confirmed the
   canonical `create_note` path is unchanged.

### 4.5 Classification correction

V-10 is a **separate, genuine P0 security/authority issue**. It is **blocking** for any meeting
review that claims decisions are report-only (because the app-wide claim would be false while the
timer is live). It is **not a technical dependency of task-only B3**: the timer does not write
`tasks`, so it cannot corrupt the B3 task pipeline. The owner must decide whether it blocks B3
activation or is an independent P0; this package recommends blocking.

---

## 5. Legacy tracker - the decisive rule

**PROPOSED.** The legacy tracker is **untrusted historical material**.

- It is **never** imported as a B3 prerequisite.
- Its contents are model output no human approved.
- Its `meetingId` is a note id and must never populate `source_meeting_id`.
- Its superseded texts already contain a lossy suffix; importing them would present a mutation as
  the decision.
- It has no project enumeration API; an import would read the `app_state` blob directly.
- It has no dedupe; re-running an import would duplicate.

### 5.1 If the owner ever wants the history (separate authorisation, not B3)

The only acceptable path is a **separate, authorised, review-gated migration** that:

1. reads the tracker **read-only**;
2. records `origin = 'legacy_tracker'` and a `legacy_unverified = 1` flag;
3. sets `status = 'archived'` (or a dedicated review state) so nothing imported is active until a
   human promotes it;
4. **never** sets `source_meeting_id` from the note id;
5. shows each row as "Legacy - unverified" until a human promotes or discards it;
6. stores `legacy_key = 'tracker:' + old.id` for idempotence;
7. imports decisions only, never `TrackedAction` into `tasks`;
8. is not a prerequisite for any B3 release.

That path needs its own ADR revision, migration drill, UI review and owner decision. It is deferred.

---

## 6. Future optional phase - canonical `project_decisions` (DEFERRED)

This section is retained so a future owner decision does not start from zero. It is **not approved**,
**not scheduled**, and **not a schema reservation**.

### 6.1 Conditions that would justify it

All of the following:

1. The owner wants "what did this project decide?" as a queryable, status-tracked, hand-over-able
   record, not a meeting report.
2. V-10 is contained and the tracker is accepted as legacy.
3. The owner explicitly authorises a new table and a migration.
4. A decision status vocabulary has one owner (`lib/decisionStatus.ts`) and a parity guard.
5. The hand-over and backup drill are extended in the same change.

### 6.2 Minimum contract (deferred sketch)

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
| `supersedes_id` | TEXT NOT NULL DEFAULT '' | chain; no FK |
| `superseded_by_id` | TEXT NOT NULL DEFAULT '' | chain; no FK |
| `legacy_key` | TEXT NOT NULL DEFAULT '' | unique partial index; import idempotency |
| `legacy_unverified` | INTEGER NOT NULL DEFAULT 0 | imported rows are not active until reviewed |
| `created_at` | INTEGER NOT NULL | epoch ms |
| `updated_at` | INTEGER NOT NULL | epoch ms |

Indexes: `(project_id, status, decided_at DESC)`; unique partial `proposal_id WHERE proposal_id <> ''`;
unique partial `legacy_key WHERE legacy_key <> ''`.

**Corrections to the reviewed sketch:**

- **No `source_quote_hash`.** The quote is stored; the item text hash is the identity guard.
- **`create_decision` is the only decision tool name.** `record_decision` is a finding kind, never
  a tool name. Both are deferred in v1.
- **`legacy_unverified` is part of the contract**, not an optional note.
- **The hand-over section and backup-drill assertions are gates**, not follow-ups.
- **The status vocabulary is spread from `lib/decisionStatus.ts`**, never retyped in a page or a
  tool enum.

### 6.3 Why not build it now

- It is not needed for the owner's v1 outcome.
- It adds a second writer surface while V-10 is still live.
- It requires a migration, Rust commands, a status owner, hand-over and backup-drill work.
- It would make the v1 review answer two questions at once, which is the scope expansion the owner
  asked to avoid.

---

## 7. Compatibility and consequences

| Area | Consequence |
|---|---|
| SQLite | **No decision table.** Schema remains 42 until an approved implementation. |
| Backup | Nothing new for decisions; the proposal table and task link are derived-covered. |
| Hand-over | No decision section; if a future register is approved, `handoverCoverage.test.ts` must fail until added. |
| Atlas tools | No `create_decision`, no `list_decisions`, no decision catalogue entry. |
| JARVIS / autonomous loop | No decision tool, no decision write. |
| Legacy tracker | Read-only legacy; no production writer after P-1; no import. |
| `projectStateManager` counts | Not a decision authority; V-10 containment stops the count writes. |
| Meeting review UI | Decisions visibly report-only; the wording is part of acceptance. |

---

## 8. Acceptance criteria for ADR-01

B3 v1 is acceptable only when all are proven:

1. **No decision table exists.** A real on-disk database at the B3 schema has no
   `project_decisions` table, no decision migration and no decision columns.
2. **No decision write path exists.** No B3 code calls `addDecision`, `supersedeDecision`,
   `archiveDecision`, `create_decision` or a decision Rust command.
3. **No import exists.** No code reads `decisionActionTracker` for B3; no `legacy_key` import.
4. **The V-10 writer is contained.** The `create_note` path schedules no deferred meeting analysis;
   a note containing meeting keywords writes no tracker/decision/project-state/brief change; the
   canonical note still lands.
5. **Report-only honesty.** The review labels decisions "Report only - not saved as a decision";
   closing loses them; re-extraction reproduces them; no count or badge presents them as records.
6. **No decision in the hand-over or Atlas context.** The hand-over has no decision section; the
   assistant context has no decision injection.
7. **The future phase is not pre-built.** No `decisionStatus.ts`, no `project_decisions` DDL, no
   dormant decision handler, no tool enum entry.
8. **The legacy data is preserved.** P-1 changes no `app_state` value and deletes no tracker row.
9. **The encoding claim is not resurrected.** The `create_note` keywords are tested as valid UTF-8;
   the P-1 guard is about authority, not mojibake.

---

## 9. Owner decisions required

1. Confirm decisions are report-only in v1 (recommended).
2. Confirm no `project_decisions` table in v1 (recommended).
3. Confirm no tracker import (recommended).
4. Confirm V-10 containment is a separate P0, blocking activation of a meeting review that claims
   decisions are report-only (recommended).
5. Confirm the future canonical phase is deferred to a separate owner decision (recommended).
6. If the owner wants durable decisions now, stop B3 v1 and commission a separate ADR revision and
   migration; do not add a decision store inside this scope.
