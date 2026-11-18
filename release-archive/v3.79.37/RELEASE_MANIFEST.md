# Gunnars Notebook v3.79.37 — archived installer and release identity

**Archived:** 2026-10-25
**Status:** **ARCHIVED AND HASH-VERIFIED — NOT EXECUTED, NOT INSTALLED, NOT LAUNCHED, NOT PUSHED.**
**Installed production at archive time:** **v3.79.36**, unchanged (verified read-only below).
**Installer-upgrade path:** **UNVERIFIED.** The isolated installer acceptance remains **BLOCKED**
(no disposable Windows environment). See
[`docs/V3_79_37_ISOLATED_INSTALLER_ACCEPTANCE_BLOCKED.md`](../../docs/V3_79_37_ISOLATED_INSTALLER_ACCEPTANCE_BLOCKED.md).

This directory is the frozen release package for the separately authorised installer gate. It
contains the verified NSIS installer and its checksum. It does **not** authorise execution,
installation, upgrade, first launch or rollback.

---

## 1. Installer identity (verified in this archive step)

| Item | Value |
|---|---|
| File | `Gunnars Notebook_3.79.37_x64-setup.exe` |
| Bytes | **9,446,896** |
| SHA-256 | **`7B86FDF51F655AC44EB44767DB6BC321C3D95AA9AA26DE635462CE8B4C0D6D6C`** |
| FileVersion / ProductVersion | **3.79.37 / 3.79.37** |
| FileDescription / ProductName | `Gunnars Notebook` |
| Authenticode signature | **NotSigned** |
| Build output source | `src-tauri/target/x86_64-pc-windows-gnu/release/bundle/nsis/` |
| Build timestamp (file mtime) | 2026-10-25T18:03:59Z |
| Archive copy | **this directory**; copy re-hashed after copying and matches |
| Checksum record | [`SHA256SUMS.txt`](SHA256SUMS.txt) |

The frozen hash matches the identity recorded in the BLOCKED acceptance record
(`7B86FDF5…6D6C`). The installer was built **after** the v3.79.37 release-candidate preparation,
which recorded that no installer had been produced at that time. The RC preparation verdict is
unchanged and that historical statement remains true for its own scope.

## 2. Unbundled release-candidate binary

| Item | Value |
|---|---|
| File | `release-archive/v3.79.37-rc/gunnars-notebook.exe` |
| Bytes | **27,610,836** |
| SHA-256 | **`AFFF29BEA26AB96EFF298747E08656EE04571073D46A8306E1CCD366B20B35E2`** |
| Source commit | **`dc0143121f13c27f918917e180a335a55e46c27a`** |
| Manifest | [`../v3.79.37-rc/RELEASE_CANDIDATE_MANIFEST.md`](../v3.79.37-rc/RELEASE_CANDIDATE_MANIFEST.md) |

The current build-output executable is a later build of the same source and is **not**
byte-identical (builds are not reproducible):

| Binary | Bytes | SHA-256 |
|---|---:|---|
| `src-tauri/target/x86_64-pc-windows-gnu/release/gunnars-notebook.exe` | 27,610,836 | `984D845EBEC013A241B6CD892D4237B064A09A6AE799099DE5DB6B725A80045B` |
| `release-archive/v3.79.37-rc/gunnars-notebook.exe` | 27,610,836 | `AFFF29BEA26AB96EFF298747E08656EE04571073D46A8306E1CCD366B20B35E2` |

## 3. Expected installed payload (UNVERIFIED)

| Item | Value |
|---|---|
| Expected installed executable SHA-256 | **`B9BD44E6C31C6B63F992070ECBCBFF21D98670E1C75A768B5F75159A94DFD1F0`** |
| Status | **NOT VERIFIED.** It cannot be confirmed without executing the installer or faithfully extracting its payload. Neither was done. |
| Why this is not a defect in the installer hash | The frozen installer hash is exact. Non-reproducible builds mean a build-output hash is not evidence of the installed payload; the same situation exists for v3.79.36. |

Only the authorised Gate 3 (hash the installed executable after a controlled installation) or a
faithful installer extraction can settle the payload identity.

## 4. Installed production baseline (read-only verification, unchanged)

| Item | Measured 2026-10-25 |
|---|---|
| Version | **3.79.36** (`FileVersion` / `ProductVersion`) |
| Installed executable | `%LOCALAPPDATA%\Gunnars Notebook\gunnars-notebook.exe` |
| Bytes | 27,451,415 |
| SHA-256 | `49A48593541869C181A6358ECB1A4CD845859ABF5D0E08F9C4D96BFE1541410F` |
| Installed process | none running at archive time |
| Production database | `%APPDATA%\com.gunnar.notebook\database\gunnars.db` |
| DB bytes / mtime | 57,724,928 / 2026-10-23T23:19:33.8669019Z |
| DB SHA-256 | `17E03585CC26EAC68334D91F7A7583057D1163E58011ED8DD0165DDC9AA5FAF0` |
| Schema (recorded) | **42** |

The live database was hashed as a file only; it was not opened for a read or write in this archive
step. No DPAPI, credential or encryption-salt operation was performed.

## 5. Rollback identity

### v3.79.36 (the release to return to if a future upgrade is rejected)

| Item | Bytes | SHA-256 |
|---|---:|---|
| `release-archive/v3.79.36/Gunnars Notebook_3.79.36_x64-setup.exe` | 9,386,190 | `4E17569D272E9913B0D8BE0A108DF71F0038DAC1256430FCEBBE798821464DF5` |
| `release-archive/v3.79.36/gunnars-notebook.exe` (archived standalone) | 27,451,415 | `746F257BA0F34DBA10E80E47A66B9B83F9EE80FBEACC9A342F1B259770F2F0C9` |
| Installed executable (accepted v3.79.36) | 27,451,415 | `49A48593541869C181A6358ECB1A4CD845859ABF5D0E08F9C4D96BFE1541410F` |

### No `rollback-v3.79.36-before-v3.79.37` archive exists

No upgrade has occurred, so no pre-upgrade rollback archive was created. The existing
`release-archive/rollback-v3.79.35-before-v3.79.36-20261023-224450/` archive belongs to the
previous upgrade and restores **v3.79.35**, not v3.79.36; it is not a substitute for this one.

Before any future authorised install, create `release-archive/rollback-v3.79.36-before-v3.79.37-<stamp>/` containing:

1. the verified v3.79.36 installer and installed executable;
2. a fresh full backup from the running v3.79.36 application, including its `-files/` companion
   folder, with both hashed;
3. a copy of `gunnars.db` (and any `-wal`/`-shm`) with SHA-256, size, mtime and `PRAGMA user_version`
   (expect 42);
4. a hash manifest for every copied artifact;
5. the result of the restore drill run against a **copy**, never the original.

The plan is recorded in
[`docs/V3_79_37_RELEASE_CANDIDATE_PREPARATION.md`](../../docs/V3_79_37_RELEASE_CANDIDATE_PREPARATION.md)
§12–§13. It is a plan, not an authorisation.

## 6. What was and was not done

**Done (read-only or archival only):**

- copied the frozen installer from the build output into this archive;
- re-hashed the archive copy and matched it to the frozen hash;
- read FileVersion/ProductVersion and Authenticode status;
- hashed the v3.79.37 RC binary, the v3.79.36 archive, the installed v3.79.36 executable and the
  production database as files;
- confirmed no application process was running.

**Not done:**

- the installer was **never launched** — not in GUI mode, not with `/S`, `/NS`, `/D`, `/?` or any
  other switch;
- no installation, upgrade, repair, uninstall or rollback;
- no application launch;
- no production database, Settings, schema, credential or backup write;
- no `PRAGMA` query against the live database;
- no model or llama.cpp replacement;
- no cloud inference;
- no Git push.

## 7. Acceptance status

| Gate | State |
|---|---|
| v3.79.37 release-candidate build and native acceptance | **PASS** — see [`docs/V3_79_37_RELEASE_CANDIDATE_PREPARATION.md`](../../docs/V3_79_37_RELEASE_CANDIDATE_PREPARATION.md) |
| Installer construction | **DONE** — frozen identity recorded here |
| Isolated installer/upgrade/first-launch/rollback acceptance | **BLOCKED** — no disposable Windows environment |
| Installed-payload identity | **UNVERIFIED** |
| Production upgrade | **NOT AUTHORISED** |

## 8. Outstanding risks

- The installer is **unsigned**; integrity rests on the recorded SHA-256 and operator verification
  immediately before use.
- The installed payload is **unverified** and cannot be inferred from a non-reproducible build.
- No installer behaviour has been observed: current-user mode, upgrade recognition, elevation,
  WebView2 bootstrap, shortcut/registry changes, automatic-launch suppression and downgrade
  handling all remain unproven.
- No first-launch acceptance exists for an installed v3.79.37.
- No rollback from an installed v3.79.37 to v3.79.36 has been proved.
- Installing would move production from v3.79.36 to a build containing the Offline JARVIS
  read-only lane, the full-message JARVIS tool-authority fix and the pause/recovery attempt
  accounting. Those changes have native/unit acceptance on isolated data, but not on the installed
  production profile.

## 9. Non-authorisation

Nothing in this manifest authorises installer execution, installation, upgrade, production launch,
backup creation, database access, Settings changes, credential/DPAPI operations, model/runtime
replacement, cloud inference or a Git push. Production remains **v3.79.36**.
