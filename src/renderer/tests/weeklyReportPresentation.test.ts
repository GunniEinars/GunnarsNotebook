/**
 * Print and Copy must show the DISPLAYED report, and the application-owned
 * Recorded Decisions section must not be forgeable by model prose.
 *
 * The dialog renders five parsed sections plus a decision section read from the
 * project's notes. `rawMarkdown` is the model's whole reply and is deliberately
 * not a source for either action: a model that writes its own
 * `## Recorded Decisions` block must not put words into the section the app owns.
 */
import { describe, expect, it } from 'vitest';
import { formatDateTime } from '../lib/dateFormat';
import type { WeeklyStatusReport } from '../lib/weeklyStatusService';
import {
  weeklyReportCopyText,
  weeklyReportPrintHtml,
  weeklyReportRecordedText,
} from '../lib/weeklyReportPresentation';

function report(overrides: Partial<WeeklyStatusReport> = {}): WeeklyStatusReport {
  return {
    language: 'en',
    projectId: 'project-1',
    projectName: 'Synthetic Project',
    periodStart: '2026-10-30',
    periodEnd: '2026-11-06',
    sections: {
      summary: 'The project is on track.',
      progressThisWeek: '- Foundation completed.',
      inProgress: '- Structural design under way.',
      decisionsNeeded: 'No decisions pending.',
      comingNext: '- Publish the package.',
    },
    recordedDecisions: [
      {
        id: 'note-decision',
        title: 'Decision: BREEAM Excellent',
        excerpt: 'BREEAM Excellent will be used.',
        updatedAt: 1,
      },
    ],
    decisionsState: 'read',
    sourceReadFailures: [],
    sources: [],
    generatedAt: 1,
    rawMarkdown: [
      '## Summary',
      'The project is on track.',
      '## Progress This Week',
      '- Foundation completed.',
      '## In Progress',
      '- Structural design under way.',
      '## Decisions Needed',
      'No decisions pending.',
      '## Coming Next',
      '- Publish the package.',
      '## Recorded Decisions',
      '- APPROVED by the board on 1 May.',
    ].join('\n'),
    ...overrides,
  };
}

describe('weekly report Copy', () => {
  it('copies the displayed sections and the app-owned decision, never the raw model section', () => {
    const text = weeklyReportCopyText(report(), 'Synthetic Project');
    expect(text).toContain('Summary:');
    expect(text).toContain('Decision: BREEAM Excellent');
    expect(text).toContain('Recorded decisions are saved project notes, not formal approvals.');
    expect(text).not.toContain('APPROVED by the board');
    expect(text).not.toContain('## Recorded Decisions');
    expect(text).not.toContain('## Summary');
  });

  it('states a failed note read as a failure, not as an empty record', () => {
    const text = weeklyReportCopyText(
      report({ decisionsState: 'failed', recordedDecisions: [], decisionsError: 'locked' }),
      'Synthetic Project'
    );
    expect(text).toContain('The project notes could not be read');
    expect(text).not.toContain('No project note carries the decision marker');
  });

  it('discloses a failed register read', () => {
    const text = weeklyReportCopyText(
      report({ sourceReadFailures: [{ source: 'tasks', message: 'locked' }] }),
      'Synthetic Project'
    );
    expect(text).toContain('Some project records could not be read');
    expect(text).toContain('tasks');
    expect(text).toContain('may be incomplete');
  });
});

describe('weekly report Print', () => {
  it('prints the displayed sections and the app-owned decision, never the raw model section', () => {
    const html = weeklyReportPrintHtml(report(), 'Synthetic Project');
    expect(html).toContain('Decision: BREEAM Excellent');
    expect(html).toContain('not formal approvals');
    expect(html).not.toContain('APPROVED by the board');
  });

  it('escapes model prose and untrusted note text', () => {
    const html = weeklyReportPrintHtml(
      report({
        sections: {
          ...report().sections,
          summary: '<img src=x onerror="alert(1)">',
        },
        recordedDecisions: [
          { id: 'n', title: '<script>alert(1)</script>', excerpt: 'a & b', updatedAt: 1 },
        ],
      }),
      'Project <b>'
    );
    expect(html).toContain('&lt;img src=x onerror=&quot;alert(1)&quot;&gt;');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain('a &amp; b');
    expect(html).toContain('Project &lt;b&gt;');
    expect(html).not.toContain('<script>');
  });

  it('prints the report generation instant, not the moment Print was pressed', () => {
    const generatedAt = Date.UTC(2026, 9, 30, 12, 34);
    const html = weeklyReportPrintHtml(report({ generatedAt }), 'Synthetic Project');
    // The printed document and the saved revision must name the SAME snapshot
    // moment; a Print-time clock would silently disagree with the artifact.
    expect(html).toContain(formatDateTime(generatedAt));
    expect(html).not.toContain(formatDateTime(Date.now()));
  });

  it('prints the incomplete warning when a register read failed', () => {
    const html = weeklyReportPrintHtml(
      report({ sourceReadFailures: [{ source: 'risks', message: 'locked' }] }),
      'Synthetic Project'
    );
    expect(html).toContain('Some project records could not be read');
    expect(html).toContain('risks');
  });

  it('the recorded text is the live row, never the model assertion', () => {
    expect(weeklyReportRecordedText(report())).toContain('Decision: BREEAM Excellent');
    expect(weeklyReportRecordedText(report())).not.toContain('APPROVED');
  });
});
