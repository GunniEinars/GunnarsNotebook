/**
 * 3.78.1 — the Notebook sources a document turn was built from are recorded as
 * the revision's provenance.
 *
 * Acceptance item 23: an Artifact created from two photographed sources must
 * name those sources in its `sourceManifest` — that is what makes "why is this
 * here?" answerable and what the published "Built from N …" note counts.
 *
 * The agentController half (mapping the selected documents the UI showed into
 * the grounding manifest) is pinned in `documentWriteTurn.test.ts`; this is the
 * real EXECUTOR half: what the grounding manifest carries is what the revision
 * stores, verified against the real `toolExecutor.execute` and a mocked IPC
 * boundary that mirrors the Rust command.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const PROJECT = '0f9e8d7c-6b5a-4948-8736-251403f2e1d0';

let capturedDetail: any = null;

const invoke = vi.fn(async (command: string, args: any) => {
  switch (command) {
    case 'project_list':
    case 'project:list':
      return [{ id: PROJECT, name: 'PRÓFUN', status: 'active', lifecycle: 'active' }];
    case 'project_get':
    case 'project:get':
      return { id: PROJECT, name: 'PRÓFUN', status: 'active', lifecycle: 'active', metadata: {} };
    case 'artifact_create': {
      const data = args.data;
      capturedDetail = {
        summary: {
          id: 'art_1',
          projectId: data.projectId,
          title: data.title,
          artifactType: data.artifactType,
          status: 'draft',
          currentRevisionNumber: 1,
          currentRevisionId: 'rev_1',
          lastPublicationLabel: '',
        },
        revision: {
          id: 'rev_1',
          artifactId: 'art_1',
          revisionNumber: 1,
          title: data.title,
          blocks: data.blocks,
          changeSummary: 'Initial version',
          sourceManifest: data.sourceManifest ?? [],
        },
        publications: [],
      };
      return capturedDetail;
    }
    case 'artifact_get':
      return capturedDetail;
    default:
      return null;
  }
});

import { testAuthority } from './helpers/testAuthority';

const withAuth = (exec: any, call: any, ctx: any = {}) =>
  exec.execute(call, { mutationAuthority: testAuthority(['create_artifact', 'edit_artifact']), ...(ctx ?? {}) });

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: (c: string, a: any) => {
      try {
        return invoke(c, a);
      } catch {
        return Promise.resolve(null);
      }
    },
    listen: async () => () => {},
  },
}));

import { toolExecutor } from '../lib/toolExecutor';

const context = {
  rawUserMessage: 'Búðu til skjal úr myndunum.',
  projectId: PROJECT,
  projectScope: { kind: 'trusted', projectId: PROJECT, projectName: 'PRÓFUN' },
  // What agentController builds from the selected Notebook documents.
  artifactContext: {
    projectId: PROJECT,
    manifest: [
      {
        sourceType: 'source',
        sourceId: 'doc-east',
        label: 'Léttur veggur (austur) sem á að rífa.png',
        at: 1,
        note: 'notebook source supplied to this turn',
      },
      {
        sourceType: 'source',
        sourceId: 'doc-west',
        label: 'Léttur veggur (Vestur) sem á að rífa.png',
        at: 1,
        note: 'notebook source supplied to this turn',
      },
    ],
  },
} as any;

beforeEach(() => {
  capturedDetail = null;
  invoke.mockClear();
});

describe('the revision carries the visual sources it was built from', () => {
  it('create_artifact stores every notebook_document the turn showed', async () => {
    const res = await withAuth(toolExecutor, 
      {
        id: 'call-1',
        name: 'create_artifact',
        args: {
          projectId: PROJECT,
          title: 'Wall Demolition — Existing Conditions Survey',
          artifactType: 'freeform_professional',
          blocks: [{ id: 'b1', type: 'paragraph', text: 'A metallic linear service runs at lower wall level.' }],
        },
      } as any,
      context
    );

    expect(res.metadata?.notApplied).toBeUndefined();
    expect(res.metadata?.artifactId).toBe('art_1');
    const createArgs = invoke.mock.calls.find((c) => c[0] === 'artifact_create')?.[1] as any;
    const manifest = createArgs.data.sourceManifest as any[];
    expect(manifest.map((m: any) => m.sourceId)).toEqual(['doc-east', 'doc-west']);
    expect(manifest.every((m: any) => m.sourceType === 'source')).toBe(true);
    expect(manifest[0].label).toContain('austur');
  });

  it('a source id cannot arrive twice', async () => {
    const res = await withAuth(toolExecutor, 
      {
        id: 'call-2',
        name: 'create_artifact',
        args: {
          projectId: PROJECT,
          title: 'Deduped',
          artifactType: 'freeform_professional',
          blocks: [{ id: 'b1', type: 'paragraph', text: 'Texti.' }],
        },
      } as any,
      {
        ...context,
        artifactContext: {
          projectId: PROJECT,
          manifest: [
            { sourceType: 'source', sourceId: 'doc-east', note: 'notebook source supplied to this turn' },
            { sourceType: 'source', sourceId: 'doc-east', note: 'notebook source supplied to this turn' },
          ],
        },
      }
    );
    expect(res.metadata?.artifactId).toBe('art_1');
    const createArgs = invoke.mock.calls.find((c) => c[0] === 'artifact_create')?.[1] as any;
    expect(createArgs.data.sourceManifest).toHaveLength(1);
  });
});
