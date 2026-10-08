/**
 * 3.79.6 follow-up — the turn's canonical document must win when the model's
 * own reference names no real artifact.
 *
 * The live open-document failure: Gemini was asked to edit the canonical V01
 * work product, and — handed no id it could use — it emitted `edit_artifact`
 * with the notebook's own id (`172b477c-…`, a BARE UUID, not `art_…`). The
 * 3.79.6 binding that exists to protect exactly this case matched only the
 * `art_…` SHAPE, so it did not fire, and a correct edit was refused with
 * `No artifact matches "172b477c-…"`.
 *
 * These tests pin the general rule: when the app has deterministically resolved
 * the turn's document (`turnArtifactId`) and the call's reference resolves to no
 * in-scope real artifact, the reference is not a target and the app's document
 * wins — whatever SHAPE the invented id has. A reference that names a REAL
 * document is still respected, and a CROSS-PROJECT reference is still refused.
 *
 * `settleNamedArtifactForTurn` is the companion half: the global chat has no
 * project in scope, so a document named by its FULL title must still resolve
 * (by title) — and nothing weaker than a title may.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { settleNamedArtifactForTurn } from '../lib/artifacts/service';

const PROJECT = '11111111-1111-1111-1111-111111111111';
const OTHER_PROJECT = '22222222-2222-2222-2222-222222222222';

const V01_ID = 'art_be1f1c23-f323-4978-a57f-23ae94fa21d3';
const V01_TITLE = 'V01 — Úttekt á núverandi aðstæðum og undirbúningur niðurrifs';
const OTHER_IN_PROJECT = 'art_11111111-2222-3333-4444-555555555555';
const OTHER_TITLE = 'Framkvæmdaáætlun — G9';
const FOREIGN_ID = 'art_99999999-9999-9999-9999-999999999999';

/** The exact id Gemini copied from its own notebook context in the live run. */
const LIVE_FABRICATED_BARE_UUID = '172b477c-f1e7-4262-bd6b-99d8c3a5057b';

let artifacts: any[];
let revisions: any[];

const blocksV1 = () => [
  { id: 'h1', type: 'heading', level: 1, text: '1. Inngangur' },
  { id: 'p1', type: 'paragraph', text: 'Núverandi ástand er skráð hér.' },
  { id: 've1', type: 'visual_evidence', sourceType: 'source', sourceId: 'src-austur', caption: 'Mynd 1', viewLabel: 'Austur', contentSha256: 'a'.repeat(64) },
];

const detailOf = (a: any) => ({ summary: a, revision: revisions.find((r) => r.id === a.currentRevisionId), publications: [] });

const invoke = vi.fn(async (command: string, args: any) => {
  switch (command) {
    case 'project:list':
    case 'project_list':
      return [
        { id: PROJECT, name: 'Ölgerðin', lifecycle: 'active', status: 'active' },
        { id: OTHER_PROJECT, name: 'Brúin yfir Ölfusá', lifecycle: 'active', status: 'active' },
      ];
    case 'project:get':
    case 'project_get':
      return { id: PROJECT, name: 'Ölgerðin', lifecycle: 'active', status: 'active', metadata: {} };
    case 'artifact_list':
      return args?.projectId ? artifacts.filter((a) => a.projectId === args.projectId) : artifacts;
    case 'artifact_get': {
      const a = artifacts.find((x) => x.id === args.id);
      return a ? detailOf(a) : null;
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
      return detailOf(a);
    }
    case 'artifact_revision_list':
      return revisions.filter((r) => r.artifactId === args.artifactId).sort((x, y) => y.revisionNumber - x.revisionNumber);
    case 'knowledgebase_resolve_visual_source': {
      const shaSrc = args.sourceId === 'src-austur' ? 'a'.repeat(64) : 'b'.repeat(64);
      return { status: 'ok', sourceId: args.sourceId, projectId: PROJECT, knowledgeBaseId: 'kb1', name: args.sourceId, format: 'png', width: 100, height: 100, bytes: 10, sha256: shaSrc, ingestedVision: false, visionModel: null };
    }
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
  tauriAdapter: { invoke: (c: string, a: any) => invoke(c, a), listen: async () => () => {} },
}));

const seed = () => {
  artifacts = [
    { id: V01_ID, projectId: PROJECT, title: V01_TITLE, artifactType: 'checklist', status: 'draft', currentRevisionId: 'rev_1', currentRevisionNumber: 1 },
    { id: OTHER_IN_PROJECT, projectId: PROJECT, title: OTHER_TITLE, artifactType: 'execution_plan', status: 'draft', currentRevisionId: 'rev_o', currentRevisionNumber: 1 },
  ];
  revisions = [
    { id: 'rev_1', artifactId: V01_ID, revisionNumber: 1, title: V01_TITLE, blocks: blocksV1(), sourceManifest: [], changeSummary: 'Initial version' },
    { id: 'rev_o', artifactId: OTHER_IN_PROJECT, revisionNumber: 1, title: OTHER_TITLE, blocks: [{ id: 'h1', type: 'heading', level: 1, text: 'Framkvæmdaáætlun' }], sourceManifest: [], changeSummary: 'Initial version' },
  ];
};

const run = async (args: Record<string, unknown>, context: Record<string, unknown> = {}) => {
  const { toolExecutor } = await import('../lib/toolExecutor');
  const { testAuthority } = await import('./helpers/testAuthority');
  // Bounded test authority so the ARTIFACT-EDIT binding is what is under test;
  // the mutation-authority permission gate itself is proven separately.
  return toolExecutor.execute(
    { name: 'edit_artifact', args } as any,
    { mutationAuthority: testAuthority(['create_artifact', 'edit_artifact', 'publish_artifact']), ...context } as any
  );
};

const appendSection = (id: unknown) => ({
  id,
  summary: 'Bætti við kafla',
  ops: [{ op: 'insert_blocks', sectionHeadingId: 'h1', blocks: [{ id: 'h2', type: 'heading', level: 1, text: '2. Nýr kafli' }, { id: 'p2', type: 'paragraph', text: 'Ný málsgrein.' }] }],
});

beforeEach(() => {
  seed();
  invoke.mockClear();
});

describe('a fabricated id cannot lose the turn its document', () => {
  it('the LIVE bare-UUID fabrication (the notebook id) edits the turn document', async () => {
    const res = await run(appendSection(LIVE_FABRICATED_BARE_UUID), { projectId: PROJECT, turnArtifactId: V01_ID });
    expect(res.metadata?.notApplied, res.content).toBeUndefined();
    expect(res.metadata?.artifactId).toBe(V01_ID);
    const after = revisions.find((r) => r.revisionNumber === 2)!;
    expect((after.blocks as any[]).some((b) => b.id === 'h2')).toBe(true);
    // The visual evidence the patch never touched survives verbatim.
    expect((after.blocks as any[]).find((b) => b.id === 've1')?.sourceId).toBe('src-austur');
  });

  it('the same fabrication is REFUSED when the app never settled a turn document', async () => {
    const res = await run(appendSection(LIVE_FABRICATED_BARE_UUID), { projectId: PROJECT });
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.content).toMatch(/No artifact matches/);
    // Nothing written.
    expect(revisions.filter((r) => r.revisionNumber === 2)).toHaveLength(0);
  });

  it('an `art_…`-shaped fabrication also binds to the turn document (unchanged)', async () => {
    const res = await run(appendSection(FOREIGN_ID), { projectId: PROJECT, turnArtifactId: V01_ID });
    expect(res.metadata?.notApplied, res.content).toBeUndefined();
    expect(res.metadata?.artifactId).toBe(V01_ID);
  });
});

describe('the binding never overrides a real target or the scope check', () => {
  it('a REAL in-scope artifact named by the call is respected over the turn document', async () => {
    const res = await run(appendSection(OTHER_IN_PROJECT), { projectId: PROJECT, turnArtifactId: V01_ID });
    expect(res.metadata?.notApplied, res.content).toBeUndefined();
    expect(res.metadata?.artifactId).toBe(OTHER_IN_PROJECT);
    expect(revisions.filter((r) => r.artifactId === V01_ID && r.revisionNumber === 2)).toHaveLength(0);
  });

  it('a CROSS-PROJECT reference is still refused, not re-bound to the turn document', async () => {
    artifacts.push({ id: FOREIGN_ID, projectId: OTHER_PROJECT, title: 'Annað skjal', artifactType: 'freeform_professional', status: 'draft', currentRevisionId: 'rev_f', currentRevisionNumber: 1 });
    revisions.push({ id: 'rev_f', artifactId: FOREIGN_ID, revisionNumber: 1, title: 'Annað skjal', blocks: [{ id: 'x', type: 'paragraph', text: 'x' }], sourceManifest: [] });
    const res = await run(appendSection(FOREIGN_ID), { projectId: PROJECT, turnArtifactId: V01_ID });
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.content).toMatch(/different project/i);
    expect(revisions.filter((r) => r.artifactId === V01_ID && r.revisionNumber === 2)).toHaveLength(0);
  });
});

describe('settleNamedArtifactForTurn — a title is a certainty, a type is not', () => {
  const list = () => [
    { id: V01_ID, projectId: PROJECT, title: V01_TITLE, artifactType: 'checklist', status: 'draft', currentRevisionNumber: 1, currentRevisionId: 'rev_1', lastPublicationLabel: '' },
    { id: FOREIGN_ID, projectId: OTHER_PROJECT, title: 'Annað skjal', artifactType: 'checklist', status: 'draft', currentRevisionNumber: 1, currentRevisionId: 'rev_f', lastPublicationLabel: '' },
  ] as any[];

  it('unscoped: the full title the user typed resolves across the whole portfolio', () => {
    const settled = settleNamedArtifactForTurn({ artifacts: list(), message: `Uppfærðu verkvöruna "${V01_TITLE}" og vistaðu.`, scoped: false });
    expect(settled.via).toBe('title');
    expect(settled.candidates.map((a) => a.id)).toEqual([V01_ID]);
  });

  it('unscoped: a detected type alone resolves NOTHING (two projects hold that type)', () => {
    const settled = settleNamedArtifactForTurn({ artifacts: list(), message: 'Uppfærðu gátlistann.', type: 'checklist', scoped: false });
    expect(settled.via).toBe('none');
    expect(settled.candidates).toEqual([]);
  });

  it('unscoped: two independent matching titles stay ambiguous', () => {
    const arts = [
      { id: 'art_a', projectId: PROJECT, title: 'V01 — Úttekt á núverandi aðstæðum', artifactType: 'checklist', status: 'draft', currentRevisionNumber: 1, currentRevisionId: 'r', lastPublicationLabel: '' },
      { id: 'art_b', projectId: OTHER_PROJECT, title: 'V01 — Undirbúningur niðurrifs', artifactType: 'checklist', status: 'draft', currentRevisionNumber: 1, currentRevisionId: 'r', lastPublicationLabel: '' },
    ] as any[];
    const settled = settleNamedArtifactForTurn({ artifacts: arts, message: 'Uppfærðu "V01 — Úttekt á núverandi aðstæðum" og "V01 — Undirbúningur niðurrifs".', scoped: false });
    expect(settled.via).toBe('ambiguous');
  });

  it('scoped: the type/sole fallbacks are still available within one project', () => {
    const single = [list()[0]];
    expect(settleNamedArtifactForTurn({ artifacts: single, message: 'Uppfærðu gátlistann.', type: 'checklist', scoped: true }).via).toBe('type');
  });
});

describe('deterministic open-document proof — production-shaped V01', () => {
  const DUP_ID = 'art_27145930-f856-4c0f-a419-a2d5015752e7';
  const DUP_TITLE = `${V01_TITLE} (Rev 02)`;
  const sha = 'b'.repeat(64);

  /** 27 blocks incl. 5 visual_evidence — the shape of the real V01 revision 2. */
  const productionV01 = () => {
    const blocks: any[] = [];
    for (let i = 1; i <= 9; i++) {
      blocks.push({ id: `h${i}`, type: 'heading', level: 1, text: `${i}. Kafli` });
      blocks.push({ id: `p${i}`, type: 'paragraph', text: `Efni í kafla ${i}.` });
    }
    for (let v = 1; v <= 5; v++) {
      blocks.push({ id: `ve${v}`, type: 'visual_evidence', sourceType: 'source', sourceId: `src-${v}`, caption: `Mynd ${v}`, viewLabel: `Staður ${v}`, contentSha256: sha });
    }
    blocks.push({ id: 'h10', type: 'heading', level: 1, text: '10. Næstu skref' });
    blocks.push({ id: 'p10', type: 'paragraph', text: 'Framkvæma vettvangsskoðun.' });
    blocks.push({ id: 'sr1', type: 'source_reference', sourceType: 'source', sourceId: 'src-1', note: 'heimild' });
    blocks.push({ id: 't1', type: 'table', columns: ['Atriði', 'Áhætta'], rows: [{ id: 'r1', cells: ['Lagnir', 'Há'] }] });
    blocks.push({ id: 'cl1', type: 'checklist', items: [{ id: 'i1', text: 'Loka rafmagni', checked: false }] });
    blocks.push({ id: 'ca1', type: 'callout', tone: 'info', text: 'Athugið.' });
    return blocks;
  };

  it('rev 2 → rev 3, same id, all 5 visuals preserved, rev 2 immutable, duplicate untouched', async () => {
    const v1 = productionV01();
    const v2 = productionV01();
    artifacts = [
      { id: V01_ID, projectId: PROJECT, title: V01_TITLE, artifactType: 'checklist', status: 'draft', currentRevisionId: 'rev_2', currentRevisionNumber: 2 },
      { id: DUP_ID, projectId: PROJECT, title: DUP_TITLE, artifactType: 'freeform_professional', status: 'draft', currentRevisionId: 'rev_dup', currentRevisionNumber: 1 },
    ];
    revisions = [
      { id: 'rev_1', artifactId: V01_ID, revisionNumber: 1, title: V01_TITLE, blocks: v1, sourceManifest: [], changeSummary: 'Initial version' },
      { id: 'rev_2', artifactId: V01_ID, revisionNumber: 2, title: V01_TITLE, blocks: v2, sourceManifest: [], changeSummary: 'Revision 2' },
      { id: 'rev_dup', artifactId: DUP_ID, revisionNumber: 1, title: DUP_TITLE, blocks: [{ id: 'd1', type: 'paragraph', text: 'afrit' }], sourceManifest: [], changeSummary: 'Initial version' },
    ];

    const res = await run(appendSection(LIVE_FABRICATED_BARE_UUID), { projectId: PROJECT, turnArtifactId: V01_ID });
    expect(res.metadata?.notApplied, res.content).toBeUndefined();
    expect(res.metadata?.artifactId).toBe(V01_ID);

    const v01 = artifacts.find((a) => a.id === V01_ID)!;
    expect(v01.id).toBe(V01_ID); // same document — no substitute created
    expect(v01.currentRevisionNumber).toBe(3);
    expect(artifacts.filter((a) => a.projectId === PROJECT && a.title === V01_TITLE)).toHaveLength(1);

    const rev3 = revisions.find((r) => r.artifactId === V01_ID && r.revisionNumber === 3)!;
    expect(rev3).toBeTruthy();
    // Complete snapshot: the untouched blocks and ALL five visuals are present.
    const ids = new Set((rev3.blocks as any[]).map((b) => b.id));
    for (const b of v2) expect(ids.has(b.id)).toBe(true);
    expect((rev3.blocks as any[]).filter((b) => b.type === 'visual_evidence')).toHaveLength(5);
    // Revision 2 is immutable (still exactly what it was).
    expect(revisions.find((r) => r.id === 'rev_2')!.blocks).toBe(v2);
    // The accidental duplicate was not touched and no new artifact appeared.
    expect(revisions.filter((r) => r.artifactId === DUP_ID)).toHaveLength(1);
    expect(artifacts).toHaveLength(2);
  });
});

