# Durable Weekly Report Workflow — Native Acceptance

**Date:** 2026-11-06
**Status:** builder acceptance. This is not an independent review, not live DeepSeek acceptance, and
not an installer/release certification.
**Installed production:** `3.79.39-rc.1`, unchanged and not launched for this run.

## Binary and environment

- Unbundled changed-source Windows/GNU release build
  `src-tauri/target/x86_64-pc-windows-gnu/release/gunnars-notebook.exe`.
- SHA-256   `D9ED73854CBE3BEBA9FD80331DDEEAC243D123730BB435FB130912317D09EEFE`
  (28,693,836 bytes; the NSIS release build of the same source).
- Source: the reviewed durable-report working tree on top of Part A commit
  `cd4bb47cf30a6ef980654c25d5bacf2ad596073e`, tree
  `2711e493a2f45e8e08fe6f4af6e9ce356f93e91c` (the build-input snapshot includes the
  project Work Products tab and the database series check).
- Isolated disposable data root and WebView2 profile (`GUNNARS_DATA_DIR`,
  `WEBVIEW2_USER_DATA_FOLDER`), deterministic local OpenAI-compatible fixture and a second
  deterministic cloud fixture. No production database, profile, credential or settings were read or
  written. The harness hashed the production data root and profile before and after: byte-identical.
- Harness: `.e2e-tauri/one-atlas-durable-weekly-report.mjs`.
- Raw evidence: `durable-weekly-report.json` beside this report.

## Result

**30/30 checks PASS.**

| # | Check | Result |
|---|---|---|
| 1 | Two synthetic projects seeded; only the main project has a notebook | PASS |
| 2 | The real Status Update dialog renders the app-owned Recorded Decisions section | PASS |
| 3 | Ordinary and proposal notes are not rendered as decisions | PASS |
| 4 | Saving reports revision 1 and says it is a saved report, not a publication | PASS |
| 5 | Exactly one `weekly_report` artifact exists | PASS |
| 6 | The artifact is `draft` | PASS |
| 7 | The artifact is bound to this project and the period template key | PASS |
| 8 | The stored body carries the reviewed summary and the recorded decision | PASS |
| 9 | The source manifest cites the decision note, task, risk and RFI | PASS |
| 10 | The manifest cites neither the decoy project nor the notebook document | PASS |
| 11 | The saved report is listed and opens in the REAL Notebook → Work Products workspace | PASS |
| 12 | After a process restart the stored body and provenance are unchanged | PASS |
| 13 | After the restart the report is still found in the Work Products workspace | PASS |
| 14 | A changed task/decision note does NOT silently change the saved snapshot | PASS |
| 15 | Regenerating and saving creates revision 2 | PASS |
| 16 | Revision history has exactly two revisions | PASS |
| 17 | Revision 1 is unchanged after revision 2 | PASS |
| 18 | Revision 2 carries the updated task title and revised decision note; still cites the note | PASS |
| 19 | The revised report is still a draft with no formal publication | PASS |
| 20 | Saving the same snapshot again is idempotent: 2 revisions, 1 artifact | PASS |
| 21 | A status write cannot fabricate a publication | PASS |
| 22 | The decoy project has an empty artifact library | PASS |
| 23 | No unintended register/note write | PASS |
| 24 | Denied cloud consent sends no cloud request | PASS |
| 25 | Production data root and profile untouched | PASS |
| 26 | The saved report is listed and opens from the owning PROJECT Work Products tab, through the real tab control | PASS |
| 27 | After a restart, the owning PROJECT Work Products tab still finds and opens the report | PASS |
| 28 | A third project has genuinely NO linked notebook (`project_get_linked_knowledge_bases` returns `[]`) | PASS |
| 29 | The no-notebook project saves the reviewed report as a draft work product | PASS |
| 30 | The no-notebook project finds and opens its report from its OWN Work Products tab | PASS |

## SQLite evidence (isolated database)

Read directly from the isolated `gunnars.db` after the run:

| Table | Rows |
|---|---|
| `projects` | 3 (main, decoy, no-notebook) |
| `tasks` | 6 (2 per project) |
| `project_risks` | 3 |
| `rfis` | 3 |
| `notes` | 9 (decision + ordinary + proposal per project) |
| `artifacts` | **2** (the main project's weekly report + the no-notebook project's report) |
| `artifact_revisions` | **3** (two for main, one for the no-notebook project) |
| `artifact_publications` | **0** |
| `knowledge_base_documents` | 1 (only the main project has a notebook) |

The two revisions' stored blocks and `source_manifest` were inspected directly: revision 1 cites the
original task title and decision note; revision 2 cites the updated `REBASED` task title and the
`(revised)` decision note, while revision 1 remains byte-identical. The manifest contains only the
rows the snapshot put in front of the model — the project, the two tasks, the RFI, the risk and the
decision note. It contains no decoy id and no document/source entry (the weekly report does not read
documents, so none is invented).

## Cloud consent

The report generation path asks `featureCloudConsent` before any cloud dispatch. In the native run
the cloud fixture was configured, the real consent prompt appeared, and **Keep local** was chosen.
The cloud fixture's request count was unchanged across the denial (`before=1`, `after=1`; the
existing request is the app's pre-existing prewarm/health path, not a report dispatch), and the
report still rendered from the local fallback. The save path itself makes no model call.

## What is proven, and what is not

**Proven on the built application:** the reviewed report is saved through the existing artifact
service, with the reviewed content and captured provenance; it is a draft; it is reopened both from
the owning project's Work Products tab and from the existing Notebook workspace; it survives a
restart; a later save appends an immutable revision; an identical retry creates nothing; a changed
project does not rewrite history; a publication cannot be fabricated by a status write; the decoy
project is isolated; production is untouched. The printed "Generated" instant is the report's own
`generatedAt`, so Print and the saved revision name the same snapshot.

**Cross-process series identity (Rust, isolated on-disk SQLite):** two real connections race one
project + template key through `artifact_create`; exactly one insert wins and the loser is refused
by the in-transaction series check, leaving one artifact and one revision. The renderer then
re-reads the winner and resolves as `unchanged` or appends exactly one revision. Guard:
`commands::artifacts::tests::concurrent_creation_of_one_template_series_is_exactly_once` plus the
race cases in `weeklyReportArtifact.test.ts`.

The no-notebook path is now proven natively: a third project with
`project_get_linked_knowledge_bases → []` saves the reviewed report and reopens it from its own
Work Products tab.

**Not proven:** live-model quality (the provider is deterministic); installer/installed-app
behaviour (no installer was built in this run).

## Reproduce

```bash
node .e2e-tauri/one-atlas-durable-weekly-report.mjs
```

The harness refuses to launch without the disposable root/profile and the built application.
