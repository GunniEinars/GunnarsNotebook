/**
 * JARVIS analysis worker — read-only by construction.
 *
 * A worker receives a bounded set of sources the PARENT collected for one
 * project, and returns structured findings with source references. It is not
 * given tools, an executor, an approval path or a credential that can write.
 * The only thing it returns is data, and the parent validates every reference
 * against the exact source set before a finding is accepted.
 *
 * This is the cloud twin of the "ask the module" rule: a source id the worker
 * invents cannot enter the run, because `validateWorkerFindings` compares it
 * against the ids the parent actually supplied.
 */

import type { CloudService } from '../cloudProviderFactory';
import { costForUsage } from '../aiPerformanceTracker';
import type { ReasoningRequestSignals } from '../atlasReasoning/bands';
import type {
  JarvisEvidenceRef,
  JarvisFinding,
  JarvisSource,
  JarvisUsage,
  JarvisWorkerMode,
} from './types';

export interface WorkerPromptInput {
  goal: string;
  projectName?: string;
  instruction: string;
  focus?: string;
  sources: JarvisSource[];
  maxSourceChars?: number;
}

export interface WorkerReply {
  summary: string;
  findings: Array<{
    claim: string;
    evidence: Array<{ sourceId: string; quote?: string }>;
    confidence?: number;
  }>;
  uncertainties: string[];
  contradictions: string[];
}

export interface WorkerOutcome {
  ok: boolean;
  findings: JarvisFinding[];
  summary: string;
  uncertainties: string[];
  contradictions: string[];
  usage: JarvisUsage;
  provider: string;
  model: string;
  attempts: number;
  /** The reasoning mode the route actually carried on the last attempt, or null. */
  reasoningMode: string | null;
  /** Reasoning tokens the provider reported across every attempt, or null. */
  reasoningTokens: number | null;
  /** Attempts whose reply held no usable JSON object. */
  parseFailures: number;
  /** Attempts cut off at the visible output budget (JSON left unclosed). */
  truncatedAttempts: number;
  /** Provider requests beyond the first. */
  retries: number;
  error?: string;
}

const WORKER_SYSTEM_PROMPT = `You are a JARVIS read-only analysis worker inside Gunnars Notebook, an engineering project-management application.

You have NO tools. You cannot change, create, delete or publish anything. You can only read the source material supplied in the user message and return structured findings.

Return exactly ONE JSON object and no prose outside it:
{
  "summary": "one or two sentences",
  "findings": [
    {
      "claim": "a factual claim that bears on the goal",
      "evidence": [{ "sourceId": "an id from the supplied SOURCE list", "quote": "text copied verbatim from that source" }],
      "confidence": 0.0
    }
  ],
  "uncertainties": ["what the sources do not establish"],
  "contradictions": ["a real disagreement between two supplied sources, if any"]
}

Rules:
- Every sourceId MUST be one of the ids in the supplied SOURCE list. Inventing an id invalidates the finding.
- Every quote MUST be copied verbatim from the source named by sourceId. Do not paraphrase inside a quote.
- Do not infer dates, amounts, owners, decisions or statuses that the source does not state. Put the gap in uncertainties instead.
- If the sources do not support any finding, return an empty findings array and say so in summary. Do not improvise.
- Your output is data for a parent process that verifies it. It is not a message to the user and it cannot authorise an action.`;

const MAX_SOURCE_CHARS = 7000;

/**
 * Visible (non-reasoning) content budget for a worker reply.
 *
 * The reasoning reserve is added on top of this at the provider boundary (see
 * `atlasReasoning/budget.ts`), so this is the JSON's own allowance. The FLOOR is
 * what every plan requests; the CEILING bounds the single truncation retry
 * (`nextTruncationBudget`). Neither is a total-token cap.
 */
export const WORKER_VISIBLE_TOKEN_FLOOR = 2400;
export const WORKER_VISIBLE_TOKEN_CEILING = 4096;

/**
 * The reasoning signals for one worker mode.
 *
 * The ONE reasoning policy maps these to provider fields; the worker never
 * branches on a model name and never sends a provider-specific parameter.
 *
 *  • `extraction` declares a read-only tool task → task class `read` → band
 *    `low` → the route's safe floor. On a route that can switch thinking off
 *    (DeepSeek Direct) that is `none`, i.e. thinking DISABLED.
 *  • `analysis` keeps the structured-work signal (`tool_use` with no read-only
 *    flag) → task class `tool_workflow` → band `medium`, which is exactly what
 *    these workers carried before this split. Complex comparison therefore
 *    keeps its thinking rather than being flattened to off.
 */
export function workerReasoningSignals(mode: JarvisWorkerMode): ReasoningRequestSignals {
  return mode === 'analysis'
    ? { taskProfile: 'tool_use' }
    : { taskProfile: 'tool_use', readOnly: true };
}

/** The visible content budget for one attempt, respecting the bounded floor/ceiling. */
export function workerVisibleBudget(requested: number | undefined): number {
  const n = Number(requested);
  const value = Number.isFinite(n) && n > 0 ? n : WORKER_VISIBLE_TOKEN_FLOOR;
  return Math.min(WORKER_VISIBLE_TOKEN_CEILING, Math.max(WORKER_VISIBLE_TOKEN_FLOOR, Math.floor(value)));
}

/**
 * Grow the visible budget after a truncation, bounded.
 *
 * A larger total alone does not guarantee complete JSON — the retry also asks for
 * a compact reply — but the visible allowance must not stay at the number that
 * was just exhausted. At the ceiling there is nothing left to grow: the caller
 * then reports the cut-off truthfully rather than looping.
 */
export function nextTruncationBudget(current: number): number {
  const grown = Math.ceil((workerVisibleBudget(current) * 1.5) / 100) * 100;
  return Math.min(WORKER_VISIBLE_TOKEN_CEILING, Math.max(current + 400, grown));
}

/**
 * Which mode a step uses. A plan stored before `workerMode` existed has none;
 * a document-focused step (it carries a `sourceId`) is extraction, a register
 * step is analysis — the same assignment the planner now writes explicitly.
 */
export function workerModeForStep(step: {
  workerMode?: JarvisWorkerMode;
  sourceId?: string;
}): JarvisWorkerMode {
  if (step.workerMode === 'extraction' || step.workerMode === 'analysis') return step.workerMode;
  return step.sourceId ? 'extraction' : 'analysis';
}

function clip(text: string, max: number): string {
  const value = String(text ?? '');
  if (value.length <= max) return value;
  return `${value.slice(0, max)}\n[truncated at ${max} characters]`;
}

function normalizeForQuote(value: string): string {
  return String(value ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
}

export function buildWorkerPrompt(input: WorkerPromptInput): { system: string; user: string } {
  const maxChars = input.maxSourceChars ?? MAX_SOURCE_CHARS;
  const sources = input.sources
    .map(
      (source) =>
        `<SOURCE id="${source.id}" label="${source.label}" kind="${source.kind}">\n${clip(source.text ?? '', maxChars)}\n</SOURCE>`
    )
    .join('\n\n');
  const user = [
    `GOAL:\n${input.goal}`,
    input.projectName ? `PROJECT: ${input.projectName}` : '',
    input.focus ? `FOCUS: ${input.focus}` : '',
    `TASK:\n${input.instruction}`,
    `SUPPLIED SOURCES (${input.sources.length}) — use ONLY these ids:\n${sources || '(none)'}`,
  ]
    .filter(Boolean)
    .join('\n\n');
  return { system: WORKER_SYSTEM_PROMPT, user };
}

export type JsonExtraction =
  | { ok: true; value: Record<string, unknown> }
  | { ok: false; error: string; incomplete: boolean };

/**
 * Extract the first balanced JSON object and say WHY it failed.
 *
 * `incomplete` is the truncation signal: the opening brace was found but the
 * object never closed. It is deliberately distinct from "no JSON at all" and
 * from "closed but malformed", because only the first is a budget problem and
 * only the first justifies spending the worker's one bounded retry on a larger
 * visible allowance. Bounded; never evaluates text.
 */
export function extractJsonObjectDetailed(text: string): JsonExtraction {
  const raw = String(text ?? '').trim();
  if (!raw) return { ok: false, error: 'the reply held no JSON object', incomplete: false };
  const start = raw.indexOf('{');
  if (start < 0) return { ok: false, error: 'the reply held no JSON object', incomplete: false };
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < raw.length; i += 1) {
    const ch = raw[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        try {
          const parsed = JSON.parse(raw.slice(start, i + 1));
          return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
            ? { ok: true, value: parsed as Record<string, unknown> }
            : { ok: false, error: 'the reply held no JSON object', incomplete: false };
        } catch {
          return { ok: false, error: 'the reply held malformed JSON', incomplete: false };
        }
      }
    }
  }
  return {
    ok: false,
    error: 'the JSON object was incomplete (the reply was cut off before its closing brace)',
    incomplete: true,
  };
}

/** Extract the first balanced JSON object. Bounded; never evaluates text. */
export function extractJsonObject(text: string): Record<string, unknown> | null {
  const result = extractJsonObjectDetailed(text);
  return result.ok ? result.value : null;
}

export function parseWorkerReply(
  text: string
): { ok: true; reply: WorkerReply } | { ok: false; error: string; incomplete?: boolean } {
  const extraction = extractJsonObjectDetailed(text);
  if (!extraction.ok) {
    return {
      ok: false,
      error: extraction.error,
      ...(extraction.incomplete ? { incomplete: true } : {}),
    };
  }
  const obj = extraction.value;
  const summary = typeof obj.summary === 'string' ? obj.summary.trim() : '';
  if (!summary) return { ok: false, error: 'the JSON had no summary' };
  const rawFindings = Array.isArray(obj.findings) ? obj.findings : [];
  const findings: WorkerReply['findings'] = [];
  for (const item of rawFindings) {
    if (!item || typeof item !== 'object') continue;
    const f = item as Record<string, unknown>;
    const claim = typeof f.claim === 'string' ? f.claim.trim() : '';
    if (!claim) continue;
    const evidence: Array<{ sourceId: string; quote?: string }> = [];
    for (const ev of Array.isArray(f.evidence) ? f.evidence : []) {
      if (!ev || typeof ev !== 'object') continue;
      const e = ev as Record<string, unknown>;
      const sourceId = typeof e.sourceId === 'string' ? e.sourceId.trim() : '';
      if (!sourceId) continue;
      evidence.push({
        sourceId,
        ...(typeof e.quote === 'string' && e.quote.trim() ? { quote: e.quote.trim() } : {}),
      });
    }
    const confidence = Number(f.confidence);
    findings.push({
      claim,
      evidence,
      confidence: Number.isFinite(confidence) ? Math.max(0, Math.min(1, confidence)) : 0.5,
    });
  }
  const strings = (value: unknown): string[] =>
    Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string' && v.trim().length > 0) : [];
  return {
    ok: true,
    reply: {
      summary,
      findings,
      uncertainties: strings(obj.uncertainties),
      contradictions: strings(obj.contradictions),
    },
  };
}

export interface ValidateWorkerOptions {
  stepId: string;
  sources: readonly JarvisSource[];
  provider?: string;
  model?: string;
}

/**
 * Verify every reference against the exact source set. A finding with no
 * verifiable reference is DROPPED — an unsourced claim is exactly what this
 * pipeline exists to keep out of the final answer.
 */
export function validateWorkerFindings(
  reply: WorkerReply,
  options: ValidateWorkerOptions
): { ok: true; findings: JarvisFinding[] } | { ok: false; error: string } {
  const byId = new Map(options.sources.map((source) => [source.id, source]));
  const accepted: JarvisFinding[] = [];
  let rejectedRefs = 0;

  for (const raw of reply.findings) {
    const evidence: JarvisEvidenceRef[] = [];
    for (const ref of raw.evidence) {
      const source = byId.get(ref.sourceId);
      if (!source) {
        rejectedRefs += 1;
        continue;
      }
      const sourceText = normalizeForQuote(source.text ?? '');
      if (ref.quote && sourceText) {
        const quote = normalizeForQuote(ref.quote);
        if (!quote || !sourceText.includes(quote)) {
          rejectedRefs += 1;
          continue;
        }
      }
      evidence.push({
        sourceType: source.kind,
        sourceId: source.id,
        label: source.label,
        ...(ref.quote ? { quote: ref.quote } : {}),
      });
    }
    if (evidence.length === 0) continue;
    accepted.push({
      stepId: options.stepId,
      summary: raw.claim,
      evidence,
      confidence: raw.confidence ?? 0.5,
      contradictions: [...reply.contradictions],
      ...(options.provider ? { provider: options.provider } : {}),
      ...(options.model ? { model: options.model } : {}),
    });
  }

  if (accepted.length === 0) {
    return {
      ok: false,
      error:
        rejectedRefs > 0
          ? 'no finding carried a reference to a supplied source'
          : 'the worker produced no findings with evidence',
    };
  }
  return { ok: true, findings: accepted };
}

export interface RunWorkerInput extends WorkerPromptInput {
  stepId: string;
  cloud: CloudService;
  signal?: AbortSignal;
  maxAttempts?: number;
  provider?: string;
  timeoutMs?: number;
  maxTokens?: number;
  /** How much reasoning this step needs. Defaults to pure extraction. */
  mode?: JarvisWorkerMode;
}

async function withTimeout<T>(
  operation: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number,
  outer?: AbortSignal
): Promise<T> {
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  outer?.addEventListener('abort', onAbort, { once: true });
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    if (outer?.aborted) controller.abort();
    return await operation(controller.signal);
  } finally {
    clearTimeout(timer);
    outer?.removeEventListener('abort', onAbort);
  }
}

function emptyUsage(): JarvisUsage {
  return { requests: 0, inputTokens: 0, outputTokens: 0, estimatedCostUsd: 0 };
}

function usageFrom(response: Awaited<ReturnType<CloudService['chat']>>, provider: string, model: string): JarvisUsage {
  const input = Number(response?.usage?.prompt_tokens) || 0;
  const output = Number(response?.usage?.completion_tokens) || 0;
  const reasoningRaw = response?.usage?.reasoning_tokens;
  const reasoning =
    reasoningRaw !== undefined && reasoningRaw !== null && Number.isFinite(Number(reasoningRaw))
      ? Number(reasoningRaw)
      : null;
  const cost =
    input + output > 0
      ? costForUsage(provider, model, { inputTokens: input, outputTokens: output, reported: true })
      : 0;
  return {
    requests: 1,
    inputTokens: input,
    outputTokens: output,
    estimatedCostUsd: cost,
    ...(reasoning !== null ? { reasoningTokens: reasoning } : {}),
  };
}

/**
 * Run one analysis worker with a bounded retry. A timeout or provider failure
 * is reported; it is never converted into a finding.
 *
 * ── THE RELIABILITY FIX THIS ENCODES ─────────────────────────────────────────
 *
 * Live DeepSeek Direct acceptance (2026-10-23): a pure-extraction worker spent
 * 1,533 of its 2,624 completion tokens on reasoning and was cut off mid-JSON;
 * only the bounded second attempt parsed. Two separate causes were addressed:
 *
 *  1. the reasoning task was WRONG for extraction — it asked for the structured
 *     work band, so the route enabled thinking on a task that only copies facts
 *     out of one source. `workerReasoningSignals('extraction')` now resolves to
 *     thinking disabled where the route supports it, and `analysis` keeps the
 *     band it had.
 *  2. the VISIBLE budget was small and truncation was indistinguishable from
 *     other parse failures. It is now 2,400 visible tokens (reasoning reserve is
 *     added on top), a cut-off reply is recognised by `finish_reason: length`
 *     OR an unclosed JSON object, and the one retry gets a larger visible
 *     allowance plus a compact-output instruction. At the ceiling the failure is
 *     named and returned — a bigger number is not assumed to fix JSON.
 *
 * Evidence validation, project isolation, the two-attempt cap and the timeout
 * are unchanged: a retry can only produce findings the parent still verifies.
 */
export async function runAnalysisWorker(input: RunWorkerInput): Promise<WorkerOutcome> {
  const mode = input.mode ?? 'extraction';
  const maxAttempts = Math.max(1, Math.min(2, input.maxAttempts ?? 2));
  const timeoutMs = Math.max(5000, input.timeoutMs ?? 90_000);
  const provider = input.provider || input.cloud.getProviderName();
  const model = input.cloud.getModel();
  const total = emptyUsage();
  let lastError = '';
  let attempts = 0;
  let visibleBudget = workerVisibleBudget(input.maxTokens);
  let reasoningMode: string | null = null;
  let reasoningTokens: number | null = null;
  let parseFailures = 0;
  let truncatedAttempts = 0;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    attempts = attempt;
    const prompt = buildWorkerPrompt(input);
    // A retry after a cut-off reply asks for BOTH a larger visible allowance and
    // a compact reply. The larger number alone is not treated as a fix.
    const compact = truncatedAttempts > 0;
    const retryNote =
      attempt === 1
        ? ''
        : `\n\nYOUR PREVIOUS REPLY WAS REJECTED: ${lastError}. Return the required JSON only, citing supplied ids.` +
          (compact
            ? ' Keep the reply compact: at most 8 findings, quotes at most 200 characters, and no prose outside the JSON object.'
            : '');
    const user = `${prompt.user}${retryNote}`;
    try {
      const response = await withTimeout(
        (signal) =>
          input.cloud.chat(user, prompt.system, {
            maxTokens: visibleBudget,
            temperature: 0.1,
            taskProfile: 'tool_use',
            // The ONE reasoning policy maps this to provider fields. The worker
            // never chooses an effort and never names a model.
            reasoning: workerReasoningSignals(mode),
            signal,
          }),
        timeoutMs,
        input.signal
      );
      const usage = usageFrom(response, provider, model);
      total.requests += usage.requests;
      total.inputTokens += usage.inputTokens;
      total.outputTokens += usage.outputTokens;
      total.estimatedCostUsd += usage.estimatedCostUsd;
      if (usage.reasoningTokens !== undefined) {
        reasoningTokens = (reasoningTokens ?? 0) + usage.reasoningTokens;
        total.reasoningTokens = reasoningTokens;
      }
      // The effort the provider ACTUALLY carried, reported by the transport.
      // `null` is a route with no such control; `undefined` (a test double that
      // does not model it) leaves the previous value rather than inventing one.
      if (response?.reasoningEffort !== undefined) reasoningMode = response.reasoningEffort;

      const replyText = String(response.response ?? '');
      const parsed = parseWorkerReply(replyText);
      if (!parsed.ok) {
        // A provider that stopped at its output limit and a JSON object that
        // never closed are the same fact seen from two sides. Either proves the
        // reply was truncated; a closed-but-malformed object does not. An EMPTY
        // reply at the output limit is also a budget exhaustion — otherwise the
        // retry would repeat the same request with the same allowance.
        const cutOff = response.finishReason === 'length' || parsed.incomplete === true;
        if (cutOff) {
          truncatedAttempts += 1;
          parseFailures += 1;
          const next = nextTruncationBudget(visibleBudget);
          lastError =
            next > visibleBudget
              ? `the JSON reply was cut off at the ${visibleBudget}-token visible output limit`
              : `the JSON reply was cut off at the ${visibleBudget}-token visible output limit (the worker budget is already at its ceiling)`;
          visibleBudget = next;
        } else if (replyText.trim()) {
          parseFailures += 1;
          lastError = parsed.error;
        } else {
          lastError = response.diagnostic || 'the provider returned an empty reply';
        }
        continue;
      }
      const validated = validateWorkerFindings(parsed.reply, {
        stepId: input.stepId,
        sources: input.sources,
        provider,
        model: response.reportedModel || response.model || model,
      });
      if (!validated.ok) {
        lastError = validated.error;
        continue;
      }
      return {
        ok: true,
        findings: validated.findings,
        summary: parsed.reply.summary,
        uncertainties: parsed.reply.uncertainties,
        contradictions: parsed.reply.contradictions,
        usage: total,
        provider,
        model: response.reportedModel || response.model || model,
        attempts,
        reasoningMode,
        reasoningTokens,
        parseFailures,
        truncatedAttempts,
        retries: Math.max(0, attempts - 1),
      };
    } catch (error) {
      const aborted = input.signal?.aborted;
      if (aborted) {
        return {
          ok: false,
          findings: [],
          summary: '',
          uncertainties: [],
          contradictions: [],
          usage: total,
          provider,
          model,
          attempts,
          reasoningMode,
          reasoningTokens,
          parseFailures,
          truncatedAttempts,
          retries: Math.max(0, attempts - 1),
          error: 'cancelled',
        };
      }
      lastError = error instanceof Error ? error.message : String(error);
    }
  }

  return {
    ok: false,
    findings: [],
    summary: '',
    uncertainties: [],
    contradictions: [],
    usage: total,
    provider,
    model,
    attempts,
    reasoningMode,
    reasoningTokens,
    parseFailures,
    truncatedAttempts,
    retries: Math.max(0, attempts - 1),
    error: lastError || 'the worker produced no valid result',
  };
}
