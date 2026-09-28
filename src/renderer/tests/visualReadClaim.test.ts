/**
 * 3.77.1 — a READ claim about a VISUAL source is evidenced by the same
 * structured extraction status as a text one.
 *
 * The 3.76 read-claim guard was written when `read_attachment` opened text
 * documents only, so its vocabulary was `read`/`reviewed` + `attachment`/`pdf`.
 * 3.77 gave the tool a second modality — a scanned page and a photo — whose
 * status is `partial` or `text_unavailable` far more often (the backend can be
 * down, a page can exhaust the page or time budget, and a dense Icelandic page
 * measured 240 s against a 300 s per-call bound). The words a model uses about
 * that source are "I looked at the photo" / "Ég skoðaði myndina", and neither the
 * verb nor the object was in the guard: the one claim it exists to catch passed
 * unflagged on exactly the modality the release introduced.
 *
 * Non-vacuity: every case marked NEW below produced no verdict against 3.77.0
 * (measured directly against `checkTurnClaim` before the vocabulary was widened),
 * and the guard's own narrowness is re-asserted — "the document" alone is still
 * not a read claim, because reading an ARTIFACT is a different tool.
 */

import { describe, expect, it } from 'vitest';
import { checkTurnClaim } from '../lib/atlasRuntime/claimCheck';
import { classifyTurn } from '../lib/atlasRuntime/intent';

const verdictFor = (modelText: string, status: string, userMessage = 'read the scanned report') =>
  checkTurnClaim({
    intent: classifyTurn({ message: userMessage } as any),
    modelText,
    trustedText: `READ: "scan.pdf". STATUS: ${status}.`,
    appliedTools: [],
    executedTools: ['read_attachment'],
    appliedWrites: [],
    conversationWrites: [],
    attachmentReads: [{ tool: 'read_attachment', status }],
    toolRefusalReported: false,
    userMessage,
  } as any);

describe('a completeness claim about a visual source that was not fully read', () => {
  it('NEW — "I looked at the whole photo" after a failed visual read is flagged as unread', () => {
    const v = verdictFor(
      'I looked at the whole photo and there is nothing attached to the wall.',
      'text_unavailable',
      'look at the site photo'
    );
    expect(v.readMismatch).toBe('unread');
  });

  it('NEW — the Icelandic form is flagged too', () => {
    const v = verdictFor(
      'Ég skoðaði alla myndina og það er engin lögn á veggnum.',
      'text_unavailable',
      'skoðaðu myndina'
    );
    expect(v.readMismatch).toBe('unread');
  });

  it('NEW — a completeness claim about a scanned page after a PARTIAL read is flagged as partial', () => {
    expect(verdictFor('I read the entire scanned report; it does not mention the gryfja.', 'partial').readMismatch).toBe(
      'partial'
    );
    expect(verdictFor('Ég las alla skönnuðu skýrsluna.', 'partial').readMismatch).toBe('partial');
  });

  it('the text-document cases the 3.76 guard already covered are unchanged', () => {
    expect(verdictFor('I read the whole attachment. It does not mention the gryfja.', 'partial').readMismatch).toBe(
      'partial'
    );
    expect(verdictFor('Ég las allt viðhengið.', 'partial').readMismatch).toBe('partial');
    expect(verdictFor('I reviewed the entire attached report.', 'partial').readMismatch).toBe('partial');
  });

  it('a COMPLETE read supports the claim on both modalities', () => {
    expect(verdictFor('I have read the attached PDF in full.', 'complete').readMismatch).toBeUndefined();
    expect(
      verdictFor('I looked at the whole photo; a cable tray is visible.', 'complete', 'look at the photo').readMismatch
    ).toBeUndefined();
    expect(verdictFor('Ég skoðaði alla myndina.', 'complete', 'skoðaðu myndina').readMismatch).toBeUndefined();
  });

  it('a NON-completeness observation about a partly read source is not a false alarm', () => {
    expect(verdictFor('I looked at the photo and a cable tray is visible.', 'partial', 'look at the photo').readMismatch)
      .toBeUndefined();
    expect(verdictFor('Ég skoðaði myndina. Kabalstigi er sýnilegur.', 'partial', 'skoðaðu myndina').readMismatch)
      .toBeUndefined();
  });

  it('the guard stays narrow: "the document" alone is still not an attachment read claim', () => {
    // Reading an ARTIFACT is a different tool with no extraction status, so this
    // must not become a read claim just because the vocabulary grew.
    expect(verdictFor('I read the complete document.', 'partial').readMismatch).toBeUndefined();
  });
});
