# Test matrix — ONE ATLAS full-system audit

**Frozen source:** `37112cb` / tree `ee3db8c`.
**Audit binary (unbundled):** `src-tauri/target/x86_64-pc-windows-gnu/release/gunnars-notebook.exe`,
28,330,908 bytes, SHA-256
`AE564D01F9AD6B6EF7755535192C48C8502306DFD5AD8F49144ABAF401D7C633`,
FileVersion `3.79.38-rc.1`.
**Data root:** native harnesses create their own disposable roots via
`.e2e-tauri/lib/test-launch-guard.mjs`; no production root/profile was used.

Legend: **PASS** / **FAIL** / **PARTIAL** / **NOT TESTED**. A gate not executed
is never written as PASS.

| # | Gate | Command | Result | Evidence |
|---|---|---|---|---|
| 1 | TypeScript | `npx tsc --noEmit` | **PASS** (exit 0) | `gate-tsc.log` |
| 2 | Full renderer unit | `npm run test` | **PARTIAL** — 549 files: 528 passed, 4 failed, 17 skipped; 9,109 tests: 9,060 passed, 24 failed, 25 skipped; 303.9 s | `gate-unit.log` |
| 2a | Four flagged unit files, isolated | `npx vitest run <file>` ×4 | **PASS** — 78/78 across all four | this report §"Unit flakiness" |
| 3 | Full ESLint | `npm run lint` | **FAIL (1 test-only error)** — `prefer-const` at `meetingExtractionRealModel.benchmark.test.ts:147`; 5,150 warnings | `gate-eslint.log` |
| 4 | PowerShell lint | `npm run lint:ps1` | **PASS** — 19 scripts clean | `gate-ps1.log` |
| 5 | Full Rust | `cargo test -- --skip export_bindings --test-threads=1` | **PASS** — 707 passed, 0 failed, 11 ignored, 66 filtered (export_bindings), 278.77 s | `gate-rust.log` |
| 6 | Native Tauri smoke | `node .e2e-tauri/smoke.mjs` | **PASS** — `EXITCODE=0`, "SMOKE TEST PASSED" | `native/gate-smoke-2.log` |
| 7 | Cloud consent modes | `node .e2e-tauri/one-atlas-cloud-consent-modes.mjs` | **PASS** — 45/45 assertions, `EXITCODE=0` | `native/gate-consent-modes.log` |
| 8 | Active consent indicator | `node .e2e-tauri/one-atlas-cloud-consent-indicator.mjs` | **PASS** — 39/39 assertions, `EXITCODE=0` | `native/gate-consent-indicator.log` |
| 9 | Mutation-authority regressions | covered by unit (`projectWriteAuthority`, `taskChatAuthority`, `mutationAuthority` suites) | **PASS (unit)**; native NOT TESTED | `gate-unit.log` |
| 10 | Grounded state answers | `node .e2e-tauri/atlas-state-grounding.mjs` | **PASS** — 51/51 assertions, `EXITCODE=0` | `native/gate-state-grounding.log` |
| 11 | JARVIS workday | `.e2e-tauri/jarvis-workday-acceptance.mjs` | NOT TESTED this audit | — |
| 12 | Mission creation / lifecycle | `.e2e-tauri/lifecycle-ui.mjs` | **FAIL** — 3 assertions (see §"Lifecycle UI") | `native/gate-lifecycle-ui.log` |
| 13 | RFI/deliverable status authority | `.e2e-tauri/mission-status-authority.mjs` | NOT TESTED this audit | — |
| 14 | Event Watch | `node .e2e-tauri/event-watch-authority.mjs` | **PASS** — 38/38 checks, `EXITCODE=0` | `native/gate-event-watch.log` |
| 15 | Meeting extraction/approval | `.e2e-tauri/atlas-meeting-review.mjs` | NOT TESTED this audit | — |
| 16 | RAG ingestion/retrieval | no single gate; A2 source + unit | NOT TESTED natively | — |
| 17 | Memory/conversation continuity | `conversation-history-integrity.mjs` etc. | NOT TESTED this audit | — |
| 18 | HTTP/Telegram supported contracts | source + unit (`telegramChatPath`, `oneAssistant`) | **PASS (source/unit)**; native NOT TESTED | — |
| 19 | Dashboard/navigation/i18n | source + unit guards | **PARTIAL** — source findings A7; guards not re-run individually | — |
| 20 | Restart/offline/recovery | smoke covers reload + lifecycle + commitments; hard crash/offline NOT TESTED | **PARTIAL** | `native/gate-smoke-2.log` |

---

## Unit flakiness (gate 2)

The full parallel run reported **4 failed files / 24 failed tests**. All four
files were re-run **individually** and **passed**:

| File | Isolated result |
|---|---|
| `src/renderer/tests/projectWriteAuthority.test.ts` | 17/17 pass, exit 0 |
| `src/renderer/tests/artifactEditTool.test.ts` | 5/5 pass, exit 0 |
| `src/renderer/tests/artifactTypeCanonicalization37920.test.ts` | 12/12 pass, exit 0 |
| `src/renderer/tests/acceptanceIsolation.test.ts` | 44/44 pass, exit 0 |

The full-run symptom was `TypeError: Cannot read properties of undefined
(reading 'execute')` on `toolExecutor` after `await import('../lib/toolExecutor')`
— a module-load/import failure under parallel load, not a product assertion
failure. This matches the documented load-sensitivity. It is still a **test
reproducibility defect**: "the full suite is green" is not reproducible in one
run on this machine. Classified P2 test-quality (F-TEST-01).

---

## ESLint (gate 3)

The single error is the known test-only `prefer-const` in
`meetingExtractionRealModel.benchmark.test.ts:147` (`createTaskCalls` never
reassigned). It is not production code and not a release blocker by itself, but
`npm run lint` exits non-zero, so the stated Definition of Done ("eslint 0
errors") is **not met** on this tree. Classified P2 release-hygiene
(F-LINT-01).

---

## Rust (gate 5)

Run single-threaded with `--skip export_bindings` (never bare `cargo test`, to
avoid regenerating bindings without the `bigint→number` fix). Result:
**707 passed; 0 failed; 11 ignored; 66 filtered out; 278.77 s.** The suite boots
real on-disk SQLite in several tests, which is why single-threaded execution is
mandatory.

---

## Not tested — explicit list

Cloud consent indicator, JARVIS workday, Mission lifecycle, RFI/deliverable
status authority, Event Watch, meeting extraction/approval, RAG end-to-end,
memory continuity, Telegram/HTTP native contracts, dashboard/i18n native
screenshots, hard-crash/offline recovery, backup/restore drill, installation and
upgrade. These are **NOT TESTED**, not passed.
