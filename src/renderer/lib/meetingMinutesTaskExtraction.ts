/**
 * B3 v1 — P-10 meeting-minutes task extraction. PROPOSALS ONLY.
 *
 * This is the ONE app-owned extraction service. It reads SAVED meeting minutes,
 * asks the existing provider for candidate actions, validates every claim
 * against the saved source, stores eligible proposals through P-8a, and runs
 * the P-12 reconciliation to completion. It never creates, approves, claims,
 * dispatches or applies a task.
 *
 * The rules that must not be weakened:
 *
 *   • The saved `meeting_minutes.data.items[]` is the ONLY source. It is read
 *     raw. `coerceMeeting`, `coerceItem`, array position and model-generated ids
 *     are never identity.
 *   • Only an item with a saved `id:` token or a unique `no:` token is admitted
 *     (Revision 4 §1.1). Tokenless, duplicate-id and legacy items are reported
 *     `needs_review`; no row is written for them.
 *   • The model never receives a durable id it can own. Candidates are `#n`
 *     labels; the app maps the number back to its own token and anchor.
 *   • The model supplies a QUOTE, not a date and not an assignee resolution. The
 *     app resolves both against the exact named source and refuses conflicts.
 *   • A meeting-relative due date is resolved against the SAVED MEETING DAY,
 *     never `Date.now()`. If the meeting day is unavailable, an unresolved
 *     relative due date is omitted.
 *   • A hedged statement is report-only. It is never upserted as actionable.
 *   • Cloud extraction passes the existing `cloudConsent` boundary with a
 *     request grant bound to the meeting, project, content and payload. A
 *     denial/headless/mismatch sends nothing. Local extraction makes no cloud
 *     call and never silently falls back to cloud.
 *   • A provider failure, an empty/truncated/malformed reply, a refused
 *     candidate or a failed upsert is reported truthfully. Nothing is guessed.
 *   • A second identical extraction is idempotent through the P-8a disposition.
 *   • Only `expired` occurrence tips are re-raised. A `failed` row is never
 *     auto-retried; that is a deliberate human action.
 */

import type {
  AtlasActionProposal,
  MeetingMinutes,
  MeetingProposalPage,
  MeetingProposalReconcileResult,
  MeetingProposalUpsertResult,
} from './bindings';
import type { Project } from '@/shared/types';
import { ipc } from './ipc';
import { rawMinutesData, resolveMinutesTarget, type MinutesCandidate } from './meetingMinutesEdit';
import { localDayFromKey, minutesDay } from './meetingMinutesService';
import { projectAuthority, lifecycleRefusal } from './projectLifecycle';
import { containsHedging } from './communications/findings';
import {
  resolveCommunicationDateCandidates,
  type DateCandidate,
  type DateCandidateScan,
  type DateRange,
} from './communications/dates';
import { providerUsesCloud } from './aiRouting';
import { explainCloudFailure } from './cloudErrors';
import { sanitizeErrorForDisplay } from './fatalError';
import { detectTruncation, parseExtractionObject } from './meetingMinutesAnalysis';
import {
  contentAnchorForSavedItem,
  meetingItemText,
  normaliseItemText,
  resolveMeetingItemIdentities,
  resolveQuoteAnchor,
  scalarLength,
  validateMeetingProposal,
  validateProposalOccurrence,
  MAX_TITLE_CHARS,
  type MeetingDueDateEvidence,
  type MeetingFieldEvidence,
  type MeetingItemIdentity,
  type MeetingProposal,
  type MeetingProposalFieldEvidence,
  type ProposalHistoryRow,
  type ProposalValidationContext,
  type RawMeetingItem,
  type RawMeetingSource,
  type StoredProposalStatus,
} from './projectIntelligence/b3Proposals';
import {
  authorizeCloudDispatchWithConsent,
  buildCloudDispatchRequest,
  isTurnCloudAuthorizationActive,
  type CloudConsentGateResult,
  type CloudDispatchRequest,
  type CloudRecipient,
  type TurnCloudAuthorization,
} from './cloudConsent';
import { cloudDispatchRecipients } from './cloudDestination';
import { getCloudServiceWithFallback } from './cloudProviderFactory';
import { textAiService } from './textAiService';
import { useAiSettingsStore } from '../store/useAiSettingsStore';

export const MEETING_TASK_EXTRACTION_VERSION = 'b3.v1';
export const MEETING_TASK_EXTRACTION_MAX_TOKENS = 2400;
export const DEFAULT_CANDIDATE_LIMIT = 80;
export const MAX_CANDIDATE_LIMIT = 200;
/** P-12 pages of 500 rows each; reaching this is reported, never hidden. */
export const MAX_RECONCILE_PAGES = 20;
/** Proposal-history pages used only to prove an expired occurrence tip. */
export const MAX_HISTORY_PAGES = 20;
const HISTORY_PAGE_LIMIT = 200;
/** A bounded, honest report: the first N are shown, the rest are counted. */
export const MAX_NEEDS_REVIEW_ITEMS = 100;
export const MAX_DATE_OBSERVATIONS = 50;
/** Candidates + invalid phrases retained per observation (display bound). */
export const MAX_DATE_OBSERVATION_CANDIDATES = 8;

export type MeetingTaskExtractionEngine = 'cloud' | 'local';

export interface MeetingTaskExtractionRequest {
  /** Resolve by id, or by a named meeting when `meetingId` is absent. */
  meetingId?: string;
  targetName?: string;
  /** `YYYY-MM-DD` used only to disambiguate a named meeting. */
  meetingDate?: string;
  /** The project the caller is acting in. Must equal the meeting's project. */
  projectId?: string;
  /** `cloud` or `local`. Omitted: cloud when configured, otherwise local. */
  engine?: MeetingTaskExtractionEngine;
  /**
   * `interactive` is REQUIRED to open a cloud consent prompt. Omitted means
   * `headless` (fail closed): a caller must declare that a UI is waiting.
   */
  surface?: 'interactive' | 'headless';
  conversationId?: string;
  candidateOffset?: number;
  candidateLimit?: number;
  signal?: AbortSignal;
}

export interface MeetingTaskCandidate {
  /** Prompt label (`#n`) and the value the model returns. Never identity. */
  candidateNumber: number;
  itemToken: string;
  itemKey: string;
  itemRef: string;
  itemIndex: number;
  itemText: string;
  itemTextHash: string;
  itemNo: string;
  actionBy: string;
  dateRequired: string;
}

/** One date phrase, with the saved source it came from (P-11 can render it). */
export interface MeetingDateEvidenceCandidate {
  source: 'dateRequired' | 'item';
  iso: string;
  precision: 'day' | 'week' | 'month';
  matched: string;
  offset: number;
  referenceDependent: boolean;
}

export interface MeetingInvalidDateEvidence {
  source: 'dateRequired' | 'item';
  matched: string;
  offset: number;
  reason: string;
}

/**
 * The structured date outcome for one candidate. P-10 resolves dates; it does
 * not ask P-11 to re-parse the meeting text to explain why a date was omitted.
 */
export interface MeetingDateObservation {
  status:
    | 'resolved'
    | 'ambiguous'
    | 'range'
    | 'month-only'
    | 'unresolved-relative'
    | 'invalid'
    | 'conflict'
    | 'none';
  reason: string;
  resolvedIso: string;
  basis: 'absolute' | 'meeting_date' | '';
  meetingDayAvailable: boolean;
  range: DateRange | null;
  candidates: MeetingDateEvidenceCandidate[];
  invalid: MeetingInvalidDateEvidence[];
  /** Phrases withheld by the per-observation display bound. */
  omittedCount: number;
  omittedReason: string;
}

export interface MeetingNeedsReviewItem {
  itemRef: string;
  itemNo: string;
  reason: string;
  date?: MeetingDateObservation;
}

export interface MeetingTaskCandidateRefusal {
  candidateNumber: number | null;
  itemToken: string;
  code: string;
  reason: string;
  needsReview: boolean;
  /** Present when the refusal is (at least partly) about a due date. */
  date?: MeetingDateObservation;
}

export interface MeetingTaskReportOnly {
  candidateNumber: number;
  itemToken: string;
  quote: string;
  title: string;
  certainty: 'hedged';
}

export interface MeetingTaskUpsertDisposition {
  candidateNumber: number;
  itemToken: string;
  title: string;
  disposition: string;
  proposalId: string;
  reason: string;
}

export interface MeetingTaskReconcileSummary {
  examined: number;
  pending: number;
  promoted: number;
  expired: number;
  skipped: number;
  pages: number;
  truncated: boolean;
  nextCursor: string | null;
  error: string;
  /** The caller cancelled between pages; committed reconciliation still stands. */
  cancelled: boolean;
}

export interface MeetingTaskExtractionResult {
  ok: boolean;
  /** `ok` | `no-candidates` | `no-proposals` | a named refusal/failure. */
  outcome: string;
  message: string;
  engine: MeetingTaskExtractionEngine;
  extractionVersion: string;
  meetingId: string;
  meetingLabel: string;
  /** The saved meeting's `updated_at` observed by this extraction (audit only). */
  meetingUpdatedAt: number | null;
  projectId: string;
  projectName: string;
  candidatesTotal: number;
  candidateOffset: number;
  candidateLimit: number;
  candidatesExamined: number;
  hasMoreCandidates: boolean;
  nextCandidateOffset: number | null;
  needsReview: MeetingNeedsReviewItem[];
  /** The number of needs-review findings, before the display bound. */
  needsReviewTotal: number;
  /** How many needs-review findings were omitted by that bound. */
  needsReviewOmitted: number;
  legacy: boolean;
  reportOnly: MeetingTaskReportOnly[];
  refusals: MeetingTaskCandidateRefusal[];
  dispositions: MeetingTaskUpsertDisposition[];
  counts: Record<string, number>;
  provider: {
    engine: MeetingTaskExtractionEngine;
    /** The provider that ACTUALLY answered after an approved fallback. */
    provider: string;
    model: string;
    recipients: CloudRecipient[];
    consentOutcome: string;
  };
  reconcile: MeetingTaskReconcileSummary | null;
  /** Structured date outcomes, bounded and safe for P-11 to render. */
  dateObservations: MeetingDateObservation[];
  /** How many date observations were omitted by the display bound. */
  dateObservationsOmitted: number;
  /** The authoritative proposal-history read: complete, or why not. */
  history: {
    complete: boolean;
    error: string;
    /** Continuation offset when the read stopped before the end. */
    nextOffset: number | null;
  };
  /** The saved meeting day used for relative dates, or ''. */
  meetingDay: string;
  /** True only when the candidate window AND reconciliation are complete. */
  coverageComplete: boolean;
  /** True when the authoritative proposal history was read in full. */
  historyComplete: boolean;
}

export interface MeetingTaskPromptInput {
  meetingTitle: string;
  meetingDate: string;
  meetingNo: string;
  projectName: string;
  projectNumber: string;
  language: string;
  candidates: readonly MeetingTaskCandidate[];
}

export interface ParsedMeetingTaskReplyItem {
  candidate: number;
  quote: string;
  title: string;
  description?: string;
  assignee?: string;
  datePhrase?: string;
  certainty: 'confirmed' | 'likely' | 'hedged';
}

export type MeetingTaskReplyParse =
  | {
      ok: true;
      items: ParsedMeetingTaskReplyItem[];
      /** Entries the model returned that were not usable, with a strict reason. */
      rejected: Array<{ candidate: number | null; code: string; reason: string }>;
    }
  | { ok: false; code: 'empty_response' | 'malformed_json' | 'truncated' | 'invalid_shape'; reason: string };

export interface MeetingCandidateFieldResolution {
  assignee?: string;
  assigneeEvidence?: MeetingFieldEvidence;
  dueDate?: string;
  dueDateEvidence?: MeetingDueDateEvidence;
  /** A conflict that must not become an actionable proposal. */
  needsReview?: string;
  /** Structured date evidence, preserved even when the candidate is refused. */
  date?: MeetingDateObservation;
  notes: string[];
}

export interface MeetingProposalHistoryLoad {
  rows: ProposalHistoryRow[];
  complete: boolean;
  error: string;
  /** The next page offset to read when the history is incomplete. */
  nextOffset: number | null;
}

/**
 * The dependency seam. Production uses `defaultMeetingTaskExtractionDeps()`;
 * tests drive the SAME orchestration with an injected model and IPC so no
 * provider, real database or Tauri window is required.
 */
export interface MeetingTaskExtractionDeps {
  getMeeting(id: string): Promise<MeetingMinutes | null>;
  listMeetings(projectId?: string): Promise<MeetingMinutes[]>;
  getProject(id: string): Promise<Project | null>;
  getRecipients(): CloudRecipient[];
  getConfiguredProvider(): string;
  authorize(
    request: CloudDispatchRequest,
    signal?: AbortSignal,
  ): Promise<CloudConsentGateResult>;
  /** Re-check a grant IMMEDIATELY before content leaves the process. */
  isAuthorizationActive(authorization: TurnCloudAuthorization): boolean;
  chatCloud(args: {
    system: string;
    user: string;
    allowedRecipients: CloudRecipient[];
    signal?: AbortSignal;
    maxTokens: number;
  }): Promise<{
    text: string;
    finishReason?: string;
    completionTokens?: number;
    model?: string;
    /** The provider that actually answered (after an approved fallback). */
    provider?: string;
  }>;
  chatLocal(args: {
    system: string;
    user: string;
    signal?: AbortSignal;
  }): Promise<{ text: string }>;
  upsert(data: Record<string, unknown>): Promise<MeetingProposalUpsertResult>;
  listProposals(
    meetingId: string,
    status?: string,
    limit?: number,
    offset?: number,
  ): Promise<MeetingProposalPage>;
  reconcile(
    meetingId: string,
    proposalId?: string,
    cursor?: string,
  ): Promise<MeetingProposalReconcileResult>;
  now(): number;
}

export function defaultMeetingTaskExtractionDeps(): MeetingTaskExtractionDeps {
  return {
    // A failed read is NOT "not found": the service distinguishes the two.
    getMeeting: (id) => ipc.meetingMinutes.get(id),
    listMeetings: (projectId) => ipc.meetingMinutes.list(projectId),
    getProject: (id) => ipc.project.get(id),
    getRecipients: () => cloudDispatchRecipients(),
    getConfiguredProvider: () => String(useAiSettingsStore.getState()?.aiProvider ?? 'ollama'),
    authorize: (request, signal) => authorizeCloudDispatchWithConsent(request, signal),
    isAuthorizationActive: (authorization) => isTurnCloudAuthorizationActive(authorization),
    chatCloud: async ({ system, user, allowedRecipients, signal, maxTokens }) => {
      const service = getCloudServiceWithFallback({ allowedRecipients });
      const response = await service.chat(user, system, {
        temperature: 0.1,
        maxTokens,
        // Pure extraction: copy facts out of one saved item. Declaring
        // `readOnly` gives a reasoning-capable route its safe floor instead of
        // spending the output budget thinking about a quotation.
        taskProfile: 'tool_use',
        reasoning: { taskProfile: 'tool_use', readOnly: true },
        signal,
        allowedRecipients,
      });
      return {
        text: String(response?.response ?? ''),
        finishReason: response?.finishReason,
        completionTokens: response?.usage?.completion_tokens,
        model: response?.reportedModel ?? response?.model,
        provider: response?.provider,
      };
    },
    chatLocal: async ({ system, user, signal }) => {
      const response = await textAiService.executeChatRequest(user, system, signal);
      return { text: String(response?.content ?? '') };
    },
    upsert: (data) => ipc.atlasMeetingProposal.upsert(data),
    listProposals: (meetingId, status, limit, offset) =>
      ipc.atlasMeetingProposal.list(meetingId, status, limit, offset),
    reconcile: (meetingId, proposalId, cursor) =>
      ipc.atlasMeetingProposal.reconcile(meetingId, proposalId, cursor),
    now: () => Date.now(),
  };
}

// ── Small helpers ────────────────────────────────────────────────────────────

function textOf(value: unknown): string {
  if (value === undefined || value === null) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return '';
}

function meetingLabelOf(record: MeetingMinutes): string {
  const title = String(record.title || record.meetingTitle || '').trim() || '(untitled minutes)';
  const day = minutesDay(record);
  return day ? `${title} — ${day}` : title;
}

/** A corrupt saved blob is an unreadable source, not an empty meeting. */
function meetingDataIsReadable(record: MeetingMinutes): boolean {
  const data: unknown = record?.data;
  if (data === undefined || data === null) return true;
  if (typeof data === 'string') {
    if (!data.trim()) return true;
    try {
      const parsed = JSON.parse(data);
      return Boolean(parsed) && typeof parsed === 'object' && !Array.isArray(parsed);
    } catch {
      return false;
    }
  }
  return typeof data === 'object' && !Array.isArray(data);
}

function meetingDayMs(meetingDay: string): number | null {
  if (!meetingDay) return null;
  const date = localDayFromKey(meetingDay);
  return date ? date.getTime() : null;
}

function identityRef(identity: MeetingItemIdentity, itemNo: string): string {
  return identity.itemRef || identity.token || itemNo || 'untitled item';
}

function emptyResult(
  request: MeetingTaskExtractionRequest,
  engine: MeetingTaskExtractionEngine,
  outcome: string,
  message: string,
): MeetingTaskExtractionResult {
  return {
    ok: false,
    outcome,
    message,
    engine,
    extractionVersion: MEETING_TASK_EXTRACTION_VERSION,
    meetingId: String(request.meetingId ?? ''),
    meetingLabel: '',
    meetingUpdatedAt: null,
    projectId: String(request.projectId ?? ''),
    projectName: '',
    candidatesTotal: 0,
    candidateOffset: Math.max(0, request.candidateOffset ?? 0),
    candidateLimit: clampCandidateLimit(request.candidateLimit),
    candidatesExamined: 0,
    hasMoreCandidates: false,
    nextCandidateOffset: null,
    needsReview: [],
    needsReviewTotal: 0,
    needsReviewOmitted: 0,
    legacy: false,
    reportOnly: [],
    refusals: [],
    dispositions: [],
    counts: emptyCounts(),
    provider: {
      engine,
      provider: '',
      model: '',
      recipients: [],
      consentOutcome: '',
    },
    reconcile: null,
    dateObservations: [],
    dateObservationsOmitted: 0,
    history: { complete: false, error: '', nextOffset: null },
    meetingDay: '',
    coverageComplete: false,
    historyComplete: false,
  };
}

function emptyCounts(): Record<string, number> {
  return {
    created: 0,
    existing: 0,
    in_flight: 0,
    terminal: 0,
    superseded: 0,
    refreshed: 0,
    conflict: 0,
    failed: 0,
    /** Candidates refused as ambiguous/conflicting, not a storage disposition. */
    needs_review: 0,
    /** Candidates not written because the proposal history was incomplete. */
    history_incomplete: 0,
    /** Candidates abandoned because the caller cancelled. */
    cancelled: 0,
  };
}

function clampCandidateLimit(value: number | undefined): number {
  if (!Number.isFinite(value)) return DEFAULT_CANDIDATE_LIMIT;
  return Math.min(MAX_CANDIDATE_LIMIT, Math.max(1, Math.trunc(value as number)));
}

export function meetingExtractionConversationId(meetingId: string): string {
  return `meeting-extraction:${meetingId}`;
}

// ── Saved source and candidate admission ─────────────────────────────────────

export interface MalformedMeetingItem {
  itemRef: string;
  reason: string;
}

export interface RawMeetingCandidateView {
  items: RawMeetingItem[];
  legacy: boolean;
  persistedItemIds: Set<string>;
  identities: MeetingItemIdentity[];
  /** `data.items` is present but is not an array: the source cannot be read. */
  unreadable: boolean;
  unreadableReason: string;
  /** Array entries that are not usable saved items (null, number, string…). */
  malformed: MalformedMeetingItem[];
}

/**
 * Read the SAVED raw blob. Never `coerceMeeting`/`coerceItem`: those materialise
 * ids in memory, which is exactly the identity this service must not accept.
 */
export function readRawMeetingCandidateView(record: MeetingMinutes): RawMeetingCandidateView {
  const raw = rawMinutesData(record);

  // B7: `data.items` is user data. A present non-array value is a malformed
  // SOURCE (null, a string, a number, an object) and is reported as unreadable
  // rather than silently becoming an empty meeting. A MISSING `items` key is a
  // genuinely empty meeting.
  if (raw.items !== undefined && !Array.isArray(raw.items)) {
    return {
      items: [],
      legacy: false,
      persistedItemIds: new Set<string>(),
      identities: [],
      unreadable: true,
      unreadableReason: 'the saved items value is not an array',
      malformed: [],
    };
  }

  const rawItems: unknown[] = Array.isArray(raw.items) ? raw.items : [];
  const items: RawMeetingItem[] = [];
  const malformed: MalformedMeetingItem[] = [];
  rawItems.forEach((entry, index) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      malformed.push({
        itemRef: `(malformed item ${index + 1})`,
        reason: 'the saved item is not a readable object',
      });
      return;
    }
    const candidate = entry as RawMeetingItem;
    // A plain object with no readable topic or content is structurally invalid
    // for extraction: there is nothing to quote or hash. It is refused, not
    // given a manufactured identity.
    if (!meetingItemText(candidate)) {
      malformed.push({
        itemRef: `(unreadable item ${index + 1})`,
        reason: 'the saved item has no readable topic or content',
      });
      return;
    }
    items.push(candidate);
  });

  const legacy =
    items.length === 0 &&
    rawItems.length === 0 &&
    (Array.isArray(raw.decisions) || Array.isArray(raw.actionItems));
  const persistedItemIds = new Set<string>();
  for (const item of items) {
    const id = textOf(item.id).trim();
    if (id) persistedItemIds.add(id);
  }
  const identities = resolveMeetingItemIdentities(items, persistedItemIds, legacy);
  return {
    items,
    legacy,
    persistedItemIds,
    identities,
    unreadable: false,
    unreadableReason: '',
    malformed,
  };
}

export interface MeetingCandidateWindow {
  candidates: MeetingTaskCandidate[];
  needsReview: MeetingNeedsReviewItem[];
  totalAdmitted: number;
  totalItems: number;
  legacy: boolean;
  candidateOffset: number;
  candidateLimit: number;
  hasMore: boolean;
  nextCandidateOffset: number | null;
  view: RawMeetingCandidateView;
}

/**
 * Build one bounded candidate window. The offset/limit apply ONLY to admitted
 * items; tokenless items are always reported in `needsReview` so a continuation
 * can never hide why an item produced no proposal.
 */
export function buildMeetingTaskCandidateWindow(
  record: MeetingMinutes,
  input: { candidateOffset?: number; candidateLimit?: number } = {},
): MeetingCandidateWindow {
  const view = readRawMeetingCandidateView(record);
  const candidateOffset = Math.max(0, Math.trunc(input.candidateOffset ?? 0));
  const candidateLimit = clampCandidateLimit(input.candidateLimit);

  const needsReview: MeetingNeedsReviewItem[] = view.malformed.map((entry) => ({
    itemRef: entry.itemRef,
    itemNo: '',
    reason: entry.reason,
  }));
  const admitted: Array<{ identity: MeetingItemIdentity; index: number }> = [];
  view.identities.forEach((identity, index) => {
    if (!identity.token) {
      needsReview.push({
        itemRef: identityRef(identity, identity.itemNo),
        itemNo: identity.itemNo,
        reason: identity.reason || 'the item has no saved identity',
      });
      return;
    }
    admitted.push({ identity, index });
  });

  const window = admitted.slice(candidateOffset, candidateOffset + candidateLimit);
  const candidates = window.map((entry, index) => {
    const item = view.items[entry.index];
    return {
      candidateNumber: candidateOffset + index + 1,
      itemToken: entry.identity.token,
      itemKey: entry.identity.itemKey,
      itemRef: entry.identity.itemRef,
      itemIndex: entry.index,
      itemText: entry.identity.itemText,
      itemTextHash: entry.identity.itemTextHash,
      itemNo: entry.identity.itemNo,
      actionBy: textOf(item?.actionBy).trim(),
      dateRequired: textOf(item?.dateRequired).trim(),
    };
  });

  const nextOffset = candidateOffset + candidates.length;
  const hasMore = nextOffset < admitted.length;
  return {
    candidates,
    needsReview,
    totalAdmitted: admitted.length,
    totalItems: view.items.length,
    legacy: view.legacy,
    candidateOffset,
    candidateLimit,
    hasMore,
    nextCandidateOffset: hasMore ? nextOffset : null,
    view,
  };
}

// ── Prompt ───────────────────────────────────────────────────────────────────

const EXTRACTION_SYSTEM_RULES = `
You read ONE saved set of meeting minutes and report the concrete TASKS the
minutes assign. You are an extraction stage, not the assistant: your whole
output is one JSON object.

Return ONLY a single JSON object, with no prose and no markdown fences:
{"proposals":[<proposal>, ...]}

A proposal is:
{
  "candidate": <the integer label of the item this came from>,
  "quote": "<a phrase COPIED WORD FOR WORD from that item's text>",
  "title": "<a short task title, in the same language as the minutes>",
  "description": "<one sentence, optional>",
  "assignee": "<the person named for this action, copied exactly, optional>",
  "datePhrase": "<the due-date phrase, copied exactly, optional>",
  "certainty": "confirmed" | "likely" | "hedged"
}

RULES THAT ARE NOT NEGOTIABLE
1. "quote" MUST be copied from ONE line of the candidate's text, word for
   word. It must occur exactly once in that text and must contain the actual
   action. Do not join the topic line and the content line into one quote.
2. NEVER invent a task. If an item records discussion, information or a
   decision without an action, return no proposal for it. An empty list is a
   valid answer.
3. NEVER invent a person, a date or an item. "assignee" and "datePhrase" are
   optional: leave them out unless the minutes state them, and copy the words
   exactly. NEVER compute or convert a date; the application resolves the
   phrase against the saved meeting day.
4. Use "hedged" for tentative language ("we aim to", "should be", "líklega",
   "stefnum á", "vonandi"). A hedged statement is information only and will not
   become a task.
5. ONE proposal per distinct action. If one item names two different actions,
   return two proposals, each quoting the words that state THAT action. Never
   reuse the same quote for two actions; each proposal needs its own evidence.
6. "candidate" MUST be one of the labels shown below. Never invent a label.
7. Write the title in the same language as the minutes. Do not translate.
`.trim();

/**
 * Build the narrow JSON-only prompt. Deliberately contains NO meeting id, item
 * id, token or UUID: the model can only name a candidate label, and the app
 * maps that label back to its own saved identity.
 */
export function buildMeetingTaskExtractionPrompt(input: MeetingTaskPromptInput): {
  system: string;
  user: string;
} {
  const header = [
    `Meeting: ${input.meetingTitle || '(untitled)'}`,
    `Meeting day: ${input.meetingDate || 'unknown'}`,
    `Meeting number: ${input.meetingNo || 'unknown'}`,
    `Project: ${input.projectName || '(unnamed)'}${input.projectNumber ? ` (${input.projectNumber})` : ''}`,
    `Minutes language: ${input.language || 'unknown'}`,
    '',
    'CANDIDATES',
  ];
  const body = input.candidates.flatMap((candidate) => {
    const lines = [
      '',
      `#${candidate.candidateNumber}`,
      // Keep the canonical item text VERBATIM (including its topic/content
      // newline). A model that quotes across that boundary must quote the real
      // characters, not a display substitution that can never be found.
      `text: ${candidate.itemText}`,
      `actionBy: ${candidate.actionBy || '(not stated)'}`,
      `dateRequired: ${candidate.dateRequired || '(not stated)'}`,
    ];
    return lines;
  });
  return {
    system: EXTRACTION_SYSTEM_RULES,
    user: [...header, ...body].join('\n'),
  };
}

// ── Reply parsing ────────────────────────────────────────────────────────────

const CERTAINTIES = ['confirmed', 'likely', 'hedged'] as const;
type ParseCertainty = (typeof CERTAINTIES)[number];

function isCertainty(value: unknown): value is ParseCertainty {
  return (CERTAINTIES as readonly string[]).includes(String(value));
}

/**
 * Strict model-response parsing. A whole-reply shape failure is a failure; an
 * individual entry that names an unknown candidate, repeats an identical
 * proposal or lacks a quote/title is returned as a refusal by the caller, so
 * one bad entry cannot discard the good ones.
 *
 * ONE saved item may legitimately name more than one action, so a second
 * proposal for the same candidate is NOT a parse error. Identity and evidence
 * are settled later against the saved source, where a quote has a canonical
 * offset; an entry that repeats the same quote AND title is the only duplicate
 * shape this stage can prove on its own.
 */
export function parseMeetingTaskExtractionReply(
  raw: string,
  windowStart: number,
  windowCount: number,
  meta?: {
    finishReason?: string;
    completionTokens?: number;
    maxTokens?: number;
  },
): MeetingTaskReplyParse {
  const text = String(raw ?? '');
  if (!text.trim()) {
    return { ok: false, code: 'empty_response', reason: 'the model returned an empty reply' };
  }
  if (
    detectTruncation({
      finishReason: meta?.finishReason,
      completionTokens: meta?.completionTokens,
      maxTokens: meta?.maxTokens,
      raw: text,
    })
  ) {
    return {
      ok: false,
      code: 'truncated',
      reason: 'the model reply was cut off at the output limit',
    };
  }
  const parsed = parseExtractionObject(text);
  if (!parsed.ok) {
    return {
      ok: false,
      code: 'malformed_json',
      reason: 'the model reply was not a readable JSON object',
    };
  }
  const proposals = (parsed.value as any)?.proposals;
  if (!Array.isArray(proposals)) {
    return {
      ok: false,
      code: 'invalid_shape',
      reason: 'the model reply did not contain a proposals array',
    };
  }

  const seenEntries = new Set<string>();
  const items: ParsedMeetingTaskReplyItem[] = [];
  const rejected: Array<{ candidate: number | null; code: string; reason: string }> = [];
  for (const entry of proposals) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      rejected.push({
        candidate: null,
        code: 'invalid_entry',
        reason: 'a proposal entry was not an object',
      });
      continue;
    }
    const candidate = Number((entry as any).candidate);
    if (!Number.isInteger(candidate)) {
      rejected.push({
        candidate: null,
        code: 'candidate_invalid',
        reason: 'a proposal entry had no integer candidate label',
      });
      continue;
    }
    if (candidate < windowStart || candidate >= windowStart + windowCount) {
      rejected.push({
        candidate,
        code: 'candidate_out_of_range',
        reason: 'the model named a candidate outside this window',
      });
      continue;
    }
    const quote = String((entry as any).quote ?? '').trim();
    const title = String((entry as any).title ?? '').trim();
    const certainty = String((entry as any).certainty ?? '').trim().toLowerCase();
    if (!quote) {
      rejected.push({ candidate, code: 'quote_missing', reason: 'the proposal had no quote' });
      continue;
    }
    if (!title) {
      rejected.push({ candidate, code: 'title_required', reason: 'the proposal had no title' });
      continue;
    }
    if (!isCertainty(certainty)) {
      rejected.push({
        candidate,
        code: 'certainty_invalid',
        reason: 'the proposal certainty was not confirmed, likely or hedged',
      });
      continue;
    }
    // The only duplicate this stage can prove without the saved text: the very
    // same quote and title for the same item. Distinct entries for one item are
    // two actions and are validated individually against their evidence.
    const entryKey = `${candidate}\u0000${quote}\u0000${title}`;
    if (seenEntries.has(entryKey)) {
      rejected.push({
        candidate,
        code: 'candidate_duplicate',
        reason: 'the model returned the same proposal twice for the same candidate',
      });
      continue;
    }
    seenEntries.add(entryKey);
    const assignee = String((entry as any).assignee ?? '').trim();
    const datePhrase = String((entry as any).datePhrase ?? '').trim();
    const description = String((entry as any).description ?? '').trim();
    items.push({
      candidate,
      quote,
      title,
      ...(description ? { description } : {}),
      ...(assignee ? { assignee } : {}),
      ...(datePhrase ? { datePhrase } : {}),
      certainty,
    });
  }
  return { ok: true, items, rejected };
}

// ── Evidence resolution ──────────────────────────────────────────────────────

interface DaySelection {
  status:
    | 'none'
    | 'day'
    | 'month'
    | 'ambiguous'
    | 'range'
    | 'no-meeting-day'
    | 'invalid';
  day?: string;
  candidate?: DateCandidate;
  scan: DateCandidateScan;
}

type DateSource = 'dateRequired' | 'item';

/** A fixed reference for scanning; absolute dates never use it. */
const NOMINAL_REFERENCE_MS = new Date(2000, 0, 1, 12, 0, 0, 0).getTime();

/**
 * Is there exactly ONE usable day in this text?
 *
 * A reference-dependent phrase (weekday, "tomorrow", year-less month/day) is
 * NOT a day when the saved meeting day is unavailable: the nominal reference
 * exists only to make the scan deterministic, never to invent a date.
 */
function selectDay(text: string, meetingDay: string): DaySelection {
  const referenceMs = meetingDayMs(meetingDay) ?? NOMINAL_REFERENCE_MS;
  const scan = resolveCommunicationDateCandidates(text, referenceMs);
  // A date-shaped phrase that is not a real calendar day is refused whole: it
  // is never normalised into the next month.
  if (scan.invalidDates.length > 0) return { status: 'invalid', scan };
  if (scan.range) return { status: 'range', scan };
  const dayCandidates = scan.candidates.filter((candidate) => candidate.precision === 'day');
  const usable = meetingDay
    ? dayCandidates
    : dayCandidates.filter((candidate) => !candidate.referenceDependent);
  const distinct = new Set(usable.map((candidate) => candidate.iso));
  if (distinct.size > 1) return { status: 'ambiguous', scan };
  if (distinct.size === 1) {
    const candidate = usable.find((c) => c.iso === [...distinct][0]) as DateCandidate;
    if (candidate.referenceDependent && !meetingDay) {
      return { status: 'no-meeting-day', scan };
    }
    return { status: 'day', day: candidate.iso, candidate, scan };
  }
  if (!meetingDay && dayCandidates.length > 0) return { status: 'no-meeting-day', scan };
  if (scan.monthOnly) return { status: 'month', scan };
  return { status: 'none', scan };
}

/**
 * Build the structured observation P-11 renders. It carries the ISO values,
 * their saved source, the verbatim phrase and the range/invalid signals, all
 * bounded so a pathological item cannot flood the result.
 */
function buildDateObservation(input: {
  status: MeetingDateObservation['status'];
  reason: string;
  meetingDay: string;
  resolvedIso?: string;
  basis?: 'absolute' | 'meeting_date' | '';
  range?: DateRange | null;
  scans: Array<{ source: DateSource; scan: DateCandidateScan }>;
  omittedReason?: string;
}): MeetingDateObservation {
  const candidates: MeetingDateEvidenceCandidate[] = [];
  const invalid: MeetingInvalidDateEvidence[] = [];
  for (const { source, scan } of input.scans) {
    for (const candidate of scan.candidates) {
      candidates.push({ source, ...candidate });
    }
    for (const entry of scan.invalidDates) {
      invalid.push({ source, ...entry });
    }
  }
  const boundedCandidates = candidates.slice(0, MAX_DATE_OBSERVATION_CANDIDATES);
  const boundedInvalid = invalid.slice(0, MAX_DATE_OBSERVATION_CANDIDATES);
  const omittedCount =
    Math.max(0, candidates.length - boundedCandidates.length) +
    Math.max(0, invalid.length - boundedInvalid.length);
  return {
    status: input.status,
    reason: input.reason,
    resolvedIso: input.resolvedIso ?? '',
    basis: input.basis ?? '',
    meetingDayAvailable: Boolean(input.meetingDay),
    range: input.range ?? null,
    candidates: boundedCandidates,
    invalid: boundedInvalid,
    omittedCount,
    omittedReason: input.omittedReason ?? '',
  };
}

function evidenceForPhrase(
  source: 'actionBy' | 'dateRequired' | 'item',
  sourceText: string,
  phrase: string,
): MeetingFieldEvidence | null {
  const anchor = resolveQuoteAnchor(sourceText, phrase);
  if (!anchor.ok) return null;
  return { source, quote: anchor.quote, offset: anchor.offset };
}

/**
 * Resolve the optional assignee against its exact source.
 *
 *   • a non-empty `actionBy` is authoritative and preserved whole;
 *   • otherwise a person phrase from the item text must occur exactly once;
 *   • a model phrase that contradicts `actionBy` is a conflict, never a silent
 *     replacement.
 */
function resolveAssignee(
  candidate: MeetingTaskCandidate,
  modelAssignee: string | undefined,
): { assignee?: string; evidence?: MeetingFieldEvidence; conflict?: string; note?: string } {
  const actionBy = candidate.actionBy;
  const phrase = String(modelAssignee ?? '').trim();
  if (actionBy) {
    if (phrase && normaliseItemText(phrase) !== normaliseItemText(actionBy)) {
      return {
        conflict:
          'the model named a different assignee than the saved actionBy value; the source is contradictory',
      };
    }
    const evidence = evidenceForPhrase('actionBy', normaliseItemText(actionBy), actionBy);
    if (!evidence) {
      return { conflict: 'the saved actionBy value could not be quoted exactly' };
    }
    return { assignee: actionBy, evidence };
  }
  if (!phrase) return {};
  const evidence = evidenceForPhrase('item', candidate.itemText, phrase);
  if (!evidence) {
    return {
      conflict:
        'the model named an assignee but that phrase does not occur exactly once in the item text',
    };
  }
  return { assignee: evidence.quote, evidence };
}

/**
 * Resolve the optional due date from the FULL saved evidence.
 *
 * The model's optional `datePhrase` is a hint, never a gate: it cannot decide
 * whether the saved item is inspected. Both `dateRequired` and the whole saved
 * item text are always scanned, so:
 *
 *   • two distinct days ("Monday or Friday") are ambiguous;
 *   • an explicit range is never reduced to one endpoint;
 *   • a structured day that disagrees with the item is a conflict;
 *   • a date the calendar does not have is invalid, never normalised.
 *
 * Only one clear, evidence-backed day becomes `dueDate`. Everything else is
 * refused as `needs_review` with a structured observation for P-11.
 */
export function resolveMeetingCandidateDueDate(
  candidate: MeetingTaskCandidate,
  modelDatePhrase: string | undefined,
  meetingDay: string,
): {
  dueDate?: string;
  evidence?: MeetingDueDateEvidence;
  conflict?: string;
  note?: string;
  date: MeetingDateObservation;
} {
  const dateRequired = String(candidate.dateRequired ?? '').trim();
  const modelPhrase = String(modelDatePhrase ?? '').trim();
  const notes: string[] = [];

  const structuredSelection: DaySelection | null = dateRequired
    ? selectDay(dateRequired, meetingDay)
    : null;
  const itemSelection: DaySelection = selectDay(candidate.itemText, meetingDay);

  const scans: Array<{ source: DateSource; scan: DateCandidateScan }> = [];
  if (structuredSelection) scans.push({ source: 'dateRequired', scan: structuredSelection.scan });
  scans.push({ source: 'item', scan: itemSelection.scan });

  const refuse = (
    status: MeetingDateObservation['status'],
    reason: string,
    extra: { range?: DateRange | null; omittedReason?: string } = {},
  ): {
    conflict: string;
    date: MeetingDateObservation;
  } => ({
    conflict: reason,
    date: buildDateObservation({
      status,
      reason,
      meetingDay,
      scans,
      range: extra.range ?? null,
      omittedReason: extra.omittedReason,
    }),
  });

  // ── Invalid calendar dates are refused before anything else ─────────────
  if (structuredSelection?.status === 'invalid') {
    return refuse(
      'invalid',
      'the saved dateRequired names a date the calendar does not have, not a valid deadline',
    );
  }
  if (itemSelection.status === 'invalid') {
    return refuse(
      'invalid',
      'the saved item text names a date the calendar does not have, not a valid deadline',
    );
  }

  // ── Ranges are never one due date ────────────────────────────────────────
  if (structuredSelection?.status === 'range') {
    return refuse(
      'range',
      'the saved dateRequired contains an explicit date range, not one due date',
      { range: structuredSelection.scan.range },
    );
  }
  if (itemSelection.status === 'range') {
    return refuse('range', 'the item text contains an explicit date range, not one due date', {
      range: itemSelection.scan.range,
    });
  }

  // ── Two distinct days are ambiguous, whichever source they came from ─────
  if (structuredSelection?.status === 'ambiguous') {
    return refuse('ambiguous', 'the saved dateRequired contains more than one possible day');
  }
  if (itemSelection.status === 'ambiguous') {
    return refuse('ambiguous', 'the item text contains more than one possible due day');
  }

  const structuredDay =
    structuredSelection?.status === 'day' ? structuredSelection.day ?? null : null;
  const structuredCandidate =
    structuredSelection?.status === 'day' ? structuredSelection.candidate : undefined;
  const itemDay = itemSelection.status === 'day' ? itemSelection.day ?? null : null;
  const itemCandidate = itemSelection.status === 'day' ? itemSelection.candidate : undefined;

  // ── The two saved sources must agree ─────────────────────────────────────
  if (structuredDay && itemDay && structuredDay !== itemDay) {
    return refuse(
      'conflict',
      `the saved dateRequired day (${structuredDay}) and the item text (${itemDay}) disagree`,
    );
  }

  let dueDate = '';
  let evidence: MeetingDueDateEvidence | undefined;

  if (structuredDay && structuredCandidate) {
    const anchored = evidenceForPhrase(
      'dateRequired',
      normaliseItemText(dateRequired),
      structuredCandidate.matched,
    );
    if (!anchored) {
      return refuse('conflict', 'the saved dateRequired phrase could not be quoted exactly');
    }
    const basis = structuredCandidate.referenceDependent ? 'meeting_date' : 'absolute';
    dueDate = structuredDay;
    evidence = {
      source: 'dateRequired',
      quote: anchored.quote,
      offset: anchored.offset,
      basis,
    };
    if (itemSelection.status === 'month') {
      notes.push('the item text is only a month or week; the saved dateRequired day was used');
    } else if (itemSelection.status === 'no-meeting-day') {
      notes.push(
        'the item text is relative and the meeting has no saved day; the saved dateRequired day was used',
      );
    }
  } else if (itemDay && itemCandidate) {
    const anchored = evidenceForPhrase('item', candidate.itemText, itemCandidate.matched);
    if (!anchored) {
      return refuse('conflict', 'the item due-date phrase could not be quoted exactly');
    }
    const basis = itemCandidate.referenceDependent ? 'meeting_date' : 'absolute';
    dueDate = itemDay;
    evidence = {
      source: 'item',
      quote: anchored.quote,
      offset: anchored.offset,
      basis,
    };
    if (structuredSelection?.status === 'month') {
      notes.push('the saved dateRequired is only a month or week; the item text day was used');
    } else if (structuredSelection?.status === 'no-meeting-day') {
      notes.push(
        'the saved dateRequired is relative and the meeting has no saved day; the item text day was used',
      );
    }
  } else {
    // No day on either side. Month/week precision and an unresolvable relative
    // phrase are reported, never turned into a guessed date.
    if (structuredSelection?.status === 'month') {
      notes.push('the saved dateRequired is only a month or week, so it was not used as a day');
    }
    if (itemSelection.status === 'month') {
      notes.push('the item text is only a month or week, so no due date was set');
    }
    if (structuredSelection?.status === 'no-meeting-day') {
      notes.push(
        'the saved dateRequired is relative and the meeting has no saved day, so it was not used',
      );
    }
    if (itemSelection.status === 'no-meeting-day') {
      notes.push('the item text is relative and the meeting has no saved day, so no due date was set');
    }
    const status: MeetingDateObservation['status'] =
      itemSelection.status === 'no-meeting-day' || structuredSelection?.status === 'no-meeting-day'
        ? 'unresolved-relative'
        : itemSelection.status === 'month' || structuredSelection?.status === 'month'
          ? 'month-only'
          : 'none';
    const reason =
      notes.join(' ') ||
      'no saved date phrase named a single day, so no due date was set';
    return {
      note: reason,
      date: buildDateObservation({
        status,
        reason,
        meetingDay,
        scans,
        omittedReason: reason,
      }),
    };
  }

  if (modelPhrase) {
    const anchor = resolveQuoteAnchor(candidate.itemText, modelPhrase);
    if (!anchor.ok) {
      notes.push(
        'the model named a due-date phrase that is not in the item text; the saved evidence was used',
      );
    }
  }

  const note = notes.join(' ');
  return {
    dueDate,
    evidence,
    ...(note ? { note } : {}),
    date: buildDateObservation({
      status: 'resolved',
      reason: note,
      meetingDay,
      resolvedIso: dueDate,
      basis: evidence.basis,
      scans,
      omittedReason: '',
    }),
  };
}

/**
 * The full per-candidate field resolution: assignee + due date, with conflicts
 * surfaced rather than resolved by preference.
 */
export function resolveMeetingCandidateFields(input: {
  candidate: MeetingTaskCandidate;
  meetingDay: string;
  modelAssignee?: string;
  modelDatePhrase?: string;
}): MeetingCandidateFieldResolution {
  const notes: string[] = [];
  const assignee = resolveAssignee(input.candidate, input.modelAssignee);
  if (assignee.note) notes.push(assignee.note);
  if (assignee.conflict) {
    return { needsReview: assignee.conflict, notes };
  }

  const due = resolveMeetingCandidateDueDate(
    input.candidate,
    input.modelDatePhrase,
    input.meetingDay,
  );
  if (due.note) notes.push(due.note);
  if (due.conflict) {
    return { needsReview: due.conflict, date: due.date, notes };
  }

  return {
    ...(assignee.assignee ? { assignee: assignee.assignee } : {}),
    ...(assignee.evidence ? { assigneeEvidence: assignee.evidence } : {}),
    ...(due.dueDate ? { dueDate: due.dueDate } : {}),
    ...(due.evidence ? { dueDateEvidence: due.evidence } : {}),
    date: due.date,
    notes,
  };
}

// ── Proposal construction ────────────────────────────────────────────────────

export interface BuildMeetingProposalInput {
  candidate: MeetingTaskCandidate;
  meetingId: string;
  projectId: string;
  meetingDay: string;
  meetingUpdatedAt?: number;
  reply: ParsedMeetingTaskReplyItem;
  quote: { quote: string; offset: number; length: number };
  certainty: 'confirmed' | 'likely';
  fields: MeetingCandidateFieldResolution;
  occurrenceId: string;
  extractionEngine: MeetingTaskExtractionEngine;
  createdAt: number;
}

/** Build the P-6 in-memory proposal. Never a stored key and never authority. */
export function buildMeetingTaskProposal(input: BuildMeetingProposalInput): MeetingProposal {
  const fieldEvidence: MeetingProposalFieldEvidence = {};
  if (input.fields.assigneeEvidence) fieldEvidence.assignee = input.fields.assigneeEvidence;
  if (input.fields.dueDateEvidence) fieldEvidence.dueDate = input.fields.dueDateEvidence;
  const meetingDateBasis =
    input.fields.dueDateEvidence?.basis === 'meeting_date' ? input.meetingDay : '';
  const payload: MeetingProposal['payload'] = { title: input.reply.title };
  if (input.reply.description) payload.description = input.reply.description;
  if (input.fields.assignee) payload.assignee = input.fields.assignee;
  if (input.fields.dueDate) payload.dueDate = input.fields.dueDate;

  return {
    id: `preview:${input.meetingId}:${input.candidate.itemToken}:${input.quote.offset}`,
    kind: 'create_task',
    projectId: input.projectId,
    source: {
      meetingId: input.meetingId,
      itemToken: input.candidate.itemToken,
      itemKey: input.candidate.itemKey,
      itemRef: input.candidate.itemRef,
      itemTextHash: input.candidate.itemTextHash,
      quote: input.quote.quote,
      quoteOffset: input.quote.offset,
      meetingDate: meetingDateBasis,
      meetingUpdatedAt: input.meetingUpdatedAt,
    },
    payload,
    fieldEvidence,
    certainty: input.certainty,
    occurrenceId: input.occurrenceId,
    requiresApproval: true,
    applyPath: 'toolExecutor',
    mayAutoApply: false,
    extractionEngine: input.extractionEngine,
    extractionVersion: MEETING_TASK_EXTRACTION_VERSION,
    createdAt: input.createdAt,
    status: 'proposed',
  };
}

/**
 * The exact P-8a input. The caller supplies only WHAT was extracted; Rust
 * recomputes hash/token/offset/keys from the saved meeting and refuses any
 * caller-supplied identity.
 */
export function buildMeetingProposalUpsertData(
  proposal: MeetingProposal,
  evidence: {
    quote: string;
    quoteOffset: number;
    fieldEvidence: MeetingProposalFieldEvidence;
  },
): Record<string, unknown> {
  const toolArgs: Record<string, unknown> = { title: proposal.payload.title };
  if (proposal.payload.description !== undefined) {
    toolArgs.description = proposal.payload.description;
  }
  if (proposal.payload.assignee !== undefined) toolArgs.assignee = proposal.payload.assignee;
  if (proposal.payload.dueDate !== undefined) toolArgs.dueDate = proposal.payload.dueDate;

  const data: Record<string, unknown> = {
    projectId: proposal.projectId,
    meetingId: proposal.source.meetingId,
    itemKey: proposal.source.itemToken,
    itemRef: proposal.source.itemRef,
    quote: evidence.quote,
    quoteOffset: evidence.quoteOffset,
    certainty: proposal.certainty,
    extractionEngine: proposal.extractionEngine,
    extractionVersion: proposal.extractionVersion,
    meetingDate: proposal.source.meetingDate ?? '',
    toolName: 'create_task',
    actionType: 'create_task',
    toolArgs,
    sourceKind: 'meeting',
    reason: `meeting minutes item ${proposal.source.itemRef || proposal.source.itemToken}`,
  };
  if (proposal.occurrenceId) data.occurrenceId = proposal.occurrenceId;
  if (Object.keys(evidence.fieldEvidence).length > 0) {
    data.fieldEvidence = evidence.fieldEvidence;
  }
  return data;
}

// ── Proposal history and occurrence tips ─────────────────────────────────────

const STORED_STATUSES: ReadonlySet<string> = new Set([
  'pending',
  'approved',
  'applied',
  'denied',
  'failed',
  'expired',
]);

/** Map one stored row to the pure P-6 history shape. */
export function meetingProposalHistoryRow(row: AtlasActionProposal): ProposalHistoryRow {
  const toolName = String(row.toolName ?? '');
  const contentAnchor = contentAnchorForSavedItem({
    meetingId: String(row.sourceMeetingId ?? ''),
    itemTextHash: String(row.sourceItemTextHash ?? ''),
    quoteOffset: Number(row.sourceQuoteOffset ?? -1),
    toolName,
    identityField: toolName === 'create_task' ? 'create' : '',
  });
  const resultType = String(row.resultType ?? '');
  const hasTaskLink = resultType === 'task' && Boolean(row.resultId);
  return {
    id: String(row.id ?? ''),
    status: (STORED_STATUSES.has(String(row.status)) ? String(row.status) : 'failed') as StoredProposalStatus,
    contentAnchor,
    valueKey: String(row.valueKey ?? ''),
    occurrenceId: String(row.occurrenceId ?? ''),
    sourceItemToken: String(row.sourceItemToken ?? ''),
    resultType: (resultType === 'task' || resultType === 'existing' || resultType === 'unconfirmed'
      ? resultType
      : '') as ProposalHistoryRow['resultType'],
    hasTaskLink,
  };
}

/**
 * Read the COMPLETE authoritative proposal history for this meeting. If any
 * page is missing, `complete` is false and no occurrence is ever guessed.
 */
export async function loadMeetingProposalHistory(
  meetingId: string,
  deps: MeetingTaskExtractionDeps,
): Promise<MeetingProposalHistoryLoad> {
  const rows: ProposalHistoryRow[] = [];
  let offset = 0;
  for (let page = 0; page < MAX_HISTORY_PAGES; page += 1) {
    let result: MeetingProposalPage;
    try {
      result = await deps.listProposals(meetingId, undefined, HISTORY_PAGE_LIMIT, offset);
    } catch (error) {
      return {
        rows,
        complete: false,
        error: sanitizeErrorForDisplay(String(error)),
        nextOffset: offset,
      };
    }
    const items = Array.isArray(result?.items) ? result.items : [];
    rows.push(...items.map(meetingProposalHistoryRow));
    if (!result?.truncated) {
      return { rows, complete: true, error: '', nextOffset: null };
    }
    const next = offset + items.length;
    if (items.length === 0 || next <= offset) {
      return {
        rows,
        complete: false,
        error: 'the proposal history page did not advance',
        nextOffset: offset,
      };
    }
    offset = next;
  }
  return {
    rows,
    complete: false,
    error: `the proposal history exceeded ${MAX_HISTORY_PAGES} pages`,
    nextOffset: offset,
  };
}

/**
 * Prove an expired occurrence tip. Only `expired` rows are eligible — a
 * `failed` row is a deliberate human retry, never an automatic re-raise.
 */
export function findExpiredOccurrenceTip(
  proposal: MeetingProposal,
  history: readonly ProposalHistoryRow[],
  context: ProposalValidationContext,
): string | null {
  const candidates: string[] = [];
  for (const row of history) {
    if (row.status !== 'expired') continue;
    if (history.some((other) => other.occurrenceId === row.id)) continue;
    const validation = validateProposalOccurrence(
      { ...proposal, occurrenceId: row.id },
      history,
      context,
    );
    if (validation.ok) candidates.push(row.id);
  }
  // Two valid tips for the same content/value is not a safe choice.
  return candidates.length === 1 ? candidates[0] : null;
}

// ── Reconciliation ───────────────────────────────────────────────────────────

/**
 * Follow EVERY P-12 cursor page. Reaching the page cap or losing `nextCursor`
 * returns `truncated: true`; it never claims the meeting was fully reconciled.
 */
export async function reconcileMeetingProposalsToCompletion(
  meetingId: string,
  deps: MeetingTaskExtractionDeps,
  maxPages = MAX_RECONCILE_PAGES,
  signal?: AbortSignal,
): Promise<MeetingTaskReconcileSummary> {
  const summary: MeetingTaskReconcileSummary = {
    examined: 0,
    pending: 0,
    promoted: 0,
    expired: 0,
    skipped: 0,
    pages: 0,
    truncated: false,
    nextCursor: null,
    error: '',
    cancelled: false,
  };
  let cursor: string | undefined;
  const seenCursors = new Set<string>();
  for (let page = 0; page < maxPages; page += 1) {
    if (signal?.aborted) {
      summary.cancelled = true;
      summary.truncated = true;
      summary.nextCursor = cursor ?? null;
      summary.error = 'the reconciliation was cancelled before it completed';
      return summary;
    }
    let result: MeetingProposalReconcileResult;
    try {
      result = await deps.reconcile(meetingId, undefined, cursor);
    } catch (error) {
      summary.error = sanitizeErrorForDisplay(String(error));
      summary.truncated = true;
      return summary;
    }
    summary.pages += 1;
    summary.examined += Number(result?.examined ?? 0);
    summary.pending += Number(result?.pending ?? 0);
    summary.promoted += Number(result?.promoted ?? 0);
    summary.expired += Number(result?.expired ?? 0);
    summary.skipped += Number(result?.skipped ?? 0);
    if (!result?.truncated) {
      summary.truncated = false;
      summary.nextCursor = null;
      return summary;
    }
    if (!result.nextCursor) {
      summary.truncated = true;
      summary.nextCursor = null;
      summary.error = 'the reconciliation page was truncated but named no continuation cursor';
      return summary;
    }
    if (seenCursors.has(result.nextCursor)) {
      summary.truncated = true;
      summary.nextCursor = result.nextCursor;
      summary.error = 'the reconciliation cursor did not advance';
      return summary;
    }
    seenCursors.add(result.nextCursor);
    cursor = result.nextCursor;
    summary.nextCursor = cursor;
  }
  summary.truncated = true;
  summary.error = `the reconciliation exceeded ${maxPages} pages`;
  return summary;
}

// ── Orchestration ────────────────────────────────────────────────────────────

async function resolveMeetingRecord(
  request: MeetingTaskExtractionRequest,
  deps: MeetingTaskExtractionDeps,
  engine: MeetingTaskExtractionEngine,
): Promise<{ record: MeetingMinutes } | { failure: MeetingTaskExtractionResult }> {
  const explicitId = String(request.meetingId ?? '').trim();
  if (explicitId) {
    let record: MeetingMinutes | null;
    try {
      record = await deps.getMeeting(explicitId);
    } catch (error) {
      return {
        failure: emptyResult(
          request,
          engine,
          'unreadable-source',
          `The meeting-minutes source could not be read: ${sanitizeErrorForDisplay(String(error))}. Nothing was changed.`,
        ),
      };
    }
    if (!record) {
      return {
        failure: {
          ...emptyResult(request, engine, 'not-found', 'The meeting-minutes record was not found. Nothing was changed.'),
          meetingId: explicitId,
        },
      };
    }
    return { record };
  }
  let rows: MeetingMinutes[];
  try {
    rows = await deps.listMeetings(request.projectId);
  } catch (error) {
    return {
      failure: emptyResult(
        request,
        engine,
        'unreadable-source',
        `The meeting-minutes source could not be read: ${sanitizeErrorForDisplay(String(error))}. Nothing was changed.`,
      ),
    };
  }
  const resolution = resolveMinutesTarget(rows as MinutesCandidate[], {
    targetName: request.targetName,
    meetingDate: request.meetingDate,
  });
  if (resolution.kind === 'resolved') return { record: resolution.record as MeetingMinutes };
  if (resolution.kind === 'ambiguous') {
    return {
      failure: emptyResult(
        request,
        engine,
        'ambiguous',
        `${resolution.candidates.length} meeting-minutes records match. Name exactly one by id, title or meeting date. Nothing was changed.`,
      ),
    };
  }
  return {
    failure: emptyResult(
      request,
      engine,
      resolution.kind === 'missing-reference' ? 'missing-reference' : 'not-found',
      resolution.reason,
    ),
  };
}

function resolveEngine(request: MeetingTaskExtractionRequest, deps: MeetingTaskExtractionDeps): MeetingTaskExtractionEngine {
  if (request.engine === 'cloud' || request.engine === 'local') return request.engine;
  try {
    // ONE routing policy (`aiRouting`). "Not ollama" is not the cloud test: an
    // unknown/unsupported provider must stay local rather than be sent to a
    // cloud destination the policy never selected.
    return providerUsesCloud(deps.getConfiguredProvider()) ? 'cloud' : 'local';
  } catch {
    return 'local';
  }
}

/**
 * THE P-10 entry point. Reads one saved meeting, asks one provider for candidate
 * tasks, validates every candidate against its saved source, upserts eligible
 * proposals through P-8a, and reconciles through P-12. It writes no task,
 * decision, risk, RFI, link or meeting row.
 */
export async function extractMeetingTasks(
  request: MeetingTaskExtractionRequest,
  deps: MeetingTaskExtractionDeps = defaultMeetingTaskExtractionDeps(),
): Promise<MeetingTaskExtractionResult> {
  return boundExtractionResult(await runMeetingTaskExtraction(request, deps));
}

/** Apply the ONE display bound to every result path, including early refusals. */
function boundExtractionResult(result: MeetingTaskExtractionResult): MeetingTaskExtractionResult {
  const needsReviewTotal = result.needsReview.length;
  result.needsReviewTotal = needsReviewTotal;
  result.needsReview = result.needsReview.slice(0, MAX_NEEDS_REVIEW_ITEMS);
  result.needsReviewOmitted = Math.max(0, needsReviewTotal - result.needsReview.length);

  const dateTotal = result.dateObservations.length;
  result.dateObservations = result.dateObservations.slice(0, MAX_DATE_OBSERVATIONS);
  result.dateObservationsOmitted = Math.max(0, dateTotal - result.dateObservations.length);
  return result;
}

async function runMeetingTaskExtraction(
  request: MeetingTaskExtractionRequest,
  deps: MeetingTaskExtractionDeps,
): Promise<MeetingTaskExtractionResult> {
  const engine = resolveEngine(request, deps);
  const resolved = await resolveMeetingRecord(request, deps, engine);
  if ('failure' in resolved) return resolved.failure;
  const record = resolved.record;
  const meetingId = String(record.id ?? '').trim();
  const meetingProjectId = String(record.projectId ?? '').trim();
  const meetingDay = minutesDay(record);
  const meetingLabel = meetingLabelOf(record);

  if (!meetingId) {
    return emptyResult(
      request,
      engine,
      'unreadable-source',
      'The saved meeting-minutes row has no identity, so no proposal was created. Nothing was changed.',
    );
  }
  if (!meetingProjectId) {
    return {
      ...emptyResult(request, engine, 'no-project', 'The meeting has no project binding. Nothing was changed.'),
      meetingId,
      meetingLabel,
    };
  }
  const requestedProjectId = String(request.projectId ?? '').trim();
  if (requestedProjectId && requestedProjectId !== meetingProjectId) {
    return {
      ...emptyResult(
        request,
        engine,
        'project-mismatch',
        'The meeting belongs to a different project than the one this extraction was requested for. Nothing was changed.',
      ),
      meetingId,
      meetingLabel,
      projectId: requestedProjectId,
    };
  }
  let project: Project | null;
  try {
    project = await deps.getProject(meetingProjectId);
  } catch (error) {
    return {
      ...emptyResult(
        request,
        engine,
        'project-unreadable',
        `The meeting project could not be read: ${sanitizeErrorForDisplay(String(error))}. No proposal was created. Nothing was changed.`,
      ),
      meetingId,
      meetingLabel,
      projectId: meetingProjectId,
    };
  }
  if (!project) {
    return {
      ...emptyResult(
        request,
        engine,
        'project-not-found',
        'The meeting project does not exist, so no proposal was created. Nothing was changed.',
      ),
      meetingId,
      meetingLabel,
      projectId: meetingProjectId,
    };
  }
  if (!meetingDataIsReadable(record)) {
    return {
      ...emptyResult(
        request,
        engine,
        'unreadable-source',
        'The saved meeting-minutes content is not readable, so no candidate was sent to a model. Nothing was changed.',
      ),
      meetingId,
      meetingLabel,
      projectId: meetingProjectId,
      projectName: String(project.name ?? ''),
    };
  }
  const authority = projectAuthority(project as any);
  if (!authority.canCreateProposal) {
    return {
      ...emptyResult(
        request,
        engine,
        'lifecycle-refused',
        lifecycleRefusal(authority.reason, String(project.name ?? '')),
      ),
      meetingId,
      meetingLabel,
      projectId: meetingProjectId,
      projectName: String(project.name ?? ''),
    };
  }

  // B7: validate the saved item STRUCTURE before identity resolution. A source
  // whose `items` is not an array is unreadable, not an empty meeting; malformed
  // array entries are refused individually in the candidate window.
  const sourceProbe = readRawMeetingCandidateView(record);
  if (sourceProbe.unreadable) {
    return {
      ...emptyResult(
        request,
        engine,
        'unreadable-source',
        `The saved meeting-minutes items cannot be read (${sourceProbe.unreadableReason}), so no candidate was sent to a model. Nothing was changed.`,
      ),
      meetingId,
      meetingLabel,
      projectId: meetingProjectId,
      projectName: String(project.name ?? ''),
    };
  }

  const window = buildMeetingTaskCandidateWindow(record, {
    candidateOffset: request.candidateOffset,
    candidateLimit: request.candidateLimit,
  });
  const base: MeetingTaskExtractionResult = {
    ...emptyResult(request, engine, 'ok', ''),
    meetingId,
    meetingLabel,
    meetingUpdatedAt: Number(record.updatedAt ?? 0) || null,
    projectId: meetingProjectId,
    projectName: String(project.name ?? ''),
    candidatesTotal: window.totalAdmitted,
    candidateOffset: window.candidateOffset,
    candidateLimit: window.candidateLimit,
    candidatesExamined: window.candidates.length,
    hasMoreCandidates: window.hasMore,
    nextCandidateOffset: window.nextCandidateOffset,
    needsReview: window.needsReview,
    needsReviewTotal: window.needsReview.length,
    needsReviewOmitted: 0,
    legacy: window.legacy,
    meetingDay,
  };

  if (window.legacy) {
    return {
      ...base,
      ok: false,
      outcome: 'legacy',
      message:
        'This meeting still uses the legacy minutes shape. It is report-only until the minutes are saved once and extracted again. Nothing was changed.',
    };
  }
  if (window.candidates.length === 0) {
    return {
      ...base,
      ok: true,
      outcome: 'no-candidates',
      message:
        window.needsReview.length > 0
          ? 'No saved item had both readable text and a saved identity, so no candidate was sent to the model. Save the minutes once and extract again.'
          : 'No admitted meeting items were found in this window.',
    };
  }

  const rawSource: RawMeetingSource = {
    id: meetingId,
    projectId: meetingProjectId,
    meetingDate: meetingDay,
    items: window.view.items,
    legacy: window.legacy,
  };
  const historyLoad = await loadMeetingProposalHistory(meetingId, deps);
  const history = historyLoad.rows;
  base.history = {
    complete: historyLoad.complete,
    error: historyLoad.error,
    nextOffset: historyLoad.nextOffset,
  };
  base.historyComplete = historyLoad.complete;
  if (!historyLoad.complete) {
    // B6: an incomplete history cannot prove that an expired occurrence tip
    // does not exist. Report it, and do not let an unproven relationship become
    // a new original proposal.
    base.needsReview = [
      ...base.needsReview,
      {
        itemRef: '(proposal history)',
        itemNo: '',
        reason: `The full proposal history could not be read, so no expired occurrence was ruled out. ${historyLoad.error}${
          historyLoad.nextOffset != null
            ? ` Continue from offset ${historyLoad.nextOffset}.`
            : ''
        }`,
      },
    ];
    base.needsReviewTotal = base.needsReview.length;
  }

  const prompt = buildMeetingTaskExtractionPrompt({
    meetingTitle: String(record.title || record.meetingTitle || ''),
    meetingDate: meetingDay,
    meetingNo: String(record.meetingNo ?? ''),
    projectName: String(project.name ?? ''),
    projectNumber: String((project as any).projectNr ?? ''),
    language: String(record.language ?? ''),
    candidates: window.candidates,
  });

  if (request.signal?.aborted) {
    return {
      ...base,
      ok: false,
      outcome: 'cancelled',
      message: 'The extraction was cancelled before any provider call; nothing was sent and nothing was written.',
    };
  }

  let replyText = '';
  let finishReason: string | undefined;
  let completionTokens: number | undefined;
  let providerLabel = '';
  let modelLabel = '';
  let recipients: CloudRecipient[] = [];
  let consentOutcome = '';

  if (engine === 'cloud') {
    recipients = deps.getRecipients();
    if (recipients.length === 0) {
      return {
        ...base,
        ok: false,
        outcome: 'no-cloud-destination',
        message:
          'No cloud destination is configured, so the meeting was not sent anywhere. Nothing was changed.',
      };
    }
    const primary = recipients[0];
    const provider = deps.getConfiguredProvider();
    const consentRequest = buildCloudDispatchRequest({
      provider,
      cloudProvider: primary.provider,
      cloudModel: primary.model,
      recipients,
      conversationId: request.conversationId ?? meetingExtractionConversationId(meetingId),
      projectId: meetingProjectId,
      projectName: String(project.name ?? ''),
      trigger: 'meeting_extraction',
      surface: request.surface ?? 'headless',
      content: prompt.user,
      documentIds: [meetingId],
      documentNames: [meetingLabel],
      payload: [{ role: 'user', content: prompt.user }],
      messageCount: 1,
    });
    let gate: CloudConsentGateResult;
    try {
      gate = await deps.authorize(consentRequest, request.signal);
    } catch (error) {
      return {
        ...base,
        ok: false,
        outcome: request.signal?.aborted ? 'cancelled' : 'consent-failed',
        message: request.signal?.aborted
          ? 'The extraction was cancelled; nothing was sent and nothing was written.'
          : `The cloud authorization could not be completed: ${sanitizeErrorForDisplay(String(error))}. Nothing was sent and nothing was changed.`,
        provider: {
          engine,
          provider: primary.provider,
          model: primary.model,
          recipients,
          consentOutcome: 'error',
        },
      };
    }
    consentOutcome = gate.outcome;
    providerLabel = primary.provider;
    modelLabel = primary.model;
    if (!gate.allowed || !gate.authorization) {
      return {
        ...base,
        ok: false,
        outcome: gate.outcome === 'cancelled' ? 'cancelled' : `consent-${gate.outcome}`,
        message:
          gate.notice ??
          'No cloud authorization was granted, so nothing was sent to the cloud model. Nothing was changed.',
        provider: {
          engine,
          provider: providerLabel,
          model: modelLabel,
          recipients,
          consentOutcome,
        },
      };
    }
    const authorization: TurnCloudAuthorization = gate.authorization;
    // The grant is the routing contract: dispatch to ITS recipients, never to
    // a broader list the consent request happened to contain.
    recipients = authorization.recipients ?? recipients;
    // B5: the grant must STILL be active immediately before content leaves.
    // Expired, revoked, or invalidated by a changed provider/model/destination
    // is a hard stop with no fallback to an unauthorized provider.
    let authorizationActive = false;
    try {
      authorizationActive = deps.isAuthorizationActive(authorization);
    } catch {
      authorizationActive = false;
    }
    if (!authorizationActive) {
      return {
        ...base,
        ok: false,
        outcome: 'consent-inactive',
        message:
          'The cloud authorization is no longer active (it may have expired, been revoked, or the destination changed), so the meeting was not sent anywhere. Nothing was changed.',
        provider: {
          engine,
          provider: providerLabel,
          model: modelLabel,
          recipients,
          consentOutcome: `${consentOutcome}:inactive`,
        },
      };
    }
    try {
      const response = await deps.chatCloud({
        system: prompt.system,
        user: prompt.user,
        allowedRecipients: recipients,
        signal: request.signal,
        maxTokens: MEETING_TASK_EXTRACTION_MAX_TOKENS,
      });
      replyText = String(response.text ?? '');
      finishReason = response.finishReason;
      completionTokens = response.completionTokens;
      if (response.model) modelLabel = response.model;
      // D3: attribute the answer to the provider that actually answered after
      // an approved fallback, not to the configured primary.
      if (response.provider) providerLabel = response.provider;
    } catch (error) {
      return {
        ...base,
        ok: false,
        outcome: request.signal?.aborted ? 'cancelled' : 'provider-failed',
        message: request.signal?.aborted
          ? 'The extraction was cancelled; nothing was written.'
          : `The cloud provider request failed: ${sanitizeErrorForDisplay(
              explainCloudFailure(error, modelLabel),
            )}. Nothing was changed.`,
        provider: {
          engine,
          provider: providerLabel,
          model: modelLabel,
          recipients,
          consentOutcome,
        },
      };
    }
  } else {
    providerLabel = 'local';
    try {
      const response = await deps.chatLocal({
        system: prompt.system,
        user: prompt.user,
        signal: request.signal,
      });
      replyText = String(response.text ?? '');
    } catch (error) {
      return {
        ...base,
        ok: false,
        outcome: request.signal?.aborted ? 'cancelled' : 'provider-failed',
        message: request.signal?.aborted
          ? 'The extraction was cancelled; nothing was written.'
          : `The local model request failed: ${sanitizeErrorForDisplay(String(error))}. Nothing was changed.`,
        provider: {
          engine,
          provider: providerLabel,
          model: modelLabel,
          recipients: [],
          consentOutcome: '',
        },
      };
    }
  }

  if (request.signal?.aborted) {
    return {
      ...base,
      ok: false,
      outcome: 'cancelled',
      message: 'The extraction was cancelled; nothing was written.',
    };
  }

  const parsed = parseMeetingTaskExtractionReply(
    replyText,
    window.candidateOffset + 1,
    window.candidates.length,
    {
      finishReason,
      completionTokens,
      maxTokens: MEETING_TASK_EXTRACTION_MAX_TOKENS,
    },
  );
  if (!parsed.ok) {
    const result = {
      ...base,
      ok: false,
      outcome: parsed.code,
      message:
        parsed.code === 'truncated'
          ? 'The model reply was cut off at the output limit, so no proposal was stored. Try a smaller candidate window.'
          : parsed.code === 'empty_response'
            ? 'The model returned an empty reply, so no proposal was stored.'
            : 'The model reply could not be read as the required JSON, so no proposal was stored.',
    };
    result.reconcile = null;
    return result;
  }

  const result: MeetingTaskExtractionResult = {
    ...base,
    ok: true,
    outcome: 'ok',
    message: '',
    provider: {
      engine,
      provider: providerLabel,
      model: modelLabel,
      recipients,
      consentOutcome,
    },
    historyComplete: historyLoad.complete,
  };

  const byNumber = new Map(window.candidates.map((candidate) => [candidate.candidateNumber, candidate]));
  // ONE saved item may support MORE THAN ONE action. What must stay unique is
  // the EVIDENCE each proposal cites, not the item: a quote resolves to exactly
  // one canonical offset in the item, and that offset is what the P-6/P-8a
  // identity is built from. Two actions with distinct quotes are two identities;
  // the same quote reused for a different action is not a second identity and is
  // refused here rather than silently superseding the first row.
  const evidenceByOffset = new Map<string, string>();
  const actionByTitle = new Map<string, number>();
  const identityKey = (candidateNumber: number, value: string | number) =>
    `${candidateNumber}\u0000${value}`;
  const dateObservations: MeetingDateObservation[] = [];
  let cancelledBeforeMoreWrites = false;

  for (const rejection of parsed.rejected) {
    const candidate = rejection.candidate != null ? byNumber.get(rejection.candidate) : undefined;
    result.refusals.push({
      candidateNumber: rejection.candidate,
      itemToken: candidate?.itemToken ?? '',
      code: rejection.code,
      reason: rejection.reason,
      needsReview: false,
    });
  }

  for (const reply of parsed.items) {
    const candidate = byNumber.get(reply.candidate);
    if (!candidate) {
      result.refusals.push({
        candidateNumber: reply.candidate,
        itemToken: '',
        code: 'candidate_unknown',
        reason: 'the model named a candidate that is not in this window',
        needsReview: false,
      });
      continue;
    }

    const quote = resolveQuoteAnchor(candidate.itemText, reply.quote);
    if (!quote.ok) {
      result.refusals.push({
        candidateNumber: reply.candidate,
        itemToken: candidate.itemToken,
        code: quote.code,
        reason: quote.reason,
        needsReview: false,
      });
      continue;
    }
    const title = String(reply.title ?? '').trim();
    if (!title) {
      result.refusals.push({
        candidateNumber: reply.candidate,
        itemToken: candidate.itemToken,
        code: 'title_required',
        reason: 'a task proposal needs a title',
        needsReview: false,
      });
      continue;
    }
    if (scalarLength(title) > MAX_TITLE_CHARS) {
      result.refusals.push({
        candidateNumber: reply.candidate,
        itemToken: candidate.itemToken,
        code: 'title_too_long',
        reason: `the title is longer than ${MAX_TITLE_CHARS} characters`,
        needsReview: false,
      });
      continue;
    }

    const hedged = reply.certainty === 'hedged' || containsHedging(quote.quote);
    if (hedged) {
      result.reportOnly.push({
        candidateNumber: reply.candidate,
        itemToken: candidate.itemToken,
        quote: quote.quote,
        title,
        certainty: 'hedged',
      });
      continue;
    }

    const fields = resolveMeetingCandidateFields({
      candidate,
      meetingDay,
      modelAssignee: reply.assignee,
      modelDatePhrase: reply.datePhrase,
    });
    if (fields.date) dateObservations.push(fields.date);
    if (fields.needsReview) {
      result.counts.needs_review = (result.counts.needs_review ?? 0) + 1;
      result.refusals.push({
        candidateNumber: reply.candidate,
        itemToken: candidate.itemToken,
        code: 'needs_review',
        reason: fields.needsReview,
        needsReview: true,
        ...(fields.date ? { date: fields.date } : {}),
      });
      continue;
    }

    // B6: without a COMPLETE proposal history, an expired occurrence tip might
    // exist beyond the last page. A new "original" proposal would then duplicate
    // work the meeting already raised. Refuse to guess; keep the evidence.
    if (!historyLoad.complete) {
      result.counts.history_incomplete = (result.counts.history_incomplete ?? 0) + 1;
      result.refusals.push({
        candidateNumber: reply.candidate,
        itemToken: candidate.itemToken,
        code: 'history_incomplete',
        reason: `The full proposal history could not be read, so an expired occurrence cannot be ruled out and no proposal was stored. ${historyLoad.error}${
          historyLoad.nextOffset != null
            ? ` Continue from offset ${historyLoad.nextOffset}.`
            : ''
        }`,
        needsReview: true,
        ...(fields.date ? { date: fields.date } : {}),
      });
      continue;
    }

    // B8: a cancellation between candidates stops before the next write. Rows
    // already committed are NOT rolled back; they are reported below.
    if (request.signal?.aborted) {
      result.counts.cancelled = (result.counts.cancelled ?? 0) + 1;
      result.refusals.push({
        candidateNumber: reply.candidate,
        itemToken: candidate.itemToken,
        code: 'cancelled',
        reason:
          'The extraction was cancelled before this proposal was stored; no further proposal was written.',
        needsReview: false,
        ...(fields.date ? { date: fields.date } : {}),
      });
      cancelledBeforeMoreWrites = true;
      break;
    }

    // ── P-6 validation (the pure contract) ─────────────────────────────────
    const occurrenceId =
      historyLoad.complete && result.historyComplete
        ? findExpiredOccurrenceTip(
            {
              ...buildMeetingTaskProposal({
                candidate,
                meetingId,
                projectId: meetingProjectId,
                meetingDay,
                meetingUpdatedAt: Number(record.updatedAt ?? 0) || undefined,
                reply,
                quote,
                certainty: reply.certainty === 'confirmed' ? 'confirmed' : 'likely',
                fields,
                occurrenceId: '',
                extractionEngine: engine,
                createdAt: deps.now(),
              }),
            },
            history,
            {
              projectId: meetingProjectId,
              meeting: rawSource,
              persistedItemIds: window.view.persistedItemIds,
              history,
            },
          )
        : '';

    const proposal = buildMeetingTaskProposal({
      candidate,
      meetingId,
      projectId: meetingProjectId,
      meetingDay,
      meetingUpdatedAt: Number(record.updatedAt ?? 0) || undefined,
      reply,
      quote,
      certainty: reply.certainty === 'confirmed' ? 'confirmed' : 'likely',
      fields,
      occurrenceId: occurrenceId ?? '',
      extractionEngine: engine,
      createdAt: deps.now(),
    });
    const context: ProposalValidationContext = {
      projectId: meetingProjectId,
      meeting: rawSource,
      persistedItemIds: window.view.persistedItemIds,
      history,
    };
    const validation = validateMeetingProposal(proposal, context);
    if (!validation.ok) {
      result.refusals.push({
        candidateNumber: reply.candidate,
        itemToken: candidate.itemToken,
        code: validation.code,
        reason: validation.reason,
        needsReview: validation.code === 'token_invalid' || validation.code === 'item_text_ambiguous',
      });
      continue;
    }

    // ── Batch identity: distinct evidence, distinct action ──────────────────
    // Settled AFTER the proposal is proven actionable, so a refused entry never
    // reserves an identity. Both keys are scoped to this candidate so the same
    // title from a different saved item stays independent.
    const canonicalTitle = normaliseItemText(title);
    const offsetKey = identityKey(reply.candidate, validation.canonical.quoteOffset);
    const usedOffset = evidenceByOffset.get(offsetKey);
    if (usedOffset !== undefined) {
      const sameAction = usedOffset === canonicalTitle;
      result.refusals.push({
        candidateNumber: reply.candidate,
        itemToken: candidate.itemToken,
        code: sameAction ? 'candidate_duplicate' : 'evidence_reused',
        reason: sameAction
          ? 'the model returned the same action twice from the same evidence'
          : 'a different action for this saved item cited the identical evidence quote; quote the phrase that states this action',
        needsReview: false,
      });
      continue;
    }
    const titleKey = identityKey(reply.candidate, canonicalTitle);
    if (actionByTitle.has(titleKey)) {
      result.refusals.push({
        candidateNumber: reply.candidate,
        itemToken: candidate.itemToken,
        code: 'duplicate_action',
        reason:
          'the model returned the same action more than once for this saved item; one proposal was stored',
        needsReview: false,
      });
      continue;
    }

    const upsertData = buildMeetingProposalUpsertData(proposal, {
      quote: validation.canonical.quote,
      quoteOffset: validation.canonical.quoteOffset,
      fieldEvidence: validation.canonical.fieldEvidence,
    });
    try {
      const stored = await deps.upsert(upsertData);
      // The identity is claimed only once the write seam answered, so a failed
      // upsert cannot suppress a later legitimate entry in the same reply.
      evidenceByOffset.set(offsetKey, canonicalTitle);
      actionByTitle.set(titleKey, validation.canonical.quoteOffset);
      const disposition = String(stored?.disposition ?? 'failed');
      result.dispositions.push({
        candidateNumber: reply.candidate,
        itemToken: candidate.itemToken,
        title,
        disposition,
        proposalId: String(stored?.proposal?.id ?? ''),
        reason: String(stored?.reason ?? ''),
      });
      result.counts[disposition] = (result.counts[disposition] ?? 0) + 1;
    } catch (error) {
      result.counts.failed = (result.counts.failed ?? 0) + 1;
      result.dispositions.push({
        candidateNumber: reply.candidate,
        itemToken: candidate.itemToken,
        title,
        disposition: 'failed',
        proposalId: '',
        reason: sanitizeErrorForDisplay(String(error)),
      });
    }
  }

  // ── P-12 reconciliation after the upserts ────────────────────────────────
  // B8: a cancellation before this point skips reconciliation entirely; a
  // cancellation BETWEEN pages stops there. Committed proposal rows and
  // committed reconciliation are reported as they are — never as rolled back.
  let cancelled = cancelledBeforeMoreWrites;
  if (request.signal?.aborted) {
    cancelled = true;
    result.reconcile = null;
  } else {
    result.reconcile = await reconcileMeetingProposalsToCompletion(
      meetingId,
      deps,
      MAX_RECONCILE_PAGES,
      request.signal,
    );
    if (result.reconcile.cancelled) cancelled = true;
  }

  const storedCount = result.dispositions.length;
  const createdCount = result.counts.created ?? 0;
  const failedCount = result.counts.failed ?? 0;
  const conflictCount = result.counts.conflict ?? 0;
  const needsReviewCount = result.counts.needs_review ?? 0;
  const historyIncompleteCount = result.counts.history_incomplete ?? 0;

  const reconcileDetail = result.reconcile?.error
    ? ` Reconciliation did not complete: ${result.reconcile.error}`
    : '';
  if (result.reconcile?.error) {
    result.message =
      storedCount > 0
        ? `The proposal outcomes were recorded, but reconciliation did not complete: ${result.reconcile.error}`
        : `No proposal was stored, and reconciliation did not complete: ${result.reconcile.error}`;
  }

  if (cancelled) {
    result.ok = false;
    result.outcome = 'cancelled';
    result.message =
      storedCount > 0
        ? `${storedCount} proposal outcome(s) were already recorded before the cancellation (${createdCount} created, ${failedCount} failed, ${conflictCount} conflicted). They are NOT rolled back; no further proposal or reconciliation page was attempted.${reconcileDetail}`
        : `The extraction was cancelled before any proposal was stored; nothing was written.${reconcileDetail}`;
  } else if (failedCount > 0 || conflictCount > 0 || historyIncompleteCount > 0) {
    result.outcome = 'partial';
    const parts = [
      `${createdCount} created`,
      `${failedCount} failed`,
      `${conflictCount} conflicted`,
      `${needsReviewCount} refused for review`,
      `${historyIncompleteCount} blocked by an incomplete proposal history`,
    ];
    result.message = `Partial extraction: ${parts.join(', ')}. Not every candidate became a stored proposal; the per-candidate outcomes are listed.${reconcileDetail}`;
  } else if (storedCount === 0 && result.refusals.length === 0 && result.reportOnly.length === 0) {
    result.outcome = 'no-proposals';
    result.message = result.message || 'The model found no task to extract. No proposal was stored.';
  } else if (storedCount === 0) {
    result.message =
      result.message ||
      'No candidate could become an actionable proposal; the refusals and report-only findings are listed. Nothing was changed.';
  } else if (!result.message) {
    result.message = `${storedCount} proposal outcome(s) recorded; ${result.refusals.length} candidate(s) refused.`;
  }

  result.coverageComplete =
    result.ok &&
    !result.hasMoreCandidates &&
    Boolean(result.reconcile) &&
    result.reconcile!.error === '' &&
    !result.reconcile!.truncated &&
    !result.reconcile!.cancelled &&
    result.historyComplete &&
    failedCount === 0 &&
    conflictCount === 0 &&
    !cancelled;
  if (result.ok && !result.coverageComplete && result.outcome !== 'partial') {
    result.outcome = 'partial';
  }

  result.dateObservations = dateObservations;

  return result;
}
