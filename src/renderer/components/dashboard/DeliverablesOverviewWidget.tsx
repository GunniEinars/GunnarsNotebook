/**
 * Deliverables Overview Widget
 *
 * Dashboard widget showing aggregate deliverables metrics across all projects.
 */

import { useEffect, useState, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { Card, CardContent, CardHeader, CardTitle } from '../ui/card';
import { Package, CheckCircle2, Clock, AlertCircle, Loader2 } from 'lucide-react';
import type { DeliverableSummary, Project } from '@/shared/types';
import { tauriAdapter } from '../../lib/tauriAdapter';
import { visibleProjects } from '../../lib/projectVisibility';
import { useProjectVisibilityStore } from '../../store/useProjectVisibilityStore';

interface DeliverablesOverviewWidgetProps {
    projectId?: string;
}

export function DeliverablesOverviewWidget({ projectId }: DeliverablesOverviewWidgetProps) {
    const { t } = useTranslation(['dashboard', 'project']);
    const showParked = useProjectVisibilityStore((s) => s.showParked);
    const [loading, setLoading] = useState(true);
    const [summary, setSummary] = useState<DeliverableSummary | null>(null);
    const [error, setError] = useState<string | null>(null);

    const loadSummary = useCallback(async () => {
        try {
            setLoading(true);
            setError(null);

            let summaryData: DeliverableSummary | null = null;

            if (projectId) {
                summaryData = await tauriAdapter.invoke<any>('deliverable_get_summary', { projectId }) || null;
            } else {
                // Every VISIBLE project (frozen/closed are set aside with the
                // app-wide switch), read in parallel — one sequential IPC round
                // trip per project was N waits for no reason.
                const allProjects = await tauriAdapter.invoke<Project[]>('project:list', undefined) || [];
                const projects = visibleProjects(allProjects, { showParked }).visible;
                const settled = await Promise.allSettled(
                    projects.map((project) => tauriAdapter.invoke<any>('deliverable_get_summary', { projectId: project.id })),
                );
                const allSummaries: DeliverableSummary[] = [];
                settled.forEach((r, i) => {
                    if (r.status === 'fulfilled' && r.value) allSummaries.push(r.value);
                    else if (r.status === 'rejected') console.warn(`Failed to load deliverables for project ${projects[i].id}:`, r.reason);
                });

                // Aggregate
                if (allSummaries.length > 0) {
                    summaryData = {
                        total: allSummaries.reduce((sum, s) => sum + (s.total || 0), 0),
                        planned: allSummaries.reduce((sum, s) => sum + (s.planned || 0), 0),
                        inProgress: allSummaries.reduce((sum, s) => sum + (s.inProgress || 0), 0),
                        internalReview: allSummaries.reduce((sum, s) => sum + (s.internalReview || 0), 0),
                        externalReview: allSummaries.reduce((sum, s) => sum + (s.externalReview || 0), 0),
                        revisionRequired: allSummaries.reduce((sum, s) => sum + (s.revisionRequired || 0), 0),
                        approved: allSummaries.reduce((sum, s) => sum + (s.approved || 0), 0),
                        delivered: allSummaries.reduce((sum, s) => sum + (s.delivered || 0), 0),
                        cancelled: allSummaries.reduce((sum, s) => sum + (s.cancelled || 0), 0),
                        overdue: allSummaries.reduce((sum, s) => sum + (s.overdue || 0), 0),
                        overHours: allSummaries.reduce((sum, s) => sum + (s.overHours || 0), 0),
                        revisionsPending: allSummaries.reduce((sum, s) => sum + (s.revisionsPending || 0), 0),
                    };
                }
            }

            setSummary(summaryData);
        } catch (err) {
            console.error('Failed to load deliverables overview:', err);
            setError(t('dashboard:failedToLoadDeliverablesData'));
        } finally {
            setLoading(false);
        }
    }, [projectId, t, showParked]);

    useEffect(() => {
        loadSummary();
    }, [loadSummary]);

    if (loading) {
        return (
            <Card>
                <CardContent className="flex items-center justify-center p-6">
                    <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
                </CardContent>
            </Card>
        );
    }

    if (error || !summary || summary.total === 0) {
        return (
            <Card>
                <CardHeader className="pb-2">
                    <CardTitle className="text-sm font-medium flex items-center gap-2">
                        <Package className="h-4 w-4" />
                        {t('dashboard:deliverablesWidgetTitle')}
                    </CardTitle>
                </CardHeader>
                <CardContent>
                    <p className="text-sm text-muted-foreground">{t('dashboard:noDeliverablesDataAvailable')}</p>
                </CardContent>
            </Card>
        );
    }

    const completedCount = (summary.approved || 0) + (summary.delivered || 0);
    const completionRate = summary.total > 0 ? (completedCount / summary.total) * 100 : 0;
    const inProgressCount = (summary.inProgress || 0) + (summary.internalReview || 0) + (summary.externalReview || 0);

    return (
        <Card className={summary.overdue && summary.overdue > 0 ? 'border-yellow-500 dark:border-yellow-600' : ''}>
            <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium flex items-center gap-2">
                    <Package className="h-4 w-4" />
                    {t('dashboard:deliverablesWidgetTitle')}
                    {!!summary.overdue && summary.overdue > 0 && (
                        <span className="text-yellow-600 dark:text-yellow-400">{t('dashboard:overdueParenLabel', { n: summary.overdue })}</span>
                    )}
                </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
                {/* Total */}
                <div className="flex justify-between items-center">
                    <span className="text-sm text-muted-foreground">{t('dashboard:totalLabel')}</span>
                    <span className="font-semibold">{summary.total}</span>
                </div>

                {/* Status breakdown */}
                <div className="border-t pt-2 space-y-2">
                    <div className="flex justify-between items-center">
                        <span className="text-sm text-muted-foreground flex items-center gap-1">
                            <Clock className="h-3 w-3" />
                            {t('project:deliverableStatusPlanned')}
                        </span>
                        <span className="font-semibold">{summary.planned || 0}</span>
                    </div>
                    <div className="flex justify-between items-center">
                        <span className="text-sm text-muted-foreground flex items-center gap-1">
                            <Clock className="h-3 w-3" />
                            {t('project:deliverableStatusInProgress')}
                        </span>
                        <span className="font-semibold">{inProgressCount}</span>
                    </div>
                    <div className="flex justify-between items-center">
                        <span className="text-sm text-muted-foreground flex items-center gap-1">
                            <AlertCircle className="h-3 w-3 text-yellow-600 dark:text-yellow-400" />
                            {t('project:deliverableStatusRevisionRequired')}
                        </span>
                        <span className="font-semibold">{summary.revisionRequired || 0}</span>
                    </div>
                    <div className="flex justify-between items-center">
                        <span className="text-sm text-muted-foreground flex items-center gap-1">
                            <CheckCircle2 className="h-3 w-3 text-green-600 dark:text-green-400" />
                            {t('dashboard:completedLabel')}
                        </span>
                        <span className="font-semibold">{completedCount}</span>
                    </div>
                </div>

                {/* Completion rate */}
                <div className="border-t pt-2">
                    <div className="flex justify-between items-center mb-1">
                        <span className="text-sm text-muted-foreground">{t('dashboard:completionLabel')}</span>
                        <span className={`font-semibold ${completionRate >= 80 ? 'text-green-600 dark:text-green-400' : completionRate >= 50 ? 'text-yellow-600 dark:text-yellow-400' : 'text-red-600 dark:text-red-400'
                            }`}>
                            {completionRate.toFixed(0)}%
                        </span>
                    </div>
                    <div className="w-full bg-muted rounded-full h-2">
                        <div
                            className={`h-2 rounded-full ${completionRate >= 80 ? 'bg-green-600' : completionRate >= 50 ? 'bg-yellow-600' : 'bg-red-600'
                                }`}
                            style={{ width: `${Math.min(completionRate, 100)}%` }}
                        />
                    </div>
                </div>

                {/* Overdue indicator */}
                {summary.overdue && summary.overdue > 0 && (
                    <div className="border-t pt-2 flex items-center gap-2 text-xs">
                        <AlertCircle className="h-3 w-3 text-yellow-600" />
                        <span className="text-muted-foreground">
                            {summary.overdue === 1 ? t('dashboard:deliverableOverdueSuffixOne', { n: summary.overdue }) : t('dashboard:deliverableOverdueSuffixOther', { n: summary.overdue })}
                        </span>
                    </div>
                )}
            </CardContent>
        </Card>
    );
}


