# Rollback — 3.79.40-rc.1 back to 3.79.39-rc.1

This candidate was **not installed**. Production remains 3.79.39-rc.1. The rollback material below
is preserved for an explicit future upgrade decision.

- Previous installer: `release-archive/v3.79.39-rc.1/Gunnars Notebook_3.79.39-rc.1_x64-setup.exe`
  (9,899,042 bytes, SHA-256 `5B5C3C18AB4548893721BB214F13D7940BDA95A138E3FC2D46A4D6C9B1DEAFD7`,
  unsigned).
- Verified pre-3.79.39 backup:
  `C:\Users\goe\GunnarsNotebook-Backups\pre-3.79.39-rc.1-20261105-172824`.
- Production database before this candidate: schema 44, `integrity_check = ok`, SHA-256
  `6633671ABF4EA87704877D1895866115E4BA52ADF2A40EF32B7DB1440B2848CA`.

1. Close Gunnars Notebook (the app has a single-instance guard).
2. Restore the previous installation:
   `robocopy "<backup>\install\Gunnars Notebook" "C:\Users\goe\AppData\Local\Gunnars Notebook" /E /COPY:DAT`
   or run `"<backup>\installers\Gunnars Notebook_3.79.39-rc.1_x64-setup.exe" /S`.
3. Restore production data:
   `robocopy "<backup>\appdata\com.gunnar.notebook" "C:\Users\goe\AppData\Roaming\com.gunnar.notebook" /E /COPY:DAT`
4. Restore the Start Menu launcher:
   `copy "<backup>\shortcuts\Gunnars Notebook.lnk" "C:\Users\goe\AppData\Roaming\Microsoft\Windows\Start Menu\Programs\Gunnars Notebook.lnk"`
5. Optionally restore the WebView2 profile:
   `robocopy "<backup>\localappdata\com.gunnar.notebook" "C:\Users\goe\AppData\Local\com.gunnar.notebook" /E /COPY:DAT`
6. Launch and verify: exe VersionInfo = `3.79.39-rc.1`, SQLite schema 44, integrity ok,
   `ai_provider=openrouter` / `cloud_provider=deepseek` / `deepseek_model=deepseek-flash`.

Do not downgrade the database from schema 45 to 44 after an upgrade; the pre-upgrade backup is the
recovery point.

## Installed payload hash and the required pre-upgrade snapshot (2026-11-06)

- The 3.79.40 installer extracts `gunnars-notebook.exe` with SHA-256
  `333A7B2C1092434BB47A555A586B703C0784E032D6D8D708562A8FE9F752E8AE` (the installed bytes).
  The standalone build output is `D9ED73854CBE3BEBA9FD80331DDEEAC243D123730BB435FB130912317D09EEFE`;
  the only difference is the 3-byte Tauri bundle marker `BUNDLE_TYPE_VAR_UNK` -> `..._NSS`.
  See `PACKAGED_PAYLOAD_VERIFICATION.md`.
- The existing `pre-3.79.39-rc.1` backup is the snapshot taken **before** the 3.79.39 upgrade. It
  contains the prior install, not a 3.79.40 rollback point. Before installing 3.79.40, create a
  fresh, verified pre-3.79.40 snapshot (see `OWNER_UPGRADE_RUNBOOK.md`).
- 3.79.39 installer for rollback:
  `release-archive/v3.79.39-rc.1/Gunnars Notebook_3.79.39-rc.1_x64-setup.exe` (9,899,042 bytes,
  SHA-256 `5B5C3C18AB4548893721BB214F13D7940BDA95A138E3FC2D46A4D6C9B1DEAFD7`, unsigned).
  Installed 3.79.39 exe SHA-256 is `9DA1D3F330EABD7CCE8D28617DF1AEA0CB7B6314D0955892D05DCC1988DF1814`.
- Rollback order is mandatory: stop the app, restore the **pre-upgrade database snapshot**, then
  restore the 3.79.39 executable/install. Never launch a schema-45 database with a schema-44
  executable.
