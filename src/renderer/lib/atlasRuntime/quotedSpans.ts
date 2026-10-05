/**
 * Quoted spans — the ONE quote reader for the Atlas runtime.
 *
 * A user's message is two things at once: their OWN instruction, and the CONTENT
 * they are asking to write, quote or paste. A prohibition inside content
 * ("Add this sentence: \"Don't change anything until shutdown.\"") is not an
 * instruction to the app, and a write verb inside quoted reported speech is not
 * a request. Both `capability.ts` (which decides a document capability) and
 * `intent.ts` (which decides whether the turn asks for a change at all) need to
 * draw that line, so the span reader lives here, once.
 *
 * Deliberately a bounded scanner, not a natural-language parser: it recognises
 * the quote forms this app and its users actually type, on a single line, up to
 * `MAX_SPAN_CHARS`, and treats an apostrophe INSIDE a word ("don't", "Jón's") as
 * part of the word rather than as a delimiter. `claims.ts`'s `neutraliseQuotedNames`
 * is deliberately NOT this: it reads only SHORT single-line spans as a NAME
 * (<=120 characters) and leaves a quoted paragraph readable, which is a
 * different question about different content.
 */

export interface QuotedSpan {
  /** Index of the opening delimiter. */
  start: number;
  /** Index one past the closing delimiter. */
  end: number;
  /** The whole span, delimiters included. */
  text: string;
}

interface QuotePair {
  open: string;
  /** Acceptable closing delimiters. The first is canonical. */
  close: readonly string[];
  /**
   * True for the apostrophe-like marks (`'` and the curly single quotes): the
   * delimiter only counts at a word boundary, so "don't" is never read as a
   * quoted span and an apostrophe inside a word never closes one.
   */
  apostrophe: boolean;
}

// The forms the codebase and its users already produce: straight and smart
// double quotes, straight and smart single quotes, the Icelandic/German low-9
// pair (`„…“`, including the mixed straight close this app's own `is/*.json`
// writes), and guillemets.
const QUOTE_PAIRS: readonly QuotePair[] = [
  { open: '\u201c', close: ['\u201d', '"'], apostrophe: false }, // “smart double”
  { open: '\u201e', close: ['\u201c', '\u201d', '"'], apostrophe: false }, // „Icelandic/low-9“
  { open: '\u2018', close: ['\u2019', "'"], apostrophe: true }, // ‘smart single’
  { open: '\u2019', close: ['\u2019', "'"], apostrophe: true }, // ’both-sides’
  { open: '\u00ab', close: ['\u00bb'], apostrophe: false }, // «guillemets»
  { open: '"', close: ['"'], apostrophe: false }, // "straight double"
  { open: "'", close: ["'"], apostrophe: true }, // 'straight single'
];

/** A span longer than this is prose, not a quote of content. */
const MAX_SPAN_CHARS = 240;

const WORD_CHAR = /[\p{L}\p{N}]/u;

function isWordChar(ch: string | undefined): boolean {
  return !!ch && WORD_CHAR.test(ch);
}

/** Every quoted span in `text`, in order and non-overlapping. */
export function findQuotedSpans(text: string): QuotedSpan[] {
  const source = String(text ?? '');
  const spans: QuotedSpan[] = [];
  let i = 0;
  while (i < source.length) {
    const pair = QUOTE_PAIRS.find((p) => p.open === source[i]);
    // An apostrophe inside a word is not an opening delimiter.
    if (!pair || (pair.apostrophe && isWordChar(source[i - 1]))) {
      i += 1;
      continue;
    }
    const limit = Math.min(source.length, i + 1 + MAX_SPAN_CHARS);
    let end = -1;
    for (let j = i + 1; j < limit; j += 1) {
      if (source[j] === '\n' || source[j] === '\r') break; // spans are single-line
      // An apostrophe INSIDE a word ("don't", "Jón's") is content, never a
      // delimiter — but only when a word char is on BOTH sides. A `'` preceded
      // by a letter and followed by a space is a CLOSING quote: `'01.02 Úttekt'`
      // ends in a letter, and the old guard (preceded-by-word only) refused to
      // close it, so a quoted row TITLE was read as the user's own words.
      if (pair.apostrophe && isWordChar(source[j - 1]) && isWordChar(source[j + 1])) continue;
      if (pair.close.includes(source[j])) {
        if (pair.apostrophe && isWordChar(source[j + 1])) continue;
        end = j + 1;
        break;
      }
    }
    if (end < 0) {
      i += 1;
      continue;
    }
    spans.push({ start: i, end, text: source.slice(i, end) });
    i = end;
  }
  return spans;
}

/** Replace every quoted span, deciding per span what its replacement is. */
export function replaceQuotedSpans(text: string, map: (span: QuotedSpan) => string): string {
  const source = String(text ?? '');
  const spans = findQuotedSpans(source);
  if (spans.length === 0) return source;
  let out = '';
  let cursor = 0;
  for (const span of spans) {
    out += source.slice(cursor, span.start) + map(span);
    cursor = span.end;
  }
  return out + source.slice(cursor);
}

/** `text` with every quoted span blanked, leaving the user's own words. */
export function withoutQuotedSpans(text: string): string {
  return replaceQuotedSpans(text, () => ' ');
}

/**
 * The user's OWN words: the message with quoted content set aside.
 *
 * A message that is ENTIRELY a quoted span keeps its original text — a copied
 * command (`"Don't create an RFI."`) is still the user's instruction, and
 * blanking it would make the prohibition invisible.
 */
export function ownWords(text: string): string {
  const source = String(text ?? '');
  const stripped = withoutQuotedSpans(source);
  return WORD_CHAR.test(stripped) ? stripped : source;
}
