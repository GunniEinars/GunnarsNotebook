# App Status — Gunnars Notebook

> **Current release state only.** Newest dated entry first; keep the current and the previous installed
> release here and nothing older. Older entries, the 2026-05 feature matrix and the other superseded
> snapshots were removed on 2026-11-18; recover them with `git show 11bbece:docs/APP_STATUS.md`.
> Evidence: `docs/acceptance-evidence/`. Archived installers and manifests: `release-archive/`.

> **2026-11-12 — 3.79.52-rc.1 was installed for real owner UAT (previous release; superseded by
> 3.79.53-rc.1 on 2026-11-16).**
> 3.79.52 completes the email → project workflow and adds the owner-required audit and
> selective review. **34 of the audited 55 proposals are justified; 21 are removed as duplicates,
> stale, non-actions or already-satisfied requests.** Project Intelligence supports per-proposal
> Approve / Defer / Reject and group Approve-all / Defer-all / Reject-all, with source evidence, a
> possible existing record, a similar pending proposal and any later thread reply. Analysis is
> thread-aware (`earlier`/`later`). Selective review is **42/42** native on the audited 55 (34
> applied, 21 denied, 26 tasks + 8 risks read back, production DB byte-identical); the complete
> live DeepSeek Direct workflow is **34/34** (144/144 G9 messages, 46 proposals preserved for
> owner review). Contract:
> [`ONE_ATLAS_EMAIL_PROJECT_WORKFLOW.md`](ONE_ATLAS_EMAIL_PROJECT_WORKFLOW.md); evidence:
> [`acceptance-evidence/2026-11-12-email-project-workflow/REPORT-3.79.52.md`](acceptance-evidence/2026-11-12-email-project-workflow/REPORT-3.79.52.md)
> and [`proposal-audit-55.json`](acceptance-evidence/2026-11-12-email-project-workflow/proposal-audit-55.json).
> The 3.79.50/3.79.51 records are preserved as history in the acceptance evidence.

> **2026-11-16 — installed production is 3.79.53-rc.1 (schema 45), installed per-user over
> 3.79.52-rc.1 with no elevation.** It contains the Outlook session gate (`80f446d`) and the
> version identity. A verified pre-upgrade backup was taken
> (`C:\Users\goe\GunnarsNotebook-Backups\pre-3.79.53-rc.1-20261116-015814`, all checks true).
> Installed-binary verification on isolated data: worker self-tests **ALL PASSED**
> (PDF/DOCX/XLSX/PPTX/image); launch smoke **8/8**; Notebook + route **6/6**; Outlook gate
> **13/13** (inbox, calendar, attachment, serialized, no helper leftovers); selective review
> **42/42**; live DeepSeek email → project workflow **34/34**. Production data remained
> byte-identical (DB SHA-256 `5412523F…FE5BDD`); no automatic ingestion or approval occurred.
> Installed executable SHA-256 `7664B96A…89D0` (`3.79.53-rc.1`); installer SHA-256
> `3A4A1CDD99CA3570CA8BC346E45DA8CB62E6B8C8DE367BFD68C41009C063F6BF`. Owner first launch and
> live UAT remain pending. Evidence:
> [`acceptance-evidence/2026-11-16-one-atlas-3.79.53-rc.1-install/REPORT.md`](acceptance-evidence/2026-11-16-one-atlas-3.79.53-rc.1-install/REPORT.md);
> pre-install evidence
> [`acceptance-evidence/2026-11-16-outlook-gate/REPORT.md`](acceptance-evidence/2026-11-16-outlook-gate/REPORT.md).
