/**
 * ModelPicker — the ONE model-selection surface for every cloud provider.
 *
 * WHY THIS COMPONENT EXISTS (and what it replaced)
 *
 * Settings used to render three unrelated controls stacked in a 384 px card:
 * a filter input with no label, a Radix `Select` whose trigger had to fit a
 * label + id + price into 32 px, and a second unlabelled text field
 * ("or type a model id…"). Driving the BUILT app proved what that produced:
 *
 *   • the picker itself could not be searched — Radix `Select` typeahead only
 *     jumps to an item whose text STARTS with the keystrokes, so typing "glm"
 *     across 457 models appears to find nothing;
 *   • the second text field silently FABRICATED a catalogue entry: typing "glm"
 *     there created a model called "glm" with a false "Pricing unavailable", and
 *     pasting the full slug produced the right name with the same false price —
 *     because every keystroke wrote the store's model id, and the id was then
 *     rebuilt as a row with `promptPerM: null`;
 *   • the selected model's own row lost its price whenever it fell outside the
 *     FILTERED list, which any search query causes.
 *
 * So: one labelled combobox you can type into, searching the WHOLE catalogue,
 * with the provider search as a fallback for a model newer than the cache; a
 * metadata card that shows what the provider actually published; and a raw id
 * control moved behind a clearly-labelled manual option, where it belongs.
 *
 * The search corpus is `models` (the full catalogue). `windowSize` only bounds
 * RENDERING — "Show more" walks the whole thing, so nothing is permanently
 * hidden from a user who does not know what to search for.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { Command } from 'cmdk';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, Check, ChevronDown, RefreshCw, Search, Wrench } from 'lucide-react';

import { Badge } from '../ui/badge';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '../ui/popover';
import { cn } from '@/shared/utils/cn';
import { formatNumber } from '../../lib/currencyFormat';
import {
  browseCatalog,
  findCatalogModel,
  formatPricePerMillion,
  hydrateModelFromProvider,
  placeholderModel,
  searchCloudCatalog,
  type CatalogProvider,
  type CloudModelOption,
} from '../../lib/cloudModelCatalog';

/** Rows rendered before "Show more" — a dropdown of 457 items is sluggish. */
export const MODEL_PICKER_WINDOW = 60;
const SHOW_MORE_STEP = 120;

export interface ModelPickerProps {
  provider: CatalogProvider;
  /** The full catalogue, already merged and de-duplicated by the caller. */
  models: CloudModelOption[];
  /** The selected model id — may be a manual id the catalogue does not hold. */
  value: string;
  onChange: (id: string) => void;
  /** Row label. Defaults to "Model"; the hybrid stack names its heavy model. */
  label?: string;
  /** Re-fetch the whole catalogue (the Refresh control). */
  onRefresh: () => void;
  refreshing: boolean;
  /** A retained last-good catalogue after a failed refresh, already explained. */
  staleNote?: string | null;
  /** Credential for a provider-side search. Absent = local search only. */
  apiKey?: string;
  /** Provider-side search results to merge into the caller's catalogue. */
  onModelsDiscovered?: (models: CloudModelOption[]) => void;
  /** Extra note under the price row (DeepSeek's documented time-of-day rates). */
  pricingNote?: string | null;
  disabled?: boolean;
}

/**
 * The price pair, rendered the same way everywhere: input and output from the
 * provider's own numbers, and an honest statement when they were never
 * published — never "unavailable" for a row that was simply not hydrated.
 */
function PriceRow({ model, documented = false }: { model: CloudModelOption; documented?: boolean }) {
  const { t } = useTranslation('settings');
  if (model.pricingStated && model.promptPerM !== null && model.completionPerM !== null) {
    return (
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px]">
        <span className="text-muted-foreground">
          {t('settings:modelPriceInputLabel')}{' '}
          <span className="font-mono text-foreground">{formatPricePerMillion(model.promptPerM)}</span>
        </span>
        <span className="text-muted-foreground">
          {t('settings:modelPriceOutputLabel')}{' '}
          <span className="font-mono text-foreground">{formatPricePerMillion(model.completionPerM)}</span>
        </span>
        <span className="text-muted-foreground/80">{t('settings:modelPricePerMillionSuffix')}</span>
      </div>
    );
  }
  // The two ways a row can be unpriced are NOT the same fact:
  //   • not hydrated from the provider's catalogue (a typed id, a saved model
  //     the catalogue has not answered for yet — `selected`, or `known`, which
  //     is our own small verified map and not the provider's record at all)
  //     → say exactly that;
  //   • the provider's OWN record carried no usable price → say that.
  // Only a `provider` row may claim the second: rendering it for a row we never
  // hydrated is the false "pricing unavailable" this release exists to fix, and
  // it appearing on a `known` row (after leaving Settings and coming back) is
  // how the built app reproduced it.
  const hydrated = model.metadataSource === 'provider';
  // DeepSeek's model endpoint publishes no numbers, but its documented
  // time-of-day rates ARE shown directly below. Saying "the provider published
  // no usable pricing" there reads as missing metadata when the answer is on
  // the next line.
  if (documented) {
    return <p className="text-[11px] text-muted-foreground">{t('settings:modelPricingDocumented')}</p>;
  }
  const prose = hydrated
    ? t('settings:modelPricingNotPublished')
    : t('settings:modelPricingNotHydrated');
  return <p className="text-[11px] text-muted-foreground">{prose}</p>;
}

/** One row in the dropdown: name, canonical id, and the compact tags. */
function ModelRow({ model }: { model: CloudModelOption }) {
  const { t } = useTranslation('settings');
  return (
    <span className="flex min-w-0 flex-col">
      <span className="flex items-center gap-2 min-w-0">
        <span className="truncate">{model.label}</span>
        {model.alias && (
          <span className="shrink-0 text-[10px] text-muted-foreground">{t('settings:movingAliasTag')}</span>
        )}
        {model.free && (
          <span className="shrink-0 text-[10px] text-amber-600">{t('settings:freeRateLimitedTag')}</span>
        )}
        {model.toolCalling === false && (
          <span className="shrink-0 text-[10px] text-amber-600">{t('settings:noToolCallingTag')}</span>
        )}
      </span>
      <span className="flex items-center gap-2 min-w-0 text-[10px] text-muted-foreground">
        <span className="truncate font-mono">{model.id}</span>
        {model.pricingStated && model.promptPerM !== null && (
          <span className="shrink-0">{t('settings:modelPriceInShort', { price: formatPricePerMillion(model.promptPerM) })}</span>
        )}
      </span>
    </span>
  );
}

export function ModelPicker(props: ModelPickerProps) {
  const { t } = useTranslation('settings');
  const {
    provider,
    models,
    value,
    onChange,
    label,
    onRefresh,
    refreshing,
    staleNote,
    apiKey,
    onModelsDiscovered,
    pricingNote,
    disabled,
  } = props;

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [windowSize, setWindowSize] = useState(MODEL_PICKER_WINDOW);
  const [remoteState, setRemoteState] = useState<'idle' | 'searching' | 'failed'>('idle');
  const [remoteError, setRemoteError] = useState<string | null>(null);
  const [hydrating, setHydrating] = useState(false);
  const searchSeq = useRef(0);

  // A query change resets the render window: the count belongs to THIS query.
  useEffect(() => {
    setWindowSize(MODEL_PICKER_WINDOW);
  }, [query]);

  const browse = useMemo(() => browseCatalog(models, query, windowSize), [models, query, windowSize]);

  const selected = useMemo(
    () => findCatalogModel(models, value) ?? placeholderModel(provider, value),
    [models, value, provider],
  );
  const selectedInCatalog = !!findCatalogModel(models, value);

  /**
   * Hydrate a selected id the catalogue does not hold (a saved model, or an id
   * typed as a manual override). The row stays `selected` — and says so — until
   * the provider answers; only then can a price be shown, and only from the
   * provider's own numbers.
   */
  useEffect(() => {
    if (!value || selectedInCatalog || provider !== 'openrouter' || !apiKey) return;
    let cancelled = false;
    setHydrating(true);
    void hydrateModelFromProvider(provider, value, { key: apiKey })
      .then((found) => {
        if (cancelled || !found || !onModelsDiscovered) return;
        onModelsDiscovered([found]);
      })
      .catch(() => {
        /* a failed hydration is not an error: the row stays marked un-hydrated */
      })
      .finally(() => {
        if (!cancelled) setHydrating(false);
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, selectedInCatalog, provider, apiKey]);

  /**
   * Provider-side search, used ONLY when the local catalogue cannot answer.
   * Debounced, sequence-guarded (a slow reply to an earlier keystroke can never
   * replace a later query's results), and additive — it never shrinks the list.
   */
  useEffect(() => {
    if (!open) return;
    if (provider !== 'openrouter' || !apiKey) return;
    const q = query.trim();
    if (q.length < 3) {
      setRemoteState('idle');
      return;
    }
    if (browse.matched > 0) {
      setRemoteState('idle');
      return;
    }
    const seq = ++searchSeq.current;
    const timer = setTimeout(() => {
      setRemoteState('searching');
      void searchCloudCatalog(provider, q, { key: apiKey })
        .then((res) => {
          if (seq !== searchSeq.current) return;
          if (res.models.length > 0) onModelsDiscovered?.(res.models);
          if (res.error) {
            setRemoteState('failed');
            setRemoteError(res.error);
          } else {
            setRemoteState('idle');
            setRemoteError(null);
          }
        })
        .catch((e) => {
          if (seq !== searchSeq.current) return;
          setRemoteState('failed');
          setRemoteError(String(e));
        });
    }, 350);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, open, provider, apiKey, browse.matched]);

  const choose = (id: string) => {
    onChange(id);
    setOpen(false);
  };

  const triggerLabel = selected.label || selected.id || t('settings:selectModelPlaceholder');

  return (
    <div className="grid gap-3" data-testid="model-picker">
      <div className="grid gap-1.5">
        <Label className="text-xs">{label ?? t('settings:modelLabelGeneric')}</Label>
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              role="combobox"
              aria-expanded={open}
              aria-haspopup="listbox"
              disabled={disabled}
              data-testid="model-picker-trigger"
              className={cn(
                'flex w-full items-center justify-between gap-3 rounded-md border border-input bg-background px-3 py-2 text-left text-xs',
                'ring-offset-background focus:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2',
                'disabled:cursor-not-allowed disabled:opacity-50',
              )}
            >
              <span className="flex min-w-0 flex-col">
                <span className="truncate font-medium">{triggerLabel}</span>
                <span className="truncate font-mono text-[10px] text-muted-foreground">
                  {selected.id || t('settings:noModelSelected')}
                </span>
              </span>
              <ChevronDown className="h-4 w-4 shrink-0 opacity-50" aria-hidden="true" />
            </button>
          </PopoverTrigger>
          <PopoverContent
            align="start"
            className="w-[var(--radix-popover-trigger-width)] min-w-[22rem] p-0"
            data-testid="model-picker-popover"
          >
            <Command shouldFilter={false} label={t('settings:modelSearchPlaceholder')}>
              <div className="flex items-center gap-2 border-b px-2.5 py-2">
                <Search className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                <Command.Input
                  value={query}
                  onValueChange={setQuery}
                  autoFocus
                  data-testid="model-picker-search"
                  placeholder={t('settings:modelSearchPlaceholder')}
                  className="h-6 w-full bg-transparent text-xs outline-none placeholder:text-muted-foreground"
                />
              </div>
              <Command.List className="max-h-72 overflow-y-auto overscroll-contain p-1" data-testid="model-picker-list">
                <Command.Empty className="px-2 py-3 text-[11px] text-muted-foreground">
                  {remoteState === 'searching'
                    ? t('settings:searchingProviderCatalog', { query })
                    : remoteState === 'failed'
                      ? t('settings:providerSearchFailed', { reason: remoteError ?? '' })
                      : t('settings:modelNoMatches', { query })}
                </Command.Empty>
                {browse.visible.map((m) => (
                  <Command.Item
                    key={m.id}
                    value={m.id}
                    onSelect={() => choose(m.id)}
                    data-testid="model-picker-option"
                    className={cn(
                      'flex w-full cursor-pointer items-center justify-between gap-2 rounded-sm px-2 py-1.5 text-xs',
                      'data-[selected=true]:bg-accent data-[selected=true]:text-accent-foreground',
                    )}
                  >
                    <ModelRow model={m} />
                    {m.id === value && <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
                  </Command.Item>
                ))}
              </Command.List>
              <div className="flex items-center justify-between gap-2 border-t px-2.5 py-2 text-[10px] text-muted-foreground">
                <span data-testid="model-picker-count">
                  {query.trim()
                    ? t('settings:modelMatchCount', { shown: browse.visible.length, matched: browse.matched })
                    : t('settings:modelsAvailableCount', { n: browse.total })}
                </span>
                {browse.truncated && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-6 px-2 text-[10px]"
                    data-testid="model-picker-showmore"
                    onClick={() => setWindowSize((n) => n + SHOW_MORE_STEP)}
                  >
                    {t('settings:modelShowMore')}
                  </Button>
                )}
              </div>
            </Command>
          </PopoverContent>
        </Popover>
      </div>

      {/* ── The selected model's card: what the provider actually published ──
          A definition grid rather than one long line: model labels carry colons
          and ids carry slashes, and both overflowed the old 384 px row. Every
          value has `min-w-0` + `break-words`, so a long id wraps instead of
          clipping, and the pair of prices sits side by side where there is
          room and stacks where there is not. */}
      <div
        className="grid gap-2.5 rounded-md border bg-muted/30 px-3 py-2.5 min-w-0"
        data-testid="model-picker-detail"
      >
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <span className="min-w-0 break-words text-xs font-semibold">{triggerLabel}</span>
          {selected.toolCalling === true && (
            <Badge variant="secondary" className="gap-1 px-1.5 py-0 text-[10px]">
              <Wrench className="h-2.5 w-2.5" aria-hidden="true" />
              {t('settings:modelToolsSupported')}
            </Badge>
          )}
          {selected.toolCalling === false && (
            <Badge variant="outline" className="gap-1 px-1.5 py-0 text-[10px] text-amber-600">
              <AlertTriangle className="h-2.5 w-2.5" aria-hidden="true" />
              {t('settings:modelToolsNotSupported')}
            </Badge>
          )}
          {selected.toolCalling === null && (
            <span className="text-[10px] text-muted-foreground">{t('settings:modelToolsUnknown')}</span>
          )}
        </div>

        <div className="grid gap-1 min-w-0">
          <span className="text-[10px] uppercase tracking-wide text-muted-foreground/70">
            {t('settings:modelDetailIdLabel')}
          </span>
          <code className="block break-all rounded bg-background/60 px-1.5 py-1 font-mono text-[10px] text-muted-foreground">
            {selected.id || '—'}
          </code>
        </div>

        <div className="grid gap-1 min-w-0">
          <span className="text-[10px] uppercase tracking-wide text-muted-foreground/70">
            {t('settings:modelDetailPriceLabel')}
          </span>
          <PriceRow model={selected} documented={!!pricingNote} />
          {pricingNote && <p className="text-[10px] leading-snug text-muted-foreground">{pricingNote}</p>}
        </div>

        <div className="grid gap-1 min-w-0">
          <span className="text-[10px] uppercase tracking-wide text-muted-foreground/70">
            {t('settings:modelDetailFactsLabel')}
          </span>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
            {selected.contextLength !== null && (
              <span>
                {t('settings:modelContextLabel')}{' '}
                <span className="font-mono text-foreground">
                  {t('settings:modelContextTokens', { n: formatNumber(selected.contextLength) })}
                </span>
              </span>
            )}
            {selected.canonicalSlug && selected.canonicalSlug !== selected.id && (
              <span className="min-w-0 break-all">
                {t('settings:modelPinnedSlugLabel')}{' '}
                <span className="font-mono text-foreground">{selected.canonicalSlug}</span>
              </span>
            )}
            {selected.metadataSource !== 'provider' && (
              <span className="inline-flex items-center gap-1 text-amber-600">
                <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                {hydrating ? t('settings:modelHydrating') : t('settings:modelNotInCatalog')}
              </span>
            )}
          </div>
        </div>
      </div>

      {/* ── Catalogue controls ─────────────────────────────────────────────── */}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-7 text-[11px]"
          onClick={onRefresh}
          disabled={refreshing}
          data-testid="model-picker-refresh"
        >
          <RefreshCw className={cn('mr-1 h-3 w-3', refreshing && 'animate-spin')} aria-hidden="true" />
          {refreshing
            ? t('common:loading')
            : models.length > 0
              ? t('settings:refreshListButton')
              : t('settings:fetchAvailableModelsButton')}
        </Button>
        {models.length > 0 && (
          <span className="text-[10px] text-muted-foreground">
            {t('settings:modelsAvailableCount', { n: models.length })}
          </span>
        )}
        {staleNote && <span className="text-[10px] text-amber-600">{staleNote}</span>}
      </div>

      {/* ── Manual id: an ADVANCED control, not a second search field ──────── */}
      <details className="rounded-md border border-dashed px-3 py-2" data-testid="model-picker-manual">
        <summary className="cursor-pointer text-[11px] text-muted-foreground">
          {t('settings:modelManualToggle')}
        </summary>
        <div className="mt-2 grid gap-1.5">
          <Input
            value={value}
            onChange={(e) => onChange(e.target.value)}
            placeholder={t('settings:modelManualPlaceholder')}
            className="h-7 font-mono text-[11px]"
            data-testid="model-picker-manual-input"
          />
          <p className="text-[10px] leading-snug text-muted-foreground">{t('settings:modelManualHint')}</p>
        </div>
      </details>
    </div>
  );
}
