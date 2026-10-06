/**
 * Turn a cloud provider failure into something the user can act on.
 *
 * Every path that could explain a failure threw the explanation away. The model
 * test was a bare `catch {}` that rendered "Not responding — check API key /
 * model ID" for a 429 rate limit, a 402 out-of-credit, a 404 wrong model id and
 * a dead network alike; the chat path fell through to "request failed. Check
 * your API key and model". So a user with $18 of credit and a working key spent
 * their time hunting a key problem, while the real answer was that OpenRouter's
 * free tier is rate-limited **per minute regardless of balance**.
 *
 * The provider errors already carry what is needed — `openRouterService` throws
 * `OpenRouter API error: 429 - {...}`. Nothing here fetches anything; it only
 * reads the message that was thrown.
 *
 * A11 (v3.79.21) — the classification now also carries a machine-readable
 * `code`. Four causes that render differently must ALSO be distinguishable by
 * code, because the cloud-status chip and the credential diagnostics branch on
 * them: a rejected key is not the same as a key that could not be decrypted, and
 * neither is the same as an unreachable provider.
 */

import { isEncryptionFailureMarker } from './credentialState';

/**
 * The five states the brief requires the app to tell apart, plus the ordinary
 * transport outcomes. `OK` is never produced by a failure classifier — it is
 * recorded by the caller on success so a later rejection can be cleared.
 */
export type CloudFailureCode =
  | 'OK'
  | 'CREDENTIAL_NOT_CONFIGURED'
  | 'CREDENTIAL_DECRYPT_FAILED'
  | 'CREDENTIAL_REJECTED_BY_PROVIDER'
  | 'PROVIDER_UNREACHABLE'
  | 'MODEL_UNAVAILABLE'
  | 'RATE_LIMITED'
  | 'BILLING'
  | 'CONTEXT_OVERFLOW'
  | 'PROVIDER_ERROR'
  | 'TIMEOUT'
  | 'UNKNOWN';

export interface CloudFailure {
  /** Machine-readable cause, for status/health branching. */
  code: CloudFailureCode;
  /** One line naming the actual cause. */
  reason: string;
  /** What to do about it, when there is a concrete answer. */
  fix?: string;
  /** HTTP status, when one could be read. */
  status?: number;
}

/** First 3-digit HTTP status in the message, if any. */
function readStatus(msg: string): number | undefined {
  const m = msg.match(/\b(4\d{2}|5\d{2})\b/);
  return m ? Number(m[1]) : undefined;
}

/** True when the model id is one of OpenRouter's rate-limited free variants. */
export function isFreeOpenRouterModel(model: string | undefined | null): boolean {
  return typeof model === 'string' && model.trim().toLowerCase().endsWith(':free');
}

export function classifyCloudFailure(err: unknown, model?: string): CloudFailure {
  const msg = (err instanceof Error ? err.message : String(err ?? '')).trim();
  const lower = msg.toLowerCase();
  const status = readStatus(msg);

  if (!msg) return { code: 'UNKNOWN', reason: 'The request failed with no error message.' };

  // A decryption/encryption marker is never a provider rejection: the cause is
  // local and the fix is local. Checked before the 401/403 branch so a marker
  // echoed into an error cannot be misreported.
  if (isEncryptionFailureMarker(msg)) {
    return {
      code: 'CREDENTIAL_DECRYPT_FAILED',
      reason: 'The stored API key could not be decrypted on this machine.',
      fix: 'Re-enter the key in Settings → AI → Cloud and Save. The key was encrypted with a different machine or data root.',
    };
  }

  if (status === 429 || lower.includes('rate_limit') || lower.includes('too many requests')) {
    return {
      code: 'RATE_LIMITED',
      status,
      reason: 'The provider rate-limited the request (429).',
      fix: isFreeOpenRouterModel(model)
        ? 'OpenRouter free models (":free") are capped per MINUTE and per day no matter how much credit you hold — a single Atlas turn can make several calls and trip it. Pick a paid model (your credit covers it) or wait a minute.'
        : 'Wait a moment and retry. If it repeats, the account or model is over its quota.',
    };
  }
  if (status === 401 || status === 403 || lower.includes('invalid_api_key') || lower.includes('unauthorized')) {
    return {
      code: 'CREDENTIAL_REJECTED_BY_PROVIDER',
      status,
      reason: 'The provider rejected the API key (401/403).',
      fix: 'Re-enter the key in Settings → AI → Cloud, then Save.',
    };
  }
  if (status === 402 || lower.includes('insufficient') || lower.includes('credit')) {
    return { code: 'BILLING', status, reason: 'The provider refused for billing reasons (402).', fix: 'Top up the account, or choose a model your balance covers.' };
  }
  if (status === 404 || lower.includes('model not found') || lower.includes('no endpoints found')) {
    return {
      code: 'MODEL_UNAVAILABLE',
      status,
      reason: `The provider does not have "${model ?? 'that model'}" available (404).`,
      fix: 'The id may be misspelled, withdrawn, or unavailable to your account. Fetch the model list again and pick another.',
    };
  }
  if (lower.includes('context_length') || lower.includes('too long') || lower.includes('maximum context')) {
    return { code: 'CONTEXT_OVERFLOW', status, reason: 'The request exceeded the model context window.', fix: 'Shorten the message, or put large documents in the Notebook instead.' };
  }
  if (status && status >= 500) {
    return { code: 'PROVIDER_ERROR', status, reason: `The provider had a server error (${status}).`, fix: 'This is on their side — retry shortly.' };
  }
  if (lower.includes('abort') || lower.includes('timeout') || lower.includes('timed out')) {
    return { code: 'TIMEOUT', reason: 'The request timed out before the provider answered.', fix: 'Check the connection, or try a faster model.' };
  }
  if (lower.includes('failed to fetch') || lower.includes('networkerror') || lower.includes('enotfound')) {
    return { code: 'PROVIDER_UNREACHABLE', reason: 'The provider could not be reached at all.', fix: 'Check the network, VPN or firewall.' };
  }
  if (lower.includes('not configured')) {
    return { code: 'CREDENTIAL_NOT_CONFIGURED', reason: 'No API key is configured for this provider.', fix: 'Add the key in Settings → AI → Cloud, then Save.' };
  }

  // Unknown: show what was actually thrown rather than inventing a cause.
  return { code: 'UNKNOWN', status, reason: msg.length > 300 ? `${msg.slice(0, 300)}…` : msg };
}

/** One human-readable line, for a toast or a status row. */
export function explainCloudFailure(err: unknown, model?: string): string {
  const f = classifyCloudFailure(err, model);
  return f.fix ? `${f.reason} ${f.fix}` : f.reason;
}

/**
 * Is this failure worth ONE bounded retry?
 *
 * Reported live, twice in one session: a turn failed on the PRIMARY provider and
 * then on the other provider with `finish_reason=error` / `MALFORMED_FUNCTION_CALL`
 * — a transient upstream fault that the identical request did not reproduce
 * moments later on either provider. The provider ladder already tries the other
 * provider; when BOTH fail having emitted nothing at all, giving up turns a blip
 * into "Atlas refused to answer".
 *
 * Deliberately narrow. A 401/402/403/404 is deterministic: retrying only doubles
 * the wait before the same error, so those are excluded by name. Broadening this
 * to "retry everything" is how a transient-fault guard becomes a latency bug.
 */
export function isRetryableCloudFailure(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err ?? '')).toLowerCase();
  if (!msg) return false;

  // Deterministic — never retried.
  if (/\b(401|402|403|404)\b/.test(msg)) return false;
  if (msg.includes('not configured')) return false;
  if (msg.includes('invalid_api_key') || msg.includes('unauthorized')) return false;
  if (msg.includes('insufficient') || msg.includes('credit')) return false;
  if (msg.includes('model not found') || msg.includes('no endpoints found')) return false;

  // Transient — worth one more attempt.
  return (
    /finish_reason=error/.test(msg) ||
    msg.includes('malformed_function_call') ||
    msg.includes('no content for model') ||
    msg.includes('rate_limit') ||
    msg.includes('too many requests') ||
    /\b(429|500|502|503|504)\b/.test(msg) ||
    msg.includes('failed to fetch') ||
    msg.includes('networkerror') ||
    msg.includes('timeout') ||
    msg.includes('timed out') ||
    msg.includes('no response body') ||
    msg.includes('empty response')
  );
}
