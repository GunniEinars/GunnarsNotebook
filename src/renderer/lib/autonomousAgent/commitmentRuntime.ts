/**
 * The app-level runtime that makes time-based commitments fire while the app is
 * running — independently of proactive AI monitoring.
 *
 * WHY THIS EXISTS
 * `schedule_reminder` has always written a durable `scheduled_intents` row, and
 * `intentRunner.runDueIntents()` has always known how to evaluate one. The only
 * production caller was `AutonomousAgent.tickInterval()`, which does not run
 * when `autonomousAgentEnabled` is false (the default). So a reminder could be
 * created, persisted and never fire.
 *
 * This module is NOT a scheduler, an agent or a planner. It subscribes to the
 * application's existing `timer:minute` heartbeat, starts that heartbeat
 * idempotently when nothing else has, and runs the EXISTING `runDueIntents()`.
 * The heartbeat already exists (`eventBus`), the durable claim/resolve/
 * reschedule contract already exists (Rust `scheduled_intent_*`), and delivery
 * already goes through `atlasMessenger`. Nothing is duplicated.
 *
 * SCOPE BOUNDARY — deliberately narrow:
 *   • one-shot deferred reminders and routines only (`runDueIntents`);
 *   • NOT Missions (`runDueMissions`), which remain in the autonomous loop;
 *   • NOT event-triggered commitments (`startEventTriggers`), which remain
 *     under `AutonomousAgent.start()`;
 *   • NOT inbox/calendar watchers, planning or any model call.
 * A due reminder is evaluated deterministically and costs no AI request.
 *
 * SINGLE OWNERSHIP: `AutonomousAgent.tickInterval()` no longer calls
 * `runDueIntents()`. This module is the one production owner, so enabling
 * proactive monitoring cannot evaluate the same time-based intent twice. The
 * Rust claim is still the final authority; the in-flight guard below simply
 * prevents overlapping local evaluations.
 */

import { eventBus } from '../eventBus';
import { appError, appLog } from '../../store/useLogStore';
import { runDueIntents, type IntentRunSummary } from './intentRunner';

const LOG_SCOPE = '[CommitmentRuntime]';

let unsubscribeHeartbeat: (() => void) | null = null;
let inFlight: Promise<IntentRunSummary> | null = null;

function emptySummary(): IntentRunSummary {
  return { evaluated: 0, fired: 0, expired: 0, failed: 0, deferred: 0, messages: [] };
}

/**
 * One evaluation pass, single-flight.
 *
 * Two heartbeats can land while the previous pass is still awaiting IPC or a
 * delivery. Overlapping passes could both read a `pending` row before either
 * claims it; the database claim would still stop a double action, but the second
 * pass would burn work on a decision already made. Skipping is safe because the
 * next minute tick re-reads the durable state.
 *
 * Exported so boot and tests can await it explicitly; production callers are
 * the heartbeat and `startCommitmentRuntime()`'s startup recovery.
 */
export async function runDueCommitments(now: number = Date.now()): Promise<IntentRunSummary> {
  if (inFlight) {
    appLog(LOG_SCOPE, 'Evaluation already in progress — heartbeat skipped');
    return emptySummary();
  }

  inFlight = (async () => {
    try {
      const summary = await runDueIntents(now);
      if (summary.evaluated > 0) {
        appLog(LOG_SCOPE, 'Commitments evaluated', {
          evaluated: summary.evaluated,
          fired: summary.fired,
          expired: summary.expired,
          failed: summary.failed,
          deferred: summary.deferred,
        });
      }
      return summary;
    } catch (e) {
      // `runDueIntents` already records its own per-intent failures; this catch
      // is the outer guard so a broken IPC surface cannot take the heartbeat down.
      appError(LOG_SCOPE, 'Commitment evaluation failed', { error: String(e) });
      return emptySummary();
    } finally {
      inFlight = null;
    }
  })();

  return inFlight;
}

/** True while a runtime pass owns the heartbeat. */
export function isCommitmentRuntimeRunning(): boolean {
  return unsubscribeHeartbeat !== null;
}

/**
 * Idempotent. Called once after durable state and the permission record are
 * ready (see `initializeAutonomousAgent`). A second call while running does
 * nothing — React StrictMode remounts and repeated boot wiring must not add a
 * second listener.
 *
 * The eventBus start is idempotent too. JARVIS also starts it at boot, so this
 * is a shared heartbeat, never a second timer system.
 */
export function startCommitmentRuntime(): void {
  if (unsubscribeHeartbeat) return;

  try {
    eventBus.start();
  } catch (e) {
    // The heartbeat may be unavailable in a constrained environment; the
    // subscription below still works if a caller emits manually, and the next
    // mount retries the start.
    appError(LOG_SCOPE, 'The application heartbeat could not be started', { error: String(e) });
  }

  unsubscribeHeartbeat = eventBus.on('timer:minute', () => {
    void runDueCommitments();
  });

  appLog(LOG_SCOPE, 'Started — time-based commitments run independently of proactive monitoring');

  // Startup recovery: while the app was closed, a reminder may have become due.
  // Run once immediately instead of waiting up to a minute, then on every tick.
  void runDueCommitments();
}

/**
 * Stop owning the heartbeat. Deliberately does NOT stop the shared `eventBus`
 * (JARVIS supervises its runs on the same tick), and does not cancel an
 * in-flight pass — that pass is let to settle so a half-claimed intent is
 * resolved or released by its own code rather than abandoned.
 */
export function stopCommitmentRuntime(): void {
  if (!unsubscribeHeartbeat) return;
  unsubscribeHeartbeat();
  unsubscribeHeartbeat = null;
  appLog(LOG_SCOPE, 'Stopped');
}
