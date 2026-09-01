/**
 * Parse Viewer Component - Displays parsed cost estimate structure
 *
 * Shows:
 * - Sheet tabs
 * - Hierarchical row tree
 * - Row type badges
 * - Validation warnings
 * - Section totals
 */

import { useTranslation } from 'react-i18next';
import {
    ChevronRight,
    ChevronDown,
    AlertTriangle,
    AlertCircle,
    FileSpreadsheet,
    Table,
    Eye
} from 'lucide-react';
import type { EstimateRow, ValidationFlag, SheetRole } from '@/shared/types/estimate';
import { useEstimateStore } from '@/renderer/store/useEstimateStore';
import { cn } from '@/shared/utils/cn';
import { formatCurrency, formatNumber } from '../../lib/currencyFormat';

interface ParseViewerProps {
    className?: string;
}

const ROW_TYPE_COLORS: Record<string, { light: string; dark: string }> = {
    chapter:     { light: 'bg-purple-100 text-purple-700', dark: 'bg-purple-900/40 text-purple-300' },
    section:     { light: 'bg-blue-100 text-blue-700',     dark: 'bg-blue-900/40 text-blue-300' },
    subsection:  { light: 'bg-indigo-100 text-indigo-700', dark: 'bg-indigo-900/40 text-indigo-300' },
    item:        { light: 'bg-green-100 text-green-700',   dark: 'bg-green-900/40 text-green-300' },
    subtotal:    { light: 'bg-amber-100 text-amber-700',   dark: 'bg-amber-900/40 text-amber-300' },
    grand_total: { light: 'bg-red-100 text-red-700',       dark: 'bg-red-900/40 text-red-300' },
    group:       { light: 'bg-gray-100 text-gray-700',     dark: 'bg-gray-700 text-gray-300' },
    note:        { light: 'bg-yellow-100 text-yellow-700', dark: 'bg-yellow-900/40 text-yellow-300' },
    title:       { light: 'bg-slate-100 text-slate-700',   dark: 'bg-slate-700 text-slate-300' },
    header:      { light: 'bg-slate-200 text-slate-800',   dark: 'bg-slate-600 text-slate-200' },
    blank:       { light: 'bg-transparent text-gray-400',  dark: 'bg-transparent text-gray-500' },
};

// Money and numbers come from lib/currencyFormat. Local wrappers are deliberately
// NOT declared here: a helper that wraps the shared function under the same name
// becomes self-recursive the moment a sweep rewrites its body — which is exactly
// what happened to this file, and to DeliverablesTracker/MemoryVault/CatchUp
// before it. The shared helpers already take the fallback as an argument.
const isk = (value: number | undefined) => formatCurrency(value, 'ISK', '-');
const qty = (value: number | undefined) => formatNumber(value, '-');

interface TreeRowProps {
    row: EstimateRow;
    validationFlags: ValidationFlag[];
    level: number;
    isExpanded: boolean;
    isSelected: boolean;
    isDark: boolean;
    onToggle: () => void;
    onSelect: () => void;
}

function TreeRow({
    row,
    validationFlags,
    level,
    isExpanded,
    isSelected,
    isDark,
    onToggle,
    onSelect
}: TreeRowProps) {
    const rowFlags = validationFlags.filter(f => f.rowId === row.id);
    const hasChildren = row.rowType === 'chapter' || row.rowType === 'section';
    const colorSet = ROW_TYPE_COLORS[row.rowType] || ROW_TYPE_COLORS.blank;
    const badgeColor = isDark ? colorSet.dark : colorSet.light;

    return (
        <div
            className={cn(
                'group flex items-center gap-2 py-2 px-3 cursor-pointer transition-colors',
                isDark ? 'hover:bg-gray-700/50' : 'hover:bg-gray-50',
                isSelected && (isDark ? 'bg-blue-900/30 border-l-2 border-blue-400' : 'bg-blue-50 border-l-2 border-blue-500'),
                rowFlags.length > 0 && rowFlags[0].severity === 'error' && (isDark ? 'bg-red-900/20' : 'bg-red-50')
            )}
            style={{ paddingLeft: `${level * 20 + 12}px` }}
            onClick={onSelect}
        >
            {/* Expand/Collapse */}
            {hasChildren ? (
                <button
                    onClick={(e) => { e.stopPropagation(); onToggle(); }}
                    className={cn('p-0.5 rounded', isDark ? 'hover:bg-gray-600' : 'hover:bg-gray-200')}
                >
                    {isExpanded ? (
                        <ChevronDown className={cn('h-4 w-4', isDark ? 'text-gray-400' : 'text-gray-500')} />
                    ) : (
                        <ChevronRight className={cn('h-4 w-4', isDark ? 'text-gray-400' : 'text-gray-500')} />
                    )}
                </button>
            ) : (
                <span className="w-5" />
            )}

            {/* Row Type Badge */}
            <span className={cn('text-xs px-2 py-0.5 rounded font-medium', badgeColor)}>
                {row.rowType}
            </span>

            {/* Code */}
            <span className={cn('w-16 text-sm font-mono', isDark ? 'text-gray-400' : 'text-gray-600')}>
                {row.code || '-'}
            </span>

            {/* Description */}
            <span className={cn('flex-1 text-sm truncate', isDark ? 'text-gray-200' : 'text-gray-900')}>
                {row.description}
            </span>

            {/* Quantity */}
            <span className={cn('w-20 text-sm text-right', isDark ? 'text-gray-400' : 'text-gray-600')}>
                {row.quantity !== undefined ? qty(row.quantity) : ''}
            </span>

            {/* Unit */}
            <span className={cn('w-12 text-sm text-center', isDark ? 'text-gray-500' : 'text-gray-500')}>
                {row.unit || ''}
            </span>

            {/* Unit Price */}
            <span className={cn('w-28 text-sm text-right', isDark ? 'text-gray-400' : 'text-gray-600')}>
                {row.unitPrice !== undefined ? isk(row.unitPrice) : ''}
            </span>

            {/* Line Total */}
            <span className={cn(
                'w-32 text-sm text-right font-medium',
                row.rowType === 'subtotal' || row.rowType === 'grand_total'
                    ? (isDark ? 'text-gray-100' : 'text-gray-900')
                    : (isDark ? 'text-gray-300' : 'text-gray-700')
            )}>
                {row.lineTotal !== undefined ? isk(row.lineTotal) : ''}
            </span>

            {/* Validation Icons */}
            {rowFlags.length > 0 && (
                <div className="flex items-center gap-1">
                    {rowFlags.map(flag => (
                        flag.severity === 'error' ? (
                            <AlertCircle key={flag.id} className="h-4 w-4 text-red-500" />
                        ) : (
                            <AlertTriangle key={flag.id} className="h-4 w-4 text-yellow-500" />
                        )
                    ))}
                </div>
            )}
        </div>
    );
}

export function ParseViewer({ className = '' }: ParseViewerProps) {
    const { t } = useTranslation(['costEstimate']);
    const { document, selectedSheetId, selectSheet, selectedRowId, selectRow, expandedRows, toggleRow } = useEstimateStore();

    if (!document) return null;

    // Detect dark mode from the root element class (set by ThemeProvider)
    const isDark = globalThis.document?.documentElement?.classList?.contains('dark') ?? false;

    const sheets = document.sheets;
    const selectedSheet = sheets.find(s => s.id === selectedSheetId);
    const validationFlags = document.validationFlags || [];

    const getRoleIcon = (role: SheetRole) => {
        switch (role) {
            case 'summary': return <Eye className="h-4 w-4" />;
            case 'detail': return <Table className="h-4 w-4" />;
            default: return <FileSpreadsheet className="h-4 w-4" />;
        }
    };

    return (
        <div className={cn('space-y-4', className)}>
            {/* Grand Total */}
            {document.grandTotal !== undefined && document.grandTotal > 0 && (
                <div className={cn(
                    'rounded-lg p-4 border-2 border-blue-600',
                    isDark ? 'bg-blue-950/50' : 'bg-blue-50'
                )}>
                    <div className="flex items-center justify-between">
                        <div>
                            <h3 className={cn('text-lg font-bold', isDark ? 'text-blue-200' : 'text-blue-900')}>
                                {t('costEstimate:totalCostTitle')}
                            </h3>
                            <p className={cn('text-sm', isDark ? 'text-blue-300/70' : 'text-blue-700')}>
                                {t('costEstimate:totalCostSubtitle')}
                            </p>
                        </div>
                        <p className={cn('text-2xl font-bold', isDark ? 'text-blue-100' : 'text-blue-900')}>
                            {isk(document.grandTotal)}
                        </p>
                    </div>
                </div>
            )}

            {/* Sheet Tabs */}
            <div className={cn(
                'flex gap-2 border-b pb-2 overflow-x-auto',
                isDark ? 'border-gray-700' : 'border-gray-200'
            )}>
                {sheets.map(sheet => (
                    <button
                        key={sheet.id}
                        onClick={() => selectSheet(sheet.id)}
                        className={cn(
                            'flex items-center gap-2 px-3 py-2 rounded-lg text-sm font-medium transition-colors whitespace-nowrap',
                            sheet.id === selectedSheetId
                                ? 'bg-blue-600 text-white'
                                : isDark
                                    ? 'bg-gray-700 text-gray-300 hover:bg-gray-600'
                                    : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                        )}
                    >
                        {getRoleIcon(sheet.role)}
                        <span>{sheet.name}</span>
                        <span className="text-xs opacity-70">({sheet.rowCount})</span>
                    </button>
                ))}
            </div>

            {/* Sheet Summary */}
            {selectedSheet && (
                <div className={cn('rounded-lg p-4', isDark ? 'bg-gray-800' : 'bg-gray-50')}>
                    <div className="flex items-center justify-between">
                        <div>
                            <h3 className={cn('font-medium', isDark ? 'text-gray-100' : 'text-gray-900')}>
                                {selectedSheet.name}
                            </h3>
                            <p className={cn('text-sm', isDark ? 'text-gray-400' : 'text-gray-500')}>
                                {t('costEstimate:roleLabel')} <span className="capitalize">{selectedSheet.role}</span> •{' '}
                                {selectedSheet.rowCount === 1
                                    ? t('costEstimate:rowsCountOne', { n: selectedSheet.rowCount })
                                    : t('costEstimate:rowsCountOther', { n: selectedSheet.rowCount })}
                            </p>
                        </div>

                        {selectedSheet.role === 'detail' && (
                            <div className="text-right">
                                <p className={cn('text-sm', isDark ? 'text-gray-400' : 'text-gray-500')}>{t('costEstimate:summarySectionsLabel')}</p>
                                <p className={cn('text-lg font-semibold', isDark ? 'text-gray-100' : 'text-gray-900')}>
                                    {selectedSheet.rows.filter(r => r.rowType === 'chapter' || r.rowType === 'section').length}
                                </p>
                            </div>
                        )}
                    </div>
                </div>
            )}

            {/* Data Table Header */}
            {selectedSheet && (
                <div className={cn(
                    'flex items-center gap-2 py-2 px-3 rounded-t-lg border border-b-0 text-sm font-medium',
                    isDark
                        ? 'bg-gray-800 border-gray-700 text-gray-400'
                        : 'bg-gray-100 border-gray-200 text-gray-600'
                )}>
                    <span className="w-5" />
                    <span className="w-16">{t('costEstimate:tableHeaderCode')}</span>
                    <span className="flex-1">{t('costEstimate:tableHeaderDescription')}</span>
                    <span className="w-20 text-right">{t('costEstimate:tableHeaderQty')}</span>
                    <span className="w-12 text-center">{t('costEstimate:tableHeaderUnit')}</span>
                    <span className="w-28 text-right">{t('costEstimate:tableHeaderUnitPrice')}</span>
                    <span className="w-32 text-right">{t('costEstimate:tableHeaderTotal')}</span>
                    <span className="w-8" />
                </div>
            )}

            {/* Data Rows */}
            {selectedSheet && (
                <div className={cn(
                    'border rounded-b-lg overflow-hidden max-h-[500px] overflow-y-auto',
                    isDark ? 'border-gray-700 bg-gray-900' : 'border-gray-200 bg-white'
                )}>
                    {selectedSheet.rows.map(row => (
                        <TreeRow
                            key={row.id}
                            row={row}
                            validationFlags={validationFlags}
                            level={row.level}
                            isExpanded={!!expandedRows[row.id]}
                            isSelected={row.id === selectedRowId}
                            isDark={isDark}
                            onToggle={() => toggleRow(row.id)}
                            onSelect={() => selectRow(row.id)}
                        />
                    ))}
                </div>
            )}

            {/* Validation Summary */}
            {validationFlags.length > 0 && (
                <div className={cn(
                    'rounded-lg border p-4',
                    isDark ? 'bg-gray-800 border-gray-700' : 'bg-white border-gray-200'
                )}>
                    <h4 className={cn('font-medium mb-3', isDark ? 'text-gray-100' : 'text-gray-900')}>
                        {t('costEstimate:validationResultsTitle')}
                    </h4>
                    <div className="space-y-2">
                        {validationFlags.slice(0, 10).map(flag => (
                            <div
                                key={flag.id}
                                className={cn(
                                    'flex items-start gap-2 p-2 rounded text-sm',
                                    flag.severity === 'error'
                                        ? (isDark ? 'bg-red-900/30' : 'bg-red-50')
                                        : (isDark ? 'bg-yellow-900/30' : 'bg-yellow-50')
                                )}
                            >
                                {flag.severity === 'error' ? (
                                    <AlertCircle className="h-4 w-4 text-red-500 mt-0.5" />
                                ) : (
                                    <AlertTriangle className="h-4 w-4 text-yellow-500 mt-0.5" />
                                )}
                                <div>
                                    <p className={isDark ? 'text-gray-200' : 'text-gray-900'}>{flag.message}</p>
                                    {flag.suggestion && (
                                        <p className={cn('text-xs mt-1', isDark ? 'text-gray-500' : 'text-gray-500')}>
                                            {t('costEstimate:suggestionLabel', { suggestion: flag.suggestion })}
                                        </p>
                                    )}
                                </div>
                            </div>
                        ))}
                        {validationFlags.length > 10 && (
                            <p className={cn('text-sm', isDark ? 'text-gray-500' : 'text-gray-500')}>
                                {validationFlags.length - 10 === 1
                                    ? t('costEstimate:moreIssuesOne', { n: validationFlags.length - 10 })
                                    : t('costEstimate:moreIssuesOther', { n: validationFlags.length - 10 })}
                            </p>
                        )}
                    </div>
                </div>
            )}

            {/* Empty State */}
            {sheets.length === 0 && (
                <div className={cn('text-center py-12', isDark ? 'text-gray-500' : 'text-gray-400')}>
                    <FileSpreadsheet className="h-12 w-12 mx-auto mb-4 opacity-50" />
                    <p>{t('costEstimate:noSheetsToDisplay')}</p>
                    <p className="text-sm">{t('costEstimate:importFileFirstHint')}</p>
                </div>
            )}
        </div>
    );
}

export default ParseViewer;
