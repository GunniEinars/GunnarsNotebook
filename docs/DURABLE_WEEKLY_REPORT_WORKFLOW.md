# Durable Weekly Report Workflow

**Status:** implemented in the development tree (uncommitted) — builder acceptance. It connects the
existing Weekly Status Report to the existing work-product (artifact) domain. No report table,
generator, file store, agent, evidence collector or approval framework was added.

## The contract

A user can:

1. open a project;
2. generate a weekly report in the existing **Status Update** dialog;
3. review exactly that report (the five parsed sections plus the app-owned Recorded Decisions
   section);
4. choose **Save to Work Products**;
5. find it later in the existing **Work Products** workspace — either the project's own
   **Work Products** tab (no Notebook required) or **Notebook → Work Products**;
6. reopen the same report after a restart;
7. inspect its provenance in the workspace's Sources drawer;
8. generate and save again to append a **new revision** when the project has changed;
9. tell a saved draft from a formally published document (this path never publishes).

The saved revision is the snapshot the user reviewed. It is **not** a new model generation, and
saving never publishes.

## What is reused

| Concern | Existing owner |
|---|---|
| Report content | `lib/weeklyStatusService.ts` (`generateWeeklyStatus`) |
| Report presentation (screen/Copy/Print) | `lib/weeklyReportPresentation.ts` |
| Work-product content, revisions, read-back | `lib/artifacts/service.ts` (`artifactService.create/getDocument/revise/list`) |
| Artifact blocks and validation | `lib/artifacts/blocks.ts` (`validateBlocks`) |
| Source manifest | the existing revision `sourceManifest` field; `SourceManifestEntry` in `artifacts/service.ts` |
| Project lifecycle / write authority | `lib/projectAuthority.ts` (`resolveProjectWriteAuthority`) |
| Workspace / revision history / Sources drawer | `components/artifacts/ArtifactWorkspace.tsx` |
| Publication | the existing publication path; **not invoked by this workflow** |
| Cloud consent | the existing `featureCloudConsent` seam used by report generation; the save path makes no model call |

The only new module is `lib/weeklyReportArtifact.ts` — a deterministic connector, not an engine.

## Identity, snapshot and revisions

- `WeeklyStatusReport` gained `projectId` and `sources`. `sources` is the **canonical set of rows
  the snapshot actually put in front of the model** — the exact report slices, not the whole
  register — captured during the same read that builds the prompt. It is not re-read at save time.
- The artifact series is identified by a stored `templateKey`:
  `weekly_status_v1:<projectId>:<periodStart>:<periodEnd>`. A first save creates the artifact; a
  later save for the same project and period **revises the same artifact**. A new week is a new
  series.
- The save builds the document from the report object, validates it with the existing block
  validator, writes it with `artifactService.create` / `revise`, and reads it back. Success is only
  reported when the stored blocks and manifest are content-identical to what was submitted.
- A revision is an immutable snapshot. Changing a task or a decision note does **not** change a
  saved revision; the next explicit save appends a new revision with a compare-and-swap base
  (`baseRevisionId`). Revision 1 remains readable.
- A retry of the same snapshot is **unchanged** (content and manifest signatures match), so no
  second artifact and no duplicate revision is created. The UI also holds a synchronous in-flight
  guard, but that guard is **not** the identity authority.
- **Series identity is database-authoritative.** `artifact_create` checks the project + non-empty
  `templateKey` inside the same `BEGIN IMMEDIATE` transaction as the two inserts. Two app
  processes that both saw an empty series cannot both create it: the second transaction waits for
  the write lock, sees the committed row and is refused. The renderer then re-reads the series and
  continues through the same compare/revise path — identical → `unchanged`, different → exactly
  one new revision. A stale `baseRevisionId` is still refused by the existing compare-and-swap.
- The previous revision's source manifest is never rewritten. A historical report continues to cite
  the rows it was generated from, even if those rows are later renamed or completed.
- The printed document's "Generated" line is `report.generatedAt`, the same instant recorded on the
  saved revision; Copy, Print and the saved artifact therefore name one snapshot, not the moment a
  button was pressed.

## Truthful state

- The artifact is created as **draft**. This workflow never creates an `artifact_publications` row
  and never calls `publish_artifact`. A saved report is not a published document.
- A frozen, closed, finished or unrecognised project is refused by the same
  `resolveProjectWriteAuthority` gate every project write uses. The report dialog's project must
  match `report.projectId`; a mismatch is refused before any read or write.
- A failed project read during generation is a named `sourceReadFailures` entry, disclosed in the
  prompt and in the screen/Copy/Print. A failed note read is `decisionsState: 'failed'`. Neither is
  rendered as an empty register.
- Decision notes are identified by the ONE classifier (`projectNotes.isDecisionNote`, the
  `Ákvörðun:` / `Decision:` marker). Ordinary and proposal notes are not promoted. A recorded
  decision is a saved project note, never a formal approval; no approver or decision date is
  invented by the application.
- The manifest marks a note as `project_evidence` / `reported_information`; application rows are
  `application_state` / `canonical_application_state`. The project row is included.

## Deliberate limits

- There is no automatic save and no automatic publication.
- Saving a report does not create tasks or modify any register. Actions in the report are prose.
- A weekly report is per project and per reporting period; the series identity is the template key.
- If more than one artifact with the same series key exists (e.g. an older manual artifact given the
  same key), the save refuses instead of guessing. Archived series are refused rather than revived.
- The artifact workspace is reachable from the owning **project's Work Products tab** and from the
  existing **Notebook → Work Products** workspace. A project with no linked notebook is fully
  supported: the tab lists the project's own artifacts by project ownership, never by notebook.
- A concurrent different snapshot appends one revision and a concurrent stale edit is refused
  rather than merged; the user retries explicitly. There is no multi-version merge and no new lock
  framework.

## Evidence

Focused Node suites drive the real service, the real dialog, the real connector with a mocked
artifact store, and the real cloud-consent seam. Native acceptance runs the changed-source built
application against an isolated database/profile and a deterministic provider:
`.e2e-tauri/one-atlas-durable-weekly-report.mjs` **30/30** on binary
`D9ED73854CBE3BEBA9FD80331DDEEAC243D123730BB435FB130912317D09EEFE` — saved, reopened in the real
project Work Products tab AND the Notebook workspace, restarted, revised, idempotent on retry,
never published, decoy isolated, and a project with NO linked notebook saves and reopens its report
from its own tab; production byte-identical. Full evidence:
`docs/acceptance-evidence/2026-11-06-durable-weekly-report/REPORT.md`.
