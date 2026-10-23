# Gunnars Notebook v3.79.35 — release archive (installed 2026-10-23)

Archived: 2026-10-23
Source at build time: working tree on top of `5c0242810f63d2bf430a0d2a524612096d3cdf61`
Source patch commit: `c5ecd1f` — `fix(atlas): make JARVIS worker reasoning task-aware`
Acceptance evidence commit: `f19f1ea` — `test(atlas): verify JARVIS worker reliability live on v3.79.35`
Installed from source HEAD: `57514751336f02c7ecba172e51e1eb2ff2d5e40a`
Installed release: **v3.79.35 — installed and first-launched 2026-10-23 (FIRST LAUNCH PASS)**

## Status

**BUILT, NATIVE-TESTED, LIVE-TESTED, INSTALLED AND FIRST-LAUNCH ACCEPTED. NOT PUSHED.**
One Windows GNU release build and one NSIS installer were produced from the patch above. The
standalone binary was exercised directly (isolated data root and database). The installer was then
run once under separate authorization as a current-user NSIS install, and the application was
launched once through the existing Start Menu shortcut: FIRST LAUNCH PASS. Schema v42, record
counts and Settings were unchanged; proactive monitoring stayed OFF; no workflow was started and no
synthetic Work Product was created. The build and live evidence in `ACCEPTANCE.md` is unchanged.

The v3.79.33 and v3.79.34 release archives and every rollback backup are preserved.

## Version declarations

| File | Version |
|---|---|
| `src-tauri/Cargo.toml` | 3.79.35 |
| `src-tauri/Cargo.lock` (package `gunnars-notebook`) | 3.79.35 |
| `src-tauri/tauri.conf.json` | 3.79.35 |
| `package.json` | 3.79.35 |
| Artifact `FileVersion` / `ProductVersion` | 3.79.35 |

## Artifacts

| File | Bytes | SHA-256 |
|---|---:|---|
| `gunnars-notebook.exe` (standalone) | 27,443,905 | `06F8D4E144C8FDBE44950C9657DA0BEFCE972497B658F2D6D09EFA1C51FBD4FA` |
| `Gunnars Notebook_3.79.35_x64-setup.exe` | 9,377,113 | `D8421C91D6BEB03992F79373087DCF56583FA9F7DBE29CEAEB84546BCD0B6A02` |

Both archived copies were re-hashed after copying and match these values. The `.exe` files are
git-ignored by repository policy; this manifest and `ACCEPTANCE.md` are the tracked record.

## Native acceptance (built binary)

| Check | Result |
|---|---|
| `npx tsc --noEmit` | 0 errors |
| `npm run test:e2e:tauri` (`smoke.mjs`) | **PASS** — native boot → IPC → SQLite → DOM, register vocabularies, project isolation, document library, search IPC contracts, entity-preflight columns, communications ledger, commitments/routines, deliverable issuance, Pulse, onboarding, lifecycle (freeze/reactivate/close/reopen + unknown-state fail-closed), recovery |
| `.e2e-tauri/atlas-jarvis-phase-b.mjs` | **PASS** — every scenario A–N: direct path, parallel workers, measured concurrency, dependency order, worker scope/isolation, Work Product create and revise, pause/restart/reuse/resynthesis, cancel, approve/reject/restart approval, frozen project, proactive OFF, operator turn not interrupting, worker failure |
| `npm run lint` | 0 errors (4,148 pre-existing `no-explicit-any` warnings) |
| Full unit suite, reduced concurrency | **417 files passed / 15 skipped; 7,236 tests passed / 22 skipped / 0 failed** (`npx vitest run --maxWorkers=2`, 108 s) |
| Full unit suite, default parallelism | 416 files passed / 1 failed / 15 skipped. The one failure is `acceptanceIsolation.test.ts`'s cold-import test, which passes **44/44 alone** and is the repository's documented cold-import timeout under high parallelism (its App.tsx import alone takes 10 s). No product assertion failed. |
| Focused suites | `jarvisWorkerReliability` + `jarvisPhaseB` + `atlasReasoning` = **79/79** |

Approvals, worker isolation, parent-only writes and durable run behaviour are unchanged; the
phase-b harness re-proved them on this binary.

## Live acceptance (real DeepSeek Direct)

ONE bounded three-worker workflow on the same synthetic three-meeting-minute ground truth used for
v3.79.34, real provider, isolated database, final build binary. Not a fake endpoint and no fallback.

- **Route:** 3/3 intended workers `https://api.deepseek.com/chat/completions`, HTTP 200,
  provider-reported `deepseek-flash`.
- **Reasoning actually requested:** all three worker request bodies carried
  `thinking: {type:'disabled'}`, no `reasoning_effort`, `max_tokens` 2,400; steps recorded
  `reasoningMode: "none"`. Parent synthesis unchanged: `thinking: {type:'enabled'}`,
  `reasoning_effort: "low"`, `max_tokens` 3,224.
- **Reliability:** **0 retries, 0 truncated attempts, 0 parse failures**; all four replies
  `finish_reason: "stop"`.
- **Budget:** 4 DeepSeek completion requests (12 allowed); 7,922 input / 4,942 output tokens
  (576 reasoning, all synthesis); estimated **$0.008300** ($0.50 allowed). No model-metadata
  prewarm request.
- **Latency / concurrency:** workers 5.31 / 5.31 / 5.31 s; synthesis 11.20 s; total workflow wall
  **19.76 s**; peak 3 concurrent; fair end-to-end ratio **2.70**.
- **Quality:** 15/15 planted findings cited, 2/2 contradictions, 4/4 follow-up actions, 6/6
  synthesis coverage; 24 validated findings, 24 references verified / 0 rejected.
- **Isolation:** production DB and WAL byte-identical before/after
  (`641D19EE…EFCB23`); production WebView2 profile unchanged; isolated register counts unchanged;
  zero action steps; decoy project never reached a worker; isolated temp root deleted.

### Comparison with the v3.79.34 baseline (separate runs, not simultaneous)

| Measure | v3.79.34 (baseline) | v3.79.35 (final build) |
|---|---|---|
| Completion requests | 5 | **4** |
| Input / output tokens | 9,698 / 11,423 | **7,922 / 4,942** |
| Reasoning tokens | 4,138 | **576** (synthesis only) |
| Estimated cost | $0.01661 | **$0.008300** |
| Workflow wall | 53.4 s | **19.8 s** |
| Worker requests / retries | 4 / 1 | **3 / 0** |
| Truncated attempts | 1 | **0** |
| Ground truth | 15/15, 2/2, 4/4, 6/6 | **15/15, 2/2, 4/4, 6/6** |

Thinking-disabled extraction did **not** reduce analytical quality on this ground truth. The count
of additional (non-planted) findings fell from 25 to 24; every planted fact, contradiction and
follow-up was still found and cited. No ground-truth expectation or source-evidence validation was
relaxed.

## Evidence

- [`ACCEPTANCE.md`](ACCEPTANCE.md) — build, native and live acceptance record beside this manifest.
- [`docs/ATLAS_JARVIS_LIVE_DEEPSEEK_ACCEPTANCE.md`](../../docs/ATLAS_JARVIS_LIVE_DEEPSEEK_ACCEPTANCE.md)
  — both runs; section 0 is the v3.79.35 final build.
- [`.e2e-tauri/atlas-jarvis-live-deepseek-report.json`](../../.e2e-tauri/atlas-jarvis-live-deepseek-report.json)
  — the stored v3.79.35 report (`app.version: 3.79.35`, 27 checks / 0 failures).
- [`release-archive/v3.79.34/atlas-jarvis-live-deepseek-report-baseline.json`](../v3.79.34/atlas-jarvis-live-deepseek-report-baseline.json)
  — the exact stored v3.79.34 report used for the comparison.

## Not done (deliberately)

- **Installed 2026-10-23.** The NSIS artifact was executed once as a current-user install under
  separate authorization; the application was launched once through the existing Start Menu
  shortcut and first launch PASSED. Full record:
  [`docs/GUNNARS_NOTEBOOK_V3_79_35_FIRST_LAUNCH.md`](../../docs/GUNNARS_NOTEBOOK_V3_79_35_FIRST_LAUNCH.md).
- **Not pushed.** Commits are local.
- **Live provider benchmark not repeated at first launch.** The accepted candidate live/native
  evidence is reused; the installed launch added only three small read-only Atlas turns and three
  zero-cost model-health probes.
- **Unattended document creation remains uncertified without a configured fallback provider** — the
  v3.79.31 limitation is unchanged by this patch.
- **No independent review.** This manifest records the builder's own measurements.
