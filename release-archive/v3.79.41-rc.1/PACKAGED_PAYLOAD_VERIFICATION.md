# Packaged payload verification - 3.79.41-rc.1

**Scope:** identify the executable the NSIS installer will install, without executing the installer.
**Date:** 2026-11-08. **Installer execution:** NOT RUN.

## Identity

| Item | Value |
|---|---|
| Installer | `Gunnars Notebook_3.79.41-rc.1_x64-setup.exe` |
| Installer bytes | 9,960,021 |
| Installer SHA-256 | `6997817CEAB72057BAE494B4C450C324679F1F96E6A9DEC4072AD1BEEAFC39DA` |
| Standalone build output | `src-tauri/target/x86_64-pc-windows-gnu/release/gunnars-notebook.exe` |
| Standalone bytes | 28,719,063 |
| Standalone SHA-256 | `A1CC7B539AE87F083D70B74FBC122A9914BD4901196B342581709E75BA120562` |
| Derived packaged/installed executable SHA-256 | `92F144EC30E748FAACCBCCC14A38C152FB722B5A88A00168AC7EB91B8547B186` |
| Derived packaged/installed executable bytes | 28,719,063 |
| FileVersion / ProductVersion | `3.79.41-rc.1` / `3.79.41-rc.1` |
| Authenticode | **NotSigned** (installer and standalone executable) |

## Why the two hashes differ

The NSIS bundler rewrites the Tauri bundle-type marker in the executable it packages. The only
difference between the standalone build output and the packaged payload is **three bytes** at
offset `20,492,741` (`0x138B1C5`):

```text
standalone:  BUNDLE_TYPE_VAR_UNK
packaged:    BUNDLE_TYPE_VAR_NSS
```

The standalone executable contains exactly **one** `BUNDLE_TYPE_VAR_UNK` marker (the other five
`BUNDLE_TYPE_VAR_*` strings are fixed match-arm constants). Replacing `UNK` with `NSS` at that
single marker produces a 28,719,063-byte file whose SHA-256 is
`92F144EC30E748FAACCBCCC14A38C152FB722B5A88A00168AC7EB91B8547B186`; exactly 3 bytes differ and
nothing else changes.

## Method and limitation (read this)

This build was verified by **deriving** the packaged payload from the standalone build output using
the deterministic Tauri marker patch above. It was **NOT extracted** from the installer: this
machine has no 7-Zip (or any other NSIS-aware extractor) installed.

- The **derivation is exact**: the marker count, offsets and byte diff were computed directly from
  the binary, not assumed.
- The **convention is the accepted one**: the 3.79.40-rc.1 archive verified the identical
  `BUNDLE_TYPE_VAR_UNK -> NSS` transformation by full 7-Zip extraction and recorded the resulting
  installed hash. The same Tauri bundler (tauri-cli 2.10.0) produced this installer.
- Therefore the packaged hash above is a **high-confidence derivation, not an extraction**. Treat
  the installer as "built, not executed, payload derived". If a full extractor becomes available,
  extract and re-hash to upgrade this row from DERIVED to EXTRACTED.

## Control: the previous accepted release used the same convention

The 3.79.40-rc.1 archive records:

```text
Standalone build SHA-256: D9ED73854CBE3BEBA9FD80331DDEEAC243D123730BB435FB130912317D09EEFE
Installed exe SHA-256:    333A7B2C1092434BB47A555A586B703C0784E032D6D8D708562A8FE9F752E8AE
```

That difference was verified by extracting the installer with 7-Zip: it is the same three-byte
`UNK -> NSS` marker at a different offset (the offset moves with the binary). The 3.79.39-rc.1
archive shows the same pattern (`6960FE8B...` standalone vs `9DA1D3F3...` installed), and the
installed 3.79.39 executable matched the extracted payload.

## Limits

- The installer was **not executed**. Installation, Start Menu/desktop registration, upgrade
  behaviour and first launch remain UNVERIFIED.
- The package is unsigned. No signing is claimed.
- No byte-for-byte reproducibility across machines is claimed.
