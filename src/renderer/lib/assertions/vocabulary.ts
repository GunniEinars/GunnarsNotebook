/**
 * STAGE 6 — ASSERTION VOCABULARY.
 *
 * The column-value vocabularies ARE the frozen Stage-5 vocabularies (imported,
 * never retyped — architecture §7, risk R1). Only the assertion-specific
 * vocabularies (scope, origin, status) are declared here; the four semantic
 * axes spread from `evidence/vocabulary.ts` / `evidence/types.ts`.
 *
 * The fail-closed manual defaults are the §11.2 contract: arbitrary text the
 * user typed is NOT thereby `observed`, `confirmed`, `current` or
 * `project_evidence`.
 */

import {
  CURRENTNESS_STATES,
  EVIDENCE_BASES,
  SOURCE_CLASSES,
} from '../evidence/vocabulary';
import { EVIDENCE_EPISTEMIC_STATES } from '../evidence/types';
import type {
  AssertionOrigin,
  AssertionScope,
  AssertionStatus,
} from './types';

export const ASSERTION_SCOPES: readonly AssertionScope[] = ['project', 'global'];
export const ASSERTION_ORIGINS: readonly AssertionOrigin[] = ['user_promoted', 'user_manual'];
export const ASSERTION_STATUSES: readonly AssertionStatus[] = ['active', 'retracted'];

/**
 * The source types `promote_memory` can resolve to a REAL row. Deliberately
 * short: every entry must have a canonical resolver in `repository.ts`. An
 * unsupported type is refused, never guessed.
 */
export const ASSERTION_PROMOTION_SOURCE_TYPES = ['conversation', 'communication'] as const;

/** The Stage-5 axis vocabularies, re-exported for assertion consumers. */
export const ASSERTION_SOURCE_CLASSES = SOURCE_CLASSES;
export const ASSERTION_EVIDENCE_BASES = EVIDENCE_BASES;
export const ASSERTION_EPISTEMIC_STATES = EVIDENCE_EPISTEMIC_STATES;
export const ASSERTION_CURRENTNESS_STATES = CURRENTNESS_STATES;

/**
 * The fail-closed defaults for a manually entered assertion (§11.2).
 * Deliberately NOT `observed`, `confirmed`, `current` or `project_evidence`.
 */
export const MANUAL_ASSERTION_DEFAULTS = {
  sourceClass: 'unknown',
  evidenceBasis: 'reported_information',
  epistemic: 'unknown',
  currentness: 'unknown',
} as const;

/**
 * The promotion default for a missing or untrusted axis. Promotion copies; it
 * never guesses, so an absent axis is `unknown` — not the manual default and
 * not `current`.
 */
export const PROMOTED_AXIS_FALLBACK = 'unknown' as const;

export function isAssertionScope(value: unknown): value is AssertionScope {
  return typeof value === 'string' && (ASSERTION_SCOPES as readonly string[]).includes(value);
}

export function isAssertionOrigin(value: unknown): value is AssertionOrigin {
  return typeof value === 'string' && (ASSERTION_ORIGINS as readonly string[]).includes(value);
}

export function isAssertionStatus(value: unknown): value is AssertionStatus {
  return typeof value === 'string' && (ASSERTION_STATUSES as readonly string[]).includes(value);
}

/**
 * Is this a real Stage-5 member? Used to fail a promotion axis closed to
 * `unknown` rather than storing an invented value (the `registerStatusParity`
 * lesson: a fixture that uses an invented value proves nothing).
 */
export function isSourceClass(value: unknown): boolean {
  return typeof value === 'string' && (SOURCE_CLASSES as readonly string[]).includes(value);
}

export function isEvidenceBasis(value: unknown): boolean {
  return typeof value === 'string' && (EVIDENCE_BASES as readonly string[]).includes(value);
}

export function isEvidenceEpistemic(value: unknown): boolean {
  return typeof value === 'string' && (EVIDENCE_EPISTEMIC_STATES as readonly string[]).includes(value);
}

export function isCurrentness(value: unknown): boolean {
  return typeof value === 'string' && (CURRENTNESS_STATES as readonly string[]).includes(value);
}
