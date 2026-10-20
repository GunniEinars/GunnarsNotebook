/**
 * A cancelled catalogue request is a CANCELLED request, not an empty provider.
 *
 * The QA sweep observed `GET /api/v1/models?q=google%2Fgemini-3.1-flash-lite`
 * ending in `net::ERR_ABORTED` while leaving Settings after ~1.5 s. That is
 * ordinary cancellation (the sweep's own navigation), and the correct response
 * is to keep the last good catalogue and report the failure — never to treat
 * the abort as "the provider has no models" or to disable cancellation.
 *
 * These tests pin that behaviour at the catalogue layer, which is where the
 * picker gets its data. No provider call is made: the fetcher is injected.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  fetchCloudCatalog,
  searchCloudCatalog,
  __resetCatalogCache,
  type CloudModelOption,
} from '../lib/cloudModelCatalog';

const MODEL = {
  id: 'google/gemini-3.1-flash-lite',
  name: 'Google: Gemini 3.1 Flash-Lite',
  pricing: { prompt: '0.00000025', completion: '0.0000015' },
  supported_parameters: ['tools'],
};

const okFetcher = () =>
  vi.fn(async () => ({
    ok: true,
    json: async () => ({ data: [MODEL] }),
  }) as any);

const abortFetcher = () =>
  vi.fn(async () => {
    const error = new Error('This operation was aborted');
    error.name = 'AbortError';
    throw error;
  });

beforeEach(() => {
  __resetCatalogCache();
});

describe('catalogue cancellation', () => {
  it('keeps the last good catalogue when a refresh is aborted', async () => {
    const first = await fetchCloudCatalog('openrouter', { key: 'k', fetcher: okFetcher() as any });
    expect(first.models.length).toBeGreaterThan(0);
    const before: CloudModelOption[] = first.models;

    const aborted = await fetchCloudCatalog('openrouter', {
      key: 'k',
      fetcher: abortFetcher() as any,
      force: true,
    });

    expect(aborted.retained).toBe(true);
    expect(aborted.fresh).toBe(false);
    expect(aborted.models).toEqual(before);
    expect(aborted.models.length).toBeGreaterThan(0);
    expect(aborted.error).toMatch(/abort/i);
  });

  it('an aborted provider search never shrinks the full cached catalogue', async () => {
    const full = await fetchCloudCatalog('openrouter', { key: 'k', fetcher: okFetcher() as any });
    const before = full.models.length;

    const abortedSearch = await searchCloudCatalog('openrouter', 'gemini', {
      key: 'k',
      fetcher: abortFetcher() as any,
    });

    expect(abortedSearch.error).toMatch(/abort/i);
    expect(abortedSearch.models.length).toBeGreaterThanOrEqual(before);

    // The next ordinary read is still a real full catalogue, not a poisoned
    // partial search result.
    const after = await fetchCloudCatalog('openrouter', { key: 'k', fetcher: okFetcher() as any });
    expect(after.models.length).toBe(before);
    expect(after.error).toBeNull();
  });

  it('a cancelled request is not surfaced as a success', async () => {
    const aborted = await fetchCloudCatalog('openrouter', {
      key: 'k',
      fetcher: abortFetcher() as any,
    });

    expect(aborted.fresh).toBe(false);
    expect(aborted.error).toBeTruthy();
    // There was no earlier good list, so only an honest empty-with-error is
    // allowed. ``null`` error here would let the picker say "0 models".
    expect(aborted.retained).toBe(false);
  });
});
