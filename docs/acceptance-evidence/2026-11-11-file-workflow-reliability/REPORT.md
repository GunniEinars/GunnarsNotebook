# ONE ATLAS — file-workflow reliability & release closeout (2026-11-11)

**Status: builder acceptance complete on the clean-build candidate `3.79.46-rc.1`. NOT installed.**
Installed production remains `3.79.44-rc.1`; the production database and verified backups were not
modified by this increment. Installer execution / first launch remain a separate owner authorisation.

## Source identity

| Field | Value |
|---|---|
| Branch | `feat/atlas-b2-project-intelligence` |
| HEAD | `a8c9a3457fd76e4382999ce959565b3b10ecb5e2` |
| Tree | `0fe9eae4cffbd71505848e3e62f9c6e0d5d7fbd9` |
| Version | `3.79.46-rc.1` (all five owners; `npm run version:check`) |
| Build | `build.ps1` → `tauri build --target x86_64-pc-windows-gnu` (release + NSIS) |
| Previously tested source | HEAD `695c762948db0cf48e7010b2624cfbe35c929eee` (pre-fix evidence preserved) |

## Artifacts

| Artifact | Bytes | SHA-256 |
|---|---|---|
| `gunnars-notebook.exe` | 29,100,246 | `5D52DC28EA3E50ECDB278CB38C0B5A69BA4E08BEDE335FD6AD415AC1EABC086C` |
| `Gunnars Notebook_3.79.46-rc.1_x64-setup.exe` | 44,449,592 | `D0F1A9F72236BA83A0AE645F4BF105C8180F7B3E3B50309DD87F7488ECA5B278` |
| `resources/file-tools/file-tools.exe` (packaged worker) | 8,686,344 | `3210401222D59FB108324BC3DD885428C6D3BF53A59A60B96E92120F58A037AE` |

FileVersion/ProductVersion `3.79.46-rc.1`. The NSIS installer is unsigned; **installer execution,
installation and first launch were NOT RUN** (no disposable Windows environment).

## 1. Proven root cause of the DOCX timeout

`docx.create` / `docx.edit` performed the Word COM render **inline in the worker process** with no
bound. The Rust worker's only deadline was 300 s, so a hung Word automation killed the worker and
discarded a document that had already been generated and structurally verified.

Stage timings measured on the packaged worker:

| Operation | Generation | Structural verification | Word render |
|---|---|---|---|
| `docx.create` | 39–58 ms | 34–58 ms | 8.2–12.9 s (40.9 s in one loaded live turn) |
| `docx.edit` | — | — | 6.3–9.5 s |

The render is the only long stage. The same class was then found on **Excel**: an intermediate
live run's standalone `create_xlsx` hit the 300 s deadline and lost the workbook; the retry
succeeded. `excel_recalculate` had the same inline, unbounded COM pattern.

## 2. Handling Office rendering failures

Word renders (`docx.create`, `docx.edit`, `docx.to_pdf`) and Excel recalculation (`xlsx.create`,
`xlsx.edit`) now run in a **child worker** with its own COM apartment and a hard
`office_render_timeout()` (default 90 s, capped by the 300 s process ceiling). Only that child is
stopped; the app never enumerates or terminates a user's Word/Excel session.

- A generated DOCX survives a hung render: `verificationLevel: "structurally_verified"`,
  `rendering.state: "render_timeout" | "render_failed"`, warning; never labelled visually verified.
- A workbook survives a hung Excel: `verificationLevel: "structurally_verified"`,
  `checks.recalculated: false`, `recalculation.state`; formulas stay stored and open in Excel.
- `docx.to_pdf` is a deliverable: a timed-out Word render refuses bounded with `render_unavailable`.
- Stage timings: `facts.timings.generateMs/verifyMs/renderMs`, `facts.timings.recalculateMs`,
  `facts.rendering`, `facts.recalculation`.

Controlled proof (final packaged worker, no real Office session touched — the test-only stall runs
before any COM call):

| Case | Result |
|---|---|
| Word stall 5 s, render bound 1 s (`docx.create`) | `ok: true`; DOCX filed, opens; `verificationLevel=structurally_verified`; `rendering.state=render_timeout`; ~1.0 s |
| Word stall, render bound 1 s (`docx.to_pdf`) | `ok: false`, `code=render_unavailable`, ~1.0 s |
| Excel stall 5 s, bound 1 s (`xlsx.create`) | `ok: true`; XLSX filed, opens; `checks.recalculated=false`; `recalculation.state=render_timeout`; ~1.0 s |

## 3. Verified PDF-to-DOCX source relationship

`export_docx_pdf` is app-bound when the operator asked for a new Word document plus a PDF copy of
it. The executor takes the produced DOCX from **applied tool results** (never model prose),
overrides the model's source with that document id, and requires the worker's `sourceSha256` to
equal the created DOCX's SHA-256. The relationship is persisted on the filed PDF row.

Genuine DeepSeek Direct first turn (clean build):

```
PDF sources:      ["8b3d6481-..."]  (the DOCX created in the same turn)
sourceProvenance: { boundByApp: true, dependencyTool: "create_docx",
                    sourceDocumentId: "8b3d6481-..." }
PDF source hash:  4b06047c...  ==  created DOCX hash 4b06047c...
Word verification: visually_verified (Word rendering completed)
```

A deliberately failed DOCX with an older same-name Word document present (deterministic phase B):
the PDF is **BLOCKED**, the older source is byte-identical, and the Word failure is named. The
manifest gained a `blocked` state. A request that only exports an existing Word document is
unchanged and needs no dependency.

## 4. Partial-work continuation

Deterministic phases C and D on the real app + final worker:

- **C continuation** (stall-free second process): the identical Word document was **reused exactly
  once** (no duplicate), the missing PDF was created and bound by id + matching hash, and the
  already-completed Excel workbook was not re-run or duplicated.
- **D identical replay**: no duplicate document row, no duplicate Work Product revision.
- An accidental replay and a deliberate new revision are distinguished by the deterministic
  operation key; a changed request creates a new output, an identical one reuses the canonical row.

## 5. First-turn results (not concealed behind retries)

- **Pre-fix evidence (preserved):** `docs/acceptance-evidence/2026-11-11-file-workflow-corrections/`
  records the real 300 s `create_docx` timeout and the 38/39 partial run.
- **Intermediate run:** a real standalone `create_xlsx` hit the 300 s deadline; the retry succeeded.
  This is why Excel received the same isolated bound. The final clean-build run scored **46/46**
  with no first-turn failure.
- A live file request that the model answered in prose created nothing and was truthfully reported;
  the deterministic harness is the repeatable proof of the failure paths.

## 6. Verification summary (clean build)

| Gate | Result |
|---|---|
| Packaged worker self-test (all formats + Word/Excel stalls) | **PASS** |
| Deterministic native reliability harness | **25/25** |
| Genuine DeepSeek Direct file matrix | **46/46** |
| Native smoke (`npm run test:e2e:tauri`) | **PASS** |
| Full renderer unit suite | **9,773 passed / 25 skipped / 0 failed** |
| `tsc --noEmit` | 0 errors |
| ESLint (changed files) | 0 errors |
| `lint:ps1` | 19 clean |
| Production database before/after | `31934381...6E69` unchanged |
| Schema | 45 (no migration) |

## 7. Production and backups

- Installed production: **`3.79.44-rc.1`**, unchanged.
- Production database SHA-256 `31934381409A1CCC78DB2BC3E2FEC41B6AFAA4D07474DB8D36EA23390A3A6E69`,
  unchanged by every harness (all live runs use an isolated copy and neutralise outbound).
- Verified pre-3.79.44 backup remains untouched; no new backup was written.
- Nothing was installed, launched from the new candidate, or pushed.

## 8. Verdicts

- **DOCX WORKER RELIABILITY ACCEPTED**
- **CROSS-FORMAT SOURCE PROVENANCE ACCEPTED**
- **COMPOUND WORKFLOW CONTINUATION ACCEPTED**
- **CLOUD-FIRST PROFESSIONAL FILE TOOLS ACCEPTED** (tested scope; live model variance and installer
  execution explicitly bounded below)
- **CORRECTED OWNER RELEASE READY** (candidate built and accepted; installation remains a separate
  owner authorisation)

## 9. Limitations

- A hung Office render consumes up to the bounded window (default 90 s; the test override can lower
  it). It is stopped by killing the isolated child; the app does not kill Office.
- An automation instance created by a killed child may take time to exit; unrelated user sessions
  are never targeted.
- The live model remains variable. Content quality and tool choice are not certified by this
  harness; application contracts and the failure paths are.
- Installer execution, installing over production, and first launch of `3.79.46-rc.1` were not run.
