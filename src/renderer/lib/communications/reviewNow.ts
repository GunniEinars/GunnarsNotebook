/**
 * "Review the mailbox NOW" — the user-invoked half of Live Communications
 * Intelligence.
 *
 * The ambient pipeline runs once per autonomous cycle. This is the same
 * pipeline, triggered explicitly, with the one thing a user request needs and a
 * cycle does not: an honest report of what was and was NOT covered.
 *
 *   ledger first → bounded fresh Outlook read (the SAME catch-up, the SAME
 *   cursor, the SAME exactly-once ledger) → association → the EXISTING bounded
 *   cloud analysis → findings validation → proposals → counts.
 *
 * No second analyzer, no alternate prompt, no bypass of the proposal system:
 * every deep conclusion still becomes a proposal the user approves, and every
 * date, status and candidate id is still resolved by the existing modules. The
 * only new thing here is orchestration and ARITHMETIC the user is shown.
 *
 * Bounds are visible, never silent. The per-invocation analysis cap is reported
 * as `analyzed` / `remaining` from the queue itself, so "I analysed 5" can never
 * masquerade as "I checked all 17".
 *
 * Local mode: the read, the ingestion, the association and the counts all run;
 * the cloud analysis does not. `analyzePending` leaves the queue untouched
 * without a cloud provider, and the report says exactly that.
 */

import { ipc } from '../ipc';
import { appLog } from '../../store/useLogStore';
import { pollLookbackHours, fetchInboxBatch, type InboxPollResult } from '../inboxWatcher';
import { runInboxSync, type InboxSyncOutcome } from './sync';
import {
  runCommunicationIntelligence,
  type CommunicationIntelligenceResult,
  type CommunicationsAnalysisAuthorization,
} from './pipeline';
import { cloudAvailable } from '../aiRouting';

/**
 * Analyses allowed in ONE user-invoked review. Above the loop's per-cycle 5
 * because the user asked for this run explicitly and is waiting for it, and
 * bounded because "review my whole mailbox" is not what this does: the queue
 * drains 12 at a time and the remainder is reported.
 */
export const REVIEW_NOW_MAX_ANALYSES = 12;

export interface ReviewNowOptions {
  /**
   * Perform a fresh, bounded Outlook read first. Default true — an explicit
   * "check the mailbox" is exactly when a read is wanted. A caller asking only
   * "what do you already know" should use the ledger tools instead, and can
   * pass false to skip the provider entirely.
   */
  freshRead?: boolean;
  /** The user's watcher interval, so a FIRST sync reads at least its promise. */
  intervalMinutes?: number;
  maxAnalyses?: number;
  now?: number;
  /**
   * WHO asked for this review. The tool executor supplies `interactive` from a
   * chat surface (the shared consent bar), `headless` from the operator bridge,
   * and omits it everywhere else (fail closed). A review never inherits the
   * watcher's background permission.
   */
  analysisAuthorization?: CommunicationsAnalysisAuthorization;
  /** Test seams. */
  syncInbox?: (options: {
    firstSyncLookbackHours: number;
    now?: number;
  }) => Promise<InboxSyncOutcome>;
  pipeline?: typeof runCommunicationIntelligence;
}

export interface ReviewNowResult {
  ok: boolean;
  reason: string;
  /** Did a fresh provider read happen, and did it succeed? */
  readAttempted: boolean;
  readOk: boolean;
  readReason: string;
  /** Provider records this review saw (including already-known ones). */
  scanned: number;
  /** Communications this review actually created on the ledger. */
  newCommunications: number;
  refreshed: number;
  /** The shared pipeline's own numbers. */
  seen: number;
  created: number;
  examined: number;
  newlyTrusted: number;
  newlyAmbiguous: number;
  /** Messages with exactly one project that were awaiting analysis. */
  relevantPending: number;
  analyzed: number;
  analysisFailed: number;
  /** Messages left pending because the cloud batch was not authorized. */
  analysisNotAuthorized: number;
  analysisAuthorizationOutcome: string;
  analysisAuthorizationNotice: string;
  /** Not-yet-started meetings, deliberately left for after they begin. */
  deferred: number;
  /**
   * Evidence deliberately deferred because its project is Frozen or Closed.
   * Reported separately from `deferred`: one waits for a meeting to start, the
   * other waits for a human to reactivate a project, and a single count made
   * both read as unexplained unfinished work.
   */
  deferredLifecycle: number;
  /** Distinct projects the lifecycle deferred evidence for, with their names. */
  deferredLifecycleProjects: Array<{ id: string; name: string }>;
  /** Still awaiting analysis after this run (>= the real total when capped). */
  remaining: number;
  /** True when the queue length hit the listing cap, so `remaining` is a floor. */
  remainingCapped: boolean;
  proposalsCreated: number;
  proposalsSuperseded: number;
  /** Both cloud-backed analysis and its absence are stated, never implied. */
  cloudAvailable: boolean;
}

/**
 * Run the pipeline once, on demand, and report it honestly.
 */
export async function reviewCommunicationsNow(options: ReviewNowOptions = {}): Promise<ReviewNowResult> {
  const freshRead = options.freshRead !== false;
  const now = options.now ?? Date.now();

  let readAttempted = false;
  let readOk = false;
  let readReason = '';
  let scanned = 0;
  let newCommunications = 0;
  let refreshed = 0;
  let inbox: InboxPollResult | null = null;
  /** Project names for the lifecycle-deferred report, read once. */
  const projectNames = new Map<string, string>();

  if (freshRead) {
    readAttempted = true;
    const syncInbox =
      options.syncInbox ??
      ((opts: { firstSyncLookbackHours: number; now?: number }) =>
        runInboxSync({
          fetchBatch: fetchInboxBatch,
          firstSyncLookbackHours: opts.firstSyncLookbackHours,
          now: opts.now,
        }));
    try {
      const sync = await syncInbox({
        firstSyncLookbackHours: pollLookbackHours(options.intervalMinutes),
        now,
      });
      readOk = sync.ok;
      readReason = sync.reason;
      scanned = sync.seen;
      newCommunications = sync.created;
      refreshed = sync.refreshed;
      // The pipeline is handed the sync's own accounting rather than a raw
      // list, so it does not re-ingest what `runInboxSync` already persisted.
      inbox = {
        ok: sync.ok,
        reason: sync.reason || undefined,
        scanned: sync.fetched,
        newMessages: 0,
        matches: [],
        messages: sync.messages,
        sync,
      };
    } catch (e) {
      // A provider throw is a read failure, not a review failure: the ledger
      // still answers, and the report says the read failed.
      readOk = false;
      readReason = String(e);
    }
  }

  const pipeline = options.pipeline ?? runCommunicationIntelligence;
  let result: CommunicationIntelligenceResult | null = null;
  try {
    result = await pipeline({
      inbox,
      now,
      maxAnalyses: Math.max(1, Math.min(options.maxAnalyses ?? REVIEW_NOW_MAX_ANALYSES, 50)),
      manualTrigger: true,
      analysisAuthorization: options.analysisAuthorization ?? { source: 'headless' },
    });
  } catch (e) {
    readReason = readReason || String(e);
  }

  if (!result) {
    return {
      ok: false,
      reason: readReason || 'the communications review failed',
      readAttempted,
      readOk,
      readReason,
      scanned,
      newCommunications,
      refreshed,
      seen: 0,
      created: 0,
      examined: 0,
      newlyTrusted: 0,
      newlyAmbiguous: 0,
      relevantPending: 0,
      analyzed: 0,
      analysisFailed: 0,
      analysisNotAuthorized: 0,
      analysisAuthorizationOutcome: 'not-requested',
      analysisAuthorizationNotice: '',
      deferred: 0,
      deferredLifecycle: 0,
      deferredLifecycleProjects: [],
      remaining: 0,
      remainingCapped: false,
      proposalsCreated: 0,
      proposalsSuperseded: 0,
      cloudAvailable: cloudAvailable(),
    };
  }

  // Message counts by association state, for the sentence a PM needs ("2 could
  // not be matched to a project"). Bounded listings; these are display counts.
  let ambiguousCount = 0;
  try {
    ambiguousCount = (await ipc.communication.list(undefined, 'ambiguous', undefined, undefined, 50))?.length ?? 0;
  } catch {
    /* the review itself succeeded; a count is a nicety */
  }

  // Names for the lifecycle-deferred report. A count without a project name
  // tells the user work is stuck somewhere and not where.
  if (result.deferredLifecycleProjectIds.length > 0) {
    try {
      const projects = (await ipc.project.list()) ?? [];
      for (const p of projects) projectNames.set(String(p.id), String((p as any).name ?? ''));
    } catch {
      /* the ids are still reported; only the names are a nicety */
    }
  }

  appLog('[ReviewNow]', 'User-invoked communications review complete', {
    readAttempted,
    readOk,
    newCommunications,
    relevantPending: result.analysisQueueBefore,
    analyzed: result.analyzed,
    remaining: result.analysisQueueAfter,
    proposalsCreated: result.proposalsCreated,
    ambiguous: ambiguousCount,
  });

  return {
    ok: true,
    reason: '',
    readAttempted,
    readOk,
    readReason,
    scanned,
    newCommunications,
    refreshed,
    seen: result.seen,
    created: result.created,
    examined: result.examined,
    newlyTrusted: result.newlyTrusted,
    newlyAmbiguous: result.newlyAmbiguous,
    relevantPending: result.analysisQueueBefore,
    analyzed: result.analyzed,
    analysisFailed: result.analysisFailed,
    analysisNotAuthorized: result.analysisNotAuthorized,
    analysisAuthorizationOutcome: result.analysisAuthorizationOutcome,
    analysisAuthorizationNotice: result.analysisAuthorizationNotice,
    deferred: result.deferred,
    deferredLifecycle: result.deferredLifecycle,
    deferredLifecycleProjects: result.deferredLifecycleProjectIds.map((id) => ({
      id,
      name: projectNames.get(id) ?? '',
    })),
    remaining: result.analysisQueueAfter,
    remainingCapped: result.analysisQueueCapped,
    proposalsCreated: result.proposalsCreated,
    proposalsSuperseded: result.proposalsSuperseded,
    cloudAvailable: cloudAvailable(),
  };
}

/**
 * The report the model narrates. Deliberately states READ / ANALYSED / QUEUED
 * as three different facts — "I looked at your mail" is not "I understood all of
 * it", and a cap is never allowed to read as full coverage.
 */
export function renderReviewNow(r: ReviewNowResult): string {
  const lines: string[] = ['Communications review (requested now):'];

  if (r.readAttempted) {
    if (r.readOk) {
      lines.push(
        `• Mailbox read: succeeded — ${r.scanned} message(s) checked, ` +
          `${r.newCommunications} new on the communications record` +
          (r.refreshed > 0 ? `, ${r.refreshed} updated and re-queued` : '') +
          '.',
      );
    } else {
      lines.push(
        `• Mailbox read: FAILED — ${r.readReason || 'the Outlook reader did not answer'}. ` +
          'The review used what was already on record; the mailbox was NOT checked.',
      );
    }
  } else {
    lines.push('• Mailbox read: not attempted (review of the existing record only).');
  }

  if (r.relevantPending > 0) {
    lines.push(
      `• ${r.relevantPending} project message(s) awaited deep analysis; ${r.analyzed} analysed in this review` +
        (r.analysisFailed > 0 ? `; ${r.analysisFailed} failed` : '') +
        (r.deferred > 0 ? `; ${r.deferred} future meeting(s) left until they start` : '') +
        '.',
    );
  } else if (r.analyzed > 0) {
    lines.push(`• ${r.analyzed} message(s) analysed.`);
  } else {
    lines.push('• No project message was awaiting deep analysis.');
  }

  // Lifecycle deferral gets its own sentence, with the project NAMED. Calling
  // it "remaining" (or "future meetings") told the user work was unfinished
  // when it was deliberately not started, and left them nowhere to look.
  if (r.deferredLifecycle > 0) {
    const names = r.deferredLifecycleProjects
      .map((p) => p.name || p.id)
      .filter(Boolean)
      .join(', ');
    lines.push(
      `• ${r.deferredLifecycle} message(s) were deliberately NOT analysed because their project is Frozen or Closed` +
        (names ? ` (${names})` : '') +
        ' — the evidence is stored and will be interpreted once the project is reactivated. This is not a failure and nothing is missing.',
    );
  }

  if (r.analysisNotAuthorized > 0) {
    lines.push(
      `• ${r.analysisNotAuthorized} message(s) were NOT analysed because the cloud model was not authorized for this batch. ` +
        (r.analysisAuthorizationNotice || 'Nothing was sent to the cloud model.') +
        ' They remain queued — nothing was lost.',
    );
  }

  if (r.remaining > 0) {
    lines.push(
      `• ${r.remainingCapped ? 'at least ' : ''}${r.remaining} message(s) still queued for analysis; ` +
        'they will be analysed by later cycles or another review. NOT all queued messages were covered.',
    );
  } else if (r.analyzed > 0 || r.relevantPending > 0) {
    lines.push('• The analysis queue is now empty.');
  }

  if (r.proposalsCreated > 0) {
    lines.push(
      `• ${r.proposalsCreated} possible project update(s) were raised and are waiting for the user's approval` +
        (r.proposalsSuperseded > 0 ? `; ${r.proposalsSuperseded} earlier proposal(s) were superseded` : '') +
        '.',
    );
  }
  if (r.newlyAmbiguous > 0) {
    lines.push(`• ${r.newlyAmbiguous} message(s) could not be matched to exactly one project and need the user.`);
  }

  if (!r.cloudAvailable) {
    lines.push(
      '• Deep analysis is unavailable because no cloud provider is configured (Local mode). ' +
        'The messages were read, stored and associated; their analysis stays pending — nothing was analysed locally.',
    );
  }

  return lines.join('\n');
}
