# Gunnars Notebook v3.79.32 — release archive

Archived: 2026-10-22 (preflight, before installation)
Source commit: `df07ea27d4476b3feaf43e5f56daa725e6598ad0`
Commit subject: `fix(atlas): give document work the document reasoning band (v3.79.32)`

## Version declarations

| File | Version |
|---|---|
| `src-tauri/Cargo.toml` | 3.79.32 |
| `src-tauri/tauri.conf.json` | 3.79.32 |
| `package.json` | 3.79.32 |

## Artifacts

| File | Bytes | SHA-256 |
|---|---:|---|
| `Gunnars Notebook_3.79.32_x64-setup.exe` | 9,357,091 | `CBE3DFCC87BD9EDF214A1C3BEE75E1F90B6063A9DF3C69A5100EF3F6F0107170` |
| `gunnars-notebook.exe` (standalone) | 27,422,231 | `CE38B0139AE5239FC062408CA5316707F8766663529430054525DCCA1283CA5A` |

The installer SHA-256 matches the authorized hash exactly:
`CBE3DFCC87BD9EDF214A1C3BEE75E1F90B6063A9DF3C69A5100EF3F6F0107170`.
Both archived copies were re-hashed after copying.

## Executable hash note

The NSIS-installed executable and the standalone release executable differ by
exactly 3 bytes: the Tauri bundle-type marker (`__TAURI_BUNDLE_TYPE_VAR_UNK` in
the standalone build, `..._NSS` in the NSIS-installed build). The standalone
archive hash above is therefore expected to differ from the installed executable
hash measured after installation.

## Preflight state

- Installed before this release: **v3.79.31** (registry `DisplayVersion` and exe
  `FileVersion`), install location `C:\Users\goe\AppData\Local\Gunnars Notebook`,
  installed exe SHA-256 `09164DE763686939D3A8D07867DC0DED97C779DBBEF1264EFF1875CAFCBF9973`.
- Schema: application migrations expect `user_version = 42`; the live production
  database is already at `user_version = 42`. v3.79.32 changes no Rust source
  except the version fields, so there is no new migration.
- Preserved: v3.79.31 DeepSeek Direct work (`efaa3bf`) and v3.79.30 Atlas Master
  Phase 0+1 (`f7d39d8`) are ancestors of `df07ea2`; their modules, approval gate
  and tool wiring remain present.
- No source change, rebuild or install was performed during preflight.
