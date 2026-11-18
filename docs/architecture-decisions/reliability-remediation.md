# Separate Reliability-Remediation Recommendations

> **STATUS: PROPOSED — NOT APPROVED.**
> This file separates “fix this on its own track” from “this is B3”. It recommends, but does not
> implement, any correction.
>
> Baseline: `404f418f8ed1e599300df372f5ed923af403be94`

---

## 1. Classification rule

A correction belongs on a **separate track** when:

- it is a defect in an existing feature, not a B3 dependency;
- it can be fixed and verified without the B3 schema/tools/UI;
- bundling it would make the B3 change harder to review or roll back;
- it has its own user-visible failure mode.

A correction belongs **inside B3** when:

- the B3 contract would be unsafe or wrong without it;
- it changes the same files/contract the B3 work must touch;
- a B3 acceptance test would otherwise certify a broken path.

A correction is **deferred with explicit risk** when:

- it is a product/ownership decision, not a defect with one correct fix;
- fixing it is a cross-cutting refactor unrelated to B3;
- the risk is documented and the owner accepts it.

---

## 2. Separate track — recommended before B3 starts

| Priority | ID | Issue | Minimal correction (PROPOSED) | Verification | If deferred |
|---|---|---|---|---|---|
| **P1** | D-01 | `historySummary` is not written/read by the Rust conversation commands | Add `history_summary` to the `conversation_save` INSERT and the `conversation_load` SELECT; bind the optional value; return it | A Rust round-trip test with a real on-disk SQLite; a native long-conversation restart; the existing test must drive the real command shape, not a mock | Long conversations lose their compressed summary after restart; B3 chat review can appear forgetful |
| **P1** | D-01b | The localStorage fallback is only on a thrown error, not a `null`/empty save | Treat a null/empty save as a failed save; read the mirror; or remove the dual authority and rely on the durable command | A unit test returning `null`; a native forced-failure restart | The exact failure the fallback exists for can show an empty conversation silently |
| **P2** | D-05 | The `meetingMinutes` Playbook calls an unimplemented `store_meeting_data`; only the first action is used | Retire the built-in (remove from the catalogue) or implement the handler with all action items and the same approval/executor rules | Manual Run Now either works or the entry is gone; a source guard that the built-in tool name has a handler | A user sees a Playbook that cannot run; a partial implementation would silently drop actions |
| **P2** | V-04 | The meeting dialog saves the whole blob without `baseUpdatedAt` | Pass the loaded `updatedAt` as `baseUpdatedAt`; on conflict, show "the minutes changed — reload"; or explicitly document last-write-wins | A two-window concurrent edit test; a user-edit vs Atlas-patch test | A user edit can overwrite an Atlas correction (or vice versa) with no error |
| **P3** | D-02 | `email_intel` and `communications` are two correspondence stores | Document the ownership (register vs ledger/projection); do not merge in B3; if merging later, write a migration with a reconciliation report | A `docs/ARCHITECTURE.md` store table; a read of both stores for the same message; a future migration drill | A B3 decision citing email evidence can cite the wrong store; no immediate B3 impact |
| **P3** | D-03 | `agent_action_log` and `atlas_activity` are two histories | Document which surface reads which; name the B3 events; do not merge | A reader table in `docs/ARCHITECTURE.md`; a test that `/activity` and `list_atlas_activity` are not presented as the same thing | "What did Atlas do?" depends on the surface; no B3 correctness impact if B3 uses `atlas_activity` |
| **P3** | D-08 | `project_briefs` is legacy, but the docs can imply it is current | Mark it legacy/non-canonical in the docs; keep `livingProjectBrief` as a transient projection; do not build B3 on it | A source/doc check; the existing `legacyPersisted` flags | A future feature may read stale prose as current truth |
| **P3** | D-10 | Mojibake in cleanup/export strings | Fix the encoding at the source; keep `sourceEncoding.test.ts` | The encoding test; spot-check the exported text | Cosmetic/user-facing in an unrelated surface |
| **P4** | D-12 | `CreateTaskDialog` does not emit `DATA_CHANGED_EVENT` | Emit after a confirmed create | A UI refresh test | Stale counts until another refresh |
| **P4** | D-09 | Legacy/unadvertised handlers | Audit only; do not delete while a caller/tests may exist | A caller/test inventory | Low; the invariant still holds |
| **Deferred** | D-15 | Cross-register duplication (dates, activity, audits) | A dedicated dedup audit, not B3 | Inventory + targeted fixes | Maintainability, not correctness |
| **Deferred** | D-14 | Proactive JARVIS trigger not wired | A Phase C roadmap item; a paused proposal only | A design review + native test | No B3 impact |
| **No action** | D-13 | `get_project_overview` section allowlist | Intentional bound; keep | — | — |

---

## 3. Inside B3 — do not separate

These are B3 correctness, not “unrelated reliability”:

| ID | Why it is B3 | Where |
|---|---|---|
| D-04 (`assignedTo` vs `assignee`) | The B3 meeting→task surface is exactly this path; an unowned task is a wrong B3 outcome | ADR-03 §4.10; D-06 redirect |
| D-06 (direct `task:create`) | B3 must not become a fourth write path; duplicate/authority failure is the B3 failure mode | ADR-03 §4.10 |
| D-07 (ephemeral decisions) | This is the decisions half of B3 | ADR-01 |
| G-04/V-03 (unstable item ids) | The proposal source cannot be revalidated without it | ADR-02 §4.2 |
| V-01 (dedupe key) | The review set is wrong before extraction | ADR-02 §4.3 |
| V-02 (field evidence) | A model-invented owner/date would be approved as if evidenced | ADR-02 §4.4 |
| V-05 (stuck `approved`) | “Exactly once” is not true after a crash; B3 apply must recover | ADR-03 §4.7 |
| V-06 (meeting source columns) | The durable identity does not exist | ADR-02 §4.1 |
| V-07 (terminal duplicate row) | A denied/applied decision must not swallow a new one | ADR-02 §4.3 |
| V-08 (evidence truncation) | The quote used for revalidation must be exact | ADR-02 §4.7 |
| V-10 (unapproved deferred decision writer) | A decision UI cannot coexist with an unapproved canonical writer | D-01 matrix; ADR-01 §5.7 |
| V-11 (apply tool classification) | A write misread as a read bypasses every gate | ADR-03 §4.12 |

**V-05 note:** it also affects existing Mission/communication proposals. If the owner prefers, fix
it as a separate proposal correction **before** B3 certification, but the B3 apply contract cannot
claim exactly-once without it.

**V-10 note:** if the owner chooses ADR-01 A (decisions report-only), V-10 is still an authority
defect on an existing decision store; it should be fixed as a separate correction. It must not be
left live while B3 surfaces decisions.

---

## 4. Deferred with explicit risk

| ID | Risk accepted | Why defer | Trigger to revisit |
|---|---|---|---|
| D-02 | Two correspondence stores can disagree | Product ownership decision; not B3 | A B3 decision must cite email; a user reports a missing email; a backup/restore mismatch |
| D-03 | “Atlas activity” has two histories | They record different things; merging loses meaning | A user asks for one audit trail; a compliance requirement |
| D-08 | Legacy brief prose can look current | The code already flags `legacyPersisted`; B3 does not read it | A surface presents legacy prose as current |
| D-14 | Proactive JARVIS has no watcher trigger | Phase C roadmap; not B3 | A watcher is approved |
| D-15 | Duplication across registers/dates/activity | Cross-cutting refactor | A repeated defect proves the cost |

Each row must be recorded in `docs/ARCHITECTURE.md` (or the owner's risk register) so it is not
rediscovered as new.

---

## 5. Proposed minimal verification plan (not implemented)

### 5.1 Conversation durability (D-01/D-01b)

1. Rust test: save with `history_summary`, load, assert byte-identical.
2. Rust test: save with `history_summary = NULL`, load, assert `None`/empty, no error.
3. Renderer test: a `null` load falls back to the mirror (or the mirror is removed).
4. Native: a long conversation, restart, assert the summary is present and the assistant context
   uses it.
5. Negative: the old mock-based test must fail if the real command omits the field (do not mock the
   command shape).

### 5.2 Playbook (D-05)

1. Source guard: every built-in `step.tool` has a handler or the built-in is not in the catalogue.
2. If retired: the page no longer lists it; a manual run is impossible.
3. If implemented: a run with two action items creates both (or reports a partial with reasons),
   through the executor/approval; a frozen project refuses.

### 5.3 Dialog CAS (V-04)

1. Two windows load the same meeting; window A saves; window B saves with the stale
   `baseUpdatedAt`; B is refused with a conflict message.
2. Atlas `update_meeting_minutes` and the dialog cannot silently overwrite each other.
3. A read-back proves the survivor.

### 5.4 Store ownership (D-02/D-03/D-08)

1. A `docs/ARCHITECTURE.md` table: store, owner, writer, readers, backup, canonical?.
2. A source test that every store named in the table has a writer and a reader.
3. No code change.

### 5.5 V-10 authority

1. A test creates a note containing "meeting" and advances the timer; assert **no** decision/action
   is written without an approval.
2. If the feature is retired, a source guard that `processMeetingNoteWithAI` is not called from
   `create_note`.
3. If converted to proposals, the proposals are `pending`, evidence-backed, and reviewed.

---

## 6. Non-bundling contract

The B3 implementation PR/commit series must not include:

- the conversation `history_summary` change;
- the Playbook retire/repair;
- the dialog CAS change (unless the owner explicitly folds V-04 into B3);
- the correspondence/activity store merge;
- the legacy brief cleanup;
- the mojibake/export cleanup;
- the `CreateTaskDialog` event fix;
- the JARVIS Phase C trigger;
- the D-15 duplication audit.

Each of those has its own failure mode, its own test and its own rollback. Bundling them makes the
B3 review unable to distinguish “the new pipeline is wrong” from “an unrelated fix changed
behaviour”.

---

## 7. Risk if the separate corrections are skipped entirely

| Skipped | Consequence |
|---|---|
| D-01/D-01b | B3 chat review can lose context after a restart; the assistant may re-ask or contradict itself |
| D-05 | A visible Playbook remains broken; B3 is blamed for the meeting flow |
| V-04 | A user edit and an Atlas correction can silently overwrite each other; the proposal revalidation protects the proposal, not the minutes |
| V-10 | Unapproved model-authored decisions remain live; the new decision UI shows a store with an unaudited writer |
| D-02/D-03 | Two truths remain; future B3 evidence work starts from ambiguity |
| D-08 | Legacy prose can be mistaken for current project state |

None of these is a reason to delay the **design** decision; they are reasons to schedule the
corrections explicitly.
