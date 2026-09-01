import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Loader2, RefreshCw, AlertCircle, ChevronRight } from 'lucide-react';
import { Card, CardHeader, CardTitle, CardContent } from './ui/card';
import { Button } from './ui/button';
import { toolExecutor } from '../lib/toolExecutor';
import { tauriAdapter } from '../lib/tauriAdapter';
import { getProjectBrief } from '../lib/livingProjectBrief';
import type { DashboardFilters } from '@/shared/types/dashboard';
import { getDateRangeBounds, formatDateRange } from '@/shared/types/dashboard';

interface DashboardInsightsProps {
    filters?: DashboardFilters;
    projectName?: string;
}

export function DashboardInsights({ filters, projectName }: DashboardInsightsProps) {
    const { t } = useTranslation(['dashboard', 'common']);
    const [insights, setInsights] = useState<string | null>(null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const fetchInsights = async () => {
        setLoading(true);
        setError(null);
        try {
            // Build context from filters
            const dateBounds = filters ? getDateRangeBounds(filters.dateRange) : null;
            const projectContext = projectName && filters?.projectId !== 'all'
                ? `fyrir verkefnið "${projectName}"`
                : 'fyrir öll verkefni';
            const dateContext = filters
                ? `tímabilið ${formatDateRange(filters.dateRange)}`
                : '';

            // ── Scaffold-aware context enrichment ──────────────────────────
            let scaffoldContext = '';
            try {
                // Check for pending scaffold sessions
                const sessions = await tauriAdapter.invoke<any[]>('scaffold:listSessions', {}).catch(() => []);
                const reviewing = (sessions || []).filter((s: any) => s.status === 'reviewing');
                if (reviewing.length > 0) {
                    scaffoldContext += `\n\nScaffold sessions awaiting review: ${reviewing.length}. `;
                    for (const s of reviewing.slice(0, 3)) {
                        scaffoldContext += `Session ${s.id} has extracted items for project ${s.project_id}. `;
                    }
                }

                // Check phase progress from Living Brief
                if (filters?.projectId && filters.projectId !== 'all') {
                    const brief = getProjectBrief(filters.projectId);
                    if (brief) {
                        const phaseSummary = brief.phases
                            .map((p) => `${p.name}: ${p.status} (${Math.round(p.progressPercent)}%)`)
                            .join(', ');
                        if (phaseSummary) {
                            scaffoldContext += `\n\nPhase progress: ${phaseSummary}`;
                        }
                        if (brief.keyStakeholders.length > 0) {
                            scaffoldContext += `\nKey stakeholders: ${brief.keyStakeholders.map((s) => s.name).join(', ')}`;
                        }
                        if (brief.risks.length > 0) {
                            scaffoldContext += `\nActive risks: ${brief.risks.slice(0, 5).map((r) => r.description).join(', ')}`;
                        }
                    }
                }
            } catch {
                // Non-critical — scaffold context is best-effort
            }

            // Use the new get_dashboard_insights tool with filter context
            const result = await toolExecutor.execute({
                name: 'get_dashboard_insights',
                args: {
                    focus: 'overview',
                    projectContext,
                    dateContext,
                    projectId: filters?.projectId !== 'all' ? filters?.projectId : undefined,
                    taskStatus: filters?.taskStatus !== 'all' ? filters?.taskStatus : undefined,
                    dateFrom: dateBounds?.start.toISOString(),
                    dateTo: dateBounds?.end.toISOString(),
                    scaffoldContext: scaffoldContext || undefined,
                }
            });
            setInsights(result.content);
        } catch (err) {
            console.error('Failed to fetch dashboard insights:', err);
            setError(t('dashboard:insightsErrorMessage'));
        } finally {
            setLoading(false);
        }
    };

    // Manual refresh only — user knows when data has meaningfully changed.

    return (
        <Card className="bg-gradient-to-br from-primary/5 via-background to-primary/10 border-primary/20 shadow-lg overflow-hidden relative group">
            <CardHeader className="pb-3 border-b border-primary/10 bg-background/50 backdrop-blur-sm">
                <div className="flex items-center justify-between">
                    <CardTitle className="text-lg font-bold">
                        {t('dashboard:aiInsightsTitle')}
                    </CardTitle>
                    <Button
                        variant="ghost"
                        size="sm"
                        onClick={fetchInsights}
                        disabled={loading}
                        className="h-8 w-8 p-0 rounded-full hover:bg-primary/10 transition-transform active:rotate-180 duration-500"
                        title={t('dashboard:generateInsightsTooltip')}
                    >
                        <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
                    </Button>
                </div>
            </CardHeader>

            <CardContent className="pt-6 relative z-10">
                {loading ? (
                    <div className="flex flex-col items-center justify-center py-10 space-y-4">
                        <div className="relative">
                            <Loader2 className="h-10 w-10 text-primary animate-spin" />
                        </div>
                        <p className="text-sm text-muted-foreground animate-pulse font-medium">{t('dashboard:insightsLoadingText')}</p>
                    </div>
                ) : error ? (
                    <div className="flex flex-col items-center justify-center py-6 text-center">
                        <div className="h-12 w-12 rounded-full bg-destructive/10 flex items-center justify-center mb-3">
                            <AlertCircle className="h-6 w-6 text-destructive" />
                        </div>
                        <p className="text-sm font-medium text-foreground mb-1">{t('dashboard:insightsOfflineTitle')}</p>
                        <p className="text-xs text-muted-foreground max-w-[250px]">{error}</p>
                        <Button variant="outline" size="sm" onClick={fetchInsights} className="mt-4 border-primary/20 hover:bg-primary/5">
                            {t('common:retry')}
                        </Button>
                    </div>
                ) : (
                    <div className="space-y-4">
                        <div className="text-sm leading-relaxed text-foreground/90 whitespace-pre-wrap font-sans">
                            {insights || t('dashboard:insightsPlaceholder')}
                        </div>
                        {!loading && insights && (
                            <div className="pt-4 mt-4 border-t border-primary/5 flex justify-end">
                                <Button variant="link" size="sm" className="text-xs text-primary p-0 h-auto gap-1">
                                    {t('dashboard:viewFullAnalysis')} <ChevronRight className="h-3 w-3" />
                                </Button>
                            </div>
                        )}
                    </div>
                )}
            </CardContent>
        </Card>
    );
}


