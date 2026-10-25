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
import { ATTEMPT_LEDGER_CAP, ensureAttemptAccounting, recoverInterruptedAttempts } from './attemptLedger';
import {
  applyRestoredAuthorityPolicy,
  revalidateStoredRun,
  withholdStoredSynthesis,
} from './runIntegrity';
import {
  JARVIS_LIMITS,
  JARVIS_RUN_VERSION,
  type JarvisActionRecord,
  type JarvisAttemptCharge,
  type JarvisAttemptDisposition,
  type JarvisAttemptRecord,
  type JarvisContradiction,
  type JarvisRun,
  type JarvisRuntimeIntent,
  type JarvisSource,
  type JarvisSourceCoverage,
  type JarvisStep,
  type JarvisSynthesis,
  type JarvisWorkerStages,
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
    ...(typeof c.unreadDocuments === 'number' && c.unreadDocuments > 0
      ? { unreadDocuments: Math.max(0, Math.floor(c.unreadDocuments)) }
      : {}),
    ...(Array.isArray(c.unreadReasons)
      ? {
          unreadReasons: c.unreadReasons
            .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
            .slice(0, 10)
            .map((v) => v.slice(0, 500)),
        }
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
    ...(s.unread === true ? { unread: true } : {}),
    ...(s.unread === true && typeof s.unreadReason === 'string'
      ? { unreadReason: s.unreadReason.slice(0, 500) }
      : {}),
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

function boundedString(value: unknown, max: number, fallback = ''): string {
  return (typeof value === 'string' ? value : fallback).slice(0, max);
}

function normalizeStageIdentity(raw: unknown): JarvisWorkerStages['transport']['identity'] | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const identity = raw as Record<string, unknown>;
  return {
    endpoint: boundedString(identity.endpoint, 500),
    modelIdentityVerified: identity.modelIdentityVerified === true,
    buildVerified:
      identity.buildVerified === true ? true : identity.buildVerified === false ? false : null,
    buildInfo: identity.buildInfo == null ? null : boundedString(identity.buildInfo, 500),
    modelPath: identity.modelPath == null ? null : boundedString(identity.modelPath, 1000),
    expectedModel: boundedString(identity.expectedModel, 200),
    expectedModelFile: boundedString(identity.expectedModelFile, 200),
    responseModel: identity.responseModel == null ? null : boundedString(identity.responseModel, 200),
    identityConsistent: identity.identityConsistent === true,
    serverProcessOwned: identity.serverProcessOwned === true,
  };
}

function normalizeStages(raw: unknown): JarvisWorkerStages | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const record = raw as Record<string, any>;
  const transport = record.transport ?? {};
  const parse = record.parse ?? {};
  const evidence = record.evidence ?? {};
  return {
    transport: {
      ok: transport.ok === true,
      attempts: Math.max(0, Math.min(20, asNumber(transport.attempts, 0))),
      latencyMs: Math.max(0, Math.min(3_600_000, asNumber(transport.latencyMs, 0))),
      ...(transport.error ? { error: boundedString(transport.error, 2000) } : {}),
      ...(transport.errorCode ? { errorCode: boundedString(transport.errorCode, 100) } : {}),
      runtime: transport.runtime === 'local' ? 'local' : 'cloud',
      ...(normalizeStageIdentity(transport.identity)
        ? { identity: normalizeStageIdentity(transport.identity) }
        : {}),
    },
    parse: {
      ok: parse.ok === true,
      attempts: Math.max(0, Math.min(20, asNumber(parse.attempts, 0))),
      ...(parse.error ? { error: boundedString(parse.error, 2000) } : {}),
    },
    evidence: {
      ok: evidence.ok === true,
      acceptedFindings: Math.max(0, Math.min(JARVIS_LIMITS.maxFindings, asNumber(evidence.acceptedFindings, 0))),
      rejectedReferences: Math.max(0, Math.min(10_000, asNumber(evidence.rejectedReferences, 0))),
      rejectedCompletionClaims: Math.max(
        0,
        Math.min(10_000, asNumber(evidence.rejectedCompletionClaims, 0))
      ),
      ...(evidence.error ? { error: boundedString(evidence.error, 2000) } : {}),
      ...(typeof evidence.outcome === 'string' && EVIDENCE_OUTCOMES.has(evidence.outcome)
        ? { outcome: evidence.outcome as JarvisWorkerStages['evidence']['outcome'] }
        : {}),
      ...(Array.isArray(evidence.rejections)
        ? {
            rejections: evidence.rejections
              .slice(0, 24)
              .map((raw: any) => {
                if (!raw || typeof raw !== 'object') return null;
                const reason = String(raw.reason ?? '');
                if (!REJECTION_REASONS.has(reason)) return null;
                return {
                  reference: boundedString(raw.reference, 120),
                  reason: reason as NonNullable<JarvisWorkerStages['evidence']['rejections']>[number]['reason'],
                  quotePresent:
                    raw.quotePresent === true ? true : raw.quotePresent === false ? false : null,
                  quoteChars: Math.max(0, Math.min(10_000, asNumber(raw.quoteChars, 0))),
                  quoteWords: Math.max(0, Math.min(2_000, asNumber(raw.quoteWords, 0))),
                };
              })
              .filter(Boolean),
          }
        : {}),
    },
  };
}

const ACTION_TOOLS = new Set(['create_artifact', 'edit_artifact', 'publish_artifact', 'create_task', 'update_task']);
const ACTION_STATUSES = new Set(['pending', 'applied', 'refused', 'awaiting_approval', 'failed']);
const EVIDENCE_OUTCOMES = new Set([
  'accepted',
  'no_findings',
  'evidence_rejected',
  'parse_failed',
  'transport_failed',
  'cancelled',
]);
const REJECTION_REASONS = new Set([
  'unknown-source',
  'cross-project-source',
  'missing-quote',
  'quote-not-meaningful',
  'quote-not-in-source',
]);

function normalizeActions(raw: unknown): JarvisActionRecord[] {
  if (!Array.isArray(raw)) return [];
  const out: JarvisActionRecord[] = [];
  for (const item of raw.slice(0, JARVIS_LIMITS.maxSteps * 2)) {
    if (!item || typeof item !== 'object') continue;
    const action = item as JarvisActionRecord;
    if (typeof action.stepId !== 'string' || !ACTION_TOOLS.has(action.toolName) || !ACTION_STATUSES.has(action.status)) {
      continue;
    }
    out.push({
      stepId: action.stepId.slice(0, 200),
      toolName: action.toolName,
      status: action.status,
      summary: boundedString(action.summary, 2000),
      ...(typeof action.target === 'string' ? { target: action.target.slice(0, 500) } : {}),
      ...(typeof action.resultId === 'string' ? { resultId: action.resultId.slice(0, 200) } : {}),
      ...(typeof action.approvalId === 'string' ? { approvalId: action.approvalId.slice(0, 200) } : {}),
      ...(typeof action.approvalRequestedAt === 'number' ? { approvalRequestedAt: asNumber(action.approvalRequestedAt) } : {}),
      ...(typeof action.approvalTargetRevisionId === 'string'
        ? { approvalTargetRevisionId: action.approvalTargetRevisionId.slice(0, 200) }
        : {}),
      ...(typeof action.appliedAt === 'number' ? { appliedAt: asNumber(action.appliedAt) } : {}),
      ...(typeof action.readBack === 'string' ? { readBack: action.readBack.slice(0, 2000) } : {}),
    });
  }
  return out;
}

/**
 * Structured contradiction entries are app-generated, but a restored record is
 * editable input. Accept only entries whose two statements name two DIFFERENT
 * sources that this run actually holds, with non-empty verbatim quotes.
 */
function normalizeContradictionEntries(
  raw: unknown,
  sources: readonly JarvisSource[]
): JarvisContradiction[] {
  if (!Array.isArray(raw)) return [];
  const byId = new Map(sources.map((source) => [source.id, source]));
  const out: JarvisContradiction[] = [];
  for (const item of raw.slice(0, 5)) {
    if (!item || typeof item !== 'object') continue;
    const entry = item as Partial<JarvisContradiction>;
    if (entry.basis !== 'negated-proposition') continue;
    const a = entry.a;
    const b = entry.b;
    if (!a || !b || typeof a.sourceId !== 'string' || typeof b.sourceId !== 'string') continue;
    if (a.sourceId === b.sourceId) continue;
    const sourceA = byId.get(a.sourceId);
    const sourceB = byId.get(b.sourceId);
    if (!sourceA || !sourceB) continue;
    if (typeof a.quote !== 'string' || !a.quote.trim() || typeof b.quote !== 'string' || !b.quote.trim()) continue;
    out.push({
      id: boundedString(entry.id, 100, `c-${out.length + 1}`) || `c-${out.length + 1}`,
      basis: 'negated-proposition',
      subject: boundedString(entry.subject, 160),
      a: {
        sourceId: a.sourceId,
        label: boundedString(a.label, 500, sourceA.label),
        quote: a.quote.trim().slice(0, JARVIS_LIMITS.maxQuoteChars),
      },
      b: {
        sourceId: b.sourceId,
        label: boundedString(b.label, 500, sourceB.label),
        quote: b.quote.trim().slice(0, JARVIS_LIMITS.maxQuoteChars),
      },
    });
  }
  return out;
}

const ATTEMPT_DISPOSITIONS = new Set<JarvisAttemptDisposition>([
  'pending',
  'completed',
  'no-findings',
  'worker-failed',
  'timeout',
  'transport-failed',
  'cancelled-before-dispatch',
  'cancelled-after-dispatch',
  'paused-before-dispatch',
  'paused-after-dispatch',
  'restart-after-dispatch',
  'budget-refused',
]);

const ATTEMPT_CHARGES = new Set<JarvisAttemptCharge>([
  'none',
  'worker-budget',
  'recovery-allowance',
  'recovery-overflow',
]);

function normalizeAttemptLedger(raw: unknown): JarvisAttemptRecord[] {
  if (!Array.isArray(raw)) return [];
  const out: JarvisAttemptRecord[] = [];
  for (const item of raw.slice(-ATTEMPT_LEDGER_CAP)) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Partial<JarvisAttemptRecord>;
    const stepId = boundedString(r.stepId, 200);
    if (!stepId) continue;
    const disposition = ATTEMPT_DISPOSITIONS.has(r.disposition as JarvisAttemptDisposition)
      ? (r.disposition as JarvisAttemptDisposition)
      : 'worker-failed';
    const charge = ATTEMPT_CHARGES.has(r.charge as JarvisAttemptCharge)
      ? (r.charge as JarvisAttemptCharge)
      : 'none';
    out.push({
      id: boundedString(r.id, 300, `${stepId}#${Math.max(1, Math.floor(asNumber(r.stepAttempt, 1)))}`),
      stepId,
      stepAttempt: Math.max(1, Math.min(100, Math.floor(asNumber(r.stepAttempt, 1)))),
      startedAt: Math.max(0, asNumber(r.startedAt, 0)),
      ...(r.finishedAt ? { finishedAt: Math.max(0, asNumber(r.finishedAt, 0)) } : {}),
      dispatched: r.dispatched === true,
      disposition,
      charge,
      committed: r.committed === true,
      usageMeasured: r.usageMeasured === true,
      ...(typeof r.inputTokens === 'number' && Number.isFinite(r.inputTokens)
        ? { inputTokens: Math.max(0, r.inputTokens) }
        : {}),
      ...(typeof r.outputTokens === 'number' && Number.isFinite(r.outputTokens)
        ? { outputTokens: Math.max(0, r.outputTokens) }
        : {}),
      ...(typeof r.estimatedPromptTokens === 'number' && Number.isFinite(r.estimatedPromptTokens)
        ? { estimatedPromptTokens: Math.max(0, r.estimatedPromptTokens) }
        : {}),
      ...(typeof r.estimatedCompletionTokens === 'number' && Number.isFinite(r.estimatedCompletionTokens)
        ? { estimatedCompletionTokens: Math.max(0, r.estimatedCompletionTokens) }
        : {}),
      ...(typeof r.reason === 'string' && r.reason ? { reason: r.reason.slice(0, 2000) } : {}),
    });
  }
  return out;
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
    ...(s.topic ? { topic: asString(s.topic).slice(0, 200) } : {}),
    ...(s.sourceId ? { sourceId: asString(s.sourceId).slice(0, 200) } : {}),
    ...(s.workerMode === 'extraction' || s.workerMode === 'analysis'
      ? { workerMode: s.workerMode }
      : {}),
    ...(s.actionTool && ACTION_TOOLS.has(String(s.actionTool)) ? { actionTool: s.actionTool } : {}),
    ...(s.actionTarget ? { actionTarget: asString(s.actionTarget).slice(0, 500) } : {}),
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
            .slice(0, JARVIS_LIMITS.maxListItems)
            .map((v) => v.slice(0, 1000)),
        }
      : {}),
    ...(typeof s.output === 'string' ? { output: s.output.slice(0, 20_000) } : {}),
    ...(s.usage && typeof s.usage === 'object' ? { usage: s.usage } : {}),
    ...(s.provider ? { provider: asString(s.provider).slice(0, 200) } : {}),
    ...(s.model ? { model: asString(s.model).slice(0, 200) } : {}),
    ...(s.runtime === 'cloud' || s.runtime === 'local' ? { runtime: s.runtime } : {}),
    ...(normalizeStages(s.stages) ? { stages: normalizeStages(s.stages) } : {}),
    ...(typeof s.outcome === 'string' && EVIDENCE_OUTCOMES.has(s.outcome)
      ? { outcome: s.outcome }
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
  // A stored run may carry at most the plan's step count. Extra entries are
  // still loaded (so reconciliation can REPORT them) but the load itself is
  // bounded rather than trusting an arbitrarily large object.
  for (const [id, step] of Object.entries(r.steps ?? {}).slice(0, JARVIS_LIMITS.maxSteps + 2)) {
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
  const storedSources: JarvisSource[] = Array.isArray(r.sources)
    ? r.sources
        .slice(0, JARVIS_LIMITS.maxCollectedSources)
        .map(normalizeSource)
        .filter((s): s is JarvisSource => Boolean(s))
    : [];
  const contradictionEntries = normalizeContradictionEntries(
    (r.synthesis as JarvisSynthesis | undefined)?.contradictionEntries,
    storedSources
  );
  const run: JarvisRun = {
    id: asString(r.id).slice(0, 200),
    version: JARVIS_RUN_VERSION,
    conversationId: asString(r.conversationId).slice(0, 200),
    ...(r.projectId ? { projectId: asString(r.projectId).slice(0, 200) } : {}),
    ...(r.projectName ? { projectName: asString(r.projectName).slice(0, 500) } : {}),
    goal: asString(r.goal).slice(0, 8000),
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
    ...(typeof r.planDigest === 'string' && r.planDigest ? { planDigest: r.planDigest.slice(0, 200) } : {}),
    ...(Array.isArray(r.integrityIssues)
      ? {
          integrityIssues: r.integrityIssues
            .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
            .slice(0, 20)
            .map((v) => v.slice(0, 1000)),
        }
      : {}),
    ...(r.recoveryStatus === 'reauthorization-required'
      ? { recoveryStatus: 'reauthorization-required' as const }
      : {}),
    ...(r.requiresReauthorization === true ? { requiresReauthorization: true } : {}),
    ...(typeof r.authorizationInvalidationReason === 'string' && r.authorizationInvalidationReason
      ? { authorizationInvalidationReason: r.authorizationInvalidationReason.slice(0, 2000) }
      : {}),
    plan: r.plan as JarvisRun['plan'],
    ...(workerRuntime ? { workerRuntime } : {}),
    ...(runtimeIntent ? { runtimeIntent } : {}),
    ...(normalizeCoverage(r.coverage) ? { coverage: normalizeCoverage(r.coverage) } : {}),
    sources: storedSources,
    steps,
    findings: storedFindings,
    ...(r.synthesis && typeof r.synthesis === 'object'
      ? {
          synthesis: {
            answer: boundedString(r.synthesis.answer, 20_000),
            summary: boundedString(r.synthesis.summary, 1000),
            contradictions: Array.isArray(r.synthesis.contradictions)
              ? r.synthesis.contradictions
                  .filter((v): v is string => typeof v === 'string')
                  .slice(0, JARVIS_LIMITS.maxListItems)
                  .map((v) => v.slice(0, 1000))
              : [],
            uncertainties: Array.isArray(r.synthesis.uncertainties)
              ? r.synthesis.uncertainties
                  .filter((v): v is string => typeof v === 'string')
                  .slice(0, JARVIS_LIMITS.maxListItems)
                  .map((v) => v.slice(0, 1000))
              : [],
            verifiedEvidence: storedEvidenceCount,
            ...(contradictionEntries.length > 0 ? { contradictionEntries } : {}),
            ...(typeof r.synthesis.provider === 'string'
              ? { provider: r.synthesis.provider.slice(0, 200) }
              : {}),
            ...(typeof r.synthesis.model === 'string' ? { model: r.synthesis.model.slice(0, 200) } : {}),
          },
        }
      : {}),
    actions: normalizeActions(r.actions),
    usage: {
      requests: Math.max(0, asNumber(r.usage?.requests, 0)),
      ...(typeof r.usage?.attempts === 'number' && Number.isFinite(r.usage.attempts)
        ? { attempts: Math.max(0, r.usage.attempts) }
        : {}),
      ...(typeof r.usage?.providerAttempts === 'number' && Number.isFinite(r.usage.providerAttempts)
        ? { providerAttempts: Math.max(0, Math.floor(r.usage.providerAttempts)) }
        : {}),
      ...(typeof r.usage?.workerBudgetAttempts === 'number' &&
      Number.isFinite(r.usage.workerBudgetAttempts)
        ? { workerBudgetAttempts: Math.max(0, Math.floor(r.usage.workerBudgetAttempts)) }
        : {}),
      ...(typeof r.usage?.recoveryAttempts === 'number' && Number.isFinite(r.usage.recoveryAttempts)
        ? { recoveryAttempts: Math.max(0, Math.floor(r.usage.recoveryAttempts)) }
        : {}),
      ...(typeof r.usage?.recoveryOverflowAttempts === 'number' &&
      Number.isFinite(r.usage.recoveryOverflowAttempts)
        ? { recoveryOverflowAttempts: Math.max(0, Math.floor(r.usage.recoveryOverflowAttempts)) }
        : {}),
      ...(typeof r.usage?.preDispatchCancellations === 'number' &&
      Number.isFinite(r.usage.preDispatchCancellations)
        ? { preDispatchCancellations: Math.max(0, Math.floor(r.usage.preDispatchCancellations)) }
        : {}),
      ...(Array.isArray(r.usage?.attemptLedger)
        ? { attemptLedger: normalizeAttemptLedger(r.usage.attemptLedger) }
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
    withholdStoredSynthesis(run);
    return run;
  }
  if (!planCheck.ok) {
    run.status = 'failed';
    run.error = `Stored plan rejected — ${planCheck.errors.slice(0, 3).join('; ')}`;
    for (const step of Object.values(run.steps)) {
      if (step.status === 'pending' || step.status === 'running') step.status = 'failed';
    }
    withholdStoredSynthesis(run);
    return run;
  }
  // Load-time integrity: exact planâ†”step reconciliation, evidence revalidation,
  // recomputed coverage/usage, and fail-closed restoration authority.
  revalidateStoredRun(run);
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
      // Never mutate the caller's usage ledger: recovery records are new facts
      // about this stored run and must be persisted by the caller's snapshot.
      usage: {
        ...run.usage,
        ...(run.usage.attemptLedger
          ? { attemptLedger: run.usage.attemptLedger.map((record) => ({ ...record })) }
          : {}),
      },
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
          // Attempt counts are never decremented. The provider attempt charge is
          // recovered from the durable ledger: a reservation that was pending
          // when the process died is conservatively recorded as dispatched and
          // charged to the recovery allowance (or overflow).
          error: 'Interrupted by an application restart; this read-only step will be retried on resume.',
        };
      }
    }
    if (next.workerRuntime === 'local') {
      recoverInterruptedAttempts(next, now);
      ensureAttemptAccounting(next);
    }
    recovered.push(run.id);
    return next;
  });
  // A restart is exactly the moment the stored record stops being able to prove
  // its own authorization. Apply the same fail-closed policy even when a caller
  // supplies runs directly instead of through `parseJarvisRuns`.
  for (const run of out) applyRestoredAuthorityPolicy(run, now);
  // A PAUSED local run may also carry a reservation that was never finalized
  // (a crash between reserve and pause/commit). It is non-terminal, so it can be
  // resumed; recover its pending attempt conservatively as a real provider try.
  for (let i = 0; i < out.length; i += 1) {
    const run = out[i];
    if (run.workerRuntime !== 'local') continue;
    if (['completed', 'failed', 'cancelled'].includes(run.status)) continue;
    if (!(run.usage.attemptLedger ?? []).some((record) => record.disposition === 'pending')) continue;
    const next: JarvisRun = {
      ...run,
      usage: {
        ...run.usage,
        attemptLedger: (run.usage.attemptLedger ?? []).map((record) => ({ ...record })),
      },
    };
    recoverInterruptedAttempts(next, now);
    ensureAttemptAccounting(next);
    out[i] = next;
  }
  return { runs: out, recovered };
}

