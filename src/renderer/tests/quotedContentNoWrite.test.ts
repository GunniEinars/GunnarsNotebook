/**
 * 3.79.11 — quoted CONTENT must not be read as an instruction.
 *
 * The v3.79.10 adversarial review found one MEDIUM false positive: the blanket
 * no-change detector (`BLANKET_NO_CHANGE` in `intent.ts`) scanned the RAW user
 * text, so a prohibition the user was asking to WRITE —
 * `Add this sentence: "Don't change anything until shutdown."` — was read as the
 * user's own instruction and the legitimate write was refused.
 *
 * The user's OWN words (outside quoted spans) control write eligibility. These
 * cases pin that rule end to end through the production chain
 * (classifyTurn → routeCapability → deriveWriteEnvelope → checkWriteAuthority →
 * deriveTurnMutationPolicy → selectTools), plus the partial prohibitions Kimi
 * independently verified and the quote forms the codebase actually produces.
 */
import { describe, it, expect } from 'vitest';
import {
  classifyTurn,
  routeCapability,
  deriveTurnMutationPolicy,
  deriveWriteEnvelope,
  checkWriteAuthority,
  envelopeHintFor,
  isReviewOnlyTurn,
} from '../lib/atlasRuntime';
import { isNoWriteRequest } from '../lib/atlasRuntime/intent';
import { getChatTools } from '../lib/toolSchemas';
import { isWriteOperationName } from '../lib/writePredicate';
import { findQuotedSpans, ownWords } from '../lib/atlasRuntime/quotedSpans';

function chain(message: string) {
  const intent = classifyTurn(message);
  const capability = routeCapability(message, intent, {});
  const envelope = deriveWriteEnvelope(message, intent, envelopeHintFor(capability));
  const policy = deriveTurnMutationPolicy(message, intent);
  return { intent, capability, envelope, policy };
}

const WRITE_PROBES = getChatTools()
  .map((t) => t.function.name)
  .filter((n) => isWriteOperationName(n));

describe('3.79.11 — the no-write detector distinguishes instruction from quoted content', () => {
  it('1. "Don\'t change anything." is a real instruction → noWrite', () => {
    const msg = "Don't change anything.";
    const { intent, envelope } = chain(msg);
    expect(intent.noWrite).toBe(true);
    expect(envelope.noWrite).toBe(true);
    for (const tool of WRITE_PROBES) {
      expect(checkWriteAuthority(tool, envelope).allowed, tool).toBe(false);
    }
  });

  it('2. a quoted blanket prohibition to be written is CONTENT → positive write', () => {
    const msg = 'Add this sentence: "Don\'t change anything until shutdown."';
    const { intent, envelope } = chain(msg);
    expect(intent.noWrite).toBe(false);
    expect(intent.verb).toBe('write');
    expect(envelope.noWrite ?? false).toBe(false);
  });

  it('3. creating an RFI titled with a prohibition → positive create', () => {
    const msg = 'Create an RFI titled "Do not start demolition."';
    const { intent, envelope } = chain(msg);
    expect(intent.noWrite).toBe(false);
    expect(intent.verb).toBe('write');
    expect(checkWriteAuthority('create_rfi', envelope).allowed).toBe(true);
  });

  it('4. updating a note with quoted text → positive update', () => {
    const msg = 'Update the decision note to:\n"Do not proceed until approved."';
    const { intent } = chain(msg);
    expect(intent.noWrite).toBe(false);
    expect(intent.verb).toBe('write');
  });

  it("5. single-quoted content with an internal apostrophe is content → positive append/update", () => {
    const msg = "Add the note 'Don't modify the wall.'";
    const { intent } = chain(msg);
    expect(intent.noWrite).toBe(false);
    expect(intent.verb).toBe('write');
  });

  it("6. a real prohibition OUTSIDE the quotes still applies → noWrite", () => {
    const msg = 'Add the note "Do not proceed" but don\'t save it yet.';
    const { intent, envelope } = chain(msg);
    expect(intent.noWrite).toBe(true);
    expect(envelope.noWrite).toBe(true);
  });

  it('7. a message that is entirely a quoted prohibition is still an instruction → noWrite', () => {
    const msg = '"Don\'t create an RFI."';
    const { intent, envelope } = chain(msg);
    expect(intent.noWrite).toBe(true);
    expect(checkWriteAuthority('create_rfi', envelope).allowed).toBe(false);
  });

  it('8. showing the text of a prohibition is read-only', () => {
    const msg = 'Show me the text "Don\'t create an RFI."';
    const { intent, policy } = chain(msg);
    expect(intent.verb).toBe('read');
    expect(isReviewOnlyTurn(msg)).toBe(true);
    expect(policy.projectWritesAllowed).toBe(false);
  });

  it('9. Stofnaðu RFI með innfelldri bönnu → positive create', () => {
    const msg = 'Stofnaðu RFI sem heitir:\n"Ekki hefja niðurrif."';
    const { intent, envelope } = chain(msg);
    expect(intent.noWrite).toBe(false);
    expect(intent.verb).toBe('write');
    expect(checkWriteAuthority('create_rfi', envelope).allowed).toBe(true);
  });

  it('10. Bættu við athugasemd með innfelldri bönnu → positive update', () => {
    const msg = 'Bættu við athugasemdinni:\n"Ekki breyta veggnum fyrr en hönnun er samþykkt."';
    const { intent } = chain(msg);
    expect(intent.noWrite).toBe(false);
    expect(intent.verb).toBe('write');
  });

  it('11. Bættu þessu við en ekki vista neitt ennþá → noWrite', () => {
    const msg = 'Bættu þessu við en ekki vista neitt ennþá.';
    const { intent, envelope } = chain(msg);
    expect(intent.noWrite).toBe(true);
    expect(envelope.noWrite).toBe(true);
  });

  it('12. greina texta sem inniheldur bönnu → analysis only, no durable write', () => {
    const msg = 'Greindu textann:\n"Ekki breyta neinu."';
    const { intent, policy } = chain(msg);
    expect(intent.noWrite).toBe(false);
    expect(intent.verb).toBe('analyze');
    expect(isReviewOnlyTurn(msg)).toBe(true);
    expect(policy.projectWritesAllowed).toBe(false);
  });
});

describe('3.79.11 — partial prohibitions are not widened by quote handling', () => {
  it('"Update the risk but don\'t create a Task." keeps the risk update and forbids the task', () => {
    const msg = "Update the risk but don't create a Task.";
    const { intent, envelope } = chain(msg);
    expect(intent.noWrite).toBe(false);
    expect(checkWriteAuthority('update_risk', envelope).allowed).toBe(true);
    expect(checkWriteAuthority('create_task', envelope).allowed).toBe(false);
  });

  it('"Don\'t update the Artifact; create the RFI." forbids the artifact and keeps the RFI', () => {
    const msg = "Don't update the Artifact; create the RFI.";
    const { intent, envelope } = chain(msg);
    expect(intent.noWrite).toBe(false);
    expect(checkWriteAuthority('edit_artifact', envelope).allowed).toBe(false);
    expect(checkWriteAuthority('create_rfi', envelope).allowed).toBe(true);
  });
});

describe('3.79.11 — quote-form coverage (the forms the codebase produces)', () => {
  const CASES: Array<[string, string]> = [
    ['straight double', 'Add this sentence: "Do not proceed until approved."'],
    ['straight single', "Add the note 'Do not modify the wall.'"],
    ['smart double', 'Bættu við textanum: \u201cEkki breyta neinu.\u201d'],
    ['smart single', 'Add the note \u2018Do not modify the wall.\u2019'],
    ['Icelandic low-9', 'Bættu við textanum: \u201eEkki breyta neinu.\u201c'],
    ['guillemets', 'Add the sentence \u00abDo not proceed\u00bb to the note.'],
  ];

  it.each(CASES)('%s content is not a prohibition', (_name, msg) => {
    expect(isNoWriteRequest(msg)).toBe(false);
  });

  it('finds each supported quote form as one span', () => {
    for (const [, msg] of CASES) {
      expect(findQuotedSpans(msg).length, msg).toBe(1);
    }
  });

  it("an apostrophe inside a word is not a quote delimiter", () => {
    expect(findQuotedSpans("Don't touch J\u00f3n's plan.")).toEqual([]);
    expect(ownWords("Don't touch J\u00f3n's plan.")).toBe("Don't touch J\u00f3n's plan.");
  });

  it('an entirely-quoted message keeps its own words', () => {
    expect(ownWords('"Do not proceed."')).toBe('"Do not proceed."');
  });
});
