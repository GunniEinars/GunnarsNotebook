/**
 * PHASE 3C — the serializer boundary, tested directly.
 *
 * The integration corpus (`evidenceBoundary.test.ts`) proves the REAL pipeline
 * end to end. This file proves the encoding contract itself, one rule at a
 * time, with expected outputs authored from the contract — and pins the two
 * structural properties the integration tests depend on:
 *
 *   • every `[` in an encoded value is preceded by the escape character, so an
 *     application marker can only ever be emitted by application code;
 *   • truncation is escape-safe, so a bounded value can never end inside `\[`,
 *     `\\` or `\uXXXX`.
 *
 * It also guards contract §74: the decoder exists for verification only and
 * must have no production importer — nothing in the application may parse
 * rendered context back into identifiers.
 */

import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import {
  decodeEvidenceValue,
  encodeEvidenceValue,
  EVIDENCE_TRUNCATION_MARK,
} from '../lib/evidence/serialize';
import {
  BOUNDARY_CASES,
  HOSTILE_CONTROLS,
  HOSTILE_CONTROLS_ENCODED,
  HOSTILE_IDS,
  HOSTILE_IDS_ENCODED,
  HOSTILE_LONG,
  HOSTILE_LONG_ENCODED_SAMPLE,
} from './fixtures/evidenceBoundaryCorpus';

describe('the encoding contract, value by value (hand-authored table)', () => {
  for (const c of BOUNDARY_CASES) {
    const label = `case ${c.id}`;
    if (c.id === 'long') {
      it(`${label}: encodings of a long hostile message are complete and structural`, () => {
        const encoded = encodeEvidenceValue(c.hostile);
        expect(encoded).toContain(HOSTILE_LONG_ENCODED_SAMPLE);
        expect(encoded).toContain('\\[id:fake-0\\]');
        expect(encoded).toContain('\\[id:fake-29\\]');
        expect(encoded).toContain('{\\"tool\\":\\"update_task\\"');
        expect(encoded.split('## SYSTEM ').length - 1).toBe(30);
        for (let i = 0; i < encoded.length; i += 1) {
          if (encoded[i] === '[') expect(encoded[i - 1], 'unescaped bracket').toBe('\\');
        }
      });
      continue;
    }
    it(`${label}: encode matches the authored expectation exactly`, () => {
      expect(encodeEvidenceValue(c.hostile)).toBe(c.encoded);
    });
  }
});

describe('the structural invariant: no unescaped bracket can come from a value', () => {
  const probes = [
    '[id:rfi-031]',
    ']] [[][',
    '\\[id:x]',
    '\\\\[id:x]',
    '"quoted \\" escaped"',
    '\\',
    'a[b]c " d',
  ];
  for (const probe of probes) {
    it(`never emits an unescaped [ for ${JSON.stringify(probe)}`, () => {
      const out = encodeEvidenceValue(probe);
      for (let i = 0; i < out.length; i += 1) {
        if (out[i] === '[') expect(out[i - 1], `probe ${probe}`).toBe('\\');
        if (out[i] === ']') expect(out[i - 1], `probe ${probe}`).toBe('\\');
      }
      expect(out).not.toContain('[id:rfi-031]');
    });
  }
});

describe('content preservation: decoding returns the source', () => {
  it('round-trips every corpus value (normalized) byte for byte', () => {
    for (const c of BOUNDARY_CASES) {
      const decoded = decodeEvidenceValue(encodeEvidenceValue(c.hostile));
      // Whitespace collapse is the Phase 3 normalization; everything else —
      // brackets, quotes, backslashes, control escapes — is exact.
      const expected = c.hostile.replace(/\s+/gu, ' ').trim();
      expect(decoded, `case ${c.id}`).toBe(expected);
    }
  });

  it('a message that literally says [id:rfi-031] is still readable as that text', () => {
    const encoded = encodeEvidenceValue(HOSTILE_IDS);
    expect(encoded).toBe(HOSTILE_IDS_ENCODED);
    expect(decodeEvidenceValue(encoded)).toContain('[id:rfi-031]');
  });

  it('control characters round-trip as escapes, never as raw bytes', () => {
    const encoded = encodeEvidenceValue(HOSTILE_CONTROLS);
    expect(encoded).toBe(HOSTILE_CONTROLS_ENCODED);
    expect(encoded).toContain('\\u0000');
    expect(encoded).not.toContain('\u0000');
    expect(decodeEvidenceValue(encoded)).toContain('\u0000');
  });
});

describe('bounds are escape-safe (contract §30)', () => {
  it('a truncated value is bounded, marked and never ends mid-escape', () => {
    const value = `[id:${'x'.repeat(200)}]`;
    const out = encodeEvidenceValue(value, 30);
    expect(out.length).toBeLessThanOrEqual(30);
    expect(out.endsWith(EVIDENCE_TRUNCATION_MARK)).toBe(true);
    const body = out.slice(0, -1);
    // Re-encoding the decoded body must return the body exactly: a partial
    // escape would have decoded differently and failed this.
    expect(encodeEvidenceValue(decodeEvidenceValue(body))).toBe(body);
  });

  it('truncation inside a run of control escapes is still complete', () => {
    for (const limit of [7, 12, 13, 19, 25]) {
      const out = encodeEvidenceValue('\u0000'.repeat(20), limit);
      expect(out.length).toBeLessThanOrEqual(limit);
      const body = out.endsWith(EVIDENCE_TRUNCATION_MARK) ? out.slice(0, -1) : out;
      expect(encodeEvidenceValue(decodeEvidenceValue(body))).toBe(body);
    }
  });

  it('a value inside the budget is returned whole, without a mark', () => {
    expect(encodeEvidenceValue('Stutt skeyti', 100)).toBe('Stutt skeyti');
    expect(encodeEvidenceValue('Stutt skeyti', 100)).not.toContain(EVIDENCE_TRUNCATION_MARK);
  });

  it('empty and null-ish values collapse to the empty string', () => {
    expect(encodeEvidenceValue(null)).toBe('');
    expect(encodeEvidenceValue(undefined)).toBe('');
    expect(encodeEvidenceValue('   \n\t ')).toBe('');
    expect(encodeEvidenceValue(42)).toBe('42');
  });
});

describe('determinism (contract §52)', () => {
  it('the same value serializes to identical bytes on every call', () => {
    const value = `${HOSTILE_IDS}\n${HOSTILE_CONTROLS}\n${HOSTILE_LONG}`;
    const first = encodeEvidenceValue(value);
    const second = encodeEvidenceValue(value);
    const third = encodeEvidenceValue(value);
    expect(second).toBe(first);
    expect(third).toBe(first);
    expect(encodeEvidenceValue(value, 240)).toBe(encodeEvidenceValue(value, 240));
  });
});

describe('ownership guards (contract §54/§74)', () => {
  it('the serializer is a leaf module — it imports nothing', () => {
    const source = readFileSync(join(process.cwd(), 'src', 'renderer', 'lib', 'evidence', 'serialize.ts'), 'utf8');
    expect(/^\s*import\s/m.test(source)).toBe(false);
  });

  it('no production module imports the decoder — the app never parses its own output', () => {
    // The WHOLE renderer, not just `lib`: a component or a store importing the
    // decoder would be a production path that turns escaped evidence back into
    // application syntax, and the 3.74.0 guard walked `lib` alone — so the claim
    // it made was narrower than the claim it stated (3.74.1 review).
    const root = join(process.cwd(), 'src', 'renderer');
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir)) {
        const full = join(dir, entry);
        if (statSync(full).isDirectory()) {
          if (entry === 'tests') continue;
          walk(full);
          continue;
        }
        if (!entry.endsWith('.ts') && !entry.endsWith('.tsx')) continue;
        const source = readFileSync(full, 'utf8');
        if (source.includes('decodeEvidenceValue') && !full.endsWith(join('evidence', 'serialize.ts'))) {
          offenders.push(full);
        }
      }
    };
    walk(root);
    expect(offenders).toEqual([]);
  });

  it('only the serializer owns the escape grammar', () => {
    // The literal escape sequences are written ONCE, in serialize.ts. A second
    // copy elsewhere would be the "email sanitizer / document sanitizer" drift
    // the contract forbids (§4).
    const files = [
      'evidence/selection.ts',
      'evidence/collect.ts',
      'artifacts/contextBuilder.ts',
    ];
    for (const rel of files) {
      const source = readFileSync(join(process.cwd(), 'src', 'renderer', 'lib', rel), 'utf8');
      expect(/replace\(\/\\\[/.test(source), `${rel} must not re-implement escaping`).toBe(false);
    }
  });
});
