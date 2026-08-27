/**
 * What "open" means for a risk — in one place.
 *
 * This is `taskStatus.ts`'s lesson repeated on a register that had no guard.
 * The check `risk.status === 'open'` was written out ~15 times across the
 * renderer: the register's own counters, the dashboard summary row, the PM
 * briefing, the task intel panel, the weekly status report, the daily digest,
 * Atlas's urgency scoring, the risk→task chain rule and the hand-over document.
 *
 * Rust stores `status` as a free-text column, and two different enums were
 * declared for it in the frontend:
 *
 *   RiskRegister.tsx      'open' | 'mitigated' | 'closed' | 'accepted'
 *   scheduleRiskService   'open' | 'mitigating' | 'closed' | 'occurred'
 *
 * So `mitigating` — a real, reachable status — matched NONE of the fifteen
 * `=== 'open'` checks. On the live Menningarhúsið í Skagafirði project the
 * highest-scoring risk in the register (score 25, "Mikil vexti á fjárfærslum
 * vegna frammáttu á samningi") was therefore counted nowhere: not in the open
 * count, not in the critical count, not in Atlas's urgency score, not in the
 * weekly report, and not in the hand-over PDF. A risk actively being mitigated
 * is the one most likely to need the incoming owner's attention.
 *
 * An unrecognised status counts as OPEN. Losing a risk off the register is
 * far worse than showing one too many — the same asymmetry `taskStatus.ts`
 * settles for tasks. Ask this module, never the string.
 */

export const RISK_STATUSES = ['open', 'mitigating', 'mitigated', 'accepted', 'closed', 'occurred'] as const;
export type RiskStatus = (typeof RISK_STATUSES)[number];

/**
 * Statuses that take a risk off the active register.
 *   • `mitigated` — a control is in place; nothing further is owed.
 *   • `accepted`  — consciously carried, and that is a decision, not an oversight.
 *   • `closed`    — it can no longer occur.
 *
 * `mitigating` is deliberately NOT here: mitigation in progress is unfinished
 * work with an owner. Nor is `occurred`: a risk that materialised has become an
 * issue and needs more attention, not less.
 */
export const TERMINAL_RISK_STATUSES: ReadonlySet<string> = new Set(['mitigated', 'accepted', 'closed']);

/** Off the active register — do not count it as outstanding exposure. */
export function isTerminalRiskStatus(status: string | null | undefined): boolean {
  return TERMINAL_RISK_STATUSES.has((status ?? '').trim().toLowerCase());
}

/** Still live exposure. The replacement for `status === 'open'`. */
export function isOpenRisk(risk: { status?: string | null } | null | undefined): boolean {
  return !isTerminalRiskStatus(risk?.status);
}

/**
 * Actively closed out. Deliberately NOT the inverse of `isOpenRisk` for the
 * caller's convenience — use `isOpenRisk` for "needs attention" and this only
 * when you specifically mean "has been dealt with".
 */
export function isClosedRisk(risk: { status?: string | null } | null | undefined): boolean {
  return isTerminalRiskStatus(risk?.status);
}

/** Risk-matrix score bands, shared so the register, the PDF and Atlas agree. */
export type RiskLevel = 'critical' | 'high' | 'medium' | 'low';

export function riskLevel(score: number | null | undefined): RiskLevel {
  const s = score ?? 0;
  if (s >= 15) return 'critical';
  if (s >= 9) return 'high';
  if (s >= 4) return 'medium';
  return 'low';
}

export const RISK_LEVEL_LABEL: Record<RiskLevel, string> = {
  critical: 'Critical', high: 'High', medium: 'Medium', low: 'Low',
};

export const RISK_LEVEL_COLOR: Record<RiskLevel, string> = {
  critical: '#dc2626', high: '#ea580c', medium: '#ca8a04', low: '#16a34a',
};

/** Shape a risk row can arrive in — camelCase from IPC, snake_case from legacy callers. */
type RiskLike = { status?: string | null; riskScore?: number | null; risk_score?: number | null } | null | undefined;

/**
 * The score, whichever spelling the caller has. Six of the fifteen call sites
 * wrote `r.risk_score ?? r.riskScore ?? 0` by hand and the rest did not, so a
 * legacy row scored 0 in some widgets and correctly in others.
 */
export function riskScoreOf(risk: RiskLike): number {
  return risk?.riskScore ?? risk?.risk_score ?? 0;
}

/** Open AND scoring critical — the combination every escalation path wants. */
export function isCriticalOpenRisk(risk: RiskLike): boolean {
  return isOpenRisk(risk) && riskLevel(riskScoreOf(risk)) === 'critical';
}

/** Open AND scoring high (but not critical). */
export function isHighOpenRisk(risk: RiskLike): boolean {
  return isOpenRisk(risk) && riskLevel(riskScoreOf(risk)) === 'high';
}

/** Map the many things a model or an import calls a status onto ours. */
export function normalizeRiskStatus(raw: string | undefined | null): RiskStatus {
  if (!raw) return 'open';
  const s = String(raw).toLowerCase().replace(/[_-]/g, ' ').trim();
  if (s === 'mitigating' || s === 'in mitigation' || s === 'mitigation in progress' || s === 'treating')
    return 'mitigating';
  if (s === 'mitigated' || s === 'controlled' || s === 'treated') return 'mitigated';
  if (s === 'accepted' || s === 'accept' || s === 'tolerated') return 'accepted';
  if (s === 'closed' || s === 'close' || s === 'resolved' || s === 'retired') return 'closed';
  if (s === 'occurred' || s === 'realised' || s === 'realized' || s === 'materialised' || s === 'materialized')
    return 'occurred';
  return 'open';
}
