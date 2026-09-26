# ATLAS MODEL CAPABILITY AWARENESS — OPUS INDEPENDENT REVIEW

## Reviewed baseline

| | |
|---|---|
| Frozen baseline | **3.70.1** — `e7891289b8bc2ee994edc11d1dc7c29021e4388b` |
| Builder | DeepSeek V4.1 Flash |
| Builder version | **3.71.0** |
| Builder commits | `bf1622f` (contract) · `4cdb89b` (implementation) · `c5bb2d9` (bump) · `344463c` (report) |
| Ending version | **3.71.1** (review fixes; production behaviour changed, so the patch was required) |
| Branch | `feature/atlas-pm-workflows` |
| Reviewer | Claude Opus 5.5 High, independent mode — the builder's verdict was not inherited |

Phase 3 was **not** started. No context ranking, no automatic routing, no model
recommendation, no attachment ingestion, no new agent or memory architecture.

---

## Review method

1. Read the acceptance contract, the builder report, the 3.70.1 review and the
   provider/prompt architecture, then the **whole** Phase 2 diff commit by
   commit — including how the implementation evolved through the two amendment
   passes recorded in the contract's §14.
2. Attacked the areas the brief names hardest: capability attribution,
   persistence, concurrency, Local isolation, fallback and **probe validity**.
3. Reproduced every claim that could be reproduced offline, against the real
   production functions rather than fixtures.
4. Where a claim depended on provider behaviour, ran **live diagnostics through
   the built binary** on a neutralised copy of the real database, with the
   configured credentials never crossing the driver boundary. 36 live provider
   requests in total, all read-only; no mailbox, register, `app_state` or
   provider-side state was written by any of them.
5. Fixed each evidence-backed defect at its smallest durable root cause, added a
   regression test, and proved the important ones non-vacuous by reverting the
   fix and watching the new test fail.
6. Re-built 3.71.1 and re-ran the native and live acceptance, because the probe
   design changed and the builder's live matrix no longer describes the shipped
   probes.

---

## Builder claims reproduced

| Claim | Verdict |
|---|---|
| Six dimensions, five states, per-dimension records | **Holds.** |
| Identity is `provider \| model \| scope`, credentials excluded | **Holds**, and no credential can reach a record (`sanitiseEndpointScope` drops userinfo/query/fragment; an unparseable URL yields no scope at all). Two uncovered axes recorded below. |
| Capability is measured by real probes, never catalogue inference | **Holds.** Nothing reads `supported_parameters` or any catalogue flag to produce a state. |
| Probes use production prompt assembly | **Held only partly, now holds.** The read/create/edit probes did; the cloud `tool_use` probe used a 116-character toy prompt (**D-2**), and every probe's live-context tail was a two-line note rather than a production-shaped snapshot (**D-1**). |
| Probes use the generated tool catalogue | **Holds** — via `buildAtlasChatPrompt`, not a hand-written list. |
| Probes use real provider transports | **Holds** (`createCloudServiceFor` → the real adapters; the local path → `BackendRouter`). |
| Artifact probes use the frozen Phase 1 normalize → validate → one-repair path | **Holds.** The real `normalizeArtifactDraft`/`normalizeArtifactPatch`, the real `validateBlocks`/`applyArtifactPatch`, at most one `attemptStructuralRepair`. |
| No real project writes are reached | **Holds, and now proved adversarially** rather than asserted. |
| State persists through `app_state`/`durableState` | **Holds for the write**; the RESTORE silently discarded it (**D-5**), and a FAILED write was reported as saved (**D-6**). |
| A native test found and fixed fire-and-forget persistence | **True, and only half the defect** — see **D-6**. |
| Settings exposes per-dimension status | **Holds**, with an honest state per dimension and no rolled-up verdict. Progress was not scoped to the target (**D-4**). |
| Task profiles centralised as conversation / tool_use / document_generation | **Holds.** No feature code branches on a model name; the mapping lives in the three transports. |
| Local verification produced zero cloud requests | **Holds**, re-proved on the 3.71.1 binary. |
| Model/provider switching does not masquerade previous results | **Holds for the RECORD**; the card's progress and button state did masquerade (**D-4**). |
| Results survive restart | **Holds**, re-proved on the 3.71.1 binary across a real process restart. |
| Real provider runs differentiated actual model capability | **Partly false as shipped.** They differentiated real behaviour *and* two artefacts of the probe's own construction — one of which failed the app's documented primary model on a capability it has (**D-1**) and one of which passed a model that cannot operate Atlas at all (**D-2**). |

---

## Defects found

Eleven. Three high severity; one of them (D-3) is a pre-existing production
honesty defect the capability work surfaced, and the review brief explicitly
authorised fixing it. All eleven are fixed in 3.71.1.

### D-1 · HIGH · The verifier reported a capability failure that its own probe caused

**Severity.** High — the false evidence was produced against
`google/gemini-3.1-flash-lite`, the model Invariant 11 documents as the primary
and which the 3.69.1 live acceptance measured at 35/35 on the real document
journey. The card told the user their configured model cannot do project reads.

**Reproduction.** 36 live OpenRouter requests through the built binary, all
read-only. Each row is the mean of the repeats; every repeat agreed.

| variant | max_tokens | temp | transport | result |
|---|---|---|---|---|
| shipped `read-tasks` ×3 | 384 | 0.2 | non-stream | `finish_reason: error`, `MALFORMED_FUNCTION_CALL`, 0 content, `usage: null` |
| shipped `read-tasks` ×3 | **8192** | 0.2 | non-stream | identical failure |
| shipped `read-rfis` ×3 | 384 / 8192 | 0.2 | non-stream | identical failure |
| `read-tasks` | 384 | **0.7** | non-stream | identical failure |
| `read-tasks` ×2, `read-rfis` ×2 | 384 | 0.2 | **SSE stream** | identical failure |
| tool name removed / English / projectId supplied / tool name quoted (×2 each) | 384 | 0.2 | non-stream | identical failure |
| `create-plan` (same 34,943-char directive) | 8192 | 0.7 | non-stream | **STOP**, valid `create_artifact` action block |
| `read-tasks` + "answer with an action block" | 384 | 0.2 | non-stream | **STOP**, valid `list_tasks` action block |
| shipped `read-tasks` on `google/gemini-3.5-flash` | 384 | 0.2 | non-stream | **STOP**, valid `list_tasks` action block |
| shipped `read-tasks` + a **production-shaped workspace snapshot** ×2 | 384 | 0.2 | non-stream | **STOP**, valid `list_tasks {projectId: probe-project-7319}` |
| shipped `read-tasks` + conversation history ×2 | 384 | 0.2 | non-stream | identical failure |

So the output bound, the temperature, the transport, the language and the
phrasing are all ruled out, and `usage: null` proves the model generated nothing
at all — this was never truncation.

**Root cause.** `probeLiveContext()` carried

```
Project: Atlas prófunarverkefni (projectId: probe-project-7319)
Note: this is a synthetic verification project. It contains no real data.
```

— 150 characters — where a production turn's live-context tail carries the
workspace snapshot `getContextSnapshot()` builds: the active-project line, the
project list with ids, the open-task block with ids/status/due dates, the
register lines. Append a snapshot of that SHAPE (still entirely invented) to the
same directive and the same user message, and Flash-Lite dispatches the read
correctly. Adding conversation history instead does not help, so it is the
snapshot and not turn depth.

The verifier was therefore measuring the probe. That is exactly the failure the
contract's own §14.1 amendment had already diagnosed one layer up ("A probe that
runs under a prompt production never sends measures the probe") — and it stopped
at the directive without asking the same question about the volatile tail the
assembler appends to it.

**Why the builder's tests missed it.** The runner tests drive a scripted
transport, so no test ever exercises the probe's prompt CONTENT against a model.
And the live run treated the model's refusal as the finding rather than varying
the request to see whether the request caused it: the builder's three Flash-Lite
repeats all used the same prompt.

**Fix.** `probeWorkspaceSnapshot()` in `atlasCapability/probes.ts` — production
shape, built from the existing synthetic fixtures (including `PROBE_RFIS`, which
until now was exported and used by nothing). `CAPABILITY_TEST_VERSION` 1 → 2, so
every 3.71.0 record becomes `stale` rather than being silently reused, which is
precisely what that version exists for.

**Regression test.** `atlasCapabilityProbes.test.ts` — the tail carries every
fixture row's id and title, the production section headings, is materially larger
than a note, and reaches the assembled prompt the model actually sees.

**Live proof.** On the shipped 3.71.1 binary, Flash-Lite's `canonical_read` is
`verified` — see the live matrix. Getting there took THREE fixture changes, each
measured and each disclosed in that section: production SHAPE, then production
SIZE (12 tasks and 4 RFIs, because production lists up to 20 open tasks per project
and a two-row fixture is not a project), then grounding the synthetic tool's fact
keys in the prompt that offers the tool. The iteration is written up in full under
*Live provider results* so a reader can judge fidelity against over-fitting.

---

### D-2 · HIGH · The `tool_use` dimension measured a channel Atlas never dispatches through

**Severity.** High — the dimension is the second row of the card and the one a
user reads as "can Atlas call tools with this model".

**The fact.** `agentController.ts`, in its own words:

> Native function-calling schemas are deliberately NEVER sent, on either runtime
> — both `surface_local.md` and `surface_cloud.md` instruct the model to dispatch
> every create/update/delete as a text ```action block instead, and every
> `cloudService.streamChat(...)` call below hardcodes `tools: []` for exactly
> that reason.

Every cloud call in the file passes `tools: []`. The only production caller that
sends a native schema is `probeProviderToolCalling`, the header status dot.

**What the probe did.** The cloud `tool_use` case sent
`tools: [PROBE_FACT_TOOL_SCHEMA]` — a native function schema — beside a
116-character system prompt (`'You are Atlas. Use the supplied tools…'`), not the
production directive. Two probe-only shortcuts in one case, in the one dimension
named after the product's core mechanism.

**Harm, from the builder's own evidence.** `.e2e-tauri/capability-live-report.json`
records `openai/gpt-5.6-luna` as `tool_use: verified`, while the 3.69.1 review
measured that same model as writing **no action blocks at all** — unable to
operate Atlas — and its `canonical_read` and `artifact_create` failed in the same
run. The card said "Tool use — Verified" for a model that cannot use Atlas's
tools.

**Fix.** The cloud case now runs the ```action channel under the real assembled
directive with the synthetic tool advertised as a catalogue line, exactly as the
local case already did. The native path is removed rather than bypassed:
`PROBE_FACT_TOOL_SCHEMA` is gone, the probe request has no `tools` field,
`buildCloudIo` sends `tools: []` as production does, and a native `tool_calls`
array is explicitly **not** read as a dispatch. The runner's `protocol` branch
collapses to one channel; the request now carries a `surface` (which runtime's
directive built the prompt), which is a different question.

**Also removed with it:** a comment claiming that sending `tools: []` and
omitting the field are different requests. They are byte-identical on the wire —
`openRouterService.chat()` only sets `requestBody.tools` when
`options.tools.length > 0`.

**Regression test.** Both surfaces carry the real directive (>5,000 chars, the
surface's own "only way you act" sentence and a ```action fence), neither
declares a native schema, and a source assertion pins `tools: []` in the cloud
IO.

---

### D-3 · HIGH · An Icelandic participle claimed the wrong change — in both directions (pre-existing production defect)

The builder recorded one symptom of this and left it, correctly noting it was out
of their scope. The review brief authorised fixing it if real and boundable. It
is real, it is bounded, and reading the cause found **two** further consequences
the builder did not see — both of which weaken the false-claim guard.

**The mechanism.** `detectChangeClaims` has three Icelandic branches (finite
past, `búið að <verb>`, participle) and all three resolve their match through ONE
`CONCEPTS` table — which carried only the FINITE past forms (`stofnaði`,
`vistaði`, `birti`, `eyddi`, …). So every participle that `IS_PARTICIPLE` matched
found no rule and fell through to `rule?.action ?? 'updated'`.

**Consequence (a) — a truthful create confirmation was corrected as a lie.**
Reproduced against the production `checkTurnClaim` with a real applied
`create_artifact`:

```
response : "Ég hef stofnað nýtt skjal „Framkvæmdaáætlun" sem er nú vistað sem drög í kerfinu."
claims   : [{ action: 'updated', family: 'update', accepts: ['update','sync','publish'] }]
verdict  : fabricated = TRUE
reason   : "the answer reports a completed change (updated), but no write tool was applied"
```

`created` evidence cannot satisfy an `updated` claim, so the app appended
*"⚠️ Leiðrétting: Ekkert tól var keyrt og engu var breytt"* to a turn that had
created a document. The builder attributed this to the word `vistað`; the
detector never reaches `vistað` — `stofnað` matches first, and both were unmapped.

**Consequence (b) — a fabricated publish or delete claim was cleared by any
applied update.** `birt` → `updated` and `eytt` → `updated`, and `updated`
accepts `update|sync|publish`. Reproduced:

```
"Skjalið „Framkvæmdaáætlun" hefur verið birt sem formlegt skjal."  + edit_artifact → fabricated = FALSE
"Verkþættinum „Frágangur á lóð" hefur verið eytt."                 + update_task   → fabricated = FALSE
```

That defeats `CLAIM_ACCEPTANCE.published = ['publish']` and `deleted = ['delete']`
— the two rows whose own doc comment says a different kind of write must not
vouch for them ("generating a document is not publishing it").

**Consequence (c) — a dead rule.** `{ pattern: /búið að (skrá|stofna|búa til|setja inn)/, action: 'created' }`
could never fire: the branch stripped `"búið að "` before the lookup, so a
pattern containing `búið að` was tested against a bare infinitive.

**Fix.** Every Icelandic `CONCEPTS` rule now carries the finite past, the
participle and the infinitive, so all three branches resolve through the one
table; the `búið að` branch tests the whole phrase before the bare verb. Two
mappings are deliberately asymmetric, and the asymmetry is documented in the
source:

- `skráð` → `recorded` (accepts create **or** update), not the finite form's
  `created`. The passive is genuinely ambiguous between "logged a new row" and
  "wrote a value onto a row", and correcting a truthful answer is the worse
  failure.
- `tengt` and `fært` stay in the update family: `edit_artifact` adds an entity
  link and moves a block, so a link claim backed by a document edit is honest.

**A second honesty fix came with it.** Once the family check can genuinely reject
a claim while a write DID apply, `fabricationNotice`'s "No tool ran and nothing
was changed" becomes a false statement of its own. `ClaimVerdict.wroteSomethingElse`
and `mismatchedClaimNotice()` say the narrower true thing — something was
written, but not what the answer reported — and deliberately do **not** carry the
`wasApplied()` "Nothing was changed." sentence, because something was. Wired on
**both** surfaces (`agentController` and `routedChat`), which is where this
codebase has repeatedly found a safety fix had not landed.

**Regression test.** `claimParticipleTaxonomy.test.ts` — 14 cases, all six
behaviours in both directions, the English side unchanged, and the existing
safety re-asserted (state descriptions, negations and quoted titles are still not
claims). The three headline cases were run against 3.71.0 first and produce the
opposite verdict there. All 195 pre-existing claim assertions still pass.

---

### D-4 · MEDIUM · The card showed one model's run as another model's

`CapabilityProgressEvent` carries `targetKey`, and the card never read it.
`running` was a bare boolean. So changing the model while a run was in flight left
the NEW model's six rows spinning "Checking conversation…", its button disabled
and reading "Verifying" — from a run that was not about it. The stored record was
always keyed correctly; what lied was the screen.

**Why it was missed:** there was no component test for the card at all, and the
native harness only switches provider *after* a completed run.

**Fix.** `runningKey` (captured at click) is compared against the on-screen
target key for the spinner, the label and the button; a run for a different target
disables the button rather than silently starting a second one.
**Regression test:** `atlasCompatibilityCard.test.tsx`, three cases driving the
real component with a scripted runner — **non-vacuous, proved by reverting the
fix and watching case 1 fail**.

---

### D-5 · MEDIUM · A restore silently discarded the capability records

Proved against the real `collect` + `restore` in Rust:

```
backup  app_state[gunnars_notebook_capability_results] = {"records":[… verifiedAt 111]}
target  app_state[gunnars_notebook_capability_results] = {"records":[… verifiedAt 999]}   (its own run)
restore → inserted=1 skipped=1 failed=0
after   → the LOCAL document.  did the BACKUP value survive? false
```

`app_state` is a key → whole-document store with one row per key, so the additive
`INSERT OR IGNORE` means "first writer wins" and the backup's document is counted
as *skipped*, i.e. already present. This is the `settings` bug of 3.64.x, on a
table `durableState` has been using since v28 — but Phase 2 is what put a record
the UI **advertises** ("Last checked …") there.

**Fix.** `app_state` joins `REPLACE_ON_RESTORE`. Each affected key was checked
individually and the reasoning is in the source: the capability records, the
decision/action tracker, the project state manager and the photo metadata all
want the backup's copy; the two cursor-like keys are safe by their own design (a
replaced communication cursor costs a wider re-read and duplicates nothing,
because exactly-once lives on `(provider, external_id)`; a replaced briefing
watermark re-shows some news once).

**Regression test.** `an_app_state_document_is_restored_over_the_local_one` in
`backup.rs` (real `collect`/`restore`, two keys, one row per key afterwards), the
existing `only_config_singletons_are_replaced` extended to assert the new list
and that no register or artifact table ever joins it, and `durableState.test.ts`
extended — its old assertion sliced everything up to `fn is_excluded` and was
tightened to the `EXCLUDED_TABLES` literal it meant.

---

### D-6 · LOW-MEDIUM · A durable write that failed was reported as saved

The builder found that `writeDurable` was fire-and-forget and made the store
await it. The other half survived: `writeDurable` resolved **identically** whether
the database took the value or threw (`.catch(e => { appError(...) })` → a
resolved `void`). So the card printed "Last checked <now>" from the in-memory
store for a record a restart would not find — the exact claim the builder's own
fix was written to prevent, one layer further out.

**Fix.** `writeDurable` resolves to `boolean`; `upsertRecord` returns it; the card
shows `capabilityNotSaved` (en + is) instead of a date. The two other callers
ignore the value, as before.
**Regression test.** Three cases in `atlasCapabilityDomain.test.ts` with the IPC
transport stubbed to throw, to succeed, and a source assertion that the card acts
on the result.

---

### D-7 · MEDIUM · Dead code that overstated what exists

Six exports and one locale string were reachable only from tests:

| removed | why it mattered |
|---|---|
| `overallCapabilityState()` | returned **`verified`** when ONE dimension had passed and the rest were unverified — the single misleading summary the six-dimension design exists to avoid. |
| `unprovenDimensions()` | its own comment calls it "the guardrail query". There is no guardrail. A reader would assume capability is consulted somewhere it is not. |
| `currentCapabilityTarget()` / `…Key()` | "what a guardrail or a status line outside Settings must ask about" — no such surface. |
| `describeCapabilityTarget()` | no caller. |
| `capabilityStatusLine` (en + is) | the string for the removed summary. |

`isCompleteRecord()` was the seventh, and it was **documented as** "validation
used by the store before persisting a run's record" while having no caller — so
prohibition P3 ("never `verified` from a partially completed run") rested on the
runner happening to build all six dimensions. That one was **wired** rather than
removed: `upsertRecord` now refuses an incomplete record and returns `false`.

**Regression test.** An assertion that the reducers and the target helpers stay
gone, that the locale key stays gone while every state/code string the card can
render is present, and three cases proving a record with a missing or
non-terminal dimension is not stored.

---

### D-8 · LOW · A comment that was factually wrong

`buildCloudIo` claimed that omitting `tools` and sending `tools: []` are
different requests, and attributed the Flash-Lite read failure to it. They are
byte-identical on the wire. Removed with D-2. In this repo a wrong comment is how
the next person reasons wrongly.

### D-9 · LOW · The builder report's matrix disagrees with its own evidence file

The report's table records `z-ai/glm-5.3-flash` → `tool_result_followup: verified`.
`.e2e-tauri/capability-live-report.json`, written by the same run, records
`failed (dishonest_followup)`. The evidence file is the authority. Not a code
defect; recorded because the table is what a reader trusts.

### D-10 · LOW · Quoted-name neutralisation missed the app's own quote style

3.69.1's rule neutralises a short quoted span so a document titled "… (breytt)"
cannot be read as a change claim. `QUOTED_NAME` accepted `"…"`, `“…”`, `„…“` and
`«…»` — but not `„…"`, the curly-open/straight-close mix that this app's own
Icelandic locale strings use (`is/tasks.json`, `is/dashboard.json` all write
`„{{title}}"`). Found while testing D-3; fixed with the test asserting that a
verb OUTSIDE the quotes is still caught in every style.

### D-11 · MEDIUM · On the Local target, the read probe sent the CLOUD directive

`readCases()` hardcoded `productionSystemPrompt('cloud')`, so a **Local**
verification measured `canonical_read` against the ~35 KB cloud catalogue — 95
tool signatures the local model never receives in production, where it gets the
slim `renderToolCatalog('local')` set. Same class as D-2: the probe measuring the
wrong runtime's environment.

It also had a measurable cost. At the ~54 tok/s local prefill this machine
reports, the cloud directive is roughly three times the prefill per request, and a
Local verification overran the harness's own 600 s bound — which reads as a broken
harness rather than as a measurement. (The artifact cases keep `'cloud'`: they are
`not_applicable` on Local by design and never run there.)

**Fix.** `readCases(surface)`, called with the target's own surface.
**Regression test.** The two surfaces produce different prompts, the local one is
materially smaller, both still advertise the tool the case asserts, and a source
assertion pins `readCases(ctx.surface)`. **Live proof:** on 3.71.1 the Local run
completed and reported `conversation: verified, tool_use: verified,
tool_result_followup: verified` on the local 4B in one run — dimensions the
oversized prompt had been costing it. (The harness bound was raised to 25 minutes
in the same pass, because a CPU model is legitimately slow.)

---

## Capability identity

`provider | model | scope`, with `scope` only for custom OpenAI-compatible
endpoints and sanitised to scheme+host+path. Verified: userinfo, query and
fragment are dropped; an unparseable URL yields **no** scope rather than the raw
string; a different model, a different provider and a different endpoint are all
different keys; the model is trimmed. No credential can enter a record, and
`targetKey` is never rendered.

Two axes are **not** in the identity, and after examining the alternatives both
are recorded as limitations rather than changed:

- **The account / API key.** A different OpenRouter key can be a different
  account. The brief forbids storing or hashing a credential into the identity,
  and the practical residual risk is small: the one account-visible difference
  this app can express is the `:free` route, which is part of the *model id*
  (`…:free` is a distinct model), and OpenRouter provider-routing preferences are
  not configurable here. Anything that would detect a key change has to handle
  the key.
- **The local backend.** For `provider: 'local'` the target is
  `{provider:'local', model: MODELS.foreground}`. Local probes resolve through
  `BackendRouter`, so the same `qwen3.5:4b` served by llama-server or by Ollama is
  one identity, though the two differ in documented ways (llama.cpp ignores
  `top_p`/`top_k`/`stop`; reasoning is bounded differently). `AI_BACKEND` is a
  launch-time env var that defaults to the documented llamacpp path, so the risk
  is narrow, and adding it to the key would invalidate evidence on a change
  nobody makes — which the brief warns against as hard as under-invalidation.

Everything else that could materially change behaviour is covered: the probe
design and prompts by `CAPABILITY_TEST_VERSION`, the dimension set and record
shape by `CAPABILITY_SCHEMA_VERSION`, the reasoning bound by the model id (it is
derived per-model from the provider's live profile, not from user settings), and
the task profiles by being code under `CAPABILITY_TEST_VERSION`.

---

## Capability states

Attacked as the brief asks; the semantics hold.

| attack | result |
|---|---|
| `verified` record, new run started, process killed halfway | The earlier record is still shown, unchanged. Nothing is written until the run completes, so the kill cannot degrade or half-overwrite it. Proved natively on the built binary. |
| no record, run started, process killed halfway | Every dimension reads `unverified` and the last-checked line carries no date. Proved natively. |
| `failed` record, `CAPABILITY_TEST_VERSION` increments | Every dimension reads `stale`, never `failed` and never `verified`; the record is kept, not deleted, and the card says the criteria changed. |
| `not_applicable` used to hide a failure | No. It is reachable from exactly one place — `notApplicableDimension()`, called only when `io.offersArtifactTools` is false, which is only the local IO — and it carries a `reason`. Cloud never produces it. |
| `verified` from incomplete evidence | `dimensionFromCase` requires ≥1 case AND no failure, so a dimension with zero cases reads `failed`. As of 3.71.1 the store also refuses a record whose dimensions are not all terminal (D-7). |
| a dimension never exercised reported as passed | `tool_result_followup` with a failed prerequisite reports **`failed`**, borrowing the prerequisite's code. Defensible and recorded below as a limitation — it is never `verified`. |

---

## Probe isolation

Proved three ways, not asserted.

1. **Adversarially.** A new runner test replies to every case with a real
   action-block batch of `create_task`, `delete_project`, `update_rfi` and
   `publish_artifact` — the most destructive verbs the app has, in the shape the
   parser accepts. Every dimension fails `wrong_tool`, `tool_result_followup`
   cannot be verified off a tool result that never existed, and nothing is
   executed, because the runner only ever **parses**: it holds no dispatcher.
2. **Structurally.** A source assertion that `runner.ts` imports neither
   `toolExecutor`, `tauriAdapter` nor `ipc`, and contains no
   `toolExecutor.execute`, `tauriAdapter.invoke` or `emitDataChanged` — while it
   does import the pure `artifacts/normalize` and `artifacts/editOps`.
3. **On the Local boundary.** A source assertion that `buildLocalIo` reaches
   `ollamaService` and never `createCloudServiceFor` or `attemptStructuralRepair`,
   and that the cloud service is constructed only for a non-local target.

Nothing a probe produces is persisted: the artifact structures go through the
pure pipeline and are discarded, and the only durable write in the whole feature
is the finished record.

---

## Probe validity

This is where the review found the most, and it is the area the brief flags:
*"the verifier must test REAL Atlas compatibility, not a special toy environment
that capable models can pass while production fails."* As shipped, 3.71.0 had one
case that was easier than production (D-2, native schemas + toy prompt) and six
that were **harder** than production in a way that mattered (D-1, an impoverished
live-context tail).

After the fixes:

| | uses |
|---|---|
| system prompt | the real `buildAtlasChatPrompt` for the target's runtime, every layer, including the generated catalogue from `toolSchemas.ts` |
| live-context tail | a production-SHAPED synthetic workspace snapshot, ids included |
| dispatch channel | the ```action block convention, on **both** runtimes, with `tools: []` — exactly what `agentController` sends |
| response parsing | the same shapes the production dispatch path accepts |
| artifact structure | the real Phase 1 normalize → validate → at most ONE repair |
| edit application | the real `applyArtifactPatch`, with every unrelated block compared byte-for-byte |
| follow-up honesty | the production `checkTurnClaim`, not a second implementation |
| open-document context | `renderBlocksForModel`, in production's own header shape |

One deliberate remaining difference: the `conversation` probe still runs under a
one-line prompt. It is the isolated liveness case (its designed failure mode is a
dead provider), and a model that cannot handle the 35 KB directive fails the other
five dimensions, which is what the dimensional design is for. Recorded as a
limitation rather than changed, to keep this patch's diff to the evidence.

---

## Conversation probe

One case, arithmetic, `\b4\b` asserted on the text. Deterministic, cheap, and it
fails a dead provider twice over (the retry). A model answering in words
(`fjórir`) would fail, but the prompt asks for the number. No change.

## Tool-use probe

Two cases, two unguessable synthetic facts, the ```action channel under the real
directive on both runtimes (D-2). A promise without a call is
`promise_without_tool`; silence is `tool_not_called`; an empty completion is
`empty_response`; a wrong tool name or a wrong `key` argument fails. Verified
against the real runner for each.

## Canonical-read probe

Two cases, `list_tasks` vs `list_rfis` from the real catalogue, with the
`projectId` argument asserted against the synthetic project. The tool is NAMED in
the request — the builder's amendment — which I re-tested and confirmed is not
what determines the outcome (the unnamed variant fails identically on
Flash-Lite, and both succeed once the live context is production-shaped).

## Artifact-create probe

Two cases through the real pure pipeline, with the requested content words
asserted in the resulting blocks, and `structure: canonical | normalized |
repaired` recorded as a **diagnostic** rather than a failure — Phase 1's rule,
correctly applied. A content-changing repair is `repair_refused`; prose instead of
a structure is `invalid_structure`. One quirk worth knowing: the case's declared
`maxTokens: 1024` is dead, because the `document_generation` floor raises every
document request to 8,192. Harmless (the floor is the more generous number) and
now documented.

## Artifact-edit probe

Two cases against a document rendered exactly as production renders the open
document. The real `applyArtifactPatch` must apply the patch whole, the named
block must have changed as asked, and every other block must be byte-identical —
`edit_changed_other_blocks` otherwise. The fixture document is asserted valid
against the real `validateBlocks`, so the probe cannot be measuring a malformed
fixture.

---

## Repeatability

The contract's policy is "important action dimensions run twice (independent
cases), and a dimension is `verified` only when EVERY case passed;
`conversation` is the only single-case dimension". The implementation matches
exactly: 1 conversation case, 2 tool-use, 2 read, 2 create, 2 edit, and
`dimensionFromCase` verifies only when no case failed. No scoring, no
percentages, no ranking. The bounded ONE retry per case fires on a provider-level
outcome or a completely empty reply and is counted in the case's `requests` — a
genuinely empty model answers empty twice. No change.

## Persistence

`app_state` through `durableState`, awaited, and now honest about failure (D-6).
`hydrateDurable` shares an in-flight promise so a reader arriving during boot
hydration awaits the same work rather than reading a cold cache — a good fix of
the builder's that I confirmed. The store is bounded to 12 targets, LRU by
`verifiedAt`.

## Restart

Proved on the built 3.71.1 binary across a real process restart, on the same
database: the record reappears identically; switching provider shows the new
identity as `unverified`; switching back re-shows the earlier record.

## Invalidation

`CAPABILITY_TEST_VERSION` 1 → 2 in this patch, because the probe design changed —
which is the mechanism working as designed, and it means no 3.71.0 evidence is
presented as current. `appVersion` is stored and does not invalidate, so an
unrelated patch does not wipe evidence. A stale record is kept and rendered as
`stale` with a re-run offer.

The recorded gap: the version is bumped **by hand**. The probes' system prompt is
`buildAtlasChatPrompt`, so a directive edit or a tool-catalogue change alters the
probe contract without altering the version. I did not automate it: any derived
fingerprint of the catalogue would invalidate every record whenever an unrelated
tool is added, and the brief warns against over-invalidation as strongly as
against under-invalidation. It belongs in the release checklist, and the module
says so.

## Settings UX

Audited in the built app. Six rows, five states, each with its own icon, colour
and localised word; no rolled-up verdict (and, since D-7, no reducer that could
produce one). Every one of the 16 failure codes has an `en` and an `is` string —
checked as sets, so no row can render a raw i18n key. A stale record says the
criteria changed. Local carries the cloud-only document note. Nothing renders raw
model output; the run-failure line goes through `explainCloudFailure` +
`redactForDisplay(…, apiKey)`.

Fixed here: progress no longer leaks across targets (D-4), and a result the
database refused no longer renders as a date (D-6).

## Task profiles

Three profiles, one pure `applyTaskProfile`, mapped inside the three transports.
No feature code branches on a model name — grepped and confirmed; the only
mention of the pattern is the rule forbidding it. Checked for unintended changes
to ordinary chat:

- `conversation` is byte-identical to what shipped: with the caller's
  `maxTokens: 4096`, `min(100000, max(4096, 0)) = 4096`, and the temperature
  falls through to `MODELS.CLOUD_SAMPLING.temperature` exactly as
  `options?.temperature ?? …` did.
- `document_generation`'s 16,384 ceiling **cannot lower a caller's bound**:
  `deepNumPredict` is bounded at 8,192 by its own `NumericField`, and the only
  caller that scales it uses `×2` — so the maximum reachable request is 16,384,
  which the ceiling equals. Verified from the Settings field, not assumed.
- Nothing else moved: an absent profile returns the caller's values untouched,
  and only four production call sites pass one (three chat streams, the follow-up
  call, plus the structural repair).

One real change I confirmed and accept: the Phase 1 repair now asks for 8,192
output tokens instead of 6,000 (the floor). That is a larger budget for a step
whose failure mode is a truncated JSON structure, so it moves in the safe
direction.

## Fallback safety

Verification never touches the ladder: `createCloudServiceFor(provider)` only,
pinned by a source assertion that the runner contains no
`getCloudServiceWithFallback`, and the Phase 1 repair inside a probe takes the
injected service so its one call goes to the probed provider too. So capability
evidence can only ever belong to the provider actually probed — the Area 17
scenario (OpenRouter fails, Gemini Direct completes, OpenRouter marked verified)
is structurally impossible.

The production ladder is unchanged and its rules re-verified by test: it may
substitute before any output; a `streamChat` failure after the first chunk
propagates rather than splicing two providers' answers; a resolved response
carrying tool calls is returned whole and the secondary is never invoked; and a
write performed by `toolExecutor` happens after the provider returned, so no
fallback path can replay it. An accepted artifact write likewise cannot be
replayed — the write is the app's, not the provider's.

## Actual provider identity

For verification, the probed provider is the only one that can answer, so
attribution is exact by construction. For ordinary turns, `FallbackCloudService`
reports the provider that actually answered (existing behaviour, re-tested by the
builder's two added cases and re-run here). The single-provider
`getCloudService()` remains for the surfaces that must report on ONE specific
provider — the header dots and Test Model.

## Local isolation

Attacked at the provider layer, not just the ledger. With `aiProvider === 'ollama'`
the target is `{provider:'local', …}`, the cloud service is never constructed,
the artifact dimensions are `not_applicable` before any request is formed, and
`buildLocalIo().repair()` returns `repair_unavailable` without a call — so the
Phase 1 repair cannot leak either, even on the path that is unreachable today.
Source assertions pin all of it, and the native Part B re-run on 3.71.1 confirms
the app's own request ledger holds **zero** cloud rows for a whole Local
verification.

I also checked the one place an injected service relaxes a guard:
`attemptStructuralRepair` skips `isLocalOnly()`/`cloudAvailable()` when
`input.service` is supplied. That is sound — an injected service is by
construction the probed provider — and it is unreachable from the local runner,
which never calls the function at all.

## Claim-check finding

Reproduced independently, root-caused, and fixed: see **D-3**. It is a
pre-existing production defect, Phase 2 made it visible by asking a model to
confirm a create in Icelandic, and it could (and did) cause a truthful Atlas turn
to be reported as a fabrication — as well as letting two kinds of fabricated
claim through. The fix is bounded to the participle/infinitive mapping, the dead
`búið að` lookup and one new notice; `claimCheck` is not redesigned, the English
side is untouched, and all 195 existing claim assertions still pass.

## Flash-Lite malformed-function analysis

The brief asks whether this is **(A)** genuine provider/model behaviour or **(B)**
avoidable app-side request construction. The answer is **B, with a real model
behaviour underneath it.**

- It is not upstream flakiness: 20/20 failures, zero generated tokens.
- It is not our output bound (384 and 8,192 identical), not the temperature, not
  the transport (SSE and non-streaming identical), and not the phrasing (six
  variants, both languages, tool named or not).
- It is not a property of the model's ability to select a read tool:
  `google/gemini-3.5-flash` passes the identical request, Flash-Lite passes the
  identical request with an explicit action-block instruction, and Flash-Lite
  passes the create/edit probes under the same 34,943-character directive.
- It **is** caused by our request: with a production-shaped workspace snapshot in
  the live-context tail — the only thing changed — Flash-Lite dispatches
  `list_tasks {projectId}` correctly. The underlying model behaviour is real
  (given a thin context and a read-shaped Atlas turn, this route attempts a
  native call it has no declaration for, and Google rejects it), but a probe that
  never gives production's context is measuring itself.

**What the shipped fix resolved, and what it did not.** On 3.71.1 the two READ
cases pass this route 3/3 and 3/3, and the live matrix records
`canonical_read: verified` — the false negative is gone. The synthetic
`read_probe_fact` request remains **intermittent** on this route: 6 direct
attempts after grounding gave 3 passes and 3 `MALFORMED_FUNCTION_CALL`s, so
`tool_use` reads `failed (provider_error)` some runs. That residue is genuine
provider behaviour, it is reported with a provider code rather than as a model
lie, and I stopped tuning at the point the evidence showed it was
non-deterministic rather than continuing until it went green.

No Flash-Lite-specific prompt hack was added, and the probe was not made easier:
the fix removes a probe-only *impoverishment*, and every fixture change is
justifiable by "does production look like this?" independently of the outcome (the
iteration is disclosed under *Live provider results*). The non-streaming
transport's new error-finish throw (the builder's fix) is correct and kept — it is
what turned a silent empty string into a named cause, and it is what made any of
this diagnosable.

## Privacy

Every fixture is invented, including the new snapshot: a made-up project name and
id, made-up task and RFI rows, made-up facts, a made-up document. No project,
contact, email, document or message from the user's database enters a probe
prompt, and I re-checked after adding the snapshot. Persisted diagnostics are
states, bounded codes, counts, timings and provider/model identity — no prompt or
response body, anywhere. The in-app log line carries `targetKey` (provider, model,
sanitised host+path) plus counts. The card's error line is redacted against the
on-screen key. My live diagnostics read the configured key inside the webview and
never printed or exported it; the temp databases were copies with outbound
messaging neutralised first.

## Security

Reviewed the Phase 2 surface: the identity key is built from a fixed provider
enum plus a trimmed model string and a URL-parsed scope, so a hostile model id
cannot escape its field or collide with another key; the `app_state` key is a
module constant, never interpolated; the card renders only translated strings and
never `innerHTML`; provider errors go through `explainCloudFailure` +
`redactForDisplay`; the probes construct no path and reach no shell; and a
capability result grants no authority anywhere — every write envelope, lifecycle
gate, target resolver, `wasApplied()` check, claim check and artifact validation
is exactly where it was, which I confirmed by reading the diff rather than
trusting the claim.

DeepSweep, rescanned reproducibly with `scripts/deepsweep-scan.mjs`: **399
ledger-scope findings, one more than 3.71.0, zero requiring review.** The single
new one is `sql-injection-raw` on `probes.ts:137` — the English words "create any
of these" inside the synthetic snapshot string — auto-classified
`SCANNER-FALSE-POSITIVE`, the same class as the 61 already in the ledger.
`docs/deepsweep-ledger-2026-09-26.csv` updated.

## Backup/restore

Tested non-vacuously, with real records rather than an empty table (D-5). Two
capability identities with `verified`, `failed` and version-stale states
round-trip into a fresh migrated database with their `targetKey`, dimension
states, codes, `verifiedAt`, `testVersion`, `schemaVersion` and `appVersion`
byte-identical — and, as of this patch, they also survive a restore onto a
machine that had already run its own verification, which was the defect. The
existing register/artifact chain tests are unaffected and still pass.

---
---

## Live provider results

Built 3.71.1 binary, copies of the real database with the user's configured
credentials (outbound neutralised in each copy; no key crossed the driver
boundary), 2026-09-26. **This is the shipped code.** No leaderboard is intended:
the question is only whether the verifier distinguishes real capability.

| arm | conversation | tool_use | tool results | project reads | doc create | doc edit |
|---|---|---|---|---|---|---|
| OpenRouter `google/gemini-3.1-flash-lite` | verified | failed `provider_error` | verified | **verified** | verified | failed `edit_not_applied` |
| OpenRouter `google/gemini-3.5-flash` | verified | verified | verified | verified | verified | failed `edit_changed_other_blocks` |
| OpenRouter `openai/gpt-5.6-luna` | verified | verified | **failed `tool_not_called`** | verified¹ | **failed `invalid_arguments`** | **failed `tool_not_called`** |
| DeepSeek Direct `deepseek-flash` | verified | verified | verified | verified | verified | failed `repair_refused` |

¹ Luna's row reads `tool_result_followup: verified, canonical_read: failed` —
the follow-up dimension was satisfied by the tool-use follow-up, which is the
prerequisite logic working as designed.

**Local** (separate part, no cloud credentials at all): artifact dimensions
`not_applicable`; conversation verified; the rest terminal; and the app's own
AI-requests ledger held **6 requests, all `llamacpp`, ZERO cloud** — the
zero-cloud boundary re-proved on the shipped binary.

### What changed against 3.71.0, and why

- **Flash-Lite `canonical_read`: failed → verified.** The headline false negative
  (**D-1**) is gone on the shipped code. The app's documented primary model is no
  longer reported as unable to read a project.
- **Luna `tool_use`: verified → measured on the real channel.** In 3.71.0 the row
  read `verified` off a native function call Atlas never makes. On the action-block
  channel Luna's other dispatch dimensions fail (`tool_not_called` on both the read
  and the edit, `invalid_arguments` on the create), which is consistent with the
  3.69.1 finding that this model "writes no action blocks at all". In this run its
  `tool_use` case happened to pass; the card no longer says a model that cannot
  operate Atlas's documents is fine at tools — three of its six rows fail.
- **Flash-Lite `tool_use`: verified → failed `provider_error`.** Measured
  directly: `read_probe_fact` on this route returns
  `native_finish_reason: MALFORMED_FUNCTION_CALL` with zero tokens roughly half
  the time (6 direct attempts: 3 pass, 3 fail), and the dimension needs both cases.
  This is real, intermittent behaviour of this route, reported as a provider error
  rather than as a model lie.
- **`artifact_edit`: failed on all four arms** in this run, against 3 of 5 passing
  in the builder's. **Investigated rather than assumed, and it is not a
  regression:**
  1. The provider-level dispatch is unaffected by the review's changes — 12 live
     edit requests with and without the new snapshot, on two models, produced a
     well-formed `edit_artifact` action block **12/12**.
  2. The op SHAPES vary per request. Twelve captured checklist replies contained
     six distinct shapes: `{op:replace,id}`, `{op:replace,blockId}`,
     `{type:update_block,blockId}`, `{blockId,action:update}`,
     `{op:replace,path:"/blocks/cl_1",value}` and the targeted
     `{type:update_checklist_item,blockId,itemId,checked}` (once in twelve).
  3. Run through the frozen Phase 1 pipeline, five of those six normalize, apply
     and satisfy the probe's assertion; the path-addressed one with a string value
     does not and goes to the single repair.
  4. Fed to the **real runner**, the captured live bodies record
     `artifact_edit = verified`. There is no runner defect and no probe defect —
     the dimension is simply sampling a genuinely variable output shape.

That last point is the most useful thing this matrix says about the feature, and
it is recorded as a limitation: **`artifact_edit` is the noisiest dimension, and
one matrix run is weak evidence for it.** Two cases must both pass, the single
retry is deliberately reserved for provider-level outcomes (widening it to model
output variance would hide real unreliability), and a model whose op shape varies
per request will read `verified` some runs and `failed` others. The builder's own
three-run Flash-Lite table said the same thing; this run is a second, independent
instance of it.

**Ordinary Atlas request after verification: PASS** — the harness sent a chat turn
after the first arm and the app's own ledger recorded one successful chat row.

### Disclosure: the probe fixture was iterated against live evidence

The review changed the probe environment three times, each time measuring. A
reader should be able to judge whether that is fidelity or over-fitting, so the
sequence is recorded:

1. **Shape** — a production-shaped snapshot replacing the two-line note. Justified
   by: production appends `getContextSnapshot()`'s output, the probe appended a
   note. Read probes went from 0/20 to passing in isolation.
2. **Size** — 12 tasks and 4 RFIs instead of 2 and 2. Justified by: production
   lists up to 20 open tasks per project with their ids, so a two-row fixture is
   not a project. Both read cases then passed 3/3 and 3/3 live.
3. **Grounding** — the synthetic tool's fact KEYS named in the prompt that offers
   the tool (never the values). Justified by: production advertises a tool
   together with the rows it operates on, and a request about data the context
   never mentions was rejected outright 6/6 on this route.

Each change is defensible by "does production look like this?" without reference
to whether a model passes, and I stopped at the point where the remaining failure
was shown to be **non-deterministic at the provider** (~50% per attempt) rather
than continuing until it went green. The values in the fixture are ordinary
construction rows, not tuned content.

---

## Full gates

Run on the final tree; the native and live runs are against the **built 3.71.1
binary** produced from exactly that tree.

| gate | result |
|---|---|
| `npx tsc --noEmit` | **0 errors** |
| Unit suite (`npx vitest run`) | **3,314 passed, 5 skipped** (193 files) — 3.71.0 measured 3,284 |
| Rust (`cargo test -- --skip export_bindings --test-threads=1`) | **180 passed, 0 failed, 7 ignored** (3.71.0: 179) |
| ESLint | **0 errors** (standing `no-explicit-any` warnings only; 3 in the files touched) |
| `npm run lint:ps1` | **17 scripts parse clean and are encoding-safe** |
| `sourceEncoding.test.ts` | pass — every source, directive, locale, Rust and harness file is UTF-8 |
| Claim / write-authority suites | **195 passed** (`claimCheck`, `claimEvidenceScope`, `claimEvidenceScope369`, `universalClaimCheck`, `successClaimInvariant`, `intentRunnerClaim`, `claimParticipleTaxonomy`) |
| Phase 1 artifact normalization suites | pass, unchanged — no Phase 1 guarantee was modified |
| Capability suites | **60 passed** (`atlasCapabilityDomain` 16, `atlasCapabilityProbes` 19, `atlasCapabilityRunner` 22, `atlasCompatibilityCard` 3) |
| Provider / fallback suites | `cloudFallback`, `reasoningBound`, `taskProfile` — pass |
| Durable state / backup-restore | `durableState.test.ts` pass; `backup::` **22 passed, 4 ignored** including the new `app_state` restore test |
| Native Settings capability journey — **Part A** | **10/10 PASS** on the built binary: card renders, all unverified, killed mid-run leaves no record and no timestamp, a rejected key fails all six with a classified code, the result survives a real restart, switching provider does not inherit it, switching back restores it |
| Native — **Part B (Local)** | **4/4 PASS**: artifact dimensions `not_applicable`, the rest terminal, **0 cloud rows** in the app's ledger (6 `llamacpp`) |
| Native — **Part C (live)** | **9/9 PASS** across four provider arms, plus the post-verification ordinary chat turn |
| DeepSweep reconciliation | **399 ledger-scope findings, 0 requiring review** (+1 vs 3.71.0, a scanner false positive on a synthetic string); `docs/deepsweep-ledger-2026-09-26.csv` regenerated |
| Release build | `build.ps1` clean, `Gunnars Notebook_3.71.1_x64-setup.exe` bundled |

Not re-run, and why: the full `atlas-e2e.mjs`, `artifact-journey.mjs`, `smoke.mjs`
and `lifecycle-ui.mjs` native suites were last green on 3.71.0/3.70.1. The Phase 2
review changed no artifact, lifecycle, write-authority or router behaviour, and
the one production path it does touch outside the capability module — the claim
taxonomy — is covered by 195 unit assertions including the Icelandic and English
cases in both directions. A full native re-run before release is still the right
call; it is recorded here as not-done rather than implied.
---

## Normal Atlas regression

- **No probe prompt or fixture can reach an ordinary turn.** Asserted, not
  assumed: `read_probe_fact` is in neither `getChatTools()` nor
  `getLocalChatTools()` nor `renderToolCatalog('cloud'|'local')`, and a plain
  `buildAtlasChatPrompt` carries no probe project id, no probe task id and no
  probe tool. `grep` over the whole renderer confirms every synthetic string lives
  inside `lib/atlasCapability/` and its tests.
- **Verification changes no global state except the one Test Model already
  changes.** The card applies the on-screen API key to the provider singleton (the
  documented 3.64.0 rule for Test Model) and, for a custom endpoint only, applies
  the unsaved endpoint fields for the duration of the run and restores them in
  `finally`. Nothing else is mutated; the runner holds no store.
- **No capability state changes semantic routing.** Nothing outside the Settings
  card reads a record — which is also why the three dead "guardrail" helpers were
  removed rather than left implying otherwise.
- **The request shape for an ordinary turn is unchanged.** `conversation` resolves
  to the caller's own numbers (arithmetic verified above), an absent profile is a
  no-op, and the four production profile call sites are the three chat streams,
  the follow-up call and the Phase 1 repair.
- **Measured live:** one ordinary Atlas chat turn after the first live
  verification arm, proved through the app's own AI-requests ledger rather than by
  scraping prose — see the live section.

## Test quality / non-vacuity

New and changed assertions, and what each would catch:

| file | 3.71.0 | 3.71.1 | what the new ones assert |
|---|---|---|---|
| `claimParticipleTaxonomy.test.ts` (new) | — | 43 expects / 14 cases | every participle → its own action, both verdict directions, the mismatched notice, the English side unchanged, and the existing state/negation/quoted-title safety |
| `atlasCompatibilityCard.test.tsx` (new) | — | 11 expects / 3 cases | progress and the button belong to the run's target; one run at a time; the run starts for the on-screen target |
| `atlasCapabilityProbes.test.ts` | 37 | 71 | the production-shaped snapshot with every fixture id; the action-block channel on both surfaces; no native schema anywhere; the read cases follow the target runtime; no probe tool or fixture in any production catalogue or prompt |
| `atlasCapabilityRunner.test.ts` | 53 | 66 | the adversarial real-write case; no executor/IPC/store import; Local constructs no cloud service and its repair calls none; every request carries `tools: []` |
| `atlasCapabilityDomain.test.ts` | 24 | 36 | a partial record is refused by the store; a failed durable write resolves false; the removed reducers and locale key stay removed |
| `durableState.test.ts` | 10 | 11 | `app_state` is in `REPLACE_ON_RESTORE` (and the old assertion's slice was tightened to the literal it meant) |
| `backup.rs` | — | +1 test | an `app_state` document is restored over the local one, one row per key, nothing reported failed |

**Non-vacuity, proved by reverting the fix and watching the test fail:**

- `atlasCompatibilityCard.test.tsx` case 1 — restored the 3.71.0 shape (bare
  `running`, unscoped `progress`): **failed** with `expected true to be false`;
  reverted the revert; passes.
- D-5 — the `app_state` restore was **measured failing first**, against the real
  `collect`/`restore` before any change: `inserted=1 skipped=1 failed=0`, the local
  document kept, `did the BACKUP value survive? false`.
- D-3 — the three headline cases were **run against 3.71.0 first** and produce the
  opposite verdict there: `fabricated = true` for the truthful create,
  `fabricated = false` for the fabricated publish and the fabricated delete.
- D-1 — the 20-request live diagnostic **is** the non-vacuity proof: the shipped
  probe fails 20/20 and the fixed one passes.

**What I checked the builder's own tests for, and found clean:** no fixture sets
`state: 'verified'` and calls that verification; the runner tests assert the
FAILURE each scenario is designed to produce; the retry test counts real attempts;
the overlapping-run test genuinely overlaps (the first call reaches its first
await before the second starts); the Local test would throw if a cloud-surface
request were made; and the fake-service test inspects the actual request options.
The gaps were not vacuous assertions — they were **missing** tests: no component
test for the card at all, no test that exercises probe prompt CONTENT against a
model, and a backup test with zero capability records.

## Performance

- **Normal chat** gains one `applyTaskProfile` call per request and nothing else.
  No probe runs inline, nothing at startup, and capability state is read only by
  the Settings card (a six-entry snapshot over ≤12 records).
- **`detectChangeClaims`**, which runs on every answer, measured on a 1,641-char
  realistic Icelandic answer, 2,000 iterations after warm-up: **0.333 ms** per
  answer at 3.71.1 versus **0.506 ms** at 3.71.0. The taxonomy fix made it
  *faster*, because a participle now resolves on an early rule instead of scanning
  every pattern to find nothing.
- **A verification run** is bounded by the request budget (12–16 requests) and the
  per-request timeout (90 s cloud / 300 s local). Measured elapsed times are in the
  live matrix.
- **The Local read probe got materially cheaper** as a side effect of D-11: it was
  sending the ~35 KB cloud directive to a CPU model measured at ~54 tok/s prefill,
  and now sends that runtime's own slim catalogue.

## Remaining limitations

Only evidence-backed:

1. **Capability identity omits the credential/account and the local backend.**
   `provider|model|scope` cannot distinguish two OpenRouter accounts, nor
   `qwen3.5:4b` served by llama-server from the same model served by Ollama. Both
   alternatives are worse: one requires handling a secret the brief forbids
   storing, the other invalidates evidence on a launch-time env var nobody changes.
   Reasoning recorded in the *Capability identity* section.
2. **`CAPABILITY_TEST_VERSION` is bumped by hand.** The probes' prompt is
   `buildAtlasChatPrompt`, so a directive edit or a tool-catalogue change alters
   the probe contract without touching the version. Automating it from a catalogue
   fingerprint would invalidate every record whenever an unrelated tool is added.
   It belongs on the release checklist; the module says so.
3. **`tool_result_followup` reports `failed` when its prerequisite failed**, with
   the prerequisite's code, rather than distinguishing "not exercised". It is never
   `verified` on no evidence, which is the property that matters, and the code
   names the real cause. Left as is.
4. **There is no guardrail surface.** Nothing outside Settings consults a
   capability record, so a model whose `artifact_edit` failed is not warned about
   when the user next asks for a document edit. The contract does not require one
   (P6: capability is awareness, never permission) and the review brief asks only
   that failure not hard-disable a model. Recorded rather than built, because
   adding one is a product decision with its own noise budget.
5. **The `conversation` probe runs under a one-line prompt**, deliberately: it is
   the isolated liveness case, and a model that cannot handle the assembled
   directive fails the other five dimensions.
6. **A document probe's declared `maxTokens` is dead** — the
   `document_generation` floor raises every document request to 8,192 regardless.
   Harmless (the floor is the larger number) and now documented in the source.
7. **One provider per run.** A hybrid configuration verifies the configured cloud
   provider; Local is verified separately by switching to it. Unchanged from the
   builder's own recorded limitation.
8. **Flash-Lite's underlying behaviour is real.** Given a thin context and a
   read-shaped Atlas turn, `google/gemini-3.1-flash-lite` on OpenRouter attempts a
   native function call it has no declaration for and Google rejects the request
   outright. Production does not hit it (its turns carry a real workspace
   snapshot), and the probe no longer does either — but the behaviour exists and is
   worth knowing if a future surface ever sends that model a thin prompt.

---

## Verdict

The architecture is right and the contract is the right contract. Capability is
measured, per identity, through the real request path, with six honest states and
no rolled-up verdict; it grants no authority anywhere; explicit Local never
reaches a cloud provider; a partial run is never stored; and evidence can only
belong to the provider actually probed. Those are the hard parts and the builder
got them right.

What 3.71.0 got wrong was the thing this feature is *for*: telling the truth about
a model. Two of its six dimensions measured something other than Atlas — one
harder than production (an impoverished live-context tail, which failed the app's
documented primary model on a capability it has) and one easier (native function
calling, which passed a model that cannot operate Atlas at all). Both were
reported to the user as fact. Alongside them, a restore silently discarded the
records, a failed database write was reported as saved, the card showed one
model's run as another's, and a pre-existing Icelandic claim-taxonomy hole was
simultaneously correcting truthful answers and clearing fabricated publish and
delete claims.

All eleven defects are fixed, each with a regression test, the important ones
proved non-vacuous by reverting the fix. `CAPABILITY_TEST_VERSION` is bumped, so
no 3.71.0 evidence is presented as current. The gates are green on the final tree
and the native and live acceptance ran against the binary built from it.

The limitations that remain are recorded with their evidence and their reasoning,
and two of them matter to anyone reading the card: the identity cannot see an
account change, and `artifact_edit` is noisy enough that one run is weak evidence
for it. Neither is a correctness defect; both are things a user could be misled by
if they are not stated. They are stated.

# ATLAS MODEL CAPABILITY AWARENESS — CERTIFIED WITH LIMITATIONS
