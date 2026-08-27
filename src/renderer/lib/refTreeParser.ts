import { formatNumber } from './currencyFormat';
/**
 * RefTree Parser — Document Structural Analysis
 *
 * Converts raw document text (PDF extracts, Markdown, plain text) into a
 * compact "Ref Tree" — a structured map of sections with unique @ref IDs.
 *
 * DESIGN PRINCIPLES:
 * - Zero AI. 100% deterministic string processing. Fast & free.
 * - Stable refs: positional IDs (@H1, @P1) are consistent for the same document.
 * - Compact view: ~400-600 tokens to represent a 50-page document's structure.
 * - CPU-friendly: parsing a 50-page PDF takes <50ms.
 *
 * How it helps:
 *   Before: model sees 4500 chars (random top of doc, maybe just cover page)
 *   After:  model sees full document structure in 500 tokens, then reads the
 *           specific sections that matter (via RAG or read_section tool)
 */

// ============================================================================
// TYPES
// ============================================================================

export type RefType = 'heading' | 'paragraph' | 'table' | 'list' | 'page_break';

export interface RefSection {
  ref: string;          // @H1, @P1, @T1, @L1, @PB1 etc.
  type: RefType;
  level?: number;       // heading level 1–6 (headings only)
  preview: string;      // first ~90 chars — shown in compact view
  content: string;      // full section text
  tokenCount: number;   // estimated (charCount / 4)
  parentRef?: string;   // heading this section belongs to
  page?: number;        // PDF page number if available
}

export interface RefTree {
  docId: string;
  title: string;
  totalChars: number;
  totalTokens: number;
  sectionCount: number;
  sections: RefSection[];
  compactView: string;   // pre-built compact string sent to the model
  parsedAt: number;      // Date.now()
  contentHash: string;   // quick change-detection (length + first 200 chars hash)
}

// ============================================================================
// HELPERS
// ============================================================================

function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

/** Build a deterministic hash for change detection — no crypto needed, just fast. */
export function quickHash(content: string): string {
  const sample = content.substring(0, 200) + content.substring(content.length - 100);
  let h = 5381;
  for (let i = 0; i < sample.length; i++) {
    h = ((h << 5) + h) ^ sample.charCodeAt(i);
    h = h >>> 0; // keep as unsigned 32-bit
  }
  return `${content.length}-${h.toString(16)}`;
}

function makePreview(text: string, maxLen = 90): string {
  const cleaned = text.replace(/\n+/g, ' ').replace(/\s{2,}/g, ' ').trim();
  return cleaned.length > maxLen ? cleaned.substring(0, maxLen - 1) + '…' : cleaned;
}

// ============================================================================
// SECTION DETECTORS
// Detection returns { matched: true, level?, text } or { matched: false }
// ============================================================================

interface HeadingMatch { isHeading: true; level: number; text: string }
interface NoMatch { isHeading: false }
type HeadingResult = HeadingMatch | NoMatch;

function detectHeading(line: string): HeadingResult {
  const trimmed = line.trim();

  // Markdown headings: # H1, ## H2, ### H3 etc.
  const mdMatch = trimmed.match(/^(#{1,6})\s+(.+)$/);
  if (mdMatch) {
    return { isHeading: true, level: mdMatch[1].length, text: mdMatch[2].trim() };
  }

  // Numbered sections: "1.", "2.1", "3.2.1" followed by text (any case)
  const numMatch = trimmed.match(/^(\d+(?:\.\d+)*)\s{1,4}([A-ZÁÉÍÓÚÐÞÆÖÝa-záéíóúðþæöý].{2,60})$/);
  if (numMatch) {
    const depth = (numMatch[1].match(/\./g) || []).length + 1;
    const level = Math.min(depth + 1, 4); // top-level numbered = H2
    return { isHeading: true, level, text: `${numMatch[1]} ${numMatch[2]}`.trim() };
  }

  // ALL CAPS line (common in contracts, reports): 4–70 chars, no lowercase letters
  // e.g. "CONTRACTOR OBLIGATIONS", "RISK AND LIABILITY"
  if (
    trimmed.length >= 4 &&
    trimmed.length <= 70 &&
    /^[A-ZÁÉÍÓÚÐÞÆÖÝ][A-ZÁÉÍÓÚÐÞÆÖÝ0-9\s,.:/\-&()]{3,}$/.test(trimmed) &&
    !/[a-záéíóúðþæöý]/.test(trimmed) // no lowercase
  ) {
    return { isHeading: true, level: 2, text: trimmed };
  }

  // Title case heading: "Project Overview", "Payment Terms", "Terms and Conditions"
  // <= 60 chars, first word uppercase, inner words may be lowercase conjunctions
  const lowerOk = new Set(['a', 'an', 'and', 'as', 'at', 'but', 'by', 'for',
    'from', 'in', 'nor', 'of', 'on', 'or', 'so', 'the', 'to', 'up', 'yet', 'with']);
  const words = trimmed.split(/\s+/);
  if (
    trimmed.length >= 5 &&
    trimmed.length <= 60 &&
    !trimmed.endsWith('.') &&
    !trimmed.endsWith(',') &&
    /^[A-ZÁÉÍÓÚÐÞÆÖÝ]/.test(trimmed) &&
    words.length >= 2 &&
    words.length <= 8 &&
    words.every((w, i) =>
      i === 0
        ? /^[A-ZÁÉÍÓÚÐÞÆÖÝ]/.test(w)
        : /^[A-ZÁÉÍÓÚÐÞÆÖÝ0-9\-&()"']/.test(w) || lowerOk.has(w.toLowerCase())
    )
  ) {
    return { isHeading: true, level: 3, text: trimmed };
  }

  return { isHeading: false };
}

function isTableLine(line: string): boolean {
  const t = line.trim();
  // Has multiple | separators
  if ((t.match(/\|/g) || []).length >= 2) return true;
  // Tab-separated with 3+ fields
  if (t.split('\t').length >= 3) return true;
  return false;
}

function isListItem(line: string): boolean {
  const t = line.trim();
  return /^[-*•·]\s+\S/.test(t) || /^\d+[.)]\s+\S/.test(t);
}

// ============================================================================
// MAIN PARSER
// ============================================================================

/**
 * Parse document text into a RefTree.
 * Handles: PDF (with [Page N] markers), Markdown, plain text, contracts.
 */
export function parseDocument(docId: string, title: string, content: string): RefTree {
  const contentHash = quickHash(content);
  const now = Date.now();

  // ── Step 1: Split by PDF page markers ──────────────────────────────────────
  // pdfExtractor.ts wraps pages with "[Page N]\n"
  const pageChunks: Array<{ pageNum: number; text: string }> = [];
  const pagePattern = /\[Page\s+(\d+)\]/g;
  let lastIndex = 0;
  let lastPage = 1;
  let match: RegExpExecArray | null;

  while ((match = pagePattern.exec(content)) !== null) {
    if (match.index > lastIndex) {
      pageChunks.push({ pageNum: lastPage, text: content.slice(lastIndex, match.index) });
    }
    lastPage = parseInt(match[1], 10);
    lastIndex = match.index + match[0].length;
  }
  pageChunks.push({ pageNum: lastPage, text: content.slice(lastIndex) });

  // If no page markers, treat as a single page
  if (pageChunks.length === 1 && pageChunks[0].pageNum === 1) {
    pageChunks[0].pageNum = 0; // 0 means "not a PDF"
  }

  // ── Step 2: Parse each page into sections ──────────────────────────────────
  const sections: RefSection[] = [];
  const counters = { H: 0, P: 0, T: 0, L: 0 };
  let currentHeadingRef: string | undefined;

  for (const chunk of pageChunks) {
    const pageText = chunk.text.trim();
    if (!pageText) continue;

    const pageNum = chunk.pageNum > 0 ? chunk.pageNum : undefined;

    // Split into "blocks" by double newlines or blank lines
    const rawBlocks = pageText.split(/\n{2,}/).map(b => b.trim()).filter(b => b.length > 0);

    for (const block of rawBlocks) {
      if (!block) continue;

      const lines = block.split('\n').map(l => l.trim()).filter(l => l.length > 0);
      if (lines.length === 0) continue;

      // ── Table detection: majority of lines are table rows ──────────────────
      const tableLineCount = lines.filter(isTableLine).length;
      if (tableLineCount >= 2 && tableLineCount / lines.length >= 0.6) {
        counters.T++;
        const ref = `@T${counters.T}`;
        sections.push({
          ref,
          type: 'table',
          preview: makePreview(lines[0]),
          content: block,
          tokenCount: estimateTokens(block),
          parentRef: currentHeadingRef,
          page: pageNum,
        });
        continue;
      }

      // ── List detection: majority of lines are list items ──────────────────
      const listLineCount = lines.filter(isListItem).length;
      if (listLineCount >= 2 && listLineCount / lines.length >= 0.7) {
        counters.L++;
        const ref = `@L${counters.L}`;
        sections.push({
          ref,
          type: 'list',
          preview: makePreview(lines[0]),
          content: block,
          tokenCount: estimateTokens(block),
          parentRef: currentHeadingRef,
          page: pageNum,
        });
        continue;
      }

      // ── Single-line heading detection ─────────────────────────────────────
      if (lines.length === 1) {
        const hResult = detectHeading(lines[0]);
        if (hResult.isHeading) {
          counters.H++;
          const ref = `@H${counters.H}`;
          currentHeadingRef = ref;
          sections.push({
            ref,
            type: 'heading',
            level: hResult.level,
            preview: makePreview(hResult.text),
            content: hResult.text,
            tokenCount: estimateTokens(hResult.text),
            page: pageNum,
          });
          continue;
        }
      }

      // ── Multi-line block: check if FIRST line is a heading ─────────────────
      const firstLineResult = detectHeading(lines[0]);
      if (firstLineResult.isHeading && lines.length > 1) {
        // Emit heading
        counters.H++;
        const headingRef = `@H${counters.H}`;
        currentHeadingRef = headingRef;
        sections.push({
          ref: headingRef,
          type: 'heading',
          level: firstLineResult.level,
          preview: makePreview(firstLineResult.text),
          content: firstLineResult.text,
          tokenCount: estimateTokens(firstLineResult.text),
          page: pageNum,
        });

        // Emit the rest as a paragraph under this heading
        const bodyText = lines.slice(1).join('\n');
        if (bodyText.trim()) {
          counters.P++;
          const pRef = `@P${counters.P}`;
          sections.push({
            ref: pRef,
            type: 'paragraph',
            preview: makePreview(bodyText),
            content: bodyText,
            tokenCount: estimateTokens(bodyText),
            parentRef: headingRef,
            page: pageNum,
          });
        }
        continue;
      }

      // ── Default: paragraph ────────────────────────────────────────────────
      const blockText = lines.join('\n');
      if (blockText.trim().length < 10) continue; // skip tiny fragments

      counters.P++;
      const pRef = `@P${counters.P}`;
      sections.push({
        ref: pRef,
        type: 'paragraph',
        preview: makePreview(blockText),
        content: blockText,
        tokenCount: estimateTokens(blockText),
        parentRef: currentHeadingRef,
        page: pageNum,
      });
    }
  }

  // ── Step 3: Merge tiny adjacent paragraphs (< 80 tokens) under same heading ─
  // Prevents dozens of micro-sections from tiny sentences
  const merged = mergeTinyParagraphs(sections);

  // ── Step 4: Build compact view ────────────────────────────────────────────
  const compactView = buildCompactView(docId, title, merged);

  const totalChars = content.length;
  const totalTokens = estimateTokens(content);

  return {
    docId,
    title,
    totalChars,
    totalTokens,
    sectionCount: merged.length,
    sections: merged,
    compactView,
    parsedAt: now,
    contentHash,
  };
}

// ============================================================================
// MERGE TINY PARAGRAPHS
// ============================================================================

function mergeTinyParagraphs(sections: RefSection[]): RefSection[] {
  if (sections.length <= 1) return sections;

  const result: RefSection[] = [];
  let i = 0;

  while (i < sections.length) {
    const curr = sections[i];

    // Don't merge headings, tables, lists — only paragraphs
    if (curr.type !== 'paragraph' || curr.tokenCount >= 80) {
      result.push(curr);
      i++;
      continue;
    }

    // Accumulate tiny adjacent paragraphs that share the same parent
    let mergedContent = curr.content;
    let j = i + 1;
    while (
      j < sections.length &&
      sections[j].type === 'paragraph' &&
      sections[j].parentRef === curr.parentRef &&
      sections[j].tokenCount < 80 &&
      mergedContent.length + sections[j].content.length < 1200
    ) {
      mergedContent += '\n\n' + sections[j].content;
      j++;
    }

    if (j === i + 1) {
      // No merge happened
      result.push(curr);
    } else {
      // Merged multiple sections — keep the first ref ID
      result.push({
        ...curr,
        content: mergedContent,
        preview: makePreview(mergedContent),
        tokenCount: estimateTokens(mergedContent),
      });
    }
    i = j;
  }

  return result;
}

// ============================================================================
// COMPACT VIEW BUILDER
// ============================================================================

/**
 * Build the compact string that gets sent to the model instead of raw content.
 *
 * Format:
 *   [filename.pdf | 45,200 chars | 18 sections | use read_section to fetch any @ref]
 *   @H1 CONSTRUCTION CONTRACT (220t)
 *     @P1 Project scope: 3-story residential at 15 Main Street... (380t)
 *     @T1 Project timeline — 8-row schedule: Jan–Aug 2024 (190t)
 *   @H2 CONTRACTOR OBLIGATIONS (90t)
 *     @P2 Materials: contractor responsible for all procurement... (420t)
 *   ...
 */
function buildCompactView(docId: string, title: string, sections: RefSection[]): string {
  const totalTokens = sections.reduce((s, sec) => s + sec.tokenCount, 0);
  const lines: string[] = [
    `[DOCUMENT: ${title} | ${formatNumber(totalTokens)}t | ${sections.length} sections | fetch any section: read_section {"docId":"${docId}","refs":["@H1"]}]`,
  ];

  // Group sections under their parent heading for indented display
  for (const sec of sections) {
    const indent = sec.type === 'heading' ? '' : '  ';
    const typeTag = sec.type === 'table' ? '📋 ' : sec.type === 'list' ? '• ' : '';
    const pageTag = sec.page ? ` [p${sec.page}]` : '';
    lines.push(`${indent}${sec.ref} ${typeTag}${sec.preview} (${sec.tokenCount}t)${pageTag}`);
  }

  return lines.join('\n');
}

// ============================================================================
// SECTION LOOKUP
// ============================================================================

/** Find a section by its @ref ID (case-insensitive). */
export function findSection(tree: RefTree, refId: string): RefSection | undefined {
  const normalized = refId.trim().toUpperCase().replace(/^@/, '');
  return tree.sections.find(s => s.ref.replace('@', '').toUpperCase() === normalized);
}

/** Get the full content of one or more @refs, formatted for injection into context. */
export function getSectionsContent(tree: RefTree, refIds: string[]): string {
  const chunks: string[] = [];
  for (const refId of refIds) {
    const sec = findSection(tree, refId);
    if (sec) {
      const pageTag = sec.page ? ` [Page ${sec.page}]` : '';
      chunks.push(`[${sec.ref} — ${sec.type}${pageTag}]\n${sec.content}`);
    } else {
      chunks.push(`[${refId} — not found in document]`);
    }
  }
  return chunks.join('\n\n---\n\n');
}

/**
 * Find which sections overlap with a given text chunk (for RAG result mapping).
 * Returns the ref IDs of sections whose content includes the chunk's beginning.
 */
export function findSectionsForChunk(tree: RefTree, chunkText: string): string[] {
  if (!chunkText || chunkText.length < 20) return [];
  const probe = chunkText.substring(0, 120).toLowerCase().replace(/\s+/g, ' ').trim();
  const matches: string[] = [];

  for (const sec of tree.sections) {
    const secNorm = sec.content.toLowerCase().replace(/\s+/g, ' ');
    if (secNorm.includes(probe) || sec.content.toLowerCase().includes(probe)) {
      matches.push(sec.ref);
    }
  }

  // If no exact match, try partial match (first 40 chars of chunk)
  if (matches.length === 0) {
    const shortProbe = probe.substring(0, 40);
    for (const sec of tree.sections) {
      if (sec.content.toLowerCase().includes(shortProbe)) {
        matches.push(sec.ref);
      }
    }
  }

  return [...new Set(matches)];
}



