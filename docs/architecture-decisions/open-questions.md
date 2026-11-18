# Unresolved Questions — Owner Decisions Required

> **STATUS: PROPOSED — NOT APPROVED.**
> These are the questions source evidence cannot answer. Each has options, a recommendation, and the
> consequence of each choice. No question is answered here on the owner's behalf.
>
> Baseline: `404f418f8ed1e599300df372f5ed923af403be94`

---

## How to use this file

- **Q1** decides the scope of the whole package.
- **Q2–Q3** decide ADR-01.
- **Q4–Q7** decide ADR-02.
- **Q8–Q12** decide ADR-03.
- **Q13–Q16** decide governance/operations.
- A “blocking” label means the implementation cannot start that part until the answer is written.
- Recommended answers are **proposals**, not owner decisions.

---

## Q1 — Is the decisions half in B3 scope?

**Question.** Does B3 mean "meeting minutes → tasks" only, or "tasks + decisions + milestone
impacts"?

**Options.**

- **A. Tasks only.** `record_decision` and `milestone_impact` stay `applyPath: 'none'` report-only.
  No decision store. ADR-01 → A.
- **B. Tasks + decisions.** A canonical decision owner is required (ADR-01 B or C).
- **C. Tasks + decisions + milestone impacts.** Adds a third proposal kind and a target-resolution
  path for milestones; larger than B.

**Recommendation.** **B** if the owner wants B3 to close the "decisions are shown but not recorded"
problem; **A** if the priority is a safe task pipeline first. **C** is a later increment; milestone
impacts are report-only until the decision/task paths are proven.

**Why.** The discovery's decisive gap is decisions; but the task pipeline is the smaller, safer
first proof. A two-increment shape (A now, B next) is legitimate and avoids a schema debate in the
first release.

**Blocking.** Yes — everything.

---

## Q2 — If decisions are in scope, which model: A, B or C?

**Question.** Report-only, the existing tracker, or a new canonical table?

**Options.**

- **A. Report-only.** No store; decisions are text in the meeting view.
- **B. Existing `decisionActionTracker`.** No schema; harden the tracker (source/item/proposal keys,
  append-only supersede, dedupe, hydration, authority, UI). Reuse its data.
- **C. New `project_decisions` table.** Additive schema v43; import the tracker's decisions; retire
  the tracker's decision/action writers.

**Recommendation.** **C** if decisions are in scope (ADR-01). **A** if B3 is tasks-only. **B** only
if the owner refuses a schema change and accepts the full hardening list.

**Why.** The tracker is not canonical: it is an app_state whole-document cache, it is not
hydration-safe, it mutates history, it has no dedupe, it conflates decisions with a second action
list, and it is already written without approval (V-10). C is not symmetry; it is the minimal
correct owner for a status-tracked, source-bound record. B is possible but hides the same work in a
weaker store.

**Blocking.** Yes for ADR-01.

---

## Q3 — Does the owner accept schema v43?

**Question.** B3 needs an additive migration: a decision table (if C) and/or meeting source columns
on `atlas_action_proposals` (ADR-02). Is a schema change acceptable?

**Options.**

- **A. Yes, one additive v43.** Preferred.
- **B. No schema change.** ADR-01 B (tracker) and ADR-02's rejected side-table/`commitment_id`
  workaround. Higher identity risk.
- **C. Proposal columns only, no decision table.** Tasks-only B3 + decisions report-only.

**Recommendation.** **A** (or **C** if Q1 = tasks-only).

**Why.** The proposal source columns are not optional for durable meeting identity; overloading
`commitment_id`/`evidence_text` is the "flatten truth" mistake. The decision table is optional only
if decisions are out of scope. A migration drill on a copy is a known, repeatable gate.

**Blocking.** Yes for ADR-02; conditional for ADR-01.

---

## Q4 — Two meetings with the same action title: two tasks or one?

**Question.** Meeting A and Meeting B both say "Send drawings". Is that one action or two?

**Options.**

- **A. Two tasks** (different meetings/commitments).
- **B. One task, linked to both meetings** (the action is the same commitment).
- **C. Ask the user** when the extractor finds a title match.

**Recommendation.** **A** by default, because the meetings are different commitments and the
identity is meeting+item. **B** only when the extractor can show the same owner/due date and the
user explicitly chooses "link to existing". **C** is the fallback for a high-similarity match, not
the default (a question per item is noise).

**Why.** `create_task`'s title dedupe is a safety net, not identity; two meetings can legitimately
produce the same wording. The source marker on the created row distinguishes them. The contract
test currently asserts the opposite (V-01) and must be corrected.

**Blocking.** Yes for ADR-02/ADR-03 dedupe semantics.

---

## Q5 — Is extraction manual or automatic?

**Question.** Does the user press "Extract", or does saving a meeting trigger extraction?

**Options.**

- **A. Manual button** (recommended v1). The user chooses the meeting and the action.
- **B. Automatic on meeting save**, with proposals only and a review queue.
- **C. Automatic on a timer/loop** (like the watchers).

**Recommendation.** **A** for B3 v1. **B** only after the manual path is proven and the user can
see/stop it; **C** is out of scope (it would be a new proactive surface and a quota/cost decision).

**Why.** Extraction is a cloud call and a set of proposals; a manual trigger makes cost, consent and
the review queue explicit. Automatic-on-save is a reasonable v2 if it is bounded and visible.

**Blocking.** Yes for the extraction UX, not for the identity/apply design.

---

## Q6 — Cloud-only or local-capable extraction?

**Question.** May the local 4B extract meeting proposals?

**Options.**

- **A. Cloud-only v1** (recommended). The 4B is not asked to reason over a meeting and produce a
  structured proposal set.
- **B. Local-capable with a strict schema and a safe refusal.**
- **C. Hybrid: local first, cloud on failure.**

**Recommendation.** **A** for v1. **B** only if the owner accepts that a 4B may produce nothing and
that extraction quality is not certified; **C** is a latency/cost decision.

**Why.** The repository's own evidence: the 4B is slow and degrades on multi-step structured work;
the communications analyzer is deliberately cloud-only. A malformed proposal is refused safely, but
the user experience is "nothing happened".

**Blocking.** No for the architecture; yes for the provider path.

---

## Q7 — May a proposal be edited before approval?

**Question.** Can the user change a proposed title/date/owner in the review card?

**Options.**

- **A. No** (recommended). The frozen arguments are the safety property; edit the meeting or decline
  and create manually.
- **B. Yes, with revalidation** — every edited field must be re-evidenced and the proposal args
  re-frozen.
- **C. Yes, unrestricted** — the user becomes the author of the value.

**Recommendation.** **A** for v1. **B** is a later feature with a new evidence/authority design;
**C** breaks the "approval binds exact arguments" guarantee.

**Why.** The proposal card's value is that approval is bound to exactly what the user saw. Editing
after extraction either requires a new proposal or a new authority story. The user can correct the
meeting and re-extract, which preserves the source.

**Blocking.** Yes for the review UI.

---

## Q8 — How are decisions corrected/reversed?

**Question.** If a decision is wrong or later changed, what happens?

**Options.**

- **A. Append-only** (recommended): a correction/superseding decision is a new row; the old row is
  `superseded`/`revoked`; text is never mutated.
- **B. Edit in place** with a revision history.
- **C. Delete** the row.

**Recommendation.** **A**. **B** only if the revision history is a first-class append-only ledger;
**C** is not offered in B3.

**Why.** The existing tracker mutates the old text (`" (SÍÐAR BREYTT: …)"`), which loses the original
decision. A contractual record needs the chain. Delete is a destructive operation with its own
approval.

**Blocking.** Yes for ADR-01.

---

## Q9 — Import historical tracker decisions?

**Question.** The `decisionActionTracker` may hold real decisions. Import them into the new table?

**Options.**

- **A. One-time idempotent import** (recommended) with `legacy_key`, preserving text/status/source.
- **B. Leave them legacy** and start the new table clean.
- **C. Import decisions and actions.**

**Recommendation.** **A**. Do **not** import `TrackedAction` into tasks (C); tasks are canonical and
the action half has no authority/dedupe.

**Why.** Stranding real records is the `durableState` lesson. Importing actions would create rows
nobody approved. The import is idempotent and preserves the historical suffix rather than rewriting
it.

**Blocking.** Yes if Q2 = C.

---

## Q10 — What happens when a meeting is deleted?

**Question.** A pending proposal points at a meeting that is deleted. What should happen?

**Options.**

- **A. Expire pending proposals** with "the source meeting no longer exists"; keep applied decisions
  with "source meeting removed".
- **B. Delete proposals** and depend on the decision's project binding.
- **C. Block meeting deletion while proposals are pending.**

**Recommendation.** **A**. **C** is a possible UX guard but not a hard block; **B** loses the audit.

**Why.** A decision is a project record; it survives the meeting. A pending proposal whose evidence
is gone is not applicable. The `entity_links`/source id can remain as a dangling reference, shown
honestly.

**Blocking.** Yes for the apply contract (expiry reason).

---

## Q11 — Which documentation file is canonical?

**Question.** `CLAUDE.md`, `AGENTS.md`, or a new `docs/ARCHITECTURE.md` as the single source?

**Options.**

- **A. `CLAUDE.md` as the instruction source + `docs/ARCHITECTURE.md` as the current-facts source;
  AGENTS/GEMINI adapters.** Recommended.
- **B. `AGENTS.md` as the instruction source + the same architecture index.** Same structure, swap
  the filename.
- **C. Keep three copies and generate them.** Not recommended.

**Recommendation.** **A** (or B if the owner prefers the vendor-neutral name). The important
property is one hand-edited doctrine file and one checked facts file, not the filename.

**Why.** The three files differ by 650–1,501 lines and already contradict each other on schema,
workers and Telegram. Thin adapters preserve each tool's expected filename without duplication.

**Blocking.** No for B3 code; yes for the design review's factual baseline.

---

## Q12 — What does `approved` mean after a crash?

**Question.** A proposal is `approved`, the process dies before `applied`. What should the next load
show?

**Options.**

- **A. Reconcile** (recommended): look for the source-created row; `applied` if it matches,
  `expired`/`failed` otherwise; never duplicate.
- **B. Leave `approved`** and let the user retry manually.
- **C. Add an explicit `applying` state** and a recovery worker.

**Recommendation.** **A**, using the existing `approved_at` as the claim time. **C** only if the
owner wants an explicit state; it is a schema-visible change.

**Why.** "Exactly once" is false if a claimed row can stick forever. The source marker (ADR-03) makes
reconciliation possible without a second execution.

**Blocking.** Yes for ADR-03 certification.

---

## Q13 — What is the maximum evidence quote?

**Question.** `evidence_text` is capped at 500 chars. What is the B3 quote bound?

**Options.**

- **A. 500 chars, refused if longer** (recommended). A longer "quote" is a summary, not evidence.
- **B. 1,000–2,000 chars** with a new column and a UI scroll.
- **C. No bound** (rely on the provider/DB).

**Recommendation.** **A**. If a real meeting item needs more, the extractor should propose a shorter
exact excerpt, not a longer one.

**Why.** The approval card must show exactly what was approved; a truncated quote is not evidence.
The `source_quote` column can hold the exact bounded excerpt and its hash.

**Blocking.** Yes for ADR-02.

---

## Q14 — Are milestone impacts in scope?

**Question.** Should B3 propose "this decision affects milestone X" as a third kind?

**Options.**

- **A. Report-only** in v1 (recommended). Show the impact, apply nothing.
- **B. Apply** a milestone date/status update through the executor.
- **C. Out of scope.**

**Recommendation.** **A**. **B** is a later increment with its own target-resolution and evidence
rules; **C** is acceptable if the owner wants the smallest B3.

**Why.** Milestone impacts are the least evidenced and the most consequential date change; the
decision/task path should be proven first.

**Blocking.** No; it affects scope size.

---

## Q15 — Which Atlas/JARVIS surfaces may use B3?

**Question.** May chat, the autonomous loop, Telegram and JARVIS read/write decisions and proposals?

**Options.**

- **A. Read everywhere; write only via the proposal review UI/apply path.** Recommended.
- **B. Read everywhere; chat may create decisions directly.**
- **C. Autonomous loop may extract/propose.**

**Recommendation.** **A**. `list_decisions` read is safe; `create_decision` is not advertised in v1;
the autonomous loop has no B3 write tool; JARVIS parent may execute an approved proposal, workers
remain read-only. **C** is a proactive-surface decision with cost/consent implications.

**Why.** The one-assistant/one-executor rule; model-authored decisions are a truth risk; the loop's
existing repeat/approval problems argue against adding a new autonomous writer.

**Blocking.** Yes for the tool catalogue/whitelist.

---

## Q16 — Who owns the separate reliability corrections?

**Question.** D-01/D-01b, D-05, V-04, D-02/D-03 and V-10 need an owner and a release slot.

**Options.**

- **A. A dedicated reliability pass before B3** (recommended for D-01/D-01b and V-10).
- **B. A parallel track during B3** (D-05, V-04, D-02/D-03 docs).
- **C. Defer with a written risk acceptance.**

**Recommendation.** **A** for D-01/D-01b and V-10; **B** for D-05, V-04, D-02/D-03; **C** only with
the risk table in `reliability-remediation.md` signed off.

**Why.** D-01/D-01b are small and improve the B3 chat review; V-10 is an authority defect on the
decision surface. The rest are independent and should not delay B3.

**Blocking.** No for design; yes for the B3 release checklist.

---

## Decision record template

When the owner answers, record it as:

```text
Qn — <question>
Decision: <A/B/C/other>
Reason: <one or two sentences>
Date / owner: <…>
Affects: <ADR/file/step>
```

A decision that is not written down is not a decision; it will be re-litigated in implementation.
