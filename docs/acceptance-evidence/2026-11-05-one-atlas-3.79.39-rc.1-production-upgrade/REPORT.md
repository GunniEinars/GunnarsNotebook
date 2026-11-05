# ONE ATLAS 3.79.39-rc.1 — production upgrade acceptance (2026-11-05)

**Verdict: PASS — installed, launched, data preserved, branding verified.**
Builder acceptance on the owner's own Windows profile. This is not an independent review.

## 1. Versions and artifacts

| | Previous | Upgraded |
|---|---|---|
| Installed version | `3.79.38-rc.1` | `3.79.39-rc.1` |
| Installed exe bytes | 28,316,060 | 28,555,700 |
| Installed exe SHA-256 | `0AAD47137E8E3F36D28D200B92D7560EDB00E4DA8DB5615C05A399A4125D12D7` | `9DA1D3F330EABD7CCE8D28617DF1AEA0CB7B6314D0955892D05DCC1988DF1814` |
| Installed location | `%LOCALAPPDATA%\Gunnars Notebook` | same |

The installer was built from committed source HEAD `bf167521662f4834126b54d4def0237858d00374`
(tree `173fb6f781f967b42665103c7c5bd56715a7cf4d`) with `build.ps1`
(`npx tauri build --target x86_64-pc-windows-gnu`, NSIS). Build inputs were clean; the working
tree also contained unrelated untracked archives and acceptance records, which are not build
inputs. The unbundled payload and the installer are recorded in `PROVENANCE.json`.

| Artifact | Bytes | SHA-256 | Version | Signature |
|---|---|---|---|---|
| Installer `Gunnars Notebook_3.79.39-rc.1_x64-setup.exe` | 9,899,042 | `5B5C3C18AB4548893721BB214F13D7940BDA95A138E3FC2D46A4D6C9B1DEAFD7` | 3.79.39-rc.1 | NotSigned |
| Bundled payload `gunnars-notebook.exe` | 28,555,700 | `6960FE8BC60FC919B652DED95313A51F73A7F150D2CF8B09F804055DB0BD2DB2` | 3.79.39-rc.1 | NotSigned |

The installed exe differs from the payload by exactly **3 bytes**, in place, at offset
20,345,525: `UNK` → `NSS`, the documented NSIS marker. Same length, same build.

## 2. Isolated existing-data upgrade check

The new payload was booted against a COPY of the production data root under `%TEMP%`
(`upgrade-check/data`), with `GUNNARS_DATA_DIR`/`GUNNARS_DB_PATH` pointing at the copy, the four
Telegram credential keys removed by `.e2e-tauri/neutralise-outbound.mjs`, and the copy switched to
explicit Local so no cloud provider was contacted.

Result: UI mounted, window title `Gunnars Notebook`, project list read 2 projects
(`G9 - Ölgerðin`, `Menningarhúsið í Skagafirði`), 6 Notebooks, settings readable. The copy kept
schema 44, `integrity_check = ok`, 0 foreign-key violations, 81 tables and **identical row counts**
in every table. The production database and the production WebView2 profile were byte-identical
afterwards.

## 3. Backup and rollback readiness

Full backup (verified, 1.2 GB): `C:\Users\goe\GunnarsNotebook-Backups\pre-3.79.39-rc.1-20261105-172824`

* `appdata\com.gunnar.notebook` — the entire production data root (database, `source_assets`,
  `library`, `photos`, `task_attachments`, `telegram_downloads`, `logs`, existing backups).
* `localappdata\com.gunnar.notebook` — the WebView2 profile.
* `install\Gunnars Notebook` — the previous installation.
* `shortcuts\Gunnars Notebook.lnk` — the owner's Start Menu launcher, byte-identical.
* `installers\Gunnars Notebook_3.79.38-rc.1_x64-setup.exe` — the previous installer.
* `BACKUP_HASHES.json` and `README.txt`.

The live database before the upgrade and its copy were byte-identical:
`BE432DF4DD69F8509B9323AB74A10CC55FFEDF16501DAC0A03235B33B3A0A05F` (57,737,216 bytes).
Rollback: [`release-archive/v3.79.39-rc.1/ROLLBACK.md`](../../../release-archive/v3.79.39-rc.1/ROLLBACK.md).

## 4. Production data after the upgrade

Read after the app was launched and closed gracefully:

* SQLite schema **44**, `integrity_check = ok`, `foreign_key_check` = 0, **81 tables**.
* Unchanged business counts: projects **2**, tasks **100**, RFIs **36**, change orders **12**,
  risks **15**, transmittals **4**, Notebooks **6**, Notebook documents **124**, assets **110**,
  chunks **371**, `document_embeddings` **3,383**, notes **39**, events **11**,
  communications **137**, meeting minutes **8**, contacts **21**, deliverables rows as before.
* One expected difference: `ai_model_performance` +1 (the boot-time provider health check).
* Provider and settings preserved: `ai_provider=openrouter`, `cloud_provider=deepseek`,
  `deepseek_model=deepseek-flash`, `theme=dark`, `language=auto`. No key was reset or re-entered.

## 5. Branding and shortcuts

* The executable's embedded icon matches the approved `src-tauri/icons/icon.ico` pixel for pixel
  (32×32, 0 mismatched pixels), per `PROVENANCE.json`.
* The NSIS installer is configured with `bundle.windows.nsis.installerIcon = icons/icon.ico`.
* The Start Menu shortcut was overwritten by NSIS with its default. The owner's own launcher
  (Atlas control port + daily database snapshot, `C:\Users\goe\my-agent\notebook\app-launch.ps1`)
  was **restored byte-identically** from the backup (SHA-256
  `3F3C99B28AA957B280D9F4FD95736E3E175DB1C9D5E18F2C2352BA32A5F76120`) and launches the new
  installed exe.
* A desktop shortcut `Gunnars Notebook.lnk` now points at the installed exe with its icon.
* The app is **not** pinned to the taskbar (only Explorer/Edge/Outlook are pinned); there is no
  taskbar pin to verify. The window/taskbar icon is the approved icon while running.
* The uninstall registry entry (`HKCU\...\Uninstall\Gunnars Notebook`) now reads 3.79.39-rc.1 and
  points at the new `uninstall.exe`.

## 6. Post-install smoke test

Launched through the restored Start Menu shortcut:

* process `gunnars-notebook.exe` running, MainWindowTitle `Gunnars Notebook`;
* the owner launcher wrote control port 54845 and logged the start;
* WebView2 DevTools answered `http://127.0.0.1:54845/json/version` (Edge 156.0.4314.58);
* database integrity/schema/counts/settings as §4;
* closed gracefully (`CloseMainWindow`), after which WAL/SHM were checkpointed and the database
  remained `integrity ok`, schema 44, FK 0.

The deletion increment was also re-run on the exact bundled payload:
`.e2e-tauri/document-deletion-lifecycle.mjs` **79/79** (preserved as
`document-deletion-payload-rerun.json`).

## 7. Limitations and boundaries

* **No second Windows profile is available** in this environment (Hyper-V/Sandbox disabled, no VM,
  no WSL; the isolated-installer gate remains BLOCKED). The installer's file placement was
  therefore exercised directly on the authorised machine after a verified full backup, not in a
  separate profile.
* The installer is **unsigned**; SmartScreen may warn. No signing key was used or invented.
* No NSIS upgrade UI was interacted with (silent `/S`, per-user `currentUser` install mode);
  default NSIS file placement and registry writes were verified afterwards.
* The production cloud health check made one tiny provider request on launch (recorded as the +1
  telemetry row); no document content was sent.
* The taskbar icon was not separately asserted because the app is not pinned.

## 8. What was not done

No Git push, tag, deployment, administrator elevation, Windows security/virtualization change,
DPAPI/credential operation, model or runtime replacement. The previous installer, source/tree
provenance, backup and rollback instructions are preserved.
