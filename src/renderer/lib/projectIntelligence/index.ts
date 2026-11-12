/**
 * B2 — Project Intelligence Foundation.
 *
 * A deterministic, read-only project roll-up over the registers the application
 * already persists. See `docs/ATLAS_B2_PROJECT_INTELLIGENCE.md`.
 */

export * from './types';
export { buildProjectOverview, overviewHasNoCompletionPercentage } from './overview';
export { renderProjectOverview } from './render';
export { renderProjectReviewSections } from './renderReview';
export {
  gatherProjectReview,
  buildReviewFactsDigest,
  reviewAnalysisRuntime,
  REVIEW_EVIDENCE_BUDGET_CHARS,
  REVIEW_EVIDENCE_BUDGET_LOCAL_CHARS,
  REVIEW_FACTS_DIGEST_CHARS,
  REVIEW_EVIDENCE_PROFILE,
  type GatherProjectReviewInput,
  type ProjectReviewBundle,
} from './reviewGather';
export {
  reconcileMeetingActions,
  reviewComparableTokens,
  MAX_REVIEW_ACTION_ITEMS,
  MAX_REVIEW_ACTION_TEXT,
  MAX_REVIEW_ATTENTION,
  type ReconcileMeetingActionsInput,
  type ReconciliationResult,
} from './review';
export {
  analyzeProjectReview,
  buildReviewAnalysisPacket,
  buildReviewAnalysisPrompt,
  renderAnalysisGrounding,
  renderReviewInterpretation,
  validateReviewInterpretation,
  REVIEW_ANALYSIS_MAX_TOKENS,
  REVIEW_STATEMENT_KINDS,
  MAX_REVIEW_STATEMENTS,
  type ReviewAnalysisInput,
  type ReviewAnalysisOutcome,
  type ReviewAnalysisSource,
  type ReviewInterpretation,
  type ReviewStatement,
  type ReviewStatementKind,
} from './reviewAnalysis';
export {
  gatherProjectBriefing,
  BRIEFING_RECENCY_DAYS,
  BRIEFING_COMMUNICATION_LIMIT,
  type GatherProjectBriefingOptions,
} from './briefing';
export {
  gatherProjectOverview,
  ProjectOverviewReadError,
  type GatherProjectOverviewOptions,
  type ProjectOverviewReadErrorCode,
} from './gather';
export {
  PROJECT_REVIEW_STATE_KEY,
  laterReviewMark,
  loadProjectReviewMark,
  commitCompletedProjectReview,
  __resetProjectReviewCacheForTests,
} from './reviewWatermark';
export {
  MEETING_PROPOSAL_KINDS,
  ACTIONABLE_PROPOSAL_KINDS,
  REPORT_ONLY_KINDS,
  DEFERRED_KINDS,
  B3_V1_TOOL_ALLOWLIST,
  DURABLE_MEETING_PROPOSAL_KINDS,
  MAX_QUOTE_SCALARS,
  MAX_TITLE_CHARS,
  normaliseItemText,
  normaliseItemNo,
  scalarLength,
  meetingItemText,
  meetingItemTextHash,
  sha256Hex,
  resolveQuoteAnchor,
  encodeKeyComponent,
  proposalContentAnchor,
  proposalSupersedeKey,
  proposalValueKey,
  proposalDedupeKey,
  proposalPromotionKey,
  resolveMeetingItemIdentities,
  validateProposalOccurrence,
  isNoToIdPromotion,
  validateMeetingProposal,
  dedupeMeetingProposals,
  isActionableMeetingProposal,
  isSavedItemToken,
  type MeetingProposal,
  type MeetingProposalKind,
  type MeetingProposalSource,
  type MeetingProposalPayload,
  type MeetingProposalFieldEvidence,
  type MeetingFieldEvidence,
  type MeetingDueDateEvidence,
  type RawMeetingItem,
  type RawMeetingSource,
  type MeetingItemIdentity,
  type ProposalCertainty,
  type ExtractionEngine,
  type ProposalDedupeResult,
  type ProposalValidation,
  type ProposalRejectionCode,
  type ProposalValidationContext,
  type OccurrenceValidation,
  type CanonicalProposalEvidence,
  type StoredProposalStatus,
  type ProposalHistoryRow,
  type QuoteAnchorResolution,
  type QuoteAnchorRejection,
} from './b3Proposals';
