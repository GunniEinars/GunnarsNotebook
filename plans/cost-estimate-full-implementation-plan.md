# Cost Estimate (Kostnaðaráætlun) - Comprehensive Implementation Plan

## Executive Summary

This document outlines the complete architectural plan to fix the current CostEstimate implementation issues and properly integrate it into the application as a project-level feature.

## Current Issues Identified

1. **Dark Mode Not Working**: Used manual `isDark` checks instead of Tailwind's `dark:` prefix
2. **Wrong Location**: Currently a top-level page instead of project tab
3. **Not Fully Functional**: Import/parse works but AI mapping is placeholder
4. **Not Linked to Project**: No project association means data isolation

---

## Solution Architecture

### 1. Dark Mode Fix Strategy

**Problem**: Current implementation uses manual `isDark` conditionals.

**Solution**: Replace all manual checks with Tailwind's `dark:` prefix (matching rest of app).

```tsx
// ❌ WRONG (current)
<div className={isDark ? 'bg-gray-800' : 'bg-white'}>

// ✅ CORRECT
<div className="bg-white dark:bg-gray-800">
```

**Files to Update**:
- `src/renderer/pages/CostEstimate.tsx` - Full rewrite
- `src/renderer/components/cost-estimate/ImportPanel.tsx` - Full rewrite
- `src/renderer/components/cost-estimate/ParseViewer.tsx` - May need minor fixes
- `src/renderer/components/cost-estimate/ExportPanel.tsx` - May need minor fixes

---

### 2. Move to Project Tab

**Architecture**: Add as new tab in ProjectDetail page, alongside Finance, Deliverables, etc.

**Why This Makes Sense**:
- Cost estimates are project-specific data
- Already have project context (projectId available)
- Can link to Finance tracker for budget vs actual comparison
- Natural workflow: upload estimate → compare to budget → track variances

**Implementation**:
```tsx
// In ProjectDetail.tsx - Add tab trigger
<TabsTrigger value="costs" className="gap-2">
  <Calculator className="h-4 w-4" />
  Costs
</TabsTrigger>

// Add tab content
<TabsContent value="costs" className="space-y-4">
  <CostEstimatePanel projectId={project.id} projectName={project.name} />
</TabsContent>
```

**New Component**: `CostEstimatePanel` - wrapper that:
- Receives projectId and projectName as props
- Loads existing estimates for this project
- Links new estimates to project in database

---

### 3. Data Model Enhancement

**Current**: EstimateDocument is standalone (no project link)

**Enhanced**:
```typescript
interface EstimateDocument {
  id: string;
  projectId?: string;  // NEW - link to project
  title: string;
  // ... existing fields
}
```

**Database Changes**:
- Add `project_id` column to estimates table (or create new table)
- Store in SQLite via Tauri backend

---

### 4. User Experience Flow

```
Project Detail Page
    ├── Brief (Project overview)
    ├── Tasks (Task management)
    ├── Gantt (Timeline)
    ├── RFI (RFI tracking)
    ├── Photos (Photo documentation)
    ├── Time (Time tracking)
    ├── Notes (Project notes)
    ├── Events (Calendar)
    ├── Knowledge (Linked notebooks)
    ├── Finance (Budget tracking)
    ├── Deliverables (Deliverables)
    ├── Meetings (Meeting intelligence)
    ├── Hand-Over (Handover docs)
    └── Costs (NEW - Cost estimates)
            │
            ├── Import Excel/CSV files
            │       ├── Merge mode (combine files)
            │       └── Compare mode (side-by-side)
            │
            ├── Parse & Validate
            │       ├── View sheet structure
            │       ├── View row hierarchy
            │       └── See validation warnings
            │
            ├── AI Mapping (placeholder - needs implementation)
            │       ├── Suggest category mappings
            │       ├── Validate structure
            │       └── Suggest template alignment
            │
            └── Export
                    ├── Excel format
                    └── CSV format
```

---

### 5. Integration with Notebook (Alternative View)

The user mentioned Notebook integration. Rather than moving the feature entirely, we can add a **"Cost Analysis"** capability to Notebook:

**Option A**: Keep as Project Tab (RECOMMENDED)
- Primary location: Project → Costs tab
- Benefits: Strong project context, budget integration

**Option B**: Add to Notebook
- Secondary access: Notebook → Cost Analysis tool
- Benefits: More flexible file handling, AI-first workflow
- Use case: Quick analysis without project context

**Recommendation**: Do Option A now, Option B as future enhancement.

---

## Implementation Phases

### Phase 1: Dark Mode Fix (Quick Fix)
- [ ] Rewrite CostEstimate.tsx with proper dark: classes
- [ ] Rewrite ImportPanel.tsx with proper dark: classes
- [ ] Test dark mode toggle works
- [ ] Build and verify

### Phase 2: Move to Project Tab
- [ ] Create CostEstimatePanel component (wrapper)
- [ ] Add projectId prop handling
- [ ] Add tab to ProjectDetail.tsx
- [ ] Add Calculator icon import
- [ ] Test project context loading

### Phase 3: Database Integration
- [ ] Add projectId to EstimateDocument type
- [ ] Update Tauri backend to store project_id
- [ ] Load estimates filtered by project
- [ ] Test CRUD operations

### Phase 4: AI Mapping Implementation (Future)
- [ ] Integrate with existing AI services
- [ ] Create mapping interface component
- [ ] Implement confidence scoring
- [ ] Add approve/reject workflow

---

## Technical Notes

### Tailwind Dark Mode Pattern

The app uses Tailwind's class-based dark mode. ThemeProvider adds `dark` class to root element.

```tsx
// ThemeProvider adds this to <html>:
<html class="dark">  // when dark mode active

// Components use:
<div className="bg-white dark:bg-gray-800">
```

### Existing Dark Mode Examples in App

```tsx
// From Settings.tsx
className="bg-emerald-500/8 border border-emerald-500/20"
className="text-emerald-700 dark:text-emerald-400"

// From ProjectAnalyticsWidget.tsx  
className="text-green-600 dark:text-green-400"
className="bg-green-100 dark:bg-green-950"
```

### Component Structure

```
src/renderer/
├── pages/
│   ├── CostEstimate.tsx          # Standalone page (to be deprecated)
│   └── ProjectDetail.tsx          # Add new Costs tab here
├── components/
│   └── cost-estimate/
│       ├── CostEstimatePanel.tsx  # NEW - Project wrapper
│       ├── ImportPanel.tsx        # Update dark mode
│       ├── ParseViewer.tsx       # Update dark mode  
│       ├── ExportPanel.tsx        # Update dark mode
│       └── MappingInterface.tsx   # Future: AI mapping
```

---

## Success Criteria

1. ✅ Dark mode toggle works on Cost Estimate page
2. ✅ Page accessible via Project → Costs tab
3. ✅ Estimates linked to project (stored with projectId)
4. ✅ Import/Parse/Export workflow functional
5. ✅ Comparison mode works for 2 files

---

## Timeline Estimate

| Phase | Complexity | Notes |
|-------|------------|-------|
| Phase 1: Dark Mode | Low | ~30 min |
| Phase 2: Project Tab | Medium | ~1 hour |
| Phase 3: Database | Medium | ~1 hour |
| Phase 4: AI Mapping | High | Future (requires AI integration work) |

---

## Open Questions

1. **Should we keep the standalone /cost-estimate route?**
   - Option A: Remove it (all access via project)
   - Option B: Keep it for ad-hoc analysis without project context

2. **Finance vs Cost Estimate distinction**
   - Finance tracker: Budget tracking, expenses, invoicing
   - Cost Estimate: Construction cost analysis from Excel
   - These are complementary but different - confirm this is the right model

3. **AI Mapping priority**
   - Is this critical for MVP or can it wait?
   - Current placeholder is acceptable for initial release

---

*Document created: 2026-03-26*
*Author: AI Assistant (Master Developer)*