/**
 * ONE ATLAS Increment 1C — deterministic review: reconciliation, rendering and
 * the bounded interpretation validator.
 *
 * These are contract tests on the PURE layer (no IPC, no model). They pin the
 * rules that matter:
 *
 *   • a represented action is positive evidence; a candidate is NOT proof that a
 *     task is missing;
 *   • two similar but distinct obligations do not merge;
 *   • an owner/date corroborates a match, never creates one;
 *   • malformed/legacy/failed meeting sources are UNKNOWN, never zero actions;
 *   • a foreign project's task/id is never matched;
 *   • an old meeting never marks its action done;
 *   • model interpretation cannot cite an id it was not shown, cannot promote a
 *     completed-change claim, and never touches the deterministic facts.
 */
import { describe, expect, it } from 'vitest';
import type { AtlasActionProposal } from '../lib/bindings';
import {
  reconcileMeetingActions,
  reviewComparableTokens,
} from '../lib/projectIntelligence/review';
import { renderProjectReviewSections } from '../lib/projectIntelligence/renderReview';
import { buildReviewFactsDigest } from '../lib/projectIntelligence/reviewGather';
import {
  validateReviewInterpretation,
  renderReviewInterpretation,
  type ReviewAnalysisSource,
} from '../lib/projectIntelligence/reviewAnalysis';
import type {
  OverviewMeetingMinutes,
  OverviewTask,
  ProjectReview,
  ReviewEvidenceSelection,
} from '../lib/projectIntelligence/types';

const PROJECT = 'aaaaaaaa-1111-4111-8111-111111111111';
const OTHER = 'bbbbbbbb-2222-4222-8222-222222222222';
const NOW = new Date(2026, 10, 1, 12, 0, 0).getTime();
const DAY = 86_400_000;
const iso = (ms: number) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate()
  ).padStart(2, '0')}`;
};

const TASK = {
  sendDrawings: 'task-send-drawings',
  concrete: 'task-concrete',
  invoice: 'task-invoice',
  plan: 'cccccccc-3333-4333-8333-333333333333',
  bur: 'task-bur',
  prepared: 'task-prepared',
};

function tasks(): OverviewTask[] {
  return [
    {
      id: TASK.sendDrawings,
      projectId: PROJECT,
      title: 'Senda teikningar til Arkís',
      status: 'todo',
      assignee: 'Anna Jónsdóttir',
      dueDate: new Date(2026, 10, 10, 12).getTime(),
    },
    {
      id: TASK.concrete,
      projectId: PROJECT,
      title: 'Panta steypu fyrir kjallara',
      status: 'todo',
      assignee: 'Anna Jónsdóttir',
      dueDate: new Date(2026, 9, 30, 12).getTime(),
    },
    { id: TASK.invoice, projectId: PROJECT, title: 'Loka reikningi vegna jarðvinnu', status: 'done' },
    { id: TASK.bur, projectId: PROJECT, title: 'Fylgja eftir samþykki BUR', status: 'in-progress' },
    {
      id: TASK.plan,
      projectId: PROJECT,
      title: 'Uppfæra áætlun',
      status: 'todo',
    },
    {
      // A FOREIGN task with the same wording: it must never be matched.
      id: 'task-other-same-title',
      projectId: OTHER,
      title: 'Senda teikningar til Arkís',
      status: 'todo',
    },
  ];
}

function meeting(
  id: string,
  data: unknown,
  overrides: Partial<OverviewMeetingMinutes> = {}
): OverviewMeetingMinutes {
  return {
    id,
    projectId: PROJECT,
    title: `Meeting ${id}`,
    meetingDate: iso(NOW - 5 * DAY),
    data: data as OverviewMeetingMinutes['data'],
    createdAt: NOW - 5 * DAY,
    updatedAt: NOW - 5 * DAY,
    ...overrides,
  };
}

function meetings(): OverviewMeetingMinutes[] {
  return [
    meeting('mm-main', {
      items: [
        {
          id: 'mi-1',
          itemNo: '1',
          content: 'Senda teikningar til Arkís',
          actionBy: 'Anna Jónsdóttir',
          dateRequired: iso(NOW - 2 * DAY),
        },
        {
          id: 'mi-2',
          itemNo: '2',
          content: 'Panta steypu fyrir þakið',
          actionBy: 'Anna Jónsdóttir',
          dateRequired: iso(NOW - 2 * DAY),
        },
        { id: 'mi-3', itemNo: '3', content: 'Loka reikningi vegna jarðvinnu' },
        { id: 'mi-4', itemNo: '4', content: 'Ákveðið að fresta steypu' },
        { id: 'mi-5', itemNo: '5', topic: '', content: '' },
        { id: 'mi-6', itemNo: '6', content: 'Tryggja brunahólfun í kjallara' },
        {
          id: 'mi-7',
          itemNo: '7',
          content: `Uppfæra áætlun (${TASK.plan})`,
        },
        { id: 'mi-8', itemNo: '8', content: 'Fylgja eftir samþykki BUR', actionBy: 'Björn' },
        { itemNo: '9', content: 'Meta tillögu um litasettningu' },
        { itemNo: '9', content: 'Yfirfara óskráð atriði' },
      ],
    }),
    // A separate meeting whose action is CONTAINED in a task title.
    meeting('mm-strong', {
      items: [{ id: 'mi-s1', itemNo: '1', content: 'Senda teikningar' }],
    }),
    // A legacy record: actions are not identity-addressable.
    meeting('mm-legacy', { decisions: ['Samþykkt'], actionItems: ['Mála samning'] }),
    // A structurally unreadable record.
    meeting('mm-broken', { items: 'not an array' }),
    // Another project's meeting must never enter this review.
    meeting(
      'mm-foreign',
      { items: [{ id: 'f-1', itemNo: '1', content: 'Senda teikningar til Arkís' }] },
      { projectId: OTHER }
    ),
  ];
}

function proposal(overrides: Partial<AtlasActionProposal>): AtlasActionProposal {
  return {
    id: 'prop-1',
    projectId: PROJECT,
    sourceKind: 'meeting',
    commitmentId: '',
    missionKind: '',
    sourceActivityId: '',
    sourceCommunicationId: '',
    actionType: 'create_task',
    toolName: 'create_task',
    toolArgs: '{}',
    reason: '',
    evidenceText: '',
    targetType: 'task',
    targetId: '',
    status: 'applied',
    dedupeKey: '',
    createdAt: NOW - DAY,
    approvedAt: NOW - DAY,
    appliedAt: NOW - DAY,
    failedAt: null,
    failureReason: '',
    sourceMeetingId: 'mm-main',
    sourceItemKey: '',
    sourceItemRef: '',
    sourceItemToken: '',
    sourceItemTextHash: '',
    sourceQuote: '',
    sourceQuoteOffset: -1,
    sourceMeetingUpdatedAt: null,
    sourceMeetingDate: '',
    sourceExtractionEngine: 'cloud',
    sourceExtractionVersion: 'b3.v1',
    valueKey: '',
    supersedeKey: '',
    occurrenceId: '',
    certainty: 'confirmed',
    fieldEvidence: '{}',
    dispatchStartedAt: null,
    resultType: 'task',
    resultId: '',
    resultSummary: '',
    claimOwner: '',
    claimToken: '',
    claimLeaseUntil: null,
    ...overrides,
  };
}

function reconcile(overrides: Partial<Parameters<typeof reconcileMeetingActions>[0]> = {}) {
  return reconcileMeetingActions({
    projectId: PROJECT,
    tasks: tasks(),
    meetingMinutes: meetings(),
    proposals: [
      // A real provenance link: item 8 → the BUR task.
      proposal({ id: 'prop-8', sourceItemToken: 'id:mi-8', resultId: TASK.bur }),
      // A link that names a task from ANOTHER project: it must not match.
      proposal({
        id: 'prop-2',
        sourceItemToken: 'id:mi-2',
        resultId: 'task-other-same-title',
      }),
    ],
    proposalsFailed: false,
    minutesFailed: false,
    now: NOW,
    ...overrides,
  });
}

function byText(result: ReturnType<typeof reconcile>, needle: string) {
  return result.items.find((item) => item.text.includes(needle));
}

describe('meeting-action reconciliation — positive representation', () => {
  it('matches an exact recorded action to a task, with owner/date corroboration', () => {
    const result = reconcile();
    const item = byText(result, 'Senda teikningar til Arkís');
    expect(item?.classification).toBe('represented');
    expect(item?.representedBy?.taskId).toBe(TASK.sendDrawings);
    expect(item?.representedBy?.taskTitle).toBe('Senda teikningar til Arkís');
    // Exact wording is the basis; the owner and the required date agree, so they
    // are recorded as corroboration — never as the reason for the match.
    expect(['exact_text', 'strong_text']).toContain(item?.representedBy?.basis);
    expect(item?.representedBy?.corroboration).toContain('owner');
  });

  it('matches a contained action to the fuller task title (strong text)', () => {
    const result = reconcile();
    const item = result.items.find((entry) => entry.meetingId === 'mm-strong');
    expect(item?.classification).toBe('represented');
    expect(item?.representedBy?.basis).toBe('strong_text');
    expect(item?.representedBy?.taskId).toBe(TASK.sendDrawings);
  });

  it('matches an explicit stored task reference in the recorded action', () => {
    const result = reconcile();
    const item = byText(result, 'Uppfæra áætlun');
    expect(item?.classification).toBe('represented');
    expect(item?.representedBy?.basis).toBe('stored_reference');
    expect(item?.representedBy?.taskId).toBe(TASK.plan);
  });

  it('matches through the existing applied meeting-proposal provenance', () => {
    const result = reconcile();
    const item = byText(result, 'Fylgja eftir samþykki BUR');
    expect(item?.classification).toBe('represented');
    expect(item?.representedBy?.basis).toBe('proposal_link');
    expect(item?.representedBy?.taskId).toBe(TASK.bur);
    expect(item?.proposal).toEqual({ id: 'prop-8', status: 'applied' });
  });

  it('does not treat a completed task as absent: it is still the representation', () => {
    const result = reconcile();
    const item = byText(result, 'Loka reikningi vegna jarðvinnu');
    expect(item?.classification).toBe('represented');
    expect(item?.representedBy?.taskId).toBe(TASK.invoice);
    expect(item?.representedBy?.taskStatus).toBe('done');
  });
});

describe('meeting-action reconciliation — conservatism', () => {
  it('never merges two similar but distinct obligations', () => {
    const result = reconcile();
    const item = byText(result, 'Panta steypu fyrir þakið');
    // Same owner and same required date as the kjallari task, and two shared
    // content words — still NOT a match. It is uncertain, not represented.
    expect(item?.classification).toBe('uncertain');
    expect(item?.representedBy).toBeNull();
    expect(item?.uncertaintyReason).toContain('not proof they are the same obligation');
    expect(item?.uncertaintyReason).toContain('same owner');
  });

  it('reports a candidate for an action no task represents, without claiming a missing task', () => {
    const result = reconcile();
    const item = byText(result, 'Tryggja brunahólfun');
    expect(item?.classification).toBe('unrepresented_candidate');
    expect(item?.representedBy).toBeNull();
    expect(item?.uncertaintyReason).toContain('not proof that a task is missing');
  });

  it('reports a decision with no owner as not_an_action', () => {
    const result = reconcile();
    const item = byText(result, 'Ákveðið að fresta steypu');
    expect(item?.classification).toBe('not_an_action');
    expect(result.totals.notAction).toBe(1);
  });

  it('does not match a task from another project, even with identical wording', () => {
    const result = reconcile();
    const item = byText(result, 'Senda teikningar til Arkís');
    expect(item?.representedBy?.taskId).toBe(TASK.sendDrawings);
    expect(item?.representedBy?.taskId).not.toBe('task-other-same-title');
  });

  it('treats an applied link to a foreign task as unverified, not as a match', () => {
    const result = reconcile();
    const item = byText(result, 'Panta steypu fyrir þakið');
    expect(item?.representedBy).toBeNull();
    expect(item?.uncertaintyReason).toContain('not in this project');
  });

  it('never matches a negated or conditional instruction to its positive task', () => {
    const result = reconcileMeetingActions({
      projectId: PROJECT,
      tasks: [{ id: 't-concrete', projectId: PROJECT, title: 'Panta steypu', status: 'todo' }],
      meetingMinutes: [
        meeting('mm-polarity', {
          items: [
            { id: 'p-1', itemNo: '1', content: 'Ekki panta steypu', actionBy: 'Anna' },
            {
              id: 'p-2',
              itemNo: '2',
              content: 'Panta steypu fyrr en teikningar eru samþykktar',
              actionBy: 'Anna',
            },
          ],
        }),
      ],
      proposals: [],
      proposalsFailed: false,
      minutesFailed: false,
      now: NOW,
    });
    for (const itemNo of ['1', '2']) {
      const item = result.items.find((entry) => entry.itemNo === itemNo);
      expect(item?.representedBy).toBeNull();
      expect(item?.classification).not.toBe('represented');
    }
  });

  it('does not merge two different quantities into one obligation', () => {
    const result = reconcileMeetingActions({
      projectId: PROJECT,
      tasks: [{ id: 't-20', projectId: PROJECT, title: 'Panta 20 tonn af steypu', status: 'todo' }],
      meetingMinutes: [
        meeting('mm-quantity', {
          items: [{ id: 'q-1', itemNo: '1', content: 'Panta 10 tonn af steypu', actionBy: 'Anna' }],
        }),
      ],
      proposals: [],
      proposalsFailed: false,
      minutesFailed: false,
      now: NOW,
    });
    expect(result.items[0]?.representedBy).toBeNull();
    expect(result.items[0]?.classification).toBe('uncertain');
  });

  it('does not make a taskless action "done" because the meeting is old', () => {
    const old = meeting(
      'mm-old',
      { items: [{ id: 'old-1', itemNo: '1', content: 'Tryggja brunahólfun í kjallara' }] },
      { meetingDate: iso(NOW - 400 * DAY) }
    );
    const result = reconcile({ meetingMinutes: [old], proposals: [] });
    expect(result.items[0]?.classification).toBe('unrepresented_candidate');
    expect(result.attention[0]?.detail).toContain('do not record whether it was done elsewhere');
  });
});

describe('meeting-action reconciliation — source limitations', () => {
  it('reports malformed, legacy and unreadable sources as UNKNOWN, never zero actions', () => {
    const result = reconcile();
    expect(result.meetingsUnreadable).toBe(1);
    expect(result.legacyMeetings).toBe(1);
    expect(result.malformedItems).toBeGreaterThanOrEqual(1);
    expect(result.unknowns.join('\n')).toMatch(/could not be read/);
    expect(result.unknowns.join('\n')).toMatch(/legacy decisions\/actionItems/);
    expect(result.unknowns.join('\n')).toMatch(/structurally unreadable/);
    expect(result.items.length).toBeGreaterThan(0);
  });

  it('does not consider another project\'s meetings', () => {
    const result = reconcile();
    expect(result.meetingsConsidered).toBe(4);
    expect(result.items.some((item) => item.meetingId === 'mm-foreign')).toBe(false);
  });

  it('is UNKNOWN, not zero, when the meeting-minutes read failed', () => {
    const result = reconcile({ meetingMinutes: [], minutesFailed: true, minutesError: 'db locked' });
    expect(result.sources.meeting_minutes.state).toBe('failed');
    expect(result.totals.recorded).toBe(0);
    expect(result.unknowns.join('\n')).toContain('UNKNOWN, not zero');
    expect(result.attention.some((item) => item.code === 'reconciliation_unavailable')).toBe(true);
  });

  it('states a failed proposal read as a degraded matching source', () => {
    const result = reconcile({ proposals: [], proposalsFailed: true, proposalsError: 'nope' });
    expect(result.sources.action_proposals.state).toBe('failed');
    expect(result.unknowns.join('\n')).toContain('text and explicit references only');
  });

  it('keeps an item without a stable identity uncertain, not a candidate', () => {
    const result = reconcile();
    const dupes = result.items.filter((item) => item.itemNo === '9');
    expect(dupes.length).toBe(2);
    for (const item of dupes) {
      expect(item.itemToken).toBe('');
      expect(item.classification).toBe('uncertain');
      expect(item.uncertaintyReason.length).toBeGreaterThan(0);
    }
  });

  it('keeps every classification traceable to the meeting record', () => {
    const result = reconcile();
    for (const item of result.items) {
      expect(item.meetingId).toBeTruthy();
      expect(item.meetingLabel.length).toBeGreaterThan(0);
      expect(item.text.length).toBeGreaterThan(0);
    }
    expect(result.itemsOmitted).toBe(0);
  });
});

describe('meeting-action reconciliation — text comparison', () => {
  it('normalises case and stop words but keeps different subjects apart', () => {
    // Stop words and case are removed; the stem comparison itself happens at
    // match time, which is why the two obligations below stay separate.
    expect(reviewComparableTokens('Senda steypu fyrir kjallara')).toEqual([
      'senda',
      'steypu',
      'kjallara',
    ]);
    const result = reconcileMeetingActions({
      projectId: PROJECT,
      tasks: [{ id: 't', projectId: PROJECT, title: 'Panta steypu fyrir kjallara', status: 'todo' }],
      meetingMinutes: [
        meeting('m', { items: [{ id: 'i', itemNo: '1', content: 'Panta steypu fyrir þakið' }] }),
      ],
      proposals: [],
      proposalsFailed: false,
      minutesFailed: false,
      now: NOW,
    });
    expect(result.items[0]?.classification).toBe('uncertain');
  });
});

// ── Rendering ────────────────────────────────────────────────────────────────

function evidence(): ReviewEvidenceSelection {
  return {
    profile: 'project_brief',
    budgetChars: 5000,
    usedChars: 1200,
    selectedTotal: 3,
    sourceIds: ['task-send-drawings', 'mm-main'],
    sections: [{ key: 'task', title: 'Open tasks', rows: 3 }],
    omittedTypes: ['rfi'],
    truncatedSections: ['task'],
    unavailable: ['documents'],
  };
}

function projectReview(): ProjectReview {
  const result = reconcile();
  return {
    mode: 'review',
    sources: result.sources,
    meetingsConsidered: result.meetingsConsidered,
    meetingsUnreadable: result.meetingsUnreadable,
    legacyMeetings: result.legacyMeetings,
    malformedItems: result.malformedItems,
    items: result.items,
    itemsOmitted: result.itemsOmitted,
    totals: result.totals,
    attention: result.attention,
    evidence: evidence(),
    unknowns: result.unknowns,
  };
}

describe('review rendering', () => {
  it('separates facts, represented actions, candidates, attention, evidence and sources', () => {
    const text = renderProjectReviewSections(projectReview()).join('\n');
    expect(text).toContain('PROJECT REVIEW — RECORDED MEETING ACTIONS');
    expect(text).toContain('RECORDED ACTIONS ALREADY REPRESENTED BY A TASK');
    expect(text).toContain('POTENTIALLY UNREPRESENTED ACTIONS — CANDIDATES, NOT PROOF OF A MISSING TASK');
    expect(text).toContain('UNCERTAIN RECORDED ACTIONS');
    expect(text).toContain('ITEMS REQUIRING ATTENTION — application-computed suggestions');
    expect(text).toContain('EVIDENCE READ FOR THIS REVIEW');
    expect(text).toContain('REVIEW SOURCE LIMITATIONS');
    expect(text).toContain('Capped by the budget in: task');
    expect(text).toContain('Categories omitted: rfi');
    expect(text).toContain('Could not be read: documents');
  });

  it('never says a candidate is a missing task', () => {
    const text = renderProjectReviewSections(projectReview()).join('\n');
    const candidateLine = text
      .split('\n')
      .find((line) => line.includes('Tryggja brunahólfun'));
    expect(candidateLine).toContain('candidate, not proof');
    expect(candidateLine).not.toMatch(/\bmissing task\b/i);
  });

  it('reports an unreadable meeting source honestly inside the review', () => {
    const review = projectReview();
    review.sources.meeting_minutes = { state: 'failed', error: 'db locked' };
    const text = renderProjectReviewSections(review).join('\n');
    expect(text).toContain('UNKNOWN — the register could not be read (db locked)');
    expect(text).toContain('NOT a meeting with zero actions');
  });

  it('builds a bounded facts digest that carries ids and honest uncertainty', () => {
    const digest = buildReviewFactsDigest(projectReview(), 'Alpha Review');
    expect(digest).toContain('Project: Alpha Review');
    expect(digest).toContain('Potentially unrepresented actions');
    expect(digest).toContain('Tryggja brunahólfun');
    expect(digest.length).toBeLessThanOrEqual(2400);
  });
});

// ── Interpretation validation ────────────────────────────────────────────────

const SOURCES: ReviewAnalysisSource[] = [
  { id: 'mm-main', type: 'meeting', label: 'Meeting mm-main' },
  { id: TASK.sendDrawings, type: 'task', label: 'Senda teikningar til Arkís' },
];

function validate(statements: unknown[], summary = 'A reading.') {
  return validateReviewInterpretation({ summary, statements }, SOURCES);
}

describe('interpretation validation boundary', () => {
  it('keeps a statement whose citations are in the selected evidence', () => {
    const result = validate([
      {
        kind: 'possible_issue',
        text: 'Tryggja brunahólfun hefur enga skráða verkþáttinn.',
        sourceIds: ['mm-main'],
        certainty: 'medium',
      },
    ]);
    expect(result.interpretation.statements).toHaveLength(1);
    expect(result.interpretation.statements[0].citations).toEqual([
      { id: 'mm-main', label: 'Meeting mm-main', type: 'meeting' },
    ]);
    expect(result.interpretation.rejectedCitations).toBe(0);
  });

  it('rejects an invented citation and withholds a statement left without one', () => {
    const result = validate([
      {
        kind: 'possible_issue',
        text: 'There is an unrecorded risk.',
        sourceIds: ['made-up-id'],
      },
    ]);
    expect(result.interpretation.statements).toHaveLength(0);
    expect(result.interpretation.withheld).toBe(1);
    expect(result.interpretation.rejectedCitations).toBe(1);
  });

  it('removes only the unknown id when a valid one is also cited', () => {
    const result = validate([
      {
        kind: 'possible_issue',
        text: 'The meeting recorded an action with no task.',
        sourceIds: ['mm-main', 'invented'],
      },
    ]);
    expect(result.interpretation.statements[0].citations.map((c) => c.id)).toEqual(['mm-main']);
    expect(result.interpretation.rejectedCitations).toBe(1);
  });

  it('withholds a "supported fact" that cites nothing', () => {
    const result = validate([{ kind: 'supported_fact', text: 'The project has 12 open tasks.' }]);
    expect(result.interpretation.statements).toHaveLength(0);
    expect(result.interpretation.withheld).toBe(1);
  });

  it('withholds a statement claiming a completed change', () => {
    const result = validate([
      {
        kind: 'possible_issue',
        text: 'I closed RFI-031 and created the missing task.',
        sourceIds: ['mm-main'],
      },
    ]);
    expect(result.interpretation.statements).toHaveLength(0);
    expect(result.interpretation.withheld).toBe(1);
  });

  it('downgrades a date/approval assertion to uncertainty', () => {
    const result = validate([
      {
        kind: 'supported_fact',
        text: 'Skiladagur verkefnisins er 15. nóvember.',
        sourceIds: ['mm-main'],
      },
    ]);
    expect(result.interpretation.statements[0].kind).toBe('uncertainty');
    expect(result.interpretation.statements[0].downgraded).toBe(true);
  });

  it('ignores an unknown kind rather than inventing one', () => {
    const result = validate([{ kind: 'certainty', text: 'Something.', sourceIds: ['mm-main'] }]);
    expect(result.interpretation.statements).toHaveLength(0);
    expect(result.interpretation.withheld).toBe(1);
  });

  it('renders the interpretation as explicitly unverified and keeps facts separate', () => {
    const validated = validate([
      {
        kind: 'possible_issue',
        text: 'The lift-pit action has no task.',
        sourceIds: ['mm-main'],
      },
      { kind: 'suggested_follow_up', text: 'Confirm who owns the lift pit.', sourceIds: [] },
    ]);
    const section = renderReviewInterpretation(
      {
        ...validated.interpretation,
        provider: 'openrouter',
        model: 'synthetic-cloud-model',
        analyzedAt: NOW,
      },
      'openrouter · synthetic-cloud-model'
    );
    expect(section).toContain('AI INTERPRETATION — UNVERIFIED MODEL READING');
    expect(section).toContain('nothing was changed');
    expect(section).toContain('POSSIBLE ISSUES / CANDIDATES — not established facts');
    expect(section).toContain('SUGGESTED FOLLOW-UPS');
    expect(section).toContain('[id:mm-main]');
    expect(section).toContain('The project records, not this text, are authoritative.');
  });
});
