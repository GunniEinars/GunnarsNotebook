# ADR-01 — Canonical Decision Model

> **STATUS: PROPOSED — NOT APPROVED.**
> This ADR selects a decision model for B3. It does not implement it, migrate it, or authorise it.
>
> Baseline: `404f418f8ed1e599300df372f5ed923af403be94`
> Related: [`ADR-02`](ADR-02-meeting-proposal-identity.md), [`ADR-03`](ADR-03-review-apply-contract.md),
> [`D-01-D-07-validation-matrix.md`](D-01-D-07-validation-matrix.md).

---

## 1. Context

B3 is "meeting minutes → tasks / decisions". The tasks half has a proven path: `create_task`,
duplicate detection, the one executor, `wasApplied()` and `entity_links`. The decisions half does
not have a canonical owner.

The question is not "can a decision be stored somewhere?" — several places can hold text. The
question is:

> **Can a meeting decision be represented as a durable, project-bound, source-addressable record
> with a status lifecycle, an authority boundary, duplicate prevention and a user-facing retrieval
> path — using an entity that already exists?**

The Architecture Discovery answered "no canonical decision entity exists" (doc 11 §3). That answer
was **incomplete**: it did not list `decisionActionTracker`, a durable project-scoped decision and
action tracker. This pass found it (V-09) and evaluated it against the contract. It is the closest
existing entity, but it is not canonical and cannot become canonical without effectively rebuilding
it.

This ADR therefore compares:

- **A. Decisions remain report-only.**
- **B. Decisions use an existing entity** (specifically `decisionActionTracker`).
- **C. Decisions become a new canonical table.**

The recommendation is **C**, with the existing tracker's data model and data imported rather than
duplicated. If the owner narrows B3 to tasks only, **A** is the correct answer and C is deferred.

---

## 2. Evidence

### 2.1 What exists at the baseline

| Candidate | Source | What it actually is | Source identity | Status lifecycle | Authority / review | Query / retrieval | Verdict |
|---|---|---|---|---|---|---|---|
| `meeting_minutes.data` (`items[]`, legacy `decisions[]`) | `database.rs:111-142`; `meetingMinutesTypes.ts:331-405` | The meeting document; items are prose sections | Meeting id; item id only if persisted; legacy arrays have synthetic ids | None | Written by the minutes editor (user) | Read by `read_meeting_minutes`, UI | **Source document**, not a decision record |
| `meeting_intelligence` | `database.rs:334-341`; `settings.rs:422-480`; `MeetingIntelligence.tsx:224-253` | An analysis cache keyed by `(project_id, notebook_id)` | Project + notebook, not meeting/item | None (overwritten whole) | Written by the analysis panel | Read by the analysis panel | **Analysis cache**, not a decision register |
| `projectIntelligence` `DecisionItem` | `projectIntelligence/types.ts:314-318`; `overview.ts:1061-1374` | Derived "decision needed" items (`rfi_awaiting`, `change_order`, `meeting_action`, …) | Derived row id at read time | None | Computed | Project overview | **Derived view**, not a decision made |
| `project_memory_assertions` | schema v41; `assertions.rs` | Durable user-promoted/manual claims | Assertion id; no meeting/item | Only retracted/active | User-only origin | Memory Vault | **User memory**, not project decisions |
| `artifacts` / Work Products | schema v40; `artifacts/*` | Authored documents with revisions and publications | Artifact/revision/block ids | Revision history | User/Atlas via the executor | Workspace, publish | **Document**, not individually queryable decisions |
| `atlas_action_proposals` | schema v35/v36; `proposals.rs` | A proposal to change a canonical row | Project + source kind + source id + dedupe key | `pending/approved/applied/denied/failed/expired` | Durable proposal + human decision | Proposal cards | **Proposal**, not a decision record |
| `notes` | schema v1 | Free text | Note id | None | User/Atlas | Notes page | **Free text** |
| **`decisionActionTracker`** | `decisionActionTracker.ts:15-39, 74-99, 444-470`; `durableState.ts:31-32, 132-168` | A project-keyed map of `TrackedDecision` and `TrackedAction`, mirrored to `app_state` under `gunnars_notebook_decisions_actions` | `id` (`dec_<timestamp>_<random>`) + `projectId` + optional `meetingId` | `active / superseded / archived`; `supersedeDecision` **mutates the old text** | Written by `aiIntegration.processMeetingNoteWithAI`; no approval, no evidence validation | No UI consumer found; `meetingPackGenerator` reads it | **Closest existing entity; not canonical** |

### 2.2 The tracker's exact shape

```ts
// decisionActionTracker.ts:15-25
interface TrackedDecision {
  id: string;                 // dec_<timestamp>_<random>
  projectId: string;
  text: string;
  date: string;               // ISO day / free text
  madeBy?: string;
  reason?: string;
  status: 'active' | 'superseded' | 'archived';
  relatedActions: string[];   // action ids
  meetingId?: string;         // the source meeting/note id, when known
}
```

Durability: `saveToStorage()` writes the whole map to `writeDurable(DURABLE_KEYS.decisionsActions)`;
`loadFromStorage()` reads the localStorage cache in the constructor (`decisionActionTracker.ts:444-470`).
`durableState.ts` says the database wins on read, but `readDurable` itself reads localStorage; the
tracker is constructed at module import time and does not re-load after `hydrateAllDurableState()`
(`App.tsx:195-198`). **PROVEN** limitation: a restored database value can be invisible to the tracker
for the session because the in-memory maps were populated from the pre-hydration cache.

### 2.3 The tracker is already written outside the authority boundary (V-10)

`create_note` schedules `processMeetingNoteWithAI` 45–60 seconds later
(`toolExecutor.ts:5472-5528`). That function calls:

```ts
addDecision(projectId, decision, meetingId);          // tracker
decisionTracker.addAction(projectId, action.task, …); // tracker
projectStateManager.addDecision(...);                 // project state
projectStateManager.addActionItem(...);               // project state
await updateBriefWithMeeting(projectId, analysis);    // transient brief
```

(`aiIntegration.ts:76-117`)

There is:

- no human approval;
- no quote/evidence validation;
- no project lifecycle re-read;
- no cancellation token;
- no `wasApplied()` / read-back;
- no guarantee the note is a meeting record rather than a note containing the word "meeting".

This is the exact class of "second writer" the repository removed elsewhere (the retired
`agentPool`). It means the tracker is not merely a passive store; it is an **unapproved decision
writer** today.

### 2.4 The tracker's action half duplicates tasks

`TrackedAction` (`decisionActionTracker.ts:27-39`) is a second action-item list beside `tasks`.
`TrackedDecision.relatedActions` points at those action ids, not at task ids. B3's action items must
create real `tasks` through the executor; importing the action half would create a second task
universe. Any decision model must therefore use **tasks as the action owner** and decisions as the
record of what was decided.

### 2.5 What the contract needs

From the mission and `b3Proposals.ts`:

- project binding;
- source meeting identity;
- source item identity;
- decision text and status;
- authority and approval;
- references and entity links;
- duplicate prevention;
- update/reversal history;
- user-facing retrieval and editing;
- SQLite migration impact;
- Atlas/JARVIS reuse.

---

## 3. Options

### Option A — Decisions remain report-only

`record_decision` stays `applyPath: 'none'` (`b3Proposals.ts:99-103`). The UI shows decisions as
read-only text with the source quote. No status, no owner, no query beyond the meeting.

**Pros:** zero schema, zero migration, lowest risk; matches the current contract; no new authority
surface.

**Cons:** "decisions" are not tracked; a decision cannot be superseded or revoked; the user cannot
see decisions across meetings; the existing tracker's unapproved writer remains as a second,
inconsistent decision list; B3's decisions half is a display feature, not a record.

**When it is correct:** if the owner narrows B3 to tasks only, or explicitly accepts that decisions
are narrative rather than tracked records.

### Option B — Decisions use the existing `decisionActionTracker`

Declare the tracker the one decision entity. Extend `TrackedDecision` with source/item/proposal
fields; add dedupe and append-only supersede; add a decisions UI; add `list_decisions`; gate the
apply path.

**Pros:** no schema migration; reuses the existing data and the `meetingPackGenerator` consumer;
keeps one decision store if the deferred note writer is also gated; the data model is already close.

**Cons (each PROVEN from source):**

1. **It is a cache-backed app_state JSON document, not a table.** The tracker loads the whole
   project map into memory and writes the whole map back. There is no row-level read, query, index,
   CAS, or per-record concurrency.
2. **It is not hydration-safe.** The singleton is constructed at import time and reads
   localStorage; `App.tsx` hydrates the database asynchronously afterwards. A restored value can be
   missed for the session.
3. **It mutates history.** `supersedeDecision` appends `" (SÍÐAR BREYTT: …)"` to the old text
   (`decisionActionTracker.ts:130-142`) instead of recording a superseding row. The old decision's
   original text is lost.
4. **It has no duplicate prevention.** `addDecision` always pushes a new random id
   (`decisionActionTracker.ts:74-99`). Re-running extraction duplicates every decision.
5. **It conflates decisions with a second action list.** `TrackedAction` is not `tasks`.
6. **It is already written without approval** by the deferred `processMeetingNoteWithAI` path
   (V-10). Making it canonical would make that path a canonical writer.
7. **It has no user-facing surface.** No page/component calls `getDecisionLog`; only
   `meetingPackGenerator` reads `getDecisions`.
8. **Its ids are random and its source identity is only `meetingId`**; there is no item key, quote,
   quote hash or proposal link.

**Verdict:** B is the reuse-first candidate, but the existing contract is **not sufficient**. To
make B safe we would have to replace its storage semantics, add per-record identity/dedupe/history,
fix hydration, gate the existing writer, add a UI, and separate decisions from actions — i.e. build
most of C inside a JSON blob. That is not less work; it is the same work with weaker persistence
guarantees.

### Option C — A new canonical `project_decisions` table

A single additive table (schema v43), with the existing tracker's **data model** reused and its
**data imported once**. The tracker becomes a legacy read-only adapter; no new writer targets it.

**Pros:**

- one canonical owner, row-addressable, queryable by project/status/meeting;
- durable history: supersede/revoke append, never mutate the old text;
- source identity and proposal link are columns, not conventions;
- unique constraints make idempotency structural;
- backup coverage is automatic (`backup.rs` derives tables from `sqlite_master`);
- handover can include a decisions section;
- Atlas/JARVIS parent can read it through one tool;
- no app_state hydration race;
- the deferred unapproved writer can be retired without leaving a canonical shadow store.

**Cons:**

- schema migration + Rust commands + tests;
- one-time import of legacy tracker decisions;
- UI work;
- a new table must be added to `handoverService` and the backup drill assertions;
- a status vocabulary must be owned by a module (`decisionStatus.ts`), not retyped;
- the owner must accept a schema change.

### 3.1 Criteria matrix

| Criterion | A — report-only | B — tracker | C — new table |
|---|---|---|---|
| **Project binding** | The meeting's project only; no decision record | `projectId` stored per decision | `project_id NOT NULL`, FK to projects |
| **Source meeting identity** | The meeting page; no durable decision source | optional `meetingId`; no item/quote/proposal | `source_meeting_id`, `source_item_key`, `source_item_ref`, quote/hash |
| **Decision text and status** | text only | text + active/superseded/archived; supersede mutates text | text + active/superseded/revoked/archived; append-only |
| **Authority / approval** | none (display) | none today; a deferred writer writes without approval (V-10) | `create_decision` through the one executor; proposal-approved or human UI |
| **References / entity links** | none | `relatedActions` points at tracker actions, not tasks; no entity_links | `entity_links` from meeting/item to the decision; task links remain tasks |
| **Duplicate prevention** | n/a | none; random id on every add | unique `proposal_id`; unique `legacy_key`; dedupe at extraction |
| **Update / reversal history** | none | old text overwritten with a suffix | old row preserved; `supersedes_id`/`superseded_by_id` |
| **User retrieval / editing** | read-only in the meeting | no UI consumer found; in-memory project map | SQL by project/status/meeting; project + meeting UI; handover |
| **SQLite migration** | none | none | additive v43 table + indexes |
| **Atlas / JARVIS reuse** | none | renderer-only; no advertised read | `list_decisions` read; parent-only apply; workers read-only |

---

## 4. Tradeoffs

| Axis | A (report-only) | B (tracker) | C (new table) |
|---|---|---|---|
| Schema cost | none | none | one additive table + indexes |
| Migration risk | none | none | low; new table, no destructive change |
| Durable identity | none | random id; add source key | primary key + unique proposal/legacy keys |
| Status lifecycle | none | active/superseded/archived (mutating) | active/superseded/revoked/archived (append-only) |
| History | none | text mutation | old row preserved; supersedes chain |
| Duplicate prevention | none | must add | unique indexes |
| Authority | none | must gate the existing writer | one writer (`create_decision`), one executor |
| Query/retrieval | meeting only | in-memory project map | SQL by project/status/meeting |
| Backup | n/a (no record) | app_state blob | automatic table coverage |
| Handover | none | renderer read | explicit section |
| Atlas/JARVIS | none | renderer-only | `list_decisions`; parent apply |
| Effort | lowest | medium-high (hidden in JSON) | medium-high (explicit) |
| Risk of a second truth | high (tracker remains) | medium (tracker is the truth) | low if tracker is retired |

**The decisive tradeoff:** B looks cheaper because it avoids a migration, but it moves the same
complexity into a whole-document JSON cache that is already written without approval and already
mutates history. C pays a visible, testable migration cost and removes the ambiguity.

---

## 5. Recommended decision (PROPOSED)

> **Adopt Option C: one new canonical `project_decisions` table. Reuse the existing tracker's data
> model and import its decisions once; retire the tracker as a legacy read-only adapter. If the owner
> scopes B3 to tasks only, adopt Option A instead and do not build C.**

This is **conditional** on the owner answering the B3 scope question. It is not a recommendation to
build a decision table "for symmetry"; it is the minimal correct owner for a record that B3 says it
will track.

### 5.1 Table shape (PROPOSED)

```sql
CREATE TABLE IF NOT EXISTS project_decisions (
  id                       TEXT PRIMARY KEY,
  project_id               TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  source_kind              TEXT NOT NULL DEFAULT 'manual',
  -- 'meeting_minutes' | 'note' | 'manual' | 'legacy_tracker'
  source_meeting_id        TEXT NOT NULL DEFAULT '',
  source_item_key          TEXT NOT NULL DEFAULT '',
  source_item_ref          TEXT NOT NULL DEFAULT '',
  source_quote             TEXT NOT NULL DEFAULT '',
  source_quote_hash        TEXT NOT NULL DEFAULT '',
  source_item_text_hash    TEXT NOT NULL DEFAULT '',
  source_meeting_updated_at INTEGER,
  text                     TEXT NOT NULL,
  rationale                TEXT NOT NULL DEFAULT '',
  decided_by               TEXT NOT NULL DEFAULT '',
  decided_at               INTEGER,
  status                   TEXT NOT NULL DEFAULT 'active',
  -- 'active' | 'superseded' | 'revoked' | 'archived'
  supersedes_id            TEXT NOT NULL DEFAULT '',
  superseded_by_id         TEXT NOT NULL DEFAULT '',
  proposal_id              TEXT NOT NULL DEFAULT '',
  legacy_key               TEXT NOT NULL DEFAULT '',
  origin                   TEXT NOT NULL DEFAULT 'user',
  -- 'user' | 'atlas'
  created_at               INTEGER NOT NULL,
  updated_at               INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_decisions_project_status
  ON project_decisions(project_id, status, decided_at DESC);
CREATE INDEX IF NOT EXISTS idx_decisions_meeting
  ON project_decisions(source_meeting_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_decisions_proposal
  ON project_decisions(proposal_id) WHERE proposal_id <> '';
CREATE UNIQUE INDEX IF NOT EXISTS idx_decisions_legacy
  ON project_decisions(legacy_key) WHERE legacy_key <> '';
```

Rationale for the choices:

- **No FK on `source_meeting_id`.** A decision is a project record; deleting the meeting must not
  delete the decision. The source link resolves live; a missing meeting renders as "source meeting
  removed", the same unresolved-link convention as artifacts.
- **`proposal_id` is the idempotency key.** An applied `record_decision` proposal creates at most
  one decision. Re-applying the same proposal returns the existing row, not a second one.
- **`legacy_key` is for the one-time import** from `decisionActionTracker`; it is not used by new
  decisions.
- **`supersedes_id` / `superseded_by_id` are plain text, not FKs.** Backup/restore ordering is
  already a known hazard (`backup.rs` retries); a self-FK would add a third-level chain. The pair
  is validated by the app.
- **`decided_at` is an epoch ms number** for sorting and for the repo's `number`-timestamp
  convention. A date-only source is resolved to local midday so `formatDate` cannot shift the day.
- **`origin` is `user` or `atlas`; no model origin.** A decision recorded from a meeting proposal is
  `atlas`, because Atlas extracted it, but the proposal approval is human. The proposal link is the
  audit trail.

### 5.2 Status vocabulary — one owner

Create `src/renderer/lib/decisionStatus.ts` (PROPOSED) with:

- `DECISION_STATUSES = ['active', 'superseded', 'revoked', 'archived'] as const`;
- `isActiveDecision(d)`, `isSupersededDecision(d)`, `isTerminalDecision(d)`;
- `decisionStatusLabel` (translated in the UI, not in the module);
- aliases for a future vocabulary, but **an unrecognised status is refused on write**, never
  coerced (`registerStatus.ts`'s rule).

**`revoked` is not `archived`:** a revoked decision was undone by a later decision; an archived one
is merely out of view. **`superseded` is not `revoked`:** a superseding decision replaces the
earlier one; a revocation removes it without a replacement. Treating these as one status loses the
reason the decision changed.

### 5.3 Write authority

- **The only B3 writer is `create_decision`**, implemented as a `toolExecutor` handler, classified
  as a **write** by its existing `create_` prefix (`writePredicate.ts:78-136`).
- It is called by the proposal apply path with `createSystemAuthority({ subsystem:
  'approved-proposal', projectId, tools: ['create_decision'], oneShot: true, boundArgs })`, exactly
  as `approveAndApplyProposal` executes a frozen action (`actionProposals.ts:294-319`).
- **It is not advertised to the model in B3 v1.** The tool exists for the apply path and for
  manual, app-owned UI writes; the model must not author a project decision from chat. If the owner
  later wants "Atlas, record this decision", that is a separate authority design with a user-quoted
  text requirement.
- **The manual UI path** (a user typing a decision) uses the same Rust command and reads it back.
  It is an app-owned human action, not a model-originated call.
- **No decision is written without either (a) an approved proposal whose `proposal_id` matches, or
  (b) a human UI action.** A test must assert this.

### 5.4 History and editing

- **No in-place text mutation.** A correction is a **new decision row** with `supersedes_id` set to
  the old row; the old row becomes `superseded` and gets `superseded_by_id`.
- **Revoke** sets the row to `revoked` with a reason (in `rationale` or a future `status_reason`
  field); it does not delete.
- **Archive** hides the row from the active list; it does not change the decision.
- **A decision cannot be deleted from the UI.** If deletion is ever required, it is a separate
  destructive operation with the existing approval gate; not B3.
- The UI shows the chain: `supersedes → text` and `superseded by → text`.

### 5.5 Retrieval and editing surfaces (PROPOSED)

- A **Decisions** section/tab on the project (initially inside the Meetings tab is acceptable; a
  first-class tab is the owner's choice). It lists active decisions, filter by status, source
  meeting, date, owner; shows quote and source link; allows status transitions (supersede/revoke/
  archive) with confirmation.
- The meeting minutes detail shows the decisions recorded from that meeting.
- The handover document gets a Decisions section (all statuses, with source and date).
- `handoverService.ts` must be extended; `handoverCoverage.test.ts` must be updated.
- `list_decisions` is advertised read-only to Atlas. It states the decision text, status, source
  meeting and date; it does not invent a status.

### 5.6 Atlas / JARVIS reuse

- **Atlas chat** reads decisions through `list_decisions`; it does not write them in B3 v1.
- **JARVIS**: workers remain read-only and have no decision tool. If a future JARVIS run proposes a
  decision, it must go through the same proposal/review/apply path as B3, not a worker write; no
  B3 change is made to JARVIS in v1. This preserves the Phase B rule that only the parent writes.
- **Autonomous loop**: no decision tool in `AUTONOMOUS_TOOL_WHITELIST` in B3 v1. A decision is a
  human-reviewed record; the unattended loop must not author one.
- **No new memory store.** Decisions are a register, not a model memory. `project_memory_assertions`
  remains user memory.

### 5.7 Migration from the existing tracker (PROPOSED)

1. **One-time, idempotent import** of `decisionTracker.getDecisions(projectId)` for every project
   that has decisions:
   - `legacy_key = 'tracker:' + old.id`;
   - `source_kind = 'legacy_tracker'`;
   - `source_meeting_id = old.meetingId ?? ''`;
   - `text = old.text` (including any historical `" (SÍÐAR BREYTT: …)"` suffix — do not rewrite it);
   - `decided_at = parse(old.date)`, `decided_by = old.madeBy ?? ''`, `rationale = old.reason ?? ''`;
   - status mapping: `active → active`, `superseded → superseded`, `archived → archived`;
   - `origin = 'atlas'` if a meeting id exists, else `'user'` (best effort; the tracker did not
     record origin);
   - **do not import `TrackedAction` into `tasks`.** Tasks stay canonical; the action half is
     retired.
2. **The tracker becomes read-only for decisions.** Remove/disable `addDecision`, `supersedeDecision`
   and `archiveDecision` as production writers; keep a read-only compatibility facade for
   `meetingPackGenerator` (or adapt that consumer to the new table, which is preferred).
3. **`aiIntegration.processMeetingNoteWithAI` stops writing decisions/actions** (V-10). If the
   note→analysis feature is kept, it must produce **proposals**, not canonical records. This is a
   separate reliability correction; it must land before or with the tracker retirement.
4. **`projectStateManager` decision/action counts** become derived from the new table/tasks or are
   removed; they must not become a second count authority.

### 5.8 Why not import the action half

`TrackedAction` is not a task. It has no executor authority, no duplicate detection, no read-back,
no project lifecycle check and no `wasApplied`. Importing it as tasks would create rows nobody
approved. Importing it as a second action list would preserve the duplication B3 is meant to end.
**Decision: retire the tracker's action half; tasks are the action owner.**

---

## 6. Compatibility impact

| Area | Impact |
|---|---|
| SQLite | Additive v43 table + indexes. No column change to existing tables. `run_migrations` remains re-runnable. |
| Backup / restore | Automatic because coverage is derived from `sqlite_master`. Add the table to the backup drill's reported set and to the restore parity assertions. |
| Handover | New Decisions section; `handoverCoverage.test.ts` must fail until added. |
| Atlas tools | New `list_decisions` (read). `create_decision` implemented but not advertised in B3 v1. `toolScope`, `toolInvariant`, `sandboxEnforcement` must classify it. |
| JARVIS | No new worker tool; parent-only apply. |
| Autonomous loop | No new whitelist entry. |
| Legacy tracker | Read-only; `meetingPackGenerator` adapted; `aiIntegration` no longer writes it. |
| `projectStateManager` | Counts become derived or removed. |
| Documentation | `docs/ARCHITECTURE.md` (PROPOSED, see doc 9) records the new owner; AGENTS/CLAUDE/GEMINI pointer. |
| Backup drill | Must run against a copy holding a decision row and prove the table survives. |

---

## 7. Risks

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| Scope creep: decisions become a full register with owners, reminders, workflows | Medium | High | B3 v1 is read/create/status only; no reminders, no dependencies, no automation. |
| The legacy import duplicates decisions on every launch | Medium | Medium | `legacy_key` unique index; import records a durable watermark; test idempotency twice. |
| A second decision store survives (tracker) | High if not retired | High | Make the tracker read-only; remove its writers; adapt `meetingPackGenerator`; add a grep guard. |
| Unapproved deferred note writer remains | High | High | V-10 correction: retire or convert to proposals; do not ship C with the old writer live. |
| Status vocabulary drifts (string compares) | Medium | Medium | `decisionStatus.ts` owner; `registerStatusParity`-style guard; no page-local enums. |
| Decision text edited in place | Medium | High | Append-only supersede; no update-in-place API; UI only offers status transitions. |
| Meeting deleted, decision source dangles | Medium | Low | No FK; UI renders "source meeting removed"; decision survives. |
| Frozen/closed project | Low | High | All writes check `projectAuthority`/`blockMutationForProjectId`; proposals expire on apply. |
| Backup/restore loses the table | Low | High | Derived backup coverage; drill on a real copy; restore parity assertions. |
| Owner rejects the schema change | Medium | — | Fallback A (tasks-only) or B with the full hardening list; both are recorded. |

---

## 8. Acceptance criteria

The decision model is acceptable only when all of the following are proven:

1. **Schema**: v43 creates `project_decisions` and its indexes; re-running the migration is
   idempotent; a real-database migration drill on a **copy** passes.
2. **Write authority**: no decision row exists without either an approved proposal
   (`proposal_id` non-empty and the proposal status `applied`) or a human UI action — the one
   exception is the one-time legacy import, which is marked `legacy_key`/`legacy_tracker` and is
   idempotent; a test drives the executor and asserts a refused project (frozen/closed/unknown)
   writes nothing.
3. **Idempotency**: applying the same `record_decision` proposal twice yields one decision; the
   second returns the existing row; `proposal_id` is unique.
4. **History**: superseding a decision creates a new row and leaves the old text byte-identical;
   revoking changes status only; no API mutates `text` in place.
5. **Source**: a decision records the meeting id, item key, item ref, quote and quote hash; an
   edited meeting with the quote removed causes the pending proposal to expire, not apply.
6. **Legacy import**: importing a fixture of tracker decisions (including a superseded one with the
   historical suffix) is idempotent, preserves text, and does not create tasks.
7. **Retirement**: after the change, no production code calls `addDecision`/`supersedeDecision`/
   `archiveDecision`; the deferred note path no longer writes decisions; a source guard fails if
   they return.
8. **Retrieval**: `list_decisions` returns text/status/source/date; the project UI and handover show
   the decision; a restart preserves it; Atlas reads it without inventing one.
9. **Backup**: a backup/restore drill on a copy with a decision row preserves the row, its status,
   its source and its proposal link.
10. **Honesty**: a failed persistence returns `notApplied` with the contract sentence; the in-memory
    tracker is rolled back or not updated; no "recorded" claim precedes the database write.

---

## 9. Rejected alternatives and conditions

- **A is rejected for full B3** because "decisions" would not be records; it is the correct
  recommendation **if and only if** the owner scopes B3 to tasks only.
- **B is rejected as the canonical model** for the eight source-proven reasons in §3. It is the
  fallback if the owner refuses a schema change; the fallback must include all of §5.1–§5.6
  semantics inside the tracker, plus the hydration and authority fixes, and must still retire the
  action half.
- **Artifacts as a decision log** is rejected: a document is not queryable by status/source and
  editing one decision rewrites a revision, not a record.
- **`project_memory_assertions`** is rejected: it is user memory, not project truth; extending it
  would turn a user-memory store into a shadow register.
- **`meeting_intelligence`** is rejected: it is a per-notebook analysis cache, not a per-meeting
  decision record.
- **`atlas_action_proposals`** is rejected as the decision store: a proposal is a decision **point**
  about a change, not the decision **made**; reusing it would give "applied" two meanings and lose
  the active/superseded/revoked lifecycle.

---

## 10. Owner decisions required

1. **Is the decisions half in B3 scope?** If no → Option A; stop here.
2. **Does the owner accept an additive schema v43 table?** If no → Option B with the full hardening
   list, or Option A.
3. **Should historical tracker decisions be imported?** Recommended yes; idempotent, no task import.
4. **Who may create a decision outside a meeting proposal?** Recommended: a human UI action only;
   no model-authored decisions in B3 v1.
5. **May a decision be edited?** Recommended: no in-place edit; supersede with a new row.
6. **Does the meeting deletion keep the decision?** Recommended: yes, with "source meeting removed".
