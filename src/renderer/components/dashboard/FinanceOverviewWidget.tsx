/**
 * Finance Overview Widget
 *
 * Dashboard widget showing aggregate finance metrics across all projects.
 */

import { useEffect, useState, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { Card, CardContent, CardHeader, CardTitle } from '../ui/card';
import { DollarSign, TrendingUp, TrendingDown, AlertTriangle, Loader2 } from 'lucide-react';
import type { FinanceRowSummary, Project } from '@/shared/types';
import { tauriAdapter } from '../../lib/tauriAdapter';
import { visibleProjects } from '../../lib/projectVisibility';
import { useProjectVisibilityStore } from '../../store/useProjectVisibilityStore';

// Safe division helper
function safeDivide(a: number, b: number): number {
    if (b === 0 || !Number.isFinite(a) || !Number.isFinite(b)) return 0;
    return a / b;
}

// Format hours
function formatHours(hours: number): string {
    if (!Number.isFinite(hours)) return '-';
    return hours.toFixed(1);
}

// formatCurrency available for ISK formatting when needed
// function formatCurrency(amount: number): string {
//     return formatCurrency(amount, 'ISK');
// }

interface FinanceOverviewWidgetProps {
    projectId?: string; // If not provided, shows aggregate for all projects
}

export function FinanceOverviewWidget({ projectId }: FinanceOverviewWidgetProps) {
    const { t } = useTranslation(['dashboard']);
    const showParked = useProjectVisibilityStore((s) => s.showParked);
    const [loading, setLoading] = useState(true);
    const [summary, setSummary] = useState<FinanceRowSummary | null>(null);
    const [error, setError] = useState<string | null>(null);

    const loadSummary = useCallback(async () => {
        try {
            setLoading(true);
            setError(null);

            let summaryData: FinanceRowSummary | null = null;

            if (projectId) {
                summaryData = await tauriAdapter.invoke<any>('discipline:get_summary', { projectId }) || null;
            } else {
                // Every VISIBLE project (frozen/closed are set aside with the
                // app-wide switch), read in parallel rather than one sequential
                // IPC round trip per project. A project that fails is skipped.
                const allProjects = await tauriAdapter.invoke<Project[]>('project:list', undefined) || [];
                const projects = visibleProjects(allProjects, { showParked }).visible;
                const settled = await Promise.allSettled(
                    projects.map((project) => tauriAdapter.invoke<any>('discipline:get_summary', { projectId: project.id })),
                );
                const allSummaries: FinanceRowSummary[] = [];
                settled.forEach((r, i) => {
                    if (r.status === 'fulfilled' && r.value) allSummaries.push(r.value);
                    else if (r.status === 'rejected') console.warn(`Failed to load finance for project ${projects[i].id}:`, r.reason);
                });

                // Aggregate
                if (allSummaries.length > 0) {
                    summaryData = {
                        totalBudgetHours: allSummaries.reduce((sum, s) => sum + (s.totalBudgetHours || 0), 0),
                        totalActualHours: allSummaries.reduce((sum, s) => sum + (s.totalActualHours || 0), 0),
                        weightedProgress: safeDivide(
                            allSummaries.reduce((sum, s) => sum + ((s.weightedProgress || 0) * (s.totalBudgetHours || 0)), 0),
                            allSummaries.reduce((sum, s) => sum + (s.totalBudgetHours || 0), 0)
                        ),
                        weightedCpi: safeDivide(
                            allSummaries.reduce((sum, s) => sum + ((s.weightedCpi || 0) * (s.totalBudgetHours || 0)), 0),
                            allSummaries.reduce((sum, s) => sum + (s.totalBudgetHours || 0), 0)
                        ),
                        totalEacHours: allSummaries.reduce((sum, s) => sum + (s.totalEacHours || 0), 0),
                        totalVarianceHours: allSummaries.reduce((sum, s) => sum + (s.totalVarianceHours || 0), 0),
                        budgetRatioPercent: safeDivide(
                            allSummaries.reduce((sum, s) => sum + (s.totalActualHours || 0), 0),
                            allSummaries.reduce((sum, s) => sum + (s.totalBudgetHours || 0), 0)
                        ) * 100,
                        riskRowCount: allSummaries.reduce((sum, s) => sum + ((s.riskRowCount || 0) + (s.criticalCount || 0)), 0),
                        healthyCount: allSummaries.reduce((sum, s) => sum + (s.healthyCount || 0), 0),
                        warningCount: allSummaries.reduce((sum, s) => sum + (s.warningCount || 0), 0),
                        criticalCount: allSummaries.reduce((sum, s) => sum + (s.criticalCount || 0), 0),
                        rowCount: allSummaries.reduce((sum, s) => sum + (s.rowCount || 0), 0),
                    };
                }
            }

            setSummary(summaryData);
        } catch (err) {
            console.error('Failed to load finance overview:', err);
            setError(t('dashboard:failedToLoadFinanceData'));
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

    if (error || !summary || (summary.riskRowCount || summary.healthyCount || summary.warningCount || summary.criticalCount) === 0) {
        return (
            <Card>
                <CardHeader className="pb-2">
                    <CardTitle className="text-sm font-medium flex items-center gap-2">
                        <DollarSign className="h-4 w-4" />
                        {t('dashboard:financeOverviewTitle')}
                    </CardTitle>
                </CardHeader>
                <CardContent>
                    <p className="text-sm text-muted-foreground">{t('dashboard:noFinanceData')}</p>
                </CardContent>
            </Card>
        );
    }

    const cpi = summary.weightedCpi || 0;
    const variance = summary.totalVarianceHours || 0;

    return (
        <Card className={cpi < 0.9 ? 'border-yellow-500' : cpi < 0.7 ? 'border-red-500' : ''}>
            <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium flex items-center gap-2">
                    <DollarSign className="h-4 w-4" />
                    {t('dashboard:financeOverviewTitle')}
                    {!!summary.warningCount && summary.warningCount > 0 && (
                        <span className="text-yellow-600">{t('dashboard:warningsCountLabel', { n: summary.warningCount })}</span>
                    )}
                    {!!summary.criticalCount && summary.criticalCount > 0 && (
                        <span className="text-red-600">{t('dashboard:criticalCountLabel', { n: summary.criticalCount })}</span>
                    )}
                </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
                {/* Budget vs Actual */}
                <div className="flex justify-between items-center">
                    <span className="text-sm text-muted-foreground">{t('dashboard:budgetBacLabel')}</span>
                    <span className="font-semibold">{formatHours(summary.totalBudgetHours)}h</span>
                </div>
                <div className="flex justify-between items-center">
                    <span className="text-sm text-muted-foreground">{t('dashboard:actualAcLabel')}</span>
                    <span className="font-semibold">{formatHours(summary.totalActualHours)}h</span>
                </div>
                <div className="flex justify-between items-center">
                    <span className="text-sm text-muted-foreground">{t('dashboard:acBacLabel')}</span>
                    <span className="font-semibold">{((summary.budgetRatioPercent || 0)).toFixed(1)}%</span>
                </div>

                <div className="border-t pt-2">
                    <div className="flex justify-between items-center">
                        <span className="text-sm text-muted-foreground">{t('dashboard:cpiLabel')}</span>
                        <span className={`font-semibold flex items-center gap-1 ${cpi < 0.9 ? 'text-yellow-600' : cpi < 0.7 ? 'text-red-600' : 'text-green-600'
                            }`}>
                            {cpi < 0.9 ? <TrendingDown className="h-3 w-3" /> : cpi >= 1 ? <TrendingUp className="h-3 w-3" /> : null}
                            {cpi.toFixed(2)}
                        </span>
                    </div>
                    <div className="flex justify-between items-center">
                        <span className="text-sm text-muted-foreground">{t('dashboard:eacLabel')}</span>
                        <span className="font-semibold">{formatHours(summary.totalEacHours)}h</span>
                    </div>
                    <div className="flex justify-between items-center">
                        <span className="text-sm text-muted-foreground">{t('dashboard:varianceLabel')}</span>
                        <span className={`font-semibold flex items-center gap-1 ${variance > 0 ? 'text-red-600' : 'text-green-600'
                            }`}>
                            {variance > 0 ? <TrendingDown className="h-3 w-3" /> : <TrendingUp className="h-3 w-3" />}
                            {formatHours(Math.abs(variance))}h
                        </span>
                    </div>
                </div>

                {/* Risk indicators */}
                {(summary.warningCount || 0) + (summary.criticalCount || 0) > 0 && (
                    <div className="border-t pt-2 flex items-center gap-2 text-xs">
                        <AlertTriangle className="h-3 w-3 text-yellow-600" />
                        <span className="text-muted-foreground">
                            {t('dashboard:itemsAtRiskLabel', { n: (summary.warningCount || 0) + (summary.criticalCount || 0) })}
                        </span>
                    </div>
                )}
            </CardContent>
        </Card>
    );
}


