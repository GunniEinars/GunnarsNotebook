/**
 * Model Configuration — Single-Brain Architecture
 *
 * MODEL ROLES:
 *   main        qwen3:4b-instruct-2507-q4_K_M   — one always-live brain for ALL non-vision/non-embedding work
 *   vision      qwen3-vl:4b-instruct            — image Q&A, diagrams, photo analysis
 *   ocr         maternion/LightOnOCR-2:1b       — document text extraction (ingest_worker)
 *   embedding   nomic-embed-text:latest          — RAG / semantic search
 *
 * DESIGN PRINCIPLES:
 *   - One model does everything except vision and embeddings.
 *   - keep_alive=-1 for the main model: always resident, never evicted, never blocked.
 *   - No model switching, no escalation, no heavy/foreground split.
 *   - Fixed num_ctx=16384 across all models — prevents KV cache reallocation.
 *     16384 gives sufficient room for 2-PDF notebook analysis without cloud fallback.
 *
 * PREFILL SPEEDS (CPU, approximate — observed in production on 32GB CPU, no GPU):
 *   qwen3:4b-instruct-2507-q4_K_M → ~80 tok/s prefill (4B params), ~5-10s cold load
 *                Benchmarked 8.93/10; TTF 0.7-6s warm, 10-15s cold. Best CPU-only model.
 *                Recommended: temp=0.7, top_p=0.8, top_k=20, repeat_penalty=1.0, stop=[<|im_start|>,<|im_end|>]
 *                Thinking OFF by default; think:false sent for safety.
 *   qwen3-vl   → ~50 tok/s prefill   (via ingest_worker Rust path)
 *   LightOCR   → ~200 tok/s prefill  (tiny 1B model, near-instant)
 */

import { getAdaptiveFloor } from './ttfEma';
import { useLogStore } from '../store/useLogStore';

export const MODELS = {
  // ── PRIMARY MODEL ───────────────────────────────────────────────────────────

  /**
   * MAIN MODEL — qwen3:4b-instruct-2507-q4_K_M
   * Handles: ALL non-vision, non-embedding intelligence.
   *   chat, tool calls, CRUD, routing, summaries, catch-up, notebook Q&A,
   *   document analysis, synthesis, dashboard intelligence, history compression.
   * Always resident (keep_alive=-1). The single always-live assistant brain.
   * Benchmarked 8.93/10 on 32GB CPU; TTF 0.7-6s warm. Best local-only choice.
   */
  foreground: 'qwen3:4b-instruct-2507-q4_K_M' as const,

  /**
   * VISION MODEL — qwen3-vl:4b-instruct
   * Handles: image Q&A, diagram analysis, photo description (Telegram, CatchUp)
   * Specialist only. Called from JS (api_server.rs path) and Rust ingest_worker.
   */
  vision: 'qwen3-vl:4b-instruct' as const,

  /**
   * OCR MODEL — maternion/LightOnOCR-2:1b
   * Handles: document text extraction only (PDF pages, scanned docs)
   * Used exclusively by ingest_worker.rs. Tiny model, near-instant.
   * DO NOT use for image Q&A — vision model handles that.
   */
  ocr: 'maternion/LightOnOCR-2:1b' as const,

  /**
   * EMBEDDINGS — nomic-embed-text:latest
   * Used for RAG/semantic search only. Bypasses RequestQueue.
   */
  embedding: 'nomic-embed-text:latest' as const,

  // ── ALIASES ─────────────────────────────────────────────────────────────────
  // All text-reasoning aliases resolve to the single main model.

  default: 'qwen3:4b-instruct-2507-q4_K_M' as const,
  chat: 'qwen3:4b-instruct-2507-q4_K_M' as const,
  tool: 'qwen3:4b-instruct-2507-q4_K_M' as const,
  analysis: 'qwen3:4b-instruct-2507-q4_K_M' as const, // single model handles this now
  heavy: 'qwen3:4b-instruct-2507-q4_K_M' as const, // legacy alias → main model
  primary: 'qwen3:4b-instruct-2507-q4_K_M' as const,
  medium: 'qwen3:4b-instruct-2507-q4_K_M' as const,
  standard: 'qwen3:4b-instruct-2507-q4_K_M' as const,
  router: 'qwen3:4b-instruct-2507-q4_K_M' as const,
  fast: 'qwen3:4b-instruct-2507-q4_K_M' as const,
  worker: 'qwen3:4b-instruct-2507-q4_K_M' as const,
  tesseractOcr: 'maternion/LightOnOCR-2:1b' as const,

  // ── PER-MODEL KEEP_ALIVE (seconds) ─────────────────────────────────────────
  // -1 = indefinite residency. Positive = TTL in seconds after last use.

  KEEP_ALIVE_BY_MODEL: {
    'qwen3:4b-instruct-2507-q4_K_M': -1, // main: always resident
    'qwen3-vl:4b-instruct': 600, // vision: 10 min TTL
    'maternion/LightOnOCR-2:1b': 120, // ocr: 2 min TTL (tiny, fast reload)
    'nomic-embed-text:latest': 60, // embedding: 60s TTL (keeps warm for multi-doc ingestion)
  } as Record<string, number>,

  /**
   * Global KEEP_ALIVE default.
   */
  KEEP_ALIVE: -1 as const,

  // ── FIXED CONTEXT WINDOW ──────────────────────────────────────────────────
  /**
   * FIXED at 16384 across all models — never change mid-session.
   * Prevents KV cache reallocation which costs 10-30s on CPU.
   * 16384 gives room for 2-PDF notebook analysis (~3000 tok doc + system + query)
   * without triggering cloud fallback on legitimate document analysis tasks.
   */
  DEFAULT_NUM_CTX: 16384 as const,

  // ── NOTEBOOK DOCUMENT ANALYSIS ────────────────────────────────────────────
  /**
   * Per-document char budgets for the Notebook analysis pipeline.
   * Synthesis queries (summarize, compare, extract all) get the full budget.
   * Specific queries (what is X, find Y) use keyword windowing to extract
   * only relevant paragraphs — faster TTF, same answer quality.
   */
  NOTEBOOK: {
    // Chars per document fed to the model. Dynamic: fewer docs = more chars each.
    // MAP-REDUCE: For 2+ docs, each doc is summarized individually first (Stage 1),
    // then summaries are synthesized (Stage 2). This means the per-doc budget only
    // affects Stage 1 (single-doc summary), which the 4B model handles easily.
    // Stage 2 only sees the short summaries, not the full doc content.
    perDocChars: {
      single: 7000, // 1 doc  → up to 7000 chars ≈ 1750 tokens (no map-reduce needed)
      two: 3000, // 2 docs → up to 3000 chars each for per-doc summary (map stage)
      many: 2500, // 3+ docs → up to 2500 chars each for per-doc summary (map stage)
    },
    // Keyword-windowing: number of chars around a matching paragraph (specific queries only)
    windowChars: 1500,
    // TTF floor for local doc analysis — larger context needs more prefill time on CPU
    // qwen3:4b at 80 tok/s: 2-PDF context ~4000 tokens (docs + instructions + history)
    // → ~50s prefill + 15s buffer = 65s. But with map-reduce staged analysis, each
    // individual stage is smaller. 300s floor covers worst-case single-pass + think block.
    ttfFloorMs: 300_000, // 300s floor — 5 min to handle multi-doc + conversation history + think blocks
  } as const,

  // ── TOKEN BUDGETS (prompt construction) ──────────────────────────────────
  // Enforcement to prevent context overflow on 16384 window.
  BUDGETS: {
    systemPrompt: 500, // ~500 tokens for assistant.md
    rollingSummary: 200, // 150-250 tokens (using 200)
    pinnedContext: 150, // 100-200 tokens (using 150)
    historyTurns: 4, // 2-4 turns max (with size guards)
    historyMaxTokens: 1200, // Hard cap for history section
    ragChunks: 1000, // 800-1200 tokens (using 1000)
    docNotes: 600, // Cached doc analysis (structured notes)
    docQueryPlaceholder: 50, // [DocQuery: "..."] placeholder size
  } as const,

  // ── GENERATION LIMITS by mode ────────────────────────────────────────────
  // qwen3:4b-instruct-2507-q4_K_M HuggingFace recommended params:
  //   temperature=0.7, top_p=0.8, top_k=20, repeat_penalty=1.0 (disabled), min_p=0
  //   stop=["<|im_start|>","<|im_end|>"] — prevents runaway generation past EOS
  // tool tier stays at 0.2 — routing/classification must be deterministic.
  LIMITS: {
    chat: {
      num_predict: 2000,
      temperature: 0.7, // HF recommended for qwen3:4b (was 1.0 for qwen3.5:9b)
      top_p: 0.8, // HF recommended (was 0.95)
      top_k: 20, // HF recommended ✓
      repeat_penalty: 1.0, // disabled — qwen3:4b doesn't benefit from penalty
      stop: ['<|im_start|>', '<|im_end|>'] as string[],
    },
    tool: {
      num_predict: 350,
      temperature: 0.2, // keep low for deterministic CRUD/routing
      top_p: 0.8, // HF recommended (was 0.95)
      top_k: 20,
      repeat_penalty: 1.0,
      stop: ['<|im_start|>', '<|im_end|>'] as string[],
    },
    deep: {
      num_predict: 4000, // bumped from 3000 — notebook synthesis needs more room
      temperature: 0.7, // HF recommended (was 1.0)
      top_p: 0.8, // HF recommended (was 0.95)
      top_k: 20,
      repeat_penalty: 1.0,
      stop: ['<|im_start|>', '<|im_end|>'] as string[],
    },
    warmup: { num_predict: 1, temperature: 0 },
  } as const,

  // ── CLOUD SAMPLING ────────────────────────────────────────────────────────
  // Cloud models (OpenRouter / Gemini) have their own optimal sampling config.
  // temperature=0.7: balanced for instruction-following + structured output across providers.
  // top_p=0.9: slightly higher than local 0.8 — cloud models benefit from more diversity.
  // No top_k: provider-specific, omitting it lets each provider use its own optimal default.
  CLOUD_SAMPLING: {
    temperature: 0.7,
    top_p: 0.9,
  } as const,

  // ── TTF TIMEOUT PROFILE ───────────────────────────────────────────────────
  // qwen3:4b-instruct-2507-q4_K_M on CPU (32GB RAM, no GPU): ~80 tok/s prefill observed.
  // Benchmarked TTF: 0.7-6s warm, 10-15s cold load.
  // Token estimate conservatively double-counts system prompt to avoid premature fallback.
  // Formula: max(floorMs, ceil(tokens/prefillTokPerSec)*1000 + bufferMs)
  // Example: 1500 tokens → max(45s, ceil(1500/80)s + 15s) = max(45s, 34s) = 45s.
  // Doc analysis: separate 90s floor applied in agentController when isHeavyTier=true.
  TTF: {
    prefillTokPerSec: 80.0, // Observed: ~80 tok/s on 32GB CPU (qwen3:4b 4B params)
    bufferMs: 15_000, // 15s buffer — covers cold load ~5-10s + output ramp-up
    floorMs: 45_000, // 45s absolute floor for chat requests
  } as const,

  // ── WARMUP CONFIGURATION ─────────────────────────────────────────────────
  WARMUP: {
    prompt: 'warmup',
    maxTokens: 1,
  } as const,
} as const;

// ============================================================================
// MODE-AWARE POLICY SYSTEM
// ============================================================================

/**
 * Execution mode types
 */
export type ExecutionMode = 'local' | 'cloud' | 'hybrid';

/**
 * Mode-aware policy for AI execution
 * Each mode has different constraints and capabilities
 */
export interface ModePolicy {
  mode: ExecutionMode;

  // Context limits
  maxContextChars: number; // Max chars in full prompt context
  maxHistoryTurns: number; // Prior conversation turns to include
  summaryBudgetChars: number; // Max chars for conversation summary
  ragBudgetChars: number; // Max chars for RAG context

  // Truncation thresholds
  truncationThresholdChars: number; // When to start truncating

  // Timeout settings
  ttfConfig: {
    prefillTokPerSec: number; // Expected prefill speed
    bufferMs: number; // Additional buffer
    floorMs: number; // Absolute minimum
  };

  // Response limits
  maxResponseTokens: number; // Max tokens in response

  // Context options
  useThinking: boolean; // Allow chain-of-thinking
  compressHistory: boolean; // Aggressively compress conversation history
}

/**
 * LOCAL MODE POLICY — qwen3:4b-instruct-2507-q4_K_M on CPU
 *
 * Benchmarked 8.93/10 on 32GB CPU; 4B params, ~80 tok/s prefill.
 * Observed performance:
 * - Prefill: ~80 tok/s actual (warm), ~80 tok/s (cold — fast to load)
 * - Typical TTF: 0.7-6s warm, 10-15s cold load
 * - Context window: 32K tokens (we use 16384 for notebook analysis)
 */

// ===== LOCAL MODE PROFILES =====
// CURRENTLY ACTIVE: PROFILE 2 - BALANCED (3000/900/2)
//
// Profile 1 (STRICT): 2000 total / 500 RAG / 1 result
//   - Too restrictive, not recommended
//
// Profile 2 (BALANCED): 3000 total / 900 RAG / 2 results
//   - RECOMMENDED: Best balance of speed vs capability
//
// Profile 3 (ROOMY): 4500 total / 1200 RAG / 2-3 results
//   - Slower, may timeout on complex tasks
// ==============================

// qwen2.5:7b-instruct — optimized for CPU-first, handles larger context.
// Context budget is configurable via useAiSettingsStore.localContextChars.
export const LOCAL_POLICY: ModePolicy = {
  mode: 'local',
  maxContextChars: 10000, // Balanced for document analysis - qwen3.5:9b handles 10K chars well
  maxHistoryTurns: 6, // 6 turns = 3 full exchanges — enough for multi-step PM conversations
  summaryBudgetChars: 600,
  ragBudgetChars: 6000, // Increased from 2000 to allow more context for document analysis
  truncationThresholdChars: 9000,
  ttfConfig: { prefillTokPerSec: 15.0, bufferMs: 30_000, floorMs: 90_000 }, // Matches TTF_EMA minimum for consistent behavior
  maxResponseTokens: 1500,
  useThinking: false,
  compressHistory: true,
};

/**
 * CLOUD MODE POLICY — default google/gemini-3.1-flash-lite (OpenRouter) or
 * gemini-3.1-flash-lite (Gemini Direct). The exact id is user-configurable and
 * auto-migrated from retired 2.x/1.5 ids in cloudProviderFactory.initCloudServicesFromDB.
 *
 * Capabilities:
 * - GPU-accelerated, fast prefill
 * - Larger context window (1M tokens for Gemini)
 * - Network latency is the main constraint
 *
 * Optimizations:
 * - Larger context allowed
 * - More history included
 * - Quality over speed
 */
export const CLOUD_POLICY: ModePolicy = {
  mode: 'cloud',

  // Context limits — generous for GPU
  maxContextChars: 50000, // Much larger for cloud
  maxHistoryTurns: 10, // More conversation history
  summaryBudgetChars: 2000, // Detailed summaries OK
  ragBudgetChars: 15000, // Generous RAG for cloud

  // Truncation — minimal
  truncationThresholdChars: 40000, // Only truncate at 40K

  // Timeout — network-based
  ttfConfig: {
    prefillTokPerSec: 10000, // GPU is near-instant
    bufferMs: 5_000, // Just network latency
    floorMs: 10_000, // 10s minimum
  },

  // Response — generous
  maxResponseTokens: 4096, // Detailed responses OK

  // Options
  useThinking: true, // Enable thinking for quality
  compressHistory: false, // No need to compress
};

/**
 * HYBRID MODE POLICY
 *
 * Routes to local or cloud based on task:
 * - Simple chat → local (fast, cheap)
 * - Heavy doc analysis → cloud (needs context)
 */
export const HYBRID_POLICY: ModePolicy = {
  mode: 'hybrid',

  // Context limits — balanced
  maxContextChars: 25000, // Mid-range
  maxHistoryTurns: 6, // 6 turns — matches local for consistency across providers
  summaryBudgetChars: 1000, // Moderate summaries
  ragBudgetChars: 8000, // Mid-range RAG

  // Truncation — moderate
  truncationThresholdChars: 15000, // Truncate at 15K

  // Timeout — balanced (local = CPU-bound ~30 tok/s with overhead, cloud = near-instant GPU)
  ttfConfig: {
    prefillTokPerSec: 30.0, // Effective ~25-35 tok/s with app overhead
    bufferMs: 25_000, // Moderate buffer
    floorMs: 120_000, // 120s floor — matches observed ~60s + generous margin
  },

  // Response — moderate
  maxResponseTokens: 2048, // Balanced

  // Options
  useThinking: false, // Default off
  compressHistory: true, // Some compression
};

/**
 * Get the appropriate policy for a given mode and execution target.
 * For local mode, uses configurable context budget from settings.
 */
export function getModePolicy(aiProvider: string, isCloudExecution: boolean = false): ModePolicy {
  if (aiProvider === 'openrouter') {
    return CLOUD_POLICY;
  }
  if (aiProvider === 'hybrid') {
    return isCloudExecution ? CLOUD_POLICY : getLocalPolicy();
  }
  return getLocalPolicy();
}

/**
 * Get local policy with configurable context budget.
 * Reads from useAiSettingsStore if available, otherwise uses default.
 */
function readLocalContextChars(): number {
  try {
    const raw = localStorage.getItem('gunnars-ai-settings');
    if (!raw) return 8000;
    return (JSON.parse(raw)?.state?.localContextChars as number) || 8000;
  } catch {
    return 8000;
  }
}

export function getLocalPolicy(): ModePolicy {
  try {
    const budget = readLocalContextChars();

    // Use adaptive TTF floor calibrated from real measurements (via EMA in ttfEma.ts).
    // qwen3:4b in app: ~80 tok/s; typical TTF 0.7-6s warm, 10-15s cold.
    let adaptiveFloor = 45_000; // 45s default floor — conservative until EMA has enough data
    try {
      adaptiveFloor = getAdaptiveFloor();
    } catch {
      // ttfEma not available — use default
    }

    return {
      mode: 'local',
      maxContextChars: budget,
      maxHistoryTurns: 2,
      summaryBudgetChars: Math.floor(budget * 0.08),
      ragBudgetChars: Math.floor(budget * 0.28),
      truncationThresholdChars: Math.floor(budget * 0.85),
      // bufferMs covers cold load (~5-10s for 4B model) + KV cache alloc + output ramp-up.
      // 15s is sufficient for qwen3:4b; was 35s for the slower 9B model.
      ttfConfig: { prefillTokPerSec: 80.0, bufferMs: 15_000, floorMs: adaptiveFloor },
      maxResponseTokens: 1500,
      useThinking: false,
      compressHistory: true,
    };
  } catch {
    return LOCAL_POLICY;
  }
}

/**
 * Calculate TTF based on policy
 */
export function calcTtfFromPolicy(policy: ModePolicy, estimatedTokens: number): number {
  const { prefillTokPerSec, bufferMs, floorMs } = policy.ttfConfig;
  const prefillMs = Math.ceil(estimatedTokens / prefillTokPerSec) * 1000;
  return Math.max(floorMs, prefillMs + bufferMs);
}

// ============================================================================
// MODEL SELECTION FUNCTIONS
// ============================================================================

/**
 * Select model for a task.
 * Vision requests → vision model. Everything else → main model.
 * Single-brain architecture: no heavy/foreground split.
 */
export function selectChatModel(
  hint?: 'worker' | 'heavy' | 'vision',
  _hasDocContext?: boolean // ignored — single model handles all doc work
): string {
  if (hint === 'vision') return MODELS.vision;
  return MODELS.foreground;
}

/**
 * Get the keep_alive value for a specific model.
 * Returns -1 (indefinite) if the model is not in the lookup table.
 */
export function getModelKeepAlive(model: string): number {
  return MODELS.KEEP_ALIVE_BY_MODEL[model] ?? -1;
}

/**
 * Calculate TTF timeout for estimated context tokens.
 * Single profile — model parameter kept for API compatibility.
 */
export function calcTtfMs(_model: string, estimatedTokens: number): number {
  const { prefillTokPerSec, bufferMs, floorMs } = MODELS.TTF;
  const prefillMs = Math.ceil(estimatedTokens / prefillTokPerSec) * 1000;
  return Math.max(floorMs, prefillMs + bufferMs);
}

/**
 * Get generation limits for a specific mode.
 */
export function getGenerationLimits(mode: 'chat' | 'tool' | 'deep' | 'warmup') {
  return MODELS.LIMITS[mode];
}

/**
 * Context window configuration.
 */
export const CONTEXT_WINDOW = {
  maxContext: MODELS.DEFAULT_NUM_CTX,
  reservedForResponse: 1500,
  availableForPrompt: MODELS.DEFAULT_NUM_CTX - 1500,
} as const;

/**
 * Human-readable display name for a model string.
 */
export function getModelDisplayName(model: string): string {
  if (model === 'qwen3:4b-instruct-2507-q4_K_M') return 'Qwen3 4B (Main)';
  if (model === 'qwen3-vl:4b-instruct') return 'Qwen3-VL 4B (Vision)';
  if (model === 'maternion/LightOnOCR-2:1b') return 'LightOnOCR 1B (OCR)';
  if (model === 'nomic-embed-text:latest') return 'nomic-embed-text';
  return model;
}

/**
 * Model purpose types (backward compatibility).
 */
export type ModelPurpose =
  | 'chat'
  | 'tool'
  | 'analysis'
  | 'routing'
  | 'vision'
  | 'embedding'
  | 'reasoning'
  | 'classification'
  | 'image_analysis'
  | 'ocr'
  | 'text_extraction'
  | 'semantic_search';

/**
 * Check if a model string is a known registered model.
 */
export function isValidModel(model: string): boolean {
  return (
    Object.values(MODELS.KEEP_ALIVE_BY_MODEL).length > 0 && model in MODELS.KEEP_ALIVE_BY_MODEL
  );
}

/**
 * Check if a model is the main model.
 */
export function isForegroundModel(model: string): boolean {
  return model === MODELS.foreground;
}

/**
 * Check if a model requires thinking suppression (/no_think).
 * qwen3 family models default to thinking-enabled; gemma4 does not.
 */
export function needsThinkSuppressed(model: string): boolean {
  return model.startsWith('qwen3');
}

/**
 * Observability metrics for logging.
 */
export interface RequestMetrics {
  model: string;
  numCtx: number;
  promptTokens?: number;
  completionTokens?: number;
  ttftMs: number;
  totalLatencyMs: number;
  tokensPerSecond?: number;
  isJob: boolean;
  timestamp: string;
}

/**
 * Log request metrics for performance tuning.
 * Written to both the native console and the in-app log store so
 * metrics are visible in Settings → Logs even in production builds.
 */
export function logRequestMetrics(metrics: RequestMetrics): void {
  // Dynamic import avoids circular dependency (models ← ollamaService ← logStore)
  // useLogStore is a Zustand store so getState() is always synchronous.
  try {
    const ttft =
      metrics.ttftMs < 1000 ? `${metrics.ttftMs}ms` : `${(metrics.ttftMs / 1000).toFixed(1)}s`;
    const total =
      metrics.totalLatencyMs < 1000
        ? `${metrics.totalLatencyMs}ms`
        : `${(metrics.totalLatencyMs / 1000).toFixed(1)}s`;
    const tps = metrics.tokensPerSecond ? ` · ${metrics.tokensPerSecond.toFixed(1)} tok/s` : '';
    const summary = `${metrics.model} — TTFT ${ttft} · total ${total}${tps}`;
    useLogStore.getState().push('info', '[OllamaMetrics]', summary, {
      promptTokens: metrics.promptTokens,
      completionTokens: metrics.completionTokens,
      isJob: metrics.isJob,
    });
  } catch {
    // Fallback: store not available (test environment, SSR)
    console.log('[OllamaMetrics]', JSON.stringify(metrics));
  }
}
