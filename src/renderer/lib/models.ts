/**
 * Model Configuration — Single-Brain Architecture
 *
 * MODEL ROLES:
 *   main        qwen3.5:4b   — one always-live brain for ALL non-vision/non-embedding work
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
 * PREFILL SPEEDS (CPU — llama-bench pp512/tg128, Core Ultra 7 255U, single-channel DDR5-5600):
 *   qwen3.5:4b (Q4_K_M) → 34.5 tok/s prefill, 10.0 tok/s generation, ~3s cold load.
 *                Measured at --threads 8, which is the tuned value: this is a 2P+8E+2LP-E
 *                part, and using all 12 physical cores dropped it to 26.7/7.5. See
 *                optimal_thread_count() in llama_server_manager.rs for the full sweep.
 *                A 15W laptop part throttles under sustained load — a turn measured right
 *                after 40 min of benchmarking fell to 19.7/3.1, so treat these as
 *                unthrottled figures and keep TTF budgets conservative.
 *                Q5_K_M was measured too and rejected: 19.5/6.8 (-43% prefill) for a
 *                marginal quality gain.
 *                Recommended: temp=0.7, top_p=0.8, top_k=20, repeat_penalty=1.0.
 *                Thinking is ON in the Qwen3.5 chat template — llama-server is launched with
 *                `--reasoning off` to suppress it. See src-tauri/src/constants.rs.
 *   DEPTH: prefill degrades gently with context — pp512 35.4, pp2048 32.4, pp4096 28.3.
 *                Deep context is NOT the bottleneck; the one-time cold prefill of a large
 *                fixed prefix is. tg128 stays 9.95 regardless.
 *   REAL TURNS (llama-server, 824-token agent prompt + 6 tools, measured end-to-end):
 *                cold prefix ~40s; warm prefix (system+tools cached) ~11.5s per tool call.
 *                Prefix caching is doing most of the work — keep system prompts STABLE.
 *   Previous main model qwen3:4b-instruct-2507 measured 46.2 / 12.9 on the same bench; the
 *   ~25% cost buys a full model generation (notably much stronger Icelandic).
 *   qwen3-vl   → ~50 tok/s prefill   (via ingest_worker Rust path)
 *   LightOCR   → ~200 tok/s prefill  (tiny 1B model, near-instant)
 */

import { getAdaptiveFloor } from './ttfEma';
import { useLogStore } from '../store/useLogStore';

export const MODELS = {
  // ── PRIMARY MODEL ───────────────────────────────────────────────────────────

  /**
   * MAIN MODEL — qwen3.5:4b
   * Handles: ALL non-vision, non-embedding intelligence.
   *   chat, tool calls, CRUD, routing, summaries, catch-up, notebook Q&A,
   *   document analysis, synthesis, dashboard intelligence, history compression.
   * Always resident (keep_alive=-1). The single always-live assistant brain.
   * Measured 34.5 tok/s prefill / 10.0 tok/s generation (Q4_K_M, --threads 8) on 32GB CPU, no GPU.
   */
  foreground: 'qwen3.5:4b' as const,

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

  default: 'qwen3.5:4b' as const,
  chat: 'qwen3.5:4b' as const,
  tool: 'qwen3.5:4b' as const,
  analysis: 'qwen3.5:4b' as const, // single model handles this now
  heavy: 'qwen3.5:4b' as const, // legacy alias → main model
  primary: 'qwen3.5:4b' as const,
  medium: 'qwen3.5:4b' as const,
  standard: 'qwen3.5:4b' as const,
  router: 'qwen3.5:4b' as const,
  fast: 'qwen3.5:4b' as const,
  worker: 'qwen3.5:4b' as const,
  tesseractOcr: 'maternion/LightOnOCR-2:1b' as const,

  // ── PER-MODEL KEEP_ALIVE (seconds) ─────────────────────────────────────────
  // -1 = indefinite residency. Positive = TTL in seconds after last use.

  KEEP_ALIVE_BY_MODEL: {
    'qwen3.5:4b': -1, // main: always resident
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
    // qwen3.5:4b at ~30 tok/s: 2-PDF context ~4000 tokens (docs + instructions + history)
    // → ~133s prefill + 15s buffer. But with map-reduce staged analysis, each
    // individual stage is smaller. 300s floor covers worst-case single-pass + think block.
    ttfFloorMs: 300_000, // 300s floor — 5 min to handle multi-doc + conversation history + think blocks
  } as const,

  // ── GENERATION LIMITS by mode ────────────────────────────────────────────
  // qwen3.5:4b HuggingFace recommended params:
  //   temperature=0.7, top_p=0.8, top_k=20, repeat_penalty=1.0 (disabled), min_p=0
  //   stop=["<|im_start|>","<|im_end|>"] — prevents runaway generation past EOS
  // tool tier stays at 0.2 — routing/classification must be deterministic.
  LIMITS: {
    chat: {
      num_predict: 2000,
      temperature: 0.7, // Qwen3.5 non-thinking recommended
      top_p: 0.8, // HF recommended (was 0.95)
      top_k: 20, // HF recommended ✓
      repeat_penalty: 1.0, // disabled — Qwen3.5 recommends presence_penalty instead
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
  // qwen3.5:4b Q4_K_M on CPU (32GB, single-channel DDR5, no GPU): 34.5 tok/s prefill measured.
  // Cold load ~3s. Uses a conservative 30 tok/s to absorb thermal throttling.
  // Token estimate conservatively double-counts system prompt to avoid premature fallback.
  // Formula: max(floorMs, ceil(tokens/prefillTokPerSec)*1000 + bufferMs)
  // Example: 1500 tokens → max(45s, ceil(1500/30)s + 15s) = max(45s, 65s) = 65s.
  // Doc analysis: separate 90s floor applied in agentController when isHeavyTier=true.
  TTF: {
    prefillTokPerSec: 30.0, // Measured qwen3.5:4b Q4_K_M: 34.5 unthrottled, 19.7 when hot.
    // 30 is deliberately conservative — a low value LENGTHENS the timeout, so a throttled
    // machine does not trip a premature fallback. ttfEma.ts calibrates the floor from reality.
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
  compressHistory: boolean; // Aggressively compress conversation history
}

/**
 * Chars the assembled Atlas directive occupies on local (identity + standards +
 * behaviour + surface + generated tool catalogue), rounded up from the measured
 * size. `atlasPrompt.test.ts` fails if the directive grows past this, so the
 * number cannot drift the way the old hand-written budgets did. Raise it WITH
 * DEFAULT_LOCAL_CONTEXT_CHARS so the slack above the reserve stays constant —
 * that slack is the RAG/summary budget, and quietly eating it to fit more tool
 * signatures trades the user's documents for the catalogue.
 */
/*
 * Raised 14500 -> 16500 when the local tool set gained correspondence,
 * reminders, entity links and project analysis (see LOCAL_TOOL_NAMES). The
 * full catalogue is now 7,510 chars and the assembled directive 14,974, so the
 * old reserve was genuinely exceeded — the guard said so, by name, which is why
 * it exists.
 *
 * The cost is NOT paid on every turn any more. `atlasRuntime/toolSelection.ts`
 * narrows the catalogue to the turn's own registers, and measured over twenty
 * realistic PM requests 17 of 20 send 620-1,900 chars rather than the full set.
 * The reserve now bounds the FALLBACK — a broad "hver er staðan?" with no
 * register named — not the common case.
 *
 * Raised 16500 -> 17000 when `project_pulse` registered as the third Skill and
 * its routing block pushed the assembled directive to 16,751. Same rule as
 * before, and the guard again said so by name: the reserve moved WITH
 * DEFAULT_LOCAL_CONTEXT_CHARS, so the 2,000-char slack above it — the
 * RAG/summary budget — is unchanged.
 *
 * Raised 17000 -> 19500 for the assistant-senses pass: the chat catalogue gained
 * `check_calendar`, `sync_calendar`, `review_communications` and
 * `list_atlas_activity`, and `atlas_behaviour.md` gained the incoming-information
 * playbook (memory → freshness → sense → ingest → analyse → report). The
 * assembled directive measured 18,946 and the guard again named the figure.
 * Lockstep as always: the slack stays exactly 2,000.
 *
 * Raised 19500 -> 22000 for the assistant-memory pass (3.67.0): the local
 * catalogue gained `search_communications`, `list_open_loops`,
 * `resolve_open_loop` and `add_project_alias`, and `atlas_behaviour.md` gained
 * the "finding one thing, and remembering it" playbook. The assembled directive
 * measured 21,443 and the guard named it. The slack above the reserve is STILL
 * exactly 2,000.
 *
 * Raised 22000 -> 22500 for the meeting-minutes attachment pass: the local
 * catalogue gained `attach_meeting_minutes`, so the assembled directive measured
 * 22,062 and the guard named it. Lockstep again — the slack stays exactly 2,000.
 *
 * Raised 22500 -> 23000 for 3.79.30 (Atlas Master Phase 0+1): the local
 * catalogue gained `update_meeting_minutes`, `list_coordination_readiness` and
 * `upsert_coordination_readiness`, and the assembled directive measured 22,669.
 * Lockstep again — the slack above the reserve is STILL exactly 2,000.
 *
 * Raised 23000 -> 24000 for grounded current-state answers (2026-11-03): the
 * behaviour layer gained the rule that a record may not be reported absent
 * without the application's read. The assembled directive measured 23,520.
 * Lockstep again — the slack above the reserve is STILL exactly 2,000.
 */
export const LOCAL_DIRECTIVE_RESERVE_CHARS = 24000;

/**
 * Default local conversation budget. Must leave room for the directive above
 * plus the user's message — an 8000-char budget could not hold the directive at
 * all, which is what silently truncated every local turn before.
 *
 * Moves in lockstep with the reserve: the slack between them (2,000) IS the
 * RAG/summary budget, and letting the catalogue eat it would trade the user's
 * documents for tool signatures.
 */
export const DEFAULT_LOCAL_CONTEXT_CHARS = 26000;

/** Slider bounds in Settings -> AI. Below MIN the directive cannot fit. */
export const LOCAL_CONTEXT_CHARS_MIN = 24000;
export const LOCAL_CONTEXT_CHARS_MAX = 30000;

/**
 * LOCAL MODE POLICY — qwen3.5:4b on CPU
 *
 * Measured with llama-bench (Q4_K_M, Core Ultra 7 255U, single-channel DDR5-5600):
 * - Prefill: 34.5 tok/s unthrottled, ~20 tok/s when thermally throttled
 * - Generation: 10.0 tok/s unthrottled, ~3 tok/s worst-case throttled
 * - Cold load: ~3s (mmap, warm page cache)
 * - Context window: 262K native (we use 16384 — see DEFAULT_NUM_CTX)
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
  maxContextChars: DEFAULT_LOCAL_CONTEXT_CHARS, // fallback only — getLocalPolicy() reads the user's setting
  maxHistoryTurns: 6, // 6 turns = 3 full exchanges — enough for multi-step PM conversations
  summaryBudgetChars: 600,
  ragBudgetChars: 6000, // Increased from 2000 to allow more context for document analysis
  truncationThresholdChars: 9000,
  ttfConfig: { prefillTokPerSec: 15.0, bufferMs: 30_000, floorMs: 90_000 }, // Matches TTF_EMA minimum for consistent behavior
  maxResponseTokens: 1500,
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
    if (!raw) return DEFAULT_LOCAL_CONTEXT_CHARS;
    return (
      (JSON.parse(raw)?.state?.localContextChars as number) || DEFAULT_LOCAL_CONTEXT_CHARS
    );
  } catch {
    return DEFAULT_LOCAL_CONTEXT_CHARS;
  }
}

export function getLocalPolicy(): ModePolicy {
  try {
    const budget = readLocalContextChars();

    // Use adaptive TTF floor calibrated from real measurements (via EMA in ttfEma.ts).
    // qwen3.5:4b in app: ~34.5 tok/s prefill unthrottled, ~20 when hot; cold load ~3s.
    let adaptiveFloor = 45_000; // 45s default floor — conservative until EMA has enough data
    try {
      adaptiveFloor = getAdaptiveFloor();
    } catch {
      // ttfEma not available — use default
    }

    // The Atlas directive is a fixed cost on every local turn. Deriving RAG and
    // summary budgets from the TOTAL budget (as this used to) double-counted it
    // and pushed the assembled prompt past the limit on every request. Spend
    // only the slack that is genuinely left over.
    const variable = Math.max(1500, budget - LOCAL_DIRECTIVE_RESERVE_CHARS);

    return {
      mode: 'local',
      maxContextChars: budget,
      maxHistoryTurns: 2,
      summaryBudgetChars: Math.floor(variable * 0.15),
      ragBudgetChars: Math.floor(variable * 0.5),
      truncationThresholdChars: Math.floor(budget * 0.85),
      // bufferMs covers cold load (~5-10s for 4B model) + KV cache alloc + output ramp-up.
      // 15s is sufficient for the 4B class; was 35s for the slower 9B model.
      ttfConfig: { prefillTokPerSec: 30.0, bufferMs: 15_000, floorMs: adaptiveFloor },
      maxResponseTokens: 1500,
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
  if (model === 'qwen3.5:4b') return 'Qwen3.5 4B (Main)';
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
  /**
   * What KIND of request this was, when `isJob` is not specific enough.
   *
   * `warmup` exists because the local foreground model is loaded and pinged on
   * startup, and that generation was recorded as `request_type: 'chat'`. A
   * cloud-acceptance harness reading the ledger therefore saw a local
   * `llamacpp/qwen3.5:4b` "chat" row in a run where no local chat turn ever
   * happened, and could mis-classify a readiness warmup as a silent cloud
   * fallback. It is a real local generation, but it is not a chat request.
   */
  requestType?: 'chat' | 'background' | 'warmup';
  timestamp: string;
  /**
   * The request's real outcome. Omitted means SUCCESS — every caller that
   * predates the field reported only completed requests, and keeping that
   * default preserves their meaning.
   *
   * B2 reliability remediation: a timed-out, cancelled or empty stream used to
   * be written to `ai_model_performance` as `success: true` because this
   * function hardcoded it. The AI requests panel then reported exactly the
   * failures it exists to diagnose as successful completions.
   */
  success?: boolean;
  /** Why the request failed. Empty/omitted for a successful request. */
  errorMessage?: string;
}

/**
 * Log request metrics for performance tuning.
 *
 * Written to the in-app log store AND to the AI performance table, so a LOCAL
 * turn shows up in Settings → "Nýlegar AI-fyrirspurnir" alongside cloud ones.
 *
 * It did not before. `ai:performanceCreate` had exactly one caller —
 * `aiPerformanceTracker`, imported by `cloudProviderFactory` and nothing else —
 * so that panel could only ever show CLOUD requests, while its title says "AI
 * requests" without qualification. A user in local or hybrid mode therefore saw
 * a list containing nothing but the header status dot's 5-minutely health check
 * and reasonably concluded Atlas was not running, or that everything was going
 * to the cloud. Both wrong, and the panel gave no way to tell.
 *
 * `calculateOllamaTokens` had been written for exactly this and wired to
 * nothing — the same "built but nothing reaches it" pattern this codebase keeps
 * finding. This is the hook it was waiting for: three local completion sites
 * already call `logRequestMetrics`, so they all gain the row at once.
 *
 * Recording is fire-and-forget: observability must never break generation.
 */
export function requestTypeOf(
  metrics: Pick<RequestMetrics, 'isJob' | 'requestType'>
): 'chat' | 'background' | 'warmup' {
  return metrics.requestType ?? (metrics.isJob ? 'background' : 'chat');
}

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

  // Make the local turn visible in the AI requests panel.
  void (async () => {
    try {
      const { tauriAdapter } = await import('./tauriAdapter');
      // Dynamic: aiRouting imports MODELS from this file, so a static import
      // back would be a cycle and MODELS would be undefined at eval time.
      const { modelBackend } = await import('./aiRouting');
      await tauriAdapter.invoke('ai:performanceCreate', {
        model_name: metrics.model,
        // The backend the model actually ran on — `aiRouting.modelBackend` owns
        // this mapping, so the panel distinguishes llama.cpp from Ollama rather
        // than lumping both under "local".
        provider: modelBackend(metrics.model),
        response_time_ms: metrics.totalLatencyMs,
        tokens_used: (metrics.promptTokens ?? 0) + (metrics.completionTokens ?? 0) || undefined,
        // Local inference has no marginal cost. Recording 0 rather than omitting
        // it keeps the panel's cost column honest: local really is free, and a
        // blank would read as "unknown".
        cost_usd: 0,
        // B2 reliability remediation: the caller states the outcome. A timeout,
        // cancellation or empty response must never be a successful completion.
        success: metrics.success ?? true,
        ...(metrics.errorMessage ? { error_message: metrics.errorMessage } : {}),
        request_type: requestTypeOf(metrics),
      });
    } catch {
      // Observability must never break generation.
    }
  })();
}
