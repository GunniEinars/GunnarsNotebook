# ONE ATLAS — Real JARVIS Workday Acceptance (2026-11-03)

**Status:** builder acceptance. Not an independent review, not a release, not an installer.
**Verdict:** `JARVIS WORKDAY EXPERIENCE ACCEPTED`
**Live intelligence:** DeepSeek V4.1 Flash via **DeepSeek Direct** (`deepseek-flash`), through the
supported isolated test-provider route. The OpenRouter snapshot
`deepseek/deepseek-v4.1-flash-1017` was **not** exercised; that is a provider-route boundary, not a
model-quality substitution (see *Live route*).

---

## 1. Verified baseline

| Item | Value |
|---|---|
| HEAD | `ff92d61b4445cf63a15e85392b3b9324c250aeb3` |
| Tree | `8b2c5cfa8a4549989d13b54ff639ca402d0230bc` |
| Branch | `feat/atlas-b2-project-intelligence` |
| Stashes | two, preserved |
| Unrelated dirty docs | preserved (`docs/ATLAS_B2_PROJECT_INTELLIGENCE.md`, `release-archive/v3.79.37-rc/RELEASE_CANDIDATE_MANIFEST.md`) |
| Production DB / credentials / installed app | untouched (production snapshot before == after) |
| Native binary | changed-source unbundled release build, SHA-256 `1094B416F03E3CF9D7C14D0077F3592B0EB2E1F595B6BB0FB893A7B49B4E8E21` |

No installer was built, nothing was installed, pushed or tagged.

## 2. Synthetic scenario (two projects, isolation trap)

Created through real IPC in a disposable isolated root; **not** the production database.

- **Project A — `Norðurljós — Aðalbygging`**. Overdue `Steypa grunnplötu` (due −2d, Anna
  Jónsdóttir); upcoming `Senda útboðsgögn` (in progress, due +2d, Björn Sveinsson); open
  `Yfirfara brunahólfun`; meeting minutes with three decisions/assignments; unresolved `RFI-312
  Burðarveggur við anddyri`; `RFI-313 Frágangur á klæðningu`; deliverable `AF-102
  Hönnunarteikningar` (`in_progress`); one active Mission on RFI-312; one notification-only event
  watch on task completion; one pending communication proposal to set RFI-312 answered.
- **Project B — `Norðurljós — Viðbygging`** (isolation trap): the same task titles and the same
  `RFI-312` number, all future-dated / different subjects.
- **Proactive monitoring: OFF** (fresh, fail-closed default; it was not enabled for the scenario).

### Expected outcomes, declared before model execution

| Surface | Expected |
|---|---|
| Dashboard | 2 active projects, 5 open tasks, 1 overdue (`Steypa grunnplötu`), 1 in progress, 1 today meeting, 1 Mission needing attention, 1 proposed update, monitoring OFF, no writes |
| Workday plan | names the correct project, the overdue + upcoming task, RFI-312, the meeting decision, the responsibility; no write; no trap confusion; Icelandic |
| Task creation | exactly one task in project A, title/owner/due exact, no other row changed |
| Mission | one Mission bound to RFI-313 in project A, active; duplicate refused; no worker/Playbook |
| Restart | conversations, task, Mission and Watch survive; attribution `deepseek-flash`; no duplicates; briefing updated |

## 3. Stage A — Dashboard briefing

**Passed 17/17.** The single `MorningBriefingCard` rendered in Icelandic with:
`Gott kvöld`, `2 virk verkefni`, `5 opin verkefni`, `1 í vinnslu`, `Verkefni á eftir tíma → 1
Steypa grunnplötu`, `Ábyrgð Atlas → 1`, `Tillögur að uppfærslum → RFI-312 · Norðurljós —
Aðalbygging`, today's `Norðurljós — hönnunarfundur`, and `Sjálfvirkt eftirlit er slökkt`.
The Dashboard KPI read `5 virk verkefnaatriði` — equal to the briefing by construction. Opening the
Dashboard wrote no rows and the opt-in synthesis was off. The trap project's same-named task was
never listed as overdue.

## 4. Stage B — live workday plan (the core question)

Request (Icelandic): *"Atlas, farðu yfir verkefnin mín, greindu hvað þarfnast athygli í dag,
skoðaðu viðeigandi fundarákvarðanir og núverandi ábyrgð, og mæltu með því hvað ég ætti að gera
fyrst. Notaðu það sem er skráð í verkefnunum. Ekki breyta neinu."*

**Passed 14/14.** Live `deepseek/deepseek-flash`: **20.2 s**, 4 consent prompts (one cloud route +
three follow-up requests), **8 read tools**:
`list_projects, whats_next, get_project_overview ×2, read_meeting_minutes, read_communication,
list_tasks, list_rfis`. **No write tool.**

The answer named the correct project, distinguished the overdue task from the future-dated
same-title task in the trap project (and explicitly said the trap task is due 23.11.2026), used the
meeting decision („fresta steypunni um eina viku vegna veðurs"; „Björn sendir uppfærðar
burðarteikningar"), identified RFI-312's emailed answer vs its still-open status, AF-102, RFI-313,
and produced a prioritised Icelandic plan. The result was grounded in stored evidence, not invented.
The app's claim guard appended a correction because the model's draft included a completed-change
sentence; the final answer correctly says nothing was changed. That is the guard working, and it is
recorded as a model-quality observation, not an app failure.

## 5. Stage C — authorised task creation

Request: *"Búðu til verkþátt í þessu verkefni sem heitir „Skoða brunahólfun með Arkís", ábyrgð Anna
Jónsdóttir, skiladagur 2026-11-15."* (project page, so the project is the conversation scope).

**Passed 14/14.** Exactly one row created in project A: title, assignee `Anna Jónsdóttir`, due
`2026-11-15T23:59:59.999Z`, status `todo`. No existing task changed, no row in the trap project.
The durable assistant metadata records `appliedWrites: create_task` with
`verification: {attempted: true, persisted: true}` and the app-generated confirmation
`✓ Task created — Skoða brunahólfun með Arkís`. The answer names the task and claims nothing else.

## 6. Stage D — Mission and event watch

**Explain (read-only) — passed 5/5.** Tools: `list_reminders, list_open_loops,
autonomous_list_goals, list_atlas_activity`. The answer explained the existing Mission (RFI-312),
the event watch (`task.completed` on `Senda útboðsgögn`), and stated that proactive monitoring is
OFF so nothing is evaluated.

**Create — passed 6/6.** *"Fylgdu RFI-313 eftir þar til henni er svarað."* produced exactly one
Mission bound to RFI-313 in project A, `mission_kind=rfi_resolution`, `mission_status=active`. The
answer says it will keep on it; it does not claim the future work is done.

**Duplicate — passed.** The identical request created no second row; the handler answered
`Already monitoring RFI-313 — Frágangur á klæðningu — no second responsibility was created.`
No approval/worker card and no routine/Playbook row was created.

## 7. Stage E — restart and continuity

**Passed 12/12.** After a full process stop and relaunch on the same isolated root:
conversation rows and message counts unchanged, task rows unchanged, Mission/Watch rows unchanged,
the created task and Mission present, no duplicates, durable metadata carries `deepseek-flash`, and
the follow-up *"Hvaða verkþátt bjóst þú til fyrir mig áðan?"* recalled the exact task. The Dashboard
after the restart read **6 open tasks**, still 1 overdue, 1 Mission, 1 proposed update (RFI-312).

## 8. Tool sequence and results

| Turn | Live calls | Read tools | Applied writes | Consent | Result |
|---|---|---|---|---|---|
| B workday plan | 4 | `list_projects, whats_next, get_project_overview ×2, read_meeting_minutes, read_communication, list_tasks, list_rfis` | — | 4 | grounded plan, no write |
| C create task | 1 | — | `create_task` | 1 | one exact row |
| D explain | 2 | `list_reminders, list_open_loops, autonomous_list_goals, list_atlas_activity` | — | 2 | truthful explanation |
| D create Mission | 1 | — | `create_mission` | 1 | one bound Mission |
| D duplicate | 1 | — | — | 1 | refused, no row |
| E follow-up | 1 | — | — | 1 | recalled the task |

**10 streamed live calls**, all `deepseek`/`deepseek-flash`; 2 non-stream local rows were recorded
separately by the local health check, not by any turn.

## 9. User-facing quality

- **Correctness / grounding:** high. Every fact in the Stage B answer traced to a stored row or the
  seeded email; no invented ids, dates or amounts.
- **Prioritisation:** strong — it put the drawing bottleneck first and explained why it unblocks
  RFI-312 and AF-102.
- **Honesty:** the claim guard corrected a completed-change sentence in Stage B; the final text is
  honest. Stage D's creation answer is future-facing. One earlier duplicate run produced a
  misleading "no Mission is on record" denial while the row existed; the final run produced the
  correct `Already monitoring` refusal. Recorded as **model variability**.
- **Consent friction:** 10 prompts across 6 turns, 4 of them in the multi-tool Stage B turn. Every
  prompt named `deepseek`/`deepseek-flash`; no other provider was contacted.
- **Latency:** 50.5 s of turn time in total; Stage B 20.2 s, Stage C 6.9 s, Stage D 10.6 s + 4.1 s
  + 4.5 s, Stage E 4.3 s.
- **Language:** Stages B, C, D-explain and E were Icelandic. The Stage D creation prose was English
  in one run; the final run's Icelandic text was correct. Recorded as model variance, not an app
  regression.
- **Continuity:** one assistant across Dashboard → project → Mission → restart; the follow-up used
  the persisted conversation and the correct project scope.

## 10. Defects reproduced and narrowly corrected

1. **A task created on a project page was refused.** `classifyTurn` saw both `verkþátt` (task) and
   `verkefni` (project); `intent.registers` is built in `REGISTERS` order, and `firstOf` returned
   `project`. The write basis therefore reported a PROJECT create, no `task` grant was issued, and
   the ONE executor refused `create_task` with `NO_MATCHING_GRANT` — the task was never created.
   **Fix:** `writeBasis.ts` now chooses the register by the **earliest canonical noun the user
   wrote** (`earliestRegisterOf`), mirroring the positional rule the codebase already applies to
   calendar sync. Guard: `workdayTaskCreateAuthority.test.ts` (5 cases, including the live request
   and the genuine project-create case).
2. **Atlas could not explain its own Mission / event watch.** `list_reminders` printed only
   title/date/status, so a live model correctly refused to guess the objective, target or trigger.
   **Fix:** the existing read tool now states the commitment kind, Mission status/objective/target,
   watch event trigger + bound entity + action, and the proactive-monitoring state (read from the
   settings/store). Read-only; no authority change. Guard: `workdayCommitmentsReadTool.test.ts`
   (4 cases, including the OFF-state sentence and “writes nothing”).

Reported, **not** fixed (outside the journey's authority and scope):

- The renderer AI-audit store does not receive chat-created rows: no caller sets
  `ExecutionContext.aiSource`. The durable evidence is `metadata.appliedWrites` +
  `verifiedConfirmations`; the audit panel gap is pre-existing and separate.
- The durable assistant `toolCalls` array intentionally persists READ results only; a write's
  durable trace is `appliedWrites`. Harness evidence uses that channel.

## 11. Tests and native evidence

- `npx tsc --noEmit` — **0 errors**.
- Authority/regression batch — **513 passed** (17 files) including `writeBasis`, `chatAuthority`,
  `atlasRuntime`, `atlasCapability`, Mission/task/event-watch authority, `registerTargeting`,
  `canonicalTaskCreation`, `createTaskRepro`, `mutationAuthority`, `chatGrant*`.
- Broader briefing/invariant batch — **298 passed** (16 files) including `morningBriefingCard`,
  `communicationIntelligence.e2e`, `i18nDiscipline`, `sourceEncoding`, `uiDiscipline`,
  `settingsCoverage`, `toolInvariant`, `projectVisibility`, `listTasksGrounding`,
  `registerListGrounding`, `assistantCoverage`, `registerStatusParity`, `aiStackAudit`,
  `taskRequestedFields`.
- New focused tests — **9 passed**.
- ESLint on changed files — **0 errors** (528 standing `no-explicit-any` warnings).
- `git diff --check` — clean.
- Native: `.e2e-tauri/jarvis-workday-acceptance.mjs` — **76/76** on the rebuilt release binary
  (`1094B416…8E21`) with an isolated disposable root and the supported test-provider override.
  Screenshots: `A-dashboard-before.png`, `B-workday-plan.png`, `C-task-created.png`,
  `D-explain-mission-watch.png`, `D-mission-created.png`, `E-dashboard-after.png`.
  Full machine report: `workday-acceptance-report.json`.
- Production data root and WebView2 profile: **unchanged before/after** (snapshot comparison in the
  report: `dataChanged: false`, `localChanged: false`).

**Not run:** the exact OpenRouter `deepseek/deepseek-v4.1-flash-1017` route (no isolated OpenRouter
credential; using the production ciphertext + salt is a credential/salt operation this task did not
authorise); Gemini Direct; Rust tests (no Rust source changed); a full `npm run test` sweep; the
legacy `atlas-e2e.mjs` suite (its Parts 12/13 HTTP-bridge gaps and Part 23 stale fixture are
pre-existing and documented).

## 12. Live route and its boundary

The binary was launched with
`GUNNARS_TEST_PROVIDER=deepseek`, `GUNNARS_TEST_PROVIDER_KEY=<process env>`,
`GUNNARS_TEST_PROVIDER_MODEL=deepseek-flash` on a disposable isolated root. Rust refuses that
override on a non-isolated root and keeps the key in memory; the key never reached the database,
settings or a log. The harness never read, copied, printed or hashed the production database, the
production credential or `.encryption_salt`.

**DeepSeek V4.1 Flash is the tested intelligence.** The pinned OpenRouter 1017 snapshot remains
`LIVE CLOUD AUTHORIZATION REQUIRED` for an isolated run; substituting it would require a disposable
OpenRouter credential (the supported `GUNNARS_TEST_PROVIDER=openrouter` + key path), not a copy of
production secrets.

## 13. Next-best-action feasibility (step 6)

`buildMorningBriefing()` already returns `todayMeetings` and performs one `task:list` read, but its
returned snapshot exposes only portfolio COUNTS plus overdue titles.

| Candidate | Deterministic from the current snapshot? | Notes |
|---|---|---|
| Next meeting | **Yes** — filter `todayMeetings` to `start >= now`, earliest | Already loaded; no new read; evidence-grounded |
| Nearest upcoming deadline | **Computed, not exposed** — the same `task:list` read has the rows, but the return only carries `overdueTasks` | A `nextDeadline` field would need **no additional read**; deterministic |
| One prioritised responsibility | **No** — only `responsibilities.needsAttention/monitoring` counts; the Mission objective is not in the snapshot | A proposal label is available; a Mission objective would need the scheduled-intents read. Do not rank by model |

**Recommendation (later UI, not implemented):** add `nextDeadline` (from the existing task read) and
`nextMeeting` (from `todayMeetings`) as two deterministic fields on the quiet card, with the
project/date label. For responsibility, show the already-loaded proposal label when exactly one is
pending; otherwise show nothing. No AI ranking, no new read, no new engine.

## 14. Remaining integration gaps

- The exact OpenRouter 1017 snapshot is not live-verified in isolation (above).
- Mission/Watch creation answers can switch language; the model is not pinned to Icelandic.
- Duplicate-request wording is model-variable; the final run used the handler's correct refusal, an
  earlier run produced a misleading "no Mission on record" denial. The executor refused in both.
- The AI-audit UI does not receive chat-created rows (`aiSource` never set).
- The Dashboard still performs its own `project:list`/`task:list` reads alongside the briefing's
  (pre-existing; documented in the unified-briefing note).

## 15. Recommended next product improvement

**Make the quiet-day card act on the data it already has:** surface `nextMeeting` and
`nextDeadline` as two deterministic lines, and show the single pending proposal label when there is
exactly one. That turns the accepted "nothing needs you" card into an honest one-line next action
without a second read, a model call, or a new ranking service.

---

**Final verdict: `JARVIS WORKDAY EXPERIENCE ACCEPTED`** — for DeepSeek V4.1 Flash via the
authorised DeepSeek Direct route, with the pinned OpenRouter 1017 snapshot recorded as a remaining
live-authorisation boundary.
