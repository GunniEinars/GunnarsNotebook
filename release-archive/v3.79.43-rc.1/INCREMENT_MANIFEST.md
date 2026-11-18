# ONE ATLAS — 3.79.43-rc.1 PDF file-tool increment

Status: **separate development increment; NOT the Unified Experience release candidate, NOT
installed, NOT committed, NOT independently reviewed.** The release candidate for owner UAT remains
`3.79.42-rc.1` and does not contain this work. The installed application remains `3.79.41-rc.1`.

## Identity

| Field | Value |
|---|---|
| Version (all five owners) | `3.79.43-rc.1` |
| Source branch | `feat/atlas-b2-project-intelligence` |
| Source HEAD | `2964312af806d76ff3ca97e7736e6db043507192` |
| Source tree | `9b7e02db306b1aed604e3855fbcd8c2e616c6aaf` |
| Worktree at build | **dirty** — the PDF increment is uncommitted |
| Build inputs clean | **no** (by design for this review build) |
| Target | `x86_64-pc-windows-gnu` |
| Schema | 45 (no migration) |
| Signature | **NotSigned** |

## Artifacts

| Artifact | Bytes | SHA-256 |
|---|---|---|
| Standalone executable (`gunnars-notebook-3.79.43-rc.1.exe`) | 28,902,566 | `8D0A4BC859D925207E53859440223ADAFCA0BBD8A566FDEAC641E566BE7D61C2` |
| NSIS installer (`Gunnars Notebook_3.79.43-rc.1_x64-setup.exe`) | 10,028,256 | `FE7940A015893D347540B60B88C958B101B119E58D78FBB5DD85600B886BEBF5` |
| WebView2 loader (`WebView2Loader.dll`) | 160,320 | `8427B1FC58EC707813E5C0A51EB5D69397BB333250A7B891BE4D3B123F1E0F1C` |

The standalone requires `WebView2Loader.dll` beside it. `PROVENANCE.json` records the source, dirty
state, artifact hash, embedded version and icon match. This build is for review; it is not proposed
for installation.

## What this increment contains

- Source-preserving PDF annotation (`annotate_pdf`): the existing project PDF is resolved through
  the Notebook source record, annotated on an in-memory copy by the bounded PyMuPDF worker, verified
  (page count/size, original text, annotation inside the page, rendered change), filed into the
  project library, and read back.
- **Authoritative file facts** (`atlasRuntime/verifiedFileFacts.ts`): the applied tool result's page
  size/page count replaces a contradictory model measurement in the final answer; an app-authored
  verified line and response metadata carry the facts. This fixes the live `190 × 842` vs
  `1190 × 842` contradiction.
- **Work Products linkage**: the generated PDF is also a revision of the project's existing Work
  Product series (`pdf_annotation_v1:<project>:<source>`), with both source identities and the
  verification checks in the revision; the artifact stays draft.
- **Windows runtime preflight**: `scripts/pdf/check_worker.ps1` checks Python + PyMuPDF + Pillow
  across the same candidates the Rust boundary uses; `GUNNARS_PDF_PYTHON` is the explicit override,
  `GUNNARS_PYTHON` remains supported. The refusal names the install command.
- **Local attribution correction**: the foreground-model warmup is now recorded as
  `request_type: 'warmup'`, not `chat`. The ingest worker's `local / ingest_worker` rows are
  deterministic document processing and are labelled as such.
- Quoted task titles and retrieved/pasted document text cannot authorise an annotation; a regression
  test exercises the instruction/content boundary and the chat-grant derivation.

## Evidence

- **PDF live acceptance on this binary (genuine DeepSeek Direct, natural request): 29/29.** Real
  file, real worker, source byte-identical, verified geometry/checks, Work Product series with both
  source ids and a draft revision, no contradictory page size in the answer, restart persistence,
  production database byte-identical.
  `docs/acceptance-evidence/2026-11-10-one-atlas-pdf-annotation/live-deepseek-natural.json`.
- **Cross-entry-point live acceptance on this binary: 43/43.** Dashboard, Calendar, Notebook dock
  across two linked folders, and Project Detail (including one canonical task create with operation
  log read-back), real DeepSeek Direct, restart persistence, production database byte-identical.
  `docs/acceptance-evidence/2026-11-10-one-atlas-entrypoints/live-deepseek-entrypoints.json`.
- **Unit/type gates:** `tsc` 0; focused PDF/authority/worker suites pass
  (`verifiedFileFacts`, `annotatePdf`, `pdfAnnotationController`, `pdfAnnotationRequest`,
  `fileRequest`, `claimCheck`, `localWarmupAttribution`); `lint:ps1` includes the new preflight
  script.

## Remaining gaps (why this is a separate increment, not a release)

- Python + PyMuPDF + Pillow remain an external runtime dependency; the worker script is embedded,
  the runtime is not. The smallest packaging follow-up is a frozen `annotate_source.exe` resolved
  first by the Rust boundary, not a second implementation.
- The annotation is a text callout, not a redline; no batch, layers or measurement markup.
- The Work Product revision points at the generated Notebook document; the PDF is not embedded in
  the revision and there is no formal publication of the annotated file yet.
- DOCX/XLSX/PowerPoint work is not started.
- The increment is uncommitted; an independent review is required before it becomes a release
  candidate.
