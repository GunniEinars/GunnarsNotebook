/**
 * Notification Service (Phase 4.2)
 * 
 * Manages alerts and reminders for the application.
 * Features:
 * - In-app notifications
 * - Desktop notifications (via Tauri)
 * - Scheduled reminders
 * - Notification preferences
 */

import type { Project, Task } from '../../shared/types';
import { tauriAdapter } from './tauriAdapter';
import { formatDate } from './dateFormat';
import { isCompletedTask } from './taskStatus';

// ============================================================================
// Types
// ============================================================================

export type NotificationType =
    | 'info'
    | 'success'
    | 'warning'
    | 'error'
    | 'reminder'
    | 'alert';

export type NotificationCategory =
    | 'task'
    | 'project'
    | 'rfi'
    | 'safety'
    | 'cost'
    | 'schedule'
    | 'system';

export interface Notification {
    id: string;
    type: NotificationType;
    category: NotificationCategory;
    title: string;
    message: string;
    projectId?: string;
    taskId?: string;
    link?: string; // Deep link to relevant page
    read: boolean;
    dismissed: boolean;
    priority: 'low' | 'normal' | 'high' | 'urgent';
    createdAt: Date;
    readAt?: Date;
    dismissedAt?: Date;
    actions?: NotificationAction[];
}

export interface NotificationAction {
    id: string;
    label: string;
    action: 'link' | 'dismiss' | 'snooze' | 'custom';
    data?: unknown;
}

export interface NotificationPreferences {
    enabled: boolean;
    desktop: boolean;
    sound: boolean;
    categories: Record<NotificationCategory, boolean>;
    quietHoursStart?: string; // "22:00"
    quietHoursEnd?: string; // "07:00"
}

export interface Reminder {
    id: string;
    notificationId: string;
    scheduledFor: Date;
    recurring: boolean;
    recurringPattern?: 'daily' | 'weekly' | 'monthly';
    snoozed: boolean;
    snoozedUntil?: Date;
}

// ============================================================================
// Notification Storage
// ============================================================================

const NOTIFICATION_STORAGE_KEY = 'gunnars_notebook_notifications';
const PREFERENCES_STORAGE_KEY = 'gunnars_notebook_notification_prefs';
const REMINDER_STORAGE_KEY = 'gunnars_notebook_reminders';

// Default preferences
const DEFAULT_PREFERENCES: NotificationPreferences = {
    enabled: true,
    desktop: true,
    sound: false,
    categories: {
        task: true,
        project: true,
        rfi: true,
        safety: true,
        cost: true,
        schedule: true,
        system: true,
    },
    quietHoursStart: '22:00',
    quietHoursEnd: '07:00',
};

// ============================================================================
// Notification CRUD
// ============================================================================

/**
 * Create a new notification
 */
export function createNotification(data: {
    type: NotificationType;
    category: NotificationCategory;
    title: string;
    message: string;
    projectId?: string;
    taskId?: string;
    link?: string;
    priority?: 'low' | 'normal' | 'high' | 'urgent';
    actions?: NotificationAction[];
}): Notification {
    const notification: Notification = {
        id: crypto.randomUUID(),
        type: data.type,
        category: data.category,
        title: data.title,
        message: data.message,
        projectId: data.projectId,
        taskId: data.taskId,
        link: data.link,
        priority: data.priority || 'normal',
        read: false,
        dismissed: false,
        createdAt: new Date(),
        actions: data.actions,
    };

    // Store notification
    const notifications = getStoredNotifications();
    notifications.unshift(notification);

    // Keep only last 100 notifications
    if (notifications.length > 100) {
        notifications.splice(100);
    }

    storeNotifications(notifications);

    // Show desktop notification if enabled
    const prefs = getPreferences();
    if (prefs.enabled && prefs.desktop && prefs.categories[data.category]) {
        showDesktopNotification(notification);
    }

    return notification;
}

/**
 * Get all notifications
 */
export function getNotifications(filter?: {
    projectId?: string;
    category?: NotificationCategory;
    unreadOnly?: boolean;
    limit?: number;
}): Notification[] {
    let notifications = getStoredNotifications();

    if (filter) {
        if (filter.projectId) {
            notifications = notifications.filter(n => n.projectId === filter.projectId);
        }
        if (filter.category) {
            notifications = notifications.filter(n => n.category === filter.category);
        }
        if (filter.unreadOnly) {
            notifications = notifications.filter(n => !n.read && !n.dismissed);
        }
        if (filter.limit) {
            notifications = notifications.slice(0, filter.limit);
        }
    }

    return notifications;
}

/**
 * Mark notification as read
 */
export function markAsRead(id: string): void {
    const notifications = getStoredNotifications();
    const index = notifications.findIndex(n => n.id === id);

    if (index !== -1) {
        notifications[index].read = true;
        notifications[index].readAt = new Date();
        storeNotifications(notifications);
    }
}

/**
 * Mark all notifications as read
 */
export function markAllAsRead(projectId?: string): void {
    let notifications = getStoredNotifications();

    notifications = notifications.map(n => {
        if (!projectId || n.projectId === projectId) {
            return { ...n, read: true, readAt: new Date() };
        }
        return n;
    });

    storeNotifications(notifications);
}

/**
 * Dismiss notification
 */
export function dismissNotification(id: string): void {
    const notifications = getStoredNotifications();
    const index = notifications.findIndex(n => n.id === id);

    if (index !== -1) {
        notifications[index].dismissed = true;
        notifications[index].dismissedAt = new Date();
        storeNotifications(notifications);
    }
}

/**
 * Delete notification
 */
export function deleteNotification(id: string): void {
    const notifications = getStoredNotifications();
    const filtered = notifications.filter(n => n.id !== id);
    storeNotifications(filtered);
}

/**
 * Clear all notifications
 */
export function clearAllNotifications(): void {
    storeNotifications([]);
}

// ============================================================================
// Notification Generators
// ============================================================================

/**
 * Generate task due notifications
 */
export function generateTaskDueNotifications(tasks: Task[]): Notification[] {
    const notifications: Notification[] = [];
    const now = new Date();
    const tomorrow = new Date(now.getTime() + 24 * 60 * 60 * 1000);

    for (const task of tasks) {
        if (isCompletedTask(task) || !task.dueDate) continue;

        const dueDate = new Date(task.dueDate);

        // Overdue task
        if (dueDate < now) {
            notifications.push(createNotification({
                type: 'alert',
                category: 'task',
                title: 'Overdue Task',
                message: `Task "${task.title}" is overdue`,
                projectId: task.projectId,
                taskId: task.id,
                priority: 'high',
                link: `/projects/${task.projectId}/tasks/${task.id}`,
            }));
        }
        // Due within 24 hours
        else if (dueDate <= tomorrow) {
            notifications.push(createNotification({
                type: 'warning',
                category: 'task',
                title: 'Task Due Soon',
                message: `Task "${task.title}" is due ${formatDate(dueDate)}`,
                projectId: task.projectId,
                taskId: task.id,
                priority: 'normal',
                link: `/projects/${task.projectId}/tasks/${task.id}`,
            }));
        }
    }

    return notifications;
}

/**
 * Generate RFI due notifications
 */
export async function generateRFIDueNotifications(projectId: string): Promise<Notification[]> {
    const notifications: Notification[] = [];

    const allRfis = await tauriAdapter.invoke<any[]>('rfi:list', projectId ? { projectId } : {}).catch(() => []);
    const now = Date.now();
    const threeDaysMs = 3 * 24 * 60 * 60 * 1000;
    const openStatuses = ['draft', 'submitted', 'under_review'];

    // Overdue RFIs
    const overdue = (allRfis || []).filter(r =>
        r.responseDue && r.responseDue < now && openStatuses.includes(r.status)
    );
    for (const rfi of overdue) {
        notifications.push(createNotification({
            type: 'alert',
            category: 'rfi',
            title: 'Overdue RFI',
            message: `RFI ${rfi.rfiNo || rfi.id} is overdue`,
            projectId: rfi.projectId,
            priority: 'high',
            link: `/projects/${rfi.projectId}/rfi/${rfi.id}`,
        }));
    }

    // RFIs due within 3 days
    const dueSoon = (allRfis || []).filter(r =>
        r.responseDue && r.responseDue >= now && r.responseDue <= now + threeDaysMs && openStatuses.includes(r.status)
    );
    for (const rfi of dueSoon) {
        notifications.push(createNotification({
            type: 'warning',
            category: 'rfi',
            title: 'RFI Due Soon',
            message: `RFI ${rfi.rfiNo || rfi.id} is due ${formatDate(rfi.responseDue)}`,
            projectId: rfi.projectId,
            priority: 'normal',
            link: `/projects/${rfi.projectId}/rfi/${rfi.id}`,
        }));
    }

    return notifications;
}

/**
 * Generate cost alert notifications
 */
export function generateCostAlertNotifications(
    project: Project,
    budget: number,
    actual: number
): Notification | null {
    if (!budget) return null;

    const variancePercent = ((budget - actual) / budget) * 100;

    if (variancePercent < -15) {
        return createNotification({
            type: 'error',
            category: 'cost',
            title: 'Critical Budget Overrun',
            message: `${project.name} is over budget by ${Math.abs(variancePercent).toFixed(1)}%`,
            projectId: project.id,
            priority: 'urgent',
            link: `/projects/${project.id}/finance`,
        });
    } else if (variancePercent < -5) {
        return createNotification({
            type: 'warning',
            category: 'cost',
            title: 'Budget Warning',
            message: `${project.name} is approaching budget limit`,
            projectId: project.id,
            priority: 'high',
            link: `/projects/${project.id}/finance`,
        });
    }

    return null;
}

/**
 * Generate safety alert notifications
 */
export async function generateSafetyNotifications(projectId: string): Promise<Notification[]> {
    const notifications: Notification[] = [];

    // Import safety service dynamically
    const { getPhotosWithSafetyConcerns } = await import('./photoDocumentationService');

    const safetyPhotos = await getPhotosWithSafetyConcerns(projectId);

    if (safetyPhotos.length > 0) {
        const criticalCount = safetyPhotos.filter(p =>
            p.aiAnalysis?.safetyConcerns.some(c => c.severity === 'critical')
        ).length;

        if (criticalCount > 0) {
            notifications.push(createNotification({
                type: 'alert',
                category: 'safety',
                title: 'Critical Safety Concerns',
                message: `${criticalCount} critical safety issue(s) detected in photos`,
                projectId,
                priority: 'urgent',
                link: `/projects/${projectId}/photos?safety=true`,
            }));
        }
    }

    return notifications;
}

// ============================================================================
// Desktop Notifications
// ============================================================================

/**
 * Show desktop notification via Tauri
 */
async function showDesktopNotification(notification: Notification): Promise<void> {
    // Check if in quiet hours
    if (isQuietHours()) return;

    try {
        // Use browser Notification API (works in Tauri WebView2)
        if ('Notification' in window) {
            if (Notification.permission === 'granted') {
                new Notification(notification.title, {
                    body: notification.message,
                    icon: getNotificationIcon(notification.type),
                });
            } else if (Notification.permission !== 'denied') {
                const permission = await Notification.requestPermission();
                if (permission === 'granted') {
                    new Notification(notification.title, {
                        body: notification.message,
                        icon: getNotificationIcon(notification.type),
                    });
                }
            }
        }
    } catch (error) {
        console.error('Error showing desktop notification:', error);
    }
}

/**
 * Get notification icon based on type
 */
function getNotificationIcon(type: NotificationType): string {
    switch (type) {
        case 'success': return '✅';
        case 'warning': return '⚠️';
        case 'error': return '❌';
        case 'alert': return '🚨';
        case 'reminder': return '⏰';
        default: return 'ℹ️';
    }
}

/**
 * Check if current time is within quiet hours
 */
function isQuietHours(): boolean {
    const prefs = getPreferences();
    if (!prefs.quietHoursStart || !prefs.quietHoursEnd) return false;

    const now = new Date();
    const currentTime = now.getHours() * 60 + now.getMinutes();

    const [startH, startM] = prefs.quietHoursStart.split(':').map(Number);
    const [endH, endM] = prefs.quietHoursEnd.split(':').map(Number);

    const startMinutes = startH * 60 + startM;
    const endMinutes = endH * 60 + endM;

    if (startMinutes > endMinutes) {
        // Quiet hours span midnight
        return currentTime >= startMinutes || currentTime < endMinutes;
    } else {
        return currentTime >= startMinutes && currentTime < endMinutes;
    }
}

// ============================================================================
// Preferences
// ============================================================================

/**
 * Get notification preferences
 */
export function getPreferences(): NotificationPreferences {
    try {
        const stored = localStorage.getItem(PREFERENCES_STORAGE_KEY);
        if (stored) {
            return { ...DEFAULT_PREFERENCES, ...JSON.parse(stored) };
        }
    } catch (error) {
        console.error('Error loading notification preferences:', error);
    }
    return DEFAULT_PREFERENCES;
}

/**
 * Update notification preferences
 */
export function updatePreferences(updates: Partial<NotificationPreferences>): NotificationPreferences {
    const current = getPreferences();
    const updated = { ...current, ...updates };
    localStorage.setItem(PREFERENCES_STORAGE_KEY, JSON.stringify(updated));
    return updated;
}

// ============================================================================
// Reminders
// ============================================================================

/**
 * Schedule a reminder
 */
export function scheduleReminder(
    notificationId: string,
    scheduledFor: Date,
    recurring?: 'daily' | 'weekly' | 'monthly'
): Reminder {
    const reminder: Reminder = {
        id: crypto.randomUUID(),
        notificationId,
        scheduledFor,
        recurring: !!recurring,
        recurringPattern: recurring,
        snoozed: false,
    };

    const reminders = getStoredReminders();
    reminders.push(reminder);
    storeReminders(reminders);

    return reminder;
}

/**
 * Get due reminders
 */
export function getDueReminders(): Reminder[] {
    const reminders = getStoredReminders();
    const now = new Date();

    return reminders.filter(r =>
        !r.snoozed && new Date(r.scheduledFor) <= now
    );
}

/**
 * Snooze a reminder
 */
export function snoozeReminder(id: string, snoozeUntil: Date): void {
    const reminders = getStoredReminders();
    const index = reminders.findIndex(r => r.id === id);

    if (index !== -1) {
        reminders[index].snoozed = true;
        reminders[index].snoozedUntil = snoozeUntil;
        storeReminders(reminders);
    }
}

/**
 * Dismiss a reminder
 */
export function dismissReminder(id: string): void {
    const reminders = getStoredReminders();
    const filtered = reminders.filter(r => r.id !== id);
    storeReminders(filtered);
}

// ============================================================================
// Storage Helpers
// ============================================================================

function getStoredNotifications(): Notification[] {
    try {
        const stored = localStorage.getItem(NOTIFICATION_STORAGE_KEY);
        if (stored) {
            const parsed = JSON.parse(stored);
            return parsed.map((n: Notification) => ({
                ...n,
                createdAt: new Date(n.createdAt),
                readAt: n.readAt ? new Date(n.readAt) : undefined,
                dismissedAt: n.dismissedAt ? new Date(n.dismissedAt) : undefined,
            }));
        }
    } catch (error) {
        console.error('Error loading notifications:', error);
    }
    return [];
}

function storeNotifications(notifications: Notification[]): void {
    try {
        localStorage.setItem(NOTIFICATION_STORAGE_KEY, JSON.stringify(notifications));
    } catch (error) {
        console.error('Error storing notifications:', error);
    }
}

function getStoredReminders(): Reminder[] {
    try {
        const stored = localStorage.getItem(REMINDER_STORAGE_KEY);
        if (stored) {
            const parsed = JSON.parse(stored);
            return parsed.map((r: Reminder) => ({
                ...r,
                scheduledFor: new Date(r.scheduledFor),
                snoozedUntil: r.snoozedUntil ? new Date(r.snoozedUntil) : undefined,
            }));
        }
    } catch (error) {
        console.error('Error loading reminders:', error);
    }
    return [];
}

function storeReminders(reminders: Reminder[]): void {
    try {
        localStorage.setItem(REMINDER_STORAGE_KEY, JSON.stringify(reminders));
    } catch (error) {
        console.error('Error storing reminders:', error);
    }
}

// ============================================================================
// Utility Functions
// ============================================================================

/**
 * Get notification type color
 */
export function getTypeColor(type: NotificationType): string {
    const colorMap: Record<NotificationType, string> = {
        info: 'bg-blue-100 text-blue-800 border-blue-200',
        success: 'bg-green-100 text-green-800 border-green-200',
        warning: 'bg-yellow-100 text-yellow-800 border-yellow-200',
        error: 'bg-red-100 text-red-800 border-red-200',
        alert: 'bg-red-100 text-red-800 border-red-200',
        reminder: 'bg-purple-100 text-purple-800 border-purple-200',
    };
    return colorMap[type];
}

/**
 * Get notification type icon
 */
export function getTypeIcon(type: NotificationType): string {
    const iconMap: Record<NotificationType, string> = {
        info: 'ℹ️',
        success: '✅',
        warning: '⚠️',
        error: '❌',
        alert: '🚨',
        reminder: '⏰',
    };
    return iconMap[type];
}

/**
 * Get category display text
 */
export function getCategoryText(category: NotificationCategory): string {
    const categoryMap: Record<NotificationCategory, string> = {
        task: 'Tasks',
        project: 'Project',
        rfi: 'RFI',
        safety: 'Safety',
        cost: 'Cost',
        schedule: 'Schedule',
        system: 'System',
    };
    return categoryMap[category];
}

/**
 * Get unread count
 */
export function getUnreadCount(projectId?: string): number {
    return getNotifications({ projectId, unreadOnly: true }).length;
}

/**
 * Format relative time
 */
export function formatRelativeTime(date: Date): string {
    const now = new Date();
    const diff = now.getTime() - new Date(date).getTime();

    const minutes = Math.floor(diff / 60000);
    const hours = Math.floor(diff / 3600000);
    const days = Math.floor(diff / 86400000);

    if (minutes < 1) return 'Just now';
    if (minutes < 60) return `${minutes}m ago`;
    if (hours < 24) return `${hours}h ago`;
    if (days < 7) return `${days}d ago`;

    return formatDate(date);
}



