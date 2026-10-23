# v3.79.35 — native build and focused live quality acceptance

**Build:** JARVIS worker structured-output reliability, source patch `c5ecd1f` on top of
`5c02428`.
**Scope:** ONE Windows GNU release build, ONE NSIS installer build, native acceptance on the built
binary, ONE focused live DeepSeek Direct three-worker workflow on the same synthetic ground truth
as the v3.79.34 baseline.
**Installation:** none at build time; subsequently installed under separate authorization on
2026-10-23 (see §6). **Push:** none. The v3.79.34 baseline and its live data were untouched by the
candidate live run.

Candidate standalone binary: `gunnars-notebook.exe` · **27,443,905 bytes** · SHA-256
`06F8D4E144C8FDBE44950C9657DA0BEFCE972497B658F2D6D09EFA1C51FBD4FA` · `FileVersion` **3.79.35**.

Candidate installer: `Gunnars Notebook_3.79.35_x64-setup.exe` · **9,377,113 bytes** · SHA-256
`D8421C91D6BEB03992F79373087DCF56583FA9F7DBE29CEAEB84546BCD0B6A02`.

## 1. Source and version verification

| Check | Result |
|---|---|
| Working tree | 19 modified + the new reliability test and acceptance assets; no unrelated source change introduced by this pass |
| Version consistency | `Cargo.toml`, `Cargo.lock`, `tauri.conf.json`, `package.json`, binary `FileVersion` all **3.79.35** |
| `npx tsc --noEmit` | 0 errors |
| Focused unit suites | `jarvisWorkerReliability` + `jarvisPhaseB` + `atlasReasoning` = **79/79** |
| Full unit suite (reduced concurrency) | **417 files passed / 15 skipped; 7,236 tests passed / 22 skipped / 0 failed** (`npx vitest run --maxWorkers=2`, 108 s) |
| Full unit suite (default parallelism) | 416 passed / 1 failed / 15 skipped. The single failure is the documented `acceptanceIsolation` cold-import timeout under high parallelism; the same file passes **44/44 alone**. No product assertion failed |
| `npm run lint` | 0 errors (4,148 pre-existing warnings) |

## 2. Native acceptance on the built binary

`npm run test:e2e:tauri` (native WebView2 WebDriver harness, isolated DB) — **PASS**: boot → IPC →
Rust → SQLite → DOM; all five register status vocabularies; multi-project isolation; generated
document library; both search IPC contracts; entity-preflight reference columns; communications
ledger exactly-once/association/proposals; Atlas Commitments and Routine pause/resume/cancel;
deliverable issuance monitor → approve → complete; Project Pulse; Atlas onboarding; project
lifecycle freeze/reactivate/close/reopen plus an injected unrecognised lifecycle failing closed;
error recovery and IPC contracts.

`.e2e-tauri/atlas-jarvis-phase-b.mjs` — **PASS**, every scenario A–N:
direct chat path creates no workflow; three parallel workers; measured concurrency (507 ms wall
over 1,517 ms of worker work); dependency order; one document per worker with no cross-project
task; verified synthesis citation; Work Product created and revised; parent-only write; pause,
restart, resume without repeating completed workers, one resynthesis; cancel writes nothing;
approval waiting/approve/reconcile/card-cleared/no-duplicate; rejection stops truthfully; cancel
while waiting; restart-while-waiting then approve exactly once; frozen project refused; proactive
OFF still completes; an operator chat turn does not pause or cancel; a failing worker produces no
action and no document.

Approvals, worker isolation, parent-only writes and durable-run restart behaviour are therefore
unchanged on this binary.

## 3. Live DeepSeek Direct acceptance

Harness: `.e2e-tauri/atlas-jarvis-live-deepseek.mjs`,
run with `GNN_LIVE_APP_EXE` pointing at the candidate binary. It seeds an isolated database,
copies only the encrypted DeepSeek ciphertext inside SQLite, uses the app's own salt, and audits the
production database, WAL and WebView2 profile before/after. **One workflow; no exploratory reruns.**

| Check | Result |
|---|---|
| Route | 3/3 workers `POST https://api.deepseek.com/chat/completions`, HTTP 200, `deepseek-flash`; no OpenRouter, Gemini or unknown host; fake endpoint saw 0 worker/synthesis requests |
| Reasoning requested (request body) | `thinking: {type:'disabled'}`, no `reasoning_effort`, `max_tokens` 2,400 on all three workers; steps `reasoningMode: "none"` |
| Synthesis policy | unchanged — `thinking: {type:'enabled'}`, `reasoning_effort: "low"`, `max_tokens` 3,224 |
| Truncation / retries | **0 truncated attempts, 0 parse failures, 0 retries**; every reply `finish_reason: "stop"` |
| Requests / cost | **4** completion requests (≤ 12); estimated **$0.008300** (≤ $0.50) |
| Tokens | 7,922 input / 4,942 output (576 reasoning, all synthesis) |
| Latency | workers 5,310 / 5,309 / 5,309 ms; synthesis 11,197 ms; workflow wall **19,763 ms** |
| Concurrency | peak 3; three requests issued within 2 ms; fair end-to-end ratio **2.70** |
| Quality | 15/15 planted findings cited; 2/2 contradictions; 4/4 follow-up actions; 6/6 synthesis coverage; 24 validated findings; 24 references verified / 0 rejected |
| Isolation | production DB and WAL byte-identical (`641D19EE…EFCB23`); production WebView2 profile unchanged; isolated counts unchanged; zero action steps; decoy project never reached a worker; temp root deleted |
| Harness verdict | 27 checks, 0 failures — infrastructure PASS, model quality PASS, overall PASS |

### Baseline comparison — separate runs, not simultaneous

| Measure | v3.79.34 (baseline) | v3.79.35 (final build) |
|---|---|---|
| Completion requests | 5 | **4** |
| Input / output tokens | 9,698 / 11,423 | **7,922 / 4,942** |
| Reasoning tokens | 4,138 | **576** |
| Estimated cost | $0.01661 | **$0.008300** |
| Workflow wall | 53.4 s | **19.8 s** |
| Worker requests / retries | 4 / 1 | **3 / 0** |
| Truncated attempts | 1 | **0** |
| Ground truth | 15/15, 2/2, 4/4, 6/6 | **15/15, 2/2, 4/4, 6/6** |

The v3.79.34 run's extra request was the bounded retry after a3/M3 was cut off mid-JSON
(1,533 of 2,624 completion tokens spent on reasoning). On v3.79.35 the same document produced a
complete reply without reasoning tokens. The number of additional (non-planted) findings fell from
25 to 24; no planted fact, contradiction or follow-up was lost, and no ground-truth or
source-evidence rule was relaxed.

## 4. Production isolation

| Item | Evidence |
|---|---|
| Production database | SHA-256 identical before/after: `641D19EEF7760EA823E803C82012D770732C88FFE1F142EF93DDBD42ADEFCB23` |
| Production WAL | SHA-256 identical before/after: `E3B0C44298FC1C149AFBF4C8996FB92427AE41E4649B934CA495991B7852B855` (empty) |
| Production WebView2 profile | newest write before the run start; no write at or after it |
| Isolated data root | app reported `ISOLATED — GUNNARS_DATA_DIR`; DB under the per-run temp root |
| Isolated rows | projects 2, tasks 3, RFIs 2, risks 1, artifacts 0, publications 0, approvals 0, notes 0 — unchanged before/after; zero action steps |
| Decoy project | marker never appeared in any worker or synthesis prompt |
| Credentials | ciphertext column copied inside SQLite only; value never entered the Node process; no DPAPI call, no `.encryption_salt` read/copy/hash, no credential export |
| Outbound messaging | neutralised for the isolated copy; no Telegram or other outbound write |
| Cleanup | isolated temp root deleted after the run |

## 5. What is not verified

- **Installer installation / first launch** — **verified in §6** (installed 2026-10-23, FIRST
  LAUNCH PASS).
- **Provider-side queueing** — the harness proves concurrent client requests, not provider
  scheduling; 2.70× is arithmetic over measured durations.
- **A sequential control run** — none was performed; exactly one live workflow was run.
- **Unattended document creation** — remains uncertified without a configured fallback provider
  (v3.79.31 limitation, unchanged).
- **Independent review / certification** — this is the builder's acceptance from stored evidence.

## 6. Installation and first launch (2026-10-23) — PASS

The accepted candidate was installed under separate authorization: ONE current-user NSIS install (no
elevation, no automatic launch), then ONE normal launch through the existing Start Menu shortcut at
10:36 local. Installed executable 27,443,905 bytes / SHA-256
`1C732B777CF8B615C860344D856A33E9B939155F4156553B6918801CB99A6F50`, `FileVersion` /
`ProductVersion` 3.79.35; the archived standalone binary differs only at the three-byte Tauri bundle
marker. Boot reported `Version: 3.79.35`; schema v42, `integrity_check=ok`, 82 tables, 0 foreign-key
violations. Every project/register/document/Work Product/settings count was unchanged; 78 of 82
tables were byte-identical; only `ai_conversations`, `ai_model_performance`, `ai_telemetry` and
`sqlite_sequence` changed (three startup health probes and deliberate read-only chat turns).
Proactive monitoring was OFF, Playbooks remained quarantined, and no workflow was started; no
synthetic Work Product was created. Global Atlas and Notebook Atlas each returned `OK` on a read-only
turn using DeepSeek Direct. One contaminated Global Atlas test turn produced an empty bubble after a
DeepSeek abort and a Gemini fallback; the clean retry succeeded and the anomaly was not reproduced.
Full record: [`docs/GUNNARS_NOTEBOOK_V3_79_35_FIRST_LAUNCH.md`](../../docs/GUNNARS_NOTEBOOK_V3_79_35_FIRST_LAUNCH.md).
The build and live evidence in §§1–4 is unchanged. This is an installed and first-launch-accepted
record, not independent certification.
