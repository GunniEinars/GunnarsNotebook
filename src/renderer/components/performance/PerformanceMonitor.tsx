/**
 * Performance Monitor - AI response time tracking and health monitoring
 *
 * Features:
 * - Real-time response time charts
 * - Error rate monitoring
 * - Model health indicators
 * - Alert system for slow responses
 * - Performance analytics and trends
 */

import { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Card, CardContent, CardHeader, CardTitle } from '../ui/card';
import { Button } from '../ui/button';
import { Badge } from '../ui/badge';
import { Alert, AlertDescription } from '../ui/alert';
import {
    Activity,
    Clock,
    AlertTriangle,
    CheckCircle,
    BarChart3,
    RefreshCw,
    Server,
    Zap
} from 'lucide-react';
import { tauriAdapter } from '../../lib/tauriAdapter';
import { ipc } from '../../lib/ipc';
// ts-rs–generated wire types (Rust = source of truth). Structurally identical to the
// former hand-written interfaces, which are now retired.
import type { AIModelPerformance, AvailableModel, ModelHealth } from '../../lib/bindings';
import { formatDateTime, formatTime } from '../../lib/dateFormat';
import { formatNumber } from '../../lib/currencyFormat';
import { modelDisplayName, providerDisplayName } from '../../lib/cloudModelCatalog';

// AIModelPerformance, AvailableModel, ModelHealth now imported from lib/bindings (ts-rs).

interface ModelAnalytics {
    model_name: string;
    provider: string;
    total_requests: number;
    avg_response_time_ms?: number;
    errors: number;
    avg_cost_usd?: number;
    total_tokens?: number;
}

const TIME_RANGES = [
    { labelKey: 'shell:timeRange1h', value: 1 },
    { labelKey: 'shell:timeRange6h', value: 6 },
    { labelKey: 'shell:timeRange24h', value: 24 },
    { labelKey: 'shell:timeRange7d', value: 168 }
];

const HEALTH_STATUS_LABEL_KEY: Record<string, string> = {
    healthy: 'shell:healthStatusHealthy',
    degraded: 'shell:healthStatusDegraded',
    offline: 'shell:healthStatusOffline',
};

export function PerformanceMonitor() {
    const { t } = useTranslation(['shell', 'common']);
    const [performanceData, setPerformanceData] = useState<AIModelPerformance[]>([]);
    const [modelHealth, setModelHealth] = useState<ModelHealth[]>([]);
    const [modelAnalytics, setModelAnalytics] = useState<ModelAnalytics[]>([]);
    const [timeRange, setTimeRange] = useState(24);
    const [isLoading, setIsLoading] = useState(true);
    const [isRefreshing, setIsRefreshing] = useState(false);
    const [error, setError] = useState<string | null>(null);

    // Load performance data
    const loadPerformanceData = async () => {
        setIsRefreshing(true);
        setError(null);

        try {
      // Through the typed wrapper: the Rust parameter is `hours_back`, which Tauri
      // maps from `hoursBack`. A hand-written `{ hours_back: … }` or `{ limit: … }`
      // is silently ignored and returns the 24-hour default while looking like it
      // worked, which is exactly what happened in this feature's own harnesses.
      const performanceData = await ipc.aiPerformance.list(timeRange) || [];

            setPerformanceData((performanceData as AIModelPerformance[]) || []);

            // Load model analytics
            const analyticsData = await tauriAdapter.invoke<any>('ai:performanceAnalytics', {
                hoursBack: timeRange
            });

            if (analyticsData && (analyticsData as any).model_stats) {
                setModelAnalytics((analyticsData as any).model_stats);
            }

            // Load available models
            const modelsData = ((await tauriAdapter.invoke<any>('ai:availableModels', undefined)) as AvailableModel[]) || [];
            // setAvailableModels(modelsData); // Removed unused variable

            // Load model health checks
            const healthPromises = modelsData.map(async (model: AvailableModel) => {
                try {
                    return await tauriAdapter.invoke<any>('ai:modelHealth', { modelName: model.model_name, provider: model.provider });
                } catch (error) {
                    console.warn(`Failed to get health for ${model.model_name}:`, error);
                    return null;
                }
            });

            const healthResults = await Promise.all(healthPromises);
            setModelHealth((healthResults.filter((h: any) => h !== null) as ModelHealth[]));

        } catch (error) {
            console.error('Failed to load performance data:', error);
            setError(t('shell:failedToLoadPerformanceData'));
        } finally {
            setIsLoading(false);
            setIsRefreshing(false);
        }
    };

    // Auto-refresh every 30 seconds
    useEffect(() => {
        loadPerformanceData();

        const interval = setInterval(() => {
            loadPerformanceData();
        }, 30000);

        return () => clearInterval(interval);
    }, [timeRange]);

    // Format time duration
    const formatDuration = (ms: number): string => {
        if (ms < 1000) return `${ms}ms`;
        return `${(ms / 1000).toFixed(1)}s`;
    };

    // Format percentage
    const formatPercent = (value: number): string => {
        return `${value.toFixed(1)}%`;
    };

    // Get status color
    const getStatusColor = (status: string) => {
        switch (status) {
            case 'healthy': return 'bg-green-100 text-green-800 border-green-200';
            case 'degraded': return 'bg-yellow-100 text-yellow-800 border-yellow-200';
            case 'offline': return 'bg-red-100 text-red-800 border-red-200';
            default: return 'bg-gray-100 text-gray-800 border-gray-200';
        }
    };

    if (isLoading && !isRefreshing) {
        return (
            <div className="space-y-6">
                <div className="flex justify-between items-center">
                    <div className="space-y-2">
                        <div className="h-8 w-56 bg-muted animate-pulse rounded-lg" />
                        <div className="h-4 w-80 bg-muted animate-pulse rounded" />
                    </div>
                    <div className="h-9 w-24 bg-muted animate-pulse rounded-lg" />
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                    {[1, 2, 3].map(i => (
                        <div key={i} className="rounded-lg border bg-card p-6 space-y-4">
                            <div className="flex justify-between items-start">
                                <div className="space-y-2">
                                    <div className="h-4 w-32 bg-muted animate-pulse rounded" />
                                    <div className="h-3 w-20 bg-muted animate-pulse rounded" />
                                    <div className="h-5 w-16 bg-muted animate-pulse rounded-full" />
                                </div>
                                <div className="h-8 w-8 bg-muted animate-pulse rounded-full" />
                            </div>
                            <div className="space-y-1.5">
                                <div className="h-3 w-28 bg-muted animate-pulse rounded" />
                                <div className="h-3 w-24 bg-muted animate-pulse rounded" />
                            </div>
                        </div>
                    ))}
                </div>
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                    {[1, 2, 3, 4].map(i => (
                        <div key={i} className="rounded-lg border bg-card p-6 space-y-2">
                            <div className="h-3 w-24 bg-muted animate-pulse rounded" />
                            <div className="h-7 w-16 bg-muted animate-pulse rounded" />
                        </div>
                    ))}
                </div>
                <div className="rounded-lg border bg-card p-6 space-y-4">
                    <div className="h-5 w-40 bg-muted animate-pulse rounded" />
                    <div className="space-y-2">
                        {[1, 2, 3, 4, 5].map(i => (
                            <div key={i} className="h-9 w-full bg-muted animate-pulse rounded" />
                        ))}
                    </div>
                </div>
            </div>
        );
    }

    const hasData = performanceData.length > 0 || modelAnalytics.length > 0;

    return (
        <div className="space-y-6">
            {/* Header */}
            <div className="flex justify-between items-center">
                <div>
                    <h1 className="text-3xl font-bold text-gray-900 dark:text-white">
                        {t('shell:aiPerformanceMonitorTitle')}
                    </h1>
                    <p className="text-gray-600 dark:text-gray-400 mt-1">
                        {t('shell:aiPerformanceMonitorSubtitle')}
                    </p>
                </div>
                <Button onClick={loadPerformanceData} disabled={isRefreshing}>
                    <RefreshCw className={`h-4 w-4 mr-2 ${isRefreshing ? 'animate-spin' : ''}`} />
                    {t('common:refresh')}
                </Button>
            </div>

            {/* Overall System Health */}
            {modelHealth.length > 0 && (
                <Alert className="border-blue-500">
                    <div className="flex items-center gap-2">
                        <Server className="h-4 w-4 text-blue-600" />
                        <div>
                            <div className="font-medium">{t('shell:aiSystemOverviewTitle')}</div>
                            <div className="text-sm text-gray-600">
                                {t('shell:modelsMonitoredLabel', { n: modelHealth.length })} |
                                {' '}{t('shell:lastUpdatedLabel', { time: formatTime(Math.max(...modelHealth.map(h => h.last_check))) })}
                            </div>
                        </div>
                    </div>
                </Alert>
            )}

            {/* Controls */}
            <div className="flex flex-wrap gap-4">
                <div className="flex gap-2">
                    {TIME_RANGES.map(range => (
                        <Button
                            key={range.value}
                            variant={timeRange === range.value ? 'default' : 'outline'}
                            size="sm"
                            onClick={() => setTimeRange(range.value)}
                        >
                            {t(range.labelKey)}
                        </Button>
                    ))}
                </div>
            </div>

            {/* Error Display */}
            {error && (
                <Alert variant="destructive">
                    <AlertTriangle className="h-4 w-4" />
                    <AlertDescription>{error}</AlertDescription>
                </Alert>
            )}

            {/* Model Health Overview */}
            {modelHealth.length > 0 && (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                    {modelHealth.map(health => (
                        <Card key={`${health.model_name}-${health.provider}`}>
                            <CardContent className="p-6">
                                <div className="flex items-center justify-between">
                                    <div>
                                        <p className="text-sm font-medium text-gray-600">{health.model_name}</p>
                                        <p className="text-xs text-gray-500 uppercase">{health.provider}</p>
                                        <Badge className={`mt-2 ${getStatusColor(health.status)}`}>
                                            {HEALTH_STATUS_LABEL_KEY[health.status] ? t(HEALTH_STATUS_LABEL_KEY[health.status]) : health.status}
                                        </Badge>
                                    </div>
                                    <div className="text-right">
                                        {health.status === 'healthy' ? (
                                            <CheckCircle className="h-8 w-8 text-green-600" />
                                        ) : health.status === 'degraded' ? (
                                            <AlertTriangle className="h-8 w-8 text-yellow-600" />
                                        ) : (
                                            <AlertTriangle className="h-8 w-8 text-red-600" />
                                        )}
                                    </div>
                                </div>
                                <div className="mt-4 space-y-1">
                                    {health.response_time_avg && (
                                        <p className="text-sm text-gray-600">
                                            {t('shell:avgResponseLabel', { time: formatDuration(Math.round(health.response_time_avg)) })}
                                        </p>
                                    )}
                                    <p className="text-sm text-gray-600">
                                        {t('shell:errorRateLabel', { pct: formatPercent(health.error_rate) })}
                                    </p>
                                </div>
                            </CardContent>
                        </Card>
                    ))}
                </div>
            )}

            {/* Model Analytics Summary */}
            {modelAnalytics.length > 0 && (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
                    <Card>
                        <CardContent className="p-6">
                            <div className="flex items-center justify-between">
                                <div>
                                    <p className="text-sm font-medium text-gray-600">{t('shell:totalRequestsLabel')}</p>
                                    <p className="text-2xl font-bold">
                                        {modelAnalytics.reduce((sum, m) => sum + m.total_requests, 0)}
                                    </p>
                                </div>
                                <Activity className="h-8 w-8 text-blue-600" />
                            </div>
                        </CardContent>
                    </Card>

                    <Card>
                        <CardContent className="p-6">
                            <div className="flex items-center justify-between">
                                <div>
                                    <p className="text-sm font-medium text-gray-600">{t('shell:avgResponseTimeLabel')}</p>
                                    <p className="text-2xl font-bold">
                                        {formatDuration(Math.round(
                                            modelAnalytics
                                                .filter(m => m.avg_response_time_ms)
                                                .reduce((sum, m) => sum + (m.avg_response_time_ms || 0), 0) /
                                            modelAnalytics.filter(m => m.avg_response_time_ms).length || 0
                                        ))}
                                    </p>
                                </div>
                                <Clock className="h-8 w-8 text-purple-600" />
                            </div>
                        </CardContent>
                    </Card>

                    <Card>
                        <CardContent className="p-6">
                            <div className="flex items-center justify-between">
                                <div>
                                    <p className="text-sm font-medium text-gray-600">{t('shell:totalCostLabel')}</p>
                                    <p className="text-2xl font-bold">
                                        ${modelAnalytics
                                            .filter(m => m.avg_cost_usd)
                                            .reduce((sum, m) => sum + ((m.avg_cost_usd || 0) * m.total_requests), 0)
                                            .toFixed(3)}
                                    </p>
                                </div>
                                <Zap className="h-8 w-8 text-orange-600" />
                            </div>
                        </CardContent>
                    </Card>

                    <Card>
                        <CardContent className="p-6">
                            <div className="flex items-center justify-between">
                                <div>
                                    <p className="text-sm font-medium text-gray-600">{t('shell:totalTokensLabel')}</p>
                                    <p className="text-2xl font-bold">
                                        {formatNumber(modelAnalytics
                                            .filter(m => m.total_tokens)
                                            .reduce((sum, m) => sum + (m.total_tokens || 0), 0))}
                                    </p>
                                </div>
                                <BarChart3 className="h-8 w-8 text-green-600" />
                            </div>
                        </CardContent>
                    </Card>
                </div>
            )}

            {/* Recent AI Requests */}
            <Card>
                <CardHeader>
                    <CardTitle>{t('shell:recentAiRequestsTitle')}</CardTitle>
                </CardHeader>
                <CardContent>
                    {!hasData ? (
                        <div className="text-center py-8">
                            <BarChart3 className="h-12 w-12 mx-auto mb-4 opacity-50" />
                            <p className="text-gray-500">{t('shell:noPerformanceDataYet')}</p>
                        </div>
                    ) : (
                        <div className="overflow-x-auto">
                            <table className="w-full text-sm">
                                <thead>
                                    <tr className="border-b">
                                        <th className="text-left p-2">{t('shell:timestampColumn')}</th>
                                        <th className="text-left p-2">{t('shell:modelColumn')}</th>
                                        <th className="text-left p-2">{t('shell:providerColumn')}</th>
                                        <th className="text-right p-2">{t('shell:responseTimeColumn')}</th>
                                        <th className="text-right p-2">{t('shell:tokensColumn')}</th>
                                        <th className="text-right p-2">{t('shell:costColumn')}</th>
                                        <th className="text-center p-2">{t('common:status')}</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {performanceData.slice(0, 50).map(request => (
                                        <tr key={request.id} className="border-b hover:bg-gray-50 dark:hover:bg-gray-800">
                                            <td className="p-2">
                                                {formatDateTime(request.timestamp)}
                                            </td>
                                            <td className="p-2 font-medium">
                                                <div>{modelDisplayName(request.provider, request.model_name)}</div>
                                                <code className="text-[10px] text-gray-500">{request.model_name}</code>
                                            </td>
                                            <td className="p-2 text-gray-600">
                                                <div>{providerDisplayName(request.provider)}</div>
                                                <code className="text-[10px] text-gray-400">{request.provider}</code>
                                            </td>
                                            <td className="p-2 text-right font-medium">
                                                {formatDuration(request.response_time_ms)}
                                            </td>
                                            <td className="p-2 text-right">
                                                {request.tokens_used ? formatNumber(request.tokens_used) : '-'}
                                            </td>
                                            <td className="p-2 text-right">
                                                {request.cost_usd ? `$${request.cost_usd.toFixed(4)}` : '-'}
                                            </td>
                                            <td className="p-2 text-center">
                                                <Badge
                                                    variant={request.success ? "default" : "destructive"}
                                                    className="text-xs"
                                                    title={request.error_message || undefined}
                                                >
                                                    {request.success ? t('shell:successLabel') : t('shell:failedLabel')}
                                                </Badge>
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    )}
                </CardContent>
            </Card>

        </div>
    );
}

export default PerformanceMonitor;