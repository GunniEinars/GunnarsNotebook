# ONE ATLAS — 3.79.44-rc.1 integrated release candidate

**Status: installer built, NOT executed, NOT installed. Installed production remains 3.79.42-rc.1.**
Builder acceptance; not an independent review or production certification.

## Artifact identity

| Artifact | Bytes | SHA-256 | Version |
|---|---:|---|---|
| `Gunnars Notebook_3.79.44-rc.1_x64-setup.exe` | 44,401,883 | `405EF7AE705DE35C1774F856B9F774BEF33F228038C2EE39933C4810385B631C` | 3.79.44-rc.1 |
| `gunnars-notebook-3.79.44-rc.1.exe` (standalone) | 29,061,730 | `03AE321453B7305528A1737C69EDFF4E7B4ADF6021370653FDC7B643BC615AC6` | 3.79.44-rc.1 |
| `file-tools.exe` (packaged worker) | 8,668,058 | `67151CDBAAC8FCBECB9041CF4F367DCA7BE36A042ABADBF37684BC1606C101FE` | — |

- NSIS installer, current-user, NotSigned.
- Version consistent across `package.json`, `package-lock.json` (root and `packages[""]`),
  `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, `src-tauri/tauri.conf.json`.
- Installer contents verified from the generated `installer.nsi`: it contains
  `resources\file-tools\file-tools.exe`, the worker `_internal` payload (941 files,
  97,846,411 bytes) and the application executable.
- The standalone and installed payloads differ only by Tauri's 3-byte bundle-type marker
  (`__TAURI_BUNDLE_TYPE_VAR_UNK` vs `…_NSS`), as documented in the evidence report.

## Capability set

Unified Atlas / cloud-first provider selection, project and Notebook intelligence, meeting minutes,
reconciliation and direct actions, and the professional file toolset:

PDF create/edit/annotate/merge/split/rotate/compare, DOCX create/edit and PDF export, XLSX
create/edit with Excel recalculation, PPTX create, image edit/annotate/compare, all through the ONE
worker, the ONE executor and the existing Notebook + Work Products services.

## Gates (final source)

- `npx tsc --noEmit`: 0 errors.
- Full renderer suite: 9,734 passed / 25 skipped / **1 pre-existing** U+000C Markdown evidence
  failure (`2026-11-04-full-system-audit/RELEASE_GO_NO_GO.md`, untouched).
- Rust: 846 passed / 0 failed / 13 ignored.
- ESLint: 0 errors.
- Frozen worker self-test: 16/16 (all formats, real Office).
- Native smoke on the final binary: 35/35.
- Live DeepSeek Direct on the final binary: 39/39 (PDF, DOCX, XLSX, PPTX, image, compare,
  cross-format Word+PDF+Excel, Work Products, restart, production DB unchanged).

## Installation gate

**NOT RUN.** No disposable Windows environment is available. Fresh-install and upgrade behaviour
are UNVERIFIED. Do not install over `3.79.42-rc.1` without explicit owner authorization.

Evidence: `docs/acceptance-evidence/2026-11-10-one-atlas-file-tools/REPORT.md`.
