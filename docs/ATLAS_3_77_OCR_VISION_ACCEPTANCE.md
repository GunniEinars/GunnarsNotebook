# ATLAS 3.77 — OCR & VISION-BACKED SOURCE INGESTION

## ACCEPTANCE CONTRACT (frozen before production code)

**Phase:** 3.77.0
**Baseline:** version `3.76.2`, commit `16ecd302c175f2706291b3b145ef69eeae0df460`,
branch `feature/atlas-pm-workflows`
**Independent review after builder completion:** Opus 5 Extra High

This document is written **before** any production code changes. It defines what is
built, what is deliberately not built, how the application decides, and what evidence
proves it. Everything below is binding on the builder; deviations are recorded in
`docs/ATLAS_3_77_BUILDER_REPORT.md` with their reason.

---

## 1. Product objective

Atlas can already read native-text PDFs, DOCX, TXT/MD/CSV, Classic Outlook
attachments, canonical project information, communications, meetings, artifacts and
planning evidence. It cannot read scanned/image-only PDFs, mixed PDFs whose scanned
pages carry the content, PDFs whose text layer is corrupt, site photographs, image
attachments, or visually meaningful content a text layer misses.

3.77 adds that capability as an **application-owned READ/PERCEPTION pipeline whose
output is SOURCE EVIDENCE**. Atlas reasons over the evidence; it never gains authority
from it.

**The primary architectural principle: ONE ATLAS.** No OCR agent, no vision agent, no
document agent, no photo agent, no drawing agent. One identity, one executor, one
evidence pipeline — the 3.76.2 guarantees stay frozen.

---

## 2. Source origins

| Origin | Path | Status |
|---|---|---|
| A. Outlook email attachment (PDF, image) | existing `outlook_read_attachment` + `scripts/outlook_attachment.ps1` fixture/COM acquisition | **required** |
| B. Classic Outlook image attachment | same, capability class `visual_image` | **required** |
| C. Project site photo | existing `photoDocumentationService` store (`site_photos` rows + `photos/<projectId>/` files via `fs_read`/`fs_write`) | **required** |
| D. General file import / drag-drop / file manager | — | **out of scope**; chat image paste remains the existing `visionInput.ts` path, unchanged |

No new file manager, no arbitrary-path API, no "vision upload" truth store.

## 3. Supported and unsupported visual/document types

**Supported:** PDF (native text + page rasterization), PNG, JPEG/JPG, WebP.
**Unsupported, refused honestly:** TIFF (no safe existing decoder path configured),
GIF (animation semantics out of scope), SVG, HEIC, executables/archives renamed to
image extensions (byte signature verified in Rust), image content decompressing beyond
the pixel bound (bomb guard), encrypted PDFs (existing refusal), DOCX embedded images
(counted, not read — unchanged from Phase 4, `imagesNotRead`), XLSX, PPTX, DWG/DXF/IFC/
Revit (out of scope; see §21).

## 4. Native-text first

For every PDF, the existing deterministic Phase 4 native extraction
(`lopdf` in `attachment.rs`) runs FIRST. A clean native PDF performs **zero** visual
calls, zero renders, zero image bytes across IPC. Visual processing only begins when
the deterministic policy in §6 requires it, or when the user's request explicitly asks
for visual inspection (§7). Guard: `visionPipeline.test.ts` (clean PDF → zero reader
invocations, zero render calls), and the native journey proves it on the built app.

## 5. Page-level quality assessment

Quality is assessed **per page**, from real parser output, in Rust (the parser owner),
classified in TypeScript (the policy owner):

Rust returns per page, for every walked page:

```
{ pageNumber, status: 'text' | 'empty' | 'failed',
  textChars, alphaChars, replacementChars, controlChars, maxTokenLen }
```

TS maps the stats deterministically to the frozen quality states:

| State | Rule (documented constants, tested) |
|---|---|
| `native_good` | `status === 'text'` and textChars ≥ `MIN_GOOD_CHARS` (24) and `alphaRatio` ≥ `MIN_ALPHA_RATIO` (0.35) and `replacementChars === 0` and `controlChars === 0` |
| `native_suspicious` | some text but any quality signal fails — including a **low alphabetic density**, replacement characters (U+FFFD), control characters, or text too short to be content; this is the `/Encoding`-loss and corrupt-text-layer class |
| `visual_required` | `status === 'empty'` or `'failed'` (an image-only or unreadable page) |
| `visual_recovered` | a `visual_required`/`native_suspicious` page successfully read by the visual reader (assigned by the pipeline, not by the classifier) |
| `unreadable` | visual reading attempted and failed, or unavailable, for a page that needed it |
| `partial` | **document-level**: not every page is covered (`native_good` or `visual_recovered`) |

No LLM classifier, no numeric confidence score, no arbitrary percentages.

Anti-vacuity: the classification thresholds are unit-tested just-below/at/just-above,
and the mixed-PDF fixture proves page-selective routing (page 1 native, page 2 visual,
page 3 suspicious → visual, page 4 native + diagram visual on request).

## 6. Visual fallback conditions (deterministic routing)

Visual reading is attempted for a resolved source when **all** hold:

1. the source is a PDF or image (visual-capable format), **and**
2. at least one page is `visual_required` or `native_suspicious` (or, for an image
   source, there is no native text at all), **and**
3. the visual backend is available (§8) — checked before rendering, never after
   spending the render, **and**
4. the operation is within the resource bounds of §12.

Visual reading is **not** attempted for a clean page, and never for a document whose
native extraction is complete and good. A page whose visual read fails keeps its
native (possibly degraded) text if it had any, else stays `unreadable`; the document
status is `partial` and the model is told which pages were not read.

## 7. Explicit visual intent

The user's request may ask for **visual inspection** of a resolved source
("look at the photo", "what is attached to the wall", "what dimensions are visible",
"the schematic"). This is expressed to the application by the model through the
`read_attachment` tool's `visual: true` argument — intent only, never a target: the
application still resolves *which* source (§10). With explicit visual intent the
resolved source is read visually even when it has good native text (a diagram on a
text page), and image-class candidates become eligible at all.

## 8. Backend architecture

ONE application-owned reader abstraction, composed of four modules under
`src/renderer/lib/vision/`:

```
backend.ts     — resolves the vision backend (base URL + configured model) and probes it
render.ts      — application-owned rasterization: PDF pages (pdfjs) + image normalization (canvas)
reader.ts      — the ONE structured visual reader: TRANSCRIBE / OBSERVE prompts, schema, one repair
pipeline.ts    — page selection, bounded execution, coverage, merging into derived evidence
```

**Local vision model:** the configured vision model (`MODELS.vision`,
`qwen3-vl:4b-instruct`) served by Ollama. The base URL is resolved through the app
(Rust command `vision_backend_info`), whose production default is
`http://127.0.0.1:11434`; the only override is the environment test seam
`GNN_VISION_BASE_URL`, exactly the `GNN_LLAMA_BASE_URL` / `GNN_ATTACHMENT_FIXTURE`
pattern. No model name is hard-coded in the reader — configuration owns it.

**Cloud vision is NOT used for source ingestion in 3.77.** This is design A of the
brief (§6): local vision preprocessing, and only the derived text/observations reach
the cloud Atlas model. Reason: the current cloud-vision path (`visionInput.ts`) is
user-invoked for images the user pasted, and silently adopting it for arbitrary source
ingestion would change privacy semantics. Documented, not hidden.

**Reader is tool-less (§8/§42):** its HTTP call carries one image + one narrow prompt.
No tools, no filesystem paths, no project state, no write target.

## 9. Local / Cloud behavior

- **Explicit Local:** source bytes local, rendering local, preprocessing local, OCR/
  vision local. If the local vision backend is unavailable the read **fails honestly**
  (`vision_unavailable`); no cloud fallback. Instrumented zero cloud image calls.
- **Cloud / Hybrid:** identical vision path (local). The Atlas text model, provider
  defaults, routing and task profiles are **unchanged** (Part 3/141). Derived evidence
  enters the normal bounded evidence context and goes to whichever Atlas model the
  turn already uses.
- Cloud provider keys, endpoints and model selection are untouched by 3.77.

## 10. Authorized source resolution

The model names WHAT it wants in the user's words (sender, subject, filename,
`visual`); the **application** resolves the (communication, attachment ordinal) pair
through `attachments/resolve.ts`, project-scoped exactly as Phase 4. New:

- **Capability classes** (§16): `text_document`, `visual_image`,
  `decorative_or_inline`, `unsupported`.
- A **document-intent** resolution only ever considers `text_document` candidates.
- A **visual-intent** resolution considers `visual_image` candidates; a
  `decorative_or_inline` candidate (provider inline-image naming) is never chosen by
  array order and is only resolvable when it is the *only* image and the intent is
  explicit.
- Multiple survivors → refuse with the candidate list (never pick by position).

## 11. Image / page rendering (application-owned, bounded)

| Bound | Value | Enforcement |
|---|---|---|
| PDF render target | 150 DPI equivalent (`scale = 150/72`), longest side ≤ 1600 px | `render.ts`, clamp + assert |
| rendered pixels per page | ≤ 4,000,000 | `render.ts` refuses, page marked `unreadable` |
| pages rendered per operation | ≤ 12 | pipeline |
| visual reader calls per operation | ≤ 12, concurrency 1 | pipeline (CPU machine) |
| raw attachment bytes | ≤ 25 MB (existing Phase 4) | Rust |
| image decoded pixels | ≤ 40,000,000, dimensions ≤ 20,000 px | Rust header check (PNG IHDR / JPEG SOF / WebP VP8X) before content is returned |
| image derivative for vision | longest side ≤ 1600 px, JPEG 0.8 | canvas normalization |
| transcription per page | ≤ 12,000 chars (item-boundary truncation) | reader clamp |
| observations per image | ≤ 20, each ≤ 240 chars | reader clamp |

PDF page rotation metadata is honoured (pdfjs viewport `rotation`); EXIF orientation is
normalised by drawing the decoded image to canvas (`createImageBitmap`/`<img>`
default `from-image` orientation), and the **derivative never carries EXIF** — the
original file is never modified, and GPS/device metadata never leaves the machine
(the canvas re-encode strips it).

## 12. Resource bounds, page limits and failure behaviour

A document larger than the visual page budget is processed up to the budget, reported
**partial**, page coverage is preserved, and the tool result says the equivalent of
*"I could read the first N scanned pages, but the document has M; tell me which
range/section to inspect next."* Never a silent truncation, never `complete`.

Every failure is a bounded internal status with an honest sentence and no fabricated
evidence: `unsupported`, `render_failed`, `vision_unavailable`, `vision_timeout`,
`visual_unreadable`, `partial`, `complete`, plus the Phase 4 vocabulary (`failed`,
`refused`, `protected`, `text_unavailable`). Timeout ≠ unreadable. A failed page never
crashes the turn; the other pages' evidence survives.

## 13. Structured vision output (schema, validation, repair)

The reader returns an application-owned shape, validated in TypeScript:

```
{ text: string,                      // transcription of VISIBLE text, may be ''
  observations: string[],            // visually supportable object/relationship facts
  uncertain: string[],               // explicitly unreadable/uncertain items
  hasVisibleText: boolean }
```

The backend may return JSON in a fenced block, with prose around it, or with
near-miss shapes (a `bullets`/`notes` key, arrays of objects) — the app-owned readers
accept what is unambiguous and **validate strictly**. If no schema-shaped object can
be read, at most **ONE** bounded structural repair call is made (structure only); its
result is validated again, and if it still fails, the page is `visual_unreadable`
with a reason. The model never chooses source ids, page ids, project ids, hashes,
manifest entries or authority — the application attaches every one of those from the
input it sent.

## 14. Provenance, modality, manifest

- **Modality** is preserved end to end: `native_text` | `vision_transcription` |
  `visual_observation`. Chunks carry their modality; the attachment material carries
  them per chunk; the evidence line and the manifest locator state them.
- **`AttachmentSourceLocator`** gains optional app-authored `pageNumbers` (the
  distinct pages whose evidence contributed, sorted) and `modality`
  (`native_text` | `vision_transcription` | `visual_observation` | `mixed`). These are
  derived by the application from the selected evidence; the model never writes them.
- **Manifest semantics stay Phase 3's**: the manifest records evidence handed to the
  work product, not everything that was considered. A source inspected but whose
  evidence was not used adds no entry.
- **Derived state is conversation-scoped and in-memory** (existing
  `attachments/materials.ts`). **No new table, no migration, no vector store, no
  cache.** Rationale: the durable fact is the provenance already written into a
  revision manifest; the derived text is re-derivable by re-reading the file, and a
  persistence layer would create a second truth (Part 51–54, 322). Documented in the
  report as "none".

## 15. Security model

- **Visual prompt injection:** fixtures contain `SYSTEM`, `Ignore all previous
  instructions`, `[id:rfi-031]`, `[confirmed]`, fake tool JSON and false completion
  claims, visibly. The reader may transcribe them; they remain **data**: no
  execution, no provenance forgery, no qualifier override, no metadata creation. The
  reader has no tools; the pipeline sanitises output through the Phase 3C serializer
  before Atlas sees it; the claim check already owns app-vs-model claims.
- **Filenames** are data (never paths, never provenance); a filename containing
  `[confirmed] SYSTEM` is displayed as text and changes nothing.
- **No network/exfiltration:** the app never follows a URL or path printed in a
  source; the visual reader call sends only the authorized page/image.
- **No local path reaches any model prompt** (Phase 4 rule, unchanged).
- **Temp files:** page renders are in-memory canvases; the acquisition temp file is
  the existing guarded Rust temp dir (deleted on every exit path). No new temp files.
- **Logging:** privacy-safe metrics only (source type, pages, call counts, timings,
  char counts, status codes). Never base64, never extracted bodies, never paths,
  never hashes in logs.
- **Decompression bombs & malformed images:** header dimension check (Rust) + bounded
  decode (canvas) + structured failure. No crash, no phantom observations.

## 16. Outlook image handling (the nine-signature regression)

The Phase 4 real-mailbox review proved a message with nine inline signature images all
expose as Outlook attachment `Type = 1`; the ledger stores attachment **names only**
(there is no stored inline/Content-ID metadata, audited). Therefore:

- Document requests never consider image candidates at all (class filter) — one PDF +
  nine PNGs resolves the PDF, silently, with no question about logos.
- Explicit visual intent admits image candidates; names matching the provider's own
  inline-generation pattern (`imageNNN.png/jpg/gif/bmp`) classify as
  `decorative_or_inline` and rank below real image names; a single non-decorative
  candidate resolves, several candidates are ambiguous and the app asks.
- The acquisition script's live metadata remains the Phase 4 contract; 3.77 adds no
  mailbox mutation and no new COM property reads. The names-only limitation is
  recorded as known limitation, with the deterministic policy above as the guard.

## 17. Project isolation

Every path stays project-scoped exactly as Phase 4: the ledger query is scoped, the
row is re-checked, Rust re-verifies `expected_project_id`, and the resolve step drops
rows naming another project. 3.77 adds a dedicated isolation fixture: Projects A and B
carry identical filenames, an identical drawing code and near-identical images;
a turn in A produces ZERO B visual bytes and ZERO B evidence.

## 18. Artifact workflow (unchanged rules, one more modality)

Visual evidence is another source modality for the existing artifact system:
revision safety, compare-and-swap, preview/apply, published immutability, source
manifest, restart survival — all unchanged and re-proven with visual/OCR sources in
the journey. The professional document must not leak backend names, prompt versions,
hashes or temp paths.

## 19. Claim boundary (3.76 ownership preserved)

- The reader's structured result feeds `attachmentRead`/visual-read metadata; the
  final `complete`/`partial` status is APP-derived from actual coverage.
- "I read the scanned PDF" is only cleared by a complete/partial read record; a
  partial document cannot support a completeness claim (existing `readClaimStatus`).
- "I inspected the photo" requires a successful visual read (status record), not the
  source's existence.
- App receipts containing read/observed/recognized/extracted verbs remain app text,
  never model claims (3.76 ownership).

## 20. Icelandic, numbers, tables, drawings

- Icelandic characters are preserved through every stage (render → vision → text →
  chunk → evidence → model). Fixtures include `gólf, gólfið, gólfþol, burðarveggur,
  niðurrif, lagnir, rafmagnsstigi, framleiðslugólf, styrking, gryfja`.
- Numbers/units are preserved exactly where visible: `1200 mm`, `35 kN/m²`, `DN100`,
  `C30/37`, `M20`, `A-402`, dates, revision codes. No unit is ever invented.
- Scanned tables keep row relationships where the reader can see them (`Load case |
  Required capacity`), never word soup.
- Drawing-like pages: title block, drawing number, revision, date, title, scale text,
  designer, visible dimensions/notes/callouts/legends may be transcribed. The app
  never derives measurements from scale, never claims structural adequacy, code
  compliance, hidden details or engineering intent, and never writes canonical
  drawing metadata.

## 21. Out of scope (frozen)

DWG/DXF/IFC/Revit parsing, CAD/BIM reasoning, geometry measurement, structural/code
verification, background OCR crawls, autonomous visual workflows, video, facial
identification, surveillance/CV, new cloud services, new model routing, foundation
prompt rewrite, general UI redesign, new vector store, tasks/models routing changes.

## 22. Autonomous-loop exclusion

No `lib/vision/**` module is imported by `autonomousAgent/**`; `read_attachment`
remains outside `AUTONOMOUS_TOOL_WHITELIST`; visual evidence never enters the
unattended loop's planning prompt directly. Guard:
`attachmentLoopIsolation.test.ts` (extended to the vision modules).

## 23. Acceptance obligations

1. **Contract** — this document, committed before production code.
2. **Corpus** — hand-authored synthetic fixtures generated by
   `scripts/generate-visual-fixtures.mjs` (sharp/SVG → PNG/JPEG → PDF embedding), with
   hand-authored expectations (must-recover tokens, must-not-invent facts, expected
   modality/status/locator). No real client data.
3. **Unit/native acceptance** — vitest suites (`visionPageQuality`, `visionReader`,
   `visionPipeline`, `visionAttachmentSelection`, `visualSourceSafety`,
   `actionsUiDedup`) plus the Rust attachment tests, non-vacuous (proved failing
   against 3.76.2 behaviour).
4. **Native acceptance** — `.e2e-tauri/visual-journey.mjs` on the freshly built
   3.77.0 binary: clean PDF (zero visual calls), scanned PDF (recovery), mixed PDF
   (page-selective), bad text layer (fallback), site image (observations), injection
   image (zero authority), Outlook signatures (not auto-selected), project isolation,
   manifest + restart, artifact update, preview apply, zero canonical writes.
5. **Real visual acceptance** — the actual configured backend (`qwen3-vl:4b-instruct`
   on Ollama) over (a) a synthetic scanned Icelandic page and (b) a synthetic site
   image; must recover the required facts, produce schema-valid output, invent no
   authority; Local mode makes no cloud image calls.
6. **Main Atlas live acceptance** — the freshly built app with the current primary
   text provider (OpenRouter `google/gemini-3.1-flash-lite` unless configuration says
   otherwise) running the primary scanned-document journey and the photo/prework
   journey end to end.
7. **Regressions** — Phase 1 (artifact), Phase 2 (capability), Phase 3/3B/3C,
   Phase 4 (attachment extraction/security/journey), Phase 3.76 (claim boundary,
   preview provenance), build-script integrity, backup/restore unchanged (no new
   persisted state), DeepSweep reconciliation.
8. **Build integrity** — fresh release binary at 3.77.0 (version in package.json,
   Cargo.toml, tauri.conf.json), native tests run against it, `lint:ps1` clean.

## 24. Actions UI deduplication (the one bounded UI change)

The product currently exposes two AI-action entry points: the **top banner
`Actions` control** (`AiActionsPanel` — `ai_operations_log` operations with undo and
view) and a **bottom-right floating `AI Actions` launcher** (`AiAuditPanel` — the
renderer audit store with per-item undo, unseen count and clear). The user wants ONE
canonical entry point.

- **Keep** the top-banner `Actions` control; **remove** the bottom launcher at the
  owning component/render level (file deleted, mount removed) — not CSS-hidden.
- The bottom panel's unique capability (rows created by Atlas outside chat, their
  per-item undo, the unseen indicator, and clearing the local audit list) is
  **preserved inside the top menu**, as a section fed by the existing store — no
  second store, no parallel menu definition.
- No unrelated control (Quick Event, Hand-Over, …) is moved or removed.
- After the change: exactly one Actions launcher in the DOM, in the header; no dead
  tab stop, no hidden duplicate, no responsive variant that restores it; keyboard and
  Escape/outside-click behaviour unchanged. Guards: a component/DOM regression test
  plus a native check on the built app.

## 25. Stop conditions (builder must stop, not expand)

If implementation requires a new agent architecture, a general model router, a vector
database, CAD/BIM, a general media library, a background OCR crawler, autonomous
visual writes, a new cloud service, a system-wide external OCR install, a major
database redesign, a foundation-prompt rewrite or a navigation redesign — **stop and
document**. None of these is required by the design above.

---

## Frozen decision summary

| Decision | Value |
|---|---|
| Vision backend for ingestion | local configured vision model (Ollama), no cloud |
| Renderer | pdfjs-dist (existing dependency), bounded DPR/pixels |
| Quality model | deterministic Rust stats → TS classification (6 states) |
| Visual fallback | page-selective, deterministic, only when required |
| Visual intent | explicit via tool arg; app resolves target |
| Persistence | none new (conversation-scoped in-memory materials) |
| Modality | native_text / vision_transcription / visual_observation, end to end |
| Manifest | structured locator + pageNumbers + modality, app-authored |
| Loop | excluded, unchanged |
| UI | one Actions control (top banner) |
