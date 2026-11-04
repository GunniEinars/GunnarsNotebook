/**
 * 3.70.1 — a repair may reorganise an edit, not re-aim it.
 *
 * The content fingerprint answers "does the document still say the same thing?".
 * On a PATCH that is only half the question: an operation's target is an id, an
 * id is structure, and a `delete_block` carries no text at all. Proved against
 * 3.70.0 through this same `attemptStructuralRepair`, all four accepted as
 * "content preserved":
 *
 *   • a `replace_block` moved onto a different paragraph;
 *   • a checklist tick moved onto a different item;
 *   • a `delete_block` ADDED for a block nobody mentioned (the safety paragraph);
 *   • an `entity_reference` attached that the model never asked for.
 *
 * The rule is provenance: every id an operation uses to SELECT existing content
 * must be an id the model's own structure named. An insertion ANCHOR is
 * deliberately exempt — it removes nothing, and the reader supplies a default
 * anchor of its own when the model gives none.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

const cloud = { configured: true, localOnly: false, calls: 0, factoryCalls: 0, replies: [] as string[] };

vi.mock('../lib/cloudProviderFactory', () => ({
  isAnyCloudConfigured: () => cloud.configured,
  setCachedCloudProvider: () => {},
  initCloudServicesFromDB: async () => {},
  getCloudServiceWithFallback: () => ((cloud.factoryCalls += 1), {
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

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: { invoke: async () => null, listen: async () => () => {} },
}));

import { attemptStructuralRepair } from '../lib/artifacts/repair';
import type { ArtifactBlock } from '../lib/artifacts/blocks';
import { mintTestTurnAuthorization } from './helpers/testCloudAuthorization';

const doc: ArtifactBlock[] = [
  { id: 'p_intro', type: 'paragraph', text: 'Inngangur.' } as ArtifactBlock,
  { id: 'p_safety', type: 'paragraph', text: 'Öryggisatriði á vinnusvæði.' } as ArtifactBlock,
];

/** The model's own (unreadable) patch, and the app's reading of that intent. */
const modelPatch = [{ verb: 'swap', which: 'p_intro', newText: 'Nýr texti.' }];
const baselineOps = [
  { op: 'replace_block', blockId: 'p_intro', block: { id: 'p_intro', type: 'paragraph', text: 'Nýr texti.' } },
];

// P1-02: a repair is a provider dispatch and needs the turn's live
// authorization. Mint one through the real consent store per test.
let cloudAuthorization: any = null;

const repairPatch = async (reply: unknown, documentBlocks = doc) => {
  cloud.replies = [JSON.stringify(reply)];
  return attemptStructuralRepair({
    kind: 'patch',
    operation: 'edit_artifact',
    structure: modelPatch,
    baseline: baselineOps,
    issues: ['Unknown operation "swap".'],
    documentBlocks,
    authorization: cloudAuthorization,
  });
};

beforeEach(async () => {
  cloudAuthorization = await mintTestTurnAuthorization();
  cloud.calls = 0;
  cloud.factoryCalls = 0;
  cloud.replies = [];
  cloud.configured = true;
  cloud.localOnly = false;
});

describe('a repaired patch keeps the target the request named', () => {
  it('the honest conversion is accepted', async () => {
    const out = await repairPatch(baselineOps);
    expect(out.ok).toBe(true);
    expect(out.code).toBe('repair_ok');
    expect((out.ops?.[0] as any).blockId).toBe('p_intro');
    expect(cloud.calls).toBe(1);
  });

  it('RETARGET: aiming the replacement at a different paragraph is refused', async () => {
    const out = await repairPatch([
      { op: 'replace_block', blockId: 'p_safety', block: { id: 'p_safety', type: 'paragraph', text: 'Nýr texti.' } },
    ]);
    expect(out.ok).toBe(false);
    expect(out.code).toBe('repair_retargeted');
  });

  it('DELETE: adding a removal of a block nobody mentioned is refused', async () => {
    const out = await repairPatch([
      { op: 'delete_block', blockId: 'p_safety' },
      { op: 'insert_blocks', afterId: 'p_intro', blocks: [{ id: 'nb', type: 'paragraph', text: 'Nýr texti.' }] },
    ]);
    expect(out.ok).toBe(false);
    expect(out.code).toBe('repair_retargeted');
  });

  it('LINK: attaching a record the request never named is refused', async () => {
    const out = await repairPatch([
      ...baselineOps,
      { op: 'link_entity', entityType: 'rfi', entityId: 'rfi-9999' },
    ]);
    expect(out.ok).toBe(false);
    // The extra link has no text of its own, so this is the provenance rule —
    // the fingerprint's reference token catches it too, whichever fires first.
    expect(['repair_retargeted', 'repair_content_changed']).toContain(out.code);
  });

  it('CHECKLIST ITEM: moving the tick to a different item id is refused', async () => {
    const list: ArtifactBlock[] = [
      {
        id: 'c1',
        type: 'checklist',
        items: [
          { id: 'i1', text: 'Rafmagnsrof', checked: false },
          { id: 'i2', text: 'Einangrun lagna', checked: false },
        ],
      } as unknown as ArtifactBlock,
    ];
    cloud.replies = [JSON.stringify([{ op: 'update_checklist_item', blockId: 'c1', itemId: 'i2', checked: true }])];
    const out = await attemptStructuralRepair({
      kind: 'patch',
      operation: 'edit_artifact',
      structure: [{ tick: 'i1', on: 'c1' }],
      baseline: [{ op: 'update_checklist_item', blockId: 'c1', itemId: 'i1', checked: true }],
      issues: ['Unknown operation "tick".'],
      documentBlocks: list,
      authorization: cloudAuthorization,
    });
    expect(out.ok).toBe(false);
    expect(out.code).toBe('repair_retargeted');
  });

  it('explicit Local never reaches a provider at all — not even to name one', async () => {
    cloud.localOnly = true;
    const out = await repairPatch([{ op: 'delete_block', blockId: 'p_safety' }]);
    expect(out.ok).toBe(false);
    expect(out.code).toBe('repair_unavailable');
    expect(cloud.calls).toBe(0);
    // Stronger than counting chat calls: the cloud service is never even built,
    // so there is no path a request could have taken.
    expect(cloud.factoryCalls).toBe(0);
  });

  it('an insertion ANCHOR is not a selection — an honest insert still passes', async () => {
    // The reader supplies the last block as a default anchor when the model gave
    // none; demanding provenance there would refuse honest conversions.
    cloud.replies = [
      JSON.stringify([{ op: 'insert_blocks', blocks: [{ id: 'nb', type: 'paragraph', text: 'Viðbót.' }] }]),
    ];
    const out = await attemptStructuralRepair({
      kind: 'patch',
      operation: 'edit_artifact',
      structure: [{ verb: 'append', body: 'Viðbót.' }],
      baseline: [{ op: 'insert_blocks', afterId: 'p_safety', blocks: [{ id: 'nb', type: 'paragraph', text: 'Viðbót.' }] }],
      issues: ['Unknown operation "append".'],
      documentBlocks: doc,
      authorization: cloudAuthorization,
    });
    expect(out.ok).toBe(true);
    expect(out.code).toBe('repair_ok');
  });
});
