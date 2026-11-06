# Unified Project Reporting — recorded decisions in the weekly status report and a durable report artifact

**Date:** 2026-11-06
**Scope:** Part B of the Durable Project Intelligence closeout.
**Status:** builder acceptance, development tree, uncommitted. No installer, installation, push,
tag or production write.

## 1. The gap that was real

Part A made a recorded decision (`Ákvörðun: …` / `Decision: …` project NOTE) reach the deterministic
briefing and the artifact/report evidence bundle. It deliberately did **not** touch the existing
weekly-status service: `generateWeeklyStatus` read tasks, RFIs, change orders, transmittals, risks
and events, and no notes at all. A saved decision therefore could not appear in a client weekly
status report, even though the register and the briefing held it.

This was a `CONNECT`, not a new report engine:

- **Reused** `projectNotes.ts` (`isDecisionNote`, `noteTitle`, `noteExcerpt`, `noteProjectId`,
  `noteUpdatedAt`) — the ONE conservative classifier.
- **Reused** `ipc.note.list` / `note_list` — the ONE note command.
- **Extended** `weeklyStatusService.generateWeeklyStatus` with one deterministic read and one
  prompt block, plus a `recordedDecisions` field on the existing `WeeklyStatusReport`.
- **Extended** the existing `WeeklyStatusDialog` with an app-owned Recorded Decisions section in
  the screen, the copy text and the print HTML. The section is read from the report object, not
  parsed from the model's prose.
- **No** new table, agent, memory store, evidence store, report generator or route.

The artifact path needed no change: Part A's `note` evidence source already reaches the
`weekly_report` profile, and this run proved the revision manifest cites the decision note.

## 2. What the weekly status report now does

`generateWeeklyStatus` reads the project's notes through the existing command and applies the ONE
classifier:

- a note whose title begins `Ákvörðun:` / `Decision:` is a **recorded decision**;
- an ordinary note is never promoted;
- a proposal-shaped note (`Tillaga: …`, no marker) is never promoted;
- another project's decision never enters the prompt (SQL filter plus a row-level project check);
- a **failed** note read is `decisionsState: 'failed'` and the prompt forbids an absence claim;
- an **empty** read says the record is empty, not that nothing was decided;
- the model is told explicitly that recorded decisions are already made, NOT formal approvals, and
  must not invent an approver or a date;
- the dialog and the copied/printed report carry the decision from the live row (title, excerpt and
  the durable id in the data), while the model's own "Decisions Needed" section remains separate.

## 2b. Review correction (2026-11-06 closeout)

The closeout review found two real defects in the increment, both now corrected and guarded:

- **Copy emitted the raw model markdown.** The dialog displayed the five parsed sections plus the
  app-owned Recorded Decisions section, but Copy wrote `report.rawMarkdown` — the model's whole
  reply. A model that wrote its own `## Recorded Decisions` (or any extra section) put text on the
  clipboard that was never on screen, including beside the app-owned section. Copy and Print now
  both come from `weeklyReportPresentation.ts`, which builds only the displayed sections and the
  live note read. `rawMarkdown` remains on the report for compatibility but is not a user-facing
  surface.
- **Print dropped every paragraph.** The print builder collected paragraphs with
  `line.startsWith('<p>')` while emitting `<p style="…">`, so every non-bullet paragraph — the
  Summary and Decisions Needed text among them — was silently absent from the printed client
  report. It now matches the tag name. The new presentation test fails on the old shape.
- **A failed register read was rendered as an empty register.** The snapshot used
  `.catch(() => [])` for tasks, RFIs, change orders, transmittals, risks and calendar items, so a
  database failure produced a confident “nothing this week”. Each read now carries a named
  `sourceReadFailures` entry; the prompt forbids an absence claim, and the dialog, Copy and Print
  disclose that the report may be incomplete. Absence is only claimed after a successful read.

Guards: `weeklyReportPresentation.test.ts` (Copy/Print use the displayed sections and the live
decision, never a forged model section; escaping; incomplete disclosure) and
`weeklyStatusDialog.test.tsx` (the real dialog renders, copies and prints the same report), plus
the extended `weeklyStatusDecisions.test.ts` (a failed task read is a named failure and the prompt
says so).

## 3. Native acceptance

**Harness:** `.e2e-tauri/one-atlas-weekly-decision-report.mjs`
**Binary:** unbundled changed-source release build SHA-256
`E521837D4FF631A71E8EFAD52EF334F7B40F6D66B3D97B01922AFFD79DD77784` (28,686,392 bytes), built from
the reviewed source that contains the closeout corrections below.
**Result:** **22/22 checks PASS.** Evidence: `weekly-report-report.json` beside this file.

Focused Node suite at the same source: `weeklyStatusDecisions` + `weeklyReportPresentation` +
`weeklyStatusDialog` + `projectNoteEvidence` = **24/24** (the dialog test drives the real
screen/Copy/Print; the service test drives the real snapshot read). `tsc` 0 errors.

Isolated disposable data root and WebView2 profile (`GUNNARS_DATA_DIR`, `WEBVIEW2_USER_DATA_FOLDER`),
`GNN_LLAMA_BASE_URL` pointing at the deterministic `fake-model-server.mjs`. The real production data
root and profile were hashed before and after and are byte-identical (`dataChanged:false`,
`localChanged:false`).

Seeded: `Synthetic Weekly Project` and `Synthetic Weekly Decoy`; each with an open task, a completed
task, an open risk, an RFI awaiting a response, one decision note, one ordinary note and one
proposal-shaped note.

| Stage | Result |
|---|---|
| Fresh chat briefing from durable records | decision note + its id, ordinary/proposal not promoted, **zero** provider requests |
| Status Update → Generate (local fixture) | model shown the decision (+ open task, risk, RFI), other project and ordinary/proposal notes absent, dialog renders Recorded Decisions, real report sections rendered, no register/note write |
| Process restart → regenerate | same decision, same project scope |
| Weekly-report **artifact** through chat (cloud fixture) | real consent prompt answered through the real button; the dispatch count was **0 before and 0 while the prompt was open** (approval precedes dispatch); exactly one `weekly_report`; no duplicate |
| Artifact revision | source manifest cites `{sourceType:'note', sourceId:<decision note>}`; body carries the recorded decision |
| Restart → re-open artifact | artifact, body and decision provenance persist; source note still retrievable by id |
| Final counts | task/risk/RFI/note counts unchanged from seeding; one artifact |

The artifact stage runs on a deterministic **cloud** fixture because artifact grounding is
deliberately cloud-only (`wantsGrounding = useCloud && …`); the local 4B is not an authoring model.
The weekly-status stage runs on the local fixture, so the two surfaces are proven without conflating
them. No live model was used; this is fixture evidence, not model-quality evidence.

## 4. What is deliberately unchanged

- The existing weekly-status prompt/section structure, the provider routing and the cloud-consent
  contract.
- `create_artifact` / `publish_artifact` authority, approval and lifecycle gates.
- No decision register; a decision is still a saved project note, not a formal approval (ADR-01
  remains a proposal).
- The hand-over PDF already lists notes ("Key notes & decisions"); it was not changed.

## 5. Limitations

- Fixture model only; no live DeepSeek/Gemini run in this increment.
- The weekly status report is rendered in the dialog and its Print/Copy actions; it does not write a
  file by itself. The durable file path is the work-product artifact, whose revision is proven here.
- Title-marker classification is conservative; a decision written without the marker is an ordinary
  note.
- The decision list is bounded (8 in the weekly prompt) after decision-first ordering; the briefing
  reports the full totals separately.
- The artifact manifest lists every note that was shown (including ordinary/proposal notes) as
  provenance; the app-owned weekly section and the model body present only the marked decision.
