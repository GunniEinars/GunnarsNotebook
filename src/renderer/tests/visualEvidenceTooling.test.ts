/**
 * 3.79.0 — visual evidence through the REAL tool executor.
 *
 * The write-time authority properties, which only the executor can prove:
 *
 *   • `create_artifact` with a `visual_evidence` block RESOLVES the source
 *     through the canonical resolver and STAMPS the app-owned hash/format/dims
 *     onto the stored block — the model never authors them;
 *   • the revision's source manifest gains that source with app-written visual
 *     provenance (`analysis: ingest_vision` when the image was analysed at
 *     ingest) — never a claim that the synthesis model saw pixels;
 *   • a source of ANOTHER project, a source that is not an image, and a source
 *     that does not exist all REFUSE the whole write with `notApplied`;
 *   • a model-supplied `contentSha256` is overwritten, never trusted;
 *   • an edit whose stored evidence no longer matches the bytes is refused
 *     rather than replacing evidence.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

const PROJECT = '0f9e8d7c-6b5a-4948-8736-251403f2e1d0';
const ARTIFACT = 'art_visual_tool_1';
const SHA_WEST = 'a'.repeat(64);

let state: { revisionNumber: number; revisionId: string; blocks: any[]; title: string; sourceManifest: any[] };
let resolveResult: any = null;
let scopeResult: any = null;
let created: any = null;
let updateCalls = 0;

const invoke = vi.fn(async (command: string, args: any) => {
  switch (command) {
    case 'project_list':
    case 'project:list':
      return [{ id: PROJECT, name: 'E2E Artifact Project', status: 'active', lifecycle: 'active' }];
    case 'project_get':
      return { id: PROJECT, name: 'E2E Artifact Project', status: 'active', metadata: {}, lifecycle: 'active' };
    case 'artifact_list':
      return created
        ? [
            {
              id: ARTIFACT,
              projectId: PROJECT,
              title: state.title,
              artifactType: 'freeform_professional',
              status: 'draft',
              currentRevisionNumber: state.revisionNumber,
              currentRevisionId: state.revisionId,
              lastPublicationLabel: '',
            },
          ]
        : [];
    case 'artifact_get':
      if (!created) return null;
      return {
        summary: {
          id: ARTIFACT,
          projectId: PROJECT,
          title: state.title,
          artifactType: 'freeform_professional',
          status: 'draft',
          currentRevisionNumber: state.revisionNumber,
          currentRevisionId: state.revisionId,
          lastPublicationLabel: '',
        },
        revision: {
          id: state.revisionId,
          artifactId: ARTIFACT,
          revisionNumber: state.revisionNumber,
          title: state.title,
          blocks: state.blocks,
          changeSummary: 'Initial version',
          sourceManifest: state.sourceManifest,
        },
        publications: [],
      };
    case 'artifact_create': {
      const data = args.data;
      state = {
        revisionNumber: 1,
        revisionId: 'rev_1',
        blocks: data.blocks ?? [],
        title: data.title,
        sourceManifest: data.sourceManifest ?? [],
      };
      created = { id: ARTIFACT };
      return invoke('artifact_get', { id: ARTIFACT });
    }
    case 'artifact_update': {
      updateCalls += 1;
      const data = args.data;
      state = {
        revisionNumber: state.revisionNumber + 1,
        revisionId: `rev_${state.revisionNumber + 1}`,
        blocks: data.blocks ?? state.blocks,
        title: data.title ?? state.title,
        sourceManifest: data.sourceManifest ?? state.sourceManifest,
      };
      return invoke('artifact_get', { id: data.id });
    }
    case 'knowledgebase_resolve_visual_source': {
      const sourceId = String(args.sourceId);
      if (resolveResult?.status !== 'ok') return resolveResult;
      // Per-source identity: the west wall and the east wall are different
      // images with different bytes.
      if (sourceId === 'doc-east') {
        return { ...resolveResult, sourceId: 'doc-east', sha256: 'b'.repeat(64), name: 'wall-east.png' };
      }
      return { ...resolveResult, sourceId: 'doc-west', name: 'wall-west.png' };
    }
    case 'knowledgebase_document_scope':
      return scopeResult ?? { found: true, knowledgeBaseId: 'kb1', projectIds: [PROJECT], name: 'wall-west.png' };
    case 'task_list':
    case 'rfi_list':
    case 'risk_list':
    case 'deliverable_list':
    case 'event_list':
    case 'note_list':
    case 'communication_list':
    case 'meeting_minute_list':
      return [];
    default:
      return [];
  }
});

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: { invoke: (c: string, a: any) => invoke(c, a), listen: async () => () => {} },
}));

beforeEach(() => {
  state = { revisionNumber: 0, revisionId: '', blocks: [], title: '', sourceManifest: [] };
  created = null;
  updateCalls = 0;
  resolveResult = {
    status: 'ok',
    sourceId: 'doc-west',
    projectId: PROJECT,
    knowledgeBaseId: 'kb1',
    name: 'wall-west.png',
    format: 'png',
    width: 1200,
    height: 900,
    bytes: 60_000,
    sha256: SHA_WEST,
    ingestedVision: true,
    visionModel: 'qwen3-vl:4b-instruct',
  };
  scopeResult = null;
  invoke.mockClear();
});

const context = () =>
  ({
    rawUserMessage: 'Búðu til ástandsskoðun og settu myndirnar inn.',
    projectId: PROJECT,
    projectScope: { kind: 'trusted', projectId: PROJECT, projectName: 'E2E Artifact Project' },
  }) as any;

const visualRequest = (extra: Record<string, unknown> = {}) => ({
  id: 't1',
  name: 'create_artifact',
  args: {
    projectId: PROJECT,
    title: 'Ástandsskoðun — vesturveggur',
    artifactType: 'freeform_professional',
    blocks: [
      { id: 'h1', type: 'heading', level: 1, text: 'Ástand' },
      { id: 'v1', type: 'visual_evidence', sourceType: 'source', sourceId: 'doc-west', caption: 'Sprunga í vesturvegg' },
      { id: 'p1', type: 'paragraph', text: 'Myndin sýnir sprunguna.' },
    ],
    ...extra,
  },
});

describe('create_artifact with visual evidence', () => {
  it('stamps the app-owned hash/format/dimensions and records visual provenance in the manifest', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    const result = await toolExecutor.execute(visualRequest() as any, context());

    expect(result.metadata?.notApplied, JSON.stringify(result)).not.toBe(true);
    const stored = state.blocks.find((b: any) => b.id === 'v1') as any;
    expect(stored).toBeTruthy();
    expect(stored.contentSha256).toBe(SHA_WEST);
    expect(stored.imageFormat).toBe('png');
    expect(stored.imageWidth).toBe(1200);
    expect(stored.imageHeight).toBe(900);

    const entry = state.sourceManifest.find((e: any) => e.sourceId === 'doc-west');
    expect(entry, JSON.stringify(state.sourceManifest)).toBeTruthy();
    expect(entry.sourceType).toBe('source');
    expect(entry.visual?.analysis).toBe('ingest_vision');
    expect(entry.visual?.contentSha256).toBe(SHA_WEST);
    expect(entry.visual?.visionModel).toBe('qwen3-vl:4b-instruct');
  });

  it('the model cannot author the hash — a supplied one is overwritten', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    const request = visualRequest();
    (request.args.blocks[1] as any).contentSha256 = 'f'.repeat(64);
    const result = await toolExecutor.execute(request as any, context());
    expect(result.metadata?.notApplied).not.toBe(true);
    const stored = state.blocks.find((b: any) => b.id === 'v1') as any;
    expect(stored.contentSha256).toBe(SHA_WEST);
  });

  it('a source of ANOTHER project refuses the whole write', async () => {
    resolveResult = { status: 'unavailable', code: 'not_authorized', reason: "The source belongs to a notebook that is not linked to this project." };
    const { toolExecutor } = await import('../lib/toolExecutor');
    const result = await toolExecutor.execute(visualRequest() as any, context());
    expect(result.metadata?.notApplied).toBe(true);
    expect(String(result.content)).toMatch(/not in this project|another project/i);
    expect(String(result.content)).toMatch(/Nothing was changed\.$/);
    expect(created).toBeNull();
  });

  it('a source that is not an image refuses; a nonexistent source refuses', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    resolveResult = { status: 'unavailable', code: 'not_image', reason: 'Only image sources can be embedded as visual evidence.' };
    let result = await toolExecutor.execute(visualRequest() as any, context());
    expect(result.metadata?.notApplied).toBe(true);
    expect(String(result.content)).toMatch(/Only image sources/i);

    resolveResult = { status: 'unavailable', code: 'not_found', reason: 'No such source exists in the Notebook.' };
    result = await toolExecutor.execute(visualRequest() as any, context());
    expect(result.metadata?.notApplied).toBe(true);
    expect(String(result.content)).toMatch(/does not exist/i);
    expect(created).toBeNull();
  });

  it('a path on the block is refused by validation — no filesystem authority', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    const request = visualRequest();
    (request.args.blocks[1] as any).path = 'C:/Users/pm/site/wall.png';
    const result = await toolExecutor.execute(request as any, context());
    expect(result.metadata?.notApplied).toBe(true);
    expect(String(result.content)).toMatch(/carries "path"|path/i);
    expect(created).toBeNull();
  });

  it('a sourceId written as the document NAME (with a stray citation marker) resolves to the canonical id', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    const named = {
      ...context(),
      artifactContext: {
        projectId: PROJECT,
        manifest: [{ sourceType: 'source', sourceId: 'doc-west', label: 'wall-west.png' }],
      },
    } as any;
    const request = visualRequest();
    // Exactly what the live model wrote back in the visual-survey journey.
    (request.args.blocks[1] as any).sourceId = 'wall-west.png[^2]';
    const result = await toolExecutor.execute(request as any, named);
    expect(result.metadata?.notApplied, JSON.stringify(result)).not.toBe(true);
    const stored = state.blocks.find((b: any) => b.id === 'v1') as any;
    expect(stored.sourceId).toBe('doc-west');
    expect(stored.contentSha256).toBe(SHA_WEST);
  });

  it('an AMBIGUOUS name resolves to nothing and is refused, not guessed', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    scopeResult = { found: false, knowledgeBaseId: '', projectIds: [], name: '' };
    const named = {
      ...context(),
      artifactContext: {
        projectId: PROJECT,
        manifest: [
          { sourceType: 'source', sourceId: 'doc-west', label: 'same-name.png' },
          { sourceType: 'source', sourceId: 'doc-east', label: 'same-name.png' },
        ],
      },
    } as any;
    const request = visualRequest();
    (request.args.blocks[1] as any).sourceId = 'same-name.png';
    const result = await toolExecutor.execute(request as any, named);
    expect(result.metadata?.notApplied).toBe(true);
    expect(String(result.content)).toMatch(/no such record/i);
    expect(created).toBeNull();
  });
});

describe('edit_artifact with visual evidence', () => {
  it('an inserted visual block is stamped, and a hash mismatch on existing evidence is refused', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    await toolExecutor.execute(visualRequest() as any, context());
    expect(created).toBeTruthy();

    // Insert a second image — stamped like the first, from ITS OWN resolution.
    let result = await toolExecutor.execute(
      {
        id: 't2',
        name: 'edit_artifact',
        args: {
          id: ARTIFACT,
          summary: 'Bætti við mynd',
          ops: [
            {
              op: 'insert_blocks',
              afterId: 'p1',
              blocks: [{ id: 'v2', type: 'visual_evidence', sourceType: 'source', sourceId: 'doc-east', caption: 'Raki' }],
            },
          ],
        },
      } as any,
      context()
    );
    expect(result.metadata?.notApplied, JSON.stringify(result)).not.toBe(true);
    const inserted = state.blocks.find((b: any) => b.id === 'v2') as any;
    expect(inserted?.contentSha256).toBe('b'.repeat(64));
    // The new image joined the manifest with its own provenance record.
    expect(state.sourceManifest.find((e: any) => e.sourceId === 'doc-east')?.visual?.contentSha256).toBe('b'.repeat(64));

    // Now the SAME source resolves to different bytes: the edit must refuse
    // rather than silently replacing the evidence this revision recorded.
    resolveResult = { ...resolveResult, sha256: 'c'.repeat(64) };
    updateCalls = 0;
    result = await toolExecutor.execute(
      {
        id: 't3',
        name: 'edit_artifact',
        args: { id: ARTIFACT, summary: 'Óbreytt', ops: [{ op: 'set_title', title: 'Ástandsskoðun — vesturveggur (endurskoðuð)' }] },
      } as any,
      context()
    );
    expect(result.metadata?.notApplied).toBe(true);
    expect(String(result.content)).toMatch(/no longer matches its stored content/i);
    expect(updateCalls).toBe(0);
  });
});
