import { ToolCall, Task, Project, CalendarEvent, Note, DELIVERABLE_STATUSES } from '@/shared/types';

import { toast } from '../components/ui/toast';
import { ollamaService } from './ollamaService';
import { ragService } from './ragService';
import { deleteKnowledgeBase } from './documentDeletion';
import { refTreeService } from './refTreeService';
import { tauriAdapter } from './tauriAdapter';
import { ipc } from './ipc';
import { getProjectBrief, isLegacyBriefNarrative } from './livingProjectBrief';
import { eventBus } from './eventBus';
import { useNotebookResultStore } from '../store/useNotebookResultStore';
import { searchService } from './searchService';
import { entityResolver } from './entityResolver';
import {
  looksLikeUuid,
  pickUpdateReference,
  resolveWriteTarget,
} from './targetResolution';
import type { ProjectScopeState, TurnEntityKind, TurnObject } from './atlasRuntime';
import {
  isProjectContainerWrite,
  isProjectScopedTool,
  reviewTurnRefusal,
  type TurnMutationPolicy,
} from './atlasRuntime/turnPolicy';
import {
  checkWriteAuthority,
  labelCarriesReference,
  namedReferenceVerdict,
  writeAuthorityRefusal,
  type WriteAuthorityEnvelope,
} from './atlasRuntime/writeEnvelope';
import type { TurnCloudAuthorization } from './cloudConsent';
import { isWriteOperationName } from './writePredicate';
import { toolScopeFor } from './atlasRuntime/toolScope';
import { dedupeRetrievalMatches } from './retrievalRanking';
import { cancellationRefusal, type CancellationToken } from './autonomousAgent/cancellation';
import {
  blockMutationForProjectId,
  blockMutationForRow,
  reportLifecycleDiagnostics,
  resolveProjectWriteAuthority,
} from './projectAuthority';
import { rowsOnLiveProjects } from './projectVisibility';
import { manageableProjects, lifecycleOf, isManageableProject, isTerminalProjectStatus } from './projectLifecycle';
import { matchAllTextToProjects, type ProjectRef } from './projectTextMatch';
import { loadProjectParticipantTokens } from './communications/participants';
import { validateRecurrenceArgs, nextOccurrence, describeRecurrence } from './autonomousAgent/routineRecurrence';
import { recordAiCreation } from '../store/useAiAuditStore';
import { useAiSettingsStore } from '../store/useAiSettingsStore';
import { deliverAtlasMessage } from './autonomousAgent/atlasMessenger';
import { emitDomainEventForMutation, isDomainEventType, domainEventEntry, parseEventFilter } from './autonomousAgent/domainEvents';
import { isMissionKind, missionEntry } from './autonomousAgent/missions';
import { findActiveMission } from './autonomousAgent/missionMonitoring';
import {
  deriveCommitmentTruth,
  describeCommitmentDormancy,
  readCommitmentRuntimeSnapshot,
} from './autonomousAgent/commitmentStatus';
import { runSkill, getSkill, renderSkillResult } from './skills';
import { getChatTools } from './toolSchemas';

// Custom event to signal data changes for UI refresh
import { DATA_CHANGED_EVENT } from './constants';
import { buildAtlasAgentPrompt } from './atlasPrompt';
import {
  recordListing as recordListingChat,
  recordCreated as recordCreatedChat,
  recordListingInto,
  recordCreatedInto,
  getWorkingSet,
  getWorkingSetFrom,
  getWorkingSetProject,
  createWorkingSetState,
  type WorkingSetState,
  type WorkingSetKind,
  type WorkingSetEntry,
} from './workingSet';
import { runReadAttachment, modalitySummary } from './attachments/read';
import { getProjectAttachmentMaterials } from './attachments/materials';
import {
  resolveMeetingForRequest,
  describeMeeting,
  attachFileToMeeting,
  attachNotebookDocumentToMeeting,
  resolveNotebookSource,
  notebookFileFromSource,
  formatMinutesForModel,
  latestMeetingMinutes,
  compareMinutesRecency,
  minutesDay,
  recordFiles,
  recordSourceEventId,
} from './meetingMinutesService';
import { newEmptyMeeting, type MeetingMinutesData } from '../components/meetings/meetingMinutesTypes';
import {
  ambiguousMinutesMessage,
  applyMinutesPatch,
  isSubstantialMinutesEdit,
  minutesColumnChanges,
  rawMinutesData,
  renderMinutesPreview,
  resolveMinutesTarget,
  verifyMinutesPatch,
  type MinutesPatch,
} from './meetingMinutesEdit';
import { encodeEvidenceValue } from './evidence/serialize';
import { classifyStoredDocument } from './evidence/documentMetadata';
import {
  lineageFromDocuments,
  renderRetrievedDocumentProvenance,
  resolveRetrievedDocument,
  UNRESOLVED_RETRIEVAL_PROVENANCE,
  type RetrievedDocument,
} from './evidence/retrievalProvenance';
import { normalizeTaskStatus, TASK_STATUSES, TASK_STATUS_ALIASES } from './taskStatus';
import {
  isTaskUpdateStale,
  resolveTaskUpdateProposal,
  taskUpdateArgs,
  verifyTaskUpdateApplied,
} from './atlasRuntime/reconciliationUpdates';
import { RFI_STATUSES, RFI_STATUS_ALIASES, isOverdueRfi } from './rfiStatus';
import { RISK_STATUSES, isOpenRisk, riskScoreOf } from './riskStatus';
import { mergeProjectProfile, getProjectProfile } from './projectProfile';
// B2 — the deterministic, read-only project roll-up. The roll-up itself is
// pure; this import adds only the gather (existing IPC reads) and the text
// renderer. No new executor, write path or schema.
import {
  gatherProjectOverview,
  ProjectOverviewReadError,
  renderProjectOverview,
  loadProjectReviewMark,
  type ProjectOverviewMode,
  type ReviewBaseline,
} from './projectIntelligence';
import { parseStoredAnalysis } from './communications/types';
import { resolveOutputLanguage } from './outputLanguage';
import {
  resolveStatus,
  PROJECT_STATUSES,
  TRANSMITTAL_STATUSES,
  SUBMITTAL_STATUSES,
  CHANGE_ORDER_STATUSES,
  normalizeProjectStatus,
  normalizeTransmittalStatus,
  normalizeSubmittalStatus,
  normalizeChangeOrderStatus,
  isPendingChangeOrder,
  RFI_PRIORITIES,
  TASK_PRIORITIES,
} from './registerStatus';
import {
  EMAIL_STATUSES,
  EMAIL_URGENCIES,
  normalizeEmailStatus,
  normalizeEmailUrgency,
} from './emailStatus';
// 3.79.30 — deployment-coordination readiness vocabulary. Its status enum comes
// from the module the heatmap itself reads, so the tool, the UI and the backend
// default cannot disagree.
import { READINESS_STATUSES } from './coordination/types';
import {
  rescheduleFrom as rescheduleFromDependencies,
  findViolations as findScheduleViolations,
} from './scheduling';
import {
  analyseCalendarWindow,
  isCalendarSyncReviewedScope,
  renderCalendarAnalysis,
  renderCalendarSync,
  resolveCalendarWindow,
  summarizeCalendarSyncScope,
  syncCalendarWindow,
  type CalendarSyncReviewedScope,
} from './calendarSense';
import { occurrenceKeyForMeeting } from './calendarOccurrenceIdentity';
import { refuseEventCreateForCalendarRecommendation } from './calendarWatcher';
import { reviewCommunicationsNow, renderReviewNow } from './communications/reviewNow';
import { ingestInboxMessages } from './communications/sync';
// Provider retrieval has ONE implementation: `assistant/progressiveSearch`.
// The older single-pass `communications/providerSearch.ts` was deleted with
// this release — it encoded the 90-day one-shot policy the live failure
// disproved, and leaving it beside the new search is how two policies drift.
import {
  progressiveCommunicationSearch,
  renderSearchOutcome,
  type CommunicationSearchClues,
} from './assistant/progressiveSearch';
import { loadFocus, rememberFocus, loadWorkflowState, saveWorkflowState } from './assistant/workingMemory';
import { listOpenLoops, resolveOpenLoop } from './assistant/openLoops';
import { rememberAlias } from './assistant/projectAliases';
import {
  getAssertion,
  listAssertions,
  promoteAssertion,
  retractAssertion,
} from './assertions/repository';
// The ONE strict ISO-day parser. It round-trips the parsed date back through
// its fields, so `2026-02-31` is REFUSED instead of silently becoming 3 March.
import { parseIsoDay } from './calendarSense';
import { formatDate, formatTime, toIsoDate } from './dateFormat';
import { isOpenTask, isCompletedTask } from './taskStatus';
import { formatCurrency } from './currencyFormat';
import {
  ambiguousOwner,
  bindProposalDependencies,
  planProposalTaskApply,
  validateTaskBatch,
} from './taskBatch';
import {
  OWNER_PROVENANCE_PAYLOAD_KEYS,
  assessProposedOwner,
  contactFactsFromRows,
  detectOwnerRequirement,
} from './atlasRuntime/ownerProvenance';
import { splitInstructionAndContent } from './jarvis/instructionBoundary';
import {
  applyPriceIndex,
  diffEstimates,
  formatIndexStamp,
  isStaleIndex,
  hydrateStoredEstimate,
  readIndexStamp,
  reconcileEstimate,
} from './costEstimate';
import type { PriceIndexStamp } from '@/shared/types/estimate';
import { diffUpdate } from './updateDiff';
import { wasApplied } from './toolOutcome';
import { undoUnsupportedReason } from './aiOperationUndoPolicy';
import { afterReadCall, beforeReadCall, clearTurnReadFailures } from './atlasRuntime/readRetryGuard';
// v3.79.23 checkpoint 2b-1 — the trusted mutation-authority gate. Scope is not
// permission: this is the runtime check that a mutation is covered by a real,
// current authorization. The module owns the ONE non-forgeable authority type.
import {
  authorizeMutation,
  finalizeMutationAuthority,
  mutationReservationDepth,
  mutationAuthorityRefusal,
  mutationAuthorityOrigin,
  type TurnMutationAuthority,
} from './atlasRuntime/mutationAuthority';
// 3.79.30 (Phase 0) — the second, independent question for a high-impact
// operation: a person must confirm it. The module owns the gated set, the
// canonical binding and the one-shot execution grant.
import {
  consumeHumanApprovalGrant,
  describeApproval,
  approvalFingerprint as _approvalFingerprint,
  FILESYSTEM_APPROVAL_TOOLS,
  originRequiresHumanApproval,
  requiresHumanApproval,
  requiresHumanApprovalForOrigin,
  type SyncApprovalSummary,
} from './humanApproval';
import type { AgentApprovalRequest, AgentPlan } from './autonomousAgent/types';
import {
  emptyWorkflowState,
  recordProposalSet,
  resolveProposalSet,
  markProposalItemApplied,
  markProposalItemFailed,
} from './atlasRuntime/workflowContinuity';
// ── Full multi-document reconciliation (bounded coverage over existing RAG) ──
import { runReconciliationBatch } from './reconciliation/batch';
import { createChatReconciliationModel } from './reconciliation/runFromChat';
import { saveReconciliationJob, loadReconciliationJob } from './reconciliation/jobStore';
import {
  formatConflicts,
  formatRecommendations,
  formatReconciliationReport,
} from './reconciliation/report';
// ── Project artifacts (3.69.0) ─────────────────────────────────────────────
import {
  artifactService,
  createSubstitutesExistingArtifact,
  resolveArtifactTarget,
  type ArtifactSummary,
  type SourceManifestEntry,
  type VisualManifestRecord,
} from './artifacts/service';
import {
  type ArtifactBlock,
  type ArtifactTypeId,
  ARTIFACT_TYPES,
  isEntityType,
  outlineOf,
  resolveArtifactType,
} from './artifacts/blocks';
import { applyArtifactPatch, assessEditSize } from './artifacts/editOps';
import { textOf } from './artifacts/modelInput';
import {
  contentFingerprint,
  normalizeArtifactDraft,
  normalizeArtifactPatch,
  type NormalizationOutcome,
} from './artifacts/normalize';
import { attemptStructuralRepair, currentCloudIdentity } from './artifacts/repair';
import { recordArtifactStructureEvent } from './artifacts/compatTelemetry';
import {
  beginArtifactEditTrace,
  editTargetFormOf,
  finishArtifactEditTrace,
  type ArtifactEditTrace,
} from './artifacts/editDiagnostic';
import {
  artifactDraftShapeOf,
  beginArtifactCreateTrace,
  canonicalBlockTypeNames,
  createArgKeys,
  finishArtifactCreateTrace,
  rawBlockTypeNames,
  repairParseResultOf,
} from './artifacts/createDiagnostic';
import {
  actionCandidateKey,
  extractActionCandidates,
  renderExtractionPreview,
  type ExistingRowRef,
} from './artifacts/actionExtraction';
import { publishArtifact } from './artifacts/publish';
import { validateModelReferences } from './artifacts/renderModel';
import { stampVisualEvidence, type RecordedVisualEvidence } from './artifacts/visualEvidence';
import {
  readProjectFileIndex,
  primaryFolder,
  resolveOneSource,
  resolveSources,
  describeProjectDocuments,
  type ProjectFileSource,
} from './files/projectDocuments';
import { runProfessionalFileOperation, runFileInspection } from './files/fileTools';
import { detectFileToolRequests } from './atlasRuntime/fileRequest';
import { isPlaceholderArtifactReference, unwrapArtifactIdReference } from './atlasRuntime/artifactTurnChain';
import { shouldPersistModelDate, provenanceForDateArgument, shouldPersistMutationField, userNamedPerson, type MutationFieldKind } from './atlasRuntime/mutationProvenance';
import {
  endOfLocalDay,
  isRealIsoCalendarDate,
  readRequestedTaskFields,
} from './atlasRuntime/taskRequestedFields';
import { projectWriteAuthorityOf, verdictForProjectTarget } from './atlasRuntime/projectWriteAuthority';
import {
  augmentImageOperations,
  parseImageEditExpectation,
} from './atlasRuntime/imageEditRequest';
import { appLog, appWarn } from '../store/useLogStore';
// Phase B — start a supervised workflow without creating a dependency cycle:
// the engine imports the executor; this bridge only holds a registered handler.
import { executeJarvisToolStart } from './jarvis/startBridge';

// Re-export for backward compatibility with existing imports
export { DATA_CHANGED_EVENT };

export interface DataChangedDetail {
  type: 'project' | 'task' | 'event' | 'note' | 'rfi' | 'change_order' | 'risk' | 'submittal' | 'transmittal' | 'email_intel' | 'meeting_minutes' | 'procurement' | 'coordination' | 'contact'
    | 'deliverable'
    | 'knowledgebase' | 'all' | 'folder';
  action: 'create' | 'update' | 'delete' | 'write';
  id?: string;
  /** Project the changed entity belongs to — used by the autonomous agent for targeted reactive cycles */
  projectId?: string;
}

export interface DataChangedChange {
  /** Bounded before/after the mutation owner ALREADY has. Never a whole row. */
  previous?: Record<string, unknown>;
  current?: Record<string, unknown>;
  origin?: 'user' | 'atlas' | 'import' | 'api';
  /** Set when a commitment's own action caused this write (loop guard, Delivery 5 §39). */
  correlationId?: string;
}

export function emitDataChanged(detail: DataChangedDetail, change?: DataChangedChange) {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(DATA_CHANGED_EVENT, { detail }));
    console.log('[ToolExecutor] Emitted data change event:', detail);
  }
  // Delivery 5 — derive ONE semantic event from the SAME write boundary. Only
  // handlers that can supply real before/after do; a precise event is never
  // invented from an id alone, and a delete carries no event in this vocabulary.
  if (change && detail.id) {
    const entityType = detail.type;
    if (entityType === 'task' || entityType === 'rfi' || entityType === 'risk' || entityType === 'deliverable') {
      const event = emitDomainEventForMutation({
        entityType,
        action: detail.action,
        entityId: detail.id,
        projectId: detail.projectId,
        ...change,
      });
      if (event) console.log('[ToolExecutor] Semantic event:', event.type, event.eventId);
    }
  }
}

/**
 * P2-2A/2B generalized — drop any canonical field the model supplied that the
 * user's own words never supported (see `atlasRuntime/mutationProvenance`).
 *
 * Prose (`text`) is never dropped — it is content the user asked for. An
 * off-chat write (autonomous loop, watchers, Telegram, import) carries no user
 * message and is `DERIVED_FROM_CANONICAL_STATE`, so it is kept. Pass
 * `applicationDefaults` on CREATE paths only: on UPDATE a default value is
 * still a change the user did not ask for.
 *
 * Returns the names of the fields dropped, so a caller can explain itself.
 */
export function dropModelInferredFields(
  payload: Record<string, unknown>,
  fields: Record<string, MutationFieldKind>,
  message: string | undefined,
  applicationDefaults?: Record<string, readonly string[]>
): string[] {
  const dropped: string[] = [];
  for (const [key, kind] of Object.entries(fields)) {
    if (payload[key] === undefined) continue;
    const defaults = applicationDefaults?.[key];
    const keep = shouldPersistMutationField({
      kind,
      message,
      value: payload[key],
      ...(defaults ? { applicationDefaults: defaults } : {}),
    });
    if (!keep) {
      delete payload[key];
      dropped.push(key);
    }
  }
  return dropped;
}

/**
 * Resolve the ONE record an event watch is about, by the reference or title a PM
 * would actually type. Strict: exactly one row or a refusal — never a guess, and
 * the persisted filter holds the canonical id, never the name (Delivery 5 §10).
 */
async function resolveWatchedEntity(
  entityType: 'task' | 'rfi' | 'risk' | 'deliverable',
  name: string,
  projectId: string,
): Promise<{ ok: true; id: string; label: string } | { ok: false; message: string }> {
  if (!name.trim()) {
    return { ok: false, message: 'Error: name the record to watch. Nothing was changed.' };
  }
  let rows: any[] = [];
  try {
    if (entityType === 'task') rows = (await ipc.task.list(projectId)) || [];
    else if (entityType === 'rfi') rows = (await ipc.rfi.list(projectId)) || [];
    else if (entityType === 'risk') rows = (await ipc.risk.list(projectId)) || [];
    else rows = (await tauriAdapter.invoke<any[]>('deliverable_list', { projectId })) || [];
  } catch {
    return { ok: false, message: `Error: could not read ${entityType} records for this project. Nothing was changed.` };
  }
  const labelOf = (row: any) =>
    entityType === 'rfi'
      ? registerLabel(row?.rfiNo ?? row?.rfiNumber, row?.subject)
      : entityType === 'deliverable'
        // A deliverable carries TWO identifying strings, exactly like a register
        // row: a PM says "AF-102", the row also has a title. Labelling by title
        // alone made the reference a PM actually types unresolvable — caught by
        // the native Part 21, not by any unit test.
        ? registerLabel(row?.code, row?.title)
        : String(row?.title ?? row?.name ?? '');
  const resolved = resolveWriteTarget(rows, name, labelOf, entityType);
  if (resolved.kind !== 'resolved') {
    return { ok: false, message: resolved.message };
  }
  return { ok: true, id: resolved.entity.id, label: labelOf(resolved.entity) };
}

/**
 * Is this a write-shaped tool — one sandbox mode must block?
 *
 * Audited: `aiTrustLevel === 'sandbox'` was checked at exactly 2 of the ~43
 * call sites that reach `execute()` — agentController's PRIMARY chat loop,
 * and the autonomous loop's `executionLayer`. Every other path (the PHASE 3
 * follow-up loop, hallucination recovery, `rendererToolBridge` — i.e.
 * Telegram — `PlaybookEngine`, `EnhancedChatPanel`, CatchUp,
 * ResultPanel, DashboardInsights, `scaffoldService`) could reach a write with
 * sandbox mode on, because nothing there asked. And the two that DID check
 * had already drifted apart: agentController's list covered
 * rename_/link_/unlink_/folder_write_file/folder_create_directory/
 * folder_delete; executionLayer's covered only create_/update_/delete_/send_
 * — so `folder_delete` from the autonomous loop was never actually blocked
 * by sandbox mode.
 *
 * The model deciding an action is allowed is not authorization — that is
 * what makes this a boundary, not a courtesy check. It belongs on the ONE
 * function every path already funnels through, not duplicated a 43rd time.
 */
// Defined in `writePredicate.ts` (a leaf module) so `atlasRuntime/turnPolicy`
// can share it without an import cycle, and re-exported here so every existing
// caller keeps importing it from the same place.
export { isWriteOperationName } from './writePredicate';

/** Normalize any LLM-generated status string to a valid TaskStatus enum value. */

/**
 * Render a stored timestamp back as YYYY-MM-DD for a confirmation message.
 *
 * DB timestamps are milliseconds. Confirmations used to echo the raw number —
 * "Due Date: 1789516799999" — which tells the user nothing and, worse, tells the
 * model nothing either when it reads its own tool results back.
 */
function formatTimestampAsDate(value: unknown): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 'not set';
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? 'not set' : d.toISOString().split('T')[0];
}

// ── Artifact tool helpers (3.69.0) ─────────────────────────────────────────

// The model-output readers that used to live here (canonicalBlocks, the
// heading/section reader, the display-format reader, the inline-id lifter,
// normalizeModelBlocks/normalizeModelOps) moved to `artifacts/modelInput.ts`
// in Phase 1 — pure functions beside the block model, where the review said
// they belong (limitation 9), and testable in isolation. Behaviour is
// unchanged; `artifactToolScope369` is the regression net for the move.
// The Phase 1 layer on top of them (classification, repair, fingerprint) is
// `artifacts/normalize.ts` and `artifacts/repair.ts`.

/**
 * 3.79.0 — resolve a source NAME the model wrote back to its canonical id.
 *
 * Reported live: asked to embed the two survey photographs, the model wrote the
 * document NAME (with one of its own `[^2]` citation markers) as `sourceId` —
 * the ids existed in the bundle, but the model reached for the name it could
 * read. The house answer is the register rule: RESOLVE exactly, or refuse and
 * let the validator say why.
 *
 * Bounded and deterministic: only names the turn actually showed (the artifact
 * context's manifest labels for `source` entries, plus the document's own
 * manifest for an edit), matched case-insensitively with whitespace collapsed
 * and a trailing citation marker dropped. Exactly one candidate resolves; zero
 * or several are left untouched for `validateModelReferences` to refuse with its
 * reason. The resolved id is then re-resolved by the canonical resolver like any
 * other — a name can never widen what a source is, only name the row it already
 * was.
 */
function normalizeSourceName(value: string): string {
  return String(value ?? '')
    .replace(/\[\^\d+\]\s*$/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function knownSourceNamesFor(
  context: ExecutionContext | undefined,
  projectId: string,
  existing: SourceManifestEntry[] = []
): Map<string, string[]> {
  const names = new Map<string, string[]>();
  const add = (entry: SourceManifestEntry) => {
    if (entry?.sourceType !== 'source' || !entry.sourceId || !entry.label) return;
    const key = normalizeSourceName(entry.label);
    if (!key) return;
    const ids = names.get(key) ?? [];
    if (!ids.includes(entry.sourceId)) ids.push(entry.sourceId);
    names.set(key, ids);
  };
  for (const entry of existing) add(entry);
  if (context?.artifactContext && context.artifactContext.projectId === projectId) {
    for (const entry of context.artifactContext.manifest) add(entry);
  }
  return names;
}

function resolveSourceNameInBlock(block: ArtifactBlock, names: Map<string, string[]>): ArtifactBlock {
  if (block.type !== 'source_reference' && block.type !== 'visual_evidence') return block;
  const raw = String(block.sourceId ?? '').trim();
  if (!raw) return block;
  const ids = names.get(normalizeSourceName(raw));
  if (!ids || ids.length !== 1) return block;
  if (ids[0] === raw) return block;
  return { ...block, sourceId: ids[0] };
}

function resolveSourceNamesInBlocks(
  blocks: ArtifactBlock[],
  names: Map<string, string[]>
): ArtifactBlock[] {
  if (names.size === 0) return blocks;
  return blocks.map((block) => resolveSourceNameInBlock(block, names));
}

function resolveSourceNamesInOps(
  ops: Array<Record<string, unknown>>,
  names: Map<string, string[]>
): Array<Record<string, unknown>> {
  if (names.size === 0) return ops;
  return ops.map((op) => {
    let next = op;
    if (Array.isArray(op.blocks)) {
      next = { ...next, blocks: resolveSourceNamesInBlocks(op.blocks as ArtifactBlock[], names) };
    }
    if (op.block && typeof op.block === 'object') {
      next = { ...next, block: resolveSourceNameInBlock(op.block as ArtifactBlock, names) };
    }
    return next;
  });
}

// ── Professional file tools (2026-11-10) ────────────────────────────────────
//
// ONE handler for every professional file operation. The tool name selects the
// bounded worker operation; this function resolves the project, the lifecycle,
// every source document (through the project's linked Notebooks only) and the
// output folder, then calls the ONE filing path in `files/fileTools.ts`.
//
// It never accepts a model-supplied project id: the turn's project is the only
// authority. A source named by the model is resolved to a canonical document id
// or refused with candidates; it is never guessed.
type ProfessionalFileToolResult = { content: string; metadata: Record<string, unknown> };

const IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'tif', 'tiff'];

function fileRefusal(reason: string, code = 'file_refused'): ProfessionalFileToolResult {
  return {
    content: `${reason} Nothing was changed.`,
    metadata: { notApplied: true, code },
  };
}

/** The write file tools the operator's own turn asked for (app-derived). */
function requestedFileToolsOf(context?: ExecutionContext): string[] {
  if (Array.isArray(context?.requestedFileTools)) {
    return context!.requestedFileTools!.map((tool) => String(tool));
  }
  const text = String(context?.trustedUserMessage ?? context?.rawUserMessage ?? '').trim();
  if (!text) return [];
  try {
    return detectFileToolRequests(text)
      .filter((request) => request.operation !== 'read')
      .map((request) => request.tool);
  } catch {
    return [];
  }
}

/**
 * The Word document this turn PRODUCED, if any.
 *
 * A compound "Word report, PDF copy of it, Excel summary" request has a real
 * dependency: the PDF must be the earlier-created DOCX, not an unrelated
 * document that happens to share a name. This reads the controller's record of
 * applied outputs — app state, never model prose.
 */
function producedDocxOf(
  context?: ExecutionContext
): { tool: string; documentId: string; sha256?: string; name?: string } | null {
  const outputs = Array.isArray(context?.turnFileOutputs) ? context!.turnFileOutputs! : [];
  for (let index = outputs.length - 1; index >= 0; index -= 1) {
    const output = outputs[index];
    if (
      (output?.tool === 'create_docx' || output?.tool === 'edit_docx') &&
      String(output.documentId ?? '').trim()
    ) {
      return output;
    }
  }
  return null;
}

/** Resolve every image block/op/slide that names a project document. */
function embedImageSources(
  value: any,
  sources: ProjectFileSource[],
  resolve: (reference: string) => { ok: boolean; sources: ProjectFileSource[]; reason?: string; candidates?: string[] }
): { ok: boolean; value: any; reason?: string; candidates?: string[] } {
  if (Array.isArray(value)) {
    const rows: any[] = [];
    for (const item of value) {
      const next = embedImageSources(item, sources, resolve);
      if (!next.ok) return next;
      rows.push(next.value);
    }
    return { ok: true, value: rows };
  }
  if (!value || typeof value !== 'object') return { ok: true, value };
  const copy: Record<string, any> = { ...value };
  if (typeof copy.documentId === 'string' && copy.documentId.trim()) {
    const resolved = resolve(copy.documentId.trim());
    if (!resolved.ok) {
      return { ok: false, value: null, reason: resolved.reason, candidates: resolved.candidates };
    }
    const source = resolved.sources[0];
    if (!source) {
      return { ok: false, value: null, reason: 'The image document could not be resolved.' };
    }
    let sourceIndex = sources.findIndex((s) => s.documentId === source.documentId);
    if (sourceIndex < 0) {
      sources.push(source);
      sourceIndex = sources.length - 1;
    }
    copy.sourceIndex = sourceIndex;
    delete copy.documentId;
  }
  for (const key of Object.keys(copy)) {
    if (key === 'documentId') continue;
    const child = copy[key];
    if (child && typeof child === 'object') {
      const next = embedImageSources(child, sources, resolve);
      if (!next.ok) return next;
      copy[key] = next.value;
    }
  }
  return { ok: true, value: copy };
}

async function handleProfessionalFileTool(
  toolName: string,
  operation: string,
  args: Record<string, any>,
  context?: ExecutionContext
): Promise<ProfessionalFileToolResult> {
  const projectId = String(context?.namedProjectId ?? context?.projectId ?? '').trim();
  if (!projectId) {
    return fileRefusal(
      'I could not establish which project this file belongs to, so nothing was processed.',
      'no_project'
    );
  }
  const read = await readProjectFileIndex(projectId);
  if (!read.ok) return fileRefusal(read.reason ?? 'The project documents could not be read.');

  if (toolName === 'list_project_documents') {
    const summary = describeProjectDocuments(read.index);
    return {
      content: `Documents in this project's linked Notebooks:\n${summary}`,
      metadata: {
        inspection: true,
        documents: read.index.documents.slice(0, 80).map((doc) => ({
          id: doc.id,
          name: doc.name,
          knowledgeBaseId: (doc as any).knowledgeBaseId,
        })),
      },
    };
  }

  const primary = (
    reference: string,
    extensions?: string[]
  ): { error: string } | { source: ProjectFileSource } => {
    const resolved = resolveOneSource(read.index, reference, extensions);
    if (!resolved.ok) {
      const candidates = resolved.candidates?.length
        ? ` Candidates: ${resolved.candidates.join(', ')}.`
        : '';
      return { error: `${resolved.reason}${candidates}` };
    }
    const source = resolved.sources[0];
    if (!source) return { error: 'The source document could not be resolved.' };
    return { source };
  };

  const refOf = (value: unknown) => String(value ?? '').trim();
  // 3.79.46 — a dependent PDF export is bound to the Word document the SAME
  // request produced. `create_docx` / `edit_docx` in the operator's request
  // means the PDF is a copy of that output, not of any earlier document.
  const requestedFileTools = requestedFileToolsOf(context);
  const docxProductionRequested =
    requestedFileTools.includes('create_docx') || requestedFileTools.includes('edit_docx');
  const producedDocx = producedDocxOf(context);
  let boundDocxSource: { tool: string; documentId: string; sha256?: string; name?: string } | null = null;

  if (toolName === 'inspect_pdf' || operation === 'pdf.inspect') {
    const ref = refOf(args.sourceDocumentId) || refOf(args.sourceName);
    if (!ref) return fileRefusal('Which project PDF should I inspect?');
    const picked = primary(ref, ['pdf']);
    if ('error' in picked) return fileRefusal(picked.error);
    const outcome = await runFileInspection('pdf.inspect', projectId, [picked.source.documentId], {});
    if (!outcome.ok) return outcome;
    const facts = (outcome.metadata.fileFacts ?? {}) as Record<string, any>;
    const pages = Array.isArray(facts.pages) ? facts.pages : [];
    const lines = pages.slice(0, 20).map((page: any) =>
      `- page ${page.page}: ${page.width} × ${page.height} pt, rotation ${page.rotation}, ${page.textChars} text chars`
    );
    const sample = pages[0]?.textSample ? `\n\nText sample:\n${String(pages[0].textSample).slice(0, 1500)}` : '';
    return {
      content: `PDF "${picked.source.name}": ${facts.pageCount} page(s).\n${lines.join('\n')}${sample}`,
      metadata: { inspection: true, sourceDocumentId: picked.source.documentId, fileFacts: facts },
    };
  }

  if (toolName === 'compare_pdf_revisions' || operation === 'pdf.compare') {
    const beforeRef = refOf(args.beforeDocumentId) || refOf(args.beforeName);
    const afterRef = refOf(args.afterDocumentId) || refOf(args.afterName);
    if (!beforeRef || !afterRef) {
      return fileRefusal('I need BOTH PDF revisions (the older and the newer document) to compare.');
    }
    const before = primary(beforeRef, ['pdf']);
    if ('error' in before) return fileRefusal(before.error);
    const after = primary(afterRef, ['pdf']);
    if ('error' in after) return fileRefusal(after.error);
    const outcome = await runFileInspection(
      'pdf.compare',
      projectId,
      [before.source.documentId, after.source.documentId],
      {}
    );
    if (!outcome.ok) return outcome;
    const facts = (outcome.metadata.fileFacts ?? {}) as Record<string, any>;
    const pages = Array.isArray(facts.pages) ? facts.pages : [];
    const changedText = Array.isArray(facts.changedTextPages) ? facts.changedTextPages : [];
    const changedVisual = Array.isArray(facts.changedVisualPages) ? facts.changedVisualPages : [];
    const detail = pages
      .slice(0, 30)
      .filter((page: any) => page.textChanged || page.visualChanged)
      .map((page: any) => {
        const added = (page.textAdded ?? []).slice(0, 8).join(', ');
        const removed = (page.textRemoved ?? []).slice(0, 8).join(', ');
        return `- page ${page.page}: text ${page.textChanged ? 'changed' : 'unchanged'}, visual difference ${Math.round(Number(page.visualChangeRatio || 0) * 1000) / 10}%${added ? `; added words: ${added}` : ''}${removed ? `; removed words: ${removed}` : ''}`;
      })
      .join('\n');
    return {
      content:
        `Compared "${before.source.name}" (${facts.beforePageCount} pages) with "${after.source.name}" (${facts.afterPageCount} pages).\n` +
        `Added pages: ${facts.addedPages}; removed pages: ${facts.removedPages}. ` +
        `Pages with changed text: ${changedText.length ? changedText.join(', ') : 'none'}. ` +
        `Pages with a visible rendered change: ${changedVisual.length ? changedVisual.join(', ') : 'none'}.\n` +
        (detail || 'No textual or visual difference was measured.') +
        '\n\nThis is a deterministic file comparison; it does not infer design intent.',
      metadata: { inspection: true, fileFacts: facts, checks: outcome.metadata.checks },
    };
  }

  // ── Every remaining operation produces a file ─────────────────────────────
  const lifecycleBlock = await blockMutationForProjectId(projectId);
  if (lifecycleBlock) return lifecycleBlock;

  const sources: ProjectFileSource[] = [];
  const requireOne = (extensions: string[]) => {
    const ref = refOf(args.sourceDocumentId) || refOf(args.sourceName);
    if (!ref) return fileRefusal('Which existing project document should this operation use?');
    const picked = primary(ref, extensions);
    if ('error' in picked) return fileRefusal(picked.error);
    sources.push(picked.source);
    return null;
  };

  if (toolName === 'annotate_pdf' || toolName === 'split_pdf' || toolName === 'rotate_pdf') {
    const refusal = requireOne(['pdf']);
    if (refusal) return refusal;
  } else if (toolName === 'merge_pdfs') {
    const refs = Array.isArray(args.sourceDocumentIds)
      ? args.sourceDocumentIds.map((v: unknown) => String(v ?? '').trim()).filter(Boolean)
      : [];
    if (refs.length < 2) return fileRefusal('Merging needs at least two project PDFs, in order.');
    const resolved = resolveSources(read.index, refs, ['pdf']);
    if (!resolved.ok) {
      const candidates = resolved.candidates?.length ? ` Candidates: ${resolved.candidates.join(', ')}.` : '';
      return fileRefusal(`${resolved.reason}${candidates}`);
    }
    sources.push(...resolved.sources);
  } else if (toolName === 'edit_docx') {
    const refusal = requireOne(['docx']);
    if (refusal) return refusal;
  } else if (toolName === 'export_docx_pdf') {
    if (docxProductionRequested) {
      // The user asked for a NEW Word report and a PDF copy OF IT. If that Word
      // document was not produced in this turn, the PDF must stay blocked: an
      // older same-named document is never substituted (measured live 2026-11-11
      // — a create_docx timeout was followed by exporting the previous edit).
      if (!producedDocx) {
        return {
          content:
            'The Word report this PDF must be copied from was NOT created in this turn, so no PDF was exported. ' +
            'An older Word document was not substituted. Nothing was changed.',
          metadata: {
            notApplied: true,
            code: 'dependency_blocked',
            dependencyBlocked: true,
            blockedTool: 'export_docx_pdf',
            dependencyTool: 'create_docx',
          },
        };
      }
      const forced = primary(producedDocx.documentId, ['docx']);
      if ('error' in forced) {
        return fileRefusal(
          `The Word document just created could not be resolved for the PDF copy: ${forced.error}`
        );
      }
      sources.push(forced.source);
      boundDocxSource = producedDocx;
    } else {
      const refusal = requireOne(['docx']);
      if (refusal) return refusal;
    }
  } else if (toolName === 'edit_xlsx') {
    const refusal = requireOne(['xlsx']);
    if (refusal) return refusal;
  } else if (toolName === 'edit_image') {
    const refusal = requireOne(IMAGE_EXTENSIONS);
    if (refusal) return refusal;
  }

  const params: Record<string, unknown> = {};
  const embed = (value: any): { error: string } | { value: any } => {
    const resolved = embedImageSources(value, sources, (reference) =>
      resolveOneSource(read.index, reference, IMAGE_EXTENSIONS)
    );
    if (!resolved.ok) {
      const candidates = resolved.candidates?.length ? ` Candidates: ${resolved.candidates.join(', ')}.` : '';
      return { error: `${resolved.reason ?? 'An image source could not be resolved.'}${candidates}` };
    }
    return { value: resolved.value };
  };

  if (toolName === 'annotate_pdf') {
    if (Array.isArray(args.annotations) && args.annotations.length) {
      params.annotations = args.annotations;
    } else {
      params.page = Number(args.page);
      params.x = Number(args.x);
      params.y = Number(args.y);
      params.text = String(args.text ?? '');
      if (args.unit) params.unit = args.unit;
      if (args.fontSize !== undefined) params.fontSize = Number(args.fontSize);
      if (args.color) params.color = args.color;
    }
  } else if (toolName === 'create_pdf') {
    params.title = args.title;
    params.pageSize = args.pageSize ?? 'A4';
    params.orientation = args.orientation ?? 'portrait';
    if (args.marginMm !== undefined) params.marginMm = Number(args.marginMm);
    const embedded = embed(args.blocks ?? []);
    if ('error' in embedded) return fileRefusal(embedded.error);
    params.blocks = embedded.value;
  } else if (toolName === 'merge_pdfs') {
    // sources are resolved above; no params
  } else if (toolName === 'split_pdf') {
    params.pages = args.pages;
  } else if (toolName === 'rotate_pdf') {
    if (Array.isArray(args.rotations)) params.rotations = args.rotations;
    else params.degrees = Number(args.degrees ?? 90);
  } else if (toolName === 'create_docx') {
    params.title = args.title;
    params.subtitle = args.subtitle;
    params.header = args.header;
    params.footer = args.footer;
    params.pageNumbers = args.pageNumbers !== false;
    const embedded = embed(args.blocks ?? []);
    if ('error' in embedded) return fileRefusal(embedded.error);
    params.blocks = embedded.value;
  } else if (toolName === 'edit_docx') {
    const embedded = embed(args.ops ?? []);
    if ('error' in embedded) return fileRefusal(embedded.error);
    params.ops = embedded.value;
  } else if (toolName === 'export_docx_pdf') {
    // no params
  } else if (toolName === 'create_xlsx') {
    params.title = args.title;
    params.sheets = args.sheets ?? [];
  } else if (toolName === 'edit_xlsx') {
    params.ops = args.ops ?? [];
  } else if (toolName === 'create_pptx') {
    params.title = args.title;
    const embedded = embed(args.slides ?? []);
    if ('error' in embedded) return fileRefusal(embedded.error);
    params.slides = embedded.value;
  } else if (toolName === 'edit_image') {
    params.format = args.format;
    params.operations = args.operations ?? [];
    // The operator's own request is the verification target. It is app-owned,
    // never a model argument: a model that responds to "red frame" with only a
    // text label must not be able to satisfy the request.
    const userMessage = String(context?.trustedUserMessage ?? context?.rawUserMessage ?? '').trim();
    if (userMessage) {
      const expectation = parseImageEditExpectation(userMessage);
      if (expectation.matched) {
        const completed = augmentImageOperations(params.operations, expectation);
        params.operations = completed.operations;
        params.requestedVisual = {
          shapes: expectation.shapes,
          colors: expectation.colors,
          colorFamilies: expectation.colorFamilies,
          ...(expectation.frameInset !== undefined ? { frameInset: expectation.frameInset } : {}),
          noText: expectation.noText,
          textRequested: expectation.textRequested,
        };
        if (completed.augmented) params.augmentedRequestedFrame = true;
      }
    }
  } else {
    return fileRefusal('That file operation is not supported.', 'operation_unsupported');
  }

  const knowledgeBaseId =
    sources[0]?.knowledgeBaseId || String(primaryFolder(read.index)?.id ?? '');
  if (!knowledgeBaseId) {
    return fileRefusal(
      'This project has no linked Notebook, so there is nowhere to file the output. Link a Notebook to the project first.',
      'no_notebook'
    );
  }

  return runProfessionalFileOperation({
    operation,
    projectId,
    knowledgeBaseId,
    sources,
    params,
    outputName: refOf(args.outputName) || undefined,
    ...(boundDocxSource?.sha256 ? { expectedSourceSha256: boundDocxSource.sha256 } : {}),
    ...(boundDocxSource
      ? {
          sourceProvenance: {
            sourceDocumentId: boundDocxSource.documentId,
            dependencyTool: boundDocxSource.tool,
            boundByApp: true,
            requestedSourceReference:
              refOf(args.sourceDocumentId) || refOf(args.sourceName) || undefined,
          },
        }
      : {}),
  });
}

/**
 * The rows of THIS project the turn showed the model (and, for an edit, the rows
 * the document already cites), keyed by id — what an inline "[id:…]" may become.
 */
function knownRowsFor(
  context: ExecutionContext | undefined,
  projectId: string,
  existing: SourceManifestEntry[] = []
): Map<string, string> {
  const rows = new Map<string, string>();
  const add = (entry: SourceManifestEntry) => {
    if (entry?.sourceId && entry.sourceType !== 'project' && isEntityType(entry.sourceType)) {
      rows.set(entry.sourceId, entry.sourceType);
    }
  };
  for (const entry of existing) add(entry);
  if (context?.artifactContext && context.artifactContext.projectId === projectId) {
    for (const entry of context.artifactContext.manifest) add(entry);
  }
  return rows;
}

// ── Phase 1: normalize → (one) repair → validate ────────────────────────────
//
// The one orchestration every document write goes through. Its shape is the
// acceptance contract's: deterministic normalization always; a repair call ONLY
// when the failure is structural and only once; the strict validator and the
// content fingerprint are what decide whether the result may be stored. A
// refusal never writes anything.

type RepairNote = {
  attempted: boolean;
  outcome: string;
  latencyMs?: number;
  changedTokens?: number;
};

function structureCounts(outcome: NormalizationOutcome<any>) {
  return {
    rawItems: outcome.stats.rawItems,
    blocks: outcome.stats.blocks,
    idsAssigned: outcome.stats.idsAssigned,
    shapesRead: outcome.stats.shapesRead,
    linksLifted: outcome.stats.linksLifted,
    issues: outcome.issues.length,
  };
}

/**
 * What the user is told when a structure could not be converted. Deliberately
 * one sentence about the FORMAT, with the `wasApplied()` contract sentence —
 * never schema jargon, and never a claim that nothing happened without saying
 * why there was an attempt.
 */
function repairRefusalMessage(code: string): string {
  if (code === 'repair_content_changed') {
    return (
      "I couldn't safely apply that document change: converting the structure would have altered the text, " +
      'so I left the document alone. Nothing was changed.'
    );
  }
  if (code === 'repair_retargeted') {
    return (
      "I couldn't safely apply that document change: converting the structure would have pointed the edit at a " +
      'different part of the document, so I left it alone. Nothing was changed.'
    );
  }
  if (code === 'repair_cannot_convert') {
    return (
      "I couldn't safely apply that document change: converting the structure would have changed what the " +
      'document says, so I left the document alone. Nothing was changed.'
    );
  }
  return (
    "I couldn't safely apply that document change because its structure did not match the document format. " +
    'Nothing was changed.'
  );
}

async function normalizeDraftForTool(
  raw: unknown,
  knownRows: Map<string, string>,
  operation: 'create_artifact',
  diagnosticSeed?: { rawArgs?: unknown },
  authorization?: TurnCloudAuthorization | null,
  projectId?: string | null
): Promise<{ ok: true; blocks: ArtifactBlock[] } | { ok: false; message: string }> {
  const started = Date.now();
  const identity = await currentCloudIdentity();
  // CREATE diagnostic capture is opt-in (harness sets `__GN_ARTIFACT_DIAG__`);
  // when it is off `beginArtifactCreateTrace` returns null and every capture below
  // is skipped, so production behaviour is byte-for-byte unchanged and no document
  // content is retained.
  const trace = beginArtifactCreateTrace({
    provider: identity.provider,
    model: identity.model,
    rawArgs: diagnosticSeed?.rawArgs,
    rawBlocks: raw,
    shape: artifactDraftShapeOf(diagnosticSeed?.rawArgs ?? raw),
    topLevelKeys: createArgKeys(diagnosticSeed?.rawArgs ?? { blocks: raw }),
    ...(Array.isArray(raw) ? { blockCount: raw.length } : {}),
    blockTypes: rawBlockTypeNames(raw),
  });
  const first = normalizeArtifactDraft(raw, { knownRows });
  const firstIssues = first.issues.map((issue) => (typeof issue === 'string' ? issue : issue.message));
  if (trace) {
    trace.normalization = {
      classification: first.classification,
      ...(first.message ? { message: first.message } : {}),
      issues: firstIssues,
      rawItems: first.stats.rawItems,
      blocks: first.stats.blocks,
      idsAssigned: first.stats.idsAssigned,
      shapesRead: first.stats.shapesRead,
    };
  }
  if (first.ok && first.candidates) {
    recordArtifactStructureEvent({
      at: Date.now(),
      operation,
      classification: first.classification,
      provider: identity.provider,
      model: identity.model,
      shapeKeys: first.stats.shapeKeys,
      counts: structureCounts(first),
      latencyMs: Date.now() - started,
    });
    if (trace) {
      trace.repair = { attempted: false, parseResult: 'not_attempted' };
      trace.final = {
        ok: true,
        blockTypes: canonicalBlockTypeNames(first.candidates),
        blockCount: first.candidates.length,
      };
      finishArtifactCreateTrace(trace);
    }
    return { ok: true, blocks: first.candidates };
  }

  let repair: RepairNote | null = null;
  // A repairable failure is one where there IS a structure to convert: the best
  // canonical reading, or — when the readers could not name the payload at all —
  // the JSON that was sent. Prose never reaches the repair model.
  const structure = first.repairInput ?? first.candidates;
  if (first.classification === 'schema_validation_error' && structure != null) {
    const attempt = await attemptStructuralRepair({
      kind: 'draft',
      operation,
      structure,
      baseline: first.candidates ?? structure,
      issues: first.issues.map((issue) => (typeof issue === 'string' ? issue : issue.message)),
      knownRows,
      authorization: authorization ?? null,
      projectId: projectId ?? null,
    });
    if (trace) {
      trace.repair = {
        attempted: attempt.code !== 'repair_unavailable',
        ...(attempt.code === 'repair_unavailable' ? { reason: attempt.message } : {}),
        input: structure,
        rawReply: attempt.rawReply,
        output: attempt.repairedStructure,
        parseResult: repairParseResultOf(attempt),
        code: attempt.code,
        message: attempt.message,
        requestedReasoning: attempt.requestedReasoning ?? null,
        effectiveReasoning: attempt.effectiveReasoning ?? null,
        ...(attempt.finishReason ? { finishReason: attempt.finishReason } : {}),
        usage: attempt.usage ?? null,
        budget: attempt.budget ?? null,
      };
    }
    repair = {
      attempted: true,
      outcome: attempt.code,
      latencyMs: attempt.latencyMs,
      changedTokens: attempt.changedTokens,
    };
    if (attempt.code === 'repair_unavailable') {
      // Honest 3.69.1 behaviour: the structural reason, no claim about repair.
      repair = null;
    } else if (attempt.ok && attempt.blocks) {
      recordArtifactStructureEvent({
        at: Date.now(),
        operation,
        classification: 'repair_attempted',
        provider: attempt.provider ?? identity.provider,
        model: attempt.model ?? identity.model,
        shapeKeys: first.stats.shapeKeys,
        counts: structureCounts(first),
        repair,
        latencyMs: Date.now() - started,
      });
      if (trace) {
        trace.final = {
          ok: true,
          blockTypes: canonicalBlockTypeNames(attempt.blocks),
          blockCount: attempt.blocks.length,
        };
        finishArtifactCreateTrace(trace);
      }
      return { ok: true, blocks: attempt.blocks };
    } else {
      recordArtifactStructureEvent({
        at: Date.now(),
        operation,
        classification: attempt.code,
        errorCode: attempt.code,
        provider: attempt.provider ?? identity.provider,
        model: attempt.model ?? identity.model,
        shapeKeys: first.stats.shapeKeys,
        counts: structureCounts(first),
        repair,
        latencyMs: Date.now() - started,
      });
      if (trace) {
        trace.final = { ok: false, refusalCode: attempt.code, refusalReason: attempt.message };
        finishArtifactCreateTrace(trace);
      }
      return { ok: false, message: repairRefusalMessage(attempt.code) };
    }
  }

  recordArtifactStructureEvent({
    at: Date.now(),
    operation,
    classification: first.classification,
    provider: identity.provider,
    model: identity.model,
    shapeKeys: first.stats.shapeKeys,
    counts: structureCounts(first),
    repair,
    latencyMs: Date.now() - started,
  });
  if (trace) {
    trace.repair = { attempted: false, reason: 'no repairable structure', parseResult: 'not_attempted' };
    trace.final = { ok: false, refusalCode: first.classification, refusalReason: first.message };
    finishArtifactCreateTrace(trace);
  }
  return {
    ok: false,
    message: `The document content was not usable: ${first.message ?? 'the structure could not be read.'} Nothing was changed.`,
  };
}

async function normalizePatchForTool(
  raw: unknown,
  knownRows: Map<string, string>,
  documentBlocks: ArtifactBlock[],
  operation: 'edit_artifact',
  diagnosticSeed?: { target?: ArtifactEditTrace['target']; rawArgs?: unknown },
  authorization?: TurnCloudAuthorization | null,
  projectId?: string | null
): Promise<{ ok: true; ops: NonNullable<ReturnType<typeof normalizeArtifactPatch>['candidates']> } | { ok: false; message: string }> {
  const started = Date.now();
  const identity = await currentCloudIdentity();
  // Diagnostic capture is opt-in (harness sets `__GN_ARTIFACT_DIAG__`); when it is
  // off `beginArtifactEditTrace` returns null and every capture below is skipped,
  // so production behaviour is byte-for-byte unchanged.
  const trace = beginArtifactEditTrace({
    provider: identity.provider,
    model: identity.model,
    target: diagnosticSeed?.target,
    rawArgs: diagnosticSeed?.rawArgs,
    rawOps: raw,
    targetForm: editTargetFormOf(raw),
  });
  const first = normalizeArtifactPatch(raw, {
    knownRows,
    documentBlocks,
    diagnostics: trace !== null,
  });
  if (trace) {
    trace.validationIssues = first.issues.map((issue) => (typeof issue === 'string' ? issue : issue.message)).slice(0, 64);
  }
  if (trace && first.diagnostics) {
    if (first.diagnostics.echo) trace.echo = first.diagnostics.echo;
    if (first.diagnostics.read) trace.read = first.diagnostics.read;
  }
  if (first.ok && first.candidates) {
    recordArtifactStructureEvent({
      at: Date.now(),
      operation,
      classification: first.classification,
      provider: identity.provider,
      model: identity.model,
      shapeKeys: first.stats.shapeKeys,
      counts: structureCounts(first),
      latencyMs: Date.now() - started,
    });
    if (trace) {
      // The payload read straight through (canonical, a known variant, a proven
      // whole-document echo, or a keyed `{"insert_blocks": {…}}` op): the ONE
      // bounded repair was never reached. Stated explicitly so the trace answers
      // `repair.attempted` without the reader having to interpret `undefined`.
      trace.repair = { attempted: false };
      trace.final = { ok: true, ops: first.candidates, canonicalState: 'applied' };
      trace.normalizedOps = first.candidates;
      finishArtifactEditTrace(trace);
    }
    return { ok: true, ops: first.candidates };
  }

  const structure = first.repairInput ?? first.candidates;
  if (first.classification === 'schema_validation_error' && structure != null) {
    const attempt = await attemptStructuralRepair({
      kind: 'patch',
      operation,
      structure,
      baseline: first.candidates ?? structure,
      issues: first.issues.map((issue) => (typeof issue === 'string' ? issue : issue.message)),
      knownRows,
      documentBlocks,
      authorization: authorization ?? null,
      projectId: projectId ?? null,
    });
    const repair: RepairNote | null =
      attempt.code === 'repair_unavailable'
        ? null
        : { attempted: true, outcome: attempt.code, latencyMs: attempt.latencyMs, changedTokens: attempt.changedTokens };
    if (trace) {
      trace.repair = {
        attempted: attempt.code !== 'repair_unavailable',
        ...(attempt.code === 'repair_unavailable' ? { reason: attempt.message } : {}),
        input: structure,
        rawReply: attempt.rawReply,
        output: attempt.repairedStructure,
        parseResult: repairParseResultOf(attempt),
        code: attempt.code,
        message: attempt.message,
        changedTokens: attempt.changedTokens,
        fingerprint: attempt.fingerprint
          ? {
              preserved: attempt.fingerprint.verdict.preserved,
              changed: attempt.fingerprint.verdict.changed,
              truncated: attempt.fingerprint.verdict.truncated,
              beforeCount: attempt.fingerprint.verdict.beforeCount,
              afterCount: attempt.fingerprint.verdict.afterCount,
              baseline: contentFingerprint(attempt.fingerprint.before),
              result: contentFingerprint(attempt.fingerprint.after),
            }
          : undefined,
      };
    }
    if (attempt.ok && attempt.ops) {
      recordArtifactStructureEvent({
        at: Date.now(),
        operation,
        classification: 'repair_attempted',
        provider: attempt.provider ?? identity.provider,
        model: attempt.model ?? identity.model,
        shapeKeys: first.stats.shapeKeys,
        counts: structureCounts(first),
        repair,
        latencyMs: Date.now() - started,
      });
      if (trace) {
        trace.final = { ok: true, ops: attempt.ops, canonicalState: 'applied' };
        trace.normalizedOps = attempt.ops;
        finishArtifactEditTrace(trace);
      }
      return { ok: true, ops: attempt.ops };
    }
    if (attempt.code !== 'repair_unavailable') {
      recordArtifactStructureEvent({
        at: Date.now(),
        operation,
        classification: attempt.code,
        errorCode: attempt.code,
        provider: attempt.provider ?? identity.provider,
        model: attempt.model ?? identity.model,
        shapeKeys: first.stats.shapeKeys,
        counts: structureCounts(first),
        repair,
        latencyMs: Date.now() - started,
      });
      const message = repairRefusalMessage(attempt.code);
      if (trace) {
        trace.final = { ok: false, refusalCode: attempt.code, refusalReason: message, canonicalState: 'refused' };
        finishArtifactEditTrace(trace);
      }
      return { ok: false, message };
    }
  }

  recordArtifactStructureEvent({
    at: Date.now(),
    operation,
    classification: first.classification,
    provider: identity.provider,
    model: identity.model,
    shapeKeys: first.stats.shapeKeys,
    counts: structureCounts(first),
    latencyMs: Date.now() - started,
  });
  const message = first.message
    ? first.message.includes('Nothing was changed.')
      ? first.message
      : `${first.message} Nothing was changed.`
    : 'The edit could not be read. Nothing was changed.';
  if (trace) {
    if (!trace.repair) trace.repair = { attempted: false, reason: first.message };
    trace.final = { ok: false, refusalCode: first.classification, refusalReason: message, canonicalState: 'refused' };
    finishArtifactEditTrace(trace);
  }
  return { ok: false, message };
}

/**
 * ONE untrusted value → one field of canonical data, for the tool results that
 * render RECORDS back to the model.
 *
 * `list_communications`, `search_communications`, `fetch_inbox` and
 * `list_open_loops` all speak the application's row grammar — `• ` opens a
 * record, `[id:…]` names it, a quoted field carries a subject — and all four
 * interpolated the subject, the sender, the body and the stored summary raw. A
 * hostile subject therefore produced a COMPLETE second `• [id:rfi-031] …`
 * record, in a result whose own closing sentence tells the model to "cite the
 * [id:…]". The encoder is `evidence/serialize.ts` — the ONE contract Phase 3C
 * established for the evidence bundle; there is no second escaping rule.
 *
 * NOT applied to `renderBlocksForModel` below: an artifact's own narrative is
 * shown multi-line ON PURPOSE (the model edits it by block id), and a forged
 * `[blk_…]` gains nothing because every operation's ids are validated against
 * the real document before any write.
 */
const enc = (value: unknown, max: number): string => encodeEvidenceValue(value, max);

/** The document as the model reads it — every block preceded by its id. */
export function renderBlocksForModel(blocks: ArtifactBlock[]): string {
  const lines: string[] = [];
  for (const block of blocks) {
    switch (block.type) {
      case 'heading':
        lines.push(`[${block.id}] ${'#'.repeat(block.level)} ${block.text}`);
        break;
      case 'paragraph':
        lines.push(`[${block.id}] ${block.text}`);
        break;
      case 'bullet_list':
        lines.push(`[${block.id}] bullets: ${block.items.map((i) => `(item ${i.id}) ${i.text}`).join(' | ')}`);
        break;
      case 'numbered_list':
        lines.push(`[${block.id}] numbered: ${block.items.map((i) => `(item ${i.id}) ${i.text}`).join(' | ')}`);
        break;
      case 'checklist':
        lines.push(
          `[${block.id}] checklist: ${block.items
            .map((i) => `(item ${i.id}) [${i.checked ? 'x' : ' '}] ${i.text}${i.owner ? ` — ${i.owner}` : ''}`)
            .join(' | ')}`
        );
        break;
      case 'table':
        lines.push(
          `[${block.id}] table columns: ${block.columns.join(' | ')}; rows: ${block.rows
            .map((r) => `(row ${r.id}) ${r.cells.join(' | ')}`)
            .join(' ;; ')}`
        );
        break;
      case 'callout':
        lines.push(`[${block.id}] callout(${block.tone}): ${block.text}`);
        break;
      case 'divider':
        lines.push(`[${block.id}] divider`);
        break;
      case 'entity_reference':
        lines.push(`[${block.id}] link ${block.entityType}:${block.entityId}${block.note ? ` — ${block.note}` : ''}`);
        break;
      case 'source_reference':
        lines.push(`[${block.id}] source ${block.sourceType}:${block.sourceId}${block.note ? ` — ${block.note}` : ''}`);
        break;
      case 'visual_evidence':
        // The model reads back the canonical id — never bytes, never a path.
        // Showing the caption and the source id is what lets a targeted edit
        // keep pointing at the same photograph.
        lines.push(
          `[${block.id}] visual evidence: source:${block.sourceId}` +
            `${block.viewLabel ? ` — ${block.viewLabel}` : ''}${block.caption && block.caption !== block.viewLabel ? ` — ${block.caption}` : ''}`
        );
        break;
    }
  }
  return lines.join('\n');
}

/**
 * Resolve WHICH artifact a call means — id, the title the user named, the
 * artifact open on screen, or a sole existing artifact.
 *
 * The surface hint is used ONLY when the call named nothing, and it must belong
 * to the resolved project when there is one: an open artifact is context, not
 * authority, and editing a different project's document because it happens to
 * be on screen is precisely the borrowed-id failure this codebase closed for
 * projects.
 */
type ArtifactResolved = { ok: true; artifactId: string; title: string; projectId: string };
type ArtifactRefused = { ok: false; message: string; kind?: 'ambiguous' | 'not-found' | 'cross-project' };

async function resolveArtifactForTool(
  args: Record<string, any>,
  projectId: string | undefined,
  surfaceArtifactId?: string,
  turnArtifactId?: string
): Promise<ArtifactResolved | ArtifactRefused> {
  // A failed read is a failure, never "this project has no artifacts".
  let artifacts: ArtifactSummary[];
  try {
    artifacts = await artifactService.list(projectId);
  } catch (error) {
    return {
      ok: false,
      message: `The project's documents could not be read (${error instanceof Error ? error.message : String(error)}). Nothing was changed.`,
    };
  }
  const reference = unwrapArtifactIdReference(
    String(args?.id ?? args?.targetName ?? args?.artifactName ?? '').trim()
  );
  const pick = (a: ArtifactSummary): ArtifactResolved => ({
    ok: true,
    artifactId: a.id,
    title: a.title,
    projectId: a.projectId,
  });

  if (reference) {
    const resolved = await resolveArtifactAgainst(reference, artifacts, projectId);
    if (resolved.ok) return resolved;
    // 3.79.2 — a PLACEHOLDER is not a title. Live: the model, told to update
    // "the document it just created" whose creation had been refused, wrote
    // "[INSERT_ID_FROM_PREVIOUS_STEP]" (and two other phrasings on other runs);
    // resolving that as a title produced a candidate dump about a document that
    // never existed on top of the real refusal. The turn chain suppresses the
    // call entirely in the in-app path; this is the honest refusal for any
    // other surface that reaches the executor with one. A WRAPPED real id
    // (`[id:art_…]`, the display's own marker quoted back) is unwrapped before
    // this point and resolves normally — only genuine placeholders reach here.
    if (isPlaceholderArtifactReference(reference)) {
      return {
        ok: false,
        message:
          `"${reference}" is a placeholder, not the id or the title of a document, so I did not resolve it to any ` +
          'artifact. Nothing was changed.',
      };
    }
    // 3.79.6 — the call's own reference cannot settle the target, but the APP
    // already resolved the turn's document deterministically (the open surface,
    // or the user's own words). Any reference with no in-scope real target must
    // bind rather than refuse:
    //   • a FABRICATED id — a well-formed id matching no document is what a model
    //     invents when it has none (the live V01 failure reported
    //     `art_27145930-…` for a document it never touched);
    //   • a BARE UUID the model copied from nearby context — the second live V01
    //     failure reported the notebook's own id (`172b477c-…`) as the artifact id.
    //     The first version matched only the `art_…` SHAPE, so this one was not
    //     recognised as fabricated and a correct edit was refused;
    //   • an AMBIGUOUS title — two documents share it, and the turn's resolved
    //     target is the tie-breaker the invariant requires (never a guess).
    // A reference that matches a REAL artifact is respected above, and a
    // CROSS-PROJECT reference is its own refusal — that one names a real document
    // elsewhere, and the scope check is the point, so it is never re-bound here.
    if (turnArtifactId) {
      const bound = artifacts.find((a) => a.id === turnArtifactId);
      if (bound && (resolved.kind === 'not-found' || resolved.kind === 'ambiguous')) return pick(bound);
    }
    return resolved;
  }

  // The document the app resolved for this turn — the open one, or the one the
  // user's words named — is preferred over the open-surface fallback below.
  if (turnArtifactId) {
    const bound = artifacts.find((a) => a.id === turnArtifactId);
    if (bound) return pick(bound);
  }

  if (surfaceArtifactId) {
    const match = artifacts.find((a) => a.id === surfaceArtifactId);
    if (match) return pick(match);
    // Not in this scope's pool: either it was deleted, or it belongs to a
    // DIFFERENT project than the one this request is scoped to. 3.69.0 fell
    // through to "the project's only artifact" here — so "edit this" could land
    // on a document the user was not looking at. The open document is context,
    // never authority: when it is outside the scope, say so and change nothing.
    const direct = await artifactService.get(surfaceArtifactId).catch(() => null);
    if (direct) {
      return {
        ok: false,
        message:
          `The document open on screen ("${direct.summary.title}") belongs to a different project than this request. ` +
          'Nothing was changed. Name the document you mean, or open it first.',
      };
    }
  }

  if (artifacts.length === 1) return pick(artifacts[0]);
  if (artifacts.length === 0) {
    return {
      ok: false,
      message:
        'No artifact exists in this project yet. Ask me for one ("build me an execution plan") and I will create it. ' +
        'Nothing was changed.',
    };
  }
  return {
    ok: false,
    message:
      `Which artifact do you mean? This project has ${artifacts.length}: ` +
      artifacts
        .slice(0, 25)
        .map((a) => `"${a.title}" (id: ${a.id})`)
        .join('; ') +
      '. Nothing was changed.',
  };
}

async function resolveArtifactAgainst(
  reference: string,
  artifacts: ArtifactSummary[],
  projectId: string | undefined
): Promise<ArtifactResolved | ArtifactRefused> {
  // Try the scope's own artifacts first; if the reference is an artifact id,
  // fetch it directly so a cross-project id is still RESOLVED and then
  // scope-checked rather than silently "not found". (3.69.0 tested for a bare
  // hex id, but artifact ids are `art_<uuid>` — the direct read never ran.)
  let pool = artifacts;
  if (!pool.some((a) => a.id === reference) && /^art_[0-9a-f-]{20,}$/i.test(reference)) {
    const direct = await artifactService.get(reference).catch(() => null);
    if (direct) pool = [...pool, direct.summary];
  }
  const resolution = resolveArtifactTarget(pool, reference);
  if (resolution.kind !== 'resolved' || !resolution.artifact) {
    return { ok: false, message: resolution.message, kind: resolution.kind === 'ambiguous' ? 'ambiguous' : 'not-found' };
  }
  if (projectId && resolution.artifact.projectId !== projectId) {
    return {
      ok: false,
      kind: 'cross-project',
      message:
        `Artifact "${resolution.artifact.title}" belongs to a different project — I did not touch it. ` +
        'Nothing was changed.',
    };
  }
  return {
    ok: true,
    artifactId: resolution.artifact.id,
    title: resolution.artifact.title,
    projectId: resolution.artifact.projectId,
  };
}

/**
 * Which project an artifact tool is scoped to (3.69.1).
 *
 * 3.69.0 used `resolveProjectRef` — the READ resolver, which degrades a name
 * that does not resolve to "no project" — and then `?? context.projectId`. So a
 * `_projectName` the model got slightly wrong silently became the page on
 * screen, and a project the user's MESSAGE named lost to the active route: the
 * `run_skill` F-1 shape, on the tools that author durable documents. Now:
 *
 *   • `read`   — a named project that does not resolve degrades to every
 *                project, exactly the read contract `resolveProjectRef` keeps;
 *   • `write`  — a named project must resolve EXACTLY or the tool refuses; a
 *                call that names none takes the turn's trusted scope (the
 *                project the message named, then one created this turn, then
 *                the active route) and otherwise stays unscoped, because the
 *                artifact itself will carry the project;
 *   • `create` — as `write`, and a project is required (no "only project" tier;
 *                see `resolveTargetProject`).
 */
async function artifactProjectScope(
  args: Record<string, any>,
  context: ExecutionContext | undefined,
  mode: 'read' | 'write' | 'create'
): Promise<{ ok: true; projectId?: string } | { ok: false; result: ToolResult }> {
  const rawId = typeof args?.projectId === 'string' ? args.projectId.trim() : '';
  const rawName =
    (typeof args?._projectName === 'string' && args._projectName.trim()) ||
    (typeof args?.projectName === 'string' && args.projectName.trim()) ||
    '';
  const callNamedProject = !!(rawId || rawName);

  if (mode === 'read') {
    const res = await resolveProjectRef(rawId || undefined, rawName || undefined);
    if (!res.ok) return { ok: false, result: { content: res.message, metadata: { notApplied: true } } };
    if (res.id) return { ok: true, projectId: res.id };
    if (callNamedProject) return { ok: true, projectId: undefined };
    return { ok: true, projectId: trustedProjectScope(context)?.id };
  }

  if (!callNamedProject && mode === 'write') {
    return { ok: true, projectId: trustedProjectScope(context)?.id };
  }

  const res = await resolveTargetProject(args, context);
  if (res.kind === 'resolved') {
    if (callNamedProject && res.source !== 'explicit') {
      // The call named a project and resolution fell back to the page on
      // screen — the named reference did not resolve. Never redirect a write.
      return {
        ok: false,
        result: {
          content: `Error: the project this call named ("${rawName || rawId}") could not be identified. Nothing was changed.`,
          metadata: { notApplied: true },
        },
      };
    }
    return { ok: true, projectId: res.id };
  }
  if (res.kind === 'unresolved') {
    return {
      ok: false,
      result: {
        content:
          'An artifact must belong to a project and none could be resolved. Tell me which project (or open one) ' +
          'and I will do it. Nothing was changed.',
        metadata: { notApplied: true },
      },
    };
  }
  return { ok: false, result: projectResolutionError(res) };
}

/** The lifecycle gate, on the project the ARTIFACT belongs to. */
async function artifactLifecycleRefusal(projectId: string): Promise<ToolResult | null> {
  const block = await blockMutationForProjectId(projectId);
  return block ? { content: block.content, metadata: block.metadata } : null;
}


/**
 * STAGE 5 — an artifact may never list its OWN prior publication as a source.
 * The published document's source entry is `sourceType: 'source'` with the
 * document id; strip it by identity (never by title, which can change).
 * Artifact B may still cite Artifact A.
 */
function stripSelfArtifactSources(
  entries: SourceManifestEntry[],
  selfDocumentIds: Set<string>
): SourceManifestEntry[] {
  if (selfDocumentIds.size === 0) return entries;
  return entries.filter(
    (entry) => !(entry.sourceType === 'source' && selfDocumentIds.has(entry.sourceId))
  );
}

/**
 * The provenance an artifact revision may claim: exactly what this turn put in
 * front of the model (the pre-inference project-knowledge bundle), plus every
 * record the document itself links. Nothing else — a manifest that lists rows
 * the model never saw is a false source note in a formal document.
 */
function manifestFor(
  blocks: ArtifactBlock[],
  projectId: string,
  context: ExecutionContext | undefined,
  existing: SourceManifestEntry[] = [],
  visualRecords: Map<string, VisualManifestRecord> = new Map()
): SourceManifestEntry[] {
  const out: SourceManifestEntry[] = [];
  const seen = new Map<string, number>();
  const add = (entry: SourceManifestEntry) => {
    // Phase 4: the attachment locator is part of the identity — two files of
    // one message are two provenance facts, never collapsed into one.
    const attachmentKey = entry.attachment
      ? `:att${entry.attachment.attachmentIndex}:${entry.attachment.contentSha256 ?? ''}`
      : '';
    const key = `${entry.sourceType}:${entry.sourceId}${attachmentKey}`;
    if (!entry.sourceId) return;
    const at = seen.get(key);
    if (at !== undefined) {
      // A row already claimed by the bundle can be UPGRADED in place: an image
      // the document embeds adds its visual record to the entry that already
      // names it (Capability 14 — the source entry gains provenance, it is
      // never duplicated).
      if (entry.visual) {
        out[at] = { ...out[at], ...entry, label: out[at].label ?? entry.label };
      }
      return;
    }
    seen.set(key, out.length);
    out.push(entry);
  };
  for (const entry of existing) add(entry);
  if (context?.artifactContext && context.artifactContext.projectId === projectId) {
    for (const entry of context.artifactContext.manifest) add(entry);
  }
  // Phase 4: attachments the user asked Atlas to read in THIS conversation.
  // Their text was put in front of the model by `read_attachment`, so a
  // revision written in this conversation may claim them — with the structured
  // locator, scoped to the same project, deduped per file (two attachments of
  // one message stay two sources). Nothing here is authority: provenance only.
  const attachmentConversationId = String((context as any)?.sessionId ?? '');
  if (attachmentConversationId) {
    for (const material of getProjectAttachmentMaterials(attachmentConversationId, projectId)) {
      // Phase 3.77: the locator names the pages whose evidence the revision may
      // claim and HOW they were read — `native_text`, `vision_transcription`,
      // `visual_observation` or `mixed` — derived from the material's own
      // chunks. App-derived; the model never writes these.
      const chunks = Array.isArray(material.chunks) ? material.chunks : [];
      const pageNumbers = [
        ...new Set(
          chunks
            .map((chunk) => Number(chunk?.pageNumber))
            .filter((page) => Number.isFinite(page) && page > 0)
        ),
      ].sort((a, b) => a - b);
      const modality = chunks.length ? modalitySummary(chunks) : '';
      add({
        sourceType: 'communication',
        sourceId: material.communicationId,
        label: material.fileName,
        at: material.parentTimestamp || material.registeredAt,
        note: 'attachment read in this conversation',
        attachment: {
          attachmentIndex: material.attachmentIndex,
          fileName: material.fileName,
          format: material.format,
          ...(material.sizeBytes > 0 ? { sizeBytes: material.sizeBytes } : {}),
          ...(material.contentSha256 ? { contentSha256: material.contentSha256 } : {}),
          ...(material.pageCount ? { pages: material.pageCount } : {}),
          ...(pageNumbers.length ? { pageNumbers } : {}),
          ...(modality ? { modality } : {}),
        },
      });
    }
  }
  const now = Date.now();
  for (const block of blocks) {
    if (block.type === 'entity_reference') {
      add({ sourceType: block.entityType, sourceId: block.entityId, at: now, note: 'linked in the document' });
    } else if (block.type === 'source_reference') {
      add({ sourceType: block.sourceType, sourceId: block.sourceId, at: now, note: 'cited in the document' });
    } else if (block.type === 'visual_evidence') {
      // Image evidence is a source the revision EMBEDDED — app-recorded
      // provenance with the bytes' hash and how the image's meaning reached
      // the synthesis model (its ingest vision output, never the pixels).
      add({
        sourceType: 'source',
        sourceId: block.sourceId,
        at: now,
        note: 'included as visual evidence',
        ...(visualRecords.get(block.id) ? { visual: visualRecords.get(block.id) } : {}),
      });
    }
  }
  return out;
}

/** Links that appear in `after` but not in `before` — what a patch introduces. */
function newReferenceBlocks(before: ArtifactBlock[], after: ArtifactBlock[]): ArtifactBlock[] {
  const keyOf = (b: ArtifactBlock) =>
    b.type === 'entity_reference'
      ? `e:${b.entityType}:${b.entityId}`
      : b.type === 'source_reference'
        ? `s:${b.sourceType}:${b.sourceId}`
        : b.type === 'visual_evidence'
          ? `v:${b.sourceId}`
          : '';
  const had = new Set(before.map(keyOf).filter(Boolean));
  return after.filter((b) => {
    const key = keyOf(b);
    return key && !had.has(key);
  });
}

/**
 * What a previewed edit WOULD do, from the app's own counts — conditional
 * wording, never a completed-change sentence, because nothing has happened yet.
 */
export function describeProposedEdit(counts: {
  inserted: number;
  replaced: number;
  deleted: number;
  moved: number;
  linked: number;
}): string {
  const parts: string[] = [];
  const blocks = (n: number) => `${n} block${n === 1 ? '' : 's'}`;
  if (counts.deleted) parts.push(`would remove ${blocks(counts.deleted)}`);
  if (counts.replaced) parts.push(`would rewrite ${blocks(counts.replaced)}`);
  if (counts.inserted) parts.push(`would add ${blocks(counts.inserted)}`);
  if (counts.moved) parts.push(`would move ${blocks(counts.moved)}`);
  if (counts.linked) parts.push(`would add ${counts.linked} link${counts.linked === 1 ? '' : 's'}`);
  return parts.length > 0 ? parts.join(', ') : 'would change the document';
}

/** Read an artifact and derive its action candidates against the real registers. */
async function extractArtifactActions(
  artifactId: string
): Promise<
  | { ok: true; result: ReturnType<typeof extractActionCandidates>; title: string }
  | { ok: false; message: string }
> {
  const doc = await artifactService.getDocument(artifactId);
  if (!doc) return { ok: false, message: 'That artifact could not be read. Nothing was changed.' };
  const projectId = doc.detail.summary.projectId;

  // A failed register read must not look like "nothing exists yet" — that is
  // exactly how every action would be offered as missing and created twice.
  let tasks: any[];
  let risks: any[];
  let rfis: any[];
  let links: any[];
  try {
    [tasks, risks, rfis, links] = await Promise.all([
      tauriAdapter.invoke<any[]>('task_list', { projectId }),
      tauriAdapter.invoke<any[]>('risk_list', { projectId }),
      tauriAdapter.invoke<any[]>('rfi_list', { projectId }),
      tauriAdapter.invoke<any[]>('entity_link_list', { entityType: 'artifact', entityId: artifactId }),
    ]);
  } catch (error) {
    return {
      ok: false,
      message: `The project's registers could not be read to compare against (${error instanceof Error ? error.message : String(error)}). Nothing was changed.`,
    };
  }
  // Tasks previously created FROM this document, by item key.
  const linked = new Map<string, string>();
  for (const link of links ?? []) {
    if (link?.fromType === 'artifact' && link?.fromId === artifactId && link?.toType === 'task' && link?.relation === 'action_item' && link?.note) {
      linked.set(String(link.note), String(link.toId));
    }
  }
  const existing: ExistingRowRef[] = [
    ...(tasks ?? []).map((t: any) => ({ type: 'task' as const, id: t.id, label: String(t.title ?? '') })),
    ...(risks ?? []).map((r: any) => ({ type: 'risk' as const, id: r.id, label: String(r.title ?? '') })),
    ...(rfis ?? []).map((r: any) => ({
      type: 'rfi' as const,
      id: r.id,
      label: String(r.subject ?? r.title ?? ''),
      reference: r.rfiNo ? String(r.rfiNo) : undefined,
    })),
  ];
  const result = extractActionCandidates({
    blocks: doc.document.blocks,
    existing,
    ourNames: ['Verkís', 'verkis'],
    linked,
  });
  return { ok: true, result, title: doc.detail.summary.title };
}

/**
 * Resolve which register row an `update_*` call writes to.
 *
 * `update_task` / `update_project` / `update_event` have resolved by name since
 * the Ölgerðin incident, but the seven register updates still demanded a literal
 * UUID. Nothing was corrupted — every Rust update guards existence and returns
 * Err, so a bad id failed loudly — but a PM refers to "RFI-004", never to a UUID,
 * and on a 4B CPU model a failed tool call costs a whole re-plan cycle. In the
 * autonomous loop that means the work simply does not happen.
 *
 * Registers carry TWO identifying strings — a human reference number (rfiNo,
 * coNumber, refNo, submittalNumber) and a subject/title — so the label is
 * composite and `resolveWriteTarget`'s substring tier matches either half.
 * Resolution stays strict: exactly one row, or refuse with the candidate list.
 */
/**
 * Stage 2 — the structured outcome of resolving a register target. Reaches the
 * caller as `ToolResult.metadata.targetResolution` (Phase 9): the success/
 * ambiguity/not-found status is no longer flattened to prose, so a future
 * consumer — or the model, through the bounded result summary — can tell a
 * missing row apart from an ambiguous one. Additive: prose stays exactly as it
 * was, and `wasApplied()` still reads `metadata.notApplied`.
 */
export interface RegisterTargetResolution {
  status: 'resolved' | 'ambiguous' | 'not_found';
  kind?: TurnEntityKind;
  id?: string;
  projectId?: string;
  /** How the row was found: the model named it, or app state grounded "this". */
  resolutionSource: 'explicit' | 'current_object';
  candidates?: Array<{ id: string; label: string }>;
}

/** Spread into a ToolResult metadata to carry the structured resolution. */
function targetResolutionMeta(resolution: RegisterTargetResolution): Record<string, any> {
  return { targetResolution: resolution };
}

async function resolveRegisterTarget(opts: {
  /** IPC channel that lists the register, e.g. 'rfi:list'. */
  channel: string;
  /** Word used in messages, e.g. 'RFI'. */
  entityLabel: string;
  /** Raw tool args — read for id / targetName / title / projectId. */
  args: Record<string, any>;
  /** Extra arg keys the model uses to name this row, e.g. ['subject', 'rfiNo']. */
  lookupKeys?: string[];
  /** How to render a row for matching and for the candidate list. */
  labelOf: (row: any) => string;
  /**
   * The execution context, if any. Its `projectId` — the project Atlas is
   * actually running from — is used ONLY as a tie-breaker on an otherwise
   * AMBIGUOUS match (two projects both hold "RFI-004"). It never pre-filters
   * the search: doing that would risk a false "no match" for a row the user
   * legitimately meant in a different project than the one on screen. It can
   * only ever narrow a genuine tie, never manufacture a match that an
   * unscoped search would not have found.
   *
   * Its `groundedObjects` are the app's Stage-2 answer to "this Risk": used as
   * a fallback reference ONLY when this call names no target at all.
   */
  context?: ExecutionContext;
  /** Which groundable kind this register is, for the "this" fallback. */
  kind?: TurnEntityKind;
  /**
   * Extra fixed arguments for the LIST call (e.g. an event window, which the
   * `event:list` command requires). Merged under an explicit `projectId` so the
   * caller cannot accidentally override project scoping.
   */
  listArgs?: Record<string, any>;
}): Promise<
  | { ok: true; id: string; row: any; usedTitleAsLookup: boolean; resolution: RegisterTargetResolution }
  | { ok: false; message: string; resolution: RegisterTargetResolution }
> {
  const { channel, entityLabel, args, lookupKeys = [], labelOf, context, kind, listArgs } = opts;
  // `title` is the subtle one: with an id it is a rename, without one it is how
  // the caller named the row. pickUpdateReference flags that so the caller drops
  // it from the payload — applying a lookup title as a rename is what corrupted
  // the row in the original incident.
  const explicitAlias = lookupKeys.map((k) => args[k]).find((v) => typeof v === 'string' && v.trim());
  const picked = pickUpdateReference({
    id: args.id ?? args[`${entityLabel.toLowerCase()}Id`],
    targetName: args.targetName ?? explicitAlias,
    title: args.title,
    name: args.name,
  });
  let { reference } = picked;
  const { usedTitleAsLookup } = picked;

  // ── "this Risk" / "þetta" — the application grounds the target ────────────
  //
  // The model named NOTHING. If app state deterministically established an
  // object of this kind (an open row, a single selected row), use ITS canonical
  // id as the reference. This is application state, never model output, and it
  // is still resolved against the live rows below — a deleted/stale object
  // resolves to not-found and refuses, exactly like any other missing id. A
  // model-supplied id or name always wins (the branch above), so this can never
  // substitute a different row for the one the model named.
  // The rows the USER named this turn (by reference or full title). When this
  // holds a target of this kind, "this" is NOT ambiguous — the user named the
  // row — so the grounded fallback must not fire, and the write must land on one
  // of these ids (checked after resolution).
  const namedOfKind = kind
    ? (context?.namedTargets ?? []).filter((n) => n.kind === kind)
    : [];

  let resolutionSource: 'explicit' | 'current_object' = 'explicit';
  if (!reference && kind && namedOfKind.length === 0) {
    const grounded = context?.groundedObjects?.find((g) => g.kind === kind);
    if (grounded?.id) {
      reference = grounded.id;
      resolutionSource = 'current_object';
    }
  }

  const projectRef = (args.projectId as string | undefined) || undefined;
  // v3.79.20 HIGH-1: `args.projectId` is model output. On a user turn it may
  // only narrow the row search to a project the USER established — a model
  // may not pick the project a write lands in.
  if (projectRef && isUserTurnContext(context)) {
    const projects = (await tauriAdapter.invoke<Project[]>('project:list', undefined)) || [];
    const refProject =
      projects.find((p: any) => p.id === projectRef) ??
      projects.find((p: any) => p.name === projectRef);
    if (refProject) {
      const authority = projectAuthorityFor(context);
      if (verdictForProjectTarget(authority, refProject.id) !== 'authorized') {
        return {
          ok: false,
          message: projectResolutionError({
            kind: 'unauthorized-project',
            resolvedLabel: refProject.name,
            authorityDescription: authority.describe(),
          }).content,
          resolution: { status: 'not_found', kind, resolutionSource },
        };
      }
    }
  }
  const rows =
    (await tauriAdapter.invoke<any[]>(channel, {
      ...(listArgs ?? {}),
      ...(projectRef ? { projectId: projectRef } : {}),
    })) || [];

  let target = resolveWriteTarget(rows, reference, labelOf, entityLabel);

  // Ambiguous across projects, and the caller has an active project on
  // screen: narrow to it. This can only ever REDUCE an existing ambiguity —
  // it is applied after the unscoped search already found more than one
  // match, so it can never hide a row a plain search would have found.
  if (target.kind === 'ambiguous' && !projectRef && context?.projectId) {
    const inActiveProject = target.candidates.filter(
      (c: any) => c.projectId === context.projectId
    );
    if (inActiveProject.length === 1) {
      // 'exact' is the closest real label: once narrowed to the active
      // project it is a genuine unique match, not a fuzzy one.
      target = { kind: 'resolved', entity: inActiveProject[0], matchedOn: 'exact' };
    }
  }

  if (target.kind !== 'resolved') {
    const resolution: RegisterTargetResolution =
      target.kind === 'ambiguous'
        ? {
            status: 'ambiguous',
            kind,
            resolutionSource,
            candidates: (target.candidates as any[]).slice(0, 25).map((c) => ({
              id: c.id,
              label: labelOf(c),
            })),
          }
        : { status: 'not_found', kind, resolutionSource };
    return { ok: false, message: target.message, resolution };
  }

  // ── The user named a row of this kind; this write must land on it ─────────
  //
  // Covers the title case the envelope's reference check cannot see: a request
  // that named a row by its full subject, where the model supplied a different
  // id (or the grounded one). A named row is never silently replaced.
  if (namedOfKind.length > 0 && !namedOfKind.some((n) => n.id === target.entity.id)) {
    const named = namedOfKind.map((n) => n.label || n.id).join('", "');
    console.log(
      `[ToolExecutor] BLOCKED update_${entityLabel.toLowerCase()}: resolved "${labelOf(target.entity)}" but the request named "${named}"`
    );
    return {
      ok: false,
      message:
        `The request named "${named}", but this call resolves to "${labelOf(target.entity)}". ` +
        'Nothing was changed. Tell me which row you mean — or name the row exactly as the request did.',
      resolution: {
        status: 'resolved',
        kind,
        id: target.entity.id,
        projectId: target.entity.projectId,
        resolutionSource,
      },
    };
  }

  // The row names its project, and the call's own arguments may not have — an
  // `update_rfi` addressed purely by subject carries no `projectId` at all. The
  // pre-dispatch gate in `execute()` cannot see this project, so the lifecycle
  // check has to run here too, on the row the resolution actually produced.
  // A refusal is the `targetResolution` contract, and it ends with the
  // `wasApplied()` sentence.
  const lifecycleBlock = await blockMutationForRow(target.entity);
  if (lifecycleBlock) {
    console.log(
      `[ToolExecutor] BLOCKED update_${entityLabel.toLowerCase()} on ${target.entity.id}: project lifecycle is ${lifecycleBlock.reason}`
    );
    return {
      ok: false,
      message: lifecycleBlock.content,
      resolution: {
        status: 'resolved',
        kind,
        id: target.entity.id,
        projectId: target.entity.projectId,
        resolutionSource,
      },
    };
  }

  // ── The user named ONE row; this write must land on it ──────────────────
  //
  // The envelope's reference check closes the last row-level fan-out path: a
  // model that supplies a literal id (or a different title) skips the name
  // matching entirely — `resolveWriteTarget` treats an explicit id as
  // authoritative — so "Lokaðu RFI-031" could be written to another row with
  // nothing to notice. When the request named exactly one reference, the row
  // this call resolved must BE that row. A refusal is the `targetResolution`
  // contract and ends with the `wasApplied()` sentence.
  const namedRefs = context?.writeEnvelope?.references ?? [];
  if (namedRefs.length === 1) {
    const named = namedRefs[0];
    const verdict = namedReferenceVerdict(named, labelOf(target.entity), rows.map(labelOf));
    if (verdict === 'mismatch') {
      console.log(
        `[ToolExecutor] BLOCKED update_${entityLabel.toLowerCase()}: resolved "${labelOf(target.entity)}" but the request named ${named}`
      );
      return {
        ok: false,
        message:
          `The request named "${named}", but this call resolves to "${labelOf(target.entity)}". ` +
          'Nothing was changed. Tell me which row you mean — or name the row exactly as the request did.',
        resolution: {
          status: 'resolved',
          kind,
          id: target.entity.id,
          projectId: target.entity.projectId,
          resolutionSource,
        },
      };
    }

    // The same reference exists in more than one project — the ordinary case,
    // since every project numbers its RFIs from 001. A NAME lookup of "RFI-031"
    // is ambiguous and narrows to the project in scope; an explicit id skips
    // that narrowing entirely. So an id pointing at ANOTHER project's RFI-031
    // wrote to a register the user was not talking about (the 3.69.0 test for
    // this asserted only the envelope's derivation and never ran the write).
    if (verdict === 'match' && !projectRef) {
      const sameReference = rows.filter((row: any) => labelCarriesReference(named, labelOf(row)));
      if (sameReference.length > 1) {
        const scopeProjectId = trustedProjectScope(context)?.id;
        const inScope = scopeProjectId ? sameReference.filter((row: any) => row.projectId === scopeProjectId) : [];
        const wrongProject =
          (inScope.length === 1 && inScope[0].id !== target.entity.id) ||
          (inScope.length === 0 && target.matchedOn === 'id');
        if (wrongProject) {
          return {
            ok: false,
            message:
              `"${named}" exists in ${sameReference.length} projects, and this call pointed at one the request did not name. ` +
              'Nothing was changed. Name the project, or open it first.',
            resolution: {
              status: 'ambiguous',
              kind,
              resolutionSource,
              candidates: sameReference.slice(0, 25).map((row: any) => ({
                id: row.id,
                label: labelOf(row),
              })),
            },
          };
        }
      }
    }
  }

  if (resolutionSource === 'current_object') {
    console.log(
      `[ToolExecutor] update_${entityLabel.toLowerCase().replace(/\s+/g, '_')} → resolved "this ${kind}" from application state (${target.entity.id})`
    );
  }
  console.log(
    `[ToolExecutor] update_${entityLabel.toLowerCase().replace(/\s+/g, '_')} → "${labelOf(target.entity)}" (${target.entity.id}) via ${target.matchedOn}`
  );
  return {
    ok: true,
    id: target.entity.id,
    row: target.entity,
    usedTitleAsLookup,
    resolution: {
      status: 'resolved',
      kind,
      id: target.entity.id,
      projectId: target.entity.projectId,
      resolutionSource,
    },
  };
}

/** One delete tool's binding to the shared positive-delete contract. */
interface RegisterDeleteSpec {
  /** List channel, e.g. `rfi:list`. */
  channel: string;
  /** Delete channel, e.g. `rfi:delete`. */
  deleteChannel: string;
  /** Get channel for the post-delete read-back, e.g. `rfi:get`. */
  getChannel?: string;
  /** Word used in messages, e.g. `RFI`. */
  entityLabel: string;
  /** Raw tool args — read for id / targetName / title / name. */
  args: Record<string, any>;
  /** Extra arg keys that name the row, e.g. ['subject'] or ['coNumber']. */
  lookupKeys?: string[];
  /** Extra fixed arguments for the LIST call (e.g. an event window). */
  listArgs?: Record<string, any>;
  /** How to render a row for matching and the candidate list. */
  labelOf: (row: any) => string;
  context?: ExecutionContext;
  kind?: TurnEntityKind;
  /** Register identity for `emitDataChanged`. */
  dataType: DataChangedDetail['type'];
  /**
   * How to pass the resolved id to the delete command. Defaults to the bare id,
   * which the adapter wraps into `{ id }` for any `*delete*` channel. Commands
   * whose parameter is not a bare `id` pass an explicit payload.
   */
  deletePayload?: (id: string) => any;
  /** How to pass the id to the read-back get command. Defaults to the bare id. */
  getPayload?: (id: string) => any;
  /**
   * Capture the row's previous state BEFORE deletion, for the AI-undo log.
   * Passed the resolved id and row; returns the snapshot stored on the result.
   */
  previousStateOf?: (id: string, row: any) => Promise<Record<string, any> | undefined>;
  /**
   * An extra pre-delete guard on the RESOLVED row. Used by `delete_project`,
   * whose row carries no `projectId` for `blockMutationForRow` to check. Returns
   * a refusal ToolResult, or null to proceed.
   */
  beforeDelete?: (id: string, row: any) => Promise<ToolResult | null>;
  /**
   * Runs only after the row was positively deleted. Used by `delete_notebook`
   * to invalidate the renderer's LIVE vector index (the Rust purge removes the
   * durable rows; the in-memory index would otherwise keep answering this
   * session). A failure is logged and reported, never converted to a success.
   */
  afterDelete?: (id: string, row: any) => Promise<void>;
  /**
   * When true, a list-based resolution that cannot run (e.g. `finance_row_list`
   * requires a project) may fall back to an explicit canonical UUID `args.id`.
   * The delete's own rows-affected count still refuses a non-existent id, so a
   * fabricated id can never be reported as deleted.
   */
  fallbackToExplicitId?: boolean;
}

/**
 * Delete ONE canonical row — positively resolved, then read back absent.
 *
 * This is the safe-delete contract every user-facing canonical delete shares:
 *
 *   1. RESOLVE. The request id is never trusted. The target is found against
 *      the live rows exactly as every register update is, so a fabricated id, an
 *      unknown name or an ambiguous title refuses (via `resolveWriteTarget`'s
 *      message, which ends with the `wasApplied()` sentence) and the lifecycle
 *      gate on the row's own project applies. `id` is a reference, not truth.
 *   2. DELETE. Rows affected is read from the command. 0 rows affected is a
 *      refusal, never a verified delete: "already gone" is not "deleted".
 *   3. VERIFY. When the register has a get channel the row must be provably
 *      ABSENT before the delete may read as success. A delete that reported a
 *      count while the row survives is refused, not narrated.
 *
 * Only then is `emitDataChanged` fired and a truthful result returned. The
 * verified confirmation line is built from this result (`buildVerifiedConfirmation`
 * reads `wasApplied()`), so a refusal can never become a green "✓ … deleted".
 */
/**
 * The ONE registry of destructive tools. Both the delete itself and the chat's
 * confirmation flow build their spec here, so a confirmation binds the exact row
 * the delete would have chosen — never a re-resolved one.
 *
 * `fetchPrev` is the executor's previous-state capture, passed in rather than
 * reached for, because the registry is also used for a read-only preview (where
 * no previous state exists).
 */
export function buildDeleteSpec(
  toolName: string,
  args: Record<string, any>,
  context: ExecutionContext | undefined,
  fetchPrev: (kind: string, id: string) => Promise<Record<string, any> | undefined>
): RegisterDeleteSpec | null {
  switch (toolName) {
    case 'delete_project':
      return {
        channel: 'project:list',
        deleteChannel: 'project:delete',
        getChannel: 'project:get',
        entityLabel: 'project',
        args,
        labelOf: (p) => (typeof p.name === 'string' && p.name.trim() ? p.name : '(unnamed)'),
        // Lifecycle authority on the RESOLVED project — a frozen, closed or
        // unknown project may not be deleted any more than it may be renamed.
        // A project row carries no projectId for `blockMutationForRow`.
        beforeDelete: async (id) => {
          const lifecycleBlock = await blockMutationForProjectId(id);
          return lifecycleBlock
            ? { content: lifecycleBlock.content, metadata: lifecycleBlock.metadata }
            : null;
        },
        previousStateOf: (id) => fetchPrev('project', id),
        dataType: 'project',
      };

    case 'delete_task':
      return {
        channel: 'task:list',
        deleteChannel: 'task:delete',
        getChannel: 'task:get',
        entityLabel: 'task',
        args,
        labelOf: (t) => (typeof t.title === 'string' && t.title.trim() ? t.title : '(untitled)'),
        context,
        kind: 'task',
        dataType: 'task',
        previousStateOf: (id) => fetchPrev('task', id),
      };

    case 'delete_note':
      return {
        channel: 'note:list',
        deleteChannel: 'note:delete',
        getChannel: 'note:get',
        entityLabel: 'note',
        args,
        labelOf: (n) => (typeof n.title === 'string' && n.title.trim() ? n.title : '(untitled)'),
        context,
        kind: 'note',
        dataType: 'note',
        previousStateOf: (id) => fetchPrev('note', id),
      };

    case 'delete_cost_estimate':
      return {
        channel: 'costEstimate:list',
        deleteChannel: 'costEstimate:delete',
        getChannel: 'costEstimate:get',
        entityLabel: 'cost estimate',
        args,
        lookupKeys: ['estimateName'],
        labelOf: (e) => `${e.title ?? 'Untitled'}${e.version ? ` (v${e.version})` : ''}`,
        dataType: 'all',
      };

    case 'delete_event': {
      // `event:list` requires a window — an unbounded call returns nothing.
      const now = new Date();
      const from = new Date(now.getFullYear() - 2, 0, 1).getTime();
      const to = new Date(now.getFullYear() + 2, 11, 31).getTime();
      return {
        channel: 'event:list',
        listArgs: { startDate: from, endDate: to },
        deleteChannel: 'event_delete',
        getChannel: 'event_get',
        entityLabel: 'event',
        args,
        labelOf: (e) => (typeof e.title === 'string' && e.title.trim() ? e.title : '(untitled)'),
        previousStateOf: (id) => fetchPrev('event', id),
        dataType: 'event',
      };
    }

    case 'delete_finance_row':
      return {
        channel: 'finance_row_list',
        deleteChannel: 'finance_row_delete',
        entityLabel: 'finance row',
        args,
        labelOf: (r) => (typeof r.name === 'string' && r.name.trim() ? r.name : (r.id ?? 'finance row')),
        context,
        dataType: 'all',
        fallbackToExplicitId: true,
      };

    case 'delete_deliverable':
      return {
        channel: 'deliverable_list',
        deleteChannel: 'deliverable_delete',
        entityLabel: 'deliverable',
        args,
        lookupKeys: ['code'],
        labelOf: (d) => registerLabel(d.code, d.title),
        context,
        kind: 'deliverable',
        dataType: 'deliverable',
        fallbackToExplicitId: true,
      };

    case 'delete_notebook': {
      // The Rust purge removes the durable source records. Capture the document
      // ids before the delete so the SAME session's vector index can be cleared
      // afterwards — `document_embeddings` rows are gone, but the in-memory
      // cache is client state the backend cannot reach.
      let documentIds: string[] = [];
      let listError = '';
      return {
        channel: 'knowledgebase:list',
        deleteChannel: 'knowledgebase:delete',
        entityLabel: 'notebook',
        args,
        labelOf: (kb) => (typeof kb.name === 'string' && kb.name.trim() ? kb.name : (kb.id ?? 'notebook')),
        dataType: 'all',
        fallbackToExplicitId: true,
        beforeDelete: async (id) => {
          try {
            const rows = await tauriAdapter.invoke<any[]>('knowledgebase:listDocuments', id);
            documentIds = (Array.isArray(rows) ? rows : [])
              .map((row) => String(row?.id ?? ''))
              .filter(Boolean);
          } catch (error) {
            listError = String(error);
            appWarn('[ToolExecutor]', 'Could not list the Notebook documents before deletion', {
              knowledgeBaseId: id,
              error: listError,
            });
          }
          return null;
        },
        afterDelete: async () => {
          const errors: string[] = [];
          if (listError) {
            errors.push(`could not list the Notebook documents: ${listError}`);
          }
          for (const documentId of documentIds) {
            try {
              await ragService.removeDocument(documentId);
              await refTreeService.evict(documentId);
            } catch (error) {
              errors.push(`${documentId}: ${String(error)}`);
            }
          }
          // Throwing turns this into `cleanupErrors` on the tool result, so the
          // chat cannot report a clean deletion when the live index survived.
          if (errors.length > 0) throw new Error(errors.join('; '));
        },
      };
    }

    case 'delete_rfi':
      return {
        channel: 'rfi:list',
        deleteChannel: 'rfi:delete',
        getChannel: 'rfi:get',
        entityLabel: 'RFI',
        args,
        lookupKeys: ['rfiNo', 'rfiNumber', 'subject'],
        labelOf: (r) => registerLabel(r.rfiNo ?? r.rfiNumber, r.subject),
        context,
        kind: 'rfi',
        dataType: 'rfi',
      };

    case 'delete_risk':
      return {
        channel: 'risk:list',
        deleteChannel: 'risk:delete',
        entityLabel: 'risk',
        args,
        labelOf: (r) => (typeof r.title === 'string' && r.title.trim() ? r.title : '(untitled)'),
        context,
        kind: 'risk',
        dataType: 'risk',
      };

    case 'delete_change_order':
      return {
        channel: 'co:list',
        deleteChannel: 'co:delete',
        getChannel: 'co:get',
        entityLabel: 'change order',
        args,
        lookupKeys: ['coNumber', 'coNo'],
        labelOf: (c) => registerLabel(c.coNumber ?? c.coNo, c.title),
        context,
        kind: 'changeOrder',
        dataType: 'change_order',
      };

    case 'delete_submittal':
      return {
        channel: 'submittal:list',
        deleteChannel: 'submittal:delete',
        entityLabel: 'submittal',
        args,
        lookupKeys: ['submittalNumber'],
        labelOf: (s) => registerLabel(s.submittalNumber, s.title),
        context,
        kind: 'submittal',
        dataType: 'submittal',
      };

    case 'delete_time_entry':
      return {
        channel: 'time_entry:list',
        deleteChannel: 'time_entry:delete',
        entityLabel: 'time entry',
        args,
        labelOf: (t) => (typeof t.description === 'string' && t.description.trim() ? t.description : (t.id ?? 'time entry')),
        dataType: 'all',
        fallbackToExplicitId: true,
      };

    default:
      return null;
  }
}

/**
 * The RESOLVE phase of the delete contract, shared by the delete and the chat
 * confirmation preview. Never trusts `args.id`; a fabricated id, an unknown name
 * or an ambiguous title refuses here.
 */
async function resolveDeleteRow(spec: RegisterDeleteSpec): Promise<
  | { ok: true; id: string; row: any; resolution: RegisterTargetResolution }
  | { ok: false; message: string; resolution: RegisterTargetResolution }
> {
  const {
    channel, entityLabel, args, lookupKeys, listArgs, labelOf, context, kind, fallbackToExplicitId,
  } = spec;

  const target = await resolveRegisterTarget({
    channel,
    entityLabel,
    // A delete carries no payload, so a supplied title is unambiguously the NAME
    // of the row to remove — never a rename. `resolveRegisterTarget` still holds
    // it to the same id-exists / unique-name / ambiguous-refusal rules.
    args,
    lookupKeys,
    listArgs,
    labelOf,
    context,
    kind,
  }).catch((e) => ({
    ok: false as const,
    message: `Could not look up the ${entityLabel} to delete: ${
      e instanceof Error ? e.message : String(e)
    }. Nothing was changed.`,
    resolution: { status: 'not_found' as const, kind, resolutionSource: 'explicit' as const },
  }));

  if (target.ok) {
    return { ok: true, id: target.id, row: target.row, resolution: target.resolution };
  }
  if (fallbackToExplicitId && typeof args.id === 'string' && looksLikeUuid(args.id)) {
    // Some entities have no list channel that works without a project (finance
    // rows, deliverables). A caller that supplied an explicit canonical id is
    // still held to the contract by the delete's own rows-affected count below:
    // an id that does not exist affects 0 rows and is refused.
    return {
      ok: true,
      id: args.id,
      row: { id: args.id },
      resolution: { status: 'resolved', kind, id: args.id, resolutionSource: 'explicit' },
    };
  }
  return { ok: false, message: target.message, resolution: target.resolution };
}

/**
 * Resolve a destructive request to its canonical target WITHOUT deleting it —
 * what the interactive chat stores in a pending confirmation, so "yes" executes
 * exactly the row the user was shown and nothing re-selects it.
 *
 * Uses the same registry and the same `resolveDeleteRow` the delete itself uses,
 * so the preview can never name a different row than the delete would remove.
 * The lifecycle gate is NOT applied here: it is re-read at execution time, so a
 * project frozen between the proposal and the "yes" still refuses.
 */
export async function resolveDeleteTargetForConfirmation(
  toolName: string,
  args: Record<string, any>,
  context?: ExecutionContext
): Promise<
  | { ok: true; target: { tool: string; id: string; projectId?: string; label: string } }
  | { ok: false; message: string; unknownTool?: boolean }
> {
  const spec = buildDeleteSpec(toolName, args, context, async () => undefined);
  if (!spec) {
    return {
      ok: false,
      unknownTool: true,
      message: `"${toolName}" has no canonical row to bind. Nothing was changed.`,
    };
  }
  const resolved = await resolveDeleteRow(spec);
  if (!resolved.ok) return { ok: false, message: resolved.message };
  return {
    ok: true,
    target: {
      tool: toolName,
      id: resolved.id,
      projectId: resolved.row?.projectId,
      label: spec.labelOf(resolved.row),
    },
  };
}

async function deleteRegisterTarget(spec: RegisterDeleteSpec): Promise<ToolResult> {
  const {
    deleteChannel, getChannel, entityLabel, dataType, deletePayload, getPayload, previousStateOf, beforeDelete, labelOf,
  } = spec;

  const resolved = await resolveDeleteRow(spec);
  if (!resolved.ok) {
    return {
      content: resolved.message,
      metadata: { notApplied: true, ...targetResolutionMeta(resolved.resolution) },
    };
  }
  const { id, row, resolution } = resolved;

  const label = labelOf(row);
  const projectId = row?.projectId;

  if (beforeDelete) {
    const guard = await beforeDelete(id, row);
    if (guard) return guard;
  }

  const previousState = previousStateOf ? await previousStateOf(id, row) : undefined;

  let rowsAffected: number | null = null;
  let cleanupErrors: string[] = [];
  try {
    const raw = await tauriAdapter.invoke<any>(
      deleteChannel,
      deletePayload ? deletePayload(id) : id
    );
    // A canonical delete returns a row count; a source purge returns a report
    // whose `removed` IS that count plus the derived-cleanup outcome. Reading
    // only `number` here would treat a zero-row purge report as success.
    rowsAffected =
      typeof raw === 'number'
        ? raw
        : raw && typeof raw === 'object' && typeof raw.removed === 'number'
          ? raw.removed
          : null;
    if (raw && typeof raw === 'object' && Array.isArray(raw.fileCleanupErrors)) {
      cleanupErrors = raw.fileCleanupErrors.filter((e: unknown) => typeof e === 'string');
    }
  } catch (e) {
    return {
      content: `Could not delete ${entityLabel} "${label}": ${
        e instanceof Error ? e.message : String(e)
      }. Nothing was changed.`,
      metadata: { notApplied: true, ...targetResolutionMeta(resolution) },
    };
  }

  if (rowsAffected === 0) {
    return {
      content: `"${label}" was already gone. Nothing was changed.`,
      metadata: { notApplied: true, ...targetResolutionMeta(resolution) },
    };
  }

  if (getChannel) {
    const after = await tauriAdapter.invoke<any>(getChannel, getPayload ? getPayload(id) : id);
    if (after) {
      return {
        content: `Error: "${label}" still exists after the delete — it was not removed. Nothing was changed.`,
        metadata: { notApplied: true, ...targetResolutionMeta(resolution) },
      };
    }
  }

  if (spec.afterDelete) {
    try {
      await spec.afterDelete(id, row);
    } catch (e) {
      cleanupErrors.push(String(e));
    }
  }

  emitDataChanged({ type: dataType, action: 'delete', id, projectId });
  return {
    content: `Deleted ${entityLabel} "${label}"${projectId ? ` from project ${projectId}` : ''} (ID: ${id}).${
      cleanupErrors.length > 0
        ? ` It is no longer retrievable, but a stored file or the live search index could not be cleaned up: ${cleanupErrors.join('; ')}`
        : ''
    }`,
    ...(previousState ? { previousState } : {}),
    metadata: {
      deleted: true,
      ...(projectId ? { projectId } : {}),
      ...(cleanupErrors.length > 0 ? { cleanupErrors } : {}),
      ...targetResolutionMeta(resolution),
    },
  };
}

/**
 * Turn whatever the model gave us for "which project" into an id.
 *
 * Accepts an explicit id, or a name to match — exact first, then substring in
 * either direction, because a model writes "Ölgerðin" for "Ölgerðin — Stækkun".
 * Returns undefined rather than a guess when nothing matches; callers decide
 * whether the project is required.
 */
// ── Cost estimate helpers ────────────────────────────────────────────────────
//
// A `cost_estimates` row stores the whole EstimateDocument as `data_json`, so
// the vísitala rides inside it and needed no migration — the same trick
// `projectProfile` uses inside `projects.metadata`.

/** The vísitala stamp on a DB row, reading through its `dataJson`. */
function readEstimateIndexStamp(rowLike: any): PriceIndexStamp | null {
  return readIndexStamp(hydrateStoredEstimate(rowLike));
}

/** Resolve an estimate by id or title, or refuse with the candidate list. */
async function resolveEstimateTarget(args: Record<string, any>) {
  return resolveRegisterTarget({
    channel: 'costEstimate:list',
    entityLabel: 'cost estimate',
    args,
    lookupKeys: ['estimateName'],
    labelOf: (e: any) => `${e.title ?? 'Untitled'}${e.version ? ` (v${e.version})` : ''}`,
  });
}

/**
 * The outcome of resolving one project's identity from a call's own id/name
 * arguments — id-only, name-only, both agreeing, or (FINAL_READINESS_AUDIT.md
 * F-1c) both disagreeing. Shared by every project-scoped write and read tool
 * so "does an id and a name given together actually agree" can never drift
 * between call sites the way project-NAME matching itself once did (F-1a).
 */
type ProjectResolution =
  | { kind: 'resolved'; id: string; source: 'explicit' | 'context' }
  | { kind: 'ambiguous'; candidates: Project[]; message: string }
  | { kind: 'name-not-found'; name: string }
  | {
      kind: 'conflict';
      /** Which half of the pair is the problem. */
      reason: 'mismatch' | 'invalid-id' | 'untrusted-id';
      /** What the id resolves to — the raw id string itself when it does not exist. */
      idLabel: string;
      /** What the name resolves to. */
      nameLabel: string;
    }
  | { kind: 'unresolved' }
  /**
   * v3.79.20 HIGH-1 — the identity RESOLVED (the call named a real project),
   * but the user's OWN authority does not cover it: nothing was open, and the
   * request named no project, so a project supplied only by the model cannot
   * authorise a write. See `atlasRuntime/projectWriteAuthority.ts`.
   */
  | { kind: 'no-project-authority' }
  /**
   * v3.79.20 HIGH-1 — a project WAS established (open or named) and the
   * resolved target is a DIFFERENT one the request did not name. A project id
   * cannot redirect a write.
   */
  | { kind: 'unauthorized-project'; resolvedLabel: string; authorityDescription: string }
  /**
   * POST_READY_BACKLOG.md R-1 — the turn's own message-derived scope is
   * AMBIGUOUS or EXPLICIT_UNRESOLVED. Distinct from every kind above: those
   * are all about whether THIS CALL's own id/name resolve; these two fire
   * BEFORE the call's own id/name are even considered, because no
   * project-scoped write may proceed for a turn whose scope could not be
   * established, no matter how self-consistent the call itself looks.
   */
  | { kind: 'scope-ambiguous'; candidates: Array<{ id: string; name: string }> }
  | { kind: 'scope-unresolved'; reference: string };

/**
 * The turn's own deterministically-established project SCOPE —
 * FINAL_READINESS_AUDIT.md F-30 / POST_READY_BACKLOG.md R-1 — never the
 * model's. Reads `ExecutionContext.projectScope` (the full four-state
 * answer `preflightProject()` gave) when present; falls back to the
 * narrower `namedProjectId`/`namedProjectName` — read exactly as before —
 * for every existing caller (tests included) that constructs a context by
 * hand and only ever set those. See `matchProjectIdentity`'s doc comment for
 * why this exists as a SEPARATE input from `context.projectId` (the active
 * route) and from the call's own `args` (untrusted, model-generated).
 */
function resolveProjectScope(context?: ExecutionContext): ProjectScopeState {
  if (context?.projectScope) return context.projectScope;
  if (context?.namedProjectId) {
    return {
      kind: 'trusted',
      projectId: context.namedProjectId,
      projectName: context.namedProjectName || context.namedProjectId,
    };
  }
  return { kind: 'none' };
}

/**
 * `resolveTargetProject`'s FALLBACK scope for "the call gave nothing at
 * all" — never a veto. The turn's own named project wins first
 * (`resolveProjectScope`); otherwise a project created earlier in THIS turn,
 * then the active route, in the same order this function has always used
 * them (tiers 2–3, pre-dating F-30).
 *
 * Deliberately NOT used to veto a LONE, disagreeing, EXPLICIT id the call
 * DOES supply. An earlier version of this fix tried exactly that — treating
 * `context.projectId`/`lastCreatedProjectId` as authoritative enough to
 * refuse a disagreeing explicit `projectId` — and it broke a real,
 * deliberately-designed contract: `projectScoping.test.ts`'s Stage 1A test
 * "an explicit projectId in the update args still outranks the active
 * project" exists precisely because a model correctly carrying forward a
 * different project's id (from earlier in the same conversation, without
 * the user re-typing its name) is legitimate, not suspicious. Only
 * `namedProjectId` — derived from THIS message, just now — is a strong
 * enough signal to justify refusing a disagreeing explicit id; merely
 * ambient context never was, and F-30's own evidence never required it to
 * be.
 *
 * POST_READY_BACKLOG.md R-1: an AMBIGUOUS/EXPLICIT_UNRESOLVED scope never
 * falls back to a same-turn create or the active route either. In practice
 * `matchProjectIdentity`'s own top-of-function check already intercepts and
 * returns before this function is ever reached for those two states (see
 * its doc comment) — but the explicit `undefined` below means this
 * function independently refuses to offer a fallback scope even if that
 * ordering ever changes.
 */
function trustedProjectScope(context?: ExecutionContext): { id: string; name: string } | undefined {
  const scope = resolveProjectScope(context);
  if (scope.kind === 'trusted') return { id: scope.projectId, name: scope.projectName };
  if (scope.kind === 'ambiguous' || scope.kind === 'explicit_unresolved') return undefined;
  if (context?.lastCreatedProjectId) {
    return { id: context.lastCreatedProjectId, name: 'the project just created this turn' };
  }
  if (context?.projectId) {
    return { id: context.projectId, name: 'the active project' };
  }
  return undefined;
}

/**
 * The project whose attached folder a `folder_*` call is confined to.
 *
 * Chat sets `context.projectId`. A non-chat executor (the autonomous loop, and
 * a human-approved `approved-proposal` execution) sets `executionProjectId` and
 * `lastCreatedProjectId` but deliberately not `projectId`; the folder handlers
 * read only `projectId`, so every approved folder operation had no root and Rust
 * refused with "No folder is attached to this project" even though the project
 * had one. Resolve the execution's own project here, never a guess: this is the
 * same project the authority is bound to.
 */
function folderContextProjectId(context?: ExecutionContext): string | undefined {
  return context?.projectId || context?.executionProjectId || context?.lastCreatedProjectId;
}

/**
 * v3.79.20 HIGH-1 — is this execution an interactive USER turn, whose project
 * authority must be derived from the user's own message/selection?
 *
 * The non-chat executors (the autonomous loop, playbooks, the Telegram/renderer
 * bridge) build their own contexts and carry their own authority for a project
 * the model never chose — refusing them would break "one assistant" for no
 * security gain, exactly as `mutationPolicy`/`writeEnvelope` are deliberately
 * absent there. Every interactive chat/operator turn sets `rawUserMessage` and
 * `projectScope`, so the boundary is always on where user authority exists.
 */
function isUserTurnContext(context?: ExecutionContext): boolean {
  return !!(
    (context?.rawUserMessage && context.rawUserMessage.trim()) ||
    context?.projectScope ||
    context?.writeEnvelope ||
    context?.mutationPolicy
  );
}

/** The authority ids and their human description for THIS execution. */
function projectAuthorityFor(context?: ExecutionContext) {
  const scope = resolveProjectScope(context);
  return projectWriteAuthorityOf({
    scope,
    activeProjectId: context?.projectId,
    namedProjectId: context?.namedProjectId,
    lastCreatedProjectId: context?.lastCreatedProjectId,
    executionProjectId: context?.executionProjectId,
    createdProjectThisTurnId: context?.createdProjectThisTurnId,
  });
}

/**
 * v3.79.20 HIGH-1 — the ONE project write-authority decision, shared by every
 * project-scoped write path.
 *
 * PROJECT RESOLUTION IS NOT PROJECT AUTHORIZATION. A resolved id that the
 * application cannot attribute to the USER (or to a trusted executor) is
 * refused rather than written to. Returns `null` when the write may proceed.
 */
function projectAuthorityRefusal(
  context: ExecutionContext | undefined,
  resolvedId: string,
  projects: Project[]
): Extract<ProjectResolution, { kind: 'no-project-authority' | 'unauthorized-project' }> | null {
  if (!isUserTurnContext(context)) return null;
  const authority = projectAuthorityFor(context);
  const verdict = verdictForProjectTarget(authority, resolvedId);
  if (verdict === 'authorized') return null;
  const resolvedName =
    projects.find((p: any) => p.id === resolvedId)?.name ?? resolvedId;
  if (verdict === 'no-authority') return { kind: 'no-project-authority' };
  return {
    kind: 'unauthorized-project',
    resolvedLabel: resolvedName,
    authorityDescription: authority.describe(),
  };
}

/**
 * Resolve project identity from a call's OWN id/name arguments alone — no
 * execution context, no fallback tiers. This is the ONE place the F-1c
 * agreement rule is implemented, so `resolveTargetProject`, `resolveProjectRef`
 * and the `update_task`/`update_tasks` inline scoping cannot drift into three
 * different answers for "what happens when both are given" — which is exactly
 * how F-1c happened: each accepted a UUID-shaped id outright and never even
 * looked at a name given alongside it.
 *
 * FINAL_READINESS_AUDIT.md P1 (F-1c): the production local model — asked to
 * act on a project outside its trimmed context snapshot (the local prompt
 * lists ids for only the 5 most-recently-updated projects) — regularly pairs
 * the CORRECT project name with ANOTHER project's real UUID, because it can
 * see that id in its own live context and reaches for it rather than
 * admitting it has none. Every resolver used to trust the id unconditionally,
 * so that pairing wrote to — and reported success on — a project the user
 * never named. Two real examples, replayed against the live app: a
 * `create_task` batch and an `update_project_profile` overwrote "Brú yfir
 * Ölfusá" while every block carried
 * `_projectName: "Hverfisgata 12 - viðbygging"`; a `reschedule_project` with
 * the same shape re-baselined "Skólphreinsistöð Klettagörðum"'s entire task
 * list. Both reported success.
 *
 * Contract, in order:
 *   1. Neither an id nor a name was supplied → `unresolved`. The caller
 *      decides what to fall back to (trusted context, "only project in the
 *      workspace", or nothing at all — that varies by caller and is
 *      deliberately NOT this function's job).
 *   2. A name only (no id) → the same exact-then-unique-substring-else-refuse
 *      algorithm every project lookup already shares.
 *   3. An id only (no name), and it exists → resolved.
 *   4. An id only, and it does NOT exist → `unresolved`. A lone bad id is
 *      model noise, not a deliberate reference — unchanged from before F-1c,
 *      and what lets `resolveTargetProject` fall back to the active project
 *      rather than hard-refusing.
 *   5. BOTH an id and a name were supplied. They must identify the SAME
 *      project, each checked independently:
 *        - the name is ambiguous → `ambiguous`. A name must never be
 *          silently outranked by an id that happens to parse as a UUID.
 *        - the name does not resolve to anything → `name-not-found`. The id
 *          is not allowed to stand in for a name that was ALSO given and
 *          turned out to be wrong — the call is contradictory, not merely
 *          under-specified.
 *        - the name resolves and the id exists and they are the SAME
 *          project → resolved.
 *        - the name resolves and the id exists but they are DIFFERENT
 *          projects → `conflict` (reason: 'mismatch'). Never prefer either
 *          side, and never the active project either.
 *        - the name resolves but the id does NOT exist → `conflict`
 *          (reason: 'invalid-id'). Chosen deliberately over "fall back to
 *          the name": a call that supplies a bogus id alongside a real name
 *          is malformed, and silently repairing it into "just use the name"
 *          is how a hallucinated argument turns into a write anyway.
 *          Refusing forces a clean retry instead.
 *   6. FINAL_READINESS_AUDIT.md F-30: an id only (no name), and it EXISTS —
 *      case 3 above — but the caller also carries a `trusted` project (the
 *      turn's own deterministic resolution of what the user's message
 *      named, from `ExecutionContext.namedProjectId`). If the id disagrees
 *      with it → `conflict` (reason: 'untrusted-id'). This is the second,
 *      INDEPENDENT check the id/name agreement rule above cannot provide:
 *      that rule only ever sees what the SAME call supplied, and the
 *      production model's most damaging failure supplies no name at all —
 *      it borrows a different, real project's id from elsewhere in its own
 *      visible context and pairs it with nothing. `trusted` is never one of
 *      the call's own arguments, so it is not model output to begin with;
 *      it is the one thing in this function that is actually trusted rather
 *      than merely checked for self-consistency.
 *
 *   7. POST_READY_BACKLOG.md R-1: `scope.kind` is `ambiguous` or
 *      `explicit_unresolved` — checked FIRST, before anything below, and
 *      unconditionally on what `rawId`/`nameArg` are. No project-scoped
 *      write may proceed for a turn whose own scope could not be
 *      established, even one whose id/name are internally self-consistent:
 *      the model cannot verify which candidate the user meant any better
 *      than the deterministic preflight already tried to, and a
 *      well-formed-looking call is not evidence that it guessed right.
 */
function matchProjectIdentity(
  projects: Project[],
  rawIdIsUuid: boolean,
  rawId: string,
  nameArg: string,
  scope: ProjectScopeState
): ProjectResolution {
  if (scope.kind === 'ambiguous') {
    return { kind: 'scope-ambiguous', candidates: scope.candidates };
  }
  if (scope.kind === 'explicit_unresolved') {
    return { kind: 'scope-unresolved', reference: scope.reference };
  }
  const trusted = scope.kind === 'trusted' ? { id: scope.projectId, name: scope.projectName } : undefined;

  if (rawIdIsUuid && rawId) {
    const idProject = projects.find((p) => p.id === rawId);

    if (nameArg) {
      const nameMatch = resolveWriteTarget(projects, nameArg, (p: any) => p.name, 'project', 'project');
      if (nameMatch.kind === 'ambiguous') {
        return { kind: 'ambiguous', candidates: nameMatch.candidates as Project[], message: nameMatch.message };
      }
      if (nameMatch.kind !== 'resolved') {
        return { kind: 'name-not-found', name: nameArg };
      }
      if (idProject && idProject.id === nameMatch.entity.id) {
        return { kind: 'resolved', id: idProject.id, source: 'explicit' };
      }
      return {
        kind: 'conflict',
        reason: idProject ? 'mismatch' : 'invalid-id',
        idLabel: idProject ? idProject.name : rawId,
        nameLabel: (nameMatch.entity as Project).name,
      };
    }

    // F-30: no name was given ALONGSIDE the id, but the turn's own trusted
    // scope names a project and this id is a REAL, existing, but DIFFERENT
    // one. A real id is not evidence of the right id — it is only evidence
    // that the model has seen SOME project's id somewhere in its context.
    if (trusted && idProject && idProject.id !== trusted.id) {
      return {
        kind: 'conflict',
        reason: 'untrusted-id',
        idLabel: idProject.name,
        nameLabel: trusted.name,
      };
    }

    if (idProject) return { kind: 'resolved', id: idProject.id, source: 'explicit' };
    return { kind: 'unresolved' };
  }

  if (nameArg) {
    const match = resolveWriteTarget(projects, nameArg, (p: any) => p.name, 'project', 'project');
    if (match.kind === 'resolved') return { kind: 'resolved', id: match.entity.id, source: 'explicit' };
    if (match.kind === 'ambiguous') {
      return { kind: 'ambiguous', candidates: match.candidates as Project[], message: match.message };
    }
    return { kind: 'name-not-found', name: nameArg };
  }

  return { kind: 'unresolved' };
}

/** The refusal message for a project resolution that did not resolve. */
function projectResolutionError(
  res: Extract<
    ProjectResolution,
    { kind: 'ambiguous' | 'name-not-found' | 'unresolved' | 'conflict' | 'scope-ambiguous' | 'scope-unresolved' | 'no-project-authority' | 'unauthorized-project' }
  >
): ToolResult {
  if (res.kind === 'no-project-authority') {
    // v3.79.20 HIGH-1: no project was open and the request named none — a
    // project the MODEL supplied in its own arguments is not user authority.
    return {
      content:
        'Error: no project is open and this request names no project, so I cannot choose one to write ' +
        'to. Name the project (for example "… in Project X") or open it first. Nothing was changed.',
      metadata: { notApplied: true },
    };
  }
  if (res.kind === 'unauthorized-project') {
    return {
      content:
        `Error: "${res.resolvedLabel}" is not the project this request is about ` +
        `(${res.authorityDescription}). A project id cannot redirect a write to a project the request ` +
        `did not name. Nothing was changed.`,
      metadata: { notApplied: true },
    };
  }
  if (res.kind === 'scope-ambiguous') {
    // POST_READY_BACKLOG.md R-1: this fires before the call's own id/name
    // are even considered — the request itself could mean more than one
    // real project, and no id the model supplies can pick among them.
    const names = res.candidates.map((c) => `"${c.name}"`).join(' or ');
    return {
      content:
        `Error: this could refer to more than one project (${names}) and it is not clear which one ` +
        `is meant. Nothing was changed. Name the project explicitly, or open it first.`,
      metadata: { notApplied: true },
    };
  }
  if (res.kind === 'scope-unresolved') {
    return {
      content:
        `Error: this names a project ("${res.reference}") that could not be identified. ` +
        `Nothing was changed. Check the project name, or open it first.`,
      metadata: { notApplied: true },
    };
  }
  if (res.kind === 'ambiguous') {
    // `resolveWriteTarget`'s own message already lists the candidates and
    // ends with "Nothing was changed." — the wasApplied() contract sentence.
    return { content: res.message, metadata: { notApplied: true } };
  }
  if (res.kind === 'name-not-found') {
    return {
      content: `Error: could not find a project matching "${res.name}". Nothing was changed.`,
      metadata: { notApplied: true },
    };
  }
  if (res.kind === 'conflict') {
    if (res.reason === 'untrusted-id') {
      // FINAL_READINESS_AUDIT.md F-30: no name was given in THIS call to
      // disagree with the id — the disagreement is against the turn's own
      // deterministically-resolved target, not against another one of the
      // model's own arguments. The retry advice is therefore different:
      // dropping projectId entirely lets the trusted turn scope apply.
      return {
        content:
          `Error: projectId points to "${res.idLabel}", but this request names "${res.nameLabel}" — ` +
          `a project id cannot redirect which project a write targets. Nothing was changed. ` +
          `Call again naming "${res.nameLabel}" explicitly, or omit projectId so the request's own target applies.`,
        metadata: { notApplied: true },
      };
    }
    const detail =
      res.reason === 'invalid-id'
        ? `projectId "${res.idLabel}" does not match any project here, and the project name given ("${res.nameLabel}") is a different, real project`
        : `projectId points to "${res.idLabel}" but the project name given points to "${res.nameLabel}" — they are different projects`;
    return {
      content:
        `Error: ${detail}. Nothing was changed. A write must not guess between two disagreeing ` +
        `project references — call again with just one: either the correct id, or the project name alone.`,
      metadata: { notApplied: true },
    };
  }
  return {
    content:
      'Error: could not determine which project — name the project, or open it first. Nothing was changed.',
    metadata: { notApplied: true },
  };
}

/**
 * POST_READY_BACKLOG.md R-1 — an unconditional guard for the two handlers
 * (`update_project`, `update_project_profile`) that do NOT always call
 * `matchProjectIdentity`: each only runs it when the call's `id` is
 * UUID-shaped AND there is something to check it against, so a call that
 * targets a project by NAME alone (or supplies nothing at all) would
 * otherwise reach `pickUpdateReference`/`resolveWriteTarget` without ever
 * seeing the turn's scope. Every other write path reaches
 * `matchProjectIdentity` unconditionally already (`resolveTargetProject`,
 * `scopeTasksToNamedProject`, `resolveProjectRef`, `link_notebook_to_project`)
 * and needs no separate call to this — their existing, unconditional call
 * is enough. Call this FIRST, before any of a handler's own id/name
 * branching, and return its result immediately if non-null.
 */
function checkScopeBlocksWrite(context?: ExecutionContext): ToolResult | null {
  const scope = resolveProjectScope(context);
  if (scope.kind === 'ambiguous') {
    return projectResolutionError({ kind: 'scope-ambiguous', candidates: scope.candidates });
  }
  if (scope.kind === 'explicit_unresolved') {
    return projectResolutionError({ kind: 'scope-unresolved', reference: scope.reference });
  }
  return null;
}

/**
 * Turn whatever the model gave us for "which project" into an id — or
 * `undefined` if none was referenced at all.
 *
 * FINAL_READINESS_AUDIT.md F-1c: this used to return ANY UUID-shaped
 * `projectId` unchecked — not even confirming it existed — before ever
 * looking at `projectName`, so `log_email` / `schedule_reminder` /
 * `link_entities` (its only WRITE callers) could silently file a row under a
 * non-existent, or a contradicting, project id. Now shares
 * `matchProjectIdentity` with `resolveTargetProject` so the two can never
 * drift into different answers for the same shape of call again.
 *
 * Unlike `resolveTargetProject`, this function has always DEGRADED rather
 * than refused — its callers (a handful of `list_*` reads, plus the three
 * WRITE tools above) are documented (F-6) as not even consulting the active
 * project, and accept "no project was resolved" as a safe, unscoped outcome
 * rather than a hard error. That degrade-on-uncertainty contract is
 * unchanged and stays load-bearing: a lone id that doesn't exist, a lone
 * name that is ambiguous, or a lone name that matches nothing all still
 * return `{ ok: true, id: undefined }`, exactly as before F-1c — an existing
 * regression test (log_email with an ambiguous _projectName and no id)
 * already pins this and must keep passing.
 *
 * What is NEW, and the only new refusal this function can produce: an id
 * AND a name were BOTH given and they name two DIFFERENT, specific answers
 * (`identity.kind === 'conflict'`) — a real project the id points to that
 * disagrees with a real project the name points to, or an id that plain
 * does not exist sitting next to a name that resolves cleanly. That is a
 * genuine contradiction in the call, not mere uncertainty, and silently
 * degrading it to "unscoped" would still hide the fact that the id was
 * thrown away without saying so. Ambiguous-name and name-not-found, even
 * when a (valid or invalid) id was ALSO given, still degrade — neither one
 * hands this function a second SPECIFIC answer to conflict with the id.
 *
 * FINAL_READINESS_AUDIT.md F-30: `trustedContext` is passed ONLY by this
 * function's three WRITE callers (`log_email`, `schedule_reminder`,
 * `link_entities`) — never by its `list_*` read callers. A lone, existing,
 * but wrong id disagreeing with the turn's own named project is worth
 * refusing before it FILES something; it is not worth refusing before
 * merely READING something, where the existing degrade-on-uncertainty
 * contract stays exactly as it was.
 */
async function resolveProjectRef(
  projectId?: unknown,
  projectName?: unknown,
  trustedContext?: ExecutionContext
): Promise<{ ok: true; id?: string } | { ok: false; message: string }> {
  const rawId = typeof projectId === 'string' ? projectId.trim() : '';
  const rawIdIsUuid = !!rawId && looksLikeUuid(rawId);
  const nameArg =
    (typeof projectName === 'string' && projectName.trim()) ||
    (rawId && !rawIdIsUuid ? rawId : '') ||
    '';

  if (!rawId && !nameArg) return { ok: true, id: undefined };

  const projects = (await tauriAdapter.invoke<Project[]>('project:list', undefined)) || [];
  const identity = matchProjectIdentity(projects, rawIdIsUuid, rawId, nameArg, resolveProjectScope(trustedContext));

  if (identity.kind === 'resolved') {
    // v3.79.20 HIGH-1: the three WRITE callers pass `trustedContext`. A
    // project the model named but the user did not establish is not authority
    // — degrade to unscoped rather than filing to it (the same safe outcome
    // this function already gives every uncertainty).
    if (trustedContext && isUserTurnContext(trustedContext)) {
      const authority = projectAuthorityFor(trustedContext);
      if (verdictForProjectTarget(authority, identity.id) !== 'authorized') {
        return { ok: true, id: undefined };
      }
    }
    return { ok: true, id: identity.id };
  }
  if (identity.kind === 'conflict') {
    return { ok: false, message: projectResolutionError(identity).content };
  }
  // `ambiguous`, `name-not-found`, `unresolved` — none of these hand back a
  // second SPECIFIC project to disagree with an id, so this degrades to "no
  // project was referenced", exactly as it always has.
  return { ok: true, id: undefined };
}

/**
 * Strict project identity for a READ.
 *
 * `resolveProjectRef` deliberately degrades an ambiguous or unknown reference
 * to "no project" — safe for a write that then refuses for lack of scope, but
 * catastrophic for a read: the query runs UNSCOPED (or with the raw name as a
 * project id) and returns an empty set that looks like a fact. That is exactly
 * how Atlas answered "G9 has no open tasks" for a project with 26 of them.
 *
 * A read that NAMES a project must resolve that project exactly, or read
 * nothing and say why. There is no fallback tier here: no "most recently
 * updated", no "first substring", no "all projects". `resolveWriteTarget` is
 * reused with `mode: 'project'`, so project identity has ONE implementation
 * (including dash canonicalisation and the ASCII-spelling fold).
 */
type StrictProjectResolution =
  | { ok: true; id: string; name: string }
  | {
      ok: false;
      content: string;
      code: 'TARGET_NOT_FOUND' | 'AMBIGUOUS_TARGET' | 'TOOL_EXECUTION_FAILED';
      candidates?: Array<{ id: string; name: string }>;
    };

/**
 * The project a NOTE READ is scoped to.
 *
 * `list_notes`/`search_notes` are reads, but a project conversation must not
 * silently widen to every project when the model supplies a project reference
 * that does not resolve. That was a real cross-project disclosure path: the
 * lenient resolver returned "no project id", and `note:list`/`note:search`
 * then ran UNSCOPED. This helper mirrors `list_tasks` exactly:
 *
 *   • an ambiguous or explicitly unresolved project in the USER's message
 *     refuses rather than reading the whole portfolio;
 *   • the turn's own trusted project is the default;
 *   • with no turn scope, the active route is the default;
 *   • a PORTFOLIO conversation (no scope, no route) stays wide, because the
 *     user is asking across projects there.
 */
type NoteReadScope =
  | { ok: true; id: string | null; trusted: boolean }
  | { ok: false; content: string; code: string; candidates?: Array<{ id: string; name: string }> };

function noteReadScope(context?: ExecutionContext): NoteReadScope {
  const scope = resolveProjectScope(context);
  if (scope.kind === 'ambiguous') {
    const list = scope.candidates.map((p) => `- "${p.name}" (id: ${p.id})`).join('\n');
    return {
      ok: false,
      code: 'AMBIGUOUS_TARGET',
      candidates: scope.candidates,
      content:
        'Could not identify which project the question is about, so I did not read any notes. ' +
        `This is NOT a zero result. Which project:\n${list}\nNothing was changed.`,
    };
  }
  if (scope.kind === 'explicit_unresolved') {
    return {
      ok: false,
      code: 'TARGET_NOT_FOUND',
      content:
        `Could not identify the project "${scope.reference}", so I did not read any notes. ` +
        'This is NOT a zero result. Nothing was changed.',
    };
  }
  if (scope.kind === 'trusted') {
    return { ok: true, id: scope.projectId, trusted: true };
  }
  return {
    ok: true,
    id: context?.projectId ? String(context.projectId) : null,
    trusted: false,
  };
}

async function resolveProjectReferenceStrict(
  reference: unknown,
  purpose: string
): Promise<StrictProjectResolution> {
  const ref = typeof reference === 'string' ? reference.trim() : '';
  let projects: Project[];
  try {
    projects = (await tauriAdapter.invoke<Project[]>('project:list', undefined)) || [];
  } catch (error) {
    return {
      ok: false,
      code: 'TOOL_EXECUTION_FAILED',
      content:
        `Could not read the project list (${error instanceof Error ? error.message : String(error)}), ` +
        `so I did not read any ${purpose}. This is NOT an empty result. Nothing was changed.`,
    };
  }

  if (projects.length === 0) {
    return {
      ok: false,
      code: 'TARGET_NOT_FOUND',
      content: `Could not identify the project: no projects exist. I did not read any ${purpose}. Nothing was changed.`,
    };
  }

  const resolution = resolveWriteTarget(projects as any, ref, (p: any) => p.name, 'project', 'project');
  if (resolution.kind === 'resolved') {
    return {
      ok: true,
      id: resolution.entity.id,
      name: String((resolution.entity as any).name ?? ''),
    };
  }

  const candidates =
    resolution.kind === 'ambiguous'
      ? resolution.candidates.map((p) => ({ id: p.id, name: String((p as any).name ?? '') }))
      : projects.map((p) => ({ id: p.id, name: String(p.name ?? '') }));

  // The ids are printed here, not taken from `resolution.message`: that message
  // suppresses a repeated candidate list inside a 30 s burst window (correct
  // for a model guessing six ids in one batch). A READ refusal is the one place
  // the ids must always be visible — the model needs one to continue.
  const list = candidates.map((p) => `- "${p.name}" (id: ${p.id})`).join('\n');

  return {
    ok: false,
    code: resolution.kind === 'ambiguous' ? 'AMBIGUOUS_TARGET' : 'TARGET_NOT_FOUND',
    candidates,
    content:
      (resolution.kind === 'ambiguous'
        ? `Could not identify which project "${ref}" means. `
        : `Could not identify the project "${ref}". `) +
      `I did not read any ${purpose}, so this is NOT a zero result. Which project:\n${list}\nNothing was changed.`,
  };
}

/**
 * B2 — the ONE project binding for `get_project_overview`.
 *
 * A read must never widen. The differences from a plain `resolveProjectRef`
 * are deliberate:
 *
 *   • An AMBIGUOUS or EXPLICITLY UNRESOLVED project in the user's own message
 *     refuses, even when the model also supplied an id. Choosing one of the
 *     candidates would be the same guess the ambiguity exists to prevent.
 *   • A model-supplied reference that disagrees with the project the user just
 *     named refuses instead of reading the other project. This is the one place
 *     the read side is stricter than `list_tasks`: an overview is project-wide,
 *     so reading the wrong project is a cross-project leak, not a narrower list.
 *   • With no reference in the message, the project the user is looking at is
 *     used — and it is read back through the strict resolver, never trusted as
 *     a bare id.
 */
type OverviewProjectBinding =
  | { ok: true; id: string; name: string }
  | {
      ok: false;
      content: string;
      code: string;
      candidates?: Array<{ id: string; name: string }>;
    };

async function resolveOverviewProjectBinding(
  args: Record<string, unknown>,
  context?: ExecutionContext
): Promise<OverviewProjectBinding> {
  const explicit =
    [args?.projectId, args?.projectName, args?._projectName, args?.project]
      .map((v) => (typeof v === 'string' ? v.trim() : ''))
      .find((v) => v.length > 0) ?? '';

  const scope = resolveProjectScope(context);
  if (scope.kind === 'ambiguous') {
    const list = scope.candidates.map((p) => `- "${p.name}" (id: ${p.id})`).join('\n');
    return {
      ok: false,
      code: 'AMBIGUOUS_TARGET',
      candidates: scope.candidates,
      content:
        'Could not identify which project the question is about, so I did not read any overview. ' +
        `This is NOT a zero result. Which project:\n${list}\nNothing was changed.`,
    };
  }
  if (scope.kind === 'explicit_unresolved') {
    return {
      ok: false,
      code: 'TARGET_NOT_FOUND',
      content:
        `Could not identify the project "${scope.reference}", so I did not read any overview. ` +
        'This is NOT a zero result. Nothing was changed.',
    };
  }

  const named =
    scope.kind === 'trusted'
      ? { id: scope.projectId, name: scope.projectName }
      : context?.namedProjectId
        ? {
            id: context.namedProjectId,
            name: context.namedProjectName || context.namedProjectId,
          }
        : null;

  const reference =
    explicit ||
    named?.id ||
    (typeof context?.projectId === 'string' ? context.projectId.trim() : '');

  if (!reference) {
    let listed: Project[] = [];
    try {
      listed = (await tauriAdapter.invoke<Project[]>('project:list', undefined)) || [];
    } catch {
      // The refusal below is still the correct answer; the candidate list is a
      // convenience, not a reason to change the outcome.
    }
    const list = listed
      .slice(0, 20)
      .map((p) => `- "${p.name}" (id: ${p.id})`)
      .join('\n');
    return {
      ok: false,
      code: 'TARGET_NOT_FOUND',
      content:
        'Which project should I summarise? I did not read anything, so this is NOT a zero result.' +
        (list ? `\n${list}` : '') +
        '\nNothing was changed.',
    };
  }

  const resolved = await resolveProjectReferenceStrict(reference, 'project overview');
  if (!resolved.ok) {
    return {
      ok: false,
      content: resolved.content,
      code: resolved.code,
      ...(resolved.candidates ? { candidates: resolved.candidates } : {}),
    };
  }
  if (named && named.id && resolved.id !== named.id) {
    return {
      ok: false,
      code: 'CROSS_PROJECT_REFUSED',
      content:
        `The request names "${named.name}", but the tool asked for a different project ` +
        `("${resolved.name}"). I did not read anything, so this is NOT a zero result and no ` +
        'other project\'s records were exposed. Nothing was changed.',
    };
  }
  return { ok: true, id: resolved.id, name: resolved.name };
}

/**
 * Parse the optional `since` boundary for `get_project_overview`.
 *
 * A boundary that is quietly widened answers a different question, so an
 * unparseable value is REFUSED by the handler rather than dropped. Epoch values
 * are milliseconds (the app's own stored form); a value that looks like seconds
 * is refused instead of being read as 1970. Date-only values go through the ONE
 * strict ISO-day parser, so `2026-02-31` is not silently March.
 */
/**
 * Parse the optional `mode` for `get_project_overview`.
 *
 * Absent/blank is the existing `status` mode, byte-for-byte the old behaviour.
 * An UNRECOGNISED value is REFUSED rather than silently treated as status: a
 * caller asking for a briefing and receiving the compact roll-up would believe
 * the extra sections were empty.
 */
function parseOverviewMode(raw: unknown): ProjectOverviewMode | null {
  if (raw === undefined || raw === null) return 'status';
  const text = String(raw).trim().toLowerCase();
  if (!text) return 'status';
  if (text === 'status' || text === 'briefing' || text === 'review') return text;
  return null;
}

function parseOverviewSince(raw: unknown): number | null {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw >= 100_000_000_000 ? Math.floor(raw) : null;
  }
  const text = String(raw ?? '').trim();
  if (!text) return null;
  if (/^\d+$/.test(text)) {
    const n = Number(text);
    return Number.isFinite(n) && n >= 100_000_000_000 ? Math.floor(n) : null;
  }
  const day = parseIsoDay(text);
  if (day !== null) return day;

  const datetime =
    /^(\d{4}-\d{2}-\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?(Z|[+-]\d{2}:?\d{2})?$/.exec(
      text
    );
  if (!datetime) return null;
  if (parseIsoDay(datetime[1]) === null) return null;
  const ms = Date.parse(text.replace(' ', 'T'));
  return Number.isFinite(ms) ? ms : null;
}

/**
 * A WRONG RECORD TYPE is not "not found" — naming the right type is the fix.
 *
 * The live Notebook failure passed a `meeting_minutes` id to `read_artifact`
 * and got the generic "No artifact matches … Do NOT guess an id", which named
 * no alternative. The model retried it verbatim. When a failed lookup's id
 * resolves as a DIFFERENT record type, this says which type it is and which
 * read tool opens it — deterministic, read-only, and only on the failure path.
 */
async function describeWrongRecordType(
  id: string,
  expected: 'artifact' | 'meeting_minutes' | 'communication',
): Promise<string | null> {
  const clean = String(id ?? '').trim();
  if (!clean) return null;

  const [minutes, communication] = await Promise.all([
    expected !== 'meeting_minutes'
      ? tauriAdapter.invoke<any>('meetingMinutes:get', { id: clean }).catch(() => null)
      : Promise.resolve(null),
    expected !== 'communication'
      ? ipc.communication.get(clean).catch(() => null)
      : Promise.resolve(null),
  ]);

  if (minutes) {
    const day = minutesDay(minutes) || 'date not recorded';
    return (
      `That id is a MEETING-MINUTES record ("${enc(minutes.title || minutes.meetingTitle, 160)}", ${day}) — ` +
      'NOT an artifact. Read its content with `read_meeting_minutes` (id: ' +
      clean +
      '). Nothing was changed.'
    );
  }
  if (communication) {
    return (
      `That id is a COMMUNICATION record ("${enc(communication.subject, 160)}", ${formatDate(Number(communication.timestamp))}) — ` +
      'NOT an artifact. Read its content with `read_communication` (id: ' +
      clean +
      '). Nothing was changed.'
    );
  }
  if (expected !== 'artifact') {
    const artifact = await artifactService.get(clean).catch(() => null);
    if (artifact) {
      return (
        `That id is a WORK-PRODUCT ARTIFACT ("${enc((artifact as any).summary?.title ?? (artifact as any).title, 160)}") — ` +
        'read it with `read_artifact` (id: ' +
        clean +
        '). Nothing was changed.'
      );
    }
  }
  return null;
}


/**
 * Which project does this call target?
 *
 * Every `create_*` register handler used to answer this question a different
 * way — RFI/CO/risk/submittal/transmittal/procurement/coordination hard-failed
 * with "could not find project" the moment `_projectName` didn't resolve;
 * `create_task`/`create_note`/`create_event` instead fell back to "the most
 * recently updated project", silently filing the row somewhere the user never
 * named; `create_finance_row` took `args.projectId` on faith with no
 * validation at all. None of them ever consulted the one thing that actually
 * answers the question when Atlas is running from a project's own page: the
 * execution context's `projectId`.
 *
 * Proven live: two projects, `create_task` with no `projectId` in the args and
 * no context either landed the task in whichever project was touched last —
 * not the one the user had open. Passing `context.projectId` into the call
 * alone does not fix it either, because most handlers never read it.
 *
 * This is `resolveWriteTarget`'s philosophy applied to project selection
 * instead of row selection — resolve exactly, or refuse and say so, never
 * guess. Priority:
 *
 *   1. An explicit id and/or name given IN THE CALL — delegated whole to
 *      `matchProjectIdentity`, which is where FINAL_READINESS_AUDIT.md's
 *      F-1c lives: when both are given they must agree, or the call refuses.
 *      The user/model said which project; that wins over an open project on
 *      screen — but only when it is unambiguous AND self-consistent.
 *   2. A project created earlier in THIS SAME turn — outranks the ambient
 *      open page, since it is the immediate product of this very request.
 *   3. The ACTIVE project — `context.projectId`, the project Atlas is
 *      actually running from.
 *   4. Exactly one project exists in the whole workspace — not a guess, a
 *      certainty; there is nowhere else the row could belong.
 *
 * Tiers 2–4 are reached only when tier 1 is `unresolved` — meaning no id and
 * no name were given at all, or a lone id/name given alone matched nothing.
 * A named-but-unresolved reference (ambiguous, not-found, or a conflicting
 * id+name pair) NEVER falls through here — seeing a real id or name that
 * turned out to be wrong must be reported, never quietly redirected
 * somewhere the caller didn't ask for. Deliberately absent, still: "the most
 * recently updated project" and "the first project whose name happens to
 * contain this substring" — both are a guess dressed as a default, and
 * between them they put every "reported success against the wrong project"
 * bug into this file's history.
 *
 * FINAL_READINESS_AUDIT.md F-30 adds a check INSIDE tier 1 itself: a LONE id
 * (no name) the call supplies is cross-checked against `context.namedProjectId`
 * — deliberately ONLY the message-derived signal, not the wider
 * `trustedProjectScope` fallback used below. An explicit `projectId` in the
 * call has ALWAYS been designed to outrank the merely-ambient tiers 2–3
 * (`projectScoping.test.ts`'s Stage 1A contract, "an explicit projectId in
 * the update args still outranks the active project" — proven live and
 * deliberately unchanged), so letting `context.projectId` itself veto a
 * disagreeing explicit id would silently reverse that, breaking legitimate
 * cross-project calls where the model correctly carries a different
 * project's id forward without the user re-typing its name. `namedProjectId`
 * is categorically different: it is derived from THIS message, just now,
 * before the model ran — not ambient state — so a lone id that disagrees
 * with what the user JUST typed is genuinely suspicious in a way that
 * disagreeing with the open page alone is not.
 */
async function resolveTargetProject(
  args: Record<string, unknown>,
  context?: ExecutionContext
): Promise<ProjectResolution> {
  const rawId = typeof args.projectId === 'string' ? args.projectId.trim() : '';
  const rawIdIsUuid = !!rawId && looksLikeUuid(rawId);

  // A name can arrive as `_projectName`, the legacy `projectName`, or — since
  // models routinely put a human name where an id belongs — a non-UUID value
  // in `projectId` itself.
  const nameArg =
    (typeof args._projectName === 'string' && args._projectName.trim()) ||
    (typeof args.projectName === 'string' && args.projectName.trim()) ||
    (rawId && !rawIdIsUuid ? rawId : '') ||
    '';

  // Fetch once, reuse for id-existence validation AND the only-project tier —
  // this used to be a second, separate IPC round trip in create_task alone.
  const projects = (await tauriAdapter.invoke<Project[]>('project:list', undefined)) || [];

  const identity = matchProjectIdentity(projects, rawIdIsUuid, rawId, nameArg, resolveProjectScope(context));
  if (identity.kind === 'resolved') {
    // v3.79.20 HIGH-1: identity resolution is not write authority. A project
    // the model named — or borrowed from `list_projects`/context — must be
    // covered by the USER's own authority before a write may land there.
    const refused = projectAuthorityRefusal(context, identity.id, projects);
    if (refused) return refused;
    return identity;
  }
  if (identity.kind !== 'unresolved') return identity;

  // The call gave nothing tier 1 could resolve or conflict with. Here, and
  // ONLY here, the wider `trustedProjectScope` applies — the turn's own
  // named project, else a same-turn create, else the active route, in
  // exactly that order tiers 2–4 always used.
  const trusted = trustedProjectScope(context);
  if (trusted) {
    return { kind: 'resolved', id: trusted.id, source: 'context' };
  }

  // P2-3 / C1 — there is deliberately NO "the workspace has exactly one project"
  // tier. A project-less global-chat write must not silently land in the only
  // project that happens to exist: an Active lifecycle is not USER SELECTION.
  // The active project (context.projectId, the page the user is on) is already
  // covered by `trustedProjectScope`, so this removes only the guess.
  return { kind: 'unresolved' };
}

/**
 * Scope a task list to an optional, explicitly-named project — shared by
 * `update_task` and `update_tasks`, which each hand-inlined this before
 * FINAL_READINESS_AUDIT.md's F-1a (bare substring matching with no ambiguity
 * check) and F-1c (an id and a name given together were never checked for
 * agreement — `projectId` silently won and `_projectName` was never even
 * read). Both now share `matchProjectIdentity` with `resolveTargetProject`.
 *
 * Unlike `resolveTargetProject`, a call with NO project reference at all is
 * not an error here — it means "search every task in the workspace", exactly
 * as before. That contract is deliberately UNCHANGED by FINAL_READINESS_AUDIT.md
 * F-30 — narrowing an unscoped batch update to a trusted named project would
 * be a real behaviour change beyond what the incident evidenced, and
 * row-level ambiguity (two projects sharing a task title) already refuses
 * independently, downstream, via `resolveWriteTarget`. A reference that IS
 * given but does not resolve — including one that contradicts itself, or a
 * lone id that disagrees with the turn's trusted named project — refuses the
 * whole update rather than silently widening or narrowing the search.
 */
async function scopeTasksToNamedProject(
  allTasks: Task[],
  args: Record<string, unknown>,
  context?: ExecutionContext
): Promise<{ ok: true; tasks: Task[] } | { ok: false; message: string }> {
  const rawId = typeof args.projectId === 'string' ? args.projectId.trim() : '';
  const rawIdIsUuid = !!rawId && looksLikeUuid(rawId);
  const nameArg =
    (typeof args._projectName === 'string' && args._projectName.trim()) ||
    (typeof args.projectName === 'string' && args.projectName.trim()) ||
    (rawId && !rawIdIsUuid ? rawId : '') ||
    '';

  if (!rawId && !nameArg) return { ok: true, tasks: allTasks };

  const projects = (await tauriAdapter.invoke<Project[]>('project:list', undefined)) || [];
  const identity = matchProjectIdentity(projects, rawIdIsUuid, rawId, nameArg, resolveProjectScope(context));

  if (identity.kind === 'resolved') {
    // v3.79.20 HIGH-1: a project the model named for a row scope must be one
    // the USER's authority covers. When it is not, never scope to it — scope
    // to the user's own project when there is one (the documented active-
    // project tie-break), and refuse outright when there is none.
    const refused = projectAuthorityRefusal(context, identity.id, projects);
    if (!refused) {
      return { ok: true, tasks: allTasks.filter((t: any) => t.projectId === identity.id) };
    }
    const authority = projectAuthorityFor(context);
    if (authority.ids.size === 0) {
      return { ok: false, message: projectResolutionError(refused).content };
    }
    return { ok: true, tasks: allTasks.filter((t: any) => authority.ids.has(t.projectId)) };
  }
  if (identity.kind === 'unresolved') {
    // Only reachable when a UUID-shaped id was given ALONE and does not
    // exist — there is no name to fall back to or check it against. Neither
    // of these two callers has a further fallback tier (unlike
    // `resolveTargetProject`'s active-project/only-project tiers), so this
    // stays a hard refusal, unchanged from before F-1c.
    return { ok: false, message: `No project with id ${rawId} exists here. Nothing was changed.` };
  }
  return { ok: false, message: projectResolutionError(identity).content };
}

/** Compose "REF — Title" for register matching; either half can be searched. */
function registerLabel(ref: unknown, title: unknown): string {
  const r = typeof ref === 'string' ? ref.trim() : '';
  const t = typeof title === 'string' ? title.trim() : '';
  return r && t ? `${r} — ${t}` : r || t || '(untitled)';
}

// Helper to normalize dates for tool execution
// Returns a Unix timestamp in milliseconds (i64) for the Rust backend
function normalizeDate(dateStr: string | number | undefined, endOfDay = true): number | undefined {
  if (dateStr === undefined || dateStr === null || dateStr === '') return undefined;

  // Epoch ms is the app's OWN stored form for a date (the registers, the shared
  // types and `update_task` all use it). This function called `.toLowerCase()` on
  // whatever it was handed, so a number threw a TypeError — which the deliverable
  // handler's catch turned into "Failed to update deliverable: dateStr.toLowerCase
  // is not a function", refusing a date the application itself produced.
  if (typeof dateStr === 'number') {
    return Number.isFinite(dateStr) && dateStr > 0 ? dateStr : undefined;
  }

  const now = new Date();
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);

  let targetDate: Date;

  if (dateStr.toLowerCase() === 'tomorrow') {
    targetDate = tomorrow;
  } else if (dateStr.toLowerCase() === 'today') {
    targetDate = now;
  } else {
    // Try to parse it to see if it's a valid date string
    try {
      const d = new Date(dateStr);
      if (!isNaN(d.getTime())) {
        targetDate = d;
      } else {
        console.warn('Failed to parse date:', dateStr);
        return undefined;
      }
    } catch (e) {
      console.warn('Failed to parse date:', dateStr);
      return undefined;
    }
  }

  // Return Unix timestamp in milliseconds (matches Rust i64)
  // Only set to midnight/end-of-day if the input was just a date, not a full datetime
  // Check if input contains a time component (has 'T' followed by time)
  const hasTimeComponent = dateStr.includes('T') && /\d{2}:\d{2}/.test(dateStr);
  if (hasTimeComponent) {
    // Preserve the time component from the input
    return targetDate.getTime();
  } else if (endOfDay) {
    targetDate.setHours(23, 59, 59, 999);
  } else {
    targetDate.setHours(0, 0, 0, 0);
  }
  return targetDate.getTime();
}

/**
 * Convert a model-supplied date bound into the epoch-ms integer a Rust command
 * expects — deliberately WITHOUT a model call, because this is a read-tool
 * boundary and a date parser round-trip to answer "what is due" would be absurd.
 *
 * `list_events` advertises `startDate`/`endDate` as `YYYY-MM-DD` strings (the
 * form a model reliably emits and the form the user types), while the Rust
 * `event_list` command takes `i64` epoch milliseconds. Forwarding the string
 * unchanged is the live `Failed to list events: invalid args \`startDate\``
 * defect: Tauri's deserializer rejects the entire call, so a natural "review
 * the deadlines" turn ends in a tool error the model then narrates back to the
 * user as if the deadline review had run.
 *
 * Returns `undefined` for "not supplied" (a legitimate unbounded side),
 * a finite epoch-ms number for anything parseable, or the literal `'invalid'`
 * for a value that WAS supplied but is not a date. The caller refuses on
 * `'invalid'` rather than forwarding it or silently dropping the bound — a
 * read that quietly ignores half the range it was given is a wrong answer, and
 * `String(unknown)` is exactly the generic coercion that hides corruption.
 */
function coerceDateBoundToEpoch(
  value: unknown,
  endOfDay: boolean
): number | undefined | 'invalid' {
  if (value === undefined || value === null) return undefined;
  if (typeof value === 'number') return Number.isFinite(value) ? value : 'invalid';
  if (typeof value !== 'string') return 'invalid';
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  const parsed = normalizeDate(trimmed, endOfDay);
  return parsed === undefined ? 'invalid' : parsed;
}

/**
 * AI-powered natural language date parser
 * Handles complex phrases like "next Tuesday", "in 3 weeks", "end of month"
 */
async function parseNaturalLanguageDate(
  dateStr: string | number | undefined | null,
  endOfDay = true
): Promise<number | undefined> {
  // An epoch number IS already a resolved date. The Task and Event columns store
  // epoch milliseconds, so a numeric date is a legitimate representation, not
  // garbage — and this parameter used to be string-only, so a numeric `dueDate`
  // threw `dateStr.includes is not a function` (minified to `t.includes`) and
  // aborted the whole create. That was Delivery 9's native blocker: a Mission
  // proposal freezes its `dueDate` as epoch ms — deterministic, and exactly the
  // shape the database wants.
  if (typeof dateStr === 'number') {
    return Number.isFinite(dateStr) && dateStr > 0 ? dateStr : undefined;
  }
  // Anything that is neither a string nor a number is NOT a date. Returned as
  // "no date" rather than coerced: `String({})` would quietly store
  // `[object Object]` as a due date, which is the class of corruption a blind
  // coercion would hide.
  if (typeof dateStr !== 'string') return undefined;
  if (!dateStr) return undefined;

  // If input is already an ISO 8601 datetime with time component, preserve it
  // This is crucial for events where AI provides full datetime like "2026-03-19T11:00:00"
  const hasTimeComponent = dateStr.includes('T') && /\d{2}:\d{2}/.test(dateStr);
  if (hasTimeComponent) {
    const d = new Date(dateStr);
    if (!isNaN(d.getTime())) {
      return d.getTime();
    }
  }

  // First try the simple normalizer to save AI calls
  const simpleDate = normalizeDate(dateStr, endOfDay);
  if (simpleDate) return simpleDate;

  try {
    const today = new Date().toISOString().split('T')[0];
    const systemPrompt = `You are a date parser. Today is ${today}.
    Convert the user's date expression into a rigid ISO 8601 date string (YYYY-MM-DD).
    Return ONLY the date string. No text. If invalid, return "INVALID".`;

    const result = await ollamaService.executeChatRequest(dateStr, systemPrompt);
    const parsed = result.content.trim();

    if (parsed && parsed !== 'INVALID' && /^\d{4}-\d{2}-\d{2}$/.test(parsed)) {
      const d = new Date(parsed);
      if (endOfDay) {
        d.setHours(23, 59, 59, 999);
      } else {
        d.setHours(0, 0, 0, 0);
      }
      return d.getTime();
    }
  } catch (e) {
    console.warn('AI Date parsing failed:', e);
  }

  return undefined;
}

export interface ToolResult {
  content: string;
  metadata?: Record<string, any>;
  /**
   * Previous entity state captured BEFORE the mutation.
   * Used by the AI operations log for undo support.
   * Set by the toolExecutor for update/delete operations.
   */
  previousState?: Record<string, any>;
}

/**
 * Context for chaining tool executions
 * Tracks created IDs so subsequent tools can reference them
 */
export interface ExecutionContext {
  lastCreatedProjectId?: string;
  /**
   * v3.79.20 (LOW-2) — the canonical id of a project CREATED in this very
   * execution, recorded by the `create_project` handler. Used ONLY to resolve
   * the `USE_CREATED_PROJECT` sentinel: that placeholder is valid only when a
   * project was actually created in this same turn. `lastCreatedProjectId` is
   * deliberately NOT reused for this — the autonomous loop and a playbook set
   * it to the project they MANAGE, which is authority but is not a create.
   */
  createdProjectThisTurnId?: string;
  lastCreatedTaskId?: string;
  lastCreatedEventId?: string;
  lastCreatedNoteId?: string;
  knowledgeBaseId?: string;
  /**
   * Stage B (2026-11-09) — this turn is a project-wide document reconciliation.
   * Used ONLY to make the proposal state the real document scope it worked from
   * (and that it is not a complete project refresh). It grants no authority and
   * changes no write path.
   */
  reconciliation?: boolean;
  rawUserMessage?: string;
  /**
   * The operator's FULL message for this turn, when the surface could supply it
   * separately from the composed model prompt. `start_jarvis_workflow` reads it
   * only as a cross-check against `jarvisTurnAuthority`: a concatenated Notebook
   * prompt (document bodies + instruction) is not user authority, and no
   * delimiter inside it can become authority.
   *
   * v3.79.37 — it must be the WHOLE operator message, never the narrowed
   * instruction. The narrowed text is what the write-authority bug was built on.
   */
  trustedUserMessage?: string;
  /**
   * v3.79.37 — the immutable, app-minted turn-authority decision for
   * `start_jarvis_workflow` (see `jarvis/turnAuthority.ts`). It is computed ONCE
   * from the full operator message, branded in a module-private WeakSet, and can
   * only narrow the decision (its `writesAuthorized` is ANDed with a
   * recomputation from the same full text). Tool arguments can never supply one;
   * its absence fails the workflow start closed.
   */
  jarvisTurnAuthority?: unknown;
  /**
   * B3 P-9 — TRUSTED internal execution context for a meeting proposal apply.
   * None of these is a model argument: the approval surface mints them from the
   * persisted proposal and the app's own claim. `create_task` strips any
   * model-supplied proposal field before reading these.
   *
   * The lifecycle snapshot is the exact lifecycle/status/`lifecycleChangedAt`
   * the app authorised. The Rust transaction compares it to the fresh project
   * row inside `BEGIN IMMEDIATE`; `proposalAuthorityCanApplyMutation` must be
   * true, so an unreadable/frozen/closed/unknown project can never apply.
   */
  proposalApplicationId?: string;
  proposalClaimToken?: string;
  proposalExpectedLifecycle?: string;
  proposalExpectedProjectStatus?: string;
  proposalExpectedLifecycleChangedAt?: number | null;
  proposalAuthorityCanApplyMutation?: boolean;
  /** The live project the review surface is showing; must equal `projectId`. */
  proposalReviewProjectId?: string;
  /**
   * Set only by the JARVIS engine for an action it executes. The human-approval
   * card records `goalId: jarvis:<runId>` so a later execution can refuse a
   * stale card whose run is no longer waiting on that exact approval.
   */
  jarvisRunId?: string;
  sessionId?: string;
  /**
   * STAGE 6 (B2) — the STABLE id of THIS turn's user message, threaded from the
   * conversation where it was created. `promote_memory` defaults a conversation
   * source to it when the model does not name a message id: "remember this" is
   * the turn's own message by identity, never an array position. It is not used
   * by any other tool.
   */
  activeUserMessageId?: string;
  /** Which AI feature triggered this execution — recorded in the AI audit log. */
  aiSource?: string;
  /**
   * v3.79.36 — set ONLY by a Playbook step. The approval request records
   * `goalId: playbook:<executionId>` so a pending card can be identified as
   * belonging to an in-memory run and discarded on restart. A Playbook run does
   * not survive a process restart, so its card must not either.
   */
  playbookExecutionId?: string;
  /**
   * The declared step id. Playbook approval de-duplication is scoped to the
   * step, so two identical tool calls in one run cannot share an approval id
   * (which would let a late callback continue the wrong step).
   */
  playbookStepId?: string;
  /** Current project context — used by folder tools to resolve attachedFolder. */
  projectId?: string;
  /**
   * B2 authorization closure — the project the CURRENT cloud authorization was
   * given for. When set, a tool call that provably targets a different project
   * is refused BEFORE it runs, so its rows can never reach the follow-up cloud
   * request. Reads with no explicit scope are bound to this project; tools that
   * inherently span the portfolio are refused. `undefined` means "not a
   * project-scoped cloud turn" (local turns, portfolio grants) and changes
   * nothing.
   */
  cloudEgressProjectId?: string;
  /** The authorized project's validated name, for refusal messages. */
  cloudEgressProjectName?: string;
  /**
   * Every OTHER project's identity markers (id, name, project number), from the
   * same validated project read that produced `cloudEgressProjectId`. A tool
   * result that mentions one of these is refused before it can enter cloud
   * context. This is the result-level backstop for a handler whose scope drifts
   * from its declared classification.
   */
  cloudEgressForeignProjects?: Array<{
    id: string;
    name?: string;
    projectNr?: string;
  }>;
  /**
   * P1-02: the live authorization for the cloud turn that is executing this
   * tool. A feature-level sub-dispatch that is a step of that turn (artifact
   * structure repair, a Skill's bounded inference) reuses it rather than
   * sending with no authorization or asking the user twice. It is never a
   * background grant and it is re-checked at dispatch time.
   */
  cloudAuthorization?: TurnCloudAuthorization | null;
  /** The user-visible conversation a consent prompt belongs to. */
  conversationId?: string;
  /** `interactive` only on the two real chat surfaces; every other caller is headless. */
  cloudConsentSurface?: 'interactive' | 'headless';
  /** Cancellation for a consent prompt opened by a tool (communications review). */
  signal?: AbortSignal;
  /**
   * Stage 6 Phase 2 (B2) — the project this execution is AUTHORITATIVELY
   * operating for, supplied by a non-chat executor so the working-set stamp
   * comes from the execution itself rather than a stale ambient chat project.
   * Read ONLY by `executionProjectFor` (the working-set boundary); it is never
   * used for target resolution, so it cannot change what any tool does.
   */
  executionProjectId?: string;
  /**
   * Stage 6 Phase 2 (B2) — force the working-set boundary to run this execution
   * in an ISOLATED set, even when the execution's project happens to equal the
   * ambient chat project. A non-chat executor (the autonomous loop, the
   * Telegram/renderer bridge) sets this so its temporary ids can never enter,
   * evict or leak into the chat's own set — read only by the executor boundary.
   */
  isolateWorkingSet?: boolean;
  /**
   * Stage 2G — a per-CHAT-TURN correlation id (not per-conversation:
   * `sessionId`/`conversationId` is a constant for the whole main chat
   * panel, so it cannot tell two different turns apart). Generated once in
   * `agentController.processMessageStream()` and threaded into every tool
   * call that turn makes, so every `[ToolExecutor]`/`[Atlas]` log line for
   * one logical turn shares one id — the thing "which tool execution
   * belonged to this chat message?" needs, without a tracing framework.
   */
  turnId?: string;
  /**
   * FINAL_READINESS_AUDIT.md F-30 — the project THIS TURN'S OWN MESSAGE
   * named, resolved deterministically by `preflightProject()` in
   * `agentController.ts` before the model ever ran, and threaded into every
   * tool call the turn makes. Trusted the same way `projectId` (the active
   * route) already is: this is never model output, and the model cannot
   * see or influence it.
   *
   * The production model's most damaging failure supplies a LONE, real,
   * but WRONG project id with no name of its own — a real id is only
   * evidence that the model has seen SOME project's id somewhere in its
   * context, never evidence that it is the RIGHT one. `matchProjectIdentity`
   * (`toolExecutor.ts`) cross-checks a lone id against this field and
   * refuses on disagreement, and `resolveTargetProject` uses it as a
   * fallback — ranked above the ambient open page — when the call gives
   * nothing to resolve at all.
   *
   * Deliberately set from the SAME message on every turn regardless of how
   * `classifyTurn` labelled it — project-scope safety must not depend on
   * intent classification, which is what let "Endurskipuleggðu…" (labelled
   * `read`) reach a `reschedule_project` write with no scope check at all.
   */
  namedProjectId?: string;
  /** The name behind `namedProjectId`, used only to compose a refusal message. */
  namedProjectName?: string;
  /**
   * POST_READY_BACKLOG.md R-1 — the full answer `preflightProject()` gave
   * this turn, never collapsed to a single id. `namedProjectId`/
   * `namedProjectName` above are kept, unchanged, for every existing caller
   * (tests included) that constructs a context by hand and only ever knew
   * about the TRUSTED case — `resolveProjectScope()` below still honours
   * them exactly as before when this field is absent. When BOTH are
   * present, this field is authoritative: it is the only place an
   * `ambiguous`/`explicit_unresolved` turn can be told apart from a turn
   * that named no project at all, which is the distinction R-1 exists to
   * preserve all the way to the write boundary.
   */
  projectScope?: ProjectScopeState;
  /**
   * Stage 2 — the objects the app deterministically grounded for "this" /
   * "þetta", at most one per kind, assembled by `atlasRuntime/turnContext.ts`
   * from application state (an open row, a single selected row, the open Work
   * Product) and already filtered to the active project. CONTEXT, never
   * authority: a register update uses it ONLY as a fallback reference when the
   * call names NO target at all, and the row is still re-resolved against live
   * data, lifecycle-gated and envelope-gated as always. A model-supplied id or
   * name always wins over this, so it can never substitute a different row for
   * the one the model named.
   */
  groundedObjects?: TurnObject[];
  /**
   * Stage 2 — the rows the USER named this turn for a groundable kind, resolved
   * deterministically BEFORE inference (a reference number or the row's full
   * title, via `entityPreflight`). This is the "a user-named row is never
   * silently replaced" guard:
   *
   *   • when this holds a target of a kind, the grounded fallback does NOT fire
   *     for that kind — the model must name the row (it was given the id), so a
   *     turn that named a row can never be redirected to the open/selected row;
   *   • after resolution, a write of that kind must land on one of these ids, or
   *     it is refused — so a model that supplies a DIFFERENT (or the grounded)
   *     row for a named request is refused rather than silently substituted.
   *
   * App-supplied, never model-supplied. A title is as binding as a reference.
   */
  namedTargets?: Array<{ kind: TurnEntityKind; id: string; label?: string }>;
  /**
   * What this turn is allowed to change, derived by the interactive chat turn
   * from the user's own message (`deriveTurnMutationPolicy`). Absent everywhere
   * else — see the veto in `execute()` for why that must stay true.
   */
  mutationPolicy?: TurnMutationPolicy;
  /**
   * The SET of operations this turn authorises, derived from the user's own
   * message (`deriveWriteEnvelope`). A write outside it is refused by the
   * executor — one named target may not fan out into extra row writes.
   * Absent everywhere except the interactive chat turn, exactly like
   * `mutationPolicy` above.
   */
  writeEnvelope?: WriteAuthorityEnvelope;
  /**
   * v3.79.23 checkpoint 2b-1 — the trusted execution authority for THIS
   * execution. Every write passes the `authorizeMutation` gate, which reads
   * ONLY this field (never `toolCall.args`). A chat turn declares an authority
   * with EMPTY grants (so every chat write refuses at 2b-1); each trusted
   * non-chat subsystem declares its own bounded authority. ABSENT means an
   * unauthorised mutation and is REFUSED — there is no permissive default.
   */
  mutationAuthority?: TurnMutationAuthority;
  /**
   * 3.79.30 (Phase 0) — the ONE-SHOT grant that a human approved this exact
   * gated call. Supplied ONLY by `executeApprovedAction` from an approval the
   * user clicked. It is a private-WeakSet branded object, is bound to the tool
   * and the canonical arguments, and is consumed atomically by the gate in
   * `_execute`. A gated call WITHOUT it is never executed: the executor returns
   * `requiresApproval` and changes nothing. Like the mutation authority, it is
   * read from this field only — a `humanApproval`/`approvalId` key inside
   * `toolCall.args` is inert.
   */
  humanApproval?: unknown;
  /**
   * Cooperative cancellation from a background run generation. When present,
   * cancellation is rechecked at the tool boundary and again immediately before
   * any handler runs, so stop/pause/disable cannot start one more model or tool
   * operation. ABSENT means no cancellation contract (interactive chat), which
   * keeps the bounded chat behaviour unchanged.
   */
  cancellation?: CancellationToken;
  /**
   * The artifact workspace the user is standing in, when there is one
   * (3.69.0). CONTEXT, never authority: it resolves "edit this" when the call
   * names nothing, and it is ignored when the call names something else or
   * belongs to another project. Writes still resolve through
   * `resolveArtifactForTool` and are still gated by lifecycle + envelope.
   */
  surfaceArtifactId?: string;
  /**
   * 3.79.6 — the canonical document the app deterministically resolved for THIS
   * turn: the document open on screen, or the one the user's own words named
   * (`artifactsNamedInMessage`, run before inference). Distinct from
   * `surfaceArtifactId` because it also covers the global-chat edit whose only
   * identifier is a title the user typed out. It is the fallback an artifact
   * call uses when it names nothing, and — crucially — when it carries a
   * fabricated well-formed id that resolves to no document, so a hallucinated
   * id cannot redirect (or silently abandon) the edit the user asked for.
   * Still context, never authority: the write resolves and gates as always.
   */
  turnArtifactId?: string;
  /**
   * 3.79.6 — the artifact TYPE the router decided for THIS turn, from the
   * create clause of the user's own message. The application owns the type
   * (3.79.2): the capability line already tells the model to use it "exactly",
   * but a model that wrote another valid type was silently honoured — the live
   * V01 survey, told `freeform_professional`, was stored as `checklist` because
   * the model wrote `"artifactType":"checklist"` (byte-exact provider capture
   * in `realSurvey3794.ts`). When present it is authoritative: a create cannot
   * change the type the app decided from the request.
   */
  turnArtifactType?: string;
  /**
   * The project knowledge this turn put in front of the model BEFORE it wrote
   * (3.69.1 — `artifacts/contextBuilder.ts`, injected by `agentController` for
   * a create/edit capability). The only rows an artifact revision may claim as
   * its sources besides the ones it links itself.
   */
  artifactContext?: { projectId: string; manifest: SourceManifestEntry[] };
  /**
   * Stage 3 — the proposal set and subset the APPLICATION resolved from the
   * user's own message this turn ("create the first two"). When present it is
   * authoritative over whatever subset the model put in `apply_workflow_proposals`
   * args: the model may not widen or re-aim a selection the app made from the
   * user's words. Every item is still applied through the normal create path
   * (envelope, scope, lifecycle, read-back).
   */
  workflowSelection?: { setId: string; itemIds: string[] };
  /**
   * 3.79.46 — the professional file tools the OPERATOR's own request asked for
   * this turn (derived by `atlasRuntime/fileRequest.ts`). When absent the
   * executor derives it from `trustedUserMessage`; it is used ONLY to bind a
   * dependent PDF export to the Word document the same request produced.
   */
  requestedFileTools?: string[];
  /**
   * 3.79.46 — files produced EARLIER in this same turn, recorded by the
   * controller from applied tool results. App state, never model prose. It lets
   * `export_docx_pdf` prove the PDF is a copy of the Word document this turn
   * just created, instead of an unrelated older document with a similar name.
   */
  turnFileOutputs?: Array<{ tool: string; documentId: string; sha256?: string; name?: string }>;
}

/**
 * If the model concatenated words (e.g. "Testingtheapp" instead of "Testing the app"),
 * recover the correctly-spaced title from the user's raw message.
 * Compares ignoring spaces/case — if they match, the user's version wins.
 */
function recoverTitle(modelTitle: string, rawMessage?: string): string {
  if (!rawMessage || !modelTitle) return modelTitle;
  const m = rawMessage.match(
    /(?:called|named|titled)\s+["']?(.{1,150}?)["']?(?:[.,]\s|\s+(?:set|for|with|at|to|and|from|due|deadline|starting|ending)|$)/i
  );
  if (!m) return modelTitle;
  const userTitle = m[1].trim();
  if (
    modelTitle.replace(/\s+/g, '').toLowerCase() === userTitle.replace(/\s+/g, '').toLowerCase()
  ) {
    return userTitle;
  }
  return modelTitle;
}

/**
 * Refuse an update whose status is not in the register's vocabulary.
 *
 * Never coerce. Mapping an unrecognised word onto a default would rewrite a live
 * row — a `sent` transmittal quietly back to `draft` — which is worse than the
 * schema drift this guards. Same contract as `targetResolution.ts`: resolve it
 * exactly, or change nothing and say so, ending with the sentence
 * `wasApplied()` reads.
 */
function statusRefusal(raw: string, vocabulary: readonly string[], entity: string): ToolResult {
  return {
    content:
      `"${raw}" is not a ${entity} status. Valid values: ${vocabulary.join(', ')}. ` +
      'Nothing was changed.',
    metadata: { notApplied: true },
  };
}

// ── Stage 3 — structured working continuity ──────────────────────────────────
//
// The registers `propose_canonical_records` may propose and the canonical create
// tool each proposal item applies through. A proposal NEVER owns a canonical row:
// the item is only a bounded `payload` that `apply_workflow_proposals` later runs
// through the ONE executor, after fresh revalidation.
const PROPOSAL_REGISTERS: Record<
  string,
  { tool: string; labelKey: string; workingSetKind: import('./workingSet').WorkingSetKind }
> = {
  rfi: { tool: 'create_rfi', labelKey: 'subject', workingSetKind: 'rfi' },
  risk: { tool: 'create_risk', labelKey: 'title', workingSetKind: 'risk' },
  task: { tool: 'create_task', labelKey: 'title', workingSetKind: 'task' },
  deliverable: { tool: 'create_deliverable', labelKey: 'title', workingSetKind: 'deliverable' },
  submittal: { tool: 'create_submittal', labelKey: 'title', workingSetKind: 'submittal' },
  transmittal: { tool: 'create_transmittal', labelKey: 'title', workingSetKind: 'transmittal' },
  changeorder: { tool: 'create_change_order', labelKey: 'title', workingSetKind: 'change order' },
};

function proposalRegisterKey(raw: unknown): string {
  return String(raw ?? '').toLowerCase().replace(/[\s_-]+/g, '');
}

function normaliseForRef(text: unknown): string {
  return String(text ?? '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * How a proposed update's original/proposed value is shown in the review.
 * Dates are rendered as DATES (the repo's date rule), never as raw epoch
 * milliseconds, and strings are quoted so an empty value is visible.
 */
function formatProposalFieldValue(field: string, value: unknown): string {
  if (value === undefined || value === null || value === '') return 'nothing';
  if (field === 'dueDate' || field === 'startDate') {
    const ms =
      typeof value === 'number'
        ? value
        : (parseIsoDay(String(value)) ?? Date.parse(String(value)));
    if (Number.isFinite(ms)) return formatDate(ms as number);
  }
  if (typeof value === 'string') return `"${value}"`;
  return JSON.stringify(value);
}

/** A trimmed non-empty project id, or `undefined`. */
function projectIdArg(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

/**
 * Stage 6 Phase 2 (B2 / D2) — the project a tool execution is operating for,
 * read from the EXECUTION's own context, never from record-time ambient state.
 *
 * Precedence is by SPECIFICITY, so a tool that explicitly targets Project B can
 * never be stamped with the ambient chat Project A:
 *   1. `executionProjectId` — declared by a trusted non-chat executor;
 *   2. `namedProjectId` — the project THIS message named, resolved before
 *      inference (the user's own words, never model output);
 *   3. the call's own `projectId` argument — the tool's explicit target;
 *   4. `lastCreatedProjectId` — the row created earlier this turn;
 *   5. `projectId` — the ambient chat route project, as a FALLBACK only.
 *
 * This is a working-set stamping decision, never target resolution: it cannot
 * change what any tool does. A non-chat executor that supplies nothing yields
 * the call's own argument (or `undefined`), which can only ISOLATE it — it can
 * never inherit the chat's stale project.
 */
function executionProjectFor(toolCall: ToolCall, context?: ExecutionContext): string | undefined {
  return (
    projectIdArg(context?.executionProjectId) ??
    projectIdArg(context?.namedProjectId) ??
    projectIdArg((toolCall?.args as any)?.projectId) ??
    projectIdArg(context?.lastCreatedProjectId) ??
    projectIdArg(context?.projectId)
  );
}

/**
 * B2 authorization closure — project binding BEFORE a tool executes.
 *
 * A cloud grant was given for ONE project. The follow-up provider request
 * carries whatever the tools read, so letting a read touch another project
 * would launder Project B's rows into a Project A authorization. The rule is
 * enforced here, at the execution boundary, not only when the result is about
 * to be sent:
 *
 *  - an explicit project reference must resolve to the authorized project;
 *  - a project-scoped read with no explicit reference is BOUND to it;
 *  - a tool that inherently spans the portfolio is refused (its result cannot
 *    be proven to be in scope), except a tool with its own consent gate
 *    (`review_communications`) — that gate authorizes its own batch.
 *
 * `undefined` means the turn is not a project-scoped cloud turn: local turns,
 * portfolio grants and every non-chat executor are unchanged.
 */
let projectIdToolCache: Map<string, boolean> | null = null;
function toolAcceptsProjectId(name: string): boolean {
  if (!projectIdToolCache) {
    projectIdToolCache = new Map();
    try {
      for (const tool of getChatTools()) {
        const properties = tool.function.parameters.properties;
        projectIdToolCache.set(String(tool.function.name), !!properties?.projectId);
      }
    } catch {
      /* an unreadable schema is treated as "no declared project arg" */
    }
  }
  return projectIdToolCache.get(name) === true;
}

function egressRefusal(detail: string): ToolResult {
  return {
    content:
      `This cloud request was authorized for one project only, and ${detail}. ` +
      `Nothing from another project was sent to the cloud and nothing was changed.`,
    metadata: { notApplied: true, outcomeCode: 'PROJECT_NOT_AUTHORIZED' },
  };
}

/** A marker is only evidence when it is long enough to be distinctive. */
function isDistinctiveMarker(value: string, minLength: number): boolean {
  const v = String(value ?? '').trim();
  return v.length >= minLength;
}

/**
 * Does `text` contain `marker` as a whole token? Unicode-aware, because every
 * Icelandic project name and title contains letters `\b` does not treat as
 * word characters. A marker inside a longer word is not evidence of a leak.
 */
function containsIdentityMarker(text: string, marker: string): boolean {
  if (!text || !marker) return false;
  const haystack = text.toLowerCase();
  const needle = marker.toLowerCase();
  let from = 0;
  while (from <= haystack.length - needle.length) {
    const at = haystack.indexOf(needle, from);
    if (at < 0) return false;
    const before = at === 0 ? '' : haystack[at - 1];
    const after = at + needle.length >= haystack.length ? '' : haystack[at + needle.length];
    const wordChar = (c: string): boolean => !!c && /[\p{L}\p{N}_]/u.test(c);
    if (!wordChar(before) && !wordChar(after)) return true;
    from = at + 1;
  }
  return false;
}

/**
 * B2 project boundary — checked BEFORE a handler runs.
 *
 * `toolScopeFor` is the audited classification (see `atlasRuntime/toolScope.ts`).
 * A project-scoped cloud grant may run:
 *   • a PROJECT tool, bound to the authorized project;
 *   • a TARGET tool addressing one row by id, whose result is then verified;
 *   • a GLOBAL tool that carries no project record.
 * It may NOT run a PORTFOLIO tool or an UNCLASSIFIED tool. `undefined`
 * `cloudEgressProjectId` means the turn is not project-scoped (local or an
 * explicitly authorized portfolio grant) and changes nothing.
 */
export async function enforceCloudEgressScope(
  toolCall: ToolCall,
  context?: ExecutionContext
): Promise<ToolResult | null> {
  const egressProjectId = context?.cloudEgressProjectId;
  if (!egressProjectId) return null;

  const scope = toolScopeFor(toolCall.name);
  if (scope.kind === 'portfolio') {
    return egressRefusal(
      'this tool reads or changes records across every project, so its result cannot be shown to belong to the authorized project'
    );
  }
  if (scope.kind === 'unknown') {
    return egressRefusal(
      'this tool has no audited project scope, so it cannot be run under a project-scoped cloud authorization'
    );
  }

  const args = (toolCall.args ?? {}) as Record<string, unknown>;
  const rawId = typeof args.projectId === 'string' ? args.projectId.trim() : '';
  const rawIdIsUuid = !!rawId && looksLikeUuid(rawId);

  // The project CONTAINER writes address the project by `id`/`name`, not by a
  // `projectId` argument. Resolve that reference here too: a Project A grant
  // must not rename, re-profile or delete Project B.
  const PROJECT_CONTAINER_WRITES = new Set([
    'update_project',
    'update_project_profile',
    'delete_project',
  ]);
  if (PROJECT_CONTAINER_WRITES.has(String(toolCall.name))) {
    const ref = [args.id, args.targetName, args._projectName].find(
      (v) => typeof v === 'string' && v.trim()
    ) as string | undefined;
    if (ref) {
      let rows: Project[] = [];
      try {
        rows = (await tauriAdapter.invoke<Project[]>('project:list', undefined)) || [];
      } catch {
        return egressRefusal('the project it names could not be read');
      }
      const identity = matchProjectIdentity(
        rows,
        looksLikeUuid(ref),
        ref,
        looksLikeUuid(ref) ? '' : ref,
        { kind: 'none' }
      );
      if (identity.kind !== 'resolved' || identity.id !== egressProjectId) {
        return egressRefusal('it targets a different project');
      }
      return null;
    }
  }

  const nameArg =
    (typeof args._projectName === 'string' && args._projectName.trim()) ||
    (typeof args.projectName === 'string' && args.projectName.trim()) ||
    (typeof args.project === 'string' && args.project.trim()) ||
    (typeof args.project_name === 'string' && args.project_name.trim()) ||
    (rawId && !rawIdIsUuid ? rawId : '') ||
    '';

  if (rawId || nameArg) {
    let projects: Project[] = [];
    try {
      projects = (await tauriAdapter.invoke<Project[]>('project:list', undefined)) || [];
    } catch {
      return egressRefusal('the call names a project that could not be read');
    }
    const identity = matchProjectIdentity(
      projects,
      rawIdIsUuid,
      rawId,
      nameArg,
      { kind: 'none' }
    );
    if (identity.kind !== 'resolved') {
      return egressRefusal(
        'the project it names could not be resolved to the authorized project'
      );
    }
    if (identity.id !== egressProjectId) {
      return egressRefusal(`it targets a different project (${identity.id})`);
    }
    // Normalise a name supplied where the handler expects an id.
    if (!rawIdIsUuid) args.projectId = identity.id;
    return null;
  }

  if (scope.kind === 'global' || scope.kind === 'target') return null;

  // PROJECT scope, no explicit project argument. A trusted project context that
  // proves a DIFFERENT project is a scope escape; refusing is the only safe
  // answer, because binding would silently change what the call addresses.
  const trustedProject = context?.namedProjectId || context?.projectId;
  if (trustedProject && trustedProject !== egressProjectId) {
    return egressRefusal('the turn is bound to a different project');
  }

  if (toolAcceptsProjectId(toolCall.name)) {
    // A project-scoped read with no project argument would list the WHOLE
    // portfolio. Bind it to the authorized project instead. Only a canonical
    // (UUID) id may be injected: a handler treats a non-UUID `projectId` as a
    // NAME, so injecting a legacy/test id would be misread as a project name.
    if (looksLikeUuid(egressProjectId)) args.projectId = egressProjectId;
    return null;
  }

  // No schema `projectId` and no trusted context: the handler resolves the
  // project itself and the scope cannot be proved before it runs. Fail closed
  // rather than let a project tool default to the whole portfolio.
  if (!trustedProject) {
    return egressRefusal(
      'it addresses a project that could not be identified from this turn'
    );
  }
  return null;
}

/**
 * B2 project boundary — checked AFTER a handler runs.
 *
 * Two independent checks:
 *  1. structured metadata (`projectId` / `projectIds`) must agree with the
 *     authorized project — this is how a TARGET read proves which row it read;
 *  2. the RESULT TEXT must not name another known project (id, name or project
 *     number). Handler classification is audited, but a result is the last
 *     thing before cloud context, so it carries its own backstop.
 *
 * An unsuccessful result (`notApplied` / `isError`) is not egress: it carries a
 * refusal, not rows. A TARGET read that returns neither rows nor a project id
 * is refused, because "I cannot tell whose row this is" must not become "send
 * it anyway".
 */
export function cloudEgressResultMismatch(
  result: ToolResult,
  context?: ExecutionContext,
  toolName?: string
): ToolResult | null {
  const egressProjectId = context?.cloudEgressProjectId;
  if (!egressProjectId) return null;

  const meta = result.metadata as Record<string, unknown> | undefined;
  if (meta?.notApplied === true || meta?.isError === true) return null;

  const rowProject = typeof meta?.projectId === 'string' ? meta.projectId : '';
  if (rowProject && rowProject !== egressProjectId) {
    return egressRefusal('the row it read belongs to a different project');
  }
  if (Array.isArray(meta?.projectIds)) {
    const foreign = meta.projectIds.some(
      (id) => typeof id === 'string' && id && id !== egressProjectId
    );
    if (foreign) {
      return egressRefusal('the rows it read include another project');
    }
  }

  const scope = toolName ? toolScopeFor(toolName) : null;
  if (scope?.kind === 'target' && scope.effect === 'read' && !rowProject) {
    return egressRefusal(
      'the row it read did not state which project it belongs to'
    );
  }

  // Result-level backstop. Every OTHER project's distinctive markers are known
  // from the same validated project read that authorised this turn. A project
  // whose name is too short to be distinctive contributes only its id/number.
  const content = String(result.content ?? '');
  if (content && content.length <= 200_000) {
    for (const foreign of context?.cloudEgressForeignProjects ?? []) {
      if (!foreign || foreign.id === egressProjectId) continue;
      const markers: Array<{ value: string; min: number }> = [
        { value: foreign.id, min: 36 },
        { value: String(foreign.name ?? ''), min: 4 },
        { value: String(foreign.projectNr ?? ''), min: 3 },
      ];
      for (const marker of markers) {
        if (!isDistinctiveMarker(marker.value, marker.min)) continue;
        if (containsIdentityMarker(content, marker.value)) {
          return egressRefusal(
            `its result names another project (${marker.value})`
          );
        }
      }
    }
  }

  return null;
}

/**
 * 3.79.30 — recently raised human-approval requests, keyed by the canonical
 * tool+args binding. Purely a de-duplication window: a repeated identical call
 * within `HUMAN_APPROVAL_REUSE_MS` reuses the card that is already on screen
 * instead of stacking a second copy of the same decision. After the window a
 * fresh card is raised, so a deliberate second attempt is never swallowed.
 */
const HUMAN_APPROVAL_REUSE_MS = 60_000;
const recentHumanApprovals = new Map<string, { id: string; at: number }>();

export class ToolExecutor {
  /**
   * Helper: Resolve project name to project ID.
   *
   * FINAL_READINESS_AUDIT.md P1: this is called unconditionally near the top
   * of `execute()` (below) for EVERY tool call whose `projectId` arg isn't
   * UUID-shaped — which is exactly what happens when a model puts a human
   * name directly into `projectId` instead of `_projectName`, something this
   * codebase's own resolvers have always had to plan for ("models routinely
   * put a human name where an id belongs"). Its own substring tier used to be
   * `.find()` with no ambiguity check — the SAME bug shape as
   * `resolveProjectRef`, but reached EARLIER: it silently rewrote
   * `toolCall.args.projectId` to a VALID-but-WRONG project id before the
   * switch statement, let alone `resolveTargetProject`'s fixed tiers, ever
   * saw the original name — a complete, silent bypass of every fix below it.
   * Shares `resolveWriteTarget` with the rest of the file, so it can no
   * longer drift back into this shape.
   */
  private async resolveProjectId(projectIdOrName: string | undefined): Promise<string | undefined> {
    if (!projectIdOrName) return undefined;

    // If it looks like a UUID/project ID, return as-is
    if (/^[a-f0-9-]{36}$/i.test(projectIdOrName)) {
      return projectIdOrName;
    }

    // Treat as project name and look it up — exact match wins outright, a
    // UNIQUE substring match is accepted, and anything else (including two
    // or more candidates) returns undefined rather than guessing, exactly
    // as this function's own comment always claimed for the "no match" case.
    const projects = await tauriAdapter.invoke<Project[]>('project:list', undefined);
    if (!projects || projects.length === 0) return undefined;

    const match = resolveWriteTarget(projects, projectIdOrName, (p: any) => p.name, 'project', 'project');
    if (match.kind === 'resolved') {
      console.log(`[ToolExecutor] Project match "${projectIdOrName}" → ${match.entity.id}`);
      return match.entity.id;
    }

    console.warn(`[ToolExecutor] Project "${projectIdOrName}" not found or ambiguous. No fallback.`);
    return undefined;
  }

  /**
   * Fetch the current state of an entity BEFORE a mutation.
   * Used to capture previousState for undo support.
   * Returns a plain object of key fields, or undefined if not found.
   */
  private async fetchPreviousState(
    entityType: string,
    entityId: string
  ): Promise<Record<string, any> | undefined> {
    try {
      const commandMap: Record<string, { cmd: string; idParam?: string }> = {
        project: { cmd: 'project:get' },
        task: { cmd: 'task:get' },
        note: { cmd: 'note:get' },
        event: { cmd: 'event:get' },
        rfi: { cmd: 'note:get' }, // RFI is stored as a note with metadata
        time_entry: { cmd: 'time_entry:list' }, // No single get
        notebook: { cmd: 'knowledgebase:list' }, // No single get
      };

      const mapping = commandMap[entityType];
      if (!mapping) return undefined;

      if (entityType === 'time_entry' || entityType === 'notebook') {
        // These don't have a single-get endpoint — fetch all and filter
        const all = await tauriAdapter.invoke<any[]>(mapping.cmd, {});
        const entity = all?.find((e: any) => e.id === entityId);
        return entity || undefined;
      }

      const entity = await tauriAdapter.invoke<any>(mapping.cmd, entityId);
      return entity || undefined;
    } catch (e) {
      console.warn(
        `[ToolExecutor] Failed to fetch previous state for ${entityType} ${entityId}:`,
        e
      );
      return undefined;
    }
  }

  /**
   * Run ONE destructive tool through the shared registry + delete contract.
   * Every `delete_*` case delegates here, so no case can drift from the
   * resolution / rows-affected / read-back verification the contract requires.
   */
  private runDelete(
    toolName: string,
    args: Record<string, any>,
    context?: ExecutionContext
  ): Promise<ToolResult> {
    const spec = buildDeleteSpec(toolName, args, context, (kind, id) =>
      this.fetchPreviousState(kind, id)
    );
    if (!spec) {
      return Promise.resolve({
        content: `Unknown destructive tool "${toolName}". Nothing was changed.`,
        metadata: { notApplied: true },
      });
    }
    return deleteRegisterTarget(spec);
  }

  /**
   * Stage 6 Phase 2 (B2 / D1) — ONE boundary around every tool execution.
   *
   * Ids a tool records (`recordListing` / `recordCreated`) are stamped with the
   * project the execution is actually for. When that differs from the project
   * the chat's working set currently declares — the autonomous loop running for
   * another project, or a Telegram/bridge call — the execution runs against a
   * PRIVATE working-set state that is discarded on return, so its ids can never
   * be misattributed to the chat's project and the chat's own ids are never
   * evicted by it. A same-project chat turn is unchanged: the stamp matches, so
   * recording continues in the chat's live set.
   *
   * The private state is an explicit object, never a module-global swap held
   * open across an `await`: two overlapping isolated executions (and the chat
   * itself) therefore cannot corrupt each other, in any release order.
   *
   * `enclosingState` is supplied ONLY by a tool whose handler fans out into
   * further `this.execute` calls (create_artifact_tasks, apply_workflow_proposals)
   * so those nested calls record into the SAME execution-local set and can read
   * back what they just created. A top-level caller never passes it.
   */
  async execute(
    toolCall: ToolCall,
    context?: ExecutionContext,
    enclosingState?: WorkingSetState
  ): Promise<ToolResult> {
    const executionProject = executionProjectFor(toolCall, context);
    const currentProject = enclosingState
      ? enclosingState.currentProjectId
      : getWorkingSetProject();
    const run = async (): Promise<ToolResult> => {
      if (
        !context?.isolateWorkingSet &&
        projectIdArg(executionProject) === projectIdArg(currentProject)
      ) {
        return this._execute(toolCall, context, enclosingState);
      }
      const isolated = createWorkingSetState(executionProject);
      return this._execute(toolCall, context, isolated);
    };

    // A read that failed with identical arguments must not run again inside
    // this turn (the live Notebook failure retried the same artifact lookup
    // three times). Writes are deliberately exempt — and an applied write
    // clears the record, because the state a failed read depended on moved.
    const turnKey = context?.turnId;
    const isReadCall = !isWriteOperationName(toolCall.name);
    if (isReadCall) {
      const suppressed = beforeReadCall(turnKey, toolCall.name, toolCall.args);
      if (suppressed) {
        console.log(
          `[ToolExecutor] ${turnKey ?? 'no-turn-id'} suppressed a repeated failed read "${toolCall.name}"`
        );
        return suppressed;
      }
    }

    // v3.79.23 checkpoint 2b-1 — finalise a one-shot authority against the
    // ACTUAL applied outcome, once the handler has run. `authorizeMutation`
    // reserved it atomically (before any await); here we either consume it (a
    // real change landed) or release it (nothing changed, so a genuine retry is
    // legitimate and no false success state is recorded). Non-one-shot
    // authorities are unaffected.
    //
    // 2b-2 — the same finalisation scopes a chat authority's PER-GRANT
    // reservations: `mutationReservationDepth` is captured before the handler
    // runs, so a nested `execute()` cannot release its caller's reservation.
    let result: ToolResult;
    const reservationDepth = mutationReservationDepth(context);
    try {
      result = await run();
    } catch (error) {
      finalizeMutationAuthority(context, false, reservationDepth);
      throw error;
    }
    const egressMismatch = cloudEgressResultMismatch(result, context, toolCall.name);
    if (egressMismatch) result = egressMismatch;
    if (isReadCall) {
      afterReadCall(turnKey, toolCall.name, toolCall.args, result);
    } else if (wasApplied(result.content, result.metadata)) {
      // The rows a failed read was waiting for may now exist / have changed.
      clearTurnReadFailures(turnKey);
    }
    finalizeMutationAuthority(context, wasApplied(result.content, result.metadata), reservationDepth);
    return result;
  }

  /**
   * 3.79.30 Phase 0 — raise the approval request for a gated call and change
   * NOTHING.
   *
   * The target is resolved HERE, before the user is asked, so the card names
   * the row that would actually be affected rather than what the model said:
   * a delete goes through the same registry (`resolveDeleteTargetForConfirmation`)
   * the delete itself uses, and a publication resolves the document through the
   * same `resolveArtifactForTool`. An unresolvable target refuses outright —
   * asking a person to approve "delete (something)" is worse than saying the
   * row could not be found.
   *
   * The request is emitted on `agent:approval_required`, the SAME event the
   * autonomous loop uses, so it lands in the one durable queue
   * (`agent_approvals`) and renders through the ONE `ApprovalCard`. Approval
   * executes it through `executeApprovedAction`; nothing here executes.
   */
  private async requestHumanApproval(
    toolCall: ToolCall,
    context?: ExecutionContext
  ): Promise<ToolResult> {
    const toolName = String(toolCall.name ?? '');
    const args = (toolCall.args ?? {}) as Record<string, any>;

    let resolvedTarget: { label?: string; projectId?: string; projectName?: string } | undefined;
    let syncSummary: SyncApprovalSummary | undefined;
    if (toolName.startsWith('delete_')) {
      const resolved = await resolveDeleteTargetForConfirmation(toolName, args, context);
      if (!resolved.ok) {
        if (!resolved.unknownTool) {
          // The row is unresolvable (fabricated id, unknown or ambiguous name):
          // say so now rather than storing an approval that cannot bind a row.
          return { content: resolved.message, metadata: { notApplied: true } };
        }
      } else {
        resolvedTarget = { label: resolved.target.label, projectId: resolved.target.projectId };
      }
    } else if (toolName === 'publish_artifact') {
      const scope = await artifactProjectScope(args, context, 'read');
      if (!scope.ok) return scope.result;
      const resolution = await resolveArtifactForTool(
        args,
        scope.projectId,
        context?.surfaceArtifactId,
        context?.turnArtifactId
      );
      if (!resolution.ok) {
        return { content: resolution.message, metadata: { notApplied: true } };
      }
      resolvedTarget = { label: resolution.title, projectId: resolution.projectId };
    } else if (toolName === 'sync_calendar') {
      // A calendar sync WRITES on preview:false, so the card must show what is
      // actually proposed: the ONE destination project, how many meetings are
      // eligible, and how many are excluded. It also BINDS the approval to that
      // candidate set (below), so the execution cannot silently grow.
      const scopeProjectId = String(args.projectId ?? '').trim();
      if (!scopeProjectId) {
        return {
          content:
            'A confirmed calendar sync must name ONE project (projectId). Run the preview, then ask ' +
            'again for the project the missing meetings belong to — one approval never authorises ' +
            'writes across several projects. Nothing was changed.',
          metadata: { notApplied: true },
        };
      }
      const authority = await resolveProjectWriteAuthority(scopeProjectId);
      if (!authority.writable) {
        return {
          content: authority.refusal,
          metadata: { notApplied: true, outcomeCode: authority.outcomeCode },
        };
      }
      let approvalWindow;
      try {
        approvalWindow = resolveCalendarWindow({
          range: args.range,
          days: args.days,
          startDate: args.startDate,
          endDate: args.endDate,
        });
      } catch (e) {
        return { content: `Error: ${String(e)}. Nothing was changed.`, metadata: { notApplied: true } };
      }
      // Read-only: the app computes the exact set the card is asking to create.
      const prepared = await syncCalendarWindow({
        window: approvalWindow,
        preview: true,
        projectId: scopeProjectId,
      });
      if (!prepared.ok) {
        return {
          content: `Could not prepare the calendar sync for approval: ${prepared.reason} Nothing was changed.`,
          metadata: { notApplied: true },
        };
      }
      const summary = summarizeCalendarSyncScope(prepared.analysis, scopeProjectId);
      if (summary.eligible === 0) {
        // Two different refusals, reported as what they are. An unverified
        // occurrence is NOT a frozen/closed project, and saying so would send the
        // user to fix a project that is perfectly writable.
        if (summary.blockedAuthority > 0) {
          const alsoIdentity =
            summary.blockedIdentity > 0
              ? ` ${summary.blockedIdentity} more are excluded because their Outlook occurrence identity could not be verified.`
              : '';
          return {
            content:
              `No calendar event can be created for "${authority.projectName || scopeProjectId}": ` +
              `${summary.blockedAuthority} meeting(s) are excluded because the project is not open for Atlas writes.` +
              `${alsoIdentity} Nothing was changed.`,
            metadata: {
              notApplied: true,
              outcomeCode: 'CALENDAR_PROJECT_NOT_WRITABLE',
            },
          };
        }
        if (summary.blockedIdentity > 0) {
          return {
            content:
              `No calendar event can be created for "${authority.projectName || scopeProjectId}": ` +
              `${summary.blockedIdentity} meeting(s) are excluded because the Outlook occurrence ` +
              `identity could not be verified — ${summary.blockedReason || 'the provider did not prove which occurrence it is'}. ` +
              'Writing one anyway could duplicate it at the next sync, so nothing was written. ' +
              'Run a fresh calendar sync preview once the provider supplies an identity. Nothing was changed.',
            metadata: {
              notApplied: true,
              outcomeCode: 'CALENDAR_OCCURRENCE_IDENTITY_UNVERIFIED',
            },
          };
        }
        return {
          content:
            `Nothing is missing for "${authority.projectName || scopeProjectId}" in ` +
            `${approvalWindow.label}. Nothing was changed.`,
          metadata: { notApplied: true },
        };
      }
      // `outlookEntryIds` carries provider OCCURRENCE identities (see
      // calendarOccurrenceIdentity.ts). A recurring occurrence's key is composite
      // and distinct per occurrence; a single appointment's key is its EntryID.
      const reviewedScope: CalendarSyncReviewedScope = {
        projectId: scopeProjectId,
        outlookEntryIds: prepared.analysis.diff.missing
          .filter((row) => row.projectId === scopeProjectId)
          .map((row) => occurrenceKeyForMeeting(row.meeting))
          .filter(Boolean)
          .sort(),
      };
      // The SAME object is fingerprinted for the grant and stored in the plan,
      // so the approved execution is bounded by exactly these occurrences.
      args._reviewedSyncScope = reviewedScope;
      resolvedTarget = {
        label: authority.projectName || scopeProjectId,
        projectId: scopeProjectId,
        projectName: authority.projectName,
      };
      syncSummary = {
        projectName: authority.projectName || scopeProjectId,
        eligibleCount: summary.eligible,
        blockedCount: summary.blocked,
        blockedAuthorityCount: summary.blockedAuthority,
        blockedIdentityCount: summary.blockedIdentity,
        blockedReason: summary.blockedReason,
        alreadyCount: summary.already,
        windowLabel: summary.windowLabel,
      };
    }

    // The project/lifecycle scope is validated BEFORE the user is asked, so a
    // frozen or closed project is refused with its own truthful reason instead
    // of offering an approval that could never legitimately be executed. This
    // also preserves the existing contract that a name-addressed publish on a
    // frozen document reaches the LIFECYCLE guard, not the approval layer.
    if (resolvedTarget?.projectId) {
      const lifecycleRefusal =
        toolName === 'publish_artifact'
          ? await artifactLifecycleRefusal(resolvedTarget.projectId)
          : await blockMutationForProjectId(resolvedTarget.projectId);
      if (lifecycleRefusal) return lifecycleRefusal;
    }

    if (resolvedTarget?.projectId && !resolvedTarget.projectName) {
      try {
        const projects = (await tauriAdapter.invoke<Project[]>('project:list', undefined)) || [];
        resolvedTarget.projectName = String(
          projects.find((p) => p.id === resolvedTarget?.projectId)?.name ?? ''
        ) || undefined;
      } catch {
        /* a project name is a nicety; the target label still answers */
      }
    }

    const description = describeApproval(toolName, args, resolvedTarget, syncSummary);
    const projectId =
      resolvedTarget?.projectId || String(args.projectId ?? context?.projectId ?? '') || '';
    const reasoning =
      `${description.action} — ${description.target}. ${description.consequences}`;

    // One card per identical burst. A model that repeats the same call inside
    // one turn (or across two cycles within a minute) must not stack duplicates
    // of the same decision; after that window a fresh card is raised, so a
    // deliberate second attempt is never silently swallowed.
    const fingerprint = _approvalFingerprint(toolName, args);
    // A Playbook step gets its own de-duplication identity. Reusing one
    // approval id across two steps of the same run would let a late callback
    // for the first step continue past the second, whose write never happened.
    const dedupeKey = context?.playbookExecutionId
      ? `${fingerprint}|${context.playbookExecutionId}|${context.playbookStepId ?? ''}`
      : fingerprint;
    const now = Date.now();
    for (const [key, entry] of recentHumanApprovals) {
      if (now - entry.at > HUMAN_APPROVAL_REUSE_MS) recentHumanApprovals.delete(key);
    }
    let approvalId = recentHumanApprovals.get(dedupeKey)?.id;
    if (!approvalId) {
      approvalId = `approval_${now}_${Math.random().toString(36).slice(2, 8)}`;
      recentHumanApprovals.set(dedupeKey, { id: approvalId, at: now });
    }

    const step = {
      id: `step_${now}`,
      toolName,
      args,
      status: 'pending' as const,
    };
    const plan: AgentPlan = {
      goalId: '',
      steps: [step],
      reasoning,
      priority: 10,
      action: 'ask',
      question: `Approve ${description.action}?`,
      // Persisted inside plan_json, so a card restored after a restart still
      // names the resolved record rather than only its id.
      targetLabel: description.target,
      // The app-computed numbers behind a calendar-sync approval. Without this
      // the card re-derived its description from the ARGS alone and fell back
      // to the generic sentence, so the user never saw how many meetings would
      // be created or excluded.
      ...(syncSummary ? { syncApprovalSummary: syncSummary } : {}),
    };
    const request: AgentApprovalRequest = {
      id: approvalId,
      // A Playbook-origin card is owned by an in-memory execution. The tag lets
      // boot discard it (the run is gone), so a stale card cannot write after a
      // restart. A chat/loop card keeps the empty goal id it always had.
      // The durable owner tag. A JARVIS card is bound to its run so a stale
      // card can be refused even when its queue row could not be deleted; a
      // Playbook card is bound to its in-memory execution for the same reason.
      goalId: context?.jarvisRunId
        ? `jarvis:${context.jarvisRunId}`
        : context?.playbookExecutionId
          ? `playbook:${context.playbookExecutionId}`
          : '',
      projectId,
      projectName: resolvedTarget?.projectName ?? '',
      toolName,
      args,
      reasoning,
      requestedAt: now,
      plan,
    };

    appLog('[Atlas]', `Human approval required for "${toolName}"`, {
      approvalId,
      target: description.target,
      projectId,
    });
    eventBus.emit('agent:approval_required', { approvalRequest: request }, projectId);

    return {
      content:
        `${toolName.replace(/_/g, ' ')} — ${description.action} on ${description.target}. ` +
        `${description.consequences} ` +
        'This needs your approval before anything happens: approve or reject the request in the chat (or the Atlas panel). ' +
        'Nothing was changed.',
      metadata: {
        notApplied: true,
        requiresApproval: true,
        approvalId,
        approvalTarget: description.target,
        approvalAction: description.action,
        approvalConsequences: description.consequences,
        approvalBinding: fingerprint,
      },
    };
  }

  /**
   * Execute a single tool call with optional chaining context.
   *
   * `workingSet` is the execution-local target for `recordListing` /
   * `recordCreated`: supplied by `execute()` for an isolated (non-chat or
   * cross-project) call and OMITTED for the chat fast path, which records into
   * the chat's live set. The wrappers below shadow the module functions for this
   * call only, so no handler needs to know which target it is writing to.
   */
  private async _execute(
    toolCall: ToolCall,
    context?: ExecutionContext,
    workingSet?: WorkingSetState
  ): Promise<ToolResult> {
    const recordListingTo = (
      kind: WorkingSetKind,
      rows: Array<{ id?: unknown; label?: unknown; projectId?: string | null }>,
      projectId?: string | null
    ): void =>
      workingSet
        ? recordListingInto(workingSet, kind, rows, projectId)
        : recordListingChat(kind, rows, projectId);
    const recordCreatedTo = (
      kind: WorkingSetKind,
      id: unknown,
      label: unknown,
      projectId?: string | null
    ): void =>
      workingSet
        ? recordCreatedInto(workingSet, kind, id, label, projectId)
        : recordCreatedChat(kind, id, label, projectId);
    /** Read back what this execution recorded (the chat set, or the isolation set). */
    const getRecordedTo = (kind: WorkingSetKind): WorkingSetEntry[] =>
      workingSet ? getWorkingSetFrom(workingSet, kind) : getWorkingSet(kind);
    // Stage 2G: one line, at the one real entry point every tool call passes
    // through, tagged with the turn correlation id (when the caller has one)
    // so a developer reconstructing a reported failure can filter every
    // [ToolExecutor] line for one turn without guessing from timestamps alone.
    console.log(`[ToolExecutor] ${context?.turnId ?? 'no-turn-id'} executing "${toolCall.name}"`);

    // Cancellation is checked BEFORE any gate or handler: once a background run
    // is cancelled, no NEW read or write may start. An operation already inside
    // its handler keeps its lease and completes; the token reports
    // `cancelling-in-flight` until it does.
    if (context?.cancellation?.isCancelled()) {
      const refusal = cancellationRefusal('tool call');
      console.log(`[ToolExecutor] CANCELLED "${toolCall.name}" — the run was stopped before it started`);
      return refusal;
    }

    // B2 authorization closure — a project-scoped cloud grant may not read, and
    // therefore may not transmit, another project's rows. Enforced BEFORE the
    // handler runs so the cross-project data never enters the response at all.
    const egressBlock = await enforceCloudEgressScope(toolCall, context);
    if (egressBlock) {
      console.log(
        `[ToolExecutor] BLOCKED "${toolCall.name}": outside the authorized cloud project ${context?.cloudEgressProjectId}`
      );
      return egressBlock;
    }

    // Sandbox mode — the central boundary. Every path into this function
    // gets this check now, not just the two that used to ask. A tool the
    // model decided to call is not authorization; this is.
    if (
      useAiSettingsStore.getState().aiTrustLevel === 'sandbox' &&
      isWriteOperationName(toolCall.name)
    ) {
      console.log(`[ToolExecutor] SANDBOX: blocked "${toolCall.name}"`);
      return {
        content:
          `🔒 Sandbox mode: "${toolCall.name}" is a write operation and is blocked. ` +
          `Switch to Supervised or Autonomous mode in Settings to allow AI modifications. ` +
          `Nothing was changed.`,
        metadata: { notApplied: true, outcomeCode: 'WRITE_NOT_AUTHORIZED', sandboxBlocked: true },
      };
    }

    // The turn's own permission, below the model and above every handler.
    //
    // This is the one place every project-scoped write passes through, so the
    // rule lives here rather than in `create_task` — a different model must not
    // be able to reproduce the defect through `update_risk`, `create_submittal`
    // or any other register write.
    //
    // ABSENT `mutationPolicy` means today's behaviour, unchanged: only the
    // interactive chat turn computes one. The autonomous loop, the Telegram
    // bridge, Routines and the scaffold services all build their own contexts
    // and must not be silently constrained by a policy about a user message
    // they never had.
    if (isProjectScopedTool(toolCall.name)) {
      const scopeBlock = checkScopeBlocksWrite(context);
      if (scopeBlock) {
        console.log(
          `[ToolExecutor] BLOCKED project-scoped write "${toolCall.name}": the turn named a project it could not resolve`
        );
        return scopeBlock;
      }
      if (context?.mutationPolicy && !context.mutationPolicy.projectWritesAllowed) {
        console.log(
          `[ToolExecutor] BLOCKED project-scoped write "${toolCall.name}": ${context.mutationPolicy.reason}`
        );
        return {
          content: reviewTurnRefusal(context.mutationPolicy),
          metadata: { notApplied: true, outcomeCode: 'WRITE_NOT_AUTHORIZED' },
        };
      }
    }

    // ── Trusted mutation authority (v3.79.23 checkpoint 2b-1) ─────────────
    //
    // Scope is not permission. Before this gate, an `unrestricted` envelope —
    // and, for every non-chat surface, a MISSING envelope — permitted any
    // model-chosen write. This is the runtime authorization boundary: a write
    // runs only when a trusted, current authority covers it. It is deliberately
    // keyed on `isWriteOperationName` (never on a register group or descriptor
    // being claimed), so an unclassified mutator is still gated.
    //
    // Ordering (contract): sandbox → project scope/policy → THIS gate →
    // write-authority scope (envelope) → lifecycle → handler.
    //
    // It reads ONLY `context.mutationAuthority`; any `origin`/`authority`/
    // `writeBasis`/`grant` key inside `toolCall.args` is inert.
    //
    // One narrow exception: a chat-originated FILESYSTEM operation has no
    // register row for the grant resolver to bind, so it has no grant. It is
    // still a high-impact write, and the human approval gate below is exactly
    // the authority it needs — the card names the resolved path and nothing
    // runs without the click. Without this exception the gate was unreachable
    // from chat and the refusal happened here instead. The approved execution
    // runs under `approved-proposal` system authority, so this can never
    // execute an unconfirmed filesystem change.
    const filesystemApprovalOnly =
      mutationAuthorityOrigin(context) === 'chat' &&
      FILESYSTEM_APPROVAL_TOOLS.has(toolCall.name) &&
      requiresHumanApproval(toolCall.name, toolCall.args);
    if (isWriteOperationName(toolCall.name) && !filesystemApprovalOnly) {
      const authorization = authorizeMutation(toolCall, context);
      if (!authorization.allowed) {
        console.log(
          `[ToolExecutor] BLOCKED "${toolCall.name}": no trusted mutation authority (${authorization.rule})`
        );
        return {
          content: mutationAuthorityRefusal(
            toolCall.name,
            authorization.reason ?? ''
          ),
          metadata: {
            notApplied: true,
            outcomeCode: 'WRITE_NOT_AUTHORIZED',
            mutationAuthority: authorization.rule ?? 'NO_AUTHORITY',
          },
        };
      }
    }

    // ── The write authority envelope (3.69.0) ─────────────────────────────
    //
    // "Lokaðu RFI-004" authorises a status change on that RFI and nothing
    // else. Before this, every call was judged alone, so a model that decided
    // to "also" create a task or touch another register could — and on the
    // recorded incidents did. The envelope is derived from the USER's message
    // (never the model's output) and can only refuse a write the request
    // provably did not ask for; an unclassifiable or compound request widens it
    // to unrestricted. Absent means unchanged for every non-chat surface
    // (the autonomous loop, the Telegram bridge, Routines), which have their
    // own authority and no user message to derive from — the same rule the
    // mutationPolicy veto above follows.
    // Stage 3 — the proposal coordinator carries no register of its own, so the
    // register-shaped envelope cannot judge it; the nested create calls it makes
    // are each enveloped and gated individually. A NO-WRITE fence is the one
    // thing that must still apply to the coordinator itself — and so is a
    // PROPOSAL-only turn ("leggðu til þrjú RFI"), which must not be able to
    // apply a proposal set the same turn. The genuine apply turn carries neither
    // fence, so the exemption is unchanged for it.
    if (
      context?.writeEnvelope &&
      (toolCall.name !== 'apply_workflow_proposals' ||
        context.writeEnvelope.noWrite ||
        context.writeEnvelope.proposalOnly)
    ) {
      const authority = checkWriteAuthority(
        toolCall.name,
        context.writeEnvelope,
        toolCall.args,
        context.rawUserMessage
      );
      if (!authority.allowed) {
        console.log(
          `[ToolExecutor] BLOCKED "${toolCall.name}": outside the write authority envelope (${authority.rule})`
        );
        return {
          content: writeAuthorityRefusal(toolCall.name, authority.reason ?? 'it was not part of this request'),
          metadata: { notApplied: true, writeAuthority: authority.rule },
        };
      }
    }

    try {
      // Resolve USE_CREATED_PROJECT placeholder.
      //
      // v3.79.20 (LOW-2): this sentinel means "the project THIS request just
      // created". It is valid ONLY when a project was actually created in this
      // same turn and its canonical id recorded. The old fallback picked the
      // MOST RECENTLY CREATED project in the whole workspace — a historical
      // guess, the exact "most recent row as default" pattern banned everywhere
      // else. A sentinel with no same-turn create now REFUSES rather than
      // redirecting the write to some earlier project.
      if (toolCall.args?.projectId === 'USE_CREATED_PROJECT') {
        if (context?.createdProjectThisTurnId) {
          toolCall.args.projectId = context.createdProjectThisTurnId;
          console.log(`[ToolExecutor] Resolved USE_CREATED_PROJECT to ${context.createdProjectThisTurnId}`);
        } else {
          console.log('[ToolExecutor] REFUSED USE_CREATED_PROJECT: no project was created this turn');
          return {
            content:
              'Error: this refers to "the project just created", but no project was created in this ' +
              'request. Name the project explicitly. Nothing was changed.',
            metadata: { notApplied: true },
          };
        }
      }

      // Resolve projectId if it looks like a project name (not a UUID)
      if (toolCall.args?.projectId && !/^[a-f0-9-]{36}$/i.test(toolCall.args.projectId)) {
        const resolvedId = await this.resolveProjectId(toolCall.args.projectId);
        if (resolvedId) {
          toolCall.args.projectId = resolvedId;
        }
      }

      // ── Lifecycle authority — the project-management off switch ──────────
      //
      // Placed AFTER project resolution (so a name has become an id) and before
      // the switch (so no handler can run). This is the application enforcing
      // the rule, not a prompt asking the model to comply: a frozen project
      // cannot be written to by any path that reaches this function — chat,
      // the autonomous loop, Telegram, a proposal, a Mission follow-up.
      //
      // Only WRITES are gated. Reading a frozen or closed project is legitimate
      // and stays allowed; `isWriteOperationName` is the same predicate the
      // sandbox gate uses, so the two boundaries agree on what a write is.
      //
      // The row is read fresh here rather than trusted from the start of the
      // turn: the freeze may have happened mid-turn, and that is precisely the
      // race the release requires be closed.
      // The project CONTAINER writes (`update_project`,
      // `update_project_profile`, `delete_project`) check the lifecycle on the
      // RESOLVED project inside their own handlers: this gate runs before a
      // name has become an id, and would read the route project instead.
      // `create_project` is exempt too — there is no existing project whose
      // lifecycle could refuse it, and gating it on the ACTIVE route project
      // would wrongly block creating a new project while a frozen one is open.
      if (
        isProjectScopedTool(toolCall.name) &&
        !isProjectContainerWrite(toolCall.name) &&
        toolCall.name !== 'create_project' &&
        isWriteOperationName(toolCall.name)
      ) {
        const targetProjectId =
          (toolCall.args?.projectId as string | undefined) ||
          context?.projectId ||
          context?.lastCreatedProjectId ||
          undefined;
        const lifecycleBlock = await blockMutationForProjectId(targetProjectId);
        if (lifecycleBlock) {
          console.log(
            `[ToolExecutor] BLOCKED "${toolCall.name}": project lifecycle is ${lifecycleBlock.reason}`
          );
          return { content: lifecycleBlock.content, metadata: lifecycleBlock.metadata };
        }
      }

      // ── 3.79.30 Phase 0 — the HUMAN approval gate ─────────────────────────
      //
      // The mutation-authority gate above answers "did the request authorise
      // this change?". For a high-impact operation that is not enough: a delete,
      // a filesystem write, a formal publication or a calendar sync that writes
      // must be confirmed by a person who is shown the RESOLVED target and the
      // consequence. This runs AFTER the lifecycle check, so the project scope
      // is already known to be writable, and BEFORE the handler, so nothing is
      // touched until the user clicks Approve.
      //
      // It applies to MODEL-originated calls (`chat`, `autonomous`, `playbook`).
      // A gated call that carries a grant field at all is checked strictly, so a
      // forged, stale or already-used grant refuses instead of falling through.
      //
      // v3.79.36 — a Playbook step also inherits the loop's
      // `APPROVAL_REQUIRED_TOOLS` policy through the ONE shared predicate in
      // `humanApproval.ts` (register creates, scaffold). It is the same list
      // `executionLayer` uses; a playbook cannot reach a register create without
      // the durable human card the equivalent Atlas action requires.
      const origin = mutationAuthorityOrigin(context);
      if (
        isWriteOperationName(toolCall.name) &&
        requiresHumanApprovalForOrigin(toolCall.name, toolCall.args, origin)
      ) {
        const mustApprove = originRequiresHumanApproval(origin) || context?.humanApproval !== undefined;
        if (mustApprove) {
          const approved = consumeHumanApprovalGrant(context?.humanApproval, toolCall.name, toolCall.args);
          if (!approved) {
            console.log(
              `[ToolExecutor] APPROVAL REQUIRED for "${toolCall.name}" (origin ${origin ?? 'none'}) — nothing executed`
            );
            return await this.requestHumanApproval(toolCall, context);
          }
        }
      }

      // The LAST cancellation check before a handler can touch durable state.
      // Everything above is policy; this is the write boundary itself.
      if (isWriteOperationName(toolCall.name) && context?.cancellation?.isCancelled()) {
        const refusal = cancellationRefusal('write');
        console.log(`[ToolExecutor] CANCELLED write "${toolCall.name}" before the handler ran`);
        return refusal;
      }

      let result: any;
      switch (toolCall.name) {
        // Normalize alias: get_project_tasks -> list_tasks
        case 'get_project_tasks':
        case 'list_tasks': {
          // ── Project identity: resolve exactly, or read NOTHING ──────────────
          //
          // The old handler resolved a name, and on failure left it in
          // `projectId`; `task:list` then compared `project_id = 'G9 - Olgerdin'`
          // and returned zero. Atlas reported "no open tasks" for a project with
          // 26. A read that names a project now refuses instead (same rule the
          // write paths have used since `targetResolution.ts`).
          const explicitProjectRef =
            (toolCall.args?.projectId as string | undefined) ??
            (toolCall.args?.project as string | undefined) ??
            (toolCall.args?.project_name as string | undefined) ??
            (toolCall.args?.projectName as string | undefined);

          // The user's own message outranks the model's omission: if the turn
          // named a project, a task question is about THAT project even when
          // the model forgot to pass projectId.
          const turnScope = context?.projectScope;
          const scopeProjectRef =
            explicitProjectRef ||
            context?.namedProjectId ||
            (turnScope?.kind === 'trusted' ? turnScope.projectId : undefined);

          let taskProjectId: string | undefined;
          let taskProjectName: string | undefined;

          if (scopeProjectRef) {
            const resolved = await resolveProjectReferenceStrict(scopeProjectRef, 'tasks');
            if (!resolved.ok) {
              return {
                content: resolved.content,
                metadata: {
                  notApplied: true,
                  ...(resolved.code === 'TOOL_EXECUTION_FAILED' ? { isError: true } : {}),
                  outcomeCode: resolved.code,
                  ...(resolved.candidates ? { projectCandidates: resolved.candidates } : {}),
                },
              };
            }
            taskProjectId = resolved.id;
            taskProjectName = resolved.name;
          } else if (turnScope?.kind === 'ambiguous') {
            // The message named a project, but it matched more than one. Never
            // widen a project-scoped question to the whole portfolio.
            const list = turnScope.candidates
              .map((p) => `- "${p.name}" (id: ${p.id})`)
              .join('\n');
            return {
              content:
                `Could not identify which project the question is about, so I did not read any tasks. ` +
                `This is NOT a zero result. Which project:\n${list}\nNothing was changed.`,
              metadata: {
                notApplied: true,
                outcomeCode: 'AMBIGUOUS_TARGET',
                projectCandidates: turnScope.candidates,
              },
            };
          } else if (turnScope?.kind === 'explicit_unresolved') {
            return {
              content:
                `Could not identify the project "${turnScope.reference}", so I did not read any tasks. ` +
                `This is NOT a zero result. Nothing was changed.`,
              metadata: { notApplied: true, outcomeCode: 'TARGET_NOT_FOUND' },
            };
          }

          // ── Status filter — resolved against the ONE task vocabulary ───────
          //
          // `status` was advertised by the schema and then silently ignored:
          // the handler forwarded it to a Rust command that only accepts
          // `project_id`, so "5 tasks in todo or in-progress" returned every
          // status and left the model to count. The app owns this now.
          const rawStatusFilters: unknown[] = Array.isArray((toolCall.args as any)?.statuses)
            ? (toolCall.args as any).statuses
            : toolCall.args?.status !== undefined
              ? [toolCall.args.status]
              : [];
          const wantedStatuses = new Set<string>();
          let openOnly = false;
          for (const raw of rawStatusFilters) {
            const text = String(raw ?? '').trim();
            if (!text) continue;
            const canonical = text.toLowerCase().replace(/[\s_]+/g, '-');
            if (canonical === 'all' || canonical === '*') continue;
            // "Open" is a QUESTION, not a stored status: it means every status
            // that still owes work. Ask the shared predicate, never a list.
            if (canonical === 'open' || canonical === 'opinn' || canonical === 'opin' || canonical === 'opid') {
              openOnly = true;
              continue;
            }
            if ((TASK_STATUSES as readonly string[]).includes(canonical)) {
              wantedStatuses.add(canonical);
              continue;
            }
            const alias = TASK_STATUS_ALIASES[text.toLowerCase().replace(/_+/g, ' ')];
            if (alias) {
              wantedStatuses.add(alias);
              continue;
            }
            return {
              content:
                `"${text}" is not a task status, so I did not read any tasks. ` +
                `Use one of: ${TASK_STATUSES.join(', ')}, or "open" for every unfinished task. Nothing was changed.`,
              metadata: { notApplied: true, outcomeCode: 'VALIDATION_FAILED' },
            };
          }

          let result: any;
          try {
            result = await tauriAdapter.invoke<any>('task:list', taskProjectId ? { projectId: taskProjectId } : {});
          } catch (error) {
            // A backend failure is a FAILURE, never an empty result.
            return {
              content:
                `Failed to list tasks: ${error instanceof Error ? error.message : String(error)}. ` +
                `No task count can be concluded from this. Nothing was changed.`,
              metadata: { isError: true, notApplied: true, outcomeCode: 'TOOL_EXECUTION_FAILED' },
            };
          }
          if (!Array.isArray(result)) {
            return {
              content: 'Failed to list tasks: the backend returned an unusable response. Nothing was changed.',
              metadata: { isError: true, notApplied: true, outcomeCode: 'TOOL_EXECUTION_FAILED' },
            };
          }
          const taskRows: any[] = result;

          const statusKeyOf = (task: any): string => {
            const raw = String(task?.status ?? '').trim();
            const canonical = raw.toLowerCase().replace(/[\s_]+/g, '-');
            if ((TASK_STATUSES as readonly string[]).includes(canonical)) return canonical;
            // An unknown stored status still counts as OPEN (taskStatus.ts's
            // fail-safe direction) but is not silently re-labelled `todo`.
            return 'other';
          };

          const counts: Record<string, number> = Object.fromEntries(
            TASK_STATUSES.map((s) => [s, 0])
          ) as Record<string, number>;
          let otherCount = 0;
          for (const task of taskRows) {
            const key = statusKeyOf(task);
            if (key === 'other') otherCount += 1;
            else counts[key] += 1;
          }
          const openCount = taskRows.filter((t) => isOpenTask(t)).length;

          // `priority` was advertised and ignored by the same forwarding bug.
          // Validate it against the ONE task-priority vocabulary, then filter.
          const rawPriority = typeof toolCall.args?.priority === 'string'
            ? String(toolCall.args.priority).trim().toLowerCase()
            : '';
          const priorityFilter =
            rawPriority && rawPriority !== 'all' && rawPriority !== '*' ? rawPriority : '';
          if (priorityFilter && !(TASK_PRIORITIES as readonly string[]).includes(priorityFilter)) {
            return {
              content:
                `"${priorityFilter}" is not a task priority, so I did not read any tasks. ` +
                `Use one of: ${TASK_PRIORITIES.join(', ')}. Nothing was changed.`,
              metadata: { notApplied: true, outcomeCode: 'VALIDATION_FAILED' },
            };
          }

          const matched = taskRows.filter((task) => {
            const key = statusKeyOf(task);
            if (openOnly && !isOpenTask(task)) return false;
            if (wantedStatuses.size > 0 && !wantedStatuses.has(key)) return false;
            if (priorityFilter && String(task.priority ?? '').trim().toLowerCase() !== priorityFilter) {
              return false;
            }
            return true;
          });

          const now = Date.now();
          const scopeLine = taskProjectId
            ? `Project: ${taskProjectName} (id: ${taskProjectId}).`
            : 'Project scope: ALL projects (no project was named).';
          const breakdown =
            `${TASK_STATUSES.map((s) => `${s} ${counts[s]}`).join(', ')}` +
            (otherCount > 0 ? `, other ${otherCount}` : '');
          const countsLine =
            `Task counts — Total ${taskRows.length}, OPEN ${openCount} (${breakdown}). ` +
            `(today is ${formatTimestampAsDate(now)})`;

          if (taskRows.length === 0) {
            return {
              content:
                `${scopeLine}\n${countsLine}\n` +
                `Found 0 tasks. ` +
                `${taskProjectId ? 'This project has' : 'The workspace has'} no tasks. ` +
                `This is a genuine empty result from the project-scoped task list, not a read failure.`,
              metadata: {
                projectId: taskProjectId,
                taskCounts: { total: 0, open: 0, ...counts, other: 0 },
              },
            };
          }

          recordListingTo(
            'task',
            matched.map((t) => ({ id: t.id, label: t.title, projectId: t.projectId }))
          );

          const MAX_LISTED_TASKS = 200;
          const listed = matched.slice(0, MAX_LISTED_TASKS);
          const filterLabel = [
            openOnly ? 'open (unfinished)' : null,
            wantedStatuses.size > 0 ? `status ${Array.from(wantedStatuses).join(' or ')}` : null,
            priorityFilter ? `priority ${priorityFilter}` : null,
          ]
            .filter(Boolean)
            .join(', ');

          const lines = listed.map((t: any) => {
            const bits: string[] = [];
            if (typeof t.dueDate === 'number') {
              const overdue = t.dueDate < now && isOpenTask(t);
              bits.push(`due ${formatTimestampAsDate(t.dueDate)}${overdue ? ' — OVERDUE' : ''}`);
            } else {
              bits.push('no due date');
            }
            if (t.priority) bits.push(`priority ${t.priority}`);
            if (t.assignee) bits.push(String(t.assignee));
            return `- [${t.status}] ${t.title} (${bits.join(', ')}) (ID: ${t.id})`;
          });

          const filterLine = filterLabel
            ? `Filter: ${filterLabel} → ${matched.length} matching task(s).`
            : '';
          const truncation =
            matched.length > listed.length
              ? `\n…and ${matched.length - listed.length} more matching task(s) not listed. The counts above cover all ${taskRows.length} tasks.`
              : '';

          return {
            content:
              `${scopeLine}\n${countsLine}\n` +
              (filterLine ? `${filterLine}\n` : '') +
              `Found ${matched.length} tasks:\n${lines.join('\n')}${truncation}`,
            metadata: {
              projectId: taskProjectId,
              projectName: taskProjectName,
              taskCounts: {
                total: taskRows.length,
                open: openCount,
                matched: matched.length,
                ...counts,
                other: otherCount,
              },
              statusFilter: { openOnly, statuses: Array.from(wantedStatuses), priority: priorityFilter || null },
            },
          };
        }
        case 'create_project': {
          const { createNotebook: shouldCreateNotebook, ...projectData } = toolCall.args;
          result = await tauriAdapter.invoke<any>('project:create', projectData);
          if (!result) return { content: 'Error: Failed to create project.' };
          // v3.79.20 (LOW-2): record the canonical id of a project actually
          // created in THIS execution, so `USE_CREATED_PROJECT` can only ever
          // mean the project this request just created.
          if (context) {
            context.lastCreatedProjectId = result.id;
            context.createdProjectThisTurnId = result.id;
          }
          emitDataChanged({ type: 'project', action: 'create', id: result.id });
          recordCreatedTo('project', result.id, result.name);
          eventBus.emit('project:created', { project: result }, result.id);
          if (context?.aiSource) recordAiCreation('project', result.id, result.name, context.aiSource);

          let notebookNote = '';
          if (shouldCreateNotebook) {
            const notebook = await tauriAdapter.invoke<any>('knowledgebase:create', {
              name: `${result.name} Notebook`,
              description: `Knowledge base for project: ${result.name}`,
            });
            if (notebook) {
              await tauriAdapter.invoke<any>('project:linkKnowledgeBase', {
                projectId: result.id,
                knowledgeBaseId: (notebook as any).id,
              });
              notebookNote = ' with linked notebook';
            }
          }

          return {
            content: `Project "${result.name}" created${notebookNote}. You can add tasks, RFIs, and risks to it now.`,
          };
        }

        case 'get_project': {
          const projectId = toolCall.args.id;
          if (!projectId) return { content: 'Error: Project ID is required.' };
          const project = await tauriAdapter.invoke<any>('project:get', projectId);
          if (!project) return { content: `Error: Project with ID ${projectId} not found.` };
          return {
            content: `Project: ${project.name}\nStatus: ${project.status}\nType: ${project.type || 'N/A'}\nDescription: ${project.description || 'None'}\nBudget: ${project.budget || 'Not set'}\nID: ${project.id}`,
          };
        }

        case 'link_notebook_to_project': {
          // Accept _projectName (DirectCRUD fast-path) OR projectName/name (LLM-provided)
          const { _projectName, projectName, name: argName, projectId } = toolCall.args;
          const resolvedName = _projectName || projectName || argName;
          const projects = await tauriAdapter.invoke<Project[]>('project:list', undefined);
          if (!projects || projects.length === 0) return { content: 'Error: No projects found.' };

          // FINAL_READINESS_AUDIT.md P1: this linked a knowledge base to
          // whichever project's name happened to match first under a bare
          // substring search — the identical bug shape as every other
          // resolver in this file, on a WRITE that misdirects where a
          // project's documents are filed and searched.
          //
          // F-1c: the id/name branches were `if (projectId) {…} else if
          // (resolvedName) {…}` — an `else if`, so a `projectId` present
          // at all (with NO existence check, even) short-circuited
          // `resolvedName` entirely, exactly the defect class fixed
          // everywhere else in this file. Now shares `matchProjectIdentity`:
          // an id and a name given together must agree, or the call refuses.
          const rawId = typeof projectId === 'string' ? projectId.trim() : '';
          const rawIdIsUuid = !!rawId && looksLikeUuid(rawId);
          const nameArg =
            (typeof resolvedName === 'string' && resolvedName.trim()) ||
            (rawId && !rawIdIsUuid ? rawId : '') ||
            '';
          const identity = matchProjectIdentity(projects, rawIdIsUuid, rawId, nameArg, resolveProjectScope(context));
          if (identity.kind !== 'resolved') return projectResolutionError(identity);
          // v3.79.20 HIGH-1 / RC cleanup: identity resolution is not write
          // authority. Linking a notebook misdirects where a project's
          // documents are filed and searched, so it obeys the SAME shared
          // boundary as every other project-scoped write (`update_project`,
          // `update_project_profile`, the register writes). A project the
          // model put in its OWN arguments — or borrowed from
          // `list_projects`/the context snapshot — must be covered by the
          // USER's own authority before a notebook is created and linked.
          const refused = projectAuthorityRefusal(context, identity.id, projects);
          if (refused) return projectResolutionError(refused);
          const project = projects.find((p: any) => p.id === identity.id);
          if (!project) {
            return {
              content: `Error: Could not find a project matching "${resolvedName || projectId}". Check the project name and try again.`,
              metadata: { notApplied: true },
            };
          }

          const notebook = await tauriAdapter.invoke<any>('knowledgebase:create', {
            name: `${project.name} Notebook`,
            description: `Knowledge base for project: ${project.name}`,
          });

          if (!notebook) return { content: 'Error: Failed to create the knowledge base.' };

          await tauriAdapter.invoke<any>('project:linkKnowledgeBase', {
            projectId: project.id,
            knowledgeBaseId: (notebook as any).id,
          });

          emitDataChanged({ type: 'project', action: 'update', id: project.id });
          return {
            content: `Successfully created and linked a notebook to "${project.name}". You can now upload documents to it.`,
          };
        }

        case 'create_tasks': {
          const rawTasks = toolCall.args?.tasks;
          if (!Array.isArray(rawTasks) || rawTasks.length === 0) {
            return {
              content: 'A task batch needs at least one task. Nothing was changed.',
              metadata: { notApplied: true },
            };
          }
          const batchProject = await resolveTargetProject(
            { projectId: toolCall.args?.projectId, _projectName: toolCall.args?._projectName },
            context
          );
          if (batchProject.kind !== 'resolved') return projectResolutionError(batchProject);
          const batch = await this.applyTaskBatch({
            projectId: batchProject.id,
            rawTasks,
            mode: 'direct',
            userMessage: context?.rawUserMessage,
            context,
            workingSet,
          });
          return { content: batch.content, metadata: batch.metadata };
        }

        case 'create_task': {
          const { _projectName, task_name, deadline, ...taskData } = toolCall.args;

          // ── B3 P-9: proposal-bound branch ────────────────────────────────
          // Selected ONLY by app-minted execution context. Every proposal-shaped
          // field is stripped from the model/arguments first: a model-supplied
          // `proposalId` selects nothing and reaches no task field.
          const proposalApplicationId =
            typeof context?.proposalApplicationId === 'string'
              ? context.proposalApplicationId.trim()
              : '';
          const proposalClaimToken =
            typeof context?.proposalClaimToken === 'string'
              ? context.proposalClaimToken.trim()
              : '';
          const proposalBound = proposalApplicationId.length > 0;
          for (const key of [
            'proposalId',
            '_proposalId',
            'proposalApplicationId',
            'proposalClaimToken',
            'proposalExpectedLifecycle',
            'proposalExpectedProjectStatus',
            'proposalExpectedLifecycleChangedAt',
            'proposalAuthorityCanApplyMutation',
            'proposalReviewProjectId',
          ]) {
            delete taskData[key];
          }

          if (proposalBound) {
            const projectId = String(context?.projectId ?? '').trim();
            const reviewProjectId = String(context?.proposalReviewProjectId ?? '').trim();
            const expectedLifecycle = String(context?.proposalExpectedLifecycle ?? '').trim();
            const expectedStatus = String(context?.proposalExpectedProjectStatus ?? '').trim();
            const canApply = context?.proposalAuthorityCanApplyMutation === true;
            if (
              !proposalClaimToken ||
              !projectId ||
              !reviewProjectId ||
              !expectedLifecycle ||
              !expectedStatus ||
              !canApply
            ) {
              return {
                content:
                  'Error: the approved meeting action is missing its trusted execution context, so it was not applied. Nothing was changed.',
                metadata: { notApplied: true, outcomeCode: 'PROPOSAL_CONTEXT_MISSING' },
              };
            }
            if (reviewProjectId !== projectId) {
              return {
                content: 'Error: this proposal belongs to another project. Nothing was changed.',
                metadata: { notApplied: true, outcomeCode: 'PROJECT_MISMATCH' },
              };
            }
            if (taskData.projectId && String(taskData.projectId) !== projectId) {
              return {
                content:
                  'Error: the approved action names a different project than the one being applied. Nothing was changed.',
                metadata: { notApplied: true, outcomeCode: 'PROJECT_MISMATCH' },
              };
            }
            taskData.projectId = projectId;
            if (!taskData.title || !String(taskData.title).trim()) {
              return {
                content: 'Error: the approved action has no task title. Nothing was changed.',
                metadata: { notApplied: true, outcomeCode: 'VALIDATION_FAILED' },
              };
            }
            // The frozen arguments are already canonical. Do NOT run
            // recoverTitle / dropModelInferredFields / parseNaturalLanguageDate /
            // normalizeTaskStatus here: any of them would change what was approved.
          } else {
            // Map model output field names to expected field names
            if (task_name) taskData.title = task_name;
            if (deadline) taskData.dueDate = deadline;

            if (taskData.title)
              taskData.title = recoverTitle(taskData.title, context?.rawUserMessage);

            // This used to fall back to "the most recently updated project" the
            // moment name-lookup failed — silently filing work wherever a human
            // or Atlas had last touched something, then reporting success under
            // the project the user actually asked for. Proven live: with two
            // projects open, a create with no projectId at all landed in the
            // LAST-TOUCHED one even when ToolContext.projectId named the one the
            // user had open. resolveTargetProject fixes both: it consults the
            // active project, and it never guesses.
            const taskProjRes = await resolveTargetProject(
              { projectId: taskData.projectId, _projectName },
              context
            );
            if (taskProjRes.kind !== 'resolved') return projectResolutionError(taskProjRes);
            taskData.projectId = taskProjRes.id;

            // A model may not invent a canonical date. Keep a supplied date only
            // when the user's OWN message carries a date expression — the model
            // parses a date the user gave; it does not choose one (P2-2A/2B).
            const taskMessage = context?.rawUserMessage;
            if (taskData.dueDate && !shouldPersistModelDate(taskMessage, taskData.dueDate)) {
              delete taskData.dueDate;
            }
            if (taskData.startDate && !shouldPersistModelDate(taskMessage, taskData.startDate)) {
              delete taskData.startDate;
            }

            // P2-2A/2B — the same rule for non-date canonical fields on CREATE.
            // A supplied status/priority equal to the register's own default is
            // owned by the application and kept; any other invented value, or an
            // invented owner, is dropped so the register default applies.
            dropModelInferredFields(
              taskData,
              { assignee: 'person', status: 'status', priority: 'priority' },
              taskMessage,
              { status: ['todo'], priority: ['medium'] }
            );

            // ── Requested-field completeness ────────────────────────────────
            //
            // The provenance guard above stops a model INVENTING a value. It does
            // not stop it DROPPING one the user explicitly stated, which is the
            // live cloud failure this block exists for: asked for a task with
            // "ábyrgð Anna Jónsdóttir, skiladagur 15.11.2026", the model sent
            // only a title and a project; the row was written and the answer
            // reported success with both facts silently gone.
            //
            // The app can settle this deterministically from the user's own
            // words. It recovers the literal values when they are unambiguous,
            // and REFUSES the write when they are not — a partial row that says
            // it is complete is worse than a refusal that says what is missing.
            // Only the non-proposal branch runs this: a proposal-bound create
            // must apply exactly what a human approved.
            const requestedTask = readRequestedTaskFields(taskMessage);
            const requestedGaps: Array<{ field: string; requested: string; code: string }> = [];

            if (requestedTask.owner.requested) {
              const supplied = String(taskData.assignee ?? '').trim();
              if (requestedTask.owner.problem === 'ambiguous') {
                requestedGaps.push({
                  field: 'assignee',
                  requested: requestedTask.owner.candidates.join(', '),
                  code: 'REQUESTED_FIELD_AMBIGUOUS',
                });
              } else if (
                requestedTask.owner.problem === 'unreadable' ||
                requestedTask.owner.candidates.length !== 1
              ) {
                requestedGaps.push({
                  field: 'assignee',
                  requested: '(not readable)',
                  code: 'REQUESTED_FIELD_MISSING',
                });
              } else if (!supplied || !userNamedPerson(taskMessage, supplied)) {
                // The user's own literal words are the canonical value; a model
                // that supplied a different (or no) owner is corrected, never
                // allowed to replace it.
                taskData.assignee = requestedTask.owner.candidates[0];
              }
            }

            if (requestedTask.dueDate.requested) {
              const problem = requestedTask.dueDate.problem;
              if (problem) {
                requestedGaps.push({
                  field: 'dueDate',
                  requested: requestedTask.dueDate.scan?.invalidDates?.[0]?.matched ?? '(not a single real day)',
                  code:
                    problem === 'invalid'
                      ? 'REQUESTED_FIELD_INVALID'
                      : problem === 'ambiguous'
                        ? 'REQUESTED_FIELD_AMBIGUOUS'
                        : 'REQUESTED_FIELD_MISSING',
                });
              } else if (requestedTask.dueDate.iso) {
                const userDay = endOfLocalDay(requestedTask.dueDate.iso);
                if (userDay == null) {
                  requestedGaps.push({
                    field: 'dueDate',
                    requested: requestedTask.dueDate.iso,
                    code: 'REQUESTED_FIELD_INVALID',
                  });
                } else {
                  // The user's stated deadline is the truth for this write. It
                  // also replaces an impossible model date ("2026-02-31", which
                  // `new Date` silently rolls to 3 March) instead of storing it.
                  if (
                    taskData.dueDate != null &&
                    taskData.dueDate !== '' &&
                    typeof taskData.dueDate === 'string' &&
                    /^\d{4}-\d{2}-\d{2}/.test(taskData.dueDate) &&
                    !isRealIsoCalendarDate(taskData.dueDate)
                  ) {
                    requestedGaps.push({
                      field: 'dueDate',
                      requested: String(taskData.dueDate),
                      code: 'REQUESTED_FIELD_INVALID',
                    });
                  } else {
                    taskData.dueDate = userDay;
                  }
                }
              }
            }

            if (requestedGaps.length > 0) {
              const names = requestedGaps
                .map((gap) =>
                  gap.field === 'assignee'
                    ? `the assignee you named (${gap.requested})`
                    : `the due date you named (${gap.requested})`
                )
                .join(' and ');
              const code = requestedGaps[0].code;
              return {
                content:
                  `Error: I could not use ${names} unambiguously, so the task was not created. ` +
                  'Name exactly one owner and one real calendar day, then try again. Nothing was changed.',
                metadata: {
                  notApplied: true,
                  outcomeCode: code,
                  missingFields: requestedGaps.map((gap) => gap.field),
                },
              };
            }

            // Normalize dates (using AI if needed)
            if (taskData.dueDate) taskData.dueDate = await parseNaturalLanguageDate(taskData.dueDate);
            if (taskData.startDate)
              taskData.startDate = await parseNaturalLanguageDate(taskData.startDate);

            // Normalize status to a valid TaskStatus enum value — LLMs often output
            // 'in progress', 'completed', 'doing' etc. which silently drop from KanbanBoard.
            taskData.status = normalizeTaskStatus(taskData.status);
            // Keep kanbanColumn in sync with status so both columns in Rust DB agree.
            taskData.kanbanColumn = taskData.status;
          }

          // ── Duplicate detection ──────────────────────────────────────────
          // Block creation when an identical or very similar non-done task already exists.
          // Both exact and fuzzy matches redirect to update_task instead of creating noise.
          try {
            const existingTasks = await tauriAdapter.invoke<any[]>('task:list', {
              projectId: taskData.projectId,
            });
            if (existingTasks && existingTasks.length > 0 && taskData.title) {
              const normalizeTitle = (s: string) =>
                s.toLowerCase().replace(/[^a-z0-9\u00C0-\u024F]/g, '').trim();
              const newNorm = normalizeTitle(String(taskData.title));

              const exactMatch = existingTasks.find(
                (t: any) => normalizeTitle(t.title) === newNorm && isOpenTask(t)
              );
              if (exactMatch) {
                console.warn(
                  `[ToolExecutor] Duplicate task blocked: "${taskData.title}" matches existing "${exactMatch.title}" (ID: ${exactMatch.id})`
                );
                return {
                  content: `Blocked: task "${exactMatch.title}" already exists (id: ${exactMatch.id}, status: ${exactMatch.status}). Use update_task with id="${exactMatch.id}" to change priority, update description, or escalate — do not create a duplicate.`,
                  metadata: {
                    skipped: true,
                    reason: 'duplicate',
                    existingId: exactMatch.id,
                    existingTitle: exactMatch.title,
                  },
                };
              }

              // Fuzzy check: substring containment (catches "Review the contract" vs "Review contract")
              const fuzzyMatch = existingTasks.find((t: any) => {
                // Only OPEN work blocks a new task. A shelved row is a
                // deliberate decision not to do that work, so re-creating it
                // is a new task, not a duplicate.
                if (!isOpenTask(t)) return false;
                const existingNorm = normalizeTitle(t.title);
                // `normalizeTitle` is not guaranteed to hand back a string (a row
                // with a missing title can slip through it), and the containment
                // test below then threw `…includes is not a function` — which
                // aborted the whole create. Guarding here keeps a malformed row
                // from blocking every future task creation.
                if (typeof existingNorm !== 'string') return false;
                if (existingNorm.length < 4 || newNorm.length < 4) return false;
                const shorter = existingNorm.length < newNorm.length ? existingNorm : newNorm;
                const longer = existingNorm.length < newNorm.length ? newNorm : existingNorm;
                return longer.includes(shorter) && shorter.length >= longer.length * 0.7;
              });

              if (fuzzyMatch) {
                console.warn(
                  `[ToolExecutor] Similar task blocked: "${taskData.title}" ≈ "${fuzzyMatch.title}" (ID: ${fuzzyMatch.id})`
                );
                return {
                  content: `Blocked: a very similar task "${fuzzyMatch.title}" already exists (id: ${fuzzyMatch.id}, status: ${fuzzyMatch.status}). Use update_task with id="${fuzzyMatch.id}" to modify the existing task — do not create a duplicate.`,
                  metadata: {
                    skipped: true,
                    reason: 'similar_exists',
                    existingId: fuzzyMatch.id,
                    existingTitle: fuzzyMatch.title,
                  },
                };
              }
            }
          } catch (dupCheckErr) {
            console.warn('[ToolExecutor] Duplicate check failed (non-blocking):', dupCheckErr);
            // Continue with creation — don't block on check failure
          }

          if (proposalBound) {
            // Trusted internal fields ride INSIDE the same task payload; the
            // Rust command reads them, and the model's copies were stripped above.
            taskData.proposalId = proposalApplicationId;
            taskData.proposalClaimToken = proposalClaimToken;
            taskData.proposalExpectedLifecycle = String(context?.proposalExpectedLifecycle);
            taskData.proposalExpectedProjectStatus = String(
              context?.proposalExpectedProjectStatus
            );
            taskData.proposalExpectedLifecycleChangedAt =
              context?.proposalExpectedLifecycleChangedAt ?? null;
            taskData.proposalAuthorityCanApplyMutation = true;
          }
          result = await tauriAdapter.invoke<any>('task:create', taskData);
          if (!result) return { content: 'Error: Failed to create task.' };

          if (proposalBound) {
            // The task row and its receipt are the durable truth. A UI or
            // telemetry failure after the commit must not turn a committed
            // create into "not applied" — the apply reads the outcome by link.
            try {
              emitDataChanged({ type: 'task', action: 'create', id: result.id, projectId: taskData.projectId }, { origin: 'atlas' });
              recordCreatedTo('task', result.id, result.title);
              if (context?.aiSource) recordAiCreation('task', result.id, result.title, context.aiSource);
              eventBus.emit('task:created', { task: result }, taskData.projectId);
            } catch (sideEffectError) {
              appWarn('[ToolExecutor]', 'Post-commit meeting-task side effect failed (non-fatal)', {
                taskId: result.id,
                error: String(sideEffectError),
              });
            }
          } else {
            // Emit change event for UI refresh
            emitDataChanged({ type: 'task', action: 'create', id: result.id, projectId: taskData.projectId }, { origin: 'atlas' });
            // The next turn must be able to address the row it just made.
            recordCreatedTo('task', result.id, result.title);
            if (context?.aiSource) recordAiCreation('task', result.id, result.title, context.aiSource);

            // Emit to event bus for AI agents
            eventBus.emit('task:created', { task: result }, taskData.projectId);
          }

          const dueDateStr = taskData.dueDate
            ? ` due ${formatDate(taskData.dueDate)}`
            : '';
          // Say everything the row actually carries — the confirmation is the
          // user's only read-back, and omitting the owner is how a partial
          // write could still read as a complete one.
          const assigneeStr = taskData.assignee ? `, owner ${String(taskData.assignee)}` : '';
          return {
            content: `Task "${result.title}" created${dueDateStr}${assigneeStr}${taskData.priority && taskData.priority !== 'medium' ? ` [${taskData.priority}]` : ''}.`,
            // The row it made — so a composite caller (create_artifact_tasks) can
            // record provenance by identity rather than by title.
            metadata: { createdId: result.id },
          };
        }

        case 'list_projects': {
          // The advertised `status` filter was IGNORED — every call returned the
          // whole portfolio, so "show me the active projects" was answered with
          // archived and closed ones mixed in. It is honoured now, and a
          // `lifecycle` filter is offered alongside it because the two axes are
          // independent: `status` is the milestone, `lifecycle` is whether Atlas
          // may manage the project at all.
          //
          // Every row states its lifecycle, so the model can TELL a frozen or
          // closed project without asking — and without assuming that an
          // unfiltered list means "all manageable".
          const { status: lpStatus, lifecycle: lpLifecycle } = toolCall.args ?? {};
          let lpRows: any[] = ((await tauriAdapter.invoke<any>('project:list', undefined)) || []).slice();

          // An unrecognised lifecycle value is diagnosed here as well as at the
          // write gate: a typo in the column is otherwise invisible — the
          // project simply stops being managed — and the portfolio listing is
          // where a user or the model would look. Deduped per row per session.
          reportLifecycleDiagnostics(lpRows);

          const lpRequested = [
            lpStatus ? `status=${lpStatus}` : null,
            lpLifecycle ? `lifecycle=${lpLifecycle}` : null,
          ].filter(Boolean);

          if (lpStatus) {
            const wanted = String(lpStatus).trim().toLowerCase().replace(/-/g, '_');
            lpRows = lpRows.filter(
              (p) => String(p.status ?? '').trim().toLowerCase().replace(/-/g, '_') === wanted,
            );
          }
          if (lpLifecycle) {
            // Normalised through the ONE vocabulary, so `Frozen` and `frozen`
            // and an unrecognised word all behave the way the rest of the app
            // behaves — an unknown lifecycle filters as `unknown` (and is never
            // manageable), never as a silent empty list.
            const wanted = String(lpLifecycle).trim().toLowerCase();
            lpRows = lpRows.filter((p) => {
              if (wanted === 'manageable') return isManageableProject(p);
              return lifecycleOf(p) === wanted;
            });
          }

          if (lpRows.length === 0) {
            return {
              content: lpRequested.length
                ? `No projects match ${lpRequested.join(', ')}.`
                : 'No projects found in the system.',
            };
          }

          recordListingTo('project', lpRows.map((p: any) => ({ id: p.id, label: p.name, projectId: p.id })));
          const lpLines = lpRows.map((p: any) => {
            const state = lifecycleOf(p);
            // Only a NON-active lifecycle is labelled, and the label says what
            // it MEANS for Atlas — a bare "frozen" does not tell the model that
            // writes to it will be refused.
            const lifecycleNote =
              state === 'active'
                ? isTerminalProjectStatus(p.status)
                  ? ' [Atlas does NOT manage: finished]'
                  : ''
                : ` [Atlas does NOT manage: ${state === 'unknown' ? 'unrecognised lifecycle value' : state}]`;
            const nr = p.projectNr ? ` (nr. ${p.projectNr})` : '';
            return `- ${p.name}${nr} — status: ${p.status ?? 'unknown'}${lifecycleNote} (ID: ${p.id})`;
          });
          return {
            content:
              `Found ${lpRows.length} project(s)${
                lpRequested.length ? ` matching ${lpRequested.join(', ')}` : ''
              }:\n${lpLines.join('\n')}` +
              `\nProjects marked "Atlas does NOT manage" remain readable — you may answer questions about them — ` +
              `but you cannot change their state, and they are not part of what needs attention.`,
          };
        }


        case 'list_notes': {
          const { projectId, limit } = toolCall.args;
          const params: any = {};
          // Resolve a project NAME as well as an id, and default to the
          // conversation's project. `note:list` compares the raw column, so a
          // name used to return zero rows while the app held the rows.
          //
          // A supplied reference MUST resolve, exactly like `list_tasks`: the
          // old lenient path degraded an unknown/ambiguous name to "no project"
          // and then listed EVERY project's notes. A read that names a project
          // reads that project or nothing.
          const noteScope = noteReadScope(context);
          if (!noteScope.ok) {
            return {
              content: noteScope.content,
              metadata: {
                notApplied: true,
                outcomeCode: noteScope.code,
                ...(noteScope.candidates ? { projectCandidates: noteScope.candidates } : {}),
              },
            };
          }
          let noteProjectId: string | null = noteScope.id;
          if (projectId) {
            const resolved = await resolveProjectReferenceStrict(projectId, 'notes');
            if (!resolved.ok) {
              return {
                content: resolved.content,
                metadata: {
                  notApplied: true,
                  outcomeCode: resolved.code,
                  ...(resolved.candidates ? { projectCandidates: resolved.candidates } : {}),
                },
              };
            }
            if (noteScope.trusted && noteScope.id && resolved.id !== noteScope.id) {
              return {
                content:
                  `The request names project "${resolved.name}", but this turn is scoped to a different ` +
                  'project, so I did not read any notes. This is NOT a zero result. Nothing was changed.',
                metadata: { notApplied: true, outcomeCode: 'PROJECT_SCOPE_CONFLICT' },
              };
            }
            noteProjectId = resolved.id;
          }
          if (noteProjectId) params.projectId = noteProjectId;
          if (limit) params.limit = limit;
          const notes = (await tauriAdapter.invoke<any>('note:list', params)) || [];
          if (notes.length === 0) return { content: 'No notes found.' };
          const noteLines = notes
            .slice(0, 20)
            .map((n: any) => {
              // A title alone cannot answer "what was decided?". The note body
              // is the record; show a bounded, encoded excerpt so Atlas can
              // retrieve and cite it without a second tool (and without being
              // able to forge context structure with a note's own text).
              const body = String(n.plainText || n.content || '').replace(/\s+/g, ' ').trim();
              const excerpt = body ? ` — ${enc(body, 260)}` : '';
              return `- [${n.id}] ${enc(n.title, 200)}${n.projectId ? ` (project: ${n.projectId})` : ''}${n.updatedAt ? ` — ${formatDate(n.updatedAt)}` : ''}${excerpt}`;
            })
            .join('\n');
          return { content: `Found ${notes.length} note(s):\n${noteLines}` };
        }

        case 'update_note': {
          const { _noteTitle, targetName: noteTargetName, ...rawUpdateArgs } = toolCall.args;
          // eslint-disable-next-line prefer-const -- `id` is reassigned below by the title lookup
          let { id, ...updateData } = rawUpdateArgs;
          // This was the last write in the app still resolving by guess. It
          // took the first substring hit —
          //   allNotes.find(n => n.title.includes(_noteTitle))
          // — with no ambiguity check at all, so "Fundargerð" silently wrote to
          // whichever of eleven meeting notes came back first. That is the exact
          // shape `targetResolution.ts` was built to end after the Ölgerðin
          // incident; it was ended everywhere except here, because this handler
          // predates the module and nothing pointed at it.
          {
            const { reference, usedTitleAsLookup } = pickUpdateReference({
              id,
              targetName: noteTargetName ?? _noteTitle,
              title: updateData.title,
            });
            // A title used to FIND the note must not also rename it.
            if (usedTitleAsLookup) delete updateData.title;

            const allNotes = (await tauriAdapter.invoke<any[]>('note:list', {})) || [];
            const target = resolveWriteTarget(allNotes, reference, (n: any) => n.title, 'note');
            if (target.kind !== 'resolved') {
              return { content: target.message, metadata: { notApplied: true } };
            }
            id = target.entity.id;
            console.log(
              `[ToolExecutor] update_note → "${(target.entity as any).title}" (${id}) via ${target.matchedOn}`
            );
          }
          // Capture previous state for undo support
          const prevNoteState = await this.fetchPreviousState('note', id);
          result = await tauriAdapter.invoke<any>('note:update', { id, data: updateData });
          if (!result) return { content: `Failed to update note: Note not found` };
          emitDataChanged({ type: 'note', action: 'update', id: result.id });

          // Phase 6B: Fire-and-forget embedding update for the updated note
          tauriAdapter.invoke('note:updateEmbedding', result.id).catch((e) => {
            console.warn('[ToolExecutor] Note embedding update failed (non-blocking):', e);
          });
          return {
            content: `Successfully updated note: ${result.title} (ID: ${result.id})`,
            previousState: prevNoteState,
          };
        }

        case 'create_note': {
          const { _projectName, ...noteData } = toolCall.args;
          if (noteData.title)
            noteData.title = recoverTitle(noteData.title, context?.rawUserMessage);

          // Same fix as create_task: this used to fall back to "the most
          // recently updated project" rather than the ACTIVE one — see
          // resolveTargetProject's own comment for the live incident.
          const noteProjRes = await resolveTargetProject(
            { projectId: noteData.projectId, _projectName },
            context
          );
          if (noteProjRes.kind !== 'resolved') return projectResolutionError(noteProjRes);
          noteData.projectId = noteProjRes.id;

          // Infer content from raw user message when model omits it
          if (!noteData.content && context?.rawUserMessage) {
            const titleStr = noteData.title as string;
            const rawMsg = context.rawUserMessage;
            const titleIdx = rawMsg.toLowerCase().indexOf(titleStr.toLowerCase());
            if (titleIdx !== -1) {
              const afterTitle = rawMsg
                .slice(titleIdx + titleStr.length)
                .replace(/^[.!?,\s]+/, '')
                .trim();
              if (afterTitle.length > 5) {
                noteData.content = afterTitle;
              }
            }
          }

          // ── Note title dedup ─────────────────────────────────────────────
          // Prevent creating a note when one with a similar title already exists
          // in the same project within the last 7 days.
          try {
            const existingNotes = await tauriAdapter.invoke<any[]>('note:list', {
              projectId: noteData.projectId,
            });
            if (existingNotes && existingNotes.length > 0 && noteData.title) {
              const sevenDaysAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
              const normalizeNoteTitle = (s: string) =>
                s.toLowerCase().replace(/[^a-z0-9À-ɏ]/g, '').trim();
              const newNorm = normalizeNoteTitle(String(noteData.title));

              const recentDuplicate = existingNotes.find((n: any) => {
                const nDate = new Date(n.updatedAt ?? n.createdAt ?? 0).getTime();
                if (nDate < sevenDaysAgo) return false;
                const existingNorm = normalizeNoteTitle(n.title || '');
                if (existingNorm.length < 4 || newNorm.length < 4) return false;
                if (existingNorm === newNorm) return true;
                const shorter = existingNorm.length < newNorm.length ? existingNorm : newNorm;
                const longer  = existingNorm.length < newNorm.length ? newNorm : existingNorm;
                return longer.includes(shorter) && shorter.length >= longer.length * 0.7;
              });

              if (recentDuplicate) {
                console.warn(
                  `[ToolExecutor] Duplicate note blocked: "${noteData.title}" ≈ "${recentDuplicate.title}" (ID: ${recentDuplicate.id})`
                );
                return {
                  content: `Blocked: a similar note "${recentDuplicate.title}" was already created recently (id: ${recentDuplicate.id}). Update the existing note instead of creating a duplicate.`,
                  metadata: { skipped: true, reason: 'duplicate_note', existingId: recentDuplicate.id },
                };
              }
            }
          } catch (noteDupErr) {
            console.warn('[ToolExecutor] Note duplicate check failed (non-blocking):', noteDupErr);
          }

          result = await tauriAdapter.invoke<any>('note:create', noteData);
          if (!result) return { content: 'Error: Failed to create note.' };

          emitDataChanged({ type: 'note', action: 'create', id: result.id, projectId: noteData.projectId as string });
          recordCreatedTo('note', result.id, result.title);
          if (context?.aiSource) recordAiCreation('note', result.id, result.title, context.aiSource);

          // Phase 6B: Fire-and-forget embedding update for the new note
          tauriAdapter.invoke('note:updateEmbedding', result.id).catch((e) => {
            console.warn('[ToolExecutor] Note embedding update failed (non-blocking):', e);
          });

          // Emit to event bus for AI agents
          eventBus.emit('note:created', { note: result }, noteData.projectId as string);

          // V-10 containment: this handler used to schedule
          // `processMeetingNoteWithAI` 45-60 s after a meeting-style note. That
          // deferred callback ran outside every executor gate and wrote
          // model-derived decisions/actions into `decisionsActions` and
          // `projectState` with no approval, evidence, lifecycle re-read,
          // cancellation or read-back. Note creation persists only the note
          // now. Any future meeting feature must go through the proposal and
          // approval design, never a timer here.

          // Show success notification
          toast.success('Note created', `${result.title} has been saved`);

          return { content: `Note "${result.title}" saved.` };
        }

        case 'create_event': {
          // Provider occurrence identity is APPLICATION-supplied only. The
          // calendar sync writes through the canonical `event_create` command
          // with a verified occurrence key; a model-authored create must never
          // be able to assert one, so the argument is removed before the payload
          // reaches Rust. Manual event creation (no identity) is unchanged.
          const { _projectName, agenda, ...eventData } = toolCall.args;
          // BOTH identity fields, not just one: `outlook_entry_id` is raw
          // provenance and `outlook_occurrence_key` is the verified occurrence
          // identity the partial UNIQUE index enforces. A model-authored event
          // may assert neither.
          delete (eventData as Record<string, unknown>).outlookEntryId;
          delete (eventData as Record<string, unknown>).outlookOccurrenceKey;
          if (eventData.title)
            eventData.title = recoverTitle(eventData.title, context?.rawUserMessage);

          // An agenda is what makes a booked meeting useful rather than a
          // placeholder — "meeting with Jón" says nothing about why. Fold it
          // into the description so it travels with the event everywhere.
          if (agenda && String(agenda).trim()) {
            const existing = String(eventData.description ?? '').trim();
            eventData.description = existing
              ? `${existing}\n\nAGENDA\n${String(agenda).trim()}`
              : `AGENDA\n${String(agenda).trim()}`;
          }

          // A model may not invent the date of a scheduled meeting (P2-2A/2B). A
          // date supplied on a user turn that names no date is the model's
          // choice, not the user's — ask instead of booking it.
          if (
            eventData.startDate &&
            provenanceForDateArgument(context?.rawUserMessage, eventData.startDate) === 'MODEL_INFERRED'
          ) {
            return {
              content:
                'I need the date for that meeting before I can schedule it — tell me the day (e.g. "næsta mánudag" or "12. október") and I will book it.',
              metadata: { notApplied: true },
            };
          }

          // If startDate contains a time component (like "2026-03-30T16:00:00"), extract it to startTime
          if (
            eventData.startDate &&
            typeof eventData.startDate === 'string' &&
            eventData.startDate.includes('T')
          ) {
            const dt = new Date(eventData.startDate);
            if (!isNaN(dt.getTime())) {
              const hours = dt.getHours().toString().padStart(2, '0');
              const mins = dt.getMinutes().toString().padStart(2, '0');
              eventData.startTime = `${hours}:${mins}`;
              // Keep only the date part
              eventData.startDate = eventData.startDate.split('T')[0];
            }
          }
          // Same for endDate
          if (
            eventData.endDate &&
            typeof eventData.endDate === 'string' &&
            eventData.endDate.includes('T')
          ) {
            const dt = new Date(eventData.endDate);
            if (!isNaN(dt.getTime())) {
              const hours = dt.getHours().toString().padStart(2, '0');
              const mins = dt.getMinutes().toString().padStart(2, '0');
              eventData.endTime = `${hours}:${mins}`;
              eventData.endDate = eventData.endDate.split('T')[0];
            }
          }

          // Same fix as create_task: this used to fall back to "the most
          // recently updated project" rather than the ACTIVE one — see
          // resolveTargetProject's own comment for the live incident.
          const eventProjRes = await resolveTargetProject(
            { projectId: eventData.projectId, _projectName },
            context
          );
          if (eventProjRes.kind !== 'resolved') return projectResolutionError(eventProjRes);
          eventData.projectId = eventProjRes.id;

          // P1 — the calendar watcher's Outlook matches are RECOMMENDATIONS.
          // This handler cannot carry provider occurrence identity (the argument
          // is stripped above), so an event created from a watcher match would be
          // identity-less and the NEXT calendar sync would create a duplicate.
          // The refusal is enforced HERE, at execution time, because prompt
          // wording is not an authorization boundary. It is scoped to the
          // autonomous loop and to a live recommendation, so a genuine manual
          // event request is unaffected.
          if (context?.aiSource === 'autonomous_agent') {
            const recommendationRefusal = await refuseEventCreateForCalendarRecommendation(
              String(eventData.projectId)
            );
            if (recommendationRefusal) return recommendationRefusal;
          }

          // If model provided a full ISO8601 datetime in startTime (old format), extract startDate+startTime
          if (eventData.startTime && !eventData.startDate) {
            const dt = new Date(String(eventData.startTime));
            if (!isNaN(dt.getTime())) {
              eventData.startDate = dt.toISOString().split('T')[0];
              eventData.startTime = `${dt.getHours().toString().padStart(2, '0')}:${dt.getMinutes().toString().padStart(2, '0')}`;
            }
          }
          if (eventData.endTime && !eventData.endDate) {
            const dt = new Date(String(eventData.endTime));
            if (!isNaN(dt.getTime())) {
              eventData.endDate = dt.toISOString().split('T')[0];
              eventData.endTime = `${dt.getHours().toString().padStart(2, '0')}:${dt.getMinutes().toString().padStart(2, '0')}`;
            }
          }

          // Track if endDate was originally provided (before any processing)
          const endDateWasProvided = !!eventData.endDate;

          // Default startTime to 09:00 if not provided (per EVENT TIME RULES)
          if (!eventData.startTime) {
            eventData.startTime = '09:00';
          }
          if (!eventData.endTime && eventData.endDate) {
            // Default endTime to startTime + 1hr
            const [sh, sm] = String(eventData.startTime || '09:00')
              .split(':')
              .map(Number);
            const endH = (sh + 1) % 24;
            eventData.endTime = `${String(endH).padStart(2, '0')}:${String(sm || 0).padStart(2, '0')}`;
          }

          // Normalize dates (using AI if needed) - use midnight (not end-of-day) so time override works cleanly
          console.log(
            '[ToolExecutor] Before parseNaturalLanguageDate - startDate:',
            eventData.startDate,
            'startTime:',
            eventData.startTime
          );
          if (eventData.startDate)
            eventData.startDate = await parseNaturalLanguageDate(
              String(eventData.startDate),
              false
            );
          if (eventData.endDate)
            eventData.endDate = await parseNaturalLanguageDate(String(eventData.endDate), false);
          else if (!eventData.endDate) eventData.endDate = eventData.startDate;
          console.log(
            '[ToolExecutor] After parseNaturalLanguageDate - startDate:',
            eventData.startDate,
            'startTime:',
            eventData.startTime
          );

          // Combine dates with times → produce i64 timestamps for Rust
          // startDate = full timestamp, startTime = HH:MM string for Rust
          console.log(
            '[ToolExecutor] Before combine - startDate:',
            eventData.startDate,
            'startTime:',
            eventData.startTime
          );
          if (eventData.startDate && eventData.startTime) {
            try {
              const startDateObj = new Date(eventData.startDate);
              const timeStr = String(eventData.startTime);
              if (timeStr.includes(':')) {
                const [h, m] = timeStr.split(':').map(Number);
                if (!isNaN(h) && !isNaN(m) && h >= 0 && h <= 23 && m >= 0 && m <= 59) {
                  startDateObj.setHours(h, m, 0, 0);
                  if (!isNaN(startDateObj.getTime())) {
                    eventData.startDate = startDateObj.getTime();
                    // Keep startTime as HH:MM string for Rust to parse correctly
                    console.log(
                      '[ToolExecutor] Combined start:',
                      new Date(eventData.startDate).toISOString(),
                      'startTime:',
                      eventData.startTime
                    );
                  }
                }
              }
            } catch (e) {
              console.error('Failed to parse start date/time:', e);
            }
          }

          if (eventData.endDate && eventData.endTime) {
            try {
              const endDateObj = new Date(eventData.endDate);
              const timeStr = String(eventData.endTime);
              if (timeStr.includes(':')) {
                const [h, m] = timeStr.split(':').map(Number);
                if (!isNaN(h) && !isNaN(m) && h >= 0 && h <= 23 && m >= 0 && m <= 59) {
                  endDateObj.setHours(h, m, 0, 0);
                  if (!isNaN(endDateObj.getTime())) {
                    eventData.endDate = endDateObj.getTime();
                    // Keep endTime as HH:MM string for Rust to parse correctly
                  }
                }
              }
            } catch (e) {
              console.error('Failed to parse end date/time:', e);
            }
          }

          // If endTime was not provided but startTime was AND endDate was not provided, set endDate to 1 hour after startDate
          // Note: Only apply this default if endDate wasn't explicitly provided (either as timestamp or string)
          if (
            typeof eventData.startDate === 'number' &&
            !eventData.endTime &&
            !endDateWasProvided
          ) {
            const endDate = new Date(eventData.startDate);
            endDate.setHours(endDate.getHours() + 1);
            eventData.endDate = endDate.getTime();
            // Derive endTime from the +1hr end date so Rust stores correct minutes
            eventData.endTime = `${String(endDate.getHours()).padStart(2, '0')}:${String(endDate.getMinutes()).padStart(2, '0')}`;
          }

          console.log('[ToolExecutor] create_event final eventData:', JSON.stringify(eventData));
          result = await tauriAdapter.invoke<CalendarEvent>('event_create', eventData);
          if (!result) return { content: 'Error: Failed to schedule event.' };
          emitDataChanged({ type: 'event', action: 'create', id: result.id, projectId: eventData.projectId as string });
          recordCreatedTo('event', result.id, result.title);
          if (context?.aiSource) recordAiCreation('event', result.id, result.title, context.aiSource);
          const startMins = result.startTime;
          const startTimeStr = `${String(Math.floor(startMins / 60)).padStart(2, '0')}:${String(startMins % 60).padStart(2, '0')}`;
          const endMins = result.endTime;
          const endTimeStr = `${String(Math.floor(endMins / 60)).padStart(2, '0')}:${String(endMins % 60).padStart(2, '0')}`;
          return {
            // Read back what was actually written, including who is on it —
            // a meeting booked "with Jon" that saved no attendee should not be
            // confirmed as though it did.
            content:
              `Event "${result.title}" scheduled for ${formatDate(result.startDate)} at ${startTimeStr}–${endTimeStr}` +
              (result.attendees && result.attendees.length ? ` with ${result.attendees.join(", ")}` : '') +
              (result.location ? ` at ${result.location}` : '') +
              ` (ID: ${result.id}).`,
          };
        }

        case 'analyze_file': {
          const { filePaths, query } = toolCall.args;
          const userQuery = query || 'Summarize these documents';

          // 1. Retrieve context
          let ragResult;

          if (filePaths && Array.isArray(filePaths) && filePaths.length > 0) {
            // Specific files requested
            ragResult = await ragService.query({
              query: userQuery,
              sources: filePaths,
              maxResults: 20,
            });
          } else {
            // General search across the CURRENT PROJECT's documents only. Stage 6
            // (Phase 6): with no project in execution context this is no longer a
            // cross-project search — the scope resolver fails closed.
            ragResult = await ragService.query({
              query: userQuery,
              maxResults: 15,
              projectId: context?.projectId || undefined,
            });
          }

          if (!ragResult.success || !ragResult.context || !ragResult.context.contextText) {
            return { content: `Could not find relevant content to analyze. Query: "${userQuery}"` };
          }

          // 2. Analyze with LLM
          const systemPrompt = `${buildAtlasAgentPrompt('You are answering a question from the source files provided below.')}
          Analyze the provided context from the user's files and answer their query.
          
          ${filePaths ? `Files: ${filePaths.join(', ')}` : 'Source: Knowledge Base'}
          
          ## Rules
          1. Answer ONLY based on the context provided.
          2. If the context is insufficient, state what is missing.
          3. Be comprehensive and detailed.
          4. Use markdown for formatting (bullet points, headers).
          `;

          const userPrompt = `Context:\n${ragResult.context.contextText}\n\nQuery: ${userQuery}`;

          try {
            // Use the heavy model for analysis if available, otherwise default
            const result = await ollamaService.executeChatRequest(userPrompt, systemPrompt);
            return { content: result.content };
          } catch (e) {
            return {
              content: `Error analyzing files: ${e instanceof Error ? e.message : String(e)}`,
            };
          }
        }

        case 'update_task': {
          // eslint-disable-next-line prefer-const
          let { id: taskId, targetName, _needsTaskLookup, ...taskData } = toolCall.args;
          let titleBeforeWrite: string | undefined;
          let taskResolution: RegisterTargetResolution | undefined;

          // Resolve which row this writes to. Previously, an unresolvable
          // reference fell back to "the most recently updated task" — so a batch
          // of title-only updates wrote every change to the same row (each write
          // making that row the most recent) while reporting success under the
          // requested names. Writes now resolve positively or refuse.
          {
            const picked = pickUpdateReference({
              id: taskId,
              targetName,
              title: taskData.title,
            });
            let { reference } = picked;
            const { usedTitleAsLookup } = picked;

            // Stage 2 — "update this task" with no target named: use the object
            // the app grounded from application state (an open/selected task).
            // Resolved against the live rows below, so a deleted task refuses.
            // If the USER named a task this turn (by reference or title), the
            // fallback does NOT fire — the named row is authoritative.
            const namedTasks = (context?.namedTargets ?? []).filter((n) => n.kind === 'task');
            let taskResolutionSource: 'explicit' | 'current_object' = 'explicit';
            if (!reference && namedTasks.length === 0) {
              const grounded = context?.groundedObjects?.find((g) => g.kind === 'task');
              if (grounded?.id) {
                reference = grounded.id;
                taskResolutionSource = 'current_object';
              }
            }

            // A title used to FIND the row must not also be applied as a rename.
            if (usedTitleAsLookup) delete taskData.title;

            const allTasks = (await tauriAdapter.invoke<Task[]>('task:list', {})) || [];

            // Scope to the named project when one is given — two projects can
            // easily both hold a task called "Ástandsmat", and the right answer
            // is to narrow the search, not to pick one at random.
            //
            // FINAL_READINESS_AUDIT.md P1: this used to be a bare first-match
            // substring find with no ambiguity check — the identical bug shape
            // as `resolveProjectRef`, hand-inlined here instead of shared.
            // F-1c: it also picked `projectId` over `_projectName` outright
            // whenever both were present, never checking the two agreed.
            // `scopeTasksToNamedProject` now shares `matchProjectIdentity` with
            // every other project-scoped write, so an id and a name given
            // together must resolve to the SAME project or the whole update
            // refuses — and a project that was named but does not resolve
            // (ambiguous, unknown, or self-contradicting) refuses instead of
            // silently widening or narrowing the search.
            const scopeRes = await scopeTasksToNamedProject(allTasks, toolCall.args as Record<string, unknown>, context);
            if (!scopeRes.ok) return { content: scopeRes.message, metadata: { notApplied: true } };
            const candidates = scopeRes.tasks;
            const hasExplicitProjectRef =
              (typeof toolCall.args.projectId === 'string' && toolCall.args.projectId.trim() !== '') ||
              (typeof toolCall.args._projectName === 'string' && toolCall.args._projectName.trim() !== '');

            let target = resolveWriteTarget(
              candidates,
              reference,
              (t: any) => t.title,
              'task'
            );
            // No explicit project named, but the same title is ambiguous
            // across projects, and there IS an active one on screen: narrow to
            // it. Only ever reduces an existing ambiguity — never hides a
            // match a plain search would have found.
            if (target.kind === 'ambiguous' && !hasExplicitProjectRef && context?.projectId) {
              const inActive = target.candidates.filter(
                (t: any) => t.projectId === context.projectId
              );
              if (inActive.length === 1) {
                target = { kind: 'resolved', entity: inActive[0], matchedOn: 'exact' };
              }
            }
            if (target.kind !== 'resolved') {
              taskResolution =
                target.kind === 'ambiguous'
                  ? {
                      status: 'ambiguous',
                      kind: 'task',
                      resolutionSource: taskResolutionSource,
                      candidates: target.candidates.slice(0, 25).map((t: any) => ({
                        id: t.id,
                        label: t.title,
                      })),
                    }
                  : { status: 'not_found', kind: 'task', resolutionSource: taskResolutionSource };
              return {
                content: target.message,
                metadata: { notApplied: true, ...targetResolutionMeta(taskResolution) },
              };
            }
            taskId = target.entity.id;
            taskResolution = {
              status: 'resolved',
              kind: 'task',
              id: taskId,
              projectId: (target.entity as any).projectId,
              resolutionSource: taskResolutionSource,
            };

            // A user-named task is never silently replaced: when the turn named
            // a task (by reference or title), this write must land on it.
            if (namedTasks.length > 0 && !namedTasks.some((n) => n.id === taskId)) {
              const named = namedTasks.map((n) => n.label || n.id).join('", "');
              console.log(
                `[ToolExecutor] BLOCKED update_task: resolves to "${(target.entity as any).title}" but the request named "${named}"`
              );
              return {
                content:
                  `The request named "${named}", but this call resolves to "${(target.entity as any).title}". ` +
                  'Nothing was changed. Tell me which task you mean — or name the task exactly as the request did.',
                metadata: { notApplied: true, ...targetResolutionMeta(taskResolution) },
              };
            }

            titleBeforeWrite = (target.entity as any).title;
            console.log(
              `[ToolExecutor] update_task → "${(target.entity as any).title}" (${taskId}) via ${target.matchedOn}`
            );
          }

          // P2-2A/2B (1B) — a model may not silently change a canonical field
          // the user never named on an UPDATE turn. Dates, owner, status and
          // priority are dropped when the user's own words do not support them,
          // BEFORE any normalization, so a later default cannot resurrect them.
          const taskUpdMsg = context?.rawUserMessage;
          if (taskUpdMsg) {
            dropModelInferredFields(
              taskData,
              {
                dueDate: 'date',
                startDate: 'date',
                assignee: 'person',
                status: 'status',
                priority: 'priority',
              },
              taskUpdMsg
            );
          }

          // Normalize dates (using AI if needed)
          if (taskData.dueDate) taskData.dueDate = await parseNaturalLanguageDate(taskData.dueDate);
          if (taskData.startDate)
            taskData.startDate = await parseNaturalLanguageDate(taskData.startDate);

          // Keep kanbanColumn in sync when status is explicitly updated.
          // Without this, dragging a card in KanbanBoard (status only) diverges from kanbanColumn,
          // causing the task to appear in the wrong column on next load.
          if (taskData.status) {
            taskData.status = normalizeTaskStatus(taskData.status);
            taskData.kanbanColumn = taskData.status;
          }

          // Capture previous state for undo support
          const prevTaskState = await this.fetchPreviousState('task', taskId);

          // An update that changes nothing is not an action. On the live register
          // one task was "updated" fifteen times to a status it already had —
          // each write logged as a success, each emitting a data-changed event
          // that woke the loop again, and the condition that triggered it never
          // cleared. Refuse the write and say so plainly.
          const taskDiff = diffUpdate(prevTaskState, taskData, titleBeforeWrite || (prevTaskState as any)?.title || 'task');
          if (taskDiff.isNoOp) {
            console.log(`[ToolExecutor] update_task → no-op on ${taskId}: ${taskDiff.message}`);
            return {
              content: taskDiff.message,
              metadata: {
                notApplied: true,
                ...(taskResolution ? targetResolutionMeta(taskResolution) : {}),
              },
            };
          }

          result = await tauriAdapter.invoke<any>('task:update', { id: taskId, data: taskData });
          if (!result) return { content: `Error: Task with ID ${taskId} not found.` };

          // Delivery 5 — the bounded before/after this handler already holds
          // (`prevTaskState` is the row read before the write, `result` the row
          // written back) is exactly what the semantic-event derivation needs.
          emitDataChanged(
            { type: 'task', action: 'update', id: taskId, projectId: (result?.projectId as string) ?? (toolCall.args.projectId as string | undefined) },
            {
              origin: 'atlas',
              previous: { status: (prevTaskState as any)?.status, dueDate: (prevTaskState as any)?.dueDate },
              current: { status: result?.status, dueDate: result?.dueDate },
            }
          );

          // Describe what changed, reading back the row that was actually
          // written. The old message echoed the request, so a write to the wrong
          // row still read as a success for the intended one.
          const taskUpdates: string[] = [];
          if (taskData.status) taskUpdates.push(`status ${result.status}`);
          if (taskData.priority) taskUpdates.push(`priority ${result.priority}`);
          // Only a real rename. The model routinely passes the row's own title
          // alongside an id, which made every update report `renamed to "X"` for
          // a title that never changed — noise that reads like a second edit.
          if (taskData.title && result.title !== titleBeforeWrite)
            taskUpdates.push(`renamed to "${result.title}"`);
          if (taskData.description) taskUpdates.push('description updated');
          if (taskData.dueDate) taskUpdates.push(`due ${formatTimestampAsDate(result.dueDate)}`);
          if (taskData.startDate) taskUpdates.push(`starts ${formatTimestampAsDate(result.startDate)}`);
          if (taskData.estimatedHours) taskUpdates.push(`${result.estimatedHours}h estimated`);
          if (taskData.tags) taskUpdates.push(`tags: ${(result.tags || []).join(', ')}`);
          if (taskData.assignee) taskUpdates.push(`owner ${result.assignee}`);

          return {
            content: `Updated "${result.title}"${taskUpdates.length > 0 ? ` — ${taskUpdates.join(', ')}` : ''}.`,
            previousState: prevTaskState,
            metadata: taskResolution ? targetResolutionMeta(taskResolution) : undefined,
          };
        }

        case 'update_project': {
          // POST_READY_BACKLOG.md R-1: this handler's own scope check below
          // only ever fires when `id` is UUID-shaped, so a call that targets
          // a project by NAME alone (or supplies nothing) would otherwise
          // reach `pickUpdateReference` having never consulted the turn's
          // scope at all. Checked unconditionally, first, before any of that
          // branching.
          const scopeBlocked = checkScopeBlocksWrite(context);
          if (scopeBlocked) return scopeBlocked;

          // `targetName` is destructured OUT, never left in the spread: these
          // three handlers build their payload by spreading the remaining args,
          // unlike the seven register updates which whitelist each field — so a
          // lookup alias left in would be written onto the row as data.
          //
          // `let`, not `const`: `projectId` is REASSIGNED below once the row is
          // resolved (`projectId = target.entity.id`). `prefer-const` reports
          // per-variable (on `_needsProjectLookup`/`projectTargetName`/
          // `projectData`, which are never reassigned) and a destructuring
          // declaration cannot be partly const, so the rule is disabled for the
          // declaration rather than splitting a pattern the payload spread
          // depends on.
          /* eslint-disable prefer-const */
          let {
            id: projectId,
            _needsProjectLookup,
            targetName: projectTargetName,
            ...projectData
          } = toolCall.args;
          /* eslint-enable prefer-const */

          // Same rule as update_task: resolve the row positively or refuse.
          // "Most recently updated project" as a fallback meant an unresolved
          // reference silently rewrote whichever project was last touched.
          {
            const projects = (await tauriAdapter.invoke<Project[]>('project:list', undefined)) || [];

            // F-1c: `pickUpdateReference` below picks `id` outright whenever
            // present, so a UUID-shaped id and an EXPLICIT name
            // (targetName/_projectName) given TOGETHER were never checked
            // against each other — the id silently won and the name was
            // discarded. Checked here, before that priority ever applies. A
            // `name` meant as a RENAME is exempt: it is not a second,
            // independent identity claim, and `pickUpdateReference` still
            // owns whether it is a lookup or a rename either way.
            const explicitName =
              (typeof projectTargetName === 'string' && projectTargetName.trim()) ||
              (typeof (toolCall.args as any)._projectName === 'string' &&
                (toolCall.args as any)._projectName.trim()) ||
              '';
            // FINAL_READINESS_AUDIT.md F-30: this pre-check used to fire only
            // when the call ALSO gave an explicit name — so a LONE id (no
            // name at all) skipped it entirely and went straight to
            // `pickUpdateReference`'s id-first priority below with no
            // cross-check against anything. Broadened to run whenever `id`
            // is UUID-shaped, full stop — `updateProjectTrusted` is now
            // always a real `ProjectScopeState` object (never `undefined`),
            // so gating on its mere presence would always be true anyway;
            // `checkScopeBlocksWrite` above has already ruled out
            // ambiguous/unresolved scope by this point, so this call only
            // ever needs to check TRUSTED-scope agreement or a plain
            // non-existent id, exactly as it always did.
            const updateProjectTrusted = resolveProjectScope(context);
            if (typeof projectId === 'string' && looksLikeUuid(projectId.trim())) {
              const identity = matchProjectIdentity(
                projects,
                true,
                projectId.trim(),
                explicitName,
                updateProjectTrusted
              );
              if (identity.kind !== 'resolved') return projectResolutionError(identity);
            }

            const { reference, usedTitleAsLookup } = pickUpdateReference({
              id: projectId,
              targetName: projectTargetName ?? (toolCall.args as any)._projectName,
              name: projectData.name,
            });
            if (usedTitleAsLookup) delete projectData.name;

            const target = resolveWriteTarget(projects, reference, (p: any) => p.name, 'project', 'project');
            if (target.kind !== 'resolved') {
              return { content: target.message, metadata: { notApplied: true } };
            }
            projectId = target.entity.id;
            console.log(
              `[ToolExecutor] update_project → "${(target.entity as any).name}" (${projectId}) via ${target.matchedOn}`
            );
            // v3.79.20 HIGH-1: the resolved container must be covered by the
            // user's own project authority — a model-named project on a
            // project-less turn may not redirect the write.
            const authRefused = projectAuthorityRefusal(context, projectId, projects);
            if (authRefused) return projectResolutionError(authRefused);
          }

          // Lifecycle authority on the RESOLVED project — the container is not
          // exempt. Frozen/Closed/unknown must protect a project's own name,
          // status and description exactly as they protect its registers.
          {
            const lifecycleBlock = await blockMutationForProjectId(projectId);
            if (lifecycleBlock) {
              return { content: lifecycleBlock.content, metadata: lifecycleBlock.metadata };
            }
          }

          // Capture previous state for undo support
          const prevProjectState = await this.fetchPreviousState('project', projectId);

          // run_migrations rewrites on-hold to on_hold on every boot, so the
          // underscore is what a stored row settles on. Normalising here also
          // lets a model say "paused" or "shelved" and land somewhere real.
          if (projectData.status) {
            const resolved = normalizeProjectStatus(projectData.status);
            if (!resolved) return statusRefusal(String(projectData.status), PROJECT_STATUSES, 'project');
            projectData.status = resolved;
          }
          result = await tauriAdapter.invoke<any>('project:update', {
            id: projectId,
            data: projectData,
          });
          if (!result) return { content: `Error: Project with ID ${projectId} not found.` };

          emitDataChanged({ type: 'project', action: 'update', id: projectId });

          // Build a descriptive response
          const updates: string[] = [];
          if (projectData.type) updates.push(`Type: ${projectData.type}`);
          if (projectData.status) updates.push(`Status: ${projectData.status}`);
          if (projectData.name) updates.push(`Name: ${projectData.name}`);

          return {
            content: `Successfully updated project "${result.name}"${updates.length > 0 ? ` (${updates.join(', ')})` : ''}`,
            previousState: prevProjectState,
          };
        }

        case 'update_project_profile': {
          // POST_READY_BACKLOG.md R-1: same reasoning as update_project —
          // checked unconditionally, first, before any id/name branching.
          const scopeBlocked = checkScopeBlocksWrite(context);
          if (scopeBlocked) return scopeBlocked;

          const { id: profileRefId, contractType, clientDisposition, currentPhase, priorityNotes } = toolCall.args as {
            id?: string;
            contractType?: string;
            clientDisposition?: string;
            currentPhase?: string;
            priorityNotes?: string;
          };

          const projects = (await tauriAdapter.invoke<Project[]>('project:list', undefined)) || [];

          // F-1c: an id and an explicit `_projectName` given TOGETHER must
          // agree — checked before `pickUpdateReference`'s own id-first
          // priority would silently discard the name.
          const explicitProfileName =
            typeof (toolCall.args as any)._projectName === 'string'
              ? (toolCall.args as any)._projectName.trim()
              : '';
          // FINAL_READINESS_AUDIT.md F-30: this is the exact tool behind the
          // production incident where a fenced, self-consistent
          // `update_project_profile { id: <Hverfisgata 12> }` — a LONE id,
          // no name at all — overwrote "Hverfisgata 12"'s operating profile
          // for a request that named "Hverfisgata 12 - viðbygging". The
          // pre-check above only ever fired when a name was ALSO given, so a
          // lone id skipped it and went straight to `pickUpdateReference`'s
          // id-first priority with nothing to check it against. Broadened to
          // run whenever `id` is UUID-shaped, full stop — see the identical
          // note in `update_project` above for why the old `|| trusted`
          // disjunct is gone rather than widened.
          const updateProfileTrusted = resolveProjectScope(context);
          if (typeof profileRefId === 'string' && looksLikeUuid(profileRefId.trim())) {
            const identity = matchProjectIdentity(
              projects,
              true,
              profileRefId.trim(),
              explicitProfileName,
              updateProfileTrusted
            );
            if (identity.kind !== 'resolved') return projectResolutionError(identity);
          }

          const { reference } = pickUpdateReference({ id: profileRefId, targetName: (toolCall.args as any)._projectName });
          const target = resolveWriteTarget(projects, reference, (p: any) => p.name, 'project', 'project');
          if (target.kind !== 'resolved') {
            return { content: target.message, metadata: { notApplied: true } };
          }
          const projectId = target.entity.id;

          // v3.79.20 HIGH-1: same authority rule as update_project.
          {
            const authRefused = projectAuthorityRefusal(context, projectId, projects);
            if (authRefused) return projectResolutionError(authRefused);
          }

          // Lifecycle authority on the RESOLVED project (see update_project).
          {
            const lifecycleBlock = await blockMutationForProjectId(projectId);
            if (lifecycleBlock) {
              return { content: lifecycleBlock.content, metadata: lifecycleBlock.metadata };
            }
          }

          const updates = { contractType, clientDisposition, currentPhase, priorityNotes };
          const hasAnyUpdate = Object.values(updates).some((v) => v !== undefined);
          if (!hasAnyUpdate) {
            return {
              content: `No profile fields provided for "${(target.entity as any).name}". Nothing was changed.`,
              metadata: { notApplied: true },
            };
          }

          const current = await tauriAdapter.invoke<any>('project:get', { id: projectId });
          if (!current) return { content: `Error: Project with ID ${projectId} not found.`, metadata: { notApplied: true } };

          const mergedMetadata = mergeProjectProfile(current.metadata, updates, 'atlas');
          const updateResult = await tauriAdapter.invoke<any>('project:update', {
            id: projectId,
            data: { metadata: mergedMetadata },
          });
          if (!updateResult) return { content: `Error: Failed to update project profile.`, metadata: { notApplied: true } };

          emitDataChanged({ type: 'project', action: 'update', id: projectId });

          const savedProfile = getProjectProfile({ metadata: mergedMetadata });
          const summary = savedProfile
            ? [
                savedProfile.contractType && `contract: ${savedProfile.contractType}`,
                savedProfile.clientDisposition && `client: ${savedProfile.clientDisposition}`,
                savedProfile.currentPhase && `phase: ${savedProfile.currentPhase}`,
                savedProfile.priorityNotes && `priority notes: ${savedProfile.priorityNotes}`,
              ].filter(Boolean).join('; ')
            : '';

          return {
            content: `Updated the operating profile for "${(target.entity as any).name}"${summary ? ` (${summary})` : ''}. This will be read into every future planning cycle for this project.`,
          };
        }

        case 'search_notes': {
          const snArgs = (toolCall.args ?? {}) as Record<string, any>;
          const snQuery = String(snArgs.query ?? '').trim();
          if (!snQuery) {
            // An empty LIKE is `%%` — the whole notes table. A search with no
            // query is refused rather than becoming an unbounded portfolio
            // dump that happens to look like a search result.
            return {
              content:
                'Error: "query" must not be empty. I did not search any notes. Nothing was changed.',
              metadata: { notApplied: true, outcomeCode: 'INVALID_ARGUMENT' },
            };
          }

          // The project is resolved BEFORE the query so the filter is applied
          // by the Rust command itself, not only to the returned array. The
          // collector keeps a second row-level lock below.
          const searchScope = noteReadScope(context);
          if (!searchScope.ok) {
            return {
              content: searchScope.content,
              metadata: {
                notApplied: true,
                outcomeCode: searchScope.code,
                ...(searchScope.candidates ? { projectCandidates: searchScope.candidates } : {}),
              },
            };
          }
          let searchProjectId: string | null = searchScope.id;
          if (snArgs.projectId) {
            const resolved = await resolveProjectReferenceStrict(snArgs.projectId, 'notes');
            if (!resolved.ok) {
              return {
                content: resolved.content,
                metadata: {
                  notApplied: true,
                  outcomeCode: resolved.code,
                  ...(resolved.candidates ? { projectCandidates: resolved.candidates } : {}),
                },
              };
            }
            if (searchScope.trusted && searchScope.id && resolved.id !== searchScope.id) {
              return {
                content:
                  `The request names project "${resolved.name}", but this turn is scoped to a different ` +
                  'project, so I did not read any notes. This is NOT a zero result. Nothing was changed.',
                metadata: { notApplied: true, outcomeCode: 'PROJECT_SCOPE_CONFLICT' },
              };
            }
            searchProjectId = resolved.id;
          }

          const searchArgs: Record<string, unknown> = { query: snQuery };
          if (searchProjectId) searchArgs.projectId = searchProjectId;
          let rawNotes = await tauriAdapter.invoke<Note[]>('note:search', searchArgs);
          // `note:search` is a single `%phrase%` LIKE. A PM asks "BREEAM
          // Excellent ákvörðun" while the note says "Ákvörðun: … BREEAM
          // Excellent …"; the contiguous phrase matches nothing, so a saved
          // decision looked absent. Retry a phrase miss as an AND over its
          // meaningful words (bounded), which is what "keyword search" means to
          // the caller. No new command, index or storage.
          if ((!rawNotes || rawNotes.length === 0) && snQuery) {
            const tokens = Array.from(
              new Set(
                snQuery
                  .split(/[^\p{L}\p{N}]+/u)
                  .map((t) => t.trim())
                  .filter((t) => t.length >= 3)
              )
            ).slice(0, 6);
            if (tokens.length > 1) {
              const lists = await Promise.all(
                tokens.map((t) => {
                  const args: Record<string, unknown> = { query: t };
                  if (searchProjectId) args.projectId = searchProjectId;
                  return tauriAdapter.invoke<Note[]>('note:search', args).catch(() => [] as Note[]);
                })
              );
              const first = lists[0] ?? [];
              rawNotes = first.filter((n: any) =>
                lists.every((list) => list.some((x: any) => String(x.id) === String(n.id)))
              );
            }
          }
          if (!rawNotes || rawNotes.length === 0)
            return {
              content: `No notes found for "${snQuery}"${searchProjectId ? ' in this project' : ''}.`,
            };
          // Second lock: `note:search` now filters by project, and this row
          // check means a backend that ever ignored the filter still cannot
          // disclose another project's decision note through this tool.
          const scopedNotes = searchProjectId
            ? rawNotes.filter((n: any) => String(n.projectId ?? n.project_id ?? '') === searchProjectId)
            : rawNotes;
          if (scopedNotes.length === 0) {
            return {
              content: `No notes found for "${snQuery}"${searchProjectId ? ' in this project' : ''}.`,
            };
          }
          const noteLine = (n: any) => {
            const body = String(n.plainText || n.content || '').replace(/\s+/g, ' ').trim();
            const excerpt = body ? ` — ${enc(body, 260)}` : '';
            return `- ${enc(n.title, 200)} (ID: ${n.id})${excerpt}`;
          };
          return {
            content:
              `Found ${scopedNotes.length} note(s):\n` +
              scopedNotes.slice(0, 20).map(noteLine).join('\n'),
          };
        }

        case 'list_events': {
          // The schema advertises YYYY-MM-DD strings; `event_list` takes epoch
          // milliseconds. This conversion is the authoritative boundary — see
          // `coerceDateBoundToEpoch`. The date window is also what makes the
          // result a *range* rather than the whole register, so a bound that
          // came back unparseable is refused, never dropped.
          const leArgs = (toolCall.args ?? {}) as Record<string, any>;
          const leStart = coerceDateBoundToEpoch(leArgs.startDate, false);
          const leEnd = coerceDateBoundToEpoch(leArgs.endDate, true);
          if (leStart === 'invalid' || leEnd === 'invalid') {
            const bad = leStart === 'invalid' ? leArgs.startDate : leArgs.endDate;
            return {
              content: `"${String(bad)}" is not a valid date, so the events were not listed. Nothing was changed.`,
              metadata: { notApplied: true },
            };
          }
          const lePayload: Record<string, any> = {};
          if (typeof leArgs.projectId === 'string' && leArgs.projectId.trim()) {
            lePayload.projectId = leArgs.projectId;
          }
          if (leStart !== undefined) lePayload.startDate = leStart;
          if (leEnd !== undefined) lePayload.endDate = leEnd;
          result = await tauriAdapter.invoke<CalendarEvent[]>('event:list', lePayload);
          if (!result || result.length === 0) return { content: 'No upcoming events found.' };
          return {
            content:
              `Found ${result.length} events:\n` +
              result
                .map((e: any) => `- ${e.title} (${formatDate(e.startDate)})`)
                .join('\n'),
          };
        }

        case 'delete_project':
          return this.runDelete(toolCall.name, toolCall.args, context);

        /**
         * Re-baseline COMPUTED from dependencies rather than chosen by the model.
         * The whole point: "re-sequence the critical path" used to mean the model
         * picking dates that read well next to the titles. Now it means a forward
         * pass over the real predecessor graph.
         */
        case 'reschedule_project':
        case 'check_schedule': {
          const sa = toolCall.args as Record<string, any>;
          // FINAL_READINESS_AUDIT.md P1 reproduction #3: this used the bare,
          // ambiguity-blind `resolveProjectRef` — an ambiguous or even an
          // EXACT-but-not-first-matched `_projectName` silently re-baselined
          // a DIFFERENT project's entire task list while the user was looking
          // at another one, and reported a clean success. `resolveTargetProject`
          // is the same resolver every `create_*` handler already trusts:
          // exact-or-unique name wins, an ambiguous name refuses with the
          // candidate list, and — new here — a call with NO project named at
          // all now falls back to the active project instead of hard-refusing,
          // which is what every other write tool already does.
          const schedProjRes = await resolveTargetProject(sa, context);
          if (schedProjRes.kind !== 'resolved') return projectResolutionError(schedProjRes);
          const schedProjectId = schedProjRes.id;

          const projTasks =
            (await tauriAdapter.invoke<any[]>('task:list', { projectId: schedProjectId })) || [];
          if (projTasks.length === 0)
            return { content: 'That project has no tasks. Nothing was changed.', metadata: { notApplied: true } };

          const schedulable = projTasks.map((t: any) => ({
            id: t.id,
            title: t.title,
            startDate: typeof t.startDate === 'number' ? t.startDate : null,
            dueDate: typeof t.dueDate === 'number' ? t.dueDate : null,
            dependencies: Array.isArray(t.dependencies) ? t.dependencies : [],
            status: t.status,
          }));

          if (toolCall.name === 'check_schedule') {
            const violations = findScheduleViolations(schedulable);
            const nowMs = Date.now();
            const stale = schedulable.filter(
              (t) => isOpenTask(t) && typeof t.dueDate === 'number' && t.dueDate < nowMs
            );
            const linked = schedulable.filter((t) => (t.dependencies?.length ?? 0) > 0).length;
            const parts = [
              `Schedule check — ${schedulable.length} task(s), ${linked} with dependencies set.`,
            ];
            if (violations.length > 0) {
              parts.push(
                `\nStarts before its predecessor finishes (${violations.length}):\n` +
                  violations
                    .slice(0, 15)
                    .map((v) => `  • "${v.title}" starts ${v.overlapDays}d before "${v.blockedByTitle}" ends (id: ${v.id})`)
                    .join('\n')
              );
            }
            if (stale.length > 0) {
              parts.push(
                `\nStill dated in the past (${stale.length}):\n` +
                  stale
                    .slice(0, 15)
                    .map((t) => `  • "${t.title}" — due ${formatTimestampAsDate(t.dueDate)} (id: ${t.id})`)
                    .join('\n')
              );
            }
            if (linked === 0) {
              parts.push(
                `\nNo task has a predecessor set, so a re-baseline would have nothing to compute from. ` +
                  `Set dependencies with update_tasks first — otherwise any new dates are guesswork.`
              );
            }
            if (violations.length === 0 && stale.length === 0) parts.push('\nNo inconsistencies found.');
            return { content: parts.join('\n') };
          }

          if (!sa.startFrom)
            return {
              content: 'Error: startFrom is required (YYYY-MM-DD). Nothing was changed.',
              metadata: { notApplied: true },
            };
          const floor = normalizeDate(String(sa.startFrom), false);
          if (!floor)
            return {
              content: `Error: could not read "${sa.startFrom}" as a date. Nothing was changed.`,
              metadata: { notApplied: true },
            };

          const only = Array.isArray(sa.only) && sa.only.length > 0 ? new Set<string>(sa.only) : undefined;
          const plan = rescheduleFromDependencies(schedulable, floor, only ? { only } : undefined);
          if (plan.kind === 'cycle') return { content: plan.message, metadata: { notApplied: true } };
          if (plan.changes.length === 0)
            return { content: 'Every task already sits where the dependencies put it. Nothing to change.' };

          const lines = plan.changes.map(
            (c) =>
              `  • "${c.title}": ${formatTimestampAsDate(c.fromStart)} → ${formatTimestampAsDate(c.toStart)}` +
              ` … due ${formatTimestampAsDate(c.fromDue)} → ${formatTimestampAsDate(c.toDue)}`
          );

          // Preview is a read: show the chain and write nothing.
          if (sa.preview === true) {
            return {
              content:
                `Computed re-baseline from ${formatTimestampAsDate(floor)} — ${plan.changes.length} task(s) would move:\n` +
                `${lines.join('\n')}\n\nNothing was changed. Say the word and I will apply it.`,
              metadata: { notApplied: true },
            };
          }

          let written = 0;
          const failed: string[] = [];
          for (const c of plan.changes) {
            try {
              await tauriAdapter.invoke<any>('task:update', {
                id: c.id,
                data: { startDate: c.toStart, dueDate: c.toDue },
              });
              written++;
            } catch (e) {
              failed.push(`  ✗ "${c.title}" — ${e instanceof Error ? e.message : String(e)}`);
            }
          }
          if (written > 0) emitDataChanged({ type: 'task', action: 'update', id: '', projectId: schedProjectId });

          return written === 0
            ? {
                content: `Could not write any of the ${plan.changes.length} change(s):\n${failed.join('\n')}\nNothing was changed.`,
                metadata: { notApplied: true },
              }
            : {
                content:
                  `Re-baselined ${written} task(s) from ${formatTimestampAsDate(floor)}, computed from the dependency chain:\n` +
                  `${lines.join('\n')}` +
                  (failed.length ? `\n${failed.length} failed:\n${failed.join('\n')}` : '') +
                  (plan.unchanged.length
                    ? `\n${plan.unchanged.length} task(s) left alone (done, or already correct).`
                    : ''),
              };
        }

        /**
         * Batch re-schedule. A re-baseline is one intent — "move these twelve
         * tasks" — and issuing it as twelve independent update_task calls gave
         * the model twelve independent chances to guess an id, with no shared
         * listing between them. This resolves every row against ONE snapshot and
         * reports each outcome separately: matched rows are written, unmatched
         * rows are refused by name, and the summary says which is which.
         */
        case 'update_tasks': {
          const batchArgs = toolCall.args as Record<string, any>;
          const rawUpdates: any[] = Array.isArray(batchArgs.updates) ? batchArgs.updates : [];
          if (rawUpdates.length === 0) {
            return {
              content: 'Error: `updates` must list at least one task to change.',
              metadata: { notApplied: true },
            };
          }

          // One listing for the whole batch, scoped to the project when named.
          //
          // FINAL_READINESS_AUDIT.md P1: the same bare first-match substring
          // find as update_task's single-row copy, and the same fix — shares
          // `matchProjectIdentity` (via `scopeTasksToNamedProject`) so an exact
          // name can never lose to another project's substring match, and a
          // NAMED-but-unresolvable project refuses the whole batch instead of
          // silently re-baselining every project in the workspace. F-1c: an
          // id and a name given together must now agree, or the whole batch
          // refuses — this used to pick `projectId` outright and never even
          // read `_projectName` when both were present.
          const allBatchTasks = (await tauriAdapter.invoke<Task[]>('task:list', {})) || [];
          const batchScopeRes = await scopeTasksToNamedProject(allBatchTasks, batchArgs, context);
          if (!batchScopeRes.ok) return { content: batchScopeRes.message, metadata: { notApplied: true } };
          const scoped = batchScopeRes.tasks;
          const hasExplicitBatchProjectRef =
            (typeof batchArgs.projectId === 'string' && batchArgs.projectId.trim() !== '') ||
            (typeof batchArgs._projectName === 'string' && batchArgs._projectName.trim() !== '');

          const applied: string[] = [];
          const refused: string[] = [];

          for (const row of rawUpdates) {
            const { id: rowId, targetName: rowTarget, ...rowData } = row ?? {};
            const { reference, usedTitleAsLookup } = pickUpdateReference({
              id: rowId,
              targetName: rowTarget,
              title: rowData.title,
            });
            if (usedTitleAsLookup) delete rowData.title;

            let target = resolveWriteTarget(scoped, reference, (t: any) => t.title, 'task');
            // Same active-project tie-breaker as the single-task path: only
            // narrows an existing cross-project ambiguity for THIS row, never
            // a batch-wide pre-filter that could exclude a row correctly
            // named by id in a different project.
            if (target.kind === 'ambiguous' && !hasExplicitBatchProjectRef && context?.projectId) {
              const inActive = target.candidates.filter(
                (t: any) => t.projectId === context.projectId
              );
              if (inActive.length === 1) {
                target = { kind: 'resolved', entity: inActive[0], matchedOn: 'exact' };
              }
            }
            if (target.kind !== 'resolved') {
              refused.push(`  ✗ ${reference ?? '(no reference given)'} — ${target.kind === 'ambiguous' ? 'ambiguous' : 'no match'}`);
              continue;
            }

            const payload: Record<string, any> = {};
            if (rowData.title) payload.title = rowData.title;
            if (rowData.status) {
              payload.status = normalizeTaskStatus(rowData.status);
              payload.kanbanColumn = payload.status;
            }
            if (rowData.priority) payload.priority = rowData.priority;
            if (rowData.assignee !== undefined) payload.assignee = rowData.assignee;
            // Setting predecessors is what makes a COMPUTED re-baseline possible later.
            if (Array.isArray(rowData.dependencies)) payload.dependencies = rowData.dependencies;
            if (rowData.dueDate) payload.dueDate = await parseNaturalLanguageDate(rowData.dueDate);
            if (rowData.startDate) payload.startDate = await parseNaturalLanguageDate(rowData.startDate);

            if (Object.keys(payload).length === 0) {
              refused.push(`  ✗ "${(target.entity as any).title}" — nothing to change`);
              continue;
            }

            try {
              const written = await tauriAdapter.invoke<any>('task:update', {
                id: target.entity.id,
                data: payload,
              });
              if (!written) {
                refused.push(`  ✗ "${(target.entity as any).title}" — write returned nothing`);
                continue;
              }
              emitDataChanged({ type: 'task', action: 'update', id: target.entity.id });
              // Read the written row back, never the request.
              const bits: string[] = [];
              if (payload.status) bits.push(`status ${written.status}`);
              if (payload.priority) bits.push(`priority ${written.priority}`);
              if (payload.dueDate) bits.push(`due ${formatTimestampAsDate(written.dueDate)}`);
              if (payload.startDate) bits.push(`starts ${formatTimestampAsDate(written.startDate)}`);
              if (payload.title && written.title !== (target.entity as any).title)
                bits.push(`renamed to "${written.title}"`);
              if (payload.assignee !== undefined) bits.push(`owner ${written.assignee}`);
              applied.push(`  ✓ "${written.title}" — ${bits.join(', ')}`);
            } catch (e) {
              refused.push(
                `  ✗ "${(target.entity as any).title}" — ${e instanceof Error ? e.message : String(e)}`
              );
            }
          }

          // Check the work. The user should not be the one who notices that four
          // tasks are still in the past — re-read the scope and say what is left,
          // so an incomplete re-baseline is visible in the same breath as the
          // change that was made.
          let leftover = '';
          if (applied.length > 0) {
            const after = (await tauriAdapter.invoke<Task[]>('task:list', {})) || [];
            const scopeIds = new Set(scoped.map((t: any) => t.id));
            const nowMs = Date.now();
            const stillPast = after.filter(
              (t: any) =>
                scopeIds.has(t.id) &&
                isOpenTask(t) &&
                typeof t.dueDate === 'number' &&
                t.dueDate < nowMs
            );
            if (stillPast.length > 0) {
              leftover =
                `\n\nStill dated in the past (${stillPast.length}) — not covered by this change:\n` +
                stillPast
                  .slice(0, 15)
                  .map((t: any) => `  • "${t.title}" — due ${formatTimestampAsDate(t.dueDate)} (id: ${t.id})`)
                  .join('\n') +
                (stillPast.length > 15 ? `\n  …and ${stillPast.length - 15} more` : '');
            }
          }

          const summary =
            `Re-scheduled ${applied.length} of ${rawUpdates.length} task(s).` +
            (applied.length ? `\n${applied.join('\n')}` : '') +
            (refused.length
              ? `\n${refused.length} not changed:\n${refused.join('\n')}\n` +
                `Call list_tasks and retry those with the exact ids — do NOT guess an id.`
              : '') +
            leftover;

          // Nothing landed → this is a refusal, not a partial success.
          return applied.length === 0
            ? { content: `${summary}\nNothing was changed.`, metadata: { notApplied: true } }
            : { content: summary };
        }

        case 'delete_task':
          return this.runDelete(toolCall.name, toolCall.args, context);

        case 'delete_note':
          return this.runDelete(toolCall.name, toolCall.args, context);

        // ── Cost Estimate Tools ───────────────────────────────────────────────
        case 'save_cost_estimate': {
          const {
            projectId,
            title,
            grandTotal,
            sheetCount,
            rowCount,
            itemCount,
            dataJson,
            notes: estNotes,
            version,
          } = toolCall.args;
          result = await tauriAdapter.invoke<any>('costEstimate:create', {
            projectId,
            title: title || 'Untitled Estimate',
            grandTotal: grandTotal || 0,
            sheetCount: sheetCount || 0,
            rowCount: rowCount || 0,
            itemCount: itemCount || 0,
            dataJson: dataJson || '{}',
            notes: estNotes || '',
            version: version || 1,
          });
          if (!result) return { content: 'Error: Failed to save cost estimate.' };
          emitDataChanged({ type: 'all', action: 'create', id: result.id });
          return {
            content: `Saved cost estimate "${result.title}" (${formatCurrency(result.grandTotal, 'ISK')})`,
          };
        }

        case 'list_artifacts': {
          // The `list_tasks` grounding rule, on the work-product library: an id
          // the caller can act on, a type, a status and the revision — never a
          // title alone.
          const laScope = await artifactProjectScope(toolCall.args, context, 'read');
          if (!laScope.ok) return laScope.result;
          const laProject = laScope.projectId;
          let artifacts: ArtifactSummary[];
          try {
            artifacts = await artifactService.list(laProject);
          } catch (error) {
            // A failed read is a failure, never "no artifacts".
            return {
              content: `The project's documents could not be read (${error instanceof Error ? error.message : String(error)}).`,
              metadata: { notApplied: true },
            };
          }
          if (artifacts.length === 0) {
            return {
              content: laProject
                ? 'No artifacts are recorded for that project yet. Ask me for one — "build me an execution plan" — and I will create it.'
                : 'No artifacts found.',
            };
          }
          recordListingTo(
            'artifact',
            artifacts.map((a) => ({ id: a.id, label: `${a.title} (${a.artifactType})`, projectId: (a as any).projectId }))
          );
          const laLines = artifacts
            .map(
              (a) =>
                `- ${a.title} — ${a.artifactType} [${a.status}] rev ${a.currentRevisionNumber}` +
                `${a.lastPublicationLabel ? ` · published ${a.lastPublicationLabel}` : ''} (ID: ${a.id})`
            )
            .join('\n');
          return { content: `Found ${artifacts.length} artifact(s):\n${laLines}` };
        }

        case 'read_artifact': {
          const raScope = await artifactProjectScope(toolCall.args, context, 'read');
          if (!raScope.ok) return raScope.result;
          const raResolution = await resolveArtifactForTool(
            toolCall.args,
            raScope.projectId,
            context?.surfaceArtifactId,
            context?.turnArtifactId
          );
          if (!raResolution.ok) {
            // Name the RIGHT record type when the id belongs to one. The live
            // Notebook failure passed a meeting-minutes id here and the generic
            // "No artifact matches" sent the model back to the same call.
            const wrongType = await describeWrongRecordType(String(toolCall.args?.id ?? ''), 'artifact');
            return {
              content: wrongType ? `${wrongType}\n\n${raResolution.message}` : raResolution.message,
              metadata: { notApplied: true, outcomeCode: 'TARGET_NOT_FOUND' },
            };
          }
          const raDoc = await artifactService.getDocument(raResolution.artifactId);
          if (!raDoc) {
            return {
              content: `Artifact "${raResolution.artifactId}" could not be read. Nothing was changed.`,
              metadata: { notApplied: true },
            };
          }
          const outline = outlineOf(raDoc.document.blocks)
            .map((s) => `- ${s.title || '(front matter)'} (heading id: ${s.headingId ?? 'none'}, level ${s.level || '-'}, ${s.blockIds.length} blocks)`)
            .join('\n');
          return {
            content:
              `# ${raDoc.detail.summary.title} (${raDoc.detail.summary.artifactType}, ${raDoc.detail.summary.status}, ` +
              `revision ${raDoc.detail.summary.currentRevisionNumber}, ID: ${raDoc.detail.summary.id})\n\n` +
              `## Outline\n${outline || '(no headings)'}\n\n` +
              `## Content (block ids in [brackets] — use them in edit_artifact)\n` +
              renderBlocksForModel(raDoc.document.blocks),
            metadata: { artifactId: raDoc.detail.summary.id, revisionId: raDoc.detail.revision.id },
          };
        }

        case 'start_jarvis_workflow': {
          // Planning-only: this creates a durable run whose workers are
          // read-only. Every write it later proposes is executed by THIS
          // executor under the original request's authority. The handler lives
          // in `jarvis/startBridge.ts` so the engine can import the executor
          // without a cycle.
          return executeJarvisToolStart(toolCall.args ?? {}, context);
        }

        case 'create_artifact': {
          // An artifact belongs to a project, always, and the project is
          // resolved the way every project-scoped write resolves it: a project
          // the call names must resolve exactly; otherwise the turn's trusted
          // scope (the project the MESSAGE named, then the active route).
          const caScope = await artifactProjectScope(toolCall.args, context, 'create');
          if (!caScope.ok) return caScope.result;
          const caProject = caScope.projectId as string;
          // The pre-dispatch gate checked `args.projectId || context.projectId`;
          // the project that matters is the one resolved here.
          const caLifecycle = await artifactLifecycleRefusal(caProject);
          if (caLifecycle) return caLifecycle;

          const caTitle = String(toolCall.args.title ?? '').trim();
          if (!caTitle) {
            return { content: 'The artifact needs a title. Nothing was changed.', metadata: { notApplied: true } };
          }

          // 3.79.6 — a CREATE must not stand in for an EDIT of a document that
          // already exists, and a revision number must not be simulated in a
          // TITLE. Reported live: the canonical V01 work product (checklist,
          // revision 2) was joined by a SECOND artifact titled "… (Rev 02)"
          // (freeform_professional, revision 1) created from an update request.
          // The router normally settles an edit and the envelope refuses the
          // create — this is the guard for the turn where it does not. An
          // explicit "new work product"/copy request is always allowed.
          {
            let caExisting: ArtifactSummary[] = [];
            try {
              caExisting = await artifactService.list(caProject);
            } catch {
              // A failed read is not evidence a document exists; fall through.
              caExisting = [];
            }
            const verdict = createSubstitutesExistingArtifact(caTitle, context?.rawUserMessage ?? '', caExisting);
            if (verdict.refuse && verdict.target) {
              appLog('[Atlas]', 'Refused a create_artifact that substitutes for an edit of an existing document', {
                artifactId: verdict.target.id,
                reason: verdict.reason,
              });
              return {
                content:
                  `I did not create a second document. This request changes the existing "${verdict.target.title}" ` +
                  `(id: ${verdict.target.id}); a revision belongs to the document's own revisions, never to its title. ` +
                  'I edit it with edit_artifact and save a NEW revision of the SAME document — say ' +
                  '"create a new separate document" if you really want a second one. Nothing was changed.',
                metadata: { notApplied: true, artifactId: verdict.target.id },
              };
            }
          }
          // 3.79.2 — the channel carries no enum, so the natural words a model
          // writes ("survey", "document") resolve through ONE bounded alias
          // table to the canonical type they mean; a genuinely unknown value is
          // refused exactly as before. The type the ROUTER decided is stated to
          // the model too (`documentWriteInstruction`); this is the safety net
          // for a model that writes its own word anyway.
          //
          // 3.79.6 — and when the router DECIDED a type from the request, that
          // decision is AUTHORITATIVE. Live: the V01 survey's capability line
          // said `artifactType: "freeform_professional"` and the model wrote
          // `"artifactType":"checklist"` anyway (byte-exact provider capture);
          // the executor honoured the model, so a professional survey was
          // stored as a checklist. The application owns the type.
          const caTurnType = resolveArtifactType(String(context?.turnArtifactType ?? ''));
          const caRawType = String(toolCall.args.artifactType ?? 'freeform_professional');
          const caModelType = resolveArtifactType(caRawType);
          if (!caTurnType && !caModelType) {
            return {
              content: `"${caRawType}" is not an artifact type. Valid values: ${ARTIFACT_TYPES.join(', ')}. Nothing was changed.`,
              metadata: { notApplied: true },
            };
          }
          const caType = caTurnType ?? (caModelType as ArtifactTypeId);
          if (caTurnType && caModelType && caModelType !== caTurnType) {
            appLog(
              '[Atlas]',
              `Artifact type "${caModelType}" was overridden by the app-decided "${caTurnType}" (the request decided the type)`
            );
          } else if (caRawType.trim().toLowerCase().replace(/[\s-]+/g, '_') !== caType) {
            appLog(
              '[Atlas]',
              `Artifact type "${caRawType}" resolved to "${caType}" (the app's own vocabulary; nothing else changed)`
            );
          }
          const caBlocks = await normalizeDraftForTool(
            toolCall.args.blocks,
            knownRowsFor(context, caProject),
            'create_artifact',
            { rawArgs: toolCall.args },
            context?.cloudAuthorization ?? null,
            caProject
          );
          if (!caBlocks.ok) {
            return { content: caBlocks.message, metadata: { notApplied: true } };
          }
          if (caBlocks.blocks.length === 0) {
            return { content: 'The document had no content. Nothing was changed.', metadata: { notApplied: true } };
          }
          // A source the model named by NAME resolves to the canonical id when
          // exactly one shown source carries that name (the live visual-survey
          // refusal wrote the document name where a sourceId belongs).
          const caFinalBlocks = resolveSourceNamesInBlocks(
            caBlocks.blocks,
            knownSourceNamesFor(context, caProject)
          );
          // The application resolves identity: every link must name a real row
          // of THIS project, or nothing is stored.
          const caStamped = await stampVisualEvidence(caFinalBlocks, caProject);
          if (!caStamped.ok) return { content: caStamped.message, metadata: { notApplied: true } };
          const caRefIssue = await validateModelReferences(caStamped.blocks, caProject);
          if (caRefIssue) return { content: caRefIssue, metadata: { notApplied: true } };
          try {
            const created = await artifactService.create({
              projectId: caProject,
              title: caTitle,
              artifactType: caType,
              blocks: caStamped.blocks,
              // Provenance is what this turn actually SHOWED the model, plus what
              // the document links — never rows gathered after it had written.
              sourceManifest: manifestFor(caStamped.blocks, caProject, context, [], caStamped.records),
              createdBy: 'atlas',
            });
            // READ BACK — the create is only real if the row reads back with
            // the same block count and the revision it claims.
            const readBack = await artifactService.getDocument(created.summary.id);
            const verified =
              readBack &&
              readBack.document.blocks.length === caStamped.blocks.length &&
              readBack.detail.revision.id === created.revision.id;
            if (!verified) {
              return {
                content: `The artifact "${created.summary.title}" was stored but did not read back as written — open it in the workspace to check it (ID: ${created.summary.id}).`,
                metadata: { notApplied: true, artifactId: created.summary.id },
              };
            }
            return {
              content:
                `Created "${created.summary.title}" (${created.summary.artifactType}) as a draft, revision ` +
                `${created.summary.currentRevisionNumber}, with ${readBack.document.blocks.length} block(s). ` +
                `Artifact ID: ${created.summary.id}`,
              metadata: {
                artifactId: created.summary.id,
                revisionId: created.revision.id,
                projectId: caProject,
              },
            };
          } catch (error) {
            return {
              content: `The artifact could not be created (${error instanceof Error ? error.message : String(error)}). Nothing was changed.`,
              metadata: { notApplied: true },
            };
          }
        }

        case 'edit_artifact': {
          const eaScope = await artifactProjectScope(toolCall.args, context, 'write');
          if (!eaScope.ok) return eaScope.result;
          const eaResolution = await resolveArtifactForTool(
            toolCall.args,
            eaScope.projectId,
            context?.surfaceArtifactId,
            context?.turnArtifactId
          );
          if (!eaResolution.ok) return { content: eaResolution.message, metadata: { notApplied: true } };
          // Lifecycle on the ARTIFACT's project — the call may have named the
          // document only, from a surface with no project at all.
          const eaLifecycle = await artifactLifecycleRefusal(eaResolution.projectId);
          if (eaLifecycle) return eaLifecycle;
          const eaDoc = await artifactService.getDocument(eaResolution.artifactId);
          if (!eaDoc) {
            return { content: 'That artifact could not be read. Nothing was changed.', metadata: { notApplied: true } };
          }
          const eaOps = await normalizePatchForTool(
            toolCall.args.ops,
            knownRowsFor(
              context,
              eaResolution.projectId,
              Array.isArray(eaDoc.detail.revision.sourceManifest)
                ? (eaDoc.detail.revision.sourceManifest as unknown as SourceManifestEntry[])
                : []
            ),
            eaDoc.document.blocks,
            'edit_artifact',
            {
              target: {
                artifactId: eaResolution.artifactId,
                projectId: eaResolution.projectId,
                revisionNumber: eaDoc.detail.revision.revisionNumber,
                blockCount: eaDoc.document.blocks.length,
              },
              rawArgs: toolCall.args,
            },
            context?.cloudAuthorization ?? null,
            eaResolution.projectId
          );
          if (!eaOps.ok) return { content: eaOps.message, metadata: { notApplied: true } };
          // A source the model named by NAME resolves to the canonical id when
          // exactly one shown source (the document's own manifest or the turn's
          // bundle) carries that name — never guessed, never widened.
          const existingManifest = Array.isArray(eaDoc.detail.revision.sourceManifest)
            ? (eaDoc.detail.revision.sourceManifest as unknown as SourceManifestEntry[])
            : [];
          // STAGE 5 — the persistence-side self-reference guard. The pre-inference
          // collector already excludes the artifact's own publications, and this
          // is the second lock: a source entry that resolves to one of THIS
          // artifact's published documents is stripped before it can be stored,
          // whatever path produced it (a stale manifest, a model source_reference).
          const selfPublicationDocs = new Set<string>();
          if (eaDoc.detail.summary.publishedDocumentId) selfPublicationDocs.add(eaDoc.detail.summary.publishedDocumentId);
          try {
            for (const pub of await artifactService.listPublications(eaResolution.artifactId)) {
              if (pub.documentId) selfPublicationDocs.add(pub.documentId);
            }
          } catch {
            // A failed publication read narrows the guard, never blocks the edit.
          }
          const manifestForEdit = (blocksIn: ArtifactBlock[], recordsIn: Map<string, VisualManifestRecord>) =>
            stripSelfArtifactSources(
              manifestFor(blocksIn, eaResolution.projectId, context, existingManifest, recordsIn),
              selfPublicationDocs
            );
          const eaNamedOps = resolveSourceNamesInOps(
            eaOps.ops as unknown as Array<Record<string, unknown>>,
            knownSourceNamesFor(context, eaResolution.projectId, existingManifest)
          ) as unknown as typeof eaOps.ops;
          const patch = { ops: eaNamedOps, summary: String(toolCall.args.summary ?? '') };
          const applied = applyArtifactPatch(eaDoc.document, patch);
          if (!applied.ok) {
            return {
              content: `The edit was refused: ${applied.error}`,
              metadata: { notApplied: true },
            };
          }
          // 3.79.0 — the app resolves and stamps image evidence before anything
          // is stored (and refuses a source it cannot verify). A block that
          // ALREADY existed keeps its recorded evidence identity: the guard
          // compares against what the DOCUMENT records for that block id, so a
          // same-id `replace_block` cannot silently swap the photograph even
          // when the model's replacement carries no stamp (3.79.1).
          const eaRecordedVisuals = new Map<string, RecordedVisualEvidence>(
            eaDoc.document.blocks
              .filter((b): b is Extract<ArtifactBlock, { type: 'visual_evidence' }> => b.type === 'visual_evidence')
              .map((b) => [
                b.id,
                { sourceId: b.sourceId, ...(b.contentSha256 ? { contentSha256: b.contentSha256 } : {}) },
              ])
          );
          const eaStamped = await stampVisualEvidence(
            applied.blocks,
            eaResolution.projectId,
            eaRecordedVisuals
          );
          if (!eaStamped.ok) return { content: eaStamped.message, metadata: { notApplied: true } };
          const eaStampedApplied = { ...applied, blocks: eaStamped.blocks };
          // Links the patch INTRODUCES must name real rows of this project.
          const eaRefIssue = await validateModelReferences(
            newReferenceBlocks(eaDoc.document.blocks, eaStampedApplied.blocks),
            eaResolution.projectId
          );
          if (eaRefIssue) return { content: eaRefIssue, metadata: { notApplied: true } };
          const size = assessEditSize(eaDoc.document.blocks, patch, eaStampedApplied);

          // 3.76.1 (adversarial pre-review): the provenance the revision WOULD
          // record is computed HERE, at preview time, and travels with the
          // proposal — because the preview card applies the edit later, from a
          // surface with no turn context, and `artifact_update` can only carry
          // the CURRENT revision's manifest forward. Without this the sources
          // the edit adds (an attachment read in this conversation, an entity
          // link the patch introduces) were silently never recorded — found
          // live: an attachment-backed previewed edit left no attachment
          // locator anywhere. Same computation as the direct path below, and
          // the same structured inputs — never reconstructed from prose.
          // (Defined above: the same manifest `knownSourceNamesFor` resolved names
          // against, so the model's name and the recorded provenance agree.)

          // Large edits PREVIEW. The model never decides this — the app does,
          // from the patch and the document it lands on. No write happens here;
          // the UI shows the proposal and the user applies it.
          // The text is a PROPOSAL, so it says what the change WOULD do, from the
          // app's own counts. `applied.changeSummary` is written for a revision
          // that exists ("Removed paragraph") — in a result that changed nothing
          // that is a false completed-change sentence, and the claim check
          // rightly corrected it as one. It ends with the `wasApplied()`
          // contract sentence like every other not-applied outcome.
          if (size.large) {
            return {
              content:
                `Proposed, not applied: a large change to "${eaDoc.detail.summary.title}" ` +
                `(${describeProposedEdit(size.counts)}` +
                (size.removedSections.length > 0
                  ? `; it would remove the section${size.removedSections.length === 1 ? '' : 's'} ${size.removedSections.map((x) => `"${x}"`).join(', ')}`
                  : '') +
                '). It needs your approval — review it in the ' +
                'preview card and apply it there. Nothing was changed.',
              metadata: {
                notApplied: true,
                artifactEditPreview: {
                  artifactId: eaDoc.detail.summary.id,
                  artifactTitle: eaDoc.detail.summary.title,
                  projectId: eaResolution.projectId,
                  baseRevisionId: eaDoc.detail.revision.id,
                  summary: applied.changeSummary,
                  counts: size.counts,
                  reason: size.reason,
                  // The ops that were VALIDATED — with a source NAME already
                  // resolved to its canonical id. Storing the raw model ops here
                  // made the apply card re-run a name where an id belongs, and
                  // the write-time stamp refused a preview whose own validation
                  // had passed (3.79.1).
                  ops: eaNamedOps,
                  sourceManifest: manifestForEdit(eaStampedApplied.blocks, eaStamped.records),
                },
              },
            };
          }

          try {
            const revised = await artifactService.revise({
              id: eaDoc.detail.summary.id,
              blocks: eaStampedApplied.blocks,
              title: eaStampedApplied.title,
              changeSummary: patch.summary || eaStampedApplied.changeSummary,
              sourceManifest: manifestForEdit(eaStampedApplied.blocks, eaStamped.records),
              createdBy: 'atlas',
              // The patch was applied to THIS revision; if anything landed since
              // (the editor's autosave, another edit), Rust refuses rather than
              // replacing it.
              baseRevisionId: eaDoc.detail.revision.id,
            });
            // READ BACK the revision number and that the content matches.
            const readBack = await artifactService.getDocument(revised.summary.id);
            const verified =
              readBack &&
              readBack.detail.revision.id === revised.revision.id &&
              readBack.document.blocks.length === eaStampedApplied.blocks.length;
            if (!verified) {
              return {
                content: `The edit was stored as revision ${revised.summary.currentRevisionNumber} but did not read back as written — open the document to check it.`,
                metadata: { notApplied: true, artifactId: revised.summary.id },
              };
            }
            return {
              content:
                `${eaStampedApplied.changeSummary}. Revision ${revised.summary.currentRevisionNumber} saved ` +
                `(${readBack.document.blocks.length} blocks) in "${revised.summary.title}". Artifact ID: ${revised.summary.id}`,
              metadata: { artifactId: revised.summary.id, revisionId: revised.revision.id },
            };
          } catch (error) {
            return {
              content: `The edit could not be saved (${error instanceof Error ? error.message : String(error)}). Nothing was changed.`,
              metadata: { notApplied: true },
            };
          }
        }

        case 'publish_artifact': {
          const paScope = await artifactProjectScope(toolCall.args, context, 'write');
          if (!paScope.ok) return paScope.result;
          const paResolution = await resolveArtifactForTool(
            toolCall.args,
            paScope.projectId,
            context?.surfaceArtifactId,
            context?.turnArtifactId
          );
          if (!paResolution.ok) return { content: paResolution.message, metadata: { notApplied: true } };
          const paLifecycle = await artifactLifecycleRefusal(paResolution.projectId);
          if (paLifecycle) return paLifecycle;
          const outcome = await publishArtifact({
            artifactId: paResolution.artifactId,
            format: 'docx',
            language: 'is',
            createdBy: 'atlas',
          });
          if (!outcome.ok) {
            // A failure AFTER the commit is reported as what it is (the document
            // is filed) — never with the "nothing was changed" sentence.
            return {
              content: outcome.message,
              metadata: { notApplied: true, ...(outcome.committed ? { committed: true } : {}) },
            };
          }
          return {
            content:
              `${outcome.message} File: "${outcome.publication?.fileName ?? ''}" ` +
              `(filed in the project document library). Artifact ID: ${paResolution.artifactId}`,
            metadata: {
              artifactId: paResolution.artifactId,
              publicationId: outcome.publication?.id,
              publication: outcome.publication,
            },
          };
        }

        case 'extract_artifact_actions': {
          const exScope = await artifactProjectScope(toolCall.args, context, 'read');
          if (!exScope.ok) return exScope.result;
          const exResolution = await resolveArtifactForTool(
            toolCall.args,
            exScope.projectId,
            context?.surfaceArtifactId,
            context?.turnArtifactId
          );
          if (!exResolution.ok) return { content: exResolution.message, metadata: { notApplied: true } };
          const exExtraction = await extractArtifactActions(exResolution.artifactId);
          if (!exExtraction.ok) return { content: exExtraction.message, metadata: { notApplied: true } };
          return {
            content: renderExtractionPreview(exExtraction.result, 'task'),
            metadata: { artifactId: exResolution.artifactId, candidates: exExtraction.result.missing.length },
          };
        }

        case 'create_artifact_tasks': {
          const ctScope = await artifactProjectScope(toolCall.args, context, 'write');
          if (!ctScope.ok) return ctScope.result;
          const ctResolution = await resolveArtifactForTool(
            toolCall.args,
            ctScope.projectId,
            context?.surfaceArtifactId,
            context?.turnArtifactId
          );
          if (!ctResolution.ok) return { content: ctResolution.message, metadata: { notApplied: true } };
          // The tasks belong to the ARTIFACT's project — not to whatever the
          // call or the page happened to name.
          const ctProject = ctResolution.projectId;
          const ctLifecycle = await artifactLifecycleRefusal(ctProject);
          if (ctLifecycle) return ctLifecycle;
          const ctExtraction = await extractArtifactActions(ctResolution.artifactId);
          if (!ctExtraction.ok) return { content: ctExtraction.message, metadata: { notApplied: true } };
          let ctMissing = ctExtraction.result.missing.filter((c) => c.suggestion === 'task');

          // An optional subset the user chose ("the ones WE need to follow up").
          // The model may only pick among the document's own candidates — an
          // item that is not one of them is refused, never invented as a task.
          const requested = Array.isArray(toolCall.args.items)
            ? (toolCall.args.items as unknown[])
                // An item given as an object is read by its text — live (DeepSeek
                // Direct) the answer printed "[object Object]" six times.
                .map((v) =>
                  typeof v === 'string'
                    ? v
                    : v && typeof v === 'object'
                      ? (textOf(v as Record<string, unknown>, ['text', 'title', 'name', 'label', 'content', 'item']) ?? '')
                      : String(v ?? '')
                )
                .map((v) => v.trim())
                .filter(Boolean)
            : [];
          if (requested.length > 0) {
            const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
            const unknown = requested.filter((item) => !ctMissing.some((c) => norm(c.text) === norm(item)));
            if (unknown.length > 0) {
              return {
                content:
                  `These are not missing action items in "${ctResolution.title}": ${unknown.map((u) => `"${u}"`).join(', ')}. ` +
                  `The missing items are: ${ctMissing.map((c) => `"${c.text}"`).join(', ') || '(none)'}. Nothing was changed.`,
                metadata: { notApplied: true },
              };
            }
            ctMissing = ctMissing.filter((c) => requested.some((item) => norm(c.text) === norm(item)));
          }
          ctMissing = ctMissing.slice(0, 25);
          if (ctMissing.length === 0) {
            return {
              content:
                `Every action in the document is already represented by a project task — 0 to create. ` +
                `(${ctExtraction.result.represented.length} matched an existing row.) Nothing was changed.`,
              metadata: { notApplied: true },
            };
          }
          // The advertised vocabulary — the schema offers `critical`, and a hand-typed
          // list here silently turned it into `medium`.
          const ctPriority = (TASK_PRIORITIES as readonly string[]).includes(String(toolCall.args.priority))
            ? String(toolCall.args.priority)
            : 'medium';
          const created: string[] = [];
          const alreadyExisted: string[] = [];
          const failed: Array<{ text: string; reason: string }> = [];
          for (const candidate of ctMissing) {
            // Each creation goes through the ONE executor, so lifecycle
            // authority, the write envelope and the audit trail all apply
            // exactly as they do to a model-issued create_task.
            const result = await this.execute(
              {
                id: `artifact-task-${Date.now()}-${created.length}`,
                name: 'create_task',
                args: {
                  title: candidate.text.slice(0, 180),
                  projectId: ctProject,
                  status: 'todo',
                  priority: ctPriority,
                  description: `Búið til úr skjalinu „${ctResolution.title}“.`,
                },
              } as any,
              { ...(context || {}), rawUserMessage: context?.rawUserMessage } as any,
              workingSet
            );
            const meta = (result as any).metadata as Record<string, any> | undefined;
            const taskId = meta?.createdId ?? (meta?.skipped ? meta?.existingId : undefined);
            if (wasApplied(result.content || '', meta)) created.push(candidate.text);
            else if (meta?.skipped && meta?.existingId) alreadyExisted.push(candidate.text);
            else failed.push({ text: candidate.text, reason: String(result.content ?? '').slice(0, 160) });
            // Provenance edge: THIS document item is represented by THAT task.
            // It is what makes a re-run converge to zero by identity, whatever
            // the task is later renamed to.
            if (taskId) {
              await tauriAdapter
                .invoke('entity_link_create', {
                  data: {
                    projectId: ctProject,
                    fromType: 'artifact',
                    fromId: ctResolution.artifactId,
                    toType: 'task',
                    toId: taskId,
                    relation: 'action_item',
                    note: actionCandidateKey(candidate.sourceBlockId, candidate.text),
                  },
                })
                .catch((error) =>
                  appWarn('[Artifact]', 'Could not record the action-item link', { error: String(error) })
                );
            }
          }
          const parts = [
            `${created.length} task(s) created from "${ctResolution.title}" (of ${ctMissing.length} candidates).`,
          ];
          if (alreadyExisted.length) {
            parts.push(`${alreadyExisted.length} already existed as open tasks: ${alreadyExisted.map((t) => `"${t}"`).join(', ')}.`);
          }
          if (failed.length) {
            parts.push(
              `${failed.length} could not be created: ${failed.map((f) => `"${f.text}" (${f.reason})`).join('; ')}.`
            );
          }
          if (created.length === 0) {
            return { content: `${parts.join(' ')} Nothing was changed.`, metadata: { notApplied: true } };
          }
          return {
            content: parts.join(' '),
            metadata: { artifactId: ctResolution.artifactId, createdCount: created.length },
          };
        }

        case 'list_cost_estimates': {
          // The old version listed a title and a total and NO ID, so a follow-up
          // "summarise that one" had nothing to address — the `list_tasks`
          // grounding defect, on the register that holds the largest number in
          // the project. It also withheld the vísitala, which is the one field
          // that says whether the total means anything today.
          const ceProjectRes = await resolveProjectRef(
            toolCall.args.projectId,
            (toolCall.args as any)._projectName
          );
          if (!ceProjectRes.ok) return { content: ceProjectRes.message, metadata: { notApplied: true } };
          const ceProject = ceProjectRes.id;
          const estimates =
            (await tauriAdapter.invoke<any>(
              'costEstimate:list',
              ceProject ? { projectId: ceProject } : {}
            )) || [];
          if (estimates.length === 0) {
            return {
              content: ceProject
                ? 'No cost estimates are recorded for that project yet. They are imported from a workbook on the project\'s Kostnaðaráætlun tab.'
                : 'No cost estimates found.',
            };
          }
          recordListingTo('cost estimate', estimates.map((e: any) => ({ id: e.id, label: e.title, projectId: e.projectId })));
          const ceLines = estimates
            .map((e: any) => {
              const stamp = readEstimateIndexStamp(e);
              const idx = stamp
                ? `${formatIndexStamp(stamp)}${isStaleIndex(stamp) ? ' — STALE' : ''}`
                : 'no vísitala recorded';
              return (
                `- [v${e.version}] ${e.title} (ID: ${e.id}) — ${formatCurrency(e.grandTotal, 'ISK')} ` +
                `· ${e.itemCount} items · ${idx}`
              );
            })
            .join('\n');
          return {
            content:
              `Found ${estimates.length} cost estimate(s) (today is ${new Date().toISOString().split('T')[0]}):\n${ceLines}`,
          };
        }

        case 'delete_cost_estimate':
          return this.runDelete(toolCall.name, toolCall.args, context);

        case 'summarize_cost_estimate': {
          // Resolves by id OR title — a PM says "the verkfræðifaga one", never a
          // UUID — and refuses rather than guessing, like every register write.
          const seTarget = await resolveEstimateTarget(toolCall.args as Record<string, any>);
          if (!seTarget.ok) return { content: seTarget.message, metadata: { notApplied: true } };
          const est = (await tauriAdapter.invoke<any>('costEstimate:get', seTarget.id)) as any;
          if (!est) return { content: `Cost estimate ${seTarget.id} not found.` };

          const stamp = readEstimateIndexStamp(est);
          let summary = `Cost Estimate: "${est.title}" (v${est.version}, ID: ${est.id})\n`;
          summary += `Status: ${est.status}\n`;
          summary += `Grand Total: ${formatCurrency(est.grandTotal, 'ISK')}\n`;
          // The index is not decoration: a total without the price level it was
          // struck at cannot be compared to anything or quoted to a client.
          summary += `Price level: ${formatIndexStamp(stamp)}\n`;
          if (isStaleIndex(stamp)) {
            summary +=
              'WARNING: that vísitala is more than six months old — re-index before quoting this total.\n';
          } else if (!stamp) {
            summary +=
              'NOTE: no vísitala is recorded, so this estimate cannot be brought forward or compared on price level.\n';
          }
          summary += `Sheets: ${est.sheetCount} | Rows: ${est.rowCount} | Items: ${est.itemCount}\n`;
          if (est.notes) summary += `Notes: ${est.notes}\n`;

          const seDoc = hydrateStoredEstimate(est);
          if (seDoc && seDoc.summaryTotals.length > 0) {
            summary += '\nSection breakdown (verkþáttur):\n';
            for (const section of seDoc.summaryTotals) {
              summary += `  ${section.code ? `${section.code} ` : ''}${section.label}: ${formatCurrency(section.total, 'ISK')}\n`;
            }
          }
          return { content: summary };
        }

        case 'compare_cost_estimates': {
          const ccProjectRes = await resolveProjectRef(
            toolCall.args.projectId,
            (toolCall.args as any)._projectName
          );
          if (!ccProjectRes.ok) return { content: ccProjectRes.message, metadata: { notApplied: true } };
          const ccProject = ccProjectRes.id;
          const all =
            (await tauriAdapter.invoke<any[]>(
              'costEstimate:list',
              ccProject ? { projectId: ccProject } : {}
            )) || [];
          if (all.length < 2) {
            return {
              content:
                `Only ${all.length} cost estimate(s) recorded${ccProject ? ' for that project' : ''} — ` +
                'comparing revisions needs two. Nothing was changed.',
              metadata: { notApplied: true },
            };
          }

          // Explicit ids win; otherwise take the two most recent, oldest as the
          // baseline. Never silently compare a row to itself.
          const byId = (id: unknown) =>
            typeof id === 'string' ? all.find((e) => e.id === id.trim()) : undefined;
          const sorted = [...all].sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
          const toRow = byId(toolCall.args.toId) ?? sorted[0];
          const fromRow = byId(toolCall.args.fromId) ?? sorted[1];
          if (!fromRow || !toRow || fromRow.id === toRow.id) {
            return {
              content:
                'Could not identify two distinct estimates to compare. Call list_cost_estimates and pass fromId and toId. Nothing was changed.',
              metadata: { notApplied: true },
            };
          }

          const fromFull = (await tauriAdapter.invoke<any>('costEstimate:get', fromRow.id)) as any;
          const toFull = (await tauriAdapter.invoke<any>('costEstimate:get', toRow.id)) as any;
          const fromDoc = hydrateStoredEstimate(fromFull);
          const toDoc = hydrateStoredEstimate(toFull);
          if (!fromDoc || !toDoc) {
            return {
              content:
                'One of those estimates has no parsed workbook stored, so there are no lines to compare. ' +
                'Re-import it on the Kostnaðaráætlun tab. Nothing was changed.',
              metadata: { notApplied: true },
            };
          }

          // ALL arithmetic below is done by lib/costEstimate — never by the model.
          const diff = diffEstimates(fromDoc, toDoc);
          const isk = (n: number) => formatCurrency(n, 'ISK');

          let out = `Comparing "${fromRow.title}" (v${fromRow.version}) → "${toRow.title}" (v${toRow.version}):\n\n`;
          out += `Matched line totals: ${isk(diff.leftTotal)} → ${isk(diff.rightTotal)} = ${isk(diff.delta)}\n`;
          if (typeof diff.leftGrandTotal === 'number' && typeof diff.rightGrandTotal === 'number') {
            out += `Stated grand totals: ${isk(diff.leftGrandTotal)} → ${isk(diff.rightGrandTotal)}\n`;
          }
          if (diff.totalsDisagree) {
            out +=
              'NOTE: the stated grand total does not match the sum of the matched lines. That is expected when a ' +
              'workbook repeats its rows on a second sheet (e.g. "Deilt á hús"), but it means the line-level delta ' +
              'and the headline delta measure different things — say so rather than presenting one as the other.\n';
          }

          if (diff.attribution.available) {
            const a = diff.attribution;
            out += `\nPrice level: vísitala ${a.leftIndex!.value} → ${a.rightIndex!.value} (factor ${a.factor!.toFixed(4)})\n`;
            out += `  Explained by indexation: ${isk(a.indexDelta!)}\n`;
            out += `  NOT explained by indexation (scope or rate): ${isk(a.scopeDelta!)}  <-- this is the number to discuss\n`;
          } else {
            out +=
              '\nPrice level: cannot attribute the change — ' +
              (diff.attribution.leftIndex ? '' : 'the older estimate ') +
              (diff.attribution.rightIndex ? '' : 'the newer estimate ') +
              'records no vísitala, so indexation and scope change cannot be told apart.\n';
          }

          out += `\nLines: ${diff.added.length} added, ${diff.removed.length} removed, ${diff.changed.length} changed, ${diff.renamed.length} renamed, ${diff.unchanged.length} unchanged\n`;
          if (diff.renamed.length > 0) {
            out += 'Renamed (same Númer, new wording — NOT a new line):\n';
            for (const r of diff.renamed.slice(0, 10)) {
              out += `  • ${r.code ?? '—'} "${r.previousDescription}" → "${r.description}": ${isk(r.delta)}\n`;
            }
          }
          out += '\nLargest movements:\n';
          for (const r of diff.topMovements) {
            const tag = r.kind === 'added' ? ' [NEW]' : r.kind === 'removed' ? ' [REMOVED]' : '';
            out += `  • ${r.code ? `${r.code} ` : ''}${r.description}${tag}: ${isk(r.leftTotal)} → ${isk(r.rightTotal)} = ${isk(r.delta)}\n`;
          }
          return { content: out };
        }

        case 'reconcile_estimate': {
          const rcProjectRes = await resolveProjectRef(
            toolCall.args.projectId,
            (toolCall.args as any)._projectName
          );
          if (!rcProjectRes.ok) return { content: rcProjectRes.message, metadata: { notApplied: true } };
          const rcProject = rcProjectRes.id;
          if (!rcProject) {
            return {
              content:
                'Which project? Reconciling needs a project so the budget and change orders can be read. Nothing was changed.',
              metadata: { notApplied: true },
            };
          }
          const projects = (await tauriAdapter.invoke<any[]>('project:list', undefined)) || [];
          const proj = projects.find((p: any) => p.id === rcProject);

          const rcEstimates =
            (await tauriAdapter.invoke<any[]>('costEstimate:list', { projectId: rcProject })) || [];
          const chosen =
            (typeof toolCall.args.estimateId === 'string'
              ? rcEstimates.find((e) => e.id === toolCall.args.estimateId)
              : undefined) ??
            [...rcEstimates].sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))[0];

          const cos = (await tauriAdapter.invoke<any[]>('co:list', { projectId: rcProject })) || [];
          const stamp = chosen ? readEstimateIndexStamp(chosen) : null;

          // Scope movement comes from the diff of the two most recent revisions,
          // when there are two — computed, never estimated by the model.
          let scopeDelta: number | undefined;
          const sortedEst = [...rcEstimates].sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0));
          if (sortedEst.length >= 2) {
            const [newer, older] = sortedEst;
            const a = hydrateStoredEstimate(await tauriAdapter.invoke<any>('costEstimate:get', older.id));
            const b = hydrateStoredEstimate(await tauriAdapter.invoke<any>('costEstimate:get', newer.id));
            if (a && b) {
              const d = diffEstimates(a, b);
              if (d.attribution.available) scopeDelta = d.attribution.scopeDelta;
            }
          }

          const rc = reconcileEstimate({
            projectName: proj?.name,
            budget: proj?.budget ?? null,
            estimateTotal: chosen?.grandTotal ?? null,
            scopeDelta,
            changeOrders: cos,
            indexIsStale: isStaleIndex(stamp),
            indexLabel: formatIndexStamp(stamp),
          });

          const isk = (n: number) => formatCurrency(n, 'ISK');
          let out = `Reconciliation for "${proj?.name ?? rcProject}":\n`;
          out += `  Budget:               ${rc.budget === null ? 'not set' : isk(rc.budget)}\n`;
          out += `  Approved change orders: ${isk(rc.approvedCoTotal)}\n`;
          out += `  Authorised total:     ${rc.authorisedTotal === null ? 'n/a' : isk(rc.authorisedTotal)}\n`;
          out += `  Current estimate:     ${rc.estimateTotal === null ? 'none recorded' : isk(rc.estimateTotal)}`;
          if (chosen) out += ` ("${chosen.title}" v${chosen.version}, ID: ${chosen.id})`;
          out += '\n';
          if (rc.variance !== null) {
            out += `  Variance:             ${isk(rc.variance)}${rc.variancePercent !== null ? ` (${rc.variancePercent.toFixed(1)}%)` : ''}\n`;
          }
          out += `  Awaiting decision:    ${isk(rc.pendingCoTotal)}\n`;
          out += rc.findings.length
            ? `\nFindings:\n${rc.findings.map((f) => `  [${f.severity.toUpperCase()}] ${f.message}`).join('\n')}`
            : '\nNo discrepancies found.';
          return { content: out };
        }

        case 'update_estimate_index': {
          // The one estimate WRITE Atlas can make. It is safe because it never
          // overwrites: a re-index saves a NEW version and leaves the old price
          // level on the record, so there is nothing to undo and nothing to
          // approve. The arithmetic is `applyPriceIndex`, which refuses an
          // implausible factor rather than rescaling a contract figure.
          const uiTarget = await resolveEstimateTarget(toolCall.args as Record<string, any>);
          if (!uiTarget.ok) return { content: uiTarget.message, metadata: { notApplied: true } };

          const uiRow = (await tauriAdapter.invoke<any>('costEstimate:get', uiTarget.id)) as any;
          const uiDoc = hydrateStoredEstimate(uiRow);
          if (!uiDoc) {
            return {
              content:
                `"${uiRow?.title ?? uiTarget.id}" has no parsed workbook stored, so there are no rates to re-index. Nothing was changed.`,
              metadata: { notApplied: true },
            };
          }

          const stamp: PriceIndexStamp = {
            value: Number(toolCall.args.index),
            date: typeof toolCall.args.indexDate === 'string' ? toolCall.args.indexDate : undefined,
            label: typeof toolCall.args.indexLabel === 'string' ? toolCall.args.indexLabel : undefined,
            source: typeof toolCall.args.indexSource === 'string' ? toolCall.args.indexSource : undefined,
          };

          const applied = applyPriceIndex(uiDoc, stamp);
          if (!applied.ok) {
            return { content: applied.message, metadata: { notApplied: true } };
          }

          const saved = await tauriAdapter.invoke<any>('costEstimate:create', {
            projectId: uiRow.projectId,
            title: uiRow.title,
            version: (uiRow.version ?? 1) + 1,
            status: uiRow.status,
            grandTotal: applied.newGrandTotal,
            sheetCount: uiRow.sheetCount,
            rowCount: uiRow.rowCount,
            itemCount: uiRow.itemCount,
            dataJson: JSON.stringify(applied.document),
            notes:
              `Re-indexed from vísitala ${applied.from.value} to ${applied.to.value} ` +
              `(factor ${applied.factor.toFixed(4)}).` + (uiRow.notes ? ` ${uiRow.notes}` : ''),
          });
          if (!saved?.id) {
            return { content: 'Failed to save the re-indexed estimate. Nothing was changed.', metadata: { notApplied: true } };
          }
          emitDataChanged({ type: 'all', action: 'create', id: saved.id });

          const isk = (n: number) => formatCurrency(n, 'ISK');
          return {
            content:
              `Re-indexed "${uiRow.title}" from vísitala ${applied.from.value} to ${applied.to.value} ` +
              `(factor ${applied.factor.toFixed(4)}) across ${applied.changedRows} lines.\n` +
              `Total: ${isk(applied.previousGrandTotal)} → ${isk(applied.newGrandTotal)}\n` +
              `Saved as v${saved.version} (ID: ${saved.id}). The previous version is unchanged and still on the record.`,
          };
        }

        case 'save_cost_estimate_to_notebook': {
          const ceId = toolCall.args.id as string;
          if (!ceId) return { content: 'Error: Cost estimate ID is required.' };
          try {
            // The Rust command declares `cost_estimate_id`, which Tauri exposes
            // as `costEstimateId`. A bare string argued the adapter into
            // `{ data: ceId }`, so the command never received its parameter.
            const result = await tauriAdapter.invoke<any>('costEstimate:saveToNotebook', {
              costEstimateId: ceId,
            });
            emitDataChanged({ type: 'all', action: 'update', id: ceId });
            return { content: result || `Cost estimate ${ceId} saved to notebook.` };
          } catch (error) {
            return { content: `Failed to save cost estimate to notebook: ${error}` };
          }
        }

        case 'summarize_project':
          result = await tauriAdapter.invoke<any>('project:summarize', toolCall.args.projectId);
          if (!result || !result.project) return { content: 'Error: Failed to summarize project.' };
          return {
            content:
              `Project Summary for "${result.project.name}":\n` +
              `- Status: ${result.project.status}\n` +
              `- Tasks: ${result.taskCount} (${result.tasks.filter((t: any) => isCompletedTask(t)).length} completed)\n` +
              `- Notes: ${result.noteCount}\n` +
              `- Events: ${result.eventCount}\n\n` +
              `Recent Tasks:\n` +
              result.tasks
                .slice(0, 5)
                .map((t: any) => `- [${t.status}] ${t.title}`)
                .join('\n'),
          };

        case 'export_project_document':
          result = await tauriAdapter.invoke<any>('project:export-doc', {
            projectId: toolCall.args.projectId,
            format: toolCall.args.format || 'pdf',
            template: toolCall.args.template,
          });
          if (!result) return { content: 'Error: Failed to export project document.' };
          if (result.cancelled) return { content: 'Export cancelled by user.' };
          return { content: `Successfully exported project report to: ${result.path}` };

        case 'generate_stakeholder_report': {
          const {
            projectId,
            format = 'pdf',
            includePhotos = true,
            includeFinancials = true,
          } = toolCall.args;
          const project = await tauriAdapter.invoke<any>('project:get', projectId);
          if (!project) return { content: `Error: Project with ID ${projectId} not found.` };

          const tasks = await tauriAdapter.invoke<Task[]>('task:list', { projectId });

          // Import dynamic to avoid circular dependencies
          const { generateReport } = await import('./reportGeneratorService');

          const report = await generateReport(project, tasks, {
            type: 'executive',
            // Markdown, not HTML: renderDocumentBytes parses Markdown into real
            // headings, bullets and tables. Handing it HTML would emit raw tags.
            format: 'markdown',
            includePhotos,
            includeFinancials,
            narrativeStyle: 'formal',
          });

          const { renderDocumentBytes: renderReportBytes, bytesToBase64: reportToBase64 } =
            await import('./browserDocGenerator');
          const reportFormat = format === 'docx' ? 'docx' : 'pdf';
          const { bytes: reportBytes } = await renderReportBytes(
            report.title,
            report.content,
            reportFormat
          );
          // v3.79.23 checkpoint 2b-3B0 native-IPC correction — the registered
          // Rust command `knowledgebase_generate_document(app, data)` takes ONE
          // `data: serde_json::Value`, and `tauriAdapter` does not wrap this
          // command name (it is neither `_create`/`_update` nor dialog/state),
          // so a flat payload reaches Rust with no `data` key and is rejected
          // before the Save dialog runs. The wrapper is the required contract,
          // not decoration.
          const exportResult = await tauriAdapter.invoke<any>('knowledgebase:generateDocument', {
            data: {
              title: report.title,
              extension: reportFormat,
              base64Content: reportToBase64(reportBytes),
            },
          });

          if (exportResult?.success) {
            return {
              content: `Stakeholder report generated successfully at: ${exportResult.path}`,
            };
          } else if (exportResult?.cancelled) {
            // A native Save dialog the user closed wrote NOTHING. Report it with
            // the canonical not-applied contract (`metadata.notApplied`) so
            // `wasApplied()`, `outcomeFromToolResult` and `buildClaimEvidence`
            // all read it as NOT a persisted file — the 2b-3B0 outcome-honesty
            // correction. `outcomeStatus: 'cancelled'` keeps the reason
            // distinguishable from an unauthorized refusal, a genuine I/O
            // failure and a real save.
            return {
              content: 'Report generation cancelled by user.',
              metadata: { notApplied: true, cancelled: true, outcomeStatus: 'cancelled' },
            };
          } else {
            return { content: `Failed to generate stakeholder report.` };
          }
        }

        case 'generate_document': {
          // Renders real bytes here, then lets the user choose where to save.
          // The Rust side used to "convert" Markdown, which produced an HTML file
          // for format:'pdf' while reporting success for a PDF.
          const { title: genTitle, content: genContent } = toolCall.args as {
            title?: string;
            content?: string;
          };
          if (!genTitle?.trim()) return { content: 'Error: generate_document requires a title.' };
          if (!genContent?.trim()) return { content: 'Error: generate_document requires content.' };

          const genAllowed = ['pdf', 'docx', 'xlsx', 'md'] as const;
          const genFormat = (genAllowed as readonly string[]).includes(
            String(toolCall.args.format).toLowerCase()
          )
            ? (String(toolCall.args.format).toLowerCase() as (typeof genAllowed)[number])
            : 'pdf';

          try {
            const { renderDocumentBytes, bytesToBase64 } = await import('./browserDocGenerator');
            const { bytes } = await renderDocumentBytes(genTitle, genContent, genFormat);
            // v3.79.23 checkpoint 2b-3B0 native-IPC correction — the registered
            // Rust command `knowledgebase_generate_document(app, data)` takes ONE
            // `data: serde_json::Value`; `tauriAdapter` passes this command name
            // through unwrapped, so the payload MUST carry the top-level `data`
            // key or Rust rejects it before the Save dialog (and its cancel
            // branch) ever runs.
            result = await tauriAdapter.invoke<any>('knowledgebase:generateDocument', {
              data: {
                title: genTitle,
                extension: genFormat,
                base64Content: bytesToBase64(bytes),
              },
            });
          } catch (e: any) {
            console.error('[ToolExecutor] generate_document failed:', e);
            return { content: `Error generating the document: ${e?.message || String(e)}` };
          }

          if (!result) return { content: 'Error: Failed to generate document.' };
          if (result.success) {
            return { content: `Saved ${genFormat.toUpperCase()} to: ${result.path}` };
          } else if (result.cancelled) {
            // A native Save dialog the user closed wrote NOTHING. Report it with
            // the canonical not-applied contract (`metadata.notApplied`) so
            // `wasApplied()`, `outcomeFromToolResult` and `buildClaimEvidence`
            // all read it as NOT a persisted file — the 2b-3B0 outcome-honesty
            // correction. `outcomeStatus: 'cancelled'` keeps the reason
            // distinguishable from an unauthorized refusal, a genuine I/O
            // failure and a real save.
            return {
              content: 'Document generation cancelled by user.',
              metadata: { notApplied: true, cancelled: true, outcomeStatus: 'cancelled' },
            };
          }
          return { content: 'Failed to generate document.' };
        }

        case 'web_search': {
          let searchResult;
          try {
            searchResult = await searchService.search(toolCall.args.query);
          } catch (e: any) {
            return { content: `Web search failed: ${e.message || 'Unknown error'}` };
          }

          const hasContent =
            searchResult.answer || searchResult.abstract || searchResult.results.length > 0;

          if (!hasContent) {
            return {
              content: `No results found for: "${toolCall.args.query}". DuckDuckGo Instant Answer returned nothing — try a more specific query.`,
            };
          }

          const lines: string[] = [];
          if (searchResult.heading) lines.push(`**${searchResult.heading}**`);
          if (searchResult.answer) lines.push(searchResult.answer);
          if (searchResult.definition) lines.push(`Definition: ${searchResult.definition}`);
          if (searchResult.abstract) lines.push(searchResult.abstract);
          if (searchResult.abstractUrl) lines.push(`Source: ${searchResult.abstractUrl}`);

          const related = searchResult.results
            .filter((r) => r.type !== 'instant_answer' && r.title)
            .slice(0, 5);
          if (related.length) {
            lines.push('\nRelated:');
            related.forEach((r) => lines.push(`• ${r.title}${r.url ? ` — ${r.url}` : ''}`));
          }

          return { content: lines.join('\n') };
        }

        case 'search_knowledge_base':
        case 'search_knowledge': {
          const kbIds: string[] = [];

          // 1. If specific KB ID provided, use it
          if (toolCall.args.knowledgeBaseId || toolCall.args.id) {
            kbIds.push(toolCall.args.knowledgeBaseId || toolCall.args.id);
          }
          // 2. If context has KB ID, use it
          else if (context?.knowledgeBaseId) {
            kbIds.push(context.knowledgeBaseId);
          }

          // 3. If projectId provided, get all linked KBs
          if (toolCall.args.projectId) {
            try {
              // Resolve project ID if it's a name
              const projectId = await this.resolveProjectId(toolCall.args.projectId);
              if (projectId) {
                const linkedKbs = await tauriAdapter.invoke<any>(
                  'project:getLinkedKnowledgeBases',
                  projectId
                );
                if (linkedKbs && linkedKbs.length > 0) {
                  const linkedIds = linkedKbs.map((kb: any) => kb.id);
                  // Add unique IDs
                  linkedIds.forEach((id: string) => {
                    if (!kbIds.includes(id)) kbIds.push(id);
                  });
                  console.log(
                    `[ToolExecutor] Found ${linkedIds.length} linked knowledge bases for project ${projectId}`
                  );
                }
              }
            } catch (e) {
              console.warn('[ToolExecutor] Failed to fetch linked knowledge bases:', e);
            }
          }

          if (kbIds.length === 0) {
            return {
              content:
                'Error: No knowledge base specified. Please provide a knowledgeBaseId or projectId.',
            };
          }

          // Query all identified KBs in parallel
          const searchPromises = kbIds.map((id) =>
            tauriAdapter
              .invoke('knowledgebase:query', {
                id: id,
                query: toolCall.args.query,
              })
              .then((res) => ({ id, res, error: null }))
              .catch((err) => ({ id, res: null, error: err }))
          );

          const results = await Promise.all(searchPromises);

          // Aggregate results
          let allMatches: any[] = [];
          let totalFound = 0;
          const failedKbs: string[] = [];

          for (const result of results) {
            if ((result as any).error) {
              failedKbs.push((result as any).id);
              console.warn(
                `[ToolExecutor] KB query failed for ${(result as any).id}:`,
                (result as any).error
              );
              continue;
            }
            if ((result as any).res && (result as any).res.results) {
              const matches = (result as any).res.results;
              if (matches.length > 0) {
                // Tag each match with the KB it came from, so the classification
                // step can resolve its owning document within that same scope.
                for (const match of matches) {
                  if (match && typeof match === 'object') {
                    (match as Record<string, unknown>).__kbId = (result as any).id;
                  }
                }
                allMatches = [...allMatches, ...matches];
                totalFound += matches.length;
              }
            }
          }

          // Warn user if some KBs failed
          if (failedKbs.length > 0 && allMatches.length === 0) {
            return {
              content: `Error: Could not query knowledge bases: ${failedKbs.join(', ')}. Please check your connection and try again.`,
            };
          }
          if (failedKbs.length > 0) {
            console.warn(
              `[ToolExecutor] Partial failure: ${failedKbs.length}/${kbIds.length} KBs failed, but got results from others`
            );
          }

          // Sort by score (descending)
          allMatches.sort((a, b) => b.score - a.score);

          // ONE source, ONE result, and no single document may fill the budget.
          // A chunked document used to appear again as its own legacy row, and
          // a long document's chunks could occupy every slot while another
          // selected notebook contributed nothing. The ranking rule lives in
          // `retrievalRanking.ts` (pure, guarded) so this path and any future
          // caller cannot disagree about what "one document" means.
          const uniqueMatches = dedupeRetrievalMatches(allMatches);

          if (uniqueMatches.length > 0) {
            // CLASSIFY BEFORE RENDER (architecture §23). Each result's owning
            // document is resolved within the KB it came from and classified
            // before any of its text reaches the model. Document lists are read
            // once per KB; an unresolvable result renders fail-closed `unknown`.
            const kbDocsCache = new Map<string, RetrievedDocument[]>();
            const kbLineageCache = new Map<string, ReturnType<typeof lineageFromDocuments>>();
            const loadKbDocs = async (kbId: string): Promise<RetrievedDocument[]> => {
              const cachedKb = kbDocsCache.get(kbId);
              if (cachedKb) return cachedKb;
              let docs: RetrievedDocument[] = [];
              try {
                const rows = await tauriAdapter.invoke<RetrievedDocument[]>(
                  'knowledgebase:listDocuments',
                  { id: kbId }
                );
                if (Array.isArray(rows)) docs = rows;
              } catch {
                docs = [];
              }
              kbDocsCache.set(kbId, docs);
              kbLineageCache.set(kbId, lineageFromDocuments(docs));
              return docs;
            };

            const renderedLines: string[] = [];
            for (const r of uniqueMatches as any[]) {
              // Build metadata line for chunk results
              const metadata: string[] = [];
              if (r.score !== undefined) metadata.push(`relevance: ${r.score.toFixed(2)}`);
              if (r.pageNumber !== undefined && r.pageNumber !== null)
                metadata.push(`page ${r.pageNumber}`);
              if (r.source === 'semantic_chunk') metadata.push('semantic search');
              if (r.source === 'keyword_chunk') metadata.push('keyword search');
              if (r.source === 'legacy_document') metadata.push('keyword search');
              // A legacy row whose stored text was raw OOXML stays polluted;
              // the passage is readable because retrieval repaired the markup.
              // Say so, so readable text is never mistaken for a clean
              // extraction and the re-extraction repair is not forgotten.
              if (r.legacyMarkupRepaired === true) {
                metadata.push('legacy text repaired from stored markup — re-extract this source');
              }

              const metaLine = metadata.length > 0 ? ` (${metadata.join(', ')})` : '';

              const kbId = typeof r.__kbId === 'string' ? r.__kbId : '';
              let provenance = UNRESOLVED_RETRIEVAL_PROVENANCE;
              // The OWNING document row, resolved from the result's trusted
              // identity. Its NAME is what the user means by "which document":
              // rendering only the chunk's section title left the model unable
              // to name a source even when it had found the right text
              // (measured live 2026-11-07).
              let owningDocument: RetrievedDocument | null = null;
              if (kbId) {
                const docs = await loadKbDocs(kbId);
                owningDocument = resolveRetrievedDocument(docs, {
                  documentId: r.source === 'legacy_document' ? r.id : undefined,
                  assetId: typeof r.assetId === 'string' ? r.assetId : undefined,
                });
                provenance = renderRetrievedDocumentProvenance(
                  owningDocument,
                  kbLineageCache.get(kbId) ?? null
                );
              }
              // The document's NAME is what the user means by "which document",
              // and its canonical ID is what a tool must pass to reuse it
              // (`attach_meeting_minutes` / `create_meeting_minutes`). The
              // retrieval result used to show neither id nor a way to obtain it,
              // so a meeting-source request could find the text and still have
              // no reference to link. This is app-resolved identity, never a
              // model-invented one.
              const owningDocumentId =
                owningDocument && (owningDocument as any).id
                  ? String((owningDocument as any).id).trim()
                  : '';
              const documentLine =
                owningDocument?.name && String(owningDocument.name).trim()
                  ? `**Document: ${String(owningDocument.name).trim()}**\n` +
                    (owningDocumentId ? `Document ID: ${owningDocumentId}\n` : '')
                  : '';

              renderedLines.push(
                `${documentLine}**${r.name}**${metaLine}\n${provenance}\n${r.preview}`
              );
            }
            const matchesText = renderedLines.join('\n\n');

            // Say what ACTUALLY ran. A semantic hit used to make this line say
            // "semantic chunk search" while the result set also contained
            // keyword hits from text documents that have no semantic index —
            // the same false-description class the Rust `retrieval_info` fixed.
            const sources = new Set(uniqueMatches.map((r: any) => r.source));
            const searchMethod =
              sources.has('semantic_chunk') && sources.has('legacy_document')
                ? 'semantic chunk search plus keyword search over text documents'
                : sources.has('semantic_chunk')
                  ? 'semantic chunk search'
                  : 'keyword search';

            return {
              content:
                `Found ${uniqueMatches.length} matching document(s) across ${kbIds.length} notebook(s) using ${searchMethod}:\n\n` +
                `${matchesText}\n\n` +
                'When you answer from these results, name the source document(s) shown above exactly as stored ' +
                '(the "Document:" line). Never invent or guess a document name. A project register row is not ' +
                'a source document; cite a document only from these results.',
            };
          }

          return { content: 'No matching documents found in the selected notebooks.' };
        }

        case 'send_telegram_message': {
          const raw = (toolCall.args.message || toolCall.args.text || '') as string;

          // Presence-aware delivery: chat bubble at the desk, an OS toast when
          // nearby, Telegram when away — see atlasMessenger.ts. The quality gate
          // inside it applies regardless of channel; a small local model authors
          // this text and a garbled/half-finished alert must never reach the user.
          const result = await deliverAtlasMessage({
            text: raw,
            project: toolCall.args.project as string | undefined,
            reason: toolCall.args.reason as string | undefined,
          });

          switch (result.status) {
            case 'blocked':
              // Intentional non-send: classify as skipped so it is NOT logged as a
              // successful action and never surfaces a "sent" toast to the user.
              return {
                content:
                  `Telegram alert BLOCKED — ${result.reason}. Do NOT resend the same text. ` +
                  `Only alert the user when you can write a COMPLETE, understandable sentence that names ` +
                  `the project, the concrete problem, and why it matters right now. If you cannot, output {"action":"none"}.`,
                metadata: { skipped: true, reason: 'alert_blocked' },
              };
            case 'duplicate':
              // Suppress repeats — Atlas re-observes on every loop and used to re-send
              // the identical alert each cycle.
              return {
                content:
                  'Telegram alert SUPPRESSED — an identical/near-identical alert was already sent to the user recently. Do not repeat it; take a different action or output {"action":"none"}.',
                metadata: { skipped: true, reason: 'alert_duplicate' },
              };
            case 'telegram_failed':
              return {
                content:
                  'Telegram push failed — bot not configured or no chat history yet. Ask the user to send the bot a message first.',
                metadata: { isError: true },
              };
            case 'sent':
              return { content: `Notification sent (${result.channel}): "${result.text}"` };
          }
          // Exhaustive above (AtlasDeliveryResult is a closed union) — this is
          // unreachable, just satisfying static fallthrough analysis.
          return { content: 'Notification delivery status unknown.', metadata: { isError: true } };
        }

        case 'list_knowledge_bases': {
          // Project-scoped form. Under a project-cloud grant the egress gate
          // injects `projectId`, so this can never enumerate another project's
          // notebooks; the global list below is reachable only when the turn is
          // not project-scoped (portfolio/local).
          const requestedProject =
            toolCall.args.projectId || context?.namedProjectId || context?.projectId;
          if (requestedProject) {
            const projectId = await this.resolveProjectId(requestedProject);
            if (!projectId) {
              return {
                content:
                  `Error: could not resolve "${String(requestedProject)}" to a project, ` +
                  'so its linked notebooks were not listed. Nothing was changed.',
                metadata: { notApplied: true },
              };
            }
            const linked =
              (await tauriAdapter.invoke<any[]>('project:getLinkedKnowledgeBases', projectId)) || [];
            if (linked.length === 0) {
              return {
                content:
                  'No notebooks are linked to this project. Nothing was changed. ' +
                  'Link a notebook to the project, or upload the documents into one first.',
              };
            }
            const rows = await Promise.all(
              linked.map(async (kb: any) => {
                let docs: any[] = [];
                try {
                  docs = (await tauriAdapter.invoke<any[]>('knowledgebase:listDocuments', kb.id)) || [];
                } catch {
                  docs = [];
                }
                const newest = docs.reduce(
                  (acc: number, d: any) => Math.max(acc, Number(d?.updatedAt || d?.createdAt || 0)),
                  0
                );
                return {
                  id: String(kb.id),
                  name: String(kb.name ?? '(unnamed)'),
                  count: docs.length,
                  newest,
                };
              })
            );
            rows.sort((a, b) => b.newest - a.newest);
            return {
              content:
                `Found ${rows.length} notebook(s) linked to this project:\n` +
                rows
                  .map(
                    (r) =>
                      `- ${r.name} (ID: ${r.id}) — ${r.count} document(s)` +
                      (r.newest > 0
                        ? `, newest ${new Date(r.newest).toISOString().slice(0, 10)}`
                        : '')
                  )
                  .join('\n') +
                '\nTo read them, call search_knowledge_base with this project as projectId. ' +
                'A notebook can be linked to the project and still hold documents the registers do not.',
            };
          }
          result = await tauriAdapter.invoke<any>('knowledgebase:list', undefined);
          if (!result || result.length === 0) return { content: 'No knowledge bases found.' };
          return {
            content:
              `Found ${result.length} knowledge bases:\n` +
              result.map((kb: any) => `- ${kb.name} (ID: ${kb.id})`).join('\n'),
          };
        }

        case 'get_knowledge_base': {
          const allKbs = (await tauriAdapter.invoke<any>('knowledgebase:list', undefined)) || [];
          const kb = allKbs.find((k: any) => k.id === toolCall.args.id);
          if (!kb)
            return { content: `Error: Knowledge base with ID ${toolCall.args.id} not found.` };
          const docs = (await tauriAdapter.invoke<any>('knowledgebase:listDocuments', kb.id)) || [];
          return {
            content: `Knowledge Base: ${kb.name}\nDocuments: ${docs.length}\nDescription: ${kb.description || 'None'}`,
          };
        }

        case 'list_vision_assets': {
          const projectId = toolCall.args.projectId || context?.projectId || null;
          const rows =
            (await tauriAdapter.invoke<any[]>('vision_reanalysis_candidates', {
              projectId,
              limit: 100,
            })) || [];
          if (rows.length === 0) {
            return { content: 'No image assets found for this project.' };
          }
          const needs = rows.filter((r: any) => r.needsReanalysis);
          const lines = rows.map((r: any) => {
            const bits = [
              r.needsReanalysis ? '[RE-ANALYSIS]' : '[ok]',
              `${r.name} (asset ${r.assetId})`,
              r.visionModel ? `model: ${r.visionModel}` : 'no analysis recorded',
              r.visionProvider ? `provider: ${r.visionProvider}` : null,
              r.needsReanalysis && r.reanalysisReason ? `— ${r.reanalysisReason}` : null,
            ];
            return '- ' + bits.filter(Boolean).join(' ');
          });
          return {
            content:
              `Image assets (${rows.length}); ${needs.length} need re-analysis:\n` +
              lines.join('\n'),
          };
        }

        case 'reanalyze_image': {
          const assetId = toolCall.args.assetId || toolCall.args.id;
          if (!assetId) {
            return {
              content: 'Error: reanalyze_image needs an assetId (from list_vision_assets). Nothing was changed.',
              metadata: { notApplied: true },
            };
          }
          const projectId = toolCall.args.projectId || context?.projectId;
          // A project-bound write: honour the Frozen/Closed authority boundary
          // on the RESOLVED project before anything is queued.
          if (projectId) {
            const lifecycleBlock = await blockMutationForProjectId(projectId);
            if (lifecycleBlock) {
              return { content: lifecycleBlock.content, metadata: lifecycleBlock.metadata };
            }
          }
          try {
            const res = await tauriAdapter.invoke<any>('vision_reanalyze', {
              assetId,
              projectId: projectId ?? null,
            });
            return {
              content:
                `Queued re-analysis of "${res.name}" with the current vision provider ` +
                `(job ${res.jobId}); the previous model was ${res.previousVisionModel || 'not recorded'}. ` +
                `The analysis runs in the background and the Notebook will update when it finishes — this is queued, not finished.`,
              metadata: { applied: true, assetId: res.assetId, jobId: res.jobId },
            };
          } catch (e) {
            // The Rust refusal already ends with the `wasApplied` contract
            // sentence; the `Error:` prefix is the backstop for an IPC failure.
            return {
              content: `Error: ${e instanceof Error ? e.message : String(e)}`,
              metadata: { notApplied: true },
            };
          }
        }

        case 'update_event': {
          // `eventId` is reassigned below once the row is resolved; see the
          // `update_project` note — `prefer-const` reports per variable and a
          // destructuring declaration cannot be partly const.
          /* eslint-disable prefer-const */
          let {
            id: eventId,
            _needsEventLookup,
            _eventTitle,
            targetName: eventTargetName,
            ...eventData
          } = toolCall.args;
          /* eslint-enable prefer-const */

          // Same rule as update_task: resolve the row positively or refuse. The
          // fallback here was "most recently updated event", with the same
          // consequence — a batch of title-only updates all landing on one row.
          {
            const { reference, usedTitleAsLookup } = pickUpdateReference({
              id: eventId,
              targetName: eventTargetName ?? _eventTitle,
              title: eventData.title,
            });
            if (usedTitleAsLookup) delete eventData.title;

            const events = (await tauriAdapter.invoke<any[]>('event:list', {})) || [];
            let target = resolveWriteTarget(events, reference, (e: any) => e.title, 'event');
            // Same active-project tie-breaker as update_task: only narrows an
            // existing ambiguity, never a pre-filter.
            if (target.kind === 'ambiguous' && context?.projectId) {
              const inActive = target.candidates.filter(
                (e: any) => e.projectId === context.projectId
              );
              if (inActive.length === 1) {
                target = { kind: 'resolved', entity: inActive[0], matchedOn: 'exact' };
              }
            }
            if (target.kind !== 'resolved') {
              return { content: target.message, metadata: { notApplied: true } };
            }
            eventId = target.entity.id;
            console.log(
              `[ToolExecutor] update_event → "${(target.entity as any).title}" (${eventId}) via ${target.matchedOn}`
            );
          }

          // Capture previous state for undo support
          const prevEventState = await this.fetchPreviousState('event', eventId);

          result = await tauriAdapter.invoke<any>('event_update', {
            id: eventId,
            data: eventData,
          });
          if (!result) return { content: `Error: Event with ID ${eventId} not found.` };

          emitDataChanged({ type: 'event', action: 'update', id: eventId });

          // Build a descriptive response
          const eventUpdates: string[] = [];
          if (eventData.type) eventUpdates.push(`Type: ${eventData.type}`);
          if (eventData.title) eventUpdates.push(`Title: ${eventData.title}`);

          return {
            content: `Successfully updated event "${result.title}"${eventUpdates.length > 0 ? ` (${eventUpdates.join(', ')})` : ''} (ID: ${result.id})`,
            previousState: prevEventState,
          };
        }

        case 'delete_event':
          return this.runDelete(toolCall.name, toolCall.args, context);

        case 'global_search':
          result = await tauriAdapter.invoke<any>('search:global', toolCall.args.query);
          if (!result || result.length === 0)
            return { content: `No results found for "${toolCall.args.query}".` };
          return {
            content:
              `Found ${result.length} results for "${toolCall.args.query}":\n` +
              result
                .slice(0, 10)
                // Rust `search_global` emits `{ id, name, type }` for all four row
                // kinds — projects, tasks, notes, events. This read `r.title` and
                // `r.projectId`, neither of which that command has ever returned, so
                // EVERY result rendered as "- [task] undefined" and Atlas's only
                // advertised general search answered with a list of `undefined`.
                // `||` not `??`: a blank name must fall through to the id, not
                // render as an empty label. The id is included because a search hit
                // Atlas cannot then address is a hit it has to invent an id for.
                .map((r: any) => `- [${r.type}] ${r.name || r.title || '(untitled)'} (ID: ${r.id})`)
                .join('\n') +
              (result.length > 10 ? `\n... and ${result.length - 10} more results` : ''),
          };

        case 'get_project_context':
          result = await tauriAdapter.invoke<any>('ai:getProjectContext', toolCall.args.projectId);
          if (!result || !result.project)
            return { content: `Error: Project with ID ${toolCall.args.projectId} not found.` };
          return {
            content:
              `Project Context for "${result.project.name}":\n` +
              `Status: ${result.project.status} | Type: ${result.project.type}\n` +
              `Tasks: ${result.taskSummary.total} total (${result.taskSummary.done} done, ${result.taskSummary.inProgress} in progress)\n` +
              `Notes: ${result.notes.length} | Events: ${result.events.length}\n` +
              `Knowledge Bases: ${result.knowledgeBases.length}\n` +
              `Finance: ${result.financeSummary?.totalBudgetHours || 0}h budget, ${result.financeSummary?.totalActualHours || 0}h actual\n` +
              `Deliverables: ${result.deliverablesSummary?.total || 0} total (${result.deliverablesSummary?.inProgress || 0} in progress, ${result.deliverablesSummary?.overdue || 0} overdue)\n\n` +
              `Recent Tasks:\n${
                result.tasks
                  .slice(0, 5)
                  .map(
                    (t: any) =>
                      `- [${t.status}] ${t.title}` +
                      (typeof t.dueDate === 'number' ? ` (due ${formatTimestampAsDate(t.dueDate)})` : '')
                  )
                  .join('\n') || 'None'
              }\n(Summary only — call list_tasks for every task with its id and dates.)`,
          };

        case 'get_project_overview': {
          // B2 — the deterministic, READ-ONLY project roll-up. This handler
          // never calls a write command, never records a listing and never
          // touches a row. The project is bound before the first read; the
          // gather uses existing commands only.
          const overviewArgs = (toolCall.args ?? {}) as Record<string, unknown>;
          const overviewMode = parseOverviewMode(overviewArgs.mode);
          const overviewAnalysis = overviewArgs.analysis === true;
          if (overviewMode === null) {
            return {
              content:
                'Error: "mode" must be "status", "briefing" or "review". I did not read an overview, ' +
                'because an unrecognised mode would return a different answer than the one asked for. ' +
                'Nothing was changed.',
              metadata: { notApplied: true, outcomeCode: 'INVALID_ARGUMENT' },
            };
          }
          const binding = await resolveOverviewProjectBinding(overviewArgs, context);
          if (!binding.ok) {
            return {
              content: binding.content,
              metadata: {
                notApplied: true,
                outcomeCode: binding.code,
                ...(binding.candidates ? { projectCandidates: binding.candidates } : {}),
              },
            };
          }

          let baseline: ReviewBaseline;
          const sinceRaw = overviewArgs.since;
          if (sinceRaw !== undefined && sinceRaw !== null && String(sinceRaw).trim() !== '') {
            const at = parseOverviewSince(sinceRaw);
            if (at === null) {
              return {
                content:
                  'Error: "since" must be an ISO date/time (for example 2026-10-01) or epoch ' +
                  'milliseconds. I did not read an overview, because a boundary I cannot parse ' +
                  'would answer a different question. Nothing was changed.',
                metadata: { notApplied: true, outcomeCode: 'INVALID_ARGUMENT' },
              };
            }
            baseline = { mode: 'explicit', at };
          } else {
            const recorded = await loadProjectReviewMark(binding.id);
            baseline = recorded ? { mode: 'recorded', mark: recorded } : { mode: 'none' };
          }

          try {
            // The deterministic answer is a REPLY, so it follows the existing AI
            // response-language rule (auto = the operator's own message language),
            // never the interface chrome language as authority.
            const overviewLanguage = resolveOutputLanguage(
              String(context?.trustedUserMessage ?? context?.rawUserMessage ?? '')
            );
            const overview = await gatherProjectOverview({
              projectId: binding.id,
              baseline,
              now: Date.now(),
              mode: overviewMode,
              // A broad analysis uses the document-led profile and reads every
              // linked Notebook; a review keeps its 5,000-char review profile.
              analysis: overviewAnalysis,
              // Evidence ranking only. The instruction is never treated as
              // authority here; the read is project-scoped regardless.
              requestText: String(context?.trustedUserMessage ?? context?.rawUserMessage ?? ''),
              language: overviewLanguage,
            });
            // A failed briefing source is UNKNOWN, not empty — and it must not
            // let a partially-informed briefing advance the completed-review
            // baseline. The base coverage and the briefing sources are counted
            // together here.
            const briefingFailures: Array<{ source: string; error: string }> = [];
            if (overview.briefing) {
              if (overview.briefing.sources.commitments.state === 'failed') {
                briefingFailures.push({
                  source: 'commitments',
                  error: overview.briefing.sources.commitments.error ?? 'no reason recorded',
                });
              }
              if (overview.briefing.sources.communications.state === 'failed') {
                briefingFailures.push({
                  source: 'communications',
                  error: overview.briefing.sources.communications.error ?? 'no reason recorded',
                });
              }
              if (overview.briefing.sources.mailboxState.state === 'failed') {
                briefingFailures.push({
                  source: 'mailbox_sync',
                  error: overview.briefing.sources.mailboxState.error ?? 'no reason recorded',
                });
              }
            }
            // A briefing whose mailbox coverage is not a successful read is not
            // a complete briefing: the correspondence section cannot claim
            // coverage. It must not advance the completed-review baseline.
            const briefingCoverageUnknown =
              overview.briefing !== undefined &&
              overview.briefing.sources.mailboxState.state === 'read' &&
              overview.briefing.sources.mailbox.state !== 'read_ok';
            const failedSources = [...overview.coverage.failed, ...briefingFailures].map(
              (failure) => ({ source: failure.source, error: failure.error })
            );
            const partial = failedSources.length > 0 || briefingCoverageUnknown;
            // Increment 1C — the review metadata. `reviewAnalysis` is TRANSIENT:
            // the controller consumes it for an authorised interpretation and
            // strips it before persistence, so neither the evidence text nor the
            // fact digest is ever written into a conversation row or a backup.
            const review = overview.review;
            const reviewMetadata = review
              ? {
                  review: true,
                  reviewActionTotals: review.totals,
                  reviewEvidence: {
                    profile: review.evidence.profile,
                    budgetChars: review.evidence.budgetChars,
                    usedChars: review.evidence.usedChars,
                    selectedTotal: review.evidence.selectedTotal,
                    sourceIdCount: review.evidence.sourceIds.length,
                    sections: review.evidence.sections,
                    omittedTypes: review.evidence.omittedTypes,
                    truncatedSections: review.evidence.truncatedSections,
                    unavailable: review.evidence.unavailable,
                    ...(review.evidence.notebooks
                      ? { linkedNotebooks: review.evidence.notebooks }
                      : {}),
                  },
                  ...(overview.reviewAnalysisInput
                    ? {
                        reviewAnalysis: {
                          projectId: binding.id,
                          projectName: binding.name,
                          requestText: String(
                            context?.trustedUserMessage ?? context?.rawUserMessage ?? ''
                          ),
                          factsDigest: overview.reviewAnalysisInput.factsDigest,
                          evidenceText: overview.reviewAnalysisInput.evidenceText,
                          sources: overview.reviewAnalysisInput.sources,
                          ...(overview.reviewAnalysisInput.notebooks
                            ? { notebooks: overview.reviewAnalysisInput.notebooks }
                            : {}),
                          ...(overview.reviewAnalysisInput.coverageSources
                            ? { coverageSources: overview.reviewAnalysisInput.coverageSources }
                            : {}),
                          ...(overview.reviewAnalysisInput.latestMeetingDocument
                            ? {
                                latestMeetingDocument:
                                  overview.reviewAnalysisInput.latestMeetingDocument,
                              }
                            : {}),
                          ...(overview.reviewAnalysisInput.meetingDocumentsNotInRegister
                            ? {
                                meetingDocumentsNotInRegister:
                                  overview.reviewAnalysisInput.meetingDocumentsNotInRegister,
                              }
                            : {}),
                          ...(overview.reviewAnalysisInput.newestRegisterMeetingDateIso
                            ? {
                                newestRegisterMeetingDateIso:
                                  overview.reviewAnalysisInput.newestRegisterMeetingDateIso,
                              }
                            : {}),
                          ...(overview.reviewAnalysisInput.reconciliationScope
                            ? {
                                reconciliationScope:
                                  overview.reviewAnalysisInput.reconciliationScope,
                              }
                            : {}),
                          ...(overview.reviewAnalysisInput.sourceFreshness
                            ? { sourceFreshness: overview.reviewAnalysisInput.sourceFreshness }
                            : {}),
                          ...(overview.reviewAnalysisInput.deterministicSummary
                            ? {
                                deterministicSummary:
                                  overview.reviewAnalysisInput.deterministicSummary,
                              }
                            : {}),
                          ...(overview.reviewAnalysisInput.deterministicPriorities
                            ? {
                                deterministicPriorities:
                                  overview.reviewAnalysisInput.deterministicPriorities,
                              }
                            : {}),
                        },
                      }
                    : {}),
                }
              : {};
            return {
              content: renderProjectOverview(overview, overviewLanguage),
              metadata: {
                projectId: overview.project.id,
                projectName: overview.project.name,
                generatedAt: overview.generatedAt,
                readOnly: true,
                overviewMode,
                ...(overviewAnalysis ? { projectAnalysis: true } : {}),
                ...(overviewMode === 'briefing' ? { briefing: true } : {}),
                ...reviewMetadata,
                ...(briefingCoverageUnknown ? { briefingCoverageUnknown: true } : {}),
                partial,
                // A partial read must NOT move the review baseline: rows in
                // the failed source were never seen, and advancing past them
                // would hide their changes from the next successful review.
                ...(overview.reviewMark && !partial ? { reviewMark: overview.reviewMark } : {}),
                ...(failedSources.length ? { sourceFailures: failedSources } : {}),
                ...(overview.dataWarnings.length
                  ? {
                      dataWarningCount: overview.dataWarnings.length,
                      dataConflictCount: overview.dataWarnings.filter(
                        (warning) => warning.severity === 'conflict'
                      ).length,
                    }
                  : {}),
              },
            };
          } catch (error) {
            if (error instanceof ProjectOverviewReadError) {
              return {
                content: `Error: ${error.message} Nothing was changed.`,
                metadata: {
                  notApplied: true,
                  isError: true,
                  outcomeCode: error.code,
                },
              };
            }
            return {
              content:
                `Error: the project overview could not be produced ` +
                `(${error instanceof Error ? error.message : String(error)}). Nothing was changed.`,
              metadata: { notApplied: true, isError: true, outcomeCode: 'TOOL_EXECUTION_FAILED' },
            };
          }
        }

        // Finance tools
        case 'get_finance_summary':
          result = await tauriAdapter.invoke<any>('finance_row_get_summary', {
            projectId: toolCall.args.projectId,
          });
          return {
            content: result
              ? `Finance: BAC=${result.totalBudgetHours}h, AC=${result.totalActualHours}h, CPI=${result.weightedCpi?.toFixed(2)}`
              : 'No finance data',
          };

        case 'create_finance_row': {
          // Used to pass args.projectId straight through with no validation at
          // all — an undefined project silently reached finance_row_create.
          // The hours ledger is money; it gets the same resolution as every
          // other register.
          const frProjRes = await resolveTargetProject(toolCall.args, context);
          if (frProjRes.kind !== 'resolved') return projectResolutionError(frProjRes);
          // P2-2A/2B (v3.79.20 HIGH-2) — budget/actual hours and progress are
          // canonical quantities. A model may not invent them on a create.
          const frCreateFields: Record<string, unknown> = {
            budgetHours: toolCall.args.budgetHours,
            actualHours: toolCall.args.actualHours,
            progressPercent: toolCall.args.progressPercent,
          };
          dropModelInferredFields(
            frCreateFields,
            { budgetHours: 'quantity', actualHours: 'quantity', progressPercent: 'quantity' },
            context?.rawUserMessage
          );
          result = await tauriAdapter.invoke<any>('finance_row_create', {
            projectId: frProjRes.id,
            name: toolCall.args.name,
            budgetHours: frCreateFields.budgetHours ?? 0,
            actualHours: frCreateFields.actualHours ?? 0,
            progressPercent: frCreateFields.progressPercent ?? 0,
          });
          return { content: `Finance row "${result?.name || 'new row'}" added${frCreateFields.budgetHours ? ` (budget: ${frCreateFields.budgetHours}h)` : ''}.` };
        }

        case 'update_finance_row': {
          // v3.79.20 (MEDIUM-1): this handler used to pass `args.id` straight
          // through and trust whatever came back. A fabricated id made the Rust
          // command's UPDATE affect zero rows, and the executor still reported
          // success. The row is now resolved positively (exactly one, or a
          // refusal), the update's own result is checked, and the stored row is
          // read back before any success is composed.
          const frUpdProj = await resolveTargetProject(toolCall.args, context);
          if (frUpdProj.kind !== 'resolved') return projectResolutionError(frUpdProj);
          const frUpdTarget = await resolveRegisterTarget({
            channel: 'finance_row_list',
            entityLabel: 'finance row',
            args: { ...(toolCall.args as Record<string, any>), projectId: frUpdProj.id },
            lookupKeys: ['name', 'code'],
            labelOf: (r) => (typeof r.name === 'string' && r.name.trim() ? r.name : (r.code || '(unnamed row)')),
            context,
          });
          if (!frUpdTarget.ok) {
            return {
              content: frUpdTarget.message,
              metadata: { notApplied: true, ...targetResolutionMeta(frUpdTarget.resolution) },
            };
          }
          const frUpdRow = frUpdTarget.row as Record<string, any>;
          const frUpdData: Record<string, any> = {};
          const usedNameAsLookup = !toolCall.args.id && typeof toolCall.args.name === 'string' && toolCall.args.name.trim() !== '';
          if (typeof toolCall.args.name === 'string' && !usedNameAsLookup) frUpdData.name = toolCall.args.name;
          if (toolCall.args.budgetHours !== undefined) frUpdData.budgetHours = toolCall.args.budgetHours;
          if (toolCall.args.actualHours !== undefined) frUpdData.actualHours = toolCall.args.actualHours;
          if (toolCall.args.progressPercent !== undefined) frUpdData.progressPercent = toolCall.args.progressPercent;
          // P2-2A/2B (v3.79.20 HIGH-2) — CREATE/UPDATE symmetry for the hours.
          dropModelInferredFields(
            frUpdData,
            { budgetHours: 'quantity', actualHours: 'quantity', progressPercent: 'quantity' },
            context?.rawUserMessage
          );
          if (Object.keys(frUpdData).length === 0) {
            return {
              content: `Nothing to change on finance row "${frUpdRow?.name ?? frUpdTarget.id}". Nothing was changed.`,
              metadata: { notApplied: true },
            };
          }
          const frNoop = diffUpdate(frUpdRow, frUpdData, String(frUpdRow?.name ?? 'finance row'));
          if (frNoop.isNoOp) return { content: frNoop.message, metadata: { notApplied: true } };
          result = await tauriAdapter.invoke<any>('finance_row_update', {
            id: frUpdTarget.id,
            data: frUpdData,
          });
          if (!result) {
            return {
              content: `Error: finance row "${frUpdRow?.name ?? frUpdTarget.id}" was not updated — the row no longer exists. Nothing was changed.`,
              metadata: { notApplied: true },
            };
          }
          // Read back the STORED row; report it, never the request.
          const frReadBack = await tauriAdapter.invoke<any>('finance_row_get', frUpdTarget.id);
          if (!frReadBack) {
            return {
              content: `Error: finance row "${frUpdRow?.name ?? frUpdTarget.id}" could not be read back after the update. Nothing was changed.`,
              metadata: { notApplied: true },
            };
          }
          emitDataChanged({ type: 'all', action: 'update', id: frUpdTarget.id });
          return {
            content: `Finance row "${frReadBack.name || frUpdRow?.name || frUpdTarget.id}" updated.`,
            metadata: targetResolutionMeta(frUpdTarget.resolution),
          };
        }

        case 'delete_finance_row':
          return this.runDelete(toolCall.name, toolCall.args, context);

        // Deliverable tools
        case 'get_deliverable_summary':
          result = await tauriAdapter.invoke<any>('deliverable_get_summary', {
            projectId: toolCall.args.projectId,
          });
          return {
            content: result
              ? `Deliverables: ${result.total} total, ${result.inProgress} in progress, ${result.overdue} overdue`
              : 'No deliverables',
          };

        case 'delete_deliverable':
          return this.runDelete(toolCall.name, toolCall.args, context);

        case 'link_knowledge_base_to_project':
          await tauriAdapter.invoke<any>('project:linkKnowledgeBase', {
            projectId: toolCall.args.projectId,
            knowledgeBaseId: toolCall.args.knowledgeBaseId,
          });
          emitDataChanged({ type: 'project', action: 'update', id: toolCall.args.projectId });
          return { content: `Successfully linked knowledge base to project.` };

        case 'unlink_knowledge_base_from_project':
          await tauriAdapter.invoke<any>('project:unlinkKnowledgeBase', {
            projectId: toolCall.args.projectId,
            knowledgeBaseId: toolCall.args.knowledgeBaseId,
          });
          emitDataChanged({ type: 'project', action: 'update', id: toolCall.args.projectId });
          return { content: `Successfully unlinked knowledge base from project.` };

        case 'get_dashboard_insights': {
          /* eslint-disable prefer-const */
          let {
            focus = 'overview',
            projectContext = '',
            dateContext = '',
            projectId,
            taskStatus,
            dateFrom,
            dateTo,
          } = toolCall.args;
          /* eslint-enable prefer-const */

          // Resolve project ID if provided
          if (projectId) {
            const resolvedId = await this.resolveProjectId(projectId);
            if (resolvedId) projectId = resolvedId;
          }

          // Aggregation phase - filter by project if specified
          const projects = (await tauriAdapter.invoke<Project[]>('project:list', undefined)) || [];

          // Optimization: Fetch all tasks in one go if possible
          let allTasks: any[] = [];
          if (projectId) {
            allTasks = (await tauriAdapter.invoke<any>('task:list', { projectId })) || [];
          } else {
            allTasks = (await tauriAdapter.invoke<any>('task:list', {})) || [];
          }

          // Filter tasks by status if specified
          let filteredTasks = allTasks;
          if (taskStatus) {
            const now = new Date();
            switch (taskStatus) {
              case 'pending':
                filteredTasks = allTasks.filter((t) => t.status === 'todo');
                break;
              case 'in-progress':
                filteredTasks = allTasks.filter((t) => t.status === 'in-progress');
                break;
              case 'completed':
                filteredTasks = allTasks.filter((t) => isCompletedTask(t));
                break;
              case 'overdue':
                filteredTasks = allTasks.filter(
                  (t) => isOpenTask(t) && t.dueDate && new Date(t.dueDate) < now
                );
                break;
            }
          }

          // Filter tasks by date range if specified
          if (dateFrom || dateTo) {
            const fromDate = dateFrom ? new Date(dateFrom) : new Date(0);
            const toDate = dateTo ? new Date(dateTo) : new Date();
            filteredTasks = filteredTasks.filter((t) => {
              const taskDate = t.dueDate
                ? new Date(t.dueDate)
                : t.createdAt
                  ? new Date(t.createdAt)
                  : null;
              return taskDate && taskDate >= fromDate && taskDate <= toDate;
            });
          }

          // Get events for the next 14 days
          const start = new Date();
          const end = new Date();
          end.setDate(end.getDate() + 14);

          const events =
            (await tauriAdapter.invoke<any>('event:list', {
              startDate: start.getTime(),
              endDate: end.getTime(),
            })) || [];

          const notes = (await tauriAdapter.invoke<any>('note:list', {})) || [];
          const recentNotes = [...notes]
            .sort(
              (a: any, b: any) =>
                new Date(b.updatedAt || b.createdAt).getTime() -
                new Date(a.updatedAt || a.createdAt).getTime()
            )
            .slice(0, 5);

          // RAG Context — always run to ground insights in uploaded documents
          let ragContext = '';
          const ragQuery =
            focus && focus !== 'overview'
              ? focus
              : 'project status tasks deadlines risks decisions';
          const searchResult = await ragService.query({
            query: ragQuery,
            maxResults: 5,
            projectId: projectId || undefined,
          });
          if (searchResult.success && searchResult.context) {
            ragContext = `\nRelevant Documents:\n${searchResult.context.contextText}\n`;
          }

          // Living Brief Context
          let briefContext = '';
          if (projectId) {
            const brief = getProjectBrief(projectId);
            if (brief) {
              const briefLabel = isLegacyBriefNarrative(brief)
                ? 'Legacy project brief (historical, non-canonical)'
                : 'Project Brief';
              briefContext = `\n${briefLabel} (${brief.currentStatus}):\n${brief.overview}\nGoals: ${brief.goals.join(', ')}\n`;
            }
          }

          // Build context for AI with filter information
          const filterInfo = [];
          if (projectContext) filterInfo.push(`Project: ${projectContext}`);
          if (dateContext) filterInfo.push(`Time period: ${dateContext}`);
          if (taskStatus) filterInfo.push(`Task status filter: ${taskStatus}`);

          const systemPrompt = `${buildAtlasAgentPrompt('You are producing a workspace intelligence report.')}

Analyze the provided workspace data and document context to produce a sharp, actionable intelligence report.
Focus: ${focus}.
${filterInfo.length > 0 ? `Active filters: ${filterInfo.join(', ')}` : ''}

IMPORTANT: A live status strip already shows raw counts of overdue, blocked, and due-today tasks. Do NOT restate those counts. Go deeper instead.

CRITICAL — NO FABRICATION:
- You MUST ONLY reference projects, tasks, people, deadlines, and events that are EXPLICITLY NAMED in the data provided below.
- NEVER invent project names, task titles, person names, teams, or specific scenarios that are not in the data.
- NEVER fabricate details like "Q2 roadmap", "Engineering Lead", "cross-functional sign-off", or "User Journey Redesign" unless those exact terms appear in the data.
- If the workspace has few or no tasks, events, or documents, acknowledge that honestly — don't invent content to fill the report.
- If you cannot form meaningful insights from sparse data, say so briefly rather than fabricating.

Your report must cover ONLY what the data supports:
1. **Root causes & patterns** — WHY are tasks overdue or stalled? Only if there ARE overdue/stalled tasks in the data. Identify the underlying pattern from REAL data, not invented scenarios.
2. **Deadline pressure ahead** — upcoming deadline clusters from ACTUAL deadlines in the data. Do not invent calendar crunch periods if there are no deadlines.
3. **Document & knowledge signals** — key themes from ACTUAL uploaded documents in the RAG context. If no documents are provided, skip this section entirely.
4. **Recommended next actions** — 2-3 specific actions based on REAL tasks/projects in the data. Name only tasks/projects that exist in the data.

Use Markdown with bold headers. Be direct, specific, and analytical. Aim for 200-400 words — strategic depth grounded in real data, not a status recount or fictional narrative.`;

          const overdueTasks = filteredTasks.filter(
            (t) => isOpenTask(t) && t.dueDate && new Date(t.dueDate) < new Date()
          );
          const upcomingDeadlines = filteredTasks
            .filter((t) => isOpenTask(t) && t.dueDate && new Date(t.dueDate) >= new Date())
            .sort((a, b) => new Date(a.dueDate).getTime() - new Date(b.dueDate).getTime());

          const userPrompt = `Workspace Data Overview:
- Projects: ${projects.length} (${projects.map((p: any) => p.name).join(', ')})
- Tasks: ${filteredTasks.length} total, ${overdueTasks.length} overdue
- Deadlines soon: ${
            upcomingDeadlines
              .slice(0, 5)
              .map((t) => `${t.title} (${t.dueDate})`)
              .join(', ') || 'None'
          }
- Events (14 days): ${events.length} upcoming
- Recent Notes: ${recentNotes.map((n: any) => `${n.title} (${formatDate(n.updatedAt)})`).join(', ') || 'None'}

${briefContext}
${ragContext}

Current focus: ${focus}
${filterInfo.length > 0 ? `Filters applied: ${filterInfo.join(', ')}` : ''}
Generate the intelligence report.`;

          try {
            const result = await ollamaService.executeChatRequest(userPrompt, systemPrompt);
            return { content: result.content };
          } catch (e) {
            return {
              content: `Error generating insights: ${e instanceof Error ? e.message : String(e)}`,
            };
          }
        }

        case 'analyze_and_create_tasks': {
          const { projectId, criteria, maxTasks = 5 } = toolCall.args;
          // Creates task rows straight through `task:create`, so the central
          // lifecycle gate (register-named tools only) never saw it: on a Frozen
          // or Closed project this generated and wrote tasks (found in the
          // 3.67.1 review). Refused here, before a model call is spent.
          const actLifecycle = await blockMutationForProjectId(projectId);
          if (actLifecycle) return { content: actLifecycle.content, metadata: actLifecycle.metadata };

          // 1. Fetch Project Context
          const context = await tauriAdapter.invoke<any>('ai:getProjectContext', projectId);
          if (!context || !context.project)
            return { content: `Error: Project with ID ${projectId} not found.` };

          const project = context.project;
          const tasks = context.tasks || [];
          const notes = context.notes || [];
          const events = context.events || [];

          // 2. Fetch Relevant RAG Context & Living Brief
          let ragContext = '';

          // Always try to get a broad context if no criteria
          const query = criteria || 'project plan requirements risks';
          const searchResult = await ragService.query({
            query,
            maxResults: 5, // Increased from 3
            projectId,
          });
          if (searchResult.success && searchResult.context) {
            ragContext = `\nRelevant Documents:\n${searchResult.context.contextText}\n`;
          }

          // Fetch Living Brief
          let briefContext = '';
          const brief = getProjectBrief(projectId);
          if (brief) {
            const briefLabel = isLegacyBriefNarrative(brief)
              ? 'LEGACY LIVING PROJECT BRIEF (historical, non-canonical)'
              : 'LIVING PROJECT BRIEF';
            briefContext = `\n${briefLabel}:\nOverview: ${brief.overview}\nStatus: ${brief.currentStatus}\nGoals: ${brief.goals.join(', ')}\nMilestones: ${brief.milestones.map((m) => `${m.title} (${m.status})`).join(', ')}\n`;
          }

          // 3. Build Prompt
          const systemPrompt = `${buildAtlasAgentPrompt('You are suggesting the next concrete tasks for a project.')}

Analyze the current project state and suggest concrete, actionable tasks to move it forward.
          
          Return ONLY a JSON array of task objects. Format:
          [
            { 
              "title": "Task Title", 
              "description": "Clear description of what needs to be done", 
              "priority": "high|medium|low", 
              "estimatedHours": number,
              "status": "todo",
              "dueDate": "YYYY-MM-DD" (optional, if deadline is clear)
            }
          ]
          Do not include any other text or markdown formatting.`;

          const userPrompt = `Project: ${project.name}
          Description: ${project.description || 'No description'}
          Status: ${project.status}
          
          ${briefContext}
          
          Current Tasks (${tasks.length}):
          ${tasks.map((t: any) => `- [${t.status}] ${t.title}`).join('\n')}
          
          Upcoming Events:
          ${events
            .slice(0, 5)
            .map((e: any) => `- ${e.title} (${formatDate(e.startDate)})`)
            .join('\n')}
          
          Recent Notes:
          ${notes
            .slice(0, 5)
            .map((n: any) => `- ${n.title}: ${n.content?.substring(0, 500) || 'No content'}`)
            .join('\n')}
          
          ${ragContext ? `Context from Documents:\n${ragContext}` : ''}
          
          ${criteria ? `Focus on: ${criteria}` : 'Analyze gaps and suggest next steps based on the brief and documents.'}
          
          Generate up to ${maxTasks} new tasks that are not duplicates of existing ones.`;

          // 4. Call LLM
          let response: string;
          try {
            const result = await ollamaService.executeChatRequest(userPrompt, systemPrompt);
            response = result.content;
          } catch (e) {
            return {
              content: `Error generating tasks: ${e instanceof Error ? e.message : String(e)}`,
            };
          }

          // 4. Parse Response (using a robust method)
          let newTasks: any[] = [];
          try {
            // Clean markdown code blocks if present
            const cleanJson = response.replace(/```json\n?|\n?```/g, '').trim();
            newTasks = JSON.parse(cleanJson);
          } catch (e) {
            console.warn('[ToolExecutor] JSON parse failed, attempting repair...', response);
            // Simple fallback: try to find array brackets
            const arrayMatch = response.match(/\[.*\]/s);
            if (!arrayMatch) {
              return { content: 'Error: AI response was not valid JSON. ' + response };
            }
            // At this point, arrayMatch is definitely not null due to the early return
            try {
              newTasks = JSON.parse((arrayMatch as RegExpMatchArray)[0]);
            } catch (e2) {
              return { content: 'Error: Failed to parse AI response. ' + response };
            }
          }

          if (!Array.isArray(newTasks)) {
            return { content: 'Error: AI did not return a list of tasks.' };
          }

          // 5. Create Tasks
          const createdTasks: string[] = [];
          const errors: string[] = [];

          for (const task of newTasks.slice(0, maxTasks)) {
            try {
              let dueDateTimestamp: number | undefined;
              if (task.dueDate) {
                // Try to parse the date returned by AI
                dueDateTimestamp = await parseNaturalLanguageDate(task.dueDate);
              }

              const result = await tauriAdapter.invoke<Task>('task:create', {
                projectId,
                title: task.title,
                description: task.description,
                priority: task.priority || 'medium',
                status: task.status || 'todo',
                estimatedHours: task.estimatedHours,
                startDate: new Date().toISOString().split('T')[0], // Start today
                dueDate: dueDateTimestamp,
              });

              if (result) {
                emitDataChanged({ type: 'task', action: 'create', id: result.id });
                // Emit to event bus for AI agents
                eventBus.emit('task:created', { task: result }, projectId);
                createdTasks.push(result.title);
              }
            } catch (e) {
              errors.push(`Failed to create "${task.title}": ${e}`);
            }
          }

          return {
            content:
              `Analysis Complete.\nConfirmed ${createdTasks.length} new tasks:\n${createdTasks.map((t) => `- ${t}`).join('\n')}\n` +
              (errors.length > 0 ? `\nErrors:\n${errors.join('\n')}` : ''),
          };
        }

        // ── READ_SECTION ────────────────────────────────────────────────────────
        // Fetches specific @ref sections from a parsed document ref tree.
        // The model uses this after seeing a compact tree overview to get full
        // content of the sections it needs.
        //
        // Phase 6C: Works from ANY page, not just Notebook. If the tree isn't in
        // the in-memory cache, loads it from SQLite (ref_tree_save/load persistence).
        case 'read_section': {
          const { docId, refs } = toolCall.args as { docId?: string; refs?: string | string[] };

          if (!docId) {
            return { content: 'read_section requires a docId argument.' };
          }
          if (!refs || (Array.isArray(refs) && refs.length === 0)) {
            return { content: 'read_section requires at least one ref (e.g. "@H3").' };
          }

          const refList = Array.isArray(refs) ? refs : [refs];

          // Try in-memory cache first
          let tree = refTreeService.getTree(docId);

          // Phase 6C: If not in memory, load from SQLite — works from any page
          if (!tree) {
            try {
              await refTreeService.preload(docId);
              tree = refTreeService.getTree(docId);
              if (tree) {
                console.log(`[ToolExecutor] read_section: loaded tree for ${docId} from SQLite`);
              }
            } catch (e) {
              console.warn(`[ToolExecutor] read_section: failed to load tree from SQLite:`, e);
            }
          }

          if (!tree) {
            return {
              content: `Document tree for "${docId}" is not available. The document may not have been parsed yet, or the ID may be incorrect.`,
            };
          }

          const sectionContent = refTreeService.getSections(tree, refList);
          const totalTokens = Math.ceil(sectionContent.length / 4);
          console.log(
            `[ToolExecutor] read_section: fetched ${refList.join(',')} from ${docId} (${totalTokens}t)`
          );

          return {
            content: `[SECTIONS from ${tree.title}: ${refList.join(', ')}]\n\n${sectionContent}`,
            metadata: { tool: 'read_section', docId, refs: refList, tokens: totalTokens },
          };
        }

        // ── GENERATED DOCUMENTS ────────────────────────────────────────────────
        case 'update_document_classification': {
          // STAGE 5 — the trusted writer for a source document's durable
          // semantic metadata. The write is a read-modify-write MERGE, so
          // unrelated metadata survives; values are validated against the
          // shared vocabulary; supersession is same-project only.
          const args = toolCall.args as Record<string, any>;
          const documentId = String(args.documentId ?? '').trim();
          if (!documentId) {
            return { content: 'Error: update_document_classification requires documentId. Nothing was changed.', metadata: { notApplied: true } };
          }
          const kbId = String(args.knowledgeBaseId ?? context?.knowledgeBaseId ?? '').trim();
          const projectId = String(args.projectId ?? context?.projectId ?? '').trim();
          if (!kbId) {
            return {
              content: 'Error: no notebook is open, so there is no document library to classify. Nothing was changed.',
              metadata: { notApplied: true },
            };
          }
          if (!projectId) {
            return {
              content: 'Error: no project is in scope, so the document cannot be classified safely. Nothing was changed.',
              metadata: { notApplied: true },
            };
          }
          const blocked = await blockMutationForProjectId(projectId);
          if (blocked) return blocked;
          // The notebook must belong to the gated project — fail closed if it
          // cannot be proved, so the lifecycle gate cannot be aimed at B while
          // the write lands in A's notebook.
          //
          // BLOCKER B4: ownership proof is POSITIVE. An empty linked list proves
          // nothing, so it refuses — the previous `linkedIds.length > 0 && …`
          // let a zero-linked project be used as a gate for a foreign write.
          // The document→knowledge-base half is proved by
          // `classifyStoredDocument`, which reads documents SCOPED to `kbId`
          // (`knowledgebase:listDocuments`) and refuses a document that is not
          // in it; there is no path that trusts a model-supplied documentId on
          // its own.
          try {
            const linked = await tauriAdapter.invoke<any[]>('project_get_linked_knowledge_bases', { id: projectId });
            const linkedIds = (Array.isArray(linked) ? linked : []).map((k: any) =>
              String(k?.id ?? k?.knowledgeBaseId ?? k?.knowledge_base_id ?? '')
            );
            if (!linkedIds.includes(kbId)) {
              return {
                content: 'That notebook is not this project\u2019s document library. Nothing was changed.',
                metadata: { notApplied: true },
              };
            }
          } catch {
            return {
              content: 'The project\u2019s notebooks could not be read, so the document was not classified. Nothing was changed.',
              metadata: { notApplied: true },
            };
          }
          const patch: Record<string, unknown> = {};
          for (const key of [
            'docRole',
            'sourceClass',
            'evidenceBasis',
            'currentness',
            'revision',
            'issuedAt',
            'approved',
            'validFrom',
            'supersedesId',
            'supersededById',
          ]) {
            if (args[key] !== undefined) patch[key] = args[key];
          }
          const result = await classifyStoredDocument({ documentId, knowledgeBaseId: kbId, patch });
          if (!result.ok) {
            return {
              content: `${result.reason ?? 'The classification was refused.'} Nothing was changed.`,
              metadata: { notApplied: true },
            };
          }
          emitDataChanged({ type: 'knowledgebase', action: 'update', id: documentId });
          return { content: `Updated the classification of the document.`, metadata: {} };
        }

        case 'create_document': {
          const {
            title: docTitle,
            content: docBody,
            format: rawFormat,
            knowledgeBaseId: argKbId,
          } = toolCall.args as {
            title?: string;
            content?: string;
            format?: string;
            knowledgeBaseId?: string;
          };

          if (!docTitle?.trim()) return { content: 'Error: create_document requires a title.' };
          if (!docBody?.trim()) return { content: 'Error: create_document requires content.' };

          const kbId = argKbId || context?.knowledgeBaseId;
          if (!kbId) {
            return {
              content:
                'Error: no notebook is open, so there is nowhere to file the document. Open a notebook first, or pass knowledgeBaseId.',
            };
          }

          const allowed = ['pdf', 'docx', 'xlsx', 'md'] as const;
          const format = (allowed as readonly string[]).includes(String(rawFormat).toLowerCase())
            ? (String(rawFormat).toLowerCase() as (typeof allowed)[number])
            : 'pdf';

          // A generated document is a project artifact (it shares the artifact
          // authority family with `create_artifact`). Where a project is in
          // scope, the notebook must BE that project's library — positive
          // ownership proof, the same contract `update_document_classification`
          // uses — and the project must be writable under the ONE lifecycle
          // policy. Making `create_document` reachable from chat without this
          // would have been the only artifact write that ignored Frozen/Closed.
          const docProjectId = String(context?.projectId ?? '').trim();
          if (docProjectId) {
            const lifecycleBlock = await blockMutationForProjectId(docProjectId);
            if (lifecycleBlock) return lifecycleBlock;
            try {
              const linked = await tauriAdapter.invoke<any[]>(
                'project_get_linked_knowledge_bases',
                { id: docProjectId }
              );
              const linkedIds = (Array.isArray(linked) ? linked : []).map((k: any) =>
                String(k?.id ?? k?.knowledgeBaseId ?? k?.knowledge_base_id ?? '')
              );
              if (!linkedIds.includes(kbId)) {
                return {
                  content:
                    'That notebook is not this project\u2019s document library. Nothing was changed.',
                  metadata: { notApplied: true },
                };
              }
            } catch {
              return {
                content:
                  'The project\u2019s notebooks could not be read, so the document was not created. Nothing was changed.',
                metadata: { notApplied: true },
              };
            }
          }

          try {
            // Dynamic import: jsPDF + docx + xlsx are heavy, and most turns never
            // generate a file. This keeps them out of the main chunk.
            const { renderDocumentBytes, bytesToBase64 } = await import('./browserDocGenerator');
            const { bytes, fileName } = await renderDocumentBytes(docTitle, docBody, format);

            const written = await ipc.knowledgebase.writeLibraryFile(
              kbId,
              fileName,
              bytesToBase64(bytes)
            );
            if (!written?.success) return { content: 'Error: failed to write the document file.' };

            // File the Markdown as the searchable source so RAG can still read it,
            // with the real file path in metadata for the library panel to open.
            // `written.fileName` is a UNIQUE storage identity; the requested
            // `fileName` remains the display name, so a repeat never overwrites
            // the bytes an earlier document/revision still references.
            const doc = await tauriAdapter.invoke<any>('knowledgebase:addDocument', {
              knowledgeBaseId: kbId,
              name: fileName,
              content: docBody,
              type: 'text/markdown',
              metadata: {
                generated: true,
                format,
                displayName: fileName,
                storedFileName: written.fileName,
                libraryPath: written.path,
                bytes: written.bytes,
                createdAt: Date.now(),
              },
            });

            emitDataChanged({
              type: 'knowledgebase',
              action: 'create',
              id: (doc as any)?.id || kbId,
            });

            const kb = Math.max(1, Math.round(written.bytes / 1024));
            const storedNote =
              written.fileName && written.fileName !== fileName
                ? ` (stored as ${written.fileName})`
                : '';
            return {
              content: `Created ${fileName}${storedNote} (${format.toUpperCase()}, ${kb} KB) in the notebook library.`,
              metadata: { libraryPath: written.path, format, documentId: (doc as any)?.id },
            };
          } catch (e: any) {
            console.error('[ToolExecutor] create_document failed:', e);
            return { content: `Error generating the document: ${e?.message || String(e)}` };
          }
        }

        // ── 2026-11-10 — the professional file toolset ───────────────────────
        // Every operation below resolves the project and every source through
        // the project's linked Notebooks, produces a real file with the ONE
        // bounded worker, verifies it, files it and links a Work Product.
        case 'annotate_pdf':
          return handleProfessionalFileTool('annotate_pdf', 'pdf.annotate', toolCall.args as Record<string, any>, context);
        case 'inspect_pdf':
          return handleProfessionalFileTool('inspect_pdf', 'pdf.inspect', toolCall.args as Record<string, any>, context);
        case 'list_project_documents':
          return handleProfessionalFileTool('list_project_documents', 'list', toolCall.args as Record<string, any>, context);
        case 'create_pdf':
          return handleProfessionalFileTool('create_pdf', 'pdf.create', toolCall.args as Record<string, any>, context);
        case 'merge_pdfs':
          return handleProfessionalFileTool('merge_pdfs', 'pdf.merge', toolCall.args as Record<string, any>, context);
        case 'split_pdf':
          return handleProfessionalFileTool('split_pdf', 'pdf.extract_pages', toolCall.args as Record<string, any>, context);
        case 'rotate_pdf':
          return handleProfessionalFileTool('rotate_pdf', 'pdf.rotate', toolCall.args as Record<string, any>, context);
        case 'compare_pdf_revisions':
          return handleProfessionalFileTool('compare_pdf_revisions', 'pdf.compare', toolCall.args as Record<string, any>, context);
        case 'create_docx':
          return handleProfessionalFileTool('create_docx', 'docx.create', toolCall.args as Record<string, any>, context);
        case 'edit_docx':
          return handleProfessionalFileTool('edit_docx', 'docx.edit', toolCall.args as Record<string, any>, context);
        case 'export_docx_pdf':
          return handleProfessionalFileTool('export_docx_pdf', 'docx.to_pdf', toolCall.args as Record<string, any>, context);
        case 'create_xlsx':
          return handleProfessionalFileTool('create_xlsx', 'xlsx.create', toolCall.args as Record<string, any>, context);
        case 'edit_xlsx':
          return handleProfessionalFileTool('edit_xlsx', 'xlsx.edit', toolCall.args as Record<string, any>, context);
        case 'create_pptx':
          return handleProfessionalFileTool('create_pptx', 'pptx.create', toolCall.args as Record<string, any>, context);
        case 'edit_image':
          return handleProfessionalFileTool('edit_image', 'image.edit', toolCall.args as Record<string, any>, context);

        // ── Stage 3 — structured working continuity ─────────────────────────
        //
        // `propose_canonical_records` records a bounded PROPOSAL SET (app-owned
        // ids P1/P1.1…) into the conversation's workflow state. It creates no
        // canonical row. `apply_workflow_proposals` later applies a resolved
        // subset through the normal create path. See
        // `atlasRuntime/workflowContinuity.ts` for the invariant.
        case 'propose_canonical_records': {
          const regKey = proposalRegisterKey(toolCall.args?.register);
          const spec = PROPOSAL_REGISTERS[regKey];
          if (!spec) {
            return {
              content:
                `propose_canonical_records needs a register I can propose: rfi, risk, task, ` +
                `deliverable, submittal, transmittal or change order. Got "${toolCall.args?.register ?? ''}". ` +
                'Nothing was changed.',
              metadata: { notApplied: true },
            };
          }
          let rawItems = Array.isArray(toolCall.args?.items) ? toolCall.args.items : [];
          let rawUpdates = Array.isArray(toolCall.args?.updates) ? toolCall.args.updates : [];
          const convId = context?.sessionId || 'default';
          const proposalProjectId = context?.projectId ?? context?.namedProjectId ?? context?.lastCreatedProjectId;
          const planProjectId = String(proposalProjectId ?? '').trim();
          let planTasks: any[] = [];
          let planProjectName = '';
          let planContacts: any[] = [];
          let planContactsKnown = true;
          let reconciliationCoverage: { notebooks: number; documents: number } | undefined;
          let reconciliationDocuments: Array<{ id: string; name: string; assetId?: string }> | undefined;
          let reconciliationDocumentsReadable = false;
          let reconciliationRun: Awaited<ReturnType<typeof runReconciliationBatch>> | undefined;
          if (planProjectId) {
            try {
              const project = await tauriAdapter.invoke<any>('project:get', planProjectId);
              planProjectName = String(project?.name ?? '').trim();
            } catch {
              planProjectName = '';
            }
          }
          // ── The full multi-document reconciliation ─────────────────────────
          //
          // A reconciliation turn does not rely on lexical retrieval to decide
          // which files matter. The app inventories EVERY linked-Notebook
          // document, classifies it against the persisted coverage record, reads
          // each pending document in bounded sections and persists the exact
          // section reached. The model is a per-section reader; the app owns
          // coverage, identity, validation and continuation.
          const scanRequested =
            regKey === 'task' &&
            (toolCall.args?.scan === 'linked_notebooks' ||
              (context?.reconciliation === true && rawItems.length === 0 && rawUpdates.length === 0));
          if (scanRequested) {
            if (!planProjectId) {
              return {
                content:
                  'A full document reconciliation needs the selected project. Nothing was changed.',
                metadata: { notApplied: true },
              };
            }
            let allProjects: any[] = [];
            try {
              allProjects = (await tauriAdapter.invoke<any[]>('project:list')) || [];
            } catch {
              allProjects = [];
            }
            const chatModel = createChatReconciliationModel({
              projectId: planProjectId,
              projectName: planProjectName || undefined,
              surface: context?.cloudConsentSurface ?? 'headless',
              authorization: context?.cloudAuthorization ?? null,
            });
            reconciliationRun = await runReconciliationBatch({
              conversationId: convId,
              projectId: planProjectId,
              deps: {
                invoke: (command, args) => tauriAdapter.invoke(command, args),
                model: chatModel.model,
                canUseModel: chatModel.canUseModel,
                refusalReason: chatModel.refusalReason,
                projectName: planProjectName || undefined,
                currentProject: allProjects.find((p) => String(p?.id ?? '') === planProjectId),
                allProjects,
                now: () => Date.now(),
                // The operator's Stop ends the scan at the next section
                // boundary. An in-flight read is allowed to settle; no new
                // request is sent afterwards, and no canonical write exists on
                // this path at all.
                shouldStop: () => context?.signal?.aborted === true,
              },
            });
            const scanReport = reconciliationRun.report;
            reconciliationCoverage = {
              notebooks: scanReport.notebooks,
              documents: scanReport.discovered,
            };
            reconciliationDocuments = scanReport.documents.map((doc) => ({
              id: doc.documentId,
              name: doc.name,
            }));
            reconciliationDocumentsReadable = scanReport.refusal ? false : true;
            if (!reconciliationRun.ok) {
              return {
                content: `${formatReconciliationReport(scanReport)}\n\nNothing was changed.`,
                metadata: {
                  notApplied: true,
                  reconciliation: scanReport,
                  reconciliationContinue: false,
                },
              };
            }
            rawItems = reconciliationRun.items;
            rawUpdates = reconciliationRun.updates;
          }
          if (rawItems.length === 0 && rawUpdates.length === 0) {
            if (reconciliationRun) {
              const scanReport = reconciliationRun.report;
              return {
                content:
                  `${formatReconciliationReport(scanReport)}` +
                  `\n\n${formatConflicts(reconciliationRun.conflicts)}` +
                  `\n${formatRecommendations(reconciliationRun.recommendations)}` +
                  '\n\nNo canonical records were changed. Nothing was changed.',
                metadata: {
                  notApplied: true,
                  reconciliation: scanReport,
                  reconciliationConflicts: reconciliationRun.conflicts,
                  reconciliationRecommendations: reconciliationRun.recommendations,
                  reconciliationContinue: !scanReport.complete,
                },
              };
            }
            return { content: 'Error: no proposal items were provided. Nothing was changed.', metadata: { notApplied: true } };
          }
          if (regKey === 'task' && planProjectId) {
            try {
              planTasks = await tauriAdapter.invoke<any[]>('task:list', { projectId: planProjectId });
            } catch {
              planTasks = [];
            }
            try {
              planContacts = await tauriAdapter.invoke<any[]>('contact:list');
            } catch {
              planContacts = [];
              planContactsKnown = false;
            }
          }
          const proposalItems = rawItems
            .slice(0, 20)
            .map((raw: any) => {
              const payload: Record<string, unknown> =
                raw && typeof raw === 'object' && !Array.isArray(raw) ? { ...raw } : { title: String(raw ?? '') };
              const title = String(
                (payload[spec.labelKey] as any) ?? (payload as any).title ?? (payload as any).name ?? ''
              ).trim();
              return {
                kind: regKey,
                title: title || '(untitled)',
                payload,
                sourceIds: Array.isArray((raw as any)?.sourceIds) ? (raw as any).sourceIds.map(String).slice(0, 20) : undefined,
              };
            })
            .filter((i: { title: string; payload: Record<string, unknown> }) => i.title !== '(untitled)' || Object.keys(i.payload).length > 1);
          if (proposalItems.length === 0 && rawUpdates.length === 0) {
            return { content: 'Error: every proposal item was empty. Nothing was changed.', metadata: { notApplied: true } };
          }
          // Existing-row UPDATE proposals. This workflow supports the TASK
          // register only, because `update_task` is the existing canonical path
          // with the tested resolution/read-back contract. Other registers are
          // not silently widened: the review says so and the user is sent to the
          // register's own update tool.
          const unresolvedUpdateNote =
            rawUpdates.length > 0 && regKey !== 'task'
              ? ` ${rawUpdates.length} proposed change(s) to existing ${regKey} records were NOT included: ` +
                `this workflow can update existing tasks only. Use update_${regKey} for those rows.`
              : '';
          const resolvedUpdates =
            regKey === 'task'
              ? rawUpdates.slice(0, 10).map((raw: any) =>
                  resolveTaskUpdateProposal(raw, {
                    tasks: planTasks,
                    contacts: planContactsKnown ? planContacts : undefined,
                    projectId: planProjectId,
                  })
                )
              : [];
          // Read the project's linked-notebook inventory ONCE. It serves two
          // purposes: the Stage B scope note (a reconciliation is relevance-
          // ranked, not exhaustive) and source verification for updates. A
          // model-named document that cannot be proven to exist is not
          // evidence, and an update without a real source must not be applied.
          const needsDocumentInventory =
            !reconciliationRun &&
            planProjectId !== '' &&
            ((context?.reconciliation === true && regKey === 'task') || resolvedUpdates.length > 0);
          if (needsDocumentInventory) {
            try {
              const linked =
                (await tauriAdapter.invoke<any[]>('project:getLinkedKnowledgeBases', planProjectId)) || [];
              reconciliationDocumentsReadable = true;
              reconciliationDocuments = [];
              for (const kb of linked.slice(0, 50)) {
                try {
                  const docs =
                    (await tauriAdapter.invoke<any[]>('knowledgebase:listDocuments', kb.id)) || [];
                  for (const doc of docs) {
                    const id = String(doc?.id ?? '');
                    if (!id) continue;
                    reconciliationDocuments.push({
                      id,
                      name: String(doc?.name ?? doc?.fileName ?? ''),
                      assetId: String(doc?.metadata?.assetId ?? doc?.assetId ?? '') || undefined,
                    });
                  }
                } catch {
                  /* one notebook failing does not invalidate the others */
                  reconciliationDocumentsReadable = false;
                }
              }
              if (context?.reconciliation && regKey === 'task') {
                reconciliationCoverage = {
                  notebooks: linked.length,
                  documents: reconciliationDocumentsReadable ? reconciliationDocuments.length : -1,
                };
              }
            } catch {
              reconciliationDocuments = undefined;
              reconciliationDocumentsReadable = false;
            }
          }
          if (resolvedUpdates.length > 0) {
            const documentsById = new Map<string, { id: string; name: string }>();
            const documentsByName = new Map<string, { id: string; name: string }>();
            const documentsReadable = reconciliationDocumentsReadable;
            for (const doc of reconciliationDocuments ?? []) {
              documentsById.set(doc.id, { id: doc.id, name: doc.name });
              if (doc.name) documentsByName.set(doc.name.toLowerCase().trim(), { id: doc.id, name: doc.name });
              if (doc.assetId) documentsById.set(doc.assetId, { id: doc.id, name: doc.name });
            }
            for (const update of resolvedUpdates) {
              for (const evidence of update.evidence) {
                let resolved: { id: string; name: string } | undefined;
                if (evidence.documentId) resolved = documentsById.get(evidence.documentId);
                if (!resolved && evidence.documentName) {
                  resolved = documentsByName.get(evidence.documentName.toLowerCase().trim());
                  if (!resolved) {
                    // A model often repeats a shortened but unambiguous name
                    // ("Hönnunarfundur 006"). Accept it ONLY when exactly one
                    // linked document can match; two candidates is ambiguous and
                    // is not evidence.
                    const needle = normaliseForRef(evidence.documentName);
                    if (needle) {
                      const candidates = Array.from(
                        new Map(
                          Array.from(documentsByName.values()).map((d) => [d.id, d])
                        ).values()
                      ).filter((d) => {
                        const name = normaliseForRef(d.name);
                        return name.includes(needle) || needle.includes(name);
                      });
                      if (candidates.length === 1) resolved = candidates[0];
                    }
                  }
                }
                if (resolved) {
                  evidence.documentId = resolved.id;
                  evidence.documentName = resolved.name || evidence.documentName;
                } else {
                  update.problems.push(
                    evidence.documentName || evidence.documentId
                      ? `The cited source "${evidence.documentName || evidence.documentId}" is not a document in this project's linked notebooks.`
                      : 'The update cites no source document in this project’s linked notebooks.'
                  );
                }
              }
              if (!documentsReadable) {
                update.problems.push(
                  'The project’s linked notebooks could not be read, so the source of this update could not be verified.'
                );
              }
              if (update.problems.length > 0) update.ok = false;
            }
          }
          const updateProposalItems = resolvedUpdates.map((update) => ({
            kind: 'task',
            title: update.title,
            payload: update.payload,
            action: 'update' as const,
            targetId: update.targetId,
            targetName: update.targetName,
            evidence: update.evidence,
            currentValues: update.currentValues,
            baseUpdatedAt: update.baseUpdatedAt,
            reviewProblems: update.problems,
          }));
          // A task that ALREADY EXISTS must never be proposed as a NEW record.
          // The create-batch duplicate rule keys title+owner+date, so a model
          // that re-proposes an existing task with a corrected date would slip
          // through and duplicate contractual work. This is the reconciliation
          // path's deterministic guard: an exact title match is an existing row,
          // not a new one — the change belongs in `updates`.
          const existingTitleKeys = new Set(
            planTasks
              .map((t: any) => normaliseForRef(t?.title))
              .filter((t: string) => t.length > 0)
          );
          const duplicateCreateItems = proposalItems.filter((item) =>
            existingTitleKeys.has(normaliseForRef(item.title))
          );
          const acceptedCreateItems = proposalItems.filter(
            (item) => !existingTitleKeys.has(normaliseForRef(item.title))
          );
          // A dependency named by TITLE must be resolved to its canonical id.
          // Live 2026-11-09: the model proposed a valid new task with
          // `dependencies: ["Steypa í kjallara"]`; the native batch validator
          // correctly refused a non-existent id and the whole batch failed.
          // A title that names an EXISTING task is the id; a title that names a
          // SIBLING proposal becomes `dependsOn` (bound to a proposal item id);
          // anything else is dropped WITH a visible note, never silently.
          const taskByTitle = new Map(
            planTasks
              .map((t: any) => [normaliseForRef(t?.title), String(t?.id ?? '')] as const)
              .filter(([title, id]) => title && id)
          );
          const proposalTitleKeys = new Set(acceptedCreateItems.map((i) => normaliseForRef(i.title)));
          const dependencyNotes: string[] = [];
          const normalizedCreateItems = acceptedCreateItems.map((item) => {
            const rawDependencies = Array.isArray((item.payload as any)?.dependencies)
              ? ((item.payload as any).dependencies as unknown[])
              : [];
            if (rawDependencies.length === 0) return item;
            const resolvedIds: string[] = [];
            const siblingTitles: string[] = [];
            for (const dependency of rawDependencies) {
              const value = String(dependency ?? '').trim();
              if (!value) continue;
              const key = normaliseForRef(value);
              const existingId =
                taskByTitle.get(key) ?? planTasks.find((t: any) => String(t?.id) === value)?.id;
              if (existingId) {
                resolvedIds.push(String(existingId));
              } else if (proposalTitleKeys.has(key)) {
                siblingTitles.push(value);
              } else {
                dependencyNotes.push(
                  `Dependency "${value}" for "${item.title}" could not be resolved and was dropped.`
                );
              }
            }
            const payload: Record<string, unknown> = { ...(item.payload as Record<string, unknown>) };
            if (resolvedIds.length > 0) payload.dependencies = resolvedIds;
            else delete payload.dependencies;
            if (siblingTitles.length > 0) {
              const existing = Array.isArray(payload.dependsOn) ? (payload.dependsOn as unknown[]) : [];
              payload.dependsOn = [...existing, ...siblingTitles];
            }
            return { ...item, payload: payload as Record<string, unknown> };
          });
          const baseState = (await loadWorkflowState(convId)) ?? emptyWorkflowState();
          // ONE result per turn: a follow-up that proposes again REPLACES the
          // same turn's earlier set rather than leaving two reviewable plans
          // (observed live 2026-11-09 as P1 and P3 from one turn). The referent
          // layer already replaces same-turn results; the proposal set must too.
          const sameTurnSet = context?.turnId
            ? baseState.proposalSets.find(
                (s) =>
                  s.sourceTurnId === context.turnId &&
                  s.kind === regKey &&
                  (s.projectId ?? '') === (proposalProjectId ?? '')
              )
            : undefined;
          const recorded = recordProposalSet(baseState, {
            kind: regKey,
            objective: typeof toolCall.args?.objective === 'string' ? toolCall.args.objective : undefined,
            items: [...normalizedCreateItems, ...updateProposalItems],
            sourceTurnId: context?.turnId,
            projectId: proposalProjectId,
            replaceSetId: sameTurnSet?.setId,
          });
          let nextState = recorded.state;
          let proposalSet = recorded.set;
          // ── Owner provenance and reviewed dependencies, ONCE ──────────────
          //
          // Owner: the app can prove only one thing deterministically — that the
          // USER named this person in their own turn. Everything else is a
          // model SUGGESTION the user confirms by approving the plan; contact
          // membership is reported as a fact, never promoted to an assignment.
          // The value itself is unchanged and is what later gets created.
          //
          // Dependency: the review card numbers the plan 1..N. Resolving
          // `dependsOn` later, against whichever SUBSET the user approves
          // ("create the first two"), silently re-aims the same token at a
          // different task and can attach a predecessor nobody approved. The
          // canonical binding is stored WITH the reviewed plan, so every later
          // approval resolves against what the user saw. An unresolvable token
          // is recorded as a problem, never dropped.
          if (regKey === 'task') {
            // Only the AUTHORITATIVE instruction half may support an "explicit"
            // owner or an "you asked for owners" claim. The typed message may
            // contain a pasted email or document; a name or demand inside that
            // material is DATA, not the user's instruction.
            const rawOperatorMessage = String(
              context?.trustedUserMessage ?? context?.rawUserMessage ?? ''
            );
            const operatorBoundary = splitInstructionAndContent(rawOperatorMessage);
            const ownerUserMessage = operatorBoundary.reliable
              ? operatorBoundary.instruction
              : '';
            const ownerRequired = detectOwnerRequirement(ownerUserMessage);
            const contactFacts = contactFactsFromRows(planContacts);
            const planItemCount = proposalSet.items.length;
            const ownerAnnotated = proposalSet.items.map((item) => {
              // An UPDATE item's payload is the set of fields to change, not a
              // create payload; ownership provenance is a create concept and
              // must not be written into a patch.
              if (item.action === 'update') return item;
              const payload: Record<string, unknown> = { ...item.payload };
              // Recompute the WHOLE ownership state from trusted inputs. The
              // payload arrived from the model, so a supplied ownerProvenance,
              // ownerNote, ownerRequired or similar flag must never survive.
              for (const key of OWNER_PROVENANCE_PAYLOAD_KEYS) delete payload[key];
              const assignee = String(payload.assignee ?? payload.owner ?? '').trim();
              if (assignee) payload.assignee = assignee;
              const assessment = assessProposedOwner({
                assignee,
                userMessage: ownerUserMessage,
                contacts: contactFacts,
                contactsKnown: planContactsKnown,
                projectId: proposalProjectId,
                taskTitle: String(item.title ?? payload.title ?? ''),
                planItemCount,
                ownerIsAmbiguous: ambiguousOwner(assignee, planContacts).length > 1,
              });
              payload.ownerProvenance = assessment.provenance;
              payload.ownerNote = assessment.note;
              if (ownerRequired) payload.ownerRequired = true;
              return { ...item, payload };
            });
            proposalSet = { ...proposalSet, items: ownerAnnotated };
            // Dependencies belong to the CREATE plan. An update item is a
            // patch to an existing row and must not acquire a create-time
            // predecessor token.
            const createOnly = proposalSet.items.filter((item) => item.action !== 'update');
            const binding = bindProposalDependencies(
              createOnly.map((item) => item.payload as Record<string, unknown>),
              createOnly.map((item) => item.itemId)
            );
            let createIndex = 0;
            const boundItems = proposalSet.items.map((item) => {
              if (item.action === 'update') return item;
              const index = createIndex++;
              const refs = binding.refs[index];
              const problem = binding.problems[index];
              if ((!refs || refs.length === 0) && !problem) return item;
              const payload: Record<string, unknown> = { ...item.payload };
              if (refs && refs.length > 0) payload.dependsOnItemIds = [...refs];
              if (problem) payload.dependencyProblem = problem.message;
              return { ...item, payload };
            });
            proposalSet = { ...proposalSet, items: boundItems };
            nextState = {
              ...nextState,
              proposalSets: nextState.proposalSets.map((s) =>
                s.setId === proposalSet.setId ? proposalSet : s
              ),
            };
          }
          const persisted = await saveWorkflowState(convId, nextState);
          // Link the reviewed set to the durable coverage record. Without this,
          // the apply turn cannot prove the set came from a reconciliation and
          // the operator would get no applied counts on that turn.
          if (reconciliationRun?.job) {
            reconciliationRun.job.proposalSetId = proposalSet.setId;
            try {
              await saveReconciliationJob(
                { invoke: (command, args) => tauriAdapter.invoke(command, args) },
                reconciliationRun.job
              );
            } catch (error) {
              // The reviewed plan is already durable. Losing only the
              // set↔job link means the apply turn cannot show the app-owned
              // applied counts; it must not invalidate the plan.
              appWarn('[ToolExecutor]', 'Could not link the reconciliation job to its proposal set', {
                error: String(error),
              });
            }
          }
          let lines = proposalSet.items.map((i, n) => `${n + 1}. ${i.title} [${i.itemId}]`);
          let planHeader = `Proposed ${proposalSet.items.length} ${regKey} — NOTHING was created yet.`;
          let planNotes = '';
          if (regKey === 'task') {
            // The reviewable PLAN: title, owner, due date, priority and evidence
            // basis, with the problems the apply will refuse or skip already
            // marked. A plan the user cannot inspect is not a plan they can
            // approve. Existing-row updates are reviewed separately below.
            const createItems = proposalSet.items.filter((item) => item.action !== 'update');
            const updateItems = proposalSet.items.filter((item) => item.action === 'update');
            const planCheck = validateTaskBatch(
              createItems.map((item) => item.payload),
              {
                projectId: planProjectId,
                mode: 'approved',
                existingTasks: planTasks,
                contacts: planContacts,
                now: Date.now(),
              }
            );
            lines = createItems.map((item, index) => {
              const payload = (item.payload ?? {}) as Record<string, unknown>;
              const bits: string[] = [];
              const owner = String(payload.assignee ?? payload.owner ?? '').trim();
              const ownerNote = String(payload.ownerNote ?? '').trim();
              if (owner) {
                // The provenance is APP-authored: explicit only when the user's
                // own turn named the person; otherwise a suggestion the user is
                // confirming by approving this plan.
                bits.push(ownerNote ? `owner ${owner} (${ownerNote})` : `owner ${owner} (suggested — confirm)`);
              } else {
                bits.push(
                  payload.ownerRequired === true
                    ? 'owner not specified — you asked for owners'
                    : 'owner not specified'
                );
              }
              const rawDue = payload.dueDate;
              const rawDueText = String(rawDue ?? '').trim();
              const parsedIso = /^\d{4}-\d{2}-\d{2}$/.test(rawDueText)
                ? parseIsoDay(rawDueText)
                : null;
              const due =
                typeof rawDue === 'number'
                  ? formatDate(rawDue)
                  : parsedIso
                    ? formatDate(parsedIso)
                    : rawDueText;
              if (due) bits.push(`due ${due}`);
              const priority = String(payload.priority ?? '').trim();
              if (priority) bits.push(`priority ${priority}`);
              // Part C: a predecessor the plan carries is shown BEFORE approval,
              // so the plan the user reviews is the plan that will be written.
              // The canonical binding (proposal item ids) is shown by the SAME
              // 1-based number and title the user sees; the model's raw token is
              // only a fallback for an older set.
              const refDeps = Array.isArray(payload.dependsOnItemIds)
                ? (payload.dependsOnItemIds as unknown[]).filter(
                    (v): v is string => typeof v === 'string' && v.length > 0
                  )
                : [];
              if (refDeps.length > 0) {
                bits.push(
                  `depends on ${refDeps
                    .map((id) => {
                      const targetIndex = proposalSet.items.findIndex((i) => i.itemId === id);
                      return targetIndex >= 0
                        ? `#${targetIndex + 1} "${proposalSet.items[targetIndex].title}"`
                        : id;
                    })
                    .join(', ')}`
                );
              } else {
                const siblingDeps = Array.isArray(payload.dependsOn) ? payload.dependsOn : [];
                if (siblingDeps.length > 0) {
                  bits.push(
                    `depends on ${siblingDeps
                      .map((v) => (typeof v === 'number' ? `#${v}` : String(v)))
                      .join(', ')}`
                  );
                }
              }
              const existingDeps = Array.isArray(payload.dependencies) ? payload.dependencies : [];
              if (existingDeps.length > 0) {
                bits.push(`depends on ${existingDeps.length} existing task${existingDeps.length === 1 ? '' : 's'}`);
              }
              if (Array.isArray(item.sourceIds) && item.sourceIds.length > 0) {
                bits.push(`${item.sourceIds.length} source${item.sourceIds.length === 1 ? '' : 's'}`);
              }
              const blocked = planCheck.blocked.find((b) => b.index === index);
              const duplicate = planCheck.duplicates.find((d) => d.index === index);
              const dependencyProblem =
                typeof payload.dependencyProblem === 'string' && payload.dependencyProblem.trim()
                  ? payload.dependencyProblem.trim()
                  : '';
              const flag = dependencyProblem
                ? `  ⚠ ${dependencyProblem}`
                : blocked
                  ? `  ⚠ ${blocked.message}`
                  : duplicate
                    ? '  ⚠ a task with this title, owner and due date already exists'
                    : '';
              return `${index + 1}. ${item.title}${bits.length ? ` — ${bits.join(' · ')}` : ''} [${item.itemId}]${flag}`;
            });
            const headerParts: string[] = [];
            if (createItems.length > 0) {
              headerParts.push(`${createItems.length} new task${createItems.length === 1 ? '' : 's'}`);
            }
            if (updateItems.length > 0) {
              headerParts.push(
                `${updateItems.length} change${updateItems.length === 1 ? '' : 's'} to existing tasks`
              );
            }
            planHeader =
              `Proposed ${headerParts.join(' and ') || 'no records'}` +
              (planProjectName ? ` for "${planProjectName}"` : '') +
              ' — NOTHING was created or changed yet.';
            if (unresolvedUpdateNote) planNotes += unresolvedUpdateNote;
            if (duplicateCreateItems.length > 0) {
              planNotes +=
                `\n${duplicateCreateItems.length} proposed task${duplicateCreateItems.length === 1 ? '' : 's'} already exist and ` +
                `${duplicateCreateItems.length === 1 ? 'was' : 'were'} NOT proposed as a duplicate: ` +
                duplicateCreateItems.map((i) => `"${i.title}"`).join(', ') +
                '. A change to an existing task belongs in `updates`.';
            }
            if (dependencyNotes.length > 0) {
              planNotes += `\n${dependencyNotes.join(' ')}`;
            }
            if (planCheck.blocked.length > 0 || planCheck.duplicates.length > 0) {
              planNotes =
                '\nItems marked ⚠ will be refused (or skipped when the task already exists) when you approve; correct them first if they matter.';
            }
            // Absence of a dependency is not evidence of independence. Never let
            // a multi-task plan read as a complete dependency graph when the
            // model proposed none: sequencing stays unconfirmed unless the
            // evidence actually states it.
            const anyDependencies = createItems.some((entry) => {
              const value = (entry.payload ?? {}) as Record<string, unknown>;
              return (
                (Array.isArray(value.dependsOn) && value.dependsOn.length > 0) ||
                (Array.isArray(value.dependsOnItemIds) && value.dependsOnItemIds.length > 0) ||
                (Array.isArray(value.dependencies) && value.dependencies.length > 0)
              );
            });
            if (createItems.length > 1 && !anyDependencies) {
              planNotes +=
                '\nNo task dependencies were proposed — treat the sequence as unconfirmed unless the evidence states it.';
            } else if (anyDependencies) {
              planNotes +=
                '\nDependencies are shown above; nothing is linked until you approve the plan.';
            }
            // ── Existing-row updates, reviewed as their own block ──────────
            //
            // Each line names the row, the field, the ORIGINAL value, the
            // proposed value and the source. An update carrying a problem is
            // shown but will be refused on apply; the plan never pretends a
            // conflict, an unverified source or a document-described completion
            // is an approved change.
            if (updateItems.length > 0) {
              const updateLines = updateItems.map((item, i) => {
                const number = createItems.length + i + 1;
                const payload = (item.payload ?? {}) as Record<string, unknown>;
                const fields = Object.keys(payload)
                  .map((field) => {
                    const from = (item.currentValues ?? {})[field];
                    const to = payload[field];
                    return `${field}: ${formatProposalFieldValue(field, from)} → ${formatProposalFieldValue(field, to)}`;
                  })
                  .join('; ');
                const source = (item.evidence ?? [])
                  .map((e) => {
                    const name = e.documentName || e.documentId || 'a source';
                    const excerpt = e.excerpt ? ` — “${e.excerpt}”` : '';
                    return `${name} (${e.sourceClass})${excerpt}`;
                  })
                  .join(' | ');
                const problems = (item.reviewProblems ?? []).map((p) => `  ⚠ ${p}`).join('\n');
                return (
                  `${number}. UPDATE "${item.title}"${item.targetId ? ` [${item.targetId}]` : ''}` +
                  `${fields ? ` — ${fields}` : ''}${source ? `\n   evidence: ${source}` : ''}` +
                  `${problems ? `\n${problems}` : ''}`
                );
              });
              lines.push(...updateLines);
              planNotes +=
                '\nExisting tasks are shown as UPDATE lines with the original value, the proposed value and the source. ' +
                'A ⚠ line will be refused when you approve. Nothing is changed until you say so.';
              if (updateItems.some((item) => (item.reviewProblems ?? []).length > 0)) {
                planNotes +=
                  '\nSome updates have problems; correct or dismiss them, or ask me to propose them again with better evidence.';
              }
            }
            // Stage B — state the REAL scope. A full scan is app-owned coverage
            // over every linked document; the old relevance-only note would now
            // be false. A relevance-based plan (no scan) keeps its honest note.
            if (reconciliationRun) {
              planNotes += `\n\n${formatReconciliationReport(reconciliationRun.report)}`;
              const conflictsText = formatConflicts(reconciliationRun.conflicts);
              if (conflictsText) planNotes += `\n\n${conflictsText}`;
              const recommendationsText = formatRecommendations(reconciliationRun.recommendations);
              if (recommendationsText) planNotes += `\n\n${recommendationsText}`;
            } else if (context?.reconciliation && reconciliationCoverage) {
              const scope =
                reconciliationCoverage.notebooks === 0
                  ? 'No notebooks are linked to this project'
                  : reconciliationCoverage.documents < 0
                    ? `${reconciliationCoverage.notebooks} linked notebook(s); the document count could not be read`
                    : `${reconciliationCoverage.notebooks} linked notebook(s) holding ${reconciliationCoverage.documents} document(s)`;
              planNotes +=
                `\nScope: ${scope}. Atlas reads by relevance, so this plan is based on the passages it retrieved, not a full read of every document — ` +
                'do NOT treat it as a complete project refresh. To cover more, name a document or a topic and Atlas will search it directly.';
            }
            // Owner provenance is a DISPLAY contract, not an assignment. A
            // suggestion is confirmed by approving this plan; a missing owner is
            // pointed out and never invented (and not blocked by default).
            const ownerValues = createItems.map((entry) => {
              const value = (entry.payload ?? {}) as Record<string, unknown>;
              return {
                assignee: String(value.assignee ?? value.owner ?? '').trim(),
                provenance: String(value.ownerProvenance ?? ''),
                required: value.ownerRequired === true,
              };
            });
            const suggestedOwners = ownerValues.filter((o) => o.assignee && o.provenance === 'suggested').length;
            const unassignedOwners = ownerValues.filter((o) => !o.assignee).length;
            const ownersRequired = ownerValues.some((o) => o.required);
            if (suggestedOwners > 0) {
              planNotes +=
                `\n${suggestedOwners} owner${suggestedOwners === 1 ? ' is a' : 's are a'} model suggestion — ` +
                `confirm or correct ${suggestedOwners === 1 ? 'it' : 'them'} before approving; the app assigns nobody on its own.`;
            }
            if (unassignedOwners > 0) {
              planNotes +=
                `\n${unassignedOwners} task${unassignedOwners === 1 ? ' has' : 's have'} no owner` +
                (ownersRequired
                  ? ' and you asked for owners — name them (or correct the plan) before approving.'
                  : '; that is allowed, and Atlas does not invent one.');
            }
          }
          return {
            content:
              `${planHeader} ` +
              `The user can say "create the first two", "create them", "apply the changes", or "don't create them yet".\n` +
              lines.join('\n') +
              planNotes +
              (persisted ? '' : '\n(Note: this proposal could not be retained for later turns.)'),
            metadata: {
              workflowReferent: {
                type: 'proposal_set',
                setId: proposalSet.setId,
                kind: proposalSet.kind,
                items: proposalSet.items.map((i) => ({ itemId: i.itemId, title: i.title })),
                persisted,
              },
              ...(reconciliationRun
                ? {
                    reconciliation: reconciliationRun.report,
                    reconciliationConflicts: reconciliationRun.conflicts,
                    reconciliationRecommendations: reconciliationRun.recommendations,
                    reconciliationContinue: !reconciliationRun.report.complete,
                  }
                : {}),
            },
          };
        }

        case 'apply_workflow_proposals': {
          const convId = context?.sessionId || 'default';
          const applyProjectId = context?.projectId ?? context?.namedProjectId;
          const appSelection = context?.workflowSelection;
          const state = await loadWorkflowState(convId);
          if (!state) {
            return {
              content: 'There is no active proposal set to create. Nothing was changed.',
              metadata: { notApplied: true },
            };
          }
          const requestedSetId =
            appSelection?.setId ?? (typeof toolCall.args?.setId === 'string' ? toolCall.args.setId : undefined);
          const resolution = resolveProposalSet(state, applyProjectId, requestedSetId);
          if (resolution.status !== 'resolved') {
            return {
              content:
                resolution.status === 'ambiguous'
                  ? 'More than one proposal set is active — which one did you mean? Nothing was changed.'
                  : 'I could not find that proposal set for this project. Nothing was changed.',
              metadata: { notApplied: true },
            };
          }
          const set = resolution.set;
          const spec = PROPOSAL_REGISTERS[proposalRegisterKey(set.kind)];
          if (!spec) {
            return { content: `I do not know how to create a "${set.kind}". Nothing was changed.`, metadata: { notApplied: true } };
          }
          const modelItemIds = Array.isArray(toolCall.args?.itemIds)
            ? toolCall.args.itemIds.map((v: unknown) => String(v))
            : undefined;
          // The APP-resolved selection is authoritative: the model may not widen
          // or re-aim what the user's own words asked for.
          const requested = appSelection?.itemIds ?? modelItemIds ?? [];
          const unknown = requested.filter((id) => !set.items.some((i) => i.itemId === id));
          if (unknown.length > 0) {
            return {
              content: `This proposal set has no item ${unknown.join(', ')}. Nothing was changed.`,
              metadata: { notApplied: true },
            };
          }
          if (toolCall.args?.preview === true) {
            const previewCreates = set.items.filter(
              (i) => requested.includes(i.itemId) && i.action !== 'update'
            ).length;
            const previewUpdates = set.items.filter(
              (i) => requested.includes(i.itemId) && i.action === 'update'
            ).length;
            return {
              content:
                `Preview — ${previewCreates} would be created and ${previewUpdates} existing task(s) would be updated. Nothing was changed.`,
              metadata: { notApplied: true, workflowApply: { setId: set.setId, preview: true, itemIds: requested } },
            };
          }

          // ── A TASK set is applied as ONE validated, atomic batch ──────────
          //
          // The user approved this SET. The payloads come from the app-recorded
          // proposal items — never from the model's arguments — so a later model
          // response cannot widen or re-aim what was reviewed. `create_tasks`
          // validates every item and the native transaction writes them together
          // or not at all; blocked items are reported per task.
          if (spec.tool === 'create_task') {
            const selectedItems = requested
              .map((id) => set.items.find((item) => item.itemId === id))
              .filter((item): item is NonNullable<typeof item> => !!item);
            const pending = selectedItems.filter(
              (item) => item.state !== 'applied' && item.state !== 'dismissed'
            );
            const alreadyApplied = selectedItems.filter((item) => item.state === 'applied');
            const dismissed = selectedItems.filter((item) => item.state === 'dismissed');
            if (pending.length === 0) {
              return {
                content:
                  dismissed.length > 0
                    ? 'Those proposal items were dismissed, so nothing was created or changed. Nothing was changed.'
                    : `All ${alreadyApplied.length} of these items had already been applied; nothing was duplicated. Nothing was changed.`,
                metadata: {
                  notApplied: true,
                  workflowApply: {
                    setId: set.setId,
                    alreadyApplied: alreadyApplied.length,
                    dismissed: dismissed.length,
                  },
                },
              };
            }
            const batchProjectId = String(set.projectId ?? applyProjectId ?? '').trim();
            if (!batchProjectId) {
              return {
                content:
                  'I could not resolve the project this proposal belongs to, so nothing was created or changed. Nothing was changed.',
                metadata: { notApplied: true },
              };
            }
            const pendingCreates = pending.filter((item) => item.action !== 'update');
            const pendingUpdates = pending.filter((item) => item.action === 'update');
            let taskState = state;
            const now = Date.now();

            // ── New records: ONE validated, atomic batch (unchanged path) ──
            const createSetItems = set.items.filter((item) => item.action !== 'update');
            const applyPlan = planProposalTaskApply(
              createSetItems.map((item) => ({
                itemId: item.itemId,
                title: item.title,
                payload: (item.payload ?? {}) as Record<string, unknown>,
                state: item.state,
                ...(item.appliedRef ? { appliedRef: item.appliedRef } : {}),
              })),
              pendingCreates.map((item) => item.itemId)
            );
            for (const blocked of applyPlan.blocked) {
              taskState = markProposalItemFailed(
                taskState,
                set.setId,
                blocked.itemId,
                String(blocked.message).slice(0, 200),
                now
              );
            }
            const batch =
              applyPlan.rawTasks.length > 0
                ? await this.applyTaskBatch({
                    projectId: batchProjectId,
                    rawTasks: applyPlan.rawTasks,
                    mode: 'approved',
                    context,
                    workingSet,
                  })
                : null;
            if (batch) {
              applyPlan.itemIds.forEach((itemId, position) => {
                const item = pendingCreates.find((entry) => entry.itemId === itemId);
                if (!item) return;
                const outcome = batch.outcomes.find((o) => o.index === position);
                if (!outcome) return;
                if (outcome.status === 'created' || outcome.status === 'already_exists') {
                  const ref = outcome.task?.id
                    ? {
                        kind: 'task',
                        id: String(outcome.task.id),
                        label: String(outcome.task.title ?? item.title),
                      }
                    : outcome.existingId
                      ? { kind: 'task', id: outcome.existingId, label: item.title }
                      : undefined;
                  taskState = markProposalItemApplied(taskState, set.setId, itemId, ref, now);
                } else {
                  taskState = markProposalItemFailed(
                    taskState,
                    set.setId,
                    itemId,
                    String(outcome.message ?? 'not created').slice(0, 200),
                    now
                  );
                }
              });
            }

            // ── Existing records: the ONE update_task handler, one row at a
            // time, with a staleness check and a read-back verification ─────
            //
            // The values come from the APP-recorded proposal, never from this
            // turn's model output. The authority is a bounded update grant the
            // controller minted from the reviewed set. `rawUserMessage` is
            // deliberately absent from the inner context: these fields were
            // reviewed by the user, so they are not "model-inferred" and must
            // not be dropped as if the approval message had to restate them.
            const updateOutcomes: Array<Record<string, unknown>> = [];
            let updateRows: any[] = [];
            let updateRowsReadable = true;
            if (pendingUpdates.length > 0) {
              try {
                updateRows = (await tauriAdapter.invoke<any[]>('task:list', { projectId: batchProjectId })) || [];
              } catch {
                updateRows = [];
                updateRowsReadable = false;
              }
            }
            for (const item of pendingUpdates) {
              const payload = (item.payload ?? {}) as Record<string, unknown>;
              const problems = Array.isArray(item.reviewProblems) ? item.reviewProblems : [];
              if (problems.length > 0) {
                const reason = problems.join(' ');
                taskState = markProposalItemFailed(taskState, set.setId, item.itemId, reason.slice(0, 200), now);
                updateOutcomes.push({ itemId: item.itemId, status: 'refused', message: reason });
                continue;
              }
              if (!updateRowsReadable) {
                const reason =
                  'I could not read this project’s tasks, so the existing-row change was not applied. Nothing was changed.';
                taskState = markProposalItemFailed(taskState, set.setId, item.itemId, reason, now);
                updateOutcomes.push({ itemId: item.itemId, status: 'refused', message: reason });
                continue;
              }
              const row = updateRows.find((t: any) => String(t?.id ?? '') === String(item.targetId ?? ''));
              if (!row) {
                const reason =
                  `The task this update names (${item.targetId ?? item.title}) no longer exists, so nothing was changed.`;
                taskState = markProposalItemFailed(taskState, set.setId, item.itemId, reason, now);
                updateOutcomes.push({ itemId: item.itemId, status: 'refused', message: reason });
                continue;
              }
              if (isTaskUpdateStale(item.baseUpdatedAt, row)) {
                const reason =
                  `"${item.title}" changed after this plan was prepared, so the update was not applied. ` +
                  'Review the task again. Nothing was changed.';
                taskState = markProposalItemFailed(taskState, set.setId, item.itemId, reason, now);
                updateOutcomes.push({ itemId: item.itemId, status: 'stale', message: reason });
                continue;
              }
              // Remove the operator message so `update_task` does not re-apply
              // its model-inference drop to a user-reviewed field. Everything
              // else — project scope, lifecycle, envelope, authority — stays.
              const updateContext: ExecutionContext = context
                ? ({ ...context } as ExecutionContext)
                : ({} as ExecutionContext);
              delete (updateContext as any).rawUserMessage;
              delete (updateContext as any).trustedUserMessage;
              const result = await this.execute(
                { name: 'update_task', args: taskUpdateArgs(item) } as any,
                updateContext,
                workingSet
              );
              const applied = wasApplied(result.content || '', result.metadata);
              if (!applied) {
                const reason = String(result.content || 'the update was refused').slice(0, 240);
                taskState = markProposalItemFailed(taskState, set.setId, item.itemId, reason, now);
                updateOutcomes.push({ itemId: item.itemId, status: 'failed', message: reason });
                continue;
              }
              // Read back the STORED row and prove every requested field.
              let stored: any | undefined;
              try {
                const after = (await tauriAdapter.invoke<any[]>('task:list', { projectId: batchProjectId })) || [];
                stored = after.find((t: any) => String(t?.id ?? '') === String(item.targetId ?? ''));
              } catch {
                stored = undefined;
              }
              const verified = stored ? verifyTaskUpdateApplied(payload, stored) : { ok: false, mismatches: ['read-back'] };
              if (!verified.ok) {
                const reason =
                  `The update was written but could not be verified (${verified.mismatches.join(', ')}). ` +
                  'Please check the task. Nothing else was changed.';
                taskState = markProposalItemFailed(taskState, set.setId, item.itemId, reason, now);
                updateOutcomes.push({ itemId: item.itemId, status: 'unverified', message: reason });
                continue;
              }
              taskState = markProposalItemApplied(
                taskState,
                set.setId,
                item.itemId,
                { kind: 'task', id: String(item.targetId ?? ''), label: String(stored?.title ?? item.title) },
                now
              );
              updateOutcomes.push({
                itemId: item.itemId,
                status: 'updated',
                id: item.targetId,
                label: stored?.title,
                fields: Object.keys(payload),
                evidence: item.evidence ?? [],
                // The row's reviewed original values, for the durable undo
                // record the controller writes after a continuity apply.
                previousState: { id: item.targetId, ...(item.currentValues ?? {}) },
              });
            }

            const taskPersisted = await saveWorkflowState(convId, taskState);
            const blockedLines = applyPlan.blocked.map((b) => `${b.title} — ${b.message}`);
            const blockedNote =
              blockedLines.length > 0
                ? ` Not approved in this batch: ${blockedLines.join(' | ')}.`
                : '';
            const updatedCount = updateOutcomes.filter((o) => o.status === 'updated').length;
            const updateRefused = updateOutcomes.filter((o) => o.status !== 'updated');
            const updateNote =
              updateOutcomes.length > 0
                ? ` ${updatedCount} existing task${updatedCount === 1 ? '' : 's'} updated` +
                  (updateRefused.length > 0
                    ? `; ${updateRefused.length} refused: ` +
                      updateRefused.map((o) => String(o.message ?? '').replace(/\s+/g, ' ').slice(0, 160)).join(' | ')
                    : '') +
                  '.'
                : '';
            const createdContent = batch ? batch.content : pendingCreates.length > 0 ? 'No new tasks were created.' : '';
            const contentParts = [createdContent + blockedNote + updateNote].filter((s) => s.trim().length > 0);
            const appliedSomething = (batch?.applied ?? false) || updatedCount > 0;
            // Attach applied counts ONLY when this set belongs to a durable
            // reconciliation job. A normal proposal set must never be described
            // as an approved reconciliation, and a failed job read must not
            // invent the attribution.
            let reconciliationApplied: Record<string, unknown> | undefined;
            try {
              const reconJob = await loadReconciliationJob(
                { invoke: (command, args) => tauriAdapter.invoke(command, args) },
                convId,
                batchProjectId
              );
              if (reconJob?.proposalSetId === set.setId) {
                const batchMeta = (batch?.metadata ?? {}) as Record<string, unknown>;
                const taskBatch = (batchMeta.taskBatch ?? {}) as Record<string, unknown>;
                const created = Number(taskBatch.createdCount) || 0;
                const existing = Number(taskBatch.existingCount) || 0;
                const blocked = Number(taskBatch.blockedCount) || 0;
                reconciliationApplied = {
                  created,
                  existing,
                  blocked,
                  updated: updatedCount,
                  refused: updateRefused.length,
                  applied: created > 0 || updatedCount > 0,
                };
              }
            } catch {
              /* not a reconciliation set, or its coverage record is unreadable */
            }
            return {
              content:
                (contentParts.join(' ') || 'Nothing was changed.') +
                (appliedSomething ? '' : ' Nothing was changed.'),
              metadata: {
                ...(batch?.metadata ?? {}),
                // A partial success is the NORMAL case: an update applying
                // while a create was refused must not be reported as nothing
                // happened. Only "nothing applied" carries notApplied.
                notApplied: appliedSomething ? undefined : true,
                ...(reconciliationApplied ? { reconciliationApplied } : {}),
                workflowApply: {
                  setId: set.setId,
                  ...(batch?.batchId ? { batchId: batch.batchId } : {}),
                  persisted: taskPersisted,
                  updated: updatedCount,
                  updateResults: updateOutcomes,
                  blockedDependencies: applyPlan.blocked.map((b) => ({
                    itemId: b.itemId,
                    code: b.code,
                    message: b.message,
                  })),
                },
              },
            };
          }

          const results: Array<Record<string, unknown>> = [];
          let workingState = state;
          for (const itemId of requested) {
            const item = workingState.proposalSets
              .flatMap((s) => s.items)
              .find((i) => i.itemId === itemId);
            if (!item) {
              results.push({ itemId, status: 'unknown' });
              continue;
            }
            if (item.state === 'applied') {
              results.push({ itemId, status: 'already_applied', ref: item.appliedRef });
              continue;
            }
            if (item.state === 'dismissed') {
              results.push({ itemId, status: 'dismissed', message: 'That proposal item was dismissed. Nothing was changed.' });
              continue;
            }
            const args: Record<string, unknown> = { ...item.payload };
            if (!args.projectId && applyProjectId) args.projectId = applyProjectId;
            // The ONE executor: envelope, project scope, lifecycle, read-back.
            const result = await this.execute({ name: spec.tool, args } as any, context, workingSet);
            const applied = wasApplied(result.content || '', result.metadata);
            if (applied) {
              const created = getRecordedTo(spec.workingSetKind)[0];
              const ref =
                created && normaliseForRef(created.label) === normaliseForRef(item.title)
                  ? { kind: set.kind, id: created.id, label: created.label }
                  : undefined;
              workingState = markProposalItemApplied(workingState, set.setId, itemId, ref, Date.now());
              results.push({ itemId, status: 'applied', ref });
            } else {
              workingState = markProposalItemFailed(
                workingState,
                set.setId,
                itemId,
                String(result.content || 'the create was refused').slice(0, 200),
                Date.now()
              );
              results.push({ itemId, status: 'failed', message: result.content });
            }
          }
          const persisted = await saveWorkflowState(convId, workingState);
          const appliedCount = results.filter((r) => r.status === 'applied').length;
          const alreadyCount = results.filter((r) => r.status === 'already_applied').length;
          const failed = results.filter((r) => r.status === 'failed');
          const parts: string[] = [];
          if (appliedCount > 0) parts.push(`Created ${appliedCount} ${set.kind}.`);
          if (alreadyCount > 0) parts.push(`${alreadyCount} had already been created (nothing duplicated).`);
          if (failed.length > 0) {
            parts.push(
              `${failed.length} could not be created: ` +
                failed.map((f) => String(f.message || '').replace(/\s+/g, ' ').slice(0, 160)).join(' | ')
            );
          }
          if (parts.length === 0) parts.push('Nothing was created.');
          return {
            content: parts.join(' '),
            metadata: {
              ...(appliedCount === 0 && failed.length > 0 ? { notApplied: true } : {}),
              workflowApply: { setId: set.setId, results, persisted },
            },
          };
        }

        case 'show_result': {
          const { title, content: resultContent } = toolCall.args as {
            title?: string;
            content?: string;
          };
          if (!resultContent) return { content: 'show_result requires content.' };
          const resultTitle = title || 'Result';
          useNotebookResultStore.getState().setResult(resultTitle, resultContent);
          console.log(
            `[ToolExecutor] show_result: stored "${resultTitle}" (${Math.ceil(resultContent.length / 4)}t)`
          );
          // Return empty - the UI will show the result panel update notification separately
          // This prevents duplicate/generic messages when model already provided context
          return { content: '' };
        }

        // ── NOTEBOOK CRUD TOOLS ─────────────────────────────────────────────────
        case 'create_notebook': {
          const { name, description, projectId } = toolCall.args;
          if (!name) return { content: 'Error: Notebook name is required.' };
          const notebook = await tauriAdapter.invoke<any>('knowledgebase:create', {
            name,
            description: description || '',
          });
          if (!notebook) return { content: 'Error: Failed to create notebook.' };
          // Auto-link to project if projectId provided
          if (projectId) {
            try {
              await tauriAdapter.invoke<any>('project:linkKnowledgeBase', {
                projectId,
                knowledgeBaseId: notebook.id,
              });
              emitDataChanged({ type: 'project', action: 'update', id: projectId });
            } catch (e) {
              console.warn('[ToolExecutor] Failed to link notebook to project:', e);
            }
          }
          emitDataChanged({ type: 'all', action: 'create', id: notebook.id });
          return {
            content: `Successfully created notebook: "${notebook.name}" (ID: ${notebook.id})${projectId ? ' and linked to project' : ''}`,
          };
        }

        case 'rename_notebook': {
          const { id: kbId, name: newName, description: newDesc } = toolCall.args;
          if (!kbId) return { content: 'Error: Notebook ID is required.' };
          if (!newName) return { content: 'Error: New name is required.' };
          const kbData: any = { name: newName };
          if (newDesc !== undefined) kbData.description = newDesc;
          const updated = await ipc.knowledgebase.update(kbId, kbData);
          if (!updated) return { content: `Error: Failed to rename notebook (ID: ${kbId}).` };
          emitDataChanged({ type: 'all', action: 'update', id: kbId });
          return {
            content: `Successfully renamed notebook to "${updated.name}" (ID: ${updated.id})`,
          };
        }

        case 'delete_notebook':
          return this.runDelete(toolCall.name, toolCall.args, context);

        case 'list_notebook_documents': {
          const { knowledgeBaseId } = toolCall.args;
          if (!knowledgeBaseId) return { content: 'Error: Knowledge base ID is required.' };
          const docs =
            (await tauriAdapter.invoke<any>('knowledgebase:listDocuments', knowledgeBaseId)) || [];
          if (docs.length === 0) return { content: 'No documents found in this notebook.' };
          return {
            content:
              `Found ${docs.length} document(s):\n` +
              docs.map((d: any) => `- ${d.name || d.fileName || d.id} (ID: ${d.id})`).join('\n'),
          };
        }

        // ── RFI TOOLS ────────────────────────────────────────────────────────────
        // ── Contacts, meetings, deliverables, emails, finance ──────────────────
        // Every backend command below already existed and was registered; only
        // the tool was missing, so Atlas could see a register it had no way to
        // add to. A secretary who can read the address book but not write to it
        // is not much of a secretary.
        case 'create_contact': {
          const ca = toolCall.args as Record<string, any>;
          if (!ca.name) return { content: 'Error: name is required.', metadata: { notApplied: true } };
          // A contact legitimately has no project at all (an external contact
          // shared across several, filed via its own `projects` array), so
          // this is the one create_* tool where "unresolved" is not an error —
          // it just means an unlinked contact, exactly as before. But it should
          // still prefer the active project over leaving it unlinked, and an
          // explicitly-named-but-wrong project must still be reported.
          const contactProjRes = await resolveTargetProject(
            { projectId: ca.projectId, _projectName: ca._projectName },
            context
          );
          // A named project that doesn't resolve to exactly one row must be
          // reported, not silently filed as unlinked — only "no project was
          // named at all" (`unresolved`) leaves the contact unlinked. F-1c: a
          // `conflict` (an id and a name that disagree) belongs in this same
          // "must be reported" set — it is a named-but-wrong project too, and
          // without this it fell through to `contactProjectId = undefined`,
          // silently discarding the conflict instead of refusing on it.
          if (
            contactProjRes.kind === 'name-not-found' ||
            contactProjRes.kind === 'ambiguous' ||
            contactProjRes.kind === 'conflict'
          )
            return projectResolutionError(contactProjRes);
          const contactProjectId = contactProjRes.kind === 'resolved' ? contactProjRes.id : undefined;
          const created = await tauriAdapter.invoke<any>('contact:create', {
            name: ca.name,
            company: ca.company || '',
            email: ca.email || '',
            phone: ca.phone || '',
            role: ca.role || '',
            notes: ca.notes || '',
            projects: contactProjectId ? [contactProjectId] : [],
            source: 'atlas',
            isInternal: ca.isInternal === true,
          });
          if (!created) return { content: 'Error: could not create the contact.', metadata: { isError: true } };
          emitDataChanged({ type: 'contact', action: 'create', id: created.id });
          recordCreatedTo('contact', created.id, created.name);
          return {
            content: `Added contact "${created.name}"${created.company ? ` — ${created.company}` : ''}${created.role ? ` (${created.role})` : ''}.`,
          };
        }

        case 'update_contact': {
          const target = await resolveRegisterTarget({
            channel: 'contact:list',
            entityLabel: 'contact',
            args: toolCall.args,
            lookupKeys: ['email'],
            labelOf: (c) => registerLabel(c.name, c.company),
            context,
          });
          if (!target.ok) return { content: target.message, metadata: { notApplied: true } };
          const ua = toolCall.args as Record<string, any>;
          const patch: Record<string, any> = {};
          // A name used to FIND the row must not also be applied as a rename.
          if (ua.name && !target.usedTitleAsLookup) patch.name = ua.name;
          for (const k of ['company', 'email', 'phone', 'role', 'notes', 'isInternal']) {
            if (ua[k] !== undefined) patch[k] = ua[k];
          }
          if (Object.keys(patch).length === 0)
            return { content: 'Nothing to change on that contact. Nothing was changed.', metadata: { notApplied: true } };
          const written = await tauriAdapter.invoke<any>('contact:update', { id: target.id, data: patch });
          emitDataChanged({ type: 'contact', action: 'update', id: target.id });
          return { content: `Updated contact "${written?.name ?? target.row.name}".` };
        }

        case 'create_meeting_minutes': {
          const ma = toolCall.args as Record<string, any>;
          // A source document can seed the title, so it is enough on its own.
          if (!ma.title && !ma.sourceDocumentId) {
            return { content: 'Error: title is required.', metadata: { notApplied: true } };
          }
          // Meeting minutes may legitimately record no project (a general
          // internal meeting), same reasoning as create_contact above.
          const meetProjRes = await resolveTargetProject(
            { projectId: ma.projectId, _projectName: ma._projectName },
            context
          );
          // Same rule as create_contact: a named-but-ambiguous project must be
          // reported, not silently filed as a general internal meeting — and
          // (F-1c) so must a `conflict`, or it silently falls through to
          // `meetProjectId = undefined` instead of refusing.
          if (
            meetProjRes.kind === 'name-not-found' ||
            meetProjRes.kind === 'ambiguous' ||
            meetProjRes.kind === 'conflict'
          )
            return projectResolutionError(meetProjRes);
          const meetProjectId = meetProjRes.kind === 'resolved' ? meetProjRes.id : undefined;
          // Link to the exact meeting when the model names one — resolved
          // BEFORE the write, and only when it is a REAL event that belongs to
          // the resolved project (or the event has no project). An unresolvable
          // id is dropped rather than stored, so a stale/fabricated id cannot
          // put a phantom association on the record; the minutes are still
          // created and the same-project/same-day fallback still finds them.
          let linkedEventId: string | undefined;
          const projectEvents = async (): Promise<CalendarEvent[]> =>
            ((await tauriAdapter
              .invoke<CalendarEvent[]>('event:list', meetProjectId ? { projectId: meetProjectId } : undefined)
              .catch(() => [])) || []) as CalendarEvent[];
          if (typeof ma.sourceEventId === 'string' && ma.sourceEventId.trim()) {
            const wanted = ma.sourceEventId.trim();
            const ev = (await tauriAdapter.invoke<any>('event:get', wanted).catch(() => null)) as
              | { id?: string; projectId?: string }
              | null;
            const evProject = ev?.projectId ?? undefined;
            const sameProject = !meetProjectId || !evProject || evProject === meetProjectId;
            if (ev?.id && sameProject) linkedEventId = ev.id;
            // A live model may pass the meeting's TITLE (or a non-UUID label)
            // where the schema asks for an id. Resolve it deterministically
            // within the project instead of silently dropping the association.
            if (!linkedEventId && !looksLikeUuid(wanted)) {
              const byTitle = resolveMeetingForRequest(await projectEvents(), {
                title: wanted,
                projectId: meetProjectId,
              });
              if (byTitle.kind === 'resolved') linkedEventId = byTitle.event.id;
            }
          }
          // Stage C — link an already-uploaded Notebook document BY REFERENCE.
          // The Rust resolver proves the document's notebook is linked to this
          // project and that its app-managed source exists; no bytes are copied
          // and no second ingestion happens.
          let sourceRef: Awaited<ReturnType<typeof resolveNotebookSource>> | undefined;
          if (typeof ma.sourceDocumentId === 'string' && ma.sourceDocumentId.trim()) {
            if (!meetProjectId) {
              return {
                content:
                  'A Notebook document link needs the project the document belongs to. Name the project. Nothing was changed.',
                metadata: { notApplied: true },
              };
            }
            try {
              sourceRef = await resolveNotebookSource(ma.sourceDocumentId.trim(), meetProjectId);
            } catch (e: any) {
              return {
                content: `Could not link the Notebook document: ${String(e?.message ?? e)}`,
                metadata: { notApplied: true },
              };
            }
          }
          // A NOTEBOOK SOURCE BELONGS TO A MEETING. The model may pass a title
          // where the schema asks for an event id; resolve that title against
          // THIS project's events before deciding the association is missing.
          if (sourceRef && !linkedEventId) {
            const wantedTitle = String(ma.title || '').trim();
            if (wantedTitle) {
              const byTitle = resolveMeetingForRequest(await projectEvents(), {
                title: wantedTitle,
                projectId: meetProjectId,
              });
              if (byTitle.kind === 'resolved') linkedEventId = byTitle.event.id;
            }
          }
          // Idempotency: the SAME Notebook source already linked to the SAME
          // meeting is ONE association, never a second minutes record. This is
          // a repeated model call or a retry after a lost response, and the
          // record it would otherwise duplicate is a contract document.
          if (sourceRef && linkedEventId && meetProjectId) {
            const existing =
              (await tauriAdapter.invoke<any[]>('meetingMinutes:list', {
                projectId: meetProjectId,
              })) || [];
            const already = existing.find(
              (rec) =>
                recordSourceEventId(rec) === linkedEventId &&
                recordFiles(rec).some((f) => f.sourceDocumentId === sourceRef!.documentId),
            );
            if (already) {
              return {
                content:
                  `The Notebook source "${sourceRef.name}" is already linked to that meeting ` +
                  `(ID: ${already.id}) — nothing was created or duplicated.`,
                metadata: {
                  meetingMinutesId: already.id,
                  projectId: meetProjectId,
                  alreadyLinked: true,
                  recordType: 'meeting_minutes',
                },
              };
            }
          }

          // A minutes record created from a Notebook source with NO meeting is
          // an unlinked row no calendar meeting shows. The owner's request
          // ("tengdu hana við réttan fund") is the association, so refuse rather
          // than persist half of it — and name the real meetings so the next
          // attempt can pass an id. A record with no source (ordinary minutes)
          // is unaffected.
          if (sourceRef && !linkedEventId) {
            const events = await projectEvents();
            const list = events
              .slice(0, 8)
              .map((e) => `"${e.title}" (id ${e.id})`)
              .join('; ');
            return {
              content:
                `Refused: the Notebook source "${sourceRef.name}" can only be linked to a specific meeting, and none was resolved. ` +
                `Meetings in this project: ${list || 'none'}. Pass the meeting's sourceEventId (from list_events), or use ` +
                `attach_meeting_minutes with meetingTitle. Nothing was changed.`,
              metadata: {
                notApplied: true,
                projectId: meetProjectId,
                sourceDocumentId: sourceRef.documentId,
                recordType: 'meeting_minutes',
              },
            };
          }

          // P2-2A/2B (v3.79.20 HIGH-2) — a meeting date the user never gave is
          // not the model's to invent; the app's own "now" is the default.
          const meetDateSupported = ma.meetingDate && shouldPersistModelDate(context?.rawUserMessage, ma.meetingDate);
          const meetDateMs = meetDateSupported ? normalizeDate(ma.meetingDate, false) : undefined;
          // FS-013-05 fields live in the `data` JSON blob (schema v21) and are
          // sent as a CANONICAL MeetingMinutesData OBJECT — never a pre-stringified
          // blob. The Rust command stores the object verbatim AND flattens
          // `data.date`/`data.meetingTitle` into their columns; the previous
          // `JSON.stringify(...)` double-encoded it, so `meeting_minutes.data`
          // came back as a JSON *string*, `coerceMeeting` read every field as
          // absent, and `meeting_date` was left empty. A record Atlas created was
          // therefore unreadable in the meeting-minutes UI. `newEmptyMeeting`
          // seeds the free-form header/footer the dialog renders.
          const base = newEmptyMeeting('is');
          const minutesData: MeetingMinutesData = {
            ...base,
            meetingTitle: String(ma.title || sourceRef?.name || ''),
            sourceEventId: linkedEventId,
            sourceDocumentId: sourceRef?.documentId,
            date: meetDateMs ? toIsoDate(new Date(meetDateMs)) : toIsoDate(new Date()),
            attendees: (Array.isArray(ma.attendees) ? ma.attendees : []).map((a: any, i: number) =>
              typeof a === 'string'
                ? { id: `a-${i}`, name: a, company: '', email: '', phone: '', present: true }
                : {
                    id: String(a?.id ?? `a-${i}`),
                    name: String(a?.name ?? ''),
                    company: String(a?.company ?? ''),
                    email: String(a?.email ?? ''),
                    phone: String(a?.phone ?? ''),
                    present: a?.present !== false,
                  },
            ),
            items: [
              ...(Array.isArray(ma.decisions) ? ma.decisions : []).map((d: any, i: number) => ({
                id: `i-d${i}`,
                itemNo: '',
                topic: '',
                content: String(d),
                actionBy: '',
                dateRequired: '',
                isNew: true,
              })),
              ...(Array.isArray(ma.actionItems) ? ma.actionItems : []).map((t: any, i: number) => ({
                id: `i-a${i}`,
                itemNo: '',
                topic: String(t),
                content: '',
                actionBy: '',
                dateRequired: '',
                isNew: true,
              })),
            ],
            // A Notebook source is a REFERENCE, never a copied attachment.
            files: sourceRef ? [notebookFileFromSource(sourceRef, 'atlas')] : [],
          };
          // `meeting_minutes_create(data)` takes ONE command argument named
          // `data`; an object that already carries a `data` key is passed
          // through by the adapter, so the wrapper must be explicit or Rust
          // receives only the blob and drops the project/title.
          const mm = await tauriAdapter.invoke<any>('meetingMinutes:create', {
            data: {
              projectId: meetProjectId || null,
              title: ma.title || sourceRef?.name || '',
              summary: ma.summary || '',
              // An OBJECT, exactly as the UI dialog sends it (see the note above).
              data: minutesData,
            },
          });
          if (!mm) return { content: 'Error: could not save the minutes.', metadata: { isError: true } };
          // A Notebook link is a provenance claim, so READ IT BACK before it is
          // announced. A create that dropped the reference is reported, never
          // presented as a successful link.
          if (sourceRef) {
            const stored = await tauriAdapter
              .invoke<any>('meetingMinutes:get', { id: mm.id })
              .catch(() => null);
            let blob: any = stored?.data;
            if (typeof blob === 'string') {
              try { blob = JSON.parse(blob); } catch { blob = null; }
            }
            const linked = Array.isArray(blob?.files)
              ? blob.files.some((f: any) => f?.sourceDocumentId === sourceRef!.documentId)
              : false;
            if (!linked) {
              return {
                content:
                  'The minutes record was created but the Notebook source link could not be verified. ' +
                  'Open the record and link the document again. Nothing else was changed.',
                metadata: { isError: true },
              };
            }
          }
          emitDataChanged({ type: 'meeting_minutes', action: 'create', id: mm.id, projectId: meetProjectId });
          const counts: string[] = [];
          if (minutesData.attendees.length) counts.push(`${minutesData.attendees.length} attendee(s)`);
          if (minutesData.items.length) counts.push(`${minutesData.items.length} item(s)`);
          if (linkedEventId) counts.push('linked to the meeting');
          if (sourceRef) counts.push(`linked to Notebook source "${sourceRef.name}" (no copy)`);
          return {
            content: `Recorded minutes "${mm.title}"${counts.length ? ` — ${counts.join(', ')}` : ''}. (ID: ${mm.id})`,
          };
        }

        case 'list_meeting_minutes': {
          // A meeting-minutes record is its OWN record type. The old output
          // ended at `(ID: …)`, and the live Notebook turn passed that id to
          // `read_artifact` — three times — because nothing said what kind of
          // id it was or how to open it.
          const mlArgs = toolCall.args as Record<string, any>;
          let mlProjectId: string | undefined;
          let mlProjectName: string | undefined;
          if (mlArgs.projectId) {
            const resolved = await resolveProjectReferenceStrict(mlArgs.projectId, 'meeting minutes');
            if (!resolved.ok) {
              return {
                content: resolved.content,
                metadata: {
                  notApplied: true,
                  ...(resolved.code === 'TOOL_EXECUTION_FAILED' ? { isError: true } : {}),
                  outcomeCode: resolved.code,
                },
              };
            }
            mlProjectId = resolved.id;
            mlProjectName = resolved.name;
          }

          let rows: any[];
          try {
            rows = (await tauriAdapter.invoke<any[]>(
              'meetingMinutes:list',
              mlProjectId ? { projectId: mlProjectId } : {},
            )) || [];
          } catch (error) {
            // A failed read is a failure, never "no minutes".
            return {
              content: `The meeting minutes could not be read (${error instanceof Error ? error.message : String(error)}). Nothing was changed.`,
              metadata: { isError: true, notApplied: true, outcomeCode: 'TOOL_EXECUTION_FAILED' },
            };
          }

          const scope = mlProjectName ? ` for ${mlProjectName}` : '';
          if (rows.length === 0) {
            return {
              content:
                `No meeting minutes are recorded${scope}. This is a genuine empty result from the ` +
                'meeting-minutes register — not a failed lookup. Nothing was changed. ' +
                'This register holds only SAVED minutes rows: meeting notes uploaded as Notebook ' +
                'documents (PDF/DOCX) are not rows here. Use list_knowledge_bases with this project ' +
                'and search_knowledge_base to check the documents.',
              metadata: { projectId: mlProjectId, recordType: 'meeting_minutes' },
            };
          }

          const sorted = [...rows].sort(compareMinutesRecency);
          const newest = sorted[0];
          const mlLines = sorted.map((m: any) => {
            const day = minutesDay(m) || 'date not recorded';
            const title = m.title || m.meetingTitle || '(untitled minutes)';
            const marker = m.id === newest?.id ? ' — NEWEST (by meeting date)' : '';
            return `- [meeting_minutes] "${enc(title, 200)}" — ${day} (ID: ${m.id})${marker}`;
          });

          return {
            content:
              `Found ${rows.length} meeting minute(s)${scope} — record type: MEETING MINUTES ` +
              '(meeting_minutes; NOT artifacts and NOT communications):\n' +
              mlLines.join('\n') +
              '\n\nRead the content with `read_meeting_minutes` and the record id. ' +
              'Do NOT pass one of these ids to `read_artifact` — that is a different register.\n' +
              'Newest is decided by the MEETING date, not by when the row was created or imported.\n' +
              'IMPORTANT: this register holds only SAVED minutes rows. Newer meeting notes may exist ' +
              'as uploaded Notebook documents and are NOT listed here. Before saying a meeting record ' +
              'does not exist, call list_knowledge_bases with this project and search_knowledge_base ' +
              'for the meeting name/number. "NEWEST" here means the newest saved minutes row.',
            metadata: {
              projectId: mlProjectId,
              recordType: 'meeting_minutes',
              meetingMinutesIds: sorted.map((m: any) => m.id),
              newestMeetingMinutesId: newest?.id,
            },
          };
        }

        case 'read_meeting_minutes': {
          // Read ONE minutes record's actual content. This is the tool the
          // Notebook question needed and never had: the row carries the
          // attendees, items, decisions and action items in its `data` blob.
          const rmArgs = toolCall.args as Record<string, any>;
          let record: any = null;
          let rmProjectName: string | undefined;

          const rmId = typeof rmArgs.id === 'string' ? rmArgs.id.trim() : '';
          if (rmId) {
            try {
              record = await tauriAdapter.invoke<any>('meetingMinutes:get', { id: rmId });
            } catch (error) {
              return {
                content: `The meeting minutes could not be read (${error instanceof Error ? error.message : String(error)}). Nothing was changed.`,
                metadata: { isError: true, notApplied: true, outcomeCode: 'TOOL_EXECUTION_FAILED' },
              };
            }
            if (!record?.id) {
              const wrongType = await describeWrongRecordType(rmId, 'meeting_minutes');
              return {
                content:
                  wrongType ??
                  `No meeting-minutes record with id ${rmId} exists. It may have been deleted, or the id may belong to ` +
                    'another register (a communication id is read with read_communication; an artifact id with read_artifact). ' +
                    'Nothing was changed.',
                metadata: { notApplied: true, outcomeCode: 'TARGET_NOT_FOUND', targetResolution: { kind: 'meeting_minutes', id: rmId } },
              };
            }
          } else {
            // "Latest" is the ordinary question. Scope by the project the call
            // named, else the project the USER named, else the open page — and
            // never guess among projects: an ambiguous reference refuses.
            const latestRef =
              rmArgs.projectId ||
              context?.namedProjectId ||
              context?.projectId ||
              undefined;
            let latestProjectId: string | undefined;
            if (latestRef) {
              const resolved = await resolveProjectReferenceStrict(latestRef, 'meeting minutes');
              if (!resolved.ok) {
                return {
                  content: resolved.content,
                  metadata: {
                    notApplied: true,
                    ...(resolved.code === 'TOOL_EXECUTION_FAILED' ? { isError: true } : {}),
                    outcomeCode: resolved.code,
                  },
                };
              }
              latestProjectId = resolved.id;
              rmProjectName = resolved.name;
            }
            let rows: any[];
            try {
              rows = (await tauriAdapter.invoke<any[]>(
                'meetingMinutes:list',
                latestProjectId ? { projectId: latestProjectId } : {},
              )) || [];
            } catch (error) {
              return {
                content: `The meeting minutes could not be read (${error instanceof Error ? error.message : String(error)}). Nothing was changed.`,
                metadata: { isError: true, notApplied: true, outcomeCode: 'TOOL_EXECUTION_FAILED' },
              };
            }
            record = latestMeetingMinutes(rows);
            if (!record) {
              return {
                content:
                  `No meeting minutes are recorded${rmProjectName ? ` for ${rmProjectName}` : ''}. ` +
                  'This is a genuine empty result from the meeting-minutes register. Nothing was changed.',
                metadata: { recordType: 'meeting_minutes', projectId: latestProjectId },
              };
            }
          }

          // A project label makes the answer unambiguous when the minutes were
          // read from the portfolio rather than one project.
          if (!rmProjectName && record.projectId) {
            try {
              const projects = (await tauriAdapter.invoke<Project[]>('project:list', undefined)) || [];
              rmProjectName = String(projects.find((p) => p.id === record.projectId)?.name ?? '') || undefined;
            } catch {
              /* a name is a nicety; the record id and date still answer */
            }
          }

          const formatted = formatMinutesForModel(record, { projectName: rmProjectName });
          return {
            content: formatted.text,
            metadata: {
              meetingMinutesId: formatted.id,
              meetingDate: formatted.day,
              recordType: 'meeting_minutes',
              projectId: record.projectId ?? undefined,
              itemCount: formatted.itemCount,
              hasContent: formatted.hasContent,
              sourceIds: [formatted.id],
            },
          };
        }

        case 'update_meeting_minutes': {
          // 3.79.30 (Phase 1) — correct one existing minutes record.
          //
          // The Rust command replaces the whole `data` blob when one is
          // supplied, so this handler NEVER hands it a model-built blob: it
          // reads the stored record, patches only the supplied fields
          // (`meetingMinutesEdit.applyMinutesPatch`), re-reads immediately
          // before writing, writes the merged blob, then reads back and proves
          // every changed path persisted. It never moves the record's project,
          // never invents a value, and refuses an ambiguous/unknown/stale
          // target.
          const umArgs = toolCall.args as Record<string, any>;
          const umId = typeof umArgs.id === 'string' ? umArgs.id.trim() : '';
          const umTargetName = typeof umArgs.targetName === 'string' ? umArgs.targetName.trim() : '';
          const umMeetingDate = typeof umArgs.meetingDate === 'string' ? umArgs.meetingDate.trim() : '';

          // Scope the lookup to the project the call/context named, when any.
          const umScopeRef = umArgs.projectId || context?.namedProjectId || context?.projectId || undefined;
          let umProjectId: string | undefined;
          let umProjectName: string | undefined;
          if (umScopeRef) {
            const resolved = await resolveProjectReferenceStrict(umScopeRef, 'meeting minutes');
            if (!resolved.ok) {
              return {
                content: resolved.content,
                metadata: {
                  notApplied: true,
                  ...(resolved.code === 'TOOL_EXECUTION_FAILED' ? { isError: true } : {}),
                  outcomeCode: resolved.code,
                },
              };
            }
            umProjectId = resolved.id;
            umProjectName = resolved.name;
          }

          let umRecord: any = null;
          if (umId) {
            try {
              umRecord = await tauriAdapter.invoke<any>('meetingMinutes:get', { id: umId });
            } catch (error) {
              return {
                content: `The meeting minutes could not be read (${error instanceof Error ? error.message : String(error)}). Nothing was changed.`,
                metadata: { isError: true, notApplied: true, outcomeCode: 'TOOL_EXECUTION_FAILED' },
              };
            }
          } else {
            let rows: any[];
            try {
              rows = (await tauriAdapter.invoke<any[]>(
                'meetingMinutes:list',
                umProjectId ? { projectId: umProjectId } : {},
              )) || [];
            } catch (error) {
              return {
                content: `The meeting minutes could not be read (${error instanceof Error ? error.message : String(error)}). Nothing was changed.`,
                metadata: { isError: true, notApplied: true, outcomeCode: 'TOOL_EXECUTION_FAILED' },
              };
            }
            const resolution = resolveMinutesTarget(rows, {
              targetName: umTargetName,
              meetingDate: umMeetingDate,
            });
            if (resolution.kind === 'ambiguous') {
              return {
                content: ambiguousMinutesMessage(resolution.candidates),
                metadata: { notApplied: true, outcomeCode: 'TARGET_AMBIGUOUS' },
              };
            }
            if (resolution.kind !== 'resolved') {
              return {
                content: resolution.reason,
                metadata: { notApplied: true, outcomeCode: resolution.kind === 'missing-reference' ? 'TARGET_REQUIRED' : 'TARGET_NOT_FOUND' },
              };
            }
            umRecord = resolution.record;
          }

          if (!umRecord?.id) {
            const wrongType = umId ? await describeWrongRecordType(umId, 'meeting_minutes') : null;
            return {
              content:
                wrongType ??
                `No meeting-minutes record with id ${umId || '(none)'} exists. It may have been deleted, or the id may belong to ` +
                  'another register. Nothing was changed.',
              metadata: { notApplied: true, outcomeCode: 'TARGET_NOT_FOUND' },
            };
          }

          // Cross-project isolation: a record the call scoped by project must
          // belong to it. A record in another project is never edited.
          if (umProjectId && umRecord.projectId && umRecord.projectId !== umProjectId) {
            return {
              content:
                `That meeting-minutes record belongs to a different project (${umRecord.projectId}), not ${umProjectName ?? umProjectId}. ` +
                'Nothing was changed.',
              metadata: { notApplied: true, outcomeCode: 'PROJECT_MISMATCH' },
            };
          }

          const umRecordProject = umRecord.projectId ?? undefined;
          if (umRecordProject) {
            const lifecycleBlock = await blockMutationForProjectId(umRecordProject);
            if (lifecycleBlock) return lifecycleBlock;
          }

          // Stale-revision guard: the caller can bind the revision it read.
          const umBase =
            typeof umArgs.baseUpdatedAt === 'number' ? umArgs.baseUpdatedAt : Number(umArgs.baseUpdatedAt);
          if (Number.isFinite(umBase) && umBase !== Number(umRecord.updatedAt)) {
            return {
              content:
                'That meeting-minutes record has changed since you read it (updatedAt no longer matches), so your edit ' +
                'would overwrite a newer change. Re-read it with read_meeting_minutes and apply the correction again. ' +
                'Nothing was changed.',
              metadata: { notApplied: true, outcomeCode: 'STALE_REVISION' },
            };
          }

          const patch: MinutesPatch = {};
          const patchable: Array<keyof MinutesPatch> = [
            'title', 'summary', 'meetingTitle', 'meetingNo', 'date', 'location', 'timeStart',
            'timeEnd', 'copiesTo', 'nextMeeting', 'minutedBy', 'meetingEnded', 'projectNo',
            'projectName', 'package', 'nr',
          ];
          for (const key of patchable) {
            if (umArgs[key] !== undefined) (patch as any)[key] = String(umArgs[key]);
          }
          if (Array.isArray(umArgs.items)) patch.items = umArgs.items;
          if (Array.isArray(umArgs.addItems)) patch.addItems = umArgs.addItems;

          const raw = rawMinutesData(umRecord);
          const applied = applyMinutesPatch(raw, patch);
          if (!applied.ok) {
            return {
              content:
                `That edit could not be applied as written:\n${applied.errors.join('\n')}\n` +
                'Read the record again with read_meeting_minutes and retry. Nothing was changed.',
              metadata: { notApplied: true, outcomeCode: 'PATCH_INVALID' },
            };
          }
          const columnChanges = minutesColumnChanges(umRecord, patch);
          const changes = [...columnChanges, ...applied.changes];
          if (changes.length === 0) {
            return {
              content:
                `Nothing to change: the minutes "${umRecord.title || umRecord.id}" already hold those values. ` +
                'Nothing was changed.',
              metadata: { notApplied: true, outcomeCode: 'NO_OP' },
            };
          }

          // Substantial edits are shown before they are made. The first call
          // returns the exact before/after and writes nothing; only a repeat
          // carrying `confirmSubstantial: true` applies it. `minute edits` are
          // where a model paraphrases a decision, so the person sees the text.
          if (isSubstantialMinutesEdit(changes) && umArgs.confirmSubstantial !== true) {
            return {
              content:
                `This is a substantial edit to "${umRecord.title || umRecord.id}" (${changes.length} change(s)), so I have not ` +
                `written it yet. Review the before/after below and confirm to apply:\n\n${renderMinutesPreview(changes)}\n\n` +
                'Nothing was changed.',
              metadata: {
                notApplied: true,
                outcomeCode: 'PREVIEW_REQUIRED',
                minutesEditPreview: {
                  meetingMinutesId: umRecord.id,
                  changes: changes.map((c) => ({ path: c.path, before: c.before, after: c.after })),
                },
                targetResolution: { kind: 'meeting_minutes', id: umRecord.id },
              },
            };
          }

          // Re-read immediately before the write: a change between resolution
          // and here must not be silently overwritten.
          let fresh: any;
          try {
            fresh = await tauriAdapter.invoke<any>('meetingMinutes:get', { id: umRecord.id });
          } catch (error) {
            return {
              content: `The meeting minutes could not be re-read (${error instanceof Error ? error.message : String(error)}). Nothing was changed.`,
              metadata: { isError: true, notApplied: true, outcomeCode: 'TOOL_EXECUTION_FAILED' },
            };
          }
          if (!fresh?.id) {
            return {
              content: 'The meeting-minutes record no longer exists. Nothing was changed.',
              metadata: { notApplied: true, outcomeCode: 'TARGET_NOT_FOUND' },
            };
          }
          if (Number(fresh.updatedAt) !== Number(umRecord.updatedAt)) {
            return {
              content:
                'That meeting-minutes record changed while I was preparing the edit, so it was not saved over. ' +
                'Re-read it and apply the correction again. Nothing was changed.',
              metadata: { notApplied: true, outcomeCode: 'STALE_REVISION' },
            };
          }
          // Re-apply against the FRESH blob so the merge cannot be built on a
          // stale base.
          const reApplied = applyMinutesPatch(rawMinutesData(fresh), patch);
          if (!reApplied.ok || !reApplied.next) {
            return {
              content:
                `That edit could not be applied to the current record:\n${(reApplied.errors || []).join('\n')}\n` +
                'Nothing was changed.',
              metadata: { notApplied: true, outcomeCode: 'PATCH_INVALID' },
            };
          }

          const writePayload: Record<string, any> = { data: reApplied.next };
          if (patch.title !== undefined) writePayload.title = patch.title;
          if (patch.summary !== undefined) writePayload.summary = patch.summary;
          let updated: any;
          try {
            updated = await tauriAdapter.invoke<any>('meetingMinutes:update', {
              id: umRecord.id,
              data: writePayload,
            });
          } catch (error) {
            return {
              content: `The meeting minutes could not be saved (${error instanceof Error ? error.message : String(error)}). Nothing was changed.`,
              metadata: { isError: true, notApplied: true, outcomeCode: 'TOOL_EXECUTION_FAILED' },
            };
          }

          // READ BACK the persisted row and prove each changed path landed.
          let readBack: any;
          try {
            readBack = await tauriAdapter.invoke<any>('meetingMinutes:get', { id: umRecord.id });
          } catch (error) {
            return {
              content:
                `The edit was sent but could not be verified (${error instanceof Error ? error.message : String(error)}). ` +
                'Treat it as UNCONFIRMED and read the record before relying on it.',
              metadata: { isError: true, notApplied: true, outcomeCode: 'READBACK_FAILED' },
            };
          }
          const missing = verifyMinutesPatch(readBack ?? updated ?? {}, reApplied.next, changes);
          if (missing.length > 0) {
            return {
              content:
                `The edit was sent but the read-back does not show ${missing.length} of the changes (${missing.slice(0, 5).join(', ')}). ` +
                'Treat it as NOT applied and read the record. Nothing is being reported as changed.',
              metadata: { isError: true, notApplied: true, outcomeCode: 'READBACK_MISMATCH', missing },
            };
          }

          emitDataChanged({
            type: 'meeting_minutes',
            action: 'update',
            id: umRecord.id,
            projectId: umRecordProject,
          });
          return {
            content:
              `Updated ${changes.length} field(s) in "${readBack?.title || umRecord.title || umRecord.id}" ` +
              `(ID: ${umRecord.id}).\n\n${renderMinutesPreview(changes)}\n\n` +
              'Every other field, attendee and item was left exactly as it was, and the result was read back from the database.',
            metadata: {
              meetingMinutesId: umRecord.id,
              projectId: umRecordProject,
              changedPaths: changes.map((c) => c.path),
              recordType: 'meeting_minutes',
              previousState: { id: umRecord.id, title: umRecord.title, updatedAt: umRecord.updatedAt },
              targetResolution: {
                status: 'resolved',
                kind: 'meeting_minutes',
                id: umRecord.id,
                resolutionSource: 'explicit',
              },
            },
          };
        }
        case 'attach_meeting_minutes': {
          const aa = toolCall.args as Record<string, any>;
          // Discovery window: a couple of years either side. A LATE attachment
          // to last year's meeting is exactly what this tool is for, so the
          // window must not be "today".
          const winStart = new Date(); winStart.setFullYear(winStart.getFullYear() - 2);
          const winEnd = new Date(); winEnd.setFullYear(winEnd.getFullYear() + 2);
          const allEvents =
            (await tauriAdapter.invoke<any[]>('event:list', {
              startDate: winStart.getTime(),
              endDate: winEnd.getTime(),
            })) || [];

          const resolution = resolveMeetingForRequest(allEvents, {
            id: aa.eventId,
            title: aa.meetingTitle ?? aa.targetName,
            date: aa.meetingDate,
            projectId: aa.projectId,
          });
          if (resolution.kind === 'ambiguous') {
            const list = resolution.candidates.slice(0, 10).map((e) => `- ${describeMeeting(e)}`).join('\n');
            return {
              content:
                `More than one meeting matches that request, so I did not pick one. ` +
                `Which meeting should receive the document? Do NOT choose for the user.\n${list}\nNothing was changed.`,
              metadata: { notApplied: true },
            };
          }
          if (resolution.kind === 'not-found') {
            return {
              content:
                'No meeting matched that request. Name the meeting by its exact title and date, ' +
                'or find its id with list_events. Nothing was changed.',
              metadata: { notApplied: true },
            };
          }
          const meeting = resolution.event;

          // A Notebook document already in this project is linked BY REFERENCE
          // (Stage C): no file picker, no second copy, no re-ingestion.
          const sourceDocumentId =
            typeof aa.documentId === 'string' && aa.documentId.trim()
              ? aa.documentId.trim()
              : typeof aa.sourceDocumentId === 'string' && aa.sourceDocumentId.trim()
                ? aa.sourceDocumentId.trim()
                : undefined;

          // A local file the application has not already resolved is chosen by
          // the USER through the OS picker — the model cannot reach an
          // arbitrary path, and must never pretend it did.
          let filePath: string | undefined =
            typeof aa.filePath === 'string' && aa.filePath.trim() ? aa.filePath.trim() : undefined;
          if (!sourceDocumentId && !filePath) {
            const picked = await tauriAdapter.invoke<any>('dialog:openFile', {
              multiple: false,
              filters: [{ name: 'Documents', extensions: ['pdf', 'doc', 'docx', 'txt', 'md', 'png', 'jpg', 'jpeg'] }],
            });
            if (picked && !picked.canceled) filePath = picked.filePaths?.[0];
          }
          if (!sourceDocumentId && !filePath) {
            return {
              content:
                'No document was selected, so nothing was attached. Ask the user to choose the file, ' +
                'then try again. Nothing was changed.',
              metadata: { notApplied: true },
            };
          }

          // Lifecycle authority on the RESOLVED project — this is a
          // project-bound write whose name is not a register verb, so the
          // central lifecycle gate (which keys on the project-scoped tool shape)
          // does not cover it and it checks the row's own project here.
          const attachLifecycle = await blockMutationForProjectId(meeting.projectId ?? undefined);
          if (attachLifecycle) return { content: attachLifecycle.content, metadata: attachLifecycle.metadata };

          const mmRecords =
            (await tauriAdapter.invoke<any[]>(
              'meetingMinutes:list',
              meeting.projectId ? { projectId: meeting.projectId } : {}
            )) || [];
          let meetingProject: any | undefined;
          if (meeting.projectId) {
            const projects = (await tauriAdapter.invoke<Project[]>('project:list', undefined)) || [];
            meetingProject = projects.find((p) => p.id === meeting.projectId);
            // The meeting was resolved from a CROSS-PROJECT event list, so the
            // row's own project must be covered by the USER's authority â€” not
            // merely chosen by an event id the model supplied. Without this a
            // model could file a document against another project's meeting
            // while the turn's own project was the one lifecycle-checked (the
            // pre-existing local-file path had the same shape). The handler's
            // document resolver still proves the Notebook belongs to the
            // meeting's project; this proves the meeting belongs to the turn.
            const notAuthorized = projectAuthorityRefusal(context, meeting.projectId, projects);
            if (notAuthorized) return projectResolutionError(notAuthorized);
          }

          try {
            const day = new Date(meeting.startDate).toISOString().slice(0, 10);

            if (sourceDocumentId) {
              if (!meeting.projectId) {
                return {
                  content:
                    'That meeting has no project, so a Notebook source cannot be proven to belong to it. ' +
                    'Link the meeting to a project, or attach a local file. Nothing was changed.',
                  metadata: { notApplied: true },
                };
              }
              const linked = await attachNotebookDocumentToMeeting(
                meeting,
                { projectId: meeting.projectId, documentId: sourceDocumentId },
                {
                  addedBy: 'atlas',
                  project: meetingProject
                    ? { name: meetingProject.name, projectNr: (meetingProject as any).projectNr }
                    : undefined,
                  records: mmRecords,
                },
              );
              emitDataChanged({
                type: 'meeting_minutes',
                action: linked.created ? 'create' : 'update',
                id: linked.record.id,
                projectId: meeting.projectId ?? undefined,
              });
              return {
                content: linked.alreadyLinked
                  ? `"${linked.file.name}" is already linked to "${meeting.title}" (${day}) — nothing was copied or duplicated. (ID: ${linked.record.id})`
                  : `Linked Notebook source "${linked.file.name}" to "${meeting.title}" (${day})` +
                    `${linked.created ? ' — and created the minutes record for this meeting' : ''}. ` +
                    `No second copy was made. (ID: ${linked.record.id})`,
              };
            }

            const attached = await attachFileToMeeting(meeting, filePath as string, {
              addedBy: 'atlas',
              project: meetingProject
                ? { name: meetingProject.name, projectNr: (meetingProject as any).projectNr }
                : undefined,
              records: mmRecords,
            });
            emitDataChanged({
              type: 'meeting_minutes',
              action: attached.created ? 'create' : 'update',
              id: attached.record.id,
              projectId: meeting.projectId ?? undefined,
            });
            return {
              content:
                `Attached "${attached.file.name}" to "${meeting.title}" (${day})` +
                `${attached.created ? ' — and created the minutes record for this meeting' : ''}. ` +
                `(ID: ${attached.record.id})`,
            };
          } catch (e: any) {
            return {
              content: `Could not attach the document: ${String(e?.message ?? e)} Nothing was changed.`,
              metadata: { notApplied: true },
            };
          }
        }

        case 'create_deliverable': {
          const da = toolCall.args as Record<string, any>;
          if (!da.title) return { content: 'Error: title is required.', metadata: { notApplied: true } };
          const delProjRes = await resolveTargetProject(
            { projectId: da.projectId, _projectName: da._projectName },
            context
          );
          if (delProjRes.kind !== 'resolved') return projectResolutionError(delProjRes);
          const delProjectId = delProjRes.id;
          // Deliverable dates the user did not give are not the model's to invent.
          const delMsg = context?.rawUserMessage;
          const plannedStartKept = da.plannedStart && shouldPersistModelDate(delMsg, da.plannedStart);
          const plannedDueKept = da.plannedDue && shouldPersistModelDate(delMsg, da.plannedDue);
          // P2-2A/2B — an invented status/priority is dropped; the register's
          // own documented defaults apply.
          const delCreateFields: Record<string, unknown> = { status: da.status, priority: da.priority };
          dropModelInferredFields(
            delCreateFields,
            { status: 'status', priority: 'priority' },
            delMsg,
            { status: ['planned'], priority: ['medium'] }
          );
          const created = await tauriAdapter.invoke<any>('deliverable_create', {
            projectId: delProjectId,
            title: da.title,
            type: da.type || 'other',
            status: (delCreateFields.status as string) || 'planned',
            priority: (delCreateFields.priority as string) || 'medium',
            description: da.description || '',
            division: da.division || '',
            phase: da.phase || '',
            plannedStart: plannedStartKept ? normalizeDate(da.plannedStart, false) : undefined,
            plannedDue: plannedDueKept ? normalizeDate(da.plannedDue) : undefined,
          });
          if (!created) return { content: 'Error: could not create the deliverable.', metadata: { isError: true } };
          emitDataChanged({ type: 'deliverable', action: 'create', id: created.id, projectId: delProjectId });
          recordCreatedTo('deliverable', created.id, created.title);
          return {
            content: `Added deliverable "${created.title}" [${created.status}]${created.plannedDue ? ` — due ${formatTimestampAsDate(created.plannedDue)}` : ''}.`,
          };
        }

        case 'update_deliverable': {
          const target = await resolveRegisterTarget({
            channel: 'deliverable_list',
            entityLabel: 'deliverable',
            args: toolCall.args,
            lookupKeys: ['code'],
            labelOf: (d) => registerLabel(d.code, d.title),
            context,
          });
          if (!target.ok) return { content: target.message, metadata: { notApplied: true } };
          const ua = toolCall.args as Record<string, any>;
          const patch: Record<string, any> = {};
          if (ua.title && !target.usedTitleAsLookup) patch.title = ua.title;
          // Every OTHER register resolved its status or refused; this one passed
          // the value through raw, so a model-supplied non-status reached Rust
          // unchecked and landed in the table `isOpenDeliverable` reads. §16: a
          // proposed status must be valid for that register, and the enforcement
          // point is here.
          if (ua.status !== undefined) {
            const resolved = resolveStatus(String(ua.status), DELIVERABLE_STATUSES);
            if (!resolved) return statusRefusal(String(ua.status), DELIVERABLE_STATUSES, 'deliverable');
            patch.status = resolved;
          }
          if (ua.priority !== undefined) patch.priority = ua.priority;
          if (ua.notes !== undefined) patch.notes = ua.notes;
          if (ua.plannedDue) patch.plannedDue = normalizeDate(ua.plannedDue);
          if (ua.plannedStart) patch.plannedStart = normalizeDate(ua.plannedStart, false);
          // P2-2A/2B (1B) — an UPDATE the user did not ask to re-status,
          // re-prioritise or re-date must not persist a model-invented value.
          dropModelInferredFields(
            patch,
            { status: 'status', priority: 'priority', plannedDue: 'date', plannedStart: 'date' },
            context?.rawUserMessage
          );
          if (Object.keys(patch).length === 0)
            return { content: 'Nothing to change on that deliverable. Nothing was changed.', metadata: { notApplied: true } };
          const written = await tauriAdapter.invoke<any>('deliverable_update', { id: target.id, data: patch });
          // Read-back before any success claim. `deliverable_update` returns the
          // row it re-read from SQLite after the UPDATE, so a status that did
          // not land is visible HERE — and becomes a refusal, not a confirmation
          // built from the request.
          if (patch.status && written?.status !== patch.status) {
            return {
              content: `Error: the deliverable was saved but reported status "${written?.status ?? 'unknown'}" instead of "${patch.status}". Refresh before relying on it.`,
              metadata: { notApplied: true },
            };
          }
            emitDataChanged(
              { type: 'deliverable', action: 'update', id: target.id, projectId: (written?.projectId as string) ?? (target.row?.projectId as string) },
              { origin: 'atlas', previous: { status: target.row?.status }, current: { status: written?.status } }
            );
          const bits: string[] = [];
          if (patch.status) bits.push(`status ${written?.status ?? patch.status}`);
          if (patch.plannedDue) bits.push(`due ${formatTimestampAsDate(written?.plannedDue ?? patch.plannedDue)}`);
          return {
            content: `Updated deliverable "${written?.title ?? target.row.title}"${bits.length ? ` — ${bits.join(', ')}` : ''}.`,
          };
        }

        case 'list_deliverables': {
          const la = toolCall.args as Record<string, any>;
          const delProjRes = await resolveProjectRef(la.projectId, la._projectName);
          if (!delProjRes.ok) return { content: delProjRes.message, metadata: { notApplied: true } };
          const delProj = delProjRes.id;
          let rows = (await tauriAdapter.invoke<any[]>('deliverable_list', delProj ? { projectId: delProj } : {})) || [];
          if (la.status) rows = rows.filter((d: any) => d.status === la.status);
          if (rows.length === 0) return { content: 'No deliverables found.' };
          recordListingTo('deliverable', rows.map((d: any) => ({ id: d.id, label: d.title, projectId: d.projectId })));
          return {
            content:
              `Found ${rows.length} deliverable(s):\n` +
              rows
                .map(
                  (d: any) =>
                    `- [${d.status}] ${d.title}${d.division ? ` (${d.division})` : ''}${typeof d.plannedDue === 'number' ? ` — due ${formatTimestampAsDate(d.plannedDue)}` : ''} (ID: ${d.id})`
                )
                .join('\n'),
          };
        }

        case 'list_photos': {
          const pa = toolCall.args as Record<string, any>;
          const photoProjRes = await resolveProjectRef(pa.projectId, pa._projectName);
          if (!photoProjRes.ok) return { content: photoProjRes.message, metadata: { notApplied: true } };
          const photoProj = photoProjRes.id;
          if (!photoProj)
            return { content: 'Error: name the project whose photos you want.', metadata: { notApplied: true } };
          // Photos are a renderer-side store, not a Rust table — same service
          // the Photo Documentation tab reads, so Atlas sees exactly what the
          // user sees.
          const { listPhotos } = await import('./photoDocumentationService');
          let shots = await listPhotos({ projectId: photoProj, ...(pa.category ? { category: pa.category } : {}) });
          if (pa.concernsOnly === true) {
            shots = shots.filter(
              (p: any) =>
                (p.aiAnalysis?.safetyConcerns?.length ?? 0) > 0 ||
                (p.aiAnalysis?.qualityIssues?.length ?? 0) > 0
            );
          }
          if (shots.length === 0)
            return { content: pa.concernsOnly ? 'No photos with safety or quality concerns.' : 'No photos found for that project.' };
          const withConcerns = shots.filter(
            (p: any) =>
              (p.aiAnalysis?.safetyConcerns?.length ?? 0) > 0 ||
              (p.aiAnalysis?.qualityIssues?.length ?? 0) > 0
          ).length;
          return {
            content:
              `Found ${shots.length} photo(s)${withConcerns ? `, ${withConcerns} with a flagged concern` : ''}:\n` +
              shots
                .slice(0, 25)
                .map((p: any) => {
                  const flags: string[] = [];
                  for (const c of p.aiAnalysis?.safetyConcerns ?? []) flags.push(`SAFETY: ${c}`);
                  for (const q of p.aiAnalysis?.qualityIssues ?? []) flags.push(`QUALITY: ${q}`);
                  return (
                    `- [${p.category}/${p.status}] ${p.caption || p.fileName}` +
                    ` — ${formatTimestampAsDate(new Date(p.capturedAt).getTime())}` +
                    (flags.length ? `\n    ⚠ ${flags.slice(0, 3).join('; ')}` : '') +
                    ` (ID: ${p.id})`
                  );
                })
                .join('\n') +
              (shots.length > 25 ? `\n…and ${shots.length - 25} more` : ''),
          };
        }

        case 'list_emails': {
          const ea = toolCall.args as Record<string, any>;
          const emProjRes = await resolveProjectRef(ea.projectId, ea._projectName);
          if (!emProjRes.ok) return { content: emProjRes.message, metadata: { notApplied: true } };
          const emProj = emProjRes.id;
          let rows = (await tauriAdapter.invoke<any[]>('emailIntel:list', emProj ? { projectId: emProj } : {})) || [];
          if (ea.status) rows = rows.filter((e: any) => e.status === ea.status);
          if (rows.length === 0) return { content: 'No analysed emails found.' };
          return {
            content:
              `Found ${rows.length} email(s):\n` +
              rows
                .map(
                  (e: any) =>
                    `- [${e.status || 'new'}] ${e.subject || '(no subject)'}${e.sender ? ` — from ${e.sender}` : ''}${typeof e.emailDate === 'number' ? ` (${formatTimestampAsDate(e.emailDate)})` : ''} (ID: ${e.id})`
                )
                .join('\n'),
          };
        }

        case 'list_finance_rows': {
          const fa = toolCall.args as Record<string, any>;
          const finProjRes = await resolveProjectRef(fa.projectId, fa._projectName);
          if (!finProjRes.ok) return { content: finProjRes.message, metadata: { notApplied: true } };
          const finProj = finProjRes.id;
          if (!finProj)
            return { content: 'Error: name the project whose hours you want.', metadata: { notApplied: true } };
          const rows = (await tauriAdapter.invoke<any[]>('finance_row_list', { projectId: finProj })) || [];
          if (rows.length === 0) return { content: 'No budget rows for that project.' };
          const totalBudget = rows.reduce((s: number, r: any) => s + (Number(r.budgetHours) || 0), 0);
          const totalActual = rows.reduce((s: number, r: any) => s + (Number(r.actualHours) || 0), 0);
          const variance = totalBudget > 0 ? Math.round(((totalActual - totalBudget) / totalBudget) * 100) : 0;
          return {
            content:
              `Budget rows (${rows.length}) — ${totalBudget}h budgeted, ${totalActual}h spent (${variance >= 0 ? '+' : ''}${variance}%):\n` +
              rows
                .map((r: any) => `- ${r.name || r.discipline || '(unnamed)'}: ${r.budgetHours ?? 0}h budgeted, ${r.actualHours ?? 0}h spent (ID: ${r.id})`)
                .join('\n'),
          };
        }

        case 'update_procurement_package': {
          const target = await resolveRegisterTarget({
            channel: 'procurementPackage:list',
            entityLabel: 'procurement package',
            args: toolCall.args,
            lookupKeys: ['packageNo'],
            labelOf: (p) => registerLabel(p.packageNo, p.name),
            context,
          });
          if (!target.ok) return { content: target.message, metadata: { notApplied: true } };
          const ua = toolCall.args as Record<string, any>;
          const patch: Record<string, any> = {};
          if (ua.name && !target.usedTitleAsLookup) patch.name = ua.name;
          if (ua.status !== undefined) patch.status = ua.status;
          if (ua.respLead !== undefined) patch.respLead = ua.respLead;
          if (ua.estimatedValue !== undefined) patch.estimatedValue = Number(ua.estimatedValue);
          if (ua.bidInvitationDate) patch.bidInvitationDate = normalizeDate(ua.bidInvitationDate, false);
          if (ua.bidCloseDate) patch.bidCloseDate = normalizeDate(ua.bidCloseDate);
          // P2-2A/2B (v3.79.20 HIGH-2) — CREATE/UPDATE symmetry: status, lead,
          // estimated value and the two dates are canonical on an update too.
          dropModelInferredFields(
            patch,
            {
              status: 'status',
              respLead: 'person',
              estimatedValue: 'money',
              bidInvitationDate: 'date',
              bidCloseDate: 'date',
            },
            context?.rawUserMessage
          );
          if (Object.keys(patch).length === 0)
            return { content: 'Nothing to change on that package. Nothing was changed.', metadata: { notApplied: true } };
          const written = await tauriAdapter.invoke<any>('procurementPackage:update', { id: target.id, data: patch });
          emitDataChanged({ type: 'procurement', action: 'update', id: target.id });
          return {
            content: `Updated tender package ${registerLabel(written?.packageNo, written?.name)}${patch.status ? ` → ${written?.status ?? patch.status}` : ''}.`,
          };
        }

        case 'update_coordination_milestone': {
          const target = await resolveRegisterTarget({
            channel: 'coordinationMilestone:list',
            entityLabel: 'coordination gate',
            args: toolCall.args,
            labelOf: (g) => g.name || '(unnamed gate)',
            context,
          });
          if (!target.ok) return { content: target.message, metadata: { notApplied: true } };
          const ua = toolCall.args as Record<string, any>;
          const patch: Record<string, any> = {};
          if (ua.name && !target.usedTitleAsLookup) patch.name = ua.name;
          if (ua.status !== undefined) patch.status = ua.status;
          if (ua.sequence !== undefined) patch.sequence = Number(ua.sequence);
          if (ua.targetDate) patch.targetDate = normalizeDate(ua.targetDate);
          // P2-2A/2B (1B) — status and a gate date the user never named are not
          // the model's to change on an update.
          dropModelInferredFields(
            patch,
            { status: 'status', targetDate: 'date' },
            context?.rawUserMessage
          );
          if (Object.keys(patch).length === 0)
            return { content: 'Nothing to change on that gate. Nothing was changed.', metadata: { notApplied: true } };
          const written = await ipc.coordination.milestone.update(target.id, patch);
          emitDataChanged({ type: 'coordination', action: 'update', id: target.id });
          return {
            content: `Updated gate "${written?.name ?? target.row.name}"${patch.targetDate ? ` — target ${formatTimestampAsDate(patch.targetDate)}` : ''}${patch.status ? ` → ${written?.status ?? patch.status}` : ''}.`,
          };
        }

        case 'list_contacts': {
          const { company: contactCompany, role: contactRole } = toolCall.args;
          let contacts = (await tauriAdapter.invoke<any[]>('contact:list', {})) || [];
          if (contactCompany) {
            const lc = (contactCompany as string).toLowerCase();
            contacts = contacts.filter((c: any) => c.company?.toLowerCase().includes(lc) || c.name?.toLowerCase().includes(lc));
          }
          if (contactRole) {
            const lr = (contactRole as string).toLowerCase();
            contacts = contacts.filter((c: any) => c.role?.toLowerCase().includes(lr));
          }
          if (contacts.length === 0) return { content: 'No contacts found. You can extract contacts from existing RFI/CO/Submittal records using the contact:extractFromRegisters command.' };
          return {
            content:
              `Found ${contacts.length} contact(s):\n` +
              contacts.map((c: any) =>
                `- ${c.name}${c.isInternal ? ' [Team]' : ''}${c.company ? ` @ ${c.company}` : ''}${c.role ? ` (${c.role})` : ''}${c.email ? ` <${c.email}>` : ''}${c.phone ? ` ☎ ${c.phone}` : ''} (ID: ${c.id})`
              ).join('\n'),
          };
        }

        case 'list_rfi':
        case 'list_rfis': {
          const { projectId, status: rfiStatus } = toolCall.args;
          let rfis = (await tauriAdapter.invoke<any[]>('rfi:list', projectId ? { projectId } : {})) || [];
          if (rfiStatus) rfis = rfis.filter((r: any) => r.status === rfiStatus);
          if (rfis.length === 0) return { content: 'No RFIs found.' };
          recordListingTo('rfi', rfis.map((r: any) => ({ id: r.id, label: `${r.rfiNo ? r.rfiNo + ' — ' : ''}${r.subject ?? ''}`, projectId: r.projectId })));
          return {
            content:
              `Found ${rfis.length} RFI(s) (today is ${formatTimestampAsDate(Date.now())}):\n` +
              rfis
                .map((r: any) => {
                  // The response date is the whole point of an RFI log under ÍST 35.
                  // Without it, "which RFIs are late?" reached the model with nothing
                  // to answer from — the `list_tasks` failure, on the register the
                  // contract workflow turns on. Flag it here rather than leaving a 4B
                  // model to compare epoch milliseconds.
                  const bits: string[] = [];
                  if (typeof r.responseDue === 'number' && r.responseDue > 0) {
                    bits.push(
                      `response due ${formatTimestampAsDate(r.responseDue)}` +
                        (isOverdueRfi(r) ? ' — OVERDUE' : '')
                    );
                  } else {
                    bits.push('no response date');
                  }
                  if (r.costImpact) bits.push('cost impact');
                  return `- [${r.status || 'draft'}] ${r.rfiNo ? r.rfiNo + ' — ' : ''}${r.subject} (${bits.join(', ')}) (ID: ${r.id})`;
                })
                .join('\n'),
          };
        }

        case 'list_risks': {
          const { projectId: riskProjId, status: riskStatusF } = toolCall.args;
          let risks = (await tauriAdapter.invoke<any[]>('risk:list', riskProjId ? { projectId: riskProjId } : {})) || [];
          if (riskStatusF) risks = risks.filter((r: any) => r.status === riskStatusF);
          if (risks.length === 0) return { content: 'No risks found.' };
          recordListingTo('risk', risks.map((r: any) => ({ id: r.id, label: r.title, projectId: r.projectId })));
          return {
            content:
              `Found ${risks.length} risk(s) (today is ${formatTimestampAsDate(Date.now())}):\n` +
              risks
                .map((r: any) => {
                  // A mitigation deadline already passed on a still-open risk is the
                  // signal the register exists to raise. `isOpenRisk`, never a string
                  // compare — `mitigating` is open. `riskScoreOf` because a legacy row
                  // carries `risk_score`, and reading `riskScore` alone scores it 0.
                  const bits: string[] = [];
                  if (typeof r.dueDate === 'number' && r.dueDate > 0) {
                    const late = r.dueDate < Date.now() && isOpenRisk(r);
                    bits.push(
                      `mitigation due ${formatTimestampAsDate(r.dueDate)}` + (late ? ' — OVERDUE' : '')
                    );
                  } else {
                    bits.push('no mitigation date');
                  }
                  if (r.owner) bits.push(`owner ${r.owner}`);
                  return `- [${r.status}] Score ${riskScoreOf(r)}/25 — ${r.title} (${bits.join(', ')}) (ID: ${r.id})`;
                })
                .join('\n'),
          };
        }

        case 'list_submittals': {
          const { projectId: subListProjId, status: subListSt } = toolCall.args;
          let subs = (await tauriAdapter.invoke<any[]>('submittal:list', subListProjId ? { projectId: subListProjId } : {})) || [];
          if (subListSt) subs = subs.filter((s: any) => s.status === subListSt);
          if (subs.length === 0) return { content: 'No submittals found.' };
          recordListingTo('submittal', subs.map((s: any) => ({ id: s.id, label: `${s.submittalNumber ? s.submittalNumber + ' — ' : ''}${s.title ?? ''}`, projectId: s.projectId })));
          return {
            content:
              `Found ${subs.length} submittal(s):\n` +
              subs.map((s: any) => `- [${s.status}] ${s.submittalNumber ? s.submittalNumber + ' — ' : ''}${s.title}${s.dueDate ? ` due ${formatDate(s.dueDate)}` : ''} (ID: ${s.id})`).join('\n'),
          };
        }

        case 'list_transmittals': {
          const { projectId: txListProjId, status: txListStatus } = toolCall.args;
          let transmittals = (await tauriAdapter.invoke<any[]>('transmittal:list', txListProjId ? { projectId: txListProjId } : {})) || [];
          if (txListStatus) transmittals = transmittals.filter((t: any) => t.status === txListStatus);
          if (transmittals.length === 0) return { content: 'No transmittals found.' };
          recordListingTo('transmittal', transmittals.map((t: any) => ({ id: t.id, label: `${t.refNo ? t.refNo + ' — ' : ''}${t.title ?? ''}`, projectId: t.projectId })));
          return {
            content:
              `Found ${transmittals.length} transmittal(s) (today is ${formatTimestampAsDate(Date.now())}):\n` +
              transmittals
                .map((t: any) => {
                  // A transmittal carries no deadline column, so there is no OVERDUE to
                  // flag — but "sent and still unanswered" is judged from the sent date,
                  // and every caller that asks it (PmBriefingWidget, observationLayer,
                  // atlasRiskNarrativeService) reads `sentDate`. Atlas was the only
                  // reader never given it. State the date; do not invent a staleness
                  // rule the register itself does not define.
                  const bits: string[] = [];
                  bits.push(
                    typeof t.sentDate === 'number' && t.sentDate > 0
                      ? `sent ${formatTimestampAsDate(t.sentDate)}`
                      : 'not yet sent'
                  );
                  if (t.sentTo) bits.push(`to ${t.sentTo}`);
                  return `- [${t.status || 'sent'}] ${t.refNo ? t.refNo + ' — ' : ''}${t.title} (${bits.join(', ')}) (ID: ${t.id})`;
                })
                .join('\n'),
          };
        }

        case 'create_rfi': {
          const {
            rfiNo, subject, question, specRef,
            raisedBy, sentTo: rfiSentTo, responseDue,
            priority: rfiPriority, costImpact,
          } = toolCall.args;
          if (!subject) return { content: 'Error: subject is required.' };
          const rfiProjRes = await resolveTargetProject(toolCall.args, context);
          if (rfiProjRes.kind !== 'resolved') return projectResolutionError(rfiProjRes);
          const resolvedRfiProjectId = rfiProjRes.id;
          // The ÍST 35 response deadline is a contractual date; the model may
          // not invent one (P2-2A/2B).
          const rfiDueKept = responseDue && shouldPersistModelDate(context?.rawUserMessage, responseDue);
          // P2-2A/2B — the same rule for the RFI's people and priority. An
          // invented recipient or priority is dropped rather than stored as if
          // the user had supplied it; the register's own `medium` default applies.
          const rfiPersonFields: Record<string, unknown> = { raisedBy, sentTo: rfiSentTo };
          dropModelInferredFields(rfiPersonFields, { raisedBy: 'person', sentTo: 'person' }, context?.rawUserMessage);
          const rfiPriorityKept =
            rfiPriority &&
            shouldPersistMutationField({
              kind: 'priority',
              message: context?.rawUserMessage,
              value: rfiPriority,
              applicationDefaults: ['medium'],
            })
              ? rfiPriority
              : 'medium';
          const rfi = await tauriAdapter.invoke<any>('rfi:create', {
            rfiNo: rfiNo || '', subject, question: question || '',
            specRef: specRef || '', raisedBy: rfiPersonFields.raisedBy || '', sentTo: rfiPersonFields.sentTo || '',
            dateRaised: Date.now(),
            responseDue: rfiDueKept ? new Date(responseDue).getTime() : null,
            status: 'draft', priority: rfiPriorityKept,
            costImpact: costImpact || false, costNote: '', projectId: resolvedRfiProjectId,
          });
          if (rfi) {
            emitDataChanged({ type: 'rfi', action: 'create', id: rfi.id, projectId: resolvedRfiProjectId }, { origin: 'atlas' });
            recordCreatedTo('rfi', rfi.id, subject);
            eventBus.emit('rfi:created', { rfi }, resolvedRfiProjectId);
            if (context?.aiSource) recordAiCreation('note', rfi.id, subject, context.aiSource);
          }
          return { content: `Created RFI "${subject}"${rfiNo ? ` (${rfiNo})` : ''}.` };
        }

        case 'update_rfi': {
          const { status: rfiStatus, response: rfiResponse, costImpact: rfiCostImpact, costNote: rfiCostNote, responseDue: rfiResponseDue, priority: rfiPriority } = toolCall.args;
          const rfiTarget = await resolveRegisterTarget({
            channel: 'rfi:list',
            entityLabel: 'RFI',
            args: toolCall.args,
            lookupKeys: ['rfiNo', 'rfiNumber', 'subject'],
            labelOf: (r) => registerLabel(r.rfiNo ?? r.rfiNumber, r.subject),
            context,
            kind: 'rfi',
          });
          if (!rfiTarget.ok)
            return {
              content: rfiTarget.message,
              metadata: { notApplied: true, ...targetResolutionMeta(rfiTarget.resolution) },
            };
          const rfiId = rfiTarget.id;
          const updates: Record<string, any> = {};
          // Resolve or REFUSE — never coerce. The module's tolerant
          // `normalizeRfiStatus` maps anything it does not recognise onto
          // `submitted`, which is right for an import and wrong for a write: a
          // model that produced a nonsense status would silently move a live RFI
          // backwards, and the refusal branch below could never fire because that
          // function never returns null. Same contract as every other register.
          if (rfiStatus) {
            const resolved = resolveStatus(String(rfiStatus), RFI_STATUSES, RFI_STATUS_ALIASES);
            if (!resolved) return statusRefusal(String(rfiStatus), RFI_STATUSES, 'RFI');
            updates.status = resolved;
          }
          if (rfiResponse) updates.response = rfiResponse;
          if (rfiCostImpact !== undefined) updates.costImpact = rfiCostImpact;
          if (rfiCostNote) updates.costNote = rfiCostNote;
          // The ÍST 35 response deadline was write-once: it could be set at
          // creation and never corrected, so "fresturinn er 12. október, ekki
          // 5." had no route through Atlas at all. The date goes through
          // `normalizeDate` and the Rust side validates it (ISO or epoch, and
          // an unparseable value is refused rather than silently kept).
          if (rfiResponseDue !== undefined) {
            const normalizedDue = normalizeDate(rfiResponseDue);
            if (normalizedDue === undefined) {
              return {
                content: `Date "${rfiResponseDue}" is not a date I can write. Nothing was changed.`,
                metadata: { notApplied: true },
              };
            }
            updates.responseDue = normalizedDue;
          }
          // Priority is a real register value, so it resolves against the same
          // vocabulary the form renders — an unknown one is refused, never
          // written into a chip no page can label.
          if (rfiPriority) {
            const resolvedPriority = RFI_PRIORITIES.includes(String(rfiPriority).toLowerCase() as any)
              ? String(rfiPriority).toLowerCase()
              : null;
            if (!resolvedPriority) {
              return {
                content: `"${rfiPriority}" is not an RFI priority. Valid values: ${RFI_PRIORITIES.join(', ')}. Nothing was changed.`,
                metadata: { notApplied: true },
              };
            }
            updates.priority = resolvedPriority;
          }
          // P2-2A/2B (1B) — an UPDATE the user did not ask to date, re-prioritise
          // or re-status must not persist a value the model invented. Response
          // text is content the user asked for and is never dropped.
          dropModelInferredFields(
            updates,
            { status: 'status', priority: 'priority', responseDue: 'date' },
            context?.rawUserMessage
          );
          // An update that changes nothing is not an action — same rule as
          // update_task. The resolved row is already in hand, so this costs
          // nothing and stops a pointless write, a spurious data-changed event
          // and a false success in the action log.
          const noop = diffUpdate(rfiTarget.row, updates, registerLabel(rfiTarget.row?.rfiNo ?? rfiTarget.row?.rfiNumber, rfiTarget.row?.subject));
          if (noop.isNoOp)
            return {
              content: noop.message,
              metadata: { notApplied: true, ...targetResolutionMeta(rfiTarget.resolution) },
            };
          const rfiRes = await tauriAdapter.invoke<any>('rfi:update', { id: rfiId, data: updates });
          // Read-back before any success claim. `rfi_update` re-reads the row
          // after the UPDATE and returns it, so a status the write did not
          // persist is refused here instead of being narrated as applied.
          if (updates.status && rfiRes?.status !== updates.status) {
            return {
              content: `Error: the RFI was saved but reported status "${rfiRes?.status ?? 'unknown'}" instead of "${updates.status}". Refresh before relying on it.`,
              metadata: { notApplied: true, ...targetResolutionMeta(rfiTarget.resolution) },
            };
          }
          emitDataChanged(
            { type: 'rfi', action: 'update', id: rfiId, projectId: (rfiRes?.projectId as string) ?? (rfiTarget.row?.projectId as string) },
            {
              origin: 'atlas',
              previous: { status: rfiTarget.row?.status },
              current: { status: rfiRes?.status },
            }
          );
          const parts: string[] = [];
          if (rfiStatus) parts.push(`status → ${rfiRes?.status ?? rfiStatus}`);
          if (rfiResponse) parts.push('response added');
          // Read back the row that was written, never the request.
          const rfiName = registerLabel(rfiRes?.rfiNo ?? rfiRes?.rfiNumber, rfiRes?.subject);
          return {
            content: `Updated RFI ${rfiName}${parts.length ? ` (${parts.join(', ')})` : ''}.`,
            metadata: targetResolutionMeta(rfiTarget.resolution),
          };
        }

        case 'delete_rfi':
          return this.runDelete(toolCall.name, toolCall.args, context);

        // ── CHANGE ORDER TOOLS ─────────────────────────────────────────────────
        case 'list_change_orders': {
          const { projectId: coProjId } = toolCall.args;
          const cos = (await tauriAdapter.invoke<any[]>('co:list', coProjId ? { projectId: coProjId } : {})) || [];
          if (cos.length === 0) return { content: 'No change orders found.' };
          recordListingTo('change order', cos.map((c: any) => ({ id: c.id, label: `${c.coNumber ? c.coNumber + ' — ' : ''}${c.title ?? ''}`, projectId: c.projectId })));
          return {
            content:
              `Found ${cos.length} change order(s) (today is ${formatTimestampAsDate(Date.now())}):\n` +
              cos
                .map((c: any) => {
                  // `dateRequired` is when somebody owes an answer on the money. A CO
                  // past it in a live state is an unanswered cost exposure; past it once
                  // settled it is just history. `isPendingChangeOrder` owns that
                  // distinction so the next caller does not re-derive it.
                  const bits: string[] = [];
                  if (typeof c.dateRequired === 'number' && c.dateRequired > 0) {
                    const late = c.dateRequired < Date.now() && isPendingChangeOrder(c);
                    bits.push(
                      `decision due ${formatTimestampAsDate(c.dateRequired)}` + (late ? ' — OVERDUE' : '')
                    );
                  } else {
                    bits.push('no decision date');
                  }
                  // Money is ISK and goes through formatCurrency — printing the raw
                  // number handed the model an unlabelled integer to reason about.
                  const money = typeof c.costImpact === 'number' ? formatCurrency(c.costImpact) : 'no cost impact';
                  return `- [${c.status}] ${c.coNumber ? c.coNumber + ' — ' : ''}${c.title} | ${money} (${bits.join(', ')}) (ID: ${c.id})`;
                })
                .join('\n'),
          };
        }

        case 'create_change_order': {
          const {
            coNumber, title, description, coType, status: coStatus,
            raisedBy: coRaisedBy, submittedTo, dateRaised, dateRequired,
            costImpact: coCostImpact, scheduleImpactDays, contractRef,
            linkedRfiId: coLinkedRfi, linkedTransmittalId: coLinkedTx,
            notes: coNotes,
          } = toolCall.args;
          if (!title) return { content: 'Error: title is required.' };
          const coProjRes = await resolveTargetProject(toolCall.args, context);
          if (coProjRes.kind !== 'resolved') return projectResolutionError(coProjRes);
          const resolvedCoProjId = coProjRes.id;
          // P2-2A/2B (v3.79.20 HIGH-2) — CREATE/UPDATE symmetry: the update
          // path already dropped a model-invented status/cost/approval date,
          // but CREATE persisted every one of them. A model may not invent a
          // change order's money, dates, people or status the user never gave.
          const coFields: Record<string, unknown> = {
            status: coStatus,
            costImpact: coCostImpact,
            dateRaised,
            dateRequired,
            raisedBy: coRaisedBy,
            submittedTo,
            // v3.79.20 RC cleanup: `scheduleImpactDays` is quantitative
            // contractual project data, the same class as a cost. Route it
            // through the shared provenance boundary so a model-invented
            // number (the user never mentioned a schedule impact) is dropped,
            // while an explicit "frestun 14 dagar" is kept.
            scheduleImpactDays,
          };
          dropModelInferredFields(
            coFields,
            {
              status: 'status',
              costImpact: 'money',
              dateRaised: 'date',
              dateRequired: 'date',
              raisedBy: 'person',
              submittedTo: 'person',
              scheduleImpactDays: 'quantity',
            },
            context?.rawUserMessage,
            { status: ['draft'] }
          );
          const coCost =
            typeof coFields.costImpact === 'number'
              ? coFields.costImpact
              : coFields.costImpact != null
                ? parseFloat(String(coFields.costImpact)) || 0
                : 0;
          const co = await tauriAdapter.invoke<any>('co:create', {
            projectId: resolvedCoProjId, coNumber: coNumber || '', title,
            description: description || '', coType: coType || 'addition',
            status: (coFields.status as string) || 'draft', raisedBy: (coFields.raisedBy as string) || '',
            submittedTo: (coFields.submittedTo as string) || '',
            dateRaised: coFields.dateRaised ? new Date(coFields.dateRaised as string).getTime() : null,
            dateRequired: coFields.dateRequired ? new Date(coFields.dateRequired as string).getTime() : null,
            costImpact: coCost,
            scheduleImpactDays: typeof coFields.scheduleImpactDays === 'number' ? coFields.scheduleImpactDays : (parseInt(String(coFields.scheduleImpactDays ?? ''), 10) || 0),
            contractRef: contractRef || '', linkedRfiId: coLinkedRfi || '',
            linkedTransmittalId: coLinkedTx || '', notes: coNotes || '',
          });
          if (co) {
            emitDataChanged({ type: 'change_order', action: 'create', id: co.id });
            recordCreatedTo('change order', co.id, title);
            if (context?.aiSource) recordAiCreation('note', co.id, title, context.aiSource);
          }
          return { content: `Created change order "${title}"${coNumber ? ` (${coNumber})` : ''}${coCost ? ` — cost impact: ${coCost}` : ''}.` };
        }

        case 'update_change_order': {
          const { id: coIdRaw, co_id: coIdSnake, coId: coIdCamel, status: coUpdStatus, costImpact: coUpdCost, dateApproved: coUpdApproved, ...coUpdRest } = toolCall.args as Record<string, any>;
          const coTarget = await resolveRegisterTarget({
            channel: 'co:list',
            entityLabel: 'change order',
            args: { ...toolCall.args, id: coIdRaw ?? coIdSnake ?? coIdCamel },
            lookupKeys: ['coNumber', 'coNo'],
            labelOf: (c) => registerLabel(c.coNumber, c.title),
            context,
            kind: 'changeOrder',
          });
          if (!coTarget.ok)
            return {
              content: coTarget.message,
              metadata: { notApplied: true, ...targetResolutionMeta(coTarget.resolution) },
            };
          const coId = coTarget.id;
          const updates: Record<string, any> = {};
          // Normalise before the diff. The schema used to advertise `cancelled`,
          // which this register cannot render; that value now maps to `withdrawn`.
          if (coUpdStatus) {
            const resolved = normalizeChangeOrderStatus(coUpdStatus);
            if (!resolved) return statusRefusal(String(coUpdStatus), CHANGE_ORDER_STATUSES, 'change order');
            updates.status = resolved;
          }
          if (coUpdCost !== undefined) updates.costImpact = typeof coUpdCost === 'number' ? coUpdCost : (parseFloat(String(coUpdCost)) || 0);
          if (coUpdApproved) updates.dateApproved = new Date(coUpdApproved).getTime();
          if (coUpdRest.scheduleImpactDays !== undefined) updates.scheduleImpactDays = typeof coUpdRest.scheduleImpactDays === 'number' ? coUpdRest.scheduleImpactDays : (parseInt(String(coUpdRest.scheduleImpactDays), 10) || 0);
          if (coUpdRest.notes) updates.notes = coUpdRest.notes;
          if (coUpdRest.linkedRfiId !== undefined) updates.linkedRfiId = coUpdRest.linkedRfiId;
          if (coUpdRest.linkedTransmittalId !== undefined) updates.linkedTransmittalId = coUpdRest.linkedTransmittalId;
          // P2-2A/2B (1B) — status, a cost the user never stated, and an approval
          // date the user never named are all canonical values the model may not
          // invent on an update. Notes stay (content).
          dropModelInferredFields(
            updates,
            { status: 'status', costImpact: 'money', dateApproved: 'date', scheduleImpactDays: 'quantity' },
            context?.rawUserMessage
          );
          // A patch emptied by provenance suppression is not an action — the same
          // rule `update_time_entry` / `update_finance_row` apply. Without this,
          // an update carrying ONLY a model-invented value reported
          // "Updated change order …" while writing nothing.
          if (Object.keys(updates).length === 0) {
            return {
              content: 'Nothing to change on that change order. Nothing was changed.',
              metadata: { notApplied: true },
            };
          }
          // An update that changes nothing is not an action — same rule as
          // update_task. The resolved row is already in hand, so this costs
          // nothing and stops a pointless write, a spurious data-changed event
          // and a false success in the action log.
          const noop = diffUpdate(coTarget.row, updates, registerLabel(coTarget.row?.coNumber ?? coTarget.row?.coNo, coTarget.row?.title));
          if (noop.isNoOp) return { content: noop.message, metadata: { notApplied: true } };
          const coRes = await tauriAdapter.invoke<any>('co:update', { id: coId, data: updates });
          emitDataChanged({ type: 'change_order', action: 'update', id: coId });
          return {
            content: `Updated change order ${registerLabel(coRes?.coNumber, coRes?.title)}${
              coUpdStatus ? ` → ${coRes?.status ?? coUpdStatus}` : ''
            }.`,
            metadata: targetResolutionMeta(coTarget.resolution),
          };
        }

        // ── RISK TOOLS ─────────────────────────────────────────────────────────
        case 'create_risk': {
          const { title: riskTitle, description: riskDesc,
            category: riskCat, likelihood, impact, status: riskStatus, mitigation, owner: riskOwner } = toolCall.args;
          if (!riskTitle) return { content: 'Error: title is required.' };
          const riskProjRes = await resolveTargetProject(toolCall.args, context);
          if (riskProjRes.kind !== 'resolved') return projectResolutionError(riskProjRes);
          const resolvedRiskProjId = riskProjRes.id;
          const lh = Math.min(5, Math.max(1, Number(likelihood) || 2));
          const im = Math.min(5, Math.max(1, Number(impact) || 2));
          // P2-2A/2B — an invented risk owner or status is dropped; the
          // register's own `open` default applies. Likelihood/impact stay model
          // ESTIMATES (the register asks for a judgement, not a user value).
          const riskFields: Record<string, unknown> = { owner: riskOwner, status: riskStatus };
          dropModelInferredFields(riskFields, { owner: 'person', status: 'status' }, context?.rawUserMessage, {
            status: ['open'],
          });
          const risk = await tauriAdapter.invoke<any>('risk:create', {
            data: {
              projectId: resolvedRiskProjId,
              title: riskTitle,
              description: riskDesc || '',
              category: riskCat || 'general',
              likelihood: lh, impact: im,
              status: (riskFields.status as string) || 'open',
              mitigation: mitigation || '',
              owner: (riskFields.owner as string) || '',
            },
          });
            if (risk) {
              emitDataChanged({ type: 'risk', action: 'create', id: risk.id, projectId: risk?.projectId }, { origin: 'atlas' });
              recordCreatedTo('risk', risk.id, riskTitle);
            }
          return { content: `Created risk "${riskTitle}" (score ${lh * im}/25, status: ${(riskFields.status as string) || 'open'}).` };
        }

        case 'update_risk': {
          const a = toolCall.args as Record<string, any>;
          // Accept alternate id keys the model sometimes emits (risk_id / riskId).
          const riskTarget = await resolveRegisterTarget({
            channel: 'risk:list',
            entityLabel: 'risk',
            args: { ...a, id: a.id ?? a.risk_id ?? a.riskId },
            labelOf: (r) => (typeof r.title === 'string' && r.title.trim() ? r.title : '(untitled)'),
            context,
            kind: 'risk',
          });
          if (!riskTarget.ok)
            return {
              content: riskTarget.message,
              metadata: { notApplied: true, ...targetResolutionMeta(riskTarget.resolution) },
            };
          const rId = riskTarget.id;
          const { status: rSt, mitigation: rMit, likelihood: rLh, impact: rIm } = a;
          const updates: Record<string, any> = {};
          // `mitigating` and `occurred` are real, non-terminal statuses that the
          // schema omitted for a long time — normalise rather than write raw.
          if (rSt !== undefined) {
            const resolved = resolveStatus(String(rSt), RISK_STATUSES, {
              mitigating: 'mitigating', in_mitigation: 'mitigating', treating: 'mitigating',
              controlled: 'mitigated', treated: 'mitigated',
              tolerated: 'accepted', resolved: 'closed', retired: 'closed',
              realised: 'occurred', realized: 'occurred',
              materialised: 'occurred', materialized: 'occurred',
            });
            if (!resolved) return statusRefusal(String(rSt), RISK_STATUSES, 'risk');
            updates.status = resolved;
          }
          if (rMit !== undefined) updates.mitigation = rMit;
          if (rLh !== undefined) updates.likelihood = Number(rLh);
          if (rIm !== undefined) updates.impact = Number(rIm);
          // P2-2A/2B (1B) — an UPDATE the user did not ask to re-status must not
          // persist a status the model invented. Mitigation is content.
          dropModelInferredFields(updates, { status: 'status' }, context?.rawUserMessage);
          // An update that changes nothing is not an action — same rule as
          // update_task. The resolved row is already in hand, so this costs
          // nothing and stops a pointless write, a spurious data-changed event
          // and a false success in the action log.
          const noop = diffUpdate(riskTarget.row, updates, String(riskTarget.row?.title ?? 'risk'));
          if (noop.isNoOp)
            return {
              content: noop.message,
              metadata: { notApplied: true, ...targetResolutionMeta(riskTarget.resolution) },
            };
          const riskRes = await tauriAdapter.invoke<any>('risk:update', { id: rId, data: updates });
            emitDataChanged(
              { type: 'risk', action: 'update', id: rId, projectId: (riskRes?.projectId as string) ?? (riskTarget.row?.projectId as string) },
              { origin: 'atlas', previous: { status: riskTarget.row?.status }, current: { status: riskRes?.status } }
            );
          const riskScore = riskRes?.riskScore ?? riskRes?.risk_score;
          return {
            content:
              `Updated risk "${riskRes?.title ?? riskTarget.row.title}"` +
              `${rSt ? ` → ${riskRes?.status ?? rSt}` : ''}` +
              `${riskScore != null ? ` (score ${riskScore}/25)` : ''}.`,
            metadata: targetResolutionMeta(riskTarget.resolution),
          };
        }

        case 'delete_risk':
          return this.runDelete(toolCall.name, toolCall.args, context);

        case 'delete_change_order':
          return this.runDelete(toolCall.name, toolCall.args, context);

        // ── SUBMITTAL TOOLS ────────────────────────────────────────────────────
        case 'create_submittal': {
          const { title: subTitle, description: subDesc,
            submittalNumber, revision, submittalType, status: subStatus,
            submittedBy, submittedTo: subTo, dueDate: subDue, reviewComments } = toolCall.args;
          if (!subTitle) return { content: 'Error: title is required.' };
          const subProjRes = await resolveTargetProject(toolCall.args, context);
          if (subProjRes.kind !== 'resolved') return projectResolutionError(subProjRes);
          const resolvedSubProjId = subProjRes.id;
          // P2-2A/2B — an invented status, recipient or due date on a create is
          // dropped; the register's own `draft` default applies.
          const subFields: Record<string, unknown> = {
            status: subStatus,
            submittedBy,
            submittedTo: subTo,
            dueDate: subDue,
          };
          dropModelInferredFields(
            subFields,
            { status: 'status', submittedBy: 'person', submittedTo: 'person', dueDate: 'date' },
            context?.rawUserMessage,
            { status: ['draft'] }
          );
          const sub = await tauriAdapter.invoke<any>('submittal:create', {
            data: {
              projectId: resolvedSubProjId,
              title: subTitle,
              description: subDesc || '',
              submittalNumber: submittalNumber || '',
              revision: revision || 'A',
              submittalType: submittalType || 'shop_drawing',
              status: (subFields.status as string) || 'draft',
              submittedBy: (subFields.submittedBy as string) || '',
              submittedTo: (subFields.submittedTo as string) || '',
              dueDate: subFields.dueDate ? new Date(subFields.dueDate as string).getTime() : null,
              reviewComments: reviewComments || '',
            },
          });
          if (sub) {
            emitDataChanged({ type: 'submittal', action: 'create', id: sub.id });
            recordCreatedTo('submittal', sub.id, subTitle);
          }
          return { content: `Created submittal "${subTitle}"${submittalNumber ? ` (#${submittalNumber})` : ''}, type: ${submittalType || 'shop_drawing'}.` };
        }

        case 'fetch_inbox': {
          // The app's one inbound sense. Everything else Atlas knows was typed
          // in by a human; this is the only path by which it learns something
          // on its own.
          const fiArgs = toolCall.args as Record<string, any>;
          // The project this read is FOR (a project-scoped cloud grant has
          // already injected its id). It is resolved from the app's own project
          // rows, never trusted from a model-supplied name.
          const fiProjectId =
            (await this.resolveProjectId(
              fiArgs.projectId ? String(fiArgs.projectId) : undefined,
            )) ??
            context?.namedProjectId ??
            context?.projectId;
          let fiProject: ProjectRef | undefined;
          if (fiProjectId) {
            try {
              const projects = (await tauriAdapter.invoke<Project[]>('project:list', undefined)) || [];
              const row = projects.find((p) => String(p.id) === String(fiProjectId));
              if (row) {
                fiProject = {
                  id: String(row.id),
                  name: String((row as any).name ?? ''),
                  projectNr: String((row as any).projectNr ?? ''),
                };
              }
            } catch {
              /* the read can still run; the filter fails closed below */
            }
          }
          // The project's own participants (clients, consultants, suppliers)
          // let a Krones/JTV message be recognised as this project's work when
          // it never types the project code. Two projects claiming the same
          // participant remain ambiguous in the matcher.
          if (fiProject) {
            try {
              const tokens = await loadProjectParticipantTokens([fiProject]);
              fiProject = { ...fiProject, participantTokens: tokens.get(fiProject.id) ?? [] };
            } catch {
              /* the read can still run with the name/number/code signals */
            }
          }

          const inbox = await tauriAdapter
            .invoke<any>('outlook_fetch_inbox', {
              hoursBack: fiArgs.hoursBack ?? 24,
              maxItems: fiArgs.maxItems ?? 25,
              unreadOnly: fiArgs.unreadOnly ?? false,
            })
            .catch((e: unknown) => ({ ok: false, reason: String(e) }));

          // The reader reports its own failures as a sentence rather than an
          // exit code, so the user is told what to do about it.
          if (!inbox || inbox.ok !== true) {
            return {
              content: `Could not read the inbox: ${inbox?.reason ?? 'unknown reason'}`,
              metadata: { notApplied: true },
            };
          }

          const allMsgs: any[] = Array.isArray(inbox.messages) ? inbox.messages : [];
          // LOCAL EGRESS FILTER. The provider read is the whole mailbox; a
          // project-scoped turn may only carry messages the canonical project
          // matcher places on THAT project. Everything else stays local and is
          // counted, never sent and never stored as this project's evidence.
          const fiMatches = new Map<
            string,
            { source: 'number' | 'name' | 'participant' | 'abbreviation' | 'token'; evidence: string; strong: boolean }
          >();
          let fiOmitted = 0;
          let msgs = allMsgs;
          if (fiProject) {
            msgs = [];
            for (const m of allMsgs) {
              const matches = matchAllTextToProjects(
                String(m.subject ?? ''),
                String(m.body ?? ''),
                String(m.senderEmail ?? ''),
                String(m.senderName ?? ''),
                [fiProject],
              );
              const best = matches[0];
              if (!best) {
                fiOmitted += 1;
                continue;
              }
              fiMatches.set(String(m.entryId), {
                source: best.tier === 'contact' ? 'token' : best.tier,
                evidence: best.matchedOn,
                strong:
                  best.tier === 'number' ||
                  best.tier === 'name' ||
                  best.tier === 'participant' ||
                  best.tier === 'abbreviation',
              });
              msgs.push(m);
            }
          }
          if (msgs.length === 0) {
            return {
              content:
                `No mail in the last ${inbox.hoursBack ?? 24} hours` +
                (fiProject
                  ? ` concerned ${enc(fiProject.name, 120)}. ` +
                    `${fiOmitted} other message(s) were read and deliberately not returned or stored for this project.`
                  : '.'),
              metadata: fiProject ? { projectId: fiProject.id, read: allMsgs.length, omitted: fiOmitted } : undefined,
            };
          }

          // SHARED MEMORY: a manual read enters the SAME ledger the autonomous
          // watcher writes to, keyed on `(provider, externalId)`. Before this,
          // a chat fetch evaporated when the turn ended while the loop kept its
          // own memory of the same mailbox — two realities, and the loop would
          // later re-process what the user had already handled. Ingestion is
          // exactly-once, so re-reading the same window is a no-op on the
          // ledger and never blocks the answer if the write fails.
          //
          // A READ-ONLY turn must not create durable rows as a hidden side
          // effect (the live G9 second turn stored 57 messages while the reply
          // said "Nothing was changed"). It reads the same messages and says
          // they were not saved.
          const persistInbox = context?.mutationPolicy
            ? context.mutationPolicy.projectWritesAllowed
            : true;
          const ingest = persistInbox
            ? await ingestInboxMessages(msgs).catch(() => null)
            : null;
          const created = ingest?.created ?? 0;
          const known = Math.max(0, msgs.length - created);
          const ledgerNote = persistInbox
            ? `(${created} new on the communications record; ${known} already known` +
              (ingest && ingest.failed > 0 ? `; ${ingest.failed} could not be recorded` : '') +
              ')'
            : '(read-only: these messages were NOT saved to the communications record; nothing was changed)';

          // Read the canonical ledger rows back by provider identity, and — only
          // on a write-authorised project read — file a STRONG text match on the
          // project. A token-only match stays `unresolved` on purpose: it is
          // evidence to show, not an assignment to make. An existing association
          // (including the user's own) is never overwritten.
          const fiIds = new Map<string, string>();
          if (msgs.length > 0) {
            try {
              const ids = msgs.map((m) => String(m.entryId)).filter(Boolean);
              const rows =
                (await ipc.communication.search({ externalIds: ids, limit: 200 })) ?? [];
              for (const row of rows) {
                fiIds.set(String(row.externalId), String(row.id));
                if (!persistInbox || !fiProject) continue;
                if (row.associationState !== 'unresolved' || row.projectId) continue;
                const match = fiMatches.get(String(row.externalId));
                if (!match?.strong) continue;
                await ipc.communication.update(row.id, {
                  projectId: fiProject.id,
                  associationState: 'trusted',
                  associationEvidence: `${fiProject.name} — ${match.evidence}`,
                  associationSource: match.source,
                });
              }
            } catch (e) {
              appWarn('[ToolExecutor]', 'Could not read back or file the project mailbox rows', {
                error: String(e),
              });
            }
          }

          // This is a bounded manual read, not the catch-up: the reader caps the
          // page. Saying "N messages" when more exist would under-report the
          // mailbox, so the cap is stated rather than implied.
          const truncationNote = inbox.truncated
            ? `\n(more mail exists in this window — this read the newest ${allMsgs.length}; ` +
              (fiProject
                ? `${msgs.length} concerned ${fiProject.name})`
                : `all ${msgs.length} are shown)`)
            : '';

          const note = inbox.startedOutlook
            ? '\n(Classic Outlook was started in the background to read this — the mail API only exists there. It is minimised.)'
            : '';

          const projectNote = fiProject
            ? ` For ${enc(fiProject.name, 120)} only` +
              (fiOmitted > 0
                ? `; ${fiOmitted} other message(s) in the same window did not concern this project and were NOT returned or stored for it.`
                : '.')
            : '';
          return {
            content:
              `${msgs.length} message(s) in the last ${inbox.hoursBack ?? 24}h ${ledgerNote}.${projectNote}\n` +
              msgs
                .map((m) => {
                  const id = fiIds.get(String(m.entryId));
                  const match = fiMatches.get(String(m.entryId));
                  return (
                    `• ${id ? `[id:${id}] ` : ''}[${enc(m.receivedText, 40)}] ${enc(m.senderName, 120)}${
                      m.senderEmail ? ` <${enc(m.senderEmail, 120)}>` : ''
                    }` +
                    (match && !match.strong ? ` (possible project match: ${enc(match.evidence, 120)})` : '') +
                    `\n  SUBJECT: ${enc(m.subject, 200)}\n` +
                    `  ${enc(m.body, 400)}` +
                    (m.hasAttachments
                      ? `\n  ATTACHMENTS: ${enc((m.attachments || []).join(', '), 200)}`
                      : '')
                  );
                })
                .join('\n') +
              truncationNote +
              note,
            metadata: fiProject
              ? { projectId: fiProject.id, read: allMsgs.length, omitted: fiOmitted }
              : undefined,
          };
        }

        case 'check_calendar': {
          // The chat-facing calendar sense: read a bounded interval of the
          // Outlook calendar through the ONE reader. The window is resolved
          // HERE, never by the model — "today", "yesterday", "last week" are
          // phrases a user types, and epoch arithmetic is the app's job.
          const ccArgs = (toolCall.args ?? {}) as Record<string, any>;
          let ccWindow;
          try {
            ccWindow = resolveCalendarWindow({
              range: ccArgs.range,
              days: ccArgs.days,
              startDate: ccArgs.startDate,
              endDate: ccArgs.endDate,
            });
          } catch (e) {
            return {
              content: `Error: ${String(e)}. Nothing was checked. Nothing was changed.`,
              metadata: { notApplied: true },
            };
          }

          const analysis = await analyseCalendarWindow(ccWindow);
          if (!analysis.ok) {
            return {
              content:
                `Could not read the Outlook calendar: ${analysis.reason}. The calendar was NOT checked. ` +
                'Nothing was changed.',
              metadata: { notApplied: true },
            };
          }
          return { content: renderCalendarAnalysis(analysis) };
        }

        case 'sync_calendar': {
          // The deterministic Outlook → Dagatal sync. The DIFF is computed by
          // the app (Outlook entries − events already carrying the same Outlook
          // identity); the model only narrates it and asks the question.
          //
          // PREVIEW FIRST is the contract: `preview` defaults to TRUE, so an
          // over-eager call can never bulk-create. Only an explicit
          // `preview: false` — after the user has seen the preview — writes.
          const scArgs = (toolCall.args ?? {}) as Record<string, any>;
          const preview = scArgs.preview !== false;
          let scWindow;
          try {
            scWindow = resolveCalendarWindow({
              range: scArgs.range,
              days: scArgs.days,
              startDate: scArgs.startDate,
              endDate: scArgs.endDate,
            });
          } catch (e) {
            return {
              content: `Error: ${String(e)}. Nothing was changed.`,
              metadata: { notApplied: true },
            };
          }

          // ONE approval, ONE project. A confirmed sync that names no project
          // would spread a single confirmation across every project the
          // association engine happened to match — destinations nobody
          // reviewed. The active route is deliberately NOT used as a fallback.
          if (!preview && !scArgs.projectId) {
            return {
              content:
                'A confirmed calendar sync must name ONE project (projectId). Run the preview, then ' +
                'ask again for the project the missing meetings belong to — one approval never ' +
                'authorises writes across several projects. Nothing was changed.',
              metadata: { notApplied: true },
            };
          }

          let scProjectId: string | undefined;
          if (scArgs.projectId) {
            // A supplied project must EXIST. An unknown id would filter every
            // row away and read as "nothing is missing" — the opposite of the
            // truth. Never falls back to the active route: a scoped sync must
            // be a scope the caller named.
            try {
              const projects = (await tauriAdapter.invoke<any[]>('project:list', undefined)) || [];
              const found = projects.find((p) => String(p.id) === String(scArgs.projectId));
              if (!found) {
                return {
                  content: `Error: no project has the id "${scArgs.projectId}". Nothing was changed.`,
                  metadata: { notApplied: true },
                };
              }
              scProjectId = String(found.id);
            } catch (e) {
              return {
                content: `Could not verify the project: ${String(e)}. Nothing was changed.`,
                metadata: { notApplied: true },
              };
            }
          }

          // The approval's reviewed candidate set. A confirmed write is
          // FAIL-CLOSED here: a missing, malformed, empty, duplicated or
          // cross-project scope is a refusal, never `undefined` (which would
          // mean "unbounded"). An old pending approval from before this
          // contract therefore needs a fresh preview.
          let reviewedScope: CalendarSyncReviewedScope | undefined;
          if (!preview) {
            const rawScope = (scArgs as Record<string, unknown>)._reviewedSyncScope;
            if (!isCalendarSyncReviewedScope(rawScope)) {
              return {
                content:
                  'A confirmed calendar sync needs the exact reviewed occurrences from its approval. ' +
                  'This request carried no valid reviewed scope, so nothing was written. ' +
                  'Run the preview again and approve that candidate set. Nothing was changed.',
                metadata: { notApplied: true },
              };
            }
            if (rawScope.projectId.trim() !== String(scProjectId ?? '')) {
              return {
                content:
                  'The approved scope names a different project from this request, so nothing was written. ' +
                  'Run the preview again. Nothing was changed.',
                metadata: { notApplied: true },
              };
            }
            reviewedScope = {
              projectId: rawScope.projectId.trim(),
              outlookEntryIds: rawScope.outlookEntryIds.map((id) => id.trim()),
            };
          }

          const syncResult = await syncCalendarWindow({
            window: scWindow,
            preview,
            projectId: scProjectId,
            ...(reviewedScope ? { reviewedScope } : {}),
          });
          if (!syncResult.ok) {
            return {
              content: `Calendar sync was not performed: ${syncResult.reason} Nothing was changed.`,
              metadata: { notApplied: true },
            };
          }
          // A preview changed nothing, and a confirmed run that created nothing
          // changed nothing either — both must read as not-applied so no
          // confirmation can be composed on top of them.
          const applied = !preview && syncResult.created.length > 0;
          if (applied) {
            // Same UI/audit side effects as the `create_event` handler: the
            // Calendar page refreshes through DATA_CHANGED_EVENT, and each row
            // lands in the AI audit trail so a bulk sync is inspectable and
            // undoable like any other Atlas-created row.
            for (const created of syncResult.created) {
              emitDataChanged({ type: 'event', action: 'create', id: created.eventId, projectId: created.projectId });
              recordCreatedTo('event', created.eventId, created.title);
              if (context?.aiSource) recordAiCreation('event', created.eventId, created.title, context.aiSource);
            }
          }
          return {
            content: renderCalendarSync(syncResult),
            ...(applied ? {} : { metadata: { notApplied: true } }),
          };
        }

        case 'review_communications': {
          // User-invoked run of the EXISTING pipeline: same catch-up, same
          // cursor, same ledger, same association engine, same bounded cloud
          // analysis, same proposal system. This handler adds orchestration and
          // an honest report — never a second analyzer.
          const rcArgs = (toolCall.args ?? {}) as Record<string, any>;
          const { inboxWatchMinutes } = useAiSettingsStore.getState();
          // Project scope. The egress gate has already resolved and injected a
          // project id for a project-scoped cloud turn; this repeats the app's
          // own resolution so a direct/headless call is scoped the same way.
          const rcRequested = rcArgs.projectId ? String(rcArgs.projectId) : '';
          const rcProjectId =
            rcRequested
              ? await this.resolveProjectId(rcRequested)
              : context?.namedProjectId ?? context?.projectId;
          if (rcRequested && !rcProjectId) {
            return {
              content:
                `I could not resolve the project "${rcRequested}" for this review, so nothing was read or changed.`,
              metadata: { notApplied: true, outcomeCode: 'PROJECT_NOT_FOUND' },
            };
          }
          const rcWindowDays =
            typeof rcArgs.windowDays === 'number' && Number.isFinite(rcArgs.windowDays)
              ? Math.max(1, Math.min(Math.trunc(rcArgs.windowDays), 60))
              : undefined;
          const review = await reviewCommunicationsNow({
            projectId: rcProjectId,
            windowDays: rcWindowDays,
            freshRead: rcArgs.freshRead !== false,
            intervalMinutes: inboxWatchMinutes,
            maxAnalyses: typeof rcArgs.maxAnalyses === 'number' ? rcArgs.maxAnalyses : undefined,
            // A chat surface may ask through the shared consent bar. Everything
            // else (Telegram/operator, autonomous, Playbooks) is headless: it
            // must already hold a live grant or the batch stays pending.
            analysisAuthorization: {
              source:
                context?.cloudConsentSurface === 'interactive'
                  ? 'interactive'
                  : 'headless',
              conversationId: context?.conversationId ?? context?.sessionId,
              signal: context?.signal,
            },
          });
          if (!review.ok) {
            return {
              content: `The communications review failed: ${review.reason}. Nothing was changed.`,
              metadata: { notApplied: true },
            };
          }
          return {
            content: renderReviewNow(review),
            metadata: {
              projectId: review.projectId,
              readAttempted: review.readAttempted,
              readOk: review.readOk,
              readComplete: review.readComplete,
              analyzed: review.analyzed,
              relevantPending: review.relevantPending,
              remaining: review.remaining,
              remainingCapped: review.remainingCapped,
              analysisFailed: review.analysisFailed,
              rearmedTruncation: review.rearmedTruncation,
              proposalsCreated: review.proposalsCreated,
              proposalsSuperseded: review.proposalsSuperseded,
              pendingProposals: review.pendingProposals.length,
              deferred: review.deferred,
              deferredLifecycle: review.deferredLifecycle,
              ...(review.proposalReadFailed ? { proposalReadFailed: true } : {}),
            },
          };
        }

        case 'list_atlas_activity': {
          // "Hvað hefur þú gert í dag?" answered from the Activity ledger — the
          // recorded actions, never a reconstruction from conversation history.
          const laArgs = (toolCall.args ?? {}) as Record<string, any>;
          let laWindow;
          try {
            laWindow = resolveCalendarWindow({ range: laArgs.range ?? 'today', days: laArgs.days });
          } catch (e) {
            return { content: `Error: ${String(e)}.`, metadata: { notApplied: true } };
          }
          // Dynamically imported: `atlasActivity` records through this module,
          // so a static import here would close an import cycle that only
          // happens to be harmless today.
          const { loadAtlasActivity, renderActivityForUser } = await import('./atlasActivity');
          const rows = await loadAtlasActivity({
            projectId: laArgs.projectId ? String(laArgs.projectId) : undefined,
            limit: 100,
          });
          const laProjectNames = new Map<string, string>();
          try {
            const projects = (await tauriAdapter.invoke<any[]>('project:list', undefined)) || [];
            for (const p of projects) laProjectNames.set(String(p.id), String(p.name ?? ''));
          } catch {
            /* a project name is a nicety; the row is still answered without it */
          }
          return {
            content: renderActivityForUser(
              rows,
              { startMs: laWindow.startMs, endMs: laWindow.endMs, label: laWindow.label },
              laProjectNames,
            ),
          };
        }

        case 'list_communications': {
          // The communications ledger: what Atlas has already REVIEWED, with what
          // it understood. Deliberately not a mailbox read — `fetch_inbox` is that
          // one sense, and a second way to poll Outlook would be a second thing to
          // rate-limit and reason about. Every row here is read-only evidence.
          const lcArgs = toolCall.args as Record<string, any>;
          const lcLimit = Math.min(50, Math.max(1, Number(lcArgs.limit) || 20));
          const lcProject = lcArgs.projectId ? String(lcArgs.projectId) : undefined;
          const lcKind = lcArgs.kind === 'email' || lcArgs.kind === 'meeting' ? String(lcArgs.kind) : undefined;
          const lcState = lcArgs.needsClassification ? 'ambiguous' : undefined;

          let lcRows: any[] = [];
          try {
            lcRows = (await ipc.communication.list(lcProject, lcState, undefined, lcKind, lcLimit)) ?? [];
          } catch (e) {
            return {
              content: `Could not read the communications record — ${String(e)}`,
              metadata: { isError: true },
            };
          }

          const projectNames = new Map<string, string>();
          let lcProjectRef: ProjectRef | undefined;
          try {
            const projects = (await tauriAdapter.invoke<any[]>('project:list', undefined)) || [];
            for (const p of projects) projectNames.set(String(p.id), String(p.name ?? ''));
            if (lcProject) {
              const row = projects.find((p) => String(p.id) === String(lcProject));
              if (row) {
                lcProjectRef = {
                  id: String(row.id),
                  name: String((row as any).name ?? ''),
                  projectNr: String((row as any).projectNr ?? ''),
                };
              }
            }
          } catch {
            /* a name is a nicety; the row is still answered without it */
          }
          if (lcProjectRef) {
            try {
              const tokens = await loadProjectParticipantTokens([lcProjectRef]);
              lcProjectRef = { ...lcProjectRef, participantTokens: tokens.get(lcProjectRef.id) ?? [] };
            } catch {
              /* discovery still works without participant tokens */
            }
          }

          // Evidence-based candidate discovery. Messages stored by an earlier
          // search can still be `unresolved` with `project_id = NULL` (the live
          // G9 case: 57 real messages), so an exact project filter cannot see
          // them. They ARE shown when this project's own code/number/name words
          // appear in them, labelled as association pending — never silently
          // assigned to the project.
          const lcPossibleMatches = new Set<string>();
          if (lcProjectRef && !lcState) {
            try {
              const unresolved =
                (await ipc.communication.list(undefined, 'unresolved', undefined, lcKind, 200)) ?? [];
              const seenIds = new Set(lcRows.map((r) => String(r.id)));
              for (const row of unresolved) {
                if (seenIds.has(String(row.id))) continue;
                const matches = matchAllTextToProjects(
                  String(row.subject ?? ''),
                  String(row.bodyText ?? ''),
                  String(row.senderEmail ?? ''),
                  String(row.senderName ?? ''),
                  [lcProjectRef],
                );
                if (!matches.some((m) => m.tier !== 'contact')) continue;
                lcRows.push(row);
                seenIds.add(String(row.id));
                lcPossibleMatches.add(String(row.id));
              }
              lcRows.sort((a, b) => Number(b.timestamp) - Number(a.timestamp));
              lcRows = lcRows.slice(0, lcLimit);
            } catch {
              /* the exact-project rows are still answered; discovery is additive */
            }
          }

          if (lcRows.length === 0) {
            return {
              content: lcArgs.needsClassification
                ? 'Nothing is waiting to be classified — every message Atlas has read is already linked or dismissed.'
                : 'No communications are on record yet. Atlas reads the mailbox in the background when that is switched on in Settings; `fetch_inbox` reads it now.',
            };
          }

          const lcLines = lcRows.map((row) => {
            const when = formatDate(row.timestamp);
            const who = enc(row.senderName || row.senderEmail, 120) || 'unknown sender';
            const project = row.projectId ? enc(projectNames.get(String(row.projectId)), 120) : '';
            const scope = lcPossibleMatches.has(String(row.id))
              ? 'possible match — association pending (NOT assigned to this project)'
              : project
                ? `project: ${project}`
                : row.associationState === 'ambiguous'
                  ? 'PROJECT NOT DECIDED — needs the user to say which project'
                  : row.associationState === 'none'
                    ? 'not project-related'
                    : 'no project identified';
            const analysis = parseStoredAnalysis(row.analysisJson);
            const findings = analysis?.findings.length
              ? `\n    ${analysis.findings
                  .slice(0, 4)
                  .map((f) => {
                    const target = enc(f.entityLabel || f.title, 120);
                    const value = enc(f.status || f.resolvedDateIso, 60);
                    const mark = f.proposed
                      ? 'proposed update awaiting approval'
                      : enc(f.infoReason, 120) || 'information';
                    // The relation is shown when it is not the ordinary
                    // "related": "contradicts" and "supersedes" are the two the
                    // reader must not miss, and a bare kind list hides them.
                    const relationNote =
                      f.relation && f.relation !== 'related' ? ` [${f.relation}]` : '';
                    return `- ${f.kind}${target ? `: ${target}` : ''}${value ? ` → ${value}` : ''}${relationNote} (${mark})`;
                  })
                  .join('\n    ')}`
              : '';
            const summary = analysis?.summary ? `\n    ${enc(analysis.summary, 400)}` : '';
            return `• [id:${row.id}] ${when} · ${row.kind} · ${who} · ${scope}\n    "${enc(row.subject, 200)}"${summary}${findings}`;
          });

          return {
            content:
              `${lcRows.length} communication(s) on record:\n${lcLines.join('\n')}\n` +
              `These are already reviewed. If the user asks what an email means, answer from the summary above; ` +
              `do NOT re-read the mailbox and do NOT re-log or re-file these messages.`,
          };
        }

        case 'read_communication': {
          // Read ONE canonical communication row, including the message body.
          // The list surfaces carry summaries and excerpts; a question like
          // "what did that email say?" needs the record itself. The id is a
          // COMMUNICATION id — never an artifact id.
          const rcArgs = toolCall.args as Record<string, any>;
          const rcId = typeof rcArgs.id === 'string' ? rcArgs.id.trim() : '';
          if (!rcId) {
            return {
              content:
                'Which communication? I need its id from search_communications or list_communications. Nothing was changed.',
              metadata: { notApplied: true, outcomeCode: 'TARGET_NOT_FOUND' },
            };
          }

          let row: any = null;
          try {
            row = await ipc.communication.get(rcId);
          } catch (error) {
            return {
              content: `The communication could not be read (${error instanceof Error ? error.message : String(error)}). Nothing was changed.`,
              metadata: { isError: true, notApplied: true, outcomeCode: 'TOOL_EXECUTION_FAILED' },
            };
          }
          if (!row) {
            const wrongType = await describeWrongRecordType(rcId, 'communication');
            return {
              content:
                wrongType ??
                `No communication with id ${rcId} is on record. A meeting-minutes id is read with read_meeting_minutes; ` +
                  'an artifact id with read_artifact. Nothing was changed.',
              metadata: { notApplied: true, outcomeCode: 'TARGET_NOT_FOUND', targetResolution: { kind: 'communication', id: rcId } },
            };
          }

          let rcProjectName = '';
          if (row.projectId) {
            try {
              const projects = (await tauriAdapter.invoke<Project[]>('project:list', undefined)) || [];
              rcProjectName = String(projects.find((p) => p.id === row.projectId)?.name ?? '');
            } catch {
              /* a name is a nicety; the row is still readable */
            }
          }
          const rcAnalysis = parseStoredAnalysis(row.analysisJson);
          const rcKind = String(row.kind || 'message');
          const rcWho = enc(row.senderName || row.senderEmail, 160) || 'unknown sender';
          const rcWhen = row.timestamp ? formatDate(Number(row.timestamp)) : 'date not recorded';
          const rcMeetingNote =
            rcKind === 'meeting'
              ? '\nThis is a CALENDAR MEETING record (invite/occurrence), not saved meeting minutes. ' +
                'If the user asks what was DISCUSSED or DECIDED, the minutes are a separate record — ' +
                'use list_meeting_minutes / read_meeting_minutes. Do not present this invite as minutes.'
              : '';

          return {
            content:
              'Communication record — record type: COMMUNICATION. This is NOT an artifact and NOT meeting minutes.\n' +
              `[id:${row.id}] ${rcWhen} · ${rcKind} · ${rcWho}` +
              `${rcProjectName ? ` · ${enc(rcProjectName, 160)}` : ''}\n` +
              `Subject: "${enc(row.subject, 300)}"\n` +
              (row.threadId ? `Thread: ${row.threadId}\n` : '') +
              `Body (verbatim, bounded): "${enc(row.bodyText, 12000)}"` +
              (rcAnalysis?.summary
                ? `\nAtlas previously read it as: ${enc(rcAnalysis.summary, 600)}`
                : '') +
              rcMeetingNote +
              '\n\nRead-only. Nothing was changed.',
            metadata: {
              recordType: 'communication',
              communicationId: row.id,
              kind: rcKind,
              projectId: row.projectId ?? undefined,
              sourceIds: [row.id],
            },
          };
        }

        case 'read_attachment': {
          // Phase 4. The model describes the file in the user's own terms; the
          // APPLICATION resolves which attachment that is (resolve.ts — exactly
          // one candidate or a refusal, never a guess), the Rust command
          // acquires and extracts it, and this handler returns a bounded,
          // ENCODED excerpt. The file's words are untrusted data: this is a
          // read, it grants no write authority, and the Phase 3C serialiser
          // keeps anything inside the file from looking like structure.
          const raArgs = (toolCall.args ?? {}) as Record<string, any>;
          const raProject =
            (await this.resolveProjectId(raArgs.projectId ? String(raArgs.projectId) : undefined)) ??
            context?.namedProjectId ??
            context?.projectId;
          if (!raProject) {
            return {
              content:
                'Which project is the email in? I read attachments from project email, so I need the project named first. Nothing was changed.',
              metadata: { isError: true },
            };
          }
          try {
            const outcome = await runReadAttachment(
              {
                projectId: raProject,
                from: raArgs.from !== undefined ? String(raArgs.from) : undefined,
                subject: raArgs.subject !== undefined ? String(raArgs.subject) : undefined,
                filename: raArgs.filename !== undefined ? String(raArgs.filename) : undefined,
                latest: Boolean(raArgs.latest),
                focus: raArgs.focus !== undefined ? String(raArgs.focus) : undefined,
                // Phase 3.77: explicit "look at it" intent. Intent only — the
                // application still resolves WHICH source it is.
                visual: raArgs.visual === true,
              },
              {
                projectId: raProject,
                conversationId: String((context as any)?.sessionId ?? ''),
                rawUserMessage: context?.rawUserMessage,
              }
            );
            return { content: outcome.content, metadata: outcome.metadata };
          } catch (e) {
            return {
              content: `The attachment could not be read - ${String(e)}`,
              metadata: { isError: true },
            };
          }
        }

        case 'search_communications': {
          // The read-only mailbox sense, made GOAL-DIRECTED (v3.67.0).
          //
          // The old handler ran ONE criteria set over ONE window and reported
          // "nothing matched" when it missed — which is how the real Hekla email
          // was never found. `progressiveCommunicationSearch` resolves the
          // person, the project (definite-article fold included), searches the
          // ledger with each clue as its own criterion, then walks the provider
          // in widening passes and window tiers, ranks every candidate with its
          // reasons, and reports its COVERAGE. This handler is the thin shell:
          // dates, project resolution, the working-memory update, and the text.
          const scArgs = (toolCall.args ?? {}) as Record<string, any>;
          const scLimit = Math.min(50, Math.max(1, Number(scArgs.limit) || 20));

          // YYYY-MM-DD → epoch ms. An unparseable date is REFUSED rather than
          // silently dropped — a search that quietly widens to all time answers
          // a different question. `untilDate` becomes the END of its day, so
          // "until 2026-09-30" includes everything that happened on the 30th.
          const DAY_MS = 86_400_000;
          // Shared with check_calendar / sync_calendar. A second parser here had
          // weaker validation: `2026-02-31` rolled over to 3 March while the
          // comment above promised a refusal.
          const parseDay = (raw: unknown): number | null | undefined => {
            if (raw === undefined || raw === null || String(raw).trim() === '') return undefined;
            return parseIsoDay(String(raw));
          };
          const scSince = parseDay(scArgs.sinceDate);
          const scUntilRaw = parseDay(scArgs.untilDate);
          const scUntil =
            scUntilRaw === undefined || scUntilRaw === null ? scUntilRaw : scUntilRaw + DAY_MS - 1;
          const scHint = parseDay(scArgs.dateHint ?? scArgs.date);
          if (scSince === null) {
            return {
              content: `"${scArgs.sinceDate}" is not a date I can use. Give it as YYYY-MM-DD (for example 2026-09-01). Nothing was changed.`,
            };
          }
          if (scUntil === null) {
            return {
              content: `"${scArgs.untilDate}" is not a date I can use. Give it as YYYY-MM-DD (for example 2026-09-30). Nothing was changed.`,
            };
          }
          if (scHint === null) {
            return {
              content: `"${scArgs.dateHint}" is not a date I can use. Give it as YYYY-MM-DD (for example 2026-05-20). Nothing was changed.`,
            };
          }

          // ── Part Z: a date for a message ALREADY under discussion ─────────
          //
          // The follow-up "Það var sent 20.5.2026" must reuse the canonical
          // communication the conversation already identified — never ingest it
          // again. The tolerance is two days, so a timezone edge or a mis-typed
          // day still finds the same row.
          const scConversationId = String((context as any)?.sessionId ?? '');
          const scFocus = scConversationId ? await loadFocus(scConversationId) : null;
          if (scHint && scFocus?.communicationId) {
            try {
              const existing = await ipc.communication.get(scFocus.communicationId);
              if (existing && Math.abs(Number(existing.timestamp) - scHint) <= 48 * 3_600_000) {
                const when = formatDate(Number(existing.timestamp));
                const who = enc(existing.senderName || existing.senderEmail, 120) || 'unknown sender';
                const excerpt = enc(existing.bodyText, 300);
                return {
                  content:
                    `That date matches the message already under discussion — no new search and no duplicate record was needed.\n` +
                    `• [id:${existing.id}] ${when} · ${who}\n    "${enc(existing.subject, 200)}"\n    ${excerpt}\n\n` +
                    `Read from the communications record; nothing was changed.`,
                  metadata: {
                    coverage: { providerRead: false, complete: true, incompleteReason: '', pages: 0, itemsScanned: 0, window: { sinceMs: 0, untilMs: 0 }, windowLabel: 'the identified communication', foldersWalked: [] },
                    candidateCount: 1,
                    sufficientEvidence: true,
                    sourceIds: [existing.id],
                  },
                };
              }
            } catch {
              /* a focus that no longer reads is not an error; search normally */
            }
          }

          // ── Project: id, name, or a remembered alias ──────────────────────
          //
          // A shorthand is NOT a failure to resolve — it is exactly what the
          // progressive search resolves (canonical fold first, then the alias
          // store). So a `projectAlias`/`projectName` that does not match a
          // project by name is handed to the search as a clue instead of
          // refusing the whole turn; only an explicitly WRONG projectId is a
          // refusal, because an id is a claim about a row.
          const scProjectRes = await resolveProjectRef(
            scArgs.projectId,
            scArgs.projectId ? undefined : (scArgs.projectName as string | undefined),
            context,
          );
          const scAliasClue =
            scArgs.projectAlias ?? scArgs.alias ?? (scProjectRes.ok ? undefined : (scArgs.projectName as string | undefined));
          if (!scProjectRes.ok && !scAliasClue) {
            return { content: scProjectRes.message, metadata: { notApplied: true } };
          }
          const scProjectId = scProjectRes.ok ? scProjectRes.id : undefined;

          const scClues: CommunicationSearchClues = {
            // `sender` is the pre-3.67 spelling of `person`, kept working so an
            // old conversation or skill cannot silently search nothing.
            person: scArgs.person ?? scArgs.sender,
            topic: scArgs.topic ?? scArgs.text,
            subject: scArgs.subject,
            projectId: scProjectId,
            projectAlias: scArgs.projectAlias ?? scArgs.alias,
            entityRef: scArgs.entityRef,
            threadId: scArgs.threadId,
            dateHintMs: scHint ?? undefined,
            sinceMs: scSince ?? undefined,
            untilMs: scUntil ?? undefined,
            forceProvider: scArgs.forceMailbox === true,
            // A read-only turn may LOOK at the mailbox but must not create
            // durable ledger rows as a hidden side effect. The explicit
            // email/update path has write authority and persists as before.
            persist: context?.mutationPolicy
              ? context.mutationPolicy.projectWritesAllowed
              : true,
            limit: scLimit,
          };

          let scOutcome;
          try {
            scOutcome = await progressiveCommunicationSearch(scClues);
          } catch (e) {
            return {
              content: `The search could not be run — ${String(e)}. Nothing was changed.`,
              metadata: { isError: true },
            };
          }

          // ── Working memory: what this conversation is now about ───────────
          //
          // A follow-up ("Þarf ég að svara henni?") must be answerable without
          // re-running the search. Pointer + labels only — the canonical row is
          // the source of truth and the prompt tells the model to read it.
          if (scConversationId) {
            const topCandidate = scOutcome.candidates[0]?.communication;
            const topIsCanonical = topCandidate && !String(topCandidate.id).startsWith('provider:');
            // Only a UNIQUE project becomes the durable focus. When the clues
            // named several, the search deliberately refuses to choose; writing
            // one of them as the conversation's project for 12 h would hand
            // every follow-up a project the user never settled on.
            const resolvedProjectId =
              scProjectId ?? (scOutcome.resolvedProjects.length === 1 ? scOutcome.resolvedProjects[0].id : undefined);
            const resolvedProjectName = scOutcome.resolvedProjects.find((p) => p.id === resolvedProjectId)?.name;
            // The project MERGES (undefined keeps it): a person search must not
            // erase the project the conversation established. But the PERSON,
            // the TOPIC and the MESSAGE POINTER are this search's own answer and
            // REPLACE ('' clears). Merging them let a search for a different
            // person that found nothing keep the previous person's message as
            // "the source under discussion" — so "Þarf ég að svara henni?" was
            // answered from someone else's email (found in the 3.67.1 review).
            const scNewPerson = scClues.person ? String(scClues.person) : undefined;
            const scPersonName = scOutcome.resolvedPerson?.name ?? scNewPerson;
            await rememberFocus(scConversationId, {
              projectId: resolvedProjectId,
              projectName: resolvedProjectName,
              personName: scPersonName,
              personContactId: scPersonName ? (scOutcome.resolvedPerson?.contactId ?? '') : undefined,
              personEmail: scPersonName ? (scOutcome.resolvedPerson?.email ?? '') : undefined,
              topic: scClues.topic ?? scClues.subject ?? (scPersonName ? '' : undefined),
              communicationId: topIsCanonical ? String(topCandidate.id) : '',
              communicationSubject: topIsCanonical ? String(topCandidate.subject ?? '') : '',
              communicationThreadId: topIsCanonical ? String(topCandidate.threadId ?? '') : '',
              source: 'search',
            });
          }

          return {
            content: renderSearchOutcome(scOutcome, scClues),
            metadata: {
              coverage: scOutcome.coverage,
              candidateCount: scOutcome.candidates.length,
              sufficientEvidence: scOutcome.sufficientEvidence,
              // A provider read may STORE messages in the local exactly-once
              // ledger. That is a durable side effect and must never be hidden
              // behind "Nothing was changed" (measured live 2026-11-11: 57
              // messages were stored while the reply said nothing changed).
              created: scOutcome.created,
              alreadyKnown: scOutcome.alreadyKnown,
              sideEffects: {
                communicationsCreated: scOutcome.created,
                communicationsAlreadyKnown: scOutcome.alreadyKnown,
              },
              // The structured signal the bounded continuation loop reads: a
              // failed first search is NOT the end of the turn.
              insufficientEvidence: !scOutcome.sufficientEvidence,
              sourceIds: scOutcome.candidates.map((c) => String(c.communication.id)),
            },
          };
        }

        case 'list_open_loops': {
          // What is still unresolved — obligations, waits, decisions and
          // deadlines that no canonical register already covers. Read-only.
          const lolArgs = (toolCall.args ?? {}) as Record<string, any>;
          const lolProjectRes = await resolveProjectRef(lolArgs.projectId, lolArgs._projectName, context);
          if (!lolProjectRes.ok) return { content: lolProjectRes.message, metadata: { notApplied: true } };
          const lolLimit = Math.min(100, Math.max(1, Number(lolArgs.limit) || 30));
          const lolRows = await listOpenLoops({
            projectId: lolProjectRes.id,
            includeTerminal: lolArgs.includeResolved === true,
            limit: lolLimit,
          });

          if (lolRows.length === 0) {
            return {
              content:
                `No ${lolArgs.includeResolved === true ? '' : 'unresolved '}open loops` +
                `${lolProjectRes.id ? ' for this project' : ''}. ` +
                `Loops come from validated correspondence analysis — nothing has been read as an outstanding obligation. ` +
                `This is NOT an all-clear about open work: a task, RFI, risk or deliverable that already represents an ` +
                `obligation IS that obligation, not a loop. Read those registers (and the source documents) before ` +
                `saying nothing is unresolved.`,
            };
          }

          const lolProjectNames = new Map<string, string>();
          try {
            const projects = (await tauriAdapter.invoke<any[]>('project:list', undefined)) || [];
            for (const p of projects) lolProjectNames.set(String(p.id), String(p.name ?? ''));
          } catch {
            /* a name is a nicety */
          }

          const lolLines = lolRows.map((l) => {
            const project = l.projectId ? enc(lolProjectNames.get(l.projectId), 120) : '';
            const owner = l.ownerName ? ` · owner ${enc(l.ownerName, 80)}` : '';
            const waiting = l.waitingOnName ? ` · waiting on ${enc(l.waitingOnName, 80)}` : '';
            const due = l.dueAt ? ` · due ${formatDate(Number(l.dueAt))}` : '';
            const entity = l.canonicalEntityId ? ` · about ${l.canonicalEntityType}:${l.canonicalEntityId}` : '';
            const quote = l.sourceQuote ? `\n    "${enc(l.sourceQuote, 200)}"` : '';
            return `• [id:${l.id}] ${l.kind}/${l.state}${project ? ` · ${project}` : ''}${owner}${waiting}${due}${entity}\n    ${enc(l.summary, 240)}${quote}`;
          });

          return {
            content:
              `${lolRows.length} open loop(s), most urgent first:\n${lolLines.join('\n')}\n\n` +
              `Each carries its evidence excerpt and its [id:…]. Quote the excerpt, never a paraphrase. ` +
              `A loop is closed only when the user says so (resolve_open_loop) or when its canonical row finishes — never by assumption.`,
          };
        }

        case 'resolve_open_loop': {
          const rolArgs = (toolCall.args ?? {}) as Record<string, any>;
          const rolId = String(rolArgs.id ?? '').trim();
          if (!rolId) {
            return {
              content: 'Which loop? I need its id — list the open loops first and pick one. Nothing was changed.',
            };
          }
          const rolRow = await ipc.assistantOpenLoop.get(rolId).catch(() => null);
          if (!rolRow) {
            return {
              content: `No open loop with id ${rolId}. Nothing was changed.`,
              metadata: { notApplied: true },
            };
          }
          const rolStateRaw = String(rolArgs.state ?? 'resolved').trim();
          const rolState = (['resolved', 'deferred', 'open'] as const).find((s) => s === rolStateRaw);
          if (!rolState) {
            return {
              content: `"${rolStateRaw}" is not a state I can set. Use resolved, deferred or open. Nothing was changed.`,
              metadata: { notApplied: true },
            };
          }
          // Lifecycle authority: a loop on a Frozen/Closed project is DEFERRED,
          // not managed. The gate is the same one every project write passes.
          if (rolRow.projectId) {
            const block = await blockMutationForProjectId(rolRow.projectId);
            if (block) return { content: block.content, metadata: block.metadata };
          }
          const rolUpdated = await resolveOpenLoop(rolId, {
            state: rolState === 'open' ? 'open' : rolState,
            note: rolArgs.note ? String(rolArgs.note) : 'resolved by the user',
            sourceId: 'user',
          });
          if (!rolUpdated) {
            return {
              content: `The loop could not be updated. Nothing was changed.`,
              metadata: { notApplied: true },
            };
          }
          return {
            content:
              `Open loop [id:${rolUpdated.id}] (${rolUpdated.kind}) is now ${rolUpdated.state}: "${enc(rolUpdated.summary, 240)}". ` +
              (rolUpdated.resolutionNote ? `Note: ${rolUpdated.resolutionNote}. ` : ''),
          };
        }

        case 'add_project_alias': {
          // An alias is only written from a USER confirmation. The tool refuses
          // to guess: with no resolvable project it asks instead of storing a
          // bad mapping, and Rust refuses to let an alias silently move between
          // projects (only a later user confirmation may replace one).
          const rpaArgs = (toolCall.args ?? {}) as Record<string, any>;
          const rpaAlias = String(rpaArgs.alias ?? '').trim();
          if (!rpaAlias) {
            return { content: 'What should I remember? Give me the shorthand and the project. Nothing was changed.' };
          }
          const rpaProjectRes = await resolveProjectRef(
            rpaArgs.projectId,
            rpaArgs.projectName ?? rpaArgs._projectName,
            context,
          );
          if (!rpaProjectRes.ok) return { content: rpaProjectRes.message, metadata: { notApplied: true } };
          // A Frozen or Closed project is not managed — and that includes
          // learning a new shorthand pointing at it. Same gate as every other
          // project-keyed write (`resolve_open_loop` in this release); aliases
          // on such projects are READ, never extended.
          if (!rpaProjectRes.id) {
            return {
              content:
                `I could not tell which project "${rpaAlias}" means, so I have remembered nothing. ` +
                `Name the project and I will keep the shorthand. Nothing was changed.`,
              metadata: { notApplied: true },
            };
          }
          // A Frozen or Closed project is not managed — and that includes
          // learning a new shorthand pointing at it. Same gate as every other
          // project-keyed write in this release; aliases on such projects are
          // READ, never extended.
          const rpaBlock = await blockMutationForProjectId(rpaProjectRes.id);
          if (rpaBlock) return { content: rpaBlock.content, metadata: rpaBlock.metadata };
          let rpaProjectName = '';
          try {
            const projectRow = await ipc.project.get(rpaProjectRes.id);
            rpaProjectName = String(projectRow?.name ?? '');
          } catch {
            /* the id is enough for the message */
          }
          const rpaStored = await rememberAlias({
            projectId: rpaProjectRes.id,
            alias: rpaAlias,
            source: 'user',
            evidence: rpaArgs.evidence ? String(rpaArgs.evidence) : 'confirmed by the user in conversation',
          });
          if (!rpaStored) {
            return {
              content:
                `"${rpaAlias}" is already remembered for another project, and only your own confirmation can move it. ` +
                `Nothing was changed.`,
              metadata: { notApplied: true },
            };
          }
          return {
            content:
              `Remembered: "${rpaStored.alias}" means ${rpaProjectName || rpaStored.projectId}. ` +
              `It will be used for searching and for understanding what you mean, and it never replaces the project's real name.`,
          };
        }

        case 'list_memories': {
          // Durable user memory (Stage 6). Read-only, and never a portfolio-wide
          // read: a project query returns that project's rows (plus globals only
          // when explicitly asked), and with no project only an explicit global
          // query returns anything.
          const lmArgs = (toolCall.args ?? {}) as Record<string, any>;
          const lmScopeRaw = String(lmArgs.scope ?? '').trim();
          const lmScope = (['project', 'global'] as const).find((s) => s === lmScopeRaw);
          if (lmScopeRaw && !lmScope) {
            return {
              content: `"${lmScopeRaw}" is not a memory scope. Use project or global. Nothing was changed.`,
              metadata: { notApplied: true },
            };
          }
          const lmLimit = Math.min(100, Math.max(1, Number(lmArgs.limit) || 30));
          const lmIncludeRetracted = lmArgs.includeRetracted === true;

          let lmRows: Awaited<ReturnType<typeof listAssertions>> = [];
          let lmWhere = '';
          if (lmScope === 'global') {
            lmRows = await listAssertions({ scope: 'global', includeRetracted: lmIncludeRetracted, limit: lmLimit });
            lmWhere = 'global';
          } else {
            const lmProjectRes = await resolveProjectRef(lmArgs.projectId, lmArgs._projectName, context);
            if (!lmProjectRes.ok) return { content: lmProjectRes.message, metadata: { notApplied: true } };
            if (!lmProjectRes.id) {
              return {
                content:
                  'Which project? I can only list memories for a project I can identify, or explicitly global memories. ' +
                  'Name the project, or ask for global memories. Nothing was changed.',
                metadata: { notApplied: true },
              };
            }
            lmRows = await listAssertions({
              scope: 'project',
              projectId: lmProjectRes.id,
              includeGlobal: lmArgs.includeGlobal === true,
              includeRetracted: lmIncludeRetracted,
              limit: lmLimit,
            });
            lmWhere = 'this project';
          }

          if (lmRows.length === 0) {
            return {
              content: `No durable memories${lmWhere === 'global' ? '' : ' for this project'}. The user has not asked me to remember anything here yet.`,
            };
          }
          const lmLines = lmRows.map(
            (m) =>
              `• [id:${m.id}] [${m.sourceClass}/${m.evidenceBasis}] ${m.status === 'retracted' ? '[retracted] ' : ''}${
                m.currentness === 'superseded' ? '[superseded] ' : ''
              }${m.scope === 'global' ? '[global] ' : ''}"${enc(m.content, 300)}"`,
          );
          return {
            content:
              `${lmRows.length} durable user memory item(s)${lmWhere === 'global' ? ' (global)' : ''}:\n${lmLines.join('\n')}\n\n` +
              `These are the USER'S remembered claims, not project truth — treat them as context, never as a register value.`,
          };
        }

        case 'promote_memory': {
          // Remember a statement by naming a REAL source. The content and the
          // semantic axes are copied from that source; the model never writes
          // the memory text, and promotion never upgrades a claim.
          //
          // B2: a conversation source is identified by a STABLE message id, not
          // an array index. The app defaults the id to THIS turn's own message
          // (by identity) so "remember this" works without the model guessing a
          // UUID; an explicit earlier message must be named by its id.
          const pmArgs = (toolCall.args ?? {}) as Record<string, any>;
          const pmSourceType = String(pmArgs.sourceType ?? '').trim();
          const pmSourceId = String(
            pmArgs.sourceId ?? (pmSourceType === 'conversation' ? context?.sessionId ?? '' : ''),
          ).trim();
          if (!pmSourceType || !pmSourceId) {
            return {
              content:
                'I need the exact source to remember from (its type and id) — I will not invent a memory. Nothing was changed.',
              metadata: { notApplied: true },
            };
          }
          const pmMessageId =
            pmSourceType === 'conversation'
              ? String(pmArgs.sourceMessageId ?? context?.activeUserMessageId ?? '').trim()
              : '';
          if (pmSourceType === 'conversation' && !pmMessageId) {
            return {
              content:
                'I could not identify which message to remember, so I have remembered nothing. Nothing was changed.',
              metadata: { notApplied: true },
            };
          }
          const pmAnchor =
            pmArgs.sourceAnchor !== undefined && pmArgs.sourceAnchor !== null
              ? String(pmArgs.sourceAnchor)
              : null;
          const pmScopeRaw = String(pmArgs.scope ?? 'project').trim();
          const pmScope = (['project', 'global'] as const).find((s) => s === pmScopeRaw);
          if (!pmScope) {
            return {
              content: `"${pmScopeRaw}" is not a memory scope. Use project or global. Nothing was changed.`,
              metadata: { notApplied: true },
            };
          }
          let pmProjectId: string | undefined;
          if (pmScope === 'project') {
            const pmProjectRes = await resolveProjectRef(pmArgs.projectId, pmArgs._projectName, context);
            if (!pmProjectRes.ok) return { content: pmProjectRes.message, metadata: { notApplied: true } };
            if (!pmProjectRes.id) {
              return {
                content:
                  'I could not tell which project to remember this for, so I have remembered nothing. ' +
                  'Name the project. Nothing was changed.',
                metadata: { notApplied: true },
              };
            }
            const pmBlock = await blockMutationForProjectId(pmProjectRes.id);
            if (pmBlock) return { content: pmBlock.content, metadata: pmBlock.metadata };
            pmProjectId = pmProjectRes.id;
          }
          const pmResult = await promoteAssertion({
            sourceType: pmSourceType,
            sourceId: pmSourceId,
            messageId: pmMessageId || null,
            anchor: pmAnchor,
            scope: pmScope,
            projectId: pmProjectId ?? null,
            replacesId: pmArgs.replacesId ? String(pmArgs.replacesId) : null,
          });
          if (!pmResult.ok) {
            return { content: `${pmResult.message} Nothing was changed.`, metadata: { notApplied: true } };
          }
          const pmRow = pmResult.assertion;
          return {
            content:
              `${pmResult.created ? 'Remembered' : 'Already remembered'} [id:${pmRow.id}]: "${enc(pmRow.content, 240)}" ` +
              `(based on a ${pmRow.sourceClass} source, ${pmRow.evidenceBasis}). ` +
              `This is the user's own remembered claim, not project truth.`,
          };
        }

        case 'retract_memory': {
          const rmArgs = (toolCall.args ?? {}) as Record<string, any>;
          const rmId = String(rmArgs.id ?? '').trim();
          if (!rmId) {
            return {
              content: 'Which memory? I need its id — list the memories first and pick one. Nothing was changed.',
              metadata: { notApplied: true },
            };
          }
          const rmExisting = await getAssertion(rmId);
          if (!rmExisting) {
            return {
              content: `No memory with id ${rmId}. Nothing was changed.`,
              metadata: { notApplied: true },
            };
          }
          if (rmExisting.projectId) {
            const rmBlock = await blockMutationForProjectId(rmExisting.projectId);
            if (rmBlock) return { content: rmBlock.content, metadata: rmBlock.metadata };
          }
          const rmResult = await retractAssertion(rmId);
          if (!rmResult.ok) {
            return { content: `${rmResult.message} Nothing was changed.`, metadata: { notApplied: true } };
          }
          return {
            content:
              `Forgotten [id:${rmResult.assertion.id}]: "${enc(rmResult.assertion.content, 240)}" is now retracted. ` +
              `The record is kept for audit but is no longer used as remembered memory.`,
          };
        }
        case 'log_email': {
          const leaArgs = toolCall.args as Record<string, any>;
          const leaProjectRes = await resolveProjectRef(leaArgs.projectId, leaArgs._projectName, context);
          if (!leaProjectRes.ok) return { content: leaProjectRes.message, metadata: { notApplied: true } };
          const leaProject = leaProjectRes.id;
          // Urgency used to be written through as `String(args.urgency ?? 'routine')`
          // with no check. A row logged `medium` (the high/medium/low vocabulary a
          // model reaches for) is unrenderable, and `EmailCard`'s unguarded config
          // lookup took the WHOLE register down on it. Resolve it or refuse, the
          // same contract every other register write already had.
          const leaUrgency =
            leaArgs.urgency === undefined || leaArgs.urgency === null || leaArgs.urgency === ''
              ? 'routine'
              : normalizeEmailUrgency(String(leaArgs.urgency));
          if (!leaUrgency) {
            return statusRefusal(String(leaArgs.urgency), EMAIL_URGENCIES, 'email urgency');
          }
          const emailRow = await ipc.emailIntel.create({
            projectId: leaProject ?? undefined,
            subject: String(leaArgs.subject ?? '').trim(),
            senderName: String(leaArgs.senderName ?? '').trim(),
            senderEmail: String(leaArgs.senderEmail ?? '').trim(),
            senderCompany: String(leaArgs.senderCompany ?? '').trim(),
            body: String(leaArgs.body ?? '').trim(),
            urgency: leaUrgency,
            receivedAt: Number(leaArgs.receivedAt) || Date.now(),
          } as any);
          emitDataChanged({ type: 'email_intel', action: 'create', id: (emailRow as any)?.id });
          return {
            content: `Logged email "${(emailRow as any)?.subject ?? leaArgs.subject}" to the Email Register (urgency ${(emailRow as any)?.urgency ?? leaArgs.urgency ?? 'routine'}).`,
          };
        }

        case 'schedule_reminder': {
          // Deferred, CONDITIONAL follow-up. The whole point is that it drops
          // itself if the work gets done — an unconditional reminder that nags
          // about a finished task is how people learn to ignore reminders.
          //
          // ATLAS_EVOLUTION_PLAN.md Delivery 2, §12: creating a persistent
          // commitment (one-shot OR recurring) under ambiguous/unresolved
          // scope must be blocked outright, never degraded to unscoped the
          // way resolveProjectRef's OWN callers below normally would —
          // "which project" was decided when the commitment was made, and a
          // guess here is trusted for however long the Routine runs.
          const scopeBlocked = checkScopeBlocksWrite(context);
          if (scopeBlocked) return scopeBlocked;

          const srArgs = toolCall.args as Record<string, any>;
          // Absent vs failed reference — same rule as `run_skill`, and it
          // matters more here: a commitment's project is trusted for however
          // long it keeps firing, so a project the CALL named but that did not
          // resolve must refuse outright rather than fall back to the open
          // project (which would then be PERSISTED and reused on every
          // recurrence). `resolveProjectRef` collapses `ambiguous`/
          // `name-not-found`/lone-bad-id to `{ok:true, id:undefined}`, so the
          // "was a reference actually supplied?" bit is captured here first.
          const srRefGiven =
            (typeof srArgs.projectId === 'string' && srArgs.projectId.trim().length > 0) ||
            (typeof srArgs._projectName === 'string' && srArgs._projectName.trim().length > 0);
          const srProjectRes = await resolveProjectRef(srArgs.projectId, srArgs._projectName, context);
          if (!srProjectRes.ok) return { content: srProjectRes.message, metadata: { notApplied: true } };
          if (srRefGiven && !srProjectRes.id) {
            return {
              content: 'The project named in this request could not be resolved — it is ambiguous or not found, so no reminder was set. Nothing was changed.',
              metadata: { notApplied: true },
            };
          }
          let srProject = srProjectRes.id;

          const recurrence = validateRecurrenceArgs(srArgs);
          if (!recurrence.ok) {
            return { content: `${recurrence.error} Nothing was changed.`, metadata: { notApplied: true } };
          }
          const rule = recurrence.rule;

          let fireAt: number;
          if (rule) {
            // A Routine's first check is always computed from now — §16
            // deliberately keeps this bounded rather than also supporting a
            // separate "starting on" date for v1.
            fireAt = nextOccurrence(rule, Date.now());
          } else {
            const fireIso = await parseNaturalLanguageDate(String(srArgs.fireDate ?? ''));
            fireAt = fireIso ? new Date(fireIso).getTime() : NaN;
            if (!Number.isFinite(fireAt)) {
              return {
                content: `I could not read "${srArgs.fireDate}" as a date, so no reminder was set. Nothing was changed.`,
                metadata: { notApplied: true },
              };
            }
          }

          const conditionType = String(srArgs.conditionType ?? 'always');
          let srAction = 'notify';
          let actionPayload =
            conditionType === 'event_upcoming' && srArgs.thresholdHours !== undefined
              ? JSON.stringify({ thresholdHours: Number(srArgs.thresholdHours) })
              : '{}';
          // ATLAS_EVOLUTION_PLAN.md Delivery 3 — the ONLY creation path for a
          // Skill-backed check. Validated fully at creation time, using the
          // SAME `inputSchema` the executor validates against at fire time
          // (imported, never re-derived), so a Routine cannot be created with
          // input that is guaranteed to fail on its very first cycle.
          let srSkillName: string | undefined;
          if (srArgs.action === 'run_skill') {
            const skillId = String(srArgs.skillId ?? '').trim();
            const skillDef = skillId ? getSkill(skillId) : undefined;
            if (!skillDef) {
              return {
                content: `"${skillId || '(none given)'}" is not a known Skill. Nothing was changed.`,
                metadata: { notApplied: true },
              };
            }
            // A skill-backed check NEEDS a project (both built-in Skills are
            // project-scoped), and when the call names NO project at all the
            // model is not obliged to echo an id while the user is plainly on a
            // project page — so adopt the active route. This branch is only
            // reachable when no reference was supplied: a reference that was
            // supplied and FAILED already refused above, so the active project
            // can never stand in for a named-but-unresolved one.
            // `trustedProjectScope` additionally withholds the fallback for an
            // AMBIGUOUS/UNRESOLVED turn scope, so this only ever picks a
            // project the app is genuinely certain of.
            if (skillDef.scope === 'project') {
              srProject = srProject ?? trustedProjectScope(context)?.id;
              if (!srProject) {
                return {
                  content: `Skill "${skillDef.name}" requires a project, and none was resolved for this reminder. Nothing was changed.`,
                  metadata: { notApplied: true },
                };
              }
            }
            const parsedSkillInput = skillDef.inputSchema.safeParse({ lookaheadDays: srArgs.skillLookaheadDays });
            if (!parsedSkillInput.success) {
              return {
                content: `Invalid input for Skill "${skillDef.name}": ${parsedSkillInput.error.message} Nothing was changed.`,
                metadata: { notApplied: true },
              };
            }
            srAction = 'run_skill';
            actionPayload = JSON.stringify({
              skillId: skillDef.id,
              skillVersion: skillDef.version,
              input: parsedSkillInput.data,
            });
            srSkillName = skillDef.name;
          }

          const srIntent = await ipc.scheduledIntent.create({
            projectId: srProject ?? undefined,
            kind: 'reminder',
            title: String(srArgs.title ?? '').trim(),
            detail: String(srArgs.detail ?? '').trim(),
            fireAt,
            conditionType,
            conditionTargetId: String(srArgs.conditionTargetId ?? ''),
            action: srAction,
            actionPayload,
            commitmentKind: rule ? 'routine' : 'deferred',
            recurrenceRule: rule ? JSON.stringify(rule) : undefined,
          });
          const condNote =
            srIntent.conditionType !== 'always'
              ? ` — only if ${srIntent.conditionType.replace(/_/g, ' ')}`
              : '';

          // §21: the confirmation is built from the SAVED canonical record
          // (srIntent, what actually landed), never echoed from the
          // request's own arguments.
          //
          // P1-03 — time-based commitments run on the app heartbeat, NOT on the
          // proactive AI loop, so they stay truthful with monitoring OFF. They
          // cannot run after the app closes, however, and the confirmation must
          // not imply otherwise.
          const srRuntime = await readCommitmentRuntimeSnapshot();
          const srTruth = deriveCommitmentTruth(srIntent, srRuntime);
          if (!srTruth.active) {
            if (rule) {
              // A recurring Routine still has a cadence and a first check; keep
              // those facts (a generic dormancy sentence loses them) and add the
              // truthful runner caveat.
              return {
                content: srSkillName
                  ? `Routine saved — I'll run "${srSkillName}" ${describeRecurrence(rule)}${condNote} while Gunnars Notebook is running, but the reminder runner is not active right now (normally shortly after launch). First check: ${formatDate(srIntent.fireAt)}.`
                  : `Routine saved — I'll check on "${srIntent.title}" ${describeRecurrence(rule)}${condNote} while Gunnars Notebook is running, but the reminder runner is not active right now (normally shortly after launch). First check: ${formatDate(srIntent.fireAt)}.`,
              };
            }
            return {
              content:
                `Reminder saved for ${formatDate(srIntent.fireAt)}: "${srIntent.title}"${condNote} — but ` +
                `${describeCommitmentDormancy(srTruth)}. It will not fire until the reminder runner is active (normally shortly after launch).`,
            };
          }
          if (rule) {
            return {
              content: srSkillName
                ? `I'll run "${srSkillName}" ${describeRecurrence(rule)}${condNote} while Gunnars Notebook is running. First check: ${formatDate(srIntent.fireAt)}. You'll only hear from me if it finds something worth reporting.`
                : `I'll check on "${srIntent.title}" ${describeRecurrence(rule)}${condNote} while Gunnars Notebook is running. First check: ${formatDate(srIntent.fireAt)}.`,
            };
          }
          return {
            content: srSkillName
              ? `I'll run "${srSkillName}" on ${formatDate(srIntent.fireAt)} while Gunnars Notebook is running. You'll only hear from me if it finds something worth reporting.`
              : `Reminder set for ${formatDate(srIntent.fireAt)}: "${srIntent.title}"${condNote}. It fires while Gunnars Notebook is running, or at the next launch if it was closed.`,
          };
        }

        case 'list_reminders': {
          const lrArgs = toolCall.args as Record<string, any>;
          const lrProjectRes = await resolveProjectRef(lrArgs.projectId, lrArgs._projectName);
          if (!lrProjectRes.ok) return { content: lrProjectRes.message, metadata: { notApplied: true } };
          const lrProject = lrProjectRes.id;
          const lrRows =
            (await ipc.scheduledIntent.list(lrProject ?? undefined, lrArgs.status ?? 'pending')) || [];
          if (lrRows.length === 0) return { content: 'No reminders scheduled.' };
          // A commitment's TRIGGER and TARGET are what "explain this Mission /
          // Watch" asks about. The old line printed only title/date/status, so a
          // live model correctly refused to guess the event or the objective and
          // the user was told the app could not say. These fields are stored on
          // the same row and are safe to read; nothing here mutates.
          // ONE projection for the whole read: the same facts the confirmations,
          // Dashboard and verified current-state block use. Never `isEnabled`
          // from the UI store — the permission is `autonomousAgentEnabled`.
          const lrRuntime = await readCommitmentRuntimeSnapshot();
          const monitoring = !lrRuntime.monitoringEnabled
            ? 'OFF — event watches and Missions are not evaluated until proactive monitoring is enabled in Settings → AI'
            : lrRuntime.loopState === 'stopped'
              ? 'enabled but NOT RUNNING — event watches and Missions are not evaluated'
              : lrRuntime.loopState === 'paused'
                ? lrRuntime.eventTriggersRunning
                  ? `enabled but PAUSED (${lrRuntime.pauseReason ?? 'paused'}) — the scheduled Mission sweep is paused; event watches remain registered`
                  : `enabled but PAUSED (${lrRuntime.pauseReason ?? 'paused'}) — no commitment is being evaluated`
                : 'enabled and running';
          const eventTarget = (filter: string): string => {
            try {
              const f = JSON.parse(filter || '{}');
              if (f?.entityType && f?.entityId) return ` ${f.entityType} ${f.entityId}`;
              if (f?.entityId) return ` ${f.entityId}`;
            } catch {
              /* an unreadable filter is reported as absent, never guessed */
            }
            return '';
          };
          return {
            content:
              `${lrRows.length} reminder(s):\n` +
              lrRows
                .map((r) => {
                  const condition = r.conditionType !== 'always' ? ` (only if ${r.conditionType.replace(/_/g, ' ')})` : '';
                  // Persisted status and live activation are DIFFERENT facts: a
                  // pending watch with monitoring OFF is saved, not watching.
                  const truth = deriveCommitmentTruth(r, lrRuntime);
                  if (r.commitmentKind === 'routine') {
                    let rule: ReturnType<typeof JSON.parse> | null = null;
                    try {
                      rule = r.recurrenceRule ? JSON.parse(r.recurrenceRule) : null;
                    } catch {
                      rule = null;
                    }
                    const cadence = rule ? describeRecurrence(rule) : 'recurring';
                    return `• ROUTINE — ${cadence} — "${r.title}" [${r.status}], next ${formatDate(r.fireAt)}${condition} — activation: ${truth.label}`;
                  }
                  if (r.commitmentKind === 'mission') {
                    const target =
                      r.missionTargetType && r.missionTargetId
                        ? `${r.missionTargetType} ${r.missionTargetId}`
                        : 'no canonical target';
                    const trigger =
                      r.triggerKind === 'mission'
                        ? 'evaluated by the Mission sweep'
                        : r.triggerKind === 'event'
                          ? `event trigger ${r.eventType || '(no event type)'}${eventTarget(r.eventFilter)}`
                          : `scheduled ${formatDate(r.fireAt)}`;
                    return `• MISSION [${r.missionStatus || 'active'}] — "${r.title}" — objective: ${r.missionObjective || '(not recorded)'} — target: ${target} — ${trigger}${condition} — activation: ${truth.label}`;
                  }
                  if (r.triggerKind === 'event') {
                    return `• WATCH — "${r.title}" [${r.status}] — event trigger ${r.eventType || '(no event type)'}${eventTarget(r.eventFilter)} — action ${r.action || 'notify'}${condition} — activation: ${truth.label}`;
                  }
                  return `• ${formatDate(r.fireAt)} — "${r.title}" [${r.status}]${condition} — activation: ${truth.label}`;
                })
                .join('\n') +
              `\n\nProactive monitoring: ${monitoring}.`,
          };
        }

        case 'link_entities': {
          // The edge that made downstream impact derivable instead of guessed.
          const leArgs = toolCall.args as Record<string, any>;
          const leProjectRes = await resolveProjectRef(leArgs.projectId, leArgs._projectName, context);
          if (!leProjectRes.ok) return { content: leProjectRes.message, metadata: { notApplied: true } };
          const leProject = leProjectRes.id;
          const link = await ipc.entityLink.create({
            projectId: leProject ?? undefined,
            fromType: leArgs.fromType,
            fromId: leArgs.fromId,
            toType: leArgs.toType,
            toId: leArgs.toId,
            relation: leArgs.relation ?? 'affects',
            note: leArgs.note ?? '',
          });
          return {
            content: `Linked ${link.fromType} → ${link.toType} (${link.relation}).${link.note ? ` ${link.note}` : ''}`,
          };
        }

        case 'list_links': {
          const llArgs = toolCall.args as Record<string, any>;
          const llProjectRes = await resolveProjectRef(llArgs.projectId, llArgs._projectName);
          if (!llProjectRes.ok) return { content: llProjectRes.message, metadata: { notApplied: true } };
          const llProject = llProjectRes.id;
          const links =
            (await ipc.entityLink.list(llArgs.entityType, llArgs.entityId, llProject ?? undefined)) || [];
          if (links.length === 0) return { content: 'No links recorded for that.' };
          return {
            content:
              `${links.length} link(s):\n` +
              links
                .map((l) => `• ${l.fromType} ${l.fromId.slice(0, 8)} —${l.relation}→ ${l.toType} ${l.toId.slice(0, 8)}${l.note ? ` (${l.note})` : ''}`)
                .join('\n'),
          };
        }

        case 'create_mission': {
          // ATLAS_EVOLUTION_PLAN.md Delivery 6 — PERSISTENT RESPONSIBILITY for an
          // outcome. The model proposes a Mission type, a record NAME and the
          // objective wording; everything that establishes authority (project,
          // target id, type, status) is resolved and validated HERE, and only
          // canonical ids are persisted.
          const mArgs = toolCall.args as Record<string, any>;
          const missionKind = String(mArgs.missionType ?? '').trim();
          if (!isMissionKind(missionKind)) {
            return {
              content: `Error: "${missionKind}" is not a supported Mission type. Nothing was changed.`,
              metadata: { notApplied: true },
            };
          }
          const missionDef = missionEntry(missionKind)!;

          const mProjRes = await resolveTargetProject(mArgs, context);
          if (mProjRes.kind !== 'resolved') return projectResolutionError(mProjRes);
          // A Mission IS project management. Arming one on a Frozen/Closed
          // project would start what the lifecycle says to leave alone (it would
          // then sit deferred, looking like live responsibility). Checked on the
          // RESOLVED id — the central gate only sees register-named tools.
          const mLifecycle = await blockMutationForProjectId(mProjRes.id);
          if (mLifecycle) return { content: mLifecycle.content, metadata: mLifecycle.metadata };

          const missionTarget = await resolveWatchedEntity(
            missionDef.targetType,
            String(mArgs.entityName ?? ''),
            mProjRes.id,
          );
          if (!missionTarget.ok) return { content: missionTarget.message, metadata: { notApplied: true } };

          // ATLAS_PM_WORKFLOWS.md — one responsibility per target, on BOTH doors
          // (the register buttons and this tool). Keyed by Mission kind and the
          // canonical target id, so a same-coded row in another project cannot
          // match and a second responsibility is never created silently.
          const existingIntents = (await ipc.scheduledIntent.list(mProjRes.id).catch(() => [])) || [];
          const existingMission = findActiveMission(existingIntents, missionKind, missionTarget.id);
          if (existingMission) {
            // P1-03 — the row exists, but "already monitoring" is only true when
            // its evaluator is live. The projection decides the sentence.
            const dupRuntime = await readCommitmentRuntimeSnapshot();
            const dupTruth = deriveCommitmentTruth(existingMission, dupRuntime);
            const dupReason = describeCommitmentDormancy(dupTruth);
            return {
              content: `A responsibility for ${missionTarget.label} is already saved — no second one was created. ${
                dupTruth.active
                  ? 'It is monitoring.'
                  : `${dupReason.charAt(0).toUpperCase()}${dupReason.slice(1)}.`
              }`,
              metadata: { notApplied: true },
            };
          }

          const objective = String(mArgs.objective ?? '').trim();
          if (!objective) {
            return { content: 'Error: an objective is required. Nothing was changed.', metadata: { notApplied: true } };
          }

          // An unresolved deadline is worse than none: the model is told to omit
          // it rather than translate "before the pour" into a date it invented.
          const rawDeadline = Number(mArgs.deadlineAt);
          const deadlineAt = Number.isFinite(rawDeadline) && rawDeadline > 0 ? rawDeadline : null;
          const monitorImpact = mArgs.monitorImpact === true;

          const mission = await ipc.scheduledIntent.create({
            projectId: mProjRes.id,
            kind: 'reminder',
            title: objective,
            detail: `Monitoring ${missionTarget.label}`,
            // Armed and immediately due, so the first fallback sweep evaluates it
            // (which is also the startup-recovery path).
            fireAt: Date.now(),
            conditionType: 'always',
            action: 'notify',
            actionPayload: '{}',
            commitmentKind: 'mission',
            triggerKind: 'mission',
            missionKind,
            missionStatus: 'active',
            missionObjective: objective,
            missionTargetType: missionDef.targetType,
            missionTargetId: missionTarget.id,
            missionDeadlineAt: deadlineAt,
            missionMonitorImpact: monitorImpact,
          });
          // Read the persisted row back before reporting anything. The create
          // response is not the record: a write that the app cannot see again is
          // not a confirmed Mission, and this is the one path whose whole purpose
          // is a durable responsibility the user will trust later. A failed
          // read-back (or a missing/mismatched row) fails CLOSED — no success
          // sentence, no verified confirmation, no data-changed event.
          const persisted = await ipc.scheduledIntent
            .list(mProjRes.id)
            .catch(() => null);
          const verified = Array.isArray(persisted)
            ? persisted.find(
                (row) =>
                  row.id === mission.id &&
                  row.projectId === mProjRes.id &&
                  row.commitmentKind === 'mission' &&
                  row.missionKind === missionKind &&
                  row.missionTargetId === missionTarget.id &&
                  row.missionStatus === 'active'
              )
            : undefined;
          if (!mission.id || !verified) {
            return {
              content:
                'Error: the Mission could not be verified after saving. Refresh the project before relying on it.',
              metadata: { notApplied: true },
            };
          }
          emitDataChanged({ type: 'event', action: 'create', id: mission.id, projectId: mProjRes.id });
          // P1-03 — the saved row is not proof that anything evaluates it. The
          // confirmation is composed from the SAME projection the Dashboard and
          // JARVIS use, so it can never promise monitoring the runtime cannot do.
          const runtime = await readCommitmentRuntimeSnapshot();
          const truth = deriveCommitmentTruth(verified, runtime);
          if (!truth.active) {
            const enableHint =
              truth.reason === 'monitoring-off'
                ? ' Enable proactive monitoring in Settings → AI to let it run.'
                : '';
            return {
              content: `Mission created — but ${describeCommitmentDormancy(truth)}. It is saved.${enableHint}`,
            };
          }
          return {
            content: `Mission created — I'll keep on ${missionTarget.label} until it's resolved${
              monitorImpact ? ', and tell you if it starts affecting upcoming work' : ''
            }.`,
          };
        }

        case 'watch_for_event': {
          // ATLAS_EVOLUTION_PLAN.md Delivery 5 — a standing watch on ONE record.
          // The app matches the domain event deterministically; no model is in
          // the trigger path, and no name is ever stored as authority (the row
          // is resolved to a canonical id HERE and only that id is persisted).
          const wArgs = toolCall.args as Record<string, any>;
          const eventType = String(wArgs.eventType ?? '').trim();
          if (!isDomainEventType(eventType)) {
            return {
              content: `Error: "${eventType}" is not a supported event type. Nothing was changed.`,
              metadata: { notApplied: true },
            };
          }
          const entry = domainEventEntry(eventType)!;

          const wProjRes = await resolveTargetProject(wArgs, context);
          if (wProjRes.kind !== 'resolved') return projectResolutionError(wProjRes);
          // Same rule as `create_mission`: a standing watch is management.
          const wLifecycle = await blockMutationForProjectId(wProjRes.id);
          if (wLifecycle) return { content: wLifecycle.content, metadata: wLifecycle.metadata };

          const watched = await resolveWatchedEntity(entry.entityType, String(wArgs.entityName ?? ''), wProjRes.id);
          if (!watched.ok) return { content: watched.message, metadata: { notApplied: true } };

          const title = String(wArgs.title ?? '').trim();
          if (!title) {
            return { content: 'Error: a title is required. Nothing was changed.', metadata: { notApplied: true } };
          }

          const wAction = wArgs.action === 'run_skill' ? 'run_skill' : 'notify';
          let wPayload = '{}';
          if (wAction === 'run_skill') {
            const wSkillId = String(wArgs.skillId ?? '').trim();
            const wSkill = wSkillId ? getSkill(wSkillId) : undefined;
            if (!wSkill) {
              return {
                content: 'Error: action=run_skill requires a known skillId. Nothing was changed.',
                metadata: { notApplied: true },
              };
            }
            // Same creation-time validation as `schedule_reminder`: an event
            // commitment must not be born with input that can only fail later.
            const wLook = Number(wArgs.skillLookaheadDays);
            const wInput = { lookaheadDays: Number.isFinite(wLook) && wLook >= 1 && wLook <= 30 ? wLook : 14 };
            const wParsed = wSkill.inputSchema.safeParse(wInput);
            if (!wParsed.success) {
              return { content: `Error: ${wParsed.error.message}. Nothing was changed.`, metadata: { notApplied: true } };
            }
            wPayload = JSON.stringify({ skillId: wSkill.id, skillVersion: wSkill.version, input: wParsed.data });
          }

          // Duplicate observers are not harmless: a second identical watch
          // fires a second notification for every future occurrence. The
          // durable row IS the identity (event + canonical target + action), so
          // an equivalent pending watch is reported and NOT created twice.
          const isSameWatch = (row: any): boolean =>
            row?.triggerKind === 'event' &&
            row?.eventType === eventType &&
            (row?.action || 'notify') === wAction &&
            parseEventFilter(row?.eventFilter).entityId === watched.id;
          let existingWatches: any[] = [];
          try {
            existingWatches = (await ipc.scheduledIntent.list(wProjRes.id, 'pending')) || [];
          } catch {
            return {
              content: 'Error: could not check the project’s existing watches. Nothing was changed.',
              metadata: { notApplied: true },
            };
          }
          const alreadyWatching = existingWatches.find(isSameWatch);
          if (alreadyWatching) {
            // P1-03 — an existing watch is not proof the event layer is running.
            const dupRuntime = await readCommitmentRuntimeSnapshot();
            const dupTruth = deriveCommitmentTruth(alreadyWatching, dupRuntime);
            const dupReason = describeCommitmentDormancy(dupTruth);
            return {
              content: `A watch on "${watched.label}" for ${entry.label.toLowerCase()} is already saved — nothing new was created. ${
                dupTruth.active
                  ? 'It is watching.'
                  : `${dupReason.charAt(0).toUpperCase()}${dupReason.slice(1)}.`
              }`,
              metadata: { notApplied: true },
            };
          }

          const intent = await ipc.scheduledIntent.create({
            projectId: wProjRes.id,
            kind: 'reminder',
            title,
            detail: `Watching ${entry.label.toLowerCase()}: ${watched.label}`,
            // Armed, not scheduled — this value is only the row's timestamp.
            fireAt: Date.now(),
            conditionType: 'always',
            action: wAction,
            actionPayload: wPayload,
            // A watch is a STANDING commitment, so it is a `routine` by kind; its
            // activation is `event`, which is what keeps it out of the due-scan.
            commitmentKind: 'routine',
            triggerKind: 'event',
            eventType,
            eventFilter: JSON.stringify({ entityId: watched.id, entityType: entry.entityType }),
          });
          // Read the persisted row back before claiming success. `create`
          // returning a value is the IPC reply, not proof the row is on disk;
          // a listed row with the same identity is. A missing or unreadable row
          // is a refusal, never a fabricated "Watching …".
          if (!intent?.id) {
            return { content: 'Error: the watch could not be saved. Nothing was changed.', metadata: { notApplied: true } };
          }
          let persistedWatches: any[] = [];
          try {
            persistedWatches = (await ipc.scheduledIntent.list(wProjRes.id, 'pending')) || [];
          } catch {
            return {
              content: 'Error: the watch was not verified after saving. Refresh the project before relying on it.',
              metadata: { notApplied: true },
            };
          }
          const storedWatch = persistedWatches.find((row) => row?.id === intent.id && isSameWatch(row));
          if (!storedWatch) {
            return {
              content: 'Error: the watch was not verified after saving. Refresh the project before relying on it.',
              metadata: { notApplied: true },
            };
          }
          emitDataChanged({ type: 'event', action: 'create', id: intent.id, projectId: wProjRes.id });
          // P1-03 — the same truth rule as `create_mission`. A saved watch is
          // not an armed observer; only a live event subscription can notify.
          const runtime = await readCommitmentRuntimeSnapshot();
          const truth = deriveCommitmentTruth(storedWatch, runtime);
          if (!truth.active) {
            const enableHint =
              truth.reason === 'monitoring-off'
                ? ' Enable proactive monitoring in Settings → AI to arm it.'
                : '';
            return {
              content:
                `Watch saved for "${watched.label}" — but ${describeCommitmentDormancy(truth)}. ` +
                `No ${wAction === 'run_skill' ? 'action' : 'notification'} will run until it becomes eligible.${enableHint}`,
            };
          }
          return {
            content: `Watching "${watched.label}". I'll ${
              wAction === 'run_skill' ? `run ${wArgs.skillId}` : 'let you know'
            } when that happens.`,
          };
        }

        case 'run_skill': {
          // ATLAS_EVOLUTION_PLAN.md Delivery 3 — the one interactive entry
          // point into a Skill. Project scope is resolved by the canonical
          // four-state resolver (`resolveTargetProject`), never re-derived and
          // never guessed — the Skill itself only ever receives a trusted id.
          const rsArgs = toolCall.args as Record<string, any>;
          // Absent vs failed reference. A reference the CALL supplied but which
          // did not resolve is a FAILED reference, not an absent one — it must
          // refuse. `resolveProjectRef` degrades `ambiguous`/`name-not-found`/
          // lone-bad-id to `{ok:true, id:undefined}`, which is indistinguishable
          // from "nothing was named" and would let the open project silently
          // become the target of a Skill the user scoped elsewhere. The
          // canonical resolver returns the four-state kind instead, so the
          // distinction is available here.
          const rsRefGiven =
            (typeof rsArgs.projectId === 'string' && rsArgs.projectId.trim().length > 0) ||
            (typeof rsArgs._projectName === 'string' && rsArgs._projectName.trim().length > 0);
          const rsProjectRes = await resolveTargetProject(rsArgs, context);
          // A reference the CALL supplied but which the resolver did NOT
          // resolve EXPLICITLY is a FAILED reference, not an absent one, and
          // must refuse. `resolveTargetProject`'s own `source` distinguishes
          // them: `'explicit'` means the call's id/name resolved, while
          // `'context'` means the call's reference did not and a fallback tier
          // was used — including the documented F-1c case of a lone non-existent
          // id, which would otherwise quietly become the active project. Only
          // "the call gave NOTHING" may inherit the active route.
          const rsRefFailed =
            rsProjectRes.kind === 'unresolved' ||
            (rsProjectRes.kind === 'resolved' && rsProjectRes.source !== 'explicit');
          if (rsRefGiven && rsRefFailed) {
            return {
              content: 'The project named in this request could not be resolved, so the Skill was not run. Nothing was changed.',
              metadata: { notApplied: true },
            };
          }
          // Anything else that is not `resolved` — an ambiguous or unknown
          // name, a conflicting id+name pair, an AMBIGUOUS/EXPLICIT_UNRESOLVED
          // turn scope (R-1), or no project at all anywhere — refuses with the
          // one shared message.
          if (rsProjectRes.kind !== 'resolved') return projectResolutionError(rsProjectRes);

          const rsResult = await runSkill(
            String(rsArgs.skillId ?? ''),
            { lookaheadDays: rsArgs.lookaheadDays },
            {
              projectId: rsProjectRes.id,
              source: 'interactive',
              turnId: context?.turnId,
              surface: context?.cloudConsentSurface ?? 'headless',
              authorization: context?.cloudAuthorization ?? null,
            }
          );

          if (!rsResult.ok) {
            return { content: `Could not run "${rsArgs.skillId}": ${rsResult.detail || rsResult.error}` };
          }

          // Template-rendered, never a second model call to "write up" the
          // findings — brief §20: Skill output is not assistant prose. One
          // shared dispatch (`skills/index.ts`), so a third Skill cannot end up
          // rendering as raw JSON here while the Routine path renders it properly.
          const rsRendered = renderSkillResult(rsResult.skillId, rsResult.output).text;
          return { content: rsRendered };
        }

        case 'update_email': {
          // Emails were read-only, so an "action required" one stayed action-required
          // forever and was re-flagged every cycle — the loop could see the problem
          // and had no way to close it. Resolves by subject like every other register.
          const { status: upEmSt, urgency: upEmUrg, notes: upEmNotes } = toolCall.args;
          const emTarget = await resolveRegisterTarget({
            channel: 'emailIntel:list',
            entityLabel: 'email',
            args: toolCall.args,
            lookupKeys: ['subject'],
            labelOf: (e) => registerLabel(e.senderName, e.subject),
            context,
          });
          if (!emTarget.ok) return { content: emTarget.message, metadata: { notApplied: true } };
          const upEmData: Record<string, any> = {};
          // The schema used to advertise `handled`/`archived`/`pending` with no
          // enum at all, and nothing checked the value on the way in — so Atlas
          // could write a status the register cannot render, exactly the drift
          // `registerStatus.ts` exists to stop.
          if (upEmSt !== undefined) {
            const resolved = normalizeEmailStatus(String(upEmSt));
            if (!resolved) return statusRefusal(String(upEmSt), EMAIL_STATUSES, 'email');
            upEmData.status = resolved;
          }
          if (upEmUrg !== undefined) {
            const resolved = normalizeEmailUrgency(String(upEmUrg));
            if (!resolved) return statusRefusal(String(upEmUrg), EMAIL_URGENCIES, 'email urgency');
            upEmData.urgency = resolved;
          }
          if (upEmNotes !== undefined) upEmData.notes = upEmNotes;
          if (Object.keys(upEmData).length === 0) {
            return {
              content: 'No changes were supplied for that email. Nothing was changed.',
              metadata: { notApplied: true },
            };
          }
          // An update that changes nothing is not an action — same rule as
          // update_task. The resolved row is already in hand, so this costs
          // nothing and stops a pointless write, a spurious data-changed event
          // and a false success in the action log.
          const noop = diffUpdate(emTarget.row, upEmData, registerLabel(emTarget.row?.senderName, emTarget.row?.subject));
          if (noop.isNoOp) return { content: noop.message, metadata: { notApplied: true } };
          const emRes = await tauriAdapter.invoke<any>('emailIntel:update', { id: emTarget.id, data: upEmData });
          emitDataChanged({ type: 'email_intel', action: 'update', id: emTarget.id });
          return {
            content: `Updated email ${registerLabel(emRes?.senderName, emRes?.subject)}${
              upEmSt ? ` → ${emRes?.status ?? upEmSt}` : ''
            }${upEmUrg ? ` (urgency ${emRes?.urgency ?? upEmUrg})` : ''}.`,
          };
        }

        case 'update_submittal': {
          const { status: upSubSt, reviewComments: upSubRc, revision: upSubRev } = toolCall.args;
          const subTarget = await resolveRegisterTarget({
            channel: 'submittal:list',
            entityLabel: 'submittal',
            args: toolCall.args,
            lookupKeys: ['submittalNumber', 'submittalNo'],
            labelOf: (s) => registerLabel(s.submittalNumber, s.title),
            context,
            kind: 'submittal',
          });
          if (!subTarget.ok)
            return {
              content: subTarget.message,
              metadata: { notApplied: true, ...targetResolutionMeta(subTarget.resolution) },
            };
          const upSubId = subTarget.id;
          const upSubData: Record<string, any> = {};
          // The schema advertised `resubmit`; the register renders
          // `revise_resubmit`. Rows may carry either.
          if (upSubSt !== undefined) {
            const resolved = normalizeSubmittalStatus(String(upSubSt));
            if (!resolved) return statusRefusal(String(upSubSt), SUBMITTAL_STATUSES, 'submittal');
            upSubData.status = resolved;
          }
          if (upSubRc !== undefined) upSubData.reviewComments = upSubRc;
          if (upSubRev !== undefined) upSubData.revision = upSubRev;
          // P2-2A/2B (1B) — status is canonical; the model may not invent an
          // update to it. Comments and revision are content.
          dropModelInferredFields(upSubData, { status: 'status' }, context?.rawUserMessage);
          // An update that changes nothing is not an action — same rule as
          // update_task. The resolved row is already in hand, so this costs
          // nothing and stops a pointless write, a spurious data-changed event
          // and a false success in the action log.
          const noop = diffUpdate(subTarget.row, upSubData, registerLabel(subTarget.row?.submittalNumber, subTarget.row?.title));
          if (noop.isNoOp) return { content: noop.message, metadata: { notApplied: true } };
          const subRes = await tauriAdapter.invoke<any>('submittal:update', { id: upSubId, data: upSubData });
          emitDataChanged({ type: 'submittal', action: 'update', id: upSubId });
          return {
            content: `Updated submittal ${registerLabel(subRes?.submittalNumber, subRes?.title)}${
              upSubSt ? ` → ${subRes?.status ?? upSubSt}` : ''
            }.`,
          };
        }

        case 'delete_submittal':
          return this.runDelete(toolCall.name, toolCall.args, context);

        // ── PROCUREMENT (TENDERING) TOOLS ───────────────────────────────────────
        case 'create_procurement_package': {
          const { name: pkgName, packageNo,
            category: pkgCat, respLead, status: pkgStatus, estimatedValue, currency: pkgCcy,
            description: pkgDesc, bidInvitationDate, bidCloseDate } = toolCall.args;
          if (!pkgName) return { content: 'Error: name is required.' };
          const pkgProjRes = await resolveTargetProject(toolCall.args, context);
          if (pkgProjRes.kind !== 'resolved') return projectResolutionError(pkgProjRes);
          const resolvedPkgProjId = pkgProjRes.id;
          // P2-2A/2B (v3.79.20 HIGH-2) — a tender package's status, lead,
          // estimated value and invitation/close dates are canonical. A model
          // may not invent any the user never gave.
          const pkgFields: Record<string, unknown> = {
            status: pkgStatus,
            respLead,
            estimatedValue,
            bidInvitationDate,
            bidCloseDate,
          };
          dropModelInferredFields(
            pkgFields,
            {
              status: 'status',
              respLead: 'person',
              estimatedValue: 'money',
              bidInvitationDate: 'date',
              bidCloseDate: 'date',
            },
            context?.rawUserMessage,
            { status: ['Planning'] }
          );
          const pkg = await tauriAdapter.invoke<any>('procurementPackage:create', {
            data: {
              projectId: resolvedPkgProjId,
              name: pkgName,
              packageNo: packageNo || '',
              category: pkgCat || 'general',
              respLead: (pkgFields.respLead as string) || '',
              status: (pkgFields.status as string) || 'Planning',
              estimatedValue: pkgFields.estimatedValue != null ? Number(pkgFields.estimatedValue) : null,
              currency: pkgCcy || 'ISK',
              description: pkgDesc || '',
              bidInvitationDate: pkgFields.bidInvitationDate ? new Date(pkgFields.bidInvitationDate as string).getTime() : null,
              bidCloseDate: pkgFields.bidCloseDate ? new Date(pkgFields.bidCloseDate as string).getTime() : null,
            },
          });
          if (pkg) emitDataChanged({ type: 'procurement', action: 'create', id: pkg.id, projectId: resolvedPkgProjId });
          return { content: `Created procurement package "${pkgName}"${packageNo ? ` (${packageNo})` : ''}.` };
        }

        case 'add_bidder': {
          const { packageId: bidPkgId, companyName, contactPerson, email: bidEmail, phone: bidPhone,
            status: bidStatus, bidAmount, currency: bidCcy, bidSubmittedDate, originalBidValidity, notes: bidNotes } = toolCall.args;
          if (!bidPkgId) return { content: 'Error: packageId is required.' };
          if (!companyName) return { content: 'Error: companyName is required.' };
          const pkg = await tauriAdapter.invoke<any>('procurementPackage:get', { id: bidPkgId });
          if (!pkg) return { content: 'Error: package not found. Provide a valid packageId.' };
          // P2-2A/2B (v3.79.20 HIGH-2) — a bidder's commercial data (amount,
          // submitted date, bid validity), its contact person and its status are
          // canonical. A model may not invent them from a request that named
          // none. `companyName` is the required identifier of the row itself,
          // so it is not dropped here.
          const bidFields: Record<string, unknown> = {
            status: bidStatus,
            bidAmount,
            bidSubmittedDate,
            originalBidValidity,
            contactPerson,
          };
          dropModelInferredFields(
            bidFields,
            {
              status: 'status',
              bidAmount: 'money',
              bidSubmittedDate: 'date',
              originalBidValidity: 'date',
              contactPerson: 'person',
            },
            context?.rawUserMessage,
            { status: ['Invited'] }
          );
          const bidder = await tauriAdapter.invoke<any>('procurementBidder:create', {
            data: {
              packageId: bidPkgId,
              projectId: pkg.projectId,
              companyName,
              contactPerson: (bidFields.contactPerson as string) || '',
              email: bidEmail || '',
              phone: bidPhone || '',
              status: (bidFields.status as string) || 'Invited',
              bidAmount: bidFields.bidAmount != null ? Number(bidFields.bidAmount) : null,
              currency: bidCcy || 'ISK',
              bidSubmittedDate: bidFields.bidSubmittedDate ? new Date(bidFields.bidSubmittedDate as string).getTime() : null,
              originalBidValidity: bidFields.originalBidValidity ? new Date(bidFields.originalBidValidity as string).getTime() : null,
              notes: bidNotes || '',
            },
          });
          if (bidder) emitDataChanged({ type: 'procurement', action: 'create', id: bidder.id, projectId: pkg.projectId });
          return { content: `Added bidder "${companyName}" to package "${pkg.name}".` };
        }

        case 'update_bidder': {
          const { status: upBidSt, bidAmount: upBidAmt, bidSubmittedDate: upBidSub,
            originalBidValidity: upBidVal, notes: upBidNotes } = toolCall.args;
          const bidTarget = await resolveRegisterTarget({
            channel: 'procurementBidder:list',
            entityLabel: 'bidder',
            args: toolCall.args,
            lookupKeys: ['companyName', 'bidder', 'company'],
            labelOf: (b) => (typeof b.companyName === 'string' && b.companyName.trim() ? b.companyName : '(unnamed bidder)'),
            context,
          });
          if (!bidTarget.ok) return { content: bidTarget.message, metadata: { notApplied: true } };
          const upBidId = bidTarget.id;
          const upBidData: Record<string, any> = {};
          if (upBidSt !== undefined) upBidData.status = upBidSt;
          if (upBidAmt !== undefined) upBidData.bidAmount = upBidAmt != null ? Number(upBidAmt) : null;
          if (upBidSub !== undefined) upBidData.bidSubmittedDate = upBidSub ? new Date(upBidSub).getTime() : null;
          if (upBidVal !== undefined) upBidData.originalBidValidity = upBidVal ? new Date(upBidVal).getTime() : null;
          if (upBidNotes !== undefined) upBidData.notes = upBidNotes;
          // P2-2A/2B (v3.79.20 HIGH-2) — CREATE/UPDATE symmetry: status, amount
          // and the two bid dates are canonical on an update too; notes stay.
          dropModelInferredFields(
            upBidData,
            { status: 'status', bidAmount: 'money', bidSubmittedDate: 'date', originalBidValidity: 'date' },
            context?.rawUserMessage
          );
          // An update that changes nothing is not an action — same rule as
          // update_task. The resolved row is already in hand, so this costs
          // nothing and stops a pointless write, a spurious data-changed event
          // and a false success in the action log.
          const noop = diffUpdate(bidTarget.row, upBidData, String(bidTarget.row?.companyName ?? 'bidder'));
          if (noop.isNoOp) return { content: noop.message, metadata: { notApplied: true } };
          const updated = await tauriAdapter.invoke<any>('procurementBidder:update', { id: upBidId, data: upBidData });
          emitDataChanged({ type: 'procurement', action: 'update', id: upBidId, projectId: updated?.projectId });
          return {
            content: `Updated bidder "${updated?.companyName ?? bidTarget.row.companyName}"${
              upBidSt ? ` → ${updated?.status ?? upBidSt}` : ''
            }.`,
          };
        }

        case 'list_procurement': {
          const { projectId: lpProjId } = toolCall.args;
          const pkgs = (await tauriAdapter.invoke<any[]>('procurementPackage:list', lpProjId ? { projectId: lpProjId } : {})) || [];
          if (pkgs.length === 0) return { content: 'No procurement packages found.' };
          const bids = (await tauriAdapter.invoke<any[]>('procurementBidder:list', lpProjId ? { projectId: lpProjId } : {})) || [];
          recordListingTo('procurement bidder', bids.map((b: any) => ({ id: b.id, label: b.companyName, projectId: b.projectId })));
          const lines = pkgs.map((p: any) => {
            const n = bids.filter((b: any) => b.packageId === p.id).length;
            return `- ${p.packageNo ? p.packageNo + ' ' : ''}${p.name} [${p.status}] — ${n} bidder(s) (ID: ${p.id})`;
          });
          return { content: `Found ${pkgs.length} procurement package(s):\n${lines.join('\n')}` };
        }

        // ── DESIGN COORDINATION (SAMRÆMING) TOOLS ───────────────────────────────
        case 'create_coordination_milestone': {
          const { name: cmName,
            sequence: cmSeq, targetDate: cmDate, status: cmStatus } = toolCall.args;
          if (!cmName) return { content: 'Error: name is required.' };
          const cmProjRes = await resolveTargetProject(toolCall.args, context);
          if (cmProjRes.kind !== 'resolved') return projectResolutionError(cmProjRes);
          const resolvedCmProjId = cmProjRes.id;
          // A gate date the user did not give is not the model's to invent (P2-2B).
          const cmDateKept = cmDate && shouldPersistModelDate(context?.rawUserMessage, cmDate);
          const cmStatusFields: Record<string, unknown> = { status: cmStatus };
          dropModelInferredFields(cmStatusFields, { status: 'status' }, context?.rawUserMessage, {
            status: ['upcoming'],
          });
          const gate = await ipc.coordination.milestone.create({
            projectId: resolvedCmProjId,
            name: cmName,
            sequence: cmSeq != null ? Number(cmSeq) : 0,
            targetDate: cmDateKept ? new Date(cmDate).getTime() : null,
            status: (cmStatusFields.status as string) || 'upcoming',
          });
          if (gate) emitDataChanged({ type: 'coordination', action: 'create', id: gate.id, projectId: resolvedCmProjId });
          return { content: `Created coordination gate "${cmName}".` };
        }

        case 'create_interface': {
          const { providerLabel, consumerLabel,
            title: ciTitle, milestoneId: ciMsId, status: ciStatus, criticality: ciCrit,
            neededBy: ciNeeded, owner: ciOwner, notes: ciNotes } = toolCall.args;
          if (!providerLabel || !consumerLabel) return { content: 'Error: providerLabel and consumerLabel are required.' };
          if (!ciTitle) return { content: 'Error: title is required.' };
          const ciProjRes = await resolveTargetProject(toolCall.args, context);
          if (ciProjRes.kind !== 'resolved') return projectResolutionError(ciProjRes);
          const resolvedCiProjId = ciProjRes.id;
          const ciNeededKept = ciNeeded && shouldPersistModelDate(context?.rawUserMessage, ciNeeded);
          // P2-2A/2B — an invented interface owner or status is dropped.
          const ciFields: Record<string, unknown> = { owner: ciOwner, status: ciStatus };
          dropModelInferredFields(ciFields, { owner: 'person', status: 'status' }, context?.rawUserMessage, {
            status: ['not_started'],
          });
          const iface = await ipc.coordination.interface.create({
            projectId: resolvedCiProjId,
            providerLabel, consumerLabel, title: ciTitle,
            milestoneId: ciMsId || null,
            status: (ciFields.status as string) || 'not_started',
            criticality: ciCrit != null ? Number(ciCrit) : 3,
            neededBy: ciNeededKept ? new Date(ciNeeded).getTime() : null,
            owner: (ciFields.owner as string) || '', notes: ciNotes || '',
          });
          if (iface) {
            emitDataChanged({ type: 'coordination', action: 'create', id: iface.id, projectId: resolvedCiProjId });
            recordCreatedTo('coordination interface', iface.id, ciTitle);
          }
          return { content: `Created coordination interface "${providerLabel} → ${consumerLabel}: ${ciTitle}".` };
        }

        case 'update_interface': {
          const { status: uiStatus, neededBy: uiNeeded, owner: uiOwner,
            notes: uiNotes, criticality: uiCrit, milestoneId: uiMsId, title: uiTitle } = toolCall.args;
          const ifTarget = await resolveRegisterTarget({
            channel: 'coordinationInterface:list',
            entityLabel: 'coordination interface',
            args: toolCall.args,
            labelOf: (i) =>
              `${i.providerLabel ?? '?'}→${i.consumerLabel ?? '?'} ${i.title ?? ''}`.trim(),
            context,
            kind: 'coordination',
          });
          if (!ifTarget.ok)
            return {
              content: ifTarget.message,
              metadata: { notApplied: true, ...targetResolutionMeta(ifTarget.resolution) },
            };
          const uiId = ifTarget.id;
          const uiData: Record<string, any> = {};
          if (uiStatus !== undefined) uiData.status = uiStatus;
          if (uiNeeded !== undefined) uiData.neededBy = uiNeeded ? new Date(uiNeeded).getTime() : null;
          if (uiOwner !== undefined) uiData.owner = uiOwner;
          if (uiNotes !== undefined) uiData.notes = uiNotes;
          if (uiCrit !== undefined) uiData.criticality = uiCrit != null ? Number(uiCrit) : 3;
          if (uiMsId !== undefined) uiData.milestoneId = uiMsId || null;
          // A title used to FIND the row must not also be applied as a rename.
          if (uiTitle !== undefined && !ifTarget.usedTitleAsLookup) uiData.title = uiTitle;
          // P2-2A/2B (1B) — status, owner and needed-by date are canonical; the
          // model may not invent one on an update. Notes and title are content.
          dropModelInferredFields(
            uiData,
            { status: 'status', owner: 'person', neededBy: 'date' },
            context?.rawUserMessage
          );
          const updatedIf = await ipc.coordination.interface.update(uiId, uiData);
          emitDataChanged({ type: 'coordination', action: 'update', id: uiId, projectId: updatedIf?.projectId });
          const ifName = updatedIf
            ? `${updatedIf.providerLabel}→${updatedIf.consumerLabel} "${updatedIf.title}"`
            : ifTarget.row.title;
          return { content: `Updated coordination interface ${ifName}${uiStatus ? ` → ${updatedIf?.status ?? uiStatus}` : ''}.` };
        }

        case 'list_coordination_readiness': {
          // 3.79.30 (Phase 1) — read the per-discipline, per-gate readiness
          // self-reports. The Rust command exists and powers the heatmap; until
          // now Atlas could not see it, so "how ready is Burður for gate 2?"
          // was unanswerable from chat.
          const lrArgs = toolCall.args as Record<string, any>;
          let lrProjectId: string | undefined;
          let lrProjectName: string | undefined;
          const lrScopeRef = lrArgs.projectId || context?.namedProjectId || undefined;
          if (lrScopeRef) {
            const resolved = await resolveProjectReferenceStrict(lrScopeRef, 'coordination readiness');
            if (!resolved.ok) {
              return {
                content: resolved.content,
                metadata: {
                  notApplied: true,
                  ...(resolved.code === 'TOOL_EXECUTION_FAILED' ? { isError: true } : {}),
                  outcomeCode: resolved.code,
                },
              };
            }
            lrProjectId = resolved.id;
            lrProjectName = resolved.name;
          }

          let lrRows: any[];
          try {
            lrRows = (await ipc.coordination.readiness.list(lrProjectId)) || [];
          } catch (error) {
            return {
              content: `The readiness records could not be read (${error instanceof Error ? error.message : String(error)}). Nothing was changed.`,
              metadata: { isError: true, notApplied: true, outcomeCode: 'TOOL_EXECUTION_FAILED' },
            };
          }

          const lrDiscipline = String(lrArgs.disciplineLabel ?? '').trim().toLowerCase();
          const lrGate = String(lrArgs.milestoneId ?? '').trim();
          const lrFiltered = (lrRows as any[]).filter(
            (r) =>
              (!lrDiscipline || String(r.disciplineLabel ?? '').trim().toLowerCase() === lrDiscipline) &&
              (!lrGate || String(r.milestoneId ?? '') === lrGate)
          );

          const scope = lrProjectName ? ` for ${lrProjectName}` : '';
          const filterNote = lrDiscipline || lrGate ? ' matching the filter' : '';
          if (lrFiltered.length === 0) {
            return {
              content:
                `No coordination readiness is recorded${scope}${filterNote}. This is a genuine empty result from the ` +
                'readiness table — not a failed lookup. Nothing was changed.',
              metadata: { projectId: lrProjectId, recordType: 'coordination_readiness' },
            };
          }

          let gateNames = new Map<string, string>();
          if (lrProjectId) {
            try {
              const gates = (await ipc.coordination.milestone.list(lrProjectId)) || [];
              gateNames = new Map((gates as any[]).map((g: any) => [String(g.id), String(g.name ?? '')]));
            } catch {
              /* a gate label is a nicety; the id still identifies the row */
            }
          }

          const lrLines = lrFiltered.slice(0, 60).map((r: any) => {
            const status = READINESS_STATUSES.includes(r.status) ? r.status : `${r.status} (unrecognised)`;
            const gate = gateNames.get(String(r.milestoneId)) || r.milestoneId || 'no gate';
            const blockers = String(r.blockers ?? '').trim();
            return (
              `- ${r.disciplineLabel || '(no discipline)'} @ ${gate}: ${Number(r.percent) || 0}% [${status}]` +
              ` — recorded ${r.recordedDate || 'unknown day'}` +
              `${blockers ? ` — blockers: ${blockers}` : ''} (ID: ${r.id})`
            );
          });
          return {
            content:
              `Found ${lrFiltered.length} readiness record(s)${scope}${filterNote}:\n${lrLines.join('\n')}` +
              `\n\nValid readiness statuses: ${READINESS_STATUSES.join(', ')}. ` +
              'The newest row per discipline/gate is the latest self-report; older rows are the trend.',
            metadata: {
              projectId: lrProjectId,
              recordType: 'coordination_readiness',
              readinessIds: lrFiltered.map((r: any) => r.id),
            },
          };
        }

        case 'upsert_coordination_readiness': {
          // 3.79.30 (Phase 1) — record ONE discipline's readiness for one gate.
          //
          // The backend upsert is keyed (project, discipline, gate, day) and its
          // DO UPDATE overwrites percent/status/blockers. Two consequences this
          // handler must own, because the Rust command does not:
          //   • an omitted field must KEEP its current value for that day, not
          //     be blanked to the Rust default — so the existing row is read and
          //     merged before the write;
          //   • the status must come from the backend's own vocabulary, never a
          //     model-invented word (the Rust default would silently store it).
          const urArgs = toolCall.args as Record<string, any>;

          const urProjRes = await resolveTargetProject(toolCall.args, context);
          if (urProjRes.kind !== 'resolved') return projectResolutionError(urProjRes);
          const urProjectId = urProjRes.id;

          const urLifecycle = await blockMutationForProjectId(urProjectId);
          if (urLifecycle) return urLifecycle;

          const urDiscipline = String(urArgs.disciplineLabel ?? '').trim();
          if (!urDiscipline) {
            return { content: 'Error: disciplineLabel is required. Nothing was changed.', metadata: { notApplied: true } };
          }
          const urGate = String(urArgs.milestoneId ?? '').trim();
          if (!urGate) {
            return { content: 'Error: milestoneId is required. Nothing was changed.', metadata: { notApplied: true } };
          }

          // The gate must exist IN THIS PROJECT: a readiness row pointing at
          // another project's gate is a cross-project leak, and the FK would
          // happily accept any real gate id.
          let urGateName = '';
          try {
            const gates = (await ipc.coordination.milestone.list(urProjectId)) || [];
            const found = (gates as any[]).find((g: any) => String(g.id) === urGate);
            if (!found) {
              return {
                content:
                  `No coordination gate with id ${urGate} exists in this project. ` +
                  'Use list_coordination to see this project\'s gates. Nothing was changed.',
                metadata: { notApplied: true, outcomeCode: 'TARGET_NOT_FOUND' },
              };
            }
            urGateName = String(found.name ?? '');
          } catch (error) {
            return {
              content: `The coordination gates could not be read (${error instanceof Error ? error.message : String(error)}). Nothing was changed.`,
              metadata: { isError: true, notApplied: true, outcomeCode: 'TOOL_EXECUTION_FAILED' },
            };
          }

          // Status: the backend's vocabulary, or a refusal. Never coerced to the
          // Rust default — that would write a status the user did not choose.
          let urStatus: string | undefined;
          if (urArgs.status !== undefined && urArgs.status !== null && String(urArgs.status).trim() !== '') {
            const resolvedStatus = resolveStatus(String(urArgs.status), READINESS_STATUSES);
            if (!resolvedStatus) {
              return statusRefusal(String(urArgs.status), READINESS_STATUSES, 'coordination readiness');
            }
            urStatus = resolvedStatus;
          }

          // Percent: a real number 0-100. A readiness of "somewhere" is not a
          // value, and one outside the scale corrupts the heatmap.
          let urPercent: number | undefined;
          if (urArgs.percent !== undefined && urArgs.percent !== null && String(urArgs.percent).trim() !== '') {
            const n = Number(urArgs.percent);
            if (!Number.isFinite(n) || n < 0 || n > 100) {
              return {
                content: `"${urArgs.percent}" is not a readiness percentage. Use a number from 0 to 100. Nothing was changed.`,
                metadata: { notApplied: true, outcomeCode: 'INVALID_VALUE' },
              };
            }
            urPercent = n;
          }

          const urBlockers = urArgs.blockers === undefined ? undefined : String(urArgs.blockers);
          const urDate = String(urArgs.recordedDate ?? '').trim() || toIsoDate(new Date());
          if (!parseIsoDay(urDate)) {
            return {
              content: `"${urDate}" is not a valid date (YYYY-MM-DD). Nothing was changed.`,
              metadata: { notApplied: true, outcomeCode: 'INVALID_VALUE' },
            };
          }

          // Merge with the existing row for the same day so an omitted field
          // keeps its value (the Rust DO UPDATE would otherwise write defaults).
          let urExisting: any = null;
          try {
            const existingRows = (await ipc.coordination.readiness.list(urProjectId)) || [];
            urExisting =
              (existingRows as any[]).find(
                (r: any) =>
                  String(r.disciplineLabel ?? '').trim().toLowerCase() === urDiscipline.toLowerCase() &&
                  String(r.milestoneId ?? '') === urGate &&
                  String(r.recordedDate ?? '') === urDate
              ) ?? null;
          } catch (error) {
            return {
              content: `The existing readiness record could not be read (${error instanceof Error ? error.message : String(error)}). Nothing was changed.`,
              metadata: { isError: true, notApplied: true, outcomeCode: 'TOOL_EXECUTION_FAILED' },
            };
          }

          const urBase =
            urArgs.baseUpdatedAt === undefined ? undefined : Number(urArgs.baseUpdatedAt);
          if (urBase !== undefined && Number.isFinite(urBase)) {
            if (!urExisting) {
              return {
                content:
                  'That readiness record no longer exists for this day, so the edit was not applied over a missing row. ' +
                  'Re-read with list_coordination_readiness. Nothing was changed.',
                metadata: { notApplied: true, outcomeCode: 'STALE_REVISION' },
              };
            }
            if (Number(urExisting.updatedAt) !== urBase) {
              return {
                content:
                  'That readiness record has changed since you read it, so your update would overwrite a newer value. ' +
                  'Re-read with list_coordination_readiness. Nothing was changed.',
                metadata: { notApplied: true, outcomeCode: 'STALE_REVISION' },
              };
            }
          }

          const urNextPercent = urPercent !== undefined ? urPercent : Number(urExisting?.percent ?? NaN);
          const urNextStatus = urStatus !== undefined ? urStatus : String(urExisting?.status ?? '').trim();
          const urNextBlockers = urBlockers !== undefined ? urBlockers : String(urExisting?.blockers ?? '');

          if (urNextPercent === undefined || !Number.isFinite(urNextPercent)) {
            return {
              content:
                'Error: percent is required when no readiness row exists for that discipline/gate/day — I will not invent one. ' +
                'Nothing was changed.',
              metadata: { notApplied: true, outcomeCode: 'INVALID_VALUE' },
            };
          }
          if (!urNextStatus) {
            return {
              content:
                'Error: status is required when no readiness row exists for that discipline/gate/day. ' +
                `Valid values: ${READINESS_STATUSES.join(', ')}. Nothing was changed.`,
              metadata: { notApplied: true, outcomeCode: 'INVALID_VALUE' },
            };
          }

          // A no-op is not an update. Reporting it as applied would let a later
          // turn claim a change that did not happen.
          if (urExisting) {
            const same =
              Number(urExisting.percent) === urNextPercent &&
              String(urExisting.status ?? '') === urNextStatus &&
              String(urExisting.blockers ?? '') === urNextBlockers;
            if (same) {
              return {
                content:
                  `Readiness for ${urDiscipline} @ ${urGateName || urGate} on ${urDate} is already ` +
                  `${urNextPercent}% [${urNextStatus}]${urNextBlockers ? ` with those blockers` : ''}. ` +
                  'Nothing was changed.',
                metadata: {
                  notApplied: true,
                  outcomeCode: 'NO_OP',
                  coordinationReadinessId: urExisting.id,
                  projectId: urProjectId,
                },
              };
            }
          }

          let upserted: any;
          try {
            upserted = await ipc.coordination.readiness.upsert({
              projectId: urProjectId,
              disciplineLabel: urDiscipline,
              milestoneId: urGate,
              percent: urNextPercent,
              status: urNextStatus,
              blockers: urNextBlockers,
              recordedDate: urDate,
            });
          } catch (error) {
            return {
              content: `The readiness record could not be saved (${error instanceof Error ? error.message : String(error)}). Nothing was changed.`,
              metadata: { isError: true, notApplied: true, outcomeCode: 'TOOL_EXECUTION_FAILED' },
            };
          }

          // READ BACK from the backend, not from the request: the upsert returns
          // the persisted row, and every field must match what we asked for.
          const readBack = upserted ?? null;
          const verified =
            !!readBack &&
            String(readBack.projectId) === urProjectId &&
            String(readBack.disciplineLabel ?? '') === urDiscipline &&
            String(readBack.milestoneId ?? '') === urGate &&
            String(readBack.recordedDate ?? '') === urDate &&
            Number(readBack.percent) === urNextPercent &&
            String(readBack.status ?? '') === urNextStatus &&
            String(readBack.blockers ?? '') === urNextBlockers;
          if (!verified) {
            return {
              content:
                'The readiness record was sent but the read-back does not match what was requested. ' +
                'Treat it as NOT applied and read the readiness list. Nothing is being reported as changed.',
              metadata: { isError: true, notApplied: true, outcomeCode: 'READBACK_MISMATCH' },
            };
          }

          emitDataChanged({ type: 'coordination', action: 'update', id: readBack.id, projectId: urProjectId });
          return {
            content:
              `Recorded readiness for ${urDiscipline} @ ${urGateName || urGate} on ${urDate}: ` +
              `${Number(readBack.percent)}% [${readBack.status}]${readBack.blockers ? ` — blockers: ${readBack.blockers}` : ''} ` +
              `(ID: ${readBack.id}). Verified by reading the persisted row back.`,
            metadata: {
              coordinationReadinessId: readBack.id,
              projectId: urProjectId,
              previousState: urExisting
                ? { id: urExisting.id, percent: urExisting.percent, status: urExisting.status, blockers: urExisting.blockers }
                : undefined,
            },
          };
        }
        case 'list_coordination': {
          const { projectId: lcProjId } = toolCall.args;
          const ifaces = (await ipc.coordination.interface.list(lcProjId ? { projectId: lcProjId } : undefined)) || [];
          if (ifaces.length === 0) return { content: 'No coordination interfaces found.' };
          recordListingTo('coordination interface', (ifaces as any[]).map((i: any) => ({ id: i.id, label: `${i.providerLabel}→${i.consumerLabel} ${i.title ?? ''}`, projectId: i.projectId })));
          const gates = (await ipc.coordination.milestone.list(lcProjId)) || [];
          const gateName = new Map((gates as any[]).map((g: any) => [g.id, g.name]));
          const lines = (ifaces as any[]).map((i: any) =>
            `- ${i.providerLabel} → ${i.consumerLabel}: ${i.title} [${i.status}]${i.milestoneId ? ` @ ${gateName.get(i.milestoneId) || '—'}` : ''} (ID: ${i.id})`);
          return { content: `Found ${ifaces.length} coordination interface(s) across ${gates.length} gate(s):\n${lines.join('\n')}` };
        }

        // ── TIME ENTRY TOOLS ────────────────────────────────────────────────────
        case 'list_time_entries': {
          const { projectId, taskId } = toolCall.args;
          if (!projectId) return { content: 'Error: Project ID is required.' };
          const params: any = { projectId };
          if (taskId) params.taskId = taskId;
          const entries = (await tauriAdapter.invoke<any>('time_entry:list', params)) || [];
          if (entries.length === 0) return { content: 'No time entries found.' };
          return {
            content:
              `Found ${entries.length} time entry/entries:\n` +
              entries
                .map(
                  (e: any) =>
                    `- ${e.description || 'No description'}: ${e.hours}h on ${e.date ? formatDate(e.date) : 'N/A'}${e.billable ? ' (billable)' : ''} (ID: ${e.id})`
                )
                .join('\n'),
          };
        }

        case 'create_time_entry': {
          const { taskId, description: teDesc, hours, date, billable } = toolCall.args;
          if (!hours) return { content: 'Error: Hours are required.' };
          if (!date) return { content: 'Error: Date is required.' };
          // Used to require a literal projectId with no name or active-project
          // fallback at all — every call without one hard-failed even when the
          // user was on the project's own page.
          const teProjRes = await resolveTargetProject(toolCall.args, context);
          if (teProjRes.kind !== 'resolved') return projectResolutionError(teProjRes);
          const teMessage = context?.rawUserMessage;
          // P2-2A/2B (v3.79.20 HIGH-2) — hours are canonical quantitative data.
          // A model may not fabricate them from a request that stated none.
          const teQty: Record<string, unknown> = { hours };
          dropModelInferredFields(teQty, { hours: 'quantity' }, teMessage);
          if (teQty.hours == null) {
            return {
              content: 'Error: how many hours? I will not invent them. Nothing was changed.',
              metadata: { notApplied: true },
            };
          }
          const entryData: any = { projectId: teProjRes.id, hours: Number(teQty.hours) };
          if (teDesc) entryData.description = teDesc;
          if (taskId) entryData.taskId = taskId;
          if (billable !== undefined) entryData.billable = billable;
          // Parse the date. A date the user did not give falls back to the
          // application's own "now", never the model's invented past/future date.
          const dateKept = shouldPersistModelDate(teMessage, date);
          const parsedDate = dateKept ? await parseNaturalLanguageDate(date, false) : undefined;
          entryData.date = parsedDate ?? Date.now();
          const entry = await tauriAdapter.invoke<any>('time_entry:create', entryData);
          if (!entry) return { content: 'Error: Failed to create time entry.' };
          emitDataChanged({ type: 'all', action: 'create', id: entry.id });
          return {
            content: `Successfully logged ${teQty.hours}h${teDesc ? ` for "${teDesc}"` : ''} (ID: ${entry.id})`,
          };
        }

        case 'update_time_entry': {
          const {
            id: teId,
            description: teUpdateDesc,
            hours: teUpdateHours,
            billable: teUpdateBillable,
          } = toolCall.args;
          if (!teId) return { content: 'Error: Time entry ID is required.' };
          const updateData: any = {};
          if (teUpdateDesc) updateData.description = teUpdateDesc;
          if (teUpdateHours) updateData.hours = Number(teUpdateHours);
          if (teUpdateBillable !== undefined) updateData.billable = teUpdateBillable;
          // P2-2A/2B (v3.79.20 HIGH-2) — CREATE/UPDATE symmetry for hours.
          dropModelInferredFields(updateData, { hours: 'quantity' }, context?.rawUserMessage);
          if (Object.keys(updateData).length === 0) {
            return { content: 'Nothing to change on that time entry. Nothing was changed.', metadata: { notApplied: true } };
          }
          const updated = await ipc.timeEntry.update(teId, updateData);
          if (!updated) return { content: `Error: Time entry with ID ${teId} not found.`, metadata: { notApplied: true } };
          emitDataChanged({ type: 'all', action: 'update', id: teId });
          return { content: `Successfully updated time entry (ID: ${teId})` };
        }

        case 'delete_time_entry':
          return this.runDelete(toolCall.name, toolCall.args, context);

        // ── WHATS NEXT / DAILY PLAN ─────────────────────────────────────────────
        case 'whats_next': {
          const today = new Date();
          const todayStr = formatDate(today);
          const todayISO = today.toISOString().split('T')[0];
          const weekEnd = new Date(today);
          weekEnd.setDate(weekEnd.getDate() + 7);

          // Gather cross-project data
          const allProjects = (await tauriAdapter.invoke<Project[]>('project:list', undefined)) || [];
          // "Today's Plan" is written to one of these, so a Frozen or Closed
          // project must never be chosen — `status === 'active'` alone would
          // have selected one.
          const activeProjects = manageableProjects(allProjects);
          // A plan is PROACTIVE: a frozen or closed project's work is not on it.
          const allTasks = rowsOnLiveProjects((await tauriAdapter.invoke<any>('task:list', {})) || [], (t: any) => t.projectId, allProjects);
          const todayEvents = rowsOnLiveProjects(
            (await tauriAdapter.invoke<any>('event:list', {
              startDate: today.setHours(0, 0, 0, 0),
              endDate: weekEnd.getTime(),
            })) || [],
            (e: any) => e.projectId,
            allProjects,
          );

          const now = Date.now();
          const overdueTasks = allTasks.filter(
            (t: any) => isOpenTask(t) && t.dueDate && t.dueDate < now
          );
          const dueTodayTasks = allTasks.filter((t: any) => {
            if (!isOpenTask(t) || !t.dueDate) return false;
            const d = new Date(t.dueDate);
            return d.toISOString().split('T')[0] === todayISO;
          });
          const inProgressTasks = allTasks.filter((t: any) => t.status === 'in-progress');

          const planContent = [
            `# Today's Plan — ${todayStr}`,
            '',
            overdueTasks.length > 0
              ? `## ⚠ Overdue (${overdueTasks.length})\n${overdueTasks.slice(0, 5).map((t: any) => `- [ ] ${t.title}${t.dueDate ? ` *(was due ${formatDate(t.dueDate)})* ` : ''}`).join('\n')}`
              : '',
            dueTodayTasks.length > 0
              ? `## Today's Tasks (${dueTodayTasks.length})\n${dueTodayTasks.map((t: any) => `- [ ] ${t.title}`).join('\n')}`
              : '',
            inProgressTasks.length > 0
              ? `## In Progress (${inProgressTasks.length})\n${inProgressTasks.slice(0, 5).map((t: any) => `- ${t.title}`).join('\n')}`
              : '',
            todayEvents.length > 0
              ? `## This Week's Events (${todayEvents.length})\n${todayEvents.slice(0, 5).map((e: any) => `- ${e.title}${e.startDate ? ` — ${formatDate(e.startDate)}` : ''}`).join('\n')}`
              : '',
            activeProjects.length > 0
              ? `## Active Projects\n${activeProjects.map((p: any) => `- ${p.name}`).join('\n')}`
              : '',
          ].filter(Boolean).join('\n\n');

          // B2 project isolation — this handler used to CREATE OR UPDATE a
          // "Today's Plan" note in `activeProjects[0]`, i.e. an arbitrary
          // project chosen by list order, while the tool was classified as a
          // pure read by `isWriteOperationName`. In a project-scoped cloud turn
          // that is an undeclared cross-project mutation, and in a portfolio
          // turn it is a write no one authorized.
          //
          // The plan is a READ: it computes and returns today's action list.
          // Persisting it is a separate, explicit write (`create_note` /
          // `update_note`) with its own mutation authority, lifecycle gate and
          // envelope. Removing the implicit write makes the classification
          // true and removes the cross-project mutation path entirely. The
          // wider read/write classification issue is recorded for the
          // architecture audit; this handler is no longer part of it.
          return { content: planContent };
        }

        // ── TRANSMITTAL REGISTER (schema v18 — proper table) ───────────────────
        case 'create_transmittal': {
          const { title, refNo, revision, type: txType, sentTo, sentDate, status, description, drawings: txDrawings, linkedRfiId: txLinkedRfi } = toolCall.args;
          if (!title) return { content: 'Error: title is required.' };
          // This handler used to proceed with `projectId: undefined` when
          // resolution failed — no error, no refusal, a transmittal silently
          // created with no project at all. Every other register hard-fails
          // here; this one must too.
          const txProjRes = await resolveTargetProject(toolCall.args, context);
          if (txProjRes.kind !== 'resolved') return projectResolutionError(txProjRes);
          const resolvedProjectId = txProjRes.id;
          const drawingsArr = Array.isArray(txDrawings) ? txDrawings : [];
          // P2-2A/2B — an invented status, recipient or sent date on a create is
          // dropped; the register's own `draft` default applies.
          const txFields: Record<string, unknown> = { status, sentTo, sentDate };
          dropModelInferredFields(
            txFields,
            { status: 'status', sentTo: 'person', sentDate: 'date' },
            context?.rawUserMessage,
            { status: ['draft'] }
          );
          const tx = await tauriAdapter.invoke<any>('transmittal:create', {
            data: {
              title,
              description: description || '',
              projectId: resolvedProjectId,
              refNo: refNo || '',
              revision: revision || 'Rev A',
              type: txType || 'other',
              sentTo: (txFields.sentTo as string) || '',
              sentDate: txFields.sentDate ? new Date(txFields.sentDate as string).getTime() : null,
              status: (txFields.status as string) || 'draft',
              drawings: JSON.stringify(drawingsArr),
              linkedRfiId: txLinkedRfi || null,
            },
          });
          if (!tx) {
            return { content: `Error: Failed to save transmittal "${title}" — transmittal:create returned null.` };
          }
          emitDataChanged({ type: 'transmittal', action: 'create', id: tx.id });
          recordCreatedTo('transmittal', tx.id, title);
          if (context?.aiSource) recordAiCreation('transmittal', tx.id, title, context.aiSource);
          const drawingCount = drawingsArr.length;
          return { content: `Created transmittal "${title}" (${refNo || 'no ref'}, ${status || 'draft'})${drawingCount > 0 ? ` with ${drawingCount} drawing(s)` : ''}.` };
        }

        case 'update_transmittal': {
          const { status: txStatus, sentDate: txSentDate, drawings: txUpdDrawings, linkedRfiId: txUpdRfi, ...txRest } = toolCall.args;
          const txTarget = await resolveRegisterTarget({
            channel: 'transmittal:list',
            entityLabel: 'transmittal',
            args: toolCall.args,
            lookupKeys: ['refNo', 'transmittalNo'],
            labelOf: (t) => registerLabel(t.refNo, t.title),
            context,
            kind: 'transmittal',
          });
          if (!txTarget.ok)
            return {
              content: txTarget.message,
              metadata: { notApplied: true, ...targetResolutionMeta(txTarget.resolution) },
            };
          const txId = txTarget.id;
          const updates: Record<string, any> = {};
          // `superseded` and `cancelled` were unreachable to Atlas until the
          // schema derived its enum from the register vocabulary.
          if (txStatus) {
            const resolved = normalizeTransmittalStatus(txStatus);
            if (!resolved) return statusRefusal(String(txStatus), TRANSMITTAL_STATUSES, 'transmittal');
            updates.status = resolved;
          }
          if (txSentDate) updates.sentDate = new Date(txSentDate).getTime();
          if (txRest.sentTo) updates.sentTo = txRest.sentTo;
          if (txRest.revision) updates.revision = txRest.revision;
          // A title used to FIND the row must not also be applied as a rename.
          if (txRest.title && !txTarget.usedTitleAsLookup) updates.title = txRest.title;
          if (Array.isArray(txUpdDrawings)) updates.drawings = JSON.stringify(txUpdDrawings);
          if (txUpdRfi !== undefined) updates.linkedRfiId = txUpdRfi || null;
          // P2-2A/2B (1B) — status, recipient and sent date are canonical; the
          // model may not invent a change to one on an update. Title/revision are
          // explicit renames the model was told to make.
          dropModelInferredFields(
            updates,
            { status: 'status', sentTo: 'person', sentDate: 'date' },
            context?.rawUserMessage
          );
          // An update that changes nothing is not an action — same rule as
          // update_task. The resolved row is already in hand, so this costs
          // nothing and stops a pointless write, a spurious data-changed event
          // and a false success in the action log.
          const noop = diffUpdate(txTarget.row, updates, registerLabel(txTarget.row?.refNo, txTarget.row?.title));
          if (noop.isNoOp) return { content: noop.message, metadata: { notApplied: true } };
          const txRes = await tauriAdapter.invoke<any>('transmittal:update', { id: txId, data: updates });
          emitDataChanged({ type: 'transmittal', action: 'update', id: txId });
          return {
            content: `Updated transmittal ${registerLabel(txRes?.refNo, txRes?.title)}${
              txStatus ? ` → ${txRes?.status ?? txStatus}` : ''
            }.`,
          };
        }



        // ── AI OPERATIONS / UNDO TOOLS ──────────────────────────────────────────

        case 'resolve_entity': {
          const { reference, entityType, projectId } = toolCall.args;
          if (!reference) return { content: 'Error: Reference is required.' };
          if (!entityType) return { content: 'Error: Entity type is required.' };
          const resolved = await entityResolver.resolve(reference, entityType, {
            sessionId: context?.sessionId,
            projectId,
          });
          if (!resolved) {
            return {
              content: `Could not resolve "${reference}" as a ${entityType}. Please provide a more specific name or the exact ID.`,
            };
          }
          const confidenceLabel =
            resolved.confidence >= 0.9 ? 'high' : resolved.confidence >= 0.7 ? 'medium' : 'low';
          if (resolved.confidence < 0.7) {
            return {
              content: `Found a possible match for "${reference}": "${resolved.name}" (ID: ${resolved.id}) — but confidence is ${confidenceLabel} (${(resolved.confidence * 100).toFixed(0)}%). Please verify this is correct before proceeding.`,
            };
          }
          return {
            content: `Resolved "${reference}" → "${resolved.name}" (ID: ${resolved.id}, confidence: ${confidenceLabel})`,
          };
        }

        case 'what_did_i_do': {
          const { entityType, limit = 10 } = toolCall.args;
          const sessionId = context?.sessionId || 'unknown';
          const ops = await tauriAdapter.invoke<any[]>('ai:opLogList', {
            sessionId,
            limit: Math.min(limit, 50),
          });
          if (!ops || ops.length === 0) {
            return { content: 'No AI actions recorded in this conversation yet.' };
          }
          // Filter by entity type if specified
          const filtered = entityType ? ops.filter((op: any) => op.entityType === entityType) : ops;
          if (filtered.length === 0) {
            return { content: `No AI actions found for entity type "${entityType}".` };
          }
          const lines = filtered.map((op: any) => {
            const time = formatTime(new Date(op.ts));
            const undoneTag = op.undone ? ' [UNDONE]' : '';
            const entityInfo = op.entityId ? ` (ID: ${op.entityId.substring(0, 8)}...)` : '';
            return `- [#${op.id}] ${op.ts ? time + ' ' : ''}${op.action} ${op.entityType || ''}${entityInfo} via ${op.toolName}${undoneTag}`;
          });
          return {
            content: `Recent AI actions:\n${lines.join('\n')}`,
            metadata: { operations: filtered },
          };
        }

        case 'undo_last': {
          const { entityType } = toolCall.args;
          const sessionId = context?.sessionId || 'unknown';
          const ops = await tauriAdapter.invoke<any[]>('ai:opLogGetRecent', {
            sessionId,
            entityType: entityType || undefined,
            limit: 1,
          });
          if (!ops || ops.length === 0) {
            return { content: 'No AI actions found to undo in this conversation.' };
          }
          const op = ops[0];
          if (op.undone) {
            return { content: `Operation #${op.id} was already undone.` };
          }
          // Execute the undo
          return await this.executeUndo(op);
        }

        case 'undo_operation': {
          const { operationId } = toolCall.args;
          if (!operationId) return { content: 'Error: Operation ID is required.' };
          // Get the operation
          const sessionId = context?.sessionId || 'unknown';
          const allOps = await tauriAdapter.invoke<any[]>('ai:opLogList', {
            sessionId,
            limit: 100,
          });
          const op = allOps?.find((o: any) => o.id === operationId);
          if (!op) return { content: `Operation #${operationId} not found in this conversation.` };
          if (op.undone) return { content: `Operation #${operationId} was already undone.` };
          // Execute the undo
          return await this.executeUndo(op);
        }

        // ── Project Folder / System File Operations ──────────────────────────
        case 'folder_list': {
          const { path } = toolCall.args;
          // If no path, try to get the attached folder from the current project context
          let dirPath = path;
          let rootFolder: string | undefined;
          const folderProjectId = folderContextProjectId(context);
          if (!dirPath && folderProjectId) {
            const projects = await tauriAdapter.invoke<any[]>('project:list', undefined);
            const proj = (projects || []).find((p: any) => p.id === folderProjectId);
            if (proj?.metadata?.attachedFolder) {
              dirPath = proj.metadata.attachedFolder;
              rootFolder = proj.metadata.attachedFolder;
            }
          } else if (dirPath && folderProjectId) {
            // Resolve root_folder for sandboxing even when path is explicit
            const projects = await tauriAdapter.invoke<any[]>('project:list', undefined);
            const proj = (projects || []).find((p: any) => p.id === folderProjectId);
            if (proj?.metadata?.attachedFolder) {
              rootFolder = proj.metadata.attachedFolder;
            }
          }
          if (!dirPath) {
            return { content: 'No folder path provided and no project folder attached. Use the Folder tab in a project to attach a folder first.' };
          }
          try {
            const result = await tauriAdapter.invoke<{ entries: any[]; warning?: string }>('system_fs_list', { path: dirPath, rootFolder: rootFolder || null });
            const entries = result?.entries || [];
            if (!entries || entries.length === 0) {
              const warning = result?.warning ? `\n\n${result.warning}` : '';
              return { content: `Folder "${dirPath}" is empty.${warning}` };
            }
            const lines = entries.map((e: any) => {
              const size = e.type === 'file' ? ` (${e.size < 1024 ? `${e.size} B` : `${(e.size / 1024).toFixed(1)} KB`})` : '/';
              return `${e.type === 'directory' ? '📁' : '📄'} ${e.name}${size}`;
            });
            const warning = result?.warning ? `\n\n${result.warning}` : '';
            return { content: `Contents of "${dirPath}" (${entries.length} items):\n${lines.join('\n')}${warning}` };
          } catch (err: any) {
            return { content: `Failed to list folder: ${err.message || err}` };
          }
        }

        case 'folder_read_file': {
          const { path } = toolCall.args;
          if (!path) return { content: 'Error: File path is required.' };
          // Resolve root_folder for sandboxing
          let rootFolder: string | undefined;
          const folderProjectId = folderContextProjectId(context);
          if (folderProjectId) {
            try {
              const projects = await tauriAdapter.invoke<any[]>('project:list', undefined);
              const proj = (projects || []).find((p: any) => p.id === folderProjectId);
              if (proj?.metadata?.attachedFolder) {
                rootFolder = proj.metadata.attachedFolder;
              }
            } catch { /* best-effort: a failed cache write must not break the tool call */ }
          }
          // No attached folder means no sandbox, so the Rust side refuses — say
          // so HERE, once, with the reason and the remedy. Passing `null` down
          // used to hand the whole filesystem to a model-chosen path; now it
          // would fail anyway, and a model told only "Failed to read file" would
          // retry with a different path instead of asking for the folder.
          if (!rootFolder) {
            return {
              content:
                'No folder is attached to this project, so I cannot read files for it. ' +
                'Attach a project folder first (Project → Brief → project folder). Nothing was changed.',
              metadata: { notApplied: true },
            };
          }
          try {
            const result = await tauriAdapter.invoke<{ content: string; warning?: string }>('system_fs_read_text', { path, rootFolder: rootFolder || null });
            const text = result?.content ?? '';
            const maxLen = 10000;
            const truncated = text.length > maxLen;
            const displayText = truncated ? text.substring(0, maxLen) + '\n... (truncated)' : text;
            const warning = result?.warning ? `\n\n${result.warning}` : '';
            return { content: `File: ${path}\n\`\`\`\n${displayText}\n\`\`\`${warning}` };
          } catch (err: any) {
            // Fallback to binary read for non-text files
            try {
              const result = await tauriAdapter.invoke<{ data: number[]; warning?: string }>('system_fs_read', { path, rootFolder: rootFolder || null });
              const byteData = result?.data || [];
              const text = new TextDecoder().decode(new Uint8Array(byteData));
              const maxLen = 10000;
              const truncated = text.length > maxLen;
              const displayText = truncated ? text.substring(0, maxLen) + '\n... (truncated)' : text;
              const warning = result?.warning ? `\n\n${result.warning}` : '';
              return { content: `File: ${path}\n\`\`\`\n${displayText}\n\`\`\`${warning}` };
            } catch (err2: any) {
              return { content: `Failed to read file "${path}": ${err2.message || err2}` };
            }
          }
        }

        case 'folder_write_file': {
          const { path, content: fileContent } = toolCall.args;
          if (!path) return { content: 'Error: File path is required.' };
          if (fileContent === undefined || fileContent === null) {
            return { content: 'Error: File content is required.' };
          }
          // Resolve root_folder for sandboxing
          let rootFolder: string | undefined;
          const folderProjectId = folderContextProjectId(context);
          if (folderProjectId) {
            try {
              const projects = await tauriAdapter.invoke<any[]>('project:list', undefined);
              const proj = (projects || []).find((p: any) => p.id === folderProjectId);
              if (proj?.metadata?.attachedFolder) {                rootFolder = proj.metadata.attachedFolder;
              }
            } catch { /* best-effort: a failed cache write must not break the tool call */ }
          }
          try {
            const result = await tauriAdapter.invoke<{ warning?: string }>('system_fs_write_text', { path, content: String(fileContent), rootFolder: rootFolder || null });
            emitDataChanged({ type: 'folder', action: 'write', id: path });
            const warning = result?.warning ? `\n\n${result.warning}` : '';
            return { content: `Successfully wrote to "${path}".${warning}` };
          } catch (err: any) {
            return { content: `Failed to write file "${path}": ${err.message || err}` };
          }
        }

        case 'folder_create_directory': {
          const { path } = toolCall.args;
          if (!path) return { content: 'Error: Directory path is required.' };
          // Resolve root_folder for sandboxing
          let rootFolder: string | undefined;
          const folderProjectId = folderContextProjectId(context);
          if (folderProjectId) {
            try {
              const projects = await tauriAdapter.invoke<any[]>('project:list', undefined);
              const proj = (projects || []).find((p: any) => p.id === folderProjectId);
              if (proj?.metadata?.attachedFolder) {
                rootFolder = proj.metadata.attachedFolder;
              }
            } catch { /* best-effort: a failed cache write must not break the tool call */ }
          }
          try {
            const result = await tauriAdapter.invoke<{ warning?: string }>('system_fs_mkdir', { path, rootFolder: rootFolder || null });
            const warning = result?.warning ? `\n\n${result.warning}` : '';
            return { content: `Successfully created directory "${path}".${warning}` };
          } catch (err: any) {
            return { content: `Failed to create directory "${path}": ${err.message || err}` };
          }
        }

        case 'folder_delete': {
          const { path } = toolCall.args;
          if (!path) return { content: 'Error: Path is required.' };
          // Resolve root_folder for sandboxing
          let rootFolder: string | undefined;
          let lookup: 'unresolved' | 'found-project' | 'lookup-failed' = 'unresolved';
          const folderProjectId = folderContextProjectId(context);
          if (folderProjectId) {
            try {
              const projects = await tauriAdapter.invoke<any[]>('project:list', undefined);
              const proj = (projects || []).find((p: any) => p.id === folderProjectId);
              if (proj) lookup = 'found-project';
              if (proj?.metadata?.attachedFolder) {
                rootFolder = proj.metadata.attachedFolder;
              }
            } catch { lookup = 'lookup-failed'; }
          }
          if (!rootFolder) {
            const why =
              !folderProjectId
                ? 'the execution carried no project'
                : lookup === 'lookup-failed'
                  ? `the project folder lookup failed for ${folderProjectId}`
                  : lookup === 'found-project'
                    ? `project ${folderProjectId} has no attached folder`
                    : `project ${folderProjectId} was not found`;
            return {
              content: `I cannot delete "${path}": ${why}. Nothing was changed.`,
              metadata: { notApplied: true },
            };
          }
          try {
            const result = await tauriAdapter.invoke<{ warning?: string }>('system_fs_delete', { path, rootFolder: rootFolder });
            emitDataChanged({ type: 'folder', action: 'delete', id: path });
            const warning = result?.warning ? `\n\n${result.warning}` : '';
            return { content: `Successfully deleted "${path}".${warning}` };
          } catch (err: any) {
            return { content: `Failed to delete "${path}": ${err.message || err}` };
          }
        }

        case 'folder_file_exists': {
          const { path } = toolCall.args;
          if (!path) return { content: 'Error: Path is required.' };
          // Resolve root_folder for sandboxing
          let rootFolder: string | undefined;
          const folderProjectId = folderContextProjectId(context);
          if (folderProjectId) {
            try {
              const projects = await tauriAdapter.invoke<any[]>('project:list', undefined);
              const proj = (projects || []).find((p: any) => p.id === folderProjectId);
              if (proj?.metadata?.attachedFolder) {
                rootFolder = proj.metadata.attachedFolder;
              }
            } catch { /* best-effort: a failed cache write must not break the tool call */ }
          }
          try {
            const result = await tauriAdapter.invoke<{ exists: boolean; isDirectory: boolean; size: number; warning?: string }>('system_fs_exists', { path, rootFolder: rootFolder || null });
            if (result?.exists) {
              const typeStr = result.isDirectory ? 'directory' : 'file';
              const sizeStr = result.isDirectory ? '' : ` (${result.size < 1024 ? `${result.size} B` : `${(result.size / 1024).toFixed(1)} KB`})`;
              const warning = result.warning ? `\n\n${result.warning}` : '';
              return { content: `"${path}" exists as a ${typeStr}${sizeStr}.${warning}` };
            } else {
              const warning = result?.warning ? `\n\n${result.warning}` : '';
              return { content: `"${path}" does not exist.${warning}` };
            }
          } catch (err: any) {
            return { content: `Failed to check path "${path}": ${err.message || err}` };
          }
        }

        default:
          // ── Create Project From Documents (orchestrated chain) ──────────────
          if (toolCall.name === 'create_project_from_documents') {
            try {
              const projectName = toolCall.args.name || 'New Project';
              const projectDesc = toolCall.args.description || '';
              const projectType = toolCall.args.type || 'general';
              const templateId = toolCall.args.templateId;
              const documentIds: string[] = toolCall.args.documentIds || [];
              // An existing notebook is LINKED, not copied. Creating a second
              // notebook and duplicating the documents into it was the old
              // behaviour, and it left the user with two libraries holding the
              // same files and no indication which one the project reads.
              const existingKbId: string | undefined =
                toolCall.args.knowledgeBaseId || context?.knowledgeBaseId;

              // Step 1: Create project
              const project = await tauriAdapter.invoke<any>('project:create', {
                name: projectName,
                description: projectDesc,
                type: projectType,
                status: 'active',
              });
              if (!project?.id) {
                return { content: 'Failed to create project.' };
              }
              if (context?.aiSource) recordAiCreation('project', project.id, project.name, context.aiSource);
              emitDataChanged({ type: 'project', action: 'create', id: project.id });

              // Step 2: Link the notebook the documents already live in, or make one.
              let notebook: any;
              if (existingKbId) {
                // There is no knowledgebase:get channel — look it up in the list,
                // as get_knowledge_base does. The name is only used for the reply.
                const allKbs =
                  (await tauriAdapter.invoke<any[]>('knowledgebase:list', undefined)) || [];
                notebook = allKbs.find((k: any) => k.id === existingKbId) || {
                  id: existingKbId,
                  name: 'Notebook',
                };
              } else {
                notebook = await tauriAdapter.invoke<any>('knowledgebase:create', {
                  name: `${projectName} Notebook`,
                  description: `Knowledge base for project: ${projectName}`,
                });
              }
              if (notebook?.id) {
                await tauriAdapter.invoke('project:linkKnowledgeBase', {
                  projectId: project.id,
                  knowledgeBaseId: notebook.id,
                });
              }

              // Step 3: Copy explicitly-named documents in — only when they came
              // from somewhere else. Documents already in the linked notebook are
              // read in place by the scaffold.
              if (documentIds.length > 0 && notebook?.id && !existingKbId) {
                for (const docId of documentIds) {
                  try {
                    // Get the document content from wherever it currently lives
                    const docContent = await tauriAdapter.invoke<any>('knowledgebase:getDocumentContent', docId);
                    if (docContent?.name && docContent?.content) {
                      await tauriAdapter.invoke('knowledgebase:addDocument', {
                        knowledgeBaseId: notebook.id,
                        name: docContent.name,
                        content: docContent.content,
                        type: docContent.type || 'text',
                      });
                    }
                  } catch {
                    // Non-fatal — document may not support copy
                  }
                }
              }

              // Step 4: Scaffold the project from documents in the linked KB
              const { createAndExtractSession } = await import('./scaffoldSessionService');
              const session = await createAndExtractSession(
                project.id,
                projectName,
                {
                  templateId,
                  projectType,
                  surface: context?.cloudConsentSurface ?? 'headless',
                  authorization: context?.cloudAuthorization ?? null,
                },
                (msg) => console.log('[ToolExecutor:CreateProjectFromDocs]', msg)
              );

              if (session.error) {
                return {
                  content:
                    `Project "${projectName}" created (ID: ${project.id}) with linked notebook, but scaffold extraction failed: ${session.error}\n\nYou can upload documents to the notebook and try scaffolding again.`,
                  metadata: { projectId: project.id, notebookId: notebook?.id, scaffoldFailed: true },
                };
              }

              const synthesis = session.synthesisResult?.synthesis;
              const phaseSummary = synthesis?.phases.map(
                (p: any) => `${p.name}: ${p.tasks.length} tasks, ${p.milestones.length} milestones`
              ).join('\n') || 'No phases extracted';

              return {
                content:
                  `✅ Project "${projectName}" created and scaffolded!\n\n` +
                  `**Project ID:** ${project.id}\n` +
                  `**Notebook:** ${notebook?.name || 'N/A'}\n` +
                  `**Documents processed:** ${synthesis ? 'from linked notebook' : '0'}\n` +
                  `**Items extracted:** ${synthesis?.allItems.length || 0}\n` +
                  `**Phases:** ${synthesis?.phases.length || 0}\n` +
                  `**Stakeholders:** ${synthesis?.unifiedStakeholders.length || 0}\n\n` +
                  `Phases:\n${phaseSummary}\n\n` +
                  `Session ID: ${session.id} — review and apply items in the Scaffold Review panel.`,
                metadata: {
                  projectId: project.id,
                  notebookId: notebook?.id,
                  sessionId: session.id,
                  synthesis,
                  isCreateProjectFromDocs: true,
                },
              };
            } catch (err: any) {
              return { content: `Failed to create project from documents: ${err.message || err}` };
            }
          }

          // ── Scaffold tools (Multi-Doc Synthesis Pipeline) ──────────────
          if (toolCall.name === 'scaffold_project_comprehensive') {
            try {
              const { createAndExtractSession } = await import('./scaffoldSessionService');
              const { getProjectDocuments } = await import('./multiDocSynthesisService');

              const projectId = toolCall.args.projectId;
              const projectName = toolCall.args.projectName || 'Project';
              const templateId = toolCall.args.templateId;

              // Check if project has documents
              const docs = await getProjectDocuments(projectId);
              if (docs.length === 0) {
                return { content: 'No documents found in project-linked knowledge bases or attached folder. Upload documents first, then try scaffolding again.' };
              }

              const session = await createAndExtractSession(
                projectId,
                projectName,
                {
                  templateId,
                  surface: context?.cloudConsentSurface ?? 'headless',
                  authorization: context?.cloudAuthorization ?? null,
                },
                (msg) => console.log('[ToolExecutor:Scaffold]', msg)
              );

              if (session.error) {
                return { content: `Scaffold extraction failed: ${session.error}` };
              }

              const synthesis = session.synthesisResult?.synthesis;
              const phaseSummary = synthesis?.phases.map(
                (p) => `${p.name}: ${p.tasks.length} tasks, ${p.milestones.length} milestones`
              ).join('\n') || 'No phases extracted';

              return {
                content:
                  `Scaffold extraction complete for "${projectName}":\n` +
                  `- Documents processed: ${docs.length}\n` +
                  `- Total items extracted: ${synthesis?.allItems.length || 0}\n` +
                  `- Phases: ${synthesis?.phases.length || 0}\n` +
                  `- Stakeholders identified: ${synthesis?.unifiedStakeholders.length || 0}\n` +
                  `- Date conflicts: ${synthesis?.conflictingDates.length || 0}\n\n` +
                  `Phases:\n${phaseSummary}\n\n` +
                  `Session ID: ${session.id} (status: ${session.status})\n` +
                  `Use the Scaffold Review UI to approve and apply these items.`,
                metadata: { sessionId: session.id, synthesis },
              };
            } catch (err: any) {
              return { content: `Failed to scaffold project: ${err.message || err}` };
            }
          }

          if (toolCall.name === 'refine_scaffold') {
            try {
              const { refineScaffoldSession, getSession } = await import('./scaffoldSessionService');

              const sessionId = toolCall.args.sessionId;
              const feedback = toolCall.args.feedback;

              const session = await getSession(sessionId);
              if (!session) {
                return { content: `Scaffold session ${sessionId} not found.` };
              }

              const newItems = await refineScaffoldSession(
                session,
                feedback,
                (msg) => console.log('[ToolExecutor:RefineScaffold]', msg)
              );

              return {
                content: `Refinement produced ${newItems.length} new/modified items. Review them in the Scaffold Review UI.`,
                metadata: { sessionId, newItems },
              };
            } catch (err: any) {
              return { content: `Failed to refine scaffold: ${err.message || err}` };
            }
          }

          // ── Autonomous Agent Tools ──────────────────────────────────────
          //
          // READ ONLY. The three management tools are refused even if a caller
          // reaches this handler directly: turning proactive monitoring on,
          // adding a goal or completing one is a HUMAN action owned by the
          // Dashboard/Settings, never by the model. Refusing here means a stale
          // prompt, a Telegram action block or any future second surface cannot
          // quietly regain the authority.
          if (
            toolCall.name === 'autonomous_add_goal' ||
            toolCall.name === 'autonomous_complete_goal' ||
            toolCall.name === 'autonomous_enable'
          ) {
            return {
              content:
                'Autonomous-agent management is human-only. Change proactive monitoring or goals in the Dashboard or Settings. Nothing was changed.',
              metadata: { notApplied: true },
            };
          }

          if (toolCall.name === 'autonomous_list_goals') {
            try {
              const { autonomousAgent } = await import('./autonomousAgent/AutonomousAgent');
              const goals = autonomousAgent.getGoals();
              const activeGoals = goals.filter((g: any) => g.status === 'active');
              if (activeGoals.length === 0) {
                return { content: 'No active goals. Goals are managed by the user in the Dashboard.' };
              }
              const list = activeGoals.map((g: any) => `- [${g.id}] ${g.description} (project: ${g.projectId})`).join('\n');
              return { content: `Active goals:\n${list}` };
            } catch (err: any) {
              return { content: `Failed to list goals: ${err.message || err}` };
            }
          }

          // Creative Studio tools — model generates content and routes to show_result
          // The model is expected to call show_result itself with the generated content.
          // If the model calls a generation tool directly without show_result, store the content.
          if ([
            'generate_mind_map', 'generate_executive_summary', 'generate_research_report',
            'generate_data_chart', 'generate_slide_deck', 'generate_infographic',
            'generate_data_table', 'generate_template',
          ].includes(toolCall.name)) {
            const genTitle = (toolCall.args as any).title || toolCall.name.replace(/_/g, ' ');
            const genContent = (toolCall.args as any).content || (toolCall.args as any).data || '';
            if (genContent) {
              useNotebookResultStore.getState().setResult(genTitle, genContent);
              return { content: '' };
            }
            return { content: `${genTitle}: Ready. The model will generate and display this content.` };
          }

          return { content: `Error: Tool ${toolCall.name} is not implemented.` };
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      console.error(`[ToolExecutor] ${context?.turnId ?? 'no-turn-id'} error executing ${toolCall.name}:`, msg);
      // Surface Rust backend error messages cleanly to the user. `metadata.isError`
      // is load-bearing, not decoration: this is the ONE catch-all for every tool
      // case (a rejected IPC call, a thrown TypeError, a DB constraint failure —
      // anything not already handled locally), and until now it relied ENTIRELY
      // on `wasApplied()`'s text-prefix fallback matching the literal word
      // "Failed" this template starts with. That happened to work, but nothing
      // enforced it: reword this one string and an uncaught Rust/DB failure would
      // silently read as a successful mutation to wasApplied()/claimCheck's
      // appliedTools and the autonomous action log alike. A structural flag on
      // the one branch that exists specifically to catch "something went wrong
      // in a way no case anticipated" must not depend on wording.
      return {
        content: `Failed to ${toolCall.name.replace(/_/g, ' ')}: ${msg}`,
        metadata: { notApplied: true, isError: true },
      };
    }
  }

  /**
   * Execute a chain of tool calls with automatic ID tracking
   * Used for multi-step commands like "create a project and add a task"
   */
  async executeChain(
    toolCalls: ToolCall[],
    initiatingContext?: ExecutionContext
  ): Promise<ToolResult[]> {
    // v3.79.23 checkpoint 2b-1 — a chain INHERITS the authority of the trusted
    // operation that initiated it; it never mints its own deterministic/system
    // authority. A chain started by a chat turn carries that turn's chat
    // authority; with NO initiating context (or one without authority) every
    // WRITE step fails closed at the mutation-authority gate. This method has no
    // production caller today — the rule is here so the next one cannot
    // reintroduce a permissive default.
    const context: ExecutionContext = initiatingContext ? { ...initiatingContext } : {};
    const results: ToolResult[] = [];

    for (const toolCall of toolCalls) {
      const result = await this.execute(toolCall, context);
      results.push(result);

      // Update context with created IDs for chaining
      if (toolCall.name === 'create_project' && result.content.includes('ID:')) {
        const match = result.content.match(/ID:\s*([a-zA-Z0-9-]+)/);
        if (match && match[1]) {
          context.lastCreatedProjectId = match[1];
          context.createdProjectThisTurnId = match[1];
          console.log(`[ToolExecutor] Chain: Captured project ID ${match[1]}`);
        }
      }

      if (toolCall.name === 'create_task' && result.content.includes('ID:')) {
        const match = result.content.match(/ID:\s*([a-zA-Z0-9-]+)/);
        if (match && match[1]) {
          context.lastCreatedTaskId = match[1];
          console.log(`[ToolExecutor] Chain: Captured task ID ${match[1]}`);
        }
      }

      if (toolCall.name === 'create_event' && result.content.includes('ID:')) {
        const match = result.content.match(/ID:\s*([a-zA-Z0-9-]+)/);
        if (match && match[1]) {
          context.lastCreatedEventId = match[1];
          console.log(`[ToolExecutor] Chain: Captured event ID ${match[1]}`);
        }
      }

      if (toolCall.name === 'create_note' && result.content.includes('ID:')) {
        const match = result.content.match(/ID:\s*([a-zA-Z0-9-]+)/);
        if (match && match[1]) {
          context.lastCreatedNoteId = match[1];
          console.log(`[ToolExecutor] Chain: Captured note ID ${match[1]}`);
        }
      }
    }

    return results;
  }

  /**
   * Log an AI operation to the operations log for undo tracking.
   *
   * Called after every tool execution, but only a write that APPLIED is
   * recorded: a refused write changed nothing, and an operation row is what
   * gives the Actions panel its "Undo" affordance. Logging a refusal put a
   * "task updated" row (and an Undo button restoring a state the row already
   * held) in the user's action history.
   *
   * `ai_op_log_append` is a plain `#[tauri::command]`, and Tauri renames every
   * multi-word Rust parameter to camelCase by default. Sending the Rust names
   * (`session_id`, `tool_name`, …) failed with `missing required key sessionId`
   * and the fire-and-forget catch below turned that into a console line, so no
   * chat-driven operation was ever persisted. The reader in AiActionsPanel has
   * used camelCase since the same defect was found on the list call.
   */
  async logOperation(params: {
    sessionId: string;
    toolName: string;
    entityType?: string;
    entityId?: string;
    action: string;
    args: Record<string, any>;
    result?: string;
    undoData?: Record<string, any>;
    metadata?: Record<string, unknown>;
  }): Promise<void> {
    // `wasApplied` is the ONE decision about whether a write happened. It is
    // asked on the FULL result text (truncation happens below, after the
    // decision) so a resolver refusal is never mistaken for a short success.
    if (!wasApplied(params.result ?? '', params.metadata)) return;
    try {
      await tauriAdapter.invoke('ai:opLogAppend', {
        sessionId: params.sessionId,
        toolName: params.toolName,
        entityType: params.entityType || null,
        entityId: params.entityId || null,
        action: params.action,
        argsJson: JSON.stringify(params.args),
        resultJson: params.result ? params.result.substring(0, 500) : null,
        undoData: params.undoData ? JSON.stringify(params.undoData) : null,
      });
    } catch (e) {
      // Fire-and-forget must not block the response, but a log failure is the
      // reason the Actions panel can be empty after a real write — it belongs
      // in the in-app log, not only a console nobody opens.
      appWarn('[ToolExecutor]', 'Failed to log AI operation', {
        toolName: params.toolName,
        error: e instanceof Error ? e.message : String(e),
      });
    }
  }

  /**
   * The ONE persistence path for a validated task BATCH (2026-11-06).
   *
   * Both producers use it:
   *   • `create_tasks` — the user named the tasks in their own message;
   *   • `apply_workflow_proposals` — the user approved a reviewed task plan.
   *
   * The renderer validates every item BEFORE the native call (title/owner/date
   * provenance, owner ambiguity, duplicates, vocabulary), re-checks the project
   * lifecycle at apply time, and the Rust transaction re-checks the project and
   * writes all rows atomically. A replay of the same batch id returns the rows
   * it already created, so a retry or restart never duplicates a task.
   *
   * The summary is computed from what the database RETURNED, never from the
   * request: "Created N" is only said for N rows the batch created.
   */
  private async applyTaskBatch(params: {
    projectId: string;
    rawTasks: unknown[];
    mode: 'direct' | 'approved';
    userMessage?: string;
    context?: any;
    workingSet?: any;
  }): Promise<{
    content: string;
    metadata: Record<string, unknown>;
    applied: boolean;
    outcomes: Array<{
      index: number;
      status: 'created' | 'already_exists' | 'blocked';
      task?: any;
      existingId?: string;
      code?: string;
      message?: string;
    }>;
    batchId: string;
    created: any[];
  }> {
    const outcomes: Array<{
      index: number;
      status: 'created' | 'already_exists' | 'blocked';
      task?: any;
      existingId?: string;
      code?: string;
      message?: string;
    }> = [];

    const lifecycleBlock = await blockMutationForProjectId(params.projectId);
    if (lifecycleBlock) {
      return {
        content: lifecycleBlock.content,
        metadata: { ...(lifecycleBlock.metadata ?? {}), notApplied: true },
        applied: false,
        outcomes,
        batchId: '',
        created: [],
      };
    }

    // A failed read cannot prove the absence of a duplicate. Fail closed.
    let existingTasks: any[] = [];
    try {
      existingTasks = await tauriAdapter.invoke<any[]>('task:list', { projectId: params.projectId });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      return {
        content: `I could not read this project's tasks, so the batch was not created: ${msg}. Nothing was changed.`,
        metadata: { notApplied: true },
        applied: false,
        outcomes,
        batchId: '',
        created: [],
      };
    }

    // Contacts are optional evidence for OWNER AMBIGUITY. A failed read means we
    // cannot prove a name is ambiguous; the owner is still bound to the user's
    // own words (direct) or to the approved plan.
    let contacts: any[] = [];
    try {
      // `contact_list` is global (it takes no project argument); the name match
      // is about PEOPLE, and the caller still binds every owner to the user's
      // words or to the approved plan.
      contacts = await tauriAdapter.invoke<any[]>('contact:list');
    } catch {
      contacts = [];
    }

    const validation = validateTaskBatch(params.rawTasks, {
      projectId: params.projectId,
      mode: params.mode,
      userMessage: params.userMessage,
      existingTasks,
      contacts,
      now: Date.now(),
    });

    for (const duplicate of validation.duplicates) {
      outcomes.push({
        index: duplicate.index,
        status: 'already_exists',
        existingId: duplicate.existingId,
        message: 'a task with this title, owner and due date already exists',
      });
    }
    for (const blocked of validation.blocked) {
      outcomes.push({
        index: blocked.index,
        status: 'blocked',
        code: blocked.code,
        message: blocked.message,
      });
    }

    const titleAt = (index: number): string => {
      const row = (params.rawTasks[index] ?? {}) as Record<string, unknown>;
      return String(row.title ?? '').trim() || `item ${index + 1}`;
    };
    const blockedLine = (): string =>
      outcomes
        .filter((o) => o.status === 'blocked')
        .map((o) => `${titleAt(o.index)} — ${o.message ?? 'not created'}`)
        .join(' | ');

    const refuseAll = (reason?: string): {
      content: string;
      metadata: Record<string, unknown>;
      applied: false;
      outcomes: typeof outcomes;
      batchId: '';
      created: [];
    } => {
      const blocked = outcomes.filter((o) => o.status === 'blocked').length;
      const existing = outcomes.filter((o) => o.status === 'already_exists').length;
      const parts: string[] = [];
      if (reason) parts.push(reason);
      if (existing > 0) {
        parts.push(
          `No new tasks were created — ${existing} already existed and ${existing === 1 ? 'was' : 'were'} not duplicated.`
        );
      }
      if (blocked > 0) parts.push(`${blocked} could not be created: ${blockedLine()}`);
      if (parts.length === 0) parts.push('No tasks were created.');
      parts.push('Nothing was changed.');
      return {
        content: parts.join(' '),
        metadata: {
          notApplied: true,
          taskBatch: {
            batchId: '',
            createdCount: 0,
            existingCount: existing,
            blockedCount: blocked,
            outcomes: outcomes.map((o) => ({
              index: o.index,
              status: o.status,
              id: o.task?.id ?? o.existingId,
              title: titleAt(o.index),
              code: o.code,
              message: o.message,
            })),
          },
        },
        applied: false,
        outcomes,
        batchId: '',
        created: [],
      };
    };

    if (validation.errors.length > 0) {
      return refuseAll(validation.errors[0].message);
    }
    if (validation.items.length === 0) {
      return refuseAll();
    }

    // Stable, content-derived identity: a retry, a resumed apply or a restart
    // presents the SAME id and the native transaction returns the rows it
    // already wrote instead of inserting them again.
    const identity = validation.items
      .map((item) => {
        // Dependencies are part of what was approved. A dependency-free batch
        // keeps its previous content id byte-for-byte (so an existing replay is
        // unchanged); a batch that carries them binds them into its identity.
        const depPart =
          item.dependencies?.length || item.dependencyIndexes?.length
            ? `|dep:${(item.dependencies ?? []).join(',')}|idx:${(item.dependencyIndexes ?? []).join(',')}`
            : '';
        return `${item.title}|${item.assignee ?? ''}|${item.dueDate ?? ''}|${item.priority}${depPart}`;
      })
      .join('\u0001');
    let hash = 0xcbf29ce484222325n;
    const prime = 0x100000001b3n;
    for (const byte of new TextEncoder().encode(`${params.projectId}\u0002${identity}`)) {
      hash ^= BigInt(byte);
      hash = (hash * prime) & 0xffffffffffffffffn;
    }
    const batchId = `task-batch:${hash.toString(16).padStart(16, '0')}`;

    let result: any;
    try {
      result = await tauriAdapter.invoke<any>('task:createBatch', {
        projectId: params.projectId,
        batchId,
        tasks: validation.items.map((item) => ({
          title: item.title,
          description: item.description,
          ...(item.assignee ? { assignee: item.assignee } : {}),
          ...(item.dueDate !== undefined ? { dueDate: item.dueDate } : {}),
          ...(item.startDate !== undefined ? { startDate: item.startDate } : {}),
          priority: item.priority,
          status: item.status,
          ...(item.estimatedHours !== undefined ? { estimatedHours: item.estimatedHours } : {}),
          // Part C (2026-11-07): a dependency the plan carried is part of what
          // was approved. `dependencies` are existing ids (the transaction
          // validates same-project); `dependencyIndexes` are resolved inside the
          // SAME atomic batch, so a dependency write can never half-apply.
          ...(item.dependencies?.length ? { dependencies: item.dependencies } : {}),
          ...(item.dependencyIndexes?.length ? { dependencyIndexes: item.dependencyIndexes } : {}),
        })),
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      return refuseAll(`The task batch was not created: ${msg}.`);
    }

    const createdRows: any[] = Array.isArray(result?.created) ? result.created : [];
    const existingRows: any[] = Array.isArray(result?.existing) ? result.existing : [];
    const replayed = result?.replayed === true;
    const persistedRows = replayed ? existingRows : createdRows;

    if (!replayed && persistedRows.length !== validation.items.length) {
      // The native transaction is all-or-nothing. A mismatch means the rows
      // were not returned as promised; report per item rather than claiming a
      // count the database did not confirm.
      validation.items.forEach((item) => {
        outcomes.push({
          index: item.index,
          status: 'blocked',
          code: 'NOT_PERSISTED',
          message: 'the task was not confirmed by the write',
        });
      });
      return refuseAll('The task batch could not be confirmed.');
    }

    validation.items.forEach((item, position) => {
      const task = persistedRows[position];
      if (!task?.id) {
        outcomes.push({
          index: item.index,
          status: 'blocked',
          code: 'NOT_PERSISTED',
          message: 'the task was not confirmed by the write',
        });
        return;
      }
      outcomes.push({
        index: item.index,
        status: replayed ? 'already_exists' : 'created',
        task,
        ...(replayed ? { existingId: String(task.id) } : {}),
      });
    });

    if (!replayed) {
      for (const outcome of outcomes) {
        const task = outcome.task;
        if (outcome.status !== 'created' || !task?.id) continue;
        if (params.workingSet) {
          recordCreatedInto(params.workingSet, 'task', String(task.id), String(task.title ?? ''), params.projectId);
        } else {
          recordCreatedChat('task', String(task.id), String(task.title ?? ''), params.projectId);
        }
        if (params.context?.aiSource) {
          recordAiCreation('task', String(task.id), String(task.title ?? ''), params.context.aiSource);
        }
        emitDataChanged(
          { type: 'task', action: 'create', id: String(task.id), projectId: params.projectId },
          { origin: 'atlas' }
        );
        eventBus.emit('task:created', { task }, params.projectId);
        await this.logOperation({
          sessionId: params.context?.sessionId || 'unknown',
          toolName: 'create_tasks',
          entityType: 'task',
          entityId: String(task.id),
          action: 'create',
          args: {
            title: task.title,
            assignee: task.assignee,
            dueDate: task.dueDate,
            priority: task.priority,
          },
          result: `Created task "${task.title}"`,
          undoData: { undoAction: 'delete', entityType: 'task' },
        });
      }
    }

    const createdCount = outcomes.filter((o) => o.status === 'created').length;
    const existingCount = outcomes.filter((o) => o.status === 'already_exists').length;
    const blockedCount = outcomes.filter((o) => o.status === 'blocked').length;
    const applied = createdCount > 0;

    const parts: string[] = [];
    if (createdCount > 0) parts.push(`Created ${createdCount} task${createdCount === 1 ? '' : 's'}.`);
    if (existingCount > 0) {
      parts.push(
        `${existingCount} already existed and ${existingCount === 1 ? 'was' : 'were'} not duplicated.`
      );
    }
    if (blockedCount > 0) parts.push(`${blockedCount} could not be created: ${blockedLine()}`);
    if (!applied) parts.push('No new tasks were created. Nothing was changed.');
    if (applied && blockedCount > 0) {
      // The created rows ARE applied. Say exactly what did not happen: the
      // BLOCKED items were not created. "The rest of the batch was not applied"
      // read as if the created tasks had not landed.
      parts.push('The blocked item(s) were not created.');
    }

    return {
      content: parts.join(' '),
      metadata: {
        ...(applied ? {} : { notApplied: true }),
        taskBatch: {
          batchId,
          replayed,
          createdCount,
          existingCount,
          blockedCount,
          createdIds: outcomes
            .filter((o) => o.status === 'created')
            .map((o) => String(o.task?.id ?? '')),
          outcomes: outcomes.map((o) => ({
            index: o.index,
            status: o.status,
            id: o.task?.id ?? o.existingId,
            title: o.task?.title ?? titleAt(o.index),
            code: o.code,
            message: o.message,
          })),
        },
      },
      applied,
      outcomes,
      batchId,
      created: createdRows,
    };
  }

  /**
   * Undo an AI operation by ID. Fetches the operation from the log
   * and executes the undo. Used by AiActivityFeed and the undo tools.
   */
  async undoOperation(operationId: number, sessionId?: string): Promise<ToolResult> {
    try {
      const sid = sessionId || 'unknown';
      const allOps = await tauriAdapter.invoke<any[]>('ai:opLogList', {
        // Tauri's default camelCase argument name — `session_id` failed with
        // `missing required key sessionId`, so this lookup always threw.
        sessionId: sid,
        limit: 100,
      });
      const op = allOps?.find((o: any) => o.id === operationId);
      if (!op)
        return {
          content: `Operation #${operationId} not found.`,
          metadata: { notApplied: true },
        };
      if (op.undone)
        return {
          content: `Operation #${operationId} was already undone.`,
          metadata: { notApplied: true },
        };
      // The same predicate the panel uses to decide whether to offer Undo. A
      // row that cannot be safely reversed stays in the history and is refused
      // here rather than performing a different change.
      const unsupported = undoUnsupportedReason(op);
      if (unsupported) {
        return {
          content: `Undo is unavailable for operation #${operationId}: ${
            unsupported === 'rfi_not_a_note'
              ? 'RFI operations are not restorable through the note commands.'
              : 'a deleted record cannot be restored with its original identity.'
          } The operation remains in the actions log. Nothing was changed.`,
          metadata: { notApplied: true, undoUnsupportedReason: unsupported },
        };
      }
      return await this.executeUndo(op);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      return {
        content: `Failed to undo operation #${operationId}: ${msg}`,
        metadata: { notApplied: true },
      };
    }
  }

  /**
   * Execute an undo operation based on the stored undo data.
   * Public so the AiActivityFeed component can call it directly.
   */
  async executeUndo(op: any): Promise<ToolResult> {
    const { action, entityId, entityType, undoData: undoDataStr } = op;

    // `ai_op_log_undo` is a plain `#[tauri::command]`, so Tauri expects
    // `operationId` (camelCase). The old `operation_id` failed, and because
    // this call sat FIRST in the try, every undo reported
    // `Failed to undo operation … missing required key operationId`.
    //
    // It now runs AFTER the reversal. The old order cleared the row even when
    // the restore threw, so the operation could never be retried and the log
    // claimed a reversal the register disagreed with.
    const markUndone = async (): Promise<{ ok: true } | { ok: false; reason: string }> => {
      try {
        await tauriAdapter.invoke('ai:opLogUndo', { operationId: op.id });
        return { ok: true };
      } catch (markError) {
        const reason = markError instanceof Error ? markError.message : String(markError);
        appWarn('[ToolExecutor]', 'Undo applied but the operation log could not be marked undone', {
          operationId: op.id,
          error: reason,
        });
        return { ok: false, reason };
      }
    };

    try {
      // If there's explicit undo data, use it
      if (undoDataStr) {
        const undoData = typeof undoDataStr === 'string' ? JSON.parse(undoDataStr) : undoDataStr;

        if (undoData.undoAction === 'delete' && undoData.entityType && entityId) {
          // Undo a create → delete the entity
          const commandMap: Record<string, string> = {
            project: 'project:delete',
            task: 'task:delete',
            note: 'note:delete',
            event: 'event_delete',
            rfi: 'note:delete',
            time_entry: 'time_entry:delete',
            notebook: 'knowledgebase:delete',
          };
          const cmd = commandMap[undoData.entityType];
          if (cmd) {
            // A Notebook is a SOURCE, not just a row: use the purge helper so
            // its derived records and the live index are invalidated too.
            if (cmd === 'knowledgebase:delete') {
              await deleteKnowledgeBase(String(entityId));
            } else {
              await tauriAdapter.invoke(cmd, entityId);
            }
            const mark = await markUndone();
            emitDataChanged({
              type: (undoData.entityType as any) || 'all',
              action: 'delete',
              id: entityId,
            });
            return {
              content: `Undid ${action} ${entityType || ''}: deleted entity ${entityId.substring(0, 8)}...${
                mark.ok ? '' : ` The operation log could not be marked undone: ${mark.reason}`
              }`,
            };
          }
        }

        if (
          undoData.undoAction === 'update' &&
          undoData.entityType &&
          entityId &&
          undoData.previousState
        ) {
          // Undo an update → restore the previous state
          const commandMap: Record<string, string> = {
            project: 'project:update',
            task: 'task:update',
            note: 'note:update',
            event: 'event_update',
            rfi: 'note:update',
          };
          const cmd = commandMap[undoData.entityType];
          if (cmd) {
            await tauriAdapter.invoke(cmd, { id: entityId, data: undoData.previousState });
            const mark = await markUndone();
            emitDataChanged({
              type: (undoData.entityType as any) || 'all',
              action: 'update',
              id: entityId,
            });
            return {
              content: `Undid ${action} ${entityType || ''}: restored previous state for ${entityId.substring(0, 8)}...${
                mark.ok ? '' : ` The operation log could not be marked undone: ${mark.reason}`
              }`,
            };
          }
        }

        if (undoData.undoAction === 'restore' && undoData.entityType && undoData.previousState) {
          // Undo a delete → recreate the entity
          const commandMap: Record<string, string> = {
            project: 'project:create',
            task: 'task:create',
            note: 'note:create',
            event: 'event_create',
            rfi: 'note:create',
          };
          const cmd = commandMap[undoData.entityType];
          if (cmd) {
            await tauriAdapter.invoke(cmd, undoData.previousState);
            const mark = await markUndone();
            emitDataChanged({ type: (undoData.entityType as any) || 'all', action: 'create' });
            return {
              content: `Undid delete ${entityType || ''}: recreated entity${
                mark.ok ? '' : ` The operation log could not be marked undone: ${mark.reason}`
              }`,
            };
          }
        }

        // Generic fallback — no reversible command for this entity type, so
        // marking the row IS the outcome. A failed mark is therefore a failed
        // undo, not a success with a footnote.
        const mark = await markUndone();
        if (!mark.ok) {
          return {
            content: `Could not mark operation #${op.id} as undone: ${mark.reason}`,
            metadata: { notApplied: true },
          };
        }
        return {
          content: `Marked operation #${op.id} (${action} ${entityType || ''}) as undone. Manual verification may be needed.`,
        };
      }

      // No undo data — use simple heuristics
      if (action === 'create' && entityId && entityType) {
        const commandMap: Record<string, string> = {
          project: 'project:delete',
          task: 'task:delete',
          note: 'note:delete',
          event: 'event_delete',
          rfi: 'note:delete',
          time_entry: 'time_entry:delete',
          notebook: 'knowledgebase:delete',
        };
        const cmd = commandMap[entityType];
        if (cmd) {
          // A Notebook is a SOURCE, not just a row: use the purge helper so its
          // derived records and the live index are invalidated too.
          if (cmd === 'knowledgebase:delete') {
            await deleteKnowledgeBase(String(entityId));
          } else {
            await tauriAdapter.invoke(cmd, entityId);
          }
          const mark = await markUndone();
          emitDataChanged({ type: (entityType as any) || 'all', action: 'delete', id: entityId });
          return {
            content: `Undid create: deleted ${entityType} ${entityId.substring(0, 8)}...${
              mark.ok ? '' : ` The operation log could not be marked undone: ${mark.reason}`
            }`,
          };
        }
      }

      const mark = await markUndone();
      if (!mark.ok) {
        return {
          content: `Could not mark operation #${op.id} as undone: ${mark.reason}`,
          metadata: { notApplied: true },
        };
      }
      return {
        content: `Operation #${op.id} (${action} ${entityType || ''}) was marked as undone. The change may need manual reversal.`,
      };
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      // The reversal did not happen, so this is not applied: the row stays
      // undoable and the panel reports the failure instead of a success.
      return {
        content: `Failed to undo operation #${op.id}: ${msg}`,
        metadata: { notApplied: true },
      };
    }
  }
}

export const toolExecutor = new ToolExecutor();
