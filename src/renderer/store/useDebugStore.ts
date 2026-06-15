import { create } from 'zustand';

export type RequestRoute = 'plain_chat' | 'source_grounded' | 'doc_analysis';
export type RequestMode = 'local' | 'hybrid' | 'cloud';
export type RequestStatus = 'queued' | 'running' | 'completed' | 'failed';

export interface RequestEvent {
    id: string;
    timestamp: number;
    label: string;
}

export interface DebugRequestInfo {
    requestId: string | null;
    route: RequestRoute | null;
    mode: RequestMode | null;
    provider: string | null;
    selectedDocCount: number;
    selectedDocTitles: string[];
    status: RequestStatus;
    progressLabel: string;
    retryCount: number;
    retryOccurred: boolean;
    failureStage: string | null;
    failureMessage: string | null;
    resultsCreated: boolean;
    resultsRequestId: string | null;
    contentSource: string | null;
    events: RequestEvent[];
}

interface DebugStore {
    // Current/latest request info
    currentRequest: DebugRequestInfo | null;

    // Set request info at start
    startRequest: (requestId: string, route: RequestRoute, mode: RequestMode, docCount: number, docTitles: string[]) => void;

    // Update progress/status
    setStatus: (status: RequestStatus) => void;
    setProgressLabel: (label: string) => void;
    setRetryOccurred: (retryCount: number) => void;
    setFailure: (stage: string, message: string) => void;

    // Mark results created
    setResultsCreated: (resultsRequestId: string) => void;

    // Set content source (chunks vs legacy)
    setContentSource: (source: string) => void;

    // Add event to timeline
    addEvent: (label: string) => void;

    // Clear on new request
    clear: () => void;
}

const createInitialRequest = (): DebugRequestInfo => ({
    requestId: null,
    route: null,
    mode: null,
    provider: null,
    selectedDocCount: 0,
    selectedDocTitles: [],
    status: 'queued',
    progressLabel: '',
    retryCount: 0,
    retryOccurred: false,
    failureStage: null,
    failureMessage: null,
    resultsCreated: false,
    resultsRequestId: null,
    contentSource: null,
    events: [],
});

export const useDebugStore = create<DebugStore>((set) => ({
    currentRequest: null,

    startRequest: (requestId, route, mode, docCount, docTitles) => set({
        currentRequest: {
            ...createInitialRequest(),
            requestId,
            route,
            mode,
            selectedDocCount: docCount,
            selectedDocTitles: docTitles,
            status: 'running',
            events: [{ id: `evt_${Date.now()}`, timestamp: Date.now(), label: 'request_created' }],
        }
    }),

    setStatus: (status) => set((state) => {
        if (!state.currentRequest) return state;
        return {
            currentRequest: {
                ...state.currentRequest,
                status,
                events: [...state.currentRequest.events, {
                    id: `evt_${Date.now()}`,
                    timestamp: Date.now(),
                    label: `status_${status}`
                }],
            }
        };
    }),

    setProgressLabel: (label) => set((state) => {
        if (!state.currentRequest) return state;
        return {
            currentRequest: {
                ...state.currentRequest,
                progressLabel: label,
            }
        };
    }),

    setRetryOccurred: (retryCount) => set((state) => {
        if (!state.currentRequest) return state;
        return {
            currentRequest: {
                ...state.currentRequest,
                retryCount,
                retryOccurred: true,
                events: [...state.currentRequest.events, {
                    id: `evt_${Date.now()}`,
                    timestamp: Date.now(),
                    label: `retry_triggered_${retryCount}`
                }],
            }
        };
    }),

    setFailure: (stage, message) => set((state) => {
        if (!state.currentRequest) return state;
        return {
            currentRequest: {
                ...state.currentRequest,
                status: 'failed',
                failureStage: stage,
                failureMessage: message,
                events: [...state.currentRequest.events, {
                    id: `evt_${Date.now()}`,
                    timestamp: Date.now(),
                    label: `failed_${stage}`
                }],
            }
        };
    }),

    setResultsCreated: (resultsRequestId) => set((state) => {
        if (!state.currentRequest) return state;
        return {
            currentRequest: {
                ...state.currentRequest,
                status: 'completed',
                resultsCreated: true,
                resultsRequestId,
                events: [...state.currentRequest.events, {
                    id: `evt_${Date.now()}`,
                    timestamp: Date.now(),
                    label: 'results_written'
                }],
            }
        };
    }),

    setContentSource: (source) => set((state) => {
        if (!state.currentRequest) return state;
        return {
            currentRequest: {
                ...state.currentRequest,
                contentSource: source,
            }
        };
    }),

    addEvent: (label) => set((state) => {
        if (!state.currentRequest) return state;
        return {
            currentRequest: {
                ...state.currentRequest,
                events: [...state.currentRequest.events, {
                    id: `evt_${Date.now()}`,
                    timestamp: Date.now(),
                    label
                }],
            }
        };
    }),

    clear: () => set({ currentRequest: null }),
}));


