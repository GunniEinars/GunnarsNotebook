# ONE ATLAS — 3.79.49-rc.1 installation handoff

**Date:** 2026-11-12
**Installed version:** 3.79.49-rc.1
**Previous production:** 3.79.46-rc.1
**Installation result:** PASSED (per-user, no elevation, exit code 0)

## Release verification

- Installer: `release-archive/v3.79.49-rc.1/Gunnars Notebook_3.79.49-rc.1_x64-setup.exe`
  - 44,457,756 bytes · SHA-256 `A5359E029C3D7922874F125CADA2096F0288BED3A86432B3606FA0C32E3004E9` · unsigned
  - Provenance: version 3.79.49-rc.1, candidate commit `6962766`, schema 45, build inputs clean.
- Installed executable: `%LOCALAPPDATA%\Gunnars Notebook\gunnars-notebook.exe`
  - 29,123,799 bytes · SHA-256 `BEA5FA4B5B47B05307D9C954E038809E1F125ECE80E8CD7CB3BE02ACF55FCE33` · FileVersion/ProductVersion 3.79.49-rc.1
- Packaged worker: `resources/file-tools/file-tools.exe`
  - 8,686,344 bytes · SHA-256 `3210401222D59FB108324BC3DD885428C6D3BF53A59A60B96E92120F58A037AE` (matches the release metadata)
- HKCU uninstall entry now reports `3.79.49-rc.1`.

## Backup and production preservation

- Verified pre-upgrade backup: `C:\Users\goe\GunnarsNotebook-Backups\pre-3.79.49-rc.1-20261112-073724`
  - `VERIFICATION-FINAL.json`: all checks true; 1,596 checksums verified; cold DB equals live DB; vacuum copy integrity ok.
  - Existing backups were preserved (15 backup folders now; none deleted).
- Production database unchanged: 68,186,112 bytes · SHA-256 `69BE8E8DDF232E2D3E752E8F139550B69D0388E0779769E95647EDC966D0F8B6`.
  - Schema 45 (no migration), integrity `ok`, 0 FK violations, 81 application tables.
  - Projects 2 · tasks 100 · notes 39 · RFIs 36 · change orders 12 · risks 15 · meetings 8 · documents 159 · assets 145 · chunks 621 · conversations 15.
- Communications ledger preserved: **194 Outlook rows**, including the **57 historical rows created 2026-11-11**; all-row digest `C6305A67…586E` and historical digest `0231509C…5732` unchanged.
- Managed Notebook files: 378 / 378 byte-identical (library, source_assets, photos, task_attachments).
- Encryption salt unchanged: `8374AD5E4CEE5ED9F92D510F2696E06E904688B56789F0C03CE283395C786DBA`; encrypted credential ciphertext digest unchanged.
- Rollback installer available: `release-archive/v3.79.46-rc.1/Gunnars Notebook_3.79.46-rc.1_x64-setup.exe` (44,449,592 bytes · `D0F1A9F7…B278`).

## Installed-app smoke test (isolated VACUUM copy of the real database)

Report: `installed-g9-uat.json` · **18/18 checks passed** · owner's exact first-turn G9 request used (`owner-request.txt`).

- Dashboard morning briefing renders; no load-error state.
- Settings still report **DeepSeek Direct** and the `deepseek-flash` model.
- G9 - Ölgerðin opens; the linked `Fundargerðir` Notebook opens and its real documents are listed.
- Read-only analysis ran on the configured cloud route: 2 DeepSeek calls, 0 other providers.
- The visible answer is a synthesis (`STÖÐUMAT — TÚLKUN LÍKANS`) with the app-owned truth blocks (`LÍKAMLEG FRAMKVÆMD`, `VANTANDI EÐA ÚRELAR HEIMILDIR`), not a raw tool dump.
- Zero writes; isolated project row and business-table counts unchanged; production DB byte-identical before/after.
- File tools: packaged worker self-test passed PDF/DOCX/XLSX/PPTX/image operations; `toolInvariant` 9/9 + `assistantCoverage` 41/41 = 50/50.

## Cloud provider status

- `ai_provider=openrouter`, `cloud_provider=deepseek`, `deepseek_model=deepseek-flash`.
- DeepSeek Direct is configured and the encrypted credential is present.
- Provider identity is recorded truthfully: `modelIdentityVerified=false` because DeepSeek Direct does not self-report a model id; requested and reported model are both `deepseek-flash`. This is not overclaimed.

## Unexpected changes

- None to production data, settings, Notebook files, ledger, credentials or salt.
- Only the installed application folder and the HKCU uninstall entry changed, as expected from the installer.
- No schema migration occurred (schema remains 45).
- No backups were deleted or modified; the new backup was added.

## Remaining limitations

- The owner's own assessment of the live first-turn G9 answer is the next acceptance gate; this smoke used an isolated copy.
- In this smoke the model's own summary was withheld and the application-authored summary was used (`summarySource=application`); the 12 model statements and app truth blocks were present. This is the designed truthful fallback.
- DeepSeek Direct identity is unverified by design (`modelIdentityVerified=false`).
- The installer is unsigned and was executed silently on the authorised machine; no disposable Windows environment was available for installer-isolation testing.
- The production application was not launched against live data in this smoke; the owner will do that through the desktop shortcut.

## Verdicts

- **INSTALLATION PASSED**
- **PRODUCTION PRESERVED**
- **READY FOR OWNER REAL-PROJECT UAT**
