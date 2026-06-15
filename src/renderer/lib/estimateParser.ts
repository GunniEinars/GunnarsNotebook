/**
 * Cost Estimate Parser
 *
 * Parses Excel (.xlsx/.xls) and CSV files for Icelandic construction cost estimates.
 * Features smart column detection and normalization to standardized format.
 *
 * Design Principles:
 * - Excel first-class, CSV fallback
 * - Smart header detection using Icelandic/English keywords
 * - Normalize immediately - never use raw worksheet as app state
 * - AI-ready: Generate confidence scores and suggestions
 */

import * as XLSX from 'xlsx';
import type {
    EstimateDocument,
    EstimateSheet,
    EstimateRow,
    RowType,
    SourceFile,
    WorkbookMetadata,
    ValidationFlag,
    RowProvenance
} from '@/shared/types/estimate';

// ===========================================
// COLUMN DETECTION PATTERNS
// ===========================================

interface ColumnPattern {
    field: keyof EstimateRow;
    patterns: RegExp[];
    priority: number; // Higher = more specific match
    required?: boolean;
}

const COLUMN_PATTERNS: ColumnPattern[] = [
    // Code/Number patterns
    {
        field: 'code',
        patterns: [
            /^númer$/i, /^nr\.?$/i, /^number$/i, /^kóði$/i, /^code$/i,
            /^liður$/i, /^item$/i, /^línunúmer$/i, /^line.*number$/i,
            /^verkefni.*nr\.?$/i, /^task.*number$/i
        ],
        priority: 10
    },

    // Description patterns
    {
        field: 'description',
        patterns: [
            /^heiti$/i, /^nafn$/i, /^description$/i, /^texti$/i, /^title$/i,
            /^verkefni$/i, /^task$/i, /^vinna$/i, /^work$/i, /^lýsing$/i,
            /^skýring$/i, /^explanation$/i, /^athugasemd$/i, /^note$/i,
            /^efni$/i, /^material$/i, /^kostnaður.*skýring$/i
        ],
        priority: 9,
        required: true
    },

    // Quantity patterns
    {
        field: 'quantity',
        patterns: [
            /^magn$/i, /^quantity$/i, /^magn/i, /^fj\.?öldi$/i, /^fjöldi$/i,
            /^count$/i, /^mælieining$/i, /^unit/i, /^m\.?e\.?$/i,
            /^stk\.?$/i, /^pcs\.?$/i, /^m²$/i, /^m³$/i, /^lm$/i, /^kg$/i,
            /^tonn/i, /^l\.?m\.?$/i
        ],
        priority: 8
    },

    // Unit patterns
    {
        field: 'unit',
        patterns: [
            /^eining$/i, /^unit$/i, /^m\.?e\.?$/i, /^mælieining$/i,
            /^stk\.?$/i, /^pcs\.?$/i, /^m²$/i, /^m³$/i, /^lm$/i, /^kg$/i,
            /^tonn/i, /^l\.?m\.?$/i
        ],
        priority: 7
    },

    // Unit Price patterns
    {
        field: 'unitPrice',
        patterns: [
            /^einingar.*verð$/i, /^unit.*price$/i, /^verð.*einingu$/i,
            /^kostnaður.*einingu$/i, /^price.*unit$/i, /^kr\.?.*\/.*$/i,
            /^isk.*\/.*$/i, /^verð$/i, /^price$/i, /^kostnaður$/i
        ],
        priority: 6
    },

    // Line Total patterns
    {
        field: 'lineTotal',
        patterns: [
            /^alls.*kostnaður$/i, /^total.*cost$/i, /^heildar.*verð$/i,
            /^line.*total$/i, /^samtals$/i, /^total$/i, /^summa$/i,
            /^alls$/i, /^heild$/i
        ],
        priority: 5
    },

    // Formula patterns (for calculated fields)
    {
        field: 'formula',
        patterns: [
            /^formúla$/i, /^formula$/i, /^útreikningur$/i, /^calculation$/i,
            /^reikniregla$/i, /^rule$/i
        ],
        priority: 4
    }
];

// ===========================================
// ROW TYPE DETECTION PATTERNS
// ===========================================

interface RowTypePattern {
    type: RowType;
    patterns: RegExp[];
    priority: number;
}

const ROW_TYPE_PATTERNS: RowTypePattern[] = [
    // Headers
    {
        type: 'header',
        patterns: [
            /^fyrirsögn$/i, /^header$/i, /^haus$/i, /^title.*row$/i,
            /^column.*header$/i, /^dálkur.*haus$/i
        ],
        priority: 10
    },

    // Chapters/Sections
    {
        type: 'chapter',
        patterns: [
            /^kaflar?$/i, /^chapter$/i, /^hluti$/i, /^section$/i,
            /^kafli\s+\d+/i, /^chapter\s+\d+/i, /^\d+\.\s*kaflar?$/i
        ],
        priority: 9
    },

    // Subsections
    {
        type: 'subsection',
        patterns: [
            /^undirhluti$/i, /^subsection$/i, /^undirkafli$/i,
            /^sub.*section$/i, /^\d+\.\d+/i
        ],
        priority: 8
    },

    // Groups
    {
        type: 'group',
        patterns: [
            /^hópur$/i, /^group$/i, /^flokkur$/i, /^category$/i,
            /^undirflokkur$/i, /^subgroup$/i
        ],
        priority: 7
    },

    // Items (most common)
    {
        type: 'item',
        patterns: [
            /^liður$/i, /^item$/i, /^verkefni$/i, /^task$/i,
            /^vinna$/i, /^work$/i, /^efni$/i, /^material$/i
        ],
        priority: 6
    },

    // Subtotals
    {
        type: 'subtotal',
        patterns: [
            /^millisamtals?$/i, /^subtotal$/i, /^undirsamtals?$/i,
            /^partial.*total$/i, /^milli.*summa$/i
        ],
        priority: 5
    },

    // Grand Total
    {
        type: 'grand_total',
        patterns: [
            /^allsamtals?$/i, /^grand.*total$/i, /^heildarsamtals?$/i,
            /^total.*cost$/i, /^alls.*kostnaður$/i, /^end.*sum$/i,
            /^final.*total$/i
        ],
        priority: 4
    },

    // Notes
    {
        type: 'note',
        patterns: [
            /^athugasemd$/i, /^note$/i, /^skýring$/i, /^comment$/i,
            /^memo$/i, /^ath\.?$/i
        ],
        priority: 3
    }
];

// ===========================================
// UTILITY FUNCTIONS
// ===========================================

function normalizeIcelandic(text: string): string {
    return text
        .toLowerCase()
        .replace(/ð/g, 'd')
        .replace(/þ/g, 'th')
        .replace(/æ/g, 'ae')
        .replace(/ö/g, 'o')
        .replace(/[áàâãäå]/g, 'a')
        .replace(/[éèêë]/g, 'e')
        .replace(/[íìîï]/g, 'i')
        .replace(/[óòôõö]/g, 'o')
        .replace(/[úùûü]/g, 'u')
        .replace(/[ýÿ]/g, 'y')
        .trim();
}

function detectColumnMappings(headers: string[]): Map<keyof EstimateRow, number> {
    const mappings = new Map<keyof EstimateRow, number>();
    const normalizedHeaders = headers.map(h => normalizeIcelandic(h));

    // Find best matches for each field
    for (const pattern of COLUMN_PATTERNS) {
        let bestMatch = -1;
        let bestScore = -1;

        for (let i = 0; i < normalizedHeaders.length; i++) {
            const header = normalizedHeaders[i];

            for (const regex of pattern.patterns) {
                if (regex.test(header)) {
                    // Calculate match score based on pattern priority and position
                    const score = pattern.priority * 10 + (headers.length - i); // Prefer leftmost columns
                    if (score > bestScore) {
                        bestScore = score;
                        bestMatch = i;
                    }
                    break; // Found a match, no need to check other patterns
                }
            }
        }

        if (bestMatch >= 0 && !mappings.has(pattern.field)) {
            mappings.set(pattern.field, bestMatch);
        }
    }

    return mappings;
}

function scoreHeaderRow(headers: string[]): number {
    if (!headers || headers.length === 0) return 0;

    let totalScore = 0;
    const normalizedHeaders = headers.map(h => normalizeIcelandic(h));

    // Count how many headers match our known patterns
    for (const pattern of COLUMN_PATTERNS) {
        for (const regex of pattern.patterns) {
            for (const header of normalizedHeaders) {
                if (regex.test(header)) {
                    totalScore += pattern.priority;
                    break; // Only count once per pattern
                }
            }
        }
    }

    // Bonus points for having required columns
    const hasDescription = normalizedHeaders.some(h =>
        COLUMN_PATTERNS.find(p => p.field === 'description')!.patterns.some(r => r.test(h))
    );
    if (hasDescription) totalScore += 50;

    // Penalty for too many empty headers
    const emptyHeaders = headers.filter(h => !h.trim()).length;
    const emptyPenalty = emptyHeaders * 10;

    // Bonus for having multiple matching columns
    const uniqueMatches = new Set<string>();
    for (const pattern of COLUMN_PATTERNS) {
        for (const regex of pattern.patterns) {
            if (normalizedHeaders.some(h => regex.test(h))) {
                uniqueMatches.add(pattern.field);
            }
        }
    }
    totalScore += uniqueMatches.size * 5;

    return Math.max(0, totalScore - emptyPenalty);
}

function detectRowType(rowData: any[], columnMappings: Map<keyof EstimateRow, number>): RowType {
    // Check for empty rows
    const hasData = rowData.some(cell => cell != null && String(cell).trim() !== '');
    if (!hasData) return 'blank';

    // Get description cell if available
    const descCol = columnMappings.get('description');
    const description = descCol != null ? String(rowData[descCol] || '').trim() : '';

    if (!description) {
        // Check other columns for content
        const codeCol = columnMappings.get('code');
        const code = codeCol != null ? String(rowData[codeCol] || '').trim() : '';

        if (code) {
            // If only code exists, might be a header or section
            return /^\d+\.?\d*$/.test(code) ? 'item' : 'section';
        }

        // Check for numeric patterns that might indicate totals
        const totalCol = columnMappings.get('lineTotal');
        const total = totalCol != null ? rowData[totalCol] : null;
        if (total != null && typeof total === 'number' && total > 0) {
            return 'item';
        }

        return 'blank';
    }

    // Check against row type patterns
    const normalizedDesc = normalizeIcelandic(description);

    for (const pattern of ROW_TYPE_PATTERNS) {
        for (const regex of pattern.patterns) {
            if (regex.test(normalizedDesc)) {
                return pattern.type;
            }
        }
    }

    // Default classification based on content patterns
    if (/^\d+\.?\d*\.?\d*\s+/.test(description)) {
        return 'item'; // Numbered items
    }

    if (description.length > 100) {
        return 'note'; // Long descriptions are likely notes
    }

    if (/\b(total|sum|alls|heild)\b/i.test(description)) {
        return 'subtotal';
    }

    // Default to item for most rows with descriptions
    return 'item';
}

function parseCellValue(cell: any): string | number | null {
    if (cell == null || cell === '') return null;

    // Handle Excel date serial numbers
    if (typeof cell === 'number' && cell > 40000 && cell < 50000) {
        // Likely a date, convert to string representation
        return XLSX.utils.format_cell({ t: 'n', v: cell });
    }

    // Handle formulas
    if (typeof cell === 'object' && cell.f) {
        return cell.f; // Return formula string
    }

    // Handle rich text
    if (typeof cell === 'object' && cell.r) {
        return cell.r.map((r: any) => r.t).join('');
    }

    // Convert to number if it looks like one
    if (typeof cell === 'string') {
        const trimmed = cell.trim();
        const numMatch = trimmed.match(/^[\d,]+\.?\d*$/);
        if (numMatch) {
            const cleanNum = trimmed.replace(/,/g, '');
            const parsed = parseFloat(cleanNum);
            return isNaN(parsed) ? trimmed : parsed;
        }
        return trimmed;
    }

    return cell;
}

// ===========================================
// MAIN PARSING FUNCTIONS
// ===========================================

export async function parseEstimateFile(
    file: File,
    projectId?: string
): Promise<EstimateDocument> {
    const fileType = file.name.toLowerCase().endsWith('.csv') ? 'csv' : 'xlsx';

    if (fileType === 'csv') {
        return parseEstimateCSV(file, projectId);
    }

    return parseEstimateExcel(file, projectId);
}

export async function parseEstimateExcel(
    file: File,
    projectId?: string
): Promise<EstimateDocument> {
    const arrayBuffer = await file.arrayBuffer();
    const workbook = XLSX.read(arrayBuffer, {
        type: 'array',
        cellDates: true,
        cellNF: false,
        cellText: false
    });

    const sourceFile: SourceFile = {
        id: `source_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
        fileName: file.name,
        fileType: 'xlsx',
        uploadedAt: new Date(),
        sheetCount: workbook.SheetNames.length
    };

    const workbookMetadata: WorkbookMetadata = {
        originalFileName: file.name,
        parseVersion: '1.0.0',
        importedAt: new Date(),
        sheetSnapshots: workbook.SheetNames.map(name => ({
            sheetName: name,
            rowCount: 0, // Will be updated
            columnCount: 0
        }))
    };
    sourceFile.rawWorkbookMetadata = workbookMetadata;

    const sheets: EstimateSheet[] = [];
    let globalRowIndex = 0;
    const validationFlags: ValidationFlag[] = [];

    for (let sheetIndex = 0; sheetIndex < workbook.SheetNames.length; sheetIndex++) {
        const sheetName = workbook.SheetNames[sheetIndex];
        const worksheet = workbook.Sheets[sheetName];

        const jsonData = XLSX.utils.sheet_to_json(worksheet, {
            header: 1,
            defval: null,
            blankrows: false
        }) as any[][];

        if (jsonData.length === 0) continue;

        // Smart header row detection with scoring
        let headerRowIndex = -1;
        let headers: string[] = [];
        let bestHeaderScore = -1;

        // Analyze first 10 rows as potential headers
        const maxRowsToCheck = Math.min(jsonData.length, 10);

        for (let i = 0; i < maxRowsToCheck; i++) {
            const row = jsonData[i];
            if (!row || !row.some(cell => cell != null && String(cell).trim() !== '')) {
                continue; // Skip empty rows
            }

            const candidateHeaders = row.map(cell => String(cell || '').trim());
            const score = scoreHeaderRow(candidateHeaders);

            if (score > bestHeaderScore) {
                bestHeaderScore = score;
                headers = candidateHeaders;
                headerRowIndex = i;
            }
        }

        // Fallback: if no good header found, use first non-empty row
        if (headerRowIndex === -1) {
            for (let i = 0; i < Math.min(jsonData.length, 5); i++) {
                const row = jsonData[i];
                if (row && row.some(cell => cell != null && String(cell).trim() !== '')) {
                    headers = row.map(cell => String(cell || '').trim());
                    headerRowIndex = i;
                    break;
                }
            }
        }

        if (headerRowIndex === -1) continue;

        // Detect column mappings
        const columnMappings = detectColumnMappings(headers);

        // Validate required columns
        const descCol = columnMappings.get('description');
        if (descCol == null) {
            validationFlags.push({
                id: `missing_desc_${sheetName}`,
                sheetId: `sheet_${sheetIndex}`,
                code: 'MISSING_DESCRIPTION_COLUMN',
                category: 'structure',
                severity: 'error',
                message: `Could not detect description column in sheet "${sheetName}"`,
                suggestion: 'Ensure the sheet has a column with description/item names'
            });
        }

        const rows: EstimateRow[] = [];
        const snapshot = workbookMetadata.sheetSnapshots[sheetIndex];
        snapshot.rowCount = jsonData.length - headerRowIndex - 1;
        snapshot.columnCount = headers.length;

        // Process data rows
        for (let rowIndex = headerRowIndex + 1; rowIndex < jsonData.length; rowIndex++) {
            const rawRow = jsonData[rowIndex];
            if (!rawRow || rawRow.every(cell => cell == null || String(cell).trim() === '')) {
                continue; // Skip empty rows
            }

            const rowType = detectRowType(rawRow, columnMappings);

            if (rowType === 'blank') continue;

            const row: EstimateRow = {
                id: `row_${globalRowIndex++}`,
                sheetId: `sheet_${sheetIndex}`,
                rowIndex: rowIndex - headerRowIndex - 1,
                rowType,
                description: '',
                level: 1,
                sortKey: `${rowIndex}`.padStart(6, '0'),
                hierarchyPath: [],
                validationFlags: [],
                isImported: false,
                isAiSuggested: false
            };

            // Extract mapped values
            for (const [field, colIndex] of columnMappings) {
                const cellValue = parseCellValue(rawRow[colIndex]);

                if (cellValue != null) {
                    switch (field) {
                        case 'code':
                            row.code = String(cellValue);
                            break;
                        case 'description':
                            row.description = String(cellValue);
                            break;
                        case 'quantity':
                            row.quantity = typeof cellValue === 'number' ? cellValue : undefined;
                            break;
                        case 'unit':
                            row.unit = String(cellValue);
                            break;
                        case 'unitPrice':
                            row.unitPrice = typeof cellValue === 'number' ? cellValue : undefined;
                            break;
                        case 'lineTotal':
                            row.lineTotal = typeof cellValue === 'number' ? cellValue : undefined;
                            break;
                        case 'formula':
                            row.formula = String(cellValue);
                            break;
                    }
                }
            }

            // Set hierarchy level based on content patterns
            if (row.code) {
                const dotCount = (row.code.match(/\./g) || []).length;
                row.level = Math.max(1, dotCount + 1);
            }

            // Create hierarchy path
            row.hierarchyPath = row.code ? row.code.split('.') : [];

            // Create provenance
            const provenance: RowProvenance = {
                sourceSheetName: sheetName,
                sourceRowNumber: rowIndex + 1,
                originalValues: {}
            };

            // Store original values for all columns
            headers.forEach((header, colIndex) => {
                const value = parseCellValue(rawRow[colIndex]);
                if (value != null) {
                    provenance.originalValues![header] = value;
                }
            });

            row.provenance = provenance;
            row.isImported = true;
            row.confidence = 0.8; // Default confidence for parsed data

            rows.push(row);
        }

        if (rows.length > 0) {
            const sheet: EstimateSheet = {
                id: `sheet_${sheetIndex}`,
                documentId: '', // Will be set later
                name: sheetName,
                role: 'detail', // Default role
                sheetOrder: sheetIndex,
                rowCount: rows.length,
                rows
            };

            sheets.push(sheet);
        }
    }

    // Create document
    const document: EstimateDocument = {
        id: `estimate_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
        projectId,
        title: file.name.replace(/\.(xlsx|xls)$/, ''),
        language: 'is', // Default to Icelandic
        currency: 'ISK',
        sourceFiles: [sourceFile],
        status: 'parsed',
        createdAt: new Date(),
        updatedAt: new Date(),
        sheets,
        mappings: [], // No mappings yet
        validationFlags,
        summaryTotals: [], // Will be calculated
        grandTotal: 0, // Will be calculated
        metadata: {
            projectName: undefined,
            clientName: undefined,
            version: '1.0',
            notes: undefined
        }
    };

    // Set document IDs
    sheets.forEach(sheet => {
        sheet.documentId = document.id;
        sheet.rows.forEach(row => {
            row.sheetId = sheet.id;
        });
    });

    // Calculate summary totals
    calculateSummaryTotals(document);

    return document;
}

export async function parseEstimateCSV(
    file: File,
    projectId?: string
): Promise<EstimateDocument> {
    const text = await file.text();
    const lines = text.split('\n').map(line => line.trim()).filter(line => line);

    if (lines.length === 0) {
        throw new Error('CSV file is empty');
    }

    // Parse CSV - assume first line is headers
    const headers = lines[0].split(',').map(h => h.trim().replace(/^"|"$/g, ''));
    const dataRows = lines.slice(1).map(line =>
        line.split(',').map(cell => cell.trim().replace(/^"|"$/g, ''))
    );

    // Use Excel parser logic but with CSV data
    const sourceFile: SourceFile = {
        id: `source_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
        fileName: file.name,
        fileType: 'csv',
        uploadedAt: new Date(),
        sheetCount: 1
    };

    const columnMappings = detectColumnMappings(headers);
    const validationFlags: ValidationFlag[] = [];

    // Validate required columns
    const descCol = columnMappings.get('description');
    if (descCol == null) {
        validationFlags.push({
            id: 'missing_desc_csv',
            code: 'MISSING_DESCRIPTION_COLUMN',
            category: 'structure',
            severity: 'error',
            message: 'Could not detect description column in CSV',
            suggestion: 'Ensure the CSV has a column with description/item names'
        });
    }

    const rows: EstimateRow[] = [];
    let globalRowIndex = 0;

    for (let rowIndex = 0; rowIndex < dataRows.length; rowIndex++) {
        const rawRow = dataRows[rowIndex];
        if (!rawRow || rawRow.every(cell => !cell)) continue;

        const rowType = detectRowType(rawRow, columnMappings);
        if (rowType === 'blank') continue;

        const row: EstimateRow = {
            id: `row_${globalRowIndex++}`,
            sheetId: 'sheet_0',
            rowIndex,
            rowType,
            description: '',
            level: 1,
            sortKey: `${rowIndex}`.padStart(6, '0'),
            hierarchyPath: [],
            validationFlags: [],
            isImported: false,
            isAiSuggested: false
        };

        // Extract mapped values
        for (const [field, colIndex] of columnMappings) {
            const cellValue = rawRow[colIndex];
            if (cellValue) {
                let qty: number, price: number, total: number;
                switch (field) {
                    case 'code':
                        row.code = cellValue;
                        break;
                    case 'description':
                        row.description = cellValue;
                        break;
                    case 'quantity':
                        qty = parseFloat(cellValue);
                        row.quantity = isNaN(qty) ? undefined : qty;
                        break;
                    case 'unit':
                        row.unit = cellValue;
                        break;
                    case 'unitPrice':
                        price = parseFloat(cellValue);
                        row.unitPrice = isNaN(price) ? undefined : price;
                        break;
                    case 'lineTotal':
                        total = parseFloat(cellValue);
                        row.lineTotal = isNaN(total) ? undefined : total;
                        break;
                    case 'formula':
                        row.formula = cellValue;
                        break;
                }
            }
        }

        row.isImported = true;
        row.confidence = 0.7; // Slightly lower confidence for CSV
        rows.push(row);
    }

    const sheet: EstimateSheet = {
        id: 'sheet_0',
        documentId: '', // Will be set later
        name: 'CSV Data',
        role: 'detail',
        sheetOrder: 0,
        rowCount: rows.length,
        rows
    };

    const document: EstimateDocument = {
        id: `estimate_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
        projectId,
        title: file.name.replace(/\.csv$/, ''),
        language: 'is',
        currency: 'ISK',
        sourceFiles: [sourceFile],
        status: 'parsed',
        createdAt: new Date(),
        updatedAt: new Date(),
        sheets: [sheet],
        mappings: [],
        validationFlags,
        summaryTotals: [],
        grandTotal: 0,
        metadata: {
            projectName: undefined,
            clientName: undefined,
            version: '1.0',
            notes: undefined
        }
    };

    sheet.documentId = document.id;
    calculateSummaryTotals(document);

    return document;
}

function calculateSummaryTotals(document: EstimateDocument): void {
    // Simple calculation - sum all line totals
    let grandTotal = 0;
    const totalsByCode = new Map<string, number>();

    for (const sheet of document.sheets) {
        for (const row of sheet.rows) {
            if (row.lineTotal && row.rowType === 'item') {
                grandTotal += row.lineTotal;

                // Group by code prefix for summary
                if (row.code) {
                    const prefix = row.code.split('.')[0];
                    totalsByCode.set(prefix, (totalsByCode.get(prefix) || 0) + row.lineTotal);
                }
            }
        }
    }

    document.grandTotal = grandTotal;
    document.summaryTotals = Array.from(totalsByCode.entries()).map(([code, total]) => ({
        code,
        label: `Section ${code}`,
        total,
        rowCount: 0 // Could be calculated if needed
    }));
}
