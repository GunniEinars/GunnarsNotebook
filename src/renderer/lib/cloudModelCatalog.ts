/**
 * Cloud model catalogue — one parse, one order, one cache for every provider.
 *
 * WHY THIS EXISTS
 *
 * The OpenRouter picker fetched the live catalogue inline in `Settings.tsx` and
 * rendered it in plain id order. Three consequences, all reported live:
 *
 *  1. **Aliases sorted first.** OpenRouter exposes moving targets with a `~`
 *     prefix (`~z-ai/glm-latest`) and `:batch` routing variants. Alphabetically
 *     they land above the exact model, so a user who typed "GLM" saw
 *     "GLM Flash Latest" and "GLM Latest" and concluded the exact
 *     `z-ai/glm-5.3-flash` was not offered at all. It was there — below the fold,
 *     visually identical to an alias.
 *  2. **No refresh policy.** The list lived only in component state and was
 *     fetched on demand, so a session that fetched before a model existed never
 *     showed it, with nothing on screen saying the list was old.
 *  3. **A failed refresh had no last-good.** A network blip replaced a perfectly
 *     good list with an error toast; the app's own saved model id was not
 *     guaranteed to stay selectable.
 *
 * The rules here are presentation and cache policy only — no key, no request
 * logic leaking into components (the fetchers stay next to their URLs, but the
 * PARSING, ORDERING and RETENTION are pure and unit-tested against a fixture
 * that mirrors the real OpenRouter response).
 *
 * Ordering rule: **exact models before aliases, then by id.** An alias can be
 * re-pointed upstream without the app noticing, which is precisely what a
 * benchmark must not tolerate; the picker says which is which.
 */

export interface CloudModelOption {
  id: string;
  label: string;
  /** Free in BOTH directions — a model with free input and paid output is not free. */
  free: boolean;
  /** USD per 1M input tokens, when the catalogue states it. */
  promptPerM: number | null;
  /**
   * A moving alias (`~`-prefixed, or a `-latest` name) or a non-default routing
   * variant (`:batch`). Selectable, but never silently substituted for an exact
   * model — the picker tags it and sorts it after the pinned ids.
   */
  alias: boolean;
}

/** `~z-ai/glm-latest`, `z-ai/glm-flash-latest`, `z-ai/glm-5.3-flash:batch` */
export function isMovingAlias(id: string): boolean {
  const raw = String(id ?? '').trim();
  if (!raw) return false;
  if (raw.startsWith('~')) return true;
  if (raw.includes(':')) return true; // :batch / :free routing variants
  const bare = raw.split('/').pop() ?? raw;
  return /(^|[-_.])latest($|[-_.])/i.test(bare);
}

/** One catalogue entry from OpenRouter's `/api/v1/models` shape. */
export function parseOpenRouterModel(m: any): CloudModelOption | null {
  const id = String(m?.id ?? '').trim();
  if (!id) return null;
  const prompt = parseFloat(m?.pricing?.prompt ?? '1');
  const completion = parseFloat(m?.pricing?.completion ?? '1');
  return {
    id,
    label: String(m?.name || id),
    free: prompt === 0 && completion === 0,
    promptPerM: Number.isFinite(prompt) ? prompt * 1_000_000 : null,
    alias: isMovingAlias(id),
  };
}

export function parseOpenRouterCatalog(json: any): CloudModelOption[] {
  return sortCatalog(
    ((json?.data ?? []) as any[]).map(parseOpenRouterModel).filter((m): m is CloudModelOption => !!m),
  );
}

/** One catalogue entry from Google's `generativelanguage` models list. */
export function parseGeminiCatalog(json: any): CloudModelOption[] {
  return sortCatalog(
    ((json?.models ?? []) as any[])
      // Only models that can answer a chat turn.
      .filter((m: any) => (m?.supportedGenerationMethods || []).includes('generateContent'))
      .map((m: any) => ({
        // Google returns "models/gemini-x"; the API wants the bare id.
        id: String(m.name || '').split('/').pop() || '',
        label: String(m.displayName || m.name || ''),
        free: false,
        promptPerM: null,
        alias: false,
      }))
      .filter((m) => m.id),
  );
}

/** Exact models first, then aliases; each group by id. */
export function sortCatalog(models: CloudModelOption[]): CloudModelOption[] {
  return [...models].sort((a, b) => {
    if (a.alias !== b.alias) return a.alias ? 1 : -1;
    return a.id.localeCompare(b.id);
  });
}

const DEFAULT_VISIBLE = 300;

/**
 * Search the catalogue the way a PM types. Matching is on the id AND the
 * display label, case-insensitively, so "glm", "glm 5.3", "5.3 flash" and
 * "z.ai" all reach `z-ai/glm-5.3-flash`.
 */
export function searchCatalog(models: CloudModelOption[], query: string, limit = DEFAULT_VISIBLE): CloudModelOption[] {
  const q = String(query ?? '').trim().toLowerCase();
  const matches = q
    ? models.filter((m) => m.id.toLowerCase().includes(q) || m.label.toLowerCase().includes(q))
    : models;
  return matches.slice(0, limit);
}

// ── Diagnostics labels ───────────────────────────────────────────────────────

/**
 * Friendly provider name for a telemetry row. The canonical id is always shown
 * beside it — a benchmark or a support conversation is meaningless if the row
 * says "cloud" and the answer came from a different provider than the one that
 * was configured (fallback attribution). Keep this in step with `CloudProvider`.
 */
export function providerDisplayName(provider: string): string {
  switch (provider) {
    case 'openrouter':
      return 'OpenRouter';
    case 'gemini':
      return 'Google Gemini Direct';
    case 'deepseek':
      return 'DeepSeek Direct';
    case 'openai-compatible':
      return 'Custom endpoint';
    case 'ollama':
    case 'llamacpp':
      return 'Local';
    default:
      return provider;
  }
}

/**
 * Friendly model name for a telemetry row, keyed on the canonical id. Only ids
 * the app itself ships are mapped; anything else keeps its raw id, because a
 * guessed pretty name is a second identity for the same model.
 */
export function modelDisplayName(provider: string, model: string): string {
  const id = String(model ?? '').trim();
  if (!id) return '(unknown model)';
  if (id === 'deepseek-flash') return 'DeepSeek V4.1 Flash';
  if (id === 'z-ai/glm-5.3-flash') return 'Z.ai GLM 5.3 Flash';
  if (id === 'google/gemini-3.1-flash-lite') return 'Gemini 3.1 Flash-Lite';
  if (id === 'gemini-3.1-flash-lite') return 'Gemini 3.1 Flash-Lite';
  if (id === 'deepseek/deepseek-v4.1-flash') return 'DeepSeek V4.1 Flash';
  if (provider === 'ollama' || provider === 'llamacpp') {
    return id.includes(':') ? id.split(':')[0].replace(/[-_]/g, ' ') : id;
  }
  return id;
}


// ── Cache ────────────────────────────────────────────────────────────────────

export type CatalogProvider = 'openrouter' | 'gemini' | 'deepseek';

interface CacheEntry {
  at: number;
  models: CloudModelOption[];
  /** True when this list is the last successful fetch, not a fresh one. */
  retained: boolean;
}

const CACHE_TTL_MS = 10 * 60 * 1000;
const cache = new Map<CatalogProvider, CacheEntry>();

export function getCachedCatalog(provider: CatalogProvider): CacheEntry | null {
  return cache.get(provider) ?? null;
}

export function __resetCatalogCache(): void {
  cache.clear();
}

export interface CatalogResult {
  models: CloudModelOption[];
  /** The list came from a fetch performed inside this call. */
  fresh: boolean;
  /** The fetch failed and an earlier good list was kept. */
  retained: boolean;
  /** Human-readable reason the fetch failed, for the caller's toast. */
  error: string | null;
}

/**
 * Load a provider's catalogue.
 *
 * A failed fetch NEVER clears a good list: the previous result is returned with
 * `retained: true` and the reason, because erasing the picker (and with it the
 * user's saved model) on a network blip is how a settings page loses state. An
 * empty result is only ever returned when nothing was ever fetched successfully.
 */
export async function fetchCloudCatalog(
  provider: CatalogProvider,
  options: {
    key?: string;
    /** Test seam; defaults to the real endpoints below. */
    fetcher?: typeof fetch;
    force?: boolean;
  } = {},
): Promise<CatalogResult> {
  const cached = cache.get(provider);
  if (!options.force && cached && Date.now() - cached.at < CACHE_TTL_MS) {
    return { models: cached.models, fresh: false, retained: false, error: null };
  }

  const fetcher = options.fetcher ?? fetch;
  try {
    const { url, headers } = catalogRequest(provider, options.key);
    const res = await fetcher(url, { headers });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`HTTP ${res.status}${body ? ` — ${body.slice(0, 200)}` : ''}`);
    }
    const json = await res.json();
    const models =
      provider === 'gemini' ? parseGeminiCatalog(json) : parseOpenRouterCatalog(json);
    cache.set(provider, { at: Date.now(), models, retained: false });
    return { models, fresh: true, retained: false, error: null };
  } catch (e) {
    const reason = redactForDisplay(e instanceof Error ? e.message : String(e), options.key);
    if (cached && cached.models.length > 0) {
      return { models: cached.models, fresh: false, retained: true, error: reason };
    }
    return { models: [], fresh: false, retained: false, error: reason };
  }
}

/**
 * The one place a catalogue URL is built. Kept next to the parser so a provider
 * change is one edit, and so a test can assert the canonical base URLs.
 */
export function catalogRequest(provider: CatalogProvider, key: string | undefined): { url: string; headers: Record<string, string> } {
  switch (provider) {
    case 'gemini':
      return {
        url: `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(key ?? '')}`,
        headers: {},
      };
    case 'deepseek':
      // DeepSeek is OpenAI-compatible: the models endpoint lists what the key
      // can reach, which is how the picker stays honest about the canonical id.
      return {
        url: 'https://api.deepseek.com/models',
        headers: { Authorization: `Bearer ${key ?? ''}` },
      };
    case 'openrouter':
    default:
      return {
        url: 'https://openrouter.ai/api/v1/models',
        headers: key ? { Authorization: `Bearer ${key}` } : {},
      };
  }
}

/**
 * Remove anything that looks like a credential from a message that will be shown
 * to the user or written to a log. Provider errors sometimes echo the request —
 * including a URL that carries the key as a query parameter (Gemini) — so a
 * prefix match on the configured key is not enough; `sk-`/`AIza`/`Bearer` shapes
 * are redacted too.
 */
export function redactForDisplay(message: string, key?: string): string {
  let out = String(message ?? '');
  const trimmedKey = (key ?? '').trim();
  if (trimmedKey.length >= 8) {
    out = out.split(trimmedKey).join('***');
  }
  out = out.replace(/\b(Bearer)\s+[A-Za-z0-9._~+/=-]{8,}/gi, '$1 ***');
  out = out.replace(/\b(sk-[A-Za-z0-9._-]{6,})/g, 'sk-***');
  out = out.replace(/\b(AIza[A-Za-z0-9._-]{6,})/g, 'AIza***');
  out = out.replace(/([?&](?:key|api_key|apikey)=)[^&\s]+/gi, '$1***');
  return out;
}
