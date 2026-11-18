# A5 — JARVIS, Missions, Watches, notifications and automation (read-only source audit)

**Agent:** A5 · **Method:** source inspection at frozen HEAD. No build/native run.
**Lead-Architect spot-check:** A5-F1 (unconditional Mission/watch success wording)
re-read and confirmed in `toolExecutor.ts:12747-12755,12876-12879`.

## Findings

| ID | Severity | Status | Summary | Key evidence |
|---|---|---|---|---|
| A5-F1 | P1 | **VERIFIED (Lead spot-check)** | While proactive monitoring is OFF (default and fail-closed), `create_mission` and `watch_for_event` still create a pending row and reply "I'll keep on …" / "I'll let you know …". Missions are evaluated only from `AutonomousAgent.tickInterval()`; event triggers start only inside `AutonomousAgent.start()`. The commitment is silently inert. | `toolExecutor.ts:12647-12755,12835-12879`, `AutonomousAgent.ts:279-282,592-604`, `autonomousAgent/index.ts:111-129`, `useAiSettingsStore.ts:253-255,339-346`, `commitmentRuntime.ts:19-24` |
| A5-F2 | P2 | VERIFIED (source) | `sendOsToast` does not await `sendNotification` and returns true; `atlasMessenger` ignores the return and reports `sent`. A failed Telegram push returns before the in-app chat record, so an away-user can lose the finding. | `osToast.ts:28-36`, `atlasMessenger.ts:91-115` |
| A5-F3 | P2 | VERIFIED (source) | Mission/watch creation returns `metadata.notApplied` + "not verified" after the row may already exist (create succeeded, list failed); no compensation. Violates the `wasApplied()` contract; a retry may duplicate. | `toolExecutor.ts:12702-12748,12835-12873` |
| A5-F4 | P2 | VERIFIED (source) | `addApprovalRequest` catches `agent_approval_save` failure and only `console.warn`s; the card stays in memory and disappears on restart with no visible warning. | `useAutonomousAgentStore.ts:171-201`, `toolExecutor.ts:4552-4596` |
| A5-F5 | P3 | VERIFIED (source) | JARVIS builds its `ExecutionContext` without a `cancellation` field, so the executor's last write-boundary check cannot see a cancellation that lands after the engine check. Authority/approval/read-back still protect data. | `jarvis/engine.ts:2949-2974,2688-2700`, `toolExecutor.ts:4908-4913` |
| A5-F6 | P3 | VERIFIED (design trade-off) | An event occurrence is marked handled before evaluation; a throwing evaluator logs `appError` but writes no visible failed-watch Activity row, so one occurrence is silently dropped (at-most-once). | `eventTriggers.ts:113-141`, `intentRunner.ts:742-748` |

## Architecture verified (FACT / PATH / CONSTRAINT)

- **Workers read-only and tool-less** (`worker.ts:89-113`; cloud transport sends
  no tools `transport.ts:179-191`; evidence verified against supplied sources,
  cross-project refs refused `worker.ts:488-608`).
- **Parent-only writes through ONE executor** (`engine.ts:307-309,2632-2700`;
  plan validation `plan.ts:598-704`).
- **No completion while pending/failed/awaiting approval**
  (`engine.ts:2999-3037`).
- **Restart semantics:** in-flight reads return to pending; in-flight writes fail
  closed and are never retried; cloud restores require re-authorisation
  (`store.ts:721-775`, `runIntegrity.ts:640-685`).
- **Missions:** chat creation CREATE-ONLY, project- and target-bound
  (`chatAuthority.ts:128-143`, `mutationAuthority.ts:680-691`); evaluation
  deterministic; one claim-token-guarded Rust outcome writer
  (`commands/operator.rs:740-797`).
- **Scheduled intents:** TypeScript conditions; time commitments run on the app
  heartbeat independently of proactive monitoring (`commitmentRuntime.ts:59-126`);
  Missions run before the planning rate gate (`AutonomousAgent.ts:585-604`).
- **Event watches:** chat grants CREATE-ONLY, one-row, event-bound, notify-only
  (`chatAuthority.ts:795-831`); dedup `(commitmentId,eventId)`
  (`eventTriggers.ts:56-81`); a fired watch stays armed (`intentRunner.ts:709-715`).
- **Proactive monitoring:** default OFF and fail-closed; manual vs automatic pause
  distinct; automatic resume cannot override manual (`useAiSettingsStore.ts:253-255`,
  `startDecision.ts:18-29`, `AutonomousAgent.ts:343-430,1329-1379`).
- **Playbook quarantine:** `AUTOMATIC_PLAYBOOK_EXECUTION_QUARANTINED = true`;
  fail-closed gate; bound card predicate (`PlaybookEngine.ts:73`,
  `automaticExecutionGate.ts:97-129`, `humanApproval.ts:180-209`).
- **Human approval:** gated set includes `delete_*`, `folder_*`,
  `publish_artifact`, `sync_calendar` only when `preview:false`; non-forgeable,
  argument-bound, consumed atomically (`humanApproval.ts:65-127,412-462`,
  `toolExecutor.ts:4891-4906`).

## Documentation vs source

Phase B/JARVIS, Mission, event-watch, proactive-monitoring, Playbook-quarantine
and human-approval claims broadly match the source. The material gaps are
**operational honesty** (A5-F1), **delivery confirmation** (A5-F2), **partial
creation reported as no change** (A5-F3) and **approval durability** (A5-F4).

## Classification

JARVIS read-only workers / parent-only writes / approval reconciliation /
restart / Mission evaluation / event watch / proactive fail-closed defaults /
Playbook quarantine: IMPLEMENTED + SOURCE-VERIFIED. Runtime (native/live) NOT
re-run by this agent.
