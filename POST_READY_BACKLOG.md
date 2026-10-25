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

## Phase C — unified proactive runtime (PLANNED, not implemented)

Read-only architecture audit: [`docs/ATLAS_JARVIS_PHASE_C.md`](docs/ATLAS_JARVIS_PHASE_C.md).
Offline/local-AI companion: [`docs/ATLAS_OFFLINE_CAPABILITY_AUDIT.md`](docs/ATLAS_OFFLINE_CAPABILITY_AUDIT.md).
No Phase C code exists. Ordered so authority is closed before it is widened: **M0 before M1**.

| Item | Severity | State | Consequence / disposition |
|---|---|---|---|
| Threshold-triggered Playbooks bypass `AUTOMATIC_PLAYBOOK_EXECUTION_QUARANTINED` | **P0** | **FIXED (v3.79.36 installed 2026-10-23 — first-launch accepted)** | `evaluateThresholds` is inside the ONE fail-closed automatic-execution gate (trigger provenance, cancellation, quarantine, SHARED `decideAutonomyStart`, runtime pause). It is cancellation-aware between playbooks and at the tool boundary; a refused run creates no execution record. The quarantine stays `true`. Evidence: `playbookQuarantine.test.ts` and `ATLAS_3_79_36_PLAYBOOK_SAFETY_HOTFIX.md`. |
| Playbook origin is outside the human-approval policy | **P0** | **FIXED (v3.79.36 installed 2026-10-23 — first-launch accepted; M0 review PASS)** | `'playbook'` is an approval origin. `requiresBoundHumanApproval()` drives BOTH the card and `executeApprovedAction`, so every Playbook TOOL write is non-editable, argument-bound and one-shot; a verified completion continues AFTER the step, and a stale card whose run is gone is refused at the execution boundary. Scaffold and automatic brief-update steps are refused before mutation; a step-cap stop is `failed`. Evidence: `playbookApproval.test.ts`, `playbookResume.test.ts`. |
| Playbook step approvals are a second, in-memory approval surface | P2 | **DEFER (Phase C M2)** | `PlaybookEngine.approveStep/rejectStep` + `usePlaybookStore.pendingApprovals` remain a manual workflow pause, not an authorization. An automatic execution refuses such a step; CatchUp resumes only the VERIFIED pending step; cancel/reject/stop withdraw both the pause and the durable card; boot discards `playbook:`-tagged cards. Migrating the step queue itself to `agent_approvals` is M2 debt. |
| `proposeJarvisWorkflow()` is exported with no caller | P2 | **PLANNED (Phase C M1)** | The Phase B paused-proposal integration point is unreachable. M1 adds the eligibility gate (master OFF, hydration, manual/auto pause, Local-only, lifecycle, duplicate, budget) and a reachable manual Propose control that uses the same path. |
| A proactive JARVIS proposal cannot record origin/trigger, expire, or be revalidated | P2 | **PLANNED (Phase C M1/M4)** | `JarvisRun` has no such fields, `normalizeRun` would drop them, and `resume()` only checks `status === 'paused'`. Add optional durable fields, a pending cap (history is bounded at 20 runs), TTL and basis revalidation at Resume. |
| Streaming Hybrid/Cloud chat has no cloud→local fallback when the configured cloud is unreachable | **P1** | **OFFLINE FOUNDATION (before offline claims)** | `routeTurn` uses `isConfigured()`, not reachability; `_runCloudStream` catches and reports, while `processMessage`'s non-streaming path does retry locally. Add a visible cloud→local retry **before the first chunk only**; never splice a local answer onto a partial cloud stream. |
| JARVIS is cloud-only and cannot run offline | P1 | **READ-ONLY TRANSPORT FOUNDATION IMPLEMENTED IN DEVELOPMENT (2026-10-24); NOT INSTALLED** | One `cloud | local` transport seam, a dedicated loopback llama.cpp command pair with model/build identity verification, explicit user-selected offline mode, sequential local workers, 3 calls / 16,000 tokens / 5×2,000-char sources, deterministic app-composed summary and transport/parse/evidence stages. Local runs plan zero actions. No second agent/executor/scheduler. Remaining: live production-server acceptance, offline Settings surface if wanted, and any wider offline capability. Contract: `docs/ATLAS_OFFLINE_JARVIS_TRANSPORT_FOUNDATION.md`. |
| OCR uses `qwen3-vl` while the docs/health advertise `LightOnOCR`; scanned-PDF OCR is JPEG-only, 20 pages, 1024 px | P1 | **OFFLINE FOUNDATION (OCR accuracy)** | Source-verified in `ingest_worker.rs:1560-1669`. Decide the one OCR owner, rasterise all page types, tile large drawings, report skipped pages, and make Ollama health capability-specific. Do not claim drawing-grade OCR before a real-file benchmark. |
| The installed llama.cpp is CPU-only; a 9B model was the next realistic candidate | P2 | **BENCHMARKED — 9B REJECTED; GEMMA WEIGHTS NOT AUTHORIZED; ISOLATED b11059 RUNTIME PREPARED; MODEL NOT LOADED** | Installed Qwen3.5-4B Q4_K_M, 16k context, 8 threads, no GPU backend DLLs. Qwen3.5-9B UD-Q5_K_XL was fully measured on 2026-10-24 and **rejected**: 29/35 (82.9%, equal to the 4B), tool selection 8/10, multi-step 0/2, JSON 6/8, warm TTFT 40.5 s, min available 3.42 GiB, and two unsafe cross-project proposals in the raw audit (parser-rejected). Its weights were removed after verification (6.28 GiB). Gemma 4 12B QAT Q4_0 **weights were not downloaded and are not authorized**; the isolated **b11059** runtime is prepared and dependency-verified (build 11059, commit `9a9f939b8`) but has not loaded a model, and production build 10453 still predates #29115 (minimum build 11058 / first release b11059), so native required tool calls are uncertified. No compatibility smoke was run because the 19.5 GiB pre-load gate is not met. Do not install drivers, swap models, replace the production runtime or promote the 9B. Evidence: `OFFLINE_JARVIS_MODEL_BENCHMARK.md` §0.4, `docs/ATLAS_OFFLINE_QWEN9B_CLOSEOUT_GEMMA4_GATE.md`, and `docs/ATLAS_B11059_RUNTIME_PREPARATION.md`. |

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
| RFI created with a response silently lost the answer; the CSV import column went with it | P1 | **FIXED** | `rfi_create` stores the answer and stamps `answered_at` under the same rule as update; `rfi_create_tests` in `registers.rs`. |
| A risk added from the All-projects view wrote `projectId: ''` — invisible in every project register | P1 | **FIXED** | Refused with a message telling the user to pick a project; never guesses an owner. |
| `deliverable_not_issued` reminders expired silently ("no longer exists") because `deliverable_list {}` throws without a projectId | P1 | **FIXED** | Reads the row by id (`deliverable_get`); the intent-runner fixture now mocks the command the condition actually calls. |
| `rfi_update` collapsed absent/null for `dateRaised`/`responseDue` (clearing the deadline did nothing) | P2 | **FIXED** | Shares `update_date_field` with task dates: absent keeps, null clears, ISO accepted, unparseable refused. |
| Atlas could not set the ÍST 35 `responseDue` after creation, nor an RFI's priority | P2 | **FIXED** | `update_rfi` advertises both; the date is validated and the priority resolves against `RFI_PRIORITIES` or is refused. |
| Priority vocabularies drifted: schema said `urgent` for RFIs/deliverables (unrenderable), omitted `critical` for tasks | P2 | **FIXED** | `TASK_PRIORITIES`/`RFI_PRIORITIES`/`DELIVERABLE_PRIORITIES` in `registerStatus.ts`; schemas derive; parity test asserts it. |
| `list_rfis` described `open`, a status no RFI has ever held | P2 | **FIXED** | Advertises `RFI_STATUSES`, and the anti-drift test now covers read tools too. |
| Deliverable summary counted `approved`-and-past-due as overdue while the register's own predicate calls it finished | P2 | **FIXED** | Rust summary reads the same terminal set as `registerStatus.ts`. |
| Risk bulk status emitted one `id: ''` event | P2 | **FIXED** | Per-row events with real ids and before/after status. |
| Changing an RFI's Project while editing is a silent no-op (toast says saved) | P2 | **DEFER** | Moving a contractual register row between projects needs its own decision (Missions, proposals and links point at the old project). Make the field read-only in edit mode, or refuse the change loudly — do not silently accept. |
| `rejected` is missing from RfiLog's count strip and status chips | P2 | **DEFER** | One-click filtering for rejected RFIs; the filter dropdown has it, the strip does not. |
| `occurred` risks cannot be filtered to or set from the edit form (bulk bar only) | P2 | **DEFER** | The register can hold and render it; the two controls were never extended. |
| `RiskRegister.tsx` keeps a second copy of `riskLevel` thresholds | P2 | **DEFER** | `riskStatus.ts` owns them; the page copy can drift silently. Import instead. |
| Risk load/delete failures: console-only load, uncaught delete leaves the dialog open | P2 | **DEFER** | Same class as the four load paths fixed in this pass; these two were missed because the page had no error UI to reuse. |
| Risk `dueDate` is unreachable from the UI and from Atlas (`list_risks` always says "no mitigation date") | P2 | **DEFER** | The column and the OVERDUE flag exist; nothing can set it. Needs a form field plus schema exposure. |
| `delivered` never stamps `actualCompletedAt` | P2 | **DEFER** | Completion time is never recorded by any UI path, so cycle-time reporting has no data. |
| Remaining hand-rolled status sets outside the guarded shape (`projectPulse`, `registerChainService`, `communications/findings`, `missions`, `finance.rs`) | P2 | **DEFER** | They agree with the modules today; the guards catch the `=== 'open'` and terminal-set shapes where they were written. Extend the guards rather than the list, when one of them drifts. |
| `list_deliverables` with an unresolvable project raises a raw Rust arg error instead of a clean refusal | P3 | **DEFER** | Cosmetic: the model sees an implementation error string instead of a refusal sentence. |
| Communication proposal dedupe prefix could never match: `LIKE ?4` with `_` escaped as `\_` but no `ESCAPE '\'`, so every prefix lookup returned 0 rows | P1 | **FIXED** | Contradictory pending proposals (a Thursday and a Friday) were both approvable, while the TS test passed because it mocks the lookup with `startsWith`. `the_dedupe_prefix_lookup_really_matches` in `proposals.rs` proves the fix and fails without it. |
| Classifying a message and declining a proposal announced success on a failed write | P2 | **FIXED** | Both read their function's result and report failure; the in-app log carries the reason. |
| `outlook_calendar.ps1` computed `complete` before Pass-2 enrichment, so it could report `complete:true, truncated:true` and a dropped meeting was never re-read | P2 | **FIXED** | Recomputed after Pass-2, as the inbox script does. |
| The briefing counted meetings that had not happened yet, and padded "changes detected" with ambiguous messages | P2 | **FIXED** | Meetings are counted once started; changes are supported proposals only. Guarded (E2E §57b). |
| The briefing's "Needs attention" listed proposed changes instead of the messages awaiting classification | P2 | **FIXED** | Each list now renders its own rows, under its own heading. |
| A future meeting was analysed as if it had happened: agenda text could surface as decisions and findings | P2 | **FIXED** | Deferred while `timestamp > now`; the row stays pending and is analysed after it starts. Guarded (E2E §56b). |
| `ANALYSIS_VERSION` was stamped and never compared, so the documented re-analysis of older conclusions never happened | P2 | **FIXED** | Bounded re-arm of stale rows each cycle (25 max), only with cloud configured; unchanged messages re-produce their dedupe key, so no proposal is raised twice. |
| `lastCatchUpIncomplete` was documented as "durable and surfaced" and read by no UI | P2 | **FIXED** | A persistent mail-coverage gap now reaches the in-app log with its reason. |
| Permanently failed analyses are never re-queued when cloud is configured later | P2 | **DEFER** | The re-arm covers a version bump, not a `failed` row. A "re-analyse this" action (or re-arming rows whose error is "no cloud provider is configured") is the honest next step. |
| Analysed messages that produced no proposal are only visible as the newest five | P2 | **DEFER** | The Information section caps at 5 and the panel reads the newest 40 + ambiguous 20. The ledger has no browse page at all (`listProjectCommunications` has no callers). |
| Mail SUBJECTS reach the in-app log ring buffer (bodies never do) | P2 | **DEFER (accepted)** | Needed to make a background failure actionable; the log is memory-only, cleared on restart, and never leaves the machine. Bodies stay in `communications.body_text` and the detail dialog. |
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

---

## Backlog — Offline JARVIS after P0/P1 remediation (2026-10-24)

- **Live build-identity check (blocking native acceptance).** Confirm production llama.cpp build
  10453 exposes a build string via `/props` that contains `10453`, and that
  `/props.model_path` names `Qwen3.5-4B-Q4_K_M.gguf`. If not, the transport refuses by design and
  the identity policy must be re-scoped with evidence — do not relax the gate silently.
- **Native offline acceptance harness.** A scripted stand-in for `/health`, `/v1/models`,
  `/props` and `/v1/chat/completions` must report the pinned model/build; the existing fake model
  server is deliberately not a production identity.
- **Cancellation at the server slot.** The client request is aborted; the shared llama-server may
  finish an accepted slot. A future server-side cancellation (without killing the shared process)
  is a separate change.
- **Offline intent binding.** `app_state` is not authenticated. A run-bound MAC/key would make the
  intent tamper-proof; it does not exist today and must not be claimed.
- **Semantic evidence.** Quote presence is textual, not entailment. A future grounded-entailment
  check would be a separate capability, not a stronger wording for the current one.
- **Coverage totals.** Register list commands return full row sets today; if an upstream command
  gains its own cap, coverage must report `unknownReason` rather than assuming completeness.

---

**Offline JARVIS third-gate remediation (development tree, 2026-10-24).** A
second independent **FAIL - REMEDIATION REQUIRED** review (N1-N9) was addressed:
exact production model path identity, instruction/content authority separation,
stored step/plan reconciliation, fail-closed restored-run authority, evidence and
coverage revalidation, timeout-vs-cancellation, unread-document disclosure,
workflow phrase coverage, and bounded accounting/UI corrections. **Installed
release remains v3.79.36; this work is not installed, native-accepted, pushed or
production-certified.** Full record:
[`docs/ATLAS_OFFLINE_JARVIS_THIRD_GATE_REMEDIATION.md`](docs/ATLAS_OFFLINE_JARVIS_THIRD_GATE_REMEDIATION.md).

---

**Offline JARVIS fourth-gate targeted remediation (development tree, 2026-10-24).**
The third independent review's BLOCKER — Notebook document text becoming the
authoritative `User request:` / JARVIS instruction — and the restored-state
findings (synthesis truthfulness, write attribution, usage accounting, project
consistency) are addressed. **Installed production remains v3.79.36; not
installed, launched, native/live accepted or pushed; no independent PASS is
claimed.** Full record:
[`docs/ATLAS_OFFLINE_JARVIS_FOURTH_GATE_REMEDIATION.md`](docs/ATLAS_OFFLINE_JARVIS_FOURTH_GATE_REMEDIATION.md).

Remaining / explicitly deferred:

- **Native and live acceptance** of this fourth-gate pass. No installer build,
  launch or provider call was performed.
- **Durable execution attestations live in `agent_action_log`**, the existing
  SQLite execution ledger. That is outside editable `app_state`, but it is not
  tamper-proof against a user who edits the database file; no DPAPI or new
  secret store was added.
- **Runs written before this change** with an `applied` action but no attestation
  are revalidated as failed after restart. This is fail-closed and intentionally
  preserves history rather than trusting it.
- **Legacy `processRequest`** has no production caller; it is fail-closed for
  writes and retained rather than removed in this focused remediation.
- **Telegram's chat turn** still does not run the renderer claim check (its tool
  execution does). This pre-existing limitation is unchanged and remains Stage 4
  work.
- **A record and a write can still diverge if the SQLite ledger itself is
  corrupted**; the engine then refuses to credit the write and requires a fresh
  operator-authorised workflow.

---

**Offline JARVIS fifth-gate targeted authority and restore fixes (development
tree, 2026-10-24).** The fourth independent review returned **FAIL** with three
authority-provenance BLOCKERS (trusted typed turn reparsing, Global Atlas vision
provenance, Notebook Extract Tasks provenance) and one HIGH restored
completed-action attribution defect. The working tree now uses the typed turn
directly, keeps vision descriptions and model analysis as prompt data only, binds
Extract Tasks to a typed operation and the trusted selected project, and requires
a matching durable attestation for every restored completed action step.
**Installed production remains v3.79.36; not installed, launched, native/live
accepted or pushed; no independent PASS is claimed.** Verdict:
[`docs/ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL_4.md`](docs/ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL_4.md).
Full record:
[`docs/ATLAS_OFFLINE_JARVIS_FIFTH_GATE_REMEDIATION.md`](docs/ATLAS_OFFLINE_JARVIS_FIFTH_GATE_REMEDIATION.md).

Remaining / explicitly deferred:

- **Native WebView2 and live-provider acceptance** of this fifth-gate pass. No
  installer build, launch, provider call, production DB/Settings/credential or
  DPAPI operation was performed.
- **The ledger is not authenticated.** `agent_action_log` remains ordinary SQLite.
  JARVIS attestations are exempt from the generic newest-1000 trim, but
  `agent_log_clear` can still remove them. Tamper-evidence needs a separate
  migration gate; none was added here.
- **Telegram's chat turn** still does not run the renderer claim check (its tool
  execution does). Pre-existing; Stage 4.
- **Offline JARVIS remains read-only**: zero actions, no local synthesis, no local
  tool calling.

---

**Offline JARVIS sixth-gate H1/H2/M1 fixes (development tree, 2026-10-24).** The
fifth independent review returned **FAIL** with two HIGH findings (Notebook
Extract Tasks selected-project authority; Icelandic pasted-content authority) and
one MEDIUM finding (restored state published before attribution validation). The
working tree now binds Extract Tasks to the selected canonical project, refuses
another id or display name, recognises Icelandic email/directive labels and
embedded directives in summarization requests, and withholds restored JARVIS
state until all durable checks finish. **Installed production remains v3.79.36;
not installed, launched, native/live accepted or pushed; no independent PASS is
claimed.** Verdict:
[`docs/ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL_5.md`](docs/ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL_5.md).
Full record:
[`docs/ATLAS_OFFLINE_JARVIS_SIXTH_GATE_REMEDIATION.md`](docs/ATLAS_OFFLINE_JARVIS_SIXTH_GATE_REMEDIATION.md).

Remaining / explicitly deferred:

- **Native WebView2 and live-provider acceptance** of this sixth-gate pass. No
  installer build, launch, provider call, production DB/Settings/credential or
  DPAPI operation was performed.
- **The ledger is not authenticated.** `agent_action_log` remains ordinary SQLite.
  JARVIS attestations are exempt from the generic newest-1000 trim, but
  `agent_log_clear` can still remove them; a compromised DB editor can forge or
  delete them. Tamper-evidence needs a separate migration gate; none was added.
- **A restored run with lost attestations fails closed** rather than being
  credited; this is intentional and preserves history.
- **Telegram's chat turn** still does not run the renderer claim check (its tool
  execution does). Pre-existing; Stage 4.
- **Offline JARVIS remains read-only**: zero actions, no local synthesis, no local
  tool calling.

## JARVIS write authority — final H2 (development tree, 2026-10-24)

- **A JARVIS workflow writes only from an explicit directive at the LEAD of the
  operator's instruction.** `jarvisWriteAuthority()` is the ONE decision shared by
  the controller, tool authority and engine. A later clause, greeting, email
  header, analysis lead or pasted block is content. This closes the five bypasses
  the focused review reproduced (`Sendandi:`, colon-less `Frá`, `**Frá:**`,
  greeting, `Gerðu samantekt`).
- **The boundary is a deterministic heuristic that fails closed for writes.** It
  is not proof of operator intent. Unusual layouts may be treated as read-only;
  ordinary chat writes are unaffected. Do not describe it as a complete solution
  to prompt injection.
- **A typed `extract_tasks` operation skips continuity**, so an unrelated proposal
  set cannot intercept it; it remains narrowed to `create_task` in the selected
  project.
- **An unexpected restore exception withholds all unverified runs**, records a
  truthful error, publishes an empty settled snapshot and never retries a
  historical write.
- Record: [`docs/ATLAS_OFFLINE_JARVIS_H2_WRITE_AUTHORITY_FINAL.md`](docs/ATLAS_OFFLINE_JARVIS_H2_WRITE_AUTHORITY_FINAL.md).
  Native, live-provider and installer acceptance are **NOT RUN**; installed
  production remains v3.79.36.
---

## Shared write-authority boundary for ordinary Atlas chat (development tree, 2026-10-25)

**Installed production remains v3.79.36. Not installed, launched, native-accepted,
live-provider accepted or pushed. No independent PASS is claimed.**

The last reachable HIGH from the `96aeb152` verification is fixed: ordinary Atlas chat could
authorize and execute a write while `instructionBoundary.writesAllowed === false`. Only the JARVIS
path had consumed that refusal; the chat controller re-derived grants, the write envelope, the turn
policy, direct CRUD, confirmations, autopilot and document grants from the same text.

`atlasRuntime/instructionWriteGate.ts` is now the ONE carrier of the boundary's decision,
computed once per turn and applied to every ordinary-chat mutation path (including the legacy
`processRequest` and `deriveTurnWriteAuthority`, which re-runs the boundary itself). A denied
turn produces zero grants, `writeEnvelope.noWrite = true`, project writes denied, no direct CRUD,
no confirmation, no autopilot mutation, no document grant and no JARVIS action plan. Legitimate
direct writes, Notebook Extract Tasks, read-only JARVIS analysis, explicit JARVIS writes at the
instruction lead, summarisation and the existing bound approval path are unchanged.

`buildJarvisPlan` now requires `writesAuthorized === true` (omission is not consent), and
`JarvisWorkflowPanel` states truthfully when saved workflow history could not be verified, without
a false completed status, raw error text or an "undone" implication.

The textual boundary is a **deterministic heuristic, not proof of operator intent**; its refusal is
now binding downstream.

Evidence: [`docs/ATLAS_SHARED_WRITE_AUTHORITY_BOUNDARY.md`](docs/ATLAS_SHARED_WRITE_AUTHORITY_BOUNDARY.md).
Gates: tsc 0; full renderer 7,524 passed / 22 skipped / 0 failed (437 files passed, 15 skipped);
Rust 571 passed / 0 failed / 10 ignored; ESLint 0 errors; `lint:ps1` 19 clean. Native WebView2 and
live-provider acceptance **NOT RUN**.
