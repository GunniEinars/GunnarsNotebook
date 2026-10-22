/**
 * Autopilot Service — Proactive AI Assistant
 *
 * Runs periodic checks and surfaces proactive alerts:
 *   - Overdue task detection with notification
 *   - Stalled project alerts (no activity in N days)
 *   - New document detection → auto-scaffold suggestion
 *   - Daily brief generation (whats_next)
 *
 * All checks are non-blocking and fire-and-forget.
 * Results are emitted via eventBus for UI components to consume.
 */

import { tauriAdapter } from './tauriAdapter';
import { eventBus } from './eventBus';
import { appLog, appWarn } from '../store/useLogStore';
import { isOpenTask } from './taskStatus';
import { isManageableProject } from './projectLifecycle';
import { parkedProjectIds, partitionByProjectVisibility } from './projectVisibility';

export interface AutopilotAlert {
  id: string;
  type: 'overdue_task' | 'stalled_project' | 'new_document' | 'daily_brief' | 'deadline_this_week';
  severity: 'info' | 'warning' | 'urgent';
  title: string;
  message: string;
  projectId?: string;
  projectName?: string;
  actionLabel?: string;
  actionRoute?: string;
  timestamp: number;
  dismissed: boolean;
}

/**
 * v3.79.33 — this service is DORMANT.
 *
 * A consumer audit found: `getAlerts()` and `subscribe()` have no caller, the
 * `autopilot:overdue_tasks` event has no listener, and `aiMonitor` already does
 * the same read-only overdue/deadline/stalled checks for the Dashboard. Starting
 * it was therefore duplicate monitoring with no user-visible effect. The service
 * is kept (and `stop()` still works) but it does NOT start on boot. Re-enable by
 * deciding what unique signal it would add, not by flipping this constant.
 */
export const AUTOPILOT_DUPLICATE_MONITORING_DISABLED = true;

const CHECK_INTERVAL_MS = 5 * 60 * 1000; // 5 minutes
const STALLED_THRESHOLD_DAYS = 7;
const LAST_CHECK_KEY = 'autopilot_last_check';
const LAST_BRIEF_KEY = 'autopilot_last_brief_date';

class AutopilotService {
  private intervalId: ReturnType<typeof setInterval> | null = null;
  private alerts: AutopilotAlert[] = [];
  private listeners: Set<(alerts: AutopilotAlert[]) => void> = new Set();
  private initialized = false;

  /** Check if autopilot has been initialized */
  isInitialized(): boolean {
    return this.initialized;
  }

  /**
   * Start the autopilot — runs periodic checks.
   */
  start(): void {
    if (AUTOPILOT_DUPLICATE_MONITORING_DISABLED) {
      appLog(
        '[Autopilot]',
        'Not starting — aiMonitor owns the same read-only checks and nothing consumes this service',
      );
      return;
    }
    if (this.intervalId) return; // Already running

    appLog('[Autopilot]', 'Starting autopilot service');
    this.initialized = true;

    // Run first check immediately
    void this.runChecks();

    // Then every 5 minutes
    this.intervalId = setInterval(() => {
      this.runChecks();
    }, CHECK_INTERVAL_MS);
  }

  /**
   * Stop the autopilot.
   */
  stop(): void {
    if (this.intervalId) {
      clearInterval(this.intervalId);
      this.intervalId = null;
    }
    appLog('[Autopilot]', 'Stopped autopilot service');
  }

  /**
   * Get current alerts (non-dismissed).
   */
  getAlerts(): AutopilotAlert[] {
    return this.alerts.filter((a) => !a.dismissed);
  }

  /**
   * Dismiss an alert.
   */
  dismissAlert(alertId: string): void {
    const alert = this.alerts.find((a) => a.id === alertId);
    if (alert) {
      alert.dismissed = true;
      this.notifyListeners();
    }
  }

  /**
   * Subscribe to alert changes.
   */
  subscribe(listener: (alerts: AutopilotAlert[]) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /**
   * Run all proactive checks.
   */
  private async runChecks(): Promise<void> {
    try {
      const now = Date.now();
      const lastCheck = localStorage.getItem(LAST_CHECK_KEY);
      // Don't re-check within 2 minutes
      if (lastCheck && now - parseInt(lastCheck) < 120_000) return;

      localStorage.setItem(LAST_CHECK_KEY, String(now));

      await Promise.allSettled([
        this.checkOverdueTasks(),
        this.checkStalledProjects(),
        this.checkDeadlinesThisWeek(),
        this.checkDailyBrief(),
      ]);

      this.notifyListeners();
    } catch (err) {
      appWarn('[Autopilot]', 'Check cycle failed', { error: String(err) });
    }
  }

  /**
   * Open work on projects that are not set aside.
   *
   * A proactive alert never counts a frozen or closed project's tasks — not
   * even when the user has chosen to SEE them (that switch is a viewing
   * preference, not permission to nag). The alert also links to the Tasks page,
   * which sets them aside, so counting them made the alert and the page
   * disagree about the same work.
   */
  private async tasksOnLiveProjects(): Promise<any[]> {
    const [tasks, projects] = await Promise.all([
      tauriAdapter.invoke<any[]>('task:list', {}).then((r) => r || []),
      tauriAdapter.invoke<any[]>('project:list', undefined).then((r) => r || []),
    ]);
    const parked = parkedProjectIds(projects);
    return partitionByProjectVisibility(tasks, (t: any) => t.projectId, parked, { showParked: false }).visible;
  }

  /**
   * Check for overdue tasks.
   */
  private async checkOverdueTasks(): Promise<void> {
    try {
      const tasks = await this.tasksOnLiveProjects();
      const now = Date.now();
      const overdue = tasks.filter(
        (t: any) =>
          isOpenTask(t) &&
          t.dueDate &&
          new Date(t.dueDate).getTime() < now
      );

      // Remove old overdue alerts and add fresh ones
      this.alerts = this.alerts.filter((a) => a.type !== 'overdue_task');

      if (overdue.length > 0) {
        const urgentCount = overdue.filter(
          (t: any) => now - new Date(t.dueDate).getTime() > 7 * 86_400_000
        ).length;

        this.alerts.push({
          id: 'overdue_tasks',
          type: 'overdue_task',
          severity: urgentCount > 0 ? 'urgent' : 'warning',
          title: `${overdue.length} overdue task${overdue.length > 1 ? 's' : ''}`,
          message: urgentCount > 0
            ? `${urgentCount} task${urgentCount > 1 ? 's are' : ' is'} more than a week overdue. Review and take action.`
            : `${overdue.length} task${overdue.length > 1 ? 's have' : ' has'} passed its due date.`,
          actionLabel: 'View Tasks',
          actionRoute: '/tasks',
          timestamp: now,
          dismissed: false,
        });

        eventBus.emit('autopilot:overdue_tasks', { count: overdue.length, urgentCount });
      }
    } catch (err) {
      appWarn('[Autopilot]', 'Overdue check failed', { error: String(err) });
    }
  }

  /**
   * Check for stalled projects (no activity in N days).
   */
  private async checkStalledProjects(): Promise<void> {
    try {
      const projects = (await tauriAdapter.invoke<any[]>('project:list', undefined)) || [];
      const now = Date.now();
      const stalledThreshold = STALLED_THRESHOLD_DAYS * 86_400_000;

      this.alerts = this.alerts.filter((a) => a.type !== 'stalled_project');

      for (const project of projects) {
        if (project.status !== 'active') continue;
        // A FROZEN project keeps status `active` — and being quiet is the
        // whole point of freezing it. Only a project Atlas manages can stall.
        if (!isManageableProject(project)) continue;

        const updatedAt = project.updated_at || project.updatedAt || project.created_at || project.createdAt;
        if (!updatedAt) continue;

        const staleTime = now - updatedAt;
        if (staleTime > stalledThreshold) {
          const daysStale = Math.round(staleTime / 86_400_000);
          this.alerts.push({
            id: `stalled_${project.id}`,
            type: 'stalled_project',
            severity: 'warning',
            title: `"${project.name}" may be stalled`,
            message: `No activity in ${daysStale} days. Consider checking in or updating tasks.`,
            projectId: project.id,
            projectName: project.name,
            actionLabel: 'View Project',
            actionRoute: `/projects/${project.id}`,
            timestamp: now,
            dismissed: false,
          });
        }
      }
    } catch (err) {
      appWarn('[Autopilot]', 'Stalled project check failed', { error: String(err) });
    }
  }

  /**
   * Check for deadlines this week.
   */
  private async checkDeadlinesThisWeek(): Promise<void> {
    try {
      const tasks = await this.tasksOnLiveProjects();
      const now = new Date();
      const weekEnd = new Date(now.getTime() + 7 * 86_400_000);
      const nowMs = now.getTime();

      const dueThisWeek = tasks.filter((t: any) => {
        // Still owed — `archived` is terminal but NOT completed, so the
        // completed-predicate left shelved work in the "due this week" alert.
        if (!isOpenTask(t) || !t.dueDate) return false;
        const dueMs = new Date(t.dueDate).getTime();
        return dueMs >= nowMs && dueMs <= weekEnd.getTime();
      });

      this.alerts = this.alerts.filter((a) => a.type !== 'deadline_this_week');

      if (dueThisWeek.length > 0) {
        this.alerts.push({
          id: 'deadlines_this_week',
          type: 'deadline_this_week',
          severity: 'info',
          title: `${dueThisWeek.length} deadline${dueThisWeek.length > 1 ? 's' : ''} this week`,
          message: `You have ${dueThisWeek.length} task${dueThisWeek.length > 1 ? 's' : ''} due within the next 7 days.`,
          actionLabel: 'View Tasks',
          actionRoute: '/tasks',
          timestamp: nowMs,
          dismissed: false,
        });
      }
    } catch (err) {
      appWarn('[Autopilot]', 'Deadline check failed', { error: String(err) });
    }
  }

  /**
   * Generate daily brief once per day.
   */
  private async checkDailyBrief(): Promise<void> {
    try {
      const today = new Date().toISOString().split('T')[0];
      const lastBrief = localStorage.getItem(LAST_BRIEF_KEY);

      if (lastBrief === today) return; // Already generated today

      // Generate the brief
      const events = (await tauriAdapter.invoke<any[]>('event:list', {})) || [];
      const now = Date.now();

      const todayEvents = events.filter((e: any) => {
        const start = e.startDate || e.start_date;
        if (!start) return false;
        const d = new Date(start).toISOString().split('T')[0];
        return d === today;
      });

      this.alerts = this.alerts.filter((a) => a.type !== 'daily_brief');

      // Only add a daily brief alert when there are events today but NO other substantive alerts
      // already covering overdue/deadline — avoids duplicate "X overdue tasks" messages.
      const hasSubstantiveAlerts = this.alerts.some(
        (a) => a.type === 'overdue_task' || a.type === 'deadline_this_week'
      );

      if (!hasSubstantiveAlerts && todayEvents.length > 0) {
        this.alerts.push({
          id: 'daily_brief',
          type: 'daily_brief',
          severity: 'info',
          title: `${todayEvents.length} event${todayEvents.length > 1 ? 's' : ''} today`,
          message: 'Ask "what\'s next?" for a detailed plan.',
          actionLabel: "What's Next",
          actionRoute: '/catchup',
          timestamp: now,
          dismissed: false,
        });
      }

      localStorage.setItem(LAST_BRIEF_KEY, today);
    } catch (err) {
      appWarn('[Autopilot]', 'Daily brief failed', { error: String(err) });
    }
  }

  private notifyListeners(): void {
    const active = this.getAlerts();
    this.listeners.forEach((listener) => {
      try {
        listener(active);
      } catch {
        // Listener errors shouldn't break the service
      }
    });
  }
}

export const autopilotService = new AutopilotService();
