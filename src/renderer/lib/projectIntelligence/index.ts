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
  REPORT_ONLY_KINDS,
  proposalDedupeKey,
  proposalSupersedeKey,
  validateMeetingProposal,
  dedupeMeetingProposals,
  type MeetingProposal,
  type MeetingProposalKind,
  type MeetingProposalSource,
  type MeetingProposalTarget,
  type ProposalCertainty,
  type ProposalDedupeResult,
  type ProposalValidation,
  type ProposalValidationContext,
} from './b3Proposals';
