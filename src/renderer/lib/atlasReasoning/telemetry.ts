/**
 * Reasoning observability — bounded, content-free evidence of what Atlas chose.
 *
 * WHY THIS EXISTS
 *
 * The whole point of adaptive reasoning is that Atlas decides, so the question
 * that will be asked is "what did it decide, and why?". A decision that leaves
 * no trace cannot be tuned or audited. This records one row per resolved
 * request: the route, the mode, the task class, the band asked for, the ceiling
 * in force and the effective provider effort.
 *
 * WHAT IT DELIBERATELY DOES NOT HOLD
 *
 * No prompt, no reply, no document text — only the identifiers, the bounded
 * enums and the effort words. Nothing here is a secret, so it is safe to log and
 * safe to persist in memory. The ring is capped so a long session cannot grow
 * without bound, and it is in-memory only: this is diagnostic, not a record.
 */

export interface ReasoningDecision {
  provider: string;
  model: string;
  mode: 'auto' | 'manual' | 'override';
  taskClass: string;
  requestedBand: string | null;
  ceiling: string | null;
  effective: string | null;
  capability: 'unsupported' | 'unknown' | 'configurable';
  source: string;
  at: number;
}

/** How many decisions are retained. Oldest are dropped first. */
export const MAX_REASONING_DECISIONS = 200;

const ring: ReasoningDecision[] = [];
/** Log once per route+mode+ceiling so a busy turn does not flood the app log. */
const logged = new Set<string>();

/** Record one decision. Never throws; observability must not break a request. */
export function recordReasoningDecision(decision: ReasoningDecision): void {
  try {
    ring.push(decision);
    if (ring.length > MAX_REASONING_DECISIONS) ring.splice(0, ring.length - MAX_REASONING_DECISIONS);
    const key = [decision.provider, decision.model, decision.mode, decision.ceiling ?? 'none'].join('|');
    if (!logged.has(key)) {
      logged.add(key);
      void import('../../store/useLogStore')
        .then(({ appLog }) =>
          appLog(
            '[AtlasReasoning]',
            `${decision.provider}/${decision.model} mode=${decision.mode} class=${decision.taskClass} ` +
              `band=${decision.requestedBand ?? '—'} ceiling=${decision.ceiling ?? '—'} ` +
              `→ ${decision.effective ?? 'no field'} (${decision.source})`,
          ),
        )
        .catch(() => {
          // A missing log store is not a reasoning failure.
        });
    }
  } catch {
    // Never let diagnostics break a request.
  }
}

export function getReasoningDecisions(): readonly ReasoningDecision[] {
  return ring;
}

export function __resetReasoningDecisions(): void {
  ring.length = 0;
  logged.clear();
  budgetRing.length = 0;
  budgetLogged.clear();
}

/**
 * One reasoning-BUDGET decision (3.79.23). The policy record above answers
 * "which effort"; this answers "how much completion allowance did that effort
 * need, and was it clamped". Content-free: counts, enums and booleans only.
 */
export interface ReasoningBudgetDecision {
  provider: string;
  model: string;
  semantics: string;
  effort: string | null;
  /** The desired VISIBLE output budget, unchanged by the reserve. */
  visibleBudget: number;
  requestedReserve: number;
  effectiveReserve: number;
  effectiveBudget: number;
  modelMaxOutput: number | null;
  clamped: boolean;
  clampReason: string | null;
  insufficientVisibleCapacity: boolean;
  at: number;
}

/** How many budget decisions are retained. Oldest are dropped first. */
export const MAX_REASONING_BUDGETS = 200;

const budgetRing: ReasoningBudgetDecision[] = [];
const budgetLogged = new Set<string>();

/** Record one budget decision. Never throws. */
export function recordReasoningBudget(decision: ReasoningBudgetDecision): void {
  try {
    budgetRing.push(decision);
    if (budgetRing.length > MAX_REASONING_BUDGETS) {
      budgetRing.splice(0, budgetRing.length - MAX_REASONING_BUDGETS);
    }
    const key = [decision.provider, decision.model, decision.semantics, decision.clamped ? 'clamped' : 'ok'].join('|');
    if (!budgetLogged.has(key)) {
      budgetLogged.add(key);
      void import('../../store/useLogStore')
        .then(({ appLog }) =>
          appLog(
            '[AtlasReasoning]',
            `${decision.provider}/${decision.model} budget semantics=${decision.semantics} ` +
              `effort=${decision.effort ?? '—'} visible=${decision.visibleBudget} ` +
              `reserve=${decision.effectiveReserve}/${decision.requestedReserve} total=${decision.effectiveBudget}` +
              `${decision.clamped ? ` CLAMPED(${decision.clampReason})` : ''}` +
              `${decision.insufficientVisibleCapacity ? ' INSUFFICIENT_VISIBLE_CAPACITY' : ''}`,
          ),
        )
        .catch(() => {
          // A missing log store is not a budget failure.
        });
    }
  } catch {
    // Never let diagnostics break a request.
  }
}

export function getReasoningBudgetDecisions(): readonly ReasoningBudgetDecision[] {
  return budgetRing;
}

/** Test seam — clear the budget ring. */
export function __resetReasoningBudgetDecisions(): void {
  budgetRing.length = 0;
  budgetLogged.clear();
}
