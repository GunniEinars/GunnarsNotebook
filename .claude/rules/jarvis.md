---
paths:
  - "src/renderer/lib/jarvis/**"
  - "src/renderer/lib/playbooks/**"
  - "src-tauri/src/commands/jarvis_local.rs"
  - "src/renderer/components/**/JarvisWorkflowPanel*"
  - "src/renderer/store/useJarvisStore.ts"
  - "src/renderer/lib/atlasRuntime/turnAuthorityInput.ts"
  - "src/renderer/tests/jarvis*.test.ts*"
  - "src/renderer/tests/playbook*.test.ts"
---

# JARVIS supervised workflows and Playbooks

Path-scoped rules. Claude Code loads this automatically for matching files; other agents: AGENTS.md lists this file, read it before changing this area. The incident history behind each rule is in docs/history/agent-instructions-2026-11-17/ (search the section title in the origin tag).

JARVIS is the ONE worker pool (read-only workers, parent-only writes). No second worker pool, queue, scheduler, executor, approval system or memory store. Contracts: `docs/ATLAS_JARVIS_PHASE_B.md`, `docs/ATLAS_OFFLINE_JARVIS_TRANSPORT_FOUNDATION.md`.

## Key files

| File | Purpose |
|---|---|
| `src/renderer/lib/jarvis/` | `plan.ts`, `worker.ts`, `synthesis.ts`, `engine.ts` (scheduling, checkpoints, parent-only execution via `toolExecutor`, restore), `approvalBridge.ts` (one-way notification from the ONE `ApprovalCard` path), `store.ts` (`app_state` document `gunnars_notebook_jarvis_runs`, no SQLite migration), `index.ts`, `transport.ts` (ONE seam), `attemptLedger.ts` (ONE ledger), `turnAuthority.ts`, `toolAuthority.ts`, `instructionBoundary.ts`, `runIntegrity.ts` |
| `src/renderer/lib/atlasRuntime/turnAuthorityInput.ts` | The ONE turn-provenance decision |
| `src-tauri/src/commands/jarvis_local.rs` | `jarvis_local_worker_status` / `_chat` / `_cancel`, loopback only |
| `src/renderer/components/ai/JarvisWorkflowPanel.tsx`, `store/useJarvisStore.ts` | The one UI surface and state mirror |
| `src/renderer/lib/playbooks/automaticExecutionGate.ts` | The ONE fail-closed automatic-execution gate |
| `src/renderer/components/ai/ApprovalCard.tsx` | Bound, one-shot approval shared by JARVIS, Playbook, loop |

## Rules

### Workers, parent, authority
- Only the parent writes. A worker cannot modify, publish, delete, change permissions, grant approval, spawn a worker, choose tools or leave its project scope. Up to three read-only workers; ceilings live in `JARVIS_LIMITS` (`types.ts`) and are re-validated on load.
- Workers cite a SUPPLIED source id plus a verbatim, meaningful quote (not a bare id or one word). Drop invented references and absent quotes; a worker with no verifiable finding fails.
- A project id, tool name or unknown step id in a synthesis payload is discarded. Authority comes from the user's request, never from worker output or synthesis; mutation authority, write envelope, project lifecycle, human approval and read-back apply unchanged.
- A failed worker withholds every action. No completion while pending, failed or awaiting approval; a read-back failure is a failure.
- Validate a plan before execution AND on load (`app_state` is user-editable and travels in a backup). Run, plan and source project scope must agree before any provider request; exclude a cross-project source before it is sent.
- `start_jarvis_workflow` is a planning read (`CROSS_CUTTING` in `atlasRuntime.test.ts`, `KNOWN_READS` in `sandboxEnforcement.test.ts`); its actions are ordinary writes through the same executor.
- Entry points: an explicit marker in the user's own message (`JARVIS`, `keyrðu verkflæði`, `samhliða greining`, `samhliða greiningu`, `vinna í bakgrunni`, `run a workflow`, `analyze ... in parallel`, `analyze ... separately`), the advertised `start_jarvis_workflow`, `proposeJarvisWorkflow()`. Pasted content never supplies a marker.
- JARVIS is independent of proactive monitoring (OFF does not disable it, auto-pause does not cancel it); proactive code may only call `proposeJarvisWorkflow()` (paused, executes nothing until Resume). Supervision uses `eventBus` `timer:minute`. A cloud run never silently spends cloud credit under an explicit Local AI setting.

### Cloud workers and approvals
- Pause/Resume/Cancel are run-scoped. Cancel prevents new model calls and writes and removes the pending approval row AND card; an in-flight action may settle. Restart pauses in-flight runs, retries read-only steps, reuses completed analysis/synthesis, never retries an in-flight write.
- Worker mode is app-decided: `JarvisWorkerMode = 'extraction' | 'analysis'`. Extraction declares `{ taskProfile: 'tool_use', readOnly: true }` (DeepSeek Direct sends `thinking: { type: 'disabled' }`); analysis keeps `tool_use` (`low` band); synthesis keeps its own profile; no effort control records `reasoningMode: null`.
- `maxWorkerTokens` (2,400) is the VISIBLE allowance, reasoning reserve added on top at the provider boundary; `WORKER_VISIBLE_TOKEN_FLOOR/CEILING` 2,400/4,096. Truncated = `finish_reason: "length"` OR an unclosed JSON object; a closed-but-malformed object does not grow the budget. One bounded retry (two-attempt cap) with a larger visible allowance and a compact-output instruction; at the ceiling fail with the named limit.
- An approval is verified into the run: on resolution re-read the persisted publication (same revision, after the card was raised) before `completed`. Rejection, cancellation or a vanished request stops the run truthfully; `awaiting_approval` only while the request exists; boot and the minute heartbeat reconcile. Reconciliation is idempotent and never executes the tool (the one-shot `HumanApprovalGrant` is the boundary); an unreadable publication fails the run.

### Offline / local transport
- `local` never falls back to cloud and cloud is never consulted offline; `cloud` stays byte-for-byte the Phase B request. Offline is selected ONLY by a marker in the user's own words (a model-requested local run is refused); no global offline mode.
- Local Rust commands accept only the configured loopback endpoint and never call a cloud adapter, Ollama or `ai_text_chat_blocking`. Parse with `reqwest::Url`: HTTP only, exact `127.0.0.1` / `[::1]` / validated `localhost` (normalised to `127.0.0.1`), no userinfo, query, fragment or path beyond `/`, configured port only; `redirect(Policy::none())`, `no_proxy()`, byte-bounded bodies; never forward a redirected POST.
- Pinned identity: alias `qwen3.5:4b`, file `Qwen3.5-4B-Q4_K_M.gguf`, exact production model path `C:\Users\goe\Llama.cpp\models\Qwen3.5-4B-Q4_K_M.gguf` (separators normalised only). Refuse a basename, traversal, encoded separators, alternate/legacy name, substring match and `buildVerified: null`; preflight and chat-response model must agree. The path is a machine-specific deployment dependency; no cloud fallback. `/props` is self-reported: UI says "Matched runtime identity (server-reported)", never authentication.
- Local runs plan ZERO actions (validator AND executor refuse); the local model has no tools, executor, approval path or write credential. Offline JARVIS is read-only analysis, not full Offline Atlas tool autonomy. Synthesis is app-composed from validated findings. Sequential only.
- `jarvis_local_worker_status` returns an ADVISORY `prerequisites` block (pinned path, file presence/size, qualified llama.cpp build 10453, 300 s ceiling, guidance). Free-memory telemetry is reported unavailable and NEVER becomes a threshold or forced disable; the app does not verify RAM.
- Budgets: one attempt per local worker; 16,000 tokens per run (persisted); 300 s per worker (`local_timeout`; operator cancel stays `cancelled`); 5 sources at 2,000 chars. Hard provider ceiling is 3 planned + 3 recovery = 6 actual requests; never raise the three-worker plan budget.
- Three independent gates per step: transport, parse, evidence. Refuse nonexistent reference, cross-project source, absent quote, and a completion claim the worker cannot have made (copula state descriptions stay valid). Contradiction classification stays narrow (same proposition, opposite negation, different documents). Output says "Reference-validated — model-authored".
- Offline intent is durable and non-downgradable (persisted with a digest; any local marker keeps the run local; load, resume, each iteration and worker revalidate; conflicting/missing/edited state fails closed).
- Document text only from a knowledge base linked to the resolved project. Persist and render coverage (PARTIAL flag; unestablished = UNKNOWN); unread documents never count as supplied evidence.
- Cancelling by request id cancels the Rust HTTP request; never kill or restart the shared llama-server. Bound bytes, findings, quotes and stored text; record measured and estimated tokens separately.

### Attempt ledger
- `attemptLedger.ts` owns all counting. `attempts`/`providerAttempts` are monotonic, never refunded; `workerBudgetAttempts` charges the plan; `recoveryAttempts` charges a separate operator-pause allowance (default 3); `recoveryOverflowAttempts` fails the run; `preDispatchCancellations` is the only free outcome.
- Dispatch is a fact: `jarvis_local_worker_cancel` returns `{ cancelled, dispatched, responded }`, results carry `dispatchState`. Proven non-dispatch is free, `unknown` is charged, a timeout is a real attempt. Checkpoint the reservation BEFORE the request; boot finalises a pending reservation as dispatched.
- `reconcileAttemptCounters` is monotonic (`max(stored, summed steps)`, clamp malformed/negative, never lower a consumed budget; a completed model step with no usage record stops automatic continuation). Recovery used up: `resume` refuses BEFORE sending. A completed worker is never repeated; a late response is never committed. `recomposeLocalSynthesis` keeps synthesis `pending` while analysis steps are outstanding.
- Each step persists `workerMode`, `reasoningMode`, `reasoningTokens`, `parseFailures`, `truncatedAttempts`, `retries`. `JarvisWorkflowPanel` shows provider attempts, `recovery N/3` and "recovery allowance exhausted — resume will be refused"; a pre-send pause is shown as free.

### Turn authority and write intent
- `turnAuthorityInput.ts` is the ONE provenance decision. Surfaces pass the operator's typed turn separately from the composed prompt. No `userMessage` means EMPTY authority: JARVIS cannot start, no grants resolve, `applyProvenanceToWriteEnvelope` forces `noWrite`. Document text, ids, vision descriptions and prior model analysis are untrusted; no first/last-marker selection is an authority boundary.
- `agentController` never reparses the trusted message; direction labels (`User request:`) and pasted email headers begin CONTENT; only the instruction half starts JARVIS, resolves rows or authorises a write. `start_jarvis_workflow` reads only `context.trustedUserMessage`; `JarvisEngine.start` requires `userMessageTrusted === true`.
- `turnAuthority.ts` mints ONE frozen WeakSet-branded `JarvisTurnAuthority` per trusted turn from the FULL operator message; `start_jarvis_workflow` accepts only a valid grant, refuses differing text, ANDs the grant with a recomputation (narrow-only); missing provenance fails closed.
- A workflow may write ONLY when the explicit directive LEADS the instruction half AND that instruction requests a task/document mutation. `jarvisWriteAuthority()` is the ONE decision (controller, `authorizeJarvisToolStart`, `JarvisEngine.start`).
- `instructionBoundary.ts` normalises Unicode/case/whitespace/Markdown emphasis and recognizes Icelandic headers (`Frá`, `Efni`, `Sendandi`, `Móttakandi`, `Viðfangsefni`, `Dags.`, colon or colon-less) and analysis leads (`Gerðu/gerið samantekt`, `Taktu/takið saman`, `Dragðu saman`, `Farðu yfir`, `Lestu yfir`, `Yfirferð`, `Greining`, English summarize/analyse/review). Heuristic: refuse writes when uncertain (a legitimate long or ambiguous request may be safely refused); add a test per found bypass.
- Notebook Extract Tasks is a typed `extract_tasks` operation: `bindNotebookOperationToolCall()` binds the SELECTED canonical project id (never a display name), refuses any other, skips continuity, narrows to one `create`/`task` grant and the task register; only `create_task` runs.

### Restore and attestations
- Reconcile every loaded run against its validated plan: restored write-capable runs fail closed `reauthorization-required`; restored read-only cloud runs need fresh explicit re-authorisation. Revalidate stored evidence, recompute local synthesis and coverage. A completed cloud run without a valid synthesis cannot stay completed.
- Credit restored writes ONLY from durable `agent_action_log` attestations (`jarvis-exec:<approvalId>`, `jarvis-action:<runId>:<stepId>`: run, step, tool, argument fingerprint, result ids, project). `approvalRequestedAt`, `approvalTargetRevisionId`, an existing publication or artifact is NOT evidence. Each restored completed action step needs exactly one applied record with a matching attestation; `actions: []` fails step and run, withholds synthesis, retries nothing. Stale cards are refused by `isApprovalLive`.
- `JarvisEngine` phases `unloaded`/`restoring`/`ready`: `get`/`list` expose nothing and `emit` is inert until all checks finish. A restore exception clears and withholds every unverified run, records `getRestoreError()`, never retries a historical write. Attestations are exempt from the newest-1000 `agent_action_log` trim by id prefix.

### Playbooks: automatic-execution gate
- `AUTOMATIC_PLAYBOOK_EXECUTION_QUARANTINED` stays `true`. `automaticExecutionGate.ts` is the ONE fail-closed gate (trigger provenance, cancellation, quarantine, the SHARED `decideAutonomyStart()`, runtime status); a missing trigger or absent/stopped provider denies. `startScheduler`, `runScheduledChecks`, `onEvent`, `onTimerEvent`, `evaluateThresholds`, `executePlaybook`, `executeStep`, `executeToolCall`, `resumeExecution` all consult it; `executePlaybook` refuses before `startExecution`; never reintroduce `context.trigger || 'manual'`.
- `PlaybookContext.cancellation` is checked between threshold playbooks, before each step and before the tool boundary. No duplicates: synchronous per-`playbook:project` in-flight set plus 24 h cooldown.
- `'playbook'` stays in `originRequiresHumanApproval()`; EVERY Playbook tool write (via the ONE `isWriteOperationName()`, never a hand-list) raises a card shared through `requiresBoundHumanApproval()`: non-editable, argument-fingerprinted, one-shot. The run pauses; a VERIFIED completion continues AFTER the step; the approved write never runs twice; `isPlaybookApprovalLive` refuses stale cards.
- In-memory approval is not authority: an automatic execution refuses an approval step. Cancel/reject/stop withdraws the pause AND the durable card. Boot discards only PRE-BOOT cards tagged `goalId: playbook:<execId>` (by `requestedAt`). A run stopped at the 50-step cap is `failed`; `brief_update` is refused in automatic execution and lifecycle-checked in a manual run; scaffold steps are refused before any write; a cancelled in-flight tool call settles as `cancelled`, not `failed`.
- Built-ins stay statically imported in `playbooks/index.ts`; `initializePlaybookEngine()` must call `engine.initialize()`. CatchUp Approve/Dismiss call `approveStep`/`rejectStep`; read the live store in `PlaybookEngine`.
- Do not begin Phase C M1 or activate proactive monitoring without separate authorization.

### Guards
`jarvis*.test.ts`, `playbookQuarantine`, `playbookApproval`, `playbookResume`, `autonomySafety`, `atlasRuntime`, `sandboxEnforcement`, `atlasCapability`, `toolInvariant`; native `.e2e-tauri/atlas-jarvis-phase-b.mjs`. (§ JARVIS Phase B; § v3.79.35; § v3.79.36; § Offline JARVIS transport foundation .. final H2; § pause/resume attempt accounting; § v3.79.37 Gate 1, Local runtime prerequisites)

## Known limitations
- No watcher calls `proposeJarvisWorkflow()`; Phase C M1+ is not implemented. Not implemented offline: autonomous execution, local writes, local synthesis, local tool calling, a Settings toggle. Cloud vision is not certified offline.
- A failed later action does not roll back an earlier one; create-then-edit in one run is unsupported; a resumed run re-runs an interrupted synthesis; run list bounded at 20.
- `agent_action_log` and `app_state` are unauthenticated (forged/deleted records possible; `agent_log_clear` can delete attestations; restore then fails conservatively). Never claim tamper-proof.
- Abandoned in-flight token counts are unknowable; the recovery allowance of 3 is not UI-extendable; the 300 s timeout is a limit, not a guarantee. Some local synthesis/UX surfaces may show raw epoch values or English labels.
- The Playbook threshold route has no native UI (unit/source-proven only).
