# Cost Estimate Page Fix Plan

## Issues Identified

### 1. New Estimate Button Not Working
- **Location**: `CostEstimatePanel.tsx` line 79
- **Problem**: Button calls `handleNewEstimate` which calls `clearDocument()`. The clear sets `document: null` and `activeStep: 'import'`. 
- **Root Cause**: The condition `{document ? (...) : (...)}` should show ImportPanel when document is null. Need to verify the logic works correctly.

### 2. Dark Mode Not Applied
- **Location**: All cost-estimate components
- **Problem**: 
  - `CostEstimatePanel.tsx` - NO theme usage at all
  - `ImportPanel.tsx` - HAS theme (uses `isDark` variable)
  - `ParseViewer.tsx` - NO theme usage
  - `ExportPanel.tsx` - Needs verification
- **Solution**: Add `useTheme` hook to all components and use Tailwind `dark:` classes

### 3. No Total Cost Calculation
- **Location**: `estimateParser.ts`, `EstimateDocument` type
- **Problem**: 
  - `EstimateDocument` has `summaryTotals: SectionTotal[]` but no `grandTotal` field
  - Parser extracts section totals but doesn't calculate grand total
  - UI doesn't display grand total anywhere
- **Solution**: 
  - Add `grandTotal?: number` to EstimateDocument
  - Calculate grand total in parser after processing all sheets
  - Display grand total in ParseViewer

## Fix Tasks

### Task 1: Fix New Estimate Button
```typescript
// In CostEstimatePanel.tsx
const handleNewEstimate = () => {
    clearDocument();
    // Force set activeStep to 'import' to be safe
    setActiveStep('import');
};
```

### Task 2: Add Dark Mode to All Components
1. Import `useTheme` in CostEstimatePanel.tsx
2. Import `useTheme` in ParseViewer.tsx  
3. Verify ExportPanel.tsx has theme
4. Replace hardcoded colors with Tailwind dark: classes

### Task 3: Add Grand Total Calculation
1. Add `grandTotal?: number` to EstimateDocument interface
2. In parser, calculate sum of all lineTotal values from all rows
3. Add grandTotal display in ParseViewer component