# ADR-02 — Durable Meeting Proposal Identity

> **STATUS: PROPOSED — NOT APPROVED.**
> This ADR defines how a meeting-originated proposal is identified, versioned and revalidated. It
> does not implement the schema, the extractor or the apply path.
>
> Baseline: `404f418f8ed1e599300df372f5ed923af403be94`
> Related: [`ADR-01`](ADR-01-decision-model.md), [`ADR-03`](ADR-03-review-apply-contract.md),
> [`D-01-D-07-validation-matrix.md`](D-01-D-07-validation-matrix.md).

---

## 1. Context

A B3 proposal must be durable enough to survive:

- a re-run of extraction over the same meeting;
- a restart between extraction and review;
- a meeting edit between extraction and approval;
- a meeting deletion;
- a project freeze;
- two meetings that contain the same action title;
- two items in one meeting that contain the same title;
- a legacy meeting whose items have no durable id.

The existing proposal subsystem (`atlas_action_proposals`) already owns durability, frozen
arguments, status, evidence text, dedupe and the exactly-once `claim()` gate. It knows two
producers: `mission` and `communication`. It does **not** know a meeting.

This ADR chooses between:

- **Extending `atlas_action_proposals`** with meeting source identity; or
- **A separate source-mapping table** joined to proposals.

The recommendation is to **extend the existing table** and correct the B3 dedupe key.

---

## 2. Evidence

### 2.1 The existing proposal table

`atlas_action_proposals` (schema v35, extended v36) has:

| Column | Meaning | Source |
|---|---|---|
| `id` | proposal id | `database.rs:2212` |
| `project_id` | FK to projects | `database.rs:2213` |
| `source_kind` | `mission` \| `communication` | `database.rs:2327`; validated at `proposals.rs:137-151` |
| `commitment_id` | Mission id, or the source communication id | `proposals.rs:141-151` |
| `source_communication_id` | the exact source message | `database.rs:2328` |
| `action_type` | semantic capability | `database.rs:2217` |
| `tool_name` | canonical tool | `database.rs:2218` |
| `tool_args` | **frozen** exact arguments | `database.rs:2219` |
| `reason` | one-line why | `database.rs:2220` |
| `evidence_text` | supporting excerpt, capped at 500 chars | `database.rs:2229`; `proposals.rs:182-186` |
| `target_type` / `target_id` | the canonical row (or empty for a create) | `database.rs:2221-2222` |
| `status` | `pending/approved/applied/denied/failed/expired` | `database.rs:2223`; `proposals.rs:296-336` |
| `dedupe_key` | structural identity, UNIQUE | `database.rs:2224, 2233` |
| timestamps + failure reason | audit | `database.rs:2225-2229` |

The table is durable, backed up (derived coverage), and has a CAS lifecycle:

- `claim`: `pending → approved` (`proposals.rs:296-304`);
- `mark_applied`: `approved → applied` (`proposals.rs:307-315`);
- `mark_failed`: `approved → failed` (`proposals.rs:318-326`);
- `deny`: `pending → denied` (`proposals.rs:329-336`);
- `expire`: `pending|approved → expired` (`proposals.rs:359-367`).

`approveAndApplyProposal` revalidates, claims, executes the frozen arguments through the one
executor with a one-shot, content-bound `createSystemAuthority`, then checks `wasApplied` before
`markApplied` (`actionProposals.ts:265-385`).

### 2.2 The B3 contract today

`b3Proposals.ts` defines:

```ts
interface MeetingProposalSource {
  meetingId: string;
  itemId: string;   // "The item's own id (MeetingItem.id) or a stable item number."
  quote: string;
}
```

and this dedupe key:

```ts
// b3Proposals.ts:145-171
if (kind === 'create_task') return `meeting|${kind}|${normalizeValue(payload.title)}`;
if (kind === 'create_risk') return `meeting|${kind}|${normalizeValue(payload.title)}`;
if (kind === 'create_rfi')  return `meeting|${kind}|${normalizeValue(payload.subject)}`;
// update_task: meeting|kind|targetType:targetId|field=value&...
// record_decision/milestone: meeting|kind|target|text/impact
```

**PROVEN defect V-01:** the key does **not include `meetingId` or `itemId`** for any create kind.
The contract's own test asserts the wrong behaviour:

```ts
// projectIntelligenceB3.test.ts:138-146
const a = proposal({ id: 'prop-a' });                         // meeting-1
const b = proposal({ id: 'prop-b', source: { meetingId: 'meeting-2', … } });
expect(proposalDedupeKey(a)).toBe(proposalDedupeKey(b));     // ← must become NOT equal
expect(result.accepted.map(p => p.id)).toEqual(['prop-a']);
```

Two different meetings with the same action title are **not** the same action. The test must be
inverted, not preserved.

**PROVEN defect V-02:** `validateMeetingProposal` enforces `fieldEvidence` only inside the
`update_task` branch (`b3Proposals.ts:222-237`). A `create_task` carrying a due date or an assignee
can pass with no evidence, even though the contract's header says "a due date, owner or status in an
update must carry its own verbatim `fieldEvidence`" and the mission requires evidence for
consequential values. The rule must apply to every applicable kind that carries a consequential
field.

### 2.3 The item-identity problem (G-04 / V-03)

`meeting_minutes.data.items[]` items have an `id` in the TypeScript type
(`meetingMinutesTypes.ts:29-37`), but not every stored item has one:

- `coerceItem` assigns `id: i.id || \`i-${Math.random()}\`` (`meetingMinutesTypes.ts:396-405`).
  The random id changes on every read for a legacy item.
- Legacy `decisions`/`actionItems` arrays are converted to items with synthetic ids `i-d0`, `i-a0`
  **by array index** (`meetingMinutesTypes.ts:331-352`). These are stable only while the array order
  is unchanged, and they are not persisted until the user saves.
- The dialog's "load previous meeting" deliberately regenerates ids for carried-forward items
  (`MeetingMinutesDialog.tsx:333-335`) — correct for a new meeting, but a reminder that item ids are
  not a global identity.
- `formatMinutesForModel` prints items without ids (`meetingMinutesService.ts:522-593`), so a model
  reading the minutes cannot name a durable item even when one exists.
- `update_meeting_minutes` correctly offers `id`, `itemNo` or 1-based `index` as selectors and
  refuses more than one (`meetingMinutesEdit.ts:152-168, 323-340`). That is the precedent for a
  locator that does not trust a random id.

**Conclusion:** a proposal must never use `coerceItem`'s random id as durable identity. It needs an
app-computed item key plus a stored item reference, and it must read the **raw stored blob**, not
the coerced view.

### 2.4 Other mechanisms inspected

- **Entity links** (`database.rs:362-376`; `operator.rs:579-650`): a generic
  `(from_type, from_id, to_type, to_id, relation, project_id, note)` edge, idempotent on
  re-assertion, listed in both directions. It is the right place for `meeting/item → task|decision`
  provenance, but `entity_link_create` does **not** validate that the endpoints exist or that the
  project matches (`operator.rs:596-609`). The apply path must verify both before writing an edge.
- **Project authority / lifecycle** (`projectLifecycle.ts:223-287`; `projectAuthority.ts:78-110`):
  a fresh row read per check; `canRead` everywhere, `canCreateProposal`/`canApplyMutation` only for
  a manageable project; an unknown lifecycle fails closed. Extraction and apply must both call it;
  a proposal raised while Active must expire if the project is frozen before apply.
- **Existing dedupe infrastructure**: the UNIQUE `dedupe_key` index
  (`database.rs:2233`), `INSERT OR IGNORE` (`proposals.rs:198-214`), the communications producer's
  occurrence-scoped key (`communications/proposals.ts:189-200`), and the artifact action candidate
  key (`actionExtraction.ts:191-193`). B3 should reuse the **shape** (a structural key whose parts
  are identities, not prose) and the terminal-row handling, not copy the communications key.
- **Meeting persistence** (`database.rs:111-142`): `meeting_minutes` has a stable `id`, a nullable
  `project_id`, `data` as a JSON string, and `created_at`/`updated_at`. `meeting_minutes_update`
  replaces the whole `data` blob and sets `updated_at`; there is no per-item table.
- **Meeting read/edit** (`toolExecutor.ts:9435-9885`; `meetingMinutesEdit.ts`): `read_meeting_minutes`
  formats for the model; `update_meeting_minutes` has `baseUpdatedAt`, a re-read and a read-back,
  and selects items by `id`/`itemNo`/`1-based index`. The dialog bypasses the CAS (V-04).

---

## 3. Options

### Option 1 — Extend `atlas_action_proposals` (recommended)

Add meeting-source columns and allow `source_kind = 'meeting'`.

**Pros:**

- one proposal subsystem, one status lifecycle, one `claim()` gate, one apply path;
- the existing UNIQUE `dedupe_key` remains the duplicate boundary;
- evidence, frozen args, target and failure reason are already there;
- listing by project/source/status already exists (`atlas_proposal_list`);
- backup coverage is automatic;
- the proposal card and `approveAndApplyProposal` can be reused with a meeting revalidation branch.

**Cons:**

- schema migration (additive columns);
- `map_proposal`, the Rust struct, the binding, the create validation and the list filters all
  change;
- `evidence_text` is capped at 500 chars; a longer quote needs a deliberate bound or a new column.

### Option 2 — A separate `meeting_proposal_sources` mapping table

Keep `atlas_action_proposals` unchanged; add `meeting_proposal_sources(proposal_id UNIQUE,
meeting_id, item_key, quote, …)`.

**Pros:**

- the proposal table is untouched;
- the source model could later support multiple evidence rows per proposal.

**Cons:**

- **two identities for one proposal** (the proposal's `dedupe_key` and the mapping's source key),
  which must be kept in step;
- every list/claim/apply joins the mapping;
- the proposal still needs `source_kind = 'meeting'` to keep Mission/communication lists separate,
  so the proposal table changes anyway;
- backup/restore ordering gains a second level;
- it invites a second proposal subsystem by another name, the exact pattern the repository's
  history warns against.

**Verdict:** Option 1. A separate mapping is only justified if one proposal must cite multiple
source items/meetings, which B3 does not require.

### 3.1 Tradeoffs

| Axis | Extend the proposal table | Separate source mapping |
|---|---|---|
| Identity owners | one (`dedupe_key`) | two (`dedupe_key` + mapping key), must stay in step |
| Query/claim/apply | one table | join on every path |
| Schema cost | additive columns | new table + FK/ordering |
| Meeting source evolution | columns evolve with the proposal | mapping evolves separately |
| Multi-source evidence | one source per proposal (v1) | natural, but not required |
| Backup/restore | existing table | second-level chain |
| Drift risk | low | medium (two writers, two identities) |
| Fit with the repo's "one proposal subsystem" rule | high | low |

The extension is larger in the table definition but smaller in the number of identities and code
paths. The mapping table would be justified only by a requirement B3 does not have (one proposal
citing several meetings/items as supporting evidence). If that requirement appears, add a
`proposal_evidence` table later; do not pre-build it.

---

## 4. Recommended decision (PROPOSED)

> **Extend `atlas_action_proposals` with a meeting source identity; do not create a separate source
> mapping. Correct the B3 dedupe key to be meeting- and item-scoped. Derive item identity from the
> raw stored meeting blob, never from a random coerced id.**

### 4.1 Schema (PROPOSED, schema v43)

Add to `atlas_action_proposals` (all `NOT NULL DEFAULT ''` unless stated):

| Column | Purpose |
|---|---|
| `source_meeting_id` | canonical `meeting_minutes.id` |
| `source_item_key` | app-computed stable item locator (opaque, bounded) |
| `source_item_ref` | audit locator: `id:<id>` / `no:<itemNo>` / `ord:<n>` / `legacy:decisions:<n>` / `legacy:actionItems:<n>` |
| `source_quote` | the verbatim excerpt used as evidence (bounded; see §4.7) |
| `source_quote_hash` | hash of the normalised quote |
| `source_item_text_hash` | hash of the normalised item text at extraction time |
| `source_meeting_updated_at` | `meeting_minutes.updated_at` observed at extraction (INTEGER, nullable) |
| `source_extraction_version` | e.g. `b3.v1` (prompt + contract version) |

`source_kind` accepts `'meeting'` in addition to `'mission'` and `'communication'`.

Validation in `atlas_proposal_create`:

- `sourceKind === 'meeting'` requires `sourceMeetingId` and `sourceItemKey`;
- `commitmentId` and `sourceCommunicationId` must be empty for a meeting proposal;
- `sourceKind === 'mission'` / `'communication'` keep their existing rules exactly;
- `toolName` is app-mapped from the proposal kind (capability table), never model-chosen;
- `sourceQuote` must be present and its hash must match the supplied quote;
- `sourceItemTextHash` and `sourceMeetingUpdatedAt` are recorded for revalidation;
- `evidenceText` remains the display excerpt; `sourceQuote` is the revalidation source and may be
  bounded to the same 500 chars **at extraction**, with the extractor refusing a longer quote rather
  than silently truncating it (V-08).

### 4.2 Identity semantics

**Meeting identity:** `meeting_minutes.id` (UUID primary key, `database.rs:112`). The title, number
and date are **not** identity: two meetings can share a title/date, and a meeting can be renamed.
A deleted meeting and a new row with the same title are different identities.

**Item identity:** computed by the app from the **raw stored** `meeting_minutes.data`:

1. If the raw item has a non-empty `id` string **and that id is present in the stored blob**, use
   `id:<id>`.
2. Else if the item has a non-empty `itemNo` that is unique among the meeting's raw items
   (normalised: trim, collapse whitespace, case-insensitive), use `no:<normalised itemNo>`.
3. Else use `ord:<1-based index>` and store `source_item_text_hash`. Revalidation refuses if the
   text at that ordinal no longer hashes the same (the item moved or was rewritten).
4. For legacy `decisions[]` / `actionItems[]` arrays, use
   `legacy:decisions:<index>` / `legacy:actionItems:<index>` and store the text hash. If those
   arrays were already converted to `items[]` on save, use rules 1–3 on the items.

**Never** use `coerceItem`'s `i-<random>`; if the only available items are coerced and no raw
locator can be established, the extractor **refuses** that item with a reason. It does not invent
an id.

**Source item reference** records which rule produced the key, so an auditor can see why a proposal
points at an item.

### 4.3 Dedupe key (PROPOSED correction of V-01)

```
meeting|<meetingId>|<itemKey>|<kind>|<targetType>:<targetId|new>|<field>|<valueKey>
```

- `valueKey` is the normalised value that distinguishes a new decision:
  - `create_task` → normalised `title`
  - `create_risk` → normalised `title`
  - `create_rfi` → normalised `subject`
  - `record_decision` → normalised `text`
  - `update_task` → the sorted `field=value` pairs (as today), **plus** the meeting/item scope
  - `milestone_impact` → normalised `impact` (report-only; still scoped)
- The **supersede key** omits `valueKey`:
  `meeting|<meetingId>|<itemKey>|<kind>|<targetType>:<targetId|new>|<field>`.
  A different value for the same item/field supersedes the pending one; a different item or meeting
  does not.
- **A terminal row does not swallow a new decision point.** If the same key already exists with
  `applied`, `denied`, `failed` or `expired`, the extractor must not rely on `INSERT OR IGNORE`
  returning it as if it were pending. A new decision point requires a **changed value** (a
  different key) or a **new meeting record** (a different meeting id); a changed meeting version
  with the same value is a re-assertion, not a new decision, and is reported as "already decided"
  and skipped. This mirrors the communications producer's occurrence-scoped handling
  (`communications/proposals.ts:189-200`), with meeting identity instead of message occurrence.
- **Two meetings with the same title are two proposals.** The contract test must assert inequality,
  not equality.
- **Two items in one meeting with the same title are two proposals.** The item key distinguishes
  them.

### 4.4 Extraction flow (no canonical writes)

1. Resolve the meeting by id (or by the user's named meeting through the existing
   `resolveMinutesTarget`); refuse ambiguity/unknown.
2. Re-read the meeting fresh; require a non-empty `projectId`; read the project; require
   `projectAuthority(project).canCreateProposal` (frozen/closed/unknown refuses).
3. Capture `meetingVersion = updatedAt`.
4. Read the **raw** `data` blob; build the item list with keys/refs/text hashes.
   - If `items[]` is empty, read legacy `decisions[]` / `actionItems[]`.
5. Run the bounded extraction (cloud-only in v1; see open questions).
6. Validate each candidate with the corrected `b3Proposals` contract:
   - quote present in the item text (exact, with a documented whitespace rule);
   - project matches;
   - consequential fields have their own `fieldEvidence` (V-02 fix);
   - hedged statements are report-only;
   - `record_decision` has text; `milestone_impact` has target + impact;
   - creates have a title/subject; updates have a resolved target and at least one field.
7. For each valid candidate, call `atlas_proposal_create` with the meeting source fields, a
   dedupe key per §4.3, and the app-mapped `toolName`.
8. Before creating, query `atlas_proposal_list` by project/sourceKind and the
   `meeting|<meetingId>|<itemKey>` prefix:
   - same key + pending/approved → skip (supporting evidence);
   - same key + terminal → skip, report "already decided";
   - different value for the same supersede key + pending/approved → expire the old with
     "superseded by newer information from the meeting", create the new;
   - source version changed but value same → keep the existing pending proposal; apply-time
     revalidation will check the quote against the current meeting.
9. Write **no** task, decision, entity link or meeting update. The only writes are proposal rows
   and, optionally, one `atlas_activity` semantic event ("meeting proposals extracted").
10. Return a truthful summary: `created`, `skipped`, `superseded`, `rejected` (with reasons),
    `meetingVersion`, `extractionVersion`.

### 4.5 Apply-time revalidation

Before a meeting proposal executes, `revalidateProposal` gets a `sourceKind === 'meeting'` branch
(the current function only knows Mission and communication; `actionProposals.ts:190-249`):

1. Read the proposal's project; require it exists and `projectAuthority(project).canApplyMutation`.
2. Read the meeting by `source_meeting_id`; if missing → expire "the source meeting no longer
   exists".
3. Require `meeting.projectId === proposal.projectId`; if not → expire "the meeting now belongs to a
   different project".
4. Resolve the item by `source_item_key` using the same derivation on the **current raw blob**:
   - key no longer resolvable → expire "the source item no longer exists";
   - `ord:` key and text hash changed → expire "the meeting item changed";
   - quote not present in the current item text → expire "the quoted text is no longer in the
     meeting".
5. For an update kind, re-read the target row; if missing → expire; if the update would be a no-op
   (`diffUpdate`) → expire "already true".
6. For a create kind, re-check the project lifecycle and the create duplicate rule; a task that is
   already represented may be reported as "already exists" rather than created again (see ADR-03).
7. Only then `claim()` and execute.

### 4.6 Versioning

- `source_extraction_version` identifies the contract/prompt that produced the proposal. It is
  recorded, not enforced as a gate; a version mismatch is shown to the user and the proposal is
  revalidated normally.
- `source_meeting_updated_at` is the meeting revision observed at extraction. It is an audit and a
  trigger for revalidation, **not** a hard "must equal" gate: an edit that does not touch the quoted
  item (e.g. a changed attendee) must not invalidate a correct proposal. The hard gate is the quote
  + item locator + text hash at apply time.
- A re-extraction of the same meeting version with the same values is idempotent by dedupe key.
- A re-extraction after a material edit can supersede a pending proposal with a different value.
  A re-extraction after a terminal decision does not resurrect it; the user must make a new decision
  (changed value or a new meeting record).

### 4.7 Bounds and failure behavior

- **Quote length**: cap at 500 characters at extraction; refuse a longer quote with a reason
  (`quote too long for a precise evidence excerpt`). Do not rely on the Rust `evidence_text`
  truncation as the evidence source.
- **Item text**: reuse the existing `formatMinutesForModel`/`MAX` bounds; do not send an unbounded
  meeting blob to a provider.
- **Meeting unreadable / wrong project / frozen / unknown**: refuse extraction; no proposals.
- **Item locator ambiguous** (two identical `itemNo`s and no ids): refuse that item with a reason;
  do not pick one.
- **Quote absent**: reject the candidate; do not propose.
- **Duplicate**: skip/report; do not create a second row.
- **Partial extraction**: valid proposals may be created; invalid ones are reported individually.
  There is no all-or-nothing transaction across proposals.
- **Apply-time stale**: expire with a reason; never write over a changed meeting.
- **Provider failure**: no proposals; return an error; no partial silent set.
- **Terminal key**: `INSERT OR IGNORE` must not be treated as success for a new decision point;
  compare the returned `dedupeKey` and status (`V-07`).

### 4.8 No unintended canonical writes

The extraction path may write:

- `atlas_action_proposals` rows (the proposal store);
- one `atlas_activity` semantic event, if the existing proposal producers do so.

It may **not** write:

- `tasks`, `project_risks`, `rfis`, `project_decisions`;
- `entity_links`;
- `meeting_minutes` (no id stabilisation, no analysis merge, no updated-at bump);
- `project_briefs`, notes or artifacts.

A test must run extraction against a real on-disk SQLite and assert every canonical table's count
is unchanged.

---

## 5. Compatibility impact

| Area | Impact |
|---|---|
| SQLite | Additive v43 columns on `atlas_action_proposals`; no table rewrite. `map_proposal`, the Rust struct, the binding and the create/list commands change. |
| Existing proposals | `source_kind` defaults to `mission`; Mission/communication semantics unchanged. Meeting columns default `''`. |
| Backup / restore | Automatic; the table already exists. Add meeting columns to the drill's proposal assertions. |
| `b3Proposals.ts` | `itemId` becomes `itemKey` + `itemRef` (or `itemId` is redefined); dedupe key changes; fieldEvidence scope changes. Contract tests change; the module is not imported by the executor today, so production risk is contained. |
| Proposal UI | `ProjectIntelligencePanel` is communication-only; a meeting proposal surface is new (or a sibling view). `describeProposal` needs meeting labels. |
| `approveAndApplyProposal` | Needs a meeting revalidation branch; the claim/execute/`wasApplied` half is unchanged. |
| `atlas_proposal_list` | Add `source_kind='meeting'` filter; existing filters unchanged. |
| `writePredicate` / `toolScope` | The new `extract_meeting_proposals` is a side-effect read (like `propose_canonical_records`); `apply_meeting_proposals` must be classified as a write (V-11). |
| Activity | Proposal lifecycle events should use `atlas_activity`, consistent with communications. |

---

## 6. Risks

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| The corrected dedupe key creates duplicates after upgrade | Low | Medium | New meeting proposals only; no existing meeting rows to collide with. |
| Legacy item keys prove unstable | Medium | High | `ord:` + text hash; apply-time revalidation expires rather than misapplies. |
| A meeting edit between extraction and apply applies a stale quote | Medium | High | Re-read + quote/text-hash check at apply; expire. |
| A proposal quote exceeds 500 chars and is silently truncated | Medium | Medium | Refuse >500 at extraction; store the exact quote in `source_quote`; hash it. |
| `source_kind='meeting'` validation accidentally relaxes Mission/communication rules | Low | High | Separate shape validation; keep the existing tests; add a test that a meeting proposal cannot carry a commitment id. |
| A careless tool name is read as a non-write | Medium | High | Name the apply tool and add it to `PREFIXLESS_WRITES` / `KNOWN_READS` deliberately (V-11); guard test. |
| Two meetings with the same title collapse again | Medium | High | The contract test asserts inequality; the key includes meeting id. |
| Extraction writes a canonical row | Low | High | Real-SQLite no-write test; extraction handler has no tool execution. |
| Proposal source columns become a second identity | Low | Medium | One dedupe key; one source row per proposal; no mapping table. |

---

## 7. Acceptance criteria

1. **Meeting identity**: a proposal stores `source_meeting_id = meeting_minutes.id`; changing the
   meeting title/date does not break it; deleting the meeting causes apply-time expiry.
2. **Item identity**: a proposal stores `source_item_key` and `source_item_ref`; a legacy item
   without an id resolves through `no:`/`ord:`; a random coerced id is never stored; two items with
   the same title produce two keys.
3. **V-01**: two meetings with the same action title produce **different** dedupe keys and two
   proposals; the old test is inverted and fails against the old key.
4. **V-02**: a `create_task` with a due date or assignee and no `fieldEvidence` is rejected; a
   `create_task` with evidence passes; `update_task` behavior is unchanged.
5. **Idempotency**: extracting the same meeting twice creates zero new rows; the second run reports
   `skipped`.
6. **Supersede**: a changed value for the same meeting/item/field expires the pending old proposal
   and creates the new one; the old row is `expired` with a reason.
7. **Terminal**: a denied/applied proposal is not resurrected by re-extraction; the result says
   "already decided".
8. **Meeting edit**: an edited item whose quote is gone causes apply to expire, not write; an edit
   elsewhere in the meeting does not invalidate a still-valid quote.
9. **No canonical writes**: extraction against a real SQLite leaves task/decision/risk/RFI/link
   counts unchanged.
10. **Schema**: v43 is additive and re-runnable; a real-database migration drill on a **copy**
    passes; backup/restore preserves meeting proposals.
11. **Tool classification**: `extract_meeting_proposals` is a named read; `apply_meeting_proposals`
    is a write and is visible to the sandbox, review-turn veto, lifecycle gate and claim check.
12. **Evidence**: a quote longer than 500 chars is refused with a reason, not silently truncated.

---

## 8. Owner decisions required

1. **Does the owner accept extending `atlas_action_proposals`** (schema v43) rather than a separate
   mapping table? Recommended yes.
2. **What is the terminal-decision behavior?** Recommended: a denied/applied proposal is final for
   that meeting/item/value; a new decision requires a changed value or a new meeting record.
3. **Should a meeting edit that does not touch the quoted item invalidate a pending proposal?**
   Recommended no; revalidate the quote/item only.
4. **Should `record_decision` metadata (owner/date) be required?** Recommended only when the
   decision text or the meeting states them; never invent.
5. **Is the extraction trigger manual or automatic?** Recommended manual in B3 v1; automatic needs a
   quarantine/approval model (see open questions).
