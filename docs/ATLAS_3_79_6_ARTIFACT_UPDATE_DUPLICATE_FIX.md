# ATLAS 3.79.6 — the explicit "update THIS work product" that executed nothing, and the duplicate V01 it produced

> **HISTORICAL (fix log).** Records the `f4352a6` edit-targeting / duplicate-V01 fix and
> its intermediate live results. The final certified 3.79.6 state is
> [`ATLAS_3_79_6_RELEASE_VERIFICATION.md`](ATLAS_3_79_6_RELEASE_VERIFICATION.md).

Baseline: frozen 3.79.5 candidate `9515c672226fd017dc539f4b002aa51742a1d6c2`.
Fix version: **3.79.6**. This is a patch bump (real field-discovered defect after 3.79.5).

## 1. The exact reproduction

A user asked Atlas, in full Icelandic, to update the EXISTING "V01 — Úttekt á núverandi
aðstæðum og undirbúningur niðurrifs" work product — additively, preserving images and
sections 1–10 and adding section 11, saving it as a new revision of the SAME document.
Atlas answered as if the mutation had succeeded, reporting an Artifact ID
(`art_27145930-…)`, `Revision: 03` and a block count — with no `edit_artifact` executed.
The production claim checker appended its correction ("Ekkert tól var keyrt … Nothing was
changed."), so the false success was caught — but the work was lost.

The UI then showed what looked like two V01 work products, one titled "… (Rev 02)" whose
canonical metadata said Revision 1, dated LATER than the artifact whose metadata said
Revision 2.

## 2. Canonical persisted state (read-only, from the live database)

`artifacts` (project `64517cf7-c161-4300-b131-af1733ba92c4`, the Ölgerðin project):

| id | title | type | status | current rev | created | updated |
|---|---|---|---|---|---|---|
| `art_be1f1c23-f323-4978-a57f-23ae94fa21d3` | V01 — Úttekt … niðurrifs | `checklist` | draft | **2** | 10:04:22 | 10:14:03 |
| `art_27145930-f856-4c0f-a419-a2d5015752e7` | V01 — Úttekt … niðurrifs **(Rev 02)** | `freeform_professional` | draft | **1** | 10:33:17 | 10:33:17 |

`artifact_revisions`:

| artifact | rev | blocks | visual_evidence | source_reference | headings | tables | created |
|---|---|---|---|---|---|---|---|
| `art_be1f1c23` | 1 | 24 | 5 | 0 | 9 | 1 | 10:04:22 |
| `art_be1f1c23` | 2 | 27 | 5 | 0 | 10 | 1 | 10:14:03 |
| `art_27145930` | 1 | 7 | 0 | 0 | 2 | 1 | 10:33:17 |

**These are TWO separate artifacts.** `art_27145930` was created at 10:33 by
`create_artifact` (`created_by = atlas`, `change_summary = "Initial version"`), with the
revision number simulated inside the TITLE ("(Rev 02)") and a different artifact type. Its
7 blocks are the section-11 material and an item table — the "much shorter Revision 2" the
user saw. The canonical `art_be1f1c23` revision 2 is 27 blocks, LARGER than revision 1, with
all 5 visual evidence blocks intact.

## 3. Root cause A — the named document was never resolved

`routeCapability` correctly settled `edit_artifact` for the Icelandic and English requests (the
write envelope authorised it; the executor implements it). But the pre-inference preflight that
hands the model the canonical id and block ids — `agentController`'s "document the request
NAMES" step — was gated on `capability.artifact?.type`. `detectType('V01 — Úttekt …')` is
`undefined` (no type keyword in the title), so the document was never resolved: the model was
handed a title, no id, and no block ids. A model with nothing to act on answers in prose.

## 4. Root cause B — the edit capability line did not say how to act

`renderCapabilityForPrompt`'s `edit_artifact` branch said only "Edit the artifact the user
named …" — no tool name, no patch vocabulary, no instruction to emit an action block, no
confirmation rule. The `create_artifact` branch has always named the tool and the canonical
`blocks` shape. On cloud, action blocks are the ONLY channel (native tool calling is off), so
the model has to be told to emit one.

## 5. Root cause C — a create could substitute for the edit, and a title could simulate a revision

Once the model, unable to edit, fell back to `create_artifact`, nothing refused it: the router
settled a create, the envelope allowed it, and the new title carried "(Rev 02)" because
revision numbering had nowhere else to live. Two artifacts of the same logical document is
exactly what the field produced.

## 5b. Root cause D — the artifact TYPE: a downstream mention, and a model override

The canonical V01 survey is stored as type `checklist` ("Gátlisti"), though it is a
professional existing-conditions survey. Two independent halves, both proven from the
byte-exact provider capture in `src/renderer/tests/fixtures/realSurvey3794.ts`:

- **The executor honoured the model over the app.** The capability line told the model
  `artifactType: "freeform_professional"` ("the application decided the type … never invent a
  type name of your own"), and the model wrote `"artifactType":"checklist"` anyway — the
  executor accepted it. A resolved valid type trivially replaced the app's decision. **This is
  what produced the field artifact** (`SURVEY_REQUEST_IS` has no type keyword at all, so the
  router had decided `freeform_professional`).
- **The router was first-match-wins over the whole message.** `detectedType` scanned every
  clause, so a downstream/future deliverable hijacked the type: a survey request ending
  "… verður hún notuð sem grunnur að framkvæmdaáætlun og gátlista" routed as `execution_plan`,
  "We will create the checklist later." as `checklist`, and "Create the survey, not the
  checklist." as `checklist` — none of them the requested survey.

**Fix.** `primaryArtifactType` reads the CREATE clause: the type it names is the requested
type; a create clause naming a durable document but no type is the professional default
(`freeform_professional`); two primary types is a multi-document request the one-artifact path
cannot honour, so the app decides nothing rather than picking by keyword order; only with no
create clause does a lone type keyword elsewhere decide. Downstream/future clauses — and the
negated ones `positiveRequestText` already drops — are excluded from every step. The executor
now treats `context.turnArtifactType` as authoritative: a model's own valid type cannot change
the type the request decided.

## 6. Implementation

- **`agentController`** — the named-document preflight now resolves by the TITLE the user
  typed (`artifactsNamedInMessage`/`preflightArtifactCandidates`, the same deterministic
  containment the register preflight uses), then by detected type, then by the sole document;
  two matches stay ambiguous and resolve nothing. The canonical document id is threaded into
  the turn as `turnArtifactId`.
- **`capability.ts`** — the `edit_artifact` capability line now names `edit_artifact`, says
  "ONE action block", lists the patch operations (`insert_blocks`, `replace_block`,
  `replace_section`, …), and states that the id/revision/block count may be reported ONLY from
  the tool result.
- **`toolExecutor.ts`** — `resolveArtifactForTool` binds to `context.turnArtifactId` when the
  call's own reference cannot settle the target (a fabricated `art_…` id, or a title shared by
  more than one document), so a hallucinated id can neither redirect nor lose the edit;
  `create_artifact` refuses when the request names/points at an existing document without
  asking for a new/separate one, or when the requested title carries a revision suffix whose
  base matches an existing artifact.
- **`writeEnvelope.ts`** — a work-product prohibition is PER-OP when the turn positively asks
  for a different document op ("edit it, do not create a new one" keeps the edit and refuses
  the create); a bare "Do not create a Work Product." stays a group prohibition.
- **`service.ts`** — a title reference matching two artifacts is `ambiguous` (never "the first
  exact one"), and the new pure helpers above.

## 7. Authority preservation

A prohibition still raises the `wasApplied()` contract sentence; a review-only turn still
performs no project write; a cross-project artifact is still refused; the `turnArtifactId` is a
HINT — every write still resolves and gates in `toolExecutor`. The narrowing applies only when
the turn both forbids an op AND positively asks for a different one.

## 8. No prose-only success

`claimCheck` is unchanged and remains the final boundary: the fabricated confirmation (id +
revision + block count, no tool) is still corrected; a real applied write is still cleared by
app evidence, and the verified confirmation is built from the tool result metadata.

## 9. Non-vacuity proof

Reverting each production file to `HEAD` and re-running the new regressions:

- `capability.ts` → 1 failure: *the capability line TELLS the model how to edit*.
- `writeEnvelope.ts` → 1 failure: *an edit that also forbids creating leaves the edit in
  authority and refuses the create*.
- `toolExecutor.ts` → 3 failures: the fabricated-id bind, the "(Rev 02)" duplicate refusal, the
  ambiguous-title bind.

## 10. Regression tests added

`src/renderer/tests/artifactExistingEdit3796.test.ts` — 30 cases covering the task's 14
requirements plus INVESTIGATION C's 9 (named-document resolution, authority, prohibition,
read-only, wrong project, ambiguity, fabricated id, no-tool claim, verified confirmation,
targeted edit preservation, visual/source survival, revision completeness, duplicate refusal,
revision-suffix refusal, type stability, restore-appends).
`src/renderer/tests/artifactRevisionHistory3796.test.tsx` — the history renders the COMPLETE
revision (heading, paragraph, table, both images, source reference) for the OLD revision too.
`artifactTargeting.test.ts` — updated to the invariant: two identical titles are ambiguous.

## 11. Native proof (built 3.79.6 binary)

`node .e2e-tauri/artifact-journey.mjs` — **93 assertions passed across a real process
restart**, including visual evidence surviving the restart and publication immutability.

## 12. Live Gemini Direct results — 3 Icelandic, 1 English

`gemini-3.1-flash-lite`, real mailbox-free journey on a COPY of the real database, `H-preserve`
step (the acceptance addition). Every run asserted: artifact count 1→1, same artifact id, type
unchanged, title unchanged with no "(Rev xx)", all prior blocks survived, visual evidence
survived, section 11 present, prior revision byte-for-byte immutable.

- Icelandic: **run 1 ✓, run 3 ✓, run 5 ✓** (3/3 required).
- English: **run 4 ✓** (1/1 required).

Recorded failures (not hidden): Icelandic runs 2 and 4, and English runs 1–3, ended with the
app's bounded-repair content guard refusing a model-emitted structure whose conversion would
have altered the text (`repair_content_changed`) — a SAFE refusal in which nothing changed and,
critically, artifact count stayed 1, the id and type were unchanged, every prior block
survived and the prior revision stayed immutable. The duplicate never recurred.

## 13. Canonical register writes

Zero. The `H-preserve` step and every run wrote no Task/RFI/Risk/Decision row; the isolation
fingerprint (`147 rows, hash stable`) held on every run.

## 14. Publication writes

The journey's E/G steps published 01 and 02 on the same artifact; publication 01 stayed
byte-identical and revision 01 unchanged.

## 15. Restart result

The journey restarts the application on the same database copy mid-run; content, history,
publications and the visual evidence all survived (`artifact-journey.mjs`, `H-preserve`).

## 16. Full gate results (3.79.6)

- `npx tsc --noEmit` → 0 errors.
- Unit: **4 050 passed / 8 skipped (238 files)**.
- Rust: **254 passed / 0 failed / 7 ignored** (`--skip export_bindings --test-threads=1`).
- `npm run lint` → 0 errors.
- `sourceEncoding.test.ts` — UTF-8 without BOM; the version files were rewritten through .NET
  `UTF8Encoding(false)` after a first attempt introduced a BOM and mojibake, both reverted.

## 17. Version bump

`package.json`, `src-tauri/Cargo.toml`, `src-tauri/tauri.conf.json`, `src-tauri/Cargo.lock`
3.79.5 → 3.79.6 (patch only).

## 18. Remaining limitations

- The intermittent `repair_content_changed` refusal is model-shape variance, not a defect: the
  model sometimes emits a whole-document structure on an edit turn, the ONE bounded repair
  alters content, and the guard refuses. Safe, but it costs the turn. The capability-line
  vocabulary reduces it; it does not eliminate it.
- The `H-preserve` live fixture carries no `visual_evidence` block (0 → 0), so "visual evidence
  survived" is asserted but vacuous in that fixture; visual survival is proved non-vacuously by
  `artifact-journey.mjs` (5 visual blocks across a restart) and by the unit regressions.
- The live journey's unrelated steps (C-site, G-rev02) showed single-step model variance
  between runs; each is independent of this fix.

## 19. Exact commits

`IMPLEMENTATION` — see the repository log for the 3.79.6 commit (hash reported in the task
result). Final HEAD: the 3.79.6 commit on `main`.

## Addendum — artifact type selection (root cause D)

- **Why the canonical V01 became `checklist`**: a production defect, two halves. (1) The
  executor honoured the model's `"artifactType":"checklist"` over the router's
  `freeform_professional` — proven byte-exact from the captured provider output. (2) The
  router's `detectedType` was first-match-wins over the whole message, so a downstream/future
  type mention hijacks the type.
- **Did 3.79.6 fix it?** Yes, and it did not fix it incidentally before this addendum — the
  first 3.79.6 commit changed neither the type resolution nor the executor's type handling.
- **Regressions added** (`src/renderer/tests/artifactTypeSelection3796.test.ts`, 11 cases,
  **7 of which fail against the first 3.79.6 tree**): IS survey with a future plan+checklist →
  `freeform_professional`; IS survey with "ekki búa til gátlista" → `freeform_professional`;
  EN survey + future checklist → `freeform_professional`; EN "Create the survey, not the
  checklist." → `freeform_professional`; explicit "Búðu til gátlista" / "Create a checklist" →
  `checklist`; "both a survey and a checklist" not chosen by keyword order →
  `freeform_professional`; the real survey fixture → `freeform_professional`; the executor
  override (model `checklist` vs decided `freeform_professional`); the reverse override; the
  no-decided-type caller honoured; an unknown type refused.
- **Persisted Artifacts remain untouched.** No reclassification or migration of the live V01
  rows was performed, and none is included in this change; the persisted `checklist` value
  stays as field evidence. The fix is proven only against copies, unit fixtures and the live
  acceptance's disposable-project copy.
- **Live**: the rebuilt acceptance's new `A-type` assertion is green on every run where the
  create succeeded — the stored type is the app-decided `execution_plan`, never the model's
  word. `H-preserve` (the edit addition) remained green on the IS and EN runs.

