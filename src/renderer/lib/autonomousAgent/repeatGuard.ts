/**
 * Atlas must not do the same thing twice — it must escalate.
 *
 * The loop had one dedup that actually bites (`create_note`, added after the
 * note-spam incident with the comment "AI sometimes ignores the advisory text"),
 * a 6h window on Telegram alerts, and a within-plan collapse of duplicate steps.
 * Everything else relied on a line in the planning prompt:
 *
 *     AGENT HISTORY — RECENT ACTIONS (do NOT repeat these): …
 *
 * That is a request, not a rule, and the model ignored it. Replayed against the
 * live Menningarhúsið action log — 191 actions over ten weeks:
 *
 *   • 156 of 191 (82%) were `update_task`.
 *   • One task was updated **15 times** with an identical result summary; others
 *     14, 13, 9, 8, 7 and 5 times. On 18 June the same task was re-updated eight
 *     times in one day at exactly 35-minute intervals — the loop's own minimum
 *     cycle. Every cycle re-asserted a status the row already had.
 *   • Only 5 actions in ten weeks created anything new.
 *
 * So the agent was busy and the project did not move. That is the whole
 * difference between a chatbot that talks about a project and an operator that
 * runs one, and it is why this guard is a hard filter rather than a hint.
 *
 * The guard does two things, and the second matters more than the first:
 *
 *   1. **Suppress** an identical action inside the window.
 *   2. **Escalate** — once the same action has been attempted `STUCK_THRESHOLD`
 *      times and the condition that triggered it is still true, repeating is the
 *      wrong response. `getStuckActions()` feeds that back into the planning
 *      prompt so Atlas is told what it has already tried and asked to do
 *      something different, rather than being silently muzzled.
 *
 * Suppression is always logged as `skipped` with its reason. A silently dropped
 * action would hide exactly the behaviour this module exists to expose.
 */

import type { AgentStep } from './types';
import { getActionLog } from './reportingLayer';

/** How long an identical action stays suppressed, per tool family. */
const WINDOW_HOURS: Record<string, number> = {
  // A status/priority nudge on a row that already has that status changes
  // nothing. Once a day is generous.
  update_: 24,
  // Creating a register row twice is a duplicate record, which a human then has
  // to clean up. Hold these longer.
  create_: 72,
  // Alert text varies wording each time, so `alertQuality`'s text fingerprint
  // misses; 10 of 24 real alerts fired inside its own 6h window. Key on the
  // project instead of the prose.
  send_telegram_message: 12,
  // Files a NEW row in the Email Register, so it carries the same duplicate-record
  // cost as a `create_*` — a re-logged email is cleanup work for a human.
  log_email: 72,
};

const DEFAULT_WINDOW_HOURS = 24;

/** Attempts of the same action before repeating is treated as being stuck. */
export const STUCK_THRESHOLD = 3;

function windowHoursFor(toolName: string): number {
  if (WINDOW_HOURS[toolName] !== undefined) return WINDOW_HOURS[toolName];
  for (const prefix of Object.keys(WINDOW_HOURS)) {
    if (prefix.endsWith('_') && toolName.startsWith(prefix)) return WINDOW_HOURS[prefix];
  }
  return DEFAULT_WINDOW_HOURS;
}

/**
 * Identity of an action, ignoring wording.
 *
 * Deliberately coarse for writes: `update_task` on the same row is the same
 * action whether the model phrases the args differently or not — that variance
 * is what let 15 identical updates through. For `send_telegram_message` the
 * message text is excluded entirely, because the model rewrites the prose each
 * cycle while the underlying alert is the same one.
 */
export function actionFingerprint(step: AgentStep, projectId: string): string {
  const tool = step.toolName;
  const args = (step.args ?? {}) as Record<string, unknown>;

  if (tool === 'send_telegram_message') return `${tool}|${projectId}`;

  // Writes: the target row is the identity.
  const target =
    step.relatedTaskId ??
    (args.id as string | undefined) ??
    (args.targetName as string | undefined) ??
    (args.title as string | undefined) ??
    '';
  if (tool.startsWith('update_')) return `${tool}|${projectId}|${target}`;

  // Creates: title/subject identifies the row that would be produced.
  if (tool.startsWith('create_')) {
    const label = (args.title ?? args.subject ?? args.name ?? '') as string;
    return `${tool}|${projectId}|${String(label).trim().toLowerCase()}`;
  }

  // `link_entities` identity is the EDGE, not a row. Re-asserting the same
  // dependency is idempotent on the Rust side (`INSERT OR IGNORE`), but two
  // DIFFERENT edges recorded in one window are two distinct actions.
  if (tool === 'link_entities') {
    return `${tool}|${projectId}|${String(args.fromId ?? '')}->${String(args.toId ?? '')}`;
  }

  // A verb that files a new row without a `create_` prefix (`log_email`) still
  // needs a row identity. Without this the generic `target` chain below resolves
  // to '' for every call, collapsing every distinct email into ONE fingerprint
  // and suppressing all but the first for the whole window — the guard
  // over-suppressing is as wrong as it under-suppressing is.
  const filedLabel = (args.subject ?? args.name ?? '') as string;
  if (filedLabel) return `${tool}|${projectId}|${String(filedLabel).trim().toLowerCase()}`;

  return `${tool}|${projectId}|${target}`;
}

/**
 * Rebuild a fingerprint from a logged action.
 *
 * The log stores `argsSummary` as prose, not structured args, so the target is
 * recovered from `relatedTaskId` where present and from the `id: <uuid>` prefix
 * the summary happens to carry otherwise. When neither is available the entry
 * contributes only a tool+project match, which is the conservative direction:
 * it can under-match (allowing a repeat) but never over-match (blocking a
 * genuinely new action).
 */
function fingerprintOfLogEntry(entry: {
  toolName: string; projectId: string; relatedTaskId?: string; argsSummary: string; resultSummary: string;
}): string {
  const tool = entry.toolName;
  if (tool === 'send_telegram_message') return `${tool}|${entry.projectId}`;

  if (tool.startsWith('update_')) {
    const idFromArgs = /(?:^|[\s,])id:\s*([0-9a-f-]{6,})/i.exec(entry.argsSummary)?.[1] ?? '';
    const target = entry.relatedTaskId ?? idFromArgs;
    return `${tool}|${entry.projectId}|${target}`;
  }

  if (tool.startsWith('create_')) {
    // reportResult writes summaries like: Created task "Foo"  /  Created RFI "Bar"
    const label = /"([^"]+)"/.exec(entry.resultSummary)?.[1] ?? '';
    return `${tool}|${entry.projectId}|${label.trim().toLowerCase()}`;
  }

  // Same asymmetry as `actionFingerprint`: a verb that files a row without a
  // `create_` prefix must still be recoverable from the log, or the guard never
  // matches and the row can be filed again every cycle. `log_email` writes
  // `Logged email "<subject>" to the Email Register`, so the quoted label is the
  // subject — exactly what `actionFingerprint` keys on.
  const filedLabel = /"([^"]+)"/.exec(entry.resultSummary)?.[1];
  if (filedLabel) return `${tool}|${entry.projectId}|${filedLabel.trim().toLowerCase()}`;

  // `link_entities` logs no ids, so its edge cannot be rebuilt here and it
  // contributes only a tool+project match — i.e. it under-matches and a repeat
  // is allowed. That is the safe direction for this one verb specifically,
  // because the underlying write is idempotent.
  return `${tool}|${entry.projectId}|${entry.relatedTaskId ?? ''}`;
}

export interface RepeatVerdict {
  /** True when this exact action already succeeded inside its window. */
  blocked: boolean;
  /** How many times it has already succeeded inside the window. */
  priorCount: number;
  /** When it was last done. */
  lastAt: number | null;
  /** Human-readable reason, written into the action log when suppressed. */
  reason: string;
}

/**
 * Has this action already been done recently?
 *
 * Only successful actions count: a failed write did not change anything, so
 * retrying it is legitimate.
 */
export function checkRepeat(step: AgentStep, projectId: string, now: number = Date.now()): RepeatVerdict {
  const fp = actionFingerprint(step, projectId);
  const windowMs = windowHoursFor(step.toolName) * 60 * 60 * 1000;
  const cutoff = now - windowMs;

  const matches = getActionLog().filter(
    (e) =>
      e.result === 'success' &&
      e.timestamp >= cutoff &&
      fingerprintOfLogEntry(e) === fp
  );

  if (matches.length === 0) {
    return { blocked: false, priorCount: 0, lastAt: null, reason: '' };
  }

  const lastAt = Math.max(...matches.map((m) => m.timestamp));
  const hoursAgo = Math.max(0, (now - lastAt) / 3_600_000);
  const windowHours = windowHoursFor(step.toolName);

  return {
    blocked: true,
    priorCount: matches.length,
    lastAt,
    reason:
      `Already did this ${matches.length}× in the last ${windowHours}h ` +
      `(most recently ${hoursAgo < 1 ? 'under an hour' : `${Math.round(hoursAgo)}h`} ago). ` +
      (matches.length >= STUCK_THRESHOLD
        ? 'Repeating it has not resolved the underlying issue — escalate or change approach.'
        : 'Nothing changed, so repeating it is a no-op.'),
  };
}

export interface StuckAction {
  toolName: string;
  /** Row label as it appeared in the log, for the prompt. */
  label: string;
  attempts: number;
  lastAt: number;
}

/**
 * Actions this project has tried `STUCK_THRESHOLD`+ times without the triggering
 * condition clearing. Rendered into the planning prompt so the model is told
 * what has already failed to work — the difference between going quiet and
 * escalating.
 */
export function getStuckActions(projectId: string, daysBack = 7, now: number = Date.now()): StuckAction[] {
  const cutoff = now - daysBack * 24 * 60 * 60 * 1000;
  const buckets = new Map<string, { toolName: string; label: string; attempts: number; lastAt: number }>();

  for (const e of getActionLog()) {
    if (e.projectId !== projectId || e.result !== 'success' || e.timestamp < cutoff) continue;
    const fp = fingerprintOfLogEntry(e);
    const label = /"([^"]+)"/.exec(e.resultSummary)?.[1] ?? e.relatedTaskId ?? '(unnamed)';
    const cur = buckets.get(fp);
    if (cur) {
      cur.attempts += 1;
      cur.lastAt = Math.max(cur.lastAt, e.timestamp);
    } else {
      buckets.set(fp, { toolName: e.toolName, label, attempts: 1, lastAt: e.timestamp });
    }
  }

  return [...buckets.values()]
    .filter((b) => b.attempts >= STUCK_THRESHOLD)
    .sort((a, b) => b.attempts - a.attempts);
}

/** The stuck-action block for the planning prompt, or '' when nothing is stuck. */
export function renderStuckActionsForPrompt(projectId: string, now: number = Date.now()): string {
  const stuck = getStuckActions(projectId, 7, now);
  if (stuck.length === 0) return '';

  const lines = stuck
    .slice(0, 5)
    .map((s) => `  • ${s.toolName} on "${s.label}" — tried ${s.attempts}× and the issue is still open`);

  return (
    `\nALREADY TRIED — DO NOT REPEAT THESE (they did not work):\n${lines.join('\n')}\n` +
    `Repeating any of the above is forbidden. If one of these is still the real problem, ` +
    `escalate differently: raise or update a risk, create an RFI to whoever is blocking it, ` +
    `notify the user with a specific ask, or state that it needs a human decision.`
  );
}
