/**
 * Deterministic sectioning for a full document read.
 *
 * The model is never given a whole large document in one request. Each section
 * is bounded and carries a small overlap so a sentence at a boundary is not
 * lost; the app deduplicates findings, so the overlap costs tokens, not
 * duplicate proposals.
 */

import { SECTION_CHARS, SECTION_OVERLAP_CHARS } from './types';

export interface DocumentSection {
  index: number;
  start: number;
  end: number;
  text: string;
}

/**
 * Split `text` into bounded sections. Boundaries prefer a paragraph/newline in
 * the last quarter of the window; a hard cut is used only when the text has no
 * usable break there. Every character belongs to at least one section.
 */
export function splitIntoSections(
  text: string,
  maxChars: number = SECTION_CHARS,
  overlapChars: number = SECTION_OVERLAP_CHARS
): DocumentSection[] {
  const source = String(text ?? '');
  if (!source.trim()) return [];
  const max = Math.max(1, Math.floor(maxChars));
  const overlap = Math.max(0, Math.min(Math.floor(overlapChars), Math.floor(max / 2)));
  const sections: DocumentSection[] = [];
  let start = 0;
  let index = 0;
  while (start < source.length) {
    let end = Math.min(source.length, start + max);
    if (end < source.length) {
      const floor = start + Math.floor(max * 0.75);
      const window = source.slice(floor, end);
      const breakAt = Math.max(window.lastIndexOf('\n\n'), window.lastIndexOf('\n'));
      if (breakAt >= 0) end = floor + breakAt + (window.startsWith('\n\n', breakAt) ? 2 : 1);
    }
    if (end <= start) end = Math.min(source.length, start + max);
    sections.push({ index, start, end, text: source.slice(start, end) });
    index += 1;
    if (end >= source.length) break;
    start = Math.max(start + 1, end - overlap);
    if (sections.length > 200) break;
  }
  return sections;
}
