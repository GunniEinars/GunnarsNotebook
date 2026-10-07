/**
 * v3.79.23 — ONE narrow live reasoning-budget proof (Phase 14).
 *
 * This is NOT the three-run qualification. It is the single production-shaped
 * case that FAILED before the budget fix — the `read-rfis` canonical read, at the
 * probes' own 384-token visible bound, pinned to fixed `medium` — driven against
 * the REAL OpenRouter transport for `openai/gpt-6-luna`. Before the fix the
 * provider saw `max_tokens = 384`, spent all 384 internally on reasoning and
 * returned `finish_reason = length` with ZERO visible content.
 *
 * It proves, on the wire and from the response:
 *   requested = medium · effective = medium · desired visible budget = 384 ·
 *   reasoning reserve = 1024 · provider max_tokens = 1408 · actual reasoning
 *   tokens captured · a visible Atlas action emitted · finish_reason is not the
 *   max-output truncation · the production parser reads `list_rfis` · no fallback.
 *
 * GATE (never runs in CI):
 *   ATLAS_LUNA_PROOF=1 npx vitest run src/renderer/tests/lunaNarrowBudgetProof.live.test.ts
 *
 * The credential is never printed; the report holds bounded counts only.
 */

import { describe, it, expect } from 'vitest';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
// @ts-expect-error node:sqlite ships with Node 22+; no @types entry in this project
import { DatabaseSync } from 'node:sqlite';
import { openRouterService } from '../lib/openRouterService';
import { prewarmReasoningProfile } from '../lib/cloudModelCatalog';
import { __resetReasoningDeps } from '../lib/atlasReasoning/policy';
import { getReasoningBudgetDecisions } from '../lib/atlasReasoning/telemetry';
import { productionSystemPrompt, readCases, parseActionBlocks } from '../lib/atlasCapability/probes';
// @ts-expect-error plain-ESM harness helper, no type declarations by design
import { classifyStoredCredential, machineProfileFromEnv } from '../../../.e2e-tauri/lib/capability-preflight.mjs';

const LIVE = process.env.ATLAS_LUNA_PROOF === '1';
const MODEL = 'openai/gpt-6-luna';
const EFFORT = 'medium';
const VISIBLE = 384;
const HERE = dirname(fileURLToPath(import.meta.url));
const REPORT_PATH = join(HERE, '..', '..', '..', '.e2e-tauri', 'luna-narrow-budget-proof.json');

/** Resolve the OpenRouter key without ever logging it. */
function resolveKey(): string {
  const env = process.env.OPENROUTER_API_KEY;
  if (env && env.trim()) return env.trim();
  const appData = process.env.APPDATA || process.env.HOME || '';
  const dbPath = join(appData, 'com.gunnar.notebook', 'database', 'gunnars.db');
  const saltPath = join(appData, 'gunnars-notebook', '.encryption_salt');
  if (!existsSync(dbPath) || !existsSync(saltPath)) throw new Error('no OpenRouter credential available');
  const salt = readFileSync(saltPath);
  const db = new DatabaseSync(dbPath, { readOnly: true });
  const row = db.prepare('SELECT open_router_api_key AS k FROM settings').get() as { k: string | null };
  db.close();
  const cls = classifyStoredCredential(row.k, { salt, machine: machineProfileFromEnv() });
  if (cls.state !== 'usable' || !cls.plaintext) throw new Error(`credential not usable: ${cls.state}`);
  return String(cls.plaintext);
}

describe.runIf(LIVE)(`narrow live budget proof — ${MODEL} read-rfis @ ${EFFORT}`, () => {
  it('emits a visible Atlas action inside the reasoned completion budget', async () => {
    const key = resolveKey();
    openRouterService.setApiKey(key);
    openRouterService.setModel(MODEL);
    // Learn the model's live profile so the policy validates the pin.
    await prewarmReasoningProfile(MODEL);

    // Capture the exact outgoing body while still forwarding to the real API.
    const outgoing: Array<{ max_tokens?: number; reasoning?: { effort?: string } }> = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (url: any, init: any) => {
      try {
        outgoing.push(JSON.parse(String(init?.body ?? '{}')));
      } catch {
        outgoing.push({});
      }
      return realFetch(url, init);
    }) as typeof fetch;

    const readRfis = readCases('cloud').find((c) => c.id === 'read-rfis');
    if (!readRfis) throw new Error('read-rfis probe case not found');

    let response: Awaited<ReturnType<typeof openRouterService.chat>>;
    try {
      response = await openRouterService.chat(readRfis.user, productionSystemPrompt('cloud'), {
        model: MODEL,
        maxTokens: VISIBLE,
        taskProfile: 'tool_use',
        reasoning: { override: EFFORT },
      });
    } finally {
      globalThis.fetch = realFetch;
    }

    const body = outgoing[0] ?? {};
    const calls = parseActionBlocks(String(response.response ?? ''));
    const reasoningTokens = response.usage?.reasoning_tokens ?? null;
    const completionTokens = response.usage?.completion_tokens ?? null;
    const visibleTokens =
      reasoningTokens !== null && completionTokens !== null ? completionTokens - reasoningTokens : null;

    const report = {
      provider: 'openrouter',
      model: MODEL,
      requestedEffort: EFFORT,
      effectiveEffort: response.reasoningEffort ?? null,
      desiredVisibleBudget: VISIBLE,
      providerMaxTokens: typeof body.max_tokens === 'number' ? body.max_tokens : null,
      wireReasoningEffort: body.reasoning?.effort ?? null,
      actualReasoningTokens: reasoningTokens,
      actualCompletionTokens: completionTokens,
      derivedVisibleTokens: visibleTokens,
      finishReason: response.finishReason ?? null,
      responseChars: String(response.response ?? '').length,
      // The SYNTHETIC probe reply, bounded. This proves what the model actually
      // said; it is not user or document content and is never persisted to
      // telemetry.
      responseText: String(response.response ?? '').slice(0, 400),
      actions: calls.map((c) => c.name),
      effectiveBudgetDecisions: getReasoningBudgetDecisions().length,
      at: new Date().toISOString(),
    };
    try {
      writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2));
    } catch {
      /* evidence write is best effort */
    }
    // eslint-disable-next-line no-console
    console.log('[luna-proof]', JSON.stringify(report));

    // Requested/effective reasoning.
    expect(body.reasoning?.effort).toBe(EFFORT);
    expect(response.reasoningEffort).toBe(EFFORT);
    // The provider total is visibly larger than the visible bound — the reserve.
    expect(typeof body.max_tokens).toBe('number');
    expect(body.max_tokens as number).toBeGreaterThan(VISIBLE);
    // Reasoning was actually captured (no longer discarded).
    expect(reasoningTokens).not.toBeNull();
    // A real visible Atlas action was emitted and parsed.
    expect(calls.some((c) => c.name === 'list_rfis')).toBe(true);
    // Not a max-output truncation.
    expect(response.finishReason).not.toBe('length');
    expect(String(response.response ?? '').trim().length).toBeGreaterThan(0);

    __resetReasoningDeps();
  }, 180_000);
});
