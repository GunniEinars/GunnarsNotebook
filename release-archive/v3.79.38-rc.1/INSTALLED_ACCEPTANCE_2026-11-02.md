# v3.79.38-rc.1 — installed acceptance record

**Date:** 2026-11-02
**Verdict:** INSTALLATION ACCEPTANCE PASSED

The archived installer in this directory was executed as a real NSIS installation (separate
current-user application directory), the installed executable was driven through WebView2/Tauri/
SQLite, the schema 42→44 migration was verified against a disposable copy of the production
database, and uninstall/reinstall were tested. The existing v3.79.36 installation and the
production database were preserved.

- Installer SHA-256: `32D076A9BAE18A407BA6AD61159275D3B5634B43082AC012CB095DD537CC7CE7`
- Installed executable SHA-256: `0AAD47137E8E3F36D28D200B92D7560EDB00E4DA8DB5615C05A399A4125D12D7`
- Source HEAD: `98c9958f4aa3a10ded3128bf8e7e97d1ed97f6a2`

Full evidence and the report:

`docs/acceptance-evidence/2026-11-02-v3.79.38-rc.1-installer/INSTALLED_ACCEPTANCE_2026-11-02.md`

The installer, `SHA256SUMS.txt`, `BUILD_METADATA.txt` and `RELEASE_CANDIDATE_MANIFEST.md` in this
directory were not modified.
