# Atlas JARVIS Phase B — release evidence (v3.79.34) and v3.79.35 worker-reliability patch

**Status:** v3.79.34 Phase B was rebuilt, acceptance-tested, **installed 2026-10-22 and
first-launched successfully (FIRST LAUNCH PASS)**; its post-install live three-worker acceptance
passed on 2026-10-23. **v3.79.35 is the current installed release** (installed 2026-10-23, FIRST
LAUNCH PASS). **NOT pushed.** Release publication is the local `release-archive/v3.79.34/` and
`release-archive/v3.79.35/`; Git push still requires separate authorization.

**Superseded artifacts:** both earlier builds of this candidate are **superseded** and must not be
installed. They are retained only as build history.

| Superseded build | Binary | Installer |
|---|---|---|
| First build | 27,442,908 bytes / `78085487382FAAAFCBA7301B27BCDA41E7E79F847EFDD4843ABCED4E6B987C33` | 9,376,299 bytes / `CF0E5D10620283ACA6BE1C1DA5AF6A0BAC26543313293AC801F669637152862F` |
| Intermediate corrective rebuild | 27,444,444 bytes / `00DB37E3A2DF90613F8210364236D69FE31056B31AB8883E1F4C0FCEF1F6DDCD` | 9,378,513 bytes / `8DA169CF3EAE1B733BE8A9263E3099CE3C719AF1B20BA7E6541FB3915951CF30` |

**Contract:** [ATLAS_JARVIS_PHASE_B.md](ATLAS_JARVIS_PHASE_B.md)
**Phase A record:** [ATLAS_JARVIS_FOUNDATION.md](ATLAS_JARVIS_FOUNDATION.md) §15
**Installed release:** v3.79.35 since 2026-10-23 10:36 local (v3.79.34 superseded; v3.79.33
corrective historical). First-launch acceptance:
[`GUNNARS_NOTEBOOK_V3_79_35_FIRST_LAUNCH.md`](GUNNARS_NOTEBOOK_V3_79_35_FIRST_LAUNCH.md) and
[`release-archive/v3.79.35/ACCEPTANCE.md`](../release-archive/v3.79.35/ACCEPTANCE.md).

---

## 1. Build manifest

| Item | Value |
|---|---|
| Version | `3.79.34` in `package.json`, `src-tauri/Cargo.toml`, `src-tauri/tauri.conf.json` |
| Rust target | `x86_64-pc-windows-gnu` (MSYS2 MingW64) |
| Build command | `powershell -NoProfile -ExecutionPolicy Bypass -File build.ps1` |
| Application binary | `src-tauri/target/x86_64-pc-windows-gnu/release/gunnars-notebook.exe` |
| Binary size | **27,443,932 bytes** |
| Binary SHA-256 | **`968AA126F51245D38BE6D24DFE224A9540405CCF679C63B9FB5A47E37B2D64C0`** |
| NSIS installer | `src-tauri/target/x86_64-pc-windows-gnu/release/bundle/nsis/Gunnars Notebook_3.79.34_x64-setup.exe` |
| Installer size | **9,378,236 bytes** |
| Installer SHA-256 | **`ABD1BCF2DA8B5CD615BB6F6676772A26C8BDDC20912525D88D518ED97C9316CB`** |
| Built (local) | 2026-10-22 21:09 local time |
| Local commits | corrective implementation **`796d44e`**; earlier Phase B commits `ebf0c2d`, `9d42768`; preflight documentation baseline **`192adce`** (this correction commit follows) |

No installer was run. No existing installation was modified. No live database was opened or
migrated by the build or the acceptance harness.

---

## 2. Architecture delivered

One workflow interface, `src/renderer/lib/jarvis/`, over the existing runtime:

- `plan.ts` — deterministic plan. An ordinary chat turn is answered directly and bypasses the
  planner; a workflow plan is sequential or parallel. Dependencies, permitted tools, project
  scope, evidence requirement and hard limits are settled here; cycle detection is iterative
  (Kahn), and a plan is re-validated on load.
- `worker.ts` — bounded read-only cloud worker. No tools, executor, approval or write
  credential. Strict JSON findings; every source id and every quote is validated against the
  exact source set supplied by the parent. One bounded retry.
- `synthesis.ts` — one parent call. It may write only CONTENT for app-settled action steps.
  Unknown step ids, project ids, tool names and unverifiable citations are dropped.
- `engine.ts` — concurrency (max 3), dependency scheduling, checkpoints, pause/resume/cancel,
  parent-only action execution through `toolExecutor`, `wasApplied()` + read-back, and
  authority/envelope derived from the ORIGINAL user request.
- `store.ts` — one `app_state` document (`gunnars_notebook_jarvis_runs`), restart recovery.
  **No SQLite migration.**
- `startBridge.ts` — one-way bridge so the executor can start a run without the engine
  importing the executor in reverse.
- `index.ts` — boot recovery/supervision, chat trigger, tool start, proactive proposal hook.
- `useJarvisStore.ts` + `JarvisWorkflowPanel.tsx` — the one progress surface.

No second assistant, agent framework, tool executor, approval queue, scheduler or memory
subsystem was added.

---

## 2b. Corrective release — approval state is verified, not assumed

The first `3.79.34` native run showed the publication completing through the existing
`ApprovalCard` while the JARVIS run stayed `awaiting_approval`. The approval and the workflow
were two state machines with no return path. This build closes that gap without adding a second
approval mechanism:

- `src/renderer/lib/jarvis/approvalBridge.ts` is a one-way result notification from the ONE
  approval execution/rejection path. It executes nothing.
- `JarvisEngine.reconcileApproval()` verifies the persisted publication against the revision
  and time the card was raised, then completes the step; an unverifiable execution fails.
- Rejection, cancellation and a vanished approval stop the run truthfully.
- Boot recovery and the minute heartbeat run `reconcileAwaitingApprovals()`, so a restart
  cannot leave a resolved run waiting and a genuine pending request keeps waiting.
- Reconciliation is idempotent: duplicate callbacks, heartbeats and restarts cannot repeat the
  write. The one-shot `HumanApprovalGrant` remains the execution boundary.
- Cancel removes a waiting card from the queue and the UI, but records an already-applied
  publication instead of claiming nothing happened.

Durability adds only optional fields on the existing durable action record
(`approvalRequestedAt`, `approvalTargetRevisionId`). **No schema migration and no new table.**

---

## 3. Gates executed

| Gate | Command | Result |
|---|---|---|
| TypeScript | `npx tsc --noEmit` | **0 errors** |
| Full unit suite | `npm run test` | **416 files passed / 15 skipped; 7,220 tests passed / 22 skipped** |
| JARVIS suite | `npx vitest run src/renderer/tests/jarvisPhaseB.test.ts` | **25/25** |
| Rust | `cargo test --manifest-path src-tauri/Cargo.toml -- --skip export_bindings --test-threads=1` (MSYS2 PATH) | **548 passed; 0 failed; 10 ignored; 59 filtered** |
| ESLint (changed files) | `npx eslint …` | **0 errors** (warnings are the repository's standing `no-explicit-any` set) |
| PowerShell lint | `npm run lint:ps1` | **19 scripts clean** |
| Native Phase B | `node .e2e-tauri/atlas-jarvis-phase-b.mjs` | **39 checks passed, 0 failed** |
| Native smoke regression | `node .e2e-tauri/smoke.mjs` | **PASSED** |
| Native Phase A auto-pause regression | `node .e2e-tauri/atlas-auto-pause.mjs` | **18/18 PASSED** |

The native Phase B harness uses an isolated `GUNNARS_DB_PATH`, the built binary, the real
chat control, the real `start_jarvis_workflow` tool, the real executor and real SQLite. The
model is a deterministic local fake; no provider key or real project data was used.

---

## 4. Scenario evidence (A–N)

| Scenario | Observed |
|---|---|
| A — simple chat is direct | A plain chat turn completed and created **no** `[data-jarvis-panel]`; the workflow path was not entered. |
| B — valid dependency plan | Panel reached `completed`, progress **100%**; three analysis workers + synthesis + one action. |
| C — three concurrent workers | Deterministic provider measured **`maxConcurrent: 3`**. |
| D — dependent order | Every worker request ended before synthesis started; the artifact action ran after synthesis. |
| E — workers cannot write / scope | The only executor call was the parent's action. No worker prompt contained the other project's task title. |
| F — separate documents, combined answer | Each worker prompt contained exactly one of the three document markers. The final answer carried a verified `[id:…]` citation. |
| G — create then revise | One Work Product created; a second run revised the **same** document to **revision 2** and changed its title. |
| H — pause/restart/resume | Paused during synthesis with all three worker results preserved. After a real process restart the run was restored `paused`; Resume completed it with **3** total worker calls (no rerun) and one extra synthesis attempt. |
| I — cancel | Run reached `cancelled`; artifacts **1 → 1** (nothing written). |
| J — approval lifecycle | Run reached `awaiting_approval`; the existing `ApprovalCard` rendered; publications **before = after** until the click. After approval the publication was filed **once**, read back from the document record, the action step became `completed` and the run reached `completed`. The card was removed. A further 1.5 s produced no second publication. |
| J2 — rejection | A fresh unpublished document waited on the card; rejection moved the run to `cancelled`, published nothing, and removed the card. |
| J3 — cancel while waiting | Cancel moved the run to `cancelled`, published nothing, and removed the pending card. |
| J4 — restart while waiting | The run and its card survived a real process restart still `awaiting_approval`; approving after the restart published exactly once and completed the run. |
| K — frozen project | Run `failed`; artifact count unchanged; no write. |
| L — proactive OFF | `autonomousAgentEnabled = false`; JARVIS completed normally. |
| M — auto-pause independence | With proactive monitoring ON, an operator chat turn paused the proactive loop; the JARVIS run remained `running` and then completed. |
| N — worker failure | One worker failed (synthetic 500); the run `failed`; **no action and no document**; the failure is shown on the surface. |

### Measured concurrency

Identical synthetic workload: three workers, each given the **same** deterministic provider
delay of **500 ms** (`POST /__test__/jarvis-config { workerDelayMs: 500 }`).

- observed `maxConcurrent`: **3**
- worker wall span (first start → last end): **515 ms**
- worker busy time (the sum of the three requests): **1,542 ms**
- end-to-end from chat send to completed panel: **1,093 ms**
- a strictly sequential schedule would spend **≥1,542 ms** in worker time alone before
  synthesis or action time
- synthesis started only after the last worker ended (D-order)

This is the release's measured concurrency improvement: the three workers overlapped into a
515 ms span instead of 1,542 ms of serial worker time. It is a bounded deterministic
measurement of orchestration overlap, not a benchmark of provider throughput.

---

## 5. Durability and recovery evidence

- The run document is one `app_state` value; every checkpoint is a whole-document replace
  serialised through one write chain.
- A real process restart (scenario H) restored the paused run with all three completed worker
  results. Resume did not re-run any worker and re-ran only the interrupted synthesis.
- Restart recovery unit tests additionally prove:
  - analysis/synthesis `running` â†’ `pending` (retryable),
  - action `running` â†’ `failed` with the explicit "NOT retried automatically" reason,
  - `awaiting_approval` is reconciled against the persisted publication (completes when the
    result exists, keeps waiting for a genuine request, stops truthfully when it vanished),
  - completed findings and usage survive serialise/load,
  - a tampered stored plan is rejected and never executed.
- Approval reconciliation is idempotent and is also run on the existing minute heartbeat, so a
  resolution that happened in another surface cannot leave a run waiting.
- A create task executed once; re-driving the completed run produced no second call.
- A plan is validated before execution and on load.

---

## 6. Safety guarantees exercised

- **Only the parent writes.** Workers have no tools; the fake worker output was data only.
- **References verified.** Fabricated source ids and absent quotes are dropped in unit tests;
  the native harness's F-answer failed against an invented `[id:a1]` and passed only after
  the fake provider cited a real supplied source — the guard is live.
- **Authority from the original request**, not from findings: the action context carried the
  original goal and a mutation authority; the executor still applied the envelope, lifecycle,
  approval and read-back.
- **Frozen project** refused the action.
- **Publication** waited on the existing `ApprovalCard`; nothing was filed before the click.
  The approved execution was verified on the document record before the step completed, and a
  duplicate callback did not publish again.
- **Rejection, cancellation and restart** while waiting were each exercised natively: rejection
  and cancellation wrote nothing and removed the card; a restart preserved the genuine pending
  decision and approving it afterwards published exactly once.
- **Cancel** prevented the write and, in unit tests, removes a pending approval row/card (an
  approval is an execution path).
- **Partial failure**: a failed worker withholds every action; the partial synthesis remains
  as information (unit test).

---

## 7. Documentation updated

- `AGENTS.md` / `CLAUDE.md` / `GEMINI.md` — Phase B section, rules, key files, limitations.
- `docs/ATLAS_JARVIS_FOUNDATION.md` — §15 and the tier wording.
- `docs/ATLAS_JARVIS_PHASE_B.md` — full contract, worker permissions, durability, recovery,
  cancellation, budgets, approvals (including the corrective approval-state reconciliation),
  tests, limitations, roadmap.
- `docs/ATLAS_JARVIS_PHASE_B_RELEASE.md` — this report: superseded artifacts, new hashes and
  the corrective evidence.
- `docs/ATLAS_RUNTIME_CURRENT_STATE.md` — §0a and §25 (installed release, first launch PASS).
- `docs/BUILD_STATUS.md` and `docs/APP_STATUS.md` — v3.79.34 installed sections and first-launch record.
- `README.md` — installed-vs-candidate status and reading order.

---

## 8. Known limitations

See `ATLAS_JARVIS_PHASE_B.md` §11. The load-bearing ones:

1. no proactive trigger is wired; `proposeJarvisWorkflow()` creates a paused proposal only;
2. workers are cloud-only (explicit Local refuses);
3. create-then-edit in one run is unsupported — revise as a second run;
4. no workflow-level rollback;
5. a resumed run re-runs an interrupted synthesis;
6. a failed worker withholds actions (partial synthesis shown as information);
7. the run list is bounded at 20;
8. approval resolution is verified from the persisted publication record; if that record cannot
   be read (for example the artifact was deleted), the run fails truthfully instead of
   completing. A run stored by a pre-corrective build has no target-revision/time hint and its
   reconciliation falls back to a publication of the same revision;
9. native timeout recovery is unit-tested, not exercised as a 90-second native wait.

---

## 9. Installation / publication status

- **Installed:** **yes** — v3.79.34 since 2026-10-22 21:45 local; first launch **PASS**. The
  previous v3.79.33 corrective is superseded.
- **Git commits:** local commits recorded below; **no push** (the repository's post-commit
  push hook was disabled for every commit command, and no remote operation was performed).
- **Release publication/archiving:** local `release-archive/v3.79.34/` holds the installer, the
  standalone binary, `ACCEPTANCE.md` and `RELEASE_MANIFEST.md`; both archived artifacts were
  re-hashed after copying and match.
- **Live database:** first launch opened the production database as normal — schema v42,
  `quick_check=ok`, 82 tables, every project/register/document/Work Product/settings count
  unchanged, and no migration. The native acceptance used an isolated `GUNNARS_DB_PATH`.
- **Credentials:** no key was read, exported, copied or logged by the operator. The native
  harness pointed the app at a local fake OpenAI-compatible endpoint with a synthetic key; first
  launch used the configured provider only for the app's own $0 health probes.

Initial implementation commit: **`ebf0c2d`** — `feat(atlas): JARVIS Phase B multi-worker
engine and durable supervised workflows`. Heartbeat implementation commit: **`9d42768`** —
`fix(atlas): run JARVIS supervision on the existing minute heartbeat`. Corrective approval-state
commit (the source of the binary/manifest above): **`796d44e`** —
`fix(atlas): reconcile JARVIS approval state with the persisted result`. Documentation commits:
**`192adce`**, **`940b1f7`**, **`ce8450d`**. None of these commits was pushed, and the
repository's post-commit push hook was disabled for every commit command.

---

## 10. Final release preflight (2026-10-22)

Focused, read-only preflight of the final source and artifacts, performed **before** installation.
No project, document or register was modified by the preflight.

| Gate | Result |
|---|---|
| Preflight baseline | `192adce` (documentation) on top of `796d44e`; `ebf0c2d` and `9d42768` are ancestors; Phase A commits `d6e7454` / `84fc2e8` are ancestors; the documentation-only correction commit is a child |
| Version declarations | `package.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, `src-tauri/tauri.conf.json`, and both artifact `FileVersion` / `ProductVersion` = **3.79.34** |
| NSIS installer | **9,378,236 bytes** · SHA-256 `ABD1BCF2DA8B5CD615BB6F6676772A26C8BDDC20912525D88D518ED97C9316CB` (64 hex characters, matches) |
| Standalone binary | **27,443,932 bytes** · SHA-256 `968AA126F51245D38BE6D24DFE224A9540405CCF679C63B9FB5A47E37B2D64C0` (64 hex characters, matches) |
| Superseded candidates | Both earlier v3.79.34 builds remain explicitly marked superseded above and in `BUILD_STATUS.md`; neither is installable |
| Installed base | v3.79.33 corrective, executable 27,426,101 bytes / `36ABF5E45980281F6EC75272B6EADFEE36ECDE8971020CDDDF3ACF01F17A7035`; FileVersion/ProductVersion and registry `DisplayVersion` 3.79.33 |
| Database compatibility | Live database `user_version = 42`, `quick_check = ok`, 82 tables, WAL. Phase B adds only the `app_state` document `gunnars_notebook_jarvis_runs`; no SQLite migration or schema change |
| Rollback backup | `release-archive/rollback-v3.79.33-before-v3.79.34-20261022-212626/` — 1,462 manifest entries, 0 re-hash or source mismatches; earlier rollback backups and release archives preserved |
| Architecture review | Phase A auto-pause files unchanged; no Rust source or provider transport changed; one `toolExecutor` and one approval queue; read-only workers; durable checkpoints; parent-only writes with read-back; verified approval reconciliation; idempotent recovery; frozen/closed refusal; proactive-toggle independence; Playbooks still quarantined |
| Phase C | **Not implemented.** Remaining roadmap: proactive trigger (paused proposal only), broader action composition, optional run-history archival |

The preflight also corrected documentation-only staleness (local-commit wording, worker
provider wording, and an explicit Phase C/roadmap statement). No binary was rebuilt for these
changes. The final artifacts remain under
`src-tauri/target/x86_64-pc-windows-gnu/release/`; the candidate was subsequently installed and
first-launched under separate authorization (see §11).

---

## 11. Installation and first-launch acceptance (2026-10-22)

ONE controlled current-user NSIS installation (no elevation, no automatic launch) followed by ONE
normal launch through the existing Start Menu shortcut at 21:45 local.

| Item | Observed |
|---|---|
| Installed executable | 27,443,932 bytes · SHA-256 `2B929C5B1B24DF034F42F6D16C42F78CDF60DF3541ED41585922F20B8A0920CC` · FileVersion/ProductVersion/registry 3.79.34 |
| Provenance | Installed bytes equal the archived standalone binary except 3 bytes at offset 19,476,557–59 (`__TAURI_BUNDLE_TYPE_VAR_NSS` vs `…_UNK`); installer `ABD1BCF2…C9316CB` |
| Boot | `Version: 3.79.34`; no error, warning, fatal or migration line |
| Pages | Dashboard, Projects, Tasks, Notebook + Notebook Chat / Notebook Atlas, Work Products, Global Atlas, Settings, Automations, RFI Log all loaded |
| Schema / integrity | `user_version = 42`; `quick_check = ok`; `foreign_key_check` empty; 82 tables; no migration |
| Data / settings | All project/register/document/Work Products counts unchanged; settings row unchanged; `openrouter` / `deepseek` / `deepseek-flash` |
| Proactive state | Master switch **OFF** retained; watchers unchanged but not polled; Playbooks quarantined; no autonomous writes |
| JARVIS | Present in the installed build; **no run started**, so the panel renders nothing. Native acceptance on the same build: **39/39** |
| Background AI | Three $0 provider health probes only; no new `agent_action_log`, `atlas_activity`, `communications` or proposal rows |

**Launch-time not verified:** this release task did not run a live multi-worker workflow; the
first-launch record above is unchanged. **Post-install live acceptance (2026-10-23): PASS** — one
isolated, read-only three-worker workflow on this installed build, live DeepSeek Direct: 3/3
workers on `deepseek-flash`, peak 3 concurrent, 2.496× fair end-to-end, 5 completion requests,
estimated **$0.01661**, 15/15 expected findings, 2/2 contradictions, 6/6 synthesis coverage, no
production writes. One bounded a3 retry (reasoning consumed the shared completion budget) is
recorded as a reliability limitation with a focused correction that was not applied in v3.79.34;
it is implemented and verified in v3.79.35, which is the current installed release (2026-10-23 —
§12). Phase C remains unimplemented; it is unblocked for its planned paused-proposal scope.
Full evidence: [`release-archive/v3.79.34/ACCEPTANCE.md`](../release-archive/v3.79.34/ACCEPTANCE.md),
[`ATLAS_JARVIS_LIVE_DEEPSEEK_ACCEPTANCE.md`](ATLAS_JARVIS_LIVE_DEEPSEEK_ACCEPTANCE.md).

---

## 12. Patch release v3.79.35 (installed 2026-10-23; first launch PASS)

The v3.79.34 live evidence above is historical and unchanged. The worker reliability correction it
recorded is now implemented in source as **v3.79.35**:

- `JarvisWorkerMode` (`extraction` | `analysis`) is app-decided by the planner; pure extraction
  resolves to thinking disabled where the route supports it (DeepSeek Direct), while analysis and
  parent synthesis keep their existing reasoning profile.
- The worker's visible JSON allowance is **2,400** tokens (the reasoning reserve is added on top at
  the provider boundary); a truncated reply is classified by `finish_reason: "length"` or an
  unclosed JSON object, and the single bounded retry escalates to at most **4,096** visible tokens
  with a compact-output instruction. At the ceiling the failure is named, never looped.
- Each analysis step records `workerMode`, `reasoningMode`, `reasoningTokens`, `parseFailures`,
  `truncatedAttempts` and `retries`; run usage aggregates reasoning tokens.

**Native build and native acceptance (verified).** Windows GNU release build 3.79.35:
`gunnars-notebook.exe` **27,443,905 bytes**, SHA-256
`06F8D4E144C8FDBE44950C9657DA0BEFCE972497B658F2D6D09EFA1C51FBD4FA`; NSIS installer
`Gunnars Notebook_3.79.35_x64-setup.exe` **9,377,113 bytes**, SHA-256
`D8421C91D6BEB03992F79373087DCF56583FA9F7DBE29CEAEB84546BCD0B6A02`. `smoke.mjs` passed on the
built binary; `.e2e-tauri/atlas-jarvis-phase-b.mjs` passed every scenario A–N (approvals, worker
isolation, pause/resume/cancel, restart recovery, frozen project, duplicate-callback safety and
worker failure unchanged).

**Live DeepSeek Direct acceptance (2026-10-23, final build binary).** ONE bounded three-worker
workflow on the same synthetic ground truth as the v3.79.34 run. Request bodies proved
`thinking: {type:'disabled'}`, no `reasoning_effort`, `max_tokens` 2,400 on all 3 workers;
parent synthesis unchanged (`thinking: enabled`, `reasoning_effort: low`, `max_tokens` 3,224).
Result: **4 completion requests, 0 retries, 0 truncated attempts, 0 parse failures**, every
`finish_reason: stop`; 7,922 input / 4,942 output tokens (576 reasoning, all synthesis);
estimated **$0.008300**; total workflow wall **19.8 s**; peak concurrency 3 with a fair
end-to-end ratio of **2.70**. Quality on the unchanged ground truth: **15/15** findings cited,
**2/2** contradictions, **4/4** follow-up actions, **6/6** synthesis coverage; 24 validated
findings and 24 references verified / 0 rejected. Production database and WAL byte-identical,
production WebView2 profile untouched, isolated register counts unchanged, zero action steps,
decoy project never reached a worker.

**Comparison (separate runs, not a controlled simultaneous experiment).** v3.79.34: 5 requests,
9,698 / 11,423 tokens, $0.01661, 53.4 s workflow wall (9.5 s workers + 12.4 s retry, 23.2 s
synthesis), one truncated extraction attempt. v3.79.35: 4 requests, $0.008300, 19.8 s workflow
wall, 5.3 s workers, 11.2 s synthesis, no truncation, same 15/15 quality. No ground truth or
source-evidence validation was relaxed.

**Installation and first launch (2026-10-23).** ONE current-user NSIS installation (no elevation,
no automatic launch), then one normal launch through the existing Start Menu shortcut at 10:36
local. Installed executable 27,443,905 bytes / SHA-256
`1C732B777CF8B615C860344D856A33E9B939155F4156553B6918801CB99A6F50`; the archived standalone
binary differs only at the three-byte Tauri bundle marker. Boot reported `Version: 3.79.35`;
schema v42, `integrity_check=ok`, 82 tables, 0 foreign-key violations. 78 of 82 tables were
byte-identical; only `ai_conversations`, `ai_model_performance`, `ai_telemetry` and
`sqlite_sequence` changed (three startup health probes and the deliberate read-only chat turns).
Project/register/document/Work Product/settings counts were unchanged; proactive monitoring was
OFF; Playbooks remained quarantined; no workflow was started and no synthetic Work Product was
created. Full record:
[`GUNNARS_NOTEBOOK_V3_79_35_FIRST_LAUNCH.md`](GUNNARS_NOTEBOOK_V3_79_35_FIRST_LAUNCH.md) and
[`release-archive/v3.79.35/ACCEPTANCE.md`](../release-archive/v3.79.35/ACCEPTANCE.md).

**Status:** version fields are 3.79.35; **installed and first-launch accepted 2026-10-23; not
pushed.** v3.79.34 is historical. Unit evidence:
`src/renderer/tests/jarvisWorkerReliability.test.ts` (16 cases) and `jarvisPhaseB.test.ts`
(25 cases). Live evidence:
[`ATLAS_JARVIS_LIVE_DEEPSEEK_ACCEPTANCE.md`](ATLAS_JARVIS_LIVE_DEEPSEEK_ACCEPTANCE.md) and
`.e2e-tauri/atlas-jarvis-live-deepseek-report.json`.

---

**Fourth-gate note (2026-10-24, development tree).** The third independent
review's Notebook prompt-authority BLOCKER and restored-state findings are
addressed in
[`ATLAS_OFFLINE_JARVIS_FOURTH_GATE_REMEDIATION.md`](ATLAS_OFFLINE_JARVIS_FOURTH_GATE_REMEDIATION.md).
Installed production remains v3.79.36; this work is not installed, launched,
native/live accepted or pushed. No independent PASS is claimed.

---

**Fifth-gate note (2026-10-24, development tree).** The fourth independent review
returned FAIL with three authority-provenance BLOCKERS (trusted typed turn
reparsing, Global Atlas vision provenance, Notebook Extract Tasks provenance) and
a HIGH restored completed-action attribution defect. The fixes and evidence are
in
[`ATLAS_OFFLINE_JARVIS_FIFTH_GATE_REMEDIATION.md`](ATLAS_OFFLINE_JARVIS_FIFTH_GATE_REMEDIATION.md);
the review verdict is preserved in
[`ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL_4.md`](ATLAS_OFFLINE_JARVIS_SECURITY_REVIEW_FAIL_4.md).
Installed production remains v3.79.36; this work is not installed, launched,
native/live accepted or pushed. No independent PASS is claimed.
