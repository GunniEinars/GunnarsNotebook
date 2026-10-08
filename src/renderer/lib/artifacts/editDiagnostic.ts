/**
 * Artifact-edit diagnostic capture — the exact decision trail for ONE edit.
 *
 * WHY THIS EXISTS
 * The 3.79.6 certification Attempt 1 failed with `repair_content_changed` and the
 * exact raw model payload could not be reconstructed afterwards: the structure
 * telemetry (`compatTelemetry.ts`) records counts, codes and key NAMES by design
 * and nothing else, its ring is in-memory and gone when the app exits, the in-app
 * log store persists nothing, and the release harness never read it. The shape had
 * to be established by elimination. This module closes that gap for the NEXT run:
 * it retains the raw action payload and every deterministic step that acted on it.
 *
 * SAFETY / SCOPE
 *   • OFF BY DEFAULT. Nothing is captured unless `globalThis.__GN_ARTIFACT_DIAG__`
 *     is set to `true` (the release harness sets it in the page before the turn),
 *     so production behaviour is byte-for-byte unchanged when it is absent.
 *   • IN MEMORY ONLY, bounded ring. The app never writes these traces to disk or
 *     to the database; the release harness reads the ring and writes its own
 *     file under the acceptance temp directory. The production database is never
 *     touched.
 *   • NO SECRETS. Only the artifact-edit tool arguments and the deterministic
 *     decisions about them are captured — never headers, API keys, tokens or
 *     conversation history.
 */

export interface ArtifactEditEchoStep {
  /** Was the whole-document-echo converter offered the payload? */
  considered: boolean;
  result: 'not_echo' | 'accepted' | 'refused';
  /** The converter's deterministic refusal reason, when it refused. */
  reason?: string;
  /** Coarse shape of the payload the converter saw. */
  representation?: string;
  /** Number of items in the payload's block list (0 when none was found). */
  blockCount?: number;
  /** How many of those items carried a recoverable block id. */
  carriedIds?: number;
  /** Number of derived insert operations when the echo was accepted. */
  derivedOps?: number;
}

export interface ArtifactEditReadStep {
  ok: boolean;
  code?: string;
  message?: string;
  opCount?: number;
}

export interface ArtifactEditFingerprintStep {
  preserved?: boolean;
  changed?: number;
  truncated?: boolean;
  beforeCount?: number;
  afterCount?: number;
  /** The token sequence the guard compared — document content, diagnostic only. */
  baseline?: string[];
  result?: string[];
}

export interface ArtifactEditRepairStep {
  attempted: boolean;
  /** Why repair was NOT attempted, when it wasn't. */
  reason?: string;
  /** The exact structure handed to the ONE bounded repair call. */
  input?: unknown;
  /** The model's raw repair reply (string), when a call was made. */
  rawReply?: string;
  /** The parsed repair reply, when it parsed. */
  output?: unknown;
  /** `parse_error` | `parsed` | `error_object` | `unavailable`. */
  parseResult?: string;
  code?: string;
  message?: string;
  changedTokens?: number;
  fingerprint?: ArtifactEditFingerprintStep;
}

export interface ArtifactEditFinalStep {
  ok: boolean;
  /** The canonical operations that reached the executor, when it applied. */
  ops?: unknown;
  /** `repair_content_changed`, `repair_retargeted`, … when it refused. */
  refusalCode?: string;
  /** The exact refusal sentence shown to the model. */
  refusalReason?: string;
  /**
   * The final canonical synthetic state (v9 Phase A): `applied` when the
   * canonical operations reached the executor, `refused` when the pipeline
   * deterministically refused. A coarse, content-free verdict.
   */
  canonicalState?: 'applied' | 'refused';
}

export interface ArtifactEditTrace {
  version: 1;
  at: number;
  operation: 'edit_artifact';
  provider?: string;
  model?: string;
  target?: {
    artifactId?: string;
    projectId?: string;
    revisionNumber?: number;
    blockCount?: number;
  };
  /** The EXACT model-supplied tool arguments, before normalization. */
  rawArgs?: unknown;
  /** The `ops` field of `rawArgs`, captured explicitly. */
  rawOps?: unknown;
  /**
   * A coarse descriptor of the raw edit TARGET FORM (v9 Phase A): `array`,
   * `object:ops`, `object:operations`, `whole_document`, `keyed`, … Describes
   * the CURRENT edit form; EditIntent is deliberately NOT implemented in Phase A.
   */
  targetForm?: string;
  /** The canonical operations the readers produced, when the patch read through. */
  normalizedOps?: unknown;
  /** Validation issue messages from the reader (bounded, content-free). */
  validationIssues?: string[];
  echo?: ArtifactEditEchoStep;
  read?: ArtifactEditReadStep;
  repair?: ArtifactEditRepairStep | null;
  final: ArtifactEditFinalStep;
}

const MAX_TRACES = 20;
/** Per-trace payload clamp, so one runaway document cannot exhaust memory. */
const MAX_FIELD_CHARS = 512_000;

const traces: ArtifactEditTrace[] = [];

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
 * A coarse, content-free descriptor of the raw edit TARGET FORM (v9 Phase A).
 *
 * Describes the CURRENT edit payload shape — `array`, `object:ops`,
 * `object:operations`, `whole_document`, `keyed`, `string`, `empty` — never a
 * document value. This is observation only: v9's EditIntent compiler is a
 * separate production workstream and is deliberately NOT implemented in Phase A.
 */
export function editTargetFormOf(raw: unknown): string {
  if (raw === null || raw === undefined) return 'empty';
  if (Array.isArray(raw)) {
    if (raw.length === 1 && raw[0] && typeof raw[0] === 'object' && !Array.isArray(raw[0])) {
      const only = raw[0] as Record<string, unknown>;
      if (!('op' in only) && !('type' in only)) return 'keyed';
    }
    return 'array';
  }
  if (typeof raw === 'object') {
    const keys = Object.keys(raw as Record<string, unknown>);
    if (Array.isArray((raw as any).ops)) return 'object:ops';
    if (Array.isArray((raw as any).operations)) return 'object:operations';
    if (Array.isArray((raw as any).blocks)) return 'whole_document';
    if (keys.length === 0) return 'object:empty';
    return `object:${keys.slice(0, 3).join('+')}`;
  }
  return typeof raw;
}

/**
 * Start a trace. Returns `null` (and costs nothing) when diagnostics are off, so
 * every capture call site is a no-op in production.
 */
export function beginArtifactEditTrace(
  seed: Partial<ArtifactEditTrace>
): ArtifactEditTrace | null {
  if (!enabled()) return null;
  return {
    version: 1,
    at: Date.now(),
    operation: 'edit_artifact',
    ...seed,
    final: { ok: false },
  };
}

/** Retain a finished trace in the bounded ring. No-op when diagnostics are off. */
export function finishArtifactEditTrace(trace: ArtifactEditTrace | null): ArtifactEditTrace | null {
  if (!trace || !enabled()) return trace;
  const bounded: ArtifactEditTrace = {
    ...trace,
    rawArgs: boundedClone(trace.rawArgs),
    rawOps: boundedClone(trace.rawOps),
    ...(trace.normalizedOps !== undefined ? { normalizedOps: boundedClone(trace.normalizedOps) } : {}),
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

/** The ring, oldest first — the release harness's read path. */
export function artifactEditTraces(): ArtifactEditTrace[] {
  return traces.map((t) => boundedClone(t) as ArtifactEditTrace);
}

export function clearArtifactEditTraces(): void {
  traces.length = 0;
}

declare global {
  // eslint-disable-next-line no-var
  var __GN_ARTIFACT_DIAG__: boolean | undefined;
  // eslint-disable-next-line no-var
  var __gnArtifactEditDiag:
    | { version: number; enabled: () => boolean; traces: () => ArtifactEditTrace[] }
    | undefined;
}

/**
 * Expose the ring read-only for the harness. A getter, never the array, so the
 * page cannot mutate app state through it.
 */
export function installArtifactEditDiagnostics(): void {
  try {
    (globalThis as any).__gnArtifactEditDiag = {
      version: 1,
      enabled,
      traces: artifactEditTraces,
    };
  } catch {
    // A page that refuses the global loses the harness read path, not the app.
  }
}
