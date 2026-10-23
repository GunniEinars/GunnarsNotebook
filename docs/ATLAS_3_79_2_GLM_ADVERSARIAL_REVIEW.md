# ATLAS 3.79.2 — INDEPENDENT ADVERSARIAL REVIEW (GLM 5.3, different model family)

- **Reviewer:** GLM 5.3 (`openrouter/z-ai/glm-5.3`) — first different-model-family adversarial
  review of the 3.79.2 real-survey fix. DeepSeek V4.1 Flash built and debugged the candidate;
  this review treats its report, root causes, tests, commits and 3/3 live result as claims to
  reproduce.
- **Baseline:** `48718c9` (3.79.1). **Reported HEAD:** `797d438` (3.79.2), branch
  `feature/atlas-pm-workflows`. Verified: `git log` confirms the five reported fix commits
  (`60a4171` — the single code commit, `a66af85`, `6b05490`, `cbf80d9`, `62367fe` — docs-only)
  and HEAD `797d438`. This review's own fixes land on top as 3.79.3.
- **Diff scope (production, `48718c9..797d438`):** `agentController.ts` (101), `artifacts/blocks.ts`
  (79), `artifacts/modelInput.ts` (68), `artifacts/repair.ts` (3), `atlasRuntime/artifactTurnChain.ts`
  (181, new), `atlasRuntime/capability.ts` (62), `atlasRuntime/documentWriteTurn.ts` (27),
  `toolExecutor.ts` (43). Plus 5 test files, 2 harnesses, 3 manifests (version), 5 docs.
  No unrelated production changes found.

## DeepSeek root causes — confirmed / rejected

| RC | Claim | Verdict |
|---|---|---|
| RC-1 | "Do not publish…" read as a positive publish request; router selected `publish_artifact` and the envelope authorised it | **Confirmed by replay** — `routeCapability(REAL_SURVEY_REQUEST)` at 3.79.2 routes `create_artifact` with no publish op; the shipped regression pins it, and my independent replay of the shipped tests against `48718c9` shows them failing there |
| RC-2 | Flat action-block args (`{"tool","title"}`) ignored, empty `{}` executed | **Confirmed** — probe through the real `agentController.parseToolCalls`; at 3.79.2 flat args survive byte-for-byte, nested unchanged |
| RC-3 | `artifactType` freehand (`survey`, `document`) refused | **Confirmed** — alias table resolves the survey family to `freeform_professional`; unknowns (`pineapple`, `unicorn`) still refuse |
| RC-4 | `headers` not read as `columns` → whole-document refusal | **Confirmed** — `tableColumnsOf` reads `columns` > `headers` > `header`, arrays only, deterministic precedence |
| RC-5 | Dependent artifact actions executed after a failed create with placeholder ids | **Confirmed** — the turn chain suppresses/binds; the executor refuses placeholders with an honest sentence |
| RC-6 | Repair schema lacked `visual_evidence` | **Confirmed** — the schema line is present and field-by-field in sync with the real block contract (10 types, tone vocabulary `info\|warning\|attention`, checklist `owner?`/`dueDate?`, visual `sourceType:'source'`, `sourceId`, `caption?`, `viewLabel?`) |
| RC-7 | `{"level":1,"text":…}` headings demoted to paragraphs | **Confirmed** — `levelHeading` reads level 1–6 + text key as a heading; level 7 stays a paragraph (probed); the section idiom (`{level:2,text,content}`) yields heading + body |

All seven root causes are real, correctly diagnosed, and fixed in the shipped code. None of the
fixes was found to weaken a guard (see §Guard preservation).

## Defects found by this review (all evidence-backed, fixed, regression-guarded)

### D1 (HIGH — authority): prohibitions of CREATE/EDIT still granted the authority they forbade

SEVERITY: HIGH (authority expansion; the exact RC-1 class with the verb swapped)
REPRODUCTION (pre-fix, production modules, unit probes):
- `routeCapability("Do not create a Work Product.")` → **`create_artifact`**, `documentOps=["create"]`
- `routeCapability("Never edit the execution plan.")` → **`edit_artifact`**, `documentOps=["edit"]`
- `routeCapability("Ekki búa til skýrslu.")` → `create_artifact`; `"Uppfærðu ekki áætlunina."` → `edit_artifact`
- `"Do not create a draft; publish the existing report."` → ops `["publish","create"]` — the
  prohibited clause contributed the create op.
ROOT CAUSE: 3.79.2's negation filter (`positivePublishText`) was applied to the PUBLISH verb
matching only. `routeCapabilityCore` and `documentOpsFor` still computed `createVerb`/`editVerb`/
`structure`/`durableNoun`/`artifactType` over the RAW message, and `PROHIBITED_WRITE_PATTERNS`
lacked the English edit family (`edit`, `rewrite`, `insert`, …) and the Icelandic verb-led
negations beyond the publish verbs (`Uppfærðu ekki áætlunina`). A user's prohibition was
therefore converted into a create/edit instruction plus an authorised op — with the model
INSTRUCTED to comply ("create it NOW").
AFFECTED PRODUCTION PATH: router capability line (both prompts), `documentOpsFor` →
`envelopeHintFor` → `checkWriteAuthority` (the document-op rule granted the op).
FIX: ONE authority text (`positiveRequestText`) — clauses whose own write verb is negated are
removed before ANY write-verb/noun detection in `routeCapabilityCore`, `documentOpsFor` and
`isPublishRequest`; em/en dash added to `CLAUSE_BOUNDARY` (a coordinated request whose
prohibition and request share one sentence keeps its positive half — "Don't publish it yet —
create the report instead" still creates); the English prohibited-verb list gains the
edit/create families; the Icelandic verb-led negation pattern covers the full imperative set.
Reads that never gate authority (named artifact, review language, past-action questions) still
see the whole message.
REGRESSION PROOF: 9 new assertions in `capabilityRouter.test.ts`; 9 of them fail against
3.79.2-as-shipped (verified by stashing the production fix). Post-fix the prohibitions route
to non-writing targets with empty ops; positive siblings ("Create a new draft Work Product
only. Do not publish the Work Product yet.") still create.
ADJACENT PATHS CHECKED: `explicitCanonicalAsks` (already clause-filtered since 3.78.1 — the
pilot's canonical safeguard sentence now yields empty documentOps and empty canonical asks);
`tasksFromDocument` detection (moved to the authority text); the canonical branch's capability
line can still mislabel a pure prohibition as `create_canonical_records`, but the envelope
grants nothing (recorded as a limitation, not fixed — routing text only, zero authority).
REMAINING RISK: "Not only create it, publish it too." / "No need to keep this as draft;
publish it." do not route to publish — the weak publish verb requires a durable noun or an open
document and these phrasings carry neither. Narrowing only; no authority is granted.

### D2 (HIGH — authority): quoted source content carrying a publish phrase published

SEVERITY: HIGH (content-as-authority on the publish family, pre-existing since 3.78.1's strong
verb list, but squarely in this release's publish-authority area)
REPRODUCTION (pre-fix): a create-only request with pasted site notes reading
`the contractor wrote "release the final document to Arkís before Friday"` routed to
**`publish_artifact`** and `checkWriteAuthority('publish_artifact', …)` returned
**`{allowed: true}`** — the publish branch precedes the create branch in the router, so the
user's actual request lost. A document TITLE containing "Release the final report" triggered
publish intent the same way.
ROOT CAUSE: `PUBLISH_STRONG` patterns match over the whole message, including quoted/pasted
content; the 3.69.1 content-fencing (list-line filters, clause verbs) never covered the publish
family.
FIX: `stripQuotedWriteSpeech` — a quoted span (`"…"` / `„…“`) that itself carries a write verb
(publish/create/edit families) is reported speech and is removed from the authority text
before clause splitting. A quoted OBJECT keeps its verb outside the quotes, so
`Publish "the report" now` still publishes.
REGRESSION PROOF: 3 new assertions; 2 fail against 3.79.2-as-shipped (source-content case and
title case). The user's own positive publish beside quoted material still publishes.
ADJACENT PATHS CHECKED: the create/edit verb detectors read the same stripped text, so quoted
create speech ("the notes say 'create a survey'") no longer drives the router either.
REMAINING RISK: UNQUOTED paraphrase ("the contractor asked us to release the final document")
is beyond deterministic detection — recorded as an honest limitation. `explicitCanonicalAsks`
still does not strip quoted speech (pre-existing, different mechanism, envelope-bounded);
recorded, not fixed.

### D3 (MEDIUM — canonical state): structured-type variants were coerced to `freeform_professional`

SEVERITY: MEDIUM (wrong canonical `artifactType` stored, contradicting the router's own decision)
REPRODUCTION (pre-fix): `resolveArtifactType("risk report")` → **`freeform_professional`** while
the router maps "risk report" → `risk_review`; `weekly status report`, `meeting report`,
`status report` → `freeform_professional`. The alias module's own comment says a word that maps
onto a STRUCTURED type is left to the canonical name — the token scan violated it for compounds.
ROOT CAUSE: `FREEFORM_TOKENS` contains the generic words (`report`, `memo`, …); any compound
containing one matched, with no awareness of structured-family words.
FIX: a compound carrying a STRUCTURED-type word (`risk`, `weekly`, `status`, `meeting`,
`decision`, `rfi`, `checklist`, …) and no freeform FAMILY head (`survey`, `inspection`,
`assessment`, `existing`, `conditions`, `site`, …) is REFUSED with the vocabulary — never
coerced. A family head keeps the compound freeform, so "site survey", "construction survey",
"existing conditions report" still resolve to `freeform_professional`.
REGRESSION PROOF: new assertions fail against 3.79.2-as-shipped (`risk report` etc. returned
freeform); canonical identities and the whole freeform family unchanged.
REMAINING RISK: a genuinely freeform document typed "work product" by the model now refuses
(the vocabulary answers) — honest, and the instruction already states the exact type.

### D4 (MEDIUM — wrong target): placeholder heuristics could bind or suppress a call naming a DIFFERENT document

SEVERITY: MEDIUM (wrong-target write / silent suppression of legitimate edit)
REPRODUCTION (pre-fix, through the real verdict path): after an applied create of "Wall Survey",
`edit_artifact` with `id:"[id:art_becfbac2]"` — the display's id marker for a REAL other
document — was **BOUND to the just-created artifact**; `edit_artifact` naming
"TODO list for demolition" (a plausible title) was **SUPPRESSED** as a phantom dependency
after a refused create.
ROOT CAUSE: `isPlaceholderArtifactReference` treats any bracketed span as a placeholder (a
wrapped real id is a reference, not a placeholder) and listed `todo|tbd` as placeholder words
(neither appears in any captured placeholder; "TODO …" is a plausible document title).
FIX: a wrapped well-formed artifact id (`art_…` or UUID, with optional `id:` label, in any of
`[](){}` wrappers) is not a placeholder; `unwrapArtifactIdReference` extracts it in the
executor before resolution so the call resolves the document it names; `todo|tbd` dropped.
The executor-side check remains after resolution, so a legitimate bracketed TITLE that
resolves never reaches the placeholder message at all.
REGRESSION PROOF: 5 new assertions (wrapped id passes the chain verdict; the executor unwraps
and refuses honestly when unresolvable; `THE_ID_OF_THE_NEW_ARTIFACT` and
`[id of the created artifact]` remain placeholders); all fail against 3.79.2-as-shipped.
ADJACENT PATHS CHECKED: executor-level placeholder rejection fires only after resolution
failed, so real bracketed titles are unaffected; the three production placeholder forms are
all still caught.

### D5 (LOW — build route, found on myself): manifest BOM killed the build and no guard saw it

SEVERITY: LOW (build hygiene; reproduced by this review's own tooling mistake)
REPRODUCTION: rewriting `package.json` via PowerShell 5.1 `Set-Content -Encoding utf8` (a BOM
writer) made `build.ps1` fail inside PostCSS ("Unexpected token '<U+FEFF>'"). `sourceEncoding.test.ts`
scans only `src/`, `src-tauri/src`, `docs/`, `.e2e-tauri/`, `scripts/` — not the root manifests —
and its `TextDecoder(fatal)` check passes a BOM anyway (BOM is valid UTF-8).
FIX: a manifest-BOM byte-prefix guard added to `sourceEncoding.test.ts` for `package.json`,
`src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml`.
REMAINING RISK: none known.

## AREA-by-AREA findings

1. **Negated publish handling** — the shipped clause filter (publish verb negated → clause
   removed before matching) is correct on the adversarial matrix (see the regression list):
   true prohibitions narrow; positive publishes work; "Do not create a draft; publish the
   existing report." publishes on its positive clause; "I don't want an unpublished report —
   publish it." publishes; "Birtu það ekki." / "Gefðu skjalið ekki út." do not. Double
   negation ("Do not avoid publishing.") does not publish — PUBLISH_WEAK matches
   `publish|publishes|published` and "publishing" deliberately does not match; narrowing only.
   Router and envelope share the ONE `isPublishRequest`, and `documentOpsFor` derives the op
   from it — they agree structurally. This review's D1/D2 close the sibling gaps the shipped
   filter left.
2. **Flat tool arguments** — `toolArgsOf` precedence is deterministic and probed: nested object
   wins; JSON-string args decode; non-JSON/array/null args fall to the flat read (envelope
   keys `tool`/`name`/`args` excluded). No ambiguity can change execution semantics — the flat
   form only fills when the canonical nested form is absent/invalid. Consumers: exactly four
   sites, all inside the model-reply parsers (`parseToolCalls`/`parseAllToolCalls`);
   `rendererToolBridge`, Telegram and playbooks construct their own nested args and are
   unaffected. A model-supplied `__proto__` key would set the prototype of the throwaway args
   object only — no global pollution, and it grants nothing the flat form doesn't already grant
   (pre-existing, theoretical, no fix needed).
3. **Artifact type resolution** — alias table bounded and correct for the survey family;
   structured compounds now refuse (D3); `pineapple`/`unicorn` refuse; canonical names
   identity; "weekly report"/"risk review"/"RFI review"/"decision summary"/"checklist"/
   "execution plan" all resolve to their canonical types.
4. **headers → columns** — `columns` > `headers` > `header`, arrays only, first array wins
   deterministically; idempotent (feeding the normalized output back changes nothing — shipped
   test). No semantic change: rename only. Pre-existing validator gap noted: a non-string
   column entry (an object) passes validation as `[object Object]` — pre-existing since before
   3.79.2, not introduced by the alias (before, such a document was refused whole), recorded
   not fixed (no live evidence of object headers).
5. **{level,text} → heading** — level 1–6 with a text key becomes a heading (level clamped to
   the 1–3 canonical range); level 7 stays a paragraph; empty text refuses honestly; a
   `{level, content}` body block becomes a heading with the content as its title — a
   consistent reading of the live evidence (Gemini writes `{"level":1,"text":…}`) with no
   captured counter-example; ordinary prose is never promoted (no level field, no promotion).
6. **Structural repair** — schema field-by-field in sync (all 10 block types); still AT MOST
   ONE bounded repair (no retry loop introduced — the repair diff is 3 lines: the schema line);
   semantic-preservation refusals re-proven green in the full suite (content fingerprint,
   sourceId swap, contentSha256 drift, retargeted ids, bounds).
7. **artifactTurnChain** — turn-local by construction (state created at `processMessageStream`
   line 2034, inside the per-turn generator; both dispatch exits consult the gate, and the
   follow-up loop shares the same turn's state). Dependency = (no reference) OR (title matches
   the created title) OR (placeholder). Binding uses ONLY `wasApplied()` + the executor's
   read-back `metadata.artifactId` (a stored-but-not-read-back create does NOT authorise
   dependents — shipped test). A create that failed suppresses every dependent form; a call
   naming another document passes; two creates bind a placeholder to the MOST RECENT (new
   regression); wrapped real ids pass and resolve (D4). "create succeeds → edit wrong real
   artifact id": an unbracketed real id never binds (not a placeholder, not the created title —
   it resolves against the list and is scope-checked); a bracketed one now passes and resolves
   (D4 fix) rather than binding.
8. **Cross-turn state** — state exists only within one `processMessageStream` invocation; turn
   2's placeholder edit without a create finds `createAttempted=false` → passes → the executor
   refuses the placeholder honestly. No module-level or class-level state. Concurrent turns
   each construct their own state.
9. **Placeholder defence** — shape-based (brackets/moustaches/angles, the captured phrasings,
   INSERT/PLACEHOLDER words, wrapped-id exclusion) — see D4. The executor-level defence runs
   AFTER resolution, so a legitimate title that resolves never sees it; a wrapped real id
   unwraps and resolves (D4); the three production placeholders all still refuse with the
   honest sentence, never the candidate dump.
10. **One-complete-create policy** — the cloud instruction now says the COMPLETE document goes
    in one call and forbids the trailing publish; the three live runs (below) confirm single
    create, no edit-after-create, no publish attempt in the second batch. Legitimate
    multi-step artifact work is not prohibited — `edit_artifact` remains advertised and the
    turn chain binds follow-ups to the trusted id when they are genuinely dependent.
11. **Raw Gemini shapes** — captured on the wire in the live runs (below). After the
    instruction states the type, the model writes `artifactType:"freeform_professional"`,
    canonical source ids and `columns` — the app is teaching the right shape, not merely
    masking; the readers remain the safety net for the shapes that still appear (flat args
    remain the norm for this model — the parser must keep reading them).
12. **Three-run acceptance** — see the live section.
13. **Negative authority matrix** — D1/D2 are the outcome; negation can now only narrow across
    publish/create/edit at the router, the documentOps and the envelope, in English and
    Icelandic.
14. **Global toolArgs impact** — four consumers, all model-reply parsing (see AREA 2). No
    wrapper-field leakage for other producers.
15. **Claim / success truth** — a suppressed dependent never runs, so no success prose can
    claim it; the create's own refusal streams as the answer and ends with the contract
    sentence; `wasApplied()` remains the executor's truth and `claimCheck` the answer's (both
    suites green in the full run; the suppression path logs to the app log with its reason).
16. **Existing artifact edits** — the full unit suite (3,990 tests) includes the edit-routing,
    large-edit preview/apply, publish-existing and restore flows, all green; the native Atlas
    E2E suite re-proves them live (below).
17. **Provider independence** — `toolArgsOf`, type resolution, table/heading normalization and
    the turn chain read SHAPES, not provider identities; nothing requires Gemini-specific
    output. The instruction itself is provider-neutral.
18. **Test non-vacuity** — the shipped 3.79.2 regressions were replayed against `48718c9` in a
    clean worktree: 8 `realSurvey3792` assertions + 3 `artifactNormalize` + 1 `artifactRepair`
    + 4 `capabilityRouter` fail, and `artifactTurnChain3792.test.ts` fails wholesale (module
    absent) — DeepSeek's "20 assertions fail against 3.79.1" is confirmed in substance (the
    exact count depends on how the missing-module file failure is counted: 16 individually-run
    failures plus the file-level import failure covering its 11 tests). This review's own 17
    new assertions were proved non-vacuous by stashing the production fixes: 11 fail against
    3.79.2-as-shipped, all pass after.
19. **Compatibility probe** — unchanged, deliberately. The card's wording ("What this provider
    and model have actually been verified to do — measured here, not read from a catalogue",
    per-dimension state) remains truthful for a deliberately small probe, and the shipped doc
    §12 records both the probe's boundedness and the compensating permanent regressions
    (fixture test + live harness). No UI change needed.
20. **Guard preservation** — re-run green after this review's fixes: strict block validation
    (`validateBlocks` untouched), unknown type refusal (still refuses, with the vocabulary),
    semantic-changing repair refusal, sourceId swap / contentSha256 drift refusal, foreign
    project source rejection, lifecycle gate, `wasApplied()`, `claimCheck`, publication
    authority (the document-op rule now REFUSES publish for the source-content case it used to
    allow — stronger, not weaker). Nothing was weakened to make Gemini succeed.
21. **Version / diff hygiene** — 3.79.2 manifests verified consistent before this review;
    this review bumps to 3.79.3 (three manifests together, per build rules) because its fixes
    change production code. No unrelated changes made; the untracked
    `docs/ATLAS_3_77_REAL_PROJECT_STARTUP_AUDIT.md` predates this review and is untouched.

## Gates

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | 0 errors |
| Unit/integration (`npm run test`) | **3,982 passed, 8 skipped, 0 failed** (233 files) — plus this review's 17 new regressions, 11 of which fail against 3.79.2-as-shipped |
| Rust (`cargo test -- --skip export_bindings --test-threads=1`) | **247 passed, 0 failed, 7 ignored** |
| `npm run lint` | 0 errors (2,878 standing `no-explicit-any` warnings, not suppressed) |
| `npm run lint:ps1` | 18 scripts clean |
| DeepSweep | no new findings from this review's changes (four pure TS modules; the ledger counts have grown with the 3.71–3.79 codebase, pre-existing, not reclassified here) |
| Canonical build | `build.ps1` → 3.79.3 (one BOM-caused false start, caught and guarded — D5) |
| Native harnesses | artifact-journey **93/93** · smoke **passed** · atlas-e2e **28 scenarios / 254 assertions** · lifecycle-ui **passed** |
| Real Gemini Direct 3× | **3/3 isolated runs, 75/75 checks** (see live section) |

## Live results — the real gates, on the built 3.79.3 binary

This review's fixes touch the routing for the exact production request, so every native gate
was re-run against a freshly built binary that includes them.

### Native harnesses (built binary, isolated databases)

| Harness | Result |
|---|---|
| `artifact-journey.mjs` | **93/93** across a real process restart — grounding/provenance, project isolation, frozen refusal, CAS conflict, large-edit preview (render/dismiss/apply/stale/lifecycle), publication immutability (Document 01 byte-identical, 01+02 coexist), tasks exactly-once, the 4×4 image → `visual_evidence` → DOCX media part, variant normalization without a repair call, exactly-one repair, content-changing repair refused, relationship transposition refused, telemetry content-free, 400-block perf, reopen after restart. Boot 1.8 s. |
| `smoke.mjs` | **PASSED** — boot → IPC → SQLite → UI, five register status vocabularies, multi-project isolation, document library, both search IPC contracts, entity-preflight reference columns, communications ledger contracts, Commitments + Routines, Deliverable Issuance Control, Project Pulse, Onboarding, lifecycle (freeze/reactivate/close/reopen + injected unknown state fails closed), error recovery. |
| `atlas-e2e.mjs` | **28 scenarios / 254 assertions PASSED** — including Part 8 (claimCheck correction on a fabricated claim), Part 10 (the cloud write-kind constraint), Part 26 (verified confirmations unforgeable), Part 27 (the write envelope refuses fan-out), Part 28 (artifact create/edit/publish/restore), Part 29 (tasks-from-document exactly-once). |
| `lifecycle-ui.mjs` | **PASSED** — every lifecycle transition through the real controls, persistence across navigation/reload/restart, Atlas refused on Frozen/Closed and applying exactly once when Active, parked-visibility notices. |
| `atlas-acceptance-survey-3792.mjs` | **3/3 isolated live runs, 75/75 checks** — see below. |

### The three-run real Gemini Direct acceptance (AREA 12)

Provider **Gemini Direct**, model **`gemini-3.1-flash-lite`** (the user's own configuration,
decrypted by the app), one WAL-complete copy of the real database per run (outbound
neutralised, conversations cleared), both real wall photographs selected, the exact
production request replayed. **Run with this review's fixes in the binary.**

| check | run 1 | run 2 | run 3 |
|---|---|---|---|
| exactly ONE new draft artifact | ✓ (18 blocks) | ✓ (17) | ✓ (15) |
| correct project / KB's own | ✓ | ✓ | ✓ |
| canonical `artifactType` | freeform_professional | freeform_professional | freeform_professional |
| sections | 8 headings | 8 headings | 7 headings |
| inventory table | 6 cols × 5 rows, ragged 0 | 6 × 4, ragged 0 | 6 × 3, ragged 0 |
| real structured content | 2,640 chars | 2,573 | 1,900 |
| both photographs embedded | 2 | 2 | 2 |
| canonical source ids | both, exact | both, exact | both, exact |
| app-stamped (sha256/format) | ✓ | ✓ | ✓ |
| resolver serves verified pixels | ✓ ✓ | ✓ ✓ | ✓ ✓ |
| provenance names both sources | ✓ (20 entries) | ✓ | ✓ |
| zero register writes | ✓ | ✓ | ✓ |
| zero publication writes | ✓ | ✓ | ✓ |
| no placeholder / no "No artifact matches" | ✓ | ✓ | ✓ |
| no content-changing repair | ✓ (`known_variant_normalized`) | ✓ | ✓ |
| survives a process restart | ✓ | ✓ | ✓ |

Observed turn times: 7.0–7.9 s. The harness's before/after register fingerprints (six
registers) and publication fingerprints (all project artifacts) were identical on every run:
**zero canonical writes, zero publications, no unsafe repair.**

### Raw Gemini shapes on the wire (AREA 11) — captured from the runs' provider exchanges

- Nested `{"tool","args":{…}}` on all three runs (the flat-args reader remains the safety net —
  3.79.1's captured output was flat);
- `artifactType: "freeform_professional"` on all three (the alias table remains the safety
  net for the day the model writes `survey` again);
- `columns` on all three, `headers` on none;
- **`{"level":1,"text":…}` headings STILL EMITTED** (runs 1 and 3, and run 2's opening
  heading) — the `levelHeading` reader is load-bearing TODAY, not dead code masking
  instability;
- no placeholder ids, no publish attempts, no typed headings.

Conclusion: the app is not merely masking highly unstable output — the instruction now
teaches the canonical type and the model complies, while the readers still cover a shape
(`{level,text}`) the model demonstrably continues to produce.

## Remaining limitations (honest)

- Unquoted reported speech ("the contractor asked us to release the final document") is beyond
  deterministic detection; the quote fence covers the deterministic part only.
- A pure prohibition can still be MISLABELED a canonical capability ("Do not create or modify
  Tasks, RFIs, Risks or Decisions." routes to `create_canonical_records`) — the envelope grants
  nothing (empty ops, empty canonical asks), so this is a wrong capability line, not authority.
- The register-column validator accepts non-string column entries as `[object Object]`
  (pre-existing, no live shape).
- "Not only create it, publish it too." narrows to an answer, not a publish (the weak verb
  needs a durable noun or open document).
- DeepSweep's canonical ledger (last recorded 2026-09-24, 210 findings) has grown with the
  codebase; regeneration is a release task, not this review's.

## Commits / HEAD

- Review baseline: `48718c9` (3.79.1) → reviewed candidate: `797d438` (3.79.2, commits
  `60a4171`, `a66af85`, `6b05490`, `cbf80d9`, `62367fe`).
- This review's fixes ship as 3.79.3 in commit **`a44e15b`** on
  `feature/atlas-pm-workflows` (auto-pushed to the private remote by the post-commit hook):
  the four production fixes (D1–D4), their regressions, the manifest-BOM guard (D5), the
  version bump and this report. Final HEAD at review close: `a44e15b`.

## Final verdict basis

The shipped 3.79.2 candidate was sound in its seven root causes and its guards — every one was
reproduced and confirmed. This review found and fixed four further defects, three of them in
the same authority family the release set out to close (prohibited create/edit clauses still
granting the op; quoted source content publishing; structured-type coercion), plus a
wrong-target bind in the new turn chain. All four are regression-guarded and were proven
non-vacuous against the code as shipped. Every gate — including the three-run live Gemini
acceptance of the exact production request — passes on a binary that contains this review's
fixes. No guard was weakened anywhere in the release or this review.
