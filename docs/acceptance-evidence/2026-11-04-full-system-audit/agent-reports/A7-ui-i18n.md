# A7 — UI, navigation, settings and localization (read-only source audit)

**Agent:** A7 · **Method:** source inspection at frozen HEAD. No rendering,
screenshot or test execution. **Lead-Architect spot-checks:** the nav/route map
and the `uiDiscipline` catch-body parser were re-read; A7-F4 is a real parser
defect.

## Verified structurally sound

- **Navigation:** `NAV_ITEMS` (`components/layout/navItems.ts:56-81`, 22 entries)
  feeds `Header`, `Layout` and `smartRouter`; every href has an `App.tsx` route
  (`App.tsx:468-497`); no duplicate href.
- **One morning briefing:** `MorningBriefBanner.tsx` is gone; `Dashboard.tsx:234`
  mounts only `MorningBriefingCard`; counts use `isOpenTask` /
  `rowsOnLiveProjects` (`communications/briefing.ts:22,129-137`).
- **Recent load-failure fixes present:** Settings spinner/error
  (`Settings.tsx:709-716,1145-1160`), RfiLog failure+Retry
  (`RfiLog.tsx:1173-1181`), AtlasMonitoringSetup loading/failed/empty
  (`AtlasMonitoringSetup.tsx:54,67-75,195-212`).
- **Dates/money:** no live `toLocaleDateString/TimeString/toLocaleString` call
  site found; the only `Intl.NumberFormat` outside formatters is the allowlisted
  AI billing module (`pricingConfig.ts:387`).
- **A11y basics:** `ui/switch.tsx:20-22` forwards `id`; lifecycle dialog is a
  sibling of the menu, outside the Card (`ProjectCard.tsx:276-298`); Radix
  empty-value guard exists (`uiDiscipline.test.ts:150-159`).

## Findings

| ID | Severity | Status | Summary | Key evidence |
|---|---|---|---|---|
| A7-F1 | P2 | VERIFIED (source) | A failed register read renders as "nothing recorded" (Email, Change Order, Transmittal, Notebook): catch logs only `console.error`, collection stays empty, empty-state renders. | `EmailRegister.tsx:152-172,452-459`; `ChangeOrderRegister.tsx:625-637,872-877`; `TransmittalRegister.tsx:783-787,1048-1053`; `Notebook.tsx:280-402` |
| A7-F2 | P2 | VERIFIED (source) | Risk Register has no load `try/catch` and no loading state; a rejected `risk:list` is an unhandled promise and the page reports no risks. | `RiskRegister.tsx:360-371,644-648` |
| A7-F3 | P3 | VERIFIED (source) | Project page reports "not found" when `project:get` failed (catch logs only). | `ProjectDetail.tsx:236-244,445-455` |
| A7-F4 | P2 | VERIFIED (source, Lead spot-check) | The `uiDiscipline` silent-catch guard is structurally vacuous: it starts scanning on the `} catch {` line, the leading `}` drives depth to −1 and the break fires immediately, so a `console.error`-only catch is never reported. This is why A7-F1 exists. | `tests/uiDiscipline.test.ts:102-134` |
| A7-F5 | P2 | VERIFIED (source) | Large visible components remain English-only or Icelandic-only: FinanceTracker, AtlasActivitySection, AtlasCommitmentsSection, JarvisWorkflowPanel, ApprovalCard, DigestModal, MeetingMinutesDialog, ChangeNotificationDialog, RfiNumberBackfillDialog; hardcoded English `aria-label`s; CoordinationRegister uses raw Icelandic literals instead of `t()`. | cited per component in the A7 report |
| A7-F6 | P3 | VERIFIED (source) | User-visible mojibake arrow in a Coordination toast (`â†’`); valid UTF-8 so `sourceEncoding` cannot catch it. | `CoordinationRegister.tsx:435` |
| A7-F7 | P3 | VERIFIED (source) | Note and time-entry writes (and meeting-intelligence note writes, photo records) do not emit `DATA_CHANGED_EVENT`, so sibling views show stale data until remount. | `noteDrafts.ts:144,156`; `Notes.tsx:239`; `MeetingIntelligence.tsx:915,1004`; `TimeTracker.tsx:132` |
| A7-F8 | P3 | SUSPECTED | `settingsCoverage` uses a substring match over the source; a key mentioned only in a comment satisfies it. `uiDiscipline` does not cover `window.confirm`, switch `id`, dialog-inside-menu. | `settingsCoverage.test.ts:38-47`; `uiDiscipline.test.ts` |
| A7-F9 | P3 | VERIFIED (doc drift) | `AiAuditPanel.tsx` does not exist (the header `AiActionsPanel` is the one surface) while AGENTS/CLAUDE say it is mounted; `ApprovalCard` still supports edit-before-approve for non-gated requests while a release note says it is retired. | `actionsUiDedup.test.tsx:212-218`; `ApprovalCard.tsx:64,187,230-232` |

## Area inventory (classification)

Dashboard OK structurally; Global Atlas/Notebook OK with consent bar/status and
JARVIS panel mounted; Project workspace lifecycle/a11y fixed but failure→"not
found"; RFI OK; Change Orders/Transmittals/Emails failure→empty; Risk no error
path; Submittal/Procurement/Coordination toast on failure but i18n gaps;
Tasks/Kanban toast on failure; Notes/Finance/Photos durable but no change event;
Memory error surfaced then empty; Settings six tabs, spinner/error fixed, model
picker and consent status wired; import/export reports imported/skipped/failed;
Telegram settings present with error toasts.

## Not verified

Actual rendering, focus traps, keyboard order, pixel-level responsive behaviour,
EN/IS key resolution (guard not run by this agent), and every guard suite. No
screenshot was produced for this audit. Pre-existing screenshot folders under
`docs/acceptance-evidence/` are prior artefacts, not evidence for this pass.
