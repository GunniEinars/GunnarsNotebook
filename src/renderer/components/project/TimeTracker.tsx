/**
 * Time Tracker Component (Phase 1.2)
 * 
 * Provides UI for tracking time on projects and tasks.
 * Features:
 * - Start/stop timer
 * - Manual time entry
 * - Time summary display
 * - Cost calculation based on hourly rate
 */

import { useState, useEffect, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { Play, Square, Plus, Trash2, Clock, User } from 'lucide-react';
import type { TimeEntry, TimeSummary } from '../../../shared/types';
import {
    createTimeEntry,
    listTimeEntries,
    deleteTimeEntry,
    getTimeSummary,
    startTimeTracking,
    stopTimeTracking,
    formatDuration,
    formatCost,
} from '../../lib/timeTrackingService';
import { formatDate } from '../../lib/dateFormat';

interface TimeTrackerProps {
    projectId: string;
    taskId?: string;
    hourlyRate?: number;
    onTimeUpdate?: () => void;
}

export function TimeTracker({ projectId, taskId, hourlyRate = 0, onTimeUpdate }: TimeTrackerProps) {
    const { t } = useTranslation(['project', 'common']);
    const [entries, setEntries] = useState<TimeEntry[]>([]);
    const [summary, setSummary] = useState<TimeSummary | null>(null);
    const [isTracking, setIsTracking] = useState(false);
    const [activeEntry, setActiveEntry] = useState<TimeEntry | null>(null);
    const [elapsedTime, setElapsedTime] = useState(0);
    const [showManualEntry, setShowManualEntry] = useState(false);
    const [userName, setUserName] = useState(t('project:defaultUserName'));
    const [description, setDescription] = useState('');
    const [manualMinutes, setManualMinutes] = useState(60);
    const [billable, setBillable] = useState(true);
    const [loading, setLoading] = useState(false);

    // Load time entries and summary
    const loadData = useCallback(async () => {
        try {
            setLoading(true);
            const [entriesData, summaryData] = await Promise.all([
                listTimeEntries({ projectId, taskId }),
                getTimeSummary(projectId),
            ]);
            setEntries(entriesData);
            setSummary(summaryData);

            // Check for active (running) entry
            const active = entriesData.find(e => e.endTime === null);
            if (active) {
                setActiveEntry(active);
                setIsTracking(true);
            }
        } catch (error) {
            console.error('Failed to load time data:', error);
        } finally {
            setLoading(false);
        }
    }, [projectId, taskId]);

    useEffect(() => {
        loadData();
    }, [loadData]);

    // Update elapsed time for active tracking
    useEffect(() => {
        if (!isTracking || !activeEntry) return;

        const interval = setInterval(() => {
            const start = new Date(activeEntry.startTime).getTime();
            const now = Date.now();
            setElapsedTime(Math.floor((now - start) / 60000));
        }, 1000);

        return () => clearInterval(interval);
    }, [isTracking, activeEntry]);

    // Start time tracking
    const handleStartTracking = async () => {
        try {
            const entry = await startTimeTracking({
                projectId,
                taskId,
                userName,
                description: description || t('project:workingOnTaskDefault'),
                billable,
                hourlyRate: billable ? hourlyRate : undefined,
            });
            setActiveEntry(entry);
            setIsTracking(true);
            setEntries(prev => [entry, ...prev]);
        } catch (error) {
            console.error('Failed to start tracking:', error);
        }
    };

    // Stop time tracking
    const handleStopTracking = async () => {
        if (!activeEntry) return;

        try {
            const updated = await stopTimeTracking(activeEntry.id);
            setActiveEntry(null);
            setIsTracking(false);
            setElapsedTime(0);
            setEntries(prev => prev.map(e => e.id === updated.id ? updated : e));
            await loadData();
            onTimeUpdate?.();
        } catch (error) {
            console.error('Failed to stop tracking:', error);
        }
    };

    // Add manual time entry
    const handleManualEntry = async () => {
        try {
            const now = new Date();
            const startTime = new Date(now.getTime() - manualMinutes * 60000);

            await createTimeEntry({
                projectId,
                taskId,
                userName,
                description,
                startTime,
                endTime: now,
                durationMinutes: manualMinutes,
                billable,
                hourlyRate: billable ? hourlyRate : undefined,
            });

            setShowManualEntry(false);
            setDescription('');
            setManualMinutes(60);
            await loadData();
            onTimeUpdate?.();
        } catch (error) {
            console.error('Failed to create manual entry:', error);
        }
    };

    // Delete time entry
    const handleDeleteEntry = async (id: string) => {
        try {
            await deleteTimeEntry(id);
            setEntries(prev => prev.filter(e => e.id !== id));
            await loadData();
            onTimeUpdate?.();
        } catch (error) {
            console.error('Failed to delete entry:', error);
        }
    };

    return (
        <div className="bg-card rounded-lg shadow-sm border border-border p-4">
            {/* Header */}
            <div className="flex items-center justify-between mb-4">
                <h3 className="text-lg font-semibold text-card-foreground flex items-center gap-2">
                    <Clock className="w-5 h-5" />
                    {t('project:timeTrackingTitle')}
                </h3>
                {summary && (
                    <div className="text-sm text-muted-foreground">
                        {t('project:totalLabel')} {formatDuration(summary.totalMinutes)} ({formatCost(summary.totalCost)})
                    </div>
                )}
            </div>

            {/* Timer Section */}
            <div className="bg-muted rounded-lg p-4 mb-4">
                <div className="flex items-center justify-between">
                    <div className="flex items-center gap-4">
                        {isTracking ? (
                            <>
                                <div className="flex items-center gap-2">
                                    <div className="w-3 h-3 bg-red-500 rounded-full animate-pulse" />
                                    <span className="text-2xl font-mono font-bold text-card-foreground">
                                        {formatDuration(elapsedTime)}
                                    </span>
                                </div>
                                <span className="text-sm text-muted-foreground">{activeEntry?.description}</span>
                            </>
                        ) : (
                            <span className="text-muted-foreground">{t('project:readyToTrackTime')}</span>
                        )}
                    </div>

                    <div className="flex items-center gap-2">
                        {isTracking ? (
                            <button
                                onClick={handleStopTracking}
                                className="flex items-center gap-2 px-4 py-2 bg-red-600 text-white rounded-lg hover:bg-red-700 transition-colors"
                            >
                                <Square className="w-4 h-4" />
                                {t('project:stopTracking')}
                            </button>
                        ) : (
                            <>
                                <button
                                    onClick={handleStartTracking}
                                    className="flex items-center gap-2 px-4 py-2 bg-green-600 text-white rounded-lg hover:bg-green-700 transition-colors"
                                >
                                    <Play className="w-4 h-4" />
                                    {t('project:startTracking')}
                                </button>
                                <button
                                    onClick={() => setShowManualEntry(true)}
                                    className="flex items-center gap-2 px-4 py-2 bg-primary text-primary-foreground rounded-lg hover:bg-primary/90 transition-colors"
                                >
                                    <Plus className="w-4 h-4" />
                                    {t('project:addManualEntry')}
                                </button>
                            </>
                        )}
                    </div>
                </div>

                {/* Quick settings */}
                {!isTracking && (
                    <div className="mt-3 flex items-center gap-4 text-sm">
                        <div className="flex items-center gap-2">
                            <User className="w-4 h-4 text-muted-foreground" />
                            <input
                                type="text"
                                value={userName}
                                onChange={(e) => setUserName(e.target.value)}
                                className="border border-input rounded px-2 py-1 text-sm bg-background text-foreground"
                                placeholder={t('project:yourNamePlaceholder')}
                            />
                        </div>
                        <label className="flex items-center gap-2">
                            <input
                                type="checkbox"
                                checked={billable}
                                onChange={(e) => setBillable(e.target.checked)}
                                className="rounded border-input"
                            />
                            {t('project:billableLabel')}
                        </label>
                        {billable && hourlyRate > 0 && (
                            <span className="text-muted-foreground">@ ${hourlyRate}{t('project:perHourSuffix')}</span>
                        )}
                    </div>
                )}
            </div>

            {/* Manual Entry Modal */}
            {showManualEntry && (
                <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
                    <div className="bg-card rounded-lg p-6 w-full max-w-md">
                        <h4 className="text-lg font-semibold mb-4">{t('project:addManualTimeEntryTitle')}</h4>

                        <div className="space-y-4">
                            <div>
                                <label className="block text-sm font-medium text-foreground mb-1">
                                    {t('common:description')}
                                </label>
                                <input
                                    type="text"
                                    value={description}
                                    onChange={(e) => setDescription(e.target.value)}
                                    className="w-full border border-input rounded-lg px-3 py-2 bg-background text-foreground"
                                    placeholder={t('project:whatDidYouWorkOnPlaceholder')}
                                />
                            </div>

                            <div>
                                <label className="block text-sm font-medium text-foreground mb-1">
                                    {t('project:durationMinutesLabel')}
                                </label>
                                <input
                                    type="number"
                                    value={manualMinutes}
                                    onChange={(e) => setManualMinutes(parseInt(e.target.value) || 0)}
                                    className="w-full border border-input rounded-lg px-3 py-2 bg-background text-foreground"
                                    min="1"
                                />
                            </div>

                            <div className="flex items-center gap-4">
                                <label className="flex items-center gap-2">
                                    <input
                                        type="checkbox"
                                        checked={billable}
                                        onChange={(e) => setBillable(e.target.checked)}
                                        className="rounded border-input"
                                    />
                                    {t('project:billableLabel')}
                                </label>
                                {billable && hourlyRate > 0 && (
                                    <span className="text-sm text-muted-foreground">
                                        {t('project:costLabel')} {formatCost((manualMinutes / 60) * hourlyRate)}
                                    </span>
                                )}
                            </div>
                        </div>

                        <div className="flex justify-end gap-2 mt-6">
                            <button
                                onClick={() => setShowManualEntry(false)}
                                className="px-4 py-2 text-foreground hover:bg-muted rounded-lg"
                            >
                                {t('common:cancel')}
                            </button>
                            <button
                                onClick={handleManualEntry}
                                className="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700"
                            >
                                {t('project:addEntryButton')}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Time Entries List */}
            <div className="space-y-2">
                <h4 className="text-sm font-medium text-foreground">{t('project:recentEntriesTitle')}</h4>
                {loading ? (
                    <div className="text-center py-4 text-muted-foreground">{t('common:loading')}</div>
                ) : entries.length === 0 ? (
                    <div className="text-center py-4 text-muted-foreground">{t('project:noTimeEntriesYet')}</div>
                ) : (
                    <div className="max-h-64 overflow-y-auto">
                        {entries.slice(0, 10).map((entry) => (
                            <div
                                key={entry.id}
                                className="flex items-center justify-between py-2 px-3 hover:bg-muted rounded-lg"
                            >
                                <div className="flex-1">
                                    <div className="flex items-center gap-2">
                                        <span className="font-medium text-foreground">{entry.userName}</span>
                                        {entry.billable && (
                                            <span className="text-xs bg-green-100 text-green-700 px-2 py-0.5 rounded">
                                                {t('project:billableLabel')}
                                            </span>
                                        )}
                                    </div>
                                    <div className="text-sm text-muted-foreground">{entry.description}</div>
                                    <div className="text-xs text-muted-foreground/70">
                                        {formatDate(entry.startTime)}
                                    </div>
                                </div>
                                <div className="text-right">
                                    <div className="font-medium">{formatDuration(entry.durationMinutes)}</div>
                                    {entry.cost > 0 && (
                                        <div className="text-sm text-green-600">{formatCost(entry.cost)}</div>
                                    )}
                                </div>
                                <button
                                    onClick={() => handleDeleteEntry(entry.id)}
                                    className="ml-2 p-1 text-muted-foreground hover:text-destructive"
                                >
                                    <Trash2 className="w-4 h-4" />
                                </button>
                            </div>
                        ))}
                    </div>
                )}
            </div>

            {/* Summary Stats */}
            {summary && summary.totalMinutes > 0 && (
                <div className="mt-4 pt-4 border-t border-border">
                    <div className="grid grid-cols-3 gap-4 text-center">
                        <div>
                            <div className="text-2xl font-bold text-foreground">
                                {formatDuration(summary.billableMinutes)}
                            </div>
                            <div className="text-xs text-muted-foreground">{t('project:billableLabel')}</div>
                        </div>
                        <div>
                            <div className="text-2xl font-bold text-foreground">
                                {formatDuration(summary.nonBillableMinutes)}
                            </div>
                            <div className="text-xs text-muted-foreground">{t('project:nonBillableLabel')}</div>
                        </div>
                        <div>
                            <div className="text-2xl font-bold text-green-500 dark:text-green-400">
                                {formatCost(summary.totalCost)}
                            </div>
                            <div className="text-xs text-muted-foreground">{t('project:totalCostLabel')}</div>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}

export default TimeTracker;


