/**
 * Atlas JARVIS Phase B â€” the actual guarantees, not the architecture diagram.
 *
 * These tests drive the REAL engine and planner with an injected cloud and an
 * injected executor. The executor fake is deliberate: the safety property under
 * test is that the PARENT is the only caller and that it checks `wasApplied` and
 * reads back. The real executor's own gates are covered by its own suite.
 */
import { describe, expect, it, vi } from 'vitest';
import { JarvisEngine } from '../lib/jarvis/engine';
import {
  buildJarvisPlan,
  describeJarvisRequest,
  isJarvisWorkflowRequest,
  planProgress,
  recoverJarvisRunsOnBoot,
  serializeJarvisRuns,
  parseJarvisRuns,
  validateJarvisPlan,
} from '../lib/jarvis';
import { classifyTurn } from '../lib/atlasRuntime/intent';
import { parseWorkerReply, validateWorkerFindings } from '../lib/jarvis/worker';
import { approvalFingerprint } from '../lib/humanApproval';
import { parseSynthesisReply } from '../lib/jarvis/synthesis';
import type {
  JarvisFinding,
  JarvisPlan,
  JarvisRun,
  JarvisSource,
} from '../lib/jarvis/types';
import type { CloudService } from '../lib/cloudProviderFactory';

const DOC = (id: string, text: string): JarvisSource => ({
  id,
  label: `Document: ${id}`,
  kind: 'document',
  text,
  projectId: 'p-1',
});

function sourceIdFromPrompt(prompt: string): string {
  return /<SOURCE id="([^"]+)"/.exec(prompt)?.[1] ?? '';
}

function quoteFromPrompt(prompt: string): string {
  const match = /<SOURCE id="[^"]+"[^>]*>\n([\s\S]*?)\n<\/SOURCE>/.exec(prompt);
  const text = (match?.[1] ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  return text || 'evidence';
}

interface FakeCloudOptions {
  delays?: Record<string, number>;
  synthesisActions?: Array<{ stepId: string; args: Record<string, unknown> }>;
  workerEvidenceId?: (prompt: string) => string;
}

class FakeCloud implements CloudService {
  requests = 0;
  active = 0;
  maxActive = 0;
  calls: string[] = [];
  private readonly delays: Record<string, number>;
  private readonly synthesisActions: Array<{ stepId: string; args: Record<string, unknown> }>;
  private readonly evidenceId: (prompt: string) => string;

  constructor(options: FakeCloudOptions = {}) {
    this.delays = options.delays ?? {};
    this.synthesisActions = options.synthesisActions ?? [];
    this.evidenceId = options.workerEvidenceId ?? sourceIdFromPrompt;
  }

  async chat(prompt: string, systemPrompt?: string): Promise<any> {
    this.requests += 1;
    this.active += 1;
    this.maxActive = Math.max(this.maxActive, this.active);
    const system = String(systemPrompt ?? '');
    try {
      if (system.includes('JARVIS parent synthesis')) {
        this.calls.push('synthesis');
        await delay(5);
        return {
          response: JSON.stringify({
            answer: 'Samantekt byggð á staðfestum heimildum. [id:doc-1]',
            contradictions: [],
            uncertainties: ['Ekkert sem gögnin staðfesta um framkvæmd.'],
            actions: this.synthesisActions,
          }),
          model: 'fake-synthesis',
          usage: { prompt_tokens: 200, completion_tokens: 80, total_tokens: 280 },
        };
      }
      if (system.includes('read-only analysis worker')) {
        const id = this.evidenceId(prompt);
        this.calls.push(`worker:${id}`);
        await delay(this.delays[id] ?? 5);
        return {
          response: JSON.stringify({
            summary: `Findings for ${id}`,
            findings: [
              {
                claim: `The source ${id} establishes its stated fact.`,
                evidence: [{ sourceId: id, quote: quoteFromPrompt(prompt) }],
                confidence: 0.9,
              },
            ],
            uncertainties: [],
            contradictions: [],
          }),
          model: 'fake-worker',
          usage: { prompt_tokens: 100, completion_tokens: 40, total_tokens: 140 },
        };
      }
      return { response: '{}', model: 'fake', usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } };
    } finally {
      this.active -= 1;
    }
  }

  async *streamChat(): AsyncGenerator<string, void, unknown> {
    yield '';
  }
  isConfigured(): boolean {
    return true;
  }
  getModel(): string {
    return 'fake-synthesis';
  }
  setApiKey(): void {}
  setModel(): void {}
  getProviderName(): any {
    return 'openai-compatible';
  }
  async ping(): Promise<boolean> {
    return true;
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function fakeEngine(options: {
  cloud: FakeCloud;
  executed?: Array<{ name: string; args: Record<string, unknown>; context: any }>;
  artifactTitles?: string[];
  executor?: (name: string, args: Record<string, unknown>) => Promise<any>;
  initialRuns?: JarvisRun[];
  approvalRows?: Array<{ id: string }>;
  publications?: Array<Record<string, any>>;
  /**
   * Durable execution records, keyed by `agent_log_list` id. A restored write is
   * credited only when one of these matches; a publication alone is not proof.
   */
  attestations?: Record<string, Record<string, any>>;
}) {
  const executed = options.executed ?? [];
  const tasks: Record<string, any> = {};
  let artifactRevision = 0;
  const invoke = vi.fn(async (command: string, args: Record<string, unknown> = {}) => {
    if (command === 'knowledgebase:getDocumentContent') {
      return { content: `Content for ${String(args.docId)}: the wall requires reinforcement.` };
    }
    if (command === 'project:getLinkedKnowledgeBases') {
      return [{ id: 'kb-1', name: 'Test notebook' }];
    }
    if (command === 'knowledgebase:listDocuments') {
      return [{ id: 'doc-1' }, { id: 'doc-2' }, { id: 'doc-3' }];
    }
    if (command === 'task:list') {
      return [{ id: 'task-1', title: 'Existing task', status: 'todo', dueDate: 1 }];
    }
    if (command === 'rfi:list') {
      return [{ id: 'rfi-1', rfiNo: 'RFI-001', subject: 'Foundation', status: 'submitted', responseDue: 1 }];
    }
    if (command === 'risk:list') {
      return [{ id: 'risk-1', title: 'Groundwater', status: 'open', riskScore: 20 }];
    }
    if (command === 'task:create') {
      const row = { id: 'task-new', title: String(args.title ?? 'Task'), status: 'todo' };
      tasks[row.id] = row;
      return row;
    }
    if (command === 'task:get') {
      return tasks[String(args.id)] ?? { id: String(args.id), title: 'Task', status: 'todo' };
    }
    if (command === 'project:get') {
      return { id: String(args.id), name: 'Test project' };
    }
    if (command === 'agent_approval_list') {
      return options.approvalRows ?? [];
    }
    if (command === 'agent_approval_delete') {
      options.approvalRows = (options.approvalRows ?? []).filter((row) => row.id !== String(args.id));
      return null;
    }
    if (command === 'agent_log_list') {
      const row = options.attestations?.[String(args.id)];
      return row ? [row] : [];
    }
    return [];
  });

  const executeTool = vi.fn(async (call: any, context: any) => {
    executed.push({ name: call.name, args: call.args, context });
    if (options.executor) return options.executor(call.name, call.args);
    if (call.name === 'create_task') {
      return {
        content: `Task "${call.args.title}" created.`,
        metadata: { createdId: 'task-new' },
      };
    }
    if (call.name === 'create_artifact') {
      artifactRevision += 1;
      return {
        content: `Created "${call.args.title}" as a draft. Artifact ID: art-1`,
        metadata: { artifactId: 'art-1', revisionId: `rev-${artifactRevision}` },
      };
    }
    if (call.name === 'edit_artifact') {
      artifactRevision += 1;
      return {
        content: `Revision ${artifactRevision} saved. Artifact ID: art-1`,
        metadata: { artifactId: 'art-1', revisionId: `rev-${artifactRevision}` },
      };
    }
    if (call.name === 'publish_artifact') {
      return {
        content: 'Publication 01 filed.',
        metadata: { artifactId: 'art-1', publicationId: 'pub-1' },
      };
    }
    return { content: 'Done.', metadata: { applied: true } };
  });

  const persisted: JarvisRun[][] = [];
  const engine = new JarvisEngine({
    cloud: () => options.cloud,
    cloudAllowed: () => ({ ok: true }),
    executeTool,
    invoke,
    load: async () => (options.initialRuns ? JSON.parse(JSON.stringify(options.initialRuns)) : []),
    persist: async (runs) => {
      persisted.push(JSON.parse(JSON.stringify(runs)));
      return true;
    },
    listArtifacts: async () =>
      (options.artifactTitles ?? ['ÃÆtlun']).map((title, i) => ({ id: `art-${i + 1}`, title, projectId: 'p-1' })),
    getArtifact: async (id: string) => ({
      detail: {
        summary: {
          id,
          projectId: 'p-1',
          title: options.artifactTitles?.[0] ?? 'ÃÆtlun',
          currentRevisionNumber: Math.max(1, artifactRevision),
          currentRevisionId: `rev-${Math.max(1, artifactRevision)}`,
        },
        revision: { id: `rev-${Math.max(1, artifactRevision)}` },
      },
      document: { blocks: [{ id: 'blk-1', type: 'heading', level: 1, text: 'ÃÆtlun' }] },
    }),
    listPublications: async (artifactId: string) =>
      (options.publications ?? [
        {
          id: 'pub-1',
          artifactId,
          revisionId: 'rev-1',
          documentRevision: '01',
          fileName: 'plan.docx',
          createdAt: Date.now(),
        },
      ]).filter((publication) => publication.artifactId === artifactId),
    now: () => Date.now(),
  });
  return { engine, executed, invoke, persisted };
}

async function waitFor(predicate: () => boolean, timeoutMs = 5000): Promise<void> {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) throw new Error('timed out waiting for engine state');
    await delay(10);
  }
}

const THREE_DOCS = [
  { id: 'doc-1', label: 'Doc 1' },
  { id: 'doc-2', label: 'Doc 2' },
  { id: 'doc-3', label: 'Doc 3' },
];

describe('JARVIS planner', () => {
  it('ordinary chat is NOT a workflow', () => {
    expect(isJarvisWorkflowRequest('HvaÃ° er klukkan?')).toBe(false);
    expect(isJarvisWorkflowRequest('BÃºÃ°u til verkefni fyrir steypu')).toBe(false);
    expect(describeJarvisRequest('HvaÃ° er klukkan?').explicit).toBe(false);
  });

  it('an explicit parallel request produces a valid dependency plan', () => {
    const goal = 'JARVIS: analyze these three documents in parallel and create a plan document';
    const plan = buildJarvisPlan({
      input: { goal, conversationId: 'c', projectId: 'p-1', writesAuthorized: true },
      intent: classifyTurn(goal),
      sources: [DOC('doc-1', 'a'), DOC('doc-2', 'b'), DOC('doc-3', 'c')],
    });
    expect(plan.mode).toBe('parallel');
    const analyses = plan.steps.filter((s) => s.kind === 'analysis');
    const synthesis = plan.steps.find((s) => s.kind === 'synthesis')!;
    const action = plan.steps.find((s) => s.kind === 'action')!;
    expect(analyses).toHaveLength(3);
    expect(synthesis.dependsOn).toEqual(analyses.map((s) => s.id));
    expect(action.dependsOn).toEqual(['s1']);
    expect(action.actionTool).toBe('create_artifact');
    expect(validateJarvisPlan(plan)).toEqual({ ok: true, errors: [] });
  });

  it('a cyclic or missing dependency is refused', () => {
    const goal = 'JARVIS: analyze three documents in parallel';
    const plan = buildJarvisPlan({
      input: { goal, conversationId: 'c', writesAuthorized: true },
      intent: classifyTurn(goal),
      sources: [DOC('doc-1', 'a'), DOC('doc-2', 'b')],
    });
    const broken: JarvisPlan = JSON.parse(JSON.stringify(plan));
    broken.steps[1].dependsOn = [broken.steps[1].id];
    expect(validateJarvisPlan(broken).ok).toBe(false);
    const missing: JarvisPlan = JSON.parse(JSON.stringify(plan));
    missing.steps[0].dependsOn = ['does-not-exist'];
    expect(validateJarvisPlan(missing).errors.join(' ')).toContain('missing');
  });

  it('an analysis step may never carry a tool', () => {
    const goal = 'JARVIS: analyze three documents in parallel';
    const plan = buildJarvisPlan({
      input: { goal, conversationId: 'c' },
      intent: classifyTurn(goal),
      sources: [DOC('doc-1', 'a')],
    });
    const broken: JarvisPlan = JSON.parse(JSON.stringify(plan));
    broken.steps[0].permittedTools = ['create_task'];
    const result = validateJarvisPlan(broken);
    expect(result.ok).toBe(false);
    expect(result.errors.join(' ')).toContain('may not carry tools');
  });
});

describe('JARVIS worker contract', () => {
  const sources = [DOC('doc-1', 'The wall requires reinforcement around the lift pit.')];

  it('drops an unsourced finding and an invented source id', () => {
    const parsed = parseWorkerReply(
      JSON.stringify({
        summary: 'ok',
        findings: [
          { claim: 'real', evidence: [{ sourceId: 'doc-1', quote: 'wall requires reinforcement' }] },
          { claim: 'invented source', evidence: [{ sourceId: 'doc-999', quote: 'anything' }] },
        ],
        contradictions: [],
        uncertainties: [],
      })
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const validated = validateWorkerFindings(parsed.reply, { stepId: 'a1', sources });
    expect(validated.ok).toBe(true);
    if (!validated.ok) return;
    expect(validated.findings).toHaveLength(1);
    expect(validated.findings[0].summary).toBe('real');
  });

  it('rejects a quote that is not in the supplied source', () => {
    const parsed = parseWorkerReply(
      JSON.stringify({
        summary: 'ok',
        findings: [{ claim: 'fabricated quote', evidence: [{ sourceId: 'doc-1', quote: 'the roof is on fire' }] }],
      })
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(validateWorkerFindings(parsed.reply, { stepId: 'a1', sources }).ok).toBe(false);
  });
});

describe('JARVIS engine', () => {
  it('runs three independent workers concurrently', async () => {
    const cloud = new FakeCloud();
    const { engine } = fakeEngine({ cloud });
    const started = await engine.start({
      userMessageTrusted: true,
      writesAuthorized: true,
      goal: 'JARVIS: analyze these three documents in parallel',
      conversationId: 'c',
      projectId: 'p-1',
      sources: THREE_DOCS,
    });
    await engine.drive(started.runId);
    const run = engine.get(started.runId)!;
    // (debug logging removed)
    expect(run.status).toBe('completed');
    expect(cloud.maxActive).toBeGreaterThanOrEqual(3);
    expect(run.findings.length).toBeGreaterThanOrEqual(3);
    expect(run.usage.requests).toBeGreaterThanOrEqual(4); // 3 workers + synthesis
    expect(planProgress(run.steps).percent).toBe(100);
  });

  it('executes dependent operations in order and writes only from the parent', async () => {
    const cloud = new FakeCloud({
      synthesisActions: [
        {
          stepId: 'w1',
          args: {
            title: 'ÃÃ¦tlun',
            artifactType: 'execution_plan',
            blocks: [
              { type: 'heading', level: 1, text: 'ÃÃ¦tlun' },
              { type: 'paragraph', text: 'Byggt Ã¡ staÃ°festum gÃ¶gnum.' },
            ],
          },
        },
      ],
    });
    const { engine, executed } = fakeEngine({ cloud });
    const started = await engine.start({
      userMessageTrusted: true,
      writesAuthorized: true,
      goal: 'JARVIS: analyze these three documents in parallel and create a plan document',
      conversationId: 'c',
      projectId: 'p-1',
      sources: THREE_DOCS,
    });
    await engine.drive(started.runId);
    const run = engine.get(started.runId)!;
    expect(run.status).toBe('completed');
    expect(executed.map((e) => e.name)).toEqual(['create_artifact']);
    // Workers have no executor at all; the one call is the parent's.
    expect(executed[0].context.mutationAuthority).toBeTruthy();
    expect(executed[0].context.rawUserMessage).toContain('JARVIS');
    expect(run.actions[0].status).toBe('applied');
    expect(run.actions[0].readBack).toContain('revision');
    expect(cloud.calls.filter((c) => c === 'synthesis')).toHaveLength(1);
  });

  it('creates a follow-up task once, and re-driving does not duplicate it', async () => {
    const cloud = new FakeCloud({
      synthesisActions: [{ stepId: 'w4', args: { title: 'Fylgja eftir', description: 'Byggt Ã¡ niÃ°urstÃ¶Ã°um.' } }],
    });
    const { engine, executed } = fakeEngine({ cloud });
    const started = await engine.start({
      userMessageTrusted: true,
      writesAuthorized: true,
      goal: 'JARVIS: analyze the project records and create a task for follow-up',
      conversationId: 'c',
      projectId: 'p-1',
    });
    await engine.drive(started.runId);
    expect(engine.get(started.runId)!.status).toBe('completed');
    expect(executed.filter((e) => e.name === 'create_task')).toHaveLength(1);
    await engine.drive(started.runId);
    expect(executed.filter((e) => e.name === 'create_task')).toHaveLength(1);
  });

  it('pause aborts read-only work; resume reuses the completed worker', async () => {
    const cloud = new FakeCloud({ delays: { 'doc-1': 5, 'doc-2': 900, 'doc-3': 900 } });
    const { engine } = fakeEngine({ cloud });
    const started = await engine.start({
      userMessageTrusted: true,
      writesAuthorized: true,
      goal: 'JARVIS: analyze these three documents in parallel',
      conversationId: 'c',
      projectId: 'p-1',
      sources: THREE_DOCS,
    });
    await waitFor(() => cloud.calls.some((c) => c === 'worker:doc-1'));
    await delay(30);
    expect(await engine.pause(started.runId)).toBe(true);
    await engine.drive(started.runId);
    expect(engine.get(started.runId)!.status).toBe('paused');
    const beforeResume = engine.get(started.runId)!;
    expect(beforeResume.steps.a1.status).toBe('completed');

    expect(await engine.resume(started.runId)).toBe(true);
    await engine.drive(started.runId);
    const run = engine.get(started.runId)!;
    expect(run.status).toBe('completed');
    // The completed worker was not run again.
    expect(cloud.calls.filter((c) => c === 'worker:doc-1')).toHaveLength(1);
  });

  it('cancel prevents new model work and every write', async () => {
    const cloud = new FakeCloud({ delays: { 'doc-1': 900, 'doc-2': 900, 'doc-3': 900 } });
    const { engine, executed } = fakeEngine({ cloud });
    const started = await engine.start({
      userMessageTrusted: true,
      writesAuthorized: true,
      goal: 'JARVIS: analyze these three documents in parallel and create a plan document',
      conversationId: 'c',
      projectId: 'p-1',
      sources: THREE_DOCS,
    });
    await delay(30);
    expect(await engine.cancel(started.runId, 'test cancel')).toBe(true);
    await engine.drive(started.runId);
    const run = engine.get(started.runId)!;
    expect(run.status).toBe('cancelled');
    expect(executed).toHaveLength(0);
    const callsAtCancel = cloud.requests;
    await delay(60);
    expect(cloud.requests).toBe(callsAtCancel);
  });

  it('a high-impact publication waits for the existing approval card', async () => {
    const cloud = new FakeCloud();
    const { engine, executed } = fakeEngine({
      cloud,
      executor: async (name) => {
        if (name === 'publish_artifact') {
          return {
            content: 'This needs your approval before anything happens. Nothing was changed.',
            metadata: { notApplied: true, requiresApproval: true, approvalId: 'approval-1' },
          };
        }
        return { content: 'unexpected', metadata: { notApplied: true } };
      },
      artifactTitles: ['ÃÃ¦tlun'],
    });
    const started = await engine.start({
      userMessageTrusted: true,
      writesAuthorized: true,
      goal: 'JARVIS: analyze these documents and publish the plan',
      conversationId: 'c',
      projectId: 'p-1',
      sources: [THREE_DOCS[0]],
      surfaceArtifactId: 'art-1',
    });
    await engine.drive(started.runId);
    const run = engine.get(started.runId)!;
    expect(run.status).toBe('awaiting_approval');
    expect(run.actions[0].approvalId).toBe('approval-1');
    expect(executed.map((e) => e.name)).toEqual(['publish_artifact']);
  });

  it('an approved publication is verified on the record before the step completes', async () => {
    const cloud = new FakeCloud();
    const { engine, executed } = fakeEngine({
      cloud,
      executor: async (name) => {
        if (name === 'publish_artifact') {
          return {
            content: 'This needs your approval before anything happens. Nothing was changed.',
            metadata: { notApplied: true, requiresApproval: true, approvalId: 'approval-1' },
          };
        }
        return { content: 'unexpected', metadata: { notApplied: true } };
      },
      artifactTitles: ['ÃÆtlun'],
    });
    const started = await engine.start({
      userMessageTrusted: true,
      writesAuthorized: true,
      goal: 'JARVIS: analyze these documents and publish the plan',
      conversationId: 'c',
      projectId: 'p-1',
      sources: [THREE_DOCS[0]],
      surfaceArtifactId: 'art-1',
    });
    await engine.drive(started.runId);
    expect(engine.get(started.runId)!.status).toBe('awaiting_approval');

    const handled = await engine.reconcileApproval('approval-1', {
      status: 'applied',
      content: 'Publication 01 filed.',
      metadata: { artifactId: 'art-1', publicationId: 'pub-1' },
    });
    expect(handled).toBe(true);
    await waitFor(() => engine.get(started.runId)!.status === 'completed');
    const run = engine.get(started.runId)!;
    expect(run.status).toBe('completed');
    expect(run.actions[0].status).toBe('applied');
    expect(run.actions[0].readBack).toContain('publication 01');
    // Reconciliation never re-runs the approved tool.
    expect(executed.filter((e) => e.name === 'publish_artifact')).toHaveLength(1);

    // A duplicate callback (heartbeat, double click, recovery) is a no-op.
    await engine.reconcileApproval('approval-1', {
      status: 'applied',
      content: 'Publication 01 filed.',
      metadata: { artifactId: 'art-1', publicationId: 'pub-1' },
    });
    expect(executed.filter((e) => e.name === 'publish_artifact')).toHaveLength(1);
    expect(engine.get(started.runId)!.actions[0].status).toBe('applied');
  });

  it('an approval that ran but did not read back fails truthfully instead of completing', async () => {
    const cloud = new FakeCloud();
    const { engine } = fakeEngine({
      cloud,
      executor: async () => ({
        content: 'This needs your approval before anything happens. Nothing was changed.',
        metadata: { notApplied: true, requiresApproval: true, approvalId: 'approval-1' },
      }),
      artifactTitles: ['ÃÆtlun'],
      publications: [],
    });
    const started = await engine.start({
      userMessageTrusted: true,
      writesAuthorized: true,
      goal: 'JARVIS: analyze these documents and publish the plan',
      conversationId: 'c',
      projectId: 'p-1',
      sources: [THREE_DOCS[0]],
      surfaceArtifactId: 'art-1',
    });
    await engine.drive(started.runId);
    await engine.reconcileApproval('approval-1', {
      status: 'applied',
      content: 'Publication filed.',
      metadata: { artifactId: 'art-1', publicationId: 'pub-1' },
    });
    const run = engine.get(started.runId)!;
    expect(run.status).toBe('failed');
    expect(run.status).not.toBe('completed');
    expect(run.actions[0].status).toBe('failed');
    expect(run.actions[0].summary).toContain('could not be verified');
  });

  it('cancelling while an approval is waiting removes the card and applies nothing', async () => {
    const cloud = new FakeCloud();
    const { engine, invoke } = fakeEngine({
      cloud,
      executor: async () => ({
        content: 'This needs your approval before anything happens. Nothing was changed.',
        metadata: { notApplied: true, requiresApproval: true, approvalId: 'approval-1' },
      }),
      artifactTitles: ['ÃÆtlun'],
      publications: [],
    });
    const started = await engine.start({
      userMessageTrusted: true,
      writesAuthorized: true,
      goal: 'JARVIS: analyze these documents and publish the plan',
      conversationId: 'c',
      projectId: 'p-1',
      sources: [THREE_DOCS[0]],
      surfaceArtifactId: 'art-1',
    });
    await engine.drive(started.runId);
    expect(await engine.cancel(started.runId, 'cancelled while waiting')).toBe(true);
    const run = engine.get(started.runId)!;
    expect(run.status).toBe('cancelled');
    expect(run.actions[0].status).toBe('refused');
    expect(invoke.mock.calls.some(([command, args]) =>
      command === 'agent_approval_delete' && (args as any)?.id === 'approval-1'
    )).toBe(true);
  });

  it('a rejected approval stops the run truthfully and changes nothing', async () => {
    const cloud = new FakeCloud();
    const { engine, executed } = fakeEngine({
      cloud,
      executor: async () => ({
        content: 'This needs your approval before anything happens. Nothing was changed.',
        metadata: { notApplied: true, requiresApproval: true, approvalId: 'approval-1' },
      }),
      artifactTitles: ['ÃÆtlun'],
      publications: [],
    });
    const started = await engine.start({
      userMessageTrusted: true,
      writesAuthorized: true,
      goal: 'JARVIS: analyze these documents and publish the plan',
      conversationId: 'c',
      projectId: 'p-1',
      sources: [THREE_DOCS[0]],
      surfaceArtifactId: 'art-1',
    });
    await engine.drive(started.runId);
    await engine.reconcileApproval('approval-1', { status: 'rejected' });
    const run = engine.get(started.runId)!;
    expect(run.status).toBe('cancelled');
    expect(run.actions[0].status).toBe('refused');
    expect(run.error).toContain('rejected');
    expect(executed.filter((e) => e.name === 'publish_artifact')).toHaveLength(1);
  });

  it('a rejection is not turned into an applied write by an existing publication', async () => {
    const cloud = new FakeCloud();
    const { engine } = fakeEngine({
      cloud,
      executor: async () => ({
        content: 'This needs your approval before anything happens. Nothing was changed.',
        metadata: { notApplied: true, requiresApproval: true, approvalId: 'approval-1' },
      }),
      artifactTitles: ['Synthetic plan'],
    });
    const started = await engine.start({
      userMessageTrusted: true,
      writesAuthorized: true,
      goal: 'JARVIS: analyze these documents and publish the plan',
      conversationId: 'c',
      projectId: 'p-1',
      sources: [THREE_DOCS[0]],
      surfaceArtifactId: 'art-1',
    });
    await engine.drive(started.runId);
    await engine.reconcileApproval('approval-1', { status: 'rejected' });
    const run = engine.get(started.runId)!;
    // Fourth-gate M2: the publication that already existed on the document is
    // NOT evidence that THIS approval applied. Without a durable execution
    // attestation the action stays refused.
    expect(run.actions[0].status).toBe('refused');
  });

  it('restart recovery reconciles a waiting run against the persisted publication', async () => {
    const cloud = new FakeCloud();
    const first = fakeEngine({
      cloud,
      executor: async () => ({
        content: 'This needs your approval before anything happens. Nothing was changed.',
        metadata: { notApplied: true, requiresApproval: true, approvalId: 'approval-1' },
      }),
      artifactTitles: ['ÃÆtlun'],
    });
    const started = await first.engine.start({
      userMessageTrusted: true,
      writesAuthorized: true,
      goal: 'JARVIS: analyze these documents and publish the plan',
      conversationId: 'c',
      projectId: 'p-1',
      sources: [THREE_DOCS[0]],
      surfaceArtifactId: 'art-1',
    });
    await first.engine.drive(started.runId);
    const stored = first.engine.get(started.runId)!;
    expect(stored.status).toBe('awaiting_approval');
    const action = stored.actions[0];
    const step = stored.steps[action.stepId];
    // The approval execution path wrote this before the process died. It is the
    // ONLY evidence that credits the restored write.
    const attestation = {
      id: 'jarvis-exec:approval-1',
      toolName: 'publish_artifact',
      result: 'applied',
      argsSummary: JSON.stringify({
        runId: stored.id,
        tool: 'publish_artifact',
        fingerprint: approvalFingerprint('publish_artifact', step.actionArgs ?? {}),
        artifactId: 'art-1',
        publicationId: 'pub-1',
        revisionId: 'rev-1',
        at: 1,
      }),
    };

    // After a restart the approval row is gone and the durable execution record
    // proves the approved write landed.
    const restarted = fakeEngine({
      cloud,
      initialRuns: [stored],
      approvalRows: [],
      artifactTitles: ['Synthetic plan'],
      attestations: { 'jarvis-exec:approval-1': attestation },
    });
    await restarted.engine.ensureLoaded();
    await waitFor(() => restarted.engine.get(stored.id)?.status === 'completed');
    const run = restarted.engine.get(stored.id)!;
    expect(run.status).toBe('completed');
    expect(run.actions[0].status).toBe('applied');
  });

  it('restart recovery keeps a genuine pending approval waiting', async () => {
    const cloud = new FakeCloud();
    const first = fakeEngine({
      cloud,
      executor: async () => ({
        content: 'This needs your approval before anything happens. Nothing was changed.',
        metadata: { notApplied: true, requiresApproval: true, approvalId: 'approval-1' },
      }),
      artifactTitles: ['ÃÆtlun'],
    });
    const started = await first.engine.start({
      userMessageTrusted: true,
      writesAuthorized: true,
      goal: 'JARVIS: analyze these documents and publish the plan',
      conversationId: 'c',
      projectId: 'p-1',
      sources: [THREE_DOCS[0]],
      surfaceArtifactId: 'art-1',
    });
    await first.engine.drive(started.runId);
    const stored = first.engine.get(started.runId)!;

    const restarted = fakeEngine({
      cloud,
      initialRuns: [stored],
      approvalRows: [{ id: 'approval-1' }],
      artifactTitles: ['ÃÆtlun'],
      publications: [],
    });
    await restarted.engine.ensureLoaded();
    // N4: a genuinely unresolved approval cannot be resumed from the stored
    // record. The run fails closed and the card is withdrawn.
    const recovered = restarted.engine.get(stored.id)!;
    expect(recovered.status).toBe('failed');
    expect(recovered.recoveryStatus).toBe('reauthorization-required');
    expect(recovered.error).toMatch(/not authorised|not re-established|restored/i);
  });

  it('a frozen project refuses the write and the run does not claim completion', async () => {
    const cloud = new FakeCloud({
      synthesisActions: [
        {
          stepId: 'w1',
          args: { title: 'ÃÃ¦tlun', blocks: [{ type: 'heading', level: 1, text: 'ÃÃ¦tlun' }] },
        },
      ],
    });
    const { engine } = fakeEngine({
      cloud,
      executor: async () => ({
        content: 'This project is frozen. No workflow may change it. Nothing was changed.',
        metadata: { notApplied: true },
      }),
    });
    const started = await engine.start({
      userMessageTrusted: true,
      writesAuthorized: true,
      goal: 'JARVIS: analyze these documents and create a plan document',
      conversationId: 'c',
      projectId: 'p-frozen',
      sources: [THREE_DOCS[0]],
    });
    await engine.drive(started.runId);
    const run = engine.get(started.runId)!;
    expect(run.status).toBe('failed');
    expect(run.actions[0].status).toBe('refused');
    expect(run.error).toContain('failed');
    expect(run.status).not.toBe('completed');
  });

  it('a failed worker withholds every action even when synthesis can still answer', async () => {
    const cloud = new FakeCloud({
      workerEvidenceId: (prompt) =>
        prompt.includes('Doc 2') ? 'invented-source' : sourceIdFromPrompt(prompt),
    });
    const { engine, executed } = fakeEngine({ cloud });
    const started = await engine.start({
      userMessageTrusted: true,
      writesAuthorized: true,
      goal: 'JARVIS: analyze these three documents in parallel and create a plan document',
      conversationId: 'c',
      projectId: 'p-1',
      sources: THREE_DOCS,
    });
    await engine.drive(started.runId);
    const run = engine.get(started.runId)!;
    expect(run.status).toBe('failed');
    expect(run.steps.a2.status).toBe('failed');
    // The partial synthesis is still available as information…
    expect(run.synthesis?.answer).toBeTruthy();
    // …but no action ran on incomplete evidence.
    const action = Object.values(run.steps).find((s) => s.kind === 'action')!;
    expect(action.status).toBe('skipped');
    expect(executed).toHaveLength(0);
  });

  it('a worker that invents every source reference fails, and no synthesis is claimed', async () => {
    const cloud = new FakeCloud({ workerEvidenceId: () => 'invented-source' });
    const { engine } = fakeEngine({ cloud });
    const started = await engine.start({
      userMessageTrusted: true,
      writesAuthorized: true,
      goal: 'JARVIS: analyze these three documents in parallel',
      conversationId: 'c',
      projectId: 'p-1',
      sources: THREE_DOCS,
    });
    await engine.drive(started.runId);
    const run = engine.get(started.runId)!;
    expect(run.status).toBe('failed');
    expect(run.findings).toHaveLength(0);
    expect(run.synthesis).toBeUndefined();
    expect(cloud.calls.includes('synthesis')).toBe(false);
  });
});

describe('JARVIS restart recovery', () => {
  function finding(stepId: string): JarvisFinding {
    return {
      stepId,
      summary: 'verified',
      evidence: [
        { sourceType: 'document', sourceId: 'doc-1', label: 'Doc', quote: 'the wall requires reinforcement' },
      ],
      confidence: 0.9,
      contradictions: [],
    };
  }

  function run(): JarvisRun {
    const goal = 'JARVIS: analyze three documents in parallel and create a plan document';
    const plan = buildJarvisPlan({
      input: { goal, conversationId: 'c', projectId: 'p-1', writesAuthorized: true },
      intent: classifyTurn(goal),
      sources: [
        DOC('doc-1', 'the wall requires reinforcement'),
        DOC('doc-2', 'b'),
        DOC('doc-3', 'c'),
      ],
    });
    const steps: any = {};
    for (const step of plan.steps) {
      steps[step.id] = { ...step, status: 'pending', attempts: 0 };
    }
    steps.a1 = { ...steps.a1, status: 'completed', attempts: 1, findings: [finding('a1')], output: 'done' };
    steps.a2 = { ...steps.a2, status: 'running', attempts: 1 };
    steps.s1 = { ...steps.s1, status: 'running', attempts: 1 };
    const action = plan.steps.find((s) => s.kind === 'action')!;
    steps[action.id] = { ...steps[action.id], status: 'running', attempts: 1 };
    return {
      id: 'jarvis_test',
      version: 1,
      conversationId: 'c',
      projectId: 'p-1',
      goal,
      createdAt: 1,
      updatedAt: 2,
      lastActivityAt: 2,
      status: 'running',
      plan,
      sources: [
        DOC('doc-1', 'the wall requires reinforcement'),
        DOC('doc-2', 'b'),
        DOC('doc-3', 'c'),
      ],
      steps,
      findings: [finding('a1')],
      actions: [],
      usage: { requests: 2, inputTokens: 10, outputTokens: 5, estimatedCostUsd: 0.001 },
    };
  }

  it('invalidates a restored write-capable run instead of resuming it', () => {
    const source = run();
    const { runs, recovered } = recoverJarvisRunsOnBoot([source]);
    expect(recovered).toEqual(['jarvis_test']);
    const recoveredRun = runs[0];
    // N4: a stored action step is not authority after a restart.
    expect(recoveredRun.status).toBe('failed');
    expect(recoveredRun.recoveryStatus).toBe('reauthorization-required');
    expect(recoveredRun.requiresReauthorization).toBe(true);
    expect(recoveredRun.steps.a1.status).toBe('completed');
    expect(recoveredRun.findings).toHaveLength(1);
    expect(recoveredRun.steps.a2.status).toBe('failed');
    expect(recoveredRun.steps.s1.status).toBe('failed');
    const action = Object.values(recoveredRun.steps).find((s) => s.kind === 'action')!;
    expect(action.status).toBe('failed');
    expect(action.error).toMatch(/NOT retried automatically|restored write authority/i);
  });

  it('serialises completed work and rejects a tampered plan on load', () => {
    const source = run();
    const raw = serializeJarvisRuns([source]);
    const parsed = parseJarvisRuns(raw);
    expect(parsed).toHaveLength(1);
    expect(parsed[0].steps.a1.findings).toHaveLength(1);

    const tampered = JSON.parse(raw);
    tampered.runs[0].plan.steps[1].dependsOn = ['missing'];
    const loaded = parseJarvisRuns(JSON.stringify(tampered));
    expect(loaded[0].status).toBe('failed');
    expect(loaded[0].error).toContain('Stored plan rejected');
  });

  it('a synthesis proposal can never name an unknown step or smuggle a project id', () => {
    const goal = 'JARVIS: analyze and create a plan document';
    const plan = buildJarvisPlan({
      input: { goal, conversationId: 'c', projectId: 'p-1', writesAuthorized: true },
      intent: classifyTurn(goal),
    });
    const actionSteps = plan.steps.filter((s) => s.kind === 'action');
    const parsed = parseSynthesisReply(
      JSON.stringify({
        answer: 'ok',
        contradictions: [],
        uncertainties: [],
        actions: [
          { stepId: 'does-not-exist', args: { title: 'x' } },
          { stepId: 'w1', args: { title: 'x', projectId: 'other-project', blocks: [{ type: 'paragraph', text: 'y' }] } },
        ],
      }),
      actionSteps
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.reply.actions).toHaveLength(1);
    expect(parsed.reply.actions[0].args.projectId).toBeUndefined();
    expect(parsed.dropped.join(' ')).toContain('does-not-exist');
  });
});


