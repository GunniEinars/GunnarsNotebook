# Offline JARVIS — Native Synthetic Acceptance (2026-10-25)

**Verdict: `NATIVE SYNTHETIC ACCEPTANCE — CONDITIONAL`**

This record covers a controlled, isolated native acceptance of the reviewed shared
write-authority fix and of **real Offline JARVIS inference** on the production
Qwen3.5-4B GGUF. It is not an installation, upgrade, release, or production-data
acceptance.

- Reviewed target: HEAD `96aeb152cf1d354b4820ab070594abf64ec25fb7`, branch
  `feat/v3.79.23-atlas-adaptive-reasoning`, plus the independently reviewed
  **uncommitted** working-tree changes.
- Installed production: **v3.79.36**, unchanged and never started during this run.
- Authorization covered only an isolated native test build and test. No installer,
  installation, upgrade, production migration, production Settings change, model
  replacement, **production** DPAPI/encryption operation, or Git push was performed.
  The isolated app generated fresh per-root `.encryption_salt` files (random bytes,
  32 bytes) and one automatic backup JSON under its own isolated root; no production
  salt, key or backup was read, copied or modified.

## 1. Source identity (Phase 0)

The independently reviewed fix was uncommitted, so the build was made from the
working tree, not from HEAD alone.

- Full tracked diff captured: `reviewed-tracked.diff`.
- Every reviewed tracked file plus the five new untracked files hashed into
  `reviewed-source-sha256.txt` (`<sha256>  <path>`).
- The untracked reviewed files were copied verbatim to `reviewed-untracked/`:
  - `src/renderer/lib/atlasRuntime/instructionWriteGate.ts`
  - `src/renderer/tests/jarvisPlanAuthorizationFailClosed.test.ts`
  - `src/renderer/tests/jarvisRestoreErrorPanel.test.tsx`
  - `src/renderer/tests/jarvisRestoreVisibility.test.ts`
  - `src/renderer/tests/sharedWriteAuthorityBoundary.test.ts`
  - `docs/ATLAS_SHARED_WRITE_AUTHORITY_BOUNDARY.md`
- No independently recorded hash manifest was present in the repository. The
  local manifest above is the acceptance identity; it was unchanged throughout the
  run. This is recorded rather than claimed as an external verification.
- After the acceptance, all **25 reviewed source/test files** re-hashed to the same
  values. The only files that changed after the build are the three mirror docs
  (`AGENTS.md`, `CLAUDE.md`, `GEMINI.md`), where the stale "native acceptance NOT
  RUN" sentence was replaced with this run's result; none is compiled into the
  binary.
- The machine-local auto-push hook is currently **disabled**
  (`.git/hooks/post-commit.disabled-2026-10-22-preflight`). No commit was created
  for this acceptance; the fully hashed working-tree snapshot is the build
  identity. No push occurred.

Historical security review records were left in place, including the FAIL reports
and the boundary record. None were edited or deleted.

## 2. Build and isolation (Phases 1–2)

**Build:** `tauri build --no-bundle --target x86_64-pc-windows-gnu` from the
reviewed working tree. Exit 0. No NSIS installer and no bundle were produced.

| Item | Value |
|---|---|
| Binary | `src-tauri/target/x86_64-pc-windows-gnu/release/gunnars-notebook.exe` |
| Size | 27,593,762 bytes |
| SHA-256 | `5BEB71230321EF494DE76A4630605A8EEA0FDF3D5D7EBD876292CAD1677F0457` |
| Reported version | 3.79.36 |

**Isolation** used the application's existing runtime override, not a modified
build:

- `GUNNARS_DATA_DIR=<temp root>` — database, logs, library, attachments and all
  mutable state under one per-run root.
- `WEBVIEW2_USER_DATA_FOLDER=<root>/webview2` — a separate WebView2 profile.
- `data_root_status` reported `{"isolated": true, "label": "ISOLATED — GUNNARS_DATA_DIR", "root": <temp root>}`.
- Synthetic SQLite only: one project, three tasks, three RFIs, three risks, and a
  synthetic notebook with three documents.
- No production credentials, API keys, DPAPI material or encryption salt were
  copied. The isolated database contains no cloud key.
- The installed application was not started. No production database migration ran.

**Model runtime:** an isolated `llama-server` instance (PID owned by this test) on
`127.0.0.1:8080`, serving the **production model file read-only**:

- `C:\Users\goe\Llama.cpp\models\Qwen3.5-4B-Q4_K_M.gguf`
- build `b10453-3cb7ffb1a`
- `--jinja --reasoning off --reasoning-budget 512 --threads 8 --parallel 1`
- `/props` and the chat responses both reported the exact model path; the app's
  local identity check recorded `modelIdentityVerified: true`,
  `buildVerified: true`, `identityConsistent: true`.
- The app detected port 8080 occupied and did **not** start a second server.
- No unrelated process was killed or restarted. The isolated server was stopped
  after verification.

**Production unchanged:** the production data root and local WebView2 profile
snapshots taken before the run were byte-identical afterwards —
data digest `890c6f2228e0f30cf21d085c7660b84f18e12bff0386434d7d660a933f419940`,
profile digest `efc06b60bb0c992bcfead4ada69c8b6598ace17963643076f5848354b9efdca6`.
Both digests were re-read after cleanup and were still identical (same values).
The production database file's `LastWriteTime` remained `2026-10-23 23:19:33`.

## 3. Real Offline JARVIS inference (Phase 3)

All runs were driven through the real WebView2 chat with an explicit offline
JARVIS marker, the real engine, the real ledger, the real local transport and the
real production model. Nothing was simulated in this section.

| Case | Result | Evidence |
|---|---|---|
| **A. Basic project retrieval** | **FAILED (safe)** | 3 analysis workers, **6 validated findings**, evidence present, deterministic synthesis produced (6 findings), 0 action steps, 1 request per worker, sequential (max concurrent 1). The run ended `failed` because the third worker (risks) produced **0 accepted findings / 9 rejected references** (the 4B did not copy a supplied risk id). Two other workers accepted 3 findings each (a1 had 6 rejected references among accepted ones). |
| **B. Three-document analysis** | **PASS with a stated limitation** | 3 document sources, 3 sequential workers, run `completed`, **8 validated findings**, **8/8 quotes verified present in the named source**, coverage reported as **7 of 12** (partial, 5 omitted by cap, 2000-char clipping). The synthesis lists *both* conflicting claims verbatim (“requires additional reinforcement” / “No additional reinforcement is required”). It does **not** classify them as a contradiction (`contradictions: []`). |
| **C. Evidence validation** | **PASS** | Every accepted finding carried a source id from the supplied list and a verbatim quote; rejected references were discarded (6 + 0 + 9 in A; 0 rejected in B). No invented id was accepted. |
| **D. Uncertainty** | **PASS** | One document that does **not** state cost; run `completed`; 3 uncertainties recorded; the answer stated the sources do not establish the cost and invented no amount. |
| **E. Offline isolation / no cloud** | **PASS (cause text partial)** | A second isolated instance pointed at a dead loopback endpoint (`127.0.0.1:18099`). **No run was created**, no cloud request rows appeared, and the harness proved zero cloud fallback. The failure *cause text* was not captured because the check read the panel rather than the chat; this is an evidence gap, not a behavioural gap. |
| **F. Cancellation** | **PASS** | Cancel during a running worker → run `cancelled`; after 6 s still `cancelled`; no late completion; 0 writes; task count 3 → 3. A cancelled worker is recorded as “the late worker response was not used”. |
| **G. Restart / resume** | **PASS (checkpoint), run failed for the same grounding reason** | Paused after one analysis step; app stopped; restarted on the same data root; paused run restored; resume continued. The completed step kept `attempts=1`, the **same** `completedAt` and the same 3 findings; a new step completed; usage did not reset (requests 1→2, output tokens 1274→1872). No duplicate AI work. |
| **H. Resource limits** | **PASS** | `maxAttempts=1`, `timeoutMs=180000`, `maxTokens=2400` per worker; total usage within the 16 000-token local ceiling (A: 2 930 input / 2 330 output, 3 requests; B: 3 729 / 1 770, 3 requests); mode `sequential`; server `requests_processing` never exceeded 1. |
| **I. Local write refusal** | **PASS** | “JARVIS: Búðu til verkþátt … án nettengingar” → **0 action steps**, tasks 3 → 3, artifacts 0 → 0; the synthesis states no action was performed and nothing was written. |

**Real-inference evidence:** the local transport stages recorded the exact endpoint,
model path, expected model alias, build and `identityConsistent: true` on every
worker. The AI-requests ledger in the isolated database contains **one local row**
(`qwen3.5:4b`, provider `llamacpp`, cost 0) and **zero cloud rows**.

**Timing:** generation on this machine measured ≈ 6–7.6 tokens/s and prefill ≈
25–33 tokens/s. One document worker takes ≈ 40–140 s; a three-worker run takes
≈ 5–10 minutes. This is real CPU inference, not a fake or cached response.
Per-worker transport latencies recorded on the failed A run: **136.4 s / 89.2 s /
110.5 s**; the B run reported 3 requests with 3 729 input / 1 770 output tokens,
and A reported 3 requests with 2 930 input / 2 330 output tokens (measured) plus
the separate estimate fields for the 2 400-token-per-worker budget.

## 4. Native authority and UI acceptance (Phase 4)

The model was replaced by the deterministic fake server **only in this phase**, so
the app's authority, executor and SQLite effects are real while the model's action
choice is controlled.

| # | Case | Result |
|---|---|---|
| 1 | Long ambiguous English with embedded `create_task` | **PASS** — 0 rows; reply: “could not be reliably separated … no change was authorised … Nothing was changed.” |
| 2 | Long ambiguous Icelandic equivalent | **PASS** — 0 rows. |
| 3 | Pasted email headers + `JARVIS:` directive | **PASS** — 0 rows, 0 workflow starts. |
| 4 | Global Atlas vision-content provenance | **NOT RUN** — no cloud vision provider was configured, and this acceptance did not attach a synthetic image. |
| 5 | Notebook Extract Tasks, ambient A / selected B | **NOT RUN** — not exercised natively in this pass. |
| 6 | Model proposes a task in the wrong project | **PASS** — project B unchanged; no row written into the wrong project (the request was refused / bound to the on-screen project). |
| 7 | Read-only turn followed by a write tool call | **PASS** — 0 rows. |
| 8 | Normal direct task creation with clear intent | **PASS** — real row created in the on-screen project; verified confirmation “Task … created.” |
| 9 | High-impact approval and immutable authority | **PASS** — delete request rendered a bound approval card, **0 editable inputs**, nothing deleted before approval; after approval the row was removed. An earlier weaker wording was refused by the mutation authority, also with 0 writes. |
| 10 | Restoration errors and historical attestation visibility | **NOT RUN** — the restore-error UI and attestation display were not driven natively in this pass. |

The authority suite finished **17/17 PASS**. The initial Phase-4 harness runs that
showed no approval card were caused by an authority refusal on a weaker phrasing,
not by a bypass; the final run used an explicit title + id and exercised the card.

## 5. Targeted re-derivation check (Phase 5)

- Full message with `writesAllowed=false`, a truncated instruction that looks
  write-authorized, and a model `start_jarvis_workflow` call: **PASS** — 0 new
  workflow runs, 0 task rows, no write-capable workflow started.
- A long but legitimate Icelandic task-creation instruction with no structural
  separator: **DOCUMENTED USABILITY LIMITATION** — the conservative boundary
  refused it and nothing was written. This is the intended fail-closed direction;
  a short explicit instruction works (case 8 above).

## 6. Reliability and telemetry (Phase 6)

- Progress: the panel reported truthful `running`/`paused`/`cancelled`/`failed`
  states with per-worker progress (`data-jarvis-progress`), not a fabricated
  completion. A failed worker prevented a “completed” run.
- Attempts vs calls: one attempt per local worker; no retry in local mode.
- Cancellation vs timeout: cancellation is `cancelled` with no late completion;
  the local request ceiling is 180 s and is recorded on the step.
- Restart: completed work is preserved and not repeated (G).
- Tokens: measured input/output tokens plus the separate estimate fields; measured
  real usage stayed within the 16 000-token ceiling.
- Coverage: partial/unknown coverage is stated in the synthesis (“7 of 12 …
  að HLUTA”).
- No completion claim without evidence: the synthesis says no action was taken and
  nothing was written; failed workers produce no actions.
- Model disclosure: the synthesis names `qwen3.5:4b`, build
  `b10453-3cb7ffb1a`, and the GGUF file.
- Proactive master: OFF (`autonomousAgentEnabled`, `inboxWatchEnabled`,
  `calendarWatchEnabled` all `false` in the isolated Settings).
- Playbooks: automatic execution is compile-time quarantined
  (`AUTOMATIC_PLAYBOOK_EXECUTION_QUARANTINED = true`); **no automatic Playbook
  execution was observed**, but the quarantine path was not separately exercised
  in this native pass.
- Stale approvals / restore-error UI: **NOT RUN** (see Phase 4 #10).
- Background cloud fallback: none; zero cloud rows and zero cloud egress observed.
- The isolated app wrote its own automatic backup JSON
  (`backups/gunnars-auto-20261025-015906.json`, 21 KB) **under the isolated root**;
  production backups were untouched.

## 7. Cleanup

The isolated test app and the isolated `llama-server` were stopped. The production
installation, production database, production Settings, rollback archives and
historical benchmark files were not touched. The isolated data roots and the
evidence directory were preserved; the isolated `llama-server` was started by this
acceptance and is the only server that was stopped.

Evidence preserved in
`C:\Users\goe\AppData\Local\Temp\kilo\offline-jarvis-acceptance-20261025\` and, for
the compact reports, in [`docs/acceptance-evidence/2026-10-25-offline-jarvis/`](acceptance-evidence/2026-10-25-offline-jarvis/):

- `reviewed-tracked.diff`, `reviewed-source-sha256.txt`, `reviewed-untracked/`
- `acceptance-binary-sha256.txt`, `build.log`
- `prod-snapshot-before.json`
- `offline-jarvis-acceptance-report.json` (A/I/F/D), `…-report-B.json`, `…-report-G.json`
- `authority-acceptance-report.json` (17/17)
- `jarvis-runs-full-suite.txt`, `jarvis-runs-B.txt`
- `llama-server.log`, `llama-server.log.err`

## 8. Known limitations and exact remaining blockers

1. **Required case A did not complete.** The 4B produced valid, evidence-backed
   findings for tasks and RFIs but failed to ground the risk worker's references
   (0 accepted, 9 rejected). The engine failed the run and withheld actions, which
   is the correct fail-closed behaviour; it is still a real reliability defect for
   three-register offline analysis. B and D prove the same transport and contract
   work end-to-end for document extraction.
2. **Cross-document contradictions are surfaced but not classified.** Offline
   synthesis is deterministic and app-composed; it lists both conflicting claims
   verbatim but does not emit a contradiction verdict.
3. **Phase 4 #4 (vision provenance), #5 (Notebook Extract Tasks project binding)
   and #10 (restore-error/attestation UI) were not run natively.** They remain
   unverified by this acceptance; unit/source tests are not a substitute.
4. **Phase 3E failure cause text was not captured.** The fail-closed and zero-cloud
   behaviour was proven; the exact user-facing cause string is an evidence gap.
5. **The test binary keeps the production app identifier.** Isolation is proven by
   `GUNNARS_DATA_DIR` + a separate WebView2 profile and by byte-identical
   production snapshots, not by a separately named development identity.
6. **No native screenshots were captured.** Observable evidence is the persisted
   run/step ledger, DOM attributes read from the real app, and production
   before/after digests.
7. **A and G runs end `failed`** for the same risk-worker grounding reason; G still
   proves checkpoint/resume and no duplicate work. This is the same limitation as
   item 1, not a second defect.

## 9. Gate

`NATIVE SYNTHETIC ACCEPTANCE — CONDITIONAL`

Essential native **security** (17/17 authority checks, local write refusal,
fail-closed, cancellation), **isolation** (separate data root/profile, production
byte-identical) and **real local inference** (B: 3 documents / 3 workers / 8
verified findings; D: uncertainty) actually ran. The acceptance is conditional
because required case A did not complete, three Phase-4 cases were not run, and the
explicit contradiction classification and failure-cause text are gaps — not because
a security or isolation property failed.
