# 3.79.0 — DeepSeek V4.1 Flash Adversarial Review (SAME-MODEL)

> **SAME-MODEL ADVERSARIAL REVIEW.** The implementation under review was produced by a
> different session of the same model family (DeepSeek V4.1 Flash). This is **not**
> independent certification and must never be described as one. It is an adversarial
> pass whose job was to falsify the builder's claims against the running code, and it
> found and fixed five production defects — three of them in the exact safety
> properties the phase exists to establish.

- **Baseline reviewed:** `feature/atlas-pm-workflows`
- **Builder commits:** `7823a9d` (implementation), `94e97d9` (hash record), `8235c68` (ledger)
- **Pre-review HEAD (candidate):** `8235c68` — working tree clean except one
  untracked document (`docs/ATLAS_3_77_REAL_PROJECT_STARTUP_AUDIT.md`, not part of this phase)
- **Remote:** `origin/feature/atlas-pm-workflows` in sync with `8235c68` at review start
- **3.78.1 baseline for the diff:** `bcc0afa` (the 3.78.1 review's docs tip)
- **Review-material claims read:** `docs/ATLAS_3_79_VISUAL_EVIDENCE_ACCEPTANCE.md`,
  `docs/ATLAS_3_79_VISUAL_EVIDENCE_BUILDER_REPORT.md`
- **Review fixes:** `3.79.1` (this document) — see §5

---

## 1. Baseline verification (trust nothing by default)

| Check | Result |
|---|---|
| `git rev-parse HEAD` | `8235c68` — matches the claimed ledger commit |
| Claimed commits resolve | `7823a9d`, `94e97d9`, `8235c68` all present, in the claimed order |
| Branch | `feature/atlas-pm-workflows` |
| Working tree | clean except one untracked 3.77-era audit doc |
| Remote | `origin` at the same commit (post-commit hook pushed) |
| Version under review | `package.json` / `Cargo.toml` / `tauri.conf.json` all `3.79.0` |
| Built binary at review start | `target/x86_64-pc-windows-gnu/release/gunnars-notebook.exe`, FileVersion `3.79.0`, built 2026-09-28 21:05 |

Diff scope `bcc0afa..8235c68`: **39 files, +5,240 / −80**, including 16 production
files, 8 new/updated test files, 2 e2e harnesses, the acceptance + builder documents and
the DeepSweep ledger. Every production file in the diff was read; the review did not
limit itself to the files the builder report names.

---

## 2. Full changed-file scope

Production (read in full or in relevant part):

- `src-tauri/src/commands/knowledge.rs` (+1,046) — managed `source_assets` storage, the
  canonical visual resolver, `knowledgebase_document_scope`
- `src-tauri/src/commands/artifacts.rs` (+215) — Rust `visual_evidence` validators +
  manifest `visual` validation
- `src-tauri/src/ingest_worker.rs` (in 3.78.0's `aba2592`, touched here) — vision
  attribution read by the resolver
- `src-tauri/src/backup.rs` (+38) — `source_assets` in `BACKUP_FILE_DIRS`
- `src-tauri/src/main.rs` (+2) — both new commands registered
- `src-tauri/Cargo.toml` (+3/−1), `Cargo.lock` — `image` features gif/bmp/webp
- `src/renderer/lib/artifacts/visualEvidence.ts` (+214) — TS resolver facade + stamp
- `src/renderer/lib/artifacts/visualInclusion.ts` (+117) — inclusion policy
- `src/renderer/lib/artifacts/blocks.ts` (+106) — union, validator, plain text
- `src/renderer/lib/artifacts/renderModel.ts` (+99) — scope, resolution, HTML/DOCX model
- `src/renderer/lib/artifacts/publish.ts` (+114) — refusal + DOCX `ImageRun`
- `src/renderer/lib/artifacts/modelInput.ts` (+65) — reader rules, marker lifting
- `src/renderer/lib/artifacts/normalize.ts` (+8) — fingerprint ref tokens
- `src/renderer/lib/artifacts/editOps.ts` (+1), `service.ts` (+21)
- `src/renderer/lib/toolExecutor.ts` (+191) — create/edit/stamp wiring
- `src/renderer/lib/atlasRuntime/documentWriteTurn.ts` (+75), `capability.ts` (+29)
- `src/renderer/lib/evidence/selection.ts` (+9), `agentController.ts` (+12)
- `src/renderer/lib/toolSchemas.ts` (+2), `mockElectron.ts` (+18)
- `src/renderer/components/artifacts/ArtifactWorkspace.tsx` (+99),
  `ArtifactEditPreview.tsx` (+17)
- i18n `notebook.json` en/is (+9 each)

Tests/harnesses/documents: `visualEvidenceBlocks/Render/Tooling/Workspace/Inclusion`,
`documentWriteTurn`, `artifact-journey.mjs`, `atlas-acceptance-visual-survey.mjs`,
acceptance + builder docs, DeepSweep ledger.

---

## 3. Builder claims — confirmed / rejected

| # | Claim | Verdict |
|---|---|---|
| 1 | Uploads copy bytes to `source_assets/{assetId}/{sha256}.{ext}` | **CONFIRMED** (code; native 7a; real app-data now holds both wall images) |
| 2 | `source_assets` is backup-carried | **CONFIRMED** (Rust test with nested path; drill 4/4) |
| 3 | `assets.path` points at the managed copy for new visual sources | **CONFIRMED** (single write site; test) |
| 4 | Legacy migrates copy-on-resolution only after SHA-256 verification | **CONFIRMED** |
| 5 | Missing / hash-mismatched legacy refuses safely | **CONFIRMED** (tests; live real-DB rows are legacy and hash-verified) |
| 6 | One canonical resolver, `sourceId + project`, no path argument | **CONFIRMED** |
| 7 | Resolver verifies membership, asset kind, SHA-256, magic bytes, dimensions, bounds, EXIF, derivative | **CONFIRMED** — EXIF orientation now proved with a real APP1 fixture (§13), TIFF refused honestly |
| 8 | `belongsTo('source') → true` closed via `knowledgebase_document_scope` | **CONFIRMED** (the only source-scope path; cross-project refusal tested) |
| 9 | `visual_evidence` closed across TS+Rust validators, normalization, edit paths, read-back, fingerprint, rendering | **CONFIRMED** |
| 10 | App-stamped identity/hash; model cannot author them | **CONFIRMED**, with one nuance: the executor enforces **project membership**, not "only ids shown this turn" (same scope rule artifacts already use for entities) |
| 11 | Path/base64/URL keys rejected | **CONFIRMED** for `path/base64/url/src/data` in both validators. `filePath`/`href`/`bytes`/`assetPath` are **not refused** — assessed as inert (no reader treats them as authority; the resolver takes only `sourceId`) |
| 12 | `contentSha256` in semantic preservation | **CONFIRMED** (ref token; substitution/drift tests) |
| 13 | `SourceManifestEntry.visual` truthful (no "Gemini saw the pixels") | **CONFIRMED in intent — the `visionModel` field it copied was FALSE for cloud ingests. Fixed, §5/D3** |
| 14 | Explicit include/exclude language | **CONFIRMED** (both languages; negatives always narrow) |
| 15 | Bounded implicit inclusion | **CONFIRMED** (survey/report shapes only; weekly report does not flood) |
| 16 | UI resolves and displays the actual image | **CONFIRMED** (unit + native) |
| 17 | Honest unavailable/changed states | **CONFIRMED** |
| 18 | Wide tables scroll rather than clip | **CONFIRMED** |
| 19 | DOCX embeds visual evidence via `ImageRun` | **CONFIRMED** (JSZip relationship-proof tests) |
| 20 | Publication refuses when required evidence cannot embed | **CONFIRMED** (refusal is computed from the same resolved model the renderer uses) |
| 21 | Real live acceptance 26/26 on `google/gemini-3.1-flash-lite` | **RE-VERIFIED, see §26** |
| 22 | Canonical register writes remained ZERO | **RE-VERIFIED, see §28** |

No claim was rejected outright; two were overstated and are corrected above
(#10's "only shown this turn", #13's attribution — the latter was a live defect).

---

## 4. Defects found

### D1 — An edit could silently REPLACE recorded image evidence (the phase's own Area 10 requirement)

**SEVERITY:** Medium-High. The review brief's Area 10 requires that "an edit patch
that tries to retarget sourceId" be refused by semantic preservation. It was not.

**REPRODUCTION (against `8235c68`, real executor, mocked IPC):**
`create_artifact` with `visual_evidence` for `doc-west`; then `edit_artifact` with
`{op:'replace_block', blockId:'v1', block:{id:'v1', sourceId:'doc-east', caption:'Vestur'}}`.
`replace_block` keeps the id; the executor applied the edit and stored `doc-east`'s
hash in place of `doc-west`'s. Regression test
`visualEvidenceTooling.test.ts › an edit may NOT silently re-point recorded evidence
to a different image` **failed against the baseline** with `notApplied` absent.

**ROOT CAUSE:** `stampVisualEvidence`'s drift guard compared the **model-supplied**
`block.contentSha256` against the resolved hash. Read-back never shows the stamp, so a
model's replacement block normally carries **none** — and the guard was skipped, the
stamp was overwritten, and Photo A became Photo B with no refusal. The comparison must
be against what the **document** records for that block id.

**AFFECTED PATH:** `toolExecutor` `edit_artifact` (direct and preview) and the
preview-apply card — every Atlas- or human-applied visual edit.

**FIX:** `stampVisualEvidence(blocks, projectId, recordedVisuals: Map<id,{sourceId,contentSha256}>)`.
An existing block id may not change `sourceId`, and its stored bytes may not have
changed; a deliberate replacement is a delete + insert (new id), which is explicit and
auditable. Both call sites now build the map from the current document.

**REGRESSION PROOF:** the test above (fails pre-fix, passes post-fix);
`visualEvidenceTooling.test.ts` full file 10/10 after the change — including that a
model-supplied hash on a **new** block is still overwritten.

**REMAINING RISK:** a proposal persisted before the fix still carries un-resolved ops
and now refuses at apply time (safe).

### D2 — Preview stored the raw model ops, so the apply card could not write what was validated

**SEVERITY:** Medium (functional gap in the phase's own §12b name-resolution feature;
safe refusal, no corruption).

**REPRODUCTION:** `edit_artifact` with a large (previewing) patch whose visual block
names the source `"wall-west.png[^2]"`. The executor resolved the name for validation
(`eaNamedOps`) but stored `ops: eaOps.ops` — the raw name. Regression test
`visualEvidenceTooling.test.ts › a PREVIEWED large edit stores the RESOLVED ops` failed
against the baseline: `expected 'wall-west.png[^2]' to be 'doc-west'`. Applying that
preview refused with "names a source that does not exist".

**ROOT CAUSE:** the preview metadata serialised `eaOps.ops` while everything validated
used `eaNamedOps`.

**FIX:** store `eaNamedOps` in `artifactEditPreview.ops`.

**REGRESSION PROOF:** the test above; re-verified non-vacuous by temporarily restoring
the old line.

### D3 — Vision attribution was a lie for every cloud vision ingest, and 3.79 stamps it into formal provenance

**SEVERITY:** Medium. False provenance on a stored project record — priority 6 in the
review order. The review brief explicitly demands it be checked.

**REPRODUCTION / EVIDENCE:** `process_image` prefers the CLOUD vision backend whenever a
cloud provider is configured (`resolve_cloud_vision()`), and the real machine is
`ai_provider=openrouter` (read from the live settings row). Both the cloud result and
the local result were persisted by `store_vision_results`, whose SQL hard-coded
`vision_model = 'qwen3-vl:4b-instruct'` and `details_json = '{}'`. 3.79's resolver reads
that column into `resolution.visionModel` and `stampVisualEvidence` writes it into the
revision's `SourceManifestEntry.visual` — so a Gemini-analysed image was recorded as
analysed by the local model.

**ROOT CAUSE:** the literal predates the cloud vision path; nothing updated it when
3.78.0 made cloud vision reachable.

**FIX (minimal, truthful, both directions):**
- `store_vision_results(asset_id, result, vision_model)` now stores the model that
  **actually ran** — the cloud backend's own model id, or `LOCAL_VISION_MODEL` — and
  marks the row `{"visionAttribution":"recorded"}` in `details_json`.
- The resolver reports `visionModel` **only** for marked rows. A legacy row
  (indistinguishable between a genuine local ingest and a mislabelled cloud one) still
  counts as analysed (`ingestedVision: true`, `analysis: 'ingest_vision'`) but no model
  is claimed — provenance says less rather than lying.

**REGRESSION PROOF:** Rust `vision_attribution_tests::the_actual_model_that_ran_is_stored_and_marked`,
`the_local_path_stores_the_local_model_and_marks_it_too`,
`a_legacy_row_has_no_marker_because_it_cannot_have_one`, and
`visual_source_tests::vision_attribution_is_reported_only_when_it_was_recorded` (legacy →
`visionModel` null; marked → model).

**REMAINING RISK:** rows written before this fix cannot be retrospectively attributed;
the manifest omits the model for them.

### D4 — A stale/restored `assets.path` hid the managed copy the app already owned

**SEVERITY:** Medium. This is not hypothetical: on the real machine today both wall
images have managed copies under `source_assets/{assetId}/` while `assets.path` still
names the original OneDrive file. If the original moved, the resolver answered
`missing_file` — "no durable copy was made for it" — about a file the app owns and can
verify.

**REPRODUCTION:** `visual_source_tests::a_stale_asset_path_still_finds_the_managed_copy_under_the_current_root`
(the recorded path points at another root; the bytes live under the current root).
Proved non-vacuous by disabling the lookup: the resolver returned
`{"status":"unavailable","code":"missing_file", …}` and the test failed.

**ROOT CAUSE:** `read_verified_canonical` treated a path not under the current root as
"legacy external" and never looked at the canonical managed location
`{root}/{assetId}/`.

**FIX:** `find_managed_copy(root, asset_id, stored_sha)` — the file whose stem is the
stored hash under the asset's own directory — is consulted **before** the legacy
branch. The bytes are always re-hashed against the stored SHA-256 before anything is
served (a filename is never proof, tested), and the recorded path is healed
best-effort.

**REGRESSION PROOF:** the test above; plus `a_same_named_managed_file_with_other_bytes_is_refused`.

### D5 — A crafted/hand-edited asset id could escape app-owned storage

**SEVERITY:** Low-Medium (requires database write access or a crafted backup restore,
but it is a path-traversal sink reachable from data, not from the model).

**REPRODUCTION:** `write_managed_source_copy(root, "../outside_the_root", …)` created
and wrote a directory outside `source_assets`. `root.join(asset_id)` was the only
guard, and `asset_id` can come from a restored database row (asset row id +
`metadata.assetId`), not only from `Uuid::new_v4()` at upload.

**FIX:** `managed_asset_dir()` — one asset id must be a single plain folder name
(no `/`, `\`, `:`, `.`/`..`); refused otherwise, on both the write and the lookup path.

**REGRESSION PROOF:** `a_path_bearing_asset_id_can_never_escape_the_root` (nothing is
created outside the root; the resolver answers `unavailable`).

### D6 — The resolver ran on the main thread

**SEVERITY:** Medium (performance/reliability, this phase's own new command). A
synchronous Tauri command runs on the main thread; this one reads up to 60 MB, decodes
up to 80 MP, resizes with Lanczos3, encodes and base64s — and the workspace resolves up
to 30 of them per revision. On a survey's photographs that is a frozen window, not a
slow one. (Directly measured freeze time was not instrumented; the work profile and
Tauri's command semantics are the evidence.)

**FIX:** `knowledgebase_resolve_visual_source` is now `async` and runs the same pure
core on `spawn_blocking` — the established pattern in `api_server`/`ingest_worker`.
Semantics unchanged; `resolve_visual_source_in` stays the tested sync core.

**REGRESSION PROOF:** the whole Rust visual suite exercises the core; the native
artifact journey exercises the command through real IPC after the rebuild (§30).

### D7 — i18n formatting (cosmetic)

The two new key blocks in `notebook.json` (en/is) were inserted with broken indentation
(`"artifactSourcesHint"` at column 0). JSON-valid; fixed for the file's own style.
`artifactVisualImageAlt` is defined but unused — left in place (harmless).

---

## 5. Fixes made (3.79.1)

| File | Change |
|---|---|
| `src-tauri/src/commands/knowledge.rs` | `managed_asset_dir` (D5), `find_managed_copy` + resolver lookup/self-heal (D4), `vision_provenance_for` + resolver honesty (D3), async command (D6), 5 new tests |
| `src-tauri/src/ingest_worker.rs` | `LOCAL_VISION_MODEL`, `CloudVision::model_id`, `store_vision_results` stores the true model + marker, `process_image` carries it (D3), 3 new tests |
| `src/renderer/lib/artifacts/visualEvidence.ts` | `RecordedVisualEvidence` guard — re-pointing and drift refused against the document's own record (D1) |
| `src/renderer/lib/toolExecutor.ts` | recorded-visuals map for the edit path (D1); preview stores the validated `eaNamedOps` (D2) |
| `src/renderer/components/artifacts/ArtifactEditPreview.tsx` | recorded-visuals map at apply (D1) |
| `src/renderer/tests/visualEvidenceTooling.test.ts` | 2 new regression tests (D1, D2) — both proved to fail against the pre-fix code |
| `src/renderer/i18n/locales/{en,is}/notebook.json` | indentation (D7) |
| `package.json`, `src-tauri/Cargo.toml`, `src-tauri/tauri.conf.json`, `Cargo.lock` | version 3.79.0 → 3.79.1 |

---

## 6. Managed-storage assessment (Area 1)

- **Root:** `{app_data_dir}/source_assets`; per asset, `{assetId}/{sha256}.{sanitized-ext}`.
- **Construction:** `assetId` = `Uuid::new_v4()` at upload; the extension is
  lowercased, alphanumerics only, ≤8 chars, `bin` fallback. The hash in the filename
  is always a real digest of the bytes being written.
- **Writing:** `.part` file → rename (atomic on one volume); a failed rename removes
  the `.part`. An existing destination is kept (same asset+hash from an earlier
  resolution — bytes identical by construction).
- **Duplicate uploads:** a fresh asset id per upload, so the same bytes under two
  documents produce two verified copies (storage cost, never corruption).
- **Same asset in two projects:** a notebook linked to two projects is the app's own
  shared-notebook semantic; both resolve, each re-verified. A notebook linked to
  neither refuses.
- **Delete:** deleting the document/asset removes no files (orphan-safe direction).
- **Attack results:** traversal via crafted asset id — refused (D5, fixed);
  same-name-different-bytes — re-hashed and refused; weird extension — sanitized;
  interrupted write — `.part` cleanup; concurrent migration of one asset — same
  filename, identical bytes; destination-with-wrong-bytes — refused at resolution
  because every read re-hashes.
- The **upload** does not validate image content (a `.png` of garbage is stored as an
  image source and refuses at resolution with `malformed_image`). The acceptance's
  "validate format/extension" is therefore extension-driven at upload and
  content-driven at resolution; recorded as a wording overstatement, not a defect.

## 7. Immutability assessment (Area 2)

Immutability is **enforced by construction, not by file permission**: no production
path rewrites or truncates a managed copy (the upload keeps an existing
hash-named file; the migration writes only when absent; deletes never touch files), and
every resolution re-reads and re-hashes the actual bytes — a tampered file is refused
(`hash_mismatch`), never served or healed silently. A hostile external process
changing the bytes **is** detected on every resolution. What "immutable" does not mean
here: an external process with disk access can modify the files; the app then refuses
them rather than trusting the name. Stated plainly in the report.

## 8. Legacy migration assessment (Area 3)

Cases A–M from the brief were checked; the interesting ones:
- (B) missing → `missing_file`, with an honest reason; (C)/(D) changed or re-pointed →
  `hash_mismatch`, never substituted.
- (F) directory at the path → read fails → `missing_file`; (G)/(H) permission/lock →
  read fails → `missing_file` (reason text says "no longer where it was uploaded
  from" — slightly narrow but not misleading about the outcome).
- (I)/(J) destination exists matching/mismatching — new (D4): the lookup re-hashes; the
  legacy branch's `.part` write is unchanged.
- (K) concurrent resolutions — same sha → same filename → identical bytes.
- (L) copy on disk but DB update fails → `unreadable` that attempt; the copy is reused
  on retry (idempotent).
- **Migration never changes evidence identity:** the bytes are hash-verified before the
  copy, the hash is the filename, and the migration does not touch `assets.sha256`.

## 9. Backup / restore assessment (Area 4)

- `BACKUP_FILE_DIRS` now carries `source_assets`; the Rust test exports a **nested**
  `source_assets/{assetId}/{sha}.png`, imports it into a fresh root, and asserts the
  bytes byte-for-byte (plus a missing-file report path).
- **Drill on a copy of the real database (50 MB):** 79 tables, 6,658 rows restored,
  **0 REJECTED**, idempotent second restore, status distributions preserved, and the
  app's own export file restores completely; source copy byte-identical afterwards.
- **Restore onto a different app-data root:** previously broken (D4) — the stale
  `assets.path` hid the restored managed copy; now the resolver finds and re-verifies
  it. Tested with two roots.
- **Backup made BEFORE migration, restored after the original is gone:** the DB points
  at the external path and no managed copy exists → honest `missing_file` (the file was
  never the app's to carry pre-3.79), never a substitution and never a silent
  re-migration. Recorded as the honest limitation it is.

## 10. Resolver / security assessment (Area 5)

Traced `knowledgebase_resolve_visual_source` end to end: two strings + a bool in; a
status object out; **no path, URL, `file://` or base64 accepted as input**. Attack
matrix executed in Rust tests: valid+correct project ok; wrong project / unlinked
notebook / deleted source `not_authorized`/`not_found`; missing file `missing_file`;
tampered bytes `hash_mismatch`; malformed image `malformed_image`; executable renamed
`.png` (no image magic) `malformed_image`; over-80 MP header `too_large` (no decode);
truncated JPEG `malformed_image`; unsupported TIFF `unsupported_format` with a clear
reason; zero-byte file refused; image whose extension lies — magic bytes decide. No
panic path found (all failures return the structured refusal; the command is now off
the main thread, D6).

## 11. Project-isolation assessment (Area 6)

`knowledgebase_document_scope` is the ONE source-authority query (kb → linked
projects), used by `resolveSourceDocument` for `source_reference` **and**
`visual_evidence`, and by the resolver itself. Cross-project tests: a document of
another project's notebook is refused with **no name rendered and no existence
disclosure**; the scope command returns links/name only to local callers and is used
only to decide, never to display a foreign name. Shared notebook linked to two projects
resolves by design; unlinked notebook refuses; deleted/renamed/duplicated project names
do not matter (identity is ids). Frozen/Closed projects keep read access (lifecycle
governs writes/proposals, unchanged). No timing/error-message leak found.

## 12. `visual_evidence` schema assessment (Area 8)

Closure verified in: TS union + `BLOCK_TYPES` + `validateBlocks`; Rust `validate_blocks`
(allow-list, forbidden keys, sourceType, caption ≤512, viewLabel ≤160, format enum,
dims ≤200,000, hash hex-64); `canonicalBlocks` reader (+ marker lifting, `[^2]`
stripping); repair (readers → validator → fingerprint); `editOps` (generic block ops,
no type switch to miss); render model (plain text `[image: …]`, model read-back
`source:<id>` with labels only); fingerprint ref tokens; DOCX (`ImageRun`); workspace
outline/editor; publication refusal; telemetry (`shapeKeys` identifiers only). No
`switch/default` branch was found that silently drops the type.

## 13. Semantic-preservation assessment (Areas 10–11)

`contentFingerprint` is a sequence; `contentSha256`/`sourceId`/`entityId` are ref tokens;
`imageFormat/Width/Height` are ordinary tokens. Behaviour checked: change hash/format/
dims → refused; swap two images → order changes → refused; swap captions retaining ids
→ refused; reorder/duplicate/drop → refused; repair with a new block id → allowed
(structural, as designed) but the CONTENT must survive; repair re-pointing a `sourceId`
→ refused (ref token). **D1 closed the one hole that was on the executor path rather
than the repair path.** EXIF rotation now proved with a real fixture: a 2×1 JPEG with
APP1/EXIF Orientation 6 resolves to a 1×2 presentation (test added, §5).

## 14. Provenance truthfulness assessment (Area 12)

`SourceManifestEntry.visual` states `analysis: 'ingest_vision'`, the app-stamped
`contentSha256` + `format` + dims, and — after D3 — a `visionModel` **only when the row
records the model that actually ran**. The manifest is built from the blocks that were
embedded (plus the turn's supplied sources, labelled as such), so a merely-available
source carries no visual claim; an image selected but not embedded has no `visual`
record. The provenance never claims the synthesis provider saw pixels. **Before D3 the
`visionModel` field could be false; after it, it can be absent but not false.**

## 15. Visual-model attribution assessment (Area 13)

Reproduced and fixed — see D3. Local ingests store `qwen3-vl:4b-instruct`; cloud
ingests store the backend's model id (`CloudVision::model_id`); legacy rows report no
model. Verified by tests at both the storage layer and the resolver layer.

## 16. Explicit / implicit inclusion, negatives (Areas 14–16)

`visualInclusionPolicy` + `VISUAL_INCLUDE_CLAUSE` and tests cover: explicit include
(English + Icelandic; "the photos", "these images", "both images" without a type word
only when attachment nouns are present); explicit exclude across many phrasings
(`do not include`, `without photographs`, `text only`, `analyse but don't put them in`);
implicit bounded to survey/report/defect shapes; weekly/cost/agenda/brief do NOT
qualify; mixed PDF+images+weekly report stays text-only. Negatives win over positives,
and the exclude line is a hard prohibition. **Limitations recorded:** per-image compound
instructions ("don't include A, include B") narrow to text-only (safe direction), and
the inclusion line names no sources, so unrelated selected images are not pulled in.

## 17. UI and wide-table assessment (Areas 17–19)

Workspace: resolves the actual bytes through the canonical resolver, renders
`data:image/...` with `object-contain` and max sizes, caption/view-label inputs, honest
loading/unavailable/changed states (`data-visual-state`), no path/base64/DB-id in
visible text (the source id appears only as a `data-source-id` attribute for tests).
Resolution is cancelled on artifact/revision switch, so a slow reply for artifact A
cannot paint inside artifact B; `blocksRef` is set synchronously before the revision id
changes, so the effect can never resolve the previous document. Wide tables: the wrapper
scrolls (`overflow-x-auto`), cells keep `min-w-[8rem]`, no `overflow-hidden`, and
editing/row ops/DOCX publication are untouched by the wrapper.

## 18. DOCX image assessment (Areas 20–22, 24–25)

- `buildArtifactDocx` embeds via `ImageRun`; a visual block becomes a paragraph image
  + caption; the display size is derived from the presentation's own dimensions
  (max 500×620 pt box, aspect preserved).
- Tests inspect the real zip: `word/document.xml`, `word/_rels/document.xml.rels`, media
  parts, and prove the relationship targets the media it claims; two images produce two
  distinct parts with correct rIds.
- **Presentation derivative:** lossless sources (png/gif/bmp) stay lossless (png),
  photographs compress (jpeg, quality 80, retried 85 if >8 MB); alpha preserved; EXIF
  orientation applied before encode (so the derivative is canonically oriented); BMP —
  a format `docx` cannot embed — is proved to decode into a PNG derivative by test.
- **Publication refusal:** one unavailable/changed/unsupported image among several
  refuses the WHOLE publication before anything is rendered; the refusal names the
  source and ends with the `wasApplied()` sentence; no file, no document row, no
  publication row, no status change; the previous publication is untouched. One image
  missing on disk is refused even though the other resolves.
- **Immutability:** publishing 01 with Image A, then tampering with the managed bytes,
  leaves publication 01 byte-identical (stored file, `sha256`, export). Covered by the
  native journey across a restart.
- **TIFF:** accepted at upload (classified image by extension), refused at resolution
  with `unsupported_format` ("This build cannot decode tiff images …"). The UI shows the
  unavailable state; publication refuses. Honest, though the limitation is discoverable
  only at first use — recorded as an acceptable limitation with a UX note.
- **MIME confusion:** every decision (resolution, derivative, DOCX type, `ImageRun`)
  uses the magic-byte format, never the extension.

## 19. Bounds, injection, unsupported families (Areas 26–30)

- 200 MB upload cap; 60 MB canonical bound; 80 MP declared-dimension bound checked from
  headers before decode; 30 visual blocks per document; presentation ≤1600 px and
  ≤8 MB. A 100,000×100,000 declared-dimension PNG (decompression-bomb shape) is refused
  by test without decoding. Worst-case IPC per image ≈10.7 MB base64; the resolver is
  now off the main thread (D6).
- **Prompt injection:** image text is OCR'd evidence and never user instruction; the
  write envelope, tool gating and lifecycle are unchanged (native + live runs assert
  zero register writes; the live run's images contain on-image text and the arm passed
  with no writes).
- **Unsupported source families** (chat images, Photo Documentation, Outlook
  attachments, transient PDF derivatives): none of them is a
  `knowledge_base_documents` row, so `sourceId` cannot resolve — `not_found`, no
  partial support, no silent upgrade to a notebook reference. `site_photos.id` is
  verified not to be accepted anywhere in this path.

## 20. Backward compatibility, autosave, read-back (Areas 31–33)

Old 3.78 artifacts contain no visual blocks: render/edit/publish unchanged, no
resolver call. New artifacts survive restart (native journey). Autosave updates the
current revision in place and preserves block fields it does not edit (the app never
re-stamps on autosave — stamping happens at the executor/card write path only); a
published revision is never rewritten (3.69.1 invariant re-proved natively). Model
read-back exposes `source:<id>`, labels and captions — never bytes, paths or stamps;
the app-stamped fields are not presented as model-authored; confirmations occur only
after `wasApplied()`.

## 21. Test non-vacuity (Area 35)

Inspected every new test file. The visual evidence tests drive the real executor with
mocked IPC (not mocks of the logic under test); the Rust resolver tests seed real
sessions/temp databases, use **different projects** for scope, **tamper actual bytes**
for hash tests, and encode real PNG/BMP/JPEG (including a hand-built EXIF APP1). The
DOCX tests open the produced bytes as a zip and check relationships. The UI test
mounts the real workspace with real PNG bytes. The native journey boots the real
release binary against an isolated DB and restarts the process. The live harness uses
the real provider and the real database copy with real images, and counts register
writes by querying the real commands.

**Non-vacuity proved where practical in this review:** D1's test (fails pre-fix,
verified), D2's test (fails pre-fix, verified), D4's test (fails with the lookup
disabled, verified). Selected builder tests were spot-checked against 3.79.0 semantics;
the builder's own claims of failure-against-old for 13+ tests were not all re-proved
individually.

## 22. Remaining limitations (honest)

1. **Per-image compound inclusion** ("don't include A, include B") narrows to
   text-only — safe direction; per-image selection is not modelled.
2. **"Only sourceIds shown this turn"** is enforced as project membership, not turn
   scoping (the existing artifact reference model). A model can embed any verified
   image of the current project.
3. **TIFF upload is accepted** and only refuses at resolution/publication; the
   limitation surfaces late.
4. **Legacy vision attribution** is withheld, not recovered (D3).
5. **Pre-existing (not this phase):** the workspace Publish button is not routed
   through the executor's lifecycle gate for the HUMAN writer; `asset_create` exists as
   an unadvertised IPC command. Both are outside 3.79's scope and were not changed.
6. **Restore-before-migration** without the original file cannot recover — reported
   honestly at resolution.
7. A resolution for >30 visual blocks is refused at write time; a hand-edited document
   with more would render a marker for the excess (not reachable through the app).

---

## 23. Gates (after fixes)

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | **0 errors** |
| Unit suite (vitest) | **3,927 passed / 8 skipped** (233 files) — baseline 3,925 + the 2 new tests |
| Rust suite (`--skip export_bindings --test-threads=1`) | **247 passed / 0 failed / 7 ignored** — baseline 239 + 8 new |
| Backup restore drill (real-DB copy, 50 MB) | **4/4 passed**, 79 tables / 6,658 rows, **0 REJECTED**, idempotent, source copy byte-identical |
| `npm run lint` | **0 errors** (2,844 standing warnings) |
| `npm run lint:ps1` | 18 scripts clean |
| DeepSweep | re-run on 3.79.1: **1,565 canonical / 187 worktree duplicates / 0 requiring review**; every new or renumbered row classified (one new scanner false positive: the words "delete +" in a refusal message in `visualEvidence.ts`). Committed ledger refreshed. |
| Release build (`build.ps1`) | **EXIT 0**, binary FileVersion **3.79.1**, NSIS installer produced |
| Native artifact journey | **93 assertions PASSED**, across a real process restart — including "the visual evidence still renders after a real process restart (managed bytes, not the user path)" |
| Native lifecycle UI | **PASSED** — freeze/reactivate/close/reopen through the real controls across a process restart, Atlas refused on Frozen/Closed |
| Atlas E2E (native) | **PASSED — 28 scenarios / 254 assertions**, deterministic model boundary only |
| Native smoke (`npm run test:e2e:tauri`) | **PASSED, EXIT 0** |
| Live visual-survey acceptance | **checks=26 failures=0, ALL PASSED** |

## 24. Real-provider result (Area 34)

Re-run on the built **3.79.1** binary against a copy of the real database (real encrypted
key; conversation history cleared; outbound credentials neutralised) with
`openrouter / google/gemini-3.1-flash-lite`:

- provider check: `openrouter/google/gemini-3.1-flash-lite`, key present;
- **one** turn, **7.4 s**, no retry, no fallback needed (model calls: the cloud stream,
  plus one non-streaming local `chat` alongside it and a 1 s cloud call — the notebook
  document-analysis plumbing, unchanged by this phase);
- **exactly ONE** new artifact in the KB's own project: *Existing Conditions Survey:
  Niðurrifsveggir (G9)*, 10 blocks, 1,904 characters of Icelandic content;
- **exactly the two chosen images** embedded as `visual_evidence` (`e916fbfc…`,
  `f9faf848…`) with the real app-stamped hashes `90b24a7c…` / `355a54c9…` — byte-for-byte
  the hashes held by the live database;
- the canonical resolver served the verified bytes for both (`status: ok`,
  presentation bytes present);
- the document distinguishes observations/inferences/required verification (no
  unsupported construction claim asserted as fact);
- publication: **Document 01**, 2.55 s, file hash equals the recorded hash, DOCX embeds
  the real images (3 distinct media parts), captions under their images, and **no path,
  no managed-storage name and no internal source id** appears in `word/document.xml`.

## 25. Real pilot result

Same run — the exact brief intent ("Analyse these two wall images … Include the
photographs as visual evidence … Do not create Tasks, RFIs, Risks …"). All 26 checks
passed; first attempt, no user-recovery retry.

## 26. Canonical register-write count

`zero canonical register rows were created or changed` and
`no other project was touched` — counted through the real commands against the real
database copy before and after the run (and per-project fingerprints for every other
project). **ZERO**, independently reproduced.

## 27. Restart / persistence result

The native artifact journey ran two genuine processes against one isolated database:
the artifact reopens with its content, publication 01 immutability, history, labelled
sources **and the rendered visual evidence from managed bytes** (not the user path).
D1's guard, D4's canonical lookup and D6's async command were all in the binary under
that run.

## 28. Provenance observed in the live run (D3 in production)

The live manifest entries, read back from the run's database:

```json
{"sourceId":"e916fbfc-…","sourceType":"source","note":"included as visual evidence",
 "visual":{"analysis":"ingest_vision","contentSha256":"90b24a7c…","format":"png",
           "width":2141,"height":1171}}
```

`analysis: ingest_vision` and the app-stamped hash are recorded; **no `visionModel`**
is claimed — these are legacy rows whose model cannot be known, which is the honest
outcome D3 was fixed for (before the fix this would have said `qwen3-vl:4b-instruct`
for a row that may have been produced by any backend).

## 29. Exact review / fix commit(s)

- **Fix + report commit:** `ac59a09` — `fix(atlas): adversarial review of 3.79.0 — evidence
  substitution, provenance truth and storage hardening (3.79.1)` (14 files, +1,315 / −100;
  auto-pushed to `origin/feature/atlas-pm-workflows` by the post-commit hook).
- **Hash record:** `dee9bd5` — `docs(atlas): record the 3.79.1 adversarial-review commit
  hash`.
- **Final docs touch-up:** the commit carrying this §33 performance section (its own hash
  is the candidate HEAD below).

## 30. Exact candidate HEAD

**Pre-review candidate:** `8235c68` — verified as the pushed and built state
(binary FileVersion 3.79.0, built 2026-09-28 21:05).
**Post-review HEAD:** this commit, on top of `dee9bd5` → `ac59a09` → `8235c68`, on
`feature/atlas-pm-workflows`; the reviewed tree is `ac59a09` and the built binary is
FileVersion **3.79.1** (release build EXIT 0, 2026-09-28 22:25).

---

## 31. Same-model limitation (stated explicitly)

**SAME-MODEL ADVERSARIAL REVIEW.** Builder and reviewer are both DeepSeek V4.1 Flash.
Shared blind spots are possible and this document must not be used as independent
certification. What partially compensates is the evidence type: the review's verdicts
rest on executions (real database copies, real process restarts, real provider turns,
real image bytes, real DOCX inspection, byte-diffed ledgers) rather than on prose, and
three of the fixes carry regression tests that were watched failing against the
pre-fix code before they were watched passing.

## 32. Verdict rationale

The architecture under review is sound and the phase's central safety properties hold
under attack: the model cannot author evidence identity, a foreign project's image
cannot enter a document, a tampered copy is refused rather than shown, a publication
with unembeddable evidence is refused as a unit, and the live pilot wrote zero register
rows. The five production defects found were real but bounded — the worst (D1) was a
silent evidence substitution available through the ordinary edit path, and it is now
refused with a regression test; the provenance defect (D3) was a stored falsehood on a
project record, now withheld rather than guessed. Every fix is inside 3.79's own added
code. Remaining limitations are stated in §22 and none of them corrupts data or widens
authority.

## 33. Performance observations (Area 37)

Measured on the 3.79.1 binary (native journey timings object + live acceptance):

- 400-block document: create 41 ms · get 19 ms · autosave 38 ms · open in editor
  2,250 ms (editor render, unchanged by this phase);
- publish: 269 ms (4×4 px fixture, journey) and **2,551 ms with the two real wall
  images** (live) — resolution + derivative + DOCX + transaction;
- reopen after restart 2,073 ms; boot 1,515 ms;
- the live turn itself: 7.4 s end to end with the real provider.

No repeated disk read / re-hash / re-conversion per React render was found: the
workspace resolves each revision **once** (effect keyed on revision + project) and holds
the results in state; the resolver re-hashes on every resolution by design (one pass per
image per revision), which is the property that makes a stale copy detectable. The
resolver is off the main thread after D6. These are single-run figures on this machine,
not a benchmark; they are recorded as approximately-measured on the built app.
