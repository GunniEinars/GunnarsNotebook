/**
 * Frozen and Closed projects are set aside from the everyday views.
 *
 * Asked for directly: "when a project is frozen or closed … the user isn't
 * looking at those projects and data. They should be filtered out in tasks,
 * RFIs etc." The Freeze/Close controls used to change only what ATLAS did — a
 * closed job's overdue tasks kept lighting the dashboard and every register.
 *
 * The rule (`lib/projectVisibility.ts`) and what these tests pin:
 *   • frozen and closed are PARKED; active and — deliberately — an unknown
 *     lifecycle are not (a typo must not make a project's work vanish);
 *   • nothing is deleted: one app-wide switch shows them again, and picking a
 *     parked project explicitly in a page's filter shows its rows;
 *   • rows with no project, or an unknown project, are never hidden;
 *   • every set-aside row is COUNTED, so the view can say so.
 * Plus a SHAPE guard: each cross-project view applies the rule, so the next
 * page added cannot quietly forget it.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

import '../i18n';
import {
  isParkedProject,
  parkedProjectIds,
  partitionByProjectVisibility,
  visibleProjects,
} from '../lib/projectVisibility';
import { ParkedProjectsNotice } from '../components/project/ParkedProjectsNotice';
import { useProjectVisibilityStore } from '../store/useProjectVisibilityStore';

const PROJECTS = [
  { id: 'live', name: 'Ölgerðin', lifecycle: 'active', status: 'active' },
  { id: 'frozen', name: 'Menningarhús', lifecycle: 'frozen', status: 'active' },
  { id: 'closed', name: 'Gamla verkið', lifecycle: 'closed', status: 'completed' },
  { id: 'typo', name: 'Óþekkt', lifecycle: 'froze', status: 'active' },
  { id: 'legacy', name: 'Eldra', lifecycle: '', status: 'active' },
];
const ROWS = [
  { id: 't1', projectId: 'live' },
  { id: 't2', projectId: 'frozen' },
  { id: 't3', projectId: 'closed' },
  { id: 't4', projectId: 'typo' },
  { id: 't5', projectId: null },
  { id: 't6', projectId: 'deleted-project' },
  { id: 't7', projectId: 'frozen' },
];

describe('which projects are parked', () => {
  it('frozen and closed only — an UNKNOWN lifecycle stays visible', () => {
    expect(PROJECTS.filter(isParkedProject).map((p) => p.id)).toEqual(['frozen', 'closed']);
    expect([...parkedProjectIds(PROJECTS)].sort()).toEqual(['closed', 'frozen']);
  });
});

describe('partitionByProjectVisibility', () => {
  const parked = parkedProjectIds(PROJECTS);
  const pid = (r: { projectId: string | null }) => r.projectId;

  it('sets parked rows aside and COUNTS them', () => {
    const { visible, hiddenCount } = partitionByProjectVisibility(ROWS, pid, parked, { showParked: false });
    expect(visible.map((r) => r.id)).toEqual(['t1', 't4', 't5', 't6']);
    expect(hiddenCount).toBe(3);
  });

  it('the app-wide switch shows everything and hides nothing', () => {
    const { visible, hiddenCount } = partitionByProjectVisibility(ROWS, pid, parked, { showParked: true });
    expect(visible).toHaveLength(ROWS.length);
    expect(hiddenCount).toBe(0);
  });

  it('picking a parked project explicitly shows ITS rows — asking for it is looking at it', () => {
    const { visible, hiddenCount } = partitionByProjectVisibility(ROWS, pid, parked, {
      showParked: false,
      explicitProjectId: 'frozen',
    });
    expect(visible.map((r) => r.id)).toEqual(['t1', 't2', 't4', 't5', 't6', 't7']);
    expect(hiddenCount).toBe(1); // the CLOSED project's row is still set aside
  });

  it("'all' is not an explicit pick", () => {
    expect(partitionByProjectVisibility(ROWS, pid, parked, { showParked: false, explicitProjectId: 'all' }).hiddenCount).toBe(3);
  });

  it('rows without a project, or with a project that no longer exists, are never hidden', () => {
    const { visible } = partitionByProjectVisibility(ROWS, pid, parked, { showParked: false });
    expect(visible.map((r) => r.id)).toEqual(expect.arrayContaining(['t5', 't6']));
  });

  it('visibleProjects applies the same rule to the projects themselves', () => {
    const { visible, hiddenCount } = visibleProjects(PROJECTS, { showParked: false });
    expect(visible.map((p) => p.id)).toEqual(['live', 'typo', 'legacy']);
    expect(hiddenCount).toBe(2);
  });
});

describe('ParkedProjectsNotice — a set-aside row is never silent', () => {
  let container: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    useProjectVisibilityStore.setState({ showParked: false });
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  it('says how many rows were set aside, and the switch brings them back', async () => {
    await act(async () => root.render(createElement(ParkedProjectsNotice, { hiddenCount: 12, hasParked: true })));
    const notice = container.querySelector('[data-testid="parked-projects-notice"]');
    expect(notice?.textContent).toMatch(/12/);
    await act(async () => (container.querySelector('[data-testid="parked-projects-toggle"]') as HTMLButtonElement).click());
    expect(useProjectVisibilityStore.getState().showParked).toBe(true);
    // Shown: the notice stays, so the user can put them away again.
    expect(container.querySelector('[data-testid="parked-projects-notice"]')).toBeTruthy();
  });

  it('renders nothing when nothing is set aside, or nothing is parked at all', async () => {
    await act(async () => root.render(createElement(ParkedProjectsNotice, { hiddenCount: 0, hasParked: true })));
    expect(container.querySelector('[data-testid="parked-projects-notice"]')).toBeNull();
    useProjectVisibilityStore.setState({ showParked: true });
    await act(async () => root.render(createElement(ParkedProjectsNotice, { hiddenCount: 0, hasParked: false })));
    expect(container.querySelector('[data-testid="parked-projects-notice"]')).toBeNull();
  });
});

describe('SHAPE: every cross-project view applies the rule', () => {
  const RENDERER = join(__dirname, '..');
  // Each of these lists rows from EVERY project in its default view. A new
  // aggregate view belongs here — and then has to call the rule to pass.
  const VIEWS = [
    'pages/Tasks.tsx',
    'pages/RfiLog.tsx',
    'pages/ChangeOrderRegister.tsx',
    'pages/TransmittalRegister.tsx',
    'pages/RiskRegister.tsx',
    'pages/SubmittalRegister.tsx',
    'pages/EmailRegister.tsx',
    'pages/ProcurementRegister.tsx',
    'pages/CoordinationRegister.tsx',
    'pages/Calendar.tsx',
    'pages/Notes.tsx',
    'pages/Team.tsx',
    'pages/CapacityView.tsx',
    'pages/Dashboard.tsx',
    'components/dashboard/PmBriefingWidget.tsx',
    'components/dashboard/RegisterSummaryRow.tsx',
    'components/dashboard/FinanceOverviewWidget.tsx',
    'components/dashboard/DeliverablesOverviewWidget.tsx',
    'components/dashboard/ProjectHealthCard.tsx',
    'lib/autopilotService.ts',
    // Proactive surfaces: the morning brief, its alerts, Today's Plan and the
    // daily digest never count a frozen or closed project's work.
    'lib/aiMonitor.ts',
    'lib/autonomousAgent/reportingLayer.ts',
    'lib/toolExecutor.ts',
    'lib/agentController.ts',
    'App.tsx',
  ];

  it.each(VIEWS)('%s sets frozen/closed projects aside', (rel) => {
    const src = readFileSync(join(RENDERER, rel), 'utf8');
    expect(/partitionByProjectVisibility\(|visibleProjects\(|rowsOnLiveProjects\(/.test(src)).toBe(true);
  });

  it('pages that show rows also TELL the user when rows were set aside', () => {
    for (const rel of VIEWS.filter((v) => v.startsWith('pages/'))) {
      const src = readFileSync(join(RENDERER, rel), 'utf8');
      expect(src, rel).toContain('<ParkedProjectsNotice');
    }
  });
});

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: { invoke: vi.fn(async () => []), listen: async () => () => {} },
}));
