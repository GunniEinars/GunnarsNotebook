# 03 - ADR-02 (Revised 3) - Durable Meeting Proposal Identity, Evidence and Persistence

> **STATUS: PROPOSED - AWAITING OWNER APPROVAL.**
> This ADR defines how a meeting-originated proposal is identified, stored, deduplicated,
> reconciled and revalidated. It does not implement the schema, the extractor or the apply path.
>
> **Baseline:** `404f418f8ed1e599300df372f5ed923af403be94`, schema 42.
>
> **Scope:** B3 v1 task proposals only (`create_task`). The identity vocabulary is designed to be
> reusable by the deferred decision register, but no decision row is written in v1.

---

## 1. Decision

**PROPOSED.** Extend the existing `atlas_action_proposals` table with meeting-source identity,
evidence and receipt columns, and add **one immutable proposal->task link column** on `tasks`. Do
not create a second proposal table, a source-mapping table or a second evidence store.

Separate five things that revision 2 conflated:

1. **Item text** - the canonical text of one stored meeting item, defined once.
2. **Identity** - the durable "which sentence in which meeting" anchor, plus the value and the
   occurrence.
3. **Locator** - the durable saved identifier that resolves the item: a persisted `id`, or a unique
   `itemNo` where there is no id. Position is never a locator and never identity.
4. **Stability token** - what distinguishes two items whose text is identical; it is the same saved
   identifier as the locator in v1.
5. **Evidence** - the action quote, its scalar offset, the item hash, the certainty and the
   per-field evidence.

The identity is content-based and is anchored to a stable saved token, so it survives an item
reorder and a re-extraction. A tokenless item is **not admitted**: it is `needs_review` until the
minutes are saved and the item has a durable `id:` or unique `no:` token (Revision 4 §1.1-§1.2).
The locator equals the stable token in v1 and is refreshed only under the rules in section 6. No
false certainty is asserted where the stored format cannot guarantee stable identity (section 8).

---

## 2. Source facts that constrain the design

| Fact | Source | Why it matters |
|---|---|---|
| `atlas_action_proposals` exists since v35; v36 adds `source_kind`, `source_communication_id`, `evidence_text`. | `database.rs:2211-2236, 2327-2329` | One durable proposal subsystem exists. Extend it. |
| `dedupe_key TEXT NOT NULL` with a **UNIQUE** index. | `database.rs:2224, 2233` | Structural uniqueness already exists. |
| `atlas_proposal_create` validates only `mission`/`communication`, accepts a caller `dedupeKey`, uses `INSERT OR IGNORE`, then selects by key without a status check. | `proposals.rs:133-214` | A meeting key must not be trusted from the caller; the meeting command is separate. |
| `claim` is `pending -> approved` CAS; `mark_applied` is `approved -> applied`; `mark_failed` is `approved -> failed`; `deny` is `pending -> denied`; `expire` is `pending|approved -> expired`. | `proposals.rs:295-367` | Exactly-once claim and terminal transitions exist; their return values must be checked. |
| `map_proposal` uses `SELECT *` and named columns. | `proposals.rs:94-118` | Additive columns with defaults are compatible. |
| `meeting_minutes` has a stable `id`, a nullable `project_id` (`ON DELETE SET NULL`), a whole-document `data` JSON string, flattened date/title fields and `updated_at`. | `database.rs:111-142` | Meeting id is identity; the blob has no per-item table. |
| `meeting_minutes_update` replaces `data` wholesale, recomputes flat fields, bumps `updated_at`, can change `project_id`, and has **no CAS**. | `registers.rs:2132-2161` | The apply's final revalidation must happen inside its write transaction. |
| A meeting item is `{ id, itemNo, topic, content, actionBy, dateRequired, isNew }`. | `meetingMinutesTypes.ts:29-37` | `topic` + `content` is the text; `actionBy`/`dateRequired` are structured evidence sources. |
| `coerceItem` assigns `i-${Math.random()}` when an item has no id; legacy arrays become `i-d{n}` / `i-a{n}`. | `meetingMinutesTypes.ts:331-379, 396-406` | A generated id is not durable until a save persists it; legacy arrays have no durable item id. |
| `rawMinutesData` exposes the raw blob; `normaliseMinutesText` lowercases, folds dashes and collapses whitespace. | `meetingMinutesEdit.ts:30-36, 249-259` | The extractor must read raw; one normalisation owner already exists. |
| `formatMinutesForModel` prints `itemNo` + `topic`, then `content`, then `actionBy`/`dateRequired`. | `meetingMinutesService.ts:550-565` | The model sees the same fields the app uses. |
| `resolveCommunicationDate(text, referenceMs)` resolves a phrase against a supplied reference. | `communications/dates.ts:143` | A date can be resolved against the meeting date, not today. |
| `sha2 = "0.10"` is a Rust dependency; `rusqlite 0.32.1` is bundled. | `Cargo.toml:36, 82` | SHA-256, partial indexes and `BEGIN IMMEDIATE` are available. |
| `database::with_transaction` takes the global connection guard and issues `BEGIN IMMEDIATE` / `COMMIT` / `ROLLBACK`. | `database.rs:3008-3027` | A single Rust command can make a multi-row write atomic; it must use the held `conn`, never `database::execute` again. |
| `tasks` has no source/link column today; `task_update` replaces `metadata` when the key is present. | `database.rs:483-503`; `entities.rs:1151` | A metadata marker is editable; a dedicated column is required for a proof link. |

---

## 3. Terms and keys

### 3.1 Meeting, item, item text

```text
MEETING      meeting_minutes.id (UUID). Title, number and date are not identity.
ITEM         one entry in the raw stored blob:
               data.items[]                    (preferred)
               data.decisions[]/actionItems[]  (legacy, report-only)
ITEM TEXT    itemText = join("\n", [normaliseItemText(topic), normaliseItemText(content)]
                                .filter(nonEmpty))
             actionBy and dateRequired are NOT part of itemText.
```

If both `topic` and `content` are empty, the item has no text and cannot produce an applicable
proposal. An applicable proposal requires an action quote in `itemText`; `actionBy` and
`dateRequired` are field evidence, not the action evidence.

### 3.2 Locator and stability token

```text
LOCATOR (source_item_key) - the same string as the stable token in v1
  id:<raw id>                 the raw item has a non-empty persisted id
  no:<normalised itemNo>      no raw id, but itemNo is non-empty and unique in the meeting
  -                           otherwise: the item is NOT admitted; no ord: is stored

STABILITY TOKEN (source_item_token)
  id:<raw id>                 the raw item has a non-empty persisted id
  no:<normalised itemNo>      no raw id and itemNo is non-empty and unique in the meeting
  -                           otherwise: the item is NOT admitted (needs_review; no row)

DISPLAY-ONLY (never stored as source_item_key)
  legacy:decisions:<n>        legacy array entry; displayed, never applied
  legacy:actionItems:<n>      legacy array entry; displayed, never applied
```

The locator and the token are computed by one rule and are equal in v1 (Revision 4 §1.2). A
persisted `id` outranks `itemNo`; `itemNo` is unique only as a read-time property of the raw blob,
never as a schema key. **Position (`ord:`) is never stored and never resolved.**

A generated `i-<random>` is an identity only **after it is persisted in the raw blob by a save**. A
value produced in memory by `coerceItem` is not a persisted id and must never be admitted (Revision 4
§4.1, M-6). Before the save, an item with no persisted id and no unique `itemNo` has no token, is
`needs_review`, and has **no proposal row**. After the save it has an id, so the token and locator are
`id:i-...` and re-extraction creates exactly one proposal. This transition is handled in section 6.

### 3.3 Identity keys

```text
identityField = "create"                       (v1; future update uses a field name)

contentAnchor = "meeting|" + enc(meetingId)
              + "|" + itemTextHash
              + "|" + quoteOffset
              + "|" + enc(toolName)
              + "|" + enc(identityField)

supersedeKey  = contentAnchor + "|" + enc(sourceItemToken)

valueKey      = normaliseItemText(title)       (v1 create_task)

dedupeKey     = supersedeKey + "|" + enc(valueKey) + "|" + enc(occurrenceId)

promotionKey  = contentAnchor + "|" + enc(valueKey) + "|" + enc(occurrenceId)
                (token and locator deliberately excluded)
```

- `enc()` percent-encodes `%`, `|` and control characters with uppercase hex. A component cannot
  inject a separator.
- `itemTextHash` is 64 lowercase hex characters (SHA-256 of the UTF-8 bytes of `itemText`).
- `quoteOffset` is a non-negative integer count of **Unicode scalar values** (section 4.2).
- `occurrenceId` is `''`, a validated failed proposal id, or a validated expired proposal id
  (section 7).
- `valueKey` is the normalized title. A title change that normalizes to the same value is the same
  proposal; a different value is a different proposal and follows the supersede path.
- The locator (`source_item_key`) and the audit string (`source_item_ref`) are stored separately and
  are never parsed for identity.
- The stored `supersede_key`, `dedupe_key` and `value_key` are constructed in Rust from the
  canonical item; the caller cannot supply them (section 10).

### 3.4 Why the locator is not identity

1. An item has no persisted id and no unique itemNo. It has no stable token, so it is
   `needs_review`; no proposal row is written and no `ord:` value is stored.
2. The user saves the minutes once. The app persists an id on that item, and re-extraction computes
   token and locator `id:i-abc`. The content anchor and value are unchanged, so exactly one proposal
   exists.
3. If the item is reordered, a saved `id:` or unique `no:` token still resolves to the same item.
   Position is not consulted, so a reorder cannot redirect or strand the proposal.
4. A token that no longer resolves expires the proposal. There is no content-only relocation and no
   positional fallback (Revision 4 §1.4 step 3).
5. If a tokenless item were given an `ord:` identity, a save that inserts an item above it would
   silently point the proposal at a different item. That is why tokenless admission is removed, not
   merely deprioritised.

A simple `ord:` + text hash is **not** asserted to be a stable identity for any item, including one
whose text is unique. Section 8 states the required refusal.

---

## 4. One canonical normalisation

### 4.1 The algorithm

`normaliseItemText` is the **one owner** for B3 identity and evidence. It lives in
`meetingMinutesEdit.ts` beside `normaliseMinutesText`; it reuses the existing dash/whitespace/
lowercase rules and adds NFC plus typographic-quote folding. The exact algorithm:

1. Unicode **NFC**.
2. Replace every dash variant (`\u2010-\u2015`, `\u2212`, `-`) with ASCII `-`.
3. Replace curly single quotes/apostrophes with ASCII `'` and curly double quotes with ASCII `"`.
4. Collapse every Unicode whitespace run to one space.
5. Trim.
6. Lowercase.
7. Unicode **NFC again** (case folding can introduce a decomposed sequence; the output must be
   canonical on both sides).

`normaliseMinutesText` remains the title-matching helper and is **not** used by the B3 evidence
path. The two functions live in one module and have documented, distinct jobs; there is no second
B3 normaliser. The Rust side implements the same seven steps with the `unicode-normalization` crate
(NFC) plus explicit char folding; a TS/Rust parity fixture pins them.

**Why NFC:** the app's editor writes precomposed Icelandic characters, but a pasted or legacy blob
can contain decomposed sequences. Without NFC, TS and Rust would hash different bytes for the same
visible text. The crate is a small, pure-Rust dependency; if the owner rejects it, the contract must
drop NFC **explicitly** and state that a decomposed edit invalidates the anchor, rather than
silently implementing half of it.

### 4.2 Offset and length units (I-9)

**All offsets and lengths are Unicode scalar values (code points), not UTF-16 code units and not
bytes.**

- TS counts with `Array.from(text)`; a slice is `Array.from(text).slice(offset, offset + length).join('')`.
- Rust counts with `.chars()`; a slice is `text.chars().skip(offset).take(length).collect::<String>()`.
- The quote bound is **500 Unicode scalar values**.
- The quote length is derived from the stored `source_quote` (`Array.from(quote).length` in TS,
  `quote.chars().count()` in Rust); it is **not** a separate column, because a stored length can
  drift from the quote it describes.
- An astral character (for example an emoji) before the quote counts as one scalar value in both
  languages. A ZWJ emoji sequence counts as its component scalar values in both.
- A fixture with an astral character **and** Icelandic accents (`á é í ó ú ý þ æ ö ð`) is required;
  the old byte-slice panic class is a repository lesson.

### 4.3 The action quote

For every candidate action, the app finds the quote exactly once in `itemText`:

- 0 occurrences -> reject the candidate ("the quote is not in the item");
- more than 1 -> `needs_review` ("the quote is ambiguous in this item");
- exactly 1 -> `quoteOffset` is its scalar offset.

The quote is at most 500 scalar values; a longer quote is refused, not truncated. The stored
`source_quote` is the **canonical slice of `itemText` at that offset and length**, not the model's
raw string. The model's string is only a locator; it can never be stored in a different form. The
quote is "verbatim under the documented normalisation" (case/whitespace/dash/quote normalised),
which is what apply-time comparison uses. The review card shows the raw item text for human context
and the canonical quote as evidence.

`evidence_text` remains the display excerpt; `source_quote` is the exact revalidation quote.

### 4.4 Per-field evidence

`field_evidence` is a JSON object. In v1 it may contain only `assignee` and `dueDate`:

```json
{
  "assignee": { "source": "actionBy", "quote": "Jón Jónsson", "offset": 0 },
  "dueDate":  { "source": "dateRequired", "quote": "næsta föstudag", "offset": 0 }
}
```

- `source` is `item`, `actionBy` or `dateRequired`.
- `quote` is the canonical slice of the normalized source text.
- `offset` is the scalar offset in that source's normalized text.
- `assignee` may use `actionBy` (preferred) or `item`.
- `dueDate` may use `dateRequired` (preferred) or `item`.
- The quote must resolve exactly once in the named source; otherwise the candidate is refused.
- The proposed `assignee` value is the trimmed original `actionBy` (or the original person phrase);
  the evidence quote is its canonical slice. The proposed `dueDate` is the resolved ISO day; the
  evidence quote is the date phrase. The card shows both the original field and the canonical quote.
  Storage compares the value to the source under `normaliseItemText` (case/whitespace-insensitive)
  but preserves the original casing in `tool_args.assignee`.
- The action quote in `itemText` remains the evidence for the action itself. `title` and
  `description` are model-authored prose the human approves; they are not separately field-evidenced.
  The app does not attempt semantic entailment between the title and the quote; the card shows both,
  and a title that contradicts the quote is a human-review failure, not a silent pass.

### 4.5 Certainty

- Vocabulary: `confirmed | likely | hedged`.
- The extraction prompt must request it.
- `containsHedging` (`communications/findings.ts:261`) is applied to the chosen quote; if it returns
  true, the proposal is **downgraded to `hedged`** regardless of the model's claim.
- A `hedged` candidate is **report-only**: it is displayed with its quote and certainty but is not
  stored as an applicable proposal and has no apply path.
- An applicable proposal with a missing or invalid certainty is refused; the app does not default
  it to `confirmed`.
- The card shows the certainty and its source (model + app hedge check).

---

## 5. Admission rules

### 5.1 The raw read

The extractor reads `rawMinutesData(record)` and iterates the raw objects. It **must not** call
`coerceMeeting`, `recordToMeeting` or `coerceItem`. A raw `id` is used as-is; a generated id is
never used.

### 5.2 Duplicate text (I-5 / N-04)

If two or more raw items share the same `itemText`:

- if every duplicate-text item has a **distinct non-empty token** (a persisted id, or a unique
  itemNo where there is no id), each has its own anchor and may become its own proposal;
- any duplicate-text item **without** a token is ambiguous and is marked `needs_review`;
- if two duplicate-text items share the same token (duplicated `itemNo`, duplicated id), both are
  `needs_review`;
- **no task proposal is created for any `needs_review` item**;
- the review says: "Two items say the same thing and cannot be told apart. Give them distinct item
  numbers (or save the minutes once so they have stable ids) or edit one item, then extract again."

A report-only decision finding may still quote them, but no canonical apply is offered.

### 5.3 Token and locator tiers

| Token | Locator | Admitted when | Apply resolution | Canonical task? |
|---|---|---|---|---|
| **`id:<id>`** | `id:<id>` | the raw item has a non-empty persisted string `id`, and exactly one raw item carries it | find the item with that id; require text hash + quote | **Yes** |
| **`no:<itemNo>`** | `no:<itemNo>` | there is no id, and `itemNo` is non-empty and unique among raw items (normalised) | resolve the token; require text hash + quote | **Yes** |
| **none** | none | no persisted id, no unique itemNo, a duplicated id, or a duplicated itemNo | none | **No** - `needs_review`; save the minutes once and re-extract |
| **none** | `legacy:...` (display only) | `items[]` is empty and the data has legacy arrays | **not resolvable for apply** | **No** - save once and re-extract |
| **none** | none | duplicate text without distinct tokens, or an ambiguous quote | none | **No** - `needs_review` |

A raw `id` that is not unique inside the meeting is not a usable token; every item carrying it is
`needs_review` (Revision 4 §1.1).

**Every applicable proposal needs a saved identity.** The meeting must be saved once when:

1. two or more items share the same text and do not each have a distinct token;
2. the meeting still has legacy `decisions[]` / `actionItems[]` and no `items[]`;
3. an item has no persisted id and no unique itemNo (unique text alone is not identity);
4. the owner wants a proposal to survive a split/merge, which changes the text and therefore the
   anchor anyway (a new proposal is the honest answer).

**No item is admitted on unique text plus an ordinal.** The one normal human action is to save the
minutes once, which persists ids; re-extraction then creates the proposal.

### 5.4 Legacy items (I-11)

A legacy `decisions[]` / `actionItems[]` entry is **displayed** in the review but cannot become a
task proposal. `legacy:` is only a defensive locator that resolves to nothing at apply; it is never
sent to `atlas_meeting_proposal_upsert`. The user's normal save coerces the legacy arrays into
`items[]` and persists ids; the user then re-extracts. This is a human action, not an automatic
migration, and it writes only the meeting document the user chose to save.

**Do not** write ids into the meeting during extraction. Extraction writes proposals only. A
proposal is never the reason a meeting changes.

### 5.5 Structured `actionBy` / `dateRequired` (I-1 / I-2 / C-4)

The structured fields are first-class evidence sources, not optional prose:

**Assignee**

1. If `actionBy` is non-empty, it is the preferred assignee source. The canonical assignee is the
   trimmed `actionBy` value; `field_evidence.assignee` names `actionBy`, the canonical slice and its
   offset.
2. If `actionBy` is empty, an assignee may be taken from a person phrase in `itemText`, with
   `field_evidence.assignee.source = 'item'`.
3. If `actionBy` and a model-supplied person phrase in `itemText` resolve to different non-empty
   strings, the candidate is `needs_review`; the app does not choose.
4. No contact id and no fuzzy contact mapping in v1. The stored assignee is free text. If
   `actionBy` names several people, the whole trimmed string is stored; v1 does not split owners or
   choose one.

**Due date**

1. If `dateRequired` is non-empty:
   - an ISO `YYYY-MM-DD` is used directly;
   - otherwise the app resolves it with `resolveCommunicationDate(dateRequired, meetingDateMs)`,
     where `meetingDateMs` is local noon of the meeting day (`localDayFromKey(minutesDay(record))`);
   - if it cannot be resolved, the due date is omitted and the extraction summary says so;
   - `field_evidence.dueDate` names `dateRequired`, the phrase and its offset.
2. If `dateRequired` is empty, a date phrase in `itemText` may be used, with
   `field_evidence.dueDate.source = 'item'`.
3. If both `dateRequired` and `itemText` yield dates and the resolved ISO days differ, the candidate
   is `needs_review`; the app does not choose.
4. **Never resolve against today.** The meeting date is the reference.
5. A phrase that yields more than one day or an ambiguous range is `needs_review`; it is not
   resolved to the first date the parser happens to find.
6. If the meeting has no date, no relative phrase can be resolved; the due date is omitted.

**Resolution boundary:** Rust validates that the date phrase exists in the named source and that the
stored `dueDate` is a valid ISO day; it does **not** re-run the natural-language date parser. The
app's resolver (`resolveCommunicationDate`) is the one date owner, and the card shows both the phrase
and the resolved ISO day for the human. A compromised renderer that fabricates a different ISO day
is outside the B3 model/UI threat model; it would already be able to call commands directly. This
limitation is stated, not hidden.

If the owner rejects **B3-O10** (structured fields), the package must record that P-3 removes the
two direct paths that currently use `actionBy`/`dateRequired`, and that meeting tasks created
through B3 will then lack an owner/date unless the prose carries them. That loss must be shown to
the owner, not hidden.

---

## 6. Pending reconciliation, token completion and value changes

### 6.1 When reconciliation runs

`reconcileMeetingProposals(meetingId)` is a bounded, proposal-only operation that runs:

- when the meeting review surface loads its proposals;
- after an extraction run, before the summary is returned.

It never writes a canonical row, a meeting row, a decision or a risk. It only updates proposal
status, locator/token fields on a `pending` row, and reason fields. It is idempotent.

### 6.2 Pending-row algorithm (I-4 / C-3)

For each pending meeting proposal for the meeting (bounded, newest first):

1. Read the meeting and the project fresh. If the project is Frozen/Closed/unknown, expire with the
   lifecycle-specific reason. If the meeting is missing, expire "the source meeting no longer
   exists". If the meeting moved project, expire "the meeting now belongs to a different project".
2. If the proposal supplies `dueDate` and `source_meeting_date` was **non-empty** and differs from
   the current `minutesDay(record)` (including the current day being empty), expire "the meeting
   date changed after extraction; re-extract" (I-8). If the extraction had no meeting date, no
   relative phrase was resolved; an absolute date from `dateRequired` is not expired by a later date
   addition alone.
3. Resolve the stored token (the locator is the same string in v1):
   - `id:<id>`: exactly one raw item with that id; none or more than one -> expire.
   - `no:<itemNo>`: exactly one raw item with that normalized itemNo; none or more than one ->
     expire.
   - **No position fallback and no content-only relocation.** A token that does not resolve expires.
   - `legacy:*` is never stored; if one is found defensively, expire "the meeting must be saved once
     before this proposal can apply."
4. If resolved, require:
   - the current `itemTextHash` equals `source_item_text_hash`;
   - `normaliseItemText(source_quote)` occurs exactly once in the current `itemText` at
     `source_quote_offset`;
   - each supplied `field_evidence` still resolves uniquely in its named source and its canonical
     value still matches the proposed `assignee`/`dueDate`.
   A mismatch -> expire with the specific reason ("the meeting item changed", "the quoted text
   moved", "the owner field changed", "the required date changed").
5. If the item is unchanged, the only permitted completion is `no:<itemNo>` -> `id:<id>` on the
   same raw item (section 6.3). Update the token, locator, audit ref and snapshot and recompute the
   keys in the same transaction. If the token is unchanged, leave the row pending. There is no
   `ord:` promotion and no locator-only refresh.
6. If the pending row is unchanged, no write is needed.

A second run sees the same state and makes no further change.

### 6.3 Promotion rule (I-3 / C-2)

Promotion is **not** a value change. It is only the single token completion `no:<itemNo>` ->
`id:<id>` for the **same** proposal and the same raw item.

A pending row may be promoted only when **all** hold:

1. its `promotionKey` (content anchor + `valueKey` + `occurrenceId`) equals the incoming one;
   a different value or occurrence is **never** promoted;
2. the stored `no:` token still resolves to exactly one current raw item whose text hash and quote
   match, and that same item now carries a persisted id;
3. the current item's `id:` is the token being adopted (recomputed from the current raw item);
4. no other pending row with the same `promotionKey` has a **distinct non-empty** token; if two
   rows would be merged, return `conflict`;
5. the row is `pending`; an `approved` or terminal row is never promoted.

If exactly one row satisfies this, update its token, locator, audit ref and
`source_meeting_updated_at`, recompute `supersedeKey` and `dedupeKey` in the same transaction, and
return `refreshed`. **Value, evidence, certainty, occurrence and source meeting never change.**

If the stored token resolves to a different live item, does not resolve, or the item's id does not
match the token being adopted, this is not a promotion: follow section 6.2 (`expired`, or
`conflict` where two distinct tokens would otherwise be merged). **No content-only and no positional
promotion exists.**

**Why the full promotion key:** an item whose quote matches but whose title is different has a
different `valueKey`; it must take the supersede path, not the promotion path. A token completion
never carries a changed value.

### 6.4 Supersede and terminal blocking

- A different `valueKey` for the same **content anchor and the same live item** (same token; hence
  the same `supersedeKey`):
  - old `pending` -> expire with "superseded by newer information from the meeting"; insert the new
    row (`superseded`);
  - old `approved` -> `conflict`, no expiry, no insert (it may be mid-execution);
  - old terminal -> see section 7.
- A terminal row is never edited in place. A pending row's locator/token may be refreshed; values
  and evidence may not.
- **A content anchor must not silently promote changed source fields.** Only a source field actually
  used by the frozen proposal invalidates it: if the proposal supplies `assignee` evidence from
  `actionBy`, or `dueDate` evidence from `dateRequired`, and that supplied source field changes, the
  pending row expires (section 6.2 step 4) or the re-extraction supersedes it with a new value. A
  change to an **unused** `actionBy` or `dateRequired` does **not** independently invalidate an
  unrelated proposal. A changed value is never promoted into already-approved frozen arguments; it
  takes the supersede path or requires a new proposal.

---

## 7. Terminal rows and occurrence (I-5 / C-1)

The stored status vocabulary is unchanged: **`pending | approved | applied | denied | failed |
expired`**. `superseded` and `needs_review` are **outcomes**, not statuses:
- a superseded old row is `expired` with reason "superseded...";
- a `needs_review` item has no row;
- the UI may label an outcome `needs_review`, but the durable status is one of the six.

`occurrence_id` is:
- `''` for an original proposal;
- the **failed** proposal id for a deliberate manual retry;
- the **expired** proposal id for an automatic re-raise after the cause is fixed.

Rust validates the occurrence before insert:

- empty; or
- the id of a terminal `failed` row with the same content anchor, `result_type=''`, and **no task
  link** for that row; or
- the id of a terminal `expired` row with the same content anchor.
- The occurrence must also satisfy the same-item rule (Revision 4 §1.5): the terminal row's token
  equals the incoming token; **or** the terminal row's token is `no:` and the incoming `id:` is the
  id of the same content-matching item (the one permitted completion). A terminal row with an empty
  token can only be pre-contract data and is never an occurrence parent. If both tokens are
  non-empty, different, and the old token still resolves to a different live item, the occurrence is
  **refused** - it names a different item.
- It is never an `applied`/`denied` row, never a fabricated id, never a row from another content
  anchor, and never a token-transition that would move an occurrence across two live items.

### 7.1 Disposition table

| Situation | Disposition | Effect |
|---|---|---|
| No row with `dedupeKey` | `created` | insert (after terminal/actionable checks) |
| Same `dedupeKey` is `pending` | `existing` | refresh locator if needed; no new row |
| Same `dedupeKey` is `approved` | `in_flight` | no new row; "already being applied" |
| Same `dedupeKey` is terminal | `terminal` | no new row; "already decided/attempted" |
| Different `dedupeKey`, same `supersedeKey`, old `pending` | `superseded` | expire old; insert new |
| Different `dedupeKey`, same `supersedeKey`, old `approved` | `conflict` | no expiry, no insert |
| Terminal `applied`/`denied` for the content anchor, blocking token (section 7.2) | `terminal` | no new row, **whatever the occurrence** |
| Terminal `failed` for the content anchor, blocking token, incoming occurrence = that failed row id, `result_type=''`, no task link | `created` | manual retry; insert with `occurrence_id = failed row id` |
| Terminal `failed` for the content anchor, blocking token, any other occurrence | `terminal` or `refused` | no new row |
| Terminal `expired` for the content anchor, blocking token, incoming occurrence = that expired row id | `created` | automatic re-raise; insert with `occurrence_id = expired row id` |
| Terminal `expired` for the content anchor, blocking token, empty/other occurrence | `terminal` or `refused` | no new row |
| More than one blocking terminal row with conflicting dispositions | `conflict` | no insert; report needs review |

**A retry row is not retryable.** A `failed` row whose `occurrence_id` is non-empty is itself a
retry; a further retry returns `terminal`. The chain is bounded at one retry per original proposal.

### 7.2 Token rules for terminal blocking (I-5 / I-6 / re-add)

A terminal row blocks a new proposal for the same **content anchor** only when its token cannot
distinguish the incoming item:

- terminal row token `""` -> blocking (such a row can only be pre-contract data; Revision 4 never
  creates one, and it cannot distinguish an incoming item, so the safe direction is to block);
- terminal row token equals the incoming token -> blocking;
- terminal row token is non-empty and different, and that token **no longer resolves** to a live raw
  item (the item was deleted/re-added) -> blocking with "the source item was replaced; the action is
  already applied/attempted" (safe against duplicates);
- terminal row token is non-empty and different, and that token **still resolves to a different live
  item whose text hash and quote match the terminal row** -> not blocking; the incoming item is a
  distinct duplicate-text item and may have its own proposal (two identical items with distinct
  tokens are two items). If the resolved item's content no longer matches the terminal row, the token
  no longer identifies the original item; treat it as blocking (no duplicate);
- among the **blocking** terminal rows, `applied`/`denied` outrank `failed`, which outranks
  `expired`; if two blocking rows of the same rank give conflicting dispositions, return `conflict`.
  A non-blocking row (a different live item) does not participate.

This handles the single permitted `no:` -> `id:` completion, a re-add with a new id (old token gone
-> block), and two live identical items with distinct tokens (allow the second). It never merges two
rows with distinct non-empty tokens, and no tokenless item is ever admitted.

### 7.3 What a terminal row is not

- It is not a success claim. `failed` may be a proven not-applied failure or an unconfirmed write;
  `result_type` distinguishes them.
- It is not deleted. History is preserved.
- It is not resurrected by re-extraction. A manual retry is a **new row** with a validated
  occurrence and a fresh human approval.
- `expired` is not a human decision; it may be re-raised only with its own id as the occurrence,
  after the cause is fixed.

---

## 8. Where the stored format cannot guarantee stable identity

This section is a required honesty boundary, not an implementation detail.

| Situation | Why identity is not guaranteed | Required behaviour |
|---|---|---|
| Two items, same normalized `itemText`, no distinct tokens | The text cannot tell them apart | `needs_review`; no proposal |
| Legacy `decisions[]` / `actionItems[]` | No durable per-item id; array index is not identity | Report-only; human save + re-extract |
| First save materialises `i-<random>` ids | The id did not exist at extraction, so the item had no token and no proposal row | Tokenless item is `needs_review`; after the save it has a persisted `id:` and re-extraction creates exactly one proposal. A `no:` row completes to `id:` only when the full promotion key matches |
| Item split or merge | `itemText` changes; the content anchor changes | A new anchor/proposal is the honest answer; no continuity is asserted |
| Editor rewrites text while a proposal is pending | Hash/quote changes | Reconciliation expires "the meeting item changed"; re-extract |
| Concurrent `meeting_minutes_update` | The blob has no CAS (`registers.rs:2132-2161`) | The atomic task command re-reads the meeting under `BEGIN IMMEDIATE` and refuses if stale; P-15 is the separate editor fix |
| Meeting date corrected after extraction | A relative date was resolved against the old day | A proposal that depends on that date for resolution (a supplied due date resolved against `basis='meeting_date'`) expires; a proposal with no due date, or an absolute due date, survives (I-8, Revision 4 §1.9) |
| `actionBy` / `dateRequired` edited | A source field changed | Only a source field actually used by the frozen proposal invalidates it: a supplied `assignee`/`dueDate` evidence mismatch expires or is superseded; an unused field change does not independently invalidate an unrelated proposal; a changed value is never promoted into frozen arguments (Revision 4 §1.4) |
| Meeting moved project | Project binding changed | Expire; never apply to the new project |
| Meeting deleted | Source gone | Expire at review/apply; the created task (if any) keeps its link |

**No statement in this ADR asserts stable identity where the raw blob cannot provide it.** The
required outcome is reconciliation, refusal or human intervention, never a guess.

---

## 9. Concurrency and atomic upsert

### 9.1 One transaction

`atlas_meeting_proposal_upsert` is one Rust command. It accepts structured fields, never a caller
key, and returns `{ proposal, disposition }`. It runs in one `BEGIN IMMEDIATE` transaction using
`database::with_transaction` (or an explicit `BEGIN IMMEDIATE` on the held guard):

```text
BEGIN IMMEDIATE
  re-read the meeting + resolve the locator/item; compute itemText, hash, token, offset
  validate the occurrence against a terminal row of the same content anchor
  exact dedupeKey lookup -> existing / in_flight / terminal
  terminal blocking by content anchor + token rules
  actionable lookup by supersedeKey -> existing / superseded / conflict
  promotion by promotionKey (pending only; the single `no:` -> `id:` completion; full key except
  token/locator)
  checked INSERT (not INSERT OR IGNORE)
  SELECT by dedupeKey
COMMIT
```

**Deadlock rule:** `database::execute()` takes the global connection mutex. Inside the transaction
the command must use the **held guard's own** `conn.execute` / `conn.query_row`, never
`database::execute` again. The repository has already paid for this deadlock in `communications`.
A two-thread/on-disk test is required. The callback must **never panic**; return `Err` so the
explicit `ROLLBACK` runs.

### 9.2 Checked insert and constraint handling (I-6 / P-3)

`INSERT OR IGNORE` would turn a partial-index constraint failure into a silent no-op, and a
subsequent `SELECT ... WHERE dedupe_key = ?` could return nothing with no reason. Use a checked
insert and catch:

- `UNIQUE(dedupe_key)` during promotion or insert -> re-read by `dedupeKey`; return its actual
  status (`existing` / `in_flight` / `terminal`);
- the partial unique index on actionable rows -> another actionable row exists; return `conflict`;
- any other SQLite error -> return a deterministic error, never a raw SQLite string to the UI.

Verify the bundled SQLite accepts `IN` in the partial-index predicate; if not, use
`status = 'pending' OR status = 'approved'`.

### 9.3 Database-level uniqueness

Existing: `UNIQUE(dedupe_key)`.

Proposed additive:

- `idx_proposal_meeting(source_kind, source_meeting_id, status)`;
- `idx_proposal_supersede(source_meeting_id, supersede_key)`;
- `idx_proposal_content(source_meeting_id, source_item_text_hash, source_quote_offset, status)`;
- `UNIQUE idx_proposal_meeting_actionable(source_meeting_id, supersede_key)`
  `WHERE source_meeting_id <> '' AND source_item_token <> '' AND status IN ('pending','approved')`
  (a tokenless row is excluded because it is not a valid actionable identity);
- `UNIQUE idx_task_proposal_link(tasks.created_by_proposal_id)`
  `WHERE created_by_proposal_id <> ''`.

`source_meeting_id` defaults to `''` for existing Mission/communication rows, so the meeting
partial indexes ignore them. The `tasks.created_by_proposal_id` default `''` means existing tasks
are not constrained.

### 9.4 UI is not the guarantee

The UI disables Extract while a run is in flight. That is a UX nicety, **not** the guarantee. A
second window or a retried call still goes through the atomic command and the unique indexes.

---

## 10. Rust validation at storage (authoritative)

**One Rust identity module.** `atlas_meeting_proposal_upsert` and the proposal-bound `task_create`
branch must share the same Rust functions for normalisation, SHA-256, token/locator resolution,
scalar offsets and field-evidence validation. Two implementations of the identity rule would drift,
and the apply would validate a different sentence from the one that was stored.

`atlas_meeting_proposal_upsert` rejects, before any insert:

1. `sourceKind` other than `meeting`.
2. a missing/invalid `projectId`, `meetingId`, `itemKey`, `quote`, `toolName`, `actionType`,
   `toolArgs`, `certainty`, `extractionEngine` or `extractionVersion`.
3. a meeting that does not exist, or whose `project_id` is empty or differs from `projectId`.
4. a `toolName` outside `MEETING_V1_TOOL_ALLOWLIST` (v1: `["create_task"]`), or
   `actionType != toolName != "create_task"`.
5. `commitmentId` or `sourceCommunicationId` non-empty (a meeting proposal has neither).
6. a `sourceItemKey` whose prefix is not `id:` or `no:`, or whose token does not resolve to exactly
   one item in the canonical raw meeting blob. `ord:` is never accepted; `legacy:` is display-only
   and is never stored.
7. a quote longer than 500 scalar values, not present **exactly once** in `itemText`, or a supplied
   offset that does not match the offset Rust computes. Rust stores the canonical slice.
8. a `toolArgs` object outside the v1 whitelist (`title`, `description`, `dueDate`, `assignee`);
   Rust injects `projectId` and the proposal id link.
9. a caller-supplied `toolArgs.projectId` or `toolArgs.metadata` (refused, even if it matches).
10. a `dueDate` that is not a valid `YYYY-MM-DD`; a relative phrase is refused, never resolved at
    storage.
11. a title empty after trimming or longer than 300 characters.
12. a caller-supplied `itemTextHash`, `sourceItemToken`, `valueKey`, `supersedeKey` or `dedupeKey`.
    Rust recomputes the hash and token from the canonical item and constructs both keys.
13. an invalid `certainty` (`confirmed|likely|hedged`) or an applicable `hedged` proposal.
14. a `field_evidence` object with an unknown field, an unknown source, a quote not present exactly
    once in the named source, an offset mismatch, or a canonical value that does not match
    `tool_args.assignee` / `tool_args.dueDate`.
15. an `occurrenceId` that is not empty, a terminal `failed` row of the same content anchor with
    `result_type=''` and no task link, or a terminal `expired` row of the same content anchor; the
    token-transition rule in section 7 must also hold (a non-empty old token that still resolves to
    a different live item refuses the occurrence).
16. `source_meeting_date` that is not a valid `YYYY-MM-DD` or `''`; `source_meeting_updated_at` that
    does not match the meeting row observed in the same transaction. **Both are read by Rust from
    the meeting row, not supplied by the caller**; a caller-supplied value is ignored or refused.
17. `extractionEngine` not `cloud|local`; `extractionVersion` empty.

`atlas_proposal_create` continues to serve Mission/communication rows and **refuses**
`sourceKind='meeting'` with a message pointing at the meeting command. One entry point per source
kind.

The v1 tool allowlist is duplicated in the renderer for the pre-apply re-check (ADR-03 section 4).
Rust is authoritative; a parity test asserts both lists equal `["create_task"]` and that a
non-allowlisted tool is refused at storage.

**The TypeScript `proposalDedupeKey` is a preview/contract helper, not the storage key.** The stored
keys are constructed in Rust from the canonical item. A contract test pins the formula in TS and a
Rust unit test pins the exact strings; the storage path never trusts a caller key.

---

## 11. Extraction flow (no canonical writes)

1. Resolve the meeting by id, or by the user's named meeting through `resolveMinutesTarget`; refuse
   ambiguity/unknown.
2. Re-read the meeting fresh; require a non-empty `project_id`; read the project; require
   `projectAuthority(project).canCreateProposal` (Frozen/Closed/unknown refuses).
3. Capture `source_meeting_updated_at = updated_at` and `source_meeting_date = minutesDay(record)`.
4. Read the raw blob with `rawMinutesData`; build candidates:
   - locator, token, `itemText`, `itemTextHash`, itemNo, raw topic/content/actionBy/dateRequired,
     quote offsets. A model-facing candidate number (`#1`, `#2`, ...) is a prompt label only; it is
     never stored and never identity.

**Cloud content gate (before step 5).** Cloud extraction is a provider request carrying meeting
text. It must pass the existing `cloudConsent` boundary with an **interactive request grant** bound
to the meeting, project, content fingerprint and prepared-payload digest, and it must not call a
provider adapter directly. A denial, mismatch, expiry or headless run fails closed with "nothing was
sent". Local extraction makes no cloud call. This is the same one-boundary rule as every other
Atlas cloud dispatch; a new extraction path is not a reason to bypass it. If the existing boundary
cannot bind a non-chat extraction payload, that is a P-10 blocker to report, not a reason to send
without consent.

5. Send a bounded candidate list to the extraction model. **The model never receives a durable UUID
   it can own.** Candidates are labelled `#1`, `#2`, ...; each carries its canonical `itemText` (not
   the raw topic/content) as the text the model may quote, and `actionBy`/`dateRequired` are shown
   separately as field sources. The model returns the candidate number, an action quote, a
   title/description, an optional assignee phrase, an optional date phrase and a certainty. The app
   maps the candidate number back to its own locator/anchor. An unknown, out-of-range or duplicated
   candidate number is refused; the model cannot introduce an item that was not in the list.
6. Validate each candidate:
   - action quote present exactly once in `itemText`;
   - project matches;
   - `assignee` and `dueDate` have their own `field_evidence` and are consistent with
     `actionBy`/`dateRequired` (section 5.5);
   - a hedged quote is report-only, never applicable; use `containsHedging`, do not reimplement it;
   - duplicate-text items without distinct tokens are `needs_review`;
   - legacy items are report-only;
   - a title is present; description/assignee/date are optional.
7. Resolve a date phrase **in the app** against the meeting date
   (`resolveCommunicationDate(phrase, meetingDateMs)`); store the ISO day in the frozen args and the
   phrase in `field_evidence.dueDate`. If the meeting date is missing or the phrase does not resolve,
   omit the date and say so. **Never resolve against today.**
8. For each valid candidate call `atlas_meeting_proposal_upsert` with the locator, quote, occurrence,
   certainty, field evidence, extraction engine/version and frozen tool args. Before the call, the
   extraction service looks up a terminal `expired` row for the same content anchor; after an
   explicit re-extraction following a fixed cause, it passes that row's id as the occurrence so the
   re-raise is allowed. It does **not** auto-retry a `failed` row: that is a separate deliberate
   Retry action. Rust re-reads the meeting, resolves the item, recomputes the hash/token/quote
   offset, stores the canonical quote slice and constructs the keys. The command returns the
   disposition.
9. Write **no** task, decision, risk, RFI, entity link or meeting update. The only writes are
   proposal rows and, optionally, one counts-only `atlas_activity` event.
10. Return a truthful summary: `created`, `existing`, `refreshed`, `superseded`, `conflict`,
    `terminal`, `refused` (invalid candidates, with reasons), `needs_review`, `report_only`,
    `meeting_version`, `extraction_version`, `extraction_engine`. The UI reports the counts it has.
11. A test against a real on-disk SQLite must assert every canonical table's row count is unchanged
    after extraction.

---

## 12. Consumer compatibility and meeting-scoped listing

| Consumer | Current behaviour | Required compatibility work |
|---|---|---|
| `map_proposal` (`proposals.rs:94-118`) | `SELECT *`, named columns | Read the new columns with defaults; no existing field changes; `source_kind` doc includes `meeting`. |
| `AtlasActionProposal` binding | ts-rs generated | Regenerate with `npm run gen:bindings`; never hand-edit. |
| `revalidateProposal` (`actionProposals.ts:190-249`) | Communication branch, then Mission default | Add the **meeting branch before** the Mission lookup; return `{ok:true, mission:null, target:null}`. |
| `approveAndApplyProposal` (`actionProposals.ts:265-385`) | Claim, execute, `wasApplied` | Add the meeting allowlist, pre/post revalidation, CAS checks, dispatch marker, atomic receipt, throw/crash handling (ADR-03). |
| `describeProposal` (`actionProposals.ts:419-424`) | Mission/communication labels | Add a meeting label map. |
| `ProjectIntelligencePanel` | Communication-only | Do **not** add meeting rows; the meeting review is separate. |
| `AtlasActivitySection` | Mission proposals by `commitmentId` | Meeting rows have `commitmentId=''`; they do not appear. Consistent. |
| `assistantSituation` (`assistantSituation.ts:291-294, 406-412`) | Communication-only | **Deliberate v1 choice:** meeting proposals stay out of the chat situation block. |
| `atlas_proposal_list` (`proposals.rs:232-290`) | `source_kind` filter; limit 1-200; no meeting filter | Add a `sourceMeetingId` filter (or a dedicated meeting-scoped query) so a project with >200 meeting proposals cannot silently truncate the review. If a **single meeting** exceeds the cap, page it or say it is truncated; never show a subset as the whole meeting. |
| `atlas_proposal_create` | Mission/communication | Refuse `meeting`; the meeting command is the only meeting writer. |
| `oneAssistant` / `toolInvariant` | Tool catalogue invariants | The new commands are **not** model tools; no catalogue entry. |
| Backup | Derived from `sqlite_master` | The tables already exist; add meeting-column and task-link assertions to the drill. |
| Hand-over | No decisions | Nothing to add in v1; task rows already appear. |

If any of these cannot remain compatible, stop and report: the "extend the existing table" decision
is conditional on them.

---

## 13. Acceptance criteria

1. **Meeting identity:** a proposal stores `source_meeting_id = meeting_minutes.id`; renaming the
   meeting does not break it; deleting it expires pending proposals at review/apply.
2. **Item text:** `itemText` is `topic + "\n" + content` after one documented normalisation; a fixture
   with all four item fields pins it.
3. **Anchor identity:** the same `itemText` + quote offset produces the same content anchor; a
   tokenless item before the first save is `needs_review` with no row; after the save it is admitted
   once as `id:`; a pending `no:` row is completed to `id:` only when the full promotion key matches;
   a second extraction creates zero new rows.
4. **Duplicate text:** two identical raw items without distinct tokens produce no task proposal and
   are `needs_review`; two identical items with distinct tokens produce two distinct anchors.
5. **Reorder:** position is never identity and is never stored. An item with `id:` or a unique `no:`
   resolves to the same item after a reorder; a tokenless item has no proposal row and is
   `needs_review`; a moved/edited item expires or supersedes per sections 6-8; there is no
   content-only relocation.
6. **Materialised ids:** a tokenless item produces no row; after the first save it is admitted once
   as `id:`; a pending `no:` row is completed to `id:` exactly once; identity, value and evidence are
   unchanged.
7. **Legacy:** a legacy array item is report-only until the meeting is saved once and re-extracted;
   extraction never writes the meeting.
8. **Quote/units:** a quote absent from the item is rejected; a quote occurring twice is
   `needs_review`; a quote > 500 scalar values is refused; an astral + Icelandic fixture passes;
   curly-quote differences do not drop a valid item.
9. **Concurrency:** two concurrent upserts for one anchor leave exactly one actionable row; the
   partial unique index refuses a second; no expire of an `approved` row; a promotion that collides
   with `UNIQUE(dedupe_key)` returns a deterministic `terminal`/`conflict`, never a raw SQL error.
10. **Terminal/occurrence:** `applied`/`denied` never create a new occurrence; `failed` retries only
    with its own id, `result_type=''` and no task link; a retry row is not retryable; `expired`
    re-raises only with its own id; a fabricated occurrence is refused; an empty occurrence beside a
    terminal row is terminal.
11. **Pending reconciliation:** edit, delete, re-add with a new id, reorder of a token-bearing item,
    meeting-date change and structured-field change each produce a truthful expiry/refresh; no
    stranded pending card; a tokenless item never has a card to strand.
12. **Evidence persistence:** `certainty` and per-field `field_evidence` survive a restart and are
    shown on the card; the apply revalidates them.
13. **No canonical writes:** extraction against a real SQLite leaves task/decision/risk/RFI/link/
    meeting counts unchanged.
14. **Schema:** the migration is additive and re-runnable; a real-copy drill passes; backup/restore
    preserves the columns, the link and the proposal chain.
15. **Compatibility:** Mission/communication tests pass unchanged; the meeting surface is separate;
    the chat situation remains communication-only.
16. **Meeting-scoped listing:** a project with >200 meeting proposals returns the complete set for
    the selected meeting; if a single meeting itself exceeds the cap, the UI pages or states the
    truncation. No silent partial review.

---

## 14. Owner decisions required

1. Confirm the anchor + token + value + occurrence identity (section 3.3), not an item-key-only key.
2. Confirm duplicate-text items without distinct tokens are refused for apply.
3. Confirm legacy arrays require a human save + re-extraction.
4. Confirm one actionable proposal per anchor, enforced by a partial unique index.
5. Confirm the additive columns, including `certainty`, `field_evidence`, `source_meeting_date`,
   `source_item_token`, `value_key`, `dispatch_started_at`, and `result_*`.
6. Confirm `actionBy`/`dateRequired` are evidence sources (B3-O10) or record the loss.
7. Confirm the next free schema version is used at implementation, not reserved now.
