# Owner upgrade runbook — ONE ATLAS 3.79.40-rc.1

**Status: prepared, not executed.** The installed application remains 3.79.39-rc.1. This runbook is
for a deliberate, owner-controlled upgrade test. It never elevates privileges and never bypasses
Windows security policy.

## 1. Exact identity

| Item | Value |
|---|---|
| Candidate installer | `C:\Users\goe\Build\GunnarsNotebook\release-archive\v3.79.40-rc.1\Gunnars Notebook_3.79.40-rc.1_x64-setup.exe` |
| Installer bytes / SHA-256 | 9,951,687 / `C7DD3425A8F3FDFF9FA06A6A41B6CE40DCA2DCCCE802D389E13179FCE2432579` |
| Packaged/installed exe SHA-256 | `333A7B2C1092434BB47A555A586B703C0784E032D6D8D708562A8FE9F752E8AE` |
| Standalone build output SHA-256 | `D9ED73854CBE3BEBA9FD80331DDEEAC243D123730BB435FB130912317D09EEFE` (pre-bundle; differs by the 3-byte `UNK`→`NSS` marker only) |
| Current installed version | `3.79.39-rc.1` |
| Current installed exe SHA-256 | `9DA1D3F330EABD7CCE8D28617DF1AEA0CB7B6314D0955892D05DCC1988DF1814` |
| Current schema | 44 (`integrity_check = ok`, 0 foreign-key violations) |
| Current DB SHA-256 | `6633671ABF4EA87704877D1895866115E4BA52ADF2A40EF32B7DB1440B2848CA` |
| Current provider settings | `ai_provider=openrouter`, `cloud_provider=deepseek`, `deepseek_model=deepseek-flash`; credentials present (values are not read) |
| Install mode | NSIS `currentUser`; no administrator rights required |
| Signature | **NotSigned**; SmartScreen may warn. Do not disable or bypass security controls |

## 2. Preconditions and stop conditions

Do not start unless all are true:

1. The installer SHA-256 matches the value above.
2. `Get-AuthenticodeSignature` reports **NotSigned**; a signed file is not this candidate.
3. No `gunnars-notebook.exe` is running (the app has a single-instance guard).
4. At least 3 GB free on `C:` (the existing pre-upgrade backup is ~1.28 GB).
5. A fresh pre-upgrade backup (section 3) is complete and verified.
6. The owner accepts that the installer is unsigned and that this is an installation test.

Stop immediately if the installer hash differs, the schema does not reach 45, `integrity_check`
fails, foreign-key violations appear, credentials/provider/model settings change unexpectedly, a
business count drops, the app crashes, or Work Products/Atlas cannot be opened. Do not repair
production data in place; roll back (section 7).

## 3. Create the pre-upgrade backup (required)

Open a normal, non-elevated PowerShell in the repo root and set a timestamped backup root:

```powershell
$b = "C:\Users\goe\GunnarsNotebook-Backups\pre-3.79.40-rc.1-$(Get-Date -Format yyyyMMdd-HHmmss)"
New-Item -ItemType Directory -Force -Path "$b\install","$b\appdata","$b\localappdata","$b\shortcuts","$b\database" | Out-Null
$b
```

First, use the app itself for the complete record/file backup: **Settings → Data → Backup now** (or
**Export Backup**) and save it under `$b\app-backup\`. Then close Gunnars Notebook and confirm:

```powershell
Get-Process gunnars-notebook -ErrorAction SilentlyContinue
```

Copy the installed application, user data, WebView2 profile and Start Menu launcher:

```powershell
robocopy "$env:LOCALAPPDATA\Gunnars Notebook" "$b\install\Gunnars Notebook" /E /COPY:DAT /R:1 /W:1
robocopy "$env:APPDATA\com.gunnar.notebook" "$b\appdata\com.gunnar.notebook" /E /COPY:DAT /R:1 /W:1
robocopy "$env:LOCALAPPDATA\com.gunnar.notebook" "$b\localappdata\com.gunnar.notebook" /E /COPY:DAT /R:1 /W:1
Copy-Item "$env:APPDATA\Microsoft\Windows\Start Menu\Programs\Gunnars Notebook.lnk" "$b\shortcuts\Gunnars Notebook.lnk" -Force
Copy-Item "release-archive\v3.79.39-rc.1\Gunnars Notebook_3.79.39-rc.1_x64-setup.exe" "$b\installers\Gunnars Notebook_3.79.39-rc.1_x64-setup.exe" -Force
```

`robocopy` exit codes 0–7 mean success; 8 or higher means failure. Do not continue on a failure.

Create a **SQLite-consistent** rollback snapshot (the raw appdata copy is not the rollback point):

```powershell
$db = Join-Path $env:APPDATA 'com.gunnar.notebook\database\gunnars.db'
$snap = Join-Path $b 'database\gunnars.db'
@'
import sqlite3, pathlib, sys
src, dst = sys.argv[1], sys.argv[2]
con = sqlite3.connect(pathlib.Path(src).as_uri() + '?mode=ro', uri=True)
con.execute('VACUUM INTO ?', (dst,))
con.close()
'@ | python - $db $snap
```

Verify the snapshot and capture the pre-upgrade state (no secrets are printed):

```powershell
python -c "import sqlite3,sys; c=sqlite3.connect(sys.argv[1]); print('schema',c.execute('PRAGMA user_version').fetchone()[0]); print('integrity',c.execute('PRAGMA integrity_check').fetchone()[0]); print('fk',len(c.execute('PRAGMA foreign_key_check').fetchall())); c.close()" $snap
python release-archive\v3.79.40-rc.1\check-upgrade-state.py --db $db > "$b\state-before.json"
Get-FileHash -Algorithm SHA256 -LiteralPath $snap
```

The snapshot must report schema **44**, `integrity_check = ok` and 0 foreign-key violations. Keep
`state-before.json`; it is the comparison baseline.

## 4. Install 3.79.40-rc.1 (current user, no elevation)

```powershell
$installer = "C:\Users\goe\Build\GunnarsNotebook\release-archive\v3.79.40-rc.1\Gunnars Notebook_3.79.40-rc.1_x64-setup.exe"
(Get-FileHash -Algorithm SHA256 -LiteralPath $installer).Hash
Get-AuthenticodeSignature -LiteralPath $installer | Format-List Status,StatusMessage
Start-Process -FilePath $installer -Wait -PassThru | Select-Object ExitCode
```

Expected: hash `C7DD3425…43A2579`, `Status = NotSigned`, exit code 0. The installer writes to
`%LOCALAPPDATA%\Gunnars Notebook` and creates the Start Menu shortcut. It must not request
administrator elevation. If it does, stop and do not approve elevation.

For a silent current-user install (optional):

```powershell
$p = Start-Process -FilePath $installer -ArgumentList '/S' -Wait -PassThru
$p.ExitCode
```

## 5. First launch and schema migration

Launch once through the normal Start Menu shortcut, wait for the window, then close the app:

```powershell
Start-Process "$env:LOCALAPPDATA\Gunnars Notebook\gunnars-notebook.exe"
```

Verify the installed executable before and after launch:

```powershell
$exe = "$env:LOCALAPPDATA\Gunnars Notebook\gunnars-notebook.exe"
(Get-Item -LiteralPath $exe).VersionInfo.FileVersion
(Get-FileHash -Algorithm SHA256 -LiteralPath $exe).Hash
```

Expected: `3.79.40-rc.1` and `333A7B2C…F752E8AE` (the installed payload; not `D9ED7385…`).

After the app has closed, capture and compare state:

```powershell
python release-archive\v3.79.40-rc.1\check-upgrade-state.py > "$b\state-after.json"
Compare-Object (Get-Content "$b\state-before.json") (Get-Content "$b\state-after.json")
```

Expected differences only: `schema` 44 → 45, `assetsAdmitsDocument` false → true, and the
`generatedAt` timestamp (always differs; ignore it). Every business count must match; `assetIndexes`
must remain 3; `integrity` must be `ok`; `foreignKeyViolations` must be 0; the safe
provider/model/language/theme settings must be unchanged; every credential that was present must
still be present. `ai_model_performance` may gain local health-probe rows; it is not a business
register and is not part of this snapshot.

## 6. Functional smoke (read-only unless stated)

1. **Atlas cloud route.** Open Global Atlas; confirm the Settings → AI provider is
   `openrouter` / `deepseek` / `deepseek-flash` (or the owner's explicit choice is unchanged). Ask
   one short read-only question. Approve exactly one cloud request in the consent bar. Confirm an
   answer arrives and the header attribution names the provider/model. This spends a small amount
   of provider credit; skip it if no live call is authorised.
2. **Local route.** Settings → AI → Local; ask one short read-only question; confirm no cloud
   consent prompt and no cloud request. If llama-server is not running, record the limitation and
   switch back; do not treat a local runtime outage as a migration failure.
3. **Projects reopen.** Open both projects from the Projects list; confirm names, statuses, counts
   and lifecycle badges are intact.
4. **Work Products.** Open a project → **Work Products**; then Notebook → **Work Products**. Confirm
   the workspace renders and any existing report opens. Open a project with no Notebook and confirm
   its Work Products tab still opens. Do not create a report merely for the smoke test.
5. **Registers.** Open RFI, Change Orders, Risks, Transmittals, Tasks and Contacts; confirm rows
   render and filters work. No write is required.

## 7. Rollback to 3.79.39-rc.1 (use if startup or migration fails)

**Restore the database first, then the executable. Never launch a schema-45 database with a
schema-44 executable.**

```powershell
Get-Process gunnars-notebook -ErrorAction SilentlyContinue | Stop-Process -Force
robocopy "$b\install\Gunnars Notebook" "$env:LOCALAPPDATA\Gunnars Notebook" /E /COPY:DAT /R:1 /W:1
robocopy "$b\appdata\com.gunnar.notebook" "$env:APPDATA\com.gunnar.notebook" /E /COPY:DAT /R:1 /W:1
robocopy "$b\localappdata\com.gunnar.notebook" "$env:LOCALAPPDATA\com.gunnar.notebook" /E /COPY:DAT /R:1 /W:1
Copy-Item "$b\shortcuts\Gunnars Notebook.lnk" "$env:APPDATA\Microsoft\Windows\Start Menu\Programs\Gunnars Notebook.lnk" -Force
Copy-Item "$b\database\gunnars.db" "$env:APPDATA\com.gunnar.notebook\database\gunnars.db" -Force
Remove-Item "$env:APPDATA\com.gunnar.notebook\database\gunnars.db-wal" -Force -ErrorAction SilentlyContinue
Remove-Item "$env:APPDATA\com.gunnar.notebook\database\gunnars.db-shm" -Force -ErrorAction SilentlyContinue
```

The DB snapshot is copied **last** so it wins over the raw appdata copy. If the install directory
restore is insufficient, run the preserved 3.79.39 installer as the current user:

```powershell
Start-Process -FilePath "$b\installers\Gunnars Notebook_3.79.39-rc.1_x64-setup.exe" -ArgumentList '/S' -Wait
```

Then launch and verify: version `3.79.39-rc.1`, installed exe SHA-256 `9DA1D3F3…DF1814`, schema 44,
`integrity_check = ok`, 0 foreign-key violations, and the provider/model settings unchanged. If the
3.79.39 installer refuses a downgrade, the file restore above is the rollback path; do not force a
schema downgrade.

## 8. Record the result

Save `state-after.json`, the installer/exe hashes, the backup path, exit codes and any screenshots
under the backup root. Report the actual result; do not describe the install as accepted unless the
installer actually ran and every gate above passed.
