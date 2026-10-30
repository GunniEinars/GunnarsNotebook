/**
 * P-11 — meeting-task proposal review presentation rules. PURE.
 *
 * P-10 owns extraction, P-8a owns persistence, P-12 owns reconciliation and P-9
 * owns the ONE approve/apply lifecycle. This module only decides what a review
 * surface may SHOW and whether a control is allowed:
 *
 *   extraction result -> truthful review state (never "success" for model text)
 *   stored proposal   -> the exact frozen fields + evidence + status
 *   row + context     -> can this proposal be approved/rejected from here?
 *
 * It never writes a task, approves, claims, reconciles or calls a provider.
 * Those remain in `meetingMinutesTaskExtraction.ts` and `actionProposals.ts`.
 */

import type {
  AtlasActionProposal,
  MeetingProposalReconcileResult,
} from './bindings';
import type { MeetingTaskExtractionResult } from './meetingMinutesTaskExtraction';

export type MeetingTaskReviewPhase =
  | 'idle'
  | 'preparing'
  | 'analyzing'
  | 'candidates'
  | 'partial'
  | 'none'
  | 'refused'
  | 'failed'
  | 'cancelled';

export interface ExtractionReviewState {
  phase: MeetingTaskReviewPhase;
  /** The service's own truthful explanation, shown unchanged. */
  message: string;
  /** Stored proposal outcomes reported by this extraction. */
  candidateCount: number;
  /** True when only part of the source was examined or reconciled. */
  partial: boolean;
}

export interface ExtractionReviewInput {
  extraction: MeetingTaskExtractionResult | null;
  preparing: boolean;
  running: boolean;
  error: string;
}

/**
 * `refused` is a proven no-send / no-write refusal or an unavailable route.
 * `failed` is a provider or reply failure where no proposal was stored.
 */
const REFUSAL_OUTCOMES = new Set([
  'cancelled',
  'legacy',
  'consent-denied',
  'consent-cancelled',
  'consent-timed-out',
  'consent-headless',
  'consent-inactive',
  'consent-failed',
  'consent-superseded',
  'no-cloud-destination',
  'not-found',
  'ambiguous',
  'missing-reference',
  'project-mismatch',
  'no-project',
  'unreadable-source',
  'project-unreadable',
  'project-not-found',
  'lifecycle-refused',
]);

function reconcileIncomplete(result: MeetingTaskExtractionResult): boolean {
  const reconcile = result.reconcile;
  if (!reconcile) return false;
  return Boolean(reconcile.error) || reconcile.truncated || reconcile.cancelled;
}

export function describeExtractionReview(input: ExtractionReviewInput): ExtractionReviewState {
  const { extraction, preparing, running, error } = input;
  if (error) {
    return { phase: 'failed', message: error, candidateCount: 0, partial: false };
  }
  if (preparing) {
    return { phase: 'preparing', message: '', candidateCount: 0, partial: false };
  }
  if (running) {
    return { phase: 'analyzing', message: '', candidateCount: 0, partial: false };
  }
  if (!extraction) {
    return { phase: 'idle', message: '', candidateCount: 0, partial: false };
  }

  const candidateCount = extraction.dispositions.length;
  const partial =
    extraction.ok &&
    (extraction.outcome === 'partial' ||
      !extraction.coverageComplete ||
      extraction.hasMoreCandidates ||
      !extraction.historyComplete ||
      extraction.needsReviewTotal > 0 ||
      reconcileIncomplete(extraction));

  if (!extraction.ok) {
    const phase: MeetingTaskReviewPhase =
      extraction.outcome === 'cancelled'
        ? 'cancelled'
        : REFUSAL_OUTCOMES.has(extraction.outcome) ||
            extraction.outcome.startsWith('consent-')
          ? 'refused'
          : 'failed';
    return { phase, message: extraction.message, candidateCount, partial };
  }

  if (candidateCount === 0) {
    return {
      phase: partial ? 'partial' : 'none',
      message: extraction.message,
      candidateCount,
      partial,
    };
  }

  return {
    phase: partial ? 'partial' : 'candidates',
    message: extraction.message,
    candidateCount,
    partial,
  };
}

export type ReconciliationState = 'pending' | 'promoted' | 'expired' | 'skipped' | 'not-checked';

const RECONCILE_STATES = new Set(['pending', 'promoted', 'expired', 'skipped']);

export function reconciliationStateFor(
  proposal: Pick<AtlasActionProposal, 'id' | 'status'>,
  result: MeetingProposalReconcileResult | null | undefined,
): ReconciliationState {
  if (!result) return 'not-checked';
  const row = (result.rows ?? []).find((r) => r.proposalId === proposal.id);
  if (!row) return proposal.status === 'pending' ? 'not-checked' : 'skipped';
  if (!RECONCILE_STATES.has(row.outcome)) return 'not-checked';
  return row.outcome as ReconciliationState;
}

export type AssumptionCode =
  | 'description-unverified'
  | 'assignee-unverified'
  | 'due-unverified'
  | 'likely'
  | 'local-engine'
  | 'title-missing'
  | 'no-quote';

export interface MeetingProposalFieldEvidenceView {
  assigneeQuote: string;
  assigneeSource: string;
  dueQuote: string;
  dueSource: string;
  dueBasis: string;
}

export interface MeetingProposalReviewRow {
  id: string;
  /** The frozen `toolArgs.title` the user is approving. */
  title: string;
  description: string;
  /** Frozen value, or '' when the proposal carries none. */
  assignee: string;
  /** Frozen ISO day, or '' when the proposal carries none. */
  dueDateIso: string;
  evidence: MeetingProposalFieldEvidenceView;
  /** The canonical app-resolved excerpt, not the model's string. */
  quote: string;
  sourceItemRef: string;
  sourceItemToken: string;
  sourceMeetingId: string;
  certainty: 'confirmed' | 'likely' | 'unknown';
  status: string;
  extractionEngine: string;
  extractionVersion: string;
  resultType: string;
  resultId: string;
  resultSummary: string;
  failureReason: string;
  reconciliation: ReconciliationState;
  /** The row belongs to the meeting AND project this surface is showing. */
  matchesContext: boolean;
  canApprove: boolean;
  canReject: boolean;
  assumptions: AssumptionCode[];
}

export interface ProposalReviewContext {
  meetingId: string;
  projectId: string;
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function parseToolArgs(raw: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(raw || '{}');
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

interface ParsedFieldEvidence {
  assignee?: { quote?: unknown; source?: unknown };
  dueDate?: { quote?: unknown; source?: unknown; basis?: unknown };
}

function parseFieldEvidence(raw: string): MeetingProposalFieldEvidenceView {
  let parsed: ParsedFieldEvidence = {};
  try {
    const value = JSON.parse(raw || '{}');
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      parsed = value as ParsedFieldEvidence;
    }
  } catch {
    parsed = {};
  }
  return {
    assigneeQuote: text(parsed.assignee?.quote),
    assigneeSource: text(parsed.assignee?.source),
    dueQuote: text(parsed.dueDate?.quote),
    dueSource: text(parsed.dueDate?.source),
    dueBasis: text(parsed.dueDate?.basis),
  };
}

export function proposalMatchesReviewContext(
  proposal: Pick<AtlasActionProposal, 'sourceKind' | 'sourceMeetingId' | 'projectId'>,
  context: ProposalReviewContext,
): boolean {
  const meetingId = String(context.meetingId ?? '').trim();
  const projectId = String(context.projectId ?? '').trim();
  if (!meetingId || !projectId) return false;
  return (
    proposal.sourceKind === 'meeting' &&
    String(proposal.sourceMeetingId ?? '').trim() === meetingId &&
    String(proposal.projectId ?? '').trim() === projectId
  );
}

export function buildMeetingProposalReviewRow(
  proposal: AtlasActionProposal,
  context: ProposalReviewContext,
  reconcile?: MeetingProposalReconcileResult | null,
): MeetingProposalReviewRow {
  const args = parseToolArgs(proposal.toolArgs);
  const title = text(args.title).trim();
  const description = text(args.description).trim();
  const assignee = text(args.assignee).trim();
  const dueDateIso = text(args.dueDate).trim();
  const rawCertainty = text(proposal.certainty);
  const certainty: MeetingProposalReviewRow['certainty'] =
    rawCertainty === 'confirmed' || rawCertainty === 'likely' ? rawCertainty : 'unknown';
  const evidence = parseFieldEvidence(proposal.fieldEvidence);
  const matchesContext = proposalMatchesReviewContext(proposal, context);
  const pending = proposal.status === 'pending';

  const assumptions: AssumptionCode[] = [];
  if (description) assumptions.push('description-unverified');
  if (title) {
    if (assignee && !evidence.assigneeQuote) assumptions.push('assignee-unverified');
    if (dueDateIso && !evidence.dueQuote) assumptions.push('due-unverified');
  } else {
    assumptions.push('title-missing');
  }
  if (certainty === 'likely') assumptions.push('likely');
  if (text(proposal.sourceExtractionEngine) === 'local') assumptions.push('local-engine');
  if (!text(proposal.sourceQuote).trim()) assumptions.push('no-quote');

  return {
    id: proposal.id,
    title,
    description,
    assignee,
    dueDateIso,
    evidence,
    quote: text(proposal.sourceQuote),
    sourceItemRef: text(proposal.sourceItemRef),
    sourceItemToken: text(proposal.sourceItemToken),
    sourceMeetingId: text(proposal.sourceMeetingId),
    certainty,
    status: text(proposal.status),
    extractionEngine: text(proposal.sourceExtractionEngine),
    extractionVersion: text(proposal.sourceExtractionVersion),
    resultType: text(proposal.resultType),
    resultId: text(proposal.resultId),
    resultSummary: text(proposal.resultSummary),
    failureReason: text(proposal.failureReason),
    reconciliation: reconciliationStateFor(proposal, reconcile),
    matchesContext,
    canApprove: matchesContext && pending && Boolean(title),
    canReject: matchesContext && pending,
    assumptions,
  };
}

export function buildMeetingProposalReviewRows(
  proposals: readonly AtlasActionProposal[],
  context: ProposalReviewContext,
  reconcile?: MeetingProposalReconcileResult | null,
): MeetingProposalReviewRow[] {
  return proposals.map((proposal) => buildMeetingProposalReviewRow(proposal, context, reconcile));
}

/**
 * A proposal list is only presented as "the meeting" when the page says it is
 * complete. A truncated page keeps its count so the surface can say so.
 */
export function proposalPageCoverage(
  total: number,
  shown: number,
): { total: number; shown: number; truncated: boolean; hidden: number } {
  const safeTotal = Number.isFinite(total) && total > 0 ? Math.floor(total) : 0;
  const safeShown = Number.isFinite(shown) && shown > 0 ? Math.floor(shown) : 0;
  return {
    total: safeTotal,
    shown: safeShown,
    truncated: safeShown < safeTotal,
    hidden: Math.max(0, safeTotal - safeShown),
  };
}
