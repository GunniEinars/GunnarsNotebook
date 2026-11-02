/**
 * Phase 0C — typed conversation history.
 *
 * A claim correction is shown to the user, persisted, and auditable — and is NOT
 * replayed to a later model turn. A model that reads its own
 *
 *   "⚠️ Correction: No tool ran and nothing was changed…"
 *
 * as ordinary assistant prose treats it as an outstanding task: it apologises,
 * re-runs the action, or explains itself, on a turn that was about something
 * else. The correction exists to keep the USER certain about the register.
 *
 * What the next model gets instead is the CANONICAL record: the verified
 * confirmations and the `appliedWrites` metadata on the same history entries.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  historyForModel,
  hasClaimCorrection,
  claimCorrections,
  isReplayedInModelHistory,
} from '../lib/atlasRuntime/historySemantics';

const history = () => [
  { role: 'user' as const, content: 'Lokaðu RFI-004' },
  {
    role: 'assistant' as const,
    kind: 'assistant' as const,
    content: 'Done — updated RFI #1024, status changed to closed.',
    metadata: { appliedWrites: [] },
  },
  {
    role: 'assistant' as const,
    kind: 'claim_correction' as const,
    content: '⚠️ Correction: No tool ran and nothing was changed…',
    metadata: { claimCorrection: true },
  },
  { role: 'user' as const, content: 'Hvað er staðan?' },
];

describe('what a later model turn may see', () => {
  it('excludes the correction from model history', () => {
    const replayed = historyForModel(history());
    expect(replayed.some((h) => h.content.includes('Correction'))).toBe(false);
    expect(replayed.map((h) => h.role)).toEqual(['user', 'assistant', 'user']);
  });

  it('keeps the correction visible and auditable', () => {
    expect(hasClaimCorrection(history())).toBe(true);
    expect(claimCorrections(history())).toHaveLength(1);
  });

  it('keeps verified confirmations — they are the canonical truth a later turn needs', () => {
    const withConfirmation = [
      {
        role: 'assistant' as const,
        kind: 'verified_confirmation' as const,
        content: '✓ RFI updated — RFI-004 answered',
      },
    ];
    expect(historyForModel(withConfirmation)).toHaveLength(1);
  });

  it('keeps a refusal — a refused write must not be re-attempted blindly', () => {
    const withRefusal = [
      { role: 'assistant' as const, kind: 'refusal' as const, content: 'No RFI matches. Nothing was changed.' },
    ];
    expect(historyForModel(withRefusal)).toHaveLength(1);
  });

  it('drops an unrecognised kind rather than replaying it as assistant prose', () => {
    // The default must fail toward "the user put this here, not the model" —
    // a future kind added without a decision in `historySemantics` is excluded.
    const unknown = [{ role: 'assistant' as const, kind: 'debug_note' as any, content: 'internal' }];
    expect(historyForModel(unknown)).toHaveLength(0);
  });

  it('maps pre-3.69 history by role — old conversations keep working', () => {
    const legacy = [
      { role: 'user' as const, content: 'hi' },
      { role: 'assistant' as const, content: 'hello' },
    ];
    expect(historyForModel(legacy)).toHaveLength(2);
    expect(isReplayedInModelHistory({ role: 'assistant' })).toBe(true);
  });

  it('SURVIVES A RESTART — the exclusion holds through a JSON round-trip', () => {
    // This is the actual persistence shape: `conversation_save` stores the whole
    // messages array as JSON, so the typed entries must decide replay AFTER
    // deserialisation, not at write time.
    const stored = JSON.stringify(history());
    const reloaded = JSON.parse(stored);
    expect(historyForModel(reloaded).some((h: any) => h.content.includes('Correction'))).toBe(false);
    expect(hasClaimCorrection(reloaded)).toBe(true);
  });

  it('the controller stores the correction as its own entry and filters before slicing', () => {
    const src = readFileSync(
      join(process.cwd(), 'src', 'renderer', 'lib', 'agentController.ts'),
      'utf8'
    );
    expect(src).toContain("kind: 'claim_correction'");
    // Every model-history build goes through the ONE semantic filter, now with
    // the P2 model-context projection applied on top (the DURABLE answer keeps
    // its full text; only the prompt is bounded).
    expect(src).toContain(
      'projectHistoryForModel(context.history, modelHistoryAssistantCharLimit(policy.mode))'
    );
    expect(src).toContain('answerWithoutCorrection');
    // The correction must not also be glued onto the assistant entry — then the
    // model would read it inside the message it is excluding.
    expect(src).not.toMatch(/historyContent\s*\+=\s*correctionNotice/);
  });
});
