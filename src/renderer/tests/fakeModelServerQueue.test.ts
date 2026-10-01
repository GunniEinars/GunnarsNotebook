/**
 * The deterministic model stand-in's scripted queue belongs to SCRIPTED TURNS.
 *
 * Part 20 failed in the 3.79.6 release gate because the app's own background
 * autonomous cycle (`generatePlan` in autonomousAgent/planningLayer.ts) fired
 * between scripted turns, consumed the single queued `create_mission` reply, and
 * left the user's `Fylgdu RFI-ASH eftir` turn with the empty-queue marker. No
 * Mission was created, six Part 20 assertions failed, and the scenario then
 * crashed on the missing attention row's `id`.
 *
 * The fixture already answered two other background callers (the header status
 * probe, the conversation-memory summariser) WITHOUT shifting the queue, for
 * exactly this reason; the loop planner was the miss. This drives the REAL
 * server the native harness spawns and proves a background cycle is answered
 * out of band while a scripted turn still gets — and consumes — its reply.
 *
 * Fails against the pre-fix server: the loop request returns the scripted
 * response and empties the queue, and the product turn then gets the marker.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawn, type ChildProcess } from 'node:child_process';
import { request as httpRequest } from 'node:http';
import net from 'node:net';
import { join } from 'node:path';

const SERVER = join(process.cwd(), '.e2e-tauri', 'fake-model-server.mjs');

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const port = (srv.address() as net.AddressInfo).port;
      srv.close(() => resolve(port));
    });
  });
}

function call(port: number, method: 'GET' | 'POST', path: string, body?: unknown): Promise<{ status: number; json: any }> {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? undefined : JSON.stringify(body);
    const req = httpRequest(
      { host: '127.0.0.1', port, method, path, headers: payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {} },
      (res) => {
        let raw = '';
        res.on('data', (c) => { raw += c; });
        res.on('end', () => {
          let json: any = null;
          try { json = raw ? JSON.parse(raw) : null; } catch { json = raw; }
          resolve({ status: res.statusCode || 0, json });
        });
      },
    );
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

async function waitForHealth(port: number): Promise<void> {
  for (let i = 0; i < 60; i++) {
    try {
      const r = await call(port, 'GET', '/health');
      if (r.status === 200) return;
    } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('fake-model-server did not become healthy');
}

const SCRIPTED = 'SCRIPTED-PRODUCT-REPLY';

/** A realistic autonomous-loop planning request: the loop-only system heading. */
function loopPlanBody() {
  return {
    model: 'qwen3.5:4b',
    stream: false,
    messages: [
      { role: 'system', content: 'You are **Atlas** …\n\n# Autonomous cycle\nOutput ONLY valid JSON.' },
      { role: 'user', content: 'TODAY: 2026-10-01 — decide the next action.' },
    ],
  };
}

/** A realistic scripted product turn: no loop heading. */
function productTurnBody() {
  return {
    model: 'qwen3.5:4b',
    stream: false,
    messages: [
      { role: 'system', content: 'You are **Atlas** … the project-management brain of Gunnars Notebook.' },
      { role: 'user', content: 'Fylgdu RFI-ASH eftir' },
    ],
  };
}

describe('fake-model-server — a background cycle never consumes the scripted queue', () => {
  let child: ChildProcess | null = null;
  let port = 0;

  beforeAll(async () => {
    port = await freePort();
    child = spawn(process.execPath, [SERVER, String(port)], { stdio: ['ignore', 'ignore', 'ignore'], windowsHide: true });
    await waitForHealth(port);
  });

  afterAll(async () => {
    if (child && !child.killed) { try { child.kill(); } catch { /* already gone */ } }
    child = null;
  });

  it('the autonomous cycle is answered with a no-op plan and leaves the queued reply intact', async () => {
    const queued = await call(port, 'POST', '/__test__/queue', { responses: [SCRIPTED] });
    expect(queued.status).toBe(200);
    expect(queued.json.queued).toBe(1);

    const loop = await call(port, 'POST', '/v1/chat/completions', loopPlanBody());
    expect(loop.status).toBe(200);
    const loopText = loop.json?.choices?.[0]?.message?.content ?? '';
    // Answered out of band: a valid no-op plan, never the scripted turn's reply.
    expect(loopText).toContain('"action":"none"');
    expect(loopText).not.toContain(SCRIPTED);

    // …and the queue was not shifted.
    const pending = await call(port, 'GET', '/__test__/pending');
    expect(pending.json.pending).toBe(1);
  });

  it('the following scripted product turn still receives and consumes that exact reply', async () => {
    const product = await call(port, 'POST', '/v1/chat/completions', productTurnBody());
    expect(product.status).toBe(200);
    expect(product.json?.choices?.[0]?.message?.content).toBe(SCRIPTED);

    const pending = await call(port, 'GET', '/__test__/pending');
    expect(pending.json.pending).toBe(0);
  });
});
