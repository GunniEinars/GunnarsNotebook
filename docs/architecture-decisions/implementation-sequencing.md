# Implementation Sequencing Recommendation

> **STATUS: PROPOSED — NOT APPROVED.**
> This is a sequence, not an authorisation. No step may start until the owner approves the scope and
> the three ADRs.
>
> Baseline: `404f418f8ed1e599300df372f5ed923af403be94`

---

## 1. What "done" means for B3

B3 is done when a user can:

1. open a meeting minutes record with actionable items and decisions;
2. ask the app to extract proposals;
3. see each proposal with its source quote, target, proposed change and certainty;
4. approve or decline each one (or select several and approve them as N decisions);
5. see exactly which canonical row was created/updated, read back from the store;
6. restart and see the same proposal state and the same created rows;
7. edit the meeting or freeze the project and have stale proposals expire truthfully, not apply;
8. see decisions as durable project records (if decisions are in scope) with source and history;
9. get no duplicate task/decision from a second extraction or a second approval;
10. get a truthful refusal when anything is stale, ambiguous, frozen or failed.

That is the acceptance target. Anything else is scope.

---

## 2. Preconditions (Gate 0)

Do not start implementation until all are written down:

- **Scope**: tasks only, or tasks + decisions + milestone impacts.
- **ADR-01**: A / B / C, with the owner's reason.
- **ADR-02**: extend `atlas_action_proposals`; accept the meeting source contract and the dedupe
  correction.
- **ADR-03**: per-item review; accept the state/receipt/idempotency contract.
- **Schema v43**: accepted (or B3 narrowed to tasks-only with no decision table).
- **Separate tracks**: D-01/D-01b, D-05, V-04, D-02/D-03 scheduled or explicitly deferred.
- **V-10**: the existing unapproved decision writer is scheduled before any decision UI ships.

If any of these is unanswered, the implementation will encode an assumption the owner has not
approved.

---

## 3. Recommended sequence

### Step 0 — Correct the current-state docs (parallel, small)

- Create `docs/ARCHITECTURE.md`; make `AGENTS.md`/`GEMINI.md` adapters; move release notes to
  `docs/releases/` (doc 9).
- Correct the schema/tool/tab/branch/Telegram/worker claims.
- Why first: the implementation will be reviewed against these facts; stale facts cause wrong
  decisions (e.g. “no workers”).
- Proof: the docs guard passes; no code change.

### Step 1 — Correct the B3 contract (no production wiring)

- V-01: meeting/item-scoped dedupe key; invert the cross-meeting test.
- V-02: field evidence for every consequential field on every applicable kind.
- G-04/V-03: raw-item locator (`id:` → `no:` → `ord:` + text hash); never the random coerced id.
- Add tests that fail against the old contract.
- Why first: extraction built on the old contract would encode the wrong identity.
- Proof: unit tests; no production import.

### Step 2 — Persistence (schema v43)

If decisions are in scope (ADR-01 C):

- `project_decisions` table + indexes + Rust commands (create/read/list/status).
- One-time idempotent import from `decisionActionTracker` (decisions only; no actions).
- `decisionStatus.ts` owner.

If ADR-02:

- meeting source columns on `atlas_action_proposals`;
- Rust create validation for `source_kind='meeting'`;
- binding regeneration with `npm run gen:bindings` (not bare `cargo test`);
- list filter.

Proof:

- additive, re-runnable migration;
- real-database migration drill on a **copy**;
- backup/restore drill with a decision row and a meeting proposal;
- no destructive change to existing tables.

**Stop condition:** if the migration cannot be additive, stop and re-design; do not rewrite a live
table.

### Step 3 — Extraction pipeline

- Read the **raw** meeting blob; build item keys/refs/hashes.
- Validate the meeting/project/lifecycle.
- Run the bounded extraction (cloud-only in v1 unless the owner approves local).
- Validate with the corrected contract; persist proposals only.
- Dedupe/supersede/terminal handling per ADR-02 §4.3.
- No task/decision/link/meeting write.

Proof:

- real SQLite: canonical counts unchanged;
- two meetings/two items distinct;
- same meeting twice → zero new rows;
- legacy item resolves;
- frozen project refuses;
- a malformed/ambiguous item is reported, not guessed.

### Step 4 — Apply contract

- Extend `revalidateProposal` with the meeting branch.
- Per-item `approveAndApplyProposal` path; no batch endpoint.
- Source marker on created rows; `entity_links` after read-back.
- `wasApplied` + read-back receipt.
- V-05 recovery for a claimed-but-unconfirmed row.
- V-11 tool classification (`apply_meeting_proposals` write; `extract_meeting_proposals` named read).
- `create_task` duplicate rule distinguishes a different source marker.
- `create_decision` handler (if C).

Proof:

- frozen/edited/deleted meeting expires;
- same proposal twice → one row;
- crash after claim → recovered;
- one failure does not stop the rest;
- no success on refusal;
- no second row with the same title from the same proposal.

### Step 5 — Review UI + decisions UI

- Meeting proposal surface (reuse the communication card pattern).
- Per-item approve/decline; “Approve selected (N)” is a loop.
- Receipt list with read-back ids/titles and per-item status.
- Decisions section/tab if C; meeting detail shows decisions; handover section.
- `list_decisions` read tool; `create_decision` not advertised in v1.
- Native: approve/decline, restart, frozen refusal, bulk stop.

Proof:

- the UI never shows “done” for a refused item;
- a bulk stop leaves applied items and reports the rest;
- a restart preserves proposal/decision state;
- the handover includes decisions.

### Step 6 — One path (do not ship two)

- Redirect `MeetingIntelligence.createTaskFromActionItem` and
  `MeetingMinutesDialog.createItemTask` to the executor or retire them.
- Fix D-04 (`assignedTo` → `assignee`) if any direct path remains temporarily.
- Persist or remove D-07's ephemeral decisions.
- Gate/retire V-10's deferred decision writer.
- Add a source guard: no direct `task:create` in the meeting UI; no `addDecision` from the deferred
  path.

Proof:

- a native meeting→task uses dedupe/authority/provenance;
- a note create no longer records decisions without approval;
- a grep/test fails if a direct path returns.

### Step 7 — Acceptance

- `npx tsc --noEmit` 0.
- Full unit suite.
- Rust suite `--test-threads=1`; `npm run gen:bindings` if bindings changed.
- ESLint 0 errors; `lint:ps1` clean.
- Real-database migration/backup drills on a **copy**.
- Native WebView2 harness on the built binary, isolated data root, outbound neutralised.
- Live provider extraction (if quality is claimed) with a bounded sample; record model, provider,
  cost and failures.
- Documentation guard.
- No “production certified” claim from a mock; distinguish PROVEN / VERIFIED / NOT VERIFIED.

### Parallel separate track

- D-01/D-01b conversation durability.
- D-05 Playbook retire/repair.
- V-04 dialog CAS (after a two-window reproduction).
- D-02/D-03/D-08 store ownership docs.
- D-10/D-12 low-priority fixes.

Do not merge these into the B3 commit series.

---

## 4. Gates and stop conditions

| Gate | Passes when | Stop if |
|---|---|---|
| **G0 Design** | Scope + 3 ADRs + schema decision written | Any ADR unanswered |
| **G1 Contract** | V-01/V-02/G-04 tests fail old, pass new | The contract still uses a title-only or random id |
| **G2 Persistence** | v43 additive; copy drills pass | A destructive migration or a lost backup assertion |
| **G3 Extraction** | proposals only; idempotent; isolated | Any canonical row written; any random id stored |
| **G4 Apply** | per-item; stale expires; idempotent; read-back; V-05 | A second row for one proposal; a success on refusal |
| **G5 Native** | built binary journey + restart | Only mocks/tests pass |
| **G6 One path** | D-04/D-06/D-07/V-10 closed | A direct `task:create` or unapproved decision writer remains |
| **G7 Acceptance** | all gates + full suite + live (if claimed) | A gate is skipped or a mock is counted as production |

---

## 5. Smallest shippable B3 (if the owner wants less)

**Tasks-only B3 (ADR-01 A):**

- Steps 0, 1, 2 (proposal columns only), 3, 4, 5 (tasks only), 6, 7.
- No `project_decisions` table; `record_decision` and `milestone_impact` remain `applyPath:'none'`
  report-only.
- Decisions shown as read-only text with the quote; no status/history.
- This still closes the duplicate-task and unapproved-write problems.

**No-schema B3 (not recommended):**

- ADR-01 B (tracker) + a separate meeting-source table (the rejected ADR-02 option) or a durable
  `commitment_id` workaround.
- This re-creates the two-identity problem and is not recommended. If the owner chooses it, record
  the risk explicitly.

---

## 6. What not to do

- Do not implement extraction before V-01/V-02/G-04 are corrected.
- Do not add a second proposal/approval/executor path.
- Do not let a meeting UI call `task:create` directly.
- Do not write a decision without an approval or a human UI action.
- Do not use `coerceItem`'s random id as a source key.
- Do not rely on a title as identity.
- Do not batch-approve without per-item receipts.
- Do not ship a decision UI while V-10's unapproved writer is live.
- Do not bundle D-01/D-01b/D-05/V-04 into the B3 implementation.
- Do not call a mock-based test “production proof”.
- Do not migrate, install, launch or push in this design pass.

---

## 7. Estimated shape (not a time commitment)

| Work | Relative size | Risk |
|---|---|---|
| Docs governance | small | low |
| Contract corrections | small | low (tests only) |
| Schema v43 + Rust + drills | medium | medium (migration/backup) |
| Extraction | medium | medium (provider quality; identity) |
| Apply + recovery | medium | high (authority/idempotency) |
| Review UI | medium | medium |
| One path + authority cleanup | medium | high (touches existing UI/writer) |
| Acceptance | large | medium |

The risk is concentrated in **apply** and **one path**, not in extraction. Sequence accordingly.
