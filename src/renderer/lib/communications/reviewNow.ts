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
import type { AtlasActionProposal } from '../bindings';

/**
 * Re-queue failed messages whose cause was a truncated analysis reply.
 *
 * The live 3.79.51 review analysed 141 G9 messages and left 2 meeting summaries
 * `failed` after three identical 900-token attempts. The truncation is a BUDGET
 * problem; `analyzeCommunication` now retries a truncated reply once with a
 * larger budget. This makes the already-failed rows ELIGIBLE for that retry on
 * an explicit project review — bounded, and only for the truncation cause, so a
 * genuinely malformed message is not retried forever.
 */
async function rearmTruncatedFailures(projectId: string): Promise<number> {
  const MAX_REARM = 20;
  try {
    const rows = (await ipc.communication.list(projectId, undefined, undefined, undefined, 200)) ?? [];
    let rearmed = 0;
    for (const row of rows) {
      if (rearmed >= MAX_REARM) break;
      if (row.analysisState !== 'failed') continue;
      const error = String((row as any).analysisError ?? (row as any).analysis_error ?? '');
      if (!/cut off at the .* output limit/i.test(error)) continue;
      await ipc.communication.update(row.id, {
        analysisState: 'pending',
        analysisAttempts: 0,
        analysisError: '',
      });
      rearmed += 1;
    }
    if (rearmed > 0) {
      appLog('[ReviewNow]', 'Re-queued truncated analyses with the larger output budget', {
        projectId,
        rearmed,
      });
    }
    return rearmed;
  } catch {
    return 0;
  }
}

/**
 * Analyses allowed in ONE user-invoked review. Above the loop's per-cycle 5
 * because the user asked for this run explicitly and is waiting for it, and
 * bounded because "review my whole mailbox" is not what this does: the queue
 * drains in bounded batches and the remainder is reported.
 */
export const REVIEW_NOW_MAX_ANALYSES = 12;

/**
 * A PROJECT-scoped review is the owner's "look at the last three weeks of email
 * for this project and update it" workflow, and the whole point is to finish
 * that window rather than stop at a dozen messages. The pipeline analyses in
 * batches of at most 50; this is the total the review may drain in one request
 * (at most four batches). A larger backlog is reported honestly and the next
 * review resumes from the same durable queue.
 */
export const COMPLETE_PROJECT_REVIEW_MAX_ANALYSES = 200;

/** One batch is capped at 50 by the pipeline; a full project review may run a few. */
export const COMPLETE_PROJECT_REVIEW_MAX_BATCHES = 4;

/**
 * Combine the bounded passes of one project review into one honest result.
 * Counters SUM (they describe work done across the review); queue figures come
 * from the LAST pass (the current remainder); key findings dedupe by message so
 * a re-read pass cannot repeat a finding in the report.
 */
function mergeReviewResults(
  a: CommunicationIntelligenceResult,
  b: CommunicationIntelligenceResult
): CommunicationIntelligenceResult {
  const findings = new Map(a.keyFindings.map((f) => [f.communicationId, f]));
  for (const f of b.keyFindings) if (!findings.has(f.communicationId)) findings.set(f.communicationId, f);
  return {
    ...b,
    seen: a.seen + b.seen,
    created: a.created + b.created,
    examined: a.examined + b.examined,
    newlyTrusted: a.newlyTrusted + b.newlyTrusted,
    newlyAmbiguous: a.newlyAmbiguous + b.newlyAmbiguous,
    analyzed: a.analyzed + b.analyzed,
    analysisFailed: a.analysisFailed + b.analysisFailed,
    analysisNotAuthorized: a.analysisNotAuthorized + b.analysisNotAuthorized,
    deferred: a.deferred + b.deferred,
    deferredLifecycle: a.deferredLifecycle + b.deferredLifecycle,
    rearmed: a.rearmed + b.rearmed,
    proposalsCreated: a.proposalsCreated + b.proposalsCreated,
    proposalsSuperseded: a.proposalsSuperseded + b.proposalsSuperseded,
    openLoopsCreated: a.openLoopsCreated + b.openLoopsCreated,
    openLoopsResolved: a.openLoopsResolved + b.openLoopsResolved,
    keyFindings: [...findings.values()].slice(0, 24),
    deferredLifecycleProjectIds: [
      ...new Set([...a.deferredLifecycleProjectIds, ...b.deferredLifecycleProjectIds]),
    ],
    analysedProjectIds: [...new Set([...a.analysedProjectIds, ...b.analysedProjectIds])],
    proposalProjectIds: [...new Set([...a.proposalProjectIds, ...b.proposalProjectIds])],
    analysisQueueBefore: a.analysisQueueBefore,
  };
}

export interface ReviewNowOptions {
  /**
   * The project this review is FOR. When set, the read is filtered locally to
   * this project, only its queue is analysed, and its proposals are the ones
   * reported. A project-scoped cloud grant may then cover the whole run.
   */
  projectId?: string;
  /**
   * How far back a FIRST read reaches. The user-invoked review honours the
   * window the user asked for ("the last three weeks"); the watcher's own
   * interval remains the default for a background/ordinary sync.
   */
  windowDays?: number;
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
  /** The project this review was scoped to (undefined for a portfolio run). */
  projectId?: string;
  projectName?: string;
  /** Did a fresh provider read happen, and did it succeed? */
  readAttempted: boolean;
  readOk: boolean;
  readReason: string;
  /**
   * Did the read cover the whole window it promised? A paged catch-up that hit
   * its per-cycle ceiling is an INCOMPLETE read, not a failure and not a
   * complete review — the user must be told which.
   */
  readComplete: boolean;
  readIncompleteReason: string;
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
  /**
   * Failed messages whose cause was a truncated analysis reply and which this
   * explicit project review re-queued with the larger bounded budget. Reported
   * so "complete coverage" is auditable rather than assumed.
   */
  rearmedTruncation: number;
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
  /**
   * The EXACT pending proposals this project now has, so the model can report a
   * concrete plan ("3 pending: RFI-031 answered; task X due 30.11; new task Y")
   * rather than the bare count. Evidence text is included; ids are not for
   * citation (a proposal is not a canonical row).
   */
  pendingProposals: Array<{
    id: string;
    actionType: string;
    toolName: string;
    targetType: string;
    targetId: string;
    reason: string;
    evidence: string;
    sourceCommunicationId: string;
    /** The frozen canonical tool arguments (JSON text) the card would apply. */
    toolArgs: string;
  }>;
  /** True when the proposal list could not be read (never rendered as "none"). */
  proposalReadFailed: boolean;
  /** Bounded conclusions from the messages analysed in this run. */
  keyFindings: Array<{ communicationId: string; subject: string; summary: string }>;
  /** Both cloud-backed analysis and its absence are stated, never implied. */
  cloudAvailable: boolean;
}

/**
 * Run the pipeline once, on demand, and report it honestly.
 */
export async function reviewCommunicationsNow(options: ReviewNowOptions = {}): Promise<ReviewNowResult> {
  const freshRead = options.freshRead !== false;
  const now = options.now ?? Date.now();
  const projectId = options.projectId?.trim() || undefined;
  let projectName = '';
  if (projectId) {
    try {
      const projects = (await ipc.project.list()) ?? [];
      projectName = String(projects.find((p) => String(p.id) === projectId)?.name ?? '');
    } catch {
      /* the id is enough to scope the review; the name is display only */
    }
  }
  // A user-invoked PROJECT review is a look back over recent project mail; three
  // weeks is the bounded default (the owner's own "þrjár vikur" request), and an
  // explicit windowDays wins. A portfolio/background review keeps the watcher's
  // own first-sync window — it is not a bulk mailbox sweep.
  const windowDays = Math.max(
    1,
    Math.min(Number(options.windowDays) || (projectId ? 21 : 0), 60),
  );

  let readAttempted = false;
  let readOk = false;
  let readReason = '';
  let readComplete = false;
  let readIncompleteReason = '';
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
        firstSyncLookbackHours: windowDays
          ? windowDays * 24
          : pollLookbackHours(options.intervalMinutes),
        now,
      });
      readOk = sync.ok;
      readReason = sync.reason;
      // A paged catch-up with more to read is a bounded read, not a complete
      // one. The review says which; it must never read as "all three weeks".
      readComplete = sync.ok && !sync.catchUpIncomplete;
      readIncompleteReason = sync.catchUpIncomplete ? sync.catchUpReason : '';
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
  // The owner's project workflow is one request: review the window AND finish
  // the project's relevant backlog. A portfolio or background review keeps the
  // smaller interactive batch — it is not a bulk sweep.
  //
  // The pipeline's own batch cap is 50, so a project review repeats it while the
  // queue keeps making progress. Each pass re-reads the same supplied window
  // (ingestion is idempotent on `(provider, externalId)`), analyses the next
  // slice, and the loop stops at an empty queue, no progress, or the hard
  // batch ceiling. That is what makes the coverage RESUMABLE rather than a
  // silent "24 of 47": the remainder is reported and the next review continues
  // from the same durable queue.
  const analysisCap =
    options.maxAnalyses ??
    (projectId ? COMPLETE_PROJECT_REVIEW_MAX_ANALYSES : REVIEW_NOW_MAX_ANALYSES);
  const maxBatches = projectId
    ? Math.max(1, Math.min(COMPLETE_PROJECT_REVIEW_MAX_BATCHES, Math.ceil(analysisCap / 50)))
    : 1;
  // A truncated analysis is a budget failure, not a permanent one. On an
  // explicit project review, re-queue those rows so the improved budget retries
  // them; bounded, and only for the truncation cause.
  let rearmedTruncation = 0;
  if (projectId) rearmedTruncation = await rearmTruncatedFailures(projectId);
  try {
    for (let batch = 0; batch < maxBatches; batch += 1) {
      const pass = await pipeline({
        inbox,
        now,
        projectId,
        maxAnalyses: Math.max(1, Math.min(analysisCap, 50)),
        // One low-noise note for the whole review, not one per slice.
        manualTrigger: batch === 0,
        analysisAuthorization: options.analysisAuthorization ?? { source: 'headless' },
      });
      result = result ? mergeReviewResults(result, pass) : pass;
      if (pass.analysisQueueAfter <= 0) break;
      if (pass.analyzed <= 0) break;
    }
  } catch (e) {
    readReason = readReason || String(e);
  }

  if (!result) {
    return {
      ok: false,
      reason: readReason || 'the communications review failed',
      projectId,
      projectName,
      readAttempted,
      readOk,
      readReason,
      readComplete,
      readIncompleteReason,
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
      rearmedTruncation: 0,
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
      pendingProposals: [],
      proposalReadFailed: false,
      keyFindings: [],
      cloudAvailable: cloudAvailable(),
    };
  }

  // Message counts by association state, for the sentence a PM needs ("2 could
  // not be matched to a project"). Bounded listings; these are display counts.
  let ambiguousCount = 0;
  if (!projectId) {
    try {
      ambiguousCount = (await ipc.communication.list(undefined, 'ambiguous', undefined, undefined, 50))?.length ?? 0;
    } catch {
      /* the review itself succeeded; a count is a nicety */
    }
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

  // The exact pending proposals, not just "3 raised". The owner's question is
  // "what will change?", and a count cannot answer it. A read failure is its own
  // flag: an empty list after a failed read must never be reported as "none".
  let pendingProposals: ReviewNowResult['pendingProposals'] = [];
  let proposalReadFailed = false;
  try {
    const rows: AtlasActionProposal[] =
      (await ipc.atlasProposal.list(projectId, 'pending', 200, 'communication')) ?? [];
    pendingProposals = rows.map((p) => ({
      id: String(p.id),
      actionType: String(p.actionType ?? ''),
      toolName: String(p.toolName ?? ''),
      targetType: String(p.targetType ?? ''),
      targetId: String(p.targetId ?? ''),
      reason: String(p.reason ?? ''),
      evidence: String(p.evidenceText ?? ''),
      sourceCommunicationId: String(p.sourceCommunicationId ?? ''),
      toolArgs: typeof p.toolArgs === 'string' ? p.toolArgs : JSON.stringify(p.toolArgs ?? {}),
    }));
  } catch (e) {
    proposalReadFailed = true;
    appLog('[ReviewNow]', 'Could not read the pending proposals after a review', { error: String(e) });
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
    projectId,
    projectName,
    readAttempted,
    readOk,
    readReason,
    readComplete,
    readIncompleteReason,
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
    rearmedTruncation,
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
    pendingProposals,
    proposalReadFailed,
    keyFindings: result.keyFindings,
    cloudAvailable: cloudAvailable(),
  };
}

/**
 * The report the model narrates. Deliberately states READ / ANALYSED / QUEUED
 * as three different facts — "I looked at your mail" is not "I understood all of
 * it", and a cap is never allowed to read as full coverage.
 */
export function renderReviewNow(r: ReviewNowResult): string {
  const lines: string[] = [
    r.projectId
      ? `Communications review${r.projectName ? ` for ${r.projectName}` : ''} (requested now):`
      : 'Communications review (requested now):',
  ];

  if (r.readAttempted) {
    if (r.readOk) {
      lines.push(
        `• Mailbox read: succeeded — ${r.scanned} message(s) checked, ` +
          `${r.newCommunications} new on the communications record` +
          (r.refreshed > 0 ? `, ${r.refreshed} updated and re-queued` : '') +
          '.',
      );
      if (!r.readComplete) {
        lines.push(
          `• READ COVERAGE: the read stopped short of the whole window` +
            (r.readIncompleteReason ? ` (${r.readIncompleteReason})` : '') +
            '. More mail remains; a later review continues from the stored cursor. This review is NOT full coverage.',
        );
      }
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

  // Machine-readable coverage, in one place, for the acceptance and for a model
  // that must not paraphrase a partial run as complete. Counts are the queue's
  // own numbers, not arithmetic on the caller's side.
  lines.push(
    `• COVERAGE — analysed=${r.analyzed}; remaining=${r.remaining}; failed=${r.analysisFailed}; notAuthorized=${r.analysisNotAuthorized}; deferred=${r.deferred}; lifecycleDeferred=${r.deferredLifecycle}; queueBefore=${r.relevantPending}; rearmedTruncation=${r.rearmedTruncation}.`,
  );
  if (r.rearmedTruncation > 0) {
    lines.push(
      `• ${r.rearmedTruncation} message(s) whose earlier analysis was cut off at the output limit were re-queued for this review with a larger budget.`,
    );
  }

  const keyFindings = r.keyFindings ?? [];
  if (keyFindings.length > 0) {
    lines.push(`• KEY FINDINGS from the messages analysed in this review (${keyFindings.length}):`);
    for (const f of keyFindings) {
      lines.push(`  - ${f.subject} [id:${f.communicationId}]: ${f.summary}`);
    }
    lines.push(
      '  These are the model’s readings of the messages, each tied to the stored communication; they are not a project-register change.',
    );
  }
  if (r.proposalsCreated > 0) {
    lines.push(
      `• ${r.proposalsCreated} possible project update(s) were raised and are waiting for the user's approval` +
        (r.proposalsSuperseded > 0 ? `; ${r.proposalsSuperseded} earlier proposal(s) were superseded` : '') +
        '.',
    );
  }
  if (r.proposalReadFailed) {
    lines.push(
      '• The list of pending proposals could NOT be read after this review. Do not say there are none; say the list could not be read.',
    );
  } else if (r.pendingProposals.length > 0) {
    lines.push(`• PENDING PROPOSALS (${r.pendingProposals.length}) — nothing has been applied:`);
    for (const p of r.pendingProposals.slice(0, 12)) {
      const target = [p.targetType, p.targetId].filter(Boolean).join(' ');
      const reason = p.reason ? ` — ${p.reason}` : '';
      const source = p.sourceCommunicationId ? ` [id:${p.sourceCommunicationId}]` : '';
      lines.push(`  - ${p.actionType || p.toolName}${target ? ` → ${target}` : ''}${reason}${source}`);
      if (p.evidence) lines.push(`    evidence: "${p.evidence}"`);
    }
    if (r.pendingProposals.length > 12) {
      lines.push(`  … and ${r.pendingProposals.length - 12} more pending proposal(s).`);
    }
    lines.push(
      '  None of these has changed a project row. They are applied with ONE approval step: Dashboard → Project Intelligence → “Approve all … for <project>”. That step revalidates each proposal, applies it through the one executor and reads back the stored row; a record that already exists is reported as already recorded, never duplicated.',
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
