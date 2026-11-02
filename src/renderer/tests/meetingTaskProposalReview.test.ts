/**
 * P-11 — pure review rules.
 *
 * These pin the things the surface must never get wrong: a model reply is not
 * success, exact evidence is preserved, unsupported fields are admitted, and a
 * control is only offered for the meeting/project this review actually shows.
 */

import { describe, expect, it } from 'vitest';
import {
  buildMeetingProposalReviewRow,
  buildMeetingProposalReviewRows,
  describeExtractionReview,
  proposalMatchesReviewContext,
  proposalPageCoverage,
  reconciliationStateFor,
} from '../lib/meetingTaskProposalReview';
import type { MeetingTaskExtractionResult } from '../lib/meetingMinutesTaskExtraction';
import type {
  AtlasActionProposal,
  MeetingProposalReconcileResult,
} from '../lib/bindings';

function extraction(overrides: Partial<MeetingTaskExtractionResult> = {}): MeetingTaskExtractionResult {
  return {
    ok: true,
    outcome: 'ok',
    message: '',
    engine: 'cloud',
    extractionVersion: 'b3.v1',
    meetingId: 'm1',
    meetingLabel: 'Fundur',
    meetingUpdatedAt: 1000,
    projectId: 'p1',
    projectName: 'Verkefni',
    candidatesTotal: 2,
    candidateOffset: 0,
    candidateLimit: 80,
    candidatesExamined: 2,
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
      examined: 2,
      pending: 2,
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
      description: 'Atlas summary',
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
    sourceQuote: 'Jón Jónsson á að steypa í kjallara.',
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

const CONTEXT = { meetingId: 'm1', projectId: 'p1' };

describe('P-11 extraction states are truthful', () => {
  it('shows preparing and analyzing before any result exists', () => {
    expect(
      describeExtractionReview({ extraction: null, preparing: true, running: false, error: '' }).phase,
    ).toBe('preparing');
    expect(
      describeExtractionReview({ extraction: null, preparing: false, running: true, error: '' }).phase,
    ).toBe('analyzing');
  });

  it('does not report candidates merely because the model returned text', () => {
    const noProposals = extraction({ dispositions: [] });
    expect(
      describeExtractionReview({
        extraction: noProposals,
        preparing: false,
        running: false,
        error: '',
      }).phase,
    ).toBe('none');
    const withProposal = extraction({
      dispositions: [
        {
          candidateNumber: 1,
          itemToken: 'id:i-1',
          title: 'Steypa',
          disposition: 'created',
          proposalId: 'prop-1',
          reason: '',
        },
      ],
    });
    expect(
      describeExtractionReview({
        extraction: withProposal,
        preparing: false,
        running: false,
        error: '',
      }).phase,
    ).toBe('candidates');
  });

  it('reports partial coverage when a window, history or reconciliation is incomplete', () => {
    const disposition = {
      candidateNumber: 1,
      itemToken: 'id:i-1',
      title: 'Steypa',
      disposition: 'created',
      proposalId: 'prop-1',
      reason: '',
    };
    const cases = [
      extraction({ dispositions: [disposition], outcome: 'partial' }),
      extraction({ dispositions: [disposition], coverageComplete: false }),
      extraction({ dispositions: [disposition], hasMoreCandidates: true }),
      extraction({ dispositions: [disposition], historyComplete: false }),
      extraction({ dispositions: [disposition], needsReviewTotal: 1 }),
      extraction({
        dispositions: [disposition],
        reconcile: { ...extraction().reconcile!, truncated: true },
      }),
      extraction({ dispositions: [], coverageComplete: false }),
    ];
    for (const value of cases) {
      expect(
        describeExtractionReview({
          extraction: value,
          preparing: false,
          running: false,
          error: '',
        }).phase,
      ).toBe('partial');
    }
  });

  it('separates a refusal/unavailable route from a provider failure', () => {
    const refused = extraction({ ok: false, outcome: 'consent-denied', message: 'No consent.' });
    const mismatched = extraction({ ok: false, outcome: 'consent-mismatched', message: 'Wrong payload.' });
    const failed = extraction({ ok: false, outcome: 'provider-failed', message: 'Provider died.' });
    expect(
      describeExtractionReview({ extraction: refused, preparing: false, running: false, error: '' })
        .phase,
    ).toBe('refused');
    expect(
      describeExtractionReview({
        extraction: mismatched,
        preparing: false,
        running: false,
        error: '',
      }).phase,
    ).toBe('refused');
    expect(
      describeExtractionReview({ extraction: failed, preparing: false, running: false, error: '' })
        .phase,
    ).toBe('failed');
  });
});

describe('P-11 proposal rows preserve exact evidence and admit assumptions', () => {
  it('renders the stored frozen fields, the canonical quote and field evidence', () => {
    const row = buildMeetingProposalReviewRow(proposal(), CONTEXT);
    expect(row.title).toBe('Steypa kjallara');
    expect(row.quote).toBe('Jón Jónsson á að steypa í kjallara.');
    expect(row.assignee).toBe('Jón Jónsson');
    expect(row.dueDateIso).toBe('2026-03-20');
    expect(row.evidence.assigneeQuote).toBe('Jón Jónsson');
    expect(row.evidence.dueQuote).toBe('2026-03-20');
    expect(row.sourceItemRef).toBe('1.1 — Steypa');
    expect(row.canApprove).toBe(true);
    expect(row.canReject).toBe(true);
  });

  it('marks a model summary and an unsupported assignee/date as assumptions', () => {
    const row = buildMeetingProposalReviewRow(
      proposal({
        fieldEvidence: '',
        certainty: 'likely',
        sourceExtractionEngine: 'local',
      }),
      CONTEXT,
    );
    expect(row.assumptions).toEqual(
      expect.arrayContaining([
        'description-unverified',
        'assignee-unverified',
        'due-unverified',
        'likely',
        'local-engine',
      ]),
    );
  });

  it('refuses approval when the proposal is not this meeting and project', () => {
    const wrongProject = buildMeetingProposalReviewRow(proposal({ projectId: 'p2' }), CONTEXT);
    const wrongMeeting = buildMeetingProposalReviewRow(proposal({ sourceMeetingId: 'm2' }), CONTEXT);
    expect(wrongProject.matchesContext).toBe(false);
    expect(wrongProject.canApprove).toBe(false);
    expect(wrongMeeting.canApprove).toBe(false);
    expect(
      proposalMatchesReviewContext(proposal(), CONTEXT),
    ).toBe(true);
  });

  it('never offers approval for a settled proposal', () => {
    for (const status of ['applied', 'denied', 'failed', 'expired']) {
      const row = buildMeetingProposalReviewRow(proposal({ status }), CONTEXT);
      expect(row.canApprove).toBe(false);
      expect(row.canReject).toBe(false);
    }
  });

  it('carries the frozen receipt for an applied row', () => {
    const row = buildMeetingProposalReviewRow(
      proposal({
        status: 'applied',
        resultType: 'task',
        resultId: 'task-9',
        resultSummary: 'Steypa kjallara',
      }),
      CONTEXT,
    );
    expect(row.status).toBe('applied');
    expect(row.resultId).toBe('task-9');
    expect(row.resultSummary).toBe('Steypa kjallara');
    expect(row.canApprove).toBe(false);
  });
});

describe('P-11 reconciliation state and page coverage', () => {
  const reconcile: MeetingProposalReconcileResult = {
    meetingId: 'm1',
    examined: 2,
    pending: 0,
    promoted: 1,
    expired: 1,
    skipped: 0,
    truncated: false,
    nextCursor: null,
    rows: [
      { proposalId: 'prop-1', outcome: 'promoted', reason: '' },
      { proposalId: 'prop-2', outcome: 'expired', reason: 'source changed' },
    ],
  };

  it('reports the P-12 outcome for each row, and not-checked when absent', () => {
    expect(reconciliationStateFor({ id: 'prop-1', status: 'pending' }, reconcile)).toBe('promoted');
    expect(reconciliationStateFor({ id: 'prop-2', status: 'pending' }, reconcile)).toBe('expired');
    expect(reconciliationStateFor({ id: 'prop-3', status: 'pending' }, reconcile)).toBe(
      'not-checked',
    );
    expect(reconciliationStateFor({ id: 'prop-9', status: 'applied' }, reconcile)).toBe('skipped');
    expect(reconciliationStateFor({ id: 'prop-1', status: 'pending' }, null)).toBe('not-checked');
  });

  it('never presents a truncated list as the whole meeting', () => {
    expect(proposalPageCoverage(120, 100)).toEqual({
      total: 120,
      shown: 100,
      truncated: true,
      hidden: 20,
    });
    expect(proposalPageCoverage(3, 3).truncated).toBe(false);
  });

  it('builds one row per stored proposal', () => {
    const rows = buildMeetingProposalReviewRows(
      [proposal(), proposal({ id: 'prop-2', status: 'applied' })],
      CONTEXT,
      reconcile,
    );
    expect(rows.map((r) => r.id)).toEqual(['prop-1', 'prop-2']);
  });

  it('reviews two proposals from ONE saved item independently', () => {
    // One item, two actions: each row carries its OWN quote and title, and each
    // decision is offered per row. Approving one must not settle the other.
    const rows = buildMeetingProposalReviewRows(
      [
        proposal({
          id: 'prop-a',
          sourceQuote: 'Jón Jónsson uppfærir verkáætlun',
          sourceQuoteOffset: 28,
          toolArgs: JSON.stringify({ title: 'Uppfæra verkáætlun', projectId: 'p1' }),
          valueKey: 'uppfæra verkáætlun',
        }),
        proposal({
          id: 'prop-b',
          sourceQuote: 'Anna Jónsdóttir sendir tilboðsefni',
          sourceQuoteOffset: 68,
          toolArgs: JSON.stringify({ title: 'Senda tilboðsefni', projectId: 'p1' }),
          valueKey: 'senda tilboðsefni',
        }),
      ],
      CONTEXT,
      reconcile,
    );
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.sourceItemToken)).toEqual(['id:i-1', 'id:i-1']);
    expect(rows.map((r) => r.title)).toEqual(['Uppfæra verkáætlun', 'Senda tilboðsefni']);
    expect(rows.map((r) => r.quote)).toEqual([
      'Jón Jónsson uppfærir verkáætlun',
      'Anna Jónsdóttir sendir tilboðsefni',
    ]);
    expect(rows.map((r) => r.canApprove)).toEqual([true, true]);
    expect(rows.map((r) => r.canReject)).toEqual([true, true]);

    // A decision on A (denied) leaves B independently actionable.
    const mixed = buildMeetingProposalReviewRows(
      [
        proposal({
          id: 'prop-a',
          status: 'denied',
          sourceQuote: 'Jón Jónsson uppfærir verkáætlun',
          toolArgs: JSON.stringify({ title: 'Uppfæra verkáætlun', projectId: 'p1' }),
        }),
        proposal({
          id: 'prop-b',
          sourceQuote: 'Anna Jónsdóttir sendir tilboðsefni',
          toolArgs: JSON.stringify({ title: 'Senda tilboðsefni', projectId: 'p1' }),
        }),
      ],
      CONTEXT,
      reconcile,
    );
    expect(mixed.map((r) => r.canApprove)).toEqual([false, true]);
    expect(mixed.map((r) => r.canReject)).toEqual([false, true]);
  });
});
