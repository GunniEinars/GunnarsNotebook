/**
 * B2 final remediation — the review bookmark is durable, monotonic and truthful.
 *
 * The independent review found two weaknesses in the closeout:
 *
 *   1. the model-driven path committed the mark with fire-and-forget `void`;
 *   2. a failed persistent write still advanced the in-memory cache, so the
 *      session behaved as if a mark were committed that would vanish on restart.
 *
 * These tests drive the REAL `reviewWatermark` module against a mocked `app_state`
 * transport and prove: persist-before-cache, a failed write changes nothing, a
 * restart re-reads the durable record, duplicate/older deliveries cannot move the
 * mark backwards, and one project's mark never advances another's.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  store: {} as Record<string, string>,
  failGet: false,
  failSet: false,
  getCalls: 0,
  setCalls: [] as Array<{ key: string; value: string }>,
}));

const invoke = vi.hoisted(() =>
  vi.fn(async (command: string, args?: any) => {
    if (command === 'appState:get') {
      h.getCalls++;
      if (h.failGet) throw new Error('database is locked');
      return h.store[String(args?.key ?? '')] ?? null;
    }
    if (command === 'appState:set') {
      h.setCalls.push({ key: String(args?.key ?? ''), value: String(args?.value ?? '') });
      if (h.failSet) throw new Error('disk full');
      h.store[String(args?.key ?? '')] = String(args?.value ?? '');
      return true;
    }
    return null;
  })
);

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: { invoke },
}));

vi.mock('../store/useLogStore', () => ({
  appWarn: vi.fn(),
  appLog: vi.fn(),
  appError: vi.fn(),
}));

import {
  __resetProjectReviewCacheForTests,
  commitCompletedProjectReview,
  loadProjectReviewMark,
} from '../lib/projectIntelligence';

const KEY = 'project_overview_review_state';
const ALPHA = 'aaaaaaaa-1111-4111-8111-111111111111';
const BETA = 'bbbbbbbb-2222-4222-8222-222222222222';

function durable(): Record<string, { at: number; id: string }> {
  const raw = h.store[KEY];
  return raw ? JSON.parse(raw).projects ?? {} : {};
}

beforeEach(() => {
  __resetProjectReviewCacheForTests();
  h.store = {};
  h.failGet = false;
  h.failSet = false;
  h.getCalls = 0;
  h.setCalls = [];
  invoke.mockClear();
});

describe('a failed persistent write is not a committed bookmark', () => {
  it('does not advance the in-memory mark when appState:set fails', async () => {
    h.failSet = true;
    const result = await commitCompletedProjectReview(ALPHA, { at: 2_000, id: 'row-b' });

    expect(result.committed).toBe(false);
    expect(result.reason).toBe('persist-failed');
    // The session cache must NOT look committed.
    expect(await loadProjectReviewMark(ALPHA)).toBeNull();
    // Nor may the durable store have changed.
    expect(durable()[ALPHA]).toBeUndefined();
  });

  it('a restart after the failed write still sees no bookmark', async () => {
    h.failSet = true;
    await commitCompletedProjectReview(ALPHA, { at: 2_000, id: 'row-b' });
    // Simulated restart: drop every cache.
    __resetProjectReviewCacheForTests();
    expect(await loadProjectReviewMark(ALPHA)).toBeNull();
  });

  it('a successful write IS re-read after a restart', async () => {
    const first = await commitCompletedProjectReview(ALPHA, { at: 2_000, id: 'row-b' });
    expect(first.committed).toBe(true);
    expect(durable()[ALPHA]).toEqual({ at: 2_000, id: 'row-b' });

    __resetProjectReviewCacheForTests();
    expect(await loadProjectReviewMark(ALPHA)).toEqual({ at: 2_000, id: 'row-b' });
  });

  it('a failed write after a success keeps the OLD durable mark in the session too', async () => {
    await commitCompletedProjectReview(ALPHA, { at: 2_000, id: 'row-b' });
    h.failSet = true;
    const result = await commitCompletedProjectReview(ALPHA, { at: 3_000, id: 'row-c' });

    expect(result.committed).toBe(false);
    expect(await loadProjectReviewMark(ALPHA)).toEqual({ at: 2_000, id: 'row-b' });
    __resetProjectReviewCacheForTests();
    expect(await loadProjectReviewMark(ALPHA)).toEqual({ at: 2_000, id: 'row-b' });
  });
});

describe('monotonic and project-scoped', () => {
  it('never moves backwards on an out-of-order or duplicate delivery', async () => {
    expect((await commitCompletedProjectReview(ALPHA, { at: 2_000, id: 'row-b' })).committed).toBe(
      true
    );
    expect((await commitCompletedProjectReview(ALPHA, { at: 1_000, id: 'row-z' })).committed).toBe(
      false
    );
    expect((await commitCompletedProjectReview(ALPHA, { at: 2_000, id: 'row-a' })).committed).toBe(
      false
    );
    expect(await loadProjectReviewMark(ALPHA)).toEqual({ at: 2_000, id: 'row-b' });

    // A tie on `at` is broken by id, so the later row advances.
    expect((await commitCompletedProjectReview(ALPHA, { at: 2_000, id: 'row-c' })).committed).toBe(
      true
    );
    expect(await loadProjectReviewMark(ALPHA)).toEqual({ at: 2_000, id: 'row-c' });
  });

  it('one project never advances another', async () => {
    await commitCompletedProjectReview(ALPHA, { at: 9_000, id: 'alpha-row' });
    await commitCompletedProjectReview(BETA, { at: 1_000, id: 'beta-row' });

    expect(await loadProjectReviewMark(ALPHA)).toEqual({ at: 9_000, id: 'alpha-row' });
    expect(await loadProjectReviewMark(BETA)).toEqual({ at: 1_000, id: 'beta-row' });
  });

  it('a corrupt stored mark is ignored rather than trusted', async () => {
    h.store[KEY] = JSON.stringify({ projects: { [ALPHA]: { at: 'not-a-number', id: 42 } } });
    expect(await loadProjectReviewMark(ALPHA)).toBeNull();
  });
});

describe('an unreadable baseline cannot clobber other projects', () => {
  it('refuses the commit and writes nothing when appState:get fails', async () => {
    // Another project's mark exists durably.
    h.store[KEY] = JSON.stringify({ projects: { [BETA]: { at: 5_000, id: 'beta-row' } } });
    h.failGet = true;

    const result = await commitCompletedProjectReview(ALPHA, { at: 6_000, id: 'alpha-row' });

    expect(result.committed).toBe(false);
    expect(result.reason).toBe('baseline-unreadable');
    expect(h.setCalls).toHaveLength(0);
    // The other project's durable mark is untouched.
    expect(durable()[BETA]).toEqual({ at: 5_000, id: 'beta-row' });
  });

  it('a later successful read permits a normal commit', async () => {
    h.failGet = true;
    await commitCompletedProjectReview(ALPHA, { at: 6_000, id: 'alpha-row' });
    h.failGet = false;
    __resetProjectReviewCacheForTests();

    const result = await commitCompletedProjectReview(ALPHA, { at: 6_000, id: 'alpha-row' });
    expect(result.committed).toBe(true);
    expect(durable()[ALPHA]).toEqual({ at: 6_000, id: 'alpha-row' });
  });
});
