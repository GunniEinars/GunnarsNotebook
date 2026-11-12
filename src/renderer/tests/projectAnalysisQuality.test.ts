/**
 * The owner's 2026-11-11 adversarial review of the real G9 analysis.
 *
 * These are the properties that turned a technically-successful turn into an
 * untrustworthy one: a 33k-character answer that repeated the whole register,
 * a reconciliation HYPOTHESIS stated as "24 missing tasks", the register's
 * 2026-10-13 meeting date presented as the newest meeting while the linked
 * Notebook held minutes through 2026-11-03, and a source coverage block that
 * named documents the model then said were "not shown".
 */
import { describe, expect, it } from 'vitest';
import {
  buildReviewAnalysisPrompt,
  renderReviewInterpretation,
  validateReviewInterpretation,
  type ReviewInterpretation,
  type ReviewAnalysisInput,
  type ReviewAnalysisSource,
} from '../lib/projectIntelligence/reviewAnalysis';
import { isoDateFromDocumentName, meetingCoverageDigest } from '../lib/projectIntelligence/reviewGather';

const SOURCES: ReviewAnalysisSource[] = [
  { id: 'meeting-1', type: 'meeting', label: 'G9 - Hönnunarfundur 004 (2026-10-13)' },
  { id: 'meeting-2', type: 'document', label: 'G9 - Hönnunarfundur - nr 007 - 20261103' },
  { id: 'task-1', type: 'task', label: 'V02 - Brunahólfun og kröfur til nýrra brunahurða í opum' },
];

const INPUT: ReviewAnalysisInput = {
  projectId: 'project-1',
  projectName: 'G9 - Ölgerðin',
  requestText: 'Farðu ítarlega yfir verkefnið og gefðu mér hnitmiðað stöðumat.',
  factsDigest: 'Project: G9 - Ölgerðin\nTasks: 34 total, 21 open.',
  evidenceText: 'Selected evidence.',
  sources: SOURCES,
  mode: 'analysis',
  language: 'is',
  newestRegisterMeetingDateIso: '2026-10-13',
  meetingDocumentsNotInRegister: [
    {
      id: 'meeting-1',
      label: 'G9 - Hönnunarfundur - nr 001 - 20260921',
      notebookName: 'Fundargerðir',
      dateIso: '2026-09-21',
    },
    {
      id: 'meeting-2',
      label: 'G9 - Hönnunarfundur - nr 007 - 20261103',
      notebookName: 'Fundargerðir',
      dateIso: '2026-11-03',
    },
  ],
  latestMeetingDocument: {
    id: 'meeting-2',
    label: 'G9 - Hönnunarfundur - nr 007 - 20261103',
    notebookName: 'Fundargerðir',
    dateIso: '2026-11-03',
    excerpt: '3.11.2026: Áfram unnið að deilum og gögnum vegna gata milli G9 og G11.',
  },
};

describe('the analysis packet states the meeting-document gap', () => {
  it('carries the newest meeting document and the register date', () => {
    const packet = JSON.parse(buildReviewAnalysisPrompt(INPUT).user);
    expect(packet.newest_register_meeting_date).toBe('2026-10-13');
    expect(packet.latest_meeting_document.date).toBe('2026-11-03');
    expect(packet.latest_meeting_document.id).toBe('meeting-2');
    expect(packet.meeting_documents_not_in_register).toHaveLength(2);
    expect(packet.meeting_documents_not_in_register[1].date).toBe('2026-11-03');
  });

  it('names a newer document as making the register incomplete and lists the exact gap', () => {
    const digest = meetingCoverageDigest(
      '2026-10-13',
      INPUT.latestMeetingDocument,
      INPUT.meetingDocumentsNotInRegister,
      ['2026-09-29', '2026-10-06', '2026-10-13']
    );
    expect(digest).toContain('2026-11-03');
    expect(digest).toContain('INCOMPLETE');
    expect(digest).toContain('no matching register row: 2');
    expect(digest).toContain('Use THIS exact list');
  });

  it('parses the real meeting-document names', () => {
    expect(isoDateFromDocumentName('G9 - Hönnunarfundur - nr 007 - 20261103 (ID 550113).pdf')).toBe(
      '2026-11-03'
    );
    expect(isoDateFromDocumentName('G9 - Sérfundur - LAG - Niðurföll - 2026-10-20.pdf')).toBe(
      '2026-10-20'
    );
    expect(isoDateFromDocumentName('Project State')).toBeNull();
  });
});

describe('a reconciliation hypothesis is not a missing-task fact', () => {
  it('downgrades a count of unlinked actions to a possible issue', () => {
    const result = validateReviewInterpretation(
      {
        summary: 'Samantekt',
        statements: [
          {
            kind: 'supported_fact',
            text: '24 fundarverkefni vantar í verkefnaskrá og 0 eru tengd.',
            sourceIds: ['meeting-1'],
            certainty: 'high',
          },
          {
            kind: 'supported_fact',
            text: 'Von er á uppfærðum teikningum í næstu viku.',
            sourceIds: ['meeting-1'],
            certainty: 'high',
          },
        ],
      },
      SOURCES,
      { maxStatements: 12, maxStatementChars: 320 }
    );
    expect(result.interpretation.statements[0].kind).toBe('possible_issue');
    expect(result.interpretation.statements[1].kind).toBe('supported_fact');
  });

  it('renders the app-authored caveat under the summary', () => {
    const interpretation: ReviewInterpretation = {
      summary: 'Verkefnið er á hönnunarstigi.',
      statements: [],
      withheld: 0,
      rejectedCitations: 0,
      provider: 'deepseek',
      model: 'deepseek-flash',
      analyzedAt: 1_700_000_000_000,
    };
    const text = renderReviewInterpretation(interpretation, 'deepseek · deepseek-flash', {
      language: 'is',
      mode: 'analysis',
    });
    expect(text).toContain('ekki sönnun þess að verkþátt vanti');
  });
});

describe('the visible answer is concise and keeps navigation', () => {
  it('prints a citation once in a source key instead of repeating the label per statement', () => {
    const interpretation: ReviewInterpretation = {
      summary: 'Stutt staða.',
      statements: [
        {
          kind: 'supported_fact',
          text: 'Nýjasta fundargerðarskjal er frá 3.11.2026.',
          citations: [{ id: 'meeting-2', label: 'G9 - Hönnunarfundur - nr 007', type: 'document' }],
          certainty: 'high',
          downgraded: false,
        },
        {
          kind: 'supported_fact',
          text: 'V02 op eru skráð sem verkþættir.',
          citations: [{ id: 'task-1', label: 'V02 - Brunahólfun', type: 'task' }],
          certainty: 'high',
          downgraded: false,
        },
      ],
      withheld: 0,
      rejectedCitations: 0,
      provider: 'deepseek',
      model: 'deepseek-flash',
      analyzedAt: 1_700_000_000_000,
    };
    const text = renderReviewInterpretation(interpretation, 'deepseek · deepseek-flash', {
      language: 'is',
      mode: 'analysis',
    });
    // Compact markers on the statements, full labels once in Heimildir.
    expect(text).toContain(' [1]');
    expect(text).toContain(' [2]');
    expect(text.match(/G9 - Hönnunarfundur - nr 007/g)?.length).toBe(1);
    expect(text).toContain('[id:meeting-2]');
    expect(text).toContain('[id:task-1]');
  });

  it('caps analysis statements and statement length', () => {
    const statements = Array.from({ length: 20 }, (_, index) => ({
      kind: 'supported_fact',
      text: `Staðreynd ${index + 1}: ${'x'.repeat(500)}`,
      sourceIds: ['task-1'],
    }));
    const result = validateReviewInterpretation({ summary: 'S', statements }, SOURCES, {
      maxStatements: 12,
      maxStatementChars: 320,
    });
    expect(result.interpretation.statements).toHaveLength(12);
    for (const statement of result.interpretation.statements) {
      expect(Array.from(statement.text).length).toBeLessThanOrEqual(321);
    }
  });

  it('cuts an over-long statement at a word boundary, not mid-word', () => {
    const result = validateReviewInterpretation(
      {
        summary: 'S',
        statements: [
          {
            kind: 'possible_issue',
            text: `${'orð '.repeat(100)}${'x'.repeat(80)}`,
            sourceIds: ['task-1'],
          },
        ],
      },
      SOURCES,
      { maxStatements: 12, maxStatementChars: 380 }
    );
    const text = result.interpretation.statements[0].text;
    expect(text.endsWith('…')).toBe(true);
    // A hard cut would end in a fragment of the long unbroken word; a
    // word-boundary cut ends on the previous whole word.
    expect(text).not.toMatch(/x{5,}…/);
    expect(text).toMatch(/orð…$/);
  });
});
