# Post-Ready Backlog — Atlas Agentic Foundation v1

Refreshed at closure: app version **`3.58.5`**, tag **`atlas-agentic-foundation-v1-2026-09-21`**,
branch `feature/atlas-evolution` (complete/frozen). The previous version predated Routines, semantic
events, Missions, Activity and action proposals, and described a system that no longer exists. This
file is the **only** backlog for Atlas work — the architecture roadmap
([`ATLAS_EVOLUTION_PLAN.md`](ATLAS_EVOLUTION_PLAN.md)) is closed history, and no Delivery 10 is planned.

Everything below is **P2/P3 and non-blocking**. There is no open Foundation work.

Legend: **FIXED** · **DEFER** (real, not urgent) · **HISTORICAL** (kept for context) ·
**NOT APPLICABLE**.

---

## Authority, scope and data integrity

| Item | Severity | State | Note |
|---|---|---|---|
| Activity vocabulary with no emitter (`watch.failed`, `routine.blocked`, `system.delivery_failed`) | P3 | **FIXED** | Removed from the registry — the product does not produce them. `watch.triggered` was wired instead. |
| A notify-only watch firing with a failed external push left **no durable trace** | P2 | **FIXED** | `watch.triggered` is now recorded from the outcome, keyed on the event id (one row per occurrence, survives a failed push). |
| `telegram_failed` counted as a delivered message | P2 | **FIXED** | `deliveredMessage` is withheld on a failed push; the Mission completion path only counts `status === 'sent'`. |
| `parseNaturalLanguageDate` threw on an epoch `dueDate` (`t.includes is not a function`) | P1 | **FIXED** | Boundary now accepts `string \| number \| null \| undefined`; a finite positive number is already resolved. Regression: `createTaskRepro.test.ts` (5 data cases, all failed pre-fix). |
| Wrong-page approval redirecting scope | — | **FIXED (proven)** | Native Part 23: approving while another project is open writes to the proposal's project; the open page receives nothing. |
| Stale proposal applying | — | **FIXED (proven)** | Native Part 23: a proposal whose Mission stopped needing it expires and creates no task. |
| Real-data restore after Activity + proposals | P2 | **FIXED** | Drill on a copy of the live 39 MB DB: 66 tables, 5,421 rows, round trip clean; `migrate-then-restore` applied v31–v35. |

## Known debt (verified at HEAD)

| Item | Severity | State | Consequence / disposition |
|---|---|---|---|
| `entityLink.list` called once per unresolved RFI in `rfiImpactReview` | P3 | **DEFER** | ≤15 sequential IPC reads before one bounded model call. Bounded by `MAX_RFIS`; only matters if the cap rises. |
| `deadlineReview` output has no cap or `truncated` flag | P3 | **DEFER** | A very large project renders a long message. No correctness impact (deterministic, no model). |
| Bounded-model routing duplicated between `rfiImpactReview` and `routedChat` | P3 | **DEFER** | Two copies of "cloud if configured, else local"; the skill's copy is comment-justified (it must not run `claimCheck` over JSON). Drift risk only. |
| Turn-correlation cleanup: `SkillExecutionContext.turnId` is write-only | P3 | **DEFER** | `executor.ts` logs `source`/`commitmentId`, never `turnId`. Harmless dead context; remove or wire it, but do not grow a tracing framework for it. |
| `reviewSummary` / `dueAt` have no production reader | P3 | **DEFER** | Skill output surface nothing consumes. Re-verify by name before removing. |
| Semantic events are **ephemeral** | — | **BY DESIGN** | An event while the app is closed does not fire later; the Routine/Mission fallback sweep recovers from current DB state. Documented, not a defect. |
| `AUTONOMOUS_TOOL_WHITELIST` is a second tool list beside the generated catalogue | — | **BY DESIGN** | The loop's catalogue is deliberately separate; a cloud-only chat tool is callable by a local autonomous cycle. Documented to stop it looking like drift. |
| Interactive `pendingApprovals` is in-memory while Mission proposals are durable | — | **BY DESIGN** | The interactive path pauses a cycle the user is watching; Mission proposals must survive absence (schema v35). Two surfaces, one approval policy. |
| Local 4B professional judgment is weak (`watch` class 0/9; material misses 4–5 of 18) | — | **BY DESIGN / CLOUD-PREFERRED** | Analysis is cloud-preferred; the local model keeps deterministic work and bounded single-shot extraction. |
| Local interactive first token ~100–140 s vs a ~90–150 s watchdog budget | — | **DEFER (product)** | Most local interactive turns abort at the watchdog. Hybrid routes to cloud when configured; local-only users get the documented behaviour. |
| An **implicitly phrased review** does not always choose a deterministic Skill | P3 | **DEFER (product polish)** | Measured in Cloud certification: the analysis is still delivered and **no wrong write occurs** — the model answered inline instead of calling `run_skill`. **SAFE · NON-BLOCKING.** Not Foundation work; do not reopen the architecture over it. |
| **Over-caution on the turn immediately after an ambiguity refusal** | P3 | **DEFER (product polish)** | Observed once on `3.58.3`: one turn after the ambiguity veto, a plain `Create a task titled …` was refused with "you haven't specified which project". **Zero mutation**, and the active-project default is proven intact in isolation and when probed before the refusal. **SAFE · NON-BLOCKING.** |
| `rulesEngine` / `PlaybookEngine` / `snoozeService` predate Skills/Missions/events | P3 | **DEFER (review)** | Live and reachable; not superseded in function, but they overlap conceptually with Routines/Missions and should be reviewed before new automation is added. |

## Historical

| Item | State | Note |
|---|---|---|
| `agentPool` + `lib/agents/*` (11 agents, own executor, direct Ollama calls) | **HISTORICAL** | Removed whole in v3.36.1. |
| `agentContext.ts` / `agentScheduler.ts` / `contextCache.ts` | **HISTORICAL** | Removed with the pool. |
| `execute_crud_action` in `api_server.rs` (a second executor) | **HISTORICAL** | Replaced by the renderer tool bridge. |
| Local worker decomposition | **NOT APPLICABLE** | Benchmark rejected it (`ATLAS_LOCAL_WORKER_BENCHMARK.md`). No production hook exists. |

## Not applicable

| Item | Why |
|---|---|
| Persistent blanket delegation ("always allow this Mission") | Not built, deliberately. Per-action approval only. |
| A third Mission type | No requested use case; two prove the registry. |
| Durable event queue / replay ledger | Ephemeral by design; the fallback sweep is the recovery mechanism. |
| Multi-user inbox (assignees, read receipts, ACLs) | Single-user desktop product. |
