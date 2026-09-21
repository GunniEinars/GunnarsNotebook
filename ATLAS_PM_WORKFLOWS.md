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

| # | Workflow | Status | Version |
|---|---|---|---|
| 1 | [Deliverable Issuance Control](#1-deliverable-issuance-control) | ✅ Shipped | `3.59.0` |
| 2 | [RFI Resolution Control](#2-rfi-resolution-control) | ✅ Shipped | `3.60.0` |
| 3 | Project Pulse / Weekly Register Review | Not started | — |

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

## Adding a workflow

1. Check the foundation already owns the semantics (Mission type? domain event? status predicate?).
2. If yes: the workflow is setup UX + display UX + tests. If no: **stop** and reconsider — do not
   extend the foundation to fit a workflow.
3. Keep setup deterministic. A UI action that holds canonical state must never become an LLM
   request.
4. Keep one responsibility per target; a duplicate is a bug, not a preference.
5. Document it here with the same six headings: PM problem, trigger/setup, Atlas responsibility,
   attention condition, proposed action, completion condition, user authority.
