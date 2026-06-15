/**
 * Comparison Panel Component for Cost Estimate Feature
 *
 * Provides side-by-side comparison of two cost estimates with diff highlighting.
 */

import { useState } from 'react';
import { GitCompare, ArrowUpDown, TrendingUp, TrendingDown, Minus } from 'lucide-react';
import { useEstimateStore } from '@/renderer/store/useEstimateStore';
import type { EstimateDocument, EstimateRow } from '@/shared/types/estimate';
import { cn } from '@/shared/utils/cn';

interface ComparisonPanelProps {
    className?: string;
}

interface ComparisonResult {
    added: EstimateRow[];
    removed: EstimateRow[];
    changed: Array<{
        left: EstimateRow;
        right: EstimateRow;
        differences: string[];
    }>;
    unchanged: Array<{
        left: EstimateRow;
        right: EstimateRow;
    }>;
}

export function ComparisonPanel({ className = '' }: ComparisonPanelProps) {
    const { document, comparisonDocument } = useEstimateStore();
    const [viewMode, setViewMode] = useState<'summary' | 'detailed'>('summary');

    const isDark = globalThis.document?.documentElement?.classList?.contains('dark') ?? false;

    if (!document || !comparisonDocument) {
        return (
            <div className={cn('text-center py-12', isDark ? 'text-gray-500' : 'text-gray-400', className)}>
                <GitCompare className="h-12 w-12 mx-auto mb-4 opacity-50" />
                <p className="text-lg font-medium">No estimates to compare</p>
                <p className="text-sm">Import two cost estimates to enable comparison</p>
            </div>
        );
    }

    const comparison = compareEstimates(document, comparisonDocument);

    return (
        <div className={cn('space-y-6', className)}>
            {/* Header */}
            <div className="flex items-center justify-between">
                <div>
                    <h3 className="text-lg font-semibold flex items-center gap-2">
                        <GitCompare className="h-5 w-5" />
                        Estimate Comparison
                    </h3>
                    <p className="text-sm text-muted-foreground">
                        Comparing {document.title} vs {comparisonDocument.title}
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
                        {viewMode === 'summary' ? 'Detailed View' : 'Summary View'}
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
                        <span className="text-sm font-medium">Added</span>
                    </div>
                    <p className="text-2xl font-bold text-green-600 mt-1">{comparison.added.length}</p>
                </div>

                <div className={cn(
                    'p-4 rounded-lg border',
                    isDark ? 'bg-gray-800 border-gray-700' : 'bg-white border-gray-200'
                )}>
                    <div className="flex items-center gap-2">
                        <TrendingDown className="h-4 w-4 text-red-600" />
                        <span className="text-sm font-medium">Removed</span>
                    </div>
                    <p className="text-2xl font-bold text-red-600 mt-1">{comparison.removed.length}</p>
                </div>

                <div className={cn(
                    'p-4 rounded-lg border',
                    isDark ? 'bg-gray-800 border-gray-700' : 'bg-white border-gray-200'
                )}>
                    <div className="flex items-center gap-2">
                        <ArrowUpDown className="h-4 w-4 text-yellow-600" />
                        <span className="text-sm font-medium">Changed</span>
                    </div>
                    <p className="text-2xl font-bold text-yellow-600 mt-1">{comparison.changed.length}</p>
                </div>

                <div className={cn(
                    'p-4 rounded-lg border',
                    isDark ? 'bg-gray-800 border-gray-700' : 'bg-white border-gray-200'
                )}>
                    <div className="flex items-center gap-2">
                        <Minus className="h-4 w-4 text-gray-600" />
                        <span className="text-sm font-medium">Unchanged</span>
                    </div>
                    <p className="text-2xl font-bold text-gray-600 mt-1">{comparison.unchanged.length}</p>
                </div>
            </div>

            {/* Grand Total Comparison */}
            <div className={cn(
                'p-6 rounded-lg border',
                isDark ? 'bg-gray-800 border-gray-700' : 'bg-white border-gray-200'
            )}>
                <h4 className="font-medium mb-4">Grand Total Comparison</h4>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    <div className="text-center">
                        <p className="text-sm text-muted-foreground">{document.title}</p>
                        <p className="text-xl font-bold">
                            {new Intl.NumberFormat('is-IS', {
                                style: 'currency',
                                currency: 'ISK',
                                maximumFractionDigits: 0
                            }).format(document.grandTotal || 0)}
                        </p>
                    </div>
                    <div className="text-center flex items-center justify-center">
                        <div className={cn(
                            'px-3 py-1 rounded-full text-sm font-medium',
                            getDifference(document.grandTotal || 0, comparisonDocument.grandTotal || 0) >= 0
                                ? 'bg-green-100 text-green-800 dark:bg-green-900 dark:text-green-300'
                                : 'bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-300'
                        )}>
                            {getDifference(document.grandTotal || 0, comparisonDocument.grandTotal || 0) >= 0 ? '+' : ''}
                            {new Intl.NumberFormat('is-IS', {
                                style: 'currency',
                                currency: 'ISK',
                                maximumFractionDigits: 0
                            }).format(getDifference(document.grandTotal || 0, comparisonDocument.grandTotal || 0))}
                        </div>
                    </div>
                    <div className="text-center">
                        <p className="text-sm text-muted-foreground">{comparisonDocument.title}</p>
                        <p className="text-xl font-bold">
                            {new Intl.NumberFormat('is-IS', {
                                style: 'currency',
                                currency: 'ISK',
                                maximumFractionDigits: 0
                            }).format(comparisonDocument.grandTotal || 0)}
                        </p>
                    </div>
                </div>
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
                                Added Items ({comparison.added.length})
                            </h4>
                            <div className="space-y-2 max-h-64 overflow-y-auto">
                                {comparison.added.map((row, index) => (
                                    <div key={index} className="flex justify-between items-center py-2 px-3 bg-green-50 dark:bg-green-900/20 rounded">
                                        <div>
                                            <span className="font-medium">{row.description}</span>
                                            {row.code && <span className="text-sm text-muted-foreground ml-2">({row.code})</span>}
                                        </div>
                                        <span className="font-mono text-sm">
                                            {row.lineTotal ? new Intl.NumberFormat('is-IS', {
                                                style: 'currency',
                                                currency: 'ISK',
                                                maximumFractionDigits: 0
                                            }).format(row.lineTotal) : 'N/A'}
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
                                Removed Items ({comparison.removed.length})
                            </h4>
                            <div className="space-y-2 max-h-64 overflow-y-auto">
                                {comparison.removed.map((row, index) => (
                                    <div key={index} className="flex justify-between items-center py-2 px-3 bg-red-50 dark:bg-red-900/20 rounded">
                                        <div>
                                            <span className="font-medium">{row.description}</span>
                                            {row.code && <span className="text-sm text-muted-foreground ml-2">({row.code})</span>}
                                        </div>
                                        <span className="font-mono text-sm">
                                            {row.lineTotal ? new Intl.NumberFormat('is-IS', {
                                                style: 'currency',
                                                currency: 'ISK',
                                                maximumFractionDigits: 0
                                            }).format(row.lineTotal) : 'N/A'}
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
                                Changed Items ({comparison.changed.length})
                            </h4>
                            <div className="space-y-3 max-h-96 overflow-y-auto">
                                {comparison.changed.map((change, index) => (
                                    <div key={index} className="border rounded p-3 bg-yellow-50 dark:bg-yellow-900/20">
                                        <div className="font-medium mb-2">{change.left.description}</div>
                                        <div className="grid grid-cols-2 gap-4 text-sm">
                                            <div>
                                                <p className="text-muted-foreground mb-1">{document.title}</p>
                                                <p className="font-mono">
                                                    {change.left.lineTotal ? new Intl.NumberFormat('is-IS', {
                                                        style: 'currency',
                                                        currency: 'ISK',
                                                        maximumFractionDigits: 0
                                                    }).format(change.left.lineTotal) : 'N/A'}
                                                </p>
                                            </div>
                                            <div>
                                                <p className="text-muted-foreground mb-1">{comparisonDocument.title}</p>
                                                <p className="font-mono">
                                                    {change.right.lineTotal ? new Intl.NumberFormat('is-IS', {
                                                        style: 'currency',
                                                        currency: 'ISK',
                                                        maximumFractionDigits: 0
                                                    }).format(change.right.lineTotal) : 'N/A'}
                                                </p>
                                            </div>
                                        </div>
                                        {change.differences.length > 0 && (
                                            <div className="mt-2 text-xs text-muted-foreground">
                                                Changes: {change.differences.join(', ')}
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

function compareEstimates(left: EstimateDocument, right: EstimateDocument): ComparisonResult {
    const result: ComparisonResult = {
        added: [],
        removed: [],
        changed: [],
        unchanged: []
    };

    // Create maps for efficient lookup
    const leftItems = new Map<string, EstimateRow>();
    const rightItems = new Map<string, EstimateRow>();

    // Collect all item rows from both estimates
    left.sheets.forEach(sheet => {
        sheet.rows.filter(row => row.rowType === 'item').forEach(row => {
            const key = row.code || row.description;
            leftItems.set(key, row);
        });
    });

    right.sheets.forEach(sheet => {
        sheet.rows.filter(row => row.rowType === 'item').forEach(row => {
            const key = row.code || row.description;
            rightItems.set(key, row);
        });
    });

    // Find added items (in right but not in left)
    rightItems.forEach((row, key) => {
        if (!leftItems.has(key)) {
            result.added.push(row);
        }
    });

    // Find removed items (in left but not in right) and changed items
    leftItems.forEach((leftRow, key) => {
        const rightRow = rightItems.get(key);
        if (!rightRow) {
            result.removed.push(leftRow);
        } else {
            // Compare the rows
            const differences = compareRows(leftRow, rightRow);
            if (differences.length > 0) {
                result.changed.push({
                    left: leftRow,
                    right: rightRow,
                    differences
                });
            } else {
                result.unchanged.push({
                    left: leftRow,
                    right: rightRow
                });
            }
        }
    });

    return result;
}

function compareRows(left: EstimateRow, right: EstimateRow): string[] {
    const differences: string[] = [];

    if (left.quantity !== right.quantity) {
        differences.push('quantity');
    }
    if (left.unit !== right.unit) {
        differences.push('unit');
    }
    if (left.unitPrice !== right.unitPrice) {
        differences.push('unit price');
    }
    if (left.lineTotal !== right.lineTotal) {
        differences.push('line total');
    }
    if (left.description !== right.description) {
        differences.push('description');
    }

    return differences;
}

function getDifference(left: number, right: number): number {
    return right - left;
}