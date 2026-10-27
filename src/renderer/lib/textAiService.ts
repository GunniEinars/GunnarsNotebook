/**
 * Text AI Service — the llama-server side of the local stack.
 *
 * Owns every path that talks to the MAIN text model: interactive chat (streaming), the
 * non-streaming chat/tool calls background agents use, and the tool-routing request.
 * All of it resolves through BackendRouter (see aiBackendChat), so it follows AI_BACKEND
 * rather than assuming a server.
 *
 * Split out of ollamaService.ts, which had grown to span BOTH backends behind a name that
 * only described one of them. That mismatch was not cosmetic: it is what led four separate
 * places to warm, health-check and advertise the llama-server model against Ollama, breaking
 * the Atlas loop and nagging the user to `ollama pull` a model Ollama never held.
 *
 * What stays in ollamaService: vision, OCR, embeddings, Ollama health, and the warmup that
 * routes per model. What is shared sits in its own modules — aiRequestQueue (both services
 * enqueue there; they compete for the same CPU), aiThinkUtils, aiActivity, aiLimits,
 * aiMessageUtils, aiRouting.
 */

import { AgentResponse } from '../types/agent';
import { MODELS, logRequestMetrics, getModelKeepAlive } from './models';
import { tauriAdapter } from './tauriAdapter';
import { aiRequestQueue } from './aiRequestQueue';
import { needsThinkFalse, stripThinkingContent, suppressThinking } from './aiThinkUtils';
import { noteUserRequest as markUserRequest } from './aiActivity';
import { backendAwareTextChat } from './aiBackendChat';
import { buildMessages, parseJsonResponse, extractToolCalls } from './aiMessageUtils';
import { STANDARD_NUM_CTX, CHAT_NUM_PREDICT, TOOL_NUM_PREDICT, LOCAL_THINKING } from './aiLimits';

export class TextAiService {
  /** Shared with ollamaService — vision and chat must not run concurrently on one CPU. */
  private requestQueue = aiRequestQueue;

  async executeChatRequest(
    prompt: string,
    systemPrompt?: string,
    signal?: AbortSignal,
    model?: string
  ): Promise<AgentResponse> {
    const selectedModel = model || MODELS.default;
    markUserRequest();

    return this.requestQueue.enqueue(selectedModel, 'chat-request', async () => {
      const startTime = Date.now();
      const messages = suppressThinking(
        buildMessages(systemPrompt, prompt),
        selectedModel
      );

      try {
        // Backend-aware non-streaming TEXT inference (llama.cpp :8080, not Ollama :11434).
        console.log(`[OllamaService] Chat request via backend-aware path (${selectedModel})`);
        const data = await backendAwareTextChat(
          messages,
          selectedModel,
          CHAT_NUM_PREDICT(),
          MODELS.LIMITS.chat.temperature,
          signal
        );
        const totalDuration = Date.now() - startTime;
        const content = stripThinkingContent(data.message?.content || '');

        // Log metrics
        logRequestMetrics({
          model: selectedModel,
          numCtx: STANDARD_NUM_CTX,
          promptTokens: data.prompt_eval_count,
          completionTokens: data.eval_count,
          ttftMs: data.prompt_eval_duration ? data.prompt_eval_duration / 1e6 : totalDuration,
          totalLatencyMs: totalDuration,
          tokensPerSecond:
            data.eval_count && data.eval_duration
              ? data.eval_count / (data.eval_duration / 1e9)
              : undefined,
          isJob: false,
          timestamp: new Date().toISOString(),
          success: content.trim().length > 0,
          ...(content.trim().length === 0
            ? { errorMessage: 'Model returned an empty response.' }
            : {}),
        });

        return {
          content,
          agentName: 'Atlas',
          toolCalls: [],
          metadata: { model: selectedModel, duration: totalDuration, tier: 'chat' },
        };
      } catch (error) {
        console.error('[OllamaService] Chat request error:', error);
        throw error;
      }
    });
  }

  /**
   * Execute chat with full messages array (system + history + user).
   * REQUIRED: All foreground chat must use streaming (streamChatResponse).
   * This method is for background jobs only.
   */
  async executeChatMessages(
    messages: Array<{ role: string; content: string }>,
    model: string = MODELS.default,
    signal?: AbortSignal,
    /**
     * Optional explicit temperature. When omitted, the chat default applies —
     * every existing caller is byte-for-byte unchanged. The Atlas capability
     * verifier passes 0 (a diagnostic probe is not a creative turn); normal
     * chat, background jobs and the autonomous loop never set it.
     */
    temperature?: number
  ): Promise<AgentResponse> {
    markUserRequest();

    return this.requestQueue.enqueue(model, 'chat-messages', async () => {
      const startTime = Date.now();
      const preparedMessages = suppressThinking(messages, model);

      try {
        console.log(`[OllamaService] Chat (messages) via backend-aware path ${model}, turns=${messages.length}`);
        const data = await backendAwareTextChat(
          preparedMessages,
          model,
          CHAT_NUM_PREDICT(),
          temperature ?? MODELS.LIMITS.chat.temperature,
          signal
        );
        const totalDuration = Date.now() - startTime;
        const content = stripThinkingContent(data.message?.content || '');

        logRequestMetrics({
          model,
          numCtx: STANDARD_NUM_CTX,
          promptTokens: data.prompt_eval_count,
          completionTokens: data.eval_count,
          ttftMs: data.prompt_eval_duration ? data.prompt_eval_duration / 1e6 : totalDuration,
          totalLatencyMs: totalDuration,
          isJob: false,
          timestamp: new Date().toISOString(),
          success: content.trim().length > 0,
          ...(content.trim().length === 0
            ? { errorMessage: 'Model returned an empty response.' }
            : {}),
        });

        return {
          content,
          agentName: 'Atlas',
          toolCalls: [],
          metadata: { model, duration: totalDuration, tier: 'chat' },
        };
      } catch (error) {
        console.error('[OllamaService] Chat messages error:', error);
        throw error;
      }
    });
  }

  /**
   * Execute a tool routing request (backward compatibility).
   * Unified model: uses same chat endpoint with tool-optimized settings.
   * @deprecated Use unified chat methods instead
   */
  async executeToolRequest(
    prompt: string,
    systemPrompt: string,
    signal?: AbortSignal
  ): Promise<AgentResponse> {
    const model = MODELS.foreground; // Tool routing always uses foreground (fast 4b)
    console.log(`[OllamaService] Tool request via foreground model ${model}`);

    const startTime = Date.now();
    const messages = suppressThinking(buildMessages(systemPrompt, prompt), model);

    return this.requestQueue.enqueue(model, 'tool-request', async () => {
      try {
        // Backend-aware: tool routing uses low temperature for deterministic JSON.
        const data = await backendAwareTextChat(
          messages,
          model,
          TOOL_NUM_PREDICT(),
          MODELS.LIMITS.tool.temperature,
          signal
        );
        const duration = Date.now() - startTime;

        const responseText = stripThinkingContent(data.message?.content || '');
        const parsed = parseJsonResponse(responseText);
        const toolCalls = extractToolCalls(parsed);

        // Log metrics
        const producedToolCall = toolCalls.length > 0;
        const producedText = String(responseText ?? '').trim().length > 0;
        logRequestMetrics({
          model,
          numCtx: STANDARD_NUM_CTX,
          promptTokens: data.prompt_eval_count,
          completionTokens: data.eval_count,
          ttftMs: data.prompt_eval_duration ? data.prompt_eval_duration / 1e6 : duration,
          totalLatencyMs: duration,
          isJob: false,
          timestamp: new Date().toISOString(),
          success: producedText || producedToolCall,
          ...(!producedText && !producedToolCall
            ? { errorMessage: 'Model returned an empty response.' }
            : {}),
        });

        return {
          content: String(parsed.response || parsed.thought || responseText || '').trim(),
          agentName: 'Atlas',
          toolCalls,
          metadata: { model, duration, tier: 'tool' },
        };
      } catch (error) {
        console.error('[OllamaService] Tool request error:', error);
        throw error;
      }
    });
  }

  /**
   * Generic completion endpoint (backward compatibility).
   * Unified model: uses chat endpoint with messages.
   * @deprecated Use executeChatRequest or streamChatResponse instead
   */

  async *streamChatResponse(
    messages: Array<{ role: string; content: string }>,
    model: string = MODELS.default,
    signal?: AbortSignal,
    numPredict?: number,
    ttfDeadlineMs?: number, // if set, yields '__TTF_EXCEEDED__' when no first token within this many ms
    tools?: object[], // native tool schemas (OpenAI format) for structured tool calling
    loadTimeoutOverrideMs?: number, // override the default 30s no-first-token timeout (e.g. cloud adapters need 120s)
    // Opt in to the localThinking setting. Default false so the setting can never reach
    // background callers (daily digest, notebook summaries) — only interactive chat
    // passes true. See AiSettings.localThinking.
    allowThinking = false
  ): AsyncGenerator<string, void, unknown> {
    // A cancelled turn must not start a provider request at all.
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    markUserRequest();

    const startTime = Date.now();
    let firstTokenTime: number | null = null;

    // Tauri native streaming (tauriAdapter handles Tauri/browser dispatch internally)
    {
      const streamId = `stream_${Date.now()}_${Math.random().toString(36).slice(2, 11)}`;

      let resolveStream: () => void;
      let rejectStream: (err: any) => void;
      // Stream promise for coordinating async operations
      new Promise<void>((resolve, reject) => {
        resolveStream = resolve;
        rejectStream = reject;
      }).catch(() => {
        /* rejectStream is used as callback — suppress unhandled rejection */
      });

      const tokenQueue: string[] = [];
      let tokenCallback: ((token: string) => void) | null = null;
      let isDone = false;
      let streamError: Error | null = null;
      let lastTokenTime = Date.now();
      let tokenCount = 0; // Track token count for tok/s metric
      // Native tool_calls captured from the ai-stream-done event payload
      let pendingNativeToolCalls: any[] | null = null;
      // B2 reliability closeout — terminal cancellation is a BACKEND fact, not
      // just "the UI stopped reading". The Stop control aborts the signal; this
      // asks Rust to terminate the HTTP stream so the single llama-server slot
      // is released for the next legitimate turn. Sent once per stream.
      let cancelRequested = false;
      /**
       * The in-flight backend command. Retained so a timeout can distinguish
       * "the UI stopped waiting" from "the Rust stream has actually returned".
       * Awaiting this after `ai_stream_cancel` is the settlement point the B2
       * remediation requires before the timeout answer is delivered.
       */
      let dispatchPromise: Promise<unknown> | null = null;
      /**
       * TRUE once `ai_stream_chat` has been invoked. Before this point a Stop
       * must prevent the request from ever being sent; sending a cancel for a
       * stream that was never registered is what the previous implementation
       * did (and Rust could only answer `cancelled:false`).
       */
      let dispatched = false;
      let cancelPromise: Promise<any | null> | null = null;
      const sendCancel = (): Promise<any | null> => {
        if (cancelPromise) return cancelPromise;
        // `armIfAbsent` is the ordering contract: if the cancel reaches Rust
        // before `ai_stream_chat` has registered, Rust arms a pre-cancel that
        // the command consumes at registration, BEFORE it dispatches. A
        // one-shot cancel against a maybe-unregistered stream is therefore not
        // the only mechanism (see `ai_stream_cancel` / `take_pre_cancel`).
        cancelPromise = tauriAdapter
          .invoke('ai_stream_cancel', { streamId, armIfAbsent: true })
          .then((fact: any) => fact ?? null)
          .catch((error: unknown) => {
            // The local stream watchdog still ends the generator; this is the
            // backend cleanup, and a failure here must not become a UI error.
            console.warn('[OllamaService] Stream cancel failed', error);
            return null;
          });
        return cancelPromise;
      };
      const onAbort = () => {
        cancelRequested = true;
        // Only a request that may have been sent needs a backend cancel. A
        // pre-dispatch abort is handled by the explicit guard below, so the
        // turn never reaches the provider at all.
        if (dispatched) void sendCancel();
        if (tokenCallback) {
          tokenCallback('');
          tokenCallback = null;
        }
      };
      signal?.addEventListener('abort', onAbort, { once: true });

      const unlistenToken = await tauriAdapter.listen(
        'ai-stream-token',
        (event: any) => {
          if (event.payload.streamId === streamId) {
            lastTokenTime = Date.now();
            tokenCount++;
            const tok: string = event.payload.token ?? '';
            if (!tok) {
              if (tokenCallback) {
                tokenCallback('');
                tokenCallback = null;
              }
              return;
            }
            tokenQueue.push(tok);
            if (!firstTokenTime) firstTokenTime = Date.now();
            if (tokenCallback) {
              tokenCallback('');
              tokenCallback = null;
            }
          }
        }
      );

      const unlistenDone = await tauriAdapter.listen(
        'ai-stream-done',
        (event: any) => {
          if (event.payload.streamId === streamId) {
            // Capture native tool_calls if the model used function calling
            if (
              event.payload.toolCalls &&
              Array.isArray(event.payload.toolCalls) &&
              event.payload.toolCalls.length > 0
            ) {
              pendingNativeToolCalls = event.payload.toolCalls;
            }
            isDone = true;
            if (tokenCallback) {
              tokenCallback('');
              tokenCallback = null;
            }
            resolveStream();
          }
        }
      );

      // Reasoning ("thinking") deltas. llama-server returns the think block in
      // `reasoning_content`, so it arrives on its own event and never enters the answer
      // text. We only touch lastTokenTime: a think block can run 30-60s before the first
      // answer token, and without this the watchdog below would read that as a stalled
      // stream and trip the cloud fallback mid-thought.
      const unlistenReasoning = await tauriAdapter.listen(
        'ai-stream-reasoning',
        (event: any) => {
          if (event.payload.streamId === streamId) {
            lastTokenTime = Date.now();
          }
        }
      );

      const unlistenError = await tauriAdapter.listen(
        'ai-stream-error',
        (event: any) => {
          if (event.payload.streamId === streamId) {
            isDone = true;
            streamError = new Error(event.payload.error);
            if (tokenCallback) {
              tokenCallback('');
              tokenCallback = null;
            }
            rejectStream(streamError);
          }
        }
      );

      const disposeRegisteredListeners = () => {
        unlistenToken();
        unlistenDone();
        unlistenReasoning();
        unlistenError();
        if (signal) signal.removeEventListener('abort', onAbort);
      };
      const abortedBeforeDispatch = () => {
        const error = new Error('The model request was cancelled before dispatch.');
        error.name = 'AbortError';
        return error;
      };

      // PRE-DISPATCH GUARD. The four `listen()` calls above are asynchronous; a
      // Stop that lands while they are still resolving used to fall through to
      // `ai_stream_chat` anyway, so a provider request started AFTER the UI had
      // already reported cancellation. Re-check the signal here — and again
      // immediately before dispatch — and send NOTHING. Disposal is explicit
      // because the `finally` below only runs once the request has been
      // dispatched.
      if (signal?.aborted || cancelRequested) {
        disposeRegisteredListeners();
        throw abortedBeforeDispatch();
      }

      // Thinking is opt-in per request (Settings → localThinking). When it is ON we must
      // NOT also inject `/no_think` — the two instructions contradict each other and the
      // model would keep answering flat. Rust mirrors this gate before it sends
      // chat_template_kwargs.enable_thinking to llama-server.
      const thinking = allowThinking && LOCAL_THINKING();
      const messagesToSend = thinking ? messages : suppressThinking(messages, model);

      // Dispatch is a fact from this line on. An abort that lands after the
      // check below but before `invoke` is covered by the Rust pre-cancel
      // contract (`armIfAbsent`), so it still cannot start a provider request
      // that outlives the cancelled turn.
      dispatched = true;
      if (signal?.aborted || cancelRequested) {
        sendCancel();
        disposeRegisteredListeners();
        throw abortedBeforeDispatch();
      }

      dispatchPromise = tauriAdapter
        .invoke('ai_stream_chat', {
          model,
          messages: messagesToSend,
          streamId,
          think: needsThinkFalse(model) ? thinking : undefined,
          numPredict: numPredict ?? CHAT_NUM_PREDICT(),
          keepAlive: getModelKeepAlive(model),
          temperature: MODELS.LIMITS.chat.temperature, // 0.7
          topP: MODELS.LIMITS.chat.top_p, // 0.8
          topK: MODELS.LIMITS.chat.top_k, // 20
          repeatPenalty: MODELS.LIMITS.chat.repeat_penalty, // 1.0
          stop: MODELS.LIMITS.chat.stop, // ['<|im_start|>', '<|im_end|>']
          tools: tools && tools.length > 0 ? tools : undefined,
        })
        .catch((err: any) => {
          isDone = true;
          streamError = err;
          if (tokenCallback) {
            tokenCallback('');
            tokenCallback = null;
          }
          rejectStream(err);
        });

      const waitMs = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
      /**
       * Timeout settlement, in two distinct facts:
       *
       *  - `signalled`: `ai_stream_cancel` accepted the cancel for THIS stream
       *    (or armed a pre-cancel for it). It does not by itself prove the
       *    provider task stopped.
       *  - `settled`: the `ai_stream_chat` command itself returned, which is
       *    when Rust has dropped the HTTP response stream. Only then may the
       *    timeout answer be delivered as if the request is no longer active.
       *
       * Both waits are bounded. A backend that does not answer the cancel must
       * not hang the UI, and the caller must be told which fact was observed
       * rather than being shown a UI-only "settled" claim.
       */
      const cancelAndWaitForBackend = async (): Promise<{
        signalled: boolean;
        settled: boolean;
      }> => {
        const factPromise = sendCancel();
        const dispatchDone: Promise<boolean> = dispatchPromise
          ? dispatchPromise.then(
              () => true,
              () => true
            )
          : Promise.resolve(false);
        const [fact, settled] = await Promise.all([
          Promise.race([factPromise, waitMs(2000).then(() => null)]),
          Promise.race([dispatchDone, waitMs(3000).then(() => false)]),
        ]);
        const signalled =
          !!fact && (fact.cancelled === true || fact.armed === true);
        return { signalled, settled };
      };

      let timedOut = false;
      let ttfExceeded = false;
      let timeoutCancel: { signalled: boolean; settled: boolean } | null = null;
      try {
        const STREAM_TIMEOUT = 600000;
        // Single model — uniform timeouts.
        // Local main model: cold load ~3s, prefill ~34 tok/s (measured) → LOAD_TIMEOUT=30s, TOKEN_TIMEOUT=30s
        // CRITICAL: LOAD_TIMEOUT must respect ttfDeadlineMs when provided — the TTF
        // deadline from agentController is now ~30-47s for typical contexts.
        // Use full TTF deadline as the load timeout — callers (agentController) already
        // account for tool schema prefill cost in TTF_MS. A hard 60s cap was too aggressive
        // when tool schemas add ~900-1600 tokens (≈30-60s extra prefill on CPU).
        const effectiveLoadTimeout = loadTimeoutOverrideMs ?? ttfDeadlineMs ?? 30000;
        const TOKEN_TIMEOUT = 30000; // 30s between tokens
        let firstTokenArrived = false;
        let thinkBuffer = '';

        while (!isDone || tokenQueue.length > 0) {
          // Terminal cancellation wins over every timeout branch: a stopped
          // turn must not be reported as a slow model, and must not emit a
          // synthetic "try again" answer.
          if (signal?.aborted) {
            cancelRequested = true;
            void sendCancel();
            break;
          }
          const now = Date.now();
          if (now - startTime > STREAM_TIMEOUT) {
            timedOut = true;
            timeoutCancel = await cancelAndWaitForBackend();
            break;
          }
          // TTF deadline — fires within ≤100ms of deadline (reliable polling-based check).
          // Eliminates the unreliable Promise.race(nextPromise, setTimeout) in agentController.
          if (ttfDeadlineMs && !firstTokenArrived && now - startTime > ttfDeadlineMs) {
            ttfExceeded = true;
            // A timeout is a decision to STOP WAITING, not a request to keep the
            // single llama-server slot busy. Cancel through the existing
            // mechanism and wait (bounded) for the backend command to return
            // before announcing anything to the user.
            timeoutCancel = await cancelAndWaitForBackend();
            yield '__TTF_EXCEEDED__';
            break;
          }
          if (!firstTokenArrived && now - lastTokenTime > effectiveLoadTimeout) {
            timedOut = true;
            timeoutCancel = await cancelAndWaitForBackend();
            break;
          }
          if (firstTokenArrived && now - lastTokenTime > TOKEN_TIMEOUT) {
            timedOut = true;
            timeoutCancel = await cancelAndWaitForBackend();
            break;
          }

          if (tokenQueue.length > 0) {
            const tok = tokenQueue.shift()!;
            if (tok) {
              firstTokenArrived = true;
              // Buffer tokens to handle <think> blocks that span token boundaries.
              // Only yield content we're sure is outside think blocks.
              thinkBuffer += tok;
              // If we have a partial opening <think tag, hold the buffer
              if (/<t(h(i(n(k(>)?)?)?)?)?$/i.test(thinkBuffer)) {
                // Partial tag at end — wait for more tokens
              } else if (/<think>/i.test(thinkBuffer) && !/<\/think>/i.test(thinkBuffer)) {
                // Inside a think block — hold everything
              } else {
                // Strip any complete think blocks and yield
                const cleaned = stripThinkingContent(thinkBuffer);
                thinkBuffer = '';
                if (cleaned) yield cleaned;
              }
            }
          } else if (isDone) {
            break;
          } else {
            await new Promise<void>((resolve) => {
              const timer = setTimeout(() => resolve(), 100);
              tokenCallback = () => {
                clearTimeout(timer);
                resolve();
              };
            });
          }
        }

        // Flush any remaining think buffer
        if (thinkBuffer) {
          const cleaned = stripThinkingContent(thinkBuffer);
          if (cleaned) yield cleaned;
        }

        if (timedOut && !cancelRequested) {
          const elapsed = Math.round((Date.now() - startTime) / 1000);
          // The UI must not claim a release it did not observe. `settled` is the
          // backend command having returned (Rust has dropped the response
          // stream); `signalled` alone means the cancel was accepted but the
          // request may still be unwinding. Actual llama.cpp task release is a
          // separate, measured fact reported by the native acceptance run.
          const cancelLine = timeoutCancel?.settled
            ? ' The local backend stopped streaming this request; the model may still be finishing its current task.'
            : timeoutCancel?.signalled
              ? ' I sent a cancellation, but the local backend did not confirm it stopped within 3 seconds — the next request may wait.'
              : ' I could not confirm that the local backend cancelled the request.';
          const errorMsg = !firstTokenArrived
            ? `I stopped waiting for the AI model after ${elapsed}s — it produced no first token.${cancelLine} Check that llama-server is running and try again, or send a shorter message.`
            : `My response was cut short after ${elapsed}s — the model may be under heavy load.${cancelLine} Try a shorter message, or switch to cloud mode in Settings.`;
          console.error(
            `[OllamaService] Stream timeout: firstToken=${firstTokenArrived}, elapsed=${elapsed}s, signalled=${timeoutCancel?.signalled ?? false}, settled=${timeoutCancel?.settled ?? false}`
          );
          yield errorMsg;
        }

        // Native tool calling: if Ollama returned tool_calls in the done event,
        // emit them as a sentinel token so agentController can dispatch them.
        // This fires AFTER all text tokens (if any) have been yielded.
        // A CANCELLED turn executes nothing, even if a tool call had already
        // arrived: the user stopped it before the turn completed.
        if (!timedOut && !cancelRequested && pendingNativeToolCalls !== null) {
          const nativeCalls: any[] = pendingNativeToolCalls;
          if (nativeCalls.length > 0) {
            const { encodeNativeToolCalls } = await import('./toolSchemas');
            yield encodeNativeToolCalls(nativeCalls);
          }
        }
      } finally {
        disposeRegisteredListeners();
        // Idempotent: the listener normally sent this already. This covers an
        // abort that landed between the loop's last check and listener removal.
        if (dispatched && signal?.aborted) void sendCancel();

        // Log final metrics — with the REAL outcome.
        //
        // This block used to record every stream as a completed request. A
        // timed-out, cancelled or empty turn was therefore written to
        // `ai_model_performance` as `success: true`, and the AI requests panel
        // showed exactly the failures it exists to diagnose as successful.
        const totalDuration = Date.now() - startTime;
        const cancelled = Boolean(signal?.aborted) || cancelRequested;
        // The callbacks above can mutate these, which TS's control-flow
        // analysis does not model across the closure boundary.
        const nativeCallCount = ((pendingNativeToolCalls as any[] | null) ?? []).length;
        const streamFailure = streamError as Error | null;
        const hadToolCalls = nativeCallCount > 0;
        const empty = tokenCount === 0 && !hadToolCalls;
        const failed = cancelled || timedOut || ttfExceeded || !!streamFailure || empty;
        const errorMessage = cancelled
          ? 'Request cancelled by the user.'
          : ttfExceeded
            ? `Local model produced no first token within ${Math.round((ttfDeadlineMs ?? 0) / 1000)}s.`
            : timedOut
              ? `Local model request timed out after ${Math.round(totalDuration / 1000)}s.`
              : streamFailure
                ? streamFailure.message || 'Local model stream failed.'
                : empty
                  ? 'Model returned an empty response.'
                  : undefined;
        logRequestMetrics({
          model,
          numCtx: STANDARD_NUM_CTX,
          ttftMs: firstTokenTime ? firstTokenTime - startTime : totalDuration,
          totalLatencyMs: totalDuration,
          isJob: false,
          timestamp: new Date().toISOString(),
          success: !failed,
          ...(errorMessage ? { errorMessage } : {}),
        });

        // Append telemetry record (fire-and-forget)
        const { tauriAdapter } = await import('./tauriAdapter');
        tauriAdapter
          .invoke('ai:telemetryAppend', {
            data: {
              ts: Date.now(),
              model: model,
              provider: 'ollama',
              ttf_ms: firstTokenTime ? firstTokenTime - startTime : null,
              total_ms: totalDuration,
              timed_out: timedOut || ttfExceeded ? 1 : 0,
              fallback_used: 0,
              token_count: tokenCount,
              tok_per_sec:
                tokenCount > 0 && totalDuration > 0
                  ? Math.round((tokenCount / (totalDuration / 1000)) * 10) / 10
                  : null,
            },
          })
          .catch(() => {}); // non-fatal
      }
    }
  }

}

export const textAiService = new TextAiService();

