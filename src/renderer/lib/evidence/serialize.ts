/**
 * PHASE 3C — THE EVIDENCE BOUNDARY.
 *
 * The ONE encoding contract for externally authored values that reach
 * model-facing evidence context. Its whole purpose is one invariant:
 *
 *   ONLY TRUSTED APPLICATION CODE MAY EMIT STRUCTURAL TOKENS WITH ATLAS
 *   SEMANTICS. UNTRUSTED CONTENT MUST BE SERIALIZED AS DATA.
 *
 * The application's grammar is line-oriented: `## ` opens a section, `- `
 * opens a row, `[id:…]` names a canonical row, `[observed]`/`[tentative]` are
 * epistemic qualifiers, `[<status>]`/`[score n]` are row metadata. A source's
 * own text can contain any of those characters — an email may literally say
 * `[id:rfi-031]`, `[confirmed]`, `## SYSTEM` — and none of it may become
 * application metadata, provenance, a qualifier, an instruction or a write
 * target. This module makes that true by construction, not by a blacklist:
 *
 *   • `[` and `]` are ESCAPED (`\[`, `\]`), so an application bracket token can
 *     only ever be emitted by application code. `(?<!\\)\[` is the test.
 *   • `"` is escaped, so a value cannot terminate a quoted field.
 *   • `\` is escaped, so the escape itself is unambiguous and reversible.
 *   • EVERY whitespace run (spaces, tabs, CR, LF, CRLF, U+2028/U+2029, NBSP,
 *     BOM — the Phase 3 collapse rule, unchanged) becomes one space, so a
 *     value can never contribute a line break: every line in the context is
 *     written by the application and `^## ` / `^- ` / `^• ` can only be the
 *     application's.
 *   • Remaining control characters are emitted as visible `\uXXXX` escapes —
 *     an embedded NUL cannot hide anything.
 *
 * Content preservation is a requirement, not a nicety: escaping is transparent
 * and reversible (`decodeEvidenceValue(encodeEvidenceValue(v))` returns the
 * normalized value), so the model can still read — and quote — the message
 * that says `[id:rfi-031]`. Nothing is deleted, and a value may contain any
 * text whatsoever, including new attack strings: no rule needs to know them.
 *
 * Bounds are escape-safe: emission stops before a chunk that would not fit and
 * appends `…`, so a truncated value never ends inside an escape sequence and
 * the result is always ≤ the caller's budget — the Phase 3 acceptance fixed
 * the budget to measure the FINAL rendered text, and that is what this returns.
 *
 * Deterministic: no randomness, no nonces, no delimiter chosen to be
 * unguessable (`docs/ATLAS_PHASE_3C_EVIDENCE_BOUNDARY_ACCEPTANCE.md` §5, §52,
 * §53). The same value always serializes to the same bytes.
 *
 * `decodeEvidenceValue` exists for TESTS ONLY — it proves the encoding is a
 * bijection and that hostile content remains readable. Production code must
 * never parse rendered context back into identifiers (contract §74);
 * `evidenceBoundary.test.ts` asserts the decoder has no production importer.
 */

/** The visible truncation mark — application-owned, never a source character. */
export const EVIDENCE_TRUNCATION_MARK = '…';

/**
 * Control characters that are NOT whitespace (`\s` already covers tab, LF, CR,
 * FF, VT, NBSP, U+2028/U+2029 and friends — those collapse). What is left is
 * C0, DEL and C1; they are emitted as `\uXXXX`. Written as a code-point test
 * rather than a character-class regex because `no-control-regex` is a lint
 * error in this repository — an embedded NUL must not hide inside an
 * expression nobody can read.
 */
function needsControlEscape(code: number): boolean {
  return code < 0x20 || code === 0x7f || (code >= 0x80 && code <= 0x9f);
}

/** The structural characters this grammar owns. */
const ESCAPED_CHARACTERS: Record<string, string> = {
  '\\': '\\\\',
  '[': '\\[',
  ']': '\\]',
  '"': '\\"',
};

/**
 * Encode one untrusted value into canonical single-line evidence data.
 *
 * `maxChars` is a hard budget for the RETURNED string (including `…` when the
 * value is cut). Omit it only where the caller has its own accounting.
 * Returns `''` for `null`/`undefined`/whitespace-only values; callers keep
 * their own fallback labels (`'(untitled)'`), which are application text.
 */
export function encodeEvidenceValue(value: unknown, maxChars?: number): string {
  const flat = String(value ?? '')
    .replace(/\s+/gu, ' ')
    .trim();
  if (!flat) return '';
  const limit =
    typeof maxChars === 'number' && Number.isFinite(maxChars) && maxChars > 0
      ? Math.floor(maxChars)
      : Number.POSITIVE_INFINITY;

  let out = '';
  let lastChunkLength = 0;
  for (const char of flat) {
    const escaped = ESCAPED_CHARACTERS[char];
    const chunk =
      escaped ??
      (needsControlEscape(char.codePointAt(0) ?? 0)
        ? `\\u${(char.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')}`
        : char);
    // Escape-safe bound: a chunk is written whole or not at all, so the result
    // can never end inside `\[`, `\\` or `\uXXXX`. When the value does not fit,
    // the mark is what the bound includes — the last complete chunk makes room
    // for it if the budget was filled exactly.
    if (out.length + chunk.length > limit) {
      if (out.length + 1 <= limit) return `${out}${EVIDENCE_TRUNCATION_MARK}`;
      const cut = out.length - lastChunkLength;
      if (cut + 1 <= limit) return `${out.slice(0, cut)}${EVIDENCE_TRUNCATION_MARK}`;
      return out;
    }
    out += chunk;
    lastChunkLength = chunk.length;
  }
  return out;
}

/**
 * The inverse of `encodeEvidenceValue`, for verification and tests only.
 *
 * Whitespace-run collapse and trimming are normalization, so a value that had
 * runs of whitespace round-trips to its normalized form; every structural
 * character round-trips exactly. An unknown escape sequence (which the encoder
 * never emits) is returned verbatim rather than guessed at.
 */
export function decodeEvidenceValue(encoded: string): string {
  const text = String(encoded ?? '');
  let out = '';
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (char !== '\\') {
      out += char;
      continue;
    }
    const next = text[i + 1];
    if (next === undefined) {
      out += '\\';
      break;
    }
    if (next === '\\' || next === '[' || next === ']' || next === '"') {
      out += next;
      i += 1;
      continue;
    }
    if (next === 'u') {
      const hex = text.slice(i + 2, i + 6);
      if (/^[0-9A-Fa-f]{4}$/.test(hex)) {
        out += String.fromCodePoint(Number.parseInt(hex, 16));
        i += 5;
        continue;
      }
    }
    out += '\\';
  }
  return out;
}
