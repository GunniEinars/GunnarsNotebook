/**
 * The Atlas turn runtime — the work the app does so the model does not have to.
 *
 * Atlas is one identity across three pipelines, but the pipelines are different
 * machines. Local is a 4B on CPU where the cost is prefill and the failure mode
 * is silence. Cloud is fast, context is effectively free, and the cost is rate
 * limit. Hybrid is not a third personality — it is a router, and it is only as
 * good as its routing function.
 *
 * This module makes the difference explicit and computable, before inference:
 *
 *   intent.ts          what is this turn about?          (pure, bilingual)
 *   routing.ts         which model should run it?        (pure)
 *   toolSelection.ts   which tools does it need?         (pure)
 *   entityPreflight.ts what did the user already name?   (IPC, resolves ids)
 *
 * The organising principle: **the agent runtime lives in software wherever
 * software can be certain, and in the model only where judgement is genuinely
 * required.** That is already why `scheduling.ts`, `costEstimate/` and
 * `targetResolution.ts` work; this extends it to the turn itself.
 */

export {
  classifyTurn,
  extractReferences,
  detectLanguage,
  groupKeysFor,
  hasExplicitWriteRequest,
  isReviewOnlyTurn,
  isPastActionQuestion,
  REGISTERS,
  CLAIMED_GROUP_KEYS,
} from './intent';
export type { TurnIntent, TurnVerb, WriteKind, RegisterId } from './intent';

export {
  routeTurn,
  scoreForCloud,
  shouldEscalateAfterLocal,
  CLOUD_SIGNAL_WEIGHTS,
  CLOUD_THRESHOLD,
  INTERACTIVE_TTF_BUDGET_MS,
  MIN_LATENCY_SAMPLES,
} from './routing';
export type { RoutingDecision, RoutingInput, ExecutionTarget } from './routing';

export {
  selectTools,
  applyWriteKindConstraint,
  selectDocumentTools,
  DOCUMENT_TOOL_NAMES,
  FLOOR_TOOLS,
  MIN_TOOLS,
} from './toolSelection';
export type { ToolSelection, SelectionOptions } from './toolSelection';

export { preflightEntities, renderPreflight, preflightProject, renderProjectPreflight } from './entityPreflight';

// B2 reliability closeout — the deterministic project-status route. The six
// ordinary project-management question shapes are settled in software, so the
// local 4B is never asked to choose `get_project_overview` for them. The route
// executes nothing; the controller owns the executor call.
export {
  classifyProjectOverviewRequest,
  claimsProjectPulseExecution,
  // ONE ATLAS Increment 1C — the explicit opt-in for a model interpretation of
  // a review. The deterministic review never needs it.
  wantsProjectReviewAnalysis,
} from './projectOverviewRoute';
export type {
  ProjectOverviewRequestKind,
  ProjectOverviewRoute,
  ProjectOverviewRouteInput,
} from './projectOverviewRoute';

// ONE ATLAS Increment 1D — the deterministic meeting→task-proposal review route.
// It decides whether the operator asked for a meeting's proposed tasks; the
// controller resolves the project + meeting and hands them to the EXISTING P-11
// surface. The route executes nothing and authorises nothing.
export {
  isAnnotatePdfRequest,
  annotateFollowUpObligation,
} from './fileRequest';
export { parseAnnotationRequest } from './pdfAnnotationRequest';
export type { ParsedAnnotationRequest } from './pdfAnnotationRequest';

export { classifyMeetingTaskReviewRequest } from './meetingTaskRoute';
export type { MeetingTaskRoute, MeetingTaskRouteInput } from './meetingTaskRoute';

// 2026-11-10 — the deterministic Notebook-document → meeting link route. The
// classifier EXECUTES NOTHING; the controller resolves and runs the ONE
// existing handler. Ambiguity asks, never guesses.
export {
  classifyMeetingSourceLinkRequest,
  matchMeetingForDocument,
  documentsNamedInMessage,
  meetingsNamedInMessage,
  isMeetingDocumentName,
  significantTokens,
  looksLikeDocumentReference,
} from './meetingSourceRoute';
export type {
  MeetingSourceLinkRoute,
  MeetingSourceLinkInput,
  MatchableEvent,
  MatchableDocument,
  MeetingMatch,
} from './meetingSourceRoute';

export {
  deriveTurnMutationPolicy,
  isProjectScopedTool,
  reviewTurnRefusal,
} from './turnPolicy';
export type { TurnMutationPolicy } from './turnPolicy';

export {
  checkTurnClaim,
  fabricationNotice,
  mismatchedClaimNotice,
  unfulfilledIntentNotice,
  unattemptedWriteNotice,
  unsupportedAffirmationNotice,
  readStatusNotice,
  isWriteTool,
  writeFamilyOf,
} from './claimCheck';
export type { ClaimVerdict, ClaimCheckInput, AppliedWriteRecord, AttachmentReadRecord, ClaimWriteFamily, ClaimScope } from './claimCheck';

// Stage 4 — THE one claim verifier every surface calls. `claimCheck` owns the
// rule and the wording; this owns the verdict-to-correction mapping so the
// in-app chat, the routed bridge and the Telegram/Notebook API cannot disagree.
export { claimCorrection, correctionNotesFor } from './claimVerification';
export type { ClaimCorrection } from './claimVerification';

// Stage 4 — the application-owned semantic outcome contract
// (WHAT ACTUALLY HAPPENED, AND WHAT IS SAFE TO DO NEXT?). A pure normalizer
// over the metadata the existing owners already set; it owns no state and never
// upgrades an unknown shape to a verified success.
export {
  outcomeFromToolResult,
  outcomeFromBatch,
  isVerifiedSuccess,
  isUnverifiedWrite,
  describeOutcome,
  targetKindOf,
} from './executionOutcome';
export type {
  ExecutionOutcome,
  ExecutionOutcomeStatus,
  ExecutionOutcomeCode,
  OutcomeTarget,
  ExecutionEffects,
  ExecutionVerification,
  ExecutionRecovery,
  ToolResultLike,
} from './executionOutcome';
export type { ResolvedEntity, ResolvedProject, ProjectScopeState } from './entityPreflight';

// Stage 4 remediation — the bounded structured claim-evidence record that
// preserves canonical execution identity across the Notebook API / Telegram
// bridge. Serialization, not semantics: Rust transports it and reinterprets
// nothing. `claimRefsFromArgs` is the ONE reference extractor both the in-app
// path and the bridge use.
export { claimRefsFromArgs, claimEffectsFromArgs, buildClaimEvidence } from './claimEvidence';
export type { ClaimExecutionEvidence, ClaimOperationEffects } from './claimEvidence';

// Stage 4 (cross-project remediation) — the application-owned claim scope. A
// bounded snapshot of project/target identity the app ALREADY knows for the
// turn (active project, Stage-2 grounded object, Stage-2 resolved entities);
// never inferred from prose, a visible reference or a tool argument. The
// verifier compares it against the evidence so a write in one project can never
// clear a claim about a row in another.
export { buildClaimScope } from './claimScope';
export type { ClaimScopeInput } from './claimScope';

// 3.69.0 — the universal claim taxonomy (dialect: answer-centred, not turn-centred).
export { detectChangeClaims, detectImminentIntent, detectAffirmedQuestionClaims, splitSentences } from './claims';
export type { ClaimAction, ClaimFamily, DetectedClaim } from './claims';

// 3.69.0 — typed conversation history. A `claim_correction` is user-visible and
// persisted but is never replayed as the model's own prose.
export {
  historyForModel,
  isReplayedInModelHistory,
  kindOf,
  hasClaimCorrection,
  claimCorrections,
  MODEL_HISTORY_ASSISTANT_CHARS,
  modelHistoryAssistantCharLimit,
  boundedModelHistoryContent,
  projectHistoryForModel,
} from './historySemantics';

// 3.69.0 — the write authority envelope. One named target may not fan out.
export {
  deriveWriteEnvelope,
  isBareConfirmation,
  inheritEnvelope,
  checkWriteAuthority,
  writeAuthorityRefusal,
  envelopeKindOf,
} from './writeEnvelope';
export type { WriteAuthorityEnvelope, WriteAuthorityCheck } from './writeEnvelope';

// v3.79.23 checkpoint 2b-2 — the CHAT write-authority resolver. The user's own
// message and the app-resolved rows become narrow, per-operation grants. The
// model's tool choice, arguments and output never reach it.
export { resolveChatMutationAuthority, resolveArtifactMutationGrants, resolveDocumentTurnAuthority } from './chatAuthority';
export type { ArtifactDocumentOp, ArtifactAuthorityInput, DocumentTurnAuthorityInput } from './chatAuthority';
export type { ChatAuthorityResolutionInput } from './chatAuthority';
export { findExplicitWriteCandidates, analyzeWriteBasis } from './writeBasis';
export type {
  ExplicitWriteBasisCandidate,
  StateReportBasisCandidate,
  UserWriteBasisCandidate,
} from './writeBasis';

// 3.69.0 — the app-generated verified confirmations ("✓ Task created — X"), which
// exist only on the response metadata channel a model cannot write to.
export { buildVerifiedConfirmation } from './verifiedConfirmation';
export type { VerifiedConfirmation } from './verifiedConfirmation';

// 3.69.0 — which product capability does this request need? The user describes
// the outcome; the router decides chat answer / artifact / publication /
// register write / retrieval / intake, so they never choose a destination.
export { routeCapability, renderCapabilityForPrompt, sectionRefIn, envelopeHintFor, hasAttachmentMention } from './capability';
export type { CapabilityTarget, CapabilityDecision, SurfaceContext, ArtifactDirective } from './capability';

// Stage 2 — the normalized per-turn current-object context and its deterministic
// deixis resolver. CONTEXT, never authority: a grounded object is a HINT the
// executor may use when the model names nothing, and every write still resolves
// and gates through `targetResolution`/lifecycle/envelope.
export {
  buildTurnContext,
  scopeTurnContext,
  resolveTurnObject,
  groundedObjects,
  resolveSelectedEvidence,
  renderTurnContextForPrompt,
  describeTurnContext,
  kindForRegisters,
  isProjectEligible,
  artifactToObjects,
  EMPTY_RAW_TURN_CONTEXT,
  REGISTER_KINDS,
} from './turnContext';
export type {
  TurnEntityKind,
  TurnObject,
  TurnObjectSource,
  TurnEvidence,
  TurnContext,
  RawTurnContextState,
  ObjectResolution,
  ObjectResolutionSource,
  CurrentArtifactInput,
} from './turnContext';

// Stage 3 — structured cross-turn working continuity. A structured prior result
// ("that analysis") or a proposal set ("the RFIs you suggested", "create the
// first two") is conversational state, never canonical project truth, and never
// write authority. The conversation-scoped durable owner is
// `assistant/workingMemory.ts`; this is the pure model and resolver.
export {
  WORKFLOW_VERSION,
  MAX_REFERENTS,
  MAX_PROPOSAL_SETS,
  MAX_ITEMS_PER_SET,
  emptyWorkflowState,
  isWorkflowEmpty,
  parseWorkflowState,
  recordReferent,
  markReferentStale,
  recordProposalSet,
  setActiveProposalSet,
  getProposalSet,
  selectProposalItems,
  dismissProposalItem,
  editProposalItem,
  markProposalItemApplied,
  markProposalItemFailed,
  isReferentEligible,
  eligibleReferents,
  eligibleProposalSets,
  resolveReferent,
  resolveProposalSet,
  openProposalItems,
  appliedProposalItems,
  parseSubsetSpec,
  resolveSubsetSpec,
  hasWord,
  renderWorkflowForPrompt,
  renderResumeSummary,
  describeWorkflow,
} from './workflowContinuity';
export type {
  ReferentKind,
  ReferentStatus,
  StaleReason,
  CanonicalRef,
  StructuredReferent,
  ProposalItem,
  ProposalItemState,
  ProposalSet,
  WorkflowContinuityState,
  ReferentResolution,
  ProposalSetResolution,
  SubsetSpec,
  SubsetSelection,
} from './workflowContinuity';
