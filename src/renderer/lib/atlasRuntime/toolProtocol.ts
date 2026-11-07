/**
 * ONE internal tool-call representation — where native and textual calls converge
 * BEFORE authorization.
 *
 * WHY THIS EXISTS
 *
 * Atlas has always dispatched `create_*` / `update_*` as textual ```action blocks,
 * and the receive-side plumbing for provider-native `tool_calls` has existed for
 * years (`__NATIVE_TOOL_CALLS__` sentinel → `decodeNativeToolCalls` →
 * `toolExecutor`). It was simply never reached in production, because every cloud
 * call sent `tools: []`. v3.79.23 makes the channel CAPABILITY-DRIVEN: a route
 * whose live metadata says it accepts tools is sent Atlas's own authorized
 * schemas, and its native calls are read.
 *
 * CAPABILITY IS NOT AUTHORITY. A provider-native tool call is structured JSON,
 * not permission. Whatever the provider emits converges here, and this module
 * carries no safety rule of its own — it only normalises shape and source. Every
 * normalised call then travels the SAME path as a textual one: the Atlas
 * tool-name gate, the write envelope, target resolution, lifecycle authority, the
 * claim check and `wasApplied()`.
 *
 * `source` is DIAGNOSTIC/POLICY metadata (precedence, logging). It must never
 * select a different set of safety rules: there is only one set.
 *
 * Pure: no IPC, no store.
 */

import { decodeNativeToolCalls } from '../toolSchemas';
import { isWriteOperationName } from '../writePredicate';
import type { CloudChatMessage } from '../cloudMessages';

/**
 * `structured` is the provider-independent task-plan intake: ONE explicitly
 * delimited JSON block normalised into the proposal tool. It is neither a
 * provider-native call nor a ```action block, and keeping it distinct means the
 * native tool-result continuation is never fed an id the provider never issued.
 */
export type ToolCallSource = 'native' | 'textual' | 'structured';

/** The one shape both channels produce before authorization/execution. */
export interface NormalizedAtlasToolCall {
  id: string;
  name: string;
  args: Record<string, any>;
  source: ToolCallSource;
}

export interface NativeNormalizationResult {
  calls: NormalizedAtlasToolCall[];
  /** How many raw native calls the provider emitted (before filtering). */
  seen: number;
  /** Names rejected by the Atlas tool-name gate. Names only — never args/text. */
  rejectedNames: string[];
  /** Calls rejected because their arguments were present but unparseable. */
  malformedArgs: number;
}

/**
 * Normalise the provider-native sentinel into the internal representation.
 *
 * Rules, each load-bearing:
 *
 *  • a call with no name is dropped (it cannot be dispatched);
 *  • a name the Atlas gate does not recognize is REJECTED, never executed —
 *    a provider cannot invent an unadvertised tool;
 *  • arguments that are a JSON string are parsed; the empty string and `{}` are
 *    legitimately empty args; a non-empty string that does NOT parse is a
 *    MALFORMED call and is rejected rather than silently executed with `{}`
 *    (an empty-args `list_rfis` would dump the whole register);
 *  • the provider's `id` is preserved as the tool-call id so the native
 *    tool-result continuation can reference it. A missing id gets a bounded
 *    synthetic one that is stable within the batch.
 */
export function normalizeNativeToolCalls(
  sentinel: string,
  isValidToolName: (name: string) => boolean,
): NativeNormalizationResult {
  const raw = decodeNativeToolCalls(sentinel);
  const calls: NormalizedAtlasToolCall[] = [];
  const rejectedNames: string[] = [];
  let malformedArgs = 0;

  raw.forEach((tc, index) => {
    const name = String(tc?.function?.name ?? '').trim();
    if (!name) return;
    if (!isValidToolName(name)) {
      rejectedNames.push(name);
      return;
    }
    const rawArgs = tc?.function?.arguments;
    let args: Record<string, any>;
    if (typeof rawArgs === 'string') {
      const text = rawArgs.trim();
      if (text === '' || text === '{}') {
        args = {};
      } else {
        try {
          const parsed = JSON.parse(text);
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            // A non-object JSON payload is not a valid argument bag.
            malformedArgs += 1;
            return;
          }
          args = parsed as Record<string, any>;
        } catch {
          malformedArgs += 1;
          return;
        }
      }
    } else if (rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs)) {
      args = rawArgs as Record<string, any>;
    } else {
      args = {};
    }
    const id = String(tc?.id ?? '').trim() || `native-${index}`;
    calls.push({ id, name, args, source: 'native' });
  });

  return { calls, seen: raw.length, rejectedNames, malformedArgs };
}

/** Normalise textual action-block calls into the same representation. */
export function normalizeTextualToolCalls(
  calls: Array<{ id: string; name?: string; args: Record<string, any> }>,
): NormalizedAtlasToolCall[] {
  return calls
    .filter((c) => !!c.name)
    .map((c) => ({
      id: c.id,
      name: c.name as string,
      args: c.args ?? {},
      source: 'textual' as const,
    }));
}

export interface ToolChannelResolution {
  /** The calls that will be dispatched. */
  calls: NormalizedAtlasToolCall[];
  /** True when a textual mutation was present beside native calls and was NOT dispatched. */
  conflict: boolean;
  /** Names of the ignored textual mutations — for the log and the user note. */
  conflictNames: string[];
}

/**
 * Deterministic precedence between the two channels. Native valid calls WIN.
 *
 * The rule is a correctness constraint, not a convenience:
 *
 *  • native calls are present → only they are dispatched, so the same semantic
 *    action can never run twice (a model that emits both a native call AND a
 *    textual block for the same thing executes once);
 *  • a textual block that names a DIFFERENT MUTATION is a CONFLICT, not a
 *    duplicate: executing both could double a write or write a row nobody
 *    resolved. It is NOT executed; it is reported (`conflictNames`) so the turn
 *    can say so rather than silently dropping it;
 *  • a textual READ beside native calls is disregarded as noise (reads are
 *    idempotent and the native set is authoritative);
 *  • no native calls → the textual calls are dispatched exactly as before.
 */
export function resolveToolCallChannel(
  nativeCalls: NormalizedAtlasToolCall[],
  textualCalls: NormalizedAtlasToolCall[],
): ToolChannelResolution {
  if (nativeCalls.length === 0) {
    return { calls: textualCalls, conflict: false, conflictNames: [] };
  }
  const nativeNames = new Set(nativeCalls.map((c) => c.name));
  const conflictNames: string[] = [];
  for (const t of textualCalls) {
    // Only a MUTATION divergence is a conflict worth refusing; a repeated read is
    // not, and neither is a rerun of the very same tool the native set already
    // contains (native wins, exactly once).
    if (!isWriteOperationName(t.name)) continue;
    if (nativeNames.has(t.name)) continue;
    conflictNames.push(t.name);
  }
  return { calls: nativeCalls, conflict: conflictNames.length > 0, conflictNames };
}

/** One executed native call and the result the provider must see. */
export interface NativeToolResult {
  id: string;
  name: string;
  args: Record<string, any>;
  content: string;
}

/**
 * Build the provider-native continuation for a follow-up turn.
 *
 * Contract (OpenAI `/chat/completions`, which OpenRouter, DeepSeek Direct and
 * every compatible endpoint speak):
 *
 *   …history, user → assistant { tool_calls } → tool { tool_call_id } → user
 *
 * ONLY calls that PRODUCED a result become assistant `tool_calls`, so the
 * sequence can never reference a call with no matching `tool` message (a
 * DELETE proposed for confirmation or a sandbox-blocked write is simply absent).
 * The provider's `id` is carried through verbatim — that is what binds the
 * result to the call.
 */
export function buildNativeContinuationMessages(
  baseMessages: CloudChatMessage[],
  results: NativeToolResult[],
  followUpPrompt: string,
  assistantReasoningContent?: string,
): CloudChatMessage[] {
  return [
    ...baseMessages,
    {
      role: 'assistant',
      content: '',
      // DeepSeek Direct requires the reasoning_content of the assistant turn
      // that asked for a tool call to be echoed back whenever the continuation
      // still carries `tools`; omitting it is a 400. Empty/absent means the
      // turn was not a thinking turn and no field is invented.
      ...(assistantReasoningContent && assistantReasoningContent.length > 0
        ? { reasoning_content: assistantReasoningContent }
        : {}),
      tool_calls: results.map((r) => ({
        id: r.id,
        type: 'function' as const,
        function: { name: r.name, arguments: JSON.stringify(r.args ?? {}) },
      })),
    },
    ...results.map((r) => ({
      role: 'tool',
      tool_call_id: r.id,
      content: r.content || '',
    })),
    { role: 'user', content: followUpPrompt },
  ];
}

