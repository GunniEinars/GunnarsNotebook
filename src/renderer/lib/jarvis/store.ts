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
import { isExplicitOfflineRequest, runtimeIntegrityIssue, validateJarvisPlan } from './plan';
import {
  JARVIS_LIMITS,
  JARVIS_RUN_VERSION,
  type JarvisRun,
  type JarvisRuntimeIntent,
  type JarvisSourceCoverage,
  type JarvisStep,
} from './types';

const MAX_STORED_SOURCE_CHARS = 20_000;
const MAX_STORED_FINDINGS = JARVIS_LIMITS.maxFindings;
const MAX_STORED_EVIDENCE = JARVIS_LIMITS.maxEvidencePerFinding;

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

function normalizeRuntimeIntent(raw: unknown): JarvisRuntimeIntent | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const intent = raw as Partial<JarvisRuntimeIntent>;
  const requested = intent.requested === 'local' ? 'local' : intent.requested === 'cloud' ? 'cloud' : undefined;
  if (!requested) return undefined;
  if (typeof intent.userMessageDigest !== 'string' || !intent.userMessageDigest) return undefined;
  return {
    requested,
    offlineRequested: intent.offlineRequested === true,
    userMessageDigest: intent.userMessageDigest,
    createdAt: asNumber(intent.createdAt, 0),
  };
}

function normalizeCoverage(raw: unknown): JarvisSourceCoverage | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const c = raw as Partial<JarvisSourceCoverage>;
  const total = c.potentiallyRelevant === null ? null : Math.max(0, asNumber(c.potentiallyRelevant, 0));
  return {
    potentiallyRelevant: total,
    retrieved: Math.max(0, asNumber(c.retrieved, 0)),
    supplied: Math.max(0, asNumber(c.supplied, 0)),
    omittedByCap: Math.max(0, asNumber(c.omittedByCap, 0)),
    collectorLimit: Math.max(1, asNumber(c.collectorLimit, JARVIS_LIMITS.maxCollectedSources)),
    perWorkerSourceLimit: Math.max(1, asNumber(c.perWorkerSourceLimit, JARVIS_LIMITS.localMaxSources)),
    truncationChars: Math.max(0, asNumber(c.truncationChars, 0)),
    partial: c.partial === true,
    ...(typeof c.unknownReason === 'string' && c.unknownReason ? { unknownReason: c.unknownReason } : {}),
    ...(typeof c.refusedDocuments === 'number' && c.refusedDocuments > 0
      ? { refusedDocuments: Math.max(0, Math.floor(c.refusedDocuments)) }
      : {}),
  };
}

function normalizeSource(raw: unknown): JarvisRun['sources'][number] | null {
  if (!raw || typeof raw !== 'object') return null;
  const s = raw as JarvisRun['sources'][number];
  if (typeof s.id !== 'string' || !s.id.trim()) return null;
  const kind = ['document', 'task', 'rfi', 'risk', 'artifact'].includes(String(s.kind))
    ? (s.kind as JarvisRun['sources'][number]['kind'])
    : 'document';
  return {
    id: s.id.trim(),
    label: asString(s.label, s.id).slice(0, 500),
    kind,
    ...(typeof s.text === 'string' ? { text: s.text.slice(0, MAX_STORED_SOURCE_CHARS) } : {}),
    ...(typeof s.projectId === 'string' && s.projectId ? { projectId: s.projectId } : {}),
  };
}

function normalizeFinding(raw: unknown): JarvisRun['findings'][number] | null {
  if (!raw || typeof raw !== 'object') return null;
  const f = raw as JarvisRun['findings'][number];
  if (typeof f.summary !== 'string' || !f.summary.trim()) return null;
  if (!Array.isArray(f.evidence) || f.evidence.length === 0) return null;
  const evidence = f.evidence
    .slice(0, MAX_STORED_EVIDENCE)
    .filter((ev) => ev && typeof ev.sourceId === 'string' && ev.sourceId.trim())
    // A stored finding is untrusted input. A reference without a quote is a
    // bare id, not evidence, and must not be re-rendered as reference-validated
    // after a restore or a hand-edited backup.
    .filter((ev) => typeof ev.quote === 'string' && ev.quote.trim().length > 0)
    .map((ev) => ({
      sourceType: ev.sourceType,
      sourceId: ev.sourceId,
      label: asString(ev.label, ev.sourceId).slice(0, 500),
      quote: ev.quote!.trim().slice(0, JARVIS_LIMITS.maxQuoteChars),
    }));
  if (evidence.length === 0) return null;
  return {
    stepId: asString(f.stepId),
    summary: f.summary.slice(0, 2000),
    evidence,
    confidence: Math.max(0, Math.min(1, asNumber(f.confidence, 0.5))),
    contradictions: Array.isArray(f.contradictions)
      ? f.contradictions.filter((v): v is string => typeof v === 'string').slice(0, JARVIS_LIMITS.maxListItems)
      : [],
    ...(typeof f.uncertainty === 'string' && f.uncertainty.trim() ? { uncertainty: f.uncertainty.slice(0, 1000) } : {}),
    ...(typeof f.provider === 'string' ? { provider: f.provider } : {}),
    ...(typeof f.model === 'string' ? { model: f.model } : {}),
  };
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
    id: asString(s.id).slice(0, 200),
    kind: s.kind,
    title: asString(s.title, asString(s.id)).slice(0, 500),
    instruction: asString(s.instruction).slice(0, 8000),
    dependsOn: Array.isArray(s.dependsOn) ? s.dependsOn.map(String).slice(0, 16) : [],
    permittedTools: Array.isArray(s.permittedTools)
      ? (s.permittedTools.slice(0, 8) as JarvisStep['permittedTools'])
      : [],
    maxAttempts: Math.max(1, Math.min(3, asNumber(s.maxAttempts, 1))),
    timeoutMs: Math.max(1000, Math.min(600_000, asNumber(s.timeoutMs, JARVIS_LIMITS.workerTimeoutMs))),
    maxTokens: Math.max(0, Math.min(4096, asNumber(s.maxTokens, JARVIS_LIMITS.maxWorkerTokens))),
    evidenceRequirement: asString(s.evidenceRequirement).slice(0, 2000),
    ...(s.topic ? { topic: asString(s.topic) } : {}),
    ...(s.sourceId ? { sourceId: asString(s.sourceId) } : {}),
    ...(s.workerMode === 'extraction' || s.workerMode === 'analysis'
      ? { workerMode: s.workerMode }
      : {}),
    ...(s.actionTool ? { actionTool: s.actionTool } : {}),
    ...(s.actionTarget ? { actionTarget: asString(s.actionTarget) } : {}),
    ...(s.actionArgs && typeof s.actionArgs === 'object'
      ? { actionArgs: JSON.stringify(s.actionArgs).length <= 20_000 ? { ...s.actionArgs } : {} }
      : {}),
    status,
    attempts: Math.max(0, Math.min(100, asNumber(s.attempts, 0))),
    ...(s.startedAt ? { startedAt: asNumber(s.startedAt) } : {}),
    ...(s.completedAt ? { completedAt: asNumber(s.completedAt) } : {}),
    ...(s.lastActivityAt ? { lastActivityAt: asNumber(s.lastActivityAt) } : {}),
    ...(s.error ? { error: asString(s.error).slice(0, 4000) } : {}),
    ...(Array.isArray(s.findings)
      ? {
          findings: s.findings
            .slice(0, MAX_STORED_FINDINGS)
            .map(normalizeFinding)
            .filter((f): f is JarvisRun['findings'][number] => Boolean(f)),
        }
      : {}),
    ...(Array.isArray(s.uncertainties)
      ? {
          uncertainties: s.uncertainties
            .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
            .slice(0, JARVIS_LIMITS.maxListItems),
        }
      : {}),
    ...(typeof s.output === 'string' ? { output: s.output.slice(0, 20_000) } : {}),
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
  const runtimeIntent = normalizeRuntimeIntent(r.runtimeIntent);
  const goalSaysOffline = isExplicitOfflineRequest(asString(r.goal));
  const anyLocal =
    r.workerRuntime === 'local' ||
    r.plan?.workerRuntime === 'local' ||
    runtimeIntent?.requested === 'local' ||
    runtimeIntent?.offlineRequested === true ||
    goalSaysOffline;
  const anyCloud =
    r.workerRuntime === 'cloud' ||
    r.plan?.workerRuntime === 'cloud' ||
    runtimeIntent?.requested === 'cloud';
  // When any local marker exists — including the goal's own offline wording —
  // the effective runtime is LOCAL, even if a field was flipped to cloud: a
  // stored offline run can never become an online run. The integrity check below
  // then decides whether it may execute at all.
  const workerRuntime: JarvisRun['workerRuntime'] = anyLocal ? 'local' : anyCloud ? 'cloud' : undefined;
  const integrityIssue = runtimeIntegrityIssue({
    goal: asString(r.goal),
    ...(workerRuntime ? { workerRuntime } : {}),
    plan: r.plan as JarvisRun['plan'],
    ...(runtimeIntent ? { runtimeIntent } : {}),
  });
  const planCheck = validateJarvisPlan(r.plan as JarvisRun['plan'], workerRuntime);
  const storedFindings = Array.isArray(r.findings)
    ? r.findings
        .slice(0, MAX_STORED_FINDINGS)
        .map(normalizeFinding)
        .filter((f): f is JarvisRun['findings'][number] => Boolean(f))
    : [];
  // The displayed "reference-validated" count is DERIVED from the findings that
  // survived validation, never read from the stored number.
  const storedEvidenceCount = new Set(
    storedFindings.flatMap((finding) => finding.evidence.map((ev) => `${ev.sourceId}|${ev.quote ?? ''}`))
  ).size;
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
    ...(runtimeIntent ? { runtimeIntent } : {}),
    ...(normalizeCoverage(r.coverage) ? { coverage: normalizeCoverage(r.coverage) } : {}),
    sources: Array.isArray(r.sources)
      ? r.sources
          .slice(0, JARVIS_LIMITS.maxCollectedSources)
          .map(normalizeSource)
          .filter((s): s is JarvisRun['sources'][number] => Boolean(s))
      : [],
    steps,
    findings: storedFindings,
    ...(r.synthesis && typeof r.synthesis === 'object'
      ? {
          synthesis: {
            ...(r.synthesis as JarvisRun['synthesis']),
            answer: String(r.synthesis.answer ?? '').slice(0, 20_000),
            summary: String(r.synthesis.summary ?? '').slice(0, 1000),
            contradictions: Array.isArray(r.synthesis.contradictions)
              ? r.synthesis.contradictions.filter((v): v is string => typeof v === 'string').slice(0, JARVIS_LIMITS.maxListItems)
              : [],
            uncertainties: Array.isArray(r.synthesis.uncertainties)
              ? r.synthesis.uncertainties.filter((v): v is string => typeof v === 'string').slice(0, JARVIS_LIMITS.maxListItems)
              : [],
            verifiedEvidence: storedEvidenceCount,
          } as JarvisRun['synthesis'],
        }
      : {}),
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
      ...(typeof r.usage?.attempts === 'number' && Number.isFinite(r.usage.attempts)
        ? { attempts: Math.max(0, r.usage.attempts) }
        : {}),
      inputTokens: Math.max(0, asNumber(r.usage?.inputTokens, 0)),
      outputTokens: Math.max(0, asNumber(r.usage?.outputTokens, 0)),
      estimatedCostUsd: Math.max(0, asNumber(r.usage?.estimatedCostUsd, 0)),
      ...(typeof r.usage?.reasoningTokens === 'number' && Number.isFinite(r.usage.reasoningTokens)
        ? { reasoningTokens: Math.max(0, r.usage.reasoningTokens) }
        : {}),
      ...(typeof r.usage?.estimatedPromptTokens === 'number' && Number.isFinite(r.usage.estimatedPromptTokens)
        ? { estimatedPromptTokens: Math.max(0, r.usage.estimatedPromptTokens) }
        : {}),
      ...(typeof r.usage?.estimatedCompletionTokens === 'number' && Number.isFinite(r.usage.estimatedCompletionTokens)
        ? { estimatedCompletionTokens: Math.max(0, r.usage.estimatedCompletionTokens) }
        : {}),
    },
    ...(r.error ? { error: asString(r.error).slice(0, 4000) } : {}),
  };
  if (integrityIssue) {
    run.status = 'failed';
    run.error = `Stored runtime intent rejected — ${integrityIssue}`;
    // Keep the local runtime, never the flipped cloud one, so even a direct
    // engine call cannot execute this record online.
    if (anyLocal) run.workerRuntime = 'local';
    for (const step of Object.values(run.steps)) {
      if (step.status === 'pending' || step.status === 'running') step.status = 'failed';
    }
    return run;
  }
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
