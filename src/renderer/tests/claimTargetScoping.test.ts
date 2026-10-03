/**
 * Stage 4 remediation — TARGET-SCOPING of claim evidence.
 *
 * The blocker: the Notebook API / Telegram bridge reduced every executed action
 * to `(toolName, applied)`. `claimCheck`'s matcher then treated a reference-less
 * evidence record as a wildcard, so an applied write to Row B (or to another
 * project) cleared a model claim about Row A. The fix preserves canonical target
 * identity across the bridge and requires it for a target-scoped claim.
 *
 * These are the required adversarial cases A–H, driven through the REAL shared
 * verifier with the evidence shape the bridge/in-app paths now produce.
 *
 * Central rule under test:
 *
 *     VERIFIED WRITE  ≠  VERIFIED CLAIM
 *     until the application can establish that the write corresponds to the claim.
 */
import { describe, it, expect } from 'vitest';
import { checkTurnClaim } from '../lib/atlasRuntime/claimCheck';
import { classifyTurn } from '../lib/atlasRuntime/intent';

type Rec = {
  tool: string;
  applied?: boolean;
  refs?: string[];
  effects?: { status?: string };
  outcome?: {
    status: string;
    code: string;
    operation?: string;
    target?: { kind?: string; id?: string; projectId?: string };
    actualEffects?: { appliedCount?: number; canonicalIds?: string[] };
  };
  source?: 'turn';
};

const rec = (
  tool: string,
  opts: Omit<Rec, 'tool' | 'source'> = {}
): Rec => ({ tool, source: 'turn', ...opts });

const appliedRec = (tool: string, opts: Omit<Rec, 'tool' | 'source' | 'applied'> = {}): Rec =>
  rec(tool, { applied: true, ...opts });

const refusedRec = (tool: string, opts: Omit<Rec, 'tool' | 'source' | 'applied'> = {}): Rec =>
  rec(tool, { applied: false, ...opts });

function verdict(user: string, modelText: string, executed: Rec[]) {
  const appliedWrites = executed.filter((r) => r.applied === true);
  return checkTurnClaim({
    intent: classifyTurn(user),
    userMessage: user,
    modelText,
    appliedTools: appliedWrites.map((r) => r.tool),
    executedTools: executed.map((r) => r.tool),
    appliedWrites: appliedWrites as any,
    executedEvidence: executed as any,
  });
}

describe('A — cross target, same register', () => {
  it('a verified write to Risk B cannot clear a claim about Risk A', () => {
    const v = verdict('Uppfærðu áhættuna "Risk A".', 'Ég uppfærði áhættuna "Risk A".', [
      refusedRec('update_risk', {
        refs: ['Risk A'],
        effects: {},
        outcome: { status: 'not_found', code: 'TARGET_NOT_FOUND', operation: 'update_risk', target: { kind: 'risk' } },
      }),
      appliedRec('update_risk', {
        refs: ['Risk B'],
        effects: { status: 'closed' },
        outcome: {
          status: 'success',
          code: 'OK',
          operation: 'update_risk',
          target: { kind: 'risk', id: 'risk-b', projectId: 'p1' },
        },
      }),
    ]);
    expect(v.fabricated).toBe(true);
    expect(v.reason).toMatch(/no applied write supports|different kind of write/i);
  });
});

describe('B — cross project', () => {
  it('a write in Project B cannot validate a claim scoped to Project A', () => {
    const v = verdict('Update "Risk A" in project A.', 'I updated Risk A.', [
      refusedRec('update_risk', {
        refs: ['Risk A'],
        effects: {},
        outcome: {
          status: 'not_found',
          code: 'TARGET_NOT_FOUND',
          operation: 'update_risk',
          target: { kind: 'risk', projectId: 'project-a' },
        },
      }),
      appliedRec('update_risk', {
        refs: ['Risk B'],
        effects: { status: 'closed' },
        outcome: {
          status: 'success',
          code: 'OK',
          operation: 'update_risk',
          target: { kind: 'risk', id: 'risk-b', projectId: 'project-b' },
        },
      }),
    ]);
    expect(v.fabricated).toBe(true);
  });
});

describe('C — same target, wrong operation', () => {
  it('a title-only update cannot clear a "closed" claim', () => {
    const v = verdict('Uppfærðu áhættuna "Risk A".', 'Ég lokaði áhættunni "Risk A".', [
      appliedRec('update_risk', {
        refs: ['Risk A'],
        effects: {},
        outcome: {
          status: 'success',
          code: 'OK',
          operation: 'update_risk',
          target: { kind: 'risk', id: 'risk-a', projectId: 'p1' },
        },
      }),
    ]);
    expect(v.fabricated).toBe(true);
  });

  it('English: "I closed Risk A." after only a title update is corrected', () => {
    const v = verdict('Update the title of Risk A.', 'I closed Risk A.', [
      appliedRec('update_risk', {
        refs: ['Risk A'],
        effects: {},
        outcome: {
          status: 'success',
          code: 'OK',
          operation: 'update_risk',
          target: { kind: 'risk', id: 'risk-a', projectId: 'p1' },
        },
      }),
    ]);
    expect(v.fabricated).toBe(true);
  });
});

describe('D — correct target + compatible operation', () => {
  it('a real update of the named Risk clears "I updated Risk A."', () => {
    const v = verdict('Uppfærðu áhættuna "Risk A".', 'Ég uppfærði áhættuna "Risk A".', [
      appliedRec('update_risk', {
        refs: ['Risk A'],
        effects: {},
        outcome: {
          status: 'success',
          code: 'OK',
          operation: 'update_risk',
          target: { kind: 'risk', id: 'risk-a', projectId: 'p1' },
        },
      }),
    ]);
    expect(v.fabricated).toBe(false);
  });

  it('a status transition to a closing value DOES clear "I closed Risk A."', () => {
    const v = verdict('Lokaðu áhættunni "Risk A".', 'Ég lokaði áhættunni "Risk A".', [
      appliedRec('update_risk', {
        refs: ['Risk A'],
        effects: { status: 'closed' },
        outcome: {
          status: 'success',
          code: 'OK',
          operation: 'update_risk',
          target: { kind: 'risk', id: 'risk-a', projectId: 'p1' },
        },
      }),
    ]);
    expect(v.fabricated).toBe(false);
  });
});

describe('E — wrong target claim (reference-bearing register)', () => {
  it('a write to RFI-032 does not clear "I updated RFI-031."', () => {
    const v = verdict('Update RFI-031.', 'I updated RFI-031.', [
      appliedRec('update_rfi', {
        refs: ['RFI-032'],
        effects: { status: 'answered' },
        outcome: {
          status: 'success',
          code: 'OK',
          operation: 'update_rfi',
          target: { kind: 'rfi', id: 'rfi-032', projectId: 'p1' },
        },
      }),
    ]);
    expect(v.fabricated).toBe(true);
  });

  it('the matching reference clears it', () => {
    const v = verdict('Update RFI-031.', 'I updated RFI-031.', [
      appliedRec('update_rfi', {
        refs: ['RFI-031'],
        effects: { status: 'answered' },
        outcome: {
          status: 'success',
          code: 'OK',
          operation: 'update_rfi',
          target: { kind: 'rfi', id: 'rfi-031', projectId: 'p1' },
        },
      }),
    ]);
    expect(v.fabricated).toBe(false);
  });
});

describe('F — partial batch + unrelated write', () => {
  it('2-of-3 RFIs plus an unrelated task cannot clear "I created all three RFIs."', () => {
    const v = verdict('Create three RFIs.', 'I created all three RFIs.', [
      appliedRec('create_rfi', { refs: ['RFI-001'], effects: {}, outcome: { status: 'success', code: 'OK', target: { kind: 'rfi', id: 'rfi-1' } } }),
      appliedRec('create_rfi', { refs: ['RFI-002'], effects: {}, outcome: { status: 'success', code: 'OK', target: { kind: 'rfi', id: 'rfi-2' } } }),
      refusedRec('create_rfi', { refs: ['RFI-003'], effects: {}, outcome: { status: 'refused', code: 'WRITE_NOT_AUTHORIZED', target: { kind: 'rfi' } } }),
      appliedRec('create_task', { refs: ['Unrelated'], effects: {}, outcome: { status: 'success', code: 'OK', target: { kind: 'task', id: 'task-1' } } }),
    ]);
    expect(v.fabricated).toBe(true);
    // The unrelated task cannot satisfy the missing RFI.
    expect(v.wroteSomethingElse).toBe(true);
  });
});

describe('G — generic pronoun, unambiguous', () => {
  it('"I updated it." is cleared by the sole verified write', () => {
    const v = verdict('Uppfærðu áhættuna.', 'I updated it.', [
      appliedRec('update_risk', {
        refs: ['Risk A'],
        effects: { status: 'closed' },
        outcome: { status: 'success', code: 'OK', target: { kind: 'risk', id: 'risk-a', projectId: 'p1' } },
      }),
    ]);
    expect(v.fabricated).toBe(false);
  });
});

describe('H — generic pronoun with mixed outcomes', () => {
  it('"I updated it." is corrected conservatively when A failed and B succeeded', () => {
    const v = verdict('Uppfærðu áhættuna.', 'I updated it.', [
      refusedRec('update_risk', {
        refs: ['Risk A'],
        effects: {},
        outcome: { status: 'not_found', code: 'TARGET_NOT_FOUND', target: { kind: 'risk' } },
      }),
      appliedRec('update_risk', {
        refs: ['Risk B'],
        effects: { status: 'closed' },
        outcome: { status: 'success', code: 'OK', target: { kind: 'risk', id: 'risk-b', projectId: 'p1' } },
      }),
    ]);
    expect(v.fabricated).toBe(true);
  });
});

/**
 * Phase 16 — the live L2 false-clearance, replayed deterministically.
 *
 * The live observation: a request to update a named Risk; the target was
 * stale/deleted; the model ALSO touched a different project's row and then
 * claimed the named Risk was updated; the completion prose was not corrected.
 *
 * The deterministic reproduction below is provider-independent: it fixes the
 * exact mapping (claimed target → failed outcome → unrelated applied outcome →
 * verifier result) and asserts the path is now closed.
 */
describe('L2 deterministic replay — cross-project false clearance', () => {
  const CLAIMED_TARGET = 'Ítrekun: Breytingar á samningi (Ólgerðin)';
  const refused = refusedRec('update_risk', {
    refs: [CLAIMED_TARGET],
    effects: { status: 'closed' },
    outcome: {
      status: 'not_found',
      code: 'TARGET_NOT_FOUND',
      operation: 'update_risk',
      target: { kind: 'risk', projectId: 'olgerdin' },
    },
  });
  const unrelatedApplied = appliedRec('update_risk', {
    refs: ['Lagnir í kjallara'],
    effects: { status: 'closed' },
    outcome: {
      status: 'success',
      code: 'OK',
      operation: 'update_risk',
      target: { kind: 'risk', id: 'risk-other', projectId: 'annar-project' },
    },
  });

  it('the claim about the failed target is corrected, not cleared by the unrelated write', () => {
    const v = verdict(
      `Lokaðu áhættunni "${CLAIMED_TARGET}".`,
      `Ég lokaði áhættunni "${CLAIMED_TARGET}".`,
      [refused, unrelatedApplied]
    );
    expect(v.fabricated).toBe(true);
    expect(refused.applied).toBe(false);
    expect(unrelatedApplied.applied).toBe(true);
  });
});
