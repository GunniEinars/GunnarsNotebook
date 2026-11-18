# Release Manifest — Gunnars Notebook v3.79.27

Archived: 2026-10-20
Repository root: `C:\Users\goe\Build\GunnarsNotebook`
Source Git branch: `feat/v3.79.23-atlas-adaptive-reasoning`
Source Git commit: `1924aea29a9e31bbc0952d3db8c4d002ed1955b6`
Rust target triple: `x86_64-pc-windows-gnu` (Windows GNU, MSYS2 MinGW64)

## Current release artifacts (v3.79.27)

| Artifact | File name | Bytes | SHA-256 |
|---|---|---:|---|
| NSIS installer | `Gunnars Notebook_3.79.27_x64-setup.exe` | 9,343,781 | `8EB55296E7638D26E0B198E7CDB7699357810F24F42C4998CF5557DA9B7CD823` |
| Standalone executable | `gunnars-notebook.exe` | 27,409,952 | `284423DE970331CA1D5351FC3257CA3547E15959D803B7D6B53BCBB035545C28` |

Both hashes were verified against the originals in
`src-tauri\target\x86_64-pc-windows-gnu\release\` before the build tree was removed, and the
archived copies were re-hashed after copying. They match byte-for-byte.

## Retained prior installers (`prior-installers/`)

These earlier NSIS installers were present in the same `bundle\nsis` output directory and are
**not regenerable from the current source tree**. They were preserved rather than deleted.

| Version | Bytes | SHA-256 |
|---|---:|---|
| 3.79.20 | 9,250,270 | `8DC2DA8BA3D3B8140859323467743F9F036B047768793448BA561D2AEF1E688A` |
| 3.79.21 | 9,294,166 | `011FD1716853D06539B5C9D0B1CF854D220D69ED110EB271181A55567945623E` |
| 3.79.22 | 9,292,789 | `2F8A26DD93CE6809CAFBB0AAFDB1D7171C00E20C5E566BA55491FF7CC34FB84C` |
| 3.79.23 | 9,325,410 | `459D051DF1ED99AD0709D86BCF4011FFC4E9E1F25F0CA83EBB42506C60B41427` |
| 3.79.24 | 9,336,798 | `68F187D5AF3DD8948DE2B7F983A61234DB83C6E7BDF2C0FC9E2D909EC57A7C59` |
| 3.79.25 | 9,337,888 | `743C4A6E2A074886DA26310421B6BB3CF2963AFC643B92BBB81C37C829CC637F` |
| 3.79.26 | 9,339,687 | `D34CF74A9473F935F44DACE932278124BE58BB4F4DEA4FB73F85BEE84A6F4421` |

## Notes

- The NSIS-**installed** executable at
  `C:\Users\goe\AppData\Local\Gunnars Notebook\gunnars-notebook.exe` has a different SHA-256
  (`D9855EE02905FE7E09B3426CE4297BDB5E5B0EC257CFE6E3E7003F8BFFEE907A`). This is expected:
  the installer payload is not byte-identical to the standalone build output. The standalone
  hash above is the build artifact, not the installed copy.
- These are **archived release binaries only**. This is **not** a full source backup. The source
  tree, `Cargo.toml`, `Cargo.lock`, `tauri.conf.json`, application data and Git history remain in
  the repository and are not contained in this folder.
- Rebuilding requires the source tree and the MSYS2 MinGW64 toolchain described in `AGENTS.md`.
  The first build after target cleanup will regenerate the Cargo/Tauri build tree and will take
  substantially longer than an incremental build.
- The installer and standalone executable identify the v3.79.27 GNU build. The source commit above
  is the working-tree HEAD at archive time; the working tree also contained 8 untracked
  `.e2e-tauri/*.json` acceptance-result files, which are not part of this archive.
