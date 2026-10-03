/**
 * The REAL Telegram path, pinned to what the code does today.
 *
 * Established by an independent review of v3.79.15. The Telegram text flow is:
 *
 *   telegram_bot.rs::handle_text
 *     → POST /v1/notebook/chat/completions
 *     → handle_notebook_chat_completions     (api_server.rs)
 *     → local inference backend chat_completion
 *     → parse_action_blocks_rust
 *     → renderer_bridge::execute_via_renderer(..., "telegram")
 *     → renderer toolExecutor
 *
 * Two consequences, and this file asserts BOTH:
 *
 *   1. Telegram TOOL actions DO run through the deterministic renderer executor
 *      (execute_via_renderer → toolExecutor, with target resolution and
 *      wasApplied). A refused write is still reported as a refusal.
 *
 *   2. Telegram CHAT-TURN GENERATION runs on the Notebook API's local backend
 *      and does NOT pass through the renderer chat bridge (`chat_via_renderer` /
 *      `routedChat` / `checkTurnClaim`). A pure textual execution claim with no
 *      action block is therefore NOT independently claim-verified on Telegram.
 *
 * Point (2) is a KNOWN, PRE-EXISTING limitation — not a regression from the
 * v3.79.15 laptop-assistant removal — and is deferred to Stage 4. This test
 * encodes it truthfully rather than asserting a guard that does not exist. It
 * contacts no Telegram, reads no secrets, and makes no network calls.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import fs from 'fs';
import path from 'path';

const invoked: { channel: string; payload: any }[] = [];
const executed: { name: string; args: any; ctx: any }[] = [];
let nextResult: { content: string; metadata?: Record<string, unknown> } = { content: 'ok' };

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: vi.fn(async (channel: string, payload: any) => {
      invoked.push({ channel, payload });
      return null;
    }),
    listen: vi.fn(async () => () => {}),
  },
}));

vi.mock('../lib/routedChat', () => ({ routedChat: vi.fn(async () => ({ text: 'x', usedCloud: false })) }));

vi.mock('../lib/toolExecutor', () => ({
  toolExecutor: {
    execute: vi.fn(async (call: any, ctx: any) => {
      executed.push({ name: call.name, args: call.args, ctx });
      return nextResult;
    }),
  },
  DATA_CHANGED_EVENT: 'gunnars:data-changed',
}));

const { __testing } = await import('../lib/rendererToolBridge');

beforeEach(() => {
  invoked.length = 0;
  executed.length = 0;
  nextResult = { content: 'ok' };
});

const RUST = path.resolve(__dirname, '../../../src-tauri/src');

/** The body of the Telegram/Notebook chat handler, isolated from its neighbours. */
function telegramHandlerSource(): string {
  const src = fs.readFileSync(path.join(RUST, 'api_server.rs'), 'utf8');
  const start = src.indexOf('async fn handle_notebook_chat_completions');
  const end = src.indexOf('async fn handle_catchup_analysis');
  return src.slice(start, end > start ? end : undefined);
}

describe('the real Telegram chat endpoint (source contract)', () => {
  const handler = telegramHandlerSource();

  it('A — resolves the local inference backend for the chat turn', () => {
    // Chat generation is local-backend routed today (no chat_via_renderer).
    expect(handler).toContain('get_backend_router');
    expect(handler).toContain('backend.chat_completion');
  });

  it('B — parses the model reply through parse_action_blocks_rust', () => {
    expect(handler).toContain('parse_action_blocks_rust');
  });

  it('C — dispatches every action through execute_via_renderer with source "telegram"', () => {
    expect(handler).toContain('crate::renderer_bridge::execute_via_renderer');
    // Both the first pass and the follow-up pass must be tagged "telegram".
    const telegramSources = handler.match(/"telegram"/g) ?? [];
    expect(telegramSources.length).toBeGreaterThanOrEqual(2);
  });

  it('D — reads metadata.notApplied so a refusal is reported, not narrated as success', () => {
    expect(handler).toContain('notApplied');
    expect(handler).toContain('Nothing was changed.');
  });

  it('E — does NOT invoke the renderer chat bridge / claim guard (KNOWN LIMITATION)', () => {
    // This is the honesty assertion. If this ever fails, the Telegram chat turn
    // was wired through the renderer and point (2) in the header must be updated
    // — and the limitation removed. Until then, it is truthfully absent.
    expect(handler).not.toContain('chat_via_renderer');
    expect(handler).not.toContain('checkTurnClaim');
    expect(handler).not.toContain('routedChat');
    expect(handler).not.toContain('claimCheck');
    expect(handler).not.toContain('verify(');
  });
});

describe('the Telegram tool bridge (real production function)', () => {
  it('runs a Telegram-sourced action through the one executor', async () => {
    await __testing.handleRequest({
      requestId: 'tg1',
      tool: 'update_rfi',
      args: { rfiNo: 'RFI-004', status: 'answered' },
      source: 'telegram',
    });
    expect(executed[0].name).toBe('update_rfi');
    expect(executed[0].ctx.aiSource).toBe('telegram');
  });

  it('preserves metadata.notApplied so a Telegram refusal stays a refusal', async () => {
    nextResult = { content: 'No RFI matching "RFI-999". Nothing was changed.', metadata: { notApplied: true } };
    await __testing.handleRequest({
      requestId: 'tg2',
      tool: 'update_rfi',
      args: { rfiNo: 'RFI-999' },
      source: 'telegram',
    });
    const reply = invoked.find((i) => i.channel === 'bridge:toolResult');
    expect(reply).toBeTruthy();
    expect(reply!.payload.result.metadata).toEqual({ notApplied: true });
    expect(reply!.payload.result.content).toMatch(/Nothing was changed\./);
  });
});

describe('the renderer chat bridge is dormant on the Telegram surface', () => {
  it('Telegram does not depend on chat_via_renderer', () => {
    // Global structural check, not just the handler slice: no live caller of the
    // renderer chat turn remains after the v3.79.15 removal.
    const api = fs.readFileSync(path.join(RUST, 'api_server.rs'), 'utf8');
    expect(api).not.toContain('renderer_bridge::chat_via_renderer');
    const bridge = fs.readFileSync(path.join(RUST, 'renderer_bridge.rs'), 'utf8');
    expect(bridge).toContain('pub async fn chat_via_renderer');
    // It exists (retained as deferred debt) but is documented dormant.
    expect(bridge).toMatch(/DORMANT since v3\.79\.15/);
  });
});
