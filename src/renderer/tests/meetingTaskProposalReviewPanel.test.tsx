/**
 * P-11 — the real review panel driven through its injected seams.
 *
 * The panel must call the existing P-10 extraction with the saved meeting's
 * identity, show only persisted proposals, and route every state change through
 * P-9 (`approveAndApplyProposal`) / denial. It owns no task write.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('../lib/actionProposals', () => ({
  approveAndApplyProposal: vi.fn(),
  denyProposal: vi.fn(),
  recoverMeetingProposals: vi.fn(),
}));

vi.mock('../lib/ipc', () => ({
  ipc: {
    atlasMeetingProposal: {
      list: vi.fn(),
      reconcile: vi.fn(),
    },
  },
}));

import '../i18n';
import {
  MeetingTaskProposalReviewPanel,
  type MeetingTaskReviewDeps,
} from '../components/meetings/MeetingTaskProposalReview';
import { meetingExtractionConversationId } from '../lib/meetingMinutesTaskExtraction';
import type { MeetingTaskExtractionResult } from '../lib/meetingMinutesTaskExtraction';
import type {
  AtlasActionProposal,
  MeetingProposalPage,
  MeetingProposalReconcileResult,
} from '../lib/bindings';

const MEETING = { id: 'm1', title: 'Samráðsfundur 003', date: '2026-03-12', projectId: 'p1' };

function proposal(overrides: Partial<AtlasActionProposal> = {}): AtlasActionProposal {
  return {
    id: 'prop-1',
    projectId: 'p1',
    sourceKind: 'meeting',
    commitmentId: '',
    missionKind: '',
    sourceActivityId: '',
    sourceCommunicationId: '',
    actionType: 'create_task',
    toolName: 'create_task',
    toolArgs: JSON.stringify({
      title: 'Steypa kjallara',
      description: 'Atlas summary of the decision',
      assignee: 'Jón Jónsson',
      dueDate: '2026-03-20',
      projectId: 'p1',
    }),
    reason: 'meeting minutes item 1.1',
    evidenceText: '',
    targetType: 'task',
    targetId: '',
    status: 'pending',
    dedupeKey: 'dedupe',
    createdAt: 1,
    approvedAt: null,
    appliedAt: null,
    failedAt: null,
    failureReason: '',
    sourceMeetingId: 'm1',
    sourceItemKey: 'id:i-1',
    sourceItemRef: '1.1 — Steypa',
    sourceItemToken: 'id:i-1',
    sourceItemTextHash: 'hash',
    sourceQuote: 'Jón Jónsson á að steypa í kjallara. Frestur er 2026-03-20.',
    sourceQuoteOffset: 0,
    sourceMeetingUpdatedAt: 1000,
    sourceMeetingDate: '2026-03-12',
    sourceExtractionEngine: 'cloud',
    sourceExtractionVersion: 'b3.v1',
    valueKey: 'steypa kjallara',
    supersedeKey: 'supersede',
    occurrenceId: '',
    certainty: 'confirmed',
    fieldEvidence: JSON.stringify({
      assignee: { source: 'actionBy', quote: 'Jón Jónsson', offset: 0 },
      dueDate: { source: 'dateRequired', quote: '2026-03-20', offset: 0, basis: 'absolute' },
    }),
    dispatchStartedAt: null,
    resultType: '',
    resultId: '',
    resultSummary: '',
    claimOwner: '',
    claimToken: '',
    claimLeaseUntil: null,
    ...overrides,
  } as AtlasActionProposal;
}

function page(items: AtlasActionProposal[], total = items.length): MeetingProposalPage {
  return { items, total, limit: 100, offset: 0, truncated: total > items.length };
}

function reconcileResult(
  rows: MeetingProposalReconcileResult['rows'] = [],
): MeetingProposalReconcileResult {
  return {
    meetingId: 'm1',
    examined: rows.length,
    pending: rows.filter((r) => r.outcome === 'pending').length,
    promoted: rows.filter((r) => r.outcome === 'promoted').length,
    expired: rows.filter((r) => r.outcome === 'expired').length,
    skipped: rows.filter((r) => r.outcome === 'skipped').length,
    truncated: false,
    nextCursor: null,
    rows,
  };
}

function extraction(overrides: Partial<MeetingTaskExtractionResult> = {}): MeetingTaskExtractionResult {
  return {
    ok: true,
    outcome: 'ok',
    message: '',
    engine: 'cloud',
    extractionVersion: 'b3.v1',
    meetingId: 'm1',
    meetingLabel: 'Samráðsfundur 003',
    meetingUpdatedAt: 1000,
    projectId: 'p1',
    projectName: 'Verkefni',
    candidatesTotal: 1,
    candidateOffset: 0,
    candidateLimit: 80,
    candidatesExamined: 1,
    hasMoreCandidates: false,
    nextCandidateOffset: null,
    needsReview: [],
    needsReviewTotal: 0,
    needsReviewOmitted: 0,
    legacy: false,
    reportOnly: [],
    refusals: [],
    dispositions: [],
    counts: {},
    provider: {
      engine: 'cloud',
      provider: 'openrouter',
      model: 'model',
      recipients: [],
      consentOutcome: 'granted-request',
    },
    reconcile: {
      examined: 1,
      pending: 1,
      promoted: 0,
      expired: 0,
      skipped: 0,
      pages: 1,
      truncated: false,
      nextCursor: null,
      error: '',
      cancelled: false,
    },
    dateObservations: [],
    dateObservationsOmitted: 0,
    history: { complete: true, error: '', nextOffset: null },
    meetingDay: '2026-03-12',
    coverageComplete: true,
    historyComplete: true,
    ...overrides,
  };
}

function deps(overrides: Partial<MeetingTaskReviewDeps> = {}): MeetingTaskReviewDeps {
  return {
    extract: vi.fn(async () => extraction()),
    listProposals: vi.fn(async () => page([])),
    recover: vi.fn(async () => null),
    reconcile: vi.fn(async () => reconcileResult()),
    approve: vi.fn(async () => ({ ok: false, status: 'refused', message: 'not called' })),
    reject: vi.fn(async () => false),
    ...overrides,
  };
}

async function flush(times = 8) {
  for (let i = 0; i < times; i += 1) {
    await act(async () => {
      await Promise.resolve();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

describe('P-11 review panel', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    document.body.replaceChildren();
    vi.clearAllMocks();
  });

  it('runs P-10 with the saved meeting id, its project and an interactive consent surface', async () => {
    const reviewDeps = deps({
      extract: vi.fn(async () =>
        extraction({
          dispositions: [
            {
              candidateNumber: 1,
              itemToken: 'id:i-1',
              title: 'Steypa kjallara',
              disposition: 'created',
              proposalId: 'prop-1',
              reason: '',
            },
          ],
        }),
      ),
    });
    let calls = 0;
    (reviewDeps.listProposals as any).mockImplementation(async () => {
      calls += 1;
      return calls === 1 ? page([]) : page([proposal()]);
    });

    await act(async () => {
      root.render(createElement(MeetingTaskProposalReviewPanel, { meeting: MEETING, deps: reviewDeps }));
    });
    await flush();

    expect(reviewDeps.extract).toHaveBeenCalledTimes(1);
    expect(reviewDeps.extract).toHaveBeenCalledWith(
      expect.objectContaining({
        meetingId: 'm1',
        projectId: 'p1',
        surface: 'interactive',
        conversationId: meetingExtractionConversationId('m1'),
      }),
    );
    expect((reviewDeps.extract as any).mock.calls[0][0].engine).toBeUndefined();
    expect(
      container.querySelector('[data-testid="meeting-task-extraction-state"]')?.getAttribute('data-state'),
    ).toBe('candidates');
    expect(container.querySelector('[data-testid="meeting-proposal-title"]')?.textContent).toContain(
      'Steypa kjallara',
    );
  });

  it('shows persisted proposals on a revisit without spending another provider call', async () => {
    const reviewDeps = deps({
      listProposals: vi.fn(async () => page([proposal()])),
      reconcile: vi.fn(async () => reconcileResult([{ proposalId: 'prop-1', outcome: 'pending', reason: '' }])),
    });

    await act(async () => {
      root.render(createElement(MeetingTaskProposalReviewPanel, { meeting: MEETING, deps: reviewDeps }));
    });
    await flush();

    expect(reviewDeps.extract).not.toHaveBeenCalled();
    const text = container.textContent ?? '';
    expect(text).toContain('Steypa kjallara');
    expect(text).toContain('Jón Jónsson');
    expect(text).toContain('20.03.2026');
    expect(text).toContain('Atlas summary of the decision');
    expect(text).toContain('Jón Jónsson á að steypa í kjallara.');
    expect(text).toContain('1.1 — Steypa');
    expect(text).toContain('Matches the source');
    expect(
      container.querySelector('[data-testid="meeting-proposal-card"]')?.getAttribute('data-can-approve'),
    ).toBe('true');
  });

  it('approves through the canonical route bound to the review project and shows the receipt', async () => {
    let status = 'pending';
    const reviewDeps = deps({
      listProposals: vi.fn(async () =>
        page([
          proposal(
            status === 'applied'
              ? {
                  status: 'applied',
                  resultType: 'task',
                  resultId: 'task-9',
                  resultSummary: 'Steypa kjallara',
                }
              : {},
          ),
        ]),
      ),
      reconcile: vi.fn(async () =>
        reconcileResult([{ proposalId: 'prop-1', outcome: status === 'applied' ? 'skipped' : 'pending', reason: '' }]),
      ),
      approve: vi.fn(async () => {
        status = 'applied';
        return { ok: true, status: 'applied', message: 'Applied — task "Steypa kjallara".' };
      }),
    });

    await act(async () => {
      root.render(createElement(MeetingTaskProposalReviewPanel, { meeting: MEETING, deps: reviewDeps }));
    });
    await flush();

    const approve = container.querySelector(
      '[data-testid="meeting-proposal-approve"]',
    ) as HTMLButtonElement | null;
    expect(approve).toBeTruthy();
    await act(async () => approve!.click());
    await flush();

    expect(reviewDeps.approve).toHaveBeenCalledTimes(1);
    expect(reviewDeps.approve).toHaveBeenCalledWith('prop-1', { reviewProjectId: 'p1' });
    expect(
      container.querySelector('[data-testid="meeting-proposal-action-notice"]')?.textContent,
    ).toContain('Applied — task "Steypa kjallara".');
    expect(
      container.querySelector('[data-testid="meeting-proposal-receipt"]')?.getAttribute('data-receipt-status'),
    ).toBe('applied');
    expect(
      container.querySelector('[data-testid="meeting-proposal-receipt"]')?.textContent,
    ).toContain('task-9');
    expect(container.querySelector('[data-testid="meeting-proposal-approve"]')).toBeNull();
  });

  it('rejects only through denial and creates nothing', async () => {
    let status = 'pending';
    const reviewDeps = deps({
      listProposals: vi.fn(async () => page([proposal(status === 'denied' ? { status: 'denied' } : {})])),
      reconcile: vi.fn(async () => reconcileResult()),
      reject: vi.fn(async () => {
        status = 'denied';
        return true;
      }),
    });

    await act(async () => {
      root.render(createElement(MeetingTaskProposalReviewPanel, { meeting: MEETING, deps: reviewDeps }));
    });
    await flush();

    const reject = container.querySelector(
      '[data-testid="meeting-proposal-reject"]',
    ) as HTMLButtonElement | null;
    expect(reject).toBeTruthy();
    await act(async () => reject!.click());
    await flush();

    expect(reviewDeps.reject).toHaveBeenCalledWith('prop-1');
    expect(reviewDeps.approve).not.toHaveBeenCalled();
    expect(
      container.querySelector('[data-testid="meeting-proposal-action-notice"]')?.textContent,
    ).toContain('No task was created');
    expect(
      container.querySelector('[data-testid="meeting-proposal-receipt"]')?.getAttribute('data-receipt-status'),
    ).toBe('denied');
  });

  it('shows a stale proposal as expired and never as success', async () => {
    let status = 'pending';
    const reviewDeps = deps({
      listProposals: vi.fn(async () =>
        page([
          proposal(
            status === 'expired'
              ? { status: 'expired', failureReason: 'its source changed after it was approved' }
              : {},
          ),
        ]),
      ),
      reconcile: vi.fn(async () => reconcileResult()),
      approve: vi.fn(async () => {
        status = 'expired';
        return {
          ok: false,
          status: 'expired',
          message: 'Not applied — its source changed after it was approved. Nothing was changed.',
        };
      }),
    });

    await act(async () => {
      root.render(createElement(MeetingTaskProposalReviewPanel, { meeting: MEETING, deps: reviewDeps }));
    });
    await flush();

    await act(async () =>
      (container.querySelector('[data-testid="meeting-proposal-approve"]') as HTMLButtonElement).click(),
    );
    await flush();

    const notice = container.querySelector('[data-testid="meeting-proposal-action-notice"]');
    expect(notice?.getAttribute('data-notice-status')).toBe('expired');
    expect(notice?.textContent).toContain('Not applied');
    expect(
      container.querySelector('[data-testid="meeting-proposal-receipt"]')?.getAttribute('data-receipt-status'),
    ).toBe('expired');
  });

  it('offers no control for a proposal from another project', async () => {
    const reviewDeps = deps({
      listProposals: vi.fn(async () => page([proposal({ projectId: 'p2' })])),
      reconcile: vi.fn(async () => reconcileResult()),
    });

    await act(async () => {
      root.render(createElement(MeetingTaskProposalReviewPanel, { meeting: MEETING, deps: reviewDeps }));
    });
    await flush();

    expect(container.querySelector('[data-testid="meeting-proposal-wrong-project"]')).toBeTruthy();
    expect(container.querySelector('[data-testid="meeting-proposal-approve"]')).toBeNull();
    expect(container.querySelector('[data-testid="meeting-proposal-reject"]')).toBeNull();
  });

  it('reports recovered and already-applied rows after a restart/revisit', async () => {
    const reviewDeps = deps({
      recover: vi.fn(async () => ({
        meetingId: 'm1',
        examined: 1,
        reconciledApplied: 1,
        failed: 0,
        skipped: 0,
        truncated: false,
        nextCursor: null,
        rows: [],
        readAt: 1,
      })),
      listProposals: vi.fn(async () =>
        page([
          proposal({
            status: 'applied',
            resultType: 'task',
            resultId: 'task-9',
            resultSummary: 'Steypa kjallara',
          }),
        ]),
      ),
      reconcile: vi.fn(async () => reconcileResult()),
    });

    await act(async () => {
      root.render(createElement(MeetingTaskProposalReviewPanel, { meeting: MEETING, deps: reviewDeps }));
    });
    await flush();

    expect(container.querySelector('[data-testid="meeting-task-recovery"]')?.textContent).toContain(
      'recovered',
    );
    expect(
      container.querySelector('[data-testid="meeting-proposal-receipt"]')?.getAttribute('data-receipt-status'),
    ).toBe('applied');
    expect(container.querySelector('[data-testid="meeting-proposal-approve"]')).toBeNull();
  });

  it('shows partial coverage and report-only/refused findings without approval controls', async () => {
    const reviewDeps = deps({
      listProposals: vi.fn(async () => page([])),
      reconcile: vi.fn(async () => reconcileResult()),
      extract: vi.fn(async () =>
        extraction({
          outcome: 'partial',
          coverageComplete: false,
          dispositions: [
            {
              candidateNumber: 2,
              itemToken: 'id:i-2',
              title: 'Mála veggi',
              disposition: 'failed',
              proposalId: '',
              reason: 'the proposal could not be stored',
            },
          ],
          reportOnly: [
            {
              candidateNumber: 1,
              itemToken: 'id:i-1',
              quote: 'Við stefnum á að steypa.',
              title: 'Steypa',
              certainty: 'hedged',
            },
          ],
          refusals: [
            { candidateNumber: 2, itemToken: 'id:i-2', code: 'needs_review', reason: 'date conflict', needsReview: true },
          ],
        }),
      ),
    });

    await act(async () => {
      root.render(createElement(MeetingTaskProposalReviewPanel, { meeting: MEETING, deps: reviewDeps }));
    });
    await flush();

    expect(
      container.querySelector('[data-testid="meeting-task-extraction-state"]')?.getAttribute('data-state'),
    ).toBe('partial');
    expect(container.querySelector('[data-testid="meeting-task-report-only"]')?.textContent).toContain(
      'Við stefnum á að steypa.',
    );
    expect(container.querySelector('[data-testid="meeting-task-dispositions"]')?.textContent).toContain(
      'the proposal could not be stored',
    );
    expect(container.querySelector('[data-testid="meeting-task-refusals"]')?.textContent).toContain(
      'date conflict',
    );
    expect(container.querySelector('[data-testid="meeting-proposal-approve"]')).toBeNull();
  });

  it('shows a refused/unavailable extraction truthfully', async () => {
    const reviewDeps = deps({
      listProposals: vi.fn(async () => page([])),
      extract: vi.fn(async () =>
        extraction({
          ok: false,
          outcome: 'consent-denied',
          message: 'No cloud authorization was granted, so nothing was sent anywhere.',
          dispositions: [],
        }),
      ),
    });

    await act(async () => {
      root.render(createElement(MeetingTaskProposalReviewPanel, { meeting: MEETING, deps: reviewDeps }));
    });
    await flush();

    const state = container.querySelector('[data-testid="meeting-task-extraction-state"]');
    expect(state?.getAttribute('data-state')).toBe('refused');
    expect(state?.textContent).toContain('No cloud authorization was granted');
  });
});

describe('P-11 opening guard (ONE ATLAS 1D handoff)', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    document.body.replaceChildren();
    vi.clearAllMocks();
  });

  it('does not run extraction on open when autoRunIfEmpty is false', async () => {
    const reviewDeps = deps({ listProposals: vi.fn(async () => page([])) });

    await act(async () => {
      root.render(
        createElement(MeetingTaskProposalReviewPanel, {
          meeting: MEETING,
          autoRunIfEmpty: false,
          deps: reviewDeps,
        })
      );
    });
    await flush();

    expect(reviewDeps.extract).not.toHaveBeenCalled();
    expect(container.querySelector('[data-testid="meeting-task-empty"]')).toBeTruthy();
    // The user's own control is still there: extraction stays available, it is
    // simply not automatic.
    expect(container.querySelector('[data-testid="meeting-task-find"]')).toBeTruthy();
  });

  it('runs the ONE P-10 extraction on the user\'s click with the saved identity', async () => {
    const reviewDeps = deps({
      listProposals: vi.fn(async () => page([])),
      extract: vi.fn(async () => extraction()),
    });

    await act(async () => {
      root.render(
        createElement(MeetingTaskProposalReviewPanel, {
          meeting: MEETING,
          autoRunIfEmpty: false,
          deps: reviewDeps,
        })
      );
    });
    await flush();
    expect(reviewDeps.extract).not.toHaveBeenCalled();

    const find = container.querySelector('[data-testid="meeting-task-find"]') as HTMLButtonElement;
    expect(find).toBeTruthy();
    await act(async () => find.click());
    await flush();

    expect(reviewDeps.extract).toHaveBeenCalledTimes(1);
    expect(reviewDeps.extract).toHaveBeenCalledWith(
      expect.objectContaining({
        meetingId: 'm1',
        projectId: 'p1',
        surface: 'interactive',
        conversationId: meetingExtractionConversationId('m1'),
      })
    );
  });
});

describe('P-11 boundaries', () => {
  it('the meeting surfaces never write a task directly or bypass approval', () => {
    const root = join(process.cwd(), 'src', 'renderer');
    const files = [
      join(root, 'components', 'meetings', 'MeetingTaskProposalReview.tsx'),
      join(root, 'components', 'project', 'MeetingIntelligence.tsx'),
    ];
    const forbidden = [
      /task\s*:\s*create/,
      /task_create/,
      /['"]create_task['"]/,
      /ipc\s*\.\s*task\s*\.\s*create/,
      /toolExecutor\s*\.\s*execute/,
      /executeToolCall/,
    ];
    for (const file of files) {
      const source = readFileSync(file, 'utf8');
      for (const pattern of forbidden) {
        expect(source, `${file} matches ${pattern}`).not.toMatch(pattern);
      }
    }

    const review = readFileSync(files[0], 'utf8');
    expect(review).toContain('approveAndApplyProposal');
    expect(review).toContain('reviewProjectId: meeting.projectId');

    const meetings = readFileSync(files[1], 'utf8');
    expect(meetings).toContain('MeetingTaskProposalReview');
    expect(meetings).toContain('projectId: taskReviewMeeting.projectId');
  });
});
