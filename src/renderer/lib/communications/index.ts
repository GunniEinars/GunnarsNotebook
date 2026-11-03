/**
 * Live Communications Intelligence — the public surface.
 *
 * Ambient Atlas: incoming email and meetings are read (read-only), associated
 * with a project deterministically, analysed in one bounded cloud call, and turned
 * into either a PROPOSED project update the PM approves or information worth
 * knowing. Nothing in this folder mutates a project record, and nothing in it can
 * send, reply to, or alter an external communication.
 */

export type {
  AssociationSource,
  AssociationState,
  Certainty,
  Communication,
  CommunicationAnalysis,
  CommunicationFinding,
  CommunicationKind,
  CommunicationParticipant,
  EntityType,
  FindingKind,
  StoredAnalysis,
  StoredFinding,
} from './types';
export {
  ANALYSIS_VERSION,
  ASSOCIATION_STATES,
  CERTAINTIES,
  ENTITY_TYPES,
  FINDING_KINDS,
  PROPOSABLE_FINDING_KINDS,
  otherParticipants,
  parseStoredAnalysis,
  participantsOf,
  senderDisplay,
} from './types';

export { associateCommunication, parseCandidates, serializeCandidates } from './association';
export type { AssociationCandidate, AssociationResult } from './association';

export { resolveCommunicationDate } from './dates';
export type { ResolvedDate } from './dates';

export { collectEntityCandidates, resolveReferencesToProjects } from './entityCandidates';
export type { EntityCandidate, ReferenceProjectMatch } from './entityCandidates';

export { COMMUNICATION_ACTION_CAPABILITIES, COMMUNICATION_ACTION_LABELS } from './capabilities';
export type { CommunicationActionType } from './capabilities';

export { MAX_FINDINGS, validateFindings } from './findings';
export type { ValidatedFinding } from './findings';

export { analyzeCommunication, buildAnalysisPacket, buildAnalysisPrompt, MAX_THREAD_MESSAGES } from './analysis';
export type { AnalysisInput, AnalysisPacket, AnalysisOutcome } from './analysis';

export {
  CATCH_UP_INCOMPLETE,
  CURSOR_OVERLAP_MS,
  catchUpFloorFor,
  CALENDAR_PAGE_SIZE,
  firstSyncLookbackHours,
  INBOX_PAGE_SIZE,
  ingestCalendarMeetings,
  ingestInboxMessages,
  listProjectCommunications,
  loadSyncState,
  MAX_CALENDAR_BATCHES_PER_POLL,
  MAX_CATCHUP_BATCHES_PER_CYCLE,
  MAX_CATCHUP_RECORDS_PER_CYCLE,
  MIN_LOOKBACK_HOURS,
  runCalendarSync,
  runInboxSync,
  SYNC_STATE_KEY,
} from './sync';
export type {
  CalendarBatchRequest,
  CalendarBatchResult,
  CalendarSyncOptions,
  CalendarSyncOutcome,
  CommunicationSyncState,
  InboxBatchRequest,
  InboxBatchResult,
  InboxCatchUpState,
  IngestResult,
} from './sync';

export {
  communicationDedupeKey,
  expireCommunicationProposal,
  fetchEntityRow,
  loadCommunicationProposals,
  raiseCommunicationProposal,
  revalidateCommunicationProposal,
} from './proposals';
export type { ProposalField, RaiseProposalInput, RaiseProposalResult } from './proposals';

export {
  MAX_ANALYSES_PER_CYCLE,
  MAX_ANALYSIS_ATTEMPTS,
  MAX_ASSOCIATIONS_PER_CYCLE,
  resolveCommunicationProject,
  runCommunicationIntelligence,
} from './pipeline';
export type { CommunicationIntelligenceResult } from './pipeline';

export { buildMorningBriefing } from './briefing';
export type {
  BriefingChange,
  BriefingMeeting,
  BriefingPortfolio,
  BriefingSource,
  MorningBriefing,
} from './briefing';
