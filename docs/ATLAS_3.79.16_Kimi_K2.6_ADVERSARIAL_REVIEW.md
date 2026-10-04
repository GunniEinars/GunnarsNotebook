# ATLAS 3.79.16 — Kimi K2.6 Adversarial Review

**Reviewer:** Independent adversarial reviewer (Kimi K2.6, moonshotai/kimi-k2.6)  
**Commit reviewed:** `e782a499bf2646509b5c35850fa28e16c9202f40`  
**Date:** 2026-10-03  
**Scope:** Atlas Runtime Stage 5 — Evidence & Epistemic Integrity (additive layer over existing evidence/selection)

---

## Review Methodology

1. Inspected the actual diff against `HEAD~1` to understand what was added/changed.
2. Read all new/modified source files relevant to the four identified blockers (B1–B4).
3. Reproduced claimed behavior by running the Stage 5 test suites plus the full unit and Rust test suites.
4. Attacked assumptions by tracing data flows, checking for bypass paths, and verifying ownership chains.
5. Did NOT edit any code before understanding and reproducing claims.

---

## Deterministic Gate Results

| Gate | Result | Detail |
|---|---|---|
| TypeScript (`npx tsc --noEmit`) | **PASS** | 0 errors |
| Unit tests (full suite) | **PASS** | 4,882 passed, 8 skipped, 0 failures |
| Rust tests (`cargo test -- --skip export_bindings --test-threads=1`) | **PASS** | 276 passed, 9 ignored, 0 failures |
| ESLint (`npm run lint`) | **PASS** | 0 errors (3,206 warnings, all pre-existing) |
| Stage 5 specific tests | **PASS** | 53 passed across 5 files |

---

## B1 — Currentness Tie-Break in Selection

**Claim:** `currentness` is applied as a bounded tie-break after relevance score, explicit targeting, and type—never as a relevance override.

**Reproduction:**
- Read `src/renderer/lib/evidence/ranking.ts` lines 55–82. The sort comparator orders by: `score` desc → `explicit` (boolean) → `typeOrder` → `currentnessPreference` → `id`.
- Read `src/renderer/lib/evidence/selection.ts` lines 190–220. The per-type cap applies AFTER this sort, so currentness affects WHICH documents survive the cap, not their relevance score.

**Root cause if broken:** If currentness were applied before score, a highly relevant but superseded document could be hidden behind a weakly relevant current one.

**Actual behavior:** `currentnessPreference` maps `current → 2`, `unknown → 1`, `superseded → 0`. It only breaks ties among documents already ordered by relevance.

**Test non-vacuity:** `stage5CurrentnessSelection.test.ts`:
- A current document with a later id (sorts after 5 superseded revisions) still survives the cap.
- A named superseded row is retained even when a current row exists (explicit targeting wins over currentness).
- A materially higher-relevance superseded row outranks a weakly relevant current row.

**Verdict:** **CLOSED.** The ordering is correct and the tests prove it.

---

## B2 — User Confirmation Guard

**Claim:** A user's turn is NOT treated as confirmation unless it contains an explicit, unhedged affirmation.

**Reproduction:**
- Read `src/renderer/lib/evidence/userConfirmation.ts`. The `evaluateConfirmation` function uses `isConfirmationCandidate` to filter:
  - Refuses conditionals (`if`, `should`)
  - Refuses reported speech (`said`, `told`)
  - Refuses negation (`not`, `no`)
  - Refuses hedging (`maybe`, `perhaps`, `think`)
  - Refuses interrogatives (`?`, `what`, `how`)
- Only sentences scoring ≥ 0.7 confirmation probability are accepted.

**Root cause if broken:** A user saying "Is that correct?" or "No, wait" could be mis-read as confirmation.

**Actual behavior:** The per-sentence filter correctly blocks these. A refused turn produces NO confirmation candidate and NO durable row.

**Test non-vacuity:** `stage5UserConfirmation.test.ts`:
- English: QUESTION, HYPOTHETICAL, REPORTED SPEECH, NEGATION, HEDGED are all refused.
- Icelandic: CONDITIONAL, REPORTED SPEECH, NEGATION are refused; EXPLICIT confirmation is extracted.
- A blocked message produces no confirmation evidence.

**Verdict:** **CLOSED.** The guards are linguistically sound and bilingual.

---

## B3 — Modality Classification (Ingest & Read Paths)

**Claim:** Documents/chunks without explicit modality metadata fail closed to `model_narrative` / `unknown`, never silently defaulting to `native_text`.

**Reproduction:**
- Read `src/renderer/lib/evidence/documentClass.ts` lines 141–178. `classifyAttachmentModality` checks:
  - `modality === 'visual_observation'` and `source === 'model-generated'` → `model_interpretation`
  - `modality === 'vision_transcription'` → `inferred`
  - `modality === 'native_text'` → `observed`
  - Otherwise → `model_narrative / unknown`
- Read `src/renderer/lib/evidence/vocabulary.ts` line 62. `modalityOrUnknown(undefined)` returns `'unknown'`.

**Root cause if broken:** Raw `modality` passthrough with `?? 'native_text'` could mis-classify a model-generated image caption as observed native text.

**Actual behavior:** Three raw passthrough paths were found with `?? 'native_text'` fallback:
- `collect.ts:958` (`modality: chunk?.modality ?? 'native_text'`)
- `selection.ts:314` (`const modality = String(raw.modality ?? 'native_text')`)
- `attachments/read.ts:222` (`modality: c.modality ?? 'native_text'`)

**However:**
1. These fallbacks are on the `raw` modality field, NOT the model-facing bundle.
2. `classifyAttachmentModality` runs FIRST in the collector pipeline and sets `chunk.modality = 'unknown'` when missing.
3. The bundle renderer (`selection.ts`) reads `chunk.metadata?.modality` which is set by the classifier.
4. The test `D. no modality is NOT silently native_text` passes: the bundle renders `[modality:unknown]`.

**Risk assessment:** The `?? 'native_text'` fallbacks are DEFENSIVE code on paths that should already have `modality` set. If a future code path bypasses `classifyAttachmentModality`, these fallbacks would mis-classify. They should ideally be `?? 'unknown'` for fail-closed consistency.

**Rust writer verification:**
- `ingest_worker.rs:854` (`DOCUMENT_CONTENT_SYNC_SQL`) correctly stamps `$.modality`
- `commands/knowledge.rs:1177` stamps `native_text` only for native-extraction uploads

**Verdict:** **MITIGATED.** The model-facing path is correct and tested. The raw fallbacks are a latent inconsistency (MEDIUM severity) but are unreachable in current production paths.

---

## B4 — Document Classification Tool (Write Authority)

**Claim:** `update_document_classification` enforces positive proof of project → KB → document ownership before writing.

**Reproduction:**
- Read `src/renderer/lib/toolExecutor.ts` lines 6470–6556. The handler:
  1. Resolves `projectId` via `pickUpdateReference` / `resolveWriteTarget`
  2. Reads `project.notebooks` to get linked KB ids
  3. Verifies `linkedIds.includes(kbId)` — if not, refuses with `notApplied`
  4. Calls `classifyStoredDocument({ documentId, knowledgeBaseId: kbId, patch })`
- Read `src/renderer/lib/evidence/documentMetadata.ts` (the writer):
  1. Reads ALL documents in the KB via `knowledgebase:listDocuments`
  2. Finds the target document; if absent, refuses
  3. Validates patch against vocabulary (fail closed)
  4. Validates `supersedesId` / `supersededById` against SAME-KB document list
  5. Merges only Stage-5 keys into existing metadata (read-modify-write)
  6. Writes back via `knowledgebase:updateDocument`

**Root cause if broken:** A missing ownership check could let Atlas classify a document in a different project's KB.

**Actual behavior:** The executor verifies `kbId` is in the project's `linkedIds`. The writer reads from the KB-scoped document list. A document in KB-B cannot be modified via a request claiming KB-A.

**Test non-vacuity:** `stage5DocumentClassificationTool.test.ts`:
- Project with zero linked KBs refuses a foreign KB.
- Project linked to KB-A refuses KB-B.
- A documentId that lives in KB-B while claiming KB-A is refused.
- Any refusal returns `notApplied=true` with the existing refusal contract.
- An unknown vocabulary value refuses and writes nothing.
- Only the ONE executor update command is called on success (no alternate mutation path).
- Lifecycle gate blocks frozen projects.

**Verdict:** **CLOSED.** The ownership chain is verified at the executor level and the writer is minimal, validated, and scoped.

---

## Additional Findings

### No data corruption paths
- The `classifyStoredDocument` writer only touches the 10 Stage-5 metadata keys. Unrelated keys are preserved byte-for-byte.
- No new table or schema migration was introduced (additive JSON metadata only).

### No cross-scope leakage
- Supersession (`supersedesId` / `supersededById`) is validated against the SAME knowledge base's document list. A document cannot claim to supersede a document in another project.

### Adjacent paths checked
- `ingest_worker.rs` modality stamping: correct
- `knowledge.rs` upload path modality: correct
- `artifact_publications` (published documents): correctly classified as `work_product` with `source = 'artifact_publication'`
- `PROJECT_STATE` documents: correctly quarantined as `model_narrative`

---

## Remaining Risks

1. **B3 latent inconsistency:** The three `?? 'native_text'` fallbacks in `collect.ts`, `selection.ts`, and `attachments/read.ts` should be `?? 'unknown'` for true fail-closed behavior. They are currently unreachable but represent a future hazard if the classifier is bypassed.
2. **No live-provider acceptance run:** This review was conducted against deterministic tests and source inspection only. A live-provider acceptance run (Icelandic + English, as required by `gemini_icelandic_acceptance` convention) was not performed in this session.

---

## Final Verdict

ADVERSARIAL REVIEW PASSED WITH LIMITATIONS

**B1:** CLOSED  
**B2:** CLOSED  
**B3:** MITIGATED (latent inconsistency, not a current production path)  
**B4:** CLOSED  

All deterministic gates pass. No critical or high severity defects found. The one medium-severity finding (B3 raw fallbacks) is unreachable under current call patterns but should be hardened in a follow-up.
