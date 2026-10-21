/**
 * Gemini Direct Service — Cloud Text Intelligence via Google AI API
 *
 * Direct access to Google Gemini models without OpenRouter proxy.
 * Provides same interface as openRouterService for unified cloud routing.
 *
 * Default model: gemini-2.5-flash-lite (recommended - better free tier quotas)
 *
 * Usage:
 * - Set API key: geminiService.setApiKey('AIza...')
 * - Set model: geminiService.setModel('gemini-2.5-flash-lite')
 * - Chat: await geminiService.chat(prompt, systemPrompt, options)
 * - Stream: await geminiService.streamChat(messages, options)
 */

import { ToolCall } from '@/shared/types';
import { MODELS } from './models';
import { applyTaskProfile, type TaskProfile } from './atlasRuntime/taskProfile';
import { isUsableCredential } from './credentialState';

export interface GeminiResponse {
  response: string;
  model: string;
  /** The provider's own reported model (`modelVersion`), when it stated one. */
  reportedModel?: string;
  /** The provider's own response id (`responseId`), when it stated one. */
  generationId?: string;
  toolCalls?: ToolCall[];
  /** Why an otherwise-successful call produced nothing usable. See `explainGeminiEmpty`. */
  diagnostic?: string;
  /**
   * The structured fields behind `diagnostic`. Retained on every response (not
   * only an empty one) for bounded, content-free diagnostics — a caller can
   * distinguish `MALFORMED_FUNCTION_CALL` from `MAX_TOKENS` from a prompt-level
   * block. Never carries prompt or reply content.
   */
  finishReason?: string;
  blockReason?: string;
  candidateCount?: number;
  usage?: {
    prompt_tokens: number;
    completion_tokens: number;
    total_tokens: number;
  };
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
  tools?: GeminiTool[];
  /**
   * Gemini's OWN `usageMetadata`, as soon as a chunk carries it.
   *
   * A stream cannot return a value, so the accounting previously estimated
   * tokens from the output text alone — blind to the prompt, which is the part
   * that dominates a chat turn. Gemini reports `promptTokenCount` and
   * `candidatesTokenCount` on every chunk (cumulative), so the last call wins.
   */
  onUsage?: (usage: { inputTokens: number; outputTokens: number }) => void;
  /**
   * The provider's own response identity, as a STREAM reports it
   * (`modelVersion` / `responseId`). Absent when the provider sent none, and the
   * caller must record that as unverified rather than assuming the request.
   */
  onProviderMetadata?: (metadata: { model?: string; generationId?: string }) => void;
}

/**
 * Wrap up the ways Gemini can return a well-formed HTTP 200 with nothing in it.
 *
 * "Gemini returned no content" is a symptom, not a cause: the same sentence
 * covered a safety block, a truncated candidate, a response whose `content` was
 * present but had no parts, and a genuinely empty stream. All four are visible
 * in the response we already parse and were being thrown away — so a user was
 * told to "try a different model" when the request had simply been blocked by
 * a safety filter, or the output had hit its token ceiling.
 *
 * The leading phrase is kept byte-identical to the old message so existing
 * classification and tests still recognise it; the reason is appended.
 */
export interface GeminiEmptyReason {
  model: string;
  blockReason?: string;
  finishReason?: string;
  candidateCount: number;
  hadParts: boolean;
}

export function explainGeminiEmpty(reason: GeminiEmptyReason): string {
  const bits: string[] = [];
  if (reason.blockReason) bits.push(`promptFeedback.blockReason=${reason.blockReason}`);
  if (reason.finishReason) bits.push(`finishReason=${reason.finishReason}`);
  if (reason.candidateCount === 0) {
    bits.push('no candidates returned');
  } else if (!reason.hadParts) {
    bits.push(`${reason.candidateCount} candidate(s) returned with no content parts`);
  }
  const suffix = bits.length ? ` Reason: ${bits.join('; ')}.` : '';
  return `Gemini returned no content for model "${reason.model}".${suffix}`;
}

/**
 * Gemini tool definition (OpenAI-compatible format for function calling)
 */
export interface GeminiTool {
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

class GeminiService {
  private apiKey: string | null = null;
  private model: string = 'gemini-3.1-flash-lite'; // Default: current free-tier-friendly flash-lite (2.5 line is previous-gen)
  private baseUrl = 'https://generativelanguage.googleapis.com/v1beta';

  setApiKey(key: string) {
    // A decrypt/encrypt failure marker (`__DECRYPTION_FAILED__:…`) is non-empty
    // and would pass `isConfigured()`, then be sent to Google as the API key —
    // a 401/403 whose real cause (a salt mismatch on this data root) is local.
    // Refuse it here so the failure is reported as "not configured" before any
    // network use, never as a provider rejection.
    if (!isUsableCredential(key)) {
      this.apiKey = null;
      if (key && key.length > 0) {
        console.warn('[GeminiService] Refused to install a non-usable credential (decrypt/encrypt marker)');
      }
      return;
    }
    this.apiKey = key;
    console.log('[GeminiService] API key set');
  }

  setModel(model: string) {
    this.model = model;
    console.log('[GeminiService] Model set to:', model);
  }

  getModel(): string {
    return this.model;
  }

  isConfigured(): boolean {
    return isUsableCredential(this.apiKey);
  }

  /**
   * Send a chat request to Gemini API with optional tool calling
   */
  async chat(
    prompt: string,
    systemPrompt?: string,
    options?: ChatOptions
  ): Promise<GeminiResponse> {
    if (!this.apiKey) {
      throw new Error('Gemini API key not configured');
    }

    const model = options?.model || this.model;

    // Build messages array (Gemini uses 'contents' + 'system_instruction' format)
    const contents: Array<{ role: string; parts: Array<Record<string, unknown>> }> = [];

    // Build user parts — text + optional inline images
    const userParts: Array<Record<string, unknown>> = [{ text: prompt }];
    const imageDataUrls: string[] = (options as any)?.images || [];
    for (const dataUrl of imageDataUrls) {
      const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
      if (match) {
        userParts.push({
          inlineData: { mimeType: match[1], data: match[2] },
        });
      }
    }
    contents.push({ role: 'user', parts: userParts });

    // Native tools only when the caller passes them. An omitted `tools` used to
    // inject a hand-written 6-tool legacy list (create_task/create_note/…) into
    // every call — including JSON-only extraction (mail analysis, Skills, the
    // planner), which were then offered write tools they must never call.
    const tools = options?.tools ?? [];

    // Build request body for Gemini API — system prompt goes in system_instruction
    const resolved = applyTaskProfile(
      options?.taskProfile,
      { temperature: options?.temperature, maxTokens: options?.maxTokens },
      { temperature: MODELS.CLOUD_SAMPLING.temperature, maxTokens: 2048 },
    );
    const requestBody: Record<string, unknown> = {
      ...(systemPrompt && { system_instruction: { parts: [{ text: systemPrompt }] } }),
      contents,
      generationConfig: {
        temperature: resolved.temperature,
        topP: MODELS.CLOUD_SAMPLING.top_p,
        maxOutputTokens: resolved.maxTokens,
      },
      ...(tools.length > 0 && {
        tools: tools.map((tool) => ({
          functionDeclarations: [tool.function],
        })),
      }),
    };

    console.log('[GeminiService] Sending request to model:', model);

    try {
      const response = await fetch(
        `${this.baseUrl}/models/${model}:generateContent?key=${this.apiKey}`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(requestBody),
        }
      );

      if (!response.ok) {
        const error = await response.text();
        throw new Error(`Gemini API error: ${response.status} - ${error}`);
      }

      const data = await response.json();

      const blockReason: string | undefined = data.promptFeedback?.blockReason;
      const candidateCount: number = Array.isArray(data.candidates) ? data.candidates.length : 0;
      const candidate = candidateCount > 0 ? data.candidates[0] : undefined;
      const finishReason: string | undefined = candidate?.finishReason;
      // `content` is genuinely absent on a blocked or truncated candidate, and
      // the old `content.parts` dereference threw a TypeError there instead of
      // reporting the block.
      const parts: Array<{ functionCall?: any; text?: string }> = Array.isArray(candidate?.content?.parts)
        ? candidate.content.parts
        : [];

      // Extract text response
      let responseText = '';
      for (const part of parts) {
        if (part.text) {
          responseText += part.text;
        }
      }

      // Parse function calls if present
      const toolCalls = this.parseFunctionCalls(parts);

      // A 200 that carries nothing usable stays a well-formed empty response —
      // `chat()` is a completion primitive and its ~18 callers each decide what
      // an empty completion means. What they could not do before is say WHY,
      // because the reason (safety block / MAX_TOKENS / no candidates) was
      // discarded here. It rides along instead of being thrown away.
      const empty = !responseText.trim() && !toolCalls?.length;
      const diagnostic = empty
        ? explainGeminiEmpty({ model, blockReason, finishReason, candidateCount, hadParts: parts.length > 0 })
        : undefined;

      return {
        response: responseText,
        model: model,
        ...(typeof data.modelVersion === 'string' && data.modelVersion.trim()
          ? { reportedModel: data.modelVersion.trim() }
          : {}),
        ...(typeof data.responseId === 'string' && data.responseId.trim()
          ? { generationId: data.responseId.trim() }
          : {}),
        toolCalls,
        diagnostic,
        finishReason,
        blockReason,
        candidateCount,
        usage: data.usageMetadata
          ? {
              prompt_tokens: data.usageMetadata.promptTokenCount || 0,
              completion_tokens: data.usageMetadata.candidatesTokenCount || 0,
              total_tokens: data.usageMetadata.totalTokenCount || 0,
            }
          : undefined,
      };
    } catch (error) {
      console.error('[GeminiService] Error:', error);
      throw error;
    }
  }

  /**
   * Parse function calls from Gemini response parts
   */
  private parseFunctionCalls(
    parts: Array<{ functionCall?: any; text?: string }>
  ): ToolCall[] | undefined {
    const toolCalls: ToolCall[] = [];

    for (const part of parts) {
      if (part.functionCall) {
        const fc = part.functionCall;
        toolCalls.push({
          id: fc.id || `tool-${Date.now()}`,
          name: fc.name || '',
          args: this.safeParseArgs(fc.args),
        });
      }
    }

    return toolCalls.length > 0 ? toolCalls : undefined;
  }

  /**
   * Safely parse function arguments (can be object or string)
   */
  private safeParseArgs(args: any): Record<string, any> {
    if (!args) return {};
    if (typeof args === 'object') return args;
    if (typeof args === 'string') {
      try {
        return JSON.parse(args);
      } catch {
        return { raw: args };
      }
    }
    return {};
  }

  /**
   * Stream a chat request via Gemini API.
   * Yields text chunks as they arrive.
   */
  async *streamChat(
    messages: Array<{ role: string; content: string }>,
    options?: ChatOptions
  ): AsyncGenerator<string, void, unknown> {
    if (!this.apiKey) {
      throw new Error('Gemini API key not configured');
    }

    const model = options?.model || this.model;

    // Convert messages to Gemini format — extract system prompt as system_instruction
    let systemInstruction: { parts: Array<{ text: string }> } | undefined;
    const contents: Array<{ role: string; parts: Array<Record<string, unknown>> }> = [];

    const systemParts: string[] = [];
    for (const msg of messages) {
      if (msg.role === 'system') {
        // Gemini requires system prompts as top-level system_instruction.
        // Accumulate ALL system messages (don't overwrite) — multiple system messages
        // would otherwise silently drop all but the last one.
        systemParts.push(msg.content);
      } else {
        contents.push({
          role: msg.role === 'assistant' ? 'model' : 'user',
          parts: [{ text: msg.content }],
        });
      }
    }
    if (systemParts.length > 0) {
      systemInstruction = { parts: [{ text: systemParts.join('\n\n') }] };
    }

    // Gemini contents must start with a 'user' turn
    if (contents.length === 0 || contents[0].role !== 'user') {
      contents.unshift({ role: 'user', parts: [{ text: '.' }] });
    }

    // Native image parts (cloud vision turns): the ACTUAL pixels go to Gemini as
    // `inlineData` on the last user turn. Absent images leave the request exactly
    // as it was. Same shape `chat()` has always used.
    const streamImages: string[] = (options as any)?.images || [];
    if (streamImages.length > 0) {
      let lastUser = -1;
      for (let i = contents.length - 1; i >= 0; i -= 1) {
        if (contents[i].role === 'user') {
          lastUser = i;
          break;
        }
      }
      if (lastUser >= 0) {
        for (const dataUrl of streamImages) {
          const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
          if (match) {
            contents[lastUser].parts.push({ inlineData: { mimeType: match[1], data: match[2] } });
          }
        }
      }
    }

    // Enable native function calling only when tools are provided (same rule as
    // chat()). Convert OpenAI-compatible schemas to Gemini's functionDeclarations format.
    const toolsToUse = options?.tools ?? [];

    const streamResolved = applyTaskProfile(
      options?.taskProfile,
      { temperature: options?.temperature, maxTokens: options?.maxTokens },
      { temperature: MODELS.CLOUD_SAMPLING.temperature, maxTokens: 2048 },
    );
    const requestBody: Record<string, unknown> = {
      ...(systemInstruction && { system_instruction: systemInstruction }),
      contents,
      generationConfig: {
        temperature: streamResolved.temperature,
        topP: MODELS.CLOUD_SAMPLING.top_p,
        maxOutputTokens: streamResolved.maxTokens,
      },
    };

    if (toolsToUse.length > 0) {
      const { toGeminiFunctionDeclarations } = await import('./toolSchemas');
      (requestBody as any).tools = toGeminiFunctionDeclarations(toolsToUse as any);
    }

    console.log('[GeminiService] Streaming request to model:', model);

    try {
      const response = await fetch(
        `${this.baseUrl}/models/${model}:streamGenerateContent?key=${this.apiKey}&alt=sse`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(requestBody),
        }
      );

      if (!response.ok) {
        const error = await response.text();
        throw new Error(`Gemini API error: ${response.status} - ${error}`);
      }

      if (!response.body) {
        throw new Error('Gemini: no response body');
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let textYielded = false;
      const functionCallAccumulator: Array<{ name: string; args: any }> = [];
      // Diagnostics for the empty-stream case — the response itself carries the
      // real reason and the previous code discarded it. See `explainGeminiEmpty`.
      let blockReason: string | undefined;
      let finishReason: string | undefined;
      let candidateCount = 0;
      let sawParts = false;
      // Provider identity as the stream states it; never inferred from `model`.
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
            if (!trimmed || trimmed.startsWith(':')) continue;
            if (!trimmed.startsWith('data: ')) continue;

            let json: any;
            try {
              json = JSON.parse(trimmed.slice(6));
            } catch (parseErr) {
              console.warn('[GeminiService] Failed to parse SSE line:', trimmed.slice(0, 100));
              continue;
            }

            if (json.error) {
              throw new Error(
                `Gemini API error: ${json.error.code} - ${json.error.message || JSON.stringify(json.error)}`
              );
            }

            if (json.promptFeedback?.blockReason) {
              blockReason = String(json.promptFeedback.blockReason);
            }

            // Provider identity, when a chunk carries it. Gemini states
            // `modelVersion`/`responseId`; a chunk without them adds nothing.
            const frameModel =
              typeof json.modelVersion === 'string' && json.modelVersion.trim()
                ? json.modelVersion.trim()
                : undefined;
            const frameId =
              typeof json.responseId === 'string' && json.responseId.trim()
                ? json.responseId.trim()
                : undefined;
            if (
              (frameModel && frameModel !== reportedModel) ||
              (frameId && frameId !== generationId)
            ) {
              if (frameModel) reportedModel = frameModel;
              if (frameId) generationId = frameId;
              options?.onProviderMetadata?.({
                ...(reportedModel ? { model: reportedModel } : {}),
                ...(generationId ? { generationId } : {}),
              });
            }

            // usageMetadata is cumulative per chunk, so reporting each one and
            // keeping the last is correct. Read before the parts branch: a
            // final chunk can carry usage with no candidates.
            if (json.usageMetadata && options?.onUsage) {
              options.onUsage({
                inputTokens: Number(json.usageMetadata.promptTokenCount) || 0,
                outputTokens: Number(json.usageMetadata.candidatesTokenCount) || 0,
              });
            }

            // Loop over all parts — could be text or functionCall
            const candidates = Array.isArray(json.candidates) ? json.candidates : [];
            if (candidates.length > candidateCount) candidateCount = candidates.length;
            const fr = candidates[0]?.finishReason;
            if (typeof fr === 'string' && fr) finishReason = fr;
            const parts = candidates[0]?.content?.parts;
            if (parts && Array.isArray(parts)) {
              if (parts.length > 0) sawParts = true;
              for (const part of parts) {
                if (part.text) {
                  textYielded = true;
                  yield part.text;
                }
                if (part.functionCall) {
                  functionCallAccumulator.push(part.functionCall);
                }
              }
            }
          }
        }
      } finally {
        reader.releaseLock();
      }

      // After stream ends, emit function calls as native sentinel token.
      // agentController reads __NATIVE_TOOL_CALLS__:[json] and dispatches tools directly.
      if (functionCallAccumulator.length > 0) {
        const nativeToolCalls = functionCallAccumulator.map((fc) => ({
          function: {
            name: fc.name,
            // Gemini args are already an object — serialize to string for uniform format
            arguments: typeof fc.args === 'string' ? fc.args : JSON.stringify(fc.args || {}),
          },
        }));
        const { encodeNativeToolCalls } = await import('./toolSchemas');
        yield encodeNativeToolCalls(nativeToolCalls);
      }

      // Only throw if no text AND no function calls at all. Name the cause we
      // actually observed rather than assuming "model unavailable".
      if (!textYielded && functionCallAccumulator.length === 0) {
        throw new Error(
          explainGeminiEmpty({ model, blockReason, finishReason, candidateCount, hadParts: sawParts })
        );
      }
    } catch (error) {
      console.error('[GeminiService] Stream error:', error);
      throw error;
    }
  }

  /**
   * Convert tool calls to action block format for unified execution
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

export const geminiService = new GeminiService();
