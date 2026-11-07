/**
 * OpenAI-compatible transport core — one implementation, every `/chat/completions`
 * provider.
 *
 * The custom-endpoint adapter and DeepSeek Direct speak the same wire protocol
 * (`/chat/completions`, SSE deltas, `tool_calls`, `usage`). They had, or would
 * have had, separate copies of the streaming loop — and this repo has already
 * paid for that class of duplication: the OpenRouter transport's parse guard
 * swallowed an in-stream model error and reported four empty answers as
 * successes, while the Gemini transport (a separate copy) was correct.
 *
 * What lives here and is therefore identical for both providers:
 *
 *   • the request shape (system + user + optional images, temperature, max
 *     tokens, `tool_choice: 'auto'` when tools are sent);
 *   • the SSE accumulation of `tool_calls` across deltas, emitted as the
 *     `__NATIVE_TOOL_CALLS__` sentinel `agentController` already understands;
 *   • usage reporting via `onUsage` — WITHOUT `stream_options.include_usage`
 *     the frame never arrives and the accounting can only estimate output;
 *   • the empty-stream guard: a stream that ends with no content and no tool
 *     call is a FAILURE, never an empty answer;
 *   • `reasoning_content` deltas (DeepSeek thinking mode) are never spliced
 *     into the visible answer.
 *
 * What does NOT live here: base URL, credentials, model, and provider-specific
 * body fields (DeepSeek's explicit non-thinking toggle). Those are the profile.
 */

import type { CloudChatOptions, CloudResponse } from './cloudProviderFactory';
import { applyTaskProfile } from './atlasRuntime/taskProfile';
import { resolveReasoningForRequest } from './atlasReasoning/policy';
import { completionBudgetForRequest } from './atlasReasoning/budget';

export interface OpenAiStyleProfile {
  /** Provider id for logs/telemetry: 'deepseek' | 'openai-compatible'. */
  provider: string;
  /** Base URL without a trailing slash, e.g. `https://api.deepseek.com`. */
  baseUrl: () => string;
  /** Key for the Authorization header. May be empty for local servers. */
  apiKey: () => string;
  /** Model id sent as `model`. */
  model: () => string;
  /**
   * Extra top-level body fields. Kept for a static provider requirement; the
   * per-request reasoning mapping belongs in `mapReasoning`.
   */
  extraBody?: () => Record<string, unknown>;
  /**
   * Map the reasoning policy's resolved effort onto THIS provider's native
   * fields. DeepSeek Direct sends `thinking: { type }` plus `reasoning_effort`;
   * the default (OpenRouter-compatible) sends `reasoning: { effort }`.
   *
   * The hook runs for EVERY request, including one where the policy resolved
   * nothing, so a provider whose default is thinking-mode-on can be told
   * explicitly to stay off rather than relying on an upstream default.
   */
  mapReasoning?: (body: Record<string, unknown>, effort: string | null) => void;
}

function buildMessages(
  prompt: string,
  systemPrompt?: string,
  images?: string[],
): Array<{ role: string; content: unknown }> {
  const messages: Array<{ role: string; content: unknown }> = [];
  if (systemPrompt) messages.push({ role: 'system', content: systemPrompt });
  if (images?.length) {
    messages.push({
      role: 'user',
      content: [
        { type: 'text', text: prompt },
        ...images.map((dataUrl) => ({ type: 'image_url', image_url: { url: dataUrl } })),
      ],
    });
  } else {
    messages.push({ role: 'user', content: prompt });
  }
  return messages;
}

function errorText(status: number, body: string): string {
  return `HTTP ${status}${body ? ` — ${body.slice(0, 400)}` : ''}`;
}

/** Throw the standard abort error before doing any work after a cancellation. */
function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) {
    const err = new Error('Request aborted');
    err.name = 'AbortError';
    throw err;
  }
}

/**
 * Ask the ONE reasoning policy what effort this route should carry, and put it
 * on the body. For DeepSeek Direct (unsupported) and a custom endpoint (unknown)
 * the policy returns `null`, so no field is invented — the request is unchanged.
 */
async function applyReasoning(
  body: Record<string, unknown>,
  profile: OpenAiStyleProfile,
  model: string,
  options?: CloudChatOptions,
): Promise<string | null> {
  // One explicit request may need reasoning OFF: a forced `tool_choice` is
  // rejected by DeepSeek Direct in thinking mode. `mapReasoning(body, null)`
  // is the provider's own non-thinking form (`thinking: {type:'disabled'}`).
  if (options?.disableReasoning) {
    if (profile.mapReasoning) profile.mapReasoning(body, null);
    applyCompletionBudget(body, profile.provider, model, null);
    return null;
  }
  const resolution = await resolveReasoningForRequest({
    provider: profile.provider,
    model,
    signals: {
      ...(options?.reasoning ?? {}),
      taskProfile: options?.taskProfile,
      override: options?.reasoning?.override ?? null,
    },
  });
  if (profile.mapReasoning) {
    profile.mapReasoning(body, resolution.effort);
  } else if (resolution.effort) {
    body.reasoning = { effort: resolution.effort };
  }
  applyCompletionBudget(body, profile.provider, model, resolution.effort);
  return resolution.effort;
}

/**
 * Give the body its reasoning-aware TOTAL completion budget. This core serves
 * DeepSeek Direct (`semantics = none`, thinking explicitly disabled) and an
 * arbitrary custom endpoint (`unknown`), so the resolver adds no reserve here —
 * the call is wired for correctness and future routes, not to change these two.
 */
function applyCompletionBudget(
  body: Record<string, unknown>,
  provider: string,
  model: string,
  effort: string | null,
): void {
  const visible = typeof body.max_tokens === 'number' ? body.max_tokens : null;
  if (visible === null) return;
  const budget = completionBudgetForRequest({ provider, model, effort, visibleBudget: visible });
  if (budget.effectiveBudget !== visible) body.max_tokens = budget.effectiveBudget;
}

/**
 * Attach native image parts to the LAST user message of an OpenAI-style message
 * array, for the STREAMING transport (which receives plain `{role, content}`
 * messages from the chat pipeline rather than a prompt + images).
 *
 * A no-op without images, so every existing caller is byte-for-byte unchanged.
 * The image parts are real `image_url` content — the provider inspects the
 * pixels; the accompanying document text remains only additive context.
 */
export function attachImagesToLastUser<T extends { role: string; content: unknown }>(
  messages: T[],
  images: string[] | undefined
): T[] {
  if (!images || images.length === 0) return messages;
  let idx = -1;
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    if (messages[i].role === 'user') {
      idx = i;
      break;
    }
  }
  if (idx === -1) return messages;
  const text = typeof messages[idx].content === 'string' ? (messages[idx].content as string) : '';
  return messages.map((m, i) =>
    i === idx
      ? ({
          ...m,
          content: [
            { type: 'text', text },
            ...images.map((url) => ({ type: 'image_url', image_url: { url } })),
          ],
        } as T)
      : m
  );
}

/** Non-streaming completion. */
export async function openAiStyleChat(
  profile: OpenAiStyleProfile,
  prompt: string,
  systemPrompt?: string,
  options?: CloudChatOptions,
): Promise<CloudResponse> {
  // The task profile is mapped HERE, once, for every OpenAI-compatible
  // transport. Without a profile the caller's values are used verbatim.
  const resolved = applyTaskProfile(
    options?.taskProfile,
    { temperature: options?.temperature, maxTokens: options?.maxTokens },
    { temperature: 0.4, maxTokens: 2000 },
  );
  const model = options?.model || profile.model();
  const body: Record<string, unknown> = {
    model,
    messages: buildMessages(prompt, systemPrompt, (options as any)?.images),
    temperature: resolved.temperature,
    max_tokens: resolved.maxTokens,
    ...(profile.extraBody?.() ?? {}),
  };
  if (options?.tools?.length) {
    body.tools = options.tools;
    // `auto` unless the application has settled that ONE tool is the only
    // remaining action (the proposal follow-up). Never widens authority.
    body.tool_choice = options?.toolChoice ?? 'auto';
  }
  const reasoningEffort = await applyReasoning(body, profile, model, options);

  throwIfAborted(options?.signal);
  const res = await fetch(`${profile.baseUrl()}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${profile.apiKey() || 'no-key'}`,
    },
    body: JSON.stringify(body),
    signal: options?.signal,
  });
  if (!res.ok) throw new Error(errorText(res.status, await res.text().catch(() => res.statusText)));

  const data = (await res.json()) as {
    choices?: Array<{
      message?: {
        content?: string | null;
        /** Thinking-mode content (DeepSeek). Never the answer. */
        reasoning_content?: string | null;
        tool_calls?: Array<{ id?: string; function?: { name?: string; arguments?: string } }>;
      };
      /**
       * The provider's own stop reason. `length` means the completion budget
       * was exhausted — the fact a caller needs to tell truncation from a
       * malformed reply without guessing from the text.
       */
      finish_reason?: string | null;
    }>;
    usage?: {
      prompt_tokens: number;
      completion_tokens: number;
      total_tokens: number;
      /** DeepSeek reports the cache split; other providers may not. */
      prompt_cache_hit_tokens?: number;
      prompt_cache_miss_tokens?: number;
      /** Reasoning counted INSIDE `completion_tokens`, when the provider splits it. */
      completion_tokens_details?: { reasoning_tokens?: number };
      prompt_tokens_details?: { cached_tokens?: number };
    };
    model?: string;
    /** OpenAI-compatible completion id (the provider's own generation id). */
    id?: string;
  };

  const message = data.choices?.[0]?.message;
  const toolCalls = (message?.tool_calls ?? [])
    .filter((tc) => tc?.function?.name)
    .map((tc) => ({
      id: tc.id,
      name: String(tc.function?.name),
      args: (() => {
        try {
          return JSON.parse(tc.function?.arguments || '{}');
        } catch {
          return {};
        }
      })(),
    }));

  // Normalise the provider's usage ONCE, exactly as the OpenRouter transport
  // does: reasoning tokens the provider counted inside `completion_tokens` are
  // lifted to the generic `reasoning_tokens` field. An absent split is left
  // absent — it means "not stated", never zero.
  const reasoningRaw = data.usage?.completion_tokens_details?.reasoning_tokens;
  const reasoningTokens =
    reasoningRaw !== undefined && reasoningRaw !== null && Number.isFinite(Number(reasoningRaw))
      ? Number(reasoningRaw)
      : undefined;
  const usage = data.usage
    ? {
        ...data.usage,
        ...(reasoningTokens !== undefined ? { reasoning_tokens: reasoningTokens } : {}),
      }
    : undefined;

  return {
    response: message?.content ?? '',
    model: data.model || options?.model || profile.model(),
    // Provider-REPORTED identity only. `model` above keeps its legacy fallback;
    // this does not, so a compatibility result cannot claim a model the
    // provider never named.
    ...(typeof data.model === 'string' && data.model.trim()
      ? { reportedModel: data.model.trim() }
      : {}),
    ...(typeof data.id === 'string' && data.id.trim() ? { generationId: data.id.trim() } : {}),
    reasoningEffort,
    ...(typeof message?.reasoning_content === 'string' && message.reasoning_content
      ? { reasoningContent: message.reasoning_content }
      : {}),
    ...(toolCalls.length ? { toolCalls } : {}),
    ...(data.choices?.[0]?.finish_reason
      ? { finishReason: String(data.choices[0].finish_reason) }
      : {}),
    ...(usage ? { usage } : {}),
  };
}

/**
 * Streaming completion. Yields text chunks; native tool calls are emitted as one
 * encoded sentinel chunk at the end, exactly like the OpenRouter transport.
 */
export async function* openAiStyleStream(
  profile: OpenAiStyleProfile,
  messages: Array<{ role: string; content: string }>,
  options?: CloudChatOptions,
): AsyncGenerator<string, void, unknown> {
  const model = options?.model || profile.model();
  const resolved = applyTaskProfile(
    options?.taskProfile,
    { temperature: options?.temperature, maxTokens: options?.maxTokens },
    { temperature: 0.4, maxTokens: 2000 },
  );
  const requestBody: Record<string, unknown> = {
    model,
    // Native images attach to the last user message; without images this is the
    // exact array the caller passed.
    messages: attachImagesToLastUser(messages, options?.images),
    stream: true,
    max_tokens: resolved.maxTokens,
    temperature: resolved.temperature,
    // Ask for the final usage frame; without it a streamed request reports no
    // token usage and the cost accounting can only estimate the output.
    stream_options: { include_usage: true },
    ...(profile.extraBody?.() ?? {}),
  };
  if (options?.tools?.length) {
    requestBody.tools = options.tools;
    requestBody.tool_choice = options?.toolChoice ?? 'auto';
  }
  const reasoningEffort = await applyReasoning(requestBody, profile, model, options);
  // Report the effort the transport actually resolved. The compatibility
  // record must state EFFECTIVE reasoning, not echo the request.
  options?.onProviderMetadata?.({ reasoningEffort });

  throwIfAborted(options?.signal);
  const res = await fetch(`${profile.baseUrl()}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${profile.apiKey() || 'no-key'}`,
    },
    body: JSON.stringify(requestBody),
    signal: options?.signal,
  });
  if (!res.ok || !res.body) {
    throw new Error(errorText(res.status, await res.text().catch(() => res.statusText)));
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let textYielded = false;
  let hasToolCalls = false;
  // Provider identity, as the stream states it. Absent stays absent.
  let reportedModel: string | undefined;
  let generationId: string | undefined;
  const toolCallAccumulator: Record<number, { id: string; name: string; argsBuffer: string }> = {};

  try {
    while (true) {
      throwIfAborted(options?.signal);
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || trimmed === 'data: [DONE]') continue;
        if (!trimmed.startsWith('data: ')) continue;

        // The parse gets its OWN guard and guards nothing else: a malformed SSE
        // frame is a transport hiccup, everything else must propagate.
        let json: any;
        try {
          json = JSON.parse(trimmed.slice(6));
        } catch {
          continue;
        }

        if (json.error) throw new Error(`Provider error: ${JSON.stringify(json.error)}`);

        // Provider identity, when a frame carries it. OpenAI-compatible streams
        // put `id`/`model` on their frames; a provider that omits them leaves
        // the caller unverified rather than echoing the requested model.
        const frameModel =
          typeof json.model === 'string' && json.model.trim() ? json.model.trim() : undefined;
        const frameId =
          typeof json.id === 'string' && json.id.trim() ? json.id.trim() : undefined;
        if ((frameModel && frameModel !== reportedModel) || (frameId && frameId !== generationId)) {
          if (frameModel) reportedModel = frameModel;
          if (frameId) generationId = frameId;
          options?.onProviderMetadata?.({
            ...(reportedModel ? { model: reportedModel } : {}),
            ...(generationId ? { generationId } : {}),
          });
        }

        // Usage frames arrive with an EMPTY choices array — read them before
        // anything gated on a delta, or the one frame with the numbers is lost.
        if (json.usage && options?.onUsage) {
          const cacheHit = Number(json.usage.prompt_cache_hit_tokens);
          const detailReasoning = json.usage.completion_tokens_details?.reasoning_tokens;
          options.onUsage({
            inputTokens: Number(json.usage.prompt_tokens) || 0,
            outputTokens: Number(json.usage.completion_tokens) || 0,
            // Only when the provider actually reported it — an absent split is
            // unknown, and the cost path prices unknown as a cache miss rather
            // than assuming a discount.
            ...(Number.isFinite(cacheHit) ? { cacheHitInputTokens: cacheHit } : {}),
            ...(detailReasoning != null && Number.isFinite(Number(detailReasoning))
              ? { reasoningTokens: Number(detailReasoning) }
              : {}),
          });
        }

        const choice = json.choices?.[0];
        const delta = choice?.delta;
        // An in-stream failure is a failure, not an end of stream.
        if (choice?.finish_reason === 'error') {
          const detail = choice?.error ?? json.error ?? choice?.native_finish_reason ?? 'unknown';
          throw new Error(`Model error (finish_reason=error): ${JSON.stringify(detail)}`);
        }
        if (delta?.content) {
          textYielded = true;
          yield delta.content as string;
        }
        // Thinking-mode deltas are provider CONTEXT, never the answer. They are
        // reported to the caller (DeepSeek requires them echoed on a tool-call
        // continuation) but do NOT count as a yielded answer: a reasoning-only
        // stream that produces no content and no tool call is a failure, not an
        // empty reply.
        if (delta?.reasoning_content) {
          options?.onProviderReasoning?.(String(delta.reasoning_content));
        }
        if (delta?.tool_calls) {
          hasToolCalls = true;
          for (const tc of delta.tool_calls as any[]) {
            const idx = tc.index ?? 0;
            if (!toolCallAccumulator[idx]) {
              toolCallAccumulator[idx] = { id: tc.id || '', name: '', argsBuffer: '' };
            }
            if (tc.id) toolCallAccumulator[idx].id = tc.id;
            if (tc.function?.name) toolCallAccumulator[idx].name = tc.function.name;
            if (tc.function?.arguments) toolCallAccumulator[idx].argsBuffer += tc.function.arguments;
          }
        }
      }
    }
  } finally {
    reader.releaseLock();
  }

  if (hasToolCalls) {
    const entries = Object.entries(toolCallAccumulator).sort(([a], [b]) => Number(a) - Number(b));
    const nativeToolCalls = entries
      .filter(([, tc]) => tc.name)
      .map(([, tc]) => ({
        // Preserve the provider's tool-call id for the native tool-result
        // continuation (assistant tool_calls → tool message with tool_call_id).
        ...(tc.id ? { id: tc.id } : {}),
        function: { name: tc.name, arguments: tc.argsBuffer || '{}' },
      }));
    if (nativeToolCalls.length > 0) {
      const { encodeNativeToolCalls } = await import('./toolSchemas');
      yield encodeNativeToolCalls(nativeToolCalls);
    }
  }

  // No content and no tool call means the request did not answer. Silence is the
  // failure mode this repo has paid for most often; never let it through.
  if (!textYielded && !hasToolCalls) {
    throw new Error(
      `Provider returned no content for model "${model}". The model may have refused the ` +
        `request, hit its context limit, or be temporarily unavailable.`,
    );
  }
}
