/**
 * "Review the mailbox now" — the user-invoked run of the EXISTING pipeline.
 *
 * What is pinned here is the reporting contract, because the feature's whole
 * point is that a user request gets an honest answer:
 *
 *   • READ is not ANALYSED — a review states how many were analysed and how
 *     many remain queued, and never implies full coverage;
 *   • a failed provider read is stated as a failed read, and the review still
 *     answers from the durable record;
 *   • Local mode analyses nothing and says so — no hidden cloud call, no Qwen
 *     pretending to be the communications analyzer.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

const routing = vi.hoisted(() => ({ cloud: true }));
vi.mock('../lib/aiRouting', async (importOriginal) => ({
  ...((await importOriginal()) as object),
  cloudAvailable: () => routing.cloud,
}));

import { reviewCommunicationsNow, renderReviewNow, REVIEW_NOW_MAX_ANALYSES } from '../lib/communications/reviewNow';
import type { CommunicationIntelligenceResult } from '../lib/communications/pipeline';
import type { InboxSyncOutcome } from '../lib/communications/sync';

function pipelineResult(overrides: Partial<CommunicationIntelligenceResult> = {}): CommunicationIntelligenceResult {
  return {
    seen: 0,
    created: 0,
    examined: 0,
    newlyTrusted: 0,
    newlyAmbiguous: 0,
    analyzed: 0,
    analysisFailed: 0,
    deferred: 0,
    deferredLifecycle: 0,
    deferredLifecycleProjectIds: [],
    rearmed: 0,
    proposalsCreated: 0,
    proposalsSuperseded: 0,
    proposalProjectIds: [],
    analysisQueueBefore: 0,
    analysisQueueAfter: 0,
    analysisQueueCapped: false,
    manualTrigger: true,
    interpretedIds: [],
    interpretedExternalIds: [],
    ...overrides,
  };
}

function syncOutcome(overrides: Partial<InboxSyncOutcome> = {}): InboxSyncOutcome {
  return {
    ok: true,
    reason: '',
    messages: [],
    seen: 0,
    created: 0,
    refreshed: 0,
    failed: 0,
    createdIds: [],
    batches: 1,
    fetched: 0,
    gapHours: 0,
    catchUpStarted: false,
    catchUpComplete: true,
    catchUpIncomplete: false,
    catchUpReason: '',
    truncated: false,
    scanLimitHit: false,
    safeCursorMs: Date.now(),
    previousSafeCursorMs: 0,
    ...overrides,
  };
}

beforeEach(() => {
  routing.cloud = true;
});

describe('review now — counts, caps and states', () => {
  it('reports analysed and remaining separately, and the cap as a cap', async () => {
    const review = await reviewCommunicationsNow({
      syncInbox: async () => syncOutcome({ seen: 20, created: 20, fetched: 20 }),
      pipeline: async () =>
        pipelineResult({
          seen: 20,
          created: 20,
          newlyTrusted: 17,
          analysisQueueBefore: 17,
          analysisQueueAfter: 12,
          analyzed: 5,
          proposalsCreated: 2,
        }),
    });

    expect(review.relevantPending).toBe(17);
    expect(review.analyzed).toBe(5);
    expect(review.remaining).toBe(12);
    expect(review.proposalsCreated).toBe(2);

    const text = renderReviewNow(review);
    expect(text).toContain('17 project message(s) awaited deep analysis; 5 analysed');
    expect(text).toContain('12 message(s) still queued');
    expect(text).toContain('NOT all queued messages were covered');
    expect(text).toContain('2 possible project update(s)');
  });

  it('passes the review cap through, defaulting to the published bound', async () => {
    const received: number[] = [];
    await reviewCommunicationsNow({
      syncInbox: async () => syncOutcome(),
      pipeline: async (input) => {
        received.push(Number(input.maxAnalyses));
        return pipelineResult();
      },
    });
    expect(received[0]).toBe(REVIEW_NOW_MAX_ANALYSES);

    await reviewCommunicationsNow({
      maxAnalyses: 3,
      syncInbox: async () => syncOutcome(),
      pipeline: async (input) => {
        received.push(Number(input.maxAnalyses));
        return pipelineResult();
      },
    });
    expect(received[1]).toBe(3);
  });

  it('a failed mailbox read says the mailbox was NOT checked, and still reviews the record', async () => {
    const review = await reviewCommunicationsNow({
      syncInbox: async () => syncOutcome({ ok: false, reason: 'Outlook is not running', fetched: 0 }),
      pipeline: async () => pipelineResult({ analysisQueueBefore: 1, analysisQueueAfter: 0, analyzed: 1 }),
    });

    expect(review.readOk).toBe(false);
    const text = renderReviewNow(review);
    expect(text).toContain('FAILED');
    expect(text).toContain('Outlook is not running');
    expect(text).toContain('the mailbox was NOT checked');
  });

  it('a read throw is a read failure, not a review failure', async () => {
    const review = await reviewCommunicationsNow({
      syncInbox: async () => {
        throw new Error('shell timeout');
      },
      pipeline: async () => pipelineResult(),
    });
    expect(review.ok).toBe(true);
    expect(review.readOk).toBe(false);
    expect(review.readReason).toContain('shell timeout');
    expect(renderReviewNow(review)).toContain('shell timeout');
  });

  it('freshRead:false reviews the existing record without touching the provider', async () => {
    let synced = false;
    const review = await reviewCommunicationsNow({
      freshRead: false,
      syncInbox: async () => {
        synced = true;
        return syncOutcome();
      },
      pipeline: async () => pipelineResult({ analysisQueueBefore: 2, analyzed: 2 }),
    });
    expect(synced).toBe(false);
    expect(review.readAttempted).toBe(false);
    expect(renderReviewNow(review)).toContain('not attempted');
  });

  it('reports lifecycle-deferred evidence as DELIBERATE, with the project named', async () => {
    // The defect: a message held back because its project is Frozen or Closed
    // was counted in the same `deferred` number as a not-yet-started meeting,
    // and then narrated as "future meeting(s)" — so a deliberately deferred
    // item read as unexplained unfinished work with nowhere to look.
    const review = await reviewCommunicationsNow({
      freshRead: false,
      pipeline: async () =>
        pipelineResult({
          analysisQueueBefore: 3,
          analysisQueueAfter: 3,
          analyzed: 0,
          deferred: 1, // a future meeting
          deferredLifecycle: 2,
          deferredLifecycleProjectIds: ['p-frozen'],
        }),
    });

    expect(review.deferred).toBe(1);
    expect(review.deferredLifecycle).toBe(2);
    expect(review.deferredLifecycleProjects.length).toBe(1);

    const text = renderReviewNow(review);
    expect(text).toContain('future meeting');
    expect(text).toContain('2 message(s) were deliberately NOT analysed');
    expect(text).toContain('Frozen or Closed');
    expect(text).toContain('not a failure');
    // The two facts must not be collapsed into one number.
    expect(text).not.toMatch(/2 future meeting/);
  });
});

describe('local mode — honest, and no hidden cloud', () => {
  it('says the queue is pending and that nothing was analysed locally', async () => {
    routing.cloud = false;
    const review = await reviewCommunicationsNow({
      syncInbox: async () => syncOutcome({ seen: 8, created: 8, fetched: 8 }),
      // The real pipeline returns exactly this shape without a cloud provider:
      // queue listed, zero analyses, rows untouched.
      pipeline: async () =>
        pipelineResult({ seen: 8, created: 8, newlyTrusted: 2, analysisQueueBefore: 2, analysisQueueAfter: 2, analyzed: 0 }),
    });

    expect(review.cloudAvailable).toBe(false);
    expect(review.analyzed).toBe(0);
    const text = renderReviewNow(review);
    expect(text).toContain('Local mode');
    expect(text).toContain('nothing was analysed locally');
    expect(text).toContain('2 message(s) still queued');
  });
});
