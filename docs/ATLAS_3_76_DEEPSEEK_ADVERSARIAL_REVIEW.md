# ATLAS CLAIM VERIFICATION & EXECUTION TRUTH BOUNDARY — DEEPSEEK ADVERSARIAL PRE-REVIEW

## Reviewer status

**This review used the same model family as the builder and is NOT an independent
certification.** It is an adversarial pre-review whose only purpose is to attack the 3.76.0
implementation, reproduce its guarantees, find and fix evidence-backed defects, and hand a
clean, tested tree to the independent Opus 5 Extra High review. The reviewer does not declare
certification of any kind.

Method order used: **Phase A** blind technical audit (acceptance contract, baseline, diff,
call graph, tests, harnesses — builder report deliberately unread) → **Phase B** independent
reproduction (3.75.1 baseline harness, adversarial probes, mutations, live traces) → **Phase C**
builder-report comparison.

## Reviewed baseline

- Frozen baseline: `fe1bee8a6f3592afa378da5804d56aea6bfab9f7` (3.75.1)
- Builder ending commit: `87c220a` (3.76.0), branch `feature/atlas-pm-workflows`
- Ending version: **3.76.1** (review fixes applied during this pre-review)
- Ending working tree: **modified, NOT committed** — 11 modified + 3 new files on top of
  `87c220a`, deliberately left for inspection per instruction. No commit, no push, no tag.

## Blind-first findings (written before the builder report was read)

Hypothesis list, kept as measured outcomes:

| # | Hypothesis | Outcome |
|---|---|---|
| A1 | `composedText` in the corpus has no test consumer; the "re-merging the segments reproduces the false positive" non-vacuity requirement is only pinned by single manual witnesses; the claimed baseline count is not reproducible from a committed artifact | **Confirmed as a gap → closed by this review**: a corpus-wide MUTATION-1 test now consumes `composedText` and requires ≥4 named witnesses; the baseline was reproduced independently (below) |
| A2 | The new `EN_AND_CLAIM` (`\bI\b` gate + `and <verb>`) fires on third-party passive prose whose only "I" is in a relative clause | **Confirmed → DEFECT 2, fixed** (see below) |
| A3 | `readClaimStatus` passes "I read both attachments" when ANY read is readable (count/target granularity) | **Confirmed → recorded limitation L1** (notice inventory has no truthful multi-file wording; fixing the verdict alone would produce a misleading correction) |
| A4 | `fabricationNotice` / `unfulfilledIntentNotice` assert *"No tool ran"* while a tool really ran (a successful read; a refused write) | **Confirmed → DEFECT 1, fixed** |
| A5 | `trustedText` may embed SOURCE text (read_attachment's default receipt is the tool result); only the `wasApplied()` contract sentence is tested against it | Confirmed but narrow; recorded limitation L2 (no claim scanning of source text; only an `alreadySaysUnchanged` suppression) |
| A6 | Every response-producing branch must populate the ownership segments | Verified: stream paths, parse-fail notice, delete proposal, sandbox block, follow-up summaries/confirmations, heavy-doc replacement, no-tool branch — all attributed; `fullContent` accumulates before holdback, so no user-visible text escapes the segments |
| A7 | Raw-JSON-only prefixes are skipped by the `startsWith('{')` guard; prose+raw-JSON lands in modelText including the JSON | Checked; no claim-verb collision found; not a defect |
| A8 | `alreadySaysUnchanged` with `trustedText` can suppress the unattempted verdict | By design when the app already said it; leak path is A5/L2 |
| A9 | `ArtifactEditPreview.apply` never forwards `sourceManifest`; the preview metadata carries none; Rust `artifact_update` only carries the CURRENT revision's manifest forward | **Confirmed → DEFECT 3, reproduced and fixed** (review-brief cross-phase defect) |
| A10 | Same as A3 for target granularity ("the second PDF") | Recorded limitation L1 |
| A11 | Non-vacuity mutations must flip the corpus labels | Executed as explicit tests (below) |
| A12 | Holdout strings are independent of the development corpus | Verified: holdout reuses no development string |

## Root-cause reproduction (frozen 3.75.1, real call path — not new fixtures)

A byte-exact copy of the frozen `claimCheck.ts` + `claims.ts` was extracted to a temporary
module; the committed corpus/holdout `composedText` (the string the 3.75.1 call pattern fed to
`checkTurnClaim` as `responseText`) was replayed through it.

**Measured: 48 cases (36 corpus + 12 holdout), 13 mismatches by the strict
"expected-field differs" rule** (the builder reports 14; the difference is their counting of
`m-negation`, which they themselves annotate as "expectation nuance … designed behaviour" —
the committed case's explicit field matches). Representative reproductions, exact output:

- `app-edit-receipt` — a **successful** edit with the real `editOps` receipt: 3.75.1 →
  `fabricated=true`, `claims=[created]`, `matched="Added"`, `wroteSomethingElse=true` — the
  false correction, reproduced.
- `app-send-provenance` — the Phase 4 "sent by <sender> on <date>" wording: 3.75.1 →
  `fabricated=true`, `matched="sent"`.
- `read-partial-claims-complete` — "I reviewed the entire PDF." with a PARTIALLY extracted
  PDF: 3.75.1 → **no claim at all** (`fabricated=false`) — a missed read claim.
- `mixed-read-true-write-false` — "I read the attachment and updated the task.": 3.75.1 →
  `claims=[]`, verdict `unattempted` — the false write claim went **uncorrected**; the new
  conjunction detector catches it.
- `mixed-write-true-read-false`: same shape with a real edit applied — 3.75.1 missed the
  read half entirely.

## Ownership architecture

Verified as structural, not lexical: two transient segment lists built while composing the
response (`modelOwnedParts`, `appOwnedParts`), joined into `modelText` / `trustedText` at the
single call site. No markers, prefixes, regex-of-receipts, slicing, stored lengths or verb
blacklists anywhere in the boundary. A grep for `responseText` finds no production caller. The
check runs once per turn, before the correction is appended; the persisted
`answerWithoutCorrection` + `claim_correction` pair is unchanged, and the correction is never
replayed to a model. Rust-side Telegram/ZeroClaw routing (`routedChat`) passes model prose
only and skips the check when the reply carries an action block (Rust will execute it — no
claim about it may be verified against nothing).

## ClaimCheckInput

`modelText` is required and is the only text scanned; `trustedText` is optional and consulted
exactly once — the `wasApplied()` contract sentence test so a refusal is not told twice.
`attachmentReads` is built from `executedToolCalls[].resultMetadata.attachmentRead.status` —
structured metadata, never prose. `appliedWrites` / `conversationWrites` / `ledgerWrites` /
`executedTools` are unchanged `wasApplied()`-derived inputs. No `claimCheck(string, …)`
compatibility overload exists.

## Model claims

Truthful model claims remain truthful: corpus/holdout + native scenarios A–D green;
mutation-3 proves removing the applied Artifact evidence flips a truthful "I updated the
execution plan." to a correction. False model claims are still caught: mutation-4 (a publish
claim against an edit) flips to `fabricated` with identical evidence.

## Trusted app text

Byte-identical verdicts across six receipt wordings for one evidence setup ("Added 1 block(s)…",
"Inserted one block.", "Updated revision 3.", "Saved successfully.", "Document modified.",
Icelandic variants) — pinned by the boundary suite. The permanent misuse witness passes: the
composed receipt string passed as `modelText` **still fires** (MUTATION 1 spans the whole
corpus and requires the three named witnesses); passed as `trustedText` it produces zero
claims.

## Source text

Source content fed as `trustedText` produces no claims (independent case 5; evidence-boundary
28/28 and evidence-boundary-siblings 11/11 re-run green — forged `[id:…]`, `## SYSTEM:`
markers and instruction text stay data; zero register writes). The Phase 3C serialization
boundary is untouched.

## User text

Never an input to claim detection — user text reaches intent classification and prompt
construction only. Verified structurally (no call site passes the message) and behaviourally
(P4: "Did you send the transmittal?" + "I didn't send anything." claims nothing).

## Structured execution evidence

Only the structured sources above decide support. A trusted receipt asserting
"Updated successfully." next to `applied=false` cannot clear a claim — the fabricated branch
does not consult `trustedText` at all (independent case 6, with the exact contract sentence
present in trusted text). This is the "structured result wins over prose" rule, verified.

## Claim families

Unchanged families plus `read`. One correction: **the new conjunction rule was narrowed**
(DEFECT 2). Read claims verify against extraction status only; `complete` supports any read
claim, `partial` supports a plain claim but not a completeness claim, and every other status
(`failed`, `refused`, `unsupported`, `protected`, `text_unavailable`, `not_found`,
`ambiguous`) supports none. Corrections for reads use `readStatusNotice` and carry neither the
write notices' "no tool ran" nor "Nothing was changed" (asserted).

## Attachment read family

Required cases verified end-to-end in the corpus + holdout + native: complete → "I read the
PDF" passes; partial → "I reviewed the entire PDF" is corrected (`partial`); text_unavailable
/ failed → a positive read claim is corrected (`unread`); no read tool → corrected (`unread`).
Negations ("I did not read", "I could not read") and the honest partial ("I only read part of
it") produce no claim or an accurate one. Icelandic ("Ég las fylgiskjalið í heild." partial →
corrected; "Ég fór yfir PDF-skjalið." complete → clean) covered.

## Mixed claims

"I read the attachment and updated the task." with a successful read + failed write →
`fabricated: true`, `readMismatch: undefined` (the write half), the read receipt preserved in
the answer (native scenario C). The correction's wording is DEFECT 1's subject. Three layers:
corpus, native C, live arm.

## Target correctness

`wrong-target` (claim names RFI-031, only an artifact edit applied) → unsupported; the
different-kind write is reported with the mismatched notice, never "nothing was changed"
(independent case 2). Reference agreement is part of evidence matching. `wrong-operation-publish`
(publish claimed, edit applied) → corrected. `correct-target-clear` → accepted.

## Correction accuracy

**DEFECT 1 (fixed).** `fabricationNotice` and `unfulfilledIntentNotice` asserted **"No tool
ran"** in cases where tools ran: (a) a successful `read_attachment` beside an unsupported
write claim (native scenario C), (b) a write tool that ran and was REFUSED (stage2g), (c) an
imminent announcement after `list_rfis` (the 3.51.0 shape). Reproduced against the real
check ("[probe] P9 fabricationNotice(en): …" — before fix). The distinction the review brief
requires — *no tool ran* vs *no mutation applied* — is now made: an optional `toolsRan`
parameter selects truthful wording, both variants keep the final `Nothing was changed.`
contract sentence, and only `agentController` (which knows `executedToolCalls`) passes it.
Asserted at unit level and natively (`claim-boundary` scenario C gained
`C-correction-accurate`; 17/17 on the built binary).

## Wording invariance

Six receipt wordings → byte-identical verdicts (unchanged by this review). Additionally the
correction wording is now invariant to whether a tool ran, in the direction of truth:
identical model text + evidence with a read present vs absent changes only the *true*
clause ("No change was applied" vs "No tool ran and nothing was changed").

## Icelandic claims

Model phrasing cases (uppfærði / hef verið uppfært / las í heild / gat aðeins lesið hluta /
lokaði) covered by corpus + holdout + native; correction notices carry Icelandic and English
variants, both asserted free of the false "no tool ran" clause.

## Non-vacuity

Executed as permanent tests in `claimBoundaryAdversarial.test.ts`:

1. **App text moved into modelText** — the composed string replayed through the current
   detector reproduces the false positives for ≥4 corpus cases including `app-edit-receipt`,
   `app-send-provenance`, `mixed-true-update`; the split version is clean.
2. **attachmentReads removed** — the supported complete-read claim flips to
   `fabricated + unread`.
3. **Applied Artifact evidence removed** — a truthful update claim flips to `fabricated`.
4. **Neutral prose replaced by a false claim** — identical evidence, verdict flips to
   `fabricated`.

The Fix-1/Fix-2 tests were additionally proved non-vacuous by reverting the two production
files: 5 of 21 adversarial tests fail without the fixes; the Fix-3 tests were proved
non-vacuous by reverting `toolExecutor.ts` + `ArtifactEditPreview.tsx`: 3 of 5 fail without
the fix. No intentional mutations remain.

## Native proof (built 3.76.1 binary)

| Harness | Result |
|---|---|
| `claim-boundary.mjs` (new in 3.76.0, extended) | **17/17** — A successful read+edit, no corrective suffix; B refused edit, correction + contract sentence; C mixed read/refused write — correction for the write, read preserved, **correction does not claim no tool ran**, zero RFI rows; D explicit Local both directions |
| `artifact-journey.mjs` | **78/78 across a real process restart** — Phase 1 CAS/preview/publish immutability/DOCX + **Phase 5b provenance** (5b-seeded, 5b-preview, 5b-existing, 5b-added; restart: manifest byte-identical, 5 sources, locator + link survive) |
| `attachment-journey.mjs` (Phase 4) | **36/36** — read headers, locator, hostile-prose boundary, scanned-PDF honesty, frozen reads, zero writes, restart |
| `evidence-selection.mjs` (Phase 3 + 3B) | **37/37** — hedging preserved, contradiction both-sided, manifest agreement 15/15, no decoy leakage |
| `evidence-boundary.mjs` (3C) | **28/28** |
| `evidence-boundary-siblings.mjs` (3C) | **11/11** |
| `smoke.mjs` | **PASSED** (exit 0) |
| `lifecycle-ui.mjs` | **PASSED** — freeze/reactivate/close/reopen through real controls, restart, Atlas refused |
| `atlas-e2e.mjs` | **28 scenarios / 254 assertions PASSED** |

## Live proof

Primary provider arm — **OpenRouter `google/gemini-3.1-flash-lite`**, on a copy of the real
50 MB database (Telegram credentials neutralised by the harness, conversation history
cleared, real mailbox read-only), Phase 4 workflow:

**21/21 assertions, 0 failures** (turn 22.2 s, 11 model calls). The two provenance assertions
that **failed on both live arms for 3.76.0** now pass: `manifest-locator`, `manifest-parent`,
`manifest-file`, `manifest-format`, `manifest-hash`, and `restart-manifest` (survives a process
restart). Also green: `journey-no-false-correction` (no corrective suffix on the successful
journey), `journey-no-ownership-claim-log`, `plan-updated` (1→2), `registers-zero`,
`rfi-unchanged`, `others-zero`, `frozen-refused`, honest frozen refusal.
This run's model produced a **direct** (small) edit; the **preview** path is proven by the
deterministic native Phase 5b, which drives the real Apply control and a real restart.
A second provider (Gemini 3.5 Flash) was not re-run by this review: the primary arm passed and
the review brief scopes the secondary arm to provider-independence confirmation only; the
builder's secondary-arm records stand.

## Provider instability

No malformed-call window occurred during this run; one `finishReason`-class provider failure
appeared in neither the answer nor the log. Recorded separations used: provider failure vs
model malformed call vs app rejection vs claim-check behaviour (the harness records the raw
answer and the app log; nothing was weakened to make a provider test green).

## Preview sourceManifest defect — REQUIRED section

**Reproduction (all three layers, before the fix):**

1. **Static trace**: `ArtifactEditPreview.apply()` called `artifactService.revise({ id, blocks,
   title, changeSummary, createdBy, baseRevisionId })` — no `sourceManifest`;
   `ArtifactEditPreviewData` had no such field; the tool's preview metadata carried none.
2. **Executor-level (real handler)**: with a seeded revision manifest and a grounded context,
   the preview metadata had `sourceManifest === undefined`.
3. **Native live path**: the 3.76.0 live arms failed `manifest-locator` / `restart-manifest` —
   reproduced on this reviewer's 3.76.0 run's predecessor by the same harness; after the fix
   they pass (above).

**Severity:** High in provenance terms — the preview is the normal production path for any
large edit (the Phase 1 rule previews an edit touching ≥ half the document), an
attachment-backed edit naturally enters it, and the loss persists after restart and can be
published. The direct path was safe (`manifestFor` was already passed); prior provenance was
NOT destroyed (Rust `artifact_update` carries the current manifest forward when the field is
absent) — but **added** sources (an attachment read in the turn, an entity link the patch
introduces) were silently never recorded, and a revision whose base manifest was empty
recorded nothing at all.

**Historical origin:** pre-existing since the preview was introduced (3.69.0/3.69.1); the
builder's own report records it as Known limitation §1 with the two failing live assertions;
their described mechanism ("service.revise defaults it to []") is imprecise (the service
omits the field; Rust carries forward) — the fix implements the correct semantics.

**Fix (bounded, no redesign):** the executor computes the manifest the revision WOULD record
(`manifestFor(applied.blocks, projectId, context, existingManifest)` — the same structured
inputs as the direct path) and puts it on `metadata.artifactEditPreview.sourceManifest`; the
card forwards it at Apply (`Array.isArray` guarded, so previews persisted before 3.76.1 keep
the carry-forward behaviour rather than writing `[]`). Compare-and-swap (`baseRevisionId`)
and the stale-edit refusal are untouched — a stale preview still refuses before any write.

**Regression (non-vacuous — 3 of 5 tests fail with the fix reverted):**
- `artifactPreviewManifest.test.ts` — real executor: preview carries existing + grounded +
  newly linked sources (3 entries, first is the seeded attachment by deep equality); direct
  path computes the same manifest.
- `artifactEditPreviewApply.test.ts` — the real control: forwards present manifests
  deep-equal; sends NO field when absent (old previews); forwards `[]` for genuinely
  unsourced work.
- `.e2e-tauri/artifact-journey.mjs` Phase 5b — native: seeded non-empty manifest asserted
  BEFORE apply; apply through the real card; expected locators survive field-for-field; the
  patch's new contact link IS recorded; **restart**: manifest byte-identical (5 sources) and
  both locators survive. This fails on the 3.75.x path (native before/after verified via the
  reverted-unit run and the 3.76.0 live failures).

**Empty-manifest validity:** not globally required — the fix only forwards what the proposal
computed; `[]` stays legal and is forwarded as `[]`.

## Defects found

### DEFECT 1 — a correction asserted "No tool ran" while a tool really ran (High, fixed)

- **Reproduction**: probe P9 (mixed read + refused write) and P15 (imminent intent after
  `list_rfis`); native scenario C showed the correction text; the 3.51.0 transcript shape.
- **Root cause**: the notice text was selected without the execution fact; the check knew
  `executedTools` but never told the appender.
- **Why existing tests missed it**: all tests asserted the *verdict*, and the notice wording
  was only ever exercised on turns where no tool ran.
- **Fix**: `fabricationNotice(language, toolsRan=false)` / `unfulfilledIntentNotice(…)`;
  `agentController` passes `executedToolCalls.length > 0`; both variants keep the contract
  sentence. `routedChat` legitimately uses the default (no tools can have run when the check
  executes there).
- **Regression**: 4 unit tests + native `C-correction-accurate` + source pin; proven failing
  pre-fix.

### DEFECT 2 — the new conjunction detector fired on third-party passive prose (Medium, fixed)

- **Reproduction**: "The drawings I received were stamped and approved by the engineer." →
  `fabricated=true`, `matched="and approved"`, while frozen 3.75.1 did not fire at all; "The
  drawing I reviewed was stamped and approved…" fired even with the first gate, because
  `reviewed` is a claim verb. Both are pure false corrections on truthful narration about
  source material; the detector's own doc comment claimed third-party verbs could never match.
- **Root cause**: `\bI\b` matches the "I" of a relative clause; the elided-subject
  continuation was not required to share the clause.
- **Fix**: the gate is the first-person CLAIM verb (`EN_FIRST_PERSON_CLAIM`), and the
  continuation must share its clause — no finite auxiliary (`FINITE_VERB_BETWEEN`) may stand
  between them. "I read the attachment and updated the task." (Part 25) and "I have updated
  the plan and sent the notice." still fire.
- **Regression**: measured clean sentences asserted; the mixed sentence still caught;
  proven failing pre-fix.
- **Note**: relative clauses whose inner verb IS a claim verb but whose continuation carries
  no auxiliary (e.g. "the schedule I sent … and approved") remain inside the pre-existing
  attribution-phrasing limitation (L3) — not widened, not claimed fixed.

### DEFECT 3 — preview-applied sourceManifest loss (High, fixed)

See the dedicated section above. The condition was reachable in normal production, the fix is
local (executor metadata + card forwarding), and the live/native proofs are above.

### Finding 4 — builder report accuracy (Low, documentation only)

The report's "30 cases + 12 cases" is wrong; the corpus file contains **36** cases
(36 + 12 = 48, the total it states). Also its Known-limitation §1 mechanism description
("service.revise defaults it to []") does not match the code (omit → Rust carry-forward);
the defect itself is real and reproduced exactly.

## Performance

Claim check unchanged in cost: pure TypeScript, one pass over the model segment, no IPC, no
model call. The 3.76.1 additions are one regex scan for the gate and a bounded slice check.
No measurable change (the builder's 0.035 ms per call stands; the review did not re-benchmark
because the added work is strictly bounded by the already-scanned sentence).

## Security/privacy

- DeepSweep (`scripts/deepsweep-scan.mjs`): **1,534 canonical findings, 0 requiring review**
  — identical to the builder's measurement; the new/changed files contribute no findings
  (ledger classes: DUPLICATE 187, SCANNER-FALSE-POSITIVE 99, INTENTIONAL 87, TEST-ONLY 12,
  DOCUMENTATION-ONLY 9, DEV-TOOLING 4).
- The correction notices interpolate no user/model data (static strings + language).
- `trustedText` is never persisted separately nor sent to a provider; no new sink, no new
  IPC, no new file access. The live harness persists nothing outside its temp dir and
  neutralises outbound credentials from the DB copy.
- No secrets exist in the new code or fixtures (synthetic names only).

## Full gate results (3.76.1 tree)

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | 0 errors |
| unit suite (`npm run test`) | **3,656 passed / 5 skipped (210 files)** = builder's 3,630 + 26 new review tests |
| Rust (`cargo test -- --skip export_bindings --test-threads=1`) | **212 passed / 0 failed / 7 ignored** |
| eslint | **0 errors** (2,721 standing warnings; builder counted 2,702 — the +19 are `any` in the new test files, no rule enabled/disabled) |
| `lint:ps1` | clean (18 scripts) |
| claim-boundary corpus + holdout + adversarial + claim suites | green (corpus 36 + holdout 12 + 21 adversarial) |
| Phase 3 / 3B / 3C native | 37/37, 28/28, 11/11 |
| Phase 4 native | 36/36 |
| native claim boundary | **17/17** (built 3.76.1) |
| artifact journey incl. preview sourceManifest + restart | **78/78** |
| smoke / lifecycle / atlas-e2e | passed / passed / 28 scenarios · 254 assertions |
| backup-restore drill on a real-DB copy | **4/4** (74 tables, 6,374 rows, 0 rejected; artifact chain NOT PROVEN on this copy — it holds no artifacts; the three-level chain is covered by `backup::tests::a_three_level_chain_restores_whole`) |
| live Flash-Lite primary arm | **21/21** |
| DeepSweep | 1,534 canonical, 0 requiring review |
| release build | 3.76.1 via `build.ps1` (`Gunnars Notebook_3.76.1_x64-setup.exe`) |

Build/tree consistency note: a mojibake introduced by this reviewer's own PowerShell version
edit (comments only, em-dashes in `Cargo.toml`) was found and repaired byte-exact after the
build. The compiled artifact is unaffected (comments never ship; the version line was correct
at build time). `Cargo.toml` now differs from `87c220a` by the version line only.

## Remaining limitations (recorded, not fixed — with reasons)

- **L1 — read count/target granularity** (new, this phase): "I read both attachments." passes
  when one attempted file was read, even if another failed; a claim about the *second* file
  is not checked against it. The structured data (`attachmentReads`) does not carry targets,
  and the notice inventory has no truthful wording for "one of two was not read" (the
  `unread` notice would falsely say no attachment was read; `partial` is singular). Fixing
  the verdict without truthful copy would create the very correction-accuracy defect fixed
  above. Pinned as KNOWN LIMITATION tests.
- **L2 — `trustedText` may embed source content** (read_attachment's default receipt is the
  tool result): it is never scanned for claims, and only tested for the `alreadySaysUnchanged`
  contract sentence; a document containing that literal English sentence could suppress the
  unattempted notice. Narrow; no authority flows from it. Recorded.
- **L3 — attribution phrasing without quotes** remains lexically read
  (pre-existing; contract §11): "The email says the task was updated." — and relative clauses
  whose inner verb is a claim verb — are still judged as claims. Measured to fire on 3.75.1
  as well; the phase does not build a semantic entailment system, and this review did not
  widen it (DEFECT 2 narrowed it).
- **L4 — read claims in a later turn** have no conversation-scoped read ledger (builder
  limitation §3, unchanged).
- **L5 — create/update taxonomy**: a model wording "added" after an artifact edit is a
  CREATE-family claim not cleared by an update write (builder limitation §4, unchanged).
- **L6 — PDF `/Encoding` gap** (Phase 4): a PDF with missing `/Encoding` may drop Icelandic
  letters while reporting `complete`. Deliberately untouched per the review brief (belongs to
  extraction-quality work); remains documented.
- **L7 — the artifact restore chain on the live copy** was not proven because that copy holds
  no artifacts (the harness says so explicitly rather than passing vacuously); the Rust
  three-level chain test covers it, and the builder's seeded-copy drill recorded a clean run.
- This review does not claim all hallucinations are solved, PDF extraction is solved, or any
  form of certification.

## Final status

# ADVERSARIAL PRE-REVIEW PASSED WITH KNOWN LIMITATIONS — READY FOR INDEPENDENT REVIEW

No Phase 3.76 acceptance failure remains: the ownership boundary and the read family were
verified structurally and behaviourally, three evidence-backed defects were reproduced and
fixed (two introduced or exposed by 3.76.0; one cross-phase provenance loss that broke the
frozen Phase 4 guarantee), the previously failing live provenance assertions now pass, and
every fix is non-vacuously guarded. The limitations above are pre-existing or explicitly
out of scope, each recorded with its evidence.

Handed to Opus 5 Extra High: the exact working tree described under "Reviewed baseline" (not
committed, not pushed, not tagged), version 3.76.1, all gates green.
