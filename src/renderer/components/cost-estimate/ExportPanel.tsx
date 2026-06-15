/**
 * Export Panel Component for Cost Estimate
 *
 * Handles export options and generation of Excel/CSV files.
 */

import { useState } from 'react';
import {
    Download,
    FileSpreadsheet,
    FileText,
    CheckCircle,
    Loader2,
    Settings,
    BookOpen
} from 'lucide-react';
import { exportEstimateToExcel, exportEstimateToCSV, getEstimateSummary } from '@/renderer/lib/estimateExportService';
import { useEstimateStore } from '@/renderer/store/useEstimateStore';
import { cn } from '@/shared/utils/cn';
import { useToast } from '../ui/toast';
import { tauriAdapter } from '../../lib/tauriAdapter';

interface ExportPanelProps {
    className?: string;
}

export function ExportPanel({ className = '' }: ExportPanelProps) {
    const { document, isExporting, setExporting } = useEstimateStore();
    const toast = useToast();

    const isDark = globalThis.document?.documentElement?.classList?.contains('dark') ?? false;

    const [exportMode, setExportMode] = useState<'excel' | 'csv'>('excel');
    const [includeSummary, setIncludeSummary] = useState(true);
    const [lastExport, setLastExport] = useState<{ success: boolean; filename: string } | null>(null);
    const [isSavingToNotebook, setIsSavingToNotebook] = useState(false);

    if (!document) {
        return (
            <div className={cn('text-center py-12', isDark ? 'text-gray-500' : 'text-gray-400', className)}>
                <Download className="h-12 w-12 mx-auto mb-4 opacity-50" />
                <p>No document to export</p>
                <p className="text-sm">Import a cost estimate first</p>
            </div>
        );
    }

    const summary = getEstimateSummary(document);

    const handleExport = async () => {
        setExporting(true);
        setLastExport(null);

        try {
            const filename = exportMode === 'excel'
                ? `${document.title}.xlsx`
                : `${document.title}.csv`;

            if (exportMode === 'excel') {
                await exportEstimateToExcel(document, { includeSummarySheet: includeSummary });
            } else {
                await exportEstimateToCSV(document);
            }

            setLastExport({ success: true, filename });
        } catch (error) {
            console.error('Export failed:', error);
            setLastExport({ success: false, filename: '' });
        } finally {
            setExporting(false);
        }
    };

    const handleSaveToNotebook = async () => {
        setIsSavingToNotebook(true);

        try {
            // Create a structured text representation of the cost estimate
            const notebookContent = generateNotebookContent(document);

            const result = await tauriAdapter.invoke<any>('knowledgebase:addDocument', {
                data: {
                    title: `${document.title} - Cost Estimate`,
                    content: notebookContent,
                    source: 'cost_estimate',
                    metadata: {
                        type: 'cost_estimate',
                        estimateId: document.id,
                        projectId: document.projectId,
                        grandTotal: document.grandTotal,
                        currency: document.currency,
                        sheetCount: document.sheets.length,
                        totalRows: document.sheets.reduce((sum, sheet) => sum + sheet.rowCount, 0),
                        totalItems: document.sheets.reduce((sum, sheet) =>
                            sum + sheet.rows.filter(row => row.rowType === 'item').length, 0
                        ),
                        createdAt: document.createdAt,
                        updatedAt: document.updatedAt
                    }
                }
            });

            if (result) {
                toast.success(`Cost estimate saved to notebook successfully`);
            }
        } catch (error) {
            console.error('Failed to save to notebook:', error);
            toast.error('Failed to save cost estimate to notebook');
        } finally {
            setIsSavingToNotebook(false);
        }
    };

    const generateNotebookContent = (doc: typeof document): string => {
        if (!doc) return '';

        let content = `# ${doc.title}\n\n`;
        content += `**Project:** ${doc.metadata?.projectName || 'N/A'}\n`;
        content += `**Currency:** ${doc.currency}\n`;
        content += `**Grand Total:** ${new Intl.NumberFormat('is-IS', {
            style: 'currency',
            currency: doc.currency,
            maximumFractionDigits: 0
        }).format(doc.grandTotal || 0)}\n\n`;

        content += `## Summary\n\n`;
        content += `| Section | Total |\n`;
        content += `|---------|-------|\n`;

        if (doc.summaryTotals) {
            doc.summaryTotals.forEach(total => {
                content += `| ${total.label} | ${new Intl.NumberFormat('is-IS', {
                    style: 'currency',
                    currency: doc.currency,
                    maximumFractionDigits: 0
                }).format(total.total)} |\n`;
            });
        }

        content += `\n## Detailed Breakdown\n\n`;

        doc.sheets.forEach(sheet => {
            content += `### ${sheet.name}\n\n`;
            content += `| Code | Description | Quantity | Unit | Unit Price | Line Total |\n`;
            content += `|------|-------------|----------|------|------------|------------|\n`;

            sheet.rows.filter(row => row.rowType === 'item').forEach(row => {
                content += `| ${row.code || ''} | ${row.description} | ${row.quantity || ''} | ${row.unit || ''} | ${row.unitPrice ? new Intl.NumberFormat('is-IS', {
                    style: 'currency',
                    currency: doc.currency,
                    maximumFractionDigits: 0
                }).format(row.unitPrice) : ''} | ${row.lineTotal ? new Intl.NumberFormat('is-IS', {
                    style: 'currency',
                    currency: doc.currency,
                    maximumFractionDigits: 0
                }).format(row.lineTotal) : ''} |\n`;
            });

            content += `\n`;
        });

        if (doc.metadata?.notes) {
            content += `## Notes\n\n${doc.metadata.notes}\n\n`;
        }

        content += `---\n*Generated from cost estimate on ${new Date().toLocaleDateString('is-IS')}*`;

        return content;
    };

    return (
        <div className={cn('space-y-6', className)}>
            {/* Summary Stats */}
            <div className={cn('rounded-lg p-4', isDark ? 'bg-gray-800' : 'bg-gray-50')}>
                <h3 className={cn('font-medium mb-3', isDark ? 'text-gray-100' : 'text-gray-900')}>
                    Document Summary
                </h3>
                <div className="grid grid-cols-2 md:grid-cols-3 gap-4 text-sm">
                    <div>
                        <p className={isDark ? 'text-gray-400' : 'text-gray-500'}>Sheets</p>
                        <p className={cn('font-semibold', isDark ? 'text-gray-100' : 'text-gray-900')}>
                            {summary.totalSheets}
                        </p>
                    </div>
                    <div>
                        <p className={isDark ? 'text-gray-400' : 'text-gray-500'}>Total Rows</p>
                        <p className={cn('font-semibold', isDark ? 'text-gray-100' : 'text-gray-900')}>
                            {summary.totalRows}
                        </p>
                    </div>
                    <div>
                        <p className={isDark ? 'text-gray-400' : 'text-gray-500'}>Line Items</p>
                        <p className={cn('font-semibold', isDark ? 'text-gray-100' : 'text-gray-900')}>
                            {summary.totalItems}
                        </p>
                    </div>
                    <div>
                        <p className={isDark ? 'text-gray-400' : 'text-gray-500'}>Sections</p>
                        <p className={cn('font-semibold', isDark ? 'text-gray-100' : 'text-gray-900')}>
                            {summary.totalSections}
                        </p>
                    </div>
                    <div className="col-span-2">
                        <p className={isDark ? 'text-gray-400' : 'text-gray-500'}>Grand Total</p>
                        <p className={cn('font-semibold text-lg', isDark ? 'text-gray-100' : 'text-gray-900')}>
                            {new Intl.NumberFormat('is-IS', {
                                style: 'currency',
                                currency: 'ISK',
                                maximumFractionDigits: 0
                            }).format(summary.grandTotal)}
                        </p>
                    </div>
                </div>
            </div>

            {/* Export Options */}
            <div className={cn(
                'rounded-lg border p-4',
                isDark ? 'bg-gray-800 border-gray-700' : 'bg-white border-gray-200'
            )}>
                <div className="flex items-center gap-2 mb-4">
                    <Settings className={cn('h-5 w-5', isDark ? 'text-gray-400' : 'text-gray-500')} />
                    <h3 className={cn('font-medium', isDark ? 'text-gray-100' : 'text-gray-900')}>
                        Export Options
                    </h3>
                </div>

                {/* Format Selection */}
                <div className="space-y-3">
                    <label className={cn('block text-sm font-medium', isDark ? 'text-gray-300' : 'text-gray-700')}>
                        Format
                    </label>
                    <div className="flex gap-3">
                        <label className={cn(
                            'flex items-center gap-2 px-4 py-3 rounded-lg border-2 cursor-pointer transition-colors flex-1',
                            exportMode === 'excel'
                                ? (isDark ? 'border-blue-500 bg-blue-900/30' : 'border-blue-500 bg-blue-50')
                                : (isDark ? 'border-gray-600 hover:border-gray-500' : 'border-gray-200 hover:border-gray-300')
                        )}>
                            <input
                                type="radio"
                                name="exportMode"
                                value="excel"
                                checked={exportMode === 'excel'}
                                onChange={() => setExportMode('excel')}
                                className="sr-only"
                            />
                            <FileSpreadsheet className={cn(
                                'h-5 w-5',
                                exportMode === 'excel'
                                    ? (isDark ? 'text-blue-400' : 'text-blue-600')
                                    : (isDark ? 'text-gray-500' : 'text-gray-400')
                            )} />
                            <span className={
                                exportMode === 'excel'
                                    ? (isDark ? 'text-blue-300' : 'text-blue-700')
                                    : (isDark ? 'text-gray-300' : 'text-gray-600')
                            }>
                                Excel (.xlsx)
                            </span>
                        </label>

                        <label className={cn(
                            'flex items-center gap-2 px-4 py-3 rounded-lg border-2 cursor-pointer transition-colors flex-1',
                            exportMode === 'csv'
                                ? (isDark ? 'border-green-500 bg-green-900/30' : 'border-green-500 bg-green-50')
                                : (isDark ? 'border-gray-600 hover:border-gray-500' : 'border-gray-200 hover:border-gray-300')
                        )}>
                            <input
                                type="radio"
                                name="exportMode"
                                value="csv"
                                checked={exportMode === 'csv'}
                                onChange={() => setExportMode('csv')}
                                className="sr-only"
                            />
                            <FileText className={cn(
                                'h-5 w-5',
                                exportMode === 'csv'
                                    ? (isDark ? 'text-green-400' : 'text-green-600')
                                    : (isDark ? 'text-gray-500' : 'text-gray-400')
                            )} />
                            <span className={
                                exportMode === 'csv'
                                    ? (isDark ? 'text-green-300' : 'text-green-700')
                                    : (isDark ? 'text-gray-300' : 'text-gray-600')
                            }>
                                CSV (.csv)
                            </span>
                        </label>
                    </div>
                </div>

                {/* Excel-specific options */}
                {exportMode === 'excel' && (
                    <div className="mt-4">
                        <label className="flex items-center gap-2 cursor-pointer">
                            <input
                                type="checkbox"
                                checked={includeSummary}
                                onChange={(e) => setIncludeSummary(e.target.checked)}
                                className="rounded border-gray-300 text-blue-600 focus:ring-blue-500"
                            />
                            <span className={cn('text-sm', isDark ? 'text-gray-300' : 'text-gray-700')}>
                                Include summary sheet (Safnblað)
                            </span>
                        </label>
                        <p className={cn('text-xs mt-1 ml-6', isDark ? 'text-gray-500' : 'text-gray-500')}>
                            Adds a summary sheet with section totals and grand total
                        </p>
                    </div>
                )}
            </div>

            {/* Action Buttons */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {/* Export Button */}
                <button
                    onClick={handleExport}
                    disabled={isExporting}
                    className={cn(
                        'flex items-center justify-center gap-2 py-3 px-4 rounded-lg font-medium transition-colors',
                        isExporting
                            ? (isDark ? 'bg-gray-700 text-gray-500 cursor-not-allowed' : 'bg-gray-100 text-gray-400 cursor-not-allowed')
                            : 'bg-blue-600 hover:bg-blue-700 text-white'
                    )}
                >
                    {isExporting ? (
                        <>
                            <Loader2 className="h-5 w-5 animate-spin" />
                            Exporting...
                        </>
                    ) : (
                        <>
                            <Download className="h-5 w-5" />
                            Export {exportMode === 'excel' ? 'Excel' : 'CSV'}
                        </>
                    )}
                </button>

                {/* Save to Notebook Button */}
                <button
                    onClick={handleSaveToNotebook}
                    disabled={isSavingToNotebook}
                    className={cn(
                        'flex items-center justify-center gap-2 py-3 px-4 rounded-lg font-medium transition-colors border-2',
                        isSavingToNotebook
                            ? (isDark ? 'bg-gray-700 text-gray-500 cursor-not-allowed border-gray-600' : 'bg-gray-100 text-gray-400 cursor-not-allowed border-gray-200')
                            : (isDark ? 'bg-gray-800 hover:bg-gray-700 text-gray-100 border-gray-600' : 'bg-white hover:bg-gray-50 text-gray-900 border-gray-300')
                    )}
                >
                    {isSavingToNotebook ? (
                        <>
                            <Loader2 className="h-5 w-5 animate-spin" />
                            Saving...
                        </>
                    ) : (
                        <>
                            <BookOpen className="h-5 w-5" />
                            Save to Notebook
                        </>
                    )}
                </button>
            </div>

            {/* Last Export Status */}
            {lastExport && (
                <div className={cn(
                    'flex items-center gap-2 p-3 rounded-lg',
                    lastExport.success
                        ? (isDark ? 'bg-green-900/30 text-green-300' : 'bg-green-50 text-green-700')
                        : (isDark ? 'bg-red-900/30 text-red-300' : 'bg-red-50 text-red-700')
                )}>
                    {lastExport.success ? (
                        <CheckCircle className="h-5 w-5" />
                    ) : (
                        <Download className="h-5 w-5" />
                    )}
                    <span className="text-sm">
                        {lastExport.success
                            ? `Exported: ${lastExport.filename}`
                            : 'Export failed. Please try again.'
                        }
                    </span>
                </div>
            )}

            {/* Export Format Info */}
            <div className={cn('text-xs space-y-1', isDark ? 'text-gray-500' : 'text-gray-500')}>
                <p className={cn('font-medium', isDark ? 'text-gray-400' : 'text-gray-600')}>Export formats:</p>
                <ul className="list-disc list-inside space-y-0.5">
                    <li><strong>Excel (.xlsx)</strong> - Full workbook with formatting, multiple sheets, formulas preserved</li>
                    <li><strong>CSV</strong> - Single sheet, plain text, best for data analysis</li>
                </ul>
            </div>
        </div>
    );
}

export default ExportPanel;
