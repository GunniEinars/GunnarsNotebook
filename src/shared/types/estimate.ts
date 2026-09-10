/**
 * Kostnaðaráætlun (Cost Estimate) Type Definitions
 * 
 * Canonical normalized estimate model for Icelandic construction cost schedules.
 * 
 * Design Principles:
 * - Use workbook for ingestion, normalize immediately - never use raw worksheet as app state
 * - Excel = first-class path, CSV = fallback
 * - AI is non-authoritative - user approval required before final export
 */

// ===========================================
// CORE ENUM TYPES
// ===========================================

export type EstimateStatus = 'imported' | 'parsed' | 'mapped' | 'reviewed' | 'final';

export type RowType =
    | 'title'
    | 'header'
    | 'chapter'
    | 'section'
    | 'subsection'
    | 'group'
    | 'item'
    | 'subtotal'
    | 'grand_total'
    | 'note'
    | 'blank';

export type SheetRole = 'summary' | 'detail' | 'unknown';

export type MappingType = 'exact' | 'ai_suggested' | 'manual' | 'unmapped';

export type ExportMode = 'normalized_export' | 'template_filled_export';

// ===========================================
// VALIDATION FLAG WITH CATEGORIES
// ===========================================

export interface ValidationFlag {
    id: string;
    rowId?: string;
    sheetId?: string;
    code: string;
    category: 'structure' | 'mapping' | 'pricing' | 'formula' | 'scope' | 'data_quality';
    severity: 'warning' | 'error';
    message: string;
    suggestion?: string;
}

// ===========================================
// SOURCE FILE (PROVENANCE)
// ===========================================

export interface SourceFile {
    id: string;
    fileName: string;
    fileType: 'xlsx' | 'xls' | 'csv' | 'pdf';
    uploadedAt: Date;
    sheetCount: number;
    rawWorkbookMetadata?: WorkbookMetadata;
}

export interface WorkbookMetadata {
    originalFileName: string;
    parseVersion: string;
    importedAt: Date;
    sheetSnapshots: SheetSnapshot[];
}

export interface SheetSnapshot {
    sheetName: string;
    rowCount: number;
    columnCount: number;
}

// ===========================================
// DOCUMENT (WITH HYDRATED NESTED RELATIONS)
// ===========================================

export interface EstimateDocument {
    id: string;
    projectId?: string;
    title: string;
    language: 'is' | 'en';
    currency: 'ISK';
    sourceFiles: SourceFile[];
    templateId?: string;
    status: EstimateStatus;
    createdAt: Date;
    updatedAt: Date;

    // Hydrated relations (populated after parsing)
    sheets: EstimateSheet[];
    mappings: EstimateMapping[];
    validationFlags: ValidationFlag[];

    // Summary data
    summaryTotals: SectionTotal[];
    grandTotal?: number;
    metadata: DocumentMetadata;
}

export interface SectionTotal {
    code: string;
    label: string;
    total: number;
    rowCount: number;
}

/**
 * The building-cost index a set of unit rates is quoted at.
 *
 * Every real kostnaðaráætlun carries this — the M-Hús Safnblað stamps
 * "Vísitala: 129,5 / Dags: Ágúst 2026" — because a rate without the index it was
 * priced at cannot be compared to anything or brought forward to today. Nothing
 * in the app modelled it, so "uppfært 2026" meant producing a whole new
 * spreadsheet by hand instead of a computed, auditable operation.
 *
 * `value` is the index itself (129.5), NOT a percentage and NOT a multiplier.
 */
export interface PriceIndexStamp {
    /** The index number, e.g. 129.5. Always > 0. */
    value: number;
    /** Which index — byggingarvísitala, launavísitala, … Free text; nothing branches on it. */
    label?: string;
    /** ISO date (YYYY-MM-DD) the index applies to. Used for staleness, never for display maths. */
    date?: string;
    /** Where the number came from, e.g. "Hagstofa Íslands". Provenance for a contractual figure. */
    source?: string;
}

export interface DocumentMetadata {
    projectName?: string;
    clientName?: string;
    version?: string;
    notes?: string;

    /** The index these rates are quoted at. See `lib/costEstimate/priceIndex.ts`. */
    priceIndex?: PriceIndexStamp;
    /**
     * If this document was produced by re-indexing another, what it came from.
     * Kept so an uplift is auditable after the fact — a total that moved 0.62%
     * with no record of why is indistinguishable from a scope change.
     */
    priceIndexHistory?: Array<{
        from: PriceIndexStamp;
        to: PriceIndexStamp;
        factor: number;
        appliedAt: number;
        appliedBy?: string;
    }>;
}

// ===========================================
// SHEET WITH ROWS
// ===========================================

export interface EstimateSheet {
    id: string;
    documentId: string;
    name: string;
    role: SheetRole;
    sheetOrder: number;
    rowCount: number;

    // Hydrated - rows belong to sheet
    rows: EstimateRow[];
}

// ===========================================
// ROW WITH PROVENANCE AND HIERARCHY
// ===========================================

export interface EstimateRow {
    id: string;
    sheetId: string;
    rowIndex: number;
    rowType: RowType;

    // Core data
    code?: string;
    description: string;
    quantity?: number;
    unit?: string;
    unitPrice?: number;
    lineTotal?: number;
    formula?: string;
    notes?: string;

    // Hierarchy (structural)
    level: number;
    parentCode?: string;
    sortKey: string;
    parentRowId?: string;
    hierarchyPath: string[];
    children?: string[]; // Only in hydrated view

    // Provenance tracking (CRITICAL)
    isImported: boolean;
    isAiSuggested: boolean;
    provenance?: RowProvenance;
    confidence?: number;
    validationFlags: ValidationFlag[];
}

export interface RowProvenance {
    sourceSheetName?: string;
    sourceRowNumber?: number;
    sourceCellRefs?: {
        code?: string;
        description?: string;
        quantity?: string;
        unit?: string;
        unitPrice?: string;
        lineTotal?: string;
    };
    originalValues?: Record<string, string | number | null>;
}

// ===========================================
// TEMPLATE DEFINITION
// ===========================================

export interface TemplateDefinition {
    id: string;
    name: string;
    version: string;
    discipline: string;
    sheetDefinitions: SheetDefinition[];
    columnMappings: ColumnMapping[];
    rowPatternRules: RowPatternRule[];
    totalRules: TotalRule[];
}

export interface SheetDefinition {
    name: string;
    role: SheetRole;
    expectedColumns: ColumnDefinition[];
}

export interface ColumnDefinition {
    key: string;
    headerPatterns: string[];
    dataType: 'string' | 'number' | 'currency' | 'code';
}

export interface ColumnMapping {
    sourceColumn: string;
    targetField: keyof EstimateRow;
    transformer?: string;
}

export interface RowPatternRule {
    pattern: string;
    rowType: RowType;
    level: number;
}

export interface TotalRule {
    type: 'subtotal' | 'grand_total';
    codePattern: string;
    formula: string;
}

// ===========================================
// MAPPING
// ===========================================

export interface EstimateMapping {
    id: string;
    documentId: string;
    sourceRowId: string;
    targetTemplateNodeId: string;
    mappingType: MappingType;
    confidence: number;
    explanation: string;
    status: 'pending' | 'approved' | 'rejected';
}

// ===========================================
// HYDRATED VIEW (FOR UI)
// ===========================================

/**
 * HydratedEstimateDocument is the canonical view model for UI.
 * All nested relations are fully populated.
 */
export interface HydratedEstimateDocument extends EstimateDocument {
    sheets: (EstimateSheet & { rows: EstimateRow[] })[];
}

// ===========================================
// EXPORT OPTIONS
// ===========================================

export interface ExportOptions {
    mode: ExportMode;
    templateId?: string;
    includeSummarySheet: boolean;
    preserveFormulas: boolean;
    formatting: 'standard' | 'compact';
    sheetNames: string[];
}

// ===========================================
// PARSER TYPES
// ===========================================

export interface ParsedCell {
    value: string | number | null;
    formula?: string;
    cellRef?: string;
}

export interface ParsedRow {
    rowIndex: number;
    cells: ParsedCell[];
}

export interface ParsedSheet {
    name: string;
    rows: ParsedRow[];
    mergedCells: string[];
}

// ===========================================
// AI CONTEXT TYPES
// ===========================================

export interface EstimateAIContext {
    documentType: 'kostnadaraetlun';
    currency: 'ISK';
    sheets: AISheetSummary[];
    totals: SectionTotal[];
    warnings: ValidationFlag[];
    unmappedRows: EstimateRow[];
}

export interface AISheetSummary {
    name: string;
    role: SheetRole;
    sections: AISectionSummary[];
    grandTotal?: number;
    rowCount: number;
}

export interface AISectionSummary {
    label: string;
    code: string;
    total: number;
    rowCount: number;
}

// ===========================================
// UI STATE TYPES
// ===========================================

export type EstimateStep = 'import' | 'parse' | 'map' | 'compare' | 'export';

export interface EstimateUIState {
    // Current document
    document: EstimateDocument | null;

    // Workflow state
    activeStep: EstimateStep;
    selectedSheetId: string | null;

    // Processing state
    isProcessing: boolean;
    isParsing: boolean;
    isAnalyzing: boolean;

    // Mappings
    mappings: EstimateMapping[];

    // UI preferences
    expandedRows: Set<string>;
    selectedRowId: string | null;

    // Actions
    setDocument: (doc: EstimateDocument | null) => void;
    setActiveStep: (step: EstimateStep) => void;
    selectSheet: (sheetId: string | null) => void;
    toggleRow: (rowId: string) => void;
    selectRow: (rowId: string | null) => void;
    approveMapping: (mappingId: string) => void;
    rejectMapping: (mappingId: string) => void;
    reset: () => void;
}
