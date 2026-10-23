# Atlas Master Capability — Phase 0 + Phase 1

**Release:** v3.79.30
**Baseline:** v3.79.29 (working tree), installed Personal Pilot v3.79.28
**Scope:** human approval for high-impact operations; `update_meeting_minutes`;
coordination readiness read/write. No new agent, executor, router or memory subsystem.

---

## 1. What the audit said, and what the code confirmed

| Claim | Confirmed in source | Evidence |
|---|---|---|
| `resolveChatMutationAuthority` permits explicitly requested mutations | yes | `atlasRuntime/chatAuthority.ts`, `mutationAuthority.ts` |
| High-impact operations can execute with no separate human step | yes | only the autonomous loop gated `create_*`; chat deletes used a text-only "say yes"; `folder_*`, `publish_artifact`, `sync_calendar(preview:false)` had no gate |
| `meeting_minutes_update` exists but Atlas cannot call it | yes | Rust command registered in `main.rs`; absent from `toolSchemas.ts` and `isValidToolName` |
| `coordination_readiness_list` / `_upsert` exist but Atlas cannot call them | yes | Rust commands registered; absent from the tool catalogue |

Two defects were found while implementing the approval gate and are part of the
fix, because the guarantee depends on them:

1. **The durable approval queue never persisted.** `agent_approval_save` was
   invoked with a flat object while Rust declares `agent_approval_save(approval:
   AgentApprovalInput)`. Tauri rejected every call and the rejection was swallowed,
   so a pending approval disappeared on restart.
2. **A destructive call by title had no authority target.** Tasks and notes were
   absent from entity preflight, so a delete request could never bind the row the
   user named before inference.

---

## 2. Phase 0 — implementation

### 2.1 The policy (`src/renderer/lib/humanApproval.ts`)

- `requiresHumanApproval(tool, args)`: every `delete_*`, `folder_delete`,
  `folder_write_file`, `folder_create_directory`, `publish_artifact`, and
  `sync_calendar` **only** when `preview === false`.
- `originRequiresHumanApproval(origin)`: `chat`, `autonomous`, `workflow-rule` — and, since the
  v3.79.36 patch candidate, `playbook` — are
  model-originated. Deterministic app paths (`dev-seed`, `scaffold`) are not
  "Atlas proposing an action"; `playbook` is a queued/unattended writer and,
  since v3.79.36, every one of its TOOL writes raises the bound/one-shot card.
  Its transient `brief_update` projection is refused in automatic execution.
  `approved-proposal` is an approval already granted through a proposal card.
- `approvalFingerprint(tool, args)`: tool + canonical (key-sorted) JSON.
- `createHumanApprovalGrant` / `consumeHumanApprovalGrant`: a private WeakSet +
  WeakMap brand, one-shot, consumed synchronously before any handler `await`.
  A plain object, a spread copy or a JSON round-trip is never valid.
- `describeApproval`: the resolved action, target and consequence shown to the
  operator.

### 2.2 The gate (`toolExecutor._execute`)

Runs **after** the sandbox, project-scope/policy, mutation-authority, envelope and
lifecycle checks, and **before** the handler. When a gated call arrives from a
model origin without a valid grant it:

1. resolves the target with the same resolver the operation itself uses
   (`resolveDeleteTargetForConfirmation`, `resolveArtifactForTool`);
2. refuses outright if the target cannot be resolved or the project is frozen;
3. builds the approval request (tool, args, resolved target, consequence);
4. emits `agent:approval_required` (the ONE durable queue) and returns
   `metadata: { notApplied: true, requiresApproval: true, approvalId, approvalTarget, … }`.

Nothing is executed and nothing is written.

### 2.3 Execution (`executionLayer.executeApprovedAction(plan, projectId, approval)`)

- Requires a matching approval for a gated tool.
- Refuses a different tool, a changed-argument approval, and a replay
  (`claimedApprovals`, released only when the execution did not apply).
- Uses `origin: 'approved-proposal'`, `oneShot: true`, `boundArgs: step.args`, and
  mints the `HumanApprovalGrant` the executor consumes.
- The card disables editing for gated requests, so the approved target is the
  target that executes.

### 2.4 Surfaces

- The `ApprovalCard` now shows `Target:` and `What happens:` for gated requests,
  carries `data-testid` hooks, keeps the card when the execution refuses (a failure
  is never removed as if it succeeded), and toasts a rejection.
- The chat carries `metadata.approvalId`, so the existing inline approval path
  renders the card; the dashboard and Telegram drain use the same card and the same
  execution function.
- The chat's old destructive "propose, then say yes" path was removed — it had no
  bound arguments and no button.

---

## 3. Phase 1a — meeting minutes

`src/renderer/lib/meetingMinutesEdit.ts` (pure) + the `update_meeting_minutes`
handler.

- Resolution: id, or exact title, optionally narrowed by meeting date. Ambiguous →
  refused with the candidate list; unknown → refused; no reference → refused rather
  than "the latest".
- Patch: header fields, existing items by exactly one of `id`/`itemNo`/1-based
  `index`, appended items, and legacy `decisions`/`actionItems` arrays by index.
  Fields not supplied are untouched; unknown keys survive.
- No fabrication: no default date, no owner, no coerced text.
- Safety: lifecycle, project isolation (a record in another project is refused),
  `baseUpdatedAt`, a re-read immediately before the write, and a read-back that
  must match every changed path (otherwise `notApplied` + `READBACK_MISMATCH`).
- Substantial edits (4+ changes or a long rewritten body) return a before/after
  preview and write nothing until `confirmSubstantial: true`.
- Authority: a chat grant bound to the resolved row's id **and** title; the
  capability router no longer misroutes a minutes correction to `edit_artifact`.

---

## 4. Phase 1b — coordination readiness

- `list_coordination_readiness`: filtered read, gate names resolved, explicit
  "genuine empty result" wording, read-only.
- `upsert_coordination_readiness`: one discipline/gate/day, merged with the
  existing same-day row (so an omitted field is not blanked by the Rust default),
  status validated against `READINESS_STATUSES`, percent 0–100, gate must belong to
  the project, lifecycle enforced, identical repeat refused as a no-op, optional
  stale base, and read-back verification.
- `upsert_` is classified as a write in `writePredicate` and
  `mutationOperationOf`; a chat grant covers an explicit readiness write on a
  trusted project.

---

## 5. Verification

### Deterministic

| Command | Result |
|---|---|
| `npx tsc --noEmit` | 0 errors |
| `npm run test` | 7,151 passed, 22 skipped (427 files) |
| `cargo test -- --skip export_bindings --test-threads=1` | 548 passed, 10 ignored |
| `npx eslint` (changed files) | 0 errors |

New suite: `src/renderer/tests/atlasMasterPhase01.test.ts` — 66 cases (64 at first
release, plus the chat-originated folder gate and approved-folder-resolution guards).

### Native (built binary, isolated data root)

`.e2e-tauri/atlas-master-acceptance.mjs` — **36 assertions, 0 failures**:

- the ApprovalCard renders for a chat delete and names the **resolved** task;
- the card is not editable;
- the chat says nothing was changed before approval;
- reject → the target and an unrelated control task both remain; queue empty;
- approve → exactly the intended task is removed; queue empty;
- a pending approval survives a process restart **without executing**;
- minutes correction through chat changes only the requested field; items,
  attendees and other header fields are byte-identical; `updatedAt` advanced;
- an ambiguous minutes match writes nothing and says so;
- readiness upsert persists percent/status/date;
- an invented status writes no row and the refusal names the valid values;
- the isolated database contains only the disposable fixtures.

Only the model's prose is scripted (`fake-model-server.mjs`); prompt assembly,
tool selection, authority, execution, IPC, SQLite and the React DOM are real.

---

## 5a. Final acceptance corrective pass (2026-10-21)

The narrow final acceptance found three real defects, fixed here. No architecture
or schema change was needed.

1. **The human approval gate was unreachable for filesystem operations.** A
   chat-originated `folder_delete` has no register row for the chat authority to
   bind, so the mutation gate refused it before `requestHumanApproval` ran. The
   executor now lets the gated filesystem verbs (`folder_delete`,
   `folder_write_file`, `folder_create_directory`) reach the human gate from
   chat. The approved execution runs under `approved-proposal` system authority;
   nothing executes without the click. Register `delete_*` still requires the
   app-resolved row grant.
2. **Approved folder operations had no project root.** `_executeStep` sets
   `executionProjectId`/`lastCreatedProjectId`, not `projectId`, and the folder
   handlers read only `projectId`. The handlers now resolve the execution's own
   project. The same acceptance also proved the renderer was sending
   `root_folder` while Tauri binds the camelCase `rootFolder`; every folder tool
   silently passed `None` to Rust. All renderer call sites now send `rootFolder`.
3. **Notebook Atlas did not render the approval card.** It received
   `metadata.approvalId` and rendered nothing, so an approval-required operation
   started in the Notebook waited on the dashboard or disappeared. The card is
   now the shared `InlineApproval` used by Global Atlas, resolving the same
   pending request.

Evidence (built v3.79.30 binary, isolated roots, synthetic data only):

| Check | Result |
|---|---|
| `.e2e-tauri/atlas-master-final-approvals.mjs` | 41 assertions, 0 failures |
| `.e2e-tauri/atlas-master-live-tools.mjs --openrouter-1017` | 26 assertions, 0 failures |
| `atlasMasterPhase01` + source-encoding + oneAssistant + sandboxEnforcement | 100 passed |
| `npx tsc --noEmit` | 0 errors |
| eslint on changed files | 0 errors |

The live run used the configured OpenRouter connection with
`deepseek/deepseek-v4.1-flash-1017` in a fresh synthetic database. The production
settings row was read only for its already-encrypted OpenRouter credential; the
ciphertext was copied into the isolated DB and decrypted in place by the app. The
harness never read, copied, inspected or hashed `.encryption_salt`, and the
production database was never modified. `ai_performance_list` recorded seven
successful requests from that exact provider/model. The model chose every tool
itself; the persisted readiness rows and the minutes location were read back
through IPC.

---

## 6. Known limitations

- Approval execution is bound per process. A restart keeps the pending request
  (durable) and requires a new human click; nothing auto-executes.
- `folder_*` writes from chat now reach the human approval gate (3.79.30 final
  acceptance fix). The approved execution resolves the project folder from the
  execution project, and the renderer sends the camelCase `rootFolder` that Tauri
  actually binds. Register deletes still require their app-resolved row grant.
- Coordination readiness is one discipline per call; a 40-discipline standup is
  still several calls. Deliberate — no batch write was added to the approved set.
- The new tools are not in `AUTONOMOUS_TOOL_WHITELIST`: the unattended loop may not
  edit minutes or record readiness.
- `delete_meeting_minutes` is deliberately absent.

---

## 7. Release

Build: Windows GNU (`x86_64-pc-windows-gnu`), `npx tauri build`. The first build was
run directly rather than through `build.ps1` because the script force-kills
`cargo`/`rustc`/`cc`/`gcc`/`ld` by image name and port owners, which the brief
forbids; the app was not running, so no installed process was touched. The final
acceptance corrective rebuild used `.\build.ps1` with no app or build process
running; its stale-build cleanup terminated nothing.

Base commit for the release: `f7d39d8`. The final acceptance fixes are in the
follow-up scoped commit whose message names the three defects above.

Artifacts and hashes are recorded in the hand-off message and the Git commit.

---

## 8. Artifacts (v3.79.30, Windows GNU)

| Artifact | Size (bytes) | SHA-256 |
|---|---|---|
| `src-tauri/target/x86_64-pc-windows-gnu/release/gunnars-notebook.exe` | 27,422,834 | `FF3744B6A9189C17A72BDE97AF2A2782943B408044A405E5AD9800FF3C3C1FF2` |
| `.../release/bundle/nsis/Gunnars Notebook_3.79.30_x64-setup.exe` | 9,353,706 | `02DD636C401CCB65B77EB5A2FF56C72B948172D9A3DD072F514232824883A1CB` |

These are the **post-acceptance-fix** artifacts. The pre-fix v3.79.30 artifacts
(`CB773162…` / `0676462A…`) are superseded and must not be installed.

Installed Personal Pilot (unchanged, not re-installed): v3.79.28,
`C:\Users\goe\AppData\Local\Gunnars Notebook\gunnars-notebook.exe`,
SHA-256 `C895945F01A033754C315887ED932038ED629B53EC18A57279EE4580F25603CC`,
last written 12:23. Live database
`%APPDATA%\com.gunnar.notebook\database\gunnars.db` was not modified by any
acceptance run; it remains schema v42. The version-specific rollback backup is
under `release-archive\rollback-v3.79.28-before-v3.79.30-20261021-234302`
(1,465 files, manifest verified 1,465/1,465, database `integrity_check` ok,
schema v42; no salt file is in the backup).