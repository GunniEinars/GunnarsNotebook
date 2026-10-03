/**
 * Stage 4 — CROSS-PROJECT CLAIM-SCOPE (third focused remediation).
 *
 * The confirmed release blocker: the shared verifier had no trusted,
 * application-owned PROJECT scope on the CLAIM side. The matcher's target
 * scoping was `idAgrees OR (refsAgree AND the evidence set is internally
 * single-project)`, and a visible reference is NOT a project — two live projects
 * routinely both hold an `RFI-01`. So:
 *
 *     Project A: RFI-01
 *     Project B: RFI-01 (different canonical row)
 *     Applied evidence: Project B / RFI-01
 *     Claim (Project A turn): "I updated RFI-01."
 *     → was CLEARED. Must be FABRICATED.
 *
 * These are the required cases A–I, driven through the REAL shared verifier with
 * the application-owned `ClaimScope` the in-app controller and the bridge now
 * supply. The central rule:
 *
 *     EVIDENCE MUST ANSWER: DID THIS OPERATION HAPPEN,
 *     TO THIS CANONICAL TARGET, IN THIS PROJECT?
 *
 * — not "did something with the same label happen somewhere?".
 */
import { describe, it, expect } from 'vitest';
import { checkTurnClaim, type ClaimScope } from '../lib/atlasRuntime/claimCheck';
import { buildClaimScope } from '../lib/atlasRuntime/claimScope';
import { classifyTurn } from '../lib/atlasRuntime/intent';
import { buildTurnContext } from '../lib/atlasRuntime/turnContext';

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
  };
  source?: 'turn';
};

const rec = (tool: string, opts: Omit<Rec, 'tool' | 'source'> = {}): Rec => ({
  tool,
  source: 'turn',
  ...opts,
});
const appliedRec = (tool: string, opts: Omit<Rec, 'tool' | 'source' | 'applied'> = {}): Rec =>
  rec(tool, { applied: true, ...opts });
const refusedRec = (tool: string, opts: Omit<Rec, 'tool' | 'source' | 'applied'> = {}): Rec =>
  rec(tool, { applied: false, ...opts });

function verdict(
  user: string,
  modelText: string,
  executed: Rec[],
  claimScope?: ClaimScope
) {
  const appliedWrites = executed.filter((r) => r.applied === true);
  return checkTurnClaim({
    intent: classifyTurn(user),
    userMessage: user,
    modelText,
    appliedTools: appliedWrites.map((r) => r.tool),
    executedTools: executed.map((r) => r.tool),
    appliedWrites: appliedWrites as any,
    executedEvidence: executed as any,
    claimScope,
  });
}

// ── A — SAME REF, CROSS PROJECT ─────────────────────────────────────────────
describe('A — same reference, cross project', () => {
  it('Project-B RFI-01 evidence does NOT clear a Project-A RFI-01 claim', () => {
    const v = verdict('Lokaðu RFI-01.', 'Ég lokaði RFI-01.', [
      appliedRec('update_rfi', {
        refs: ['RFI-01'],
        effects: { status: 'closed' },
        outcome: {
          status: 'success',
          code: 'OK',
          operation: 'update_rfi',
          target: { kind: 'rfi', id: 'rfi-b-project-b', projectId: 'project-b' },
        },
      }),
    ], { projectId: 'project-a' });
    expect(v.fabricated).toBe(true);
  });

  it('the exact confirmed English reproduction is corrected', () => {
    const v = verdict('Close RFI-01.', 'I updated RFI-01.', [
      appliedRec('update_rfi', {
        refs: ['RFI-01'],
        effects: { status: 'closed' },
        outcome: {
          status: 'success',
          code: 'OK',
          operation: 'update_rfi',
          target: { kind: 'rfi', id: 'rfi-b-project-b', projectId: 'project-b' },
        },
      }),
    ], { projectId: 'project-a' });
    expect(v.fabricated).toBe(true);
  });
});

// ── B — SAME REF, SAME PROJECT (the control) ────────────────────────────────
describe('B — same reference, same project', () => {
  it('Project-A RFI-01 evidence DOES clear a Project-A RFI-01 claim', () => {
    const v = verdict('Lokaðu RFI-01.', 'Ég lokaði RFI-01.', [
      appliedRec('update_rfi', {
        refs: ['RFI-01'],
        effects: { status: 'closed' },
        outcome: {
          status: 'success',
          code: 'OK',
          operation: 'update_rfi',
          target: { kind: 'rfi', id: 'rfi-a-project-a', projectId: 'project-a' },
        },
      }),
    ], { projectId: 'project-a' });
    expect(v.fabricated).toBe(false);
  });
});

// ── C — CANONICAL TARGET CONTRADICTION ──────────────────────────────────────
describe('C — canonical target contradiction dominates reference equality', () => {
  it('scope targetId A + evidence targetId B, same visible ref → corrected', () => {
    const v = verdict('Lokaðu RFI-01.', 'Ég lokaði RFI-01.', [
      appliedRec('update_rfi', {
        refs: ['RFI-01'],
        effects: { status: 'closed' },
        outcome: {
          status: 'success',
          code: 'OK',
          operation: 'update_rfi',
          target: { kind: 'rfi', id: 'B-ID', projectId: 'project-a' },
        },
      }),
    ], { projectId: 'project-a', targetId: 'A-ID' });
    expect(v.fabricated).toBe(true);
  });
});

// ── D — NO TRUSTED PROJECT SCOPE ────────────────────────────────────────────
describe('D — no trusted scope fails closed for a target-scoped claim', () => {
  it('a ref-only match against identified evidence does NOT clear', () => {
    const v = verdict('Lokaðu RFI-01.', 'Ég lokaði RFI-01.', [
      appliedRec('update_rfi', {
        refs: ['RFI-01'],
        effects: { status: 'closed' },
        outcome: {
          status: 'success',
          code: 'OK',
          operation: 'update_rfi',
          target: { kind: 'rfi', id: 'rfi-b-project-b', projectId: 'project-b' },
        },
      }),
    ], undefined);
    expect(v.fabricated).toBe(true);
  });

  it('exact canonical-id correspondence still clears — the independent exception', () => {
    // The claim names the canonical id itself (not merely a visible label), so
    // correspondence exists without any project scope.
    const v = verdict('Lokaðu RFI-01.', 'Ég lokaði RFI-01.', [
      appliedRec('update_rfi', {
        refs: ['RFI-01'],
        effects: { status: 'closed' },
        outcome: {
          status: 'success',
          code: 'OK',
          operation: 'update_rfi',
          target: { kind: 'rfi', id: 'RFI-01' },
        },
      }),
    ], undefined);
    expect(v.fabricated).toBe(false);
  });

  it('identity-LESS legacy evidence keeps its reference match (no regression)', () => {
    const v = verdict('Lokaðu RFI-01.', 'Ég lokaði RFI-01.', [
      appliedRec('update_rfi', { refs: ['RFI-01'], effects: { status: 'closed' } }),
    ], undefined);
    expect(v.fabricated).toBe(false);
  });
});

// ── E — CROSS TARGET, SAME PROJECT ──────────────────────────────────────────
describe('E — cross target, same project', () => {
  it('scope Risk A + evidence Risk B → corrected', () => {
    const v = verdict('Uppfærðu áhættuna Risk A.', 'I updated Risk A.', [
      appliedRec('update_risk', {
        refs: ['Risk B'],
        effects: { status: 'closed' },
        outcome: {
          status: 'success',
          code: 'OK',
          operation: 'update_risk',
          target: { kind: 'risk', id: 'risk-b', projectId: 'project-a' },
        },
      }),
    ], { projectId: 'project-a', targetId: 'risk-a', targetKind: 'risk' });
    expect(v.fabricated).toBe(true);
  });
});

// ── F — CORRECT CANONICAL TARGET ────────────────────────────────────────────
describe('F — correct canonical target', () => {
  it('scope Risk A + evidence Risk A (compatible update) → verified', () => {
    const v = verdict('Uppfærðu áhættuna Risk A.', 'I updated Risk A.', [
      appliedRec('update_risk', {
        refs: ['Risk A'],
        effects: {},
        outcome: {
          status: 'success',
          code: 'OK',
          operation: 'update_risk',
          target: { kind: 'risk', id: 'risk-a', projectId: 'project-a' },
        },
      }),
    ], { projectId: 'project-a', targetId: 'risk-a', targetKind: 'risk' });
    expect(v.fabricated).toBe(false);
  });
});

// ── G — WRONG OPERATION ─────────────────────────────────────────────────────
describe('G — wrong operation', () => {
  it('a title-only update does not clear a "closed" claim on the correct target', () => {
    const v = verdict('Lokaðu áhættunni Risk A.', 'I closed Risk A.', [
      appliedRec('update_risk', {
        refs: ['Risk A'],
        effects: {},
        outcome: {
          status: 'success',
          code: 'OK',
          operation: 'update_risk',
          target: { kind: 'risk', id: 'risk-a', projectId: 'project-a' },
        },
      }),
    ], { projectId: 'project-a', targetId: 'risk-a', targetKind: 'risk' });
    expect(v.fabricated).toBe(true);
  });
});

// ── H — GENERIC SOLE SUCCESS ────────────────────────────────────────────────
describe('H — generic claim, single compatible outcome', () => {
  it('scope Risk A + one verified Risk-A update clears "I updated it."', () => {
    const v = verdict('Uppfærðu áhættuna.', 'I updated it.', [
      appliedRec('update_risk', {
        refs: ['Risk A'],
        effects: { status: 'closed' },
        outcome: {
          status: 'success',
          code: 'OK',
          operation: 'update_risk',
          target: { kind: 'risk', id: 'risk-a', projectId: 'project-a' },
        },
      }),
    ], { projectId: 'project-a', targetId: 'risk-a', targetKind: 'risk' });
    expect(v.fabricated).toBe(false);
  });
});

// ── I — GENERIC MIXED ───────────────────────────────────────────────────────
describe('I — generic claim, mixed outcomes', () => {
  it('Risk A refused + Risk B succeeded → corrected', () => {
    const v = verdict('Uppfærðu áhættuna.', 'I updated it.', [
      refusedRec('update_risk', {
        refs: ['Risk A'],
        effects: {},
        outcome: { status: 'not_found', code: 'TARGET_NOT_FOUND', operation: 'update_risk', target: { kind: 'risk', id: 'risk-a', projectId: 'project-a' } },
      }),
      appliedRec('update_risk', {
        refs: ['Risk B'],
        effects: { status: 'closed' },
        outcome: {
          status: 'success',
          code: 'OK',
          operation: 'update_risk',
          target: { kind: 'risk', id: 'risk-b', projectId: 'project-a' },
        },
      }),
    ], { projectId: 'project-a', targetId: 'risk-a', targetKind: 'risk' });
    expect(v.fabricated).toBe(true);
  });
});

// ── A CREATE claim must not be contradicted by the grounded existing row ─────
describe('create claims are new rows — the app\'s grounded row is not their target', () => {
  it('an open Risk A does not turn "I created a risk" into a fabrication', () => {
    const v = verdict('Búðu til nýja áhættu.', 'I created a new risk.', [
      appliedRec('create_risk', {
        refs: ['Risk B'],
        effects: {},
        outcome: {
          status: 'success',
          code: 'OK',
          operation: 'create_risk',
          target: { kind: 'risk', id: 'risk-b', projectId: 'project-a' },
        },
      }),
    ], { projectId: 'project-a', targetId: 'risk-a', targetKind: 'risk' });
    expect(v.fabricated).toBe(false);
  });

  it('buildClaimScope does not set a target on a pure create turn', () => {
    const scope = buildClaimScope({
      activeProjectId: 'project-a',
      namedProject: { kind: 'none' },
      resolvedTargets: [
        { reference: 'RFI-01', register: 'rfi', id: 'rfi-a', label: 'A', projectId: 'project-a' } as any,
      ],
      intent: classifyTurn('Búðu til nýja fyrirspurn.'),
    });
    expect(scope?.targetId).toBeUndefined();
    expect(scope?.projectId).toBe('project-a');
  });
});

// ── The builder: only application-owned context, ambiguity fails closed ──────
describe('buildClaimScope — application-owned, ambiguity fails closed', () => {
  it('takes the target project from a single Stage-2 resolved entity', () => {
    const scope = buildClaimScope({
      activeProjectId: 'project-a',
      resolvedTargets: [
        { reference: 'RFI-01', register: 'rfi', id: 'rfi-a', label: 'X', projectId: 'project-a' } as any,
      ],
    });
    expect(scope).toEqual(
      expect.objectContaining({ projectId: 'project-a', targetId: 'rfi-a', targetKind: 'rfi' })
    );
  });

  it('two resolved entities (the cross-project RFI-01 case) leave NO target', () => {
    const scope = buildClaimScope({
      activeProjectId: 'project-a',
      resolvedTargets: [
        { reference: 'RFI-01', register: 'rfi', id: 'rfi-a', label: 'A', projectId: 'project-a' } as any,
        { reference: 'RFI-01', register: 'rfi', id: 'rfi-b', label: 'B', projectId: 'project-b' } as any,
      ],
    });
    expect(scope?.targetId).toBeUndefined();
    expect(scope?.projectId).toBe('project-a');
  });

  it('a named project the app could not pin fails closed on projectId', () => {
    const scope = buildClaimScope({
      activeProjectId: 'project-a',
      namedProject: { kind: 'explicit_unresolved', reference: 'Ghost' },
    });
    expect(scope?.projectId).toBeUndefined();
  });

  it('grounds a "this" object of the requested kind when no row was named', () => {
    const turnContext = buildTurnContext({
      activeProjectId: 'project-a',
      raw: {
        currentObjects: [
          { kind: 'risk', id: 'risk-a', projectId: 'project-a', title: 'Risk A', source: 'open' },
        ],
        selectedObjects: [],
        selectedEvidence: [],
      },
    });
    const scope = buildClaimScope({
      activeProjectId: 'project-a',
      turnContext,
      intent: classifyTurn('Lokaðu þessari áhættu.'),
    });
    expect(scope).toEqual(
      expect.objectContaining({ projectId: 'project-a', targetId: 'risk-a', targetKind: 'risk' })
    );
  });
});
