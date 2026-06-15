# Kostnaðaráætlun (Cost Estimate) Implementation Plan

## ARCHITECTURAL PRINCIPLE (CRITICAL)

> Build the feature around a canonical normalized estimate model, with raw workbook import preserved as provenance, and never let the AI operate directly on raw spreadsheet files as its only input.

---

## Overview

This document outlines the complete implementation plan for adding a dedicated Cost Estimate (Kostnaðaráætlun) feature to Gunnars Notebook. The feature enables importing Excel/CSV cost estimate templates, parsing Icelandic construction cost schedules, AI-assisted analysis and mapping, and exporting finalized estimates.

---

## Phase 1: Core Infrastructure (Priority)

### 1.1 Data Models (Types) - ENHANCED VERSION

> **IMPORTANT:** These types must support hydration (nested relations) and provenance tracking.

Create type definitions in `src/renderer/lib/types/estimate.ts`:

```typescript
// ===========================================
// CORE ENUM TYPES
// ===========================================

export type EstimateStatus = 'imported' | 'parsed' | 'mapped' | 'reviewed' | 'final';
export type RowType = 'title' | 'header' | 'chapter' | 'section' | 'subsection' | 'group' | 'item' | 'subtotal' | 'grand_total' | 'note' | 'blank';
export type SheetRole = 'summary' | 'detail' | 'unknown';
export type MappingType = 'exact' | 'ai_suggested' | 'manual' | 'unmapped';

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
  metadata: DocumentMetadata;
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
// SECTION TOTAL
// ===========================================

export interface SectionTotal {
  code: string;
  label: string;
  total: number;
  rowCount: number;
}

export interface DocumentMetadata {
  projectName?: string;
  clientName?: string;
  version?: string;
  notes?: string;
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
  // validationFlags and mappings already in EstimateDocument
}

// ===========================================
// EXPORT MODES
// ===========================================

export type ExportMode = 'normalized_export' | 'template_filled_export';

export interface ExportOptions {
  mode: ExportMode;
  templateId?: string;
  includeSummarySheet: boolean;
  preserveFormulas: boolean;
  formatting: 'standard' | 'compact';
  sheetNames: string[];
}
```

### Design Principles

1. **Use workbook for ingestion, then normalize immediately** - Never use raw worksheet as application state
2. **Excel = first-class path, CSV = fallback** - CSV has no formulas, no summary/detail relation, may require manual mapping
3. **AI is non-authoritative** - AI may classify, summarize, and suggest but may NOT silently overwrite imported values. All AI-created rows/mappings must carry provenance + confidence. User approval required before final export.
4. **Hydrated model for UI, normalized for storage** - Database stores normalized relations; UI consumes hydrated view
  code: string;
  severity: 'warning' | 'error';
  message: string;
}
```

### 1.2 Excel Parser Service

Create `src/renderer/lib/estimateParser.ts`:

**Responsibilities:**
- Read Excel workbook with multiple sheets
- Preserve formulas and values
- Detect sheet roles (summary vs detail)
- Parse row hierarchy from codes
- Classify row types
- Validate parsed data

**Key Methods:**
```typescript
class EstimateParser {
  async parseWorkbook(file: File): Promise<EstimateDocument>;
  private detectSheetRole(sheet: Sheet): SheetRole;
  private parseRow(row: RawRow, rowIndex: number): EstimateRow;
  private detectRowType(cellA: string, cells: RawRow): RowType;
  private extractHierarchy(codes: string[]): HierarchyPath;
  private validateRows(rows: EstimateRow[]): ValidationFlag[];
}
```

**Parsing Logic:**
1. Load workbook with `xlsx` library
2. For each sheet:
   - Detect if summary or detail (heuristics)
   - Extract column positions from header row
   - Parse rows using column model
   - Build hierarchy from code column
3. Validate row relationships
4. Return normalized document

### 1.3 CSV Parser Service

> **IMPORTANT:** CSV is a fallback path, not first-class.
> - Excel = first-class path with full intelligence
> - CSV = best-effort fallback, may require manual mapping

Create `src/renderer/lib/csvEstimateParser.ts`:

**Responsibilities:**
- Parse CSV with single sheet
- Infer column mapping
- Reconstruct hierarchy if codes present
- Compute derived totals
- Handle flat structure gracefully

**Key Differences from Excel:**
- No formula preservation (compute totals)
- No multi-sheet (single table)
- No merged title/header structure
- Heuristic column detection
- Flat to hierarchical reconstruction
- May require manual mapping

**CSV Import Behavior:**
1. Infer columns from first row
2. Detect likely equivalents for code, description, quantity, unit, unit price, total
3. Classify rows into row types
4. Reconstruct hierarchy if codes exist
5. If no formulas exist, compute derived totals in normalized data
6. Allow mapping into an approved template

### 1.4 Template Engine

Create `src/renderer/lib/estimateTemplateEngine.ts`:

**Responsibilities:**
- Load template definitions
- Match imported data to template structure
- Generate new estimate from normalized model
- Preserve formula relationships

**Template Structure (JSON):**
```typescript
interface TemplateDefinition {
  id: 'icelandic-construction-v1';
  name: 'Icelandic Construction Cost Estimate';
  sheets: [{
    name: 'Safnblað';
    role: 'summary';
    columns: [...];
  }, {
    name: '3. Lagnir';
    role: 'detail';
    columns: [...];
  }];
}
```

---

## Phase 2: UI Components

### 2.1 CostEstimatePage Component

Create `src/renderer/pages/CostEstimate.tsx`:

**Structure:**
```
┌─────────────────────────────────────────────────────────────┐
│  CostEstimatePage                                           │
│  ┌─────────────────────────────────────────────────────┐   │
│  │  Header: Title + Project Link + Status              │   │
│  └─────────────────────────────────────────────────────┘   │
│  ┌──────────────┬──────────────┬──────────────────────┐   │
│  │ Import Panel │ Parse Panel  │ AI Analysis Panel    │   │
│  │ - Upload     │ - Tree View  │ - Summary            │   │
│  │ - File List  │ - Row Types  │ - Validation        │   │
│  │ - Preview    │ - Warnings   │ - Suggestions        │   │
│  └──────────────┴──────────────┴──────────────────────┘   │
│  ┌─────────────────────────────────────────────────────┐   │
│  │  Mapping Panel (Collapsible)                        │   │
│  │  Left: Source | Center: AI | Right: Target          │   │
│  └─────────────────────────────────────────────────────┘   │
│  ┌─────────────────────────────────────────────────────┐   │
│  │  Export Panel                                       │   │
│  │  - Preview | Edit | Generate | Export               │   │
│  └─────────────────────────────────────────────────────┘   │
└─────────────────────────────────────────────────────────────┘
```

**State Management:**
```typescript
interface CostEstimateState {
  document: EstimateDocument | null;
  activeStep: 'import' | 'parse' | 'map' | 'export';
  selectedSheetId: string | null;
  mappings: EstimateMapping[];
  isProcessing: boolean;
}
```

### 2.2 Import Panel Component

Create `src/renderer/components/cost-estimate/ImportPanel.tsx`:

**Features:**
- Drag-and-drop zone for files
- File type validation (.xlsx, .xls, .csv)
- Uploaded file list with remove option
- Sheet preview on selection
- Import mode selector (preserve / normalize / map)

### 2.3 Parse Viewer Component

Create `src/renderer/components/cost-estimate/ParseViewer.tsx`:

**Features:**
- Sheet tab selector
- Hierarchical tree view of rows
- Row type badges (chapter, section, item, etc.)
- Expandable/collapsible sections
- Warning indicators
- Section totals display

### 2.4 AI Analysis Panel Component

Create `src/renderer/components/cost-estimate/AIAnalysisPanel.tsx`:

**Features:**
- AI-generated summary text
- Validation warnings list
- Anomaly highlights
- Suggestion cards with accept/reject
- Confidence indicators

### 2.5 Mapping Interface Component

Create `src/renderer/components/cost-estimate/MappingInterface.tsx`:

**Features:**
- Split view: source (left) / target (right)
- AI mapping suggestions (center)
- Connection lines between mapped items
- Accept/Edit/Reject actions
- Drag-to-remap capability

### 2.6 Export Panel Component

Create `src/renderer/components/cost-estimate/ExportPanel.tsx`:

**Features:**
- Live preview of output
- Editable cells (for adjustments)
- Generate button (creates normalized output)
- Export format selector (Excel/PDF)
- Download / Attach to Project actions

---

## Phase 3: AI Integration

### 3.1 Context Packaging

Create structured payload for AI:

```typescript
function createEstimateContext(document: EstimateDocument): EstimateContext {
  return {
    documentType: 'kostnadaraetlun',
    currency: 'ISK',
    sheets: document.sheets.map(sheet => ({
      name: sheet.name,
      role: sheet.role,
      rowCount: sheet.rowCount,
      rows: sheet.rows.map(row => ({
        rowType: row.rowType,
        code: row.code,
        description: row.description,
        quantity: row.quantity,
        unit: row.unit,
        unitPrice: row.unitPrice,
        lineTotal: row.lineTotal,
        parentPath: row.hierarchyPath,
        notes: row.notes
      }))
    })),
    totals: document.summaryTotals,
    warnings: document.validationFlags,
    unmappedRows: document.mappings.filter(m => m.mappingType === 'unmapped')
  };
}
```

### 3.2 AI Service Extensions

Extend `src/renderer/lib/ollamaService.ts` or create `src/renderer/lib/estimateAiService.ts`:

**Capabilities:**
- Summarize estimate structure
- Validate for anomalies
- Suggest mappings for unmapped rows
- Generate new estimate sections
- Explain row classifications

**Prompt Templates:**
```typescript
const ESTIMATE_SUMMARIZE_PROMPT = `Analyze this Icelandic construction cost estimate...
Sheets: {sheets}
Total: {grandTotal} ISK
Sections: {sections}
Provide a summary in Icelandic.`;

const ESTIMATE_VALIDATE_PROMPT = `Check this estimate for issues...
Rows: {rows}
Validation flags: {flags}
Identify anomalies and suggest fixes.`;

const ESTIMATE_MAP_PROMPT = `Map source rows to target template...
Source: {sourceRows}
Target: {templateStructure}
Suggest mappings with confidence scores.`;
```

---

## Phase 4: Export Functionality

> **IMPORTANT:** Distinguish between two export modes:
> - **normalized_export**: Creates a new workbook from normalized data
> - **template_filled_export**: Writes into a known template structure

### 4.1 Excel Export Service

Create `src/renderer/lib/estimateExportService.ts`:

**Features:**
- Generate workbook from normalized model
- Support both export modes
- Preserve formulas where applicable (normalized mode)
- Create summary sheet from section totals
- Apply Icelandic formatting
- Include metadata sheet

**Output Structure:**
```typescript
interface ExportOptions {
  mode: 'normalized_export' | 'template_filled_export';
  templateId?: string;
  includeSummarySheet: boolean;
  preserveFormulas: boolean;
  formatting: 'standard' | 'compact';
  sheetNames: string[];
}
```

### 4.2 PDF Export

Extend existing PDF generation (using `jspdf` + `xlsx`):

- Convert Excel export to PDF
- Maintain formatting
- Include header/footer

---

## Phase 5: Storage & Persistence

> **NOTE:** For MVP, use JSON columns for flexible data. Add more tables if needed later.

### 5.1 Database Schema

Add to `src-tauri/src/database.rs`:

```sql
-- Main document table with JSON columns for flexible data
CREATE TABLE estimate_documents (
  id TEXT PRIMARY KEY,
  project_id TEXT,
  title TEXT NOT NULL,
  language TEXT DEFAULT 'is',
  currency TEXT DEFAULT 'ISK',
  template_id TEXT,
  status TEXT DEFAULT 'imported',
  
  -- JSON columns for flexible data
  metadata TEXT,           -- DocumentMetadata as JSON
  summary_totals TEXT,     -- SectionTotal[] as JSON
  source_files TEXT,        -- SourceFile[] as JSON
  validation_flags TEXT,    -- ValidationFlag[] as JSON
  
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- Sheets table
CREATE TABLE estimate_sheets (
  id TEXT PRIMARY KEY,
  document_id TEXT NOT NULL,
  name TEXT NOT NULL,
  role TEXT,
  sheet_order INTEGER,
  row_count INTEGER DEFAULT 0,
  FOREIGN KEY (document_id) REFERENCES estimate_documents(id)
);

-- Rows table with provenance fields
CREATE TABLE estimate_rows (
  id TEXT PRIMARY KEY,
  sheet_id TEXT NOT NULL,
  row_index INTEGER,
  row_type TEXT,
  
  -- Core data
  code TEXT,
  description TEXT,
  quantity REAL,
  unit TEXT,
  unit_price REAL,
  line_total REAL,
  formula TEXT,
  notes TEXT,
  
  -- Hierarchy
  level INTEGER,
  parent_code TEXT,
  sort_key TEXT,
  parent_row_id TEXT,
  hierarchy_path TEXT,
  
  -- Provenance
  is_imported INTEGER DEFAULT 1,
  is_ai_suggested INTEGER DEFAULT 0,
  confidence REAL,
  provenance TEXT,         -- RowProvenance as JSON
  
  FOREIGN KEY (sheet_id) REFERENCES estimate_sheets(id)
);

-- Mappings table with status
CREATE TABLE estimate_mappings (
  id TEXT PRIMARY KEY,
  document_id TEXT NOT NULL,
  source_row_id TEXT,
  target_node_id TEXT,
  mapping_type TEXT,
  confidence REAL,
  explanation TEXT,
  status TEXT DEFAULT 'pending',  -- pending, approved, rejected
  FOREIGN KEY (document_id) REFERENCES estimate_documents(id)
);
```

### 5.2 Tauri Commands

Add in `src-tauri/src/commands.rs`:

```rust
#[tauri::command]
async fn save_estimate_document(doc: EstimateDocument) -> Result<String, String>;

#[tauri::command]
async fn load_estimate_document(id: String) -> Result<EstimateDocument, String>;

#[tauri::command]
async fn list_estimate_documents(project_id: Option<String>) -> Result<Vec<EstimateDocument>, String>;

#[tauri::command]
async fn delete_estimate_document(id: String) -> Result<bool, String>;

#[tauri::command]
async fn export_estimate_to_excel(doc_id: String, options: ExportOptions) -> Result<Vec<u8>, String>;
```

---

## Phase 6: Routing & Integration

### 6.1 Add Route

In `src/renderer/App.tsx` or routing config:

```typescript
{
  path: '/cost-estimate',
  element: <CostEstimatePage />
},
{
  path: '/cost-estimate/:id',
  element: <CostEstimatePage />
},
{
  path: '/project/:projectId/cost-estimate',
  element: <CostEstimatePage />
}
```

### 6.2 Project Integration

- Add "Cost Estimate" tab to ProjectDetail page
- Link estimate to project in header
- Show estimates in project document list

---

## IMPLEMENTATION ORDER (SAFER FLOW)

The following order reduces risk by building incrementally and testing each stage:

### Stage 1 — Parsing Foundation (Priority)
1. Create `src/renderer/lib/types/estimate.ts` with enhanced data models
2. Install `xlsx` library (`npm install xlsx file-saver`)
3. Create `estimateParser.ts` with Excel parsing
4. Implement sheet role detection (summary vs detail)
5. Implement row type classification (10 types)
6. Implement hierarchy extraction (level, parentCode, sortKey)
7. Create validation engine
8. Test with sample workbook

### Stage 2 — Read-Only UI
1. Create basic `CostEstimatePage.tsx` layout
2. Add route configuration
3. Create ImportPanel component with drag-drop
4. Implement sheet selector
5. Implement parse tree view
6. Add row type badges
7. Display validation warnings
8. Display totals

### Stage 3 — AI Understanding
1. Create context packaging function
2. Create AI prompt templates for:
   - Summarize estimate structure
   - Validate for anomalies
   - Suggest mappings (read-only, not auto-apply)
3. Display AI summary in AIAnalysisPanel
4. Display validation results
5. Display mapping suggestions only (not auto-execution)

### Stage 4 — Review Workflow
1. Create MappingInterface component
2. Implement approve/reject for suggestions
3. Allow edit of mapped structure
4. Lock summary as derived (not editable)
5. Status flow: imported → parsed → mapped → reviewed → final

### Stage 5 — Export
1. Create `estimateExportService.ts`
2. Implement normalized_export mode
3. Implement template_filled_export mode
4. Create ExportPanel component
5. Add Excel download
6. Add PDF export (after Excel works)

### Stage 6 — Persistence & Integration
1. Add database schema to `src-tauri/src/database.rs`
2. Create Tauri commands for save/load
3. Add route integration
4. Add to ProjectDetail page
5. Handle project linking

---

### Legacy Implementation Order (Reference Only)

> The following 10-step order was the original plan. It is preserved here for reference but should NOT be used. Use the safer 6-stage flow above instead.

#### Step 1: Foundation (Days 1-2)
1. Create `src/renderer/lib/types/estimate.ts` with all data models
2. Add validation utilities
3. Set up Zustand store for estimate state

#### Step 2: Parser (Days 3-5)
1. Install `xlsx` library (`npm install xlsx`)
2. Create `estimateParser.ts` with Excel parsing
3. Implement sheet role detection
4. Implement row type classification
5. Implement hierarchy extraction
6. Create `csvEstimateParser.ts`

#### Step 3: UI Shell (Days 6-8)
1. Create basic `CostEstimatePage.tsx` layout
2. Add route configuration
3. Create ImportPanel component
4. Wire up file upload

#### Step 4: Viewer (Days 9-11)
1. Create ParseViewer component with tree view
2. Implement row type badges
3. Add sheet selector
4. Display validation warnings

#### Step 5: AI Integration (Days 12-14)
1. Create context packaging function
2. Add AI prompt templates
3. Create AIAnalysisPanel component
4. Implement suggestion/reject flow

#### Step 6: Mapping (Days 15-17)
1. Create MappingInterface component
2. Implement template loading
3. Add AI suggestion display
4. Implement accept/edit/reject

#### Step 7: Export (Days 18-20)
1. Create estimateExportService.ts
2. Implement Excel generation with formulas
3. Create ExportPanel component
4. Add PDF export option

#### Step 8: Storage (Days 21-23)
1. Add database schema
2. Create Tauri commands
3. Wire up save/load
4. Add delete functionality

#### Step 9: Integration (Days 24-26)
1. Add to project detail page
2. Handle project linking
3. Test complete flow
4. Fix edge cases

#### Step 10: Polish (Days 27-30)
1. UI refinements
2. Error handling
3. Performance optimization
4. Testing

---

## File Structure Summary

```
src/renderer/
├── lib/
│   ├── types/
│   │   └── estimate.ts          # Data models
│   ├── estimateParser.ts        # Excel parser
│   ├── csvEstimateParser.ts     # CSV parser
│   ├── estimateTemplateEngine.ts # Template matching
│   ├── estimateAiService.ts     # AI integration
│   ├── estimateExportService.ts # Export logic
│   └── estimateStore.ts         # Zustand store
├── components/
│   └── cost-estimate/
│       ├── ImportPanel.tsx
│       ├── ParseViewer.tsx
│       ├── AIAnalysisPanel.tsx
│       ├── MappingInterface.tsx
│       └── ExportPanel.tsx
├── pages/
│   └── CostEstimate.tsx         # Main page

src-tauri/src/
├── commands.rs                   # Add estimate commands
└── database.rs                  # Add schema
```

---

## Dependencies

- `xlsx` - Excel parsing and generation
- `file-saver` - Download handling
- `zustand` - State management (already installed)
- `react-dropzone` - Drag-and-drop (already using)

---

## Success Criteria

1. ✅ User can upload .xlsx/.csv files
2. ✅ System parses and displays structure
3. ✅ Row types correctly classified
4. ✅ AI can analyze and suggest
5. ✅ User can map to template
6. ✅ User can export to Excel/PDF
7. ✅ Document persists to database
8. ✅ Can link to projects

---

## Future Enhancements (Post-MVP)

- PDF import with OCR
- Image-based OCR for catch-up dumps
- Multiple template versions
- Template library management
- Collaborative editing
- Version history