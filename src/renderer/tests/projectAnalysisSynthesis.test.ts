/**
 * ONE ATLAS — the broad project-analysis synthesis contract.
 *
 * The new route reuses the ONE bounded interpretation/validation pipeline. These
 * cases pin the parts a model cannot be trusted with: the five questions are in
 * the prompt, only selected ids may be cited, a completed-change claim is
 * withheld, and the Icelandic analysis is rendered with the facts/inferences/
 * unknowns separation the owner asked for.
 */
import { describe, expect, it } from 'vitest';
import {
  buildReviewAnalysisPrompt,
  renderReviewInterpretation,
  validateReviewInterpretation,
  type ReviewAnalysisInput,
  type ReviewAnalysisSource,
} from '../lib/projectIntelligence/reviewAnalysis';

const SOURCES: ReviewAnalysisSource[] = [
  { id: 'task-1', type: 'task', label: 'Fullnaðarhönnun (BUR/LAG/RAF)' },
  { id: 'risk-1', type: 'risk', label: 'Seinkun hönnunar' },
  { id: 'doc-1', type: 'document', label: 'G9 - Hönnunarfundur - nr 006.pdf' },
  { id: 'doc-2', type: 'document', label: '00_Taeknilegur_grundvollur.docx' },
];

const INPUT: ReviewAnalysisInput = {
  projectId: 'project-1',
  projectName: 'G9 - Ölgerðin',
  requestText:
    'Farðu ítarlega yfir verkefnið: verkefnaskrá, áhættur, fundargerðir og skjöl í öllum Notebook-möppum. Ekki breyta neinu.',
  factsDigest:
    'Project: G9 - Ölgerðin\nTasks: 34 total, 21 open, 6 overdue.\nRisks: 1 recorded, 0 open.\nLinked Notebook folders (2): Fundargerðir: 12 document(s); Ölgerðin — skjöl: 30 document(s).',
  evidenceText: 'Selected evidence text.',
  sources: SOURCES,
  notebooks: [
    { id: 'kb-1', name: 'Fundargerðir', documentCount: 12 },
    { id: 'kb-2', name: 'Ölgerðin — skjöl', documentCount: 30 },
  ],
  mode: 'analysis',
  language: 'is',
};

describe('analysis prompt', () => {
  it('asks for the owner’s five questions and the facts/inference/unknown split', () => {
    const { system, user } = buildReviewAnalysisPrompt(INPUT);
    expect(system).toContain('The real current status of the project');
    expect(system).toContain('most important unresolved tasks and risks');
    expect(system).toContain('NOT reflected in the');
    expect(system).toContain('Contradictions, gaps or uncertainty');
    expect(system).toContain('Recommended next actions');
    expect(system).toContain('supported_fact');
    expect(system).toContain('possible_issue');
    expect(system).toContain('uncertainty');
    expect(system).toContain('suggested_follow_up');
    expect(system).toContain('NEVER state that an action');
    const packet = JSON.parse(user);
    expect(packet.mode).toBe('analysis');
    expect(packet.linked_notebooks).toEqual([
      { id: 'kb-1', name: 'Fundargerðir', documentCount: 12 },
      { id: 'kb-2', name: 'Ölgerðin — skjöl', documentCount: 30 },
    ]);
    expect(packet.allowed_source_ids.map((s: { id: string }) => s.id)).toEqual([
      'task-1',
      'risk-1',
      'doc-1',
      'doc-2',
    ]);
  });

  it('keeps the review prompt unchanged when no mode is supplied', () => {
    const { system } = buildReviewAnalysisPrompt({ ...INPUT, mode: undefined });
    expect(system).toContain('DETERMINISTIC project review');
    expect(system).not.toContain('WHAT THE ANSWER MUST COVER');
  });
});

describe('analysis validation', () => {
  it('keeps a cited supported fact and a cited recommendation', () => {
    const result = validateReviewInterpretation(
      {
        summary: 'Verkefnið er á áætlun en hönnun er sex dögum á eftir tíma.',
        statements: [
          {
            kind: 'supported_fact',
            text: 'Fullnaðarhönnun er sex dögum yfir tíma.',
            sourceIds: ['task-1'],
            certainty: 'high',
          },
          {
            kind: 'suggested_follow_up',
            text: 'Ákveða ætti næsta skref í fullnaðarhönnun.',
            sourceIds: ['task-1'],
            certainty: 'medium',
          },
        ],
      },
      SOURCES,
      { maxStatements: 18, maxSummaryChars: 700 }
    );
    expect(result.interpretation.statements).toHaveLength(2);
    expect(result.interpretation.statements[0].citations[0].id).toBe('task-1');
  });

  it('rejects an invented citation', () => {
    const result = validateReviewInterpretation(
      {
        summary: 'Samantekt',
        statements: [
          {
            kind: 'supported_fact',
            text: 'Eitthvað sem er ekki í gögnunum.',
            sourceIds: ['invented-id'],
          },
        ],
      },
      SOURCES
    );
    expect(result.interpretation.statements).toHaveLength(0);
    expect(result.interpretation.rejectedCitations).toBe(1);
  });

  it('withholds a supported fact with no citation', () => {
    const result = validateReviewInterpretation(
      {
        summary: 'Samantekt',
        statements: [{ kind: 'supported_fact', text: 'Óstudd fullyrðing.' }],
      },
      SOURCES
    );
    expect(result.interpretation.statements).toHaveLength(0);
    expect(result.interpretation.withheld).toBe(1);
  });

  it('withholds a completed-change claim', () => {
    const result = validateReviewInterpretation(
      {
        summary: 'Samantekt',
        statements: [
          {
            kind: 'supported_fact',
            text: 'Ég uppfærði verkþáttinn og lokaði áhættunni.',
            sourceIds: ['task-1'],
          },
        ],
      },
      SOURCES
    );
    expect(result.interpretation.statements).toHaveLength(0);
    expect(result.interpretation.withheld).toBe(1);
  });

  it('downgrades a date or approval assertion to uncertainty', () => {
    const result = validateReviewInterpretation(
      {
        summary: 'Samantekt',
        statements: [
          {
            kind: 'supported_fact',
            text: 'Samþykki liggur fyrir og skiladagur er 15.11.2026.',
            sourceIds: ['task-1'],
          },
        ],
      },
      SOURCES
    );
    expect(result.interpretation.statements[0].kind).toBe('uncertainty');
    expect(result.interpretation.statements[0].downgraded).toBe(true);
  });
});

describe('Icelandic analysis rendering', () => {
  it('shows the separated headings and a real citation', () => {
    const interpretation = {
      summary: 'Verkefnið er í vinnslu en hönnun er á eftir tíma.',
      statements: [
        {
          kind: 'supported_fact' as const,
          text: 'Fullnaðarhönnun er sex dögum yfir tíma.',
          citations: [{ id: 'task-1', label: 'Fullnaðarhönnun', type: 'task' }],
          certainty: 'high' as const,
          downgraded: false,
        },
        {
          kind: 'uncertainty' as const,
          text: 'Ekki liggur fyrir hvort brunahönnuður hefur staðfest flóttaleið.',
          citations: [{ id: 'doc-1', label: 'G9 - Hönnunarfundur - nr 006.pdf', type: 'document' }],
          certainty: 'medium' as const,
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
    expect(text).toContain('STÖÐUMAT — TÚLKUN LÍKANS');
    expect(text).toContain('STAÐREYNDIR ÚR GÖGNUM');
    expect(text).toContain('ÓVISSA');
    expect(text).toContain('[id:task-1]');
    expect(text).toContain('[id:doc-1]');
    expect(text).toContain('Verkefnaskrárnar, ekki þessi texti, eru réttmætar');
  });
});
