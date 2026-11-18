# Packaged payload verification — 3.79.40-rc.1

**Scope:** verify what the NSIS installer actually contains, without executing it.
**Date:** 2026-11-06. **Installer execution:** NOT RUN.

## Identity

| Item | Value |
|---|---|
| Installer | `Gunnars Notebook_3.79.40-rc.1_x64-setup.exe` |
| Installer bytes | 9,951,687 |
| Installer SHA-256 | `C7DD3425A8F3FDFF9FA06A6A41B6CE40DCA2DCCCE802D389E13179FCE2432579` |
| Standalone build output | `src-tauri/target/x86_64-pc-windows-gnu/release/gunnars-notebook.exe` |
| Standalone bytes | 28,693,836 |
| Standalone SHA-256 | `D9ED73854CBE3BEBA9FD80331DDEEAC243D123730BB435FB130912317D09EEFE` |
| Packaged/installed executable bytes | 28,693,836 |
| Packaged/installed executable SHA-256 | `333A7B2C1092434BB47A555A586B703C0784E032D6D8D708562A8FE9F752E8AE` |
| FileVersion / ProductVersion | `3.79.40-rc.1` / `3.79.40-rc.1` |
| Authenticode | **NotSigned** (installer and packaged executable) |

## Method

The installer was inspected with a full 7-Zip build (NSIS-aware), never executed:

```text
7z l "release-archive/v3.79.40-rc.1/Gunnars Notebook_3.79.40-rc.1_x64-setup.exe"
7z x "release-archive/v3.79.40-rc.1/Gunnars Notebook_3.79.40-rc.1_x64-setup.exe" -o<payload-dir>
```

Archive properties reported by 7-Zip:

```text
Type = Nsis
Physical Size = 9951687
Method = LZMA:23
Solid = +
SubType = NSIS-3 Unicode
```

Payload listing:

```text
gunnars-notebook.exe          28693836
WebView2Loader.dll              160320
uninstall.exe
$PLUGINSDIR\System.dll
$PLUGINSDIR\modern-wizard.bmp
$PLUGINSDIR\nsDialogs.dll
$PLUGINSDIR\nsis_tauri_utils.dll
$PLUGINSDIR\StartMenu.dll
$PLUGINSDIR\NSISdl.dll
```

The extracted `gunnars-notebook.exe` was hashed directly:

```text
SHA-256 333A7B2C1092434BB47A555A586B703C0784E032D6D8D708562A8FE9F752E8AE
```

## Why the two hashes differ

The standalone output and the packaged executable are byte-identical except for **three bytes**
at offset `20,470,085` (`0x1385945`), inside the Tauri bundle-type string:

```text
standalone:  BUNDLE_TYPE_VAR_UNK
packaged:    BUNDLE_TYPE_VAR_NSS
```

Replacing those three bytes in the standalone output with `NSS` reproduces the packaged SHA-256
exactly (`333A7B2C…F752E8AE`). There is no second build and no changed runtime input.

## Control: the previous accepted release used the same convention

The 3.79.39-rc.1 archive already records the distinction:

```text
Bundled payload SHA-256: 6960FE8B…
Installed exe SHA-256 (NSIS 3-byte marker): 9DA1D3F3…
```

Extracting the 3.79.39 installer produces `gunnars-notebook.exe` with SHA-256
`9DA1D3F330EABD7CCE8D28617DF1AEA0CB7B6314D0955892D05DCC1988DF1814`, which is exactly the
currently installed executable. The installer payload is what gets installed; the standalone
build output is the pre-bundle input.

## Correction

The original 3.79.40 `BUILD_METADATA.txt` and `ACCEPTANCE_REPORT.md` called `D9ED7385…` the
"bundled" executable. That was a labelling error: `D9ED7385…` is the standalone build output, and
`333A7B2C…` is the file inside the installer and the file that will be installed. The metadata and
report are corrected; no binary, installer, source file or production data was modified.

## Limits

- The installer was **not executed**. Installation, Start Menu registration, upgrade behaviour and
  first launch remain UNVERIFIED.
- The package is unsigned. No signing is claimed.
- The NSIS marker is deterministic for this build; no byte-for-byte reproducibility across machines
  is claimed.
