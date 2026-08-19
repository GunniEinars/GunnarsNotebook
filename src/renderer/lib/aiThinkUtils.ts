/**
 * Thinking-mode helpers — shared by the text path (llama-server) and the Ollama
 * specialist path, which is why they live here rather than inside either service.
 *
 * Three separate mechanisms suppress reasoning, and they are NOT interchangeable:
 *
 *   `/no_think` in the prompt  — a Qwen3 soft switch, injected into the SYSTEM message.
 *   `think: false` in the body — an Ollama request field.
 *   `--reasoning off` + `chat_template_kwargs` — llama-server / the GGUF's own template,
 *                                                handled in Rust, not here.
 *
 * Anything that opts INTO thinking must also stop injecting `/no_think`, or the model
 * gets contradictory instructions and keeps answering flat. See AiSettings.localThinking.
 */

/**
 * Does this model need `/no_think` injected into prompt content?
 * Only qwen3 understands the syntax — gemma4 does not.
 */
export function needsThinkDisabled(model: string): boolean {
  return model.startsWith('qwen3');
}

/**
 * Must `think: false` be sent explicitly in the Ollama request body?
 * qwen3 and gemma4 both default to thinking-enabled, and a hidden reasoning block
 * will consume the entire time-to-first-token budget before a word is emitted.
 */
export function needsThinkFalse(model: string): boolean {
  return model.startsWith('qwen3') || model.startsWith('gemma4');
}

/**
 * Strip `<think>...</think>` blocks that leak into model output.
 *
 * IMPORTANT: returns text as-is when no think tags are present — do NOT trim.
 * Streaming flushes one token at a time, and trimming each token strips the leading
 * space that marks a word boundary (" currently" → "currently").
 */
export function stripThinkingContent(text: string): string {
  if (!text.includes('<think>')) return text; // fast path: no think block
  // Replace the block with a space to preserve word boundaries, then collapse doubles.
  return text.replace(/<think>[\s\S]*?<\/think>/g, ' ').replace(/\s{2,}/g, ' ');
}

/**
 * Inject `/no_think` into messages for qwen3 models to suppress extended thinking.
 *
 * Placed in the SYSTEM message so the model does not echo it back inside tool-call
 * arguments; falls back to the last user message when there is no system message.
 */
export function suppressThinking(
  messages: Array<{ role: string; content: string; images?: string[] }>,
  model: string
): Array<{ role: string; content: string; images?: string[] }> {
  if (!needsThinkDisabled(model)) return messages;
  const result = messages.map((m) => ({ ...m }));

  // Prefer the system message — the model does not echo system content into tool args
  const sysIdx = result.findIndex((m) => m.role === 'system');
  if (sysIdx >= 0) {
    result[sysIdx] = { ...result[sysIdx], content: result[sysIdx].content + '\n/no_think' };
    return result;
  }

  // No system message — append to the last user message instead
  for (let i = result.length - 1; i >= 0; i--) {
    if (result[i].role === 'user') {
      result[i] = { ...result[i], content: result[i].content + ' /no_think' };
      break;
    }
  }
  return result;
}
