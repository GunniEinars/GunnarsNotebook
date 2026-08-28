/**
 * Estimate Export Service
 * 
 * Generates Excel workbooks from normalized estimate data.
 * Supports:
 * - Normalized export (new workbook from data)
 * - Template-filled export (write into known template)
 * 
 * Preserves formulas where applicable.
 */

import * as XLSX from 'xlsx';
import { saveAs } from 'file-saver';
import type {
    EstimateDocument,
    EstimateSheet,
    ExportOptions
} from '@/shared/types/estimate';

/**
 * Create a workbook from estimate document
 */
export function createEstimateWorkbook(
    document: EstimateDocument,
    options: ExportOptions
): XLSX.WorkBook {
    const workbook = XLSX.utils.book_new();

    if (options.mode === 'normalized_export') {
        // Create new workbook from normalized data
        createNormalizedExport(workbook, document, options);
    } else {
        // Template-filled export would require loading a template
        // For now, fall back to normalized export
        createNormalizedExport(workbook, document, options);
    }

    return workbook;
}

/**
 * Create normalized export - new workbook from data
 */
function createNormalizedExport(
    workbook: XLSX.WorkBook,
    document: EstimateDocument,
    options: ExportOptions
): void {
    // 1. Create detail sheets first
    for (const sheet of document.sheets) {
        if (sheet.role === 'detail' || sheet.role === 'unknown') {
            const sheetData = createSheetData(sheet);
            const worksheet = XLSX.utils.aoa_to_sheet(sheetData);
            XLSX.utils.book_append_sheet(workbook, worksheet, sheet.name);
        }
    }

    // 2. Create summary sheet if requested
    if (options.includeSummarySheet) {
        const summaryData = createSummarySheetData(document);
        const summarySheet = XLSX.utils.aoa_to_sheet(summaryData);
        XLSX.utils.book_append_sheet(workbook, summarySheet, 'Safnblað');
    }

    // 3. Reorder sheets - put summary first if it exists
    if (options.includeSummarySheet) {
        const summaryIndex = workbook.SheetNames.indexOf('Safnblað');
        if (summaryIndex > 0) {
            // XLSX.utils.book_move_sheet(workbook, summaryIndex, 0);
        }
    }
}

/**
 * Create data array for a detail sheet
 */
function createSheetData(sheet: EstimateSheet): (string | number)[][] {
    const data: (string | number)[][] = [];

    // Header row
    data.push(['NR.', 'HEITI VERKÞÁTTAR', 'MAGN', 'EINING', 'EININGARVERÐ', 'HEILDARVERÐ', 'ATHUGASEMDIR']);

    // Data rows - sorted by hierarchy
    const sortedRows = [...sheet.rows].sort((a, b) => {
        // Sort by level first, then by code
        if (a.level !== b.level) return a.level - b.level;
        return (a.sortKey || '').localeCompare(b.sortKey || '');
    });

    for (const row of sortedRows) {
        const rowData: (string | number)[] = [
            row.code || '',
            row.description || '',
            row.quantity ?? '',
            row.unit || '',
            row.unitPrice ?? '',
            row.lineTotal ?? '',
            row.notes || ''
        ];
        data.push(rowData);
    }

    return data;
}

/**
 * Create data array for summary sheet
 */
function createSummarySheetData(document: EstimateDocument): (string | number)[][] {
    const data: (string | number)[][] = [];

    // Title
    data.push([document.title]);
    data.push([]);

    // Headers
    data.push(['YFIRLITSBLAÐ']);
    data.push([]);
    data.push(['Kóði', 'Heiti verkþáttar', 'Heildarverð']);

    // Section totals
    const totals = document.summaryTotals || [];
    for (const total of totals) {
        data.push([
            total.code,
            total.label,
            total.total
        ]);
    }

    // Grand total
    data.push([]);
    const grandTotal = totals.reduce((sum, t) => sum + t.total, 0);
    data.push(['Samtals', '', grandTotal]);

    return data;
}

/**
 * Export estimate to Excel file
 */
export async function exportEstimateToExcel(
    document: EstimateDocument,
    options: Partial<ExportOptions> = {}
): Promise<void> {
    const defaultOptions: ExportOptions = {
        mode: 'normalized_export',
        includeSummarySheet: true,
        preserveFormulas: false,
        formatting: 'standard',
        sheetNames: [],
        ...options
    };

    const workbook = createEstimateWorkbook(document, defaultOptions);

    // Generate buffer
    const buffer = XLSX.write(workbook, {
        bookType: 'xlsx',
        type: 'array',
        compression: true
    });

    // Create blob and save
    const blob = new Blob([buffer], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    });

    // Generate filename
    const filename = `${document.title || 'Kostnaðaráætlun'}_${new Date().toISOString().split('T')[0]}.xlsx`;

    saveAs(blob, filename);
}

/**
 * Export estimate to CSV (single sheet only)
 */
export async function exportEstimateToCSV(
    document: EstimateDocument
): Promise<void> {
    // Find first detail sheet
    const detailSheet = document.sheets.find(s => s.role === 'detail') || document.sheets[0];

    if (!detailSheet) {
        throw new Error('No sheets available to export');
    }

    const data = createSheetData(detailSheet);
    const worksheet = XLSX.utils.aoa_to_sheet(data);
    const csv = XLSX.utils.sheet_to_csv(worksheet);

    // Excel needs a UTF-8 BOM or it reads the file in the machine codepage,
    // and every Icelandic character in a cost estimate — Kostnaðaráætlun,
    // Þakvinna, Uppsteypa — arrives as mojibake. Same reason downloadCSV
    // prepends one.
    const BOM = '\ufeff';
    const blob = new Blob([BOM + csv], { type: 'text/csv;charset=utf-8' });
    const filename = `${document.title || 'Kostnaðaráætlun'}_${new Date().toISOString().split('T')[0]}.csv`;

    saveAs(blob, filename);
}

/**
 * Get summary statistics for an estimate
 */
export function getEstimateSummary(document: EstimateDocument): {
    totalSheets: number;
    totalRows: number;
    totalItems: number;
    totalSections: number;
    grandTotal: number;
    currency: string;
} {
    const sheets = document.sheets;
    const allRows = sheets.flatMap(s => s.rows);

    return {
        totalSheets: sheets.length,
        totalRows: allRows.length,
        totalItems: allRows.filter(r => r.rowType === 'item').length,
        totalSections: allRows.filter(r => r.rowType === 'chapter' || r.rowType === 'section').length,
        grandTotal: document.grandTotal ?? document.summaryTotals?.reduce((sum, t) => sum + t.total, 0) ?? 0,
        currency: document.currency || 'ISK'
    };
}
