/**
 * G9 analysis accuracy correction — the owner's 2026-11-12 review.
 *
 * These cases pin the four overstatements that survived 3.79.48:
 *   • "demolition is underway" inferred from a task status and a due date;
 *   • "major register defect" inferred from an unlinked-action count;
 *   • the 79/24 totals attributed to meeting 004 alone;
 *   • old drawing/wall names presented as current design truth.
 *
 * The app cannot decide entailment in general. It DOES own the narrow,
 * high-risk classes below, and it states the provenance boundary explicitly.
 */
import { describe, expect, it } from 'vitest';
import {
  renderAnalysisGrounding,
  renderReviewInterpretation,
  validateReviewInterpretation,
  type ReviewAnalysisSource,
} from '../lib/projectIntelligence/reviewAnalysis';
import {
  assessSourceFreshness,
  buildDeterministicAnalysisPriorities,
  buildDeterministicAnalysisSummary,
} from '../lib/projectIntelligence/reviewGather';
import { claimsPhysicalExecutionStarted } from '../lib/projectIntelligence/physicalWork';
import type { ReviewReconciliationScope } from '../lib/projectIntelligence/types';

const SOURCES: ReviewAnalysisSource[] = [
  { id: 'meeting-004', type: 'meeting', label: 'G9 - Hönnunarfundur 004 (2026-10-13)' },
  { id: 'meeting-007', type: 'document', label: 'G9 - Hönnunarfundur - nr 007 - 20261103' },
  { id: 'task-wall', type: 'task', label: 'Niðurrif á veggjum' },
  { id: 'doc-floorplan', type: 'document', label: 'G9 floorplan - wall removal and openings.jpg' },
];

const SCOPE: ReviewReconciliationScope = {
  meetingsConsidered: 3,
  meetingDates: ['2026-09-29', '2026-10-06', '2026-10-13'],
  meetingLabels: ['002', '003', '004'],
  recorded: 79,
  represented: 0,
  unrepresented: 24,
  uncertain: 48,
  notAction: 7,
};

const EVIDENCE_TEXT = [
  '- [document] G9 - Hönnunarfundur - nr 007 - 20261103 — unnið að gögnum [id:meeting-007]',
  '- [meeting] G9 - Hönnunarfundur 004 — 13.10.2026 [id:meeting-004]',
  '- [task] [in-progress] Niðurrif á veggjum — due 2026-12-22 [id:task-wall]',
  '- [document] G9 floorplan - wall removal and openings — Samþykkt af byggingarfulltrúa 25 JAN. 2022; VEGGUR V5; V01 - Niðurrif; V02 - Openings; V03 - Openings [id:doc-floorplan]',
].join('\n');

describe('physical execution is not inferred from a task status', () => {
  it('terminates on a positive sentence and rejects future/negated forms', () => {
    // A non-global RegExp with a while(exec) loop hung the renderer for 300s in
    // the first 3.79.49 acceptance run. This test fails by timeout if the
    // scanner regresses to a non-advancing regex.
    expect(claimsPhysicalExecutionStarted('Niðurrif á veggjum og tækjabúnaði er hafið.')).toBe(true);
    expect(claimsPhysicalExecutionStarted('Framkvæmdir eru hafnar á staðnum.')).toBe(true);
    expect(claimsPhysicalExecutionStarted('Niðurrif hefst á mánudag.')).toBe(false);
    expect(claimsPhysicalExecutionStarted('Engin heimild staðfestir að niðurrif sé hafið.')).toBe(false);
    expect(claimsPhysicalExecutionStarted('Áður en niðurrif hefst þarf að meta burð.')).toBe(false);
  });

  it('withholds "demolition has begun" when no cited passage says so', () => {
    const result = validateReviewInterpretation(
      {
        summary: 'Samantekt',
        statements: [
          {
            kind: 'supported_fact',
            text: 'Niðurrif á veggjum og tækjabúnaði er hafið og áætlað til loka desember 2026.',
            sourceIds: ['task-wall'],
            certainty: 'high',
          },
        ],
      },
      SOURCES,
      { evidenceText: EVIDENCE_TEXT, reconciliationScope: SCOPE }
    );
    expect(result.interpretation.statements).toHaveLength(0);
    expect(result.interpretation.unsupportedClaims).toBe(1);
  });

  it('keeps the claim when a cited passage explicitly confirms a start', () => {
    const result = validateReviewInterpretation(
      {
        summary: 'Samantekt',
        statements: [
          {
            kind: 'supported_fact',
            text: 'Niðurrif á veggjum er hafið samkvæmt skýrslu verkefnisins.',
            sourceIds: ['meeting-007'],
            certainty: 'high',
          },
        ],
      },
      SOURCES,
      {
        evidenceText:
          '- [document] G9 skýrsla — Framkvæmdir eru hafnar að hluta [id:meeting-007]',
        reconciliationScope: SCOPE,
      }
    );
    expect(result.interpretation.statements).toHaveLength(1);
    expect(result.interpretation.unsupportedClaims).toBe(0);
  });
});

describe('meeting-action matching is a hypothesis, not a register defect', () => {
  it('withholds "major register defect"', () => {
    const result = validateReviewInterpretation(
      {
        summary: 'Samantekt',
        statements: [
          {
            kind: 'possible_issue',
            text: 'Þetta er verulegur skráningargalli í verkefnaskránni.',
            sourceIds: ['meeting-004'],
          },
        ],
      },
      SOURCES,
      { evidenceText: EVIDENCE_TEXT, reconciliationScope: SCOPE }
    );
    expect(result.interpretation.statements).toHaveLength(0);
    expect(result.interpretation.unsupportedClaims).toBe(1);
  });

  it('withholds a total attributed to one meeting when three were considered', () => {
    const result = validateReviewInterpretation(
      {
        summary: 'Samantekt',
        statements: [
          {
            kind: 'suggested_follow_up',
            text: 'Fara yfir 24 mögulega óskráðar aðgerðir úr fundargerð 004.',
            sourceIds: ['meeting-004'],
          },
        ],
      },
      SOURCES,
      { evidenceText: EVIDENCE_TEXT, reconciliationScope: SCOPE }
    );
    expect(result.interpretation.statements).toHaveLength(0);
    expect(result.interpretation.unsupportedClaims).toBe(1);
  });

  it('keeps a statement that names the whole reconciliation scope', () => {
    const result = validateReviewInterpretation(
      {
        summary: 'Samantekt',
        statements: [
          {
            kind: 'possible_issue',
            text: 'Af 79 aðgerðum úr þremur fundargerðum eru 24 mögulega ótengdar verkþáttum.',
            sourceIds: ['meeting-004'],
          },
        ],
      },
      SOURCES,
      { evidenceText: EVIDENCE_TEXT, reconciliationScope: SCOPE }
    );
    expect(result.interpretation.statements).toHaveLength(1);
  });

  it('withholds a summary that calls the reconciliation a major defect', () => {
    const result = validateReviewInterpretation(
      {
        summary: 'Af 79 aðgerðum eru 24 óskráðar, sem er verulegur skráningargalli.',
        statements: [],
      },
      SOURCES,
      { evidenceText: EVIDENCE_TEXT, reconciliationScope: SCOPE }
    );
    expect(result.interpretation.summaryWithheld).toBe(true);
    expect(result.interpretation.summary).toBe('');
  });

  it('withholds a summary that attributes the total to meeting 004', () => {
    const result = validateReviewInterpretation(
      {
        summary: '24 mögulega óskráðar aðgerðir úr fundargerð 004 þarf að fara yfir.',
        statements: [],
      },
      SOURCES,
      { evidenceText: EVIDENCE_TEXT, reconciliationScope: SCOPE }
    );
    expect(result.interpretation.summaryWithheld).toBe(true);
  });
});

describe('basis is app-derived and rendered', () => {
  it('does not let a possible_issue call itself a verified source fact', () => {
    const result = validateReviewInterpretation(
      {
        summary: 'Staða.',
        statements: [
          {
            kind: 'possible_issue',
            basis: 'verified_source_fact',
            text: 'Þetta bendir til að eftirfylgni sé ekki rakin.',
            sourceIds: ['meeting-004'],
          },
        ],
      },
      SOURCES,
      { evidenceText: EVIDENCE_TEXT, reconciliationScope: SCOPE }
    );
    expect(result.interpretation.statements[0]?.basis).toBe('inference');
  });

  it('labels a supported fact, an inference and an open question', () => {
    const result = validateReviewInterpretation(
      {
        summary: 'Staða.',
        statements: [
          { kind: 'supported_fact', text: 'V02 op eru skráð sem verkþættir.', sourceIds: ['task-wall'] },
          { kind: 'possible_issue', text: 'Þetta gæti tafið verkefnið.', sourceIds: ['task-wall'] },
          { kind: 'uncertainty', text: 'Ekki liggur fyrir hvort BRU hefur staðfest flóttaleið.', sourceIds: ['meeting-007'] },
        ],
      },
      SOURCES,
      { evidenceText: EVIDENCE_TEXT, reconciliationScope: SCOPE }
    );
    expect(result.interpretation.statements.map((s) => s.basis)).toEqual([
      'verified_source_fact',
      'inference',
      'open_question',
    ]);
    const text = renderReviewInterpretation(
      {
        ...result.interpretation,
        provider: 'deepseek',
        model: 'deepseek-flash',
        analyzedAt: 1_700_000_000_000,
      },
      'deepseek · deepseek-flash',
      { language: 'is', mode: 'analysis', reconciliationScope: SCOPE }
    );
    expect(text).toContain('staðreynd úr heimild');
    expect(text).toContain('ályktun');
    expect(text).toContain('opin spurning');
  });
});

describe('source freshness is application-computed', () => {
  const drawingSources = [
    {
      id: 'doc-floorplan',
      label: 'G9 floorplan - wall removal and openings.jpg',
      notebookName: 'Ölgerðin - Vettvangsmyndir',
      dateIso: null,
      updated: Date.parse('2026-10-21T00:00:00Z'),
      text: 'Samþykkt af byggingarfulltrúa 25 JAN. 2022; VEGGUR V5; V01 - Niðurrif; V02 - Openings; V03 - Openings',
    },
    {
      id: 'doc-phase',
      label: 'G9 Current floor plan - phase 1 and 2 floor Niðurrif.png',
      notebookName: 'Ölgerðin - Vettvangsmyndir',
      dateIso: null,
      updated: Date.parse('2026-10-21T00:00:00Z'),
      text: 'Phase 1 / Phase 2. Veggur rifin og flói tekinn í rúmi.',
    },
  ];

  it('flags an old wall naming against the newest source and no newer revision', () => {
    const freshness = assessSourceFreshness({
      language: 'is',
      drawingSources,
      coverageSources: [],
      latestMeetingDocument: {
        id: 'meeting-007',
        label: 'G9 - Hönnunarfundur - nr 007 - 20261103',
        notebookName: 'Fundargerðir',
        dateIso: '2026-11-03',
        excerpt: 'Áfram unnið að gögnum.',
      },
      newestRegisterMeetingDateIso: '2026-10-13',
      tasks: [{ id: 'task-wall', title: 'Niðurrif á veggjum', status: 'in-progress', dueDate: Date.parse('2026-12-22') }],
    });
    expect(freshness).toBeDefined();
    expect(freshness?.currentDesignBaselineVerified).toBe(false);
    expect(freshness?.newerRevisionPresent).toBe(false);
    expect(freshness?.namingTokens).toContain('V01');
    expect(freshness?.namingTokens).toContain('V5');
    expect(freshness?.physicalExecutionConfirmed).toBe(false);
    expect(freshness?.physicalWorkMentioned).toBe(true);
    expect(freshness?.newestWallNamingDate).toBe('2022-01-25');
  });

  it('recognises a newer revision when one is present', () => {
    const freshness = assessSourceFreshness({
      language: 'is',
      drawingSources: [
        ...drawingSources,
        {
          id: 'doc-v05',
          label: 'G9 - Veggir - V05 - 20261101.pdf',
          notebookName: 'Ölgerðin — skjöl',
          dateIso: '2026-11-01',
          updated: Date.parse('2026-11-01T00:00:00Z'),
          text: 'V05 - Niðurrif; VEGGUR V5; sex op; Y6 fasi 2',
        },
      ],
      coverageSources: [],
      latestMeetingDocument: {
        id: 'meeting-007',
        label: 'G9 - Hönnunarfundur - nr 007',
        notebookName: 'Fundargerðir',
        dateIso: '2026-11-03',
        excerpt: '',
      },
      newestRegisterMeetingDateIso: '2026-10-13',
      tasks: [],
    });
    expect(freshness?.newerRevisionPresent).toBe(true);
    expect(freshness?.newerRevisionTokens).toContain('V05');
    expect(freshness?.namingTokens).toEqual(expect.arrayContaining(['Y6', 'Fasi 2']));
  });

  it('renders the missing/outdated-source block and the physical-execution caveat', () => {
    const freshness = assessSourceFreshness({
      language: 'is',
      drawingSources,
      coverageSources: [],
      latestMeetingDocument: {
        id: 'meeting-007',
        label: 'G9 - Hönnunarfundur - nr 007',
        notebookName: 'Fundargerðir',
        dateIso: '2026-11-03',
        excerpt: '',
      },
      newestRegisterMeetingDateIso: '2026-10-13',
      tasks: [{ id: 'task-wall', title: 'Niðurrif á veggjum', status: 'in-progress', dueDate: Date.parse('2026-12-22') }],
    });
    const text = renderAnalysisGrounding({
      language: 'is',
      reconciliationScope: SCOPE,
      ...(freshness ? { sourceFreshness: freshness } : {}),
      deterministicPriorities: ['Staðfesta nýjustu teikningar.'],
      includeReconciliation: true,
    });
    expect(text).toContain('LÍKAMLEG FRAMKVÆMD');
    expect(text).toContain('VANTANDI EÐA ÚRELAR HEIMILDIR');
    expect(text).toContain('Nýrri samþykkt teikning');
    expect(text).toContain('SAMRÆMING FUNDARVERKEFNA');
    expect(text).toContain('ekki staðfest');
  });

  it('builds a deterministic summary that does not claim a physical start', () => {
    const freshness = assessSourceFreshness({
      language: 'is',
      drawingSources,
      coverageSources: [],
      latestMeetingDocument: {
        id: 'meeting-007',
        label: 'G9 - Hönnunarfundur - nr 007',
        notebookName: 'Fundargerðir',
        dateIso: '2026-11-03',
        excerpt: '',
      },
      newestRegisterMeetingDateIso: '2026-10-13',
      tasks: [{ id: 'task-wall', title: 'Niðurrif á veggjum', status: 'in-progress', dueDate: Date.parse('2026-12-22') }],
    });
    const summary = buildDeterministicAnalysisSummary({
      projectName: 'G9 - Ölgerðin',
      tasks: [
        { id: 'task-wall', title: 'Niðurrif á veggjum', status: 'in-progress', dueDate: Date.parse('2026-12-22') },
      ],
      reconciliationScope: SCOPE,
      ...(freshness ? { sourceFreshness: freshness } : {}),
      latestMeetingDocument: {
        id: 'meeting-007',
        label: 'G9 - Hönnunarfundur - nr 007',
        notebookName: 'Fundargerðir',
        dateIso: '2026-11-03',
        excerpt: '',
      },
      newestRegisterMeetingDateIso: '2026-10-13',
      meetingDocumentsNotInRegister: [],
      language: 'is',
      now: Date.parse('2026-11-12T00:00:00Z'),
    });
    expect(summary).toContain('engin lesin heimild staðfestir');
    expect(summary).not.toMatch(/niðurrif[^.]*er hafið/i);
    expect(summary).toContain('3 fundargerð');
    expect(summary).toContain('tillaga forritsins');
  });

  it('builds fallback priorities for the freshness, register gap and candidates', () => {
    const freshness = assessSourceFreshness({
      language: 'is',
      drawingSources,
      coverageSources: [],
      latestMeetingDocument: {
        id: 'meeting-007',
        label: 'G9 - Hönnunarfundur - nr 007',
        notebookName: 'Fundargerðir',
        dateIso: '2026-11-03',
        excerpt: '',
      },
      newestRegisterMeetingDateIso: '2026-10-13',
      tasks: [],
    });
    const priorities = buildDeterministicAnalysisPriorities({
      tasks: [],
      reconciliationScope: SCOPE,
      ...(freshness ? { sourceFreshness: freshness } : {}),
      meetingDocumentsNotInRegister: [
        { id: 'meeting-007', label: '007', notebookName: 'Fundargerðir', dateIso: '2026-11-03' },
      ],
      language: 'is',
      now: Date.parse('2026-11-12T00:00:00Z'),
    });
    expect(priorities.join(' ')).toContain('24 mögulega ótengdar');
    expect(priorities.join(' ')).toContain('nýjustu samþykktu teikningar');
    expect(priorities.join(' ')).toContain('fundargerðarskjal');
  });
});
