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
 * ── THE 3.66.1 CORRECTION (measured in the BUILT app, not in a helper) ───────
 *
 * The 3.66.0 note above was correct about the *list*, and wrong about the
 * *interaction*. Driving the real WebView2 app proved:
 *
 *  • Typing into the filter above the dropdown did search the whole catalogue —
 *    so the search corpus was already right;
 *  • the picker itself could not be typed into at all (a Radix `Select`
 *    typeahead jumps to an item whose text STARTS with the keystrokes, and with
 *    457 items that reads as "glm finds nothing"), which is what a user does;
 *  • a second, unlabelled text field in the same 384 px card ("or type a model
 *    id…") accepted anything and silently FABRICATED a catalogue entry with no
 *    metadata, so `glm` became a phantom model called "glm" and pasting the full
 *    slug produced the right label with **"Pricing unavailable"** — a lie about
 *    a model OpenRouter prices at $0.15/M;
 *  • the selected model's own row was rebuilt with `promptPerM: null` whenever
 *    it fell outside the *filtered* list, so an ordinary search query made the
 *    already-priced selection read as unpriced.
 *
 * One canonical representation now serves every path (browse, local search,
 * provider search, saved settings, restart hydration, price display, the model
 * test), and **metadata is never invented and never dropped**: a model that is
 * in the catalogue keeps its provider record; a model that is not yet hydrated
 * says so rather than claiming the provider published no price.
 *
 * Ordering rule: **exact models before aliases, then by id.** An alias can be
 * re-pointed upstream without the app noticing, which is precisely what a
 * benchmark must not tolerate; the picker says which is which.
 */

/** Where a model row's metadata came from — the difference between "unknown" and "unpriced". */
export type ModelMetadataSource =
  /** The provider's own catalogue record. */
  | 'provider'
  /** The small verified map below (a provider that publishes no metadata). */
  | 'known'
  /** Typed by the user / restored from settings and not yet hydrated. */
  | 'selected';

export interface CloudModelOption {
  id: string;
  label: string;
  /** The vendor half of the slug (`z-ai`), also used for author search. */
  author: string;
  /** Free in BOTH directions — a model with free input and paid output is not free. */
  free: boolean;
  /** USD per 1M input tokens, when the provider states it. `null` = not stated. */
  promptPerM: number | null;
  /** USD per 1M output tokens, when the provider states it. `null` = not stated. */
  completionPerM: number | null;
  /**
   * True when the provider's payload carried a pricing block whose numbers
   * parsed. `false` means the metadata was never hydrated OR the provider
   * publishes none — the UI must not present those as "the provider said it is
   * unavailable", because those are different facts.
   */
  pricingStated: boolean;
  /** Context window in tokens, when stated (OpenRouter publishes this). */
  contextLength: number | null;
  /**
   * The route/model maximum COMPLETION tokens, when the provider states one
   * (OpenRouter: `top_provider.max_completion_tokens`). Used by the reasoning
   * budget resolver to clamp `visible + reserve` to a number the model accepts,
   * rather than sending an impossible one. `null` = not stated (never guessed).
   */
  maxOutputTokens: number | null;
  /** Input/output modalities, bounded, when stated. */
  inputModalities: string[];
  outputModalities: string[];
  /** Bounded provider description, for the model summary card. */
  description: string;
  /**
   * A moving alias (`~`-prefixed, or a `-latest` name) or a non-default routing
   * variant (`:batch`). Selectable, but never silently substituted for an exact
   * model — the picker tags it and sorts it after the pinned ids.
   */
  alias: boolean;
  /**
   * LIVE capability metadata: does the provider say this model accepts tools?
   * `null` means the provider stated nothing (never conflate that with `false`).
   *
   * Atlas needs tool calling on its main model. This is deliberately a LABEL,
   * never a filter: the app cannot know better than the catalogue, and silently
   * dropping a model because of an outdated local table is the class of bug this
   * release exists to fix. A model without tools is shown, marked, and still
   * testable — `Test Model` probes the capability for real.
   */
  toolCalling: boolean | null;
  /**
   * LIVE reasoning profile from the provider's own record (`reasoning`). `null`
   * or absent when the provider states none. Read by `boundedReasoningEffort`.
   */
  reasoning?: ReasoningProfile | null;
  /** The provider's pinned slug, when it publishes one (`canonical_slug`). */
  canonicalSlug?: string;
  /** Provenance of the row — see `ModelMetadataSource`. */
  metadataSource: ModelMetadataSource;
}

/**
 * How a model reasons, as OpenRouter publishes it per model.
 *
 * WHY THIS EXISTS (3.68.0, measured on the live mailbox): the configured model
 * `z-ai/glm-5.3-flash` publishes `mandatory: true, default_effort: "max"`. A
 * request that says nothing about reasoning therefore runs at MAXIMUM effort: a
 * trivial synthetic email spent 749 of 792 completion tokens reasoning (8.6 s),
 * every real mail analysis hit its 900-token cap with no JSON left, and chat
 * streams spent the whole 4,096-token budget thinking and returned "no content"
 * after 45–115 s. The same request at `effort: "low"` took 0.85 s with 0
 * reasoning tokens. The documented default, Gemini 3.1 Flash-Lite, publishes
 * `default_effort: "minimal"`, which is why this never showed before.
 */
export interface ReasoningProfile {
  /** Reasoning cannot be switched off (`enabled: false` is a 400). */
  mandatory: boolean;
  /** The model reasons when a request says nothing about it. */
  defaultEnabled: boolean;
  /** Effort levels the provider says it accepts, as published. */
  supportedEfforts: string[];
  /** The effort applied when a request says nothing. */
  defaultEffort: string | null;
}

export function parseReasoningProfile(raw: unknown): ReasoningProfile | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  return {
    mandatory: r.mandatory === true,
    defaultEnabled: r.default_enabled === true,
    supportedEfforts: Array.isArray(r.supported_efforts) ? r.supported_efforts.map(String).filter(Boolean) : [],
    defaultEffort: typeof r.default_effort === 'string' && r.default_effort ? r.default_effort : null,
  };
}

/** Lowest first. OpenRouter maps an effort a model does not list to its nearest one (measured). */
export const REASONING_EFFORT_ORDER = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const;

/**
 * The effort Atlas asks for, or `null` to leave the request untouched.
 *
 * Atlas's cloud work is bounded by design — a latency-budgeted chat turn, a
 * JSON extraction with a small output cap — so a model that reasons by default
 * is asked for its LOWEST published effort, exactly as the local think block is
 * capped (`--reasoning-budget`). Two cases are deliberately left alone:
 *
 *  - a model that does NOT reason by default: sending any effort would switch
 *    reasoning ON (on Anthropic it also collides with a small `max_tokens`);
 *  - a model already at its floor (Gemini 3.1 Flash-Lite, default `minimal`):
 *    its requests stay byte-identical to before. Asking it for `low` measured
 *    114 reasoning tokens where its default spends none.
 */
export function boundedReasoningEffort(profile: ReasoningProfile | null | undefined): string | null {
  if (!profile) return null;
  if (!profile.mandatory && !profile.defaultEnabled) return null;
  const rank = (effort: string): number => {
    const i = (REASONING_EFFORT_ORDER as readonly string[]).indexOf(effort);
    return i === -1 ? Number.POSITIVE_INFINITY : i;
  };
  const listed = profile.supportedEfforts.filter((e) => rank(e) !== Number.POSITIVE_INFINITY).sort((a, b) => rank(a) - rank(b));
  const lowest = listed[0] ?? 'minimal';
  if (profile.defaultEffort && rank(profile.defaultEffort) <= rank(lowest)) return null;
  return lowest;
}

/** Why a model is a poor fit for Atlas, or null when nothing is known against it. */
export function modelCapabilityNote(m: CloudModelOption): 'noTools' | null {
  return m.toolCalling === false ? 'noTools' : null;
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

/** The vendor half of an OpenRouter slug (`z-ai`), or `''`. */
export function authorOf(id: string): string {
  const raw = String(id ?? '');
  return raw.includes('/') ? raw.split('/')[0] : '';
}

/**
 * Parse one provider price into USD per 1M tokens.
 *
 * Four states, deliberately kept apart:
 *   `0`          → a legitimate zero (a free model) — returns 0;
 *   missing      → returns `null` (the caller decides what to say);
 *   `null`/empty → `null`;
 *   unparseable  → `null` (never NaN, never a fabricated number).
 *
 * The `?? '1'` sentinel this replaces turned a missing block into
 * **$1,000,000/M** — the defect 3.65.2 fixed and this function pins.
 */
export function pricePerMillion(raw: unknown): number | null {
  if (raw === undefined || raw === null) return null;
  const text = String(raw).trim();
  if (text === '') return null;
  const value = Number.parseFloat(text);
  if (!Number.isFinite(value) || value < 0) return null;
  return value * 1_000_000;
}

/** A positively-stated price block, where every number parsed. */
function pricingStatedIn(m: any): boolean {
  const prompt = pricePerMillion(m?.pricing?.prompt);
  const completion = pricePerMillion(m?.pricing?.completion);
  return prompt !== null && completion !== null;
}

/**
 * USD per 1M tokens, rendered deterministically — no `Intl`, for the same reason
 * `dateFormat.ts` and `currencyFormat.ts` do not ask it: WebView2 can ship
 * trimmed ICU data and `Intl.NumberFormat` then silently renders the machine's
 * locale. Provider prices are quoted in dollars, so the symbol is `$`.
 *
 * Significant digits are PRESERVED rather than rounded to a fixed width
 * (`$0.0625` stays `$0.0625`, not `$0.063`) and never fewer than two decimals
 * (`$0.10`, `$1.20`) — rounding a price up is a wrong number on a settings
 * screen, and `$0.1` reads as a typo.
 */
export function formatPricePerMillion(value: number | null): string {
  if (value === null || !Number.isFinite(value) || value < 0) return '—';
  const [whole, fractionRaw] = value.toFixed(6).split('.');
  let fraction = (fractionRaw ?? '').replace(/0+$/, '');
  while (fraction.length < 2) fraction += '0';
  return `$${whole}.${fraction}`;
}

/** One catalogue entry from OpenRouter's `/api/v1/models` shape. */
export function parseOpenRouterModel(m: any): CloudModelOption | null {
  const id = String(m?.id ?? '').trim();
  if (!id) return null;
  const prompt = pricePerMillion(m?.pricing?.prompt);
  const completion = pricePerMillion(m?.pricing?.completion);
  const stated = pricingStatedIn(m);
  // LIVE capability metadata. `supported_parameters` is the provider's own
  // statement about the model; `null` when the field is absent (a provider that
  // does not publish one is not a provider that said "no tools").
  const supported = Array.isArray(m?.supported_parameters) ? (m.supported_parameters as unknown[]).map(String) : null;
  const canonicalSlug = String(m?.canonical_slug ?? '').trim();
  const context = Number(m?.context_length);
  const maxOut = Number(m?.top_provider?.max_completion_tokens);
  const inputModalities = Array.isArray(m?.architecture?.input_modalities)
    ? (m.architecture.input_modalities as unknown[]).map(String).filter(Boolean)
    : [];
  const outputModalities = Array.isArray(m?.architecture?.output_modalities)
    ? (m.architecture.output_modalities as unknown[]).map(String).filter(Boolean)
    : [];
  return {
    id,
    label: String(m?.name || knownModelMetadata('openrouter', id)?.label || id),
    author: authorOf(id),
    free: stated && prompt === 0 && completion === 0,
    promptPerM: prompt,
    completionPerM: completion,
    pricingStated: stated,
    contextLength: Number.isFinite(context) && context > 0 ? context : null,
    maxOutputTokens: Number.isFinite(maxOut) && maxOut > 0 ? maxOut : null,
    inputModalities,
    outputModalities,
    description: String(m?.description ?? '').trim(),
    alias: isMovingAlias(id),
    toolCalling: supported ? supported.includes('tools') : null,
    reasoning: parseReasoningProfile(m?.reasoning),
    ...(canonicalSlug ? { canonicalSlug } : {}),
    metadataSource: 'provider',
  };
}

export function parseOpenRouterCatalog(json: any): CloudModelOption[] {
  const rows: any[] = Array.isArray(json?.data) ? json.data : [];
  return sortCatalog(rows.map(parseOpenRouterModel).filter((m): m is CloudModelOption => !!m));
}

// ── Verified known-model metadata ────────────────────────────────────────────
//
// A VERY small map, only for models the app itself ships or benchmarks, used to
// supply the human identity (and a pricing summary where the provider API
// publishes none). Rules, so this cannot grow into a second catalogue:
//
//   • a LIVE catalogue record is primary — a known entry never substitutes it;
//   • a known entry ADDS a model the live list omitted (OpenRouter pages or
//     provider outages can) and FILLS a missing/raw display label;
//   • the canonical id remains the source of truth for calls, and an unavailable
//     model still fails honestly at the API.
//
// DeepSeek publishes display names and effort metadata on `/models` but no
// pricing; this map supplies the human identity, the documented pricing
// presentation, and the two verified capabilities the endpoint does not state:
//
//   • function calling — documented for both chat models at
//     https://api-docs.deepseek.com/guides/tool_calls and verified live against
//     the Direct route before this entry was added;
//   • nothing about reasoning levels — those come from the LIVE `effort` block,
//     never from this map.
//
// Verified 2026-10-22 against https://api-docs.deepseek.com (models
// `deepseek-flash` = DeepSeek-V4.1-Flash-1017 and `deepseek-v4-pro`).
export interface KnownModelMetadata {
  label: string;
  /** Which pricing presentation the UI should use, when the API publishes none. */
  pricingSummary?: 'deepseekTiered' | 'deepseekProTiered';
  /** A capability the provider documents but does not state on `/models`. */
  toolCalling?: boolean;
}

export const KNOWN_MODEL_METADATA: Record<string, Record<string, KnownModelMetadata>> = {
  deepseek: {
    'deepseek-flash': {
      label: 'DeepSeek V4.1 Flash',
      pricingSummary: 'deepseekTiered',
      toolCalling: true,
    },
    'deepseek-v4-pro': {
      label: 'DeepSeek V4 Pro',
      pricingSummary: 'deepseekProTiered',
      toolCalling: true,
    },
  },
  openrouter: {
    'z-ai/glm-5.3-flash': { label: 'Z.ai: GLM 5.3 Flash' },
    'deepseek/deepseek-v4.1-flash': { label: 'DeepSeek: DeepSeek V4.1 Flash' },
    'google/gemini-3.1-flash-lite': { label: 'Google: Gemini 3.1 Flash-Lite' },
  },
};

export function knownModelMetadata(provider: CatalogProvider, id: string): KnownModelMetadata | null {
  return KNOWN_MODEL_METADATA[provider]?.[String(id ?? '').trim()] ?? null;
}

/**
 * A row for a model id the catalogue does not currently hold — a saved model
 * whose provider refresh failed, or an id the user typed. Marked `selected` so
 * NO surface can claim the provider published (or withheld) a price for it:
 * it has simply not been hydrated yet.
 */
export function placeholderModel(provider: CatalogProvider, id: string): CloudModelOption {
  const known = knownModelMetadata(provider, id);
  return {
    id,
    label: known?.label || id,
    author: authorOf(id),
    free: false,
    promptPerM: null,
    completionPerM: null,
    pricingStated: false,
    contextLength: null,
    maxOutputTokens: null,
    inputModalities: [],
    outputModalities: [],
    description: '',
    alias: isMovingAlias(id),
    toolCalling: null,
    metadataSource: known ? 'known' : 'selected',
  };
}

/**
 * Merge known metadata into a parsed catalogue: add what is missing, fill a raw
 * label, never replace a live record's own name or price.
 */
export function mergeKnownModels(provider: CatalogProvider, models: CloudModelOption[]): CloudModelOption[] {
  const merged = models.map((m) => {
    const known = knownModelMetadata(provider, m.id);
    if (!known) return m;
    const next: CloudModelOption = { ...m };
    if (!m.label || m.label === m.id) next.label = known.label;
    // A live record wins; known metadata only fills what the provider did not
    // state. `null` is silence, never "does not support tools".
    if (known.toolCalling !== undefined && m.toolCalling === null) {
      next.toolCalling = known.toolCalling;
    }
    return next;
  });
  const present = new Set(merged.map((m) => m.id));
  for (const [id, known] of Object.entries(KNOWN_MODEL_METADATA[provider] ?? {})) {
    if (!present.has(id)) {
      const placeholder = { ...placeholderModel(provider, id), label: known.label };
      if (known.toolCalling !== undefined) placeholder.toolCalling = known.toolCalling;
      merged.push(placeholder);
    }
  }
  return sortCatalog(merged);
}

/**
 * DeepSeek's `/models` states more than ids: display name, context/output
 * limits, modalities, and the effort levels available in thinking mode.
 *
 * The stored profile is the LIVE one. `none` is added only when the endpoint
 * published levels, because the Chat Completions reference states that
 * `reasoning_effort: "none"` disables thinking mode (the models endpoint lists
 * only the levels available once thinking is on). That single documented value
 * is what lets Atlas's policy express "do not think" without inventing a level.
 */
export function parseDeepSeekCatalog(json: any): CloudModelOption[] {
  return sortCatalog(
    ((json?.data ?? []) as any[])
      .map((m): CloudModelOption | null => {
        const id = String(m?.id ?? '').trim();
        if (!id) return null;
        const known = knownModelMetadata('deepseek', id);
        const effort = m?.effort && typeof m.effort === 'object' ? m.effort : null;
        const published = Array.isArray(effort?.supported_levels)
          ? effort.supported_levels.map(String).map((s: string) => s.trim()).filter(Boolean)
          : [];
        const reasoning: ReasoningProfile | null = published.length
          ? {
              // Thinking is the provider default but is explicitly switchable.
              mandatory: false,
              defaultEnabled: true,
              supportedEfforts: ['none', ...published.filter((v: string) => v !== 'none')],
              defaultEffort:
                typeof effort?.default_level === 'string' && effort.default_level
                  ? effort.default_level
                  : null,
            }
          : null;
        const context = Number(m?.context_window);
        const maxOutput = Number(m?.max_output_tokens);
        return {
          ...placeholderModel('deepseek', id),
          label: String(m?.name || known?.label || id),
          contextLength: Number.isFinite(context) && context > 0 ? context : null,
          maxOutputTokens: Number.isFinite(maxOutput) && maxOutput > 0 ? maxOutput : null,
          inputModalities: Array.isArray(m?.input_modalities)
            ? m.input_modalities.map(String).filter(Boolean)
            : [],
          outputModalities: Array.isArray(m?.output_modalities)
            ? m.output_modalities.map(String).filter(Boolean)
            : [],
          reasoning,
          // This row CAME FROM the provider's live catalogue, so it is
          // `provider` provenance even though the display label/tool capability
          // come from the small verified map. Marking a live row `known` made
          // the Settings card tell the user a present model was "not in the live
          // catalogue" — the exact confusion this release fixes. The PRICE is
          // still null (the endpoint publishes none) and is explained by the
          // documented pricing note.
          metadataSource: 'provider',
          // `/models` does not state tool support. The two chat ids are
          // documented and live-verified tool callers; any other id stays
          // `null` (unknown) rather than being guessed.
          toolCalling: known?.toolCalling ?? null,
        };
      })
      .filter((m): m is CloudModelOption => !!m),
  );
}

/** One catalogue entry from Google's `generativelanguage` models list. */
export function parseGeminiCatalog(json: any): CloudModelOption[] {
  return sortCatalog(
    ((json?.models ?? []) as any[])
      // Only models that can answer a chat turn.
      .filter((m: any) => (m?.supportedGenerationMethods || []).includes('generateContent'))
      .map((m: any) => {
        // Google returns "models/gemini-x"; the API wants the bare id.
        const id = String(m.name || '').split('/').pop() || '';
        return {
          ...placeholderModel('gemini', id),
          id,
          label: String(m.displayName || m.name || ''),
          metadataSource: 'provider' as const,
        };
      })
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
 * Token-normalise a model name or a query so punctuation and case never decide
 * whether a model is found.
 *
 * `Z.ai: GLM 5.3 Flash` → `z.ai glm 5.3 flash`, and so is `z-ai/glm-5.3-flash`,
 * `glm 5.3 flash` and `GLM5.3Flash` (dots are kept because `5.3` and `53` are
 * different models).
 */
export function normalizeModelText(text: string): string {
  return String(text ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9.]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Separators collapsed entirely — `zai` ↔ `z-ai`, `glm53flash` ↔ `glm-5.3-flash`. */
function squashModelText(text: string): string {
  return normalizeModelText(text).replace(/[^a-z0-9]/g, '');
}

/**
 * How well a record matches, as an ordered tier (lower is better), or `null`.
 *
 * The tiers exist so the picker can put the model a human actually named at the
 * TOP of a 20-row result rather than wherever `Array.filter` happened to leave
 * it:
 *
 *   0  exact id / canonical slug / display label
 *   1  raw case-insensitive substring of the query in the id or label
 *   2  normalised phrase containment (punctuation-insensitive)
 *   3  the query names the author (`zai` → `z-ai`)
 *   4  every query token appears somewhere
 *   5  a token-prefix match (`glm 5.3 fl` → `glm 5.3 flash`)
 *   6  fully squashed containment (last resort, shortest query length 3)
 */
export function rankTierOf(m: CloudModelOption, rawQuery: string): number | null {
  const q = normalizeModelText(rawQuery);
  if (!q) return 0;
  const raw = String(rawQuery ?? '').trim().toLowerCase();

  const idNorm = normalizeModelText(m.id);
  const labelNorm = normalizeModelText(m.label);
  const slugNorm = m.canonicalSlug ? normalizeModelText(m.canonicalSlug) : '';
  const authorNorm = normalizeModelText(m.author);

  // 0 — the user typed exactly this model.
  if (idNorm === q || labelNorm === q || (slugNorm && slugNorm === q)) return 0;
  if (raw && (m.id.toLowerCase() === raw || String(m.canonicalSlug ?? '').toLowerCase() === raw)) return 0;

  // 1 — raw substring, so a query containing a character the tokeniser strips
  // (a colon in `z-ai:glm`) still matches.
  if (raw.length > 0 && (m.id.toLowerCase().includes(raw) || m.label.toLowerCase().includes(raw))) return 1;

  // 2 — normalised phrase.
  if (idNorm.includes(q) || labelNorm.includes(q) || (slugNorm && slugNorm.includes(q))) return 2;

  // 3 — the author alone: `zai` IS `z-ai`, and naming the vendor is how people
  // narrow a 450-model list.
  const squashed = squashModelText(q);
  if (authorNorm && squashed.length >= 2 && squashModelText(authorNorm) === squashed) return 3;

  // 4 — every token present, in any order (`flash glm` finds GLM 5.3 Flash).
  const tokens = q.split(' ').filter(Boolean);
  if (tokens.length > 1) {
    const haystack = `${idNorm} ${labelNorm} ${authorNorm} ${slugNorm}`;
    if (tokens.every((t) => haystack.includes(t))) return 4;
  }

  // 5 — token prefixes, so an unfinished word still narrows.
  if (tokens.length >= 1 && tokens.every((t) => t.length >= 2)) {
    const words = `${idNorm} ${labelNorm} ${authorNorm} ${slugNorm}`.split(' ');
    if (tokens.every((t) => words.some((w) => w.startsWith(t)))) return 5;
  }

  // 6 — squashed containment: `glm53flash` finds `glm-5.3-flash`. Deliberately
  // last and length-gated at 4+, because it is the only tier that ignores the
  // difference between `5.3` and `53` — and a 3-character squashed query like
  // `g.l.m` must NOT match GLM, exactly as the pre-3.66 rule had it.
  if (squashed.length >= 4) {
    if (squashModelText(m.id).includes(squashed)) return 6;
    if (squashModelText(m.label).includes(squashed)) return 6;
  }

  return null;
}

/** Does this entry match the query in ANY of the ways a person might type it? */
export function modelMatchesQuery(m: CloudModelOption, rawQuery: string): boolean {
  return rankTierOf(m, rawQuery) !== null;
}

/**
 * Rank the WHOLE catalogue for a query. The corpus is every model the app has —
 * the display window is applied to the RESULT, never to the corpus.
 */
export function rankCatalogMatches(models: CloudModelOption[], query: string): CloudModelOption[] {
  const q = String(query ?? '').trim();
  if (!q) return [...models];
  const scored: Array<{ m: CloudModelOption; tier: number; index: number }> = [];
  for (let index = 0; index < models.length; index++) {
    const tier = rankTierOf(models[index], q);
    if (tier === null) continue;
    scored.push({ m: models[index], tier, index });
  }
  scored.sort((a, b) => {
    if (a.tier !== b.tier) return a.tier - b.tier;
    // Within a tier: an exact model beats an alias, then alphabetical id —
    // the same ordering `sortCatalog` gives the unfiltered list.
    if (a.m.alias !== b.m.alias) return a.m.alias ? 1 : -1;
    return a.m.id.localeCompare(b.m.id);
  });
  return scored.map((s) => s.m);
}

/** What `browseCatalog` decided to show, and whether anything was withheld. */
export interface CatalogBrowse {
  visible: CloudModelOption[];
  /** Matches before the display window is applied. */
  matched: number;
  /** The whole catalogue, so the UI can say "300 of 455" instead of lying. */
  total: number;
  /** True when `matched > visible.length` — NEVER silent. */
  truncated: boolean;
}

/**
 * The list the picker shows.
 *
 * SEARCH FIRST, LIMIT FOR RENDERING AFTERWARDS. The window exists because 457
 * `<Item>`s is a sluggish list; it must never define the corpus. Queries are
 * answered from the ENTIRE catalogue and ranked, and only then cut to `limit`
 * — the previous `matches.slice(0, 300)` said nothing and is why a user who
 * scrolled could never reach `z-ai/glm-5.3-flash`.
 *
 * The caller grows `limit` for "Show more", so the whole catalogue stays
 * reachable for someone who does not know what to search for; `truncated` and
 * the counts tell them it is windowed.
 */
export function browseCatalog(models: CloudModelOption[], query: string, limit = DEFAULT_VISIBLE): CatalogBrowse {
  const matches = rankCatalogMatches(models, query);
  return {
    visible: matches.slice(0, Math.max(1, limit)),
    matched: matches.length,
    total: models.length,
    truncated: matches.length > limit,
  };
}

/**
 * Search the catalogue the way a PM types. Matching is token-normalised on both
 * sides — punctuation and separators collapse, so "Z.ai GLM 5.3 Flash" finds
 * the label "Z.ai: GLM 5.3 Flash" (the colon stopped a raw substring match) and
 * "z-ai/glm-5.3" finds the id, whatever dashes, slashes or dots were typed.
 */
export function searchCatalog(models: CloudModelOption[], query: string, limit = DEFAULT_VISIBLE): CloudModelOption[] {
  return browseCatalog(models, query, limit).visible;
}

/** The catalogue entry for an id, exactly or case-insensitively. */
export function findCatalogModel(models: CloudModelOption[], id: string): CloudModelOption | null {
  const wanted = String(id ?? '').trim();
  if (!wanted) return null;
  const exact = models.find((m) => m.id === wanted);
  if (exact) return exact;
  const lower = wanted.toLowerCase();
  return models.find((m) => m.id.toLowerCase() === lower) ?? null;
}

// ── Merging a remote search into the local catalogue ─────────────────────────

/**
 * Merge one catalogue into another by id. Incoming entries win — a fresh server
 * response is newer than what the cache holds — but a field the incoming record
 * does not state never erases one that was known.
 */
export function mergeCatalogOptions(
  existing: CloudModelOption[],
  incoming: CloudModelOption[],
): CloudModelOption[] {
  const byId = new Map(existing.map((m) => [m.id, m]));
  for (const m of incoming) {
    const prior = byId.get(m.id);
    byId.set(
      m.id,
      prior
        ? {
            ...prior,
            ...m,
            // A row that has not been hydrated in this response must not erase
            // metadata an earlier one carried. Pricing is the case that matters:
            // a bare id from a provider search would otherwise blank a price.
            promptPerM: m.pricingStated ? m.promptPerM : prior.promptPerM,
            completionPerM: m.pricingStated ? m.completionPerM : prior.completionPerM,
            pricingStated: m.pricingStated || prior.pricingStated,
            contextLength: m.contextLength ?? prior.contextLength,
            maxOutputTokens: m.maxOutputTokens ?? prior.maxOutputTokens,
            description: m.description || prior.description,
            label: m.label && m.label !== m.id ? m.label : prior.label,
            toolCalling: m.toolCalling ?? prior.toolCalling,
            reasoning: m.reasoning ?? prior.reasoning ?? null,
            canonicalSlug: m.canonicalSlug ?? prior.canonicalSlug,
            inputModalities: (m.inputModalities ?? []).length ? m.inputModalities : prior.inputModalities,
            outputModalities: (m.outputModalities ?? []).length ? m.outputModalities : prior.outputModalities,
            metadataSource: m.metadataSource === 'provider' ? 'provider' : prior.metadataSource,
          }
        : m,
    );
  }
  return sortCatalog([...byId.values()]);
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
  if (id === 'deepseek-v4-pro') return 'DeepSeek V4 Pro';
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
  /**
   * True when the list was seeded by a provider SEARCH rather than by reading
   * the whole catalogue.
   *
   * Found in the BUILT app, and it is the same failure this release exists to
   * fix, one layer down: the picker hydrates its saved model as soon as it
   * mounts — before the catalogue arrives — and that search used to write a
   * 5-entry cache stamped `Date.now()`. The ordinary fetch that followed then
   * took the "cache is fresh" shortcut and returned those five models as the
   * ENTIRE catalogue for ten minutes: an empty picker, a selected model that no
   * longer resolved, and a false "the provider published no usable pricing".
   *
   * A partial list may still be merged (it is additive and never shrinks), but
   * it can never satisfy the freshness window.
   */
  partial: boolean;
}

const CACHE_TTL_MS = 10 * 60 * 1000;
const cache = new Map<CatalogProvider, CacheEntry>();

export function getCachedCatalog(provider: CatalogProvider): CacheEntry | null {
  return cache.get(provider) ?? null;
}

export function __resetCatalogCache(): void {
  cache.clear();
  reasoningLookups.clear();
  reasoningLookupFailedAt.clear();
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
 *
 * `force` bypasses the TTL (the Refresh button). `query` asks the PROVIDER to
 * search — see `searchCloudCatalog`.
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
  return fetchCatalogInternal(provider, { ...options, query: '' });
}

/**
 * Provider-side model search — the escape hatch that keeps a model introduced
 * upstream today from needing an Atlas release tomorrow.
 *
 * The local catalogue is a snapshot; OpenRouter's `/api/v1/models?q=` is the
 * live index. When a query matches nothing locally, asking the provider is the
 * difference between "this model does not exist" and "this model is newer than
 * the copy on screen". Results are MERGED into the cache so the model stays
 * selectable afterwards, and the merge never removes an existing entry.
 *
 * The caller owns debounce and staleness (Settings keeps a monotonic request
 * sequence and ignores any reply that is not the newest one); this function
 * only reports whether its own request succeeded.
 */
export async function searchCloudCatalog(
  provider: CatalogProvider,
  query: string,
  options: { key?: string; fetcher?: typeof fetch } = {},
): Promise<CatalogResult> {
  const q = String(query ?? '').trim();
  if (!q) {
    const cached = cache.get(provider);
    return { models: cached?.models ?? [], fresh: false, retained: false, error: null };
  }
  return fetchCatalogInternal(provider, { ...options, query: q });
}

/**
 * Hydrate ONE model id that the current catalogue does not hold — a saved model
 * after a provider refresh, or a model discovered upstream today. Asks the
 * provider's own search for the exact id, merges the result into the cache, and
 * returns the record when the provider knows it. `null` means the provider did
 * not answer with that model, which is honest: the row stays `selected` and no
 * price is claimed.
 */
export async function hydrateModelFromProvider(
  provider: CatalogProvider,
  id: string,
  options: { key?: string; fetcher?: typeof fetch } = {},
): Promise<CloudModelOption | null> {
  const wanted = String(id ?? '').trim();
  if (!wanted) return null;
  // OpenRouter's search is the only provider-side model index this app uses;
  // Gemini's list is complete and DeepSeek's is tiny, so their cache is the
  // whole truth and a miss is a real miss.
  if (provider !== 'openrouter') return null;
  const res = await searchCloudCatalog(provider, wanted, options);
  return findCatalogModel(res.models, wanted);
}

// ── Reasoning bound at request time ─────────────────────────────────────────

/** How long a request waits for a model's profile before going out unbounded. */
const REASONING_LOOKUP_WAIT_MS = 2500;
/** A failed lookup is not retried on every request — a dead catalogue must not tax each call. */
const REASONING_LOOKUP_RETRY_MS = 5 * 60 * 1000;
const reasoningLookups = new Map<string, Promise<void>>();
const reasoningLookupFailedAt = new Map<string, number>();

function cachedRecordFor(provider: string, id: string): CloudModelOption | null {
  const key = catalogProviderOf(provider);
  if (!key) return null;
  return findCatalogModel(cache.get(key)?.models ?? [], id);
}

function catalogProviderOf(provider: string): CatalogProvider | null {
  return provider === 'openrouter' || provider === 'gemini' || provider === 'deepseek'
    ? provider
    : null;
}

/**
 * Start learning a route's reasoning profile — ONE model from OpenRouter's
 * catalogue, or the whole (tiny) DeepSeek catalogue, deduplicated and
 * fire-and-forget. Called where cloud services are initialised (boot and every
 * page load), so the first requests find it. The Settings picker fills the same
 * cache whenever the user changes model. A failed lookup is not retried for
 * `REASONING_LOOKUP_RETRY_MS`.
 */
export function prewarmReasoningProfile(
  model: string,
  options: { fetcher?: typeof fetch; provider?: string; key?: string } = {},
): Promise<void> {
  const provider = catalogProviderOf(options.provider ?? 'openrouter');
  const id = String(model ?? '').trim();
  if (!provider || !id) return Promise.resolve();
  if (provider === 'openrouter' && cachedRecordFor(provider, id)) return Promise.resolve();
  const lookupKey = `${provider}|${id}`;
  const existing = reasoningLookups.get(lookupKey);
  if (existing) return existing;
  const failedAt = reasoningLookupFailedAt.get(lookupKey);
  if (failedAt !== undefined && Date.now() - failedAt < REASONING_LOOKUP_RETRY_MS) {
    return Promise.resolve();
  }
  // OpenRouter can answer for ONE id; DeepSeek's catalogue is two models and
  // its `/models` call is the only way to learn the reasoning levels.
  if (provider === 'deepseek' && !options.key) return Promise.resolve();
  const pending = (
    provider === 'openrouter'
      ? hydrateModelFromProvider(provider, id, { fetcher: options.fetcher }).then((found) => {
          if (!found || found.metadataSource !== 'provider') {
            reasoningLookupFailedAt.set(lookupKey, Date.now());
          }
        })
      : fetchCloudCatalog(provider, { key: options.key, fetcher: options.fetcher }).then((res) => {
          if (res.error) reasoningLookupFailedAt.set(lookupKey, Date.now());
        })
  )
    .catch(() => {
      reasoningLookupFailedAt.set(lookupKey, Date.now());
    })
    .finally(() => {
      reasoningLookups.delete(lookupKey);
    });
  reasoningLookups.set(lookupKey, pending);
  return pending;
}

/**
 * The reasoning effort an OpenRouter request for `model` should carry, or `null`
 * to send nothing. READS the catalogue cache; it never starts a fetch itself —
 * a request path that reaches for the network implicitly is how a unit test (or
 * an offline session) ends up waiting on a catalogue it never asked for. When a
 * prewarm for this model is already in flight it waits at most
 * `REASONING_LOOKUP_WAIT_MS` for it.
 *
 * Every miss degrades to `null`: the request goes out exactly as it did before
 * this existed. A slow catalogue must never hold a chat turn hostage.
 *
 * 3.79.23: this remains the LEGACY bound (the model's lowest published effort).
 * The adaptive policy reads the profile itself via `reasoningProfileForRequest`
 * and decides; this function is retained so the pre-3.79.23 behaviour can be
 * reproduced exactly as the Auto-with-no-ceiling safe floor.
 */
export async function reasoningEffortForRequest(
  model: string,
  options: { waitMs?: number } = {},
): Promise<string | null> {
  const profile = await reasoningProfileForRequest('openrouter', model, options);
  return boundedReasoningEffort(profile);
}

/**
 * The LIVE reasoning profile for an effective route, from the catalogue cache.
 *
 * A property of the ROUTE: OpenRouter publishes a `reasoning` block per model,
 * and DeepSeek Direct publishes `effort.supported_levels` / `default_level` on
 * `/models`. Gemini Direct and a custom endpoint resolve to `null`, which the
 * capability layer renders as UNSUPPORTED or UNKNOWN — never as "no reasoning".
 * Never starts a fetch; waits at most `waitMs` for a prewarm already in flight.
 */
export async function reasoningProfileForRequest(
  provider: string,
  model: string,
  options: { waitMs?: number } = {},
): Promise<ReasoningProfile | null> {
  if (provider !== 'openrouter' && provider !== 'deepseek') return null;
  const id = String(model ?? '').trim();
  if (!id) return null;
  const cached = cachedRecordFor(provider, id);
  if (cached) return cached.reasoning ?? null;
  const pending = reasoningLookups.get(`${provider}|${id}`);
  if (!pending) return null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    pending,
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, options.waitMs ?? REASONING_LOOKUP_WAIT_MS);
    }),
  ]);
  if (timer !== undefined) clearTimeout(timer);
  const hydrated = cachedRecordFor(provider, id);
  return hydrated ? hydrated.reasoning ?? null : null;
}

/**
 * The route/model maximum COMPLETION tokens, when the catalogue states one, for
 * the reasoning budget resolver's clamp. READS the cache only — never fetches,
 * so a request path cannot stall on a catalogue it did not ask for. `null` means
 * "not known", and the resolver then does not clamp (it never guesses a cap).
 */
export function modelMaxOutputTokens(provider: string, model: string): number | null {
  if (provider !== 'openrouter' && provider !== 'deepseek') return null;
  const id = String(model ?? '').trim();
  if (!id) return null;
  const record = cachedRecordFor(provider, id);
  return record?.maxOutputTokens ?? null;
}

// ── Native tool capability at request time (v3.79.23) ────────────────────────

/**
 * Whether the EFFECTIVE ROUTE (provider + model) can be sent provider-native
 * tool schemas, from the provider's OWN published metadata and the small
 * verified map where the provider documents a capability it does not state on
 * its model endpoint (DeepSeek's function calling).
 *
 * This is deliberately NOT a second capability system: it reads the SAME
 * catalogue record the model picker and the reasoning profile read. Three
 * states, and silence is never a capability:
 *
 *   • `supported`   — the provider says (or documents) this model accepts tools.
 *   • `unsupported` — the provider says it does not. Never send schemas.
 *   • `unknown`     — no record and no verified statement (Gemini Direct, a
 *                     custom endpoint, an unverified DeepSeek id). Do NOT
 *                     fabricate support; retain the textual action protocol.
 *
 * READS the cache only — never starts a fetch, exactly like
 * `reasoningProfileForRequest`. A miss is `unknown`, which keeps the existing
 * textual behaviour byte-for-byte.
 */
export type NativeToolCapability = 'supported' | 'unsupported' | 'unknown';

export function nativeToolCapabilityForRequest(provider: string, model: string): NativeToolCapability {
  if (provider !== 'openrouter' && provider !== 'deepseek') return 'unknown';
  const id = String(model ?? '').trim();
  if (!id) return 'unknown';
  const record = cachedRecordFor(provider, id);
  const stated = record?.toolCalling ?? knownModelMetadata(provider, id)?.toolCalling ?? null;
  if (stated === true) return 'supported';
  if (stated === false) return 'unsupported';
  return 'unknown';
}

async function fetchCatalogInternal(
  provider: CatalogProvider,
  options: { key?: string; fetcher?: typeof fetch; force?: boolean; query: string },
): Promise<CatalogResult> {
  const cached = cache.get(provider);
  const isSearch = options.query.length > 0;
  // A PARTIAL (search-seeded) cache is never "fresh": only a full catalogue read
  // may answer the freshness question. See `CacheEntry.partial`.
  if (!isSearch && !options.force && cached && !cached.partial && Date.now() - cached.at < CACHE_TTL_MS) {
    return { models: cached.models, fresh: false, retained: false, error: null };
  }

  const fetcher = options.fetcher ?? fetch;
  try {
    const { url, headers } = catalogRequest(provider, options.key, options.query);
    const res = await fetcher(url, { headers });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`HTTP ${res.status}${body ? ` — ${body.slice(0, 200)}` : ''}`);
    }
    const json = await res.json();
    const parsed =
      provider === 'gemini'
        ? parseGeminiCatalog(json)
        : provider === 'deepseek'
          ? parseDeepSeekCatalog(json)
          : parseOpenRouterCatalog(json);
    // The verified known metadata is merged, never substituted: a live record
    // keeps its own name and price, and a model the live list omitted (a paging
    // hiccup, a momentary provider outage) is still selectable and still fails
    // honestly at the API if upstream no longer serves it.
    const models = mergeKnownModels(provider, parsed);
    if (isSearch) {
      // A search result is ADDITIVE. It must not shrink the picker, and it must
      // not claim the full catalogue was just re-read: the entry stays PARTIAL
      // and keeps whatever timestamp the last real read gave it (0 when there
      // has never been one), so it can never satisfy the freshness window.
      const merged = mergeCatalogOptions(cached?.models ?? [], models);
      cache.set(provider, {
        at: cached && !cached.partial ? cached.at : 0,
        models: merged,
        retained: false,
        partial: true,
      });
      return { models: merged, fresh: true, retained: false, error: null };
    }
    cache.set(provider, { at: Date.now(), models, retained: false, partial: false });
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
 *
 * `q` is the provider's own free-text model search. Gemini and DeepSeek publish
 * no such parameter — for them the search stays local, which is honest because
 * their catalogues are short and fully fetched (OpenRouter's is neither).
 */
export function catalogRequest(
  provider: CatalogProvider,
  key: string | undefined,
  query = '',
): { url: string; headers: Record<string, string> } {
  const q = String(query ?? '').trim();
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
        url: `https://openrouter.ai/api/v1/models${q ? `?q=${encodeURIComponent(q)}` : ''}`,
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
