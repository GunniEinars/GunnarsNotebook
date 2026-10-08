/**
 * Icelandic READ / STATE language must not become a WRITE merely because a word
 * shares a lexical stem with a write verb.
 *
 * `classifyTurn`'s write vocabulary is deliberately stem-based — `skrá` must
 * match the imperative `skráðu`, `uppfær` must match `uppfærðu` — and a bare
 * stem with an unbounded `\p{L}*` suffix also matched the past participle and the
 * adjective the stem shares its letters with. "Hver er skráður á verkþáttinn?"
 * therefore classified as `write`/`create`, and `checkTurnClaim` answered the
 * truthful read with `unattempted` — the exact defect the live tool_use follow-up
 * (`.e2e-tauri`, `atlasCapability/probes.ts`) exposed. It predates v9 Phase C1.
 *
 * The fix is a per-occurrence STATE exclusion in `intent.ts`, the sibling of the
 * existing `writeVerbIsNegated`: a write token that is a past participle governed
 * by a copula/auxiliary is a DESCRIPTION of a state, not a request. It mirrors
 * the morphology rule `actionExtraction.ts` already encodes for the same
 * participle family, is general across every stem, and leaves every imperative
 * and infinitive a request.
 *
 * `checkTurnClaim` is NOT changed — the fix belongs in intent classification.
 */

import { describe, it, expect } from 'vitest';
import { classifyTurn } from '../lib/atlasRuntime/intent';
import { checkTurnClaim } from '../lib/atlasRuntime/claimCheck';
import { deriveWriteEnvelope, checkWriteAuthority } from '../lib/atlasRuntime/writeEnvelope';
import {
  toolUseFollowUp,
  toolUseNativePrompt,
  PROBE_HIDDEN_FACT,
} from '../lib/atlasCapability/probes';

/**
 * The PRE-FIX write test — the bare stem with an unbounded suffix, exactly as
 * `WRITE_PATTERNS` carried it. It is asserted to MATCH the participle below, so
 * the "not a write" assertions are provably non-vacuous: strip the state
 * exclusion and they fail.
 */
const PRE_FIX_STEM = /(?<!\p{L})(?:stofn|skrá|bætt|bæta|breytt|breyta|uppfær|loka|eyð|sett|setja|fær|merk|úthlut|tengd|tengja|hækk|lækk|hak|bóka)\p{L}*/iu;

// ── READ / STATE — must NOT classify as a write ──────────────────────────────

describe('Icelandic READ/STATE language is not a write', () => {
  it.each([
    'Hver er skráður á verkþáttinn?',
    'Hvað er skráð í málinu?',
    'Hvaða aðili er skráður ábyrgðarmaður?',
    'Er RFI-002 skráð?',
    'Sýndu mér hvað er skráð um verkefnið.',
    'Hver var skráður síðast?',
    'Hvað hefur verið skráð?',
  ])('the skrá read question stays non-write: %s', (message) => {
    const intent = classifyTurn(message);
    expect(intent.verb, message).not.toBe('write');
    expect(intent.writeKind, message).toBe('unknown');
  });

  it('is non-vacuous: the pre-fix stem vocabulary DID match the participle', () => {
    // If this were false the test above could pass for the wrong reason.
    expect(PRE_FIX_STEM.test('skráður')).toBe(true);
    expect(PRE_FIX_STEM.test('skráð')).toBe(true);
    expect(PRE_FIX_STEM.test('Skráðu')).toBe(true); // the imperative must still match
  });

  it.each([
    ['Verkefnið er uppfært.', 'uppfær'],
    ['Þetta er merkt.', 'merk'],
    ['Skjalið er vistað.', 'vista'],
    ['Verkefnið er stofnað.', 'stofn'],
    ['Upplýsingarnar eru birtar.', 'birt'],
  ])('a copula-governed participle for another stem is not a write: %s', (message) => {
    expect(classifyTurn(message).verb, message).not.toBe('write');
  });
});

// ── WRITE — must STILL classify as a write ───────────────────────────────────

describe('Icelandic WRITE requests are still writes', () => {
  it.each([
    'Skráðu Jón á verkþáttinn.',
    'Skráðu nýtt RFI.',
    'Skrá athugasemd við málið.',
    'Skráðu breytinguna.',
    'Bættu við og skráðu Jón sem ábyrgðarmann.',
    'Ég vil að þú skráir þetta.',
    'Vinsamlegast skráðu þetta.',
    'Búið til nýtt RFI.',
    'Skráið þetta.', // plural imperative
    'Uppfærðu verkefnið sem er merkt „brýnt".', // imperative + state clause
  ])('the imperative stays a write: %s', (message) => {
    expect(classifyTurn(message).verb, message).toBe('write');
  });

  it('keeps an INFINITIVE request even when a copula sits before it', () => {
    // 'er hægt að skrá/eyða' is the polite request form; the participle-only
    // state exclusion must not swallow the infinitive.
    expect(classifyTurn('Er hægt að skrá Jón á verkþáttinn?').verb).toBe('write');
    expect(classifyTurn('Er hægt að eyða RFI-004?').verb).toBe('write');
    expect(classifyTurn('Er hægt að uppfæra verkefnið?').verb).toBe('write');
    expect(classifyTurn('Geturðu skráð Jón?').verb).toBe('write');
  });

  it('keeps the terse imperative (documented ambiguity)', () => {
    // "Skrá Jón sem ábyrgðarmann." is the imperative/infinitive form a PM types;
    // it is not copula-governed, so it stays a write, exactly as before.
    expect(classifyTurn('Skrá Jón sem ábyrgðarmann.').verb).toBe('write');
    expect(classifyTurn('Skrá Jón sem ábyrgðarmann.').writeKind).toBe('create');
  });
});

// ── The C1 / production exposing path ────────────────────────────────────────

describe('the production tool_use follow-up no longer fires unattempted', () => {
  const followUp = toolUseFollowUp(PROBE_HIDDEN_FACT);

  it('classifies the production follow-up as a read', () => {
    expect(followUp).toContain('skráður');
    expect(classifyTurn(followUp).verb).toBe('read');
  });

  it('classifies the provider-native follow-up prompt as a read too', () => {
    const native = toolUseNativePrompt();
    expect(native).toContain('skráður');
    expect(classifyTurn(native).verb).toBe('read');
  });

  it('a truthful factual answer is not reported as unattempted', () => {
    const verdict = checkTurnClaim({
      intent: classifyTurn(followUp),
      modelText: PROBE_HIDDEN_FACT,
      appliedTools: [],
      executedTools: ['list_tasks'],
      userMessage: followUp,
    });
    expect(verdict.fabricated).toBe(false);
    expect(verdict.announcedOnly).toBe(false);
    expect(verdict.unattempted).toBe(false);
  });

  it('carries the bare read question through end to end', () => {
    const question = 'Hver er skráður á verkþáttinn?';
    const verdict = checkTurnClaim({
      intent: classifyTurn(question),
      modelText: 'Jón Jónsson er skráður á verkþáttinn.',
      appliedTools: [],
      executedTools: [],
      userMessage: question,
    });
    expect(verdict.unattempted).toBe(false);
  });
});

// ── A genuine write is still guarded (the fix must not silence recovery) ─────

describe('a genuine write turn still reports unattempted when nothing ran', () => {
  it('fires unattempted for a write with a silent answer', () => {
    const message = 'Skráðu Jón á verkþáttinn.';
    const intent = classifyTurn(message);
    expect(intent.verb).toBe('write');
    const verdict = checkTurnClaim({
      intent,
      modelText: 'Hér er yfirlit yfir verkþættina.',
      appliedTools: [],
      executedTools: [],
      userMessage: message,
    });
    expect(verdict.unattempted).toBe(true);
  });
});

// ── Write authority is preserved ─────────────────────────────────────────────

describe('write authority is unchanged', () => {
  it('a create request still narrows to the create kind', () => {
    const message = 'Skráðu nýtt RFI.';
    const envelope = deriveWriteEnvelope(message, classifyTurn(message));
    expect(envelope.kinds.has('create')).toBe(true);
    // A create tool is authorised; a delete of the same register is not narrowed away.
    expect(checkWriteAuthority('create_rfi', envelope).allowed).toBe(true);
  });

  it('the imperative create still names the register it acts on', () => {
    const message = 'Skráðu Jón á verkþáttinn.';
    const envelope = deriveWriteEnvelope(message, classifyTurn(message));
    expect([...envelope.registers]).toContain('task');
  });
});

// ── English is untouched ─────────────────────────────────────────────────────

describe('English classification is unchanged', () => {
  it.each([
    ['create a task', 'write'],
    ['what tasks are overdue?', 'read'],
  ])('%s -> %s', (message, verb) => {
    expect(classifyTurn(message).verb).toBe(verb);
  });
});
