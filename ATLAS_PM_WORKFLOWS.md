# Atlas PM Workflows

**Status:** open — product/workflow work built **on** the frozen Atlas Agentic Foundation v1
(`atlas-agentic-foundation-v1-2026-09-21`, app `3.58.5`). Architecture is closed; this document
catalogues *workflows*, not architecture. If a workflow appears to need a change to the provider
router, the Mission engine, the semantic event system, the Activity store, the proposal engine or
the approval engine, that is a signal to stop and reconsider the workflow, not to evolve the
foundation — see [`AGENTS.md`](AGENTS.md) §0 and [`CLAUDE.md`](CLAUDE.md) §0.

A workflow here means: a PM problem that is solved by **composing existing primitives** —
a Mission type, its evaluator, the deadline window, `atlas_activity`, action proposals, the
approval gate, `toolExecutor`, and the existing register UI.

---

## Workflow catalogue

| # | Workflow | Status | Verdict | Version |
|---|---|---|---|---|
| 1 | [Deliverable Issuance Control](#1-deliverable-issuance-control) | ✅ Shipped | **READY FOR DAILY USE** | `3.59.0` |
| 2 | [RFI Resolution Control](#2-rfi-resolution-control) | ✅ Shipped | **READY FOR DAILY USE** | `3.60.0` |
| 3 | [Project Pulse](#3-project-pulse) | ✅ Shipped | **READY FOR DAILY USE** | `3.61.0` |
| 4 | [Atlas Project Onboarding](#4-atlas-project-onboarding) | ✅ Shipped | **READY FOR DAILY USE** | `3.62.0` |
| 5 | [Live Communications Intelligence](#5-live-communications-intelligence) | ✅ Shipped | **READY WITH CONNECTION LIMITATION** | `3.63.1` |

Verdicts are product judgements, each backed by a native end-to-end run against the shipped desktop
app (real IPC, real SQLite, real UI) — see `docs/BUILD_STATUS.md` for the gate evidence.

**Operational polish (3.62.1)** — after the four workflows shipped, one family of friction showed up
in every one of them, so it was fixed at the source rather than per workflow: **a data refresh must
not take the user's place away.** The Dashboard, the project page and the deliverables register each
rendered a full-page loading state on *every* change event, which unmounted whatever the PM was
looking at (the Atlas panel collapsed after an approval; a Pulse result or a hand-over confirmation
was discarded as it rendered). The loading state is now a first-paint gate, so refreshes still fetch
and still update without tearing the page down. The toast overlay was moved into the empty header band
and made hit-test-neutral, so a success message can no longer sit on top of the next control. And the
last-resort error handler no longer destroys a *working* application: it keeps the app alive for an
error React survives, and shows a sanitized recovery screen with a reload when nothing is mounted.

---

## 1. Deliverable Issuance Control

> Keep track of this deliverable until it is issued.

### PM problem

A PM must not have to remember which deliverables are approaching their required issue date, and a
deliverable that quietly slips is usually discovered after the date, not before. The work is not a
reminder to look at a row — it is a **standing responsibility for an outcome**.

### Trigger / setup

`Monitor issuance` on the deliverable row (Deliverables register, project → Afurðir). One click.

- Deterministic: the canonical active project, the canonical deliverable id, its label and its
  `plannedDue` are all read off the row the PM clicked. **No model call, no name resolution, no
  "active page" ambiguity.**
- Natural language still works: *"Monitor AF-102 until it is issued."* Both paths persist the
  **same** `deliverable_issuance` Mission and neither can create a second live responsibility for
  the same deliverable.
- A terminal deliverable (delivered / approved / cancelled) offers no door — there is no issuance
  left to watch.

### Atlas responsibility

One `deliverable_issuance` Mission (`scheduled_intents`, `commitmentKind = 'mission'`) targeting the
deliverable by **id**. It carries no stored deadline: the engine derives the deadline from the
deliverable's live `plannedDue`, so re-dating a deliverable is followed automatically. It is
evaluated on the semantic event `deliverable.status_changed` and by the existing fallback sweep.

### Attention condition

The already-canonical Mission warning window (`MISSION_DEADLINE_WARN_MS`, 3 days) — no second
deadline rule exists.

- Mission: `active → needs_attention`.
- Activity: `mission.needs_attention` (an Inbox item; `requiresAttention`, auto-resolved later).
- The sentence is PM-facing and deterministic: *"Due in 2 days and still in Internal review. Atlas
  is monitoring the issuance."* → *"Due date passed yesterday and the deliverable is still in
  Internal review — not yet issued."*
- The deliverable's own status is rendered with its **human label**, never a raw slug.

### Proposed action

When the Mission escalates, the existing proposal policy raises **one** approval-gated proposal:
`create_follow_up_task` → a `create_task` with a deterministic title
(`Follow up AF-102 — Burðarþolshönnun`), high priority, and a due date the day before the deadline
(or tomorrow when the deadline has passed). Nothing is created until the PM approves the **frozen**
action. The Inbox shows Approve / Decline / Open deliverable.

### Completion condition

The deliverable's own domain status is the completion authority — no model involved.

| Deliverable status | Mission |
|---|---|
| `delivered`, `approved` | `completed` — Inbox item auto-resolved, Activity records `mission.completed` |
| `cancelled` | `blocked` — explained as *stopped monitoring because it was cancelled*, never framed as success |
| anything else | still responsible |

A created follow-up task is **not** the outcome: the Mission stays `needs_attention` until the
deliverable itself is issued.

### User authority

- The PM starts monitoring; the PM approves or declines the proposed task.
- Pause / Cancel on the Mission row in Commitments are unchanged.
- No auto-approval, no persistent auto-approval, no silent writes.

### Determinism

Every path in this workflow is code: setup, deadline evaluation, escalation wording, proposal
construction, completion, cancellation, Activity. The `deliverable_issuance` Mission type declares
`supportsImpactMonitoring: false`, so it makes **zero** model calls — the deliberate contrast to
`rfi_resolution`'s optional impact analysis.

### Deliberately not built

- **Bulk monitoring** (`Monitor all critical/open deliverables`). The domain has priorities, but not
  an established answer to *which* deliverables warrant standing responsibility; guessing one would
  create responsibilities the PM never asked for. Intentional, one at a time.
- **A "View Mission" route.** Commitments is a panel on the Dashboard, not a route. The register
  itself shows the Atlas state, and Inbox / Commitments can open the *deliverable* through the
  existing `?tab=deliverables` deep link. No navigation architecture was invented.
- **Configurable warning windows.** The 3-day window is canonical; a second threshold system would
  be one more thing that can disagree with the engine.

---

## 2. RFI Resolution Control

> Atlas, keep an eye on this RFI until it is resolved.

### PM problem

RFIs stay open because somebody has to remember which are unanswered, which are becoming urgent,
which affect upcoming work, and which can be left alone. A PM should be able to hand that over and
stop carrying it mentally.

### Trigger / setup

`Monitor` on the RFI row — in the project's **Upplýsingabeiðni** tab and in the cross-project
`/rfis` log. One click.

- Deterministic, exactly like workflow #1: canonical project id, canonical RFI id, its
  `rfiNo`/`subject` and its `responseDue` are read off the clicked row. No model, no name
  resolution, no active-page ambiguity.
- Natural language still works: *"Keep an eye on RFI-031 until it is resolved."* Both paths persist
  the **same** `rfi_resolution` Mission, and neither can create a second live responsibility for the
  same RFI (one shared lookup, `missionMonitoring.ts`).
- No door for an RFI that is already `answered`, `closed`, `rejected` or `cancelled`: there is no
  resolution work left to own. Unknown statuses stay monitorable — the evaluator would report them
  `still_active`, so refusing would lose a real responsibility.

### Atlas responsibility

One `rfi_resolution` Mission targeting the RFI by **id**. It stores no deadline: the type reports
the row's live `responseDue` as a derived deadline, so re-dating the RFI is followed automatically.
It is evaluated on `rfi.status_changed` / `rfi.updated` and by the daily fallback sweep.

This is the one Mission type that declares an analytical substep, so the Mission created here enables
`missionMonitorImpact` — the workflow's whole difference from workflow #1.

### Attention condition

- **Deadline** — the same canonical 3-day warning window, with no second threshold system.
- **Material impact** — the bounded, schema-validated `rfi_impact_review` Skill, run by the SHARED
  engine on the Mission's own activation events (never on a render, never on a poll loop).
- **Both at once produce ONE sentence and ONE Inbox item** — a single responsibility, never two
  notifications.

The sentence is deterministic and PM-worded: *"RFI-031 — Foundation detail clarification is still
Under Review. The response deadline is in 2 days, and it may affect "Steypuvinna" (due 25.09.2026) —
a likely material impact."* The RFI's status uses the register's own label; affected work is named
from **canonical task rows the validated finding's ids resolved to**, so a raw UUID — or a task the
model invented — can never reach the sentence.

### Proposed action

When the shared policy justifies it: ONE approval-gated `create_follow_up_task`
(`Follow up RFI-031 — …`). Nothing is created until the PM approves the frozen action. No email, no
Teams message, no Telegram to project parties, no automated RFI response, and **no RFI status
mutation** — external chasing is a separate product decision, deliberately not built.

### Completion condition

The RFI's own domain status, never a model.

| RFI status | Mission |
|---|---|
| `answered`, `closed` | `completed` — Inbox item auto-resolved, Activity records `mission.completed` |
| `rejected`, `cancelled` | `blocked` — the objective can no longer be met by waiting |
| anything else | still responsible |

Creating the follow-up task does **not** resolve the RFI: the Mission stays `needs_attention` until
the RFI itself is answered. Approval also leaves the RFI status untouched.

### Cloud failure and cost

If the analysis cannot be obtained or validated, the Mission **survives**: no impact is claimed, no
completion is inferred, and no proposal is raised. The deterministic status/deadline path stays
authoritative. One bounded retry for invalid output is reused unchanged; no workflow-specific retry
exists.

Provider order is the frozen foundation's: `OpenRouter → Gemini Direct`, `Gemini 3.1 Flash-Lite`,
local Qwen as the limited fallback. No RFI-specific provider choice was built.

### User authority

The PM starts monitoring and approves or declines the proposed task. Pause / Cancel in Commitments
are unchanged. No auto-approval.

### Deliberately not built

- **Bulk monitoring** (`Monitor all RFIs`) — most RFIs are trivial, and the point is to avoid noise.
- **External chasing** — no automated email / Teams / Telegram to project parties.
- **A configurable warning window** — the 3-day window is canonical.

### Also fixed here

Both RFI registers wrote through raw IPC without a before/after status, so `rfi.status_changed` was
never derived from a register edit — a Mission watching an RFI could not complete until the fallback
sweep, and a bulk "close these RFIs" emitted nothing at all. The project tab, the `/rfis` form and
the bulk status action now derive the event per row, exactly as the `update_rfi` tool always has.
Same wiring defect class as the deliverables register in workflow #1.

---

## 3. Project Pulse

> Atlas, what matters in this project right now?

### PM problem

Every register can be individually correct while the PM still lacks the overall picture — overdue
work, unanswered RFIs, approaching deliverables, live risks, Atlas's own responsibilities and what
actually progressed. Project Pulse answers that in one review instead of six tabs.

### Architecture decision — why a Skill

Project Pulse is a third **code-defined Skill** (`project_pulse`, `bounded_inference`), registered in
the existing registry and run by the existing `runSkill()` executor. That is not new architecture:
the registry, executor, validator, renderer convention, `run_skill` tool, Routine→Skill path and the
`AtlasReviews` entry surface all already existed and picked the Skill up by derivation.

The alternative — reusing `observeProject()` from the autonomous loop's observation layer — was
rejected on evidence: it is the LOOP's collector (it reads emails, meetings, change orders,
submittals, procurement and coordination, most of which the Pulse does not review), it computes a
`healthScore`/`urgencyScore` this procedure must not surface, it carries no Mission / Inbox /
"completed this window" data, and its lists report no totals. A Skill reading the six registers it
actually reviews, through the same shared status predicates `deadline_review` already uses, is the
smallest coherent design.

`docs/` and the Foundation are otherwise untouched; no provider routing, Mission lifecycle, Activity
storage, semantic-event or approval code changed.

### Trigger / setup

- **`Run Pulse`** on the project's Brief tab, in a dedicated card. The project id is a prop from the
  page, never a name resolved from text — no active-page ambiguity.
- **`Schedule weekly`** in the same card. This uses the EXISTING write path (`schedule_reminder`
  with `action: run_skill`) and the EXISTING recurrence contract, letting the PM pick the weekday;
  the time (08:00) is the recurrence validator's own default, not a hidden product rule.

### Atlas responsibility

None created. Pulse creates no Mission and no follow-up task; it REPORTS what Atlas is already
responsible for (`N monitoring, M needing attention`).

### The review

| Section | What it holds |
|---|---|
| **Top priorities** | Up to 3 candidates that need the PM now |
| **Watch** | Up to 3 that could matter but need no action yet |
| **Progress** | Up to 3 real gains in the window (tasks completed, deliverables issued, RFIs answered) |
| Register summary | Always present: overdue counts, due-inside-window counts, open high/critical risks, unresolved Inbox items, Atlas responsibility counts |

One window covers both directions (default 7 days; progress = previous N, upcoming = next N). Overdue
items are always included regardless of when they began.

### Deterministic snapshot first

Every fact is derived in code from the canonical project's own rows, through the shared predicates
(`isOpenTask`/`isOverdueTask`/`isCompletedTask`, `isAwaitingResponse`/`isOverdueRfi`, `isOpenDeliverable`/
`isOverdueDeliverable`, `isOpenRisk`/`riskLevel`/`riskScoreOf`), `ipc.scheduledIntent.list` and
`unresolved atlas_activity`. The model may prioritise, connect and explain. It may not invent a
record, a date, a score or a percentage.

- **Bounded packet:** at most 18 candidates, each carrying its own key; the whole-project COUNTS are
  always included, so "14 overdue tasks" stays 14 even when only some become candidates
  (`truncated` says so on screen).
- **One problem is one item.** An overdue RFI that also has an escalated Mission, and an unresolved
  attention row about the same row, are MERGED onto one canonical key — never three sections telling
  the PM the same thing.
- **Project isolation is asserted twice:** the queries are project-scoped, and the snapshot filters
  every read to the requested `projectId`, so a row from another project cannot contribute a count,
  a fact or a reference whatever the transport does.

### Cloud synthesis — and when it does not happen

- Cloud only (`cloudAvailable()`): `OpenRouter → Gemini Direct`, `Gemini 3.1 Flash-Lite`. Provider
  order is the frozen foundation's; no RFI- or Pulse-specific provider choice exists.
- **Structured, reference-validated output:** the model returns `{headline, priorities[], watch[],
  progress[]}` where each entry is a KEY + a reason. Every key must exist in the snapshot's candidate
  set; an unknown key, another project's id, a repeat or an over-long list is rejected, retried once,
  and then abandoned. The label rendered is always the snapshot's.
- **No local (4B) synthesis, by design.** A broad cross-register professional judgement is exactly
  what the Foundation's own measurements say the CPU model cannot deliver before a user gives up, so
  on the fully-local stack the Pulse shows the deterministic review plus a truthful note, and makes
  **zero** model calls. The native gate asserts exactly that.
- **A failed synthesis is never an empty page:** the register summary and the deterministic sections
  always render.

### Read-only

The review performs no write of any kind: no task, RFI, deliverable, risk, Mission or status change.
Native proof captures every row's `id:updatedAt:status` before and after a run. The only write in the
feature is `Schedule weekly`, which is a separate, explicit user action that creates the Routine.

### Measured (live cloud, one representative run)

`openrouter` → `google/gemini-3.1-flash-lite` · input **2,135** tokens · output **362** tokens ·
provider latency **2,100 ms** · end-to-end wall clock **4,323 ms** · cost **$0.00108** on the real
Menningarhús í Skagafirði project.

### Deliberately not built

- No project health score, percentage or risk score — the app has no validated metric, and inventing
  one would be false precision.
- No automatic task or Mission creation from the review, no scheduled writes.
- No persistence of the last Pulse: the card shows the run you just made, and the weekly path leaves
  its result on the existing Activity ledger. (No second notification store.)
- No bulk "review everything", no per-project review settings.

---

## 4. Atlas Project Onboarding

> What should Atlas monitor?

### PM problem

The three workflows above all start from a per-row button, so on a fresh or newly taken-over project
the PM has to discover the door one register row at a time — and until they do, Atlas owns nothing
and Project Pulse can only report facts. "Set up Atlas" answers the question directly.

### Trigger / setup

A **Set up Atlas — what should Atlas monitor?** card on the project's Brief tab, beside Project Pulse
and Atlas Reviews. Project Pulse links to it when Atlas owns nothing, and never creates anything
itself.

### Candidate generation — deterministic, explainable, bounded

Built in code from the project's own registers; no model is involved at any point.

| Register | Offered when | Ordered by |
|---|---|---|
| Deliverables | still-open issuance work (`isOpenDeliverable`) | overdue → due inside the window → dated → undated |
| RFIs | still awaiting a response (`isResolvableRfi`: open, and not answered) | same |

- **Terminal rows are never offered**: delivered/approved/cancelled deliverables, and
  answered/closed/rejected/cancelled RFIs — through the SAME predicates the workflow doors use, so
  the two can never disagree.
- **Recommended now** = overdue, or due inside **7 days** — deliberately the same window Project
  Pulse uses, so there is no third deadline system.
- **Other items you can monitor** holds everything else that is open.
- Every candidate states its reason as a **fact**: *"Issue date passed 2 days ago · Still in Internal
  review"*, *"Response due in 2 days · Still Under review"*. There is no score, no percentage and no
  importance rating, because the app has no validated metric for one.
- Bounded to 8 per group, with the **true totals** always shown (*"Recommended now (5 of 12)"*), and
  `truncated` when a group was cut.
- Rows Atlas already owns appear under **Already monitoring**, with no checkbox — which teaches that
  monitoring exists without offering a duplicate.
- Isolation: both reads carry the trusted `projectId` and every row is filtered to it, so a decoy
  project's identically-coded rows cannot appear.

### Selection and hand-over

- Per-row checkboxes, plus **Select all** scoped to the group actually on screen — never hidden
  records, and never a blanket "monitor everything".
- **Nothing is created until `Monitor selected` is pressed.** Opening the card and ticking boxes write
  nothing (asserted natively).
- Each selected row goes through the SAME function its row-level `Monitor` button calls
  (`startDeliverableIssuanceMonitoring` / `startRfiResolutionMonitoring`), which share
  `missionMonitoring.ts`. Canonical ids, no frozen deadlines, the RFI impact substep enabled — all by
  construction, not by a second implementation.
- **Truthful per-item outcome**: applied, *already being monitored* (a duplicate re-checked at WRITE
  time — the checkbox state is presentation, never authority), and refusals. A row whose target went
  terminal between listing and applying is reported as failed, and the successes are **not** rolled
  back.
- The row badges, Commitments and the Pulse counts refresh from the one change boundary; no manual
  reload. The confirmation outlives the Brief's remount, so it does not vanish as it renders.

### Deliberately not built

- No task/risk/whole-project Missions: only the two proven responsibility types.
- No questionnaire and no project-setup rebuild — this hands over responsibilities, nothing else.
- No auto-scheduling of Project Pulse; it is offered as its own explicit action on the Pulse card.
- No recommendation score, and no cloud call: ranking a list that dates and statuses already rank
  would be cost without information.

---

## 5. Live Communications Intelligence

> Atlas reads your inbox and calendar, and proposes what the project record should say.

**This is a product layer, not a Mission workflow** — it is the first thing in the app that
*observes* rather than being asked. It still composes the frozen primitives exactly as the four
workflows above do: bounded inference → a durable proposal → human approval → `toolExecutor` →
`wasApplied()` → Activity. Nothing in it writes without a PM decision.

### The product gap it closes

Every previous Atlas capability was **pull**: a button on a row, or a question typed into chat. The
loop could read the registers, and the inbox watcher could match a message to a project and put its
text in front of the planning cycle — but nothing turned "the consultant just answered RFI-031"
into a **proposed register change with its evidence attached**, and nothing survived the turn that
read it. This layer makes the app ambient: incoming communication is ingested once, associated with
a project deterministically, analysed in one bounded cloud call, and left as either a proposed
update the PM approves or information worth knowing.

### The authority chain (unchanged from the Foundation)

```text
external evidence → canonical project association → canonical entity association
  → bounded inference → structured proposed changes → human approval
  → existing toolExecutor → wasApplied() → Activity
```

No second executor, no second approval system, no second Activity writer, no new provider router,
no workers, no Mission-engine change. Two of the Foundation's invariants do the load-bearing work
here: **capability is code-owned** (the model never names a tool or computes a date) and
**`wasApplied()` is mutation truth** (a refused write is never narrated as a success).

### Supported sources

| Source | How | Status |
|---|---|---|
| Classic Outlook inbox | `scripts/outlook_inbox.ps1` over COM, read-only, launched by `outlook_fetch_inbox` | **Live** |
| Classic Outlook calendar | `scripts/outlook_calendar.ps1` over COM, read-only, launched by `outlook_fetch_calendar` | **Live** |
| New Outlook (`olk.exe`) | — | **Unsupported and unsupportable**: it is a web wrapper with no COM/MAPI surface |
| Microsoft Graph / OAuth | — | **Not built.** Classic Outlook is the product's integration; adding Graph is a future workflow with its own consent design, not a v1 detail |
| IMAP, `.eml`/`.msg` import | — | **Not built** |

Reading is **strictly read-only**: no send, no reply, no forward, no move, no mark-as-read, no
meeting creation or edit. The scripts have no code path for any of it, and the feature's own
`communication_*` commands only ever touch the app's own database.

### Sync behaviour

- **Cadence** — the existing autonomous cycle's watcher floor (`inboxWatchMinutes` /
  `calendarWatchMinutes`, default 30 min, minimum 10). No second timer framework: the pipeline runs
  inside `AutonomousAgent.tickInterval`, immediately after the watchers, and is guarded against
  overlapping itself.
- **Incremental, and provably lossless (v3.63.1)** — the Outlook reader is **paged**, and the
  cursor is a coverage boundary rather than a clock. `lastInboxSyncAt` means: every message in the
  window at or before it that the source promised to expose has been ingested. A page returns at
  most 40 messages in `(ReceivedTime desc, EntryID desc)` order with a continuation cursor; the
  catch-up keeps that continuation in `app_state.communication_sync_state` and reads on until a
  batch reports the window floor was reached with no remainder. Only then does the cursor advance —
  to the window's fixed upper bound, never to `now`. A reader cap, a provider error, a failed row
  write or the per-cycle ceiling (4 batches / 240 records) all leave a durable
  `catch_up_incomplete` record and resume next cycle. **A cap is never silent, and no gap is
  truncated at seven days**: the window floor is the safe cursor however far back it is.
- **First sync** — with no cursor at all (fresh install, lost `app_state`) the reader takes a
  bounded recent window and starts the cursor there, rather than replaying a mailbox.
- **Restart recovery** — the cursor and the pending continuation are in the database, never in
  memory or localStorage. A missed window runs at the next opportunity.
- **Exactly-once** — enforced at the persistence boundary by a **UNIQUE index on
  `(provider, external_id)`** (Outlook `EntryID`). Ten reads of one message are one row. The cursor
  is an optimisation, not the guarantee: losing it costs a wider re-read and produces no duplicates.
  Every window also starts five minutes before the cursor, so a message landing on the boundary is
  re-read (harmless) rather than missed (permanent).
- **Thread identity** — `ConversationID` for mail, `GlobalAppointmentID` for a recurring meeting.
- **Calendar** — the forward window (now → +14 days) is re-read on every poll and paged to
  completion within one poll, so a busy fortnight cannot hide its later meetings behind the
  reader's 50-item cap. It has no advancing cursor to protect, which is why a truncated read there
  is retried rather than lost; Private/Confidential meetings are filtered inside the script, before
  they can consume a page slot.

### What is stored (§45)

One row per external message in `communications` (schema v36): provider identity, thread identity,
kind, subject, the normalized body (capped), sender, participants, timestamp, meeting end,
project association + its evidence + its candidates, analysis state/version/result/error/attempts,
dismissal, and a bounded `raw_metadata` (attachment **names**, unread flag, location — never the
full provider payload, never attachment bytes). The proposal's own evidence excerpt lives on the
proposal. Nothing is stored that the product does not use, and nothing external is mutated.

### Project association

Deterministic signals only — **no model call runs before an association is `trusted`**:

1. a confirmed **thread** link (inherited from message to message);
2. an explicit **project number**;
3. a **full project name**;
4. a **register reference** (`RFI-031`) resolved against real rows across projects;
5. an **abbreviation** people actually type (`M-hús`);
6. a known correspondent, or a distinctive word — recorded, never decisive.

States: `trusted` · `ambiguous` · `unresolved` · `none`.

- **Two projects matching the mail's OWN identification** (number/name/thread disagreeing) is
  `ambiguous` and asks the PM. Nothing is inferred from an ambiguous message.
- **One project named decides it**, even when another project happens to own the same register
  reference: per-project RFI numbering restarts at 001 on every job, so two live projects holding an
  `RFI-031` is the ordinary case. Refusing on that would ask a question about nearly every project
  email. With no project named, two projects holding the reference **is** `ambiguous` — which is
  where the isolation guarantee lives.
- A weak signal alone is `unresolved`: recorded, never surfaced, never analysed. Most mail is noise,
  and the surface is deliberately not a second inbox.
- A user decision (`none`/project) outranks every signal and is never re-litigated.

### Entity association and the bounded model contract

After the project is `trusted`, the app builds a **candidate list from that project's real rows**
(RFI by reference, deliverable by code, task/risk by title) and hands it to one cloud call — the
frozen `OpenRouter → Gemini Direct` path on `Gemini 3.1 Flash-Lite`, cloud-only by design (the 4B is
never asked to reason about a mailbox).

The model returns **what it read**: a finding kind, a candidate id, a verbatim excerpt, a verbatim
date phrase, a verbatim status word, a certainty. It never returns a tool name, never computes a
date, and never invents an id. Then the app validates:

| Check | Failure |
|---|---|
| Unknown finding kind | rejected |
| Evidence missing, or not actually present in the message | rejected |
| Entity id not in the candidate list | information only |
| Date phrase unresolvable, or a month ("early October") | information only |
| Status not in the register's vocabulary, or not a forward move | information only |
| Certainty `watch`/`uncertain` | information only |
| An RFI already answered/closed/rejected, a task already terminal | information only |

**Dates are the app's arithmetic, never the model's** — resolved against the communication's own
timestamp by `communications/dates.ts` (so "Thursday" in a year-old mail means that week), with the
resolved value plus the original phrase both kept.

### Proposed project updates (v1 scope)

| Finding | Tool | Change |
|---|---|---|
| `rfi_answer` | `update_rfi` | status → `answered`/`closed` only |
| `deliverable_date_change` | `update_deliverable` | `plannedDue` / `plannedStart` |
| `task_date_change` | `update_task` | `dueDate` / `startDate` |
| `task_status_change` | `update_task` | forward statuses only |
| `new_action` | `create_task` | a new follow-up task |
| `risk_signal` | `create_risk` | likelihood/impact are NOT model output (2×3 default) |

`decision`, `commitment`, `schedule_impact` and `information_only` never become a mutation — a
commitment the counterparty made is information, not work the PM owes.

### Approval, staleness and contradiction

- Approval runs `revalidateCommunicationProposal` **first**: the project, the row, and the change
  must all still be real. A change that is already in effect, an RFI that is no longer awaiting a
  response, a task that is already terminal → the proposal **expires with a truthful reason** and
  the register is untouched.
- Then the frozen chain: `claim()` (exactly-once) → `toolExecutor.execute` → `wasApplied()` → the
  proposal is marked applied/failed → **Activity** carries the action and its source message.
- **Deduplication** is structural: `communication|tool|row|field|value`. The same value said twice
  raises one proposal; a *different* value **supersedes** the pending one (never mutated in place);
  and a value that comes back after its predecessor was applied raises a NEW decision point rather
  than being swallowed by the old dedupe key.

### Meeting intelligence

Supported content, in one bounded call with ≤2 earlier messages of thread context:
**decisions** and **commitments** as information, **actions** as proposed tasks or task updates,
**open questions** as information/watch, plus the same date and status validation.

**A calendar entry with only a title, participants and a time is metadata** — it is used for project
association and calendar display, and the analysis is not asked for outcomes it cannot have. In this
repository the only meeting content that exists is what Outlook's own body/agenda field carries, plus
minutes a user imports into the Meeting minutes register: **there is no transcript source, and none
is implied.**

### Communication triage UX

**New project information** on the Dashboard (bilingual), three sections:

1. **Needs classification** — which project is this for? One click per candidate, or *not
   project-related* (remembered, never asked again). This is also one of the few things that
   appears in the Inbox, and answering it clears that item.
2. **Proposed updates** — one card per change: what Atlas proposes, from which message and sender,
   the verbatim evidence, the live current value and the frozen proposed value, with
   Approve / Decline / Open source / Open the row. Per-change, never all-or-nothing.
3. **Information** — what Atlas understood that needs no decision.

Nothing shows raw mail by volume. **Open source** opens the app's own communication detail (the
message as read, its participants and every finding with its evidence) — no invented `outlook:` deep
link.

### Morning briefing

A compact briefing on the Dashboard, composed from rows that already exist: communications
processed since yesterday, changes detected, proposed updates awaiting a decision, messages needing
a project, Mission responsibilities (needs attention vs monitoring), today's meetings, and the
**latest stored Project Pulse headline** per project. Every number is counted; there is no score and
no synthesised summary. It is deliberately not Project Pulse (that is a cross-register review) and it
reuses Pulse's result rather than recomputing a snapshot.

Project Pulse now also persists its latest successful result per project in `app_state`, which is
what lets the briefing quote a headline for a project nobody is looking at — and it restores the
result when the card remounts, closing the older "the Pulse disappears when I navigate" complaint.

### Failure behaviour

| Failure | What happens |
|---|---|
| Outlook closed / no COM | the poll is skipped and logged once; nothing is marked read or wrong |
| No cloud provider, or offline | the message stays `pending`; deterministic association still runs; **no** local model is asked to reason about mail |
| Invalid model output | rejected (or degraded to information) and retried next cycle |
| Provider failure | up to 3 attempts, then `failed` and visible as such — bounded cost, no silent retry loop |
| Ambiguous project | no analysis at all until the PM answers |
| App closed | the next start catches up through the persisted cursor |

### External-action boundary (unchanged and absolute)

This release **may not** send, reply, forward, create, edit or delete anything in an external
account, with or without approval. The pass is *read externally → propose internally*. External
communication is a future workflow with its own authority design.

### Measured, native and live

`docs/BUILD_STATUS.md` carries the gate evidence for this release: the full suite, the eleven
end-to-end scenarios in `communicationIntelligence.e2e.test.ts` (ingestion/exactly-once, ambiguity,
isolation, approval, staleness, contradiction, meeting, briefing, noise, outage, decline), the native
WebView2 harness additions, and the live-cloud measurement.

### Deliberately not built

- No outbound communication of any kind.
- No attachment content analysis: attachment **names** are recorded, and the feature does not claim
  what it cannot read. (The notebook's ingest pipeline can already OCR a PDF once a person uploads
  it; that is a separate, explicit path.)
- No Microsoft Graph, no MSAL, no second mailbox backend.
- No mailbox-history backfill: the window is bounded by the cursor, and Atlas does not retro-analyse
  a year of mail.
- No auto-application, ever, in v1 — including for a finding a human would call obvious.
- No transcript source, and no meeting-outcome inference from metadata.

---

## Adding a workflow

1. Check the foundation already owns the semantics (Mission type? domain event? status predicate?).
2. If yes: the workflow is setup UX + display UX + tests. If no: **stop** and reconsider â€” do not
   extend the foundation to fit a workflow.
3. Keep setup deterministic. A UI action that holds canonical state must never become an LLM
   request.
4. Keep one responsibility per target; a duplicate is a bug, not a preference.
5. Document it here with the same six headings: PM problem, trigger/setup, Atlas responsibility,
   attention condition, proposed action, completion condition, user authority.
