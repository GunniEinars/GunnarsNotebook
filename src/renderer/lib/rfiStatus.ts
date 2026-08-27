/**
 * What "open" means for an RFI — in one place.
 *
 * `riskStatus.ts`'s lesson, on the register the whole ÍST 35 workflow turns on,
 * and this time the vocabularies did not merely disagree — they did not overlap.
 *
 * Three sets were live at once:
 *
 *   RfiLog.tsx + Rust default   draft | submitted | under_review | answered
 *                               | closed | rejected          ← what actually exists
 *   agentContext.ts             open | answered | closed
 *   toolSchemas.ts              draft | open | answered | closed | cancelled
 *
 * The register never writes `open`. The Rust default is `draft` and the v2
 * migration explicitly rewrote the old `open` rows away. So every one of these
 * five reads was filtering on a value that no RFI has ever held, and each
 * reported **zero open RFIs on every real project**:
 *
 *   agentContext.ts:484   insightAgent.ts:267   riskAgent.ts:422
 *   contextCache.ts:331   projectStateCache.ts:238
 *
 * That is Atlas's own workspace context, the insight agent, the risk agent and
 * two caches all agreeing there is nothing outstanding, on a register whose
 * entire purpose is tracking what is outstanding. Two further places
 * (PmBriefingWidget, atlasRiskNarrativeService) hand-rolled the correct set
 * independently, so there were four opinions and no owner.
 *
 * Meanwhile `toolSchemas` offered Atlas `open` and `cancelled` — neither of
 * which the register can render, so an RFI Atlas updated fell out of every
 * status filter tab — while hiding `submitted`, `under_review` and `rejected`,
 * which are the three the register actually uses.
 *
 * An unrecognised status counts as UNRESOLVED, the same asymmetry tasks and
 * risks settle on: losing an RFI off the log is far worse than showing one too
 * many. Ask this module, never the string.
 */

/** The statuses that exist. Matches `RfiStatus` in `pages/RfiLog.tsx`. */
export const RFI_STATUSES = [
  'draft',
  'submitted',
  'under_review',
  'answered',
  'closed',
  'rejected',
] as const;
export type RfiStatus = (typeof RFI_STATUSES)[number];

/**
 * Still waiting on somebody else. The replacement for `status === 'open'`.
 *
 * `draft` is included deliberately: an RFI written but never sent is still an
 * unanswered question, and one sitting past its response date is a worse
 * problem than a sent one, not a lesser one. This is the set PmBriefingWidget
 * and atlasRiskNarrativeService had each derived by hand.
 */
export const AWAITING_RESPONSE_STATUSES: ReadonlySet<string> = new Set([
  'draft',
  'submitted',
  'under_review',
  // Legacy: rows written while `toolSchemas` still advertised `open`. Reading
  // them as outstanding is the whole point — see the note on normalizeRfiStatus.
  'open',
  'pending',
]);

/** Nothing further is owed on this RFI. */
export const TERMINAL_RFI_STATUSES: ReadonlySet<string> = new Set([
  'closed',
  'rejected',
  'cancelled',
]);

function norm(status: string | null | undefined): string {
  return (status ?? '').trim().toLowerCase();
}

type RfiLike = {
  status?: string | null;
  responseDue?: number | null;
  answeredAt?: number | null;
} | null | undefined;

/**
 * Still awaiting an answer — the count every chase, briefing and urgency score
 * means when it says "open RFIs".
 */
export function isAwaitingResponse(rfi: RfiLike): boolean {
  return AWAITING_RESPONSE_STATUSES.has(norm(rfi?.status));
}

/** Off the log entirely: closed or rejected. */
export function isTerminalRfiStatus(status: string | null | undefined): boolean {
  return TERMINAL_RFI_STATUSES.has(norm(status));
}

/**
 * Not yet closed out. Broader than `isAwaitingResponse` — an answered RFI is
 * no longer waiting on anyone but still needs filing.
 *
 * Use `isAwaitingResponse` for "who owes me something" and this for "what is
 * still on the log". An unknown status lands here rather than being dropped.
 */
export function isOpenRfi(rfi: RfiLike): boolean {
  return !isTerminalRfiStatus(rfi?.status);
}

/** Answered, whether or not it has since been closed. */
export function isAnsweredRfi(rfi: RfiLike): boolean {
  return norm(rfi?.status) === 'answered' || rfi?.answeredAt != null;
}

/**
 * Past its response date and still unanswered.
 *
 * The field is `responseDue` — not `dueDate`, which the RFI row does not have.
 * Reading the wrong one silently yields `undefined`, which compares false, and
 * the overdue count quietly becomes zero.
 */
export function isOverdueRfi(rfi: RfiLike, now: number = Date.now()): boolean {
  if (!isAwaitingResponse(rfi)) return false;
  const due = rfi?.responseDue;
  return typeof due === 'number' && due > 0 && due < now;
}

/** Days past the response date; 0 when not overdue. */
export function rfiDaysOverdue(rfi: RfiLike, now: number = Date.now()): number {
  if (!isOverdueRfi(rfi, now)) return 0;
  return Math.floor((now - (rfi!.responseDue as number)) / 86_400_000);
}

/**
 * Map whatever a model, an import or a legacy row calls a status onto ours.
 *
 * `open` maps to `submitted` rather than `draft`: a model that says "open"
 * means outstanding, and `draft` would assert the stronger, checkable claim
 * that the RFI was never sent. Guessing wrong in that direction would tell a PM
 * they still have to issue an RFI the consultant is already sitting on.
 *
 * An unrecognised value becomes `submitted`, never a terminal state — the same
 * rule `taskStatus.ts` applies: never normalise something off the board.
 */
export function normalizeRfiStatus(raw: string | undefined | null): RfiStatus {
  const s = norm(raw).replace(/[_-]/g, ' ');
  if (!s) return 'draft';
  if (s === 'draft' || s === 'new') return 'draft';
  if (s === 'submitted' || s === 'sent' || s === 'issued' || s === 'open' || s === 'pending')
    return 'submitted';
  if (s === 'under review' || s === 'review' || s === 'in review' || s === 'reviewing')
    return 'under_review';
  if (s === 'answered' || s === 'responded' || s === 'replied') return 'answered';
  if (s === 'closed' || s === 'close' || s === 'resolved' || s === 'complete' || s === 'completed')
    return 'closed';
  if (s === 'rejected' || s === 'reject' || s === 'declined' || s === 'cancelled' || s === 'canceled')
    return 'rejected';
  return 'submitted';
}

/** Labels, shared so the register, the hand-over PDF and Atlas cannot drift. */
export const RFI_STATUS_LABEL: Record<RfiStatus, string> = {
  draft: 'Draft',
  submitted: 'Submitted',
  under_review: 'Under Review',
  answered: 'Answered',
  closed: 'Closed',
  rejected: 'Rejected',
};
