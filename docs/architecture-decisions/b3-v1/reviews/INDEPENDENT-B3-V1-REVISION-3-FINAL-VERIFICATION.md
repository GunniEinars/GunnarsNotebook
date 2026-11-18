# Independent B3 v1 Revision 3 — Final Contract Verification

> **STATUS: INDEPENDENT REVIEW — NOT AN APPROVAL, NOT AN IMPLEMENTATION AUTHORISATION.**
>
> **Baseline verified:** `404f418f8ed1e599300df372f5ed923af403be94`
> (`feat(atlas): B2 authorization, isolation and Clear-lifecycle closure`), schema **42**.
>
> **Package reviewed:** `docs/architecture-decisions/b3-v1/revision-3/` (README + documents 01-12),
> `docs/architecture-decisions/b3-v1/REVISION-3.md`,
> `docs/architecture-decisions/REVISION-RECORD.md`, and both prior independent B3 reviews:
> `docs/architecture-decisions/reviews/INDEPENDENT-B3-ARCHITECTURE-REVIEW.md` and
> `docs/architecture-decisions/b3-v1/reviews/INDEPENDENT-B3-V1-CONTRACT-REVIEW.md`.
>
> **Method:** read-only source, schema and document inspection at the baseline. No product code,
> test, migration, database, build, installer, native harness, provider call, Settings change,
> stage, commit or push was performed. No proposed Revision 3 document was edited. This report is
> the only file written.
>
> **Evidence labels:** **PROVEN** (read directly in source at the baseline), **INFERRED** (reasoned
> from proved source shape), **NOT VERIFIED** (needs a built binary, migration drill, native harness
> or live provider this pass did not run). Document statements labelled PROPOSED are treated as
> proposals, not facts.

---

## 1. Verdict summary

| Area | Verdict | One-line reason |
|---|---|---|
| **Scope integrity** | **PASS** | Task-only, `create_task`-only, no decision store, no tracker import, no Risk/RFI/`update_task` apply, no autonomous apply, per-item approval, no bulk approval, and reuse of the existing proposal/executor/authority stack are consistent across documents 01-12. |
| **Identity contract** | **FAIL (bounded)** | The content-anchor + token + value + occurrence design is sound, but three rules are internally inconsistent: first-save plus reorder cannot promote; multiple expired rows can permanently block the legitimate re-raise; and the named date resolver cannot detect the ambiguity the contract says it refuses. |
| **Persistence and schema feasibility** | **FEASIBLE WITH CONDITIONS** | The additive columns, `tasks.created_by_proposal_id`, scalar-offset evidence and partial indexes are implementable on the current schema; the conditions are naming alignment and the date/evidence validation wording (R-3, R-6). |
| **Atomic apply feasibility** | **FEASIBLE IN PRINCIPLE; NOT COHERENT AS WRITTEN** | Steps 3-6 can be one `BEGIN IMMEDIATE` transaction in `task_create`, but the final lifecycle check is outside it (R-2), the five-way project binding overwrites a mismatch instead of refusing (R-4), and the executor converts a post-commit handler error into `notApplied`, so `classifyAfterThrow` never sees it (R-1). |
| **Crash / recovery safety** | **NOT SAFE AS WRITTEN** | The no-duplicate link is sound, but a committed task can be reported as “Nothing was changed” through the executor catch-all, and recovery does not define ownership of a live claim across windows (R-1, R-5). |
| **Authorization safety** | **PASS WITH CONDITIONS** | Rust storage + pre-apply allowlists, trusted `proposalApplicationId`, one-shot bound authority and the existing gates are the right design; the lifecycle race (R-2) and the five-way overwrite (R-4) must be closed. The pre-existing generic Mission/communication `approved-proposal` path remains outside the meeting allowlist (recorded, not a B3 regression). |
| **Prerequisite correctness** | **PASS WITH CORRECTIONS** | P-1/P-4/P-5/P-6/P-13/P-17 are correctly reclassified and no unrelated debt is made a blocker; P-6/P-7/C ordering is circular on one reading and must be stated as one ordering (R-7). P-9/P-11 understate their dependency on P-12 (R-8). |
| **Final architecture** | **CONDITIONAL** | The architecture is directionally correct and reuses the right primitives. It is not GO because R-1 and R-2 are real contract holes; it is not NO-GO because every correction is a bounded text/logic correction, not a new subsystem, table, executor, approval engine or identity model. |

**Final verdict: CONDITIONAL — BOUNDED CONTRACT CORRECTIONS R-1...R-10 REQUIRED BEFORE OWNER APPROVAL (R-1/R-2 blocking; R-3...R-10 required corrections). ARCHITECTURE DIRECTION SOUND. NO NEW DISCOVERY.**

---

## 2. Scope verification

### 2.1 The required scope points

| # | Required scope point | Result | Source / document evidence |
|---:|---|---|---|
| 1 | Task-only B3 v1 | **PASS** | Scope §3; ADR-03 §1/§2.1; deferred D-5/D-6 (`09-IMPLEMENTATION-SEQUENCE.md` §6). The only canonical apply target is a `tasks` row. |
| 2 | `create_task` is the only canonical apply target | **PASS** | `MEETING_V1_TOOL_ALLOWLIST = ["create_task"]` (ADR-03 §2.1); ADR-02 §10 item 4; Rust storage validation. |
| 3 | No canonical decision writes | **PASS** | ADR-01 §1-2; no `project_decisions` table; no decision proposal row; decisions are report-only with a counts-only Activity option. |
| 4 | No automatic legacy tracker import | **PASS** | ADR-01 §3/§5; legacy tracker is untrusted; `meetingId` is a note id. |
| 5 | No Risk/RFI/`update_task` apply | **PASS** | Scope §3; ADR-03 §2.1; deferred D-5/D-6. |
| 6 | No autonomous apply | **PASS (with a structural guard)** | Scope §7 C-19; INV-28; no meeting apply is a model tool. The guard is specified; absence of a current caller is not treated as the guarantee. |
| 7 | Individual human approval | **PASS** | ADR-03 §3; one proposal = one decision = one `claim()` = one execution. |
| 8 | No bulk approval in v1 | **PASS** | ADR-03 §3; scope §3; checklist A1.9/A4.1; D-13 deferred. |
| 9 | Reuse existing proposal, executor and authority infrastructure | **PASS** | `atlas_action_proposals`, `claim()`, `createSystemAuthority`, `toolExecutor.execute`, `wasApplied()`, lifecycle gate, `writePredicate`; no second executor/store/engine. |
| 10 | One meeting→task path | **PASS, conditional on P-3** | Scope §7 S-1/INV-50: the claim is false until P-3 retires `MeetingIntelligence.createTaskFromActionItem` (`src/renderer/components/project/MeetingIntelligence.tsx:295-307`) and `MeetingMinutesDialog.createItemTask`/`createTaskFromAtlas` (`src/renderer/components/meetings/MeetingMinutesDialog.tsx:437-473`). The package says so. |

**No material scope contradiction was found.** Two wording notes:

- The README §3 table calls the column `extraction_engine`; document 05 names it
  `source_extraction_engine` and ADR-02 validates `extractionEngine`. This is a naming alignment,
  not a scope change (R-9, low).
- Local extraction is a **PROPOSED owner choice** (B3-O9), not an approved scope fact. The scope
  table correctly says “PROPOSED”; the checklist keeps it open. That is consistent, not a
  contradiction.

### 2.2 What the scope does not claim

The package does **not** claim that B3 v1 creates a decision record, imports the tracker, writes a
decision, applies a Risk/RFI/update, runs in the background, or uses the high-impact `ApprovalCard`
for `create_task`. Those are all stated as non-goals or deferred. The one-path claim is explicitly
conditional on P-3. That is the right honesty boundary.

---

## 3. Identity contract

### 3.1 The proposed identity, as written

From ADR-02 §3.3:

```text
itemText        = join("\n", [normaliseItemText(topic), normaliseItemText(content)].filter(nonEmpty))
contentAnchor   = "meeting|" + enc(meetingId) + "|" + itemTextHash + "|" + quoteOffset
                + "|" + enc(toolName) + "|" + enc(identityField)
supersedeKey    = contentAnchor + "|" + enc(sourceItemToken)
valueKey        = normaliseItemText(title)
dedupeKey       = supersedeKey + "|" + enc(valueKey) + "|" + enc(occurrenceId)
promotionKey    = contentAnchor + "|" + enc(valueKey) + "|" + enc(occurrenceId)
```

The design is directionally right: the **locator** (`id:` / `no:` / `ord:` / `legacy:`) is not
identity; the **content anchor** is text + quote position + tool + field; the **token** distinguishes
identical text; the **value** and **occurrence** separate a changed value and a retry/re-raise. The
one-owner normaliser, the scalar-offset rule and the full promotion key are the right corrections to
revision 2. The findings below are rule-level contradictions inside that design, not a request for a
different design.

### 3.2 Scenario matrix

| # | Scenario | Contract result as written | Finding |
|---:|---|---|---|
| 1 | Identical items, distinct tokens | Two content-identical anchors, distinct `supersedeKey` because the token differs; two proposals; no merge. | **Sound.** The partial unique index is on `(source_meeting_id, supersede_key)`, so distinct tokens are two actionable rows. |
| 2 | Identical items, no distinct token | Both `needs_review`; no proposal. | **Sound.** The duplicate-text rule is explicit (ADR-02 §5.2). |
| 3 | Item reorder, non-empty token | `id:`/`no:` locator resolves; proposal survives. | **Sound.** The token is not positional. |
| 4 | Item reorder, tokenless unique text | `ord:n` fails hash; relocation by unique `itemTextHash`; proposal survives. | **Sound at reconciliation, but see #5 for the first-save intersection.** |
| 5 | **First legacy save + reorder** | Tokenless `ord:n` row should be promoted to the persisted `id:` token; zero new rows. | **FAIL (identity rule).** ADR-02 §6.3 condition 2 says the stored locator must either resolve to exactly one item whose hash/quote match and whose token is being adopted, **or** be gone. After a reorder, `ord:n` resolves to a *different live item* with a different token, so it is neither; the rule returns `conflict`. The clause “If the stored locator resolves to a live item with a **different** token, this is a different item; do not promote” is right for `id:`/`no:` (the locator is identity-bearing) but wrong for `ord:` (the ADR itself says the ordinal is not identity). The pending row is then stranded, contradicting INV-09 and §13.6. |
| 6 | Item edited while pending | Hash/quote changes; reconciliation expires. | **Sound.** The expiry is truthful. |
| 7 | Item deleted while pending | Locator/content gone; expire. | **Sound.** |
| 8 | Duplicate extraction, same value | Same `dedupeKey`; `existing`; no new row. | **Sound.** |
| 9 | Concurrent extraction | `BEGIN IMMEDIATE` serialises; partial unique index; one actionable row. | **Sound.** The second call sees `existing`/`conflict`, not a silent duplicate. |
| 10 | Expired proposal re-raise | Re-raise only with the expired row's id; insert a new occurrence. | **FAIL for the second re-raise (occurrence rule).** §7.1 makes a re-raise with the expired row's id `created`, but §7.1's last row makes “more than one blocking terminal row with conflicting dispositions” a `conflict`. With rows E1 (expired) and E2 (re-raise of E1, also expired), an incoming occurrence of E2 sees E1 as “empty/other occurrence -> terminal” and E2 as “own id -> created”, so the result is `conflict` and the third re-raise is permanently blocked. The contract does not say the expired chain is bounded at one, and the UI advice is “re-extract after fixing the cause”. |
| 11 | Meeting-date change | Date-bearing proposal expires; non-date-bearing survives. | **Sound in the rule, but see R-10 for the extraction-time race**: `source_meeting_date` is read by Rust from the fresh meeting row, while the app resolved a relative date against the meeting date it read earlier. A meeting-date edit between those two reads stores a stale resolved day with a fresh snapshot. |
| 12 | Restart / stale approval | Proposals, tokens, certainty and field evidence are durable; stale approval revalidates and expires. | **Sound in principle** once the columns in document 05 exist. The card’s “original field” for `dateRequired` is read from the meeting, not stored on the proposal (see §3.5). |

### 3.3 Identity findings

**I-1 (blocking). First-save promotion is defeated by a reorder.**
ADR-02 §6.3 condition 2 treats *any* stored locator that resolves to a live item with a different
token as “a different item”. That is correct for `id:`/`no:` and wrong for `ord:`. The ordinal is
explicitly a locator, not identity (ADR-02 §3.4 point 4). A first save that also inserts/reorders an
item above the tokenless row makes `ord:n` point at a different item; the content anchor still
identifies exactly one item, but the promotion rule returns `conflict` and the pending row is
stranded. The same rule is applied by pending reconciliation, so a later review load does not heal
it. **Smallest correction:** for `ord:` locators, if the ordinal no longer points at the hash-matching
item, fall back to the unique content-anchor relocation even when the ordinal now resolves to a
different item. Keep the “different token at a token-bearing `id:`/`no:` locator = different item”
rule only for token-bearing locators. Add a test: tokenless row at `ord:3`; save inserts a new item
at position 1; re-extract; the row promotes to the persisted id, zero new rows.

**I-2 (blocking). The expired re-raise chain is unintentionally bounded at one.**
ADR-02 §7 says `expired` may be re-raised with its own id, after the cause is fixed. §7.1's
“more than one blocking terminal row with conflicting dispositions” rule turns E1 + E2 into
`conflict`, so the second re-raise is impossible. This is a safe failure (no duplicate), but it is
not the contract: the user fixes the cause and is told to re-extract, and re-extraction cannot
re-raise. **Smallest correction:** evaluate terminal blocking against the row named by the incoming
`occurrenceId` (plus any `applied`/`denied` row for the same anchor), and treat older `expired` rows
as history; or explicitly state “one re-raise per expired row, and a re-raised row that expires is
terminal” and change the UI advice accordingly. Add a test with E1 -> E2 -> E3.

**I-3 (blocking for the date claim). The named date resolver cannot detect the ambiguity the contract refuses.**
ADR-02 §5.5 item 5 says a phrase that yields more than one day or an ambiguous range is
`needs_review`, not the first date the parser happens to find. The one date owner named by the
contract is `resolveCommunicationDate` (`src/renderer/lib/communications/dates.ts:143`), whose
documented rule is “resolve the FIRST usable date phrase in `text`, in priority order”
(`dates.ts:136-143`; e.g. it returns at the first match at lines 155, 165, 179, 191, 205, 210, 217,
231, 240, 249). It has no “more than one” signal. **Smallest correction:** either add a bounded
`detectDateAmbiguity`/`resolveAll` function in the same module (the one date owner) and use it
before resolving, or narrow the contract to “the first usable date is shown on the card with its
phrase; the human approves or declines” and stop claiming ambiguity is refused. Add a test with
“Monday or Friday” and with two full dates.

**I-4 (required clarification). The due-date field-evidence validation is stated two incompatible ways.**
ADR-02 §10 item 14 requires Rust to refuse a `field_evidence` whose “canonical value does not match
`tool_args.assignee` / `tool_args.dueDate`”. §5.5’s **Resolution boundary** correctly says Rust
validates that the date phrase exists in the named source and that the stored `dueDate` is a valid
ISO day, but **does not re-run the natural-language date parser**. A phrase (“næsta föstudag”)
cannot be compared as a canonical value to an ISO day without the parser. **Smallest correction:**
state that for `dueDate`, Rust validates (a) the phrase is present exactly once in the named source,
(b) the stored value is a valid `YYYY-MM-DD`, and (c) the app’s resolved day is trusted within the
stated renderer threat model; do not claim a semantic equality check Rust cannot perform. Keep the
assignee comparison as a normalized value comparison.

**I-5 (minor inconsistency). “Any `actionBy`/`dateRequired` edit expires” vs “only supplied fields”.**
ADR-02 §6.2 step 4 and §5.5 validate only fields that have `field_evidence`; ADR-02 §8 and §6.4 say
“If `actionBy` or `dateRequired` changed, the pending row expires” without the supplied-field
qualifier. A proposal with no assignee/dueDate should not expire because an unused `actionBy`
changed. **Smallest correction:** use the supplied-field rule everywhere, and add “a change to a
source field that is not the evidence for a supplied field does not expire the proposal.”

**I-6 (minor ambiguity). A non-empty token change is not classified.**
ADR-02 §6.2 step 5 lists only improvement transitions (`ord:n -> id:`, `"" -> id:`, `"" -> no:`).
§6.3 condition 2/3 would also permit a pending row to be promoted from `no:old` to `no:new` when
the item’s `itemNo` is edited and the `id:` locator still resolves. That may be correct (the item is
the same and the content/quote match), but it is not stated. **Smallest correction:** state whether a
non-empty token change on a still-resolving item is a promotion, an expiry, or a supersede. The
safe default is expiry unless the locator is `id:` and the content/quote match.

### 3.4 Normaliser and offset units

**PASS WITH CONDITIONS.** The seven-step algorithm is implementable:

- NFC before and after lowercasing; dash folding; curly-quote folding; Unicode-whitespace collapse;
  trim; lowercase.
- Offsets and the 500 bound are Unicode scalar values; TS uses `Array.from`, Rust uses `.chars()`
  (ADR-02 §4.2). That is the correct unit for both.
- The `source_quote` is the canonical slice at the offset, not the model’s raw string; the model is
  given the canonical `itemText` (ADR-02 §11 step 5), so it can quote a string that is present.
- The Rust `unicode-normalization` crate is not in `src-tauri/Cargo.toml` today (the ledger only
  proves `sha2` and `rusqlite`); adding it is a small pure-Rust dependency, which the ADR explicitly
  makes an owner decision. If rejected, the contract must drop NFC explicitly rather than implement
  half of it.
- JS `toLowerCase` and Rust `to_lowercase` are not identical for every Unicode scalar (e.g. Turkish
  dotted I); for Icelandic and the astral fixture they are. The parity fixture is a test, not a
  proof for all Unicode. State that the parity guarantee is the fixture’s alphabet, not all of
  Unicode (R-9, low).

### 3.5 Persistence and reload of the required fields

| Field | Stored where | Survives restart? | Finding |
|---|---|---|---|
| `actionBy` (assignee source) | Canonical value in `tool_args.assignee` (original casing, trimmed); evidence quote/offset in `field_evidence.assignee` | Yes | The raw `actionBy` is not stored verbatim, but the value the human sees/approves is. The card can also read the current meeting. |
| `dateRequired` (due-date source) | ISO day in `tool_args.dueDate`; phrase/offset in `field_evidence.dueDate` | Yes for the canonical phrase and ISO day | The original `dateRequired` casing/text is **not** on the proposal; the card’s “original field” display depends on the meeting row still existing. State that, or add `original` to `field_evidence` (no new column needed). |
| `certainty` | Additive `certainty TEXT NOT NULL DEFAULT ''` | Yes | Required by the card and apply revalidation; stored. |
| `field_evidence` | Additive `field_evidence TEXT NOT NULL DEFAULT '{}'` (JSON) | Yes | Required for assignee/dueDate; stored. |
| `source_item_token` | Additive column | Yes | The extraction-time token is a fact; promotion updates it under the rules. |
| `source_meeting_date` | Additive column | Yes | A relative date was resolved against it; see R-10 for the resolution-basis race. |
| `source_extraction_engine/version` | Additive columns | Yes | Badge/audit; not authority. |

The proposed additive columns are sufficient for the card and the apply to reconstruct the
evidence after restart. The one honesty gap is the original `dateRequired` text (minor).

### 3.6 Does the proposed unique index enforce the documented identity invariant?

**Partially — and the split is correctly stated, but should be stated more sharply.**

- `UNIQUE idx_proposal_meeting_actionable(source_meeting_id, supersede_key) WHERE
  source_meeting_id <> '' AND status IN ('pending','approved')` enforces **one actionable proposal
  per (meeting, content anchor, token)**. `supersede_key` includes the content anchor and the token;
  the content anchor includes `itemTextHash`, `quoteOffset`, `toolName` and `identityField` (ADR-02
  §3.3). That is the documented actionable identity.
- It does **not** enforce:
  - one **applied** task per anchor (terminal rows are excluded by design);
  - the occurrence/terminal rules (`applied`/`denied` never re-raise; `failed` only with its own id,
    `result_type=''`, no link; `expired` only with its own id);
  - the one-retry-per-original bound.
  
  Those rely on the Rust validation in `atlas_meeting_proposal_upsert` (ADR-02 §7/§10) and the
  transaction's `status='approved'` check. The index is a structural backstop for actionable rows,
  not the whole identity invariant. That is acceptable **if** the contract says so (INV-14 does) and
  the Rust validation is actually implemented and tested. It is not a reason to add another index:
  the terminal rules are not expressible as a simple partial unique index without a second
  “occurrence scope” column.

The existing global `UNIQUE(dedupe_key)` is the exact-value/occurrence guard; the meeting
`supersede_key` is inside `dedupe_key`, so the two indexes are complementary, not duplicative.

---

## 4. Atomic application feasibility

### 4.1 The current path, traced at the baseline

```text
UI proposal card
  -> approveAndApplyProposal(proposalId)                     src/renderer/lib/actionProposals.ts:265
       -> ipc.atlasProposal.get                              :267
       -> revalidateProposal                                 :273 (src/renderer/lib/actionProposals.ts:190-249)
            -> project:get + projectAuthority               :195-212
            -> communication branch OR Mission lookup    :214-248
       -> ipc.atlasProposal.expire (boolean IGNORED)          :275
       -> ipc.atlasProposal.claim  (boolean checked)          :279-282
       -> toolExecutor.execute(toolName, args, context)       :294-320
            -> cancellation check                             src/renderer/lib/toolExecutor.ts:4464-4472
            -> sandbox gate                                   :4488-4500
            -> project scope/mutationPolicy                   :4514-4531
            -> authorizeMutation (one-shot authority)         :4560-4578
            -> write envelope                                 :4599-4620
            -> lifecycle gate (projectId from args/context)   :4677-4695
            -> human approval gate (approved-proposal exempt):4716-4731
            -> last cancellation check                        :4733-4739
            -> case 'create_task'                             :5107-5245
                 -> resolveTargetProject                      :5125-5130
                 -> dropModelInferredFields (no message: kept):5147-5152
                 -> parseNaturalLanguageDate                  :5155-5157 (3322-3380)
                 -> duplicate title check (best effort)       :5165-5222
                 -> tauriAdapter.invoke('task:create')        :5224
                 -> emitDataChanged/record/createdId          :5228-5244
            -> catch-all: any throw -> notApplied/isError     :13787-13804
       -> wasApplied(result.content, result.metadata)         :323 (src/renderer/lib/toolOutcome.ts:44-59)
       -> markFailed (boolean IGNORED)                        :324
       -> markApplied (boolean IGNORED)                       :353
       -> recordAtlasActivity                                 :326-378
       -> catch: returns failed, no classifyAfterThrow        :381-384
```

**PROVEN source facts:** `revalidateProposal` has only communication and Mission branches
(`actionProposals.ts:190-249`); the apply ignores the `expire`, `claim`, `markApplied` and
`markFailed` booleans (`:275, :279, :324, :353`); the catch does not `markFailed` or classify
(`:381-384`); `sessionId` is `mission-proposal` for every source (`:297`); the executor's catch-all
converts every handler throw into `{notApplied:true,isError:true}` (`toolExecutor.ts:13787-13804`);
the sandbox, authority, envelope, lifecycle and approval gates are in the order above; `create_task`
returns `metadata.createdId` (`:5239-5244`); `wasApplied` treats `notApplied`/`isError`/`skipped` and
the refusal sentence as not applied (`toolOutcome.ts:44-59`).

### 4.2 Can the six required steps be one real SQLite transaction?

| Required step | Where it can live | Feasible inside one `BEGIN IMMEDIATE`? |
|---:|---|---|
| 1. Validate approved proposal and source freshness | Proposal row + meeting row + item/quote/field evidence | **Yes for the meeting/source part**, inside the Rust command (ADR-03 §5.2 steps 1-3). The pre-claim/post-claim TS revalidations remain as earlier, non-atomic checks; the Rust re-read is the final one. The proposal's `status='approved'` and the `task_args` comparison are inside. |
| 2. Verify project authority and lifecycle | Renderer `projectAuthority` / `blockMutationForProjectId` / executor lifecycle gate; Rust project identity | **No for lifecycle**: the contract deliberately keeps the lifecycle vocabulary in the renderer (ADR-03 §4.1). The Rust command checks the project exists and the proposal/meeting/task project ids agree, but it does **not** re-check `projects.lifecycle` or a terminal `projects.status`. The executor gate is before the handler, not inside the transaction. This is R-2. |
| 3. Insert the canonical task | Rust `task_create` INSERT | **Yes.** Extract the existing INSERT and sort-order lookup into a helper taking `&Connection`; use the held `conn` (ADR-03 §5.2; `database.rs:3008-3027`). `with_transaction` already issues `BEGIN IMMEDIATE` and uses the held guard. |
| 4. Store the immutable proposal→task link | `tasks.created_by_proposal_id` in the same INSERT | **Yes.** Add the additive column with default `''`; the non-proposal path omits it and gets the default; the proposal path writes it. `map_task_row` reads positional 0-18 and ignores the appended column (`entities.rs:894-915`). |
| 5. Mark the proposal applied | `UPDATE ... status='applied' ... WHERE id=? AND status='approved'` in the same transaction | **Yes.** Check the affected-rows result; 0 -> rollback/conflict (ADR-03 §5.2 step 8). |
| 6. Persist the result receipt | Same `UPDATE` sets `result_type/result_id/result_summary` | **Yes.** The receipt is not a second write; it is the same CAS (INV-45). |

**Conclusion:** steps 3-6 are one real transaction and the existing `with_transaction` supports it.
Step 1 is split: earlier TS revalidation plus the authoritative Rust re-read. Step 2 is split: the
lifecycle decision is renderer-side; the Rust transaction checks identity but not lifecycle. That
split is **acceptable only if** the contract documents the exact race and adds the safeguard (R-2).
It is not a reason to move the whole executor into Rust or build a second engine.

### 4.3 The exact races at the TypeScript/Rust boundary

**R-2 (blocking). Freeze/close between the lifecycle gate and the transaction.**
The executor's lifecycle gate reads the project at `toolExecutor.ts:4688`; then the approval gate,
the last cancellation check and the `create_task` handler run (project resolution, duplicate title
check, IPC). The Rust transaction begins later and does not re-read `projects.lifecycle` or a
terminal `projects.status`. A `project_lifecycle_set` or project close that commits in that window
is not seen, and the task is created in a project the user has just frozen/closed. The contract's
claim “Frozen/Closed/unknown refuses” (INV-26, §4.1) is unconditional; the race makes it false.

**Smallest correction:** inside the `task_create` proposal-bound transaction, re-read the project
row and refuse (or expire the proposal) unless `lifecycle='active'` and the status is not
`completed|archived|cancelled`. That is a two-value check, not a re-implementation of the lifecycle
vocabulary. Alternatively, pass the `lifecycle_changed_at`/`updated_at` the renderer observed and
CAS it in the transaction. A lifecycle refusal from the executor after the claim should be
classified as `expired` with the lifecycle reason, not `failed` (see R-1).

**R-4 (blocking, authority binding). The five-way project binding is overwritten, not checked.**
ADR-03 §4.3 constructs `effectiveArgs = { ...frozenArgs, projectId: proposal.projectId }`. If the
stored `frozenArgs.projectId` disagrees with `proposal.projectId`, the spread silently replaces it;
the authority is then bound to the replacement, and the transaction checks `taskData.projectId`
against `proposal.projectId`, not the stored `toolArgs.projectId`. This contradicts the five-way
binding (ADR-03 §4.1; INV-25) and the storage rule “Rust injects the project and refuses a
conflicting supplied value” (ADR-02 §10 item 9). Normal storage cannot produce the mismatch, but the
contract's own safety rule says a mismatch never writes. **Smallest correction:** before
constructing the authority, if `frozenArgs.projectId` is present and differs from
`proposal.projectId`, refuse (or expire) with a five-way-binding reason. Only inject the project
when it is absent. Add a test with a tampered/frozen args project.

**R-10 (required safeguard). The date-resolution basis is not CASed.**
Extraction captures `source_meeting_date = minutesDay(record)` (ADR-02 §11 step 3) and resolves a
relative date against the meeting date (step 7). The upsert then re-reads the meeting and, by
contract, stores `source_meeting_date` from the **fresh row**, not the caller (ADR-02 §10 item 16).
If the meeting date changes between the extraction read and the upsert, the stored ISO day was
resolved against the old date but the snapshot says the new date, so the apply's date-bearing check
(ADR-03 §5.2 step 3) cannot detect it. **Smallest correction:** pass the meeting day the app used
for resolution and require it to equal the row's `minutesDay` (or refuse/re-resolve); or have the
upsert re-resolve the phrase with the same app resolver. Do not let the fresh snapshot silently
bless a stale relative date.

**R-5 (blocking, recovery ownership). “Recovery” has no claim owner.**
ADR-03 §9.3 says a next review load reconciles `approved` + no dispatch + no link to `failed`. The
in-process `Set<proposalId>` is explicitly “an optimisation, not the guarantee” (§9.7), and two
windows have separate JS module state. A live apply that has claimed the proposal but has not yet
set the dispatch marker (the post-claim revalidation is several IPC reads) can be reconciled to
`failed` by another window. The atomic transaction then refuses (status no longer `approved`), so
there is no duplicate and no wrong task — but the user is told the approval was interrupted when it
was live, and the apply fails spuriously. **Smallest correction:** either (a) do not auto-fail an
`approved`/no-dispatch row without a claim-owner fact (process/boot id + claim epoch) or a
conservative timeout well beyond the revalidation window; or (b) reconcile it to a neutral
“claimed, not confirmed” state that requires a user action, not an automatic `failed`. The current
“next review load marks it failed” is not safe to state without an owner.

### 4.4 No second executor, no second task engine

**PASS.** The proposal-bound branch is inside the existing `task_create` command and uses the same
INSERT helper on the held connection; the apply still goes through `toolExecutor.execute`; the
authority, sandbox, envelope, lifecycle and `wasApplied` stack is unchanged. The only new Rust
command is the meeting proposal upsert (a proposal writer) and the optional meeting-scoped list
filter. That is storage, not a second execution engine.

**Implementation-shape note (not a blocker):** `tauriAdapter.invoke` wraps any command containing
`_create` as `{ data: ... }` (`src/renderer/lib/tauriAdapter.ts:486-487`). A top-level `proposalId`
added to `task:create` would not be delivered through that wrapper unless the adapter is extended.
The smallest shape is to keep `task_create(data)` and read `data.proposalId` inside it, with the
`create_task` handler stripping any model-supplied `proposalId`/`_proposalId` and adding
`context.proposalApplicationId` after the authority gate. The command can still return the existing
`Task`; the transaction stores the receipt, and the apply reads the proposal back. State this
explicitly so an implementer does not change the command signature and break the existing callers.

---

## 5. Crash, failure and retry contract

### 5.1 Scenario matrix

| # | Scenario | Durable state as proposed | Truthful outcome? | Finding |
|---:|---|---|---|---|
| 1 | Failure before dispatch (pre-claim sandbox / cancellation) | `pending`; no claim | Yes | Pre-check before claim; sandbox not weakened (ADR-03 §4.5, §9.8). |
| 2 | Failure before the DB transaction (post-claim, pre-handler gate) | `approved`, dispatch set, no link -> reconcile failed `result_type=''` | Yes, if recovery runs | The executor's notApplied is the signal; the apply must re-read before marking failed (R-1). |
| 3 | Failure during the transaction | Rollback; proposal `approved`, no link -> failed `result_type=''` | Yes | `with_transaction` rolls back; use the held conn; no `database::execute` inside (`database.rs:2997-3027`). |
| 4 | Transaction commits, caller gets no response | `applied` + link + receipt | **Not as written** | The executor's catch-all returns `notApplied`; the apply's step 11 marks failed/reports “Nothing was changed” without re-reading the link (R-1). |
| 5 | Executor throws after a successful write | Same as #4 | **Not as written** | `classifyAfterThrow` is unreachable for a handler throw because the ONE executor catches it (`toolExecutor.ts:13787-13804`); step 11 is the only path and does not re-read. |
| 6 | Two simultaneous apply attempts | One `claim()` wins; loser re-reads actual status | Yes in principle | The current code says “already approved” on any false claim; the revision changes it to re-read. The transaction's `status='approved'` and the UNIQUE link are second/third guards. |
| 7 | User cancels before commit | `pending` or `failed` `result_type=''`; no link | Yes | Checks before claim, before dispatch and before the handler; once the transaction starts it settles. |
| 8 | User cancels after commit | `applied` + link + receipt; no rollback | Yes | A committed write is never interrupted; the apply reports the result. |
| 9 | Receipt cannot be read | `applied` from the link/receipt; task read-back may fail -> “created, not read back” | Yes if the success response arrived | If the response was lost, #4 applies. The task row is the proof; do not mark failed. |
| 10 | Task edited after creation | `applied` + link; card says “edited since” | Yes | `task_update` does not write `created_by_proposal_id` (`entities.rs:1162`); metadata replacement is provenance-only (P-17). |
| 11 | Manual retry | New row with `occurrence_id = failed id`; fresh approval | Yes, except the retry-row check | A retry row is not retryable; the failed row must be an original `failed`, `result_type=''`, no link. The occurrence chain (I-2) must not block the legitimate re-raise. |
| 12 | Meeting source changes during apply | Transaction re-reads under `BEGIN IMMEDIATE`; stale -> expire, no task | Yes for the apply | The date-resolution basis race (R-10) is a pre-upsert gap; the apply's own source check is inside the transaction. |

### 5.2 Findings

**F-1 (blocking). A committed task can be reported as “Nothing was changed”.**
This is the central recovery hole. The proposed algorithm has two failure paths:

- step 10 “if the executor throws or the command returns an error -> `classifyAfterThrow`”;
- step 11 “if `wasApplied` is false -> ... `markFailed` ... report ‘Nothing was changed’”.

The ONE executor catches every handler throw and every rejected `tauriAdapter.invoke` and returns
`{content:'Failed to ...', metadata:{notApplied:true,isError:true}}`
(`toolExecutor.ts:13787-13804`). It does not rethrow. Therefore a throw/rejection **after**
`task:create` has committed (a post-IPC `recordCreatedTo`, `recordAiCreation`, `emitDataChanged` or
an `invoke` whose response was lost) reaches step 11, not step 10. Step 11 calls `markFailed`; the
CAS fails because the proposal is already `applied`, and step 11’s text tells the user “Nothing was
changed” unless the implementation independently re-reads (which the step does not require before the
mark). This is exactly the misrepresentation the package exists to prevent.

**Smallest correction:** in the `wasApplied === false` branch, **always re-read the proposal and the
link** for a meeting proposal (or at least when `dispatch_started_at` is set) before calling
`markFailed`. If `applied` + link -> report applied (“the write landed; confirmation was
interrupted”); if `approved` + link -> uncertain, no retry; if the status changed to
`expired`/`denied` -> report the actual status; if `approved` + no link -> mark failed
`result_type=''`. Also make the post-apply `atlas_activity` write non-fatal: a receipt/telemetry
failure after a committed apply must not turn the result into `failed`. The same re-read should
handle the transaction's `conflict`/`field_mismatch` metadata; `field_mismatch` may fail (no write),
but `conflict` must re-read rather than be marked failed.

**First independently testable correction (for R-1):** drive the real
`approveAndApplyProposal`/`toolExecutor` path with a meeting proposal whose `task:create` succeeds
and whose post-IPC handler step throws (inject a throwing post-commit hook or make
`recordCreatedTo` throw). Assert: the task exists with `created_by_proposal_id`, the proposal is
`applied`, and the apply result is applied, **not** “Nothing was changed”. This test fails against
the proposed step 11 and passes with the re-read-before-mark correction. It needs no UI and no live
provider.

**F-2 (blocking). Recovery ownership is undefined.**
See R-5. The “next review load” is not an owner. A live claim in a second window can be reconciled
to failed before its dispatch marker. The transaction's status check prevents a duplicate, so this
is a liveness/truthfulness defect, not a data-corruption defect, but the contract does not say how
recovery knows the claim is dead. Add a claim-owner/epoch or a conservative “claimed, not confirmed”
state requiring a user action; do not auto-fail on a bare `approved` row.

**F-3 (required). The occurrence chain is bounded twice.**
See I-2. The manual retry chain is bounded at one by §7 (“a retry row is not retryable”); the
expired re-raise chain is unintentionally bounded at one by the “more than one blocking terminal
row” rule. Decide which is intended and write it once.

**F-4 (minor). Not every CAS/transition is named in the algorithm.**
ADR-03 §8 says every CAS is checked, and INV-34 repeats it. The step-by-step algorithm is less
complete: `markFailed` false (step 11) has no explicit re-read branch; `deny` (decline) has no CAS
description; the DB constraint collisions (unique link, unique dedupe) are only in §9.2/§9.7; the
`atlas_proposal_expire` expected-status extension is promised in §8 but not in the command list in
§10. These are implementation checklist gaps, not a design change. Add them to the P-7/P-9 gates.

**F-5 (pass).** The atomic task+receipt, the UNIQUE link, the no-title-matching rule, the
“approved is never success” rule, the edited-task receipt and the cancellation-before-commit rules
are sound in intent. The issues above are the missing branches, not the core design.

---

## 6. Authorization and containment

| Check | Result | Evidence / finding |
|---|---|---|
| Rust validates task-only proposal tool names at creation | **PASS (PROPOSED)** | `atlas_meeting_proposal_upsert` validation items 4/8 (ADR-02 §10); `MEETING_V1_TOOL_ALLOWLIST=["create_task"]`. |
| Rust validates at apply | **PASS (PROPOSED)** | `task_create` transaction step 1 requires `source_kind='meeting'`, `tool_name='create_task'`, `action_type='create_task'` (ADR-03 §5.2). |
| Trusted execution context binds proposal, project and source | **PASS (PROPOSED)** | `proposalApplicationId` in `ToolContext`; project from the proposal; meeting id read by Rust from the proposal/meeting row. The model never supplies it. |
| Model-supplied arguments cannot select proposal authority | **PASS (PROPOSED)** | The `create_task` handler strips `proposalId`/`_proposalId` and uses only `context.proposalApplicationId` (ADR-03 §4.3/§7; N3-01). |
| Existing authorization and lifecycle gates remain effective | **PASS WITH R-2** | Sandbox (`toolExecutor.ts:4488-4500`), project scope (`:4514-4531`), one-shot authority (`:4560-4578`), envelope (`:4599-4620`), lifecycle (`:4677-4695`), cancellation (`:4733-4739`). The freeze race is R-2. |
| `approved-proposal` cannot escalate to a different tool | **PASS for meeting; residual generic path** | `originRequiresHumanApproval('approved-proposal') === false` and `create_task` is not in `GATED_APPROVAL_TOOLS` (`humanApproval.ts:65-78, 138-149`). The meeting allowlist is Rust-enforced. The pre-existing Mission/communication proposal path still trusts its producer's `toolName`; no meeting row can use it, but the generic path has no Rust allowlist. Record as pre-existing residual, not a B3 regression. |
| V-10 containment is separately specified and blocks activation of the report-only claim | **PASS** | ADR-01 §4.4; P-1; B3-O11; checklist A2.2/A5.6. The writer is `toolExecutor.ts:5472-5529` -> `processMeetingNoteWithAI` -> `aiIntegration.ts:76-119`; it is live. P-1 removes only the deferred block and keeps `create_note`. |
| Write classification is implemented before exposing any apply operation | **PASS** | No `apply_*` tool in v1; `writePredicate.ts:46-137` has no `apply_` prefix, but `create_task` is a write by prefix. P-4 is optional until an apply tool is exposed. The `apply_workflow_proposals` tool is explicitly classified. |
| Background-apply guard | **PASS (PROPOSED)** | Scope §7 C-19; INV-28. No file under `autonomousAgent`, `jarvis`, `playbooks`, the Telegram bridge, the Rust API server or the renderer bridge may import/call the meeting upsert/apply; only the review surface may. A source guard is specified. |

**A-1 (blocking).** The lifecycle check is not in the transaction (R-2).
**A-2 (blocking).** The five-way project binding is overwritten, not checked (R-4).
**A-3 (informational).** The generic `approved-proposal` path is pre-existing and not introduced
by B3. The meeting allowlist is the correct B3 boundary; do not claim the generic path is
Rust-allowlisted. If the owner wants that closure, it is a separate P-7 follow-up, not a B3 v1
requirement.

---

## 7. Prerequisite consistency

### 7.1 P-0...P-17 as written

| ID | Class as written | Depends on | Consistency finding |
|---|---|---|---|
| P-0 | Decision | — | Correct; no code. |
| P-1 | Pre-B3 security/authority P0 (separate) | P-0 | Correctly separated from task-only B3; activation gate for the “decisions are report-only” claim. The mojibake claim is correctly withdrawn (`toolExecutor.ts:5475-5485` is valid UTF-8; the writer is at `:5472-5529`, `aiIntegration.ts:76-119`). |
| P-2 | Pre-B3 safety; subsumed by P-3 | P-0 | Correct; keep as a source guard only. No duplicate implementation. |
| P-3 | Pre-B3 safety | P-0 | Correct; retires the two direct paths. It is the one-path precondition. |
| P-4 | Optional / future gate | — | Correctly not a v1 blocker; `writePredicate` has no `apply_`. |
| P-5 | Pre-B3 honesty (parallel) | P-0 | Correctly not a technical blocker; required before the review UI ships. |
| P-6 | B3 design (Phase 1) | P-0 | The classification is the source of R-7. |
| P-7 | Pre-B3 reliability | P-0; P-6 for the contract | The dependency on P-6 and the C2 gate create the ordering ambiguity (R-7). |
| P-8 | B3 implementation | P-6, P-7 | Correct. |
| P-9 | B3 implementation | P-8, P-17 | **Understates P-12**: the pre/post revalidation branch is P-12. The sequence S6 (P-12) before S8 (P-9) is right, but the dependency is missing (R-8). P-17 is a soft provenance dependency, not the proof; state that. |
| P-10 | B3 implementation | P-6, P-8 | Correct. |
| P-11 | B3 implementation | P-9, P-10 | **Understates P-12** (stale/reconciliation messages) and P-5 (report-only label). The sequence is right; the table should say so (R-8). |
| P-12 | B3 implementation | P-8 | Correct. |
| P-13 | Separate workstream | — | Correct; not a B3 runtime dependency. Do not make it a C blocker. |
| P-14 | Separate | — | Correct. |
| P-15 | Separate | — | Correct; the atomic task command re-reads the meeting, but the editor CAS is separate. |
| P-16 | Separate | — | Correct. |
| P-17 | B3 provenance (small) | P-0 | Correctly not the proof link; the atomic link is. The P-9 dependency on P-17 is therefore a provenance gate, not an exactly-once gate; state that. |

### 7.2 Findings

**PR-1 (blocking classification). P-6/P-7/C is circular on one reading.**
README §1 and checklist C2 say C (implementation start) requires P-3 and P-7 to pass. P-7’s
dependency cell says “P-0; P-6 for the contract”. P-6 is classed “B3 design (Phase 1)” and “not a
C2 pre-B3 code gate”, and S2 (P-6) precedes S3 (P-7). If P-7 needs P-6 and P-6 is only implemented
after C, then C -> P-7 -> P-6 -> C. If P-6 is done before C, then the statement “P-6 is not a C2
gate” is materially false (it is a transitive prerequisite). **Smallest correction:** either
(a) make P-6 an explicit pre-C design artifact (still production-unwired) and say so; or (b) split
P-7 into the generic reliability fixes (pre-C) and the meeting-specific dispatch/post-claim hooks
(B3, after P-6). The architecture does not change; the gate does.

**PR-2 (required). P-9/P-11 dependencies are understated.**
P-9 cannot meet its gate (“every stale condition expires; pre/post revalidation”) without P-12’s
meeting branch. P-11 cannot show stale/reconciled states without P-12. The sequence already puts
P-12 before P-9/P-11; the dependency table should match. No cycle, but an implementer reading only
the table could start P-9 too early.

**PR-3 (informational). P-17 is not load-bearing for B3.**
The atomic link is the proof; P-17 is provenance and a fallback. The package says this in P-17 and
ADR-03 §5.1, but P-9’s dependency cell still lists P-17. It is a small, sensible prerequisite, not
a correctness gate; keep it, but do not claim the link depends on it.

**PR-4 (pass).** No unrelated documentation or general technical debt is made a B3 blocker. P-13 is
separate; P-14/P-15/P-16 are separate; P-4 is optional; P-1/P-5 are activation gates; P-2 is
subsumed. The P-1/P-3/P-5/P-6/P-7/P-8/P-10/P-12/P-17/P-9/P-11 sequence is the right relative order.
The P-13 guard’s counts (128/105/23, 23 tabs) are inherited from revision 2, not re-counted in this
pass; the guard must regenerate them at implementation. That is a docs-workstream risk, not a B3
blocker.

**PR-5 (pass).** The acceptance claims in P-6/P-8/P-9/P-10/P-11/P-12 are gates with tests, not
results claimed as already proven. The package labels runtime claims NOT VERIFIED (11-SOURCE-LEDGER
§12). That is honest.

---

## 8. Consolidated remaining contradictions and smallest corrections

| ID | Severity | Contradiction | Exact location | Smallest correction |
|---|---|---|---|---|
| **R-1** | **Blocking** | A committed task can be reported as “Nothing was changed” because the executor catch-all turns a post-commit handler error into `notApplied`, and the apply’s step 11 does not re-read the proposal/link. `classifyAfterThrow` is unreachable for that case. | ADR-03 §7 steps 10-11; §9.1-9.2; `toolExecutor.ts:13787-13804`; `actionProposals.ts:323-353` | On any `wasApplied === false` after dispatch, re-read the proposal and link; if `applied`+link -> report applied; if `approved`+link -> uncertain; if status changed -> report actual; only mark failed with no link. Make the post-apply Activity write non-fatal. Handle `conflict`/`field_mismatch` metadata explicitly. |
| **R-2** | **Blocking** | The lifecycle decision is outside the SQLite transaction; a freeze/close between the executor gate and the transaction can create a task in a non-manageable project. A lifecycle refusal after claim is classified `failed`, not `expired`. | ADR-03 §4.1, §5.2, §9.3; INV-26; `toolExecutor.ts:4677-4695`; `database.rs:3008-3027` | In the `task_create` proposal transaction, re-read the project and refuse/expire unless `lifecycle='active'` and status is not `completed|archived|cancelled`; or CAS a lifecycle snapshot. Classify an executor lifecycle refusal as expiry. |
| **R-3** | **Blocking (identity)** | First-save + reorder: `ord:n` resolves to a different item, so the promotion rule returns `conflict` and strands the pending row, contradicting §13.6/INV-09. | ADR-02 §6.2 step 5, §6.3 condition 2, §13 item 6; INV-09 | For `ord:` locators, fall back to the unique content-anchor relocation even if the ordinal now resolves to a different item; keep the “different token at a token-bearing locator = different item” rule only for `id:`/`no:`. Add the reorder-on-first-save test. |
| **R-4** | **Blocking (authority)** | The five-way project binding is overwritten by `{...frozenArgs, projectId: proposal.projectId}` instead of refusing a mismatch. | ADR-03 §4.1, §4.3; INV-25 | Refuse/expire when `frozenArgs.projectId` is present and differs from `proposal.projectId`; only inject when absent. Add a tampered-args test. |
| **R-5** | **Blocking (recovery)** | “Recovery” has no claim owner; a live claim in another window can be auto-failed before its dispatch marker. | ADR-03 §6.1, §9.3, §9.7; P-7 | Do not auto-fail `approved`/no-dispatch without a claim-owner fact (process/boot id + epoch) or a conservative timeout; or use a neutral “claimed, not confirmed” state requiring a user action. |
| **R-6** | **Required (identity)** | Multiple expired rows make the next legitimate re-raise a `conflict`; the expired chain is unintentionally bounded at one. | ADR-02 §7.1 (last row), §7.2; ADR-03 §9.5 | Evaluate terminal blocking against the occurrence-designated row (plus applied/denied), or state the expired chain is bounded at one and change the “re-extract after fixing” advice. Add E1→E2→E3. |
| **R-7** | **Required (prerequisite)** | C requires P-7; P-7 depends on P-6; P-6 is “not a C2 gate” and “Phase 1”, so the gate is circular or P-6 is a de facto C gate. | README §1; 06 §2; 09 §1-2; 12 C2 | Make P-6 an explicit pre-C design artifact, or split P-7’s generic fixes from the meeting-specific hooks. |
| **R-8** | **Required (prerequisite)** | P-9/P-11 do not list P-12, although their gates need the meeting precondition/pending reconciliation. P-9/P-17 is provenance-only. | 06 §2 P-9/P-11/P-17 | Add P-12 to P-9/P-11’s dependency cells (the sequence already has it), and label P-17 as provenance. |
| **R-9** | **Required (date/evidence)** | The named resolver returns the first date and has no ambiguity signal, so “more than one day/ambiguous range -> needs_review” is not implementable. The due-date field-evidence validation says Rust compares a phrase to an ISO day, while §5.5 says it does not re-run the parser. | ADR-02 §5.5 items 3/5, §10 item 14; `communications/dates.ts:136-249` | Add a bounded ambiguity detector in the same date module, or narrow the claim; and state the due-date validation as presence + valid ISO day, not semantic equality. |
| **R-10** | **Required (date basis)** | `source_meeting_date` is read by Rust from the fresh meeting row, while the app resolved a relative date against an earlier read; a meeting-date edit between them stores a stale resolved day with a fresh snapshot. | ADR-02 §10 item 16, §11 steps 3/7/8; ADR-03 §5.2 step 3 | Pass the resolution-basis day and require it to equal the fresh row, or re-resolve/refuse. |
| **R-11** | **Low (naming/scope)** | README calls the column `extraction_engine`; document 05 says `source_extraction_engine`; ADR-02 validates `extractionEngine`. The README’s “metadata” list omits `source_item_token`. | revision-3 README §3; 05 §2; ADR-02 §10 | Use one column name (`source_extraction_engine`) everywhere; name the token. |
| **R-12** | **Low (minor rules)** | “Any `actionBy`/`dateRequired` edit expires” vs “only supplied fields”; non-empty token change not classified; `deny`/`markFailed` false branches not in the algorithm; Activity failure after commit not stated non-fatal. | ADR-02 §6.2 step 4, §6.4, §8; ADR-03 §7-8 | Use the supplied-field rule; state the token-change rule; add the CAS false branches and the non-fatal Activity rule. |

**R-1 and R-2 are the two that prevent ARCHITECTURE GO. R-3...R-10 are contract corrections
required before owner approval of A/B. R-11/R-12 are low clarifications that can be resolved in the
same correction pass; they do not reopen architecture discovery.**

---

## 9. Owner decisions required

The package’s own open decisions remain correctly open:

1. **B3-O9 local extraction** — allow clearly-labelled, app-validated local proposals, or refuse
   local extraction. The quality of the 4B is NOT VERIFIED; the deterministic validation is the
   same either way.
2. **B3-O10 structured `actionBy`/`dateRequired`** — include them as evidence, or record the loss
   of the owner/date the current direct paths use. The contract’s recommended evidence path is
   implementable (with R-9/R-10).
3. **B3-O14 atomic task link** — approve `tasks.created_by_proposal_id` and the transactional
   command. This is the only design here that meets the no-duplicate/no-uncertain standard; without
   it, the honest state is `unconfirmed` with no retry.
4. **B3-O15 meeting-date correction** — expire date-bearing proposals, or define a re-resolution
   flow with fresh approval. R-10 is the safeguard either way.
5. **B3-O16 retry after dispatch** — safe manual retry with link proof + fresh approval, or honest
   loss. The link makes the recommended path safe; the occurrence chain (R-6) must not block it.
6. **B3-O11 V-10 blocking** — block B3 activation on V-10 containment, or run it as an independent
   P0 with the app-wide claim corrected. The reviewer recommends blocking any meeting review that
   claims decisions are report-only.
7. **B3-O12 documentation governance** — authorise the separate docs workstream now or later. It is
   not a B3 runtime gate.

**Additional owner acknowledgement for this verification:** approve R-1...R-10 as **bounded
contract corrections** to Revision 3 (not a new architecture), with R-11/R-12 as clarifications.
If the owner does not want to change the text before signing A/B, the alternative is to accept the
specific residual (R-1: a committed task can be reported as not applied; R-2: a task can be created
after a freeze) — which the reviewer does not recommend.

---

## 10. Final verdict

1. **Scope: PASS.** The ten required scope points are consistently specified. The only wording
   issue is the column name (R-11). Local extraction is a proposed owner choice, not a contradiction.
2. **Identity contract: FAIL (bounded).** The content anchor + token + value + occurrence design is
   the right one, but    R-3 (first-save + reorder), R-6 (expired chain), R-9 (date ambiguity and
   due-date validation), R-10 (date basis) and R-12 (minor rules) are internal contradictions. They are safe failures,
   not a reason to redesign the anchor.
3. **Persistence and schema feasibility: FEASIBLE WITH CONDITIONS.** The additive columns, the
   `tasks.created_by_proposal_id` link, the partial indexes and the scalar-offset evidence are
   implementable with `sha2`/`rusqlite` and the existing migration pattern. The schema-version
   posture (next free, not reserved) is correct. The conditions are R-9/R-11 and the original
   `dateRequired` display note.
4. **Atomic apply feasibility: FEASIBLE IN PRINCIPLE; NOT COHERENT AS WRITTEN.** Steps 3-6 can be
   one real `BEGIN IMMEDIATE` transaction in `task_create` using the held connection. Steps 1-2 are
   split: the final source check is inside, the lifecycle authority is outside. The exact races are
   R-2 (freeze/close), R-4 (five-way overwrite), R-10 (date basis) and R-5 (recovery owner). No
   second task-writing engine is introduced.
5. **Crash/recovery safety: NOT SAFE AS WRITTEN.** The atomic link and receipt are the right
   design; R-1 (post-commit misreport), R-5 (recovery ownership) and R-6 (occurrence chain) must be
   corrected. No case silently creates a second task; the misrepresentation is the failure.
6. **Authorization safety: PASS WITH CONDITIONS.** Rust creation/apply allowlists, trusted
   `proposalApplicationId`, one-shot content-bound authority and the existing gates are correct.
   R-2 and R-4 must be closed. The generic `approved-proposal` path is a pre-existing residual, not
   a B3 regression; do not claim it is Rust-allowlisted.
7. **Prerequisite correctness: PASS WITH CORRECTIONS.** P-1/P-4/P-5/P-6/P-13/P-17 are correctly
   reclassified; P-2 is subsumed; P-13/P-14/P-15/P-16 are separate. R-7 (P-6/P-7/C) and R-8
   (P-9/P-11/P-12) must be fixed in the matrix. No other cycle or duplicate requirement was found.
8. **Remaining contradictions:** R-1...R-12 above. R-1/R-2 are blocking; R-3...R-10 are required
   contract corrections; R-11/R-12 are low clarifications.
9. **Owner decisions:** B3-O9, O10, O14, O15, O16, O11, O12, plus the R-1...R-10 correction
   acknowledgement.
10. **Final: CONDITIONAL — BOUNDED CONTRACT CORRECTIONS REQUIRED BEFORE OWNER APPROVAL.**
    The architecture is directionally **GO**; the text is not yet coherent enough to be **GO**.
    It is not **NO-GO** because no correction requires a new table (beyond the additive columns),
    a new executor, a new approval engine, a new proposal store, a new decision register or a
    changed identity model.

### 10.1 Minimum safe correction sequence (no implementation authorisation)

1. **R-1** — add the re-read-before-mark-failed rule, the `conflict`/`field_mismatch` handling and
   the non-fatal Activity rule to ADR-03 §7/§9; add the first test in §10.2.
2. **R-2** — add the in-transaction project lifecycle/status refusal (or a CAS snapshot) to
   ADR-03 §5.2 and the `task_create` branch, and classify an executor lifecycle refusal as expiry.
3. **R-4** — change the authority construction to refuse a `frozenArgs.projectId` mismatch.
4. **R-3/R-6/R-9/R-10** — correct the identity/date rules in ADR-02 §5-7/§10/§6.3; add the
   reorder-first-save, E1→E2→E3, “Monday or Friday”, and meeting-date-basis tests.
5. **R-7/R-8** — make the P-6/P-7/C ordering one explicit ordering and add P-12 to P-9/P-11.
6. **R-11/R-12** — align the column name and the minor rules.
7. Re-read the corrected text only; no new discovery, no new ADR, no implementation.

### 10.2 The first independently testable correction

**R-1 test (do this first):** a meeting proposal is approved; `task:create` commits; a post-IPC
handler step throws (or the IPC response is lost). The apply must re-read the proposal and the
`created_by_proposal_id` link, report **applied**, and never print “Nothing was changed”. A test
that asserts the old step-11 behaviour (“failed, Nothing was changed”) fails against the current
text; the corrected algorithm passes. This is a pure/executor test with a real on-disk SQLite and a
fake model; it needs no UI, provider or installer.

**This review does not authorise implementation.** Owner approval of A/B, the correction pass, and
a separate C authorisation remain required. No migration, installer, launch, production database,
Settings, credential, provider call or Git mutation was performed by this pass.

---

## Appendix A — Source verification ledger (read-only)

| Claim | Source at the baseline | Class |
|---|---|---|
| HEAD is `404f418f8ed1e599300df372f5ed923af403be94`; schema 42 | `git rev-parse HEAD`; `src-tauri/src/database.rs:2841` (`PRAGMA user_version = 42`) | PROVEN |
| Task create INSERT / sort order / metadata / explicit columns | `src-tauri/src/commands/entities.rs:727-866` | PROVEN |
| Task row mapper reads positional 0-18; `task_get` uses the same shape | `src-tauri/src/commands/entities.rs:894-915, 918-956` | PROVEN |
| `task_update` replaces metadata when the key is present; never writes a proposal link | `src-tauri/src/commands/entities.rs:1154-1162` | PROVEN |
| `tasks` has no link column today; `metadata` default `'{}'` | `src-tauri/src/database.rs:483-503` | PROVEN |
| `meeting_minutes` shape; whole-blob update; no CAS; project can change | `src-tauri/src/database.rs:111-142`; `src-tauri/src/commands/registers.rs:2131-2161` | PROVEN |
| Meeting item shape; `coerceItem` random id; legacy `i-d{n}`/`i-a{n}` | `src/renderer/components/meetings/meetingMinutesTypes.ts:29-37, 331-379, 396-406` | PROVEN |
| Raw blob reader; `normaliseMinutesText` | `src/renderer/lib/meetingMinutesEdit.ts:30-36, 249-259` | PROVEN |
| `minutesDay` returns `''` when unknown; no created-date substitute | `src/renderer/lib/meetingMinutesService.ts:96-117` | PROVEN |
| `formatMinutesForModel` prints itemNo/topic, content, actionBy/dateRequired | `src/renderer/lib/meetingMinutesService.ts:522-565` | PROVEN |
| `resolveCommunicationDate` resolves the FIRST usable date | `src/renderer/lib/communications/dates.ts:136-249` | PROVEN |
| `containsHedging` exists | `src/renderer/lib/communications/findings.ts:261-271` | PROVEN |
| `atlas_action_proposals` v35/v36 shape and indexes | `src-tauri/src/database.rs:2210-2236, 2327-2329` | PROVEN |
| `atlas_proposal_create` validates only mission/communication, accepts caller key, `INSERT OR IGNORE` | `src-tauri/src/commands/proposals.rs:133-214` | PROVEN |
| `atlas_proposal_list` source_kind/prefix, limit 1-200, no meeting filter | `src-tauri/src/commands/proposals.rs:231-290` | PROVEN |
| `claim`/`mark_applied`/`mark_failed`/`deny`/`expire` CAS | `src-tauri/src/commands/proposals.rs:295-367` | PROVEN |
| `revalidateProposal` communication then Mission; no meeting branch | `src/renderer/lib/actionProposals.ts:190-249` | PROVEN |
| `approveAndApplyProposal` ignores `expire`/`claim`/`markApplied`/`markFailed` booleans; catch does not classify; `sessionId` mission-proposal | `src/renderer/lib/actionProposals.ts:275, 279, 297, 324, 353, 381-384` | PROVEN |
| `wasApplied` treats `notApplied`/`isError`/`skipped`/refusal sentence as false | `src/renderer/lib/toolOutcome.ts:44-59` | PROVEN |
| Executor cancellation/sandbox/scope/authority/envelope/lifecycle/approval order | `src/renderer/lib/toolExecutor.ts:4464-4472, 4488-4500, 4514-4531, 4560-4578, 4599-4620, 4677-4695, 4716-4739` | PROVEN |
| `create_task` handler: project resolution, provenance, date/status normalization, duplicate check, `task:create`, `metadata.createdId` | `src/renderer/lib/toolExecutor.ts:5107-5245` | PROVEN |
| Handler throw/rejection catch-all returns `notApplied/isError` | `src/renderer/lib/toolExecutor.ts:13787-13804` | PROVEN |
| `originRequiresHumanApproval('approved-proposal')` false; gated set | `src/renderer/lib/humanApproval.ts:65-78, 118-149, 197-209` | PROVEN |
| `writePredicate` has no `apply_` prefix; `create_task` is a write | `src/renderer/lib/writePredicate.ts:46-137` | PROVEN |
| `createSystemAuthority` one-shot/content-bound | `src/renderer/lib/atlasRuntime/mutationAuthority.ts:296-317` | PROVEN |
| `projectAuthority` canCreateProposal/canApplyMutation; unknown fails closed | `src/renderer/lib/projectLifecycle.ts:192-287` | PROVEN |
| `blockMutationForProjectId` skips a null project; fails closed on a read error | `src/renderer/lib/projectAuthority.ts:78-110` | PROVEN |
| `isUserTurnContext` is false for the apply context (no raw message/scope/envelope/policy); `projectAuthorityRefusal` returns null | `src/renderer/lib/toolExecutor.ts:2376-2423` | PROVEN |
| `meeting_minutes_update` no CAS; `MeetingMinutesDialog.handleSave` writes `{...data, language}` | `src-tauri/src/commands/registers.rs:2131-2161`; `src/renderer/components/meetings/MeetingMinutesDialog.tsx:476-496` | PROVEN |
| V-10 writer: `create_note` timer/keywords -> `processMeetingNoteWithAI` -> tracker/brief/counts | `src/renderer/lib/toolExecutor.ts:5472-5529`; `src/renderer/lib/aiIntegration.ts:76-119` | PROVEN |
| `eventBus.emit` catches listener errors | `src/renderer/lib/eventBus.ts:294-331` | PROVEN |
| `dropModelInferredFields` keeps a supplied value when there is no user message | `src/renderer/lib/atlasRuntime/mutationProvenance.ts:271-319` | PROVEN |
| `parseNaturalLanguageDate` accepts a number or ISO string; local end-of-day for a string | `src/renderer/lib/toolExecutor.ts:3322-3380` | PROVEN |
| `with_transaction` `BEGIN IMMEDIATE`/COMMIT/ROLLBACK on the held guard | `src-tauri/src/database.rs:3008-3027` | PROVEN |
| `database::execute` takes the global mutex | `src-tauri/src/database.rs:2997-3003` | PROVEN |
| `sha2 = "0.10"` and bundled `rusqlite 0.32.1` are available; `unicode-normalization` is NOT in `Cargo.toml` today | `src-tauri/Cargo.toml:36, 82` | PROVEN |
| Tool counts 128/105/23, 23 tabs | Revision 2 measurement; not re-counted in this pass | INHERITED / NOT RE-VERIFIED |

### What was not run

- No `npm test`, `npm run test:e2e`, `npm run test:e2e:tauri`, `cargo test`, `npm run gen:bindings`,
  `npm run build`, `build.ps1` or installer.
- No native WebView2 harness or built binary.
- No live provider, mailbox, calendar or Telegram call.
- No migration drill, backup/restore drill, real-database copy open or installer/upgrade check.
- No product source, test, schema, migration, Settings, credential or production file change.
- No stage, commit or push.

Every runtime claim in this report is therefore **NOT VERIFIED** unless it is marked PROVEN as a
source fact. The source contracts above are PROVEN at the baseline; the behaviour of a built B3
implementation is not.

---

## Appendix B — Review scope and non-authorisation

This report verifies the **Revision 3 proposed contracts** against the current source, schema and
both prior reviews. It does not approve the package, does not authorise implementation, and does not
substitute for the owner’s A/B/C/D decisions. It does not edit any proposed Revision 3 document.
It creates only this file under the existing B3 review directory.

**Final independent verdict: CONDITIONAL — BOUNDED CONTRACT CORRECTIONS R-1...R-10 REQUIRED BEFORE
OWNER APPROVAL (R-1/R-2 blocking; R-3...R-10 required corrections); ARCHITECTURE DIRECTION SOUND;
NO NEW DISCOVERY. NOT IMPLEMENTATION-AUTHORISED.**
