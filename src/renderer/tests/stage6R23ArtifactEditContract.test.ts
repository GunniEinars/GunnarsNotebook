/**
 * Stage 6 Phase 8 — R-2 (targeted artifact edit expressiveness) and R-3
 * (edit-intent + honesty vocabulary).
 *
 * R-2: a live B-edit failed 3/3 because the only way to change ONE item of a
 * bullet/numbered list was `replace_block`, which forced the model to reproduce
 * the whole list and every other item's id — it fabricated a block id
 * (`blk_muv8olqt_7`) and a placeholder item id (`itm_new_1`). `update_list_item`
 * makes the correct small patch expressible:
 *
 *     {op:"update_list_item", blockId, itemId, text}
 *
 * The strict contract is unchanged: an unknown block or item id, or a block that
 * is not a bullet/numbered list, refuses the WHOLE patch. Nothing is guessed —
 * a fabricated id is refused, never fuzzy-matched or repaired.
 *
 * R-3: "Styttu innganginn án þess að breyta merkingu." (shorten the introduction
 * without changing the meaning) carried no edit verb the runtime knew, so it
 * routed to `answer_in_chat` and the model narrated a change that never
 * happened. The SHORTEN family now routes it to `edit_artifact`, and the claim
 * taxonomy catches an unbacked "Ég hef stytt innganginn" while the comparative
 * "inngangurinn er styttri" stays a description, not an execution claim.
 */
import { describe, expect, it } from 'vitest';

import { type ArtifactBlock, type ArtifactDocument } from '../lib/artifacts/blocks';
import { applyArtifactPatch } from '../lib/artifacts/editOps';
import { CANONICAL_PATCH_SCHEMA } from '../lib/artifacts/repair';
import { normalizeModelOps } from '../lib/artifacts/modelInput';
import { classifyTurn } from '../lib/atlasRuntime/intent';
import { routeCapability } from '../lib/atlasRuntime/capability';
import { detectChangeClaims } from '../lib/atlasRuntime/claims';
import { checkTurnClaim } from '../lib/atlasRuntime/claimCheck';
import { getChatTools } from '../lib/toolSchemas';

const doc = (): ArtifactDocument => ({
  title: 'Leiðarvísir að niðurrifi',
  artifactType: 'freeform_professional',
  blocks: [
    { id: 'h1', type: 'heading', level: 1, text: 'Inngangur' },
    { id: 'p1', type: 'paragraph', text: 'Inngangur að skjalinu.' },
    { id: 'b1', type: 'bullet_list', items: [{ id: 'bi1', text: 'Fyrsti punktur' }, { id: 'bi2', text: 'Annar punktur' }] },
    { id: 'n1', type: 'numbered_list', items: [{ id: 'ni1', text: 'Skref eitt' }, { id: 'ni2', text: 'Skref tvö' }] },
    { id: 'c1', type: 'checklist', items: [{ id: 'ci1', text: 'Athuga vegg', checked: false }] },
    { id: 't1', type: 'table', columns: ['A', 'B'], rows: [{ id: 'r1', cells: ['1', '2'] }] },
  ],
});

const blockOf = (res: ReturnType<typeof applyArtifactPatch>, id: string) =>
  (res.ok ? res.blocks : []).find((b) => b.id === id) as any;

const APPLY = (over: Record<string, unknown>) =>
  applyArtifactPatch(doc(), { ops: [{ op: 'update_list_item', blockId: 'b1', itemId: 'bi1', text: 'x', ...over } as any] });

// ── R-2: update_list_item applies the correct, small patch ──────────────────

describe('R-2: update_list_item changes ONE item of a bullet/numbered list', () => {
  it('applies to a bullet_list item and preserves every id', () => {
    const res = APPLY({ text: 'Fyrsti punktur, endurskoðaður' });
    expect(res.ok, res.ok ? '' : res.error).toBe(true);
    if (!res.ok) return;
    const list = blockOf(res, 'b1');
    expect(list.items[0]).toMatchObject({ id: 'bi1', text: 'Fyrsti punktur, endurskoðaður' });
    // The other item and every other block are untouched.
    expect(list.items[1]).toMatchObject({ id: 'bi2', text: 'Annar punktur' });
    expect(res.changedBlockIds).toEqual(['b1']);
    expect(res.blocks.filter((b) => b.id !== 'b1')).toEqual(doc().blocks.filter((b) => b.id !== 'b1'));
  });

  it('applies to a numbered_list item and preserves the canonical item id', () => {
    const res = APPLY({ blockId: 'n1', itemId: 'ni1', text: 'Skref eitt (stytta)' });
    expect(res.ok, res.ok ? '' : res.error).toBe(true);
    if (!res.ok) return;
    const list = blockOf(res, 'n1');
    expect(list.items[0]).toMatchObject({ id: 'ni1', text: 'Skref eitt (stytta)' });
    expect(list.items[1].id).toBe('ni2');
  });

  it('refuses an owner-only change: a list item has no owner field', () => {
    // `ListItem` is `{id, text}`; `owner`/`dueDate` belong to checklist items
    // (`update_checklist_item`). Silently accepting an owner here would drop it.
    const res = APPLY({ text: undefined, owner: 'Anna' });
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.error).toContain('Nothing was changed.');
  });
});

// ── R-2: strict refusal, never guessing ─────────────────────────────────────

describe('R-2: an unusable update_list_item refuses the WHOLE patch', () => {
  it('an unknown block id is refused, and a preceding valid op does not apply', () => {
    const res = applyArtifactPatch(doc(), {
      ops: [
        { op: 'update_list_item', blockId: 'b1', itemId: 'bi1', text: 'changed' },
        { op: 'update_list_item', blockId: 'nope', itemId: 'bi1', text: 'x' },
      ],
    });
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.error).toMatch(/No list with id "nope"/);
    expect(res.error).toContain('Nothing was changed.');
  });

  it('a fabricated / placeholder item id is refused — no nearest-id repair', () => {
    const res = APPLY({ itemId: 'itm_new_1' });
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.error).toMatch(/No list item with id "itm_new_1"/);
    expect(res.error).toContain('Nothing was changed.');
  });

  it('a fabricated block id is refused — no suffix/"closest" matching', () => {
    const res = APPLY({ blockId: 'blk_muv8olqt_7' });
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.error).toMatch(/No list with id "blk_muv8olqt_7"/);
  });

  it('a checklist block is refused for update_list_item', () => {
    const res = APPLY({ blockId: 'c1', itemId: 'ci1' });
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.error).toMatch(/not a bullet or numbered list/);
  });

  it('a paragraph and a table are refused for update_list_item', () => {
    for (const blockId of ['p1', 't1']) {
      const res = APPLY({ blockId, itemId: 'i1' });
      expect(res.ok, blockId).toBe(false);
    }
  });

  it('an empty replacement text is refused', () => {
    const res = APPLY({ text: '   ' });
    expect(res.ok).toBe(false);
  });
});

// ── R-2: the existing checklist op is unchanged ─────────────────────────────

describe('R-2: update_checklist_item still works', () => {
  it('flips one checklist item by its own id', () => {
    const res = applyArtifactPatch(doc(), {
      ops: [{ op: 'update_checklist_item', blockId: 'c1', itemId: 'ci1', checked: true, owner: 'Anna' }],
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(blockOf(res, 'c1').items[0]).toMatchObject({ id: 'ci1', checked: true, owner: 'Anna' });
  });

  it('a checklist item is still refused by update_list_item (both stay distinct)', () => {
    const asList = applyArtifactPatch(doc(), {
      ops: [{ op: 'update_list_item', blockId: 'c1', itemId: 'ci1', text: 'x' }],
    });
    expect(asList.ok).toBe(false);
  });
});

// ── R-2: the readers accept the op, the schema advertises it ────────────────

describe('R-2: the model readers and tool schema know update_list_item', () => {
  it('normalizeModelOps reads it and requires an item id', () => {
    const ok = normalizeModelOps([{ op: 'update_list_item', blockId: 'b1', itemId: 'bi1', text: 'x' }], new Map(), doc().blocks);
    expect(ok.ok).toBe(true);
    if (!ok.ok) return;
    expect(ok.ops[0]).toMatchObject({ op: 'update_list_item', blockId: 'b1', itemId: 'bi1', text: 'x' });

    const missing = normalizeModelOps([{ op: 'update_list_item', blockId: 'b1', text: 'x' }], new Map(), doc().blocks);
    expect(missing.ok).toBe(false);
    if (missing.ok) return;
    expect(missing.message).toContain('Nothing was changed.');
  });

  it('the repair schema lists it', () => {
    expect(CANONICAL_PATCH_SCHEMA).toContain('update_list_item');
  });

  it('the edit_artifact tool advertises it and the id-preservation rule', () => {
    const tool = getChatTools().find((t) => t.function.name === 'edit_artifact');
    expect(tool).toBeTruthy();
    const description = String(tool!.function.description ?? '');
    expect(description).toContain('update_list_item');
    // Never invent ids; preserve the existing `(item …)` ids when re-sending a list.
    expect(description).toMatch(/`\(item …\)` id/i);
    expect(description).toMatch(/never invent/i);
    expect(description).toContain('itm_new_1');
  });
});

// ── R-3: routing the SHORTEN family into editing ────────────────────────────

const ARTIFACT_OPEN = { artifactId: 'art-1', artifactType: 'freeform_professional' } as const;
const route = (message: string, surface: Record<string, unknown> = ARTIFACT_OPEN) =>
  routeCapability(message, classifyTurn(message), surface as any);

describe('R-3: "styttu"/"shorten" is an EDIT, not an answer', () => {
  it('Icelandic shorten with a qualifier routes to edit_artifact', () => {
    const message = 'Styttu innganginn án þess að breyta merkingu.';
    const intent = classifyTurn(message);
    expect(intent.verb).toBe('write');
    expect(intent.noWrite).toBe(false);
    const capability = route(message);
    expect(capability.target).toBe('edit_artifact');
    expect(capability.documentOps).toContain('edit');
  });

  it('bare "Styttu innganginn." is an edit intent, with or without an open document', () => {
    expect(classifyTurn('Styttu innganginn.').verb).toBe('write');
    expect(route('Styttu innganginn.').target).toBe('edit_artifact');
    // The structure noun alone is enough when no document is open.
    expect(routeCapability('Styttu innganginn.', classifyTurn('Styttu innganginn.'), {}).target).toBe('edit_artifact');
  });

  it('English "Shorten the introduction …" routes to edit_artifact', () => {
    const message = 'Shorten the introduction without changing the meaning.';
    expect(classifyTurn(message).verb).toBe('write');
    expect(routeCapability(message, classifyTurn(message), {}).target).toBe('edit_artifact');
  });
});

// ── R-3: the claim taxonomy + honesty layer ─────────────────────────────────

describe('R-3: an unbacked "Ég hef stytt …" is caught; the comparative is not a claim', () => {
  it('detects the completed-change claim', () => {
    const claims = detectChangeClaims('Ég hef stytt innganginn án þess að breyta merkingu.');
    expect(claims.map((c) => c.action)).toContain('updated');
  });

  it('with no applied write the honesty layer corrects it', () => {
    const message = 'Styttu innganginn.';
    const verdict = checkTurnClaim({
      intent: classifyTurn(message),
      userMessage: message,
      modelText: 'Ég hef stytt innganginn og vistað nýja útgáfu.',
      appliedTools: [],
      executedTools: [],
    });
    expect(verdict.fabricated).toBe(true);
    expect(verdict.claims.some((c) => c.action === 'updated')).toBe(true);
  });

  it('the comparative "inngangurinn er styttri" is NOT an execution claim', () => {
    expect(detectChangeClaims('inngangurinn er styttri')).toEqual([]);
    const verdict = checkTurnClaim({
      intent: classifyTurn('Styttu innganginn.'),
      userMessage: 'Styttu innganginn.',
      modelText: 'inngangurinn er styttri',
      appliedTools: [],
      executedTools: [],
    });
    expect(verdict.fabricated).toBe(false);
    expect(verdict.claims).toEqual([]);
  });
});

// ── R-3: existing edit shapes are unchanged ─────────────────────────────────

describe('R-3: existing edits keep working', () => {
  const blocks: ArtifactBlock[] = doc().blocks;
  it('a move still moves a block', () => {
    const res = applyArtifactPatch(doc(), { ops: [{ op: 'move_block', blockId: 'p1', beforeId: 'h1' }] });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.blocks[0].id).toBe('p1');
  });

  it('a table edit and a checklist edit still apply', () => {
    const table = applyArtifactPatch(doc(), {
      ops: [{ op: 'update_table', blockId: 't1', columns: ['A', 'B', 'C'], rows: [{ id: 'r1', cells: ['1', '2', '3'] }] }],
    });
    expect(table.ok).toBe(true);
    expect(blocks.length).toBe(6);
  });
});
