/**
 * Deterministic parsing of a FULLY SPECIFIED PDF annotation request
 * (2026-11-10).
 *
 * The app already had the tool, the chat grant, the handler and the worker. Two
 * live DeepSeek runs nevertheless answered "I have no tool that annotates a
 * PDF": with 127 schemas the model did not find the one obscure file tool, and
 * the owner's request completed nothing. When the operator has ALREADY supplied
 * the source document, the page, both coordinates and the annotation text, there
 * is nothing for a model to decide — and a fully specified file operation must
 * not depend on the model noticing a tool. The controller therefore resolves
 * those fields deterministically and executes the SAME `annotate_pdf` handler,
 * through the SAME chat grant, project/lifecycle gate and verification.
 *
 * This module EXECUTES NOTHING and reads no IPC. It recognises only operator
 * text and requires ALL of: the annotation intent, a source (document id or a
 * PDF filename), a page, an explicit x, an explicit y and the annotation text.
 * Anything less falls through to the ordinary model path, which may ask.
 */

import type { TurnIntent } from './intent';
import { isAnnotatePdfRequest } from './fileRequest';
import { looksLikeDocumentReference, quotedValues } from './meetingSourceRoute';

export interface ParsedAnnotationRequest {
  matched: boolean;
  reason: string;
  sourceDocumentId?: string;
  sourceNameHint?: string;
  page?: number;
  x?: number;
  y?: number;
  unit?: 'pt' | 'mm';
  text?: string;
}

const NOT_MATCHED = (reason: string): ParsedAnnotationRequest => ({ matched: false, reason });

const UUID = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i;

function numberFrom(value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  const parsed = Number(String(value).replace(',', '.'));
  return Number.isFinite(parsed) ? parsed : undefined;
}

/**
 * Parse the operator's own instruction. The intent is required so a question or
 * a no-write turn can never reach this shortcut.
 */
export function parseAnnotationRequest(
  message: string,
  intent: TurnIntent | undefined
): ParsedAnnotationRequest {
  const text = String(message ?? '').trim();
  if (!isAnnotatePdfRequest(text, intent)) {
    return NOT_MATCHED('not an annotation request');
  }

  const quoted = quotedValues(text);
  const sourceNameHint = quoted.find((value) => looksLikeDocumentReference(value));
  const idMatch = text.match(UUID);
  const sourceDocumentId = idMatch ? idMatch[0] : undefined;
  if (!sourceDocumentId && !sourceNameHint) {
    return NOT_MATCHED('the request does not name a source document');
  }

  const pageMatch = text.match(/(?:bla[ðd]s[íi][ðd][au]|s[íi][ðd][au]|page|p\.)\s*(\d+)/iu);
  const page = pageMatch ? Number.parseInt(pageMatch[1], 10) : undefined;
  const x = numberFrom(text.match(/\bx\s*[=:]\s*(-?\d+(?:[.,]\d+)?)/iu)?.[1]);
  const y = numberFrom(text.match(/\by\s*[=:]\s*(-?\d+(?:[.,]\d+)?)/iu)?.[1]);
  if (!page || page < 1 || x === undefined || y === undefined) {
    return NOT_MATCHED('page, x and y are not all explicit');
  }
  const unit: 'pt' | 'mm' = /(?:\bmm\b|millimet)/iu.test(text) ? 'mm' : 'pt';

  // The annotation TEXT is a quoted span that is not the source filename. Prefer
  // the one carrying an annotation marker; otherwise the longest remaining span.
  const candidates = quoted.filter((value) => value !== sourceNameHint && !looksLikeDocumentReference(value));
  const preferred = candidates.find((value) => /(?:^|\b)(?:ATH|athugasemd|annotation|comment|merkt|staðfest|stadfest)/iu.test(value));
  const annotationText = preferred ?? [...candidates].sort((a, b) => b.length - a.length)[0];
  if (!annotationText || annotationText.trim().length < 2) {
    return NOT_MATCHED('the annotation text is not explicit');
  }
  if (annotationText.length > 400) {
    return NOT_MATCHED('the annotation text is too long');
  }

  return {
    matched: true,
    reason: 'the operator supplied the source, page, coordinates and text',
    sourceDocumentId,
    sourceNameHint,
    page,
    x,
    y,
    unit,
    text: annotationText.trim(),
  };
}
