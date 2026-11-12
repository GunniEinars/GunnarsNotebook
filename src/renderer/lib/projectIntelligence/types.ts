/**
 * B2 — PROJECT INTELLIGENCE FOUNDATION: the roll-up contract.
 *
 * This module is READ-ONLY by construction. Every value in a
 * `ProjectOverview` is derived from persisted rows supplied by the gatherer;
 * nothing here calls IPC, a model, or the clock. The single clock reading is
 * passed in, so the same input always produces the same output.
 *
 * THE RULES THE TYPES ENCODE
 *
 *   • Unknown is a value, not a zero. A missing due date, an unrecognised
 *     status and an unread source are represented explicitly, never collapsed
 *     into "nothing is outstanding".
 *   • No project completion percentage exists. There is no canonical measure
 *     of project completion in the data model, so the roll-up reports COUNTS
 *     and refuses to invent a percentage from incomplete registers.
 *   • Every actionable item carries its canonical id and source table, so a
 *     later answer can cite it and a later write can resolve it.
 *   • Facts and computed priorities are separate blocks. `nextLook` is an
 *     application rule, not a model judgement and not a change.
 */

/** The canonical tables the roll-up reads. */
export const OVERVIEW_SOURCES = [
  'project',
  'tasks',
  'deliverables',
  'risks',
  'rfis',
  'change_orders',
  'meeting_minutes',
  'coordination_milestones',
  'coordination_interfaces',
  'entity_links',
] as const;

export type OverviewSource = (typeof OVERVIEW_SOURCES)[number];

/**
 * `status` is the compact roll-up; `briefing` adds recorded commitments and
 * correspondence; `review` adds the deterministic briefing PLUS meeting-action
 * reconciliation and bounded evidence selection.
 */
export type ProjectOverviewMode = 'status' | 'briefing' | 'review';

/** Sources only the briefing extension reads; their failures are UNKNOWN, never empty. */
export const BRIEFING_SOURCES = ['commitments', 'communications', 'mailbox_sync'] as const;

export type BriefingSource = (typeof BRIEFING_SOURCES)[number];

export interface BriefingSourceStatus {
  state: 'read' | 'failed';
  error?: string;
}

export interface BriefingEvidenceRef {
  source: 'commitments' | 'communications';
  id: string;
  label: string;
}

export interface BriefingCommitment {
  id: string;
  title: string;
  /** The persisted lifecycle status (`pending`, `paused`, `fired`, …). */
  status: string;
  statusLabel: string;
  kind: string;
  kindLabel: string;
  conditionType: string;
  conditionLabel: string;
  triggerKind: string;
  /**
   * `fireAt` from the row. For a conditional commitment this is when the
   * condition is EVALUATED, not a deadline; `scheduledIsEvaluation` says so.
   */
  scheduledAt: number | null;
  scheduledIsEvaluation: boolean;
  recurrenceLabel: string | null;
  missionStatus: string | null;
  missionStatusLabel: string | null;
  /**
   * P1-03 — the runtime-aware activation (`monitoring`, `saved`, `paused`, …),
   * or null when the caller had no runtime facts.
   */
  activation: string | null;
  dormancyReason: string | null;
  evidence: BriefingEvidenceRef;
}

export interface BriefingCommunication {
  id: string;
  timestamp: number;
  kind: string;
  senderName: string;
  senderEmail: string;
  subject: string;
  /** `pending` | `analyzed` | `failed` | `skipped`. */
  analysisState: string;
  analysisStored: boolean;
  analysisAt: number | null;
  associationState: string;
  evidence: BriefingEvidenceRef;
}

export type BriefingMailboxStateName = 'never_read' | 'read_ok' | 'read_failed' | 'unknown';

export interface BriefingMailboxState {
  state: BriefingMailboxStateName;
  /** When the provider was last ASKED (epoch ms), or null. */
  lastAttemptAt: number | null;
  /** The sync cursor/coverage boundary (epoch ms), or null. Never a freshness clock. */
  lastSuccessfulSyncAt: number | null;
  reason: string;
  catchUpIncompleteAt: number | null;
  catchUpIncompleteReason: string;
}

export interface BriefingRecency {
  windowDays: number;
  windowStart: number;
  /** Rows whose `createdAt` falls inside the window. */
  createdInWindow: number;
  /** Rows whose `updatedAt` falls inside the window (may overlap `createdInWindow`). */
  updatedInWindow: number;
  totalRows: number;
  /** Rows with no usable created/modified timestamp. */
  withoutTimestamps: number;
  baselineMode: 'none' | 'explicit' | 'recorded';
  baselineAt: number | null;
  /** Application-computed changes since a review baseline, or null when none. */
  changesSinceBaseline: number | null;
  deletionsDetectable: false;
}

/**
 * A durable PROJECT NOTE included in the deterministic briefing.
 *
 * `decision` is a CONSERVATIVE classification: true only when the note title
 * carries the documented decision marker (`Ákvörðun:` / `Decision:`). It never
 * means "approved", and the briefing says so. `excerpt` is the note's own
 * record text, bounded and collapsed — never model prose.
 */
export interface BriefingNote {
  id: string;
  title: string;
  excerpt: string;
  updatedAt: number | null;
  decision: boolean;
  evidence: { source: 'notes'; id: string; label: string };
}

export interface ProjectBriefing {
  mode: 'briefing';
  sources: {
    commitments: BriefingSourceStatus;
    communications: BriefingSourceStatus;
    mailbox: BriefingMailboxState;
    /**
     * Mailbox/sync state could not be read at all. Distinct from `mailbox.state
     * === 'unknown'`, which means the state WAS read but does not establish a
     * successful read.
     */
    mailboxState: BriefingSourceStatus;
    /**
     * Recorded project notes. Optional only so pre-existing hand-built
     * fixtures keep compiling; the production gather ALWAYS sets it, and an
     * absent value is rendered as "not read" rather than "none".
     */
    notes?: BriefingSourceStatus;
  };
  commitments: BriefingCommitment[];
  communications: BriefingCommunication[];
  /**
   * Project notes, bounded. The decisions-made section renders the `decision`
   * ones; ordinary notes are counted, never presented as decisions.
   */
  notes?: BriefingNote[];
  /** Ordinary notes that were read but are not decision notes. */
  notesOtherCount?: number;
  /** Total decision notes read, even beyond the bounded list. */
  decisionNotesTotal?: number;
  foreignNotesDropped?: number;
  foreignCommitmentsDropped: number;
  foreignCommunicationsDropped: number;
  recency: BriefingRecency;
  /** Briefing-only unknowns, appended to the existing UNKNOWN section. */
  unknowns: string[];
}

// ── Increment 1C — the evidence-grounded project review ─────────────────────
//
// The review is READ-ONLY and layered: the application computes the facts and
// the reconciliation; a model may later INTERPRET them. Nothing here is
// model-supplied, so a model can never overwrite a fact by asserting one.

/**
 * What the records say about ONE recorded meeting action.
 *
 * `unrepresented_candidate` is deliberately NOT "missing task": it means no
 * sufficiently supported task match was found. `uncertain` means the data
 * cannot decide. Only `represented` is positive evidence of a task.
 */
export type ReviewActionClassification =
  | 'represented'
  | 'unrepresented_candidate'
  | 'uncertain'
  | 'not_an_action';

/** How a task was matched to a recorded action. */
export type ReviewActionMatchBasis =
  | 'stored_reference'
  | 'proposal_link'
  | 'exact_text'
  | 'strong_text';

export interface ReviewActionMatch {
  taskId: string;
  taskTitle: string;
  taskStatus: string;
  basis: ReviewActionMatchBasis;
  /**
   * Corroborating facts — recorded, never a reason to match on their own.
   * An owner/date that agrees with a task does NOT prove two differently
   * described actions are the same obligation.
   */
  corroboration: Array<'owner' | 'due_date'>;
}

export interface ReviewActionItem {
  meetingId: string;
  meetingLabel: string;
  /** `YYYY-MM-DD` of the meeting, or '' when the record has no usable day. */
  meetingDay: string;
  /** The saved item token (`id:…` / `no:…`), or '' when the item has none. */
  itemToken: string;
  /** Human audit locator from the saved item (tier, itemNo, topic). */
  itemRef: string;
  itemNo: string;
  /** The recorded action text, verbatim (bounded). */
  text: string;
  /** The recorded action owner, verbatim, or ''. */
  owner: string;
  /** The recorded required date (`YYYY-MM-DD`), or ''. */
  requiredDate: string;
  classification: ReviewActionClassification;
  representedBy: ReviewActionMatch | null;
  /** Why the classification is uncertain, or why a candidate is only a candidate. */
  uncertaintyReason: string;
  /** An existing stored meeting proposal for this item (any status), or null. */
  proposal: { id: string; status: string } | null;
}

/** A read-only evidence reference used inside the review. */
export interface ReviewEvidenceRef {
  source: 'meeting_minutes' | 'action_proposals' | 'tasks';
  id: string;
  label: string;
}

/** An application-computed item that deserves attention (a suggestion, not a fact). */
export interface ReviewAttentionItem {
  code:
    | 'unrepresented_action_due'
    | 'unrepresented_action'
    | 'unreadable_meeting'
    | 'reconciliation_unavailable';
  label: string;
  detail: string;
  evidence: ReviewEvidenceRef[];
}

export interface ReviewSourceStatus {
  state: 'read' | 'failed';
  error?: string;
}

/** The bounded evidence selection the review (and an authorised model) may use. */
/**
 * HOW a statement is supported. The four states the owner's brief requires,
 * kept apart from `kind` so the answer cannot present an inference as a
 * verified fact:
 *   • verified_source_fact — a reading of a cited passage;
 *   • inference — a conclusion supported by the cited evidence but not stated;
 *   • open_question — the evidence cannot decide;
 *   • missing_or_outdated_source — the source is absent, unreadable or older
 *     than the status being described.
 */
export type ReviewClaimBasis =
  | 'verified_source_fact'
  | 'inference'
  | 'open_question'
  | 'missing_or_outdated_source';

/**
 * The exact scope of the meeting-action reconciliation. The live G9 answer
 * attributed the 79/24 totals to meeting 004 alone although the application
 * computes them across every register meeting. Carrying the scope in the packet
 * and in the rendered caveat prevents that error from being invisible.
 */
export interface ReviewReconciliationScope {
  meetingsConsidered: number;
  meetingDates: string[];
  meetingLabels: string[];
  recorded: number;
  represented: number;
  unrepresented: number;
  uncertain: number;
  notAction: number;
}

/**
 * Application-computed drawing/revision freshness. This is NOT a model claim:
 * it compares the dates and naming tokens of the sources that were actually
 * read. It exists because a project can keep an old approved drawing while its
 * newer records use newer names, and the answer must not present the old naming
 * as current design truth.
 */
export interface SourceFreshnessAssessment {
  /** Newest readable source date in the analysed set (ISO), or null. */
  newestSourceDate: string | null;
  newestSourceLabel: string | null;
  /** Newest source that carries readable wall/drawing naming (ISO), or null. */
  newestWallNamingDate: string | null;
  newestWallNamingSourceLabel: string | null;
  /** Explicit approval date stated inside a drawing (ISO), when present. */
  wallNamingApprovalDate: string | null;
  /** Revision / wall / phase tokens found in the readable drawing sources. */
  namingTokens: string[];
  /** True when a revision-like token newer than the oldest drawing is present. */
  newerRevisionPresent: boolean;
  /** The newer revision-like tokens found, if any. */
  newerRevisionTokens: string[];
  /** The app cannot verify the current design baseline from readable sources. */
  currentDesignBaselineVerified: boolean;
  /** Physical demolition/work is named in the project records. */
  physicalWorkMentioned: boolean;
  /** A read source explicitly states physical work has begun. */
  physicalExecutionConfirmed: boolean;
  /** App-authored reasons, in both supported answer languages. */
  reasonIs: string;
  reasonEn: string;
  /** Citable sources the assessment used. */
  sources: Array<{ id: string; type: string; label: string }>;
}

export interface ReviewEvidenceSelection {
  profile: 'project_brief' | 'project_analysis';
  budgetChars: number;
  usedChars: number;
  selectedTotal: number;
  /**
   * The canonical ids the rendered evidence actually contains. This is the
   * ONLY citation vocabulary an interpretation may use, and every id is from
   * a project-scoped read.
   */
  sourceIds: string[];
  sections: Array<{ key: string; title: string; rows: number }>;
  /** Types the budget pushed out (the bundle says so in its own text too). */
  omittedTypes: string[];
  truncatedSections: string[];
  /** Sources the evidence collector could not read at all. */
  unavailable: string[];
  /**
   * Every Notebook linked to the project, with its document count. Present for
   * a broad analysis so the answer can state its source coverage instead of
   * implying that the first Notebook was the whole project.
   */
  notebooks?: Array<{ id: string; name: string; documentCount: number }>;
}

export interface ProjectReview {
  mode: 'review';
  sources: {
    meeting_minutes: ReviewSourceStatus;
    action_proposals: ReviewSourceStatus;
  };
  /** Meeting records in scope that were examined. */
  meetingsConsidered: number;
  /** Meeting records whose saved items blob could not be read. */
  meetingsUnreadable: number;
  /** Meeting records still in the legacy `decisions`/`actionItems` shape. */
  legacyMeetings: number;
  /** Saved items that are structurally unreadable (not an object, no text). */
  malformedItems: number;
  items: ReviewActionItem[];
  /** Items beyond the listing bound; the totals below count every one. */
  itemsOmitted: number;
  totals: {
    recorded: number;
    represented: number;
    unrepresented: number;
    uncertain: number;
    notAction: number;
  };
  attention: ReviewAttentionItem[];
  evidence: ReviewEvidenceSelection;
  unknowns: string[];
}

export interface EvidenceRef {
  source: Exclude<OverviewSource, 'entity_links'>;
  id: string;
  label: string;
}

/** A durable position used to answer "what changed since the previous review". */
export interface ReviewMark {
  at: number;
  id: string;
}

export type ReviewBaseline =
  | { mode: 'none' }
  | { mode: 'explicit'; at: number }
  | { mode: 'recorded'; mark: ReviewMark };

export interface SourceReadFailure {
  source: OverviewSource;
  error: string;
}

// ── Input rows (loose: IPC rows are `any` at the transport boundary) ──────────

export interface OverviewProject {
  id: string;
  name: string;
  status?: string | null;
  lifecycle?: string | null;
  startDate?: number | null;
  endDate?: number | null;
  budget?: number | null;
  projectNr?: string | null;
  metadata?: Record<string, unknown> | null;
  createdAt?: number | null;
  updatedAt?: number | null;
}

export interface OverviewTask {
  id: string;
  projectId?: string | null;
  title?: string | null;
  status?: string | null;
  priority?: string | null;
  assignee?: string | null;
  dueDate?: number | null;
  startDate?: number | null;
  dependencies?: string[] | null;
  tags?: string[] | null;
  completedAt?: number | null;
  createdAt?: number | null;
  updatedAt?: number | null;
}

export interface OverviewDeliverable {
  id: string;
  projectId?: string | null;
  code?: string | null;
  title?: string | null;
  type?: string | null;
  division?: string | null;
  phase?: string | null;
  status?: string | null;
  priority?: string | null;
  plannedStart?: number | null;
  plannedDue?: number | null;
  actualCompletedAt?: number | null;
  ownerUserId?: string | null;
  createdAt?: number | null;
  updatedAt?: number | null;
}

export interface OverviewRisk {
  id: string;
  projectId?: string | null;
  title?: string | null;
  status?: string | null;
  likelihood?: number | null;
  impact?: number | null;
  riskScore?: number | null;
  risk_score?: number | null;
  owner?: string | null;
  dueDate?: number | null;
  createdAt?: number | null;
  updatedAt?: number | null;
}

export interface OverviewRfi {
  id: string;
  projectId?: string | null;
  rfiNo?: string | null;
  subject?: string | null;
  status?: string | null;
  priority?: string | null;
  assignedTo?: string | null;
  dateRaised?: number | null;
  responseDue?: number | null;
  answeredAt?: number | null;
  answer?: string | null;
  response?: string | null;
  createdAt?: number | null;
  updatedAt?: number | null;
}

export interface OverviewChangeOrder {
  id: string;
  projectId?: string | null;
  coNumber?: string | null;
  title?: string | null;
  status?: string | null;
  dateRequired?: number | null;
  dateApproved?: number | null;
  costImpact?: number | null;
  createdAt?: number | null;
  updatedAt?: number | null;
}

export interface OverviewMeetingItem {
  id?: string | null;
  itemNo?: string | null;
  topic?: string | null;
  content?: string | null;
  actionBy?: string | null;
  dateRequired?: string | null;
}

export interface OverviewMeetingMinutes {
  id: string;
  projectId?: string | null;
  title?: string | null;
  meetingTitle?: string | null;
  meetingNo?: string | null;
  meetingDate?: string | null;
  data?: {
    date?: string | null;
    items?: OverviewMeetingItem[] | null;
  } | null;
  createdAt?: number | null;
  updatedAt?: number | null;
}

export interface OverviewCoordinationMilestone {
  id: string;
  projectId?: string | null;
  name?: string | null;
  sequence?: number | null;
  targetDate?: number | null;
  status?: string | null;
  createdAt?: number | null;
  updatedAt?: number | null;
}

export interface OverviewCoordinationInterface {
  id: string;
  projectId?: string | null;
  milestoneId?: string | null;
  providerLabel?: string | null;
  consumerLabel?: string | null;
  title?: string | null;
  status?: string | null;
  criticality?: number | null;
  neededBy?: number | null;
  owner?: string | null;
  data?: {
    linkedRfiId?: string | null;
    linkedRiskId?: string | null;
    linkedTaskId?: string | null;
  } | null;
  createdAt?: number | null;
  updatedAt?: number | null;
}

export interface OverviewEntityLink {
  id: string;
  projectId?: string | null;
  fromType?: string | null;
  fromId?: string | null;
  toType?: string | null;
  toId?: string | null;
  relation?: string | null;
  note?: string | null;
  createdAt?: number | null;
}

export interface ProjectOverviewInput {
  project: OverviewProject;
  tasks: OverviewTask[];
  deliverables: OverviewDeliverable[];
  risks: OverviewRisk[];
  rfis: OverviewRfi[];
  changeOrders: OverviewChangeOrder[];
  meetingMinutes: OverviewMeetingMinutes[];
  coordinationMilestones: OverviewCoordinationMilestone[];
  coordinationInterfaces: OverviewCoordinationInterface[];
  entityLinks?: OverviewEntityLink[];
  /** Fixed clock reading (ms). Required so the roll-up is deterministic. */
  now: number;
  /** What "previous review" means for this call. */
  baseline: ReviewBaseline;
  /** Sources whose read failed. Their sections are unknown, never empty. */
  sourceFailures?: SourceReadFailure[];
}

// ── Output ───────────────────────────────────────────────────────────────────

export type PhaseState = 'complete' | 'in_progress' | 'not_started' | 'closed' | 'unknown';

export interface PhaseRollup {
  name: string;
  taskCount: number;
  completedTaskCount: number;
  openTaskCount: number;
  overdueTaskCount: number;
  missingTaskDueCount: number;
  deliverableCount: number;
  deliveredCount: number;
  /**
   * Of `deliveredCount`, how many are `approved` rather than only `delivered`.
   * The two are separate product states; the phase roll-up reports both so it
   * cannot describe an approved deliverable as merely delivered (or the other
   * way round).
   */
  approvedDeliverableCount: number;
  openDeliverableCount: number;
  overdueDeliverableCount: number;
  missingDeliverableDueCount: number;
  cancelledDeliverableCount: number;
  unrecognisedStatusCount: number;
  nextDueAt: number | null;
  state: PhaseState;
  evidence: EvidenceRef[];
}

export interface OverviewItem {
  id: string;
  source: EvidenceRef['source'];
  label: string;
  status: string | null;
  dueAt: number | null;
  overdue: boolean;
  evidence: EvidenceRef;
  /**
   * The source register's own owner field, when it HAS one. This is a label for
   * presentation only ('assignee', 'owner', 'assigned to', 'action owner'); it
   * is never inferred and never populated for a register that does not carry the
   * field (deliverables, change orders, milestones).
   */
  ownerField?: 'assignee' | 'owner' | 'assigned to' | 'action owner';
  /** The verbatim owner value from the row, or null when the field is empty. */
  owner?: string | null;
}

export interface MilestoneItem extends OverviewItem {
  source: 'coordination_milestones';
  sequence: number | null;
  unknownStatus: boolean;
  missingDueDate: boolean;
}

export interface BlockedTaskItem extends OverviewItem {
  source: 'tasks';
  blockedBy: Array<{ id: string; label: string; kind: 'task' | 'rfi' | 'risk' | 'change_order' | 'coordination_interface'; overdue: boolean }>;
  explicitBlockedStatus: boolean;
  unknownReason: boolean;
  /** Dependency ids that are not rows of this project. */
  missingDependencyIds: string[];
}

export interface RiskItem extends OverviewItem {
  source: 'risks';
  level: 'critical' | 'high' | 'medium' | 'low';
  score: number;
  unknownStatus: boolean;
}

export interface DecisionItem extends OverviewItem {
  /** What kind of decision the record represents. */
  kind: 'rfi_awaiting' | 'rfi_close_out' | 'change_order' | 'coordination_interface' | 'meeting_action';
  detail: string;
}

export interface ChangeItem {
  source: EvidenceRef['source'];
  id: string;
  label: string;
  at: number;
  changeType: 'created' | 'updated';
}

export interface ChangeSummary {
  mode: 'none' | 'explicit' | 'recorded';
  baselineAt: number | null;
  baselineId: string | null;
  total: number;
  bySource: Partial<Record<EvidenceRef['source'], number>>;
  items: ChangeItem[];
  /** Deletions cannot be proven from a current-row read. */
  deletionsDetectable: false;
}

export interface DataWarning {
  code: string;
  severity: 'info' | 'warning' | 'conflict';
  message: string;
  evidence: EvidenceRef[];
}

export interface NextLookItem {
  code: string;
  label: string;
  detail: string;
  dueAt: number | null;
  evidence: EvidenceRef[];
}

export interface SourceCoverage {
  read: OverviewSource[];
  failed: SourceReadFailure[];
  foreignRowsDropped: Partial<Record<OverviewSource, number>>;
}

export interface ProjectOverview {
  readOnly: true;
  generatedAt: number;
  project: {
    id: string;
    name: string;
    projectNr: string | null;
    status: string;
    statusKnown: boolean;
    lifecycle: string;
    lifecycleKnown: boolean;
    startDate: number | null;
    endDate: number | null;
    endDateKnown: boolean;
    budget: number | null;
    operatingProfile: {
      contractType?: string;
      clientDisposition?: string;
      currentPhase?: string;
      priorityNotes?: string;
    } | null;
  };
  counts: {
    tasks: {
      total: number;
      open: number;
      completed: number;
      archived: number;
      overdue: number;
      explicitBlocked: number;
      dependencyBlocked: number;
      blocked: number;
      missingDueDate: number;
      missingAssignee: number;
      unrecognisedStatus: number;
    };
    deliverables: {
      total: number;
      open: number;
      delivered: number;
      approved: number;
      cancelled: number;
      overdue: number;
      missingDueDate: number;
      missingPhase: number;
      unrecognisedStatus: number;
    };
    risks: {
      total: number;
      open: number;
      closed: number;
      criticalOpen: number;
      highOpen: number;
      mediumOpen: number;
      lowOpen: number;
      overdueDueDate: number;
      missingOwner: number;
      unrecognisedStatus: number;
    };
    rfis: {
      total: number;
      awaiting: number;
      overdue: number;
      answeredNotClosed: number;
      terminal: number;
      missingResponseDue: number;
      unrecognisedStatus: number;
    };
    changeOrders: {
      total: number;
      pending: number;
      overdueDecision: number;
      pendingCostExposure: number;
      missingDecisionDate: number;
      unrecognisedStatus: number;
    };
    meetingMinutes: {
      total: number;
      latestAt: number | null;
      itemsWithRequiredDate: number;
      itemsPastRequiredDate: number;
      unparsedRequiredDate: number;
    };
    coordination: {
      milestonesTotal: number;
      milestonesOutstanding: number;
      milestonesOverdue: number;
      milestonesMissingTarget: number;
      interfacesTotal: number;
      interfacesBlocked: number;
      interfacesOverdue: number;
      interfacesMissingNeededBy: number;
    };
  };
  phases: PhaseRollup[];
  milestones: MilestoneItem[];
  outstandingDeliverables: OverviewItem[];
  overdue: {
    tasks: OverviewItem[];
    deliverables: OverviewItem[];
    risks: RiskItem[];
    rfis: OverviewItem[];
    changeOrders: OverviewItem[];
    coordination: OverviewItem[];
  };
  blockedTasks: BlockedTaskItem[];
  atRisk: RiskItem[];
  decisions: DecisionItem[];
  changesSince: ChangeSummary;
  dataWarnings: DataWarning[];
  /** True when the warning list hit its bound; the list is then incomplete. */
  dataWarningsTruncated: boolean;
  unknowns: string[];
  nextLook: NextLookItem[];
  coverage: SourceCoverage;
  /** Furthest `(updatedAt|createdAt, id)` among all rows read. */
  reviewMark: ReviewMark | null;
  /**
   * Present ONLY for a briefing-mode gather. When absent, the renderer emits
   * exactly the status-mode output it emitted before briefings existed.
   */
  briefing?: ProjectBriefing;
  /**
   * Present ONLY for a review-mode gather. The deterministic reconciliation of
   * recorded meeting actions and the bounded evidence selection.
   */
  review?: ProjectReview;
  /**
   * Present ONLY for a review-mode gather. TRANSIENT, in-memory input for an
   * authorised interpretation: the bounded evidence text, the deterministic
   * fact digest and the citation vocabulary. It MUST NOT be written to a
   * conversation row, a backup or any durable metadata — it is derived every
   * time from the same read.
   */
  reviewAnalysisInput?: {
    evidenceText: string;
    factsDigest: string;
    sources: Array<{ id: string; type: string; label: string }>;
    /** Linked Notebook coverage (application-authored; never a citation). */
    notebooks?: Array<{ id: string; name: string; documentCount: number }>;
    /** One real, readable document per linked Notebook (application-selected). */
    coverageSources?: Array<{
      id: string;
      type: 'document';
      label: string;
      notebookId: string;
      notebookName: string;
      excerpt: string;
      projectSpecific?: boolean;
    }>;
    latestMeetingDocument?: {
      id: string;
      label: string;
      notebookName: string;
      dateIso: string;
      excerpt: string;
    };
    meetingDocumentsNotInRegister?: Array<{
      id: string;
      label: string;
      notebookName: string;
      dateIso: string;
    }>;
    newestRegisterMeetingDateIso?: string;
    /** The exact reconciliation scope (meetings, totals) the answer must keep. */
    reconciliationScope?: ReviewReconciliationScope;
    /** Application-computed drawing/revision freshness. */
    sourceFreshness?: SourceFreshnessAssessment;
    /** A complete summary the app can render when the model's summary overstates. */
    deterministicSummary?: string;
    /** Deterministic next-step suggestions used only as a fallback. */
    deterministicPriorities?: string[];
  };
}
