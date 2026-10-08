/**
 * Artifact-CREATE diagnostic capture — the decisive bytes for ONE create.
 *
 * WHY THIS EXISTS
 * The v3.79.23 create proof reached execution and refused with
 * `repair_parse_failed`, and the exact native `create_artifact` arguments could
 * not be reconstructed afterwards. The edit path already had this capture
 * (`editDiagnostic.ts`); the create path had none. This is its counterpart: it
 * retains the raw native create arguments and every deterministic step that acted
 * on them, so the NEXT run can be diagnosed from evidence rather than by
 * elimination.
 *
 * SAFETY / SCOPE (the same contract as `editDiagnostic.ts`)
 *   • OFF BY DEFAULT. Nothing is captured unless `globalThis.__GN_ARTIFACT_DIAG__`
 *     is `true` (the release/live-proof harness sets it in-process before the
 *     turn). Ordinary production retains NO document content.
 *   • IN MEMORY ONLY, bounded ring. The app never writes these traces to disk or
 *     the database; the harness reads the ring and writes its own file under the
 *     acceptance temp directory.
 *   • FIXTURE DATA ONLY. Full raw content is retained only under the explicit
 *     isolated test/certification gate, where the input is synthetic fixture
 *     data — never real user documents.
 *   • NO SECRETS. Only the create tool arguments and the deterministic decisions
 *     about them are captured — never headers, API keys, tokens or history.
 */

export interface ArtifactCreateRepairStep {
  attempted: boolean;
  /** Why repair was NOT attempted, when it wasn't. */
  reason?: string;
  /** The exact structure handed to the ONE bounded repair call. */
  input?: unknown;
  /** The model's raw repair reply (string), when a call was made. */
  rawReply?: string;
  /** The parsed repair reply, when it parsed. */
  output?: unknown;
  /** `parse_error` | `parsed` | `error_object` | `no_structure` | `unavailable` | `not_attempted`. */
  parseResult?: string;
  code?: string;
  message?: string;
  /** Phase 11 — the repair subcall's reasoning/budget accounting. */
  requestedReasoning?: string | null;
  effectiveReasoning?: string | null;
  finishReason?: string;
  usage?: { completionTokens?: number; reasoningTokens?: number } | null;
  budget?: { desiredVisibleBudget: number; reasoningReserve: number; effectiveTotalBudget: number } | null;
}

export interface ArtifactCreateFinalStep {
  ok: boolean;
  /** The canonical block types that reached the executor, when it applied. */
  blockTypes?: string[];
  blockCount?: number;
  /** A repair-terminal code, when the pipeline refused. */
  refusalCode?: string;
  /** The exact refusal sentence shown to the model. */
  refusalReason?: string;
}

export interface ArtifactCreateTrace {
  version: 1;
  at: number;
  operation: 'create_artifact';
  provider?: string;
  model?: string;
  /** The EXACT model-supplied create arguments, before normalization. */
  rawArgs?: unknown;
  /** The `blocks` field of `rawArgs`, captured explicitly. */
  rawBlocks?: unknown;
  /** A coarse SHAPE descriptor of the raw arguments (v9 Phase A diagnostic). */
  shape?: string;
  /** Top-level key NAMES of the create arguments. */
  topLevelKeys?: string[];
  blockCount?: number;
  /** The model's own block type names, in order. */
  blockTypes?: string[];
  normalization?: {
    classification?: string;
    message?: string;
    issues?: string[];
    rawItems?: number;
    blocks?: number;
    idsAssigned?: number;
    shapesRead?: number;
  };
  repair?: ArtifactCreateRepairStep | null;
  final?: ArtifactCreateFinalStep;
  execution?: { reached: boolean; readback?: boolean; artifactId?: string };
}

const MAX_TRACES = 20;
/** Per-trace payload clamp, so one runaway document cannot exhaust memory. */
const MAX_FIELD_CHARS = 512_000;

const traces: ArtifactCreateTrace[] = [];

function enabled(): boolean {
  try {
    return (globalThis as any).__GN_ARTIFACT_DIAG__ === true;
  } catch {
    return false;
  }
}

/** Deep, bounded clone — keeps the trace independent of anything mutated later. */
function boundedClone(value: unknown): unknown {
  try {
    const json = JSON.stringify(value);
    if (json === undefined) return value;
    if (json.length > MAX_FIELD_CHARS) return json.slice(0, MAX_FIELD_CHARS) + '…[truncated]';
    return JSON.parse(json);
  } catch {
    return undefined;
  }
}

/**
 * A coarse, content-free SHAPE descriptor of the raw create arguments (v9 Phase
 * A): `array`, `object:blocks`, `object:<key1+key2>`, `object:empty`, or the
 * primitive typeof. Never carries a document value — key names only.
 */
export function artifactDraftShapeOf(raw: unknown): string {
  if (Array.isArray(raw)) return 'array';
  if (raw && typeof raw === 'object') {
    const keys = Object.keys(raw as Record<string, unknown>);
    if (Array.isArray((raw as any).blocks)) return 'object:blocks';
    if (keys.length === 0) return 'object:empty';
    return `object:${keys.slice(0, 3).join('+')}`;
  }
  return typeof raw;
}

/** Top-level key NAMES of the create arguments (bounded, names only). */
export function createArgKeys(args: unknown): string[] {
  if (!args || typeof args !== 'object' || Array.isArray(args)) return [];
  return Object.keys(args as Record<string, unknown>).slice(0, 32);
}

/**
 * The model's own block type names, in order. Reads the RAW (model-shaped) block
 * list, so it records what the model wrote — not what the reader made of it.
 */
export function rawBlockTypeNames(raw: unknown, cap = 64): string[] {
  const list = Array.isArray(raw)
    ? raw
    : raw && typeof raw === 'object' && Array.isArray((raw as any).blocks)
      ? ((raw as any).blocks as unknown[])
      : [];
  const out: string[] = [];
  for (const item of list) {
    if (out.length >= cap) break;
    if (typeof item === 'string') {
      out.push('string');
      continue;
    }
    if (item && typeof item === 'object') {
      const t = (item as Record<string, unknown>).type;
      out.push(typeof t === 'string' && t.trim() ? t.trim() : '(untyped)');
      continue;
    }
    out.push('(invalid)');
  }
  return out;
}

/** Canonical block type names of an already-normalized block list. */
export function canonicalBlockTypeNames(blocks: unknown, cap = 256): string[] {
  if (!Array.isArray(blocks)) return [];
  return blocks
    .slice(0, cap)
    .map((b) => (b && typeof b === 'object' && typeof (b as any).type === 'string' ? (b as any).type : '(invalid)'));
}

/**
 * Map a repair outcome's terminal code to the diagnostic parse-result vocabulary
 * (`parse_error` | `parsed` | `error_object` | `no_structure` | `unavailable` |
 * `not_attempted`). ONE mapping, shared by the production create path, the edit
 * path and the capability runner, so a truthful `repair_cannot_convert` is
 * reported as `error_object` everywhere and never as a parse failure.
 */
export function repairParseResultOf(attempt: { code: string; repairedStructure?: unknown }): string {
  if (attempt.code === 'repair_unavailable') return 'unavailable';
  if (attempt.code === 'repair_cannot_convert') return 'error_object';
  if (attempt.code === 'repair_parse_failed') return 'parse_error';
  if (attempt.repairedStructure === undefined) return 'no_structure';
  return 'parsed';
}

/**
 * Start a trace. Returns `null` (and costs nothing) when diagnostics are off, so
 * every capture call site is a no-op in production.
 */
export function beginArtifactCreateTrace(seed: Partial<ArtifactCreateTrace>): ArtifactCreateTrace | null {
  if (!enabled()) return null;
  return {
    version: 1,
    at: Date.now(),
    operation: 'create_artifact',
    ...seed,
  };
}

/** Retain a finished trace in the bounded ring. No-op when diagnostics are off. */
export function finishArtifactCreateTrace(trace: ArtifactCreateTrace | null): ArtifactCreateTrace | null {
  if (!trace || !enabled()) return trace;
  const bounded: ArtifactCreateTrace = {
    ...trace,
    rawArgs: boundedClone(trace.rawArgs),
    rawBlocks: boundedClone(trace.rawBlocks),
    repair: trace.repair
      ? {
          ...trace.repair,
          input: boundedClone(trace.repair.input),
          output: boundedClone(trace.repair.output),
          rawReply:
            typeof trace.repair.rawReply === 'string' && trace.repair.rawReply.length > MAX_FIELD_CHARS
              ? trace.repair.rawReply.slice(0, MAX_FIELD_CHARS) + '…[truncated]'
              : trace.repair.rawReply,
        }
      : trace.repair,
  };
  traces.push(bounded);
  if (traces.length > MAX_TRACES) traces.splice(0, traces.length - MAX_TRACES);
  return bounded;
}

/** The ring, oldest first — the live harness's read path. */
export function artifactCreateTraces(): ArtifactCreateTrace[] {
  return traces.map((t) => boundedClone(t) as ArtifactCreateTrace);
}

export function clearArtifactCreateTraces(): void {
  traces.length = 0;
}

declare global {
  // eslint-disable-next-line no-var
  var __GN_ARTIFACT_DIAG__: boolean | undefined;
  // eslint-disable-next-line no-var
  var __gnArtifactCreateDiag:
    | { version: number; enabled: () => boolean; traces: () => ArtifactCreateTrace[] }
    | undefined;
}

/** Expose the ring read-only for the harness. A getter, never the array. */
export function installArtifactCreateDiagnostics(): void {
  try {
    (globalThis as any).__gnArtifactCreateDiag = {
      version: 1,
      enabled,
      traces: artifactCreateTraces,
    };
  } catch {
    // A page that refuses the global loses the harness read path, not the app.
  }
}
