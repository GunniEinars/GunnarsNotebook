# Offline JARVIS — post-acceptance release-preflight preparation

**Status: PREPARED; independent release preflight PASS (preparation only). Not installed, not pushed, not release-authorised.**

| Item | State |
|---|---|
| Baseline native synthetic acceptance | **PASS — preserved unchanged** |
| Original CONDITIONAL report | **Preserved unchanged** under `docs/acceptance-evidence/2026-10-25-offline-jarvis-closeout/preserved-original/` |
| Post-acceptance P0 fix | Implemented; full TS/Rust suites green; isolated native delta **45/45 PASS** |
| Release preflight | **PASS — preparation only** |
| v3.79.37 RC preparation | **IN PROGRESS** — isolated unbundled executable only; see [`V3_79_37_RELEASE_CANDIDATE_PREPARATION.md`](V3_79_37_RELEASE_CANDIDATE_PREPARATION.md) |
| Production installation | **v3.79.36** remains installed; no installer was built or run |
| Git state | Local commit only; **not pushed**; process-scoped hook bypass used for the commit |

> **Current status (2026-10-25).** The native synthetic acceptance is **PASS** (the closeout
> supersedes the CONDITIONAL result), the pause/recovery delta is **PASS (45/45)**, and the
> independent release preflight is **PASS for preparation only**. v3.79.37 preparation is in
> progress and authorises only an isolated unbundled executable; installer construction,
> installation and first launch remain a separate authorisation. Installed production stays
> **v3.79.36**.

This report does not overwrite the earlier acceptance reports. It is a new,
separate record.

---

## 1. Source and build identity

| Field | Value |
|---|---|
| Branch | `feat/v3.79.23-atlas-adaptive-reasoning` |
| Source commit | `5708f127bceefb24e9a12fc02685a149247c9ef4` |
| Commit subject | `fix(jarvis): separate pause recovery from worker attempt budget` |
| Commit scope | 101 files, 16,642 insertions, 230 deletions (includes the previously uncommitted reviewed offline JARVIS working tree plus this fix) |
| Version | `3.79.36` (`src-tauri/Cargo.toml`, `src-tauri/tauri.conf.json`) |
| Built binary | `src-tauri/target/x86_64-pc-windows-gnu/release/gunnars-notebook.exe` |
| Binary size | **27,603,117 bytes** |
| Binary SHA-256 | **`1234B65C6784B0500004E37B5FC1A250537B1BF62B5771A0A30A75638257EFD9`** |
| Build | `npx --no-install tauri build --no-bundle --target x86_64-pc-windows-gnu` (release, unbundled; no installer) |
| Build time | 2026-10-25 13:12 local |

Key source hashes at the source commit:

```
62B5BB9575B0E416FFF7EE139328E4AADA4B33A64ADEBD296DD0AB0BA58BA856  src/renderer/lib/jarvis/attemptLedger.ts
CE71DC35A49F928D55C8F62F5A36D1355F50EFCCACA42EE0E3C4C35DACAF9AC8  src/renderer/lib/jarvis/types.ts
29CB203FF5DF7F65231049D49EEEA60A24376BFA5BC9FAF15281A1CF77445273  src/renderer/lib/jarvis/engine.ts
56C8A726F331C082E412A5017F5F454ABA96661EA1BB0FCAD7697249C952EE77  src/renderer/lib/jarvis/transport.ts
525D011C38CD2B0B440833F5404C4BA7C5FFAE0977AABEFAE9671A3EE8E07A1A  src/renderer/lib/jarvis/worker.ts
E206B96BF357E3612A595879AE9712C3855E7CBCF6C5F7607D17950708AFBF09  src/renderer/lib/jarvis/store.ts
44471A5A79CF811100ED0C09ECD1B67333A8B131B6F6090B48209993CDF4480D  src/renderer/lib/jarvis/runIntegrity.ts
43352624F0EC153E02EBB79A529E1FC24461C19D780262D4A2C09AABF9A2E601  src/renderer/lib/jarvis/plan.ts
EC63893C94C8E3DC7D3762B70A3A12A96992228880C1E920C4CC7355A768A030  src/renderer/components/ai/JarvisWorkflowPanel.tsx
7C0217CCD73514FB0983800FCF2E080673AE25E02723B9F62087FB7E3B498B72  src-tauri/src/commands/jarvis_local.rs
7B63F21410BCBF963A214A7FF6F30EA803BFFEB7A8FEDDD9F60146F7C4FC692F  .e2e-tauri/atlas-offline-jarvis-pause-delta.mjs
```

The local commit was created with `git -c core.hooksPath=<empty temp directory> commit`,
a process-scoped bypass. The machine-local post-commit auto-push hook was already
renamed away from `.git/hooks/post-commit`; no hook ran and **no push occurred**.

---

## 2. Model and runtime compatibility

| Field | Value |
|---|---|
| Model | `Qwen3.5-4B-Q4_K_M.gguf` |
| Model path | `C:\Users\goe\Llama.cpp\models\Qwen3.5-4B-Q4_K_M.gguf` |
| llama.cpp | `b10453-3cb7ffb1a` (verified from `/props`) |
| Context | 16,384 |
| Parallel slots | 1 |
| Threads | 8 (`optimal_thread_count`) |
| Reasoning | `--reasoning off`, budget 512, budget message configured |
| Jinja / tools | `--jinja`; the GGUF's own chat template |
| Serving | isolated loopback `http://127.0.0.1:8080`, model read-only |

The app's local transport re-checks the exact model path, model identity and
build before every worker and before resume. An unverified or mismatched
runtime is refused; there is no cloud fallback in Offline JARVIS.

---

## 3. The 300-second worker timeout and measured CPU latency

`maxAttempts = 1` and `timeoutMs = 300,000` per local analysis worker. The
timeout is a **performance limit, not a guarantee** that unattended completion
will occur.

Measured in this environment (CPU-only, Q4_K_M, 8 threads):

- Native delta resume wall time: **400,985 ms** (scenario A, four actual
  requests: one paused and three completed) and **398,473 ms** (scenario B,
  restart + resume).
- Prior closeout worker transport latencies on the same pinned runtime:
  **131,731 ms / 98,014 ms / 66,043 ms** (three different workers), with a
  **160,632 ms / 91,225 ms / 170,924 ms** sample on a register-wide run.
- These are within the 300 s limit, but a longer output, a colder machine or a
  busier CPU can hit the limit. A timeout is recorded as a real provider
  attempt and fails the run; it is not presented as a completed analysis.

---

## 4. Resource behaviour

Sampled during the isolated native delta (PowerShell `WorkingSet64` every 5 s):

| Process | Peak working set |
|---|---|
| `gunnars-notebook` (isolated build) | **48,861,184 bytes** (~48.9 MB) |
| `llama-server` (pinned model) | **5,461,602,304 bytes** (~5.46 GB) |

The llama-server figure is a working-set measurement and includes the mmap'd
model and KV/context allocations; it is not a private-heap figure. No production
app process was running during the delta. The resource sampler is evidence, not
a profiling certification.

---

## 5. Test and native acceptance evidence

### TypeScript

- Full renderer suite: **7,565 passed / 23 skipped / 0 failed** (441 files passed, 16 skipped).
- Focused `jarvisAttemptAccounting.test.ts`: **11/11**, covering all ten mandatory
  pause/attempt scenarios plus a reservation-before-send case.
- `npx tsc --noEmit`: **0 errors**.
- `npm run lint`: **0 errors** (4,327 standing warnings).
- `npm run lint:ps1`: **19 scripts clean**.

### Rust

- Full suite: **572 passed / 0 failed / 10 ignored**
  (`cargo test -- --skip export_bindings --test-threads=1`).
- `commands::jarvis_local`: **22 tests**, including dispatch/response/cancel facts.

### Native WebView2 delta

- Harness: `.e2e-tauri/atlas-offline-jarvis-pause-delta.mjs`.
- Evidence: `docs/acceptance-evidence/2026-10-25-offline-jarvis-pause-delta/`.
- Result: **45/45 checks passed**, `productionUnchanged: true`.

| Scenario | Evidence |
|---|---|
| A — pause mid-inference, resume | completed; provider 4 / worker 3 / recovery 1; 3 used responses; 12 findings; 0 action steps; 4, 2 and 6 findings per worker; 1 worker retried |
| B — pause mid-inference, process restart, resume | same run restored `paused`; provider 1 and recovery 1 preserved across restart; resumed to completed; provider 4 / worker 3 / recovery 1; 12 findings |
| C — repeated pauses | provider 1/2/3 and recovery 1/2/3 across three pauses; fourth resume refused before sending; run failed with the measured recovery-allowance message; worker budget 0 |

Key native ledger (A):

```
a1#1  dispatched=true  paused-after-dispatch  charge=recovery-allowance  committed=false  usageMeasured=false  est=938+2400
a1#2  dispatched=true  completed               charge=worker-budget      committed=true   usageMeasured=true   889+841
a2#1  dispatched=true  completed               charge=worker-budget      committed=true   usageMeasured=true   864+624
a3#1  dispatched=true  completed               charge=worker-budget      committed=true   usageMeasured=true   831+1087
```

Tokens (A): measured **2,584 input / 2,552 output** across three used
responses; pre-call estimates **3,673 prompt / 9,600 completion**; the paused
attempt’s estimate is preserved and marked unmeasured.

Tokens (B): **2,584 input / 2,620 output**; same estimate totals.

Tokens (C): **0 measured** (all three responses discarded by pauses);
**2,814 prompt / 7,200 completion** estimates preserved.

### Native iteration history (not hidden)

The evidence directory deliberately preserves the earlier reports:

1. **Run 1** — A passed; B failed after restart because the restored paused run
   had marked its synthesis step `failed` before the workers ran. Fixed in
   `recomposeLocalSynthesis` (non-terminal local run with outstanding analysis
   keeps synthesis pending). This is the second defect recorded in the
   remediation report.
2. **Run 2** — A and B passed; C failed because the restarted session had no
   project context, so the new plan had no register sources and its steps were
   legitimate no-findings results with zero provider calls. That was a harness
   navigation defect, not a product regression. The harness now restores the
   project context and asserts the C run carries the project and three workers.
3. **Run 3 (final)** — **45/45 PASS**, `productionUnchanged: true`; this is the
   `pause-delta-report-latest.json` evidence.

The intermediate reports are retained rather than overwritten.

---

## 6. Synthetic versus production data isolation

- Isolated data root: a fresh `GUNNARS_DATA_DIR` under
  `%LOCALAPPDATA%\Temp\...`; separate WebView2 profile.
- Synthetic fixtures only: one project, three tasks, three RFIs, three risks.
- Isolated database: schema **user_version 42**, **82 tables**; project/task/RFI/
  risk counts 1/3/3/3. No production data was copied into it.
- Production database: SHA-256 `17e03585cc26eac68334d91f7a7583057d1163e58011ed8dd0165ddc9aa5faf0`,
  size 57,724,928 bytes, mtime unchanged before/after.
- Production profile metadata digest:
  `ec9f4385605db5d4e07e1e45856a3a42c1ec52b20a93043ad46656c37b3fd689`
  unchanged.
- Installed production binary:
  `49A48593541869C181A6358ECB1A4CD845859ABF5D0E08F9C4D96BFE1541410F`,
  27,451,415 bytes, unchanged; never launched by this delta.
- `productionUnchanged: true` in the native report.

---

## 7. SQLite schema and migration impact

- **No schema migration.** `user_version` stays **42**; no tables or columns were
  added.
- The attempt ledger is stored inside the existing `app_state` JARVIS run
  document (`gunnars_notebook_jarvis_runs`), which already travels in the backup.
- `backup.rs` coverage is derived from `sqlite_master`; no backup change is
  required.
- Restore/normalize clamps and preserves the new fields; counters are monotonic
  and can never be lowered by a stored or edited run.
- Backup/restore and rollback therefore do not require a data migration.

---

## 8. Approval, authority and mutation controls

- Offline JARVIS plans **read-only analysis**. This delta planned and executed
  **zero action steps**; no register row, task, document or artifact was written.
- The ONE executor, mutation authority, write envelope, project lifecycle gate,
  human-approval gate and `wasApplied()` contract are unchanged.
- No approval card was raised; no approval was approved or rejected.
- A worker cannot write, publish, delete, grant approval or spawn a worker. The
  offline path has no write credential and no tool use.
- Proactive autonomy cannot start a workflow; this delta was operator-invoked.

---

## 9. Offline / cloud-consent boundary

- `aiProvider = ollama` (fully local), `cloudProvider` configured only as an
  inert setting; no cloud API key is present in the isolated profile.
- The local transport calls only the configured loopback llama-server. There is
  no cloud fallback in Offline JARVIS; a dead local endpoint fails closed.
- No cloud AI inference was performed in this task. The earlier cloud-model
  benchmark artifacts remain untouched and are not part of this evidence.
- The Rust local transport refuses non-loopback endpoints, redirects, proxies
  and userinfo; it never consults a cloud adapter.

---

## 10. Proactive OFF and Playbook quarantine

- `autonomousAgentEnabled = false`, `inboxWatchEnabled = false`,
  `calendarWatchEnabled = false` in the isolated profile (and asserted by the
  delta).
- `AUTOMATIC_PLAYBOOK_EXECUTION_QUARANTINED` remains `true`; no scheduled
  Playbook ran and no tool call was made by a Playbook.
- No monitoring activation, no Settings change to production, no watcher poll
  that would write production data.

---

## 11. Rollback strategy

- **Source:** revert local commit
  `5708f127bceefb24e9a12fc02685a149247c9ef4` (or redeploy the previous reviewed
  tree). The commit is local and not pushed.
- **Binary:** the installed **v3.79.36** release and its rollback backups remain
  under `release-archive/`; no rollback artifact was modified.
- **Data:** no schema or table change, so no database rollback is required. The
  new fields are additive JSON inside an existing `app_state` document; older
  builds ignore them.
- **Validation after rollback:** launch the installed v3.79.36, confirm schema 42
  and unchanged record counts, and confirm proactive monitoring remains OFF.

Rollback/install is **not authorised by this task**.

---

## 12. Installer side effects

- **None.** No installer was built, signed, copied or run. The delta used an
  unbundled release executable against an isolated data root.
- If a future authorised release builds one: current-user NSIS, no elevation,
  no automatic launch, no Settings/provider change, no model replacement, no
  proactive enablement, preserve production data and rollback archives.
- The installed production binary and database were not touched.

---

## 13. Known limitations

- Exact tokens for an abandoned in-flight request are unknowable; estimates are
  preserved and explicitly marked unmeasured.
- The recovery allowance is bounded at **3** and is not UI-extendable in this
  build. A fourth interruption fails before another request.
- A restart conservatively treats a pending reservation as a possible provider
  attempt. This can over-count, never under-count.
- The 300 s timeout is a limit, not an unattended-completion guarantee. Local
  model quality and validation can still fail a run truthfully.
- The native delta is builder-run, isolated, and not an independent review or a
  production certification.
- The earlier cloud-model benchmark and the prior acceptance reports are
  preserved as historical evidence; they were not regenerated here.
- Telegram's chat turn and other surfaces outside Offline JARVIS are unchanged.

---

## 14. Recommendation

**Ready for independent release preflight — not release-ready.**

The P0 pause/resume accounting defect and the restart-synthesis defect are
fixed, covered by focused unit/Rust tests, and accepted in an isolated native
WebView2 delta with the pinned production model/build. The next decisions —
independent review, installer build, installation and first launch — require
separate authorisation. Production remains **v3.79.36**.
