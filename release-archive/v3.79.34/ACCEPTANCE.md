# v3.79.34 — first-launch acceptance evidence

**Build:** JARVIS Phase B, corrective approval state (binary built from source commit `796d44e`).
**Launch:** ONE normal launch through the existing Start Menu shortcut on 2026-10-22 at 21:45:25
local. No rebuild, no reinstall, no test data, no provider or permission changes.

Installed executable: `%LOCALAPPDATA%\Gunnars Notebook\gunnars-notebook.exe`
· 27,443,932 bytes · SHA-256
`2B929C5B1B24DF034F42F6D16C42F78CDF60DF3541ED41585922F20B8A0920CC`
· `FileVersion` / `ProductVersion` **3.79.34**.

The installed hash matches the authorized release hash. The archived standalone
binary is 27,443,932 bytes / SHA-256
`968AA126F51245D38BE6D24DFE224A9540405CCF679C63B9FB5A47E37B2D64C0`; it differs from
the installed bytes at exactly 3 bytes, offset **19,476,557–59**, the Tauri bundle
marker `__TAURI_BUNDLE_TYPE_VAR_UNK` (standalone) vs `…_NSS` (installed). The two
executables are otherwise byte-identical.

## 1. Runtime acceptance

| Check | Result |
|---|---|
| Boot log version | `[2026-10-22 21:45:25] Version: 3.79.34` |
| Executable identity | `FileVersion` / `ProductVersion` 3.79.34; registry `DisplayVersion` 3.79.34 |
| Installed SHA-256 | `2B929C5B1B24DF034F42F6D16C42F78CDF60DF3541ED41585922F20B8A0920CC` — matches authorization |
| Startup log | Session opened 21:45:25 and completed initialisation; no error, warning, fatal, panic or migration line |
| Pages loaded | Dashboard, Projects (2 projects: 1 active, 1 frozen), Tasks (34 of 100 shown; 66 parked items set aside), Notebook (6 notebooks, documents, Notebook Chat / Notebook Atlas), Global Atlas (cloud AI live; DeepSeek Direct), Settings (AI & Models, Infrastructure), Automations (quarantined; 0 of 0) |
| Registers | RFI Log loaded with existing data (36 RFIs; 35 set aside with the frozen project); other register counts unchanged |
| Work Products | Notebook “Vinnslur” tab loaded; empty state (`Engar vinnslur í þessu verkefni ennþá`), matching 0 artifacts before and after |
| Data integrity | `PRAGMA user_version = 42`; `quick_check = ok`; `foreign_key_check` empty; 82 tables (incl. `sqlite_sequence`) before and after |
| Record counts | projects 2 · tasks 100 · notes 39 · events 11 · RFIs 36 · change orders 12 · transmittals 4 · risks 15 · contacts 21 · coordination milestones 14 · knowledge bases 6 · documents 124 · communications 137 · proposals 17 · open loops 7 · memory 3 · activity 71 · app_state 9 · settings 1 — unchanged |
| Settings | Single settings row unchanged (`updated_at` 2026-10-22 01:01:54); AI provider `openrouter`, cloud provider `deepseek`, model `deepseek-flash` |
| DeepSeek Direct | Configured and available; Settings capability card “Tenging í lagi — verkfærakall staðfest”; a DeepSeek health probe at 21:46:29 succeeded (6 tokens, $0) |
| Proactive monitoring | Persisted `autonomousAgentEnabled = false`; Settings shows the master switch OFF. Inbox/calendar watcher flags remain as the user stored them (ON), but the loop is disabled, so no watcher is polled |
| JARVIS panel | Component is mounted in the Global Atlas chat and renders only while a run exists; no run exists in `app_state` (`gunnars_notebook_jarvis_runs` absent), so no panel is displayed. Feature presence is established by binary/frontend identity and the existing isolated native acceptance (below) |
| Approval / workflow surfaces | Existing ApprovalCard, workflow controls and status displays loaded; `agent_approvals = 0`; no pending card |
| Playbooks / autonomy | Automations shows the automatic-execution quarantine notice and 0 of 0; no playbook or rule ran. `agent_action_log` newest row 2026-10-21 18:36:51; `atlas_activity` 71 (newest 2026-10-21 18:36:41); newest proposal 2026-10-21 18:36:41 — nothing new after launch |
| Background AI | Three provider health probes only, all successful and $0: local qwen3.5:4b 21:45:30 (1.69 s), DeepSeek 21:46:29 (6 tokens), OpenRouter/Gemini 21:47:43 (2 tokens). No autonomous planning, tool call, proposal or write |

Non-blocking observations: the existing Morning Brief card renders stored
briefing state older than this launch and displays its stored Markdown literally
(`##`, `**`) — a pre-existing rendering issue also observed in v3.79.33; stored
Atlas conversation history and existing pending communication proposals are
displayed as before. Neither created a row. The Dashboard autonomous panel
reports `Stöðvað` (stopped) with the master switch OFF.

## 2. JARVIS smoke verification (source/binary identity + prior native acceptance)

No workflow was started and no provider benchmark was run in this task.

| Required capability | Evidence |
|---|---|
| Direct / sequential / parallel planning | `plan.ts`: an ordinary chat turn is answered directly and bypasses the planner (native scenario A); a workflow plan is sequential or parallel (`jarvisModeFor`); the `mode` union retains `direct`. Included in the v3.79.34 build; the built frontend bundle contains the JARVIS runtime |
| Maximum three read-only workers | `JARVIS_LIMITS.maxWorkers = 3` and `JARVIS_LIMITS.maxAnalysisSteps = 3` in `types.ts`; workers have no tools, executor, approval path or write credential |
| Durable run storage and restart recovery | `store.ts` → one `app_state` document (`gunnars_notebook_jarvis_runs`); `recoverJarvisRunsOnBoot`; no SQLite migration |
| Pause / Resume / Cancel | `engine.ts` `pause`, `resume`, `cancel`; `JarvisWorkflowPanel` controls; cancellation removes a pending approval card |
| Parent-only writes | `engine.ts` executes actions through the ONE `toolExecutor.execute`; workers are read-only |
| Existing human approval reconciliation | `approvalBridge.ts` + `engine.reconcileApproval`; verification against the persisted publication; idempotent, never re-executes the tool |
| Independence from proactive monitoring | `index.ts` documents and implements boot independent of `autonomousAgentEnabled`; native scenario L (proactive OFF → JARVIS completed) and M (auto-pause does not cancel JARVIS) |

**Prior isolated native acceptance:** `.e2e-tauri/atlas-jarvis-phase-b.mjs` ran against
this exact build (standalone binary SHA-256 `968AA126…D64C0`; installed bytes differ
only by the bundle marker) on an isolated database with a deterministic provider:
**39 checks passed, 0 failed**, including concurrent workers (`maxConcurrent: 3`),
dependency order, restart/resume, cancel, frozen-project refusal, approval
lifecycle (approve, reject, cancel-while-waiting, restart-while-waiting) and
duplicate-callback safety. See
`docs/ATLAS_JARVIS_PHASE_B_RELEASE.md` §4.

**Not verified here:** live multi-worker provider performance and cost. That remains
unmeasured for Phase B; the earlier six-dimension provider comparison was on
v3.79.31 and did not exercise this engine.

## 3. Safety

No production project/document/register write. No provider, autonomy or permission
setting changed. No benchmark and no expensive provider test. No DPAPI,
`.encryption_salt` or credential operation. No process termination, rebuild or
reinstall. All rollback backups and release archives preserved.

## 4. Post-install live acceptance (2026-10-23)

The §2 "not verified here" statement describes the first-launch task only. A separate, bounded,
read-only live acceptance was run later on this same installed build:

- **ONE** JARVIS workflow, three read-only analysis workers, synthetic project and isolated DB.
- **Infrastructure PASS / model-quality PASS.** 3/3 intended workers on
  `https://api.deepseek.com/chat/completions` (`deepseek-flash`); peak 3 concurrent; fair
  end-to-end 2.496×; 5 completion requests; 9,698 input / 11,423 completion tokens (4,138
  reasoning); estimated **$0.01661**; 15/15 expected findings, 2/2 contradictions, 6/6 synthesis
  coverage; no production DB, WAL or WebView2-profile writes; zero action steps.
- One a3/M3 attempt was cut off mid-JSON after 1,533 of 2,624 completion tokens went to reasoning;
  the engine's bounded retry parsed and completed the step. This is recorded as a reliability
  limitation with a focused proposed correction (not applied). No application code, build,
  installer or release was changed.
- Evidence: [`docs/ATLAS_JARVIS_LIVE_DEEPSEEK_ACCEPTANCE.md`](../../docs/ATLAS_JARVIS_LIVE_DEEPSEEK_ACCEPTANCE.md).
  The exact stored report from this run is preserved beside this file as
  [`atlas-jarvis-live-deepseek-report-baseline.json`](atlas-jarvis-live-deepseek-report-baseline.json);
  `.e2e-tauri/atlas-jarvis-live-deepseek-report.json` is overwritten by each subsequent candidate run
  and now holds the v3.79.35 candidate evidence.
