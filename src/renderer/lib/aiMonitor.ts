/**
 * AI Monitor — Phase 8B: Background Proactive Monitoring
 *
 * A lightweight background service that runs every 30 minutes.
 * It does NOT invoke AI models — it only runs targeted SQL queries
 * to detect:
 *   - Overdue tasks
 *   - Upcoming deadlines (next 48 hours)
 *   - Stale projects (no activity in 7+ days)
 *
 * When issues are found, it creates a system notification (toast or
 * browser Notification API). The AI is only invoked if the user
 * clicks the notification or asks about it in chat.
 *
 * The monitor also checks on startup to generate a morning brief
 * (Phase 8C) if enabled in settings.
 *
 * Phase 8C+ Risk 2: The morning brief now includes an optional
 * AI-synthesized paragraph that provides intelligent insights
 * and prioritization from the raw workspace data. Controlled by
 * morningBriefAiSynthesis setting (default: off — adds latency).
 */

import { tauriAdapter } from './tauriAdapter';
import { eventBus } from './eventBus';
import { ollamaService } from './ollamaService';
import { buildAtlasAgentPrompt } from './atlasPrompt';
import { formatDate } from './dateFormat';
import { isOpenTask } from './taskStatus';
import { isManageableProject } from './projectLifecycle';
import { rowsOnLiveProjects } from './projectVisibility';

export interface MonitorAlert {
  type: 'overdue' | 'upcoming_deadline' | 'stale_project' | 'morning_brief';
  title: string;
  message: string;
  count: number;
  items: Array<{
    id: string;
    name: string;
    detail?: string;
  }>;
  ts: number;
}

interface MonitorState {
  alerts: MonitorAlert[];
  lastCheck: number | null;
  isRunning: boolean;
}

const CHECK_INTERVAL_MS = 30 * 60 * 1000; // 30 minutes
const STALE_PROJECT_DAYS = 7;
const UPCOMING_DEADLINE_HOURS = 48;

class AiMonitor {
  private state: MonitorState = {
    alerts: [],
    lastCheck: null,
    isRunning: false,
  };

  private intervalId: ReturnType<typeof setInterval> | null = null;

  /**
   * Start the background monitor. Call once on app startup.
   */
  start(): void {
    if (this.state.isRunning) return;

    this.state.isRunning = true;
    console.log('[AiMonitor] Starting background monitor (every 30 min)');

    // Run initial check
    this.runCheck();

    // Schedule periodic checks
    this.intervalId = setInterval(() => {
      this.runCheck();
    }, CHECK_INTERVAL_MS);
  }

  /**
   * Stop the background monitor.
   */
  stop(): void {
    if (this.intervalId) {
      clearInterval(this.intervalId);
      this.intervalId = null;
    }
    this.state.isRunning = false;
    console.log('[AiMonitor] Stopped');
  }

  /**
   * Run a single check for all monitor conditions.
   */
  async runCheck(): Promise<MonitorAlert[]> {
    const alerts: MonitorAlert[] = [];

    try {
      // 1. Check overdue tasks
      const overdueAlert = await this.checkOverdueTasks();
      if (overdueAlert) alerts.push(overdueAlert);

      // 2. Check upcoming deadlines
      const deadlineAlert = await this.checkUpcomingDeadlines();
      if (deadlineAlert) alerts.push(deadlineAlert);

      // 3. Check stale projects
      const staleAlert = await this.checkStaleProjects();
      if (staleAlert) alerts.push(staleAlert);
    } catch (e) {
      console.warn('[AiMonitor] Check failed:', e);
    }

    this.state.alerts = alerts;
    this.state.lastCheck = Date.now();

    // Emit alerts for UI to display
    if (alerts.length > 0) {
      eventBus.emit('ai:monitor_alerts', { alerts });
      console.log(`[AiMonitor] ${alerts.length} alert(s) detected`);

      // Show browser notification for the most critical alert
      const criticalAlert = alerts.find((a) => a.type === 'overdue') || alerts[0];
      this.showNotification(criticalAlert);
    } else {
      console.log('[AiMonitor] All clear — no alerts');
    }

    return alerts;
  }

  /**
   * Risk 2 — the opt-in "AI-Enhanced Brief" paragraph.
   *
   * The unified Dashboard briefing is structured UI (`MorningBriefingCard`), so
   * this no longer composes a Markdown document: the caller passes the
   * already-counted summary and receives one plain sentence block, or null when
   * the local model is unavailable. Rendering it as text is what stops a literal
   * `**Active Projects:**` reaching the screen.
   */
  async generateBriefingFocus(summary: string): Promise<string | null> {
    const text = await this.generateAISynthesis(summary);
    return text && text.length > 10 ? text : null;
  }

  /**
   * Risk 2: Generate an AI-synthesized paragraph from the counted briefing.
   * Uses the local model (Ollama/llama-server) with a short timeout.
   * Returns null if synthesis fails or times out (non-blocking).
   */
  private async generateAISynthesis(workspaceData: string): Promise<string | null> {
    const SYNTHESIS_TIMEOUT_MS = 8000; // 8 seconds max — don't block Dashboard render

    try {
      const systemPrompt = `${buildAtlasAgentPrompt('You are writing the workspace status paragraph.')}

Given a workspace summary, produce ONE short paragraph (2-4 sentences) that:
1. Highlights the most urgent item(s) that need attention today
2. Suggests a single concrete next step
3. Uses the same language as the data (Icelandic if data is in Icelandic, English otherwise)

Be brief, actionable, and specific. No generic advice. No markdown formatting.`;

      const result = await Promise.race([
        ollamaService.executeChatRequest(workspaceData, systemPrompt),
        new Promise<null>((_, reject) =>
          setTimeout(() => reject(new Error('AI synthesis timeout')), SYNTHESIS_TIMEOUT_MS)
        ),
      ]);

      if (result && typeof result === 'object' && 'content' in result) {
        const content = (result as any).content?.trim();
        if (content && content.length > 10) {
          return content;
        }
      }

      return null;
    } catch (e) {
      // Timeout or model unavailable — return null, brief works without AI
      console.log(
        '[AiMonitor] AI synthesis skipped (timeout or unavailable):',
        e instanceof Error ? e.message : String(e)
      );
      return null;
    }
  }

  /**
   * Get current alerts
   */
  getAlerts(): MonitorAlert[] {
    return this.state.alerts;
  }

  /** Open work on projects that are not frozen or closed — proactive alerts never nag about set-aside work. */
  private async tasksOnLiveProjects(): Promise<any[]> {
    const [tasks, projects] = await Promise.all([
      tauriAdapter.invoke<any[]>('task:list', {}).then((r) => r || []),
      tauriAdapter.invoke<any[]>('project:list', undefined).then((r) => r || []),
    ]);
    return rowsOnLiveProjects(tasks, (t: any) => t.projectId, projects);
  }

  /**
   * Check for overdue tasks
   */
  private async checkOverdueTasks(): Promise<MonitorAlert | null> {
    try {
      const allTasks = await this.tasksOnLiveProjects();
      const now = Date.now();
      const overdue = allTasks.filter((t) => isOpenTask(t) && t.dueDate && t.dueDate < now);

      if (overdue.length === 0) return null;

      return {
        type: 'overdue',
        title: `${overdue.length} Overdue Task${overdue.length > 1 ? 's' : ''}`,
        message: overdue.map((t) => t.title).join(', '),
        count: overdue.length,
        items: overdue.slice(0, 5).map((t) => ({
          id: t.id,
          name: t.title,
          detail: t.dueDate ? `Due: ${formatDate(t.dueDate)}` : undefined,
        })),
        ts: Date.now(),
      };
    } catch {
      return null;
    }
  }

  /**
   * Check for upcoming deadlines in the next 48 hours
   */
  private async checkUpcomingDeadlines(): Promise<MonitorAlert | null> {
    try {
      const allTasks = await this.tasksOnLiveProjects();
      const now = Date.now();
      const deadline = now + UPCOMING_DEADLINE_HOURS * 60 * 60 * 1000;

      const upcoming = allTasks.filter(
        (t) => isOpenTask(t) && t.dueDate && t.dueDate >= now && t.dueDate <= deadline
      );

      if (upcoming.length === 0) return null;

      return {
        type: 'upcoming_deadline',
        title: `${upcoming.length} Deadline${upcoming.length > 1 ? 's' : ''} Soon`,
        message: upcoming
          .map((t) => `${t.title} (${formatDate(t.dueDate)})`)
          .join(', '),
        count: upcoming.length,
        items: upcoming.slice(0, 5).map((t) => ({
          id: t.id,
          name: t.title,
          detail: `Due: ${formatDate(t.dueDate)}`,
        })),
        ts: Date.now(),
      };
    } catch {
      return null;
    }
  }

  /**
   * Check for stale projects (no activity in 7+ days)
   */
  private async checkStaleProjects(): Promise<MonitorAlert | null> {
    try {
      const projects = (await tauriAdapter.invoke<any[]>('project:list', undefined)) || [];
      const now = Date.now();
      const staleThreshold = now - STALE_PROJECT_DAYS * 24 * 60 * 60 * 1000;

      const stale = projects.filter(
        (p) => isManageableProject(p) && p.updatedAt && p.updatedAt < staleThreshold
      );

      if (stale.length === 0) return null;

      return {
        type: 'stale_project',
        title: `${stale.length} Stale Project${stale.length > 1 ? 's' : ''}`,
        message: `No activity in ${STALE_PROJECT_DAYS}+ days: ${stale.map((p) => p.name).join(', ')}`,
        count: stale.length,
        items: stale.slice(0, 5).map((p) => ({
          id: p.id,
          name: p.name,
          detail: `Last active: ${formatDate(p.updatedAt)}`,
        })),
        ts: Date.now(),
      };
    } catch {
      return null;
    }
  }

  /**
   * Show a browser notification for a critical alert
   */
  private showNotification(alert: MonitorAlert): void {
    try {
      if ('Notification' in window && Notification.permission === 'granted') {
        new Notification(alert.title, {
          body: alert.message,
          tag: `gunnars-monitor-${alert.type}`,
        });
      } else if ('Notification' in window && Notification.permission !== 'denied') {
        Notification.requestPermission().then((permission) => {
          if (permission === 'granted') {
            new Notification(alert.title, {
              body: alert.message,
              tag: `gunnars-monitor-${alert.type}`,
            });
          }
        });
      }
    } catch {
      // Notification API may not be available in Tauri webview
    }
  }
}

export const aiMonitor = new AiMonitor();
