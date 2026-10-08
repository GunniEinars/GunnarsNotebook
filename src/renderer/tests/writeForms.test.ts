/**
 * POSITIVE write forms — bounded Icelandic surface-form recognition.
 *
 * This is the recognition half of the v3.79.23 Commit 2a homograph correction.
 * It proves the positive grammar accepts the imperative/infinitive/framed forms
 * a PM types and REJECTS the noun/adjective/participle homographs the old broad
 * stem matcher accepted — with explicit NON-VACUITY (the old matcher really did
 * match the noun, so the new rejection is not passing for the wrong reason).
 *
 * No authority, no executor and no permission is exercised here; those live in
 * `writeLanguageCharacterization.test.ts`.
 */

import { describe, it, expect } from 'vitest';
import {
  WRITE_FORM_LEMMAS,
  REQUEST_FRAMES,
  findPositiveWriteCommands,
  hasPositiveWriteCommand,
} from '../lib/atlasRuntime/writeForms';
import { ICELANDIC_WRITE_STEMS, findWriteOccurrences } from '../lib/atlasRuntime/writeLanguage';

/** The OLD broad stem matcher — the discovery pattern that accepted the nouns. */
const OLD_STEM_MATCHER = new RegExp(`(?<!\\p{L})(?:${ICELANDIC_WRITE_STEMS})\\p{L}*`, 'iu');

describe('writeForms — the accepted per-lemma vocabulary', () => {
  it('every lemma carries bounded metadata and lowercased unique forms', () => {
    expect(WRITE_FORM_LEMMAS.length).toBeGreaterThan(0);
    for (const lemma of WRITE_FORM_LEMMAS) {
      expect(lemma.lemma, 'lemma').toBe(lemma.lemma.toLowerCase());
      expect(lemma.occurrenceStems.length, `${lemma.lemma} occurrenceStems`).toBeGreaterThan(0);
      expect(lemma.writeOperations.length, `${lemma.lemma} writeOperations`).toBeGreaterThan(0);
      const forms = [
        ...lemma.imperatives,
        ...lemma.infinitives,
        ...lemma.finiteRequestForms,
        ...(lemma.supines ?? []),
      ];
      expect(forms.length, `${lemma.lemma} forms`).toBeGreaterThan(0);
      for (const f of forms) {
        expect(f, `${lemma.lemma} form "${f}" lowercased`).toBe(f.toLowerCase());
        // The rule the module exists for: no acceptance depends on a `\p{L}*`
        // stem; every accepted form is a whole, explicit surface string.
        expect(f).not.toContain('*');
      }
      // Within each form list every surface is unique (a bare imperative may
      // legitimately also be an infinitive, so it appears in both lists).
      for (const list of [lemma.imperatives, lemma.infinitives, lemma.finiteRequestForms, lemma.supines ?? []]) {
        expect(new Set(list).size, `${lemma.lemma} form list unique`).toBe(list.length);
      }
    }
  });

  it('exposes at least one governing request frame', () => {
    expect(REQUEST_FRAMES.length).toBeGreaterThan(0);
  });
});

// ── Expected WRITE — every one must carry a positive command ─────────────────

describe('positive forms — genuine Icelandic writes are accepted', () => {
  it.each([
    'Skráðu nýtt RFI.',
    'Skrá athugasemd við málið.',
    'Skráið breytinguna.',
    'Uppfærðu skjalið.',
    'Vistaðu skjalið.',
    'Breyttu stöðunni.',
    'Bætið við nýrri línu.',
    'Merkið atriðið sem lokið.',
    'Tengdu RFI-002 við skjalið.',
    'Færðu kaflann upp.',
    'Ég vil að þú skráir þetta.',
    'Geturðu skráð þetta?',
    'Er hægt að skrá þetta?',
    'Skrá Jón sem ábyrgðarmann.',
    'Geturðu skráð Jón?',
    'Merktu atriðið sem lokið.',
    'Bættu við nýrri línu.',
    'Vinsamlegast skráðu þetta.',
    'Hakaðu við að þessu sé lokið',
    // An address prefix ("Project: instruction") before the imperative.
    "Í G9 - Ölgerðin: breyttu forgangi á verkefninu V02 - Ákveða hvað verður um hlutinn merktan Can við op 1 í high.",
  ])('accepts: %s', (message) => {
    expect(hasPositiveWriteCommand(message), message).toBe(true);
    expect(findPositiveWriteCommands(message).length, message).toBeGreaterThan(0);
  });
});

// ── Expected NON-WRITE — homographs must NOT carry a positive command ────────

describe('positive forms — noun/adjective homographs are rejected', () => {
  it.each([
    'Sýndu mér skrána.',
    'Hvað stendur í skránni?',
    'Sýndu mér færsluna.',
    'Hvaða færsla er nýjust?',
    'Sýndu mér merkinguna.',
    'Hvaða merki er á teikningunni?',
    'Sýndu mér uppfært skjal.',
    'Hvar er uppfærða skjalið?',
    'Merkið er rautt.',
    'Sýndu mér merkið.',
    'Hver er skráður á verkþáttinn?',
    'Er RFI-002 skráð?',
    'Er RFI-004 skráð?',
  ])('rejects: %s', (message) => {
    expect(hasPositiveWriteCommand(message), message).toBe(false);
  });

  it('reports the accepted evidence (lemma, admission, frame) for a framed request', () => {
    const matches = findPositiveWriteCommands('Geturðu skráð þetta?');
    expect(matches.length).toBe(1);
    expect(matches[0].lemma).toBe('skrá');
    expect(matches[0].surface.toLowerCase()).toBe('skráð');
    expect(matches[0].admission).toBe('request_frame');
  });

  it('reports command position for an imperative', () => {
    const matches = findPositiveWriteCommands('Skráðu nýtt RFI.');
    expect(matches.length).toBe(1);
    expect(matches[0].admission).toBe('command_position');
    expect(matches[0].operations).toContain('create');
  });
});

// ── NON-VACUITY — the old matcher DID match the noun ─────────────────────────

describe('non-vacuity — old stem matcher vs new positive grammar', () => {
  it('(1) the old stem matcher positively matched the noun "skrána"', () => {
    const occ = findWriteOccurrences('Sýndu mér skrána.', [OLD_STEM_MATCHER]);
    expect(occ.some((o) => o.text.toLowerCase() === 'skrána')).toBe(true);
  });

  it('(1b) and the noun "færslu" / the adjective "uppfært" / the noun "merki"', () => {
    for (const [message, token] of [
      ['Sýndu mér færsluna.', 'færsluna'],
      ['Sýndu mér uppfært skjal.', 'uppfært'],
      ['Hvaða merki er á teikningunni?', 'merki'],
    ] as const) {
      const occ = findWriteOccurrences(message, [OLD_STEM_MATCHER]);
      expect(occ.some((o) => o.text.toLowerCase() === token), token).toBe(true);
    }
  });

  it('(2) the new positive grammar rejects "skrána"', () => {
    expect(hasPositiveWriteCommand('Sýndu mér skrána.')).toBe(false);
  });

  it('(3) the new positive grammar accepts "Skráðu"', () => {
    expect(hasPositiveWriteCommand('Skráðu nýtt RFI.')).toBe(true);
  });

  it('(4) the exact word "merkið" is not automatically a command', () => {
    expect(findPositiveWriteCommands('Sýndu mér merkið.')).toHaveLength(0);
  });

  it('(5) an imperative sentence using "Merkið" is accepted', () => {
    expect(hasPositiveWriteCommand('Merkið atriðið sem lokið.')).toBe(true);
  });

  it('(6) the copula/state form using "Merkið" is rejected', () => {
    expect(hasPositiveWriteCommand('Merkið er rautt.')).toBe(false);
  });

  it('(7) "Geturðu skráð" is accepted', () => {
    expect(hasPositiveWriteCommand('Geturðu skráð þetta?')).toBe(true);
  });

  it('(8) "Er RFI skráð" is rejected', () => {
    expect(hasPositiveWriteCommand('Er RFI-004 skráð?')).toBe(false);
  });
});

// ── Purity — recognition only, no policy or executor ─────────────────────────

describe('writeForms is a pure recognition module', () => {
  it('imports no executor, envelope, claim or IPC surface', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const src = readFileSync(join(process.cwd(), 'src/renderer/lib/atlasRuntime/writeForms.ts'), 'utf8');
    for (const forbidden of ['toolExecutor', 'writeEnvelope', 'claimCheck', 'tauriAdapter', "from './ipc'", "from '../ipc'"]) {
      expect(src.includes(forbidden), forbidden).toBe(false);
    }
  });
});
