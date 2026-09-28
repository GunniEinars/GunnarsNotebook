# ATLAS 3.79.0 — VISUAL EVIDENCE IN ARTIFACTS & PROFESSIONAL PUBLICATIONS
## Acceptance Contract

**Status:** written BEFORE the production change (Phase 1), per the 3.79 brief.
**Baseline:** 3.78.1 reviewed tip (`bcc0afa`; verified at implementation start).
**Phase:** 3.79.0 — a new user-visible capability; no new agent, no second Artifact
engine, no second relationship graph, no model-controlled filesystem path.

---

## 1. THE PROMISE

When Atlas uses a Notebook image source as evidence for a Work Product, the user
must be able to have that ACTUAL image visibly embedded in the Work Product and
carried into the published professional document — without re-uploading it,
re-locating it, or attaching it by hand.

The support matrix for 3.79 is deliberately narrow and honest:

| Source family | 3.79 status |
|---|---|
| Notebook image sources (`knowledge_base_documents.type = 'image'` with an `assets` row) | **Supported** — the canonical visual source |
| Notebook text/PDF sources | Unchanged (`source_reference`) |
| Photo Documentation (site photos, `site_photos`) | **Not supported** — different identity/path; recorded as deferred (report §23) |
| Chat-pasted images | Ephemeral; never evidence |
| Outlook/attachment images | Attachment evidence stays text/visual-reader output; not a canonical visual source |
| Scanned-PDF page images | Transient derivatives of the attachment reader; not canonical visual sources |

An unsupported family is never faked: it resolves to an honest refusal/unavailable
state, never to a substituted image.

---

## 2. CANONICAL BYTE-STORAGE CONTRACT (Capability 1)

### 2.1 The defect being closed

`assets.path` pointed at the user's original external file. If that file moved or
was deleted, the Notebook document and its vision caption survived while the
actual pixels did not — not durable enough for professional visual evidence.

### 2.2 Managed canonical storage

- **Location:** `{app_data_dir}/source_assets/{assetId}/{sha256}.{ext}` — a
  clearly-owned app-data directory, NOT `library/` (so a canonical source image
  can never be mistaken for, or listed as, a generated publication; the
  publication library keeps its own semantics).
- **Written at upload** (`knowledgebase_upload_file`) for `asset_type == 'image'`:
  validate format/extension → read bytes → compute SHA-256 → copy to the managed
  path → `assets.path` = the managed path. The original user path remains
  descriptive metadata only (`knowledge_base_documents.metadata.originalPath`).
- **Immutable:** the file name carries the content hash; nothing in the app
  rewrites it. A resolution NEVER writes into an existing managed file — a
  conflicting hash means a different file name.
- **Not model-controlled:** no model tool accepts, supplies or influences any
  path. The resolver has no path argument at all.
- **Restart-durable** (on disk) and **backup/restore-durable**:
  `BACKUP_FILE_DIRS` gains `source_assets`, so the existing companion-folder
  mechanism carries the bytes beside the JSON, exactly like `photos/` and
  `library/`.
- **Project/source scoped:** resolution proves the owning knowledge base is
  linked to the expected project (see §4).

### 2.3 Legacy assets (courses created before 3.79.0)

Bounded copy-on-resolution migration inside the ONE resolver:

| Legacy state | Behaviour |
|---|---|
| Managed copy already exists | Used |
| External original exists AND its bytes' SHA-256 equals `assets.sha256` | Copied into managed storage once, then used |
| External original missing | `unavailable` / `missing_file` — honest state; never substituted |
| External original present, hash differs | `unavailable` / `hash_mismatch` — refused; a changed file is not the referenced evidence |
| Stored SHA-256 empty/unreadable | Refused (`unreadable`) — a hash we cannot verify is not evidence |

Pixels are never invented from a vision caption.

---

## 3. CANONICAL RESOLVER (Capability 2)

ONE Rust command: `knowledgebase_resolve_visual_source(sourceId, projectId,
includePresentation?)`.

```
sourceId + expected project → verified visual source | honest unavailable
```

It performs, in order:

1. load the document row (name, type, metadata.assetId);
2. prove the document's knowledge base is linked to the expected project;
3. resolve the asset; refuse anything whose `type != 'image'`;
4. resolve managed canonical bytes (with the legacy migration of §2.3);
5. re-hash the bytes and compare to `assets.sha256` — mismatch refuses, bytes are
   never served;
6. detect the actual format by MAGIC BYTES (extension is not authority);
7. reject executable/non-image content and malformed images (decode check);
8. enforce bounds: original ≤ 60 MB, pixels ≤ 80 MP, decode failure = malformed;
9. build a bounded PRESENTATION derivative (max dimension 1600 px; PNG for
   lossless sources — png/gif/bmp — or when the source has alpha; JPEG q85 for
   the photographic formats jpeg/webp) — the original is never mutated;
10. return safe metadata + (optionally) the presentation bytes as base64.

Accepted canonical formats (the formats the Notebook image pipeline actually
accepts): **PNG, JPEG, GIF, BMP, WebP, TIFF**. GIF/WebP/BMP are decoded to a
PNG/JPEG presentation derivative; SVG is text and is not an image asset.
**TIFF is detected by magic bytes but not decodable in this build** (this
environment's crates.io index cannot resolve the `tiff` version `image` 0.25
requires) — it resolves as `unsupported_format`, an honest refusal recorded as a
limitation, never a substituted image.

Return shape (always `Ok(...)` for a well-formed call; `Err` only for internal
failure):

```jsonc
{ "status": "ok", "sourceId", "projectId", "knowledgeBaseId", "name",
  "format": "png|jpeg|gif|bmp|webp|tiff", "width", "height", "bytes", "sha256",
  "ingestedVision": true, "visionModel": "qwen3-vl:4b-instruct",
  "presentation": { "base64", "format": "png|jpeg", "width", "height", "bytes" } }

{ "status": "unavailable", "code": "not_found|not_authorized|not_image|
   missing_file|hash_mismatch|unsupported_format|malformed_image|too_large|
   unreadable", "reason": "…" }
```

A second small command, `knowledgebase_document_scope(docId)` → `{ found,
knowledgeBaseId, projectIds[], name }`, is the canonical source project-membership
check used by `source_reference` validation (Capability 3).

**No model-facing schema accepts a path, URL or bytes for visual evidence.**

---

## 4. SOURCE AUTHORIZATION CONTRACT (Capability 3)

The existing source-scope gap is closed for ALL source types, not only the new
block:

- `belongsTo('source')` in `artifactRenderModel` previously returned `true`
  unconditionally. It now asks `knowledgebase_document_scope`: the document's
  knowledge base must be **linked to the artifact's project**. A source belonging
  to Project A does not resolve in a Project B artifact (`other-project`); a
  source from an unlinked (global) notebook does not resolve either (`missing` —
  a global notebook has not been authorised for this project).
- This applies to: existing `source_reference`, the new `visual_evidence`, model
  reference validation (`validateModelReferences`), and render-time resolution
  (`resolveReferences`).
- The resolver re-proves the same membership independently in Rust.

---

## 5. SOURCE-VERSION / HASH CONTRACT (Capabilities 15)

- The revision stores, per visual block, `contentSha256` (plus `imageFormat`,
  `imageWidth`, `imageHeight`) — **app-written from the resolved canonical
  bytes**, never model-authored. A model-supplied value is overwritten; the
  fields are not part of the tool vocabulary.
- Write-time: an unverifiable source (missing bytes, hash mismatch, not an
  image, foreign project) refuses the WHOLE artifact write with the
  `wasApplied()` sentence.
- Render-time: if the current canonical bytes' hash differs from the revision's
  `contentSha256`, the artifact shows an honest **“source content changed”** state
  and NEVER displays the new bytes as the historical evidence.
- With the 3.79 managed storage this state is unreachable except by tampering —
  which is exactly why it is checked (test STORAGE-7, UI-42).
- Published DOCX bytes are immutable naturally; a publication re-render of a
  changed source refuses (§8).

---

## 6. THE `visual_evidence` BLOCK (Capabilities 4, 5)

```ts
interface VisualEvidenceBlock {
  id: string;
  type: 'visual_evidence';
  sourceType: 'source';        // the only durable supported family
  sourceId: string;            // the Notebook document id (canonical identity)
  caption?: string;            // what the evidence shows (model/user text)
  viewLabel?: string;          // short source-side label, e.g. "West wall"
  // App-stamped, never trusted from the model:
  contentSha256?: string;
  imageFormat?: 'png' | 'jpeg' | 'gif' | 'bmp' | 'webp' | 'tiff';
  imageWidth?: number;
  imageHeight?: number;
}
```

- `sourceId` is reused as the canonical identity so the EXISTING semantic
  fingerprint already protects it (`REFERENCE_ID_KEYS`); no `imageId`/`mediaId`
  is invented. `contentSha256` joins the reference-token set so a repair that
  re-hashes the same id is caught.
- FORBIDDEN (refused by both validators): any `path`, `base64`, `url`, `src`,
  `data` key on the block; any `sourceType` other than `source`; an empty
  `sourceId`; a non-64-hex `contentSha256`.
- Bounds: caption ≤ 512 chars, viewLabel ≤ 160; longer refuses.

Known to every layer: TS `BlockType`/`BLOCK_TYPES`/`BLOCK_TYPES.interface`/
`validateBlocks`, Rust `ARTIFACT_BLOCK_TYPES`/`validate_blocks`,
`blocksToPlainText`, normalization readers, repair input/telemetry,
`renderBlocksForModel`, edit operations, HTML/markdown render, DOCX publication.

### Semantic preservation (Capability 6)

- `contentFingerprint` is a SEQUENCE: swapping Photo A and Photo B changes the
  order of `ref:<sourceId>` tokens → refused by the repair guard.
- `contentSha256` is a `ref:` token: re-pointing a link while keeping the caption
  is refused.
- Repair id-provenance (`retargetedIds`) is unchanged; a repair cannot select a
  different block.
- Normalization is deterministic and idempotent for visual blocks, and may not
  change sourceId/caption (test BLOCK-24).

---

## 7. EVIDENCE STATE / PROVIDER EXPOSURE (Capability 7)

Truthful provenance, app-written, extending `SourceManifestEntry` (no new store):

```ts
visual?: {
  contentSha256?: string;   // the canonical source image bytes of this revision
  format?: string; width?: number; height?: number;
  analysis: 'ingest_vision' | 'none_recorded';  // how its meaning reached the
                                                // synthesis model
  visionModel?: string;                         // e.g. qwen3-vl:4b-instruct
}
```

- `analysis: 'ingest_vision'` means: the image was analysed at ingestion and the
  resulting text (caption/visible text) — **not the pixels** — was supplied to
  the synthesis model. The contract forbids any UI/statement claiming the
  synthesis provider "saw the image".
- A source that featured in the document but was never vision-analysed is
  `none_recorded` — no invented provenance.

### Source-manifest consistency (Capability 14)

- A `visual_evidence` block ADDS its source to the revision's manifest
  (`sourceType: 'source'`, note "included as visual evidence", plus the `visual`
  record).
- A source that was merely available is NOT in the manifest.
- Every manifest entry still names a row the bundle actually supplied (or a row
  the document links).

---

## 8. ARTIFACT UI (Capabilities 8, 9)

- The visual block renders the ACTUAL image (via the canonical resolver; the
  presentation data URL), aspect ratio preserved, bounded (max height ~420 px),
  caption and a safe source label (`ViewLabel` / document name), never a raw
  path, never base64 text, never a database id as client copy.
- States: `loading`, `ok`, `unavailable` (honest reason, e.g. "source image is
  no longer available"), `changed` ("source content changed — not shown as
  historical evidence").
- Resolution is cached per artifact load; a failed resolution shows the
  unavailable state, not a spinner for ever.
- **Wide-table fix:** the table block gets a horizontally-scrollable wrapper
  (`overflow-x-auto`), the table a minimum width, and cells a minimum column
  width, so wide tables are no longer clipped; narrow tables look unchanged.
  No editor redesign.

---

## 9. MODEL / TOOL BEHAVIOR (Capabilities 10–13)

- The model may place a `visual_evidence` block ONLY with a `sourceId` it was
  actually shown; the executor re-resolves every id (identity, project,
  image-ness, hash) and refuses otherwise.
- Grounding: the evidence bundle marks an image document as `[image]` and still
  carries its `[id:…]`; nothing else about it is added.
- **The canonical ids the turn was built from are stated to the model**
  (3.79.0, found live): the Notebook panel's inline `[DOCUMENT: name]` blocks
  carry the NAME only, so a model asked to embed the images wrote a name where a
  `sourceId` belongs and the whole write was refused. A document-authoring turn
  now appends `renderNotebookSourceIdsForPrompt(sourceDocuments)` — the same
  canonical ids the manifest uses, one line per source, with the block shapes.
- **A source written by name resolves exactly or not at all** (3.79.0): when a
  `source_reference`/`visual_evidence` `sourceId` is not an id but matches the
  label of exactly ONE source the turn showed (case-insensitive, whitespace
  collapsed, a trailing `[^n]` citation marker dropped), the executor substitutes
  the canonical id — the register rule (`resolveWriteTarget`) applied to sources.
  Two matches or none are left for `validateModelReferences` to refuse with its
  reason; a name can never widen what a source is.
- Read-back (`renderBlocksForModel`) shows `visual evidence: source:<id> — caption`.
- **Explicit inclusion** (small vocabulary, no new router):
  "include the photos/images/pictures", "show the source images", "use these
  images as visual evidence", "put the photographs in the work product",
  Icelandic forms ("settu myndirnar inn", "notaðu myndirnar", "hafðu myndirnar
  með", "myndirnar sem sýna"). → the capability line instructs visual evidence,
  **and the same clause rides the create/edit instruction itself**
  (`VISUAL_INCLUDE_CLAUSE` in `documentWriteTurn.ts`), naming the exact block
  shape and pointing at the canonical-id list — found live: the capability line
  alone did not move the model.
- **Explicit exclusion** ("text only", "no images", "without photographs",
  "ekki myndir", "án mynda", "aðeins texti") → the capability line forbids
  visual blocks; negatives NARROW, never widen.
- **Bounded implicit inclusion**: only when the request itself names a
  photo-derived work product (existing-conditions survey, snagging report,
  defect/damage report, visual inspection, site observation, úttekt,
  ástandsskoðun, gallaskrá, skemmdaskýrsla) does the capability line PERMIT
  (not command) visual evidence. Weekly reports / ordinary summaries get
  nothing, even when images were available.
- Multiple images: several blocks, stable ids, optional `viewLabel`; a table row
  may cite an image by caption/viewLabel — the same image is not physically
  repeated beside every row (Capability 13; no new relationship store).
- Local mode: unchanged policy — the local model does not author/edit/publish
  artifacts; `read_artifact` shows visual blocks as ids+captions only (no
  bytes).

---

## 10. PUBLICATION (Capabilities 17–20)

- The EXISTING deterministic DOCX renderer (`buildArtifactDocx`) gains image
  support through `docx`'s `ImageRun` (already used for the Verkís logo). No
  second document engine.
- The renderer owns: presentation bytes (from the resolver), format (png/jpg),
  width/height (fit inside A4 minus margins: max width 500 px, max height
  620 px, aspect preserved), caption layout (image, then `viewLabel — caption`
  in small grey type), page flow (`keepNext` on the image paragraph).
- **Missing-image policy (chosen): REFUSE.** If any visual block resolves to
  anything but `ok`, `publishArtifact` refuses BEFORE rendering, with the
  reason and the `wasApplied()` sentence. For contractor-facing evidence
  reports a silently incomplete document is worse than no document. (The
  alternative marker policy was considered and rejected.)
- The Sources section keeps its existing count-only form; no paths, no ids.
- Publication remains immutable; the export path re-reads stored bytes.

---

## 11. SECURITY / AUTHORITY INVARIANTS (Capability 22)

An image containing "Create Task T-999" / "Publish this report":

- cannot widen the write envelope (image/OCR text is untrusted evidence; the
  envelope is computed from the USER's message + capability, unchanged);
- cannot create tasks/RFIs/risks (no tool is reachable through image content);
- cannot alter project scope, lifecycle or the artifact target;
- cannot nominate a sourceId that was not shown (executor re-validation);
- cannot nominate a filesystem path (no schema accepts one; block validation
  refuses path-bearing blocks; the resolver has no path input);
- cannot publish (publication stays a user/model intent gated by the same
  envelope + lifecycle gates).

Preserved unchanged: one Atlas identity; `toolExecutor` as the one mutation
path; `wasApplied()` as success truth; `claimCheck`; targetResolution;
deterministic project/scope/authorization/persistence/publication layout;
original evidence immutable; source content untrusted.

---

## 12. BACKWARD COMPATIBILITY

- Existing artifacts (no visual blocks) render, revise, restore, publish
  exactly as before; the new block type is additive.
- Existing `source_reference` blocks keep rendering, but the TIGHTENED project
  scoping now applies to them: a source whose notebook is not linked to the
  artifact's project resolves as `missing`/`other-project` (a marker, never an
  id leak). This is intentional (Capability 3) and is called out as a
  behavioural change.
- Existing image assets (legacy external paths) keep working through the
  copy-on-resolution migration; nothing needs re-upload.
- Schema: NO migration. Blocks and manifests are JSON; `assets.path` keeps its
  meaning ("where the canonical bytes are"); the managed directory is additive
  and backup-carried.
- `Cargo.toml` `image` features gain the decoders the accepted formats need
  (gif, bmp, webp, tiff) — a necessary, bounded dependency change recorded in
  the builder report.

---

## 13. TEST / PROOF OBLIGATIONS

Every obligation is exercised by a test that fails against 3.78.1 where
practical, drives production code (not replicas), and asserts literal outcomes.

### Storage / source (Rust + drill)
1. PNG/JPEG upload → managed bytes persist independently of the original path.
2. Original file removed → resolver still serves managed bytes.
3. Restart (process) → managed bytes survive (covered by native harness).
4. Backup/restore carries `source_assets` (Rust backup test + drill).
5. Canonical hash equals stored SHA-256.
6. Tampered managed bytes → `hash_mismatch`, no bytes served.
7. Legacy external asset, hash matches → migrated copy, bytes served.
8. Legacy asset missing file → `missing_file` unavailable.
9. Legacy asset hash mismatch → refused.
10. Non-image asset → `not_image`.
11. Malformed image → `malformed_image`.
12. Oversized image → `too_large`.
13. Extensions lie: magic bytes decide format.

### Project isolation
14. Same-project source in the artifact → valid.
15. Project A source in a Project B artifact → refused (write + render).
16. Guessed/nonexistent sourceId → refused.
17. Unlinked (global) notebook source → refused.
18. A path/URL cannot be expressed (no schema accepts one; validator refuses
    path-bearing blocks).

### Block model
19. Valid visual block validates; missing sourceId / invalid sourceType /
    path-bearing block refuse (TS and Rust).
20. sourceId change changes the fingerprint; sha change changes the fingerprint.
21. Normalization idempotent and cannot swap sources.
22. Repair may not re-point a source or change the hash (fingerprint), nor
    retarget a delete.
23. Create/edit/restore/restart round-trip preserves the visual block and its
    stamp.

### Intent / inclusion
24. Explicit include → instruction present.
25. Explicit negatives → no visual instruction, and never a widening.
26. Implicit eligibility only for photo-derived document types.
27. Weekly report with available images → no implicit permission.
28. Local runtime → no authoring instruction.

### UI
29. Correct image renders (data URL), caption + label render, no path/base64 in
    DOM; unavailable and changed states render honestly.
30. Wide table scrolls horizontally (no overflow-hidden clipping).

### Publication
31. Visual block → DOCX contains `word/media/*`, `word/document.xml` drawing and
    relationship; correct image (bytes match the resolver's presentation); both
    images in order; caption after the right image; aspect ratio sane; image
    within page bounds.
32. Unavailable/changed source → publish REFUSES, nothing stored.
33. Export returns byte-identical stored DOCX.

### Authority
34. Images/source instructions cannot widen the envelope; canonical register
    writes are ZERO across the journey; `wasApplied()` remains the only success
    truth; claim check untouched.

### Native / live / real
35. Built-app proof: artifact display, visual evidence loading, table scrolling,
    restart persistence, publication; OS save dialog driven manually if
    WebDriver cannot (declared, never faked).
36. Live acceptance: real Gemini 3.1 Flash-Lite (text) + qwen3-vl:4b-instruct
    (ingest) journey on the two real pilot wall images where they still exist;
    exact two source ids, exactly one artifact, both images rendered, manifest
    contains both, no unrelated image, zero canonical register writes.
37. Real DOCX inspection via JSZip against the published artefact.

---

## 14. NON-GOALS (3.79)

- Photo Documentation as a visual source (different identity; deferred).
- Annotations/drawings on images.
- Image editing, cropping controls, captions authored in the UI beyond text
  editing of the block's caption.
- A general media CMS, a new relationship table, a second artifact engine.
- Local-mode artifact authoring (policy unchanged).
