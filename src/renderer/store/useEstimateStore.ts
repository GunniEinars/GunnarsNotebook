/**
 * Zustand Store for Kostnaðaráætlun (Cost Estimate) State
 * 
 * Manages the state for the cost estimate feature including:
 * - Current document
 * - Active workflow step
 * - Processing states
 * - Mappings and selections
 */

import { create } from 'zustand';
import type {
    EstimateDocument,
    EstimateStep,
    EstimateMapping,
    EstimateSheet,
    EstimateRow
} from '@/shared/types/estimate';

interface EstimateStore {
    // Current document
    document: EstimateDocument | null;

    // Comparison document (for comparing two estimates)
    comparisonDocument: EstimateDocument | null;

    // Workflow state
    activeStep: EstimateStep;
    selectedSheetId: string | null;
    selectedRowId: string | null;

    // Processing states
    isProcessing: boolean;
    isParsing: boolean;
    isAnalyzing: boolean;
    isExporting: boolean;

    // Mappings
    mappings: EstimateMapping[];

    // UI preferences
    expandedRows: Record<string, boolean>;
    expandedSections: Record<string, boolean>;

    // Actions - Document
    setDocument: (doc: EstimateDocument | null) => void;
    updateDocument: (updates: Partial<EstimateDocument>) => void;
    clearDocument: () => void;

    // Actions - Comparison
    setComparisonDocument: (doc: EstimateDocument | null) => void;
    clearComparisonDocument: () => void;

    // Actions - Workflow
    setActiveStep: (step: EstimateStep) => void;
    nextStep: () => void;
    previousStep: () => void;

    // Actions - Selection
    selectSheet: (sheetId: string | null) => void;
    selectRow: (rowId: string | null) => void;

    // Actions - Rows
    toggleRow: (rowId: string) => void;
    toggleSection: (sectionCode: string) => void;
    expandAll: () => void;
    collapseAll: () => void;

    // Actions - Mappings
    addMapping: (mapping: EstimateMapping) => void;
    updateMapping: (mappingId: string, updates: Partial<EstimateMapping>) => void;
    removeMapping: (mappingId: string) => void;
    approveMapping: (mappingId: string) => void;
    rejectMapping: (mappingId: string) => void;

    // Actions - Processing
    setProcessing: (isProcessing: boolean) => void;
    setParsing: (isParsing: boolean) => void;
    setAnalyzing: (isAnalyzing: boolean) => void;
    setExporting: (isExporting: boolean) => void;

    // Actions - Reset
    reset: () => void;

    // Getters
    getSelectedSheet: () => EstimateSheet | null;
    getSelectedRow: () => EstimateRow | null;
    getActiveSheetRows: () => EstimateRow[];
    getPendingMappings: () => EstimateMapping[];
    getApprovedMappings: () => EstimateMapping[];
    getRejectedMappings: () => EstimateMapping[];
    getWarnings: () => EstimateMapping[];
    getErrors: () => EstimateMapping[];
}

const initialState = {
    document: null,
    comparisonDocument: null,
    activeStep: 'import' as EstimateStep,
    selectedSheetId: null,
    selectedRowId: null,
    isProcessing: false,
    isParsing: false,
    isAnalyzing: false,
    isExporting: false,
    mappings: [],
    expandedRows: {} as Record<string, boolean>,
    expandedSections: {} as Record<string, boolean>,
};

export const useEstimateStore = create<EstimateStore>((set, get) => ({
    ...initialState,

    // Document actions
    setDocument: (doc) => set({
        document: doc,
        // Auto-select first sheet when document is loaded
        selectedSheetId: doc?.sheets?.[0]?.id || null,
        mappings: [],
        expandedRows: {},
        activeStep: doc ? 'parse' : 'import',
    }),

    updateDocument: (updates) => set((state) => ({
        document: state.document ? { ...state.document, ...updates } : null
    })),

    clearDocument: () => set({
        document: null,
        selectedSheetId: null,
        selectedRowId: null,
        mappings: [],
        expandedRows: {},
        activeStep: 'import',
    }),

    // Comparison actions
    setComparisonDocument: (doc) => set({ comparisonDocument: doc }),

    clearComparisonDocument: () => set({ comparisonDocument: null }),

    // Workflow actions
    setActiveStep: (step) => set({ activeStep: step }),

    nextStep: () => set((state) => {
        const steps: EstimateStep[] = ['import', 'parse', 'map', 'compare', 'export'];
        const currentIndex = steps.indexOf(state.activeStep);
        if (currentIndex < steps.length - 1) {
            return { activeStep: steps[currentIndex + 1] };
        }
        return {};
    }),

    previousStep: () => set((state) => {
        const steps: EstimateStep[] = ['import', 'parse', 'map', 'compare', 'export'];
        const currentIndex = steps.indexOf(state.activeStep);
        if (currentIndex > 0) {
            return { activeStep: steps[currentIndex - 1] };
        }
        return {};
    }),

    // Selection actions
    selectSheet: (sheetId) => set({
        selectedSheetId: sheetId,
        selectedRowId: null, // Clear row selection when sheet changes
    }),

    selectRow: (rowId) => set({ selectedRowId: rowId }),

    // Row actions
    toggleRow: (rowId) => set((state) => {
        const newExpanded = { ...state.expandedRows };
        newExpanded[rowId] = !newExpanded[rowId];
        return { expandedRows: newExpanded };
    }),

    toggleSection: (sectionCode) => set((state) => {
        const newExpanded = { ...state.expandedSections };
        newExpanded[sectionCode] = !newExpanded[sectionCode];
        return { expandedSections: newExpanded };
    }),

    expandAll: () => set((state) => {
        if (!state.document || !state.selectedSheetId) return {};

        const sheet = state.document.sheets.find(s => s.id === state.selectedSheetId);
        if (!sheet) return {};

        const allRowIds: Record<string, boolean> = {};
        sheet.rows.forEach(r => { allRowIds[r.id] = true; });
        return { expandedRows: allRowIds };
    }),

    collapseAll: () => set({ expandedRows: {} }),

    // Mapping actions
    addMapping: (mapping) => set((state) => ({
        mappings: [...state.mappings, mapping]
    })),

    updateMapping: (mappingId, updates) => set((state) => ({
        mappings: state.mappings.map(m =>
            m.id === mappingId ? { ...m, ...updates } : m
        )
    })),

    removeMapping: (mappingId) => set((state) => ({
        mappings: state.mappings.filter(m => m.id !== mappingId)
    })),

    approveMapping: (mappingId) => set((state) => ({
        mappings: state.mappings.map(m =>
            m.id === mappingId ? { ...m, status: 'approved' as const } : m
        )
    })),

    rejectMapping: (mappingId) => set((state) => ({
        mappings: state.mappings.map(m =>
            m.id === mappingId ? { ...m, status: 'rejected' as const } : m
        )
    })),

    // Processing actions
    setProcessing: (isProcessing) => set({ isProcessing }),
    setParsing: (isParsing) => set({ isParsing }),
    setAnalyzing: (isAnalyzing) => set({ isAnalyzing }),
    setExporting: (isExporting) => set({ isExporting }),

    // Reset
    reset: () => set(initialState),

    // Getters
    getSelectedSheet: () => {
        const state = get();
        if (!state.document || !state.selectedSheetId) return null;
        return state.document.sheets.find(s => s.id === state.selectedSheetId) || null;
    },

    getSelectedRow: () => {
        const state = get();
        const sheet = state.getSelectedSheet();
        if (!sheet || !state.selectedRowId) return null;
        return sheet.rows.find(r => r.id === state.selectedRowId) || null;
    },

    getActiveSheetRows: () => {
        const sheet = get().getSelectedSheet();
        return sheet?.rows || [];
    },

    getPendingMappings: () => get().mappings.filter(m => m.status === 'pending'),
    getApprovedMappings: () => get().mappings.filter(m => m.status === 'approved'),
    getRejectedMappings: () => get().mappings.filter(m => m.status === 'rejected'),
    getWarnings: () => get().mappings.filter(m => m.mappingType === 'ai_suggested' && m.confidence < 0.8),
    getErrors: () => get().mappings.filter(m => m.confidence === 0),
}));

/**
 * Selector hooks for common use cases
 */
export const useEstimateDocument = () => useEstimateStore(state => state.document);
export const useEstimateStep = () => useEstimateStore(state => state.activeStep);
export const useIsProcessing = () => useEstimateStore(state => state.isProcessing);
export const useSelectedSheet = () => useEstimateStore(state => state.getSelectedSheet());
export const useSelectedRow = () => useEstimateStore(state => state.getSelectedRow());
export const useMappings = () => useEstimateStore(state => state.mappings);
export const usePendingMappings = () => useEstimateStore(state => state.getPendingMappings());
export const useValidationFlags = () => useEstimateStore(state => state.document?.validationFlags || []);

/**
 * Actions as a hook for convenience
 */
export const useEstimateActions = () => useEstimateStore(state => ({
    setDocument: state.setDocument,
    updateDocument: state.updateDocument,
    clearDocument: state.clearDocument,
    setActiveStep: state.setActiveStep,
    nextStep: state.nextStep,
    previousStep: state.previousStep,
    selectSheet: state.selectSheet,
    selectRow: state.selectRow,
    toggleRow: state.toggleRow,
    toggleSection: state.toggleSection,
    expandAll: state.expandAll,
    collapseAll: state.collapseAll,
    addMapping: state.addMapping,
    approveMapping: state.approveMapping,
    rejectMapping: state.rejectMapping,
    reset: state.reset,
}));
