/**
 * Catalogue cache integrity — a partial list must never pass as the catalogue.
 *
 * Reproduced from the BUILT app, after leaving Settings and returning: the model
 * section showed **6 available** instead of 458, the selected GLM row fell back
 * to a placeholder, and that placeholder claimed *"The provider published no
 * usable pricing for this model"* about a model the provider prices.
 *
 * The cause was one layer below the picker. An as-soon-as-it-mounts hydration
 * search (`?q=z-ai/glm-5.3-flash`) ran while the catalogue was still empty, and
 * the cache entry it wrote was stamped as a FRESH CATALOGUE. The ordinary fetch
 * that followed took the "cache is fresh" shortcut and returned those five
 * models as everything the provider offers — for ten minutes.
 *
 * `CacheEntry.partial` is the fix, and these cases are the guard: additive
 * merging stays, the freshness window does not accept a partial list, and the
 * picker only ever claims "no usable pricing" for a row the PROVIDER supplied.
 */

import { describe, expect, it, vi } from 'vitest';

import {
  fetchCloudCatalog,
  getCachedCatalog,
  hydrateModelFromProvider,
  searchCloudCatalog,
  __resetCatalogCache,
} from '../lib/cloudModelCatalog';

const BIG = Array.from({ length: 458 }, (_, i) => ({
  id: `vendor-${String(i).padStart(3, '0')}/model-${i}`,
  name: `Vendor ${i}`,
  pricing: { prompt: '0.000001', completion: '0.000002' },
  supported_parameters: ['tools'],
}));

const GLM_HITS = [
  {
    id: 'z-ai/glm-5.3-flash',
    name: 'Z.ai: GLM 5.3 Flash',
    pricing: { prompt: '0.00000015', completion: '0.0000005' },
    supported_parameters: ['tools'],
  },
  { id: 'z-ai/glm-4.7', name: 'Z.ai: GLM 4.7', pricing: { prompt: '0.0000004', completion: '0.0000015' }, supported_parameters: ['tools'] },
  { id: 'z-ai/glm-5.2', name: 'Z.ai: GLM 5.2', pricing: { prompt: '0.00000065', completion: '0.000002' }, supported_parameters: ['tools'] },
];

const jsonResponse = (data: unknown) => ({ ok: true, json: async () => ({ data }) }) as any;

describe('a provider search never becomes the catalogue', () => {
  it('a search on a WARM cache merges additively and leaves it whole', async () => {
    __resetCatalogCache();
    const full = vi.fn(async () => jsonResponse(BIG));
    await fetchCloudCatalog('openrouter', { key: 'k', fetcher: full as any, force: true });
    const before = getCachedCatalog('openrouter')!.models.length;
    expect(before).toBeGreaterThan(400);

    const searched = await searchCloudCatalog('openrouter', 'z-ai/glm-5.3-flash', {
      key: 'k',
      fetcher: (async () => jsonResponse(GLM_HITS)) as any,
    });
    expect(searched.models.length).toBeGreaterThanOrEqual(before);
    expect(searched.models.some((m) => m.id === 'z-ai/glm-5.3-flash')).toBe(true);
  });

  it('a search on a COLD cache does NOT satisfy the freshness window — the next read really reads', async () => {
    // The exact acceptance-run shape.
    __resetCatalogCache();
    const hydrated = await hydrateModelFromProvider('openrouter', 'z-ai/glm-5.3-flash', {
      key: 'k',
      fetcher: (async () => jsonResponse(GLM_HITS)) as any,
    });
    expect(hydrated?.id).toBe('z-ai/glm-5.3-flash');
    // The partial entries are there — that is legitimate and useful…
    expect(getCachedCatalog('openrouter')?.models.some((m) => m.id === 'z-ai/glm-5.3-flash')).toBe(true);

    // …and the catalogue read must still go to the provider.
    const full = vi.fn(async () => jsonResponse(BIG));
    const catalogue = await fetchCloudCatalog('openrouter', { key: 'k', fetcher: full as any, force: false });
    expect(full).toHaveBeenCalledTimes(1);
    expect(catalogue.models.length).toBeGreaterThan(400);
  });

  it('a failed FULL read keeps the last real catalogue AND the partial additions', async () => {
    __resetCatalogCache();
    await fetchCloudCatalog('openrouter', { key: 'k', fetcher: (async () => jsonResponse(BIG)) as any, force: true });
    await searchCloudCatalog('openrouter', 'z-ai/glm-5.3-flash', {
      key: 'k',
      fetcher: (async () => jsonResponse(GLM_HITS)) as any,
    });

    // The network goes away: the previous list is retained and the reason is
    // reported, which the picker turns into its stale note.
    const failed = await fetchCloudCatalog('openrouter', {
      key: 'k',
      fetcher: (async () => ({ ok: false, status: 503, text: async () => 'unavailable' }) as any) as any,
      force: true,
    });
    expect(failed.retained).toBe(true);
    expect(failed.error).toContain('503');
    expect(failed.models.length).toBeGreaterThan(400);
    expect(failed.models.some((m) => m.id === 'z-ai/glm-5.3-flash')).toBe(true);
  });

  it('an empty catalogue is only ever returned when nothing was ever read', async () => {
    __resetCatalogCache();
    const failed = await fetchCloudCatalog('openrouter', {
      key: 'k',
      fetcher: (async () => {
        throw new Error('offline');
      }) as any,
      force: true,
    });
    expect(failed.models).toEqual([]);
    expect(failed.retained).toBe(false);
    expect(failed.error).toContain('offline');
  });
});
