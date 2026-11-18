# Gunnars Notebook v3.79.31 — release archive

Archived: 2026-10-22
Source commit: efaa3bf4b309b20ea628bf614f1d12d6d61e7818

## Artifacts

| File | Bytes | SHA-256 |
|---|---|---|
| `Gunnars Notebook_3.79.31_x64-setup.exe` | 9,355,439 | `8727EA3D8FEA26A73FB9B67DA160CFE3792A77AAC94FD2DF7B157598F4367C7C` |
| `gunnars-notebook.exe` (standalone) | 27,424,389 | `3A809BBD8FD599A1568A4747037C76F31EF1E964149F9C435D757A234781839A` |

The installer SHA-256 matches the authorized artifact hash exactly, and both
archived copies were re-hashed after copying.

## Executable hash note

The NSIS-installed executable and the standalone release executable differ by
exactly 3 bytes: the Tauri bundle-type marker (`__TAURI_BUNDLE_TYPE_VAR_UNK` in
the standalone build, `..._NSS` in the NSIS-installed build). The standalone
archive hash above is therefore expected to differ from the installed
executable hash measured after installation.
