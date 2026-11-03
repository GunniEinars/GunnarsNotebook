/**
 * AI Settings Store — runtime configuration for the AI engine.
 *
 * Persisted to localStorage via Zustand persist middleware.
 * Readable outside React via `useAiSettingsStore.getState()`.
 *
 * SINGLE-BRAIN ARCHITECTURE (v5):
 *   main    qwen3:4b-instruct  — one always-live model for all non-vision/embedding work
 *   vision  qwen3-vl:4b-instruct            — image Q&A, diagrams (specialist only)
 *   ocr     maternion/LightOnOCR-2:1b       — document OCR (ingest pipeline, specialist only)
 */

import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { MODELS, DEFAULT_LOCAL_CONTEXT_CHARS } from '../lib/models';

export interface AiSettings {
  // ── Provider ─────────────────────────────────────────────────────────────────
  /**
   * Active AI provider.
   * 'ollama'     = fully local (Ollama only)
   * 'openrouter' = fully cloud (all requests via OpenRouter API)
   * 'hybrid'     = local for chat/CRUD + OpenRouter cloud for doc analysis
   */
  aiProvider: 'ollama' | 'openrouter' | 'hybrid';

  /**
   * Cloud provider selection (used when aiProvider is 'hybrid' or 'openrouter').
   * 'openrouter'       = route through OpenRouter (default, backward compatible)
   * 'gemini'           = route directly to Google Gemini API
   * 'deepseek'         = route directly to DeepSeek (OpenAI-compatible)
   * 'openai-compatible' = custom OpenAI-compatible endpoint (LM Studio, Groq, vLLM, etc.)
   * (Ollama Cloud was removed in v3.15.1 — see cloudProviderFactory.)
   */
  cloudProvider: 'openrouter' | 'gemini' | 'deepseek' | 'openai-compatible';

  /** Base URL for custom OpenAI-compatible endpoint (e.g. http://localhost:1234/v1 or https://api.openai.com/v1) */
  customEndpointUrl: string;
  /**
   * API key for the custom OpenAI-compatible endpoint (empty for local servers).
   *
   * IN MEMORY ONLY. The durable home is the encrypted `openai_api_key` column in
   * the settings row; this store field exists so the adapter and the Settings
   * form have a synchronous value, and it is hydrated from the DB at boot by
   * `initCloudServicesFromDB`. Persist migration v31 removes any copy an older
   * build wrote into localStorage — a real key in browser storage is exactly
   * what the credential rule forbids (can be empty string for local servers).
   */
  customEndpointApiKey: string;
  /** Model name to send to the custom endpoint (e.g. gpt-4o, llama-3-8b, phi-4) */
  customEndpointModel: string;

  // ── Model Configuration ──────────────────────────────────────────────────────
  /**
   * Main model — the single always-live assistant brain.
   * Default: MODELS.foreground
   */
  foregroundModel: string;

  /** @deprecated v5: single-model arch — reads resolve to foregroundModel. */
  heavyModel?: string;
  /** @deprecated Use foregroundModel directly. */
  unifiedModel?: string;

  /** Context window size (tokens). FIXED at MODELS.DEFAULT_NUM_CTX (16384) — never change mid-session (prevents KV cache reallocation). */
  numCtx: number;

  /** Max output tokens for standard chat. */
  chatNumPredict: number;

  /** Max output tokens for tool operations. */
  toolNumPredict: number;

  /** Max output tokens for deep analysis / synthesis. */
  deepNumPredict: number;

  // ── Conversation Memory ──────────────────────────────────────────────────────
  /** Number of messages that triggers history compression. */
  compressionThreshold: number;
  /** Number of recent messages kept verbatim after compression. */
  keepRecentMessages: number;

  // ── Background Agents ───────────────────────────────────────────────────────
  /** Whether background agents are allowed to run at all. */
  /** Minutes of user inactivity required before background agents may submit jobs. */

  // ── Local Reasoning ─────────────────────────────────────────────────────────
  /**
   * Let the local model produce a `<think>` block before answering (llama.cpp only).
   *
   * llama-server is launched with `--reasoning off`; this sends
   * `chat_template_kwargs: {enable_thinking: true}` per request, so toggling it takes
   * effect immediately with no server restart. Costs 500-2000 extra tokens generated at
   * ~10 tok/s before the first visible word, so it is OFF by default and applies to
   * interactive chat only — tools, agents and the Atlas loop always stay non-thinking.
   */
  localThinking: boolean;

  // ── Cloud adaptive reasoning (v3.79.23) ─────────────────────────────────────
  //
  // The user chooses the MODEL, the MODE and (under Auto) a maximum CEILING;
  // Atlas chooses the actual effort for each call and never exceeds the ceiling.
  // Capability is a property of the effective route (provider + model): the
  // Settings controls render only what the selected model actually publishes,
  // and a value that no longer fits a newly selected model is normalised safely
  // at request time rather than sent blindly. Values are provider effort words
  // (e.g. "low", "medium", "max") because the policy maps the model's OWN
  // vocabulary; a normalized band is internal to the policy.
  /**
   * `auto`   — Atlas picks the effort per call, never above `reasoningAutoCeiling`.
   * `manual` — every eligible call is pinned to `reasoningManualEffort`.
   *
   * Default `auto` with no ceiling preserves the pre-3.79.23 behaviour: a
   * reasoning model is asked for its LOWEST published effort and nothing else
   * changes, so an upgrade does not silently alter existing requests.
   */
  reasoningMode: 'auto' | 'manual';
  /**
   * The Auto ceiling: the highest effort Atlas may choose on its own. `null`
   * means "not configured" (the safe floor). Stored as a provider effort word.
   */
  reasoningAutoCeiling: string | null;
  /** The pinned effort under Manual. A provider effort word, or `null`. */
  reasoningManualEffort: string | null;

  // ── Context Configuration ────────────────────────────────────────────────────
  /** Local mode context budget in characters (for the local main model). Default: 8000 */
  localContextChars: number;

  // ── Trust Level ──────────────────────────────────────────────────────────────
  /**
   * AI trust level controls what actions the AI can take without confirmation.
   * 'sandbox'     = AI can only READ data. No creates, updates, or deletes.
   * 'supervised'  = AI can create and update freely. Deletes require confirmation. (default)
   * 'autonomous'  = AI can do anything including deletes, without confirmation.
   */
  aiTrustLevel: 'sandbox' | 'supervised' | 'autonomous';

  // ── Proactive Monitoring (Phase 8) ──────────────────────────────────────────
  /** Whether the morning brief is shown on Dashboard on app startup. */
  morningBriefEnabled: boolean;

  /** Whether the morning brief includes an AI-synthesized paragraph with prioritized insights.
   *  Default: false (adds ~5-8s latency on Dashboard load, but provides intelligent recommendations). */
  morningBriefAiSynthesis: boolean;

  // ── Inbox watcher (the one inbound sense, on a timer) ─────────────────────
  /**
   * Whether Atlas checks Outlook on a schedule for mail concerning a live
   * project. OFF by default (v3.79.33) and only effective while proactive
   * monitoring is ON — the watcher is polled from the autonomous loop. Requires
   * CLASSIC Outlook (new Outlook exposes no COM interface); a closed/missing
   * Outlook is a normal "skipped" case, not an error. The watcher never files
   * mail by itself; it only surfaces what looks relevant to the planning cycle.
   */
  inboxWatchEnabled: boolean;
  /** How often to look, in minutes (default 30, min 10). */
  inboxWatchMinutes: number;

  // ── Calendar watcher (the forward-looking half of the inbound sense) ──────
  /**
   * Whether Atlas checks Outlook Calendar on a schedule for upcoming meetings.
   * OFF by default (v3.79.33), same rule as the inbox watcher: effective only
   * while proactive monitoring is ON. The watcher never writes to Dagatal by
   * itself; it surfaces matches to the planning cycle.
   */
  calendarWatchEnabled: boolean;
  /** How often to look, in minutes (default 60, min 15 — meetings change less often than mail). */
  calendarWatchMinutes: number;

  // ── Autonomous Agent (v1.7.0 Atlas mode) ──────────────────────────────────
  /**
   * Whether proactive monitoring may run at all. OFF by default as of
   * v3.79.33: background autonomy is an explicit permission, not something the
   * app does merely because it is open. Turning it ON starts the loop through
   * `decideAutonomyStart()`; turning it OFF stops it immediately and cancels the
   * current cycle. Interactive chat, Notebook Atlas and user-requested actions
   * never depend on this switch.
   */
  autonomousAgentEnabled: boolean;
  /** Max autonomous actions per hour (default: 2, max: 10). */
  autonomousActionsPerHour: number;
  /** Max autonomous actions per day (default: 50). */
  autonomousActionsPerDay: number;
  /** Minutes of user inactivity before the autonomous agent resumes from auto-pause (default: 2). */
  autonomousAutoResumeMinutes: number;

  /**
   * Which engine runs the autonomous Atlas background loop, INDEPENDENT of the
   * chat/notebook provider. Lets you keep cloud-quality interactive chat while the
   * frequent background loop runs free on the local model (saves cloud free-tier quota).
   * 'local'   = urgency-gated HYBRID (recommended): routine low-urgency cycles run free on local qwen3:4b;
   *             a cycle whose urgency ≥ `autonomousCloudUrgencyThreshold` escalates the WHOLE plan step to
   *             cloud (better judgment + a reliable alert), but only when a cloud provider is configured.
   * 'cloud'   = always the configured cloud provider (best prose quality; uses quota; auto-falls back to local on failure)
   * 'inherit' = follow the chat provider (legacy behaviour — loop uses cloud whenever chat does)
   */
  autonomousAgentEngine: 'local' | 'cloud' | 'inherit';

  /**
   * Hybrid escalation threshold (only meaningful when `autonomousAgentEngine === 'local'`).
   * A loop cycle whose computed urgency score is ≥ this value escalates that cycle's planning to
   * the cloud model. Lower = more eager to spend cloud (more cloud cycles); higher = stingier
   * (a very high value like 99 effectively disables escalation → pure local). Default 10 matches the
   * existing "high-urgency" band (the same threshold that already unlocks 2 actions/cycle).
   */
  autonomousCloudUrgencyThreshold: number;

  /**
   * Where the user is, for deciding how Atlas reaches them — chat bubble, OS toast, or
   * Telegram (see `lib/presence.ts` / `lib/autonomousAgent/atlasMessenger.ts`).
   * 'auto'   = derived from window focus + recent mouse/keyboard activity (recommended)
   * 'atDesk' = force chat-only delivery regardless of focus/activity
   * 'away'   = force Telegram-only delivery; auto-reverts to 'auto' on the next real
   *            activity signal, so a forced Away from one meeting can't get stuck
   */
  userPresence: 'auto' | 'atDesk' | 'away';
}

/**
 * Set when the persisted `gunnars-ai-settings` value could not be read this
 * session. The autonomy start site treats it as a refusal (fail closed) — see
 * `hasAiSettingsHydrationFailed`.
 */
let _aiSettingsHydrationFailed = false;

const VALID_TRUST_LEVELS = new Set(['sandbox', 'supervised', 'autonomous']);
const VALID_LOOP_ENGINES = new Set(['local', 'cloud', 'inherit']);
const VALID_PRESENCE = new Set(['auto', 'atDesk', 'away']);

function booleanOr(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function boundedNumber(value: unknown, fallback: number, min: number, max: number): number {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

/**
 * Fail CLOSED on every permission-relevant setting.
 *
 * Used by `persist.merge`, so it applies to a fresh install, a legacy value and
 * a restored/corrupt store alike. Only an explicit boolean `true` can enable a
 * monitoring surface; an unrecognised trust level falls back to `supervised`
 * (never `autonomous`), and invalid numbers use the conservative defaults.
 */
export function sanitizeAutonomySettings(input: Partial<AiSettings> | null | undefined): AiSettings {
  const raw = (input ?? {}) as Partial<AiSettings>;
  const state: AiSettings = { ...AI_SETTINGS_DEFAULTS, ...raw };

  state.autonomousAgentEnabled = booleanOr(raw.autonomousAgentEnabled, false);
  state.inboxWatchEnabled = booleanOr(raw.inboxWatchEnabled, false);
  state.calendarWatchEnabled = booleanOr(raw.calendarWatchEnabled, false);

  state.aiTrustLevel = VALID_TRUST_LEVELS.has(raw.aiTrustLevel as string)
    ? (raw.aiTrustLevel as AiSettings['aiTrustLevel'])
    : 'supervised';
  state.autonomousAgentEngine = VALID_LOOP_ENGINES.has(raw.autonomousAgentEngine as string)
    ? (raw.autonomousAgentEngine as AiSettings['autonomousAgentEngine'])
    : 'local';
  state.userPresence = VALID_PRESENCE.has(raw.userPresence as string)
    ? (raw.userPresence as AiSettings['userPresence'])
    : 'auto';

  state.autonomousActionsPerHour = boundedNumber(
    raw.autonomousActionsPerHour,
    AI_SETTINGS_DEFAULTS.autonomousActionsPerHour,
    1,
    10,
  );
  state.autonomousActionsPerDay = boundedNumber(
    raw.autonomousActionsPerDay,
    AI_SETTINGS_DEFAULTS.autonomousActionsPerDay,
    10,
    100,
  );
  state.autonomousAutoResumeMinutes = boundedNumber(
    raw.autonomousAutoResumeMinutes,
    AI_SETTINGS_DEFAULTS.autonomousAutoResumeMinutes,
    1,
    10,
  );
  state.inboxWatchMinutes = boundedNumber(
    raw.inboxWatchMinutes,
    AI_SETTINGS_DEFAULTS.inboxWatchMinutes,
    10,
    1440,
  );
  state.calendarWatchMinutes = boundedNumber(
    raw.calendarWatchMinutes,
    AI_SETTINGS_DEFAULTS.calendarWatchMinutes,
    15,
    1440,
  );
  state.autonomousCloudUrgencyThreshold = boundedNumber(
    raw.autonomousCloudUrgencyThreshold,
    AI_SETTINGS_DEFAULTS.autonomousCloudUrgencyThreshold,
    1,
    99,
  );

  return state;
}

export const AI_SETTINGS_DEFAULTS: AiSettings = {
  // ONE ATLAS is primarily a cloud-powered assistant; the intended default cloud
  // route is the pinned DeepSeek V4.1 Flash 1017 snapshot (see
  // `lib/defaultCloudRoute.ts`). This is the compiled default for a FRESH
  // profile only — an existing stored selection always wins, and explicit Local
  // remains available and unchanged. With no cloud credential the app says so
  // and answers locally; it never silently substitutes another model.
  aiProvider: 'openrouter',
  cloudProvider: 'openrouter', // Default to OpenRouter for backward compatibility
  customEndpointUrl: '',
  customEndpointApiKey: '',
  customEndpointModel: 'gpt-4o',
  foregroundModel: MODELS.foreground, // qwen3.5:4b
  numCtx: MODELS.DEFAULT_NUM_CTX, // 16384 - FIXED
  chatNumPredict: MODELS.LIMITS.chat.num_predict, // 2000
  toolNumPredict: MODELS.LIMITS.tool.num_predict, // 350
  deepNumPredict: MODELS.LIMITS.deep.num_predict, // 3000
  compressionThreshold: 8,
  keepRecentMessages: 4,
  localThinking: false, // local `<think>` block off by default — see AiSettings.localThinking
  // v3.79.23: Auto with no ceiling = the pre-3.79.23 safe floor. See AiSettings.reasoningMode.
  reasoningMode: 'auto' as const,
  reasoningAutoCeiling: null,
  reasoningManualEffort: null,
  localContextChars: DEFAULT_LOCAL_CONTEXT_CHARS, // must hold the Atlas directive + the user's message
  aiTrustLevel: 'supervised' as const, // Default: AI can create/update, deletes need confirmation
  morningBriefEnabled: true, // Phase 8C: Show morning brief on Dashboard by default
  morningBriefAiSynthesis: false, // Risk 2: AI synthesis off by default (adds latency)
  // v3.79.33 — background autonomy is EXPLICITLY enabled by the user. The
  // audit found the app doing AI work merely because it was open; these three
  // are the permission switches that decide whether that may happen at all.
  // A missing/corrupt value therefore means OFF, never a hidden default-on.
  inboxWatchEnabled: false, // v3.79.33: watchers run only inside the enabled loop
  inboxWatchMinutes: 30,
  calendarWatchEnabled: false, // v3.79.33: same
  calendarWatchMinutes: 60,
  autonomousAgentEnabled: false, // v3.79.33: no proactive loop unless the user turns it on
  autonomousActionsPerHour: 2, // Conservative default
  autonomousActionsPerDay: 50, // Matches RATE_LIMITS.maxPerDay
  autonomousAutoResumeMinutes: 2, // 2 minutes of inactivity → resume
  autonomousAgentEngine: 'local', // Urgency-gated hybrid: routine cycles local, high-stakes cycles escalate to cloud
  autonomousCloudUrgencyThreshold: 10, // Escalate to cloud when a cycle's urgency ≥ 10 (the existing high-urgency band)
  userPresence: 'auto', // Auto-detect at-desk vs away from window focus + activity
};

/**
 * Returns mode-appropriate defaults for a given provider + loop engine.
 *
 * Token limits follow the CHAT model (local = lean, cloud = spacious).
 * Rate limits follow the LOOP engine (local = free → generous, cloud = paid → conservative).
 */
export function computeAdaptiveDefaults(
  aiProvider: string,
  autonomousAgentEngine: 'local' | 'cloud' | 'inherit'
): Pick<
  AiSettings,
  | 'chatNumPredict'
  | 'deepNumPredict'
  | 'toolNumPredict'
  | 'autonomousActionsPerHour'
  | 'autonomousActionsPerDay'
> {
  const isLocalChat = aiProvider === 'ollama';

  // Resolve effective loop cost: 'inherit' mirrors the chat provider
  const effectiveEngine =
    autonomousAgentEngine === 'inherit'
      ? isLocalChat
        ? 'local'
        : 'cloud'
      : autonomousAgentEngine;
  const isLocalLoop = effectiveEngine === 'local';

  // NOTE: localContextChars is intentionally NOT adapted here — it is the LOCAL
  // model's conversation budget (consumed only by getLocalPolicy()) and is
  // irrelevant in cloud mode. It has one fixed sensible default.
  return {
    // Output token limits: local model is slow/small → keep outputs lean.
    // Cloud can afford large outputs (faster, bigger, smarter — more room).
    chatNumPredict: isLocalChat ? 1024 : 3072,
    deepNumPredict: isLocalChat ? 2048 : 6144,
    toolNumPredict: isLocalChat ? 256 : 512,
    // Rate limits: local loop is free → be generous; cloud → cost-conscious
    autonomousActionsPerHour: isLocalLoop ? 4 : 2,
    autonomousActionsPerDay: isLocalLoop ? 100 : 30,
  };
}

interface AiSettingsStore extends AiSettings {
  updateSettings: (patch: Partial<AiSettings>) => void;
  reset: () => void;
}

export const useAiSettingsStore = create<AiSettingsStore>()(
  persist(
    (set) => ({
      ...AI_SETTINGS_DEFAULTS,
      updateSettings: (patch) => set(patch),
      reset: () => set(AI_SETTINGS_DEFAULTS),
    }),
    {
      name: 'gunnars-ai-settings',
      version: 35, // v35 (2026-11-03): grounded state answers raised the local directive reserve
      /**
       * Runs on EVERY rehydrate (not only a version bump), so a corrupt or
       * hand-edited permission value can never be trusted merely because its
       * stored version is current.
       */
      merge: (persistedState: unknown, currentState: AiSettingsStore) =>
        sanitizeAutonomySettings({
          ...currentState,
          ...((persistedState as Partial<AiSettings>) ?? {}),
        }) as AiSettingsStore,
      migrate: (persistedState: any, version: number) => {
        const state = { ...AI_SETTINGS_DEFAULTS, ...persistedState };

        // v5: Single-brain — reset to one model, remove deprecated heavy model field.
        if (version < 5) {
          state.foregroundModel = MODELS.foreground;
          state.numCtx = MODELS.DEFAULT_NUM_CTX;
          state.chatNumPredict = MODELS.LIMITS.chat.num_predict;
          state.toolNumPredict = MODELS.LIMITS.tool.num_predict;
          state.deepNumPredict = MODELS.LIMITS.deep.num_predict;
          delete state.heavyModel;
          delete state.unifiedModel;
          delete state.workerModel;
          delete state.workerNumPredict;
          delete state.heavyNumPredict;
          delete state.fastNumPredict;
          console.log('[AiSettings] Migrated to single-brain v5 (main=qwen3.5:9b)');
        }

        // v6: Add cloudProvider for Gemini Direct support
        if (version < 6) {
          state.cloudProvider = 'openrouter'; // Default to OpenRouter for backward compat
          console.log('[AiSettings] Migrated to v6 with cloudProvider');
        }

        // v7: Add ollamaCloudModel for Ollama Cloud support
        if (version < 7) {
          state.ollamaCloudModel = '';
          console.log('[AiSettings] Migrated to v7 with ollamaCloudModel');
        }

        // v8: Add localContextChars for configurable context budget
        if (version < 8) {
          state.localContextChars = 4500;
          console.log('[AiSettings] Migrated to v8 with localContextChars');
        }

        // v9: Switch foreground model from qwen3:4b to qwen3.5:9b (later migrated to qwen3.5:9b)
        if (version < 9) {
          if (state.foregroundModel === 'qwen3:4b-instruct-2507-q4_K_M') {
            state.foregroundModel = 'qwen3.5:9b';
            console.log(
              '[AiSettings] Migrated to v9: foreground model → qwen3.5:9b (will be migrated to qwen3.5:9b in v11)'
            );
          }
        }

        // v10: Increase context budget for qwen3.5:9b (context settings later optimized for qwen3.5:9b)
        if (version < 10) {
          if (!state.localContextChars || state.localContextChars <= 4500) {
            state.localContextChars = 8000;
            console.log(
              '[AiSettings] Migrated to v10: localContextChars → 8000 (optimized for qwen3.5:9b)'
            );
          }
        }

        // v11: (was broken — no-op; replaced by v12)

        // v12: Force foreground model to correct value (was broken in v11).
        // v13: Switch back to qwen3:4b-instruct-2507-q4_K_M — qwen3.5:9b was too slow on
        // CPU-only hardware (prefill 25-35 tok/s, notebook timeouts, 50-80s chat TTF).
        // qwen3:4b benchmarked 8.93/10 with 0.7-6s TTF on same hardware.
        // The foreground model is fixed — any stored value that differs is overwritten.
        if (version < 13) {
          if (state.foregroundModel !== MODELS.foreground) {
            const prev = state.foregroundModel;
            state.foregroundModel = MODELS.foreground;
            console.log(
              `[AiSettings] Migrated to v13: foreground model ${prev} → ${MODELS.foreground}`
            );
          }
        }

        // v14: Ollama Cloud restored — uses native Ollama streaming via ollama_cloud_stream_chat
        // (routes directly to Ollama at localhost:11434, not through llama-server).
        // Ensure ollamaCloudModel is set if cloudProvider is 'ollama'.
        if (version < 14) {
          if (state.cloudProvider === 'ollama' && !state.ollamaCloudModel) {
            state.ollamaCloudModel = 'minimax-m2.7:cloud';
            console.log('[AiSettings] Migrated to v14: set default ollamaCloudModel');
          }
        }

        // v15: Add morningBriefEnabled for proactive monitoring (Phase 8)
        if (version < 15) {
          if (state.morningBriefEnabled === undefined) {
            state.morningBriefEnabled = true;
            console.log('[AiSettings] Migrated to v15: enabled morningBriefEnabled');
          }
        }

        // v16: Add morningBriefAiSynthesis for Risk 2 (AI-synthesized morning brief)
        if (version < 16) {
          if (state.morningBriefAiSynthesis === undefined) {
            state.morningBriefAiSynthesis = false;
            console.log('[AiSettings] Migrated to v16: morningBriefAiSynthesis defaults to false');
          }
        }

        // v17: Add autonomous agent settings (v1.7.0 Atlas mode)
        if (version < 17) {
          if (state.autonomousAgentEnabled === undefined) {
            state.autonomousAgentEnabled = false;
            state.autonomousActionsPerHour = 2;
            state.autonomousActionsPerDay = 50;
            state.autonomousAutoResumeMinutes = 2;
            console.log('[AiSettings] Migrated to v17: autonomous agent settings (disabled by default)');
          }
        }

        if (version < 18) {
          if (state.customEndpointUrl === undefined) {
            state.customEndpointUrl = '';
            state.customEndpointApiKey = '';
            state.customEndpointModel = 'gpt-4o';
            console.log('[AiSettings] Migrated to v18: custom OpenAI-compatible endpoint fields');
          }
        }

        // v19: Split the autonomous loop's engine from the chat provider. Default to
        // 'local' so the frequent background loop stops burning cloud free-tier quota;
        // interactive chat/notebook keeps using whatever cloud provider is configured.
        if (version < 19) {
          if (state.autonomousAgentEngine === undefined) {
            state.autonomousAgentEngine = 'local';
            console.log('[AiSettings] Migrated to v19: autonomousAgentEngine defaults to local (saves cloud quota)');
          }
        }

        // v20: Ollama Cloud removed as a provider. Migrate any saved 'ollama' cloud
        // provider back to OpenRouter and drop the obsolete model field so the user
        // isn't stuck pointing at a provider that no longer exists.
        if (version < 20) {
          if (state.cloudProvider === 'ollama') {
            state.cloudProvider = 'openrouter';
            console.log('[AiSettings] Migrated to v20: cloudProvider ollama → openrouter (Ollama Cloud removed)');
          }
          delete state.ollamaCloudModel;
        }

        // v21: Urgency-gated hybrid loop engine. Give existing installs the default
        // threshold so 'local' now escalates high-stakes cycles to cloud automatically.
        if (version < 21) {
          if (typeof state.autonomousCloudUrgencyThreshold !== 'number') {
            state.autonomousCloudUrgencyThreshold = 10;
            console.log('[AiSettings] Migrated to v21: autonomousCloudUrgencyThreshold defaults to 10 (hybrid loop)');
          }
        }

        // v22: Main brain qwen3:4b-instruct-2507-q4_K_M → qwen3.5:4b. Same size class,
        // so the CPU-speed reason that forced the v13 rollback off qwen3.5:9b does not
        // apply — this is a generation upgrade, not a parameter-count upgrade.
        // The foreground model is fixed — any stored value that differs is overwritten.
        if (version < 22) {
          if (state.foregroundModel !== MODELS.foreground) {
            const prev = state.foregroundModel;
            state.foregroundModel = MODELS.foreground;
            console.log(
              `[AiSettings] Migrated to v22: foreground model ${prev} → ${MODELS.foreground}`
            );
          }
        }

        // v23/v24: the local context budget has to hold the Atlas directive.
        // Anything at or below the old 8000-char ceiling could not, so every local
        // turn overflowed. v24 raises it again after the directive grew to carry
        // id-targeted updates. Raise stale values; leave a deliberately larger one.
        if (version < 24) {
          if (!state.localContextChars || state.localContextChars < DEFAULT_LOCAL_CONTEXT_CHARS) {
            const prev = state.localContextChars;
            state.localContextChars = DEFAULT_LOCAL_CONTEXT_CHARS;
            console.log(
              `[AiSettings] Migrated to v24: localContextChars ${prev} → ${DEFAULT_LOCAL_CONTEXT_CHARS}`
            );
          }
        }

        // v27: Atlas (and both Outlook watchers) moved from opt-in to
        // on-by-default. This migration is intentionally a NO-OP now (v3.79.21):
        //
        //   * A MISSING key is initialized by the spread at the top of `migrate`
        //     to the current `true` default — correct for a genuine fresh install,
        //     which is the only case where "absent" is unambiguous.
        //   * An EXPLICIT persisted value is the user's intent and is preserved
        //     verbatim — including an explicit `false`.
        //
        // The original v27 migration rewrote a stored `false` to `true` for the
        // three toggles, on the argument that a pre-v27 `false` might have been the
        // old (never-touched) default rather than a deliberate choice. That is not
        // knowable, and an autonomous, side-effect-capable feature must never
        // silently override a persisted off: DEFAULT VALUE != PERMISSION TO
        // OVERRIDE STORED FALSE. The rewrite is removed; a stored `false` stays
        // `false`. (v3.79.21 — see docs/ATLAS_3_79_21_WORKSTREAM.md §F.)
        // No `if (version < 27)` rewrite exists on purpose; the defaults cover
        // the absent case and the persisted value covers every other case.

        // v28: user presence (At Desk / Away / Auto) — the delivery ladder that decides
        // whether Atlas talks in-app, via an OS toast, or over Telegram.
        if (version < 28) {
          if (state.userPresence === undefined) {
            state.userPresence = 'auto';
            console.log('[AiSettings] Migrated to v28: userPresence defaults to auto');
          }
        }

        // v29: the background-agent settings configured a system removed in
        // v3.36.1 and were read by nothing. Delete them rather than leave a
        // stored value that looks meaningful on inspection.
        if (version < 29) {
          delete state.backgroundAgentsEnabled;
          delete state.idleThresholdMinutes;
          console.log('[AiSettings] Migrated to v29: dropped dead background-agent settings');
        }

        // v30: the local context budget must hold the grown Atlas directive. The
        // assistant-senses pass raised the reserve to 19,500 (the assembled
        // directive measures 18,946), so an install still sitting on the previous
        // 19,000 cannot fit it — every local turn would log DIRECTIVE TOO LARGE
        // and squeeze the history to nothing. Same one-time nudge as v24: raise a
        // stale value, leave a deliberately larger one alone.
        if (version < 30) {
          if (!state.localContextChars || state.localContextChars < DEFAULT_LOCAL_CONTEXT_CHARS) {
            const prev = state.localContextChars;
            state.localContextChars = DEFAULT_LOCAL_CONTEXT_CHARS;
            console.log(
              `[AiSettings] Migrated to v30: localContextChars ${prev} → ${DEFAULT_LOCAL_CONTEXT_CHARS}`
            );
          }
        }

        // v31: the custom OpenAI-compatible endpoint key must not live in
        // localStorage. The durable, encrypted home is the settings row's
        // `openai_api_key` column (`settings_update`/`settings_get`), and boot
        // hydration puts it back into this store in memory. Deleting the
        // persisted copy is the point of the migration; the field itself stays
        // (defaults to '') so the adapter and form keep working.
        if (version < 31) {
          if (state.customEndpointApiKey) {
            state.customEndpointApiKey = '';
            console.log('[AiSettings] Migrated to v31: removed the custom endpoint key from localStorage');
          }
        }

        // v32 (3.67.0): the assistant-memory pass raised the local directive
        // reserve to 22,000 (measured 21,443), so a stored budget below the new
        // default cannot fit the directive and every local turn would log
        // DIRECTIVE TOO LARGE. Same one-time nudge as v24/v30: raise a stale
        // value, leave a deliberately larger one alone.
        if (version < 32) {
          if (!state.localContextChars || state.localContextChars < DEFAULT_LOCAL_CONTEXT_CHARS) {
            const prev = state.localContextChars;
            state.localContextChars = DEFAULT_LOCAL_CONTEXT_CHARS;
            console.log(
              `[AiSettings] Migrated to v32: localContextChars ${prev} → ${DEFAULT_LOCAL_CONTEXT_CHARS}`
            );
          }
        }

        // v33 (3.79.23): adaptive reasoning. The default is Auto with NO ceiling,
        // which reproduces the pre-3.79.23 bound exactly (the model's lowest
        // published effort), so an upgrade changes no request until the user
        // deliberately sets a ceiling or pins a level. Absent fields take the
        // default; an explicit stored value is preserved.
        if (version < 33) {
          if (state.reasoningMode !== 'auto' && state.reasoningMode !== 'manual') {
            state.reasoningMode = 'auto';
          }
          if (state.reasoningAutoCeiling === undefined) state.reasoningAutoCeiling = null;
          if (state.reasoningManualEffort === undefined) state.reasoningManualEffort = null;
        }

        // v34 (3.79.33): autonomy permission defaults are now OFF. This is a
        // NO-OP rewrite on purpose: an EXPLICIT stored `true` is the user's
        // permission and is preserved; a missing/corrupt value falls to the
        // fail-closed defaults supplied by `sanitizeAutonomySettings` in merge.
        // Never turn monitoring on during migration.
        if (version < 34) {
          console.log(
            '[AiSettings] Migrated to v34: autonomy permissions fail closed (explicit values preserved)',
          );
        }

        // v35 (2026-11-03): grounded current-state answers raised the local
        // directive reserve to 24,000 (assembled directive measured 23,520), so
        // a stored budget below the new default cannot fit the directive and
        // every local turn would log DIRECTIVE TOO LARGE. Same one-time nudge as
        // v24/v30/v32: raise a stale value, leave a deliberately larger one
        // alone, and keep the 2,000-char slack above the reserve.
        if (version < 35) {
          if (!state.localContextChars || state.localContextChars < DEFAULT_LOCAL_CONTEXT_CHARS) {
            const prev = state.localContextChars;
            state.localContextChars = DEFAULT_LOCAL_CONTEXT_CHARS;
            console.log(
              `[AiSettings] Migrated to v35: localContextChars ${prev} → ${DEFAULT_LOCAL_CONTEXT_CHARS}`
            );
          }
        }

        return state;
      },
      /**
       * Fail CLOSED when the persisted settings cannot be read.
       *
       * The defaults are OFF for the autonomous loop and both watchers
       * (v3.79.33), so a fresh install does no background AI work until the
       * user turns it on. An unreadable/corrupt localStorage value must NOT be
       * indistinguishable from "the user turned it on": the start site refuses
       * to run (see hasAiSettingsHydrationFailed()) and `merge` sanitises every
       * permission field fail-closed.
       */
      onRehydrateStorage: () => (_state, error) => {
        if (error) {
          _aiSettingsHydrationFailed = true;
          console.error(
            '[AiSettings] Persisted settings could not be read — failing closed (autonomy OFF)',
            error
          );
        }
      },
    }
  )
);

/**
 * True when the persisted `gunnars-ai-settings` value could not be read this
 * session (malformed JSON, storage error). Callers that would otherwise start
 * autonomous work must treat this as a refusal, not as "use the defaults".
 */
export function hasAiSettingsHydrationFailed(): boolean {
  return _aiSettingsHydrationFailed;
}
