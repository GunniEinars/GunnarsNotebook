# ATLAS 3.79.6 — Artifact Edit Payload Reliability (whole-document echo)

> **HISTORICAL / SUPERSEDED.** This log records the failed `ac2fb511` candidate and the
> interim generalized fix. Its **"ARTIFACT EDIT CONTRACT STILL UNRELIABLE / not
> live-proven"** verdict describes an **intermediate** candidate and is **superseded by
> the final certification**: the certified 3.79.6 release is
> [`ATLAS_3_79_6_RELEASE_VERIFICATION.md`](ATLAS_3_79_6_RELEASE_VERIFICATION.md)
> (`44b04b4`, 7/7 acceptance attempts passed). Kept for forensic history.

**Date:** 2026-10-01
**Starting HEAD:** `ac2fb5118f4d4909185af8b6b45afb331654b21b` (the failed 3.79.6 candidate)
**Branch:** `feature/atlas-pm-workflows`
**Verdict:** **ARTIFACT EDIT CONTRACT STILL UNRELIABLE** — the one mandated live Gemini
diagnostic failed; the deterministic fix is green but NOT live-proven.

---

## 1. Starting HEAD and repository state

- HEAD = `ac2fb5118f4d4909185af8b6b45afb331654b21b`, branch `feature/atlas-pm-workflows`.
- The on-disk release binary was built at 13:18:45, i.e. from this exact commit.
- The 3.79.6 candidate's own production code is **byte-identical** to the earlier
  7/7-passing run at `17df395` — `git diff --name-only 17df395..ac2fb51` is only
  `.e2e-tauri/atlas-e2e.mjs`, `.e2e-tauri/fake-model-server.mjs` and one test file.
  The credential-free conclusion is therefore that Attempt 1's flip from pass to fail
  is **live Gemini structural variance**, not a code regression.

## 2. The failed certification evidence (retained)

`%TEMP%\gn_verify_3796_38900\report.json` (HEAD `ac2fb511`, Attempt 1, the only attempt run):

- answer: *"I couldn't safely apply that document change: converting the structure would
  have altered the text, so I left the document alone. Nothing was changed."*
- `revAdvanced: false` — revision 2 → 2; 27 blocks and 5 visuals untouched; no substitute.
- `repair_content_changed` is the classification behind that sentence (`toolExecutor.ts`
  `repairRefusalMessage`).

`%TEMP%\gn_verify_3796_38900\attempt_1.db` confirms the sequence through
`ai_model_performance`: one `stream_chat` (the turn), then one `chat` call returning a
small repair (~77 output tokens) — i.e. the ONE bounded structural repair ran and its
result was refused by the content fingerprint.

## 3. Exact raw failed Gemini payload — NOT RETAINED (limitation)

The task asks for the exact raw payload. **It is not retained anywhere:**

- `report.json` holds only the refusal text and the read-back checks.
- The renderer `[ArtifactStructure]` telemetry ring (`compatTelemetry.ts`) is in-memory
  and gone when the app exits; the in-app log store persists nothing.
- The persisted `logs\app.log` carries only Rust-side `[Tauri]` lines (searched for
  `insert_blocks`, `ArtifactStructure`, `edit_artifact`, `shapeKeys`, `blk_munxuo1u` — 0 matches).
- The work-DB copy and its WAL contain the user prompt and the assistant refusal, not the
  model's raw action JSON (binary-scanned for `insert_blocks`, `afterId`, the repair
  prompt, `repair_content_changed` — all absent).

The payload could only be established by **elimination** from the classification and the
repair telemetry. This is a real gap in the task's premise (`PHASE 1` assumed retained
evidence; none exists) and is recorded here rather than papered over.

## 4. Root cause (established by elimination, not by inference of text)

`repair_content_changed` is reachable only through `attemptStructuralRepair`. Therefore:

1. the `ops` payload was an array (a non-array is `not_array` → `parse_error` → no repair);
2. every item failed to read as an operation (`malformed_op`), i.e. the model expressed the
   **whole document** rather than a patch;
3. the ONE repair was asked to convert the whole document into a patch, produced a small
   append patch, and the content fingerprint — comparing a **whole-document baseline to a
   small repaired patch** — reported a content change and refused.

The invariant that was violated: **an append must never require the model to reproduce
existing content.** The application owns the current revision; it can construct revision
N+1 itself.

Two *verified code facts* make this class likely for Gemini, which mirrors the display
format it is shown:
- `renderBlocksForModel` shows `[blk_…] <display line>`; `unmarkViewBlocks` / `parseModelView`
  **strip those ids**, so a display-format echo loses every block identity; and
- the live-recorded `{blockId, content}` edit shape is read by `canonicalOpShape` as
  malformed (no `op` name) and its `blockId` is dropped by the block readers.

## 5. Fix strategy (deterministic, strict)

`wholeDocumentEchoToOps` (in `artifacts/modelInput.ts`, wired into
`normalizeArtifactPatch` before `readModelOps`):

- **Reads the whole-document payload in every representation the app has evidence for:**
  a bare array of block objects; a bare array of display strings `[blk_…] …`; an array of
  `{blockId, content}` records; a single wrapper object carrying the document under
  `blocks`/`document`/`content`/`body`/… with an unknown operation name; a bare wrapper
  with no operation name. Ids are recovered from `[blk_…]` prefixes and `blockId`.
- **Proves preservation strictly against the DOCUMENT:** every existing block must be
  present, exactly once, in order, with the same id, type, text, list/table content,
  source references and visual identity (app-stamped `contentSha256`/format/dimensions are
  deliberately not required of the echo). Item/row ids inside a block are structural — the
  stored existing block is copied verbatim from the document, so only content/order/state
  must match.
- **Emits only `insert_blocks`** for the runs of new blocks, anchored by existing ids.
- **Refuses deterministically otherwise** (missing/reordered/changed/re-pointed/collision),
  and never sends an identifiable echo to repair (a repair cannot see the document).
- **Never reinterprets a REAL operation** — `isKnownOpName` defers to `canonicalOpShape`,
  so `insert_blocks`, `replace` + a block, `insert_after`, `update_block`, etc. are left to
  the existing readers. A bare array of only-new blocks is not an echo and keeps the
  existing repair path.

## 6. Files changed

| File | Change |
|---|---|
| `src/renderer/lib/artifacts/modelInput.ts` | `documentEchoBlockList`, `wholeDocumentEchoToOps`, strict `sameExistingBlock`, display/id recovery |
| `src/renderer/lib/artifacts/normalize.ts` | `normalizeArtifactPatch` consults the echo converter first |
| `src/renderer/lib/toolSchemas.ts` | `edit_artifact` description: append = ONE `insert_blocks` with ONLY the new blocks |
| `src/renderer/lib/atlasRuntime/capability.ts` | edit instruction: never re-send existing blocks when appending |
| `src/renderer/tests/artifactWholeDocumentEcho.test.ts` | new — 26 tests |
| `.e2e-tauri/release-verification-3796.mjs` | additive `--attempt1-diagnostic` mode |

## 7. Non-vacuous positive regression

`artifactWholeDocumentEcho.test.ts` runs the REAL V01 revision-2 shape (27 blocks,
5 `visual_evidence`, live ids/text) through the real `toolExecutor.execute`.

- With the fix: **26/26 pass**; the echo converts with **zero repair calls**, revision
  2 → 3, existing blocks preserved exactly, 5 visuals preserved, new blocks appended.
- Against pre-fix `ac2fb511` (achieved by `git stash push` of the two lib files):
  **12 of the 18 original tests fail**, including every positive case. The positive
  regression cannot pass without the fix.

## 8. Negative refusal regressions (all refused, no write, no repair call)

changed paragraph · changed heading · dropped visual · re-pointed source · reordered
blocks · removed block · replaced block id · no-new-blocks echo. Plus display-format
variants. All leave revision 2, write nothing, and make **zero** model calls.

## 9. Existing patch-operation compatibility

`insert_blocks`, `replace_block`, `delete_block`, `append_table_rows`,
`update_checklist_item`, `move_block`, `replace` + block, `insert_after`,
`update_block` and the live `{blockId, content}` edit shape all still apply unchanged
(`artifactToolScope369`, `artifactEditTurnBinding3797`, `artifactRepair`,
`artifactContentPreservation`, `artifactRepairTargeting`, `artifactExistingEdit3796`).

## 10. ONE live Gemini Direct diagnostic — FIRST RESULT: FAILED

Run: `node .e2e-tauri/release-verification-3796.mjs --attempt1-diagnostic`, fresh copy of
the real DB, Gemini Direct `gemini-3.1-flash-lite`, quiet mode, preflight passed
(`effectiveProvider=gemini-direct`, `hasGeminiKey=true`), V01 baseline verified
(rev 2, 27 blocks, 5 visuals). The exact Attempt-1-shaped prompt was sent once.

Result: **revision did not advance** — the identical `repair_content_changed` refusal.
This run was against the FIRST build (13:47), which did not yet include the generalized
echo reading. Per the contract ("first result counts", "if it fails: STOP, do not retry")
the live prompt was **NOT run again**; the final, generalized code is therefore **not
live-verified**. The one live result stands as the answer.

## 11. Gates (final code)

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | 0 errors |
| `npm run test` | **4208 passed**, 8 skipped, 0 failed |
| `npm run lint` | 0 errors (3027 pre-existing warnings) |
| `npm run lint:ps1` | 18 clean |
| `sourceEncoding` | 4/4 |
| `artifactWholeDocumentEcho` | 26/26 (12/18 fail pre-fix) |
| `artifact-journey` (built binary) | **93 assertions passed**, real restart |
| `atlas-e2e` (built binary) | **28 scenarios / 254 assertions passed** |

## 12. Real-database integrity

The live diagnostic ran on a COPY (`GUNNARS_DB_PATH`). The real database is unchanged:

- V01 `art_be1f1c23-…`: revision = 2, revisions = 2, blocks = 27, visuals = 5.
- Duplicate `art_27145930-…`: revision = 1, revisions = 1, blocks = 7 (unchanged).
- Artifacts total = 7.
- Provider + quiet-mode preferences restored and read-back verified by the harness.

## 13. Quiescence

After the run (and again after 15 s): no `gunnars-notebook.exe`, no `tauri-driver.exe`,
no `msedgedriver.exe`, no acceptance node, no `gn-acceptance` lock, no owned listening
port. (Two `node` processes are the IDE's Playwright-MCP browser tool, created before this
task's runs and not part of the acceptance harness.)

## 14. Version / release policy

Version stays **3.79.6** (unreleased candidate). The `ac2fb511` binary/installer hashes
belong to a failed candidate and are not certified.

## 15. Remaining limitations

1. The exact raw failed payload was never retained, so the shape was established by
   elimination and the code-level facts of display-format id loss — not read verbatim.
2. The one mandated live diagnostic failed; the generalized fix is deterministic-green but
   **not live-proven**. A fresh live verification is required before any readiness claim.
3. An echo that drops **every** block id (no `id`, no `blockId`, no `[blk_…]`) remains
   unprovable and is refused — strict by design (Phase 5, identity).
4. A `divider`/`callout`-only document round-trips through the display reader; other
   display lines (`link`/`source`) are parsed but were not exercised by the V01 fixture.
