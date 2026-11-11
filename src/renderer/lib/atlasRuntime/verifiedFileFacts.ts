/**
 * Verified file facts (2026-11-10).
 *
 * Live DeepSeek Direct annotation run: the app's own receipt said
 * `Verified: page 1190 x 842 pt`, and the model's prose in the SAME answer said
 * the page was `190 × 842 pt` and then visibly failed to settle on the right
 * number. The file operation, verification and persistence were correct; the
 * operator-facing answer contradicted the app.
 *
 * The app already supplies verified facts in the tool result. This module makes
 * them AUTHORITATIVE in the final answer: a model-authored page-size or
 * page-count claim that conflicts with the applied tool's verified metadata is
 * replaced by the verified value. It is deliberately narrow:
 *
 *   • only facts from an APPLIED `annotate_pdf` result (metadata, never prose);
 *   • only a dimension PAIR near a page-size cue, or a pair where one side is
 *     exactly a verified dimension (the live shape);
 *   • never a placement coordinate ("72 × 200 pt") that names no page size;
 *   • no fact, no change.
 *
 * Pure: no IPC, no store, no model. The caller passes the executed tool calls.
 */

export interface VerifiedFileFact {
  tool: string;
  format: string;
  documentId: string;
  sourceDocumentId: string;
  sourceName: string;
  outputName?: string;
  libraryPath?: string;
  page: number;
  pageWidth: number;
  pageHeight: number;
  pageCount?: number;
  slideCount?: number;
  sheetNames?: string[];
  calculationEngine?: string;
  width?: number;
  height?: number;
  checks?: Record<string, boolean>;
}

export interface ToolCallLike {
  name: string;
  resultMetadata?: Record<string, unknown> | null;
}

export interface FileFactCorrection {
  kind: 'page_size' | 'page_count';
  from: string;
  to: string;
}

export interface ReconciledFileFacts {
  text: string;
  changed: boolean;
  corrections: FileFactCorrection[];
}

const PAGE_SIZE_CUE =
  /(s[íi][ðd]ust[æa]r[ðd]|st[æa]r[ðd]\s+s[íi][ðd]u|bla[ðd]st[æa]r[ðd]|skjalst[æa]r[ðd]|page\s*(?:size|dimensions?)|paper\s*size|dimensions?)/iu;

const DOCUMENT_CUE = /(pdf|skjal|bla[ðd]s[íi][ðd]|document|drawing|teikning)/iu;

/** A W×H pair, with optional units on either side. */
const DIMENSION_PAIR =
  /(?<![\p{L}\d])(\d{2,5})(\s*(?:pt|punktar?|points?))?\s*([×xX*])\s*(\d{2,5})(\s*(?:pt|punktar?|points?))?(?![\p{L}\d])/gu;

const PAGE_COUNT = /(?<![\p{L}\d])(\d{1,4})\s*(bla[ðd]s[íi][ðd]ur|s[íi][ðd]ur|pages)(?![\p{L}])/giu;

function near(text: string, start: number, end: number, cue: RegExp, radius = 80): boolean {
  const window = text.slice(Math.max(0, start - radius), Math.min(text.length, end + radius));
  return cue.test(window);
}

function numberFrom(value: unknown): number | undefined {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

function nearlyEqual(a: number, b: number): boolean {
  return Math.abs(a - b) < 1;
}

/** Every professional file tool whose result carries app-verified facts. */
const FILE_FACT_TOOLS = new Set([
  'annotate_pdf',
  'create_pdf',
  'create_docx',
  'edit_docx',
  'export_docx_pdf',
  'create_xlsx',
  'edit_xlsx',
  'create_pptx',
  'edit_image',
]);

/** Verified facts from APPLIED file-tool calls only. */
export function verifiedFileFactsFromCalls(calls: readonly ToolCallLike[] = []): VerifiedFileFact[] {
  const facts: VerifiedFileFact[] = [];
  for (const call of calls) {
    if (!call?.name || !FILE_FACT_TOOLS.has(call.name)) continue;
    const meta = call.resultMetadata ?? {};
    if (meta.notApplied === true || meta.partial === true) continue;
    const documentId = String(meta.documentId ?? '').trim();
    if (!documentId) continue;
    // New file tools carry `metadata.fileFacts`; the original annotate_pdf
    // receipt placed the same facts at the top level. Read both rather than
    // losing the verified values for a result stored before this increment.
    const raw = (meta.fileFacts && typeof meta.fileFacts === 'object'
      ? (meta.fileFacts as Record<string, any>)
      : {
          page: meta.page,
          pageCount: meta.pageCount,
          pageRect: meta.pageRect,
          pageSizes: meta.pageSizes,
          slideCount: meta.slideCount,
          sheetNames: meta.sheetNames,
          calculationEngine: meta.calculationEngine,
          width: meta.width,
          height: meta.height,
        }) as Record<string, any>;
    const rect = raw.pageRect as { width?: unknown; height?: unknown } | undefined;
    const size = Array.isArray(raw.pageSizes) && raw.pageSizes[0] ? raw.pageSizes[0] : undefined;
    const pageWidth = numberFrom(rect?.width) ?? numberFrom(size?.width) ?? 0;
    const pageHeight = numberFrom(rect?.height) ?? numberFrom(size?.height) ?? 0;
    const format = String(meta.format ?? '').trim();
    const sheetNames = Array.isArray(raw.sheetNames) ? raw.sheetNames.map(String) : undefined;
    facts.push({
      tool: call.name,
      format,
      documentId,
      sourceDocumentId: String(meta.sourceDocumentId ?? '').trim(),
      sourceName: String(meta.sourceName ?? '').trim(),
      outputName: String(meta.outputName ?? '').trim() || undefined,
      libraryPath: String(meta.libraryPath ?? '').trim() || undefined,
      page: numberFrom(raw.page) ?? 1,
      pageWidth,
      pageHeight,
      pageCount: numberFrom(raw.pageCount),
      slideCount: numberFrom(raw.slideCount),
      sheetNames,
      calculationEngine: typeof raw.calculationEngine === 'string' ? raw.calculationEngine : undefined,
      width: numberFrom(raw.width),
      height: numberFrom(raw.height),
      checks:
        meta.checks && typeof meta.checks === 'object'
          ? (meta.checks as Record<string, boolean>)
          : undefined,
    });
  }
  return facts;
}

/**
 * Replace a model-authored measurement that contradicts the verified metadata.
 * Values are rounded for the replacement because a PDF page size is reported in
 * whole points by the worker and the receipt; a fractional verified size is
 * formatted without inventing precision.
 *
 * When the contradiction sits inside a parenthetical (the live answer's shape),
 * the WHOLE parenthetical is replaced with the verified size. That is what stops
 * a model's self-doubting fragment from surviving beside the correction.
 */
export function reconcileVerifiedFileMeasurements(
  text: string,
  facts: readonly VerifiedFileFact[],
  language: 'is' | 'en' = 'is'
): ReconciledFileFacts {
  let output = String(text ?? '');
  const corrections: FileFactCorrection[] = [];
  if (!output || facts.length === 0) {
    return { text: output, changed: false, corrections };
  }

  // Only a PDF page dimension can correct a model's page-size claim. A DOCX or
  // image has no page geometry here, and pageWidth 0 must never be treated as a
  // contradiction of anything.
  const dimensioned = facts.filter((entry) => entry.pageWidth > 0 && entry.pageHeight > 0);
  if (dimensioned.length === 0) {
    return { text: output, changed: false, corrections };
  }
  const fact = dimensioned[dimensioned.length - 1];
  const W = Math.round(fact.pageWidth);
  const H = Math.round(fact.pageHeight);
  const sizeLabel = language === 'is' ? `síðustærð ${W} × ${H} pt` : `page size ${W} × ${H} pt`;

  type Range = { start: number; end: number; replacement: string; correction: FileFactCorrection };
  const ranges: Range[] = [];

  DIMENSION_PAIR.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = DIMENSION_PAIR.exec(output)) !== null) {
    const full = match[0];
    const a = Number(match[1]);
    const b = Number(match[4]);
    if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
    if (nearlyEqual(a, W) && nearlyEqual(b, H)) continue;
    const start = match.index;
    const end = start + full.length;
    const sizeCue = near(output, start, end, PAGE_SIZE_CUE);
    const oneSideMatches = nearlyEqual(a, W) || nearlyEqual(b, H);
    // A placement ("72 × 200 pt") does not name a page size and matches neither
    // verified dimension. Leave it untouched.
    if (!sizeCue && !oneSideMatches) continue;

    // Prefer replacing the enclosing parenthetical, where the model's unsure
    // fragments live. Bounded and same-line only.
    const open = output.lastIndexOf('(', start);
    const close = output.indexOf(')', end);
    const sameLine =
      open !== -1 &&
      close !== -1 &&
      close - open <= 400 &&
      !output.slice(open, start).includes('\n') &&
      !output.slice(end, close).includes('\n');
    if (sameLine) {
      ranges.push({
        start: open,
        end: close + 1,
        replacement: `(${sizeLabel})`,
        correction: { kind: 'page_size', from: output.slice(open, close + 1), to: `(${sizeLabel})` },
      });
      continue;
    }

    const sep = String(match[3]);
    const sepIndex = full.indexOf(sep);
    if (sepIndex <= 0) continue;
    const before = full.slice(0, sepIndex).replace(/\d{2,5}/, String(W));
    const after = full.slice(sepIndex + sep.length).replace(/\d{2,5}/, String(H));
    const replacement = `${before}${sep}${after}`;
    ranges.push({
      start,
      end,
      replacement,
      correction: { kind: 'page_size', from: full, to: replacement },
    });
  }

  // Apply last-to-first so earlier indices stay valid.
  for (const range of [...ranges].sort((a, b) => b.start - a.start)) {
    output = output.slice(0, range.start) + range.replacement + output.slice(range.end);
    corrections.push(range.correction);
  }

  if (fact.pageCount) {
    const verifiedCount = fact.pageCount;
    const countRanges: Range[] = [];
    PAGE_COUNT.lastIndex = 0;
    let countMatch: RegExpExecArray | null;
    while ((countMatch = PAGE_COUNT.exec(output)) !== null) {
      const claimed = Number(countMatch[1]);
      if (!Number.isFinite(claimed) || claimed === verifiedCount) continue;
      const start = countMatch.index;
      const end = start + countMatch[0].length;
      // Only a page-count statement about a document, never an unrelated "3
      // pages" in a list of steps.
      if (!near(output, start, end, DOCUMENT_CUE, 120)) continue;
      const replacement = countMatch[0].replace(String(countMatch[1]), String(verifiedCount));
      countRanges.push({
        start,
        end,
        replacement,
        correction: { kind: 'page_count', from: countMatch[0], to: replacement },
      });
    }
    for (const range of [...countRanges].sort((a, b) => b.start - a.start)) {
      output = output.slice(0, range.start) + range.replacement + output.slice(range.end);
      corrections.push(range.correction);
    }
  }

  return { text: output, changed: corrections.length > 0, corrections };
}

/** A short app-authored line naming the authoritative facts. */
export function describeVerifiedFileFact(fact: VerifiedFileFact, is = true): string {
  const name = fact.outputName || fact.documentId;
  const bits: string[] = [];
  if (fact.pageWidth > 0 && fact.pageHeight > 0) {
    bits.push(
      is
        ? `síðustærð ${Math.round(fact.pageWidth)} × ${Math.round(fact.pageHeight)} pt`
        : `page size ${Math.round(fact.pageWidth)} × ${Math.round(fact.pageHeight)} pt`
    );
  }
  if (fact.pageCount) bits.push(is ? `${fact.pageCount} síða/síður` : `${fact.pageCount} page(s)`);
  if (fact.slideCount) bits.push(is ? `${fact.slideCount} skyggnur` : `${fact.slideCount} slide(s)`);
  if (fact.sheetNames?.length) bits.push(`${fact.sheetNames.join(', ')}`);
  if (fact.calculationEngine) bits.push(is ? `reiknað af ${fact.calculationEngine}` : `calculated by ${fact.calculationEngine}`);
  if (fact.width && fact.height) bits.push(`${Math.round(fact.width)} × ${Math.round(fact.height)} px`);
  const detail = bits.length ? ` — ${bits.join(', ')}` : '';
  return is
    ? `Staðfest skrá: ${name}${detail}. Upprunalega skjalið er óbreytt.`
    : `Verified file: ${name}${detail}. The original is unchanged.`;
}
