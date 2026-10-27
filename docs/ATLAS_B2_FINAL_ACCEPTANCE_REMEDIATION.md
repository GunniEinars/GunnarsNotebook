> **SUPERSEDED FOR FINAL CLOSURE (2026-10-26).** The independent final closure audit found the
> follow-up authorization and communications-analysis findings still open. The correction is
> [ATLAS_B2_FINAL_AUTHORIZATION_CORRECTION.md](ATLAS_B2_FINAL_AUTHORIZATION_CORRECTION.md); this
> record is kept for history.

# ATLAS B2 — FINAL ACCEPTANCE REMEDIATION (F1–F3 + Gate 4/5)

> **CURRENT STATE (2026-10-26): the remaining HIGH findings from the independent re-review — R1
> timeout persistence, R2 provider cancellation, R3 outcome accounting and R4 local-wait status —
> are addressed in [ATLAS_B2_FINAL_RELIABILITY_REMEDIATION.md](ATLAS_B2_FINAL_RELIABILITY_REMEDIATION.md).**
> That document carries the current acceptance binary SHA-256
> (`8AF0D423287B13807FD17067457C6034B06A606C94332A0FD2A12514A4C0E091`) and the current native
> evidence. The F1–F3 record below remains valid for those findings; its dev-exe hash
> (`D88C…`) is the earlier build and is **not** the R1–R4 acceptance binary. Independent re-review
> is still pending; nothing here declares B2 accepted.

**Status: remediation implemented and builder-verified. Independent final re-review is PENDING.**
This report is a builder report, not independent acceptance. The independent final B2 review's
verdict (FAIL) is **not superseded** by anything here; it remains the reference until an
independent re-review passes.

| | |
|---|---|
| Branch | `feat/atlas-b2-project-intelligence` |
| Base HEAD | `8c715e35ac0ab839f109cb7fa4f3290da889153b` |
| Installed production | **v3.79.36 — untouched** |
| Frozen v3.79.37 RC / NSIS | **untouched** (never executed) |
| Native artefact | isolated unbundled dev exe, **no installer** |
| Dev exe SHA-256 | `D88C7A602849B4CE4A1284864B1A1E6658B4393AF809075D8CAE43219D13039D` |
| Dev exe size | 27,684,368 bytes |
| Native evidence | `docs/acceptance-evidence/2026-10-26-b2-final-remediation/` |

The existing B2 reliability-closeout working-tree layer was inspected and preserved. No
production installation, launch, database or Settings write was performed. No installer was
built. No cloud inference, model replacement, DPAPI/credential/salt operation, Windows
virtualization/security change or Git push was performed.

---

## 1. Independently reproduced findings and root causes

### F1 (HIGH) — the model-driven overview replacement was unreachable

`agentController.ts` required `appliedTools.length === 0` before replacing model prose with the
canonical deterministic overview. `recordAppliedOutcome()` correctly records **every** tool that
passes `wasApplied()` — including a successful READ. A successful `get_project_overview` therefore
made the replacement condition false. The deterministic route (pre-inference) was unaffected;
the model-driven path could never replace contradictory prose.

**Root cause:** the gate asked `wasApplied()` ("did the tool succeed?") when it needed "did this
turn change business data?". `wasApplied()` semantics are load-bearing for the claim guard,
approvals and accounting and were NOT changed globally.

**Fix (at the execution-classification boundary):** the replacement now filters
`appliedTools` through the ONE `isWriteOperationName()` predicate and requires:

- the overview call succeeded (non-empty, not `notApplied`, not `isError`, not `partial`);
- exactly one executed tool;
- **zero applied WRITE tools**;
- a non-write turn;
- no document-write turn.

The tool calls (including the full overview result), failures and evidence IDs are retained. A
turn that ran another tool, a failed/partial read, or an applied mutation keeps its composed
answer. The final metadata carries `deterministicOverviewAnswer: true`; the renderer uses the ONE
`presentAssistantContent()` decision so `splitToolResults()` cannot collapse the authoritative
body.

### F2 (HIGH) — deterministic routing intercepted unrelated and explicit-tool requests

The first classifier tested `hvað er staðan` / `what is overdue` anywhere in a message with a
project page open. It hijacked:

1. `What is overdue on the B2 — Steypuvinna probe task?`
2. `Hvað er staðan á bílnum?`
3. `Use list_tasks to tell me what is overdue.`

**Root cause:** no object-specific guard, no explicit-tool respect, and an over-broad
`hvað er staðan` pattern. The route was conservative about *what to ask* but not about *what the
message was about*.

**Fix:** `projectOverviewRoute.ts` now:

- honours an explicit request for ANY other tool (bare snake_case ids and backticked ids);
- rejects task/document/report/RFI/risk/change-order/submittal/transmittal/deliverable/
  meeting/event/interface/contact/email/vehicle/server/system/service/database/… object-specific
  questions in both languages (definite Icelandic forms included);
- rejects a quoted non-project name;
- rejects write turns, document turns and turns naming a specific row reference;
- keeps the six project-wide categories in Icelandic and English, including
  `Hvaða verkþættir eru á eftir?` and `Hvaða fyrirspurnir þurfa athygli?`;
- preserves project ambiguity/cross-project refusal in the existing strict preflight and handler;
- uses the trusted INSTRUCTION half only; pasted/quoted content cannot become executable intent;
- when ambiguous, does not match — the ordinary Atlas path runs.

`get_project_overview` still wins over the project-page `project_pulse` Skill for a matched status
request; the residual "I ran project_pulse" claim is named by `claimsProjectPulseExecution()`.

### F3 (MEDIUM) — pre-dispatch Stop could still launch a cancellation-proof request

`TextAiService.streamChatResponse()` installed the abort listener, awaited four
`tauriAdapter.listen()` registrations, then invoked `ai_stream_chat` with no re-check. A one-shot
cancel could reach Rust before registration (`cancelled:false`), and the request started after the
UI reported cancellation.

**Fix (lifecycle boundary + Rust ordering contract):**

- the abort listener is installed before registration; a pre-dispatch abort sends NO cancel;
- the signal is re-checked after the four registrations and again immediately before dispatch;
- a pre-dispatch abort disposes every listener, sends nothing and throws `AbortError`;
- `dispatched` becomes true only immediately before the IPC call; `sendCancel()` passes
  `armIfAbsent: true`;
- Rust `ai_stream_cancel(stream_id, arm_if_absent)` arms a bounded, TTL-limited pre-cancel when
  the stream is not registered; `ai_stream_chat` consumes it at registration, emits a cancelled
  done event and returns **before** building/sending the provider request;
- a cancel that lands on a registered control uses the existing watch and the dispatch/in-stream
  `select!` checks;
- no sleeps or timing assumptions; repeated Stop is idempotent; a later request uses a new stream
  id; JARVIS accounting is untouched (it uses its own Rust command).

### Gate 4 — review bookmark integrity

- The model-driven path now **awaits** the bookmark commit; it no longer fires `void`.
- `commitCompletedProjectReview()` builds the next state as a copy, performs `appState:set`, and
  installs it in the in-memory cache **only after the durable write succeeds**. A failed write
  leaves the old mark in the cache/session and returns `{ committed:false, reason:'persist-failed' }`.
- An unreadable baseline (`appState:get` failed) refuses the commit (`baseline-unreadable`) and
  writes nothing, so one project's mark cannot clobber another's.
- Monotonic `(at, id)` ordering, cross-project separation, restart re-read, duplicate delivery and
  cancellation/partial/failure exclusion are tested.
- Explicit limitation: **completed-and-persisted is not "user-read"**. The mark advances only
  after a delivered, persisted answer (cancelled/partial/failed turns never advance it).

### Gate 5 — known-owner factual coverage

`OverviewItem` gained an optional `ownerField`/`owner` pair, populated only from the register's own
field:

| Source | Field label | Value |
|---|---|---|
| task | `assignee` | `task.assignee` |
| risk | `owner` | `risk.owner` |
| RFI | `assigned to` | `rfi.assignedTo` |
| coordination interface | `owner` | `iface.owner` |
| meeting action | `action owner` | item `actionBy` |

An empty field renders `UNKNOWN`; a register without the field (deliverables, change orders,
milestones) renders no owner. No inference, no new schema, no owner register, no cross-project
rows. The canonical evidence ID is still printed on every item.

---

## 2. Regression proof — the tests fail on the reviewed behaviour

Each proof was produced by temporarily restoring the reviewed behaviour, running the new test,
then restoring the fix. The production fix is what the final full suite runs against.

| Gate | Temporary reviewed behaviour | Result |
|---|---|---|
| F1 | `appliedTools.length === 0` restored | `projectOverviewController` model-driven test FAILED (contradictory prose survived) |
| F2 | explicit-tool + object-specific guards disabled | `projectOverviewRouteMatrix` **10 failures**, including the three exact reproduced requests |
| F3 | pre-dispatch guards disabled, cancel sent from `onAbort` | `streamCancellationRace` FAILED (turn resolved with a dispatch) |
| Gate 4 | in-memory cache advanced before `appState:set` | `reviewWatermarkDurability` FAILED (failed write looked committed) |
| Gate 5 | owner render removed | `projectOverviewGrounding` owner test FAILED |

Guard files:

- `src/renderer/tests/projectOverviewController.test.ts` — REAL controller + REAL executor:
  model calls `get_project_overview`, then contradicts it; final answer is canonical, contradiction
  absent, metadata present, evidence IDs/UNKNOWN preserved, no register write; negative cases
  (multiple tools, failed read, partial read, authorized mutation); the three F2 requests reach
  the model path.
- `src/renderer/tests/projectOverviewRouteMatrix.test.ts` — independently authored positive/negative
  matrix (six categories, both languages, the three exact failures, named objects, explicit tools,
  long messages, pasted notes, mixed writes, unrelated Icelandic).
- `src/renderer/tests/streamCancellationRace.test.ts` — held-open listener registrations, abort
  before/inside/after the window, zero dispatches, zero cancels for a pre-dispatch Stop, clean
  listener disposal, repeated Stop, post-dispatch cancellation, immediate next Send.
- `src/renderer/tests/reviewWatermarkDurability.test.ts` — persistence failure, restart,
  duplicate delivery, no cross-project movement, unreadable baseline.
- `src/renderer/tests/projectOverviewGrounding.test.ts` — known owners, UNKNOWN owners, no
  deliverable-id ownership, no cross-project leakage.

---

## 3. Final gates

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | **0 errors** |
| Full renderer unit suite | **7,730 passed / 23 skipped / 0 failed** (453 files passed, 16 skipped; 7,753 total) |
| Full Rust suite (`--skip export_bindings --test-threads=1`) | **579 passed / 0 failed / 10 ignored** (59 filtered by the binding skip) |
| ESLint | **0 errors** (4,374 standing warnings) |
| `npm run lint:ps1` | **19 scripts clean** |
| `sourceEncoding.test.ts` | **4/4** |
| Focused remediation suites | **131/131** before the final router hardening; **48/48** router+controller after it |

Rust stream-cancel tests added/updated in `commands::ai::stream_cancel_tests`:
registered cancel returns dispatch facts; an absent stream is not dispatched; an armed pre-cancel
is consumed exactly once; an expired pre-cancel is pruned; an unarmed absent cancel cannot reach a
later stream.

---

## 4. Native acceptance

Two isolated unbundled development builds were produced with
`npx tauri build --target x86_64-pc-windows-gnu --no-bundle` (no installer). The final build is
the hash in the header. Both harnesses used a throwaway `GUNNARS_DATA_DIR` and the
shared-exclusive WebView2 profile lease; the production snapshot was byte-identical before/after.

### 4a. Real Qwen3.5-4B / pinned llama.cpp — `atlas-b2-reliability-closeout.mjs`

**24/25 PASS.** The one failure is a measured CPU-latency boundary, not a cancellation defect:

- `A` all six deterministic shapes → `get_project_overview`, zero model calls.
- `E` post-dispatch Stop settles in 15–47 ms; no fabricated completion; no bookmark advance.
- `F` the immediate next chat turn **dispatches** to llama.cpp (new task ids), proving recovery.
- The next chat answer was empty after **247,563 ms** because the 5.5k-token local directive's
  prefill reached the controller's first-token deadline. The previous pre-remediation run of the
  same check answered at 192,933 ms; this is a machine-speed/TTF boundary, not F3.
- `G` bookmark advanced for the delivered overview; `H/I` decoy absent, no cloud, production
  untouched.

### 4b. Native controller/executor with a LOCALHOST scripted provider — `atlas-b2-final-remediation-scripted.mjs`

**19/19 PASS.** No external network; the only provider traffic is `127.0.0.1`.

| Check | Evidence |
|---|---|
| A deterministic route | `FACTS — from project records`, `get_project_overview`, **0** provider calls |
| B1–B3 the three misrouted requests | each reached the provider (1 call each); answer/tool contained no `FACTS`/`get_project_overview` |
| C model-driven overview | 2 provider calls; model called `get_project_overview`, then contradicted; final answer canonical, contradiction absent, UNKNOWN/evidence preserved |
| C no write | register counts unchanged (3 tasks / 1 RFI / 0 risks / 1 minutes) |
| D pre-dispatch Stop | real Stop click; **0 new llama.cpp tasks**; listener window delayed in the page |
| D bookmark | cancelled turn did not move the mark |
| E dispatched cancellation | real `ai_stream_chat` → real llama.cpp; `cancelled:true, dispatched:true, responded:true` |
| F immediate next request | real `ai_stream_chat` answered `Já` immediately, no restart |
| G bookmark | persisted `(at, id)` for the delivered model-driven overview |
| H/I | decoy absent; only localhost provider traffic; production data/local roots byte-identical |

The scripted provider is a **deterministic model-shaped seam**, not cloud inference and not a
claim about Qwen's prose. The F1 controller proof is the real-controller unit test; the native C
proves the whole controller → executor → UI path with a scripted model response. The real Qwen was
used for A/E/F dispatch and for the direct E/F transport proof.

### 4c. Evidence files

- `docs/acceptance-evidence/2026-10-26-b2-final-remediation/report-scripted.json` — 19/19 native.
- `docs/acceptance-evidence/2026-10-26-b2-final-remediation/report-real-model-24of25.json` — 24/25
  real-model, including the measured TTF limitation.
- `docs/acceptance-evidence/2026-10-26-b2-final-remediation/regression-before-after.md` — the
  before/after proof for each gate.
- `docs/acceptance-evidence/2026-10-25-b2-closeout/preserved-pre-remediation/report.json` — the
  earlier closeout report, preserved unchanged.

---

## 5. Source diff and file hashes

Base HEAD: `8c715e35ac0ab839f109cb7fa4f3290da889153b`.

Own tracked core-source changes (9 files, 985 insertions / 69 deletions, excluding the pre-existing
closeout layer):

```
src-tauri/src/commands/ai.rs                       | 394 ++++++++++++++++++++-
src/renderer/components/ai/ChatInterface.tsx       |  74 +++-
src/renderer/lib/agentController.ts                | 266 +++++++++++++-
src/renderer/lib/projectIntelligence/overview.ts   |  34 +-
src/renderer/lib/projectIntelligence/render.ts     |  34 +-
src/renderer/lib/projectIntelligence/reviewWatermark.ts | 106 +++++-
src/renderer/lib/projectIntelligence/types.ts      |  16 +
src/renderer/lib/textAiService.ts                  | 107 +++++-
src/renderer/lib/toolResultPresentation.ts         |  23 ++
```

Tracked test files also changed: `src/renderer/tests/projectOverviewGrounding.test.ts` (known-owner
coverage) and `src/renderer/tests/streamCancellation.test.ts` (`armIfAbsent` expectation).

New untracked files of this remediation (plus the pre-existing closeout files):

- `src/renderer/lib/atlasRuntime/projectOverviewRoute.ts`
- `src/renderer/tests/projectOverviewController.test.ts`
- `src/renderer/tests/projectOverviewRouteMatrix.test.ts`
- `src/renderer/tests/reviewWatermarkDurability.test.ts`
- `src/renderer/tests/streamCancellationRace.test.ts`
- `.e2e-tauri/atlas-b2-final-remediation.mjs`
- `.e2e-tauri/atlas-b2-final-remediation-scripted.mjs`
- this document

SHA-256 of the changed source and guard files:

```
873DCAD16DBC647CCFEEF9B945AD3195C242FD7C616BDB5EE7BA8C09B0A6DD18  src/renderer/lib/agentController.ts
C43D35DA16C2DC423A6BF34911C5363E6926027F8C95A1B7CB3860D802A41F58  src/renderer/lib/atlasRuntime/projectOverviewRoute.ts
98852467552344B082ABC48DAD9E5C44ADB9D50A896B73FD0BDC26B7A5E5149E  src/renderer/lib/textAiService.ts
A2C721F5A3E362763BD73F83BF8857ADD2464E8552BA099D31336DFD7D930E95  src/renderer/lib/projectIntelligence/reviewWatermark.ts
B236A273B8EAB7BFC30B4739517AD5DD12BAC1A3748EA33C2913F4A70876C752  src/renderer/lib/projectIntelligence/overview.ts
A32A166F157F75A19E94DD8F80CEF028860F17C335019A45273A72CE33417503  src/renderer/lib/projectIntelligence/types.ts
F4D93146BE356049B9CB3089C947735BAE855930BFE8F3F311B3A275289B6CAB  src/renderer/lib/projectIntelligence/render.ts
2EEDD0A7DC26D4067DDB78BE4D8D46BFFD961CAA608EC6186007B48D414C91CF  src/renderer/lib/toolResultPresentation.ts
FDB6C1D6B7E37169BCBAF510241A820EA695AA397CD6124F87CCDC60377F2EAD  src/renderer/components/ai/ChatInterface.tsx
6ACDAF26262F765C21494DA2678CE7EC76B21E57D94FAE130449623050826D37  src-tauri/src/commands/ai.rs
84A308C29CF62EE319F17C7B0E1D5F94BC29E58A0E66D633129A6D00FB7D069A  src/renderer/tests/projectOverviewController.test.ts
80B1341DE58E22555732152A232B01E0805143DBBF0A22C343261BCD35F42214  src/renderer/tests/projectOverviewRouteMatrix.test.ts
F5B1ACFF1F070D116FAF89DD536E95F4E40CA154DCDF7114555FA7FD11BDB5B3  src/renderer/tests/projectOverviewGrounding.test.ts
15114CD7309D539E02B8BF851529C712F514FE43C885D99049678FD6C078BFD1  src/renderer/tests/reviewWatermarkDurability.test.ts
4050F6A7D2D5DE4F821D83560116B33E04F37F50832DDCBD86F3054B8CBC5094  src/renderer/tests/streamCancellationRace.test.ts
ACD4FF490B6175429E39FEC1B2D79EBC80E1518627BF0FD642D38B49B5B108AC  src/renderer/tests/streamCancellation.test.ts
28EFFA26A79B07E05E5C161D6F51FF15084DFDCA6641CF19D3A34DC74BC987B8  .e2e-tauri/atlas-b2-final-remediation.mjs
5AA03ACE9B41A8374A12573BEEAED18A206D45ACBBA5D26D63D953DF81AE9C93  .e2e-tauri/atlas-b2-final-remediation-scripted.mjs
```

---

## 6. Remaining limitations (explicit)

1. **Chat-surface latency on this CPU.** The local directive is ~5.5k tokens; at the measured
   ~23 tok/s prefill on this workstation the first token can arrive at/after the controller's TTF.
   The real-model chat-surface next turn therefore dispatched but returned an empty answer at
   ~247 s. The **immediate direct local request succeeded** (`Já`) on the same process and model,
   and the pre-remediation run of the same chat check answered at ~193 s. This is a machine-speed
   boundary, not a cancellation or routing defect. Raising the TTF/directive budget is a product
   decision and was not made here.
2. **Scripted native C.** The model-driven native check uses a localhost OpenAI-compatible scripted
   provider so the exact action-block/contradictory-prose sequence is deterministic. The F1
   controller proof is the real-controller unit test; the real Qwen was used for A/E/F/dispatch and
   the direct E/F transport proof. The real Qwen was not driven through the full model-driven
   overview on this CPU because of limitation 1.
3. **WebView2 profile isolation.** Tauri owns a shared-exclusive profile; a unique per-run profile
   is not possible without a product change. The harnesses acquire the shared-profile lease,
   refuse to start alongside the installed app, use a throwaway data root, and snapshot the
   production data/local roots. The profile itself is shared-exclusive, not per-run.
4. **Independent acceptance.** This builder report does not replace independent final acceptance.
   The independent FAIL remains the reference until a re-review passes.

---

## 7. Independent re-review instructions

1. `git status` / `git diff` against `8c715e35ac0ab839f109cb7fa4f3290da889153b`. Confirm no
   production install, no installer, no push.
2. Run the focus:
   ```powershell
   npx vitest run `
     src/renderer/tests/projectOverviewController.test.ts `
     src/renderer/tests/projectOverviewRouteMatrix.test.ts `
     src/renderer/tests/projectOverviewGrounding.test.ts `
     src/renderer/tests/reviewWatermarkDurability.test.ts `
     src/renderer/tests/streamCancellation.test.ts `
     src/renderer/tests/streamCancellationRace.test.ts
   ```
3. Repeat the before/after proof by restoring `appliedTools.length === 0` (F1), disabling the
   explicit/object guards (F2), removing the pre-dispatch checks (F3), mutating the cache before
   `appState:set` (Gate 4), or removing the owner render (Gate 5). Each must fail; restore the fix.
4. Run the full gates: `npm run test`, `npx tsc --noEmit`, `npm run lint`, `npm run lint:ps1`,
   `cargo test --manifest-path src-tauri/Cargo.toml -- --skip export_bindings --test-threads=1`.
5. Native: build with
   `npx tauri build --target x86_64-pc-windows-gnu --no-bundle` (never an installer), then run
   `.e2e-tauri/atlas-b2-final-remediation-scripted.mjs` (19/19) and
   `.e2e-tauri/atlas-b2-reliability-closeout.mjs` (real Qwen; expect 24/25 with only the chat
   first-token latency failure described above, or 25/25 on a cooler/faster run).
6. Inspect the independent FAIL cases F1/F2/F3 against the actual execution boundaries: the
   controller's `appliedWriteTools` gate, the router's object/explicit-tool guards, and the
   renderer/Rust pre-cancel ordering contract.

---

## 8. Builder verdict

`ATLAS B2 — FINAL ACCEPTANCE REMEDIATION — PASS`

The three independently reproduced defects were reproduced against the reviewed behaviour,
corrected at their actual execution boundaries, and covered by real-controller/native evidence.
The builder PASS does **not** supersede the independent final FAIL; independent re-review is
required before final acceptance.

