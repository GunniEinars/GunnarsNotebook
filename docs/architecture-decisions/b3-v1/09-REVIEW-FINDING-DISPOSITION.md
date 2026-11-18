# 09 - Review Finding Disposition

> **STATUS: PROPOSED B3 ARCHITECTURE - AWAITING OWNER APPROVAL.**
> Every material finding in
> [`reviews/INDEPENDENT-B3-ARCHITECTURE-REVIEW.md`](../reviews/INDEPENDENT-B3-ARCHITECTURE-REVIEW.md)
> is mapped here to a disposition. This is a trace for the owner, not a claim that the review's
> runtime gaps were closed.
>
> **APPROVED B2 BASELINE:** `404f418f8ed1e599300df372f5ed923af403be94`, schema 42.

---

## 1. Disposition vocabulary

| Label | Meaning |
|---|---|
| **INCORPORATED** | Adopted in this package as proposed. |
| **INCORPORATED WITH CHANGE** | Adopted, but the contract or citation was corrected. |
| **DEFERRED** | Out of B3 v1; recorded with a revisit trigger. |
| **NOT APPLICABLE TO V1** | Moot because v1 does not build that capability. |
| **CORRECTED** | The review statement itself was inaccurate; the corrected fact is recorded. |
| **REJECTED** | Not adopted, with a reason. |
| **OPEN** | Requires the owner's decision. |

---

## 2. Review verdicts and ADR conditions

| Review item | Disposition | Where |
|---|---|---|
| ADR-01: ACCEPT WITH REQUIRED CHANGES, conditional on scope; no legacy import | **INCORPORATED WITH CHANGE** - v1 adopts Option A; Option C deferred; import removed | [`02-ADR-01-DECISION-MODEL.md`](02-ADR-01-DECISION-MODEL.md) |
| ADR-02: ACCEPT WITH REQUIRED CHANGES (identity, duplicate text, atomic supersede, Rust key) | **INCORPORATED WITH CHANGE** - anchor identity rather than item-key identity; locator refresh | [`03-ADR-02-MEETING-PROPOSAL-IDENTITY.md`](03-ADR-02-MEETING-PROPOSAL-IDENTITY.md) |
| ADR-03: ACCEPT WITH REQUIRED CHANGES (high-impact claim, allowlist, throw, risk/RFI deferral, post-claim revalidation) | **INCORPORATED** | [`04-ADR-03-REVIEW-APPLY-CONTRACT.md`](04-ADR-03-REVIEW-APPLY-CONTRACT.md) |
| Documentation governance: ACCEPT WITH REQUIRED CHANGES (tool-neutral canon, guard first, adapters) | **INCORPORATED WITH CHANGE** - `docs/PROJECT_DOCTRINE.md` + generated mandatory block | [`10-DOCUMENTATION-GOVERNANCE.md`](10-DOCUMENTATION-GOVERNANCE.md) |
| "No ADR is approvable exactly as written" | **INCORPORATED** - all three are revised; none is presented as approved | This package |
| "Task-only B3 is the shortest safe path" | **INCORPORATED** - v1 is task-only | [`01-B3-V1-SCOPE.md`](01-B3-V1-SCOPE.md) |
| "Do not declare implementation authorised" | **INCORPORATED** - checklist separates A/B/C/D; C is not granted | [`08-OWNER-APPROVAL-CHECKLIST.md`](08-OWNER-APPROVAL-CHECKLIST.md) |

---

## 3. Owner decisions O-1...O-14

| ID | Review recommendation | Disposition | This package |
|---|---|---|---|
| **O-1** | Decide tasks-only vs tasks+decisions first | **OPEN** - proposed tasks-only | A1.1/A1.3 |
| **O-2** | Option C if decisions; A if not; never B | **INCORPORATED WITH CHANGE** - A for v1; C deferred; B rejected | ADR-01 §1, §3 |
| **O-3** | No legacy import | **INCORPORATED** | ADR-01 §5 |
| **O-4** | Extend `atlas_action_proposals`; no second table | **INCORPORATED** | ADR-02 §1, §10 |
| **O-5** | Per-item with optional bulk; reuse `approveAndApplyProposal`, `claim`, `createSystemAuthority`, `wasApplied`; no new engine | **INCORPORATED** | ADR-03 §1, §3-5 |
| **O-6** | Manual extraction on a saved meeting; cloud-first; Local report-only/refused | **INCORPORATED** | Scope §3; ADR-02 §9 |
| **O-7** | V-10 containment before any decisions UI; preserve `create_note` | **INCORPORATED** - blocking prerequisite P-1 | ADR-01 §4; P-1 |
| **O-8** | Tool-neutral canonical file; CLAUDE/GEMINI adapters | **INCORPORATED WITH CHANGE** - `docs/PROJECT_DOCTRINE.md` is canonical; adapters carry a generated block | Doc 10 |
| **O-9** | Decide D-02/D-03 store ownership | **DEFERRED** - separate docs/product decision; B3 does not read either store | Deferred S-4 |
| **O-10** | D-01 fix or accept | **DEFERRED** - separate workstream; no B3 dependency demonstrated | P-14 |
| **O-11** | D-04 `assignedTo` -> `assignee` before B3 | **INCORPORATED** - P-2 | P-2 |
| **O-12** | Retire/redirect D-06; persist or label D-07 | **INCORPORATED** - P-3 retires; P-5 labels | P-3, P-5 |
| **O-13** | Tool name `create_decision`; `record_decision` is a kind | **NOT APPLICABLE TO V1** - no decision tool; the rule is recorded for the deferred phase | ADR-01 §6.2 |
| **O-14** | Defer Risk/RFI applies | **INCORPORATED** - deferred D-5 | Deferred D-5 |

---

## 4. Evidence corrections R-1...R-8 (and new corrections)

| ID | Review correction | Disposition | Corrected fact |
|---|---|---|---|
| **R-1** | Package mixes baseline-HEAD and working-tree facts | **INCORPORATED** - this package labels source facts at HEAD and docs as uncommitted | Source verification §1 |
| **R-2** | `evidence_text` is added at `database.rs:2329`, not 2229 | **INCORPORATED** | Verified at 2329 (v36), 2340 stamp |
| **R-3** | Tool counts are 128 / 105 / 23, not 127 / 104 / 23 | **INCORPORATED** - measured at HEAD | 128 `name:` entries; 105 local; 23 cloud-only |
| **R-4** | `AiAuditPanel` is historical; `AiActionsPanel` exists | **INCORPORATED** - `AiActionsPanel.tsx:235`; `AiAuditPanel.tsx` absent | Source verification |
| **R-5** | D-11's Telegram claim correction is right | **INCORPORATED** - `api_server.rs:842` verifies; the chat turn is local-backend | Source verification |
| **R-6** | Keep evidence labels strict | **INCORPORATED** - PROVEN / INFERRED / NOT VERIFIED and runtime gaps stated | Everywhere |
| **R-7** | `getContext` calls `ai:getConversation`, not `conversation:get` | **INCORPORATED** | `agentController.ts:6926, 6928`; `tauriAdapter.ts:261` |
| **R-8** | `supersedeDecision` is at `decisionActionTracker.ts:130-142` | **INCORPORATED** | Verified |
| **R-9 (new)** | The review's D-04 citation `entities.rs:855-862` is the metadata/INSERT, not the `assignee` read | **CORRECTED** | `task_create` reads `assignee` at `entities.rs:777-780`; metadata at 855; INSERT at 861-862 |
| **R-10 (new)** | The review's `humanApproval.ts:129-149` line range is approximate | **CORRECTED** | `originRequiresHumanApproval` is `138-149`; the gated set is `65-78` |
| **R-11 (new)** | `phase2-e2e.test.ts:33-57` is a vacuous test that "proves" the deferred writer by matching a literal against a regex | **RECORDED** - P-1 replaces it; it is not evidence | Source verification §6 |
| **R-12 (new)** | `create_task` hardcodes `[]` for dependencies and tags in its INSERT despite parsing them | **RECORDED** - v1 excludes those fields; deferred D-16 | `entities.rs:861-862` |
| **R-13 (new)** | `describeProposal` has no meeting branch; `assistantSituation` filters communication | **INCORPORATED** - ADR-02 §10, P-12 | Verified |

---

## 5. ADR-01 required changes (review §3.5)

| # | Required change | Disposition | Where |
|---|---|---|---|
| 1 | Make the scope condition the first sentence | **INCORPORATED** | ADR-01 preamble |
| 2 | Remove the legacy tracker import from B3 prerequisites | **INCORPORATED** | ADR-01 §5 |
| 3 | Add the honest import alternative if the owner insists | **INCORPORATED** | ADR-01 §5.1 |
| 4 | Pin `create_decision` and treat `record_decision` as a kind | **NOT APPLICABLE TO V1 / RECORDED FOR DEFERRED** | ADR-01 §6.2 |
| 5 | Specify the write boundary (only approved apply + manual UI; not advertised; no loop/JARVIS/Playbook/Telegram) | **DEFERRED WITH THE REGISTER** - no decision writer in v1 | ADR-01 §6 |
| 6 | Drop `source_quote_hash` or define it | **INCORPORATED** - dropped | ADR-01 §6.2; ADR-02 §7 |
| 7 | Add `legacy_unverified` if any import is approved | **INCORPORATED** - future path | ADR-01 §5.1, §6.2 |
| 8 | Add the decision table to `handoverService` and the backup drill as a gate | **INCORPORATED** - future gate; no table in v1 | ADR-01 §6.2, §8 |

---

## 6. ADR-02 required changes (review §4.5)

| # | Required change | Disposition | Where |
|---|---|---|---|
| 1 | Duplicate-statement rule: no ordinal-only key if two items share normalised text; mark for review or require a stable identity | **INCORPORATED** | ADR-02 §4.2 |
| 2 | Ordinal->id transition: resolve the stored key first; require the hash for `ord:` and `id:` | **INCORPORATED WITH CHANGE** - anchor identity + stored locator + locator refresh | ADR-02 §3, §5, §5.1 |
| 3 | Clarify synthetic ids: persisted used as-is, generated never; do not call `coerceItem` when the raw blob is available | **INCORPORATED** | ADR-02 §2, §4.1 |
| 4 | Atomic supersede in Rust or a per-meeting serialization guarantee | **INCORPORATED** | ADR-02 §6.2 |
| 5 | Rust-side key construction/validation; do not trust `dedupeKey` or `toolName` | **INCORPORATED** | ADR-02 §3.3, §8 |
| 6 | Encode or reject `|` in the item-key component | **INCORPORATED** - `enc()` + opaque locator | ADR-02 §3.3, §7 |
| 7 | Define normalisation and hash; curly quotes must not drop a valid item | **INCORPORATED** | ADR-02 §3.4 |
| 8 | Fix the `evidence_text` citation; keep `source_quote` separate | **INCORPORATED** | ADR-02 §7; R-2 |
| 9 | State the transient-proposal alternative and why rejected | **INCORPORATED** | ADR-02 §10 (compatibility) and §1; the reviewed rationale is retained: `apply_workflow_proposals` is conversation-scoped/TTL'd, not durable |

---

## 7. ADR-03 required changes (review §5.8)

| # | Required change | Disposition | Where |
|---|---|---|---|
| 1 | Correct the high-impact statement; enforce a non-gated meeting tool allowlist | **INCORPORATED** | ADR-03 §2.2, §5.4 |
| 2 | Validate `toolName` per source kind in Rust | **INCORPORATED** | ADR-02 §8; ADR-03 §5.4 |
| 3 | Cover the thrown-handler path in V-05 and recovery | **INCORPORATED** | ADR-03 §10 |
| 4 | Defer `create_risk`/`create_rfi` applies or narrow the criteria | **INCORPORATED** - deferred | ADR-03 §2.1; Deferred D-5 |
| 5 | State post-claim revalidation as new work | **INCORPORATED** | ADR-03 §7 steps 3, 6 |
| 6 | Add a cancellation token or scope cancellation to the UI loop | **INCORPORATED** | ADR-03 §12.1 |
| 7 | Add read-back-by-id or narrow the receipt claim | **INCORPORATED** | ADR-03 §7-8 |
| 8 | Define the bulk reporting contract | **INCORPORATED** | ADR-03 §13 |
| 9 | Keep the existing proposal card; no second approval store | **INCORPORATED** | ADR-03 §3 |
| 10 | Add a `meeting:<meetingId>` correlation id branch | **INCORPORATED** | ADR-03 §14; P-12 |

---

## 8. D-class findings

| ID | Finding | Disposition | Where / note |
|---|---|---|---|
| **D-01** | Lost `historySummary` round-trip | **DEFERRED** - separate workstream S-1; no B3 dependency | P-14 |
| **D-01b** | Failed-save fallback unreachable for `Ok(null)` | **DEFERRED** - same track as D-01 | P-14 |
| **D-02** | Two correspondence stores | **DEFERRED** - documentation/product decision; B3 v1 does not read correspondence | Deferred S-4 |
| **D-03** | Two activity logs | **DEFERRED** - documented distinction; B3 writes one activity receipt | Deferred S-4 |
| **D-04** | `assignedTo` vs `assignee` | **INCORPORATED** - P-2 | P-2 |
| **D-05** | Missing `store_meeting_data` handler | **DEFERRED** - separate S-3; B3 does not use it | P-16 |
| **D-06** | Direct `task:create` meeting paths | **INCORPORATED** - P-3 retires | P-3 |
| **D-07** | Ephemeral meeting decisions | **INCORPORATED** - P-5 labels report-only; B3 report-only findings | P-5 |
| **D-08** | `project_briefs` legacy | **DEFERRED** - docs labelling | Deferred S-5 |
| **D-09** | Dead handlers | **DEFERRED** - separate cleanup | Deferred |
| **D-10** | Mojibake | **DEFERRED** - separate cleanup | Deferred S-6 |
| **D-11** | Telegram claim docs stale | **INCORPORATED** - corrected fact; docs migration | Doc 10; R-5 |
| **D-12** | `CreateTaskDialog` no data-changed | **DEFERRED** - separate | Deferred S-7 |
| **D-13** | `get_project_overview` allowlist | **NO ACTION** - intentional bound | - |
| **D-14** | `proposeJarvisWorkflow` no caller | **DEFERRED** - Phase C roadmap | - |
| **D-15** | Duplication | **DEFERRED** - cross-cutting refactor | - |

---

## 9. V-class findings

| ID | Finding | Disposition | Where |
|---|---|---|---|
| **V-01** | Dedupe not meeting/item-scoped | **INCORPORATED WITH CHANGE** - content anchor + stability token; a create is final per anchor | ADR-02 §3, §6.1 |
| **V-02** | Evidence only for `update_task` | **INCORPORATED** - all consequential fields on create | ADR-03 §2.4; P-6 |
| **V-03** | Model-facing minutes carry no item ids; coerced ids are random | **INCORPORATED** - app-computed identity; model returns candidate numbers, never ids | ADR-02 §4, §9 |
| **V-04** | Dialog save has no CAS | **DEFERRED** - P-15; apply revalidation limits B3 exposure | P-15 |
| **V-05** | Stuck `approved` after crash | **INCORPORATED WITH CHANGE** - P-7 + ADR-03 §10; the meeting marker can infer applied, non-meeting rows are marked failed with `result_type='unconfirmed'` (no producer-specific receipt in v1) | P-7, ADR-03 §10 |
| **V-06** | `source_kind` only mission/communication | **INCORPORATED** - new meeting command/columns | ADR-02 §7-8 |
| **V-07** | `INSERT OR IGNORE` can return a terminal row | **INCORPORATED** - disposition + status-aware upsert | ADR-02 §6.1 |
| **V-08** | `evidence_text` truncates at 500 | **INCORPORATED** - `source_quote` exact; refuse >500 | ADR-02 §4.5, §7 |
| **V-09** | Tracker missed by discovery | **INCORPORATED** - ADR-01 evaluates and rejects as canonical | ADR-01 §3 |
| **V-10** | Deferred note writer writes unapproved decisions | **INCORPORATED** - P-1 blocking containment | ADR-01 §4; P-1 |
| **V-11** | `apply_*` would be read as a read | **INCORPORATED** - `apply_` prefix + no tool in v1 | P-4; ADR-03 §5.2 |

---

## 10. N-class findings (new in the review)

| ID | Finding | Disposition | Where |
|---|---|---|---|
| **N-01** | `approved-proposal` exempt from the high-impact card | **INCORPORATED** - truth stated; allowlist non-gated; test | ADR-03 §2.2, §5.4 |
| **N-02** | `atlas_proposal_create` accepts any `toolName` | **INCORPORATED** - Rust allowlist + apply re-check | ADR-02 §8; ADR-03 §5.4 |
| **N-03** | Apply catch does not `markFailed` | **INCORPORATED** - P-7 | ADR-03 §10 |
| **N-04** | `ord:` + hash not unique for duplicate statements | **INCORPORATED** - duplicate-text refusal | ADR-02 §4.2 |
| **N-05** | First save changes the item key from `ord:` to `id:` | **INCORPORATED WITH CHANGE** - anchor identity is unchanged; locator refreshed on re-extraction | ADR-02 §3, §5.1 |
| **N-06** | Supersede is check-then-act | **INCORPORATED** - atomic upsert + partial unique index | ADR-02 §6 |
| **N-07** | Legacy import launders V-10 and uses a note id | **INCORPORATED** - no import; future path rules | ADR-01 §5 |
| **N-08** | Risk/RFI have no metadata/dedupe | **INCORPORATED** - deferred | ADR-03 §2.1; Deferred D-5 |
| **N-09** | `record_decision` used as tool and kind | **NOT APPLICABLE TO V1 / RECORDED** | ADR-01 §6.2 |
| **N-10** | Separator not escaped | **INCORPORATED** - `enc()` + opaque locator | ADR-02 §3.3 |
| **N-11** | `create_task` title rule blast radius; best-effort | **INCORPORATED WITH CHANGE** - no global rule change; honest failure; marker is the identity | ADR-03 §9.3 |
| **N-12** | No cancellation token / read-back | **INCORPORATED** - P-7 + ADR-03 §7-8, §12 | P-7; ADR-03 |
| **N-13** | Duplicate create marked `failed`, not "already represented" | **INCORPORATED WITH CHANGE** - `failed` with a truthful "already represented" receipt naming the existing id; no new status | ADR-03 §7 step 11, §9.3 |
| **N-14** | Normalisation undefined; exact `includes` | **INCORPORATED** - documented normalisation; curly quotes folded; no `\b` | ADR-02 §3.4 |

---

## 11. Blockers B-1...B-9 (review §9.2)

| ID | Blocker | Disposition | This package |
|---|---|---|---|
| **B-1** | Owner scope decision | **OPEN** - proposed tasks-only | Checklist A1 |
| **B-2** | ADR-02 identity corrections | **INCORPORATED** | ADR-02 |
| **B-3** | ADR-03 apply corrections | **INCORPORATED** | ADR-03 |
| **B-4** | D-04/D-06 cleanup | **INCORPORATED** | P-2/P-3 |
| **B-5** | Docs canonical authority + facts | **INCORPORATED** - defined, guard-first; migration separate | Doc 10; P-13 |
| **B-6** | V-10 containment before a decisions UI | **INCORPORATED** - P-1; v1 has no decisions UI beyond report-only | P-1 |
| **B-7** | Remove the legacy import; no note id as meeting id | **INCORPORATED** | ADR-01 §5 |
| **B-8** | Pin `create_decision`; classify `apply_meeting_proposals` | **N/A / RECORDED** - no decision tool; no apply tool; `apply_` prefix added | ADR-01 §6.2; P-4 |
| **B-9** | Defer Risk/RFI or add a marker | **INCORPORATED** - deferred | Deferred D-5 |

---

## 12. Review sequence P-0...P-9 (review §9.5)

| Review item | Disposition | This package |
|---|---|---|
| **P-0** Owner decides scope | **OPEN** | P-0 |
| **P-1** Contain V-10; guard | **INCORPORATED** | P-1 |
| **P-2** D-04 + D-06 | **INCORPORATED** | P-2, P-3 |
| **P-3** `create_decision` classification; `apply_` | **N/A for `create_decision`; INCORPORATED for `apply_`** | P-4 |
| **P-4** Rust meeting validation | **INCORPORATED** | P-8 |
| **P-5** Atomic supersede + duplicate/ordinal rules + hash checks | **INCORPORATED WITH CHANGE** - anchor + locator | P-6, P-8 |
| **P-6** Fix `approveAndApplyProposal` | **INCORPORATED** | P-7, P-12 |
| **P-7** Defer risk/RFI; tasks + decisions | **INCORPORATED WITH CHANGE** - tasks only; decisions report-only | Scope |
| **P-8** Docs facts + guard + canon | **INCORPORATED** | P-13, Doc 10 |
| **P-9** Optional legacy import | **DEFERRED, not a prerequisite** | Deferred D-2 |

---

## 13. New findings from this revision

These are not in the review and are material to the package.

| ID | Finding | Evidence | Disposition |
|---|---|---|---|
| **N2-01** | A meeting item can contain **multiple** actions; a supersede key scoped only to the item would let one action's new value expire another action's proposal. | Source shape (`items[]` are prose sections); the reviewed key had no sub-item anchor. | **INCORPORATED** - the `quote_offset` sub-anchor. |
| **N2-02** | The reviewed "expire pending **and approved**" supersede rule can expire a proposal that is mid-execution and allow a second write. | `claim` sets `approved` before execution (`proposals.rs:295-304`; `actionProposals.ts:279-320`). | **CORRECTED** - only `pending` is superseded; `approved` returns `conflict`. |
| **N2-03** | The approved-proposal apply carries **no `rawUserMessage`**, so `create_task`'s provenance filter classifies the supplied assignee/date as `DERIVED_FROM_CANONICAL_STATE` and keeps them. | `classifyMutationField` (`mutationProvenance.ts:279-311`); `approveAndApplyProposal` does not pass a message. | **RECORDED** - this is why the frozen evidence-backed fields survive the executor; ADR-03 §7. |
| **N2-04** | `create_task` returns `metadata.createdId`, which is the durable result id the apply needs. | `toolExecutor.ts:5239-5244`. | **INCORPORATED** - ADR-03 §7 step 12. |
| **N2-05** | `describeProposal` would render a raw action type for a meeting row. | `actionProposals.ts:419-424`. | **INCORPORATED** - meeting branch in P-12. |
| **N2-06** | `assistantSituation` counts only communication proposals, so meeting proposals would be invisible to chat. | `assistantSituation.ts:291-294, 406-412`. | **RECORDED AS A DELIBERATE V1 CHOICE** - the meeting review is the surface; if later included, add a label. |
| **N2-07** | `phase2-e2e.test.ts:33-57` is a vacuous test that codifies the deferred writer. | It tests a literal string against a regex. | **RECORDED** - P-1 replaces it; do not count it as evidence. |
| **N2-08** | `create_task` hardcodes `[]` for dependencies and tags in the INSERT. | `entities.rs:861-862`. | **RECORDED** - v1 excludes those fields; deferred D-16. |
| **N2-09** | `task_update` preserves `metadata` only when the key is absent; an explicit `metadata: {}` wipes the marker. | `entities.rs:1151`. | **RECORDED** - claim prevents duplicates; recovery fails closed. |
| **N2-10** | A `BEGIN IMMEDIATE` transaction inside the held connection guard must not call `database::execute` again (mutex deadlock). | `database::execute` takes the global mutex; the communications re-seen-message hang is the precedent. | **INCORPORATED** - ADR-02 §6.2. |
| **N2-11** | `meeting_minutes_update` has no Rust CAS; `baseUpdatedAt` is a renderer-side check. | `registers.rs:2132-2161`; `toolExecutor.ts:9718-9729`. | **CORRECTED** - the dialog CAS is V-04/P-15; B3 apply does not rely on it. |
| **N2-12** | `project_id` on `meeting_minutes` is nullable (`ON DELETE SET NULL`), so a meeting can have no project. | v21 migration. | **INCORPORATED** - extraction refuses a meeting without a project. |
| **N2-13** | The reviewed package's ADR-02 cites `database.rs:2229` for `evidence_text`; the actual column is at 2329. | Verified. | **CORRECTED** - R-2. |
| **N2-14** | The reviewed package's ADR-01 cites `decisionActionTracker.ts:444-470` for `supersedeDecision`; the function is at 130-142. | Verified. | **CORRECTED** - R-8. |
| **N2-15** | The reviewed package's ADR-01 says `getContext` tries `conversation:get`; there is no such command. | `tauriAdapter.ts:261`; `agentController.ts:6926-6928`. | **CORRECTED** - R-7. |
| **N2-16** | The V-10 keyword gate's accented Icelandic keywords are mojibake in the source, so they never match; the gate still fires on `fundur`/`meeting`. | `toolExecutor.ts:5475-5487`. | **RECORDED** - P-1 removes the block; a restored writer would need corrected keywords. |
| **N2-17** | `EditTaskDialog` sends `metadata: { attachments }`, and `task_update` replaces metadata when the key is present, so an ordinary task edit wipes the source marker. | `EditTaskDialog.tsx:235`; `entities.rs:1151`. | **INCORPORATED** - P-17 merges existing metadata. |

---

## 14. Review findings not adopted as written

| Finding / recommendation | Why not adopted as written | What this package does |
|---|---|---|
| Include `update_task`, `create_risk`, `create_rfi`, `create_decision` in the B3 apply set | The owner's v1 direction is task creation only; risk/RFI have no marker; `update_task` needs existing-row idempotency; a decision tool needs a register. | Defers them with ADR revisions. |
| Expire `pending` **and** `approved` rows on supersede | An `approved` row may be mid-execution; expiring it enables a second write. | Only `pending` is superseded; `approved` is `conflict`. |
| Use the item locator in the dedupe key | The first save materialises ids and changes the locator; reorder breaks ordinals. | Content anchor + stability token; locator/token reconciliation. |
| Expose `extract_meeting_proposals` / `apply_meeting_proposals` as model tools | No v1 benefit; adds a catalogue/scope/whitelist/claim surface; the UI can call the app-owned path directly. | No model tool in v1; `apply_` prefix protects the future. |
| Keep the legacy import as "yes, one time" | It would launder unapproved V-10 output and mislabel a note id as a meeting id. | No import. |
| Change `create_task`'s title duplicate rule for B3 | Global blast radius; the reviewer's own N-11 flags it. | Honest refusal; deferred D-14. |
| `CLAUDE.md` as the canonical instruction source | Tool-specific authority is fragile; the review itself prefers a neutral file. | `docs/PROJECT_DOCTRINE.md` + generated adapters. |
| A generated adapter that only points (no rules) | An agent that ignores the pointer would miss safety rules. | Each adapter carries a generated mandatory block copied from the doctrine. |

---

## 15. What is still NOT VERIFIED

The review's runtime gaps remain gaps. This package did not close them:

- No built B2 binary was run; no native WebView2 acceptance.
- No live provider extraction; no latency/quality evidence.
- No `npm test`, `cargo test`, migration drill or backup/restore drill.
- No runtime reproduction of D-01, V-09, V-10 or the 45-60 s timer.
- No production database opened.
- No installer/upgrade path.

Every statement in this package is source-level unless it says otherwise. The owner should read the
evidence labels accordingly.

---

## 16. Final mapping

The review's final verdict was **"IMPLEMENTATION GATES NOT PASSED - B3 IS NOT READY TO IMPLEMENT AS
DECIDED."** This package does not claim the gates have passed. It claims only that the **decision
contradictions** identified by the review have a written disposition:

- **Identity:** resolved by the anchor + locator contract (ADR-02).
- **Authorization:** resolved by the non-gated `create_task` allowlist, the explicit high-impact
  truth, the one-shot authority and the lifecycle gate (ADR-03).
- **Dedupe:** resolved by Rust-constructed keys, the atomic upsert and the partial unique index
  (ADR-02).
- **Persistence:** resolved by the additive proposal columns, the receipt columns and the
  read-back (ADR-02/ADR-03).
- **Executor recovery:** resolved by `markFailed` on throw, bounded reconciliation, no automatic
  retry and the marker (ADR-03).
- **Legacy decisions:** resolved by no import, report-only v1 and V-10 containment (ADR-01).

What remains is **owner approval and prerequisite implementation**. Neither is a documentation
problem.
