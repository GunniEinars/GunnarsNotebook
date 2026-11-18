# Acceptance — 3.79.52-rc.1

**Builder acceptance of the release candidate** is in
`docs/acceptance-evidence/2026-11-12-email-project-workflow/REPORT-3.79.52.md`:
selective review 42/42 on the audited 55, live DeepSeek Direct workflow 34/34 on an
isolated copy of the real G9 data (144/144 analysed, 46 proposals), full renderer
9,859 passed / 25 skipped / 0 failed, Rust proposal suite 10/10, tsc 0, ESLint
0 errors.

**Installation and owner handoff** is in
`docs/acceptance-evidence/2026-11-12-one-atlas-3.79.52-rc.1-install/REPORT.md`:
installed 2026-11-12 over 3.79.49-rc.1 (per-user, exit code 0); verified backup
`C:\Users\goe\GunnarsNotebook-Backups\pre-3.79.52-rc.1-20261112-192517`;
production preserved (database byte-identical, 194 communications including the 57
historical rows, no managed-file differences); installed launch smoke 8/8;
installed selective review 42/42; installed live workflow 34/34 (144/144 analysed,
47 proposals, model-authored synthesis); packaged file worker self-test passed.

The two live runs are separate and not comparable as a fixed proposal count: the
pre-install run produced 46 proposals and the installed run 47 (model variance).
Neither set was imported into production. The 47-proposal set is preserved in the
install evidence for the record; the owner reviews the live proposals generated in
the application.

Verdicts: **INSTALLATION PASSED · PRODUCTION PRESERVED · READY FOR OWNER
EMAIL-TO-PROJECT UAT**.
