/**
 * Autonomous Agent — "Atlas mode" Main Controller
 *
 * Singleton that runs a persistent observe → plan → execute → report loop.
 *
 * Architecture decisions:
 *
 *  1. RATE-LIMIT SHORT-CIRCUIT — 60s tick only calls AI when window is open.
 *
 *  2. DEFERRED TRIGGER QUEUE (Fix B) — Reactive triggers that arrive while
 *     rate-limited are queued in `pendingTriggers`. The next interval tick
 *     drains them before running the normal full scan.
 *
 *  3. EVENT-DRIVEN REACTIVE CYCLES — Subscribes to DATA_CHANGED_EVENT.
 *     Data changes trigger targeted per-project cycles (debounced 5s).
 *
 *  4. URGENCY-ORDERED PROCESSING + MULTI-ACTION (Fix F) — Projects sorted by
 *     urgency score. High-urgency projects (score > 9) allow 2 actions/cycle.
 *
 *  5. CLOUD-FIRST PLANNING WITH LOCAL FALLBACK (Fix A, in planningLayer).
 *
 *  6. DEDUP VIA HISTORY + NOTE SPAM GUARD (Fix E, in planningLayer).
 *
 *  7. SESSION OVERRIDE (Fix G) — User can direct agent focus for the session.
 */

import { observeProject, observeAllProjects, detectPortfolioPatterns, detectPortfolioOverload } from './observationLayer';
import { generatePlan, autonomousUsesCloud } from './planningLayer';
import { executePlan, resetSessionCount, canExecuteNow } from './executionLayer';
import { reportResult, generateAgentDailyDigest, digestAlreadySentToday } from './reportingLayer';
import { getAnsweredQuestions, markQuestionExecuted, saveQuestion } from './agentQuestionService';
import { deliverAtlasMessage } from './atlasMessenger';
import { eventBus } from '../eventBus';
import { ollamaService } from '../ollamaService';
import { DATA_CHANGED_EVENT } from '../toolExecutor';
import type {
  AgentGoal,
  AgentLoopState,
  AgentPlan,
  ProactivePauseReason,
  ProactiveRuntimeStatus,
} from './types';
import { STORAGE_KEYS } from './types';
import { appLog, appError, appWarn } from '../../store/useLogStore';
import { validateAlertMessage } from './alertQuality';
import { useProjectHealthStore } from '../../store/useProjectHealthStore';
import { tauriAdapter } from '../tauriAdapter';
import { useAiSettingsStore, hasAiSettingsHydrationFailed } from '../../store/useAiSettingsStore';
import { useAutonomousAgentStore } from '../../store/useAutonomousAgentStore';
import { isTestProviderActive } from '../testProviderOverride';
import { decideAutonomyStart } from './startDecision';
import {
  CancellationToken,
  AutonomyCancelledError,
  type CancellationStatus,
} from './cancellation';
import { checkRepeat } from './repeatGuard';
import { runDueMissions } from './intentRunner';
import { isManageableProject, lifecycleOf } from '../projectLifecycle';
import { startEventTriggers, stopEventTriggers } from './eventTriggers';
import { setPlaybookRuntimeStatusProvider } from '../playbooks/automaticExecutionGate';
import {
  pollInbox,
  renderInboxMatchesForPrompt,
  isPollDue,
  MIN_POLL_MINUTES as INBOX_MIN_POLL_MINUTES,
  type InboxMatch,
} from '../inboxWatcher';
import {
  pollCalendar,
  renderCalendarMatchesForPrompt,
  clearCalendarRecommendations,
  isCalendarPollDue,
  MIN_POLL_MINUTES as CALENDAR_MIN_POLL_MINUTES,
  type CalendarMatch,
} from '../calendarWatcher';
import { runCommunicationIntelligence } from '../communications/pipeline';
import {
  DURABLE_KEYS,
  hydrateDurable,
  readDurable,
  writeDurable,
} from '../durableState';

const STARTUP_DELAY_MS = 15_000;
const REACTIVE_DEBOUNCE_MS = 5_000;
const DEFAULT_GOAL_DESCRIPTION =
  'Monitor all projects: flag overdue tasks, surface stalled items, ensure upcoming deadlines are tracked, and create follow-up actions for anything blocked';

class AutonomousAgent {
  private static instance: AutonomousAgent | null = null;

  private loopState: AgentLoopState = 'stopped';
  private loopIntervalId: ReturnType<typeof setTimeout> | null = null;
  private goals: AgentGoal[] = [];
  private isPaused = false;
  /**
   * WHICH pause this is. `manual` is an operator decision and must survive any
   * inactivity timer; `automatic` is the proactive loop standing down while the
   * operator works in Atlas. The old single boolean could not tell them apart,
   * so a Dashboard Pause silently auto-resumed after the configured delay.
   */
  private pauseReason: ProactivePauseReason | null = null;
  private lastUserActivityTime = Date.now();
  private autoResumeTimerId: ReturnType<typeof setTimeout> | null = null;
  private isLoopRunning = false;
  private activityUnsubscribers: Array<() => void> = [];
  private consecutiveErrors = 0;
  private lastUrgencyScore = 0;

  /** Fix G: User-provided session-level directive injected into every planning prompt */
  private sessionOverride: string | null = null;

  /** Fix B: Reactive triggers that arrived while rate-limited, drained on next tick */
  private pendingTriggers = new Set<string>();

  private reactiveTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private dataChangedListener: ((e: Event) => void) | null = null;

  /** Inbox watcher: last poll, and the matches held for the next planning cycle. */
  private lastInboxPollAt = 0;
  private inboxMatches: InboxMatch[] = [];
  /** The last inbox read, kept for the communications ledger (one read, two consumers). */
  private lastInboxPoll: Awaited<ReturnType<typeof pollInbox>> | null = null;

  /** Calendar watcher: last poll, and the matches held for the next planning cycle. */
  private lastCalendarPollAt = 0;
  private calendarMatches: CalendarMatch[] = [];
  /** The last calendar read, kept for the communications ledger. */
  private lastCalendarPoll: Awaited<ReturnType<typeof pollCalendar>> | null = null;

  /**
   * The communications pipeline must not overlap itself: a slow cloud call
   * finishing after the next tick would analyse the same message twice.
   */
  private communicationPipelineRunning = false;

  /**
   * Provider entry ids whose meaning is now carried by a validated analysis.
   * Bounded, because the watcher's window is bounded: an id older than the
   * current lookback window can no longer appear anyway.
   */
  private interpretedCommunicationExternalIds = new Set<string>();

  // Self-trigger cooldown — when Atlas acts on a project, suppress reactive
  // cycles from that project's data-change events for 90s. This prevents
  // Atlas from re-observing changes IT just made (update_task emits DATA_CHANGED_EVENT,
  // which would otherwise immediately trigger another planning cycle for the same project).
  private lastAtlasActionByProject = new Map<string, number>();
  private readonly SELF_TRIGGER_COOLDOWN_MS = 90_000;

  /**
   * One cancellation token per run generation. Stop/pause cancels it; a new
   * start/resume creates a fresh one. In-flight work keeps its lease so a
   * committed database transaction is never interrupted unsafely, while every
   * NEW model/tool operation is refused at the boundary.
   */
  private cycleCancellation: CancellationToken | null = null;
  private cancellationStatus: CancellationStatus = {
    phase: 'cancelled',
    reason: 'not-running',
    requestedAt: null,
    cancelledAt: null,
    inFlight: 0,
  };
  private settingsUnsubscribe: (() => void) | null = null;

  private constructor() {
    this.loadGoals();
    // Durable goal hydration is started by `initializeAutonomousAgent()`, never
    // here: a module-level DB read would make importing the App graph perform
    // operational IPC before the startup gate resolves.
  }

  /**
   * Goals are a user-authored monitoring definition, not a view preference.
   * Mirror them to app_state so a restart/reinstall/restore cannot silently
   * change what Atlas works on. The database wins on read.
   */
  async hydrateGoalsFromDurable(): Promise<void> {
    try {
      await hydrateDurable(DURABLE_KEYS.autonomousGoals);
      const raw = readDurable(DURABLE_KEYS.autonomousGoals);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          this.goals = parsed.filter(
            (g: any) => g && typeof g.id === 'string' && typeof g.description === 'string',
          ) as AgentGoal[];
          localStorage.setItem(STORAGE_KEYS.goals, JSON.stringify(this.goals));
          eventBus.emit('agent:goal_created', { goals: this.goals.length });
          return;
        }
      }
      // First run after the upgrade: adopt the existing localStorage goals.
      if (this.goals.length > 0) {
        await writeDurable(DURABLE_KEYS.autonomousGoals, JSON.stringify(this.goals));
      }
    } catch (e) {
      // A failed hydration must not delete the local cache; the next save
      // retries the mirror.
      appWarn('[AutonomousAgent]', 'Could not hydrate durable goals', { error: String(e) });
    }
  }

  static getInstance(): AutonomousAgent {
    if (!AutonomousAgent.instance) {
      AutonomousAgent.instance = new AutonomousAgent();
    }
    return AutonomousAgent.instance;
  }

  // ── Public API ────────────────────────────────────────────────────────────

  getLoopState(): AgentLoopState { return this.loopState; }
  getGoals(): AgentGoal[] { return [...this.goals]; }
  isActive(): boolean { return this.loopState !== 'stopped' && this.loopState !== 'paused'; }
  getSessionOverride(): string | null { return this.sessionOverride; }
  getPauseReason(): ProactivePauseReason | null { return this.pauseReason; }

  /**
   * The one runtime status the Dashboard renders and the native harness reads.
   * `disabled` comes from the ONE permission (`autonomousAgentEnabled`), never
   * from this object's own guess, and an in-flight cancellation is reported
   * ahead of a paused label so "still finishing" is never shown as "settled".
   */
  getRuntimeStatus(): ProactiveRuntimeStatus {
    let enabled = false;
    try {
      enabled = useAiSettingsStore.getState().autonomousAgentEnabled === true;
    } catch {
      enabled = false;
    }
    if (!enabled) return 'disabled';
    if (this.loopState === 'stopped') return 'stopped';
    if (this.getCancellationStatus().phase === 'cancelling-in-flight') return 'cancelling';
    if (this.isPaused) {
      return this.pauseReason === 'automatic' ? 'auto-paused' : 'manual-paused';
    }
    return 'running';
  }

  /** Fix G: Set a directive that is prepended to every planning prompt this session. */
  setSessionOverride(text: string | null): void {
    if (text && text.length > 2000) {
      this.sessionOverride = text.substring(0, 2000) + '... [truncated]';
    } else {
      this.sessionOverride = text?.trim() || null;
    }
    appLog('[AutonomousAgent]', `Session override ${this.sessionOverride ? 'set' : 'cleared'}`);
  }

  start(): void {
    if (this.loopState !== 'stopped') return;

    // EVERY start request passes the one decision function — a direct caller,
    // the settings subscription, the Dashboard toggle and App boot all get the
    // same fail-closed answer (unreadable settings, test-provider suppression,
    // or an explicit OFF).
    const decision = decideAutonomyStart(
      useAiSettingsStore.getState().autonomousAgentEnabled,
      hasAiSettingsHydrationFailed(),
      isTestProviderActive(),
    );
    if (!decision.start) {
      appLog('[AutonomousAgent]', `Not starting — ${decision.reason ?? 'disabled'}`);
      return;
    }

    appLog('[AutonomousAgent]', 'Starting autonomous agent (Atlas mode)');
    this.subscribeToSettings();
    this.loopState = 'idle';
    this.isPaused = false;
    this.pauseReason = null;
    this.beginCancellationRun();
    resetSessionCount();
    this.subscribeToUserActivity();
    this.subscribeToDataChanges();
    // ATLAS_EVOLUTION_PLAN.md Delivery 5 — semantic event triggers live under the
    // SAME lifecycle as the loop that evaluates commitments. Started here (not at
    // module load) so a disabled agent really is disabled, and stopped in `stop()`.
    startEventTriggers();

    if (this.goals.filter((g) => g.status === 'active').length === 0) {
      this.addGoal('*', DEFAULT_GOAL_DESCRIPTION);
      appLog('[AutonomousAgent]', 'Auto-created default "Monitor all" goal');
    }

    // v3.79.36 — automatic Playbook execution asks THIS runtime for its status.
    // Published only after start-up succeeded, so a throw above cannot leave a
    // provider claiming `running`. No provider (agent never started, acceptance
    // boot) reads as unknown and fails closed. Cleared in `stop()`.
    setPlaybookRuntimeStatusProvider(() => this.getRuntimeStatus());

    // Startup: first cycle after 15s, then dynamic self-scheduling via tickInterval
    setTimeout(() => void this.tickInterval(), STARTUP_DELAY_MS);
    eventBus.emit('agent:loop_state_changed', { state: this.loopState });
  }

  stop(): void {
    if (this.loopState === 'stopped') return;

    appLog('[AutonomousAgent]', 'Stopping autonomous agent');

    // Request cancellation FIRST, before clearing timers: an already-running
    // cycle may be between await points, and its next tool/model operation must
    // be refused. Its lease keeps the token at `cancelling-in-flight` until the
    // current database operation has settled.
    this.cycleCancellation?.cancel('stop');

    if (this.loopIntervalId) { clearTimeout(this.loopIntervalId); this.loopIntervalId = null; }
    if (this.autoResumeTimerId) { clearTimeout(this.autoResumeTimerId); this.autoResumeTimerId = null; }

    for (const timer of this.reactiveTimers.values()) clearTimeout(timer);
    this.reactiveTimers.clear();
    this.pendingTriggers.clear();
    this.lastAtlasActionByProject.clear();
    this.inboxMatches = [];
    this.lastInboxPollAt = 0;
    this.calendarMatches = [];
    this.lastCalendarPollAt = 0;
    this.sessionOverride = null;

    this.unsubscribeFromUserActivity();
    this.unsubscribeFromDataChanges();
    stopEventTriggers();
    // v3.79.36 — no running provider means no automatic Playbook execution.
    setPlaybookRuntimeStatusProvider(null);

    this.loopState = 'stopped';
    this.isPaused = false;
    this.pauseReason = null;
    eventBus.emit('agent:loop_state_changed', { state: this.loopState, pauseReason: null });
  }

  /**
   * Stand the proactive loop down.
   *
   * `reason` is REQUIRED to be explicit at the call site. A manual Pause never
   * schedules a resume, and an automatic pause never overwrites a manual one —
   * an operator decision outranks Atlas observing its own UI.
   */
  pause(reason: ProactivePauseReason = 'manual'): void {
    if (this.loopState === 'stopped') return;

    if (this.isPaused) {
      if (reason === 'automatic') {
        // The loop is already down. Record the activity (which extends the
        // inactivity window) but do not touch a manual decision.
        this.lastUserActivityTime = Date.now();
        if (this.pauseReason === 'automatic') this.scheduleAutoResume();
        return;
      }
      // Upgrading an automatic pause to a manual one is an operator decision.
      // Stop the event layer here too: the fresh-pause branch below does, and a
      // manual pause must mean "nothing background runs" whatever order the
      // pause arrived in.
      this.pauseReason = 'manual';
      stopEventTriggers();
      this.cancelAutoResume();
      eventBus.emit('agent:loop_state_changed', {
        state: this.loopState,
        pauseReason: this.pauseReason,
      });
      return;
    }

    this.isPaused = true;
    this.pauseReason = reason;
    this.loopState = 'paused';
    // A pause is a cancellation of THIS cycle. The loop keeps scheduling ticks
    // (so auto-resume works), but no new model/tool operation from the paused
    // cycle may start.
    this.cycleCancellation?.cancel(reason === 'manual' ? 'manual-pause' : 'auto-pause');
    if (reason === 'manual') {
      // A MANUAL pause is the operator saying "stop background work". Event
      // triggers are part of that commitment layer, so they stop too — otherwise
      // a Watch would still fire while every surface says monitoring is paused.
      // An AUTOMATIC pause (an interactive turn) deliberately keeps them: a
      // short pause must not drop a watch notification.
      stopEventTriggers();
      this.cancelAutoResume();
      appLog('[AutonomousAgent]', 'Paused manually — will stay paused until resumed');
    } else {
      this.scheduleAutoResume();
      appLog('[AutonomousAgent]', 'Paused automatically for an interactive Atlas turn');
    }
    eventBus.emit('agent:loop_state_changed', {
      state: this.loopState,
      pauseReason: this.pauseReason,
    });
  }

  /**
   * Resume proactive work.
   *
   * Automatic resume is deliberately narrow: it applies only to an AUTOMATIC
   * pause, and only when `decideAutonomyStart()` still permits a start (the
   * permission is explicitly on, settings are readable, no isolated provider).
   * A manual pause, Stop or OFF is never overridden.
   */
  resume(trigger: 'manual' | 'automatic' = 'manual'): void {
    if (!this.isPaused) return;

    if (trigger === 'automatic') {
      if (this.pauseReason !== 'automatic') {
        appLog('[AutonomousAgent]', 'Automatic resume refused — the pause was manual');
        return;
      }
      let decision: ReturnType<typeof decideAutonomyStart>;
      try {
        decision = decideAutonomyStart(
          useAiSettingsStore.getState().autonomousAgentEnabled,
          hasAiSettingsHydrationFailed(),
          isTestProviderActive(),
        );
      } catch {
        decision = { start: false, reason: 'hydration_failed' };
      }
      if (!decision.start) {
        appLog(
          '[AutonomousAgent]',
          `Automatic resume refused — monitoring is not explicitly enabled (${decision.reason ?? 'disabled'})`,
        );
        this.stop();
        return;
      }
    }

    this.isPaused = false;
    this.pauseReason = null;
    this.loopState = 'idle';
    this.beginCancellationRun();
    // Restore the event layer a manual pause stopped. Idempotent, and harmless
    // for an automatic resume where it never stopped.
    startEventTriggers();
    this.cancelAutoResume();
    appLog(
      '[AutonomousAgent]',
      trigger === 'automatic' ? 'Resumed after inactivity' : 'Resumed manually',
    );
    eventBus.emit('agent:loop_state_changed', { state: this.loopState, pauseReason: null });
  }

  addGoal(projectId: string, description: string): AgentGoal {
    // The Dashboard's wildcard is `*`; the old model tool sent `global`, which
    // the loop then tried to observe as a project id. One canonical spelling,
    // and it does not widen project scope (`*` is the existing portfolio goal).
    const canonicalProjectId = !projectId || projectId === 'global' ? '*' : projectId;
    const goal: AgentGoal = {
      id: `goal_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      projectId: canonicalProjectId, description,
      status: 'active',
      createdAt: Date.now(), updatedAt: Date.now(),
      steps: [],
    };
    this.goals.push(goal);
    this.persistGoals();
    eventBus.emit('agent:goal_created', { goalId: goal.id, projectId, description }, projectId);
    appLog('[AutonomousAgent]', `Goal added: "${description.slice(0, 60)}" → project ${projectId}`);
    return goal;
  }

  removeGoal(goalId: string): void {
    this.goals = this.goals.filter((g) => g.id !== goalId);
    this.persistGoals();
  }

  completeGoal(goalId: string): void {
    const goal = this.goals.find((g) => g.id === goalId);
    if (goal) {
      goal.status = 'completed';
      goal.updatedAt = Date.now();
      this.persistGoals();
      eventBus.emit('agent:goal_completed', { goalId }, goal.projectId);
    }
  }

  setEnabled(enabled: boolean): void {
    if (enabled && this.loopState === 'stopped') this.start();
    else if (!enabled && this.loopState !== 'stopped') this.stop();
  }

  /** The live cancellation contract, for the Dashboard and native acceptance. */
  getCancellationStatus(): CancellationStatus {
    return this.cycleCancellation?.getStatus() ?? this.cancellationStatus;
  }

  /**
   * Settings are one source of truth: an OFF from Settings must stop the runtime
   * as surely as an OFF from the Dashboard. Subscribe once, when the loop first
   * starts, so a module loaded late still observes later changes.
   */
  private subscribeToSettings(): void {
    if (this.settingsUnsubscribe) return;
    this.settingsUnsubscribe = useAiSettingsStore.subscribe((state, prev) => {
      if (state.autonomousAgentEnabled === prev.autonomousAgentEnabled) return;
      try {
        useAutonomousAgentStore.setState({ isEnabled: state.autonomousAgentEnabled });
      } catch {
        // Store may not be ready during teardown; the runtime decision below
        // is the authoritative one.
      }
      if (!state.autonomousAgentEnabled) {
        appLog('[AutonomousAgent]', 'Proactive monitoring turned off in Settings — stopping');
        this.stop();
      } else if (this.loopState === 'stopped') {
        this.start();
      }
    });
  }

  private beginCancellationRun(): void {
    this.cycleCancellation = new CancellationToken('autonomous-cycle', {
      onChange: (status) => this.publishCancellationStatus(status),
    });
    this.publishCancellationStatus(this.cycleCancellation.getStatus());
  }

  private publishCancellationStatus(status: CancellationStatus): void {
    this.cancellationStatus = status;
    try {
      useAutonomousAgentStore.getState().setCancellationState?.(status);
    } catch {
      // Store may not be ready; the token remains the source of truth.
    }
    eventBus.emit('agent:cancellation_state', status);
  }

  /** A refusal for the loop's own checkpoints (not a tool result). */
  private cycleBlocked(token: CancellationToken | null): boolean {
    if (!token) return true;
    if (this.loopState === 'stopped' || this.isPaused) return true;
    if (token.isCancelled()) return true;
    return false;
  }

  // ── Interval tick ──────────────────────────────────────────────────────────

  /** Compute the next loop delay based on the observed urgency score. */
  private computeNextInterval(urgencyScore: number): number {
    if (urgencyScore === 0) return 10_800_000; // 3 h: all quiet
    if (urgencyScore < 5)  return 7_200_000;  // 2 h: minor items noted
    if (urgencyScore < 10) return 5_400_000;  // 1.5 h: real work items present
    if (urgencyScore < 15) return 3_600_000;  // 1 h: several overdue items
    return 2_100_000;                          // 35 min: critical stack
  }

  /**
   * `pollInboxIfDue`/`pollCalendarIfDue` only ever run at the top of a tick —
   * so a "check every 30 min" setting was silently overridden by the urgency
   * ladder above the moment a project went quiet (urgency 0 → next tick in 3h,
   * during which Outlook is never even looked at). That defeats the watchers
   * on exactly the projects where an unexpected message would matter most.
   * Clamp the computed delay to the shortest ENABLED watcher interval so the
   * promised cadence actually holds; a watcher's own `isPollDue`/
   * `isCalendarPollDue` still gates the real Outlook read against its floor.
   */
  private clampToWatcherIntervals(delay: number): number {
    try {
      const { inboxWatchEnabled, inboxWatchMinutes, calendarWatchEnabled, calendarWatchMinutes } =
        useAiSettingsStore.getState();
      let clamped = delay;
      if (inboxWatchEnabled) {
        clamped = Math.min(clamped, Math.max(INBOX_MIN_POLL_MINUTES, Number(inboxWatchMinutes) || 30) * 60_000);
      }
      if (calendarWatchEnabled) {
        clamped = Math.min(clamped, Math.max(CALENDAR_MIN_POLL_MINUTES, Number(calendarWatchMinutes) || 60) * 60_000);
      }
      return clamped;
    } catch {
      return delay; // settings unavailable — fall back to the urgency-only delay
    }
  }

  /**
   * Main interval tick — drains pending triggers, then runs a full scan.
   * Self-schedules the next tick with a dynamic delay based on last urgency.
   */
  private async tickInterval(): Promise<void> {
    if (this.loopState === 'stopped') return;

    const token = this.cycleCancellation;
    if (!token || token.isCancelled()) {
      // Paused (or cancelled) but not stopped: keep the cadence so auto-resume
      // gets a tick. A stopped loop has already cleared its timer.
      this.scheduleNextTick();
      return;
    }

    // ONE OWNER: time-based commitments (one-shot reminders and Routines) are
    // evaluated by `commitmentRuntime.ts` on the application heartbeat, so they
    // fire even when proactive monitoring is OFF. Do NOT call the intent runner
    // here — two production callers would evaluate the same due row twice, and
    // this loop may not run at all. Missions are different: they are a proactive
    // responsibility and stay in this loop (below).

    // Delivery 6 — the Mission fallback sweep. A Mission is a persistent
    // responsibility, so it must not depend on receiving every ephemeral event:
    // this also serves STARTUP RECOVERY, evaluating any Mission whose target
    // changed while the app was closed from canonical database state. Runs
    // before the rate-limit gate for the same reason due reminders do — it costs
    // no planning call and dropping it silently is what makes a commitment
    // untrustworthy.
    try {
      const missions = await runDueMissions();
      if (missions.evaluated > 0) {
        appLog('[AutonomousAgent]', 'Missions evaluated (fallback sweep)', {
          evaluated: missions.evaluated,
          fired: missions.fired,
          expired: missions.expired,
          failed: missions.failed,
        });
      }
    } catch (e) {
      appError('[AutonomousAgent]', 'Mission fallback sweep failed', { error: String(e) });
    }
    if (this.cycleBlocked(token)) {
      this.scheduleNextTick();
      return;
    }

    // Look for new mail and upcoming meetings before planning, so anything
    // that just arrived is part of THIS cycle's reasoning rather than next
    // hour's. Costs no model call — it is string matching over what Outlook
    // already has — so it runs on its own cadence independently of the
    // planning rate limit.
    await this.pollInboxIfDue();
    if (this.cycleBlocked(token)) {
      this.scheduleNextTick();
      return;
    }
    await this.pollCalendarIfDue();
    if (this.cycleBlocked(token)) {
      this.scheduleNextTick();
      return;
    }

    // …then turn what they read into durable evidence, project associations and
    // (only then) bounded analysis with proposals. This runs BEFORE the
    // rate-limit gate for the same reason due intents do: the Outlook read has
    // already been paid for, and a lane that spends no planning budget must not
    // be dropped for one.
    await this.runCommunicationIntelligence();

    if (this.cycleBlocked(token)) {
      this.scheduleNextTick();
      return;
    }

    if (!canExecuteNow() || this.isPaused) {
      this.scheduleNextTick();
      return;
    }

    if (this.pendingTriggers.size > 0) {
      const ids = [...this.pendingTriggers];
      this.pendingTriggers.clear();
      appLog('[AutonomousAgent]', `Draining ${ids.length} pending trigger(s): ${ids.join(', ')}`);
      for (const pid of ids) {
        await this.runLoopCycle(pid === '*' ? null : pid);
        if (!canExecuteNow()) break;
      }
      this.scheduleNextTick();
      return;
    }

    // Generate daily digest on first tick of a new day
    if (!digestAlreadySentToday()) {
      void generateAgentDailyDigest(true);
    }

    await this.runLoopCycle(null);
    this.scheduleNextTick();
  }

  private scheduleNextTick(): void {
    if (this.loopState === 'stopped') return;
    const delay = this.clampToWatcherIntervals(this.computeNextInterval(this.lastUrgencyScore));
    appLog('[AutonomousAgent]', `Next cycle in ${Math.round(delay / 1000)}s (urgency=${this.lastUrgencyScore})`);
    if (this.loopIntervalId) clearTimeout(this.loopIntervalId);
    this.loopIntervalId = setTimeout(() => void this.tickInterval(), delay);
    try {
      const agentStore = useAutonomousAgentStore.getState();
      agentStore.setCurrentInterval?.(delay);
      agentStore.setLastUrgencyScore?.(this.lastUrgencyScore);
    } catch { /* store may not be ready */ }
  }

  // ── Main Loop ──────────────────────────────────────────────────────────────

  /**
   * Live Communications Intelligence: persist what the watchers read, associate
   * it with a project, analyse what is trusted, and raise proposals.
   *
   * Guarded by an in-flight flag rather than by its own timer: it must never
   * overlap itself (a slow cloud call plus the next tick would double-analyse),
   * and it must run on the SAME cadence as the read that feeds it.
   *
   * `interpretedIds` is the one piece of state planning needs: a message whose
   * meaning is now carried by a validated analysis is not re-shown to the model
   * as raw prose, because that is how the same mail gets acted on twice by two
   * different paths.
   */
  private async runCommunicationIntelligence(): Promise<void> {
    if (this.communicationPipelineRunning) return;
    const inbox = this.lastInboxPoll;
    const calendar = this.lastCalendarPoll;
    if (!inbox?.ok && !calendar?.ok) return;

    this.communicationPipelineRunning = true;
    try {
      const result = await runCommunicationIntelligence({
        inbox,
        calendar,
        // Background analysis has its OWN opt-in (the watcher settings), not a
        // chat grant. The pipeline verifies that setting again at dispatch and
        // mints a bounded, batch-scoped grant; it never prompts and never
        // borrows an interactive conversation grant.
        analysisAuthorization: { source: 'background' },
      });
      for (const externalId of result.interpretedExternalIds) {
        this.interpretedCommunicationExternalIds.add(externalId);
      }
      if (result.proposalsCreated > 0) {
        appLog('[AutonomousAgent]', `Communications: ${result.proposalsCreated} proposed update(s) await the user`, {
          analyzed: result.analyzed,
          superseded: result.proposalsSuperseded,
        });
      }
    } catch (e) {
      appError('[AutonomousAgent]', 'Communications pipeline failed', { error: String(e) });
    } finally {
      this.communicationPipelineRunning = false;
    }
  }

  /**
   * Check Outlook for mail concerning a live project, at most every
   * `inboxWatchMinutes`. Matches are held for the planning cycle to reason
   * about; the watcher itself never writes anything to a register.
   */
  private async pollInboxIfDue(): Promise<void> {
    const { inboxWatchEnabled, inboxWatchMinutes } = useAiSettingsStore.getState();
    if (!inboxWatchEnabled) return;

    if (!isPollDue(this.lastInboxPollAt, inboxWatchMinutes)) return;
    this.lastInboxPollAt = Date.now();

    try {
      // The window is a CURSOR, not a duration. `pollInbox` reads from the last
      // safe cursor however far back that is, one page at a time, and only
      // advances the cursor when a batch proves the window was covered. A closed
      // app therefore catches up completely rather than reading the newest page
      // and calling it done — and a batch cap leaves a durable continuation the
      // next cycle resumes. See `communications/sync.ts`.
      const result = await pollInbox({ intervalMinutes: inboxWatchMinutes });

      if (!result.ok && result.messages.length === 0) {
        // A closed Outlook is the normal case, not an incident — log it once
        // per poll and carry on rather than nagging or disabling the feature.
        appLog('[AutonomousAgent]', 'Inbox poll skipped', { reason: result.reason });
        return;
      }

      // The rows are persisted by the catch-up itself (exactly-once by provider
      // identity) so the evidence exists whether or not anything is concluded
      // from it. ONE Outlook read, two consumers.
      this.lastInboxPoll = result;
      this.inboxMatches = result.matches;
      if (result.sync?.catchUpIncomplete) {
        appLog('[AutonomousAgent]', 'Inbox catch-up incomplete — continuing next cycle', {
          reason: result.sync.catchUpReason,
          batches: result.sync.batches,
          fetched: result.sync.fetched,
          gapHours: result.sync.gapHours,
        });
      }
      if (result.matches.length > 0) {
        appLog('[AutonomousAgent]', `Inbox: ${result.matches.length} new message(s) concern a live project`);
        // Anything that just arrived deserves a look now, not at the next
        // scheduled tick — this is the "consultant answered at 16:40" case.
        for (const m of result.matches) this.pendingTriggers.add(m.projectId);
      }
    } catch (e) {
      appError('[AutonomousAgent]', 'Inbox poll failed', { error: String(e) });
    }
  }

  /**
   * Check Outlook Calendar for meetings concerning a live project, at most
   * every `calendarWatchMinutes`. Matches are RECOMMENDATIONS held for the
   * planning cycle to report to the user; the watcher never writes to Dagatal
   * and never asks the model to. The only route that writes provider occurrence
   * identity is the calendar sync preview and approval route, and the executor
   * refuses an autonomous `create_event` derived from a recommendation.
   */
  private async pollCalendarIfDue(): Promise<void> {
    const { calendarWatchEnabled, calendarWatchMinutes } = useAiSettingsStore.getState();
    if (!calendarWatchEnabled) {
      // No watcher, no live recommendation — and no stale guard left behind.
      clearCalendarRecommendations();
      return;
    }

    if (!isCalendarPollDue(this.lastCalendarPollAt, calendarWatchMinutes)) return;
    this.lastCalendarPollAt = Date.now();

    try {
      // The whole 14-day window is read, paging past the reader's per-call cap,
      // so a dense calendar cannot hide its later meetings behind a page limit.
      const result = await pollCalendar({ daysAhead: 14, maxItemsPerBatch: 50 });

      if (result.meetings.length === 0 && !result.ok) {
        appLog('[AutonomousAgent]', 'Calendar poll skipped', { reason: result.reason });
        return;
      }

      this.lastCalendarPoll = result;
      this.calendarMatches = result.matches;
      if (result.matches.length > 0) {
        appLog('[AutonomousAgent]', `Calendar: ${result.matches.length} upcoming meeting(s) concern a live project`);
        for (const m of result.matches) this.pendingTriggers.add(m.projectId);
      }
    } catch (e) {
      appError('[AutonomousAgent]', 'Calendar poll failed', { error: String(e) });
    }
  }

  private async runLoopCycle(reactiveProjectId: string | null): Promise<void> {
    if (this.isLoopRunning || this.isPaused || this.loopState === 'stopped') return;

    if (!canExecuteNow()) return;

    if (!this.cycleCancellation) this.beginCancellationRun();
    const cancellation = this.cycleCancellation;
    if (!cancellation || cancellation.isCancelled()) return;
    // Reserve this cycle as ONE in-flight operation. Stop/pause keeps the token
    // at `cancelling-in-flight` until the current tool transaction has settled.
    let cycleLease: ReturnType<CancellationToken['begin']> | null = null;
    try {
      cycleLease = cancellation.begin('loop-cycle');
    } catch (err) {
      if (err instanceof AutonomyCancelledError) return;
      throw err;
    }

    // Engine for the loop is governed by autonomousAgentEngine (independent of chat).
    const cloudMode = autonomousUsesCloud();

    if (!cloudMode && ollamaService.isQueueBusy) {
      appLog('[AutonomousAgent]', 'Ollama busy — skipping cycle');
      return;
    }

    const activeGoals = this.goals.filter((g) => g.status === 'active');
    if (activeGoals.length === 0) return;

    this.isLoopRunning = true;

    try {
      // ── 0. Process answered questions from previous cycles ─────────────────
      try {
        const answered = await getAnsweredQuestions();
        for (const q of answered) {
          if (q.answer === 'yes') {
            appLog('[AutonomousAgent]', `Executing approved question: ${q.question.slice(0, 60)}`);
            const proposedArgs = (() => { try { return JSON.parse(q.proposedArgs); } catch { return {}; } })();
            const syntheticPlan: AgentPlan = {
              goalId: `q_${q.id}`,
              steps: [{
                id: `step_q_${q.id}`,
                toolName: q.proposedTool,
                args: proposedArgs,
                status: 'pending',
              }],
              reasoning: `User approved: ${q.question}`,
              priority: 2,
              action: 'execute',
            };
            const result = await executePlan(syntheticPlan, q.projectId);
            reportResult(syntheticPlan, result, q.projectId, q.projectName);
          } else {
            appLog('[AutonomousAgent]', `User declined question: ${q.question.slice(0, 60)}`);
          }
          await markQuestionExecuted(q.id);
        }
      } catch (qErr) {
        appError('[AutonomousAgent]', 'Failed to process answered questions', { error: String(qErr) });
      }

      if (this.cycleBlocked(cancellation)) return;

      const hasWildcard = activeGoals.some((g) => g.projectId === '*');

      // Single observeAllProjects() call (shared for project-id resolution + portfolio context)
      let crossProjectContext: string | null = null;
      let projectIds: string[];

      if (reactiveProjectId) {
        projectIds = [reactiveProjectId];
      } else if (hasWildcard) {
        // One call — used for both ordering and portfolio context summary
        const allObs = await observeAllProjects();
        if (this.cycleBlocked(cancellation)) return;

        // Push health scores to store for Dashboard visibility
        useProjectHealthStore.getState().updateAll(
          allObs.map((o) => ({
            projectId: o.projectId,
            projectName: o.projectName,
            healthScore: o.healthScore,
            urgencyScore: o.urgencyScore,
            updatedAt: Date.now(),
          }))
        );

        // Evaluate playbook threshold triggers against fresh observation data.
        // v3.79.36 — the cycle's cancellation token reaches the gate and the
        // tool boundary, so a pause/stop after this call starts stops the
        // fire-and-forget evaluation instead of letting it write.
        try {
          const { getPlaybookEngine } = await import('../playbooks');
          const engine = getPlaybookEngine();
          if (engine) {
            void engine.evaluateThresholds(allObs, cancellation).catch((pbErr) => {
              appWarn('[AutonomousAgent]', 'Playbook threshold evaluation failed', {
                error: String(pbErr),
              });
            });
          }
        } catch (pbErr) {
          appLog('[AutonomousAgent]', 'PlaybookEngine threshold evaluation skipped: ' + String(pbErr));
        }

        // Evaluate custom workflow rules
        try {
          const { evaluateRules } = await import('./ruleEngine');
          void evaluateRules(allObs, cancellation);
        } catch (ruleErr) {
          appLog('[AutonomousAgent]', 'Rule engine evaluation skipped: ' + String(ruleErr));
        }

        const specificIds = new Set(
          activeGoals.filter((g) => g.projectId !== '*').map((g) => g.projectId)
        );
        const prioritised = allObs
          .filter((o) => o.urgencyScore > 0 || specificIds.has(o.projectId))
          .map((o) => o.projectId);
        projectIds = [...new Set([...specificIds, ...prioritised])].slice(0, 8);

        // Build portfolio context from the same data — no second call
        const top3 = allObs.filter((o) => o.urgencyScore > 0).slice(0, 3);
        const portfolioPatterns = detectPortfolioPatterns(allObs);
        const overloadLines = detectPortfolioOverload(allObs);
        if (top3.length > 0 || portfolioPatterns.length > 0 || overloadLines.length > 0) {
          const lines: string[] = [];
          if (top3.length > 0) {
            lines.push('Top urgent projects:');
            for (const o of top3) {
              lines.push(
                `  • ${o.projectName}: urgency=${o.urgencyScore} | ` +
                `overdue=${o.taskSummary.overdue} | stalled=${o.stalledItems} | ` +
                `overdueRFIs=${o.rfiSummary.overdueCount}` +
                (o.financeHealth?.overrun ? ` | OVER BUDGET +${o.financeHealth.variancePercent}%` : '')
              );
            }
          }
          if (portfolioPatterns.length > 0) {
            lines.push('Portfolio patterns detected:');
            for (const pattern of portfolioPatterns) {
              lines.push(`  ⚠ ${pattern}`);
            }
          }
          if (overloadLines.length > 0) {
            lines.push('Possible assignee overload (cross-project):');
            for (const line of overloadLines) {
              lines.push(`  ⚠ ${line}`);
            }
            lines.push('  → Consider re-balancing workload: use update_task to reassign, or send_telegram_message to flag to PM.');
          }
          crossProjectContext = lines.join('\n');
        }
      } else {
        projectIds = [...new Set(activeGoals.map((g) => g.projectId))];
      }

      // Fix F: track actions taken this cycle; allow more for urgent projects
      let actionsThisCycle = 0;
      let maxActionsThisCycle = 1;
      let maxUrgencyThisCycle = 0;

      for (const projectId of projectIds) {
        if (this.cycleBlocked(cancellation)) break;

        // ── 0. Lifecycle authority ────────────────────────────────────────
        // The loop's own gate. A goal or a watcher trigger can name a project
        // that has been Frozen or Closed since it was written — goals outlive
        // lifecycle changes — so the check is made per cycle, per project, not
        // once when the goal was created. Reading the row fresh is deliberate:
        // a freeze that lands between two cycles must take effect on the next
        // one, and `project:get` is a primary-key read.
        const lifecycleRow = await tauriAdapter
          .invoke<{ name?: string; lifecycle?: string; status?: string } | null>('project:get', projectId)
          .catch(() => null);
        if (lifecycleRow && !isManageableProject(lifecycleRow)) {
          appLog(
            '[AutonomousAgent]',
            `Skipping "${lifecycleRow.name ?? projectId}" — lifecycle is ${lifecycleOf(lifecycleRow)}${
              lifecycleOf(lifecycleRow) === 'active' ? ` (status: ${lifecycleRow.status ?? 'unknown'})` : ''
            }; Atlas does not manage it`
          );
          continue;
        }

        const projectGoals = activeGoals.filter(
          (g) => g.projectId === projectId || g.projectId === '*'
        );
        if (projectGoals.length === 0) continue;

        // ── 1. Observe ────────────────────────────────────────────────────
        this.loopState = 'observing';
        eventBus.emit('agent:loop_state_changed', { state: this.loopState });
        const observation = await observeProject(projectId);
        if (this.cycleBlocked(cancellation)) break;

        // Fix F: bump max if urgency is high
        if (observation.urgencyScore > 9) maxActionsThisCycle = 2;
        if (observation.urgencyScore > maxUrgencyThisCycle) maxUrgencyThisCycle = observation.urgencyScore;

        if (observation.urgencyScore === 0 && observation.taskSummary.total > 0) {
          appLog('[AutonomousAgent]', `"${observation.projectName}" is healthy — skipping`);
          continue;
        }

        // ── 2. Plan ───────────────────────────────────────────────────────
        this.loopState = 'planning';
        eventBus.emit('agent:loop_state_changed', { state: this.loopState });
        const plan: AgentPlan | null = await generatePlan(
          observation,
          projectGoals,
          this.sessionOverride,
          crossProjectContext,
          observation.urgencyScore,
          renderInboxMatchesForPrompt(this.inboxMatches, projectId, this.interpretedCommunicationExternalIds) +
            renderCalendarMatchesForPrompt(this.calendarMatches, projectId)
        );
        if (this.cycleBlocked(cancellation)) break;
        if (!plan) continue;

        // ── 3. Execute (or ask for confirmation) ─────────────────────────
        this.loopState = 'executing';
        eventBus.emit('agent:loop_state_changed', { state: this.loopState });

        // Atlas Asks user for confirmation before acting
        if (plan.action === 'ask' && plan.question) {
          // The question is MODEL-AUTHORED prose shown directly to the user, so it
          // needs the same quality gate every outbound alert already passes. It had
          // none. On the live Ölgerðin loop that produced an approval card reading
          // "setja yfirferðarhæfi (revise) á alla 5 stöðluðar verkefnisstökvör um 8
          // daga óuppfættið" — "verkefnisstökvör" and "óuppfættið" are not Icelandic
          // words, and a user cannot act on a question they cannot parse.
          //
          // Suppressing beats showing word-salad: the finding is not lost, because
          // the loop re-observes the same state next cycle and gets another attempt
          // at phrasing it. `alertQuality` is imported rather than reimplemented —
          // its repetition thresholds were tuned against real Icelandic alerts and a
          // second copy would drift away from them.
          const questionCheck = validateAlertMessage(plan.question);
          if (!questionCheck.ok) {
            appWarn(
              '[AutonomousAgent]',
              'Suppressed an unreadable confirmation question: ' + questionCheck.reason,
              { project: observation.projectName, question: plan.question }
            );
            continue;
          }

          const step = plan.steps[0];
          const questionId = `q_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
          try {
            await saveQuestion({
              id: questionId,
              projectId,
              projectName: observation.projectName,
              question: plan.question,
              context: plan.reasoning,
              proposedTool: step?.toolName || '',
              proposedArgs: JSON.stringify(step?.args || {}),
            });
            // Presence-aware delivery — chat bubble at the desk, Telegram when
            // away (see atlasMessenger.ts). Telegram replies of "yes"/"no" resolve
            // the most recent pending question regardless of the outbound message's
            // exact wording (telegram_bot.rs), so this doesn't depend on channel.
            try {
              await deliverAtlasMessage({
                text: `Atlas needs your confirmation: ${plan.question}`,
                project: observation.projectName,
                reason: plan.reasoning,
              });
            } catch {
              // Delivery optional — question still saved for in-app answer
            }
            appLog('[AutonomousAgent]', `Asked user: ${plan.question.slice(0, 80)}`);
            // Log as approval_needed so AtlasTodayCard counts it
            reportResult(
              plan,
              // Same rule: `approval_needed` is classified from the metadata flag,
              // not from the content text. Without it this was logged as `failed`.
              { success: false, content: 'approval_needed: question sent to user', metadata: { requiresApproval: true } },
              projectId,
              observation.projectName
            );
          } catch (qErr) {
            appError('[AutonomousAgent]', 'Failed to save question', { error: String(qErr) });
          }
          continue;
        }

        // Check per-project autopilot flag — bypasses approval gates when ON
        const projectMeta = await tauriAdapter.invoke<{ metadata?: unknown }>('project:get', projectId).catch(() => null);
        const autopilotEnabled = (projectMeta?.metadata as Record<string, unknown> | null)?.autopilot === true;

        // Dedup identical steps within a single plan. The planner occasionally
        // emits the same action twice (e.g. two update_task steps on the same
        // task). Without this, a high-urgency 2-action cycle would execute AND
        // log the same write twice — the "two of everything at the same minute"
        // the action history showed. Multi-action is for two DIFFERENT actions.
        const seenStepSigs = new Set<string>();
        const uniqueSteps = plan.steps.filter((s) => {
          // Two `update_*` steps targeting the SAME record within one cycle are always
          // redundant (the second write just overwrites the first) — collapse them on
          // target alone, ignoring trivial arg differences. Other tools keep the full
          // arg signature so two genuinely different creates aren't lost.
          const targetsSameRecord = s.toolName.startsWith('update_') && !!s.relatedTaskId;
          const sig = targetsSameRecord
            ? `${s.toolName}|${s.relatedTaskId}`
            : `${s.toolName}|${s.relatedTaskId ?? ''}|${JSON.stringify(s.args ?? {})}`;
          if (seenStepSigs.has(sig)) return false;
          seenStepSigs.add(sig);
          return true;
        });

        // Execute each unique step in the plan (multi-action plans have > 1 step)
        let rateLimitHit = false;
        for (const planStep of uniqueSteps) {
          if (actionsThisCycle >= maxActionsThisCycle) break;
          // Re-check immediately before every write step: a stop/pause that
          // landed during planning must not let one more tool call start.
          if (this.cycleBlocked(cancellation)) break;

          // Cross-cycle repeat guard. `uniqueSteps` above only collapses
          // duplicates WITHIN one plan; nothing stopped the next cycle from
          // re-issuing the identical write 35 minutes later, which is how one
          // task came to be "updated" 15 times with an identical result. The
          // planning prompt asks the model not to repeat itself and the model
          // ignores it — the note path already learned that. Suppress here, and
          // log it as skipped so the behaviour stays visible.
          const repeat = checkRepeat(planStep, projectId);
          if (repeat.blocked) {
            appLog('[AutonomousAgent]', 'Suppressed repeat action', {
              tool: planStep.toolName,
              priorCount: repeat.priorCount,
              reason: repeat.reason,
            });
            reportResult(
              { ...plan, steps: [planStep] },
              // `metadata.skipped` is what BOTH readers classify on: the action log
              // (reportingLayer) and the toast gate (useAgentNotifications). Without
              // it a deliberate suppression was recorded as `failed` and shown as
              // "Agent action failed" — the guard working correctly, reported as a bug.
              { success: false, content: `Skipped — ${repeat.reason}`, metadata: { skipped: true } },
              projectId,
              observation.projectName
            );
            continue;
          }

          const singleStepPlan = { ...plan, steps: [planStep] };
          // Steps 2+ are within an authorized multi-action cycle — skip the
          // inter-cycle rate limit so the second action actually executes.
          const isWithinCycle = actionsThisCycle > 0;
          const result = await executePlan(
            singleStepPlan,
            projectId,
            autopilotEnabled,
            isWithinCycle,
            cancellation,
          );

          // ── 4. Report ─────────────────────────────────────────────────
          this.loopState = 'reporting';
          eventBus.emit('agent:loop_state_changed', { state: this.loopState });
          reportResult(singleStepPlan, result, projectId, observation.projectName);

          if (result.content.includes('Rate limited') || result.content.includes('limit reached')) {
            appLog('[AutonomousAgent]', 'Rate limit hit — ending cycle');
            rateLimitHit = true;
            break;
          }

          if (result.success) {
            actionsThisCycle++;
            this.consecutiveErrors = 0;
            // Record when Atlas last acted on this project — used to suppress
            // self-triggered reactive cycles (Atlas change → DATA_CHANGED_EVENT → re-plan).
            this.lastAtlasActionByProject.set(projectId, Date.now());
            appLog('[AutonomousAgent]', `Action ${actionsThisCycle}/${maxActionsThisCycle} complete (step ${uniqueSteps.indexOf(planStep) + 1}/${uniqueSteps.length})`);
          }
        }

        if (rateLimitHit) break;
        if (actionsThisCycle >= maxActionsThisCycle) break;
      }
      this.consecutiveErrors = 0;
      this.lastUrgencyScore = maxUrgencyThisCycle;
    } catch (err) {
      appError('[AutonomousAgent]', 'Loop cycle error', { error: String(err) });
      this.consecutiveErrors++;
      if (this.consecutiveErrors >= 3) {
        eventBus.emit('agent:error' as any, {
          message: `${this.consecutiveErrors} consecutive errors. Last: ${String(err).slice(0, 120)}`,
          since: Date.now(),
        });
      }
    } finally {
      // Completing the lease is what turns `cancelling-in-flight` into
      // `cancelled`; it never rolls back or interrupts the transaction that is
      // already committed, it only declares that no further work may start.
      cycleLease?.complete();
      // `stop()` may have set the state while this cycle was awaiting; TS's
      // narrowing from the entry guard cannot see that, so compare on string.
      this.loopState =
        (this.loopState as string) === 'stopped' ? 'stopped' : this.isPaused ? 'paused' : 'idle';
      this.isLoopRunning = false;
      eventBus.emit('agent:loop_state_changed', { state: this.loopState });
    }
  }

  // ── Event-driven reactive cycles ──────────────────────────────────────────

  private subscribeToDataChanges(): void {
    this.dataChangedListener = (e: Event) => {
      const detail = (e as CustomEvent).detail as { type: string; id?: string; projectId?: string };
      if (!detail) return;
      // React to ALL project-data changes — including the construction PM registers
      // (rfi, risk, change_order, submittal, transmittal, email_intel). These are the
      // highest-urgency signals for an engineering PM agent: a newly logged critical
      // risk or overdue RFI should prompt Atlas to re-observe promptly, not wait for
      // the next scheduled interval (up to 3h). 'all' covers bulk/cross-register changes.
      const reactiveTypes = [
        'task', 'project', 'event', 'note',
        'rfi', 'risk', 'change_order', 'submittal', 'transmittal', 'email_intel', 'meeting_minutes',
        'coordination',
        'all',
      ];
      if (!reactiveTypes.includes(detail.type)) return;

      const affectedProjectId = detail.projectId || '*';
      this.scheduleReactiveCycle(affectedProjectId);
    };

    if (typeof window !== 'undefined') {
      window.addEventListener(DATA_CHANGED_EVENT, this.dataChangedListener);
      appLog('[AutonomousAgent]', 'Subscribed to DATA_CHANGED_EVENT for reactive cycles');
    }
  }

  private unsubscribeFromDataChanges(): void {
    if (this.dataChangedListener && typeof window !== 'undefined') {
      window.removeEventListener(DATA_CHANGED_EVENT, this.dataChangedListener);
      this.dataChangedListener = null;
    }
  }

  private scheduleReactiveCycle(projectId: string): void {
    if (this.isPaused || this.loopState === 'stopped') return;

    // Self-trigger suppression: if Atlas itself just acted on this project
    // within the cooldown window, the DATA_CHANGED_EVENT was caused by Atlas —
    // not by an external change. Skip the reactive cycle to prevent the loop.
    const lastAtlasAction = this.lastAtlasActionByProject.get(projectId) ?? 0;
    if (Date.now() - lastAtlasAction < this.SELF_TRIGGER_COOLDOWN_MS) {
      appLog('[AutonomousAgent]', `Self-trigger suppressed for ${projectId} (Atlas acted ${Math.round((Date.now() - lastAtlasAction) / 1000)}s ago — cooldown ${this.SELF_TRIGGER_COOLDOWN_MS / 1000}s)`);
      return;
    }
    // Also check wildcard — if a specific-project change comes in but Atlas
    // recently acted on '*' (portfolio-wide), suppress to avoid portfolio thrash.
    const lastWildcard = this.lastAtlasActionByProject.get('*') ?? 0;
    if (projectId !== '*' && Date.now() - lastWildcard < this.SELF_TRIGGER_COOLDOWN_MS) {
      appLog('[AutonomousAgent]', `Self-trigger suppressed (wildcard atlas action ${Math.round((Date.now() - lastWildcard) / 1000)}s ago)`);
      return;
    }

    // Fix B: when rate-limited, queue rather than drop
    if (!canExecuteNow()) {
      this.pendingTriggers.add(projectId);
      appLog('[AutonomousAgent]', `Rate-limited — queued reactive trigger for: ${projectId}`);
      return;
    }

    const existing = this.reactiveTimers.get(projectId);
    if (existing) clearTimeout(existing);

    const timer = setTimeout(() => {
      this.reactiveTimers.delete(projectId);
      appLog('[AutonomousAgent]', `Reactive cycle triggered for project: ${projectId}`);
      void this.runLoopCycle(projectId === '*' ? null : projectId);
    }, REACTIVE_DEBOUNCE_MS);

    this.reactiveTimers.set(projectId, timer);
  }

  // ── User activity pause/resume ────────────────────────────────────────────

  private subscribeToUserActivity(): void {
    // THE signal: a real operator turn in Global or Notebook Atlas. Emitted at
    // turn START by the two UI surfaces through `atlasInteractionSignal.ts`.
    // This replaces the old `ai:action_taken` listener, which waited for an
    // event no production code ever emitted.
    const unsubInteractive = eventBus.on('atlas:interactive_activity', () => {
      this.noteInteractiveAtlasActivity();
    });
    // Any real mouse/key activity only extends the inactivity window. It must
    // NOT pause the loop: otherwise moving the mouse would suppress monitoring.
    const unsubActive = eventBus.on('app:user_active', () => {
      this.lastUserActivityTime = Date.now();
    });
    this.activityUnsubscribers = [unsubInteractive, unsubActive];
  }

  private unsubscribeFromUserActivity(): void {
    for (const unsub of this.activityUnsubscribers) unsub();
    this.activityUnsubscribers = [];
  }

  /**
   * A genuine interactive Atlas turn began. Stand the loop down promptly (before
   * any planned model call or write) and, if it is already automatically paused,
   * push the resume horizon out so a long conversation keeps it paused.
   */
  private noteInteractiveAtlasActivity(): void {
    this.lastUserActivityTime = Date.now();

    if (this.loopState === 'stopped') return;

    if (this.isPaused) {
      // Manual pause is the operator's decision and is left exactly as it is.
      if (this.pauseReason === 'automatic') this.scheduleAutoResume();
      return;
    }

    this.pause('automatic');
  }

  private scheduleAutoResume(waitMs?: number): void {
    this.cancelAutoResume();
    if (!this.isPaused || this.pauseReason !== 'automatic' || this.loopState === 'stopped') return;
    const configuredDelay = this.getAutoResumeDelayMs();
    const delay = waitMs ?? configuredDelay;
    this.autoResumeTimerId = setTimeout(() => {
      this.autoResumeTimerId = null;
      // Re-check the pause identity: a manual Pause may have arrived after this
      // timer was scheduled, and it must never be overridden.
      if (!this.isPaused || this.pauseReason !== 'automatic') return;
      const idleFor = Date.now() - this.lastUserActivityTime;
      if (idleFor < configuredDelay) {
        // Activity arrived without an interactive turn (e.g. mouse/key events);
        // wait out exactly the remainder, never a fresh full delay.
        this.scheduleAutoResume(configuredDelay - idleFor);
        return;
      }
      appLog('[AutonomousAgent]', 'Auto-resuming after inactivity');
      this.resume('automatic');
    }, delay);
  }

  private cancelAutoResume(): void {
    if (this.autoResumeTimerId) {
      clearTimeout(this.autoResumeTimerId);
      this.autoResumeTimerId = null;
    }
  }

  private getAutoResumeDelayMs(): number {
    try {
      const minutes: number = useAiSettingsStore.getState().autonomousAutoResumeMinutes || 2;
      return Math.max(30_000, minutes * 60_000);
    } catch {
      return 120_000;
    }
  }

  // ── Persistence ────────────────────────────────────────────────────────────

  private loadGoals(): void {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.goals);
      // (Durable reconciliation is async; see hydrateGoalsFromDurable.)
      this.goals = raw ? (JSON.parse(raw) as AgentGoal[]) : [];
    } catch {
      this.goals = [];
    }
  }

  private persistGoals(): void {
    let serialized = '';
    try {
      serialized = JSON.stringify(this.goals);
      localStorage.setItem(STORAGE_KEYS.goals, serialized);
    } catch {
      // Non-critical as a CACHE; the durable mirror below is the record.
    }
    if (serialized) {
      void writeDurable(DURABLE_KEYS.autonomousGoals, serialized).catch((e) => {
        appWarn('[AutonomousAgent]', 'Could not persist goals to the durable record', {
          error: String(e),
        });
      });
    }
  }
}

export const autonomousAgent = AutonomousAgent.getInstance();
