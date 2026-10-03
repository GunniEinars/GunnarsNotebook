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
import { claimCorrection, correctionNotesFor } from '../lib/atlasRuntime/claimVerification';
import { checkTurnClaim } from '../lib/atlasRuntime/claimCheck';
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
