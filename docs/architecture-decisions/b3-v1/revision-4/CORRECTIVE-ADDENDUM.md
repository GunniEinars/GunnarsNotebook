# B3 v1 Revision 4 — Targeted Contract Closure Addendum

> **STATUS: PROPOSED CONTRACT CORRECTION — AWAITING OWNER APPROVAL. NOT IMPLEMENTATION AUTHORISATION.**
>
> **Baseline verified:** `404f418f8ed1e599300df372f5ed923af403be94`, schema **42**.
>
> **Answers:** `docs/architecture-decisions/b3-v1/reviews/INDEPENDENT-B3-V1-REVISION-3-FINAL-VERIFICATION.md`
> (R-1...R-12, I-1...I-6, F-1...F-4, PR-1...PR-3, A-1...A-3).
>
> **Scope:** B3 v1 remains meeting-minutes → evidence-backed `create_task` proposals, one human
> approval per item, decisions report-only, no decision store, no tracker import, no Risk/RFI/
> `update_task` apply, no bulk approval, no autonomous apply. No B2 behaviour is changed.
>
> **This pass wrote documentation only.** No source, test, migration, database, build, installer,
> harness, provider call, Settings change, stage, commit or push was performed. Every behaviour
> below is **PROPOSED** until an authorised implementation proves it. This addendum does not edit
> Revision 3, revision 2 or either independent review; it supersedes only the clauses named in §0.2.

---

## 0. How this addendum is used

### 0.1 Status vocabulary

| Token | Meaning |
|---|---|
| **PROPOSED CONTRACT** | A rule the owner has not approved. It must not be implemented or cited as settled. |
| **SOURCE FACT** | Read directly in the baseline source named in the text. |
| **DESIGN-VERIFIABLE** | A contract rule that can be checked by inspection/fixtures without implementing B3. |
| **RUNTIME — NOT VERIFIED** | A claim that requires an implementation, an on-disk SQLite test, a built binary or a native harness. None was run. |

### 0.2 Clauses superseded by this addendum (everything else stands)

| Revision 3 clause | Superseded because |
|---|---|
| ADR-02 §1 item 3 and the identity paragraph; §3.2 (locator/token tiers); §3.4 (why the locator is not identity); §5.2-§5.3 (`ord:`/unique-text admission); §6.2 step 3 (`ord:` relocation) and step 5 (`ord:`/empty-token promotion); §6.3 (promotion); §7 occurrence token-transition and §7.2 (empty-token blocking wording); §8 (first-save tokenless row); §10 item 6 (four locator forms); §13 items 3, 5, 6 and 11 (tokenless/reorder/materialised-id acceptance) | Tokenless `ord:` items are no longer admitted. An actionable proposal requires a saved, durable `id:` or unique `no:` token; position is never stored and never resolved. A tokenless item is `needs_review` with no row. The locator is the same string as the token in v1, the only completion is `no:` -> `id:`, and a tokenless terminal row is never an occurrence parent (§1.1-§1.5). |
| ADR-02 §7.1 last row (“more than one blocking terminal row”), §7.2 | Replaced by the chain-tip occurrence rule and the applied/denied-only block (§1.5). |
| ADR-02 §10 items 14, 16 | Due-date evidence is presence + valid ISO + basis equality, not semantic equality; `source_meeting_date` becomes the resolution basis (§1.8-1.9). |
| ADR-02 §6.4 and §8 (`actionBy`/`dateRequired` row) | The supplied-field rule replaces the unqualified “any change expires” wording: only a source field actually used by the frozen proposal invalidates it; an unused `actionBy`/`dateRequired` change does not; a changed value is never promoted into frozen arguments (§1.4). The meeting-date row is limited to proposals that depend on that date for resolution (§1.9). |
| ADR-03 §4.1, §4.3 | Five-way binding is checked, never overwritten; one extra reviewed-project identity (§3). |
| ADR-03 §5.2, §6.1, §9.3, §9.7 | Transaction includes the lifecycle CAS; recovery uses a durable claim owner/lease and an outcome read (§2, §4). |
| ADR-03 §5.2, §9.9 and §13 item 6; Doc 07 INV-10; Doc 08 I14; Doc 05 §2 (`source_meeting_date`) | Same supplied-field rule and the same meeting-date basis rule; no proposal is invalidated by an unused source field. |
| ADR-03 §7, §8, §10 | Corrected apply algorithm, CAS table and command list (§4.6). |
| Doc 05 §1-§4 | `source_item_key` is the saved `id:`/unique `no:` token; `source_item_token` empty is not an admitted identity; the actionable partial index requires `source_item_token <> ''`; position is never stored. Additive `claim_owner`, `claim_token`, `claim_lease_until`; unique occurrence index (§1.2, §1.3, §4.4). |
| Doc 06 P-6/P-10 test gates; Doc 09 P-6 proof and G2 gate | The gates no longer assert a tokenless proposal or a title change on a tokenless item; they assert tokenless refusal, first-save admission as `id:`, one `no:` -> `id:` completion, and a title change on a `no:`-token row superseding rather than promoting. |
| Doc 06 §2-§3 and §4; Doc 09 §1-§2 and §4; Doc 10 §8/§10/§12; Doc 11 §11 row 22 | Corrected dependency DAG and classification: P-6 is the pre-C design gate; P-7 remains documented as a separate residual workstream and is not a B3 v1 gate; P-12 added to P-9/P-10/P-11; P-17 is provenance only; the critical path does not include P-7 (§6). |
| Doc 07 INV-05, INV-07, INV-09, INV-11 and §6 proof obligation | Saved-token identity; no `ord:` locator; no content-only relocation; a tokenless item is always refused and has no pending row. |
| Doc 08 A30, I5, I6, I11 | Reorder is identity-neutral for a token-bearing row; a tokenless item has no proposal; first-save completion is scoped to a `no:` row. |
| Doc 10 I-4, RP-3, N3-07 and the dropped-ordinal row | Position is never identity; the actionable index requires a token; `no:` -> `id:` is the one completion. |
| Doc 12 §A3.4 (and §A3.5 context) | The locator is the saved token; `ord:` and `legacy:` are never actionable identities; a tokenless item has no proposal row. The owner checklist cannot be read as allowing one. |
| README §3, §5 | One column name `source_extraction_engine`; `source_item_token` named in the metadata list. |
| README §1 and the §3 prerequisites row | C gate corrected: **C requires P-3 and P-6**; P-6 is the pre-C design artifact; **P-7 is a separate residual reliability workstream, not a C gate and not a required B3 v1 dependency**; V-10 containment (P-1) remains an activation requirement (§6.1). |
| Doc 12 §C2 (C1/C3 unchanged) | Same C-gate correction; the independent implementation acceptance requirements M-1...M-8 are recorded verbatim in C5 and are not a design change (§6.5). |

**The Revision 4 saved-identity rule is authoritative for B3 v1.** A persisted, actionable meeting
proposal requires a durable, uniquely validated item identifier: `id:`, or a unique `no:` under the
actual meeting persistence contract. **This holds regardless of whether an older document mentions
`ord:` as a transient locator.** An `ord:` or `legacy:` value is display/discovery only; it is never
stored as `source_item_key`, never resolved at apply and never makes an item actionable. A tokenless
item remains `needs_review` (or is refused) until a reliable saved identity exists, and no durable
actionable proposal row is written for it. A `coerceItem`-generated random id is not stable source
identity (M-6). The revision record and the owner checklist are read with this rule; neither can be
read as allowing a tokenless actionable proposal.

### 0.3 What is deliberately not changed

The fixed scope, the one executor, `createSystemAuthority`, the one-shot authority, the one
`atlas_action_proposals` store, the one `tasks` table, the existing `task_create` command and
mapper, `task_update`, the existing task consumers, the register precedents, the lifecycle
vocabulary in `projectLifecycle.ts`, and every B2 authorisation/isolation rule.

**“One meeting→task path” remains conditional on P-3.** Nothing in this addendum implements or
claims it.

---

## 1. C1 — Corrected identity and evidence rules

### 1.1 The adopted reduction: no tokenless actionable proposal

Revision 3 admitted a tokenless unique-text item with an `ord:<n>` locator and relocated it by
content. The independent review proved that the first save plus a reorder strands that row
(R-3/I-1). The smallest truthful correction is to **remove tokenless admission from v1**:

> **RULE ID-1. An applicable meeting proposal requires a stable, persisted token.**
> A raw item is admitted only when it has a non-empty persisted `id`, or a non-empty `itemNo` that
> is unique among the meeting's raw items. An item with neither is `needs_review`
> (“save the minutes once so the item has a stable identifier, then extract again”). No durable
> proposal row is written for it.

A raw `id` that is not unique inside the meeting (two items carrying the same id) is not a usable
token; both items are `needs_review` (“the minutes contain duplicate item identifiers”). A
duplicated `itemNo` is likewise not a usable token when the items have no id. The safe outcome is
refusal, never a merged proposal.

This follows the fixed scope (“persist stable tokens before allowing durable actionable proposals
where possible”; “where a legacy source lacks reliable identity, refuse or require explicit human
reconciliation”). It is a capability reduction inside B3 v1, not a scope change: a saved meeting
still produces task proposals. The one-click human action is the normal minutes save.

**Before / after**

| Scenario | Revision 3 result | Revision 4 result |
|---|---|---|
| Item has no id, no itemNo, unique text at position 3 | Actionable `ord:3`, token `""`; a save that inserts an item above it makes `ord:3` point at a different item → `conflict`, stranded card | `needs_review`; no row; “save once”; after the save the item has an id and is admitted |
| Item has a unique itemNo, no id | Actionable `no:5`; after save, token promoted to `id:i-…` | Same, with exactly one permitted promotion `no:→id:` (§1.4) |
| Item has a persisted id | Actionable `id:i-…` | Same |
| Duplicate text, one tokenless | Both `needs_review` | Tokenless one `needs_review`; the token-bearing one may be admitted if they are distinct items |

### 1.2 Stable token, locator and keys

The stable token is chosen from identity-bearing data, never from position:

```text
STABLE TOKEN (source_item_token) = "id:" + rawItem.id          when the raw item has a non-empty id
                                  "no:" + normaliseItemNo(rawItem.itemNo)
                                                               when there is no id and the itemNo
                                                               is non-empty and unique in the meeting
                                  —                            otherwise: item is NOT admitted

LOCATOR (source_item_key) = the same string as the stable token in v1.
                            Position (`ord:`) is never stored and never resolved.
```

`normaliseItemNo` is the same seven-step `normaliseItemText` applied to the trimmed `itemNo`; a
blank result is not a token and the item is not admitted by the `no:` rule.

The token and locator are stored in separate columns for audit and future use, but in v1 they are
computed by one rule and are equal. The claim that “the ordinal is a locator, not identity” is
replaced by the stronger v1 rule: **position is not used at all.**

```text
identityField = "create"                       (v1 create_task)
contentAnchor = "meeting|" + enc(meetingId)
              + "|" + sourceItemTextHash
              + "|" + quoteOffset
              + "|" + enc(toolName)
              + "|" + enc(identityField)
supersedeKey  = contentAnchor + "|" + enc(sourceItemToken)
valueKey      = normaliseItemText(title)       (v1 create_task)
dedupeKey     = supersedeKey + "|" + enc(valueKey) + "|" + enc(occurrenceId)
promotionKey  = contentAnchor + "|" + enc(valueKey) + "|" + enc(occurrenceId)
```

- `sourceItemToken` is non-empty for every stored meeting proposal (Rust refuses an empty one).
- `occurrenceId` is `''`, a failed proposal id, or an expired proposal id (§1.5).
- All keys are constructed in Rust from the canonical item; the caller cannot supply them.
- The caller-facing field stays `extractionEngine`; the stored column is **`source_extraction_engine`**
  everywhere (README, doc 05, Rust struct). `source_item_token` is named in the README metadata list.

### 1.3 Database-enforced uniqueness (exact predicates)

```sql
-- Existing, unchanged: one row per exact identity/value/occurrence.
-- (Already present as CREATE UNIQUE INDEX idx_proposal_dedupe.)

-- One ACTIONABLE row per (meeting, content anchor, stable token).
-- A tokenless row is not a valid actionable identity and is excluded.
CREATE UNIQUE INDEX idx_proposal_meeting_actionable
  ON atlas_action_proposals(source_meeting_id, supersede_key)
  WHERE source_meeting_id <> ''
    AND source_item_token <> ''
    AND status IN ('pending', 'approved');

-- One child per parent in the retry/re-raise chain. This is the DB guarantee
-- that an expired/failed row can be cited at most once, while allowing an
-- unbounded E1 -> E2 -> E3 chain.
CREATE UNIQUE INDEX idx_proposal_occurrence
  ON atlas_action_proposals(occurrence_id)
  WHERE occurrence_id <> '';

-- One task per proposal, immutable through task_update.
CREATE UNIQUE INDEX idx_task_proposal_link
  ON tasks(created_by_proposal_id)
  WHERE created_by_proposal_id <> '';
```

| Guarantee | Enforced by |
|---|---|
| No two actionable rows for one source item | `idx_proposal_meeting_actionable` |
| No exact repeat of the same value/occurrence | `idx_proposal_dedupe` |
| A failed/expired row is cited by at most one child | `idx_proposal_occurrence` |
| One task per proposal | `idx_task_proposal_link` |
| Parent must be terminal, same content/value, correct type | Rust validation in the upsert (not expressible as a simple unique index without a second table; stated, not hidden) |
| Tokenless actionable row cannot be created | Rust validation; the index excludes it so it cannot masquerade as a valid actionable identity |

The bundled SQLite accepts `IN` in a partial-index predicate; if the implementation finds otherwise,
it uses `(status = 'pending' OR status = 'approved')` and records the substitution. This is a
one-line implementation check, not an open design question.

### 1.4 Pending reconciliation and the only promotion

`reconcileMeetingProposals(meetingId)` runs before the review renders and after an extraction
upsert. It is bounded, proposal-only, idempotent, and never writes a canonical row.

For each `pending` meeting proposal:

1. Read the meeting and project fresh. Missing meeting → `expired` “the source meeting no longer
   exists”. Project moved → `expired` “the meeting now belongs to a different project”. Lifecycle
   no longer `canCreateProposal` → `expired` with the lifecycle reason.
2. If a `dueDate` is supplied and `source_meeting_date` is non-empty and differs from the fresh
   meeting day (including the fresh day being empty) → `expired` “the meeting date changed after
   extraction; re-extract”.
3. Resolve the stored token against the raw blob:
   - `id:<id>`: exactly one raw item with that id; otherwise `expired`.
   - `no:<itemNo>`: exactly one raw item with that normalised itemNo; otherwise `expired`.
   - **No position fallback. No content-only relocation.**
4. Require the item's `itemTextHash` to equal `source_item_text_hash`; the canonical quote to occur
   exactly once at `source_quote_offset`; every supplied `field_evidence` to resolve uniquely in its
   named source and still match the frozen value. Any mismatch → `expired` with the specific reason.
   **Only supplied fields are checked:** a proposal with no assignee/dueDate is not expired because
   an unused `actionBy`/`dateRequired` changed. **No changed field may be silently promoted into
   already-approved frozen arguments:** a changed supplied value expires or takes the supersede
   path; the frozen args are never rewritten.
5. **Promotion is only `no:<itemNo>` → `id:<id>`:** the same raw item now has a persisted id, the
   `no:` token still resolves to that item, and hash/quote/value/occurrence all match. Update the
   token, locator, audit ref and `source_meeting_updated_at`; recompute `supersedeKey` and
   `dedupeKey` in the same transaction. Return `refreshed`.
6. **Any other token change is not a promotion.** If the stored locator resolves to a live item whose
   content matches but the token changed in a way other than `no:→id:`, `expired` “the item
   identifier changed; re-extract”. If the stored locator resolves to a different live item, or
   does not resolve, `expired`. A changed value is never promoted; it takes the supersede path.
7. Otherwise leave the row pending.

**Before / after (I-6)**

| Scenario | Revision 3 | Revision 4 |
|---|---|---|
| Item has id `i-abc` and itemNo `5`; user edits itemNo to `6` | `no:5` → `no:6`; rule unstated | Token is `id:i-abc` (id outranks itemNo), unchanged; locator `id:i-abc`; no promotion needed |
| Item has a unique itemNo `5`, no id; first save gives it id `i-abc` | `no:5` → `id:i-abc`, allowed | Same one-way promotion |
| Item has id `i-abc`; id is removed by a hand-edited blob | Unclear | `expired` “the item identifier changed”; re-extract |
| Item text edited while pending | `expired` | `expired` “the meeting item changed” |

### 1.5 Terminal rows, occurrence chains and the blocking rule

Status vocabulary is unchanged: **`pending | approved | applied | denied | failed | expired`**.
`superseded` and `needs_review` are outcomes, not statuses.

**Occurrence rules (replaces ADR-02 §7.1 last row and §7.2):**

| Parent terminal row | May a new proposal cite it? | Additional condition |
|---|---|---|
| `applied` | **No** | — (the action exists; a new proposal must not duplicate it) |
| `denied` | **No** | — (a human declined this source item) |
| `failed`, `result_type=''`, no task link, `occurrence_id=''` (an original) | **Yes, once** | It is the **tip** (no child cites it); the new row is the one manual retry |
| `failed`, `occurrence_id<>''` (a retry) | **No** | A retry row is not retryable |
| `failed`, `result_type='unconfirmed'` or `'existing'`, or any link | **No** | Not a proven no-write |
| `expired` | **Yes** | It is the **tip** (no child cites it); the cause is fixed; unbounded chain E1→E2→E3 |

- **Tip rule:** a row is a valid occurrence parent only when no other row has
  `occurrence_id = parent.id`. The unique occurrence index makes this structural. Citing an older
  expired row is refused with “this expired proposal was already re-raised; cite the latest one”.
- **Same content identity:** the parent must have the same `source_meeting_id`,
  `source_item_text_hash`, `source_quote_offset`, `tool_name` and `value_key` as the incoming
  proposal. A changed value is a new proposal, not a re-raise of the old one.
- **Same item proof:** the parent's stored token must equal the incoming token, **or** the parent's
  token is `no:` and the incoming `id:` is the id of the same content-matching item (the one
  permitted completion). If the parent's token still resolves to a different live item, refuse.
- **Blocking is only `applied`/`denied`.** `failed` and `expired` do not block a new proposal whose
  `dedupeKey` differs; the dedupe index and the actionable index already prevent duplicates. This
  is why multiple expired rows cannot block a legitimate re-raise.
- **Applied/denied block scope:** a terminal `applied`/`denied` row blocks a new actionable proposal
  when (a) the incoming token equals the terminal token, or (b) the terminal token no longer
  resolves to a live raw item (deleted/re-added item: block regardless of the incoming content, the
  safe direction the review endorsed). A terminal token that still resolves to a **different** live
  item does not block a distinct incoming token; two duplicate-text items with distinct live tokens
  remain two items. This is deliberately conservative: a re-add after deletion cannot silently
  create a second task for an already-applied action.
- **History:** terminal rows are never edited in place, never deleted, and never resurrected. The
  chain is walked by `occurrence_id`; every row keeps its frozen args, evidence, certainty and
  reason.

**Disposition table (replaces ADR-02 §7.1):**

| Situation | Result | Effect |
|---|---|---|
| No row with this `dedupeKey`; no applied/denied block | `created` | Checked INSERT (not `INSERT OR IGNORE`) |
| Same `dedupeKey`, `pending` | `existing` | Refresh the locator if the `no:→id:` promotion applies; no new row |
| Same `dedupeKey`, `approved` | `in_flight` | No new row; “already being applied” |
| Same `dedupeKey`, `applied`/`denied` | `terminal` | No new row |
| Same `dedupeKey`, `failed`/`expired`, no occurrence | `terminal` | No new row; “cite the latest attempt id to re-raise/retry” |
| Same content anchor+token, different `valueKey`, old `pending` | `superseded` | Expire old (CAS `pending`), insert new |
| Same content anchor+token, different `valueKey`, old `approved` | `conflict` | No expiry, no insert |
| Same content anchor+token, different `valueKey`, old `applied`/`denied` | `terminal` | No insert; the item is already decided |
| Same content anchor+token, different `valueKey`, old `failed`/`expired` | `created` | New value; old is history; no occurrence needed |
| Occurs with a valid tip parent | `created` (retry/re-raise) | New row, new `dedupeKey` because occurrence differs |
| Occurs with a non-tip, wrong-anchor or wrong-type parent | `refused` | No insert; deterministic reason |
| Two different terminal parents would both be valid | `conflict` | No insert; “needs human reconciliation” |

**Before / after (R-6, E1→E2→E3):**

| Step | Revision 3 | Revision 4 |
|---|---|---|
| E1 expired (cause fixed) | E2 cites E1 → created | E2 cites E1 → created (E1 has no child) |
| E2 expires | E3 cites E2: E1 is “other occurrence → terminal”, E2 is “own id → created” → **conflict** | E3 cites E2 → created (E2 is the tip; E1 is history) |
| E3 expires | Blocked forever | E4 cites E3 → created |
| A caller cites E1 again | Unclear | Refused: “E1 was already re-raised; cite E3” |

### 1.6 Pending rows are not actionability

A stored `pending` row may survive a source change or a meeting deletion as **history**. It is
never authority:

- the review surface **must** run `reconcileMeetingProposals` before rendering; a stale row is never
  shown as approvable;
- a `pending` row that survives because no review loaded is inert;
- the apply's pre-claim revalidation expires it, and the transaction re-reads the source under
  `BEGIN IMMEDIATE`;
- a deleted meeting leaves the row stored but no path can apply it; the transaction refuses.

The upsert also expires a stale `pending` row for the same meeting+token whose content anchor no
longer matches the current item, before inserting the new row. This is reconciliation at write
time, not a second source of truth.

**Before / after:** after a meeting item is edited while its proposal is pending, Revision 3 relied
on a later review load; Revision 4 (a) expires at the next upsert, (b) expires at review load, and
(c) refuses in the transaction. None of these can turn a stale row into a task.

### 1.7 Date resolution: detect, do not pick the first

`resolveCommunicationDate` remains the first-match resolver for existing communication callers. B3
adds **one** function in the same module, with the same patterns and reference day:

```text
resolveCommunicationDateCandidates(text, referenceMs) -> {
  candidates: [{ iso, precision: 'day', matched, offset }],
  ambiguous: boolean,          // >1 distinct ISO day, or two different phrases
  range: { from, to } | null,  // an explicit range, not a single due date
  monthOnly: boolean           // all candidates are month/week precision
}
```

Rules for a meeting due date:

| Situation | Result |
|---|---|
| 0 day-precision candidates | Omit the due date; the extraction summary says it could not be resolved |
| Exactly 1 distinct ISO day from any number of phrases saying the same day | Use it |
| 2+ distinct ISO days (“Monday or Friday”; “12.03.2026 and 19.03.2026”) | `needs_review`; no proposal; show both days |
| An explicit range (“12.–16. mars”, “12 to 16 March”) | `needs_review`; a range is not one due date |
| Only month/week precision (“í byrjun október”, “next week”) | Omit the due date; it is not a single day |
| Two sources (`dateRequired` and `itemText`) yield different days | `needs_review` (unchanged rule) |
| `dateRequired` is an ISO day | Use it directly; no reference day is used |

`resolveCommunicationDate` is defined as the first candidate of the same scan, so existing
communication behaviour is unchanged; a regression fixture pins that projection. There is one date
owner, not a second parser.

**Before / after (I-3/R-9):** “næsta föstudag eða mánudag” previously returned Friday and the card
offered a single due date. Revision 4 returns two candidates and the item is `needs_review` with
both dates. “12.03.2026” still returns one day.

### 1.8 One field-evidence contract

| Field | Evidence | Rust validation | Not claimed |
|---|---|---|---|
| `title` | The action quote in `itemText`; title is model-authored prose the human approves | Quote present exactly once; title non-empty, ≤300 chars | Semantic entailment between title and quote |
| `description` | Prose; no separate evidence | None beyond the action quote | That the description is entailed |
| `assignee` | `field_evidence.assignee {source, quote, offset}`; source `actionBy` or `item` | Quote present exactly once in the named normalised source; offset matches; normalised value equals the frozen `assignee` | Contact resolution; splitting multiple owners |
| `dueDate` | `field_evidence.dueDate {source, quote, offset, basis}`; source `dateRequired` or `item` | Quote present exactly once; offset matches; frozen value is a valid `YYYY-MM-DD`; if `basis='meeting_date'`, the stored `source_meeting_date` equals the fresh meeting day | That Rust re-runs the parser and proves the phrase means the ISO day |

**The corrected due-date rule (I-4):** Rust does **not** compare a natural-language phrase to an ISO
day. It verifies presence, uniqueness, offset, ISO validity and the resolution basis. The app’s
resolver is the one date owner and the card shows both the phrase and the day; a compromised
renderer that fabricates a different ISO day is outside the B3 threat model and could already call
commands directly. This is stated, not hidden.

### 1.9 The resolution basis (R-10)

`source_meeting_date` changes meaning from “the meeting date observed at extraction” to **the day
the app used to resolve a relative due-date phrase**:

- `basis='meeting_date'`: `source_meeting_date` is the meeting day used; the upsert requires it to
  equal the fresh meeting row’s day; a mismatch refuses (`meeting_date_changed`) and stores nothing;
- `basis='absolute'` (an ISO `dateRequired` or an absolute phrase): `source_meeting_date=''`; a
  later meeting-date edit does not expire the due date;
- no due date: `source_meeting_date=''`.

The Rust meeting-day helper mirrors `minutesDay` exactly: `meeting_date` column first, then the raw
blob’s `date`, then `meetingDate`; a TS/Rust parity fixture pins it. The upsert never overwrites the
caller’s basis with the fresh value; it **compares** them.

**Before / after:** extraction read the meeting on 12 March and resolved “næsta föstudag” to 20
March. The meeting date is edited to 19 March before the upsert. Revision 3 stored 20 March with a
fresh “19 March” snapshot, making the apply’s check useless. Revision 4 passes basis `12 March`,
the fresh row says `19 March`, the upsert refuses, and no proposal is stored.

### 1.10 Identity/evidence invariants (testable)

| ID | Invariant |
|---|---|
| **INV-R1** | Every applicable meeting proposal has a non-empty stable token (`id:` or unique `no:`); tokenless items are `needs_review` and have no row. |
| **INV-R2** | Position is never identity and never a fallback. |
| **INV-R3** | The only promotion is `no:→id:` on the same content item; every other token change expires. |
| **INV-R4** | A pending row is not actionability; reconciliation and the transaction re-derive it. |
| **INV-R5** | `applied`/`denied` block new proposals for the same token, or when that token no longer resolves; `failed`/`expired` do not block a distinct dedupe key. |
| **INV-R6** | A retry/re-raise cites the **tip** parent; one child per parent; the expired chain is unbounded; the failed retry chain is bounded at one per original. |
| **INV-R7** | A changed value never promotes; it supersedes or becomes a new proposal. |
| **INV-R8** | Two distinct live tokens are never merged, even for identical text. |
| **INV-R9** | A due date is unresolved when more than one day is possible, or when only a range/month/week is present. |
| **INV-R10** | Due-date evidence is presence + offset + valid ISO + basis equality, not semantic equality. |
| **INV-R11** | A relative date’s basis must equal the fresh meeting day at storage time. |
| **INV-R12** | Terminal rows are immutable, auditable and never deleted. |

---

## 2. C2 — The transaction boundary

### 2.1 The authoritative transaction (inside `task_create`’s proposal branch)

The apply still calls the one `toolExecutor`; the handler passes the trusted proposal id and claim
token to the existing `task:create` command. The command runs **one** `BEGIN IMMEDIATE` on the held
connection. Every database-dependent validation and write below is inside it.

```text
BEGIN IMMEDIATE
  1. PROPOSAL + CLAIM
     SELECT ... FROM atlas_action_proposals WHERE id = :proposalId;
     require source_kind='meeting', tool_name='create_task', action_type='create_task',
             project_id <> '', source_item_token <> ''

     -- Idempotency: the link is checked before the status/claim requirement.
     SELECT id, project_id, title FROM tasks WHERE created_by_proposal_id = :proposalId;
     if link exists:
        status='applied'  -> COMMIT; return {status:'already_applied', task: linked row}
        status='approved' -> UPDATE proposal to applied with the receipt from the linked row
                             (CAS approved -> applied); COMMIT; return the linked row
        otherwise         -> ROLLBACK; return {status:'conflict'}

     require status='approved', claim_token = :claimToken, claim_lease_until >= :now

  2. PROJECT BINDING (the identities in §3)
     require taskData.projectId = proposal.project_id
     SELECT project_id FROM meeting_minutes WHERE id = :meetingId;
     require meeting.project_id = proposal.project_id

  3. MEETING + SOURCE FRESHNESS
     resolve the raw item by the stored token (id: or unique no:); no ord:
     require itemTextHash, canonical quote at source_quote_offset,
             field_evidence (assignee value, dueDate phrase/offset/ISO/basis),
             and source_meeting_date = fresh meeting day when basis='meeting_date'
     stale -> UPDATE proposal SET status='expired', failure_reason=...
               WHERE id=:proposalId AND status='approved' AND claim_token=:claimToken
             require rows=1; COMMIT; return {status:'stale'}
     missing meeting/moved project -> same expiry; COMMIT

  4. CURRENT LIFECYCLE AGAINST THE DATABASE
     SELECT lifecycle, status, lifecycle_changed_at FROM projects WHERE id=:projectId;
     require lifecycle = :expectedLifecycle
         AND status = :expectedStatus
         AND lifecycle_changed_at IS :expectedLifecycleChangedAt
         AND :authorityCanApplyMutation = 1
     refused -> expire with the lifecycle reason (CAS above); COMMIT

  5. INSERT THE CANONICAL TASK
     compare title/description/assignee/dueDate-day to the frozen args; exclude the internal
     proposalId/claimToken fields from the comparison
     INSERT the same columns/defaults as task_create, plus created_by_proposal_id

  6. THE IMMUTABLE LINK IS THAT COLUMN
     (no second write; the link is in the task row)

  7. PROPOSAL RECEIPT (same CAS as the status transition)
     UPDATE atlas_action_proposals
        SET status='applied', applied_at=:now, target_type='task', target_id=:taskId,
            result_type='task', result_id=:taskId, result_summary=:readBackTitle
      WHERE id=:proposalId AND status='approved' AND claim_token=:claimToken
     require rows=1; if 0 -> ROLLBACK; return {status:'conflict'}
COMMIT
return the task
```

- **Idempotency:** if the link exists and the proposal is `applied`, return the linked task
  (`already_applied`, no insert). If the link exists and the status is `approved` (only possible
  from a non-atomic/legacy path), reconcile to `applied` with the receipt and commit; do not
  re-execute. If the link exists with any other status, `conflict`.
- **Every step 1-7 uses the held `&Connection`.** Never call `database::execute` inside the
  transaction: it takes the same global mutex and deadlocks (the communications lesson). The
  callback returns `Err`, never panics, so the explicit `ROLLBACK` runs.
- **The existing `task_create` INSERT and sort-order lookup are extracted into helpers taking
  `&Connection`.** The non-proposal path uses the same helpers with the current behaviour; no
  second insert implementation.
- **The command still returns the existing `Task` on success and `Err` otherwise.** The internal
  branch returns a status for logging; the apply never trusts the `Err` text, it reads the outcome.
  No existing `task:create` caller is affected. There is no new task-creation API.

### 2.2 Why a concurrent freeze/close cannot bypass the invariant

- **In-process:** every Rust command reads the database through the one global
  `Mutex<Option<Connection>>` (`database::get_connection`). `with_transaction` holds that guard for
  the whole closure. `project_lifecycle_set`, `update_project`, a project close and
  `meeting_minutes_update` all need the same guard; they cannot interleave.
- **Across processes/connections:** `BEGIN IMMEDIATE` takes SQLite’s RESERVED lock. A competing
  writer blocks until COMMIT/ROLLBACK. A read may proceed but cannot change the row.
- **Ordering:** a freeze that commits before `BEGIN` is visible to step 4 and refused. A freeze that
  arrives after `BEGIN` waits and applies **after** the task committed, i.e. after a write that was
  authorised while the project was active. That is a legitimate serialisation, not a bypass.
- **The CAS is the guarantee.** The renderer’s fresh `projectAuthority` read is a pre-dispatch
  check and is **not** claimed to be transaction protection. The transaction compares the
  authoritative row to the exact lifecycle/status/`lifecycle_changed_at` snapshot the renderer
  authorised, and refuses if any changed. The lifecycle vocabulary remains in
  `projectLifecycle.ts`; Rust performs equality, not a second policy.
- `project_lifecycle_set` is idempotent and stamps `lifecycle_changed_at` only on an actual change,
  so the snapshot is meaningful. A freeze→unfreeze between the snapshot and the transaction changes
  the stamp and is refused conservatively.

### 2.3 What remains outside the transaction, and why that is acceptable

| Check | Where | Status |
|---|---|---|
| Sandbox, cancellation, authority, allowlist, field whitelist | Renderer, before claim/dispatch | Earlier, non-atomic checks; preserved and still effective |
| `projectAuthority` pre-claim and post-claim | Renderer fresh reads | Earlier checks; the transaction CAS is the final one |
| Human approval | The proposal card | Unchanged |
| Source item identity, meeting project, date basis, lifecycle, insert, link, receipt | **Inside the transaction** | The authoritative boundary |

No TypeScript-only preflight is described as transaction-level protection.

### 2.4 Failure statuses returned by the transaction

| Status | Meaning | Proposal state | Task |
|---|---|---|---|
| `applied` | Commit succeeded | `applied` + receipt + link | Exists |
| `already_applied` | Link already existed | `applied` (or reconciled) | Existing, returned |
| `stale` | Item/quote/field/date basis changed | `expired` (same transaction) | None |
| `lifecycle_refused` | Freeze/close/terminal status/unknown | `expired` (same transaction) | None |
| `meeting_stale` | Meeting missing, moved project | `expired` (same transaction) | None |
| `field_mismatch` | Executed args ≠ frozen args | Unchanged (`approved`); rolled back | None |
| `conflict` | Applied CAS 0 rows | Re-read; report actual | None |

`field_mismatch` is a proof-of-no-write: the transaction rolled back. The apply then marks the row
`failed` with `result_type=''` and a refusal sentence, or reports `conflict` if the row changed.
It never emits a success line.

---

## 3. C3 — Project binding

### 3.1 The strict equality set

Every equality below must hold, or the operation refuses. **No value is overwritten to make a
mismatch disappear.**

| # | Identity | Source | When checked |
|---|---|---|---|
| **P1** | Persisted reviewed project | `proposal.project_id` | Durable; before claim and in the transaction |
| **P2** | Source meeting project | `meeting_minutes.project_id` fresh read | In the transaction |
| **P3** | Frozen `create_task` argument | `tool_args.projectId`, if present | Before claim; in the transaction |
| **P4** | Live reviewed project | `context.reviewProjectId` set by the meeting review surface | Before claim (required for a meeting apply) |
| **P5** | Live execution project | `context.projectId` passed to `toolExecutor` | Executor and handler |
| **P6** | Resolved task project | `taskData.projectId` after `resolveTargetProject` | Handler and transaction |
| **P7** | Written row | `tasks.project_id` | The INSERT; read back for display |

`P1 = P2 = P3 = P4 = P5 = P6 = P7` for every apply. The upsert **injects P1 into the frozen
`tool_args.projectId` and refuses a caller-supplied `projectId`**, so P3 is normally present; the
apply still checks it rather than trusting that. P3 is checked if present and injected only if
absent:

```ts
if (frozenArgs.projectId !== undefined && frozenArgs.projectId !== proposal.projectId) {
  return refuseOrExpireBinding();           // never spread-overwrite
}
const effectiveArgs = frozenArgs.projectId === undefined
  ? { ...frozenArgs, projectId: proposal.projectId }   // injection, not replacement
  : frozenArgs;
```

### 3.2 Mismatch classes and receipts

| Mismatch | Class | Action | Receipt |
|---|---|---|---|
| `tool_args.projectId` present and ≠ P1 | Durable inconsistency; can never apply | Pre-claim: `expire` with “the approved action names a different project” | `status='expired'`, reason; zero canonical writes |
| P1 ≠ P2 (meeting moved) | Durable inconsistency | Transaction expiry | `status='expired'`, reason; zero writes |
| P4 (live reviewed project) ≠ P1 | Transient UI/context mismatch | Refuse **before claim**; leave `pending` | “This proposal belongs to another project. Nothing was changed.” No expiry, so a correct surface can still apply |
| P5 (`context.projectId`) ≠ P1 | Transient/authority mismatch | Executor/handler refuses before the transaction | `notApplied`; zero writes |
| P6 (resolved task project) ≠ P1 | Executor/handler bug/authority mismatch | Refuse before `task:create` | `notApplied`; zero writes |
| P7 (written row) ≠ P1 | Impossible if the transaction is correct | Transaction refuses/rolls back | `conflict`; no task |

**Never overwrite a mismatched frozen project “to make it valid”.** The old spread
`{ ...frozenArgs, projectId: proposal.projectId }` is removed.

**Failure receipt:** a durable inconsistency is expired with a reason and a `failed_at` timestamp;
a transient context mismatch returns a non-applied refusal and preserves the proposal. Both end
with the `wasApplied()` contract sentence `Nothing was changed.` where the result is shown to the
user. Neither writes any task.

---

## 4. C4 — Executor failure and recovery

### 4.1 The actual source contract (PROVEN at the baseline)

```text
approveAndApplyProposal
  -> revalidateProposal                       actionProposals.ts:190-249
  -> ipc.atlasProposal.claim                   :279 (boolean; false -> "already approved")
  -> toolExecutor.execute                      :294-320
       -> create_task handler                  toolExecutor.ts:5107-5245
            -> tauriAdapter.invoke('task:create', taskData)
                 adapter wraps `_create` as { data: taskData }   tauriAdapter.ts:486-487
            -> Rust task_create(data) -> Result<Task, String>   entities.rs:728-865
            -> success: { content: `Task "..." created`, metadata: { createdId } }
                                                                 toolExecutor.ts:5239-5244
            -> null:    'Error: Failed to create task.'          :5225
       -> ANY throw/rejected invoke:
            { content: 'Failed to <tool>: ...',
              metadata: { notApplied: true, isError: true } }    :13801-13804
  -> wasApplied(content, metadata)             toolOutcome.ts:44-59
  -> markApplied / markFailed (booleans ignored)
  -> catch: returns failed, no classifyAfterThrow   actionProposals.ts:381-384
```

**Conclusion (PROVEN):** a `task:create` that committed and then threw, or whose IPC response was
lost, reaches the executor catch-all as `notApplied`, not as a throw to the apply. The apply cannot
distinguish “committed then lost” from “refused” using the executor result alone. `classifyAfterThrow`
as written is unreachable for that case. This is R-1/F-1.

### 4.2 The outcome read (the authoritative recovery primitive)

Recovery never uses a title, mutable metadata, UI state or the executor’s prose. It uses one
read-only command:

```text
atlas_meeting_proposal_outcome(proposalId) -> {
  status, result_type, result_id, result_summary,
  claim_owner, claim_token, claim_lease_until, dispatch_started_at,
  linked_task_id, linked_task_project_id, linked_task_title
}
```

One `SELECT` joins `atlas_action_proposals` to `tasks` on
`tasks.created_by_proposal_id = atlas_action_proposals.id`. The link is the proof; the task fields
are display only. This is a read, not a model tool, and not a second executor.

### 4.3 The classification algorithm (replaces ADR-03 §7 steps 10-11 and §9)

After `toolExecutor.execute` returns (or the apply's own dispatch throws), the meeting branch does:

```text
outcome = atlas_meeting_proposal_outcome(proposalId)

if outcome cannot be read:
    return UNKNOWN
    # no mark, no retry, no "Nothing was changed"

if outcome.linked_task_id != '':
    if outcome.status == 'applied':
        return APPLIED(linked task)          # even if the executor said failure
    if outcome.status == 'approved':
        CAS approved -> applied with receipt from the linked row
        if CAS succeeds: return APPLIED
        re-read; return APPLIED if applied, else UNKNOWN
    return CONFLICT(actual status)           # a link with denied/expired is a data fault

if outcome.status == 'expired':
    return EXPIRED(reason)
if outcome.status == 'denied':
    return DENIED
if outcome.status == 'applied' (without a link):
    return UNKNOWN/CONFLICT                  # never success without the link

# status == 'approved', no link
# 4.3a — a PRE-HANDLER lifecycle refusal is an expiry, not a failed attempt.
# The executor's lifecycle gate carries an outcomeCode for an actual state
# (frozen/closed/finished/unknown). A failed project READ is different: it is
# UNKNOWN, because the database state could not be established.
if executorResult.metadata.outcomeCode is a lifecycle STATE code:
    CAS approved -> expired with the lifecycle reason
    return EXPIRED(reason)
if executorResult.metadata.outcomeCode == 'PROJECT_UNREADABLE':
    return UNKNOWN                            # no mark, no retry

# A duplicate-title refusal is a proven no-write with a named existing row.
# It is not a success and not a generic failure.
if executorResult.metadata.skipped === true && executorResult.metadata.existingId:
    CAS approved -> failed with result_type='existing', result_id=existingId,
        result_summary=<existing title>
    return FAILED("not created - already represented by task X")

# The transaction either did not start or rolled back. The reason distinguishes a
# pre-handler refusal from a rolled-back transaction for the message only; both are
# proven no-write and both CAS failed/result_type=''.
CAS approved -> failed, result_type=''
return FAILED("the transaction did not commit; no task exists")
```

**Why `approved + no link` is a proof of no-write after `execute` returns:** the command is one
atomic transaction; it either committed (link + applied) or rolled back. If the invoke response was
lost while the command was still running, the CAS/re-read ordering is still safe: a live transaction
holds the write lock, so the CAS waits and then re-evaluates the status. If it committed, the status
is `applied` and the CAS affects 0 rows; the apply re-reads and reports applied. If it rolls back,
the CAS marks failed and no task exists. If the transaction had not started, the failed CAS makes
its step 1 refuse. If the process died, no code runs; recovery uses the claim lease (§4.4). No
ordering creates a task and a failure for the same proposal.

**Non-fatal post-write work (proposal-bound branch only):** `emitDataChanged`,
`recordCreatedTo`, `recordAiCreation`, the event-bus emit and the `atlas_activity` receipt happen
after the committed write. On the proposal-bound branch they are wrapped so a UI/telemetry failure
logs and does not convert a committed create into `notApplied`. The proposal row and the task link
are the durable truth. The apply still re-reads the link. The ordinary chat create path is
unchanged.

### 4.4 Claim ownership, lease and concurrency

Additive proposal columns:

```sql
ALTER TABLE atlas_action_proposals ADD COLUMN claim_owner TEXT NOT NULL DEFAULT '';
ALTER TABLE atlas_action_proposals ADD COLUMN claim_token TEXT NOT NULL DEFAULT '';
ALTER TABLE atlas_action_proposals ADD COLUMN claim_lease_until INTEGER;
```

- `claim_owner` = `<instanceId>:<windowId>`. `instanceId` is generated once per webview JS context
  (a reload or a new window gets a new one); `windowId` identifies the window. The pair is a durable
  ownership fact, not a secret.
- `claim_token` = a UUID generated for one apply attempt. It is trusted execution context, never a
  model argument.
- `claim_lease_until` = `now + LEASE_MS`. `LEASE_MS` is at least `3 ×` the apply’s bounded
  pre-dispatch phase; the phase is bounded at 60 s, so the lease is 180 s, conservatively. **The
  meeting branch enforces the 60 s bound from claim to dispatch:** on expiry it cancels before
  dispatch, marks `failed` with `result_type=''` and issues no task. The dispatch marker is set only
  while the lease is valid.
- Claim CAS: `pending -> approved` with owner/token/lease. The existing `claim(id)` call is
  extended with optional owner/token/lease; existing Mission/communication callers are unchanged.
- Dispatch CAS: `SET dispatch_started_at=?, claim_lease_until=? WHERE id=? AND status='approved'
  AND claim_token=? AND dispatch_started_at IS NULL`. Zero rows → re-read; **do not execute.**
- Every apply-side `expire` / `mark_failed` / `mark_applied` CAS includes
  `AND status=<expected> AND claim_token=<our token>`; zero rows → re-read and report the actual
  state.
- The transaction’s receipt CAS also includes `claim_token`.

**Recovery on review load / after restart:**

| State found | Owner/lease | Action |
|---|---|---|
| `approved`, link present | any | Reconcile to `applied` from the link (receipt from the row); no execution |
| `approved`, no link, lease live, owner ≠ this window | live | **Skip**; “applying in another window”. Never fail a live claim |
| `approved`, no link, lease live, owner = this window, in-memory apply active | live | Skip |
| `approved`, no link, lease expired | dead/stalled | Read the link once; if absent, CAS `approved -> failed` `result_type=''`; if present, reconcile applied |
| `approved`, no dispatch, lease expired | dead | Same: link read then CAS failed. No execution could have happened before the dispatch CAS |
| `pending` | n/a | Nothing |

**Cross-window:** a second window cannot claim an `approved` row (claim requires `pending`), cannot
expire it (the CAS includes the owner token), and cannot fail a live claim (lease check). Two
windows attempting the same `pending` proposal: one claim wins; the loser re-reads and reports the
actual status.

**Restart:** the new instance id is a foreign owner; the in-memory active set is empty; no historical
apply is resumed. The restored row is handled by the table above; no `create_task` is issued on boot.
The claim lease is the only timeout; it is not “proof of death”, but the ordering (no write before a
successful dispatch CAS; dispatch requires a valid lease and the owning token) makes recovery safe.
The worst case is a spurious refusal of a live attempt, never a duplicate task and never a false
applied.

**SQLite interleaving proof:** if the recovery reads “no link” and then CASes while the live
transaction is between `BEGIN IMMEDIATE` and COMMIT, the CAS blocks on the write lock. If the
transaction commits, the row is `applied` and the CAS (WHERE `status='approved'`) affects 0 rows;
the recovery re-reads and reports applied. If it rolls back, the CAS affects 1 row and marks failed;
the transaction had not inserted. If the transaction has not started, the recovery marks failed and
the later transaction’s step 1 refuses (`status<>'approved'`). No ordering creates a task and a
failure for the same proposal.

### 4.5 Dispatch failure vs confirmed transaction failure

| Class | Examples | Durable state | Truthful result |
|---|---|---|---|
| **Dispatch failure** | Sandbox, cancellation, missing authority, other pre-handler scope refusal | `approved` → `failed`, `result_type=''`, no link | “Nothing was changed.” Retry with a fresh approval if it was an original |
| **Pre-handler lifecycle refusal** | The executor gate reports an actual state: frozen/closed/finished/unknown | `approved` → `expired` with the lifecycle reason | “The project is frozen/closed/…; nothing was created.” Re-extract after reactivation |
| **Unreadable project** | `PROJECT_UNREADABLE` from the gate, or the DB read fails | Unknown; leave `approved` | `UNKNOWN`; no retry, no state invented |
| **Duplicate-title refusal** | The handler's exact/fuzzy check returns `skipped` + `existingId` | `approved` → `failed`, `result_type='existing'`, `result_id=existingId`, no link | “Not created — already represented by task X.” No second row |
| **Confirmed transaction failure** | `stale`, `lifecycle_refused`, `meeting_stale`, `field_mismatch`, `conflict` | `expired` (stale/lifecycle/meeting), unchanged/re-read (`conflict`), or `failed`/no-link after a rolled-back `field_mismatch` | The specific reason; no task |
| **Ambiguous** | Post-commit throw, lost IPC response, executor error after dispatch | Outcome read decides | Applied / failed / unknown, never guessed |
| **Unreadable DB** | The outcome read fails | Unknown | `UNKNOWN`; no retry, no state written |
| **Concurrent apply** | Claim lost, CAS lost | Actual status | Report the actual status |
| **Old claim** | `approved` + lease expired + no link | `failed` `result_type=''` | “The claim expired; no task exists.” Fresh approval for a retry |

### 4.6 Every CAS (checked; a false result is a re-read)

| Transition | Exact predicate | A false result means |
|---|---|---|
| `claim` | `WHERE id=? AND status='pending'` (+ owner/token/lease for meeting) | Already approved/denied/expired/applied; re-read, report actual |
| `dispatch` | `WHERE id=? AND status='approved' AND claim_token=? AND dispatch_started_at IS NULL` | Not ours or already dispatched; re-read; never execute |
| transaction expiry (stale/lifecycle/meeting) | `WHERE id=? AND status='approved' AND claim_token=?` | Another actor changed it; re-read; never overwrite |
| transaction `applied` receipt | `WHERE id=? AND status='approved' AND claim_token=?` | 0 rows → rollback the task insert; `conflict`; re-read |
| `mark_applied` (generic path only) | `WHERE id=? AND status='approved'` | Re-read; applied/receipt → treat as applied; else unknown |
| `mark_failed` | `WHERE id=? AND status='approved' AND claim_token=?` | Re-read; terminal → report; still approved → “claimed but not confirmed”; leave for reconciliation |
| `deny` | `WHERE id=? AND status='pending'` | Re-read; report the actual status |
| `expire` | `WHERE id=? AND status=<expected> AND claim_token=<token>` | Re-read; report the actual status; never claim “expired” |

The existing `atlas_proposal_expire` gains an optional expected status and claim token. The existing
`atlas_proposal_mark_failed` gains the optional result parameters and claim token. Existing generic
callers remain behaviourally unchanged. **A pre-claim expiry uses `status='pending'` and no token; a
post-claim expiry uses `status='approved'` and the owner token.** A pending row is never expired by
a path that assumes a claim.

### 4.7 Recovery scenarios (truth table)

| Scenario | Durable evidence after the event | Report |
|---|---|---|
| Normal success | `applied`, link, receipt | Applied, task id/title |
| Executor returns an error | Read the outcome; see §4.3 | Applied if link; failed if no link; unknown if unreadable |
| Executor throws | Same | Same |
| IPC response lost | The command may have committed; outcome read | Applied if link; failed only if no link and the command finished; unknown if unreadable |
| Process crashes after DB commit | `applied`, link, receipt | On next review: applied from the link; no re-execution |
| Database temporarily unreadable | No read | `UNKNOWN`; no retry; no state write |
| Two windows apply | One claim wins; one link | The loser reports the actual state; one task |
| Old claim in `approved` | Lease decides; link read | Failed/no-link after expiry, or applied if the link exists |
| Task edited after creation | `applied`, link; the current row differs | “Applied; the task has been edited since”; never failed/re-applied |
| Retry after a proven no-write | New row, occurrence = original failed id, fresh approval | One task at most; the unique link is the final guard |
| Retry after an unknown outcome | No retry | “Inspect the project; do not retry automatically.” |

### 4.8 Claim/outcome invariants

| ID | Invariant |
|---|---|
| **INV-C1** | A commit is never reported as “Nothing was changed”. The outcome read precedes every failure classification. |
| **INV-C2** | Success requires `status='applied'` **and** the immutable link. |
| **INV-C3** | A live claim in another window is never failed by recovery. |
| **INV-C4** | No write can occur before a successful dispatch CAS; the dispatch CAS requires the owning token and a valid lease. |
| **INV-C5** | Every transition checks its CAS result and re-reads on false. |
| **INV-C6** | An unresolved outcome is `UNKNOWN`, not failure, and is never automatically retried. |
| **INV-C7** | The task link, not a title/metadata/UI fact, is proof. |
| **INV-C8** | Recovery never executes `create_task`; it only reads and reconciles state. |

---

## 5. C5 — The existing executor is retained

### 5.1 The smallest change to `create_task`

| Area | Change |
|---|---|
| `toolExecutor.execute` | Unchanged. One entry point. |
| `case 'create_task'` | Add a proposal-bound branch selected **only** by `context.proposalApplicationId`/`proposalClaimToken`. Strip any `proposalId`, `_proposalId`, `proposalClaimToken` from `toolCall.args` first. |
| Project resolution | Keep `resolveTargetProject` and `projectAuthorityRefusal`. |
| Frozen fields | On the proposal-bound branch, **do not** run `dropModelInferredFields`, `parseNaturalLanguageDate` or `normalizeTaskStatus`: the frozen args are already canonical. The frozen `assignee`/`dueDate`/`title` are passed unchanged. |
| Duplicate check | Keep the existing exact/fuzzy title check. A collision returns `skipped`/`existingId`; the apply records `failed`/`result_type='existing'`, no link, no task. D-14 remains deferred. |
| IPC | Call the same `task:create` with the same `taskData`, adding `proposalId` and `proposalClaimToken` **inside** the data object (the `_create` wrapper already sends `{data}`; the Rust command reads `data.proposalId`). |
| Side effects | `emitDataChanged`, `recordCreatedTo`, `recordAiCreation`, event emit stay. **On the proposal-bound branch** a failure in them is logged and does not change the committed result. The ordinary chat path is unchanged. |
| Success return | Same content and `metadata.createdId`; the apply re-reads the proposal/link for the authoritative outcome. |

### 5.2 What is not changed

- One `toolExecutor`; no parallel task-creation API, no second execution engine.
- The existing `task_create` command, column list, defaults and `map_task_row`.
- `task_update` (never writes `created_by_proposal_id`).
- The existing task consumers, edit dialogs, Kanban, Gantt and registers.
- `createSystemAuthority` (one-shot, project-bound, content-bound) and its replay refusal.
- The existing approval infrastructure; `create_task` remains outside `GATED_APPROVAL_TOOLS`, and
  the proposal card is the human step. The contract does not claim the high-impact card applies.
- `writePredicate` (no `apply_*` tool in v1).
- The lifecycle vocabulary module; the transaction just CASes its snapshot.
- Mission/communication apply behaviour. The meeting branch is additive and returns before the
  generic path. P-7 (the generic path’s pre-existing throw/CAS defects) is a separate reliability
  track, not a B3 v1 change and not a B3 regression.

### 5.3 Internal identity is trusted context, never model-controlled

```ts
// The review surface, not the model, supplies the reviewed project.
approveAndApplyProposal(proposalId, { reviewProjectId: meeting.projectId });

// The executor receives:
{
  projectId: proposal.projectId,
  proposalApplicationId: proposal.id,
  proposalClaimToken: claimToken,
  // ...
}
```

- The handler reads only `context.proposalApplicationId` / `context.proposalClaimToken`.
- A model-supplied `proposalId`/`_proposalId` selects nothing and reaches no task field.
- A missing context on a meeting row means no proposal branch; the ordinary task path runs only if
  the turn itself authorised a create, which the apply does not.
- The Rust command requires `source_kind='meeting'`, the exact tool/action type, the claim token and
  the project equality; a direct caller cannot select a proposal branch by guessing.

### 5.4 If a dedicated transactional command is unavoidable

It is the existing `task_create` command, not a new one. It is reached through the existing
`create_task` handler and the one executor. It reuses the same INSERT columns/defaults/mapper and
the same duplicate/validation rules. If the task transaction cannot be built inside `task_create`
without changing existing callers, the correct response is **stop and report** (B3-O14 rejected),
not a second task API. The honest fallback is `unconfirmed` with no retry, as Revision 3 §5.3 said.

---

## 6. C6 — Corrected prerequisite ordering and acceptance

### 6.1 The one dependency sequence (no cycle)

```text
P-0  Owner approves A (this corrected contract) and B (prerequisites)
  |
  +--> P-1 (V-10 containment; activation gate, not code-start)
  +--> P-3 (retire the two direct meeting->task paths; C gate)
  +--> P-5 (report-only label; before the review UI)
  +--> P-6 (B3 design: identity/evidence/date; production-unwired; C design gate)
          |
          +--> P-8 (storage: columns/indexes, upsert, atomic task branch)
                  |
                  +--> P-12 (meeting revalidation + pending reconciliation)
                          |
                          +--> P-10 (extraction: proposals only)
                                  |
                                  +--> P-9 (atomic apply + recovery + claim ownership)
                                          |
                                          +--> P-11 (review UI)
                                                  |
                                                  +--> S9 acceptance
  P-17 (metadata provenance audit) runs in parallel; provenance only, not the proof
  P-4 optional (no apply tool in v1); P-13/P-14/P-15/P-16 separate
```

**C (implementation start) requires P-3 and P-6.** P-6 is an explicit **pre-C design artifact**
(pure module, no production importer), which removes the circularity. P-7 is no longer a B3 gate:
the generic Mission/communication apply has pre-existing defects, but changing it would modify
accepted B2 behaviour. It remains a **separate pre-existing reliability track** that the owner may
authorise independently; it remains documented in the package and is not silently deleted. The
meeting branch has its own throw/CAS/recovery handling in P-9.

**This is the one authoritative dependency ordering.** README §1, doc 12 §C, doc 06 §2-§3, doc 09
§1-§2 and the traceability/ledger rows are aligned to it. **V-10 containment (P-1) remains an
explicit activation requirement:** no meeting review may claim decisions are report-only before it
lands.

### 6.2 Corrected dependency cells

| ID | Class | Depends on | Notes |
|---|---|---|---|
| P-0 | Decision | — | No code |
| P-1 | Pre-B3 security/authority P0 (separate) | P-0 | Activation gate for any meeting review claiming report-only decisions; not a task-only B3 technical dependency |
| P-2 | Pre-B3 safety, subsumed by P-3 | P-0 | Source guard only |
| P-3 | Pre-B3 safety | P-0 | **C gate**; retires the two direct paths |
| P-4 | Optional/future | — | Required only before an `apply_*` tool exists |
| P-5 | Pre-B3 honesty (parallel) | P-0 | Required before the review UI ships |
| P-6 | **B3 design (pre-C design gate)** | P-0 | Pure module, production-unwired; identity/evidence/date contract |
| P-7 | **Separate pre-existing reliability** | — | Not a B3 v1 gate; does not change Mission/communication behaviour in B3 |
| P-8 | B3 implementation | P-6, next schema version | Storage/upsert/atomic task branch |
| P-10 | B3 implementation | P-6, P-8, **P-12** | Extraction calls the upsert and then reconciliation |
| P-12 | B3 implementation | P-6, P-8 | Meeting revalidation, `describeProposal`, correlation, pending reconciliation |
| P-9 | B3 implementation | P-8, **P-12** | Atomic apply, recovery, claim ownership; P-17 is not a dependency |
| P-11 | B3 implementation | P-9, P-10, **P-12**, **P-5** | Review UI; stale/reconciled states need P-12 and the report-only label |
| P-17 | B3 provenance (small; parallel) | P-0 | Metadata merge/omit; **provenance only**, never the proof link |
| P-13 | Separate workstream | — | Not a B3 runtime gate |
| P-14/P-15/P-16 | Separate | — | Not B3 |

### 6.3 Remaining scope contradictions

**None found in the task-only scope.** The following are explicitly excluded and are not
requirements: decision persistence, tracker import, Risk/RFI/`update_task` apply, bulk approval,
autonomous apply, a second executor/proposal store/approval engine, and a decision register. The
tokenless refusal and the date-candidate detector are inside the task-only scope. The generic
Mission/communication apply path is not a B3 v1 requirement (P-7 is separate) and is not claimed to
be Rust-allowlisted.

### 6.4 Minimum tests

**Design-verifiable now (inspection/fixtures; no product code):**

| # | Test | Expected |
|---|---|---|
| D1 | Key formulas and index predicates | Token is `id:`/unique `no:`; no `ord:`; the four indexes have the exact predicates in §1.3 |
| D2 | Disposition table completeness | Every row has a result and effect; no “more than one terminal row → conflict” catch-all |
| D3 | Project equality set | P1-P7 are all named; a mismatch class has a receipt and zero-write rule |
| D4 | Recovery branch coverage | Every row in §4.7 maps to a branch in §4.3; “unreadable” is UNKNOWN |
| D5 | Prerequisite DAG | No cycle; C requires P-3/P-6; P-12 precedes P-9/P-10/P-11 |
| D6 | Date rules | “Monday or Friday”, two dates, a range, month-only and an ISO date map to the §1.7 table |
| D7 | Evidence contract | Due date is presence/offset/ISO/basis; no semantic equality claim |
| D8 | Executor retention | The only task writer is `task_create`; no parallel API; the `_create` wrapper shape is stated |

**Runtime — implementation only (NOT VERIFIED; none was run):**

| # | Test | Minimum proof |
|---|---|---|
| T1 | Duplicate and reordered meeting items | Two identical items with distinct tokens → two proposals; reorder keeps both anchors; no merge; tokenless duplicate → `needs_review` |
| T2 | Tokenless legacy items | No proposal row; `needs_review`; after a save with persisted ids, re-extraction creates exactly one proposal |
| T3 | Multiple expired rows | E1→E2→E3→E4 each cite the previous tip; older rows refused as parents; one child per parent enforced by the DB |
| T4 | Ambiguous date / unsupported evidence | “Monday or Friday” and two full dates → `needs_review`; a range → `needs_review`; month/week → date omitted; a missing/mis-offset phrase → refused |
| T5 | Concurrent extraction | Two `BEGIN IMMEDIATE` upserts for one anchor → one actionable row; the loser returns `existing`/`conflict`, not a duplicate |
| T6 | Concurrent apply | Two windows claim one proposal → one wins; one task; the loser reports the actual status |
| T7 | Project freeze/close during apply | Freeze commits before the transaction → `lifecycle_refused`, proposal expired, zero tasks; freeze after COMMIT → task exists and the freeze applies afterwards |
| T8 | Frozen project mismatch | A tampered `tool_args.projectId` ≠ proposal → expired/refused, zero tasks; the frozen value is never overwritten |
| T9 | Post-commit executor throw | The task exists with the link; the proposal is `applied`; the apply reports applied, never “Nothing was changed” |
| T10 | Lost IPC response | Same as T9 when the command committed; a real no-commit is `failed` with no link |
| T11 | Process restart with an unresolved claim | The restored row is not re-executed; a live lease is skipped; an expired lease + no link → `failed`/no-write; a link → applied |
| T12 | Task edit after creation | Title/assignee/date/metadata edit keeps the link and the `applied` receipt; the card says “edited since” |
| T13 | Retry without a duplicate | Only an original `failed`/`result_type=''`/no link with a fresh approval creates one new occurrence; a retry row is not retryable; the unique link is the final guard |
| T14 | Meeting date basis race | A relative date resolved against day A and stored with day B is refused; an absolute date is not expired by a meeting-date edit |
| T15 | Migration/backup | Additive, re-runnable; the columns, occurrence chain and task link survive a backup/restore into a fresh migrated DB with zero rejected rows |

A test that asserts a hand-written literal is not evidence. A mock that disagrees with its command
is not evidence. The built app is required for native claims; everything else stays NOT VERIFIED
until run.

### 6.5 Implementation acceptance requirements (M-1...M-8)

The independent Revision 4 review's implementation requirements M-1...M-8 are **acceptance
requirements, not a new design and not an architecture choice**. They are recorded verbatim, with
their identifiers, in the authoritative implementation checklist:
[`../revision-3/12-OWNER-APPROVAL-CHECKLIST.md`](../revision-3/12-OWNER-APPROVAL-CHECKLIST.md) §C5.

The eight required subject areas are:

- executor success/error normalisation after a committed write — M-1;
- ownership- and lease-bound recovery CAS — M-2;
- explicit `pending`/`failed` outcome classification — M-3;
- duplicate-title check classification — M-4;
- durable source identity and SQL uniqueness — M-5 and M-6 (with §1.1-§1.3);
- date projection parity and basis validation — M-7 and M-8;
- transactional project lifecycle revalidation — §2.1 (with M-1);
- strict frozen project binding, task-only authority and safe cancellation/recovery/receipt
  semantics — §3, §5, §6.3 and §4.5-§4.8, ADR-03.

The existing contract guarantees are not replaced by this list. A checklist item that repeats a
guarantee is additional acceptance evidence, not a second implementation path.

---

## 7. End-to-end scenario walkthroughs

### 7.1 First save + reorder (R-3/I-1)

1. Meeting has item X with no id, no itemNo, unique text. Extraction: `needs_review`; no row.
2. The user saves the minutes: the app persists an id `i-abc` on X.
3. The user inserts a new item above X and saves again.
4. Re-extraction: X has token `id:i-abc`; content hash and quote match; one actionable proposal.
5. Zero stranded rows, zero duplicate tasks. If the user never saves, X remains report-only and the
   UI says why.

### 7.2 Expired chain E1→E2→E3 (R-6/I-2)

1. E1 is raised, then expires because the meeting date changed. Cause fixed.
2. Re-extraction passes `occurrenceId=E1`; E1 has no child and is the tip → E2 is created.
3. E2 expires for a different fixable cause. Re-extraction passes `occurrenceId=E2`; E2 is the tip
   → E3 is created. E1 is history and is not consulted as a blocker.
4. A caller that passes `occurrenceId=E1` again is refused: “E1 was already re-raised; cite E3”.
5. The occurrence index prevents two children of E2 even under concurrency.

### 7.3 Freeze during apply (R-2)

1. The review says the project is Active; the user clicks Approve.
2. The apply claims with token T, revalidates, captures `{lifecycle:'active', status:'planning',
   lifecycleChangedAt: 111}`, sets the dispatch marker, and calls the executor.
3. Before the transaction, the user freezes the project (lifecycle `frozen`, changed_at 222).
4. The transaction reads the project, sees `frozen`/222 ≠ `active`/111 → expires the proposal with
   the lifecycle reason, creates no task, commits the expiry.
5. The user sees “The project is frozen; nothing was created.” A later Reactivate does not resurrect
   the expired proposal; a fresh extraction/re-raise is a new decision.
6. If the freeze had committed after the task transaction, the task would exist and the freeze would
   apply afterwards — the write was authorised while Active.

### 7.4 Post-commit throw or lost IPC response (R-1/F-1)

1. The transaction commits: task T exists with `created_by_proposal_id=P`; P is `applied` with
   receipt.
2. The response is lost, or a post-write UI hook throws. The executor catch-all returns
   `notApplied`.
3. The meeting apply ignores that classification and calls `atlas_meeting_proposal_outcome(P)`.
4. It sees `applied` + link T; it reads T for display and reports **Applied — task T**.
5. It never prints “Nothing was changed”, never calls `markFailed`, never re-executes.
6. If the outcome read fails, it reports **UNKNOWN** and offers no retry.

### 7.5 Ambiguous date (R-9/I-3)

1. `dateRequired` says “næsta föstudag eða mánudag”.
2. The candidate detector finds two distinct days.
3. The candidate is `needs_review`; no proposal; the card/summary shows both days and the phrase.
4. “12.03.2026” yields one day and is admitted.
5. “í byrjun október” is month precision; the due date is omitted with a note, not guessed.

### 7.6 Meeting-date basis race (R-10)

1. Extraction reads the meeting day as 12 March and resolves “næsta föstudag” to 20 March.
2. The user edits the meeting date to 19 March before the upsert.
3. The upsert receives basis 12 March and re-reads 19 March; it refuses
   `meeting_date_changed`; no proposal row.
4. If the due date had been an absolute ISO day, basis would be empty and the edit would not refuse
   it; the item/quote checks still apply.

### 7.7 Retry after an unknown outcome (R-5/C4)

1. The apply dispatched, the process died, and the row is `approved` with a live lease.
2. A second window's review sees the live lease and skips the row; it does not fail it.
3. After the lease expires, recovery reads the link. If the link exists → applied. If not → CAS
   `approved -> failed` `result_type=''`.
4. The UI offers a fresh retry only in the failed/no-link case; no automatic retry exists.

---

## 8. Source and function impact map

| File / function | Change | Why |
|---|---|---|
| `src/renderer/lib/meetingMinutesEdit.ts` · `normaliseItemText` | Add the one B3 normaliser (NFC, dash/quote folding, whitespace, lowercase) | One identity/evidence owner |
| `src/renderer/lib/meetingMinutesService.ts` · `minutesDay` | Unchanged; its rule is mirrored in Rust | Date basis parity |
| `src/renderer/lib/communications/dates.ts` · `resolveCommunicationDate` | Refactor to project the first candidate from the shared scan | Preserve existing communication behaviour |
| same · `resolveCommunicationDateCandidates` | **New** pure function: all day candidates, ambiguity, range, month-only | R-9/I-3 |
| `src/renderer/lib/actionProposals.ts` · `revalidateProposal` | Add the meeting branch before the Mission lookup | P-12; meeting is not a Mission |
| same · `approveAndApplyProposal` | Add a meeting branch: allowlist, sandbox, pre/post revalidation, claim owner/token/lease, dispatch CAS, outcome read, recovery; generic path unchanged | R-1/R-2/R-4/R-5 |
| same · `describeProposal` | Meeting label branch | UI |
| `src/renderer/lib/toolExecutor.ts` · `case 'create_task'` | Strip model `proposalId`; read trusted context; skip model normalizers on the proposal path; pass `proposalId`/`proposalClaimToken` in `taskData`; keep duplicate check; non-fatal side effects | C5 |
| same · executor gates | Unchanged order and semantics | No B2 change |
| `src/renderer/lib/tauriAdapter.ts` | **No change**; `_create` already wraps `{data}` | Implementation-shape fact |
| `src/renderer/lib/ipc.ts` | Typed wrappers: meeting upsert/list/outcome, extended claim/expire/mark_failed, proposal-bound task is the same `task:create` | One typed facade |
| `src/renderer/lib/bindings/` | Regenerate `AtlasActionProposal` after the Rust struct changes; never hand-edit | ts-rs |
| `src-tauri/src/commands/proposals.rs` | New fields in the struct/mapper; claim owner/token/lease; expected-status/token CAS; occurrence validation; outcome read | Storage |
| `src-tauri/src/commands/entities.rs` · `task_create` | Extract `next_sort_order(conn)` and `insert_task(conn, task)`; add the proposal branch transaction; **never** call `database::execute` inside it; non-proposal path unchanged | Atomic task+receipt |
| `src-tauri/src/commands/meeting_proposals.rs` (new module) | One Rust identity module: normaliser parity, SHA-256, token/locator, quote/offset, field evidence, meeting-day helper, upsert transaction | Avoid two identity implementations |
| `src-tauri/src/database.rs` | Additive columns/indexes from §1.3/§4.4; next free schema version; no table rebuild | Migration |
| `src-tauri/src/main.rs` | Register the new commands | `generate_handler![]` |
| `src-tauri/Cargo.toml` | `unicode-normalization` if NFC is approved; otherwise drop NFC explicitly | Owner decision B3-O17 |
| `src/renderer/components/meetings/*` | The per-item review card, report-only section, stale/frozen/local/edited-since states; no bulk; no edit-before-approve | P-11 |
| `src/renderer/lib/projectLifecycle.ts` / `projectAuthority.ts` | **No policy change**; the apply captures the authorised snapshot | No Rust vocabulary |
| `src/renderer/lib/humanApproval.ts` | **No change**; the allowlist test pins `create_task` outside the gated set | High-impact truth |
| `src/renderer/lib/toolOutcome.ts` | **No change**; the meeting apply does not use it as the only truth | R-1 |
| `src/renderer/lib/autonomousAgent/*`, `jarvis/*`, `playbooks/*`, Telegram/API bridges | **No import/call** of the meeting upsert/apply; source guard | INV-28 |

**What would make this unacceptable (stop and report):**

1. The bundled SQLite cannot create the partial indexes with the chosen predicates.
2. `task_create` cannot use the held connection without a re-entrant `database::execute` (deadlock).
3. The additive migration would need a table rebuild or break the old binary’s explicit INSERT/mapper.
4. The existing task consumers need a broad rewrite.
5. The meeting review cannot obtain `project:get`’s `lifecycle`, `status` and `lifecycleChangedAt`
   atomically enough to form the CAS snapshot (it can; this is a primary-key read).
6. NFC cannot be implemented identically in TS/Rust and the owner does not accept dropping it.

---

## 9. Remaining owner decisions

The Revision 3 decisions B3-O9, B3-O10, B3-O11, B3-O12, B3-O13, B3-O14, B3-O15 and B3-O16 remain,
and B3-O17/B3-O18 are added. The corrections change their presentation, not their existence; the
full set O9...O18 is explicit in this table and in the checklist A5 surface:

| ID | Decision | Revision 4 note |
|---|---|---|
| B3-O9 | Local extraction: labelled+validated, or refused | Unchanged; quality remains NOT VERIFIED |
| B3-O10 | `actionBy`/`dateRequired` as evidence, or record the loss | Unchanged; the due-date contract is corrected |
| B3-O11 | Block B3 activation on V-10 containment | Unchanged; P-1 is an activation gate |
| B3-O12 | Documentation governance now or later | Unchanged; not a runtime gate |
| B3-O13 | Apply-tool write classification before exposure | Unchanged; no `apply_*` tool in v1, so the gate is satisfied and remains a standing rule for any future apply tool |
| B3-O14 | Approve `tasks.created_by_proposal_id` + the transactional `task_create` branch | Recommended; without it the honest state is `unconfirmed` with no retry |
| B3-O15 | Meeting-date correction: expire date-bearing proposals, or a re-resolution flow | Revision 4 uses expiry + basis equality; a re-resolution flow is deferred |
| B3-O16 | Retry after dispatch: safe manual retry with link proof + fresh approval, or honest loss | Revision 4 uses one manual retry per original failed; expired re-raise is a chain |
| **B3-O17** | Allow the `unicode-normalization` crate for NFC, or drop NFC explicitly | New; the contract is complete either way |
| **B3-O18** | Acknowledge the v1 reduction: tokenless items are refused until saved | New; follows from the fixed “refuse rather than invent certainty” scope |

No new architecture, table, executor, approval engine or identity model is requested.

---

## 10. Disposition of every failed Revision 3 finding

### 10.0 Mission correction map

| Mission item | Where it is closed |
|---|---|
| **C1.1** tokenless `ord:` after first save/reorder | §1.1-§1.2 (tokenless admission removed) |
| **C1.2** multiple expired rows | §1.5 (tip rule + unique occurrence index) |
| **C1.3** terminal/occurrence rules | §1.5 (complete table) |
| **C1.4** pending rows after a changed/deleted source | §1.6 (pending is history, never actionability; upsert/review/transaction all refuse) |
| **C1.5** ambiguous date | §1.7 (candidate/range detector) |
| **C1.6** incompatible due-date evidence | §1.8-§1.9 (presence/offset/ISO/basis) |
| **C2** lifecycle at the transaction boundary | §2.1-§2.2 |
| **C3** frozen project mismatch | §3 |
| **C4** post-commit failure/recovery | §4 |
| **C5** executor retained | §5 |
| **C6** prerequisite ordering/acceptance | §6 |

### 10.1 Consolidated findings

| Finding | Severity | Disposition | Where |
|---|---|---|---|
| **R-1** | Blocking | **RESOLVED BY CONTRACT** — the meeting apply reads `atlas_meeting_proposal_outcome` before any failure classification; success requires `applied` + link; post-write UI work is non-fatal; a commit is never reported as “Nothing was changed” | §4.1-§4.3, §4.7 |
| **R-2** | Blocking | **RESOLVED BY CONTRACT** — the task transaction CASes the authoritative `lifecycle`/`status`/`lifecycle_changed_at` snapshot and the `canApplyMutation` assertion; a refusal expires and writes no task; a pre-handler lifecycle refusal also expires (not failed); the lock/ordering proof is stated | §2.1-§2.2, §4.3 |
| **R-3** | Blocking (identity) | **RESOLVED BY CONTRACT** — tokenless `ord:` admission is removed; every applicable proposal has `id:` or unique `no:`; no position fallback | §1.1-§1.2 |
| **R-4** | Blocking (authority) | **RESOLVED BY CONTRACT** — P1-P7 equality; a present `tool_args.projectId` must equal the proposal; injection only when absent; mismatch refuses/expires; never overwrites | §3 |
| **R-5** | Blocking (recovery) | **RESOLVED BY CONTRACT** — durable `claim_owner`/`claim_token`/`claim_lease_until`; a live claim is never failed; recovery after lease expiry reads the link and CASes; no boot re-execution | §4.4 |
| **R-6** | Required (identity) | **RESOLVED BY CONTRACT** — the tip rule + unique occurrence index; E1→E2→E3 works; older expired rows are history; failed retries remain bounded at one per original | §1.5 |
| **R-7** | Required (prerequisite) | **RESOLVED BY CONTRACT** — P-6 is an explicit pre-C design gate; P-7 is a separate pre-existing track, not a B3 gate; the DAG has no cycle | §6.1-§6.2 |
| **R-8** | Required (prerequisite) | **RESOLVED BY CONTRACT** — P-12 added to P-9/P-10/P-11; P-17 is provenance only; the sequence matches the table | §6.1-§6.2 |
| **R-9** | Required (date/evidence) | **RESOLVED BY CONTRACT** — one date module returns all candidates/ranges/ambiguity; 2+ days or a range is `needs_review`; due-date evidence is presence+offset+valid ISO+basis, never semantic equality | §1.7-§1.8 |
| **R-10** | Required (date basis) | **RESOLVED BY CONTRACT** — `source_meeting_date` is the resolution basis; a relative date requires equality with the fresh meeting day; an absolute date has an empty basis | §1.9 |
| **R-11** | Low (naming) | **RESOLVED BY CONTRACT** — one name `source_extraction_engine`; `source_item_token` named | §0.2, §1.2 |
| **R-12** | Low (minor rules) | **RESOLVED BY CONTRACT** — supplied-field rule; token-change rule; every CAS false branch; non-fatal Activity | §1.4, §1.5, §4.6 |

### 10.2 Identity findings

| Finding | Disposition |
|---|---|
| **I-1** (first-save promotion defeated by reorder) | **RESOLVED** by removing tokenless admission (§1.1); the scenario is no longer reachable |
| **I-2** (expired chain bounded at one) | **RESOLVED** by the tip rule and unique occurrence index (§1.5) |
| **I-3** (date resolver cannot detect ambiguity) | **RESOLVED** by `resolveCommunicationDateCandidates` and the ambiguity/range rules (§1.7) |
| **I-4** (incompatible due-date validation) | **RESOLVED** by presence+offset+valid ISO+basis, not semantic equality (§1.8) |
| **I-5** (any field edit vs supplied fields) | **RESOLVED** by the supplied-field rule in §1.4 step 4; an unused source field does not expire the proposal |
| **I-6** (non-empty token change unclassified) | **RESOLVED** — only `no:→id:` on the same content item promotes; every other token change expires (§1.4) |

### 10.3 Failure/recovery findings

| Finding | Disposition |
|---|---|
| **F-1** (committed task reported as “Nothing was changed”) | **RESOLVED** — §4.3 outcome read; §4.1 source trace |
| **F-2** (recovery has no owner) | **RESOLVED** — §4.4 claim owner/lease |
| **F-3** (occurrence chain bounded twice) | **RESOLVED** — §1.5: failed = one retry per original; expired = unbounded tip chain |
| **F-4** (CAS/transition branches incomplete) | **RESOLVED** — §4.6 lists every transition; `deny` and `mark_failed` false branches included; `atlas_proposal_expire` gains expected status/token |

### 10.4 Prerequisite findings

| Finding | Disposition |
|---|---|
| **PR-1** (P-6/P-7/C circular) | **RESOLVED** — P-6 is a pre-C design gate; P-7 is separate (§6.1) |
| **PR-2** (P-9/P-11 understate P-12) | **RESOLVED** — P-12 is a dependency of P-9/P-10/P-11 (§6.2) |
| **PR-3** (P-17 not load-bearing) | **RESOLVED** — P-17 is provenance only; the atomic link is the proof (§5.2, §6.2) |

### 10.5 Authorisation findings

| Finding | Disposition |
|---|---|
| **A-1** (lifecycle outside the transaction) | **RESOLVED** — §2.1-§2.2 |
| **A-2** (five-way binding overwritten) | **RESOLVED** — §3 |
| **A-3** (generic `approved-proposal` path is pre-existing, not B3) | **NO B3 ACTION — INFORMATIONAL.** The meeting allowlist is the B3 boundary; the generic path is not claimed to be Rust-allowlisted. Fixing it is P-7, a separate track, and would change B2 behaviour. |

### 10.6 Section verdicts

| Revision 3 verdict | Revision 4 status |
|---|---|
| Identity contract FAIL (bounded) | **CORRECTED BY CONTRACT** — §1; runtime not verified |
| Atomic apply not coherent as written | **CORRECTED BY CONTRACT** — §2, §3; runtime not verified |
| Crash/recovery not safe as written | **CORRECTED BY CONTRACT** — §4; runtime not verified |
| Authorization PASS WITH CONDITIONS | **CONDITIONS CLOSED BY CONTRACT** — §2, §3; no B2 change |
| Prerequisite corrections | **CORRECTED BY CONTRACT** — §6 |
| Final CONDITIONAL | **READY FOR INDEPENDENT RE-REVIEW OF THE CONTRACT** — not implementation; no runtime claim |

---

## 11. Final status

| Question | Answer |
|---|---|
| Is every bounded Revision 3 issue **RESOLVED BY CONTRACT**? | **R-1 through R-12, I-1 through I-6, F-1 through F-4, PR-1 through PR-3, A-1 and A-2: yes.** |
| Is any issue **BLOCKED BY A SPECIFIC SOURCE CONSTRAINT**? | **No B3 v1 issue.** A-3 is a pre-existing generic-proposal residual, deliberately out of B3; B3-O17 (NFC crate) is an owner decision, not a source blocker. |
| Is any issue **STILL UNRESOLVED**? | **No B3 v1 issue in this contract.** Runtime behaviour is **NOT VERIFIED** by definition; the contract is what is being approved. |
| Is any of this implemented? | **No.** No source, test, migration, database, build, installer, harness, provider call, stage, commit or push was performed. |
| Does the remaining problem require violating the architecture? | **No.** The smallest reduced B3 v1 scope — tokenless items refused until saved, one date module, the existing `task_create` command with one transaction, the existing executor and proposal store — preserves truthful behaviour. |

**Final contract verdict: B3 v1 REVISION 4 — BOUNDED CORRECTIONS RESOLVED BY CONTRACT. READY FOR
INDEPENDENT CONTRACT RE-REVIEW AND OWNER A/B DECISION. NOT IMPLEMENTATION-AUTHORISED.**

---

## 12. C-1/C-2 documentation closure (2026-10-28)

This is a documentation-only closure of the two verdict-driving contradictions in
`../reviews/INDEPENDENT-B3-V1-REVISION-4-FINAL-VERIFICATION.md` §9.1. It adds no design, table,
executor, approval engine, proposal store or identity model.

| Contradiction | Before (retained Revision 3 text) | After (this addendum governs) |
|---|---|---|
| **C-1 — C gate** | README §1 and doc 12 C2 required **P-3 and P-7** and excluded P-6 from C. | **C requires P-3 and P-6.** P-6 is the pre-C design artifact. **P-7 remains documented as a separate residual reliability workstream**, not a C gate and not a required B3 v1 dependency. **V-10 containment (P-1) remains an activation requirement.** README §1, doc 12 §C, doc 06 §2-§3, doc 09 §1-§2 and the traceability/ledger rows are aligned; §6.1 is the one authoritative ordering. |
| **C-2 — supplied-field rule** | ADR-02 §6.4/§8, ADR-03 §5.2/§9.9, doc 07 INV-10 and doc 08 I14 said any `actionBy`/`dateRequired` change expires the proposal. | **Only a source field actually used by the frozen proposal invalidates it.** An unused `actionBy`/`dateRequired` change does not independently invalidate an unrelated proposal. A source meeting-date change invalidates only proposals that depend on that date for resolution. **No changed field is promoted into already-approved frozen arguments.** Item identity, source text, project binding, field evidence and proposal freshness invariants remain in force; duplicate-item, tokenless-refusal, occurrence and concurrency rules are preserved. |

The eight independent implementation requirements **M-1...M-8** are recorded verbatim in
`../revision-3/12-OWNER-APPROVAL-CHECKLIST.md` §C5 and cross-referenced in §6.5. Owner decisions
**B3-O9...B3-O18** remain explicit in §9 and the checklist A5 surface.

**Closure status:** C-1 and C-2 are closed **by documentation**; independent re-verification and the
owner's explicit A/B decision remain required. This section does not authorise implementation, C, D,
installation, migration, build or production access.

### 12.1 Tokenless actionable `ord:` closure (2026-10-28)

This pass closes the one remaining contradiction: active Revision 3 clauses still described an
`ord:` locator as an actionable identity, contradicting the authoritative saved-identity rule in
§1.1-§1.2 and INV-R1/INV-R2. The corrections are named in §0.2. They are:

| Clause | Before | After |
|---|---|---|
| ADR-02 §3.4, §13 item 5 | A tokenless unique-text item was actionable as `ord:<n>` and relocated by content after a reorder | A tokenless item is `needs_review` with no row; position is never identity; there is no content-only relocation |
| ADR-02 §3.2, §5.3, §6.2 step 3, §6.2 step 5, §6.3 | `ord:` was a locator tier and an `ord:`/empty-token promotion existed | Locator = saved token (`id:` or unique `no:`); the only completion is `no:` -> `id:`; no `ord:` is stored or resolved |
| ADR-02 §13 item 6, §8 | A pending tokenless proposal was promoted after the first save | No tokenless row exists; after the save the item is admitted once as `id:`; a `no:` row completes once |
| ADR-02 §7 occurrence token-transition | A terminal row with an empty token could parent a "first-save completion" | The only same-item proofs are an equal token or `no:` -> `id:`; a tokenless terminal row is never an occurrence parent (§1.5) |
| Doc 07 INV-05, INV-09, INV-11 | The locator list included `ord:`; a moved content anchor could relocate; only tokenless duplicate text was named | Saved-token identity; position is never consulted; every tokenless item is refused |
| Doc 08 A30, I5, I6, I11 | A tokenless reordered item survived by `ord:` + hash; a pending row relocated | A token-bearing row is identity-neutral to reorder; a tokenless item has no proposal; first-save completion is scoped to a `no:` row |
| Doc 05 §1-§3 | `source_item_key` listed `ord:`/`legacy:`; the actionable index did not exclude a token | Saved identity only; the index requires `source_item_token <> ''`; position is never stored |
| Doc 06 P-6/P-10 gates; Doc 09 P-6/G2; Doc 10 I-4/N3-07 | Tests asserted a title change on a tokenless item and a tokenless first-save promotion | Tests assert tokenless refusal, first-save admission as `id:`, one `no:` -> `id:` completion, and title-change supersede only on a `no:`-token row |
| Doc 12 §A3.4 | The locator list included `ord:`/`legacy:` as actionable | The locator is the saved token; a tokenless item has no proposal row; the checklist cannot allow one |

**The saved-identity rule in §1.1-§1.2 is authoritative for B3 v1.** An older document's mention of
`ord:` as a transient locator does not create an actionable identity. A tokenless item is
`needs_review` or refused, and no durable actionable proposal exists for it. No Revision 5 was
created and no architecture decision changed beyond this identity rule.

**Closure status:** unchanged. C-1 and C-2 remain closed by documentation; the independent
re-verification and the owner's explicit A/B decision remain outstanding. B3 implementation is still
not authorised.

