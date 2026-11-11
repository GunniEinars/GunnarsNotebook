/**
 * 2026-11-10 — a verified annotation is not a false claim.
 *
 * The accepted natural-cloud run called `list_knowledge_bases`, searched, then
 * called `annotate_pdf` successfully; the file was created, verified, filed and
 * persisted. The answer was nevertheless replaced by the fabricated-claim
 * correction because `annotate_pdf` fell to the `update` family and the claim
 * said "created the annotated file". A successful file write must clear both
 * shapes ("created the annotated file" and "marked the drawing").
 */
import { describe, expect, it } from 'vitest';
import { checkTurnClaim } from '../lib/atlasRuntime/claimCheck';
import { classifyTurn } from '../lib/atlasRuntime/intent';

const applied = {
  tool: 'annotate_pdf',
  at: Date.now(),
  source: 'turn' as const,
  refs: ['Annotated - G9 - Burðarveggur - teikning 001.pdf', 'G9 - Burðarveggur - teikning 001.pdf'],
  effects: {},
  outcome: {
    status: 'success' as const,
    code: 'OK',
    operation: 'create' as const,
    verification: { attempted: true, persisted: true },
    target: {},
    recovery: { safeNextActions: ['report_success'] as const },
  },
};

function check(modelText: string, projectId = '11111111-1111-4111-8111-111111111111') {
  return checkTurnClaim({
    modelText,
    userText: 'Merktu teikninguna og búðu til afrit.',
    intent: classifyTurn('Merktu teikninguna og búðu til afrit.'),
    appliedWrites: [applied as any],
    appliedTools: ['annotate_pdf'],
    claimScope: { projectId },
  });
}

describe('annotate_pdf claim evidence', () => {
  it('clears a created-file claim', () => {
    const verdict = check('Ég bjó til nýtt skjal: "Annotated - G9 - Burðarveggur - teikning 001.pdf".');
    expect(verdict.fabricated).toBe(false);
  });

  it('clears a marked-page claim', () => {
    const verdict = check('Ég merkti blaðsíðu 1 í teikningunni.');
    expect(verdict.fabricated).toBe(false);
  });

  it('still corrects a claim about a DIFFERENT document', () => {
    const verdict = check('Ég bjó til skjalið fyrir PAGE-999.');
    expect(verdict.fabricated).toBe(true);
  });
});
