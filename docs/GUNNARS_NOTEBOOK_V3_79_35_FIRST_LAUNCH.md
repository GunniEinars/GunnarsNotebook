# Gunnars Notebook v3.79.35 — installation and first-launch acceptance

**Date:** 2026-10-23
**Result:** **FIRST LAUNCH PASS**
**Scope:** one normal launch of the installed application through the existing Start Menu
shortcut, focused runtime acceptance, and documentation reconciliation. No rebuild, no reinstall,
no provider benchmark, no production project/register/document write, and no Settings change.

This is an installed-and-first-launch-accepted release record. It is **not** an independent
certification. v3.79.20 remains the last full RC certification milestone.

---

## 1. Installed identity

| Item | Value |
|---|---|
| Version | **3.79.35** (`FileVersion` and `ProductVersion`) |
| Installed executable | `%LOCALAPPDATA%\Gunnars Notebook\gunnars-notebook.exe` |
| Size | **27,443,905 bytes** |
| SHA-256 | **`1C732B777CF8B615C860344D856A33E9B939155F4156553B6918801CB99A6F50`** |
| Installation | accepted controlled current-user NSIS installation on 2026-10-23 |
| Shortcut | existing Start Menu shortcut `Gunnars Notebook.lnk`, target verified to the installed executable |
| Launch | one launch, 2026-10-23T10:36:04Z; process started 10:36:06Z; application log reported `Version: 3.79.35` at 10:36:07 |
| Running process | `gunnars-notebook` PID **37672**, path = installed executable, responding, window title `Gunnars Notebook` |
| Source build | built from HEAD `57514751336f02c7ecba172e51e1eb2ff2d5e40a`; the installed bytes are the accepted v3.79.35 candidate with the three-byte Tauri bundle marker change |
| Archived standalone binary | 27,443,905 bytes · SHA-256 `06F8D4E144C8FDBE44950C9657DA0BEFCE972497B658F2D6D09EFA1C51FBD4FA` |
| Installer | `Gunnars Notebook_3.79.35_x64-setup.exe` · 9,377,113 bytes · SHA-256 `D8421C91D6BEB03992F79373087DCF56583FA9F7DBE29CEAEB84546BCD0B6A02` |
| Archive | [`release-archive/v3.79.35/`](../release-archive/v3.79.35/) |

The installed hash is the one authorized for this launch. The standalone archive hash differs
because the installed bundle carries the NSIS bundle-type marker; the binaries are otherwise the
accepted candidate.

---

## 2. Runtime surface acceptance

All pages below loaded from the installed build without a fatal error. The application was left
open after acceptance.

| Surface | Observed |
|---|---|
| Dashboard | loaded; Morning Brief, portfolio health, Atlas status. Atlas **Disabled**; autonomous agent **Stopped**; **Cloud AI active**; 1 active project; `101 items from frozen or closed projects are hidden` |
| Projects | loaded; filters `Active 1`, `Frozen 1`, `Closed 0`, `Unknown state 0`, `All 2`; `G9 - Ölgerðin` rendered with its 13/34 task progress |
| Tasks | loaded; `34 of 100 tasks` (66 items from frozen/closed projects hidden); Kanban `To Do 13`, `In Progress 8`, `Blocked 0`; Atlas Intelligence panel present |
| Notebook | loaded; `Ölgerðin - Vettvangsmyndir` (37 documents, linked to G9); Notebook Chat marked `CLOUD AI LIVE` with all documents available |
| Work products | loaded; empty state `No work products in this project yet`; **no synthetic Work Product created** |
| Global Atlas | opened; `CLOUD AI ACTIVE`, provider badge `DEEPSEEK DIRECT`; read-only test turn returned **OK** |
| Notebook Atlas | visible in Notebook; `CLOUD AI LIVE`, `ALL DOCUMENTS`; read-only test turn returned **OK** |
| Settings | loaded; DeepSeek Direct remains configured, model `DeepSeek-V4.1-Flash` / `deepseek-flash`, key masked and never inspected, connection status `Responds`; local main/vision/embedding models unchanged |
| Automations | loaded; `0 of 0 playbooks · 0 of 0 rules effective`; quarantine banner states scheduled/event-driven playbook runs are paused and nothing runs in the background unless started manually |

### Global Atlas and Notebook Atlas

Two deliberate read-only turns were sent, each instructing the assistant not to use tools and not
to change anything:

- **Global Atlas:** response `OK`, provider `deepseek-flash` (DeepSeek Direct), 2,019 ms.
- **Notebook Atlas:** response `OK`, provider `deepseek-flash` (DeepSeek Direct), 1,678 ms.

Both worked with proactive monitoring **off**, confirming that on-demand chat is independent of
the background loop.

One earlier Global Atlas test message was contaminated by the automation that entered it (it
carried a trailing fragment). DeepSeek aborted that stream after 302 ms; the app fell back to
Gemini Direct, the provider call succeeded, but no assistant message was stored and the UI showed
an empty assistant bubble with a small system notice. A clean retry on the same page succeeded on
DeepSeek. This is recorded as an unexpected observation, not reproduced on the clean turn.

---

## 3. Database, schema and Settings integrity

The production database was inspected read-only before and after the launch.

| Check | Before | After |
|---|---|---|
| `PRAGMA user_version` | **42** | **42** — no migration |
| `PRAGMA integrity_check` | `ok` | `ok` |
| `PRAGMA foreign_key_check` | 0 violations | 0 violations |
| Tables | 82 | 82 |
| Tables byte-identical (content digest) | — | **78 of 82** |

Only four tables changed, all consistent with normal application runtime state:

| Table | Change | Cause |
|---|---|---|
| `ai_conversations` | 12 → 13 | the two deliberate read-only turns; the Notebook turn created its conversation row |
| `ai_model_performance` | 4,317 → 4,324 | three startup model-health probes + four deliberate chat attempts |
| `ai_telemetry` | 212 → 215 | the deliberate chat turns |
| `sqlite_sequence` | internal rowid bookkeeping | new performance/telemetry rows |

**Unchanged tables include every project, task, note, event, register, document, communication,
proposal, open loop, artifact, Activity row, autonomous action-log row and approval row.** In
particular:

| Record | Count |
|---|---|
| Projects | 2 (1 active, 1 frozen) |
| Tasks | 100 |
| Notes | 39 |
| Events | 11 |
| Knowledge bases / documents | 6 / 124 |
| RFIs | 36 |
| Change orders | 12 |
| Risks | 15 |
| Transmittals | 4 |
| Contacts | 21 |
| Coordination milestones | 14 |
| Meeting minutes | 8 |
| Email intelligence rows | 19 |
| Communications | 137 |
| Proposals / open loops | 17 / 7 |
| Work Products / revisions / publications | 0 / 0 / 0 |
| Atlas Activity / autonomous action log / approvals | 71 / 578 / 0 |

Settings were unchanged. `ai_provider = openrouter`, `cloud_provider = deepseek`,
`deepseek_model = deepseek-flash`, `language = auto`, `theme = dark`. The DeepSeek credential
remains present and masked; no credential was exported, decrypted or inspected. No DPAPI or
`.encryption_salt` operation was performed.

The durable autonomy permissions were unchanged:

```json
{"aiTrustLevel":"supervised","autonomousAgentEnabled":false,"inboxWatchEnabled":true,
 "calendarWatchEnabled":true,"autonomousAgentEngine":"local"}
```

The master proactive switch is **OFF**. The Outlook watcher toggles remain ON from the persisted
choice, but their own UI copy states they are active only while proactive monitoring is enabled;
the autonomous action log and Activity ledger did not advance, so they produced no background
reads or writes during this launch.

---

## 4. AI activity during acceptance

Startup produced three model-health probes (the header status dots), each with zero or negligible
token use and no writes: local `qwen3.5:4b`, DeepSeek Direct, and OpenRouter Gemini Flash-Lite.

The deliberate read-only turns produced:

| Time (UTC) | Surface | Provider attempted | Result | Estimated cost |
|---|---|---|---|---|
| 10:39:54 | Global Atlas (contaminated test message) | DeepSeek Direct | aborted after 302 ms (`signal is aborted without reason`); Gemini Direct fallback succeeded but the message was not stored | $0.00372 (fallback) |
| 10:42:49 | Global Atlas (clean retry) | DeepSeek Direct | success, response `OK` | $0.00191 |
| 10:44:23 | Notebook Atlas | DeepSeek Direct | success, response `OK` | $0.00149 |

No autonomous model call, autonomous write, approval request, communication sync or proposal
change occurred. The only AI rows beyond the startup health probes are the three deliberate turns
above.

---

## 5. JARVIS verification

The installed executable is the accepted v3.79.35 candidate. JARVIS was **not exercised again**
during first launch: no workflow was started, no synthetic project or Work Product was created in
the production database, and `artifacts` remains 0. The release evidence reused for this acceptance
is the final native and live acceptance of the same candidate build:

| Required property | Evidence |
|---|---|
| Three-worker concurrency | native `.e2e-tauri/atlas-jarvis-phase-b.mjs` scenarios A–N passed; live workflow peaked at **3** concurrent workers |
| Task-aware worker modes (`extraction` vs `analysis`) | `JarvisWorkerMode` is app-decided by the planner; focused `jarvisWorkerReliability` tests pass; live steps recorded the expected worker mode |
| Thinking disabled for pure document extraction | live worker request bodies carried `thinking: {type: 'disabled'}`, no `reasoning_effort`, `max_tokens: 2400`; steps recorded `reasoningMode: "none"` |
| Reasoning preserved for analytical workers and parent synthesis | parent synthesis stayed `thinking: enabled`, `reasoning_effort: low`, `max_tokens: 3224`; 576 reasoning tokens, all synthesis |
| Expanded visible-output budget and bounded truncation retry | visible JSON allowance **2,400** tokens (reasoning reserve on top); ceiling 4,096; one bounded escalation retry with compact instruction; live run had **0 truncated attempts, 0 retries, 0 parse failures** |
| Finish-reason and reasoning-token reporting | `openAiStyleChat` reports `finishReason` and lifts provider reasoning tokens; every live reply reported `finish_reason: "stop"` |
| Durable workflows, pause/resume/cancel, approval reconciliation | native A–N: durable run, restart reuse/resynthesis, pause/resume, cancel, approve/reject/restart approval, duplicate-callback safety, frozen project refusal, worker failure withholding actions |

The candidate evidence is one bounded three-worker workflow on live DeepSeek Direct:

- 3/3 workers on `https://api.deepseek.com/chat/completions`, `deepseek-flash`, HTTP 200;
- 4 completion requests, **0 retries**, **0 truncated attempts**, **0 parse failures**;
- 15/15 expected findings, 2/2 contradictions, 4/4 follow-up actions, 6/6 synthesis coverage;
- 24 validated findings, 24 references verified / 0 rejected;
- estimated **$0.008300**; workflow wall **19.8 s**; fair end-to-end ratio **2.70**;
- isolated database; production database, WAL and WebView2 profile untouched; zero action steps.

Evidence: [`ATLAS_JARVIS_LIVE_DEEPSEEK_ACCEPTANCE.md`](ATLAS_JARVIS_LIVE_DEEPSEEK_ACCEPTANCE.md),
[`release-archive/v3.79.35/ACCEPTANCE.md`](../release-archive/v3.79.35/ACCEPTANCE.md),
[`.e2e-tauri/atlas-jarvis-live-deepseek-report.json`](../.e2e-tauri/atlas-jarvis-live-deepseek-report.json),
and `src/renderer/tests/jarvisWorkerReliability.test.ts`.

This confirms the installed binary's identity and the accepted candidate's behaviour; it is not a
new live benchmark of the installed binary.

---

## 6. Autonomous and background state

- The proactive master switch remained **OFF** in both Settings and the Dashboard. Dashboard showed
  `Autonomous Agent Stopped` and `Disabled — enable to activate autonomous project management`;
  the Settings switch was `Off`.
- The Settings trust level remained **supervised**; the autonomous engine remains `local`.
- Scheduled Playbooks remained **quarantined**: the Automations page states that timed and
  event-driven playbook runs are paused, definitions and "Run now" are preserved, and nothing runs
  in the background unless explicitly started.
- The autonomous action log, Atlas Activity, approvals, communications and proposals did not
  change. No unexpected autonomous write or provider configuration change occurred.
- On-demand Global Atlas and Notebook Atlas worked with the proactive switch off.

---

## 7. Unexpected observations and known limitations

1. **One contaminated Global Atlas test turn produced an empty answer.** DeepSeek aborted the
   stream, Gemini Direct fallback succeeded at the provider level, but no assistant message was
   stored and the UI showed an empty assistant bubble. The clean retry succeeded on DeepSeek. The
   turn's message had been altered by the UI-automation step, so this is recorded as an observed
   runtime edge case rather than attributed to a product regression. It was not reproduced.
2. **The UI language changed from English to Icelandic after the Settings page loaded.** The stored
   setting is `language = auto`; no language setting was changed. This appears to be lazy locale
   initialization rather than a Settings mutation, and is recorded for visibility.
3. **JARVIS was not run at first launch** — deliberately, to avoid synthetic Work Products in the
   production database and to avoid repeating the paid provider benchmark.
4. Pre-existing JARVIS limitations remain: workers are cloud-only; explicit Local mode refuses
   JARVIS; create-then-edit in one run is unsupported; a failed later action does not roll back an
   earlier applied action; a resumed run re-runs an interrupted synthesis; the run list is bounded
   at 20; and approval reconciliation depends on the persisted publication record.
5. Unattended document creation remains uncertified without a configured fallback provider. The
   Telegram chat *turn* still resolves the local backend and does not run the renderer claim check;
   its tool execution remains guarded through the renderer bridge. These are pre-existing
   limitations, not regressions in v3.79.35.
6. This is an installed and first-launch-accepted record, not an independent review or
   certification. The only live provider measurements are the accepted candidate acceptance and
   the three small deliberate chat turns above.

### Phase C roadmap

Phase C is **not implemented**. The remaining roadmap is:

- a proactive trigger that calls `proposeJarvisWorkflow()` and creates only a **paused** proposal
  (no automatic execution);
- broader action composition;
- optional bounded run-history archival.

The v3.79.35 worker correction removes the reliability blocker recorded in v3.79.34, so Phase C can
proceed on its planned paused-proposal scope.

---

## 8. Disposition

The application was left installed and running for normal use after acceptance. The production
database, project records, registers, documents, Settings, credentials and archives were not
modified beyond the normal conversation/telemetry rows described in §3 and §4. No push was made.
