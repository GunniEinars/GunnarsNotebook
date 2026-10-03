/**
 * The renderer half of the one-assistant bridge.
 *
 * Gunnars Notebook ran **two** assistants. In-app chat went through
 * `toolExecutor` with every guard the incident log produced —
 * [`targetResolution`](./targetResolution.ts) so a write resolves a row or
 * refuses, [`wasApplied`](./toolOutcome.ts) so a refusal is never narrated as a
 * success, [`updateDiff`](./updateDiff.ts) so a no-op is not an action. The
 * Telegram bot chatted through the Rust API server, which parsed its own action
 * blocks and ran them through a separate `execute_crud_action`: it trusted
 * `args.id` outright, knew seven verb families and none of the nine registers,
 * and had no notion of a refusal.
 *
 * Telegram is how a PM uses this from site. Every safety fix had landed on the
 * surface they were not using.
 *
 * Rust now emits `atlas:tool-request`; this module runs the call through the
 * ONE executor and replies with `renderer_tool_result`. The `ToolResult` goes
 * back whole — `content` **and** `metadata` — because `metadata.notApplied` is
 * how the Rust side tells "done" from "declined".
 *
 * It also publishes the tool catalogue on boot. `toolSchemas.ts` is the single
 * source of truth for what Atlas can call and it is TypeScript, so Rust cannot
 * read it at compile time; hand-maintaining a second list there is exactly how
 * the Rust executor came to know seven verbs while this one knew 86.
 */
import { tauriAdapter } from './tauriAdapter';
import { toolExecutor } from './toolExecutor';
import { renderToolCatalog } from './toolCatalog';
import { routedChat } from './routedChat';
import { appError } from '../store/useLogStore';

interface ToolRequest {
  requestId: string;
  tool: string;
  args: Record<string, unknown>;
  source: string;
}

let unlisten: (() => void) | null = null;
let unlistenChat: (() => void) | null = null;

/**
 * Reply to one request. Any failure to execute still gets a reply — a silent
 * drop would leave the Telegram user waiting out the Rust-side timeout with no
 * idea why, which is worse than an error they can read.
 */
async function reply(requestId: string, result: Record<string, unknown>) {
  try {
    await tauriAdapter.invoke('bridge:toolResult', { requestId, result });
  } catch (e) {
    // The waiter has probably timed out. Nothing further to do, but do not let
    // this bubble into the listener and kill the subscription.
    appError('[ToolBridge]', `Could not return the result for ${requestId}`, { error: String(e) });
  }
}

async function handleRequest(req: ToolRequest): Promise<void> {
  if (!req?.requestId || !req?.tool) return;

  try {
    const result = await toolExecutor.execute(
      { name: req.tool, args: (req.args ?? {}) as Record<string, any> },
      // Recorded in the AI audit log, so a write that arrived over Telegram is
      // distinguishable from one made in the app.
      { aiSource: req.source || 'telegram' }
    );

    await reply(req.requestId, {
      content: result.content,
      // Carry metadata through untouched. Dropping it would strip notApplied
      // and turn every refusal back into a reported success.
      metadata: result.metadata,
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    appError('[ToolBridge]', `Tool '${req.tool}' threw`, { error: String(e) });
    await reply(req.requestId, {
      // The wording matters: this is the sentence wasApplied() and the Rust
      // side both read as "no change happened".
      content: `Error running ${req.tool}: ${message}. Nothing was changed.`,
      metadata: { notApplied: true },
    });
  }
}

interface ChatRequest {
  requestId: string;
  system: string;
  prompt: string;
  source: string;
  maxTokens: number;
  temperature: number;
}

/**
 * Run one chat turn with the user's configured provider.
 *
 * **DORMANT since v3.79.15.** This listener is fed by the `atlas:chat-request`
 * event, which only `renderer_bridge::chat_via_renderer` emits — and that
 * function's only caller was the retired laptop-assistant endpoint. The Telegram
 * chat turn does not use this path. Retained as deferred technical debt; the TOOL
 * listener above is the part Telegram actually uses.
 *
 * Rust still composes the prompt; this only decides which backend answers, which
 * keeps prompt assembly in one place and routing in another.
 */
async function handleChatRequest(req: ChatRequest): Promise<void> {
  if (!req?.requestId) return;

  try {
    const result = await routedChat(req.prompt, req.system, {
      source: req.source || 'telegram',
      maxTokens: req.maxTokens || 2000,
      temperature: typeof req.temperature === 'number' ? req.temperature : 0.7,
    });
    await reply(req.requestId, {
      text: result.text,
      usedCloud: result.usedCloud,
      // Carried, not swallowed: a fallback answer the user cannot explain is
      // how "check your API key" came to be shown for a rate limit.
      cloudError: result.cloudError,
    } as any);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    appError('[ToolBridge]', 'Chat turn failed', { error: message });
    await reply(req.requestId, { error: message } as any);
  }
}

/**
 * Publish the model-facing tool catalogue to Rust.
 *
 * The cloud surface is used deliberately: the Telegram endpoint runs against a
 * local model, but the local catalogue emits signatures only, and its budget is
 * shaped by `LOCAL_DIRECTIVE_RESERVE_CHARS` for a context window this endpoint
 * does not share. Descriptions are worth more here than the bytes cost.
 */
async function publishCatalog(): Promise<void> {
  try {
    const markdown = renderToolCatalog('cloud');
    await tauriAdapter.invoke('bridge:setToolCatalog', { markdown });
  } catch (e) {
    // Non-fatal: Rust falls back to its built-in action-block examples, which
    // still cover tasks, notes and events.
    appError('[ToolBridge]', 'Could not publish the tool catalogue', { error: String(e) });
  }
}

/** Start listening. Safe to call twice; the second call is a no-op. */
export async function initRendererToolBridge(): Promise<void> {
  if (unlisten) return;

  try {
    unlisten = await tauriAdapter.listen<ToolRequest>('atlas:tool-request', (event) => {
      // Deliberately not awaited: one slow tool call must not block the next
      // request, and each reply carries its own requestId.
      void handleRequest(event.payload);
    });
    unlistenChat = await tauriAdapter.listen<ChatRequest>('atlas:chat-request', (event) => {
      void handleChatRequest(event.payload);
    });
    await publishCatalog();
    console.log('[ToolBridge] Listening — Telegram now runs through the one executor');
  } catch (e) {
    appError('[ToolBridge]', 'Could not start the tool bridge', { error: String(e) });
  }
}

export function shutdownRendererToolBridge(): void {
  try {
    unlisten?.();
    unlistenChat?.();
  } finally {
    unlisten = null;
    unlistenChat = null;
  }
}

/** Exposed for the guard test. */
export const __testing = { handleRequest, handleChatRequest, publishCatalog };
