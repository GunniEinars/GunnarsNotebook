/**
 * AR-002 — Artifact generation reliability.
 *
 * The Stage-5 live acceptance (`evidence-live-acceptance.mjs` Part 41) asked for
 * an Icelandic execution plan split into three phases; the provider answered with
 * a block structure that normalization could not read and the ONE bounded repair
 * could not convert, so `create_artifact` refused safely. Nothing was persisted —
 * the refusal was honest — but the user lost the turn.
 *
 * Root cause, reconstructed deterministically against the pre-fix readers: a
 * SECTION whose body is an ARRAY of blocks under `content`/`body` was silently
 * DROPPED. The reader kept `content` STRINGS and `blocks`/`children`/`sections`
 * arrays, but not the array form of `content`/`body`, so the heading arrived
 * empty (`validateBlocks`: "empty heading"), normalization handed the repair a
 * candidate whose body was ALREADY GONE, and the repair could not restore what
 * the reader had destroyed. A model that wraps the whole document in one object
 * (`{"sections":[…]}`) never reached the readers at all.
 *
 * The fix is STRUCTURAL and at the normalization boundary:
 *   • a `content`/`body` ARRAY on a heading/section is read as that section's
 *     body (same rule as `blocks`/`children`/`sections`);
 *   • a document wrapped in exactly ONE known container is unwrapped; TWO are
 *     ambiguous and still refuse; a sibling that is content (not recognized
 *     metadata) still refuses rather than being dropped.
 *
 * Validation is untouched, write authority is untouched, and every genuinely
 * malformed/ambiguous payload still refuses with nothing persisted. Driven
 * through the REAL `toolExecutor` against an in-memory artifact store.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const PROJECT = '0f9e8d7c-6b5a-4948-8736-251403f2e1d0';

// ── cloud seam (controllable) ───────────────────────────────────────────────
const cloud = {
  configured: true,
  localOnly: false,
  calls: 0,
  replies: [] as string[],
};

vi.mock('../lib/cloudProviderFactory', () => ({
  isAnyCloudConfigured: () => cloud.configured,
  setCachedCloudProvider: () => {},
  initCloudServicesFromDB: async () => {},
  getCloudServiceWithFallback: () => ({
    isConfigured: () => cloud.configured,
    getProviderName: () => 'openrouter',
    getModel: () => 'fake-flash-lite',
    chat: async () => {
      cloud.calls += 1;
      const reply = cloud.replies.shift();
      if (!reply) throw new Error('test queued no repair reply');
      return { response: reply, model: 'fake-flash-lite' };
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
let writes: string[] = [];
const rfis = [{ id: 'rfi-active', rfiNo: 'RFI-031', subject: 'Styrking við lyftugryfju', projectId: PROJECT, status: 'submitted' }];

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
          currentRevisionId: `rev_${id}`,
          lastPublicationLabel: '',
        },
        revision: {
          id: `rev_${id}`,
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
    case 'artifact_get':
      return artifacts.find((a) => a.summary.id === args.id) ?? null;
    case 'rfi_get':
      return rfis.find((r) => r.id === args.id) ?? null;
    case 'task_list':
    case 'task:list':
    case 'risk_list':
    case 'rfi_list':
      return command === 'rfi_list' ? rfis : [];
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
import { normalizeArtifactDraft } from '../lib/artifacts/normalize';
import { artifactStructureEvents, clearArtifactStructureEvents } from '../lib/artifacts/compatTelemetry';

import { testAuthority } from './helpers/testAuthority';
import { mintTestTurnAuthorization } from './helpers/testCloudAuthorization';

// P1-02: the repair is a provider dispatch and requires the turn's live grant.
let cloudAuthorization: any = null;

const ctx = () =>
  ({
    rawUserMessage: 'Búðu til ítarlega framkvæmdaáætlun og skiptu henni í undirbúning, niðurrif og framkvæmdir.',
    projectId: PROJECT,
    projectScope: { kind: 'trusted', projectId: PROJECT, projectName: 'PRÓFUN Framleiðslugólf' },
    artifactContext: { projectId: PROJECT, manifest: [{ sourceType: 'rfi', sourceId: 'rfi-active', label: 'RFI-031 — Styrking við lyftugryfju' }] },
    mutationAuthority: testAuthority(['create_artifact', 'edit_artifact']),
    cloudAuthorization,
  }) as any;

const createCall = (blocks: unknown, artifactType = 'execution_plan') => ({
  id: 'call-1',
  name: 'create_artifact',
  args: { projectId: PROJECT, title: 'Framkvæmdaáætlun', artifactType, blocks },
});

const storedBlocks = () => artifacts[0]?.revision?.blocks ?? [];
const allText = () => JSON.stringify(storedBlocks());

/** The AR-002 representative: three phases, each a section carrying an ARRAY body. */
const AR002_PAYLOAD = [
  {
    heading: '1. Undirbúningur',
    content: [
      { type: 'paragraph', text: 'Mæla gólfhalla undir nýrri Krones línu.' },
      { type: 'bullet_list', items: ['Staðfesta burðarþol gólfs.', 'Fá svar við RFI-031.'] },
    ],
  },
  {
    type: 'section',
    title: '2. Niðurrif',
    content: [
      { type: 'paragraph', text: 'Rífa burðarvegg við framleiðslugólf.' },
      { type: 'bullet_list', items: ['Færa rafmagnsstiga af vegg.', 'Loka loftræstirörum í vegg.'] },
    ],
  },
  {
    heading: '3. Framkvæmdir',
    content: [{ type: 'numbered_list', items: ['Undirbúa undirstöður fyrir Krones vél.', 'Leggja nýtt gólf.'] }],
  },
];

/**
 * The shape that REFUSED pre-fix (AR-002): the whole document as one wrapper
 * object. `readModelBlocks` only knew the `blocks` key, so this was "no blocks
 * array was provided", the ONE repair was spent, and the turn was lost.
 */
const AR002_WRAPPED = { sections: AR002_PAYLOAD };

/** The flat shapes that already passed (Parts 43/44) — a regression net. */
const FLAT_43_WEEKLY = [
  { type: 'heading', level: 1, text: 'Vikuskýrsla' },
  { type: 'paragraph', text: 'Staða verkefnis.' },
  { type: 'heading', level: 2, text: 'Framvinda' },
  { type: 'bullet_list', items: ['Niðurrif í gangi.', 'Breyting á opum til skoðunar.'] },
];
const FLAT_44_RISK = [
  { type: 'heading', level: 1, text: 'Áhættuyfirferð' },
  { type: 'entity_reference', entityType: 'rfi', entityId: 'rfi-active' },
  { type: 'heading', level: 2, text: 'Næstu skref' },
  { type: 'checklist', items: [{ text: 'Ljúka formlegri afgreiðslu RFI-031.', checked: false }] },
];

beforeEach(async () => {
  cloudAuthorization = await mintTestTurnAuthorization({ projectId: PROJECT });
  artifacts = [];
  writes = [];
  cloud.calls = 0;
  cloud.replies = [];
  cloud.configured = true;
  cloud.localOnly = false;
  invoke.mockClear();
  clearArtifactStructureEvents();
});

describe('AR-002 — the representative execution-plan payload is created, not refused', () => {
  it('the WRAPPED payload (what refused pre-fix) is created with NO repair call', async () => {
    const res = await toolExecutor.execute(createCall(AR002_WRAPPED) as any, ctx());
    expect(res.metadata?.notApplied, res.content).toBeUndefined();
    expect(res.content).toMatch(/Created/);
    expect(cloud.calls).toBe(0);
    expect(artifacts).toHaveLength(1);
    expect(storedBlocks().map((b: any) => b.type)).toContain('numbered_list');
  });

  it('the UNWRAPPED payload keeps every phase, block and word (no silent body loss)', async () => {
    await toolExecutor.execute(createCall(AR002_PAYLOAD) as any, ctx());
    expect(cloud.calls).toBe(0);
    const blocks = storedBlocks();
    expect(blocks.map((b: any) => b.type)).toEqual([
      'heading',
      'paragraph',
      'bullet_list',
      'heading',
      'paragraph',
      'bullet_list',
      'heading',
      'numbered_list',
    ]);
    for (const word of [
      '1. Undirbúningur',
      'Mæla gólfhalla',
      'Staðfesta burðarþol gólfs.',
      'Fá svar við RFI-031.',
      '2. Niðurrif',
      'Rífa burðarvegg',
      'Færa rafmagnsstiga af vegg.',
      'Loka loftræstirörum í vegg.',
      '3. Framkvæmdir',
      'Undirbúa undirstöður fyrir Krones vél.',
      'Leggja nýtt gólf.',
    ]) {
      expect(allText(), word).toContain(word);
    }
  });

  it('Icelandic survives byte-for-byte — no translation, no corruption, no enum localization', async () => {
    await toolExecutor.execute(createCall(AR002_WRAPPED) as any, ctx());
    expect(allText()).toContain('Mæla gólfhalla undir nýrri Krones línu.');
    expect(allText()).toContain('loftræstirörum');
    expect(allText()).toContain('undirstöður');
    expect(allText()).not.toContain('â');
    expect(allText()).not.toContain('Ã');
  });

  it('normalization is deterministic, content-preserving and idempotent for both forms', () => {
    for (const raw of [AR002_PAYLOAD, AR002_WRAPPED]) {
      const first = normalizeArtifactDraft(raw);
      expect(first.ok, JSON.stringify(raw).slice(0, 60)).toBe(true);
      const second = normalizeArtifactDraft(first.candidates);
      expect(second.ok).toBe(true);
      expect(second.classification).toBe('canonical_success');
      expect(second.candidates).toEqual(first.candidates);
    }
  });
});

describe('AR-002 — an unambiguous document wrapper is read, an ambiguous one is not', () => {
  it('a document under a single container key (plan) is created', async () => {
    const wrapped = { plan: AR002_PAYLOAD };
    const res = await toolExecutor.execute(createCall(wrapped) as any, ctx());
    expect(res.metadata?.notApplied, res.content).toBeUndefined();
    expect(cloud.calls).toBe(0);
    expect(storedBlocks().some((b: any) => b.type === 'numbered_list')).toBe(true);
  });

  it('a nested {document:{blocks:[…]}} wrapper is created', async () => {
    const res = await toolExecutor.execute(createCall({ document: { blocks: FLAT_43_WEEKLY } }) as any, ctx());
    expect(res.metadata?.notApplied, res.content).toBeUndefined();
    expect(storedBlocks()).toHaveLength(FLAT_43_WEEKLY.length);
  });

  it('TWO containers are ambiguous and refuse with nothing persisted', async () => {
    cloud.replies = [JSON.stringify([{ id: 'x', type: 'unicorn', text: 'y' }])];
    const res = await toolExecutor.execute(
      createCall({ sections: AR002_PAYLOAD, document: FLAT_43_WEEKLY }) as any,
      ctx()
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.content).toContain('Nothing was changed.');
    expect(artifacts).toHaveLength(0);
    expect(writes).not.toContain('artifact_create');
  });

  it('a content sibling beside the container is never dropped — it refuses instead', async () => {
    cloud.replies = [JSON.stringify([{ id: 'x', type: 'unicorn', text: 'y' }])];
    const res = await toolExecutor.execute(
      createCall({ summary: 'Sammingur sem má ekki glatast.', sections: AR002_PAYLOAD }) as any,
      ctx()
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(artifacts).toHaveLength(0);
  });

  it('an UNKNOWN wrapper still reaches the ONE repair and lands when the conversion is content-equal', async () => {
    cloud.replies = [JSON.stringify([{ id: 'b1', type: 'callout', tone: 'warning', text: 'ATH: sannreyna burðarþol gólfs.' }])];
    const res = await toolExecutor.execute(
      createCall([{ mystery: { payload: 'ATH: sannreyna burðarþol gólfs.' } }]) as any,
      ctx()
    );
    expect(res.content, res.content).toMatch(/Created/);
    expect(cloud.calls).toBe(1);
  });

  it('the AR-002 refusal wording is preserved for a genuinely unreadable structure', async () => {
    // The exact sentence Stage-5 recorded: the reader cannot name the shape and
    // the repair could not convert it. This is the safe path AR-002 must keep.
    cloud.replies = [JSON.stringify([{ id: 'x', type: 'unicorn', text: 'y' }])];
    const res = await toolExecutor.execute(createCall([{ mystery: { payload: 'x' } }]) as any, ctx());
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.content).toMatch(/couldn't safely apply that document change because its structure did not match the document format/);
    expect(res.content).toContain('Nothing was changed.');
    expect(artifacts).toHaveLength(0);
  });
});

describe('AR-002 — the previously passing shapes are unchanged', () => {
  it('canonical blocks create with classification canonical_success', async () => {
    const canonical = [
      { id: 'h1', type: 'heading', level: 1, text: 'Vikuskýrsla' },
      { id: 'p1', type: 'paragraph', text: 'Staða verkefnis.' },
    ];
    const res = await toolExecutor.execute(createCall(canonical, 'weekly_report') as any, ctx());
    expect(res.metadata?.notApplied, res.content).toBeUndefined();
    expect(cloud.calls).toBe(0);
    expect(artifactStructureEvents()[0].classification).toBe('canonical_success');
  });

  it('the Part 43 weekly-report shape still passes', async () => {
    const res = await toolExecutor.execute(createCall(FLAT_43_WEEKLY, 'weekly_report') as any, ctx());
    expect(res.content).toMatch(/Created/);
    expect(storedBlocks().filter((b: any) => b.type === 'bullet_list')).toHaveLength(1);
  });

  it('the Part 44 risk-review shape (with an entity link) still passes', async () => {
    const res = await toolExecutor.execute(createCall(FLAT_44_RISK, 'risk_review') as any, ctx());
    expect(res.metadata?.notApplied, res.content).toBeUndefined();
    expect(cloud.calls).toBe(0);
    const link = storedBlocks().find((b: any) => b.type === 'entity_reference');
    expect(link).toMatchObject({ entityType: 'rfi', entityId: 'rfi-active' });
  });

  it('a missing id is a safe default the application assigns', async () => {
    const res = await toolExecutor.execute(createCall([{ heading: 'Undirbúningur' }, { text: 'x' }]) as any, ctx());
    expect(res.content).toMatch(/Created/);
    for (const b of storedBlocks()) expect(typeof b.id).toBe('string');
  });
});

describe('AR-002 — truly invalid input still refuses safely', () => {
  it('an unknown block type refuses and persists nothing', async () => {
    cloud.replies = [JSON.stringify([{ id: 'x', type: 'unicorn', text: 'y' }])];
    const res = await toolExecutor.execute(createCall([{ widget: 42 }]) as any, ctx());
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.content).toContain('Nothing was changed.');
    expect(artifacts).toHaveLength(0);
    expect(writes).not.toContain('artifact_create');
  });

  it('a missing required field (empty heading) refuses', async () => {
    cloud.replies = [JSON.stringify([{ id: 'x', type: 'paragraph', text: 'y' }])];
    const res = await toolExecutor.execute(createCall([{ type: 'heading', level: 1, text: '' }]) as any, ctx());
    expect(res.metadata?.notApplied).toBe(true);
    expect(artifacts).toHaveLength(0);
  });

  it('a repair that changes content is refused and nothing lands', async () => {
    cloud.replies = [JSON.stringify([{ id: 'b1', type: 'paragraph', text: 'Nota skal steypu í flokk C35/45.' }])];
    const res = await toolExecutor.execute(
      createCall([{ mystery: { payload: 'Nota skal steypu í flokk C30/37.' } }]) as any,
      ctx()
    );
    expect(res.metadata?.notApplied).toBe(true);
    expect(res.content).toContain('Nothing was changed.');
    expect(artifacts).toHaveLength(0);
    expect(artifactStructureEvents()[0].classification).toBe('repair_content_changed');
  });

  it('a prose string that is not JSON is refused without any repair call', async () => {
    const res = await toolExecutor.execute(createCall('hér er bara texti, engin JSON') as any, ctx());
    expect(res.metadata?.notApplied).toBe(true);
    expect(cloud.calls).toBe(0);
    expect(artifacts).toHaveLength(0);
  });
});

describe('AR-002 — block identity is canonical and unique', () => {
  it('no undefined id, no duplicate id, on blocks, list items and table rows', async () => {
    const payload = [
      { heading: 'Undirbúningur', content: [{ type: 'bullet_list', items: ['A', 'B'] }] },
      { type: 'table', columns: ['Liður', 'Magn'], rows: [['1.1', '12'], ['1.2', '24']] },
    ];
    const res = await toolExecutor.execute(createCall(payload) as any, ctx());
    expect(res.content).toMatch(/Created/);
    const ids: string[] = [];
    for (const b of storedBlocks() as any[]) {
      expect(typeof b.id, JSON.stringify(b)).toBe('string');
      expect(b.id.length).toBeGreaterThan(0);
      ids.push(b.id);
      for (const item of b.items ?? []) {
        expect(typeof item.id).toBe('string');
        ids.push(item.id);
      }
      for (const row of b.rows ?? []) {
        expect(typeof row.id).toBe('string');
        ids.push(row.id);
      }
    }
    expect(new Set(ids).size).toBe(ids.length);
  });
});
