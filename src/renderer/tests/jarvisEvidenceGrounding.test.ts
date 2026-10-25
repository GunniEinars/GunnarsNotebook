/**
 * Evidence grounding and truthful worker outcomes.
 *
 * The live CONDITIONAL acceptance concluded that "the 4B did not copy a supplied
 * risk id" after a risk worker produced 0 accepted findings / 9 rejected
 * references. The reproduction in `jarvisRiskGroundingLive.test.ts` shows the
 * model copied EVERY canonical id correctly; the validator refused the quotes
 * because a register's own machine field ("status: open", "riskScore: 12") is
 * only two words, and the prose floor was applied unchanged to a structured
 * excerpt. These are the rules that keep that from being re-attributed to the
 * model.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import {
  buildWorkerPrompt,
  isMeaningfulQuote,
  isStructuredFieldLine,
  validateWorkerFindings,
  type WorkerReply,
} from '../lib/jarvis/worker';
import { composeLocalEvidenceSummary } from '../lib/jarvis/synthesis';
import { JarvisEngine } from '../lib/jarvis/engine';
import { reconcilePlanAndSteps } from '../lib/jarvis/runIntegrity';
import type {
  JarvisPlan,
  JarvisRun,
  JarvisSource,
  JarvisStep,
} from '../lib/jarvis/types';

const PROJECT_ID = 'c208c403-371a-45c6-a55f-34e41c787c2f';

const RISK: JarvisSource = {
  id: '1d42287c-30f2-4e8e-8191-d6ff45eb75fd',
  kind: 'risk',
  label: 'Risk: Óvissa um brunahólfun [open]',
  projectId: PROJECT_ID,
  text: [
    'title: Óvissa um brunahólfun',
    'status: open',
    'riskScore: 12',
    'impact: 4',
    'description: Brunahólfun kjallara er óstaðfest og gæti krafist breytinga á veggjum og lofti.',
    'mitigation: Fá skriflegt svar frá hönnuði fyrir næsta samráðsfund.',
  ].join('\n'),
};

const RISK_2: JarvisSource = {
  id: 'b4b8fd16-7be6-40e7-ba49-aac0d8d45ac6',
  kind: 'risk',
  label: 'Risk: Kostnaðaraukning vegna jarðvinnu [open]',
  projectId: PROJECT_ID,
  text: [
    'title: Kostnaðaraukning vegna jarðvinnu',
    'status: open',
    'riskScore: 12',
    'impact: 4',
    'description: Jarðvinna hefur farið 18% yfir áætlun vegna aukins magns af fyllingu sem fannst við uppgröft.',
    'mitigation: Vinna breytingarskrá og fá samþykki verkkaupa fyrir aukaverki.',
  ].join('\n'),
};

const SOURCES = [RISK, RISK_2];

/** The exact shape the production 4B wrote on the failed live run. */
const LIVE_REPLY: WorkerReply = {
  summary: 'The risk register identifies open risks with scores.',
  findings: [
    {
      claim: 'The risk regarding uncertainty about basement excavation is open with a risk score of 12 and impact of 4.',
      evidence: [
        { sourceId: RISK.id, quote: 'status: open' },
        { sourceId: RISK.id, quote: 'riskScore: 12' },
        { sourceId: RISK.id, quote: 'impact: 4' },
      ],
      confidence: 1,
    },
    {
      claim: 'Earthworks have exceeded the plan by 18%.',
      evidence: [
        {
          sourceId: RISK_2.id,
          quote: 'Jarðvinna hefur farið 18% yfir áætlun vegna aukins magns af fyllingu sem fannst við uppgröft.',
        },
      ],
      confidence: 1,
    },
  ],
  uncertainties: [],
  contradictions: [],
};

describe('structured register evidence', () => {
  it('accepts ONE COMPLETE field line exactly as the app rendered it', () => {
    expect(isStructuredFieldLine('status: open', RISK.text!)).toBe(true);
    expect(isStructuredFieldLine('riskScore: 12', RISK.text!)).toBe(true);
    expect(isStructuredFieldLine('impact: 4', RISK.text!)).toBe(true);
    expect(isMeaningfulQuote('impact: 4', RISK.text!)).toBe(true);
  });

  it('still refuses a bare value, a fragment of a value, and a field from another source', () => {
    expect(isStructuredFieldLine('open', RISK.text!)).toBe(false);
    expect(isStructuredFieldLine('riskScore: 1', RISK.text!)).toBe(false);
    expect(isStructuredFieldLine('status: open', RISK_2.text!.replace('status: open', 'status: done'))).toBe(false);
    expect(isMeaningfulQuote('open', RISK.text!)).toBe(false);
    expect(isMeaningfulQuote('4', RISK.text!)).toBe(false);
    // A genuine two-word PROSE quote is still below the passage floor.
    expect(isMeaningfulQuote('Steypa C30/37', 'Steypa C30/37 í grunninn.')).toBe(false);
  });

  it('keeps the passage floor for real prose', () => {
    expect(isMeaningfulQuote('Vinnuáætlun er 40 dagar', 'Vinnuáætlun er 40 dagar og verktaki hefur ekki skilað.')).toBe(true);
    expect(isMeaningfulQuote('Vinnuáætlun', 'Vinnuáætlun er 40 dagar.')).toBe(false);
  });

  it('accepts the live reply that was rejected 9 times, with no rejection left', () => {
    const result = validateWorkerFindings(LIVE_REPLY, { stepId: 'a3', sources: SOURCES, projectId: PROJECT_ID });
    expect(result.ok).toBe(true);
    expect(result.outcome).toBe('accepted');
    expect(result.findings).toHaveLength(2);
    expect(result.rejectedReferences).toBe(0);
    expect(result.rejections).toEqual([]);
  });

  it('attributes a wrong id instead of counting it anonymously', () => {
    const reply: WorkerReply = {
      ...LIVE_REPLY,
      findings: [
        {
          claim: 'Invented reference.',
          evidence: [{ sourceId: 'risk_olgerdin_008', quote: 'status: open' }],
        },
      ],
    };
    const result = validateWorkerFindings(reply, { stepId: 'a3', sources: SOURCES, projectId: PROJECT_ID });
    expect(result.ok).toBe(false);
    expect(result.outcome).toBe('evidence_rejected');
    expect(result.rejections[0]).toMatchObject({
      reference: 'risk_olgerdin_008',
      reason: 'unknown-source',
      quotePresent: null,
    });
    expect(result.error).toContain('risk_olgerdin_008');
    expect(result.error).toContain('unknown-source');
  });

  it('distinguishes a quote that is absent from the source', () => {
    const reply: WorkerReply = {
      ...LIVE_REPLY,
      findings: [
        {
          claim: 'A paraphrase presented as a quote.',
          evidence: [{ sourceId: RISK.id, quote: 'riskScore: 99' }],
        },
      ],
    };
    const result = validateWorkerFindings(reply, { stepId: 'a3', sources: SOURCES, projectId: PROJECT_ID });
    expect(result.outcome).toBe('evidence_rejected');
    expect(result.rejections[0].reason).toBe('quote-not-in-source');
    expect(result.rejections[0].quotePresent).toBe(false);
  });

  it('distinguishes a cross-project source', () => {
    const foreign: JarvisSource = { ...RISK, projectId: 'another-project' };
    const reply: WorkerReply = {
      ...LIVE_REPLY,
      findings: [{ claim: 'Foreign evidence.', evidence: [{ sourceId: RISK.id, quote: 'status: open' }] }],
    };
    const result = validateWorkerFindings(reply, {
      stepId: 'a3',
      sources: [foreign],
      projectId: PROJECT_ID,
    });
    expect(result.rejections[0].reason).toBe('cross-project-source');
  });

  it('treats an explicit empty findings array as a valid no-findings result', () => {
    const reply: WorkerReply = {
      summary: 'The supplied sources do not support any finding about this focus.',
      findings: [],
      uncertainties: ['Nothing in the register bears on this question.'],
      contradictions: [],
    };
    const result = validateWorkerFindings(reply, { stepId: 'a3', sources: SOURCES });
    expect(result.ok).toBe(true);
    expect(result.outcome).toBe('no_findings');
    expect(result.findings).toEqual([]);
    expect(result.rejectedReferences).toBe(0);
  });

  it('never turns findings with no references into a no-findings result', () => {
    const reply: WorkerReply = {
      summary: 'Unsupported claims.',
      findings: [{ claim: 'Something is wrong.', evidence: [] }],
      uncertainties: [],
      contradictions: [],
    };
    const result = validateWorkerFindings(reply, { stepId: 'a3', sources: SOURCES });
    expect(result.ok).toBe(false);
    expect(result.outcome).toBe('evidence_rejected');
  });

  it('tells the model the rule the validator actually applies', () => {
    const prompt = buildWorkerPrompt({
      goal: 'g',
      instruction: 'i',
      sources: SOURCES,
    });
    expect(prompt.system).toContain('ONE COMPLETE `field: value` line');
    expect(prompt.system).toContain('status: open');
    expect(prompt.system).not.toContain('A bare id, a single word or a fragment of a word is not evidence and invalidates the finding.\n- Do not infer');
  });
});

describe('truthful synthesis', () => {
  it('says plainly that no validated finding was produced', () => {
    const synthesis = composeLocalEvidenceSummary({
      findings: [],
      sources: SOURCES,
      language: 'is',
      modelIdentity: 'qwen3.5:4b · build b10453',
    });
    expect(synthesis.answer).toContain('engin staðfest niðurstaða');
    expect(synthesis.uncertainties.join(' ')).toContain('Engin staðfest niðurstaða fékkst');
    expect(synthesis.contradictions).toEqual([]);
    expect(synthesis.contradictionEntries).toBeUndefined();
    expect(synthesis.answer).toContain('Engin aðgerð var framkvæmd');
  });

  it('carries a validated contradiction with both quotes and reports its absence honestly', () => {
    const a: JarvisSource = {
      id: 'doc-a',
      label: 'Heimild A',
      kind: 'document',
      projectId: PROJECT_ID,
      text: 'Burðarveggur við lyftugryfju þarf viðbótarstyrkingu fyrir steypu 12. nóvember 2026.',
    };
    const b: JarvisSource = {
      id: 'doc-b',
      label: 'Heimild B',
      kind: 'document',
      projectId: PROJECT_ID,
      text: 'Burðarveggur við lyftugryfju þarf ekki viðbótarstyrkingu fyrir steypu 12. nóvember 2026.',
    };
    const finding = {
      stepId: 'a1',
      summary: 'The wall requires reinforcement.',
      evidence: [{ sourceType: 'document' as const, sourceId: 'doc-a', label: 'Heimild A', quote: a.text }],
      confidence: 0.8,
      contradictions: [],
    };
    const withConflict = composeLocalEvidenceSummary({ findings: [finding], sources: [a, b], language: 'is' });
    expect(withConflict.contradictionEntries).toHaveLength(1);
    expect(withConflict.contradictions[0]).toContain(a.text);
    expect(withConflict.contradictions[0]).toContain(b.text);

    const withoutConflict = composeLocalEvidenceSummary({
      findings: [finding],
      sources: [a, { ...b, text: 'Burðarveggur við lyftugryfju þarf ekki viðbótarstyrkingu fyrir steypu 20. nóvember 2026.' }],
      language: 'is',
    });
    expect(withoutConflict.contradictionEntries).toBeUndefined();
    expect(withoutConflict.uncertainties.join(' ')).toContain('Engin bein mótsögn var staðfest');
  });
});

function step(over: Partial<JarvisStep> & Pick<JarvisStep, 'id' | 'kind' | 'title'>): JarvisStep {
  return {
    instruction: 'x',
    dependsOn: [],
    permittedTools: [],
    maxAttempts: 1,
    timeoutMs: 180_000,
    maxTokens: 2400,
    evidenceRequirement: 'x',
    status: 'completed',
    attempts: 1,
    ...over,
  };
}

function runWith(steps: JarvisStep[], over: Partial<JarvisRun> = {}): JarvisRun {
  const plan: JarvisPlan = {
    mode: 'sequential',
    goal: 'g',
    projectId: PROJECT_ID,
    steps: Object.values(steps).map((s) => ({
      id: s.id,
      kind: s.kind,
      title: s.title,
      instruction: s.instruction,
      dependsOn: s.dependsOn,
      permittedTools: [],
      maxAttempts: 1,
      timeoutMs: 180_000,
      maxTokens: 2400,
      evidenceRequirement: 'x',
    })),
    budget: {
      maxModelCalls: 4,
      maxCostUsd: 1,
      maxSteps: 6,
      maxWorkers: 3,
      maxAnalysisSteps: 3,
      maxLocalWorkerCalls: 3,
      maxLocalTotalTokens: 16_000,
    },
    sourcesUsed: [RISK.id],
    createdAt: 1,
  };
  return {
    id: 'run-1',
    version: 1 as const,
    conversationId: 'c-1',
    projectId: PROJECT_ID,
    goal: 'g',
    createdAt: 1,
    updatedAt: 1,
    lastActivityAt: 1,
    status: 'running',
    plan,
    sources: SOURCES,
    steps: Object.fromEntries(steps.map((s) => [s.id, s])),
    findings: [],
    actions: [],
    usage: { requests: 3, inputTokens: 100, outputTokens: 50, estimatedCostUsd: 0 },
    ...over,
  };
}

describe('restored action arguments', () => {
  const plan = {
    mode: 'parallel' as const,
    goal: 'Create a task',
    projectId: PROJECT_ID,
    steps: [
      {
        id: 'w4',
        kind: 'action' as const,
        title: 'Create the follow-up task',
        instruction: 'x',
        dependsOn: ['s1'],
        permittedTools: ['create_task'],
        maxAttempts: 1,
        timeoutMs: 45_000,
        maxTokens: 0,
        evidenceRequirement: 'x',
        actionTool: 'create_task' as const,
        actionArgs: { projectId: PROJECT_ID, title: 'placeholder', description: 'placeholder' },
      },
    ],
    budget: {
      maxModelCalls: 4,
      maxCostUsd: 1,
      maxSteps: 6,
      maxWorkers: 3,
      maxAnalysisSteps: 3,
      maxLocalWorkerCalls: 3,
      maxLocalTotalTokens: 16_000,
    },
    sourcesUsed: [],
    createdAt: 1,
  };

  const step = (args: Record<string, unknown>) =>
    ({ ...plan.steps[0], actionArgs: args }) as unknown as JarvisStep;

  it('allows the model to refine the CONTENT keys the plan seeded', () => {
    const issues = reconcilePlanAndSteps(plan, {
      w4: step({ projectId: PROJECT_ID, title: 'Refined title', description: 'Refined description' }),
    });
    expect(issues).toEqual([]);
  });

  it('still refuses a changed project or target', () => {
    expect(
      reconcilePlanAndSteps(plan, {
        w4: step({ projectId: 'another-project', title: 'placeholder', description: 'placeholder' }),
      })
    ).toContain('step w4 action argument "projectId" was altered');
  });

  it('still refuses an argument the plan did not authorise', () => {
    expect(
      reconcilePlanAndSteps(plan, {
        w4: step({ projectId: PROJECT_ID, title: 'placeholder', description: 'placeholder', assignee: 'someone' }),
      })
    ).toContain('step w4 carries an action argument "assignee" the plan did not authorise');
  });
});

describe('truthful run completion', () => {  let engine: JarvisEngine;

  beforeEach(() => {
    engine = new JarvisEngine({
      persist: async () => true,
      load: async () => [],
      invoke: async () => [],
      now: () => 1_000,
    });
  });

  it('a partial worker failure never reads as a complete analysis', () => {
    const run = runWith([
      step({ id: 'a1', kind: 'analysis', title: 'Tasks', status: 'completed' }),
      step({
        id: 'a3',
        kind: 'analysis',
        title: 'Risks',
        status: 'failed',
        error: 'the worker wrote findings but none carried a verifiable reference',
      }),
      step({ id: 's1', kind: 'synthesis', title: 'Synthesise', status: 'completed' }),
    ]);
    run.findings = [
      {
        stepId: 'a1',
        summary: 'A valid finding from the completed worker.',
        evidence: [{ sourceType: 'task', sourceId: 'task-1', label: 'Task', quote: 'status: open' }],
        confidence: 0.9,
        contradictions: [],
      },
    ];
    engine.finalize(run);
    expect(run.status).toBe('failed');
    expect(run.error).toContain('1 of 2 analysis step(s) completed');
    expect(run.error).toContain('NOT complete');
    // The evidence that DID arrive stays available.
    expect(run.findings).toHaveLength(1);
  });

  it('a run whose workers all completed is completed', () => {
    const run = runWith([
      step({ id: 'a1', kind: 'analysis', title: 'Tasks', status: 'completed', outcome: 'no_findings' }),
      step({ id: 's1', kind: 'synthesis', title: 'Synthesise', status: 'completed' }),
    ]);
    engine.finalize(run);
    expect(run.status).toBe('completed');
    expect(run.error).toBeUndefined();
  });
});
