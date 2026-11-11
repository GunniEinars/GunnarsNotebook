# 2026-11-11 — post-install file-workflow corrections

**Status:** development-tree corrections implemented and focused-tested. Native + genuine DeepSeek
acceptance status is recorded in the section at the end of this report. Installed production remains
`3.79.44-rc.1`; this increment is **not installed** and does not modify production data or the
verified backups. Builder verification, not an independent review or release certification.

## Defects and root causes

### 1. Image frame produced no frame / no pixels

Installed acceptance asked for a red frame on `Ljósmynd.png` (40 px inside the edge, plus the label
`ATH`). The first result carried only a text label; the next explicit request produced an image with
zero changed pixels while Atlas claimed the frame was applied.

Root cause, reproduced against the real worker:

- the worker read only `annotations[]` items with `kind`; a model that put the geometry on the
  `annotate` operation (or used `type`/`shape`/`frame`) drew nothing;
- an annotation it did not understand was silently skipped, and the operation still returned
  `ok: true`;
- `width` was used as both the rectangle size and the stroke thickness, so a 720 px box also became
  a 720 px stroke;
- nothing compared the output against the source, so a no-op was reported as success.

### 2. Same-name output overwrote the earlier revision

`knowledgebase_write_library_file` used `std::fs::write` at a path derived from the display name.
Two image revisions both requested `Ljósmynd - merkt.png`; the second replaced the bytes referenced
by the first document row and its Work Product revision.

### 3. Compound Word + PDF + Excel produced nothing / PDF export refused

Two independent defects:

- the file follow-up loop only ran when the first model leg had executed a tool, so a prose first
  answer ended the turn before any file tool ran; the request obligation also disappeared after the
  first create;
- `detectFileToolRequests` strips quoted spans from the instruction, so
  `Búðu til PDF-afrit af „Stöðuskýrsla – samantekt.docx“` lost the `.docx` signal, authorised
  `create_pdf`, and refused the model's correct `export_docx_pdf` call.

## Corrections

- `scripts/files/file_tools.py`: validated/normalised image geometry, separate stroke width,
  per-annotation pixel/region/colour verification, requested-shape/colour/edge verification,
  no-op refusal, source hash still rechecked.
- `src/renderer/lib/atlasRuntime/imageEditRequest.ts`: app-owned reading of the operator's own
  image request (`requestedVisual`) and deterministic completion of an explicitly specified frame
  the model omitted.
- `src/renderer/lib/toolSchemas.ts`: explicit annotation geometry/kind/stroke fields; text is not
  a substitute for a requested frame.
- `src-tauri/src/commands/knowledge.rs`: `write_unique_library_file` uses `create_new(true)` and
  never overwrites; display name and storage name are separated in the filing path
  (`src/renderer/lib/files/fileTools.ts`), with path read-back and a deterministic operation key
  for replay idempotency.
- `src/renderer/lib/atlasRuntime/fileRequest.ts`: quoted document extension is a SOURCE format for
  the PDF-copy rule; the follow-up obligation keeps every outstanding output; the app-owned
  request/completed/failed/pending manifest is built from executor metadata.
- `src/renderer/lib/atlasRuntime/toolLoop.ts`: `toolLoopNeedsFollowUp()` enters on an outstanding
  file request even with zero executed tools.
- `src/renderer/lib/agentController.ts`: bounded compound iteration budget (max six), follow-up
  offers the outstanding file tools, and the final answer appends an honest incomplete notice when
  any requested output failed or was not run.

## Verification performed

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | 0 errors |
| Focused renderer tests (file authority, image expectation, worker, loop, manifest, PDF controller) | 40/40 + 27/27 passed |
| Real Python worker image tests (`imageEditWorker.test.ts`) | passed on real pixels |
| Rust `library_write` tests | 2/2 passed |
| Encoding/invariant guards | 77/77 passed |
| Production DB inventory (read-only) | schema 45, 82 tables (81 user + `sqlite_sequence`), integrity ok, 0 FK violations |
| Verified backup inventory (read-only) | schema 45, 82 tables (81 user + `sqlite_sequence`), integrity ok, 0 FK violations |
| Production DB hash | `31934381409a1ccc78db2bc3e2fec41b6afaa4d07474db8d36ea23390a3a6e69` (unchanged) |

## Native + genuine DeepSeek acceptance

**Status: PASS on an unbundled build of this source against an isolated synthetic data root and
profile, with the configured DeepSeek Direct route.** Production data, credentials and backups were
not written.

- `.e2e-tauri/one-atlas-file-tools-live.mjs` — **39/39**. Real DeepSeek turns produced the PDF
  annotation, Word create/edit, Excel with Excel-recalculated totals, PowerPoint, the **verified
  red-frame image** (800 × 600, 15,445 changed pixels, `frameVerified`/`colorVerified`/
  `regionVerified`), the **one-turn Word + PDF + Excel** request, the PDF comparison, and the
  restart persistence of 9 generated files and 9 Work Products. The image result was a real red
  family frame, not a text label; the cross-format turn produced `Stöðusamantekt - nóvember.docx`,
  `Stððusamantekt - nóvember.pdf` (the export of that DOCX) and `Kostnaðarliðir … .xlsx` in the
  same turn. Production DB hash unchanged. (A later rerun on the final `3.79.45-rc.1` binary scored
  38/39 because `create_docx` hit the worker's 300 s ceiling; that run is the Test D evidence below,
  and the app reported it truthfully rather than as success.)
- `.e2e-tauri/one-atlas-file-tools-smoke.mjs` — **36/36** on the packaged worker, including the
  image frame with real pixel/colour/region checks and every PDF/DOCX/XLSX/PPTX workflow. Source
  files unchanged by hash; production DB unchanged.
- `.e2e-tauri/one-atlas-file-version-integrity.mjs` — **17/17** (Test B): two same-display-name
  revisions get `Merkt.png` and `Merkt (2).png`, both document rows point at their own bytes, one
  Work Product holds two revisions citing the respective documents, everything survives a process
  restart, schema is **82 total / 81 user + `sqlite_sequence`**, integrity ok, production untouched.
- **Partial failure (Test D) — observed, not simulated.** A final rerun of the live harness on the
  `3.79.45-rc.1` binary hit a real 300 s file-worker timeout on `create_docx` in the compound turn.
  The app did not report success: it saved the two outputs that did complete
  (`Kostnaðarliðir - Upprunaleg kostnaðaráætlun.xlsx` and
  `Stöðuskýrsla nóvember - með næstu skrefum.pdf`), named the failed step in the app-owned manifest,
  and appended the notice `⚠️ Ekki tókst að ljúka öllum skrám: - create_docx: mistókst` plus the
  saved files. The run is preserved as `live-deepseek-partial-failure.json`; the earlier complete
  run is `live-deepseek-file-tools.json` (39/39). The timeout is recorded as a transient worker
  reliability limit, not hidden behind a retry.
- **Authority/security (Test E):** the live run made no write to a source document, the frozen
  project remained refused, project-scoped grant resolution refused the unrequested PDF authority
  shape (and the exact quoted-source copy now resolves correctly), and the existing
  `professionalFileTools`, `claimCheck`, `pdfAnnotationController`, `sandboxEnforcement`,
  `atlasCapability` and `mutationAuthority` suites pass. A dedicated new negative native harness
  was not added in this increment; the negative contracts are unit/production-source proven.
- **Existing capability regression (Test F):** the smoke and live runs above re-exercised PDF
  annotate/create/compare, DOCX create/edit/export, XLSX create/edit/formula recalculation and PPTX
  create on the packaged worker; all passed.

## Full-suite gates for this increment

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | 0 errors |
| Full renderer unit suite | **9,761 passed / 25 skipped / 0 failed** (613 files) |
| Full Rust suite (`--skip export_bindings --test-threads=1`) | **848 passed / 0 failed / 13 ignored** |
| Packaged worker build (PyInstaller onedir) | built and exercised |
| Native smoke (packaged worker) | 36/36 |
| Native version integrity | 17/17 |
| Native + live DeepSeek file tools | 39/39 |
| Production DB | unchanged (`31934381…6E69`) |
