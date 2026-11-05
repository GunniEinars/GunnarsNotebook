import { useState, useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '../components/ui/card';
import { providerUsesCloud } from '../lib/aiRouting';
import { useLocaleStore, type UiLanguage } from '../store/useLocaleStore';
import { Tabs, TabsList, TabsTrigger, TabsContent } from '../components/ui/tabs';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Label } from '../components/ui/label';
import { Textarea } from '../components/ui/textarea';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../components/ui/select';
import { Switch } from '../components/ui/switch';
import { Badge } from '../components/ui/badge';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '../components/ui/dialog';
import {
  Save,
  Download,
  Palette,
  Bot,
  Server,
  RefreshCw,
  AlertCircle,
  CheckCircle2,
  Cpu,
  Zap,
  MessageSquare,
  Brain,
  ChevronRight,
  Link2,
  SendHorizonal,
  Eye,
  EyeOff,
  Layers,
  Cloud,
  FileText,
  Database,
  Upload,
  BarChart3,
  RotateCcw,
} from 'lucide-react';
import { PerformanceMonitor } from '../components/performance/PerformanceMonitor';
import type { OllamaHealthStatus } from '@/shared/types';
import { agentController } from '../lib/agentController';
import { ollamaService } from '../lib/ollamaService';
import { tauriAdapter } from '../lib/tauriAdapter';
import { useTheme } from '../components/ThemeProvider';
import { SettingsToggleRow } from '../components/settings/SettingsToggleRow';
import { useToast } from '../components/ui/toast';
import {
  useAiSettingsStore,
  AI_SETTINGS_DEFAULTS,
  computeAdaptiveDefaults,
  type AiSettings,
} from '../store/useAiSettingsStore';
import { useSettingsStore } from '../store/useSettingsStore';
import { appError } from '../store/useLogStore';
import {
  MODELS,
  getModelDisplayName,
  DEFAULT_LOCAL_CONTEXT_CHARS,
  LOCAL_CONTEXT_CHARS_MIN,
  LOCAL_CONTEXT_CHARS_MAX,
  LOCAL_DIRECTIVE_RESERVE_CHARS,
} from '../lib/models';
import { useLogStore, type LogLevel } from '../store/useLogStore';
import { formatDateTime, formatTime } from '../lib/dateFormat';
import { explainCloudFailure, isFreeOpenRouterModel } from '../lib/cloudErrors';
import { formatNumber } from '../lib/currencyFormat';
import {
  fetchCloudCatalog,
  findCatalogModel,
  mergeCatalogOptions,
  mergeKnownModels,
  prewarmReasoningProfile,
  type CatalogProvider,
  type CloudModelOption,
} from '../lib/cloudModelCatalog';
import {
  describeReasoningCapability,
  selectByValue,
  type ReasoningCapability,
} from '../lib/atlasReasoning/capability';
import { ModelPicker } from '../components/settings/ModelPicker';
import { AtlasCompatibilityCard } from '../components/settings/AtlasCompatibilityCard';
import {
  DEEPSEEK_DEFAULT_MODEL,
  setDeepSeekCredentials,
  type CloudProvider,
} from '../lib/cloudProviderFactory';
import { INTENDED_DEFAULT_CLOUD_MODEL } from '../lib/defaultCloudRoute';

// ─── Adaptive reasoning labels ────────────────────────────────────────────────
// A provider effort word maps through this table to a real i18n key; an
// unrecognised word falls back to a prettified raw value. Lookup-map shape is
// validated by i18nDiscipline.test.ts.
const REASONING_LEVEL_LABEL_KEY: Record<string, string> = {
  none: 'settings:reasoningLevelNone',
  minimal: 'settings:reasoningLevelMinimal',
  low: 'settings:reasoningLevelLow',
  medium: 'settings:reasoningLevelMedium',
  high: 'settings:reasoningLevelHigh',
  xhigh: 'settings:reasoningLevelXHigh',
  max: 'settings:reasoningLevelMax',
};

/** "No ceiling configured" sentinel — Radix forbids an empty SelectItem value. */
const REASONING_NO_CEILING = '__none__';

function prettifyEffort(value: string): string {
  const v = String(value ?? '').trim();
  return v ? v.charAt(0).toUpperCase() + v.slice(1) : v;
}

export type SimpleAIProvider = 'ollama' | 'openrouter' | 'hybrid';

// ─── Model tier descriptions shown in the UI ──────────────────────────────────
// labelKey/purposeKey are full 'ns:key' i18n lookup keys, read via t(tier.labelKey)
// at render time — this array stays data-only so it can live at module scope,
// outside the component's `t()` hook. (Lookup-map shape validated by i18nDiscipline.test.ts.)
const TIER_INFO = [
  {
    key: 'foreground' as const,
    labelKey: 'settings:tierMainModelLabel',
    model: MODELS.foreground,
    purposeKey: 'settings:tierMainModelPurpose',
    locked: true,
  },
  {
    key: 'vision' as const,
    labelKey: 'settings:tierVisionLabel',
    model: MODELS.vision,
    purposeKey: 'settings:tierVisionPurpose',
    locked: true,
  },
  {
    key: 'embed' as const,
    labelKey: 'settings:embeddingsLabel',
    model: MODELS.embedding,
    purposeKey: 'settings:tierEmbeddingsPurpose',
    locked: true,
  },
];

export function Settings() {
  const { theme, setTheme: updateAppTheme } = useTheme();
  const toast = useToast();
  const aiSettingsStore = useAiSettingsStore();

  // ── General / app settings (Tauri DB) ─────────────────────────────────────
  const [aiProvider, setAiProvider] = useState<SimpleAIProvider>('ollama');
  const [cloudProvider, setCloudProvider] = useState<CloudProvider>('openrouter');
  const [openRouterApiKey, setOpenRouterApiKey] = useState('');
  // The INITIAL value is the intended cloud-first route, not an unrelated
  // model: Settings auto-tests on mount, and that probe must never fire against
  // a model the app is not configured to use. `loadSettings` replaces this with
  // the saved choice a moment later.
  const [openRouterModel, setOpenRouterModel] = useState<string>(INTENDED_DEFAULT_CLOUD_MODEL);
  // Separate Gemini Direct credentials
  const [geminiApiKey, setGeminiApiKey] = useState('');
  const [geminiModel, setGeminiModel] = useState<string>('gemini-3.1-flash-lite');
  // Separate DeepSeek Direct credentials (schema v37; key is encrypted in the
  // settings row, never localStorage).
  const [deepseekApiKey, setDeepseekApiKey] = useState('');
  const [deepseekModel, setDeepseekModel] = useState<string>(DEEPSEEK_DEFAULT_MODEL);
  // Custom OpenAI-compatible endpoint
  const [customEndpointUrl, setCustomEndpointUrl] = useState<string>('');
  const [customEndpointApiKey, setCustomEndpointApiKey] = useState<string>('');
  const [customEndpointModel, setCustomEndpointModel] = useState<string>('gpt-4o');
  // Cloud model browser (OpenRouter / Gemini / DeepSeek share one catalogue view)
  const [cloudModelOptions, setCloudModelOptions] = useState<CloudModelOption[]>([]);
  const [fetchingOpenRouterModels, setFetchingOpenRouterModels] = useState(false);
  /** Set when the last catalogue fetch failed and an older list is being shown. */
  const [catalogStaleNote, setCatalogStaleNote] = useState<string | null>(null);
  // Cloud model test
  const [testingModel, setTestingModel] = useState(false);
  const [modelTestResult, setModelTestResult] = useState<'ok' | 'ok-no-tools' | 'fail' | null>(null);
  const [modelTestDetail, setModelTestDetail] = useState<string | null>(null);
  const [themeState, setThemeState] = useState<'light' | 'dark' | 'system'>(theme);
  const [defaultProjectType, setDefaultProjectType] = useState('construction');
  const [dateFormat, setDateFormat] = useState('MMM dd, yyyy');
  const [timeFormat, setTimeFormat] = useState('24h');
  const [language, setLanguage] = useState('auto');
  // Interface (UI chrome) language — distinct from the AI Response Language above,
  // which controls what language Atlas replies in, not what the app displays.
  const { t } = useTranslation(['settings', 'common']);
  const uiLanguage = useLocaleStore((s) => s.uiLanguage);
  const setUiLanguage = useLocaleStore((s) => s.setUiLanguage);
  // Automatic backups. These three columns have been in the settings schema
  // since v1 with sensible defaults and NOTHING reading them, so the app told
  // the user it was backing up weekly and never did.
  const [backupEnabled, setBackupEnabled] = useState(false);
  const [backupFrequency, setBackupFrequency] = useState('weekly');
  const [backupLocation, setBackupLocation] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [isLoaded, setIsLoaded] = useState(false);
  /** A failed settings read — shown instead of an endless spinner. */
  const [loadError, setLoadError] = useState<string | null>(null);

  // ── AI Settings (localStorage via Zustand) ────────────────────────────────
  const [aiDraft, setAiDraft] = useState<AiSettings>({ ...AI_SETTINGS_DEFAULTS });

  // ── Integrations ──────────────────────────────────────────────────────────
  const [telegramAllowlist, setTelegramAllowlist] = useState('');
  const [savingAllowlist, setSavingAllowlist] = useState(false);
  const [apiServerOnline, setApiServerOnline] = useState<boolean | null>(null); // null = checking


  /**
   * Fetch the model catalogue for whichever cloud provider is selected.
   *
   * Parsing, ordering and caching live in `cloudModelCatalog.ts` — this used to
   * be two inline fetchers that rendered models in id order with no cache and no
   * last-good retention. Three consequences: the `~`-prefixed moving aliases
   * sorted ABOVE the exact models (so a search for "GLM" showed "GLM Flash
   * Latest" and buried `z-ai/glm-5.3-flash`), a session that fetched before a
   * model existed never showed it, and a failed refresh could empty the picker.
   *
   * `force` backs the Refresh button; a plain call respects the 10-minute cache.
   */
  const fetchCloudModels = async (force = false) => {
    const provider: CatalogProvider =
      cloudProvider === 'gemini' ? 'gemini' : cloudProvider === 'deepseek' ? 'deepseek' : 'openrouter';
    const key = provider === 'gemini' ? geminiApiKey : provider === 'deepseek' ? deepseekApiKey : openRouterApiKey;
    if (!key) {
      toast.error(
        t('settings:apiKeyRequiredTitle'),
        provider === 'gemini'
          ? t('settings:enterGeminiKeyFirst')
          : provider === 'deepseek'
            ? t('settings:enterDeepseekKeyFirst')
            : t('settings:enterOpenRouterKeyFirst'),
      );
      return;
    }
    setFetchingOpenRouterModels(true);
    setCatalogStaleNote(null);
    try {
      const result = await fetchCloudCatalog(provider, { key, force });
      if (result.models.length > 0) setCloudModelOptions(result.models);
      else if (provider === 'deepseek') {
        // DeepSeek's catalogue is the only way to learn its live metadata, but a
        // transient failure must not make the CONFIGURED model look absent. The
        // small verified map keeps its two documented ids selectable; the row
        // still says it was not read from the live catalogue.
        setCloudModelOptions((prev) =>
          mergeCatalogOptions(prev, mergeKnownModels('deepseek', [])),
        );
      }
      if (result.retained) {
        // The fetch failed but the previous list is still on screen. Saying so
        // is the difference between "the catalogue is old" and "this model does
        // not exist".
        setCatalogStaleNote(t('settings:catalogStaleNote', { reason: result.error ?? '' }));
        toast.error(t('settings:fetchFailedTitle'), result.error ?? '');
      } else if (result.models.length === 0) {
        toast.info(t('settings:noModelsReturnedTitle'), t('settings:keyMayNotHaveAccess'));
      } else {
        toast.success(
          t('settings:modelsAvailableToastTitle', { n: result.models.length }),
          t('settings:paidModelsIncludedDetail'),
        );
      }
    } finally {
      setFetchingOpenRouterModels(false);
    }
  };

  /** The model id the form is currently holding, per provider. */
  const currentCloudModel =
    cloudProvider === 'gemini'
      ? geminiModel
      : cloudProvider === 'deepseek'
        ? deepseekModel
        : cloudProvider === 'openai-compatible'
          ? customEndpointModel
          : openRouterModel;

  const setCurrentCloudModel = (id: string) => {
    if (cloudProvider === 'gemini') setGeminiModel(id);
    else if (cloudProvider === 'deepseek') setDeepseekModel(id);
    else if (cloudProvider === 'openai-compatible') setCustomEndpointModel(id);
    else setOpenRouterModel(id);
    // A new model invalidates the last test result — leaving a green tick next
    // to a model nobody has tried is worse than showing nothing.
    setModelTestResult(null);
    setModelTestDetail(null);
  };

  /** A provider can return 300+ ids; the picker searches the WHOLE catalogue. */
  const cloudModelProvider: CatalogProvider =
    cloudProvider === 'gemini' ? 'gemini' : cloudProvider === 'deepseek' ? 'deepseek' : 'openrouter';

  /** The credential for the ON-SCREEN provider — the picker's searches use it. */
  const cloudModelApiKey =
    cloudProvider === 'gemini' ? geminiApiKey : cloudProvider === 'deepseek' ? deepseekApiKey : openRouterApiKey;

  /** Provider-side search results are merged into the catalogue, never replacing it. */
  const mergeDiscoveredModels = (discovered: CloudModelOption[]) => {
    setCloudModelOptions((prev) => mergeCatalogOptions(prev, discovered));
  };

  // Adaptive-reasoning capability of the model ON SCREEN — a property of the
  // effective route (provider + model). OpenRouter publishes per-model levels
  // and DeepSeek Direct publishes them on `/models`; Gemini Direct exposes no
  // effort control on this app's transport and a custom endpoint is unknown.
  // The controls render only what the route actually supports; nothing is
  // fabricated from silence.
  const reasoningCapability = useMemo<ReasoningCapability>(() => {
    const profile =
      cloudProvider === 'openrouter' || cloudProvider === 'deepseek'
        ? findCatalogModel(cloudModelOptions, currentCloudModel)?.reasoning ?? null
        : null;
    return describeReasoningCapability({ provider: cloudProvider, profile });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cloudProvider, cloudModelOptions, currentCloudModel]);

  const reasoningLevelLabel = (value: string) => {
    const key = REASONING_LEVEL_LABEL_KEY[value];
    return key ? t(key) : prettifyEffort(value);
  };

  /** Ranked levels the Auto ceiling may be set to (provider words). */
  const reasoningCeilingOptions = useMemo<string[]>(() => {
    if (reasoningCapability.kind !== 'configurable') return [];
    return reasoningCapability.ranked.map((l) => l.value);
  }, [reasoningCapability]);

  /** Every supported level for Manual, ordered lowest-first. */
  const reasoningManualOptions = useMemo<string[]>(() => {
    if (reasoningCapability.kind !== 'configurable') return [];
    return reasoningCapability.levels.map((l) => l.value);
  }, [reasoningCapability]);

  /**
   * What the policy will actually send, so the controls never display a stale
   * word. A stored value that no longer fits the selected model is normalised
   * here exactly as the policy normalises it at request time.
   */
  const reasoningCeilingDisplay = useMemo(() => {
    if (reasoningCapability.kind !== 'configurable') return REASONING_NO_CEILING;
    const stored = aiDraft.reasoningAutoCeiling;
    if (!stored) return REASONING_NO_CEILING;
    return selectByValue(reasoningCapability, stored).value ?? REASONING_NO_CEILING;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reasoningCapability, aiDraft.reasoningAutoCeiling]);

  const reasoningManualDisplay = useMemo(() => {
    if (reasoningCapability.kind !== 'configurable') return '';
    const sel = selectByValue(reasoningCapability, aiDraft.reasoningManualEffort);
    return sel.value ?? reasoningCapability.levels[0]?.value ?? '';
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reasoningCapability, aiDraft.reasoningManualEffort]);

  // Fetch the catalogue when the provider changes and a key is already present,
  // so the picker is populated without a manual click. Errors are toasted inside
  // the fetcher; this is fire-and-forget by design.
  useEffect(() => {
    if (!isLoaded) return;
    if (!providerUsesCloud(aiProvider)) return;
    if (cloudProvider === 'openai-compatible') return;
    const hasKey = cloudProvider === 'gemini' ? !!geminiApiKey : cloudProvider === 'deepseek' ? !!deepseekApiKey : !!openRouterApiKey;
    if (hasKey) void fetchCloudModels(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLoaded, cloudProvider, aiProvider]);


  const testCloudModel = async (verifyTools = true) => {
    setTestingModel(true);
    setModelTestResult(null);
    setModelTestDetail(null);
    // The on-screen provider, not the saved one. `getCloudService()` reads the
    // store, so switching the Select and pressing Test used to send the request
    // to the PREVIOUS provider with the new provider's key and model id — a
    // guaranteed failure that read as a broken key.
    const typedCustomEndpoint = cloudProvider === 'openai-compatible';
    const store = useAiSettingsStore.getState();
    const savedCustomEndpoint = typedCustomEndpoint
      ? {
          customEndpointUrl: store.customEndpointUrl,
          customEndpointApiKey: store.customEndpointApiKey,
          customEndpointModel: store.customEndpointModel,
        }
      : null;
    try {
      const { createCloudServiceFor, probeProviderToolCalling, setCachedCloudTestResult } = await import(
        '../lib/cloudProviderFactory'
      );
      // An unsaved custom endpoint must be testable too — apply the form's
      // values for the duration of the test and restore them afterwards.
      if (typedCustomEndpoint) {
        useAiSettingsStore.setState({ customEndpointUrl, customEndpointApiKey, customEndpointModel });
      }
      const svc = createCloudServiceFor(cloudProvider);
      if (!svc) throw new Error('No cloud service configured');

      // Test what is ON SCREEN, not what was last saved. The button read the
      // service's saved model and key, so typing a model id and pressing "Test
      // Model" silently tested the OLD one — there was no way to try a model
      // before committing it. Apply the form's key first for the same reason.
      const formModel = (
        cloudProvider === 'gemini'
          ? geminiModel
          : cloudProvider === 'deepseek'
            ? deepseekModel
            : cloudProvider === 'openai-compatible'
              ? customEndpointModel
              : openRouterModel
      )?.trim();
      if (cloudProvider === 'gemini' && geminiApiKey) {
        const { geminiService } = await import('../lib/geminiService');
        geminiService.setApiKey(geminiApiKey);
      } else if (cloudProvider === 'openrouter' && openRouterApiKey) {
        const { openRouterService } = await import('../lib/openRouterService');
        openRouterService.setApiKey(openRouterApiKey);
      } else if (cloudProvider === 'deepseek' && deepseekApiKey) {
        setDeepSeekCredentials(deepseekApiKey, deepseekModel);
      }

      const reply = await svc.chat('Say OK', undefined, {
        maxTokens: 10,
        ...(formModel ? { model: formModel } : {}),
      });
      const ok = !!reply?.response?.trim();
      if (!ok) {
        setModelTestResult('fail');
        // Show the provider's actual reason when it returned nothing usable — a
        // safety block, a MAX_TOKENS truncation and an unreachable model used to
        // be the same sentence, so the only advice on offer was "try another
        // model" even when the model was fine.
        setModelTestDetail(reply?.diagnostic || t('settings:emptyReplyDetail'));
        setCachedCloudTestResult('fail');
        return;
      }

      // Authentication passed. Now the question that decides whether this
      // provider can drive Atlas at all: can it emit a native tool call?
      let toolsOk = true;
      let toolsDetail = '';
      if (verifyTools) {
        const probe = await probeProviderToolCalling(svc, formModel);
        toolsOk = probe.ok;
        toolsDetail = probe.detail;
      }
      setModelTestResult(toolsOk ? 'ok' : 'ok-no-tools');
      if (!toolsOk) setModelTestDetail(toolsDetail);
      setCachedCloudTestResult('ok');
    } catch (e: any) {
      // The reason MUST reach the user. This catch used to be bare `catch {}`,
      // so a 429 rate limit, a 402 out-of-credit, a 404 wrong model id and a dead
      // network all rendered as the same "Not responding — check API key / model
      // ID". That sent a user hunting a key problem while the real answer was a
      // free-tier rate limit.
      setModelTestResult('fail');
      const { redactForDisplay } = await import('../lib/cloudModelCatalog');
      setModelTestDetail(redactForDisplay(explainCloudFailure(e), deepseekApiKey || openRouterApiKey || geminiApiKey));
      const { setCachedCloudTestResult } = await import('../lib/cloudProviderFactory');
      setCachedCloudTestResult('fail');
    } finally {
      // The typed custom endpoint was applied only so the test could reach it.
      if (savedCustomEndpoint) useAiSettingsStore.setState(savedCustomEndpoint);
      setTestingModel(false);
    }
  };

  /**
   * Auto-test the cloud model once on mount so the Connection Status "Cloud AI"
   * tile reflects reality on launch — matching how Local AI and Embeddings
   * auto-populate. Previously the tile stayed grey until the user manually
   * clicked "Test Model", even though the header status dots showed green.
   * Only runs when a cloud provider is actually configured (has API key).
   */
  const autoTestCloudIfConfigured = async () => {
    try {
      const { getCloudService } = await import('../lib/cloudProviderFactory');
      const svc = getCloudService();
      if (svc?.isConfigured?.()) {
        // Plain probe only: this runs on every Settings mount and must not spend
        // a second request per provider. The tool-calling probe runs when the
        // user presses Test Model.
        await testCloudModel(false);
      }
    } catch {
      /* not configured / unavailable — leave tile neutral */
    }
  };

  // Telegram Bot
  const [telegramToken, setTelegramToken] = useState('');
  const [telegramTokenVisible, setTelegramTokenVisible] = useState(false);
  const [telegramBotStatus, setTelegramBotStatus] = useState<{
    running: boolean;
    username: string | null;
  }>({ running: false, username: null });
  const [telegramTesting, setTelegramTesting] = useState(false);
  const [telegramConnecting, setTelegramConnecting] = useState(false);
  // Who Atlas alerts can actually reach. chatId 0 = nobody has messaged the bot yet.
  const [telegramPushTarget, setTelegramPushTarget] = useState<{
    chatId: number;
    username: string | null;
  } | null>(null);

  // ── AI performance stats (last 7 days — from ai_performance table, all modes) ─
  const [telemetryStats, setTelemetryStats] = useState<{
    totalRequests: number;
    avgTtfMs: number | null;
    avgTotalMs: number | null;
    timeoutCount: number;
    fallbackCount: number;
  } | null>(null);

  // ── Infrastructure state ──────────────────────────────────────────────────
  const [llamaStatus, setLlamaStatus] = useState<{
    healthy: boolean;
    modelName: string;
    modelPath: string;
    port: number;
    processRunning: boolean;
  } | null>(null);
  const [ollamaStatus, setOllamaStatus] = useState<OllamaHealthStatus | null>(null);
  const [systemValidation, setSystemValidation] = useState<{
    warnings: string[];
    recommendations: string[];
  } | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);

  // ── Log viewer state ───────────────────────────────────────────────────
  const [showLogs, setShowLogs] = useState(false);
  const [logContent, setLogContent] = useState<string>('');
  const [loadingLogs, setLoadingLogs] = useState(false);
  const [logLevelFilter, setLogLevelFilter] = useState<LogLevel | 'all'>('all');

  // In-app log store — always available, no async required
  const { entries: inAppLogs, clear: clearInAppLogs } = useLogStore();

  const loadLogs = async () => {
    setLoadingLogs(true);
    try {
      const logs =
        (await (window as any).__TAURI__?.core?.invoke('get_log_content')) ||
        (await tauriAdapter.invoke<string>('log:getContent'));
      setLogContent(logs || t('settings:noSystemLogsAvailable'));
    } catch (e) {
      setLogContent(t('settings:systemLogsUnavailableText', { error: String(e) }));
    }
    setLoadingLogs(false);
  };

  const handleShowLogs = () => {
    loadLogs();
    setShowLogs(true);
  };

  const filteredInAppLogs =
    logLevelFilter === 'all' ? inAppLogs : inAppLogs.filter((e) => e.level === logLevelFilter);

  // ─────────────────────────────────────────────────────────────────────────
  // Check if the local API server (:9001) is actually running
  const checkApiServer = async () => {
    try {
      await tauriAdapter.invoke<any>('api:healthCheck', undefined);
      setApiServerOnline(true);
    } catch {
      setApiServerOnline(false);
    }
  };

  useEffect(() => {
    // Load settings first (hydrates cloud provider + key), THEN auto-test cloud
    // so the Connection Status tile is accurate on launch without a manual click.
    loadSettings().then(() => { void autoTestCloudIfConfigured(); });
    refreshInfrastructure();
    checkApiServer();
    // Seed draft from persisted store
    setAiDraft({ ...aiSettingsStore });
    const interval = setInterval(() => refreshInfrastructure(), 30000);

    // Poll Telegram bot status + push target every 30s (status changes rarely; 3s caused Ollama contention)
    const telegramInterval = setInterval(async () => {
      try {
        const status = await tauriAdapter.invoke<any>('telegram:getStatus', undefined);
        if (status) setTelegramBotStatus(status);
        const target = await tauriAdapter.invoke<any>('telegram:getPushTarget', undefined);
        if (target) setTelegramPushTarget(target);
      } catch {
        /* ignore */
      }
    }, 30000);
    // Initial status check
    tauriAdapter
      .invoke<any>('telegram:getStatus', undefined)
      .then((s: any) => s && setTelegramBotStatus(s))
      .catch(() => {
        /* ignore */
      });
    tauriAdapter
      .invoke<any>('telegram:getPushTarget', undefined)
      .then((t: any) => t && setTelegramPushTarget(t))
      .catch(() => {
        /* ignore */
      });

    return () => {
      clearInterval(interval);
      clearInterval(telegramInterval);
    };
  }, []);

  const refreshInfrastructure = async () => {
    setIsRefreshing(true);
    try {
      ollamaService.clearCache();
      const [status, validation] = await Promise.all([
        agentController.getServerStatus('Ollama-Unified', true),
        agentController.validateSystem(true),
      ]);
      setOllamaStatus(status.ollamaHealth || status);
      setSystemValidation(validation);
    } catch (error) {
      console.error('Failed to refresh infrastructure:', error);
    } finally {
      setIsRefreshing(false);
    }
    // llama-server health check (non-blocking, best-effort)
    tauriAdapter.invoke<any>('ai:llamacppHealth').then((r: any) => {
      if (r) setLlamaStatus(r);
    }).catch(() => {
      setLlamaStatus((prev) => prev ? { ...prev, healthy: false } : {
        healthy: false, modelName: 'unknown', modelPath: '', port: 8080, processRunning: false,
      });
    });
  };

  const loadSettings = async () => {
    try {
      const [settings, prefs] = await Promise.all([
        tauriAdapter.invoke<any>('settings:get', undefined),
        tauriAdapter.invoke<any>('user_preferences_get', undefined).catch(() => null),
      ]);
      if (settings) {
        const provider = settings.aiProvider;
        const validProviders: SimpleAIProvider[] = ['ollama', 'openrouter', 'hybrid'];
        setAiProvider(validProviders.includes(provider) ? provider : 'ollama');

        // Load cloudProvider from Rust DB first, then Zustand fallback
        const storedCloudProvider = settings.cloudProvider || aiSettingsStore.cloudProvider;
        setCloudProvider(storedCloudProvider || 'openrouter');

        setOpenRouterApiKey(settings.openRouterApiKey || '');
        // The UNCONFIGURED default is the intended pinned DeepSeek 1017 route;
        // a stored model is always an explicit choice and is shown as-is.
        setOpenRouterModel(settings.openRouterModel || INTENDED_DEFAULT_CLOUD_MODEL);
        // Load Gemini Direct credentials
        setGeminiApiKey(settings.geminiApiKey || '');
        setGeminiModel(settings.geminiModel || 'gemini-3.1-flash-lite');
        // Load DeepSeek Direct credentials (encrypted in the settings row).
        setDeepseekApiKey(settings.deepseekApiKey || '');
        setDeepseekModel(settings.deepseekModel || DEEPSEEK_DEFAULT_MODEL);
        if (settings.deepseekApiKey) {
          setDeepSeekCredentials(settings.deepseekApiKey, settings.deepseekModel || DEEPSEEK_DEFAULT_MODEL);
        }
        // Custom OpenAI-compatible endpoint: URL and model live in Zustand; the
        // KEY's durable home is the encrypted `openai_api_key` column (the copy
        // that used to be persisted to localStorage is cleared by persist v31).
        setCustomEndpointUrl(aiSettingsStore.customEndpointUrl || '');
        setCustomEndpointApiKey(settings.openaiApiKey || aiSettingsStore.customEndpointApiKey || '');
        setCustomEndpointModel(aiSettingsStore.customEndpointModel || 'gpt-4o');
        setThemeState(settings.theme || 'system');
        setDefaultProjectType(settings.defaultProjectType || 'construction');
        setDateFormat(settings.dateFormat || 'MMM dd, yyyy');
        setTimeFormat(settings.timeFormat || '24h');
        setLanguage(settings.language || 'auto');
        setBackupEnabled(!!settings.backupEnabled);
        setBackupFrequency(settings.backupFrequency || 'weekly');
        setBackupLocation(settings.backupLocation ?? null);
        setIsLoaded(true);
      }
      if (prefs?.telegramAllowlist) {
        setTelegramAllowlist(prefs.telegramAllowlist);
      }
      // Don't display the stored token — just mark it as configured
      if (prefs?.telegramBotToken) {
        setTelegramToken(''); // Always start with empty field (security)
      }
      // Load AI performance stats from ai_performance table (covers cloud + local, all modes)
      tauriAdapter
        .invoke<any>('ai:performanceAnalytics', { hoursBack: 168 }) // 7 days
        .then((analytics: any) => {
          if (!analytics) return;
          const rows: any[] = analytics.model_stats || [];
          const totalRequests = rows.reduce((s: number, r: any) => s + (r.total_requests || 0), 0);
          const totalErrors = rows.reduce((s: number, r: any) => s + (r.errors || 0), 0);
          const weightedAvg = rows.reduce((s: number, r: any) => s + (r.avg_response_time_ms || 0) * (r.total_requests || 0), 0);
          const avgTtfMs = totalRequests > 0 ? weightedAvg / totalRequests : null;
          setTelemetryStats({
            totalRequests,
            avgTtfMs,
            avgTotalMs: null,
            timeoutCount: 0,
            fallbackCount: totalErrors,
          });
        })
        .catch(() => { /* non-critical */ });
    } catch (error) {
      console.error('Failed to load settings:', error);
      // A failed load used to leave the spinner up for ever, because the
      // "no longer loading" flag was only set on the success path. Say what
      // happened and offer the retry.
      setLoadError(error instanceof Error ? error.message : String(error));
      setIsLoaded(true);
    }
  };

  const handleTelegramConnect = async () => {
    if (!telegramToken.trim()) {
      toast.error(t('settings:tokenRequiredTitle'), t('settings:pasteTelegramTokenFirst'));
      return;
    }
    setTelegramConnecting(true);
    try {
      const username = await tauriAdapter.invoke<any>('telegram:start', {
        token: telegramToken.trim(),
      });
      setTelegramBotStatus({ running: true, username });
      setTelegramToken(''); // Clear field after connecting
      toast.success(t('settings:botConnectedTitle'), t('settings:runningAsDetail', { username }));
    } catch (e) {
      toast.error(t('settings:connectionFailedTitle'), String(e));
    } finally {
      setTelegramConnecting(false);
    }
  };

  const handleTelegramDisconnect = async () => {
    try {
      await tauriAdapter.invoke<any>('telegram:stop', undefined);
      setTelegramBotStatus({ running: false, username: null });
      toast.success(t('settings:botDisconnectedTitle'), t('settings:telegramStoppedDetail'));
    } catch (e) {
      toast.error(t('settings:disconnectFailedTitle'), String(e));
    }
  };

  const handleTelegramTest = async () => {
    if (!telegramToken.trim()) {
      toast.error(t('settings:tokenRequiredTitle'), t('settings:pasteTelegramTokenFirst'));
      return;
    }
    setTelegramTesting(true);
    try {
      const result = await tauriAdapter.invoke<any>('telegram:testToken', {
        token: telegramToken.trim(),
      });
      if (result?.ok) {
        toast.success(t('settings:tokenValidTitle'), t('settings:botUsernameDetail', { username: result.username }));
      } else {
        toast.error(t('settings:tokenInvalidTitle'), result?.error || t('settings:unknownErrorFallback'));
      }
    } catch (e) {
      toast.error(t('settings:testFailedTitle'), String(e));
    } finally {
      setTelegramTesting(false);
    }
  };

  const handleSaveAllowlist = async () => {
    setSavingAllowlist(true);
    try {
      const existing =
        (await tauriAdapter.invoke<any>('user_preferences_get', undefined).catch(() => null)) || {};
      await tauriAdapter.invoke<any>('user_preferences_save', {
        preferences: { ...existing, telegramAllowlist },
      });
      toast.success(t('settings:allowlistSavedTitle'), t('settings:telegramAllowlistUpdatedDetail'));
    } catch (e) {
      toast.error(t('settings:allowlistSaveFailedTitle'), String(e));
    } finally {
      setSavingAllowlist(false);
    }
  };

  // Unsaved-changes detection. The Save button is always visible, so without this a user can
  // flip a toggle, navigate away, and silently lose it — settings here are a DRAFT until saved.
  // Compare only the AiSettings keys: aiDraft is seeded by spreading the whole zustand store,
  // which also carries its action functions.
  const aiDirty = useMemo(() => {
    return (Object.keys(AI_SETTINGS_DEFAULTS) as Array<keyof AiSettings>).some(
      (k) => JSON.stringify(aiDraft[k]) !== JSON.stringify((aiSettingsStore as any)[k])
    );
  }, [aiDraft, aiSettingsStore]);


  const patchAiDraft = (patch: Partial<AiSettings>) => {
    setAiDraft((prev) => ({ ...prev, ...patch }));
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      // 0. Validate the active cloud provider has the required key BEFORE saving
      if (providerUsesCloud(aiProvider)) {
        if (cloudProvider === 'gemini' && !geminiApiKey) {
          toast.error(
            t('settings:missingApiKeyTitle'),
            t('settings:pleaseEnterGeminiKeyDetail')
          );
          setSaving(false);
          return;
        }
        if (cloudProvider === 'openrouter') {
          if (!openRouterApiKey) {
            toast.error(
              t('settings:missingApiKeyTitle'),
              t('settings:pleaseEnterOpenRouterKeyDetail')
            );
            setSaving(false);
            return;
          }
          if (openRouterApiKey.startsWith('AIza')) {
            toast.error(
              t('settings:wrongApiKeyTypeTitle'),
              t('settings:wrongApiKeyTypeDetail')
            );
            setSaving(false);
            return;
          }
        }
      }

      // 1. Save general settings to Rust DB (now AFTER validation)
      console.log(
        '[Settings] Saving: provider=',
        aiProvider,
        'cloudProvider=',
        cloudProvider,
        'geminiKeyPresent=',
        !!geminiApiKey,
        'geminiModel=',
        geminiModel
      );
      await tauriAdapter.invoke<any>('settings:update', {
        aiProvider,
        cloudProvider, // Save cloud provider to backend for persistence
        openRouterApiKey,
        openRouterModel,
        geminiApiKey, // New: separate Gemini key
        geminiModel, // New: separate Gemini model
        // DeepSeek Direct (schema v37). The key is encrypted by the Rust side
        // before it touches the database — this payload is the only path it
        // takes, and it is never written to localStorage or a log.
        deepseekApiKey,
        deepseekModel,
        // The custom endpoint key's durable home is the encrypted
        // `openai_api_key` column (the dormant v1 column). Persist v31 removed
        // the copy that used to sit in localStorage.
        openaiApiKey: customEndpointApiKey,
        foregroundModel: aiDraft.foregroundModel, // Persist main model selection to DB
        theme: themeState as 'light' | 'dark' | 'system',
        defaultProjectType: defaultProjectType as any,
        dateFormat,
        timeFormat: timeFormat as any,
        language,
        backupEnabled,
        backupFrequency,
        backupLocation,
      });

      // 2. Apply theme change immediately
      updateAppTheme(themeState as 'light' | 'dark' | 'system');

      // 3. Commit AI settings to Zustand store (persisted to localStorage)
      // Custom endpoint fields are separate local state — must be explicitly included
      // here otherwise Zustand retains stale values and reverts on next mount/restart.
      // These five live in their own React state, not in aiDraft, but they ARE
      // compared by the dirty check — so after saving, the store held the new
      // value while the draft still held the old one and the banner said
      // "Unsaved changes" forever, however many times you pressed Save. Fold
      // them back into the draft so it matches what was actually written.
      const savedAi = {
        ...aiDraft,
        aiProvider,
        cloudProvider,
        customEndpointUrl,
        customEndpointApiKey,
        customEndpointModel,
      };
      aiSettingsStore.updateSettings(savedAi);
      setAiDraft(savedAi);

      // 5. Apply ALL cloud service credentials immediately so switching providers
      //    mid-session works without a restart. Both keys are always written.
      {
        const { geminiService } = await import('../lib/geminiService');
        const { openRouterService } = await import('../lib/openRouterService');
        const { setCachedCloudProvider } =
          await import('../lib/cloudProviderFactory');

        if (geminiApiKey) {
          geminiService.setApiKey(geminiApiKey);
          // Auto-heal retired Gemini 2.x ids → current 3.x (matches initCloudServicesFromDB).
          const requestedGeminiModel = geminiModel || 'gemini-3.1-flash-lite';
          const resolvedGeminiModel = requestedGeminiModel
            .replace('gemini-2.5-flash-preview-05-20', 'gemini-3.1-flash-lite')
            .replace('gemini-2.5-flash-lite-preview-06-17', 'gemini-3.1-flash-lite')
            .replace('gemini-2.5-flash-lite', 'gemini-3.1-flash-lite')
            .replace('gemini-2.5-flash', 'gemini-3.5-flash');
          geminiService.setModel(resolvedGeminiModel);
          // Say so. This substitution was silent, so a user who selected a 2.5
          // model tested a 3.x one and read the 404 as "my key is broken".
          if (resolvedGeminiModel !== requestedGeminiModel) {
            setGeminiModel(resolvedGeminiModel);
            toast.info(
              t('settings:modelSubstitutedTitle'),
              t('settings:modelSubstitutedDetail', { old: requestedGeminiModel, new: resolvedGeminiModel })
            );
          }
        }
        if (openRouterApiKey) {
          openRouterService.setApiKey(openRouterApiKey);
          openRouterService.setModel(openRouterModel || 'google/gemini-3.1-flash-lite');
        }
        if (deepseekApiKey) {
          setDeepSeekCredentials(deepseekApiKey, deepseekModel || DEEPSEEK_DEFAULT_MODEL);
          // Learn the route's live effort levels/tool capability now, so the
          // first chat turn after Save does not need the conservative fallback.
          void prewarmReasoningProfile(deepseekModel || DEEPSEEK_DEFAULT_MODEL, {
            provider: 'deepseek',
            key: deepseekApiKey,
          });
        } else {
          setDeepSeekCredentials(undefined, deepseekModel || DEEPSEEK_DEFAULT_MODEL);
        }
        setCachedCloudProvider(cloudProvider);
      }

      // Validate the credential we just saved against the real provider. Saving
      // a rejected key used to leave the status tile showing "healthy" until the
      // next mount; the probe records credential-scoped health (see cloudHealth)
      // so a 401/403 is reflected immediately. Plain probe only — no second
      // tool-calling request on every Save.
      if (
        (cloudProvider === 'gemini' && geminiApiKey) ||
        (cloudProvider === 'openrouter' && openRouterApiKey) ||
        (cloudProvider === 'deepseek' && deepseekApiKey)
      ) {
        void testCloudModel(false);
      }

      toast.success(t('settings:settingsSavedTitle'), t('settings:allPreferencesUpdatedDetail'));
    } catch (error) {
      console.error('Failed to save settings:', error);
      toast.error(t('settings:failedToSaveSettingsTitle'), t('settings:checkConsoleDetail'));
    } finally {
      setSaving(false);
    }
  };

  // The panel is the DURABLE record. A toast reports these for five seconds and
  // then the one fact that says whether your recovery worked is gone — the
  // transient cousin of a silent outcome.
  const [backupStatus, setBackupStatus] = useState<{
    lastRunAt?: number | null;
    lastPath?: string | null;
    lastError?: string | null;
    lastExport?: {
      at: number; path: string; tableCount: number; rowCount: number;
      fileCount: number; fileBytes: number; fileErrors: string[];
    } | null;
    lastRestore?: {
      at: number; path: string; imported: number; skipped: number; failed: number;
      failures: string[]; fileCount: number; fileErrors: string[]; unknownTables: string[];
      partial?: boolean;
      foreignKeyViolations?: number;
      ignoredColumns?: string[];
      fileManifestVerified?: boolean;
      fileManifestFailures?: string[];
      backupSchemaVersion?: number | null;
      currentSchemaVersion?: number | null;
      schemaMismatch?: number | null;
      credentialsNeedReentry?: string[];
    } | null;
  }>({});
  const [runningBackup, setRunningBackup] = useState(false);

  const refreshBackupStatus = async () => {
    try {
      const st = await tauriAdapter.invoke<any>('backup:status', undefined);
      setBackupStatus(st ?? {});
    } catch (e) {
      appError('[Settings]', 'Could not read the backup status', { error: String(e) });
    }
  };

  useEffect(() => { void refreshBackupStatus(); }, []);

  const handleBackupNow = async () => {
    setRunningBackup(true);
    try {
      const r = await tauriAdapter.invoke<any>('backup:runNow', undefined);
      if (r?.success) toast.success(t('settings:backupWrittenTitle'), r.path);
      else toast.error(t('settings:backupFailedTitle'), t('settings:schedulerCouldNotWriteDetail'));
    } catch (e) {
      toast.error(t('settings:backupFailedTitle'), e instanceof Error ? e.message : String(e));
    } finally {
      setRunningBackup(false);
      void refreshBackupStatus();
    }
  };

  const handlePickBackupFolder = async () => {
    try {
      const dir = await tauriAdapter.invoke<string | null>('dialog:openFolder', undefined);
      if (dir) setBackupLocation(dir);
    } catch (e) {
      toast.error(t('settings:couldNotOpenFolderPickerTitle'), e instanceof Error ? e.message : String(e));
    }
  };

  const handleExportData = async () => {
    try {
      const result = await tauriAdapter.invoke<any>('export:backup', undefined);
      if (result && result.success) {
        // Report what the file actually contains. The old backup silently held
        // five collections while calling itself a full backup, so the count is
        // the one number that tells the user whether it worked.
        const rows = Number(result.rowCount ?? 0);
        const tables = Number(result.tableCount ?? 0);
        const files = Number(result.fileCount ?? 0);
        const fileErrors: string[] = result.fileErrors ?? [];

        // Say what the file holds. The old backup called itself full while
        // saving seven collections, so the count is the one number that tells
        // the user whether it worked.
        const what =
          t('settings:rowsAcrossTablesText', { rows: formatNumber(rows), tables }) +
          (files > 0 ? t('settings:plusFileCountSuffix', { n: formatNumber(files) }) : '');

        if (fileErrors.length > 0) {
          // The database is saved but the documents are not all there. That is
          // a partial backup and must never read as a clean one.
          toast.error(
            t('settings:backupSavedButFilesTitle'),
            t('settings:backupSavedButFilesDetail', { what, n: fileErrors.length, firstError: fileErrors[0] })
          );
        } else {
          toast.success(t('settings:backupSavedTitle'), t('settings:backupSavedDetail', { what, path: result.path }));
        }
        void refreshBackupStatus();
      } else if (result && result.reason !== 'cancelled') {
        toast.error(t('settings:backupFailedTitle'), t('settings:backupFailedWritableDetail'));
      }
    } catch (error) {
      console.error('Failed to export data:', error);
      toast.error(
        t('settings:backupFailedTitle'),
        error instanceof Error ? error.message : String(error)
      );
    }
  };

  const handleImportData = async () => {
    try {
      const result = await tauriAdapter.invoke<any>('import:backup', undefined);
      if (result && result.success) {
        // Two envelope shapes reach here: v2 reports a total row count, the
        // legacy v1.1 file reports per-collection counts. Reading only one of
        // them is how "Imported: nothing" gets shown after a good restore.
        const { imported, skipped } = result;
        const summary =
          typeof imported === 'number'
            ? (imported === 1 ? t('settings:rowRestoredOne', { n: imported }) : t('settings:rowRestoredOther', { n: imported })) +
              (skipped ? t('settings:alreadyPresentSuffix', { n: skipped }) : '')
            : Object.entries((imported ?? {}) as Record<string, number>)
                .filter(([, v]) => v > 0)
                .map(([k, v]) => `${v} ${k}`)
                .join(', ');

        const unknown: string[] = result.unknownTables ?? [];
        const rejected = Number(result.failed ?? 0);
        const rejectedExamples: string[] = result.failures ?? [];
        const needReentry: string[] = result.credentialsNeedReentry ?? [];
        const dangling = Number(result.foreignKeyViolations ?? 0);
        const ignoredColumns: string[] = result.ignoredColumns ?? [];
        const partial = result.partial === true;
        if (unknown.length > 0) {
          // A backup from a newer build. Say so rather than reporting success
          // on a restore that quietly dropped tables this version cannot hold.
          toast.error(
            t('settings:restoredButNotCompleteTitle'),
            t('settings:restoredButNotCompleteDetail', { n: unknown.length, tables: unknown.join(', ') })
          );
        } else if (rejected > 0) {
          // A REJECTED row is not "already present" — the Rust side separates
          // them precisely so this cannot read as a clean restore, and 1,444
          // rows were once reported as harmless that way. Never fold this into
          // the success toast.
          toast.error(
            t('settings:restoredButRowsRejectedTitle', { n: formatNumber(rejected) }),
            t('settings:restoredButRowsRejectedDetail', {
              n: formatNumber(rejected),
              first: rejectedExamples[0] ?? t('settings:backupFileNotReadableDetail'),
            })
          );
        } else if (dangling > 0) {
          // A backup can carry orphan rows. They restore (foreign keys are
          // suspended) but point at a parent that does not exist; saying so is
          // the difference between "recovered" and "recovered with a gap".
          toast.error(
            t('settings:restoredWithDanglingRefsTitle', { n: formatNumber(dangling) }),
            t('settings:restoredWithDanglingRefsDetail', { n: formatNumber(dangling) })
          );
        } else if ((result.fileErrors ?? []).length > 0) {
          // A missing companion folder means the documents and site photos did
          // not come back. The database restoring cleanly must not disguise that.
          toast.error(
            t('settings:dbRestoredFilesNotTitle'),
            t('settings:summaryFileErrorDetail', { summary, error: result.fileErrors[0] })
          );
        } else if (ignoredColumns.length > 0) {
          toast.error(
            t('settings:restoredButNotCompleteTitle'),
            t('settings:ignoredColumnsText', {
              n: formatNumber(ignoredColumns.length),
              columns: ignoredColumns.join(', '),
            })
          );
        } else if (result.schemaMismatch != null) {
          toast.error(
            t('settings:restoredButNotCompleteTitle'),
            t('settings:schemaMismatchText', {
              backup: formatNumber(result.schemaMismatch),
              current: formatNumber(result.currentSchemaVersion ?? 0),
            })
          );
        } else if (needReentry.length > 0) {
          // Encrypted secrets are machine-bound: the records came back, the
          // keys did not. Reported, because "Atlas stopped working after my
          // restore" is otherwise a mystery with no visible cause.
          toast.error(
            t('settings:restoredCredentialsTitle'),
            t('settings:restoredCredentialsDetail', { n: needReentry.length, keys: needReentry.join(', ') })
          );
        } else if (partial) {
          // `partial` is the Rust side's own verdict that something did not
          // land. Never fall through to the success toast on it, even when no
          // specific category above matched.
          toast.error(
            t('settings:restoredButNotCompleteTitle'),
            t('settings:restorePartialDetail')
          );
        } else {
          const files = Number(result.fileCount ?? 0);
          toast.success(
            t('settings:restoreCompleteTitle'),
            (summary || t('settings:everythingAlreadyPresentText')) +
              (files > 0 ? t('settings:filesRestoredSuffix', { n: formatNumber(files) }) : '')
          );
        }
        void refreshBackupStatus();
      } else if (result && result.reason !== 'cancelled') {
        toast.error(t('settings:restoreFailedTitle'), t('settings:backupFileNotReadableDetail'));
      }
    } catch (error) {
      console.error('Failed to import data:', error);
      toast.error(
        t('settings:restoreFailedTitle'),
        error instanceof Error ? error.message : String(error)
      );
    }
  };

  const handleResetAiSettings = () => {
    setAiDraft({ ...AI_SETTINGS_DEFAULTS });
  };

  if (!isLoaded) {
    return (
      <div className="flex items-center justify-center h-full">
        <RefreshCw className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }

  // Loaded, but the read failed. Rendered BEFORE the form so a missing database
  // read is never mistaken for default settings — and never spins for ever.
  if (loadError) {
    return (
      <div className="flex flex-col items-center justify-center h-full gap-3" data-testid="settings-load-error">
        <p className="text-sm font-medium">{t('settings:loadFailedTitle')}</p>
        <p className="text-xs text-muted-foreground max-w-md text-center break-words">{loadError}</p>
        <Button
          variant="outline"
          size="sm"
          onClick={() => { setLoadError(null); setIsLoaded(false); void loadSettings(); }}
        >
          {t('common:retry')}
        </Button>
      </div>
    );
  }

  const installedModels: string[] = ollamaStatus?.availableModels || [];

  return (
    <div className="pb-20">
      {/* Header */}
      <div className="mb-6 flex justify-between items-center">
        <div>
          <h1 className="text-3xl font-bold mb-1">{t('settings:pageTitle')}</h1>
          <p className="text-muted-foreground text-sm">
            {t('settings:pageDescription')}
          </p>
        </div>
        <div className="flex items-center gap-3">
          {aiDirty && (
            <span className="text-xs text-amber-500 font-medium">{t('settings:unsavedChanges')}</span>
          )}
          <Button onClick={handleSave} disabled={saving} variant={aiDirty ? 'default' : 'outline'}>
          {saving ? (
            <RefreshCw className="h-4 w-4 mr-2 animate-spin" />
          ) : (
            <Save className="h-4 w-4 mr-2" />
          )}
          {t('settings:saveChangesButton')}
        </Button>
        </div>
      </div>

      <Tabs defaultValue="ai" className="max-w-3xl">
        <TabsList className="mb-6 h-9 gap-1 bg-muted/50 p-1 rounded-lg">
          <TabsTrigger value="ai" className="gap-1.5 text-xs">
            <Bot className="h-3.5 w-3.5" />{t('settings:tabAiModels')}
          </TabsTrigger>
          <TabsTrigger value="infra" className="gap-1.5 text-xs">
            <Server className="h-3.5 w-3.5" />{t('settings:tabInfrastructure')}
          </TabsTrigger>
          <TabsTrigger value="appearance" className="gap-1.5 text-xs">
            <Palette className="h-3.5 w-3.5" />{t('settings:tabDisplay')}
          </TabsTrigger>
          <TabsTrigger value="integrations" className="gap-1.5 text-xs">
            <Link2 className="h-3.5 w-3.5" />{t('settings:tabIntegrations')}
          </TabsTrigger>
          <TabsTrigger value="data" className="gap-1.5 text-xs">
            <Database className="h-3.5 w-3.5" />{t('settings:tabData')}
          </TabsTrigger>
          <TabsTrigger value="performance" className="gap-1.5 text-xs">
            <BarChart3 className="h-3.5 w-3.5" />{t('settings:tabPerformance')}
          </TabsTrigger>
        </TabsList>

        {/* ── APPEARANCE TAB ────────────────────────────────────────────────── */}
        <TabsContent value="appearance" className="space-y-6">
        {/* ── APPEARANCE ─────────────────────────────────────────────────────── */}
        <Card>
          <CardHeader>
            <div className="flex items-center gap-2">
              <Palette className="h-5 w-5 text-primary" />
              <CardTitle>{t('settings:appearanceTitle')}</CardTitle>
            </div>
            <CardDescription>{t('settings:appearanceDescription')}</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="grid gap-2 max-w-xs">
              <Label htmlFor="theme">{t('settings:themeLabel')}</Label>
              <Select
                value={themeState}
                onValueChange={(v) => setThemeState(v as 'light' | 'dark' | 'system')}
              >
                <SelectTrigger id="theme">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="system">{t('settings:themeSystemDefault')}</SelectItem>
                  <SelectItem value="light">{t('settings:themeLight')}</SelectItem>
                  <SelectItem value="dark">{t('settings:themeDark')}</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </CardContent>
        </Card>

        {/* ── GENERAL ────────────────────────────────────────────────────────── */}
        <Card>
          <CardHeader>
            <CardTitle>{t('settings:generalTitle')}</CardTitle>
            <CardDescription>{t('settings:generalDescription')}</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-2 gap-x-6 gap-y-4">
              <div className="grid gap-2">
                <Label htmlFor="uiLanguage">{t('settings:interfaceLanguage')}</Label>
                <Select value={uiLanguage} onValueChange={(val) => setUiLanguage(val as UiLanguage)}>
                  <SelectTrigger id="uiLanguage">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="en">{t('settings:languageEnglish')}</SelectItem>
                    <SelectItem value="is">{t('settings:languageIcelandic')}</SelectItem>
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground">{t('settings:interfaceLanguageHint')}</p>
              </div>
              <div className="grid gap-2">
                <Label htmlFor="language">{t('settings:aiResponseLanguage')}</Label>
                <Select
                  value={language}
                  onValueChange={(val) => {
                    setLanguage(val);
                    useSettingsStore.getState().setLanguage(val);
                  }}
                >
                  <SelectTrigger id="language">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="auto">{t('settings:languageAuto')}</SelectItem>
                    <SelectItem value="en">{t('settings:languageEnglish')}</SelectItem>
                    <SelectItem value="is">{t('settings:languageIcelandic')}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="grid gap-2">
                <Label htmlFor="defaultProjectType">{t('settings:defaultProjectType')}</Label>
                <Select value={defaultProjectType} onValueChange={setDefaultProjectType}>
                  <SelectTrigger id="defaultProjectType">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="construction">{t('settings:projectTypeConstruction')}</SelectItem>
                    <SelectItem value="software">{t('settings:projectTypeSoftware')}</SelectItem>
                    <SelectItem value="general">{t('settings:projectTypeGeneral')}</SelectItem>
                    <SelectItem value="research">{t('settings:projectTypeResearch')}</SelectItem>
                    <SelectItem value="design">{t('settings:projectTypeDesign')}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
          </CardContent>
        </Card>
        </TabsContent>

        {/* ── AI & MODELS TAB ───────────────────────────────────────────────── */}
        <TabsContent value="ai" className="space-y-6">

        {/* ── CONNECTION STATUS (pinned top) ─────────────────────────────────── */}
        <Card className="border-primary/20">
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Zap className="h-4 w-4 text-primary" />
                <CardTitle className="text-sm">{t('settings:connectionStatusTitle')}</CardTitle>
              </div>
              <Button variant="ghost" size="sm" className="h-7 text-[11px] gap-1" onClick={refreshInfrastructure}>
                <RefreshCw className="h-3 w-3" />{t('common:refresh')}
              </Button>
            </div>
          </CardHeader>
          <CardContent className="pt-0">
            <div className="grid grid-cols-3 gap-3">
              {/* Local AI */}
              <div className={`flex items-center gap-2 p-2.5 rounded-lg border text-xs ${llamaStatus?.healthy ? 'bg-emerald-500/10 border-emerald-500/30' : llamaStatus === null ? 'bg-amber-500/10 border-amber-500/30' : 'bg-red-500/10 border-red-500/30'}`}>
                <div className={`w-2 h-2 rounded-full shrink-0 ${llamaStatus?.healthy ? 'bg-emerald-500' : llamaStatus === null ? 'bg-amber-500 animate-pulse' : 'bg-red-500'}`} />
                <div className="min-w-0">
                  <p className="font-semibold truncate">{t('settings:localAiLabel')}</p>
                  <p className="text-[10px] text-muted-foreground truncate">
                    {llamaStatus === null ? t('settings:statusChecking') : llamaStatus.healthy ? t('settings:statusOnline') : t('settings:localAiOfflineDetail')}
                  </p>
                </div>
              </div>
              {/* Cloud AI */}
              <div className={`flex items-center gap-2 p-2.5 rounded-lg border text-xs ${modelTestResult === 'ok' ? 'bg-emerald-500/10 border-emerald-500/30' : modelTestResult === 'fail' ? 'bg-red-500/10 border-red-500/30' : 'bg-muted/40 border-border/40'}`}>
                <div className={`w-2 h-2 rounded-full shrink-0 ${modelTestResult === 'ok' ? 'bg-emerald-500' : modelTestResult === 'fail' ? 'bg-red-500' : 'bg-muted-foreground/40'}`} />
                <div className="min-w-0 flex-1">
                  <p className="font-semibold truncate">{t('settings:cloudAiLabel')}</p>
                  <p className="text-[10px] text-muted-foreground truncate">
                    {modelTestResult === 'ok' ? t('settings:cloudAiResponding') : modelTestResult === 'fail' ? t('settings:cloudAiNotResponding') : cloudProvider.toUpperCase()}
                  </p>
                </div>
                <Button variant="ghost" size="sm" className="h-6 w-6 p-0 shrink-0" onClick={() => void testCloudModel()} disabled={testingModel} title={t('settings:testCloudModelTooltip')}>
                  <RefreshCw className={`h-2.5 w-2.5 ${testingModel ? 'animate-spin' : ''}`} />
                </Button>
              </div>
              {/* Embeddings */}
              <div className={`flex items-center gap-2 p-2.5 rounded-lg border text-xs ${ollamaStatus?.healthy ? 'bg-emerald-500/10 border-emerald-500/30' : 'bg-red-500/10 border-red-500/30'}`}>
                <div className={`w-2 h-2 rounded-full shrink-0 ${ollamaStatus?.healthy ? 'bg-emerald-500' : 'bg-red-500'}`} />
                <div className="min-w-0">
                  <p className="font-semibold truncate">{t('settings:embeddingsLabel')}</p>
                  <p className="text-[10px] text-muted-foreground truncate">
                    {ollamaStatus?.healthy ? t('settings:ollamaOnlineDetail') : t('settings:ollamaOfflineDetail')}
                  </p>
                </div>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* ── AI MODELS ──────────────────────────────────────────────────────── */}
        <Card>
          <CardHeader>
            <div className="flex items-center gap-2">
              <Bot className="h-5 w-5 text-primary" />
              <CardTitle>{t('settings:aiModelsTitle')}</CardTitle>
            </div>
            <CardDescription>{t('settings:aiModelsDescription')}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {TIER_INFO.map((tier) => {
              return (
                <div
                  key={tier.key}
                  className="flex items-start gap-4 p-3 rounded-lg bg-muted/40 border border-transparent hover:border-border transition-colors"
                >
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 mb-1">
                      <span className="text-sm font-semibold">{t(tier.labelKey)}</span>
                      {tier.locked && (
                        <Badge variant="secondary" className="text-[10px] py-0 px-1.5">
                          {t('settings:fixedBadge')}
                        </Badge>
                      )}
                    </div>
                    <p className="text-xs text-muted-foreground leading-relaxed">
                      {t(tier.purposeKey, { model: MODELS.foreground })}
                    </p>
                  </div>
                  <div className="shrink-0 w-56">
                    <div className="flex items-center gap-1.5 px-2 py-1.5 rounded-md bg-background border text-xs text-muted-foreground font-mono">
                      <span className="truncate">{getModelDisplayName(tier.model)}</span>
                    </div>
                  </div>
                </div>
              );
            })}

            {/* ── Provider selector ────────────────────────────────────────────── */}
            <div className="border-t pt-4 mt-4 grid gap-4">
              <div className="grid gap-2 max-w-xs">
                <Label>{t('settings:aiProviderLabel')}</Label>
                <Select
                  value={aiProvider}
                  onValueChange={(v) => {
                    const newProvider = v as SimpleAIProvider;
                    setAiProvider(newProvider);
                    const adaptive = computeAdaptiveDefaults(newProvider, aiDraft.autonomousAgentEngine || 'local');
                    patchAiDraft({
                      chatNumPredict: adaptive.chatNumPredict,
                      deepNumPredict: adaptive.deepNumPredict,
                      toolNumPredict: adaptive.toolNumPredict,
                      autonomousActionsPerHour: adaptive.autonomousActionsPerHour,
                      autonomousActionsPerDay: adaptive.autonomousActionsPerDay,
                    });
                    const label = newProvider === 'ollama' ? t('settings:modeLocal') : newProvider === 'hybrid' ? t('settings:modeHybrid') : t('settings:modeCloud');
                    toast.success(t('settings:providerOptimizedToastTitle', { mode: label }), t('settings:providerOptimizedToastDetail'));
                  }}
                >
                  <SelectTrigger data-testid="ai-provider-select">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="ollama">
                      <div className="flex items-center gap-2">
                        <Cpu className="h-4 w-4" />
                        <span>{t('settings:providerOptionLocal', { tech: 'llama.cpp + Ollama' })}</span>
                      </div>
                    </SelectItem>
                    <SelectItem value="hybrid">
                      <div className="flex items-center gap-2">
                        <Layers className="h-4 w-4" />
                        <span>{t('settings:providerOptionHybrid')}</span>
                      </div>
                    </SelectItem>
                    <SelectItem value="openrouter">
                      <div className="flex items-center gap-2">
                        <Server className="h-4 w-4" />
                        <span>{t('settings:providerOptionCloud')}</span>
                      </div>
                    </SelectItem>
                  </SelectContent>
                </Select>
                {aiProvider === 'ollama' && (
                  <p className="text-[11px] text-muted-foreground leading-relaxed mt-1">
                    {t('settings:providerLocalHint')}
                  </p>
                )}
                {aiProvider === 'hybrid' && (
                  <p className="text-[11px] text-muted-foreground leading-relaxed mt-1">
                    {t('settings:providerHybridHint')}
                  </p>
                )}
                {aiProvider === 'openrouter' && (
                  <p className="text-[11px] text-muted-foreground leading-relaxed mt-1">
                    {t('settings:providerCloudHint')}
                  </p>
                )}
                {providerUsesCloud(aiProvider) && (
                  <p className="text-[10px] text-muted-foreground leading-relaxed mt-1 border-l-2 border-primary/30 pl-2">
                    {t('settings:cloudEgressDisclosure')}
                  </p>
                )}
              </div>

              {/* ── Cloud provider selector (shown for openrouter AND hybrid) ──── */}
              {providerUsesCloud(aiProvider) && (
                <div className="grid gap-2 max-w-xs mt-3">
                  <Label>{t('settings:cloudProviderLabel')}</Label>
                  <Select
                    value={cloudProvider}
                    onValueChange={(v) => setCloudProvider(v as CloudProvider)}
                  >
                    <SelectTrigger data-testid="cloud-provider-select">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="openrouter">
                        <div className="flex items-center gap-2">
                          <Server className="h-4 w-4" />
                          <span>OpenRouter</span>
                        </div>
                      </SelectItem>
                      <SelectItem value="gemini">
                        <div className="flex items-center gap-2">
                          <Cloud className="h-4 w-4" />
                          <span>Google Gemini Direct</span>
                        </div>
                      </SelectItem>
                      <SelectItem value="deepseek">
                        <div className="flex items-center gap-2">
                          <Brain className="h-4 w-4" />
                          <span>{t('settings:cloudProviderDeepseekOption')}</span>
                        </div>
                      </SelectItem>
                      <SelectItem value="openai-compatible">
                        <div className="flex items-center gap-2">
                          <Link2 className="h-4 w-4" />
                          <span>{t('settings:cloudProviderCustomOption')}</span>
                        </div>
                      </SelectItem>
                    </SelectContent>
                  </Select>
                  <p className="text-[11px] text-muted-foreground leading-relaxed mt-1">
                    {cloudProvider === 'openrouter'
                      ? t('settings:cloudProviderOpenRouterHint')
                      : cloudProvider === 'gemini'
                        ? t('settings:cloudProviderGeminiHint')
                        : cloudProvider === 'deepseek'
                          ? t('settings:cloudProviderDeepseekHint')
                          : t('settings:cloudProviderCustomHint')}
                  </p>
                </div>
              )}

              {/* ── Cloud model config (shown for openrouter AND hybrid) ──── */}
              {providerUsesCloud(aiProvider) && (
                  <div className="grid gap-3 p-3 rounded-lg bg-primary/5 border border-primary/20 max-w-lg">
                    <div>
                      <Label htmlFor="orApiKey" className="text-xs mb-1 block">
                        {cloudProvider === 'gemini'
                          ? t('settings:geminiApiKeyLabel')
                          : cloudProvider === 'deepseek'
                            ? t('settings:deepseekApiKeyLabel')
                            : t('settings:openRouterApiKeyLabel')}
                      </Label>
                      <Input
                        id="orApiKey"
                        type="password"
                        value={
                          cloudProvider === 'gemini'
                            ? geminiApiKey
                            : cloudProvider === 'deepseek'
                              ? deepseekApiKey
                              : openRouterApiKey
                        }
                        onChange={(e) =>
                          cloudProvider === 'gemini'
                            ? setGeminiApiKey(e.target.value)
                            : cloudProvider === 'deepseek'
                              ? setDeepseekApiKey(e.target.value)
                              : setOpenRouterApiKey(e.target.value)
                        }
                        placeholder={
                          cloudProvider === 'gemini'
                            ? 'AIza...'
                            : cloudProvider === 'deepseek'
                              ? 'sk-...'
                              : 'sk-or-v1-...'
                        }
                        className="h-8 text-xs"
                      />
                    </div>
                    <div className="grid gap-1.5">
                      {/* One picker for every provider. It searches the WHOLE
                          catalogue (the render window only limits rows on
                          screen), the dropdown itself is typeable, and the
                          selected model's metadata card shows the provider's
                          own numbers. The separate raw-id field is now the
                          "manual id" disclosure inside the picker, so a typed
                          id can no longer masquerade as a catalogue entry. */}
                      <ModelPicker
                        provider={cloudModelProvider}
                        models={cloudModelOptions}
                        value={currentCloudModel}
                        onChange={setCurrentCloudModel}
                        label={
                          aiProvider === 'hybrid' ? t('settings:heavySynthesisModelLabel') : undefined
                        }
                        onRefresh={() => void fetchCloudModels(true)}
                        refreshing={fetchingOpenRouterModels}
                        staleNote={catalogStaleNote}
                        apiKey={cloudModelApiKey}
                        onModelsDiscovered={mergeDiscoveredModels}
                        pricingNote={
                          cloudProvider === 'deepseek'
                            ? currentCloudModel.trim() === DEEPSEEK_DEFAULT_MODEL
                              ? t('settings:deepseekPricingSummary')
                              : currentCloudModel.trim() === 'deepseek-v4-pro'
                                ? t('settings:deepseekProPricingSummary')
                                : null
                            : null
                        }
                      />
                    </div>
                    {/* ── Adaptive reasoning (v3.79.23) ──
                        Only the model can choose the model. The user chooses the
                        MODE and, under Auto, a maximum CEILING; Atlas chooses the
                        actual effort per call and never exceeds the ceiling. The
                        controls render only what the selected route's model
                        publishes — nothing is fabricated from silence, and an
                        unsupported route shows no control at all. */}
                    {reasoningCapability.kind === 'configurable' && (
                      <div className="grid gap-2 pt-1">
                        <div className="grid gap-1">
                          <Label className="text-xs">{t('settings:reasoningModeLabel')}</Label>
                          <div className="flex gap-2">
                            {(['auto', 'manual'] as const).map((m) => (
                              <Button
                                key={m}
                                type="button"
                                size="sm"
                                variant={(aiDraft.reasoningMode ?? 'auto') === m ? 'default' : 'outline'}
                                className="h-7 text-[11px]"
                                onClick={() => patchAiDraft({ reasoningMode: m })}
                              >
                                {m === 'auto'
                                  ? t('settings:reasoningModeAuto')
                                  : t('settings:reasoningModeManual')}
                              </Button>
                            ))}
                          </div>
                        </div>
                        {(aiDraft.reasoningMode ?? 'auto') === 'auto' ? (
                          <div className="grid gap-1">
                            <Label htmlFor="reasoningCeiling" className="text-xs">
                              {t('settings:reasoningCeilingLabel')}
                            </Label>
                            <Select
                              value={reasoningCeilingDisplay}
                              onValueChange={(v) =>
                                patchAiDraft({
                                  reasoningAutoCeiling: v === REASONING_NO_CEILING ? null : v,
                                })
                              }
                            >
                              <SelectTrigger id="reasoningCeiling" className="h-8 text-xs">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value={REASONING_NO_CEILING}>
                                  {t('settings:reasoningCeilingDefault')}
                                </SelectItem>
                                {reasoningCeilingOptions.map((value) => (
                                  <SelectItem key={value} value={value}>
                                    {reasoningLevelLabel(value)}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                            <p className="text-[10px] text-muted-foreground leading-snug">
                              {t('settings:reasoningCeilingHint')}
                            </p>
                          </div>
                        ) : (
                          <div className="grid gap-1">
                            <Label htmlFor="reasoningEffort" className="text-xs">
                              {t('settings:reasoningEffortLabel')}
                            </Label>
                            <Select
                              value={reasoningManualDisplay}
                              onValueChange={(v) => patchAiDraft({ reasoningManualEffort: v })}
                            >
                              <SelectTrigger id="reasoningEffort" className="h-8 text-xs">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                {reasoningManualOptions.map((value) => (
                                  <SelectItem key={value} value={value}>
                                    {reasoningLevelLabel(value)}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                            <p className="text-[10px] text-muted-foreground leading-snug">
                              {t('settings:reasoningManualHint')}
                            </p>
                          </div>
                        )}
                      </div>
                    )}
                    {/* ── Model test button ── */}
                    <div className="flex items-center gap-2 pt-1">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => void testCloudModel()}
                        disabled={testingModel}
                        className="h-7 text-[11px] w-fit"
                      >
                        <RefreshCw className={`h-3 w-3 mr-1 ${testingModel ? 'animate-spin' : ''}`} />
                        {testingModel ? t('settings:testingEllipsis') : t('settings:testModelButton')}
                      </Button>
                      {modelTestResult === 'ok' && (
                        <span className="text-[11px] text-green-600 font-medium flex items-center gap-1">
                          {t('settings:modelRespondingToolsText')}
                        </span>
                      )}
                      {modelTestResult === 'ok-no-tools' && (
                        <span className="text-[11px] text-amber-600 font-medium flex items-center gap-1">
                          {t('settings:modelRespondingNoToolsText')}
                        </span>
                      )}
                      {modelTestResult === 'fail' && (
                        <span className="text-[11px] text-destructive font-medium flex items-center gap-1">
                          {t('settings:modelNotRespondingText')}
                        </span>
                      )}
                    </div>
                    {/* The actual reason. Without this the user is told to check
                        a key that was never the problem. */}
                    {(modelTestResult === 'fail' || modelTestResult === 'ok-no-tools') && modelTestDetail && (
                      <p className="mt-1.5 text-[11px] leading-relaxed text-muted-foreground">
                        {modelTestDetail}
                      </p>
                    )}
                    {isFreeOpenRouterModel(openRouterModel) && (
                      <p className="mt-1.5 text-[11px] leading-relaxed text-amber-600">
                        {t('settings:freeModelWarningPart1')} <code>:free</code> {t('settings:freeModelWarningPart2')}
                      </p>
                    )}
                  </div>
                )}

              {/* ── Custom OpenAI-compatible endpoint config ──── */}
              {cloudProvider === 'openai-compatible' && (
                <div className="grid gap-3 p-3 rounded-lg bg-primary/5 border border-primary/20 max-w-sm">
                  <div className="grid gap-1.5">
                    <Label htmlFor="customEndpointUrl" className="text-xs">
                      {t('settings:endpointUrlLabel')}
                    </Label>
                    <Input
                      id="customEndpointUrl"
                      type="text"
                      value={customEndpointUrl}
                      onChange={(e) => setCustomEndpointUrl(e.target.value)}
                      placeholder="https://api.openai.com/v1 or http://localhost:1234/v1"
                      className="h-8 text-xs font-mono"
                    />
                    <p className="text-[10px] text-muted-foreground leading-snug">
                      {t('settings:endpointUrlHintPart1')} <code>/v1</code>{t('settings:endpointUrlHintPart2')} <code>http://localhost:1234/v1</code> {t('settings:endpointUrlHintPart3')} <code>https://api.groq.com/openai/v1</code>
                    </p>
                  </div>
                  <div className="grid gap-1.5">
                    <Label htmlFor="customEndpointApiKey" className="text-xs">
                      {t('settings:apiKeyLabelGeneric')}
                    </Label>
                    <Input
                      id="customEndpointApiKey"
                      type="password"
                      value={customEndpointApiKey}
                      onChange={(e) => setCustomEndpointApiKey(e.target.value)}
                      placeholder={t('settings:customEndpointKeyPlaceholder')}
                      className="h-8 text-xs font-mono"
                    />
                  </div>
                  <div className="grid gap-1.5">
                    <Label htmlFor="customEndpointModel" className="text-xs">
                      {t('settings:modelNameLabel')}
                    </Label>
                    <Input
                      id="customEndpointModel"
                      type="text"
                      value={customEndpointModel}
                      onChange={(e) => setCustomEndpointModel(e.target.value)}
                      placeholder="gpt-4o"
                      className="h-8 text-xs font-mono"
                    />
                    <p className="text-[10px] text-muted-foreground leading-snug">
                      {t('settings:modelIdHintPart1')} <code>gpt-4o</code>, <code>llama-3-8b</code>, <code>phi-4</code>).
                    </p>
                  </div>
                  {/* ── Model test button ── */}
                  <div className="flex items-center gap-2 pt-1">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => void testCloudModel()}
                      disabled={testingModel}
                      className="h-7 text-[11px] w-fit"
                    >
                      <RefreshCw className={`h-3 w-3 mr-1 ${testingModel ? 'animate-spin' : ''}`} />
                      {testingModel ? t('settings:testingEllipsis') : t('settings:testEndpointButton')}
                    </Button>
                    {modelTestResult === 'ok' && (
                      <span className="text-[11px] text-green-600 font-medium flex items-center gap-1">
                        {t('settings:endpointRespondingText')}
                      </span>
                    )}
                    {modelTestResult === 'fail' && (
                      <span className="text-[11px] text-destructive font-medium flex items-center gap-1">
                        {t('settings:endpointNotRespondingText')}
                      </span>
                    )}
                  </div>
                </div>
              )}
            </div>
          </CardContent>
        </Card>

        {/* ── ATLAS COMPATIBILITY ────────────────────────────────────────────── */}
        {/* What the on-screen provider/model has actually been verified to do.
            User-initiated only (it spends real provider requests) and stored
            against the exact identity on screen. It never grants authority —
            every write gate stays exactly where it is. */}
        <AtlasCompatibilityCard
          aiProvider={aiProvider}
          provider={cloudProvider}
          model={
            cloudProvider === 'gemini'
              ? geminiModel
              : cloudProvider === 'deepseek'
                ? deepseekModel
                : cloudProvider === 'openai-compatible'
                  ? customEndpointModel
                  : openRouterModel
          }
          apiKey={
            cloudProvider === 'gemini'
              ? geminiApiKey
              : cloudProvider === 'deepseek'
                ? deepseekApiKey
                : cloudProvider === 'openai-compatible'
                  ? customEndpointApiKey
                  : openRouterApiKey
          }
          endpointUrl={customEndpointUrl}
          customEndpoint={{ url: customEndpointUrl, apiKey: customEndpointApiKey, model: customEndpointModel }}
        />

        {/* ── PERFORMANCE ────────────────────────────────────────────────────── */}
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Zap className="h-5 w-5 text-primary" />
                <CardTitle>{t('settings:performanceTitle')}</CardTitle>
              </div>
              <Badge
                variant="outline"
                className={`text-[10px] ${
                  aiProvider === 'ollama'
                    ? 'border-green-500/50 text-green-400'
                    : aiProvider === 'hybrid'
                      ? 'border-amber-500/50 text-amber-400'
                      : 'border-blue-500/50 text-blue-400'
                }`}
              >
                {aiProvider === 'ollama' ? t('settings:modeBadgeLocal') : aiProvider === 'hybrid' ? t('settings:modeBadgeHybrid') : t('settings:modeBadgeCloud')}
              </Badge>
            </div>
            <CardDescription>
              {t('settings:performanceDescription')}
            </CardDescription>
          </CardHeader>
          <CardContent>
            {/* ── Local Context Budget (shown when using Ollama) ───────────────── */}
            {(aiProvider === 'ollama' || aiProvider === 'hybrid') && (
              <div className="mb-6 p-3 rounded-lg bg-primary/5 border border-primary/20">
                <div className="flex items-center justify-between mb-2">
                  <Label className="text-sm">{t('settings:localContextBudgetLabel')}</Label>
                  <Badge variant="outline" className="text-xs">
                    {t('settings:charsCount', { n: aiDraft.localContextChars || DEFAULT_LOCAL_CONTEXT_CHARS })}
                  </Badge>
                </div>
                <input
                  type="range"
                  min={LOCAL_CONTEXT_CHARS_MIN}
                  max={LOCAL_CONTEXT_CHARS_MAX}
                  step={1000}
                  value={aiDraft.localContextChars || DEFAULT_LOCAL_CONTEXT_CHARS}
                  onChange={(e) => patchAiDraft({ localContextChars: Number(e.target.value) })}
                  className="w-full mb-2"
                />
                <p className="text-[10px] text-muted-foreground">
                  {t('settings:localContextBudgetHint', { n: LOCAL_DIRECTIVE_RESERVE_CHARS })}
                </p>
              </div>
            )}

            {/* ── Local Thinking (llama.cpp only) ─────────────────────────────── */}
            {(aiProvider === 'ollama' || aiProvider === 'hybrid') && (
              <div className="mb-6 flex items-start justify-between gap-4 p-3 rounded-lg bg-primary/5 border border-primary/20">
                <div className="min-w-0">
                  <Label className="text-sm">{t('settings:localThinkingLabel')}</Label>
                  <p className="text-[10px] text-muted-foreground mt-1 leading-relaxed">
                    {t('settings:localThinkingDescPart1')} <code>&lt;think&gt;</code> {t('settings:localThinkingDescPart2')}
                  </p>
                </div>
                <Switch
                  checked={aiDraft.localThinking}
                  onCheckedChange={(v) => patchAiDraft({ localThinking: v })}
                />
              </div>
            )}
            <div className="grid grid-cols-2 gap-x-6 gap-y-4">
              {/* numCtx is fixed at MODELS.DEFAULT_NUM_CTX (16384) — not user-configurable (prevents KV cache reallocation) */}
              <NumericField
                label={t('settings:chatMaxOutputLabel')}
                description={t('settings:chatMaxOutputDesc')}
                value={aiDraft.chatNumPredict}
                min={128}
                max={4096}
                step={128}
                onChange={(v) => patchAiDraft({ chatNumPredict: v })}
                defaultValue={AI_SETTINGS_DEFAULTS.chatNumPredict}
              />
              <NumericField
                label={t('settings:deepMaxOutputLabel')}
                description={t('settings:deepMaxOutputDesc')}
                value={aiDraft.deepNumPredict}
                min={256}
                max={8192}
                step={128}
                onChange={(v) => patchAiDraft({ deepNumPredict: v })}
                defaultValue={AI_SETTINGS_DEFAULTS.deepNumPredict}
              />
              <NumericField
                label={t('settings:toolMaxOutputLabel')}
                description={t('settings:toolMaxOutputDesc')}
                value={aiDraft.toolNumPredict}
                min={64}
                max={1024}
                step={64}
                onChange={(v) => patchAiDraft({ toolNumPredict: v })}
                defaultValue={AI_SETTINGS_DEFAULTS.toolNumPredict}
              />
            </div>
          </CardContent>
        </Card>

        {/* ── AI TRUST LEVEL ─────────────────────────────────────────────── */}
        <Card>
          <CardHeader>
            <CardTitle className="text-sm">{t('settings:aiTrustLevelTitle')}</CardTitle>
            <CardDescription>
              {t('settings:aiTrustLevelDescription')}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-3 gap-3">
              {[
                {
                  value: 'sandbox' as const,
                  label: t('settings:trustSandboxLabel'),
                  desc: t('settings:trustSandboxDesc'),
                  color: 'border-amber-500/50 bg-amber-500/5',
                },
                {
                  value: 'supervised' as const,
                  label: t('settings:trustSupervisedLabel'),
                  desc: t('settings:trustSupervisedDesc'),
                  color: 'border-blue-500/50 bg-blue-500/5',
                },
                {
                  value: 'autonomous' as const,
                  label: t('settings:trustAutonomousLabel'),
                  desc: t('settings:trustAutonomousDesc'),
                  color: 'border-red-500/50 bg-red-500/5',
                },
              ].map((option) => (
                <button
                  key={option.value}
                  onClick={() => patchAiDraft({ aiTrustLevel: option.value })}
                  className={`p-3 rounded-lg border-2 text-left transition-all ${
                    (aiDraft.aiTrustLevel || 'supervised') === option.value
                      ? `${option.color} ring-2 ring-primary/30`
                      : 'border-border hover:border-muted-foreground/30'
                  }`}
                >
                  <div className="font-medium text-sm mb-1">{option.label}</div>
                  <div className="text-[10px] text-muted-foreground leading-tight">
                    {option.desc}
                  </div>
                </button>
              ))}
            </div>
          </CardContent>
        </Card>

        {/* ── PROACTIVE MONITORING (Phase 8) ──────────────────────────────────── */}
        <Card>
          <CardHeader>
            <CardTitle className="text-sm">{t('settings:proactiveMonitoringTitle')}</CardTitle>
            <CardDescription>
              {t('settings:proactiveMonitoringDescription')}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <SettingsToggleRow
              id="morning-brief"
              label={t('settings:morningBriefLabel')}
              description={t('settings:morningBriefDesc')}
              checked={aiDraft.morningBriefEnabled}
              onCheckedChange={(v) => patchAiDraft({ morningBriefEnabled: v })}
            />
            <SettingsToggleRow
              id="morning-brief-ai"
              label={t('settings:aiEnhancedBriefLabel')}
              description={t('settings:aiEnhancedBriefDesc')}
              checked={aiDraft.morningBriefAiSynthesis}
              onCheckedChange={(v) => patchAiDraft({ morningBriefAiSynthesis: v })}
              className="mt-3"
            />
          </CardContent>
        </Card>

        {/* ── AUTONOMOUS AGENT (Atlas Mode) ────────────────────────────────── */}
        <Card>
          <CardHeader>
            <CardTitle className="text-sm">{t('settings:autonomousAgentTitle')}</CardTitle>
            <CardDescription>
              {t('settings:autonomousAgentDescription')}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <SettingsToggleRow
              id="autonomous-agent"
              label={t('settings:enableAutonomousAgentLabel')}
              description={t('settings:enableAutonomousAgentDesc')}
              checked={aiDraft.autonomousAgentEnabled}
              onCheckedChange={(v) => patchAiDraft({ autonomousAgentEnabled: v })}
            />
            {/* Inbox watcher — the one inbound sense. Opt-in and default OFF
                since v3.79.33 (the v3.38.0 default-on behaviour is superseded):
                a watcher that reads a mailbox is a permission, not a default. */}
            <SettingsToggleRow
              id="watch-inbox"
              divided
              label={t('settings:watchInboxLabel')}
              description={
                <>
                  {t('settings:watchInboxDescPart1')}
                  <span className="font-medium"> {t('settings:watchInboxDescClassicOutlook')}</span>
                  {t('settings:watchInboxDescPart2')}
                  <div className="mt-1">{t('settings:watchInboxDescPart3')}</div>
                </>
              }
              checked={aiDraft.inboxWatchEnabled}
              onCheckedChange={(v) => patchAiDraft({ inboxWatchEnabled: v })}
            >
              {aiDraft.inboxWatchEnabled && (
                <>
                  <div className="flex items-center justify-between">
                    <div className="text-xs text-muted-foreground">
                      {t('settings:checkEveryLabel')}
                      <span className="ml-1 font-medium text-foreground">
                        {t('settings:minutesUnit', { n: aiDraft.inboxWatchMinutes ?? 30 })}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={10}
                      max={120}
                      step={5}
                      value={aiDraft.inboxWatchMinutes ?? 30}
                      onChange={(e) => patchAiDraft({ inboxWatchMinutes: Number(e.target.value) })}
                      className="w-40"
                      aria-label={t('settings:inboxCheckIntervalAriaLabel')}
                    />
                  </div>
                  {/* Checking and acting are separate budgets, and conflating them
                      is the obvious reading of two numbers sitting next to each
                      other. Say it plainly rather than leaving it to be inferred. */}
                  <p className="text-[11px] text-muted-foreground leading-snug mt-2">
                    {t('settings:checkingCostsNothingPart1')}{' '}
                    {t('settings:checkingCostsNothingPart2', {
                      n: aiDraft.autonomousActionsPerHour,
                      m: Math.round(60 / Math.max(1, aiDraft.autonomousActionsPerHour)),
                    })}{' '}
                    {t('settings:checkingCostsNothingPart3')}
                  </p>
                </>
              )}
            </SettingsToggleRow>
            {/* Calendar watcher — the forward-looking half of the inbound
                sense. On by default (v3.38.0), same reasoning as the inbox
                watcher above. */}
            <SettingsToggleRow
              id="watch-calendar"
              divided
              label={t('settings:watchCalendarLabel')}
              description={
                <>
                  {t('settings:watchCalendarDescPart1')}
                  <span className="font-medium"> {t('settings:watchInboxDescClassicOutlook')}</span>
                  {t('settings:watchCalendarDescPart2')}
                </>
              }
              checked={aiDraft.calendarWatchEnabled}
              onCheckedChange={(v) => patchAiDraft({ calendarWatchEnabled: v })}
            >
              {aiDraft.calendarWatchEnabled && (
                <div className="flex items-center justify-between">
                  <div className="text-xs text-muted-foreground">
                    {t('settings:checkEveryLabel')}
                    <span className="ml-1 font-medium text-foreground">
                      {t('settings:minutesUnit', { n: aiDraft.calendarWatchMinutes ?? 60 })}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={15}
                    max={180}
                    step={15}
                    value={aiDraft.calendarWatchMinutes ?? 60}
                    onChange={(e) => patchAiDraft({ calendarWatchMinutes: Number(e.target.value) })}
                    className="w-40"
                    aria-label={t('settings:calendarCheckIntervalAriaLabel')}
                  />
                </div>
              )}
            </SettingsToggleRow>

            <div className="flex items-center gap-2 mt-4 mb-1">
              <p className="text-[11px] text-muted-foreground">
                {t('settings:rateLimitsAutoConfigPart1')}{' '}
                <span className={
                  (aiDraft.autonomousAgentEngine || 'local') === 'local'
                    ? 'text-green-400'
                    : 'text-blue-400'
                }>
                  {(aiDraft.autonomousAgentEngine || 'local') === 'local' ? t('settings:loopEngineLocalDesc') : t('settings:loopEngineCloudDesc')}
                </span>
                {t('settings:rateLimitsAutoConfigPart2')}
              </p>
            </div>
            <div className="grid grid-cols-2 gap-x-6 gap-y-4">
              <NumericField
                label={t('settings:actionsPerHourLabel')}
                description={t('settings:actionsPerHourDesc')}
                value={aiDraft.autonomousActionsPerHour}
                min={1}
                max={10}
                step={1}
                onChange={(v) => patchAiDraft({ autonomousActionsPerHour: v })}
                defaultValue={AI_SETTINGS_DEFAULTS.autonomousActionsPerHour}
              />
              <NumericField
                label={t('settings:actionsPerDayLabel')}
                description={t('settings:actionsPerDayDesc')}
                value={aiDraft.autonomousActionsPerDay}
                min={10}
                max={100}
                step={5}
                onChange={(v) => patchAiDraft({ autonomousActionsPerDay: v })}
                defaultValue={AI_SETTINGS_DEFAULTS.autonomousActionsPerDay}
              />
              <NumericField
                label={t('settings:autoResumeDelayLabel')}
                description={t('settings:autoResumeDelayDesc')}
                value={aiDraft.autonomousAutoResumeMinutes}
                min={1}
                max={10}
                step={1}
                onChange={(v) => patchAiDraft({ autonomousAutoResumeMinutes: v })}
                defaultValue={AI_SETTINGS_DEFAULTS.autonomousAutoResumeMinutes}
              />
            </div>

            {/* Engine for the background loop — independent of the chat provider */}
            <div className="mt-5 pt-4 border-t">
              <div className="text-sm font-medium mb-1">{t('settings:backgroundLoopEngineTitle')}</div>
              <div className="text-xs text-muted-foreground mb-3">
                {t('settings:backgroundLoopEngineDescPart1')} <strong>{t('settings:localStrong')}</strong>{' '}
                {t('settings:backgroundLoopEngineDescPart2')}
              </div>
              <div className="grid grid-cols-3 gap-3">
                {[
                  {
                    value: 'local' as const,
                    label: t('settings:loopLocalLabel'),
                    desc: t('settings:loopLocalDesc'),
                    color: 'border-green-500/50 bg-green-500/5',
                  },
                  {
                    value: 'cloud' as const,
                    label: t('settings:loopCloudLabel'),
                    desc: t('settings:loopCloudDesc'),
                    color: 'border-blue-500/50 bg-blue-500/5',
                  },
                  {
                    value: 'inherit' as const,
                    label: t('settings:loopInheritLabel'),
                    desc: t('settings:loopInheritDesc'),
                    color: 'border-amber-500/50 bg-amber-500/5',
                  },
                ].map((option) => (
                  <button
                    key={option.value}
                    onClick={() => {
                      patchAiDraft({ autonomousAgentEngine: option.value });
                      const adaptive = computeAdaptiveDefaults(aiProvider, option.value);
                      patchAiDraft({
                        autonomousActionsPerHour: adaptive.autonomousActionsPerHour,
                        autonomousActionsPerDay: adaptive.autonomousActionsPerDay,
                      });
                    }}
                    className={`p-3 rounded-lg border-2 text-left transition-all ${
                      (aiDraft.autonomousAgentEngine || 'local') === option.value
                        ? `${option.color} ring-2 ring-primary/30`
                        : 'border-border hover:border-muted-foreground/30'
                    }`}
                  >
                    <div className="font-medium text-sm mb-1">{option.label}</div>
                    <div className="text-[10px] text-muted-foreground leading-tight">
                      {option.desc}
                    </div>
                  </button>
                ))}
              </div>

              {/* Hybrid escalation threshold — only relevant in Local (hybrid) mode */}
              {(aiDraft.autonomousAgentEngine || 'local') === 'local' && (
                <div className="mt-4 pt-4 border-t">
                  <NumericField
                    label={t('settings:cloudEscalationThresholdLabel')}
                    description={t('settings:cloudEscalationThresholdDesc')}
                    value={aiDraft.autonomousCloudUrgencyThreshold ?? AI_SETTINGS_DEFAULTS.autonomousCloudUrgencyThreshold}
                    min={1}
                    max={99}
                    step={1}
                    onChange={(v) => patchAiDraft({ autonomousCloudUrgencyThreshold: v })}
                    defaultValue={AI_SETTINGS_DEFAULTS.autonomousCloudUrgencyThreshold}
                  />
                </div>
              )}
            </div>

            {/* Presence — where the user is right now, for how Atlas reaches them */}
            <div className="mt-5 pt-4 border-t">
              <div className="text-sm font-medium mb-1">{t('settings:presenceSectionTitle')}</div>
              <div className="text-xs text-muted-foreground mb-3">
                {t('settings:presenceSectionDescPart1')} <strong>{t('settings:presenceAutoStrong')}</strong>{' '}
                {t('settings:presenceSectionDescPart2')} <strong>{t('settings:presenceAwayStrong')}</strong>{' '}
                {t('settings:presenceSectionDescPart3')}
              </div>
              <div className="grid grid-cols-3 gap-3">
                {[
                  {
                    value: 'auto' as const,
                    label: t('settings:presenceOptionAutoLabel'),
                    desc: t('settings:presenceOptionAutoDesc'),
                    color: 'border-green-500/50 bg-green-500/5',
                  },
                  {
                    value: 'atDesk' as const,
                    label: t('settings:presenceOptionAtDeskLabel'),
                    desc: t('settings:presenceOptionAtDeskDesc'),
                    color: 'border-blue-500/50 bg-blue-500/5',
                  },
                  {
                    value: 'away' as const,
                    label: t('settings:presenceOptionAwayLabel'),
                    desc: t('settings:presenceOptionAwayDesc'),
                    color: 'border-amber-500/50 bg-amber-500/5',
                  },
                ].map((option) => (
                  <button
                    key={option.value}
                    onClick={() => patchAiDraft({ userPresence: option.value })}
                    className={`p-3 rounded-lg border-2 text-left transition-all ${
                      (aiDraft.userPresence || 'auto') === option.value
                        ? `${option.color} ring-2 ring-primary/30`
                        : 'border-border hover:border-muted-foreground/30'
                    }`}
                  >
                    <div className="font-medium text-sm mb-1">{option.label}</div>
                    <div className="text-[10px] text-muted-foreground leading-tight">
                      {option.desc}
                    </div>
                  </button>
                ))}
              </div>
            </div>
          </CardContent>
        </Card>

        {/* ── CONVERSATION MEMORY ────────────────────────────────────────────── */}
        <Card>
          <CardHeader>
            <div className="flex items-center gap-2">
              <MessageSquare className="h-5 w-5 text-primary" />
              <CardTitle>{t('settings:conversationMemoryTitle')}</CardTitle>
            </div>
            <CardDescription>
              {t('settings:conversationMemoryDescription')}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-2 gap-x-6 gap-y-4">
              <NumericField
                label={t('settings:compressAfterLabel')}
                description={t('settings:compressAfterDesc')}
                value={aiDraft.compressionThreshold}
                min={6}
                max={50}
                step={2}
                onChange={(v) => patchAiDraft({ compressionThreshold: v })}
                defaultValue={AI_SETTINGS_DEFAULTS.compressionThreshold}
              />
              <NumericField
                label={t('settings:keepRecentLabel')}
                description={t('settings:keepRecentDesc')}
                value={aiDraft.keepRecentMessages}
                min={2}
                max={20}
                step={2}
                onChange={(v) => patchAiDraft({ keepRecentMessages: v })}
                defaultValue={AI_SETTINGS_DEFAULTS.keepRecentMessages}
              />
            </div>
            <p className="text-xs text-muted-foreground mt-3 flex items-center gap-1">
              <ChevronRight className="h-3 w-3" />
              {t('settings:summaryInjectedNote')}
            </p>
          </CardContent>
        </Card>

        {/*
          ── RESET ────────────────────────────────────────────────────────────
          This was the BACKGROUND AGENTS card. The system it configured —
          `agentPool` and `lib/agents/*` — was removed whole in v3.36.1, but its
          switch stayed on this page: `backgroundAgentsEnabled` (defaulting to
          TRUE) and `idleThresholdMinutes` were read by nothing at all. The copy
          was worse than the dead toggle, promising "risk detection, stalled task
          alerts" from code that no longer existed. That is the `backup_enabled`
          failure — the app describing work it does not do.

          Atlas's own loop has its own switch (`autonomousAgentEnabled`), so
          nothing here needed re-wiring. Only the reset action was real, and it
          keeps its place.
        */}
        <Card>
          <CardHeader>
            <div className="flex items-center gap-2">
              <RotateCcw className="h-5 w-5 text-primary" />
              <CardTitle>{t('settings:resetAiTitle')}</CardTitle>
            </div>
            <CardDescription>{t('settings:resetAiDescription')}</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="flex justify-end">
              <Button variant="ghost" size="sm" className="text-xs" onClick={handleResetAiSettings}>
                {t('settings:resetAiSettingsButton')}
              </Button>
            </div>
          </CardContent>
        </Card>

        {/* ── AI PERFORMANCE ─────────────────────────────────────────────────── */}
        <Card>
          <CardHeader>
            <div className="flex items-center gap-2">
              <Zap className="h-5 w-5 text-primary" />
              <CardTitle>{t('settings:aiPerformanceTitle')}</CardTitle>
            </div>
            <CardDescription>
              {t('settings:aiPerformanceDescription')}
            </CardDescription>
          </CardHeader>
          <CardContent>
            {telemetryStats ? (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {[
                  {
                    label: t('settings:requestsLast7dLabel'),
                    value: formatNumber(telemetryStats.totalRequests),
                  },
                  {
                    label: t('settings:avgResponseLabel'),
                    value:
                      telemetryStats.avgTtfMs != null
                        ? `${(telemetryStats.avgTtfMs / 1000).toFixed(1)}s`
                        : '—',
                  },
                  {
                    label: t('settings:errorsLabel'),
                    value: telemetryStats.fallbackCount.toString(),
                    highlight: telemetryStats.fallbackCount > 0,
                  },
                ].map(({ label, value, highlight }) => (
                  <div
                    key={label}
                    className="flex flex-col gap-0.5 p-3 rounded-lg bg-muted/40 border border-border/40"
                  >
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                      {label}
                    </span>
                    <span
                      className={`text-lg font-bold tabular-nums ${highlight ? 'text-amber-500' : ''}`}
                    >
                      {value}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-muted-foreground italic">
                {t('settings:noTelemetryDataYet')}
              </p>
            )}
          </CardContent>
        </Card>

        </TabsContent>

        {/* ── INFRASTRUCTURE TAB ────────────────────────────────────────────── */}
        <TabsContent value="infra" className="space-y-6">

        {/* ── LLAMA-SERVER STATUS ────────────────────────────────────────────── */}
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Cpu className="h-5 w-5 text-primary" />
                <CardTitle>{t('settings:llamaServerTitle')}</CardTitle>
              </div>
            </div>
            <CardDescription>
              {t('settings:llamaServerDescription')}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex items-center justify-between p-3 rounded-lg bg-muted/40 border">
              <div className="flex items-center gap-2">
                <div className={`w-2 h-2 rounded-full shrink-0 ${
                  llamaStatus === null
                    ? 'bg-amber-500 animate-pulse'
                    : llamaStatus.healthy
                      ? 'bg-emerald-500'
                      : 'bg-red-500'
                }`} />
                <div>
                  <p className="text-sm font-medium">{t('settings:llamaServerProcessLabel')}</p>
                  <p className="text-xs text-muted-foreground">
                    http://127.0.0.1:{llamaStatus?.port ?? 8080}
                  </p>
                </div>
              </div>
              <Badge variant={llamaStatus?.healthy ? 'default' : llamaStatus === null ? 'secondary' : 'destructive'}>
                {llamaStatus === null ? t('settings:statusChecking') : llamaStatus.healthy ? t('settings:statusOnline') : t('settings:statusOffline')}
              </Badge>
            </div>

            {llamaStatus && (
              <div className="grid gap-2">
                <p className="text-xs font-medium text-muted-foreground uppercase tracking-wider">
                  {t('settings:loadedModelLabel')}
                </p>
                <div className="flex items-start gap-2 p-2.5 rounded-md bg-muted/40 border border-border/40">
                  <Brain className="h-3.5 w-3.5 text-muted-foreground mt-0.5 shrink-0" />
                  <div className="min-w-0">
                    <p className="text-xs font-medium font-mono truncate">{llamaStatus.modelName}</p>
                    <p className="text-[10px] text-muted-foreground mt-0.5 break-all leading-snug">
                      {llamaStatus.modelPath}
                    </p>
                  </div>
                </div>
                {!llamaStatus.healthy && (
                  <div className="p-2 rounded bg-red-500/10 border border-red-500/20">
                    <p className="text-xs text-red-400">
                      {t('settings:llamaServerOfflineDetail', { port: llamaStatus.port })}
                    </p>
                  </div>
                )}
              </div>
            )}
          </CardContent>
        </Card>

        {/* ── OLLAMA STATUS ──────────────────────────────────────────────────── */}
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Server className="h-5 w-5 text-primary" />
                <CardTitle>{t('settings:ollamaStatusTitle')}</CardTitle>
              </div>
              <div className="flex gap-2">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => refreshInfrastructure()}
                  disabled={isRefreshing}
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 mr-1.5 ${isRefreshing ? 'animate-spin' : ''}`}
                  />
                  {t('common:refresh')}
                </Button>
                <Button variant="ghost" size="sm" onClick={handleShowLogs}>
                  <FileText className="h-3.5 w-3.5 mr-1.5" />
                  {t('settings:logsButton')}
                </Button>
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex items-center justify-between p-3 rounded-lg bg-muted/40 border">
              <div className="flex items-center gap-2">
                <Cpu className="h-4 w-4 text-muted-foreground" />
                <div>
                  <p className="text-sm font-medium">{t('settings:localOllamaServerLabel')}</p>
                  <p className="text-xs text-muted-foreground">http://localhost:11434</p>
                </div>
              </div>
              <Badge variant={ollamaStatus?.healthy ? 'default' : 'destructive'}>
                {ollamaStatus?.healthy ? t('settings:statusOnline') : t('settings:statusOffline')}
              </Badge>
            </div>

            {/* Debug info - show last error */}
            {ollamaStatus === null && (
              <div className="mt-2 p-2 rounded bg-red-500/10 border border-red-500/20">
                <p className="text-xs text-red-400 font-mono">
                  {t('settings:ollamaCannotConnect')}
                </p>
                <p className="text-xs text-muted-foreground mt-1">
                  {t('settings:ollamaMakeSureRunning')}
                </p>
              </div>
            )}

            <div>
              <p className="text-xs font-medium text-muted-foreground mb-2 uppercase tracking-wider">
                {t('settings:installedModelsLabel')}
              </p>
              <div className="flex flex-wrap gap-1.5">
                {installedModels.length > 0 ? (
                  installedModels.map((m) => (
                    <Badge key={m} variant="outline" className="text-[11px] font-mono px-2 py-0.5">
                      {m}
                    </Badge>
                  ))
                ) : (
                  <p className="text-xs text-muted-foreground italic">
                    {t('settings:noModelsFoundText')}
                  </p>
                )}
              </div>
            </div>

            {systemValidation &&
              (systemValidation.warnings.length > 0 ||
                systemValidation.recommendations.length > 0) && (
                <div className="p-3 rounded-lg bg-yellow-500/10 border border-yellow-500/20">
                  <div className="flex items-center gap-2 text-yellow-600 mb-2">
                    <AlertCircle className="h-4 w-4" />
                    <span className="text-xs font-bold uppercase tracking-wider">
                      {t('settings:systemRecommendationsLabel')}
                    </span>
                  </div>
                  <ul className="text-xs space-y-1 list-disc ml-4 text-muted-foreground">
                    {systemValidation.warnings.map((w, i) => (
                      <li key={i}>{w}</li>
                    ))}
                    {systemValidation.recommendations.map((r, i) => (
                      <li key={`r-${i}`} className="italic text-primary/70">
                        {r}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
          </CardContent>
        </Card>

        </TabsContent>

        {/* ── DATA TAB ──────────────────────────────────────────────────────── */}
        <TabsContent value="data" className="space-y-6">
        {/* ── DATA MANAGEMENT ────────────────────────────────────────────────── */}
        {/* ── AUTOMATIC BACKUPS ─────────────────────────────────────────── */}
        <Card>
          <CardHeader>
            <CardTitle>{t('settings:autoBackupsTitle')}</CardTitle>
            <CardDescription>
              {t('settings:autoBackupsDescription')}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex items-center justify-between p-3 rounded-lg bg-muted/50">
              <div>
                <p className="text-sm font-medium">{t('settings:backupAutomaticallyLabel')}</p>
                <p className="text-xs text-muted-foreground mt-0.5">
                  {t('settings:backupAutomaticallyDesc')}
                </p>
              </div>
              <Switch
                checked={backupEnabled}
                onCheckedChange={setBackupEnabled}
              />
            </div>

            {backupEnabled && (
              <>
                <div className="flex items-center justify-between p-3 rounded-lg bg-muted/50">
                  <div>
                    <p className="text-sm font-medium">{t('settings:howOftenLabel')}</p>
                  </div>
                  <Select
                    value={backupFrequency}
                    onValueChange={setBackupFrequency}
                  >
                    <SelectTrigger className="w-36"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="daily">{t('settings:frequencyDaily')}</SelectItem>
                      <SelectItem value="weekly">{t('settings:frequencyWeekly')}</SelectItem>
                      <SelectItem value="monthly">{t('settings:frequencyMonthly')}</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="flex items-center justify-between p-3 rounded-lg bg-muted/50">
                  <div className="min-w-0 mr-3">
                    <p className="text-sm font-medium">{t('settings:whereLabel')}</p>
                    <p className="text-xs text-muted-foreground mt-0.5 truncate">
                      {backupLocation || t('settings:defaultBackupLocationText')}
                    </p>
                  </div>
                  <Button variant="outline" size="sm" onClick={handlePickBackupFolder}>
                    {t('settings:chooseButton')}
                  </Button>
                </div>
              </>
            )}

            <div className="flex items-center justify-between p-3 rounded-lg bg-muted/50">
              <div className="min-w-0 mr-3">
                <p className="text-sm font-medium">{t('settings:lastBackupLabel')}</p>
                <p className="text-xs text-muted-foreground mt-0.5 truncate">
                  {backupStatus.lastRunAt
                    ? `${formatDateTime(backupStatus.lastRunAt)} — ${backupStatus.lastPath ?? ''}`
                    : t('settings:neverText')}
                </p>
                {backupStatus.lastError && (
                  <p className="text-xs text-destructive mt-1">
                    {t('settings:lastAttemptFailedText', { error: backupStatus.lastError })}
                  </p>
                )}
              </div>
              <Button variant="outline" size="sm" onClick={handleBackupNow} disabled={runningBackup}>
                {runningBackup ? t('settings:workingEllipsis') : t('settings:backUpNowButton')}
              </Button>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>{t('settings:dataManagementTitle')}</CardTitle>
            <CardDescription>{t('settings:dataManagementDescription')}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex items-center justify-between p-3 rounded-lg bg-muted/50">
              <div>
                <p className="text-sm font-medium">{t('settings:backUpEverythingLabel')}</p>
                <p className="text-xs text-muted-foreground mt-0.5">
                  {t('settings:backUpEverythingDesc')}
                  <span className="block mt-1 text-muted-foreground">
                    {t('settings:backUpEverythingSubNotePart1')}<code>…-files</code>{t('settings:backUpEverythingSubNotePart2')}
                  </span>
                </p>
              </div>
              <Button variant="outline" size="sm" onClick={handleExportData}>
                <Download className="h-4 w-4 mr-2" />
                {t('settings:exportButton')}
              </Button>
            </div>
            <div className="flex items-center justify-between p-3 rounded-lg bg-muted/50">
              <div>
                <p className="text-sm font-medium">{t('settings:restoreFromBackupLabel')}</p>
                <p className="text-xs text-muted-foreground mt-0.5">
                  {t('settings:restoreFromBackupDesc')}
                  <span className="block mt-1 text-amber-600 dark:text-amber-500">
                    {t('settings:restoreFromBackupWarning')}
                  </span>
                </p>
              </div>
              <Button variant="outline" size="sm" onClick={handleImportData}>
                <Upload className="h-4 w-4 mr-2" />
                {t('settings:importButton')}
              </Button>
            </div>

            {/* The durable record. Everything below was previously visible only
                in a toast that vanished before it could be read. */}
            {backupStatus.lastExport && (
              <div className="p-3 rounded-lg border border-border">
                <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
                  {t('settings:lastBackupTakenLabel')}
                </p>
                <p className="text-sm mt-1">
                  {formatDateTime(backupStatus.lastExport.at)} —{' '}
                  {t('settings:rowsAcrossTablesText', {
                    rows: formatNumber(backupStatus.lastExport.rowCount),
                    tables: backupStatus.lastExport.tableCount,
                  })}
                  {backupStatus.lastExport.fileCount > 0 &&
                    t('settings:fileCountSuffix', { n: formatNumber(backupStatus.lastExport.fileCount) })}
                </p>
                <p className="text-xs text-muted-foreground mt-0.5 break-all">
                  {backupStatus.lastExport.path}
                </p>
                {backupStatus.lastExport.fileErrors?.length > 0 && (
                  <p className="text-xs text-destructive mt-1">
                    {t('settings:filesCouldNotBeCopiedText', {
                      n: backupStatus.lastExport.fileErrors.length,
                      error: backupStatus.lastExport.fileErrors[0],
                    })}
                  </p>
                )}
              </div>
            )}

            {backupStatus.lastRestore && (
              <div className="p-3 rounded-lg border border-border">
                <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
                  {t('settings:lastRestoreLabel')}
                </p>
                <p className="text-sm mt-1">
                  {formatDateTime(backupStatus.lastRestore.at)} —{' '}
                  {t('settings:rowsRestoredPlain', { n: formatNumber(backupStatus.lastRestore.imported) })}
                  {backupStatus.lastRestore.skipped > 0 &&
                    t('settings:alreadyPresentSuffix', { n: formatNumber(backupStatus.lastRestore.skipped) })}
                  {backupStatus.lastRestore.fileCount > 0 &&
                    t('settings:fileCountSuffix', { n: formatNumber(backupStatus.lastRestore.fileCount) })}
                </p>
                <p className="text-xs text-muted-foreground mt-0.5 break-all">
                  {backupStatus.lastRestore.path}
                </p>

                {/* Anything that went wrong stays on screen until the next
                    restore replaces it. A rejection is data that did not come
                    back, and it must not scroll past in five seconds. */}
                {backupStatus.lastRestore.failed > 0 && (
                  <p className="text-xs text-destructive mt-1">
                    {t('settings:rowsRejectedText', {
                      n: formatNumber(backupStatus.lastRestore.failed),
                      detail: backupStatus.lastRestore.failures?.[0] ?? t('settings:seeAppLogFallback'),
                    })}
                  </p>
                )}
                {backupStatus.lastRestore.unknownTables?.length > 0 && (
                  <p className="text-xs text-destructive mt-1">
                    {t('settings:noSchemaForText', { tables: backupStatus.lastRestore.unknownTables.join(', ') })}
                  </p>
                )}
                {backupStatus.lastRestore.fileErrors?.length > 0 && (
                  <p className="text-xs text-destructive mt-1">
                    {backupStatus.lastRestore.fileErrors[0]}
                  </p>
                )}
                {(backupStatus.lastRestore.foreignKeyViolations ?? 0) > 0 && (
                  <p className="text-xs text-destructive mt-1">
                    {t('settings:restoredWithDanglingRefsDetail', {
                      n: formatNumber(backupStatus.lastRestore.foreignKeyViolations ?? 0),
                    })}
                  </p>
                )}
                {(backupStatus.lastRestore.credentialsNeedReentry?.length ?? 0) > 0 && (
                  <p className="text-xs text-destructive mt-1">
                    {t('settings:restoredCredentialsDetail', {
                      n: formatNumber(backupStatus.lastRestore.credentialsNeedReentry?.length ?? 0),
                      keys: (backupStatus.lastRestore.credentialsNeedReentry ?? []).join(', '),
                    })}
                  </p>
                )}
                {(backupStatus.lastRestore.ignoredColumns?.length ?? 0) > 0 && (
                  <p className="text-xs text-destructive mt-1">
                    {t('settings:ignoredColumnsText', {
                      n: formatNumber(backupStatus.lastRestore.ignoredColumns?.length ?? 0),
                      columns: (backupStatus.lastRestore.ignoredColumns ?? []).join(', '),
                    })}
                  </p>
                )}
                {backupStatus.lastRestore.schemaMismatch != null && (
                  <p className="text-xs text-destructive mt-1">
                    {t('settings:schemaMismatchText', {
                      backup: formatNumber(backupStatus.lastRestore.schemaMismatch),
                      current: formatNumber(backupStatus.lastRestore.currentSchemaVersion ?? 0),
                    })}
                  </p>
                )}
                {backupStatus.lastRestore.fileManifestVerified === false &&
                  !backupStatus.lastRestore.fileErrors?.length && (
                    <p className="text-xs text-amber-600 dark:text-amber-500 mt-1">
                      {t('settings:restoreFilesUnverifiedText')}
                    </p>
                  )}
                {backupStatus.lastRestore.partial !== true &&
                  backupStatus.lastRestore.failed === 0 &&
                  !backupStatus.lastRestore.unknownTables?.length &&
                  !backupStatus.lastRestore.fileErrors?.length &&
                  !(backupStatus.lastRestore.foreignKeyViolations ?? 0) &&
                  !backupStatus.lastRestore.credentialsNeedReentry?.length &&
                  !backupStatus.lastRestore.ignoredColumns?.length &&
                  backupStatus.lastRestore.schemaMismatch == null &&
                  backupStatus.lastRestore.fileManifestVerified !== false && (
                    <p className="text-xs text-green-600 dark:text-green-500 mt-1">
                      {t('settings:restoreCompleteCleanText')}
                    </p>
                  )}
              </div>
            )}
          </CardContent>
        </Card>
        </TabsContent>

        {/* ── INTEGRATIONS TAB ──────────────────────────────────────────────── */}
        <TabsContent value="integrations" className="space-y-6">
        {/* ── INTEGRATIONS ───────────────────────────────────────────────────── */}
        <Card>
          <CardHeader>
            <div className="flex items-center gap-2">
              <Link2 className="h-5 w-5 text-primary" />
              <CardTitle>{t('settings:integrationsTitle')}</CardTitle>
            </div>
            <CardDescription>
              {t('settings:integrationsDescription')}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            {/* API Server status — real health check */}
            <div className="flex items-center gap-3 p-3 rounded-lg bg-muted/40 border border-border/40">
              <div
                className={`flex items-center justify-center w-7 h-7 rounded-full shrink-0 ${
                  apiServerOnline === null
                    ? 'bg-amber-500/15'
                    : apiServerOnline
                      ? 'bg-emerald-500/15'
                      : 'bg-red-500/15'
                }`}
              >
                <div
                  className={`w-2 h-2 rounded-full ${
                    apiServerOnline === null
                      ? 'bg-amber-500 animate-pulse'
                      : apiServerOnline
                        ? 'bg-emerald-500'
                        : 'bg-red-500'
                  }`}
                />
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-xs font-medium flex items-center gap-1.5">
                  {t('settings:localNotebookApiLabel')}
                  <span
                    className={`text-[10px] font-normal ${
                      apiServerOnline === null
                        ? 'text-amber-500'
                        : apiServerOnline
                          ? 'text-emerald-500'
                          : 'text-red-500'
                    }`}
                  >
                    {apiServerOnline === null
                      ? t('settings:apiStatusChecking')
                      : apiServerOnline
                        ? t('settings:apiStatusOnline')
                        : t('settings:apiStatusOffline')}
                  </span>
                </p>
                <p className="text-[11px] text-muted-foreground truncate">
                  <code className="bg-muted px-0.5 rounded">http://127.0.0.1:9001</code>{' '}
                  {t('settings:localNotebookApiHint')}
                </p>
              </div>
            </div>

            {/* Telegram Bot section */}
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm font-medium flex items-center gap-1.5">
                    <SendHorizonal className="h-3.5 w-3.5 text-primary" />
                    {t('settings:telegramBotLabel')}
                  </p>
                  <p className="text-[11px] text-muted-foreground mt-0.5">
                    {t('settings:telegramBotDescription')}
                  </p>
                </div>
                {/* Status badge */}
                <Badge
                  variant={telegramBotStatus.running ? 'default' : 'secondary'}
                  className="shrink-0 gap-1"
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${telegramBotStatus.running ? 'bg-emerald-400' : 'bg-muted-foreground/50'}`}
                  />
                  {telegramBotStatus.running ? telegramBotStatus.username || t('settings:statusOnline') : t('settings:statusOffline')}
                </Badge>
              </div>

              {telegramBotStatus.running ? (
                <div className="flex items-center justify-between p-3 rounded-lg bg-emerald-500/8 border border-emerald-500/20">
                  <p className="text-xs text-emerald-700 dark:text-emerald-400">
                    {t('settings:botRunningAsPart1')} <strong>{telegramBotStatus.username}</strong>.{' '}
                    {t('settings:botRunningAsPart2')}
                  </p>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={handleTelegramDisconnect}
                    className="h-7 text-xs ml-4 shrink-0 text-destructive border-destructive/30 hover:bg-destructive/10"
                  >
                    {t('settings:disconnectButton')}
                  </Button>
                </div>
              ) : (
                <div className="space-y-2">
                  <Label htmlFor="telegram-token" className="text-xs">
                    {t('settings:botTokenLabel')}
                  </Label>
                  <div className="flex gap-2">
                    <div className="relative flex-1">
                      <Input
                        id="telegram-token"
                        type={telegramTokenVisible ? 'text' : 'password'}
                        className="h-8 text-xs font-mono pr-8"
                        placeholder="1234567890:ABCdefGHIjklMNOpqrsTUVwxyz"
                        value={telegramToken}
                        onChange={(e) => setTelegramToken(e.target.value)}
                      />
                      <button
                        type="button"
                        className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                        onClick={() => setTelegramTokenVisible((v) => !v)}
                      >
                        {telegramTokenVisible ? (
                          <EyeOff className="h-3.5 w-3.5" />
                        ) : (
                          <Eye className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-8 text-xs shrink-0"
                      disabled={telegramTesting || !telegramToken.trim()}
                      onClick={handleTelegramTest}
                    >
                      {telegramTesting ? <RefreshCw className="h-3 w-3 animate-spin" /> : t('settings:testButton')}
                    </Button>
                    <Button
                      size="sm"
                      className="h-8 text-xs shrink-0"
                      disabled={telegramConnecting || !telegramToken.trim()}
                      onClick={handleTelegramConnect}
                    >
                      {telegramConnecting ? (
                        <RefreshCw className="h-3 w-3 mr-1 animate-spin" />
                      ) : null}
                      {t('settings:connectButton')}
                    </Button>
                  </div>
                  <p className="text-[11px] text-muted-foreground leading-snug">
                    {t('settings:createBotHintPart1')} <strong>@BotFather</strong>{' '}
                    {t('settings:createBotHintPart2')}
                  </p>
                </div>
              )}
            </div>

            {/* Allowed senders (inbound access control) */}
            <div className="space-y-2 border-t pt-4">
              <Label htmlFor="telegram-allowlist" className="text-xs font-medium">
                {t('settings:allowedSendersLabel')}
              </Label>
              <Textarea
                id="telegram-allowlist"
                className="text-xs font-mono min-h-[72px] resize-none"
                placeholder={'@username\n@another_user\n123456789'}
                value={telegramAllowlist}
                onChange={(e) => setTelegramAllowlist(e.target.value)}
              />
              <p className="text-[11px] text-muted-foreground leading-snug">
                {t('settings:allowedSendersHintPart1')} <strong>{t('settings:allowedSendersWhoMayMessage')}</strong>{' '}
                {t('settings:allowedSendersHintPart2')} <strong>{t('settings:allowedSendersIncoming')}</strong>{' '}
                {t('settings:allowedSendersHintPart3')}
              </p>
              <div className="flex justify-end">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={handleSaveAllowlist}
                  disabled={savingAllowlist}
                  className="h-7 text-xs gap-1.5"
                >
                  <Save className="h-3 w-3" />
                  {savingAllowlist ? t('common:saving') : t('settings:saveAllowlistButton')}
                </Button>
              </div>

              {/* Alert delivery status — where Atlas pushes actually go */}
              {(() => {
                const reachable = !!telegramPushTarget && telegramPushTarget.chatId !== 0;
                const targetUser = telegramPushTarget?.username
                  ? `@${telegramPushTarget.username}`
                  : null;
                const entries = telegramAllowlist
                  .split('\n')
                  .map((l) => l.trim())
                  .filter(Boolean);

                // Classify each allowlist entry for the per-row badge.
                const classify = (entry: string): { label: string; tone: 'ok' | 'warn' | 'muted' } => {
                  const isAt = entry.startsWith('@');
                  const name = entry.replace(/^@/, '').toLowerCase();
                  // Telegram requires bot usernames to end in "bot" — bots can't receive pushes.
                  if (isAt && name.endsWith('bot')) {
                    return { label: t('settings:classifyBotCannotReceive'), tone: 'muted' };
                  }
                  const matches =
                    reachable &&
                    ((isAt && !!telegramPushTarget!.username &&
                      telegramPushTarget!.username.toLowerCase() === name) ||
                      (!isAt && String(telegramPushTarget!.chatId) === entry));
                  if (matches) return { label: t('settings:classifyReceivesAlerts'), tone: 'ok' };
                  return { label: t('settings:classifyCanMessageBot'), tone: 'muted' };
                };

                return (
                  <div className="mt-3 rounded-lg border border-border/60 bg-muted/30 p-3 space-y-2">
                    <div className="flex items-center justify-between">
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                        {t('settings:alertDeliveryLabel')}
                      </p>
                      <button
                        type="button"
                        className="text-muted-foreground/60 hover:text-foreground transition-colors"
                        title={t('settings:recheckDeliveryStatusTooltip')}
                        onClick={() =>
                          tauriAdapter
                            .invoke<any>('telegram:getPushTarget', undefined)
                            .then((t: any) => t && setTelegramPushTarget(t))
                            .catch(() => {})
                        }
                      >
                        <RefreshCw className="h-3 w-3" />
                      </button>
                    </div>

                    {reachable ? (
                      <div className="flex items-start gap-2 text-xs text-emerald-700 dark:text-emerald-400">
                        <CheckCircle2 className="h-3.5 w-3.5 mt-0.5 shrink-0" />
                        <span>
                          {t('settings:alertsCanSendToPrefix')} {targetUser ? <strong>{targetUser}</strong> : t('settings:yourChatFallback')}.
                        </span>
                      </div>
                    ) : (
                      <div className="flex items-start gap-2 text-xs text-amber-700 dark:text-amber-400">
                        <AlertCircle className="h-3.5 w-3.5 mt-0.5 shrink-0" />
                        <span>
                          {t('settings:alertsCannotSendYet')}
                        </span>
                      </div>
                    )}

                    {entries.length > 0 && (
                      <div className="space-y-1 pt-1">
                        {entries.map((entry) => {
                          const c = classify(entry);
                          return (
                            <div key={entry} className="flex items-center justify-between gap-2">
                              <code className="text-[11px] bg-muted px-1 rounded truncate">{entry}</code>
                              <span
                                className={`text-[10px] shrink-0 flex items-center gap-1 ${
                                  c.tone === 'ok'
                                    ? 'text-emerald-600 dark:text-emerald-400'
                                    : c.tone === 'warn'
                                      ? 'text-amber-600 dark:text-amber-400'
                                      : 'text-muted-foreground'
                                }`}
                              >
                                {c.tone === 'ok' && <CheckCircle2 className="h-3 w-3" />}
                                {c.label}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    <p className="text-[10px] text-muted-foreground/70 leading-snug pt-0.5">
                      {t('settings:telegramBotLimitationNote')}
                    </p>
                  </div>
                );
              })()}
            </div>
          </CardContent>
        </Card>
        </TabsContent>

        {/* ── PERFORMANCE TAB ──────────────────────────────────────────────────── */}
        <TabsContent value="performance">
          <PerformanceMonitor />
        </TabsContent>
      </Tabs>

      {/* ── LOG VIEWER DIALOG ───────────────────────────────────────────────── */}
      <Dialog open={showLogs} onOpenChange={setShowLogs}>
        <DialogContent className="max-w-4xl max-h-[90vh] flex flex-col gap-0 p-0">
          <DialogHeader className="px-5 py-4 border-b shrink-0">
            <div className="flex items-center justify-between">
              <DialogTitle className="text-base">{t('settings:applicationLogsTitle')}</DialogTitle>
              <div className="flex items-center gap-2">
                {/* Level filter */}
                <select
                  className="h-7 rounded border border-border bg-background text-[11px] px-2 font-mono"
                  value={logLevelFilter}
                  onChange={(e) => setLogLevelFilter(e.target.value as LogLevel | 'all')}
                >
                  <option value="all">{t('settings:logLevelAll')}</option>
                  <option value="error">{t('settings:logLevelErrors')}</option>
                  <option value="warn">{t('settings:logLevelWarn')}</option>
                  <option value="info">{t('settings:logLevelInfo')}</option>
                  <option value="debug">{t('settings:logLevelDebug')}</option>
                </select>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-7 text-xs gap-1.5"
                  onClick={clearInAppLogs}
                >
                  {t('settings:clearButton')}
                </Button>
              </div>
            </div>
          </DialogHeader>

          {/* ── In-app log store (AI / catch-up / metrics) ── */}
          <div className="flex-1 overflow-y-auto">
            <div className="px-3 py-2 border-b bg-muted/30">
              <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                {t('settings:aiAppLogsHeader', { n: filteredInAppLogs.length })}
              </p>
            </div>

            {filteredInAppLogs.length === 0 ? (
              <p className="text-xs text-muted-foreground text-center py-8">
                {t('settings:noLogEntriesYet')}
              </p>
            ) : (
              <div className="font-mono text-[11px] divide-y divide-border/30">
                {[...filteredInAppLogs].reverse().map((entry) => {
                  const levelColor =
                    entry.level === 'error'
                      ? 'text-red-500'
                      : entry.level === 'warn'
                        ? 'text-amber-500'
                        : entry.level === 'info'
                          ? 'text-sky-400'
                          : 'text-muted-foreground';
                  const time = formatTime(new Date(entry.ts));
                  return (
                    <div
                      key={entry.id}
                      className="flex gap-2 px-3 py-1.5 hover:bg-muted/40 transition-colors"
                    >
                      <span className="shrink-0 text-muted-foreground/50 tabular-nums w-[52px]">
                        {time}
                      </span>
                      <span className={`shrink-0 w-[36px] font-bold uppercase ${levelColor}`}>
                        {entry.level.slice(0, 4)}
                      </span>
                      <span className="text-muted-foreground/70 shrink-0 truncate max-w-[120px]">
                        {entry.tag}
                      </span>
                      <span className="flex-1 text-foreground/90 break-all">{entry.message}</span>
                      {entry.data !== undefined && (
                        <span className="shrink-0 text-muted-foreground/40 text-[10px] truncate max-w-[200px]">
                          {JSON.stringify(entry.data)}
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {/* ── System / Rust logs (file-based, async load) ── */}
            <div className="px-3 py-2 border-t border-b bg-muted/30 mt-2">
              <div className="flex items-center justify-between">
                <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                  {t('settings:systemLogsLabel')}
                </p>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-6 text-[10px] gap-1"
                  onClick={loadLogs}
                  disabled={loadingLogs}
                >
                  <RefreshCw className={`h-2.5 w-2.5 ${loadingLogs ? 'animate-spin' : ''}`} />
                  {t('settings:loadButton')}
                </Button>
              </div>
            </div>
            <pre className="text-[10px] font-mono text-muted-foreground px-3 py-2 whitespace-pre-wrap break-all max-h-[200px] overflow-y-auto">
              {loadingLogs ? t('common:loading') : logContent || t('settings:fetchSystemLogsPrompt')}
            </pre>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

// ── Reusable numeric input field ───────────────────────────────────────────────
interface NumericFieldProps {
  label: string;
  description: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (v: number) => void;
  defaultValue: number;
}

function NumericField({
  label,
  description,
  value,
  min,
  max,
  step,
  onChange,
  defaultValue,
}: NumericFieldProps) {
  const isDefault = value === defaultValue;

  /**
   * The field is typed into as TEXT and only committed as a number.
   *
   * It used to be a controlled numeric input that propagated a keystroke only
   * when the value was ALREADY in range:
   *
   *     const n = parseInt(e.target.value, 10);
   *     if (!isNaN(n) && n >= min && n <= max) onChange(n);
   *
   * Which makes most of these fields impossible to type into, because you have
   * to pass through an out-of-range prefix to reach a valid number. "Chat max
   * output" has min 128 — the first keystroke of any value is a single digit,
   * that digit is below 128, so it is rejected and the input snaps back. Seven
   * of the ten numeric settings on this page could not be edited at all;
   * "Actions per day" (min 10) was the one that got noticed.
   *
   * So: keep the raw text locally, commit only when it parses in range, and
   * clamp on blur. An empty or nonsense field reverts to the last good value
   * rather than writing NaN into settings.
   */
  const [text, setText] = useState(String(value));
  const [editing, setEditing] = useState(false);

  // Follow the prop while the user is not mid-edit, so a `reset` click or an
  // engine change that rewrites the value is reflected in the box.
  useEffect(() => {
    if (!editing) setText(String(value));
  }, [value, editing]);

  const commit = (raw: string) => {
    const n = parseInt(raw, 10);
    if (isNaN(n)) {
      setText(String(value)); // nothing usable typed — put the old value back
      return;
    }
    const clamped = Math.min(max, Math.max(min, n));
    setText(String(clamped));
    if (clamped !== value) onChange(clamped);
  };

  return (
    <div className="grid gap-1">
      <div className="flex items-center justify-between">
        <Label className="text-xs font-medium">{label}</Label>
        {!isDefault && (
          <button
            className="text-[10px] text-muted-foreground hover:text-foreground transition-colors underline underline-offset-2"
            onClick={() => onChange(defaultValue)}
          >
            reset
          </button>
        )}
      </div>
      <Input
        type="number"
        className="h-8 text-xs font-mono"
        value={text}
        min={min}
        max={max}
        step={step}
        onFocus={() => setEditing(true)}
        onChange={(e) => {
          const raw = e.target.value;
          setText(raw);
          // Commit as you type ONLY when it is already valid, so the spinner
          // arrows and a straight-through typed value both work live.
          const n = parseInt(raw, 10);
          if (!isNaN(n) && n >= min && n <= max && n !== value) onChange(n);
        }}
        onBlur={(e) => {
          setEditing(false);
          commit(e.target.value);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            setEditing(false);
            commit((e.target as HTMLInputElement).value);
          }
        }}
      />
      <p className="text-[11px] text-muted-foreground leading-snug">
        {description}
      </p>
    </div>
  );
}
