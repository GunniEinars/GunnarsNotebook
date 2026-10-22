# v3.79.33 corrective — native acceptance evidence

Built binary: `src-tauri/target/x86_64-pc-windows-gnu/release/gunnars-notebook.exe`
(27,426,101 bytes, SHA-256 `3841432E…D05C3045`).
All runs used an isolated `GUNNARS_DB_PATH`; the installed data was not opened.
These results are from the FINAL rebuild after the `scheduleAutoResume` precision
fix.

Historical build-time note: when these runs were made the installed base was
v3.79.32. v3.79.33 was installed later, on 2026-10-22, and passed its first
launch — see the installation record in `RELEASE_MANIFEST.md` beside this file.

## `.e2e-tauri/atlas-auto-pause.mjs` — 18/18 PASS

Fake model, isolated database, real WebView2 controls.

| ID | Assertion |
|---|---|
| F1 | Dashboard reports `running` after the real Settings save / Dashboard state |
| A1 | Global Atlas turn pauses with reason `automatic` |
| A2 | Proactive cancellation token becomes `cancelled` at turn start |
| A3 | The operator's turn is still running while proactive work is paused |
| F2 | Dashboard label names the automatic pause |
| A4 | Proactive stays paused after the interactive turn ends |
| C1 | Automatic resume after the configured 1-minute inactivity delay |
| C2 | Pause reason cleared on resume |
| B0 | A Notebook Atlas turn starts through the real Notebook chat |
| B1 | Notebook turn pauses with reason `automatic` |
| B2 | Proactive token cancelled for the Notebook turn |
| C3 | Automatic resume works after the Notebook turn |
| D1 | Manual Pause records reason `manual` |
| F3 | Dashboard label names the manual pause |
| D2 | Manual Pause is NOT auto-resumed after the configured delay |
| E1 | Turning monitoring OFF reports `disabled` |
| E2 | Monitoring stays off; no automatic resume |
| E3 | No task row was created by any paused proactive work |

The fake model was used only to keep the operator turn open; the assertion is
about the real agent state, not model output.

## `.e2e-tauri/atlas-autonomy-safety.mjs` — 25/25 PASS

Re-ran the Phase A control-plane acceptance on the corrected binary: shared
Settings/Dashboard switch, Settings OFF stops the loop, no AI request while OFF,
on-demand chat works while proactive is OFF, model cannot enable autonomy,
high-impact delete still renders the shared ApprovalCard, frozen project refuses
a write, pause during an in-flight planning call prevents the planned write,
Playbooks remain quarantined, and durable permissions/goals survive a restart
with a corrupt record failing closed.

## `npm run test:e2e:tauri` (smoke) — PASS

The full native smoke suite passed on the corrected binary, including the five
register status vocabularies, multi-project isolation, generated-document
library, search IPC contracts, communications ledger, Atlas Commitments and
Routines, Deliverable Issuance Control, Project Pulse, Onboarding and lifecycle.

The Deliverable Issuance section now opens the proactive switch through the real
Dashboard control for its Mission-evaluation window and turns it off afterwards.
That is a harness correction, not a relaxation: proactive monitoring is `false`
by default from v3.79.33, and Mission evaluation is part of that opt-in loop.

## Unit / Rust

- `npx tsc --noEmit` → 0 errors.
- `npx vitest run` → **7,195 passed / 22 skipped (7,217 tests, 415 files)**.
- `cargo test -- --skip export_bindings --test-threads=1` → **548 passed /
  0 failed / 10 ignored**.
- `npm run lint` → 0 errors.
