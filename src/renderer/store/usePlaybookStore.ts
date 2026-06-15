/**
 * Playbook Store - Zustand state management for Playbook Engine
 *
 * Provides centralized state for playbook registration, execution tracking,
 * and approval request management.
 */

import { create } from 'zustand';
import type {
  Playbook,
  PlaybookExecution,
  PlaybookContext,
  ApprovalRequest,
  StepResult,
  PlaybookExecutionStatus,
} from '@/renderer/lib/playbooks/types';

function generateExecutionId(): string {
  return `exec_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

export interface PlaybookStore {
  // Registered playbooks
  playbooks: Playbook[];

  // Active executions
  activeExecutions: Record<string, PlaybookExecution>;

  // Pending approval requests (things waiting for user to approve)
  pendingApprovals: ApprovalRequest[];

  // Current execution being displayed/shown
  currentExecutionId: string | null;

  // Loading states
  isExecuting: boolean;
  currentStepName: string | null;

  // Actions
  registerPlaybook: (playbook: Playbook) => void;
  unregisterPlaybook: (playbookId: string) => void;
  getPlaybook: (playbookId: string) => Playbook | undefined;
  getPlaybooksByCategory: (category: string) => Playbook[];

  // Execution management
  startExecution: (playbookId: string, context: PlaybookContext) => string;
  updateExecution: (executionId: string, update: Partial<PlaybookExecution>) => void;
  updateExecutionStatus: (
    executionId: string,
    status: PlaybookExecutionStatus,
    stepName?: string
  ) => void;
  cancelExecution: (executionId: string) => void;
  setCurrentExecution: (executionId: string | null) => void;

  // Approval management
  addApprovalRequest: (request: ApprovalRequest) => void;
  removeApprovalRequest: (requestId: string) => void;
  getApprovalByExecution: (executionId: string) => ApprovalRequest | undefined;

  // Step results
  addStepResult: (executionId: string, result: StepResult) => void;
  getStepResult: (executionId: string, stepId: string) => StepResult | undefined;
}

export const usePlaybookStore = create<PlaybookStore>((set, get) => ({
  // Initial state
  playbooks: [],
  activeExecutions: {},
  pendingApprovals: [],
  currentExecutionId: null,
  isExecuting: false,
  currentStepName: null,

  // Playbook registration
  registerPlaybook: (playbook: Playbook) => {
    set((state) => {
      const existing = state.playbooks.findIndex((p) => p.id === playbook.id);
      if (existing >= 0) {
        const updated = [...state.playbooks];
        updated[existing] = playbook;
        console.log(`[PlaybookStore] Updated playbook: ${playbook.name} (${playbook.id})`);
        return { playbooks: updated };
      }
      console.log(`[PlaybookStore] Registered playbook: ${playbook.name} (${playbook.id})`);
      return { playbooks: [...state.playbooks, playbook] };
    });
  },

  unregisterPlaybook: (playbookId: string) => {
    set((state) => ({
      playbooks: state.playbooks.filter((p) => p.id !== playbookId),
    }));
    console.log(`[PlaybookStore] Unregistered playbook: ${playbookId}`);
  },

  getPlaybook: (playbookId: string) => {
    return get().playbooks.find((p) => p.id === playbookId);
  },

  getPlaybooksByCategory: (category: string) => {
    return get().playbooks.filter((p) => p.category === category);
  },

  // Execution management
  startExecution: (playbookId: string, context: PlaybookContext) => {
    const executionId = generateExecutionId();
    const playbook = get().playbooks.find((p) => p.id === playbookId);

    if (!playbook) {
      console.error(`[PlaybookStore] Cannot start execution: playbook ${playbookId} not found`);
      throw new Error(`Playbook ${playbookId} not found`);
    }

    const execution: PlaybookExecution = {
      id: executionId,
      playbookId,
      status: 'running',
      currentStepIndex: 0,
      context,
      results: [],
      startedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    set((state) => {
      const newExecutions = { ...state.activeExecutions };
      newExecutions[executionId] = execution;
      console.log(
        `[PlaybookStore] Started execution: ${executionId} for playbook "${playbook.name}"`
      );
      return {
        activeExecutions: newExecutions,
        isExecuting: true,
        currentStepName: playbook.steps[0]?.name || null,
        currentExecutionId: executionId,
      };
    });

    return executionId;
  },

  updateExecution: (executionId: string, update: Partial<PlaybookExecution>) => {
    set((state) => {
      const executions = { ...state.activeExecutions };
      const execution = executions[executionId];

      if (!execution) {
        console.warn(`[PlaybookStore] Cannot update execution ${executionId}: not found`);
        return state;
      }

      const updated: PlaybookExecution = {
        ...execution,
        ...update,
        updatedAt: new Date().toISOString(),
      };

      executions[executionId] = updated;
      return { activeExecutions: executions };
    });
  },

  updateExecutionStatus: (
    executionId: string,
    status: PlaybookExecutionStatus,
    stepName?: string
  ) => {
    set((state) => {
      const executions = { ...state.activeExecutions };
      const execution = executions[executionId];

      if (!execution) {
        console.warn(`[PlaybookStore] Cannot update status for ${executionId}: not found`);
        return state;
      }

      const isRunning = status === 'running';
      const updated: PlaybookExecution = {
        ...execution,
        status,
        updatedAt: new Date().toISOString(),
      };

      executions[executionId] = updated;

      return {
        activeExecutions: executions,
        isExecuting: isRunning || Object.values(executions).some((e) => e.status === 'running'),
        currentStepName: stepName || (isRunning ? state.currentStepName : null),
      };
    });
  },

  cancelExecution: (executionId: string) => {
    set((state) => {
      const executions = { ...state.activeExecutions };
      const execution = executions[executionId];

      if (execution) {
        executions[executionId] = {
          ...execution,
          status: 'cancelled',
          updatedAt: new Date().toISOString(),
        };
        console.log(`[PlaybookStore] Cancelled execution: ${executionId}`);
      }

      const stillExecuting = Object.values(executions).some((e) => e.status === 'running');

      return {
        activeExecutions: executions,
        isExecuting: stillExecuting,
        currentExecutionId:
          state.currentExecutionId === executionId ? null : state.currentExecutionId,
        currentStepName: stillExecuting ? state.currentStepName : null,
      };
    });
  },

  setCurrentExecution: (executionId: string | null) => {
    set({ currentExecutionId: executionId });
  },

  // Approval management
  addApprovalRequest: (request: ApprovalRequest) => {
    set((state) => ({
      pendingApprovals: [...state.pendingApprovals, request],
    }));
    console.log(
      `[PlaybookStore] Approval request added: ${request.id} for step "${request.step.name}"`
    );
  },

  removeApprovalRequest: (requestId: string) => {
    set((state) => ({
      pendingApprovals: state.pendingApprovals.filter((r) => r.id !== requestId),
    }));
    console.log(`[PlaybookStore] Approval request removed: ${requestId}`);
  },

  getApprovalByExecution: (executionId: string) => {
    return get().pendingApprovals.find((r) => r.executionId === executionId);
  },

  // Step results
  addStepResult: (executionId: string, result: StepResult) => {
    set((state) => {
      const executions = { ...state.activeExecutions };
      const execution = executions[executionId];

      if (!execution) {
        console.warn(
          `[PlaybookStore] Cannot add step result to ${executionId}: execution not found`
        );
        return state;
      }

      const existingIndex = execution.results.findIndex((r) => r.stepId === result.stepId);
      const newResults =
        existingIndex >= 0
          ? execution.results.map((r, i) => (i === existingIndex ? result : r))
          : [...execution.results, result];

      const updated: PlaybookExecution = {
        ...execution,
        results: newResults,
        updatedAt: new Date().toISOString(),
      };

      // Update current step index if this is the next step
      if (result.stepId) {
        const playbook = get().playbooks.find((p) => p.id === execution.playbookId);
        if (playbook) {
          const stepIndex = playbook.steps.findIndex((s) => s.id === result.stepId);
          if (stepIndex >= 0 && stepIndex >= execution.currentStepIndex) {
            updated.currentStepIndex = stepIndex + 1;
          }
        }
      }

      executions[executionId] = updated;
      return { activeExecutions: executions };
    });
  },

  getStepResult: (executionId: string, stepId: string) => {
    const execution = get().activeExecutions[executionId];
    return execution?.results.find((r) => r.stepId === stepId);
  },
}));

// Selector hooks for optimized re-renders
export const usePlaybooks = () => usePlaybookStore((state) => state.playbooks);
export const usePlaybooksByCategory = (category: string) =>
  usePlaybookStore((state) => state.playbooks.filter((p) => p.category === category));
export const useActiveExecutions = () =>
  usePlaybookStore((state) => Object.values(state.activeExecutions));
export const usePendingApprovals = () => usePlaybookStore((state) => state.pendingApprovals);
export const useCurrentExecution = () =>
  usePlaybookStore((state) =>
    state.currentExecutionId ? state.activeExecutions[state.currentExecutionId] : null
  );
export const useIsExecuting = () => usePlaybookStore((state) => state.isExecuting);
