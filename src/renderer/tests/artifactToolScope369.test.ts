/**
 * 3.69.1 — WHICH project an artifact tool acts on, and whether it may.
 *
 * Replayed through the REAL `toolExecutor` against an in-memory artifact store
 * that mirrors the Rust commands' shapes:
 *
 *   • a `_projectName` the call names but that does not resolve used to fall
 *     back to the page on screen (`resolveProjectRef` degrades a failed name to
 *     "no project", then `?? context.projectId`) — the run_skill F-1 shape;
 *   • a project the USER's message named lost to the active route;
 *   • editing/publishing a document named by title from a surface with no
 *     project (global chat) skipped the lifecycle gate, which only ever looked
 *     at `args.projectId || context.projectId`;
 *   • an open document of ANOTHER project fell through to "the project's only
 *     artifact" — editing a document the user was not looking at;
 *   • a model-supplied link to a row of another project (or no row at all) was
 *     stored and later printed that row's label in a formal document;
 *   • tasks created from a document landed in whatever project the call named.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const ACTIVE = 'aaaaaaaa-6b5a-4948-8736-251403f2e1d0';
const OTHER = 'bbbbbbbb-6b5a-4948-8736-251403f2e1d0';
const FROZEN = 'cccccccc-6b5a-4948-8736-251403f2e1d0';

const projects = [
  { id: ACTIVE, name: 'Ölgerðin', lifecycle: 'active', status: 'active' },
  { id: OTHER, name: 'Brúin yfir Ölfusá', lifecycle: 'active', status: 'active' },
  { id: FROZEN, name: 'Menningarhús', lifecycle: 'frozen', status: 'active' },
];

let artifacts: any[] = [];
let revisions: any[] = [];
let tasks: any[] = [];
let links: any[] = [];
const rfis = [
  { id: 'rfi-active', rfiNo: 'RFI-031', subject: 'Lyftugryfja', projectId: ACTIVE, status: 'submitted' },
  { id: 'rfi-other', rfiNo: 'RFI-031', subject: 'Brúarstöpull', projectId: OTHER, status: 'submitted' },
];

const detailOf = (a: any) => ({
  summary: a,
  revision: revisions.find((r) => r.id === a.currentRevisionId),
  publications: [],
});

const invoke = vi.fn(async (command: string, args: any) => {
  switch (command) {
    case 'project:list':
      return projects;
    case 'project:get':
    case 'project_get':
      return projects.find((p) => p.id === (typeof args === 'string' ? args : args?.id)) ?? null;
    case 'artifact_list':
      return args?.projectId ? artifacts.filter((a) => a.projectId === args.projectId) : artifacts;
    case 'artifact_get': {
      const a = artifacts.find((x) => x.id === args.id);
      return a ? detailOf(a) : null;
    }
    case 'artifact_create': {
      const d = args.data;
      const id = `art_${artifacts.length + 1}`;
      const rev = { id: `rev_${id}_1`, artifactId: id, revisionNumber: 1, title: d.title, blocks: d.blocks, sourceManifest: d.sourceManifest, changeSummary: 'Initial version' };
      revisions.push(rev);
      const a = { id, projectId: d.projectId, title: d.title, artifactType: d.artifactType, status: 'draft', currentRevisionId: rev.id, currentRevisionNumber: 1 };
      artifacts.push(a);
      return detailOf(a);
    }
    case 'artifact_update': {
      const d = args.data;
      const a = artifacts.find((x) => x.id === d.id);
      if (d.baseRevisionId && d.baseRevisionId !== a.currentRevisionId) {
        throw new Error('The document changed since it was read (it is now revision 2). Nothing was changed.');
      }
      const prev = revisions.find((r) => r.id === a.currentRevisionId);
      const rev = { ...prev, id: `rev_${a.id}_${a.currentRevisionNumber + 1}`, revisionNumber: a.currentRevisionNumber + 1, blocks: d.blocks ?? prev.blocks, sourceManifest: d.sourceManifest ?? prev.sourceManifest };
      revisions.push(rev);
      Object.assign(a, { currentRevisionId: rev.id, currentRevisionNumber: rev.revisionNumber });
      return detailOf(a);
    }
    case 'rfi_get':
      return rfis.find((r) => r.id === args.id) ?? null;
    case 'task_list':
      return tasks.filter((t) => !args?.projectId || t.projectId === args.projectId);
    case 'task:list':
      return tasks.filter((t) => !args?.projectId || t.projectId === args.projectId);
    case 'task:create': {
      const t = { id: `task_${tasks.length + 1}`, title: args.title, projectId: args.projectId, status: 'todo' };
      tasks.push(t);
      return t;
    }
    case 'risk_list':
    case 'rfi_list':
      return [];
    case 'entity_link_list':
      return links.filter((l) => l.fromId === args.entityId);
    case 'entity_link_create':
      links.push(args.data);
      return args.data;
    default:
      return null;
  }
});

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: { invoke: (c: string, a: any) => invoke(c, a), listen: async () => () => {} },
}));

const seedArtifact = (projectId: string, title: string, blocks: any[] = [{ id: 'h', type: 'heading', level: 1, text: title }]) => {
  const id = `art_seed_${artifacts.length + 1}`;
  const rev = { id: `rev_${id}_1`, artifactId: id, revisionNumber: 1, title, blocks, sourceManifest: [], changeSummary: 'Initial version' };
  revisions.push(rev);
  artifacts.push({ id, projectId, title, artifactType: 'execution_plan', status: 'draft', currentRevisionId: rev.id, currentRevisionNumber: 1 });
  return id;
};

const run = async (name: string, args: Record<string, unknown>, context: Record<string, unknown> = {}) => {
  const { toolExecutor } = await import('../lib/toolExecutor');
  const { testAuthority } = await import('./helpers/testAuthority');
  return toolExecutor.execute({ name, args } as any, {
    mutationAuthority: testAuthority([
      'create_artifact',
      'edit_artifact',
      'publish_artifact',
      'create_artifact_tasks',
      'create_task',
    ]),
    ...context,
  } as any);
};

const planBlocks = [{ id: 'h1', type: 'heading', level: 1, text: 'Undirbúningur' }, { id: 'p1', type: 'paragraph', text: 'Rafmagnsrof fyrst.' }];

beforeEach(() => {
  artifacts = [];
  revisions = [];
  tasks = [];
  links = [];
  invoke.mockClear();
});

describe('create_artifact resolves its project the canonical way', () => {
  it('a project the CALL named but that does not resolve is refused — never the page on screen', async () => {
    const res = await run(
      'create_artifact',
      { _projectName: 'Verkefni sem er ekki til', title: 'Framkvæmdaáætlun', artifactType: 'execution_plan', blocks: planBlocks },
      { projectId: ACTIVE }
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(artifacts).toHaveLength(0);
  });

  it('the project the MESSAGE named wins over the active route', async () => {
    const res = await run(
      'create_artifact',
      { title: 'Framkvæmdaáætlun', artifactType: 'execution_plan', blocks: planBlocks },
      { projectId: ACTIVE, namedProjectId: OTHER, namedProjectName: 'Brúin yfir Ölfusá' }
    );
    expect(res.metadata?.notApplied).toBeUndefined();
    expect(artifacts[0].projectId).toBe(OTHER);
  });

  it('a frozen project is refused by the handler, whatever the page on screen is', async () => {
    const res = await run(
      'create_artifact',
      { _projectName: 'Menningarhús', title: 'Áætlun', artifactType: 'execution_plan', blocks: planBlocks },
      { projectId: ACTIVE }
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(artifacts).toHaveLength(0);
  });

  it('a link to another project\'s RFI (or to nothing) is refused and nothing is stored', async () => {
    for (const entityId of ['rfi-other', 'rfi-does-not-exist']) {
      const res = await run(
        'create_artifact',
        {
          title: 'Áætlun',
          artifactType: 'execution_plan',
          blocks: [...planBlocks, { id: 'e', type: 'entity_reference', entityType: 'rfi', entityId }],
        },
        { projectId: ACTIVE }
      );
      expect(res.metadata?.notApplied).toBe(true);
      expect(res.content).toMatch(/not in this project/);
    }
    expect(artifacts).toHaveLength(0);
    const ok = await run(
      'create_artifact',
      { title: 'Áætlun', artifactType: 'execution_plan', blocks: [...planBlocks, { id: 'e', type: 'entity_reference', entityType: 'rfi', entityId: 'rfi-active' }] },
      { projectId: ACTIVE }
    );
    expect(ok.metadata?.notApplied).toBeUndefined();
  });

  it('records as sources only what the turn showed plus what the document links', async () => {
    await run(
      'create_artifact',
      { title: 'Áætlun', artifactType: 'execution_plan', blocks: [...planBlocks, { id: 'e', type: 'entity_reference', entityType: 'rfi', entityId: 'rfi-active' }] },
      { projectId: ACTIVE, artifactContext: { projectId: ACTIVE, manifest: [{ sourceType: 'task', sourceId: 'shown-task', label: 'Shown' }] } }
    );
    const manifest = revisions[0].sourceManifest.map((m: any) => `${m.sourceType}:${m.sourceId}`);
    expect(manifest.sort()).toEqual(['rfi:rfi-active', 'task:shown-task']);
  });
});

describe('edit/publish gate lifecycle on the ARTIFACT\'s project', () => {
  it('a frozen project\'s document named by title from global chat (no project in scope) is refused', async () => {
    seedArtifact(FROZEN, 'Framkvæmdaáætlun Menningarhúss');
    for (const tool of ['edit_artifact', 'publish_artifact']) {
      const res = await run(tool, { targetName: 'Framkvæmdaáætlun Menningarhúss', ops: [{ op: 'set_title', title: 'X' }] }, {});
      expect(res.metadata?.notApplied).toBe(true);
    }
    expect(revisions).toHaveLength(1);
  });

  it('an open document of ANOTHER project is refused, not swapped for the project\'s only document', async () => {
    const foreign = seedArtifact(OTHER, 'Brúaráætlun');
    seedArtifact(ACTIVE, 'Ölgerðaráætlun');
    const res = await run('edit_artifact', { ops: [{ op: 'set_title', title: 'X' }] }, { projectId: ACTIVE, surfaceArtifactId: foreign });
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.content).toMatch(/different project/);
    expect(revisions).toHaveLength(2);
  });

  it('an Atlas edit carries its base revision, so it can never replace a newer one', async () => {
    const id = seedArtifact(ACTIVE, 'Áætlun', planBlocks);
    const res = await run('edit_artifact', { id, ops: [{ op: 'set_title', title: 'Áætlun 2' }] }, { projectId: ACTIVE });
    expect(res.metadata?.notApplied).toBeUndefined();
    const update = invoke.mock.calls.find(([c]) => c === 'artifact_update');
    expect(update?.[1].data.baseRevisionId).toBe(`rev_${id}_1`);
  });
});

describe('create_artifact_tasks', () => {
  const actionBlocks = [
    { id: 'h', type: 'heading', level: 1, text: 'Undirbúningur' },
    { id: 'c', type: 'checklist', items: [{ id: 'i1', text: 'Rafmagnsrof', checked: false }, { id: 'i2', text: 'Einangra lagnir', checked: false }] },
  ];

  it('creates the tasks in the ARTIFACT\'s project and converges to zero on a re-run', async () => {
    const id = seedArtifact(ACTIVE, 'Áætlun', actionBlocks);
    // The document on screen, nothing else in scope (3.69.0 created these with
    // `projectId: undefined` and left create_task to guess).
    const first = await run('create_artifact_tasks', {}, { surfaceArtifactId: id });
    expect(first.metadata?.notApplied).toBeUndefined();
    expect(tasks.map((t) => t.projectId)).toEqual([ACTIVE, ACTIVE]);
    expect(links).toHaveLength(2);
    const second = await run('create_artifact_tasks', { id }, { projectId: ACTIVE });
    expect(second.content).toMatch(/0 to create/);
    expect(tasks).toHaveLength(2);
  });

  it('an `items` subset creates only those — and an item not in the document is refused', async () => {
    const id = seedArtifact(ACTIVE, 'Áætlun', actionBlocks);
    const bad = await run('create_artifact_tasks', { id, items: ['Hanna nýja brú'] }, { projectId: ACTIVE });
    expect(bad.metadata?.notApplied).toBe(true);
    expect(tasks).toHaveLength(0);
    const some = await run('create_artifact_tasks', { id, items: ['Rafmagnsrof'] }, { projectId: ACTIVE });
    expect(some.metadata?.notApplied).toBeUndefined();
    expect(tasks.map((t) => t.title)).toEqual(['Rafmagnsrof']);
  });

  it('`items` given as objects are read by their text, never "[object Object]" (live, DeepSeek Direct)', async () => {
    const id = seedArtifact(ACTIVE, 'Áætlun', actionBlocks);
    const res = await run('create_artifact_tasks', { id, items: [{ text: 'Rafmagnsrof' }] }, { projectId: ACTIVE });
    expect(res.content).not.toContain('[object Object]');
    expect(res.metadata?.notApplied, res.content).toBeUndefined();
    expect(tasks.map((t) => t.title)).toEqual(['Rafmagnsrof']);
    const unknown = await run('create_artifact_tasks', { id, items: [{ title: 'Hanna nýja brú' }] }, { projectId: ACTIVE });
    expect(unknown.content).toContain('"Hanna nýja brú"');
    expect(unknown.content).not.toContain('[object Object]');
  });
});

describe('two more block shapes (live, build t)', () => {
  it('"task_list" is a checklist; a link with a misnamed type takes the type of the row it was shown', async () => {
    const res = await run(
      'create_artifact',
      {
        title: 'Framkvæmdaáætlun',
        artifactType: 'execution_plan',
        blocks: [
          { heading: 'Undirbúningur' },
          { type: 'task_list', items: ['Staðfesta burðarþol', 'Panta krana'] },
          { type: 'entity_reference', entityType: 'RFIs', entityId: 'rfi-active' },
        ],
      },
      {
        projectId: ACTIVE,
        artifactContext: { projectId: ACTIVE, manifest: [{ sourceType: 'rfi', sourceId: 'rfi-active', label: 'RFI-031' }] },
      }
    );
    expect(res.metadata?.notApplied, res.content).toBeUndefined();
    const blocks = revisions[revisions.length - 1].blocks as any[];
    expect(blocks[1].type).toBe('checklist');
    expect(blocks[2]).toMatchObject({ type: 'entity_reference', entityType: 'rfi', entityId: 'rfi-active' });
  });
});

// ── The block SHAPES a real model writes (found live with Gemini, 3.69.1) ────
describe('create_artifact reads the shape Gemini 3.1 Flash-Lite actually writes', () => {
  // Verbatim structure of the live action (ids swapped for this fixture's rows):
  // no type, no level, text under "heading"/"text", and the grounding bundle's
  // "[id:…]" markers copied into prose. 3.69.0 refused every such document.
  const geminiBlocks = [
    { heading: '1. Undirbúningur' },
    { text: 'Lykilatriði er að fá staðfestingu á burðarþoli gólfs vegna nýrrar línu [id:rfi-active].' },
    { text: 'Verkefni: Mæla gólfhalla undir nýrri línu [id:00000000-0000-4000-8000-000000000000].' },
    { heading: '1.1 Rafmagn' },
    { type: 'h2', content: 'Einangrun lagna' },
    { type: 'heading', level: '7', text: 'Framkvæmdir' },
    { bullets: ['Rafmagnsrof', 'Einangrun lagna'] },
  ];
  const grounded = {
    projectId: ACTIVE,
    artifactContext: { projectId: ACTIVE, manifest: [{ sourceType: 'rfi', sourceId: 'rfi-active', label: 'RFI-031 — Lyftugryfja' }] },
  };

  it('is created, not refused', async () => {
    const res = await run('create_artifact', { title: 'Framkvæmdaáætlun', artifactType: 'execution_plan', blocks: geminiBlocks }, grounded);
    expect(res.metadata?.notApplied, res.content).toBeUndefined();
    expect(artifacts).toHaveLength(1);
  });

  it('headings carry a type and a valid level (numbering and "h2" are read, "7" is clamped)', async () => {
    await run('create_artifact', { title: 'Framkvæmdaáætlun', artifactType: 'execution_plan', blocks: geminiBlocks }, grounded);
    const blocks = revisions[0].blocks as any[];
    const headings = blocks.filter((b) => b.type === 'heading').map((b) => [b.text, b.level]);
    expect(headings).toEqual([
      ['1. Undirbúningur', 1],
      ['1.1 Rafmagn', 2],
      ['Einangrun lagna', 2],
      ['Framkvæmdir', 3],
    ]);
    expect(blocks.find((b) => b.type === 'bullet_list')?.items.map((i: any) => i.text)).toEqual(['Rafmagnsrof', 'Einangrun lagna']);
  });

  it('an inline id never reaches the document: a shown row becomes a LINK, any other id is dropped', async () => {
    await run('create_artifact', { title: 'Framkvæmdaáætlun', artifactType: 'execution_plan', blocks: geminiBlocks }, grounded);
    const blocks = revisions[0].blocks as any[];
    const text = JSON.stringify(blocks.filter((b) => b.type !== 'entity_reference'));
    expect(text).not.toMatch(/\[id:/);
    expect(text).not.toMatch(/00000000-0000/);
    const links = blocks.filter((b) => b.type === 'entity_reference');
    expect(links.map((l) => [l.entityType, l.entityId])).toEqual([['rfi', 'rfi-active']]);
    // The link sits directly after the paragraph that cited it.
    const at = blocks.findIndex((b) => b.type === 'entity_reference');
    expect(blocks[at - 1].text).toBe('Lykilatriði er að fá staðfestingu á burðarþoli gólfs vegna nýrrar línu.');
  });

  it('a whole document as ONE markdown block is read as its sections (live, Gemini 3.5 Flash)', async () => {
    const markdown = [
      '# Framkvæmdaáætlun — Breytingar á framleiðslugólfi',
      '',
      'Þessi áætlun nær yfir verkefnið **PRÓFUN Framleiðslugólf** (id: bc9790b5-b2d9-4087-8560-04997aeeccf7).',
      '',
      '---',
      '',
      '## 1. Undirbúningsfasi',
      '',
      '### Helstu verkþættir og staða:',
      '* **Mæling á gólfhalla:** Nauðsynlegt er að mæla gólfhalla.',
      '  * **Verkefni:** [id:ed87aec0-9d47-4b63-a2f3-efab524fa8b2] — *Mæla gólfhalla* (Staða: todo)',
      '',
      '## 2. Niðurrifsfasi',
      '',
      'Niðurrif og hreinsun eldri búnaðar.',
    ].join('\n');
    const res = await run(
      'create_artifact',
      { title: 'Framkvæmdaáætlun', artifactType: 'execution_plan', blocks: [{ type: 'markdown', value: markdown }] },
      grounded
    );
    expect(res.metadata?.notApplied, res.content).toBeUndefined();
    const blocks = revisions[revisions.length - 1].blocks as any[];
    expect(blocks.filter((b) => b.type === 'heading').map((b) => [b.level, b.text])).toEqual([
      [1, 'Framkvæmdaáætlun — Breytingar á framleiðslugólfi'],
      [2, '1. Undirbúningsfasi'],
      [3, 'Helstu verkþættir og staða:'],
      [2, '2. Niðurrifsfasi'],
    ]);
    expect(blocks.some((b) => b.type === 'divider')).toBe(true);
    const list = blocks.find((b) => b.type === 'bullet_list');
    expect(list.items.map((i: any) => i.text)).toEqual([
      'Mæling á gólfhalla: Nauðsynlegt er að mæla gólfhalla.',
      'Verkefni: — Mæla gólfhalla (Staða: todo)',
    ]);
    const all = JSON.stringify(blocks);
    expect(all).not.toContain('**');
    expect(all).not.toContain('bc9790b5');
    expect(all).not.toContain('ed87aec0');
  });

  it('several display-format blocks packed on ONE line are split, and their markers never stored (live, Flash-Lite)', async () => {
    const id = seedArtifact(ACTIVE, 'Áætlun', [
      { id: 'h1', type: 'heading', level: 1, text: '2. Niðurrif' },
      { id: 'p1', type: 'paragraph', text: 'Niðurrif.' },
    ]);
    const res = await run(
      'edit_artifact',
      {
        id,
        ops: [
          {
            op: 'insert_blocks',
            afterId: 'p1',
            content:
              '[blk_new_001] ## 2.1 Aðgerðir fyrir niðurrif [blk_new_002] Stefnt er að niðurrifi á föstudag. [blk_new_003] bullets: (item i1) Færa AC lagnir | (item i2) Skoðun á burðarvegg',
          },
        ],
      },
      { projectId: ACTIVE }
    );
    expect(res.metadata?.notApplied, res.content).toBeUndefined();
    const blocks = revisions[revisions.length - 1].blocks as any[];
    expect(blocks.slice(2).map((b) => b.type)).toEqual(['heading', 'paragraph', 'bullet_list']);
    expect(blocks[2]).toMatchObject({ level: 2, text: '2.1 Aðgerðir fyrir niðurrif' });
    expect(blocks[4].items.map((i: any) => i.text)).toEqual(['Færa AC lagnir', 'Skoðun á burðarvegg']);
    expect(JSON.stringify(blocks)).not.toContain('blk_new_');
  });

  it('a heading whose text is under "value" is not empty (live, 3.5 Flash); the same row linked twice in a run is one link', async () => {
    const res = await run(
      'create_artifact',
      {
        title: 'Framkvæmdaáætlun',
        artifactType: 'execution_plan',
        blocks: [
          { type: 'heading', level: 1, value: 'Undirbúningur' },
          { text: 'Staðfesta burðarþol [id:rfi-active].' },
          { type: 'entity_reference', entityType: 'rfi', entityId: 'rfi-active' },
        ],
      },
      grounded
    );
    expect(res.metadata?.notApplied, res.content).toBeUndefined();
    const blocks = revisions[revisions.length - 1].blocks as any[];
    expect(blocks[0]).toMatchObject({ type: 'heading', text: 'Undirbúningur' });
    expect(blocks.filter((b) => b.type === 'entity_reference')).toHaveLength(1);
  });

  it('an id in ROUND brackets never reaches the document (live, Gemini 3.5 Flash printed the project id in the DOCX)', async () => {
    const res = await run(
      'create_artifact',
      {
        title: 'Framkvæmdaáætlun',
        artifactType: 'execution_plan',
        blocks: [
          { heading: 'Inngangur' },
          { text: 'Áætlun fyrir verkefnið Framleiðslugólf (id: 64a26add-b577-4c27-a201-3548b0395045). Sjá RFI-031.' },
          { text: 'Frágangur (sjá kafla 3) og úttekt (ID: óstaðfest).' },
        ],
      },
      grounded
    );
    expect(res.metadata?.notApplied, res.content).toBeUndefined();
    const blocks = revisions[revisions.length - 1].blocks as any[];
    const prose = blocks.filter((b) => b.type === 'paragraph').map((b) => b.text);
    expect(prose[0]).toBe('Áætlun fyrir verkefnið Framleiðslugólf. Sjá RFI-031.');
    // Real bracketed text is content, not a marker.
    expect(prose[1]).toBe('Frágangur (sjá kafla 3) og úttekt (ID: óstaðfest).');
    expect(JSON.stringify(blocks)).not.toContain('64a26add');
  });

  it('a LINK written without a type (live, build l) is a link to the row the model was shown', async () => {
    const res = await run(
      'create_artifact',
      {
        title: 'Framkvæmdaáætlun',
        artifactType: 'execution_plan',
        blocks: [{ heading: 'Undirbúningur' }, { text: 'Staðfesta burðarþol.' }, { id: 'rfi-active' }],
      },
      grounded
    );
    expect(res.metadata?.notApplied, res.content).toBeUndefined();
    const links = (revisions[revisions.length - 1].blocks as any[]).filter((b) => b.type === 'entity_reference');
    expect(links.map((l) => [l.entityType, l.entityId])).toEqual([['rfi', 'rfi-active']]);
  });

  it('a link sent back as type "link" is a link (live, 3.5 Flash) — same rule as an untyped one', async () => {
    const res = await run(
      'create_artifact',
      {
        title: 'Framkvæmdaáætlun',
        artifactType: 'execution_plan',
        blocks: [
          { heading: 'Undirbúningur' },
          { text: 'Staðfesta burðarþol.' },
          { id: 'lnk_x_0', type: 'link', entityType: 'rfi', entityId: 'rfi-active', label: 'RFI-031' },
        ],
      },
      grounded
    );
    expect(res.metadata?.notApplied, res.content).toBeUndefined();
    const links = (revisions[revisions.length - 1].blocks as any[]).filter((b) => b.type === 'entity_reference');
    expect(links.map((l) => [l.entityType, l.entityId])).toEqual([['rfi', 'rfi-active']]);
  });

  it('an entity_reference with the row in `id` and no entityId is a link to that row (live, DeepSeek Direct)', async () => {
    const res = await run(
      'create_artifact',
      {
        title: 'Framkvæmdaáætlun',
        artifactType: 'execution_plan',
        blocks: [{ heading: 'Undirbúningur' }, { id: 'rfi-active', type: 'entity_reference', entityType: 'rfi' }],
      },
      grounded
    );
    expect(res.metadata?.notApplied, res.content).toBeUndefined();
    const links = (revisions[revisions.length - 1].blocks as any[]).filter((b) => b.type === 'entity_reference');
    expect(links.map((l) => [l.entityType, l.entityId])).toEqual([['rfi', 'rfi-active']]);
    expect(links[0].id).not.toBe('rfi-active');
  });

  it('an untyped block pointing at a row the model was NOT shown stays refused', async () => {
    for (const block of [{ id: 'rfi-other' }, { id: 'no-such-row' }]) {
      const before = revisions.length;
      const res = await run(
        'create_artifact',
        { title: 'Framkvæmdaáætlun', artifactType: 'execution_plan', blocks: [{ heading: 'Undirbúningur' }, block] },
        grounded
      );
      expect(res.metadata?.notApplied, JSON.stringify(block)).toBe(true);
      expect(revisions.length).toBe(before);
    }
  });

  it('a row of ANOTHER project in the prose is dropped, not linked (the manifest is this project’s)', async () => {
    const foreign = [{ heading: 'Undirbúningur' }, { text: 'Sjá brúarstöpul [id:rfi-other].' }];
    const res = await run('create_artifact', { title: 'Áætlun', artifactType: 'execution_plan', blocks: foreign }, grounded);
    expect(res.metadata?.notApplied, res.content).toBeUndefined();
    const blocks = revisions[0].blocks as any[];
    expect(blocks.some((b) => b.type === 'entity_reference')).toBe(false);
    expect(blocks[1].text).toBe('Sjá brúarstöpul.');
  });

  it('what cannot be named is still refused, with the reason', async () => {
    const res = await run('create_artifact', { title: 'Áætlun', artifactType: 'execution_plan', blocks: [{ widget: 42 }] }, grounded);
    expect(res.metadata?.notApplied).toBe(true);
    expect(artifacts).toHaveLength(0);
  });

  it('an edit reads the same shapes, and a replacement block keeps the id it replaces', async () => {
    const id = seedArtifact(ACTIVE, 'Áætlun', [
      { id: 'h1', type: 'heading', level: 1, text: 'Undirbúningur' },
      { id: 'p1', type: 'paragraph', text: 'Gamalt.' },
      ...Array.from({ length: 8 }, (_, i) => ({ id: 'q' + i, type: 'paragraph', text: 'Málsgrein ' + i + '.' })),
    ]);
    const res = await run(
      'edit_artifact',
      {
        id,
        ops: [
          { op: 'replace_block', blockId: 'p1', block: { text: 'Rafmagnsrof fyrst [id:rfi-active].' } },
          { op: 'insert_blocks', afterId: 'p1', blocks: [{ heading: 'Niðurrif' }, { text: 'Rífa vegg.' }] },
        ],
      },
      grounded
    );
    expect(res.metadata?.notApplied, res.content).toBeUndefined();
    const blocks = revisions[revisions.length - 1].blocks as any[];
    expect(blocks.find((b) => b.id === 'p1')?.text).toBe('Rafmagnsrof fyrst.');
    expect(blocks.some((b) => b.type === 'heading' && b.text === 'Niðurrif' && b.level === 1)).toBe(true);
  });
});

describe('a SECTION — a heading carrying its body — keeps every word of the body', () => {
  // Second live Gemini sample, structure verbatim: each phase a heading with its
  // items as one dash-separated "content" string. The first reader kept the
  // three headings and dropped "content": created, verified, and empty.
  const sectionBlocks = [
    {
      heading: '1. Undirbúningur',
      content:
        '- Mælingar: Mæla gólfhalla undir nýrri línu.\n- Hönnun: Bíðum eftir svari við RFI-031 [id:rfi-active].\n- Öryggi: Meta asbest.',
    },
    { heading: '2. Niðurrif', content: 'Rífa vegg eftir öryggisúttekt.\n\n1. Panta krana\n2. Fjarlægja lagnir' },
    { type: 'bullet_list', content: '- Rafmagnsrof\n- Einangrun lagna' },
  ];
  const grounded = {
    projectId: ACTIVE,
    artifactContext: { projectId: ACTIVE, manifest: [{ sourceType: 'rfi', sourceId: 'rfi-active', label: 'RFI-031 — Lyftugryfja' }] },
  };

  it('headings AND bodies are stored, as lists and paragraphs', async () => {
    const res = await run('create_artifact', { title: 'Framkvæmdaáætlun', artifactType: 'execution_plan', blocks: sectionBlocks }, grounded);
    expect(res.metadata?.notApplied, res.content).toBeUndefined();
    const blocks = revisions[0].blocks as any[];
    const shape = blocks.map((b) => (b.type === 'heading' ? `H${b.level}:${b.text}` : b.type === 'paragraph' ? `P:${b.text}` : b.type === 'entity_reference' ? `L:${b.entityId}` : `${b.type}:${b.items.map((i: any) => i.text).join('|')}`));
    expect(shape).toEqual([
      'H1:1. Undirbúningur',
      'bullet_list:Mælingar: Mæla gólfhalla undir nýrri línu.|Hönnun: Bíðum eftir svari við RFI-031.|Öryggi: Meta asbest.',
      'L:rfi-active',
      'H1:2. Niðurrif',
      'P:Rífa vegg eftir öryggisúttekt.',
      'numbered_list:Panta krana|Fjarlægja lagnir',
      'bullet_list:Rafmagnsrof|Einangrun lagna',
    ]);
  });

  it('a titled table keeps its table (the title becomes its heading)', async () => {
    const res = await run('create_artifact', { title: 'Magnskrá', artifactType: 'execution_plan', blocks: [
      { title: 'Magntölur', columns: ['Liður', 'Magn'], rows: [['1.1', '12'], ['1.2', '24']] },
    ] }, grounded);
    expect(res.metadata?.notApplied, res.content).toBeUndefined();
    const blocks = revisions[0].blocks as any[];
    expect(blocks.map((b) => b.type)).toEqual(['heading', 'table']);
    expect(blocks[1].rows.map((r: any) => r.cells)).toEqual([['1.1', '12'], ['1.2', '24']]);
  });

  it('nothing the model wrote is lost: every body word reaches the stored document', async () => {
    await run('create_artifact', { title: 'Framkvæmdaáætlun', artifactType: 'execution_plan', blocks: sectionBlocks }, grounded);
    const stored = JSON.stringify(revisions[0].blocks);
    for (const word of ['Mælingar', 'Hönnun', 'Öryggi', 'Rífa vegg', 'Panta krana', 'Fjarlægja lagnir', 'Rafmagnsrof', 'Einangrun lagna']) {
      expect(stored).toContain(word);
    }
  });
});

describe('edit operations as a real model names them (found live)', () => {
  it('"replace" with a blockId is replace_block; "operation" is read as the op name', async () => {
    const id = seedArtifact(ACTIVE, 'Áætlun', [
      { id: 'h1', type: 'heading', level: 1, text: 'Undirbúningur' },
      { id: 'p1', type: 'paragraph', text: 'Gamalt.' },
      ...Array.from({ length: 8 }, (_, i) => ({ id: 'q' + i, type: 'paragraph', text: 'Málsgrein ' + i + '.' })),
    ]);
    const res = await run(
      'edit_artifact',
      { id, ops: [{ op: 'replace', blockId: 'p1', block: { type: 'paragraph', text: 'Nýtt.' } }, { operation: 'delete', blockId: 'q0' }] },
      { projectId: ACTIVE }
    );
    expect(res.metadata?.notApplied, res.content).toBeUndefined();
    const blocks = revisions[revisions.length - 1].blocks as any[];
    expect(blocks.find((b) => b.id === 'p1')?.text).toBe('Nýtt.');
    expect(blocks.some((b) => b.id === 'q0')).toBe(false);
  });

  it('an alias never reaches a block that does not exist — the whole patch is refused', async () => {
    const id = seedArtifact(ACTIVE, 'Áætlun');
    const res = await run('edit_artifact', { id, ops: [{ op: 'replace', blockId: 'no-such-block', block: { text: 'x' } }] }, { projectId: ACTIVE });
    expect(res.metadata?.notApplied).toBe(true);
  });

  it('"replace_list" / "update_paragraph" with a blockId are replace_block (live: "Unknown operation replace_list")', async () => {
    const id = seedArtifact(ACTIVE, 'Áætlun', [
      { id: 'h1', type: 'heading', level: 1, text: 'Undirbúningur' },
      { id: 'p1', type: 'paragraph', text: 'Gamalt.' },
      { id: 'l1', type: 'bullet_list', items: [{ id: 'i1', text: 'Mæla gólfhalla' }] },
      ...Array.from({ length: 8 }, (_, i) => ({ id: 'q' + i, type: 'paragraph', text: 'Málsgrein ' + i + '.' })),
    ]);
    const res = await run(
      'edit_artifact',
      {
        id,
        ops: [
          { op: 'replace_list', blockId: 'l1', content: 'bullets: (item i1) Mæla gólfhalla (óstaðfest) | Krones-lína: 12 kN/m²' },
          { op: 'update_paragraph', blockId: 'p1', content: 'Nýtt.' },
        ],
      },
      { projectId: ACTIVE }
    );
    expect(res.metadata?.notApplied, res.content).toBeUndefined();
    const blocks = revisions[revisions.length - 1].blocks as any[];
    expect(blocks.find((b) => b.id === 'p1')).toMatchObject({ type: 'paragraph', text: 'Nýtt.' });
    const list = blocks.find((b) => b.id === 'l1');
    expect(list.type).toBe('bullet_list');
    expect(list.items[0]).toMatchObject({ id: 'i1', text: 'Mæla gólfhalla (óstaðfest)' });
    expect(list.items[1].text).toBe('Krones-lína: 12 kN/m²');
  });

  it('a replacement carrying its OWN id takes the id of the block it replaces (live: the site-notes edit was refused)', async () => {
    const id = seedArtifact(ACTIVE, 'Áætlun', [
      { id: 'h1', type: 'heading', level: 1, text: 'Niðurrif' },
      { id: 'p1', type: 'paragraph', text: 'Gamalt.' },
      ...Array.from({ length: 8 }, (_, i) => ({ id: 'q' + i, type: 'paragraph', text: 'Málsgrein ' + i + '.' })),
    ]);
    const res = await run(
      'edit_artifact',
      { id, ops: [{ op: 'replace_block', blockId: 'p1', block: { id: 'blk_new_1', type: 'paragraph', text: 'Niðurrif hefst að því gefnu að lagnir séu færðar.' } }] },
      { projectId: ACTIVE }
    );
    expect(res.metadata?.notApplied, res.content).toBeUndefined();
    const blocks = revisions[revisions.length - 1].blocks as any[];
    expect(blocks.find((b) => b.id === 'p1')?.text).toBe('Niðurrif hefst að því gefnu að lagnir séu færðar.');
    expect(blocks.some((b) => b.id === 'blk_new_1')).toBe(false);
  });

  it('the target under another name ("id", "targetId", "sectionId") is read (live, 3.5 Flash: "Unknown operation replace")', async () => {
    const id = seedArtifact(ACTIVE, 'Áætlun', [
      { id: 'h1', type: 'heading', level: 1, text: 'Undirbúningur' },
      { id: 'p1', type: 'paragraph', text: 'Gamalt.' },
      { id: 'h2', type: 'heading', level: 1, text: 'Niðurrif' },
      { id: 'p2', type: 'paragraph', text: 'Gamalt niðurrif.' },
      ...Array.from({ length: 8 }, (_, i) => ({ id: 'q' + i, type: 'paragraph', text: 'Málsgrein ' + i + '.' })),
    ]);
    const res = await run(
      'edit_artifact',
      {
        id,
        ops: [
          { op: 'replace', id: 'p1', block: { type: 'paragraph', text: 'Nýtt.' } },
          { op: 'replace', targetId: 'p2', content: 'Niðurrif hefst á föstudag, ef lagnir hafa verið færðar.' },
        ],
      },
      { projectId: ACTIVE }
    );
    expect(res.metadata?.notApplied, res.content).toBeUndefined();
    const blocks = revisions[revisions.length - 1].blocks as any[];
    expect(blocks.find((b) => b.id === 'p1')?.text).toBe('Nýtt.');
    expect(blocks.find((b) => b.id === 'p2')?.text).toBe('Niðurrif hefst á föstudag, ef lagnir hafa verið færðar.');
    // A name that is not a real block is still refused whole.
    const refused = await run('edit_artifact', { id, ops: [{ op: 'replace', target: 'no-such', content: 'x' }] }, { projectId: ACTIVE });
    expect(refused.metadata?.notApplied).toBe(true);
  });

  it('names are assigned PER operation: a move\'s "target" is never the block that moves', async () => {
    const seed = () =>
      seedArtifact(ACTIVE, 'Áætlun', [
        { id: 'h1', type: 'heading', level: 1, text: 'Undirbúningur' },
        { id: 'p1', type: 'paragraph', text: 'Forvinna.' },
        { id: 'h2', type: 'heading', level: 1, text: 'Niðurrif' },
        { id: 'p2', type: 'paragraph', text: 'Rafmagnsrof.' },
        ...Array.from({ length: 8 }, (_, i) => ({ id: 'q' + i, type: 'paragraph', text: 'Málsgrein ' + i + '.' })),
      ]);
    // A move with an ambiguous destination is refused, never guessed — and
    // above all the "target" is not mistaken for the block to move.
    let id = seed();
    const ambiguous = await run('edit_artifact', { id, ops: [{ op: 'move_block', id: 'p2', target: 'h1' }] }, { projectId: ACTIVE });
    expect(ambiguous.metadata?.notApplied).toBe(true);
    expect(ambiguous.content).toMatch(/destination/);
    // "after" and "sectionId" are unambiguous destinations.
    id = seed();
    const after = await run('edit_artifact', { id, ops: [{ op: 'move_block', id: 'p2', after: 'h1' }] }, { projectId: ACTIVE });
    expect(after.metadata?.notApplied, after.content).toBeUndefined();
    expect((revisions[revisions.length - 1].blocks as any[]).slice(0, 3).map((b) => b.id)).toEqual(['h1', 'p2', 'p1']);
    id = seed();
    const section = await run('edit_artifact', { id, ops: [{ op: 'move_block', blockId: 'p1', sectionId: 'h2' }] }, { projectId: ACTIVE });
    expect(section.metadata?.notApplied, section.content).toBeUndefined();
    expect((revisions[revisions.length - 1].blocks as any[]).map((b) => b.id).indexOf('p1')).toBeGreaterThan(2);
  });

  it('"replace" whose target is the replacement block\'s own id is replace_block; an insert never anchors on its own block', async () => {
    const seed = () =>
      seedArtifact(ACTIVE, 'Áætlun', [
        { id: 'h1', type: 'heading', level: 1, text: 'Undirbúningur' },
        { id: 'p1', type: 'paragraph', text: 'Gamalt.' },
        ...Array.from({ length: 8 }, (_, i) => ({ id: 'q' + i, type: 'paragraph', text: 'Málsgrein ' + i + '.' })),
      ]);
    let id = seed();
    const res = await run('edit_artifact', { id, ops: [{ op: 'replace', block: { id: 'p1', type: 'paragraph', text: 'Nýtt.' } }] }, { projectId: ACTIVE });
    expect(res.metadata?.notApplied, res.content).toBeUndefined();
    expect((revisions[revisions.length - 1].blocks as any[]).find((b) => b.id === 'p1')?.text).toBe('Nýtt.');
    // insert_after with no anchor: the new block's own id is not an anchor — it appends.
    id = seed();
    const ins = await run('edit_artifact', { id, ops: [{ op: 'insert_after', block: { id: 'brand_new', type: 'paragraph', text: 'Aftast.' } }] }, { projectId: ACTIVE });
    expect(ins.metadata?.notApplied, ins.content).toBeUndefined();
    const texts = (revisions[revisions.length - 1].blocks as any[]).map((b) => b.text);
    expect(texts[texts.length - 1]).toBe('Aftast.');
  });

  it('"edit_block" is replace_block (live, Flash-Lite: "Unknown operation edit_block")', async () => {
    const id = seedArtifact(ACTIVE, 'Áætlun', [
      { id: 'h1', type: 'heading', level: 1, text: 'Undirbúningur' },
      { id: 'p1', type: 'paragraph', text: 'Gamalt.' },
      ...Array.from({ length: 8 }, (_, i) => ({ id: 'q' + i, type: 'paragraph', text: 'Málsgrein ' + i + '.' })),
    ]);
    const res = await run('edit_artifact', { id, ops: [{ op: 'edit_block', blockId: 'p1', content: 'Nýtt.' }] }, { projectId: ACTIVE });
    expect(res.metadata?.notApplied, res.content).toBeUndefined();
    expect((revisions[revisions.length - 1].blocks as any[]).find((b) => b.id === 'p1')?.text).toBe('Nýtt.');
  });

  it('a REAL op sharing the prefix keeps its own contract (update_table is not a whole-block replace)', async () => {
    const id = seedArtifact(ACTIVE, 'Áætlun', [
      { id: 'h1', type: 'heading', level: 1, text: 'Tafla' },
      { id: 't1', type: 'table', columns: ['Atriði', 'Ábyrgð'], rows: [{ id: 'r1', cells: ['Rof', 'Óstaðfest'] }] },
      ...Array.from({ length: 8 }, (_, i) => ({ id: 'q' + i, type: 'paragraph', text: 'Málsgrein ' + i + '.' })),
    ]);
    const res = await run(
      'edit_artifact',
      { id, ops: [{ op: 'update_table', blockId: 't1', rows: [{ id: 'r1', cells: ['Rof', 'Rafverktaki'] }] }] },
      { projectId: ACTIVE }
    );
    expect(res.metadata?.notApplied, res.content).toBeUndefined();
    const table = (revisions[revisions.length - 1].blocks as any[]).find((b) => b.id === 't1');
    expect(table.columns).toEqual(['Atriði', 'Ábyrgð']);
    expect(table.rows[0].cells).toEqual(['Rof', 'Rafverktaki']);
  });
});

describe('"add a section at the end" as the model writes it (found live)', () => {
  const seedPlan = () =>
    seedArtifact(ACTIVE, 'Framkvæmdaáætlun', [
      { id: 'h1', type: 'heading', level: 1, text: '1. Undirbúningur' },
      { id: 'p1', type: 'paragraph', text: 'Forvinna.' },
      { id: 'h2', type: 'heading', level: 1, text: '2. Niðurrif' },
      { id: 'p2', type: 'paragraph', text: 'Niðurrif hefst.' },
    ]);

  it('{"op":"add","block":{…}} with no anchor is appended at the END, as a section', async () => {
    const id = seedPlan();
    const res = await run(
      'edit_artifact',
      {
        id,
        ops: [
          {
            op: 'add',
            block: { id: 'blk_final', content: '# Frágangur og afhending\nEftirfarandi er óstaðfest:\n- Mælingar á gólfhalla.\n- Burðarþol (RFI-012).' },
          },
        ],
      },
      { projectId: ACTIVE }
    );
    expect(res.metadata?.notApplied, res.content).toBeUndefined();
    const blocks = revisions[revisions.length - 1].blocks as any[];
    expect(blocks.slice(0, 4).map((b) => b.id)).toEqual(['h1', 'p1', 'h2', 'p2']);
    expect(blocks[4]).toMatchObject({ type: 'heading', text: 'Frágangur og afhending' });
    expect(blocks.slice(5).map((b) => b.type)).toEqual(['paragraph', 'bullet_list']);
  });

  it('a move written as insert + delete re-uses the id; the insert gets a fresh one and the move lands (live, 3.5 Flash)', async () => {
    const id = seedPlan();
    const res = await run(
      'edit_artifact',
      {
        id,
        ops: [
          { op: 'insert_blocks', afterId: 'h1', blocks: [{ id: 'p2', type: 'paragraph', text: 'Niðurrif hefst.' }] },
          { op: 'delete_block', blockId: 'p2' },
        ],
      },
      { projectId: ACTIVE }
    );
    expect(res.metadata?.notApplied, res.content).toBeUndefined();
    const blocks = revisions[revisions.length - 1].blocks as any[];
    expect(blocks.map((b) => b.text)).toEqual(['1. Undirbúningur', 'Niðurrif hefst.', 'Forvinna.', '2. Niðurrif']);
  });

  it('"insert_after" / "insert_before" with the anchor as blockId are insert_blocks (live, 3.5 Flash)', async () => {
    const id = seedPlan();
    const res = await run(
      'edit_artifact',
      {
        id,
        ops: [
          { op: 'insert_after', blockId: 'p2', block: { type: 'paragraph', text: 'Aftast.' } },
          { op: 'insert_before', blockId: 'h2', block: { type: 'paragraph', text: 'Á undan niðurrifi.' } },
          { op: 'insert_before', blockId: 'h1', block: { type: 'paragraph', text: 'Fremst.' } },
        ],
      },
      { projectId: ACTIVE }
    );
    expect(res.metadata?.notApplied, res.content).toBeUndefined();
    const texts = (revisions[revisions.length - 1].blocks as any[]).map((b) => b.text);
    expect(texts).toEqual(['Fremst.', '1. Undirbúningur', 'Forvinna.', 'Á undan niðurrifi.', '2. Niðurrif', 'Niðurrif hefst.', 'Aftast.']);
  });

  it('"add_block" is insert_blocks too; an explicit afterId: null still means the start', async () => {
    const id = seedPlan();
    const res = await run(
      'edit_artifact',
      { id, ops: [{ action: 'add_block', afterId: null, content: 'Inngangur.' }] },
      { projectId: ACTIVE }
    );
    expect(res.metadata?.notApplied, res.content).toBeUndefined();
    const blocks = revisions[revisions.length - 1].blocks as any[];
    expect(blocks[0]).toMatchObject({ type: 'paragraph', text: 'Inngangur.' });
  });
});

describe('an edit that deletes a whole SECTION is a proposal, however small (found live)', () => {
  // Live: "move rafmagnsrof and einangrun into preparation" emptied chapter 3
  // and the model deleted the chapter — a phase the user had asked for — in a
  // three-block edit that applied silently.
  const seedPhases = () =>
    seedArtifact(ACTIVE, 'Framkvæmdaáætlun', [
      { id: 'h1', type: 'heading', level: 1, text: '1. Undirbúningur' },
      { id: 'p1', type: 'paragraph', text: 'Forvinna.' },
      { id: 'h2', type: 'heading', level: 1, text: '2. Niðurrif' },
      { id: 'p2', type: 'paragraph', text: 'Niðurrif hefst.' },
      { id: 'h3', type: 'heading', level: 1, text: '3. Framkvæmdir' },
      { id: 'p3', type: 'paragraph', text: 'Uppsetning og frágangur nýrra kerfa.' },
      { id: 'l3', type: 'bullet_list', items: [{ id: 'i3', text: 'Rafmagnsrof' }] },
    ]);

  it('is not applied: the preview names the section it would remove', async () => {
    const id = seedPhases();
    const before = revisions.length;
    const res = await run(
      'edit_artifact',
      { id, ops: [{ op: 'delete_block', blockId: 'l3' }, { op: 'delete_block', blockId: 'p3' }, { op: 'delete_block', blockId: 'h3' }] },
      { projectId: ACTIVE }
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.metadata?.artifactEditPreview?.reason).toContain('removes the section "3. Framkvæmdir"');
    expect(res.content).toContain('would remove the section "3. Framkvæmdir"');
    expect(res.content).toMatch(/Nothing was changed\.$/);
    expect(revisions.length).toBe(before);
  });

  it('moving or retitling a chapter keeps its heading id and applies directly', async () => {
    const id = seedPhases();
    const res = await run(
      'edit_artifact',
      {
        id,
        ops: [
          { op: 'move_block', blockId: 'h3', afterId: 'p1' },
          { op: 'replace_block', blockId: 'h2', block: { type: 'heading', level: 1, text: '3. Niðurrif' } },
        ],
      },
      { projectId: ACTIVE }
    );
    expect(res.metadata?.notApplied, res.content).toBeUndefined();
    const blocks = revisions[revisions.length - 1].blocks as any[];
    expect(blocks.map((b) => b.id)).toEqual(['h1', 'p1', 'h3', 'p3', 'l3', 'h2', 'p2']);
  });
});

describe('an edit written in the format the app SHOWED the model (found live)', () => {
  // Structure verbatim from the live Gemini edit: the op name under "type", the
  // new block as "content" text in renderBlocksForModel's format, and "[task:…]"
  // markers inside the items. Every such edit was "malformed" before.
  const TASK_ID = '0f1e2d3c-4b5a-4968-8776-655443322110';
  const seedPlan = () =>
    seedArtifact(ACTIVE, 'Áætlun', [
      { id: 'h1', type: 'heading', level: 1, text: '1. Undirbúningur' },
      { id: 'p1', type: 'paragraph', text: 'Undirbúningur hefst.' },
      { id: 'l1', type: 'bullet_list', items: [{ id: 'itm_3', text: 'Mæla gólfhalla' }, { id: 'itm_4', text: 'Svar við RFI-012' }] },
      ...Array.from({ length: 8 }, (_, i) => ({ id: 'q' + i, type: 'paragraph', text: 'Málsgrein ' + i + '.' })),
    ]);

  it('applies, keeps item ids, and prints no id', async () => {
    const id = seedPlan();
    const res = await run(
      'edit_artifact',
      {
        id,
        ops: [
          { type: 'update_block', blockId: 'p1', content: 'Fyrir upphaf verks skal ljúka eftirfarandi, í forgangsröð:' },
          {
            type: 'update_block',
            blockId: 'l1',
            content: `bullets: (item itm_e) Rafmagnsrof í framleiðslusal (Verkefni: [task:${TASK_ID}], Ábyrgð: Rafverktaki, frestur: 2026-09-30) | (item itm_3) Mæla gólfhalla (Verkefni: [task:${TASK_ID}], Ábyrgð: Óstaðfest)`,
          },
        ],
      },
      { projectId: ACTIVE }
    );
    expect(res.metadata?.notApplied, res.content).toBeUndefined();
    const blocks = revisions[revisions.length - 1].blocks as any[];
    expect(blocks.find((b) => b.id === 'p1')?.text).toBe('Fyrir upphaf verks skal ljúka eftirfarandi, í forgangsröð:');
    const list = blocks.find((b) => b.id === 'l1');
    expect(list.type).toBe('bullet_list');
    expect(list.items).toEqual([
      { id: 'itm_e', text: 'Rafmagnsrof í framleiðslusal (Ábyrgð: Rafverktaki, frestur: 2026-09-30)' },
      { id: 'itm_3', text: 'Mæla gólfhalla (Ábyrgð: Óstaðfest)' },
    ]);
    expect(JSON.stringify(blocks)).not.toContain(TASK_ID);
  });

  it('"[note: TBD]" in real text is content, not a marker', async () => {
    const id = seedPlan();
    await run('edit_artifact', { id, ops: [{ op: 'replace_block', blockId: 'p1', content: 'Dagsetning [note: TBD].' }] }, { projectId: ACTIVE });
    const blocks = revisions[revisions.length - 1].blocks as any[];
    expect(blocks.find((b) => b.id === 'p1')?.text).toBe('Dagsetning [note: TBD].');
  });
});
