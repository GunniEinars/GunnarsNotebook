# Finance Control & Afurðir Implementation Plan

**Status:** PLANNED (2026-03-16)
**Goal:** Add Finance/Framvinda and Afurðir/Deliverables as first-class project features

---

## Architecture Analysis

### Current Stack
- **Frontend:** React + TypeScript + Tailwind + Zustand
- **Backend:** Tauri (Rust) + SQLite
- **AI:** Ollama (qwen3:4b) + toolExecutor pattern
- **Pages:** Dashboard, Projects, Tasks, Notes, Calendar, CatchUp

### Key Integration Points
1. **ProjectDetail.tsx** - Uses Tabs for navigation (Tasks, Gantt, RFI, Photos, Time, Notes, Events, Knowledge)
2. **toolExecutor.ts** - Executes AI tools via window.electron.invoke()
3. **commands.rs** - Tauri commands expose database operations
4. **Dashboard.tsx** - Widgets with stats from project/task/note queries

---

## Database Schema

### 1. project_finance_rows Table

```sql
CREATE TABLE IF NOT EXISTS project_finance_rows (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    code TEXT,
    name TEXT NOT NULL,
    division TEXT,
    phase TEXT,
    sort_order INTEGER DEFAULT 0,
    budget_hours REAL DEFAULT 0,
    actual_hours REAL DEFAULT 0,
    progress_percent REAL DEFAULT 0,
    owner_user_id TEXT,
    target_date TEXT,
    notes TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
```

**Computed Fields (calculated, not stored):**
- `budget_ratio_percent` = actual_hours / budget_hours * 100
- `earned_hours` = budget_hours * (progress_percent / 100)
- `cpi` = earned_hours / actual_hours (handle division by zero)
- `eac_hours` = budget_hours / cpi
- `variance_hours` = eac_hours - budget_hours
- `remaining_forecast_hours` = eac_hours - actual_hours
- `risk_status` = based on CPI and variance thresholds

### 2. project_deliverables Table

```sql
CREATE TABLE IF NOT EXISTS project_deliverables (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    finance_row_id TEXT REFERENCES project_finance_rows(id) ON DELETE SET NULL,
    code TEXT,
    title TEXT NOT NULL,
    description TEXT,
    type TEXT NOT NULL,
    division TEXT,
    phase TEXT,
    status TEXT DEFAULT 'planned',
    priority TEXT DEFAULT 'medium',
    planned_start TEXT,
    planned_due TEXT,
    actual_completed_at TEXT,
    owner_user_id TEXT,
    planned_hours REAL DEFAULT 0,
    actual_hours REAL DEFAULT 0,
    revision_count INTEGER DEFAULT 0,
    approval_status TEXT DEFAULT 'pending',
    notes TEXT,
    metadata_json TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
```

**Deliverable Types:**
- drawing, drawing_package, report, memo
- model_bim, specification, estimate
- schedule_package, permit_package
- review_response, meeting_output, other

**Status Flow:**
- planned → in_progress → internal_review → external_review
- revision_required → approved → delivered
- cancelled (terminal)

### 3. Link Tables

```sql
-- Deliverable to Task linking
CREATE TABLE IF NOT EXISTS deliverable_tasks (
    id TEXT PRIMARY KEY,
    deliverable_id TEXT NOT NULL REFERENCES project_deliverables(id) ON DELETE CASCADE,
    task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL
);

-- Deliverable to Note linking  
CREATE TABLE IF NOT EXISTS deliverable_notes (
    id TEXT PRIMARY KEY,
    deliverable_id TEXT NOT NULL REFERENCES project_deliverables(id) ON DELETE CASCADE,
    note_id TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL
);

-- Deliverable to Document linking (knowledge_base_documents)
CREATE TABLE IF NOT EXISTS deliverable_documents (
    id TEXT PRIMARY KEY,
    deliverable_id TEXT NOT NULL REFERENCES project_deliverables(id) ON DELETE CASCADE,
    document_id TEXT NOT NULL REFERENCES knowledge_base_documents(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL
);

-- Finance Row to Note linking
CREATE TABLE IF NOT EXISTS finance_row_notes (
    id TEXT PRIMARY KEY,
    finance_row_id TEXT NOT NULL REFERENCES project_finance_rows(id) ON DELETE CASCADE,
    note_id TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL
);
```

---

## Rust Backend Commands

### Finance Row Commands
```
finance_row:create     - Create a new finance row
finance_row:get         - Get single finance row by ID
finance_row:list        - List finance rows for a project
finance_row:update      - Update finance row (recalculates derived fields)
finance_row:delete      - Delete finance row
finance_row:get_summary - Get aggregated project financial summary
```

### Deliverable Commands
```
deliverable:create      - Create new deliverable
deliverable:get         - Get single deliverable by ID
deliverable:list        - List deliverables for a project
deliverable:update      - Update deliverable
deliverable:delete      - Delete deliverable
deliverable:link_task   - Link deliverable to task
deliverable:link_note   - Link deliverable to note
deliverable:link_doc    - Link deliverable to document
deliverable:get_summary - Get aggregated project deliverables summary
```

### Link Commands
```
deliverable:list_linked_tasks   - Get tasks linked to deliverable
deliverable:list_linked_notes   - Get notes linked to deliverable  
deliverable:list_linked_docs    - Get documents linked to deliverable
finance_row:list_linked_deliverables - Get deliverables linked to finance row
```

---

## TypeScript Types (src/shared/types)

```typescript
// Finance Row Types
export interface ProjectFinanceRow {
  id: string;
  projectId: string;
  code?: string;
  name: string;
  division?: string;
  phase?: string;
  sortOrder: number;
  budgetHours: number;
  actualHours: number;
  progressPercent: number;
  ownerUserId?: string;
  targetDate?: string;
  notes?: string;
  createdAt: string;
  updatedAt: string;
}

export interface FinanceRowComputed {
  budgetRatioPercent: number;
  earnedHours: number;
  cpi: number;
  eacHours: number;
  varianceHours: number;
  remainingForecastHours: number;
  riskStatus: 'healthy' | 'warning' | 'critical';
}

export interface FinanceRowSummary {
  totalBudgetHours: number;
  totalActualHours: number;
  weightedProgress: number;
  weightedCpi: number;
  totalEacHours: number;
  totalVarianceHours: number;
  riskRowCount: number;
}

// Deliverable Types
export type DeliverableType = 
  | 'drawing' | 'drawing_package' | 'report' | 'memo'
  | 'model_bim' | 'specification' | 'estimate'
  | 'schedule_package' | 'permit_package'
  | 'review_response' | 'meeting_output' | 'other';

export type DeliverableStatus = 
  | 'planned' | 'in_progress' | 'internal_review' | 'external_review'
  | 'revision_required' | 'approved' | 'delivered' | 'cancelled';

export type DeliverablePriority = 'low' | 'medium' | 'high' | 'critical';
export type ApprovalStatus = 'pending' | 'approved' | 'rejected';

export interface ProjectDeliverable {
  id: string;
  projectId: string;
  financeRowId?: string;
  code?: string;
  title: string;
  description?: string;
  type: DeliverableType;
  division?: string;
  phase?: string;
  status: DeliverableStatus;
  priority: DeliverablePriority;
  plannedStart?: string;
  plannedDue?: string;
  actualCompletedAt?: string;
  ownerUserId?: string;
  plannedHours: number;
  actualHours: number;
  revisionCount: number;
  approvalStatus: ApprovalStatus;
  notes?: string;
  metadataJson?: string;
  createdAt: string;
  updatedAt: string;
}

export interface DeliverableSummary {
  total: number;
  planned: number;
  inProgress: number;
  internalReview: number;
  externalReview: number;
  approved: number;
  delivered: number;
  overdue: number;
  overHours: number;
}
```

---

## Page Implementation

### Finance Page (ProjectDetail Tab)

**Route:** Inside ProjectDetail at `/projects/:id/finance`

**Components:**
- `FinanceSummaryCards` - Top summary (BAC, AC, CPI, EAC, Variance, Risk Count)
- `FinanceRowTable` - Main editable table with all columns
- `FinanceRowDetailDrawer` - Drill-down panel
- `FinanceChart` - Planned vs Actual cumulative chart
- `FinanceRowFilters` - Division, status, over budget filters

**User Flow:**
1. Open project → Finance tab
2. View summary cards
3. Add/edit/delete finance rows
4. Edit BAC, AC, Progress % inline
5. Click row for detail drawer (shows linked deliverables, tasks, notes)
6. Filter by division/status

### Afurðir Page (ProjectDetail Tab)

**Route:** Inside ProjectDetail at `/projects/:id/deliverables`

**Components:**
- `DeliverableSummaryCards` - Top summary (counts by status)
- `DeliverableTable` - Main table with all columns
- `DeliverableDetailPanel` - Full detail view
- `DeliverableFilters` - Division, status, phase, owner, overdue filters
- `DeliverableCreateDialog` - Create new deliverable

**User Flow:**
1. Open project → Afurðir tab
2. View status summary cards
3. Add/edit/delete deliverables
4. Link to finance rows
5. Track status, due dates, hours
6. Drill into detail for linked tasks/notes/docs

---

## Dashboard Widgets

### Financial Health Widget
```
- Total BAC (sum of budget_hours)
- Total AC (sum of actual_hours)  
- Total EAC (sum of computed eac_hours)
- Variance (EAC - BAC)
- Burn status (AC/BAC %)
- Top risk row or division
- Deep link: /projects/:id/finance?filter=risk
```

### Deliverables Health Widget
```
- Total deliverables count
- Delivered / Total ratio
- Overdue count
- Over-hours deliverables count
- Revisions needing attention
- Deep link: /projects/:id/deliverables?filter=overdue
```

### Efficiency/Value Widget
```
- Lowest CPI divisions (< 0.8)
- Divisions > 90% burn with < 70% progress
- Outputs completed this week
- Hours per approved deliverable
```

### Exceptions Widget
```
- Finance rows over BAC
- Finance rows with CPI < 0.8
- Deliverables overdue
- Deliverables over planned hours
- Deliverables with 2+ revisions and no approval
```

---

## AI Assistant Integration

### New Tool Definitions

```typescript
// In toolExecutor.ts - Add tool handlers
'list_finance_rows': (args) => {
  const { project_id } = args;
  return window.electron.invoke('finance_row:list', { projectId: project_id });
},

'get_finance_summary': (args) => {
  const { project_id } = args;
  return window.electron.invoke('finance_row:get_summary', { projectId: project_id });
},

'list_deliverables': (args) => {
  const { project_id, status, division } = args;
  return window.electron.invoke('deliverable:list', { projectId: project_id, status, division });
},

'get_deliverable_summary': (args) => {
  const { project_id } = args;
  return window.electron.invoke('deliverable:get_summary', { projectId: project_id });
},

'create_finance_row': (args) => { ... },
'update_finance_row': (args) => { ... },
'create_deliverable': (args) => { ... },
'update_deliverable': (args) => { ... },
'link_deliverable_to_finance': (args) => { ... },
```

### Context Integration

In `contextCache.ts` or wherever project context is built:

```typescript
// Add finance summary to project context
const financeSummary = await window.electron.invoke('finance_row:get_summary', { projectId });
const deliverableSummary = await window.electron.invoke('deliverable:get_summary', { projectId });

// Condensed summary for context budget
const projectControlSummary = {
  finance: {
    totalBAC: financeSummary.totalBudgetHours,
    totalAC: financeSummary.totalActualHours,
    weightedCPI: financeSummary.weightedCpi,
    riskCount: financeSummary.riskRowCount,
  },
  deliverables: {
    total: deliverableSummary.total,
    delivered: deliverableSummary.delivered,
    overdue: deliverableSummary.overdue,
  }
};
```

### Example Assistant Queries

- "How is Hönnun lagna doing financially?"
- "Show me deliverables linked to the电气 division"
- "Which deliverables are overdue for project X?"
- "What's the CPI for the current project?"
- "Create a new deliverable for the structural package"

---

## Dump Page Integration

### Link Actions

In CatchUp/Dump page, add ability to:
1. Select text → "Link to Finance Row" action
2. Select text → "Link to Deliverable" action
3. Assistant suggests: "This looks like deliverables. Create Afurðir?"

### Data Flow

```
Dump content → Assistant extracts entities
  → User confirms linking
  → Creates finance_row or deliverable if new
  → Links note/document to existing entity
```

---

## Implementation Order

### Phase 1: Data Layer
1. Add tables to database.rs
2. Add commands to commands.rs
3. Add types to src/shared/types

### Phase 2: Finance Page MVP
1. Add tab to ProjectDetail
2. Create FinanceRowTable component
3. Create FinanceSummaryCards
4. Add inline editing for BAC, AC, Progress
5. Add computed field calculations
6. Add detail drawer with linked deliverables

### Phase 3: Afurðir Page MVP
1. Add tab to ProjectDetail
2. Create DeliverableTable component
3. Create DeliverableSummaryCards
4. Add create/edit dialogs
5. Add finance row linkage
6. Add task/note/doc linkage

### Phase 4: Dashboard Integration
1. Add Financial Health widget
2. Add Deliverables Health widget
3. Add Exceptions widget
4. Add deep linking

### Phase 5: AI Integration
1. Add tool handlers to toolExecutor.ts
2. Add to agentController.ts routing
3. Add to context building
4. Test assistant queries

### Phase 6: Dump Integration
1. Add link actions to dump page
2. Test assistant suggestions

### Phase 7: Validation
1. Test formula correctness
2. Test CRUD operations
3. Test dashboard sync
4. Test assistant access
5. Regression test existing features

---

## Safe Math Handling

All formulas must handle edge cases:

```typescript
function safeDivide(a: number, b: number): number {
  if (b === 0 || !Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return a / b;
}

function calculateCPI(earnedHours: number, actualHours: number): number {
  if (actualHours === 0) return 0; // No spend = undefined CPI
  return safeDivide(earnedHours, actualHours);
}

function calculateEAC(budgetHours: number, cpi: number): number {
  if (cpi <= 0) return budgetHours * 1.5; // Conservative estimate
  return safeDivide(budgetHours, cpi);
}

function getRiskStatus(cpi: number, variancePercent: number): 'healthy' | 'warning' | 'critical' {
  if (cpi < 0.7 || variancePercent > 20) return 'critical';
  if (cpi < 0.9 || variancePercent > 10) return 'warning';
  return 'healthy';
}
```

---

## Files to Modify

### New Files
- `src/renderer/pages/Finance.tsx` - Finance page component
- `src/renderer/pages/Deliverables.tsx` - Deliverables page component
- `src/renderer/components/finance/*` - Finance components
- `src/renderer/components/deliverable/*` - Deliverable components

### Modified Files
- `src-tauri/src/database.rs` - Add tables
- `src-tauri/src/commands.rs` - Add CRUD commands
- `src/shared/types/index.ts` - Add types
- `src/renderer/pages/ProjectDetail.tsx` - Add tabs
- `src/renderer/pages/Dashboard.tsx` - Add widgets
- `src/renderer/lib/toolExecutor.ts` - Add tool handlers
- `src/renderer/lib/agentController.ts` - Add routing

---

## Estimated Work Items

1. Database schema + migrations
2. Rust CRUD commands (~10 commands)
3. TypeScript types
4. Finance page (summary cards + table + detail drawer + chart)
5. Deliverables page (summary cards + table + detail panel + filters)
6. ProjectDetail tab integration
7. Dashboard widgets (3-4 widgets)
8. Assistant tools (6-8 tools)
9. Dump page linkage
10. Testing & validation
