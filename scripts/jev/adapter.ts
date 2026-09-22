/**
 * Jev qualification — the isolated provider adapter.
 *
 * Smallest thing that can make a real, honest measurement: one POST per case,
 * typed answers, real latency, real token usage, computed cost, sanitized
 * errors. No SDK dependency, no retry framework, no telemetry pipeline — this is
 * an experiment, and it does not touch production code paths.
 *
 * The key is read ONLY from `TYPESAFE_API_KEY` in the environment. It is never
 * logged, never written to the results file, and never echoed in an error: a
 * provider message that happened to contain the key would be a leak in a file
 * that is meant to be committable.
 *
 * Contract source (fetched 2026-09-22):
 *   endpoint  POST https://api.typesafe.ai/v1/systemone
 *   auth      Authorization: Bearer $TYPESAFE_API_KEY
 *   model     jev-latest  →  jev-1.13.0
 *   pricing   $42 per billion input tokens; output free
 *   limits    250k tokens/s, 1200 req/min (documented as dynamic)
 *   errors    401 / 422 / 429 / 529
 *   docs      https://docs.typesafe.ai/api, /models, /confidence, /sdk/javascript
 */

import type { Question } from './decisions';

export const JEV_ENDPOINT = 'https://api.typesafe.ai/v1/systemone';
export const JEV_MODELS_ENDPOINT = 'https://api.typesafe.ai/v1/models';
export const JEV_MODEL_ALIAS = 'jev-latest';

/** $42 per billion input tokens; output tokens are free (docs: Models). */
export const JEV_USD_PER_INPUT_TOKEN = 42 / 1_000_000_000;

export interface JevChoiceAnswer {
  type: 'choice';
  choice: string;
  confidence: number;
  probabilities: Record<string, number>;
}

export interface JevNoulAnswer {
  type: 'noul';
  noul: number;
}

export interface JevScoreAnswer {
  type: 'score';
  score: number;
  confidence: number;
  probabilities: Record<string, number>;
}

export type JevAnswer = JevChoiceAnswer | JevNoulAnswer | JevScoreAnswer;

export interface JevUsage {
  input_tokens: number;
  output_tokens: number;
}

export interface JevSuccess {
  ok: true;
  /** The versioned model that answered (e.g. `jev-1.13.0`). */
  model: string;
  answers: Record<string, JevAnswer>;
  usage: JevUsage;
  latencyMs: number;
  costUsd: number;
  attempts: number;
}

export type JevErrorKind =
  | 'missing_key'
  | 'unauthorized'
  | 'unprocessable'
  | 'rate_limited'
  | 'overloaded'
  | 'network'
  | 'timeout'
  | 'bad_response'
  | 'provider_error';

export interface JevFailure {
  ok: false;
  kind: JevErrorKind;
  /** A sentence a human can act on. Never contains the key or the auth header. */
  message: string;
  status?: number;
  latencyMs: number;
  attempts: number;
}

export type JevOutcome = JevSuccess | JevFailure;

const RETRYABLE: JevErrorKind[] = ['rate_limited', 'overloaded', 'network', 'timeout'];
const MAX_ATTEMPTS = 3;
const BACKOFF_MS = [600, 1_800];

/** Strip anything that looks like a credential from text destined for a report. */
export function sanitize(text: string): string {
  return String(text ?? '')
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer <redacted>')
    .replace(/\b(sk|ts|key|tok)[-_][A-Za-z0-9._-]{12,}\b/gi, '<redacted>');
}

export function hasJevKey(env: NodeJS.ProcessEnv = process.env): boolean {
  return typeof env.TYPESAFE_API_KEY === 'string' && env.TYPESAFE_API_KEY.trim().length > 0;
}

interface SystemOneRequest {
  state: string;
  model: string;
  questions: Record<string, Question>;
}

interface SystemOneResponse {
  model?: string;
  answers?: Record<string, any>;
  usage?: { input_tokens?: number; output_tokens?: number };
  error?: { message?: string };
}

async function postOnce(
  body: SystemOneRequest,
  key: string,
  timeoutMs: number,
): Promise<{ status: number; json: SystemOneResponse | null; text: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(JEV_ENDPOINT, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${key}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const text = await response.text();
    let json: SystemOneResponse | null = null;
    try {
      json = JSON.parse(text) as SystemOneResponse;
    } catch {
      json = null;
    }
    return { status: response.status, json, text };
  } finally {
    clearTimeout(timer);
  }
}

function kindForStatus(status: number): JevErrorKind {
  if (status === 401 || status === 403) return 'unauthorized';
  if (status === 422 || status === 400) return 'unprocessable';
  if (status === 429) return 'rate_limited';
  if (status === 529 || status >= 500) return 'overloaded';
  return 'provider_error';
}

/**
 * One request, many bounded questions. Latency is measured around the whole
 * call (retries included), which is what a caller actually experiences.
 */
export async function askJev(
  state: string,
  questions: Record<string, Question>,
  options: { model?: string; timeoutMs?: number; key?: string } = {},
): Promise<JevOutcome> {
  const started = Date.now();
  const key = options.key ?? process.env.TYPESAFE_API_KEY ?? '';
  if (!key.trim()) {
    return {
      ok: false,
      kind: 'missing_key',
      message:
        'TYPESAFE_API_KEY is not configured in this environment. The benchmark needs the key in the environment the runner is launched from.',
      latencyMs: 0,
      attempts: 0,
    };
  }

  const body: SystemOneRequest = { state, model: options.model ?? JEV_MODEL_ALIAS, questions };
  let attempts = 0;
  let last: { kind: JevErrorKind; message: string; status?: number } | null = null;

  while (attempts < MAX_ATTEMPTS) {
    attempts += 1;
    let status = 0;
    let json: SystemOneResponse | null = null;
    let rawText = '';
    try {
      const result = await postOnce(body, key, options.timeoutMs ?? 30_000);
      status = result.status;
      json = result.json;
      rawText = result.text;
    } catch (e) {
      const aborted = (e as any)?.name === 'AbortError';
      last = {
        kind: aborted ? 'timeout' : 'network',
        message: aborted ? 'The request timed out' : `The request failed: ${sanitize(String((e as any)?.message ?? e))}`,
      };
      if (attempts < MAX_ATTEMPTS) {
        await new Promise((r) => setTimeout(r, BACKOFF_MS[attempts - 1] ?? 1_800));
        continue;
      }
      break;
    }

    if (status >= 200 && status < 300 && json?.answers) {
      const usage: JevUsage = {
        input_tokens: Number(json.usage?.input_tokens) || 0,
        output_tokens: Number(json.usage?.output_tokens) || 0,
      };
      return {
        ok: true,
        model: String(json.model ?? options.model ?? JEV_MODEL_ALIAS),
        answers: json.answers as Record<string, JevAnswer>,
        usage,
        latencyMs: Date.now() - started,
        costUsd: usage.input_tokens * JEV_USD_PER_INPUT_TOKEN,
        attempts,
      };
    }

    const kind = status ? kindForStatus(status) : 'bad_response';
    const providerMessage =
      json?.error?.message ??
      (rawText ? rawText.slice(0, 300) : `HTTP ${status} with no parsable body`);
    last = { kind, message: sanitize(providerMessage), status: status || undefined };

    if (RETRYABLE.includes(kind) && attempts < MAX_ATTEMPTS) {
      await new Promise((r) => setTimeout(r, BACKOFF_MS[attempts - 1] ?? 1_800));
      continue;
    }
    break;
  }

  return {
    ok: false,
    kind: last?.kind ?? 'provider_error',
    message: last?.message ?? 'The request failed for an unknown reason',
    status: last?.status,
    latencyMs: Date.now() - started,
    attempts,
  };
}

/** `GET /v1/models` — used by the smoke test to report what the account can reach. */
export async function listJevModels(key?: string): Promise<{ ok: boolean; models: string[]; message?: string }> {
  const token = key ?? process.env.TYPESAFE_API_KEY ?? '';
  if (!token.trim()) return { ok: false, models: [], message: 'TYPESAFE_API_KEY is not configured' };
  try {
    const response = await fetch(JEV_MODELS_ENDPOINT, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const text = await response.text();
    if (!response.ok) return { ok: false, models: [], message: `${response.status}: ${sanitize(text.slice(0, 200))}` };
    const parsed = JSON.parse(text);
    const list = Array.isArray(parsed?.models) ? parsed.models : [];
    return { ok: true, models: list.map((m: any) => String(m?.name ?? '')) };
  } catch (e) {
    return { ok: false, models: [], message: sanitize(String((e as any)?.message ?? e)) };
  }
}
