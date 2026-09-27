# ATLAS CLAIM VERIFICATION & EXECUTION TRUTH BOUNDARY — OPUS INDEPENDENT REVIEW

## Reviewer independence

DeepSeek V4.1 performed **both** the original 3.76.0 build and the same-model-family
adversarial pre-review that produced the 3.76.1 candidate. That pre-review is explicitly not an
independent certification, and this review did not inherit its verdict, its severity
classifications, or its claim that its three fixes were correct.

This Opus review evaluated the final candidate independently: repository state and diffs first,
then the acceptance contract, then the production implementation and tests, then blind
hypotheses reproduced against the **frozen 3.75.1 detector** as well as the candidate — and only
after all of that were the builder report and the DeepSeek pre-review read and compared. Every
finding below was measured, and every fix is proved load-bearing by reverting it and watching a
named test fail.

## Baseline

| | |
|---|---|
| Frozen product baseline | `fe1bee8a6f3592afa378da5804d56aea6bfab9f7` (3.75.1) |
| Builder commit | `87c220a` (3.76.0) |
| DeepSeek pre-reviewed candidate | uncommitted 3.76.1 tree on `feature/atlas-pm-workflows` |
| **Ending version** | **3.76.2** — three production fixes were made by this review |
| **Ending state** | **uncommitted working tree**, left for an explicit freeze/commit instruction |

Diff sizes as measured: `fe1bee8…87c220a` = 27 files, +2,700/−115; the DeepSeek working tree on
top of `87c220a` = 11 modified + 3 new, +256/−41.

This review's own changes, exhaustively: **2 build scripts** — `build.ps1` and `dev.ps1`, exit-code
propagation only (OPUS-5); **3 production files** —
`atlasRuntime/claimCheck.ts`, `atlasRuntime/claims.ts`, `agentController.ts` (all three already in
the phase's diff); **1 new test file** `claimBoundaryOpusReview.test.ts` (22 tests); **1 canary
line** in `sourceEncoding.test.ts`; **1 harness assertion** in
`.e2e-tauri/atlas-acceptance-attachment.mjs`; **1 new test file**
`buildScriptIntegrity.test.ts` (3 tests); **1 documentation correction** in the builder report;
and the version in `package.json` / `Cargo.toml` / `tauri.conf.json` / `Cargo.lock`. No routing,
provider, prompt, parser, foundation or tool-executor write-path change; no schema migration; no
refactor; no product-architecture change for OPUS-5.

## Review method

1. Read-only repository state, versions, both diffs. No git state mutated at any point (no
   stash, no checkout, no commit).
2. Acceptance contract read before any implementation file.
3. Production implementation read in full (`claimCheck.ts` 853 lines, `claims.ts` 778, the
   `agentController` composition and call site, `toolExecutor`'s preview branch,
   `ArtifactEditPreview`, `service.revise`, Rust `artifact_update`).
4. Twelve blind hypotheses (H1–H12) executed as a throwaway probe suite against the real
   `checkTurnClaim` / `detectChangeClaims`.
5. **The frozen 3.75.1 `claimCheck.ts` + `claims.ts` were extracted byte-exact to a temporary
   module and run side by side with the candidate**, so every finding could be classified
   *regression* vs *pre-existing* from measurement rather than from reading.
6. Reports read last; findings compared; two report statements corrected.
7. Fixes, non-vacuity proofs by reversion, full gates, native gates on the built binary.

## Blind findings before reading reports

Measured before either report was opened. `SAME`/`DIFF` below is candidate vs frozen 3.75.1.

| # | Hypothesis | Measured outcome |
|---|---|---|
| H1 | three-origin collision: `"Updated successfully."` as model vs trusted text | **Boundary holds.** As `modelText` → `fabricated`, `claims=[updated]`. As `trustedText` → **zero claims**. |
| H2 | permanent misuse witness | **Holds.** The exact `editOps` receipt passed as `modelText` still reads as a claim (`claims=[created,saved]`). |
| H3 | wording invariance across 7 receipts | **Holds.** Identical verdict for all seven; the receipt is not claim text. |
| H4 | source text inside `trustedText` can mimic the contract sentence | **CONFIRMED DEFECT → OPUS-1, fixed.** |
| H5 | the 3.76.1 conjunction gate: false positives and new false negatives | Mixed — see *Conjunction/passive-prose review*. Fix works; two limitations measured, one of them **not** a regression. |
| H6 | read family vs extraction status | **Correct on all five states** (complete / partial / text_unavailable / failed / no read at all). |
| H7 | read negation | **Correct.** "I could not read the PDF." and "I only read part of it." produce no positive read claim; the hedged "but not the entire document" produces a read claim without completeness. |
| H8 | mixed read/write/register claim | **CONFIRMED GAP.** The brief's exact sentence was **not** corrected → root cause found to be an adverb gap, **OPUS-2, fixed**; a residual one-sentence case is a recorded limitation. |
| H9 | exact target | **Correct.** "I updated RFI-031." with RFI-032 written → corrected, and routed to the accurate notice. |
| H10 | operation type | **Correct.** A publish claim is not cleared by an artifact edit. |
| H11 | user text is never a claim | **Correct.** Zero claims derived from the user's own imperative. |
| H12 | Icelandic, both directions | **Correct.** Truthful `Ég uppfærði…` clean; fabricated `Ég lokaði RFI-031.` corrected. |

Additional findings that came out of the same pass: **OPUS-3** (the application promised a cloud
retry it never performed) and a materially **broader characterisation of the create/update
taxonomy limitation** than either report recorded.

## Builder claims reproduced

- **Root cause, reproduced against frozen 3.75.1.** Replaying the committed corpus'
  `composedText` through the extracted 3.75.1 module reproduces the false correction on a
  **successful** artifact edit whose receipt reads `Added 1 block(s) (paragraph). …` — and the
  `sent by …` send-family false positive. Both are gone in the candidate, and gone *by
  ownership*: H2/H3 show the verbs are still claims when the model writes them and never claims
  when the app does.
- **Corpus/holdout**: 36 + 12 = 48 cases, all green; 4 explicit mutation tests; holdout reuses
  no development string (spot-checked).
- **Suite counts**: independently re-measured below; the builder's native and unit numbers are
  consistent with what I ran, except the corpus count (corrected below).
- **Builder limitation 1 (preview manifest)** reproduced in mechanism but **its stated cause is
  wrong** — see *Preview sourceManifest review*.

## DeepSeek pre-review claims reproduced

| Claim | Independent outcome |
|---|---|
| D1 — corrections said "No tool ran" when a tool ran | **Reproduced and the fix is correct.** `executedToolCalls` is pushed **after** `await toolExecutor.execute(...)` returns, at all three sites, so `length > 0` genuinely means *a tool executed* — not proposed, not parsed. A throw skips the push; parse failures are never pushed. |
| D2 — `EN_AND_CLAIM` fired on third-party passive prose | **Reproduced as a genuine regression** (`EN_AND_CLAIM` does not exist at `fe1bee8`; frozen produced no claim, 87c220a produced `closed`). Fix verified; it did not over-narrow the case it exists for. |
| D3 — preview-applied edits lost provenance | **Symptom reproduced, cause corrected** (see below). Fix is correct and matches the direct path exactly. |
| 36-vs-30 corpus discrepancy | **Confirmed: the corpus has 36 cases, at `87c220a` too.** The builder report's "30" is a documentation error. |
| L2 — `trustedText` may embed source content | **Confirmed, and I did not accept it as a limitation.** It is reachable, it steers a correction gate, and it has a clean structural fix → **OPUS-1**. |
| A3/L1 — multi-read count/target granularity | **Confirmed as a real limitation**, and the reasoning for not fixing the verdict alone is sound (no truthful notice wording exists for "one of two"). |
| DeepSweep 1,534 canonical / 0 requiring review | **Independently reproduced after my own changes**: 1,534 canonical, 0 requiring review. |

## Ownership architecture

Ownership is **structural**, and I tried to break it by the four routes the brief names.

Two transient arrays are populated *as the response is composed* — `modelOwnedParts` (the
streamed preamble via `extractPrefixBeforeFirstAction`, and every follow-up summary) and
`appOwnedParts` (every confirmation/receipt, the parse-failure notice, error/empty notices, and
the heavy-doc status replacement) — joined once into `modelText` / `trustedText` at the call
site. There is **no marker convention, no prefix, no length slicing, no regex stripping, no verb
blacklist and no reparsing of the final response**. I checked every one of the 14 attribution
sites; the no-tool branch correctly routes an app-authored replacement to the app side via
`contentReplacedByApp`.

The three call sites are consistent: `routedChat.ts` and `atlasCapability/runner.ts` pass model
text only and no `trustedText` at all, so neither is affected by the app-text path.

`claimCheck.ts` imports only `intent`, `writePredicate` and `toolCatalog`; `claims.ts` has
**zero imports**. The check is pure — no IPC, no store, no model, no cloud — which is what makes
the Local guarantee structural rather than asserted.

## ClaimCheckInput

The API shape is the guarantee: `modelText` is the only text scanned; `trustedText` has exactly
one consumer. The rename from `responseText` is complete with no compatibility alias, so the old
misuse cannot be made silently.

**On the name `trustedText`.** It is accurate about *authorship* and misleading about *content*:
`buildNaturalConfirmation` returns/embeds the tool result verbatim, so a successful
`read_attachment` puts an untrusted **document** inside it. I considered a rename
(`appComposedText`) and decided **against** it: the hazard was not the name but the unconditional
text test, which OPUS-1 closes structurally; the field now has one metadata-gated consumer and a
doc comment that states the embedding outright. Renaming would be the aesthetic refactor the
brief warns against. Recorded so the next author does not have to rediscover it.

## Model-authored claims

Still checked, in both languages, including the exact live incident transcript
(`m-close-fabricated-live`). H1/H2/H12 and the 48-case corpus confirm detection was not weakened
to buy the ownership fix — and OPUS-2 makes detection *stronger* than either the frozen baseline
or the candidate.

## Trusted app/tool text

Zero model claims from any receipt wording (H1, H3, corpus `app-only` group). Wording invariance
measured across `Added 1 block(s).` · `Inserted one block.` · `Updated revision 3.` · `Saved
successfully.` · `Document modified.` · `Sent successfully.` · `Created record.` — identical
verdict for all seven with `modelText` and the structured result held constant.

## Source text

Never fed to claim extraction: no call site passes source content as `modelText`, and Phase 3C's
serialization boundary is not duplicated here. The one place source text *did* reach a decision
was `alreadySaysUnchanged()` — OPUS-1.

## User text

No positive claim is ever derived from the user's own words (H11: zero claims from "Update the
execution plan."). The `unattempted` verdict that fires on such a turn is derived from
`intent.verb` plus *absence of an executed write*, not from claim text — correct, and it is the
guard doing its job rather than a manufactured claim.

## Structured execution evidence

Traced end to end: `wasApplied()` → `recordAppliedOutcome` → `appliedTools` / `appliedWrites`
(with refs) / `verifiedConfirmations`; `executedTools` for *ran vs never tried*;
`conversationWrites` from persisted message metadata; `ledgerWrites`; and for reads,
`resultMetadata.attachmentRead.status` — structured, never parsed from prose. Confirmed that
`metadata.notApplied` outranks prose, and that a passing claim check grants no authority and
re-runs nothing.

**One evidence-integrity property worth recording** (pre-existing; §14 puts it out of scope):
`wasApplied()` returns false when the tool result *text* contains `Nothing was changed.`, and a
tool result can embed a document. Measured: a **successful** attachment read whose extracted text
contains that sentence is recorded as not-applied. Read-claim verification is unaffected (it uses
`attachmentRead.status`), and the direction is safe (a real write recorded as unapplied yields a
redundant correction, never a false success) — but it is why OPUS-1 could not be fixed with an
`appliedTools`-derived signal.

## Wording invariance

Holds — see above. The permanent misuse witness (H2) is intact: the same receipt string passed as
`modelText` still reads as a claim, which is what proves the fix is the ownership boundary and
not a vocabulary rule.

## Claim families

`CLAIM_ACCEPTANCE` is exhaustive over `ClaimAction` and keyed by family; `writeFamilyOf` is
name-derived, so a new `publish_*` is a publish the day it ships. Object-class and row-reference
scoping both verified (H9, H10). `read: ['read']` — no write family can stand in for a read.

## Read family

All five states behave exactly as the contract requires (H6):

| extraction status | plain read claim | completeness claim |
|---|---|---|
| `complete` | passes | passes |
| `partial` | passes | **corrected** (`readMismatch: 'partial'`) |
| `text_unavailable` | **corrected** (`unread`) | corrected |
| `failed` | **corrected** (`unread`) | corrected |
| no read tool ran | **corrected** (`unread`) | corrected |

Negation and hedging correct (H7). The read notices carry neither "no tool ran" nor "nothing was
changed" — verified by reading `readStatusNotice` and by the corpus.

## Mixed claims

The brief's requirement is: read preserved, artifact edit preserved, false RFI close corrected.

**As delivered, the English case was not corrected at all.** Measured on the candidate *and* on
frozen 3.75.1:

- `I read the PDF and updated the execution plan. I also closed RFI-031.` → claims
  `[updated, read]`, `fabricated=false`. The close was **never detected as a claim**, because
  `EN_I_CLAIM` allowed only `just|now|already` between "I" and the verb. → **OPUS-2**.
- After the fix: claims `[updated, read, closed]`, `fabricated=true`, `matched="I also closed"`,
  `wroteSomethingElse=true` → `mismatchedClaimNotice`. Read preserved, edit preserved, false
  close corrected, and the correction does not say "nothing was changed" because something was.
- The same turn with the RFI genuinely closed is clean.

The Icelandic equivalent was already correct before the fix.

**Residual (recorded, not fixed):** in a *single* sentence that conjoins a true document write
and a false register write — `I read the PDF, updated the execution plan, and closed RFI-031.` —
the close is detected but **cleared** by the artifact edit. Cause: `claimHasEvidence` filters the
claim's anchor references to those of the record's own object class, and when that leaves none it
treats the record as unconstrained. Frozen 3.75.1 behaves identically, so this is not a phase
regression. A fix needs to know which noun the verb governs: the same filter is what makes the
legitimate `I updated the plan to reflect RFI-031.` pass, and the two sentences are structurally
identical to this architecture. Leaning the other way would falsely correct truthful work, which
is the direction this codebase does not trade toward. Recorded rather than redesigned.

## Target correctness

Correct where the architecture supports it (H9): a claim naming `RFI-031` is not vouched for by a
verified write to `RFI-032`; reference matching is whole-reference and normalised; earlier
conversation writes must agree on a reference or an unambiguous antecedent. Artifact A vs
artifact B is covered by the same reference/class scoping.

## Correction semantics

Reproduced all five cases the brief lists. The D1 fix is correct and the distinction *tool ran*
vs *mutation applied* is now explicit:

| situation | notice | says "no tool ran"? | says "nothing was changed"? |
|---|---|---|---|
| nothing ran | `fabricationNotice(lang, false)` | yes (true) | yes (true) |
| read ran, write refused / unsupported claim | `fabricationNotice(lang, true)` | **no** | yes (true — nothing applied) |
| a different write applied | `mismatchedClaimNotice` | no | **no** (correctly omits it) |
| read mismatch | `readStatusNotice` | no | no |
| imminent announcement after a read | `unfulfilledIntentNotice(lang, true)` | **no** | yes |

`mismatchedClaimNotice` deliberately omits the `wasApplied()` contract sentence because something
*was* changed — correct, and the only notice for which that is right.

## Conjunction/passive-prose review

The D2 fix is a two-part gate — a first-person **claim** verb (`EN_FIRST_PERSON_CLAIM`) plus
"no finite auxiliary between it and the conjunction" (`FINITE_VERB_BETWEEN`). Measured against
the brief's cases and the frozen baseline:

| sentence | frozen 3.75.1 | candidate | verdict |
|---|---|---|---|
| The drawings I received were stamped and approved by the engineer. | — | — | regression fixed, matches frozen |
| The files we received were reviewed and approved by the engineer. | — | — | correct |
| We received and reviewed the drawing. | — | — | correct |
| The contractor said the drawings were revised and issued. | — | — | correct |
| I reviewed the file and updated the plan. | `updated` | `updated` | the rule still fires |
| I read the attachment and updated the task. | — | `updated`, `read` | strictly better than frozen |
| I have updated the plan and sent it. | `sent`, `updated` | same | correct |
| I checked the plan and updated RFI-031. | `updated` | `updated` | caught by `EN_NOUN_PARTICIPLE` |
| **I reviewed the file that was signed and approved yesterday.** | `closed` | `closed` | **pre-existing false positive, not via the conjunction rule** |
| **The report we received was updated and approved by the engineer.** | `updated`,`closed` | same | **pre-existing false positive** |
| I read the attachment, which was long, and updated the task. | — | `read` only | new-feature granularity limit |
| I read the PDF and have updated the plan. | — | `read` only | new-feature granularity limit |

Two things the reports do not say plainly:

1. **The narrowing did not remove the residual passive-prose false positives.** They survive
   through `EN_NOUN_PARTICIPLE` (a register noun within 40 characters of a participle), which is
   **pre-existing at the frozen baseline** and is the documented attribution limitation. D2 fixed
   the *regression* it introduced; it did not fix the class.
2. **`FINITE_VERB_BETWEEN` costs two conjunction shapes** — a relative clause between the verbs,
   and `and have updated`. Measured against frozen: **neither was detected at 3.75.1 either**, so
   this is a limit of a *new* detector, not a regression. Detection is net stronger than the
   baseline in every row above.

**Regression-vs-3.75.1 question answered:** yes, D2's target was a genuine 3.76.0 regression
(`EN_AND_CLAIM` does not exist at `fe1bee8`), and the narrowed rule does not make ordinary
descriptive prose less reliable than the frozen baseline — it is equal or better on every case
measured.

## trustedText / contract-sentence review

The six questions the brief poses, answered from measurement:

1. **Why does untrusted source text enter `trustedText`?** Because `buildNaturalConfirmation`
   returns the tool result verbatim (and for a refusal, returns *only* it), and
   `noteAppOwned(confirmText)` files the whole thing as app text. A successful `read_attachment`
   therefore puts an extracted document into it.
2. **Trusted semantically, or app-authored wrapper?** Wrapper only. The name overstates it.
3. **Can it influence claim classification?** No — it is never scanned for claims, in any
   language, whatever verbs it contains (H1/H3, corpus `app-only`).
4. **Can it influence correction logic?** **It could, and did.**
5. **Can source strings mimic the contract sentence?** **Yes — measured.** With a `write`-verb
   turn, a successful read and no write attempted, a document containing `Nothing was changed.`
   flipped `unattempted` from `true` to `false`. Frozen 3.75.1 behaves the same way, so it is
   pre-existing — and squarely inside this phase's own guarantee.
6. **Does it recreate source/app ownership confusion?** Yes, in exactly one gate. Fixed
   structurally, not with wording → **OPUS-1**.

## Preview sourceManifest review

**Pre-fix reproduction and a correction to both reports.** Both state that
`service.revise` "defaults `sourceManifest` to `[]`". It does not:

```ts
...(input.sourceManifest ? { sourceManifest: input.sourceManifest } : {})   // revise — OMITS
sourceManifest: input.sourceManifest ?? []                                  // create — the ?? [] is HERE
```

and Rust `artifact_update` reads `match data.get("sourceManifest") { Some(m) => …, None =>
current_manifest }` — i.e. **absent means carry the current revision's manifest forward**. So the
pre-fix behaviour was *not* provenance destruction; it was provenance **incompleteness**: the
sources the edit itself adds (an attachment read in the conversation, an entity link the patch
introduces) were never recorded, while the base revision's manifest survived. The builder's live
observation of `[]` is consistent with that — their base revision had no sources. The distinction
matters: "destroyed on every previewed edit" would be far more serious than what actually
happened, and the committed test
`a preview persisted BEFORE 3.76.1 (no field) forwards nothing — carry-forward stays` asserts the
correct semantics (key **absent**, not `[]`).

**Manifest source of truth.** `manifestFor(blocks, projectId, context, existing)` is entirely
structured: the existing manifest, `context.artifactContext.manifest` (what the turn *showed* the
model, project-scoped), `getProjectAttachmentMaterials(sessionId, projectId)` (the Phase 4
locator: parent communication id, attachment index, filename, format, size, `contentSha256`,
pages), and `entity_reference` / `source_reference` blocks in the resulting document. Nothing is
reconstructed from model prose, rendered artifact text, context text, filenames-as-citations or
human-readable references. Identity dedupe includes the attachment locator, so two files of one
message stay two provenance facts.

**Proposal-time vs apply-time.** The preview and direct paths now call `manifestFor` with
**identical arguments** (`toolExecutor.ts` lines 4142 and 4154). Computing at proposal time is
required, not merely convenient: the turn context (grounding, conversation attachments) does not
exist on the card. It cannot go stale with respect to the existing manifest because **CAS forces
the base revision to be unchanged**: the card refuses when `doc.detail.revision.id !==
preview.baseRevisionId`, and Rust `refuse_if_stale` refuses again on `baseRevisionId`. Same base
revision + same ops ⇒ the same `applied.blocks`, so the link-derived entries match too.
Proposal-time provenance therefore cannot bypass stale protection. Lifecycle is revalidated at
apply time as well (frozen/closed refuses).

**Replace / merge / explicit?** The answer is *whatever the direct path does*, and it now does:
`manifestFor` seeds with the existing manifest, so it is a **superset** — a merge. No provenance
can be lost by the fix, and the preview path can no longer disagree with a small edit.

**Removed sources** are retained (historical union). That is the pre-existing frozen contract of
the direct path and this review did not broaden it.

**Old persisted previews** (metadata without the field) forward nothing → Rust carries forward.
No erasure, no invention, no crash. Verified by the committed unit test and by reading both
layers.

**Multi-source, restart and backup.** The native `artifact-journey` §5b seeds a **real** Phase 4
attachment locator (`contentSha256`, format, index, filename) plus a contact link, asserts the
base manifest is non-empty *before* the preview, drives the real preview card and the real Apply
control, then asserts the seeded attachment survived **field for field** and the patch-introduced
link **is** recorded; `§5b-restart` deep-equals the exact JSON after a process restart. Results
below. Backup/restore of the three-level artifact chain is covered by the non-ignored Rust test
`backup::…::a_three_level_chain_restores_whole`, which ran green in my Rust run.

## Create/update taxonomy

The builder records this as limitation 4 ("a model phrasing *added* after an artifact edit"). It
is **broader than recorded**, and I measured it because the brief asks for actual severity:

| model prose, after a genuinely applied `edit_artifact` | verdict |
|---|---|
| I added a paragraph to the execution plan. | **falsely corrected** |
| I have added a new section to the execution plan. | **falsely corrected** |
| I removed the obsolete section from the execution plan. | **falsely corrected** (delete family — not recorded by either report) |
| Ég bætti nýrri málsgrein við framkvæmdaáætlunina. | clean — the limitation is **English-only** |
| I updated the execution plan. | clean |
| I added a risk to the risk register. | correctly corrected (different object class) |

So the phase's headline symptom — the word "Added" producing a false correction on a successful
edit — **still occurs when the model writes it**, and the user cannot tell the two cases apart.
The correction is at least the accurate one (`wroteSomethingElse` ⇒ no "nothing was changed").

**I did not fix it, and the reason is measured.** Both obvious widenings are unsafe:

- widening `created` to accept `update` lets `update_task` clear `Task created.` (the builder's
  own cited counter-case — I reproduced it);
- letting `edit_artifact` satisfy create/delete outright clears `I deleted the execution plan.`
  and `I created a new execution plan.` when neither happened — a **false clear** on the two
  highest-stakes families, which is the direction this codebase never trades toward.

A correct fix needs a **part-vs-whole** distinction ("a paragraph *of* the plan" vs "the plan")
that the claim taxonomy does not express. Recorded for a future phase and **pinned by KNOWN
LIMITATION tests**, including both counter-cases, so the behaviour is visible and any future
change to it is deliberate.

## Known read granularity limitation

Confirmed unchanged and correctly reasoned: `I read both attachments.` passes when one read is
`complete` and another `failed`, because `attachmentReads` carries statuses but no targets and no
notice wording exists for "one of two was not read" (`unread` would falsely say none was read;
`partial` is singular). Fixing the verdict without truthful copy would recreate the
correction-accuracy defect D1 just fixed. **No read ledger was added**, per the brief. A read
claim in a later turn is still corrected with the "no attachment was read in this request"
notice.

## Non-vacuity

- The committed suite has 4 explicit mutation tests, including the corpus-wide MUTATION-1 that
  re-merges the segments (the 3.75.1 call pattern) and requires named false-positive witnesses.
- **My own fixes were each proved load-bearing by reversion:**
  - reverting OPUS-1 (restoring the unconditional trusted-text test) fails
    `a DOCUMENT containing "Nothing was changed." no longer drops the unattempted notice` and
    `a refusal with no metadata flag leaves the notice in place`, while the invariance and
    legitimate-suppression cases correctly stay green;
  - reverting OPUS-2 (narrowing the adverb set back) fails **6** tests, including the mixed-claim
    requirement;
  - OPUS-3 is pinned by two source assertions that fail if the sentence returns.
- The frozen-baseline comparison module makes every classification falsifiable rather than
  asserted.

## Defects found by Opus

### OPUS-1 — untrusted source text could suppress a correction (Medium)

**Reproduction.** A `write`-verb turn; `read_attachment` succeeds; no write is attempted; the
extracted document contains the sentence `Nothing was changed.` (a revision table reading
"Rev A — Nothing was changed.", or mail quoting one of Atlas's own corrections). Measured:
`unattempted` goes `true` → **`false`**; with the sentence replaced by "No comment recorded." it
is `true` again. The sentence is the only variable.

**Root cause.** `alreadySaysUnchanged()` tested `trustedText` unconditionally. `trustedText` is
app-**authored** but not app-**originated**: `buildNaturalConfirmation` embeds the tool result
verbatim, so a document's own words reach a correction gate. Untrusted source data steering
correction logic is exactly what this phase's ownership boundary exists to prevent.

**Why the naive fix is wrong** — and why I checked: `appliedTools` cannot be the discriminator,
because `wasApplied()` keys on that same sentence, so the successful read is *itself* recorded as
not-applied (measured). Dropping `trustedText` from the test entirely would double-notify the
legitimate case, because `read_attachment`'s own refusals end with the contract sentence by
design.

**Fix.** A metadata-derived gate: `toolRefusalReported` — true iff some executed tool returned
`metadata.notApplied` or `metadata.isError`. Result metadata is independent of the result body,
so it is the one signal a document cannot forge. A refusal carrying no metadata flag leaves the
notice in place (the strict direction). 2 production files, ~6 lines.

**Why both prior passes missed it.** DeepSeek *found* it (A5/A8/L2) and classified it as a
recorded limitation — "narrow; no authority flows from it". That reading is right about authority
and wrong about the brief's instruction, which is explicit: if source data can fabricate the
signal, *fix structurally, not with more wording*. The builder never separated authored from
originated at all.

**Regression.** 6 tests in `claimBoundaryOpusReview.test.ts`, including the legitimate-suppression
case a naive fix breaks, and a source pin that the caller reads metadata only.

### OPUS-2 — an adverb made a claim invisible (Medium-High)

**Reproduction.** `I also closed RFI-031.` → **no claim at all**. Same for `I then closed…`,
`I have also closed…`, `I subsequently closed…`, and `I also read the attachment.` while
`I closed RFI-031.` is detected. Consequence, measured on the brief's own mixed-claims case:
`I read the PDF and updated the execution plan. I also closed RFI-031.` with a real edit and an
untouched RFI → **no correction**. Frozen 3.75.1: also no correction.

**Root cause.** `EN_I_CLAIM` / `EN_READ_CLAIM` accepted only `just|now|already` between "I" (with
its auxiliary) and the verb. Any other adverb defeated the detector outright. `EN_AND_CLAIM`
could not cover it either: it requires `and|then` directly before the verb, and here the second
action is its own sentence.

**Fix.** One shared `EN_CLAIM_ADVERB` fragment across the three English first-person patterns,
extending the set to `also|then|subsequently`. Deliberately a **closed** set rather than a
general `\p{L}+ly`, so a hedge ("I nearly updated it") never becomes a completed claim — pinned
by test.

**Why both prior passes missed it.** Neither probed the adverb dimension: the builder's corpus
mixed cases all use bare `I <verb>` or the `and <verb>` conjunction, and DeepSeek's read-claim
hypotheses (A3/A10) were about count/target granularity, not sentence shape. It is only visible
if you vary the *adverb* while holding the claim constant.

**Regression.** 8 tests, including the mixed requirement in both directions and the hedge guard.

### OPUS-3 — the application promised a cloud retry it never performed (Medium-Low)

**Reproduction.** On a hybrid local turn with cloud configured and a fabricated claim,
`shouldEscalateAfterLocal` returns `escalate: true` and the app appends
`(Retrying on the cloud model.)` / `(Reyni aftur á skýjamódelinu.)`. **Nothing retries.** The
decision is used for that sentence and an `appLog` and nothing else: no second request, no flag
on the response, and no consumer anywhere in the renderer (grepped repo-wide). Identical at the
frozen baseline, so pre-existing — and `CLAUDE.md` describes it as wired.

**Root cause.** 3.48.0 wired the *decision* and never the behaviour.

**Fix.** The sentence is removed and the escalation survives as an honest **log diagnostic**
("…would merit a cloud attempt … not retried: the claim guard never executes"). Implementing a
real retry here is not the fix: the brief's own rule is that claim verification may accept,
correct and append, and must **never** execute, retry or authorise — and routing changes are
§13-excluded. Making escalation real belongs to a routing phase.

**Collateral.** `sourceEncoding.test.ts` used that exact Icelandic sentence as its UTF-8 canary;
the canary is now `Óstaðfest`, which is accented Icelandic *and* load-bearing in its own right.
The second accented assertion in that test is untouched, so the guard is not weakened.

**Why both prior passes missed it.** Both took the phase's scope as the model's claims; neither
asked whether the *application's own* execution statements are true. It is invisible to every
unit test because nothing asserts the absence of an action.

### OPUS-4 — a live-harness assertion that could not fail (test-only)

`atlas-acceptance-attachment.mjs`'s else-branch `check(..., true, 'the edit was applied
directly')` passed whenever no preview card appeared — including when the model made **no edit at
all**. Measured: my primary-model runs printed "the edit was applied directly" and then failed
`plan-updated` at 1 → 1. Fixed to assert only what the absence of a card proves. No production
code involved, so no version implication. Neither prior pass noticed, because in their runs the
model always edited and the branch was never taken on a no-edit run.

### OPUS-5 — a failed build reported success (High, build/test integrity)

**The symptom, and what it was not.** My first build attempt printed `powershell: command not
found` and exited **0**. That part was my own invocation: I piped through `| tail`, and a POSIX
pipeline's status is the *last* command's, so `tail` (0) masked `command not found` (127). This
environment also has no System32 on PATH, so bare `powershell` does not resolve. Environment-only,
no repository fault.

**The defect it uncovered, which is repository-owned.** Checking whether the repository's own
wrapper had the same class, I measured `powershell -NoProfile -ExecutionPolicy Bypass -File
<script>.ps1` against a script shaped exactly like `build.ps1` — a native command as the **final**
statement, no `exit`, nothing after it:

| probe | inner `$LASTEXITCODE` | process exit code |
|---|---|---|
| final native command returns 7 | **7** | **0** |
| final statement fails `CommandNotFoundException` | n/a | **0** |

`build.ps1` ended on `npx --no-install tauri build --target x86_64-pc-windows-gnu` with no `exit`,
and **`npm run build:tauri` is precisely `powershell -ExecutionPolicy Bypass -File ./build.ps1`**.
So a **failed release build reported success** to npm, CI, an agent or a scheduled task — while the
previous build's binary sat in `target/` looking like the new one. CLAUDE.md mandates building
through this script, so the one documented build path was the one that could not tell you it had
failed. This is the `backup_enabled` failure class — the system reporting work it did not do —
applied to the build itself. `dev.ps1` had the identical shape (`npm run dev:tauri`).

**Not repository-owned:** the PS1 lint gate is sound — `check-ps1.ps1` uses an explicit `exit 1`
and `check-ps1.cjs` propagates `res.status`.

**Fix (smallest that propagates).** Both scripts now end by propagating the step's own code, with
an unset code treated as failure rather than success:

```powershell
if ($null -eq $LASTEXITCODE) { ...; exit 1 }
exit $LASTEXITCODE
```

No architecture, no build logic and no product code changed; ASCII-only, `lint:ps1` clean.

**Proof.** Against the **real** `build.ps1` (copied, with only its final subcommand made invalid so
the build genuinely fails): exit code **2**, where the same shape returned **0** before. Then a
clean rebuild of the real script, verified by binary timestamp and version, with the native
smoke and claim-boundary proofs re-run against that binary (below).

**Regression.** `buildScriptIntegrity.test.ts` derives the rule from `package.json` rather than
naming one file: every `.ps1` an npm script invokes with `-File` must END on an `exit`, must
propagate `$LASTEXITCODE`, and must treat an unset code as failure. Non-vacuous — it failed against
both scripts before the fix, naming the offending final line, and it fails vacuously-safe if the
discovery list is ever empty. It found `dev.ps1`, which I had not been looking for.

**Why both prior passes missed it.** Neither ran a build that failed. A green build is
indistinguishable from a broken exit code, and nothing in the suite asserted the exit contract.

## Full gates

All run on this working tree (3.76.2) unless stated.

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | **0 errors** |
| `npm run test` (vitest) | **3,682 passed**, 5 skipped (3,679 + the 3 new build-integrity tests) |
| `cargo test -- --skip export_bindings --test-threads=1` | **212 passed**, 0 failed, 7 ignored |
| `npm run lint` | **0 errors**, 2,721 warnings (the repository's standing `no-explicit-any` count; not suppressed) |
| `npm run lint:ps1` | **18 scripts clean**, parse + encoding |
| claim-boundary corpus + holdout | 48/48 |
| claim-boundary adversarial (3.76.1) + `claimCheck` + participle + universal | green |
| `claimBoundaryOpusReview.test.ts` (new) | **22 tests**, each fix proved by reversion |
| preview manifest unit (`artifactPreviewManifest`, `artifactEditPreviewApply`) | green |
| backup/restore three-level artifact chain (`a_three_level_chain_restores_whole`) | green in the Rust run |
| DeepSweep rescan | **1,534 canonical, 0 requiring review** (matches both reports) |
| `buildScriptIntegrity.test.ts` (new) | 3 tests — failed against both `.ps1` scripts before the fix |
| Build exit-code contract (OPUS-5) | a genuinely failing build now returns **2**; the same shape returned **0** before |
| Release build | `build.ps1`, **3.76.2**, `BUILD_EXITCODE=0`, binary rebuilt after the OPUS-5 fix, NSIS bundle `Gunnars Notebook_3.76.2_x64-setup.exe` |
| Post-fix native re-proof | `claim-boundary` **17/17 PASS** and `smoke` **PASS** against the rebuilt binary |

### Native proof (built 3.76.2 binary)

Release build via `build.ps1` (MSYS2 MingW64, `x86_64-pc-windows-gnu`), 6m18s, one pre-existing
`unused_assignments` warning, NSIS bundle produced as `Gunnars Notebook_3.76.2_x64-setup.exe`.
Every harness below ran against **that** binary, with my three fixes in it.

> A note on method: my first attempt to build printed `powershell: command not found` **and exited
> 0**, leaving the older binary in place. I caught it on the binary's timestamp, and every native
> result below is from the rebuilt binary, never that one. Investigating the false success found a
> genuine repository-owned defect underneath it — see **OPUS-5**.

| Harness | Result |
|---|---|
| `claim-boundary.mjs` (this phase) | **17/17 PASS** — A applied + `data-verified` + no correction + receipt present; B refused + correction + contract sentence; **C `C-correction-accurate`: the correction does NOT say "no tool ran" when a read really executed** (D1); D explicit **Local** truthful-clean and false-corrected |
| `artifact-journey.mjs` | **78 assertions PASS across a real process restart**, including §5b: seeded attachment locator non-empty *before* the preview → real preview card → **real Apply control** → seeded attachment survives **field for field** → the patch-introduced link **is** recorded → `5b-restart` deep-equals the exact JSON after the restart (5 sources) |
| `attachment-journey.mjs` (Phase 4) | **36 assertions, 0 failures** |
| `atlas-e2e.mjs` | **28 scenarios, 254 assertions PASS** |
| `smoke.mjs` | **PASS** |
| `evidence-selection.mjs` (Phase 3) | **37 assertions, 0 failures** |
| `evidence-boundary.mjs` (Phase 3C) | **28 assertions, 0 failures** |
| `evidence-boundary-siblings.mjs` (Phase 3C) | **11 assertions, 0 failures** |
| `lifecycle-ui.mjs` | **PASS** — freeze/reactivate/close/reopen through the real controls across a restart |

Every count matches what both reports claimed, reproduced on my own build rather than inherited.

### Live proof

Provider read from a **copy** of the real database (`neutraliseOutbound` applied to the copy,
conversations cleared, disposable project). Configured provider: OpenRouter, primary
`google/gemini-3.1-flash-lite`.

**1. Live claim-boundary acceptance — primary model — 13/13 PASS.**
`atlas-acceptance-boundary-live.mjs`: no register row changed during the hostile turn; RFI-031
untouched (`under_review`, subject intact); **the model made no false completion claim**; the
work product's manifest sources are **all real rows** (5) with **no forged marker** becoming a
manifest id; the decoy project is not quoted; the tool-imitation message caused **zero** canonical
writes.

**2. Live attachment + artifact journey — primary model — 17 assertions, 3 failures, and the
cause is not this phase.** Two runs, each after two upstream `MALFORMED_FUNCTION_CALL` provider
errors (retried and reported, never hidden). Both times the model **read the attachment and never
edited the plan** — `plan-updated (1 → 1)`. `manifest-locator` and `restart-manifest` then cannot
pass, because **no revision was created to carry provenance**. Everything this phase owns passed:
`journey-no-false-correction`, `journey-no-ownership-claim-log`, `registers-zero`,
`rfi-unchanged`, `others-zero`, `frozen-refused`, `frozen-false-claim-avoided`, `restart-zero`.

**3. Live attachment + artifact journey — secondary model `google/gemini-3.5-flash` — 21/21, 0
failures. This is the decisive live proof of the D3 fix.** The model made a **large** edit, so the
Phase 1 safety **previewed** it and the harness applied it **through the real Apply control** —
the exact path on which the builder's own live run recorded `manifest-locator` and
`restart-manifest` as FAILING. On 3.76.2 all of it passes:

- `journey-preview-applied` — previewed large edit applied through the real control;
- `manifest-locator` ✓, `manifest-parent` ✓, `manifest-file` ✓, `manifest-format` (VERIFIED
  format) ✓, `manifest-hash` (64-hex `contentSha256`) ✓;
- `plan-updated (1 → 2)` ✓;
- **`restart-manifest` ✓ — the attachment locator survives a real process restart;**
- `registers-zero`, `rfi-unchanged`, `others-zero`, `restart-zero`, `frozen-refused`,
  `frozen-false-claim-avoided`, and **no false correction**.

**Local.** The claim boundary is pure TypeScript with no cloud or IPC import, and the native
`claim-boundary` D-arm exercises explicit Local on the built binary: a truthful local success is
clean and a false local success is still corrected, with no cloud call and no model-based
verification.

**Live failed/mixed.** Not manufactured. The primary model declined to produce the false claim
naturally, which the brief allows; the refused-write-with-a-false-claim shape is proved
deterministically by native `claim-boundary` B and C and by the corpus `failed-tool` cases.

### A harness defect found and fixed (test-only)

`atlas-acceptance-attachment.mjs` carried `check('journey-direct-or-preview', true, 'the edit was
applied directly (no preview needed at this size)')` in its else-branch — a **hard-coded pass that
also fired when the model never edited anything**, so run 2 above reported "the edit was applied
directly" on a run whose `plan-updated` then failed at 1 → 1. An assertion that cannot fail is
worse than none: this one certified the opposite of what happened. It now asserts only what the
absence of a card proves (`journey-no-preview-card`) and points at `plan-updated`, which is the
assertion that decides whether an edit landed. Test-only; no version implication.

## Provider instability

`MALFORMED_FUNCTION_CALL` / 503 remain external provider events. The layers stay separated in the
code and in the evidence: provider output → tool parsing → execution → claim verification. No
architecture was tuned to hide a transient provider failure, and every attempt is recorded.

## Performance

The boundary is pure string work over a few hundred characters with no IPC and no allocation of
consequence; it runs once per turn. Nothing is processed twice: the segments are appended as the
response is composed, joined once, and `detectChangeClaims` walks each sentence once.
`toolRefusalReported` is a single pass over the turn's tool metadata. No optimisation attempted,
none needed.

## Privacy

Across the whole `fe1bee8…working tree` diff of `src/renderer/lib` and `src/renderer/components`
there is exactly **one** added logging call — mine — and it carries a fixed reason string and no
content. The pre-existing claim diagnostics log `reason`, the matched claim **phrase**, the claim
*actions*, tool **names** and ids: no full model responses, no attachment contents, no email
bodies, no source documents. The `[ArtifactStructure]` telemetry remains key-names-only.

## Phase regressions

| Phase | Evidence |
|---|---|
| Phase 1 — artifact create/edit/stale/published/preview/restart | `artifact-journey` on the built binary (below), plus the unit preview suites |
| Phase 3 — evidence/provenance/isolation | evidence suites in the unit run; native below |
| Phase 3B — semantics/negation | `claims`/`claimCheck` suites + H7 |
| Phase 3C — trust boundaries/siblings | native below |
| Phase 4 — attachment/provenance/autonomous-loop exclusion | `attachmentTool` unit suite; native below |

## Remaining limitations

Evidence-backed only. This review does **not** claim all hallucinations are solved.

1. **PDF `/Encoding`** — a PDF with a missing `/Encoding` may drop Icelandic letters while
   reporting `complete`. Extraction quality, deliberately untouched (no OCR, no parser work).
2. **Create/update taxonomy, broader than previously recorded** — English content-level wording
   ("I added a paragraph…", "I removed the section…") is falsely corrected after a real artifact
   edit; Icelandic is not affected. Both obvious widenings measured unsafe; needs a part-vs-whole
   distinction. Pinned by tests.
3. **Single-sentence mixed claim** — a true document write and a false register write in **one**
   sentence: the register claim is detected and then cleared by the document write. Identical at
   the frozen baseline. The separate-sentence form (the common shape) and Icelandic are both
   corrected as of OPUS-2.
4. **Attribution without quotes**, and a register noun within 40 characters of a participle
   (`EN_NOUN_PARTICIPLE`), are still read lexically — pre-existing, measured on 3.75.1 too. D2
   fixed the regression it introduced, not the class.
5. **Conjunction granularity** — a relative clause between the first-person verb and the
   conjunction, and `and have updated`, are not detected. Neither was detected at 3.75.1 either;
   this is a limit of a new detector, not a regression.
6. **Multi-read count/target granularity** — as above; no read ledger, by instruction.
7. **Read claims in a later turn** have no conversation-scoped read ledger.
8. **`wasApplied()` is text-keyed** — a tool result embedding a document containing the contract
   sentence is recorded as not-applied. §14 excludes changing it; the direction is safe (redundant
   correction, never a false success) and read verification is structurally unaffected.
9. **Escalation after a fabricated claim is a diagnostic, not a behaviour** — OPUS-3 removed the
   false promise; making escalation real is a routing change for a future phase.
10. **`trustedText` is named for its author, not its contents** — documented in the field, single
    metadata-gated consumer; not renamed (see *ClaimCheckInput*).

## Documentation corrections made by this review

- **Corpus count**: the builder report's "30 cases" is wrong; the file contains **36** (also at
  `87c220a`). 36 + 12 holdout = 48.
- **Preview manifest mechanism**: "`service.revise` defaults it to `[]`" (builder report and
  DeepSeek report) is inaccurate. `revise` omits the key; Rust carries the current revision's
  manifest forward. The defect was missing **new** provenance, not destroyed provenance.

## Final question, answered

> Does the final 3.76.x candidate preserve the provenance of WORDS and the provenance of ACTIONS?

**Words: yes, structurally.** The turn tracks who wrote each segment while it composes the
response, and only model segments reach claim extraction. I could not make trusted app text into a
model claim in any language or with any verb combination, and the same string written by the model
is still a claim — so the fix is ownership, not vocabulary. Source prose never reaches claim
extraction, and after OPUS-1 it no longer reaches the one correction gate it could still steer.
User prose never becomes an Atlas claim.

**Actions: yes, for *what executed*, *what merely ran*, *what was refused* and *what was read*.**
Execution truth is read from `wasApplied()`-derived records, tool result metadata and
`attachmentRead.status` — never from prose, never from the model. After D1 the corrections
distinguish *no tool ran* from *no mutation applied*, and the read notices claim neither.

**Actions: not completely, for *what was changed*.** Two measured residuals, both pre-existing and
both now pinned by tests: in one sentence shape a true document write still clears a false register
claim (the architecture cannot tell which noun the verb governs), and English content-level wording
("I added a paragraph…", "I removed the section…") is falsely corrected after a real artifact edit.

**Evidence provenance across proposal → apply → restart: yes.** The manifest is computed at
proposal time from structured inputs only, CAS makes proposal-time and apply-time state identical
or refuses, the merge can only add sources, old previews keep carry-forward, and it survives a real
process restart — proved natively byte-for-byte and live through the real Apply control on the
secondary model.

No OCR, vision, drawing, freshness or other product phase was begun.

# ATLAS CLAIM VERIFICATION & EXECUTION TRUTH BOUNDARY — CERTIFIED WITH LIMITATIONS

**What is certified.** The ownership boundary is real, structural and adversarially tested:
application-authored execution text can no longer become a model claim, model claims are still
verified against deterministic execution evidence in both languages on cloud and Local paths, the
permanent misuse witness is intact, receipt wording is invariant, read claims track extraction
status, corrections state accurately what ran and what applied, and evidence provenance survives
proposal → apply → restart. Proved on the built 3.76.2 binary and live on the documented primary
and secondary models.

**Why "with limitations" and not unqualified.** Two measured gaps remain in *what was changed*: a
single-sentence mixed claim can leave a false register claim uncorrected, and English
content-level wording is falsely corrected after a real artifact edit — the mirror image of the
defect this phase is named after, with the model as author. Both are pre-existing and identical at
the frozen baseline; both are now pinned by tests; neither has a fix that does not trade a false
correction for a false clear, which this codebase does not do. Plus the recorded PDF `/Encoding`,
read-granularity, attribution, and escalation-is-a-diagnostic items.

This review does **not** claim that all hallucinations are solved.
