# Independent B3 v1 Revision 4 — Final Contract Verification

> **STATUS: INDEPENDENT REVIEW — NOT AN APPROVAL, NOT AN IMPLEMENTATION AUTHORISATION.**
>
> **Baseline verified:** `404f418f8ed1e599300df372f5ed923af403be94`, schema **42**.
>
> **Package reviewed:** `docs/architecture-decisions/b3-v1/revision-4/CORRECTIVE-ADDENDUM.md`;
> `docs/architecture-decisions/b3-v1/revision-3/` (README + documents 01-12);
> `docs/architecture-decisions/b3-v1/reviews/INDEPENDENT-B3-V1-REVISION-3-FINAL-VERIFICATION.md`;
> and the exact baseline functions named in the addendum's §8 impact map.
>
> **Method:** read-only source and document inspection at the baseline. No product code, test,
> migration, database, build, installer, native harness, provider call, Settings change, stage,
> commit or push was performed. No proposed document was edited. This report is the only file
> written.
>
> **Evidence labels:** **PROVEN** (read directly in source at the baseline), **INFERRED** (reasoned
> from proved source shape), **PROPOSED** (a contract statement the owner has not approved),
> **NOT VERIFIED** (needs a built binary, migration drill, native harness or live provider this
> pass did not run).

---

## 1. Verdict summary

| Area | Verdict | One-line reason |
|---|---|---|
| **Revision 4 contract** | **CONDITIONAL** | The identity, evidence, transaction, recovery and dependency mechanics are coherent and implementation-feasible. Two retained Revision 3 clauses still contradict the addendum because §0.2 does not supersede them: the C-gate in README §1 / doc 12 C2, and the "any `actionBy`/`dateRequired` edit expires" rule in ADR-02 §6.4/§8. |
| **Previous findings R-1...R-12** | **10 resolved; 2 still contradictory (documentation)** | R-1, R-2, R-3, R-4, R-6, R-8, R-10, R-11 are coherent; R-5/R-9 carry explicit implementation requirements; R-7 and R-12 remain contradicted by retained, unsuperseded clauses. |
| **Identity contract** | **PASS WITH IMPLEMENTATION REQUIREMENTS** | Tokenless admission is removed; `id:`/`no:` are durable; `no:` is **not** schema-unique and must be validated on the raw blob; the `coerceItem` random-id trap must be avoided. |
| **SQL uniqueness predicates** | **PASS** | The four predicates are valid SQLite partial indexes on the bundled engine; existing rows are excluded by the defaults. One implementation rule: only the meeting upsert may write `occurrence_id`. |
| **Transactional task creation** | **FEASIBLE WITH CONDITIONS** | One `BEGIN IMMEDIATE` on the held connection can do all seven steps; no second engine. The command must never call `database::execute` (deadlock) and must map committed outcomes to `Ok` for the wrapper. |
| **Outcome recovery and claim safety** | **PASS WITH ONE GAP** | The outcome read and the applied/link proof are correct. The recovery CAS predicate is underspecified; it must be bound to the observed owner/token and lease expiry, or INV-C3 has a spurious-refusal race. |
| **Dependency order** | **INTERNALLY CONSISTENT; PACKAGE INCONSISTENT** | The addendum's DAG has no cycle and C requires P-3/P-6. README §1 and doc 12 C2 still require P-7 and exclude P-6. That is the C-1 contradiction. |
| **Owner decisions B3-O9...O18** | **ACTIONABLE** | Recommendations and gates are in §8. No owner choice is approved on the owner's behalf. |
| **Final architecture** | **CONDITIONAL** | Not GO because two retained clauses contradict the corrected contract; not NO-GO because both are bounded documentation supersession corrections, not a new table, executor, approval engine, proposal store or identity model. |

**Final verdict:** **CONDITIONAL — ARCHITECTURE AND MECHANISMS COHERENT; TWO RETAINED-CLAUSE
SUPERSESSION GAPS (C-1 C-GATE, C-2 SUPPLIED-FIELD RULE) MUST BE CLOSED BEFORE OWNER APPROVAL. NO
REVISION 5 AND NO NEW DESIGN REQUIRED. NOT IMPLEMENTATION-AUTHORISED.**

---

## 2. Scope, method and source ledger

### 2.1 What this review covers

This is a documentation/source-contract acceptance review of the Revision 4 corrective addendum.
It verifies:

- the disposition of R-1...R-12, I-1...I-6, F-1...F-4, PR-1...PR-3 and A-1...A-3;
- identity and SQL-constraint behaviour against the real meeting and proposal persistence contracts;
- the transactional task-creation path against the real `task_create`, `tauriAdapter` and
  `with_transaction` source;
- outcome classification and claim/lease safety against the real executor and proposal CAS commands;
- the corrected prerequisite DAG and the task-only scope;
- the owner decisions B3-O9...B3-O18.

It does **not** restart architecture discovery, re-review unrelated B3 architecture, or require
runtime proof of unimplemented code. Runtime claims are labelled NOT VERIFIED; the contract is what
is being reviewed.

### 2.2 Baseline source facts used below

| Claim | Source at the baseline | Class |
|---|---|---|
| `meeting_minutes` has `project_id` (nullable, `ON DELETE SET NULL`), `data`, `meeting_date`, `updated_at` | `src-tauri/src/database.rs` (`MEETING_MINUTES_V21_MIGRATION`) | PROVEN |
| Meeting item has `id`, `itemNo` ("manually typed, e.g. 2.1.3"), `topic`, `content`, `actionBy`, `dateRequired` | `src/renderer/components/meetings/meetingMinutesTypes.ts:29-37` | PROVEN |
| `coerceItem` fabricates `id: i.id || \`i-${Math.random()}\`` and coerces `itemNo` to a string | `meetingMinutesTypes.ts:396-406` | PROVEN |
| `coerceMeeting` reads legacy `decisions`/`actionItems` when `items` is absent and falls back to today's date | `meetingMinutesTypes.ts:331-379` | PROVEN |
| The dialog saves the coerced `data` blob (so a first save persists the fabricated ids and the itemNos) | `src/renderer/components/meetings/MeetingMinutesDialog.tsx:476-490` | PROVEN |
| `normaliseMinutesText` is lowercase + dash-fold + whitespace-collapse + trim; there is **no** `normaliseItemText` today | `src/renderer/lib/meetingMinutesEdit.ts:30-36` | PROVEN |
| `minutesDay` reads `meetingDate` column, then `data.date`, then legacy `data.meetingDate` | `src/renderer/lib/meetingMinutesService.ts:96-117` | PROVEN |
| `meeting_minutes_update` replaces the whole `data` blob, can change `project_id`, has no CAS, and re-derives the flat date | `src-tauri/src/commands/registers.rs:2132-2161` | PROVEN |
| `atlas_action_proposals` v35 shape; v36 adds `source_kind`, `source_communication_id`, `evidence_text`; no `occurrence_id`, `source_meeting_id`, token, claim or receipt columns today | `src-tauri/src/database.rs:2211-2236, 2327-2329` | PROVEN |
| `atlas_proposal_create` accepts only `mission`/`communication`, uses `INSERT OR IGNORE`, and does not write `occurrence_id` | `src-tauri/src/commands/proposals.rs:134-214` | PROVEN |
| `claim` is `pending -> approved`; `mark_applied` is `approved -> applied`; `mark_failed` is `approved -> failed`; `deny` is `pending -> denied`; `expire` is `IN ('pending','approved') -> expired` | `proposals.rs:296-367` | PROVEN |
| `revalidateProposal` has communication then Mission branches only | `src/renderer/lib/actionProposals.ts:190-249` | PROVEN |
| `approveAndApplyProposal` claims, ignores `expire`/`markApplied`/`markFailed` booleans, and its catch does not classify | `actionProposals.ts:265-384` | PROVEN |
| The executor catch-all converts any throw/rejected invoke into `{notApplied:true,isError:true}` | `src/renderer/lib/toolExecutor.ts:13787-13804` | PROVEN |
| `wasApplied` treats `notApplied`, `isError`, `skipped` and the refusal sentence as not applied | `src/renderer/lib/toolOutcome.ts:44-59` | PROVEN |
| `create_task` resolves the project, normalizers, duplicate check, `task:create`, then emits side effects and returns `metadata.createdId` | `toolExecutor.ts:5107-5245` | PROVEN |
| `tauriAdapter` wraps a `_create` command as `{ data }` when the payload has no `data` key | `src/renderer/lib/tauriAdapter.ts:486-487` | PROVEN |
| `task_create` computes `sort_order` via `database::get_connection`, then inserts via `database::execute`; `map_task_row` reads positional 0-18 | `src-tauri/src/commands/entities.rs:728-915` | PROVEN |
| `task_update`'s UPDATE statement does not write `created_by_proposal_id`; it replaces metadata only when supplied | `entities.rs:1154-1162` | PROVEN |
| `database::execute` takes the global mutex; `with_transaction` holds the guard and issues `BEGIN IMMEDIATE` | `src-tauri/src/database.rs:2997-3027` | PROVEN |
| `project_lifecycle_set` is idempotent and stamps `lifecycle_changed_at` only on an actual change | `entities.rs:272-320` | PROVEN |
| `project:get` returns `lifecycle`, `status`, `lifecycleChangedAt`; the lifecycle outcome codes exist (`PROJECT_FROZEN`, `PROJECT_CLOSED`, `PROJECT_FINISHED`, `PROJECT_UNKNOWN`, `PROJECT_UNREADABLE`) | `src/renderer/lib/bindings/Project.ts`; `src/renderer/lib/projectLifecycle.ts` | PROVEN |
| `blockMutationForProjectId` fails closed on a read error with `PROJECT_UNREADABLE` | `src/renderer/lib/projectAuthority.ts:78-110` | PROVEN |
| `create_task` is not in `GATED_APPROVAL_TOOLS`; `originRequiresHumanApproval('approved-proposal')` is false | `src/renderer/lib/humanApproval.ts` | PROVEN |
| `writePredicate` classifies `create_`, `update_`, `edit_`, `publish_`, `resolve_` and named prefixless writes | `src/renderer/lib/writePredicate.ts` | PROVEN |
| `createSystemAuthority` supports one-shot, project-bound, content-bound authority | `src/renderer/lib/atlasRuntime/mutationAuthority.ts:296-317` | PROVEN |
| `resolveCommunicationDate` returns the **first** usable date in priority order and has no ambiguity/range signal | `src/renderer/lib/communications/dates.ts:136-249` | PROVEN |
| Bundled SQLite is rusqlite 0.32.1 / libsqlite3-sys 0.30.1; `sha2 = "0.10"`; `unicode-normalization` is **not** in `Cargo.toml` | `src-tauri/Cargo.toml:36,82`; `src-tauri/Cargo.lock` | PROVEN |
| The V-10 writer is live: `create_note` keyword path -> `processMeetingNoteWithAI` -> decisions/actions/brief | `toolExecutor.ts:5472-5529`; `src/renderer/lib/aiIntegration.ts:76-119` | PROVEN |
| The two direct meeting->task paths are live | `MeetingMinutesDialog.tsx:439,459`; `src/renderer/components/project/MeetingIntelligence.tsx:306` | PROVEN |

### 2.3 What was not run

No `npm test`, `cargo test`, `npm run gen:bindings`, build, installer, native WebView2 harness,
migration/backup drill, provider call, mailbox/calendar call or production database access was run.
Every behavioural claim about a future B3 implementation is **NOT VERIFIED**.

---

## 3. Previous-finding closure matrix

The categories are the mission's four: **Resolved coherently**, **Resolved subject to an explicit
implementation requirement**, **Still contradictory**, **Outside B3 scope**.

### 3.1 R-1...R-12

| Finding | Severity | Revision 4 disposition | Independent verification | Verdict |
|---|---|---|---|---|
| **R-1** post-commit task reported as "Nothing was changed" | Blocking | §4.1 source trace; §4.2 `atlas_meeting_proposal_outcome`; §4.3 outcome-read-before-failure; §4.7 truth table; non-fatal post-write work | Source confirms the executor catch-all (`toolExecutor.ts:13787-13804`) converts a post-commit throw/lost response into `notApplied`. The contract now reads the durable link first and never classifies failure before it. The applied+link case is closed. The algorithm does not explicitly branch on `pending` (pre-claim failure) or `failed`, so those two statuses fall through the "# status == 'approved', no link" text. The CAS predicate would affect 0 rows and the reported message is still true (no task), but the branch is unspecified. | **Resolved subject to an explicit implementation requirement** (add explicit `pending` and `failed` branches; see M-3) |
| **R-2** lifecycle outside the transaction | Blocking | §2.1 step 4 CASes `lifecycle`, `status`, `lifecycle_changed_at` and the authorised `canApplyMutation` flag; §2.2 lock/ordering proof; a pre-handler lifecycle refusal becomes an expiry (§4.3) | `project:get` exposes the three fields; `project_lifecycle_set` stamps only on change; `with_transaction` holds the global guard and `BEGIN IMMEDIATE`; a competing writer cannot interleave. The policy remains in `projectLifecycle.ts` by design; Rust performs equality, not a second policy. | **Resolved coherently** |
| **R-3** first-save + reorder strands a tokenless row | Blocking (identity) | §1.1 removes tokenless admission; §1.2 admits only persisted `id:` or unique `no:`; no `ord:` stored or resolved | The rule is implementable, but the source has a trap: `coerceItem` fabricates `i-<random>` ids for items with no persisted id, and the dialog persists them on save. The contract says "persisted id", so the extractor/upsert must read the **raw stored blob**, never the `coerceMeeting` view, or a freshly fabricated random id would look like a stable identity. | **Resolved coherently**, with the raw-blob requirement (M-6) |
| **R-4** five-way project binding overwritten | Blocking (authority) | §3.1 refuses a present `tool_args.projectId` mismatch; injects only when absent; §3.2 receipt table; the old spread is removed | The addendum's code shape is the correct one: `if present && != P1 -> refuse; if absent -> inject`. P1-P7 are named with mismatch classes and zero-write receipts. | **Resolved coherently** |
| **R-5** recovery has no claim owner | Blocking (recovery) | §4.4 adds `claim_owner`, `claim_token`, `claim_lease_until`; claim CAS; dispatch CAS; lease-gated recovery; no boot re-execution | The claim is `pending -> approved`, so a second window cannot reclaim an approved row. The recovery table skips a live lease. The exact recovery CAS predicate is **not stated**; if it is only `WHERE status='approved'`, a lease renewal can be raced between the read and the CAS. The outcome remains safe (no duplicate, no false applied) but INV-C3 is not literally guaranteed. | **Resolved subject to an explicit implementation requirement** (bind the recovery CAS to the observed owner/token and lease expiry; see M-2) |
| **R-6** expired chain bounded at one | Required (identity) | §1.5 tip rule + unique occurrence index; E1->E2->E3; older rows are history; failed retries bounded at one per original | The chain is coherent: E2 cites E1 (E1 tip), E3 cites E2 (E2 tip); citing E1 again is refused because E1 has a child. The unique occurrence index makes one child per parent structural. The original's dedupe key still blocks a fresh "new original" for the same value, so the chain cannot be bypassed by omitting the occurrence. | **Resolved coherently** |
| **R-7** P-6/P-7/C circular | Required (prerequisite) | §6.1 makes P-6 an explicit pre-C design gate; C requires P-3 and P-6; P-7 becomes a separate pre-existing reliability track | The addendum's DAG is internally consistent. **But** §0.2 supersedes only "README §3, §5" and "Doc 06 §2, P-7/P-9/P-11/P-17"; it does **not** supersede README §1 or doc 12 C2. Those retained documents still say C requires P-3 **and P-7**, and that **P-6 is not a C2 gate**. The package therefore states two opposite implementation-start gates. | **Still contradictory** (C-1; documentation supersession gap) |
| **R-8** P-9/P-11 understate P-12 | Required (prerequisite) | §6.2 adds P-12 to P-9/P-10/P-11; P-17 is provenance only; P-9 does not depend on P-17 | The table and the sequence agree on P-12. P-17 is correctly demoted. | **Resolved coherently** |
| **R-9** date resolver cannot detect ambiguity | Required (date/evidence) | §1.7 adds `resolveCommunicationDateCandidates` in the same module: all day candidates, `ambiguous`, `range`, `monthOnly`; `resolveCommunicationDate` is the first candidate projection | The existing resolver returns the first match and has no ambiguity/range signal. The new function is the right shape. One implementation requirement: the projection must continue to return the current first date for range phrases, or existing communication behaviour changes; the range detector needs new patterns, so "the same patterns" is an overstatement. | **Resolved subject to an explicit implementation requirement** (projection parity; see M-7) |
| **R-10** date-resolution basis not CASed | Required (date basis) | §1.9 makes `source_meeting_date` the day used to resolve a relative phrase; basis `meeting_date` requires equality with the fresh meeting day; absolute/no date stores `''`; the upsert compares, never overwrites | `minutesDay` is the right parity source. ADR-02 §5.5 item 6 already says a relative phrase cannot be resolved when the meeting has no date, which closes the unknown-day case. The implementation must reject `basis='meeting_date'` with an empty basis. ADR-02 §11 step 3 still says "capture `source_meeting_date = minutesDay(record)`" unconditionally; that is a low-severity retained-clause clarification (C-3). | **Resolved coherently**, with the storage-validation and C-3 clarifications |
| **R-11** column naming / token naming | Low | §0.2 and §1.2 use one name `source_extraction_engine`; `source_item_token` is named in the metadata list | The addendum uses the single name consistently. | **Resolved coherently** |
| **R-12** minor rules (supplied fields, token change, CAS branches, non-fatal Activity) | Low | §1.4 step 4 uses the supplied-field rule; §1.4 classifies every token change; §4.6 lists every CAS branch; §4.3 makes post-write Activity non-fatal | The addendum's rules are correct, **but** ADR-02 §6.4 and §8 still say "if `actionBy` or `dateRequired` changed, the pending row expires" without the supplied-field qualifier, and §0.2 does not supersede either clause. An implementer reading the retained ADR would expire a proposal when an unused field changed; §1.4 says not to. | **Still contradictory** (C-2; documentation supersession gap) |

### 3.2 I-1...I-6

| Finding | Disposition | Verdict |
|---|---|---|
| **I-1** first-save promotion defeated by reorder | Tokenless admission removed; the scenario is unreachable | **Resolved coherently** (with M-6: raw blob, not `coerceMeeting`) |
| **I-2** expired chain bounded at one | Tip rule + unique occurrence index | **Resolved coherently** |
| **I-3** date resolver cannot detect ambiguity | `resolveCommunicationDateCandidates` + ambiguity/range rules | **Resolved subject to an explicit implementation requirement** (M-7 projection parity) |
| **I-4** incompatible due-date validation | Presence + offset + valid ISO + basis; no semantic equality | **Resolved coherently** |
| **I-5** any field edit vs supplied fields | §1.4 step 4 is correct, but ADR-02 §6.4/§8 are retained and contradict it | **Still contradictory** (C-2) |
| **I-6** non-empty token change unclassified | Only `no: -> id:` on the same content item promotes; every other token change expires | **Resolved coherently** |

### 3.3 F-1...F-4

| Finding | Disposition | Verdict |
|---|---|---|
| **F-1** committed task reported as "Nothing was changed" | Outcome read + applied/link proof + non-fatal post-write work | **Resolved subject to an explicit implementation requirement** (M-1 wrapper outcome mapping, M-3 pending/failed branches) |
| **F-2** recovery has no owner | Claim owner/token/lease; lease-gated recovery | **Resolved subject to an explicit implementation requirement** (M-2 recovery CAS predicate) |
| **F-3** occurrence chain bounded twice | Failed = one retry per original; expired = unbounded tip chain | **Resolved coherently** |
| **F-4** CAS/transition branches incomplete | §4.6 lists claim, dispatch, expiry, applied, mark_applied, mark_failed, deny, expire | **Resolved coherently** |

### 3.4 PR-1...PR-3

| Finding | Disposition | Verdict |
|---|---|---|
| **PR-1** P-6/P-7/C circular | Same as R-7; the addendum's DAG is coherent but the retained C2 text is not superseded | **Still contradictory** (C-1) |
| **PR-2** P-9/P-11 understate P-12 | P-12 added to P-9/P-10/P-11 | **Resolved coherently** |
| **PR-3** P-17 not load-bearing | P-17 is provenance only; the atomic link is the proof | **Resolved coherently** (coverage is an implementation checklist item, not a correctness gate; see §7.4) |

### 3.5 A-1...A-3

| Finding | Disposition | Verdict |
|---|---|---|
| **A-1** lifecycle outside the transaction | In-transaction CAS (R-2) | **Resolved coherently** |
| **A-2** five-way binding overwritten | Refuse a present mismatch; inject only when absent (R-4) | **Resolved coherently** |
| **A-3** generic `approved-proposal` path is pre-existing | Not a B3 regression; the meeting allowlist is the B3 boundary; fixing the generic path is P-7, a separate track | **Outside B3 scope** (informational; correctly stated) |

### 3.6 Closure summary

- **Resolved coherently:** R-2, R-3, R-4, R-6, R-8, R-10, R-11; I-1, I-2, I-4, I-6; F-3, F-4;
  PR-2, PR-3; A-1, A-2.
- **Resolved subject to an explicit implementation requirement:** R-1, R-5, R-9; I-3; F-1, F-2.
- **Still contradictory (retained clauses, not new design):** R-7/PR-1 (C-1) and R-12/I-5 (C-2).
- **Outside B3 scope:** A-3.

The addendum's §10.1 table labels all of R-1...R-12 "RESOLVED BY CONTRACT". That is accurate for the
addendum's own text, but not for the package as a whole, because two retained clauses still state the
opposite rule and §0.2 does not name them.

---

## 4. Identity and SQL-constraint verification

### 4.1 Tokenless actionable meeting items are refused

**Verdict: PASS, coherent.**

`RULE ID-1` (§1.1) admits a raw item only with a non-empty **persisted** `id`, or a non-empty
`itemNo` that is unique in the meeting. An item with neither is `needs_review`; no durable proposal
row is written. A duplicated raw id makes both items `needs_review`; a duplicated `itemNo` is not a
usable token when the items have no id.

Source check:

- The stored item shape has `id` and `itemNo` (`meetingMinutesTypes.ts:29-37`).
- `coerceItem` **fabricates** `i-${Math.random()}` when `id` is absent
  (`meetingMinutesTypes.ts:396-406`). That id is not a persisted identity. The contract's word
  "persisted" is load-bearing.
- The raw blob is the stored `meeting_minutes.data` JSON. ADR-02 §11 step 4 already specifies
  `rawMinutesData`; the new Rust identity module must read the same JSON. A renderer that uses
  `coerceMeeting` for admission would hand the upsert a random id that changes on every read.

**Implementation requirement M-6:** admission, reconciliation and the apply must resolve items from
the raw stored blob (or from a reader that distinguishes persisted from synthesised ids), never from
`coerceMeeting`/`coerceItem`. The addendum says "persisted" and "raw item"; it does not name
`coerceItem`, which is the trap this requirement closes.

### 4.2 `id:` durability across save, edit and reorder

**Verdict: PASS for persisted ids; the fabricated-id trap is the only hazard.**

- A saved item's `id` is part of the JSON blob. The dialog saves the coerced `data`
  (`MeetingMinutesDialog.tsx:476-490`), so the first save persists the id that `coerceItem`
  generated. Thereafter `i.id` is read back and retained.
- Reordering the `items` array moves the objects with their ids; `id:` does not depend on position.
- `meeting_minutes_update` replaces the whole blob, so an editor that sends the current item objects
  keeps their ids. An editor that rebuilds the array without ids would strip them; the item would
  then need a unique `itemNo` or become `needs_review`. That is a safe refusal, not a wrong write.
- A hand-edited blob that duplicates an id makes both items `needs_review` per §1.1.

### 4.3 `no:` durability and uniqueness — the mission's emphasized check

**Verdict: durable, but NOT schema-unique. The contract's admission/revalidation checks are what
make it usable, and they must run on the raw blob.**

- **Durability: PROVEN.** `itemNo` is a user-typed field stored in the item object
  (`meetingMinutesTypes.ts:31`), saved verbatim in the blob, and re-derived only from the blob.
  `meeting_minutes_update` stores the blob whole (`registers.rs:2132-2161`). Nothing renumbers
  `itemNo` by position. A reorder does not change it. A save without editing it does not change it.
- **Uniqueness: NOT guaranteed by the persistence contract.** `itemNo` is free text. Two items can
  carry the same value; a legacy record can have `itemNo: ''` on every item. The addendum handles
  this correctly: a duplicated `itemNo` is not a usable `no:` token, and §1.4 step 3 requires
  `no:<itemNo>` to resolve to **exactly one** raw item with that normalised value, otherwise
  `expired`.
- **The `no:` token is not a different kind of identity merely because of its prefix.** It is the
  same user-typed string, normalised. Its durability comes from the blob; its uniqueness comes from a
  read-time check. An implementation that assumes `itemNo` is unique because it "looks like an
  identifier" would be wrong. The addendum does not make that assumption; the report records it so
  the implementation does not either.
- **Edit behaviour.** ADR-02 §6.2 step 5 and Revision 4 §1.4 classify:
  - an item with an `id:` whose `itemNo` changes: token is `id:`, unchanged; no promotion needed;
  - an item with a unique `no:` that gains an id: the one permitted `no: -> id:` promotion;
  - an item with no id whose `itemNo` changes to a different value: token change, `expired`
    ("the item identifier changed; re-extract");
  - an item whose `itemNo` becomes blank: the token no longer resolves, `expired`.

Source check: `applyMinutesPatch` can change `itemNo` via `itemNoNew`
(`meetingMinutesEdit.ts:213-220, 362-386`); it does not add an id to an existing item. So the
`no:`-item edit path is real, and the expiry rule is the right one.

### 4.4 Re-raising expired proposals without competing actionable rows

**Verdict: PASS, coherent.**

- `idx_proposal_meeting_actionable` is unique on `(source_meeting_id, supersede_key)` where
  `source_meeting_id <> '' AND source_item_token <> '' AND status IN ('pending','approved')`.
  `supersede_key` includes the content anchor and the token. E1/E2/E3 share the same
  `supersede_key`; only the current pending/approved one is in the index. An expired/failed row
  leaves the index, so the re-raise can insert. Two simultaneous actionable rows are impossible.
- `dedupe_key` includes the occurrence, so the chain rows have distinct exact-value keys:
  E1 (`occurrence=''`), E2 (`occurrence=E1`), E3 (`occurrence=E2`).
- A fresh "new original" with `occurrence=''` for the same value has E1's `dedupe_key`. E1 is
  terminal (failed/expired), and the disposition table makes the same-dedupe-key terminal case
  return `terminal` with "cite the latest attempt id". So a caller cannot bypass the chain by
  omitting the occurrence; it must cite the tip.
- A caller that cites E1 again after E2 exists is refused: E1 is not a tip (E2 has
  `occurrence_id=E1`).

**No competing actionable row is produced by the chain.** The only actionable row is the tip's
latest pending/approved row.

### 4.5 Chain-tip and occurrence uniqueness

**Verdict: PASS, with one implementation rule.**

- `idx_proposal_occurrence` is unique on `occurrence_id` where `occurrence_id <> ''`. It enforces
  **one child per parent**. A parent can be cited at most once.
- The tip rule ("no other row has `occurrence_id = parent.id`") makes citing an older expired row a
  deterministic refusal.
- The failed chain is bounded at one retry per original: a `failed` row with
  `occurrence_id <> ''` is a retry and is not retryable. The expired chain is unbounded because
  each new expired row becomes the new tip.
- **Implementation rule M-5:** only the meeting upsert may write a non-empty `occurrence_id`.
  `atlas_proposal_create` (Mission/communication) must leave it `''`; otherwise a future
  communication proposal that carries an occurrence in its `dedupe_key` would be constrained by a
  global index it never opted into. The addendum says existing Mission/communication callers are
  unchanged; it does not say the column must remain empty for them. State it.

### 4.6 Concurrent extraction

**Verdict: PASS, coherent.**

- The upsert runs one `BEGIN IMMEDIATE` (ADR-02 §9.1). Two upserts for the same
  `(meeting, anchor, token)` serialize. The second sees the first's row.
- The disposition returns `existing` for the same pending `dedupe_key`; the unique actionable index
  is the structural backstop.
- A checked INSERT (not `INSERT OR IGNORE`) is required for `created`, so a constraint collision is
  reported as `existing`/`conflict`, not silently swallowed. §1.5 says "Checked INSERT (not
  `INSERT OR IGNORE`)".
- Two re-raises of the same expired parent race: the unique occurrence index lets one insert win;
  the other must map the constraint to `conflict`/`existing`. §1.5 says the index makes this
  structural; the Rust upsert must catch the constraint and return the disposition, not a generic
  error.

### 4.7 Source edits and deletions

**Verdict: PASS, coherent.**

- Reconciliation reads the meeting and project fresh: missing meeting -> `expired`; moved project ->
  `expired`; lifecycle no longer `canCreateProposal` -> `expired`.
- Item hash/quote/offset/field evidence must match; a mismatch -> `expired` with the specific
  reason.
- The apply's transaction re-reads the meeting and item under `BEGIN IMMEDIATE`; a stale source ->
  `expired` in the same transaction, no task.
- A deleted meeting leaves the proposal row stored (the proposal references the project, not the
  meeting with a foreign key); no path can apply it. The transaction's meeting lookup fails and
  expires it.
- A meeting deleted while the task transaction is running cannot interleave: the deletion needs the
  same global guard in-process or the write lock cross-process.

**One limitation to state:** if a task is created and then deleted by the user, the proposal remains
`applied` with `result_id` pointing at a deleted row. The outcome read's join finds no link; §4.3
correctly refuses to report success without the link (`UNKNOWN/CONFLICT`). The card's durable
`applied` receipt is the historical fact; the task row's deletion is a later user action. This is
truthful but should be described in the UI ("applied; the task has since been deleted") if the
surface re-reads it. It is not a B3 duplicate risk.

### 4.8 Date candidates and range ambiguity

**Verdict: PASS, with a projection-parity requirement.**

`resolveCommunicationDate` is a first-match resolver: it returns the first ISO date, then
dd.mm.yyyy, then day+month, then weekday, etc., and never signals "more than one". The existing
comment and code are explicit (`dates.ts:136-249`). The addendum's new function is the right
addition.

- 0 day candidates -> omit the date.
- Exactly 1 distinct ISO day from any number of same-day phrases -> use it.
- 2+ distinct ISO days -> `needs_review`, no proposal.
- An explicit range -> `needs_review`; a range is not one due date.
- Month/week only -> omit (the existing resolver returns `precision:'month'` for these; the new
  function's `monthOnly` flag makes it explicit).
- Two sources yielding different days -> `needs_review` (the unchanged ADR-02 §5.5 item 3 rule).
- An ISO `dateRequired` -> use directly; no reference day.

**Implementation requirement M-7:** `resolveCommunicationDate` must project the first candidate
from the same scan **without changing existing outputs**, including for range phrases. The current
resolver can return one day from a range phrase (e.g. "12.-16. mars" can match "16. mars" as a
day+month); the meeting path must flag the range, but the communication path must keep its current
result or a communication regression test will fail. The addendum says "a regression fixture pins
that projection"; the implementation must actually write it. Also, the candidate scan must find
**all** weekday phrases, not only the first, or "næsta föstudag eða mánudag" yields one candidate
and the ambiguity rule never fires.

### 4.9 Source meeting-date basis equality

**Verdict: PASS, with one storage-validation note.**

- `minutesDay` reads the `meetingDate` column first, then `data.date`, then legacy
  `data.meetingDate` (`meetingMinutesService.ts:96-117`). The Rust helper must mirror it exactly;
  the addendum says a TS/Rust parity fixture pins it.
- `source_meeting_date` is now the day used to resolve a relative phrase. For `basis='meeting_date'`
  the upsert compares it to the fresh meeting day; a mismatch (`meeting_date_changed`) stores
  nothing. For `basis='absolute'` or no due date, it is `''`; a later meeting-date edit does not
  expire an absolute due date.
- ADR-02 §5.5 item 6 already says a relative phrase cannot be resolved when the meeting has no date.
  That closes the "empty day equals empty day" loophole.
- **M-8 (low):** the upsert must reject `basis='meeting_date'` with an empty `source_meeting_date`
  (a malformed call), rather than treating `'' = ''` as equality. The extraction cannot produce it
  under §5.5 item 6, but the storage validator should be explicit.
- ADR-02 §11 step 3 ("Capture ... `source_meeting_date = minutesDay(record)`") still reads as an
  unconditional capture. §1.9 changes the stored meaning. A one-line clarification (C-3) should say
  "capture the meeting day used as the resolution basis; store it only when
  `basis='meeting_date'`."

### 4.10 One consistent due-date evidence rule

**Verdict: PASS in the addendum; C-2 is the retained-clause exception.**

§1.8 is one rule:

| Field | Evidence | Rust validation | Not claimed |
|---|---|---|---|
| `title` | action quote in `itemText` | quote exactly once; non-empty; <= 300 chars | semantic entailment |
| `description` | prose | none beyond the action quote | entailment |
| `assignee` | `field_evidence.assignee {source, quote, offset}` | quote exactly once in the named normalised source; offset matches; normalised value equals the frozen assignee | contact resolution; splitting multiple owners |
| `dueDate` | `field_evidence.dueDate {source, quote, offset, basis}` | quote exactly once; offset matches; frozen value is a valid `YYYY-MM-DD`; if `basis='meeting_date'`, `source_meeting_date` equals the fresh meeting day | that Rust re-runs the parser and proves the phrase means the ISO day |

This is consistent with ADR-02 §5.5's "Resolution boundary" (Rust validates presence and a valid
ISO day, not semantic equality) and with §11 step 7 (the app resolves the date). The only
contradiction is the retained ADR-02 §6.4/§8 "any `actionBy`/`dateRequired` edit expires" wording,
which §1.4 step 4 replaces with the supplied-field rule but §0.2 does not supersede (C-2).

### 4.11 SQL uniqueness predicates against existing states and SQLite

**Verdict: PASS.**

| Predicate | Verification |
|---|---|
| `idx_proposal_meeting_actionable` on `(source_meeting_id, supersede_key) WHERE source_meeting_id <> '' AND source_item_token <> '' AND status IN ('pending','approved')` | Valid SQLite partial unique index. `IN` over literals is deterministic and allowed; SQLite has supported partial indexes since 3.8.0 and the bundled engine is far newer (rusqlite 0.32.1 / libsqlite3-sys 0.30.1). Existing rows have `source_meeting_id=''` (new column default), so they are excluded. Tokenless rows are excluded by `source_item_token <> ''`; Rust still refuses to create them. |
| `idx_proposal_occurrence` on `(occurrence_id) WHERE occurrence_id <> ''` | Valid. Existing rows have `occurrence_id=''` (new column default), so they are excluded. One child per parent. Applies to any future row with a non-empty value; M-5 restricts writes to the meeting upsert. |
| `idx_task_proposal_link` on `(created_by_proposal_id) WHERE created_by_proposal_id <> ''` | Valid. Existing tasks receive the `''` default; the non-proposal INSERT omits the column. One task per proposal. |
| `idx_proposal_dedupe` (existing) on `(dedupe_key)` | Unchanged. The meeting upsert must supply a Rust-computed key; a collision is a checked-insert outcome, not a silent ignore. |
| Additive migration | `ALTER TABLE ... ADD COLUMN` with `NOT NULL DEFAULT` is valid SQLite; an appended `TEXT NOT NULL DEFAULT ''` column is allowed. No table rebuild. The old binary's explicit INSERT column lists and `map_task_row` 0-18 positional reads remain compatible. |

**One SQL caveat:** the actionable index's `IN` form is supported, so the documented OR fallback is
not expected to be needed. If an older/alternative engine were used, the addendum's substitution is
a valid one-line fallback.

### 4.12 Identity and SQL verdict

**PASS WITH IMPLEMENTATION REQUIREMENTS.** The design is sound; the requirements are:

- **M-5:** only the meeting upsert writes `occurrence_id`.
- **M-6:** admission/reconciliation/apply read the raw blob, never `coerceMeeting`'s fabricated ids.
- **M-7:** the date projection preserves existing communication outputs and scans all phrases.
- **M-8 (low):** reject `basis='meeting_date'` with an empty basis.
- The `no:` token is durable but not schema-unique; the contract's read-time uniqueness check is
  the guarantee.

---

## 5. Transactional task creation

### 5.1 The required trace, verified

```text
approveAndApplyProposal
  -> ipc.atlasProposal.get / claim                    actionProposals.ts:265-282
  -> toolExecutor.execute                             :294-320
       -> create_task handler                         toolExecutor.ts:5107-5245
            -> tauriAdapter.invoke('task:create')     :5224
                 adapter wraps `_create` as {data}    tauriAdapter.ts:486-487
            -> Rust task_create(data)                 entities.rs:728-865
            -> success: {content, metadata.createdId} toolExecutor.ts:5239-5244
       -> catch-all -> notApplied/isError             :13787-13804
  -> wasApplied                                       toolOutcome.ts:44-59
  -> markApplied / markFailed                         actionProposals.ts:324-353
```

The addendum's §4.1 trace is accurate at the baseline. The transaction is inside the existing
`task_create` command, reached through the one executor. There is no new task API.

### 5.2 Step-by-step feasibility

| Required step | Contract location | Feasible? | Notes |
|---|---|---|---|
| 1. Bind the exact approved proposal and project | §2.1 step 1; §3 P1-P3 | **Yes** | `proposalId`/`claimToken` come from trusted context, are stripped from model args, and are read from `data.proposalId` in Rust. The proposal's `project_id`, `source_kind`, `tool_name`, `action_type` and token are required. |
| 2. Refuse mismatched frozen project arguments | §3.1/§3.2 P3 | **Yes** | Pre-claim: if `frozenArgs.projectId` is present and differs from P1, expire; if absent, inject P1. Never spread-overwrite. The transaction's P6 check is a second guard. |
| 3. Revalidate meeting/item freshness | §2.1 step 3 | **Yes** | Resolve the stored token against the raw blob; check hash, quote/offset, field evidence, date basis. Stale -> expiry in the same transaction. |
| 4. Revalidate lifecycle against the database | §2.1 step 4; §2.2 | **Yes** | `SELECT lifecycle, status, lifecycle_changed_at FROM projects WHERE id=?`; compare to the authorised snapshot; `lifecycle_changed_at` `IS` handles NULL. The policy stays in `projectLifecycle.ts`; Rust performs equality. |
| 5. Insert the task | §2.1 step 5 | **Yes** | Extract `next_sort_order(conn)` and `insert_task(conn, task)` from the existing code; use the held `&Connection`. Include `created_by_proposal_id`. |
| 6. Persist the immutable link | §2.1 step 6 | **Yes** | The link is the task column, written in the same INSERT. `task_update` never writes it (source confirmed). |
| 7. Update proposal status and receipt | §2.1 step 7 | **Yes** | One `UPDATE ... WHERE id=? AND status='approved' AND claim_token=?`; rows must be 1; otherwise rollback/conflict. |
| 8. Commit or roll back all dependent writes | §2.1; `with_transaction` | **Yes** | `with_transaction` holds the guard and issues `BEGIN IMMEDIATE`; the closure returns `Ok` to commit, `Err` to roll back. |

### 5.3 No nested lock or separate connection

**PASS in the contract; a hard implementation rule.**

- `database::execute` takes the same global mutex (`database.rs:2997-3003`). Calling it inside
  `with_transaction` deadlocks the app — the communications lesson. The addendum states this and
  requires helpers taking `&Connection`.
- The existing `task_create` uses `database::get_connection()` for `sort_order` and
  `database::execute` for the INSERT (`entities.rs:732-865`). Both must be replaced on the proposal
  branch by `conn`-based helpers. The non-proposal branch can keep the current shape, but the
  addendum says "the non-proposal path uses the same helpers", which is the cleaner and safer
  implementation.
- The transaction's steps 1-7 must not call `project_get`, `meeting_minutes_get`,
  `atlas_proposal_get` or any other command that re-locks. Read with `conn.query_row` and write with
  `conn.execute` only.
- The outcome read happens **after** the transaction, through a separate command. No lock is held
  across IPC. That is correct.

### 5.4 The commit/rollback outcome mapping (M-1)

The addendum's §2.1 pseudo-code shows "COMMIT; return {status:'stale'}" inside the stale branch and
a bullet that says "The callback returns `Err`, never panics, so the explicit `ROLLBACK` runs." If
implemented literally inside `with_transaction`, a nested `COMMIT` and a returned `Err` would make
the wrapper attempt a second COMMIT/ROLLBACK. The durable state may still be correct (the inner
COMMIT wins; the wrapper's `let _ = ROLLBACK` is a no-op), but the command can report an error for a
committed expiry, and the "one transaction" guarantee is obscured.

**Explicit implementation requirement M-1:** the closure must return a typed outcome and let
`with_transaction` own the COMMIT/ROLLBACK:

- `Ok(outcome)` for every outcome that must be committed: `applied`, `already_applied`, `stale`,
  `lifecycle_refused`, `meeting_stale`;
- `Err(...)` for outcomes that must roll back: `field_mismatch`, `conflict`;
- the command maps a committed but non-applied outcome to `Err` (for the renderer's existing
  `Result<Task, String>` shape) **after** the wrapper commits, and the apply ignores the `Err` text
  and reads the outcome.

This is a precise correction, not a design change.

### 5.5 Existing validation, dedupe and side effects

- **Validation preserved:** `resolveTargetProject`, `projectAuthorityRefusal`, the existing task
  field parsing and the Rust `task_create` column/defaults. On the proposal branch the frozen
  `title`/`description`/`assignee`/`dueDate` skip `dropModelInferredFields`,
  `parseNaturalLanguageDate` and `normalizeTaskStatus` because they are already canonical.
- **Dedupe preserved, with its real scope:** the exact/fuzzy title check remains a
  **pre-transaction, best-effort renderer read** (`task:list`). It is not atomic with the insert and
  is not the B3 exactly-once guarantee. The guarantee is the `created_by_proposal_id` unique link
  plus the transaction's status CAS. The addendum should say this explicitly (it currently lists
  the duplicate check in §5.1 but not in the §2.3 "what remains outside the transaction" table).
  A collision returns `skipped` + `existingId`; the apply records `failed`/`result_type='existing'`
  with no link and no task.
- **Side effects classified:** `emitDataChanged`, `recordCreatedTo`, `recordAiCreation`, the
  event-bus emit and `recordAtlasActivity` happen after the committed write. On the proposal branch
  they are wrapped so a UI/telemetry failure logs and does not convert a committed create into
  `notApplied`. The durable truth is the proposal row + task link. The ordinary chat create path is
  unchanged.
- **A duplicate title created concurrently by another source** is outside B3's exact-once
  guarantee; the link prevents a duplicate *for the same proposal*, not a duplicate title across
  all writers. That is the pre-existing best-effort behaviour and should be stated as a limitation,
  not hidden.

### 5.6 Transactional verdict

**FEASIBLE WITH CONDITIONS.** The seven steps can be one real `BEGIN IMMEDIATE` transaction in the
existing `task_create` command using the held connection. There is no second executor, approval
system or task persistence engine. The conditions are M-1 (outcome mapping), the no-`database::execute`
rule (already stated), and the explicit classification of the pre-transaction duplicate check.

---

## 6. Outcome recovery and claim safety

### 6.1 The five required outcome classes

| Class | Durable evidence | Contract branch | Verdict |
|---|---|---|---|
| **Confirmed applied** | `status='applied'` **and** `created_by_proposal_id` link | §4.3 first link branch; §4.8 INV-C2 | **PASS** |
| **Confirmed not applied** | `approved` + no link after a proven no-write; `failed`/`result_type=''`; or `expired` with its reason | §4.3 final branches; §4.5; §4.6 CAS table | **PASS** (with M-1/M-3) |
| **Unknown because authoritative state is unreadable** | Outcome read fails, or the executor reports `PROJECT_UNREADABLE` | §4.3 `return UNKNOWN`; §4.5 "Unreadable project"/"Unreadable DB" | **PASS** |
| **Another live claim owner** | `approved`, no link, lease live, owner != this window | §4.4 recovery table: **Skip** | **PASS**, subject to M-2 |
| **Expired claim requiring reconciliation** | `approved`, no link, lease expired | §4.4: read link once; CAS failed if absent; applied if present | **PASS**, subject to M-2 |

### 6.2 Success, error, throw, lost response, restart, cross-window

- **Success:** the transaction commits the task, link and receipt; the apply re-reads and reports
  applied.
- **Executor error:** the apply ignores the executor's prose and reads the outcome. A link ->
  applied; no link + approved -> the final failed branch; unreadable -> UNKNOWN.
- **Executor throw:** the catch-all returns `notApplied`; the apply still reads the outcome.
- **Lost IPC response:** the command may have committed; the outcome read sees applied + link, or
  no link. If the transaction is still running, the read waits on the write lock (or the CAS
  blocks); the ordering proof is sound.
- **Restart:** the new instance is a foreign owner; no historical apply is resumed; the review-load
  table skips a live lease and reconciles an expired one by reading the link first.
- **Cross-window:** a second window cannot claim an approved row; it cannot deny/expire it without
  the token; it skips a live lease; it reports the actual state if it loses a claim race.

**No unsafe automatic redispatch** is stated (INV-C6) and the design satisfies it: recovery never
executes `create_task`, and a retry requires a new proposal row with a fresh human approval.

### 6.3 The two gaps

**M-2 — the recovery CAS predicate is underspecified.** The addendum says "`approved`, no link,
lease expired -> read the link once; if absent, CAS `approved -> failed`" but does not give the
predicate. If it is only `WHERE id=? AND status='approved'`, this race is possible:

1. recovery reads the row, sees an expired lease;
2. the live owner performs the dispatch CAS, which renews `claim_lease_until` and sets
   `dispatch_started_at`;
3. recovery CASes `approved -> failed` (the status is still `approved`), failing a live claim;
4. the owner's transaction then refuses because the status is no longer `approved`.

The result is safe (no duplicate, no false applied; the task is never created), but it violates the
literal INV-C3 "a live claim in another window is never failed by recovery" and produces a spurious
refusal. **Requirement:** the recovery CAS must be bound to the observed ownership fact, e.g.
`WHERE id=? AND status='approved' AND claim_token=? AND claim_owner=? AND claim_lease_until < :now`
(using the token/owner and lease the recovery read). A lease renewal then changes the observed row
and the CAS affects 0 rows; recovery re-reads and skips. This is a one-line predicate, not a
redesign.

**M-3 — the `pending`/`failed` outcome branches are missing.** §4.3 handles:
link cases, `expired`, `denied`, `applied` without link, `approved` + no link, lifecycle
`outcomeCode`, `PROJECT_UNREADABLE`, duplicate-title `skipped`, and the final failed CAS. It does
not explicitly handle:

- `status='pending'` (a throw/refusal before the claim). The row is untouched; the apply should
  report a pre-claim failure and leave it pending. The final branch's `WHERE status='approved'` CAS
  would affect 0 rows, so no harm, but the message "the transaction did not commit" is not the
  precise cause.
- `status='failed'` (already failed by another path). The apply should report the actual state, not
  attempt a second failure CAS.

Add the two branches to §4.3. This is a completeness requirement, not a safety hole.

### 6.4 Claim/lease verdict

**PASS WITH M-2.** The claim token and lease prevent a second window from **claiming** a live
operation (claim requires `pending`), and the dispatch CAS requires the owning token and a valid
lease. The transaction holds the write lock, so a commit cannot be "undone" by a recovery CAS. The
only gap is the unbound recovery CAS above. Lease expiry alone is correctly **not** treated as proof
of death; the contract says so and relies on the link read + lock ordering.

---

## 7. Dependency order and scope

### 7.1 The corrected DAG

```text
P-0
 +--> P-1 (V-10 containment; activation gate)
 +--> P-3 (retire the two direct paths; C gate)
 +--> P-5 (report-only label; before the review UI)
 +--> P-6 (B3 design; pre-C design gate)
        +--> P-8 (storage)
              +--> P-12 (revalidation + reconciliation)
                    +--> P-10 (extraction)
                          +--> P-9 (apply + recovery)
                                +--> P-11 (review UI)
                                      +--> S9 acceptance
 P-17 (provenance audit) in parallel; P-4 optional; P-13/14/15/16 separate
```

**Verdict: internally consistent, no cycle.** C requires P-3 and P-6. P-6 is a pure module with no
production importer, which removes the circularity. P-7 is a separate pre-existing reliability
track and is not a B3 gate. P-12 precedes P-9/P-10/P-11 as the table says. P-17 is provenance only
and is not a P-9 dependency. P-4 is optional because there is no `apply_*` tool in v1.
P-13/P-14/P-15/P-16 are separate. No unrelated documentation or reliability work is made a mandatory
B3 runtime blocker.

**P-8 -> P-12 -> P-10 -> P-9 -> P-11 is justified as a sequence:** storage before reconciliation
(P-12 needs the columns/keys); reconciliation before extraction (extraction calls it after the
upsert); extraction before apply (there must be a proposal to apply and a settled payload); apply
before UI (the UI renders the apply/outcome states). The dependency table does not make P-9 depend on
P-10; the diagram is a sequence, which is consistent.

### 7.2 The C-1 contradiction

§0.2 names:
- `Doc 06 §2, P-7/P-9/P-11/P-17`;
- `Doc 09 §1-§2`;
- `README §3, §5`.

It does **not** name README §1 or doc 12 C2. Those documents still say:

> "C ... requires ... P-3 and P-7 ... **P-6 is B3 design, not a C2 gate.**"
> (`revision-3/README.md` §1; `revision-3/12-OWNER-APPROVAL-CHECKLIST.md` C2)

The addendum §6.1 says:

> "**C (implementation start) requires P-3 and P-6.** ... P-7 is no longer a B3 gate."

Two opposite gates. The owner cannot sign C2 unambiguously. **Smallest correction:** add README §1
and doc 12 C2 (the C1/C2/C3 gate block) to §0.2's supersession table, or add one sentence to §6.1:
"README §1 and doc 12 C2 are superseded to the extent they require P-7 or exclude P-6." No design
change.

### 7.3 V-10 containment

**PASS.** P-1 is a separate security/authority prerequisite and an **activation** gate, not a
code-start dependency. The source proves the writer is live:

- `create_note` matches meeting keywords and schedules `processMeetingNoteWithAI` after 45-60 s
  (`toolExecutor.ts:5472-5529`);
- that function processes `decisions`/`actions`/`risks` and updates the living brief
  (`aiIntegration.ts:76-119`).

While that timer is live, an app-wide claim that "decisions are report-only" is false. P-1 removes
only the deferred block and keeps `create_note`. The addendum correctly keeps P-1 as an activation
gate and B3-O11 open. **No B3 review may claim the report-only property is active before P-1.**

### 7.4 P-17 coverage

P-17 is **provenance only**; the immutable link is the proof. The addendum does not enumerate the
task-metadata writers, and it does not need to for correctness. For completeness, the implementation
audit must cover the `task:create`/`task:update` call sites, including:

- `toolExecutor.ts` `create_task` and `update_task`/`update_tasks`;
- `create_artifact_tasks` and `analyze_and_create_tasks` (through `task:create`);
- the two P-3-retired meeting paths (`MeetingMinutesDialog.tsx:439,459`;
  `MeetingIntelligence.tsx:306`) until P-3 lands;
- `CreateTaskDialog`, `EditTaskDialog`, `TaskList`, `Tasks`, `ProjectDetail`, `Team`,
  `registerChainService`, `EmailCard`, artifact/JARVIS parent actions.

A missed writer can lose a `meetingProposalId` provenance hint; it cannot cause a duplicate or a
false applied, because those rest on the column link and the proposal CAS. This is an implementation
checklist item, not a B3 blocker.

### 7.5 No duplicate engine

**PASS.** One `toolExecutor`, one `atlas_action_proposals` store, one `tasks` table, one
`task_create` command, one approval system. `meeting_proposals.rs` is an identity/storage module,
not an executor. `atlas_meeting_proposal_outcome` is a read. The extended claim/expire/mark_failed
are the same proposal store. No second task API, approval engine, decision register or identity
model.

### 7.6 Dependency verdict

**INTERNALLY CONSISTENT; PACKAGE INCONSISTENT (C-1).** The addendum's DAG is right. The retained
C-gate statements are not, because §0.2 did not supersede them.

---

## 8. Owner decision record (B3-O9...B3-O18)

The recommendations below are the reviewer's; they are **not** owner approvals. Each item is
classified as **Required before architecture approval**, **Required before implementation**,
**Required before activation**, or **Deferrable**.

| ID | Decision | Recommended default | Classification |
|---|---|---|---|
| **B3-O9** | Local extraction: labelled+validated, or refused | **Allow clearly-labelled, app-validated local proposals; if quality is unacceptable, refuse local extraction with a clear message and never silently call cloud.** Quality is NOT VERIFIED; the deterministic validation is the same either way. | **Required before implementation** |
| **B3-O10** | `actionBy`/`dateRequired` as evidence, or record the loss | **Include both as field evidence (`field_evidence.assignee/dueDate`); conflicts are `needs_review`.** Without it, P-3 removes the owner/date the current direct paths record, and the loss must be shown to the owner. | **Required before implementation** |
| **B3-O11** | Block B3 activation on V-10 containment | **Approve as a blocking P0 for any meeting review that claims decisions are report-only.** P-1 is an activation gate, not a C gate. The live writer is proved. | **Required before activation** |
| **B3-O12** | Documentation governance now or later | **Separate workstream; defer.** It is not a B3 runtime gate. The narrow §0.2 supersession corrections (C-1/C-2) are part of this approval, not the broad docs migration. | **Deferrable** (broad workstream); the C-1/C-2 corrections are **Required before architecture approval** |
| **B3-O13** | Apply-tool write classification before exposure | **No `apply_*` tool in v1; the gate is satisfied.** Keep it as a standing rule for any future apply tool. | **Deferrable / not applicable in v1** |
| **B3-O14** | Approve `tasks.created_by_proposal_id` + transactional `task_create` | **Approve.** It is the only design here that meets the no-duplicate/no-uncertain guarantee. If rejected, the honest state is `unconfirmed` with no retry. | **Required before implementation** |
| **B3-O15** | Meeting-date correction: expire, or re-resolution flow | **Expire date-bearing proposals; defer any re-resolution flow.** The basis-equality rule is the safeguard. | **Required before implementation** |
| **B3-O16** | Retry after dispatch: manual retry + link proof, or honest loss | **Allow ONE manual retry per original `failed`/`result_type=''`/no-link row, with a fresh human approval and the link proof; no automatic retry.** | **Required before implementation** |
| **B3-O17** | Allow `unicode-normalization` for NFC, or drop NFC | **Approve the crate for v1** (small pure-Rust dependency, same normaliser both sides). If rejected, **drop NFC explicitly** and document that canonically equivalent NFD strings are treated as different identities. Either choice is complete; silence is not. | **Required before implementation** |
| **B3-O18** | Acknowledge the v1 reduction: tokenless items refused until saved | **Acknowledge.** The one-click save is the normal minutes action; until then the item is report-only. This is the smallest truthful correction after R-3/I-1. | **Required before architecture approval** |
| **C-0** *(reviewer-added)* | Close the retained-clause contradiction | **Add README §1, doc 12 C2/C1/C3, ADR-02 §6.4 and §8 (and clarify §11 step 3) to §0.2's supersession list, or state in §6.1/§1.4 that the addendum prevails over those clauses.** No design change. | **Required before architecture approval** |

### 8.1 The seven specific questions

1. **Is the Unicode NFC dependency actually required for v1?**
   **No, not strictly — but a decision is required.** Without NFC, canonically equivalent strings
   (NFC vs NFD) have different hashes/tokens; the failure is a safe expiry/re-extract, not a wrong
   write. With NFC, TS/Rust parity is simpler and matches the "one normaliser" rule. Approve the
   small crate, or drop NFC explicitly. Either is complete; do not implement half of it.

2. **Are saved-only meeting items acceptable?**
   **Yes, as an acknowledged v1 reduction (B3-O18).** A tokenless item is `needs_review`; the normal
   minutes save gives it a persisted id. This removes the stranded-`ord:` failure entirely. The
   owner must acknowledge the reduced immediate coverage.

3. **Is local extraction permitted as explicitly unverified output?**
   **Yes, if clearly labelled and passed through the same deterministic validation; otherwise
   refuse local extraction.** The contract never permits a local proposal to bypass validation or
   to write a canonical row. Quality remains NOT VERIFIED.

4. **Are structured assignee and due-date evidence supported?**
   **Yes.** `actionBy`/`dateRequired` may be proposed only with exact field-level evidence; the
   due-date rule is presence + offset + valid ISO + basis equality, not semantic equality. Without
   O10, the owner must accept the loss of the owner/date the current direct paths record.

5. **Is the transactional task link approved?**
   **Recommended: yes (B3-O14).** The additive link column + one transaction is the only design that
   proves exactly-once. Rejecting it leaves `unconfirmed` with no retry.

6. **Is manual retry allowed?**
   **Yes, bounded (B3-O16):** one retry per original `failed`/`result_type=''`/no-link row, with a
   fresh human approval and the link proof. No automatic retry. A retry row is not retryable.

7. **Does V-10 containment gate activation?**
   **Yes (B3-O11).** It is not a code-start gate, but no meeting review may claim decisions are
   report-only while the live `create_note` -> `processMeetingNoteWithAI` writer exists.

---

## 9. Genuinely unresolved contradictions and implementation requirements

### 9.1 Verdict-driving contradictions

**C-1 — the C gate is stated two opposite ways.**
- Retained: README §1 and doc 12 C2 require P-3 **and P-7**, and say **P-6 is not a C2 gate**.
- Addendum §6.1: C requires P-3 **and P-6**; **P-7 is not a B3 gate**.
- §0.2 does not supersede README §1 or doc 12 C2.

This is a specific, material contradiction in the owner's implementation-start authorization. It is
not a technical design flaw. **Smallest closure:** extend §0.2, or add one sentence to §6.1 that
those clauses are superseded. No Revision 5.

**C-2 — the supplied-field rule is stated two opposite ways.**
- Retained: ADR-02 §6.4 and §8 say "if `actionBy` or `dateRequired` changed, the pending row
  expires" without the supplied-field qualifier.
- Addendum §1.4 step 4: only supplied fields are checked; a proposal with no assignee/dueDate is
  not expired because an unused source field changed.
- §0.2 does not supersede ADR-02 §6.4 or §8.

The addendum's rule is the correct one and is the safer direction for the card (it avoids expiring a
proposal because an unrelated field changed). But the retained ADR says the opposite.
**Smallest closure:** add ADR-02 §6.4 and §8 to §0.2, or state in §1.4 that it supersedes those two
bullets. No Revision 5.

### 9.2 Low-severity clarifications (not verdict-driving)

**C-3 — ADR-02 §11 step 3 captures `source_meeting_date` unconditionally.** §1.9 makes it the
resolution basis (`''` for absolute/no date). Clarify step 3: "capture the meeting day used as the
resolution basis; store it only when `basis='meeting_date'`." §0.2 names §10 item 16 but not §11
step 3.

**C-4 — source-ledger naming.** The impact map names `meetingMinutesEdit.ts · normaliseItemText`,
but the existing function is `normaliseMinutesText` (`meetingMinutesEdit.ts:30`). The new
`normaliseItemText`/seven-step normaliser is proposed, not existing. This is a naming/clarity note,
not a design contradiction. The implementation must add the normaliser and keep the existing
`normaliseMinutesText` callers working, or deliberately rename with the call sites updated.

### 9.3 Implementation requirements (not contradictions)

**M-1 — transaction outcome mapping.** Return typed outcomes from the `with_transaction` closure;
commit via `Ok`, roll back via `Err`; never issue a literal `COMMIT`/`ROLLBACK` inside the closure
for a committed expiry. Map committed non-applied outcomes to the command's `Err` for the renderer
after the wrapper commits; the apply reads the outcome, not the text.

**M-2 — recovery CAS predicate.** Bind the `approved -> failed` recovery CAS to the observed
`claim_token`/`claim_owner` and `claim_lease_until < now`, so a lease renewal cannot be raced. This
makes INV-C3 literal.

**M-3 — explicit `pending`/`failed` outcome branches.** Add them to §4.3 so a pre-claim throw and an
already-failed row report the actual state instead of falling through the "approved, no link"
branch.

**M-4 — duplicate-title check classification.** State that the exact/fuzzy title check is a
pre-transaction, best-effort renderer read; the B3 exactly-once guarantee is the unique link + CAS.
A concurrent duplicate from another source is outside B3's guarantee.

**M-5 — `occurrence_id` writer.** Only the meeting upsert writes a non-empty `occurrence_id`;
Mission/communication rows leave it `''`.

**M-6 — raw-blob identity.** Admission/reconciliation/apply read the raw `meeting_minutes.data`
JSON; never `coerceMeeting`/`coerceItem`'s fabricated `i-<random>` ids.

**M-7 — date projection parity.** `resolveCommunicationDate` must return the same result as today
for existing communication callers, including range phrases; the candidate scan must find all
phrases (not just the first weekday), and a regression fixture must pin the projection.

**M-8 (low) — basis validation.** Reject `basis='meeting_date'` with an empty
`source_meeting_date`; do not treat `'' = ''` as a valid basis equality.

### 9.4 Design-verifiable tests (D1-D8)

| # | Test | Result by inspection |
|---|---|---|
| D1 | Key formulas and index predicates | **PASS** (the four predicates are exact; `id:`/unique `no:`; no `ord:`); see §4.11 |
| D2 | Disposition table completeness | **PASS** (every row has a result/effect; the old "more than one terminal row -> conflict" catch-all is gone) |
| D3 | Project equality set | **PASS** (P1-P7 named; mismatch classes have receipts and zero-write rules) |
| D4 | Recovery branch coverage | **PARTIAL** — §4.7's scenarios map to §4.3, but the `pending`/`failed` statuses are not explicit branches (M-3) |
| D5 | Prerequisite DAG | **PASS within the addendum; FAIL across the retained package** (C-1) |
| D6 | Date rules | **PASS** (the §1.7 table covers 0/1/multiple/range/month-only/two-source/ISO) |
| D7 | Evidence contract | **PASS** (presence/offset/ISO/basis; no semantic equality) |
| D8 | Executor retention | **PASS** (one task writer; `task_create` command; `_create` wrapper shape stated) |

The runtime tests T1-T15 in §6.4 of the addendum are **NOT VERIFIED**. No implementation exists.

---

## 10. Final verdict

### 10.1 The decision

**CONDITIONAL.**

The B3 v1 Revision 4 architecture is coherent and implementation-feasible:
- the tokenless-`ord:` failure is removed;
- `id:`/`no:` identity is durable under the real meeting persistence contract, with `no:` correctly
  treated as a read-time-unique free-text token rather than a schema key;
- the expired chain is unbounded via a tip rule and a unique occurrence index;
- the transaction can be one `BEGIN IMMEDIATE` on the held connection, with the link and receipt in
  the same unit of work;
- the outcome read makes a committed task report as applied even when the executor's catch-all
  returns `notApplied`;
- the claim/lease design prevents a second window from claiming or executing a live operation;
- the corrected DAG has no cycle, and C requires P-3/P-6.

It is **not GO** because the approval package is not yet internally consistent: two retained
Revision 3 clauses state the opposite of the addendum and are not named in §0.2:

1. **C-1** — README §1 / doc 12 C2 require P-3 **and P-7** and exclude P-6; the addendum requires
   P-3 **and P-6** and excludes P-7.
2. **C-2** — ADR-02 §6.4/§8 expire on **any** `actionBy`/`dateRequired` change; the addendum expires
   only on a **supplied** field's change.

It is **not NO-GO**: both are bounded documentation-supersession corrections. Neither requires a new
table, column beyond the proposed additive set, executor, approval engine, proposal store, decision
register, identity model or migration design. No new architecture discovery is opened.

### 10.2 Smallest closure

1. Add to §0.2's supersession table: **README §1**, **doc 12 C1/C2/C3**, **ADR-02 §6.4**, **ADR-02
   §8**, and clarify **ADR-02 §11 step 3** for the `source_meeting_date` basis. Alternatively, add
   one sentence to §6.1 and §1.4 that the addendum prevails over those clauses.
2. Record the implementation requirements M-1...M-8 in the implementation checklist, not as a new
   design.
3. The owner signs A/B and the O9-O18 decisions. C remains a separate authorization after P-3/P-6.

Once step 1 is done, the contract verdict is **ARCHITECTURE GO** for the task-only B3 v1 scope, with
the remaining work classified as implementation gates (M-1...M-8, T1-T15) and activation gates
(P-1/V-10, the review UI). This review does not authorize implementation.

### 10.3 Non-authorisation

This report does not approve the package, does not approve any owner decision, and does not
authorize implementation, C, D, installation, migration, build, Git mutation or production access.
It creates only this file under the existing B3 review directory.

**Final independent verdict: CONDITIONAL — B3 v1 Revision 4 ARCHITECTURE AND MECHANISMS COHERENT;
TWO RETAINED-CLAUSE SUPERSESSION GAPS (C-1 C-GATE, C-2 SUPPLIED-FIELD RULE) MUST BE CLOSED BEFORE
OWNER APPROVAL; NO REVISION 5 AND NO NEW DESIGN REQUIRED; NOT IMPLEMENTATION-AUTHORISED.**

---

## Appendix A — What this review did not verify

- No implementation of the meeting upsert, the proposal-bound `task_create` branch, the outcome
  read, the claim/lease columns, the recovery path or the review UI.
- No on-disk SQLite test of the partial indexes, the one-child-per-parent constraint, the
  checked-insert collision handling or the concurrent-extraction/apply races.
- No migration/backup/restore drill for the additive columns and the task link.
- No native WebView2 harness, built binary, installer or production database access.
- No live provider, mailbox, calendar or Telegram call.
- No `npm test`, `cargo test`, `npm run gen:bindings`, lint, build or Git mutation.

Every runtime claim in this report is therefore **NOT VERIFIED** unless it is marked PROVEN as a
baseline source fact. The source facts above are PROVEN at `404f418f8ed1e599300df372f5ed923af403be94`.

## Appendix B — Review scope

This is a contract review of the Revision 4 corrective addendum against the Revision 3 contracts,
the Revision 3 independent verification and the baseline source. It does not edit the addendum, the
Revision 3 package, any ADR, any source file, any test, any migration or any configuration. It does
not restart Architecture Discovery or re-review unrelated B3 architecture. It writes exactly one
file: this report.
