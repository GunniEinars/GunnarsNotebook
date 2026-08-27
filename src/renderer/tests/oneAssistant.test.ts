/**
 * There is ONE executor.
 *
 * The app shipped two assistants. In-app chat ran through `toolExecutor` with
 * every guard the incident log produced; the Telegram bot chatted through the
 * Rust API server, which parsed its own action blocks and ran them through
 * `execute_crud_action` — a second implementation that trusted `args.id`, knew
 * seven verb families and none of the nine registers, and had no notion of a
 * refusal. Telegram is how a PM uses this from site, so every safety fix had
 * landed on the surface they were not using.
 *
 * These tests hold the seam shut: the bridge must carry `metadata` through
 * (that is how a refusal stays a refusal), the Rust side must not go back to
 * calling the old executor, and the catalogue Telegram sees must be the same
 * one `toolSchemas.ts` defines.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import fs from 'fs';
import path from 'path';

const invoked: { channel: string; payload: any }[] = [];
const executed: { name: string; args: any; ctx: any }[] = [];
let nextResult: { content: string; metadata?: Record<string, unknown> } = { content: 'ok' };
let shouldThrow = false;

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: vi.fn(async (channel: string, payload: any) => {
      invoked.push({ channel, payload });
      return null;
    }),
    listen: vi.fn(async () => () => {}),
  },
}));

vi.mock('../lib/toolExecutor', () => ({
  toolExecutor: {
    execute: vi.fn(async (call: any, ctx: any) => {
      executed.push({ name: call.name, args: call.args, ctx });
      if (shouldThrow) throw new Error('rfi:update failed');
      return nextResult;
    }),
  },
  DATA_CHANGED_EVENT: 'gunnars:data-changed',
}));

const { __testing } = await import('../lib/rendererToolBridge');

beforeEach(() => {
  invoked.length = 0;
  executed.length = 0;
  shouldThrow = false;
  nextResult = { content: 'ok' };
});

const RUST = path.resolve(__dirname, '../../../src-tauri/src');
const SRC = path.resolve(__dirname, '..');

describe('the bridge runs Telegram through the one executor', () => {
  it('executes the requested tool and returns the result', async () => {
    nextResult = { content: 'Updated RFI RFI-004 — Loftræsing (status → answered).' };

    await __testing.handleRequest({
      requestId: 'r1',
      tool: 'update_rfi',
      args: { rfiNo: 'RFI-004', status: 'answered' },
      source: 'telegram',
    });

    expect(executed).toHaveLength(1);
    expect(executed[0].name).toBe('update_rfi');
    // The register tools were unreachable over Telegram before this existed.
    expect(executed[0].args).toEqual({ rfiNo: 'RFI-004', status: 'answered' });

    const reply = invoked.find((i) => i.channel === 'bridge:toolResult');
    expect(reply).toBeTruthy();
    expect(reply!.payload.requestId).toBe('r1');
    expect(reply!.payload.result.content).toContain('RFI-004');
  });

  it('carries metadata.notApplied through, so a refusal stays a refusal', async () => {
    // This is the whole point. Strip metadata and every refused write goes back
    // to being narrated as a success on the surface a PM actually uses.
    nextResult = {
      content: 'No RFI matching "RFI-999". Nothing was changed.',
      metadata: { notApplied: true },
    };

    await __testing.handleRequest({
      requestId: 'r2',
      tool: 'update_rfi',
      args: { rfiNo: 'RFI-999' },
      source: 'telegram',
    });

    const reply = invoked.find((i) => i.channel === 'bridge:toolResult')!;
    expect(reply.payload.result.metadata).toEqual({ notApplied: true });
    expect(reply.payload.result.content).toContain('Nothing was changed.');
  });

  it('tags the write with its source for the audit log', async () => {
    await __testing.handleRequest({
      requestId: 'r3', tool: 'create_task', args: { title: 'Steypuvinna' }, source: 'telegram',
    });
    expect(executed[0].ctx.aiSource).toBe('telegram');
  });

  it('always replies, even when the tool throws', async () => {
    // A silent drop leaves the Telegram user waiting out the 45s Rust timeout
    // with no idea why — worse than an error they can read.
    shouldThrow = true;

    await __testing.handleRequest({
      requestId: 'r4', tool: 'update_rfi', args: {}, source: 'telegram',
    });

    const reply = invoked.find((i) => i.channel === 'bridge:toolResult')!;
    expect(reply.payload.result.metadata).toEqual({ notApplied: true });
    // Ends with the sentence wasApplied() reads as "no change happened".
    expect(reply.payload.result.content).toMatch(/Nothing was changed\.$/);
  });

  it('ignores a malformed request rather than replying to nobody', async () => {
    await __testing.handleRequest({ requestId: '', tool: '', args: {}, source: '' } as any);
    expect(executed).toHaveLength(0);
    expect(invoked).toHaveLength(0);
  });

  it('publishes a catalogue that covers the registers Telegram could not reach', async () => {
    await __testing.publishCatalog();
    const pub = invoked.find((i) => i.channel === 'bridge:setToolCatalog');
    expect(pub).toBeTruthy();
    const md: string = pub!.payload.markdown;

    // The nine registers the Rust executor knew nothing about.
    for (const tool of [
      'update_rfi', 'update_risk', 'update_change_order', 'update_transmittal',
      'update_submittal', 'update_bidder', 'update_interface',
      'create_contact', 'create_meeting_minutes',
    ]) {
      expect(md, `catalogue is missing ${tool}`).toContain(tool);
    }
  });
});

describe('the Rust side does not keep a second executor', () => {
  const apiServer = fs.readFileSync(path.join(RUST, 'api_server.rs'), 'utf8');

  it('the notebook/Telegram endpoint routes through the bridge', () => {
    expect(apiServer).toContain('renderer_bridge::execute_via_renderer');
  });

  it('no live call to execute_crud_action survives on that path', () => {
    // The function may still exist for other callers, but the chat endpoint —
    // the one Telegram uses — must not reach it.
    const calls = apiServer
      .split('\n')
      .filter((l) => /execute_crud_action\s*\(/.test(l) && !l.trim().startsWith('//'));
    expect(calls).toEqual([]);
  });

  it('a refused write is not reported as a success', () => {
    // The Rust side must read the same notApplied flag wasApplied() reads.
    expect(apiServer).toContain('notApplied');
  });

  it('Catch-Up still counts what it created', () => {
    // The old Rust executor returned a payload carrying its own "type"; the
    // renderer returns a ToolResult, which does not. Pushing that raw made
    // task_count/event_count/note_count all zero, so Catch-Up would report
    // "no actionable items" straight after creating them — the exact
    // report-a-success-as-nothing failure this work exists to stop.
    expect(apiServer).toContain('entity_type_for_tool');
    const loop = apiServer.slice(apiServer.indexOf('handle_catchup_analysis'));
    expect(loop).not.toContain('items_created.push(item)');
    expect(loop).toContain('"type": entity_type_for_tool(tool_name)');
  });

  it('the bridge replies are registered as commands', () => {
    const main = fs.readFileSync(path.join(RUST, '..', 'src', 'main.rs'), 'utf8');
    expect(main).toContain('renderer_bridge::renderer_tool_result');
    expect(main).toContain('renderer_bridge::set_tool_catalog');
  });

  it('both bridge channels are in the adapter map', () => {
    const adapter = fs.readFileSync(path.join(SRC, 'lib', 'tauriAdapter.ts'), 'utf8');
    expect(adapter).toContain("'bridge:toolResult': 'renderer_tool_result'");
    expect(adapter).toContain("'bridge:setToolCatalog': 'set_tool_catalog'");
  });

  it('the bridge is started at boot, or nothing over Telegram runs at all', () => {
    const app = fs.readFileSync(path.join(SRC, 'App.tsx'), 'utf8');
    expect(app).toContain('initRendererToolBridge()');
  });
});
