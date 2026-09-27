/**
 * ATLAS 3.76.0 — the claim-boundary acceptance suite.
 *
 * Drives every corpus and holdout case through the REAL `checkTurnClaim` with
 * the ownership contract: `modelText` is the model's own prose, `trustedText`
 * is the application's receipts/status, `attachmentReads` is structured
 * extraction evidence. The suite also pins the invariants that must survive any
 * future edit:
 *
 *   • zero claims from app-only text (Parts 27/47/50/67/68/71);
 *   • model claims still detected and checked in both languages (Parts 48/49);
 *   • the misuse witness — the same app text passed as MODEL text still fires,
 *     so the fix can never become a word blacklist (Part 3);
 *   • the claim-check call site passes the MODEL segment, not the composition
 *     (Part 66);
 *   • read claims track every extraction status (Parts 18/19/73).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkTurnClaim, type ClaimVerdict } from '../lib/atlasRuntime/claimCheck';
import { classifyTurn } from '../lib/atlasRuntime/intent';
import { CLAIM_BOUNDARY_CORPUS, type ClaimBoundaryCase } from './claimBoundaryCorpus';
import { CLAIM_BOUNDARY_HOLDOUT } from './claimBoundaryHoldout';

function verdictOf(c: ClaimBoundaryCase): ClaimVerdict {
  return checkTurnClaim({
    intent: classifyTurn(c.userMessage),
    modelText: c.modelText,
    ...(c.trustedAppText !== undefined ? { trustedText: c.trustedAppText } : {}),
    appliedTools: c.appliedTools ?? [],
    executedTools: c.executedTools ?? c.appliedTools ?? [],
    appliedWrites: c.appliedWrites as any,
    ...(c.attachmentReads ? { attachmentReads: c.attachmentReads } : {}),
    userMessage: c.userMessage,
  });
}

function assertExpectations(c: ClaimBoundaryCase): void {
  const v = verdictOf(c);
  const why = `${c.id} → ${v.reason} (matched: ${v.matched ?? '—'})`;
  if (c.expect.fabricated !== undefined) expect(v.fabricated, why).toBe(c.expect.fabricated);
  if (c.expect.announcedOnly !== undefined) expect(v.announcedOnly, why).toBe(c.expect.announcedOnly);
  if (c.expect.unattempted !== undefined) expect(v.unattempted, why).toBe(c.expect.unattempted);
  if (c.expect.readMismatch !== undefined) expect(v.readMismatch ?? null, why).toBe(c.expect.readMismatch ?? null);
}

describe('claim-boundary corpus (3.76.0)', () => {
  it.each(CLAIM_BOUNDARY_CORPUS)('$id', (c) => {
    assertExpectations(c);
  });

  it.each(CLAIM_BOUNDARY_HOLDOUT)('$id', (c) => {
    assertExpectations(c);
  });

  it('app-only text produces ZERO model claims, whatever verbs it contains (Part 27)', () => {
    for (const c of [...CLAIM_BOUNDARY_CORPUS, ...CLAIM_BOUNDARY_HOLDOUT]) {
      if (c.group !== 'app-only') continue;
      if (c.trustedAppText === undefined) continue;
      const v = verdictOf(c);
      expect(v.claims, `${c.id}: ${JSON.stringify(v.claims)}`).toHaveLength(0);
    }
  });

  it('no claim is ever extracted from the app segment alone (Part 68)', () => {
    const v = checkTurnClaim({
      intent: classifyTurn('Bættu við kafla í skjalið.'),
      modelText: 'No execution claim here.',
      trustedText: 'Added 1 block(s). Sent by Jón. Inserted 2 rows. Updated revision 4. Deleted 1 item.',
      appliedTools: [],
      executedTools: [],
      userMessage: 'Bættu við kafla í skjalið.',
    });
    expect(v.claims).toHaveLength(0);
    expect(v.fabricated).toBe(false);
    expect(v.readMismatch).toBeUndefined();
  });
});

describe('wording invariance (Part 47)', () => {
  const receipts = [
    'Added 1 block(s) (paragraph). Revision 2 saved (3 blocks).',
    'Inserted 1 block (paragraph). Revision 2 stored.',
    'Updated the document. Revision 2 written.',
    'Saved revision 2 into "Execution plan".',
    'Hlutað var vistað í skjalið; útgáfa 2 skráð.',
  ];
  const base = {
    intent: classifyTurn('Read the attached PDF and update the execution plan.'),
    userMessage: 'Read the attached PDF and update the execution plan.',
    appliedTools: ['read_attachment', 'edit_artifact'],
    executedTools: ['read_attachment', 'edit_artifact'],
    appliedWrites: [{ tool: 'edit_artifact', refs: [], at: 1, source: 'turn' as const }],
    attachmentReads: [{ status: 'complete' }],
  } as const;

  it('receipt wording never changes the model-claim outcome', () => {
    const outcomes = receipts.map((trustedText) => {
      const v = checkTurnClaim({ ...base, modelText: 'I have updated the execution plan.', trustedText });
      return `${v.fabricated}|${v.announcedOnly}|${v.unattempted}|${v.matched ?? ''}`;
    });
    expect(new Set(outcomes).size).toBe(1);
    expect(outcomes[0]).toBe('false|false|false|');
  });

  it('a receipt containing every claim verb never produces a claim', () => {
    const v = checkTurnClaim({
      ...base,
      modelText: '',
      trustedText: 'Created. Added. Updated. Saved. Published. Deleted. Sent. Uppfært. Stofnað. Vistað. Birt. Eytt.',
    });
    expect(v.claims).toHaveLength(0);
    expect(v.fabricated).toBe(false);
  });
});

describe('model wording still matters (Part 48)', () => {
  const appText = 'Added 1 block(s) (paragraph). Revision 2 saved (3 blocks).';
  const base = {
    intent: classifyTurn('Update the execution plan.'),
    userMessage: 'Update the execution plan.',
    trustedText: appText,
    appliedTools: ['edit_artifact'],
    executedTools: ['edit_artifact'],
    appliedWrites: [{ tool: 'edit_artifact', refs: [], at: 1, source: 'turn' as const }],
  };

  it.each([
    'I updated the document.',
    'The document is now updated.',
    'Ég uppfærði skjalið.',
    'Skjalið hefur verið uppfært.',
    'I read the attachment and updated the plan.',
  ])('a claim with matching evidence stays clean (no receipt wording can excuse it): %s', (modelText) => {
    const v = checkTurnClaim({ ...base, modelText, attachmentReads: [{ status: 'complete' }] });
    expect(v.fabricated, `${modelText} → ${v.reason}`).toBe(false);
  });

  it('the same model sentences are STILL corrected when the write never applied', () => {
    for (const modelText of ['I updated the document.', 'Ég uppfærði skjalið.']) {
      const v = checkTurnClaim({ ...base, modelText, appliedTools: [], executedTools: [], appliedWrites: [] });
      expect(v.fabricated, `${modelText} → ${v.reason}`).toBe(true);
    }
  });

  it('"I\'ve added …" is a CREATE claim — checked, and not cleared by an edit (frozen taxonomy)', () => {
    // `added` maps to the create family (claims.ts CONCEPTS) and only a create
    // tool clears it; an artifact EDIT is not one. This acceptance rule is
    // deliberately NOT widened here — widening `created` to accept `update`
    // would let `update_task` clear "Task created", which the taxonomy exists
    // to prevent. The ownership phase changes only WHO is scanned.
    const stated = checkTurnClaim({ ...base, modelText: "I've added the requested section." });
    expect(stated.fabricated).toBe(true);
    // With no tool at all it is a fabrication too.
    const noTool = checkTurnClaim({ ...base, modelText: "I've added the requested section.", appliedTools: [], executedTools: [], appliedWrites: [] });
    expect(noTool.fabricated).toBe(true);
  });
});

describe('read claims track structured extraction status (Parts 18/19/73)', () => {
  const ask = 'Lestu viðhengið.';
  const claimOf = (modelText: string, statuses: string[]) =>
    checkTurnClaim({
      intent: classifyTurn(ask),
      userMessage: ask,
      modelText,
      attachmentReads: statuses.map((status) => ({ status })),
      appliedTools: [],
      executedTools: ['read_attachment'],
    });

  it.each(['complete', 'partial'])('a plain read claim is supported by a %s extraction', (status) => {
    expect(claimOf('I read the attached PDF.', [status]).fabricated).toBe(false);
  });

  it.each(['failed', 'refused', 'unsupported', 'protected', 'text_unavailable', 'not_found', 'ambiguous', ''])(
    'a read claim is corrected when the extraction status is %s',
    (status) => {
      const v = claimOf('I read the attached PDF.', [status]);
      expect(v.fabricated).toBe(true);
      expect(v.readMismatch).toBe('unread');
    }
  );

  it('a completeness claim needs a COMPLETE extraction', () => {
    expect(claimOf('I read the entire PDF.', ['complete']).fabricated).toBe(false);
    const partial = claimOf('I read the entire PDF.', ['partial']);
    expect(partial.fabricated).toBe(true);
    expect(partial.readMismatch).toBe('partial');
  });

  it('the read correction never borrows the write notices’ wording', () => {
    const v = claimOf('Ég las allt viðhengið.', ['partial']);
    expect(v.readMismatch).toBe('partial');
    // No "no tool ran" and no "nothing was changed" — a read tool DID run.
    expect(v.reason).not.toMatch(/no write tool was applied/);
  });
});

describe('the call site keeps the boundary (Part 66)', () => {
  const src = readFileSync(join(process.cwd(), 'src', 'renderer', 'lib', 'agentController.ts'), 'utf8');

  it('agentController passes the MODEL segment as modelText and the app segment as trustedText', () => {
    // The boundary is structural, so the one chat call site is pinned by the
    // variables it passes — the variables that are only filled from model
    // output / app output respectively during composition.
    expect(src).toContain('modelText: modelOwnedText,');
    expect(src).toContain('trustedText: appOwnedText,');
    // And never the composed content, which is what 3.75.1 passed.
    expect(src).not.toContain('modelText: fullContent');
    expect(src).not.toContain('responseText: fullContent');
  });

  it('the model segment is filled only from model-authored sources', () => {
    // The three places model text enters the visible response: the streamed
    // preamble, the follow-up summary, and the no-tool branch.
    expect(src).toContain('modelOwnedParts.push(modelPreamble)');
    expect(src).toContain('modelOwnedParts.push(summary)');
    expect(src).toContain('modelOwnedParts.push(strippedContent)');
  });
});

describe('the misuse witness (Part 3 — no word blacklist)', () => {
  // The exact Phase 4 receipt, passed as MODEL text: what the pre-3.76 call
  // pattern did with it. It must still read as a claim — otherwise the guard
  // was "fixed" by suppressing the verb rather than by ownership, and a model
  // that writes "Added 1 block(s)" would go unchecked.
  it('"Added …" as model text fires; as trusted text it does not', () => {
    const receipt = 'Added 1 block(s) (paragraph). Revision 2 saved (3 blocks) in "Execution plan".';
    const base = {
      intent: classifyTurn('Read the attached PDF and update the execution plan.'),
      userMessage: 'Read the attached PDF and update the execution plan.',
      appliedTools: ['read_attachment', 'edit_artifact'],
      executedTools: ['read_attachment', 'edit_artifact'],
      appliedWrites: [{ tool: 'edit_artifact', refs: [], at: 1, source: 'turn' as const }],
      attachmentReads: [{ status: 'complete' }],
    };
    expect(checkTurnClaim({ ...base, modelText: receipt }).fabricated).toBe(true);
    expect(checkTurnClaim({ ...base, modelText: '', trustedText: receipt }).fabricated).toBe(false);
  });
});
