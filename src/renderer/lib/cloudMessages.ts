/**
 * The chat message shape the cloud transports send — shared so the streaming
 * adapters, `CloudService` and the native tool-result continuation agree on ONE
 * definition.
 *
 * Before v3.79.23 a message was `{ role, content: string }`. Provider-native tool
 * calling needs two more fields on the wire:
 *
 *   • an `assistant` message that carries `tool_calls`, and
 *   • a `tool` message that carries the matching `tool_call_id`.
 *
 * This is the OpenAI `/chat/completions` continuation contract every
 * OpenAI-compatible route (OpenRouter, DeepSeek Direct, a custom endpoint)
 * understands. Content stays a plain string for the current callers; the extra
 * fields are optional and therefore absent on every existing request, which keeps
 * those requests byte-for-byte unchanged.
 */

/** One function call on an assistant message, in the provider's wire shape. */
export interface CloudToolCallWire {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}

export interface CloudChatMessage {
  role: string;
  content: string;
  /** Assistant turns that requested native tool calls. */
  tool_calls?: CloudToolCallWire[];
  /** Tool-role turns that answer one assistant tool call. */
  tool_call_id?: string;
}
