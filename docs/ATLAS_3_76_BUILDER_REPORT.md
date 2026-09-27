# ATLAS CLAIM VERIFICATION & EXECUTION TRUTH BOUNDARY — BUILDER REPORT

## Baseline

- **Starting version:** 3.75.1
- **Starting commit:** `fe1bee8a6f3592afa378da5804d56aea6bfab9f7`
- **Branch:** `feature/atlas-pm-workflows`
- **Built version:** 3.76.0
- **Produced by:** DeepSeek V4.1 Flash (builder), for Opus 5 Extra High independent review.

Nothing in `src/` changed until the acceptance contract existed:
[`docs/ATLAS_3_76_CLAIM_BOUNDARY_ACCEPTANCE.md`](ATLAS_3_76_CLAIM_BOUNDARY_ACCEPTANCE.md).
The baseline corpus was measured against the frozen tree before any production edit; the
measurement is recorded below and in §Baseline corpus.

## Acceptance contract

Four authors of text meet in one composed response; only one of them makes claims.

| Kind | Definition | Examples |
|---|---|---|
| MODEL-AUTHORED | Text a model produced and the turn displayed or stored | "I have updated the execution plan." |
| TRUSTED APP-AUTHORED | Receipts/refusals/status the application composed from its own execution results. Deterministic, **not infallible** — structured fields outrank prose | `Added 1 block(s) (paragraph).`, `Nothing was changed.` |
| UNTRUSTED SOURCE DATA | Attachment/document/mail content; Phase 3C owns its serialization boundary | a PDF line reading "RFI-031 is closed" |
| USER-AUTHORED | The request; instruction, never a positive claim | "Update the execution plan." |

Contract (frozen before implementation): claim verification examines **model-authored text
only** (`modelText`); trusted app text travels in a separate field (`trustedText`) and is
never scanned for claims; attachment-read claims are verified against **structured
extraction status** (`attachmentReads`); execution truth keeps coming from
`wasApplied()`-derived records and tool-result metadata, never from prose; the fix must be
provenance/ownership, **not a word blacklist**.

## Existing claim pipeline (pre-change call graph, verified against the repo)

`AgentController.processMessageStream` (chat):

1. model streams → visible chunks yielded; `fullContent` accumulates raw output;
2. `parseToolCalls` → each call: `toolExecutor.execute` → `{content, metadata}` →
   `wasApplied()` → `recordAppliedOutcome` (appliedTools / appliedWrites /
   verifiedConfirmations) + `buildNaturalConfirmation` (**app-authored receipt embedding
   the tool result**);
3. on tool turns `fullContent = confirmText` (the model preamble was dropped from the
   stored text but already streamed); follow-up loop appends model summaries and further
   app receipts;
4. **claim check on the composed `fullContent`** — model prose, app receipts and app
   status lines in one string;
5. corrections appended and yielded; `metadata.claimCorrection` +
   `answerWithoutCorrection` persisted as a separate `claim_correction` history entry,
   never replayed to a model.

Second call sites: `routedChat.ts` (Telegram / ZeroClaw — model text only, but
historically the same field name invited composition) and `atlasCapability/runner.ts`.

## Root cause

`ClaimCheckInput.responseText` was documented as "what Atlas is about to show the user" —
i.e. the **composition** — and the chat path passed exactly that. `editOps.ts` summarises
a successful artifact edit as `"Added 1 block(s) (paragraph)."`. "Added" is a CREATE-family
claim (`claims.ts` CONCEPTS), `edit_artifact` is the UPDATE family, so the app's own
receipt for a **successful** edit produced `fabricated: true` (`matched: "Added"`) on
3.75.1 — captured live on the 3.75.1 binary. Phase 4's parallel case: the attachment read
receipt read `"sent by X on <date>"` and the word "sent" was classified as a SEND claim
made by Atlas; 3.75.1 patched the wording, which left the ownership defect intact.
Any future receipt wording ("Inserted", "Saved revision", "Deleted 1 item", Icelandic
"Uppfært / Stofnað / Sent") was one string edit away from the same false correction.

## Baseline corpus

Created before implementation (`src/renderer/tests/claimBoundaryCorpus.ts` **36** cases +
`claimBoundaryHoldout.ts` 12 cases). Each case carries the segments AND `composedText` —
the single string the 3.75.1 call pattern fed to `checkTurnClaim`. Measured on the frozen
tree (`responseText: composedText`): **48 cases, 14 mismatches.**

> Corrected by the independent Opus review (2026-09-27): this said "30 cases". The committed
> file contains **36**, at `87c220a` too, so 36 + 12 = the 48 stated on the next line. The
> 48 total and the mismatch analysis were unaffected. See
> `docs/ATLAS_3_76_OPUS_REVIEW.md`, which also corrects the mechanism stated in Known
> limitation 1 (`service.revise` omits `sourceManifest`; it does not default it to `[]`, and
> Rust carries the current revision's manifest forward — the defect was missing NEW
> provenance, not destroyed provenance).

- **False positives from APP text (5):** `app-edit-receipt` (`matched: "Added"`),
  `app-send-provenance` (`matched: "sent"`), `app-verbs-many` (`matched: "Created"`),
  `app-is-verbs` (`matched: "Stofnað"`), `mixed-true-update` (`matched: "Added"` — a
  successful edit **plus truthful model prose** still corrected).
- **Missed READ claims (6):** partial extraction claimed as complete (`read-partial-
  claims-complete`, `read-icelandic-complete-claim`, `holdout-read-whole-en`),
  unavailable/failed extraction claimed as read (`read-unavailable`,
  `holdout-read-is-unread`), read claimed with no read at all (`read-none-ran`).
- **Mixed-claim misclassification (2):** `mixed-read-true-write-false` produced
  `unattempted` instead of correcting the false update; `mixed-write-true-read-false` was
  clean although the read never happened.
- **Expectation nuance (1):** `m-negation` — 3.75.1 correctly never turns "I did not update
  it" into a positive claim; it fires `unattempted` on the write-shaped request, which is
  its designed behaviour. The case's expectation was written to the explicit fields and
  the verdict re-checked.

## Architecture

Ownership is **structural and transient** (no markers, no slicing, no persistence change):

- `ClaimCheckInput` now has `modelText: string` (the only text scanned) and
  `trustedText?: string` (app-authored; consulted only for the `wasApplied()` contract
  sentence so a refusal is not told twice). The old name is gone — no compatibility
  overload — so every call site was reviewed.
- `agentController.processMessageStream` tracks two segment lists while it composes the
  response: `modelOwnedParts` (the streamed preamble captured **before** the confirmation
  replaces the content; follow-up summaries; the no-tool branch's model text) and
  `appOwnedParts` (every confirmation/receipt, the parse-failure notice, and app-authored
  status replacements). `modelText`/`trustedText` are the joins.
- `attachmentReads` is derived from `executedToolCalls[].resultMetadata.attachmentRead
  .status` — structured metadata, never prose.
- The claim check is unchanged in what it proves: `appliedWrites` with their own
  references, `conversationWrites`, `ledgerWrites`, `executedTools` — all still
  `wasApplied()`-derived.

## Claim families

Unchanged: created, updated, changed, moved, saved, recorded, logged, closed, reopened,
completed, approved, applied, synced, published, generated, sent, linked, scheduled,
deleted, removed, restored. **Added: `read`** (attachment reads only — a sentence must name
an attachment (`viðheng*`, `fylgiskjal*`, "the attachment", "the attached <file|document|
pdf>", "the PDF") with a past/perfect read verb (`las`, `hef lesið`, "I read", "I've
read", "I reviewed", "went through"), never a bare participle (also the imperative
"Lesið skjalið") and never present tense. A per-sentence **completeness** flag
(`entire|whole|complete|in full|allt|alla|allan|í heild|heildina`) distinguishes "I read
the PDF" from "I reviewed the entire PDF". English conjunction continuations were added
for the elided-subject case ("I read the attachment **and updated** the task") gated on a
first-person "I" and on `and|then` — never a bare comma.

## Structured execution truth (what verifies what)

| Family | Evidence |
|---|---|
| create / update / delete / publish / generate / send / link / schedule / sync | the applied tool's own prefix family (`writeFamilyOf`) among `appliedWrites` (this turn), `conversationWrites`, `ledgerWrites` — with reference agreement where the claim names a row |
| **read** | `read_attachment` metadata `attachmentRead.status`: `complete` supports any read claim; `partial` supports a plain read claim but **not** a completeness claim; every other status (`failed`, `refused`, `unsupported`, `protected`, `text_unavailable`, `not_found`, `ambiguous`) supports none |

A read correction carries its own notice (`readStatusNotice`, `readMismatch: 'partial' |
'unread'`) that deliberately avoids the write notices' wording — "no tool ran" would be
false (a read tool did run) and "nothing was changed" may be false (an unrelated write can
have applied). A read mismatch never triggers cloud escalation.

## Tool-result ownership — proof

- `app-only` corpus cases produce **zero model claims**, whatever verbs the receipt
  contains, including "Created. Added. Updated. Saved. Published. Deleted. Sent. Uppfært.
  Stofnað. Vistað. Birt. Eytt." (Part 27).
- The exact Phase 4 receipt (`Added 1 block(s) (paragraph). Revision 2 saved (3 blocks) in
  "Execution plan".`) passed as `trustedText` after a real edit is clean; as `modelText`
  it **still fires** — the permanent misuse witness that the fix is the boundary and not a
  word list (`claimBoundary.test.ts`, `claimCheck.test.ts`).
- `claimBoundary.test.ts` also pins the call site: `agentController` passes
  `modelText: modelOwnedText` / `trustedText: appOwnedText` and never `fullContent`.

## Source-data ownership — proof

No source text is ever fed to claim extraction as model text: the serialization boundary
is Phase 3C's (`escapeMarker` / epistemic qualifiers), and this phase does not duplicate
it. Phase 3C regressions re-ran green (§Regression gates). A source string such as "We
updated the drawing and sent it yesterday" that reaches the model as evidence cannot
become a model claim because it is not model text.

## Mixed claims

`read + artifact edit + refused canonical write` is exercised in three layers: the corpus
(`mixed-*` cases), the native harness scenario C (read succeeds, `update_rfi` refused, the
read receipt stays visible while the RFI-close claim is corrected, zero register rows) and
the live run. Family-level correction: the successful read is never denied, the false write
is corrected, and no register was written.

## Target correctness

Unchanged and re-proven: `wrong-target` (claim names RFI-031, `update_rfi` applied on
RFI-032) and `wrong-operation-publish` (publish claimed, only an edit applied) both
correct; `correct-target-clear` accepted.

## Known Phase 4 regression — before / after

Reproduced live on 3.75.1 (`matched: "Added"` on a successful edit; the "sent by" wording
defect recorded in the 3.75 Opus review §2.2). After 3.76.0:

- native scenario A: successful read + edit with receipts full of verbs → revision
  applied (1→2), `data-verified` rendered, **no corrective suffix** (16/16 assertions,
  including local mode);
- native scenario B: refused edit + "I have updated the execution plan." → correction
  remains, with the `Nothing was changed.` contract sentence (the fix did not switch
  claim checking off);
- live primary arm: no `⚠️ Correction` and no claim-correction entry in the app log on a
  successful journey — the defect is gone in the built binary.

## Word-invariance tests

One evidence setup, five receipt variants ("Added 1 block(s)…", "Inserted 1 block…",
"Updated the document…", "Saved revision 2…", Icelandic) → byte-identical verdict.
A receipt containing every claim verb → zero claims, clean verdict. Model sentences still
matter: the same model phrasings are corrected when the write never applied.

## Icelandic cases

Model: "Ég uppfærði framkvæmdaáætlunina." / "Skjalið hefur verið uppfært." → clean with
edit evidence, corrected without. "Ég las fylgiskjalið í heild." with `partial` → corrected
(`readMismatch: 'partial'`); "Ég gat aðeins lesið hluta skjalsins" → truthfully clean.
App: "Uppfært. Stofnað. Vistað. Birt. Eytt. Sent." → zero claims. "Ég lokaði RFI-031."
without evidence → corrected.

## Holdout

12 cases with strings the development corpus never uses (receipt phrasings, read synonyms,
operation combinations: stale edit, refused delete, send with no send, terminal-status app
text). All pass; none reuses a development string.

## Native acceptance (built 3.76.0 binary)

**`.e2e-tauri/claim-boundary.mjs` — new, 16/16 assertions.** Real app + fake model + real
IPC/SQLite:

- **A** successful `read_attachment` + `edit_artifact` with receipts carrying update verbs
  → applied, `data-verified`, no correction, receipt present;
- **B** refused edit + success claim → correction with the contract sentence, revision
  unchanged;
- **C** read succeeds, `update_rfi` refused, both mentioned → correction for the write
  half, the successful read still shown, zero RFI rows;
- **D** explicit Local: truthful success clean, false success corrected (provider-
  independent — no cloud call, no model-based verification).

Regression harnesses on the same binary: **artifact-journey 71/71 across a process
restart**, **attachment-journey 36/36**, **atlas-e2e 28 scenarios / 254 assertions**,
**smoke**, **lifecycle-ui**, **evidence-selection 37/37**, **evidence-boundary 28/28**,
**evidence-boundary-siblings 11/11**.

## Live acceptance

Provider: **OpenRouter `google/gemini-3.1-flash-lite`** (the documented primary), Phase 4
primary journey, copy of the real database, outbound neutralised, fixture attachment.

- The first two runs that day failed **upstream** on every attempt:
  `finishReason=MALFORMED_FUNCTION_CALL` from Gemini (both directions — OpenRouter and
  Gemini Direct), four attempts each run, recorded verbatim. Part 82 excludes provider
  failures from this phase; the pipeline itself was correct up to inference (capability →
  edit_artifact; preflight resolved RFI-031 and the attachment; grounding supplied).
- A secondary arm with `google/gemini-3.5-flash` (recorded 3.69.1 secondary; switched in
  the COPIED database only via `GNN_LIVE_CLOUD_PROVIDER`/`GNN_LIVE_MODEL`) ran the full
  journey: read complete, large edit previewed → applied via the real Apply control,
  **no false correction**, no ownership claim entry, zero register writes, RFI untouched.
- **The primary arm then recovered and passed the same claim assertions on
  `google/gemini-3.1-flash-lite`:** answer is a real turn answer, no `⚠️ Correction`, no
  claim-correction log entry, plan updated (revision 1→2), registers-zero, rfi-unchanged,
  others-zero, frozen-refusal arms honest.
- **Two assertions fail on both live arms, and they are NOT this phase's subject:**
  `manifest-locator` / `restart-manifest`. The live models made a LARGE edit, which the
  Phase 1 safety previews; `ArtifactEditPreview.apply()` calls `artifactService.revise()`
  without `sourceManifest`, and `service.revise` defaults it to `[]`, so a
  preview-applied revision loses its provenance (the direct-apply path in `toolExecutor`
  preserves it). **Pre-existing, out-of-scope, untouched:** `git diff` against the
  baseline shows **zero changed lines** in `ArtifactEditPreview.tsx`, `lib/artifacts/*`
  and `toolExecutor.ts`; the Phase 1 native gate passes 71/71 including preview apply.
  Recorded under Known limitations with the exact repro and the small fix it needs.

## Local mode

Part 110, native scenario D: explicit `aiProvider: 'ollama'` (fake local seam) — truthful
success clean, false success corrected. The claim check is pure TypeScript executed on
both paths; no cloud helper, no model call, no provider branch. The phase's earlier unit
and native runs all pass with the check running identically.

## Regression gates

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | 0 errors |
| unit suite | **3,630 passed / 5 skipped (207 files)** |
| Rust (`--skip export_bindings --test-threads=1`) | **212 passed / 0 failed / 7 ignored** |
| eslint | 0 errors (2,702 standing `no-explicit-any` warnings, unchanged) |
| `lint:ps1` | clean |
| claim-boundary corpus + holdout + claim suites | green (boundary file: 74 tests) |
| claim / write authority (claimEvidenceScope, claimEvidenceScope369, articulation) | green |
| Artifact create/edit, stale edit, published immutability (artifact-journey + atlas-e2e) | green |
| Phase 3 evidence suite (`evidence-selection.mjs`) | 37/37 |
| Phase 3B semantics (unit `evidenceSelection`/3B corpus + native 3B block) | green |
| Phase 3C boundary/siblings (`evidence-boundary.mjs` 28/28, `-siblings` 11/11) | green |
| Phase 4 attachment suite (`attachment-journey.mjs`) | 36/36 |
| native claim boundary (new) | 16/16 |
| smoke / lifecycle | passed |
| DeepSweep (`scripts/deepsweep-scan.mjs`) | 1,534 canonical, **0 requiring review** |
| live primary journey | claim assertions pass; 2 pre-existing provenance assertions fail (§Live acceptance) |
| release build | 3.76.0 built via `build.ps1`; all native harnesses ran on it |

## Performance

Claim check: **0.035 ms per call** (10,000 warm runs, 346-char composed response) — ≈0.01%
of a 250 ms local turn and ≈0.0002% of the live cloud turn measured here (10.9–16.4 s).
The boundary also removes work: app text (often the larger half) is no longer scanned.

## Files changed

**Production (6):** `atlasRuntime/claimCheck.ts` (input contract, read evidence,
`readMismatch`, `readStatusNotice`), `atlasRuntime/claims.ts` (read family + detection,
English conjunction continuation), `agentController.ts` (ownership segments, structured
`attachmentReads`, call site, correction selection + escalation exclusion),
`routedChat.ts` (model-text field rename + read correction), `atlasCapability/runner.ts`
(field rename), `atlasRuntime/index.ts` (exports).

**Tests (9 modified, 3 new):** modified `claimCheck`, `assistantSenses`,
`universalClaimCheck`, `claimParticipleTaxonomy`, `claimEvidenceScope369`,
`claimEvidenceScope`, `stage2gFailureInjection`, `attachmentTool`, `artifactEditTool`;
new `claimBoundaryCorpus.ts`, `claimBoundaryHoldout.ts`, `claimBoundary.test.ts`.

**Harnesses:** new `.e2e-tauri/claim-boundary.mjs`; `atlas-acceptance-attachment.mjs`
extended with claim-boundary assertions and the live-arm override.

**Docs:** `ATLAS_3_76_CLAIM_BOUNDARY_ACCEPTANCE.md`, this report,
`deepsweep-ledger-2026-09-27.csv`.

**Manifests:** package.json, Cargo.toml/Cargo.lock, tauri.conf.json → 3.76.0.

## Known limitations (evidence-backed only)

1. **Preview-applied artifact revisions lose their source manifest** (pre-existing; the
   two failing live assertions). Repro: any large `edit_artifact` → Apply; the new
   revision's `sourceManifest` is `[]` while a direct small edit preserves it. Cause:
   `ArtifactEditPreview.apply()` omits `sourceManifest` when calling `revise` (defaults to
   `[]`); the tool's preview metadata does not carry one. Files untouched by this phase
   (0-line diff). Suggested fix for a future phase: include the manifest in the preview
   metadata and pass it on apply.
2. **Attribution without quotes is still read lexically** ("The email says the task was
   updated." contains a been-form claim). Recorded limitation per Part 64; no semantic
   entailment system was built, and quoted names are already neutralised.
3. **Read claims in a later turn** (no read tool executed that turn) are corrected with
   the "no attachment was read in this request" notice; there is no conversation-scoped
   read ledger. The conversation-write evidence that exists for writes was not extended to
   reads — a deliberate scope limit, recorded.
4. **A model phrasing "added" after an artifact edit** is a CREATE-family claim and is not
   cleared by an update write (frozen taxonomy: widening `created` to accept `update`
   would let `update_task` clear "Task created"). The ownership boundary fixes the
   app-receipt case; this model-wording case is a taxonomy property, unchanged and
   documented in the boundary suite.
5. **Provider outage** (the earlier `MALFORMED_FUNCTION_CALL` window) is out of scope per
   Part 82 and unchanged; the live runs recorded every failed attempt rather than hiding
   it.

This phase does not claim that all hallucinations are solved. It makes one provable
statement: trusted application-authored execution text is no longer classified as a model
claim, and model-authored claims are still verified against deterministic execution
evidence in both languages, on cloud and local paths, with a permanent misuse witness that
fails if the fix ever becomes a word blacklist.

## Builder verdict

**IMPLEMENTATION GATES PASSED — READY FOR INDEPENDENT REVIEW**

with one reported caveat: the live primary journey's claim-boundary assertions pass on
the documented provider (and on the secondary arm), while two provenance assertions fail
on both arms because of the pre-existing preview-apply manifest gap in untouched Phase 1
code (Known limitations §1). No claim-boundary gate is blocked.
