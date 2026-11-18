# Gunnars Notebook 3.79.45-rc.1 — release candidate manifest

**Status: built and archived. NOT installed.** The owner must authorise the next installation
separately. Installed production remains `3.79.44-rc.1`; its data, settings and verified backups were
not modified by this build.

## Source identity

| Field | Value |
|---|---|
| Branch | `feat/atlas-b2-project-intelligence` |
| HEAD | `695c762948db0cf48e7010b2624cfbe35c929eee` |
| Tree | `c0eb6c13a81c2095d9619d8ed35f85fd2e3749d1` |
| Version | `3.79.45-rc.1` (all five owners, `npm run version:check`) |
| Build inputs clean | **yes** (`scripts/check-ps1.ps1` reverted, generated `__pycache__` removed) |
| Worktree | dirty outside build inputs (pre-existing evidence/archive files); see `PROVENANCE.json` |

## Artifacts

| Artifact | Bytes | SHA-256 |
|---|---|---|
| `Gunnars Notebook_3.79.45-rc.1_x64-setup.exe` | 44,444,579 | `C6485DC8471A3A004AC54F411311119267BCABC21CCBF421DFB11AF0BA15F8C8` |
| `gunnars-notebook-3.79.45-rc.1.exe` | 29,091,518 | `575D5CAF8FBBD04742E5E9249BEBDA52534C8DFACDE6DC3B434E90FBC1D42EEA` |
| `resources/file-tools/file-tools.exe` (packaged worker) | 8,681,548 | `E660733378ED163D51B41515DB69513C62CFA451DA5A785B8763471402D0E9D4` |

FileVersion/ProductVersion: `3.79.45-rc.1`; icon matches the approved `icon.ico`
(`PROVENANCE.json`). The NSIS installer is unsigned. **Installer execution, installation and
first launch were NOT RUN** — no disposable Windows environment is available. The bundled payload was
not extracted (no 7-Zip); the standalone executable and packaged worker above were exercised
directly.

## What changed

Three post-install file-workflow defects:

1. **Image annotation** — geometry aliases/op-level annotations are read; `width`/`height` no longer
   double as stroke width; every annotation is pixel/region/colour verified; a no-op or a text
   label substituted for an explicitly requested frame is refused. The app completes an explicitly
   specified frame the model omits.
2. **Artifact overwrite** — `knowledgebase_write_library_file` reserves a unique name with
   `create_new(true)` and never overwrites; display name and storage identity are separate;
   read-back verifies the document association; a deterministic operation key reuses an identical
   replay without a duplicate row or revision.
3. **Compound Word + PDF + Excel** — a quoted `.docx` source authorises `export_docx_pdf` for the
   requested PDF copy; the bounded tool loop enters on an outstanding file even after a prose-only
   first leg, names every outstanding output, and appends an honest incomplete notice when a step
   fails.

Canonical detail: `docs/ONE_ATLAS_FILE_TOOLS.md`.
Evidence: `docs/acceptance-evidence/2026-11-11-file-workflow-corrections/`.

## Verification

- `tsc` 0; full renderer **9,761 passed / 25 skipped / 0 failed**; Rust **848 passed / 0 failed /
  13 ignored**; ESLint changed files 0 errors.
- Packaged-worker native smoke **36/36** on the final binary; native artifact-version integrity **17/17** across a
  restart; native + live DeepSeek file tools **39/39** on an isolated synthetic root. A later rerun on the final binary hit a real 300 s `create_docx` worker timeout and scored 38/39; the app preserved the completed Excel/PDF outputs and named the failed Word step, preserved as partial-failure evidence.
- Production database hash before/after: `31934381409a1ccc78db2bc3e2fec41b6afaa4d07474db8d36ea23390a3a6e69`
  (unchanged). Schema 45; 82 `sqlite_master` tables = 81 user + `sqlite_sequence`.

## Installation

Do **not** install from this archive automatically. The owner must authorise the next installation.
The previous verified backup remains valid; no backup was modified.

## Rollback

Installed production `3.79.44-rc.1` is unchanged. If a future installation is authorised and fails,
restore the verified pre-upgrade backup recorded with the 2026-11-11 production-upgrade evidence and
reinstall the previous installer from its own archive.



