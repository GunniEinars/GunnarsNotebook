/**
 * Time Tracking Service (Phase 1.2)
 * 
 * Provides hour-based planning with cost derivation for construction projects.
 * Integrates with the Tauri backend for persistence.
 */

import type { TimeEntry, TimeEntryCreate, TimeEntryUpdate, TimeSummary } from '../../shared/types';
import { tauriAdapter } from './tauriAdapter';
import { formatCurrency } from './currencyFormat';

// Helper to invoke Tauri commands
async function invoke<T>(channel: string, data?: unknown): Promise<T> {
    return tauriAdapter.invoke<T>(channel, data);
}

/**
 * Create a new time entry
 */
export async function createTimeEntry(entry: TimeEntryCreate): Promise<TimeEntry> {
    return invoke<TimeEntry>('timeEntry:create', entry);
}

/**
 * List time entries with optional filters
 */
export async function listTimeEntries(filters?: {
    projectId?: string;
    taskId?: string;
    userName?: string;
    startDate?: number;
    endDate?: number;
}): Promise<TimeEntry[]> {
    return invoke<TimeEntry[]>('timeEntry:list', filters || {});
}

/**
 * Update a time entry
 */
export async function updateTimeEntry(id: string, updates: TimeEntryUpdate): Promise<TimeEntry> {
    return invoke<TimeEntry>('timeEntry:update', { id, data: updates });
}

/**
 * Delete a time entry
 */
export async function deleteTimeEntry(id: string): Promise<boolean> {
    return invoke<boolean>('timeEntry:delete', { id });
}

/**
 * Get time summary for a project
 */
export async function getTimeSummary(
    projectId: string,
    startDate?: number,
    endDate?: number
): Promise<TimeSummary> {
    return invoke<TimeSummary>('timeEntry:summary', { projectId, startDate, endDate });
}

/**
 * Start a new time tracking session
 * Returns the created entry with endTime null (in progress)
 */
export async function startTimeTracking(options: {
    projectId?: string;
    taskId?: string;
    userName: string;
    description?: string;
    billable?: boolean;
    hourlyRate?: number;
}): Promise<TimeEntry> {
    const entry: TimeEntryCreate = {
        ...options,
        startTime: new Date(),
        durationMinutes: 0,
    };
    return createTimeEntry(entry);
}

/**
 * Stop a running time entry
 * Calculates duration and cost automatically
 */
export async function stopTimeTracking(entryId: string): Promise<TimeEntry> {
    const endTime = new Date();

    // Get the existing entry to calculate duration
    const entries = await listTimeEntries({});
    const entry = entries.find(e => e.id === entryId);

    if (!entry) {
        throw new Error('Time entry not found');
    }

    const startTime = new Date(entry.startTime);
    const durationMinutes = Math.round((endTime.getTime() - startTime.getTime()) / 60000);

    return updateTimeEntry(entryId, {
        endTime,
        durationMinutes,
    });
}

/**
 * Format minutes to human-readable string
 */
export function formatDuration(minutes: number): string {
    const hours = Math.floor(minutes / 60);
    const mins = minutes % 60;

    if (hours === 0) {
        return `${mins}m`;
    }
    if (mins === 0) {
        return `${hours}h`;
    }
    return `${hours}h ${mins}m`;
}

/**
 * Format cost to currency string
 */
export function formatCost(cost: number, currency: string = 'ISK'): string {
    // Labour cost on a Verkis project is ISK. ICU-free — see currencyFormat.ts.
    return formatCurrency(cost, currency);
}

/**
 * Calculate cost from hours and rate
 */
export function calculateCost(hours: number, hourlyRate: number): number {
    return hours * hourlyRate;
}

/**
 * Get all unique users who have logged time
 */
export async function getTimeTrackingUsers(): Promise<string[]> {
    const entries = await listTimeEntries({});
    const users = new Set(entries.map(e => e.userName));
    return Array.from(users).sort();
}

/**
 * Get total time tracked for a project today
 */
export async function getTodayTime(projectId: string): Promise<number> {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const startOfDay = today.getTime();
    const endOfDay = startOfDay + 24 * 60 * 60 * 1000;

    const summary = await getTimeSummary(projectId, startOfDay, endOfDay);
    return summary.totalMinutes;
}

/**
 * Get weekly time summary for a project
 */
export async function getWeeklyTimeSummary(projectId: string): Promise<TimeSummary> {
    const now = new Date();
    const startOfWeek = new Date(now);
    startOfWeek.setDate(now.getDate() - now.getDay()); // Sunday
    startOfWeek.setHours(0, 0, 0, 0);

    const endOfWeek = new Date(startOfWeek);
    endOfWeek.setDate(startOfWeek.getDate() + 7);

    return getTimeSummary(
        projectId,
        startOfWeek.getTime(),
        endOfWeek.getTime()
    );
}

/**
 * Export time entries to CSV format
 */
export async function exportTimeEntriesToCSV(
    projectId: string,
    startDate?: number,
    endDate?: number
): Promise<string> {
    const summary = await getTimeSummary(projectId, startDate, endDate);

    const headers = ['Date', 'User', 'Task', 'Description', 'Duration (min)', 'Billable', 'Rate', 'Cost'];
    const rows = summary.entries.map(entry => [
        new Date(entry.startTime).toISOString().split('T')[0],
        entry.userName,
        entry.taskId || '',
        entry.description,
        entry.durationMinutes.toString(),
        entry.billable ? 'Yes' : 'No',
        entry.hourlyRate?.toString() || '',
        entry.cost.toFixed(2),
    ]);

    const csv = [
        headers.join(','),
        ...rows.map(row => row.map(cell => `"${cell}"`).join(',')),
    ].join('\n');

    return csv;
}



