# Atlas v3.79.20 — Operator Reliability Hardening

Branch: `fix/v3.79.20-operator-reliability`
Version: **3.79.19** (unchanged; no tag)
Status: **IMPLEMENTATION INCOMPLETE — DO NOT REVIEW FOR RELEASE**

This document records what was implemented, what was proven natively, and what
remains. It does not replace the v3.79.19 certification history and does not
rewrite it.

---

## 1. The duplicate `delete_event` audit

A static scan flagged two `case 'delete_event':` labels in
`src/renderer/lib/toolExecutor.ts` (~1752, ~6493).

**Finding: not a duplicate implementation.** The two labels live in two
structurally different `switch` statements:

- `buildDeleteSpec`'s switch — the ONE spec definition (`deleteChannel`,
  `labelOf`, `beforeDelete`, …);
- `_execute`'s dispatch switch — a thin case that delegates to
  `runDelete`, which itself calls `buildDeleteSpec`.

Every one of the fourteen `delete_*` tools has this required two-place shape.
Nothing was dead, divergent or leftover, so nothing was consolidated away.

**Guard added:** `src/renderer/tests/deleteEventSinglePath.test.ts`. It parses
`toolExecutor.ts` with the real TypeScript AST (a hand-rolled brace scanner is
fooled by a nested template literal — which is how a false "duplicate" appears),
fails on any duplicate `case` label WITHIN one switch, asserts delete
spec/dispatch parity, and asserts every delete dispatch delegates to
`runDelete`. Verified non-vacuous: an injected duplicate dispatch case is
detected.

---

## 2. Whole-data-root isolation (native)

`GUNNARS_DATA_DIR` (and `GUNNARS_DB_PATH`) already redirected the main data root,
but several mutable paths were still hardcoded to production `%APPDATA%`. The
native gate found one (logs) and the audit closed the rest:

- `log_msg` / `get_log_content` (`main.rs`) now resolve through
  `paths::resolve_data_dir`.
- llama-server stdout/stderr logs (`llama_server_manager.rs`).
- task attachments (`commands/entities.rs`).
- `resolve_app_path` base (`commands/system.rs`).
- the PBKDF2 salt (`encryption.rs`) uses an isolated path ONLY when isolated;
  production keeps its historical path byte-identically (moving it would orphan
  every stored, encrypted key).

**Native gate:** `.e2e-tauri/isolated-data-root.mjs` — **18/18 pass**.

- isolated instance reports `data_root_status.isolated = true` with its root;
- a project, task, settings write, library file and read query all land in the
  isolated DB/library/logs;
- **PRODUCTION data root and WebView profile are byte-identical before/after**
  (metadata digest over every file);
- because tauri-driver supplies its own WebView2 profile (WebView2 ignores
  `WEBVIEW2_USER_DATA_FOLDER` under a driver), the gate **also launches the
  binary directly** with only `GUNNARS_DATA_DIR` and proves the app's OWN profile
  isolation — 99 profile files under the isolated root, production untouched.

---

## 3. Graceful shutdown (native)

- `database::close_connections()` takes and drops the pooled connections so
  SQLite checkpoints the WAL and removes `-wal`/`-shm` through its own clean-close
  path. Deliberately no manual `wal_checkpoint`.
- `quit_application` is a supported quit control; `RunEvent::Exit` performs the
  same steps idempotently, so closing the only window also shuts down cleanly.
- `db_integrity_check` is a read-only `PRAGMA integrity_check` diagnostic.

**Native gate:** `.e2e-tauri/graceful-quit.mjs` — **10/10 pass**. For both paths
(the `quit_application` control and closing the window): process exit within 30s,
**no orphan llama-server**, **WAL checkpointed** (`-wal`/`-shm` gone), the DB
reopens with its latest data, and `PRAGMA integrity_check = ok`.

---

## 4. Authenticated local operator control

Extended the EXISTING loopback API server (`api_server.rs`, 127.0.0.1:9001) —
no second server:

- `GET /health` (public), `POST /atlas/turn`, `GET /atlas/turn/:id`.
- **Disabled by default**: with no `GUNNARS_OPERATOR_TOKEN` the operator routes
  answer 404.
- **Bearer token mandatory** when enabled; constant-time compare; the token is
  never logged or echoed; loopback `Host` enforced; a non-loopback bind is not
  possible (the socket is 127.0.0.1).
- **Same pipeline**: the turn is handed to
  `agentController.processMessageStream` via a new `atlas:turn-request` bridge
  (`renderer_bridge::run_turn_via_renderer` ⇄
  `rendererToolBridge.handleTurnRequest`), so classification, capability routing,
  context construction, the write envelope, target resolution, the
  pending-confirmation mechanism, the ONE executor, the claim check and
  verification are all the production ones. The endpoint never calls a mutation
  command, SQL, a filesystem shell or an arbitrary tool.
- A destructive proposal is reported via `confirmationRequired`, read from the
  app's own pending-proposal state; a subsequent confirmation re-enters the same
  flow, so the stored canonical target remains the only authority.

**Native harness:** `.e2e-tauri/atlas-operator-acceptance.mjs` (fake local model,
isolated root, 24 cases). It drives the real endpoint and asserts the security
matrix, a read turn, the delete-confirmation flow, target substitution, a
fabricated id, a row that disappears before confirmation, a project frozen before
confirmation, project-less create refusal, RFI numbering, the effective provider
label, isolated-root proof and graceful quit.

**Result: 15/24 verified, 4 skipped, 5 failed.** The failures are the
model-scripted SUCCESS-mutation cases (delete-with-existing-target first turn,
update-task-by-title, create_rfi, coordination milestone). The endpoint, auth,
isolation, refusal paths and quit all pass; the failing cases did not execute the
scripted action block under the fake local model. This is diagnosed as an
integration issue in the chat/turn path under the operator's custom
conversation, NOT an endpoint defect — but it is unresolved. See §7.

---

## 5. Formal Work Product quality gate (deterministic)

`src/renderer/lib/artifacts/quality.ts` + `workProductQuality.test.ts`.

A pure, deterministic validator over an app-owned model of a formal work product
(the findings it declares, the sources it was built from, the manifest it
proposes). It compares DECLARED output semantics against SOURCE metadata — never
free text — and fails closed when required metadata is omitted.

Codes: `EPISTEMIC_UPGRADE`, `MISSING_TRACEABILITY`, `UNUSED_MANIFEST_SOURCE`,
`LIST_FRAGMENTATION`, `UNSUPPORTED_ASSERTION`, `OPEN_DECISION_UPGRADED`,
`MISSING_QUALITY_METADATA`. The manifest is built ONLY from referenced evidence
plus required lineage.

The synthetic V02 fixture (S1–S9 + 13 unrelated tasks + 5 unrelated emails) fails
a deliberately defective candidate across every required category and passes the
corrected candidate, with no provider. Non-vacuity proved by flipping one
uncertainty label. Verified by `workProductQuality.test.ts` (6 cases).

**Not done:** the gate is not yet wired into the artifact publish path, and the
live-model Work Product case was not run. The deterministic core exists; the
application does not yet prevent low-quality formal output from being declared
final.

---

## 6. Verification gates run

| Gate | Result |
|---|---|
| TypeScript (`tsc --noEmit`) | 0 errors |
| Full unit suite | **5,668 passed, 8 skipped, 0 failed** |
| Targeted v3.79.20 suites | 254 passed |
| ESLint | 0 errors (warnings pre-existing) |
| `lint:ps1` | 18 clean |
| Rust suite (`--test-threads=1`) | **310 passed, 0 failed, 10 ignored** |
| Renderer build | PASS |
| Native isolation | 18/18 |
| Native graceful quit | 10/10 |
| Native operator acceptance | 15/24 (see §4) |
| Production DB / profile / settings / library | **untouched** (before/after digest) |
| Schema / migration | unchanged (v41) |
| Version / tag | 3.79.19, tag unchanged |

Native runs never touched production state: the isolation gate asserts
byte-identical production data and profile before/after, and every
operator/quit run used a fresh ephemeral `GUNNARS_DATA_DIR`.

---

## 7. Open items (blockers to a COMPLETE verdict)

1. **Operator success-mutation cases** — 5 of 24 not yet passing under the fake
   local model. The scripted action block is not executed on the operator turn.
   Needs deeper diagnosis of the chat/turn path under the operator conversation.
2. **Quality gate not wired** into the artifact publish path; live Work Product
   case not run.
3. **Part G UI cases** (compact tool-result presentation, register-aware tool
   narrowing in the running UI) not native-verified.
4. **Formal Work Product live case** requires a provider and is not run.

No version bump, no tag. The v3.79.19 build is the release until v3.79.20 is
completed and independently reviewed.
