/**
 * A failed READ retried with identical arguments inside one turn is not a
 * retry — it is a loop.
 *
 * Reported live, Notebook Atlas, one read-only question:
 *
 *   "Hvad er i nyjustu fundargerdinni fyrir G9? Ekki breyta neinu, bara svara."
 *
 * The model found the meeting-minutes record, passed its id to `read_artifact`,
 * and got "No artifact matches … Do NOT guess an id." It repeated the SAME
 * call twice more, verbatim, before giving up — three tool calls, no answer.
 *
 * This guard is deliberately narrow:
 *
 *   • READ tools only. A write is never suppressed: an explicitly authorised
 *     mutation that failed may legitimately be retried once its cause is fixed,
 *     and blocking it would be a safety rule deciding something it cannot know.
 *   • Same TURN only, keyed by the executor's `turnId`. Nothing is remembered
 *     across turns, so a later question is unaffected.
 *   • Same tool AND same normalised arguments. Pagination (`offset`, `page`,
 *     `cursor`) and any materially changed clue produce a different key.
 *   • Only after a FAILURE. A valid empty result — "No tasks found" for a
 *     project that genuinely has none — is not a failure and is never cached;
 *     a model may legitimately ask it again after a write.
 *   • Cleared when a write APPLIES in the same turn, because the state the read
 *     depended on may have changed.
 *
 * The suppression message names the tool, the failure class, and the way out
 * (a different tool, different arguments, or an honest answer), so it is a
 * correction rather than a silent drop.
 */

export interface ToolResultLike {
  content: string;
  metadata?: Record<string, any>;
}

export type ReadFailureClass = 'error' | 'not_found' | 'refused' | 'unavailable';

interface FailureRecord {
  failure: ReadFailureClass;
  count: number;
}

const MAX_FAILURES_PER_TURN = 64;
const MAX_TURNS = 8;

const failuresByTurn = new Map<string, Map<string, FailureRecord>>();

/**
 * Stable JSON: sorted object keys, so argument order cannot split one call in
 * two. A `JSON.stringify` replacer sorts every nested object without this module
 * defining a self-recursive helper (`noSelfRecursiveHelpers.test.ts` bans that
 * shape outright — a helper that calls itself unconditionally is how three
 * pages died with "Maximum call stack size exceeded").
 */
export function readCallFingerprint(name: string, args: unknown): string {
  let serialised: string;
  try {
    serialised = JSON.stringify(args ?? {}, (_key, value) => {
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        const sorted: Record<string, unknown> = {};
        for (const key of Object.keys(value as Record<string, unknown>).sort()) {
          sorted[key] = (value as Record<string, unknown>)[key];
        }
        return sorted;
      }
      return value;
    });
  } catch {
    serialised = String(args);
  }
  return `${name}|${serialised}`;
}

/**
 * Classify a read result as a FAILURE, or null when it is a legitimate answer
 * (including a genuine empty result).
 *
 * Structured signals win. The text fallbacks exist because several older read
 * handlers state a refusal in prose only — and the contract sentence
 * "Nothing was changed." is the same one `wasApplied()` reads.
 */
export function classifyReadFailure(result: ToolResultLike): ReadFailureClass | null {
  const metadata = result.metadata ?? {};
  const code = typeof metadata.outcomeCode === 'string' ? metadata.outcomeCode : '';
  if (metadata.isError === true) return 'error';
  if (metadata.notApplied === true) return 'refused';
  if (code === 'TARGET_NOT_FOUND' || code === 'AMBIGUOUS_TARGET') return 'not_found';
  if (code === 'TOOL_UNAVAILABLE' || code === 'PROVIDER_UNAVAILABLE' || code === 'EVIDENCE_UNAVAILABLE') {
    return 'unavailable';
  }
  if (code === 'TOOL_EXECUTION_FAILED' || code === 'READBACK_FAILED') return 'error';

  const text = String(result.content ?? '').trim();
  if (!text) return null;

  // A refusal that the handler marked only in prose.
  if (/^(failed to|error:)/i.test(text)) return 'error';
  if (/^(could not|cannot|can't)\b/i.test(text)) return 'error';
  if (
    /\b(no\s+\S+\s+matches?|no match(?:es)?|could not (?:be )?(?:read|found|resolved)|not found|does not exist|no longer exists)\b/i.test(
      text,
    )
  ) {
    return 'not_found';
  }
  if (/\bnothing was changed\.\s*$/i.test(text) && /(did not|do not|cannot|can't|refus)/i.test(text)) {
    return 'refused';
  }
  return null;
}

/**
 * Called BEFORE a read executes. Returns the suppression result, or null when
 * the call may run. Only the fingerprint recorded as failed is suppressed —
 * a changed argument is a new call.
 */
export function beforeReadCall(
  turnKey: string | undefined,
  name: string,
  args: unknown,
): ToolResultLike | null {
  if (!turnKey) return null;
  const turn = failuresByTurn.get(turnKey);
  if (!turn) return null;
  const record = turn.get(readCallFingerprint(name, args));
  if (!record) return null;

  record.count += 1;
  return {
    content:
      `I did not repeat "${name}" with the same arguments: this exact read already failed in this turn ` +
      `(${record.failure}). Repeating it cannot change the answer. ${
        record.failure === 'not_found'
          ? 'Use the correct record type and tool (a meeting-minutes id is read with read_meeting_minutes; a communication id with read_communication; a work product id with read_artifact), '
          : 'Try different arguments, a different read, '
      }or tell the user what could not be read and what you did find. Nothing was changed.`,
    metadata: {
      isError: true,
      notApplied: true,
      repeatedFailureSuppressed: true,
      repeatedReadFailure: { tool: name, failure: record.failure, attempts: record.count },
    },
  };
}

/** Called AFTER a read executes. Records only failures. */
export function afterReadCall(
  turnKey: string | undefined,
  name: string,
  args: unknown,
  result: ToolResultLike,
): void {
  if (!turnKey) return;
  const failure = classifyReadFailure(result);
  if (!failure) return;

  // Bound the store: at most N failures per turn, and at most M turns.
  if (failuresByTurn.size >= MAX_TURNS && !failuresByTurn.has(turnKey)) {
    const oldest = failuresByTurn.keys().next().value;
    if (oldest !== undefined) failuresByTurn.delete(oldest);
  }
  let turn = failuresByTurn.get(turnKey);
  if (!turn) {
    turn = new Map();
    failuresByTurn.set(turnKey, turn);
  }
  const key = readCallFingerprint(name, args);
  if (turn.size >= MAX_FAILURES_PER_TURN && !turn.has(key)) return;
  const existing = turn.get(key);
  if (existing) {
    existing.count += 1;
    existing.failure = failure;
  } else {
    turn.set(key, { failure, count: 1 });
  }
}

/** A write applied in this turn: the state a failed read depended on may have moved. */
export function clearTurnReadFailures(turnKey: string | undefined): void {
  if (!turnKey) return;
  failuresByTurn.delete(turnKey);
}

/** Test hook — module state must not leak between cases. */
export function __resetReadRetryGuardForTests(): void {
  failuresByTurn.clear();
}
