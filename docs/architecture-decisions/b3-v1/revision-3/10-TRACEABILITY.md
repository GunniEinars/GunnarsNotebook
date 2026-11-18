# 10 - Traceability, Factual Corrections and Remaining Owner Decisions

> **STATUS: PROPOSED - AWAITING OWNER APPROVAL.**
> This document maps **every material finding** in
> [`../reviews/INDEPENDENT-B3-V1-CONTRACT-REVIEW.md`](../reviews/INDEPENDENT-B3-V1-CONTRACT-REVIEW.md)
> to its resolution in this revision. The review itself is **not edited**; this is the response.
>
> **Baseline:** `404f418f8ed1e599300df372f5ed923af403be94`, schema 42.

---

## 1. How to read

- **RESOLVED** - the contract now states the rule the finding required, in the named document.
- **RESOLVED WITH OWNER CHOICE** - the contract is coherent, but the owner must choose between two
  stated behaviours (document 01 §6).
- **DEFERRED** - outside v1, with a revisit trigger.
- **CORRECTED** - the finding was based on a false or imprecise fact; the corrected fact is recorded.
- **NOT APPLICABLE** - v1 does not build the capability.
- **NOT VERIFIED** - a runtime claim this documentation pass did not run.

IDs are the review's. Persistence findings `P-1...P-9` in review §5.2 are written **RP-1...RP-9**
here to avoid confusion with prerequisite IDs.

---

## 2. Scope and gate findings (review §3.2)

| ID | Finding | Disposition | Where / resolution |
|---|---|---|---|
| **S-1** | The "one path" claim is conditional on P-3; two direct `task:create` meeting paths remain. | **RESOLVED** | Scope §7 and §3: B3's one-path claim is **false until P-3 lands**; P-3 retires both paths; no redirect through the executor. |
| **S-2** | No structural guard against a background apply; only the absence of a caller. | **RESOLVED** | Scope §7: a source guard forbids `autonomousAgent`, `jarvis`, `playbooks`, Telegram bridge, Rust API server and renderer bridge from importing/calling the meeting upsert/apply; only the review surface may. |
| **S-3** | "Canonical apply" and "proposal write" are separated, but the proposal write is still a new IPC command. | **RESOLVED** | Scope §7 and ADR-02 §10: the command is a meeting-source **proposal writer** and a storage-level task-apply branch, not a canonical writer for arbitrary rows and not a second executor. |
| **S-4** | "No decision persistence" is consistent, but the UI must not imply otherwise; the honesty fix is separate. | **RESOLVED** | ADR-01 §2 and P-5: the label "Report only - not saved as a decision"; P-5 is a pre-B3 honesty fix, parallel, not a task-pipeline blocker. |

---

## 3. Identity findings (review §4.3)

| ID | Finding | Disposition | Where / resolution |
|---|---|---|---|
| **I-1** | "Item text" is undefined; `actionBy`/`dateRequired` are omitted from the evidence rule. | **RESOLVED** | ADR-02 §3.1, §4, §5.5: `itemText = topic + "\n" + content`; `actionBy`/`dateRequired` are separate evidence sources with their own quotes/offsets; a real four-field fixture is required. |
| **I-2** | P-3 would lose the structured owner/date the current dialog uses. | **RESOLVED WITH OWNER CHOICE** | ADR-02 §5.5 and B3-O10: `actionBy`/`dateRequired` are first-class evidence; conflicts are `needs_review`. If the owner rejects B3-O10, the loss is recorded explicitly. |
| **I-3** | Reconciliation can silently promote a changed value; the content anchor excludes value/occurrence. | **RESOLVED** | ADR-02 §6.3: promotion uses the **full promotion key** (content anchor + `valueKey` + `occurrenceId`); a different value supersedes; distinct non-empty tokens are never merged; the ambiguous sentence is replaced. |
| **I-4** | Pending proposals are not reconciled on normal editing; stale cards remain. | **RESOLVED** | ADR-02 §6.1-6.2 and P-12: bounded `reconcileMeetingProposals` on review load and after extraction; edit/delete/re-add/reorder/date/field cases expire or refresh only through the one `no:` -> `id:` completion; position is never identity; no stranded card; a tokenless item has no row. |
| **I-5** | Terminal/occurrence rule contradicts the retry rule; `applied` + occurrence could create a second action; occurrence is caller-supplied. | **RESOLVED** | ADR-02 §7: status- and occurrence-specific table; `applied`/`denied` never a new occurrence; `failed` only with its own id, `result_type=''`, no link; `expired` only with its own id; Rust validates the occurrence; tests listed. |
| **I-6** | Promotion can collide with `UNIQUE(dedupe_key)`. | **RESOLVED** | ADR-02 §6.3, §9.2: catch both unique constraints during promotion; return deterministic `terminal`/`conflict`; no raw SQL; two-row promotion test. |
| **I-7** | `certainty` and `fieldEvidence` have no storage. | **RESOLVED** | ADR-02 §4.4-4.5, §10; schema §2: `certainty`, `field_evidence`; storage validation, card, apply revalidation and restart tests; the extraction prompt requests certainty. |
| **I-8** | A meeting-date correction does not invalidate a date-bearing proposal. | **RESOLVED** | ADR-02 §6.2 step 2; ADR-03 §5.2/§9.9; schema `source_meeting_date`; a proposal that depends on that date for resolution expires, while a proposal with no due date or an absolute due date survives; test. |
| **I-9** | Offset and quote-length units are undefined across TS/Rust. | **RESOLVED** | ADR-02 §4.2: Unicode scalar values for offsets and the 500 bound; identical TS/Rust implementation; astral + Icelandic fixture. |
| **I-10** | Two normalisers are introduced. | **RESOLVED** | ADR-02 §4.1: `normaliseItemText` in `meetingMinutesEdit.ts` is the sole B3 owner; `normaliseMinutesText` remains title matching and is not used by evidence; exact seven steps; TS/Rust parity fixture. |
| **I-11** | Legacy locator wording is contradictory ("admitted" vs "cannot become a proposal"). | **RESOLVED** | ADR-02 §5.4: legacy is **displayed**, never sent to the upsert; `legacy:` is a defensive resolution refusal; no "admitted" wording. |
| **I-12** | `occurrence_id` description omits the expired re-raise. | **RESOLVED** | ADR-02 §7: occurrence is `''`, a failed proposal id for a manual retry, or an expired proposal id for an automatic re-raise; schema column description matches. |

---

## 4. Persistence and concurrency findings (review §5.2)

| ID | Finding | Disposition | Where / resolution |
|---|---|---|---|
| **RP-1** | The schema is missing `certainty` and per-field evidence. | **RESOLVED** | Schema §2: `certainty`, `field_evidence`; ADR-02 §4.4-4.5, §10; `evidence_text` remains a display excerpt, not the revalidation quote. |
| **RP-2** | Occurrence is caller-supplied and unvalidated. | **RESOLVED** | ADR-02 §7 and §10 item 15: Rust validates empty / failed own-id / expired own-id; never applied/denied; a fabricated occurrence is refused. |
| **RP-3** | The partial unique index and terminal rule must be tested together; verify `IN` in the predicate. | **RESOLVED** | ADR-02 §9.3; schema §3: partial index with `IN` and `source_item_token <> ''`, fallback to `status='pending' OR status='approved'`; two-concurrent upsert test; terminal `applied` + occurrence test. |
| **RP-4** | `BEGIN IMMEDIATE` must use the held mutex guard; a re-entrant `database::execute` deadlocks. | **RESOLVED** | ADR-02 §9.1; ADR-03 §5.2; schema §8: held `conn`, never `database::execute` inside; two-thread/on-disk test. |
| **RP-5** | Migration/downgrade compatibility and schema version are not stated. | **RESOLVED** | Schema §5.2-5.3, §7: additive defaults, old explicit INSERTs, named-column mapper, old positional task mapper, partial indexes ignore old rows; next free version, not reserved. |
| **RP-6** | `commitment_id` is `NOT NULL`; the meeting command must set `''`. | **RESOLVED** | ADR-02 §10 item 5; schema §2: meeting rows set `commitment_id=''` and `source_communication_id=''`; storage test. |
| **RP-7** | The meeting-scoped listing is undefined; the project-wide 200 cap can truncate. | **RESOLVED** | ADR-02 §12 and §13 item 16: add `sourceMeetingId` or a dedicated meeting-scoped query; test >200 project proposals and one meeting with several. |
| **RP-8** | State transitions are coherent only if CAS results are checked; a failed `markApplied` leaves no receipt. | **RESOLVED** | ADR-03 §6, §8: check every CAS; re-read on false; a failed `markApplied` is "written but unconfirmed" with the row id; fault injection. The meeting path removes the second write with the atomic receipt. |
| **RP-9** | No `certainty` index/filter decision. | **RESOLVED** | Schema §2 and ADR-02 §12: the meeting review list is small; no index in v1; the card query uses `certainty`; revisit only if a filter is added. |

---

## 5. Authority findings (review §6.2)

| ID | Finding | Disposition | Where / resolution |
|---|---|---|---|
| **A-1** | The marker is a writable field, not proof; verify provenance. | **RESOLVED** | ADR-03 §5.1: `tasks.created_by_proposal_id` is the proof, written in the task INSERT, immutable through `task_update`; metadata is provenance only. A forged metadata marker cannot mark applied. |
| **A-2** | `expire`/`claim`/`markApplied`/`markFailed` CAS results are ignored. | **RESOLVED** | ADR-03 §8: every transition checked; false -> re-read and report the actual status; a failed `markApplied` is truthful; fault injection. |
| **A-3** | The marker path skips the field verification the create path performs. | **RESOLVED** | ADR-03 §5.2 step 5 and §7 step 12: title always; assignee/due date when supplied; a mismatch is reported as "applied differs", never silent success. |
| **A-4** | Sandbox mode blocks the approved apply; the contract did not say so. | **RESOLVED** | ADR-03 §4.5: pre-check before claim; leave pending; "switch to Supervised"; sandbox gate not weakened; test. |
| **A-5** | Bulk selection is not clearly per-item human approval. | **RESOLVED** | Scope §3 and ADR-03 §3: **bulk deferred**; per-item approve/decline only; no "approve selected" in v1; native test. |
| **A-6** | "The existing proposal card" is ambiguous; there are two bespoke cards. | **RESOLVED** | ADR-03 §3: the meeting review renders its **own** per-item card through the one apply path; wording is "no new approval mechanism", not "no new UI card"; no second engine. |
| **A-7** | The apply audit identity says `mission-proposal`. | **RESOLVED** | ADR-03 §4.3: `meeting-proposal` (or neutral `approved-proposal`), never `mission-proposal`; correlation `meeting:<id>`. |
| **A-8** | The allowlist test should pin `originRequiresHumanApproval` and `requiresHumanApproval`, not only "not gated". | **RESOLVED** | ADR-03 §2.2, §11 item 5: three tests: the constant false, every allowed tool non-gated, a non-allowlisted tool refused before claim. |

---

## 6. Failure and idempotency findings (review §7.2)

| ID | Finding | Disposition | Where / resolution |
|---|---|---|---|
| **F-1** | A proven write after a throw has no receipt and no recovery. | **RESOLVED** | ADR-03 §5.2, §9.2, §9.4: the task+receipt transaction commits together; a throw after commit is applied from the link; a throw before commit is proven no-write; no real write without a receipt on the atomic path. |
| **F-2** | Recovery's "matching project and title" breaks on a normal edit. | **RESOLVED** | ADR-03 §6.3, §9.6: the link id + project is the proof; a title/assignee/date difference is "already applied; edited since", not a failure; test. |
| **F-3** | P-17 is narrower than the marker's threat surface. | **RESOLVED WITH OWNER CHOICE** | P-17: repo-wide audit of every `task:update` metadata caller, merge or omit; the atomic link removes metadata as proof regardless. If the owner rejects the link, P-17 is load-bearing and must be complete. |
| **F-4** | A crash before dispatch loses the action and the "re-extract" advice is wrong. | **RESOLVED** | ADR-03 §9.3, §9.5: claimed-not-dispatched is reconciled to `failed` `result_type=''` with "nothing was changed"; a safe manual retry with a fresh approval; the "re-extract" advice is removed. |
| **F-5** | The 10-minute approved reconciliation has no in-flight exclusion. | **RESOLVED** | ADR-03 §9.7: an in-process in-flight set plus the dispatch/link facts; reconciliation skips an active apply; a slow-handler test. |
| **F-6** | The title-duplicate backstop is best-effort and not concurrency-safe. | **RESOLVED WITH OWNER CHOICE** | ADR-03 §9.7 and failure matrix A26: the global rule is unchanged; two different proposals with the same title may race, accepted as residual; the link prevents a duplicate for the **same** proposal. A per-project mutex is optional, not a v1 requirement. |
| **F-7** | `markApplied` must be the same CAS as the receipt. | **RESOLVED** | ADR-03 §5.2, §8, §9.10: the receipt is part of the atomic `approved -> applied` update; a failure rolls back the task; a fault test proves no applied row without a receipt. |

---

## 7. Exact corrections C-1...C-23 (review §9.2)

| ID | Required correction | Disposition | Where |
|---|---|---|---|
| **C-1** | Terminal/occurrence rule status-specific; no new occurrence beside applied/denied; failed only with its id + `result_type=''` + no marker; expired only with its id; empty occurrence -> terminal; validate in Rust. | **RESOLVED** | ADR-02 §7; ADR-03 §9.5; tests in ADR-02 §13 item 10. |
| **C-2** | Reconciliation scoped to the full proposal key except token/locator; different value supersedes; never merge distinct non-empty tokens; rewrite the ambiguous sentence. | **RESOLVED** | ADR-02 §6.3. |
| **C-3** | Pending-row reconciliation on review load and after re-extraction; edit/delete/re-add/reorder tests. | **RESOLVED** | ADR-02 §6.1-6.2; P-12. |
| **C-4** | Define canonical `itemText`, meeting-date source, structured `actionBy`/`dateRequired`; real-item fixture; update prompt/evidence. | **RESOLVED** | ADR-02 §3.1, §4.1, §5.5, §11; B3-O10. |
| **C-5** | One normaliser; pin the algorithm; TS/Rust parity fixture. | **RESOLVED** | ADR-02 §4.1. |
| **C-6** | Offset/length units in Unicode scalar values; TS/Rust parity; astral + Icelandic fixture. | **RESOLVED** | ADR-02 §4.2. |
| **C-7** | Add `certainty` and `field_evidence`; storage validation, card, apply revalidation, read-back tests; certainty in the prompt. | **RESOLVED** | ADR-02 §4.4-4.5, §10, §11; schema §2. |
| **C-8** | Store the meeting date observed at extraction; expire a date-bearing proposal on change. | **RESOLVED** | ADR-02 §6.2; ADR-03 §5.2/§9.9; schema `source_meeting_date`. |
| **C-9** | Verify marker provenance; a title/assignee/date edit is "applied, edited since"; never mark applied from writable metadata. | **RESOLVED** | ADR-03 §5.1, §6.3, §9.6. |
| **C-10** | Check `expire`/`claim`/`markApplied`/`markFailed`; re-read on false; a failed mark after a write is "written but unconfirmed" with the row id. | **RESOLVED** | ADR-03 §8. |
| **C-11** | Throw-after-write receipt; no real write without a receipt. | **RESOLVED** | ADR-03 §5.2, §9.2, §9.4. |
| **C-12** | Remove title matching as proof; marker id + project is the proof; record edited-since. | **RESOLVED** | ADR-03 §5.1, §6.3, §9.6. |
| **C-13** | Choose safe manual retry or honest loss for crash-before-dispatch; add the test; remove wrong advice. | **RESOLVED WITH OWNER CHOICE** | ADR-03 §9.3/§9.5 and B3-O16: choose **safe manual retry with link proof + fresh approval** (recommended) or honest loss; either way the "re-extract" advice is removed. |
| **C-14** | Sandbox pre-check before claim; leave pending; tell the user to switch. | **RESOLVED** | ADR-03 §4.5. |
| **C-15** | Meeting review renders its own card through the same function; defer bulk or require each selected item to be seen; clarify A1.8. | **RESOLVED** | ADR-03 §3; scope §3/§5; **bulk deferred**. |
| **C-16** | Fix legacy wording; correct occurrence description; catch the `UNIQUE(dedupe_key)` collision during promotion. | **RESOLVED** | ADR-02 §5.4, §7, §6.3, §9.2. |
| **C-17** | Add a `sourceMeetingId` filter (or escaped prefix); test >200. | **RESOLVED** | ADR-02 §12, §13 item 16. |
| **C-18** | State old-binary compatibility; set `commitment_id=''`; state the schema version is taken at implementation. | **RESOLVED** | Schema §5.2, §7; ADR-02 §10 item 5. |
| **C-19** | Background-apply guard: no autonomous/JARVIS/Playbook/Telegram/API path may call the meeting upsert/apply; only the review surface. | **RESOLVED** | Scope §7; P-1/§3. |
| **C-20** | P-17 scope: audit every `task:update` metadata caller; repo-wide guard. | **RESOLVED** | P-17; ADR-03 §5.1. |
| **C-21** | Reclassify P-4/P-5/P-6/P-13/P-17; P-2 subsumed; do not make unrelated debt a blocker. | **RESOLVED** | Document 06 §2-3; §7 of this document. |
| **C-22** | Replace "no new approval card" with "no new approval mechanism"; the meeting review is a new UI card on the one apply path. | **RESOLVED** | Scope §3; ADR-03 §3; checklist A1.8 wording. |
| **C-23** | Correct the false mojibake claim; the Icelandic keywords are valid UTF-8; P-1 remains valid for the timer/approval reasons; the separate `cloudConsent`/`agent` mojibake is different. | **RESOLVED** | ADR-01 §4.2; document 11; no P-1 reason relies on encoding. |

---

## 8. Prerequisite classification (review §8 table)

| Review row | Finding / recommendation | Disposition in this revision |
|---|---|---|
| **P-0** Owner approval | Necessary; A/B/C/D split | **RESOLVED** - P-0; checklist 12. |
| **P-1** Contain V-10 | Yes as a P0 safety fix; not a technical dependency of task-only B3; correct the mojibake claim; tests right | **RESOLVED** - separate P0; mojibake withdrawn; same tests; blocking for the decisions-are-report-only claim. |
| **P-2** `assignedTo` -> `assignee` | Yes while the direct path exists; subsumed by P-3 | **RESOLVED** - P-2 is a source guard; P-3 removes the path; no second mapping. |
| **P-3** Retire direct paths | Yes for the one-path claim; preserve structured intent | **RESOLVED** - P-3; P-10 preserves `actionBy`/`dateRequired` or the loss is recorded. |
| **P-4** `apply_` classification | No for v1; optional future hardening; do not gate | **RESOLVED** - optional/future gate; required before any apply tool is exposed; not a v1 blocker. |
| **P-5** Report-only label | Honesty fix, not a runtime dependency; parallel | **RESOLVED** - pre-B3 honesty, parallel; required before the app-wide claim. |
| **P-6** Pure contract corrections | B3 design, not a runtime live correction; C gate classification | **RESOLVED** - pre-C design gate (design artifact, not a runtime code gate); C requires it; tests expanded with I-1/I-3/I-7/I-9/I-10. |
| **P-7** Generic apply corrections | Yes; affects existing Mission/communication | **RESOLVED** - separate residual reliability workstream; documented but **not** a B3 v1 gate and not a C gate; CAS, throw, recovery, read-back, cancellation, sandbox, marker, F-1/F-2/F-4/F-5. |
| **P-8** Meeting storage | Yes; add certainty/evidence, occurrence, pending reconcile, promotion collision, meeting listing, `commitment_id`, downgrade | **RESOLVED** - P-8; document 05; all addenda. |
| **P-9** Task idempotency/receipts | Yes; add marker provenance, CAS, throw-after-write, title-edit recovery, serialization/residual | **RESOLVED** - P-9; atomic link + receipt replaces the marker proof; F-6 residual stated. |
| **P-10** Extraction | Yes; add item text/structured fields, units, normaliser, certainty prompt, date snapshot, local mode | **RESOLVED** - P-10; B3-O9/10. |
| **P-11** Review UI | Yes; bulk, card reuse, sandbox, stale, certainty/evidence; native | **RESOLVED** - P-11; bulk deferred; own card; native gate. |
| **P-12** Revalidation branch | Yes; pending reconcile, date change, meeting listing | **RESOLVED** - P-12. |
| **P-13** Docs guard/facts | No runtime dependency; separate workstream | **RESOLVED** - separate; required before the final acceptance report, not implementation. |
| **P-14** D-01/D-01b | No; separate | **DEFERRED** - separate. |
| **P-15** V-04 CAS | No for B3 apply; real data-loss risk; separate | **DEFERRED** - separate; the atomic task command re-reads the meeting under `BEGIN IMMEDIATE`. |
| **P-16** D-05 Playbook | No; separate | **DEFERRED** - separate. |
| **P-17** Preserve metadata | Yes; B3 small; audit all writers | **RESOLVED** - P-17 expanded to every writer; the atomic link is the proof, P-17 is provenance/fallback. |

---

## 9. Owner inputs O-1...O-9 (review §9.4)

| ID | Review recommendation | This revision |
|---|---|---|
| **O-1** | Tasks-only vs tasks+decisions | **Tasks-only; decisions report-only** (B3-O1/O3/O4); owner may change. |
| **O-2** | Structured `actionBy`/`dateRequired` | **Include as evidence** (B3-O10); conflict -> `needs_review`; owner may reject and record the loss. |
| **O-3** | Bulk approval | **Per-item only; bulk deferred** (B3-O8). |
| **O-4** | Local extraction | **Allow clearly-labelled local proposals** (B3-O9); deterministic validation; no canonical write; owner may reject -> refuse. |
| **O-5** | V-10 containment | **Separate P0; recommend blocking activation** (B3-O11). |
| **O-6** | P-13 docs guard | **Separate**; before the final acceptance report, not implementation. |
| **O-7** | P-4 `apply_` prefix | **Optional now; required before any apply tool is exposed** (B3-O13). |
| **O-8** | P-15 meeting CAS | **Separate**; add an extraction/editor warning; the atomic command re-reads under `BEGIN IMMEDIATE`. |
| **O-9** | Date-bearing proposal after meeting-date correction | **Expire/re-extract** (B3-O15); non-date-bearing survives. |

---

## 10. Factual and source citation corrections

| # | Old claim | Corrected fact | Where |
|---:|---|---|---|
| 1 | The Icelandic keywords in the `create_note` gate are mojibake and do not match Icelandic input. | **False and withdrawn.** `toolExecutor.ts:5475-5485` contains valid UTF-8 `mötun`, `viðtök`, `atkvaði`, `aðgerð`; the gate matches Icelandic. P-1 is required for the unapproved timer/authority reasons. | ADR-01 §4.2; this document §7 C-23; source ledger §5. |
| 2 | "The existing proposal card" is a single shared component. | **False.** There are two bespoke cards (`ProjectIntelligencePanel`, `AtlasActivitySection`); the meeting review is a third UI card on the one apply path. Wording is "no new approval mechanism". | ADR-03 §3; scope §3; checklist A1.8. |
| 3 | The executor's `mustApprove` range is `4713-4728`. | **Precise range:** `4716-4731` (`toolExecutor.ts`). The semantic claim is unchanged. | ADR-03 §2.2; source ledger. |
| 4 | `humanApproval.ts:65-78` is the whole gated set. | **The set is at 65-78; `sync_calendar` is conditional at 103-127.** | ADR-03 §2.2; source ledger. |
| 5 | `create_note` keywords are at `5475-5484`. | **Precise range:** `5475-5485` (the array closes at 5485). | Source ledger. |
| 6 | `task_create` reads `assignee` at `entities.rs:855-862`. | **The read is 777-780; 855-862 is the metadata/INSERT.** Revision 2 already corrected this; re-confirmed. | Source ledger §7. |
| 7 | `evidence_text` is at `database.rs:2229`. | **The v36 column is at 2329; 2229 is `failure_reason`.** Revision 2 corrected; re-confirmed. | Source ledger §3. |
| 8 | The package treats `tasks.metadata.meetingProposalId` as proof. | **Corrected:** the proof is `tasks.created_by_proposal_id`; metadata is provenance only. | ADR-03 §5.1. |
| 9 | The apply ignores CAS booleans. | **Corrected:** every CAS is checked; false -> re-read and report the actual status. | ADR-03 §8. |
| 10 | A thrown handler is blindly `failed/unconfirmed`. | **Corrected:** re-read the link; applied if the transaction committed, failed/no-link if it did not, uncertain only when unreadable. | ADR-03 §9.1-9.2. |
| 11 | Recovery uses project + title matching. | **Corrected:** the link id + project is the proof; a title edit is "edited since", not a failure. | ADR-03 §6.3, §9.6. |
| 12 | The apply can report "expired" even when the expire CAS failed. | **Corrected:** re-read and report the actual status. | ADR-03 §8. |
| 13 | Bulk "approve selected" is per-item approval. | **Corrected:** bulk is deferred; no "approve selected" in v1. | ADR-03 §3. |
| 14 | Local extraction is report-only or refused. | **Corrected:** local may produce clearly-labelled, app-validated proposals; never canonical; owner may reject. | B3-O9; ADR-02 §11. |
| 15 | P-4 is a pre-B3 blocker. | **Corrected:** optional/future gate; required before an apply tool is exposed. | P-4; document 06. |
| 16 | P-6 is a pre-B3 code gate. | **Corrected:** P-6 is the pre-C design gate (a design artifact, not a runtime code gate); C requires it. | P-6; document 06; C gate correction; Revision 4 §6.1. |
| 17 | P-17 is the marker fix and is load-bearing. | **Corrected:** P-17 is a repo-wide provenance audit; the atomic link is the proof. | P-17; ADR-03 §5.1. |

The historical revision-2 documents and both independent reviews retain their original text. This
document is the authoritative correction record for decision purposes; it does not rewrite history.

### 10.1 Deliberate schema deviations from the reviewer's wish list

These are conscious choices with reasons, not drift:

| Choice | Reviewer's position | This revision | Reason |
|---|---|---|---|
| Add `source_item_token` | "Deliberately not added" (derivable; embedded in keys; recorded in `source_item_ref`) | **Added** | The extraction-time token cannot be derived from a stale locator after an edit/re-add, and the cross-token terminal/promotion rules need the fact that produced the row. `source_item_ref` is audit-only and is never parsed for authority. |
| Add `value_key` | The value is part of the full key, but no column was specified | **Added** | The promotion/supersede lookup needs an indexable, normalized value; parsing `tool_args` JSON in SQL would be brittle and slow. It is Rust-computed, never caller-supplied. |
| Add `dispatch_started_at` | Recovery needs to distinguish claimed-not-dispatched from dispatched-no-result, but no column was specified | **Added** | Without it, the two states cannot be told apart after a restart. It is a timestamp, not a new status. |
| Add `source_meeting_date` | I-8 requires invalidation on a meeting-date correction, but no column was specified | **Added** | The extraction-time meeting day is the reference a relative date was resolved against. It cannot be reconstructed after the meeting changes. |
| Add `source_extraction_engine` | B3-O9 requires a local-unverified label, but no column was specified | **Added** | The badge and audit must survive restart; the engine cannot be inferred from the proposal content. |
| Add `tasks.created_by_proposal_id` | The critical durability requirement asks for the smallest durable link; the reviewer did not name a column | **Added** | A writable metadata field and a title match are not proof. This column is written in the task INSERT, is immutable through `task_update`, and is uniquely indexed. |
| Do **not** add `source_quote_hash` | Reviewer suggested dropping it | **Dropped** | The exact quote and the item hash are the guards; a hash of a hash adds nothing. |
| Do **not** add `source_project_id` / ordinal | Derivable | **Dropped** | The proposal's `project_id` is validated against the meeting; the itemNo/label is in the audit ref. Position is not stored and is never identity. |
| Do **not** add a new status | Reviewer's concern | **No new status** | `dispatch_started_at`, the link and `result_*` carry the facts; `superseded`/`needs_review` are outcomes, not stored statuses. |

None of these is a second proposal store, a second evidence store or a second approval system.

### 10.2 New findings found while correcting (not in the review)

| ID | Finding | Resolution |
|---|---|---|
| **N3-01** | A model-supplied `proposalId`/`_proposalId` in `create_task` args could select an approved proposal branch and consume it. | The application id is **trusted execution context**, set only by `approveAndApplyProposal` for a meeting proposal; a model arg is ignored and stripped. ADR-03 §4.3/§7, P-9 test. |
| **N3-02** | Cloud extraction is a provider request carrying meeting text; the review did not state its consent boundary. | It must pass the existing `cloudConsent` interactive request grant bound to meeting/project/content/payload; denial/mismatch/headless sends nothing. ADR-02 §11, P-10 gate. |
| **N3-03** | A pre-claim `expire` with `pending|approved` could expire another actor's just-approved claim. | `expire` takes an expected status: `pending` pre-claim, `approved` post-claim; a pre-claim path cannot expire an approved row. ADR-03 §8. |
| **N3-04** | A renderer-only revalidation leaves a window between the check and the task INSERT. | The final meeting/item/field/date revalidation runs inside the task transaction under `BEGIN IMMEDIATE`; a concurrent meeting update serialises. ADR-03 §5.2/§9.9. |
| **N3-05** | A `failed` proposal could be retried with a re-extracted/reworded value. | The Retry action copies the failed row's frozen args/evidence; no re-extraction or model rewrite. ADR-03 §9.5. |
| **N3-06** | `source_item_token` is needed after the locator changes, despite the reviewer's "derivable" note. | It is stored as an extraction-time fact; `source_item_ref` remains audit-only. ADR-02 §3.3, schema §2, §10.1 above. |
| **N3-07** | A `no:` token is completed to `id:` when the item gains a persisted id. | The one permitted promotion updates the token/locator, audit ref and snapshot and recomputes keys in the same transaction. No other token change promotes. ADR-02 §6.2-§6.3. |
| **N3-08** | A terminal row's token can resolve to a live item whose content no longer matches (id/itemNo reuse). | A different live item counts as "not blocking" only if its text hash and quote match the terminal row; otherwise the token no longer identifies the original item -> blocking. ADR-02 §7.2. |

These are corrections, not new scope. None adds a table, a tool, a status or a second executor.

---

## 11. Review verdict and remaining position

The independent verdict was **CONDITIONAL - corrections required before owner approval**. This
revision answers the four concentrations the review named:

1. **Identity lifecycle:** item text, structured fields, promotion scope, pending reconciliation,
   terminal/occurrence, token transitions, promotion collision, certainty/evidence, meeting-date
   change, units and one normaliser are specified (ADR-02).
2. **Proposal persistence:** `certainty`, `field_evidence`, `value_key`, `source_item_token`,
   `source_meeting_date`, `dispatch_started_at` and the receipt columns exist in the proposed schema
   (document 05).
3. **Apply truth:** the immutable task link and the atomic task+receipt transaction replace the
   metadata marker; every CAS is checked; throw/crash/cancel/sandbox/stale-source paths are defined
   (ADR-03).
4. **Prerequisite classification:** P-1 is a separate P0; P-4 optional; P-5 honesty/parallel; P-6 is
   the pre-C design gate; P-7 is a separate residual reliability workstream (not a B3 v1 gate);
   P-13 separate; P-17 expanded; P-2 subsumed (document 06; Revision 4 §6.1).

This package **does not claim the independent gates have passed**. It claims the contract
contradictions have a written, internally consistent resolution and that the remaining choices are
explicit owner decisions, not hidden implementation assumptions.

---

## 12. Owner decisions still to be recorded (B3-O9...B3-O18)

These are restated from document 01 §6 and Revision 4 §9; none is silently assumed. B3-O13 is
already satisfied in v1 because no `apply_*` tool exists, but the acknowledgement is still recorded:

1. **Local extraction** (B3-O9): allow clearly-labelled local proposals or refuse.
2. **Structured `actionBy`/`dateRequired`** (B3-O10): include as evidence or record the loss.
3. **Atomic task link** (B3-O14): approve the `tasks.created_by_proposal_id` column and the
   transactional command, or accept the weaker uncertain-receipt contract.
4. **Meeting-date correction** (B3-O15): expire date-bearing proposals or define a re-resolution flow
   with fresh approval.
5. **Retry after dispatch** (B3-O16): safe manual retry with link proof or honest loss.
6. **V-10 blocking** (B3-O11): block B3 activation or run it as an independent P0 with the app-wide
   claim corrected.
7. **Documentation governance** (B3-O12): authorise the separate workstream now or later.
8. **Apply-tool write classification** (B3-O13): satisfied in v1 because no `apply_*` tool is
   exposed; it remains a standing rule before any future apply tool.
9. **NFC dependency** (B3-O17): approve the `unicode-normalization` crate or drop NFC explicitly.
10. **V1 reduction acknowledgement** (B3-O18): acknowledge that tokenless items are refused until the
    minutes are saved once.

If any of these is not decided, the corresponding behaviour is not approved; the package does not
pretend it is.

---

## 13. What remains NOT VERIFIED

- No built B2/B3 binary was run; no native WebView2 acceptance.
- No live provider extraction; no latency/quality evidence for cloud or local.
- No `npm test`, `cargo test`, migration drill, backup/restore drill or real-copy database open.
- No runtime reproduction of V-10 or the 45-60 s timer.
- No production database, Settings, credential, installer or upgrade path.
- The atomic transaction's power-loss behaviour and the exact SQLite partial-index predicate are
  **source-level expectations**, not runtime-verified here.

Every statement in this package is source-level or PROPOSED unless it says otherwise. The owner
should read the evidence labels accordingly.
