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
import type { JarvisEvidenceRef, JarvisFinding, JarvisSource, JarvisUsage } from './types';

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

/** Extract the first balanced JSON object. Bounded; never evaluates text. */
export function extractJsonObject(text: string): Record<string, unknown> | null {
  const raw = String(text ?? '').trim();
  if (!raw) return null;
  const start = raw.indexOf('{');
  if (start < 0) return null;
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
            ? (parsed as Record<string, unknown>)
            : null;
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

export function parseWorkerReply(text: string): { ok: true; reply: WorkerReply } | { ok: false; error: string } {
  const obj = extractJsonObject(text);
  if (!obj) return { ok: false, error: 'the reply held no JSON object' };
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
  const cost =
    input + output > 0
      ? costForUsage(provider, model, { inputTokens: input, outputTokens: output, reported: true })
      : 0;
  return { requests: 1, inputTokens: input, outputTokens: output, estimatedCostUsd: cost };
}

/**
 * Run one analysis worker with a bounded retry. A timeout or provider failure
 * is reported; it is never converted into a finding.
 */
export async function runAnalysisWorker(input: RunWorkerInput): Promise<WorkerOutcome> {
  const maxAttempts = Math.max(1, Math.min(2, input.maxAttempts ?? 2));
  const timeoutMs = Math.max(5000, input.timeoutMs ?? 90_000);
  const provider = input.provider || input.cloud.getProviderName();
  const model = input.cloud.getModel();
  const total = emptyUsage();
  let lastError = '';
  let attempts = 0;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    attempts = attempt;
    const prompt = buildWorkerPrompt(input);
    const user =
      attempt === 1
        ? prompt.user
        : `${prompt.user}\n\nYOUR PREVIOUS REPLY WAS REJECTED: ${lastError}. Return the required JSON only, citing supplied ids.`;
    try {
      const response = await withTimeout(
        (signal) =>
          input.cloud.chat(user, prompt.system, {
            maxTokens: input.maxTokens ?? 1600,
            temperature: 0.1,
            taskProfile: 'tool_use',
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

      if (!response.response || !response.response.trim()) {
        lastError = response.diagnostic || 'the provider returned an empty reply';
        continue;
      }
      const parsed = parseWorkerReply(response.response);
      if (!parsed.ok) {
        lastError = parsed.error;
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
    error: lastError || 'the worker produced no valid result',
  };
}
