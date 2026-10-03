/**
 * Stage 4 — the application-owned semantic outcome contract.
 *
 * These pin WHAT ACTUALLY HAPPENED as a machine-readable verdict, so no surface
 * has to parse prose and no unknown shape can be upgraded to a verified success.
 */
import { describe, it, expect } from 'vitest';
import {
  outcomeFromToolResult,
  outcomeFromBatch,
  isVerifiedSuccess,
  isUnverifiedWrite,
  describeOutcome,
  targetKindOf,
} from '../lib/atlasRuntime/executionOutcome';

describe('outcomeFromToolResult — success truth', () => {
  it('a write that applied is a verified success', () => {
    const o = outcomeFromToolResult('update_rfi', {
      content: 'Updated RFI RFI-004 (status → answered).',
    });
    expect(o.status).toBe('success');
    expect(o.code).toBe('OK');
    expect(o.verification).toMatchObject({ attempted: true, persisted: true });
    expect(isVerifiedSuccess(o)).toBe(true);
  });

  it('a READ success changes nothing and must never vouch for a mutation claim', () => {
    const o = outcomeFromToolResult('list_rfis', { content: 'Found 3 RFI(s): …' });
    expect(o.status).toBe('success');
    expect(o.code).toBe('NO_WRITE_REQUEST');
    expect(isVerifiedSuccess(o)).toBe(false);
  });

  it('an explicit owner code wins over inference', () => {
    const o = outcomeFromToolResult('update_risk', {
      content: 'Hmm.',
      metadata: { outcomeCode: 'STALE_REVISION' },
    });
    expect(o.status).toBe('conflict');
    expect(o.code).toBe('STALE_REVISION');
    expect(o.recovery?.requiresRefresh).toBe(true);
  });

  it('notApplied with no other signal is a refusal, never success', () => {
    const o = outcomeFromToolResult('update_task', {
      content: 'I need to know which task to update. Nothing was changed.',
      metadata: { notApplied: true },
    });
    expect(o.status).toBe('refused');
    expect(isVerifiedSuccess(o)).toBe(false);
  });

  it('a thrown/error write is failed, not refused', () => {
    const o = outcomeFromToolResult('create_task', {
      content: 'Error: Failed to create task.',
      metadata: { notApplied: true, isError: true },
    });
    expect(o.status).toBe('failed');
    expect(o.code).toBe('TOOL_EXECUTION_FAILED');
  });
});

describe('outcomeFromToolResult — semantic failure codes', () => {
  it('a frozen project refusal carries PROJECT_FROZEN', () => {
    const o = outcomeFromToolResult('create_risk', {
      content: '"Menningarhúsið" is frozen — Atlas does not manage it… Nothing was changed.',
      metadata: { notApplied: true, reason: 'frozen', outcomeCode: 'PROJECT_FROZEN' },
    });
    expect(o.status).toBe('refused');
    expect(o.code).toBe('PROJECT_FROZEN');
    expect(o.recovery?.requiresUserAction).toBe(true);
  });

  it('a closed project refusal carries PROJECT_CLOSED', () => {
    const o = outcomeFromToolResult('update_rfi', {
      content: '"X" is closed… Nothing was changed.',
      metadata: { notApplied: true, outcomeCode: 'PROJECT_CLOSED' },
    });
    expect(o.code).toBe('PROJECT_CLOSED');
  });

  it('an ambiguous target is ambiguous, never a guess', () => {
    const o = outcomeFromToolResult('update_rfi', {
      content: 'Two RFIs match "steypa". Nothing was changed.',
      metadata: { notApplied: true, targetResolution: { status: 'ambiguous', candidates: [] } },
    });
    expect(o.status).toBe('ambiguous');
    expect(o.code).toBe('AMBIGUOUS_TARGET');
    expect(o.recovery?.requiresClarification).toBe(true);
  });

  it('a not-found target is not_found with no substitute write', () => {
    const o = outcomeFromToolResult('update_risk', {
      content: 'No risk matching "Veður". Nothing was changed.',
      metadata: { notApplied: true, targetResolution: { status: 'not_found' } },
    });
    expect(o.status).toBe('not_found');
    expect(o.code).toBe('TARGET_NOT_FOUND');
    expect(o.recovery?.requiresRefresh).toBe(true);
  });

  it('a stale task resolution is STALE_REFERENCE', () => {
    const o = outcomeFromToolResult('update_task', {
      content: 'That task changed. Nothing was changed.',
      metadata: { notApplied: true, targetResolution: { status: 'stale' } },
    });
    expect(o.status).toBe('stale');
    expect(o.code).toBe('STALE_REFERENCE');
  });

  it('an artifact CAS refusal is a revision conflict', () => {
    const o = outcomeFromToolResult('edit_artifact', {
      content:
        'The edit could not be saved (The document changed since it was read (it is now revision 3). Nothing was changed.). Nothing was changed.',
      metadata: { notApplied: true },
    });
    expect(o.status).toBe('conflict');
    expect(o.code).toBe('STALE_REVISION');
  });

  it('the write authority envelope is WRITE_NOT_AUTHORIZED', () => {
    const o = outcomeFromToolResult('create_rfi', {
      content: 'That change was not part of this request. Nothing was changed.',
      metadata: { notApplied: true, writeAuthority: 'strict' },
    });
    expect(o.status).toBe('refused');
    expect(o.code).toBe('WRITE_NOT_AUTHORIZED');
  });

  it('a failed READ is unavailable evidence, never a write refusal', () => {
    const o = outcomeFromToolResult('read_artifact', {
      content: 'That artifact could not be read. Nothing was changed.',
      metadata: { notApplied: true },
    });
    expect(o.status).toBe('unavailable');
    expect(o.code).toBe('EVIDENCE_UNAVAILABLE');
  });

  it('a provider timeout on a failed read is PROVIDER_TIMEOUT', () => {
    const o = outcomeFromToolResult('fetch_inbox', {
      content: 'Error: the provider timed out after 30s.',
    });
    expect(o.status).toBe('unavailable');
    expect(o.code).toBe('PROVIDER_TIMEOUT');
  });
});

describe('outcomeFromToolResult — partial and unknown', () => {
  it('a Stage-3 proposal batch reports partial with the exact applied count and ids', () => {
    const o = outcomeFromToolResult('apply_workflow_proposals', {
      content: 'Created 2 RFI. 1 could not be created. Nothing was changed for the rest.',
      metadata: {
        workflowApply: {
          setId: 's1',
          persisted: true,
          results: [
            { itemId: 'a', status: 'applied', ref: 'RFI-001' },
            { itemId: 'b', status: 'applied', ref: 'RFI-002' },
            { itemId: 'c', status: 'failed' },
          ],
        },
      },
    });
    expect(o.status).toBe('partial');
    expect(o.code).toBe('PARTIAL_APPLY');
    expect(o.actualEffects?.appliedCount).toBe(2);
    expect(o.actualEffects?.canonicalIds).toEqual(['RFI-001', 'RFI-002']);
    expect(isVerifiedSuccess(o)).toBe(false);
  });

  it('a batch that succeeded entirely is a verified success', () => {
    const o = outcomeFromToolResult('apply_workflow_proposals', {
      content: 'Created 2.',
      metadata: {
        workflowApply: { results: [{ status: 'applied' }, { status: 'already_applied' }] },
      },
    });
    expect(o.status).toBe('success');
    expect(o.actualEffects?.appliedCount).toBe(2);
  });

  it('a read with no failure signal is an applied read — but never a mutation success', () => {
    // `wasApplied` deliberately treats an unmarked shape as applied (a missing
    // confirmation on a real write is worse than a redundant notice). A READ's
    // "success" is therefore NO_WRITE_REQUEST, and it can never vouch for a
    // completed-change claim.
    const o = outcomeFromToolResult('list_rfis', { content: 'Found 0 RFI(s).' });
    expect(o.status).toBe('success');
    expect(o.code).toBe('NO_WRITE_REQUEST');
    expect(isVerifiedSuccess(o)).toBe(false);
  });

  it('an explicit unknown status is NEVER success', () => {
    const o = outcomeFromToolResult('weird_new_tool', {
      content: 'nothing changed',
      metadata: { outcomeStatus: 'unknown' },
    });
    expect(o.status).toBe('unknown');
    expect(isVerifiedSuccess(o)).toBe(false);
    expect(isUnverifiedWrite(o)).toBe(false);
  });
});

describe('outcomeFromBatch', () => {
  const ok = (id: string) => ({ status: 'success' as const, code: 'OK' as const, actualEffects: { canonicalIds: [id] } });
  const frozen = { status: 'refused' as const, code: 'PROJECT_FROZEN' as const };

  it('all succeeded is success', () => {
    expect(outcomeFromBatch('apply', [ok('a'), ok('b')]).status).toBe('success');
  });
  it('some succeeded is partial and keeps the ids', () => {
    const o = outcomeFromBatch('apply', [ok('a'), ok('b'), frozen]);
    expect(o.status).toBe('partial');
    expect(o.actualEffects?.canonicalIds).toEqual(['a', 'b']);
  });
  it('none succeeded keeps the first failure reason', () => {
    const o = outcomeFromBatch('apply', [frozen, frozen]);
    expect(o.status).toBe('refused');
    expect(o.code).toBe('PROJECT_FROZEN');
  });
  it('an empty batch is a refused NO_CHANGE, never success', () => {
    const o = outcomeFromBatch('apply', []);
    expect(o.status).toBe('refused');
    expect(isVerifiedSuccess(o)).toBe(false);
  });
});

describe('isUnverifiedWrite — READBACK_FAILED semantics', () => {
  it('a readback failure is not an ordinary success', () => {
    const o = outcomeFromToolResult('edit_artifact', {
      content: 'The change may have been written, but I could not verify it.',
      metadata: { notApplied: true, outcomeCode: 'READBACK_FAILED', persisted: true },
    });
    expect(o.status).toBe('failed');
    expect(o.code).toBe('READBACK_FAILED');
    expect(isUnverifiedWrite(o)).toBe(true);
    expect(isVerifiedSuccess(o)).toBe(false);
  });
});

describe('describeOutcome — recovery phrasing is app-authored, bilingual', () => {
  const target = (over: Record<string, unknown> = {}) => ({
    status: 'refused' as const,
    code: 'TARGET_NOT_FOUND' as const,
    ...over,
  });

  it('there is a truthful English and Icelandic line for every named recovery', () => {
    for (const code of [
      'TARGET_NOT_FOUND',
      'AMBIGUOUS_TARGET',
      'STALE_REFERENCE',
      'STALE_REVISION',
      'PROJECT_FROZEN',
      'PROJECT_CLOSED',
      'PROJECT_FINISHED',
      'WRITE_NOT_AUTHORIZED',
      'PARTIAL_APPLY',
      'READBACK_FAILED',
      'PROPOSAL_ALREADY_APPLIED',
      'EVIDENCE_UNAVAILABLE',
      'PROVIDER_UNAVAILABLE',
    ] as const) {
      const en = describeOutcome('en', target({ code }));
      const is = describeOutcome('is', target({ code }));
      expect(en.length).toBeGreaterThan(0);
      expect(is.length).toBeGreaterThan(0);
      expect(en).not.toContain(code); // never expose a raw status code
      expect(is).not.toContain(code);
    }
  });

  it('the target name is shown when it is known, never an invented one', () => {
    const en = describeOutcome('en', target({ target: { kind: 'risk', title: 'Vetur' } }));
    expect(en).toContain('Vetur');
    expect(en).toContain('Nothing was changed');
  });
});

describe('targetKindOf', () => {
  it('derives a kind from the operation name, never invents one', () => {
    expect(targetKindOf('update_rfi')).toBe('rfi');
    expect(targetKindOf('create_change_order')).toBe('change_order');
    expect(targetKindOf('edit_artifact')).toBe('artifact');
    expect(targetKindOf('apply_workflow_proposals')).toBe('proposal_set');
    expect(targetKindOf('some_unknown_verb')).toBeUndefined();
  });
});
