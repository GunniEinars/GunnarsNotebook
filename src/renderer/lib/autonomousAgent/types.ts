/**
 * Autonomous Agent Types — "Atlas mode"
 *
 * Defines the type system for the autonomous observe → plan → execute → report loop.
 * The agent tracks goals per project, observes project state, plans next steps,
 * executes them via toolExecutor, and reports results via eventBus.
 */

import type { ProjectOperatingProfile } from '../projectProfile';

// ── Goal & Step Types ────────────────────────────────────────────────────────

export interface AgentGoal {
  id: string;
  projectId: string;
  description: string;
  status: 'active' | 'completed' | 'blocked';
  createdAt: number;
  updatedAt: number;
  steps: AgentStep[];
}

export interface AgentStep {
  id: string;
  toolName: string;
  args: Record<string, unknown>;
  status: 'pending' | 'running' | 'completed' | 'failed';
  result?: StepResultData;
  /** Task ID this action is about — extracted from AI response for snooze support */
  relatedTaskId?: string;
}

export interface StepResultData {
  success: boolean;
  content: string;
  error?: string;
  metadata?: Record<string, unknown>;
}

// ── Rich Task Item (actual content, not just counts) ─────────────────────────

/**
 * A single task with enough detail for the AI to reason about it specifically.
 */
export interface AgentTaskItem {
  id: string;
  title: string;
  status: string;
  priority: string | null;
  dueDate: string | null;
  /** Positive = days overdue. Only set for overdue tasks. */
  daysOverdue?: number;
  /** Days since last update. Only set for stalled tasks. */
  daysSinceUpdate?: number;
  /** Days until due. Only set for upcoming tasks. */
  daysUntilDue?: number;
  description?: string;
  /** Person or team this task is assigned to — used for portfolio overload detection */
  assignee?: string;
}

// ── Observation Types ────────────────────────────────────────────────────────

export interface AgentObservation {
  projectId: string;
  projectName: string;
  projectDescription?: string;
  /** Durable per-project facts (contract type, client, phase, priority notes) — never expires. */
  projectProfile?: ProjectOperatingProfile;

  taskSummary: {
    total: number;
    todo: number;
    inProgress: number;
    done: number;
    overdue: number;
  };
  deadlineSummary: {
    upcoming7d: number;
    upcoming30d: number;
    overdue: number;
  };
  docSummary: {
    kbCount: number;
    folderAttached: boolean;
    docCount: number;
  };
  briefSummary: {
    hasBrief: boolean;
    phase: string;
    lastUpdated: number | null;
  };
  stalledItems: number;
  recentChanges: number;

  /** Actual overdue task content — top 10, sorted by days overdue desc */
  overdueTasks: AgentTaskItem[];
  /** Actual stalled task content — top 8, no update in 7+ days, not done */
  stalledTasks: AgentTaskItem[];
  /** Tasks due within 7 days — top 8, sorted by due date asc */
  upcomingTasks: AgentTaskItem[];

  /** RFI (Request for Information) health */
  rfiSummary: {
    openCount: number;
    overdueCount: number;
    topOverdue: Array<{ id: string; subject: string; daysOverdue: number }>;
  };
  /** Transmittal health — from `transmittals` table (schema v18) via `transmittal:list` IPC */
  transmittalSummary: {
    pendingCount: number;
    topPending: Array<{ id: string; title: string; daysSent: number }>;
  };

  /** Budget & finance health (undefined if no finance data found) */
  financeHealth?: {
    budgetTotal: number;
    actualSpend: number;
    variancePercent: number; // positive = over budget
    overrun: boolean;        // variancePercent > 15
  };

  /** Risk register health */
  riskSummary?: {
    openCount: number;
    criticalCount: number; // riskScore >= 15
    highCount: number;     // riskScore >= 9 && < 15
    /**
     * Highest-scoring open risks, WITH ids. Counts alone told Atlas a project had
     * critical risks but gave it nothing to call update_risk with, so the only
     * reachable action was create_risk — i.e. duplicating a risk already logged.
     */
    topRisks: Array<{ id: string; title: string; score: number }>;
  };

  /** Submittal health */
  submittalSummary?: {
    pendingReviewCount: number; // submitted or under_review
    overdueCount: number;       // dueDate < now, not in terminal status
    /** Overdue submittals WITH ids, so update_submittal is actually callable. */
    topOverdue: Array<{ id: string; title: string; daysOverdue: number }>;
  };

  /**
   * Change Order / Tilkynning health — contract variations awaiting client decision.
   * From `change_orders` table via `co:list`. Tilkynningar (change notifications) live
   * in the same table and are included, flagged via isTilkynning.
   */
  changeOrderSummary?: {
    pendingCount: number;       // status submitted or under_review (awaiting client decision)
    stalePendingCount: number;  // pending and raised > 14 days ago with no decision
    pendingCostImpact: number;  // sum of costImpact across pending COs (unconfirmed revenue/scope)
    topPending: Array<{ id: string; label: string; costImpact: number; daysWaiting: number; isTilkynning: boolean }>;
  };

  /** Site photo documentation health */
  photoSummary?: {
    flaggedCount: number;        // photos manually flagged
    criticalSafetyCount: number; // photos whose AI analysis found high/critical safety concerns
  };

  /** Procurement (tendering) health */
  procurementSummary?: {
    packageCount: number;
    packagesAtRisk: number;      // package traffic-light = red
    bidsExpiringSoon: number;    // active bids with validity ≤ 14 days
    bidsExpired: number;         // active bids with validity in the past
    overdueQueries: number;      // bidder queries unanswered > 3 days
    /** human-readable top signals for the planning prompt */
    topSignals: string[];
  };

  /** Design coordination (Samræming) health — cross-discipline handoffs vs gates */
  coordinationSummary?: {
    interfaceCount: number;
    blockedCount: number;        // interfaces status=blocked (RED, hard dependency)
    overdueCount: number;        // interfaces past needed-by/gate date, not delivered (RED)
    dueSoonCount: number;        // interfaces due ≤ 7 days, not delivered (YELLOW)
    gateAtRiskCount: number;     // upcoming/active gates rolling up to a RED
    nextGate?: { name: string; daysUntil: number | null } | null;
    /** human-readable top signals for the planning prompt */
    topSignals: string[];
  };

  /**
   * Correspondence health — from `email_intel` (schema v19).
   *
   * The loop observed nine registers and read NONE of these four, so "what will
   * burn me this week?" was answered without ever looking at the inbox, the
   * meeting record, the deliverables board or the calendar. On the live
   * Menningarhúsið project that meant 18 email-intel rows and 34 notes were
   * invisible to Atlas while it re-nudged the same task fifteen times.
   */
  emailSummary?: {
    actionRequiredCount: number;
    urgentCount: number;
    /** Unactioned correspondence WITH ids, so update_* is callable on it. */
    topSignals: Array<{ id: string; subject: string; sender: string; daysOld: number; urgency: string }>;
  };

  /** Meeting commitments — from `meeting_minutes` (schema v21). */
  meetingSummary?: {
    recordedCount: number;
    daysSinceLast: number | null;
    /** Open action items carried out of recent minutes. */
    openActionItems: Array<{ meetingNo: string; text: string; owner: string }>;
  };

  /** Deliverables (Afurðir) — the drawings and documents actually owed. */
  deliverableSummary?: {
    openCount: number;
    overdueCount: number;
    topOverdue: Array<{ id: string; title: string; code: string; daysOverdue: number }>;
  };

  /** Calendar — meetings and milestones that are about to land. */
  calendarSummary?: {
    next7dCount: number;
    /** Upcoming events WITH ids so Atlas can reschedule or add an agenda. */
    upcoming: Array<{ id: string; title: string; daysUntil: number; type: string }>;
  };

  /**
   * Recorded connections between records (schema v25 `entity_links`).
   *
   * Without this Atlas can CREATE a link and then never read one back, so
   * downstream impact stays as inferable-from-prose as it was before the table
   * existed. "This RFI answer affects Monday's pour" is only derivable if the
   * edge is in front of it.
   */
  linkSummary?: {
    count: number;
    edges: Array<{ fromType: string; fromLabel: string; relation: string; toType: string; toLabel: string }>;
  };

  /** Urgency score — used to prioritise which project to process first */
  urgencyScore: number;

  /** Health score 0-100 (100 = perfect health). Shown on Dashboard. */
  healthScore: number;

  /**
   * 7-day health trend — populated from project_health_history table.
   * Gives Atlas trajectory context so it reasons about direction, not just today's snapshot.
   */
  healthTrend?: {
    /** Daily scores oldest→newest (up to 7 entries) */
    scores: number[];
    /** Score delta: today vs 7 days ago (positive = improving) */
    delta: number;
    direction: 'improving' | 'declining' | 'stable';
    /** Worst score in the window */
    worstScore: number;
    /** Number of consecutive days health has been declining */
    consecutiveDecliningDays: number;
  };

  /**
   * Incomplete action items from the last meeting minutes note.
   * Injected into Atlas planning so it can ask about follow-up before the next meeting.
   */
  incompleteActionItems?: Array<{ text: string; assignedTo?: string; dueDate?: string }>;
}

// ── Planning Types ───────────────────────────────────────────────────────────

export interface AgentPlan {
  goalId: string;
  steps: AgentStep[];
  reasoning: string;
  priority: number;
  /**
   * 3.79.30 — the RESOLVED target a human-approval request is about ("E2E-… —
   * Steypa á plötu"), carried on the plan because `plan_json` is persisted
   * verbatim by `agent_approval_save`. Without it a card restored after a
   * restart could only show the id, and the card's target line is the whole
   * point of asking. The executor never reads it.
   */
  targetLabel?: string;
  /**
   * M2-A — the app-computed numbers behind a calendar-sync approval: the ONE
   * destination project, eligible count and excluded count/reason. Persisted on
   * the plan (like `targetLabel`) so a card restored after a restart still
   * states the reviewed scope instead of re-deriving a generic sentence from
   * arguments alone. The executor never reads it.
   */
  syncApprovalSummary?: {
    projectName: string;
    eligibleCount: number;
    blockedCount: number;
    blockedReason?: string;
    alreadyCount: number;
    windowLabel: string;
  };
  /** 'ask' when Atlas wants human confirmation before acting */
  action?: 'execute' | 'ask';
  /** The yes/no question to present when action === 'ask' */
  question?: string;
}

export interface NoActionPlan {
  action: 'none';
  reasoning: string;
}

// ── Loop State ───────────────────────────────────────────────────────────────

export type AgentLoopState =
  | 'idle'
  | 'observing'
  | 'planning'
  | 'executing'
  | 'reporting'
  | 'paused'
  | 'stopped';

/**
 * Why the proactive loop is paused.
 *
 *  - `manual`    the operator pressed Pause. It NEVER auto-resumes.
 *  - `automatic` Atlas observed a real operator chat turn. It auto-resumes only
 *                after `autonomousAutoResumeMinutes` of inactivity AND while
 *                proactive monitoring is still explicitly enabled.
 */
export type ProactivePauseReason = 'manual' | 'automatic';

/**
 * The truthful runtime state the Dashboard and native acceptance read. It keeps
 * `disabled` (the permission), `stopped` (no run), the two pause reasons and the
 * cancellation phase separate, because collapsing them is what let the UI say
 * "Paused" for a manual pause that the old code would silently auto-resume.
 */
export type ProactiveRuntimeStatus =
  | 'disabled'
  | 'stopped'
  | 'running'
  | 'auto-paused'
  | 'manual-paused'
  | 'cancelling';

// ── Action Log ───────────────────────────────────────────────────────────────

export interface AgentActionLogEntry {
  id: string;
  timestamp: number;
  projectId: string;
  projectName: string;
  goalId: string;
  toolName: string;
  argsSummary: string;
  result: 'success' | 'failed' | 'skipped' | 'approval_needed';
  resultSummary: string;
  /** Task ID that this action was related to — enables snooze button in the UI */
  relatedTaskId?: string;
  /** AI reasoning for taking this action */
  reasoning?: string;
}

// ── Agent Approval Request ───────────────────────────────────────────────────

/**
 * A pending approval request from the autonomous agent.
 * Shown in the AutonomousAgentPanel for user to approve/reject.
 */
export interface AgentApprovalRequest {
  id: string;
  goalId: string;
  projectId: string;
  projectName?: string;
  toolName: string;
  args: Record<string, unknown>;
  reasoning: string;
  requestedAt: number;
  plan: AgentPlan;
}

// ── Tool Whitelist ───────────────────────────────────────────────────────────

/** Tools the autonomous agent is allowed to invoke */
export const AUTONOMOUS_TOOL_WHITELIST = new Set([
  // Core CRUD
  'create_task',
  'update_task',
  'create_event',
  'create_note',
  'update_project',
  // Project scaffold
  'scaffold_project_comprehensive',
  'refine_scaffold',
  'link_knowledge_base_to_project',
  // Read-only queries
  'list_tasks',
  'list_projects',
  'list_events',
  'list_notes',
  'get_project_context',
  'summarize_project',
  'folder_list',
  'folder_read_file',
  // Research & knowledge
  'web_search',
  'search_knowledge',
  // PM-specific writes (require approval)
  'create_rfi',
  'create_transmittal',
  'create_change_order',
  'create_risk',
  'create_submittal',
  'create_procurement_package',
  // PM-specific updates (no approval needed — updating existing records)
  'update_rfi',
  'update_risk',
  'update_submittal',
  'update_change_order',
  'update_transmittal',
  // Procurement bidder ops (no approval — low-stakes, like updating a record)
  'add_bidder',
  'update_bidder',
  'list_procurement',
  // Design coordination (Samræming): create_coordination_milestone is approval-gated;
  // create/update_interface + list are low-stakes handoff bookkeeping.
  'create_coordination_milestone',
  'create_interface',
  'update_interface',
  'list_coordination',
  // PM-specific reads (no approval needed)
  'list_rfis',
  'list_rfi',
  'list_risks',
  'list_submittals',
  'list_transmittals',
  'list_change_orders',
  // Communication
  'send_telegram_message',
  // Contact registry (read-only for agent)
  'list_contacts',
  // ── Correspondence, deliverables, calendar, impact links ──────────────────
  // These are not optional extras: the loop's OWN prompt instructs every one of
  // them, and a single non-whitelisted step rejects the WHOLE plan
  // (`planningLayer.ts` → "Disallowed tool proposed — rejecting whole plan").
  // So while these were missing, a cycle that correctly decided to file an
  // email, close out correspondence, re-date a late drawing, put an agenda on a
  // meeting or record a dependency threw away every action it had planned and
  // reported nothing — the inbox/calendar watchers fed Atlas signal it was told
  // to act on and then blocked the act. Instruction and capability must be
  // added together; see `loopToolReachability.test.ts`, which now fails if a
  // prompt names a tool the whitelist does not permit.
  'log_email',        // inboxWatcher block: "Use log_email to put it on the project record"
  'update_email',     // correspondence block: "Use update_email ... to mark one handled"
  'update_deliverable', // deliverables block: "Use update_deliverable ... to move status or re-date"
  'update_event',     // calendar block: "update_event with the [id:xxx] to add an agenda"
  'link_entities',    // impact-links + inbox blocks: "record it with link_entities"
  // Live Communications Intelligence: what Atlas has already READ and concluded
  // from the mailbox and calendar. Read-only, and the loop needs it — the mail
  // block stops re-printing an email whose meaning is now carried by a validated
  // analysis, so without this the cycle would see "already read by the
  // communications review" and have no way to ask what was concluded.
  'list_communications',
  // v3.67.0: the loop's own record of unresolved obligations. It may READ them
  // (a stuck cycle escalates more usefully when it can see what it is already
  // waiting on) and may SEARCH correspondence for the evidence behind one.
  // Deliberately NOT `resolve_open_loop` or `remember_project_alias`: resolution
  // is a person's decision, and aliases are learned from a user confirmation —
  // neither may drift unattended.
  'list_open_loops',
  'search_communications',
]);

/** Sorted array of all whitelisted tool names — importable for prompt building */
export const AUTONOMOUS_TOOL_WHITELIST_ARRAY = Array.from(AUTONOMOUS_TOOL_WHITELIST).sort();

/** Tools that require approval before autonomous execution (high-impact writes) */
export const APPROVAL_REQUIRED_TOOLS = new Set([
  'scaffold_project_comprehensive',
  'refine_scaffold',
  'create_project',
  'create_rfi',
  'create_transmittal',
  'create_change_order',
  'create_risk',
  'create_submittal',
  'create_procurement_package',
  'create_coordination_milestone',
]);

// ── Persistence Keys ────────────────────────────────────────────────────────

export const STORAGE_KEYS = {
  goals: 'autonomous_agent_goals',
  enabled: 'autonomous_agent_enabled',
  actionLog: 'autonomous_agent_log',
  dailyCount: 'autonomous_agent_daily_count',
  dailyCountDate: 'autonomous_agent_daily_count_date',
  sessionCount: 'autonomous_agent_session_count',
} as const;
