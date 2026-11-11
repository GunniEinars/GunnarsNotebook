/**
 * Deterministic reading of an IMAGE edit request (2026-11-11).
 *
 * The owner asked for a red frame and received a text label; the next attempt
 * produced a byte-identical copy that Atlas claimed was marked. The worker now
 * verifies pixels, but it also needs to know what the OPERATOR asked for: a
 * model that omits the frame must not be able to satisfy the request with a
 * label. This module reads the operator's own words into a bounded expectation
 * (shape families, colours, an explicit inset, "no text") that the app passes to
 * the worker as `requestedVisual`. It executes nothing and reads no IPC.
 *
 * The expectation is a VERIFICATION input, never a source of authority: the
 * executor still resolves the project and the source document.
 */

import { ownWords } from './quotedSpans';

export type ImageShape = 'rect' | 'circle' | 'line' | 'arrow' | 'highlight' | 'text';

export interface ImageEditExpectation {
  matched: boolean;
  shapes: ImageShape[];
  colors: string[];
  colorFamilies: string[];
  frameInset?: number;
  noText: boolean;
  textRequested: boolean;
  /** A quoted label that is not the source filename, when the user supplied one. */
  explicitText?: string;
}

const EDIT_VERB =
  /(?<!\p{L})(?:merk\p{L}*|breyt\p{L}*|teikn\p{L}*|draw|mark|annotate|edit|modify)(?!\p{L})|\b(?:annotate|edit|draw|mark)\b/iu;

const COLOR_WORDS: Array<{ pattern: RegExp; value: string; family: string }> = [
  { pattern: /(?<!\p{L})(?:rauð\p{L}*|raud\p{L}*|red)(?!\p{L})/iu, value: '#C00000', family: 'red' },
  { pattern: /(?<!\p{L})(?:blá\p{L}*|bla\p{L}*|blue)(?!\p{L})/iu, value: '#0055AA', family: 'blue' },
  { pattern: /(?<!\p{L})(?:græn\p{L}*|graen\p{L}*|green)(?!\p{L})/iu, value: '#008000', family: 'green' },
  { pattern: /(?<!\p{L})(?:gul\p{L}*|yellow)(?!\p{L})/iu, value: '#FFCC00', family: 'yellow' },
  { pattern: /(?<!\p{L})(?:svart\p{L}*|black)(?!\p{L})/iu, value: '#000000', family: 'black' },
  { pattern: /(?<!\p{L})(?:hvít\p{L}*|hvit\p{L}*|white)(?!\p{L})/iu, value: '#FFFFFF', family: 'white' },
  { pattern: /(?<!\p{L})(?:appelsínu\p{L}*|orange)(?!\p{L})/iu, value: '#ED7D31', family: 'orange' },
  { pattern: /(?<!\p{L})(?:fjólublá\p{L}*|purple)(?!\p{L})/iu, value: '#7030A0', family: 'purple' },
  { pattern: /(?<!\p{L})(?:grá\p{L}*|gra\p{L}*|gr[ae]y)(?!\p{L})/iu, value: '#808080', family: 'gray' },
];

const HEX_COLOR = /#([0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b/g;
const QUOTED = /[„“"']([^„“"'\n]{2,160})[”“"']/gu;

const NO_TEXT =
  /(?:ekki\s+(?:setja|bæta|skrifa|hafa)\s+texta|engum\s+texta|án\s+texta|no\s+text|without\s+(?:any\s+)?text)/iu;

const NUMBER_NEAR_EDGE =
  /(\d{1,5})\s*(?:px|pix(?:el)?s?|pixlum|pixla|punkt(?:ar|um)?|pt)\b/giu;
const EDGE_CONTEXT = /(?:innan|inside|edge|jaðar|jaðri|border|from\s+the\s+edge|frá\s+jaðri)/iu;

function unique<T>(values: T[]): T[] {
  return values.filter((value, index) => values.indexOf(value) === index);
}

function explicitTextOf(raw: string, own: string): string | undefined {
  const quoted = [...raw.matchAll(QUOTED)].map((m) => m[1].trim());
  // The source document is named in quotes too; the annotation label is the
  // quoted span that is NOT a file reference and is not part of the instruction
  // nouns. Prefer a span near a text/label noun.
  const candidates = quoted.filter((value) => !/\.[a-z0-9]{2,6}$/iu.test(value));
  const labelled = candidates.find((value) => {
    const index = own.indexOf(value);
    return index >= 0;
  });
  const best = labelled ?? candidates.sort((a, b) => b.length - a.length)[0];
  return best && best.length <= 160 ? best : undefined;
}

function insetOf(own: string): number | undefined {
  for (const match of own.matchAll(NUMBER_NEAR_EDGE)) {
    const index = match.index ?? 0;
    const window = own.slice(Math.max(0, index - 70), index + match[0].length + 70);
    if (!EDGE_CONTEXT.test(window)) continue;
    const value = Number.parseInt(match[1], 10);
    if (Number.isFinite(value) && value >= 0 && value <= 2000) return value;
  }
  // "40 px inset" / "innskot 40" — the noun carries the context on its own.
  const explicit = own.match(/(?:inset|innskot)\s*[:=]?\s*(\d{1,5})/iu);
  if (explicit) {
    const value = Number.parseInt(explicit[1], 10);
    if (Number.isFinite(value) && value >= 0 && value <= 2000) return value;
  }
  return undefined;
}

/**
 * Read the operator's image-edit expectation. `matched: false` means the turn is
 * not an explicit image annotation; the worker then applies only its normal
 * operation verification.
 */
export function parseImageEditExpectation(message: string): ImageEditExpectation {
  const raw = String(message ?? '').trim();
  const own = ownWords(raw);
  const empty: ImageEditExpectation = {
    matched: false,
    shapes: [],
    colors: [],
    colorFamilies: [],
    noText: false,
    textRequested: false,
  };
  if (!raw || !own) return empty;
  if (!EDIT_VERB.test(own) && !EDIT_VERB.test(raw)) return empty;
  // An explicit prohibition is not an edit request; the worker/handler refuses
  // the write before this expectation could be used.
  if (/(?<!\p{L})(?:ekki|do\s+not|don['’]t|no)\s+(?:merktu|merkja|breyttu|breyta|edit|draw|annotate)(?!\p{L})/iu.test(raw)) {
    return empty;
  }

  const shapes: ImageShape[] = [];
  if (/(?<!\p{L})(?:ramm\p{L}*|frame\p{L}*|border\p{L}*|outline\p{L}*|kass\p{L}*)(?!\p{L})/iu.test(own)) {
    shapes.push('rect');
  } else if (/(?<!\p{L})(?:rétthyrn\p{L}*|rectangle\p{L}*|rect\p{L}*|box\p{L}*)(?!\p{L})/iu.test(own)) {
    shapes.push('rect');
  }
  if (/(?<!\p{L})(?:hring\p{L}*|circle\p{L}*|ellipse\p{L}*|oval\p{L}*)(?!\p{L})/iu.test(own)) shapes.push('circle');
  if (/(?<!\p{L})(?:ör\p{L}*|arrow\p{L}*)(?!\p{L})/iu.test(own)) shapes.push('arrow');
  else if (/(?<!\p{L})(?:lín\p{L}*|lin\p{L}*|line\p{L}*)(?!\p{L})/iu.test(own)) shapes.push('line');
  if (/(?<!\p{L})(?:hápunkt\p{L}*|highlight\p{L}*|marker\p{L}*)(?!\p{L})/iu.test(own)) shapes.push('highlight');

  const noText = NO_TEXT.test(raw);
  const textRequested = !noText && /(?<!\p{L})(?:text|letur|label)\p{L}*(?!\p{L})/iu.test(raw);
  if (textRequested) shapes.push('text');

  const colors: string[] = [];
  const colorFamilies: string[] = [];
  for (const match of own.matchAll(HEX_COLOR)) {
    const value = match[1];
    colors.push(value.length === 3
      ? `#${value.split('').map((c) => c + c).join('')}`.toUpperCase()
      : `#${value.toUpperCase()}`);
  }
  for (const entry of COLOR_WORDS) {
    if (entry.pattern.test(own)) {
      colors.push(entry.value);
      colorFamilies.push(entry.family);
    }
  }

  const frameInset = insetOf(own);
  const explicitText = textRequested ? explicitTextOf(raw, own) : undefined;
  return {
    matched: shapes.length > 0 || colors.length > 0,
    shapes: unique(shapes),
    colors: unique(colors),
    colorFamilies: unique(colorFamilies),
    ...(frameInset !== undefined ? { frameInset } : {}),
    noText,
    textRequested,
    ...(explicitText ? { explicitText } : {}),
  };
}

function shapeOfOperation(value: any): string {
  const raw = String(value?.kind ?? value?.shape ?? value?.type ?? '').trim().toLowerCase();
  const aliases: Record<string, string> = {
    rectangle: 'rect',
    rect: 'rect',
    box: 'rect',
    square: 'rect',
    frame: 'frame',
    border: 'frame',
    outline: 'frame',
    rammi: 'frame',
    ramma: 'frame',
    circle: 'circle',
    ellipse: 'circle',
    oval: 'circle',
    hringur: 'circle',
    line: 'line',
    lína: 'line',
    lina: 'line',
    arrow: 'arrow',
    ör: 'arrow',
    highlight: 'highlight',
    highlighter: 'highlight',
    marker: 'highlight',
    text: 'text',
    label: 'text',
    texti: 'text',
    letur: 'text',
  };
  return aliases[raw] ?? raw;
}

function operationShapes(op: any): string[] {
  if (!op || typeof op !== 'object') return [];
  const nested = Array.isArray(op.annotations) && op.annotations.length ? op.annotations : null;
  if (nested) return nested.map((item: any) => shapeOfOperation(item));
  const shape = shapeOfOperation(op);
  if (shape === 'annotate' || shape === 'annotation') {
    if (op.x2 !== undefined && op.y2 !== undefined) return ['line'];
    if (op.inset !== undefined || op.margin !== undefined) return ['frame'];
    if (op.width !== undefined || op.height !== undefined) return ['rect'];
    if (op.text) return ['text'];
    return [];
  }
  return [shape];
}

/** Does the model's operation list already contain this requested shape? */
export function imageOperationsIncludeShape(operations: unknown, shape: ImageShape): boolean {
  const rows = Array.isArray(operations) ? operations : [];
  for (const op of rows) {
    for (const found of operationShapes(op)) {
      if (found === shape) return true;
      if (shape === 'rect' && (found === 'frame' || found === 'rectangle')) return true;
      if (shape === 'text' && found === 'label') return true;
    }
  }
  return false;
}

export interface AugmentedImageOperations {
  operations: any[];
  augmented: boolean;
}

/**
 * Complete a frame that the operator specified exactly (shape + colour + inset)
 * but the model omitted.
 *
 * This is not the model's decision: the operator named a frame and the inset, so
 * the application can draw it deterministically. A model that DID supply a frame
 * is left untouched; its frame is then verified against the requested colour and
 * edge position, and a wrong one is refused rather than silently corrected.
 */
export function augmentImageOperations(
  operations: unknown,
  expectation: ImageEditExpectation
): AugmentedImageOperations {
  const rows = Array.isArray(operations) ? [...operations] : [];
  if (!expectation.matched) return { operations: rows, augmented: false };
  const wantsFrame = expectation.shapes.includes('rect');
  if (!wantsFrame || expectation.frameInset === undefined) {
    return { operations: rows, augmented: false };
  }
  if (imageOperationsIncludeShape(rows, 'rect')) {
    return { operations: rows, augmented: false };
  }
  rows.push({
    kind: 'frame',
    inset: expectation.frameInset,
    color: expectation.colors[0] ?? '#C00000',
    lineWidth: 4,
  });
  return { operations: rows, augmented: true };
}
