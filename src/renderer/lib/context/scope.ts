/**
 * ATLAS RUNTIME STAGE 6 — STRUCTURAL PROJECT SCOPE.
 *
 * Isolation is STRUCTURAL, not score-based (§12, Correction 15). This is the
 * first filter in the pipeline and it runs BEFORE ranking and budgeting: a
 * foreign row is DROPPED, never admitted with a lower weight. There is no
 * "Project B candidate gets a lower score in Project A" — a bundle built for
 * Project A never contains Project B's row, and a foreign candidate cannot
 * compete for the budget.
 *
 * The three scopes:
 *   • `project`      — requires a `projectId` and is visible only when it
 *                      equals the effective project. Anything else is foreign.
 *   • `global`       — crosses the boundary only because it was explicitly
 *                      created global. Kind permission is still the profile's
 *                      job (`profiles.ts`); this filter only admits it.
 *   • `conversation` — visible only for the CURRENT conversation, and it is
 *                      continuity: it can never become project evidence.
 *
 * Structural validity (a `project` candidate without a project id, a
 * `conversation` candidate without a conversation id) is refused earlier, in
 * `validateCandidates`; this filter only decides visibility.
 */

import type { ContextCandidate } from './types';

/** The effective scope one bundle is built for. */
export interface ContextScope {
  projectId?: string | null;
  conversationId?: string | null;
}

export type ScopeDropReason = 'foreign_project' | 'foreign_conversation';

export interface ScopedCandidate {
  candidate: ContextCandidate;
  visible: boolean;
  reason?: ScopeDropReason;
}

function nonEmpty(value: string | null | undefined): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

/**
 * Is this candidate structurally visible for this effective scope? A `project`
 * candidate with no effective project (or a different one) is dropped; a
 * `conversation` candidate with no matching conversation is dropped; `global`
 * is admitted and limited by the profile's kind matrix.
 */
export function scopeOfCandidate(candidate: ContextCandidate, scope: ContextScope): ScopedCandidate {
  if (candidate.scope === 'global') {
    return { candidate, visible: true };
  }

  if (candidate.scope === 'conversation') {
    const effective = nonEmpty(scope.conversationId);
    const own = nonEmpty(candidate.conversationId);
    if (!effective || !own || effective !== own) {
      return { candidate, visible: false, reason: 'foreign_conversation' };
    }
    return { candidate, visible: true };
  }

  // `project`
  const effective = nonEmpty(scope.projectId);
  const own = nonEmpty(candidate.projectId);
  if (!effective || !own || effective !== own) {
    return { candidate, visible: false, reason: 'foreign_project' };
  }
  return { candidate, visible: true };
}

/** Apply the structural scope filter to every candidate, preserving order. */
export function filterByScope(
  candidates: readonly ContextCandidate[],
  scope: ContextScope
): ScopedCandidate[] {
  return candidates.map((candidate) => scopeOfCandidate(candidate, scope));
}
