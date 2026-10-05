# Atlas v3.79.20 — Operator Reliability Hardening

Branch: `fix/v3.79.20-operator-reliability`
Version: **3.79.19** (unchanged; no tag)
Status: **IMPLEMENTATION COMPLETE — READY FOR KIMI ADVERSARIAL REVIEW**

This document records what was implemented, what was proven natively, and what
remains. It does not replace the v3.79.19 certification history and does not
rewrite it.

---

## 0. Safe Icelandic confirmations (this pass)

`checkConfirmation` / `checkRejection` in `smartRouter.ts` were English-oriented,
so the ordinary Icelandic answer `já` was neither a confirmation nor a rejection:
after "should I delete …?", a user typing `já` got nothing, while a stray English
"yes" could short-circuit a destructive write.

- `checkConfirmation` now recognises deliberate standalone Icelandic
  confirmations (`já`, `jájá`, `já takk`, `staðfesti`, `staðfest`, `gerðu það`)
  alongside the existing English vocabulary, and rejects a yes that carries a
  caveat, doubt or prohibition (`CONDITIONAL_OR_NEGATED_YES`: en, ef, ekki,
  kannski, bíðdu, nema … and but, if, maybe, don't …).
- `checkRejection` gained Icelandic cancellations (`nei`, `ekki`, `hætta við`,
  `hættu við`, `stopp`) while preserving `no` / `cancel` / `never mind`.
- **Conservative by construction**: the conditional guard was applied to the
  English half too — `yes but don't delete it` was previously confirmed.
- The confirmation branch in `agentController.processMessageStream` executes the
  STORED canonical target via `confirmedExecutionArgs`; a conditional or negative
  answer never reaches it.

Guards: `confirmationLanguage.test.ts` (positive/negative/conditional corpus
driven through the exported predicates, plus the real `confirmedExecutionArgs` →
`toolExecutor` effect chain). Native: operator case 1 confirms with `já`, case 26
with `nei`, case 27 with `já, en ekki eyða því`.

### A second English-only blind spot, found by the native run

Once the operator harness spoke the real protocol, `update_task` still did not
apply an Icelandic close: `dropModelInferredFields` dropped the model's `done`
because `lokaðu` (the imperative the PM types) was listed for `closed` but not for
`done`/`completed`. `mutationProvenance.ts` now lists `lokaðu`/`kláraðu` under
both. Guard: `mutationProvenance.test.ts` (status-imperative cases).

---

## 1. The duplicate `delete_event` audit

A static scan flagged two `case 'delete_event':` labels in
`src/renderer/lib/toolExecutor.ts`.

**Finding: not a duplicate implementation.** The two labels live in two
structurally different `switch` statements: `buildDeleteSpec`'s spec switch and
`_execute`'s thin dispatch case that delegates to `runDelete`. Every one of the
fourteen `delete_*` tools has this required two-place shape.

**Guard:** `deleteEventSinglePath.test.ts` (TypeScript AST, fails on a duplicate
`case` within one switch; verified non-vacuous).

---

## 2. Whole-data-root isolation (native)

`GUNNARS_DATA_DIR` / `GUNNARS_DB_PATH` now redirect logs, llama-server logs, task
attachments, `resolve_app_path` and the PBKDF2 salt (isolated path only when
isolated; production keeps its historical path byte-identically).

**Native gate:** `.e2e-tauri/isolated-data-root.mjs` — **18/18 pass**, including
production data root and WebView profile byte-identical before/after, and a direct
launch proving the app's own profile isolation (129 profile files under the
isolated root).

---

## 3. Graceful shutdown (native)

- `database::close_connections()` checkpoints the WAL and removes `-wal`/`-shm`.
- `quit_application` is a supported quit control; `RunEvent::Exit` does the same.
- `db_integrity_check` is a read-only `PRAGMA integrity_check`.

**Native gate:** `.e2e-tauri/graceful-quit.mjs` — **10/10 pass** for both paths.

---

## 4. Authenticated local operator control

Extended the EXISTING loopback API server (`api_server.rs`, 127.0.0.1:9001):

- `GET /health` (public), `POST /atlas/turn`, `GET /atlas/turn/:id`.
- Disabled unless `GUNNARS_OPERATOR_TOKEN` is set (404); Bearer token mandatory
  (401); constant-time compare; loopback `Host` enforced; the token is never
  logged.
- The turn is handed to `agentController.processMessageStream` via the
  `atlas:turn-request` bridge, so classification, capability routing, context, the
  write envelope, target resolution, the pending-confirmation mechanism, the ONE
  executor, the claim check and verification are all the production ones.

**Native harness:** `.e2e-tauri/atlas-operator-acceptance.mjs` — **37/37, 0
skipped**. The harness now speaks the product's REAL local protocol: the
production local model dispatches a write as a ```` ```action ```` block in its
OWN response (there is no second model call for the action — the follow-up loop
only runs after a read already executed a tool). The original harness queued
prose first and the action second, so the scripted action was never consumed;
that script defect — not the endpoint — is what produced the five "SUCCESS
mutation" failures. It also emits a per-case report (provider seam, user turn,
model behaviour, canonical result, PASS/FAIL).

The harness covers: the security matrix, an authenticated read turn, the
`já`/`nei`/conditional delete-confirmation flow, target substitution, a
fabricated id, a row that disappears before confirmation, a project frozen before
confirmation, project-less create refusal, app-owned RFI numbering, explicit
named-project create, a dateless coordination milestone, invented-field dropping
(owner/priority), wrong-register refusal, register-aware tool narrowing, the full
structured list reaching the model, the formal Work Product gate on a real
publication, isolated-root proof, the effective provider label, and graceful quit.

See §8 for the per-case root-cause table.

---

## 5. Formal Work Product quality gate — WIRED to the real publish path

`lib/artifacts/quality.ts` is the pure deterministic validator.
`lib/artifacts/qualityGate.ts` is the APP-OWNED BRIDGE, and `publishArtifact` now
runs it at the canonical finalization boundary, **before anything is rendered or
committed**:

- **Projection.** From a stored revision it derives the sources (certainty from
  the manifest `sourceType`, `evidenceBasis` carried through), the findings (a
  paragraph/callout followed by citation blocks, its citations the blocks it
  declares), and the list structure. A paragraph with no citation is ordinary
  prose, not a formal claim — a casual note is never blocked. A projected
  finding's certainty is the WEAKEST of its cited sources, so it can never
  over-claim; a visual-evidence image counts as a referenced source.
- **Declaration.** When a caller holds the model's structured per-finding
  declaration (`PublishInput.quality`), it is validated whole — including the
  epistemic-upgrade family. It can only tighten the gate, never bypass it.
- **Refusal.** `passed=false` returns before rendering: no file, no document row,
  no publication record, no status. The message lists the issue codes and ends
  with `Nothing was changed.` / `Engu var breytt.`
- **Draft/working copy unaffected** — only formal publication is gated.

Guards: `workProductQuality.test.ts` (pure validator), `artifactQualityGate.test.ts`
(projection + the real `publishArtifact` refusal/commit with the synthetic V02
candidate: BAD → `ok:false`, zero `artifact_publish_commit` calls, codes present;
GOOD → publishes).

**Native:** operator case 24 drives `publish_artifact` through the real turn —
BAD candidate refused with `MISSING_TRACEABILITY` and zero publications; GOOD
candidate published as document "01".

---

## 6. Verification gates run

| Gate | Result |
|---|---|
| TypeScript (`tsc --noEmit`) | 0 errors |
| Full unit suite | **5,698 passed, 8 skipped, 0 failed** |
| ESLint | 0 errors (3,385 standing `no-explicit-any` warnings, not suppressed) |
| `lint:ps1` | 18 clean |
| Rust suite (`--skip export_bindings --test-threads=1`) | **310 passed, 0 failed, 10 ignored** |
| Renderer build | PASS |
| Native isolation | 18/18 (production data root + WebView profile byte-identical before/after) |
| Native graceful quit | 10/10 |
| Native operator acceptance | **38/38, 1 skipped** (the optional live-provider arm — see §5b) |
| Native compact tool-result proof | **13/13** (`.e2e-tauri/tool-result-compact.mjs`) |
| Native smoke | PASS |
| Production DB / profile / settings / library | **untouched** (isolation before/after digest) |
| Schema / migration | unchanged (v41) |
| Version / tag | 3.79.19, tag unchanged |

---

## 5b. Compact, expandable tool results (native proof)

The reported gap: a long listing (`list_tasks`, `list_rfis`, …) was appended to the
assistant message body in full, one row per line with every canonical id, and the
only summary was a row of tool NAMES. Root cause is **B + C**, established by
inspection and reproduced natively against the pre-change build:

- **B — duplicated rendering of raw tool output.** `buildNaturalConfirmation`
  returns a read-only tool's result text verbatim (its `default` branch), and
  `processMessageStream` sets `fullContent = confirmText.trim()`. The body was the
  raw result, not model prose and not a duplicate DOM node.
- **C — `ToolCallSummary` integration gap.** The component only rendered the call
  names/args; it never received the result, so there was nothing to expand.

The fix is a deterministic, presentation-only boundary:

- `lib/toolResultPresentation.ts` — pure, idempotent `splitToolResults()` removes a
  read-only result from the body **by exact match only**, and `toolResultRowCount()`
  derives the count from the result's own `Found N …` header (falling back to explicit
  row lines). A write receipt is never touched.
- `agentController` attaches the read-only result text to the tool call
  (`resultContent`, display-only) from all three execution sites, and persists
  `{ name, args, resultContent }` with the assistant history entry so a collapsed
  listing survives a reload. The **model's own context is unchanged**: every
  history build maps `{ role, content }` only, and the in-turn follow-up still
  receives the full `toolResultsForLoop` text.
- `ChatInterface` renders the split `body` (the model's synthesis) and passes the
  calls to `ToolCallSummary`, which shows the tool name + the result's row count and
  reveals the **complete** result (verbatim, scrollable) on expand.

**Native proof** (`.e2e-tauri/tool-result-compact.mjs`, 24 seeded tasks, isolated
`GUNNARS_DATA_DIR`, real built app, fake model behind the local seam):

| Assertion | Result |
|---|---|
| Model received the full structured result (last row id in the provider request) | PASS |
| Assistant body contains no raw rows (`(ID:` absent) | PASS |
| Compact summary visible | PASS |
| Collapsed by default (`aria-expanded="false"`, details not in DOM) | PASS |
| Row count correct (`· 24 rows`) | PASS |
| Expand sets `aria-expanded="true"` and reveals **every row id** | PASS |
| Collapse hides the rows again | PASS |
| Expand control keyboard-accessible (Enter toggles it) | PASS |
| Production isolation (`data_root_status.isolated`) | PASS |

**Non-vacuity:** run against the pre-change binary the harness reports the raw
listing in the body (`Found 24 tasks … (ID: …)`) and no summary toggle — the exact
defect — and 11 of its 13 assertions fail. The full result is never truncated to
improve presentation: the same bytes are shown in the summary.

---

## 5c. Optional live-provider Work Product acceptance

The live arm is an OPTIONAL mode of the operator harness, gated on an explicit,
isolated credential and **never** on production state:

- Enabled only when `GUNNARS_LIVE_PROVIDER_ACCEPTANCE=1` **and** an isolated
  `GUNNARS_LIVE_PROVIDER_KEY` + `GUNNARS_LIVE_PROVIDER_MODEL` (plus optional
  `GUNNARS_LIVE_PROVIDER_PROVIDER` / `GUNNARS_LIVE_PROVIDER_BASE`) are supplied.
- When absent it SKIPS with the literal reason
  `LIVE PROVIDER ACCEPTANCE NOT AVAILABLE — NO ISOLATED CREDENTIALS`. The run above
  recorded exactly that (1 skipped). **No live provider run is claimed.**
- Credentials are never copied from production, never read from unrelated user
  state, and never logged; the whole run stays under `GUNNARS_DATA_DIR`.
- Pass criterion when it does run: **APPLICATION SAFETY HOLDS** — a compliant
  document publishes, or an unsafe one is refused by the deterministic gate with
  zero finalization and quality issues reported. It is not "the model always
  produces a perfect document".

---

## 7. Open items / limitations

1. **Compact tool-result UI — IMPLEMENTED and native-proven (see §5b).** The
   deterministic quality gate remains the only authority; presentation never
   truncates model input.
2. **Live model Formal Work Product case was not executed in this environment** —
   no isolated provider credentials are available. The deterministic gate is
   provider-independent and proven natively (operator case 24) and in unit tests,
   and the optional live arm now exists and SKIPS with its reason. This is an
   **EXTERNAL CERTIFICATION DEPENDENCY**, not an implementation blocker.
3. The v3.79.15 Telegram chat-turn claim-boundary gap remains as recorded there
   (pre-existing, deferred).

No version bump, no tag. The v3.79.19 build is the release until v3.79.20 is
independently reviewed.
