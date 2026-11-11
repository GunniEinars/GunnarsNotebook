# Gunnars Notebook 3.79.46-rc.1 — release candidate manifest

**Status: built and archived. NOT installed.** The owner must authorise installation separately.
Installed production remains `3.79.44-rc.1`; its data, settings and verified backups were not
modified by this build.

## Source identity

| Field | Value |
|---|---|
| Branch | `feat/atlas-b2-project-intelligence` |
| HEAD | `a8c9a3457fd76e4382999ce959565b3b10ecb5e2` |
| Tree | `0fe9eae4cffbd71505848e3e62f9c6e0d5d7fbd9` |
| Version | `3.79.46-rc.1` (all five owners) |
| Build inputs clean | **yes** (`PROVENANCE.json` → `buildInputsClean: true`) |
| Worktree | dirty only outside build inputs (pre-existing untracked evidence/archive files) |

## Artifacts

| Artifact | Bytes | SHA-256 |
|---|---|---|
| `Gunnars Notebook_3.79.46-rc.1_x64-setup.exe` | 44,449,592 | `D0F1A9F72236BA83A0AE645F4BF105C8180F7B3E3B50309DD87F7488ECA5B278` |
| `gunnars-notebook-3.79.46-rc.1.exe` | 29,100,246 | `5D52DC28EA3E50ECDB278CB38C0B5A69BA4E08BEDE335FD6AD415AC1EABC086C` |
| `resources/file-tools/file-tools.exe` (packaged worker) | 8,686,344 | `3210401222D59FB108324BC3DD885428C6D3BF53A59A60B96E92120F58A037AE` |

FileVersion/ProductVersion `3.79.46-rc.1`; icon matches the approved `icon.ico`. The NSIS installer
is unsigned. **Installer execution, installation and first launch were NOT RUN** — no disposable
Windows environment is available.

## What changed

A focused file-workflow reliability increment on top of the accepted 3.79.45 corrections:

1. **Bounded Office renders.** Word rendering (`docx.create`, `docx.edit`, `docx.to_pdf`) and Excel
   recalculation (`xlsx.create`, `xlsx.edit`) run in an isolated child with a hard 90 s bound. A
   generated DOCX/XLSX survives a hung Office engine and is reported as structurally verified, never
   visually verified. `docx.to_pdf` fails bounded with `render_unavailable`. Stage timings and the
   rendering/recalculation state are recorded.
2. **PDF provenance.** A dependent `export_docx_pdf` is bound to the Word document the same turn
   produced, by document id and source SHA-256. If that DOCX was not produced, the PDF is BLOCKED;
   an older same-name document is never substituted. Provenance is persisted on the filed PDF.
3. **Truthfulness.** A status-worded file request is no longer hijacked by the deterministic
   project-overview route; the overview no longer overwrites a file turn's answer with read-only
   text after files were created; natural continuations ("Búðu núna/aftur til …") are recognised;
   a refused dependent export carries its real cause into the manifest.

Canonical detail: `docs/ONE_ATLAS_FILE_TOOLS.md`.

## Verification (clean build)

- Packaged worker self-test: all formats pass, plus controlled hung Word and hung Excel cases.
- Deterministic native harness: **25/25** (stall, failed-DOCX/no-substitution, continuation, replay).
- Genuine DeepSeek Direct file matrix: **46/46** (first-turn Word+PDF+Excel; source id + hash;
  restart persistence; production untouched).
- Native smoke: passed.
- Full renderer: **9,773 passed / 25 skipped / 0 failed**; `tsc` 0; ESLint 0 errors; `lint:ps1` 19.

Evidence: `docs/acceptance-evidence/2026-11-11-file-workflow-reliability/REPORT.md`.

## Installation

Do not install from this archive automatically. The owner must authorise the next installation.
The previous verified backup remains valid; no backup was modified.

## Rollback

Installed production `3.79.44-rc.1` is unchanged. If a future installation is authorised and fails,
restore the verified pre-upgrade backup and reinstall the previous installer from its own archive.
