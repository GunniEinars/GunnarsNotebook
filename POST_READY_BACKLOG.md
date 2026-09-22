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
| `normalizeDate` threw on an epoch `plannedDue`/`plannedStart` (`dateStr.toLowerCase is not a function`) | P1 | **FIXED (v3.63.0)** | The app's own stored form could not be written back: `update_deliverable` refused "Failed to update deliverable: dateStr.toLowerCase is not a function" for a date the app itself produced. The helper now accepts a finite positive number, as `update_task` always did. Found by the Live Communications Intelligence approval E2E. |
| `update_rfi`'s status refusal could never fire (`normalizeRfiStatus` never returns null) | P2 | **FIXED (v3.63.0)** | It now resolves or refuses through `resolveStatus` against `rfiStatus.ts`'s own vocabulary — a model-supplied nonsense status can no longer silently move a live RFI backwards. |
| `update_deliverable` wrote a raw status with no validation | P2 | **FIXED (v3.63.0)** | It passed the model's value straight into the table `isOpenDeliverable` reads. Every register now resolves or refuses its status. |
| `update_deliverable` advertises `notes` and silently drops it | P2 | **DEFER** | `toolSchemas` offers `notes`, the executor sends it, and `deliverable_update` in `finance.rs` has no `notes` branch — the write reports success and the note is not saved. Same class as the two status defects above; needs a Rust field + migration check on `notebook_deliverables`/`deliverables`. Out of scope for v3.63.0 (the feature's proposals never send notes), recorded so it is not rediscovered. |
| Real-data restore after the communications ledger (schema v36) | P2 | **FIXED (v3.63.0)** | Drill on a copy of the live 41 MB DB: 66 tables / 5,421 rows, round trip clean, 0 rejected, and `migrate-then-restore` applied v36 on the restored copy. `coverage_is_derived_from_the_schema` passes without naming the table. |
| Two morning surfaces exist (the AI morning brief banner and the counted Morning Briefing card) | P3 | **DEFER (product polish)** | Both are correct and neither lies; they answer neighbouring questions (workspace alerts vs. what changed since yesterday). Consolidating them is a UX decision, not a defect — recorded rather than done unasked in a release that already changed a lot. |
| Attachments: names recorded, content never read | — | **BY DESIGN (v1)** | An email's attachment NAMES are stored so a finding can mention them; bytes are never fetched and no claim is made about them. The notebook ingest pipeline can OCR a PDF once a person uploads it — a separate, explicit path. |
| No Microsoft Graph / no new-Outlook support | — | **BY DESIGN** | Classic Outlook over COM is the product's integration, read-only. Graph means OAuth consent and a second mailbox backend; new Outlook (`olk.exe`) has no COM surface at all. Both are future work with their own consent design. |

## Known debt (verified at HEAD)

| Item | Severity | State | Consequence / disposition |
|---|---|---|---|
| `entityLink.list` called once per unresolved RFI in `rfiImpactReview` | P3 | **DEFER** | ≤15 sequential IPC reads before one bounded model call. Bounded by `MAX_RFIS`; only matters if the cap rises. Measured at 500 tasks / 100 RFIs: project detail opens in 26–62 ms, so the N+1 is not material at realistic volume (`perf-large-project.mjs`). |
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

## Real-life readiness pass (3.64.0)

Every row below was found by tracing the code for this pass, fixed, and guarded — not a wish list.
The remaining rows are the honest limits a real user will meet.

| Item | Severity | State | Note / disposition |
|---|---|---|---|
| Gantt drag silently no-opped; clearing a date silently kept the old value | P1 | **FIXED** | `task_update` now separates absent / null / value and accepts the ISO dates `task_create` always did; unparseable dates are refused loudly. |
| `isCompletedTask` used as a "still owed" skip-guard in six files (archived work inflated overdue counts and Atlas urgency) | P1 | **FIXED** | `isOpenTask` at every site; `taskStatus.test.ts` now fails on the shape, not one literal. |
| Notes editor lost the pending 2 s autosave when switching notes/unmounting, and never autosaved a new note | P0 | **FIXED** | One write path (`noteDrafts.ts`), flush on switch/unmount/`beforeunload`, new notes become real rows. |
| Calendar recurrence never expanded (writer `{freq,until}` vs reader `{frequency}`) | P1 | **FIXED** | `eventRecurrence.ts` owns both directions and reads legacy rows. |
| Inbox silently dropped attention items older than the newest 60 activity rows | P1 | **FIXED** | Now its own projection query (`onlyAttention`, unresolved). |
| Settings load failure spun for ever; RfiLog load failure rendered as "no RFIs"; `AtlasMonitoringSetup` null-deref'd the Brief tab | P1 | **FIXED** | Each shows the failure and a Retry; a failure is never an empty state. |
| Restore toast ignored `failed` rows and `credentialsNeedReentry` | P1 | **FIXED** | Rejected rows and machine-bound keys each get their own message. |
| Scheduled backup only ran when `AI_BACKEND == "llamacpp"` | P1 | **FIXED** | `scheduled_backup::start()` moved out of the AI-backend branch. |
| Test Model exercised the saved provider while the form showed another | P1 | **FIXED** | `createCloudServiceFor(on-screen provider)`, custom endpoint applied for the test only. |
| Kanban dropped `blocked` tasks; date filters counted finished work; quick status changes did not notify other screens | P1 | **FIXED** | `blocked` column, `isOpenTask`/`isOverdueTask` filters, `DATA_CHANGED_EVENT` on drop and checkbox. |
| Pasted notebook text was stored but never indexed for semantic search | P1 | **FIXED** | Paste now indexes through `ragService.indexDocument`, like an upload. |
| Notebook documents cannot be edited in-app (only Digest rewrites them) | P2 | **DEFER** | A pasted observation is correctable only by adding another document. Real friction, not data loss; wants a document editor, not a patch. |
| Results panel holds one ephemeral slot, not per-notebook | P2 | **DEFER** | The last `show_result` survives until the next one or a restart; export/save paths exist. Persisting per KB is a product decision. |
| `numCtx` is stored but read by nothing; `foregroundModel` has no UI | P2 | **DEFER** | Both are documented in `settingsCoverage.test.ts`; changing local context size is a model-config decision, not a togglable preference. |
| `update_deliverable` advertises `notes` and silently drops it | P2 | **DEFER (unchanged)** | Same as recorded for 3.63.0 — needs a Rust field, not a UI patch. |
| Two morning surfaces (AI brief banner + counted Morning Briefing card) | P3 | **DEFER (product polish)** | Both correct; consolidation is a UX decision. |
| `openRisks` computed per project in `briefing.ts` and never rendered | P2 | **DEFER** | Pure cost today (sequential `risk:list` per project). Correct output; delete or render it. |
| ESLint reports 15 errors in untouched files (`prefer-const` in `toolExecutor`'s handler code, two test-file rules, one unescaped entity) | P3 | **DEFER** | Verified pre-existing; the pass introduced none. |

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
