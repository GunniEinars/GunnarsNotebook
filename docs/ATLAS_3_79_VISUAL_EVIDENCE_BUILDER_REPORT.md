# ATLAS 3.79.0 — VISUAL EVIDENCE IN ARTIFACTS & PROFESSIONAL PUBLICATIONS
## Builder report

**Mode:** CODE (senior implementation engineer). **Not** an independent review
and **not** a certification. This report distinguishes PROVEN / IMPLEMENTED /
TESTED / NATIVE VERIFIED / LIVE-PROVIDER VERIFIED / LIMITATION / NOT VERIFIED.

Contract: [ATLAS_3_79_VISUAL_EVIDENCE_ACCEPTANCE.md](ATLAS_3_79_VISUAL_EVIDENCE_ACCEPTANCE.md).

---

## 1. Exact baseline

- Repository tip at the start, verified with `git rev-parse HEAD` and
  `git log`: **`bcc0afa`** — *"docs(atlas): mark the frozen 3.78.1 candidate as
  the docs-only hash tip"*, version **3.78.1** in `package.json`,
  `src-tauri/Cargo.toml` and `src-tauri/tauri.conf.json`.
- Working tree: clean except one pre-existing UNTRACKED doc
  (`docs/ATLAS_3_77_REAL_PROJECT_STARTUP_AUDIT.md`, from the prior session — not
  touched, not committed here).
- The reconnaissance claims were re-verified against the source (block types,
  `assets.path` semantics, the weak `belongsTo('source')`, DOCX-only
  publication, Photo Documentation's separate identity, chat-image
  ephemerality). One reconnaissance detail was corrected in passing:
  `docs/BRINE`-class brewery assumptions appear nowhere; nothing
  brewery-specific was found in the touched paths.

## 2. Final architecture

Five layers, each owning one decision, none duplicating another:

1. **Managed source bytes** (Rust, upload + resolver) — the app owns an
   immutable canonical copy of every uploaded Notebook image source.
2. **The canonical resolver** (`knowledgebase_resolve_visual_source`) — the ONE
   way a `sourceId` becomes verified pixels: project scope, hash, magic bytes,
   bounds, presentation derivative.
3. **The `visual_evidence` block** (TS + Rust validators, fingerprint) — one
   canonical `sourceId`; app-stamped hash/format/dimensions; no path, URL or
   bytes.
4. **The turn vocabulary** — the evidence bundle marks `[image]`, the turn is
   given the canonical ids, and the inclusion decision rides both the capability
   line and the create/edit instruction.
5. **The deterministic renderers** — the workspace shows the actual bytes; the
   EXISTING DOCX renderer embeds them via `ImageRun`, and refuses publication
   when evidence cannot be embedded.

No new agent, no second artifact engine, no new relationship store, no
migration (blocks and manifests are JSON; the managed directory is additive and
backup-carried).

## 3. Managed source-byte design (Capability 1)

- **Location:** `{app_data_dir}/source_assets/{assetId}/{sha256}.{ext}` —
  deliberately NOT `library/`, which is the generated/publication library
  (`knowledgebase_list_library_files` lists it as documents) and must never
  contain, or display, a source image as if it were a publication.
- **At upload** (`knowledgebase_upload_file`, images only): the bytes are read
  once, hashed (SHA-256) and written through `write_managed_source_copy`
  (`.part` → rename; an existing hash file is kept — immutability), and
  `assets.path` points at the managed copy. The user's original path stays
  descriptive metadata (`knowledge_base_documents.metadata.originalPath`).
- **Refusal, not fragility:** an image whose bytes cannot be read fails the
  upload honestly; a hash we cannot verify is not registered.
- **Backup/restore:** `BACKUP_FILE_DIRS` gains `source_assets`, so the bytes
  ride beside the JSON exactly like `photos/` and `library/`.
- **Tested:** `backup::tests::canonical_source_bytes_travel_with_the_backup`
  (fails against 3.78.1 — the folder was not carried);
  `.e2e-tauri/artifact-journey.mjs` 7b uploads a real PNG through the real
  command and reads `assets.path` back out of SQLite.

## 4. Legacy migration behaviour (Capabilities 1, 15)

Copy-on-resolution, inside the ONE resolver:

| State | Behaviour |
|---|---|
| Managed copy present | Used (hash re-checked) |
| External original exists AND hashes to `assets.sha256` | Copied into managed storage once; `assets.path` updated; then used |
| External original missing | `unavailable` / `missing_file` — never substituted |
| External present, hash differs | `unavailable` / `hash_mismatch`; nothing copied |
| Stored hash empty | `unreadable` — refused |

**LIVE VERIFIED on the real pilot:** both wall images were legacy external
assets; the acceptance run's resolver calls migrated them (managed copies of
2,210,483 B and 4,247,571 B now exist under `source_assets/` with hashes
`355a54c9…` and `90b24a7f…`, matching the database). The real database itself
was not touched — its next resolution finds the managed copies.

## 5. Canonical resolver (Capability 2)

`knowledgebase_resolve_visual_source(sourceId, projectId, includePresentation?)`
— no path argument exists anywhere in the contract. Steps: document → knowledge
base → project-link proof; asset and `type == 'image'`; canonical bytes with the
migration above; re-hash vs stored SHA-256 (mismatch = no bytes served); MAGIC
BYTE format detection (`detect_visual_format`); header-dimension pixel bound
BEFORE any decode (80 MP, 60 MB); decode (`image` crate, EXIF orientation
applied where the decoder supports it); presentation derivative (max 1600 px;
PNG for png/gif/bmp or alpha, JPEG q85 for jpeg/webp; one bounded retry at
1024 px; hard byte cap 8 MB); vision-provenance lookup (`asset_vision`).

Companion command `knowledgebase_document_scope(docId)` — the canonical
source→project membership answer used by reference validation (§6).

Registered in `main.rs`; both mirrored exactly in `mockElectron.ts` (the browser
mock answers `unavailable` rather than fabricating a thumbnail — a mock that
agrees with nothing certifies nothing).

## 6. Project source-scope fix (Capability 3)

- `belongsTo('source')` used to `return true`. It no longer exists for sources:
  `resolveSourceDocument()` asks `knowledgebase_document_scope` — the document's
  knowledge base must be linked to the artifact's project. Another project's
  source resolves `other-project`; an unlinked (global) notebook's source
  resolves `other-project`/`missing`; both print a marker, never a name or id.
- Applies to `source_reference`, the new `visual_evidence`, model-reference
  validation (`validateModelReferences`) and render-time resolution. The
  resolver re-proves the same membership independently in Rust.
- **Tested:** `visualEvidenceRender.test.ts` (foreign/unlinked/missing cases,
  non-vacuous), Rust `a_foreign_or_unlinked_notebook_is_never_authorized`.

## 7. `visual_evidence` schema (Capabilities 4, 5)

```ts
{ id, type: 'visual_evidence', sourceType: 'source', sourceId,
  caption?, viewLabel?,
  contentSha256?, imageFormat?, imageWidth?, imageHeight? }   // app-stamped
```

- Known to: TS `BlockType`/`BLOCK_TYPES`/`validateBlocks`, Rust
  `ARTIFACT_BLOCK_TYPES`/`validate_blocks`, `blocksToPlainText`,
  `modelInput` readers (aliases: image/img/photo/photograph/picture/figure/
  visual/…), `normalize` (`CANONICAL_BLOCK_TYPES`), `editOps` (insert/replace/
  delete/move), `renderBlocksForModel`, HTML/markdown render, DOCX publication,
  repair’s schema readers.
- Both validators REFUSE: a missing `sourceId`; any `sourceType` but `source`;
  a `path`/`base64`/`url`/`src`/`data` key; a non-64-hex hash; an unknown
  format; absurd dimensions; over-long caption/label.
- The model never authors the stamp: `stampVisualEvidence` overwrites
  `contentSha256`/`imageFormat`/dimensions on every newly written block from the
  resolver’s verified bytes; only an EXISTING block’s stamp is enforced (drift
  guard).

## 8. Semantic-preservation handling (Capability 6)

- `contentFingerprint` is a SEQUENCE and already treated `sourceId` as a
  `ref:` token; `contentSha256` joined the reference-token set
  (`REFERENCE_ID_KEYS`), so re-hashing a source without changing the id is
  caught. A repair swapping Photo A for Photo B, dropping, duplicating or
  reordering evidence changes the sequence → refused (`checkContentPreserved`).
- Block-level repair id-provenance (`retargetedIds`) is untouched; a repair
  cannot select a different block, and `delete_block` carries no content by
  design (proven in 3.70.1).
- Normalization is deterministic and idempotent for visual blocks; a
  path-bearing block is kept INTACT so the validator refuses it by name (a
  reader that silently dropped a path would hide the attempt).
- **Tested:** `visualEvidenceBlocks.test.ts` (13 cases: swap, drop, duplicate,
  re-hash, re-point, idempotence, marker lifting).

## 9. Provider / evidence-state provenance (Capability 7)

`SourceManifestEntry` gains an APP-WRITTEN `visual` record:

```ts
visual?: { contentSha256?, format?, width?, height?,
           analysis: 'ingest_vision' | 'none_recorded', visionModel? }
```

`analysis: 'ingest_vision'` means: the image was analysed at ingest and its
RESULTING TEXT (caption / visible text) — never the pixels — was what reached
the synthesis model. The record is written by `stampVisualEvidence` from the
resolver’s own `asset_vision` lookup; Rust validates the shape and refuses
`path`/`url`/bytes keys on it. Nothing claims “the provider saw the image”.

Manifest consistency (Capability 14): a visual block ADDS/UPGRADES its source
entry (never duplicates it); sources merely available stay out;
`visualEvidenceTooling.test.ts` proves both, plus the caption-not-source case.

## 10. UI rendering (Capability 8)

`ArtifactWorkspace` resolves each visual block through the canonical resolver
once per revision (`resolveVisualBlocks`, cap 30) and renders:

- the ACTUAL image (`data:image/<png|jpeg>;base64,…` from the presentation
  derivative), aspect preserved, `max-h-[420px]`;
- editable caption and view label inputs;
- honest states: `loading`, `unavailable` (with reason), `changed` (“source
  content changed … not shown as historical evidence”) — never a spinner for
  ever, never a substituted image;
- no raw path, no base64 as text, no database id as client copy.

**Tested:** `visualEvidenceWorkspace.test.tsx` (4 cases); NATIVE VERIFIED in
`artifact-journey.mjs` 7b (actual `data:image/png` in the DOM) and after a real
process restart (8-restart).

## 11. Wide-table fix (Capability 9)

The table block’s wrapper is `overflow-x-auto` (was `overflow-hidden`), the
table `w-max min-w-full`, and header/data cells `min-w-[8rem]` so columns keep a
readable width and long content stays editable; narrow tables are unchanged.
**Tested:** the workspace test asserts the scroll contract and minimum widths.

## 12. Explicit / implicit inclusion (Capabilities 11–14)

One pure module, `lib/artifacts/visualInclusion.ts`:

- `explicit_include` — the photo/photo-request vocabulary (EN + IS, `\p{L}`
  boundaries; negatives checked FIRST so a negative always wins).
- `explicit_exclude` — “text only”, “no images”, “án mynda”, “engar myndir” …
  narrows and only narrows; the instruction forbids blocks.
- `implicit` — only photo-DERIVED work products (existing-conditions survey,
  snagging/defect/damage report, visual inspection, úttekt, ástandsskoðun,
  gallaskrá, skemmdaskýrsla…); permission, never a command.
- `none` — ordinary reports get nothing; the visual block shape is not even
  described to the model on such a turn (no nudging).

The decision travels THREE ways, deliberately: the capability line
(`renderCapabilityForPrompt`), the create/edit instruction itself
(`VISUAL_INCLUDE_CLAUSE`/`VISUAL_EXCLUDE_CLAUSE` in `documentWriteTurn.ts`), and
the block-shape vocabulary. Local runtime keeps the unchanged refusal — images
or not.

**Found live (and fixed):** the capability line alone did not move the model.
The first live run wrote a TEXT-ONLY survey; the second wrote the document but
wrote the images' NAMES into prose. Two deterministic fixes follow in §12a/§12b
and the third live run passed all visual checks.

**12a — the canonical ids are given to the model.** The Notebook panel’s inline
`[DOCUMENT: name]` blocks carry the NAME only. `renderNotebookSourceIdsForPrompt(sourceDocuments)`
now appends the canonical ids on a document-authoring turn (the same ids the
manifest uses) with the block shapes. Prompt-side; tested in
`documentWriteTurn.test.ts`.

**12b — a name resolves exactly, or not at all.** A `sourceId` that is not an
id but matches the label of exactly ONE source the turn showed (case-insensitive,
whitespace collapsed, trailing `[^n]` citation marker dropped) is replaced with
the canonical id — the register rule applied to sources. Two matches or none are
left for validation to refuse. Tested in `visualEvidenceTooling.test.ts`
(including the exact live string `wall-west.png[^2]`).

## 13. Revision / restore (Capability 16)

Blocks are JSON in `artifact_revisions`; the visual block and its stamp survive
create/autosave/revise/restore/archive with no schema change. A restore
APPENDS a revision reproducing the older one (3.69.1 semantics, untouched), so a
restored visual block carries its OWN `contentSha256` — a re-pointed source
afterwards renders `changed`, never “the new bytes as history”. The native
journey proves create → publish → restart → still rendering the same bytes.

## 14. DOCX implementation (Capabilities 17–19)

- The existing renderer (`buildArtifactDocx`) resolves each visual block through
  `buildRenderModel` → `resolveVisualBlocks` and emits
  `ImageRun({ data, transformation, type })` — the same primitive the Verkís logo
  already uses; no second document engine, no hand-rolled ZIP.
- Layout is renderer-owned and deterministic: fit in 500×600 px, aspect
  preserved (`visualDisplaySize`), centred, `keepNext`+`keepLines`, caption
  paragraph (`viewLabel — caption`, grey italic) directly beneath.
- **Missing-image policy: REFUSE.** `publishArtifact` inspects the render
  model’s visual states before rendering anything; any `unavailable`/`changed`
  stops the publication with the reason and the `wasApplied()` sentence, and
  nothing is stored. A belt-and-braces marker paragraph exists for a future
  caller that skips the check — a missing image can never be silently absent.
- The Sources section keeps its count-only form; no paths, no ids.

## 15. Publication proof (Capabilities 17–19)

- **Unit, programmatic (JSZip):** `visualEvidenceRender.test.ts` unzips the
  produced bytes and asserts: the EXACT base64 of both source presentation
  images are present as `word/media/*` parts; `word/document.xml` contains
  `<w:drawing>`; both captions appear; the drawing extent is 4:3 for the
  1200×900 source; the extent is inside the A4 text column (≤ 6,048,000 EMU);
  document order west→east; refusal cases store nothing.
- **NATIVE VERIFIED** (`artifact-journey.mjs` 7b): publish through the real
  workspace button → `artifact_publication_list` → read the file → JSZip: the
  4×4 uploaded image (by IHDR) is a media part; drawing + caption present.
- **LIVE VERIFIED** (`atlas-acceptance-visual-survey.mjs`): Document 01
  recorded; the file on disk hashes to the publication record; the DOCX embeds
  3 distinct real media parts (logo + both photographs); `word/document.xml`
  carries the drawing; BOTH captions appear under their images; **no path, no
  `source_assets` name and no internal source id leaks into the formal
  document.** Artifact: *Existing Conditions Survey Niðurrifsveggir G9 — Skjal
  01.docx*.

## 16. Source-integrity proof (Capability 15)

- Tampered managed bytes → `hash_mismatch`, NO bytes in the response (Rust test
  `tampered_managed_bytes_refuse_and_serve_nothing`).
- Hash-mismatching legacy file → refused, not copied
  (`a_legacy_asset_that_moved_or_changed_is_never_substituted`).
- Revision stamp ≠ current bytes → `changed` in the UI; publication refused
  (unit + native + live suites above).
- Extensions lie: magic bytes decide (`magic_bytes_decide_the_format_not_the_extension`,
  and a real BMP fixture decodes to a PNG derivative).

## 17. Backup / restart proof (Capabilities 1, 16)

- **Rust backup test** (new): a `source_assets` tree round-trips
  export→import with identical bytes.
- **NATIVE VERIFIED**: `artifact-journey.mjs` restarts the real process and
  re-opens the visual work product; the image still renders — from the managed
  bytes, after the user's original upload file was DELETED mid-run.
- The backup drill (`GNN_DRILL_DB`) is not re-run here; the generic
  `BACKUP_FILE_DIRS` mechanism it exercises is covered by the Rust test above
  and unchanged in shape. **LIMITATION:** the full drill against a real database
  copy was not re-run in this session.

## 18. Security / authority proof (Capability 22)

- Image/OCR content cannot widen authority: the write envelope is computed from
  the USER's words; nothing in the resolver, the block or the inclusion
  vocabulary grants any register capability. The live journey's
  `4-registers` check: **zero canonical register rows created or changed**; no
  other project touched.
- No path authority: no model-facing schema accepts a path; both validators
  refuse path-bearing blocks; the resolver has no path input; the IPC contract
  returns bytes+metadata only.
- No id invention: a guessed `sourceId` is refused (`not_found`), a foreign one
  `not_authorized`; a name resolves only against the shown sources (§12b).
- The model cannot author evidence identity: stamps are overwritten from
  verified bytes.
- `wasApplied()` remains the only success truth; `claimCheck` untouched (the
  live run's `3-no-correction` check confirms no correction was needed).

## 19. Real-provider proof

**LIVE-PROVIDER VERIFIED** — `.e2e-tauri/atlas-acceptance-visual-survey.mjs`
against a COPY of the real database (conversations cleared for a cold start;
outbound credentials stripped by `neutralise-outbound.mjs`; the real app data,
including the source_assets migration, is real):

- Provider: OpenRouter `google/gemini-3.1-flash-lite` (the documented primary),
  key present in the copy.
- Vision pathway: the two images' INGEST vision output (qwen3-vl:4b-instruct)
  was what the synthesis model received; the manifest says `analysis:
  ingest_vision` with the model name — the app never claims pixel inspection.
- Journey: *"Analyse these two wall images and create an Existing Conditions
  Survey. Include the photographs as visual evidence in the Work Product. Do
  not create Tasks, RFIs, Risks or other project-register entries."* —
  **26 checks, 0 failures**: exactly one artifact, both chosen images embedded
  (the exact two source ids), hashes/formats stamped, manifest provenance
  matching, resolver serving verified bytes, publication as above, register
  writes zero, no correction.
- The publication file this acceptance created in the user's real library was
  removed after certifying it (the copy isolates the database, not app data).
- Earlier live attempts are recorded honestly: attempt 1 (link refusal from a
  name-as-id) and attempt 2 (text-only document) drove §12a/§12b and the
  instruction clause; they are part of the evidence, not hidden.

## 20. Real pilot proof

- The two pilot wall images exist at their original external paths and were
  used as-is: *Léttur veggur (Vestur) sem á að rífa.png* (4,247,571 B, sha
  `90b24a7f…`, source id `e916fbfc…`) and *Léttur veggur (austur) sem á að
  rífa.png* (2,210,483 B, sha `355a54c9…`, source id `f9faf848…`).
- Both were migrated to managed storage by the resolver (copy-on-resolution),
  and the live artifact embedded EXACTLY those two, with Icelandic captions
  (“Vestur”, “Austur”), hashes matching the database.
- No replacement evidence had to be manufactured; no original was modified.

## 21. Canonical register write count

**ZERO** — across the entire live journey (analyse → survey → artifact →
publish), asserted by the harness’s before/after register snapshot across
projects, RFIs, risks, decisions, deliverables, contacts, change orders,
submittals, transmittals, procurement, coordination, notes, events, tasks and
communications.

## 22. Limitations

- **TIFF is not decodable in this build** (crates.io index could not resolve the
  `tiff` version `image` 0.25 requires). It is detected by magic bytes and
  refused with `unsupported_format` — honest, never substituted. Recorded in the
  Cargo.toml comment and the acceptance doc.
- GIF/WebP decode paths are compiled (features enabled) and BMP/GIF/WebP formats
  are magic-byte-tested; only PNG/JPEG/BMP have decode fixtures in the Rust
  suite (**BMP** newly added). A GIF/WebP fixture would strengthen the proof.
- The backup **drill** against a real DB copy was not re-run; a focused Rust
  test covers the new directory’s travel.
- The workspace offers caption/view-label editing and deletion, but no UI
  picker for ADDING a visual block (the model and the API add them) — a
  deliberate 3.79 boundary.
- `atlas-e2e.mjs` runs a deterministic model boundary; the model-dependent
  visual behaviour is proven by the live suite, not by that suite.

## 23. Deferred Photo Documentation support

Site photos (`site_photos`, v27) have durable project-owned bytes but a
SEPARATE identity (`photoDocumentationService`, their own directory), not a
Notebook source. Per the brief, 3.79 does not fake their provenance: they are
refused by the resolver (`not_found`, because no document row exists) and are
recorded as follow-up work. The resolver abstraction is a single command whose
`sourceType` vocabulary is deliberately one family; a future
`site_photo`-backed resolver can be added behind the same contract without
changing blocks (the block names `sourceType`/`sourceId`, both app-resolved).

## 24. Future annotation compatibility

The block stores only identity plus display text, and its stamped hash is the
EXACT bytes that were referenced. Annotations (overlays, arrows, redaction)
would be produced as a NEW derivative whose hash is stamped like any other —
the revision then records which rendering it embedded, and a re-annotated source
renders `changed` rather than silently replacing history. Block ids are stable,
captions are editable text, and `viewLabel` already gives a per-evidence label —
so annotation metadata can be added as app-stamped fields without a new block
type or a migration.

## 25. Exact commit(s)

- **Baseline:** `bcc0afa` (3.78.1).
- **This change:** `7823a9d` — *"feat(atlas): visual evidence in artifacts and
  professional publications (3.79.0)"* on `feature/atlas-pm-workflows`, 39 files
  changed, +5,237/−80. The repository's post-commit hook auto-pushed it:
  `origin/feature/atlas-pm-workflows` is at `7823a9d` (private remote).
- One pre-existing untracked doc from the prior session
  (`docs/ATLAS_3_77_REAL_PROJECT_STARTUP_AUDIT.md`) was deliberately left
  untracked — not part of this change.

### Gate results at this commit

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | 0 errors |
| Unit suite (`npx vitest run`) | **3,925 passed**, 8 skipped (233 files) |
| Rust (`cargo test -- --skip export_bindings --test-threads=1`) | **239 passed**, 0 failed, 7 ignored |
| `npm run lint` | 0 errors (2,832 standing warnings) |
| `npm run lint:ps1` | clean (17 scripts) |
| DeepSweep (`scripts/deepsweep-scan.mjs`) | 1,564 canonical (1,350 editor-only + 214 workspace), **0 requiring review**; ledger `deepsweep-ledger-2026-09-28.csv` |
| Native `artifact-journey.mjs` | **93 assertions**, incl. 12 new 7b visual-evidence + restart checks |
| Native smoke (`npm run test:e2e:tauri`) | PASSED |
| Native `atlas-e2e.mjs` | 28 scenarios, 254 assertions, PASSED |
| Native `lifecycle-ui.mjs` | PASSED |
| Live acceptance (`atlas-acceptance-visual-survey.mjs`) | **26 checks, 0 failures** (Gemini 3.1 Flash-Lite via OpenRouter; real pilot images) |
| Canonical register writes (live journey) | **0** |

**Verdict: IMPLEMENTATION GATES PASSED — READY FOR ADVERSARIAL REVIEW.**
Not independently reviewed; not certified. Handed to a fresh Debug session.
