# Unified JARVIS morning briefing — native UI acceptance and visual closeout

**Date:** 2026-11-03
**Status:** accepted, visually polished and committed locally. **No installer, installation, tag, deploy or push.**
**Branch:** `feat/atlas-b2-project-intelligence`
**Phase A HEAD:** `f83103c8c9d3d056e4c446a1584e688ea1e17922` — `docs(atlas): record external chat authority boundaries`
**Base:** `4a01a02ff9c994edb29fd9094159715ce55965b4` / tree `ee5ae911c3f857d75cdcd7ade704c555075a7cf7`
**Installed production:** v3.79.38-rc.1 — untouched.

## Closeout summary

- The Dashboard renders **exactly one** JARVIS briefing (`components/dashboard/MorningBriefingCard`).
  The legacy Markdown `MorningBriefBanner` and `aiMonitor.generateMorningBrief()` are gone.
- Final visual polish makes the **quiet day a brief, not a dashboard panel**: one compact status
  row instead of a section heading plus a bordered empty box, and one collapsed secondary line when
  today and correspondence are both genuinely empty.
- Measured on the built changed-source binary: quiet **237 px at 960, 245 px at 1280/1600**
  (pre-polish **336/344 px**); busy **542 px at 960, 550 px at 1280/1600** (pre-polish
  **566/574 px**, rows tightened with nothing hidden).
- Native WebView2 acceptance: **42/42** on an isolated synthetic root.
- Unit/regression batch: **158 tests / 11 files passed**; `tsc` 0; ESLint 0 errors.

### Correction to the first acceptance report

The original 39/39 report printed its **busy** measurements in the table titled "Rendered card
measurements" (566/574 px), which read as if the quiet card were also 566–574 px. The actual quiet
measurements recorded by that run were **336 px at 960 and 344 px at 1280/1600**. Quiet was still
taller than its content justified — a section heading, a 60 px bordered empty box, and two empty
labelled columns — so it was polished anyway. This report supersedes that presentation error.

## Build under test

| Field | Value |
|---|---|
| Binary | `src-tauri/target/x86_64-pc-windows-gnu/release/gunnars-notebook.exe` |
| Built | 2026-11-03 17:41 UTC, after every changed source file |
| Size | 28,323,740 bytes (no bundle) |
| SHA-256 | `291CBBB0FCF0868828F1537BDF1065EDC52F4B82E877C8E07F39F4E8B1826959` |
| Version | 3.79.38-rc.1 (version not bumped; no installer/release identity produced) |
| Build command | `tauri build --target x86_64-pc-windows-gnu --no-bundle` with `build.ps1`'s PATH/env (the bundled `build.ps1` would create an NSIS installer, which this task forbids) |

Isolation: a disposable root under `%TEMP%`, explicit `GUNNARS_DATA_DIR` +
`WEBVIEW2_USER_DATA_FOLDER`, fake local model on `127.0.0.1:18093`, launched through
`.e2e-tauri/lib/tauri-session.mjs` (the fail-closed launch guard). Production data/profile were not
read or written.

## Harness

`.e2e-tauri/morning-briefing-acceptance.mjs` — **42/42 checks passed**.

IPC was used only to seed synthetic rows and read them back. Every UI claim was asserted from the
rendered DOM and from PNG screenshots of the real WebView2 app.

### Seeded scenarios

| Scenario | Data |
|---|---|
| Quiet / empty portfolio | Fresh isolated database (0 projects, 0 tasks, 0 events) |
| Busy | 3 projects (one **Frozen**), 2 RFIs, 7 tasks (2 overdue, 2 in progress, upcoming, done, archived), 2 meetings today, 1 Mission `needs_attention` + 1 `active`, 1 trusted message with a pending proposal, 1 ambiguous message |
| Loading | 120 additional projects before remount, so the first-paint skeleton is observable |

### Checks (grouped)

**Exactly one briefing / no Markdown**
- one `[data-testid="morning-briefing"]` on the Dashboard
- no `## Morning Brief`, no `**Active Projects:**`, no raw Markdown on the page

**Quiet day**
- "Nothing needs your attention right now."
- empty portfolio prints one line ("No open projects or tasks.") and an honest empty-state hint, never a row of zeros
- **compact shape**: `data-quiet="true"`, a `briefing-quiet-status` row, **no** attention `<h3>`, and a `briefing-quiet-summary` line
- **meaningfully compact**: card height ≤ 320 px at 1280 (measured 245 px)
- "Proactive monitoring is off"
- greeting follows the local clock; date is day-first (`03.11.2026`)
- no model request during render
- no horizontal overflow at 960 / 1280 / 1600 px

**Busy day**
- **full hierarchy preserved**: `data-quiet="false"`, no compact status row, the "What needs you today" heading present
- both active overdue tasks named, count = 2
- the **Frozen** project's overdue task is absent
- Atlas responsibilities: 1 needs attention + "1 ongoing"
- proposed updates: RFI-101
- messages to classify: the ambiguous subject
- both meetings with times
- portfolio: 2 active projects · 4 open tasks · 2 in progress
- **Dashboard KPI "Active Tasks" (4) === briefing "open tasks" (4)**; "in progress" remains a separately-labelled status count
- no raw Markdown; no horizontal overflow at 960 / 1280 / 1600 px

**Interaction**
- overdue row → `#/tasks`
- "Open calendar" → `#/calendar`
- active-projects chip → `#/projects`
- dismiss hides the card; reload restores it (session-local, matching the deleted banner)

**Localization**
- Icelandic quiet and busy: greeting, empty line, overdue/responsibilities/proposals labels; no English fragments
- singular/plural copy verified in unit tests (`1 project email processed`, `1 project change detected`)

**Truthfulness / side effects**
- rendering wrote no rows (tasks 7→7, projects 3→3)
- rendering made **0 chat/model requests**; 6 llama.cpp `warmup` probes were observed and excluded by their exact shape (single user message "warmup", no system prompt)
- loading skeleton observed after 67 ms and never reads as an all-clear

## Visual polish applied in this closeout

Retained `MorningBriefingCard` as the single owner; only presentation changed. Data gathering,
navigation, localization, dismissal and JARVIS responsibilities are untouched.

Quiet day (no attention items):
- the "What needs you today" heading and the 60 px bordered empty box are replaced by **one compact
  emerald status row** (icon + "Nothing needs your attention right now." + the existing hint);
- the Today / Since-yesterday block collapses to **one line** (calendar icon + "No meetings today",
  clock icon + the existing "no new correspondence" sentence, and "Open calendar") **only** when both
  sources answered and both are genuinely empty;
- quiet vertical rhythm is `space-y-3.5` (busy keeps `space-y-5`).

Busy day:
- rows use `py-2` and `space-y-1.5` (was `py-2.5` / `space-y-2`);
- "Open calendar" sits next to the Today label instead of floating at the column edge;
- every attention row, count, meeting and responsibility remains visible; the card grows naturally.

A meeting or correspondence on an otherwise quiet day keeps the full labelled Today /
Since-yesterday block, so relevant information is never collapsed away.

## Rendered card measurements (final)

| Scenario | 960 px | 1280 px | 1600 px |
|---|---|---|---|
| Quiet (empty portfolio) — before | 336 px | 344 px | 344 px |
| **Quiet (empty portfolio) — final** | **237 px** | **245 px** | **245 px** |
| Busy — before | 566 px | 574 px | 574 px |
| **Busy — final** | **542 px** | **550 px** | **550 px** |

Card width follows the container (904 / 1224 / 1544 px); there is no horizontal overflow at any
width. The quiet card now sits above the KPI row on a 960 × 820 viewport.

## Screenshots (this directory)

The quiet scenario **is** the empty-portfolio scenario; `01-quiet-*` are therefore also the empty
portfolio evidence.

| File | Scenario |
|---|---|
| `01-quiet-en-960.png` | Quiet / empty portfolio, English, 960 px |
| `01-quiet-en-1280.png` | Quiet / empty portfolio, English, 1280 px |
| `01-quiet-en-1600.png` | Quiet / empty portfolio, English, 1600 px |
| `02-quiet-is-1280.png` | Quiet, Icelandic, 1280 px |
| `03-busy-en-960.png` | Busy, English, 960 px |
| `03-busy-en-1280.png` | Busy, English, 1280 px |
| `03-busy-en-1600.png` | Busy, English, 1600 px |
| `04-busy-is-1280.png` | Busy, Icelandic, 1280 px |
| `05-loading-1280.png` | First-paint loading skeleton, 1280 px |
| `native-morning-briefing.json` | Full check list, timings, hashes, quiet and busy measurements |
| `before-visual-polish/` | The pre-polish screenshots and JSON, preserved unchanged |

Visual inspection was performed on the final screenshots, full composition included: alignment,
wrapping, spacing, contrast, card height, duplicate content, no raw Markdown, no overlapping
controls, no truncated meeting/attention text that hides the count. Icelandic labels fit without
awkward wrapping at 1280.

## Unit / regression evidence

Executed in this closeout:

- `src/renderer/tests/morningBriefingCard.test.tsx` — 16/16 (greeting boundaries, quiet compact
  shape, collapsed empty secondary sections, meetings kept visible on a quiet day, empty portfolio
  with an honest hint, singular/plural copy, degraded ≠ all-clear, busy ranking and hierarchy,
  monitoring off/live, dismissal, IS/EN, disabled setting, Pulse retention)
- Affected-regression batch — **11 files / 158 tests passed**:
  `communicationIntelligence.e2e`, `i18nDiscipline`, `uiDiscipline`, `projectVisibility` (incl. the
  SHAPE guard), `settingsCoverage`, `aiStackAudit`, `atlasIdentityCoverage`, `sourceEncoding`,
  `atlasAutoPause`, `jarvisPhaseB`
- `npx tsc --noEmit` — 0 errors
- ESLint on every changed source/test file — 0 errors
- `npm run test:native-guard` was not needed (the launch guard is exercised by the harness itself)

The full repository unit suite was **not** run in this closeout; the focused batch above covers the
changed component and every guard that enumerates the Dashboard/proactive surfaces.

## Data and UX contracts preserved

- `buildMorningBriefing()` remains the primary data contract; no data logic changed.
- "Active tasks" (Dashboard KPI) and "open tasks" (briefing) both use `isOpenTask`.
- "In progress" remains `status === 'in-progress'` and is labelled separately.
- Pulse headlines remain visible; Missions and communication proposals remain attention items.
- Watches are not relabelled as urgent attention; monitoring OFF is stated truthfully.
- A failed read still suppresses the all-clear and offers Retry; a stale refresh says so.
- AI synthesis stays opt-in and local; rendering makes no model call and writes nothing.
- Frozen/Closed projects remain set aside through `rowsOnLiveProjects`.

## Documentation updated

- `AGENTS.md`, `CLAUDE.md`, `GEMINI.md` — the unified-briefing section now records the final quiet/busy
  behaviour, measured heights, 42/42 native evidence and the preserved pre-polish folder.
- `docs/ATLAS_RUNTIME_CURRENT_STATE.md` §36 — final density measurements, the measurement correction
  and the visual-polish subsection.
- This report.

Historical acceptance text and unrelated dirty documentation were preserved.

## Limitations (honest)

- **The degraded/unavailable-source banner and the failed-refresh stale notice were not captured
  natively.** Forcing an IPC read failure in the built application would need a production test hook,
  which was deliberately not added. They are driven through the real `degraded` contract in
  `morningBriefingCard.test.tsx`.
- The native loading evidence is a real first-paint skeleton, made observable by seeding 120
  projects; it is transient by design.
- The Dashboard still performs its own `project:list`/`task:list` reads alongside the briefing's.
  Consolidating them into one shared store is a larger refactor and remains a documented optimization
  opportunity.
- `aiMonitor.getAlerts()` has no UI caller (the background monitor still emits alerts and OS
  notifications); the accessor was left in place rather than widening this change.
- No live cloud provider was exercised: the briefing makes no cloud call, and the AI-Enhanced Brief
  remains opt-in and local-only.
- Busy-day height is content-driven. Four attention rows plus meetings and correspondence make a
  taller card than a quiet day by design; no urgent item was removed to shrink it.

## Verdict

`UNIFIED JARVIS BRIEFING CLOSED`
