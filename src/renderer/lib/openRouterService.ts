/**
 * OpenRouter AI Service — Cloud Text Intelligence
 *
 * Default cloud model: google/gemini-2.5-flash
 *
 * Roles by provider mode:
 *   ollama   → not used (pure local)
 *   hybrid   → used only for doc analysis (hasInlineDocContext) + TTF consent fallback
 *   openrouter → all text requests go here (replaces the local main model)
 *
 * Uses OpenAI-compatible streaming API via OpenRouter.
 * Converts function_call / tool_calls → action blocks for unified execution.
 *
 * Usage:
 * - Set API key: openRouterService.setApiKey('sk-or-v1-...')
 * - Set model: openRouterService.setModel('google/gemini-2.5-flash')
 * - Chat: await openRouterService.streamChat(messages, options)
 */

import { ToolCall } from '@/shared/types';
import { isUsableCredential } from './credentialState';
import { INTENDED_DEFAULT_CLOUD_MODEL } from './defaultCloudRoute';
import { MODELS } from './models';
import { resolveReasoningForRequest } from './atlasReasoning/policy';
import type { ReasoningRequestSignals } from './atlasReasoning/bands';
import { completionBudgetForRequest } from './atlasReasoning/budget';
import { applyTaskProfile, type TaskProfile } from './atlasRuntime/taskProfile';
import { attachImagesToLastUser } from './openAiStyleCore';
import type { CloudChatMessage } from './cloudMessages';

/**
 * Application-identification headers documented by OpenRouter (`HTTP-Referer`
 * is the app URL, `X-OpenRouter-Title` the app name; `X-Title` is kept as the
 * older alias). Sent on every generation request so
 * usage is attributed to Gunnars Notebook; they carry no credential and no user
 * or document content. Exported so a test can pin the one pair.
 */
export const OPENROUTER_APP_URL = 'https://github.com/GunnarsNotebook';
export const OPENROUTER_APP_NAME = 'Gunnars Notebook';

/**
 * Ask the ONE Atlas reasoning policy what effort this route should carry, put it
 * on the body, then give the body its reasoning-aware TOTAL completion budget.
 *
 * The policy owns capability, the ceiling and the task class; `budget.ts` owns
 * the arithmetic that reasoning tokens share the completion allowance on this
 * route. This transport only maps the result to OpenRouter's own fields —
 * `reasoning: { effort }` and `max_tokens`. The body's existing `max_tokens` is
 * the desired VISIBLE budget; `completionBudgetForRequest` returns the provider
 * total (`visible + reserve`, clamped to the model maximum). `null` effort means
 * "send nothing" and contributes no reserve.
 */
async function applyReasoning(
  requestBody: Record<string, unknown>,
  model: string,
  options?: ChatOptions,
): Promise<string | null> {
  if (options?.disableReasoning) {
    applyCompletionBudget(requestBody, model, null);
    return null;
  }
  const resolution = await resolveReasoningForRequest({
    provider: 'openrouter',
    model,
    signals: {
      ...(options?.reasoning ?? {}),
      taskProfile: options?.taskProfile,
      override: options?.reasoning?.override ?? null,
    },
  });
  if (resolution.effort) requestBody.reasoning = { effort: resolution.effort };
  applyCompletionBudget(requestBody, model, resolution.effort);
  return resolution.effort;
}

/**
 * Grow the body's `max_tokens` from the desired VISIBLE budget to the provider
 * TOTAL. Only when a bound is actually sent — with no `max_tokens` the provider
 * applies its own maximum and reasoning cannot truncate the visible answer.
 */
function applyCompletionBudget(
  requestBody: Record<string, unknown>,
  model: string,
  effort: string | null,
): void {
  const visible = typeof requestBody.max_tokens === 'number' ? requestBody.max_tokens : null;
  if (visible === null) return;
  const budget = completionBudgetForRequest({ provider: 'openrouter', model, effort, visibleBudget: visible });
  if (budget.effectiveBudget !== visible) requestBody.max_tokens = budget.effectiveBudget;
}

export interface OpenRouterResponse {
  response: string;
  model: string;
  /** The provider's own reported response model, when it stated one. */
  reportedModel?: string;
  /** The provider's own generation id (`id` on the completion), when present. */
  generationId?: string;
  /** The reasoning effort actually sent (`null` when none was), for diagnostics. */
  reasoningEffort?: string | null;
  toolCalls?: ToolCall[];
  usage?: {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
    /**
     * Reasoning tokens counted INSIDE `completion_tokens` (OpenRouter
     * `completion_tokens_details.reasoning_tokens`), lifted to the generic field.
     * `undefined` = the provider stated no split — never zero.
     */
    reasoning_tokens?: number;
  };
  /** The provider's own finish reason (`stop`, `length`, `tool_calls`, …). */
  finishReason?: string;
}

export interface ChatOptions {
  model?: string;
  systemPrompt?: string;
  temperature?: number;
  maxTokens?: number;
  /**
   * The SEMANTIC task (see `atlasRuntime/taskProfile.ts`). Mapped here, inside
   * the transport — never by callers branching on model names. Omitted ⇒ the
   * caller's values go out exactly as before.
   */
  taskProfile?: TaskProfile;
  /**
   * Adaptive-reasoning signals (see `atlasReasoning/`). The ONE policy decides
   * the effort; this transport maps it to OpenRouter's `reasoning` field.
   */
  reasoning?: ReasoningRequestSignals;
  tools?: OpenRouterTool[];
  /**
   * Tool choice, as an OpenAI-compatible provider accepts it. Omitted ⇒ `auto`.
   * The proposal follow-up names `propose_canonical_records`; see
   * `CloudChatOptions.toolChoice`.
   */
  toolChoice?: 'auto' | 'none' | 'required' | { type: 'function'; function: { name: string } };
  /** Force this ONE request to run without reasoning (see CloudChatOptions). */
  disableReasoning?: boolean;
  /**
   * The provider's OWN token usage, as soon as the transport reports it.
   *
   * A streamed response cannot return a value, so the accounting had no way to
   * learn the prompt size and fell back to `responseText.length / 4` — counting
   * the output only. On a real Atlas turn the prompt is ~8k tokens against
   * ~200 output, so every streamed turn was undercounted by an order of
   * magnitude. OpenRouter reports usage on a final frame once
   * `stream_options.include_usage` is set; this carries it out.
   */
  onUsage?: (usage: { inputTokens: number; outputTokens: number }) => void;
  /**
   * The provider's own response identity, as a STREAM reports it. OpenRouter
   * includes `id` and `model` on its completion frames; a stream that omits them
   * must leave the caller unverified rather than defaulting to the request.
   */
  onProviderMetadata?: (metadata: { model?: string; generationId?: string }) => void;
}

/**
 * OpenAI-compatible tool definition
 */
export interface OpenRouterTool {
  type: 'function';
  function: {
    name: string;
    description: string;
    parameters: {
      type: 'object';
      properties: Record<string, unknown>;
      required?: string[];
    };
  };
}

class OpenRouterService {
  private apiKey: string | null = null;
  // The compiled default is the INTENDED ONE ATLAS route: the pinned DeepSeek
  // V4.1 Flash 1017 snapshot. This matters before settings hydration — e.g. the
  // header health probe runs on mount — so a fresh install never reaches an
  // unrelated model first. An explicit stored model (`setModel`) always wins.
  private model: string = INTENDED_DEFAULT_CLOUD_MODEL;
  private baseUrl = 'https://openrouter.ai/api/v1';

  setApiKey(key: string) {
    // Refuse a decrypt/encrypt failure marker: it is non-empty, so it would
    // pass `isConfigured()` and be sent as the bearer token, turning a local
    // decryption failure into a misleading provider 401/403 (see
    // credentialState.ts). The key is cleared so the failure reads as
    // "not configured" before any network use.
    if (!isUsableCredential(key)) {
      this.apiKey = null;
      if (key && key.length > 0) {
        console.warn('[OpenRouterService] Refused to install a non-usable credential (decrypt/encrypt marker)');
      }
      return;
    }
    this.apiKey = key;
    // Never log the key, not even a prefix: a key fragment is still a key
    // fragment, and it ends up in the in-app log viewer, console captures and
    // the user's support screenshots. Presence and length only.
    console.log('[OpenRouterService] API key set | present:', !!key, '| length:', key?.length ?? 0);
  }

  setModel(model: string) {
    this.model = model;
    console.log('[OpenRouterService] Model set to:', model);
  }

  getModel(): string {
    return this.model;
  }

  isConfigured(): boolean {
    return isUsableCredential(this.apiKey);
  }

  /**
   * Send a chat request to OpenRouter with optional tool calling
   */
  async chat(
    prompt: string,
    systemPrompt?: string,
    options?: ChatOptions
  ): Promise<OpenRouterResponse> {
    if (!this.apiKey) {
      throw new Error('OpenRouter API key not configured');
    }

    const model = options?.model || this.model;
    const messages: Array<{ role: string; content: string | Array<{ type: string; [k: string]: unknown }> }> = [];

    if (systemPrompt) {
      messages.push({ role: 'system', content: systemPrompt });
    }

    // Build multimodal user message when images are present
    if ((options as any)?.images?.length) {
      const imageParts = ((options as any).images as string[]).map((dataUrl: string) => ({
        type: 'image_url',
        image_url: { url: dataUrl },
      }));
      messages.push({
        role: 'user',
        content: [{ type: 'text', text: prompt }, ...imageParts],
      });
    } else {
      messages.push({ role: 'user', content: prompt });
    }

    const resolved = applyTaskProfile(
      options?.taskProfile,
      { temperature: options?.temperature, maxTokens: options?.maxTokens },
      { temperature: MODELS.CLOUD_SAMPLING.temperature, maxTokens: 2000 },
    );
    const requestBody: Record<string, unknown> = {
      model,
      messages,
    };

    requestBody.temperature = resolved.temperature;
    requestBody.top_p = MODELS.CLOUD_SAMPLING.top_p;
    if (options?.taskProfile) {
      // The profile owns the bound — a document turn must have room to finish.
      requestBody.max_tokens = resolved.maxTokens;
    } else if (options?.maxTokens) {
      requestBody.max_tokens = options.maxTokens;
    }

    // Native tools only when the caller passes them. An omitted `tools` used to
    // inject a hand-written 6-tool legacy list (create_task/create_note/…) into
    // every call — including JSON-only extraction (mail analysis, Skills, the
    // planner), which were then offered write tools they must never call.
    const tools = options?.tools ?? [];
    if (tools.length > 0) {
      requestBody.tools = tools;
      requestBody.tool_choice = options?.toolChoice ?? 'auto';
    }
    const reasoningEffort = await applyReasoning(requestBody, model, options);

    console.log('[OpenRouterService] Sending request to model:', model);

    try {
      const response = await fetch(`${this.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
          'HTTP-Referer': OPENROUTER_APP_URL,
          'X-OpenRouter-Title': OPENROUTER_APP_NAME,
          'X-Title': OPENROUTER_APP_NAME,
        },
        body: JSON.stringify(requestBody),
      });

      if (!response.ok) {
        const error = await response.text();
        throw new Error(`OpenRouter API error: ${response.status} - ${error}`);
      }

      const data = await response.json();

      if (!data.choices || data.choices.length === 0) {
        throw new Error('No response from OpenRouter');
      }

      const choice = data.choices[0];
      // An in-stream model failure is loud on the STREAM path (v3.52.0) and was
      // silent here: OpenRouter reports `finish_reason: "error"` with empty
      // content (measured live: Google upstream `MALFORMED_FUNCTION_CALL`), and
      // this method returned an empty string as if the model had answered
      // nothing. A caller then cannot tell "empty answer" from "the provider
      // refused the request".
      if (choice?.finish_reason === 'error') {
        const native = (choice as any).native_finish_reason || 'unknown';
        throw new Error(`OpenRouter model error (${native})`);
      }
      const message = choice?.message;
      const content = message?.content || '';

      // Parse tool_calls for parity with local model action blocks
      const toolCalls = this.parseToolCalls(message?.tool_calls);

      // Normalise the generic usage shape ONCE here: reasoning tokens the
      // provider counted inside `completion_tokens` are lifted to the generic
      // `reasoning_tokens` field. Generic, not OpenRouter-specific — any caller
      // that reads usage sees the split without knowing this provider.
      const usage = this.normalizeUsage(data.usage);

      return {
        response: content,
        model: data.model || model,
        // Only a provider-REPORTED value is evidence of identity. `model` above
        // deliberately falls back to the request for legacy callers; this field
        // does not, so a compatibility result can never claim a model the
        // provider never named.
        ...(typeof data.model === 'string' && data.model.trim()
          ? { reportedModel: data.model.trim() }
          : {}),
        ...(typeof data.id === 'string' && data.id.trim()
          ? { generationId: data.id.trim() }
          : {}),
        reasoningEffort,
        toolCalls,
        ...(usage ? { usage } : {}),
        // Retained so a caller can tell a normal stop from a max-output or
        // in-stream failure without re-parsing. `length` is the truncation the
        // reasoning budget exists to prevent.
        ...(choice?.finish_reason ? { finishReason: String(choice.finish_reason) } : {}),
      };
    } catch (error) {
      console.error('[OpenRouterService] Error:', error);
      throw error;
    }
  }

  /**
   * Normalise the provider's raw usage into the generic shape: lift the nested
   * `completion_tokens_details.reasoning_tokens` to the top-level generic field.
   * `undefined` is preserved when the provider states no split.
   */
  private normalizeUsage(raw: any): OpenRouterResponse['usage'] | undefined {
    if (!raw || typeof raw !== 'object') return undefined;
    const detailReasoning = raw?.completion_tokens_details?.reasoning_tokens;
    const reasoning = Number(detailReasoning);
    return {
      prompt_tokens: Number(raw.prompt_tokens) || 0,
      completion_tokens: Number(raw.completion_tokens) || 0,
      total_tokens: Number(raw.total_tokens) || 0,
      ...(detailReasoning != null && Number.isFinite(reasoning) ? { reasoning_tokens: reasoning } : {}),
    };
  }

  /**
   * Parse OpenAI-style tool_calls into our ToolCall format
   */
  private parseToolCalls(toolCalls: any[]): ToolCall[] | undefined {    if (!toolCalls || !Array.isArray(toolCalls) || toolCalls.length === 0) {
      return undefined;
    }

    return toolCalls.map((tc, index) => ({
      id: tc.id || `tool-${Date.now()}-${index}`,
      name: tc.function?.name || '',
      args: this.safeParseArgs(tc.function?.arguments),
    }));
  }

  /**
   * Safely parse function arguments
   */
  private safeParseArgs(args: string): Record<string, any> {
    if (!args) return {};
    try {
      return JSON.parse(args);
    } catch {
      return { raw: args };
    }
  }

  /**
   * Stream a chat request via OpenRouter (SSE, OpenAI-compatible format).
   * Yields text chunks as they arrive, same interface as ollamaService.streamChatResponse.
   */
  async *streamChat(
    messages: CloudChatMessage[],
    options?: ChatOptions
  ): AsyncGenerator<string, void, unknown> {
    if (!this.apiKey) {
      throw new Error('OpenRouter API key not configured');
    }

    const model = options?.model || this.model;
    const resolved = applyTaskProfile(
      options?.taskProfile,
      { temperature: options?.temperature, maxTokens: options?.maxTokens },
      { temperature: MODELS.CLOUD_SAMPLING.temperature, maxTokens: 2000 },
    );
    const requestBody: Record<string, unknown> = {
      model,
      // Native images attach to the last user message (cloud vision turns);
      // without images this is the exact array the caller passed.
      messages: attachImagesToLastUser(messages, (options as any)?.images),
      stream: true,
      // Ask for the final usage frame. Without it a streamed request reports no
      // token usage at all, which is why streamed turns could only ever be
      // estimated from output length. Widely supported; harmless when ignored.
      stream_options: { include_usage: true },
    };
    if (options?.taskProfile) requestBody.max_tokens = resolved.maxTokens;
    else if (options?.maxTokens) requestBody.max_tokens = options.maxTokens;
    requestBody.temperature = resolved.temperature;
    requestBody.top_p = MODELS.CLOUD_SAMPLING.top_p;
    // Pass tools for native function calling when provided.
    // OpenRouter supports OpenAI-compatible tool calling for most models.
    // For models that don't support tools, we fall back to action block parsing.
    if (options?.tools && options.tools.length > 0) {
      requestBody.tools = options.tools;
      requestBody.tool_choice = options?.toolChoice ?? 'auto';
    }
    await applyReasoning(requestBody, model, options);

    console.log('[OpenRouterService] Streaming request to model:', model);
    // Presence and length only — never a key prefix (see setApiKey).
    console.log('[OpenRouterService] API key present:', !!this.apiKey, '| length:', this.apiKey?.length ?? 0);

    const response = await fetch(`${this.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        'Content-Type': 'application/json',
        'HTTP-Referer': OPENROUTER_APP_URL,
        'X-OpenRouter-Title': OPENROUTER_APP_NAME,
        'X-Title': OPENROUTER_APP_NAME,
      },
      body: JSON.stringify(requestBody),
    });

    if (!response.ok) {
      const error = await response.text();
      throw new Error(`OpenRouter API error: ${response.status} - ${error}`);
    }

    if (!response.body) {
      throw new Error('OpenRouter: no response body');
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    // Accumulate native tool_calls across streaming chunks
    const toolCallAccumulator: Record<number, { id: string; name: string; argsBuffer: string }> =
      {};
    let hasToolCalls = false;
    // Did the provider ever send a single content delta? A stream that ends
    // having sent none is a FAILURE, not an empty answer — see the guard after
    // the loop.
    let textYielded = false;
    // Provider identity as the STREAM reports it. OpenRouter includes `id` and
    // `model` on its frames; if a stream never states them the caller stays
    // unverified — the requested model is never substituted for evidence.
    let reportedModel: string | undefined;
    let generationId: string | undefined;

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';

        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed || trimmed === 'data: [DONE]') continue;
          if (!trimmed.startsWith('data: ')) continue;

          // The parse gets its OWN guard, and it guards nothing else.
          //
          // This was one `try` around the whole body whose catch re-threw only
          // messages starting with `OpenRouter API error:`. The finish_reason
          // check below throws `OpenRouter model error (…)`, which does not
          // match that prefix — so the single check written to catch an
          // in-stream model failure was swallowed into a `console.warn`, the
          // stream ended with zero content and no exception, and the AI
          // requests panel recorded the turn as `Tókst` with no tokens.
          //
          // That is what an empty Atlas answer looked like from the outside:
          // asked four times to close an RFI, the chat showed nothing at all
          // and every log said the request had succeeded. `geminiService`
          // never had this bug because its parse guard was already scoped to
          // the parse — a malformed SSE frame is a transport hiccup and is
          // skipped; everything else must propagate.
          let json: any;
          try {
            json = JSON.parse(trimmed.slice(6));
          } catch {
            console.warn('[OpenRouterService] Failed to parse SSE line:', trimmed.slice(0, 100));
            continue;
          }

          if (json.error) {
            throw new Error(`OpenRouter API error: ${JSON.stringify(json.error)}`);
          }
          // Provider identity, when the frame carries it. Emitted only when a
          // value actually arrives, so a metadata-less stream reports nothing
          // rather than echoing the model that was asked for.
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
          // Reported BEFORE the choices are read: the usage frame that
          // `include_usage` produces carries `usage` with an EMPTY `choices`
          // array, so anything gated on a delta would skip the one frame that
          // has the numbers.
          if (json.usage && options?.onUsage) {
            const detailReasoning = json.usage.completion_tokens_details?.reasoning_tokens;
            options.onUsage({
              inputTokens: Number(json.usage.prompt_tokens) || 0,
              outputTokens: Number(json.usage.completion_tokens) || 0,
              ...(detailReasoning != null && Number.isFinite(Number(detailReasoning))
                ? { reasoningTokens: Number(detailReasoning) }
                : {}),
            });
          }
          const delta = json.choices?.[0]?.delta;
          const finishReason = json.choices?.[0]?.finish_reason;
          // Debug: log non-trivial deltas
          if (delta && (delta.tool_calls || finishReason)) {
            console.log('[OpenRouterService] SSE delta:', JSON.stringify({ delta, finishReason }));
          }
          // OpenRouter signals in-stream model errors via finish_reason: "error".
          //
          // `unknown` was the fallback and it discarded the one field that names
          // the real cause — `native_finish_reason`, which is where OpenRouter
          // carries the upstream provider's reason (e.g.
          // `MALFORMED_FUNCTION_CALL` from the Google backend). Reported live as
          // `finish_reason=error: "unknown"` while the sibling provider was
          // saying exactly what had gone wrong; the difference was our parser,
          // not the provider.
          if (finishReason === 'error') {
            const choice = json.choices?.[0];
            const native = choice?.native_finish_reason;
            const errDetail =
              choice?.message?.content ??
              choice?.error ??
              json.error ??
              (native ? { native_finish_reason: native } : 'unknown');
            throw new Error(
              `OpenRouter model error (finish_reason=error): ${JSON.stringify(errDetail)}`
            );
          }
          // Yield any text content
          if (delta?.content) {
            textYielded = true;
            yield delta.content;
          }
          // Accumulate tool_calls (native function calling)
          if (delta?.tool_calls) {
            hasToolCalls = true;
            for (const tc of delta.tool_calls) {
              const idx = tc.index ?? 0;
              if (!toolCallAccumulator[idx]) {
                toolCallAccumulator[idx] = { id: tc.id || '', name: '', argsBuffer: '' };
              }
              if (tc.id) toolCallAccumulator[idx].id = tc.id;
              if (tc.function?.name) toolCallAccumulator[idx].name = tc.function.name;
              if (tc.function?.arguments)
                toolCallAccumulator[idx].argsBuffer += tc.function.arguments;
            }
          }
        }
      }
    } finally {
      reader.releaseLock();
    }

    // After stream ends, emit accumulated tool_calls as native sentinel token.
    // agentController reads __NATIVE_TOOL_CALLS__:[json] and dispatches tools directly.
    console.log(
      '[OpenRouterService] Stream ended. hasToolCalls:',
      hasToolCalls,
      'accumulator:',
      JSON.stringify(toolCallAccumulator)
    );
    if (hasToolCalls) {
      const entries = Object.entries(toolCallAccumulator).sort(([a], [b]) => Number(a) - Number(b));
      const nativeToolCalls: Array<{ id?: string; function: { name: string; arguments: string } }> = [];
      for (const [, tc] of entries) {
        if (tc.name) {
          nativeToolCalls.push({
            // The provider's own tool-call id, preserved so the native
            // tool-result continuation can reference it. A transport that never
            // emitted one leaves it undefined and the continuation generates one.
            ...(tc.id ? { id: tc.id } : {}),
            function: {
              name: tc.name,
              arguments: tc.argsBuffer || '{}',
            },
          });
        }
      }
      if (nativeToolCalls.length > 0) {
        const { encodeNativeToolCalls } = await import('./toolSchemas');
        yield encodeNativeToolCalls(nativeToolCalls);
      }
    }

    // A stream that ends having produced NO content and NO tool call did not
    // answer. `geminiService.streamChat` has always ended with exactly this
    // check; OpenRouter never did, so the same provider failure was loud on
    // one cloud provider and completely silent on the other — and OpenRouter
    // is the default. Throwing routes it into `explainCloudFailure`, which is
    // where a cause the user can act on comes from.
    if (!textYielded && !hasToolCalls) {
      throw new Error(
        `OpenRouter returned no content for model "${model}". The model may have refused the ` +
          `request, hit its context limit, or be temporarily unavailable. ` +
          `Try again, or pick a different model in Settings → AI.`
      );
    }
  }

  /**
   * Convert tool calls to action block format for unified execution
   * This provides parity with local model action blocks
   */
  toolCallsToActionBlocks(toolCalls: ToolCall[]): string {
    return toolCalls
      .map(
        (tc) => `
\`\`\`action
{"tool": "${tc.name}", "args": ${JSON.stringify(tc.args)}}
\`\`\``
      )
      .join('\n');
  }
}

export const openRouterService = new OpenRouterService();
