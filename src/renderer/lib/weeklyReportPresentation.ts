/**
 * App-owned presentation for the weekly status report.
 *
 * The SCREEN, the copied text and the printed document must all show the same
 * thing: the five parsed model sections plus the Recorded Decisions section the
 * application read from the project's notes. `rawMarkdown` is never used to
 * build a user-facing surface — a model that writes its own "Recorded
 * Decisions" heading must not be able to put words into that section.
 */

import { esc } from './exportUtils';
import { formatDateLong, formatDateTime } from './dateFormat';
import type { StatusReportLanguage, WeeklyStatusReport } from './weeklyStatusService';
import { weeklySourceLabel } from './weeklyReportSources';

export const WEEKLY_SECTION_LABELS: Record<
  StatusReportLanguage,
  {
    summary: string;
    progress: string;
    inProgress: string;
    decisions: string;
    coming: string;
    period: string;
    generated: string;
    recorded: string;
    recordedFailed: string;
    recordedNone: string;
    recordedNote: string;
    reportTitle: string;
    incomplete: (sources: string) => string;
  }
> = {
  en: {
    summary: 'Summary',
    progress: 'Progress This Week',
    inProgress: 'In Progress',
    decisions: 'Decisions Needed',
    coming: 'Coming Next',
    period: 'Report period',
    generated: 'Generated',
    recorded: 'Recorded Decisions',
    recordedFailed:
      'The project notes could not be read, so this report cannot say whether a decision is recorded.',
    recordedNone:
      'No project note carries the decision marker. This is not a claim that no decision was made.',
    recordedNote: 'Recorded decisions are saved project notes, not formal approvals.',
    reportTitle: 'Weekly Status Report',
    incomplete: (sources) =>
      `Some project records could not be read when this report was generated: ${sources}. This report may be incomplete.`,
  },
  is: {
    summary: 'Samantekt',
    progress: 'Framfarir þessa viku',
    inProgress: 'Í vinnslu',
    decisions: 'Ákvarðanir sem þarf að taka',
    coming: 'Næstu skref',
    period: 'Tímabil',
    generated: 'Búið til',
    recorded: 'Skráðar ákvarðanir',
    recordedFailed:
      'Ekki tókst að lesa verkefnisnóturnar, svo skýrslan getur ekki sagt hvort ákvörðun er skráð.',
    recordedNone:
      'Engin verkefnisnóta ber ákvörðunarmerkið. Þetta er ekki fullyrðing um að engin ákvörðun hafi verið tekin.',
    recordedNote: 'Skráðar ákvarðanir eru vistaðar verkefnisnótur, ekki formlegar samþykktir.',
    reportTitle: 'Vikuleg stöðuskýrsla',
    incomplete: (sources) =>
      `Ekki tókst að lesa hluta verkefnagagnanna þegar skýrslan var búin til: ${sources}. Skýrslan gæti verið ófullnægjandi.`,
  },
};

/** The five model-authored sections, in the order the screen shows them, non-empty only. */
export function weeklyReportSectionEntries(
  report: WeeklyStatusReport,
  language: StatusReportLanguage = report.language
): Array<{ title: string; content: string }> {
  const labels = WEEKLY_SECTION_LABELS[language];
  return [
    { title: labels.summary, content: report.sections.summary },
    { title: labels.progress, content: report.sections.progressThisWeek },
    { title: labels.inProgress, content: report.sections.inProgress },
    { title: labels.decisions, content: report.sections.decisionsNeeded },
    { title: labels.coming, content: report.sections.comingNext },
  ].filter((entry) => Boolean(entry.content?.trim()));
}

/**
 * The Recorded Decisions section as text. It comes from the report's own note
 * read, never from the model's prose. Failure and emptiness stay distinct.
 */
export function weeklyReportRecordedText(
  report: WeeklyStatusReport,
  language: StatusReportLanguage = report.language
): string {
  const labels = WEEKLY_SECTION_LABELS[language];
  if (report.decisionsState === 'failed') return labels.recordedFailed;
  if (report.recordedDecisions.length === 0) return labels.recordedNone;
  return report.recordedDecisions
    .map((decision) => `- ${decision.title}${decision.excerpt ? ` — ${decision.excerpt}` : ''}`)
    .join('\n');
}

/** A failed source read is disclosed; it is never allowed to read as an empty register. */
export function weeklyReportIncompleteText(
  report: WeeklyStatusReport,
  language: StatusReportLanguage = report.language
): string {
  if (report.sourceReadFailures.length === 0) return '';
  const sources = report.sourceReadFailures
    .map((failure) => weeklySourceLabel(failure.source, language))
    .join(', ');
  return WEEKLY_SECTION_LABELS[language].incomplete(sources);
}

/** The text the Copy action puts on the clipboard — the displayed report, nothing else. */
export function weeklyReportCopyText(report: WeeklyStatusReport, projectName: string): string {
  const labels = WEEKLY_SECTION_LABELS[report.language];
  const incomplete = weeklyReportIncompleteText(report, report.language);
  const sections = weeklyReportSectionEntries(report, report.language).map(
    (entry) => `${entry.title}:\n${entry.content}`
  );
  return [
    `${projectName} — ${labels.reportTitle}`,
    `${labels.period}: ${formatDateLong(report.periodStart, report.language)} – ${formatDateLong(
      report.periodEnd,
      report.language
    )}`,
    ...(incomplete ? ['', incomplete] : []),
    '',
    ...sections,
    '',
    `${labels.recorded}:`,
    weeklyReportRecordedText(report, report.language),
    labels.recordedNote,
  ]
    .filter((line, index, all) => !(line === '' && all[index - 1] === ''))
    .join('\n');
}

/** The complete HTML document handed to `printHtmlReport`. */
export function weeklyReportPrintHtml(report: WeeklyStatusReport, projectName: string): string {
  const labels = WEEKLY_SECTION_LABELS[report.language];
  // The report's OWN generation instant, never the moment Print was pressed.
  // The saved revision records `formatDateTime(report.generatedAt)`, so the
  // printed document and the durable snapshot must name the same moment.
  const generated = formatDateTime(report.generatedAt);
  const incomplete = weeklyReportIncompleteText(report, report.language);

  const section = (title: string, content: string) => {
    if (!content?.trim()) return '';
    // `esc` on every line: this section is MODEL-GENERATED prose about the
    // project, and it lands in a print document. Escaping keeps a `<` or an
    // `&` from being interpreted as markup (and the sink refuses executable
    // markup outright — see exportUtils).
    const lines = content
      .split('\n')
      .filter(Boolean)
      .map((line) => {
        const isBullet = /^[-•*]\s/.test(line);
        const text = esc(isBullet ? line.replace(/^[-•*]\s*/, '') : line);
        return isBullet ? `<li>${text}</li>` : `<p style="margin:0 0 4px">${text}</p>`;
      });
    const listItems = lines.filter((l) => l.startsWith('<li>'));
    // A paragraph carries inline styles (`<p style="…">`), so the test must be
    // the tag name, not the exact `<p>` token. The previous `<p>` test dropped
    // EVERY paragraph from the printed report — a client PDF with no Summary.
    const paras = lines.filter((l) => l.startsWith('<p'));
    return `<div style="margin-bottom:16px">
        <h3 style="font-size:10pt;font-weight:700;color:#0f172a;margin:0 0 6px;border-bottom:1px solid #e2e8f0;padding-bottom:4px">${esc(title)}</h3>
        ${paras.join('')}
        ${listItems.length ? `<ul style="margin:0;padding-left:16px;color:#334155">${listItems.join('')}</ul>` : ''}
      </div>`;
  };

  const warning = incomplete
    ? `<div style="margin-bottom:14px;padding:8px 10px;border:1px solid #f59e0b;background:#fffbeb;color:#92400e;font-size:8.5pt">${esc(
        incomplete
      )}</div>`
    : '';

  return `<!DOCTYPE html><html><head><meta charset="UTF-8">
<style>*{box-sizing:border-box;margin:0;padding:0}
@page{size:A4;margin:0}
body{margin:16mm;font-family:'Segoe UI',Arial,sans-serif;font-size:9.5pt;color:#1e293b}
.header{border-bottom:2px solid #0f172a;padding-bottom:10px;margin-bottom:18px}
.title{font-size:18pt;font-weight:800;color:#0f172a}
.sub{color:#64748b;margin-top:3px}
.meta{color:#94a3b8;font-size:8pt;text-align:right}
.footer{margin-top:20px;padding-top:8px;border-top:1px solid #e2e8f0;display:flex;justify-content:space-between;font-size:7.5pt;color:#94a3b8}
@media print{body{-webkit-print-color-adjust:exact;print-color-adjust:exact}}
</style></head><body>
<div class="header">
  <div style="display:flex;justify-content:space-between;align-items:flex-start">
    <div><div class="title">${esc(projectName)}</div>
    <div class="sub">${labels.period}: ${formatDateLong(report.periodStart, report.language)} – ${formatDateLong(
      report.periodEnd,
      report.language
    )}</div></div>
    <div class="meta">${labels.generated} ${esc(generated)}</div>
  </div>
</div>
${warning}
${section(labels.summary, report.sections.summary)}
${section(labels.progress, report.sections.progressThisWeek)}
${section(labels.inProgress, report.sections.inProgress)}
${section(labels.decisions, report.sections.decisionsNeeded)}
${section(labels.coming, report.sections.comingNext)}
${section(labels.recorded, `${weeklyReportRecordedText(report, report.language)}\n${labels.recordedNote}`)}
<div class="footer"><span>GunnarsNotebook · ${labels.reportTitle}</span><span>${esc(projectName)}</span></div>
</body></html>`;
}
