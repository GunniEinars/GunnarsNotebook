# Acceptance - 3.79.53-rc.1 (candidate only)

> **Post-install status (2026-11-16): 3.79.53-rc.1 IS INSTALLED.** This acceptance report records
> the pre-install candidate state. See `INSTALLED.md` in this folder for the installation and
> installed-binary verification.

**Status at the time of this report: candidate prepared and verified. NOT installed. Installed production
remains 3.79.52-rc.1 and does not contain these fixes.**

The candidate adds no product behaviour beyond the accepted Outlook session
gate (`80f446d`) and the version identity. It carries every previously accepted
capability and the packaged file worker.

## Gates

| Gate | Result |
|---|---|
| `npx tsc --noEmit` | 0 errors |
| Full renderer suite | 9,868 passed / 25 skipped / 0 failed (622 files) |
| Full Rust suite (`--skip export_bindings --test-threads=1`) | 856 passed / 0 failed / 13 ignored |
| Focused Outlook Rust tests | 5/5 |
| `outlookSessionSafety` / `outlookReader` | 9/9 / 15/15 |
| Native WebView2 smoke | PASS |
| Outlook gate acceptance | 13/13 |
| Live DeepSeek email -> project workflow | 34/34 |
| Candidate launch smoke on a production copy | 8/8 |
| Production schema/count parity | schema 45, integrity ok, 0 FK violations, 81 tables, 0 count differences |
| Packaged file worker `pdf.create` | OK, 1 page, verified bytes |

The live workflow read the real Outlook mailbox read-only and used the
configured DeepSeek Direct route (`deepseek-flash`) on an isolated copy of the
real G9 database. It analysed the project's relevant queue to zero pending/zero
failed, produced distinct pending proposals, applied the reviewed set exactly
once in the copy, preserved all 57 historical communications, changed no other
project, and left the production database byte-identical
(`5412523FA861FF8277402FA34B0A35B32030E3F38CA8A1D1118AC38C15FE5BDD`).

Full record: `docs/acceptance-evidence/2026-11-16-outlook-gate/REPORT.md`.

## Not verified / limits

- The installer was **not executed** and was not extracted (no 7-Zip or
  disposable Windows environment). The packaged worker is archived and was
  executed directly; installer resource inclusion is declared by
  `src-tauri/tauri.conf.json` and the build refuses without the worker.
- Outlook first full synchronization was still running. Contacts showed 0;
  whether the account has no contacts or the sync is incomplete is not proven.
- One reminder worker exceeded its 75-second supervisor limit at 00:51:50 under
  heavy local CPU load; it was terminated, no orphan remained, and later
  scheduled runs returned result 0.
- Live model quality is not a benchmark: a different mailbox window can produce
  a different proposal count and wording.
