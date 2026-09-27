/**
 * Deterministic excerpt selection for a direct attachment answer.
 *
 * The model asked to read a file; this picks WHICH chunks it sees in the tool
 * result. Lexical, local, deterministic -- the same tokenizer the evidence
 * ranking uses, so "what the answer was built from" and "what the bundle
 * selects" cannot drift into two different notions of relevance. Chunks are
 * returned in DOCUMENT ORDER (a reordered document is a different document),
 * bounded by a character budget, with the omitted count stated.
 */

import { buildTextMatcher, matchedTokens } from '../communications/candidateRanking';
import { encodeEvidenceValue } from '../evidence/serialize';
import type { AttachmentChunkWire } from './types';

export interface AttachmentExcerptLine {
  /** App-authored locator; a heading inside it is encoded like any other value. */
  locator: string;
  /** The chunk's own text -- the caller encodes it for the model. */
  text: string;
}

export interface AttachmentExcerpt {
  lines: AttachmentExcerptLine[];
  shown: number;
  omitted: number;
  /** Selected sections that did not fit their own line bound and were cut. */
  clipped: number;
}

/**
 * The most one section may contribute to the tool result.
 *
 * It must agree with the chunker, or the budget stops meaning anything. The ONE
 * chunker (`ingest_worker::chunk_text(text, 600)`) targets 600 tokens = 2 400
 * characters, so a chunk IS about this long. Independent review measured what
 * happened when this bound was 420 while the SELECTOR below costed the raw
 * 2 400: a single relevant page of a structural note was selected, `omitted`
 * reported 0 — nothing left out — and the model was handed 429 of its 2 102
 * characters, with the answer it had been asked for ("35 kN/m2", in the table
 * near the bottom) cut off behind an ellipsis. Atlas would then say the file
 * does not state the floor capacity. Budgeting in one unit and emitting in
 * another is how a bound becomes invisible; the selector now costs a line at
 * what the caller will actually emit, and the caller emits exactly this.
 */
export const MAX_EXCERPT_LINE_CHARS = 2_400;

function chunkLocator(chunk: AttachmentChunkWire): string {
  // Phase 3.77: the modality is APP vocabulary, added beside the page so the
  // model can tell a parser's own text from a visual transcription — without
  // it, a recovered page reads exactly like native extraction.
  const modalityTag =
    chunk.modality === 'vision_transcription'
      ? ' · visual transcription'
      : chunk.modality === 'visual_observation'
        ? ' · visual observation'
        : '';
  if (typeof chunk.pageNumber === 'number' && chunk.pageNumber > 0) {
    return `[page ${chunk.pageNumber}${modalityTag}] `;
  }
  if (modalityTag) {
    return `[${modalityTag.slice(3)}] `;
  }
  if (chunk.sectionTitle) {
    // A DOCX heading is FILE CONTENT: the locator must not let it forge
    // structure, so it is encoded exactly like the body (Phase 3C §41).
    return `[${encodeEvidenceValue(chunk.sectionTitle, 80)}] `;
  }
  return '';
}

export function selectAttachmentExcerpt(
  chunks: AttachmentChunkWire[],
  focus: string,
  budgetChars: number
): AttachmentExcerpt {
  const list = Array.isArray(chunks) ? chunks : [];
  if (list.length === 0) return { lines: [], shown: 0, omitted: 0, clipped: 0 };

  const budget = Math.max(400, Math.floor(budgetChars));
  const matcher = String(focus ?? '').trim() ? buildTextMatcher(String(focus)) : null;

  const scored = list.map((chunk, position) => {
    const text = String(chunk.text ?? '');
    let score = 0;
    if (matcher) score = new Set(matchedTokens(matcher, text)).size;
    return { chunk, position, score };
  });

  // Two honest modes: RELEVANCE when the request's own words appear anywhere in
  // the file (ranked chunks, still returned in document order), and HEAD when
  // they do not (document order) -- a small file with no matching vocabulary is
  // still readable evidence. Relevance never mixes in unscored filler.
  const maxScore = scored.reduce((m, s) => Math.max(m, s.score), 0);
  const pool =
    maxScore > 0
      ? [...scored].sort((a, b) => (b.score !== a.score ? b.score - a.score : a.position - b.position))
      : [...scored].sort((a, b) => a.position - b.position);
  const allowed = maxScore > 0 ? (score: number) => score > 0 : () => true;

  const chosen: Array<{ chunk: AttachmentChunkWire; position: number }> = [];
  let used = 0;
  let clipped = 0;
  for (const entry of pool) {
    if (!allowed(entry.score)) continue;
    const raw = String(entry.chunk.text ?? '');
    if (raw.length === 0) continue;
    // Cost what the caller will EMIT, not what the extractor produced: a section
    // longer than one line's bound is cut, and paying the full price for text
    // nobody will see is what made the budget unspendable.
    const text = raw.length > MAX_EXCERPT_LINE_CHARS ? raw.slice(0, MAX_EXCERPT_LINE_CHARS) : raw;
    const cost = chunkLocator(entry.chunk).length + text.length + 1;
    if (used + cost > budget) {
      if (chosen.length === 0) {
        // Always show one chunk, clipped, so a read never returns nothing.
        const room = Math.max(80, budget - chunkLocator(entry.chunk).length - 1);
        chosen.push({ chunk: { ...entry.chunk, text: text.slice(0, room) }, position: entry.position });
        if (room < raw.length) clipped += 1;
        used += cost;
      }
      continue;
    }
    if (text.length < raw.length) clipped += 1;
    chosen.push({ chunk: { ...entry.chunk, text }, position: entry.position });
    used += cost;
  }

  chosen.sort((a, b) => a.position - b.position);
  const lines = chosen.map(({ chunk }) => ({
    locator: chunkLocator(chunk),
    text: String(chunk.text ?? ''),
  }));
  return { lines, shown: chosen.length, omitted: Math.max(0, list.length - chosen.length), clipped };
}
