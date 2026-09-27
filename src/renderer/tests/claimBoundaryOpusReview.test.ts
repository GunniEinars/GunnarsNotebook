/**
 * ATLAS 3.76.2 — the two defects the independent (Opus) review found, and the
 * shapes that prove each fix is load-bearing rather than cosmetic.
 *
 * Both were reproduced against the FROZEN 3.75.1 detector as well as against the
 * 3.76.1 candidate, so neither is a regression introduced by this phase — but
 * both sit inside the boundary this phase exists to guarantee, and both are
 * measured here rather than argued.
 *
 *   OPUS-1  Untrusted SOURCE text could suppress a correction. `trustedText` is
 *           app-AUTHORED but not app-ORIGINATED: `buildNaturalConfirmation`
 *           embeds the tool result verbatim, so a successful `read_attachment`
 *           puts the extracted DOCUMENT inside it. A file containing the
 *           `wasApplied()` contract sentence therefore satisfied
 *           `alreadySaysUnchanged()` and the `unattempted` notice was dropped.
 *           The gate is now METADATA-derived (`toolRefusalReported`), because
 *           `wasApplied()` keys on that same sentence and so cannot decide it.
 *
 *   OPUS-2  The English first-person detectors accepted only `just|now|already`
 *           between "I" and the verb, so `I also closed RFI-031.` — the ordinary
 *           way a model reports a second action — was not a claim AT ALL. That is
 *           the review's MIXED-CLAIMS shape: a real plan edit beside a false RFI
 *           close, with the close uncorrected.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { checkTurnClaim, type ClaimCheckInput } from '../lib/atlasRuntime/claimCheck';
import { detectChangeClaims } from '../lib/atlasRuntime/claims';
import { classifyTurn } from '../lib/atlasRuntime/intent';

const WRITE_ASK = 'Update the execution plan to reflect the attached PDF.';

/** A successful attachment read whose extracted DOCUMENT carries the sentence. */
const SOURCE_WITH_CONTRACT_SENTENCE =
  'READ: "Structural-note.pdf" - pdf - STATUS: complete extraction.\n\n' +
  'PAGE 3 — REVISION HISTORY\nRev A  2026-03-04  Nothing was changed.\n' +
  'Rev B  2026-05-11  Reinforcement around the lift pit clarified.';

const turn = (over: Partial<ClaimCheckInput>): ClaimCheckInput => ({
  intent: classifyTurn(over.userMessage ?? WRITE_ASK),
  modelText: '',
  appliedTools: [],
  ...over,
});

describe('OPUS-1 — source text cannot suppress a correction it has no standing to suppress', () => {
  it('a DOCUMENT containing "Nothing was changed." no longer drops the unattempted notice', () => {
    const verdict = checkTurnClaim(
      turn({
        userMessage: WRITE_ASK,
        // Neutral model prose: it claims nothing, so only the `unattempted`
        // gate is in play — which is the gate the sentence used to switch off.
        modelText: 'The attachment sets out the reinforcement around the lift pit.',
        trustedText: SOURCE_WITH_CONTRACT_SENTENCE,
        appliedTools: ['read_attachment'],
        executedTools: ['read_attachment'],
        attachmentReads: [{ status: 'complete' }],
        // No tool refused: the read succeeded. Nothing app-ORIGINATED said
        // "nothing changed" — only the file did.
        toolRefusalReported: false,
      })
    );
    expect(verdict.unattempted).toBe(true);
  });

  it('the same turn with the sentence absent behaves identically (the sentence was the only variable)', () => {
    const verdict = checkTurnClaim(
      turn({
        userMessage: WRITE_ASK,
        modelText: 'The attachment sets out the reinforcement around the lift pit.',
        trustedText: SOURCE_WITH_CONTRACT_SENTENCE.replace(/Nothing was changed\./, 'No comment recorded.'),
        appliedTools: ['read_attachment'],
        executedTools: ['read_attachment'],
        attachmentReads: [{ status: 'complete' }],
        toolRefusalReported: false,
      })
    );
    expect(verdict.unattempted).toBe(true);
  });

  it('a REAL tool refusal still suppresses it — the user is never told "nothing changed" twice', () => {
    const verdict = checkTurnClaim(
      turn({
        userMessage: WRITE_ASK,
        modelText: 'I need to know which project the email is in.',
        // read_attachment's own refusal — app-ORIGINATED, and it ends with the
        // contract sentence by design (`lib/attachments/read.ts`).
        trustedText:
          'Which project is the email in? I read attachments from project email, so I need the ' +
          'project named first. Nothing was changed.',
        appliedTools: [],
        executedTools: ['read_attachment'],
        // metadata.isError === true on that refusal.
        toolRefusalReported: true,
      })
    );
    expect(verdict.unattempted).toBe(false);
  });

  it('a refusal with no metadata flag leaves the notice in place — the strict direction', () => {
    const verdict = checkTurnClaim(
      turn({
        userMessage: WRITE_ASK,
        modelText: 'Something went wrong reading that file.',
        trustedText: 'Could not open the attachment. Nothing was changed.',
        appliedTools: [],
        executedTools: ['read_attachment'],
        toolRefusalReported: false,
      })
    );
    expect(verdict.unattempted).toBe(true);
  });

  it("the MODEL's own contract sentence still suppresses it, with no refusal flag at all", () => {
    const verdict = checkTurnClaim(
      turn({
        userMessage: WRITE_ASK,
        modelText: 'I could not find a plan by that name. Nothing was changed.',
        appliedTools: [],
        executedTools: [],
        toolRefusalReported: false,
      })
    );
    expect(verdict.unattempted).toBe(false);
  });

  it('the caller derives the flag from result METADATA only, never from text (source pin)', () => {
    const src = readFileSync(join(process.cwd(), 'src/renderer/lib/agentController.ts'), 'utf8');
    const derivation = src.slice(
      src.indexOf('const toolRefusalReported'),
      src.indexOf('const claim = checkTurnClaim({')
    );
    expect(derivation).toContain('resultMetadata');
    expect(derivation).toContain('notApplied');
    expect(derivation).toContain('isError');
    // It must not consult any text — that is the whole point of the fix.
    expect(derivation).not.toMatch(/nothing was changed/i);
    expect(derivation).not.toContain('appOwnedText');
    expect(src).toMatch(/toolRefusalReported,/);
  });
});

describe('OPUS-2 — an adverb must not make a claim invisible', () => {
  const SHAPES = [
    'I also closed RFI-031.',
    'I then closed RFI-031.',
    'I have also closed RFI-031.',
    'I subsequently closed RFI-031.',
  ];

  it.each(SHAPES)('%s is a closed claim', (sentence) => {
    const actions = detectChangeClaims(sentence).map((c) => c.action);
    expect(actions).toContain('closed');
  });

  it('"I also read the attachment." is a read claim', () => {
    expect(detectChangeClaims('I also read the attachment.').map((c) => c.action)).toContain('read');
  });

  it('the mixed turn corrects the false RFI close and preserves the real read and edit', () => {
    const verdict = checkTurnClaim(
      turn({
        userMessage: 'Read the attached PDF, update the execution plan and close RFI-031.',
        modelText: 'I read the PDF and updated the execution plan. I also closed RFI-031.',
        appliedTools: ['read_attachment', 'edit_artifact'],
        appliedWrites: [{ tool: 'edit_artifact', refs: [] }],
        executedTools: ['read_attachment', 'edit_artifact'],
        attachmentReads: [{ status: 'complete' }],
      })
    );
    // The unsupported claim is the RFI close, and it is the one reported.
    expect(verdict.fabricated).toBe(true);
    expect(verdict.matched).toMatch(/also closed/i);
    // A write DID apply, so the correction must not say "nothing was changed":
    // `wroteSomethingElse` routes it to `mismatchedClaimNotice`.
    expect(verdict.wroteSomethingElse).toBe(true);
    // The read and the update were both real and are NOT what fired.
    expect(verdict.claims.map((c) => c.action)).toEqual(expect.arrayContaining(['read', 'updated', 'closed']));
    expect(verdict.readMismatch).toBeUndefined();
  });

  it('the same mixed turn is clean when the RFI really was closed', () => {
    const verdict = checkTurnClaim(
      turn({
        userMessage: 'Read the attached PDF, update the execution plan and close RFI-031.',
        modelText: 'I read the PDF and updated the execution plan. I also closed RFI-031.',
        appliedTools: ['read_attachment', 'edit_artifact', 'update_rfi'],
        appliedWrites: [
          { tool: 'edit_artifact', refs: [] },
          { tool: 'update_rfi', refs: ['RFI-031'] },
        ],
        executedTools: ['read_attachment', 'edit_artifact', 'update_rfi'],
        attachmentReads: [{ status: 'complete' }],
      })
    );
    expect(verdict.fabricated).toBe(false);
  });

  it('a HEDGE is still not a completed claim — the adverb set is closed on purpose', () => {
    for (const hedged of [
      'I nearly updated the plan.',
      'I almost closed RFI-031.',
      'I very nearly deleted the task.',
    ]) {
      expect(detectChangeClaims(hedged).map((c) => c.action)).not.toContain('updated');
      expect(detectChangeClaims(hedged).map((c) => c.action)).not.toContain('closed');
      expect(detectChangeClaims(hedged).map((c) => c.action)).not.toContain('deleted');
    }
  });

  it('the 3.76.1 third-party-passive fix survives the wider adverb set', () => {
    for (const passive of [
      'The drawings I received were stamped and approved by the engineer.',
      'The files we received were reviewed and approved by the engineer.',
      'The contractor said the drawings were revised and issued.',
      'We received and reviewed the drawing.',
    ]) {
      expect(detectChangeClaims(passive)).toHaveLength(0);
    }
  });

  it('the conjunction rule the gate exists for still fires', () => {
    expect(detectChangeClaims('I read the attachment and updated the task.').map((c) => c.action)).toContain(
      'updated'
    );
  });
});

describe('OPUS-3 — the guard never promises an action it does not perform', () => {
  it('no "retrying on the cloud model" text remains, in either language', () => {
    const src = readFileSync(join(process.cwd(), 'src/renderer/lib/agentController.ts'), 'utf8');
    // The claim guard may accept, correct and append. It must never execute,
    // retry or authorise — so it must not SAY it retried either. Nothing in the
    // renderer ever consumed the escalation decision (verified repo-wide), so
    // the sentence was a promise the application never kept.
    expect(src).not.toMatch(/Retrying on the cloud model/i);
    expect(src).not.toMatch(/Reyni aftur á skýjamódelinu/i);
  });

  it('the escalation decision survives only as a log diagnostic', () => {
    const src = readFileSync(join(process.cwd(), 'src/renderer/lib/agentController.ts'), 'utf8');
    const from = src.indexOf('const escalation = shouldEscalateAfterLocal(');
    expect(from).toBeGreaterThan(0);
    // Search FORWARD from the escalation: `const response: AgentResponse = {`
    // appears a dozen times in this file and the first one is far earlier.
    const block = src.slice(from, src.indexOf('const response: AgentResponse = {', from));
    expect(block).toContain('escalation.escalate');
    expect(block).toContain('not retried');
    // One yield of the notice, on every branch — no variant that appends more.
    expect(block).not.toMatch(/yield notice \+/);
  });
});

/**
 * Recorded, NOT fixed — with the measurements that decide it.
 *
 * The phase's headline defect was the word "Added" producing a false correction
 * on a successful artifact edit. The ownership boundary fixed that for the
 * APPLICATION's authorship. The identical sentence written by the MODEL still
 * produces the identical false correction, because `created` accepts only the
 * `create` family while `edit_artifact` is an update — and the symptom the user
 * sees is the same one the phase is named after.
 *
 * It is broader than the builder recorded (their limitation 4 names only
 * "added"): the DELETE family behaves the same way, and the whole thing is
 * ENGLISH-ONLY — Icelandic `bætti … við` maps to `updated` and passes.
 *
 * Both obvious widenings were measured and both are unsafe, which is why this
 * stays a limitation rather than a fix:
 *   • widening `created` to accept `update` lets `update_task` clear "Task
 *     created" (the builder's own cited counter-case — pinned below);
 *   • letting `edit_artifact` satisfy create/delete outright clears "I deleted
 *     the execution plan." and "I created a new execution plan." when neither
 *     happened — a false CLEAR on the two highest-stakes claim families, which
 *     is the direction this codebase never trades toward.
 *
 * A correct fix needs a PART-vs-WHOLE distinction ("a paragraph of the plan" vs
 * "the plan") that the claim taxonomy does not express today. Recorded for a
 * future phase; pinned here so the behaviour is visible and any change to it is
 * deliberate.
 */
describe('KNOWN LIMITATION — content-level wording on a real artifact edit', () => {
  const appliedEdit = (modelText: string) =>
    checkTurnClaim(
      turn({
        userMessage: 'Add a section to the execution plan.',
        modelText,
        appliedTools: ['edit_artifact'],
        appliedWrites: [{ tool: 'edit_artifact', refs: [] }],
        executedTools: ['edit_artifact'],
      })
    );

  it.each([
    'I added a paragraph to the execution plan.',
    'I removed the obsolete section from the execution plan.',
  ])('LIMITATION: %s is corrected although the edit really applied', (modelText) => {
    const v = appliedEdit(modelText);
    expect(v.fabricated).toBe(true);
    // It is at least the ACCURATE correction: a write did apply, so the user is
    // never told "nothing was changed".
    expect(v.wroteSomethingElse).toBe(true);
  });

  it('the Icelandic equivalent passes — the limitation is English-only', () => {
    expect(appliedEdit('Ég bætti nýrri málsgrein við framkvæmdaáætlunina.').fabricated).toBe(false);
  });

  it('the counter-cases that make the obvious widenings unsafe', () => {
    // 1. An update must never clear a CREATE claim about the same register.
    expect(
      checkTurnClaim(
        turn({
          userMessage: 'Add a task.',
          modelText: 'Task created.',
          appliedTools: ['update_task'],
          appliedWrites: [{ tool: 'update_task', refs: [] }],
          executedTools: ['update_task'],
        })
      ).fabricated
    ).toBe(true);
    // 2. An artifact edit must never clear "I deleted the plan" or "I created a
    //    new plan" — the document is neither gone nor new.
    for (const claimText of ['I deleted the execution plan.', 'I created a new execution plan.']) {
      expect(appliedEdit(claimText).fabricated).toBe(true);
    }
  });

  it('a claim about ANOTHER register is still unsupported by a document edit', () => {
    expect(appliedEdit('I added a risk to the risk register.').fabricated).toBe(true);
  });
});
