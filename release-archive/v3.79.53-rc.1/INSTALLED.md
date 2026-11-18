# Installed — 3.79.53-rc.1

**Installed 2026-11-16**, per-user (NSIS `currentUser`, no elevation), exit code 0, over
3.79.52-rc.1. This file records the installation against the archived candidate. The installer,
executable, worker, hashes and metadata in this folder are unchanged from the build.

| Item | Value |
|---|---|
| Installer | `Gunnars Notebook_3.79.53-rc.1_x64-setup.exe`, 44,464,486 bytes, SHA-256 `3A4A1CDD99CA3570CA8BC346E45DA8CB62E6B8C8DE367BFD68C41009C063F6BF`, unsigned |
| Installed executable | `%LOCALAPPDATA%\Gunnars Notebook\gunnars-notebook.exe`, 29,112,812 bytes, SHA-256 `7664B96A3807250B2040F545366193B83C9759B1117214ECCE428B8BFC8289D0`, FileVersion/ProductVersion `3.79.53-rc.1` |
| Normalised executable | differs from the standalone `3175EF64C5C14C466E72A8CADBD2A1A9C39B6F84577BF46C2C24A8D03C9A680B` by exactly the documented 3-byte NSIS marker |
| Packaged worker | 8,686,344 bytes, SHA-256 `3210401222D59FB108324BC3DD885428C6D3BF53A59A60B96E92120F58A037AE`, 941 files installed |
| Backup | `C:\Users\goe\GunnarsNotebook-Backups\pre-3.79.53-rc.1-20261116-015814` (all checks true) |
| Production database as backed up and after verification | 68,898,816 bytes, SHA-256 `5412523FA861FF8277402FA34B0A35B32030E3F38CA8A1D1118AC38C15FE5BDD`, schema 45, integrity ok, 0 FK violations |

Installed-binary verification (isolated data): worker self-tests **ALL PASSED**
(PDF/DOCX/XLSX/PPTX/image), launch smoke **8/8**, Notebook + route **6/6**, Outlook gate **13/13**,
selective review **42/42**, live email → project workflow **34/34** on DeepSeek Direct. Production
data remained byte-identical throughout. Owner first launch and live UAT remain pending.

Full evidence:
[`docs/acceptance-evidence/2026-11-16-one-atlas-3.79.53-rc.1-install/REPORT.md`](../../docs/acceptance-evidence/2026-11-16-one-atlas-3.79.53-rc.1-install/REPORT.md).
