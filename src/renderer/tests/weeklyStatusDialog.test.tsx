/**
 * The REAL Weekly Status dialog must render, copy and print the same report,
 * and the app-owned Recorded Decisions section must not be forgeable by the
 * model's raw reply.
 *
 * The service is a deterministic mock; this suite is about the COMPONENT wiring
 * (screen / Copy / Print), which tsc cannot check because both sides are strings.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const generated = {
  language: 'en' as const,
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
  decisionsState: 'read' as const,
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
};

const generateWeeklyStatus = vi.fn(async () => generated);
vi.mock('../lib/weeklyStatusService', () => ({
  generateWeeklyStatus: (...args: any[]) => (generateWeeklyStatus as any)(...args),
}));

const saveWeeklyReportArtifact = vi.fn(async () => ({
  ok: true as const,
  status: 'created' as const,
  artifactId: 'art-1',
  title: 'Weekly status report — Synthetic Project — 2026-11-06',
  revisionId: 'rev-1',
  revisionNumber: 1,
}));
vi.mock('../lib/weeklyReportArtifact', () => ({
  saveWeeklyReportArtifact: (...args: any[]) => (saveWeeklyReportArtifact as any)(...args),
}));

const printHtmlReport = vi.fn(() => true);
vi.mock('../lib/exportUtils', () => ({
  printHtmlReport: (html: string) => printHtmlReport(html),
  esc: (value: unknown) =>
    String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;'),
}));

const clipboardWrite = vi.fn(async () => {});
Object.defineProperty(navigator, 'clipboard', {
  configurable: true,
  value: { writeText: clipboardWrite },
});

import '../i18n';
import { ToastProvider } from '../components/ui/toast';
import { WeeklyStatusDialog } from '../components/project/WeeklyStatusDialog';

let root: Root | null = null;
let host: HTMLDivElement | null = null;

async function flush(times = 4) {
  for (let i = 0; i < times; i += 1) {
    await act(async () => {
      await Promise.resolve();
      await new Promise((r) => setTimeout(r, 0));
    });
  }
}

function findButton(text: string): HTMLButtonElement | undefined {
  return [...document.body.querySelectorAll('button')].find((b) =>
    (b.textContent ?? '').includes(text)
  ) as HTMLButtonElement | undefined;
}

async function mountOpen() {
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => {
    root!.render(
      createElement(
        ToastProvider,
        null,
        createElement(WeeklyStatusDialog, {
          open: true,
          onOpenChange: () => {},
          projectId: 'project-1',
          projectName: 'Synthetic Project',
        })
      )
    );
  });
  await flush();
}

async function generate() {
  const button = findButton('Generate Status Report');
  expect(button).toBeTruthy();
  await act(async () => {
    button!.click();
  });
  await flush(8);
}

beforeEach(() => {
  generateWeeklyStatus.mockClear();
  saveWeeklyReportArtifact.mockClear();
  printHtmlReport.mockClear();
  clipboardWrite.mockClear();
});

afterEach(() => {
  if (root) act(() => root!.unmount());
  host?.remove();
  root = null;
  host = null;
  document.body.innerHTML = '';
});

describe('WeeklyStatusDialog', () => {
  it('renders the report and the app-owned decision section', async () => {
    await mountOpen();
    await generate();
    const text = document.body.textContent ?? '';
    expect(text).toContain('The project is on track.');
    expect(text).toContain('Recorded Decisions');
    expect(text).toContain('Decision: BREEAM Excellent');
    expect(text).not.toContain('APPROVED by the board');
  });

  it('Copy is the displayed report, never the raw model section', async () => {
    await mountOpen();
    await generate();
    await act(async () => {
      findButton('Copy')!.click();
    });
    await flush();
    const copied = clipboardWrite.mock.calls[0]?.[0] as string;
    expect(copied).toContain('Summary:');
    expect(copied).toContain('Decision: BREEAM Excellent');
    expect(copied).not.toContain('APPROVED by the board');
    expect(copied).not.toContain('## Recorded Decisions');
  });

  it('Print uses the displayed sections and the app-owned decision', async () => {
    await mountOpen();
    await generate();
    await act(async () => {
      findButton('Print')!.click();
    });
    await flush();
    const html = printHtmlReport.mock.calls[0]?.[0] as string;
    expect(html).toContain('The project is on track.');
    expect(html).toContain('Decision: BREEAM Excellent');
    expect(html).not.toContain('APPROVED by the board');
  });

  it('saves the reviewed report through the one artifact connection and shows the revision', async () => {
    await mountOpen();
    await generate();
    await act(async () => {
      findButton('Save to Work Products')!.click();
    });
    await flush(8);
    expect(saveWeeklyReportArtifact).toHaveBeenCalledTimes(1);
    expect(saveWeeklyReportArtifact.mock.calls[0][0]).toMatchObject({
      projectId: 'project-1',
      report: expect.objectContaining({ projectId: 'project-1' }),
    });
    const savedHint = document.body.querySelector('[data-testid="weekly-report-saved"]');
    expect(savedHint?.textContent).toContain('revision 1');
  });
});
