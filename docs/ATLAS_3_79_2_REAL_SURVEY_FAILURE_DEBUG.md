# ATLAS 3.79.2 — REAL-PROJECT ARTIFACT CREATION FAILURE: ADVERSARIAL DEBUG + FIX

**Version:** 3.79.2 (defect fix on the frozen/release-verified 3.79.1 baseline, `48718c9`)
**Provider under test:** Gemini Direct / Gemini API, `gemini-3.1-flash-lite`
**Method:** inspect → reproduce (built app, real database copy, real provider, raw output
captured on the wire) → trace production path → root causes → bounded fixes →
non-vacuous regressions (proved to fail against 3.79.1) → real Gemini acceptance →
native built-app harnesses → gates → commit.

---

## 1. Exact reproduction

The failing request exists in the production database, in the Notebook conversation
`doc_analysis_1790670640342` (2026-09-29). It is 6,199 characters long, asks for ONE new
draft Work Product — an "Existing Conditions & Prework Survey" built from the two selected
wall photographs — and ends with two explicit prohibitions:

> "Do not create Tasks, RFIs, Risks, Decisions or any other canonical project-register
> entries yet. Do not publish the Work Product yet. Create one new draft Work Product only."

Three production runs on the installed 3.79.1 produced three different failures:

| run (conversation) | user-visible answer |
|---|---|
| 08:19 `doc_analysis_1790669971136` | "I couldn't safely apply that document change: **converting the structure would have altered the text**, so I left the document alone. Nothing was changed. **No artifact matches "[id of the created artifact]"**." |
| 08:21 `doc_analysis_1790670071636` | "**"survey" is not an artifact type.** Valid values: … Nothing was changed. **No artifact matches "[THE_ID_OF_THE_NEW_ARTIFACT]"**." |
| 08:30 `doc_analysis_1790670640342` | "I couldn't safely apply that document change because **its structure did not match the document format**. Nothing was changed. **No artifact matches "[INSERT_ID_FROM_PREVIOUS_STEP]"**." |

The source-side reproduction (`.e2e-tauri/atlas-repro-visual-survey.mjs`) drove the built
3.79.1 binary against a WAL-complete copy of the real database (outbound credentials
neutralised, conversations cleared) with the two wall images selected, and captured every
Gemini request/response on the wire. It reproduced a fourth variant of the same failure:

> "The artifact needs a title. Nothing was changed." + "Which artifact do you mean? This
> project has 5: …"

Raw provider output was captured before any normalization — see §2 and §3. That output,
not the final error text, is the evidence this fix is built on.

## 2. Raw Gemini tool output (captured on the wire)

From the forensic run (verbatim; only the project UUID replaced with the test project id in
the committed fixture). Gemini wrote **two action blocks** in one reply:

```action
{"tool":"create_artifact","projectId":"…","title":"Existing Conditions & Prework Survey: Wall Removal (Ölgerðin)","artifactType":"document","blocks":[…16 blocks…]}
```

```action
{"tool":"publish_artifact","id":"sec_01","targetName":"Existing Conditions & Prework Survey: Wall Removal (Ölgerðin)","projectId":"…"}
```

and inside the create block:

- **no `args` wrapper** — the arguments are FLAT at the top level;
- `artifactType: "document"` (production runs: `"survey"`);
- the inventory table uses `"headers": […]` with `"rows": [[…], …]`;
- `visual_evidence` blocks whose `sourceId` is the source **file name**
  ("Léttur veggur (austur) sem á að rífa.png"), not the canonical id;
- headings without `level`;
- a dependent create → publish sequence the user had explicitly forbidden.

The capture also proves the turn's instruction said **"THIS REQUEST PUBLISHES A WORK
PRODUCT"** and the system prompt's capability line said **"CAPABILITY: publish artifact —
the user asked for a published, formal document"** — for a request that says the opposite.
The application, not the model, opened the door.

## 3. Exact structural refusal causes

Against 3.79.1's own readers and validator, the captured create block fails as follows:

1. **Flat arguments dropped.** `parseToolCalls` → `parseMarkdownBlockTools` read
   `parsed.args || {}` only. With no `args` wrapper the call executed with `{}`:
   `title` undefined → "The artifact needs a title. Nothing was changed." Every argument
   the model wrote was lost at the door. (Executor-level, deterministic.)
2. **`artifactType` refused.** The action-block channel carries **no JSON-schema enum**
   (the app sends `tools: []` on cloud streams by design), and no layer states the type to
   the model, so freehand values are inevitable. `"document"`/`"survey"` → `"… is not an
   artifact type … Nothing was changed."`
3. **Table refused.** The reader knew `columns` only; `headers` was dropped, so
   `validateBlocks` refused the whole document ("has no columns") — a `schema_validation_error`.
4. **Repair could not save it.** The one bounded repair is handed the readers' best reading
   (which already lost the headers), so the model could not restore them; when it
   rewrote/reworded anything the content fingerprint (sequence-based since 3.70.1) refused
   (`repair_content_changed`), and if its reply was unparseable the turn ended with the
   fallback sentence ("its structure did not match the document format"). The live
   `repair_content_changed` and default-branch messages in §1 are exactly these two paths.
5. **The dependent publish executed.** After the create was refused, the second action
   still ran: the model had no canonical id (the document never came into existence), wrote
   a placeholder, and `resolveArtifactForTarget` echoed it into a second, misleading error.
6. **The envelope authorised the publication** because the request's own prohibition —
   "Do not publish the Work Product yet." — matched the weak publish verb.

## 4. Origin of each placeholder string

`[id of the created artifact]`, `[THE_ID_OF_THE_NEW_ARTIFACT]` and
`[INSERT_ID_FROM_PREVIOUS_STEP]` appear **nowhere in the repository** (grep across
`src`, `src-tauri`, `scripts`, `.e2e-tauri`, `docs`): every one is **model-authored**, in the
second action block, for a document the previous action failed to create. They are not
prompts, fixtures or tool descriptions. The app's only involvement was to treat them as
titles ("No artifact matches "…"") and to print them back.

## 5. Dependent-tool execution path (3.79.1, live)

`agentController` decoded both action blocks, then executed them in order with no
dependency awareness. `create_artifact` returned a refusal (`notApplied`),
and `publish_artifact` / `edit_artifact` executed anyway; resolution failed (`not-found`),
and the composed answer concatenated both messages. There was no rule anywhere that a
downstream operation must not outlive the mutation it depends on — and no mechanism that
could hand the model the real id instead of asking it to invent one.

## 6. Root causes (classified)

| # | root cause | class | evidence |
|---|---|---|---|
| RC-1 | a negated publish verb ("Do not publish…") counted as a publish REQUEST: router → `publish_artifact`, instruction "THIS REQUEST PUBLISHES", envelope authorised publish | authority widening by negative language | capability log line + captured system prompt (§2) |
| RC-2 | flat action-block arguments dropped (`args || {}`) | orchestration/parse | live capture + "needs a title" |
| RC-3 | `artifactType` freehand: text channel has no enum and no layer states the app-decided type | producer contract | "survey"/"document" refusals |
| RC-4 | table `headers` unread → whole-document refusal; repair cannot restore what the reader dropped | normalization reader | "has no columns" + repair outcomes (§3.4) |
| RC-5 | dependent artifact action executed after a failed create; placeholder refs resolved as titles | orchestration/lifecycle | three production final messages |
| RC-6 | repair prompt's schema predated the 3.79.0 `visual_evidence` block | stale repair vocabulary | `CANONICAL_DRAFT_SCHEMA` had no visual_evidence |
| RC-7 | the compatibility probe's document cases are small and hand-shaped (no visual evidence, single tiny table), so "Document creation VERIFIED" cannot see a production-sized, image-bearing structure | probe representativeness | probes.ts PROBE_DOCUMENT; §11 |

## 7. Fixes (bounded, evidence-backed)

1. **`agentController.toolArgsOf`** — one helper reads `args` when present (object, or a
   JSON string) and otherwise treats the top-level keys as the arguments. The canonical
   nested contract is unchanged; the flat form is read as what it demonstrably is.
   (`parseJsonArrayTools`, `parseJsonObjectTools`, `parseMarkdownBlockTools` all use it.)
2. **`capability.ts`** — the publish family joins `PROHIBITED_WRITE_PATTERNS`
   (en+is, both word orders), and `isPublishRequest` tests its patterns against
   `positivePublishText` — the message's clauses that do NOT negate their own write verb.
   One function, so the router's target and the envelope's `documentOps` agree. A positive
   publish elsewhere in the message still publishes.
3. **`blocks.ts::resolveArtifactType`** — a bounded alias table maps the natural words a
   model writes (`survey`, `inspection report`, `existing conditions report`, `defect
   report`, `site report`, `document`, `memo`, `úttekt`, …) to `freeform_professional`,
   the canonical "none of the others fit" type. Canonical names resolve to themselves;
   a structured type is never guessed from a synonym; an unknown value is still refused.
   **No new database type.** The resolved value is logged.
4. **The type travels to the model.** `renderCapabilityForPrompt('create_artifact')` and
   `documentWriteInstruction` now state the decided `artifactType` (and the create
   instruction says the COMPLETE document goes in ONE call — no create-empty-then-edit).
5. **`modelInput.ts`** — `tableColumnsOf` reads `headers`/`header` as columns wherever
   `columns` is read (top level, nested `table` object, heading-with-body), and a block
   of shape `{level, text}` is read as a HEADING (section titles were being demoted to
   paragraphs — found by live acceptance run 3, §15). Deterministic representation,
   matching the 3.70 reader philosophy; the strict validator is untouched.
6. **`repair.ts`** — `CANONICAL_DRAFT_SCHEMA` gains the `visual_evidence` line, and says
   outright that `sourceId` is kept exactly and that path/url/bytes are never authored.
7. **`atlasRuntime/artifactTurnChain.ts`** (new, pure) + wiring in BOTH dispatch loops of
   `agentController`:
   - a `create_artifact` outcome (applied + canonical read-back id) is recorded;
   - a later artifact-targeted call (`edit_artifact`, `publish_artifact`, `read_artifact`,
     `extract_artifact_actions`, `create_artifact_tasks`) that names no document, names a
     PLACEHOLDER, or names exactly the created title:
     * **binds** to the canonical id when the create applied — the model never invents or
       copies an id;
     * is **suppressed** (logged, no message) when the create did not apply;
   - a call naming another existing document passes untouched.
8. **`toolExecutor.resolveArtifactForTool`** — a placeholder-shaped reference that resolves
   to nothing is refused with one honest sentence ("…is a placeholder, not the id or the
   title of a document… Nothing was changed.") instead of the candidate dump. Defence in
   depth for any surface that is not the chat loop.

Version: `3.79.2` (package.json, Cargo.toml, tauri.conf.json).

## 8. Guard-preservation proof (nothing weakened)

No guard was relaxed; the strict validator, the fingerprint, the stamping gate and the
lifecycle/authority rules are unchanged and their suites pass unmodified:

- **malformed Artifact refusal** — `artifactRepair.test.ts` "a repair that is still invalid
  is refused", "a repair that answers prose is refused" (unchanged, green).
- **content-changing repair refusal** — same file, `repair_content_changed` case
  (unchanged, green).
- **sourceId swap refusal / contentSha256 drift** — `visualSurveyReviewFixes.test.ts`,
  `visualEvidenceTooling.test.ts`, `visualEvidenceBlocks.test.ts` (unchanged, green).
- **cross-project source rejection** — `visualEvidenceTooling` + Rust
  `knowledgebase::tests` (unchanged, green).
- **lifecycle gate** — `artifactToolScope369.test.ts`, `projectLifecycle*` (unchanged).
- **wasApplied()** — `confirmationHonesty`, `toolOutcome` wiring (unchanged).
- **claimCheck** — `claimCheck`, `universalClaimCheck` (unchanged).
- Additionally the new tests pin that an UNKNOWN artifactType is still refused *with the
  vocabulary and changes nothing*, and that a repair that changes content is still refused.

## 9. ArtifactType mapping (the contract, after the fix)

- Canonical names (`execution_plan`, `weekly_report`, …) resolve to themselves, case and
  spacing normalised ("weekly report" → `weekly_report`).
- The freeform family — `survey`, `site survey`, `existing conditions survey`,
  `existing conditions report`, `inspection`, `inspection_report`, `site_report`,
  `defect_report`, `conditions_report`, `assessment`, `document`, `memo`, `úttekt`,
  `ástandsskoðun`, … — resolves to `freeform_professional` (a bounded alias table; token
  scan for compounds).
- Anything else (`unicorn`, `plan`, `risk workshop`) is **refused**, as before.
- The user never sees the term `freeform_professional` as a requirement: the app decides
  the type (routing), **tells the model** (instruction + capability line), and repairs the
  vocabulary if the model writes its own word anyway.

## 10. visual_evidence schema findings

- The write-time contract is correct (model authors `sourceId`/`caption`/`viewLabel`;
  the app stamps `contentSha256`/format/dimensions through the Rust resolver), and a NAME
  written where an id belongs resolves only against the sources this turn was shown —
  the captured file-name sourceId resolved to the canonical ids correctly once the flat
  arguments survived parsing.
- The **repair** prompt, however, still described the pre-3.79 block vocabulary. Fixed
  (§7.6); a new test proves a preserved visual block round-trips through a real repair
  with its source id intact and the app's stamp applied.
- The stamping gate was never the failure: the create never reached it in production
  because the document failed validation (RC-4) or its arguments were empty (RC-2).

## 11. Table / complexity findings

The captured inventory table (7 columns × 4+ rows, long Icelandic/English cells,
"UNKNOWN — VERIFY ON SITE" dispositions) is **not** too complex for Flash-Lite in shape —
what failed was the **field rename** (`headers` vs `columns`) and the flat-arguments drop.
After the fixes, the identical captured bytes normalize with **zero** repair calls
(unit: `realSurvey3792.test.ts`; live: acceptance §15). No table-size limit was changed and
no layout was hard-coded. If a future model writes a genuinely unreadable structure, the
documented outcome stands: one bounded repair, then an honest refusal.

## 12. Compatibility-test findings

The built-in probe passed "Document creation VERIFIED" while the real workflow failed
because its document cases are small and hand-shaped: `PROBE_DOCUMENT` is a few blocks with
a tiny table, **no visual evidence**, and a passing run never exercises a 6K-character
request with images. The probe is left as the bounded check it is (making it production-
sized would make Settings slow and flaky); the real workflow now has its own permanent
regression: the captured request + captured provider output are committed as a fixture and
driven through the real parser/executor (`realSurvey3792.test.ts`), and the live
acceptance harness (`.e2e-tauri/atlas-acceptance-survey-3792.mjs`) runs the production
request against the built binary.

## 13. OpenRouter classification (secondary)

The user saw "Tool use: The provider request failed." three times on the OpenRouter path.
This is the app's classified `capabilityReason_provider_error` message
(`cloudErrors.ts` → i18n `settings.json`), i.e. the provider request itself failed; the
compatibility probe's tool_use dimension on OpenRouter runs a native-schema call whose
failure is reported with that generic reason. No adapter defect was proven from the
evidence available in this pass, no provider architecture was changed, and Gemini Direct
remains the acceptance provider (as instructed). Recorded as an honest limitation.

---

## 14. Regression non-vacuity (proved against 3.79.1)

The new/updated suites were run against the STASHED 3.79.1 production code with only
the new test files present: **20 assertions failed**, each one pinning a defect fixed
here. With the fixes restored, all pass.

| file | assertion failing against 3.79.1 |
|---|---|
| `realSurvey3792.test.ts` | "Do not publish …" does not make it a publication request; the envelope refuses the publish; the capability line states the type; "Don't publish it yet — create the report instead." creates; the FLAT action block keeps its arguments; normalization accepts the provider's own shape; the three `resolveArtifactType` cases |
| `artifactTurnChain3792.test.ts` | BOTH dispatch loops consult the gate; `edit_artifact` with a placeholder gets the placeholder sentence (the old code produced the candidate dump); the two production replays and the bind case |
| `capabilityRouter.test.ts` | "Do not publish the Work Product yet." does not publish; "Ekki birta skjalið."; "Don't publish it yet…"; "Birtu það ekki." |
| `artifactNormalize.test.ts` | reads headers as columns; nested `{"table":{"headers"…}}`; `{"level":1,"text":…}` heading (added after live acceptance run 3) |
| `artifactRepair.test.ts` | the repair schema knows `visual_evidence` |

The 3.79.1 failures were produced by `git stash push` of the seven production files,
running the suites, and restoring — recorded here rather than asserted in CI, because
the guard is the assertion itself, not a history check.

## 15. Three-run real Gemini acceptance (mandatory gate)

Provider: **Gemini Direct**, model **`gemini-3.1-flash-lite`** (the user's own
configuration, decrypted by the app). Harness:
`.e2e-tauri/atlas-acceptance-survey-3792.mjs`, one WAL-complete copy of the real
database per run (outbound credentials neutralised, conversations cleared), the two
real wall photographs selected, the **exact production request** replayed.

**First batch (after fixes 1–6):** all three runs created the artifact — and exposed
one more real reader gap: run 3's section titles arrived as `{"level":1,"text":…}` and
the reader demoted them to paragraphs (0 headings stored). Fixed (§3.4 note →
`levelHeading` reader) with its own unit case.

**Second batch — after the heading fix:**

| check | run 1 | run 2 | run 3 |
|---|---|---|---|
| exactly ONE new draft artifact | ✓ (13 blocks) | ✓ (15) | ✓ (13) |
| canonical artifactType | freeform_professional | freeform_professional | freeform_professional |
| several sections | 6 headings | 7 headings | 6 headings |
| multi-column inventory table | 6 × 3, rows match columns | 6 × 4 | 6 × 4 |
| both photographs embedded | 2 | 2 | 2 |
| canonical source ids | both, exact | both, exact | both, exact |
| app-stamped (sha256/format) | ✓ | ✓ | ✓ |
| resolver serves verified pixels | ✓ ✓ | ✓ ✓ | ✓ ✓ |
| provenance names both sources | ✓ | ✓ | ✓ |
| zero register writes | ✓ | ✓ | ✓ |
| zero publication writes | ✓ | ✓ | ✓ |
| no placeholder / "No artifact matches" | ✓ | ✓ | ✓ |
| no content-changing repair | ✓ (known_variant_normalized) | ✓ | ✓ |
| survives process restart | ✓ | ✓ | ✓ |

Observed turn time: 7–8 s per run (3.79.1's real-workflow turns took 27–131 s). The
captured requests confirm the fixed turn: capability line "create artifact — the request
is for a durable work product (freeform_professional)", the instruction carries
`Use artifactType "freeform_professional"` and "do not create it empty or partial and
edit it afterwards, and do not follow it with a publish", and the Notebook source list
is present. The captured model output shows `artifactType: "freeform_professional"`,
both canonical source ids in the visual blocks and `columns` on the table — on all
three runs, with no repair call.

### Content quality (did the fix merely force valid JSON?)

No — inspected from the STORED documents, not the model's reply. All three surveys:

- separate observation from inference ("Metal platform support bracket" as an
  observation; "No items have been confirmed as identical physical services crossing the
  wall based on current visual evidence" as an explicit non-conclusion);
- refuse to guess service identity and say so in the document ("Unidentified pipe run
  (horizontal)", "Conduit run (vertical)" with a verification column reading
  "Trace source/destination");
- carry the requested disposition vocabulary (**UNKNOWN — VERIFY ON SITE** in run 1's
  table, "Verify" dispositions in runs 2–3) and a "Required Site Verification" /
  "blockers" section of the prework the contractor must do first;
- end with an honest readiness verdict ("The site is NOT ready for demolition. The
  current visual evidence is insufficient…", "Readiness is LOW…"), never a release;
- cite the source photograph per row and embed both photographs as app-stamped visual
  evidence with captions;
- contain no fabricated identifiers: every item id is the model's own local inventory
  id (E-01/W-01), never a project-row id it could not have known.

No wall-specific content is encoded in any production prompt — the wording comes from
the user's own request (which is why the fixture is the captured request, not a tuned
template).

## 16. Canonical register write count

**Zero.** Each run compares `rfi_list`, `task_list`, `risk_list`, `submittal_list`,
`co_list` and `deliverable_list` for the project immediately before the turn and after
it: identical counts (and the harness's own before/after register fingerprint). The
explicit prohibition ("Do not create Tasks, RFIs, Risks, Decisions or any other
canonical project-register entries yet") narrowed authority, as intended.

## 17. Publication write count

**Zero.** Every project artifact's `(id, lastPublicationLabel, publications.length)`
fingerprint is identical before and after each run; the new artifact itself reports no
publications and an empty label. The refused model attempt (where it still appears —
the first batch) is refused *as a publication* by the write envelope; the second batch
shows the model adapting to the corrected instruction and not attempting one.

## 18/19. Commits and final HEAD

- **Fix commit:** `60a4171` — `fix(atlas): the real visual-survey create failed six ways
  — prohibition routed to publish, flat arguments dropped, artifactType freehand, headers
  unread, dependent calls executed on a phantom id (3.79.2)` (22 files, +3,017/−27;
  auto-pushed to `origin/feature/atlas-pm-workflows`).
- **This report** travels in that commit; the hash-recording docs commits follow it
  (matching the 3.79.0/3.79.1 convention), and the last of them is the final HEAD of
  the chain.
- **Hash record:** `a66af85` — `docs(atlas): record the 3.79.2 fix commit hash`;
  `6b05490` — `docs(atlas): add the final 3.79.2 hashes`.
- **Final HEAD of the 3.79.2 chain:** the commit carrying THIS paragraph
  (`docs(atlas): record the current 3.79.2 chain tip`) — chain:
  `60a4171` fix → `a66af85` → `6b05490` → `cbf80d9` → this commit. All auto-pushed to
  `origin/feature/atlas-pm-workflows`.

---

## Gate summary (3.79.2)

| gate | result |
|---|---|
| `npx tsc --noEmit` | 0 errors |
| unit suite (`npm run test`) | **3,966 passed / 8 skipped (235 files)** — +39 over 3.79.1's 3,927 |
| Rust (`cargo test -- --skip export_bindings --test-threads=1`) | 247 passed, 0 failed, 7 ignored |
| `npm run lint` | 0 errors (2,876 standing `no-explicit-any` warnings) |
| `npm run lint:ps1` | 18 scripts clean |
| DeepSweep rescan | 1,569 canonical findings, all classified, **0 requiring review** (`docs/deepsweep-ledger-2026-09-29-3792.csv`) |
| Artifact normalization + semantic preservation | `artifactNormalize`, `artifactRepair`, `artifactContentPreservation`, `visualSurveyReviewFixes` — green |
| Native artifact journey | **93 assertions** across a real process restart |
| Native visual-survey defect journey | 20 assertions, 0 failures |
| Native smoke | passed (incl. source integrity, lifecycle, isolation, search contracts) |
| Atlas E2E | 28 scenarios / 254 assertions |
| Native lifecycle | freeze/reactivate/close/reopen across a restart, Atlas refused while Frozen/Closed |
| Restart / persistence | acceptance run 9-restart on all three runs + journey restart |
| Real Gemini Direct acceptance | **3/3 isolated runs passed** (§15) |
| Built via | `build.ps1` → `gunnars-notebook.exe` + `Gunnars Notebook_3.79.2_x64-setup.exe` |
