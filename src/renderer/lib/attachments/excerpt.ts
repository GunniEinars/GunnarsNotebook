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
}

function chunkLocator(chunk: AttachmentChunkWire): string {
  if (typeof chunk.pageNumber === 'number' && chunk.pageNumber > 0) {
    return `[page ${chunk.pageNumber}] `;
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
  if (list.length === 0) return { lines: [], shown: 0, omitted: 0 };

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
  for (const entry of pool) {
    if (!allowed(entry.score)) continue;
    const text = String(entry.chunk.text ?? '');
    if (text.length === 0) continue;
    const cost = chunkLocator(entry.chunk).length + text.length + 1;
    if (used + cost > budget) {
      if (chosen.length === 0) {
        // Always show one chunk, clipped, so a read never returns nothing.
        const room = Math.max(80, budget - chunkLocator(entry.chunk).length - 1);
        chosen.push({ chunk: { ...entry.chunk, text: text.slice(0, room) }, position: entry.position });
        used += cost;
      }
      continue;
    }
    chosen.push({ chunk: entry.chunk, position: entry.position });
    used += cost;
  }

  chosen.sort((a, b) => a.position - b.position);
  const lines = chosen.map(({ chunk }) => ({
    locator: chunkLocator(chunk),
    text: String(chunk.text ?? ''),
  }));
  return { lines, shown: chosen.length, omitted: Math.max(0, list.length - chosen.length) };
}
