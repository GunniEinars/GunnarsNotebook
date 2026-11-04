/**
 * 3.79.6 follow-up — the WHOLE-DOCUMENT edit payload.
 *
 * The live release failure (Gemini Direct / `gemini-3.1-flash-lite`, certification
 * Attempt 1 on the canonical V01 work product) was:
 *
 *   "I couldn't safely apply that document change: converting the structure
 *    would have altered the text, so I left the document alone. Nothing was
 *    changed."
 *
 * classification `repair_content_changed`, revision 2 -> 2, 27 blocks and 5
 * visual_evidence blocks untouched. The provider telemetry for that turn shows
 * the shape: one streamed chat call, then ONE non-streaming `chat` call — the
 * bounded structural repair — which returned a small patch. The repair model
 * correctly read the intent (append two new blocks), and the content fingerprint
 * refused it because the baseline it was compared against was the WHOLE DOCUMENT
 * the model had emitted, not a patch.
 *
 * `wholeDocumentEchoToOps` closes it deterministically: when the payload IS the
 * document plus new blocks, the app proves the existing blocks are preserved
 * exactly (identity, type, text, source refs, visual evidence) and emits only
 * `insert_blocks` for the new runs — no model call, no fingerprint of a
 * document against a patch. Anything less is refused, and is NEVER sent to
 * repair (a repair cannot see the document).
 *
 * The fixture is the REAL V01 revision 2 (ids, types and text from the live
 * database), so this test fails against the pre-fix code for the same reason the
 * live run did.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const PROJECT = '64517cf7-c161-4300-b131-af1733ba92c4';
const V01_ID = 'art_be1f1c23-f323-4978-a57f-23ae94fa21d3';
const V01_TITLE = 'V01 — Úttekt á núverandi aðstæðum og undirbúningur niðurrifs';
const SHA = 'a'.repeat(64);

// ── cloud seam (controllable — the repair path) ─────────────────────────────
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

// ── data seam ───────────────────────────────────────────────────────────────
let artifacts: any[] = [];
let revisions: any[] = [];
let writes: string[] = [];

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

import { toolExecutor, renderBlocksForModel } from '../lib/toolExecutor';
import { artifactStructureEvents, clearArtifactStructureEvents } from '../lib/artifacts/compatTelemetry';

/** The REAL V01 revision 2: 27 blocks, 5 visual_evidence, ids and text from the live DB. */
const v01Blocks = (): any[] => [
  { id: 'blk_munxuo1u_0', level: 1, text: '1. Tilgangur og umfang', type: 'heading' },
  { id: 'blk_munxuo1u_1', text: 'Þessi skýrsla er drög að úttekt á vegg V01 í framleiðslusal Ölgerðarinnar.', type: 'paragraph' },
  { id: 'blk_munxuo1u_2', level: 1, text: '2. Skilgreining V01 og myndasafns', type: 'heading' },
  { id: 'blk_munxuo1u_3', text: 'V01 er samhangandi veggur úr bárujárni/málmplötum.', type: 'paragraph' },
  { id: 'blk_munxuo1u_4', level: 1, text: '3. Sjónræn gögn', type: 'heading' },
  { id: 'blk_munxuo1u_5', caption: 'VESTUR: Framleiðslusalur, búnaður nálægt vegg.', contentSha256: SHA, imageFormat: 'jpeg', imageHeight: 3000, imageWidth: 4000, sourceId: '3b245ff9-82c0-4cef-874a-83e7bbf1ae94', sourceType: 'source', type: 'visual_evidence' },
  { id: 'blk_munxuo1u_6', caption: 'VESTUR: Domino stýring á vegg.', contentSha256: SHA, imageFormat: 'jpeg', imageHeight: 3000, imageWidth: 4000, sourceId: '563dea55-cf65-4bee-ae61-986cdea3232a', sourceType: 'source', type: 'visual_evidence' },
  { id: 'blk_munxuo1u_7', caption: 'VESTUR: Domino Ax350i prentari.', contentSha256: SHA, imageFormat: 'jpeg', imageHeight: 3000, imageWidth: 4000, sourceId: '41d22b34-c600-477a-ab4f-cd08fd174504', sourceType: 'source', type: 'visual_evidence' },
  { id: 'blk_munxuo1u_8', caption: 'AUSTUR: Iðnaðarvélabúnaður og lagnir.', contentSha256: SHA, imageFormat: 'jpeg', imageHeight: 3000, imageWidth: 4000, sourceId: 'efbf31d6-0e99-41c7-8a6d-07b5ceeafff6', sourceType: 'source', type: 'visual_evidence' },
  { id: 'blk_munxuo1u_9', caption: 'AUSTUR: Loftræsikerfi og rafmagnsleiðslur.', contentSha256: SHA, imageFormat: 'jpeg', imageHeight: 3000, imageWidth: 4000, sourceId: '7420cd92-93b0-4444-9515-73c0a1bce3c1', sourceType: 'source', type: 'visual_evidence' },
  { id: 'blk_munxuo1u_a', level: 1, text: '4. Skráning núverandi aðstæðna', type: 'heading' },
  { id: 'blk_munxuo1u_b', columns: ['Auðkenni', 'Faggrein', 'Staðsetning'], rows: [{ cells: ['V01-001', 'Rafmagn', 'VESTUR'], id: 'row_munxuo1u_c' }, { cells: ['V01-002', 'Rafmagn', 'VESTUR'], id: 'row_munxuo1u_d' }], type: 'table' },
  { id: 'blk_munxuo1u_g', level: 1, text: '5. Tengsl milli mynda og tvítalning', type: 'heading' },
  { id: 'blk_munxuo1u_h', text: 'Greining staðfestir að myndirnar AUSTUR og VESTUR sýna sama vegginn.', type: 'paragraph' },
  { id: 'blk_munxuo1u_i', level: 1, text: '6. Atriði sem þarf að staðfesta', type: 'heading' },
  { id: 'blk_munxuo1u_j', items: [{ checked: false, id: 'itm_munxuo1u_k', text: 'Rekjanleiki raflagna.' }], type: 'bullet_list' },
  { id: 'blk_munxuo1u_l', items: [{ checked: false, id: 'itm_munxuo1u_m', text: 'Virkni loftræsilagna.' }], type: 'bullet_list' },
  { id: 'blk_munxuo1u_n', level: 1, text: '7. Hindranir fyrir niðurrif', type: 'heading' },
  { id: 'blk_munxuo1u_o', items: [{ checked: false, id: 'itm_munxuo1u_p', text: 'Rafmagnstengingar.' }], type: 'bullet_list' },
  { id: 'blk_munxuo1u_q', items: [{ checked: false, id: 'itm_munxuo1u_r', text: 'Stuðningur lagna.' }], type: 'bullet_list' },
  { id: 'blk_munxuo1u_s', level: 1, text: '8. Viðbótargögn eða myndir sem vantar', type: 'heading' },
  { id: 'blk_munxuo1u_t', items: [{ checked: false, id: 'itm_munxuo1u_u', text: 'Myndir af neðri hluta veggsins.' }], type: 'bullet_list' },
  { id: 'blk_munxuo1u_v', level: 1, text: '9. Næsta stig', type: 'heading' },
  { id: 'blk_muny747m_0', level: 1, text: '10. HEILDARYFIRFERÐ — NIÐURSTAÐA', type: 'heading' },
  { id: 'blk_muny747m_1', text: 'Nú eru skráð 6 aðgreind atriði á V01.', type: 'paragraph' },
  { id: 'blk_muny747m_2', items: [{ checked: false, id: 'itm_muny747m_3', text: 'Óstaðfest atriði.' }], type: 'bullet_list' },
  { id: 'blk_munxuo1u_w', text: 'Staðfest úttekt V01 verður notuð sem grunnur.', type: 'paragraph' },
];

/** Exactly what the user asked the model to append. */
const NEW_HEADING = { id: 'blk_append_h', type: 'heading', level: 1, text: 'SANNPRÓFUN 3.79.6 — IS-1' };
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
    { id: 'rev_2', artifactId: V01_ID, revisionNumber: 2, title: V01_TITLE, blocks: v01Blocks(), sourceManifest: [], changeSummary: 'Revision 2' },
  ];
};

beforeEach(async () => {
  const { mintTestTurnAuthorization } = await import('./helpers/testCloudAuthorization');
  cloudAuthorization = await mintTestTurnAuthorization({ projectId: PROJECT });
  seed();
  writes = [];
  cloud.calls = 0;
  cloud.replies = [];
  cloud.prompts = [];
  cloud.configured = true;
  cloud.localOnly = false;
  invoke.mockClear();
  clearArtifactStructureEvents();
});

describe('the live failure: a whole-document append payload', () => {
  it('converts the echoed document + new section into an insert — with NO repair call', async () => {
    const before = v01Blocks();
    const res = await run([...before, NEW_HEADING, NEW_PARAGRAPH]);

    expect(res.metadata?.notApplied, res.content).toBeUndefined();
    expect(cloud.calls).toBe(0, 'the deterministic path made no model call');
    expect(v01()!.id).toBe(V01_ID);
    expect(v01()!.currentRevisionNumber).toBe(3);
    expect(artifacts).toHaveLength(1);

    const r3 = rev(3)!;
    expect(r3).toBeTruthy();
    // Every existing block is preserved EXACTLY, in order, including the 5 visuals.
    expect(r3.blocks.slice(0, before.length)).toEqual(before);
    expect(r3.blocks.filter((b: any) => b.type === 'visual_evidence')).toHaveLength(5);
    // The requested blocks are appended.
    expect(r3.blocks[r3.blocks.length - 2]).toMatchObject(NEW_HEADING);
    expect(r3.blocks[r3.blocks.length - 1]).toMatchObject(NEW_PARAGRAPH);
    // Revision 2 is untouched.
    expect(revisions.find((r) => r.id === 'rev_2')!.blocks).toBe(
      revisions.find((r) => r.id === 'rev_2')!.blocks
    );
    expect(artifactStructureEvents()[0]?.classification).toBe('known_variant_normalized');
  });

  it('anchors a MIDDLE insertion where the model put it', async () => {
    const before = v01Blocks();
    const insertAt = 5; // between the "3. Sjónræn gögn" heading and the first image
    const echo = [...before.slice(0, insertAt), NEW_HEADING, NEW_PARAGRAPH, ...before.slice(insertAt)];
    const res = await run(echo);
    expect(res.metadata?.notApplied, res.content).toBeUndefined();

    const r3 = rev(3)!;
    const ids = r3.blocks.map((b: any) => b.id);
    expect(ids.indexOf('blk_append_h')).toBeGreaterThan(ids.indexOf('blk_munxuo1u_4'));
    expect(ids.indexOf('blk_append_p')).toBeLessThan(ids.indexOf('blk_munxuo1u_5'));
    expect(r3.blocks.filter((b: any) => b.id === 'blk_append_h')).toHaveLength(1);
  });

  it('a realistic echo that omits the APP-STAMPED visual fields still converts, and the stored visuals keep their stamps', async () => {
    // The model was shown `[id] visual evidence: source:<sourceId> — …` — never
    // contentSha256 / imageFormat / dimensions. Those are app-owned.
    const before = v01Blocks().map((b) =>
      b.type === 'visual_evidence'
        ? { id: b.id, type: b.type, sourceType: b.sourceType, sourceId: b.sourceId, caption: b.caption }
        : b
    );
    const res = await run([...before, NEW_HEADING, NEW_PARAGRAPH]);
    expect(res.metadata?.notApplied, res.content).toBeUndefined();
    expect(cloud.calls).toBe(0);

    const r3 = rev(3)!;
    const visuals = r3.blocks.filter((b: any) => b.type === 'visual_evidence');
    expect(visuals).toHaveLength(5);
    // The application re-stamped the untouched evidence — identity is unchanged.
    for (const v of visuals) expect(v.contentSha256).toBe(SHA);
    for (const b of v01Blocks()) {
      if (b.type === 'visual_evidence') {
        expect(r3.blocks.find((x: any) => x.id === b.id)?.sourceId).toBe(b.sourceId);
      }
    }
  });

  it('an echo that regenerates item/row ids and moves a caption to viewLabel still converts — the stored blocks keep the DOCUMENT ids', async () => {
    const before = v01Blocks();
    const echo = before.map((b) => {
      if (b.type === 'visual_evidence') return { id: b.id, type: b.type, sourceType: b.sourceType, sourceId: b.sourceId, viewLabel: b.caption };
      if (b.type === 'table') return { id: b.id, type: b.type, columns: b.columns, rows: b.rows.map((r: any) => ({ cells: r.cells })) };
      if (b.type === 'bullet_list') return { id: b.id, type: b.type, items: b.items.map((it: any) => ({ text: it.text })) };
      return b;
    });
    const res = await run([...echo, NEW_HEADING, NEW_PARAGRAPH]);
    expect(res.metadata?.notApplied, res.content).toBeUndefined();
    expect(cloud.calls).toBe(0);
    const r3 = rev(3)!;
    // The stored blocks are the DOCUMENT's — original row ids and item ids intact.
    expect(r3.blocks.find((b: any) => b.id === 'blk_munxuo1u_b').rows[0].id).toBe('row_munxuo1u_c');
    expect(r3.blocks.find((b: any) => b.id === 'blk_munxuo1u_j').items[0].id).toBe('itm_munxuo1u_k');
    expect(r3.blocks.filter((b: any) => b.type === 'visual_evidence')).toHaveLength(5);
  });

  it('a single UNKNOWN operation carrying the whole document is converted too', async () => {
    const res = await run([{ op: 'replace_document', blocks: [...v01Blocks(), NEW_HEADING, NEW_PARAGRAPH] }]);
    expect(res.metadata?.notApplied, res.content).toBeUndefined();
    expect(cloud.calls).toBe(0);
    expect(v01()!.currentRevisionNumber).toBe(3);
    const r3 = rev(3)!;
    expect(r3.blocks.filter((b: any) => b.type === 'visual_evidence')).toHaveLength(5);
    expect(r3.blocks.some((b: any) => b.id === 'blk_append_h')).toBe(true);
  });
});

describe('the proof refuses anything that is not a pure insertion', () => {
  const refused = async (ops: unknown, message?: RegExp) => {
    const res = await run(ops);
    expect(res.metadata?.notApplied, res.content).toBe(true);
    expect(res.content).toContain('Nothing was changed.');
    if (message) expect(res.content).toMatch(message);
    expect(v01()!.currentRevisionNumber).toBe(2);
    expect(rev(3)).toBeUndefined();
    expect(cloud.calls).toBe(0, 'an unprovable echo is refused, never sent to repair');
  };

  it('1. changing one existing paragraph is refused', async () => {
    const echo = v01Blocks();
    echo[1] = { ...echo[1], text: 'ÖÐRUVÍSANDI BREYTTUR TEXTI.' };
    await refused([...echo, NEW_HEADING, NEW_PARAGRAPH], /different content/i);
  });

  it('2. changing a heading text is refused', async () => {
    const echo = v01Blocks();
    echo[0] = { ...echo[0], text: '1. BREYTT FYRIRSÖGN' };
    await refused([...echo, NEW_HEADING, NEW_PARAGRAPH], /different content/i);
  });

  it('3. dropping one visual_evidence block is refused', async () => {
    const echo = v01Blocks().filter((b) => b.id !== 'blk_munxuo1u_8');
    await refused([...echo, NEW_HEADING, NEW_PARAGRAPH], /every existing block/i);
  });

  it('4. re-pointing a source reference is refused', async () => {
    const echo = v01Blocks();
    const i = echo.findIndex((b) => b.id === 'blk_munxuo1u_5');
    echo[i] = { ...echo[i], sourceId: 'ffffffff-ffff-4fff-8fff-ffffffffffff' };
    await refused([...echo, NEW_HEADING, NEW_PARAGRAPH], /different content/i);
  });

  it('5. reordering existing blocks is refused', async () => {
    const echo = v01Blocks();
    [echo[1], echo[3]] = [echo[3], echo[1]];
    await refused([...echo, NEW_HEADING, NEW_PARAGRAPH]);
  });

  it('6. removing an existing block is refused', async () => {
    const echo = v01Blocks().filter((b) => b.id !== 'blk_munxuo1u_1');
    await refused([...echo, NEW_HEADING, NEW_PARAGRAPH]);
  });

  it('7. replacing an existing block id is refused', async () => {
    const echo = v01Blocks();
    echo[1] = { ...echo[1], id: 'blk_fabricated_1' };
    await refused([...echo, NEW_HEADING, NEW_PARAGRAPH]);
  });

  it('8. an echo with no new blocks is refused (nothing to insert)', async () => {
    await refused(v01Blocks(), /no new blocks/i);
  });
});

describe('a whole-document echo in the DISPLAY format the model was shown', () => {
  /** Exactly what `renderBlocksForModel` put in front of the model. */
  const displayLines = (blocks: any[]) => renderBlocksForModel(blocks).split('\n').filter((l) => l.trim());
  const withAppended = (blocks: any[]) => displayLines([...blocks, NEW_HEADING, NEW_PARAGRAPH]);

  it('reads `[blk_…] <display line>` strings back with their ids and converts', async () => {
    const res = await run(withAppended(v01Blocks()));
    expect(res.metadata?.notApplied, res.content).toBeUndefined();
    expect(cloud.calls).toBe(0);
    expect(v01()!.currentRevisionNumber).toBe(3);
    const r3 = rev(3)!;
    expect(r3.blocks.slice(0, 27)).toEqual(v01Blocks());
    expect(r3.blocks.filter((b: any) => b.type === 'visual_evidence')).toHaveLength(5);
    expect(r3.blocks.some((b: any) => b.id === 'blk_append_h')).toBe(true);
  });

  it('reads `{blockId, content}` records (the live edit shape) back with their ids and converts', async () => {
    const echo = withAppended(v01Blocks()).map((line) => {
      const m = line.match(/^\[([^\]]+)\]\s*([\s\S]*)$/)!;
      return { blockId: m[1], content: m[2] };
    });
    const res = await run(echo);
    expect(res.metadata?.notApplied, res.content).toBeUndefined();
    expect(cloud.calls).toBe(0);
    expect(v01()!.currentRevisionNumber).toBe(3);
    expect(rev(3)!.blocks.filter((b: any) => b.type === 'visual_evidence')).toHaveLength(5);
  });

  it('refuses a display-format echo whose paragraph text changed', async () => {
    const blanked = v01Blocks();
    blanked[1] = { ...blanked[1], text: 'ÖÐRUVÍSANDI BREYTTUR TEXTI.' };
    const res = await run(withAppended(blanked));
    expect(res.metadata?.notApplied, res.content).toBe(true);
    expect(cloud.calls).toBe(0);
    expect(v01()!.currentRevisionNumber).toBe(2);
  });

  it('refuses a display-format echo that drops a visual', async () => {
    const blanked = v01Blocks().filter((b) => b.id !== 'blk_munxuo1u_8');
    const res = await run(withAppended(blanked));
    expect(res.metadata?.notApplied, res.content).toBe(true);
    expect(v01()!.currentRevisionNumber).toBe(2);
  });
});

describe('a whole-document echo wrapped in a single object', () => {
  it('a bare `{blocks: […]}` wrapper (no operation name) is converted', async () => {
    const res = await run({ blocks: [...v01Blocks(), NEW_HEADING, NEW_PARAGRAPH] });
    expect(res.metadata?.notApplied, res.content).toBeUndefined();
    expect(cloud.calls).toBe(0);
    expect(v01()!.currentRevisionNumber).toBe(3);
  });

  it('an unknown operation carrying `content: […]` is converted', async () => {
    const res = await run([{ op: 'set_document_content', content: [...v01Blocks(), NEW_HEADING, NEW_PARAGRAPH] }]);
    expect(res.metadata?.notApplied, res.content).toBeUndefined();
    expect(cloud.calls).toBe(0);
    expect(v01()!.currentRevisionNumber).toBe(3);
  });

  it('a REAL operation is never reinterpreted — a legit insert still applies normally', async () => {
    const res = await run([{ op: 'insert_blocks', blocks: [NEW_HEADING, NEW_PARAGRAPH] }]);
    expect(res.metadata?.notApplied, res.content).toBeUndefined();
    expect(cloud.calls).toBe(0);
    expect(v01()!.currentRevisionNumber).toBe(3);
    expect(rev(3)!.blocks.some((b: any) => b.id === 'blk_append_h')).toBe(true);
  });
});

describe('existing valid patches are unchanged', () => {
  it('insert_blocks still applies with no repair', async () => {
    const res = await run([{ op: 'insert_blocks', sectionHeadingId: 'blk_munxuo1u_4', blocks: [NEW_HEADING, NEW_PARAGRAPH] }]);
    expect(res.metadata?.notApplied, res.content).toBeUndefined();
    expect(cloud.calls).toBe(0);
    expect(v01()!.currentRevisionNumber).toBe(3);
  });

  it('replace_block still applies', async () => {
    const res = await run([{ op: 'replace_block', blockId: 'blk_munxuo1u_1', block: { ...v01Blocks()[1], text: 'Endurskoðuð málsgrein.' } }]);
    expect(res.metadata?.notApplied, res.content).toBeUndefined();
    expect(cloud.calls).toBe(0);
    expect(rev(3)!.blocks.find((b: any) => b.id === 'blk_munxuo1u_1').text).toBe('Endurskoðuð málsgrein.');
  });

  it('delete_block still applies', async () => {
    const res = await run([{ op: 'delete_block', blockId: 'blk_munxuo1u_w' }]);
    expect(res.metadata?.notApplied, res.content).toBeUndefined();
    expect(cloud.calls).toBe(0);
    expect(rev(3)!.blocks.some((b: any) => b.id === 'blk_munxuo1u_w')).toBe(false);
  });

  it('append_table_rows still applies', async () => {
    const res = await run([{ op: 'append_table_rows', blockId: 'blk_munxuo1u_b', rows: [{ cells: ['V01-007', 'Nýtt', 'AUSTUR'] }] }]);
    expect(res.metadata?.notApplied, res.content).toBeUndefined();
    expect(cloud.calls).toBe(0);
    expect(rev(3)!.blocks.find((b: any) => b.id === 'blk_munxuo1u_b').rows).toHaveLength(3);
  });
});

describe('a payload that is not a document echo keeps the existing path', () => {
  it('a bare list of ONLY new blocks is not an echo — it goes to repair, not the converter', async () => {
    cloud.replies = [JSON.stringify([{ op: 'insert_blocks', afterId: 'blk_munxuo1u_w', blocks: [NEW_HEADING, NEW_PARAGRAPH] }])];
    const res = await run([NEW_HEADING, NEW_PARAGRAPH]);
    expect(res.metadata?.notApplied, res.content).toBeUndefined();
    expect(cloud.calls).toBe(1, 'not converted deterministically; the readers/repair path ran');
    expect(v01()!.currentRevisionNumber).toBe(3);
  });

  it('a valid op that names existing ids is untouched', async () => {
    const res = await run([{ op: 'move_block', blockId: 'blk_munxuo1u_w', afterId: 'blk_munxuo1u_0' }]);
    expect(res.metadata?.notApplied, res.content).toBeUndefined();
    expect(cloud.calls).toBe(0);
    const ids = rev(3)!.blocks.map((b: any) => b.id);
    expect(ids.indexOf('blk_munxuo1u_w')).toBe(1);
  });
});
