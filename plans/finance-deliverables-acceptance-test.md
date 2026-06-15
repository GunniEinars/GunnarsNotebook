# Human Acceptance Test Script - Finance & Deliverables

**Test Duration**: ~15-20 minutes  
**Prerequisites**: App running via `npm run dev:tauri`

---

## Test 1: Finance Row CRUD

### 1.1 Create Finance Row
- [ ] Navigate: Projects → Select a project → **Finance** tab
- [ ] Click "Add Row" button
- [ ] Fill in:
  - **Name**: "Test Package A"
  - **Division**: "Structural"
  - **Budget Hours**: 350
  - **Actual Hours**: 388.25
  - **Progress %**: 40
- [ ] Click Save
- [ ] **PASS**: Row appears in table with correct values

### 1.2 Verify Calculations
- [ ] **Expected Values Displayed**:
  - AC/BAC = 110.9%
  - EV (Earned Value) = 140
  - CPI = 0.36
  - EAC = 970.6
  - Variance = 970.6 - 350 = 620.6
- [ ] **PASS**: Values calculated correctly

### 1.3 Edit Finance Row
- [ ] Click edit icon on the row
- [ ] Change Budget Hours to 400
- [ ] Change Actual Hours to 350
- [ ] Save
- [ ] **PASS**: Row updated, calculations recalculated

### 1.4 Zero/Empty Case
- [ ] Create a new row with:
  - Budget Hours: 0
  - Actual Hours: 0
  - Progress: 0
- [ ] **PASS**: No crashes, shows 0% or "-" gracefully

### 1.5 Delete Finance Row
- [ ] Click delete icon on a row
- [ ] Confirm deletion
- [ ] **PASS**: Row removed from table

---

## Test 2: Deliverables CRUD

### 2.1 Create Deliverable
- [ ] Navigate: Projects → Select a project → **Deliverables** tab
- [ ] Click "Add Deliverable" button
- [ ] Fill in:
  - **Title**: "Structural Drawings"
  - **Type**: "Drawing"
  - **Status**: "Planned"
  - **Priority**: "High"
  - **Planned Hours**: 80
- [ ] **Checkpoint**: Dropdown options visible and clickable
- [ ] Click Save
- [ ] **PASS**: Deliverable appears in table

### 2.2 Link to Finance Row
- [ ] Create another deliverable
- [ ] Select a finance row from dropdown
- [ ] Save
- [ ] **PASS**: Deliverable shows linked finance row

### 2.3 Status Change
- [ ] Change status from "Planned" to "In Progress"
- [ ] Save
- [ ] **PASS**: Status badge updates

### 2.4 Delete Deliverable
- [ ] Click delete on a deliverable
- [ ] Confirm
- [ ] **PASS**: Removed from table

### 2.5 Summary Counts
- [ ] Create deliverables in various statuses
- [ ] Verify summary card shows correct counts
- [ ] **PASS**: Counts match actual data

---

## Test 3: Dashboard Widgets

### 3.1 Finance Widget
- [ ] Navigate: Dashboard
- [ ] Find Finance Overview widget
- [ ] **PASS**: Shows aggregated finance data OR "No finance data available" if none

### 3.2 Deliverables Widget
- [ ] Find Deliverables widget on Dashboard
- [ ] **PASS**: Shows aggregated deliverable counts OR "No deliverables data" if none

### 3.3 Widget Refresh
- [ ] Create new finance/deliverable data
- [ ] Refresh Dashboard
- [ ] **PASS**: Widgets reflect new data

---

## Test 4: Project Detail Integration

### 4.1 Finance Tab
- [ ] Navigate: Projects → [Any Project] → Finance tab
- [ ] **PASS**: Finance tracker loads with data

### 4.2 Deliverables Tab
- [ ] Same project → Deliverables tab
- [ ] **PASS**: Deliverables tracker loads with data

---

## Test 6: Decimal Input Verification

### 6.1 Decimal AC Saves Correctly
- [ ] Create new finance row with AC: `388.25`
- [ ] Save and reload
- [ ] **PASS**: AC shows `388.25` (not rounded to `388`)

### 6.2 Decimal BAC Saves Correctly
- [ ] Create new finance row with BAC: `350.5`
- [ ] Save and reload
- [ ] **PASS**: BAC shows `350.5`

---

## Test 7: Progress UX Improvement

### 7.1 Helper Text Visible
- [ ] Open create/edit finance dialog
- [ ] **PASS**: See helper text "Required for EV/CPI/EAC calculations" below Progress %

### 7.2 EAC Fallback Indicator
- [ ] Create row with Progress = 0
- [ ] **PASS**: EAC shows asterisk `*` in table
- [ ] **PASS**: Tooltip "Estimated from progress=0" on hover

---

## Test 8: Manual EV/EAC Removed

### 8.1 No Manual Inputs in Form
- [ ] Open create or edit finance dialog
- [ ] **PASS**: No "EV (earned hours) - manual" field
- [ ] **PASS**: No "EAC (hours) - manual" field
- [ ] **PASS**: Only BAC, AC, Progress % are editable inputs

---

## Test 9: Canonical Formula Integrity

### 5.1 Project Load
- [ ] Load any project
- [ ] **PASS**: No errors, tabs load

### 5.2 Tasks
- [ ] Navigate: Projects → Tasks
- [ ] **PASS**: Tasks still work

### 5.3 Notes
- [ ] Navigate: Notes
- [ ] Create a note
- [ ] **PASS**: Notes CRUD still works

### 5.4 Dashboard
- [ ] Load Dashboard
- [ ] **PASS**: All widgets render

### 5.5 Assistant
- [ ] Open CatchUp or Notebook assistant
- [ ] Send simple query: "Hello"
- [ ] **PASS**: Assistant responds (basic sanity)

---

## Test 6: Observability Check

### 6.1 Check Terminal Logs
- [ ] When performing finance/deliverable operations, check terminal for:
  - `[Finance] Create row for project: ...`
  - `[Finance] Get summary for project: ...`
  - `[Deliverables] Create '...' for project: ...`
  - `[Deliverables] Get summary for project: ...`
  - `[AI] Building project context for: ...`
  - `[AI] Project context ready: ... tasks, ... notes, ... events, ... KBs, ... finance rows, ... deliverables`
- [ ] **PASS**: Logs appear for debugging

---

## Test 7: Assistant Integration (NEW)

### 7.1 Assistant Sees Finance Data
- [ ] Open CatchUp or Notebook assistant
- [ ] Ask: "Show me the finance status for this project"
- [ ] **PASS**: Assistant returns finance data (budget hours, actual hours, etc.)

### 7.2 Assistant Sees Deliverables Data
- [ ] Ask: "What deliverables are due for this project?"
- [ ] **PASS**: Assistant returns deliverables list with status

### 7.3 Assistant Creates Finance Row
- [ ] Ask: "Add a finance row called 'Test Item' with 100 budget hours"
- [ ] **PASS**: Assistant creates the row, confirms creation
- [ ] Verify in Finance tab that the row exists

### 7.4 Assistant Creates Deliverable
- [ ] Ask: "Create a deliverable titled 'Test Drawing' as high priority"
- [ ] **PASS**: Assistant creates the deliverable, confirms
- [ ] Verify in Deliverables tab

### 7.5 Assistant Updates Finance Row
- [ ] Ask: "Update the 'Test Item' finance row to have 150 budget hours"
- [ ] **PASS**: Assistant updates, confirms
- [ ] Verify the change in Finance tab

### 7.6 Assistant Deletes Finance Row
- [ ] Ask: "Delete the 'Test Item' finance row"
- [ ] **PASS**: Assistant deletes, confirms
- [ ] Verify row is removed

### 7.7 Project Context Includes All Data
- [ ] Ask: "Give me a full summary of this project"
- [ ] **PASS**: Response includes: tasks, notes, events, knowledge bases, finance, deliverables

---

## Expected Issues / Known Gaps

### Assistant Integration
✅ **WIRED FOR READ-ONLY** (2026-03-16):
- Finance rows and deliverables ARE accessible to the assistant for reading/summarizing
- Assistant can execute: list_finance_rows, get_finance_summary, list_deliverables, get_deliverable_summary
- **CRUD via assistant is NOT exposed** - only read/analyze is enabled for safety

### Canonical Finance Model (Restored)
✅ The finance tracker uses the canonical model:
- **Editable inputs**: BAC, AC, Progress %
- **Calculated outputs**: AC/BAC, EV, CPI, EAC, variance, remaining forecast
- Manual EV/EAC override was removed to maintain mathematical consistency

### What Works
- ✅ Finance CRUD with correct calculations
- ✅ Deliverables CRUD with status tracking
- ✅ Dashboard widgets aggregate correctly
- ✅ Project detail integration
- ✅ Note/project FK validation works with FK enforcement ON
- ✅ Assistant can read/summarize finance and deliverables

---

## Pass/Fail Summary

| Test Area | Status |
|-----------|--------|
| Finance Create/Edit/Delete | [ ] |
| Finance Calculations | [ ] |
| Deliverables Create/Edit/Delete | [ ] |
| Deliverables Dropdowns | [ ] |
| Dashboard Widgets | [ ] |
| Regression (Tasks/Notes/Dashboard) | [ ] |
| Logging Output | [ ] |

**Final Verdict**: _______________________________
