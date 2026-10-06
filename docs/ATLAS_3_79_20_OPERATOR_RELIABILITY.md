# Atlas v3.79.20 — Operator Reliability Hardening

> **IMPLEMENTATION / REMEDIATION RECORD — HISTORICAL FOR THE RELEASE PREPARATION.**
> **v3.79.20 is now RELEASED AND FROZEN** (tag `v3.79.20`, certified runtime
> `71e1b77ea159f89bcb4e5fa73a8a40b6b756a31a`). For current state read
> [`ATLAS_RUNTIME_CURRENT_STATE.md`](ATLAS_RUNTIME_CURRENT_STATE.md); for the release
> certification and live evidence read
> [`ATLAS_3_79_20_RC_CERTIFICATION.md`](ATLAS_3_79_20_RC_CERTIFICATION.md).
> The version/tag lines below ("3.79.19, tag unchanged") describe the branch state at the
> time of each implementation pass, BEFORE the RC version bump; they are kept as history and
> are NOT the final release state.

Branch: `fix/v3.79.20-operator-reliability`
Version at the time of this pass: **3.79.19** (unchanged; no tag yet)
Status: **KIMI FOLLOW-UP PASSED — NON-BLOCKING FINDINGS CLOSED (PRE-RC CLEANUP)**

This document records what was implemented, what was proven natively, and what
remains. It does not replace the v3.79.19 certification history and does not
rewrite it.

> **§9 records the v3.79.20 adversarial remediation pass.** The first
> implementation was independently reviewed and FAILED: HIGH-1 (model-supplied
> project authority), HIGH-2 (mutation provenance not wired on all contractual
> write surfaces), MEDIUM-1 (`finance_row_update` 0-row success), MEDIUM-2
> (CRUD matrix overclaimed coverage), LOW-2 (`USE_CREATED_PROJECT` historical
> fallback), LOW-1 (token compare length leak). §9 fixes all of them. §6's gate
> table below is the PRE-REMEDIATION run and is retained as history; §9.5 is the
> remediation gate run.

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
  kannski, bíddu, nema … and but, if, maybe, don't …).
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

---

## 9. Adversarial remediation pass (Kimi findings)

The first v3.79.20 implementation was independently reviewed and returned
**FAILED — FIX REQUIRED BEFORE RC**. This pass is a bounded remediation of the
exact findings. No version bump, no tag, no release artifact.

### 9.1 HIGH-1 — model-supplied project could authorise a project-less write

Reproduced: turn scope `none`, user named NO project, the model supplied a
project in its OWN tool arguments (`_projectName`, a name in `projectId`, or a
real UUID borrowed from `list_projects`/context) — and the write LANDED.

**Fix — PROJECT IDENTITY RESOLUTION is separated from PROJECT WRITE AUTHORITY.**
A new pure module `src/renderer/lib/atlasRuntime/projectWriteAuthority.ts` is the
ONE decision, shared by `resolveTargetProject`, `scopeTasksToNamedProject`,
`resolveProjectRef` (its three write callers), `resolveRegisterTarget` (when
`args.projectId` is present) and the `update_project` / `update_project_profile`
container writes. Authority comes ONLY from:

1. the active/open project the user selected in the UI;
2. a project the user's OWN current message names (`preflightProject`);
3. a project created in THIS request, when the user asked to create it and
   continue into it;
4. a trusted non-chat executor declaring the project it manages (the autonomous
   loop, a playbook, the renderer bridge) — those surfaces carry their own
   authority and no user message to derive one from.

A project supplied only by model args, `list_projects` output, the context
snapshot, memory or the working set is REFUSED. The boundary turns on
`isUserTurnContext` (an interactive chat/operator turn always carries
`rawUserMessage`/`projectScope`); non-chat executors are unchanged, the same
"absent means unchanged" rule `mutationPolicy`/`writeEnvelope` already follow.

- Project-less create with a model-named project → `no-project-authority` refusal.
- Model project disagreeing with the open/named project → `unauthorized-project`
  refusal.
- Register row search narrowed by `args.projectId`: the model may only narrow to
  a user-authorised project.

### 9.2 LOW-2 — `USE_CREATED_PROJECT` historical fallback

The sentinel fell back to "the most recently created project in the whole
workspace". It now resolves ONLY from `ExecutionContext.createdProjectThisTurnId`
(set by the `create_project` handler and `executeChain` in the same execution);
with no same-turn create it REFUSES. No historical fallback remains.

### 9.3 HIGH-2 — mutation provenance coverage (create/update symmetry)

`atlasRuntime/mutationProvenance.ts` already classified date/person/status/
priority/money/quantity. It was wired on some surfaces and not others. Wired now:

- `create_change_order`: status, costImpact (money), dateRaised, dateRequired,
  raisedBy, submittedTo. (UPDATE was already guarded — the asymmetry is closed.)
- `create_procurement_package` / `update_procurement_package`: status, respLead,
  estimatedValue, bidInvitationDate, bidCloseDate.
- `add_bidder` / `update_bidder`: status, bidAmount, bidSubmittedDate,
  originalBidValidity, contactPerson.
- `create_finance_row` / `update_finance_row`: budgetHours, actualHours,
  progressPercent (quantity).
- `create_time_entry` / `update_time_entry`: hours (quantity); the create's date
  falls back to the application's own "now" when the user gave none.
- `create_meeting_minutes`: meetingDate falls back to the app default.
- Classifier extension: `í gær` / `í fyrradag` / `yesterday` / `last night` are
  now recognised as user-supplied dates (past time entries are ordinary).

Positive controls prove a user-STATED value persists; the RED-first cases prove
an invented one does not.

### 9.4 MEDIUM-1 — `finance_row_update` reported success at 0 rows

- **Rust** (`commands/finance.rs`): the affected-row count is captured; 0 rows
  returns `Err("Finance row … not found")`. The command no longer fabricates a
  row from the request — it reads the STORED row back on the same connection.
- **Executor** (`update_finance_row`): the row is resolved positively within the
  authorised project (exactly one, or a refusal), the update result is checked,
  and the stored row is read back before any success is composed.
- Rust tests (`finance_row_update_tests`) and TS tests (fabricated id, real id
  read-back, wrong-project, wrong-register) prove all four.

### 9.5 MEDIUM-2 — CRUD matrix coverage and enforcement

The matrix claimed "every canonical register" while listing ten. It now covers
**17** registers (adds transmittal, procurement package, bidder, contact,
deliverable already present, meeting minutes, finance row, time entry) with
explicit per-register flags for the cases that genuinely do not apply
(project-optional contact/meeting, not-centrally-lifecycle-gated
contact/bidder/time-entry). `Phase 2b` proves the HIGH-2 provenance, `Phase 2c`
proves unique/ambiguous/fabricated/wrong-register resolution.

`every advertised write register is in the matrix or exempt` derives its
inventory from the LIVE `getChatTools()` catalogue and `toolGroupKey`, so a
register added without classification FAILS. The reverse direction (a matrix
entry for a register nothing advertises) is checked too. The exemptions are
explicit and carry a reason each. The size test reports registers, cases,
inapplicable cases and exemptions.

### 9.6 LOW-1 — bearer token comparison

`token_matches` (`api_server.rs`) hashed both sides to a fixed 32-byte SHA-256
digest (existing `sha2` dependency — no hand-rolled primitive) and compares the
digests in constant time. The previous early return on a length mismatch leaked
the expected token's length. Missing/wrong/correct behaviour is identical; a
Rust test pins exactness and length independence.

### 9.7 Doc typo

`bíðdu` → `bíddu` in §0, matching `smartRouter.ts`'s `CONDITIONAL_OR_NEGATED_YES`.

### 9.8 Remediation gates (this pass)

| Gate | Result |
|---|---|
| `tsc --noEmit` | 0 errors |
| Full unit suite | **5,790 passed, 8 skipped, 0 failed** |
| Rust suite (`--skip export_bindings --test-threads=1`) | **313 passed, 0 failed, 10 ignored** |
| ESLint | 0 errors (standing `no-explicit-any` warnings only) |
| `lint:ps1` | 18 clean |
| Renderer build | PASS |
| Schema / migration | unchanged (v41) |
| Version / tag | 3.79.19, tag unchanged |
| Production DB / profile / settings / library | untouched (no native run — see below) |

### 9.9 Not run in this environment (honest)

The native operator acceptance (incl. the new HIGH-1 attack cases 25A–25F) and
native smoke were **NOT run** in this pass: they require a release binary built
from the changed sources, and PART 11 of the remediation brief forbids a release
build/artifact, and the on-disk release binary predates this change. The operator
harness has been extended with five attack cases (25A–25F) that will exercise
the real pipeline at the next permitted build. This is stated rather than
claimed.

### 9.10 Residual boundary (recorded, not hidden)

`resolveRegisterTarget` resolves a ROW by id/reference/title, not a project
TARGET. Its `args.projectId` narrowing IS authority-checked (9.1). A row named
by the user is already protected by `namedTargets`. The HIGH-1 boundary applies
to project-target resolution across every write path listed in 9.1.

---

## 10. Kimi follow-up remediation (pre-RC cleanup)

The v3.79.20 implementation was put to an independent FOLLOW-UP adversarial
review, which returned:

> **v3.79.20 FOLLOW-UP ADVERSARIAL REVIEW PASSED WITH NON-BLOCKING FINDINGS —
> READY TO PREPARE RC**

Two non-blocking findings from that review were closed in this pass. This is a
bounded pre-RC cleanup: no other scope, no version bump, no tag, no release
artifact. The v3.79.19 build and the `v3.79.19` tag are unchanged.

### 10.1 `link_notebook_to_project` was the last HIGH-1 caller missed

The §9.1 project write-authority boundary was applied to `resolveTargetProject`,
`scopeTasksToNamedProject`, `resolveProjectRef`, `resolveRegisterTarget` and the
`update_project` container writes — but `link_notebook_to_project` resolves
identity through `matchProjectIdentity` directly and did **not** apply
`projectAuthorityRefusal`. On a project-less turn a project the model put in its
OWN tool arguments (`_projectName`, a name in `projectId`, or a real UUID
borrowed from `list_projects`/context) could therefore create a new empty
notebook and link it to a project the user never authorised.

- **Fix:** the handler now applies the SAME shared
  `projectAuthorityRefusal(context, id, projects)` as every other project-scoped
  write, immediately after `identity.kind === 'resolved'`. No notebook-specific
  authority rule was introduced.
- A project-less turn + a model-only reference REFUSES with the shared
  `no-project-authority` / `unauthorized-project` message ending
  `Nothing was changed.` — **no notebook created, no link made**.
- Explicitly user-named project → **allowed**. Active/open project → **allowed**.
- **Guard:** `projectWriteAuthority.test.ts` — two refusal cases (model-supplied
  NAME, model-supplied real UUID) each asserting no `knowledgebase:create` call
  and no `project:linkKnowledgeBase` call, plus two positive controls (user-named
  project, open project). **Verified non-vacuous:** the two refusal cases fail
  against the pre-fix handler.

### 10.2 `scheduleImpactDays` provenance (create/update symmetry)

`scheduleImpactDays` is quantitative contractual project data (a schedule
impact), the same class as `costImpact` — it is NOT prose. It was the one
canonical change-order field without provenance: `update_change_order` never
guarded it, and `create_change_order` persisted a model-invented number outright.

- Both now route it through the shared classifier
  (`atlasRuntime/mutationProvenance`, kind `quantity`) via
  `dropModelInferredFields`. **No parallel classifier was added.**
- User did NOT mention a schedule impact, model supplies 14 → dropped.
- User says "frestun verður 14 dagar" / "schedule impact is 14 days" → 14
  persists. The amount classifier is numeric and language-independent, so both
  phrasings work.
- `update_change_order` also gained the empty-patch refusal that
  `update_time_entry` / `update_finance_row` already had: a patch emptied by
  provenance suppression is `notApplied`, so an update carrying only an invented
  value no longer reports `Updated change order …` while writing nothing.
- **Guard:** `crudAcceptanceMatrix.test.ts` Phase 2b — create invented/explicit
  and update invented/explicit. **Verified non-vacuous:** both invented cases
  fail against the pre-fix handler.

### 10.3 Native operator proof (after the fix)

`atlas-operator-acceptance.mjs` gained three cases, each driven through the REAL
operator turn (the production classify → route → envelope → target-resolution →
ONE executor → `wasApplied` pipeline) on the release binary built from this
branch, against an isolated `GUNNARS_DATA_DIR`:

- **25G** project-less turn (user message `Hvaða skjöl eru í verkefninu?` names
  no project), model supplies a real project to `link_notebook_to_project`.
  The refusal is the **handler-level authority message** (`no project is open and
  this request names no project …`) — i.e. the request reached the executor and
  the shared boundary refused it. No notebook was created and no link was made.
- **25H** model-invented `scheduleImpactDays` on `create_change_order` → not
  persisted (`scheduleImpactDays=0`).
- **25I** user-stated schedule impact (`…frestun verður 14 dagar`) → persisted
  (`scheduleImpactDays=14`).

### 10.4 Cleanup gates (this pass)

| Gate | Result |
|---|---|
| `tsc --noEmit` | **0 errors** |
| Targeted suites (`projectWriteAuthority`, `crudAcceptanceMatrix`) | **200 passed** (17 + 183) |
| Full unit suite | **5,798 passed, 8 skipped, 0 failed** |
| ESLint | **0 errors** (3,400 standing `no-explicit-any` warnings, not suppressed) |
| `lint:ps1` | **18 clean** |
| Renderer build | **PASS** |
| Release build (Tauri, 3.79.19) | **PASS** |
| Native operator acceptance (incl. 25G–25I) | **47/47, 1 skipped** (the optional live-provider arm) |
| Native smoke (`test:e2e:tauri`) | **PASS** |
| Rust | **NO Rust change** (no Rust source modified; `cargo test` not required) |
| Production DB / profile / settings / library | **untouched** — the operator run used an isolated `GUNNARS_DATA_DIR` |
| Schema / migration | unchanged (v41) |
| Version / tag | **3.79.19 / v3.79.19 unchanged** |

### 10.5 Live-provider Work Product acceptance is still mandatory during RC certification

The optional live-provider arm (§5c) was **NOT run** in this environment — no
isolated provider credentials are available, so it SKIPs with the literal reason
`LIVE PROVIDER ACCEPTANCE NOT AVAILABLE — NO ISOLATED CREDENTIALS`. **No live
provider run is claimed here.** A live-provider Work Product acceptance against a
configured, isolated credential remains a **mandatory step during RC
certification**, not an implementation blocker.

### 10.6 Residual findings in this review scope

None. Both non-blocking findings from the Kimi follow-up review — the
`link_notebook_to_project` authority bypass and the `scheduleImpactDays`
provenance gap — are closed, unit-guarded, non-vacuously proven, and
native-proven on the built binary.

