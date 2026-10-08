/**
 * ATLAS 3.76.1 — preview-applied sourceManifest, Part A: the executor.
 *
 * Found live by the Phase 4 acceptance on 3.75.x: an attachment-backed edit big
 * enough to PREVIEW lost its provenance at apply time. `ArtifactEditPreview`
 * never forwarded a manifest, and `artifact_update` can only carry the CURRENT
 * revision's manifest forward — so the sources the edit ADDED (an attachment
 * read in the turn, an entity link the patch introduces) were never recorded,
 * and a revision whose base manifest was empty recorded nothing at all.
 *
 * This half drives the REAL `edit_artifact` handler and pins that the proposal
 * carries the manifest the direct path would have written — same `manifestFor`
 * inputs, never reconstructed from prose. Part B (the card's Apply) lives in
 * `artifactEditPreviewApply.test.ts`; the restart half is proven natively in
 * `.e2e-tauri/artifact-journey.mjs` Phase 5b.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const PROJECT = '0f9e8d7c-6b5a-4948-8736-251403f2e1d0';
const ARTIFACT = 'art_preview_manifest';
const RFI = 'rfi-031-id';

const ATTACHMENT_ENTRY = {
  sourceType: 'communication',
  sourceId: 'comm-e2e-1',
  label: 'Structural-note.pdf',
  at: 1758900000000,
  note: 'attachment read in this conversation',
  attachment: {
    attachmentIndex: 0,
    fileName: 'Structural-note.pdf',
    format: 'pdf',
    sizeBytes: 1234,
    contentSha256: 'a'.repeat(64),
  },
};
const GROUNDING_ENTRY = {
  sourceType: 'task',
  sourceId: 'task-grounded-1',
  label: 'Staðfesta steypu',
  at: 1758900000000,
  note: 'shown to the model before it wrote',
};

let state: { revisionNumber: number; revisionId: string; blocks: any[]; title: string; manifest: any[] };

const invoke = vi.fn(async (command: string, args: any) => {
  switch (command) {
    case 'project_list':
      return [{ id: PROJECT, name: 'E2E Preview Project', status: 'active' }];
    case 'project_get':
      return { id: PROJECT, name: 'E2E Preview Project', status: 'active', metadata: {} };
    case 'artifact_list':
      return [
        {
          id: ARTIFACT,
          projectId: PROJECT,
          title: state.title,
          artifactType: 'execution_plan',
          status: 'draft',
          currentRevisionNumber: state.revisionNumber,
          currentRevisionId: state.revisionId,
          lastPublicationLabel: '',
        },
      ];
    case 'artifact_get':
      return {
        summary: {
          id: ARTIFACT,
          projectId: PROJECT,
          title: state.title,
          artifactType: 'execution_plan',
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
          sourceManifest: state.manifest,
        },
        publications: [],
      };
    case 'artifact_update': {
      const data = args.data;
      state = {
        revisionNumber: state.revisionNumber + 1,
        revisionId: `rev_${state.revisionNumber + 1}`,
        blocks: data.blocks ?? state.blocks,
        title: data.title ?? state.title,
        // Rust carry-forward: a revision with no supplied manifest keeps the
        // current one. (The regression is that the preview path supplied
        // nothing, so an ADDED source could never land.)
        manifest: data.sourceManifest ?? state.manifest,
      };
      return invoke('artifact_get', { id: data.id });
    }
    case 'artifact_autosave': {
      const data = args.data;
      state = { ...state, blocks: data.blocks ?? state.blocks, title: data.title ?? state.title };
      return invoke('artifact_get', { id: data.id });
    }
    case 'rfi_get':
      return { id: RFI, projectId: PROJECT, rfiNo: 'RFI-031', subject: 'Burðarveggur', status: 'under_review' };
    case 'task_list':
    case 'rfi_list':
    case 'risk_list':
      return [];
    default:
      return [];
  }
});

import { testAuthority } from './helpers/testAuthority';

const withAuth = (exec: any, call: any, ctx: any = {}) =>
  exec.execute(call, { mutationAuthority: testAuthority(['create_artifact', 'edit_artifact']), ...(ctx ?? {}) });

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: { invoke: (c: string, a: any) => invoke(c, a), listen: async () => () => {} },
}));

beforeEach(() => {
  state = {
    revisionNumber: 1,
    revisionId: 'rev_1',
    blocks: [
      { id: 'p1', type: 'paragraph', text: 'Fyrri málsgrein.' },
      { id: 'p2', type: 'paragraph', text: 'Seinni málsgrein.' },
      { id: 'p3', type: 'paragraph', text: 'Þriðja málsgrein.' },
      { id: 'p4', type: 'paragraph', text: 'Fjórða málsgrein.' },
    ],
    title: 'Framkvæmdaáætlun',
    manifest: [ATTACHMENT_ENTRY],
  };
  invoke.mockClear();
});

const execContext = () =>
  ({
    rawUserMessage: 'Bættu við tengli',
    projectId: PROJECT,
    projectScope: { kind: 'trusted', projectId: PROJECT, projectName: 'E2E Preview Project' },
    artifactContext: { projectId: PROJECT, manifest: [GROUNDING_ENTRY] },
  }) as any;

describe('the executor carries the proposed revision’s provenance on the preview', () => {
  it('the preview metadata names the existing, grounded AND newly linked sources', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await withAuth(toolExecutor, 
      {
        id: 't1',
        name: 'edit_artifact',
        args: {
          id: ARTIFACT,
          summary: 'Tengja RFI og endurskrifa',
          ops: [
            { op: 'replace_block', blockId: 'p1', block: { id: 'p1', type: 'paragraph', text: 'Nýr texti.' } },
            { op: 'replace_block', blockId: 'p2', block: { id: 'p2', type: 'paragraph', text: 'Annar texti.' } },
            {
              op: 'insert_blocks',
              afterId: 'p1',
              blocks: [{ id: 'er1', type: 'entity_reference', entityType: 'rfi', entityId: RFI }],
            },
          ],
        },
      } as any,
      execContext()
    );
    expect(res.metadata?.notApplied).toBe(true);
    const preview = res.metadata?.artifactEditPreview;
    expect(preview?.artifactId).toBe(ARTIFACT);
    expect(Array.isArray(preview?.sourceManifest)).toBe(true);
    const manifest = preview.sourceManifest as any[];
    // Existing provenance is CARRIED — never replaced.
    expect(manifest[0]).toEqual(ATTACHMENT_ENTRY);
    // What the turn put in front of the model.
    expect(manifest.some((e) => e.sourceType === 'task' && e.sourceId === 'task-grounded-1')).toBe(true);
    // What the patch links — the source the old apply path silently dropped.
    const rfiEntry = manifest.find((e) => e.sourceType === 'rfi');
    expect(rfiEntry?.sourceId).toBe(RFI);
    expect(rfiEntry?.note).toBe('linked in the document');
    expect(manifest).toHaveLength(3);
    // And the write really did not happen.
    expect(state.revisionNumber).toBe(1);
    expect(res.content).toMatch(/preview card/i);
  });

  it('the direct (non-previewed) path computes the same manifest for the same state', async () => {
    const { toolExecutor } = await import('../lib/toolExecutor');
    const res = await withAuth(toolExecutor, 
      {
        id: 't2',
        name: 'edit_artifact',
        args: {
          id: ARTIFACT,
          summary: 'Lítil breyting',
          ops: [{ op: 'replace_block', blockId: 'p1', block: { id: 'p1', type: 'paragraph', text: 'Nýr texti.' } }],
        },
      } as any,
      execContext()
    );
    // One replaced block is a targeted edit — it applies directly.
    expect(res.metadata?.notApplied).toBeUndefined();
    const data = (invoke.mock.calls.filter(([c]) => c === 'artifact_update').pop() as any)?.[1]?.data;
    const direct = data?.sourceManifest as any[];
    expect(Array.isArray(direct)).toBe(true);
    expect(direct[0]).toEqual(ATTACHMENT_ENTRY);
    expect(direct.some((e) => e.sourceType === 'task' && e.sourceId === 'task-grounded-1')).toBe(true);
    // The direct path wrote, and stored the manifest it computed.
    expect(state.revisionNumber).toBe(2);
    expect(state.manifest[0]).toEqual(ATTACHMENT_ENTRY);
  });
});
