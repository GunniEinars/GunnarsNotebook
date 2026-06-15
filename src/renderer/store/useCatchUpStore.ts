import { create } from 'zustand';

type Phase = 'input' | 'processing' | 'stopping' | 'background' | 'done';

interface CreatedSummary {
  tasks: string[];
  events: string[];
  notes: string[];
}

export interface ProcessingProgress {
  stage: 'idle' | 'analyzing' | 'extracting' | 'chunking' | 'embedding' | 'indexing' | 'complete';
  percent: number;
  message: string;
}

interface CatchUpStore {
  phase: Phase;
  streamContent: string;
  createdSummary: CreatedSummary | null;
  backgroundJobId: string | null;
  processingProgress: ProcessingProgress;
  /** Path of the summary file written to the project's attached folder, or null if not written. */
  savedFilePath: string | null;
  // AbortController is non-serializable — stored in module scope via setAbortController
  setPhase: (phase: Phase) => void;
  appendStreamContent: (chunk: string) => void;
  setStreamContent: (content: string) => void;
  setCreatedSummary: (summary: CreatedSummary | null) => void;
  setBackgroundJobId: (id: string | null) => void;
  setProcessingProgress: (progress: ProcessingProgress) => void;
  setSavedFilePath: (path: string | null) => void;
  reset: () => void;
}

const defaultProgress: ProcessingProgress = { stage: 'idle', percent: 0, message: '' };

export const useCatchUpStore = create<CatchUpStore>((set) => ({
  phase: 'input',
  streamContent: '',
  createdSummary: null,
  backgroundJobId: null,
  processingProgress: defaultProgress,
  savedFilePath: null,

  setPhase: (phase) => set({ phase }),
  appendStreamContent: (chunk) => set((state) => ({ streamContent: state.streamContent + chunk })),
  setStreamContent: (streamContent) => set({ streamContent }),
  setCreatedSummary: (createdSummary) => set({ createdSummary }),
  setBackgroundJobId: (backgroundJobId) => set({ backgroundJobId }),
  setProcessingProgress: (processingProgress) => set({ processingProgress }),
  setSavedFilePath: (savedFilePath) => set({ savedFilePath }),
  reset: () => set({
    phase: 'input',
    streamContent: '',
    createdSummary: null,
    backgroundJobId: null,
    processingProgress: defaultProgress,
    savedFilePath: null,
  }),
}));

// Module-level AbortController — survives component unmount/remount.
// CatchUp.tsx reads/writes this directly so Stop still works after navigation.
let _catchUpAbortController: AbortController | null = null;
export function setCatchUpAbortController(ac: AbortController | null) {
  _catchUpAbortController = ac;
}
export function getCatchUpAbortController(): AbortController | null {
  return _catchUpAbortController;
}


