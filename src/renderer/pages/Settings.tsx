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
} from 'lucide-react';
import { PerformanceMonitor } from '../components/performance/PerformanceMonitor';
import type { OllamaHealthStatus } from '@/shared/types';
import { agentController } from '../lib/agentController';
import { ollamaService } from '../lib/ollamaService';
import { tauriAdapter } from '../lib/tauriAdapter';
import { useTheme } from '../components/ThemeProvider';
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

/** A model offered by the selected cloud provider. */
interface CloudModelOption {
  id: string;
  label: string;
  free: boolean;
  /** USD per million prompt tokens, when the provider states it. */
  promptPerM: number | null;
}

export type SimpleAIProvider = 'ollama' | 'openrouter' | 'hybrid';

export type CloudProvider = 'openrouter' | 'gemini' | 'openai-compatible';

// ─── Model tier descriptions shown in the UI ──────────────────────────────────
const TIER_INFO = [
  {
    key: 'foreground' as const,
    label: 'Main Model',
    model: MODELS.foreground,
    purpose:
      `One always-live brain — chat, tools, document Q&A, synthesis, catch-up. keep_alive=∞. Optimised for ${MODELS.foreground} — not interchangeable.`,
    locked: true,
  },
  {
    key: 'vision' as const,
    label: 'Vision / OCR',
    model: MODELS.vision,
    purpose: 'Photos, OCR, diagrams (Ollama). Not configurable.',
    locked: true,
  },
  {
    key: 'embed' as const,
    label: 'Embeddings',
    model: MODELS.embedding,
    purpose: 'Semantic search / RAG. Not configurable.',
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
  const [openRouterModel, setOpenRouterModel] = useState<string>('google/gemini-3.1-flash-lite');
  // Separate Gemini Direct credentials
  const [geminiApiKey, setGeminiApiKey] = useState('');
  const [geminiModel, setGeminiModel] = useState<string>('gemini-3.1-flash-lite');
  // Custom OpenAI-compatible endpoint
  const [customEndpointUrl, setCustomEndpointUrl] = useState<string>('');
  const [customEndpointApiKey, setCustomEndpointApiKey] = useState<string>('');
  const [customEndpointModel, setCustomEndpointModel] = useState<string>('gpt-4o');
  // OpenRouter model browser
  const [cloudModelOptions, setCloudModelOptions] = useState<CloudModelOption[]>([]);
  const [modelSearch, setModelSearch] = useState('');
  const [fetchingOpenRouterModels, setFetchingOpenRouterModels] = useState(false);
  // Cloud model test
  const [testingModel, setTestingModel] = useState(false);
  const [modelTestResult, setModelTestResult] = useState<'ok' | 'fail' | null>(null);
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

  // ── AI Settings (localStorage via Zustand) ────────────────────────────────
  const [aiDraft, setAiDraft] = useState<AiSettings>({ ...AI_SETTINGS_DEFAULTS });

  // ── Integrations ──────────────────────────────────────────────────────────
  const [telegramAllowlist, setTelegramAllowlist] = useState('');
  const [savingAllowlist, setSavingAllowlist] = useState(false);
  const [apiServerOnline, setApiServerOnline] = useState<boolean | null>(null); // null = checking


  /**
   * Every model the key can reach, not just the free ones.
   *
   * This returned free models ONLY, so a user holding credit had no way to pick
   * a paid model from the app — while the free tier is rate-limited per minute
   * whatever the balance, which is exactly what kept failing. Pricing ships with
   * the list, so the picker can state the cost instead of hiding the choice.
   */
  const fetchOpenRouterModels = async () => {
    if (!openRouterApiKey) {
      toast.error('API key required', 'Enter your OpenRouter API key first, then fetch models.');
      return;
    }
    setFetchingOpenRouterModels(true);
    try {
      const res = await fetch('https://openrouter.ai/api/v1/models', {
        headers: { Authorization: `Bearer ${openRouterApiKey}` },
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      const all: CloudModelOption[] = (json.data || [])
        .map((m: any) => {
          const prompt = parseFloat(m.pricing?.prompt ?? '1');
          const completion = parseFloat(m.pricing?.completion ?? '1');
          return {
            id: m.id as string,
            label: (m.name || m.id) as string,
            // Free means BOTH directions. The old filter used ||, so a model with
            // free input and PAID output was presented as free.
            free: prompt === 0 && completion === 0,
            promptPerM: Number.isFinite(prompt) ? prompt * 1_000_000 : null,
          };
        })
        .sort((a: CloudModelOption, b: CloudModelOption) => a.id.localeCompare(b.id));
      setCloudModelOptions(all);
      if (all.length === 0) toast.info('No models returned', 'The key may not have access to any model.');
      else
        toast.success(
          `${all.length} models available`,
          'Paid models are included — free ones are rate-limited per minute whatever your balance.'
        );
    } catch (e: any) {
      toast.error('Fetch failed', explainCloudFailure(e));
    } finally {
      setFetchingOpenRouterModels(false);
    }
  };

  /**
   * Models this Gemini key can actually call.
   *
   * Without this the user is guessing ids, and the app SILENTLY rewrites retired
   * 2.5 ids to 3.x on save — so "test gemini-2.5-flash-lite" never tested what
   * was typed, and a 404 on the substituted id read as "not responding".
   */
  const fetchGeminiModels = async () => {
    if (!geminiApiKey) {
      toast.error('API key required', 'Enter your Google Gemini API key first, then fetch models.');
      return;
    }
    setFetchingOpenRouterModels(true);
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(geminiApiKey)}`
      );
      if (!res.ok) throw new Error(`HTTP ${res.status} - ${await res.text().catch(() => '')}`);
      const json = await res.json();
      const all: CloudModelOption[] = (json.models || [])
        // Only models that can answer a chat turn.
        .filter((m: any) => (m.supportedGenerationMethods || []).includes('generateContent'))
        .map((m: any) => ({
          // Google returns "models/gemini-x"; the API wants the bare id.
          id: String(m.name || '').split('/').pop() || '',
          label: m.displayName || m.name,
          free: false,
          promptPerM: null,
        }))
        .filter((m: CloudModelOption) => m.id)
        .sort((a: CloudModelOption, b: CloudModelOption) => a.id.localeCompare(b.id));
      setCloudModelOptions(all);
      if (all.length === 0) toast.info('No usable models', 'This key returned no chat-capable models.');
      else toast.success(`${all.length} Gemini models available`, 'Pick one that your key actually lists.');
    } catch (e: any) {
      toast.error('Fetch failed', explainCloudFailure(e));
    } finally {
      setFetchingOpenRouterModels(false);
    }
  };

  /** Fetch for whichever cloud provider is selected. */
  const fetchCloudModels = () =>
    cloudProvider === 'gemini' ? fetchGeminiModels() : fetchOpenRouterModels();

  /** The model id the form is currently holding, per provider. */
  const currentCloudModel =
    cloudProvider === 'gemini'
      ? geminiModel
      : cloudProvider === 'openai-compatible'
        ? customEndpointModel
        : openRouterModel;

  const setCurrentCloudModel = (id: string) => {
    if (cloudProvider === 'gemini') setGeminiModel(id);
    else if (cloudProvider === 'openai-compatible') setCustomEndpointModel(id);
    else setOpenRouterModel(id);
    // A new model invalidates the last test result — leaving a green tick next
    // to a model nobody has tried is worse than showing nothing.
    setModelTestResult(null);
    setModelTestDetail(null);
  };

  /** A provider can return 300+ ids; an unfiltered dropdown is unusable. */
  const visibleCloudModels = useMemo(() => {
    const q = modelSearch.trim().toLowerCase();
    const matches = q
      ? cloudModelOptions.filter((m) => m.id.toLowerCase().includes(q) || m.label.toLowerCase().includes(q))
      : cloudModelOptions;
    return matches.slice(0, 200);
  }, [cloudModelOptions, modelSearch]);


  const testCloudModel = async () => {
    setTestingModel(true);
    setModelTestResult(null);
    setModelTestDetail(null);
    try {
      const { getCloudService, setCachedCloudTestResult } = await import('../lib/cloudProviderFactory');
      const svc = getCloudService();
      if (!svc) throw new Error('No cloud service configured');

      // Test what is ON SCREEN, not what was last saved. The button read the
      // service's saved model and key, so typing a model id and pressing "Test
      // Model" silently tested the OLD one — there was no way to try a model
      // before committing it. Apply the form's key first for the same reason.
      const formModel = (
        cloudProvider === 'gemini'
          ? geminiModel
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
      }

      const reply = await svc.chat('Say OK', undefined, {
        maxTokens: 10,
        ...(formModel ? { model: formModel } : {}),
      });
      const ok = !!reply?.response?.trim();
      setModelTestResult(ok ? 'ok' : 'fail');
      if (!ok) setModelTestDetail('The model accepted the request but returned an empty reply.');
      setCachedCloudTestResult(ok ? 'ok' : 'fail');
    } catch (e: any) {
      // The reason MUST reach the user. This catch used to be bare `catch {}`,
      // so a 429 rate limit, a 402 out-of-credit, a 404 wrong model id and a dead
      // network all rendered as the same "Not responding — check API key / model
      // ID". That sent a user hunting a key problem while the real answer was a
      // free-tier rate limit.
      setModelTestResult('fail');
      setModelTestDetail(explainCloudFailure(e));
      const { setCachedCloudTestResult } = await import('../lib/cloudProviderFactory');
      setCachedCloudTestResult('fail');
    } finally {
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
        await testCloudModel();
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
      setLogContent(logs || 'No system logs available');
    } catch (e) {
      setLogContent(`System logs unavailable: ${e}`);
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
        setOpenRouterModel(settings.openRouterModel || 'google/gemini-3.1-flash-lite');
        // Load Gemini Direct credentials
        setGeminiApiKey(settings.geminiApiKey || '');
        setGeminiModel(settings.geminiModel || 'gemini-3.1-flash-lite');
        // Load custom OpenAI-compatible endpoint settings from Zustand (not Rust DB)
        setCustomEndpointUrl(aiSettingsStore.customEndpointUrl || '');
        setCustomEndpointApiKey(aiSettingsStore.customEndpointApiKey || '');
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
    }
  };

  const handleTelegramConnect = async () => {
    if (!telegramToken.trim()) {
      toast.error('Token required', 'Paste your Telegram Bot Token first.');
      return;
    }
    setTelegramConnecting(true);
    try {
      const username = await tauriAdapter.invoke<any>('telegram:start', {
        token: telegramToken.trim(),
      });
      setTelegramBotStatus({ running: true, username });
      setTelegramToken(''); // Clear field after connecting
      toast.success('Bot connected', `Running as ${username}`);
    } catch (e) {
      toast.error('Connection failed', String(e));
    } finally {
      setTelegramConnecting(false);
    }
  };

  const handleTelegramDisconnect = async () => {
    try {
      await tauriAdapter.invoke<any>('telegram:stop', undefined);
      setTelegramBotStatus({ running: false, username: null });
      toast.success('Bot disconnected', 'Telegram bot stopped and token cleared.');
    } catch (e) {
      toast.error('Disconnect failed', String(e));
    }
  };

  const handleTelegramTest = async () => {
    if (!telegramToken.trim()) {
      toast.error('Token required', 'Paste your Telegram Bot Token first.');
      return;
    }
    setTelegramTesting(true);
    try {
      const result = await tauriAdapter.invoke<any>('telegram:testToken', {
        token: telegramToken.trim(),
      });
      if (result?.ok) {
        toast.success('Token valid', `Bot username: @${result.username}`);
      } else {
        toast.error('Token invalid', result?.error || 'Unknown error');
      }
    } catch (e) {
      toast.error('Test failed', String(e));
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
      toast.success('Allowlist saved', 'Telegram allowlist updated.');
    } catch (e) {
      toast.error('Save failed', String(e));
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
            'Missing API key',
            'Please enter your Google Gemini API key for Gemini Direct mode.'
          );
          setSaving(false);
          return;
        }
        if (cloudProvider === 'openrouter') {
          if (!openRouterApiKey) {
            toast.error(
              'Missing API key',
              'Please enter your OpenRouter API key for OpenRouter mode.'
            );
            setSaving(false);
            return;
          }
          if (openRouterApiKey.startsWith('AIza')) {
            toast.error(
              'Wrong API key type',
              'OpenRouter requires a key starting with "sk-or-v1-". Your key starts with "AIza" which is a Google/Gemini key. Switch to Gemini Direct provider or get an OpenRouter key.'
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
              'Model substituted',
              `"${requestedGeminiModel}" was retired by Google — saved as "${resolvedGeminiModel}" instead.`
            );
          }
        }
        if (openRouterApiKey) {
          openRouterService.setApiKey(openRouterApiKey);
          openRouterService.setModel(openRouterModel || 'google/gemini-3.1-flash-lite');
        }
        setCachedCloudProvider(cloudProvider as 'openrouter' | 'gemini' | 'openai-compatible');
      }

      toast.success('Settings saved', 'All preferences updated');
    } catch (error) {
      console.error('Failed to save settings:', error);
      toast.error('Failed to save settings', 'Check console for details');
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
      if (r?.success) toast.success('Backup written', r.path);
      else toast.error('Backup failed', 'The scheduler could not write a backup.');
    } catch (e) {
      toast.error('Backup failed', e instanceof Error ? e.message : String(e));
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
      toast.error('Could not open the folder picker', e instanceof Error ? e.message : String(e));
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
          `${formatNumber(rows)} rows across ${tables} tables` +
          (files > 0 ? ` + ${formatNumber(files)} file(s)` : '');

        if (fileErrors.length > 0) {
          // The database is saved but the documents are not all there. That is
          // a partial backup and must never read as a clean one.
          toast.error(
            'Backup saved, but some files were not copied',
            `${what}. ${fileErrors.length} problem(s): ${fileErrors[0]}`
          );
        } else {
          toast.success('Backup saved', `${what} → ${result.path}`);
        }
        void refreshBackupStatus();
      } else if (result && result.reason !== 'cancelled') {
        toast.error('Backup failed', 'The file could not be written. Check the destination is writable.');
      }
    } catch (error) {
      console.error('Failed to export data:', error);
      toast.error(
        'Backup failed',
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
            ? `${imported} row${imported === 1 ? '' : 's'} restored` +
              (skipped ? `, ${skipped} already present` : '')
            : Object.entries((imported ?? {}) as Record<string, number>)
                .filter(([, v]) => v > 0)
                .map(([k, v]) => `${v} ${k}`)
                .join(', ');

        const unknown: string[] = result.unknownTables ?? [];
        if (unknown.length > 0) {
          // A backup from a newer build. Say so rather than reporting success
          // on a restore that quietly dropped tables this version cannot hold.
          toast.error(
            'Restored, but not completely',
            `This backup contains ${unknown.length} table(s) this version does not know: ${unknown.join(', ')}. Update the app and import again.`
          );
        } else if ((result.fileErrors ?? []).length > 0) {
          // A missing companion folder means the documents and site photos did
          // not come back. The database restoring cleanly must not disguise that.
          toast.error(
            'Database restored — files were not',
            `${summary}. ${result.fileErrors[0]}`
          );
        } else {
          const files = Number(result.fileCount ?? 0);
          toast.success(
            'Restore complete',
            (summary || 'Everything in this backup was already present') +
              (files > 0 ? `, ${formatNumber(files)} file(s) restored` : '')
          );
        }
        void refreshBackupStatus();
      } else if (result && result.reason !== 'cancelled') {
        toast.error('Restore failed', 'The backup file could not be read.');
      }
    } catch (error) {
      console.error('Failed to import data:', error);
      toast.error(
        'Restore failed',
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

  const installedModels: string[] = ollamaStatus?.availableModels || [];

  return (
    <div className="pb-20">
      {/* Header */}
      <div className="mb-6 flex justify-between items-center">
        <div>
          <h1 className="text-3xl font-bold mb-1">Settings</h1>
          <p className="text-muted-foreground text-sm">
            Configure your application and AI preferences
          </p>
        </div>
        <div className="flex items-center gap-3">
          {aiDirty && (
            <span className="text-xs text-amber-500 font-medium">Unsaved changes</span>
          )}
          <Button onClick={handleSave} disabled={saving} variant={aiDirty ? 'default' : 'outline'}>
          {saving ? (
            <RefreshCw className="h-4 w-4 mr-2 animate-spin" />
          ) : (
            <Save className="h-4 w-4 mr-2" />
          )}
          Save Changes
        </Button>
        </div>
      </div>

      <Tabs defaultValue="ai" className="max-w-3xl">
        <TabsList className="mb-6 h-9 gap-1 bg-muted/50 p-1 rounded-lg">
          <TabsTrigger value="ai" className="gap-1.5 text-xs">
            <Bot className="h-3.5 w-3.5" />AI &amp; Models
          </TabsTrigger>
          <TabsTrigger value="infra" className="gap-1.5 text-xs">
            <Server className="h-3.5 w-3.5" />Infrastructure
          </TabsTrigger>
          <TabsTrigger value="appearance" className="gap-1.5 text-xs">
            <Palette className="h-3.5 w-3.5" />Display
          </TabsTrigger>
          <TabsTrigger value="integrations" className="gap-1.5 text-xs">
            <Link2 className="h-3.5 w-3.5" />Integrations
          </TabsTrigger>
          <TabsTrigger value="data" className="gap-1.5 text-xs">
            <Database className="h-3.5 w-3.5" />Data
          </TabsTrigger>
          <TabsTrigger value="performance" className="gap-1.5 text-xs">
            <BarChart3 className="h-3.5 w-3.5" />Performance
          </TabsTrigger>
        </TabsList>

        {/* ── APPEARANCE TAB ────────────────────────────────────────────────── */}
        <TabsContent value="appearance" className="space-y-6">
        {/* ── APPEARANCE ─────────────────────────────────────────────────────── */}
        <Card>
          <CardHeader>
            <div className="flex items-center gap-2">
              <Palette className="h-5 w-5 text-primary" />
              <CardTitle>Appearance</CardTitle>
            </div>
            <CardDescription>Customize how the application looks</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="grid gap-2 max-w-xs">
              <Label htmlFor="theme">Theme</Label>
              <Select
                value={themeState}
                onValueChange={(v) => setThemeState(v as 'light' | 'dark' | 'system')}
              >
                <SelectTrigger id="theme">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="system">System default</SelectItem>
                  <SelectItem value="light">Light</SelectItem>
                  <SelectItem value="dark">Dark</SelectItem>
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
                <CardTitle className="text-sm">Connection Status</CardTitle>
              </div>
              <Button variant="ghost" size="sm" className="h-7 text-[11px] gap-1" onClick={refreshInfrastructure}>
                <RefreshCw className="h-3 w-3" />Refresh
              </Button>
            </div>
          </CardHeader>
          <CardContent className="pt-0">
            <div className="grid grid-cols-3 gap-3">
              {/* Local AI */}
              <div className={`flex items-center gap-2 p-2.5 rounded-lg border text-xs ${llamaStatus?.healthy ? 'bg-emerald-500/10 border-emerald-500/30' : llamaStatus === null ? 'bg-amber-500/10 border-amber-500/30' : 'bg-red-500/10 border-red-500/30'}`}>
                <div className={`w-2 h-2 rounded-full shrink-0 ${llamaStatus?.healthy ? 'bg-emerald-500' : llamaStatus === null ? 'bg-amber-500 animate-pulse' : 'bg-red-500'}`} />
                <div className="min-w-0">
                  <p className="font-semibold truncate">Local AI</p>
                  <p className="text-[10px] text-muted-foreground truncate">
                    {llamaStatus === null ? 'Checking…' : llamaStatus.healthy ? 'Online' : 'Offline — check llama-server'}
                  </p>
                </div>
              </div>
              {/* Cloud AI */}
              <div className={`flex items-center gap-2 p-2.5 rounded-lg border text-xs ${modelTestResult === 'ok' ? 'bg-emerald-500/10 border-emerald-500/30' : modelTestResult === 'fail' ? 'bg-red-500/10 border-red-500/30' : 'bg-muted/40 border-border/40'}`}>
                <div className={`w-2 h-2 rounded-full shrink-0 ${modelTestResult === 'ok' ? 'bg-emerald-500' : modelTestResult === 'fail' ? 'bg-red-500' : 'bg-muted-foreground/40'}`} />
                <div className="min-w-0 flex-1">
                  <p className="font-semibold truncate">Cloud AI</p>
                  <p className="text-[10px] text-muted-foreground truncate">
                    {modelTestResult === 'ok' ? 'Responding' : modelTestResult === 'fail' ? 'Not responding' : cloudProvider.toUpperCase()}
                  </p>
                </div>
                <Button variant="ghost" size="sm" className="h-6 w-6 p-0 shrink-0" onClick={testCloudModel} disabled={testingModel} title="Test cloud model">
                  <RefreshCw className={`h-2.5 w-2.5 ${testingModel ? 'animate-spin' : ''}`} />
                </Button>
              </div>
              {/* Embeddings */}
              <div className={`flex items-center gap-2 p-2.5 rounded-lg border text-xs ${ollamaStatus?.healthy ? 'bg-emerald-500/10 border-emerald-500/30' : 'bg-red-500/10 border-red-500/30'}`}>
                <div className={`w-2 h-2 rounded-full shrink-0 ${ollamaStatus?.healthy ? 'bg-emerald-500' : 'bg-red-500'}`} />
                <div className="min-w-0">
                  <p className="font-semibold truncate">Embeddings</p>
                  <p className="text-[10px] text-muted-foreground truncate">
                    {ollamaStatus?.healthy ? 'Ollama online' : 'Ollama offline'}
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
              <CardTitle>AI Models</CardTitle>
            </div>
            <CardDescription>
              Single-brain local stack: one main model for all text intelligence, plus specialist
              vision and embedding models.
            </CardDescription>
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
                      <span className="text-sm font-semibold">{tier.label}</span>
                      {tier.locked && (
                        <Badge variant="secondary" className="text-[10px] py-0 px-1.5">
                          Fixed
                        </Badge>
                      )}
                    </div>
                    <p className="text-xs text-muted-foreground leading-relaxed">{tier.purpose}</p>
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
                <Label>AI Provider</Label>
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
                    const label = newProvider === 'ollama' ? 'local' : newProvider === 'hybrid' ? 'hybrid' : 'cloud';
                    toast.success(`Optimized for ${label} mode`, 'Token limits and Atlas rate caps adjusted. Review below and save to apply.');
                  }}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="ollama">
                      <div className="flex items-center gap-2">
                        <Cpu className="h-4 w-4" />
                        <span>Local — Private (llama.cpp + Ollama)</span>
                      </div>
                    </SelectItem>
                    <SelectItem value="hybrid">
                      <div className="flex items-center gap-2">
                        <Layers className="h-4 w-4" />
                        <span>Hybrid — Local + Cloud</span>
                      </div>
                    </SelectItem>
                    <SelectItem value="openrouter">
                      <div className="flex items-center gap-2">
                        <Server className="h-4 w-4" />
                        <span>Cloud</span>
                      </div>
                    </SelectItem>
                  </SelectContent>
                </Select>
                {aiProvider === 'ollama' && (
                  <p className="text-[11px] text-muted-foreground leading-relaxed mt-1">
                    Text inference (chat, tools, agents) runs on the local llama.cpp server.
                    Vision and embeddings run on Ollama. Both stay fully on this machine — nothing leaves your device.
                  </p>
                )}
                {aiProvider === 'hybrid' && (
                  <p className="text-[11px] text-muted-foreground leading-relaxed mt-1">
                    The local llama.cpp model handles chat &amp; tools. Document analysis routes
                    to the cloud model below. Vision &amp; embeddings (Ollama) always stay local.
                  </p>
                )}
              </div>

              {/* ── Cloud provider selector (shown for openrouter AND hybrid) ──── */}
              {providerUsesCloud(aiProvider) && (
                <div className="grid gap-2 max-w-xs mt-3">
                  <Label>Cloud Provider</Label>
                  <Select
                    value={cloudProvider}
                    onValueChange={(v) => setCloudProvider(v as CloudProvider)}
                  >
                    <SelectTrigger>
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
                      <SelectItem value="openai-compatible">
                        <div className="flex items-center gap-2">
                          <Link2 className="h-4 w-4" />
                          <span>Custom Endpoint (OpenAI-compatible)</span>
                        </div>
                      </SelectItem>
                    </SelectContent>
                  </Select>
                  <p className="text-[11px] text-muted-foreground leading-relaxed mt-1">
                    {cloudProvider === 'openrouter'
                      ? 'Routes through OpenRouter proxy with unified billing.'
                      : cloudProvider === 'gemini'
                        ? 'Direct access to Google Gemini API - requires separate API key.'
                        : 'Any server that speaks the OpenAI /v1/chat/completions API (LM Studio, Groq, vLLM, llama.cpp, LocalAI, Azure OpenAI, etc.).'}
                  </p>
                </div>
              )}

              {/* ── Cloud model config (shown for openrouter AND hybrid) ──── */}
              {providerUsesCloud(aiProvider) && (
                  <div className="grid gap-3 p-3 rounded-lg bg-primary/5 border border-primary/20 max-w-sm">
                    <div>
                      <Label htmlFor="orApiKey" className="text-xs mb-1 block">
                        {cloudProvider === 'gemini'
                          ? 'Google Gemini API Key'
                          : 'OpenRouter API Key'}
                      </Label>
                      <Input
                        id="orApiKey"
                        type="password"
                        value={cloudProvider === 'gemini' ? geminiApiKey : openRouterApiKey}
                        onChange={(e) =>
                          cloudProvider === 'gemini'
                            ? setGeminiApiKey(e.target.value)
                            : setOpenRouterApiKey(e.target.value)
                        }
                        placeholder={cloudProvider === 'gemini' ? 'AIza...' : 'sk-or-v1-...'}
                        className="h-8 text-xs"
                      />
                    </div>
                    <div className="grid gap-1.5">
                      <Label className="text-xs">
                        {aiProvider === 'hybrid' ? 'Heavy / Synthesis Cloud Model' : 'Model'}
                      </Label>
                      {/* One picker for every provider. Fetch lists what the KEY can
                          actually reach: the Gemini list used to be hardcoded and
                          still offered retired 2.5 ids, and OpenRouter's showed free
                          models only, so a user with credit could not pick a paid one. */}
                      <div className="flex items-center gap-2">
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={fetchCloudModels}
                          disabled={fetchingOpenRouterModels}
                          className="h-7 text-[11px]"
                        >
                          <RefreshCw className={`h-3 w-3 mr-1 ${fetchingOpenRouterModels ? 'animate-spin' : ''}`} />
                          {fetchingOpenRouterModels ? 'Loading…' : cloudModelOptions.length > 0 ? 'Refresh list' : 'Fetch available models'}
                        </Button>
                        {cloudModelOptions.length > 0 && (
                          <span className="text-[10px] text-muted-foreground">
                            {cloudModelOptions.length} available
                          </span>
                        )}
                      </div>

                      {cloudModelOptions.length > 0 && (
                        <>
                          <Input
                            value={modelSearch}
                            onChange={(e) => setModelSearch(e.target.value)}
                            placeholder="Filter models…"
                            className="h-7 text-[11px]"
                          />
                          <Select value={currentCloudModel} onValueChange={setCurrentCloudModel}>
                            <SelectTrigger className="h-8 text-xs">
                              <SelectValue placeholder="Select model" />
                            </SelectTrigger>
                            <SelectContent className="max-h-72">
                              {visibleCloudModels.map((m) => (
                                <SelectItem key={m.id} value={m.id} className="text-xs">
                                  <span className="font-mono">{m.id}</span>
                                  {m.free ? (
                                    <span className="ml-2 text-[10px] text-amber-600">free · rate-limited</span>
                                  ) : m.promptPerM != null ? (
                                    <span className="ml-2 text-[10px] text-muted-foreground">
                                      ${m.promptPerM.toFixed(2)}/M in
                                    </span>
                                  ) : null}
                                </SelectItem>
                              ))}
                              {visibleCloudModels.length === 0 && (
                                <div className="px-2 py-1.5 text-[11px] text-muted-foreground">
                                  Nothing matches “{modelSearch}”.
                                </div>
                              )}
                            </SelectContent>
                          </Select>
                        </>
                      )}

                      {/* Always available, list or no list — paste any id and test it. */}
                      <Input
                        value={currentCloudModel}
                        onChange={(e) => setCurrentCloudModel(e.target.value)}
                        placeholder={
                          cloudProvider === 'gemini'
                            ? 'or type a model id, e.g. gemini-3.1-flash-lite'
                            : 'or type a model id, e.g. google/gemini-3.1-flash-lite'
                        }
                        className="h-7 text-[11px] font-mono"
                      />

                    </div>
                    {/* ── Model test button ── */}
                    <div className="flex items-center gap-2 pt-1">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={testCloudModel}
                        disabled={testingModel}
                        className="h-7 text-[11px] w-fit"
                      >
                        <RefreshCw className={`h-3 w-3 mr-1 ${testingModel ? 'animate-spin' : ''}`} />
                        {testingModel ? 'Testing...' : 'Test Model'}
                      </Button>
                      {modelTestResult === 'ok' && (
                        <span className="text-[11px] text-green-600 font-medium flex items-center gap-1">
                          ✓ Model responding
                        </span>
                      )}
                      {modelTestResult === 'fail' && (
                        <span className="text-[11px] text-destructive font-medium flex items-center gap-1">
                          ✗ Not responding
                        </span>
                      )}
                    </div>
                    {/* The actual reason. Without this the user is told to check
                        a key that was never the problem. */}
                    {modelTestResult === 'fail' && modelTestDetail && (
                      <p className="mt-1.5 text-[11px] leading-relaxed text-muted-foreground">
                        {modelTestDetail}
                      </p>
                    )}
                    {isFreeOpenRouterModel(openRouterModel) && (
                      <p className="mt-1.5 text-[11px] leading-relaxed text-amber-600">
                        Free model selected. OpenRouter caps <code>:free</code> models per minute and
                        per day regardless of your credit balance, and one Atlas turn can make several
                        calls. If you hit rate limits, switch to a paid model — your credit covers it.
                      </p>
                    )}
                  </div>
                )}

              {/* ── Custom OpenAI-compatible endpoint config ──── */}
              {cloudProvider === 'openai-compatible' && (
                <div className="grid gap-3 p-3 rounded-lg bg-primary/5 border border-primary/20 max-w-sm">
                  <div className="grid gap-1.5">
                    <Label htmlFor="customEndpointUrl" className="text-xs">
                      Endpoint URL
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
                      Base URL ending in <code>/v1</code>. LM Studio: <code>http://localhost:1234/v1</code> · Groq: <code>https://api.groq.com/openai/v1</code>
                    </p>
                  </div>
                  <div className="grid gap-1.5">
                    <Label htmlFor="customEndpointApiKey" className="text-xs">
                      API Key
                    </Label>
                    <Input
                      id="customEndpointApiKey"
                      type="password"
                      value={customEndpointApiKey}
                      onChange={(e) => setCustomEndpointApiKey(e.target.value)}
                      placeholder="sk-... (leave blank for local servers)"
                      className="h-8 text-xs font-mono"
                    />
                  </div>
                  <div className="grid gap-1.5">
                    <Label htmlFor="customEndpointModel" className="text-xs">
                      Model Name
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
                      Model ID to send in the request body (e.g. <code>gpt-4o</code>, <code>llama-3-8b</code>, <code>phi-4</code>).
                    </p>
                  </div>
                  {/* ── Model test button ── */}
                  <div className="flex items-center gap-2 pt-1">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={testCloudModel}
                      disabled={testingModel}
                      className="h-7 text-[11px] w-fit"
                    >
                      <RefreshCw className={`h-3 w-3 mr-1 ${testingModel ? 'animate-spin' : ''}`} />
                      {testingModel ? 'Testing...' : 'Test Endpoint'}
                    </Button>
                    {modelTestResult === 'ok' && (
                      <span className="text-[11px] text-green-600 font-medium flex items-center gap-1">
                        ✓ Endpoint responding
                      </span>
                    )}
                    {modelTestResult === 'fail' && (
                      <span className="text-[11px] text-destructive font-medium flex items-center gap-1">
                        ✗ Not responding — check URL / key / model
                      </span>
                    )}
                  </div>
                </div>
              )}
            </div>
          </CardContent>
        </Card>

        {/* ── PERFORMANCE ────────────────────────────────────────────────────── */}
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Zap className="h-5 w-5 text-primary" />
                <CardTitle>Performance</CardTitle>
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
                {aiProvider === 'ollama' ? '💻 local mode' : aiProvider === 'hybrid' ? '⚡ hybrid mode' : '☁️ cloud mode'}
              </Badge>
            </div>
            <CardDescription>
              Token output limits auto-adjusted for your AI provider. Change provider above to reconfigure, or tune manually.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {/* ── Local Context Budget (shown when using Ollama) ───────────────── */}
            {(aiProvider === 'ollama' || aiProvider === 'hybrid') && (
              <div className="mb-6 p-3 rounded-lg bg-primary/5 border border-primary/20">
                <div className="flex items-center justify-between mb-2">
                  <Label className="text-sm">Local Context Budget</Label>
                  <Badge variant="outline" className="text-xs">
                    {aiDraft.localContextChars || DEFAULT_LOCAL_CONTEXT_CHARS} chars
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
                  Total prompt budget for the local model. About{' '}
                  {formatDateTime(LOCAL_DIRECTIVE_RESERVE_CHARS)} chars of this is the standing Atlas
                  directive and tool list; the rest is conversation, retrieved
                  documents and your message. Higher = more context, slower first token.
                </p>
              </div>
            )}

            {/* ── Local Thinking (llama.cpp only) ─────────────────────────────── */}
            {(aiProvider === 'ollama' || aiProvider === 'hybrid') && (
              <div className="mb-6 flex items-start justify-between gap-4 p-3 rounded-lg bg-primary/5 border border-primary/20">
                <div className="min-w-0">
                  <Label className="text-sm">Local extended thinking</Label>
                  <p className="text-[10px] text-muted-foreground mt-1 leading-relaxed">
                    Lets the local model reason in a hidden <code>&lt;think&gt;</code> block before it
                    answers. Measurably better on multi-step and date/number questions — in testing it
                    fixed an overdue-days calculation the fast path got wrong. The cost is real: the
                    reasoning is generated at ~9 tok/s before the first visible word, so a hard
                    question takes about a minute instead of a few seconds. The block is capped so it
                    cannot run away. Chat only — tools, agents and the Atlas loop always stay
                    non-thinking. Applies from your next message once you hit Save - no restart needed.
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
                label="Chat max output (tokens)"
                description="Foreground model — max tokens for standard chat responses."
                value={aiDraft.chatNumPredict}
                min={128}
                max={4096}
                step={128}
                onChange={(v) => patchAiDraft({ chatNumPredict: v })}
                defaultValue={AI_SETTINGS_DEFAULTS.chatNumPredict}
              />
              <NumericField
                label="Deep analysis max output (tokens)"
                description="Main / cloud model — doc synthesis, Notebook Q&A, and complex analysis."
                value={aiDraft.deepNumPredict}
                min={256}
                max={8192}
                step={128}
                onChange={(v) => patchAiDraft({ deepNumPredict: v })}
                defaultValue={AI_SETTINGS_DEFAULTS.deepNumPredict}
              />
              <NumericField
                label="Tool max output (tokens)"
                description="Foreground model — tool routing and structured output generation."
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
            <CardTitle className="text-sm">AI Trust Level</CardTitle>
            <CardDescription>
              Control what actions Atlas can take without asking for confirmation.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-3 gap-3">
              {[
                {
                  value: 'sandbox' as const,
                  label: '🔒 Sandbox',
                  desc: 'Read-only. Atlas can search and list data but cannot create, update, or delete anything.',
                  color: 'border-amber-500/50 bg-amber-500/5',
                },
                {
                  value: 'supervised' as const,
                  label: '👁️ Supervised',
                  desc: 'Atlas can create and update freely. Deletes require your confirmation.',
                  color: 'border-blue-500/50 bg-blue-500/5',
                },
                {
                  value: 'autonomous' as const,
                  label: '🚀 Autonomous',
                  desc: 'Atlas can do anything including deletes, without confirmation. Use with caution.',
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
            <CardTitle className="text-sm">Proactive Monitoring</CardTitle>
            <CardDescription>
              Background checks for overdue tasks, upcoming deadlines, and stale projects.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="flex items-center justify-between">
              <div>
                <div className="text-sm font-medium">Morning Brief</div>
                <div className="text-xs text-muted-foreground">
                  Show a workspace summary on the Dashboard when the app starts.
                </div>
              </div>
              <button
                onClick={() => patchAiDraft({ morningBriefEnabled: !aiDraft.morningBriefEnabled })}
                className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors ${
                  aiDraft.morningBriefEnabled ? 'bg-primary' : 'bg-muted'
                }`}
              >
                <span
                  className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                    aiDraft.morningBriefEnabled ? 'translate-x-4' : 'translate-x-0.5'
                  }`}
                />
              </button>
            </div>
            <div className="flex items-center justify-between mt-3">
              <div>
                <div className="text-sm font-medium">AI-Enhanced Brief</div>
                <div className="text-xs text-muted-foreground">
                  Add an AI-synthesized paragraph with prioritized insights and recommendations.
                  Adds ~5-8s to Dashboard load.
                </div>
              </div>
              <button
                onClick={() =>
                  patchAiDraft({ morningBriefAiSynthesis: !aiDraft.morningBriefAiSynthesis })
                }
                className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors ${
                  aiDraft.morningBriefAiSynthesis ? 'bg-primary' : 'bg-muted'
                }`}
              >
                <span
                  className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                    aiDraft.morningBriefAiSynthesis ? 'translate-x-4' : 'translate-x-0.5'
                  }`}
                />
              </button>
            </div>
          </CardContent>
        </Card>

        {/* ── AUTONOMOUS AGENT (Atlas Mode) ────────────────────────────────── */}
        <Card>
          <CardHeader>
            <CardTitle className="text-sm">Autonomous Agent</CardTitle>
            <CardDescription>
              Atlas Mode: Atlas observes your projects and takes proactive actions
              like creating tasks, updating briefs, and surfacing insights — without manual prompting.
              Runs live by default — this is Atlas acting as your project manager while the app is open.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="flex items-center justify-between">
              <div>
                <div className="text-sm font-medium">Enable Autonomous Agent</div>
                <div className="text-xs text-muted-foreground">
                  Allow the agent to observe and act on your projects autonomously. Safe by default —
                  no deletes, rate-limited, auto-pauses when you&rsquo;re chatting.
                </div>
              </div>
              <button
                onClick={() => patchAiDraft({ autonomousAgentEnabled: !aiDraft.autonomousAgentEnabled })}
                className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors ${
                  aiDraft.autonomousAgentEnabled ? 'bg-primary' : 'bg-muted'
                }`}
              >
                <span
                  className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                    aiDraft.autonomousAgentEnabled ? 'translate-x-4' : 'translate-x-0.5'
                  }`}
                />
              </button>
            </div>
            {/* Inbox watcher — the one inbound sense. On by default (v3.38.0):
                a PM who does not read the mail is not doing the job. Still a
                real toggle — turning it off here stays off. */}
            <div className="flex items-center justify-between mt-5 pt-4 border-t">
              <div className="pr-4">
                <div className="text-sm font-medium">Watch Outlook inbox</div>
                <div className="text-xs text-muted-foreground">
                  Check for new mail that mentions a live project, and let Atlas decide what it
                  means. Read-only &mdash; never sends, moves or marks anything read. Needs
                  <span className="font-medium"> classic Outlook</span>; the new Outlook has no
                  interface for this.
                </div>
              </div>
              <button
                onClick={() => patchAiDraft({ inboxWatchEnabled: !aiDraft.inboxWatchEnabled })}
                className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                  aiDraft.inboxWatchEnabled ? 'bg-primary' : 'bg-muted'
                }`}
              >
                <span
                  className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                    aiDraft.inboxWatchEnabled ? 'translate-x-4' : 'translate-x-0.5'
                  }`}
                />
              </button>
            </div>
            {aiDraft.inboxWatchEnabled && (
              <>
                <div className="flex items-center justify-between mt-3">
                  <div className="text-xs text-muted-foreground">
                    Check every
                    <span className="ml-1 font-medium text-foreground">
                      {aiDraft.inboxWatchMinutes ?? 30} min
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
                    aria-label="Inbox check interval in minutes"
                  />
                </div>
                {/* Checking and acting are separate budgets, and conflating them
                    is the obvious reading of two numbers sitting next to each
                    other. Say it plainly rather than leaving it to be inferred. */}
                <p className="text-[11px] text-muted-foreground leading-snug mt-2">
                  Checking costs nothing &mdash; no AI call, no writes &mdash; so it does{' '}
                  <span className="font-medium text-foreground">not</span> use up the action
                  limits below. Those cap what Atlas may <em>change</em>: at{' '}
                  {aiDraft.autonomousActionsPerHour} per hour it writes at most once every{' '}
                  {Math.round(60 / Math.max(1, aiDraft.autonomousActionsPerHour))} minutes. One
                  check can therefore find several things and act on them over the following
                  hours.
                </p>
              </>
            )}
            {/* Calendar watcher — the forward-looking half of the inbound
                sense. On by default (v3.38.0), same reasoning as the inbox
                watcher above. */}
            <div className="flex items-center justify-between mt-5 pt-4 border-t">
              <div className="pr-4">
                <div className="text-sm font-medium">Watch Outlook calendar</div>
                <div className="text-xs text-muted-foreground">
                  Check for upcoming meetings that mention a live project, and let Atlas add them
                  to Dagatal. Read-only &mdash; never creates, moves or responds to anything in
                  Outlook. Needs
                  <span className="font-medium"> classic Outlook</span>, same as the inbox check.
                </div>
              </div>
              <button
                onClick={() => patchAiDraft({ calendarWatchEnabled: !aiDraft.calendarWatchEnabled })}
                className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                  aiDraft.calendarWatchEnabled ? 'bg-primary' : 'bg-muted'
                }`}
              >
                <span
                  className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                    aiDraft.calendarWatchEnabled ? 'translate-x-4' : 'translate-x-0.5'
                  }`}
                />
              </button>
            </div>
            {aiDraft.calendarWatchEnabled && (
              <div className="flex items-center justify-between mt-3">
                <div className="text-xs text-muted-foreground">
                  Check every
                  <span className="ml-1 font-medium text-foreground">
                    {aiDraft.calendarWatchMinutes ?? 60} min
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
                  aria-label="Calendar check interval in minutes"
                />
              </div>
            )}

            <div className="flex items-center gap-2 mt-4 mb-1">
              <p className="text-[11px] text-muted-foreground">
                Rate limits auto-configured for{' '}
                <span className={
                  (aiDraft.autonomousAgentEngine || 'local') === 'local'
                    ? 'text-green-400'
                    : 'text-blue-400'
                }>
                  {(aiDraft.autonomousAgentEngine || 'local') === 'local' ? 'local loop (free — generous limits)' : 'cloud loop (paid — conservative limits)'}
                </span>
                . Change loop engine below to reconfigure.
              </p>
            </div>
            <div className="grid grid-cols-2 gap-x-6 gap-y-4">
              <NumericField
                label="Actions per hour"
                description="Max autonomous actions per hour (1-10)."
                value={aiDraft.autonomousActionsPerHour}
                min={1}
                max={10}
                step={1}
                onChange={(v) => patchAiDraft({ autonomousActionsPerHour: v })}
                defaultValue={AI_SETTINGS_DEFAULTS.autonomousActionsPerHour}
              />
              <NumericField
                label="Actions per day"
                description="Max autonomous actions per day (10-100)."
                value={aiDraft.autonomousActionsPerDay}
                min={10}
                max={100}
                step={5}
                onChange={(v) => patchAiDraft({ autonomousActionsPerDay: v })}
                defaultValue={AI_SETTINGS_DEFAULTS.autonomousActionsPerDay}
              />
              <NumericField
                label="Auto-resume delay (min)"
                description="Minutes of inactivity before agent resumes after auto-pause (1-10). Default: 2"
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
              <div className="text-sm font-medium mb-1">Background loop engine</div>
              <div className="text-xs text-muted-foreground mb-3">
                Which model runs the frequent Atlas observe→plan loop. On <strong>Local</strong> it is a
                hybrid: routine low-urgency cycles run free on-device, and only high-urgency cycles escalate
                to your cloud provider — cloud-quality judgment &amp; alerts exactly when stakes are real,
                zero cloud cost the rest of the time. Interactive chat &amp; notebook analysis always use
                your configured cloud provider.
              </div>
              <div className="grid grid-cols-3 gap-3">
                {[
                  {
                    value: 'local' as const,
                    label: '💻 Local (hybrid)',
                    desc: `Recommended. Routine cycles run free on local ; high-urgency cycles escalate to cloud for better judgment + a reliable alert. Content actions stay approval-gated.`,
                    color: 'border-green-500/50 bg-green-500/5',
                  },
                  {
                    value: 'cloud' as const,
                    label: '☁️ Cloud',
                    desc: 'Runs on your configured cloud provider. Best prose quality but uses quota every cycle. Falls back to local on failure.',
                    color: 'border-blue-500/50 bg-blue-500/5',
                  },
                  {
                    value: 'inherit' as const,
                    label: '🔗 Follow chat',
                    desc: 'Legacy: the loop uses cloud whenever chat does. Will consume cloud quota in cloud mode.',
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
                    label="Cloud escalation threshold (urgency)"
                    description="A loop cycle escalates to your cloud provider when its urgency score reaches this value. Lower = more eager to use cloud (more proactive, more quota); higher = stingier. 99 ≈ pure local. Needs a cloud provider configured. Default 10 (the high-urgency band that also unlocks 2 actions/cycle)."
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
              <div className="text-sm font-medium mb-1">Your presence</div>
              <div className="text-xs text-muted-foreground mb-3">
                Whether Atlas talks to you in this chat window, with a Windows notification, or
                over Telegram. <strong>Auto</strong> derives it from window focus and recent
                activity. Forcing <strong>Away</strong> reverts to Auto the next time you move the
                mouse or type, so it cannot stay stuck away after one meeting.
              </div>
              <div className="grid grid-cols-3 gap-3">
                {[
                  {
                    value: 'auto' as const,
                    label: '🧭 Auto',
                    desc: 'Derived from window focus + activity. Recommended.',
                    color: 'border-green-500/50 bg-green-500/5',
                  },
                  {
                    value: 'atDesk' as const,
                    label: '🖥️ At desk',
                    desc: 'Always chat-only — no Telegram, no OS toast.',
                    color: 'border-blue-500/50 bg-blue-500/5',
                  },
                  {
                    value: 'away' as const,
                    label: '🚪 Away',
                    desc: 'Telegram only, no on-screen popups. Reverts to Auto on activity.',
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
              <CardTitle>Conversation Memory</CardTitle>
            </div>
            <CardDescription>
              When a conversation grows long, older messages are compressed into a structured memory
              note by the foreground model (Qwen3.5 4B) — covering working context, decisions, and
              open items.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-2 gap-x-6 gap-y-4">
              <NumericField
                label="Compress after (messages)"
                description="Total messages before compression triggers. Default 8 (4 turns) — keeps context lean for CPU inference."
                value={aiDraft.compressionThreshold}
                min={6}
                max={50}
                step={2}
                onChange={(v) => patchAiDraft({ compressionThreshold: v })}
                defaultValue={AI_SETTINGS_DEFAULTS.compressionThreshold}
              />
              <NumericField
                label="Keep recent (messages)"
                description="Most recent messages kept verbatim after compression. Default 4 — preserves the last 2 turns for continuity."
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
              Summary is injected as a system note and persisted across sessions.
            </p>
          </CardContent>
        </Card>

        {/* ── BACKGROUND AGENTS ──────────────────────────────────────────────── */}
        <Card>
          <CardHeader>
            <div className="flex items-center gap-2">
              <Brain className="h-5 w-5 text-primary" />
              <CardTitle>Background Agents</CardTitle>
            </div>
            <CardDescription>
              Background agents analyse project events when you are idle — risk detection, stalled
              task alerts, etc. They never run while you are actively chatting.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm font-medium">Enable background agents</p>
                <p className="text-xs text-muted-foreground mt-0.5">
                  When disabled, no background LLM jobs run — zero CPU during idle.
                </p>
              </div>
              <Switch
                checked={aiDraft.backgroundAgentsEnabled}
                onCheckedChange={(v) => patchAiDraft({ backgroundAgentsEnabled: v })}
              />
            </div>

            {aiDraft.backgroundAgentsEnabled && (
              <div className="max-w-xs">
                <NumericField
                  label="Idle threshold (minutes)"
                  description="Minutes without a user request before background agents may run."
                  value={aiDraft.idleThresholdMinutes}
                  min={1}
                  max={30}
                  step={1}
                  onChange={(v) => patchAiDraft({ idleThresholdMinutes: v })}
                  defaultValue={AI_SETTINGS_DEFAULTS.idleThresholdMinutes}
                />
              </div>
            )}

            <div className="flex justify-end">
              <Button variant="ghost" size="sm" className="text-xs" onClick={handleResetAiSettings}>
                Reset AI settings to defaults
              </Button>
            </div>
          </CardContent>
        </Card>

        {/* ── AI PERFORMANCE ─────────────────────────────────────────────────── */}
        <Card>
          <CardHeader>
            <div className="flex items-center gap-2">
              <Zap className="h-5 w-5 text-primary" />
              <CardTitle>AI Performance</CardTitle>
            </div>
            <CardDescription>
              Last 7 days — all AI requests across cloud and local modes.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {telemetryStats ? (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {[
                  {
                    label: 'Requests (7d)',
                    value: formatNumber(telemetryStats.totalRequests),
                  },
                  {
                    label: 'Avg response',
                    value:
                      telemetryStats.avgTtfMs != null
                        ? `${(telemetryStats.avgTtfMs / 1000).toFixed(1)}s`
                        : '—',
                  },
                  {
                    label: 'Errors',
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
                No telemetry data yet — stats appear after the first AI request.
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
                <CardTitle>llama-server (Main AI)</CardTitle>
              </div>
            </div>
            <CardDescription>
              Primary inference engine — handles all local text AI (chat, tools, analysis).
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
                  <p className="text-sm font-medium">llama-server process</p>
                  <p className="text-xs text-muted-foreground">
                    http://127.0.0.1:{llamaStatus?.port ?? 8080}
                  </p>
                </div>
              </div>
              <Badge variant={llamaStatus?.healthy ? 'default' : llamaStatus === null ? 'secondary' : 'destructive'}>
                {llamaStatus === null ? 'Checking…' : llamaStatus.healthy ? 'Online' : 'Offline'}
              </Badge>
            </div>

            {llamaStatus && (
              <div className="grid gap-2">
                <p className="text-xs font-medium text-muted-foreground uppercase tracking-wider">
                  Loaded model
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
                      llama-server is not responding on port {llamaStatus.port}. The app starts it
                      automatically on launch — check that the model file exists at the path above.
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
                <CardTitle>Ollama Status</CardTitle>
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
                  Refresh
                </Button>
                <Button variant="ghost" size="sm" onClick={handleShowLogs}>
                  <FileText className="h-3.5 w-3.5 mr-1.5" />
                  Logs
                </Button>
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex items-center justify-between p-3 rounded-lg bg-muted/40 border">
              <div className="flex items-center gap-2">
                <Cpu className="h-4 w-4 text-muted-foreground" />
                <div>
                  <p className="text-sm font-medium">Local Ollama server</p>
                  <p className="text-xs text-muted-foreground">http://localhost:11434</p>
                </div>
              </div>
              <Badge variant={ollamaStatus?.healthy ? 'default' : 'destructive'}>
                {ollamaStatus?.healthy ? 'Online' : 'Offline'}
              </Badge>
            </div>

            {/* Debug info - show last error */}
            {ollamaStatus === null && (
              <div className="mt-2 p-2 rounded bg-red-500/10 border border-red-500/20">
                <p className="text-xs text-red-400 font-mono">
                  ❌ Cannot connect to Ollama at http://127.0.0.1:11434
                </p>
                <p className="text-xs text-muted-foreground mt-1">
                  Make sure Ollama is running and accessible.
                </p>
              </div>
            )}

            <div>
              <p className="text-xs font-medium text-muted-foreground mb-2 uppercase tracking-wider">
                Installed models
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
                    No models found — make sure Ollama is running.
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
                      System Recommendations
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
            <CardTitle>Automatic backups</CardTitle>
            <CardDescription>
              Written on a schedule to a folder you choose, with photos and
              documents alongside. The five most recent are kept.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex items-center justify-between p-3 rounded-lg bg-muted/50">
              <div>
                <p className="text-sm font-medium">Back up automatically</p>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Checked every 30 minutes. A missed window runs at the next
                  opportunity, so a laptop that was closed still gets its backup.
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
                    <p className="text-sm font-medium">How often</p>
                  </div>
                  <Select
                    value={backupFrequency}
                    onValueChange={setBackupFrequency}
                  >
                    <SelectTrigger className="w-36"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="daily">Daily</SelectItem>
                      <SelectItem value="weekly">Weekly</SelectItem>
                      <SelectItem value="monthly">Monthly</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="flex items-center justify-between p-3 rounded-lg bg-muted/50">
                  <div className="min-w-0 mr-3">
                    <p className="text-sm font-medium">Where</p>
                    <p className="text-xs text-muted-foreground mt-0.5 truncate">
                      {backupLocation || 'App data folder (backups)'}
                    </p>
                  </div>
                  <Button variant="outline" size="sm" onClick={handlePickBackupFolder}>
                    Choose…
                  </Button>
                </div>
              </>
            )}

            <div className="flex items-center justify-between p-3 rounded-lg bg-muted/50">
              <div className="min-w-0 mr-3">
                <p className="text-sm font-medium">Last backup</p>
                <p className="text-xs text-muted-foreground mt-0.5 truncate">
                  {backupStatus.lastRunAt
                    ? `${formatDateTime(backupStatus.lastRunAt)} — ${backupStatus.lastPath ?? ''}`
                    : 'Never'}
                </p>
                {backupStatus.lastError && (
                  <p className="text-xs text-destructive mt-1">
                    Last attempt failed: {backupStatus.lastError}
                  </p>
                )}
              </div>
              <Button variant="outline" size="sm" onClick={handleBackupNow} disabled={runningBackup}>
                {runningBackup ? 'Working…' : 'Back up now'}
              </Button>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Data Management</CardTitle>
            <CardDescription>Back up and restore the whole database</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex items-center justify-between p-3 rounded-lg bg-muted/50">
              <div>
                <p className="text-sm font-medium">Back up everything</p>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Every project, register and setting — RFIs, change orders, risks,
                  transmittals, submittals, procurement, coordination, contacts,
                  meetings, finance and hours — as a single JSON file.
                  <span className="block mt-1 text-muted-foreground">
                    Site photos and documents are written to a folder beside the file
                    (<code>…-files</code>). Keep the two together — the restore looks
                    for it there.
                  </span>
                </p>
              </div>
              <Button variant="outline" size="sm" onClick={handleExportData}>
                <Download className="h-4 w-4 mr-2" />
                Export
              </Button>
            </div>
            <div className="flex items-center justify-between p-3 rounded-lg bg-muted/50">
              <div>
                <p className="text-sm font-medium">Restore from backup</p>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Adds anything missing and never overwrites existing records, so it
                  is safe against a live database and safe to run twice.
                  <span className="block mt-1 text-amber-600 dark:text-amber-500">
                    Your settings ARE replaced — theme, language, AI provider, models
                    and keys come from the backup. A fresh install seeds a default
                    settings row, so anything else would silently leave you
                    unconfigured after a restore.
                  </span>
                </p>
              </div>
              <Button variant="outline" size="sm" onClick={handleImportData}>
                <Upload className="h-4 w-4 mr-2" />
                Import
              </Button>
            </div>

            {/* The durable record. Everything below was previously visible only
                in a toast that vanished before it could be read. */}
            {backupStatus.lastExport && (
              <div className="p-3 rounded-lg border border-border">
                <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
                  Last backup taken
                </p>
                <p className="text-sm mt-1">
                  {formatDateTime(backupStatus.lastExport.at)} —{' '}
                  {formatNumber(backupStatus.lastExport.rowCount)} rows across{' '}
                  {backupStatus.lastExport.tableCount} tables
                  {backupStatus.lastExport.fileCount > 0 &&
                    `, ${formatNumber(backupStatus.lastExport.fileCount)} file(s)`}
                </p>
                <p className="text-xs text-muted-foreground mt-0.5 break-all">
                  {backupStatus.lastExport.path}
                </p>
                {backupStatus.lastExport.fileErrors?.length > 0 && (
                  <p className="text-xs text-destructive mt-1">
                    {backupStatus.lastExport.fileErrors.length} file(s) could not be copied:{' '}
                    {backupStatus.lastExport.fileErrors[0]}
                  </p>
                )}
              </div>
            )}

            {backupStatus.lastRestore && (
              <div className="p-3 rounded-lg border border-border">
                <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
                  Last restore
                </p>
                <p className="text-sm mt-1">
                  {formatDateTime(backupStatus.lastRestore.at)} —{' '}
                  {formatNumber(backupStatus.lastRestore.imported)} rows restored
                  {backupStatus.lastRestore.skipped > 0 &&
                    `, ${formatNumber(backupStatus.lastRestore.skipped)} already present`}
                  {backupStatus.lastRestore.fileCount > 0 &&
                    `, ${formatNumber(backupStatus.lastRestore.fileCount)} file(s)`}
                </p>
                <p className="text-xs text-muted-foreground mt-0.5 break-all">
                  {backupStatus.lastRestore.path}
                </p>

                {/* Anything that went wrong stays on screen until the next
                    restore replaces it. A rejection is data that did not come
                    back, and it must not scroll past in five seconds. */}
                {backupStatus.lastRestore.failed > 0 && (
                  <p className="text-xs text-destructive mt-1">
                    {formatNumber(backupStatus.lastRestore.failed)} row(s) REJECTED —{' '}
                    {backupStatus.lastRestore.failures?.[0] ?? 'see the app log'}
                  </p>
                )}
                {backupStatus.lastRestore.unknownTables?.length > 0 && (
                  <p className="text-xs text-destructive mt-1">
                    This build has no schema for:{' '}
                    {backupStatus.lastRestore.unknownTables.join(', ')} — update the app and
                    import again.
                  </p>
                )}
                {backupStatus.lastRestore.fileErrors?.length > 0 && (
                  <p className="text-xs text-destructive mt-1">
                    {backupStatus.lastRestore.fileErrors[0]}
                  </p>
                )}
                {backupStatus.lastRestore.failed === 0 &&
                  !backupStatus.lastRestore.unknownTables?.length &&
                  !backupStatus.lastRestore.fileErrors?.length && (
                    <p className="text-xs text-green-600 dark:text-green-500 mt-1">
                      Nothing rejected, nothing unknown — the backup restored completely.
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
              <CardTitle>Integrations</CardTitle>
            </div>
            <CardDescription>
              ZeroClaw webhook gateway, Telegram bot, and allowlist configuration.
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
                  OpenAI-Compatible API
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
                      ? '— checking…'
                      : apiServerOnline
                        ? '— Online'
                        : '— Offline (port 9001 unavailable)'}
                  </span>
                </p>
                <p className="text-[11px] text-muted-foreground truncate">
                  <code className="bg-muted px-0.5 rounded">
                    http://127.0.0.1:9001/v1/chat/completions
                  </code>{' '}
                  — ZeroClaw connects here
                </p>
                <p className="text-[11px] text-muted-foreground mt-0.5">
                  ZeroClaw config:{' '}
                  <code className="bg-muted px-0.5 rounded">~\.zeroclaw\config.toml</code>
                  {' → '}
                  <code className="bg-muted px-0.5 rounded">
                    base_url = &quot;http://127.0.0.1:9001/v1&quot;
                  </code>
                </p>
              </div>
            </div>

            {/* Telegram Bot section */}
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm font-medium flex items-center gap-1.5">
                    <SendHorizonal className="h-3.5 w-3.5 text-primary" />
                    Telegram Bot
                  </p>
                  <p className="text-[11px] text-muted-foreground mt-0.5">
                    Create tasks, notes and events by messaging your bot on Telegram.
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
                  {telegramBotStatus.running ? telegramBotStatus.username || 'Online' : 'Offline'}
                </Badge>
              </div>

              {telegramBotStatus.running ? (
                <div className="flex items-center justify-between p-3 rounded-lg bg-emerald-500/8 border border-emerald-500/20">
                  <p className="text-xs text-emerald-700 dark:text-emerald-400">
                    Bot is running as <strong>{telegramBotStatus.username}</strong>. Messages are
                    being processed.
                  </p>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={handleTelegramDisconnect}
                    className="h-7 text-xs ml-4 shrink-0 text-destructive border-destructive/30 hover:bg-destructive/10"
                  >
                    Disconnect
                  </Button>
                </div>
              ) : (
                <div className="space-y-2">
                  <Label htmlFor="telegram-token" className="text-xs">
                    Bot Token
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
                      {telegramTesting ? <RefreshCw className="h-3 w-3 animate-spin" /> : 'Test'}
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
                      Connect
                    </Button>
                  </div>
                  <p className="text-[11px] text-muted-foreground leading-snug">
                    Create a bot via <strong>@BotFather</strong> on Telegram, copy the token, and
                    click Connect. The bot starts automatically on next launch.
                  </p>
                </div>
              )}
            </div>

            {/* Allowed senders (inbound access control) */}
            <div className="space-y-2 border-t pt-4">
              <Label htmlFor="telegram-allowlist" className="text-xs font-medium">
                Allowed senders
              </Label>
              <Textarea
                id="telegram-allowlist"
                className="text-xs font-mono min-h-[72px] resize-none"
                placeholder={'@username\n@another_user\n123456789'}
                value={telegramAllowlist}
                onChange={(e) => setTelegramAllowlist(e.target.value)}
              />
              <p className="text-[11px] text-muted-foreground leading-snug">
                Controls <strong>who may message this bot</strong> — one Telegram @username or
                numeric chat ID per line. This is an <strong>incoming</strong> access filter only;
                it does not by itself let Atlas send you alerts (see delivery below). Leave empty to
                allow all senders — recommended only for private bots.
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
                  {savingAllowlist ? 'Saving…' : 'Save Allowlist'}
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
                    return { label: "Bot — can't receive alerts", tone: 'muted' };
                  }
                  const matches =
                    reachable &&
                    ((isAt && !!telegramPushTarget!.username &&
                      telegramPushTarget!.username.toLowerCase() === name) ||
                      (!isAt && String(telegramPushTarget!.chatId) === entry));
                  if (matches) return { label: 'Receives Atlas alerts', tone: 'ok' };
                  return { label: 'Can message the bot', tone: 'muted' };
                };

                return (
                  <div className="mt-3 rounded-lg border border-border/60 bg-muted/30 p-3 space-y-2">
                    <div className="flex items-center justify-between">
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                        Alert delivery
                      </p>
                      <button
                        type="button"
                        className="text-muted-foreground/60 hover:text-foreground transition-colors"
                        title="Re-check delivery status"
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
                          Atlas can send alerts to {targetUser ? <strong>{targetUser}</strong> : 'your chat'}.
                        </span>
                      </div>
                    ) : (
                      <div className="flex items-start gap-2 text-xs text-amber-700 dark:text-amber-400">
                        <AlertCircle className="h-3.5 w-3.5 mt-0.5 shrink-0" />
                        <span>
                          Atlas can&rsquo;t send alerts yet. Open Telegram and send your bot any message
                          — you only need to do this once, and it&rsquo;s remembered across restarts.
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
                      Telegram only lets a bot message someone who has messaged it first, so alerts go
                      to whoever last messaged the bot. Other bots (names ending in “bot”) can&rsquo;t receive alerts.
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
              <DialogTitle className="text-base">Application Logs</DialogTitle>
              <div className="flex items-center gap-2">
                {/* Level filter */}
                <select
                  className="h-7 rounded border border-border bg-background text-[11px] px-2 font-mono"
                  value={logLevelFilter}
                  onChange={(e) => setLogLevelFilter(e.target.value as LogLevel | 'all')}
                >
                  <option value="all">All levels</option>
                  <option value="error">Errors only</option>
                  <option value="warn">Warn+</option>
                  <option value="info">Info+</option>
                  <option value="debug">Debug</option>
                </select>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-7 text-xs gap-1.5"
                  onClick={clearInAppLogs}
                >
                  Clear
                </Button>
              </div>
            </div>
          </DialogHeader>

          {/* ── In-app log store (AI / catch-up / metrics) ── */}
          <div className="flex-1 overflow-y-auto">
            <div className="px-3 py-2 border-b bg-muted/30">
              <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                AI + App Logs ({filteredInAppLogs.length} entries)
              </p>
            </div>

            {filteredInAppLogs.length === 0 ? (
              <p className="text-xs text-muted-foreground text-center py-8">
                No log entries yet. Activity will appear here.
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
                  System Logs (Rust backend)
                </p>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-6 text-[10px] gap-1"
                  onClick={loadLogs}
                  disabled={loadingLogs}
                >
                  <RefreshCw className={`h-2.5 w-2.5 ${loadingLogs ? 'animate-spin' : ''}`} />
                  Load
                </Button>
              </div>
            </div>
            <pre className="text-[10px] font-mono text-muted-foreground px-3 py-2 whitespace-pre-wrap break-all max-h-[200px] overflow-y-auto">
              {loadingLogs ? 'Loading...' : logContent || 'Click Load to fetch system logs.'}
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
