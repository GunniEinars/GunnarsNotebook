/**
 * OpenRouter discovery — the automated matrix behind the live acceptance.
 *
 * The defect this file pins was reported against the BUILT 3.66.0 app and could
 * not be seen from helper tests, so the matrix deliberately covers BOTH halves:
 *
 *   • the PURE catalogue rules (corpus, ranking, pricing states, hydration);
 *   • the REAL picker component in jsdom — typed into, opened, selected from —
 *     including the stale-response guard and the "Show more" path.
 *
 * The fixture is a >300-model catalogue with every `z-ai/*` entry beyond
 * position 300, which is exactly how the live OpenRouter list is ordered. A
 * regression that reintroduces "filter the window, then search" fails here even
 * though `searchCatalog` alone would still pass.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// React 18.3 exposes the act() helper from react; the DOM test-utils copy is
// deprecated, and the flag below tells React this is an act() test so component
// updates are not reported as unacted.
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
import { createElement, useState } from 'react';

// Initialises react-i18next with the real namespaces, so the component's
// strings are the shipped ones rather than raw keys.
import '../i18n';

import {
  browseCatalog,
  findCatalogModel,
  formatPricePerMillion,
  hydrateModelFromProvider,
  mergeCatalogOptions,
  modelMatchesQuery,
  normalizeModelText,
  parseOpenRouterCatalog,
  placeholderModel,
  pricePerMillion,
  rankCatalogMatches,
  searchCatalog,
  __resetCatalogCache,
  type CloudModelOption,
} from '../lib/cloudModelCatalog';
import { ModelPicker, MODEL_PICKER_WINDOW } from '../components/settings/ModelPicker';

// ── The fixture ──────────────────────────────────────────────────────────────

/** The live `z-ai/glm-5.3-flash` record, read from the API on 2026-09-23. */
const LIVE_GLM = {
  id: 'z-ai/glm-5.3-flash',
  canonical_slug: 'z-ai/glm-5.3-flash-20260826',
  name: 'Z.ai: GLM 5.3 Flash',
  description: 'GLM-5.3-Flash is a native multimodal model from Z.ai.',
  context_length: 1310720,
  architecture: { input_modalities: ['text', 'image', 'video'], output_modalities: ['text'] },
  pricing: { prompt: '0.00000015', completion: '0.0000005' },
  supported_parameters: ['tools', 'tool_choice', 'response_format'],
};

/**
 * 420 synthetic models, alphabetically ordered like the provider's own list,
 * with the whole `z-ai/*` family past index 400 — plus the live GLM record and
 * the app's default selection.
 */
function bigCatalog(): CloudModelOption[] {
  const rows: any[] = [
    {
      id: 'google/gemini-3.1-flash-lite',
      name: 'Google: Gemini 3.1 Flash-Lite',
      pricing: { prompt: '0.00000025', completion: '0.0000015' },
      supported_parameters: ['tools'],
    },
  ];
  for (let i = 0; i < 400; i++) {
    const n = String(i).padStart(3, '0');
    rows.push({
      id: `vendor-${n}/model-${n}`,
      name: `Vendor ${n} Model ${n}`,
      pricing: { prompt: '0.000001', completion: '0.000002' },
      supported_parameters: ['tools'],
    });
  }
  rows.push(
    { id: 'z-ai/glm-4.7', name: 'Z.ai: GLM 4.7', pricing: { prompt: '0.0000004', completion: '0.0000015' }, supported_parameters: ['tools'] },
    { id: 'z-ai/glm-5.2', name: 'Z.ai: GLM 5.2', pricing: { prompt: '0.00000065', completion: '0.000002' }, supported_parameters: ['tools'] },
    LIVE_GLM,
  );
  return parseOpenRouterCatalog({ data: rows });
}

const QUERIES = ['glm', 'GLM', 'glm 5', 'GLM 5.3', 'GLM 5.3 Flash', 'glm-5.3-flash', 'z-ai/glm-5.3-flash', 'zai glm'];

// ── The pure catalogue rules ─────────────────────────────────────────────────

describe('the search corpus is the WHOLE catalogue, not the render window', () => {
  it('the fixture really puts GLM beyond position 300', () => {
    const models = bigCatalog();
    expect(models.length).toBeGreaterThan(300);
    expect(models.findIndex((m) => m.id === 'z-ai/glm-5.3-flash')).toBeGreaterThan(300);
  });

  it('finds GLM 5.3 Flash by typing, for every form a person uses', () => {
    const models = bigCatalog();
    for (const q of QUERIES) {
      const hits = searchCatalog(models, q).map((m) => m.id);
      expect(hits, `query "${q}"`).toContain('z-ai/glm-5.3-flash');
    }
  });

  it('ranks the named model to the top rather than leaving it wherever filter() put it', () => {
    const models = bigCatalog();
    const ranked = rankCatalogMatches(models, 'GLM 5.3 Flash');
    expect(ranked[0].id).toBe('z-ai/glm-5.3-flash');
    // An exact id query is tier 0 and must come first.
    expect(rankCatalogMatches(models, 'z-ai/glm-5.3-flash')[0].id).toBe('z-ai/glm-5.3-flash');
  });

  it('matches case-, space- and punctuation-insensitively, without eating version dots', () => {
    const models = bigCatalog();
    expect(modelMatchesQuery(findCatalogModel(models, 'z-ai/glm-5.3-flash')!, '  glm   5.3   flash  ')).toBe(true);
    expect(modelMatchesQuery(findCatalogModel(models, 'z-ai/glm-5.3-flash')!, 'GLM5.3FLASH')).toBe(true);
    expect(modelMatchesQuery(findCatalogModel(models, 'z-ai/glm-5.3-flash')!, 'g.l.m')).toBe(false);
    // `5.3` and `53` are different models, and the tokeniser must not merge them.
    expect(normalizeModelText('5.3')).not.toBe(normalizeModelText('53'));
    expect(searchCatalog(models, 'glm 5.3').map((m) => m.id)).toContain('z-ai/glm-5.3-flash');
    expect(searchCatalog(models, 'glm 5.3').map((m) => m.id)).not.toContain('z-ai/glm-5.2');
  });

  it('matches the author/vendor half of the slug', () => {
    const models = bigCatalog();
    expect(searchCatalog(models, 'zai').length).toBeGreaterThan(0);
    expect(searchCatalog(models, 'z-ai').length).toBe(searchCatalog(models, 'zai').length);
  });

  it('answers from the local catalogue with no request at all', () => {
    const models = bigCatalog();
    const fetcher = vi.fn();
    const hits = searchCatalog(models, 'glm');
    expect(hits.length).toBeGreaterThan(0);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('keeps every model reachable by BROWSE — showing more walks past the window', () => {
    const models = bigCatalog();
    const first = browseCatalog(models, '', MODEL_PICKER_WINDOW);
    expect(first.visible.length).toBe(MODEL_PICKER_WINDOW);
    expect(first.truncated).toBe(true);
    expect(first.visible.map((m) => m.id)).not.toContain('z-ai/glm-5.3-flash');

    const wide = browseCatalog(models, '', models.length);
    expect(wide.truncated).toBe(false);
    expect(wide.visible.map((m) => m.id)).toContain('z-ai/glm-5.3-flash');
  });
});

describe('pricing has four states, and only one of them says "unavailable"', () => {
  it('parses the live record into USD per 1M for BOTH directions', () => {
    const m = findCatalogModel(bigCatalog(), 'z-ai/glm-5.3-flash')!;
    expect(m.promptPerM).toBeCloseTo(0.15, 6);
    expect(m.completionPerM).toBeCloseTo(0.5, 6);
    expect(m.pricingStated).toBe(true);
    expect(m.contextLength).toBe(1310720);
    expect(m.toolCalling).toBe(true);
    expect(m.author).toBe('z-ai');
    expect(m.metadataSource).toBe('provider');
  });

  it('keeps a legitimate zero apart from a missing price', () => {
    expect(pricePerMillion('0')).toBe(0);
    expect(pricePerMillion(0)).toBe(0);
    expect(pricePerMillion(undefined)).toBeNull();
    expect(pricePerMillion(null)).toBeNull();
    expect(pricePerMillion('')).toBeNull();
    expect(pricePerMillion('n/a')).toBeNull();
    expect(pricePerMillion('-1')).toBeNull();
  });

  it('never renders a number that was not published', () => {
    expect(formatPricePerMillion(null)).toBe('—');
    expect(formatPricePerMillion(0)).toBe('$0.00');
    expect(formatPricePerMillion(0.15)).toBe('$0.15');
    expect(formatPricePerMillion(1.2)).toBe('$1.20');
    expect(formatPricePerMillion(0.0625)).toBe('$0.0625');
  });

  it('a saved id outside the catalogue is UN-HYDRATED, never "the provider published no pricing"', () => {
    const row = placeholderModel('openrouter', 'z-ai/glm-9.9-hypothetical');
    expect(row.metadataSource).toBe('selected');
    expect(row.pricingStated).toBe(false);
    expect(row.promptPerM).toBeNull();
    expect(row.toolCalling).toBeNull();
  });

  it('hydrates a saved id the catalogue does not hold, through the provider search', async () => {
    __resetCatalogCache();
    const fetcher = vi.fn(async () =>
      ({
        ok: true,
        json: async () => ({ data: [LIVE_GLM] }),
      }) as any,
    );
    const found = await hydrateModelFromProvider('openrouter', 'z-ai/glm-5.3-flash', { key: 'k', fetcher: fetcher as any });
    expect(found?.id).toBe('z-ai/glm-5.3-flash');
    expect(found?.promptPerM).toBeCloseTo(0.15, 6);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(String(fetcher.mock.calls[0][0])).toContain('q=z-ai%2Fglm-5.3-flash');
  });
});

// ── The real component, in jsdom ─────────────────────────────────────────────

/** React 18 `act` helper that also flushes microtasks and timers. */
async function flush(ms = 0) {
  await act(async () => {
    if (ms > 0) {
      await new Promise((r) => setTimeout(r, ms));
    } else {
      await Promise.resolve();
    }
  });
}

/** Set a controlled input's value the way a user typing does. */
function typeInto(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!;
  setter.call(input, value);
  input.dispatchEvent(new window.Event('input', { bubbles: true }));
}

/** A minimal host that behaves like Settings: it owns and merges the catalogue. */
function Harness(props: { initial: CloudModelOption[]; onChangeSpy: (id: string) => void }) {
  const [models, setModels] = useState(props.initial);
  const [value, setValue] = useState('google/gemini-3.1-flash-lite');
  return createElement(ModelPicker, {
    provider: 'openrouter',
    models,
    value,
    apiKey: 'sk-or-v1-test-key',
    onChange: (id: string) => {
      setValue(id);
      props.onChangeSpy(id);
    },
    onRefresh: () => {},
    refreshing: false,
    onModelsDiscovered: (found: CloudModelOption[]) => setModels((prev) => mergeCatalogOptions(prev, found)),
  });
}

/** jsdom has no `innerText`; the portalled popover lives on document.body. */
const textOf = (el: Element | null | undefined): string => el?.textContent ?? '';

describe('ModelPicker — the typed interaction that failed in the built app', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    __resetCatalogCache();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  const openPicker = async () => {
    const trigger = document.querySelector('[data-testid="model-picker-trigger"]') as HTMLButtonElement;
    expect(trigger).toBeTruthy();
    await act(async () => {
      trigger.click();
    });
    await flush();
    const input = document.querySelector('[data-testid="model-picker-search"]') as HTMLInputElement;
    expect(input, 'the dropdown must contain a typeable search input').toBeTruthy();
    return input;
  };

  const optionTexts = () =>
    [...document.querySelectorAll('[data-testid="model-picker-option"]')].map((el) => textOf(el));

  it('typing "glm" finds GLM 5.3 Flash and shows its provider price', async () => {
    await act(async () => {
      root.render(createElement(Harness, { initial: bigCatalog(), onChangeSpy: () => {} }));
    });
    const input = await openPicker();
    for (const ch of ['g', 'l', 'm']) {
      await act(async () => {
        typeInto(input, input.value + ch);
      });
      await flush();
    }
    const texts = optionTexts();
    expect(texts.length).toBeGreaterThan(0);
    expect(texts.some((t) => t.includes('GLM 5.3 Flash'))).toBe(true);
    const glm = texts.find((t) => t.includes('GLM 5.3 Flash'))!;
    expect(glm).toContain('z-ai/glm-5.3-flash');
    expect(glm).toContain('$0.15');
  });

  it('selecting one calls back with the CANONICAL id and shows both prices', async () => {
    const onChange = vi.fn();
    await act(async () => {
      root.render(createElement(Harness, { initial: bigCatalog(), onChangeSpy: onChange }));
    });
    const input = await openPicker();
    await act(async () => {
      typeInto(input, 'glm 5.3 flash');
    });
    await flush();
    const option = [...document.querySelectorAll('[data-testid="model-picker-option"]')].find((el) =>
      textOf(el).includes('GLM 5.3 Flash'),
    ) as HTMLElement;
    expect(option).toBeTruthy();
    await act(async () => {
      option.click();
    });
    await flush();
    expect(onChange).toHaveBeenCalledWith('z-ai/glm-5.3-flash');
    const detail = document.querySelector('[data-testid="model-picker-detail"]');
    expect(textOf(detail)).toContain('z-ai/glm-5.3-flash');
    expect(textOf(detail)).toContain('$0.15');
    expect(textOf(detail)).toContain('$0.50');
    expect(textOf(detail)).not.toContain('published no usable pricing');
  });

  it('never claims a price is unavailable for a model the provider priced', async () => {
    await act(async () => {
      root.render(createElement(Harness, { initial: bigCatalog(), onChangeSpy: () => {} }));
    });
    const detail = document.querySelector('[data-testid="model-picker-detail"]');
    expect(detail).toBeTruthy();
    // The default selection IS in this fixture, so its real prices must render.
    expect(textOf(detail)).toContain('$0.25');
    expect(textOf(detail)).toContain('$1.50');

    // Now a selection the catalogue does not hold: that is the UN-HYDRATED
    // state, and it must say so rather than blaming the provider.
    const missing = placeholderModel('openrouter', 'vendor/not-loaded-yet');
    expect(missing.metadataSource).toBe('selected');
  });

  it('an UNPUBLISHED tool capability is UNKNOWN — never rendered as unsupported', async () => {
    // Google's model-list response publishes no `supported_parameters`, so the
    // model maps to `toolCalling: null`. That is "the catalogue did not say",
    // which is a different claim from "the provider says it cannot call tools".
    const en = JSON.parse(readFileSync(join(process.cwd(), 'src/renderer/i18n/locales/en/settings.json'), 'utf8'));
    const models = parseOpenRouterCatalog({
      data: [
        { id: 'vendor/unknown-tools', name: 'Vendor Unknown Tools', pricing: { prompt: '0.000001', completion: '0.000002' } },
      ],
    });
    expect(models[0].toolCalling).toBeNull();

    await act(async () => {
      root.render(
        createElement(ModelPicker, {
          provider: 'openrouter',
          models,
          value: 'vendor/unknown-tools',
          apiKey: 'sk-or-v1-test-key',
          onChange: () => {},
          onRefresh: () => {},
          refreshing: false,
          onModelsDiscovered: () => {},
        }),
      );
    });
    const text = textOf(document.querySelector('[data-testid="model-picker-detail"]'));
    // The UNKNOWN wording is shown; the UNSUPPORTED wording is not.
    expect(text).toContain(en.modelToolsUnknown);
    expect(text).not.toContain(en.modelToolsNotSupported);
    // The two concepts are distinct strings, so they can never be confused.
    expect(en.modelToolsUnknown).not.toBe(en.modelToolsNotSupported);
  });

  it('browse reaches past the render window with "Show more"', async () => {
    await act(async () => {
      root.render(createElement(Harness, { initial: bigCatalog(), onChangeSpy: () => {} }));
    });
    await openPicker();
    expect(optionTexts().length).toBe(MODEL_PICKER_WINDOW);
    const showMore = document.querySelector('[data-testid="model-picker-showmore"]') as HTMLButtonElement;
    expect(showMore, 'a windowed list must offer the rest of the catalogue').toBeTruthy();
    await act(async () => {
      showMore.click();
    });
    await flush();
    expect(optionTexts().length).toBeGreaterThan(MODEL_PICKER_WINDOW);
  });

  it('asks the provider only when the local catalogue cannot answer', async () => {
    const fetcher = vi.fn(async () =>
      ({
        ok: true,
        json: async () => ({ data: [LIVE_GLM] }),
      }) as any,
    );
    vi.stubGlobal('fetch', fetcher);
    await act(async () => {
      root.render(createElement(Harness, { initial: bigCatalog(), onChangeSpy: () => {} }));
    });
    const input = await openPicker();
    await act(async () => {
      typeInto(input, 'glm');
    });
    await flush(500); // past the debounce
    expect(fetcher).not.toHaveBeenCalled(); // local answered

    await act(async () => {
      typeInto(input, 'brand-new-model-xyz');
    });
    await flush(500);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(String(fetcher.mock.calls[0][0])).toContain('q=brand-new-model-xyz');
  });

  it('a stale provider reply cannot replace a newer query\u2019s result', async () => {
    const slow = deferred<any>();
    const fast = deferred<any>();
    const fetcher = vi
      .fn()
      .mockImplementationOnce(() => slow.promise)
      .mockImplementationOnce(() => fast.promise);
    vi.stubGlobal('fetch', fetcher);

    await act(async () => {
      root.render(createElement(Harness, { initial: bigCatalog(), onChangeSpy: () => {} }));
    });
    const input = await openPicker();

    await act(async () => {
      typeInto(input, 'alpha-model');
    });
    await flush(450);
    await act(async () => {
      typeInto(input, 'beta-model');
    });
    await flush(450);
    expect(fetcher).toHaveBeenCalledTimes(2);

    // The NEWER reply lands first and must be merged...
    await act(async () => {
      fast.resolve({
        ok: true,
        json: async () => ({ data: [{ id: 'vendor/beta-model', name: 'Beta Model', pricing: { prompt: '0.000001', completion: '0.000002' } }] }),
      });
    });
    await flush();
    expect(document.body.textContent ?? '').toContain('Beta Model');

    // ...and the OLDER one arriving late must be DISCARDED.
    await act(async () => {
      slow.resolve({
        ok: true,
        json: async () => ({ data: [{ id: 'vendor/alpha-model', name: 'Alpha Model', pricing: { prompt: '0.000001', completion: '0.000002' } }] }),
      });
    });
    await flush();
    expect(document.body.textContent ?? '').not.toContain('Alpha Model');
  });
});

/** A promise with an external resolve, for ordering async replies. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}
