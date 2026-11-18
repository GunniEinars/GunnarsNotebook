# Independent B3 v1 Contract Acceptance Review

> **STATUS: INDEPENDENT REVIEW - NOT AN APPROVAL, NOT AN IMPLEMENTATION AUTHORISATION.**
>
> **Baseline verified:** `404f418f8ed1e599300df372f5ed923af403be94`
> (`feat(atlas): B2 authorization, isolation and Clear-lifecycle closure`), schema **42**.
>
> **Package reviewed:** `docs/architecture-decisions/b3-v1/` (README + documents 01-11), the parent
> `docs/architecture-decisions/REVISION-RECORD.md`, the retained v1 package and
> `reviews/INDEPENDENT-B3-ARCHITECTURE-REVIEW.md`, and the relevant original source, discovery and
> ADR material.
>
> **Method:** read-only source inspection. No product code, test, schema, migration, database, build,
> installer, native harness, provider call, Settings change, stage, commit or push was performed. No
> file in the proposed owner package was edited. This report is the only file written.
>
> **Evidence labels:** **PROVEN** (read directly in source at the baseline), **INFERRED** (reasoned
> from proved source shape), **NOT VERIFIED** (needs a built binary, native harness, live provider,
> migration drill or runtime test this review did not run).

---

## 1. Verdict summary

| Area | Verdict | One-line reason |
|---|---|---|
| **Gate 1 - Scope integrity** | **PASS WITH REQUIRED CHANGE** | Tasks-only, `create_task`-only, no decision store and no tracker import are consistent; the "no new approval card" wording, the absence of a background-apply guard, and the one-path claim need correction. |
| **ADR-01 - Decision model** | **PASS WITH REQUIRED CHANGE** | Report-only / no table / no import / V-10 containment is the right v1 decision; one "verified" mojibake claim is false, and the V-10 dependency is honesty, not a technical dependency of task-only B3. |
| **ADR-02 - Meeting identity** | **PASS WITH REQUIRED CHANGE - not approvable as written** | The anchor + locator + token direction is right, but three identity rules are internally inconsistent and the item text, offset units and pending-row lifecycle are not implementable as written. |
| **ADR-02 - Persistence / concurrency** | **PASS WITH REQUIRED CHANGE** | The additive-columns + `BEGIN IMMEDIATE` + partial-index approach is sound and consumer-compatible; occurrence validation, promotion collisions, pending reconciliation and the missing card fields must be added. |
| **ADR-03 - Review / apply** | **PASS WITH REQUIRED CHANGE - not approvable as written** | Per-item approval, the one executor and the non-gated allowlist are correct; marker proof, CAS-result handling, throw/crash recovery, sandbox and bulk semantics leave real holes. |
| **Prerequisite matrix P-0...P-17** | **PASS WITH REQUIRED CHANGE** | The set is broadly right and correctly ordered at a high level; P-1/P-4/P-5/P-6/P-13/P-17 need classification or scope corrections, and several tests are missing. |
| **Documentation governance** | **PASS (separate workstream)** | The tool-neutral canon + generated adapters + guard-first design is sound. It is not a B3 runtime dependency and must not be smuggled into the B3 change series. |
| **Owner approval readiness** | **PASS WITH REQUIRED CHANGE** | The A/B/C/D split is the right sign-off surface; it needs the corrections in section 9 and an explicit note that this review is not an approval. |
| **Extraction quality / latency** | **INSUFFICIENT EVIDENCE** | No live provider extraction was run; the package says NOT VERIFIED. This is an acceptance risk, not an architecture blocker. |
| **Native apply / restart / stale-source behaviour** | **INSUFFICIENT EVIDENCE** | No built binary, no migration drill, no real-database copy was used. The source contracts are inspectable; the runtime claims remain NOT VERIFIED. |

**Overall architecture verdict: CONDITIONAL.** See section 9.8 and section 11.

---

## 2. Executive verdict

The package is a substantial and honest correction of the reviewed v1. It fixes the five material
findings the independent review raised: the unsafe tracker import is removed, decisions are
report-only, B3 is task-only, the high-impact exemption is stated truthfully, the identity model is
separated into anchor/locator/token, and the supersede is made atomic. The reuse instinct is correct:
one proposal store, one executor, one authority, `claim()`, `wasApplied()`, the lifecycle gate and
`writePredicate`. Nothing in this review argues for a second subsystem.

The package is **not approvable as written**, for specific and bounded reasons:

1. **Identity lifecycle.** A terminal row with a non-empty `occurrence_id` is allowed by ADR-02
   section 6.1 to produce a new proposal, which contradicts ADR-03 section 11's rule that a retry row
   is not itself retryable. Pending proposals are never reconciled when an item is edited or deleted,
   so normal editing leaves stale cards and re-extraction creates a second anchor. The token/locator
   reconciliation is scoped to the "content anchor" (text hash + quote offset), not to the full
   proposal key, so a changed value can be silently promoted instead of superseded. These are
   identity-contract contradictions, not implementation details.
2. **Evidence persistence.** The card is required to show `certainty` and per-field
   `fieldEvidence`, but the proposed schema has no column for either and the `toolArgs` whitelist
   excludes them. The rule "the app stores the canonical slice" has nowhere to store it.
3. **Apply truth.** The marker path treats a writable `tasks.metadata` field as proof of a write and
   marks applied without verifying the row; the apply ignores the boolean results of `expire`,
   `claim`, `markApplied` and `markFailed`; a throw after a successful write is marked
   `failed/unconfirmed` and is never reconciled because recovery scans only `approved`; and a crash
   before dispatch leaves a terminal row with no retry and with advice to re-extract that will not
   work.
4. **Input semantics.** "Item text" is undefined (topic, content, or both), the structured
   `actionBy` / `dateRequired` columns are absent from the contract, offset units are undefined
   across TypeScript and Rust, and two normalisers are introduced despite the package's own "one
   owner" fact.

None of these requires a new table, a new executor, a new approval engine or a new decision register.
They require the ADR text to be made internally consistent and implementable. That is the
**CONDITIONAL** outcome, not **NO-GO**.

---

## 3. Gate 1 - Scope integrity

### 3.1 What is consistent

| Claim | Result | Evidence |
|---|---|---|
| Canonical apply is limited to `create_task`. | **PASS** | Scope section 3; ADR-03 section 2.1; `MEETING_V1_TOOL_ALLOWLIST = ["create_task"]`. |
| Decisions are report-only and not persisted. | **PASS** | ADR-01 sections 1-2; no `project_decisions` table; no proposal row for a decision. |
| Legacy tracker is never imported as approved truth. | **PASS** | ADR-01 sections 3 and 5; no import; `meetingId` is a note id. |
| Risk/RFI and `update_task` applies are excluded. | **PASS** | Scope section 3; ADR-03 section 2.1; deferred D-5/D-6. |
| No autonomous canonical application is designed. | **PASS at source, with a guard gap** | No background caller of `approveAndApplyProposal` exists; the new meeting upsert will be a new command. The claim relies on the absence of a caller, not on a structural guard. See C-19. |
| Existing proposal/executor/authority infrastructure is reused. | **PASS** | `atlas_action_proposals`, `claim()`, `createSystemAuthority`, `toolExecutor.execute`, `wasApplied()`; no second executor. |
| No alternate approval or write engine is introduced. | **PASS with wording change** | The apply uses the existing path; the meeting review is a new UI surface. "No new approval card" (checklist A1.8) contradicts "a meeting proposal surface listing one card per proposal" (P-11) and the two existing bespoke proposal cards. See C-22. |

### 3.2 Findings

**S-1 (medium). The "one path" claim is conditional on P-3.**
`MeetingIntelligence.createTaskFromActionItem` (`src/renderer/components/project/MeetingIntelligence.tsx:295-307`)
and `MeetingMinutesDialog.createItemTask` / `createTaskFromAtlas`
(`src/renderer/components/meetings/MeetingMinutesDialog.tsx:437-473`) call `task:create` directly.
While they exist, the app has an unguarded meeting-to-task path beside the B3 approval path. The
package says this is a pre-B3 prerequisite and does not redirect; that is correct. The scope text
should state that B3's "one path" claim is **not true until P-3 lands**, rather than implying it is a
property of B3 itself.

**S-2 (medium). No structural guard against a background apply.**
The package says extraction and apply are manual app-owned actions and no loop/JARVIS/Playbook/
Telegram writes. That is true of the current source (only two UI components call
`approveAndApplyProposal`: `ProjectIntelligencePanel.tsx:154` and `AtlasActivitySection.tsx:111`).
Nothing prevents a future background module from calling the new meeting upsert or
`approveAndApplyProposal`. The package's acceptance criteria say "no autonomous trigger", but there is
no guard of the shape used elsewhere in this repository (`loopToolReachability`, `oneAssistant`).
Add a source guard: no file under `autonomousAgent`, `jarvis`, `playbooks`, the Telegram bridge or
the Rust API server may import or call the meeting upsert/apply; only the meeting review surface may
call the meeting apply. See C-19.

**S-3 (low). "Canonical apply" and "proposal write" are correctly separated, but the proposal write
is still a new IPC command.**
This is not an alternate write engine for canonical rows. The text should say plainly: the new
command is a meeting-source **proposal** writer, not a canonical writer, and it is the only meeting
proposal writer. That prevents the next reader from treating it as a second executor.

**S-4 (low). "No decision persistence" is consistent, but the UI must not imply otherwise.**
ADR-01 section 2 and ADR-03 section 3 correctly require the label "Report only - not saved as a
decision". The existing `MeetingMinutesDialog` analysis is ephemeral (D-07) and P-5 labels it. That
is a separate honesty fix, not a B3 dependency, but it must not be omitted from the release notes.

---

## 4. Gate 2 - Meeting identity durability

### 4.1 What the source actually stores

**PROVEN at the baseline:**

- `meeting_minutes` has a stable `id`, a nullable `project_id` (`ON DELETE SET NULL`), a whole-
  document `data` JSON string, flattened `meeting_title`/`meeting_no`/`meeting_date`/`language`,
  and `updated_at` (`src-tauri/src/database.rs:111-142`).
- `meeting_minutes_update` replaces `data` wholesale, recomputes the flat fields, bumps
  `updated_at`, can change `project_id`, and has **no CAS**
  (`src-tauri/src/commands/registers.rs:2132-2161`). `meeting_minutes_delete` hard-deletes the row
  (`:2164-2167`).
- A meeting item is `{ id, itemNo, topic, content, actionBy, dateRequired, isNew }`
  (`src/renderer/components/meetings/meetingMinutesTypes.ts:29-37`). `topic` is a section heading;
  `content` is the full detail; `actionBy` is the responsible party; `dateRequired` is a date or
  free text.
- `coerceMeeting`/`coerceItem` generate `i-<random>` ids at read time and synthesize `i-d{n}` /
  `i-a{n}` for legacy arrays; legacy arrays are not persisted until a save
  (`meetingMinutesTypes.ts:331-379, 396-406`).
- `rawMinutesData` returns the raw blob without coercion
  (`src/renderer/lib/meetingMinutesEdit.ts:249-259`).
- `normaliseMinutesText` lowercases, folds dash variants and collapses whitespace
  (`meetingMinutesEdit.ts:30-36`).
- `formatMinutesForModel` prints `itemNo` + `topic` as a heading, then `content`, then `actionBy` /
  `dateRequired` as metadata (`src/renderer/lib/meetingMinutesService.ts:550-565`).
- `resolveCommunicationDate(text, referenceMs)` exists (`src/renderer/lib/communications/dates.ts:143`).
- `containsHedging` exists (`src/renderer/lib/communications/findings.ts:261`).

### 4.2 Scenario matrix

| # | Scenario | Contract result | Review finding |
|---:|---|---|---|
| 1 | Two identical items in one meeting | Duplicate text without distinct tokens -> `needs_review`, no proposal; distinct `itemNo`/persisted id -> two proposals. | **Sound in principle.** The token rule is precise about `no:`/`id:`, but the "item text" being hashed is undefined and the duplicate-text rule depends on it. See I-1/I-2. |
| 2 | Two different meetings, identical titles/content | Meeting id is in both keys; two proposals. Same-project title collision can still refuse the second task (accepted D-14). | **Sound.** The cross-meeting collapse is fixed. The honest refusal is correctly stated. |
| 3 | Reordering items without changing meaning | `id:`/`no:` unaffected; `ord:` relocates by unique text hash. | **Sound in principle.** For `ord:`, the relocation rule uses the stored hash; it is correct only if the item text definition is fixed and the hash is computed over the same text on both sides. |
| 4 | First save converts synthetic ids into persisted ids | Content anchor unchanged; token `""` -> `id:`; pending row promoted/refreshed. | **Partially sound.** Promotion is the right intent, but the promotion rule is scoped to the "content anchor" and can swallow a changed value (I-3). The save also persists `coerceItem` ids; extraction must not read them before the save (the ADR says this). |
| 5 | Editing an existing meeting item | Hash changes; apply-time revalidation expires; re-extraction creates a new anchor. | **FAIL as written.** The old pending proposal is never expired by re-extraction; it remains a stale card. Normal editing accumulates stranded pending proposals (I-4). |
| 6 | Deleting an item with an outstanding proposal | Locator no longer resolves; apply-time expiry. | **Partially sound.** Safe at apply, but the pending row remains until clicked; no pending reconciliation on review load (I-4). |
| 7 | Retrying extraction | Same key -> `existing`; different value -> supersede; terminal -> terminal. | **Partially sound.** Same-value idempotence works. The terminal/occurrence rule is contradictory (I-5). |
| 8 | Concurrent extraction in two windows | `BEGIN IMMEDIATE` + partial unique index; second call serialises. | **Sound**, subject to the promotion collision and the occurrence validation (I-5/I-6). |
| 9 | Reopening a meeting after restart | Proposals are durable; states and receipts survive. | **Sound in principle.** `certainty` and `fieldEvidence` are not stored, so the card cannot be reconstructed faithfully after restart (I-7). |
| 10 | Approving a stale proposal | Pre-claim and post-claim revalidation; expire on stale. | **Sound in principle**, but the expiry CAS result is not checked and the meeting-date change is not a hard gate for date-bearing proposals (I-8/I-9). |

### 4.3 Identity findings

**I-1 (blocking). "Item text" is undefined.**
ADR-02 section 3.4 defines `normaliseItemText(text)` but never defines which stored field(s) `text`
is. `MeetingItem` has `topic`, `content`, `actionBy` and `dateRequired`; the model-facing format uses
`topic` + `content` and shows `actionBy`/`dateRequired` separately
(`meetingMinutesService.ts:550-565`). A hash/offset/quote over `content` alone would make a task
whose evidence is the section heading unusable; a hash over `topic + content` would change the
offset space. The same ambiguity applies to `actionBy`/`dateRequired`: a meeting's structured owner
and required date are the most authoritative owner/date in the format, but ADR-03 section 2.3/2.4
requires the assignee/date to be evidenced in "the item text" and never mentions these fields.
**Required:** define one canonical `itemText` (recommended: `topic + "\n" + content`, with a
documented rule for empty topic/content), state whether `actionBy`/`dateRequired` are part of it or
separate evidence fields with their own locators, and add a fixture using a real item with all four
fields. Without this, the identity, quote and field-evidence rules are not implementable.

**I-2 (blocking). Structured owner/date would be lost when P-3 retires the direct paths.**
`MeetingMinutesDialog.createItemTask` uses `item.actionBy` in the description and
`item.dateRequired` as the due date (`MeetingMinutesDialog.tsx:453-466`). `MeetingIntelligence`
uses an analysis `assignee`/`dueDate` (`MeetingIntelligence.tsx:295-307`). If P-3 removes both and
B3 only accepts owner/date evidence quoted from prose, a meeting that records the owner in
`actionBy` and the date in `dateRequired` produces a task with no owner/date. That is a functional
regression, not a safety improvement. The contract must either accept those structured fields as
evidence (with a stored canonical value and a source locator) or state the loss explicitly and get
the owner's acknowledgement. See owner input O-3.

**I-3 (blocking). Reconciliation can silently promote a changed value.**
ADR-02 section 5.1 step 3 promotes a pending row with a "different token or no token but the same
content anchor". The "content anchor" is defined in section 3.1 as `item_text_hash + quote_offset`,
which excludes `tool`, `field`, `value` and `occurrence`. For a token-less item (unique text,
ordinal locator), a re-extraction with the **same** item and quote but a **different title**:
- step 2 does not apply (value differs);
- step 3 applies (the pending row has no token, the content anchor matches) and promotes it,
  refreshing the locator/token but not the value;
- the new title is either silently ignored or overwrites the pending row without a supersede
  history, depending on the implementation.
The final sentence of step 3 ("If the resolved item carries a different non-empty token, do not
promote; return conflict") is also ambiguous: the resolved item's token is exactly the one being
adopted. **Required:** scope reconciliation to the **full proposal key except the token/locator**
(`meeting, itemTextHash, quoteOffset, tool, field, value, occurrence`); a different value must take
the supersede path, never the promotion path; two rows with distinct non-empty tokens must never be
merged; rewrite the rule in unambiguous terms. Add tests for a title change on a token-less item and
for a token completion with an unchanged value.

**I-4 (blocking). Pending proposals are not reconciled on normal editing.**
ADR-03 section 10.2 reconciles only `status='approved'` rows. A pending proposal whose item is
edited or deleted is not expired when the meeting review loads; re-extraction computes a new anchor
and inserts a new proposal, leaving the old pending row. The old card is still displayed and can
only fail when clicked. If the review UI filters by current item validity, it becomes a silent
strand. The package's own completion criterion 9 ("edit the meeting ... get truthful
expiry/refresh behaviour") is not met by apply-time expiry alone.
**Required:** add a bounded pending-row reconciliation on review load and/or re-extraction:
- resolve the stored locator; if it resolves to exactly one item whose text hash/quote no longer
  matches -> expire with "the meeting item changed";
- if the locator is gone and the content anchor is gone -> expire with "the meeting item was
  removed";
- if the content anchor moved to exactly one item -> relocate/refresh;
- duplicate/ambiguous -> `conflict`/`needs_review`.
Add tests for edit, delete, re-add with a new id, and reorder. This is the missing half of the
identity contract.

**I-5 (blocking). The terminal/occurrence rule contradicts the retry rule.**
ADR-02 section 6.1 says:

> a different `dedupe_key` with the same `supersede_key`, terminal, **non-empty occurrence** ->
> `created` (an explicit manual retry or the automatic re-raise; insert the new occurrence).

ADR-03 section 11 says:

> A retry row is not itself retryable. If the retry fails, the UI offers no further Retry; the user
> fixes the cause and re-extracts (which sees the terminal retry row and reports "already
> attempted").

The table permits exactly the second retry/re-raise that ADR-03 forbids. It also permits a new
occurrence beside a terminal **`applied`** row (the retry row has a non-empty occurrence), which can
create a second proposal for an already-applied action. The marker normally prevents a second task,
but a marker wiped by another metadata writer, or a title edited after the first task, can defeat
that. The caller also supplies `occurrence_id`; ADR-02 section 8 validates the key fields but not
the occurrence, so a caller can choose an arbitrary occurrence to bypass the terminal rule.
**Required:** make the rule status- and occurrence-specific:
- terminal `applied`/`denied` -> never a new occurrence, whatever the occurrence value;
- terminal `failed` -> a new occurrence only when the incoming occurrence is that failed row's id
  (a deliberate manual retry) and the failure is a proven not-applied (`result_type=''`, no marker);
- terminal `expired` -> a new occurrence only when the incoming occurrence is that expired row's id
  (automatic re-raise), and only after the cause is fixed;
- terminal `failed`/`expired` with an empty incoming occurrence -> `terminal`, no insert;
- any other occurrence -> `terminal`/`conflict`.
Rust must validate the occurrence against an existing terminal row of the same anchor; a caller
cannot invent one. Add tests: applied retry row + re-extract -> no new row; denied + occurrence ->
no new row; failed retry row + second retry -> refused; expired row -> one re-raise, not two.

**I-6 (blocking). Promotion can collide with the existing `UNIQUE(dedupe_key)`.**
Promoting a pending row recomputes `dedupe_key`. If a terminal row already holds that key, the
`UPDATE` fails on `idx_proposal_dedupe` (the unique index). ADR-02 section 6.2 only says a
constraint failure on the partial index is a `conflict`; it does not cover the `dedupe_key` unique
constraint during promotion. **Required:** catch both unique constraints and return a deterministic
`terminal`/`conflict`; never surface a raw SQLite error; add a two-row promotion test.

**I-7 (blocking). `certainty` and `fieldEvidence` have nowhere to live.**
ADR-03 section 3 requires the card to show "the certainty"; ADR-03 sections 2.4/7 require
`fieldEvidence` for `dueDate`/`assignee` and say the app stores the canonical slice. ADR-02 section
7's column list has **no** `certainty` and **no** field-evidence column, and section 8's `toolArgs`
whitelist excludes `fieldEvidence`. After a restart the card cannot show the certainty or the
per-field evidence; the apply cannot revalidate the evidence. **Required:** add explicit storage
(e.g. `certainty TEXT NOT NULL DEFAULT ''` and `field_evidence TEXT NOT NULL DEFAULT '{}'`, or a
documented equivalent) and include it in storage validation, the card, the apply revalidation and the
read-back tests. The extraction prompt in ADR-02 section 9 step 5 must also request the certainty;
today it requests only candidate number, quote, title/description, assignee phrase and date phrase.

**I-8 (blocking). A meeting-date correction does not invalidate a date-bearing proposal.**
The proposal freezes a `dueDate` resolved against the meeting date at extraction. The meeting date is
not part of the anchor, and `source_meeting_updated_at` is only a card notice (ADR-02 section 5). If
the meeting date is corrected (e.g. "next Friday" was resolved against the wrong date), the item
text and quote are unchanged, so the proposal still applies with the old date. That is a
misattribution of a date after a normal edit. **Required:** store the meeting date observed at
extraction; if it changes and the proposal supplies `dueDate` (or date field evidence), expire or
require re-extraction/re-approval. Add a test. (A non-date-bearing proposal can survive.)

**I-9 (high). Offset and quote-length units are undefined across TypeScript and Rust.**
ADR-02 defines `quote_offset` as a "character offset" and the quote as a slice of the normalised
item text; the app (TS) computes candidates and Rust recomputes and rejects a mismatch. JavaScript
`String.prototype` offsets are UTF-16 code units; Rust `.chars()` counts Unicode scalar values; byte
offsets are a third unit. Icelandic is BMP, but a meeting note can contain an emoji or another
astral character before the quote; after that, every offset disagrees and every candidate is refused.
**Required:** define offsets and quote length as Unicode scalar values (or one explicitly chosen
unit), implement the same in TS and Rust, and add a fixture with an astral character and Icelandic
accents. Also state whether the 500-character bound counts scalar values, UTF-16 units or bytes.

**I-10 (high). Two normalisers are introduced.**
The source-fact table in ADR-02 says `normaliseMinutesText` is the one normalisation owner
(`meetingMinutesEdit.ts:30-36`). ADR-02 section 3.4 then defines a new `normaliseItemText` with NFC
and curly-quote folding, and ADR-02 section 4.5 stores a quote under that normalisation. That is a
second owner, exactly the drift this repository's vocabulary modules exist to prevent.
**Required:** extend/replace the existing owner in `meetingMinutesEdit.ts` (keeping its title-matching
behaviour separate if needed), or name the new module as the sole owner and delete the old path from
the extraction/evidence flow. Pin the exact algorithm and a TS/Rust parity fixture.

**I-11 (medium). Legacy locator wording is contradictory.**
ADR-02 section 4.3's table lists `legacy:decisions:<n>` / `legacy:actionItems:<n>` with an "Admitted
when" column, while section 4.4 says a legacy entry "cannot become a task proposal" and section 8.7
refuses a locator that does not resolve to exactly one item. **Required:** state that legacy items
are report-only, are never sent to `atlas_meeting_proposal_upsert`, and `legacy:` is only a defensive
resolution refusal at apply/revalidation; remove "admitted" or rename it "displayed".

**I-12 (low). `occurrence_id`'s column description omits the expired re-raise.**
ADR-02 section 7 says it is "the failed proposal id for a manual retry"; section 3.3/6.1 also use the
expired proposal id for an automatic re-raise. Correct the description.

---

## 5. Gate 3 - Proposal persistence and concurrency

### 5.1 Schema and consumer compatibility

**PROVEN at the baseline:**

- `atlas_action_proposals` v35 (`database.rs:2211-2236`) has `id`, nullable `project_id` with
  `ON DELETE CASCADE`, `commitment_id TEXT NOT NULL`, `mission_kind`, `source_activity_id`,
  `action_type`, `tool_name`, `tool_args`, `reason`, `target_type`, `target_id`, `status`,
  `dedupe_key TEXT NOT NULL UNIQUE`, timestamps and `failure_reason`.
- v36 adds `source_kind` (default `mission`), `source_communication_id` and `evidence_text`
  (`database.rs:2327-2329`).
- `atlas_proposal_create` validates only `mission`/`communication`, accepts a caller-supplied
  `dedupeKey`, truncates `evidence_text` to 500, uses `INSERT OR IGNORE`, then selects by
  `dedupe_key` without a status check (`proposals.rs:133-214`).
- `claim` is `pending -> approved` CAS (`:295-304`); `mark_applied` is `approved -> applied`
  (`:307-315`); `mark_failed` is `approved -> failed` (`:318-326`); `deny` is `pending -> denied`
  (`:329-336`); `expire` is `pending|approved -> expired` (`:359-367`).
- `map_proposal` uses `SELECT *` and named columns (`:94-118`); adding columns with defaults is
  additive. `atlas_proposal_list` supports `source_kind` and an escaped `dedupe_prefix`
  (`:231-290`).
- The generated `AtlasActionProposal` binding has the current fields
  (`src/renderer/lib/bindings/AtlasActionProposal.ts`); `Task.metadata` is `unknown | null`
  (`bindings/Task.ts`).

**Consumer compatibility check (source):**

| Consumer | Current behaviour | Meeting-row compatibility |
|---|---|---|
| `map_proposal` | `SELECT *` + named columns (`proposals.rs:94-118`) | Additive columns with defaults; the struct/mapper must read the new fields; no existing field changes. |
| `AtlasActionProposal` binding | Generated by ts-rs | Regenerate with `npm run gen:bindings`; never hand-edit. Additive. |
| `atlas_proposal_list` | `source_kind` filter; escaped `dedupe_prefix`; limit 1-200 (`proposals.rs:231-290`) | Works for `source_kind='meeting'`, but it cannot scope to one meeting (P-7). |
| `atlas_proposal_create` | Mission/communication only (`proposals.rs:133-151`) | Must refuse `meeting` and point at the new command. |
| `revalidateProposal` | Communication branch, then Mission default (`actionProposals.ts:190-249`) | Needs the meeting branch **before** the Mission lookup (P-12); otherwise it expires as "Mission no longer exists". |
| `approveAndApplyProposal` | Claim, execute, `wasApplied`, mark (`actionProposals.ts:265-385`) | Needs the meeting allowlist, post-claim revalidation, receipts, cancellation and the CAS fixes (ADR-03). |
| `describeProposal` | Mission/communication labels (`actionProposals.ts:419-424`) | Needs a meeting label or the card shows a raw action type. |
| `ProjectIntelligencePanel` | Communication-only loader (`loadCommunicationProposals`) | Keep unchanged; the meeting review is separate. |
| `AtlasActivitySection` | Mission proposals matched by `commitmentId` (`AtlasActivitySection.tsx:94-96`) | Meeting rows have `commitmentId=''`; they will not appear. This is consistent with the separate meeting surface. |
| `assistantSituation` | Counts/lists `sourceKind='communication'` only (`assistantSituation.ts:291-294, 406-412`) | Meeting proposals stay out of the chat situation in v1 (deliberate; the meeting review is the surface). |
| Backup | Derived from `sqlite_master` | The table already exists; add meeting-column assertions to the drill. |
| Hand-over | No decisions in v1 | Nothing to add for decisions; task rows already appear. |

### 5.2 Findings

**P-1 (blocking). The schema is missing the fields the review card and field rule require.**
Same as I-7: `certainty` and `fieldEvidence` are not in the proposed columns. The current
`evidence_text` is a display excerpt truncated to 500 (`proposals.rs:182-186`); it cannot serve as
the per-field evidence or the exact revalidation quote. `source_quote` is the action evidence; the
per-field evidence needs its own storage.

**P-2 (blocking). Occurrence is caller-supplied and unvalidated.**
The new command is described as constructing the keys and refusing caller-supplied key components,
but `occurrence_id` is supplied by the renderer (the retry path needs it). ADR-02 section 8's
validation list does not mention validating the occurrence. **Required:** validate it as in I-5:
empty, or an existing terminal `failed`/`expired` row of the same anchor, never `applied`/`denied`;
construct the new proposal's occurrence from the validated row id. Add a test that a fabricated
occurrence is refused.

**P-3 (blocking). The partial unique index and the terminal rule must be tested together.**
The index `(source_meeting_id, supersede_key) WHERE source_meeting_id <> '' AND status IN
('pending','approved')` is the structural guarantee. It is correct for one actionable row per anchor.
It does not prevent a new pending row beside a terminal row (by design), so the terminal/occurrence
rule is the only guard. Test both: two concurrent upserts for one anchor -> one actionable row; a
terminal `applied` row + an occurrence -> no new actionable row. Verify the bundled SQLite accepts
`IN` in the partial-index predicate; if not, use `status='pending' OR status='approved'`.

**P-4 (high). The `BEGIN IMMEDIATE` transaction and the held mutex.**
`database::execute()` takes the global connection mutex (`database.rs:2997`); the new command must use
the held `MutexGuard`'s own `conn.execute`/`conn.query_row`, never `database::execute` again. The ADR
states this correctly (`N2-10`). Add a two-thread/on-disk test; a re-entrant `database::execute` call
inside the transaction deadlocks the app (the communications precedent).

**P-5 (medium). The migration/downgrade compatibility is not stated.**
The migration is additive and re-runnable. The old binary's `INSERT INTO atlas_action_proposals`
lists explicit columns; extra columns with defaults are fine. The old `map_proposal` uses named
columns; extra columns are ignored. The partial index excludes old rows because
`source_meeting_id` defaults to `''`. Add this to the migration drill and state it: a downgrade to
the old binary must still read/write the table. Also state the schema version is taken at
implementation (43 at this baseline), not reserved.

**P-6 (medium). `commitment_id` is `NOT NULL`.**
The new meeting command must set `commitment_id = ''` (and the other non-null defaults). The ADR does
not say. Add it to the storage contract and test.

**P-7 (blocking). The meeting-scoped listing is not defined.**
ADR-02 section 10 says "the meeting loader passes `meeting`", but `atlas_proposal_list` filters by
`source_kind` only and caps at 200. A project with many meetings would load all meeting proposals
and filter client-side; the review for one meeting would be incomplete at the cap. **Required:**
add a `sourceMeetingId` filter (or use the escaped `dedupe_prefix` with `meeting|<meetingId>|`) and
test a project with more than 200 meeting proposals and one meeting with several. The index
`idx_proposal_meeting(source_kind, source_meeting_id, status)` supports it.

**P-8 (medium). The state transitions are coherent only if the CAS results are checked.**
`pending -> approved -> applied|failed`, `pending -> denied`, `pending|approved -> expired` is
coherent. The existing renderer ignores the `expire`/`claim`/`markApplied` booleans; see Gate 5.
A `markApplied` that fails after a successful write leaves the row `approved` with no receipt;
recovery can only repair it if it scans `approved` and the marker exists. Make the transition result
part of the contract, not an implementation detail.

**P-9 (low). The proposal row has no `certainty` index/filter.**
The review may want to filter by certainty or hide `hedged`. If the column is added, decide whether
an index is needed; a meeting review list is small. Not a blocker, but decide now so the card query
is not written against a missing field.

---

## 6. Gate 4 - Approval and write authority

### 6.1 What is verified

| Claim | Result | Evidence |
|---|---|---|
| `approved-proposal` is exempt from the high-impact card. | **PROVEN** | `originRequiresHumanApproval` returns true for `chat`, `autonomous`, `playbook`, `workflow-rule`, not `approved-proposal` (`humanApproval.ts:138-149`); the executor's `mustApprove` is false for that origin (`toolExecutor.ts:4716-4731`). |
| `create_task` is not in `GATED_APPROVAL_TOOLS`. | **PROVEN** | The set is `folder_delete`, `folder_write_file`, `folder_create_directory`, `publish_artifact` plus `delete_` (`humanApproval.ts:65-78, 103-127, 118-127`). |
| The apply uses `createSystemAuthority({subsystem:'approved-proposal', projectId, tools:[toolName], oneShot:true, boundArgs:args})`. | **PROVEN** | `actionProposals.ts:294-319`; `createSystemAuthority` is `mutationAuthority.ts:296-317`; `authorizeMutation` enforces tool scope, project binding, canonical args and one-shot (`:742-876`). |
| The executor re-checks the project inside `create_task`. | **PROVEN** | `resolveTargetProject`/`projectAuthorityRefusal` (`toolExecutor.ts:3112-3141, 5125-5130`). |
| `wasApplied()` is the success predicate. | **PROVEN** | `toolOutcome.ts`; `actionProposals.ts:323`. |
| The `create_task` handler returns `metadata.createdId`. | **PROVEN** | `toolExecutor.ts:5239-5244`. |
| `task_get` exists and returns metadata. | **PROVEN** | `main.rs:576`; `entities.rs:919`, `map_task_row` reads metadata at `894-915`. |

### 6.2 Findings

**A-1 (blocking). The marker is a writable field, not proof.**
ADR-03 section 7 step 7: "Look up a task whose `metadata.meetingProposalId === proposal.id`: exactly
one -> `markApplied` with that row as the receipt; do not create." The marker is stored in
`tasks.metadata`, which is written by any `task:create` (`entities.rs:855-858`) and can be replaced
by `task:update` (`entities.rs:1151`). A forged/edited marker on an unrelated task would consume the
approval and mark it applied without creating anything, and a marker row whose title/assignee/date
no longer match the approved values would be recorded as the receipt. The proposal id is random and
not exposed to the model, so the practical risk is low, but the contract calls a writable field
"proof". **Required:** verify provenance, not just the marker string:
- the marker row's project equals the proposal's project;
- its `createdAt` is at/after the proposal's `approvedAt` (or the proposal `createdAt` when the row
  is found pre-claim);
- it matches the approved title/assignee/due date as of creation; if the title was edited later,
  report "already applied; the task has been edited since" and keep the receipt, not a failure;
- never mark applied solely from a writable field.
Add a forged-marker and an edited-title recovery test.

**A-2 (blocking). The `expire`/`claim`/`markApplied`/`markFailed` CAS results are ignored.**
The current apply calls `ipc.atlasProposal.expire(...)` and returns `expired` regardless of the
boolean (`actionProposals.ts:275`), calls `claim` and says "already approved" on false (`:280`),
and calls `markApplied` without checking (`:353`). `markFailed` is best-effort. A failed transition
can be reported as the state it failed to reach; a failed `markApplied` after a real write leaves no
receipt. ADR-03 section 7/8 does not require checking these results. **Required:** check every
transition, re-read the row on claim false and report its actual status, and make a failed
`markApplied` a truthful "written but unconfirmed" receipt (with the known row id) rather than
silence. Add fault injection for each transition.

**A-3 (blocking). The marker path skips the field verification the create path performs.**
Step 7 marks applied from the marker row without the step-12 field checks. If the marker row exists
but the approved due date/assignee was never written (e.g. a partial/old row), the apply still
records success. The same verification (title always; assignee/due date where supplied) must run on
the marker path; a mismatch is an honest "already applied but differs" receipt, not a silent
success. See A-1.

**A-4 (high). Sandbox mode blocks the approved apply; the contract does not say so.**
The executor's sandbox gate blocks every write when `aiTrustLevel === 'sandbox'`, before the handler
and regardless of origin (`toolExecutor.ts:4488-4500`). The apply uses `aiSource:'atlas'`; a human
approval does not bypass the sandbox. If the user is in sandbox mode, the apply claims the proposal
and then gets a refusal; the contract's `wasApplied=false` path marks it failed, so the user cannot
apply it after switching to Supervised without a retry. **Required:** pre-check sandbox before
claim, leave the proposal `pending`, and return a UI message "Sandbox mode blocks AI writes; switch
to Supervised". Alternatively, explicitly state that B3 apply is unavailable in sandbox and do not
consume the proposal. Add a test. Do not weaken the sandbox gate.

**A-5 (high). Bulk selection is not clearly "per-item" human approval.**
ADR-03 section 4 defines "Approve selected" as a client-side loop over N proposals. A single click
can approve N items the user selected, without opening each card. The mission's standard is
"per-item human approval" and "no implicit approval through bulk selection". The contract's answer
(N individual claims/receipts/partial failure) is good for write semantics, but it does not prove
each item was reviewed. **Required:** either (a) defer bulk to v2 and ship per-card approval only,
or (b) require the user to have expanded/seen each selected card and show a confirmation list of
each item's quote and frozen fields before the loop. Add a native test that a selected-but-unopened
item cannot be approved in one click. See owner input O-4.

**A-6 (medium). "The existing proposal card" is ambiguous.**
There are two bespoke proposal cards: `ProjectIntelligencePanel.tsx` (communication-specific) and
`AtlasActivitySection.tsx` (Mission-specific). Neither is a shared component. P-11 says the meeting
review will list "one card per proposal". The package's "reuse the existing proposal card" is not
true as written. **Required:** state that the meeting review renders its own per-item card through
the same `approveAndApplyProposal`/`claim`/executor path, and clarify checklist A1.8 as "no new
approval mechanism", not "no new UI card". Alternatively, extract a shared `ProposalCard` first
(a separate small refactor) and use it in all three surfaces. Do not build a second approval engine.

**A-7 (medium). The apply's audit identity still says `mission-proposal`.**
`actionProposals.ts:296` sets `sessionId: 'mission-proposal'` for every proposal. A meeting apply
will be recorded under a Mission-flavoured session; the `correlationId` gains `meeting:<id>` (P-12),
but the session id is misleading. Set a meeting-specific session id (or a neutral
`approved-proposal`). Audit-only, not an authority issue.

**A-8 (high). The one-shot authority is correct, but the allowlist test should be stronger.**
The package's test is "no allowed tool is in `GATED_APPROVAL_TOOLS`". The stronger invariant is:
`originRequiresHumanApproval('approved-proposal') === false` (a constant) **and**
`requiresHumanApproval(tool, args) === false` for every allowlisted tool **and** the apply refuses a
tool not in the allowlist before claim. The first is the actual reason the card is bypassed; the
second is the v1 safety condition. Add all three.

---

## 7. Gate 5 - Failure and idempotency

### 7.1 Scenario matrix

| # | Scenario | Contract result | Review finding |
|---:|---|---|---|
| a | Executor throws before writing | `markFailed` with `result_type='unconfirmed'`; no retry. | **Safe but lossy.** The row is terminal; the action is lost; see F-4. |
| b | Executor writes successfully, then throws | `markFailed` with `result_type='unconfirmed'`; the task exists. | **FAIL as written.** Recovery scans only `approved`, so the marker is never read; the write has no receipt; re-extraction is blocked by the terminal row. See F-1. |
| c | App crashes after writing, before receipt | Row stays `approved`; recovery finds the marker and marks applied. | **Sound**, subject to marker provenance (A-1), title-edit branch (F-2), and the 10-minute bound. |
| d | `claim()` succeeds but execution never starts | Row `approved`; recovery finds no marker and marks `failed/unconfirmed`; no retry. | **Safe but lossy.** Re-extraction returns terminal; the advice to re-extract is wrong. See F-4. |
| e | Two concurrent apply attempts | `claim` CAS: one wins; the other reports already approved. | **Sound.** The loser's message may say "already approved" even for denied/expired; re-read the row (A-2). |
| f | User cancels while apply is in progress | Before claim: stays pending. After claim/before dispatch: failed with `result_type=''`, retryable. Dispatched: settles. | **Sound in principle**, but the apply has no sandbox/pre-dispatch distinction and does not check the transition results (A-2/A-4). |
| g | User edits the resulting task | P-17 preserves the marker; recovery finds it. | **Partially sound.** Recovery requires a title match; an edit breaks it. See F-2. |
| h | `EditTaskDialog` replaces task metadata | P-17 merges `{...task.metadata, attachments}`. | **Correct for that caller.** Audit all task metadata writers, not only the dialog (F-3). |
| i | Manual retry after an uncertain result | Only `failed` + `result_type=''` + empty occurrence + no marker is retryable; a throw/unconfirmed is not. | **Safe but leaves an action lost.** See F-4. |
| j | Source meeting changed/deleted during apply | Pre-claim and post-claim revalidation; stale -> expire; unreadable -> fail closed. | **Sound**, except the meeting-date change (I-8) and the CAS results (A-2). |

### 7.2 Findings

**F-1 (blocking). A proven write after a throw has no receipt and no recovery.**
ADR-03 section 7 step 10 marks `failed` with `result_type='unconfirmed'`. Section 10.2 reconciles
only `status='approved'`. If `task:create` succeeded and the handler then threw, the task exists with
`metadata.meetingProposalId`, but the proposal is terminal `failed/unconfirmed` and no receipt names
the task. The package's requirement "all applied writes have durable receipts" is false for this
path. **Required:** on a throw, do a bounded marker lookup; if exactly one marker row proves the
write, record `result_id` (and `result_type='task'` or an explicit `unconfirmed` receipt) without
re-executing, and label it "a task exists; the apply was not confirmed". Either add a
`failed/unconfirmed -> applied` reconciliation (marker-proven, no re-execution) or keep the row
failed with the known row id and a truthful label. Do not auto-retry.

**F-2 (blocking). Recovery's "matching project and title" breaks on a normal edit.**
ADR-03 section 10.2 step 3: "exactly one marker row, matching project and title -> `markApplied`;
no marker row -> failed; more than one -> failed." If the user edited the task title after the
write, exactly one marker row exists but it no longer matches the title, so none of the three
branches is defined. If the implementation treats it as "no marker", a real write is reported as
unconfirmed; if it treats it as "more than one", it is worse. **Required:** the marker id + project
is the proof; a title/assignee/date difference is "already applied; the task has been edited since",
recorded with the row id, not a failure. Add a recovery-after-edit test.

**F-3 (high). P-17 is narrower than the marker's threat surface.**
`EditTaskDialog.tsx:235` is the known bare-`metadata` caller. `CreateTaskDialog` also sends
`metadata` on create and on an attachment update (`CreateTaskDialog.tsx:233, 246`), but for a **new**
task with no marker, so it is harmless today. A model-driven `update_task` with `metadata: {}` would
also replace the marker if the tool schema/handler ever passes it. The package's test is a source
guard on the dialog; the requirement should be a repo-wide audit: every `task:update` caller either
omits `metadata` (preserved) or merges it. Add a source guard/test for the shape, not only the one
file.

**F-4 (blocking). A crash before dispatch loses the action and the advice is wrong.**
`claim()` succeeds, the process dies before `execute`. Recovery finds no marker and marks
`failed/unconfirmed`; ADR-03 section 11 says a `failed` row with `result_type='unconfirmed'` is not
retryable, and section 11 tells the user to "inspect the project and re-extract only after
confirming no row exists". Re-extraction will see the terminal row and return "already
attempted" (ADR-02 section 6.1), so re-extraction cannot recover it. The action is lost, and the
guidance says otherwise. **Required:** choose one and write it:
- **(a) Safe retry:** if the marker lookup proves no task carries the proposal id, and P-17 plus the
  repo-wide metadata audit makes the marker reliable, allow a **manual** retry for
  `failed/unconfirmed` with no marker; a fresh human approval is still required. This is not an
  automatic retry and cannot duplicate if the marker check is sound.
- **(b) Honest loss:** keep it terminal, state "the action was not started; B3 cannot re-raise it;
  create the task manually" in the UI, and remove the incorrect "re-extract" advice.
Do not leave the current advice in place. Add a crash-before-dispatch test for whichever rule is
chosen.

**F-5 (high). The 10-minute approved reconciliation has no in-flight exclusion.**
A second review load can reconcile an `approved` row that is still executing if the write takes
longer than 10 minutes (a generic P-7 non-meeting operation; a `create_task` is fast). The
reconciliation marks it failed while the executor later tries `markApplied`; the CAS fails and a real
write is left failed. **Required:** an in-process in-flight set (per proposal id) that reconciliation
skips, or a longer/operation-specific bound, and a test with a simulated slow handler. For meeting
`create_task`, 10 minutes is ample; for the generic fix, do not rely on the clock alone.

**F-6 (medium). The title-duplicate backstop is best-effort and not concurrency-safe.**
`create_task`'s duplicate check is exact + fuzzy over open tasks, scoped to the project, and a
`task:list` failure falls through to create (`toolExecutor.ts:5165-5222`). Two different proposals
with the same title, applied concurrently, can both list before either creates and both create. The
marker is per proposal and cannot prevent this. The package accepts the two-meetings-same-title
limitation (D-14) but does not state the concurrency case. **Required:** either serialize applies per
project (a simple in-process mutex) or state the residual risk and add a test. This is not a reason to
change the global title rule.

**F-7 (medium). `markApplied` must be the same CAS as the receipt.**
ADR-03 section 8 says the receipt is written "in the same CAS `approved -> applied`". Good. The
implementation must pass the result fields into that one UPDATE, not write them in a second call
after the status flips; a crash between the two would leave an applied row with no receipt. Add a
test that a result-write failure leaves the row `approved` (or fails the whole transition), not
applied without a receipt.

---

## 8. Gate 6 - Prerequisites P-0...P-17

For each: **necessary?**, **order**, **class**, **scope**, **tests**, **independent verification**.
The package's own matrix is the base; this table records the independent judgement and the changes.

| ID | Necessary for B3 v1? | Class (review) | Order | Scope / test / verification assessment |
|---|---|---|---|---|
| **P-0** Owner approval | Yes | Decision | 0 | Correct. A/B/C/D separation is right. No code. |
| **P-1** Contain V-10 | **Yes as a P0 safety fix; not a technical dependency of task-only B3** | **Pre-B3 safety, blocking if the app-wide "decisions are not written" claim is made** | 1 | The deferred writer is real: `create_note` schedules `processMeetingNoteWithAI` after 45-60 s (`toolExecutor.ts:5472-5529`), which writes the tracker/brief/counts (`aiIntegration.ts:76-119`). It does not write `tasks`, so it cannot corrupt the B3 task pipeline. It does contradict a meeting review that says decisions are report-only. Keep it first; correct the false mojibake claim (C-23). Tests (a)-(e) are right; the fake-timer test must use the correct Icelandic keywords. |
| **P-2** `assignedTo` -> `assignee` | Yes while the direct path exists; subsumed by P-3 | Pre-B3 | 2 (or with P-3) | `MeetingMinutesDialog.tsx:444` sends `assignedTo`; `entities.rs:777-780` reads `assignee`. The test is right. If P-3 lands first, P-2 is a source guard only. State that P-3 subsumes it. |
| **P-3** Retire direct `task:create` meeting paths | **Yes** for the one-path claim | Pre-B3 | 2 | `MeetingIntelligence.tsx:295-307` and `MeetingMinutesDialog.tsx:437-473`. Removing them is right; do not redirect through the executor (that would be a second path). The B3 replacement must preserve the structured `actionBy`/`dateRequired` intent (I-2). Test: no `task:create` in the meeting components; native page has no direct create. |
| **P-4** `apply_` write classification | **No for v1** (no apply tool), useful future hardening | **Optional pre-B3 hardening, not a blocker** | with the future apply, or now | `writePredicate.ts:78-136` has no `apply_`; `apply_workflow_proposals` is explicit. Adding `apply_` is cheap and safe, but V-11 is N/A while no apply tool exists. Do not make it a gate. The test is right. |
| **P-5** Report-only label in the dialog | Honesty fix, not a B3 runtime dependency | **Pre-B3 honesty (parallel)** | 1-2 (parallel) | `MeetingMinutesDialog.tsx:181, 417-490` keeps `atlasAnalysis` in state and does not persist it. Labeling it is right. It is not a technical blocker for task-only B3. |
| **P-6** Pure contract corrections | Yes, but it is **B3 design/code**, not a pre-B3 live correction | **B3 design (S2)**, approved under B, not a C2 implementation gate | 3 | `b3Proposals.ts` is production-unwired. Correcting it first is good test-first design. The package's C2 ("P-1...P-7 passed before implementation is authorised") blurs the B/C boundary: P-6 is code, while C2 requires it before implementation is authorised. Reclassify. Tests are good; add I-1/I-3/I-7/I-9/I-10 cases. |
| **P-7** Generic apply corrections | **Yes** | Pre-B3 reliability (affects existing Mission/communication) | 3 | `actionProposals.ts:265-385`; the catch at 381-384. Fix throw -> `markFailed`, reconciliation, read-back, cancellation, result params. Add the CAS-result checks (A-2), sandbox pre-check (A-4), marker provenance (A-1), throw-after-write receipt (F-1), title-edit branch (F-2), crash-before-dispatch decision (F-4), in-flight exclusion (F-5). Independent verification required. |
| **P-8** Meeting storage | **Yes** | B3 | 4 | Additive columns/indexes, Rust validation, atomic upsert. Add certainty/field evidence (I-7), occurrence validation (I-5/P-2), pending reconciliation (I-4), promotion collision (I-6), meeting-scoped listing (P-7), `commitment_id=''` (P-6), downgrade note (P-5). Tests in the matrix are good but miss these. |
| **P-9** Task idempotency/receipts | **Yes** | B3 | 7 (after P-17) | Marker injection, lookup, read-back, `result_*`. Add marker provenance (A-1/A-3), markApplied CAS (A-2/F-7), throw-after-write (F-1), title-edit recovery (F-2), per-project serialization or residual risk (F-6). |
| **P-10** Extraction | **Yes** | B3 | 5 | Raw read, app identity, proposals only. Add item text/structured fields (I-1/I-2), offset units (I-9), normaliser owner (I-10), certainty prompt (I-7), meeting-date snapshot (I-8), local mode definition (owner input). Tests are good; add those cases. |
| **P-11** Review UI | **Yes** | B3 | 8 | Per-item, bulk loop, receipts, report-only. Add bulk semantics (A-5), card reuse (A-6), sandbox message (A-4), stale pending cards (I-4), certainty/field evidence display (I-7). Native test required. |
| **P-12** Revalidation branch | **Yes** | B3 | 6 | Meeting branch before the Mission lookup; `describeProposal`; correlation. Add pending reconciliation (I-4), meeting-date change (I-8), meeting-scoped listing (P-7). Tests are good. |
| **P-13** Docs guard/facts | **No runtime dependency** | **Separate workstream** | parallel | The guard is valuable; it must fail on today's stale facts. It must not block B3 implementation. The package already says separate; keep it out of C. Its guard is not a substitute for the B3 tests. |
| **P-14** D-01/D-01b history | No | Separate | — | Correctly deferred. No demonstrated B3 dependency. |
| **P-15** V-04 meeting dialog CAS | No for B3 apply; a real data-loss risk | Separate | — | Apply revalidation protects the proposal, not the meeting content. B3 makes concurrent editing more likely; add a UI warning/serialization, but do not bundle. Revisit before extraction and the editor are used concurrently. |
| **P-16** D-05 Playbook | No | Separate | — | Quarantined; no B3 path. |
| **P-17** Preserve task metadata | **Yes** | B3 (small; can land earlier) | 6-7, before P-9 | `EditTaskDialog.tsx:235`; `entities.rs:1151`. The merge is right. Audit all metadata writers (F-3); add a repo-wide source guard, not only the dialog. |

### 8.1 Prerequisite conclusions

- **Correctly ordered:** P-0 -> P-1/P-3 -> P-6 -> P-7 -> P-8 -> P-10 -> P-12 -> P-17 -> P-9 -> P-11.
  P-2 is subsumed by P-3; P-5 can run in parallel; P-4 is optional; P-13/P-14/P-15/P-16 are separate.
- **P-1 is a genuine P0** but its B3 dependency is app-wide honesty, not task-pipeline correctness.
  The owner should decide whether it blocks B3 or is an independent P0 (recommend: block, because the
  meeting review's "decisions are not saved" claim is otherwise false for the app).
- **P-6 is misclassified as pre-B3 in a way that blurs the B/C boundary.** It is the B3 contract
  itself. The C2 gate must not require B3 code before C is signed; either treat P-6 as a design
  artifact approved under B, or move it into B3 Phase 1 and exclude it from C2.
- **P-4/P-5/P-13/P-14/P-15/P-16 must not become implementation blockers** without a demonstrated
  dependency. P-4 is future hardening; P-5 is honesty; P-13 is documentation; P-14/P-15/P-16 are
  separate reliability tracks.
- **P-17 is not optional** for the marker durability. It is small and should land before P-9 relies
  on the marker.

---

## 9. Gate 7 - Owner approval readiness

### 9.1 Contract verdicts

| Contract | Verdict | Condition |
|---|---|---|
| Scope statement | **PASS WITH REQUIRED CHANGE** | One-path claim conditional on P-3; "no new approval card" wording; background-apply guard. |
| ADR-01 decision model | **PASS WITH REQUIRED CHANGE** | Report-only/no table/no import/V-10 containment stands; correct the mojibake evidence; state the V-10 dependency honestly. |
| ADR-02 identity | **PASS WITH REQUIRED CHANGE - not approvable as written** | I-1...I-11: item text, structured fields, reconciliation scope, pending lifecycle, terminal/occurrence, promotion collision, certainty/field evidence, meeting-date change, units, normaliser, legacy wording. |
| ADR-02 persistence | **PASS WITH REQUIRED CHANGE** | Certainty/field evidence columns, occurrence validation, meeting-scoped listing, promotion collision, `commitment_id`, downgrade note. |
| ADR-03 apply | **PASS WITH REQUIRED CHANGE - not approvable as written** | Marker provenance, CAS results, throw-after-write, title-edit recovery, crash-before-dispatch, sandbox, bulk, card reuse, audit session id. |
| Prerequisites | **PASS WITH REQUIRED CHANGE** | Reclassify P-4/P-5/P-6/P-13/P-17; P-3 subsumes P-2; add the missing tests. |
| Documentation governance | **PASS (separate)** | Tool-neutral canon, generated adapters, guard first; not a B3 runtime gate. |
| Owner checklist | **PASS WITH REQUIRED CHANGE** | Add the corrections and a "this is not an approval" note; separate A/B/C/D is right. |

### 9.2 Exact corrections required before owner approval

These are contract-text corrections (or contract-level tests) that must be written into the package
and re-reviewed before the owner signs A.

**C-1 - Terminal/occurrence rule (blocking).**
Rewrite ADR-02 section 6.1 and ADR-03 section 11 as one status-specific rule. Never create a new
occurrence beside `applied` or `denied`; allow a new occurrence for `failed` only with
`result_type=''`, no marker, and the incoming occurrence equal to that failed row's id; allow
`expired` re-raise only with the expired row id; empty occurrence beside a terminal row is
`terminal`; any other occurrence is refused. Validate the occurrence in Rust against the existing
row. Add the tests in I-5.

**C-2 - Reconciliation scope (blocking).**
Scope ADR-02 section 5.1's token/locator reconciliation to the full proposal key except the
token/locator (`meeting, itemTextHash, quoteOffset, tool, field, value, occurrence`). A different
value must supersede, not promote. Never merge two rows with distinct non-empty tokens. Rewrite the
ambiguous final sentence. Add a token-less title-change test and a token-completion test.

**C-3 - Pending-row reconciliation (blocking).**
Add to ADR-02 section 5 / ADR-03 section 10.2: on review load and after re-extraction, reconcile
pending rows against the current raw meeting. Expire a row whose locator resolves to one item with a
changed hash/quote; expire a row whose locator and content anchor are gone; relocate a row whose
content anchor moved to exactly one item; conflict on ambiguity. Add edit/delete/re-add/reorder
tests. This is the "no stranded card" guarantee.

**C-4 - Item text and structured fields (blocking).**
Define the canonical `itemText` (recommended `topic + "\n" + content`, with a documented empty
handling), the canonical meeting-date source, and whether `actionBy`/`dateRequired` are part of the
text or separate evidence fields with their own locators. Add a real-item fixture. Update the
extraction prompt and the field-evidence rule.

**C-5 - One normaliser (blocking).**
Extend/replace `normaliseMinutesText` as the one owner, or name the new module as the sole owner and
remove the old path from extraction/evidence. Pin the exact algorithm. Add a TS/Rust parity fixture.

**C-6 - Offset and length units (blocking).**
Define `quote_offset` and the 500-character quote bound in Unicode scalar values (recommended);
implement the same in TS and Rust; add an astral-character + Icelandic fixture.

**C-7 - Certainty and field evidence storage (blocking).**
Add `certainty` and `field_evidence` (or a documented equivalent) to the proposal row; include them
in the storage validation, the card, the apply revalidation and the read-back tests. Add the
certainty request to the extraction prompt. Add a restart test.

**C-8 - Meeting-date change (blocking).**
Store the meeting date observed at extraction. If it changes and the proposal supplies a date (or
date field evidence), expire or require re-extraction/re-approval. Add a test.

**C-9 - Marker provenance (blocking).**
Verify the marker row's project, creation/approval time and approved fields; a title/assignee/date
edit is "already applied, edited since", not a failure. Never mark applied solely from a writable
`metadata` field. Add a forged-marker and edited-title recovery test.

**C-10 - CAS-result truth (blocking).**
Check `expire`, `claim`, `markApplied` and `markFailed`; re-read on claim false and report the actual
status; a failed `markApplied` after a write is "written but unconfirmed" with the row id, not
silence. Add fault injection for each transition.

**C-11 - Throw-after-write receipt (blocking).**
On a throw, do a marker lookup and record the known row id/receipt (or add a marker-proven
`failed/unconfirmed -> applied` reconciliation without re-execution). Do not leave a real write
without a receipt. Add the test.

**C-12 - Recovery after an edit (blocking).**
Remove the "matching project and title" requirement as the proof; the marker id + project is the
proof. Record the edited-since outcome. Add the test.

**C-13 - Crash-before-dispatch (blocking).**
Choose and write one: a safe manual retry for a proven no-marker `failed/unconfirmed` (with P-17 and
the repo-wide metadata audit), or an honest loss with a manual path and no "re-extract" advice.
Add the test.

**C-14 - Sandbox (high).**
Pre-check sandbox before claim; leave the proposal pending; tell the user to switch to Supervised.
Do not weaken the sandbox gate. Add a test.

**C-15 - Bulk/card semantics (high).**
State that the meeting review renders its own card through the same function; either defer bulk or
require each selected item to have been seen/confirmed. Clarify checklist A1.8 as "no new approval
mechanism". Add a native test.

**C-16 - Legacy/occurrence/promotion wording (medium).**
Fix the legacy "admitted" wording (I-11); correct the `occurrence_id` description (I-12); catch the
`UNIQUE(dedupe_key)` collision during promotion and return a deterministic disposition (I-6).

**C-17 - Meeting-scoped listing (medium).**
Add a `sourceMeetingId` filter (or the escaped dedupe prefix) and test a project with more than 200
meeting proposals. The review must not be silently truncated.

**C-18 - Migration/downgrade and `commitment_id` (medium).**
State old-binary compatibility (extra columns with defaults, old INSERT column list, partial index
ignores `''`) and add it to the drill. Set `commitment_id=''` for meeting rows. State the schema
version is taken at implementation.

**C-19 - Background-apply guard (medium).**
Add a source guard that no autonomous/JARVIS/Playbook/Telegram/API path imports or calls the meeting
upsert or `approveAndApplyProposal`; only the meeting review surface may. Keep `create_task` in the
autonomous whitelist for ordinary task creation, which is a different action.

**C-20 - P-17 scope (high).**
Audit every `task:update` caller that sends `metadata`; the merge must be the rule, not one file.
Add a repo-wide source guard/test.

**C-21 - Prerequisite classification (medium).**
Reclassify P-4 (optional), P-5 (honesty/parallel), P-6 (B3 design, not a C2 gate), P-13 (separate),
P-17 (required), P-2 (subsumed by P-3). Do not make unrelated debt a blocker.

**C-22 - Scope wording (low).**
Replace "no new approval card" with "no new approval mechanism"; state that the meeting review is a
new UI card that calls the one apply path.

**C-23 - Evidence correction (required).**
ADR-01 section 4.1, 09 N2-16 and 11 section 5 claim the Icelandic keywords in the `create_note` gate
are mojibake. They are not: the source is valid UTF-8 `mötun`, `viðtök`, `atkvaði`, `aðgerð`
(`toolExecutor.ts:5475-5484`; the review's own trace at line 767 also shows them correctly). Correct
the claim. P-1 remains valid for the timer/approval reasons. The separate mojibake in
`cloudConsent.ts`/`agent.ts` (D-10) is a different finding.

### 9.3 Decisions ready to approve

The following architecture decisions are sound and can be approved **once the corrections above are
written into the text** (A is conditional on the corrected text, not on this review):

1. **Tasks only**; tasks are the only canonical apply target.
2. **`create_task` only**; `update_task` deferred.
3. **Decisions report-only**; no `project_decisions` table; no decision proposal row; no import.
4. **Legacy tracker untrusted**; no import; data left in place.
5. **No Risk/RFI/submittal/CO/milestone apply.**
6. **No autonomous/timer/JARVIS/Playbook/Telegram application.**
7. **Reuse** `atlas_action_proposals`, `claim()`, `createSystemAuthority`, `toolExecutor`,
   `wasApplied()`, the lifecycle gate and `writePredicate`; no second engine.
8. **Per-item approval**; no edit-before-approve; bulk = N individual applications (subject to
   C-15).
9. **High-impact truth:** `approved-proposal` is exempt; v1 is safe because the allowlist is
   non-gated; a test must fail if a gated tool is added.
10. **Additive schema**, next free version, derived backup coverage, drill on a copy.
11. **Documentation governance target** (tool-neutral canon + generated adapters + guard first) as a
    separate authorisation.

### 9.4 Decisions needing owner input

| # | Decision | Recommendation |
|---|---|---|
| O-1 | Tasks-only vs tasks + decisions | **Tasks-only** for v1; decisions report-only; revisit Option C separately. |
| O-2 | Structured `actionBy` / `dateRequired` | **Include them as evidence** (with their own canonical values/locators). Otherwise P-3 loses the owner/date the current meeting UI records. If the owner deliberately excludes them, record the loss. |
| O-3 | Bulk approval | **Per-item only in v1** (defer bulk), or require each selected card to be opened/confirmed. The "no implicit approval" standard is easier to prove without a one-click bulk. |
| O-4 | Local extraction | **Refuse with a clear message** rather than a local report-only mode whose output cannot be applied; or define report-only precisely. The local 4B quality is NOT VERIFIED. |
| O-5 | V-10 containment | **Blocking pre-B3** if the app-wide "decisions are not written" claim is made; otherwise an independent P0. Recommend blocking. |
| O-6 | P-13 docs guard | **Separate**; required before the final acceptance report, not before implementation. |
| O-7 | P-4 `apply_` prefix | **Optional now**; land it with the future apply tool or as cheap hardening, but do not gate v1. |
| O-8 | P-15 meeting CAS | **Separate**, but add a UI warning/serialization for extraction + editor concurrency. |
| O-9 | Date-bearing proposal after a meeting-date correction | **Expire/re-extract** (recommended) or re-resolve and re-approve. Do not silently keep the old date. |

### 9.5 Minimal safe prerequisite order

```text
P-0  Owner scope decision (tasks-only, create_task only, report-only decisions, no import)
P-1  V-10 containment + guard            (independent P0; blocking if app-wide honesty)
P-3  Retire direct meeting->task paths   (P-2 subsumed; preserve actionBy/dateRequired intent)
P-5  Report-only label in the dialog     (parallel; honesty)
P-4  apply_ classification               (optional; not a v1 gate)
P-6  Correct the pure B3 contract        (B3 design, not a pre-B3 live fix)
P-7  Generic apply corrections           (throw/recovery/read-back/cancel/results/CAS)
P-8  Meeting storage                     (columns, validation, atomic upsert, occurrences,
                                          pending reconciliation, certainty/field evidence)
P-10 Extraction                          (raw read, item text, units, structured fields, dates)
P-12 Revalidation branch                 (meeting branch, describe, correlation, pending reconcile)
P-17 Preserve task metadata              (repo-wide audit; before the marker is relied on)
P-9  Task idempotency and receipts       (marker provenance, read-back, results)
P-11 Review UI                           (per-item, bulk semantics, report-only, sandbox, stale)
S9   Acceptance + evidence
```

P-13 (docs), P-14 (history), P-15 (meeting CAS), P-16 (Playbook) are separate tracks. Do not bundle
them into the B3 change series.

### 9.6 Proposed implementation phases with independent gates

| Phase | Work | Independent gate |
|---|---|---|
| **A. Owner approval** | A (architecture) and B (prerequisites) signed; C (implementation) not granted. | The signed checklist names the corrected ADRs, the deferred list and the separate C gate. |
| **B. Pre-B3 safety** | P-1, P-3, P-5; P-2 guard; P-4 optional. | Each test fails on the old source; a note containing meeting keywords writes no tracker/brief/count; the built meeting page has no direct create; the analysis decisions are labelled report-only. |
| **C. Contract + generic apply** | P-6, P-7. | The pure contract tests (identity, value/occurrence, item text, units, certainty/evidence); fault injection at claim/execute/throw/mark; existing Mission/communication tests unchanged; no stuck `approved`; no duplicate. |
| **D. Storage** | P-8. | Additive migration on a **copy**; two-thread upsert; partial index; occurrence validation; pending reconciliation; certainty/field evidence; downgrade compatibility; backup/restore preserves the columns. |
| **E. Extraction** | P-10. | Real-copy canonical-count diff; identity scenarios 1-10; item text + structured fields; offset units; meeting-date snapshot; provider failure; local mode defined; no canonical write. |
| **F. Revalidation + idempotency** | P-12, P-17, P-9. | Every stale condition expires; pending reconciliation; marker provenance; read-back; throw/crash matrix; title-edit recovery; per-project serialization or residual risk; no duplicate task. |
| **G. Review UI** | P-11. | Native WebView2: per-item, bulk semantics, report-only label, sandbox message, stale cards, restart, frozen refusal, honest partial failure; no success for a refusal. |
| **H. Acceptance** | S9. | tsc 0; full unit; Rust `--test-threads=1`; bindings; ESLint/lint:ps1; migration/backup drill on a copy; native on the built binary; live provider or NOT VERIFIED; docs guard or separate. |

Each phase is independently verified by a reviewer who did not write it. A phase is not "done"
because the code exists; it is done when the gate passes and the evidence is recorded.

### 9.7 Explicitly deferred

Everything in `06-DEFERRED-CAPABILITIES.md` D-1...D-18 remains deferred, plus:

- `update_task` proposals (D-6); Risk/RFI/submittal/CO/milestone applies (D-5/D-7).
- Canonical decisions (D-1), decision supersede/revoke/archive (D-3), decision tools (D-4).
- Legacy tracker import (D-2).
- Automatic/on-save/timer extraction (D-8/D-9), JARVIS worker extraction (D-10), Telegram/Playbook
  writes (D-11).
- Edit-before-approve (D-12), whole-meeting/per-kind batch approval (D-13).
- Two same-title meetings -> two tasks (D-14); linking a refused duplicate (D-15).
- Priority/status/tags/dependencies/hours from minutes (D-16).
- Automatic item-id stabilisation (D-17); durable report-only findings (D-18).
- Entity link from the created task to its meeting (scope section 2 says v1 writes no entity link;
  the discovery G-06 suggested it; it is deferred here, not silently added).
- Meeting proposals in the chat situation block (ADR-02 section 10 deliberately excludes them).
- The meeting dialog CAS (P-15), conversation history (P-14), Playbook (P-16), docs migration (P-13).

### 9.8 Final B3 v1 architecture verdict

**CONDITIONAL.**

The task-only v1 contracts are directionally correct, source-grounded and reuse the right
primitives. The package answers the independent review's five material findings and removes the
unsafe decision model. But the contract text is **not internally consistent** on proposal identity
(terminal/occurrence, reconciliation scope, pending lifecycle, item text and offset units), proposal
persistence (certainty and per-field evidence), and apply recovery (marker proof, CAS results,
throw/crash paths). Those are specific, bounded corrections; they do not require a new subsystem,
a new table beyond the additive proposal columns, a new executor or a new approval engine.

It is **not ARCHITECTURE GO** yet, because the remaining work is contract correction, not merely
implementation prerequisites. It is **not NO-GO**, because no fundamental authority, identity or
idempotency design problem requires a redesign; the anchor + locator + token, the one proposal
store, the one executor, `claim()`, `wasApplied()`, the marker and the lifecycle gate are the right
architecture.

**This review does not authorise implementation.** The owner must separately approve A (the corrected
architecture) and B (the prerequisite sequence), and then C (the start of implementation). The
installed B2 baseline, v3.79.36, the frozen v3.79.37 installer and the working-tree exclusions are
unchanged by this review.

---

## 10. Source verification ledger

### 10.1 Verified at the baseline

| Fact | Source | Class |
|---|---|---|
| HEAD is `404f418f8ed1e599300df372f5ed923af403be94`. | `git rev-parse HEAD` | PROVEN |
| Schema is 42. | `database.rs:2841`; v42 block | PROVEN |
| `atlas_action_proposals` v35/v36 shape and indexes. | `database.rs:2211-2236, 2327-2329` | PROVEN |
| `atlas_proposal_create` accepts caller `dedupeKey`, validates only mission/communication, uses `INSERT OR IGNORE`, truncates evidence at 500. | `proposals.rs:133-214` | PROVEN |
| `claim`/`mark_applied`/`mark_failed`/`deny`/`expire` are CAS transitions. | `proposals.rs:295-367` | PROVEN |
| `approveAndApplyProposal` revalidates, claims, executes, checks `wasApplied`, and its catch does not `markFailed`. | `actionProposals.ts:265-385` | PROVEN |
| It ignores the `expire`/`claim`/`markApplied` booleans. | `actionProposals.ts:275, 280, 353` | PROVEN |
| `originRequiresHumanApproval` excludes `approved-proposal`; `create_task` is not gated. | `humanApproval.ts:65-78, 118-149` | PROVEN |
| The executor's sandbox gate blocks every write regardless of origin. | `toolExecutor.ts:4488-4500` | PROVEN |
| The executor's approval gate is entered only for `requiresHumanApprovalForOrigin`; `mustApprove` is false for `approved-proposal`. | `toolExecutor.ts:4716-4731` | PROVEN |
| `create_task` resolves the project, applies provenance, duplicate-checks (best effort), calls `task:create`, returns `metadata.createdId`. | `toolExecutor.ts:5107-5245` | PROVEN |
| `create_note` schedules the deferred meeting note writer after 45-60 s. | `toolExecutor.ts:5388, 5472-5529` | PROVEN |
| The `create_note` gate's Icelandic keywords are valid UTF-8. | `toolExecutor.ts:5475-5484`; the review's trace at 767 | PROVEN |
| `meeting_minutes` shape and `meeting_minutes_update` (whole-blob replace, no CAS). | `database.rs:111-142`; `registers.rs:2132-2161` | PROVEN |
| `MeetingItem` has topic/content/actionBy/dateRequired; coercion generates random ids. | `meetingMinutesTypes.ts:29-37, 331-379, 396-406` | PROVEN |
| `rawMinutesData`; `normaliseMinutesText`. | `meetingMinutesEdit.ts:30-36, 249-259` | PROVEN |
| `formatMinutesForModel` prints topic+content and actionBy/dateRequired. | `meetingMinutesService.ts:550-565` | PROVEN |
| `resolveCommunicationDate` and `containsHedging` exist. | `dates.ts:143`; `findings.ts:261` | PROVEN |
| `createSystemAuthority` and `authorizeMutation` enforce project, tool and bound args; one-shot. | `mutationAuthority.ts:296-317, 742-904` | PROVEN |
| `writePredicate` has no `apply_` prefix. | `writePredicate.ts:78-136` | PROVEN |
| `projectAuthority` exposes `canCreateProposal` and `canApplyMutation`. | `projectLifecycle.ts:192-286` | PROVEN |
| `task_create` reads `assignee`, stores `metadata`, hardcodes `[]` for dependencies/tags. | `entities.rs:777-792, 855-862` | PROVEN |
| `task_update` replaces metadata when the key is present. | `entities.rs:1151` | PROVEN |
| `EditTaskDialog` sends a bare `metadata: { attachments }`. | `EditTaskDialog.tsx:235` | PROVEN |
| The direct meeting->task paths send `task:create`; `createItemTask` uses `actionBy`/`dateRequired`. | `MeetingIntelligence.tsx:295-307`; `MeetingMinutesDialog.tsx:437-473` | PROVEN |
| `task_get` exists and returns metadata; `ipc.task.get` exists. | `main.rs:576`; `entities.rs:919`; `ipc.ts:58-66, 87` | PROVEN |
| The advertised/local tool counts are 128 / 105 / 23. | `toolSchemas.ts` set counts | PROVEN |
| The two existing proposal cards are separate inline implementations. | `ProjectIntelligencePanel.tsx:151-162`; `AtlasActivitySection.tsx:108-129` | PROVEN |

### 10.2 Corrections to the package's own evidence

1. **The mojibake claim is false.** ADR-01 section 4.1, 09 N2-16 and 11 section 5 say the Icelandic
   keywords in the `create_note` gate are mojibake. The source is valid UTF-8 (`mötun`, `viðtök`,
   `atkvaði`, `aðgerð`), and the independent review's own trace lists them correctly. Correct the
   claim. P-1 is still required for the timer/approval reasons.
2. **The package's N2-16 says the gate "still fires on fundur/meeting"** - true, but the reason is
   that the Icelandic keywords work too, not that they are mojibake.
3. **The package's "the existing proposal card" is not a single component.** There are two bespoke
   cards; the meeting review will be a third UI surface. Correct the wording (A-6/C-22).

### 10.3 What this review did not run

- No `npm test`, `npm run test:e2e`, `npm run test:e2e:tauri`, `cargo test`, `npm run gen:bindings`,
  `npm run build`, `build.ps1` or installer.
- No native WebView2 harness; no built binary.
- No live provider, mailbox, calendar or Telegram call.
- No migration drill, backup/restore drill or production database open.
- No installer/upgrade verification.
- No product source, test, schema, migration or root instruction file change.

Every runtime claim in this report is therefore **NOT VERIFIED** unless it is explicitly marked as
an observed source fact. The source contracts are PROVEN; the behaviour of a built B3 implementation
is not.

---

## 11. Bottom line for the owner

Approve the **direction** - tasks only, `create_task` only, report-only decisions, no import, one
proposal store, one executor, per-item human approval, no new engine. Do **not** approve the
contract text as written. The required corrections are concentrated in four places:

1. **Identity lifecycle:** terminal/occurrence, reconciliation scope, pending-row reconciliation,
   item text, structured action fields, normalisation and offset units.
2. **Proposal persistence:** certainty and per-field evidence have no columns.
3. **Apply truth:** marker provenance, CAS results, throw-after-write, title-edit recovery,
   crash-before-dispatch, sandbox.
4. **Prerequisite classification:** P-1/P-4/P-5/P-6/P-13/P-17 and the P-2/P-3 overlap.

Once those are written into the ADRs and re-reviewed, the architecture can be approved as a
narrowly scoped v1. **Architecture approval is still not implementation authorisation.** The owner
must separately sign C, after the pre-B3 prerequisites have passed independent verification.

**FINAL B3 v1 ARCHITECTURE VERDICT: CONDITIONAL - CORRECTIONS REQUIRED BEFORE OWNER APPROVAL.
NOT IMPLEMENTATION-AUTHORISED.**
