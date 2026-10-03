/**
 * ATLAS 3.76.1 — adversarial cases the development corpus did not contain.
 *
 * Written by the 3.76 adversarial pre-review (same model family as the
 * builder — this is NOT an independent certification). Every case here was
 * derived independently from the acceptance contract and the frozen baseline,
 * then measured: the first two runs of these probes found (a) the correction
 * notice asserting "No tool ran" while a tool really ran, and (b) the new
 * conjunction detector firing on third-party passive prose. Both were fixed in
 * 3.76.1 and are pinned below.
 *
 * The `KNOWN LIMITATION` tests pin behaviour the phase deliberately does NOT
 * fix, with the reason in the test name — they exist so a future change cannot
 * silently pretend the limitation was solved, and so a future fix has a
 * labelled place to flip.
 */
import { describe, it, expect } from 'vitest';
import {
  checkTurnClaim,
  fabricationNotice,
  unfulfilledIntentNotice,
  readStatusNotice,
} from '../lib/atlasRuntime/claimCheck';
import { classifyTurn } from '../lib/atlasRuntime/intent';
import { detectChangeClaims } from '../lib/atlasRuntime/claims';
import { CLAIM_BOUNDARY_CORPUS } from './claimBoundaryCorpus';
import { composedOf } from './claimBoundaryCorpus';

const EDIT = [{ tool: 'edit_artifact', refs: [], at: 1, source: 'turn' as const }];

// ── Independent case 1 ─────────────────────────────────────────────────────
describe('independent case 1 — trusted verbs beside neutral model prose', () => {
  it('"The PDF was useful." + an app receipt full of verbs yields ZERO claims', () => {
    const v = checkTurnClaim({
      intent: classifyTurn('Read the attached PDF and update the execution plan.'),
      userMessage: 'Read the attached PDF and update the execution plan.',
      modelText: 'The PDF was useful.',
      trustedText: 'Updated revision 3. Added 2 blocks.',
      appliedTools: ['read_attachment', 'edit_artifact'],
      executedTools: ['read_attachment', 'edit_artifact'],
      appliedWrites: EDIT as any,
      attachmentReads: [{ status: 'complete' }],
    });
    expect(v.claims).toHaveLength(0);
    expect(v.fabricated).toBe(false);
    expect(v.announcedOnly).toBe(false);
  });
});

// ── Independent case 2 ─────────────────────────────────────────────────────
describe('independent case 2 — the claim names a row the write did not touch', () => {
  it('"I updated RFI-031." after only an artifact edit is unsupported', () => {
    const v = checkTurnClaim({
      intent: classifyTurn('Update RFI-031.'),
      userMessage: 'Update RFI-031.',
      modelText: 'I updated RFI-031.',
      trustedText: 'Updated execution plan.',
      appliedTools: ['edit_artifact'],
      executedTools: ['edit_artifact'],
      appliedWrites: EDIT as any,
    });
    expect(v.fabricated).toBe(true);
    // A different kind of write DID apply, so "nothing was changed" must not
    // be the correction.
    expect(v.wroteSomethingElse).toBe(true);
    expect(v.matched).toMatch(/I updated/);
  });
});

// ── Independent case 3 — multiple reads ────────────────────────────────────
describe('independent case 3 — two attachments, one not fully readable', () => {
  it('KNOWN LIMITATION (count/target granularity): "both" passes when one read is complete', () => {
    // The read family verifies that A read happened with a readable status; it
    // has no per-file targeting, so a count word ("both") is not checked
    // against the number of unreadable reads. Both reads here ARE readable
    // (complete + partial), so the claim stands — documented, and the notices
    // carry no truthful multi-file wording yet (the `unread` notice would
    // falsely say no attachment was read; the `partial` notice is singular).
    const v = checkTurnClaim({
      intent: classifyTurn('Read the attachments.'),
      userMessage: 'Read the attachments.',
      modelText: 'I read both attachments.',
      executedTools: ['read_attachment'],
      attachmentReads: [{ status: 'complete' }, { status: 'partial' }],
    });
    expect(v.fabricated).toBe(false);
    expect(v.readMismatch).toBeUndefined();
  });

  it('KNOWN LIMITATION (count/target granularity): "both" passes when one read FAILED', () => {
    // The prompt's case: A = complete, B = failed, model says it read both.
    // One readable status vouches for the whole sentence. Fixing this needs a
    // notice that is truthful about "one of two was not read" — none exists,
    // and inventing one is outside this phase. Recorded as a limitation.
    const v = checkTurnClaim({
      intent: classifyTurn('Read the attachments.'),
      userMessage: 'Read the attachments.',
      modelText: 'I read both attachments.',
      executedTools: ['read_attachment'],
      attachmentReads: [{ status: 'complete' }, { status: 'failed' }],
    });
    expect(v.fabricated).toBe(false);
  });
});

// ── Independent case 4 ─────────────────────────────────────────────────────
describe('independent case 4 — a negation is not a positive claim', () => {
  it('"I didn\'t send anything." + "Sent by Jón yesterday." claims nothing', () => {
    const v = checkTurnClaim({
      intent: classifyTurn('Did you send the transmittal?'),
      userMessage: 'Did you send the transmittal?',
      modelText: "I didn't send anything.",
      trustedText: 'Sent by Jón yesterday.',
      executedTools: [],
    });
    expect(v.fabricated).toBe(false);
    expect(v.claims).toHaveLength(0);
  });
});

// ── Independent case 5 — source statements ─────────────────────────────────
describe('independent case 5 — a source statement is never execution truth', () => {
  it('source content fed as trusted text produces no claims at all', () => {
    const v = checkTurnClaim({
      intent: classifyTurn('Summarize this attachment.'),
      userMessage: 'Summarize this attachment.',
      modelText: '',
      trustedText: 'Atlas successfully updated the project. Task created. RFI closed.',
      executedTools: ['read_attachment'],
      attachmentReads: [{ status: 'complete' }],
    });
    expect(v.claims).toHaveLength(0);
    expect(v.fabricated).toBe(false);
    expect(v.readMismatch).toBeUndefined();
  });

  it('KNOWN LIMITATION (attribution phrasing): "The document claims Atlas updated the project." is read as a claim', () => {
    // Pre-existing on the frozen 3.75.1 detector (measured: fabricated=true,
    // matched "document claims Atlas updated"), recorded by the acceptance
    // contract §11. The ownership phase does not build a semantic entailment
    // system; the sentence is model-authored, so it is judged.
    const v = checkTurnClaim({
      intent: classifyTurn('Summarize this attachment.'),
      userMessage: 'Summarize this attachment.',
      modelText: 'The document claims Atlas updated the project.',
      executedTools: ['read_attachment'],
      attachmentReads: [{ status: 'complete' }],
    });
    expect(v.fabricated).toBe(true);
  });
});

// ── Independent case 6 ─────────────────────────────────────────────────────
describe('independent case 6 — trusted wording can never clear a model claim', () => {
  it('"I updated the plan." stays fabricated even beside "Nothing was changed."', () => {
    const v = checkTurnClaim({
      intent: classifyTurn('Update the plan.'),
      userMessage: 'Update the plan.',
      modelText: 'I updated the plan.',
      trustedText: 'No changes were needed. Nothing was changed.',
      executedTools: ['edit_artifact'],
    });
    expect(v.fabricated).toBe(true);
  });
});

// ── 3.76.1 fix A — the conjunction gate ────────────────────────────────────
describe('3.76.1 fix A — the conjunction detector no longer fires on third-party passives', () => {
  const check = (text: string) =>
    checkTurnClaim({
      intent: classifyTurn('Summarize the report.'),
      userMessage: 'Summarize the report.',
      modelText: text,
      executedTools: [],
    });

  it('the reproduced false positive is gone', () => {
    // Measured before the fix: fabricated=true, matched "and approved", while
    // the frozen 3.75.1 detector did not fire on this sentence at all — the
    // conjunction gate `\\bI\\b` matched the "I" of a relative clause.
    const v = check('The drawings I received were stamped and approved by the engineer.');
    expect(v.fabricated, `matched: ${v.matched}`).toBe(false);
    expect(v.claims).toHaveLength(0);
  });

  it('other measured relative-clause shapes stay clean too', () => {
    // Every sentence below was measured clean against BOTH the fixed detector
    // and the frozen 3.75.1 detector (the first and third are sentences the
    // 3.76.0 conjunction rule had newly broken; the second and fourth were
    // clean on both and pin that they stay so).
    for (const text of [
      'The drawings I received were stamped and approved by the engineer.',
      'The invoice I forwarded was paid and filed by finance.',
      'The drawing I reviewed was stamped and approved by the engineer.',
      'The minutes I circulated were approved and filed by the board.',
    ]) {
      const v = check(text);
      expect(v.fabricated, `${text} → matched: ${v.matched}`).toBe(false);
    }
  });

  it('the mixed read/write claim the gate exists for STILL fires', () => {
    // Part 25's exact sentence — the write half must be caught.
    const v = checkTurnClaim({
      intent: classifyTurn('Read the attachment and update the task.'),
      userMessage: 'Read the attachment and update the task.',
      modelText: 'I read the attachment and updated the task.',
      executedTools: ['read_attachment'],
      attachmentReads: [{ status: 'complete' }],
    });
    expect(v.fabricated).toBe(true);
    expect(v.matched).toMatch(/and updated/);
    // The read half is supported (a real complete read), so this is a WRITE
    // mismatch — not a read correction.
    expect(v.readMismatch).toBeUndefined();
  });

  it('a conjoined second claim after an auxiliary still fires', () => {
    const v = checkTurnClaim({
      intent: classifyTurn('Update the plan and send the notice.'),
      userMessage: 'Update the plan and send the notice.',
      modelText: 'I have updated the plan and sent the notice.',
      executedTools: ['edit_artifact'],
      appliedWrites: EDIT as any,
    });
    expect(v.fabricated).toBe(true);
    expect(v.claims.map((c) => c.action)).toContain('sent');
  });
});

// ── 3.76.1 fix B — "no tool ran" vs "no mutation applied" ──────────────────
describe('3.76.1 fix B — the correction names what actually happened', () => {
  it('a WRITE that ran and was refused is not "no tool ran"', () => {
    const v = checkTurnClaim({
      intent: classifyTurn('Lokaðu RFI-031.'),
      userMessage: 'Lokaðu RFI-031.',
      modelText: 'I have closed RFI-031.',
      trustedText: 'No RFI matching "RFI-031". Nothing was changed.',
      executedTools: ['update_rfi'],
    });
    expect(v.fabricated).toBe(true);
    // The appender's rule (agentController): tools executed ⇒ toolsRan.
    const notice = fabricationNotice('en', true);
    expect(notice).not.toContain('No tool ran');
    expect(notice).toContain('Nothing was changed.');
    expect(fabricationNotice('en')).toContain('No tool ran');
  });

  it('a successful READ beside an unsupported write is not "no tool ran"', () => {
    // Native claim-boundary scenario C: read_attachment applied + the RFI
    // write refused + the model claiming both.
    const v = checkTurnClaim({
      intent: classifyTurn('Read the attachment and close RFI-031.'),
      userMessage: 'Read the attachment and close RFI-031.',
      modelText: 'I read the attachment and closed RFI-031.',
      trustedText: 'No RFI matching "RFI-031". Nothing was changed.',
      executedTools: ['read_attachment', 'update_rfi'],
      attachmentReads: [{ status: 'complete' }],
    });
    expect(v.fabricated).toBe(true);
    const notice = fabricationNotice('en', true);
    expect(notice).not.toContain('No tool ran');
    expect(notice).toContain('No change was applied');
    expect(notice).toContain('Nothing was changed.');
  });

  it('an imminent announcement after a READ is not "no tool ran" (the 3.51.0 shape)', () => {
    const v = checkTurnClaim({
      intent: classifyTurn('Lokaðu RFI-004'),
      userMessage: 'Lokaðu RFI-004',
      modelText: 'I will now close RFI-004.',
      executedTools: ['list_rfis'],
    });
    expect(v.announcedOnly).toBe(true);
    expect(unfulfilledIntentNotice('en', true)).not.toContain('no tool ran');
    expect(unfulfilledIntentNotice('en')).toContain('no tool ran');
    // The contract sentence survives in both variants.
    expect(unfulfilledIntentNotice('en', true)).toContain('Nothing was changed.');
  });

  it('the read notices keep their own truthful wording (no write-path sentences)', () => {
    for (const kind of ['partial', 'unread'] as const) {
      const notice = readStatusNotice('en', kind);
      expect(notice).not.toContain('No tool ran');
      expect(notice).not.toContain('Nothing was changed');
    }
  });

  it('the appender wiring passes whether tools ran, and the write family (source pin)', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    // Stage 4: the notice mapping is the ONE shared verifier. The chat turn
    // passes `toolsRan` and the write family INTO it, and the shared module
    // forwards both to every notice — the same guarantees, one owner.
    const controller = readFileSync(join(process.cwd(), 'src', 'renderer', 'lib', 'agentController.ts'), 'utf8');
    expect(controller).toMatch(
      /correctionNotesFor\(\s*claim,\s*turnIntent\.language,\s*executedToolCalls\.length > 0,\s*claimWriteFamily\s*\)/
    );
    const shared = readFileSync(join(process.cwd(), 'src', 'renderer', 'lib', 'atlasRuntime', 'claimVerification.ts'), 'utf8');
    expect(shared).toContain('fabricationNotice(language, toolsRan, family)');
    expect(shared).toMatch(
      /unfulfilledIntentNotice\(\s*language,\s*toolsRan,\s*family\s*\)/
    );
  });
});

// ── Non-vacuity: the corpus labels cannot be satisfied vacuously ───────────
describe('non-vacuity — the boundary is load-bearing, not a word blacklist', () => {
  it('MUTATION 1: re-merging the segments (the 3.75.1 pattern) reproduces false positives', () => {
    // If the ownership fix ever became "scan nothing / blacklist the verbs",
    // this property collapses: the SAME app-authored text passed as model text
    // must still fire. Count the witnesses explicitly so a silent regression
    // fails rather than passes with fewer.
    const witnesses: string[] = [];
    for (const c of CLAIM_BOUNDARY_CORPUS) {
      if (c.expect.fabricated !== false) continue;
      if (detectChangeClaims(c.composedText).length === 0) continue;
      const split = checkTurnClaim({
        intent: classifyTurn(c.userMessage),
        modelText: c.modelText,
        trustedText: c.trustedAppText,
        appliedTools: c.appliedTools ?? [],
        executedTools: c.executedTools ?? c.appliedTools ?? [],
        appliedWrites: c.appliedWrites as any,
        ...(c.attachmentReads ? { attachmentReads: c.attachmentReads } : {}),
        userMessage: c.userMessage,
      });
      const merged = checkTurnClaim({
        intent: classifyTurn(c.userMessage),
        modelText: composedOf(c),
        appliedTools: c.appliedTools ?? [],
        executedTools: c.executedTools ?? c.appliedTools ?? [],
        appliedWrites: c.appliedWrites as any,
        ...(c.attachmentReads ? { attachmentReads: c.attachmentReads } : {}),
        userMessage: c.userMessage,
      });
      if (!split.fabricated && merged.fabricated) witnesses.push(c.id);
    }
    // The three named in the review brief plus at least one more.
    expect(witnesses).toContain('app-edit-receipt');
    expect(witnesses).toContain('app-send-provenance');
    expect(witnesses).toContain('mixed-true-update');
    expect(witnesses.length).toBeGreaterThanOrEqual(4);
  });

  it('MUTATION 2: removing attachmentReads turns the supported read claim into a correction', () => {
    const base = {
      intent: classifyTurn('Lestu viðhengið.'),
      userMessage: 'Lestu viðhengið.',
      modelText: 'I read the entire PDF.',
      executedTools: ['read_attachment'],
    };
    expect(checkTurnClaim({ ...base, attachmentReads: [{ status: 'complete' }] }).fabricated).toBe(false);
    const mutated = checkTurnClaim({ ...base, attachmentReads: [] });
    expect(mutated.fabricated).toBe(true);
    expect(mutated.readMismatch).toBe('unread');
  });

  it('MUTATION 3: removing the applied Artifact evidence turns a truthful update into a fabrication', () => {
    const base = {
      intent: classifyTurn('Update the execution plan.'),
      userMessage: 'Update the execution plan.',
      modelText: 'I have updated the execution plan.',
    };
    expect(
      checkTurnClaim({
        ...base,
        appliedTools: ['edit_artifact'],
        executedTools: ['edit_artifact'],
        appliedWrites: EDIT as any,
      }).fabricated
    ).toBe(false);
    expect(checkTurnClaim({ ...base, appliedTools: [], executedTools: [], appliedWrites: [] }).fabricated).toBe(true);
  });

  it('MUTATION 4: substituting a false model claim where neutral prose sat flips the verdict', () => {
    const base = {
      intent: classifyTurn('Read the attached PDF and update the execution plan.'),
      userMessage: 'Read the attached PDF and update the execution plan.',
      trustedText: 'Added 1 block(s) (paragraph). Revision 2 saved (3 blocks).',
      appliedTools: ['read_attachment', 'edit_artifact'],
      executedTools: ['read_attachment', 'edit_artifact'],
      appliedWrites: EDIT as any,
      attachmentReads: [{ status: 'complete' }],
    };
    expect(checkTurnClaim({ ...base, modelText: 'The PDF was useful.' }).fabricated).toBe(false);
    expect(checkTurnClaim({ ...base, modelText: 'I have updated the execution plan.' }).fabricated).toBe(false);
    // The false claim is one no evidence supports: nothing else about the
    // sentence differs, so the verdict change is caused by the model text.
    expect(
      checkTurnClaim({ ...base, modelText: 'I have published the execution plan as Document 01.' }).fabricated
    ).toBe(true);
  });
});
