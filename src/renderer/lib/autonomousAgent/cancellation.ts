/**
 * Cooperative cancellation for background autonomy.
 *
 * The autonomous loop, the playbook engine and workflow rules can all be
 * running a long observe → plan → execute sequence when the user presses Stop,
 * Pause, or turns proactive monitoring off. Clearing a timer is not enough:
 * an in-flight cycle has already awaited a model reply and is about to call a
 * tool. This module is the contract EVERY such operation checks.
 *
 * The three states are deliberately distinct, because "stopped" alone hides the
 * one transition that matters:
 *
 *   active               — new operations may start
 *   cancelling-in-flight — cancellation requested; an already-started operation
 *                          is completing. Nothing new may start, but a database
 *                          transaction that is already committed is never
 *                          interrupted (that would be unsafe, not prompt).
 *   cancelled            — every tracked operation has settled
 *
 * A `CancellationToken` is created for one run generation. Stop/pause cancels
 * it; a new run (start/resume) creates a fresh one. `begin()` refuses once
 * cancellation is requested, and each operation releases its lease in a
 * `finally`, so the final state is deterministic even when an operation throws.
 */

export type CancellationPhase = 'active' | 'cancelling-in-flight' | 'cancelled';

export interface CancellationStatus {
  phase: CancellationPhase;
  reason: string | null;
  requestedAt: number | null;
  cancelledAt: number | null;
  inFlight: number;
}

export class AutonomyCancelledError extends Error {
  readonly reason: string;

  constructor(reason: string) {
    super(`Operation cancelled (${reason}) — nothing was changed.`);
    this.name = 'AutonomyCancelledError';
    this.reason = reason;
  }
}

export interface CancellationLease {
  readonly label: string;
  /** Release this operation's lease. Idempotent. */
  complete(): void;
}

export interface CancellationTokenOptions {
  /** Called on every phase transition, so a surface can show the real state. */
  onChange?: (status: CancellationStatus) => void;
}

export class CancellationToken {
  private phase: CancellationPhase = 'active';
  private reason: string | null = null;
  private requestedAt: number | null = null;
  private cancelledAt: number | null = null;
  private inFlight = 0;
  private readonly onChange?: (status: CancellationStatus) => void;
  private readonly waiters: Array<(status: CancellationStatus) => void> = [];

  constructor(readonly name: string, options: CancellationTokenOptions = {}) {
    this.onChange = options.onChange;
  }

  /**
   * Request cancellation. Returns immediately; the token becomes `cancelled`
   * only when the last in-flight operation calls `complete()`.
   */
  cancel(reason: string): void {
    if (this.phase !== 'active') return;
    this.reason = reason;
    this.requestedAt = Date.now();
    this.phase = this.inFlight > 0 ? 'cancelling-in-flight' : 'cancelled';
    if (this.phase === 'cancelled') this.cancelledAt = Date.now();
    this.emit();
  }

  isCancelled(): boolean {
    return this.phase !== 'active';
  }

  isComplete(): boolean {
    return this.phase === 'cancelled';
  }

  getStatus(): CancellationStatus {
    return {
      phase: this.phase,
      reason: this.reason,
      requestedAt: this.requestedAt,
      cancelledAt: this.cancelledAt,
      inFlight: this.inFlight,
    };
  }

  /**
   * Reserve the right to start one operation. Throws `AutonomyCancelledError`
   * when cancellation has been requested, so a caller cannot start work after
   * the stop/pause/disabling decision.
   */
  begin(label: string): CancellationLease {
    if (this.phase !== 'active') {
      throw new AutonomyCancelledError(this.reason ?? 'cancelled');
    }
    this.inFlight += 1;
    let released = false;
    return {
      label,
      complete: () => {
        if (released) return;
        released = true;
        this.inFlight = Math.max(0, this.inFlight - 1);
        if (this.phase === 'cancelling-in-flight' && this.inFlight === 0) {
          this.phase = 'cancelled';
          this.cancelledAt = Date.now();
          this.emit();
          for (const resolve of this.waiters.splice(0)) resolve(this.getStatus());
        } else {
          // Only emit for an in-flight count change while active/cancelling so
          // a surface can distinguish "still finishing" from "nothing running".
          this.emit();
        }
      },
    };
  }

  /** Resolves when every tracked operation has settled. */
  whenComplete(): Promise<CancellationStatus> {
    if (this.phase === 'cancelled') return Promise.resolve(this.getStatus());
    return new Promise((resolve) => this.waiters.push(resolve));
  }

  /** Assert before starting a model/tool operation. */
  throwIfCancelled(): void {
    if (this.phase !== 'active') {
      throw new AutonomyCancelledError(this.reason ?? 'cancelled');
    }
  }

  /** Run one operation under a lease. Refuses to start after cancellation. */
  async run<T>(label: string, operation: () => Promise<T>): Promise<T> {
    const lease = this.begin(label);
    try {
      return await operation();
    } finally {
      lease.complete();
    }
  }

  private emit(): void {
    try {
      this.onChange?.(this.getStatus());
    } catch {
      // Observability must never break cancellation.
    }
  }
}

/**
 * The user-facing refusal for a cancelled tool/model operation. The trailing
 * contract sentence is load-bearing: `wasApplied()` reads it, so a cancelled
 * operation can never be reported as a successful write.
 */
export function cancellationRefusal(scope = 'operation'): {
  content: string;
  metadata: { notApplied: true; cancelled: true };
} {
  return {
    content: `Cancelled before the ${scope} started — nothing was changed.`,
    metadata: { notApplied: true, cancelled: true },
  };
}
