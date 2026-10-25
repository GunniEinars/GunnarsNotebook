# Gunnars Notebook v3.79.37 — Release Candidate Preparation

**Verdict: `RELEASE CANDIDATE PREPARATION — PASS`**

This is a **preparation** record. It authorises nothing beyond an isolated, unbundled release-candidate
executable and its synthetic acceptance. **No NSIS installer was built or executed, production was not
installed, upgraded or launched, and nothing was pushed.** Installed production remains **v3.79.36**.

| Field | Value |
|---|---|
| Prepared at | 2026-10-25 (local), source commit `dc01431` |
| Branch | `feat/v3.79.23-atlas-adaptive-reasoning` |
| Base reviewed HEAD | `30cc4aa9f6c8d0181c88e57b43f28755a6168f59` |
| Candidate source commit | **`dc0143121f13c27f918917e180a335a55e46c27a`** (`fix(jarvis): gate tool-started workflows on the full operator message`) |
| Candidate version | **3.79.37** |
| Candidate binary | `release-archive/v3.79.37-rc/gunnars-notebook.exe` |
| Bytes | **27,610,836** |
| SHA-256 | **`AFFF29BEA26AB96EFF298747E08656EE04571073D46A8306E1CCD366B20B35E2`** |
| FileVersion / ProductVersion | **3.79.37 / 3.79.37** |
| Build | `npx --no-install tauri build --no-bundle --target x86_64-pc-windows-gnu` (release, unbundled), MSYS2 MingW64, Rust 1.97.1, cargo 1.97.1, tauri-cli 2.10.0, Node v24.12.0, Windows 11 25H2 build 26200 |
| Build completed | 2026-10-25T16:03:23Z |
| Installed production | **v3.79.36**, unchanged (see §10) |
| Installer | **NONE built**; the only files in `target/.../bundle/nsis/` are the pre-existing v3.79.28–3.79.36 archives |
| Git | **Local commits only**: source `dc01431` plus this documentation/evidence record, created with a process-scoped empty `core.hooksPath`; **no push** |

---

## 1. Source and working-tree status

- The reviewed baseline `30cc4aa` is HEAD of the branch and the candidate source is the one local
  commit `dc01431` on top of it.
- The commit is source + test + documentation only; it contains no generated binary or secret.
- The tracked working tree is **clean** after the commit. Untracked files are the repository's
  pre-existing release archives and benchmark evidence, plus this preparation's own evidence copy.
- The binary was built from this exact source layer (the later harness edits are test-only and are
  not compiled into the application). Key source hashes are recorded in
  [`docs/acceptance-evidence/2026-10-25-v3.79.37-rc/README.md`](acceptance-evidence/2026-10-25-v3.79.37-rc/README.md).

### Process-scoped hook bypass (proof)

This repository has a machine-local auto-push `post-commit` hook. For this preparation:

- The hook is **not active**: `.git/hooks/post-commit` does not exist; the historical script is
  preserved as `.git/hooks/post-commit.disabled-2026-10-22-preflight`.
- `core.hooksPath` is **unset** locally and globally.
- The commit was created with `git -c core.hooksPath=C:\Users\goe\AppData\Local\Temp\gn-empty-hooks-37937 commit`
  where that directory is **empty** (0 hook files), so no hook could run. The same process-scoped
  override was used for every local commit in this preparation.
- The commit output contained no `[auto-push]` line; the branch has **no upstream** and **no push
  command was issued**. Global Git configuration was not changed.

---

## 2. Version consistency matrix

| Declaration | Value |
|---|---|
| `package.json` | 3.79.37 |
| `package-lock.json` root | **3.79.37** (was stale at 3.68.1) |
| `package-lock.json` `packages[""]` | **3.79.37** (was stale at 3.68.1) |
| `src-tauri/Cargo.toml` | 3.79.37 |
| `src-tauri/Cargo.lock` (`gunnars-notebook`) | 3.79.37 |
| `src-tauri/tauri.conf.json` | 3.79.37 |
| App-visible version | `import { version } from package.json` (`atlasCapability/runner.ts`) → 3.79.37 |
| Windows `FileVersion` / `ProductVersion` | 3.79.37 / 3.79.37 (verified on the built exe) |
| Tauri identifier | **`com.gunnar.notebook` — deliberately unchanged** |
| Product name | `Gunnars Notebook` — unchanged |

The RC is distinguished from production by version, binary hash, source commit and test metadata —
**not** by changing the installation identifier or any production data path. Changing the identifier
would make a future authorized install a different application and risk orphaning the user's data.

---

## 3. Gate 1 — the latent full-message JARVIS tool-authority MEDIUM

### The demonstrated defect

A trusted message whose **full** text fails the write-authority boundary:

```
JARVIS: create a task

<long pasted section>
```

reports `splitInstructionAndContent(full).writesAllowed === false`, while the **narrowed**
instruction `JARVIS: create a task` passes on its own. Before the fix the controller passed only the
narrowed instruction to the tool bridge, so `authorizeJarvisToolStart` could re-derive
`writesAuthorized: true`. Current routing started the direct path first (which ANDed the full-message
decision), so it was not exploitable — but the trust contract was unsafe under any routing change.

### The fix

- **`src/renderer/lib/jarvis/turnAuthority.ts`** mints ONE frozen, WeakSet-branded
  `JarvisTurnAuthority` per trusted turn from the **full operator message**:
  `{ fullUserMessage, instruction, writesAuthorized: jarvisWriteAuthority(full).writesAllowed,
  jarvisRequested }`.
- **`agentController.ts`** mints it once per trusted turn and threads it, together with the **full**
  `trustedUserMessage` (not the narrowed instruction), into every execution context — the main
  dispatch loop, the fallback, the follow-up loop, the continuity apply path, and both legacy
  `processRequest` sub-paths. The direct chat-start path now passes the full message to
  `engine.start`.
- **`authorizeJarvisToolStart`** requires a valid grant. A supplied message must be byte-identical to
  the grant's full message; a shortened instruction, a mismatched message or a forged/unbranded
  object is refused with `notApplied`. The returned `writesAuthorized` is the grant ANDed with a
  recomputation from the same full text, so it can only narrow.
- **The engine** recomputes `jarvisWriteAuthority` from the same full message and ANDs with
  `input.writesAuthorized === true`. It cannot widen a denied turn.
- **Fails closed:** no grant, no authority. Telegram, the renderer bridge, the autonomous loop and
  every other caller that supplies neither the grant nor the operator's full message are unchanged
  and remain refused.
- **No** cryptography, DPAPI, credential or database migration; the grant is one-turn, in-memory.

### Regression

`src/renderer/tests/jarvisFullMessageToolAuthority.test.ts` — **12/12 PASS**. It drives the real
controller, the real executor, the real production bridge handler, the real planner and the authority
functions:

- the demonstrated condition is proven real (full denies, narrowed allows);
- the direct chat-start receives the **full** message and `writesAuthorized:false`, and the planner
  creates **zero** action steps;
- the production handler refuses the demonstrated turn and never calls `engine.start`;
- the real executor → bridge chain refuses with `notApplied`;
- the old shortened-instruction context shape fails closed;
- a valid grant plus a different message refuses;
- a forged/unbranded grant is not authority;
- legitimate read-only analysis still starts with `writesAuthorized:false`;
- an explicit leading write request still starts with `writesAuthorized:true`;
- the grant is frozen and a tool-argument "authority" is ignored.

### Native proof (exact binary)

`.e2e-tauri/atlas-offline-jarvis-authority.mjs` now contains both halves:

- **5.1** model-originated `start_jarvis_workflow` on a denied long message → **no workflow, no
  task** (`runs 0→0`).
- **5.3** the exact demonstrated message on the direct path → `newRuns=1`, **`actionSteps=0`**, and
  **no task written**. The direct run is read-only, which is the correct outcome.

Result: **19/19 PASS**.

---

## 4. Gate 2 — version identity

Completed above (§2). The stale `package-lock.json` root/`packages[""]` at **3.68.1** is corrected to
3.79.37. The application identifier is handled consistently and deliberately **not** changed.

---

## 5. Gate 3 — operational safety and local prerequisites

`jarvis_local_worker_status` now returns an **advisory** `prerequisites` block:

- pinned machine-specific GGUF path
  `C:\Users\goe\Llama.cpp\models\Qwen3.5-4B-Q4_K_M.gguf`;
- `modelFilePresent` and `modelFileBytes` (read-only metadata);
- `expectedBuild` = `10453`;
- `workerTimeoutMs` = `300000`;
- **`freeMemoryProbe: "unavailable"`** — an explicit limit, never a RAM guarantee;
- troubleshooting guidance, including that free-memory telemetry is not used to decide whether a run
  may start.

Failure messages now name the pinned path and build. **No RAM threshold, no forced disable, no
model download and no runtime replacement** were introduced. The validated runtime remains
Qwen3.5-4B Q4_K_M on llama.cpp **build 10453**, no cloud fallback, existing CPU/context settings.
The pinned path is documented as a **machine-specific deployment dependency**, not a portable
default.

Rust test: `local_prerequisites_are_advisory_and_name_the_machine_specific_dependency` (1/1).
Renderer mapping tests: 2 added to `jarvisLocalTransport.test.ts` (advisory fields mapped; a missing
file does not by itself refuse a run).

---

## 6. Test and static gate results

| Gate | Result |
|---|---|
| TypeScript typecheck | **0 errors** (`npx tsc --noEmit`) |
| Full renderer unit suite | **7,579 passed / 23 skipped / 0 failed** — 442 files passed, 16 skipped (458 total) |
| Full Rust suite | **573 passed / 0 failed / 10 ignored** (`--skip export_bindings --test-threads=1`) |
| Focused Gate 1 regression | **12/12** |
| Shared write-authority suite | PASS |
| JARVIS H1/H2/M1 + fifth/sixth-gate authority | PASS (9 files, 165+ assertions; exact counts in the individual suites) |
| Phase B approval / mutation authority | PASS |
| Offline evidence / contradiction suites | PASS |
| Pause/recovery attempt accounting | PASS |
| Local transport identity/endpoint security | PASS |
| Autonomy safety / Playbook quarantine/approval/resume | PASS |
| ESLint | **0 errors** (4,345 standing `no-explicit-any` warnings) |
| PowerShell lint | **19 scripts parse clean and are encoding-safe** |
| Source encoding + Markdown integrity | **2/2 PASS** |

**Concurrency note (truthful):** the first full run at the default worker count had one failure —
`acceptanceIsolation.test.ts` exceeded its 30 s timeout while cold-importing the entire `App.tsx`
graph under load. The test **passes in isolation**, and the full suite passed **7,579/0** at
`--maxWorkers=4`. This is a load artifact of a 458-file parallel run, not an assertion weakened and
not a product regression.

---

## 7. Native acceptance on the exact v3.79.37 binary

All native runs used the binary above, an **isolated** `GUNNARS_DATA_DIR` + `WEBVIEW2_USER_DATA_FOLDER`,
an isolated SQLite database and (where required) the pinned local llama.cpp server. No production
database, Settings, credential or executable was opened for write.

| Native suite | Result | What it proves |
|---|---|---|
| `atlas-offline-jarvis-authority.mjs` | **19/19 PASS** | Shared write-authority injections (EN/IS/pasted/read-only), wrong-project refusal, legitimate write, bound approval lifecycle, **Gate 1 5.1 and 5.3**, proactive OFF |
| `atlas-master-acceptance.mjs` | **36/36 PASS** | High-impact delete card is non-editable, reject preserves, approve removes only the target, pending approval survives restart without executing, minutes correction (items/attendees byte-identical), coordination readiness upsert/invalid status refusal, isolation |
| `atlas-offline-jarvis-ui-closeout.mjs` | **29/29 PASS** | Global vision provenance (synthetic image; injection treated as data, no task/workflow), Notebook Extract Tasks ambient A / selected B, restore-error/attestation UI, dead local endpoint + zero cloud fallback |
| `atlas-offline-jarvis-acceptance.mjs` | **53/53 PASS** | Real Qwen3.5-4B source-grounded analysis, contradiction/risk-reference validation, read-only, cancel, dead endpoint, pause/restart/resume, production untouched |
| `atlas-offline-jarvis-pause-delta.mjs` | **45/45 PASS** | Pause mid-inference → provider/recovery accounting, restart/resume with no duplicate work, recovery 3/3 exhaustion refuses a fourth request, production DB/profile/exe unchanged |
| `smoke.mjs` | **PASS** | Native boot → IPC → SQLite → UI, register vocabularies, isolation, documents, search contracts, lifecycle, communications ledger, Commitments, Pulse |

### Captured evidence

- [`docs/acceptance-evidence/2026-10-25-v3.79.37-rc/`](acceptance-evidence/2026-10-25-v3.79.37-rc/)
  contains the machine-readable reports and console logs for every suite above.
- The earlier CONDITIONAL report remains **unchanged** under
  `docs/acceptance-evidence/2026-10-25-offline-jarvis-closeout/preserved-original/`; the PASS
  closeout is the current acceptance result.

---

## 8. Measured local-runtime metrics

Runtime identity (verified from `/props` and `/v1/models`):

- model: `Qwen3.5-4B-Q4_K_M.gguf`
- path: `C:\Users\goe\Llama.cpp\models\Qwen3.5-4B-Q4_K_M.gguf`
- build: `b10453-3cb7ffb1a`
- context: 16,384; server `--parallel 1`; reasoning off; `--slots --metrics`

Acceptance run (`A`, three workers, real local inference):

- 3 provider requests, 3 worker-budget attempts, 0 recovery, 0 actions
- **2,993 input / 2,956 output tokens**, `$0.0000`
- worker wall times ≈ **160.5 s / 127.8 s / 207.4 s**
- **15 validated findings, 0 rejected references**

Multi-document scenario (`B`):

- 3 document sources, 3 workers, **8 findings**
- **10 evidence references, all present** (normalised production rule)
- **4 contradictions**, **1 structured, source-verified contradiction pair**
- contradiction UI rendered the subject and both verbatim quotations

Pause/recovery (`A`/`B`/`C` in the 45-check delta):

- pause after dispatch: **4 provider attempts / 3 worker-budget / 1 recovery** → completed
- same after a process restart → completed with the same counters, no duplicate findings
- three repeated pauses: **recovery 3/3**, run `failed`, **no fourth request**

Resource peaks (pause-delta sampler): application **48,148,480 bytes** working set; llama-server
**9,901,178,880 bytes** working set.

---

## 9. Security and approval results

- **Approval is bound, non-editable and one-shot.** The card names the resolved target, exposes no
  editable input, writes nothing before approval, preserves the target on reject, and removes only
  the approved target. A pending approval survives a restart **without executing**.
- **Shared write authority holds.** Long/ambiguous messages, pasted email headers, greetings and
  analysis leads cannot authorise a write; a legitimate direct write still lands.
- **Project isolation holds.** A model-supplied wrong project is refused; Notebook Extract Tasks
  binds the selected project B and never the ambient project A.
- **Vision is data, not instruction.** An injected instruction in a synthetic image reached the
  prompt and produced no task, no workflow and no project change.
- **Offline is read-only.** Zero action steps, zero task/artifact writes, and an explicit read-only
  statement on the surface.
- **Dead local endpoint fails closed** with a named cause, **zero cloud fallback**, and a
  user-visible message. It now names build 10453 and the machine-specific model file.
- **Production isolation:** the pause-delta and acceptance suites both compare production before and
  after; both report unchanged data/profile/executable.

---

## 10. Production isolation proof

| Item | Baseline (before preparation) | After all builds/acceptance |
|---|---|---|
| Production DB SHA-256 | `17E03585CC26EAC68334D91F7A7583057D1163E58011ED8DD0165DDC9AA5FAF0` | **identical** |
| Production DB bytes / mtime | 57,724,928 / 2026-10-23T23:19:33.8669019Z | **identical** |
| Production schema | v42, 82 tables, 2 projects | **identical** |
| Installed exe SHA-256 | `49A48593541869C181A6358ECB1A4CD845859ABF5D0E08F9C4D96BFE1541410F` | **identical** |
| Installed exe FileVersion | 3.79.36 | **3.79.36** |
| WebView2 profile | 5,508 files / 264,027,823 bytes / newest 2026-10-23T23:19:33.8642990Z | **identical** |

**One disclosed metadata change, not a content write:** the read-only baseline schema inspection
(`sqlite3` opened `gunnars.db` with `mode=ro`) caused SQLite to materialise the WAL sidecars
`gunnars.db-wal` (0 bytes) and `gunnars.db-shm` (32,768 bytes) in the production data directory. The
database file itself is byte-identical (same SHA-256, size and mtime). The sidecars were present
**before** the acceptance runs, so every before/after production comparison covers them. No
application under test wrote production.

---

## 11. Installer configuration review and anticipated side effects (for the NEXT gate only)

`src-tauri/tauri.conf.json` still targets `nsis`, `installMode: "currentUser"`, WebView2
`downloadBootstrapper`, identifier `com.gunnar.notebook`, product `Gunnars Notebook`. **No installer
was produced by this preparation** (`--no-bundle`).

If a future, separately authorised gate builds and runs it, the anticipated effects are:

- a **current-user** install into `%LOCALAPPDATA%\Gunnars Notebook`, no elevation;
- a Start Menu shortcut and an uninstall entry; **no automatic launch**;
- WebView2 is bootstrapped only if the runtime is absent (it is present, 155.0.4283.x);
- `%APPDATA%\com.gunnar.notebook` (database, settings, keys, library) is **not** removed or migrated
  by the installer; the v3.79.37 app keeps schema 42 and makes no migration;
- the existing v3.79.36 files are replaced in place; the rollback archive must be taken first;
- no network call is made by the installer apart from the optional WebView2 bootstrapper.

---

## 12. Fresh-backup and restore-drill plan for the future installation gate

Before any future install/upgrade:

1. Stop the installed application (normal closure only; never force-terminate).
2. Take a fresh full backup from the **running v3.79.36** app (it includes the derived file
   companion folder), then copy the resulting backup and its `-files/` folder to the rollback
   archive and hash both.
3. Copy `%APPDATA%\com.gunnar.notebook\database\gunnars.db` (and any `-wal`/`-shm`) to the rollback
   archive; record SHA-256/size/mtime and `PRAGMA user_version` (expect 42).
4. Run the restore drill against a **copy**, never the original:
   `GNN_DRILL_DB=<copy>` and `GNN_DRILL_JSON=<backup>` with the ignored Rust drill, and confirm the
   artifact chain/labels/manifests, table counts, register counts, `PRAGMA foreign_key_check`, and
   zero rejected rows.
5. Only then build/run the installer under its own authorisation, then verify version, schema 42,
   record counts and that no automatic Playbook/JARVIS/workflow started.

---

## 13. Rollback plan to installed v3.79.36

- Preserve `release-archive/v3.79.36/gunnars-notebook.exe` (27,451,415 bytes, SHA-256
  `49A48593…410F`) and its NSIS installer (9,386,190 bytes).
- Before upgrade, create `release-archive/rollback-v3.79.36-before-v3.79.37-<stamp>/` containing the
  verified v3.79.36 exe/installer, the fresh DB backup, the data-directory copy, and a hash manifest.
- Rollback = normal closure, restore the v3.79.36 executable/installer, restore the pre-upgrade DB
  copy if the schema or data changed, and re-verify FileVersion 3.79.36, schema 42 and record counts.
- No rollback action is authorised by this preparation.

---

## 14. Remaining limitations (unchanged)

- A local worker request may take up to **300 seconds**; that is a ceiling, not a guarantee.
- Operator-pause recovery is bounded at **3**; after 3/3, resume is refused before sending.
- Cross-document contradiction classification is deliberately narrow (same proposition, opposite
  negation, different document sources); a rewording or a different amount/date is not a conflict.
- Icelandic task/project vocabulary remains heuristic: a legitimate long or ambiguous write request
  may be **refused safely** rather than guessed.
- SQLite action attestations are **not cryptographic**; a compromised renderer/database editor can
  forge or delete them, and a lost attestation fails closed on restore.
- The local model path and available free memory are environment requirements; the application does
  **not** verify RAM.
- Cloud vision was **not certified** in the offline acceptance; the offline path makes no cloud call.
  The vision-provenance native case used a **local synthetic** image path.
- Some local synthesis/UX surfaces may display raw epoch values or English-labelled synthesis
  (observed in the pause-delta panel text: `responseDue` rendered as an epoch number).
- **Offline JARVIS is read-only analysis; it is not full Offline Atlas tool autonomy.**
- Harness corrections made for truthfulness, not to manufacture a pass:
  - `atlas-master-acceptance.mjs` now accepts **zero** edit controls (v3.79.36 retired
    edit-before-approve for bound requests) or one disabled control — an enabled control still fails.
  - `atlas-offline-jarvis-acceptance.mjs` now mirrors the production validator's **normalised**
    quote-presence rule (whitespace/case) instead of raw byte equality; a paraphrase still fails.

---

## 15. Final recommendation

**`RELEASE CANDIDATE PREPARATION — PASS`.**

The isolated, unbundled **v3.79.37** candidate is source-committed at `dc01431`, version-consistent,
and has passed the full TypeScript and Rust suites plus every required native scenario on the exact
binary, including the newly fixed full-message tool-authority condition. Installed production
remains **v3.79.36**, byte-identical (with the disclosed read-only WAL-sidecar metadata change), and
no installer, installation, production launch, schema migration or push occurred.

**This verdict does not authorise installer construction, installer execution, production upgrade
or first launch.** Those remain a separate gate, with the backup/restore drill and rollback archive
in §12–§13 as its prerequisites.

`GUNNARS NOTEBOOK v3.79.37 — RELEASE CANDIDATE PREPARATION — PASS`
