/**
 * Comparison Panel Component for Cost Estimate Feature
 *
 * Provides side-by-side comparison of two cost estimates with diff highlighting.
 */

import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { GitCompare, ArrowUpDown, TrendingUp, TrendingDown, Minus } from 'lucide-react';
import { useEstimateStore } from '@/renderer/store/useEstimateStore';
import { diffEstimates } from '../../lib/costEstimate';
import { cn } from '@/shared/utils/cn';
import { formatCurrency } from '../../lib/currencyFormat';

interface ComparisonPanelProps {
    className?: string;
}

export function ComparisonPanel({ className = '' }: ComparisonPanelProps) {
    const { document, comparisonDocument } = useEstimateStore();
    const [viewMode, setViewMode] = useState<'summary' | 'detailed'>('summary');
    const { t } = useTranslation(['costEstimate', 'common']);

    const isDark = globalThis.document?.documentElement?.classList?.contains('dark') ?? false;

    if (!document || !comparisonDocument) {
        return (
            <div className={cn('text-center py-12', isDark ? 'text-gray-500' : 'text-gray-400', className)}>
                <GitCompare className="h-12 w-12 mx-auto mb-4 opacity-50" />
                <p className="text-lg font-medium">{t('costEstimate:comparisonNoEstimatesTitle')}</p>
                <p className="text-sm">{t('costEstimate:comparisonNoEstimatesHint')}</p>
            </div>
        );
    }

    // `document` is the older/left side here, `comparisonDocument` the newer.
    // The diff, its money roll-up and the index attribution all come from
    // `lib/costEstimate` — the same module the Atlas tools use, so the panel and
    // the assistant can never disagree about what changed.
    const comparison = diffEstimates(document, comparisonDocument);
    const statedDelta = (comparisonDocument.grandTotal || 0) - (document.grandTotal || 0);
    const DIFF_LABELS: Record<string, string> = {
        quantity: t('costEstimate:diffQuantity'),
        unit: t('costEstimate:diffUnit'),
        unitPrice: t('costEstimate:diffUnitPrice'),
        lineTotal: t('costEstimate:diffLineTotal'),
        description: t('costEstimate:diffDescription'),
    };

    return (
        <div className={cn('space-y-6', className)}>
            {/* Header */}
            <div className="flex items-center justify-between">
                <div>
                    <h3 className="text-lg font-semibold flex items-center gap-2">
                        <GitCompare className="h-5 w-5" />
                        {t('costEstimate:comparisonTitle')}
                    </h3>
                    <p className="text-sm text-muted-foreground">
                        {t('costEstimate:comparisonSubtitle', { left: document.title, right: comparisonDocument.title })}
                    </p>
                </div>
                <div className="flex items-center gap-2">
                    <button
                        onClick={() => setViewMode(viewMode === 'summary' ? 'detailed' : 'summary')}
                        className={cn(
                            'px-3 py-1 text-sm rounded-md transition-colors',
                            viewMode === 'summary'
                                ? 'bg-blue-100 text-blue-700 dark:bg-blue-900 dark:text-blue-300'
                                : 'bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-300'
                        )}
                    >
                        {viewMode === 'summary' ? t('costEstimate:comparisonDetailedView') : t('costEstimate:comparisonSummaryView')}
                    </button>
                </div>
            </div>

            {/* Summary Cards */}
            <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                <div className={cn(
                    'p-4 rounded-lg border',
                    isDark ? 'bg-gray-800 border-gray-700' : 'bg-white border-gray-200'
                )}>
                    <div className="flex items-center gap-2">
                        <TrendingUp className="h-4 w-4 text-green-600" />
                        <span className="text-sm font-medium">{t('costEstimate:comparisonAdded')}</span>
                    </div>
                    <p className="text-2xl font-bold text-green-600 mt-1">{comparison.added.length}</p>
                </div>

                <div className={cn(
                    'p-4 rounded-lg border',
                    isDark ? 'bg-gray-800 border-gray-700' : 'bg-white border-gray-200'
                )}>
                    <div className="flex items-center gap-2">
                        <TrendingDown className="h-4 w-4 text-red-600" />
                        <span className="text-sm font-medium">{t('costEstimate:comparisonRemoved')}</span>
                    </div>
                    <p className="text-2xl font-bold text-red-600 mt-1">{comparison.removed.length}</p>
                </div>

                <div className={cn(
                    'p-4 rounded-lg border',
                    isDark ? 'bg-gray-800 border-gray-700' : 'bg-white border-gray-200'
                )}>
                    <div className="flex items-center gap-2">
                        <ArrowUpDown className="h-4 w-4 text-yellow-600" />
                        <span className="text-sm font-medium">{t('costEstimate:comparisonChanged')}</span>
                    </div>
                    <p className="text-2xl font-bold text-yellow-600 mt-1">{comparison.changed.length + comparison.renamed.length}</p>
                </div>

                <div className={cn(
                    'p-4 rounded-lg border',
                    isDark ? 'bg-gray-800 border-gray-700' : 'bg-white border-gray-200'
                )}>
                    <div className="flex items-center gap-2">
                        <Minus className="h-4 w-4 text-gray-600" />
                        <span className="text-sm font-medium">{t('costEstimate:comparisonUnchanged')}</span>
                    </div>
                    <p className="text-2xl font-bold text-gray-600 mt-1">{comparison.unchanged.length}</p>
                </div>
            </div>

            {/* Grand Total Comparison */}
            <div className={cn(
                'p-6 rounded-lg border',
                isDark ? 'bg-gray-800 border-gray-700' : 'bg-white border-gray-200'
            )}>
                <h4 className="font-medium mb-4">{t('costEstimate:comparisonGrandTotalTitle')}</h4>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    <div className="text-center">
                        <p className="text-sm text-muted-foreground">{document.title}</p>
                        <p className="text-xl font-bold">
                            {formatCurrency(document.grandTotal || 0, 'ISK')}
                        </p>
                    </div>
                    <div className="text-center flex items-center justify-center">
                        <div className={cn(
                            'px-3 py-1 rounded-full text-sm font-medium',
                            statedDelta >= 0
                                ? 'bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-300'
                                : 'bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-300'
                        )}>
                            {statedDelta >= 0 ? '+' : ''}
                            {formatCurrency(statedDelta, 'ISK')}
                        </div>
                    </div>
                    <div className="text-center">
                        <p className="text-sm text-muted-foreground">{comparisonDocument.title}</p>
                        <p className="text-xl font-bold">
                            {formatCurrency(comparisonDocument.grandTotal || 0, 'ISK')}
                        </p>
                    </div>
                </div>

                {/*
                  * Index attribution — the reason this panel is worth opening.
                  *
                  * A total that moved is not information on its own: part of it is
                  * the vísitala doing what a vísitala does, and part of it is scope
                  * or rate. Only the second half needs explaining to anyone, and
                  * until now nothing in the app separated them.
                  */}
                {comparison.attribution.available ? (
                    <div className="mt-4 pt-4 border-t grid grid-cols-1 md:grid-cols-3 gap-4 text-center">
                        <div>
                            <p className="text-sm text-muted-foreground">{t('costEstimate:comparisonPriceLevel')}</p>
                            <p className="font-medium">
                                {String(comparison.attribution.leftIndex!.value).replace('.', ',')}
                                {' → '}
                                {String(comparison.attribution.rightIndex!.value).replace('.', ',')}
                            </p>
                        </div>
                        <div>
                            <p className="text-sm text-muted-foreground">{t('costEstimate:comparisonFromIndexation')}</p>
                            <p className="font-medium">{formatCurrency(comparison.attribution.indexDelta!, 'ISK')}</p>
                        </div>
                        <div>
                            <p className="text-sm text-muted-foreground">{t('costEstimate:comparisonFromScope')}</p>
                            <p className={cn(
                                'font-bold',
                                (comparison.attribution.scopeDelta ?? 0) >= 0 ? 'text-red-600' : 'text-green-600'
                            )}>
                                {formatCurrency(comparison.attribution.scopeDelta!, 'ISK')}
                            </p>
                        </div>
                    </div>
                ) : (
                    <p className="mt-4 pt-4 border-t text-sm text-muted-foreground">
                        {t('costEstimate:comparisonNoIndex')}
                    </p>
                )}

                {comparison.totalsDisagree && (
                    <p className="mt-3 text-xs text-amber-700 dark:text-amber-400">
                        {t('costEstimate:comparisonTotalsDisagree')}
                    </p>
                )}
            </div>

            {/* Detailed Comparison */}
            {viewMode === 'detailed' && (
                <div className="space-y-4">
                    {/* Added Items */}
                    {comparison.added.length > 0 && (
                        <div className={cn(
                            'p-4 rounded-lg border-l-4 border-green-500',
                            isDark ? 'bg-gray-800 border-gray-700' : 'bg-white border-gray-200'
                        )}>
                            <h4 className="font-medium text-green-700 dark:text-green-400 mb-3 flex items-center gap-2">
                                <TrendingUp className="h-4 w-4" />
                                {t('costEstimate:comparisonAddedItemsTitle', { n: comparison.added.length })}
                            </h4>
                            <div className="space-y-2 max-h-64 overflow-y-auto">
                                {comparison.added.map((row) => (
                                    <div key={row.key} className="flex justify-between items-center py-2 px-3 bg-green-50 dark:bg-green-900/20 rounded">
                                        <div>
                                            <span className="font-medium">{row.description}</span>
                                            {row.code && <span className="text-sm text-muted-foreground ml-2">({row.code})</span>}
                                        </div>
                                        <span className="font-mono text-sm">
                                            {formatCurrency(row.rightTotal, 'ISK')}
                                        </span>
                                    </div>
                                ))}
                            </div>
                        </div>
                    )}

                    {/* Removed Items */}
                    {comparison.removed.length > 0 && (
                        <div className={cn(
                            'p-4 rounded-lg border-l-4 border-red-500',
                            isDark ? 'bg-gray-800 border-gray-700' : 'bg-white border-gray-200'
                        )}>
                            <h4 className="font-medium text-red-700 dark:text-red-400 mb-3 flex items-center gap-2">
                                <TrendingDown className="h-4 w-4" />
                                {t('costEstimate:comparisonRemovedItemsTitle', { n: comparison.removed.length })}
                            </h4>
                            <div className="space-y-2 max-h-64 overflow-y-auto">
                                {comparison.removed.map((row) => (
                                    <div key={row.key} className="flex justify-between items-center py-2 px-3 bg-red-50 dark:bg-red-900/20 rounded">
                                        <div>
                                            <span className="font-medium">{row.description}</span>
                                            {row.code && <span className="text-sm text-muted-foreground ml-2">({row.code})</span>}
                                        </div>
                                        <span className="font-mono text-sm">
                                            {formatCurrency(row.leftTotal, 'ISK')}
                                        </span>
                                    </div>
                                ))}
                            </div>
                        </div>
                    )}

                    {/* Changed Items */}
                    {comparison.changed.length > 0 && (
                        <div className={cn(
                            'p-4 rounded-lg border-l-4 border-yellow-500',
                            isDark ? 'bg-gray-800 border-gray-700' : 'bg-white border-gray-200'
                        )}>
                            <h4 className="font-medium text-yellow-700 dark:text-yellow-400 mb-3 flex items-center gap-2">
                                <ArrowUpDown className="h-4 w-4" />
                                {t('costEstimate:comparisonChangedItemsTitle', { n: comparison.changed.length })}
                            </h4>
                            <div className="space-y-3 max-h-96 overflow-y-auto">
                                {[...comparison.changed, ...comparison.renamed].map((change) => (
                                    <div key={change.key} className="border rounded p-3 bg-yellow-50 dark:bg-yellow-900/20">
                                        <div className="font-medium mb-2">
                                            {change.previousDescription
                                                ? `${change.previousDescription} → ${change.description}`
                                                : change.description}
                                            {change.code && <span className="text-sm text-muted-foreground ml-2">({change.code})</span>}
                                        </div>
                                        <div className="grid grid-cols-2 gap-4 text-sm">
                                            <div>
                                                <p className="text-muted-foreground mb-1">{document.title}</p>
                                                <p className="font-mono">{formatCurrency(change.leftTotal, 'ISK')}</p>
                                            </div>
                                            <div>
                                                <p className="text-muted-foreground mb-1">{comparisonDocument.title}</p>
                                                <p className="font-mono">{formatCurrency(change.rightTotal, 'ISK')}</p>
                                            </div>
                                        </div>
                                        {change.changedFields.length > 0 && (
                                            <div className="mt-2 text-xs text-muted-foreground">
                                                {t('costEstimate:comparisonChangesLabel', { list: change.changedFields.map(d => DIFF_LABELS[d] || d).join(', ') })}
                                                {change.delta !== 0 && ` · ${formatCurrency(change.delta, 'ISK')}`}
                                            </div>
                                        )}
                                    </div>
                                ))}
                            </div>
                        </div>
                    )}
                </div>
            )}
        </div>
    );
}
