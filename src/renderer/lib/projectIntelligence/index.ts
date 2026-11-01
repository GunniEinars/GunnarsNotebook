/**
 * B2 — Project Intelligence Foundation.
 *
 * A deterministic, read-only project roll-up over the registers the application
 * already persists. See `docs/ATLAS_B2_PROJECT_INTELLIGENCE.md`.
 */

export * from './types';
export { buildProjectOverview, overviewHasNoCompletionPercentage } from './overview';
export { renderProjectOverview } from './render';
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
