# 05 - Exact Additive Schema Requirements (PROPOSED, NOT EXECUTED)

> **STATUS: PROPOSED - AWAITING OWNER APPROVAL.**
> This document specifies the additive schema a future authorised implementation would need. **No
> migration, DDL, database open or schema change was performed by this pass.** Schema remains 42 at
> the baseline. The next free additive version is expected to be 43; the implementation must take
> the next free number when it starts, not reserve it now.

---

## 1. What is added and what is untouched

| Object | Change |
|---|---|
| `atlas_action_proposals` | Add meeting identity, evidence, occurrence, dispatch and receipt columns; add indexes; no existing column changes type or meaning. |
| `tasks` | Add `created_by_proposal_id TEXT NOT NULL DEFAULT ''` and a UNIQUE partial index; no existing column changes. |
| Every other table | **Untouched.** No decision table, no risk/RFI/link table, no second proposal table. |
| `meeting_minutes` | **Untouched.** Extraction reads the raw blob and writes no meeting change. |

All columns are added with a default so existing rows remain valid and the old binary can still
read/write the tables (section 5).

---

## 2. `atlas_action_proposals` - proposed additive columns

| Column | Type / default | Purpose | Why it cannot be derived safely at read time |
|---|---|---|---|
| `source_meeting_id` | `TEXT NOT NULL DEFAULT ''` | canonical `meeting_minutes.id` | The meeting may be deleted; the row must keep its source id. |
| `source_item_key` | `TEXT NOT NULL DEFAULT ''` | saved identity locator (`id:` or unique `no:`); in v1 the same string as `source_item_token` | The saved identity must be refreshed and audited; it is not in any existing column. Position (`ord:`) is never stored; `legacy:` is display-only and never stored. |
| `source_item_ref` | `TEXT NOT NULL DEFAULT ''` | human audit string (tier, itemNo, label) | Audit only; never parsed for authority. Position is not stored. |
| `source_item_token` | `TEXT NOT NULL DEFAULT ''` | stability token (`id:...` or unique `no:...`); empty means no saved identity, so no actionable row exists | Needed to apply the cross-token terminal/promotion rules after the item changes; it is **not** derivable from a stale locator. The empty value is a refusal marker, never an admitted identity. |
| `source_item_text_hash` | `TEXT NOT NULL DEFAULT ''` | SHA-256 of canonical `itemText` | The source may change; the extraction-time hash is the anchor. |
| `source_quote` | `TEXT NOT NULL DEFAULT ''` | canonical action quote, <= 500 scalar values | Must survive a meeting edit for audit; the model's string is not stored. |
| `source_quote_offset` | `INTEGER NOT NULL DEFAULT -1` | scalar offset in `itemText` | The anchor and revalidation need the exact position. |
| `source_meeting_updated_at` | `INTEGER` (nullable) | meeting `updated_at` observed at extraction | Audit/notice; the hard gate is the item/quote and the source fields actually used by the frozen proposal. |
| `source_meeting_date` | `TEXT NOT NULL DEFAULT ''` | `YYYY-MM-DD` resolution basis observed at extraction | A relative date was resolved against this day; a later correction must invalidate only a proposal that depends on that date for resolution (I-8; Revision 4 §1.9). |
| `source_extraction_engine` | `TEXT NOT NULL DEFAULT ''` | `cloud` or `local` | The user must be told a local proposal's wording is unverified (B3-O9). |
| `source_extraction_version` | `TEXT NOT NULL DEFAULT ''` | e.g. `b3.v1` | Re-analysis/audit; never authority. |
| `value_key` | `TEXT NOT NULL DEFAULT ''` | normalized title (v1 `create_task`) | The promotion/supersede key must match on the value without parsing JSON in SQL; a different value must supersede, never promote. |
| `supersede_key` | `TEXT NOT NULL DEFAULT ''` | Rust-computed key including the token | The partial unique index and the atomic upsert need a stored, indexable anchor. |
| `occurrence_id` | `TEXT NOT NULL DEFAULT ''` | `''`, failed proposal id, or expired proposal id | Retries/re-raises must be distinguished and validated (I-5). |
| `certainty` | `TEXT NOT NULL DEFAULT ''` | `confirmed`/`likely`/`hedged` | The card and apply revalidation need it after restart (I-7). |
| `field_evidence` | `TEXT NOT NULL DEFAULT '{}'` | JSON: field -> `{source, quote, offset}` | Per-field evidence has nowhere else to live; `evidence_text` is a display excerpt (I-7). |
| `dispatch_started_at` | `INTEGER` (nullable) | set immediately before the executor call | Distinguishes claimed-not-dispatched from dispatched-no-result (recovery semantics). |
| `result_type` | `TEXT NOT NULL DEFAULT ''` | `''` / `task` / `existing` / `unconfirmed` | The receipt must distinguish created, already represented and uncertain (F-1, F-2). |
| `result_id` | `TEXT NOT NULL DEFAULT ''` | the task id or existing task id the receipt names | Recovery/read-back by identity, not title. |
| `result_summary` | `TEXT NOT NULL DEFAULT ''` | the task title read back at apply | The card can show the actual row without a second read; a difference from the frozen title is visible. |

**Deliberately not added:**

- `source_quote_hash` - the exact quote and the item hash are the guards; a hash of a hash adds
  nothing.
- `source_project_id` - the proposal's `project_id` is the project and is validated against the
  meeting.
- `source_item_ordinal` - position is never identity and is never stored; the itemNo/label is in the
  audit ref.
- `source_kind` - already exists (v36).
- `applying` / `cancelled` status - no new stored status; `dispatch_started_at`, the link and the
  receipt carry the facts.
- A second proposal/evidence/link table.

---

## 3. Proposed DDL

> **PROPOSED, NOT EXECUTED.** The exact statement will be adapted to the migration helper at
> implementation. Every `ADD COLUMN` is guarded by the existing `advance_or_retry` tolerance for
> "duplicate column".

```sql
-- atlas_action_proposals: meeting identity, evidence, occurrence, dispatch and receipt.
ALTER TABLE atlas_action_proposals ADD COLUMN source_meeting_id TEXT NOT NULL DEFAULT '';
ALTER TABLE atlas_action_proposals ADD COLUMN source_item_key TEXT NOT NULL DEFAULT '';
ALTER TABLE atlas_action_proposals ADD COLUMN source_item_ref TEXT NOT NULL DEFAULT '';
ALTER TABLE atlas_action_proposals ADD COLUMN source_item_token TEXT NOT NULL DEFAULT '';
ALTER TABLE atlas_action_proposals ADD COLUMN source_item_text_hash TEXT NOT NULL DEFAULT '';
ALTER TABLE atlas_action_proposals ADD COLUMN source_quote TEXT NOT NULL DEFAULT '';
ALTER TABLE atlas_action_proposals ADD COLUMN source_quote_offset INTEGER NOT NULL DEFAULT -1;
ALTER TABLE atlas_action_proposals ADD COLUMN source_meeting_updated_at INTEGER;
ALTER TABLE atlas_action_proposals ADD COLUMN source_meeting_date TEXT NOT NULL DEFAULT '';
ALTER TABLE atlas_action_proposals ADD COLUMN source_extraction_engine TEXT NOT NULL DEFAULT '';
ALTER TABLE atlas_action_proposals ADD COLUMN source_extraction_version TEXT NOT NULL DEFAULT '';
ALTER TABLE atlas_action_proposals ADD COLUMN value_key TEXT NOT NULL DEFAULT '';
ALTER TABLE atlas_action_proposals ADD COLUMN supersede_key TEXT NOT NULL DEFAULT '';
ALTER TABLE atlas_action_proposals ADD COLUMN occurrence_id TEXT NOT NULL DEFAULT '';
ALTER TABLE atlas_action_proposals ADD COLUMN certainty TEXT NOT NULL DEFAULT '';
ALTER TABLE atlas_action_proposals ADD COLUMN field_evidence TEXT NOT NULL DEFAULT '{}';
ALTER TABLE atlas_action_proposals ADD COLUMN dispatch_started_at INTEGER;
ALTER TABLE atlas_action_proposals ADD COLUMN result_type TEXT NOT NULL DEFAULT '';
ALTER TABLE atlas_action_proposals ADD COLUMN result_id TEXT NOT NULL DEFAULT '';
ALTER TABLE atlas_action_proposals ADD COLUMN result_summary TEXT NOT NULL DEFAULT '';

-- One actionable proposal per meeting anchor; a tokenless row is excluded
-- because it is not a valid actionable identity.
CREATE INDEX IF NOT EXISTS idx_proposal_meeting
  ON atlas_action_proposals(source_kind, source_meeting_id, status);

CREATE INDEX IF NOT EXISTS idx_proposal_supersede
  ON atlas_action_proposals(source_meeting_id, supersede_key);

CREATE INDEX IF NOT EXISTS idx_proposal_content
  ON atlas_action_proposals(source_meeting_id, source_item_text_hash, source_quote_offset, status);

CREATE UNIQUE INDEX IF NOT EXISTS idx_proposal_meeting_actionable
  ON atlas_action_proposals(source_meeting_id, supersede_key)
  WHERE source_meeting_id <> ''
    AND source_item_token <> ''
    AND status IN ('pending', 'approved');

-- The immutable proposal -> task link.
ALTER TABLE tasks ADD COLUMN created_by_proposal_id TEXT NOT NULL DEFAULT '';

CREATE UNIQUE INDEX IF NOT EXISTS idx_task_proposal_link
  ON tasks(created_by_proposal_id)
  WHERE created_by_proposal_id <> '';
```

**Partial-index predicate:** verify the bundled SQLite accepts `IN` in a partial-index predicate. If
not, use `(status = 'pending' OR status = 'approved')`. The bundled engine is far newer than 3.8.0,
but this is a one-line check, not an assumption.

**No `ALTER COLUMN`, no table rebuild, no data backfill, no destructive statement.** Existing rows
have `source_meeting_id=''`, so all meeting partial indexes ignore them.

---

## 4. Why `tasks.created_by_proposal_id` and not `tasks.metadata`

| Option | Survives an ordinary task edit? | Survives a bare `metadata: {}`? | Indexable / UNIQUE? | Authority proof? |
|---|---|---|---|---|
| `metadata.meetingProposalId` | Only if every writer merges | **No** | No (JSON parse) | **No** - a writable field is not proof |
| `tasks.created_by_proposal_id` column | **Yes** - `task_update` never writes it | **Yes** | **Yes** - UNIQUE partial index | **Yes** - written only by the atomic task command |

`tasks.metadata` may still carry a human-readable `meetingProposalId`, `meetingId`,
`source_item_key` and `source_quote_offset` for provenance. It is **not** read for an applied/failed
decision. P-17 (audit every metadata writer) remains required for provenance honesty and for any
non-atomic fallback, but it is no longer load-bearing for exactly-once.

---

## 5. Migration, downgrade and backup

### 5.1 Migration

- Additive and re-runnable; `ADD COLUMN` with defaults and `CREATE INDEX IF NOT EXISTS`.
- Use the existing migration pattern: only advance `PRAGMA user_version` when the migration
  genuinely succeeded; `advance_or_retry` treats "duplicate column" / "already exists" as success
  and any other error as a retry, stopping later migrations.
- Do **not** wrap the whole migration in an outer transaction: several migrations carry their own
  `BEGIN/COMMIT`, and SQLite has no nested transactions.
- A real-database migration drill runs against a **copy**, never the live file.

### 5.2 Downgrade compatibility

The old binary must still read and write both tables:

- `atlas_proposal_create` lists explicit columns; extra columns with defaults are fine.
- `map_proposal` uses `SELECT *` and named columns; extra columns are ignored by the old mapper.
- The old `task_create` INSERT lists explicit columns; the new `tasks` column defaults to `''`.
- `map_task_row` reads positional columns 0-18; an appended column 19 is ignored.
- The meeting partial indexes ignore old rows because `source_meeting_id=''`.
- The task link index ignores old rows because `created_by_proposal_id=''`.
- The old binary cannot create a meeting proposal or a task link; that is expected. It must not
  corrupt the new columns it does not know about.

### 5.3 Backup/restore

- Backup coverage is derived from `sqlite_master`, so both tables and their new columns are
  included automatically.
- The restore drill must assert: the proposal columns survive, the `created_by_proposal_id` link
  survives, the proposal chain (pending -> applied) is intact, and a restore into a fresh migrated
  database has zero rejected rows.
- A table added outside `run_migrations` would be invisible to a fresh install; these columns are
  added **inside** the migration path, so they are not in that class.

### 5.4 Bindings

- `AtlasActionProposal` is ts-rs-generated; regenerate with `npm run gen:bindings` after the Rust
  struct changes. Never hand-edit `src/renderer/lib/bindings/`.
- The `Task` binding is **not** extended with `created_by_proposal_id` in v1; it is a Rust-internal
  persistence link. If a future UI needs it, add it to the struct and binding deliberately, with a
  UI decision.
- New Rust commands (the meeting upsert and the proposal-bound `task_create` branch) are not model
  tools; they get typed `ipc.ts` wrappers, not `toolSchemas.ts` entries.

---

## 6. Field necessity analysis (actionBy, dateRequired, certainty, fieldEvidence)

| Field | Necessary? | Can it be derived safely? | Storage decision |
|---|---|---|---|
| `actionBy` (source item field) | **Yes** for assignee evidence; the current direct path uses it | No: it is user-entered structured data, not derivable from prose | Not copied into a new column; its canonical value is in `tool_args.assignee` and its evidence in `field_evidence.assignee` (`source='actionBy'`) |
| `dateRequired` (source item field) | **Yes** for due-date evidence; the current direct path uses it | No: it can be ISO or free text; only the app can resolve it against the meeting date | Canonical ISO in `tool_args.dueDate`; the phrase in `field_evidence.dueDate` (`source='dateRequired'`) |
| `certainty` | **Yes**: the card and apply need it after restart; `hedged` is non-applicable | No: it is a model judgement plus an app hedge check; the result must be stored | Additive column `certainty` |
| `fieldEvidence` | **Yes**: per-field quotes/offsets are required by the contract and the card | No: the quote, source and offset cannot be reconstructed after the source changes | Additive column `field_evidence` (JSON) |
| `itemText` | **No**: it is derived from `topic` + `content` under one normalizer | Yes, as long as the source is unchanged; the hash/quote are stored for the stale case | Not stored verbatim; store `source_item_text_hash`, `source_quote`, `source_quote_offset`, `source_item_token` |
| `valueKey` | **Yes** for promotion/supersede matching | Yes from `tool_args.title`, but SQL needs an indexable value; storing it is safer | Additive column `value_key` |
| `stableItemToken` | **Yes** for cross-token terminal/promotion rules and for actionable identity | No; the extraction-time saved token is a fact, and an empty token means no actionable row exists | Additive column `source_item_token` |
| `source_meeting_date` | **Yes** for the date-correction rule | No; the extraction-time meeting day is a fact | Additive column `source_meeting_date` |
| `dispatch_started_at` | **Yes** to distinguish claimed-not-dispatched from dispatched-no-result | No; it is an event time | Additive column `dispatch_started_at` |
| `extraction_engine` | **Yes** for the local-unverified badge and audit | No; the engine is an extraction fact | Additive column `source_extraction_engine` |
| `result_type/id/summary` | **Yes** for the durable receipt | No; the read-back is a fact | Additive columns |

---

## 7. Schema-version posture

- Baseline schema: **42**.
- The next free additive version is expected to be **43** at implementation, but it is **not
  reserved** by this package. Another change may take 43 first; the implementation takes the next
  free number and records it in the migration.
- No migration is executed, previewed against production, or applied to a copy by this pass.
- The migration drill is a future acceptance gate, not evidence already obtained.

---

## 8. What would make this schema unacceptable

Stop and report if any of the following is true at implementation:

1. the bundled SQLite cannot create the partial unique index with the chosen predicate;
2. the old binary cannot read/write the tables after the additive migration;
3. the backup/restore drill rejects rows because of the new columns or the link;
4. `task_create`'s transaction would need to call `database::execute` re-entrantly (deadlock);
5. the `tasks.created_by_proposal_id` column would require a table rebuild or a destructive change;
6. a meeting proposal would need a second proposal or source-mapping table to work;
7. the date/offset unit cannot be implemented identically in TS and Rust (including NFC).

None of these is expected from the source shape at the baseline, but none is assumed away.
