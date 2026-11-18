# 08 - Failure, Concurrency and Recovery Matrix

> **STATUS: PROPOSED - AWAITING OWNER APPROVAL.**
> Every row states the durable state and the truthful user-visible outcome. **No row is implemented
> or verified by this pass.**
>
> **Baseline:** `404f418f8ed1e599300df372f5ed923af403be94`, schema 42.

---

## 1. Apply and receipt scenarios

| # | Scenario | Durable state | Outcome | Retry? | Proof / note |
|---:|---|---|---|---|---|
| A1 | User approves one pending proposal | `pending -> approved` (claim CAS), dispatch marker set, then `applied` + link + receipt | "Created task X" read back | No | `claim()` + atomic transaction; the link is the proof |
| A2 | User declines | `pending -> denied` | "Declined; nothing was written" | No | `deny` CAS; zero canonical writes |
| A3 | Pre-claim revalidation is stale | `pending -> expired` (CAS checked) | "Not applied - <reason>" | Re-extract after fixing the cause; expired row id is the re-raise occurrence | No task; no claim |
| A4 | Pre-claim revalidation cannot read the source | stays `pending` | "Could not read the meeting; nothing was changed" | User retries later | A failed read is not a stale verdict |
| A5 | Claim CAS fails because another attempt won | actual status re-read (`approved`/`applied`/`expired`/`denied`) | The actual status, never a guessed one | Depends on the actual status | Re-read after false |
| A6 | Post-claim revalidation is stale | `approved -> expired` (CAS checked) | "Not applied - <reason>" | Re-extract | No task |
| A7 | Post-claim revalidation cannot read the source | `approved -> failed`, `result_type=''`, no link | "Could not re-read the meeting; nothing was written" | Fresh approval, new occurrence | Claimed but no dispatch; safe |
| A8 | Sandbox mode is active | stays `pending`; no claim, no dispatch | "Sandbox mode blocks AI writes; switch to Supervised. Nothing was changed." | User switches mode and applies | Pre-check before claim; sandbox gate not weakened |
| A9 | User cancels before claim | stays `pending` | "Cancelled before approval" | No | No write |
| A10 | User cancels after claim, before dispatch | `approved -> failed`, `result_type=''`, no link | "Cancelled before execution - nothing was changed" | Fresh approval, new occurrence | Proven no-write |
| A11 | User cancels after dispatch, before the handler | `approved -> failed`, `result_type=''`, no link | "Cancelled before execution - nothing was changed" | Fresh approval, new occurrence | Executor's cancellation check |
| A12 | User cancels while the task transaction is running | transaction settles; `applied` or rollback | The actual result | If rollback, a fresh retry may be offered after reconciliation | A committed write is never interrupted |
| A13 | Executor throws before the task transaction | `approved -> failed`, `result_type=''`, no link | "Not applied - nothing was changed" | Fresh approval, new occurrence | `classifyAfterThrow` |
| A14 | Executor throws after the task transaction committed | `applied` + link + receipt | "Applied; confirmation was interrupted" | No | Re-read; never mark failed |
| A15 | App crashes after claim, before dispatch | `approved`, dispatch null, no link | On next review: "Approval interrupted before anything was written" | Fresh approval, new occurrence | Reconciliation marks failed `result_type=''` |
| A16 | App crashes after dispatch marker, before the transaction | `approved`, dispatch set, no link | "Result not confirmed; the link proves no task was committed" | Manual retry only after a fresh read confirms no link; fresh approval | The atomic link is the proof; no automatic retry |
| A17 | App crashes during the task transaction | SQLite rolls back; `approved`, dispatch set, no link; or commits both | After restart: no link -> not committed; link -> applied | If no link, safe manual retry with fresh approval; if link, no retry | SQLite transaction + WAL; power-loss caveat in §5 |
| A18 | App crashes after the task transaction committed, before the UI receipt | `applied` + link + receipt (committed) | On restart: "Applied; task X" | No | The receipt is in the same transaction |
| A19 | `markApplied` fails on the generic path after a real write | `approved`, no receipt; the write may exist | "Written but unconfirmed" with the known row id if provable; otherwise uncertain | No until a human proves the row | Generic path only; the meeting path is atomic |
| A20 | `markFailed` fails after a proven no-write | stays `approved`, no link | "The failure was not recorded; the action is claimed but nothing was written" | Reconciliation can retry the mark; then a fresh approval | Re-read the actual status |
| A21 | The task INSERT succeeds but the proposal UPDATE fails inside the transaction | rollback: no task, proposal `approved` | "No task was created; the receipt could not be committed" | Fresh approval, new occurrence | One transaction |
| A22 | The proposal UPDATE succeeds but the task INSERT fails inside the transaction | rollback: no task, proposal `approved` | Same | Same | One transaction |
| A23 | The task row has an edited title/assignee/date after apply | `applied` + link + receipt; task row changed | "Applied; the task has been edited since" and the current row | No re-apply | The link is proof; title matching is not |
| A24 | A caller sends `metadata: {}` to `task_update` | `applied` + link + receipt; metadata may be wiped | "Applied"; provenance metadata may be lost | No re-apply | P-17 protects provenance; the link survives |
| A25 | Two concurrent applies for one proposal | one `claim()` wins; the other re-reads | One applies; the other reports the actual status | No duplicate | Claim CAS + atomic `applied` CAS + UNIQUE link |
| A26 | Two different proposals with the same title apply concurrently | two tasks may be created; the global title check is best-effort | Two honest results or one title-collision failure, depending on timing | Not a duplicate of one proposal | Accepted residual; no global rule change |
| A27 | The source meeting is deleted before apply | `expired` "the source meeting no longer exists" | "Not applied" | No (re-create the meeting or re-extract from another source) | Pre/post revalidation |
| A28 | The meeting moves to another project before apply | `expired` "the meeting now belongs to a different project" | "Not applied" | No | Five-way binding |
| A29 | The item is edited before apply | `expired` "the meeting item changed" | "Not applied; re-extract" | Re-extract | Hash/quote/field check |
| A30 | The item is reordered before apply | a token-bearing proposal is unaffected; a tokenless item has no proposal row | "Still valid" | No | Position is never identity; a token that no longer resolves expires |
| A31 | `actionBy` changes before apply | `expired` "the owner field changed" (if assignee supplied) | "Not applied" | Re-extract | Field evidence revalidation |
| A32 | `dateRequired` changes before apply | `expired` "the required date changed" (if due date supplied) | "Not applied" | Re-extract | Field evidence revalidation |
| A33 | The meeting date is corrected before apply and a due date is supplied | `expired` "the meeting date changed" | "Not applied" | Re-extract | `source_meeting_date` |
| A34 | The meeting date is corrected but no due date is supplied | survives if item/fields unchanged | "Still valid" + notice | No | Non-date-bearing |
| A35 | The project is frozen after extraction | `expired` with the lifecycle reason | "Not applied; the project is frozen" | No; reactivate and re-extract | Pre/post lifecycle check |
| A36 | The project lifecycle is unreadable | refuse before claim, stays `pending` | "Could not read the project; nothing was changed" | Retry later | Fail closed, no guessed authority |
| A37 | The proposal row is missing | `missing` | "That action no longer exists" | No | Read first |
| A38 | The proposal is already `applied` | `applied` | "Already applied" (with receipt) | No | Status check before claim |
| A39 | The proposal is `denied`/`expired` | actual status | The actual status + reason | Depends | Never resurrect |
| A40 | The proposal names a non-allowlisted tool | `expired` "not permitted" | "Not applied" | No | Storage + pre-apply allowlist |
| A41 | The proposal has a caller-supplied/forged project | refused at storage | "Refused" | No | Rust re-reads the meeting/project |
| A42 | The proposal has a caller-supplied hash/token/key | refused at storage | "Refused" | No | Rust recomputes |
| A43 | The apply authority is replayed | refused | "Not applied; the authority was already used" | Fresh approval | One-shot authority |
| A44 | The apply authority names a different tool/project/args | refused | "Not applied" | No | Content-bound authority |
| A45 | The task insert violates `UNIQUE(created_by_proposal_id)` | transaction rolls back; existing task returned/identified | "Already applied" / conflict | No | Unique link index |
| A46 | The task insert violates a foreign key (project gone) | transaction rolls back | "Not applied; the project no longer exists" | No | DB error surfaced truthfully |
| A47 | The proposal row is deleted while a linked task exists | task link remains, proposal missing | "A task exists but its proposal record is missing; inspect it" | No | Orphan link; manual reconciliation, never a duplicate |
| A48 | The task row is deleted after apply | proposal applied + link; task missing | "Applied, but the task was later deleted" | No re-apply | The link/receipt are historical; deletion is a later act |

---

## 2. Identity, extraction and concurrency scenarios

| # | Scenario | Durable state | Outcome | Note |
|---:|---|---|---|---|
| I1 | Two identical items with distinct tokens | two proposals (distinct anchors) | Two per-item decisions | `supersede_key` differs by token |
| I2 | Two identical items without distinct tokens | no proposals; `needs_review` | "Two items say the same thing; give them distinct numbers or save once" | No false merge |
| I3 | Duplicate itemNo used as a token | no proposals; `needs_review` | Same | Token not unique |
| I4 | Item reordered; token non-empty | same anchor; locator resolves by id/no | Proposal survives | Token is not positional |
| I5 | Item reordered; no token | `needs_review`; no proposal row | "Save the minutes once so the item has a stable identifier" | Position is never identity |
| I6 | First save materialises an id for a `no:`-token row | pending row completed to `id:...`; one row | `refreshed`; zero new rows | Full promotion key; a tokenless item had no row |
| I7 | First save materialises an id for a `no:`-token row but the title changed | different `valueKey` | Old pending superseded; new row | Never promote a changed value |
| I8 | Re-add with a new id, old id gone | terminal/live token rules | No duplicate task; or a new pending row if no terminal row | Section 7.2 token rule |
| I9 | Item edited while pending | hash/quote changed | Pending row expires "the meeting item changed" | Reconciliation |
| I10 | Item deleted while pending | locator and content gone | Pending row expires "the meeting item was removed" | Reconciliation |
| I11 | Item moved to another position while pending | the token still resolves to the same item | Pending row unaffected | Position is never identity |
| I12 | Item content anchor becomes ambiguous | multiple matches | Pending row expires "no longer uniquely identifiable" | Safe refusal |
| I13 | Meeting date corrected while pending, date-bearing | `source_meeting_date` differs | Pending row expires | I-8 |
| I14 | `actionBy`/`dateRequired` edited while pending | supplied field evidence mismatch only | Pending row expires only when that source field is actually used by the frozen proposal (supplied `assignee`/`dueDate` evidence); an unused change does not invalidate it | Never promote changed fields into frozen arguments |
| I15 | Re-extraction same value | same `dedupe_key` | `existing`; no new row | Idempotent |
| I16 | Re-extraction different value, old pending | same `supersede_key`, different key | old `expired` "superseded"; new inserted | Atomic supersede |
| I17 | Re-extraction while old `approved` | same `supersede_key`, different key | `conflict`; no expiry, no insert | Never expire an approved row |
| I18 | Re-extraction after terminal `applied`/`denied` | terminal row | `terminal`; no new row, whatever the occurrence | Final per anchor |
| I19 | Re-extraction after terminal `failed`, empty occurrence | terminal row | `terminal`; no new row | Retry needs its id |
| I20 | Manual retry after `failed` with `result_type=''`, no link | new row with occurrence = failed id | `created`; fresh approval | One retry |
| I21 | Second retry of a retry row | terminal retry row | `terminal`; no third | Bounded |
| I22 | Re-raise after `expired` with its id | new row with occurrence = expired id | `created` | After the cause is fixed |
| I23 | Re-raise after `expired` without its id | `terminal`/`refused` | No new row | No arbitrary occurrence |
| I24 | Fabricated occurrence | refused | No new row | Rust validates |
| I25 | Two concurrent upserts for one anchor | one actionable row | The second serialises and returns `existing`/`conflict` | `BEGIN IMMEDIATE` + unique index |
| I26 | Promotion collides with `UNIQUE(dedupe_key)` | transaction fails deterministically | `terminal`/`conflict`; no raw SQL | Catch both constraints |
| I27 | `INSERT OR IGNORE` would hide a constraint | not used | Checked insert + status-aware read | No silent no-op |
| I28 | Two pending rows with distinct tokens for one promotion key | `conflict` | No merge | Distinct tokens never merged |
| I29 | Legacy `decisions[]`/`actionItems[]` | report-only | No proposal; human save + re-extract | No id fabrication |
| I30 | Extraction with no project | refused | "A meeting without a project cannot be extracted" | No active-project fallback |
| I31 | Extraction on a frozen/closed/unknown project | refused | Lifecycle-specific reason | `canCreateProposal` false |
| I32 | Extraction provider fails | no partial silent set | Truthful error | No canonical write |
| I33 | Local extraction run | `extraction_engine='local'`; proposals only | Local badge; human approval | No cloud call, no canonical write |
| I34 | Local model unavailable | no proposals | Truthful refusal | No silent cloud |
| I35 | Extraction writes proposals only | canonical counts unchanged | Summary of dispositions | Real-SQLite diff |
| I36 | Review loads a project with >200 meeting proposals | meeting-scoped query returns the meeting's full set | No silent truncation | `sourceMeetingId` filter |
| I37 | Pending reconciliation runs twice | idempotent | Same state; no second write | Bounded, idempotent |
| I38 | Meeting update interleaves with the task transaction | SQLite serialises | Before -> stale/expire; after -> later edit | `BEGIN IMMEDIATE` |
| I39 | Item split/merge | text changes | New anchor/proposal; old expires | No false continuity |
| I40 | Astral character before the quote | scalar offsets agree | Valid quote/offset | TS/Rust parity |
| I41 | Decomposed vs precomposed Icelandic text | NFC equalises | Same hash | `unicode-normalization` |
| I42 | Curly quote vs ASCII quote | normaliser folds | Valid quote | One normaliser |
| I43 | Quote appears twice in the item | `needs_review` | No proposal | Ambiguity refused |
| I44 | Quote > 500 scalar values | refused | No proposal | No truncation |
| I45 | Quote offset supplied by caller disagrees | refused | No proposal | Rust recomputes |
| I46 | `field_evidence` quote absent/ambiguous | refused | No proposal | Per-field validation |
| I47 | `field_evidence` source unknown | refused | No proposal | Source vocabulary |
| I48 | `assignee` supplied with no evidence | refused | No proposal | Consequential field |
| I49 | `dueDate` relative phrase at storage | refused | No proposal | App resolves before storage |
| I50 | `certainty='hedged'` on an applicable kind | report-only | No proposal/apply | Hedged is information |
| I51 | `certainty` missing/invalid on an applicable kind | refused | No proposal | No default to confirmed |
| I52 | `actionBy` and prose person conflict | `needs_review` | No proposal | No silent choice |
| I53 | `dateRequired` and prose date conflict | `needs_review` | No proposal | No silent choice |
| I54 | Meeting date missing; relative date phrase | due date omitted | Summary says so | Never resolve against today |

---

## 3. Authority and scope scenarios

| # | Scenario | Outcome | Note |
|---:|---|---|---|
| S1 | `approved-proposal` names `delete_task` | refused before claim; storage refuses | Allowlist |
| S2 | `approved-proposal` names `publish_artifact` | refused before claim; storage refuses | Allowlist + high-impact truth |
| S3 | Allowlisted `create_task` is in `GATED_APPROVAL_TOOLS` (future change) | test fails; owner decision required | Constant test |
| S4 | Apply names a different project than the proposal | refused | Five-way binding |
| S5 | `toolArgs.projectId` disagrees with the meeting | refused at storage and pre-apply | Rust + renderer |
| S6 | Meeting has no project | extraction refused | No fallback |
| S7 | Project frozen/closed/unknown | expire, no write | Lifecycle |
| S8 | Sandbox mode | refuse before claim; stay pending | No bypass |
| S9 | A background module imports the meeting apply | source guard fails | C-19 |
| S10 | A background module imports the meeting upsert | source guard fails | C-19 |
| S11 | JARVIS/Playbook/Telegram/API tries to apply | no tool, no whitelist, no writer | Structural guard |
| S12 | `create_task` remains available to the loop for ordinary tasks | allowed | Different action |
| S13 | `apply_*` tool exposed without classification | gate fails; do not expose | P-4 |
| S14 | Review UI shows `approved` as done | native test fails | Only `applied` is success |
| S15 | Bulk "approve selected" present | UI/source test fails | Bulk deferred |
| S16 | Edit-before-approve present | UI/source test fails | Frozen args |
| S17 | High-impact card used for create_task | test/UX review fails | The proposal card is the step |

---

## 4. Decision and V-10 scenarios

| # | Scenario | Outcome | Note |
|---:|---|---|---|
| D1 | Meeting decision extracted | Report-only label; no row | ADR-01 |
| D2 | Review closed | Findings lost; re-extraction reproduces | UI says so |
| D3 | Legacy tracker contains decisions | Not imported; data preserved | ADR-01 §5 |
| D4 | `create_note` contains "fundur" after P-1 | No timer, no tracker/brief/count write; note lands | P-1 |
| D5 | `create_note` contains "mötun" after P-1 | Same; the keyword is valid UTF-8 | Corrected fact |
| D6 | `create_note` before P-1 | Timer writes tracker/brief/counts with no approval | V-10 live; P0 |
| D7 | A future decision table is proposed | Separate ADR/migration; not B3 | Deferred |

---

## 5. Durability caveats (stated, not hidden)

- The database uses `journal_mode = WAL` and `synchronous = NORMAL` (`database.rs:396-397`). A process
  crash is handled by SQLite's transaction rollback/commit semantics. A **power loss or OS crash**
  can lose the last committed transactions under `NORMAL`; it does not produce a half-written
  transaction. The atomic guarantee is about application/process crashes; power-loss durability is
  not separately verified.
- The exact tokens of an in-flight request aborted by a crash are unknowable; the ledger records
  measured where available and estimates otherwise.
- A compromised renderer or database editor can bypass the renderer-side authority and call a Rust
  command directly. The B3 threat model is the model/UI path, not a malicious local process. The
  Rust storage validation still refuses a non-allowlisted tool, a wrong project and a stale source.
- A concurrent `meeting_minutes_update` is serialised against the task transaction by
  `BEGIN IMMEDIATE`; a meeting edit that commits **after** the task transaction is a later edit, not
  a misattribution of the task. P-15 is the separate editor CAS.
