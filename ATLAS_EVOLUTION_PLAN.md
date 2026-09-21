# Atlas Evolution Plan

**Status: COMPLETE — historical document.** Deliveries 1–9 are implemented and the final
behaviour-hardening / certification pass is closed. **Atlas Agentic Foundation v1 is certified and
frozen** (2026-09-21, app version `3.58.5`) — see "Atlas Agentic Foundation v1 — COMPLETE" at the end
of this file. **No Delivery 10 is planned.** The phased sequence in §16 is history, not a backlog:
the only live backlog is [`POST_READY_BACKLOG.md`](POST_READY_BACKLOG.md), and the high-level baseline
is [`ATLAS_FOUNDATION_V1.md`](ATLAS_FOUNDATION_V1.md).

Future development is **PM workflow / product work**, which belongs on
`feature/atlas-pm-workflows`, not on this roadmap. The primitives built here (Skills, Routines,
semantic events, Missions, Activity/Inbox, approval-gated actions) are what that work is built on.

**Branch:** `feature/atlas-evolution` — complete/frozen. Branched from tag
`atlas-verified-ready-2026-09-17` (commit `8a8f08f`); tagged
`atlas-agentic-foundation-v1-2026-09-21` at closure.
**Date:** 2026-09-17 · closure 2026-09-21
**Author role:** planning pass following the independent round-4 readiness audit; closed by the
behaviour-hardening / certification pass.
**Supersedes:** any earlier "Atlas Improvement Plan" referenced in prior sessions — this document
replaces it. Do not implement that one; it was written before the readiness audit and does not
reflect what the audit proved about the 4B's real failure modes or the trusted-project-scope
mechanism that now exists.

This plan was deliberately NOT written by transcribing the direction that requested it. Every
section below was checked against the actual current source (file:line, not recollection) before
being written, and several sections revise the requested structure where the real codebase
disagreed with the assumption behind it — each revision is called out inline.

---

## 1. Verified baseline

Tag **`atlas-verified-ready-2026-09-17`** at commit `8a8f08f` (one docs-only commit after
`2fcbaef`, the audited commit itself). Verdict: **READY** per `FINAL_READINESS_AUDIT.md`'s
independent round-4 re-verification — a separate pass from the implementing engineer, using its
own 28-case adversarial matrix and a verbatim pre-fix copy of `entityPreflight.ts` for the
red/green proof, not the existing test names.

At this baseline: `npx tsc --noEmit` 0 errors; `npm run test` 1577/1577 across 90 files;
`cargo test -- --skip export_bindings --test-threads=1` 117 passed/0 failed/4 ignored; a fresh
v3.55.0 release build; all three native `.e2e-tauri` harnesses (`smoke.mjs`, `atlas-e2e.mjs`,
`atlas-e2e-failures.mjs`) green. tsc and vitest were re-run on `feature/atlas-evolution` itself
after branching (both clean) — cargo test / the release build / the e2e harnesses were not
re-run, since nothing but two `.md` files changed between the audited commit and this branch's
tip; re-running multi-minute native suites against a no-op source diff would prove nothing the
audit didn't already prove hours earlier.

**READY means no known production blocker, not zero defects.** Two residuals were opened by the
round-4 verification itself (R-1, R-2) and every prior P2/P3 finding stands, unfixed, by design —
see §2.

One correction to the standing documentation, found while grounding this plan: root `CLAUDE.md`'s
§5 header says "Schema v29"; the actual latest migration is **v30** (`events.outlook_entry_id`,
for Outlook-calendar dedup — CLAUDE.md's own coordination section already describes it correctly
elsewhere, so this is a stale header line, not a wrong fact). Not fixed as part of this plan
(out of scope for a planning document); worth a one-line correction next time that file is
touched.

## 2. Remaining post-READY backlog

Full detail, priority classification and fix direction for every open finding: `POST_READY_BACKLOG.md`
at repo root. Summary of what matters most for this plan specifically:

- **R-1 (P2, HIGH PRIORITY here)** — `preflightProject()` collapses "explicitly named but
  ambiguous" and "nothing named at all" into the same `null` return. Confirmed directly in
  `src/renderer/lib/atlasRuntime/entityPreflight.ts`: every refusal path (no match, >1 independent
  match, the F-29 `unsafe`-nesting veto) returns plain `null` — there is no distinct ambiguous
  signal anywhere in the type. §8 explains why this matters more once Missions/Routines exist than
  it did for a single chat turn.
- **R-2 (P3)** — `link_knowledge_base_to_project`/`unlink_...` bypass trusted scope entirely, but
  are gated-and-unadvertised (unreachable by the model today). Same "gated but unadvertised legacy
  handler" shape as prior findings; low urgency because unreachable.
- **F-14** — the autonomous loop has no integration/runtime evidence beyond unit tests despite
  being on-by-default since v3.38.0. This is the same gap §14 identifies for Missions/Routines —
  worth closing once, generically, rather than twice.
- Everything else in the backlog is independent of this plan and does not block any phase below.

Do not fix any of these directly on `feature/atlas-evolution` as drive-by work. If a phase below
needs one fixed first (R-1 does, per §16 step C), it gets its own commit with its own regression
test, same discipline as everything in `FINAL_READINESS_AUDIT.md`.

## 3. Product vision — one Atlas

Non-negotiable, restated because everything below has to fit inside it: the user interacts with
**Atlas**, one identity, always. Never a user-facing "RFI Bot," "Schedule Bot," "Risk Bot," or any
other named sub-agent. This already has real architectural teeth in this codebase — `atlasPrompt.ts`
assembles every surface's system prompt from the same layered directive files
(`src/renderer/directives/`), and `atlasIdentityCoverage.test.ts` fails if any user-visible output
path declares its own persona instead of going through `buildAtlasAgentPrompt`/`buildAtlasChatPrompt`/
`buildAtlasLoopPrompt`. Missions, Routines, Skills and bounded Workers are **internal execution
mechanisms** — the same discipline that already keeps Atlas one identity across chat, the
autonomous loop, Telegram and background agents extends to whatever runs inside a Mission or a
Skill. If a Skill or Worker ever needs to produce user-facing text, it goes through
`buildAtlasAgentPrompt` like everything else, not a bespoke prompt.

## 4. Current architecture — what already exists

This section states facts, verified against source, not the aspirational picture. Read this before
proposing anything that duplicates a piece already here.

**Per-turn pipeline** (chat, either surface): `atlasRuntime/intent.ts`'s `classifyTurn()` derives
`TurnIntent` (verb, write-kind, register references, language) from the raw message →
`atlasRuntime/routing.ts`'s `routeTurn()` decides local/cloud, now latency-aware via a measured
per-machine TTF EMA, not just shape-scored → `atlasRuntime/entityPreflight.ts`'s
`preflightProject()`/`preflightEntities()` deterministically resolve an explicitly-named project
and/or row **before inference**, from the raw message, never from model output →
`atlasRuntime/toolSelection.ts`'s `selectTools()` + `applyWriteKindConstraint()` narrow the tool
catalogue handed to the model, correctness-constrained (a turn that can only be an update is never
offered `create_*`) not just a token-budget optimization → the model runs → tool calls are parsed
by a **structured** parser (JSON-object or fenced-block, both requiring a `name`/`tool` key — there
is no path from bare prose to a mutation, confirmed deleted at `2fcbaef`) → each call executes
through `toolExecutor.ts`'s single `execute()` entry point, carrying an `ExecutionContext` built
once per turn (`toolExecutor.ts:835-882`: `projectId`, `namedProjectId?`/`namedProjectName?` from
preflight, `lastCreatedProjectId`/`lastCreatedTaskId`/etc., `turnId`, `rawUserMessage`,
`aiSource`) → register/task/project writes resolve their target through `resolveTargetProject()`
/ `scopeTasksToNamedProject()` / `matchProjectIdentity()` / `resolveRegisterTarget()`
(`targetResolution.ts`), which refuse rather than guess and never accept a lone model-supplied id
that disagrees with `namedProjectId` → the real row is read back for the confirmation, never the
request parameters → `wasApplied()` (`toolOutcome.ts`) is the one predicate every surface checks
before announcing success → `atlasRuntime/claimCheck.ts`'s `checkTurnClaim()` runs after the turn
completes and catches the case `wasApplied()` structurally cannot see: a fluent claim of a
completed change with **no tool executed at all** (`fabricated`/`announcedOnly`/`unattempted`
verdicts, most-severe-wins ordering).

**Autonomous loop pipeline**: `observationLayer.ts` (all registers + Outlook watchers + memory) →
`planningLayer.ts` builds the prompt (identity + standards, no chat behaviour layer), enforces
`AUTONOMOUS_TOOL_WHITELIST` (a flat `Set` of 49 tool names, `autonomousAgent/types.ts:333-406`,
organized only by inline comments into groups — core CRUD, scaffold, reads, PM writes/updates,
procurement, coordination, communication, contacts, correspondence/deliverables/calendar/links)
and discards the **whole plan** on the first step naming a tool outside it → `executionLayer.ts`
checks `APPROVAL_REQUIRED_TOOLS` (10 tools: `scaffold_project_comprehensive`, `refine_scaffold`,
`create_project`, and the register-create tools that are both whitelisted for the loop AND
genuinely contractual — `create_rfi`/`create_transmittal`/`create_change_order`/`create_risk`/
`create_submittal`/`create_procurement_package`/`create_coordination_milestone`) — a match emits
`agent:approval_required` on `eventBus`, renders as an inline chat card or a Telegram ✅/❌
keyboard via `ApprovalCard.tsx`, and the actual tool call **does not reach `toolExecutor` until
approved**; approving calls `executeApprovedAction()` → `_executeStep()` directly, bypassing the
gate a second time deliberately (it already passed once) → `repeatGuard.ts` hard-suppresses
repeats per verb family before anything executes → `reportingLayer.ts` logs the action
(`isSignificantAction()` = "not in the small `READ_ONLY_TOOLS` set," so a new write tool narrates
itself by default without a matching allowlist entry) and delivers via `atlasMessenger.ts`'s
presence-aware ladder (chat bubble / OS toast / Telegram, by `presence.ts`'s resolution).

**The approval boundary already encodes the right principle for §11**: it is not "create vs.
update," it is "does this create a new contractual/external record." `create_task`/`create_note`/
`create_event` are whitelisted with no approval; register-update tools are whitelisted with no
approval ("updating existing records" — inline comment, `types.ts:363`); `add_bidder` and
`create_interface` are explicitly commented as deliberately low-stakes exceptions. This is a
coherent, already-working design, not a gap to fix.

**Deferred work primitive**: `scheduled_intents` (schema v25, unchanged since) —
`id, project_id (FK, nullable), kind (default 'reminder'), title, detail, fire_at, condition_type
(default 'always'), condition_target_id, action (default 'notify'), action_payload, status
(default 'pending'), fired_at, result_summary, created_at, updated_at`. `project_id` is a real FK
to a canonical id, never a fuzzy name — this table already does the one thing §8 insists on.
`condition_type` has **five** values in the generated binding
(`src/renderer/lib/bindings/ScheduledIntent.ts`): `always | task_open | rfi_unanswered |
deliverable_not_issued | event_upcoming`. `intentRunner.ts` (224 lines) implements real logic for
the first four; `event_upcoming` falls through `conditionStillHolds()`'s `default` arm and just
fires, unconditionally — the schema anticipated a calendar-triggered deferred intent
(`calendarWatcher.ts` is the obvious source) and nobody finished wiring it. Nothing in the app
creates that condition type today, so this is a live gap with zero blast radius — see §16 step D.
This table has **no recurrence concept at all**: it fires once, moves to `fired`/`expired`/
`cancelled`, and is done. That absence is the single most important fact for §6.

**Other primitives worth knowing exist**: `entity_links` (v25) — generic
`from_type/from_id → to_type/to_id, relation` edges, bidirectional lookup, `link_entities`/
`list_links` tools (the latter omits the `context` parameter the former passes to
`resolveProjectRef` — a small trusted-scope inconsistency on a read path, not a write; worth
folding into whichever future pass touches this file, not urgent enough for its own backlog
entry). `projectProfile.ts` — durable per-project facts (contract type, client disposition, phase,
priority notes) inside the existing `projects.metadata.profile` JSON, no dedicated table, no
migration, read into every planning cycle, never decays, never competes with other projects for a
ranked slot the way `atlas_memory` does. `DATA_CHANGED_EVENT` (actually `'gunnars:data-changed'` in
`lib/constants.ts`, not `eventBus.ts`) — generic `{type, action, id?, projectId?}`, ~155 emit call
sites (almost all in `toolExecutor.ts`), ~25 listener registrations. This is the substrate §9
builds on, not replaces.

## 5. What Grok-style concepts actually add — and what to reject

Stripped of branding, the useful ideas are: (a) work that persists and keeps running after the
triggering conversation ends; (b) recurring procedures that don't need to be re-explained every
time; (c) reusable named procedures with a defined contract instead of ad hoc tool improvisation
every turn; (d) narrowly-scoped execution contexts instead of one generalist seeing everything.

What this codebase already has, in a different shape: the autonomous loop IS persistent
background work (a) — one global cycle per app instance, urgency-paced, not user-nameable or
per-objective. `scheduled_intents` IS a deferred/conditional commitment, but strictly one-shot, not
recurring (b). Ad hoc tool improvisation (c) is the norm everywhere — `costEstimate/`,
`scheduling.ts` and `handoverService.ts` are already pure, deterministic, tested modules that
LOOK like Skills but aren't registered as a first-class concept anywhere; nothing today does
bounded, validated model inference as a reusable named procedure. Narrow execution scope (d) does
not exist for LLM calls at all — every autonomous cycle and every chat turn talks to the same
generalist Atlas with a (narrowed, but still broad) tool catalogue; there is no notion of spinning
up a small-context specialist for one bounded question.

So the genuine gaps are (b), a formalized (c), and (d) — not (a), which already exists and works.

**What to explicitly reject**: Grok's persistent-computer/browser-driving model. This app's tools
are structured APIs over a database this codebase has spent an entire audit cycle proving is
authoritative over project identity, entity identity and write success — never the model. A
browser/computer-use worker is, by construction, a worker whose "tool" is an unconstrained UI it
can click anything in; there is no `resolveTargetProject()` for a browser session. If external
automation is ever wanted (contractor portals, municipal tender systems — §13 of the original
direction, correctly deferred there), it stays on the far side of a hard boundary: an external
worker returns a validated RESULT, never a tool call, and that result re-enters through the exact
same `toolExecutor`/`resolveTargetProject` gate as everything else. Not in scope for any phase
below.

## 6. Missions vs. Routines vs. Deferred Intents

The three-way distinction the requesting direction draws is right, and the codebase's actual gap
is narrower than it looks: **`scheduled_intents` already is the Deferred Intent primitive**,
correctly project-scoped by canonical id, with a working condition-evaluation model
(`conditionStillHolds()`) for four of its five declared condition types. Nothing needs to be built
for "remind me tomorrow if RFI-031 is still unanswered" — it exists, works, and is guarded
(`intentRunner.test.ts`).

**Routine** ("every Monday, review unanswered RFIs that may affect the next two weeks") is a
Deferred Intent that recreates itself. The schema has no recurrence field at all — this is the one
real structural gap, and it is small: a nullable `recurrence` spec (interval or day-of-week/cron-
lite) plus a `next_fire_at` the runner advances after each fire, instead of moving to `fired` and
stopping. A Routine is a `scheduled_intent` with `recurrence` set; nothing else about the row
changes shape.

**Mission** ("keep watching RFI-031 until an acceptable response arrives or work starts") is
harder, and the honest architectural observation is that it is **structurally the same evaluate-a-
condition loop `scheduled_intents` already runs**, just kept open instead of closed after one
firing, and able to invoke a Skill rather than only `notify | escalate_task | create_task`. A
Mission is not a timer; it is a Deferred Intent whose `condition_type` evaluation, instead of
ending the row's life, decides at each check-in whether to act, re-arm for the next check-in, or
close (satisfied or abandoned) — with an explicit exit condition using the exact same condition
vocabulary (`rfi_unanswered`, etc.) a Deferred Intent already expresses.

**Recommendation — do not build three parallel tables or three parallel runners.** That repeats
the "two independent copies of a safety rule drift" failure this codebase's own audit history is
full of (rfiStatus/riskStatus/taskStatus each needed their own remediation for exactly this
reason). Extend `scheduled_intents` with a `kind` discriminator that actually distinguishes
`deferred | routine | mission` (today `kind` exists but only ever holds `'reminder'` — nothing
else has been built against it yet, so widening it is a pure addition, not a migration of live
data) and let one runner branch on it. This is a structural bet, not yet a committed schema — see
§13 for what's designed vs. decided, and §16 for why Routine (the smallest delta: add recurrence,
keep everything else) is the first one built, before Mission (the hardest: open-ended lifecycle,
Skill invocation) is attempted at all.

**Product surface**: the requesting direction's "Atlas Commitments" unified view is right, and
falls out naturally if the backing store is genuinely one table with a `kind` field — the UI
doesn't have to reconcile three APIs, it groups one list by `kind`.

## 7. Skills architecture

**What already exists that is Skill-shaped, unregistered**: `lib/costEstimate/` (vísitala uplift,
version diff, reconciliation — pure, tested, deliberately never done by the model) and
`scheduling.ts` (forward-pass re-baseline, refuses cycles, pure/no-IPC) are both, today, exactly
the "deterministic Skill" the requesting direction describes: explicit input, explicit output,
tested, no model involved. `handoverService.ts` is a bigger deterministic Skill (compose a
document from many registers). None of them are invoked through anything Atlas can discover or
reason about generically — each is its own bespoke `case` in `toolExecutor.ts`'s switch.

**What does not exist at all**: a "bounded inference" Skill — deterministic retrieval → a small,
scoped model call → a validated structured output. The closest analogues
(`notebookTemplates.ts`'s grounded templates, `atlasGanttService.ts`/`atlasRiskNarrativeService.ts`'s
narrative generators) produce prose for a human to read, with no output schema and no
post-generation validation. This is the genuinely new capability worth building, and the
requesting direction's suggested first candidate (`rfi-impact-review`: RFI + linked schedule data
→ `{impact, evidence, recommended_next_step}`, validated against a schema before it's shown to
anyone) is a good, narrow proof case — small enough to build once, prove the pattern, and decide
whether it's worth generalizing before writing a second one.

**Contract** — adopt the requesting direction's shape close to as-drafted, because it is already
right for this codebase:

```ts
interface Skill {
  id: string;
  name: string;
  description: string;
  scope: 'global' | 'project';   // this app has no company/user tier yet — don't add one speculatively
  inputSchema: Schema;
  outputSchema: Schema;
  requiredTools: string[];       // empty for a pure-deterministic skill
  execution: 'deterministic' | 'bounded_inference';
  approvalPolicy: ApprovalTier;  // §11 — reuses the SAME gate, never a second one
}
```

`scope` is narrowed from the draft's four-tier version to two, because this app has no
company/user account model to hang the other two tiers on — adding them now would be designing
for a multi-tenant future with zero present evidence of need (this app serves one org, Verkís).

**Storage — start as code, not data.** The draft floats `projects.metadata.skills` and correctly
talks itself out of it; the right call is not a dedicated table either, not yet. Every Skill-shaped
thing that exists today (`costEstimate/`, `scheduling.ts`) is a TypeScript module, exactly like
every Tool is a code-defined entry in `toolSchemas.ts`, not a database row. A Skill registry as a
static array of objects implementing the interface above, alongside a `skills/` directory of pure
modules, costs nothing, needs no migration, and matches the existing tool-definition convention
this codebase already trusts. Move to a persisted, versioned, ownable Skill model only if a real
requirement for user/PM-authored Skills materializes — there is no evidence of that need today,
and building the storage/versioning/rollback/distribution model the draft describes for a need
that may never arrive is exactly the "don't design for hypothetical future requirements" rule this
repo's own CLAUDE.md leads with.

**The model cannot escape the procedure.** For `bounded_inference`, the model receives exactly the
Skill's own inputs (already resolved — see §8) and exactly its `requiredTools` (see §10 on why
that list should usually be empty or near it), and its raw output is validated against
`outputSchema` before anything downstream sees it — a malformed or scope-violating output is a
failed Skill invocation, reported as such, never silently passed through. This is the same
discipline `claimCheck.ts` enforces for chat turns, applied one level down.

## 8. Project-scope architecture — the load-bearing constraint

This is the section every other phase depends on getting right, because it is the one the entire
audit thread was about. State the mechanism precisely, once, so nothing below reinvents it.

**The current mechanism** (verified against source, not CLAUDE.md's older description of
`targetResolution.ts` alone — that module is real and still does row-level resolution, but a newer
layer sits above it): `preflightProject(message, intent)` in `entityPreflight.ts` runs once per
turn, before inference, against the raw user message, and returns `{id, name} | null` — never
touched by model output. Its result becomes `ExecutionContext.namedProjectId`/`namedProjectName`,
set once in `agentController.ts` and carried, read-only, through every tool call the turn makes.
`matchProjectIdentity()` treats `namedProjectId` as a **veto**: a lone model-supplied id that
disagrees with it is refused outright. A wider `trustedProjectScope()` (named → same-turn-created →
active route) is only the **fallback** for calls that supply nothing to conflict with. This
two-tier split (narrow veto vs. wide fallback) is deliberate and was arrived at the hard way — an
earlier attempt let the wide, ambient signal veto too, which broke an existing, intentionally
different contract (`projectScoping.test.ts`'s "an explicit projectId still outranks the active
page" rule) and was caught only by running the full suite, not by inspection.

**The rule this generalizes to, for every abstraction below**: a canonical project id is
established exactly once, from a source the model cannot influence (the user's own message, or —
for something created without one — an explicit user action), and is carried as inert data from
that point on. Nothing downstream re-derives it, and nothing downstream accepts a model-supplied id
that disagrees with it.

- **Missions/Routines**: resolved at CREATION time, through this exact `preflightProject()` call —
  not a new copy of it. The resolved id becomes the row's stored `project_id` (already how
  `scheduled_intents` works today — this is not a new requirement, just a continuation). At FIRE
  time, the row's stored id is used; the runner never asks "which project did this mean" again.
  This makes R-1 (§2) more important here than it was for a single chat turn: a chat turn's wrong
  scope corrupts one write; a Mission's wrong scope, resolved once and trusted for weeks, could
  misdirect an unbounded number of future actions. This is the concrete argument for fixing R-1
  before Missions exist, not merely after (§16 step C, before step J).
- **Skills**: receive the canonical id as a plain function argument. A Skill's signature never
  accepts a raw message string — this isn't a convention to remember, it's enforced by the type
  signature having no such parameter. A Skill cannot call `preflightProject()` because it has
  nothing to call it with.
- **Workers**: receive the canonical id as part of a pre-resolved input payload, same as a Skill,
  and — because a bounded worker's tool grant should usually be `[]` or near it (§10) — there is
  typically no tool through which a worker could even attempt to resolve a different project. The
  guarantee comes from absent capability, not from an instruction the model might ignore.

**`TurnProjectScope` — the R-1 fix, stated conceptually, not prescribed.** The requesting
direction's proposed shape is right in spirit:

```
TurnProjectScope =
  | trusted(projectId)
  | explicit_unresolved(reference)   // named, but preflight could not safely resolve it
  | ambiguous(candidates?)
  | none                              // nothing named at all
```

Concretely, this means widening `preflightProject()`'s return type past `ResolvedProject | null`
to distinguish "refused to hint" from "found nothing to hint about," and having the write path
refuse a lone disagreeing id under the refused-to-hint case exactly as it already refuses when a
name is present. This is deliberately left as a direction, not a diff, in this document — per §16
it gets its own small implementation pass with its own non-vacuous regression test (proving the
old, collapsing behavior actually fails the new test) before Missions are built on top of it.

## 9. Event architecture

`DATA_CHANGED_EVENT` already exists, already fires from ~155 sites, already has ~25 listeners, and
already carries a `projectId`. **Do not replace it.** A rip-and-replace across 155 call sites for
the sake of richer event names is a large, purely mechanical, high-blast-radius change for a
benefit that can be had additively.

**Recommended shape**: a new, small derivation layer (e.g. `lib/autonomousAgent/domainEvents.ts`)
subscribes to the existing `DATA_CHANGED_EVENT` and, using the entity's own before/after state
(the same comparison `updateDiff.ts` already does for "did anything actually change") derives
richer, named domain events — `rfi.status_changed`, `task.completed`, `risk.status_changed` — onto
a separate, additive event channel. Routines and Missions subscribe to the rich channel; nothing
about the 155 existing emit sites or 25 existing listeners changes. This is the generic version of
what the inbox/calendar watchers already do informally (match raw signal, hand the planner a
labelled block) — formalizing it as real named events makes it something a Routine/Mission
trigger definition can name directly instead of re-deriving from a generic `{type, action}` pair.

The general autonomous loop remains the safety net exactly as the requesting direction says — this
layer is additive signal for Routines/Missions to react faster than their own polling schedule
would, not a replacement for the loop's own observation pass.

## 10. Worker architecture

The measured, documented reason this matters (CLAUDE.md's v3.49.0 entry, and this repo's own audit
history of id-hallucination under load): the local 4B's two failure modes are unrelated and both
get worse with more responsibility, not less. Interactive latency (90–271s measured first-token on
this machine, vs. 0.7–1.7s cloud) is a **time** problem — irrelevant to background work, where
nobody is watching a spinner. Id/tool hallucination under a large tool catalogue and large context
is a **surface-area** problem — irrelevant once a task has no ids to guess (they're pre-resolved)
and nothing to search (near-zero tools).

**A worker receives**: one bounded job description, canonical ids already resolved (§8 — never a
raw message), the minimal data the job needs, an output schema, and a tool list that is usually
`[]`. It has no memory, no `workingSet.ts` access, no responsibility for discovering anything.

**Do not grant global floor tools by default.** An earlier draft of this idea proposed every
worker automatically getting `global_search`/`whats_next` "just in case." Reject that outright: if
the parent has already resolved the data a worker needs, giving it a search tool is giving it a
way to wander outside the one question it was asked, which is the exact shape of the problem
bounding it was supposed to solve. A worker gets a tool only when its specific task cannot be
completed without it, decided per-Skill, not by a global default.

**Tool grouping already exists to build this on.** `toolCatalog.ts`'s `toolGroupKey` derivation
(the same one the interactive-turn narrowing in `atlasRuntime/toolSelection.ts` uses) is the right
primitive for "does this worker's task touch register X" — do not invent a second categorization.

**Benchmark before integrating — do not skip this.** Take ~20-30 representative local tasks,
compare current local Atlas (full narrowed catalogue, full context) against a bounded-worker shape
(pre-resolved ids, ≤5 tools, strict schema) on: tool/result correctness, schema compliance,
hallucinated ids, completion rate, latency, token usage. This app's own audit history is full of
architecture that looked obviously right and measured differently (the v3.46.0 hybrid-routing
weights were "reasoned, not measured" until real use overturned the premise in v3.49.0 — apply
that lesson here before, not after, wiring workers into `planningLayer.ts`).

**Worker authority — none.** A worker never resolves project identity, never chooses a different
target, never claims a write succeeded (it doesn't call `toolExecutor` directly — its structured
output returns to the calling Skill/Mission, which is what actually writes, through the one real
executor). This is not a new rule; it is Rule 8 applied to a new component.

## 11. Approval model

§4 already showed the existing gate is coherent: `APPROVAL_REQUIRED_TOOLS` gates "creates a new
contractual/external record," not every `create_*`, with every exclusion deliberately commented at
the point of decision. **Reuse this gate exactly — do not build a second one.** A Mission step, a
Routine action, or a Skill's terminal write, if it would call a tool in `APPROVAL_REQUIRED_TOOLS`,
emits the same `agent:approval_required` event on the same `eventBus`, rendered by the same
`ApprovalCard.tsx`, resolved through the same `pendingApprovals` store — whether the call
originated from interactive chat, the general autonomous loop, or a new Mission/Routine engine.
This is Rule 1 (one authoritative implementation for safety decisions) applied to approvals
specifically, and it is the same reasoning that made "one assistant, one executor" the fix for the
Telegram/renderer split documented elsewhere in this codebase's history.

The three-tier split the requesting direction proposes (safe-automatic / configurable / always-
approval) maps cleanly onto what's already there: safe-automatic = anything not in
`APPROVAL_REQUIRED_TOOLS` (already true today); always-approval = the existing 10-tool set, which
already tracks "contractual or external," not a verb pattern; configurable is the one genuinely
new tier, and the right place for it is a **Skill-level** `approvalPolicy` field (§7's contract) —
a Skill author declares whether its own writes need approval regardless of which underlying tool
they call, rather than the gate trying to infer risk from the tool name alone. Policy stays
deterministic application code, never a prompt instruction — restated because the loop's own
history (`planningLayer.ts` discarding a whole plan for an unwhitelisted tool) is what happens when
capability and instruction drift apart, and approval policy is exactly that same class of contract.

## 12. Atlas activity/inbox direction

`reportingLayer.ts`'s action log, `isSignificantAction()`/`ROUTINE_ACTION_VERBS` (the reads-
allowlist model — anything not a known read narrates itself, so a new write is visible by default)
already IS most of "what Atlas did." What's missing is "what Atlas is watching" and "what needs a
decision" as a single legible surface, which is exactly what §6's Atlas Commitments view supplies
for the watching half, and the existing `pendingApprovals` store for the decision half.

Recommend these as **two tabs of one page**, not two separate nav items: "Commitments" (Deferred
Intents / Routines / Missions, from §6) and "Activity" (the existing action log, reframed). They
already share a visual vocabulary (`ApprovalCard.tsx`, the existing dashboard panel) — splitting
them into unrelated nav entries would cost the "what is Atlas doing, right now, in one place" value
the requesting direction is actually after. This is a product-shape recommendation for whenever
§16 step K is built, not a decision to make now.

## 13. Data model implications (design only — no migrations in this document)

**Routines** — extend `scheduled_intents` additively: a nullable `recurrence` (JSON: interval or
simple day/time spec) and a `next_fire_at` the runner advances instead of moving to `fired`.
`kind` already exists as a column (currently only ever `'reminder'`) — widen its meaning to
`deferred | routine | mission` rather than adding a parallel discriminator. Every existing row
(`kind = 'reminder'`, `recurrence = NULL`) continues to behave exactly as `intentRunner.ts`
behaves today; this is purely additive.

**Missions** — the harder case, deliberately not fully specified here. The structural bet (§6) is
that a Mission is the same row shape with `status` widened past `pending | fired | cancelled |
expired` to include an open-ended `active` state, and an `action` that can mean "invoke this Skill,
then re-arm using this same condition" rather than only "notify once." This needs a design spike
(§16 step G is that spike, done as a benchmark before commitment) before real DDL is written — the
requesting direction is explicit that tables should not be created until requirements are clear,
and Missions are the one piece of this whole plan where that's still genuinely true.

**Skills** — no schema at all in v1 (§7): code-defined registry, no table.

**Small, zero-risk items to fold in opportunistically, not as their own migration**: the
`event_upcoming` condition-type fall-through (§4) — give it a real check in
`conditionStillHolds()` (does the linked calendar event still exist and lie in the future) the
first time any Routine/Mission work touches `intentRunner.ts`, since nothing live depends on the
current "fires anyway" behavior. The `list_links` vs. `link_entities` context-passing asymmetry
(§4) — pass `context` through both, same low-urgency opportunistic fix.

**Migration discipline carries over unchanged**: additive-only, `IF NOT EXISTS`-shaped, and a
failed migration must not stamp `PRAGMA user_version` on failure (the exact rule `database.rs`
already documents and enforces for the existing 30 migrations) — nothing about Missions/Routines
changes that contract.

## 14. Test architecture

Reuse what exists rather than inventing a second test story:

- **Unit**: pure logic (recurrence computation, Mission exit-condition evaluation, Skill
  input/output schema validation) — colocated `*.test.ts`, same as `scheduling.test.ts`/
  `costEstimate.test.ts` today.
- **Integration**: Skill/Routine/Mission → `toolExecutor` → mocked IPC, same shape as
  `registerTargeting.test.ts`/`batchTaskUpdate.test.ts`.
- **Native E2E**: extend `.e2e-tauri/atlas-e2e.mjs`'s existing `fake-model-server.mjs` pattern
  (a deterministic, queue-driven stand-in for the model, real everything else) rather than building
  a new harness. This is the one piece of infrastructure that let the round-4 audit prove F-28/
  F-29/F-30 against real (if scripted) model output instead of only source inspection — the same
  proof standard should apply to a Mission actually firing, a Routine actually recurring, and a
  Worker actually receiving only the tools it was granted.
- **Non-vacuous by construction (Rule 10)**: every new safety-relevant test (a Mission cannot
  target the wrong project, a rejected approval cannot mutate anything, a Worker cannot invent a
  target) needs the same proof this audit thread now requires everywhere else — confirm the test
  fails against a deliberately-reintroduced defective version before trusting it green against the
  real fix. `entityPreflight.test.ts`'s verbatim-pre-fix-module technique is the reusable pattern.
- **The F-14 gap (§2) is the thing to close once, generically**: build the autonomous-loop
  integration-test harness this backlog item calls for AS the Routine/Mission E2E harness, not as
  a separate effort — a Routine firing IS a scheduled autonomous action, so the evidence gap and
  the new feature's test need are the same missing piece.

## 15. Migration/compatibility concerns

`scheduled_intents` is live today — real reminders exist in production databases created by real
users running v3.24.0+. Any schema change here is additive-only and must leave every existing row
behaving identically (§13). `intentRunner.ts`'s `runDueIntents()` must keep firing `kind='reminder'`
rows exactly as it does now; a Routine/Mission branch is new code reached only when `kind` holds a
new value that no existing row has.

Nothing about `AUTONOMOUS_TOOL_WHITELIST` or `APPROVAL_REQUIRED_TOOLS` needs to change to support
Routines/Missions calling existing tools through the existing gate — a Mission that ends up calling
`create_rfi` goes through the identical approval flow a loop cycle calling it does today. New Skill-
invocable tools, if any are added, need the same "instruction and capability added together"
discipline `loopToolReachability.test.ts` already enforces for the loop's own prompts — extend that
guard's coverage to Skill/Mission prompt builders when they exist, don't build a second copy of it.

## 16. Phased implementation sequence

Revised from the requesting direction's own A–J ordering in two ways: R-1's fix is pulled forward
(their step D) to before Routines are built at all, per §8's argument that a wrong scope resolved
once and trusted for weeks is higher-stakes than the single-turn case it was originally scoped
against; and the `event_upcoming` fix is folded into the Routine step rather than kept separate,
since both touch `intentRunner.ts` in the same pass.

- **A — Baseline preservation.** Done this session: tag, backlog, branch, this document.
- **B — Atlas Commitments UI.** Surface existing `scheduled_intents` read-only. No execution
  architecture change. Lowest risk possible delivery; see §19.
- **C — R-1 fix.** `TurnProjectScope`'s ambiguous/absent distinction (§8), with a non-vacuous
  regression test. Gates everything after it that creates a project-scoped commitment.
- **D — Routine model.** Extend `scheduled_intents` (recurrence, `next_fire_at`, widened `kind`);
  fix `event_upcoming`'s fall-through in the same pass. Build the native E2E harness extension
  (§14) here, since a Routine firing is the first thing that needs it.
- **E — Skill architecture, first two cases.** One deterministic (wrap `costEstimate/` or
  `scheduling.ts` in the formal contract — proves the registry costs nothing to retrofit onto code
  that already exists) and one bounded-inference (`rfi-impact-review`, §7) — enough to decide
  whether the pattern generalizes before writing a tenth Skill.
- **F — Event-aware triggers.** The additive `domainEvents.ts` layer (§9), wired to at least one
  Routine as a real consumer.
- **G — Worker benchmark.** Measure, don't assume (§10). This is a spike with a report, not a
  merge to main functionality.
- **H — Worker integration.** Only if G's numbers justify it. If they don't, document why and stop
  — a negative result here is a legitimate outcome, not a failed phase.
- **I — Mission model.** The hardest and last of the three commitment types (§6, §13) — open-ended
  lifecycle, Skill-invoking, exit-condition-driven. Built on a Routine mechanism that's already
  live and a Skill registry that's already proven.
- **J — Atlas Inbox/Activity UX.** The two-tab surface (§12), once there's enough Mission/Routine
  volume for it to earn its place.

Each step ships independently; nothing here requires the next step to exist to be useful on its
own (B is useful with nothing after it; D is useful with no Skills yet; E is useful with no
Missions yet).

## 17. Risks

- **Local-model load under Mission/Routine/Worker execution.** Mitigated structurally, not by
  hoping the model behaves — bounded workers exist specifically because §10 measured this. The
  risk is building H before G's benchmark exists, not the model itself.
- **Schema churn on a table already serving real users.** Mitigated by additive-only migrations
  and the existing "failed migration doesn't stamp the version" discipline (§13, §15).
- **Approval fatigue.** If every Mission/Routine step requiring approval floods the user the way
  the pre-remediation Menningarhúsið loop flooded Telegram (191 actions/10 weeks, documented
  elsewhere in this codebase's history), the feature teaches the user to ignore approval cards.
  Mitigated by reusing the existing, already-narrow approval gate (§11) rather than defaulting new
  capability to "ask every time," and by `repeatGuard.ts`'s existing suppression applying
  unchanged to whatever calls through the one executor.
- **Building all four concepts (Missions/Routines/Skills/Workers) at once.** Mitigated by §16's
  sequencing and the explicit "stop if the benchmark doesn't justify it" branch at step H.
- **The Telegram/Catch-Up boundary is a standing, documented gap** (F-1b's closure means "no
  project reference refuses rather than guesses" there, but `namedProjectId` is never established
  on that surface at all, by design — the raw message never crosses the Rust/renderer boundary).
  Any Mission/Routine that "talks back" on that surface inherits this boundary; it must go through
  `atlasMessenger.ts`'s existing presence-aware delivery, not a new notification path that would
  need to independently rediscover this constraint.
- **Scope-creep risk specific to this document**: it is long, and length invites "implement all of
  it." It isn't a spec to build in one pass — §16's phasing is the actual commitment; everything
  else is context for making phase-by-phase decisions well, not a queue to clear.

## 18. Explicit non-goals

- No separate named assistants (RFI Bot, Schedule Bot, etc.) — restated from §3 because it is the
  one rule every other section assumes.
- No user-facing Skill marketplace or cross-tenant Skill sharing — no multi-tenant model exists in
  this app and no evidence anyone needs one.
- No browser/computer-use automation in any phase of this plan (§5) — deferred indefinitely, not
  merely to "later," until a concrete need names a specific unsupported system and a hard-boundary
  design for it exists on its own merits.
- No replacement of the general autonomous loop — it remains the safety net; Missions/Routines are
  additive signal/scheduling on top of it, not a rewrite of it.
- No relaxation of trusted-scope rules (§8) for any new feature's convenience. If a phase can't be
  built without weakening `preflightProject`/`matchProjectIdentity`/`resolveTargetProject`, the
  phase is wrong, not the invariant.
- No second approval mechanism, no second event bus replacing `DATA_CHANGED_EVENT`, no second Skill
  registry format — every "second X" temptation in this plan has an explicit "reuse, don't
  duplicate" call above; treat a proposal to add a second one as a design smell, not a shortcut.

## 19. First recommended delivery

**Bundle §16 steps B and C into one delivery**: the Atlas Commitments UI (read-only, surfaces
existing `scheduled_intents`, zero execution-architecture change) plus the R-1 fix (small, already
well-scoped in the backlog, has a clear non-vacuous test shape). These are both small, both are
"make what already exists legible and trustworthy" rather than "add new autonomy" — exactly the
requesting direction's own Phase 5 instinct — and C directly protects the trust the UI in B is
about to make visible: shipping a UI that shows the user what Atlas is watching, while a known gap
means a stray model-supplied id could still misdirect a future commitment, is a worse sequencing
than closing the gap first or alongside.

Concretely, as sequential PRs on `feature/atlas-evolution`, each with its own regression tests and
each independently mergeable:
1. R-1 fix (`TurnProjectScope`, §8) — ships alone, benefits every future phase immediately.
2. Atlas Commitments UI (read-only view over `scheduled_intents`) — ships alone, no schema change.

Neither requires the other to be useful, but doing R-1 first means the UI in step 2 is showing the
user a system that is already slightly safer than it was at the READY baseline, not merely more
visible.

---

## Open architectural questions — need a decision before further code

1. **Missions/Routines: one extended table vs. separate tables.** §6/§13 recommend extending
   `scheduled_intents` with a `kind` discriminator over building parallel schemas, on the grounds
   that Rule 1 (one authoritative implementation) applies to storage shape too, not just to
   resolution logic. This is a real fork worth confirming before step D's migration is written —
   the alternative (separate `routines`/`missions` tables) is not wrong, just a different bet on
   how much the three concepts will diverge as Missions get built out in step I.
2. **Skills: code-only vs. needing a data-backed registry from day one.** §7 recommends starting
   as a static, code-defined registry (matching how Tools already work) and deferring persisted/
   versioned/user-authored Skills until real demand appears. If there's already a concrete near-
   term want for PM-authored Skills (not just Atlas-authored, built-in ones), that changes the
   answer and is worth surfacing now rather than after step E is built the cheap way.
3. **Whether Worker integration happens at all is genuinely open** (§10/§16 step G→H) — contingent
   on a benchmark that hasn't been run yet. This isn't a question to answer now; it's flagged so
   the answer is expected to come from measurement at step G, not from this document.
4. ~~**R-1's exact fix shape**~~ — **RESOLVED in Delivery 1**: implemented as the full 4-case
   `ProjectScopeState` (`trusted | ambiguous | explicit_unresolved | none`), not the narrower
   3-case fallback this document floated as an alternative. See "Delivery 1 — Results" below for
   why the distinction turned out to earn its keep even though both non-`trusted` refusal states
   currently produce the same "refuse the write" behavior downstream.

---

## Delivery 1 — Results

Implemented on `feature/atlas-evolution`: the R-1 fix (§8/§16 step C) and the read-only Atlas
Commitments UI (§16 step B), bundled as one delivery per §19's recommendation. Committed
separately from this plan document. Both are described here as built, not as planned — read this
section, not §8/§16 above, for the current actual state of either.

### R-1 — what changed and why

The bug, confirmed directly in source before writing a line of fix: `preflightProject()`
(`entityPreflight.ts`) had exactly three `return null` paths — IPC failure, zero real projects,
and "matches.length !== 1" (which conflated TWO different situations: zero real project names
found in the message, and two-or-more found). Downstream, `toolExecutor.ts`'s
`matchProjectIdentity()` treated `context.namedProjectId` being unset as "nothing to disagree
with" and let a lone model-supplied UUID through — the exact R-1 gap.

**Final scope-state representation** — the full four states, per the architectural decision
already made for this delivery, not the narrower fallback §8 had floated:

```ts
export type ProjectScopeState =
  | { kind: 'trusted'; projectId: string; projectName: string }
  | { kind: 'ambiguous'; candidates: Array<{ id: string; name: string }> }
  | { kind: 'explicit_unresolved'; reference: string }
  | { kind: 'none' };
```

Lives in `entityPreflight.ts` (produced by `preflightProject`, now returning this type instead of
`ResolvedProject | null`) and is carried on a new `ExecutionContext.projectScope?` field in
`toolExecutor.ts`. `ambiguous` covers BOTH the case of two independent real project names in one
message AND the F-29 unsafe-nesting veto (an exact match that might really mean a different,
longer sibling project) — both are "two concrete candidates, no way to pick," so both got the same
kind rather than inventing a fifth state. `explicit_unresolved` is new capability: a small,
quote-anchored trigger-phrase detector (`fyrir verkefnið "…"` / `for the project "…"`, IS+EN) fires
only when ordinary substring matching finds zero real projects, so a request naming a project that
does not exist is no longer indistinguishable from a request naming nothing.

**Enforcement, once**: `matchProjectIdentity()` checks `scope.kind` FIRST, before looking at the
call's own `rawId`/`nameArg` at all — `ambiguous`/`explicit_unresolved` refuse unconditionally,
even a call whose own id/name are internally self-consistent. Every caller that already reaches
`matchProjectIdentity()` unconditionally (`resolveTargetProject`, `scopeTasksToNamedProject`,
`resolveProjectRef`, `link_notebook_to_project`) inherited correct behavior with **zero** changes
to their own code — the fix lives in exactly one function. Two callers (`update_project`,
`update_project_profile`) only ran that check conditionally (when the call's `id` looked like a
UUID AND something existed to compare it against), so a name-only or argument-less call under
ambiguous scope could bypass it entirely; both gained one new unconditional guard,
`checkScopeBlocksWrite(context)`, called first, before any of their existing branching.

**A genuinely different tier, left alone on purpose**: `resolveProjectRef` — the resolver behind
`log_email`/`schedule_reminder`/`link_entities` — has always degraded to "file it unscoped" rather
than hard-refuse when it cannot be certain (F-6's documented contract). Once
`matchProjectIdentity` stops wrongly resolving a lone id under ambiguous scope, this resolver's
EXISTING fallthrough already does the right thing — nothing about it needed to change. Confirmed
by test (`projectNameAmbiguity.test.ts`, "AMBIGUOUS scope" → `log_email` case): the row is still
created, just with no project attached, never attached to the wrong one.

### Non-vacuous regression evidence

Eleven new tests were written and run against the pre-fix code BEFORE any fix was implemented —
all eleven failed, for the predicted reason. The clearest single proof: a `log_email` call with a
lone valid id and `ambiguousScope` set, pre-fix, created the row with `projectId` set to that lone
id (wrongly trusted); the assertion `expect(write?.data.projectId).toBeUndefined()` failed with
`Received: "aaaaaaaa-…"`. Post-fix, the same test passes — the row is created, unscoped, because
`matchProjectIdentity` no longer resolves the disagreeing lone id and `resolveProjectRef`'s
existing degrade path takes over. All eleven are `projectNameAmbiguity.test.ts`'s new section "U".

### Atlas Commitments UI — what it exposes

Read-only, exactly as scoped — no create/edit/repeat/fire-now/cancel action of any kind.

- **Location**: a new collapsible section inside the existing `AutonomousAgentPanel.tsx` dashboard
  widget (rendered after "Recent Actions"), not a new page or nav item. Chosen over a Dashboard-
  level card because the panel already IS the one surface for "what is Atlas doing," and
  Commitments is that surface's forward-looking half.
- **Data**: `ipc.scheduledIntent.list()` (no filter → every intent, all projects, all statuses,
  already `ORDER BY fire_at ASC` server-side) plus `project:list` for name resolution. No new IPC,
  no new Rust command — the existing surface had everything a read-only view needs.
- **Shaping logic lives in `commitmentsDisplay.ts`** (new, pure, IPC-free) — humanises
  `conditionType`/`action`/`kind`/`status`, and resolves a project's display name truthfully:
  `projectId: null` reads "All projects" (an unscoped, workspace-wide commitment — not a missing
  one); a `projectId` matching no real project reads "Project no longer exists" and is never
  silently reattached elsewhere. `event_upcoming` (§4's "latent, unimplemented condition type")
  renders a safe, readable label even though `intentRunner.ts` never evaluates it correctly yet.
- **Grouping**: active (`pending`) commitments sorted soonest-first, always shown; resolved
  (`fired`/`expired`/`cancelled`) sorted most-recent-first, collapsed behind a "Show N resolved"
  toggle capped at 10 — small, deliberate list shaping, not the "large clarification framework"
  this delivery was told to avoid.
- **States handled**: loading, empty ("Atlas has nothing scheduled right now"), and IPC/backend
  error shown as an explicit error message — never silently rendered as an empty list.

### Tests

- `commitmentsDisplay.test.ts` (new, 17 cases) — every humaniser, the missing-project case, the
  active/resolved split and sort order. Pure logic, no rendering — this codebase has zero
  `.test.tsx` files and no `@testing-library/react` dependency at all; every existing status-
  vocabulary module (`taskStatus.ts`, `riskStatus.ts`, `rfiStatus.ts`) is tested the same way, with
  the component left as a thin, untested renderer over tested logic. Followed that convention
  rather than introducing a new one for this single feature.
- `entityPreflight.test.ts` — every pre-existing F-29 "refuses" assertion migrated from
  `toBeNull()` to `expect(out.kind).toBe('ambiguous')`; added a new "R-1: the four-state contract"
  block (6 cases) proving all four states from one consistent sentence template, including the
  first-ever test of `explicit_unresolved`.
- `projectNameAmbiguity.test.ts` — new section "U" (11 cases): both refusal states across
  `create_task`/`create_rfi`/`update_project`/`update_project_profile`/`reschedule_project`, the
  model-names-a-genuine-candidate case (still refused — a coin-flip is not a resolution), the
  no-args-at-all case (still refused — the active page is not a fallback under ambiguity), the
  `resolveProjectRef`-degrades case, and three `NONE`-scope positive controls proving the ordinary
  case is unchanged.
- **Full suite after both parts**: `npx tsc --noEmit` — 0 errors. `npm run test` — 1612/1612 passed
  across 91 files (1595 baseline + 17 new), zero regressions.
- **Native E2E**: `smoke.mjs` gained one new scenario — seeds a `scheduled_intent` through the same
  canonical `scheduled_intent_create` command `intentRunner.ts` itself calls, navigates to the
  dashboard, expands the panel, and asserts the row renders under the CORRECT project's name (never
  a raw UUID, never a different project). See the harness run log for pass/fail — recorded
  separately since it requires a fresh release binary.
- **Not re-run, deliberately**: `cargo test` — no `.rs` file changed in this delivery (every change
  is TypeScript/React using existing IPC), so the audit's last measurement stands unchanged.

### What this changes about later Routine/Mission design

- **The "one guard at the write boundary" pattern worked cleanly** and generalizes directly: a
  Mission/Routine that resolves its own project scope at creation time should register that scope
  the same way — as one typed value threaded through context, checked once, not re-derived per
  tool. `checkScopeBlocksWrite`'s shape (a single function, called first, returning either `null`
  or a ready-made refusal) is the template to reuse for "does this Mission/Routine's stored scope
  still make sense" checks later.
- **The existing `scheduled_intents` IPC surface needed nothing added** to support a full
  read-only view — confirms §13's assumption that Routines/Missions can extend this same
  table/IPC surface rather than needing a parallel one from day one.
- **The degrade-vs-refuse tiering already in the codebase (§4's "contractual record" principle)
  extended to the new scope states with zero code changes** — further evidence for §11's
  recommendation to classify Mission/Routine/Skill approval and safety tiers by CONSEQUENCE
  (contractual vs. not, hard-refuse vs. degrade) rather than by mechanism.
- **`explicit_unresolved`'s trigger-phrase detector is new, reusable surface.** The first
  mechanism in this codebase that detects "the user is explicitly naming something" independent of
  whether that something exists. Worth reusing verbatim when a Mission/Routine is created by chat
  ("watch the project 'X'" where X does not yet exist) rather than re-deriving a second copy of it.
- **`event_upcoming` is confirmed, by direct code read, still a no-op in `intentRunner.ts`** — the
  UI renders it safely now, but nothing evaluates it. Unchanged assessment from §4/§16 step D:
  first small thing to fix when building the Routine model, zero live rows depend on current
  behavior.
- **The four-state distinction earned its keep even though `ambiguous` and `explicit_unresolved`
  currently drive identical downstream behavior** (both refuse unconditionally) — because the
  Commitments UI work made concrete what the original plan only argued abstractly: a future
  Mission/Routine creation flow will want to say something different to the user for "I found two
  candidates, which did you mean?" versus "I can't find that project at all" — collapsing them now
  would have meant re-splitting them later.

### Recommendation for Delivery 2

Confirmed, not just carried over: the **Routine model** (§16 step D — recurrence on
`scheduled_intents`, plus fixing `event_upcoming`'s fall-through in the same pass) is the right
next step, for a reason sharpened by actually building Delivery 1 rather than only planning it —
the Commitments UI just gave users their first look at `scheduled_intents`' current one-shot-only
behavior, and a Routine is the smallest possible extension of exactly what they're now looking at.
Building Skills (step E) or the Worker benchmark (step G) first would mean shipping capability the
new UI cannot yet show.

---

## Delivery 2 — Results

Implemented on `feature/atlas-evolution`: Atlas Routines (§16 step D) — recurring commitments on
the existing `scheduled_intents` primitive, `event_upcoming` implemented, and the Commitments UI
extended with a Routines/Deferred/Resolved split and Pause/Resume/Cancel. As with Delivery 1, this
section describes what was actually built; §4/§6/§13 above are the plan that preceded it.

### Data model — exactly what changed

Schema **v31**, additive only, two new columns on `scheduled_intents`:

```sql
ALTER TABLE scheduled_intents ADD COLUMN commitment_kind TEXT NOT NULL DEFAULT 'deferred';
ALTER TABLE scheduled_intents ADD COLUMN recurrence_rule TEXT; -- nullable JSON, opaque to Rust
```

Every existing row defaults to `commitment_kind = 'deferred'`, `recurrence_rule = NULL` — its
exact current behavior, unchanged. No new table, no separate Routines schema — confirming §13's
structural bet over the "separate table" alternative in this document's own open questions list.
Two new Rust commands, both claim/status-guarded rather than free-form updates:
`scheduled_intent_reschedule(id, nextFireAt, resultSummary)` (non-terminal — the Routine
counterpart to `resolve()`) and `scheduled_intent_set_status(id, status)` (user-initiated
Pause/Resume/Cancel, restricted server-side to `pending | paused | cancelled` so a UI action can
never reach a runner-owned outcome status).

### Routine semantics — what counts as a Routine

A `scheduled_intent` row with `commitment_kind = 'routine'` and a valid `recurrence_rule`. It never
reaches a terminal state on a normal cycle — `reschedule()` puts it back to `pending` with
`fire_at` advanced, rather than `resolve()`ing it to `fired`/`expired`. Terminal exits are exactly
two: user-cancelled, or its project deleted (expired). No bounded "run N times then stop" —
open-ended until cancelled, per §16's deliberately bounded v1 scope.

### Recurrence representation, including timezone behavior

```ts
type RoutineRecurrenceRule =
  | { type: 'daily'; hour: number; minute: number }
  | { type: 'weekdays'; hour: number; minute: number }
  | { type: 'weekly'; weekday: number; hour: number; minute: number } // 0=Sunday..6=Saturday
  | { type: 'interval'; days: number; hour: number; minute: number };   // 1-90 days
```

`routineRecurrence.ts`'s `nextOccurrence(rule, afterMs)` is the one authoritative implementation —
pure, no IPC, no ambient clock. **Timezone contract, decided and documented rather than left
implicit**: this app has no stored per-user/per-project timezone (it is a desktop app with no
server or sync component), so "every Monday at 08:00" means Monday morning on the machine running
it, computed via `Date`'s LOCAL getters/setters, never the UTC ones. The persisted `fire_at` stays
a plain epoch-ms number — no separate UTC/local storage split, because there is no second
timezone to split from. This was a real decision point (§5), not an oversight: building a
timezone abstraction with zero evidenced multi-machine use would have been scope creep past what
this delivery needed.

### Runner changes

**Duplicate-execution safety**: `scheduled_intent_reschedule`'s guard is `WHERE id = ? AND status =
'claimed'` — the same shape `scheduled_intent_release` already used for the one-shot path, applied
to the new non-terminal one. Proven against a **real on-disk SQLite database, not a mock**
(`operator.rs`'s new `routine_tests` module): of two callers racing to reschedule the same claimed
row, exactly one succeeds; a row that was never claimed, or was already cancelled, cannot be
resurrected by a stale reschedule call. This is the delivery's clearest non-vacuous evidence — see
below.

**Missed-run policy**: `nextOccurrence` is always computed from the evaluation cycle's own `now`
(threaded through from `runDueIntents(now)`, never a fresh `Date.now()` call inside the condition
or recurrence logic — a real bug caught by the test suite itself, see "New findings"), never from
the stale `fire_at` already on the row. A daily routine unattended for two weeks lands on the very
next future slot on the next cycle — no backlog, no catch-up policy needed because there is
nothing to catch up.

**Notification gating**: reuses the existing binary condition check, unchanged — holds → notify
(through the existing `alertQuality`-gated `deliverAtlasMessage`) → reschedule; does not hold →
reschedule silently, no message. "Alert me only if something matters" falls out of this for free,
per §22's own reasoning — no new "is this worth telling the user" layer was built or needed.

### `event_upcoming` — what it now means

Holds when the linked calendar event (`condition_target_id`, an `events` row) starts within
`thresholdHours` of the evaluation time (default 24h). The threshold is carried in the intent's
own `action_payload` as JSON (`{"thresholdHours": N}`) — that column has been opaque, unread JSON
since the intent primitive was added, so this is a pure addition, not a repurposing of something
another condition type depends on. Does not hold for: a missing/deleted event, an event with no
recorded start time, or one already at/past its start time. `<=` at the boundary (an event exactly
`thresholdHours` away holds, not "more than but not equal").

### Project-scope safety — how a persistent Routine retains canonical authority

`checkScopeBlocksWrite(context)` — the exact guard R-1 introduced in Delivery 1 — now runs first
in `schedule_reminder`'s handler, before either the one-shot or Routine creation path: AMBIGUOUS or
EXPLICIT_UNRESOLVED scope refuses to create the commitment AT ALL. This is deliberately stricter
than `resolveProjectRef`'s normal contract (which still correctly degrades to unscoped for its
other two callers, `log_email`/`link_entities`, proven unchanged by Delivery 1's own section U) —
a Routine's scope is trusted for however long it keeps firing, so the bar for establishing it is
the same hard-refuse bar every other project-scoped write in this codebase already uses, not the
softer degrade-on-uncertainty one. At evaluation time, `evaluateRoutineCycle` checks the row's own
stored `projectId` still resolves to a real project — never re-resolves by name, never falls back
to a different project — and expires (terminal) if it does not.

### Commitments UI — how Routines are presented/managed

Three-way split (`commitmentsDisplay.ts`'s `splitCommitments`): **Routines** (active, sorted
soonest-next-occurrence-first, includes paused ones — paused is not terminal), **Deferred**
(one-shot, same sort), **Resolved** (fired/expired/cancelled, most-recent-first, collapsed behind
a toggle as before). Each Routine row shows its humanised recurrence (`describeRecurrence` —
"every Monday at 08:00", never raw JSON) and next check date, plus exactly three management
actions: **Pause**, **Resume**, **Cancel** — no creation UI, no editing, no "run now", matching
§20's explicit bound. Still the same surface Delivery 1 added (a section inside the existing
`AutonomousAgentPanel`) — no new page, no new nav item.

### Native proof

Fresh v3.57.0 release build. `smoke.mjs` gained one Routine scenario: seeds a daily routine via
the canonical `scheduled_intent_create` command, confirms it renders under the Routines group
(not Deferred) with its humanised recurrence, then drives Pause → Resume → Cancel through real
button clicks — each verified by reading the actual row back through `scheduled_intent_list` IPC,
not merely the React state the click produced. Deliberately does **not** attempt to trigger a real
evaluation cycle from native E2E — see "What native E2E does and does not prove" below for why
that boundary was drawn deliberately rather than being a gap.

### Non-vacuous regression evidence

- **The claim-guard proof runs against real SQLite**, not a mock (`operator.rs::routine_tests`):
  `only_one_of_two_racing_reschedules_succeeds` claims a row once, then calls `reschedule` twice —
  the first succeeds, the second returns `false` and leaves the first caller's `fire_at` intact.
  Its non-vacuous sibling, `reschedule_fails_on_a_row_that_is_pending_but_never_claimed`, proves the
  guard is actually `status = 'claimed'` and not merely "the id exists" — without it, any caller
  could reschedule a row it never claimed at all.
- **A real bug was caught, not merely a missing feature**: the first pass of `event_upcoming` used
  `Date.now()` directly inside `conditionStillHolds` instead of the `now` parameter
  `runDueIntents(now)` already threads through everywhere else. Invisible in production (where
  `now` defaults to the real clock anyway) but it broke every deterministic test that passed an
  explicit `now` — 7 of the new `event_upcoming`/routine tests failed against the pre-fix code,
  which is exactly the non-vacuous signal this codebase's testing discipline exists to produce.
  Fixed by threading `now` through `conditionStillHolds` and `evaluateRoutineCycle` explicitly;
  `Date.now()` now appears exactly once in the whole file, as `runDueIntents`'s own default
  parameter.

### Test results

`npx tsc --noEmit` — 0 errors. `npm run test` — full suite green (see the run immediately following
this document's own commit for the exact count). `cargo test -- --skip export_bindings
--test-threads=1` — 126 passed / 0 failed / 4 ignored (117 baseline + 9 new `routine_tests`).
New/extended files: `routineRecurrence.test.ts` (22 cases, pure recurrence math — daily/weekdays/
weekly/interval, missed-occurrence self-heal, a non-vacuous "two successive calls must strictly
advance" case), `intentRunner.test.ts` (+16: routine cycle holds/doesn't-hold/project-deleted/
malformed-rule, and the full `event_upcoming` matrix), `operator.rs::routine_tests` (+9, real
SQLite), `commitmentsDisplay.test.ts` (+7, three-way split + recurrence labels),
`projectNameAmbiguity.test.ts` section V (+8, scope-blocking and recurrence validation through the
real executor), `registerStatusParity.test.ts` (updated the one pre-existing, documented exception
for `scheduled_intents`' Rust-owned vocabulary to include the new `paused` status — not a new
exception, the same one, kept current).

### New findings

- **The `Date.now()` threading bug above** — found and fixed during this delivery, not left open.
- **`alertQuality`'s dedup is text-based, not identity-based** (a pre-existing property, newly
  exercised): two structurally different Routines that happen to produce similar notification text
  can suppress each other within the existing 6h/0.85-similarity window. This is the SAME mechanism
  working exactly as designed for its original purpose (the model rewording one alert should not
  bypass dedup) — Routines just gave it a new way to collide. Not fixed here: an identity-aware
  dedup would be a real design change to a shared, working mechanism, and no evidence yet suggests
  it is needed in practice. Recorded as a P3/watch item, not a defect.
- **`registerStatusParity.test.ts`'s one existing Rust-vocabulary exception needed updating**,
  confirming that test's own anti-drift design worked exactly as intended — it caught the new
  `paused` status the moment it was added to `toolSchemas.ts`, rather than silently drifting.

### What native E2E does and does not prove (stated plainly, per Delivery 1's own precedent)

Native E2E proves: a Routine created through the canonical command renders correctly (title,
project, humanised recurrence, grouped under Routines not Deferred), and Pause/Resume/Cancel are
real button-to-database round trips. It deliberately does NOT trigger a real evaluation cycle —
that needs a controlled clock, and `intentRunner.test.ts` + `operator.rs`'s `routine_tests` already
prove the evaluation/recurrence/duplicate-execution logic thoroughly and deterministically, at both
the TypeScript and real-SQL layers. Simulating wall-clock passage inside a native WebView2 process
would be slower, flakier, and prove strictly less than what the existing unit/integration tests
already prove outright — this is a deliberate test-architecture choice, not a gap in coverage.

### Delivery 3 recommendation

Not automatically starting it. Two reasonable candidates, and the choice should be made
deliberately rather than defaulted:

1. **Built-in Skills** (§7, §16 step E) — one deterministic Skill (wrapping `costEstimate/` or
   `scheduling.ts` in the formal contract) and one bounded-inference Skill (`rfi-impact-review`).
   Argument for going here next: Routines currently can only `notify | escalate_task | create_task`
   — the last two are declared but still not actually implemented by the runner (a pre-existing gap,
   confirmed still open, not touched by this delivery). A Skill gives a Routine something real and
   bounded to DO beyond notifying, which is likely the more valuable next capability now that the
   scheduling substrate is proven.
2. **Richer event-trigger architecture** (§9, §16 step F) — the additive `domainEvents.ts` layer
   over `DATA_CHANGED_EVENT`. Argument for going here instead: Routines are purely schedule-driven
   today (poll on a timer); reacting to a relevant change the moment it happens, not just on the
   next scheduled check, is the more visible capability jump for a user.

Recommendation: **Skills first.** The `escalate_task`/`create_task` gap just found is concrete
evidence of a real capability hole a Skill would close; the event-trigger work is a pure
architecture improvement with no analogous evidenced gap yet. This is a recommendation, not a
decision — flagged for review, not started.

---

## Delivery 3 — Results

Implemented on `feature/atlas-evolution`: **Atlas Skills** (§7, §16 step E) — a code-defined Skill
contract, one registry, one execution path, and two built-in Skills — plus `run_skill` as both a
chat tool and a Routine action. §7/§16 above are the plan that preceded this; this section records
what was actually built and what was verified.

### The contract — `lib/skills/types.ts`

A Skill is a code-defined procedure with an explicit `id`, `version`, `scope` (`project | global`),
`execution` (`deterministic | bounded_inference`), zod `inputSchema`/`outputSchema`, and an
`execute(input, context)` returning structured output. `SkillExecutionContext.projectId` is a
**trusted, already-resolved string handed down by the caller** — a Skill's function signature has no
parameter a raw user message could occupy, so a Skill can never discover its own project. The
context also carries `source` (`interactive | routine`), `turnId`/`commitmentId` for correlation, and
`now` — the caller's own evaluation clock (see the audit below; a Routine must not let a Skill
re-derive `now`).

`SkillSource` deliberately has **no `autonomous`** member: the autonomous loop reaches work through
tools, never through Skills. Adding one would imply a second execution path that does not exist.

### The registry — `lib/skills/registry.ts`

Code-defined, not a database table: no plugin loader, no runtime install. Registration is at import
time; a duplicate `id+version` throws rather than silently replacing a contract. Omitting `version`
resolves to the latest, but a Routine records the version it was created with and passes it
explicitly, so an old commitment never silently runs against a materially different contract.

### The one executor — `lib/skills/executor.ts`

`runSkill()` is the single path every caller uses — interactive `run_skill` and the Routine action
both call it. In order: resolve the Skill, verify the version, enforce project scope (a
project-scoped Skill with no project fails `missing_scope` before input is even parsed), validate
input, execute, validate output, log, and classify any failure (`skill_not_found`,
`version_mismatch`, `missing_scope`, `invalid_input`, `invalid_output`, `execution_failed`). A
Skill's own `execute()` may self-report `invalid_output:` and the executor trusts that more specific
code rather than re-deriving it.

### Skill 1 — `deadline_review` (deterministic)

"Identify overdue and near-term tasks/RFIs/deliverables." **No model call anywhere in the file**;
the arithmetic is TypeScript, `scheduling.ts`'s and `costEstimate/`'s own rule applied to due dates.
It asks the shared register predicates (`isOpenTask`/`isOverdueTask`, `isAwaitingResponse`/
`isOverdueRfi`, `isOpenDeliverable`/`isOverdueDeliverable`) rather than hand-rolling terminal sets —
the `rfiStatus.ts`/`registerStatus.ts` lesson. Deliberately three registers, not every dated one.

### Skill 2 — `rfi_impact_review` (bounded inference)

Review unresolved RFIs against near-term/linked work. The pipeline is deterministic retrieval →
a small pre-resolved dataset → bounded model inference **with zero tools** → strict JSON → schema
validation → reference validation. The model may only reference RFI/task ids that were in its own
input dataset; one invented id rejects the **whole** result rather than dropping the offending
finding. Routing reuses `aiRouting.cloudAvailable()`, never a hand-derived provider test (brief §17).
The system prompt is a pure extraction stage, allowlisted in `atlasIdentityCoverage.test.ts`.

### Surfaces

- **Chat:** `run_skill(skillId, lookaheadDays?, projectId?, _projectName?)`, advertised on **both
  cloud and local** (the local catalogue is a 4B's entire tool knowledge). `skillId`'s enum is
  **derived from the registry** (`SKILL_IDS = listSkills().map(...)`), never retyped.
- **Routines:** `schedule_reminder` gained `action` (`notify | run_skill`), `skillId` and
  `skillLookaheadDays`. At creation time the input is validated against the **same** `inputSchema`
  the executor will use at fire time, so a Routine cannot be created with input guaranteed to fail
  on its first cycle. `action_payload` stores `{skillId, skillVersion, input}`.
- **`intentRunner`** dispatches a due intent through one 3-way branch — `notify` / `run_skill` /
  unsupported. A Skill result is template-rendered (`renderDeadlineReview`/`renderRfiImpactReview`),
  never a second model call "writing it up". **A Routine tells the user only when the Skill found
  something worth reporting**: a deadline review with nothing overdue, or an RFI review with nothing
  material, reschedules silently. A failed Skill on a Routine reschedules (transient trouble, not a
  reason to stop watching); a failed Skill on a one-shot resolves `expired`, never a phantom
  `fired`. An unknown/legacy action is **rejected**, not downgraded to a notify.

### Dead vocabulary removed

`escalate_task`/`create_task` were declared in the intent schema, the Rust doc comment and
`commitmentsDisplay` — but `schedule_reminder` never exposed an `action` parameter at all, so
nothing could ever create either one, and the runner never implemented them (anything other than
`notify` silently fell through and was reported as fired). Confirmed unused repo-wide and removed
rather than implemented, per §21. A row carrying either legacy string still renders readably.

### Audit — four defects found in review and fixed

The delivery was audited end-to-end before commit, and the audit was **not** cosmetic:

1. **The model was required to emit fields only the code can derive.** `rfiImpactReview`'s output
   schema had been made to require `label`, `reviewSummary` and `truncated` from the **model's** own
   reply — while `SYSTEM_PROMPT` never asked for them and `execute()` is what derives them. The
   internal `outputSchema.safeParse(modelReply)` would therefore have rejected **every real reply**.
   The first pass of tests hid it by putting those fields in the mock model output — a fixture that
   agreed with the bug. Fixed by splitting the **model-output** schema (rfiId, impact, reasons,
   affectedTaskIds, recommendedNextStep) from the **final-output** schema (adds the derived label,
   reviewSummary, truncated), and by rewriting the tests to use model-shaped replies so the
   enrichment assertions are non-vacuous.
2. **`truncated` was a false positive at the boundary.** `unresolved.length >= MAX_RFIS` reported a
   complete review of exactly 15 RFIs as truncated, though nothing had been dropped. Now compares
   the pre-slice count (`totalUnresolved > MAX_RFIS`, candidate tasks `> MAX_TASKS`).
   `totalRelevantTasks` was also `Math.max(taskCount, rfiCount)` — meaningless — and is now the
   pre-truncation candidate task count. New boundary tests pin 15 vs 16.
3. **A Routine did not thread its cycle clock into the Skill.** `performIntentAction` called
   `runSkill` without `now`, so a Routine's deadline arithmetic used a fresh `Date.now()` — the same
   class of bug Delivery 2's own `event_upcoming` pass caught, where the one-clock rule matters for
   reproducibility and for agreeing with the condition that triggered the run. `now` is now threaded
   through and asserted.
4. **`run_skill` ignored the active project.** It resolved scope with `resolveProjectRef`, which by
   its own documented contract treats "the caller named no project" as a safe **unscoped** outcome —
   correct for its `list_*` callers, wrong for a project-scoped Skill that cannot run without a
   project. So "Run deadline review" typed on a project page, where the 4B omits the optional id it
   was never obliged to supply, refused with *"requires a project"*. Both the chat path and the
   skill-backed Routine path now fall back to the active/only project (`trustedProjectScope`), which
   itself withholds that fallback for an **ambiguous** turn scope — so ambiguity still refuses rather
   than guessing a project. Proven by a failing test replayed against the real executor before the
   fix.

### Test results

`npx tsc --noEmit` — 0 errors. `npm run test` — full suite green (**1749 passed / 96 files** after
the review-blocker remediation; 1736 at first Delivery 3 commit).
`cargo test -- --skip export_bindings --test-threads=1` — **126 passed / 0 failed / 4 ignored**
(the `operator.rs` change is a doc comment only; the count matches Delivery 2's baseline).

New/extended files: `skillExecutor.test.ts` (the executor contract against two fake Skills),
`skillRegistry.test.ts` (registration, duplicate refusal, latest-version resolution, metadata
surface), `deadlineReview.test.ts` (classification against the shared predicates, input bounds,
rendering), `rfiImpactReview.test.ts` (routing, JSON tolerance, reference validity, the
non-vacuous model-vs-derived split, truncation boundary), `intentRunner.test.ts` (the run_skill
dispatch matrix, the clock/scope passed into the Skill, the removed legacy actions),
`projectNameAmbiguity.test.ts` section W (the real executor end-to-end: resolved project, name
resolution, the active-project fallback, absent-vs-failed references for both `run_skill` and
Routine creation, an unknown Skill), `atlasRuntime.test.ts` (run_skill advertised on both runtimes
and every registered Skill reachable through the derived enum).

### What native E2E does and does not prove

`atlas-e2e.mjs` gains **Part 16**: it creates real overdue and upcoming tasks through live IPC,
drives a real chat turn whose scripted model returns a `run_skill` action block **carrying no
projectId**, and asserts the rendered deadline review reaches the chat panel with both real task
labels — proving the whole chat → action-parse → executor → deterministic Skill → real SQLite →
render path, including the active-project fallback. It does **not** attempt to trigger a real
Routine evaluation cycle from native E2E (that needs a controlled clock; `intentRunner.test.ts`
proves the evaluation and dispatch deterministically). It has **not been run in this environment** —
the native harness needs a fresh release build plus `tauri-driver`/`msedgedriver`; it is the next
gate, not a passed one.

### Remediation — the four review blockers (all fixed)

An independent review gated this delivery at **FIX BEFORE GATES** and found four defects, each
fixed with a non-vacuous witness (revert the fix, watch the new test fail, restore):

1. **`rfi_impact_review` could report a false negative as a clean review.** The model-output schema
   accepted `{"findings":[]}` even with 15 RFIs supplied; the final render then said *"No unresolved
   RFIs found for this project."* and a Routine stayed silent — a model failure converted into a
   substantive professional judgement. The contract now requires **exactly one finding per supplied
   RFI**: an unknown id, a duplicate, or an OMITTED RFI each reject the whole result as
   `invalid_output`. `materialCount` is **derived** from the validated findings and is no longer
   even asked of the model (so no model summary field can contradict it), and
   `reviewSummary.reviewedRfis` reflects what was actually reviewed. The only way to reach the
   empty-review message is now genuinely zero unresolved RFIs retrieved, which short-circuits
   before any model call.
   *Pre-fix evidence:* with 3 RFIs supplied and zero findings, `execute()` **resolved** with
   `{findings: []}` instead of throwing.
2. **Interactive `run_skill` could substitute the active project after a failed call-level
   `_projectName`.** `resolveProjectRef` degrades `ambiguous`/`name-not-found`/lone-bad-id to
   `{ok:true, id:undefined}`, which was indistinguishable from "nothing was named". **Absent ≠
   failed**: a reference the call supplied but that did not resolve now refuses. The handler uses
   the canonical `resolveTargetProject` and its own `source` (`'explicit'` vs a fallback tier) to
   make the distinction, so no second resolver was introduced and `resolveProjectRef`'s
   degrade-to-unscoped contract for its read callers is untouched. An AMBIGUOUS/EXPLICIT_UNRESOLVED
   turn scope refuses with the shared R-1 message.
   *Pre-fix evidence:* active Project Y + `_projectName` unknown X ran the Skill against **Y**
   ("No overdue or near-term obligations found…").
3. **The same hole on Routine creation was worse — it persisted the wrong project.** A commitment's
   `projectId` is trusted for every future occurrence, so a failed explicit reference now creates
   **nothing** rather than storing the active project.
   *Pre-fix evidence:* active Y + a Routine naming unknown X created **1 row** (persisted with Y).
4. **Completed/archived tasks linked to an RFI reached the model as near-term work.** `nearTerm`
   applied `isOpenTask` but `linkedOnly` did not, so a finished task could drive a `material`
   verdict. `linkedOnly` now asks the same predicate.
   *Pre-fix evidence:* the model prompt contained `- id: t-done | … | status: done …`.

**Final contracts.** Model output = `{findings:[{rfiId, impact, reasons, affectedTaskIds,
recommendedNextStep}]}` only; the app derives `label`, `materialCount`, `reviewSummary` and
`truncated`. Coverage, reference validity and duplicate rejection are all-or-nothing. Project scope
for a Skill is only ever inherited when the call named **no** project; any supplied-but-unresolved
reference refuses.

**Deferred non-blocking findings** (recorded for a Delivery 3 follow-up, deliberately not fixed in
the blocker pass): the N+1 `entityLink.list` calls in `rfi_impact_review` (one per RFI, though
`entity_link_list` has a project-wide arm); unbounded `deadline_review` output with no
`truncated` flag; the duplicated `skillId → renderer` dispatch in `intentRunner` and
`toolExecutor`; the bounded-model routing duplication vs `routedChat`; the unused
`SkillExecutionContext.turnId`; the unread `reviewSummary`/`dueAt` output fields; `telegram_failed`
counted as `fired`; and model free-text rendered into alerts.

### Honest remaining gaps

- **The local-4B end-to-end benchmark has not been run.** Whether `qwen3.5:4b` reliably emits a
  well-formed `run_skill` action block from the local catalogue, and in what latency, is **not yet
  measured** — the same honesty §16's checklist requires elsewhere. The tool is advertised on local
  and the deterministic Skill costs no model call once invoked; what is unproven is the model's own
  tool choice and formatting on CPU.
- **v1 has no user/PM-authored Skills** and no Skill-level cancel affordance (the `aborted` code is
  named in the contract but nothing produces it, stated rather than faked). Both are deliberate
  bounds, not omissions.

---

## Delivery 3 — Remediation 2: capability-aware Skill invocation

The native architecture passed Gate A; Gate B measured a real capability limit of the local 4B. This
remediation makes the product tell the truth about it and gives Skills a deterministic way in.

## The product contract (this is not a temporary hack)

- **Local interactive Atlas does NOT advertise `run_skill`.** Gate B measured **0/16** ordinary
  requests selecting it. Advertising a capability the model cannot deliver is the same defect class
  as a tool advertised to nobody, so `run_skill` was removed from `LOCAL_TOOL_NAMES`.
- **Cloud interactive Atlas still does.** The cloud catalogue advertises `run_skill` and may choose
  it conversationally. Same registry, same executor, same scope and output validation — no separate
  cloud Skill logic.
- **Both deterministic paths remain, in every provider mode.** The application — never the model —
  picks the Skill and supplies the trusted project id.
- **Execution architecture is identical regardless of invocation source:** UI action / Routine /
  cloud chat → `runSkill()` → registry → validation → Skill implementation. One executor, and one
  `renderSkillResult` dispatch (now exported and shared instead of a third copy).

## PART 1–2 — what changed

| Surface | Before | After |
|---|---|---|
| Local tool catalogue | advertised `run_skill` | **does not** (guard: `atlasRuntime.test.ts`) |
| Cloud tool catalogue | advertised `run_skill` | unchanged |
| Project Brief tab | — | **Atlas Reviews** card: one registry-derived action per project-scoped Skill |
| `renderSkillResult` | module-private in `intentRunner` | exported and reused by the UI (one dispatch) |
| Skill executor / registry / validation | — | **unchanged** |

The Atlas Reviews action is the smallest useful affordance — a card on the existing project surface,
not a Skills page, manager, editor, marketplace or version UI. Its action list is **derived from the
registry** (`listSkills().filter(scope === 'project')`), so a new Skill appears automatically and a
removed one disappears; nothing is retyped. It passes the route's project id straight to
`runSkill(..., { projectId, source: 'interactive' })` — the Skill never resolves identity, and there
is no path by which the local model could choose a project.

## PART 3 — the local latency finding, recorded separately

The production first-token watchdog is **restored exactly** (`models.ts` diff is empty: 30 tok/s,
15 s buffer, EMA floor). The Gate-B widening was a measurement-only change and was reverted before
this remediation. The finding stands as an architectural measurement, not a bug:

- measured local first-token on the full interactive prompt: **~100–140 s**; complete turns to
  **338 s**;
- the watchdog's own estimate (~90–150 s here) therefore aborts most local interactive turns before
  the first token;
- the full Atlas prompt + tool catalogue is the dominant prefill cost.

This is a **separate local-performance item**, not something Delivery 3 solves. No attempt was made
to normalise a multi-minute first-token wait.

## PART 4 — direct bounded-inference benchmark (the missing experiment)

`gate-b2-bounded-skill.mjs` + `llama-logging-proxy.mjs`. The application invoked
`rfi_impact_review` deterministically (the Atlas Reviews action), through the real executor, with the
real bounded prompt and the **real production validators unchanged**, against the real
`qwen3.5:4b` (app-managed llama-server, production launch args). A logging proxy captured the exact
prompt and reply. **No `run_skill` selection was involved.**

**n = 14** across the five dataset classes.

| Case | Samples | Structurally valid | Coverage on valid runs | Latency |
|---|---|---|---|---|
| simple (1 RFI) | 3 | 3/3 | 1/1 | 15–36 s |
| mixed (2 RFIs, linked open + linked done) | 3 | 2/3 | 2/2 | 24–43 s |
| material (clear near-term blocker) | 3 | 3/3 | 2/2 | 25–40 s |
| no-material (RFIs, no near-term work) | 3 | 2/3 | 2/2 | 20–28 s |
| upper-bound (16 RFIs → 15 sent) | 2 | 1/2 | 15/15 | 205–233 s |

- **Structural: 11/14 valid** (79%). The 3 failures were `malformed_json` (truncated/unparseable
  reply), each correctly **rejected and rendered as a truthful failure** — never shown as a result.
- **Coverage: complete in every valid run** (one finding per supplied RFI, 15/15 at the cap).
- **Reference validity: zero unknown ids and zero duplicate findings in every valid run.** An
  `unknown_rfi_id` in an earlier pre-fix pass was rejected, not repaired.
- **Impact enum / derived `materialCount`: valid** in every valid run.
- **Prompt size: 1,364–3,198 chars**, versus the full Atlas directive ~10.5 KB — a ~3–7× reduction.
- **Latency: median ~26 s** for the ordinary cases (vs 105–338 s for the full Atlas interactive
  path), 205–233 s at the 15-RFI cap.

**Professional usefulness is the weak axis.** On the same *material* dataset the 4B called a clearly
blocking concrete RFI `none` in 2 of 3 runs (reasoning that it "not to foundation" — a misreading),
while on the trivial *simple* dataset it called a fencing query `material` in 2 of 3. So the
reasoning is not merely variable in latency — it is **variable in judgement**, over- and
under-escalating on the same inputs.

## PART 5 — capability classification: **CLOUD_PREFERRED**

Local bounded inference **works structurally** (complete coverage, valid references, valid enums,
fast) but **judgement varies materially** and the cap case is slow and marginal. That is exactly
the `CLOUD_PREFERRED` definition:

- Cloud / hybrid **prefer cloud** for the bounded inference when the user's provider mode allows it
  — which `rfiImpactReview` **already** does via `aiRouting.cloudAvailable()` (cloud first, local
  only when cloud is configured-but-fails or absent). **No code change was required**, and none was
  made: no `localSupport` metadata was added because there is no gate to enforce and unused metadata
  would be speculative.
- An explicit local-only choice (`aiProvider === 'ollama'`) is **not** silently overridden: the
  review still runs locally, at the quality recorded above. The user asked for offline; they get it.
- `deadline_review` is deterministic — **fully available locally in every mode**, no model required.
  Skills do not all have the same model requirements, and the UI reflects that by simply running
  each one.

## PART 6–8 — verification

- **Part 17 (new, `atlas-e2e.mjs`):** with a project open, the deterministic action runs the Skill
  and renders the real project's review, and the fake model server records **zero requests** — the
  application chose the Skill, not the model.
- **Catalogue guard (`atlasRuntime.test.ts`):** cloud contains `run_skill`, local does **not**, and
  the `skillId` enum still equals the registry. Proved non-vacuous by re-adding `run_skill` to the
  local list and watching it fail (`to not include 'run_skill'`).
- **Routines unchanged** (PART 7): `atlas-e2e-routine-skill.mjs` remains 9/9.
- Full native suite green on the fresh build: smoke, 16-scenario Atlas E2E (16a/16b/16c/17),
  failure E2E, Routine→Skill.

## PART 10 — deliberately not fixed

The non-blocking Delivery 3 debt still stands, unfixed: N+1 `entityLink.list`, unbounded
`deadline_review` output, bounded-model routing duplication, unused `turnId`, unread
`reviewSummary`/`dueAt`, `telegram_failed` counted as `fired`, and model free-text in alert fields.

## Delivery 3 decision

**DELIVERY 3 COMPLETE.**

- Local interactive capability advertisement is now **honest**: the local model is not offered a
  tool it was measured at 0/16 on.
- Deterministic interactive Skill invocation **works** (Part 17: real executor, real data, no model
  request).
- Cloud conversational Skill invocation **remains supported** — same registry and executor.
- Routine → Skill **remains green** (9/9).
- Direct local bounded-inference support is **explicitly classified from evidence**
  (`CLOUD_PREFERRED`), not assumed.
- No safety invariant regressed: coverage, reference validity, scope resolution, `wasApplied`,
  `claimCheck` and the approval gate are untouched; the production TTF is byte-identical.

Delivery 3 never required local full-Atlas Skill selection, and Gate B proved that is not a viable
current capability.

## Delivery 4 recommendation

**B — Bounded-worker benchmark**, supported directly by this evidence rather than by hypothesis:
shrinking responsibility changed the outcome from **0/16 usable selections** to **structurally valid
bounded output in 11/14 runs with complete coverage**, at **median ~26 s** instead of 105–338 s. The
remaining gap is judgement quality, which is precisely what a bounded-worker benchmark should
measure and iterate on. Sophisticated, user-facing analysis should stay cloud-backed
(`CLOUD_PREFERRED`), and `deadline_review`-class deterministic work stays local unconditionally.

Not **A** (event triggers): triggering Skills reactively adds little while the bounded *inference*
quality is the open question. Not **C**: no concrete Skill-execution defect remains — the executor,
validators and scope handling all did their job.


## Delivery 3 — Gates A and B (the evidence this remediation responds to)

### Gate A — native Part 16: **PASSED**

Fresh release build from **HEAD `0b3e9c8`** (v3.57.0) via `build.ps1` — frontend + Rust, not an
older executable. All pre-existing native suites green on that binary: `smoke.mjs` (boot → IPC →
five register vocabularies → multi-project isolation → document library → both search contracts →
entity preflight → Commitments UI → Routine Pause/Resume/Cancel), `atlas-e2e.mjs`, and
`atlas-e2e-failures.mjs`.

Part 16 was extended from one case to three, all through the real desktop path (real chat panel,
real action parsing, real executor, real IPC/SQLite):

- **16a — interactive deterministic Skill, no model-supplied project.** A scripted `run_skill`
  action block carrying **no `projectId`** while Project A is open → the trusted active project is
  inherited, `deadline_review` runs against Project A's real row, and the rendered review reaches
  the chat panel. Proves Atlas does not depend on the model echoing a UUID.
- **16b — an explicit but unresolved project reference REFUSES.** With Project Y open, a
  `_projectName` that is *unknown* → `Error: could not find a project matching "…". Nothing was
  changed.`; a *genuinely ambiguous* name (a substring of two real projects) is likewise refused.
  In both cases Y's own overdue work never entered the reply — the active project was **not**
  substituted. This is the live-desktop proof of the B2 remediation.
- **16c — RFI bounded Skill, complete accepted and incomplete refused.** A scripted COMPLETE reply
  (one finding per supplied RFI) is accepted, deterministically enriched and rendered with the
  derived human label (`RFI-9001 — Steypa í varðveisuhúsi`) and **no raw UUID**; a scripted
  INCOMPLETE reply (1 finding for 2 RFIs) fails the Skill with *"Could not run … reviewed 1 of 2"*
  instead of rendering as a clean "nothing found". This is the live-desktop proof of B1.

**Routine → Skill** (`atlas-e2e-routine-skill.mjs`, new): `intentRunner` has no "run now" hook, so
the harness seeds a DUE `run_skill(deadline_review)` Routine scoped to Project A, closes the app,
and reboots — the loop's deterministic 15 s startup tick then evaluates it for real. 9/9 assertions:
the row fired and **advanced exactly one occurrence** to the next daily slot, stayed `pending`
(active), kept `commitment_kind=routine`, ran against the **stored canonical project A**, and its
`resultSummary` was `Overdue (1):` — Project A's overdue work, not the empty sibling Project B,
which was untouched and had no reattached row.

No production defect was found by Gate A.

### Gate B — real `qwen3.5:4b`: measured, and local interactive Skill use is NOT viable

Run against the real model — `Qwen3.5-4B-Q4_K_M.gguf` loaded by the app's OWN `llama-server` with
the production launch args (threads 8, ctx 16384, `--jinja --reasoning off --reasoning-budget 512`),
`model_path` confirmed from `/props`. Nothing mocked.

**The app's own watchdog aborted most turns first.** At the shipped TTF budget the local first-token
(~100–140 s measured) sits at or beyond the deadline (`getLocalPolicy().ttfConfig`, EMA floor
90–150 s), so turn after turn returned *"The local AI model did not respond in time"* before the
model ever answered. That is a finding in itself — **on this CPU, interactive local turns abort at
the shipped budget** — but it makes the benchmark invalid, so the watchdog was widened
**temporarily** (a config value in `models.ts` only; reverted, never committed) and the gates
re-run. The model, prompts and catalogue were untouched; only the abort threshold moved.

**B1 — tool selection: 0/16.** Sixteen ordinary deadline/RFI requests (8 + 8, Icelandic and
English, e.g. *"Review the deadlines on this project."* / *"Fara yfir fresti á þessu verkefni."* /
*"Are any open RFIs a risk to upcoming work?"*). **Not one selected `run_skill`.** 14 were prose, 2
were refusal-shaped; zero were aborted by TTF in the widened run.

**B2 — `rfi_impact_review`: 0/4.** Four controlled datasets (simple / mixed-material with a DONE
task linked / no-material / upper-bound 16 RFIs > the 15 cap). The Skill was **never selected**, so
the bounded inference never ran and neither coverage nor enrichment could be observed through the
app. The B1 coverage validator is irrelevant here — selection failed first.

**Latency:** min 105 s, median 194 s, max 338 s per interactive turn.

**Representative failure modes** (the model answered from prose/snapshot, and invented specifics):
*"Done — fetched task list … I cannot see the specific deadline dates"*; *"found 3 open RFIs … RFI
#124 'Styrklei…'"* and *"rfi-001, rfi-002, rfi-003 regarding concrete mix ratios, reinforcement
spacing…"* — **none of those rows exist** (the seeded RFIs are `RFI-B01`, `RFI-B01`, `RFI-S01`,
`RFI-C01…`); one malformed turn ended *"_(Action could not be completed…)_"*.

**Honest caveat:** this measures the model *through the app's* production prompt; the TTF widening
changes only the watchdog. B2's bounded-inference contract was not exercised on the 4B because the
Skill was never reached.

### Answers

1. **Is `run_skill` reliable enough for local interactive Atlas?** **No — 0/16.**
2. **Is bounded `rfi_impact_review` reliable on Qwen3.5-4B?** **Not reachable.** The model must
   select the tool first and never did, so the Skill's own contract is unmeasured on the 4B through
   the app.
3. **Does local execution need a simpler contract?** The failure is **selection, not the Skill
   contract**. A deterministic entry point (a UI action, or the Routine path — already proven to
   work locally in Gate A) sidesteps it entirely.
4. **Is cloud escalation warranted?** **Yes.** The app already routes interactive turns to cloud
   when configured (v3.49.0); Skills should rely on that rather than on local tool choice.
5. **Does the evidence support the bounded-worker hypothesis?** **In principle, but it is unproven
   for inference.** The deterministic `deadline_review` Routine does run on the 4B locally (Gate A);
   what remains unmeasured is the bounded *inference* Skill, and any worker benchmark must first be
   reachable by a deterministic invocation path.

### Delivery 3 decision

**DELIVERY 3 NEEDS ONE MORE REMEDIATION.**

The architecture is present and Gate A proves both the interactive and Routine Skill paths work end
to end. The problem is the **local interactive contract**: `run_skill` is advertised on the local
surface (`LOCAL_TOOL_NAMES`) yet **0/16** local turns reached it, and the shipped TTF aborts most
local interactive turns before the first token anyway. Advertising a capability the local model
cannot deliver is the same class of defect as a tool advertised to nobody. This is a scoping/
hardening gap, not an architecture change — and it must not be fixed by loosening the coverage
validator, retrying, or injecting project ids.

### Delivery 4 recommendation

**C — Skill hardening**, narrowly:

- Stop advertising `run_skill` as a local *interactive* capability on this hardware — scope it to
  cloud chat and the Routine path (which works), or
- reconcile the local TTF budget with measured prefill so local interactive turns stop aborting
  (the `MODELS.TTF`/`getLocalPolicy()` figures assume 30 tok/s; this machine measured ~27 unthrottled
  and lower when hot), and
- give Skills a **deterministic entry point** (the Routine path already is one; a UI action would
  cover the interactive case) so invocation never depends on a 4B's tool choice.

Not **A** (event triggers): triggering Skills reactively adds little while interactive invocation is
unreliable and the Routine path already covers the scheduled case. Not **B** (bounded-worker
benchmark): the bounded *inference* contract was not reached, and a worker benchmark needs a
deterministic invocation path first — which is part of C.

---

# Delivery 5 — Semantic Event Triggers

**Objective:** let Atlas respond to meaningful application events instead of only schedules and broad
`DATA_CHANGED_EVENT` wake-ups. No Missions, no workers, no replacement of the autonomous loop, no
second execution engine.

## Architecture — where events originate, and who owns them

```text
application mutation
      ↓  emitDataChanged(detail, change?)          <- the ONE write boundary
semantic event (derived, exactly one)              <- lib/autonomousAgent/domainEvents.ts
      ↓  publishDomainEvent
trigger matcher                                    <- lib/autonomousAgent/eventTriggers.ts
      ↓  matchesDomainEvent
commitment (scheduled_intents, trigger_kind='event')
      ↓  evaluateEventTriggeredCommitment          <- intentRunner.ts (the ONE evaluation owner)
condition (already existed) → action (already existed) → policy → wasApplied → delivery
```

- **Origin.** `emitDataChanged()` — already the app's single write boundary — gained an OPTIONAL
  `change` argument. When a handler can supply the bounded before/after it already holds, the same
  call derives exactly one semantic event. The call sites that cannot are untouched and emit nothing
  semantic: **a precise event is never invented from an id alone.**
- **`DATA_CHANGED_EVENT` is not replaced.** Its ~155 emit sites and its broad-refresh / legacy /
  safety-net role are unchanged. The semantic layer sits beside it.
- **Ownership.** Vocabulary + derivation in `domainEvents.ts`; matcher, idempotency and dispatch in
  `eventTriggers.ts`; execution stays in `intentRunner.ts`. An emitter never decides who fires, and
  there is no second action executor.
- **Lifecycle.** `startEventTriggers()` / `stopEventTriggers()` are owned by
  `AutonomousAgent.start()`/`stop()` — the commitment layer runs under the loop that evaluates
  commitments, so a user who disabled Atlas has disabled this too.
- **Persistence: ephemeral (Option A).** No durable queue, no replay log, no processed-state table.
  The scheduled Routine / autonomous cycle remains the eventual-state safety net. A desktop PM app is
  not a message broker, and a ledger would need retention and replay policy nothing here justifies.
  **Documented limitation:** an event that occurs while the app is closed does not fire later.

## Event vocabulary (the minimum that proves the architecture)

| Event | Entity | Emitted when |
|---|---|---|
| `task.created` | task | a task is created |
| `task.completed` | task | status transitions **to `done`** |
| `task.due_date_changed` | task | `dueDate` changes |
| `task.updated` | task | any other task edit |
| `rfi.created` | rfi | an RFI is created |
| `rfi.status_changed` | rfi | status changes |
| `rfi.updated` | rfi | any other RFI edit |
| `risk.created` | risk | a risk is created |
| `risk.status_changed` | risk | status changes |
| `deliverable.status_changed` | deliverable | status changes |

**Exactly one event per logical mutation, most specific wins.** A task completed *and* re-dated in one
edit is `task.completed`, not two events — the rule that stops one user action firing two Routines.
`*.updated` therefore means "changed in some way other than the specific events above", and that is
what its registry label says. `delete` produces nothing: no v1 trigger can act on a vanished row, and
a watch whose row disappears is handled by the entity-existence check instead. `risk.updated` and
`deliverable.updated` are deliberately absent — a non-status edit of either carries no trigger anyone
asked for.

## Data model — schema v32 (additive)

`scheduled_intents` gains three columns, and **every existing row defaults to
`trigger_kind = 'schedule'`** — its current, unchanged, `fire_at`-driven behaviour. No scheduled
Routine is reinterpreted and no v31 row is rewritten.

| Column | Notes |
|---|---|
| `trigger_kind` | `'schedule'` \| `'event'`; Rust refuses any other value at creation |
| `event_type` | canonical event type; **required** when `trigger_kind = 'event'` |
| `event_filter` | opaque JSON `{entityId, entityType}`; renderer-owned shape |

The migration follows the v15/v29/v30/v31 contract: additive `ALTER`s, `duplicate column` tolerated,
and **a genuine failure does not stamp `user_version = 32`**, so it retries rather than permanently
breaking `map_intent` on that install.

**One SQL change was load-bearing:** `scheduled_intent_due()` now filters `trigger_kind = 'schedule'`.
An event-triggered row is *armed*, not scheduled — its `fire_at` is only a timestamp — so without
that filter the scheduled path would try to reschedule a row with no recurrence rule.

## Trigger matching

`matchesDomainEvent(intent, event)` — one canonical matcher, all of: event-triggered, **status
`pending`** (which covers paused/claimed/fired/cancelled/expired without a second vocabulary), same
event type, **same canonical project**, and a filter that matches. Filters are bounded and
deterministic — `entityId`, `entityType` — never an expression, never model-generated code. A blank
`projectId` is **not** a wildcard; an unscoped commitment matches nothing.

## Routine integration — one evaluation owner

A watch is a `routine` **by kind** (a standing commitment) and `event` **by activation**. It is
evaluated by `evaluateEventTriggeredCommitment`, which reuses the SAME claim (`status='pending'`
CAS), the SAME `conditionStillHolds`, the SAME `performIntentAction`, and the SAME project-lifecycle
rule as a scheduled Routine. The one difference is the tail: a scheduled Routine computes a next
occurrence, while an event watch stamps its outcome and **stays armed** (`fire_at` unchanged).
Pause / Resume / Cancel are the existing lifecycle actions and needed no new vocabulary.

## Idempotency and loop prevention

- **Occurrence identity** is `(commitmentId, eventId)`. The dispatcher acts on a pair at most once per
  session, in memory (consistent with the ephemeral decision), so a duplicate delivery, a double
  emit or a reload cannot apply the same occurrence twice. The claim CAS is a second guard against
  overlapping dispatches.
- **Loop prevention is correlation, not hope.** An event caused by a commitment's own action carries
  `correlationId = <that commitment>`, and the dispatcher refuses to fire that same commitment on it.
  It is deliberately precise: `origin: 'atlas'` alone is NOT enough, because Atlas completing a task
  *should* be able to trigger a **different** watch. Proven both ways in tests.

## Commitments UI

An event watch renders in its own **Watching** group as `When task completed · notify you` — never
`rfi.status_changed`, and never a phantom "recurring"/"next <date>" (which would misdescribe a
commitment with no cadence). Grouping is `watching` / `routines` / `deferred` / `resolved`; the
status badge, Pause/Resume/Cancel and the count all include watches. The planning prompt renders a
watch as `WATCHING "…" — when <event>`.

## Native E2E — Part 18

`atlas-e2e.mjs`: create Project A plus a sibling Project B holding an **identically-titled** task;
create the watch through the **real Atlas tool call** (`watch_for_event`, name-only — the app
resolves the canonical id); fire it with a **real mutation through the canonical app path**
(`update_task` → `done`); assert the notification names the event, the row is **still armed**, the
occurrence is stamped **exactly once**, exactly one watch row exists, and the sibling project is
untouched. **10/10 assertions pass.** No synthetic events are injected.

## Non-vacuous evidence

`delivery5Events.test.ts` (29 tests): one event per mutation; completion beats re-dating; non-status
risk/deliverable edits emit nothing; no project → no event; **a matching event in another project
does not match**; a sibling entity does not match an entity filter; a **paused** commitment does not
match *and* the identical pending one does (so the guard is doing the work); a schedule commitment is
untouched by events; the **same eventId applies once** while a different one applies again; **a
commitment's own action cannot re-trigger it** while another commitment's can; every matching watch
runs, not just the first.

## Full gate results

`tsc` 0 errors · Vitest **1778 passed / 1 skipped** (the Delivery 4 bench) · Cargo **126 passed /
0 failed / 4 ignored** · fresh release build · native smoke ✓ · Atlas E2E **17 scenarios**
(16a/16b/16c, 17, 18) ✓ · failure E2E ✓ · Routine→Skill 9/9 ✓.

**One pre-existing harness race was found and fixed** while running these: the smoke Routine
assertion waited only for `getText().length > 0`, so it could read a half-rendered row and go red at
random (observed once). It now waits for the complete row.

## New findings

- **A migration alone is not enough when a new activation mode reuses an old scan.** The `due()`
  filter was as load-bearing as the columns: without it every event watch would have been picked up
  by the scheduled path and released. The same trap awaits any future activation mode.
- **`emitDataChanged` now does two jobs.** It is still the one write boundary, but it carries an
  optional semantic payload. That is deliberate — one boundary beats ~155 edited sites — and the
  guard is that the payload is optional: a handler that cannot supply real before/after emits
  nothing rather than something guessed.

## Delivery 6 recommendation

**Missions** — the foundation is stable enough to build on: one registry/executor for Skills, one
commitment primitive that activates by schedule **or** event, one evaluation owner, deterministic
project/entity identity, and a proven loop guard. A Mission would subscribe to this same canonical
event stream (`event → Mission evaluator`) rather than a new event architecture — which is why events
came first.

Not **event hardening**: the concrete gaps are documented and bounded (ephemeral by design, no
durable queue), not defects. Not **Atlas activity/inbox**: background activity is still low-volume —
one notification per matching occurrence, deduped per `(commitment, event)` — and the existing chat +
Commitments surfacing is sufficient. If Missions raise the volume, that becomes the next thing, not
this one.

---

# Delivery 6 — Atlas Missions

**Objective:** persistent, OUTCOME-driven responsibilities on the existing commitment, event,
schedule, Skill, policy and execution architecture. A Routine says "do this repeatedly"; a **Mission**
says "keep responsibility for this outcome until it is achieved, impossible, cancelled, or needs my
decision". No second loop, no second event bus, no second executor, no separate assistant identity.

## Mission definition and data model

One Mission type ships: **`rfi_resolution`** — keep monitoring ONE canonical RFI until it is answered
or closed, optionally warning when it starts affecting near-term work. Chosen because every
ingredient already exists: canonical entity identity, RFI semantic events, a status the database
owns, `rfi_impact_review`, and a scheduled fallback.

**Schema v33, additive, same commitment substrate** (`scheduled_intents`): `mission_kind`,
`mission_status`, `mission_objective`, `mission_target_type`, `mission_target_id`,
`mission_deadline_at`, `mission_last_status`, `mission_last_impact`, `mission_monitor_impact`.
Every pre-existing row defaults to `''`/`0` — "not a Mission" — so no Routine or event watch is
reinterpreted. Deliberately NOT one opaque blob: the target, the outcome state and the last observed
condition are each readable columns.

**`mission_status` is separate from `status` on purpose.** `status` stays the existing lifecycle
(`pending`/`paused`/`cancelled`/`expired`) so Pause/Resume/Cancel and every existing filter keep
working untouched; the Mission's OUTCOME lives in `mission_status`
(`active` | `needs_attention` | `completed` | `blocked`). `trigger_kind = 'mission'` keeps Missions
out of the scheduled due-scan the same way `'event'` did.

## Status model and transitions

```text
active ──(target resolved)──────────────────────────► completed   (terminal)
active ──(target rejected/cancelled)────────────────► blocked     (terminal)
active ──(target deleted / project deleted)─────────► blocked     (terminal)
active ──(analysis turns material | deadline nears)─► needs_attention
needs_attention ──(reason clears)───────────────────► active      (silent)
needs_attention ──(target resolved)─────────────────► completed   (terminal)
any ──(user)────────────────────────────────────────► cancelled   (existing lifecycle)
```

Terminal = `completed` | `blocked`. Too few states would be dishonest (`rejected` is not success);
more would be a workflow engine. **A rejected RFI BLOCKS rather than completes** — the objective is
unreachable by waiting, and telling a PM "done" there would be the exact silent failure this codebase
keeps guarding against.

## One evaluator, three activations

`evaluateMission()` in `intentRunner.ts` is the ONLY completion rule. It is reached by:

1. **Semantic event** — the Delivery 5 dispatcher: one event stream, two commitment semantics
   (`matchesDomainEvent` routes a Mission to `evaluateMission`, a Routine to its action cycle).
2. **Fallback sweep** — `runDueMissions()`, called from the autonomous tick beside `runDueIntents()`,
   because an ephemeral event may be missed.
3. **Startup recovery** — the same sweep, so a Mission whose RFI changed while the app was closed is
   evaluated from canonical database state instead of replayed events.

All three share the same claim CAS (`status='pending'`), so an event and the sweep landing together
cannot both apply.

## Success semantics, needs-attention, and notification discipline

Completion is read from **structured register state**: `answered` / `closed`. No model is asked
whether the RFI is done. Impact analysis can move a Mission to `needs_attention`; it can never decide
completion, target identity, or any destructive action.

Notifications fire only on **meaningful transitions** — escalating to `needs_attention`, or reaching a
terminal state. A neutral status edit (draft → under_review) is evaluated and stored but says nothing,
and because the decision uses STRUCTURED previous state (`mission_last_status`/`mission_last_impact`)
rather than a fingerprint of generated text, it does not inherit `alertQuality`'s text-dedup
limitation. A clears-back-to-`active` transition is silent.

## Skill integration and local/cloud behaviour

Impact monitoring calls the existing `rfi_impact_review` through the ONE Skill executor, so it obeys
the established `CLOUD_PREFERRED` routing and never overrides an explicit local-only choice.
**A failure there never fails the Mission**: the analytical substep is isolated, logged truthfully,
and the deterministic monitoring continues — the responsibility the user actually asked for does not
depend on a 4B's judgement (Delivery 4's finding applied).

## Scope, identity, idempotency, loop prevention

Canonical `projectId` + canonical `rfiId` are resolved at creation by `resolveTargetProject` +
`resolveWatchedEntity` and only the ids are persisted; an ambiguous or unknown name is refused. Scope
follows every existing rule (`ambiguous` / `explicit_unresolved` refuse). Activation matching is
`(projectId, canonical targetId)` — a same-reference RFI in another project, or a sibling RFI in the
same project, cannot wake it. Event idempotency reuses Delivery 5's `(commitmentId, eventId)`;
schedule idempotency reuses the claim CAS. Loop prevention reuses the correlation guard. Nothing
writes: Delivery 6 Missions monitor, evaluate, notify and analyse — they inherit approval policy for
any future action rather than proving themselves with powerful writes.

## Commitments UI

A **Missions** group above Watching/Routines/Deferred. A Mission shows its OUTCOME
(`Monitoring` / `Needs your attention` / `Completed` / `Blocked`) rather than the lifecycle word
"Watching", and a terminal Mission lands under Resolved — still one surface, no Missions page.
Cancel works (the existing lifecycle action); objective/target editing is deliberately out of scope.

## Native proof — Part 19

`atlas-e2e.mjs`, **11/11 assertions**: create the Mission through the real `create_mission` tool call
(model proposes the type, the name and the wording); assert canonical project + canonical RFI id +
`Monitoring`; a non-resolving edit leaves it Monitoring and records the structured observed status;
resolving the RFI completes it with **exactly one** "Mission completed" notification; the completed
Mission is terminal in the lifecycle too; a later RFI change never wakes it again; and an
identically-referenced RFI in the **sibling project** neither created a Mission nor received an action.

## Restart recovery

Proven by design and by unit test: the fallback sweep evaluates from current database state, so a
Mission whose target resolved while no event was delivered (including while the app was closed) still
completes on the next sweep. `delivery6Missions.test.ts` covers it directly.

## Non-vacuous evidence

`delivery6Missions.test.ts` (22): deterministic completion on `answered`/`closed`; `rejected` BLOCKS
rather than completes; an open RFI leaves it Monitoring and silent; **terminal Missions are never
evaluated again** (with the same row active proving the guard does the work); a lost claim does not
act; a deleted target blocks with the truth and never retargets a lookalike; a deleted project ends it
silently; matching rejects another project, another RFI, another event/entity type, a terminal state
and a paused state — while the correct row matches; escalation to `needs_attention` notifies once and
does not re-notify while the finding persists; a cleared finding returns it to Monitoring silently; a
**failed analytical substep does not fail the Mission**; the deadline window warns once; and the
fallback sweep completes a Mission whose event never arrived.

**The native E2E caught a real defect the unit tests could not**: `scheduled_intent_update_mission`
initially left the row in `claimed`, so after its FIRST evaluation a Mission was invisible to both
activation paths. Fixed by re-arming to `pending`, with a Rust regression
(`update_mission_rearms_the_row_so_it_can_be_evaluated_again`) that fails against the old SQL.

## Full gates

`tsc` 0 errors · Vitest **1800 passed / 1 skipped** · Cargo **128 passed / 0 failed / 4 ignored** ·
fresh release build · native smoke ✓ · Atlas E2E **18 scenarios** (16a/b/c, 17, 18, 19) ✓ · failure
E2E ✓ · Routine→Skill 9/9 ✓.

## New findings

- **A claim-guarded update must restore the lifecycle, not just the payload.** `reschedule()` already
  set `status='pending'`; the new `update_mission` did not, and that single omission made Missions
  fire exactly once. Only a real desktop run saw it — the unit tests stub the command, which is the
  general lesson: **stub the boundary, and the boundary's own contract goes unproven.**
- **`fireAt` had to become optional for the second armed trigger kind.** The first cut defaulted it
  only for `triggerKind === 'event'`, so a Mission created without one was refused. Two activation
  modes that are both "armed, not scheduled" must share the rule.

## Delivery 7 recommendation

**Atlas Activity / Inbox.** Delivery 6 adds the first background actor that keeps working without the
user present, and the evidence for visibility is now concrete: a Mission can move to
`needs_attention` or reach a terminal state at a moment nobody is looking at the Commitments panel,
and the only surfacing today is a chat message plus a dashboard group. The volume is still low — one
notification per meaningful transition, deduped per `(commitment, event)` — which is exactly why this
is a *recommendation* and not a finding: if Mission volume stays this low, the current surfacing is
sufficient. Not **Mission expansion**: one Mission type proves the architecture, and a second type
should follow real demand rather than completeness. Not **approval/delegation UX**: Missions in
Delivery 6 make no writes, so there is no persistent-permission need to design against yet.

---

# Delivery 7 — Atlas Activity / Inbox

**Objective:** one trustworthy place to see what Atlas has done, what changed, what needs the user,
and what is merely informational — without turning chat history into the system of record.

## Three surfaces, one source of truth

```text
COMMITMENTS  what Atlas is responsible for   scheduled_intents
ACTIVITY     what Atlas did or noticed       atlas_activity  (the ledger)
INBOX        what needs the user             a QUERY: requiresAttention && resolvedAt IS NULL
```

The Inbox is a projection, never a second table, and Activity is not assistant prose — every row is
written from a verified structural outcome.

## Persistence decision

**A new table (`atlas_activity`, schema v34), and the existing logs were inspected first:**

| Existing | Why it is not the Activity ledger |
|---|---|
| `reportingLayer` action log | in-memory, 1000-row cap, loop-scoped, cleared on restart — answers "what did this cycle do" |
| `useAiAuditStore` | "what rows did Atlas create", with per-item undo — creation-only shape |
| `useLogStore` (`appError`) | technical diagnostics, not a user ledger |
| `scheduled_intents.result_summary` | the LAST outcome of ONE commitment; not append-oriented, not a timeline |

None carries an attention lifecycle or durable project scope, so forcing Activity onto one would have
meant a log whose semantics are wrong.

**Append-oriented:** the EVENT is never rewritten. Only user state (`seen_at`, `acknowledged_at`) and
deterministic auto-resolution (`resolved_at`) change afterwards, in their own columns.

## Activity vocabulary (bounded, first cut)

`mission.needs_attention` · `mission.completed` · `mission.blocked` ·
`routine.result_material` · `routine.failed` · `routine.blocked` ·
`watch.triggered` · `watch.failed` · `system.delivery_failed`

The registry (`ATLAS_ACTIVITY_REGISTRY`) is the ONE owner of category, default severity, human label
and — critically — **`requiresAttention`**. Classification is a property of the event type, decided in
code. Nothing ever infers that something needs attention from its wording, and an unknown event type
is **refused**, not silently stored.

## Attention lifecycle, acknowledgement vs resolution

- **acknowledged** = "I have seen this / I am taking responsibility". It changes **no project state**
  — it does not resolve an RFI, complete a Mission or close a task — and the row remains in history.
- **resolved** = the issue provably cleared. Set by **deterministic auto-resolution** restricted to
  the source that raised it (and, optionally, the event type), so it can never clear unrelated
  attention by accident.
- `seen_at` is a third, separate concept: seen-but-still-unresolved is a real and expected state.
  There is deliberately no single `read` boolean.

## Mission integration (first, because its transitions are explicit)

`active → needs_attention` records one row per **escalation occurrence**, keyed on the transition
plus what was observed — so a reevaluation that stays in `needs_attention` records nothing further.
`completed` and `blocked` each record once, and any open attention item for that Mission is
**auto-resolved**. Returning to `active` after the reason clears resolves silently — no
"everything is fine now" noise.

## Routine and watch integration

A Routine that produces a **material** result records one `routine.result_material`; one that could
not execute records `routine.failed`. Occurrence identity is the Routine's own `fireAt` — the same
logical occurrence the runner is evaluating — so a retried cycle cannot double-record. **The parent
execution owns the user-facing record**: a Routine→Skill finding is ONE row, never one per Skill
step. A cycle with no finding records nothing.

## Noise suppression (the property that decides whether this is useful)

NOTHING is recorded for: a Mission reevaluation with no state change, a Routine cycle with no material
result, an unmatched semantic event, any generic `DATA_CHANGED`, a Skill's internal start/success
under a parent that already records the outcome, or an ordinary chat answer. Covered by tests.

## Delivery-failure behaviour

Activity outlives delivery. The row is written from the outcome, before and independently of any
channel; `delivery_state` records `delivered` / `delivery_failed` if the architecture supports it
cleanly. A failed Telegram push therefore leaves the user something durable to come back to — which is
the beginning of the fix for the pre-existing "material result reached nobody but execution counted as
fired" problem. The messenger was NOT redesigned in this delivery.

## Project and entity safety

Every row stores the canonical `projectId` and — where applicable — the canonical `entityType` /
`entityId` of the execution that produced it. Filtering is by canonical id, never by text. A deleted
project's history stays truthful. Retention is deliberately NOT implemented: volume is low because
only meaningful transitions are recorded.

## Idempotency

`dedupeKey = eventType|sourceId|occurrenceId`, enforced by a **UNIQUE index in the database**, so a
duplicate event, a retried occurrence, a doubled transition or a UI refresh collapses onto one row.
Never a fingerprint of generated text — a test inserts the same key with completely different wording
and asserts one row survives.

## UI

One **Atlas** surface inside the existing Autonomous Agent panel: **Needs your attention** (the
projection) above **Recent activity** (bounded to 10). Each attention row shows its structured type,
project scope and a **Mark reviewed** action; acknowledgement leaves the row in history. Refresh rides
the existing `DATA_CHANGED_EVENT`, so a write lands in the UI without polling. Commitments stays a
separate section: *what Atlas owns* vs *what Atlas did* vs *what needs me*.

## Native proof — Part 20

`atlas-e2e.mjs`, **17/17 assertions**, real SQLite/IPC/UI: create a Mission through the real tool path
with a deadline inside the warning window (so the escalation is **deterministic and model-free**);
a real RFI status change wakes it → **exactly one** attention row, correctly typed, correctly scoped,
carrying the canonical RFI id; a reevaluation records **no** second row; the item renders under "Needs
your attention"; acknowledging it changes **no** project state and does **not** resolve it; resolving
the RFI completes the Mission → the attention item **auto-resolves**, the Inbox empties, and BOTH
transitions remain in history; and a sibling project's Activity is entirely separate.

## Non-vacuous evidence

`delivery7Activity.test.ts` (15): recording from verified outcomes (needs_attention, completed with
auto-resolution, blocked); noise suppression in four distinct cases plus a terminal Mission and an
unknown event type; the registry (not the wording) deciding attention; idempotency across a repeated
transition, the same key with different wording, a different occurrence, and another project;
acknowledgement changing no project state and not resolving; and auto-resolution touching only
attention items of the named source.

## Full gates

`tsc` 0 errors · Vitest **1815 passed / 1 skipped** · Cargo **128 passed / 0 failed / 4 ignored** ·
fresh release build · native smoke ✓ · Atlas E2E **19 scenarios** (16a/b/c, 17, 18, 19, 20) ✓ ·
failure E2E ✓ · Routine→Skill **9/9** ✓.

## New findings

- **A fire-and-forget writer must not be able to throw.** The first cut accessed `ipc.atlasActivity`
  outside its own try/catch, so on any surface where that IPC was unavailable it threw *synchronously*
  into the Mission cycle and broke the evaluation. A recording side-effect that can fail the thing it
  is recording is worse than no record at all; it is now wrapped so it degrades to a log line.
- **An optimistic UI assertion can pass for the wrong reason.** The first Part 20 relied on the
  Mission's IMPACT escalation, which needed a scripted model reply; it produced one attention row on
  one run and none on the next. Driving the same escalation through the deterministic deadline path
  made the gate real — the harness should not depend on a model reply when a structural path exists.

## Delivery 8 recommendation

**Mission expansion** — specifically, a SECOND Mission type, chosen by demand rather than by
completeness. The evidence for this ordering: Delivery 7 makes a Mission's progress and its
escalations visible and auditable for the first time, and the remaining risk in the Mission layer is
that one Mission type only exercises one shape of "outcome". A second type (a deliverable-issuance
Mission is the obvious candidate once someone asks for it) would test whether the substrate
generalises — which is exactly what a single type cannot prove. Not **Approval/Delegation UX**:
Mission v1 makes no writes, so there is still no persistent-permission problem to design against, and
inventing one would be building for a requirement nobody has expressed. Not **operational
overview/dashboarding**: Activity volume is deliberately low (only meaningful transitions), so more
surfaces would be a solution in search of a problem.

---

# Delivery 8 — Second Mission type (deliverable issuance)

**Objective:** prove the Mission abstraction generalises, without a second Mission engine, a second
event dispatcher, a second persistence model or copied type-specific orchestration.

## Why this type
`deliverable_issuance` — keep responsibility for one canonical deliverable until it reaches the state
the app owns, while its deadline is tracked and intervention is surfaced only when warranted. It is
the natural second type because every ingredient already exists: a canonical entity id, a structured
status vocabulary, a real due-date field, and a Delivery 5 semantic event. It also makes the
deliberate CONTRAST to `rfi_resolution`: fully deterministic, **zero model calls**.

## Deliverable domain vocabulary (inspected, never guessed)
From `src/shared/types` and `registerStatus.ts`: statuses are
`planned · in_progress · internal_review · external_review · revision_required · approved · delivered ·
cancelled`; the canonical terminal set is `DELIVERABLE_TERMINAL_STATUSES = {delivered, approved,
cancelled}`; the canonical predicates are `isOpenDeliverable` / `isOverdueDeliverable`; the deadline
field is **`plannedDue`**; identity is `code` + `title`.

- **Success:** `delivered`, `approved`.
- **Impossible:** `cancelled` (waiting can no longer achieve the objective → `blocked`, never
  "completed").
- A test asserts **success ∪ impossible === terminal**, exhaustively and disjointly, so a newly added
  terminal status fails the suite until it is classified.

## Mission architecture changes
`missions.ts` became a small code-owned **type registry** with two entries. Each entry owns ONLY:
`kind`, `label`, `targetType`, `activationEvents`, `supportsImpactMonitoring`, an optional
`impactReview` declaration, and `evaluateTarget(target, intent, now) → { outcome, observedStatus,
reason?, derivedDeadlineAt? }`.

The SHARED engine (`evaluateMission`) still owns every responsibility that must not drift: claim /
idempotency, project + target existence, deadline resolution, the transition decision, Activity,
notification, persistence and the fallback sweep. **A type evaluator cannot write Mission state,
record Activity, notify or claim** — it reports domain truth and nothing else. That is what stops a
third type from becoming a second implementation.

## Data model — v33 required NO change
The second type fits the Delivery 6 schema exactly: `mission_kind`, `mission_target_type`,
`mission_target_id`, `mission_deadline_at`, `mission_last_status/last_impact`. **No migration, no new
columns, no Rust change at all.** That is itself part of the architectural result: the generic Mission
state was general enough, and the fact that a second target type needed nothing new is evidence rather
than an assumption.

## Shared evaluator vs type-specific evaluator
```text
evaluateMission()
  ├─ shared: claim / project exists / target exists (registry-driven lookup)
  ├─ type:  entry.evaluateTarget(target, intent, now)      <- the ONLY type-specific code
  ├─ shared: deterministic outcome → completed | blocked
  ├─ shared: optional analytical substep DECLARED by the type, RUN by the engine
  ├─ shared: deadline (explicit, else the type's derived value) → needs_attention
  ├─ shared: transition + Activity + delivery + fallback rescheduling
  └─ shared: persistence
```

## Completion, blocked and deadline semantics
Completion is read from the register: `delivered` | `approved`. `cancelled` → `blocked` with the truth
stated. The deadline is the Mission's explicit value if it has one, otherwise the type's derived
`plannedDue`, otherwise none. A deadline inside the 3-day window → `needs_attention`; a deadline
**already passed** → `needs_attention` too, with a distinct reason — lateness does not make issuance
impossible, so it is deliberately NOT `blocked`.

## Event activation, matching and fallback
Activation is `deliverable.status_changed` — the existing Delivery 5 event, chosen because the
fallback sweep already catches a `plannedDue` change. **No new event type was added**: a
`deliverable.due_date_changed` event would be vocabulary growth without a proven need, and the
limitation is recorded rather than papered over. Matching is `projectId` + canonical `deliverableId` +
a supported type, with the activation set owned by the registry (so the RFI type's events cannot wake
a deliverable Mission). The existing `runDueMissions()` sweep provides restart/missed-event recovery,
evaluating current database state — proven by test and by the native scenario.

## Activity / Inbox integration
Unchanged vocabulary and pipeline: `mission.needs_attention`, `mission.completed`, `mission.blocked`.
Completion auto-resolves any open attention item; the Inbox is the same projection; the Commitments
Missions group renders either type from the same registry label.

## Project and entity safety
The target lookup is scoped to the Mission's own project and matched on the canonical id, so a
sibling project's identically-coded deliverable cannot wake it — proven natively.

## Native E2E — Part 21
**17/17**, real SQLite/IPC/UI, **no model involved in the Mission's correctness**: create the Mission
through the real `create_mission` tool path (the tool proposes, the app resolves the canonical
deliverable id); a real deliverable status change wakes it; the derived `plannedDue` inside the window
produces exactly ONE attention item reading *"AF-102 — Burðarþolshönnun is approaching its deadline"*;
a real status change to the success state completes it; the attention item auto-resolves; the Inbox
empties; the Mission is terminal and never woken again; and a sibling project's identically-coded
deliverable produces no Mission and no Activity.

## Non-vacuous architectural evidence
`delivery8MissionTypes.test.ts` (24): the registry holds two unique types, each with a target type,
activation events and an evaluator, and a type claiming impact monitoring must declare the substep;
the deliverable vocabulary is exhaustively classified; `evaluateTarget` reports completed/blocked/
active correctly and derives `plannedDue`; the SECOND type runs through the SHARED evaluator for
completion, blocking, deadline escalation, past-deadline, explicit-deadline override, deleted target,
terminal guard, lost claim and fallback recovery; matching refuses another deliverable, another
project, another event type, another entity type, the RFI activation set and a terminal state; and the
deliverable type makes **zero** model calls.

## Full gates
`tsc` 0 errors · Vitest **1839 passed / 1 skipped** · **no Rust change** (v33 sufficed, so no cargo
run and no bindings regeneration) · fresh release build · smoke ✓ · Atlas E2E **20 scenarios**
(16a/b/c, 17, 18, 19, 20, 21) ✓ · failure E2E ✓ · Routine→Skill **9/9** ✓.

## New findings
- **A mock more permissive than its command certifies bugs.** The Deliverable Mission blocked
  immediately on a target it could never find, because `fetchMissionTargets` called
  `deliverable_list` with no `projectId` — a REQUIRED Rust argument. The unit mock ignored arguments
  and returned every deliverable, so it passed; only the native Part 21 failed. The mock now mirrors
  the command (throwing without `projectId`), which is the difference between a fixture that tests
  the code and one that tests the fixture.
- **A deliverable has TWO identifying strings, exactly like a register row.** `resolveWatchedEntity`
  labelled deliverables by title alone, so the reference a PM actually types (`AF-102`) resolved to
  nothing. It now composes `code — title` the way `registerLabel` does for RFIs. Also caught by Part
  21, not by any unit test.
- **Schema v33 was general enough for a second target type** — recorded as a result, because "no
  migration was needed" is the evidence that the abstraction holds.

## Delivery 9 recommendation
**Approval-gated Mission actions**, and specifically *not* a third Mission type yet. The evidence:
Delivery 8 proved the Mission substrate generalises across two genuinely different types (one with
optional cloud-preferred analysis, one fully deterministic) with **no schema change and no new engine**
— so the remaining unproven capability is not "another target type" but "a Mission that DOES something".
Every Mission so far monitors and notifies; the obvious next real product need is a responsibility
whose fulfilment requires a controlled write (marking a deliverable issued, filing a register row),
and that must land on the existing approval policy + `toolExecutor` + `wasApplied` path rather than a
Mission-specific bypass. Not a third Mission type: no second outcome-driven use case has been
requested, and inventing one would prove nothing new. Not an operational overview/dashboard: Activity
volume remains deliberately low. Not Mission creation UX: conversational creation demonstrably works
(both types were created through the real tool path in the native suites).

---

# Delivery 9 — Approval-gated Mission actions (PARTIALLY VERIFIED — see the open blocker)

**Objective:** let a Mission propose a bounded internal action that helps its objective forward,
while authorization, execution and truth stay entirely in the existing deterministic layers.

> **Status: COMPLETE.** The native approval→execution→real-write path is proven (Part 22, 17/17).
> The blocker that made this delivery incomplete is fixed and its root cause recorded below.

## Proposal is not execution

A Mission never acts. It produces a **proposal**, and the application decides:

```text
Mission evaluation → structured proposal → USER APPROVES THE EXACT ACTION
  → revalidate scope + preconditions → toolExecutor → wasApplied() → applied
```

`proposeMissionAction()` persists a `pending` row and writes NOTHING else — proven by assertion
(`NO task was created by the proposal alone`) in both the unit suite and the native scenario.

## First action capability: `create_follow_up_task`

Chosen because it is internal, explicit, attributable to Atlas, reversible, useful, independently
verifiable, and — crucially — it does not pretend an external outcome already happened. **No status
mutation is offered**: marking a deliverable `delivered` or an RFI `closed` asserts a fact about the
project, and Atlas's wish for the Mission to succeed is not evidence that the fact became true.

Capability is code-owned: a Mission type DECLARES a semantic capability
(`suggestedActions: ['create_follow_up_task']`) and `MISSION_ACTION_CAPABILITIES` is the only place
that maps it to a canonical tool (`create_task`). A model never chooses the tool, and the task fields
are deterministic — title `Follow up <code> — <title>`, due the day BEFORE the deadline (else
tomorrow), priority `high`. **Zero model calls.**

## Existing approval infrastructure found

`useAutonomousAgentStore.pendingApprovals` is an **in-memory Zustand array** of
`AgentApprovalRequest`, which exists to pause an interactive cycle the user is watching. It cannot
carry a proposal raised while they are away, and faking persistence through chat history would lose
the frozen arguments that make approval binding. So the interactive path is left **untouched** and a
durable store was added.

## Persistence decision: schema v35, `atlas_action_proposals`

Additive; v33/v34 untouched; a real failure does not stamp the version. Explicit columns for identity
and lifecycle, JSON only for the exact `tool_args`. A **UNIQUE `dedupe_key`** —
`actionType|commitmentId|occurrence` — is what actually prevents a repeated evaluation from raising
the same proposal; UI disabling is not relied on.

## Exact approval binding

The `toolArgs` are frozen at proposal time and executed **verbatim**. Nothing re-asks a model what it
meant, so approval cannot drift: a user who approved a task in Project A cannot later have Project B
written. Scope comes from `proposal.projectId`, never from whichever page is open.

## Revalidation, staleness and expiry

Before executing, the actual proposal is re-fetched and revalidated: project exists, Mission exists,
Mission is live and still `needs_attention` and non-terminal, target exists, and the type's OWN
evaluator says the target has not already reached its outcome. A stale approval **expires** instead of
applying — proven for "Mission completed before approval" and "target deleted". Expiry is
state-based, never a timer: leaving `needs_attention`, completing, blocking, or the project/target
disappearing expires every still-actionable proposal for that Mission.

## Exactly-once and truth

`claim()` (`pending → approved`) is the CAS gate, so a double-click, a reload or a retried callback
executes once — proven by a concurrent-approval test and by a native retry check. Application is only
recorded after **`wasApplied()`** proves the write landed; a success-shaped message is not proof, and
a `wasApplied` false marks the proposal `failed` and records truthful `mission.action_failed` Activity.

## Mission completion remains domain-driven

Applying the action does NOT complete the Mission — asserted natively ("the Mission is STILL
needs_attention — an action is not an outcome") and again when the deliverable is actually issued.

## Activity / Inbox

The existing `mission.needs_attention` item exposes its pending proposal (matched on the Mission), with
**Approve** and **Decline** as separate controls from **Mark reviewed** — acknowledgement and
authorization are deliberately different actions. Two event types were added:
`mission.action_applied` (informational) and `mission.action_failed` (needs the user).

## Native E2E — Part 22 (PASSING up to the execution step)

`atlas-e2e.mjs` **Part 22** proves, on the real desktop: the Mission is created; exactly ONE pending
proposal is raised; it is the bounded capability mapped to the canonical tool; bound to the canonical
project and to the Mission that raised it; the frozen action names the target; **NO task was created by
the proposal alone**; a retried approval creates no second task; and the Mission completes only from
the DELIVERABLE status. The approve-button step reaches execution and **fails** — see below.

## Root cause and fix (the blocker, resolved)

**Root cause.** `parseNaturalLanguageDate(dateStr: string)` in `toolExecutor.ts` opened with
`dateStr.includes('T')` on a parameter typed as a string. `create_task` calls it on `taskData.dueDate`
(the minified receiver is what surfaced as `t.includes`), and the Mission proposal freezes `dueDate` as
**epoch milliseconds** — which is exactly the shape the Task column stores, and therefore a legitimate
value. A number receiver has no `.includes`, so the function threw, `execute()`'s generic wrapper
reported `Failed to create task: t.includes is not a function`, and the whole create aborted.

**Why a populated database appeared to matter.** It didn't. The first reproduction attempt used a
non-UUID project id, which the resolver correctly treated as a *name* and refused, masking the real
failure; once a UUID was supplied the defect reproduced against an **empty** project. The lesson is the
brief's own: capture the exact input and prove the decision tree rather than inferring from the
symptom.

**Mission proposal involvement.** The proposal's arguments were VALID — a numeric `dueDate` is what the
database wants. The proposal did not contribute to the defect; it *exposed* a latent intolerance in a
shared date helper that the interactive path never hit because the model supplies natural-language
strings.

**Fix, at the authoritative boundary (not a coercion).** `parseNaturalLanguageDate` now accepts
`string | number | null | undefined`:

- a finite positive number is ALREADY a resolved date → returned unchanged, no parsing;
- a non-empty string → parsed exactly as before;
- anything else (object, array, boolean, zero, NaN) → treated as "no date".

Deliberately NOT `String(value)`: that would store `[object Object]` as a due date, hiding corrupt data
rather than rejecting it — the class of silent corruption this codebase keeps writing guards against.
`create_task` and `update_task` both benefit, and any future programmatic caller that already holds an
epoch no longer has to stringify it first.

## Real executor regression

`createTaskRepro.test.ts` runs the REAL `toolExecutor.execute('create_task')` — real target resolution,
real argument normalization, real duplicate-detection scan — against controlled project data, with the
exact frozen proposal args, across five cases: empty project, one existing task, several plain-title
tasks, rows whose `title` is `null`/absent, and legacy edge-shaped rows (array title, numeric status,
string/object `tags`). **All five failed before the fix** with `dateStr.includes is not a function` and
**all five pass after it**, so the test is a genuine non-vacuous regression rather than a stricter mock.
The Mission proposal tests still mock the executor (they verify authority, not the tool), which is
exactly why they could not catch this and why this boundary test was needed.

## Part 22 result (17/17)

On the real desktop: the Mission is created; **exactly ONE** pending proposal; correct capability, tool,
canonical project and Mission binding; the frozen action names the target; **NO task was created by the
proposal alone**; the user approves through the real UI; **the real `toolExecutor` executes**; the
proposal becomes `applied` with an empty `failureReason`; **exactly ONE task row exists** in the
canonical project with the deterministic frozen title and `high` priority; the Mission remains
`needs_attention` (an action is not an outcome); a retried approval creates no second task; the
applied action is recorded in Activity; and the Mission completes only when the DELIVERABLE reaches
`delivered`.

<!-- superseded by the fix above; kept so the sequence of evidence is visible
## Open blocker (was NOT fixed in the first pass)

**The approved action fails when executed through `toolExecutor`:**

```
proposal.status = "failed"
proposal.failureReason = "Failed to create task: t.includes is not a function"
```

The error is raised inside `create_task` while the proposal's frozen action runs, so **no task is
created** and the proposal correctly records a failure (the authority path behaves correctly: it did
not report success, it did not create a duplicate, and the Mission kept monitoring).

What is known and what is not:

- It is NOT a defect in the proposal/approval/execution machinery: the proposal was raised, bound,
  approved exactly once, and reported the failure truthfully.
- A defensive guard was added to `create_task`'s fuzzy duplicate-title check
  (`normalizeTitle` may not return a string), and it did **not** change the symptom — so either there
  is a second call site or the failing `.includes` is elsewhere. The runtime name is
  `t.includes`, and the source contains no literal `t.includes(`; the production bundle is minified,
  so the receiver is a mangled local. The next step is to reproduce the same create against a
  populated database with source maps, or to bisect the create path against a project that has
  existing tasks — the failing run's database has ~20 scenarios' worth of tasks in it, and an empty
  project was never tried.

**Do not treat Delivery 9 as complete.** The authority architecture is sound and unit-proven; the
native end-to-end write is not.
-->

## Full gates

`tsc` 0 errors · Vitest **1862 passed / 1 skipped** · Cargo **128 passed / 0 failed / 4 ignored** ·
fresh release build · smoke ✓ · failure E2E ✓ · Routine→Skill 9/9 ✓ · Atlas E2E **all 21 scenarios
pass**, including Part 22 (Mission action: propose → approve → real write → applied), Part 21 (second
Mission type), Part 20 (Activity/Inbox) and Part 19 (RFI Mission).

## New findings

- **A minified stack loses the variable that names the bug.** `t.includes is not a function` is
  unusable as a diagnosis in a Vite production bundle, and paid for a build cycle. A production
  error path should carry a source-labelled message (the codebase already does this in places, e.g.
  `[ToolExecutor] …`); this one did not.
- **The proposal path is a genuinely good integration test for the tools it reaches.** It exercised
  `create_task` through the ONE executor with a large existing database, which no unit test does —
  which is exactly why the defect surfaced here and not in the suite.

---

# Atlas Agentic Foundation v1 — Closure

**The architecture phase ended after Delivery 9.** No Delivery 10. The next branch is
`feature/atlas-pm-workflows`, and the development question changes from *"what abstraction should Atlas
gain next?"* to *"what real project-management work can Atlas reliably take off the PM's plate?"*

## What was true at closure

- **Layers:** trusted four-state project scope; one tool executor; Atlas Commitments; deferred intents;
  Routines; semantic Watches; Skills (deterministic + bounded inference); semantic domain events;
  Missions (two types) on one substrate with one evaluator; durable Activity + an Inbox projection;
  durable action proposals with approval-gated execution.
- **One of each:** one Skill registry, one Skill executor, one commitment substrate, one evaluation
  owner, one event stream, one Activity pipeline, one execution path. No second engine anywhere.
- **Evidence:** 1,871 unit tests, 128 Rust tests, **22 native desktop scenarios** (including the
  wrong-page approval-authority and stale-proposal proofs), a real-data restore drill on a copy of the
  39 MB live database (66 tables, 5,421 rows, clean round trip, v31–v35 applied on an older schema).

## Final model-mode contract

**LOCAL** (`qwen3.5:4b` via app-managed llama-server, `--jinja --reasoning off --reasoning-budget 512`,
`--threads 8`) — chat and reasoning; **every deterministic Skill instantly**; all register and task
**write** tools; `run_skill` is **deliberately NOT advertised** (measured 0/16 conversational
selection). Bounded single-shot extraction is available. Known limitations: first token ~100–140 s
against a ~90–150 s watchdog, and weak professional judgment (`watch` class 0/9), so analysis is
cloud-preferred rather than local-first.

**CLOUD** (OpenRouter or direct Gemini; `cloudProvider` union) — conversational tool choice including
`run_skill`; `rfi_impact_review` and the long-tail tools (web search, reports, correspondence,
cost-estimate reads, reminders, entity links). Cloud-to-cloud fallback before local. **Not certified in
this environment** (no credentials available; only unexercised paths are claimed as untested).

**HYBRID** — a **router, not a third personality**. Interactive turns route on the SHAPE of the work
(multi-step, documents, analysis, length, register spread; any one strong signal escalates) and are
**latency-aware**: when the measured local first-token exceeds the interactive budget and cloud is
configured, the turn goes to cloud whatever its shape. An explicit local-only choice always wins —
slowness is not consent to spend the user's credit. Skills route independently through
`aiRouting.cloudAvailable()` (cloud-preferred). The **autonomous loop** chooses its own engine
(`autonomousAgentEngine`) and is where the local 4B genuinely belongs: latency costs nothing there.

## Deliberate rejections (recorded so they are not re-litigated)

- **Workers / local worker decomposition** — rejected on measured evidence
  (`ATLAS_LOCAL_WORKER_BENCHMARK.md`): decomposition produced *more* malformed output, *worse*
  consistency and ~2.2× the cost for no accuracy gain. No pool, queue, identity, memory or orchestration
  was built, and no speculative hook remains.
- **Local conversational Skill selection** — deliberately disabled. `run_skill` is not advertised
  locally because 0/16 measured requests selected it; advertising it would be a capability Atlas cannot
  deliver. Cloud keeps conversational selection; local keeps two deterministic entrances (Atlas Reviews
  and Routines).
- **A third Mission type, persistent blanket delegation, bulk approval, a Mission DSL** — none built.
- **A durable event queue** — semantic events stay ephemeral; the Routine/Mission fallback sweep is the
  recovery mechanism.

## Authority, at closure

A Mission may monitor, evaluate, enter `needs_attention`, raise **one durable proposal per attention
occurrence**, await approval, and execute **`create_follow_up_task` → `create_task`** — that is its
**entire** write capability. There is no persistent authorization, no Mission-specific approval bypass,
no direct IPC/SQLite write, and no status mutation of its own target. Approval binds the frozen
arguments and executes them verbatim through the one `toolExecutor`, and `wasApplied()` is the only
proof of application.

## The durable operational record

**Activity is the record**, not chat history: Mission transitions, Routine material results and
failures, applied/failed approved actions, and **watch occurrences** — written from the outcome, before
and independently of any channel, so a failed external push leaves something to return to. Delivery is
reported honestly: a failed push is never counted as a delivered message.

## Where work goes next

Real PM workflows, on these primitives, in this order of evidence: **deliverable issuance control**
(proven end to end, zero model calls), then **RFI resolution control** (needs the cloud-preferred
judgement path exercised in practice), then **weekly register hygiene** (deterministic digest).

---

# Atlas Agentic Foundation v1 — COMPLETE

**Closed:** 2026-09-21 · **Application version:** `3.58.5` · **Baseline tag:**
`atlas-agentic-foundation-v1-2026-09-21`

This section is the terminal record of the architecture programme. Everything above it is history;
everything below it is a statement of what was certified, by what evidence, and what was deliberately
rejected. A one-page summary for a new engineer is
[`ATLAS_FOUNDATION_V1.md`](ATLAS_FOUNDATION_V1.md).

## Deliveries

**Deliveries 1–9 are complete.** The phased sequence in §16 was executed to its end; the
readiness-audit remediations it was built on are closed and proven. The **final
behaviour-hardening / certification pass** — turn authority, Skill routing, Hybrid bootstrap and
provider token/cost accounting — is complete.

**Architecture development is closed.** No layer is planned, sketched or half-built.

> **No Delivery 10 is planned.**

## Certification

| Surface | Verdict | Notes |
|---|---|---|
| **Local** | **CERTIFIED WITH DOCUMENTED LIMITATIONS** | `qwen3.5:4b` on llama.cpp, fully offline. Slow CPU interactive inference (~100–140 s first token); `run_skill` deliberately not advertised (0/16 measured selection); professional analytical judgement limited. Every deterministic app layer stays authoritative, so the failure mode is *nothing*, not silent corruption. |
| **Cloud** | **CERTIFIED** | Zero provider failures across the certification runs; correct grounding, correct tool use (create, update-by-reference, `list_events`), Skills 10/10 and 10/10, zero unsolicited writes on review turns. |
| **Hybrid** | **CERTIFIED** | Cold start 1,139 ms (was ~128 s); cloud-worthy work reaches Flash-Lite; deterministic/local paths and explicit Local mode unchanged. |

## Final cloud contract

```text
Cloud model:
    Gemini 3.1 Flash-Lite

Primary provider:
    OpenRouter            google/gemini-3.1-flash-lite

Fallback:
    Gemini Direct         gemini-3.1-flash-lite
```

One selected cloud model, no intelligence-tier split. `Gemini 3.8 Flash` was evaluated and **not
selected** — same pass profile, 2.5–5× slower on action turns, ~2.9× the cost, plus an availability
failure Flash-Lite did not produce. Model selection is **not** to be reopened.

## What the final pass fixed

- **Active-project grounding.** The cloud live-context builder took no active-project argument at all,
  so "the project I am looking at" had no referent and Atlas named a sibling project. The assembled
  context now states the ACTIVE project by name and id, both builders tag the row, and the snapshot
  cache is keyed on it.
- **Ambiguous explicit project → write veto.** The real mechanism was *not* a model ignoring an
  instruction: `checkDirectCRUD`'s regex fast path matched the request, captured the whole remainder
  of the sentence as a task title, and wrote it to the active project in under 100 ms with **no model
  involved**. Fixed at both layers — the capture can no longer swallow a trailing clause, and
  `toolExecutor` refuses any project-scoped write when the turn's `ProjectScopeState` is `ambiguous`
  or `explicit_unresolved`. The deterministic paths now carry the **same** scope and permission the
  LLM path does.
- **Review-turn mutation policy.** A turn that names a review cannot perform project-scoped writes;
  the policy is derived from the user's own message, enforced below the model, and the write tools are
  not offered. An explicit write request always wins. (The first, inverted design — "no write verb
  means no writes" — was caught by the native E2E refusing legitimate Icelandic status reports such
  as `RFI-ASH er enn í vinnslu`, and corrected.)
- **Skill routing reliability.** `routingHints` are declared on each Skill definition and rendered
  into the prompt **from the registry**, so guidance cannot drift from the executor. Measured after:
  `deadline_review` 10/10, `rfi_impact_review` 10/10, zero unsolicited writes.
- **Hybrid cold-start behaviour.** Absence of latency evidence is not evidence that local is fast.
  Interactive Hybrid turns use cloud until the local model has actually been measured.
- **Provider token/cost accounting.** Three independent defects: no Gemini 3.x pricing existed at all
  (so every turn was priced at a stale 2024 fallback row — 3.3× low on input, 5× low on output);
  streamed turns estimated tokens from output length alone; and no input/output split was stored.
  Fixed with separate input/output rates, provider-reported usage, and the pre-existing `token_count`
  column. Measured cost now prices at exactly **1.000×** the Flash-Lite rate card.
- **Provider fallback and exactly-once.** Proven with a controlled provider-level failure seam:
  primary fails, fallback answers, **one** logical turn produces **one** tool execution and **one**
  database write. A mid-stream failure is never blindly retried.

## Deliberately rejected

Recorded so they are not re-proposed as gaps:

- **A local worker pool / decomposition.** Benchmark rejected it
  ([`ATLAS_LOCAL_WORKER_BENCHMARK.md`](ATLAS_LOCAL_WORKER_BENCHMARK.md)): it redistributed failures
  rather than reducing them, and roughly doubled cost. No worker framework was built.
- **Local conversational Skill selection.** `run_skill` stays unadvertised locally; the
  deterministic **Atlas Reviews** surface reaches the same executor with no model call.
- **A third Mission type, persistent blanket delegation, bulk approval, a Mission DSL.**
- **A durable event queue.** Semantic events are intentionally ephemeral; the Routine/Mission
  fallback sweep is the recovery mechanism.
- **A second executor or a second assistant.** There is exactly one of each, and the Telegram/API
  path routes into the same renderer executor rather than reimplementing its guards.
- **Intelligence tiers.** One cloud model, chosen once.

## Where future work goes

**Future work is PM workflow / product development** — new registers, new Skills, new Mission types,
new UI — not architecture. It belongs on `feature/atlas-pm-workflows`, and every addition must respect
the invariants in [`ATLAS_FOUNDATION_V1.md`](ATLAS_FOUNDATION_V1.md) §8 and [`CLAUDE.md`](CLAUDE.md).









