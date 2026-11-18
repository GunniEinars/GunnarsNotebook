# 03 - ADR-02 (Revised) - Durable Meeting Proposal Identity

> **STATUS: PROPOSED B3 ARCHITECTURE - AWAITING OWNER APPROVAL.**
> This ADR defines how a meeting-originated proposal is identified, stored, deduplicated and
> revalidated. It does not implement the schema, the extractor or the apply path.
>
> **APPROVED B2 BASELINE:** `404f418f8ed1e599300df372f5ed923af403be94`, schema 42.
>
> **Scope:** B3 v1 task proposals only (`create_task`). The same identity vocabulary is designed to be
> reusable by the deferred decision register, but no decision row is written in v1.

---

## 1. Decision

**PROPOSED B3 ARCHITECTURE:**

> **Extend the existing `atlas_action_proposals` table with meeting-source columns and an atomic
> meeting-proposal upsert. Do not create a second proposal table or a source-mapping table.**
>
> **Separate three things that the reviewed design conflated:**
>
> 1. **Identity** - the durable "which sentence in which meeting" anchor:
>    `(meeting_id, item_text_hash, quote_offset, tool, field, value, occurrence)`.
> 2. **Locator** - how the app finds the item today: a persisted `id`, a unique `itemNo`, or an
>    ordinal.
> 3. **Evidence** - the verbatim quote, its offset and its per-field evidence.
>
> The **identity** is content-based, so it survives the first save that materialises synthetic ids,
> an item reorder and a re-extraction. The **locator** is resolved at apply time and refreshed while
> a proposal is pending. A simple ordinal-plus-text-hash key is **not** presented as a fully stable
> identity; its limits are stated in section 4.

---

## 2. Verified source facts that constrain the design

| Fact | Source | Why it matters |
|---|---|---|
| `atlas_action_proposals` exists since v35 and was extended in v36 with `source_kind`, `source_communication_id`, `evidence_text`. | `database.rs:2211-2236, 2327-2329` | One durable proposal subsystem already exists. Extend it. |
| `dedupe_key TEXT NOT NULL` with a **UNIQUE index**. | `database.rs:2224, 2233` | Structural uniqueness already exists at the DB level. |
| `atlas_proposal_create` validates only `mission` / `communication`; it accepts a **caller-supplied** `dedupeKey` and otherwise builds a loose fallback. | `proposals.rs:133-163` | A meeting key must not be trusted from the caller. |
| `INSERT OR IGNORE` then `SELECT ... WHERE dedupe_key = ?` returns the existing row whatever its status. | `proposals.rs:198-213` | A terminal row can swallow a new decision point unless the caller checks status and occurrence. |
| `evidence_text` is truncated to 500 characters. | `proposals.rs:182-186` | It is a display excerpt, not the exact revalidation quote. |
| `claim` is a CAS `pending -> approved`. | `proposals.rs:295-304` | Exactly-once per proposal already exists. |
| `atlas_proposal_list` supports `source_kind` and an escaped `dedupe_prefix`. | `proposals.rs:231-290` | Meeting rows can be listed without a new query. |
| `meeting_minutes` has a stable `id`, a nullable `project_id`, a whole-document `data` JSON string, and `updated_at`. | `database.rs` v21 migration; `registers.rs:2132-2161` | Meeting id is identity; the blob has no per-item table. |
| `meeting_minutes_update` replaces `data` wholesale and bumps `updated_at`; it has **no CAS**. | `registers.rs:2132-2161` | The executor's `baseUpdatedAt` check is renderer-side; the dialog bypasses it (V-04). |
| `coerceItem` assigns `i-${Math.random()}` when an item has no id. | `meetingMinutesTypes.ts:396-405` | A generated id is not durable. |
| Legacy `decisions[]` / `actionItems[]` become items with `i-d{n}` / `i-a{n}` by array index. | `meetingMinutesTypes.ts:331-352` | A legacy array entry has no durable item id. |
| `rawMinutesData(record)` exposes the raw stored blob. | `meetingMinutesEdit.ts:249` | The extractor can read raw items without coercion. |
| `normaliseMinutesText` lowercases, folds dashes and collapses whitespace. | `meetingMinutesEdit.ts:30-36` | One normalisation owner exists; do not retype it. |
| `resolveCommunicationDate(text, referenceMs)` resolves a phrase against a supplied reference. | `communications/dates.ts:143` | A date can be resolved against the **meeting** date, not today. |
| `sha2 = "0.10"` is already a Rust dependency. | `src-tauri/Cargo.toml:82` | SHA-256 needs no new dependency. |
| SQLite is bundled via rusqlite 0.32.1. | `src-tauri/Cargo.toml:36` | Partial indexes and `BEGIN IMMEDIATE` are available. |

---

## 3. Identity model

### 3.1 The three concepts

```text
MEETING       meeting_minutes.id (UUID). The title, number and date are NOT identity.

ITEM          one entry in the raw stored blob:
                items[]                      (preferred)
                decisions[] / actionItems[]  (legacy, read-only)
              The item is addressed by a LOCATOR and identified by CONTENT.

LOCATOR       id:<persisted raw id>
              no:<normalised unique itemNo>
              ord:<1-based index>
              legacy:decisions:<n> | legacy:actionItems:<n>
              The locator is how the app finds the item at apply time. It is not the identity.

ANCHOR        item_text_hash + ":" + quote_offset + ":" + stable_item_token
              item_text_hash  = SHA-256 of the normalised item text
              quote_offset    = character offset of the quote in the normalised item text
              stable_item_token = "no:" + unique itemNo   (preferred for stability)
                                | "id:" + persisted id      (when no unique itemNo)
                                | ""                        (only when the text is unique)
              The content anchor survives id materialisation and item reorder; a token
              completion is reconciled by section 5.1.
```

### 3.2 Why the item locator is not the identity

The reviewed design put `itemKey` (id / no / ord) in the dedupe key. That breaks in a case the
source proves:

1. An item has no id and no unique itemNo; its text is unique. Extraction stores `ord:3`.
2. The user opens the minutes and saves. `coerceMeeting`/`coerceItem` persists an id for the item.
3. Re-extraction would now compute `id:i-abc`. A key containing only the locator changes, so the same
   sentence generates a **second** actionable proposal. The old `ord:3` proposal is still valid.
4. Alternatively, if the key stays `ord:3` and the item is reordered, an ordinal-only key can point
   at a different item.

Neither failure is acceptable. The anchor removes the **changeable locator** from the identity, while
keeping a **stability token** for the one case the text alone cannot distinguish - two items that say
the same thing:

- The item text is the same sentence (hash unchanged).
- The quote is at the same position inside that sentence (offset unchanged).
- The stability token is chosen for stability, not for resolution:
  - a **unique `itemNo`** is preferred because it survives the save that materialises ids;
  - a **persisted id** is used when there is no unique itemNo;
  - **no token** is allowed only when the text is unique in the meeting.
- Therefore the proposal is the same proposal whether the **locator** is `ord:3`, `no:2.1.3` or
  `id:i-abc`, as long as the stability token is unchanged.
- Two items with identical text and **distinct** stability tokens are two proposals; without distinct
  tokens they are refused for apply (section 4.2).
- Two actions in one item have different quotes at different offsets, so they are two anchors.

**Token vs locator:** the token is chosen `no > id > (none)` for stability; the locator is chosen
`id > no > ord` for resolution. They are separate fields and are never substituted for each other.
A token can change when a save adds or removes an id or itemNo. That transition is handled by the
reconciliation rule in section 5.1: a pending row is adopted/refreshed only when its **locator
resolves to the same content item**, and two rows with **distinct non-empty tokens are never
merged**. The content anchor (text hash + quote offset) does not change in that reconciliation.

### 3.3 The exact keys (constructed in Rust, never by the caller)

```text
valueKey      = normalised(task.title)                 (v1: create_task)
occurrenceId  = '' | '<failed proposal id>'            (manual retry)
              | '<expired proposal id>'                (automatic re-raise after expiry)

dedupe_key    = "meeting|" + enc(meetingId)
              + "|" + itemTextHash
              + "|" + quoteOffset
              + "|" + enc(stableItemToken)
              + "|" + enc(toolName)
              + "|" + enc(field)                        (v1: "create")
              + "|" + enc(valueKey)
              + "|" + enc(occurrenceId)

supersede_key = "meeting|" + enc(meetingId)
              + "|" + itemTextHash
              + "|" + quoteOffset
              + "|" + enc(stableItemToken)
              + "|" + enc(toolName)
              + "|" + enc(field)
```

- `enc()` percent-encodes `%`, `|` and control characters with uppercase hex. Components can never
  inject the separator.
- `itemTextHash` is 64 lowercase hex characters (SHA-256 of the normalised item text, UTF-8).
- `quoteOffset` is a non-negative integer.
- The locator (`source_item_key`) is stored separately and is **not** parsed for identity.
- The key is lower-cased only where the component is case-insensitive by construction; the hash and
  offsets are already canonical.

### 3.4 Normalisation (one documented algorithm)

`normaliseItemText(text)`:

1. Unicode NFC.
2. Replace every dash variant with ASCII `-`.
3. Replace curly single/double quotes and apostrophes with ASCII `'` / `"`.
4. Collapse every whitespace run to one space.
5. Trim.
6. Lowercase (the app's existing `normaliseMinutesText` behaviour).

`normaliseEvidence(text)` uses the same steps **without** lowercasing for display, and lowercases
only for comparison. The quote check is a substring check on the normalised text. It deliberately
does **not** use `\b`: JavaScript word boundaries are ASCII-only and never fire after Icelandic
letters such as `ð`, `á` or `ö` (the repository's repeated Icelandic-boundary lesson).
The minimum quote length is 8 normalised characters; a shorter "quote" is not evidence.

The item hash uses `normaliseItemText`; the quote presence check uses `normaliseEvidence`. Both are
**app-owned**; neither is model-supplied.

---

## 4. Admission rules (what may become a task proposal)

### 4.1 The raw read

The extractor reads `rawMinutesData(record)` and iterates the raw objects. It **must not** call
`coerceMeeting`, `recordToMeeting` or `coerceItem`. A persisted `id` is used as-is; a generated id is
never used.

### 4.2 The duplicate-text rule (a hard refusal)

If two or more raw items share the same `normaliseItemText` result, the anchor must still distinguish
them. It does so only through distinct **stability tokens**:

- if every duplicate-text item has a **distinct token** (a unique `itemNo`, or a persisted id where
  there is no unique itemNo), each has its own identity and each may become its own proposal;
- any duplicate-text item **without** a stability token is ambiguous and is marked
  **`needs_review`**;
- if two duplicate-text items share the same token (a duplicated `itemNo` and no id, or a duplicated
  id in a corrupt blob), both are `needs_review`;
- **no task proposal is created for any `needs_review` item**;
- the review says: "Two items say the same thing and cannot be told apart. Give them distinct item
  numbers (or save the minutes once so they have stable ids) or edit one item, then extract again."

This is the answer to the review's N-04. An ordinal-plus-text hash cannot distinguish two identical
sentences; the app refuses rather than guesses. A report-only decision finding may still quote them,
but no canonical apply is offered.

**Why a token is not a contradiction of "do not use an unstable id":** the token is never a generated
id. It is a **persisted** id or a unique `itemNo`. A generated `i-<random>` is not a token. An item
with only a generated id has no token unless its text is unique (the `""` token).

### 4.3 The token and locator tiers

| Identity token | Locator | Admitted when | Apply resolution | Canonical task? |
|---|---|---|---|---|
| **`no:<itemNo>`** | `id:<id>` if a persisted id exists, else `no:<itemNo>` | `itemNo` is non-empty and unique among raw items (normalised) | resolve the locator (`id:` or `no:`); require text hash + quote | **Yes** |
| **`id:<id>`** | `id:<id>` | the raw item has a non-empty string `id` and **no** unique itemNo | find the item with that id; require text hash + quote | **Yes** |
| **`""`** (no token) | `ord:<n>` | the item has no persisted id, no unique itemNo, **and its text is unique** in the meeting | find the item at that ordinal with the hash; if it moved, find exactly one item with that hash; require quote | **Yes**, with relocation |
| **none** | `legacy:decisions:<n>` / `legacy:actionItems:<n>` | `items[]` is empty and the data has legacy arrays | **not resolvable for apply** | **No** - save once and re-extract |
| **none** | none | duplicate text without distinct tokens, a duplicated `itemNo` used as the token, a duplicated id used as the token, or a quote occurring more than once in the item | none | **No** - `needs_review` |

**When a meeting needs stable persisted item identifiers:**

1. when two or more items share the same text and do not each have a **distinct stability token**
   (a unique `itemNo`, or a persisted id where there is no unique itemNo);
2. when the meeting still has legacy `decisions[]` / `actionItems[]` and no `items[]`;
3. when an item has no itemNo, no id, and its text is not unique;
4. when the owner wants a proposal to survive a later split/merge of items, which changes text and
   therefore the anchor anyway (a new proposal is the honest answer).

A meeting does **not** need stable ids merely to extract: a unique `itemNo`, a persisted id, or a
unique text with an ordinal is admitted, and the anchor is content-based.

### 4.4 Legacy items require one reconciliation step

A legacy `decisions[]` / `actionItems[]` entry is displayed but cannot become a task proposal. The
reconciliation is the user's normal save: loading the meeting coerces the legacy arrays into
`items[]`, and saving persists them with ids. The user then re-extracts. This is a **human action**,
not an automatic migration, and it writes only the meeting document the user chose to save.

**Do not** write ids into the meeting during extraction. Extraction writes proposals only. A
proposal is never the reason a meeting changes.

### 4.5 The quote anchor

For every candidate action, the app must find the quote exactly once in the normalised item text:

- 0 occurrences -> reject the candidate ("the quote is not in the item");
- more than 1 occurrence -> `needs_review` ("the quote is ambiguous in this item");
- exactly 1 -> store `quote_offset` = its character offset.

The quote is at most **500 normalised characters**; a longer quote is refused, not truncated (V-08).
`evidence_text` remains the display excerpt; `source_quote` is the exact revalidation quote.

**The stored quote is the canonical slice, not the model's string.** Rust resolves the model's quote
to its offset, then stores the **substring of the normalised item text at that offset and length** as
`source_quote`. The model's returned string is only a locator; it can never be stored as evidence in
a different form. The slice is "verbatim under the documented normalisation" (case/whitespace/dash
normalised), which is what the apply-time comparison uses. The review card may show the surrounding
raw item text for human context.

---

## 5. Apply-time resolution (stored locator first)

`revalidateProposal` gains a `sourceKind === 'meeting'` branch **before** the Mission lookup. Its
order is load-bearing: the current function falls through to the Mission branch, which would expire a
meeting proposal as "the Mission no longer exists".

For a meeting proposal:

1. Read the proposal's project; require it exists and `projectAuthority(project).canApplyMutation`
   (Frozen / Closed / unknown refuses with its own reason).
2. Read the meeting by `source_meeting_id`; if missing -> expire "the source meeting no longer
   exists".
3. Require `meeting.project_id === proposal.project_id`; otherwise expire "the meeting now belongs
   to a different project".
4. Read the **raw** current blob. Resolve the **stored** `source_item_key`:
   - `id:<id>`: find exactly one raw item with that id. None -> expire. More than one -> expire.
   - `no:<itemNo>`: find raw items with that normalised itemNo. None -> expire. More than one ->
     expire "the item number is no longer unique".
   - `ord:<n>`:
     - if the item at `n` exists and its text hash matches -> resolved;
     - else find raw items whose text hash equals the stored hash:
       - exactly one -> resolved (relocated by content);
       - none -> expire "the meeting item changed or was removed";
       - more than one -> expire "the meeting item is no longer uniquely identifiable".
   - `legacy:*`: never applied. Defensively expire "the meeting must be saved once before this
     proposal can apply."
5. Require the current item's `normaliseItemText` hash to equal `source_item_text_hash`. A mismatch
   -> expire "the meeting item changed".
6. Require `normaliseEvidence(source_quote)` to occur exactly once in the current item text, at
   `source_quote_offset`. A mismatch -> expire "the quoted text is no longer in the meeting at that
   position".
7. For `create_task`, re-check the project lifecycle, the tool allowlist (ADR-03) and the frozen
   arguments' project binding.
8. Only then claim and execute.

**The meeting `updated_at` is an audit signal, not a hard equality gate.** A change elsewhere in the
meeting (an attendee, a different item) must not invalidate a still-valid quote. If `updated_at`
differs from `source_meeting_updated_at`, the review card says "the meeting changed after extraction
- re-extract if the item changed". The hard gate is steps 4-6. This is the reviewed package's
position, now stated explicitly.

### 5.1 Locator refresh and token reconciliation while pending

Re-extraction may find the same content but a better locator (`ord:3` -> `id:i-abc`) or a completed
stability token (`(none)` -> `id:i-abc`, or `no:2.1` after an id appears). The atomic upsert must
not create a duplicate proposal for the same sentence. Its rule:

1. Compute the current token and locator from the raw item.
2. Look for an existing **`pending`** row with the **same token and content anchor**
   (`meeting, textHash, quoteOffset, tool, field, value`). If found:
   - refresh `source_item_key`, `source_item_ref` and `source_meeting_updated_at` when the current
     item still carries the same text hash and quote;
   - do not change status, value, evidence or the token;
   - return `refreshed`.
3. If no same-token row exists, look for a **pending** row with a **different token or no token** but
   the same content anchor. It may be promoted only when **all** of these hold:
   - its stored locator resolves to exactly one current item;
   - that item's text hash and quote match the row;
   - the current item carries the token being adopted, **or** the current item has no token and the
     text is unique in the meeting (so the content anchor identifies one item);
   - no other pending row with a distinct non-empty token has the same content anchor.

   If exactly one row satisfies this, promote its token and locator to the current ones, recomputing
   `dedupe_key` and `supersede_key` in the same transaction, and return `refreshed`. If the resolved
   item carries a **different non-empty token**, do not promote; return `conflict`.
4. If two or more rows match that content anchor with **distinct non-empty tokens**, do not merge
   them. Return `conflict`; the item is `needs_review` and no new proposal is created.
5. Otherwise insert the new row with the current token/locator.

It does **not** refresh or promote an `approved` proposal (it is executing or stuck; recovery owns
it) or a terminal proposal (history is not rewritten). This is a locator/token completion for the
**same content**, not an identity rewrite. It is the answer to N-05.

**Why not key on the locator alone?** The first save can turn `ord:3` into `id:i-abc`; keying on the
locator would create a second proposal for the same sentence. **Why not key on the content alone?**
Two items can legitimately say the same thing; the token is what keeps them apart. The rule above
uses the content anchor for reconciliation and the token for distinctness, and refuses to merge two
distinct tokens.

---

## 6. Dedupe, supersede, terminal rows and concurrency

### 6.1 Dispositions of the atomic upsert

`atlas_meeting_proposal_upsert` is one Rust command. It accepts structured fields, never a caller
key, and returns `{ proposal, disposition }`. The `supersede_key` rules are evaluated **before** the
plain insert, so a terminal row for the same anchor can refuse a rephrasing even when the title (and
therefore the `dedupe_key`) differs:

| Situation | Disposition | Effect |
|---|---|---|
| no row with `dedupe_key` | `created` | insert |
| a row with the same `dedupe_key` is `pending` | `existing` | refresh locator if needed; no new row |
| a row with the same `dedupe_key` is `approved` | `in_flight` | no new row; report "a decision is already being applied" |
| a row with the same `dedupe_key` is terminal | `terminal` | no new row; report "already decided/attempted" |
| a different `dedupe_key` with the same `supersede_key`, status `pending` | `superseded` | expire the old with "superseded by newer information from the meeting"; insert the new |
| a different `dedupe_key` with the same `supersede_key`, status `approved` | `conflict` | no expiry, no insert; report "a decision is already being applied" |
| a different `dedupe_key` with the same `supersede_key`, terminal `applied`/`denied`/`failed`, **empty occurrence** | `terminal` | no new row; for `create_task` this anchor is already decided/attempted; a different title is a **rephrasing**, not a new action |
| a different `dedupe_key` with the same `supersede_key`, terminal `expired`, **empty occurrence** | `created` | insert a new occurrence (`occurrence_id = <expired row id>`); an expiry is not a human decision, so a re-extraction after the cause is fixed may re-raise it |
| a different `dedupe_key` with the same `supersede_key`, terminal, **non-empty occurrence** | `created` | an explicit manual retry (ADR-03 section 11) or the automatic re-raise above; insert the new occurrence |

**Never let a supersede expire an `approved` row.** The reviewed design expired pending **and
approved** rows; an approved row may be mid-execution, and expiring it would let a second proposal
execute beside a committed write. Only `pending` is superseded. (The apply's own stale
post-claim `expire` is a different operation: it happens before the executor runs, from the row's
own apply path, and stops that execution. It is not a second proposal superseding the first.)

**A create is final per anchor once a person or an attempt decided it.** For `create_task`, once the
anchor has an `applied`/`denied`/`failed` row, re-extraction with a **different title** for the same
item+quote does not create a second task; it returns `terminal` and reports "already
decided/attempted". The title is a rephrasing of the same meeting action. A genuinely new action in
the same item has a different quote offset and therefore a different anchor. **`expired` is not a
human decision**: a re-extraction after the cause is fixed (for example, the project was reactivated)
may raise a new occurrence automatically. (A future `update_task` tool may treat a different value as
a new decision point; that is deferred with the tool.)

A terminal row with the **same** key is never resurrected. A manual retry uses a new
`occurrence_id` (ADR-03 section 11) and is the only path that may insert beside a terminal row for
the same anchor.

### 6.2 Atomicity

The command must do the expire-then-insert in **one transaction** with
`rusqlite::TransactionBehavior::Immediate` (or an explicit `BEGIN IMMEDIATE`), so two concurrent
extractions serialise:

```text
BEGIN IMMEDIATE
  run the token/locator reconciliation for a pending row (5.1), same transaction
  SELECT the actionable row for (source_meeting_id, supersede_key)
  if same dedupe_key exists        -> return existing / in_flight / terminal
  if pending and different key     -> UPDATE status='expired', failure_reason=...
  if approved and different key    -> ROLLBACK, return conflict
  if terminal and empty occurrence -> ROLLBACK, return terminal
  INSERT the new row (checked, not INSERT OR IGNORE)
  SELECT the row by dedupe_key
COMMIT
```

**Use a checked insert.** `INSERT OR IGNORE` would turn a partial-index constraint failure into a
silent no-op, and the following `SELECT ... WHERE dedupe_key = ?` would return nothing with no
reason. A constraint failure on `idx_proposal_meeting_actionable` is a `conflict` (another
actionable row exists), never `existing`. The `ON CONFLICT(dedupe_key) DO NOTHING` form is
acceptable only for the exact-key case, and it must be followed by a status-aware read.

**Deadlock rule:** `database::execute()` takes the global connection mutex. Inside this transaction
the command must use the **held guard's own** `conn.execute` / `conn.query_row`, never
`database::execute` again. The repository has already paid for this deadlock in
`communications` (the re-seen-message hang).

The UI also disables the Extract button while a run is in flight. That is a UX nicety, **not** the
guarantee; a second window or a retried call still goes through the atomic command.

### 6.3 Database-level uniqueness

Existing:

- `UNIQUE(dedupe_key)` - one row per exact value/occurrence.

Proposed additive:

```sql
CREATE INDEX IF NOT EXISTS idx_proposal_meeting
  ON atlas_action_proposals(source_kind, source_meeting_id, status);

CREATE INDEX IF NOT EXISTS idx_proposal_supersede
  ON atlas_action_proposals(source_meeting_id, supersede_key);

CREATE UNIQUE INDEX IF NOT EXISTS idx_proposal_meeting_actionable
  ON atlas_action_proposals(source_meeting_id, supersede_key)
  WHERE source_meeting_id <> ''
    AND status IN ('pending', 'approved');
```

The partial unique index is the **structural** guarantee that one meeting anchor has at most one
actionable proposal, even if the command's logic regresses. History rows (terminal statuses) are not
constrained, so a superseded/failed/applied chain remains auditable.

`source_meeting_id` defaults to `''` for existing Mission/communication rows, so the partial index
ignores them. Verify the bundled SQLite version at implementation; partial indexes require 3.8.0+
(2013) and the bundled engine is far newer.

---

## 7. Proposed schema (additive only)

All columns are added to `atlas_action_proposals`; no existing column changes type or meaning.
This is a **PROPOSED B3 ARCHITECTURE** list, not an approved migration.

| Column | Type / default | Purpose |
|---|---|---|
| `source_meeting_id` | `TEXT NOT NULL DEFAULT ''` | canonical `meeting_minutes.id` |
| `source_item_key` | `TEXT NOT NULL DEFAULT ''` | locator (`id:` / `no:` / `ord:` / `legacy:`); opaque after the prefix |
| `source_item_ref` | `TEXT NOT NULL DEFAULT ''` | audit string: tier, ordinal, itemNo, label; never parsed for authority |
| `source_item_text_hash` | `TEXT NOT NULL DEFAULT ''` | SHA-256 of the normalised item text |
| `source_quote` | `TEXT NOT NULL DEFAULT ''` | exact revalidation quote, <= 500 normalised chars |
| `source_quote_offset` | `INTEGER NOT NULL DEFAULT -1` | offset of the quote in the normalised item text |
| `source_meeting_updated_at` | `INTEGER` (nullable) | meeting `updated_at` observed at extraction |
| `source_extraction_version` | `TEXT NOT NULL DEFAULT ''` | e.g. `b3.v1` |
| `supersede_key` | `TEXT NOT NULL DEFAULT ''` | Rust-computed; index predicate for the actionable row |
| `occurrence_id` | `TEXT NOT NULL DEFAULT ''` | `''` normally; the failed proposal id for a manual retry |
| `result_type` | `TEXT NOT NULL DEFAULT ''` | `task` for an applied create, `unconfirmed` for a recovery that cannot prove whether a row exists, `''` for a proven not-applied failure |
| `result_id` | `TEXT NOT NULL DEFAULT ''` | the row id a receipt names (created, existing, or known-created-but-unconfirmed) |
| `result_summary` | `TEXT NOT NULL DEFAULT ''` | the created row's title, read back |

**Deliberately not added:** `source_item_token` (derivable and embedded in the keys; recorded in
`source_item_ref` for audit), `source_quote_hash` (redundant; the exact quote and the item hash are
the guards), `source_item_ordinal` (already in the locator/ref), `source_project_id` (the proposal's
`project_id` is the project and is validated against the meeting), `source_kind` (exists).

**Receipt columns instead of overloading `target_id`:** `target_type`/`target_id` describe the row a
proposal intends to change. A create has no target; the created row is a **result**. Mixing them
would make "what did this proposal target?" unanswerable. `result_*` is the durable receipt.

---

## 8. Rust validation at storage (authoritative)

`atlas_meeting_proposal_upsert` must reject, before any insert:

1. `sourceKind` other than `meeting` (the command is meeting-only).
2. a missing/invalid `projectId`, `meetingId`, `itemKey`, `quote`, `toolName`, `actionType`, or
   `toolArgs`.
3. a meeting that does not exist, or whose `project_id` is empty or differs from `projectId`.
4. a `toolName` outside `MEETING_V1_TOOL_ALLOWLIST` (v1: `["create_task"]`).
5. a tool/action mismatch (v1: `actionType == toolName == "create_task"`).
6. `commitmentId` or `sourceCommunicationId` non-empty (a meeting proposal has neither).
7. a `sourceItemKey` whose prefix is not one of the four documented forms, or whose locator does not
   resolve to exactly one item in the **canonical raw meeting blob**.
8. a quote longer than 500 normalised characters, a quote not present **exactly once** in the
   canonical item text, or a supplied offset that does not match the offset Rust computes. Rust
   stores the **canonical slice** at that offset, never the model's raw string.
9. a `toolArgs` object outside the v1 field whitelist (`title`, `description`, `dueDate`,
   `assignee`; Rust injects `projectId` and `metadata`).
10. a `toolArgs.projectId` supplied by the caller (Rust injects the canonical value; a supplied
    value is refused, even if it happens to match).
11. a `toolArgs.metadata` supplied by the caller (Rust owns the marker).
12. a `dueDate` that is not a valid `YYYY-MM-DD` string; a relative phrase is refused, never resolved
    at storage.
13. a title that is empty after trimming, or longer than **300 characters** (a B3 validation bound,
    not an existing register limit).
14. a caller-supplied `itemTextHash`, `stableItemToken`, `dedupeKey` or `supersedeKey`. The command
    recomputes the hash and the token from the canonical item it resolved, and constructs both keys
    itself.

The command **re-reads the meeting and resolves the locator**; it does not trust a caller-supplied
item text or hash. It **constructs** `dedupe_key` and `supersede_key` from the validated fields. The
caller cannot supply either. `atlas_proposal_create` continues to serve Mission/communication rows
exactly as today and **refuses** `sourceKind = 'meeting'` with a message pointing at the meeting
command. One entry point per source kind means the existing validation cannot be accidentally
relaxed.

The v1 tool allowlist is duplicated in the renderer for the apply-time re-check (ADR-03 section 5).
Rust is authoritative; a parity test asserts both lists equal `["create_task"]` and that a
non-allowlisted tool proposal is refused at storage.

**The TypeScript `proposalDedupeKey` is a preview/contract helper, not the storage key.** The stored
`dedupe_key`/`supersede_key` are constructed in Rust from the canonical item. A contract test pins
the documented formula in TypeScript and a Rust unit test pins the exact strings; a mismatch is a
test failure, never a runtime divergence, because the storage path never trusts a caller key.

---

## 9. Extraction flow (no canonical writes)

1. Resolve the meeting by id, or by the user's named meeting through `resolveMinutesTarget`
   (`meetingMinutesEdit.ts:74`); refuse ambiguity/unknown.
2. Re-read the meeting fresh; require a non-empty `project_id`; read the project; require
   `projectAuthority(project).canCreateProposal` (Frozen / Closed / unknown refuses).
3. Capture `meeting_version = updated_at`.
4. Read the raw blob with `rawMinutesData`; build the candidate item list:
   - locator, text hash, normalised text, ordinal, itemNo, quote offsets.
5. Send a bounded candidate list to the extraction model. **The model never receives a UUID it can
   own.** Each candidate is labelled `#1`, `#2`, ... in the prompt; the model returns the candidate
   number, a quote, the task title/description, an optional assignee phrase and an optional date
   phrase. The app maps the candidate number back to its own locator/anchor.
6. Validate each candidate with the corrected contract:
   - quote present exactly once (or the item is `needs_review`);
   - project matches;
   - consequential fields (`dueDate`, `assignee`) have their own verbatim `fieldEvidence`;
   - a hedged statement is report-only, never an applicable task; reuse the existing
     `containsHedging` from `communications/findings.ts:261`, do not reimplement a second detector;
   - duplicate-text items without distinct tokens are `needs_review`;
   - legacy items are report-only;
   - a title is present; description/assignee/date are optional.
   The app sends the locator + quote; Rust re-reads the item, recomputes the hash/token/offset and
   rejects a mismatch rather than trusting a caller-computed value.
7. Resolve a date phrase **in the app** against the meeting date
   (`resolveCommunicationDate(phrase, meetingDateMs)`); store the ISO day in the frozen args and the
   phrase in `fieldEvidence.dueDate`. If the meeting date is missing or the phrase does not resolve,
   omit the date and say so in the extraction summary. **Never resolve against today.**
8. For each valid candidate call `atlas_meeting_proposal_upsert` with the **locator, quote,
   occurrence, extraction version and frozen tool args**. Rust re-reads the meeting, resolves the
   item, recomputes the text hash/token/quote offset, stores the canonical quote slice and constructs
   both keys. The command returns the disposition.
9. Write **no** task, decision, risk, RFI, entity link or meeting update. The only writes are proposal
   rows and, optionally, one counts-only `atlas_activity` event.
10. Return a truthful summary: `created`, `existing`, `refreshed`, `superseded`, `conflict`,
    `terminal`, `refused` (invalid candidates, with reasons), `needs_review`, `meeting_version`,
    `extraction_version`. The UI reports the counts it actually has. (`refused` here is a candidate
    outcome, not a proposal status; the stored proposal statuses are `pending`, `approved`,
    `applied`, `denied`, `failed`, `expired`.)

A test against a real on-disk SQLite must assert that every canonical table's row count is unchanged
after extraction.

---

## 10. Consumer compatibility (extend only if all of these stay true)

| Consumer | Current behaviour | Required compatibility work |
|---|---|---|
| `map_proposal` (`proposals.rs:94-118`) | `SELECT *`, reads named columns | Read the new columns with defaults; no existing field changes. Update the `source_kind` doc comment to include `meeting`. |
| `AtlasActionProposal` binding | Generated by ts-rs | Regenerate with `npm run gen:bindings`; never hand-edit. |
| `revalidateProposal` (`actionProposals.ts:190-249`) | Communication branch, then Mission default | Add the **meeting branch before** the Mission lookup; return `{ok:true, mission:null, target:null}`. |
| `approveAndApplyProposal` (`actionProposals.ts:265-385`) | Claim, execute, `wasApplied` | Add the meeting allowlist re-check, post-claim revalidation, result receipt, cancellation (ADR-03). |
| `describeProposal` (`actionProposals.ts:419-424`) | Mission / communication labels | Add a meeting label map. Without it, a meeting proposal shows a raw action type. |
| `ProjectIntelligencePanel` | Communication-only | Do **not** add meeting rows to it; the meeting review is a separate surface. |
| `loadCommunicationProposals` | Communication filter | Unchanged; meeting rows have their own loader. |
| `assistantSituation` (`assistantSituation.ts:291-294, 406-412`) | Counts/list `sourceKind='communication'` only | **Deliberate v1 choice: meeting proposals remain excluded from the chat situation block.** The meeting review is the surface. If later included, add a meeting label and say so. |
| `atlas_proposal_list` | `source_kind` filter exists | Add nothing; the meeting loader passes `meeting`. |
| `atlas_proposal_create` | Mission/communication | Refuse `meeting`; new meeting command. |
| `oneAssistant` / `toolInvariant` | Tool catalogue invariants | The new commands are **not** model tools; no catalogue entry. |
| Backup | Derived from `sqlite_master` | The table already exists; add meeting-column assertions to the drill. |
| Hand-over | No decisions | Nothing to add in v1. |

If any of these cannot remain compatible, stop and report: the reviewed package's "extend the
existing table" decision is conditional on them.

---

## 11. Retries, stale review, cross-project titles

| Case | Rule |
|---|---|
| **Extraction retry, same value** | Same `dedupe_key` -> `existing`; no new row. |
| **Extraction retry, different value** | Same `supersede_key`, different `dedupe_key`, old `pending` -> expire old, insert new (`superseded`). Old terminal + empty occurrence -> `terminal` (a rephrasing is not a new create). |
| **Retry after terminal** | `applied`/`denied`/`failed` + empty occurrence -> `terminal`, "already decided/attempted". A manual retry uses a new occurrence (ADR-03 section 11). An `expired` row may be re-raised automatically with a new occurrence. |
| **Parallel extraction** | Atomic `BEGIN IMMEDIATE` + partial unique index; the second call serialises and returns `existing`/`superseded`/`conflict`. |
| **Item reorder** | `id:`/`no:` unaffected; `ord:` relocates by unique text hash; duplicate text was already refused. |
| **First save materialises ids** | The **content anchor** (text hash + quote offset) is unchanged; the stability token may complete (`(none)` -> `id:`) and the locator may improve; a pending row is promoted/refreshed on re-extraction, not duplicated. |
| **Meeting edit elsewhere** | `updated_at` differs -> card notice; item hash + quote still decide. |
| **Meeting edit to the item** | Hash mismatch -> expire at apply; re-extract. |
| **Meeting deleted** | Pending proposals expire at apply; an applied task keeps its marker and its project binding. |
| **Cross-project duplicate title** | The key contains the meeting id; Rust requires the proposal project to equal the meeting project. Two projects -> two proposals. The canonical title check may still refuse the second task (ADR-03 section 9). |
| **Stale review card** | Apply-time revalidation; after claim, revalidate again; never apply a changed item. |
| **Source quote > 500 chars** | Refuse at extraction with a reason, never truncate. |

---

## 12. Acceptance criteria

1. **Meeting identity:** a proposal stores `source_meeting_id = meeting_minutes.id`; renaming the
   meeting does not break it; deleting it expires pending proposals at apply.
2. **Anchor identity:** the same item text + quote offset produces the same **content anchor** before
   and after the first save that materialises ids; a pending proposal is promoted/refreshed to the
   completed token/locator, and a second extraction creates zero new rows.
3. **Duplicate text:** two identical raw items without **distinct stability tokens** produce **no**
   task proposal for the ambiguous item(s) and are reported `needs_review`; two identical items with
   distinct tokens (unique itemNos or persisted ids) produce two distinct anchors.
4. **Reorder:** an `ord:` proposal (token `""`, unique text) resolves after a reorder by content;
   an item with a non-empty token uses `id:`/`no:`; a duplicate-text item never uses an ordinal
   locator; a moved/edited item expires.
5. **Materialised ids:** a pending token-less proposal is promoted to the completed token and its
   locator refreshed on re-extraction; a `no:` token survives an id appearing; identity, value and
   evidence are unchanged.
6. **Legacy:** a legacy array item is report-only until the meeting is saved once and re-extracted;
   extraction never writes the meeting.
7. **Quote:** a quote absent from the item is rejected; a quote occurring twice is `needs_review`;
   a quote > 500 chars is refused; a curly-quote difference does not drop a valid item.
8. **Concurrency:** two concurrent upserts for one anchor leave exactly one actionable row; the
   partial unique index refuses a second; no expire of an `approved` row.
9. **Terminal:** a denied/applied/failed proposal is not resurrected by re-extraction; for
   `create_task`, a changed title is a rephrasing and returns `terminal`; an explicit retry
   occurrence may insert beside a failed row. An `expired` proposal is not a human decision and may
   be re-raised with a new occurrence after the cause is fixed. No terminal row is edited in place.
10. **No canonical writes:** extraction against a real SQLite leaves task/decision/risk/RFI/link/
    meeting counts unchanged.
11. **Schema:** the migration is additive and re-runnable; a real-database migration drill on a
    **copy** passes; backup/restore preserves meeting proposals and their columns.
12. **Compatibility:** Mission and communication proposal tests pass unchanged; the meeting surface
    is separate; the chat situation block remains communication-only.

---

## 13. Owner decisions required

1. Confirm the anchor-based identity (meeting + item text hash + quote offset) rather than the
   reviewed item-key-based key.
2. Confirm duplicate-text items are **refused for apply** rather than assigned an ordinal guess.
3. Confirm legacy arrays require a human save + re-extraction.
4. Confirm one actionable proposal per anchor, enforced by a partial unique index.
5. Confirm the additive columns and that `result_*` is the receipt (not `target_id`).
6. Confirm the next free schema version is used at implementation, not reserved now.
