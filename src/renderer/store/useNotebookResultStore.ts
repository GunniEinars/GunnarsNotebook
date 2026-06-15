import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';

export interface NotebookResult {
  title: string;
  content: string;
  timestamp: number;
  // Unique request ID for this analysis run - enables stale request filtering
  requestId?: string;
  // Mode/provider info for diagnostics
  mode?: 'local' | 'cloud' | 'hybrid';
  // Summary metadata for display
  summary?: {
    totalDocs: number;
    succeeded: number;
    failed: number;
    docTitles?: string[];
  };
}

interface NotebookResultStore {
  result: NotebookResult | null;
  setResult: (
    title: string,
    content: string,
    summary?: NotebookResult['summary'],
    requestId?: string,
    mode?: NotebookResult['mode']
  ) => void;
  clearResult: () => void;
  // Track the active in-flight analysis request ID across component remounts
  // Used to filter stale completions when user navigates away during analysis
  activeAnalysisRequestId: string | null;
  setActiveAnalysisRequestId: (id: string) => void;
  clearActiveAnalysisRequestId: () => void;
  // Track selected KB/project ID for persistence across navigation
  // When user navigates away from Notebook and returns, restore the correct project
  selectedKbId: string | null;
  setSelectedKbId: (id: string | null) => void;
}

export const useNotebookResultStore = create<NotebookResultStore>()(
  persist(
    (set) => ({
      result: null,
      setResult: (title, content, summary, requestId, mode) =>
        set({
          result: {
            title,
            content,
            timestamp: Date.now(),
            summary,
            requestId,
            mode,
          },
        }),
      clearResult: () => set({ result: null }),
      activeAnalysisRequestId: null,
      setActiveAnalysisRequestId: (id) => set({ activeAnalysisRequestId: id }),
      clearActiveAnalysisRequestId: () => set({ activeAnalysisRequestId: null }),
      selectedKbId: null,
      setSelectedKbId: (id) => set({ selectedKbId: id }),
    }),
    {
      name: 'kb-selection',
      storage: createJSONStorage(() => localStorage),
      partialize: (state) => ({
        selectedKbId: state.selectedKbId,
        activeAnalysisRequestId: state.activeAnalysisRequestId,
      }),
      version: 1,
      onRehydrateStorage: () => (state) => {
        console.log('[KBStore] Rehydrated from localStorage', {
          selectedKbId: state?.selectedKbId,
        });
      },
    }
  )
);

export const usePersistedKBSelection = () => {
  const selectedKbId = useNotebookResultStore((state) => state.selectedKbId);
  const setSelectedKbId = useNotebookResultStore((state) => state.setSelectedKbId);
  const clearSelection = () => setSelectedKbId(null);

  return { selectedKbId, setSelectedKbId, clearSelection };
};
