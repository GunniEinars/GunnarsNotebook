/**
 * Artifact-edit diagnostic capture — the exact decision trail.
 *
 * This is OBSERVABILITY, not behaviour. The 3.79.6 certification Attempt 1 failed
 * with `repair_content_changed` and the raw model payload could not be
 * reconstructed afterwards, so these tests prove the capture records BOTH live
 * outcomes through the REAL executor:
 *
 *   CASE 1 — a safe whole-document echo: echo accepted, insert ops derived, no
 *            repair call.
 *   CASE 2 — a payload the echo converter cannot prove: `malformed_op`, ONE
 *            repair attempted, repair output changes the fingerprint, refused as
 *            `repair_content_changed`.
 *
 * They also prove the exact raw input survives into the trace unchanged, and that
 * with capture disabled the app behaves identically and retains nothing.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const PROJECT = '64517cf7-c161-4300-b131-af1733ba92c4';
const V01_ID = 'art_be1f1c23-f323-4978-a57f-23ae94fa21d3';
const V01_TITLE = 'V01 — Úttekt á núverandi aðstæðum og undirbúningur niðurrifs';
const SHA = 'a'.repeat(64);

// ── cloud seam (the ONE repair call) ────────────────────────────────────────
const cloud = {
  configured: true,
  localOnly: false,
  calls: 0,
  replies: [] as string[],
  prompts: [] as string[],
};

vi.mock('../lib/cloudProviderFactory', () => ({
  isAnyCloudConfigured: () => cloud.configured,
  setCachedCloudProvider: () => {},
  initCloudServicesFromDB: async () => {},
  getCloudServiceWithFallback: () => ({
    isConfigured: () => cloud.configured,
    getProviderName: () => 'gemini',
    getModel: () => 'gemini-3.1-flash-lite',
    chat: async (prompt: string) => {
      cloud.calls += 1;
      cloud.prompts.push(prompt);
      const reply = cloud.replies.shift();
      if (!reply) throw new Error('test queued no repair reply');
      return { response: reply, model: 'gemini-3.1-flash-lite' };
    },
  }),
}));

vi.mock('../lib/aiRouting', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/aiRouting')>()),
  cloudAvailable: () => cloud.configured,
  isLocalOnly: () => cloud.localOnly,
}));

let artifacts: any[] = [];
let revisions: any[] = [];
const writes: string[] = [];

const invoke = vi.fn(async (command: string, args: any) => {
  writes.push(command);
  switch (command) {
    case 'project:list':
    case 'project_list':
      return [{ id: PROJECT, name: 'Ölgerðin', lifecycle: 'active', status: 'active' }];
    case 'project:get':
    case 'project_get':
      return { id: PROJECT, name: 'Ölgerðin', lifecycle: 'active', status: 'active', metadata: {} };
    case 'artifact_list':
      return artifacts;
    case 'artifact_get': {
      const a = artifacts.find((x) => x.id === args.id);
      return a
        ? { summary: a, revision: revisions.find((r) => r.id === a.currentRevisionId), publications: [] }
        : null;
    }
    case 'artifact_update': {
      const d = args.data;
      const a = artifacts.find((x) => x.id === d.id);
      const prev = revisions.find((r) => r.id === a.currentRevisionId);
      const rev = {
        id: `rev_${a.id}_${a.currentRevisionNumber + 1}`,
        artifactId: a.id,
        revisionNumber: a.currentRevisionNumber + 1,
        title: d.title ?? prev.title,
        blocks: d.blocks ?? prev.blocks,
        sourceManifest: d.sourceManifest ?? prev.sourceManifest,
        changeSummary: d.changeSummary ?? 'Updated',
      };
      revisions.push(rev);
      Object.assign(a, { currentRevisionId: rev.id, currentRevisionNumber: rev.revisionNumber, title: rev.title });
      return { summary: a, revision: rev, publications: [] };
    }
    case 'artifact_revision_list':
      return revisions.filter((r) => r.artifactId === args.artifactId).sort((x, y) => y.revisionNumber - x.revisionNumber);
    case 'knowledgebase_resolve_visual_source':
      return {
        status: 'ok',
        sourceId: args.sourceId,
        projectId: PROJECT,
        knowledgeBaseId: 'kb-1',
        name: 'wall.jpg',
        format: 'jpeg',
        width: 4000,
        height: 3000,
        bytes: 12345,
        sha256: SHA,
        ingestedVision: true,
        visionModel: 'qwen3-vl:4b',
      };
    case 'task_list':
    case 'rfi_list':
    case 'risk_list':
    case 'entity_link_list':
      return [];
    default:
      return null;
  }
});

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
import {
  artifactEditTraces,
  clearArtifactEditTraces,
} from '../lib/artifacts/editDiagnostic';

/** A small but real-shaped document (identity + a visual). */
const docBlocks = (): any[] => [
  { id: 'blk_munxuo1u_0', level: 1, text: '1. Tilgangur og umfang', type: 'heading' },
  { id: 'blk_munxuo1u_1', text: 'Þessi skýrsla er drög að úttekt.', type: 'paragraph' },
  { id: 'blk_munxuo1u_5', caption: 'VESTUR: Framleiðslusalur.', contentSha256: SHA, imageFormat: 'jpeg', imageHeight: 3000, imageWidth: 4000, sourceId: '3b245ff9-82c0-4cef-874a-83e7bbf1ae94', sourceType: 'source', type: 'visual_evidence' },
  { id: 'blk_munxuo1u_w', text: 'Staðfest úttekt V01 verður notuð sem grunnur.', type: 'paragraph' },
];

const NEW_HEADING = { id: 'blk_append_h', type: 'heading', level: 1, text: 'SANNPRÓFUN — DIAGNOSTIC' };
const NEW_PARAGRAPH = { id: 'blk_append_p', type: 'paragraph', text: 'Prófun á uppfærslu sömu verkvöru.' };

// P1-02: the repair is a provider dispatch and requires the turn's live grant.
let cloudAuthorization: any = null;

const run = async (ops: unknown) => {
  const { toolExecutor: exec } = await import('../lib/toolExecutor');
  const { testAuthority } = await import('./helpers/testAuthority');
  return exec.execute(
    { name: 'edit_artifact', args: { id: V01_ID, summary: 'Bætti við kafla', ops } } as any,
    {
      projectId: PROJECT,
      turnArtifactId: V01_ID,
      mutationAuthority: testAuthority(['create_artifact', 'edit_artifact']),
      cloudAuthorization,
    } as any
  );
};

const v01 = () => artifacts.find((a) => a.id === V01_ID);
const rev = (n: number) => revisions.find((r) => r.artifactId === V01_ID && r.revisionNumber === n);

const seed = () => {
  artifacts = [
    { id: V01_ID, projectId: PROJECT, title: V01_TITLE, artifactType: 'freeform_professional', status: 'draft', currentRevisionId: 'rev_2', currentRevisionNumber: 2 },
  ];
  revisions = [
    { id: 'rev_2', artifactId: V01_ID, revisionNumber: 2, title: V01_TITLE, blocks: docBlocks(), sourceManifest: [], changeSummary: 'Revision 2' },
  ];
};

const setCapture = (on: boolean) => {
  (globalThis as any).__GN_ARTIFACT_DIAG__ = on;
};

beforeEach(async () => {
  const { mintTestTurnAuthorization } = await import('./helpers/testCloudAuthorization');
  cloudAuthorization = await mintTestTurnAuthorization({ projectId: PROJECT });
  seed();
  writes.length = 0;
  cloud.calls = 0;
  cloud.replies = [];
  cloud.prompts = [];
  cloud.configured = true;
  cloud.localOnly = false;
  invoke.mockClear();
  clearArtifactEditTraces();
  setCapture(false);
});

describe('CASE 1 — a safe whole-document echo is captured exactly', () => {
  it('records the raw payload, the echo decision and the derived ops, with no repair', async () => {
    setCapture(true);
    const before = docBlocks();
    const payload = [...before, NEW_HEADING, NEW_PARAGRAPH];
    const res = await run(payload);

    // Behaviour is unchanged: the edit applied, no model call.
    expect(res.metadata?.notApplied, res.content).toBeUndefined();
    expect(cloud.calls).toBe(0);
    expect(v01()!.currentRevisionNumber).toBe(3);
    expect(rev(3)!.blocks.filter((b: any) => b.type === 'visual_evidence')).toHaveLength(1);

    const traces = artifactEditTraces();
    expect(traces).toHaveLength(1);
    const t = traces[0];
    expect(t.operation).toBe('edit_artifact');
    expect(t.provider).toBe('gemini');
    expect(t.model).toBe('gemini-3.1-flash-lite');
    expect(t.target).toMatchObject({ artifactId: V01_ID, projectId: PROJECT, revisionNumber: 2, blockCount: 4 });

    // The EXACT raw input survives into the trace unchanged.
    expect(t.rawOps).toEqual(payload);
    expect((t.rawArgs as any).ops).toEqual(payload);

    // Echo decision + derived ops.
    expect(t.echo?.result).toBe('accepted');
    expect(t.echo?.derivedOps).toBe(2);
    expect(t.echo?.considered).toBe(true);
    // No repair was attempted (stated explicitly on the trace).
    expect(t.repair?.attempted).toBe(false);
    // Final canonical ops reached the executor.
    expect(t.final.ok).toBe(true);
    expect(Array.isArray(t.final.ops)).toBe(true);
    expect((t.final.ops as any[])[0].op).toBe('insert_blocks');
  });
});

describe('CASE 3 — the captured keyed operation reads through, no repair', () => {
  it('records read.ok, no repair, and the canonical insert op for the exact Gemini keyed payload', async () => {
    setCapture(true);
    // The EXACT captured shape: the operation name is the KEY, its arguments the
    // value — a fully-specified, correct operation the reader used to refuse as
    // `malformed_op`, spending the ONE repair call merely to move the name into
    // `op`. The anchor is the final existing block of this fixture.
    const payload = [
      {
        insert_blocks: {
          afterId: 'blk_munxuo1u_w',
          blocks: [
            { content: '# SANNPRÓFUN EDIT-CONTRACT — DIAGNOSTIC', id: 'blk_diag_001' },
            { content: 'Prófun á uppfærslu sömu verkvöru.', id: 'blk_diag_002' },
          ],
        },
      },
    ];
    const before = docBlocks();
    const res = await run(payload);

    // Behaviour: applied, NO model call.
    expect(res.metadata?.notApplied, res.content).toBeUndefined();
    expect(cloud.calls).toBe(0);
    expect(v01()!.currentRevisionNumber).toBe(3);

    // Revision 2 → 3 with every existing block preserved and both new blocks added.
    const blocks = rev(3)!.blocks;
    expect(blocks).toHaveLength(before.length + 2);
    expect(blocks.filter((b: any) => b.type === 'visual_evidence')).toHaveLength(1);
    for (const b of before) expect(blocks.find((x: any) => x.id === b.id)).toMatchObject({ id: b.id, type: b.type });
    const inserted = blocks.filter((b: any) => String(b.id).startsWith('blk_diag_'));
    expect(inserted.map((b: any) => b.type)).toEqual(['heading', 'paragraph']);
    expect(inserted[0].text).toBe('SANNPRÓFUN EDIT-CONTRACT — DIAGNOSTIC');

    const traces = artifactEditTraces();
    expect(traces).toHaveLength(1);
    const t = traces[0];

    // The raw payload is preserved exactly.
    expect(t.rawOps).toEqual(payload);
    expect((t.rawArgs as any).ops).toEqual(payload);

    // The normalization trace the task requires: read.ok / no repair / final.ok.
    expect(t.echo?.result).toBe('not_echo');
    expect(t.read?.ok).toBe(true);
    expect(t.read?.opCount).toBe(1);
    expect(t.repair?.attempted).toBe(false);
    expect(t.final.ok).toBe(true);
    expect((t.final.ops as any[])[0].op).toBe('insert_blocks');
    expect((t.final.ops as any[])[0].afterId).toBe('blk_munxuo1u_w');
    expect((t.final.ops as any[])[0].blocks).toHaveLength(2);
  });
});

describe('CASE 2 — an unprovable payload reaches repair and records the refusal', () => {
  it('records malformed_op, the repair call, the fingerprint change and repair_content_changed', async () => {
    setCapture(true);
    // A whole-document payload with every id dropped: the echo converter cannot
    // prove preservation, so it is not an echo and falls to the readers/repair.
    const payload = [
      { type: 'heading', level: 1, text: 'Nýr kafli' },
      { type: 'paragraph', text: 'Ný málsgrein.' },
    ];
    // The repair model "converts" it to a patch with DIFFERENT text.
    cloud.replies = [
      JSON.stringify([
        { op: 'insert_blocks', afterId: 'blk_munxuo1u_w', blocks: [{ id: 'x', type: 'paragraph', text: 'BREYTT TEXTI SEM ER EKKI SAMA.' }] },
      ]),
    ];

    const res = await run(payload);
    expect(res.metadata?.notApplied, res.content).toBe(true);
    expect(res.content).toContain('Nothing was changed.');
    expect(cloud.calls).toBe(1, 'exactly one repair call');
    expect(v01()!.currentRevisionNumber).toBe(2);
    expect(rev(3)).toBeUndefined();

    const traces = artifactEditTraces();
    expect(traces).toHaveLength(1);
    const t = traces[0];

    // The exact raw input survives unchanged.
    expect(t.rawOps).toEqual(payload);

    // Echo converter saw the payload but could not treat it as a proven echo.
    expect(t.echo?.result).toBe('not_echo');
    // The operation reader refused it.
    expect(t.read?.ok).toBe(false);
    expect(t.read?.code).toBe('malformed_op');
    // Repair ran once and its output was rejected by the fingerprint.
    expect(t.repair?.attempted).toBe(true);
    expect(t.repair?.input).toEqual(payload);
    expect(typeof t.repair?.rawReply).toBe('string');
    expect(t.repair?.code).toBe('repair_content_changed');
    expect(t.repair?.fingerprint?.preserved).toBe(false);
    expect(t.repair?.fingerprint?.changed ?? 0).toBeGreaterThan(0);
    expect(Array.isArray(t.repair?.fingerprint?.baseline)).toBe(true);
    expect(Array.isArray(t.repair?.fingerprint?.result)).toBe(true);
    // Final deterministic refusal.
    expect(t.final.ok).toBe(false);
    expect(t.final.refusalCode).toBe('repair_content_changed');
    expect(String(t.final.refusalReason)).toContain('Nothing was changed.');
  });
});

describe('capture is inert unless enabled', () => {
  it('records nothing and behaves identically when diagnostics are off', async () => {
    setCapture(false);
    const payload = [...docBlocks(), NEW_HEADING, NEW_PARAGRAPH];
    const res = await run(payload);
    expect(res.metadata?.notApplied, res.content).toBeUndefined();
    expect(v01()!.currentRevisionNumber).toBe(3);
    expect(cloud.calls).toBe(0);
    expect(artifactEditTraces()).toHaveLength(0);
  });

  it('clears the ring on demand', async () => {
    setCapture(true);
    await run([...docBlocks(), NEW_HEADING, NEW_PARAGRAPH]);
    expect(artifactEditTraces()).toHaveLength(1);
    clearArtifactEditTraces();
    expect(artifactEditTraces()).toHaveLength(0);
  });
});
