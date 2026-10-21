/**
 * Reporting Layer — Surfaces autonomous agent results via eventBus + SQLite
 *
 * Every autonomous action is:
 *   1. Emitted as an eventBus event for real-time UI updates
 *   2. Persisted to SQLite via Tauri IPC (agent_log_add)
 *   3. Cached in-memory for synchronous reads (getActionLog / getRecentHistoryForProject)
 *
 * The in-memory cache keeps all existing callers synchronous while SQLite
 * provides durable cross-session persistence beyond localStorage limits.
 */

import { eventBus } from '../eventBus';
import { rowsOnLiveProjects } from '../projectVisibility';
import { tauriAdapter } from '../tauriAdapter';
import type { AgentPlan, AgentActionLogEntry, StepResultData } from './types';
import { STORAGE_KEYS } from './types';
import { appLog } from '../../store/useLogStore';
import { formatDateShort, formatTime } from '../dateFormat';
import { isOpenTask } from '../taskStatus';
import { isCriticalOpenRisk } from '../riskStatus';
import { formatCurrency } from '../currencyFormat';
import { getCurrentPresence } from './presenceTracking';
import { deliverToChat } from './atlasMessenger';
import { sendOsToast } from './osToast';
import { isAwaitingResponse, isOverdueRfi } from '../rfiStatus';
import { manageableProjects } from '../projectLifecycle';

const MAX_CACHE_ENTRIES = 200;

// Two reports of the *same* action (same project + tool + target + arg summary)
// within this window are treated as one. The autonomous loop can occasionally
// report a write twice — a reactive cycle racing the scheduled tick, or a 2-action
// plan whose steps differ only trivially — which showed as "two of everything at the
// same minute". The within-plan dedup (AutonomousAgent.uniqueSteps) only covers a
// single plan; this is the path-agnostic backstop at the single recording chokepoint.
const DEDUP_WINDOW_MS = 120_000;

// In-memory log — populated from SQLite on first load, updated on every write
let _cache: AgentActionLogEntry[] = [];
let _loaded = false;
let _loadPromise: Promise<void> | null = null;

/** Collapse duplicate actions (same project/tool/target/args within DEDUP_WINDOW_MS). */
function dedupeActions(entries: AgentActionLogEntry[]): AgentActionLogEntry[] {
  const kept: AgentActionLogEntry[] = [];
  for (const e of entries) {
    const dup = kept.some(
      (k) =>
        k.projectId === e.projectId &&
        k.toolName === e.toolName &&
        (k.relatedTaskId ?? '') === (e.relatedTaskId ?? '') &&
        k.argsSummary === e.argsSummary &&
        k.result === e.result &&
        Math.abs(k.timestamp - e.timestamp) < DEDUP_WINDOW_MS,
    );
    if (!dup) kept.push(e);
  }
  return kept;
}

// 2b-3B0-N3B-2B1A-R2 — module evaluation must be inert. The bootstrap load that
// used to run `void _loadFromSQLite()` here (issuing `agent_log_list` at import)
// is gone; NORMAL startup calls `ensureReportingLoaded()` explicitly, and
// FAILED/ACCEPTANCE/unresolved never load reporting history.
/**
 * Load the persisted action log into the in-memory cache.
 *
 * Single-flight: the first authorized caller performs the one `agent_log_list`
 * read; every later or concurrent caller shares the SAME promise. Importing this
 * module does NOT call it (2b-3B0-N3B-2B1A-R2).
 */
export function ensureReportingLoaded(): Promise<void> {
  if (_loaded) return Promise.resolve();
  if (!_loadPromise) {
    _loadPromise = _loadFromSQLite().finally(() => {
      _loadPromise = null;
    });
  }
  return _loadPromise;
}

async function _loadFromSQLite(): Promise<void> {
  try {
    const rows = await tauriAdapter.invoke<AgentActionLogEntry[]>(
      'agent_log_list',
      { limit: MAX_CACHE_ENTRIES }
    );
    if (Array.isArray(rows)) {
      // Dedupe on load so pre-existing duplicates (logged before the recording-layer
      // guard existed) don't keep inflating today's count / the briefing card.
      _cache = dedupeActions(rows);
    }
  } catch {
    // SQLite not ready yet (first launch before schema v4) — fall back to localStorage
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.actionLog);
      if (raw) _cache = dedupeActions(JSON.parse(raw) as AgentActionLogEntry[]);
    } catch {
      _cache = [];
    }
  }
  _loaded = true;
}

/**
 * Report the result of an autonomous action.
 * Emits events and stores the action log.
 */
export function reportResult(
  plan: AgentPlan,
  result: StepResultData,
  projectId: string,
  projectName: string
): void {
  const step = plan.steps[0];
  if (!step) return;

  // Fix H: relatedTaskId — use the one extracted during planning (step.relatedTaskId)
  // which covers update_task, create_note, create_task via [id:xxx] extraction
  const relatedTaskId = step.relatedTaskId;

  const argsSummary = summarizeArgs(step.args);
  const resultStatus: AgentActionLogEntry['result'] =
    result.success ? 'success'
    : result.metadata?.requiresApproval ? 'approval_needed'
    : result.metadata?.skipped ? 'skipped'
    : 'failed';

  // Recording-layer dedup backstop: if the identical action was already recorded
  // within DEDUP_WINDOW_MS, drop this one entirely (no event, no cache, no SQLite).
  const now = Date.now();
  const isDuplicate = _cache.some(
    (e) =>
      e.projectId === projectId &&
      e.toolName === step.toolName &&
      (e.relatedTaskId ?? '') === (relatedTaskId ?? '') &&
      e.argsSummary === argsSummary &&
      e.result === resultStatus &&
      now - e.timestamp < DEDUP_WINDOW_MS,
  );
  if (isDuplicate) {
    appLog('[ReportingLayer]', `Skipped duplicate action (${step.toolName}, ${relatedTaskId ?? 'n/a'}) within ${DEDUP_WINDOW_MS / 1000}s`);
    return;
  }

  const logEntry: AgentActionLogEntry = {
    id: `log_${now}_${Math.random().toString(36).slice(2, 8)}`,
    timestamp: now,
    projectId,
    projectName,
    goalId: plan.goalId,
    toolName: step.toolName,
    argsSummary,
    result: resultStatus,
    resultSummary: result.content.substring(0, 200),
    relatedTaskId,
    reasoning: plan.reasoning?.substring(0, 400) ?? '',
  };

  // Emit event for real-time UI
  eventBus.emit('agent:autonomous_action', {
    logEntry,
    plan,
    result,
  }, projectId);

  // For significant actions, also emit a user-visible notification — unless the
  // user is at their desk, where the routine narration below already puts the
  // same information in the chat window and a bottom-corner toast on top of it
  // would just be saying the same thing twice.
  if (result.success && isSignificantAction(step.toolName)) {
    const atDesk = getCurrentPresence() === 'atDesk';
    if (!atDesk) {
      eventBus.emit('agent:notification', {
        title: 'Autonomous Agent',
        message: `${step.toolName.replace(/_/g, ' ')}: ${result.content.substring(0, 100)}`,
        projectId,
      });
    }
    // send_telegram_message already delivers its own (better) chat message via
    // atlasMessenger — a second, truncated "sent: ..." line would be redundant.
    if (atDesk && step.toolName !== 'send_telegram_message') {
      void deliverToChat(buildRoutineNarration(logEntry), projectName);
    }
  }

  // Update in-memory cache
  _cache = [logEntry, ..._cache].slice(0, MAX_CACHE_ENTRIES);

  // Persist to SQLite (fire-and-forget).
  // Rust `agent_log_add(entry: AgentLogEntryInput)` takes a single `entry` arg —
  // the payload MUST be wrapped as { entry }, NOT spread flat (a flat payload
  // fails Tauri deserialization silently, so nothing ever persists → the action
  // log resets to empty on every relaunch).
  void tauriAdapter.invoke('agent_log_add', { entry: logEntry }).catch(() => {
    // Fallback: keep localStorage as backup
    try {
      localStorage.setItem(STORAGE_KEYS.actionLog, JSON.stringify(_cache));
    } catch {
      // Non-critical
    }
  });

  appLog('[ReportingLayer]', `Reported: ${step.toolName} → ${logEntry.result}`);
}

/**
 * Tools that only READ. Everything else the loop can run changes something the
 * user owns, and therefore has to be said out loud.
 *
 * Significance used to be a hand-listed allowlist of fourteen tool names, and it
 * had drifted exactly the way every hand-listed thing in this codebase drifts:
 * `create_procurement_package`, `add_bidder`, `update_bidder`,
 * `create_coordination_milestone`, `create_interface` and `update_interface`
 * were all missing, so every procurement and coordination write the autonomous
 * loop had ever made was **completely silent** — no chat narration at the desk,
 * no notification away from it. Atlas advanced a cross-discipline handoff or
 * extended a bid validity and told nobody. "Silent outcomes are bugs" is the
 * rule; an allowlist that must be remembered is how the rule gets broken.
 *
 * So the direction is inverted: name the READS, and treat anything else as worth
 * reporting. A new write tool is narrated the day it is added rather than the day
 * someone notices it wasn't. The failure mode of getting this wrong is a
 * redundant sentence, which is the right way round — the same asymmetry
 * `taskStatus.ts` uses when an unknown status counts as open.
 */
const READ_ONLY_TOOLS = new Set([
  'list_tasks', 'list_projects', 'list_events', 'list_notes', 'list_rfi', 'list_rfis',
  'list_risks', 'list_submittals', 'list_transmittals', 'list_change_orders',
  'list_procurement', 'list_coordination', 'list_contacts', 'list_deliverables',
  'list_emails', 'list_meeting_minutes', 'list_links', 'list_reminders',
  'list_photos', 'list_finance_rows', 'list_knowledge_bases',
  // v3.67.0 reads: correspondence search + the unresolved-work list. Both are
  // pure reads — narrating them as actions would be exactly the noise this
  // allowlist exists to prevent.
  'search_communications', 'list_communications', 'list_open_loops',
  'get_project_context', 'get_knowledge_base', 'get_dashboard_insights',
  'summarize_project', 'check_schedule', 'whats_next',
  'search_knowledge', 'search_knowledge_base', 'search_notes', 'global_search',
  'web_search', 'folder_list', 'folder_read_file', 'fetch_inbox',
]);

/** Exported for `loopToolReachability.test.ts` — a write nobody is told about is a bug. */
export function isSignificantAction(toolName: string): boolean {
  return !READ_ONLY_TOOLS.has(toolName);
}

// Cheap, deterministic narration for routine writes — no model call, so it
// costs nothing to say out loud while the user is at their desk. Real
// judgment-call findings still get real model-composed prose, via the
// send_telegram_message tool path (atlasMessenger.ts).
const ROUTINE_ACTION_VERBS: Record<string, string> = {
  create_task: 'Created a task',
  create_event: 'Added a calendar event',
  create_note: 'Added a note',
  update_project: 'Updated the project',
  create_rfi: 'Logged a new RFI',
  update_rfi: 'Updated an RFI',
  create_risk: 'Logged a new risk',
  update_risk: 'Updated a risk',
  create_change_order: 'Logged a change order',
  update_change_order: 'Updated a change order',
  create_submittal: 'Logged a submittal',
  update_submittal: 'Updated a submittal',
  create_transmittal: 'Logged a transmittal',
  update_transmittal: 'Updated a transmittal',
  // Procurement and coordination — narrated for the first time here; the
  // significance allowlist above had never included them, so these writes
  // happened without a word to the user.
  create_procurement_package: 'Opened a procurement package',
  update_procurement_package: 'Updated a procurement package',
  add_bidder: 'Added a bidder',
  update_bidder: 'Updated a bidder',
  create_coordination_milestone: 'Added a coordination gate',
  update_coordination_milestone: 'Updated a coordination gate',
  create_interface: 'Recorded a discipline interface',
  update_interface: 'Advanced a discipline interface',
  // Correspondence, deliverables and impact links — newly reachable by the loop.
  log_email: 'Filed an email on the project record',
  update_email: 'Closed out an email',
  create_deliverable: 'Added a deliverable',
  update_deliverable: 'Re-dated a deliverable',
  update_task: 'Updated a task',
  update_event: 'Updated a calendar event',
  link_entities: 'Linked two records',
  update_project_profile: 'Updated the project profile',
  reschedule_project: 'Re-baselined the schedule',
  create_contact: 'Added a contact',
  update_contact: 'Updated a contact',
  create_meeting_minutes: 'Recorded meeting minutes',
  update_meeting_minutes: 'Corrected the meeting minutes',
  // 3.79.30 — a readiness self-report is a real project record; without an
  // entry here it narrates as "Ran upsert coordination readiness".
  upsert_coordination_readiness: 'Recorded discipline readiness',
  schedule_reminder: 'Scheduled a follow-up',
  // Approval-gated, high-impact, and previously narrated as
  // "Ran scaffold project comprehensive".
  scaffold_project_comprehensive: 'Scaffolded the project from its documents',
  refine_scaffold: 'Refined the project scaffold',
  link_knowledge_base_to_project: 'Linked a notebook to the project',
};

/**
 * Exported for routineNarration.test.ts — the template builder, pinned in isolation.
 *
 * `entry.reasoning` is the model's own 1-2 sentence justification for the step
 * (captured from `plan.reasoning` in `reportResult`) — appending it is what
 * turns "created a task" into "created a task because the RFI answer pushes
 * the pour date." Without it the narration only ever said WHAT happened,
 * never WHY, which is a PM assistant narrating a log, not talking to you.
 */
export function buildRoutineNarration(entry: AgentActionLogEntry): string {
  const verb = ROUTINE_ACTION_VERBS[entry.toolName] ?? `Ran ${entry.toolName.replace(/_/g, ' ')}`;
  const detail = entry.resultSummary?.trim();
  const project = entry.projectName ? ` in **${entry.projectName}**` : '';
  const action = detail ? `${verb}${project}: ${detail}` : `${verb}${project}.`;

  const why = entry.reasoning?.trim();
  // Too short to say anything real, or just restates the action itself —
  // either way it adds nothing worth a second clause.
  if (!why || why.length < 15 || why.toLowerCase() === detail?.toLowerCase()) return action;
  return `${action} — ${why}`;
}

function summarizeArgs(args: Record<string, unknown>): string {
  const keys = Object.keys(args).filter((k) => k !== 'projectId');
  if (keys.length === 0) return '{}';

  const parts = keys.slice(0, 3).map((k) => {
    const val = args[k];
    if (typeof val === 'string' && val.length > 30) {
      return `${k}: ${val.substring(0, 30)}…`;
    }
    return `${k}: ${String(val)}`;
  });

  return parts.join(', ') + (keys.length > 3 ? '…' : '');
}

/**
 * Get all cached action log entries (synchronous).
 * Cache is populated from SQLite on module init.
 */
export function getActionLog(): AgentActionLogEntry[] {
  return [..._cache];
}

/**
 * Clear all agent action log entries (both cache and SQLite).
 */
export function clearActionLog(): void {
  _cache = [];
  void tauriAdapter.invoke('agent_log_clear', undefined).catch(() => {
    try { localStorage.removeItem(STORAGE_KEYS.actionLog); } catch { /* noop */ }
  });
}

/**
 * Fix E: Count how many successful create_note actions exist for a project in the last N days.
 * Used by the planning layer to suppress note spam.
 */
export function getRecentNoteCountForProject(projectId: string, daysBack: number): number {
  const cutoff = Date.now() - daysBack * 24 * 60 * 60 * 1000;
  return _cache.filter(
    (e) =>
      e.projectId === projectId &&
      e.toolName === 'create_note' &&
      e.result === 'success' &&
      e.timestamp >= cutoff
  ).length;
}

/**
 * Return a human-readable history string of recent agent actions for a given project.
 * Injected into the planning prompt so the AI avoids duplicate actions.
 *
 * @param projectId - Only return entries for this project (or '*' for all)
 * @param daysBack  - How many days of history to include (default: 14)
 * @param maxLines  - Cap at this many entries (default: 20)
 */
export function getRecentHistoryForProject(
  projectId: string,
  daysBack = 14,
  maxLines = 20
): string {
  try {
    const cutoff = Date.now() - daysBack * 24 * 60 * 60 * 1000;

    const relevant = _cache.filter((entry) => {
      if (entry.timestamp < cutoff) return false;
      if (projectId === '*') return true;
      return entry.projectId === projectId;
    });

    if (relevant.length === 0) {
      return '(no recent agent actions for this project)';
    }

    return relevant
      .slice(0, maxLines)
      .map((entry) => {
        const date = new Date(entry.timestamp).toISOString().split('T')[0];
        const status = entry.result === 'success' ? '✓' : entry.result === 'approval_needed' ? '⏳' : '✗';
        return `  ${status} ${date} — ${entry.toolName}(${entry.argsSummary}) → ${entry.resultSummary.slice(0, 80)}`;
      })
      .join('\n');
  } catch {
    return '(history unavailable)';
  }
}

// ── Daily Digest ────────────────────────────────────────────────────────────

const DIGEST_DATE_KEY = 'atlas_last_digest_date';

/** True if a digest has already been generated today. */
export function digestAlreadySentToday(): boolean {
  const last = localStorage.getItem(DIGEST_DATE_KEY);
  if (!last) return false;
  const today = new Date().toISOString().split('T')[0];
  return last === today;
}

/** Mark today as having sent a digest. */
export function markDigestSentToday(): void {
  const today = new Date().toISOString().split('T')[0];
  localStorage.setItem(DIGEST_DATE_KEY, today);
}

/**
 * Generate a morning brief that cross-references today's calendar with register state.
 * Runs at most once per calendar day (tracked in localStorage).
 *
 * Format:
 *   📅 TODAY'S SCHEDULE  — meetings + per-meeting project context
 *   ⚠️ PRIORITY ITEMS   — overdue RFIs, critical risks, budget alerts
 *   📋 ATLAS YESTERDAY  — actions completed in last 24h
 *   📊 PROJECT HEALTH   — declining projects flagged
 *
 * Returns the brief text, or null if skipped.
 */
export async function generateAgentDailyDigest(
  pushViaTelegram = false
): Promise<string | null> {
  if (digestAlreadySentToday()) return null;

  const now = Date.now();
  const today = new Date();
  const dayStart = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  const dayEnd   = dayStart + 86_400_000;
  const dateStr  = formatDateShort(today);

  const sections: string[] = [];
  sections.push(`🌅 *Atlas Morning Brief — ${dateStr}*`);

  // ── 1. Today's schedule ───────────────────────────────────────────────────
  try {
    // A frozen or closed project's meetings are not part of the brief.
    const digestProjects: any[] = (await tauriAdapter.invoke<any[]>('project:list', undefined).catch(() => [])) || [];
    const allEvents: any[] = rowsOnLiveProjects(
      (await tauriAdapter.invoke<any[]>('event:list', {}).catch(() => [])) || [],
      (e: any) => e.projectId ?? e.project_id,
      digestProjects,
    );
    const todayEvents = allEvents
      .filter((e) => {
        const start = e.startDate ?? e.start_date ?? 0;
        return start >= dayStart && start < dayEnd;
      })
      .sort((a, b) => (a.startDate ?? a.start_date ?? 0) - (b.startDate ?? b.start_date ?? 0));

    if (todayEvents.length > 0) {
      const eventLines: string[] = ['\n📅 *Today\'s Schedule:*'];
      for (const ev of todayEvents.slice(0, 6)) {
        const startMs = ev.startDate ?? ev.start_date ?? 0;
        const timeStr = startMs
          ? formatTime(new Date(startMs))
          : '?';
        let line = `  ${timeStr} — ${ev.title}`;

        // If event has a linked project, fetch its hot context
        const projId = ev.projectId ?? ev.project_id;
        if (projId) {
          try {
            const [rfis, risks, tasks] = await Promise.all([
              tauriAdapter.invoke<any[]>('rfi:list', { projectId: projId }).catch(() => []),
              tauriAdapter.invoke<any[]>('risk:list', { projectId: projId }).catch(() => []),
              tauriAdapter.invoke<any[]>('task:list', { projectId: projId }).catch(() => []),
            ]);

            const openRfis    = (rfis  || []).filter(isAwaitingResponse);
            const overdueRfis = openRfis.filter((r: any) => isOverdueRfi(r, now));
            const critRisks   = (risks || []).filter(isCriticalOpenRisk);
            const overdueTasks = (tasks || []).filter((t: any) => t.dueDate && t.dueDate < now && isOpenTask(t));

            const alerts: string[] = [];
            if (overdueRfis.length > 0) {
              const top = overdueRfis[0];
              const days = Math.floor((now - top.responseDue) / 86_400_000);
              alerts.push(`${overdueRfis.length} overdue RFI${overdueRfis.length > 1 ? 's' : ''} (oldest: ${days}d — "${top.subject?.slice(0, 40)}")`);
            } else if (openRfis.length > 0) {
              alerts.push(`${openRfis.length} open RFI${openRfis.length > 1 ? 's' : ''}`);
            }
            if (critRisks.length > 0) alerts.push(`${critRisks.length} critical risk${critRisks.length > 1 ? 's' : ''}`);
            if (overdueTasks.length > 0) alerts.push(`${overdueTasks.length} overdue task${overdueTasks.length > 1 ? 's' : ''}`);

            if (alerts.length > 0) {
              line += `\n    → ${alerts.join(' · ')}`;
            }
          } catch {
            // non-fatal
          }
        }
        eventLines.push(line);
      }
      sections.push(eventLines.join('\n'));
    }
  } catch {
    // non-fatal
  }

  // ── 2. Priority items across portfolio ───────────────────────────────────
  const priorityLines: string[] = [];
  try {
    const projects: any[] = await tauriAdapter.invoke<any[]>('project:list', undefined).catch(() => []) || [];
    // `manageableProjects` replaces `status === 'active'`: the digest is the
    // user-facing answer to "what needs my attention", and a Frozen or Closed
    // project must not appear in it as live work. It also stops a project in
    // `planning` — genuinely Active, with live overdue work — from being
    // silently absent.
    const activeProjects = manageableProjects(projects).slice(0, 10);

    for (const proj of activeProjects) {
      const [rfis, risks, cos] = await Promise.all([
        tauriAdapter.invoke<any[]>('rfi:list', { projectId: proj.id }).catch(() => []),
        tauriAdapter.invoke<any[]>('risk:list', { projectId: proj.id }).catch(() => []),
        tauriAdapter.invoke<any[]>('co:list', { projectId: proj.id }).catch(() => []),
      ]);

      // Overdue RFIs > 14 days
      const oldOverdue = (rfis || []).filter(
        (r: any) => isOverdueRfi(r, now) && now - r.responseDue > 14 * 86_400_000
      );
      for (const r of oldOverdue.slice(0, 2)) {
        const days = Math.floor((now - r.responseDue) / 86_400_000);
        priorityLines.push(`  ⚠️ RFI ${r.rfiNo || r.rfiNumber || ''} "${r.subject?.slice(0, 50)}" — ${proj.name} — ${days}d unanswered`);
      }

      // Critical risks with no mitigation
      const unmit = (risks || []).filter((r: any) => isCriticalOpenRisk(r) && !r.mitigation?.trim());
      for (const r of unmit.slice(0, 1)) {
        priorityLines.push(`  🔴 Critical risk (score ${r.riskScore}) — ${proj.name}: "${r.title?.slice(0, 50)}" — no mitigation logged`);
      }

      // Change orders / Tilkynningar awaiting a client decision > 14 days (money at stake)
      const stalePendingCo = (cos || []).filter((c: any) =>
        (c.status === 'submitted' || c.status === 'under_review') &&
        c.dateRaised && (now - c.dateRaised) > 14 * 86_400_000
      );
      for (const c of stalePendingCo.slice(0, 1)) {
        const days = Math.floor((now - c.dateRaised) / 86_400_000);
        const val = typeof c.costImpact === 'number' && c.costImpact !== 0
          ? ` (${formatCurrency(c.costImpact)})`
          : '';
        priorityLines.push(`  💰 Change order ${c.coNumber || ''} "${(c.title || '').slice(0, 50)}"${val} — ${proj.name} — ${days}d awaiting client sign-off`);
      }

      // Coordination: a blocked/overdue cross-discipline handoff stalls another discipline
      try {
        const ifs = await tauriAdapter.invoke<any[]>('coordinationInterface:list', { projectId: proj.id }).catch(() => []);
        if (ifs && ifs.length > 0) {
          const { toCoordInterface, toCoordMilestone, calculateInterfaceTrafficLight } = await import('../coordination');
          const ms = await tauriAdapter.invoke<any[]>('coordinationMilestone:list', { projectId: proj.id }).catch(() => []);
          const gateById = new Map((ms || []).map(toCoordMilestone).map((g: any) => [g.id, g]));
          const ifaces = ifs.map((i: any) => toCoordInterface(i));
          const blocked = ifaces.filter((i: any) => i.status === 'blocked');
          const overdue = ifaces.filter((i: any) =>
            i.status !== 'blocked' &&
            calculateInterfaceTrafficLight(i, i.milestoneId ? gateById.get(i.milestoneId) : null).status === 'red');
          const worst = blocked[0] || overdue[0];
          if (worst) {
            const extra = blocked.length + overdue.length - 1;
            priorityLines.push(`  🔗 Samræming — ${proj.name}: ${worst.providerLabel}→${worst.consumerLabel} "${(worst.title || '').slice(0, 40)}" ${worst.status === 'blocked' ? 'STOPP' : 'á eftir áætlun'}${extra > 0 ? ` (+${extra} fleiri)` : ''}`);
          }
        }
      } catch {
        // coordination tables may not exist — non-fatal
      }
    }
  } catch {
    // non-fatal
  }

  if (priorityLines.length > 0) {
    sections.push('\n⚠️ *Priority Items:*\n' + priorityLines.slice(0, 6).join('\n'));
  }

  // ── 3. Atlas actions from yesterday ──────────────────────────────────────
  const cutoff24h = now - 86_400_000;
  const todayEntries = _cache.filter((e) => e.timestamp >= cutoff24h && e.result === 'success');

  if (todayEntries.length > 0) {
    const byProject: Record<string, string[]> = {};
    todayEntries.forEach((e) => {
      const proj = e.projectName || e.projectId || 'Unknown';
      if (!byProject[proj]) byProject[proj] = [];
      byProject[proj].push(`  • ${e.toolName.replace(/_/g, ' ')}: ${e.resultSummary.slice(0, 80)}`);
    });
    const atlasLines = ['\n📋 *Atlas Yesterday:*'];
    Object.entries(byProject).forEach(([proj, actions]) => {
      atlasLines.push(`  ${proj}:`);
      actions.slice(0, 3).forEach((a) => atlasLines.push(a));
    });
    if (todayEntries.length > 3) atlasLines.push(`  ...and ${todayEntries.length - 3} more`);
    sections.push(atlasLines.join('\n'));
  }

  // Skip sending if nothing meaningful to report
  if (sections.length <= 1 && priorityLines.length === 0 && todayEntries.length === 0) {
    markDigestSentToday();
    return null;
  }

  const digest = sections.join('\n').trim();
  markDigestSentToday();

  if (pushViaTelegram) {
    // The digest is long, structured, code-composed report text — not a short
    // free-text alert — so it skips atlasMessenger's garbled-text validator and
    // branches on presence directly, reusing the same chat-delivery primitive.
    const presence = getCurrentPresence();
    if (presence === 'away') {
      try {
        await tauriAdapter.invoke('telegram:sendPush', { text: digest });
      } catch {
        // Telegram not configured — silent
      }
    } else {
      await deliverToChat(digest);
      if (presence === 'nearby') {
        await sendOsToast('Atlas', 'Your morning brief is ready.');
      }
    }
  }

  appLog('[ReportingLayer]', `Morning brief generated: ${todayEntries.length} atlas actions, ${priorityLines.length} priority items`);
  return digest;
}
