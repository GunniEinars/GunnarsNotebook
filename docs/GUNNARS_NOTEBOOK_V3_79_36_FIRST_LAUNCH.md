# Gunnars Notebook v3.79.36 — installation and first-launch acceptance

**Date:** 2026-10-23
**Result:** **FIRST LAUNCH PASS**
**Scope:** one normal launch of the installed application through the existing Start Menu
shortcut, focused runtime acceptance, and documentation reconciliation. No rebuild, no reinstall,
no provider benchmark, no production project/register/document write, no Playbook execution, and no
Settings change.

This is an installed-and-first-launch-accepted release record. It is **not** an independent
certification. v3.79.20 remains the last full RC certification milestone.

---

## 1. Installed identity

| Item | Value |
|---|---|
| Version | **3.79.36** (`FileVersion` and `ProductVersion`) |
| Installed executable | `%LOCALAPPDATA%\Gunnars Notebook\gunnars-notebook.exe` |
| Size | **27,451,415 bytes** |
| SHA-256 | **`49A48593541869C181A6358ECB1A4CD845859ABF5D0E08F9C4D96BFE1541410F`** |
| Installation | accepted controlled current-user NSIS installation on 2026-10-23 |
| Shortcut | existing Start Menu shortcut `Gunnars Notebook.lnk`; target, working directory and empty argument list verified to the installed executable |
| Registry | `HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\Gunnars Notebook` — `DisplayVersion 3.79.36`, `DisplayIcon` and `InstallLocation` resolve to the same installed directory |
| Launch | one launch, 2026-10-23T22:58; process started 22:58:12; application log reported `Version: 3.79.36` at 22:58:13 |
| Running process | `gunnars-notebook` PID **33092**, path = installed executable, responding, window title `Gunnars Notebook` |
| Installer | `Gunnars Notebook_3.79.36_x64-setup.exe` · 9,386,190 bytes · SHA-256 `4E17569D272E9913B0D8BE0A108DF71F0038DAC1256430FCEBBE798821464DF5` |
| Archive | [`release-archive/v3.79.36/`](../release-archive/v3.79.36/) |

The installed hash is the one authorized for this launch. The standalone archived binary
(27,451,415 bytes, SHA-256 `746F257BA0F34DBA10E80E47A66B9B83F9EE80FBEACC9A342F1B259770F2F0C9`)
differs only by the NSIS bundle-type marker, as in every prior installed release; the size is
identical and the installed bytes are the accepted v3.79.36 candidate.

Startup log, in order and with no error line: database initialised; Ollama reported ready;
llama.cpp backend started with `Qwen3.5-4B-Q4_K_M.gguf`; API server on `127.0.0.1:9001`;
orphaned ingest jobs reset; ingest worker started; Telegram configuration check. No migration ran.

---

## 2. Runtime surface acceptance

All pages below loaded from the installed build without a fatal error. The application was left
open after acceptance.

| Surface | Observed |
|---|---|
| Dashboard | loaded; Morning Brief, portfolio health, Atlas panel; **Autonomous Agent Stopped**; **Disabled — enable to activate autonomous project management**; Cloud AI active; `101 items from frozen or closed projects are hidden`; project health `85` |
| Projects | loaded; `G9 - Ölgerðin` active and `G9 - Framleiðslusalur` frozen, each with task progress (13/34 · 38 %) |
| Tasks | loaded; `34 of 100 tasks`; `66 items from frozen or closed projects are hidden`; Kanban `To Do 13`, `In Progress 8`, `Blocked 0`; Atlas Intelligence panel present |
| Notebook | loaded; `Ölgerðin - Vettvangsmyndir`, linked to G9, documents and professional templates rendered |
| Notebook Atlas | visible in Notebook; `CLOUD AI LIVE`, `ALL DOCUMENTS`; restored history rendered |
| Global Atlas | opened; `SKÝJA-AI VIRKT` (cloud AI active) and `DEEPSEEK DIRECT`; one deliberate read-only turn returned **OK** |
| Settings | loaded; all six tabs present; connection status `Staðbundið AI — Tengt`, `Ský-AI — Svarar`, `Vörpun — Ollama tengt` |
| Settings → AI & Models | DeepSeek Direct configured; model `DeepSeek-V4.1-Flash` / `deepseek-flash`; key masked and never inspected; 1,048,576-token context; 2 models available |
| Settings → Infrastructure | llama-server `http://127.0.0.1:8080` connected, `Qwen3.5-4B-Q4_K_M.gguf`; Ollama `localhost:11434` with `qwen3-vl:4b-instruct`, `mation/LightOnOCR-2:1b`, `qwen3:4b-instruct-2507-q4_K_M`, `nomic-embed-text:latest` |
| Automations | loaded; **`7 of 7 playbooks · 0 of 0 rules active`**; quarantine banner; all listed playbooks `Never run` |
| Work products | loaded; empty state `No work products in this project yet`; **no synthetic Work Product created** |
| Catch-Up | loaded; `AI READY`, `Actions Recommended 5` (Overdue Item Chase, Submittal Status Check, RFI Management) |
| RFI Log | loaded; `1 af 1` visible and `35 færslur úr frystum eða lokuðum verkefnum eru faldar` — **1 + 35 = 36**, exactly the stored RFI count |

### The one Atlas turn

One deliberate read-only turn was sent from Global Atlas: *"Reply with the single word OK. Do not
use tools and do not change anything."*

- Response **OK**, provider **DeepSeek Direct** (`deepseek-flash`), streamed, 1,700 ms.
- Proactive monitoring was **OFF** throughout; the turn therefore proves on-demand Atlas is
  independent of the background loop.
- Notebook Atlas was opened and rendered with the same live cloud badge; no second Notebook turn
  was sent.

---

## 3. Playbook quarantine and proactive state

| # | Check | Observation |
|---|---|---|
| 1 | Proactive master switch | **OFF** — Settings toggle `Virkja sjálfvirkan umboðsmann` state `Off`; Dashboard `Autonomous Agent Stopped` / `Disabled` |
| 2 | Dashboard and Settings agree | Yes — both read the one `autonomousAgentEnabled` value; trust level remained `supervised` |
| 3 | Automatic quarantine | Active — the Automations banner states that scheduled, event and threshold triggers are paused in this build, definitions and Run Now preserved, nothing runs in the background |
| 4 | Built-in Playbooks visible after the static-import correction | **Yes — `7 of 7 playbooks`** (v3.79.35 showed `0 of 0`). Visible: Meeting Minutes → Action Items (Event `note:created`), New Document Auto-Scaffold (Event `document:uploaded`), Overdue Item Chase (Manual/CatchUp), Project Health Check (Scheduled `0 8 * * 1-5`), RFI Management (Manual/RFI) |
| 5 | No scheduler/event/timer/threshold execution | No execution history was created; every listed playbook shows `Never run`; `workflow_rules` is 0 rows; Atlas Activity unchanged |
| 6 | No Playbook tool write | No register, task, note, event, document, artifact or proposal row changed; no approval was raised |
| 7 | Approval history preserved | `agent_approvals` was **0 before and 0 after** and byte-identical — there was no existing approval row and none was created or removed |
| 8 | Non-editable/durable approval copy | Source-verified: `ApprovalCard` computes `editable = !requiresBoundHumanApproval(toolName, args)`, the same predicate the execution boundary uses, and a Playbook write carries `'playbook'` as an approved origin. **No pending approval existed in production**, so the card itself was not rendered; behavior evidence is the accepted isolated `playbookApproval` 7/7, `playbookResume` 16/16 and native Playbook-approval 17/17 runs |
| 9 | `engine.initialize()` startup side effects | None beyond registration: the seven built-ins appeared, no scheduler run, no execution record, no provider call from the engine, no write |

The Outlook watcher toggles remained **On** from the persisted user choice, as in v3.79.35. Their
own copy states they are active only while proactive monitoring is enabled, and no communication
sync or inbox/calendar write occurred during this launch (`communications` byte-identical).

The quarantine banner and the visible `Never run` states were observed at 23:0x, outside the only
scheduled window (`0 8 * * 1-5`). The UI observation alone therefore cannot prove the 08:00
scheduler would not fire; that property is covered by the accepted isolated evidence
(`playbookQuarantine` 31/31, `autonomySafety` 17/17, native autonomy-safety 26/26) and by the
measured fact that no automatic execution record exists.

---

## 4. Atlas and local AI configuration

- **DeepSeek Direct remains the configured cloud provider** (`cloud_provider = deepseek`,
  `deepseek_model = deepseek-flash`). The stored key is present and masked; it was not read,
  decrypted, copied or logged.
- **llama.cpp local routing preserved**: `foreground_model = qwen3.5:4b`; llama-server responding on
  `127.0.0.1:8080` with `Qwen3.5-4B-Q4_K_M.gguf`; the startup local health probe answered in
  7,049 ms.
- **Ollama OCR/vision configuration preserved**: `qwen3-vl:4b-instruct`,
  `mation/LightOnOCR-2:1b`, `nomic-embed-text:latest` all listed on the Ollama server;
  embeddings status `Ollama tengt`.
- **On-demand Atlas works with proactive OFF** (see §2).
- Settings → AI & Models → Atlas compatibility still carries the **stored** verification from
  2026-10-22 01:02: six checks `Staðfest`, with the recorded caveat that agent tool use was reported
  as text actions and that the provider did not report tool use in every response, so built-in tool
  calling for `deepseek-flash` is **not confirmed** by that record. It was **not re-run** during this
  acceptance.

---

## 5. Database, schema and Settings integrity

The production database was inspected read-only before and after the launch, from copies taken with
the WAL, never by opening the live file.

| Check | Before | After |
|---|---|---|
| `PRAGMA user_version` | **42** | **42** — no migration |
| `PRAGMA integrity_check` | `ok` | `ok` |
| `PRAGMA foreign_key_check` | 0 violations | 0 violations |
| User tables | 81 | 81 |
| Tables content-identical | — | **78 of 81** |

Only three tables changed, all application AI runtime state:

| Table | Change | Attribution |
|---|---|---|
| `ai_model_performance` | 4,324 → 4,329 (+5) | 3 health probes + the deliberate turn + one adjacent provider call (below) |
| `ai_telemetry` | 215 → 216 (+1) | the deliberate turn |
| `ai_conversations` | 13 → 13 (content only) | `default-main-chat` gained the one user/assistant pair |

Every business table is byte-identical, including `projects`, `tasks`, `notes`, `events`, `rfis`,
`change_orders`, `project_risks`, `project_submittals`, `transmittals`, all `coordination_*`,
`meeting_minutes`, `email_intel`, `communications`, `artifacts` / `artifact_revisions` /
`artifact_publications`, `agent_approvals`, `atlas_activity`, `atlas_action_proposals`,
`project_contacts`, `knowledge_bases` / `knowledge_base_documents`, `entity_links`,
`assistant_open_loops`, `scheduled_intents`, `app_state` and `settings`.

| Record | Count (unchanged) |
|---|---|
| Projects | 2 (1 active, 1 frozen) |
| Tasks / Notes / Events | 100 / 39 / 11 |
| RFIs / Change orders / Risks / Transmittals | 36 / 12 / 15 / 4 |
| Coordination milestones | 14 |
| Meeting minutes / Email intelligence | 8 / 19 |
| Communications | 137 |
| Contacts | 21 |
| Knowledge bases / documents | 6 / 124 |
| Work Products / revisions / publications | 0 / 0 / 0 |
| Atlas Activity / proposals / approvals | 71 / 17 / 0 |

Settings were unchanged (`settings` row byte-identical): `ai_provider = openrouter`,
`cloud_provider = deepseek`, `deepseek_model = deepseek-flash`, `foreground_model = qwen3.5:4b`,
`language = auto`, `theme = dark`. The durable autonomy record in `app_state` was unchanged:

```json
{"aiTrustLevel":"supervised","autonomousAgentEnabled":false,"inboxWatchEnabled":true,
 "calendarWatchEnabled":true}
```

No DPAPI or `.encryption_salt` operation was performed.

### The five new AI rows

| id | Provider / model | Type | Result |
|---|---|---|---|
| 4325 | llamacpp / `qwen3.5:4b` | chat | success, 7,049 ms — startup local health probe |
| 4326 | deepseek / `deepseek-flash` | chat | success, 1,186 ms, 7 tokens — header status-dot probe |
| 4327 | openrouter / `google/gemini-3.1-flash-lite` | chat | success, 1,161 ms, 3 tokens — header status-dot probe |
| 4328 | deepseek / `deepseek-flash` | stream_chat | success, 1,700 ms, 15,490 tokens, **$0.00151** — the deliberate read-only turn |
| 4329 | deepseek / `deepseek-flash` | chat | success, 2,459 ms, 1,121 tokens, **$0.00033** — see observation 4 |

Total estimated provider spend for the whole launch: **$0.00184**. No autonomous model call, write,
approval request, communication sync or proposal change occurred.

---

## 6. Unexpected observations

Recorded as observed; no cause is asserted where it was not established.

1. **The interface switched from English to Icelandic after Settings loaded.** The stored setting is
   `language = auto`; no language was selected or saved. This reproduces the same observation from
   the v3.79.35 first launch and is consistent with lazy locale initialisation rather than a Settings
   mutation (`settings` row byte-identical).
2. **Restored chat messages display the current clock.** The Atlas sidebar and Notebook chat show
   times of 22:58 / 22:59 for messages that were stored on 2026-10-23 at 10:42 and 10:44 (their
   conversation rows were not updated, and the stored message objects carry no per-message
   timestamp). The one genuinely new turn at 23:04 is correctly time-stamped. This is a display
   artefact on history without stored timestamps, not duplicate provider traffic.
3. **The header status briefly read "some systems offline" and later "all systems connected".**
   The two cloud probes and the local probe completed successfully (§5); the transient label was not
   reproduced after the probes settled.
4. **One additional DeepSeek `chat` call (1,121 tokens, $0.00033) followed the streamed turn by
   ~2.5 s.** The transcript shows exactly one user message and one assistant reply, so it is not a
   second visible turn. Its exact trigger was not established and is recorded rather than guessed.
5. No crash, fatal startup error, unexpected migration, Windows Application error or critical event
   occurred. The process remained responsive (480 handles, ~92 MB working set) and was left running.

---

## 7. Documentation and disposition

- This record; the v3.79.36 M0 hotfix report, the runtime/Phase C/offline-audit status lines, the
  implementation log, the app/build status headers, the backlog rows, the agent-instruction docs and
  the archived preflight records were reconciled to say: **v3.79.36 installed and first-launch
  accepted; Phase C M0 implemented; Phase C M1 and later planned; offline JARVIS and local-model
  benchmarking planned; automatic Playbooks remain quarantined.**
- The application was left installed, open and available for normal use.
- No source, binary, Setting, credential, salt, DPAPI state, monitoring state, register, document or
  Work Product was modified. No push was made.

### Remaining limitations (unchanged)

- Phase C M1 and later are **not implemented**; no proactive trigger calls `proposeJarvisWorkflow()`.
- Automatic Playbook execution remains quarantined; no redesigned scheduler exists.
- Offline JARVIS and local-model benchmarking remain planned.
- Workers are cloud-only; explicit Local mode refuses JARVIS; create-then-edit in one run is
  unsupported; a failed later action does not roll back an earlier applied action; a resumed run
  re-runs an interrupted synthesis; the run list is bounded at 20.
- The threshold-trigger Playbook route has no UI and is unit/source-proven only.
- `deepseek-flash` built-in tool calling is **not confirmed** by the stored 2026-10-22 compatibility
  record (agent tool use was reported as text actions).
- Telegram's chat *turn* still resolves the local backend and does not run the renderer claim check;
  its tool execution remains guarded through the renderer bridge.
- Unattended document creation remains uncertified without a configured fallback provider.
