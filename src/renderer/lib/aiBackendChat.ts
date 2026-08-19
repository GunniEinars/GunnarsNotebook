/**
 * Backend-aware non-streaming text chat.
 *
 * Routes through the Rust command `ai_text_chat_blocking`, which resolves the backend via
 * BackendRouter / AI_BACKEND. That indirection is the whole point: the caller does not decide
 * whether the request lands on llama-server or Ollama, so this stays correct if AI_BACKEND is
 * ever switched back.
 *
 * Free function rather than a service method because both AI services need it — the text
 * service for its non-streaming paths, the Ollama service to warm the llama-server model.
 * Making it a method on either one would create a circular import between them.
 *
 * TEXT ONLY. Images are stripped: vision goes to Ollama directly, never through here.
 * Returns Ollama-shaped JSON ({ message: { content } }) for parser compatibility.
 */

import { tauriAdapter } from './tauriAdapter';

export async function backendAwareTextChat(
  messages: Array<{ role: string; content: string }>,
  model: string,
  maxTokens: number,
  temperature: number,
  signal?: AbortSignal
): Promise<any> {
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  // Send only role + content — strip any images field (vision never uses this path)
  const textMessages = messages.map((m) => ({ role: m.role, content: m.content }));
  return tauriAdapter.invoke<any>('ai_text_chat_blocking', {
    messages: textMessages,
    model,
    maxTokens,
    temperature,
  });
}
