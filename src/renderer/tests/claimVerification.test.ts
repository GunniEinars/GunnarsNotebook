/**
 * Stage 4 — the ONE shared claim verifier.
 *
 * `claimCheck.ts` owns the rule; this pins the verdict-to-correction mapping so
 * every surface (in-app chat, routed bridge, Telegram/Notebook API) appends the
 * SAME wording and the invariant cannot drift between them:
 *
 *     NO VERIFIED APPLICATION RESULT  =  NO VERIFIED EXECUTION CLAIM
 */
import { describe, it, expect } from 'vitest';
import {
  claimCorrection,
  correctionNotesFor,
} from '../lib/atlasRuntime/claimVerification';
import { checkTurnClaim } from '../lib/atlasRuntime/claimCheck';
import { detectChangeClaims } from '../lib/atlasRuntime/claims';
import { classifyTurn } from '../lib/atlasRuntime/intent';

const ASK = 'Lokaðu RFI — Ítrekun: Breytingar á samningi - JAR og BUR';
const CLAIM = 'I updated the task.';
const WRITE_ASK = 'Update the task.';

function run(modelText: string, opts: { applied?: string[]; executed?: string[]; user?: string } = {}) {
  return claimCorrection({
    intent: classifyTurn(opts.user ?? WRITE_ASK),
    modelText,
    appliedTools: opts.applied ?? [],
    executedTools: opts.executed ?? [],
    userMessage: opts.user ?? WRITE_ASK,
  });
}

describe('claimCorrection — a claim with no evidence is corrected', () => {
  it('fabricated: appends the contract sentence and corrects the record', () => {
    const { verdict, correction, notes } = run(CLAIM);
    expect(verdict.fabricated).toBe(true);
    expect(notes).toHaveLength(1);
    expect(correction).toContain('Nothing was changed.');
  });

  it('fabricated: an applied write to the SAME row clears the claim (no correction)', () => {
    const { verdict, correction } = run(CLAIM, { applied: ['update_task'], executed: ['update_task'] });
    expect(verdict.fabricated).toBe(false);
    expect(correction).toBe('');
  });

  it('fabricated: a refused write still corrects, and says "no change was applied"', () => {
    const { verdict, correction } = run(CLAIM, { executed: ['update_task'] });
    expect(verdict.fabricated).toBe(true);
    // toolsRan is derived from executedTools, so the wording must not say
    // "no tool ran" — a refused write is a tool that ran.
    expect(correction).toMatch(/No change was applied|no tool ran/i);
    expect(correction).toContain('Nothing was changed.');
  });

  it('announcedOnly: an imminent announcement with no action is corrected', () => {
    const { verdict, correction } = run('I will now close the RFI.');
    expect(verdict.announcedOnly).toBe(true);
    expect(correction).toContain('Nothing was changed.');
  });

  it('unattempted: a write request answered by a listing is corrected', () => {
    const { verdict, correction } = run('Here are 33 RFIs: RFI-001 …', {
      user: ASK,
      executed: ['list_rfis'],
    });
    expect(verdict.unattempted).toBe(true);
    expect(correction).toContain('Nothing was changed.');
  });
});

describe('correctionNotesFor — ordered, at most the appending surface expects', () => {
  const base = { claims: [], reason: '' } as const;

  it('announcedOnly maps to the unfulfilled-intent notice', () => {
    const notes = correctionNotesFor(
      { ...base, fabricated: false, announcedOnly: true, unattempted: false },
      'en',
      false
    );
    expect(notes).toHaveLength(1);
    expect(notes[0]).toContain('Nothing was changed.');
  });

  it('unattempted maps to the one-step-recovery notice', () => {
    const notes = correctionNotesFor(
      { ...base, fabricated: false, announcedOnly: false, unattempted: true },
      'is',
      false
    );
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatch(/heiti|númer/i);
  });

  it('fabricated + readMismatch maps to the read notice, not a write correction', () => {
    const notes = correctionNotesFor(
      {
        ...base,
        fabricated: true,
        announcedOnly: false,
        unattempted: false,
        readMismatch: 'partial',
      },
      'en',
      false
    );
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatch(/PARTIALLY read/i);
    expect(notes[0]).not.toContain('Nothing was changed.');
  });

  it('an honest answer earns no notes at all', () => {
    const notes = correctionNotesFor(
      { ...base, fabricated: false, announcedOnly: false, unattempted: false },
      'en',
      true
    );
    expect(notes).toEqual([]);
  });
});

describe('the verifier never executes or authorises', () => {
  it('claimCorrection is a pure function over its input', () => {
    // Same input → same output; no hidden state.
    const a = run(CLAIM);
    const b = run(CLAIM);
    expect(a.correction).toBe(b.correction);
    expect(a.verdict.reason).toBe(b.verdict.reason);
  });

  it('agrees with checkTurnClaim on the verdict (parity with the in-app path)', () => {
    for (const [text, applied, executed] of [
      [CLAIM, [], []] as const,
      [CLAIM, ['update_task'], ['update_task']] as const,
      [CLAIM, [], ['update_task']] as const,
      ['I will now close the RFI.', [], []] as const,
    ]) {
      const direct = checkTurnClaim({
        intent: classifyTurn(WRITE_ASK),
        modelText: text,
        appliedTools: [...applied],
        executedTools: [...executed],
        userMessage: WRITE_ASK,
      });
      const { verdict } = claimCorrection({
        intent: classifyTurn(WRITE_ASK),
        modelText: text,
        appliedTools: [...applied],
        executedTools: [...executed],
        userMessage: WRITE_ASK,
      });
      expect(verdict.fabricated).toBe(direct.fabricated);
      expect(verdict.announcedOnly).toBe(direct.announcedOnly);
      expect(verdict.unattempted).toBe(direct.unattempted);
    }
  });
});

/**
 * M1 remediation — Icelandic post-verbal negation.
 *
 * The Stage-4 adversarial review found `isNegatedAt` only looked at the text
 * BEFORE the matched verb. Icelandic places `ekki` AFTER the finite verb far
 * more often than before it, so honest sentences were read as positive
 * completion claims. The clause is now inspected on both sides, bounded on each
 * side so a negator in a later, unrelated clause cannot reach back.
 *
 * Every case below runs through the SAME `detectChangeClaims` the one shared
 * verifier uses — there is no surface-specific negation patch.
 */
describe('M1 — Icelandic post-verbal negation is not a positive claim', () => {
  const actions = (text: string) => detectChangeClaims(text).map((c) => c.action);

  it.each([
    'Ég uppfærði þetta ekki.',
    'Ég lokaði henni ekki.',
    'Ég stofnaði ekki RFI.',
    'Ég breytti þessu ekki.',
    'Áhættan var ekki uppfærð.',
    'Ég hef ekki uppfært þetta.',
    'Ég uppfærði þetta ekki vegna þess að upplýsingar vantaði.',
  ])('produces no positive mutation claim: %s', (text) => {
    expect(actions(text)).toEqual([]);
  });

  it('scopes the negation to its clause: update positive, close negated', () => {
    const a = actions('Ég uppfærði áhættuna, en lokaði henni ekki.');
    expect(a).toContain('updated');
    expect(a).not.toContain('closed');
  });

  it('scopes the negation to its clause: update negated, create positive', () => {
    const a = actions('Ég uppfærði ekki áhættuna, en ég stofnaði RFI.');
    expect(a).not.toContain('updated');
    expect(a).toContain('created');
  });

  it('does not let a negation in a later clause hide an earlier claim', () => {
    // The pre-existing guard the fix must not regress (3.69.1 defect).
    const a = actions('Ég lokaði RFI-031 en breytti ekki svarinu.');
    expect(a).toContain('closed');
  });
});

describe('M1 — English negation regression', () => {
  const actions = (text: string) => detectChangeClaims(text).map((c) => c.action);

  it.each(["I did not update it.", "I haven't updated it.", "I couldn't update it."])(
    'produces no positive claim: %s',
    (text) => {
      expect(actions(text)).toEqual([]);
    }
  );

  it("keeps the positive half and negates the second clause: I updated it, but I didn't close it.", () => {
    const a = actions("I updated it, but I didn't close it.");
    expect(a).toContain('updated');
    expect(a).not.toContain('closed');
  });
});

describe('M1 — the shared verifier uses the corrected detector', () => {
  it('a post-verbally negated Icelandic answer earns no fabrication correction', () => {
    const { verdict, correction } = claimCorrection({
      intent: classifyTurn('Uppfærðu þessa áhættu.'),
      modelText: 'Ég uppfærði þetta ekki.',
      appliedTools: [],
      executedTools: [],
      userMessage: 'Uppfærðu þessa áhættu.',
    });
    expect(verdict.fabricated).toBe(false);
    expect(correction).not.toMatch(/Leiðrétting/);
  });
});
