# ATLAS 3.79.4 — the `artifact` fence, and the five other reasons the Icelandic survey request created nothing

**Defect class:** provider-output fence variance, fixed at ONE canonical recogniser — plus the four
live defects the reproduction uncovered behind it, each fixed at its own narrowest boundary.
**Release:** `3.79.4` (patch). **Built from:** `373dabc` + this change.
**Verdict:** the mandatory Icelandic live acceptance passes **3/3**; the English regression **1/1**;
every guard that was green on 3.79.3 is still green.

---

## 1. The exact 3.79.3 Icelandic reproduction

Because the release verification only recorded *what* failed, the failure was reproduced against the
shipped 3.79.3 binary (`src-tauri/target/.../gunnars-notebook.exe`, built 12:32 that day) before any
code was touched — the survey acceptance harness in three isolated runs against a WAL-complete copy
of the production database, the two real wall photographs selected, outbound credentials neutralised
(`GNN_ACCEPT_REQUEST_FILE` replayed the Icelandic request, which is not committed):

| run | provider fence | what happened | authoritative state |
|---|---|---|---|
| A (14:37) | ` ```artifact ` | the raw JSON was the answer; no tool ran | 0 artefacts |
| B (14:39) | ` ```action ` | `create_artifact` was parsed — and **refused by the write envelope**: *"the request asked to edit the document, not to create one"* | 0 artefacts |
| C (14:55) | ` ```artifact ` | the raw JSON was the answer; no tool ran | 0 artefacts |

So the release verification's capture was one of at least two live failure modes, and the fence name
was only the first. Both are reproduced below; both are fixed.

## 2. The exact raw provider shapes captured

Reassembled from the wire (Gemini Direct SSE, `gemini-3.1-flash-lite`), committed byte-exact in
[`src/renderer/tests/fixtures/realSurvey3794.ts`](src/renderer/tests/fixtures/realSurvey3794.ts):

* **The fence that was never read** — run A/C, twice of four captures:

  ```
  ```artifact
  {"title":"Úttekt á núverandi aðstæðum og undirbúningur niðurrifs","artifactType":"checklist",
   "blocks":[{"heading":…},{"heading":…},{"heading":…}],"visual_evidence":[…]}
  ```
  ```

  No `{"tool","args"}` wrapper at all: the fence named what it was dispatching and the body was the
  arguments. The verification's own capture was the tool-named variant
  (`ARTIFACT_FENCED_CREATE_OUTPUT` — the byte-exact run-B body under the fence name the verification
  recorded).

* **The envelope refusal** — run B: a proper `{"tool":"create_artifact","args":{…}}` inside
  ` ```action `, with a table nested under `content` (`{"type":"table","content":{"headers":…}}`) and
  both photographs at the top level of the args.

## 3. Every duplicated fence-recognition site found

| # | site | what it knew | what this release does |
|---|---|---|---|
| 1 | `agentController.parseMarkdownBlockTools` | `json\|tool\|action` (its own regex literal) | uses the one recogniser |
| 2 | `agentController.stripToolCallBlock` | `action\|ac` (its own regex literal) | uses the one recogniser |
| 3 | `agentController.extractPrefixBeforeFirstAction` | ` ```action ` / ` ```ac ` via `indexOf` | uses the one recogniser |
| 4 | `agentController` parse-failure diagnostic | `fullContent.includes(' ```action ')` | `hasActionFence()` |
| 5 | the streaming hide (`hydratePageChunks`) | `ACTION_FENCE` = ` ```action ` only | the whole family, every chunk boundary |
| 6 | `atlasCapability/probes.parseActionBlocks` | `json\|tool\|action` | uses the one recogniser (measurement agrees with dispatch) |
| 7 | `routedChat.carriesToolCall` | `json\|tool\|action` (`/i`) | the family + a tool NAME (see §9) |
| 8 | `commands/settings.rs::parse_action_blocks_rust` | ` ```action `, ` ```json `, plain fence | the family, name-boundary checked |
| 9 | `api_server.rs::strip_action_blocks` | ` ```action `, ` ```json `, ` ``` ` | the family, name-boundary checked; a bare fence keeps its tolerance |
| 10 | `commands/settings.rs` bare-line JSON tolerance | every line, fenced or not | skips lines inside a NAMED non-action fence |
| — | `catchup/LocalCatchUpHandler`, `catchup/CloudCatchUpHandler`, `scaffoldSessionService`, `scaffoldService` | `action\|ac` | **left as they are** — Catch-Up intake and the scaffold hand-off are separate surfaces with their own (`ac`) convention and no evidence of `artifact`; recorded, not widened |
| — | `telegram_bot.rs::strip_action_blocks` | `action\|json` | **dead code** (`#[allow(dead_code)]`, no caller — the live path is `api_server.rs`), left alone |

## 4. The chosen canonical owner

[`src/renderer/lib/atlasRuntime/actionFence.ts`](src/renderer/lib/atlasRuntime/actionFence.ts) — the
module that already owned the streaming fence. It now exports:

* `ACTION_FENCE_NAMES` — `action`, `json`, `tool`, `ac`, `artifact`. `action` is what the directive
  teaches; `json`/`tool` are the parser's long-standing tolerances; `ac` is the legacy local-model
  shorthand the display-strip paths have known since 3.12.7 (dropping it would be a regression for
  the consumers that knew it); `artifact` is the provider shape this release exists for.
* `ACTION_FENCE_MARKERS` — sorted longest-first, so `ac` can never shadow `action`/`artifact`.
* `parseActionFences()` / `indexOfActionFence()` / `hasActionFence()` — matching requires the name to
  END there (` ```actionable `, ` ```toolkit `, ` ```artifactx ` are code fences), matching is
  case-sensitive exactly as the parser always was (the captured shapes are lower-case; accepting
  `Action` would widen execution with no evidence), and an unterminated fence is not a block.
* `splitAtActionFence()` — the stream hide, now family-wide; the caller keeps the withheld tail.
* `maskForeignNamedFences()` — the text outside every TERMINATED named non-action fence, for the JSON
  fallbacks only (see §6).
* `balanceJsonBrackets()` — the 3.79.2 structure repair, now able to INSERT the closers a provider
  dropped instead of only dropping a stray one (see §5, run 3).

One contract, five consumers, no second regex literal anywhere — the drift guard in
`artifactFence3794.test.ts` fails if one comes back.

## 5. Implementation

* `agentController`: all four sites in §3 use the recogniser; the streaming guard is
  `hasActionFence(fullContent)`.
* The JSON fallback strategies read `maskForeignNamedFences(content)`; the fence parser still reads
  the whole text.
* `probes` and `routedChat` import the same helpers.
* Rust: `parse_fenced` gained `tool`, `ac`, `artifact` and a name boundary; `strip_action_blocks`
  gained the same names (and still strips a bare ` ``` ` fence); the bare-line JSON tolerance now
  skips lines inside a named non-action fence.
* **`artifact` + a bare document** (`{"title","artifactType","blocks"}` with no tool key) is read as
  the `create_artifact` call the fence names — bounded to that fence, that shape
  (`isBareArtifactDocument`), and that absence of a tool key. The tool key, when present, always wins.
* Four reader gaps the live documents exposed (all evidence-backed, all in
  `artifacts/modelInput.ts`): a type written as the KEY (`{"id":"b1","heading":{…}}`), an untyped
  visual block (`{"id":"ve_01","sourceType":"source","sourceId":…}`), a list under its own type name
  (`{"bullet_list":{"items":[…]}}`), and a table nested under `content`.
* `balanceJsonBrackets`: a closer that cannot close the innermost opener is first given the closers
  the provider dropped (run 3's missing `]` closing a row's `cells`), then consumed; a closer that
  closes nothing is still dropped, strings are never touched, and a still-unparseable result falls
  through exactly as before.

## 6. Why arbitrary code fences remain non-executable

Proven in `artifactFence3794.test.ts`:

* `parseActionFences` / `hasActionFence` recognise none of `typescript`, `javascript`, `sql`,
  `markdown`, `text`, `yaml`, `banana` — and the stream shows those blocks **whole**, character by
  character and at every two-chunk split.
* A flat tool-named JSON object dispatches bare (the long-standing tolerance for a 4B that writes its
  action without a fence) and inside a bare ` ``` ` fence — and in **no** named non-action fence on
  either surface. On 3.79.3 the same object inside ` ```typescript ` **did** dispatch (proven: the
  test fails against HEAD); that was the task's Area 11, and it is closed.
* JSON examples in ordinary documentation stay documentation: the parser's fallbacks no longer read
  inside a named fence, and neither does the Rust reader's bare-line branch.

## 7. Authority preservation proof

A recognised fence is a transport alias, not permission. Tested through the real envelope and
executor:

* ` ```artifact ` + **"Do not create a Work Product."** → **refused** (`prohibited`). This case was
  OPEN on 3.79.3: the prohibition never named the artifact group, so the create was authorised — the
  release had to make the prohibition enforceable in the same breath as making the fence executable.
* ` ```artifact ` + an **edit-only** turn → the create is refused by the document-op rule.
* The real request authorises the create and **still refuses the publish** (Area 4's second half).
* An ` ```artifact `-fenced `create_task` on an RFI-only turn is refused.
* A **foreign project's** image source is refused by the resolver, fence or no fence.
* Nothing in the fence path touches `checkWriteAuthority`, `resolveRegisterTarget`, the lifecycle
  gate, the blocker on an unreadable project, `wasApplied()` or `claimCheck`.

## 8. Raw-JSON leakage result

The captured ` ```artifact ` replies are hidden from the stream at every chunk boundary, and
`extractPrefixBeforeFirstAction` / `stripToolCallBlock` return only the prose (`''` for a bare JSON
reply). The live acceptance's answers are confirmations ("Created … as a draft, revision 1 …") plus
the app-generated verified-confirmation line — no raw JSON in any of the four runs.

## 9. Telegram / routedChat consistency

`carriesToolCall` now asks precisely what the OTHER parser will dispatch: a tool NAME
(`"name"`/`"tool"` key) **and** one of the two shapes Rust reads (a recognised fence, or a bare
single-line object). This is stricter than 3.79.3 in the safe direction — a recognised fence whose
body names no tool (a whole document, prose) no longer silences the correction, because Rust would
dispatch nothing from it.

**Recorded, not changed:** the routed path's `validate_action_block` keep-list is still the legacy 21
tools, so a `create_artifact` action on Telegram is recognised and stripped from the reply but not
dispatched. That is a pre-existing coverage gap on that surface (identical for `update_rfi` today),
not a fence defect; widening it would be expanding external-send authority, which this patch is
forbidden to do.

## 10. Compatibility-probe consistency

`parseActionBlocks` reads the same family and the same masked text as production, so a provider
dispatching inside ` ```artifact ` is measured as dispatching (`[]` on 3.79.3 for the same input — the
test fails against HEAD).

## 11. Non-vacuity proof

* **The new regression fails against 3.79.3: 20 of 24 tests.** With the eight source files restored
  from `373dabc` (backed up, hashes verified on restore) the failures include
  `expected [] to have a length of 1 but got +0` (the `artifact`-fenced action parses to nothing, three
  times), `expected 'Geri það.\n```artifact\n{"tool":"crea…' to be 'Geri það.'` (the raw JSON *was* the
  answer), `run 1 — the type written as the KEY: expected false to be true` (the live document needed
  the bounded repair) and `typescript: expected [ { …(3) } ] to deeply equal []`.
* **And it failed live**, three times, on the shipped binary (§1) — the strongest form: 0 artefacts
  created, the raw JSON shown, the claim check correcting it.
* The regression never bypasses the parser: it drives `agentController.parseToolCalls`, the real
  envelope and the real `toolExecutor.execute`.

## 12. Icelandic live Gemini results — 3/3

`node .e2e-tauri/atlas-acceptance-survey-3792.mjs` (`GNN_ACCEPT_RUNS=3`,
`GNN_ACCEPT_REQUEST_FILE=<the request>`), against the 3.79.4 release binary, isolated run per attempt
(WAL-complete copy of the production database, outbound neutralised, conversations cleared):

| run | fence | classification | type | blocks | visuals | checks |
|---|---|---|---|---|---|---|
| 1 | `action` | `known_variant_normalized` | `freeform_professional` | 9 | both | all PASS, 8.3 s |
| 2 | `action` | `canonical_success` | `freeform_professional` | 10 | both | all PASS, 7.9 s |
| 3 | `action` | `known_variant_normalized` | `freeform_professional` | 10 | both | all PASS, 8.1 s |

Per run, asserted from authoritative state: exactly one new artefact in the KB's own project; `draft`;
Icelandic title/headings/body plus a real inventory table (every row one cell per column); **both**
canonical source ids embedded and app-stamped (`sourceType`, `contentSha256`, format) with the
resolver serving verified pixels for each; the revision's provenance names both sources; **zero**
Tasks/RFIs/Risks/Decisions; **zero** publication records; no placeholder id in the answer; no
content-changing repair; and the document survives a real process restart.

**The fence name captured per run: `action` in all three.** With the create instruction restored (the
routing defect, §13), the provider stopped reaching for a fence name of its own; the `artifact` alias
remains the transport guarantee for the runs where it does, and is proven by the captured-shape
regression rather than by luck.

*Honest note:* an earlier 3.79.4 attempt (same request, before the four readers of §5) failed runs 2
and 3 — `repair_content_changed` and `repair_parse_failed` — with the app refusing rather than
corrupting. Those two provider shapes are now read directly and are pinned in the fixture; both runs
are green in the table above.

## 13. English live regression — 1/1

Same harness, the English DB request, no override: one artefact, `draft`,
`freeform_professional`, 15 blocks, both photographs stamped, zero register writes, zero
publications, restart green, fence `action`, `known_variant_normalized`.

## 14. Canonical register write count

**Zero.** Every live run (three Icelandic, one English, plus the three 3.79.3 reproductions) asserts
`0` created or changed rows across the registers, and the unit regression asserts the executor issues
no register command on either captured shape.

## 15. Publication write count

**Zero.** No `artifact_publish_commit`, no publication record, in any run.

## 16. Restart result

The acceptance harness restarts the application process on the same database after each run: the
document reopens with its blocks and both visual evidences (`known_variant_normalized` runs included).
The native `artifact-journey.mjs` re-ran on this binary: **93 assertions across a real restart**.

## 17. Full gate results

| gate | result |
|---|---|
| `npx tsc --noEmit` | 0 errors |
| unit/integration (`npm run test`) | **4,006 passed** / 8 skipped (236 files) |
| Rust (`cargo test -- --skip export_bindings --test-threads=1`) | **251 passed**, 0 failed, 7 ignored |
| `npm run lint` | 0 errors (2,901 standing `no-explicit-any` warnings) |
| `npm run lint:ps1` | 18 scripts clean |
| DeepSweep (`scripts/deepsweep-scan.mjs`, ledger `docs/deepsweep-ledger-2026-09-29.csv`) | 0 requiring review (434 rows: 187 DUPLICATE, 111 SCANNER-FALSE-POSITIVE, 90 INTENTIONAL, 26 TEST-ONLY, 14 DOCUMENTATION-ONLY, 6 DEV-TOOLING) |
| fence/parser regressions | `artifactFence3794.test.ts` 24/24 (20 fail against 3.79.3); `actionFence.test.ts`, `actionBlockRepair369.test.ts`, `claimCheck.test.ts`, `atlasCapabilityProbes.test.ts` green |
| authority matrix | `writeAuthority369.test.ts` + the 3794 authority block green |
| Artifact normalization / content-preservation | `artifactNormalize*`, `visualEvidence*`, `actionBlockRepair369` green; `noSelfRecursiveHelpers` green after the unwrap was written as a loop |
| Artifact journey (native) | **93 assertions** across a real restart |
| lifecycle / restart / persistence | `smoke.mjs` green (lifecycle freeze→reactivate→close→reopen, injected-state fail-closed) |
| native smoke | passed |
| Atlas E2E | `artifact-journey.mjs` + `smoke.mjs` on the built 3.79.4 binary |
| real Gemini Direct Icelandic | **3/3** |
| real Gemini Direct English | **1/1** |
| build route | `build.ps1` (release, `x86_64-pc-windows-gnu`) → `Gunnars Notebook_3.79.4_x64-setup.exe` |

## 18. Exact commits

* `879c87b` — `fix(atlas): the real Icelandic survey request created nothing — the `artifact` fence plus five live defects behind it (3.79.4)`.
  The single implementation commit: the fence recogniser, its five consumers, the four live reader
  gaps, the routing and prohibition fixes, the acceptance-harness override/capture, the fixture and
  regression, the version bump, the DeepSweep ledger and this report (19 files, +2,502/−109).
* the follow-up docs commit that records this hash (the repository's own convention — see the
  3.79.2 review's “record the review commit hash” commit `373dabc`).

## 19. Final HEAD

`3.79.4` on `feature/atlas-pm-workflows`; the pre-change reviewed baseline was `373dabc`
(short `373dabc`), and the implementation commit is `879c87b`. The follow-up docs commit that records
that hash becomes the final HEAD.
