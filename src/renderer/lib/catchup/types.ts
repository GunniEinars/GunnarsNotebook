/**
 * CatchUp Types — Dual-Profile Architecture
 *
 * Defines types for local and cloud CatchUp handlers with explicit
 * contracts for each execution path.
 */

/**
 * CatchUp execution mode
 */
export type CatchUpMode = 'local' | 'cloud';

/**
 * CatchUp execution policy — defines limits and behavior
 */
export interface CatchUpPolicy {
  mode: CatchUpMode;

  // Input limits
  maxInputChars: number;
  maxAttachedFiles: number;

  // Output limits
  maxOutputTokens: number;
  maxActions: number;

  // Extraction behavior
  extractionMode: 'top3' | 'exhaustive' | 'prioritized' | 'simple';
  allowMultiCategory: boolean; // Multiple action types (tasks + events + notes)
  allowSummary: boolean; // Generate summary note
  allowExhaustiveExtraction: boolean;

  // Continuation
  continuationSupported: boolean;
  maxBatches: number;

  // Performance
  targetLatencyMs: number;
  timeoutMs: number;
}

/**
 * Local CatchUp policy — the local main model (4B params, 16K ctx used, always-resident)
 *
 * The current 4B main model is materially stronger than the 9B it replaced:
 * - Reliably follows multi-item extraction instructions
 * - Handles tasks, events, AND notes in one pass
 * - 128K context — 4000 chars is trivial
 * - Generates correct status/dueDate/priority fields
 */
export const LOCAL_CATCHUP_POLICY: CatchUpPolicy = {
  mode: 'local',

  // Input limits — 8000 chars covers most meeting notes comfortably (the local main model handles 8K easily)
  maxInputChars: 8000,
  maxAttachedFiles: 1,

  // Output limits — enough for a full meeting extraction
  maxOutputTokens: 800,
  maxActions: 10,

  // Extraction behavior — full multi-category like cloud
  extractionMode: 'prioritized',
  allowMultiCategory: true,
  allowSummary: true,
  allowExhaustiveExtraction: false,

  // Continuation — not needed for typical meeting notes
  continuationSupported: false,
  maxBatches: 1,

  // Performance — honest about CPU TTF (~50-60s)
  targetLatencyMs: 60000,
  timeoutMs: 90000,
};

/**
 * Cloud CatchUp policy — rich capabilities for cloud models
 *
 * Design principles:
 * - Large input (50K chars)
 * - Unlimited actions
 * - Full exhaustive extraction
 * - Rich summaries
 * - Multiple action categories
 */
export const CLOUD_CATCHUP_POLICY: CatchUpPolicy = {
  mode: 'cloud',

  // Input limits
  maxInputChars: 50000,
  maxAttachedFiles: 10,

  // Output limits
  maxOutputTokens: 4096,
  maxActions: Infinity,

  // Extraction behavior
  extractionMode: 'exhaustive',
  allowMultiCategory: true,
  allowSummary: true,
  allowExhaustiveExtraction: true,

  // Continuation
  continuationSupported: false,
  maxBatches: 1,

  // Performance
  targetLatencyMs: 10000,
  timeoutMs: 60000,
};

/**
 * Extracted CatchUp item
 */
export interface CatchUpItem {
  type: 'task' | 'event' | 'note';
  title: string;
  priority?: 'urgent' | 'high' | 'medium' | 'low';
  status?: 'todo' | 'in_progress' | 'done';
  date?: string;
  assignee?: string;
  content?: string;
  /**
   * Model confidence 0–1.
   * >= 0.75 → auto-execute; < 0.75 → surface in review queue.
   * Defaults to 1.0 if the model doesn't emit a confidence field.
   */
  confidence?: number;
}

/**
 * CatchUp result
 */
export interface CatchUpResult {
  mode: CatchUpMode;
  items: CatchUpItem[];
  summaryNote?: {
    title: string;
    content: string;
  };
  continuationToken?: string; // For local mode to continue to next batch
  hasMore: boolean; // Indicates more items exist
  processingTimeMs: number;
  truncated: boolean;
  truncationReason?: string;
}

/**
 * An image attached to a CatchUp session.
 * base64 is the raw base64 string (no data-URL prefix) suitable for Ollama.
 * dataUrl is the full data URL (data:image/...;base64,...) for display and OpenRouter.
 */
export interface AttachedImage {
  id: string;
  name: string;
  mimeType: string;
  base64: string;
  dataUrl: string;
}

/**
 * CatchUp input
 */
export interface CatchUpInput {
  content: string;
  attachedFiles?: Array<{
    name: string;
    content: string;
  }>;
  attachedImages?: AttachedImage[];
  projectContext?: {
    projectId?: string;
    projectName?: string;
  };
  today?: string;
  abortSignal?: AbortSignal;
  /**
   * P1-02: `interactive` only from the CatchUp UI. A headless caller (the chat
   * controller) must reuse a live turn authorization or uses the local handler.
   */
  surface?: 'interactive' | 'headless';
  authorization?: import('../cloudConsent').TurnCloudAuthorization | null;
}

/**
 * CatchUp handler interface
 */
export interface ICatchUpHandler {
  readonly policy: CatchUpPolicy;

  /**
   * Execute CatchUp with the given input
   */
  execute(input: CatchUpInput): Promise<CatchUpResult>;

  /**
   * Continue to next batch (local mode only)
   */
  continue?(token: string, input: CatchUpInput): Promise<CatchUpResult>;
}

/**
 * Routing decision
 */
export interface CatchUpRoutingDecision {
  mode: CatchUpMode;
  handler: ICatchUpHandler;
  policy: CatchUpPolicy;
  reason: string;
}
