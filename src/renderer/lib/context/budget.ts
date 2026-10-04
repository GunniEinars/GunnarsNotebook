/**
 * ATLAS RUNTIME STAGE 6 — ONE SHARED DETERMINISTIC BUDGET ALLOCATOR.
 *
 * Budgets are HARD CAPS, not targets, and the GLOBAL bundle cap always wins
 * (§18). Category ceilings COMPETE inside the global cap; they are never summed
 * past it. The allocator owns both caps so no producer can silently spend a
 * budget of its own and overflow the total.
 *
 * Frozen constants:
 *   • LOCAL  ContextBundle hard cap  = 1,600 chars (§18.1, Correction 12)
 *   • CLOUD  ContextBundle hard cap  = 4,000 chars (§18.2, Correction 13)
 *
 * Suggested local ceilings (ceilings, not guaranteed allocations) are the
 * frozen table of §18.1. The cloud ceilings are competing ceilings of the same
 * shape under the larger cap.
 *
 * Trimming is deterministic: candidates arrive in the profile's precedence
 * order (higher-priority kinds first — `dedupe.compareCandidates`), and lower
 * priority candidates are dropped first. Overflow is never silent: the plan
 * reports what it dropped and by how many.
 */

import { profileOf } from './profiles';
import type {
  ContextCandidate,
  ContextCandidateKind,
  ContextProfileId,
  ContextRuntime,
} from './types';

/** The frozen local hard render cap inside the ContextBundle. */
export const LOCAL_CONTEXT_BUNDLE_CAP = 1600;
/** The frozen cloud hard render cap inside the ContextBundle. */
export const CLOUD_CONTEXT_BUNDLE_CAP = 4000;

/**
 * Local category ceilings (§18.1). The global 1,600 cap dominates them; when
 * the sum of categories exceeds the cap, lower-priority kinds are trimmed
 * first.
 */
export const LOCAL_KIND_CEILINGS: Readonly<Record<ContextCandidateKind, number>> = {
  current_object: 180,
  working_set: 200,
  canonical_state: 300,
  project_evidence: 250,
  durable_user_memory: 200,
  open_loop: 150,
  conversation_continuity: 180,
  work_product_ref: 100,
};

/**
 * Cloud category ceilings. The architecture fixes the cloud CAP (4,000) and
 * leaves the per-category values as competing ceilings (§18.2); these mirror
 * the local shape with more room and still sum below the cap.
 */
export const CLOUD_KIND_CEILINGS: Readonly<Record<ContextCandidateKind, number>> = {
  current_object: 360,
  working_set: 400,
  canonical_state: 700,
  project_evidence: 600,
  durable_user_memory: 500,
  open_loop: 360,
  conversation_continuity: 400,
  work_product_ref: 280,
};

export interface ContextBudget {
  runtime: ContextRuntime;
  capChars: number;
  ceilings: Readonly<Record<ContextCandidateKind, number>>;
}

/**
 * Resolve the shared budget for a profile (its default runtime, or an override).
 *
 * An explicit override must be exactly `'local'` or `'cloud'`. An unknown value
 * is a programming error — like an unknown profile — and FAILS CLOSED by
 * throwing rather than falling through to the broader cloud cap. (The old
 * `resolved === 'local' ? … : cloud` shape silently treated any typo as cloud,
 * which is fail-open on a hard resource limit.)
 */
export function budgetFor(profileId: ContextProfileId, runtime?: ContextRuntime): ContextBudget {
  let resolved: ContextRuntime;
  if (runtime === undefined) {
    resolved = profileOf(profileId).runtime;
  } else if (runtime === 'local' || runtime === 'cloud') {
    resolved = runtime;
  } else {
    throw new Error(
      `[ContextBundle] Invalid runtime override: ${String(runtime)} (expected 'local' or 'cloud')`
    );
  }
  return resolved === 'local'
    ? { runtime: 'local', capChars: LOCAL_CONTEXT_BUNDLE_CAP, ceilings: LOCAL_KIND_CEILINGS }
    : { runtime: 'cloud', capChars: CLOUD_CONTEXT_BUNDLE_CAP, ceilings: CLOUD_KIND_CEILINGS };
}

/** One renderable candidate: the candidate and the exact line it will produce. */
export interface BudgetEntry {
  candidate: ContextCandidate;
  line: string;
}

export interface BudgetPlan {
  /** Admitted entries, in the order they were offered. */
  included: BudgetEntry[];
  /** Candidates refused for cap/ceiling, keyed by kind. */
  droppedByKind: Record<string, number>;
  /** Characters the rendered, joined text will occupy. */
  usedChars: number;
  /** True when the cap or a ceiling pushed at least one candidate out. */
  overflowPrevented: boolean;
}

/**
 * Plan admission under one budget. `entries` MUST already be in precedence
 * order; this function is deterministic and does not re-order.
 *
 * Each entry costs its line plus one newline. An entry is admitted only when
 * BOTH its kind ceiling and the global cap can absorb it; otherwise it is
 * dropped (counted) and the scan continues, so a lower-priority kind may still
 * use space its higher-priority siblings did not.
 */
export function planContextBudget(
  entries: readonly BudgetEntry[],
  budget: ContextBudget
): BudgetPlan {
  const included: BudgetEntry[] = [];
  const droppedByKind: Record<string, number> = {};
  const usedByKind = new Map<ContextCandidateKind, number>();
  let used = 0;
  let overflowPrevented = false;

  for (const entry of entries) {
    const kind = entry.candidate.kind;
    const cost = entry.line.length + 1;
    const ceiling = budget.ceilings[kind] ?? 0;
    const kindUsed = usedByKind.get(kind) ?? 0;
    if (kindUsed + cost > ceiling || used + cost > budget.capChars) {
      droppedByKind[kind] = (droppedByKind[kind] ?? 0) + 1;
      overflowPrevented = true;
      continue;
    }
    included.push(entry);
    used += cost;
    usedByKind.set(kind, kindUsed + cost);
  }

  const usedChars = included.reduce((sum, entry, index) => {
    return sum + entry.line.length + (index === 0 ? 0 : 1);
  }, 0);

  return { included, droppedByKind, usedChars, overflowPrevented };
}
