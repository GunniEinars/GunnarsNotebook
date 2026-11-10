# ONE ATLAS — Unified Experience closeout (2026-11-10)

Status: **builder acceptance and release-candidate preparation. This is not an independent review
and not a production upgrade.** Installed production remains **3.79.41-rc.1** and was not launched,
replaced or modified. The candidate is **3.79.42-rc.1**; its installer was never executed (no
disposable Windows environment — see the RC manifest).

## 1. The first-turn meeting-link failure — root cause and fix

**Root cause (proven from the live runs and the code):** the application capability was complete —
`attach_meeting_minutes` existed, was advertised, was gated, had a chat grant and a project-proof
resolver — but the turn depended on the MODEL choosing that tool. On four fresh live DeepSeek Direct
runs before the fix, the first turn completed only **1 of 4** times: the model listed notebooks and
meetings (or answered with a listing) and wrote nothing. This was a tool-choice reliability defect,
not a missing capability, missing authority, missing project context or a storage defect.

**Fix:** `atlasRuntime/meetingSourceRoute.ts` + a controller route. When the operator's own
instruction carries an attach verb, a meeting/minutes noun and a document/source object, the app:

- reads EVERY Notebook linked to the established project and that project's meetings;
- performs the link when the source document and the meeting each resolve **uniquely**;
- asks a focused question when two documents or two equally good meetings exist;
- refuses a meeting named from another project;
- returns the existing association on a repeat;
- executes through the SAME `attach_meeting_minutes` handler, chat grant, lifecycle gate and
  read-back — no byte copy, no re-ingestion, no second planner.

**Live first-turn result after the fix: 4/4 fresh, isolated, live DeepSeek Direct conversations.**
Each run provisioned a new synthetic database and WebView2 profile, uploaded one real DOCX meeting
document and created one calendar meeting, then sent the natural Icelandic request exactly once.
The first turn linked the EXISTING document, made **zero provider requests** (deterministic), and
the repeat was idempotent.

| Run | First turn linked | Provider requests, first turn | App checks | Verdict |
|---|---|---|---|---|
| 1 | yes | 0 | 39/39 | accepted |
| 2 | yes | 0 | 39/39 | accepted |
| 3 | yes | 0 | 39/39 | accepted |
| 4 | yes | 0 | 38/39 | NEEDS CORRECTION — one **unrelated later-turn** provider check: a local `qwen3.5:4b` fallback answered a turn where the harness requires a cloud fallback recipient. The meeting link itself and every meeting-source assertion passed. |

Evidence: `docs/acceptance-evidence/2026-11-09-meeting-source-live/live-deepseek-run{1..4}.json`.
The earlier UE report (1 of 4 eventual-completion runs) is superseded for this specific defect.

Guards: `meetingSourceRoute.test.ts` (classifier + matching), `meetingSourceController.test.ts`
(the real controller/executor: first-turn link with zero model calls, idempotent repeat, two-document
ambiguity, foreign-project refusal). The live harness's first turn is a HARD check again — a listing
is not acceptance.

## 2. Genuine cloud-first behaviour across pages

| Entry point | Result | Evidence |
|---|---|---|
| **Project Detail Atlas** (project-scoped chat) | **LIVE, ACCEPTED** — the four meeting-source runs above drive the project page's chat through the real consent prompt and the configured DeepSeek Direct route. Project context, grant, canonical link, read-back, restart persistence and operator-visible result all passed. | `live-deepseek-run*.json` |
| **Notebook Atlas dock, two linked folders** | **LIVE, ACCEPTED WITH MODEL-QUALITY GAPS** — 35/35 application checks, 0 failures; both linked Notebook folders cited in the applied plan (one update, one new task, no duplicate). The model failed to propose on the first leg and one claim was corrected by the app; the follow-up applied the reviewed plan. This is the app's real multi-folder retrieval, not a fixture. | `docs/acceptance-evidence/2026-11-09-notebook-reconciliation/live-deepseek-reconciliation.json` |
| **Dashboard Atlas entry** | **NOT RUN live in this closeout.** The unified Dashboard briefing and the single Atlas panel are fixture/UI-verified; no live cloud request from the Dashboard was exercised. | `atlas-one-dock.mjs` (UI), not cloud |
| **Calendar meeting entry** | **NOT RUN live in this closeout.** The calendar sense is unit/evidence verified and the meeting-source live run creates and reads a real calendar meeting, but no live cloud turn was issued FROM the Calendar meeting entry. | meeting-source live setup + `calendarSense` tests |

The folder-specific restriction was exercised live by the one-dock fixture (project / folder /
selected-documents controls and a two-folder query). A live **cloud** folder-restricted turn was
**not** run; the live multi-folder turn used the project-level scope.

## 3. The actual user experience

- **One primary Atlas assistant:** the project page, Notebook and Dashboard share the ONE controller,
  executor and prompt assembly. `atlas-one-dock.mjs` was re-run **on the production release binary**
  (`GNN_ONE_DOCK_APP_EXE=<release exe>`, production-default mode) and passed **60/60**: one visible
  dock/surface, notebook + project context, durable and document history, 1366×768 and 1920×1080
  geometry, resize/collapse/reopen, Stop and cancellation, duplicate-turn protection, the one-shot
  operation, two indexed folders, and the **project / folder / selected-documents source-scope
  controls with a live two-folder query**. The earlier 48/48 failure was a **stale debug binary**
  (the harness defaults to `target/.../debug`); re-running against the production release binary
  removes that false negative. This is a fixture-model UI acceptance, not a cloud model-quality
  claim.
- **Context and history:** project-scoped and portfolio histories remain separate; the project chat
  keeps its conversation across navigation and restart (meeting-source run 1 restart). The Notebook
  dock keeps its Notebook conversation; the reconciliation run used that surface.
- **Clear/Stop:** covered by the existing `atlasAutoPause`/cancellation and chat tests; not
  re-exercised natively in this closeout.
- **Citations and completion cards:** the live Notebook reconciliation and meeting runs display the
  app-owned result and citation metadata; the verified-confirmation path is unchanged.
- **The earlier unsolicited-chat incident remains origin-unresolved.** Nothing in this closeout
  claims its cause was found or fixed. It is not reproduced by any of these runs.

## 4. Cloud vs local model calls (recorded)

- **DeepSeek Direct `deepseek-flash`**: **24** requests across the four meeting-source runs and **4**
  in the Notebook reconciliation run (28 total). Meeting-source ledger rows per run: 6 / 7 / 8 / 10,
  with 5 / 5 / 7 / 7 DeepSeek and one `local`/`llamacpp` row in each (run 4’s `llamacpp` answer is
  the one recorded provider-policy failure).
- **Local text model**: one confirmed `llamacpp` fallback on meeting-source run 4; the `local` rows
  are recorded but the report carries no model name, so they are not counted as cloud success and
  not claimed as a cloud request.
- **No model**: the deterministic meeting-source first turn (4/4) and the deterministic PDF
  annotation route (native 21/21). The PDF file worker (PyMuPDF) is deterministic local processing,
  not a local assistant model.

## 5. Git and release candidate

- **Feature commit:** `9d506c53fe1c99dd8c6a375197157a4b8630d730` — one Atlas surface/context,
  multi-folder retrieval, first-turn meeting link, keyword punctuation.
- **Version commit / HEAD:** `4dafd5f5b3d2e3b556f6409c684c161e56ce59d9`, tree
  `a618a1d4af6f84c2ca2679027328731eb11f45eb` — all five version owners at `3.79.42-rc.1`.
- **Release candidate:** standalone executable 28,777,841 bytes, SHA-256
  `E4F17F1E…470FA0`; NSIS installer 10,005,754 bytes, SHA-256 `D2A97D4F…937F5A`; NotSigned;
  schema 45; **installer execution NOT RUN** (no disposable Windows environment). Full manifest:
  `release-archive/v3.79.42-rc.1/RELEASE_CANDIDATE_MANIFEST.md`.
- **Production preservation:** the installed `3.79.41-rc.1` was not installed over, launched or
  modified; the live database is byte-identical before and after the live file acceptance (the
  meeting-source and reconciliation runs use isolated roots).

## 6. Remaining limitations

- Dashboard and Calendar **cloud entry points** are not live-verified in this closeout.
- The one-dock UI acceptance uses a localhost fixture model by design; it proves UI, history,
  scope controls and cancellation, not cloud model quality.
- Meeting Minutes cloud review is still single-source.
- The historical U+000C fixture failure in
  `docs/acceptance-evidence/2026-11-04-full-system-audit/` is unchanged and separately identified;
  it is not a product failure.
- The uncommitted professional file-tool increment is **not** in `3.79.42-rc.1`.
