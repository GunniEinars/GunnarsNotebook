/**
 * Durable JARVIS run store — `app_state`, written idempotently.
 *
 * The whole run document is replaced on every checkpoint. That is deliberately
 * a compare-and-replace of one bounded value rather than a row-level ledger:
 * `app_state` has no partial-write mode, so a checkpoint either lands whole or
 * not at all. A resumed run therefore reads the last COMPLETE checkpoint, which
 * is the only property restart recovery needs.
 *
 * Stored data is untrusted: `app_state` is user-editable and travels in a
 * backup. Every loaded plan is re-validated by `validateJarvisPlan` before it
 * can be executed; an invalid plan becomes a failed run that explains why.
 */

import { DURABLE_KEYS, hydrateDurable, readDurable, writeDurable } from '../durableState';
import { appError } from '../../store/useLogStore';
import { validateJarvisPlan } from './plan';
import {
  JARVIS_LIMITS,
  JARVIS_RUN_VERSION,
  type JarvisRun,
  type JarvisStep,
} from './types';

export const JARVIS_STORE_KEY = DURABLE_KEYS.jarvisRuns;

interface PersistedJarvis {
  version: 1;
  savedAt: number;
  runs: JarvisRun[];
}

function asNumber(value: unknown, fallback = 0): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function normalizeStep(raw: unknown): JarvisStep | null {
  if (!raw || typeof raw !== 'object') return null;
  const s = raw as Partial<JarvisStep>;
  if (!s.id || !s.kind) return null;
  const status = [
    'pending',
    'running',
    'completed',
    'failed',
    'skipped',
    'awaiting_approval',
    'cancelled',
  ].includes(String(s.status))
    ? (s.status as JarvisStep['status'])
    : 'pending';
  return {
    id: asString(s.id),
    kind: s.kind,
    title: asString(s.title, asString(s.id)),
    instruction: asString(s.instruction),
    dependsOn: Array.isArray(s.dependsOn) ? s.dependsOn.map(String) : [],
    permittedTools: Array.isArray(s.permittedTools) ? (s.permittedTools as JarvisStep['permittedTools']) : [],
    maxAttempts: Math.max(1, asNumber(s.maxAttempts, 1)),
    timeoutMs: Math.max(1000, asNumber(s.timeoutMs, JARVIS_LIMITS.workerTimeoutMs)),
    maxTokens: Math.max(0, asNumber(s.maxTokens, JARVIS_LIMITS.maxWorkerTokens)),
    evidenceRequirement: asString(s.evidenceRequirement),
    ...(s.topic ? { topic: asString(s.topic) } : {}),
    ...(s.sourceId ? { sourceId: asString(s.sourceId) } : {}),
    ...(s.workerMode === 'extraction' || s.workerMode === 'analysis'
      ? { workerMode: s.workerMode }
      : {}),
    ...(s.actionTool ? { actionTool: s.actionTool } : {}),
    ...(s.actionTarget ? { actionTarget: asString(s.actionTarget) } : {}),
    ...(s.actionArgs && typeof s.actionArgs === 'object' ? { actionArgs: { ...s.actionArgs } } : {}),
    status,
    attempts: Math.max(0, asNumber(s.attempts, 0)),
    ...(s.startedAt ? { startedAt: asNumber(s.startedAt) } : {}),
    ...(s.completedAt ? { completedAt: asNumber(s.completedAt) } : {}),
    ...(s.lastActivityAt ? { lastActivityAt: asNumber(s.lastActivityAt) } : {}),
    ...(s.error ? { error: asString(s.error) } : {}),
    ...(Array.isArray(s.findings) ? { findings: s.findings } : {}),
    ...(typeof s.output === 'string' ? { output: s.output } : {}),
    ...(s.usage && typeof s.usage === 'object' ? { usage: s.usage } : {}),
    ...(s.provider ? { provider: asString(s.provider) } : {}),
    ...(s.model ? { model: asString(s.model) } : {}),
    ...(s.runtime === 'cloud' || s.runtime === 'local' ? { runtime: s.runtime } : {}),
    ...(s.stages && typeof s.stages === 'object'
      ? { stages: s.stages as JarvisStep['stages'] }
      : {}),
    // Reliability record. `null` is a real value here (the route exposes no
    // reasoning control), so it is preserved rather than dropped as absent.
    ...(s.reasoningMode === null || typeof s.reasoningMode === 'string'
      ? { reasoningMode: s.reasoningMode }
      : {}),
    ...(typeof s.reasoningTokens === 'number' && Number.isFinite(s.reasoningTokens)
      ? { reasoningTokens: Math.max(0, s.reasoningTokens) }
      : {}),
    ...(typeof s.parseFailures === 'number' && Number.isFinite(s.parseFailures)
      ? { parseFailures: Math.max(0, Math.floor(s.parseFailures)) }
      : {}),
    ...(typeof s.truncatedAttempts === 'number' && Number.isFinite(s.truncatedAttempts)
      ? { truncatedAttempts: Math.max(0, Math.floor(s.truncatedAttempts)) }
      : {}),
    ...(typeof s.retries === 'number' && Number.isFinite(s.retries)
      ? { retries: Math.max(0, Math.floor(s.retries)) }
      : {}),
  };
}

function normalizeRun(raw: unknown): JarvisRun | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Partial<JarvisRun>;
  if (!r.id || !r.plan || typeof r.plan !== 'object') return null;
  const steps: Record<string, JarvisStep> = {};
  for (const [id, step] of Object.entries(r.steps ?? {})) {
    const normalized = normalizeStep(step);
    if (normalized) steps[id] = normalized;
  }
  // A plan is executable only if it passes the same validation as a new one.
  // The runtime is read from the RUN first, then the plan; an old stored run has
  // neither and is therefore cloud (the Phase B default).
  const workerRuntime: JarvisRun['workerRuntime'] =
    r.workerRuntime === 'local' || r.plan?.workerRuntime === 'local'
      ? 'local'
      : r.workerRuntime === 'cloud' || r.plan?.workerRuntime === 'cloud'
        ? 'cloud'
        : undefined;
  const planCheck = validateJarvisPlan(r.plan as JarvisRun['plan'], workerRuntime);
  const run: JarvisRun = {
    id: asString(r.id),
    version: JARVIS_RUN_VERSION,
    conversationId: asString(r.conversationId),
    ...(r.projectId ? { projectId: asString(r.projectId) } : {}),
    ...(r.projectName ? { projectName: asString(r.projectName) } : {}),
    goal: asString(r.goal),
    createdAt: asNumber(r.createdAt, Date.now()),
    updatedAt: asNumber(r.updatedAt, Date.now()),
    lastActivityAt: asNumber(r.lastActivityAt, Date.now()),
    ...(r.completedAt ? { completedAt: asNumber(r.completedAt) } : {}),
    status: ['planning', 'running', 'paused', 'cancelling', 'cancelled', 'awaiting_approval', 'completed', 'failed'].includes(
      String(r.status)
    )
      ? (r.status as JarvisRun['status'])
      : 'failed',
    ...(r.pauseReason ? { pauseReason: r.pauseReason } : {}),
    ...(r.cancelReason ? { cancelReason: asString(r.cancelReason) } : {}),
    ...(r.restartRecovered ? { restartRecovered: true } : {}),
    plan: r.plan as JarvisRun['plan'],
    ...(workerRuntime ? { workerRuntime } : {}),
    sources: Array.isArray(r.sources) ? (r.sources as JarvisRun['sources']) : [],
    steps,
    findings: Array.isArray(r.findings) ? r.findings : [],
    ...(r.synthesis && typeof r.synthesis === 'object' ? { synthesis: r.synthesis } : {}),
    actions: Array.isArray(r.actions)
      ? (r.actions as JarvisRun['actions']).map((a) => ({
          ...a,
          ...(a && typeof a === 'object' && typeof (a as any).resultId === 'string'
            ? { resultId: (a as any).resultId }
            : {}),
        }))
      : [],
    usage: {
      requests: Math.max(0, asNumber(r.usage?.requests, 0)),
      inputTokens: Math.max(0, asNumber(r.usage?.inputTokens, 0)),
      outputTokens: Math.max(0, asNumber(r.usage?.outputTokens, 0)),
      estimatedCostUsd: Math.max(0, asNumber(r.usage?.estimatedCostUsd, 0)),
      ...(typeof r.usage?.reasoningTokens === 'number' && Number.isFinite(r.usage.reasoningTokens)
        ? { reasoningTokens: Math.max(0, r.usage.reasoningTokens) }
        : {}),
    },
    ...(r.error ? { error: asString(r.error) } : {}),
  };
  if (!planCheck.ok) {
    run.status = 'failed';
    run.error = `Stored plan rejected — ${planCheck.errors.slice(0, 3).join('; ')}`;
    for (const step of Object.values(run.steps)) {
      if (step.status === 'pending' || step.status === 'running') step.status = 'failed';
    }
  }
  return run;
}

export function serializeJarvisRuns(runs: readonly JarvisRun[]): string {
  const payload: PersistedJarvis = {
    version: JARVIS_RUN_VERSION,
    savedAt: Date.now(),
    runs: runs.slice(0, JARVIS_LIMITS.maxRunsKept),
  };
  return JSON.stringify(payload);
}

export function parseJarvisRuns(raw: string | null | undefined): JarvisRun[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as Partial<PersistedJarvis> & { runs?: unknown };
    const list = Array.isArray(parsed) ? parsed : parsed?.runs;
    if (!Array.isArray(list)) return [];
    return list.map(normalizeRun).filter((r): r is JarvisRun => Boolean(r));
  } catch (e) {
    appError('[Jarvis]', 'Stored JARVIS runs could not be read', { error: String(e) });
    return [];
  }
}

export async function loadJarvisRuns(): Promise<JarvisRun[]> {
  await hydrateDurable(JARVIS_STORE_KEY);
  return parseJarvisRuns(readDurable(JARVIS_STORE_KEY));
}

export function persistJarvisRuns(runs: readonly JarvisRun[]): Promise<boolean> {
  return writeDurable(JARVIS_STORE_KEY, serializeJarvisRuns(runs));
}

/**
 * Restart recovery.
 *
 * Read-only work that was in flight is safe to repeat, so it returns to
 * `pending`. A write that was in flight is NOT safe to repeat: it may already
 * have committed before the process died, and re-running it is exactly the
 * duplicate-write failure this feature must not introduce. It becomes a
 * truthful failure that a person must inspect.
 */
export function recoverJarvisRunsOnBoot(runs: readonly JarvisRun[]): {
  runs: JarvisRun[];
  recovered: string[];
} {
  const recovered: string[] = [];
  const now = Date.now();
  const out = runs.map((run) => {
    if (!['running', 'planning', 'cancelling'].includes(run.status)) return run;
    const next: JarvisRun = {
      ...run,
      status: 'paused',
      pauseReason: 'application-restart',
      restartRecovered: true,
      updatedAt: now,
      lastActivityAt: now,
      steps: { ...run.steps },
    };
    for (const [id, step] of Object.entries(next.steps)) {
      if (step.status !== 'running') continue;
      if (step.kind === 'action') {
        next.steps[id] = {
          ...step,
          status: 'failed',
          completedAt: now,
          error:
            'The application was interrupted while this write was in flight. It is NOT retried automatically because it ' +
            'may already have applied; inspect the target before running the workflow again. Nothing was changed by the restart.',
        };
      } else {
        next.steps[id] = {
          ...step,
          status: 'pending',
          // The interrupted attempt produced no usable checkpoint. Allow one
          // more attempt without widening the configured retry budget.
          attempts: Math.max(0, step.attempts - 1),
          error: 'Interrupted by an application restart; this read-only step will be retried on resume.',
        };
      }
    }
    recovered.push(run.id);
    return next;
  });
  return { runs: out, recovered };
}
