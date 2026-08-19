/**
 * Pure message construction and response parsing for the local AI stack.
 *
 * Free functions, no service state — shared by the text service (llama-server) and the Ollama
 * specialist service, which is why they belong to neither. Keeping them pure also makes them
 * the easiest part of the pipeline to test.
 */

import { ToolCall } from '@/shared/types';

/**
 * Build an Ollama-shaped message array from a system prompt + user content.
 *
 * `images` is only ever populated on the Ollama vision path; the text path strips it before
 * the request leaves (llama-server serves a text-only GGUF).
 */
export function buildMessages(
  systemPrompt: string | undefined,
  userContent: string,
  images?: string[]
): Array<{ role: string; content: string; images?: string[] }> {
  const messages: Array<{ role: string; content: string; images?: string[] }> = [];
  if (systemPrompt) {
    messages.push({ role: 'system', content: systemPrompt });
  }
  const userMsg: { role: string; content: string; images?: string[] } = {
    role: 'user',
    content: userContent,
  };
  if (images && images.length > 0) {
    userMsg.images = images;
  }
  messages.push(userMsg);
  return messages;
}

/**
 * Parse a model response as JSON, tolerating a markdown code fence around it.
 *
 * Never throws: an unparseable response degrades to `{ response: text }` so a chatty model
 * that ignored the JSON instruction still yields usable content instead of an exception.
 */
export function parseJsonResponse(text: string): any {
  try {
    return JSON.parse(text);
  } catch {
    // Try to extract JSON from markdown code blocks
    const codeBlockMatch = text.match(/```(?:json)?\s*([\s\S]*?)```/);
    if (codeBlockMatch) {
      try {
        return JSON.parse(codeBlockMatch[1].trim());
      } catch {
        return { response: text };
      }
    }
    return { response: text };
  }
}

/**
 * Normalise tool calls out of a parsed response.
 *
 * Accepts both the OpenAI shape (`tool_calls[].function.{name,arguments}`) and the looser
 * `tools[].{name,args}` shape smaller models emit when they improvise.
 */
export function extractToolCalls(parsed: any): ToolCall[] {
  if (parsed.tool_calls && Array.isArray(parsed.tool_calls)) {
    return parsed.tool_calls.map((tc: any) => ({
      id: tc.id || `tool-${Date.now()}`,
      name: tc.function?.name || tc.name,
      args: tc.function?.arguments || tc.args || tc.parameters || {},
    }));
  }
  if (parsed.tools && Array.isArray(parsed.tools)) {
    return parsed.tools.map((t: any) => ({
      id: t.id || `tool-${Date.now()}`,
      name: t.name,
      args: t.args || t.parameters || {},
    }));
  }
  return [];
}
