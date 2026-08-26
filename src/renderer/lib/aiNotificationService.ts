/**
 * AI Notification Service - Proactive alerts for construction management
 *
 * Monitors:
 * - Tasks due soon (tomorrow/overdue)
 * - Schedule risks
 * - Budget risks
 * - RFI responses needed
 *
 * Sends notifications via the app's notification system.
 */

import { eventBus } from './eventBus';
import { userPreferences, UserPreferences } from './userPreferences';
import { tauriAdapter } from './tauriAdapter';
import { isCompletedTask } from './taskStatus';

export interface NotificationItem {
  id: string;
  type: 'task_due' | 'schedule_risk' | 'budget_risk' | 'rfi_pending' | 'safety_alert';
  title: string;
  message: string;
  projectId?: string;
  severity: 'info' | 'warning' | 'critical';
  timestamp: number;
  read: boolean;
}

class AINotificationService {
  private notifications: NotificationItem[] = [];
  private preferences: UserPreferences | null = null;
  private initialized = false;
  private unsubscribes: (() => void)[] = [];
  private dailyCheckInterval: ReturnType<typeof setInterval> | null = null;

  async init(): Promise<void> {
    if (this.initialized) {
      console.log('[AINotifications] Already initialized, skipping');
      return;
    }

    // Load preferences
    this.preferences = await userPreferences.load();

    // Listen for relevant events
    this.unsubscribes.push(eventBus.on('task:created', this.onTaskCreated.bind(this)));
    this.unsubscribes.push(eventBus.on('task:due_soon', this.onTaskDueSoon.bind(this)));
    this.unsubscribes.push(eventBus.on('schedule:risk_detected', this.onScheduleRisk.bind(this)));
    this.unsubscribes.push(eventBus.on('budget:risk_detected', this.onBudgetRisk.bind(this)));
    this.unsubscribes.push(eventBus.on('rfi:pending', this.onRFIPending.bind(this)));

    // Daily check timer
    this.startDailyCheck();

    this.initialized = true;
    console.log('[AINotifications] Initialized');
  }

  /**
   * Cleanup - call this on shutdown to prevent duplicate subscriptions
   */
  cleanup(): void {
    if (!this.initialized) return;

    // Unsubscribe from event bus
    this.unsubscribes.forEach(unsub => unsub());
    this.unsubscribes = [];

    // Clear daily check interval
    if (this.dailyCheckInterval) {
      clearInterval(this.dailyCheckInterval);
      this.dailyCheckInterval = null;
    }

    this.initialized = false;
    console.log('[AINotifications] Cleanup complete');
  }

  /**
   * Daily check for proactive notifications
   */
  private async startDailyCheck(): Promise<void> {
    // Run initial check after 5 seconds (gives time for data to load)
    setTimeout(() => this.runDailyCheck(), 5000);

    // Then run every hour - store ID so we can clean up on shutdown
    this.dailyCheckInterval = setInterval(() => this.runDailyCheck(), 3600000);
  }

  private async runDailyCheck(): Promise<void> {
    if (!this.preferences?.autoGenerateInsights) return;

    try {
      // Check for tasks due tomorrow
      await this.checkTasksDueSoon();

      // Check for schedule risks
      await this.checkScheduleRisks();

      // Check for budget risks
      await this.checkBudgetRisks();

      console.log('[AINotifications] Daily check complete');
    } catch (error) {
      console.warn('[AINotifications] Daily check failed:', error);
    }
  }

  private async checkTasksDueSoon(): Promise<void> {
    if (!this.preferences?.notifyOnTaskDue) return;

    try {
      // Get all projects
      const projects = await tauriAdapter.invoke('project:list', {}) as any[] || [];

      for (const project of projects) {
        const tasks = await tauriAdapter.invoke('task:list', { projectId: project.id }) as any[] || [];

        const now = new Date();
        const tomorrow = new Date();
        tomorrow.setDate(tomorrow.getDate() + 1);
        tomorrow.setHours(23, 59, 59, 999);

        const overdue = tasks.filter(t => {
          if (!t.dueDate || isCompletedTask(t)) return false;
          return new Date(t.dueDate) < now;
        });

        const dueTomorrow = tasks.filter(t => {
          if (!t.dueDate || isCompletedTask(t)) return false;
          const dueDate = new Date(t.dueDate);
          return dueDate <= tomorrow && dueDate > now;
        });

        if (overdue.length > 0) {
          this.addNotification({
            type: 'task_due',
            title: 'Overdue Tasks',
            message: `${overdue.length} task(s) overdue in ${project.name}`,
            projectId: project.id,
            severity: 'critical',
          });
        }

        if (dueTomorrow.length > 0) {
          this.addNotification({
            type: 'task_due',
            title: 'Tasks Due Tomorrow',
            message: `${dueTomorrow.length} task(s) due tomorrow in ${project.name}`,
            projectId: project.id,
            severity: 'warning',
          });
        }
      }
    } catch (error) {
      console.warn('[AINotifications] Task check failed:', error);
    }
  }

  private async checkScheduleRisks(): Promise<void> {
    if (!this.preferences?.notifyOnScheduleRisk) return;

    try {
      const projects = await tauriAdapter.invoke('project:list', {}) as any[] || [];
      const now = new Date();

      for (const project of projects) {
        const tasks = await tauriAdapter.invoke('task:list', { projectId: project.id }) as any[] || [];

        // Schedule risk: tasks that are overdue and not yet done
        const overdueActive = tasks.filter(t => {
          if (!t.dueDate || isCompletedTask(t)) return false;
          return new Date(t.dueDate) < now;
        });

        if (overdueActive.length >= 3) {
          this.addNotification({
            type: 'schedule_risk',
            title: 'Schedule Risk Alert',
            message: `${overdueActive.length} overdue tasks in ${project.name}`,
            projectId: project.id,
            severity: overdueActive.length >= 5 ? 'critical' : 'warning',
          });
        }
      }
    } catch (error) {
      console.warn('[AINotifications] Schedule check failed:', error);
    }
  }

  private async checkBudgetRisks(): Promise<void> {
    if (!this.preferences?.notifyOnBudgetRisk) return;

    try {
      const projects = await tauriAdapter.invoke('project:list', {}) as any[] || [];

      for (const project of projects) {
        const tasks = await tauriAdapter.invoke('task:list', { projectId: project.id }) as any[] || [];

        // Budget/progress risk heuristic: many blocked tasks = project is stuck
        const blockedTasks = tasks.filter(t => t.status === 'blocked');

        if (blockedTasks.length >= 3) {
          this.addNotification({
            type: 'budget_risk',
            title: 'Project Progress Risk',
            message: `${blockedTasks.length} blocked task(s) in ${project.name} — review required`,
            projectId: project.id,
            severity: 'warning',
          });
        }
      }
    } catch (error) {
      console.warn('[AINotifications] Budget check failed:', error);
    }
  }

  private addNotification(notification: Omit<NotificationItem, 'id' | 'timestamp' | 'read'>): void {
    const item: NotificationItem = {
      ...notification,
      id: `notif_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`,
      timestamp: Date.now(),
      read: false,
    };

    this.notifications.unshift(item);

    // Keep only last 50
    if (this.notifications.length > 50) {
      this.notifications = this.notifications.slice(0, 50);
    }

    // Send system notification
    this.sendSystemNotification(item);

    // Emit for UI
    eventBus.emit('ai:notification', { notification: item });

    console.log('[AINotifications] New notification:', item.title);
  }

  private sendSystemNotification(notification: NotificationItem): void {
    if ('Notification' in window && Notification.permission === 'granted') {
      new Notification(notification.title, {
        body: notification.message,
        icon: '/icon.png',
      });
    }
  }

  // Event handlers
  private onTaskCreated(event: any): void {
    // Could check if it's a common task pattern and learn
    if (event.data?.title) {
      userPreferences.learnFrequentTask(event.data.title);
    }
  }

  private onTaskDueSoon(event: any): void {
    if (!this.preferences?.notifyOnTaskDue) return;

    this.addNotification({
      type: 'task_due',
      title: 'Task Due Soon',
      message: event.data?.title || 'A task is due soon',
      projectId: event.projectId,
      severity: 'warning',
    });
  }

  private onScheduleRisk(event: any): void {
    if (!this.preferences?.notifyOnScheduleRisk) return;

    this.addNotification({
      type: 'schedule_risk',
      title: 'Schedule Risk',
      message: event.data?.description || 'Schedule risk detected',
      projectId: event.projectId,
      severity: event.data?.severity === 'high' ? 'critical' : 'warning',
    });
  }

  private onBudgetRisk(event: any): void {
    if (!this.preferences?.notifyOnBudgetRisk) return;

    this.addNotification({
      type: 'budget_risk',
      title: 'Budget Risk',
      message: event.data?.description || 'Budget risk detected',
      projectId: event.projectId,
      severity: event.data?.severity === 'high' ? 'critical' : 'warning',
    });
  }

  private onRFIPending(event: any): void {
    if (!this.preferences?.notifyOnRFI) return;

    this.addNotification({
      type: 'rfi_pending',
      title: 'RFI Pending Response',
      message: event.data?.title || 'RFI needs response',
      projectId: event.projectId,
      severity: 'info',
    });
  }

  // Public API
  getNotifications(): NotificationItem[] {
    return [...this.notifications];
  }

  getUnreadCount(): number {
    return this.notifications.filter(n => !n.read).length;
  }

  markAsRead(id: string): void {
    const notif = this.notifications.find(n => n.id === id);
    if (notif) {
      notif.read = true;
    }
  }

  markAllAsRead(): void {
    this.notifications.forEach(n => n.read = true);
  }

  async requestPermission(): Promise<boolean> {
    if (!('Notification' in window)) return false;

    if (Notification.permission === 'granted') return true;

    const permission = await Notification.requestPermission();
    return permission === 'granted';
  }
}

export const aiNotificationService = new AINotificationService();



