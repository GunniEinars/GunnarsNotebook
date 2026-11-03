# Event-watch chat authority — native and unit acceptance evidence

Date: 2026-11-03
Branch: `feat/atlas-b2-project-intelligence`
Phase A commit (status authority): `7d4d7901a3b5b8e5bbd5a9373b489c1a63214c24` (tree
`6e458ecc40d927039f1329a77eb145b370422dc0`)
Phase B (this evidence): committed in the immediately following local commit
`fix(atlas): authorize notification-only event watches from chat`.

## Artifact

- Binary: `src-tauri/target/x86_64-pc-windows-gnu/release/gunnars-notebook.exe`
- Size: 28,322,204 bytes
- SHA-256: `21F461771BCB22645C5EB1EE2D87EC47E2DE7AFBA34964ADB32B1799B77568DE`
- Built from the changed source with `npx tauri build --no-bundle --target
  x86_64-pc-windows-gnu`. Not installed, not bundled, not pushed.

## What was tested

### 1. Legacy Part 18 — semantic event trigger

`GNN_E2E_AUTONOMY=1 node .e2e-tauri/atlas-e2e.mjs` (Part 18 only, then as part of the full suite):

- **10/10 assertions passed.**
- The watch was created through the real tool path (`watch_for_event` → the ONE executor →
  `scheduled_intent_create`), not by a database shortcut.
- The row stores `trigger_kind='event'`, `event_type='task.completed'`,
  `event_filter={"entityId":"<canonical task id>","entityType":"task"}` and `action='notify'`.
- A real task mutation fired exactly ONE notification; `fired_at` was stamped once; the watch
  remained armed; exactly one watch row existed; the identically-titled sibling task in the other
  project was untouched.

### 2. Dedicated watch authority harness

`node .e2e-tauri/event-watch-authority.mjs` on the isolated, guarded root with the scripted
localhost provider:

- **38/38 checks passed.** Machine report:
  [`native-event-watch-authority-report.json`](native-event-watch-authority-report.json).
- Refused with **no row created**: read-only question, negated request, quoted request, missing
  target, ambiguous target, unsupported event (risk "completed"), model-chosen wrong target,
  model-chosen wrong event, model-chosen wrong project.
- Created exactly one row for an explicit request, bound to the canonical task id, the supported
  `task.completed` event, the bound project and `action=notify`; the user saw the confirmation.
- A duplicate request did **not** create a second observer ("Already watching …").
- Cancellation set the row to `cancelled`; a fresh request created exactly one new pending row.
- Both rows survived a real process restart.
- After restart, the EXISTING event-trigger runtime fired the pending watch once on a real task
  mutation, recorded the result, kept it armed, and the cancelled row never fired.
- No Mission row, scheduled/Playbook intent, proposal or new task was created. The sibling task in
  the other project remained untouched.

### 3. Unit and type gates

- `npx tsc --noEmit`: **0 errors**.
- Full unit suite: **8,993 passed / 25 skipped / 0 failed** across 525 files (542 files total:
  525 passed, 17 skipped).
- Focused: `eventWatchAuthority.test.ts` (26), `missionStatusAuthority.test.ts` (34),
  `atlasRuntime`, `chatAuthority`, `mutationAuthority`, `registerTargeting`, `missionChatAuthority`,
  `taskChatAuthority`, `sandboxEnforcement`, `toolInvariant` — all green.

### 3b. Closeout rerun (2026-11-03, changed-source binary `21F46177…68DE`)

Every gate below was re-run against the built, unbundled `gunnars-notebook.exe` (28,322,204 bytes,
SHA-256 `21F461771BCB22645C5EB1EE2D87EC47E2DE7AFBA34964ADB32B1799B77568DE`) and the isolated
guarded root. Results are the actual rerun results, not a restatement:

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | 0 errors |
| Full unit suite | 8,993 passed / 25 skipped / 0 failed (525 files) |
| `.e2e-tauri/event-watch-authority.mjs` | 38/38 |
| Legacy Part 18 (`GNN_E2E_ONLY="Part 18" GNN_E2E_AUTONOMY=1`) | 10/10 assertions |
| `.e2e-tauri/mission-status-authority.mjs` | 28/28 |
| `.e2e-tauri/one-atlas-cloud-fixture-acceptance.mjs` | 34/34 assertions |

The full legacy suite was not re-run to completion and is **not** claimed green: Parts 12/13 remain
the HTTP-bridge "writes fail closed" gap and Part 23 is the stale state-report fixture (see §4).

### 4. Full legacy suite

`GNN_E2E_AUTONOMY=1 node .e2e-tauri/atlas-e2e.mjs` was run in full. **It is NOT claimed green and
did not finish successfully.**

- Part 18 passes (10/10).
- Parts 12 and 13 fail on the documented, pre-existing HTTP-bridge gap: the bridge deliberately
  supplies no chat authority, so writes fail closed.
- Part 23 stops on a **stale fixture**: its state-report message `AF-303 er í vinnslu` still
  queues an `update_deliverable` write, which the accepted status authority correctly refuses, so
  the Mission proposal it waits for is never raised and the suite aborts waiting for an Approve
  button. This is a fixture defect (the accepted contract is that a state report authorises no
  write), not a watch-authority defect.

## Watch creation versus execution — the safety finding

`watch_for_event` is a **definition write**: it persists exactly one `scheduled_intents` event row.
It calls no model, starts no worker, creates no task/Playbook/Mission and fires no tool at creation
time. It arms the **existing** event-trigger runtime (opt-in proactive monitoring) so that a future
matching domain event delivers a notification or runs a read-only Skill. A chat-created grant binds
`action: notify` only, so `run_skill` is refused: the watch is a notification commitment, not an
execution grant. Cancellation and restart are the existing `scheduled_intents` lifecycle.
No new watcher, scheduler, agent, executor, Playbook or database table was added.

## Definition deduplication versus delivery deduplication

These are two different rules and must not be conflated:

- **Definition deduplication (at creation).** The handler lists pending watches and refuses an
  equivalent `(eventType, canonical entityId, action)` as "Already watching …". The durable row is
  the identity, so a duplicate request creates no second observer. A cancelled row is not pending,
  so a fresh request after cancellation creates exactly one new observer.
- **Repeated firing (while armed).** An event watch has no cadence. A firing stamps
  `fired_at`/`result_summary` and **leaves the row `pending` with `fire_at` unchanged**, so a later
  DISTINCT event on the same row fires again. A task completed, reopened and completed again is two
  notifications from ONE watch. The native run confirms the row remained armed after the first
  occurrence (`status=pending`) and that exactly one row existed.
- **Delivery deduplication (per event).** Event delivery is idempotent by EVENT identity, not by
  watch: the dispatcher collapses one event id per session and the Activity occurrence key is the
  event id. A duplicate delivery of the SAME event therefore produces one notification; it does not
  arm or clone the watch.

So a chat-created watch is **not one-shot**. It is a standing notification commitment that fires on
every later distinct matching event until it is cancelled, paused, expired (project or watched row
deleted) or the existing proactive runtime is disabled.

## Authority boundaries

- Explicit watch command only; questions, state reports, negations and quoted instructions create
  no grant.
- The app must have established the project; the model cannot choose it.
- Exactly one app-resolved target row (task/rfi/risk/deliverable), resolved before inference.
- The named event concept must be supported by that entity; unsupported concepts are refused
  rather than broadened.
- Grant fields: `title`, `eventType`, `action`; `entityName` is a selector. A different target,
  event, project, `run_skill`, or a sibling field is refused.
- Single-use; replay refused. Duplicate pending observers are refused by the handler's durable
  identity check. Success is claimed only after a read-back.

## Fixture correction (test-only)

The legacy Part 18 synthetic task title was `E2E-EVENT — Ljúka steypu`. The noun `EVENT` is the
calendar register's pattern, so the activation request classified as a calendar turn and the task
update (which used `title`) was refused. The fixture now uses the neutral title
`E2E-STEYPA — Ljúka steypu` and the established `targetName` selector. The user command's intent,
the watched task and the isolation sibling are unchanged; no assertion was weakened.

## Limitations

- Chat-created watches are notification-only; `run_skill` watches are refused there.
- No Undo or operation-log entry is written for a watch.
- Approval and consent are unchanged: watch creation is not in the high-impact approval set; any
  cloud chat turn still passes the existing consent gate.
- Live-model quality was not verified; the native provider is a scripted localhost stand-in.
- A task title containing a register noun (`event`, `watch`, `task`, …) can still be misclassified
  by the legacy classifier; the app refuses rather than guessing.
- The full legacy suite remains partial for the reasons above.
- This is builder acceptance, not an independent review or a release. Nothing is installed,
  tagged, pushed or bundled.
