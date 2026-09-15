/**
 * Deferred, conditional follow-up — the thing that turns "I'll note that" into
 * "I'll chase that on Friday".
 *
 * Before schema v25 the app could not act in the future at all. The one
 * future-facing mechanism was `snoozeService`, which is the exact inverse: it
 * HIDES a task from the agent for N days. So "remind me Friday if this is still
 * open" had nowhere to live, and Atlas could only ever act on the present
 * moment — which is a large part of why it kept re-nudging the same task now
 * rather than committing to check later.
 *
 * The condition is evaluated HERE, not in SQL, because what "still open" means
 * for a task is defined by `taskStatus.ts` and there must not be a second
 * opinion about it in the database. An intent whose condition has since cleared
 * is resolved as `expired` with a reason — never fired, and never silently
 * dropped, so the record of what Atlas decided not to do survives.
 */

import { ipc } from '../ipc';
import { tauriAdapter } from '../tauriAdapter';
import { isOpenTask } from '../taskStatus';
import { formatDate } from '../dateFormat';
import { appLog, appError } from '../../store/useLogStore';
import { deliverAtlasMessage } from './atlasMessenger';
import type { ScheduledIntent } from '../bindings';
import { isAwaitingResponse } from '../rfiStatus';
import { isOpenDeliverable } from '../registerStatus';

/** Outcome of one evaluation pass, for logging and tests. */
export interface IntentRunSummary {
  evaluated: number;
  fired: number;
  expired: number;
  failed: number;
  messages: string[];
}

/**
 * Is the condition that justified this reminder still true?
 *
 * Returns `null` when the condition cannot be evaluated (the target row is
 * gone). A missing target means the work it referred to no longer exists, which
 * is a reason to expire the intent, not to fire a reminder about nothing.
 */
async function conditionStillHolds(intent: ScheduledIntent): Promise<{ holds: boolean; why: string }> {
  const target = intent.conditionTargetId?.trim();

  switch (intent.conditionType) {
    case 'always':
      return { holds: true, why: 'unconditional' };

    case 'task_open': {
      if (!target) return { holds: true, why: 'no target recorded — treated as unconditional' };
      const task = await tauriAdapter.invoke<any>('task:get', { id: target }).catch(() => null);
      if (!task) return { holds: false, why: 'the task no longer exists' };
      return isOpenTask(task)
        ? { holds: true, why: `"${task.title}" is still ${task.status}` }
        : { holds: false, why: `"${task.title}" was completed` };
    }

    case 'rfi_unanswered': {
      if (!target) return { holds: true, why: 'no target recorded — treated as unconditional' };
      const rfis = (await tauriAdapter.invoke<any[]>('rfi:list', {}).catch(() => [])) || [];
      const rfi = rfis.find((r) => r.id === target);
      if (!rfi) return { holds: false, why: 'the RFI no longer exists' };
      // A REJECTED or CANCELLED RFI is not awaiting anything. The old check only
      // looked for answered/closed, so a rejected RFI kept its reminder alive for
      // ever — precisely the "nags about finished work" failure this module's
      // expiry rule exists to prevent.
      return isAwaitingResponse(rfi)
        ? { holds: true, why: `${rfi.rfiNo || 'the RFI'} is still ${rfi.status}` }
        : { holds: false, why: `${rfi.rfiNo || 'the RFI'} is ${rfi.status}` };
    }

    case 'deliverable_not_issued': {
      if (!target) return { holds: true, why: 'no target recorded — treated as unconditional' };
      const dels = (await tauriAdapter.invoke<any[]>('deliverable_list', {}).catch(() => [])) || [];
      const del = dels.find((d) => d.id === target);
      if (!del) return { holds: false, why: 'the deliverable no longer exists' };
      // The old set looked for 'issued', which is not a deliverable status at
      // all, and omitted 'delivered', which is — so a DELIVERED deliverable never
      // cleared this condition and the reminder nagged for ever.
      return isOpenDeliverable(del)
        ? { holds: true, why: `"${del.title}" is still ${del.status}` }
        : { holds: false, why: `"${del.title}" is ${del.status}` };
    }

    default:
      // An unrecognised condition fires rather than being dropped: losing a
      // commitment the user asked for is worse than one redundant reminder.
      return { holds: true, why: `unrecognised condition "${intent.conditionType}" — firing anyway` };
  }
}

/** Compose the reminder text. Never a bare title — say why it is being raised. */
function composeMessage(intent: ScheduledIntent, why: string): string {
  const when = formatDate(intent.fireAt);
  const head = intent.title?.trim() || 'Follow-up';
  const detail = intent.detail?.trim();
  return [
    `⏰ Reminder (${when}) — ${head}`,
    detail || null,
    `Still relevant because ${why}.`,
  ]
    .filter(Boolean)
    .join('\n');
}

/**
 * Evaluate every intent whose time has come.
 *
 * Called once per autonomous cycle. Safe to call when the agent is idle — it
 * touches only intents that are already due.
 */
const STALE_CLAIM_MS = 5 * 60_000; // a real claim-to-resolve span is ms, not minutes

export async function runDueIntents(now: number = Date.now()): Promise<IntentRunSummary> {
  const summary: IntentRunSummary = { evaluated: 0, fired: 0, expired: 0, failed: 0, messages: [] };

  // Recover any claim a crashed process never released, BEFORE fetching due
  // intents — otherwise a stranded 'claimed' row stays invisible to
  // `due()`'s `WHERE status='pending'` for the life of the app.
  await ipc.scheduledIntent.releaseStaleClaims(STALE_CLAIM_MS).catch(() => 0);

  let due: ScheduledIntent[] = [];
  try {
    due = (await ipc.scheduledIntent.due(now)) || [];
  } catch (e) {
    appError('[IntentRunner]', 'Could not read due intents', { error: String(e) });
    return summary;
  }

  for (const intent of due) {
    summary.evaluated += 1;

    // Stage 2D (N8) — claim before acting. `ipc.scheduledIntent.due()`
    // above and the resolve() calls below used to form a check-then-act
    // race with nothing atomic between them: two evaluation passes (two
    // app processes before the single-instance guard, or two overlapping
    // cycles) could both see this row as `pending`, both deliver the
    // reminder, and both then call `resolve()`, which had no guard of its
    // own. The double DELIVERY would already have happened by the time
    // either `resolve()` ran, so fixing `resolve()` alone cannot close
    // this — the claim has to gate the action itself. `claim()`'s
    // `WHERE status='pending'` UPDATE is the atomic compare-and-swap; only
    // the caller it returns `true` for may proceed.
    const claimed = await ipc.scheduledIntent.claim(intent.id).catch(() => false);
    if (!claimed) {
      appLog('[IntentRunner]', 'Intent already claimed elsewhere this cycle — skipped', { id: intent.id });
      continue;
    }

    try {
      const { holds, why } = await conditionStillHolds(intent);

      if (!holds) {
        await ipc.scheduledIntent.resolve(intent.id, 'expired', `Not raised — ${why}.`);
        summary.expired += 1;
        appLog('[IntentRunner]', 'Intent expired', { id: intent.id, why });
        continue;
      }

      const message = composeMessage(intent, why);

      if (intent.action === 'notify') {
        // Same quality gate as any other outbound alert — a reminder is still a
        // message that reaches the user and must be a complete sentence.
        // Presence-aware delivery (chat / OS toast / Telegram) reuses the same
        // choke point as every other outbound Atlas message — atlasMessenger.ts.
        const result = await deliverAtlasMessage({ text: message });
        if (result.status === 'blocked' || result.status === 'duplicate') {
          const reason = result.status === 'blocked' ? result.reason : 'duplicate of a recent alert';
          await ipc.scheduledIntent.resolve(intent.id, 'fired', `Raised in-app only — ${reason}.`);
          summary.fired += 1;
          summary.messages.push(message);
          continue;
        }
        // A failed Telegram push (bot not configured, etc.) is swallowed the same
        // way the old fire-and-forget send was — the intent still resolves below.
      }

      await ipc.scheduledIntent.resolve(intent.id, 'fired', message.split('\n')[0]);
      summary.fired += 1;
      summary.messages.push(message);
      appLog('[IntentRunner]', 'Intent fired', { id: intent.id, action: intent.action });
    } catch (e) {
      summary.failed += 1;
      appError('[IntentRunner]', 'Intent evaluation failed', { id: intent.id, error: String(e) });
      // Release the claim so a crash/throw between claim() and resolve()
      // does not strand the intent in 'claimed' forever — it goes back to
      // 'pending' and gets a real retry next cycle, the same recovery
      // guarantee Stage 2D's crash/stale-lock principle asks for.
      await ipc.scheduledIntent.release(intent.id).catch(() => {});
    }
  }

  return summary;
}

/**
 * Pending commitments for the planning prompt.
 *
 * Atlas needs to know it has ALREADY promised to chase something, or it will
 * either promise again or act now on a thing it deliberately deferred.
 */
export async function renderPendingIntentsForPrompt(projectId: string): Promise<string> {
  let pending: ScheduledIntent[] = [];
  try {
    pending = (await ipc.scheduledIntent.list(projectId, 'pending')) || [];
  } catch {
    return '';
  }
  if (pending.length === 0) return '';

  const lines = pending
    .slice(0, 6)
    .map((i) => `  • "${i.title}" — due ${formatDate(i.fireAt)}${i.conditionType !== 'always' ? ` (only if ${i.conditionType.replace(/_/g, ' ')})` : ''}`)
    .join('\n');

  return (
    `\nALREADY SCHEDULED — you committed to these, do not re-raise them now:\n${lines}\n` +
    `If one of these is the issue you were about to act on, it is already handled. Choose something else.`
  );
}
