/**
 * The JARVIS document workflow, end to end through the REAL executor.
 *
 * THE FAILURE THIS PINS
 *
 * The DeepSeek-vs-OpenRouter benchmark asked for an execution plan from project
 * context and got ZERO artifacts on both arms. Reproduced on the built binary
 * (DeepSeek Direct, disposable copy): the model called only READ tools —
 * list_projects / list_tasks — and never emitted `create_artifact`. The app's
 * claim guard correctly reported that nothing was created, so this was not a
 * false confirmation and not an executor refusal.
 *
 * The app-side cause was the reasoning TASK PROFILE: it was derived from
 * `hasInlineDocContext` alone, so a work product built from the project's own
 * registers (no attached document) was sent as `conversation`. On a route whose
 * reasoning is switchable, `conversation` is the band that turns thinking OFF —
 * and the lane that must emit a large structured `blocks` argument was the one
 * running without it. The capability probe, which declares
 * `document_generation`, created the same plan every time.
 *
 * This test proves, deterministically and without a provider:
 *   1. the exact request routes to `create_artifact` and is AUTHORISED by the
 *      real chat authority + write envelope (not `testAuthority`);
 *   2. it is classified `document_generation` (so Auto chooses the document
 *      band and raises the output floor), while an edit is `tool_use`;
 *   3. create → persisted → read back → edit → new revision → read back, with
 *      every read coming from the store, never from the request;
 *   4. the read-back matches what the executor reported (a confirmation is only
 *      legitimate when the row proves it).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { classifyTurn } from '../lib/atlasRuntime';
import { routeCapability, envelopeHintFor } from '../lib/atlasRuntime/capability';
import { deriveWriteEnvelope } from '../lib/atlasRuntime/writeEnvelope';
import { createChatMutationAuthority } from '../lib/atlasRuntime/mutationAuthority';
import { resolveArtifactMutationGrants } from '../lib/atlasRuntime/chatAuthority';
import { classForSignals, DEFAULT_REASONING_SETTINGS } from '../lib/atlasReasoning/bands';
import { describeReasoningCapability } from '../lib/atlasReasoning/capability';
import { resolveReasoningEffort } from '../lib/atlasReasoning/policy';
import { applyTaskProfile, taskProfileForTurn } from '../lib/atlasRuntime/taskProfile';
import { wasApplied } from '../lib/toolOutcome';

const PROJECT = '0f9e8d7c-6b5a-4948-8736-251403f2e1d0';
const CREATE_REQUEST =
  'Búðu til ítarlega framkvæmdaáætlun fyrir breytingar á framleiðslugólfi. Notaðu það sem við vitum úr verkefninu og skiptu henni í undirbúning, niðurrif og framkvæmdir.';
const EDIT_REQUEST = 'Breyttu fyrsta kaflanum í framkvæmdaáætluninni.';

let artifacts: any[] = [];
let writes: string[] = [];

const invoke = vi.fn(async (command: string, args: any) => {
  writes.push(command);
  switch (command) {
    case 'project_list':
    case 'project:list':
      return [{ id: PROJECT, name: 'PRÓFUN Framleiðslugólf', status: 'active', lifecycle: 'active' }];
    case 'project_get':
    case 'project:get':
      return { id: PROJECT, name: 'PRÓFUN Framleiðslugólf', status: 'active', lifecycle: 'active', metadata: {} };
    case 'artifact_list':
      return artifacts.map((a) => a.summary);
    case 'artifact_create': {
      const data = args.data;
      const id = `art_${artifacts.length + 1}`;
      const detail = {
        summary: {
          id,
          projectId: data.projectId,
          title: data.title,
          artifactType: data.artifactType,
          status: 'draft',
          currentRevisionNumber: 1,
          currentRevisionId: `rev_1_${id}`,
          lastPublicationLabel: '',
        },
        revision: {
          id: `rev_1_${id}`,
          artifactId: id,
          revisionNumber: 1,
          title: data.title,
          blocks: data.blocks,
          changeSummary: 'Initial version',
          sourceManifest: data.sourceManifest ?? [],
        },
        publications: [],
      };
      artifacts.push(detail);
      return detail;
    }
    case 'artifact_update': {
      const data = args.data;
      const detail = artifacts.find((a) => a.summary.id === data.id);
      if (!detail) throw new Error('artifact_update: unknown artifact');
      // Compare-and-swap: the real Rust command refuses a stale base revision.
      if (data.baseRevisionId && data.baseRevisionId !== detail.summary.currentRevisionId) {
        throw new Error('artifact_update: stale base revision');
      }
      const n = detail.summary.currentRevisionNumber + 1;
      const revision = {
        id: `rev_${n}_${detail.summary.id}`,
        artifactId: detail.summary.id,
        revisionNumber: n,
        title: data.title ?? detail.revision.title,
        blocks: data.blocks ?? detail.revision.blocks,
        changeSummary: data.changeSummary ?? '',
        sourceManifest: data.sourceManifest ?? detail.revision.sourceManifest,
      };
      detail.summary = {
        ...detail.summary,
        title: revision.title,
        currentRevisionNumber: n,
        currentRevisionId: revision.id,
      };
      detail.revision = revision;
      return detail;
    }
    case 'artifact_get':
      return artifacts.find((a) => a.summary.id === args.id) ?? null;
    case 'task_list':
    case 'task:list':
    case 'risk_list':
    case 'rfi_list':
    case 'deliverable_list':
      return [];
    case 'entity_link_list':
      return [];
    default:
      return null;
  }
});

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: (c: string, a: any) => invoke(c, a),
    listen: async () => () => {},
  },
}));

vi.mock('../lib/cloudProviderFactory', () => ({
  isAnyCloudConfigured: () => false,
  setCachedCloudProvider: () => {},
  initCloudServicesFromDB: async () => {},
  getCloudServiceWithFallback: () => {
    throw new Error('no provider call is allowed in this test');
  },
}));

vi.mock('../lib/aiRouting', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/aiRouting')>()),
  cloudAvailable: () => false,
  isLocalOnly: () => true,
}));

import { toolExecutor } from '../lib/toolExecutor';

const envelopeFor = (message: string) => {
  const intent = classifyTurn(message);
  return deriveWriteEnvelope(message, intent, envelopeHintFor(routeCapability(message, intent)));
};

const chatAuthority = (message: string, documentOps: Array<'create' | 'edit' | 'publish'>, target?: any) =>
  createChatMutationAuthority({
    projectBinding: PROJECT,
    grants: resolveArtifactMutationGrants({
      resolvedArtifactTarget: target,
      documentOps,
      projectBinding: PROJECT,
      userMessage: message,
    }),
  });

const contextFor = (message: string, authority: any) =>
  ({
    rawUserMessage: message,
    projectId: PROJECT,
    projectScope: { kind: 'trusted', projectId: PROJECT, projectName: 'PRÓFUN Framleiðslugólf' },
    writeEnvelope: envelopeFor(message),
    mutationAuthority: authority,
    turnArtifactType: 'execution_plan',
  }) as any;

const CREATE_BLOCKS = [
  { id: 'blk_1', type: 'heading', level: 1, text: '1. Undirbúningur' },
  { id: 'blk_2', type: 'paragraph', text: 'Mæla gólfhalla undir nýrri Krones línu.' },
  { id: 'blk_3', type: 'heading', level: 1, text: '2. Niðurrif' },
  { id: 'blk_4', type: 'paragraph', text: 'Rífa burðarvegg við framleiðslugólf.' },
  { id: 'blk_5', type: 'heading', level: 1, text: '3. Framkvæmdir' },
  { id: 'blk_6', type: 'paragraph', text: 'Steypa nýjan gólfflöt og setja niður nýja línu.' },
];

beforeEach(() => {
  artifacts = [];
  writes = [];
  invoke.mockClear();
});

describe('JARVIS document workflow — create → read-back → edit → verification', () => {
  it('routes the exact benchmark request to create_artifact with a real, bounded grant', () => {
    const intent = classifyTurn(CREATE_REQUEST);
    const cap = routeCapability(CREATE_REQUEST, intent);
    expect(cap.target).toBe('create_artifact');

    const grants = resolveArtifactMutationGrants({
      documentOps: ['create'],
      projectBinding: PROJECT,
      userMessage: CREATE_REQUEST,
    });
    expect(grants).toHaveLength(1);
    expect(grants[0]).toMatchObject({ operation: 'create', family: 'artifact', cardinality: 'single' });
  });

  it('classifies a create from project context as document_generation, an edit as tool work', () => {
    // The pre-fix expression for a project-context create: no inline document.
    const oldProfile = (hasInlineDocument: boolean) => (hasInlineDocument ? 'document_generation' : 'conversation');

    const createProfile = taskProfileForTurn({
      hasInlineDocument: false,
      capabilityTarget: 'create_artifact',
      documentWrite: true,
    });
    const editProfile = taskProfileForTurn({
      hasInlineDocument: false,
      capabilityTarget: 'edit_artifact',
      documentWrite: true,
    });
    const chatProfile = taskProfileForTurn({ hasInlineDocument: false, documentWrite: false });

    expect(createProfile).toBe('document_generation');
    expect(editProfile).toBe('tool_use');
    expect(chatProfile).toBe('conversation');
    // Non-vacuity: the OLD rule did not produce the document class here.
    expect(oldProfile(false)).toBe('conversation');
  });

  it('the document class gives DeepSeek Direct the high band and a real output floor', () => {
    const deepseek = describeReasoningCapability({
      provider: 'deepseek',
      profile: {
        mandatory: false,
        defaultEnabled: true,
        supportedEfforts: ['none', 'low', 'high', 'max'],
        defaultEffort: 'high',
      } as never,
    });
    const createClass = classForSignals({ taskProfile: 'document_generation' });
    const chatClass = classForSignals({ taskProfile: 'conversation' });

    expect(resolveReasoningEffort({ capability: deepseek, settings: DEFAULT_REASONING_SETTINGS, taskClass: createClass }).effort).toBe('high');
    expect(resolveReasoningEffort({ capability: deepseek, settings: DEFAULT_REASONING_SETTINGS, taskClass: chatClass }).effort).toBe('none');

    // The follow-up call is bounded at 1,200 tokens; the document profile's
    // floor is what lets a complete plan survive that bound.
    const applied = applyTaskProfile('document_generation', { maxTokens: 1200 }, { temperature: 0.7, maxTokens: 2048 });
    expect(applied.maxTokens).toBeGreaterThanOrEqual(8192);
  });

  it('creates through the real executor, then reads the persisted row back', async () => {
    const message = CREATE_REQUEST;
    const authority = chatAuthority(message, ['create']);
    const created = await toolExecutor.execute(
      { id: 'call-create', name: 'create_artifact', args: { title: 'Framkvæmdaáætlun', artifactType: 'execution_plan', blocks: CREATE_BLOCKS } },
      contextFor(message, authority)
    );

    expect(wasApplied(created.content, created.metadata)).toBe(true);
    expect(writes).toContain('artifact_create');
    expect(artifacts).toHaveLength(1);
    expect(artifacts[0].summary.projectId).toBe(PROJECT);
    expect(artifacts[0].revision.blocks).toHaveLength(CREATE_BLOCKS.length);

    const readBack = await toolExecutor.execute(
      { id: 'call-read', name: 'read_artifact', args: { id: artifacts[0].summary.id } },
      contextFor(message, authority)
    );
    // `wasApplied` governs WRITES only; a read is proven by its content.
    expect(String(readBack.content)).toContain('Undirbúningur');
    expect(String(readBack.content)).toContain('Niðurrif');
    expect(String(readBack.content)).toContain('Framkvæmdir');
    expect(String(readBack.content)).toContain('blk_1');
  });

  it('edits the persisted document into a new revision and verifies the stored result', async () => {
    const authorityCreate = chatAuthority(CREATE_REQUEST, ['create']);
    await toolExecutor.execute(
      { id: 'call-create', name: 'create_artifact', args: { title: 'Framkvæmdaáætlun', artifactType: 'execution_plan', blocks: CREATE_BLOCKS } },
      contextFor(CREATE_REQUEST, authorityCreate)
    );
    const artifactId = artifacts[0].summary.id;

    const authorityEdit = chatAuthority(EDIT_REQUEST, ['edit'], {
      artifactId,
      projectId: PROJECT,
      title: 'Framkvæmdaáætlun',
    });
    const edited = await toolExecutor.execute(
      {
        id: 'call-edit',
        name: 'edit_artifact',
        args: {
          id: artifactId,
          ops: [
            { op: 'set_title', title: 'Framkvæmdaáætlun — uppfærð' },
            { op: 'replace_block', blockId: 'blk_2', block: { type: 'paragraph', text: 'Mæla gólfhalla og burðarþol.' } },
          ],
        },
      },
      contextFor(EDIT_REQUEST, authorityEdit)
    );

    expect(wasApplied(edited.content, edited.metadata)).toBe(true);
    expect(writes).toContain('artifact_update');
    expect(artifacts[0].summary.currentRevisionNumber).toBe(2);
    expect(artifacts[0].revision.title).toBe('Framkvæmdaáætlun — uppfærð');
    const paragraph = artifacts[0].revision.blocks.find((b: any) => b.id === 'blk_2');
    expect(paragraph.text).toBe('Mæla gólfhalla og burðarþol.');
    // Every other block survived the patch.
    expect(artifacts[0].revision.blocks).toHaveLength(CREATE_BLOCKS.length);

    const finalRead = await toolExecutor.execute(
      { id: 'call-read-2', name: 'read_artifact', args: { id: artifactId } },
      contextFor(EDIT_REQUEST, authorityEdit)
    );
    expect(String(finalRead.content)).toContain('uppfærð');
    expect(String(finalRead.content)).toContain('burðarþol');
  });

  it('a create with NO write grant is refused and persists nothing', async () => {
    const readOnly = chatAuthority(CREATE_REQUEST, []); // no document operation settled
    const refused = await toolExecutor.execute(
      { id: 'call-create', name: 'create_artifact', args: { title: 'Framkvæmdaáætlun', blocks: CREATE_BLOCKS } },
      contextFor(CREATE_REQUEST, readOnly)
    );
    expect(wasApplied(refused.content, refused.metadata)).toBe(false);
    expect(writes).not.toContain('artifact_create');
    expect(artifacts).toHaveLength(0);
  });
});
