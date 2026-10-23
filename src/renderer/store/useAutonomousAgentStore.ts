/**
 * Autonomous Agent Store — Zustand
 *
 * Manages UI state for the autonomous agent:
 *   - Loop state display (synced from eventBus)
 *   - Active goals (synced from agent events)
 *   - Pending approvals (Fix C: persisted to SQLite across restarts)
 *   - Action log
 *   - Enable/disable toggle (canonical source: useAiSettingsStore.autonomousAgentEnabled)
 *   - Rate limit info
 *   - Session override (Fix G: user directive injected into every planning prompt)
 *
 * IMPORTANT: The "enabled" state has ONE source of truth:
 *   useAiSettingsStore.autonomousAgentEnabled
 * This store derives its `isEnabled` from AiSettingsStore and syncs
 * changes back to it.
 */

import { create } from 'zustand';
import type { AgentGoal, AgentLoopState, AgentActionLogEntry, AgentApprovalRequest, ProactivePauseReason } from '../lib/autonomousAgent/types';
import { getActionLog } from '../lib/autonomousAgent/reportingLayer';
import { getCurrentDailyActionCount, getCurrentSessionActionCount } from '../lib/autonomousAgent/executionLayer';
import { STORAGE_KEYS } from '../lib/autonomousAgent/types';
import { useAiSettingsStore } from './useAiSettingsStore';
import { tauriAdapter } from '../lib/tauriAdapter';
import { autonomousAgent } from '../lib/autonomousAgent/AutonomousAgent';
import type { CancellationStatus } from '../lib/autonomousAgent/cancellation';

function getAgent() {
  return autonomousAgent;
}

interface AgentErrorState {
  hasError: boolean;
  message: string | null;
  since: number | null;
}

interface AutonomousAgentState {
  // State
  loopState: AgentLoopState;
  /**
   * Why the loop is paused, or null when it is not. The Dashboard must show
   * "automatically paused" (will resume after inactivity) differently from
   * "manually paused" (will not), or the operator cannot tell which one Atlas
   * will honour.
   */
  pauseReason: ProactivePauseReason | null;
  activeGoals: AgentGoal[];
  actionLog: AgentActionLogEntry[];
  pendingApprovals: AgentApprovalRequest[];
  isEnabled: boolean;
  dailyActionCount: number;
  sessionActionCount: number;
  errorState: AgentErrorState;
  /** Fix G: User directive prepended to every planning prompt this session */
  sessionOverride: string | null;
  /** Dynamic loop interval in ms — updated after each cycle based on urgency */
  currentIntervalMs: number;
  /**
   * The live cancellation contract: active | cancelling-in-flight | cancelled.
   * The Dashboard renders it, and the native acceptance harness reads it, so
   * "stopped" is never confused with "still finishing one operation".
   */
  cancellationState: CancellationStatus;

  // Actions
  addGoal: (projectId: string, description: string) => void;
  removeGoal: (goalId: string) => void;
  completeGoal: (goalId: string) => void;
  toggleEnabled: () => void;
  setEnabled: (enabled: boolean) => void;
  setLoopState: (state: AgentLoopState) => void;
  setGoals: (goals: AgentGoal[]) => void;
  refreshActionLog: () => void;
  refreshCounts: () => void;
  refreshGoalsFromAgent: () => void;
  addApprovalRequest: (request: AgentApprovalRequest) => void;
  removeApprovalRequest: (id: string) => void;
  clearError: () => void;
  /** Fix G: Set user session directive; syncs to agent instance */
  setSessionOverride: (text: string | null) => void;
  /** Update the current loop interval displayed in the UI */
  setCurrentInterval: (ms: number) => void;
  /** Last urgency score computed by the observation layer */
  lastUrgencyScore: number;
  setLastUrgencyScore: (score: number) => void;
  setCancellationState: (status: CancellationStatus) => void;
}

export const useAutonomousAgentStore = create<AutonomousAgentState>((set, get) => ({
  // Initial state — isEnabled derived from AiSettingsStore (the canonical source)
  loopState: 'stopped',
  pauseReason: null,
  activeGoals: loadPersistedGoals(),
  actionLog: getActionLog(),
  pendingApprovals: [],
  isEnabled: useAiSettingsStore.getState().autonomousAgentEnabled,
  dailyActionCount: getCurrentDailyActionCount(),
  sessionActionCount: getCurrentSessionActionCount(),
  errorState: { hasError: false, message: null, since: null },
  sessionOverride: null,
  currentIntervalMs: 60_000,
  lastUrgencyScore: 0,
  cancellationState: {
    phase: 'cancelled',
    reason: 'not-running',
    requestedAt: null,
    cancelledAt: null,
    inFlight: 0,
  },

  // Actions
  addGoal: (projectId, description) => {
    const goal = getAgent().addGoal(projectId, description);
    set({ activeGoals: [...get().activeGoals, goal] });
  },

  removeGoal: (goalId) => {
    getAgent().removeGoal(goalId);
    set({ activeGoals: get().activeGoals.filter((g) => g.id !== goalId) });
  },

  completeGoal: (goalId) => {
    getAgent().completeGoal(goalId);
    set({
      activeGoals: get().activeGoals.map((g) =>
        g.id === goalId ? { ...g, status: 'completed' as const, updatedAt: Date.now() } : g
      ),
    });
  },

  toggleEnabled: () => {
    const newEnabled = !get().isEnabled;
    get().setEnabled(newEnabled);
  },

  setEnabled: (enabled) => {
    set({ isEnabled: enabled });
    // Sync to AiSettingsStore (canonical source of truth)
    useAiSettingsStore.getState().updateSettings({ autonomousAgentEnabled: enabled });
    // Sync to the actual agent
    getAgent().setEnabled(enabled);
  },

  setLoopState: (state) => {
    set({ loopState: state });
  },

  setGoals: (goals) => {
    set({ activeGoals: goals });
  },

  refreshActionLog: () => {
    set({ actionLog: getActionLog() });
  },

  refreshCounts: () => {
    set({
      dailyActionCount: getCurrentDailyActionCount(),
      sessionActionCount: getCurrentSessionActionCount(),
    });
  },

  refreshGoalsFromAgent: () => {
    const goals = getAgent().getGoals();
    set({ activeGoals: goals });
  },

  // Fix C: persist approval to SQLite on add
  addApprovalRequest: (request) => {
    // Idempotent by id: the tool executor re-emits a request it already raised
    // within its de-duplication window (one card per identical burst), and a
    // restored row must never be duplicated by a second boot read.
    set((state) => ({
      pendingApprovals: state.pendingApprovals.some((r) => r.id === request.id)
        ? state.pendingApprovals.map((r) => (r.id === request.id ? request : r))
        : [...state.pendingApprovals, request],
    }));
    // The Rust command takes ONE named argument (`approval: AgentApprovalInput`),
    // so the payload must be nested. It used to be sent flat, which Tauri
    // rejected on every call — silently, because the rejection was swallowed.
    // Nothing was ever persisted, so a pending approval vanished on restart.
    void tauriAdapter.invoke('agent_approval_save', {
      approval: {
        id: request.id,
        goalId: request.goalId,
        projectId: request.projectId,
        projectName: request.projectName ?? '',
        toolName: request.toolName,
        args: request.args,
        reasoning: request.reasoning,
        requestedAt: request.requestedAt,
        plan: request.plan,
      },
    }).catch((e) => {
      // Still shown in-memory, but a failure here is why a restart would lose
      // the decision — say so rather than leaving it invisible.
      console.warn('[AutonomousAgentStore] Failed to persist approval request:', e);
    });
  },

  // Fix C: delete from SQLite on remove
  removeApprovalRequest: (id) => {
    set((state) => ({
      pendingApprovals: state.pendingApprovals.filter((r) => r.id !== id),
    }));
    void tauriAdapter.invoke('agent_approval_delete', { id }).catch((e) =>
      console.warn('[AutonomousAgentStore] Failed to delete approval from DB:', e)
    );
  },

  clearError: () => {
    set({ errorState: { hasError: false, message: null, since: null } });
  },

  // Fix G: sync directive to the agent instance
  setSessionOverride: (text) => {
    const trimmed = text?.trim() || null;
    set({ sessionOverride: trimmed });
    getAgent().setSessionOverride(trimmed);
  },

  setCurrentInterval: (ms) => set({ currentIntervalMs: ms }),
  setLastUrgencyScore: (score) => set({ lastUrgencyScore: score }),
  setCancellationState: (status) => set({ cancellationState: status }),
}));

// ── One authoritative proactive switch ───────────────────────────────────────
//
// `useAiSettingsStore.autonomousAgentEnabled` is the canonical setting. The
// Dashboard's derived `isEnabled` must follow it even when the change came from
// Settings (the old store only synced its own toggle OUTWARD, so the Dashboard
// could show ON while the runtime was stopped). This subscription is also the
// runtime reaction: Settings OFF stops the agent immediately, Settings ON uses
// the same `decideAutonomyStart()` gate as every other start request.
useAiSettingsStore.subscribe((state, prev) => {
  if (state.autonomousAgentEnabled === prev.autonomousAgentEnabled) return;
  useAutonomousAgentStore.setState({ isEnabled: state.autonomousAgentEnabled });
  autonomousAgent.setEnabled(state.autonomousAgentEnabled);
});

// ── Fix C: Bootstrap approvals from SQLite on authorized init ─────────────────
//
// 2b-3B0-N3B-2B1A-R2 — module evaluation must be inert. The eager
// `void tauriAdapter.invoke('agent_approval_list', …)` that used to run here is
// gone; NORMAL startup calls `ensureAutonomousApprovalsLoaded()` explicitly, and
// FAILED/ACCEPTANCE/unresolved never read the approval list.

let _approvalsLoaded = false;
let _approvalsLoadPromise: Promise<void> | null = null;

/**
 * Load persisted pending approvals into the store.
 *
 * Single-flight: the first authorized caller performs the one
 * `agent_approval_list` read; every later or concurrent caller shares the SAME
 * promise. Importing this module does NOT call it (2b-3B0-N3B-2B1A-R2).
 */
// The process start boundary. A Playbook card created AFTER this instant
// belongs to a live in-memory run and must never be mistaken for a pre-restart
// orphan by a slow/retried load.
const APPROVALS_BOOT_AT = Date.now();

export function ensureAutonomousApprovalsLoaded(): Promise<void> {
  if (_approvalsLoaded) return Promise.resolve();
  if (!_approvalsLoadPromise) {
    _approvalsLoadPromise = tauriAdapter
      .invoke<AgentApprovalRequest[]>('agent_approval_list', undefined)
      .then((rows) => {
        const all = Array.isArray(rows) ? rows : [];
        // v3.79.36 — a Playbook run lives in memory only. A card that PREDATES
        // this process cannot be resumed and must be discarded. A card created
        // after boot belongs to a live run and is kept.
        const isPreBootPlaybook = (r: AgentApprovalRequest) =>
          String(r.goalId ?? '').startsWith('playbook:') &&
          Number(r.requestedAt ?? 0) < APPROVALS_BOOT_AT;
        const playbookOwned = all.filter(isPreBootPlaybook);
        for (const request of playbookOwned) {
          void tauriAdapter
            .invoke('agent_approval_delete', { id: request.id })
            .catch(() => {});
        }
        const live = all.filter((r) => !isPreBootPlaybook(r));
        // Merge, never replace: a card created while the read was in flight is
        // already in the store and must survive this load.
        const current = useAutonomousAgentStore
          .getState()
          .pendingApprovals.filter((r) => !isPreBootPlaybook(r));
        const merged = new Map<string, AgentApprovalRequest>();
        for (const request of [...current, ...live]) merged.set(request.id, request);
        useAutonomousAgentStore.setState({ pendingApprovals: [...merged.values()] });
        _approvalsLoaded = true;
      })
      .catch(() => {
        // SQLite not ready yet (schema v5 not migrated) — start with an empty
        // queue. Deliberately not marked loaded so an authorized retry may run.
      })
      .finally(() => {
        _approvalsLoadPromise = null;
      });
  }
  return _approvalsLoadPromise;
}

// ── Bridge: eventBus → Store ──────────────────────────────────────────────────

import { eventBus } from '../lib/eventBus';

eventBus.on('agent:loop_state_changed', (event) => {
  useAutonomousAgentStore.getState().setLoopState(event.data.state as AgentLoopState);
  useAutonomousAgentStore.setState({
    pauseReason: (event.data.pauseReason as ProactivePauseReason | null | undefined) ?? null,
  });
});

eventBus.on('agent:goal_created', (event) => {
  const store = useAutonomousAgentStore.getState();
  if (!store.activeGoals.some((g) => g.id === event.data.goalId)) {
    store.refreshGoalsFromAgent();
  }
});

eventBus.on('agent:goal_completed', (event) => {
  useAutonomousAgentStore.setState({
    activeGoals: useAutonomousAgentStore.getState().activeGoals.map((g) =>
      g.id === event.data.goalId ? { ...g, status: 'completed' as const, updatedAt: Date.now() } : g
    ),
  });
});

// Wire approval requests from executionLayer into the store
eventBus.on('agent:approval_required', (event) => {
  const request = event.data?.approvalRequest as AgentApprovalRequest | undefined;
  if (request) {
    useAutonomousAgentStore.getState().addApprovalRequest(request);
  }
});

// Wire agent error events
eventBus.on('agent:error' as any, (event) => {
  const { message, since } = event.data as { message: string; since: number };
  useAutonomousAgentStore.setState({
    errorState: { hasError: true, message, since },
  });
});

// ── Persistence helpers ────────────────────────────────────────────────────────

function loadPersistedGoals(): AgentGoal[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.goals);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}
