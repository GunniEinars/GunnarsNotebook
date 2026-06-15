# Construction Super Manager - Implementation Roadmap

**GunnarsNotebook - AI-Powered Construction Project Management**

---

## Executive Summary

Transform GunnarsNotebook into an AI-driven construction project management powerhouse. The system will serve as a "know-it-all" assistant that helps project managers track time, costs, decisions, and risks while automatically generating insights and reports.

### Core Philosophy
- **Time-First Planning** - Managers plan in hours per worker, costs are derived
- **AI-Driven Insights** - Every feature surfaces intelligent recommendations
- **Export-Ready** - All data can be exported for meetings and stakeholder review
- **Local-First** - Works offline with full AI capabilities

---

## Phase 1: Foundation Enhancements

### 1.1 Dashboard Filter System
**Priority: CRITICAL** | **Effort: 2-3 days**

Add a filter menu above the AI insights section on the Dashboard page.

**Features:**
- Project selector (dropdown)
- Date range picker (this week, this month, this quarter, custom)
- Worker/Team filter
- Task status filter (all, pending, in-progress, completed, overdue)
- Risk level filter

**Location:** `src/renderer/pages/Dashboard.tsx`

**Component Structure:**
```
DashboardFilters/
├── ProjectSelect.tsx
├── DateRangePicker.tsx
├── WorkerFilter.tsx
├── StatusFilter.tsx
└── FilterBar.tsx (container)
```

**AI Integration:**
- Filters affect AI context for insights
- AI receives filtered data: "Based on the selected project X and date range Y..."
- Insights update dynamically when filters change

---

### 1.2 Time Tracking System
**Priority: CRITICAL** | **Effort: 3-4 days**

Implement hour-based planning and tracking.

**Data Model:**
```typescript
interface TimeBudget {
  id: string;
  projectId: string;
  taskId?: string;
  workerRole: string; // "Carpenter", "Electrician", "Project Manager"
  plannedHours: number;
  usedHours: number;
  remainingHours: number;
  hourlyRate: number; // Cost input (project-specific)
  date: string;
  notes?: string;
}

interface ProjectCostSettings {
  projectId: string;
  currency: string; // ISK, EUR, USD
  overheadMultiplier: number; // 1.3 = 30% overhead
  defaultRates: Map<string, number>; // Role -> Hourly rate
}
```

**Database Schema:**
```sql
CREATE TABLE time_budgets (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    task_id TEXT,
    worker_role TEXT NOT NULL,
    planned_hours REAL NOT NULL,
    used_hours REAL DEFAULT 0,
    hourly_rate REAL NOT NULL,
    date TEXT NOT NULL,
    notes TEXT,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (project_id) REFERENCES projects(id)
);

CREATE TABLE project_cost_settings (
    project_id TEXT PRIMARY KEY,
    currency TEXT DEFAULT 'ISK',
    overhead_multiplier REAL DEFAULT 1.0,
    default_rates TEXT, -- JSON: {"Carpenter": 15000, "Electrician": 18000}
    FOREIGN KEY (project_id) REFERENCES projects(id)
);
```

**UI Components:**
- Time Entry Form (log hours worked)
- Time Budget View (planned vs. used)
- Hours Remaining Dashboard Widget

**AI Prompts:**
```typescript
TIME_ANALYSIS_IS: `
  Greindu tímanotkunina fyrir verkefnið.
  - Hversu marga tíma höfum við notað?
  - Hversu marga tíma eru eftir?
  - Erum við á réttri braut?
  - Hvar eru mestu frávikin?
`,
```

---

### 1.3 Export System
**Priority: HIGH** | **Effort: 2-3 days**

Enable export of filtered data and AI insights.

**Export Formats:**
- **PDF** - Formatted reports with charts
- **Excel** - Raw data with multiple sheets
- **Google Sheets** - Direct export via API

**Exportable Content:**
- AI Insights (filtered)
- Time tracking summary
- Task status report
- Decision log
- Risk register
- Meeting summaries

**Implementation:**
```typescript
interface ExportOptions {
  format: 'pdf' | 'excel' | 'google-sheets';
  filters: DashboardFilters;
  sections: ExportSection[];
  includeAIInsights: boolean;
  dateRange: DateRange;
}

type ExportSection = 
  | 'time-summary'
  | 'task-status'
  | 'decisions'
  | 'risks'
  | 'meeting-notes'
  | 'ai-insights';
```

**Libraries:**
- PDF: `jspdf` + `html2canvas` (already installed)
- Excel: `xlsx` (already installed)
- Google Sheets: Google API (needs setup)

---

### 1.4 Task Dependencies
**Priority: HIGH** | **Effort: 2-3 days**

Link tasks with predecessor/successor relationships.

**Data Model:**
```typescript
interface TaskDependency {
  id: string;
  predecessorId: string;
  successorId: string;
  type: 'FS' | 'SS' | 'FF' | 'SF'; // Finish-Start, Start-Start, etc.
  lag: number; // Days offset
}

// Add to Task interface
interface Task {
  // ... existing fields
  dependencies: TaskDependency[];
  criticalPath: boolean;
  float: number; // Days of slack
}
```

**Database Schema:**
```sql
CREATE TABLE task_dependencies (
    id TEXT PRIMARY KEY,
    predecessor_id TEXT NOT NULL,
    successor_id TEXT NOT NULL,
    dependency_type TEXT DEFAULT 'FS',
    lag_days INTEGER DEFAULT 0,
    FOREIGN KEY (predecessor_id) REFERENCES tasks(id),
    FOREIGN KEY (successor_id) REFERENCES tasks(id)
);

ALTER TABLE tasks ADD COLUMN is_critical BOOLEAN DEFAULT FALSE;
ALTER TABLE tasks ADD COLUMN float_days INTEGER DEFAULT 0;
```

---

## Phase 2: Construction-Specific Features

### 2.1 Gantt Chart View
**Priority: HIGH** | **Effort: 4-5 days**

Visual timeline with dependencies and critical path.

**Features:**
- Drag-and-drop task scheduling
- Dependency lines between tasks
- Critical path highlighting (red)
- Progress bars (% complete)
- Milestones (diamond markers)
- Today line
- Zoom levels (day, week, month)

**Library:** `framer-motion` + custom SVG (already have Framer Motion)

**Component:**
```
GanttChart/
├── GanttContainer.tsx
├── GanttRow.tsx
├── GanttBar.tsx
├── DependencyLine.tsx
├── MilestoneMarker.tsx
├── GanttHeader.tsx
└── GanttToolbar.tsx
```

---

### 2.2 Cost Tracking & Analysis
**Priority: HIGH** | **Effort: 3-4 days**

Track costs derived from time entries.

**Features:**
- Cost by phase/trade
- Budget vs. actual comparison
- Cost forecasting
- Variance analysis

**Calculations:**
```typescript
// Cost calculation (behind the scenes)
calculateCost(hours: number, rate: number, overhead: number): number {
  return hours * rate * overhead;
}

// Variance analysis
analyzeVariance(planned: number, actual: number): VarianceResult {
  const variance = actual - planned;
  const percentVariance = (variance / planned) * 100;
  return { variance, percentVariance, status: variance > 0 ? 'over' : 'under' };
}
```

**AI Prompts:**
```typescript
COST_ANALYSIS_IS: `
  Greindu kostnaðarstöðuna.
  - Samanburður á áætluðum og raunkostnaði
  - Hvar eru mestar frávik?
  - Hver er spá fyrir lokakostnað?
  - Tillögur að leiðum til að lágmarka kostnað
`,
```

---

### 2.3 RFI (Request for Information) Tracker
**Priority: MEDIUM** | **Effort: 2-3 days**

Track RFIs that affect schedule and cost.

**Data Model:**
```typescript
interface RFI {
  id: string;
  projectId: string;
  number: string; // RFI-001, RFI-002
  subject: string;
  question: string;
  answer?: string;
  requestedBy: string;
  assignedTo: string;
  status: 'open' | 'answered' | 'closed';
  priority: 'low' | 'medium' | 'high' | 'critical';
  dueDate: string;
  responseDate?: string;
  scheduleImpact: number; // Days
  costImpact: number; // Currency
  attachments: string[];
}
```

**Database Schema:**
```sql
CREATE TABLE rfis (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    number TEXT NOT NULL,
    subject TEXT NOT NULL,
    question TEXT NOT NULL,
    answer TEXT,
    requested_by TEXT NOT NULL,
    assigned_to TEXT NOT NULL,
    status TEXT DEFAULT 'open',
    priority TEXT DEFAULT 'medium',
    due_date TEXT NOT NULL,
    response_date TEXT,
    schedule_impact INTEGER DEFAULT 0,
    cost_impact REAL DEFAULT 0,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (project_id) REFERENCES projects(id)
);
```

---

### 2.4 Photo Documentation
**Priority: MEDIUM** | **Effort: 3-4 days**

Site photos with AI analysis.

**Features:**
- Photo upload with EXIF data extraction
- Automatic date/location tagging
- Link to project/task
- AI analysis via OCR or vision model
- Progress verification

**Data Model:**
```typescript
interface SitePhoto {
  id: string;
  projectId: string;
  taskId?: string;
  filePath: string;
  thumbnailPath: string;
  takenAt: string; // From EXIF
  location?: { lat: number; lng: number; }; // From EXIF
  uploadedBy: string;
  tags: string[];
  aiAnalysis?: string; // OCR or vision analysis
  notes?: string;
}
```

---

## Phase 3: Advanced AI Features

### 3.1 Schedule Risk Analysis
**Priority: MEDIUM** | **Effort: 2-3 days**

AI identifies schedule risks and suggests mitigation.

**Analysis:**
- Critical path analysis
- Float calculation
- Risk scoring for each task
- Weather-sensitive task identification
- Resource conflict detection

**AI Prompts:**
```typescript
SCHEDULE_RISK_IS: `
  Greindu áætlunina og finndu áhættuþætti.
  - Hver er gagnslaustíðin?
  - Hverjar verkefnin eru á áhættusvæði?
  - Hverju má við gera til að draga úr áhættu?
  - Hver er líklegur lokadagur ef allt gengur sem skyldi?
`,
```

---

### 3.2 Cost Forecasting
**Priority: MEDIUM** | **Effort: 2-3 days**

Predict cost overruns before they happen.

**Analysis:**
- Burn rate calculation
- EAC (Estimate at Completion)
- ETC (Estimate to Complete)
- Trend analysis

**AI Prompts:**
```typescript
COST_FORECAST_IS: `
  Spá fyrir um kostnað út frá núverandi gögnum.
  - Hver er núverandi brunahraði?
  - Hver mun vera heildarkostnaður ef við höldum þessum hraða?
  - Hvar getum við sparað?
`,
```

---

### 3.3 Auto-Generated Reports
**Priority: HIGH** | **Effort: 3-4 days**

Generate client-ready reports automatically.

**Report Types:**
- Weekly Progress Report
- Monthly Summary
- Cost Report
- Schedule Status
- Risk Report

**Template:**
```typescript
interface ReportTemplate {
  type: 'weekly' | 'monthly' | 'cost' | 'schedule' | 'risk';
  sections: ReportSection[];
  branding: {
    logo: string;
    companyName: string;
    colors: { primary: string; secondary: string; };
  };
  language: 'is' | 'en';
}
```

---

### 3.4 Safety Insights
**Priority: MEDIUM** | **Effort: 2-3 days**

Analyze meeting notes and incidents for safety trends.

**Analysis:**
- Extract safety mentions from meeting notes
- Track incident patterns
- Generate safety recommendations

**AI Prompts:**
```typescript
SAFETY_ANALYSIS_IS: `
  Greindu öryggisþætti úr fundargerðum.
  - Hverjar eru algengustu öryggisáhyggjur?
  - Eru til endurteknar áhættur?
  - Hvaða ráðstafanir eru nauðsynlegar?
`,
```

---

## Database Migration Plan

### Migration 1: Time Tracking
```sql
-- Run in order
CREATE TABLE time_budgets (...);
CREATE TABLE project_cost_settings (...);
```

### Migration 2: Task Dependencies
```sql
CREATE TABLE task_dependencies (...);
ALTER TABLE tasks ADD COLUMN is_critical BOOLEAN DEFAULT FALSE;
ALTER TABLE tasks ADD COLUMN float_days INTEGER DEFAULT 0;
```

### Migration 3: RFI System
```sql
CREATE TABLE rfis (...);
```

### Migration 4: Photo Documentation
```sql
CREATE TABLE site_photos (...);
```

---

## UI/UX Design Principles

Following MINIMAX.md "Intentional Minimalism":

1. **Dashboard Filters** - Clean, collapsible filter bar above AI insights
2. **Time Entry** - Quick-entry form, minimal clicks
3. **Gantt Chart** - Full-width, intuitive drag-and-drop
4. **Reports** - One-click generation, preview before export
5. **Mobile-Responsive** - All new features work on tablet

---

## Implementation Order

### Week 1-2: Phase 1
1. Dashboard Filter System
2. Time Tracking System
3. Export System
4. Task Dependencies

### Week 3-4: Phase 2
5. Gantt Chart View
6. Cost Tracking & Analysis
7. RFI Tracker
8. Photo Documentation

### Week 5-6: Phase 3
9. Schedule Risk Analysis
10. Cost Forecasting
11. Auto-Generated Reports
12. Safety Insights

---

## Success Metrics

| Feature | Metric | Target |
|---------|--------|--------|
| Dashboard Filters | Filter usage rate | 80% of sessions |
| Time Tracking | Daily entries per project | 5+ entries |
| Export | Exports per week | 10+ reports |
| Gantt Chart | User engagement | 3+ views/day |
| AI Insights | Actionable rate | 70% marked useful |

---

## Next Steps

1. **Review this plan** - Confirm priorities and timeline
2. **Create feature branches** - One branch per major feature
3. **Start with Dashboard Filters** - Highest impact, lowest effort
4. **Iterate with user feedback** - Test each phase before moving to next

---

## File Structure for New Features

```
src/
├── renderer/
│   ├── components/
│   │   ├── dashboard/
│   │   │   ├── FilterBar.tsx
│   │   │   ├── ProjectSelect.tsx
│   │   │   ├── DateRangePicker.tsx
│   │   │   └── ExportButton.tsx
│   │   ├── time/
│   │   │   ├── TimeEntryForm.tsx
│   │   │   ├── TimeBudgetView.tsx
│   │   │   └── HoursWidget.tsx
│   │   ├── gantt/
│   │   │   ├── GanttChart.tsx
│   │   │   ├── GanttRow.tsx
│   │   │   └── GanttToolbar.tsx
│   │   ├── rfi/
│   │   │   ├── RFIList.tsx
│   │   │   ├── RFIForm.tsx
│   │   │   └── RFIDetail.tsx
│   │   └── reports/
│   │       ├── ReportGenerator.tsx
│   │       ├── ReportPreview.tsx
│   │       └── ExportDialog.tsx
│   ├── lib/
│   │   ├── timeTracking.ts
│   │   ├── costAnalysis.ts
│   │   ├── scheduleAnalysis.ts
│   │   ├── rfiManager.ts
│   │   └── reportGenerator.ts
│   └── pages/
│       ├── TimeTracking.tsx
│       ├── GanttView.tsx
│       └── Reports.tsx
├── shared/
│   └── types/
│       ├── time.ts
│       ├── rfi.ts
│       └── report.ts
└── tauri/
    └── src/
        ├── commands/
        │   ├── time_commands.rs
        │   ├── rfi_commands.rs
        │   └── report_commands.rs
        └── migrations/
            ├── 001_time_tracking.sql
            ├── 002_task_dependencies.sql
            ├── 003_rfi.sql
            └── 004_photos.sql
```
