/**
 * STAGE 6 — ASSERTION APPLICATION VALIDATION (pure).
 *
 * SQLite expresses the structural CHECKs; these rules are the ones it cannot
 * (architecture §7.1) and they are validated BEFORE a write and on read. The
 * Rust command is the authoritative enforcement point (it owns the connection);
 * this module is the one shared, testable expression of the rules and the
 * pre-flight the repository runs so a refusal is a human reason, not a raw
 * constraint error.
 *
 * Rules: compatible scope, same project, no self-replace, no cycle.
 */

import type { AssertionOrigin, AssertionScope, AssertionStatus, ProjectMemoryAssertion } from './types';

export interface ValidationOk {
  ok: true;
}
export interface ValidationRefusal {
  ok: false;
  reason: string;
}
export type ValidationResult = ValidationOk | ValidationRefusal;

const OK: ValidationOk = { ok: true };
function refuse(reason: string): ValidationRefusal {
  return { ok: false, reason };
}

function nonEmpty(value: string | null | undefined): boolean {
  return typeof value === 'string' && value.trim() !== '';
}

/** A project assertion requires a project; a global assertion must not carry one. */
export function validateScope(scope: AssertionScope, projectId?: string | null): ValidationResult {
  if (scope === 'project') {
    if (!nonEmpty(projectId)) return refuse('a project assertion requires a projectId');
    return OK;
  }
  if (scope === 'global') {
    if (nonEmpty(projectId)) return refuse('a global assertion must not carry a projectId');
    return OK;
  }
  return refuse('scope must be project or global');
}

/** `user_promoted` requires complete provenance; `user_manual` may omit it. */
export function validateOriginProvenance(
  origin: AssertionOrigin,
  provenance?: { sourceType?: string | null; sourceId?: string | null; excerpt?: string | null },
): ValidationResult {
  if (origin !== 'user_promoted') return OK;
  if (!provenance) return refuse('a promoted assertion requires provenance');
  if (!nonEmpty(provenance.sourceType) || !nonEmpty(provenance.sourceId) || !nonEmpty(provenance.excerpt)) {
    return refuse('a promoted assertion requires originSourceType, originSourceId and originExcerpt');
  }
  return OK;
}

/** A retracted assertion may not be `current` (schema CHECK, expressed app-side). */
export function validateRetractedCurrent(
  status: AssertionStatus,
  currentness: string,
): ValidationResult {
  if (status === 'retracted' && currentness === 'current') {
    return refuse('a retracted assertion cannot be current');
  }
  return OK;
}

/** The lineage depth bound — mirrors the Rust walk. */
export const MAX_LINEAGE_DEPTH = 1000;

/**
 * Walk the `replaces_id` chain from `startId`. Returns `'cycle'` when a row is
 * revisited, `'too_deep'` past the bound, `'missing'` when a link is dangling,
 * else `null`.
 */
export function walkLineage(
  existing: readonly ProjectMemoryAssertion[],
  startId: string,
): 'cycle' | 'too_deep' | 'missing' | null {
  const byId = new Map(existing.map((row) => [row.id, row]));
  const seen = new Set<string>();
  let cursor: string | null = startId;
  let steps = 0;
  while (cursor) {
    if (seen.has(cursor)) return 'cycle';
    seen.add(cursor);
    steps += 1;
    if (steps > MAX_LINEAGE_DEPTH) return 'too_deep';
    const row = byId.get(cursor);
    if (!row) return 'missing';
    cursor = row.replacesId ?? null;
  }
  return null;
}

export interface ReplacementInput {
  replacesId?: string | null;
  scope: AssertionScope;
  projectId?: string | null;
  /** The id the new row will carry, when known. */
  newId?: string | null;
}

/**
 * Validate a proposed correction. A correction may only link to a prior of the
 * SAME scope and (for project scope) the SAME project, never itself, and the
 * resulting chain must terminate.
 */
export function validateReplacementLineage(
  existing: readonly ProjectMemoryAssertion[],
  input: ReplacementInput,
): ValidationResult {
  if (!input.replacesId) return OK;
  if (input.newId && input.replacesId === input.newId) {
    return refuse('an assertion cannot replace itself');
  }
  const prior = existing.find((row) => row.id === input.replacesId);
  if (!prior) return refuse('the assertion to replace does not exist');
  if (prior.scope !== input.scope) {
    return refuse(`a ${input.scope} assertion may not replace a ${prior.scope} assertion`);
  }
  if (prior.scope === 'project' && (prior.projectId ?? '') !== (input.projectId ?? '')) {
    return refuse('a replacement must stay within the same project');
  }
  const walk = walkLineage(existing, prior.id);
  if (walk === 'cycle') return refuse('replacement lineage contains a cycle — refused');
  if (walk === 'too_deep') return refuse('replacement lineage is too deep — refused');
  if (walk === 'missing') return refuse('replacement lineage contains a missing link');
  return OK;
}
