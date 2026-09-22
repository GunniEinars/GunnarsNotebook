/**
 * Two reporting failures, both of which made the certification report wrong.
 *
 * 1. SKILL SELECTION. The cloud catalogue advertised `run_skill` correctly and
 *    Flash-Lite still answered "review the deadlines" and the RFI impact request
 *    inline — a bare listing, once with an unrequested `create_risk` — without
 *    ever invoking the procedure the app ships for exactly those requests. A
 *    tool that is advertised but never chosen is, operationally, absent.
 *
 * 2. COST ACCOUNTING. The pricing table had no Gemini entries at all, so every
 *    Atlas turn fell through to the cheapest OpenRouter row
 *    (google/gemini-flash-1.5, 2024 rates) — 3.3x low on input, 5x low on
 *    output. And a streamed turn estimated tokens from `responseText.length/4`,
 *    which cannot see the prompt: on a real turn that is ~8k input against ~200
 *    output, so the undercount was an order of magnitude. The "Flash-Lite costs
 *    about the same as 3.8 Flash" line in the certification report came from
 *    that table and was not a pricing conclusion at all.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';

// ── 1. Skill routing guidance ────────────────────────────────────────────────

describe('Skill routing — advertised from the registry, not hand-written', () => {
  it('maps both canonical requests to their skillIds', async () => {
    const { renderSkillRouting } = await import('../lib/skills');
    const text = renderSkillRouting();

    expect(text).toContain('run_skill(skillId="deadline_review")');
    expect(text).toContain('run_skill(skillId="rfi_impact_review")');
    // The natural-language triggers come from each Skill's own `routingHints`.
    expect(text).toMatch(/review the deadlines/i);
    expect(text).toMatch(/which RFIs could affect upcoming work/i);
    // A deterministic procedure is worth calling because it IS that procedure.
    expect(text).toMatch(/deterministic/i);
  });

  it('is rendered into the assembled CLOUD prompt', async () => {
    const { buildAtlasChatPrompt } = await import('../lib/atlasPrompt');
    const prompt = buildAtlasChatPrompt({
      mode: 'cloud',
      context: { today: '2026-09-21', dayOfWeek: 'Monday', tomorrow: '2026-09-22', time: '09:00', nextDays: '' },
    } as any);
    expect(prompt).toContain('run_skill(skillId="deadline_review")');
    expect(prompt).toContain('run_skill(skillId="rfi_impact_review")');
  });

  it('is rendered into the assembled LOCAL prompt too — offline is not a downgrade', async () => {
    const { buildAtlasChatPrompt } = await import('../lib/atlasPrompt');
    const prompt = buildAtlasChatPrompt({
      mode: 'local',
      context: { today: '2026-09-21', dayOfWeek: 'Monday', tomorrow: '2026-09-22', time: '09:00', nextDays: '' },
    } as any);
    expect(prompt).toContain('run_skill(skillId="deadline_review")');
  });

  it('derives the guidance from the Skills themselves, so it cannot drift', async () => {
    // Every rendered hint must be declared on the definition it claims to
    // answer for. This is what stops the prompt growing a second, hand-kept
    // catalogue that silently disagrees with the executor.
    const { listSkills } = await import('../lib/skills');
    const deadline = readFileSync(join(__dirname, '..', 'lib', 'skills', 'deadlineReview.ts'), 'utf8');
    const rfi = readFileSync(join(__dirname, '..', 'lib', 'skills', 'rfiImpactReview.ts'), 'utf8');
    for (const s of listSkills()) {
      expect(s.routingHints.length, s.id).toBeGreaterThan(0);
    }
    expect(deadline).toContain('routingHints');
    expect(rfi).toContain('routingHints');
  });
});

// ── 2. Pricing ───────────────────────────────────────────────────────────────

describe('pricing — the shipped Gemini models resolve by exact match', () => {
  it('prices Flash-Lite on BOTH providers at the published rates', async () => {
    const { getModelPricing } = await import('../lib/pricingConfig');
    const or = getModelPricing('openrouter', 'google/gemini-3.1-flash-lite');
    const gem = getModelPricing('gemini', 'gemini-3.1-flash-lite');

    // Input and output are separate rates — output is 6x input here, so a single
    // blended number cannot represent it.
    expect(or?.inputPer1k).toBe(0.00025);
    expect(or?.outputPer1k).toBe(0.0015);
    expect(gem?.inputPer1k).toBe(0.00025);
    expect(gem?.outputPer1k).toBe(0.0015);
  });

  it('does NOT fall through to the stale cheapest-provider row any more', async () => {
    const { getModelPricing } = await import('../lib/pricingConfig');
    const p = getModelPricing('openrouter', 'google/gemini-3.1-flash-lite');
    // The old fallback was google/gemini-flash-1.5 at 0.000075/0.0003.
    expect(p?.inputPer1k).not.toBe(0.000075);
    expect(p?.outputPer1k).not.toBe(0.0003);
  });

  it('prices 3.8 Flash too, so the comparison can be priced rather than guessed', async () => {
    const { getModelPricing } = await import('../lib/pricingConfig');
    const or = getModelPricing('openrouter', 'google/gemini-3.8-flash');
    expect(or?.inputPer1k).toBe(0.00075);
    expect(or?.outputPer1k).toBe(0.00375);
    // 3x input / 2.5x output of Flash-Lite — the real cost difference.
    expect(getModelPricing('gemini', 'gemini-3.8-flash')?.outputPer1k).toBe(0.00375);
  });

  it('costs from the real input/output split, not a 20/80 assumption', async () => {
    const { costForUsage } = await import('../lib/aiPerformanceTracker');
    // 10k input + 100 output at 0.00025/0.0015 per 1k.
    const cost = costForUsage('openrouter', 'google/gemini-3.1-flash-lite', {
      inputTokens: 10_000,
      outputTokens: 100,
      reported: true,
    });
    // 10 * 0.00025 + 0.1 * 0.0015 = 0.0025 + 0.00015 = 0.00265
    expect(cost).toBeCloseTo(0.00265, 5);
  });
});

// ── 3. Token accounting ──────────────────────────────────────────────────────

describe('usage accounting — provider-reported where the provider reports it', () => {
  it('prefers explicit prompt/completion counts on an OpenRouter response', async () => {
    const { openRouterUsage } = await import('../lib/aiPerformanceTracker');
    const u = openRouterUsage({
      response: 'x'.repeat(400),
      usage: { prompt_tokens: 5000, completion_tokens: 120, total_tokens: 5120 },
    });
    expect(u).toEqual({ inputTokens: 5000, outputTokens: 120, reported: true });
  });

  it('keeps a real total when that is all the provider sent', async () => {
    const { openRouterUsage } = await import('../lib/aiPerformanceTracker');
    const u = openRouterUsage({ response: 'abcd'.repeat(50), usage: { total_tokens: 5120 } });
    expect(u.reported).toBe(true);
    expect(u.inputTokens + u.outputTokens).toBe(5120);
  });

  it('marks an estimate as an estimate', async () => {
    const { openRouterUsage } = await import('../lib/aiPerformanceTracker');
    const u = openRouterUsage({ response: 'abcd'.repeat(50) });
    expect(u.reported).toBe(false);
    expect(u.inputTokens).toBe(0);
  });

  it('reads Gemini usageMetadata', async () => {
    const { geminiUsage } = await import('../lib/aiPerformanceTracker');
    const u = geminiUsage({ response: 'ok', usage: { promptTokenCount: 4200, candidatesTokenCount: 40 } });
    expect(u).toEqual({ inputTokens: 4200, outputTokens: 40, reported: true });
  });
});

describe('recordStreamPerformance', () => {
  const recorded: any[] = [];

  /**
   * THE ROW THIS CALL PRODUCED, and nothing else.
   *
   * `recordStreamPerformance` is deliberately fire-and-forget — the cloud
   * transports `void` it from a `finally` — and a recording that resolves
   * after this describe's `beforeEach` clears the capture array lands inside
   * the next test's window. Counting the whole array made the suite red at
   * random under load (whole-suite run: `expected [ … ] to have a length of 1
   * but got 2`) against a perfectly correct product. Every assertion below is
   * scoped to values only its own call can produce — the passed-in
   * `responseTimeMs`, or a model marker unique to the test — so an unrelated
   * late recording cannot change the outcome.
   */
  const only = (pred: (r: any) => boolean) => recorded.filter(pred);

  beforeEach(() => {
    recorded.length = 0;
    vi.doMock('../lib/tauriAdapter', () => ({
      tauriAdapter: {
        invoke: async (cmd: string, data: any) => {
          if (cmd === 'ai:performanceCreate') recorded.push(data);
          return cmd;
        },
        listen: async () => () => {},
      },
    }));
  });

  afterEach(() => {
    vi.doUnmock('../lib/tauriAdapter');
    vi.resetModules();
  });

  it('stores the input tokens (including the prompt) and the real cost', async () => {
    vi.resetModules();
    const { recordStreamPerformance } = await import('../lib/aiPerformanceTracker');
    await recordStreamPerformance({
      provider: 'openrouter',
      model: 'google/gemini-3.1-flash-lite',
      responseTimeMs: 1200,
      responseText: 'hi',
      usage: { inputTokens: 8000, outputTokens: 12, reported: true },
    });

    expect(only((r) => r.response_time_ms === 1200)).toHaveLength(1);
    const row = only((r) => r.response_time_ms === 1200)[0];
    // TOTAL, so the panel keeps working, plus the split that makes it priceable.
    expect(row.tokens_used).toBe(8012);
    expect(row.prompt_tokens).toBe(8000);
    // 8 * 0.00025 + 0.012 * 0.0015 = 0.002 + 0.000018 = 0.002018
    expect(row.cost_usd).toBeCloseTo(0.002018, 5);
    expect(row.success).toBe(true);
  });

  it('falls back to an output-only estimate when nothing was reported', async () => {
    vi.resetModules();
    const { recordStreamPerformance } = await import('../lib/aiPerformanceTracker');
    await recordStreamPerformance({
      provider: 'gemini',
      model: 'gemini-3.1-flash-lite',
      responseTimeMs: 900,
      responseText: 'x'.repeat(400),
    });

    const rows = only((r) => r.response_time_ms === 900);
    expect(rows).toHaveLength(1);
    expect(rows[0].prompt_tokens).toBeUndefined();
    expect(rows[0].tokens_used).toBe(100);
  });

  it('persists the input/output split for a NON-streaming call too', async () => {
    vi.resetModules();
    const { trackAiPerformance, openRouterUsage } = await import('../lib/aiPerformanceTracker');
    const marker = 'marker/chat-split';
    await trackAiPerformance(
      'openrouter',
      marker,
      'chat',
      async () => ({ response: 'ok', usage: { prompt_tokens: 5120, completion_tokens: 40, total_tokens: 5160 } }),
      (r: any) => openRouterUsage(r).inputTokens + openRouterUsage(r).outputTokens,
      (r: any) => 0,
      (r: any) => (openRouterUsage(r).reported ? openRouterUsage(r).inputTokens : undefined)
    );

    const rows = only((r) => r.model_name === marker);
    expect(rows).toHaveLength(1);
    expect(rows[0].tokens_used).toBe(5160);
    // Both directions persisted, so a `chat()` row can report input and output
    // separately — the bounded Skill inference is a `chat()` call.
    expect(rows[0].prompt_tokens).toBe(5120);
  });

  it('leaves the split NULL rather than 0 when the provider reported none', async () => {
    vi.resetModules();
    const { trackAiPerformance } = await import('../lib/aiPerformanceTracker');
    const marker = 'marker/chat-nosplit';
    await trackAiPerformance(
      'openrouter',
      marker,
      'chat',
      async () => ({ response: 'x'.repeat(400) }),
      () => 100,
      () => 0,
      () => undefined
    );
    // An unknown split is not zero.
    const rows = only((r) => r.model_name === marker);
    expect(rows).toHaveLength(1);
    expect(rows[0].prompt_tokens).toBeUndefined();
  });

  it('records no tokens or cost for a failed stream', async () => {
    vi.resetModules();
    const { recordStreamPerformance } = await import('../lib/aiPerformanceTracker');
    await recordStreamPerformance({
      provider: 'openrouter',
      model: 'google/gemini-3.1-flash-lite',
      responseTimeMs: 50,
      responseText: '',
      error: new Error('boom'),
    });

    const rows = only((r) => r.response_time_ms === 50);
    expect(rows).toHaveLength(1);
    expect(rows[0].tokens_used).toBeUndefined();
    expect(rows[0].cost_usd).toBeUndefined();
    expect(rows[0].success).toBe(false);
  });
});

// ── 4. The transport actually reports usage ──────────────────────────────────

function sseResponse(frames: string[]): Response {
  const enc = new TextEncoder();
  const chunks = frames.map((f) => enc.encode(`data: ${f}\n\n`));
  let i = 0;
  const body = {
    getReader: () => ({
      read: async () =>
        i < chunks.length ? { done: false, value: chunks[i++] } : { done: true, value: undefined },
      releaseLock: () => {},
    }),
  };
  return { ok: true, status: 200, body } as unknown as Response;
}

describe('stream transports surface provider usage', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('Gemini reports usageMetadata from the stream', async () => {
    const seen: Array<{ inputTokens: number; outputTokens: number }> = [];
    const { geminiService } = await import('../lib/geminiService');
    geminiService.setApiKey('AIza-test');
    geminiService.setModel('gemini-3.1-flash-lite');
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        sseResponse([
          JSON.stringify({
            candidates: [{ content: { parts: [{ text: 'Halló' }] } }],
            usageMetadata: { promptTokenCount: 4000, candidatesTokenCount: 7 },
          }),
        ])
      )
    );

    let text = '';
    for await (const c of geminiService.streamChat([{ role: 'user', content: 'x' }], {
      onUsage: (u) => seen.push(u),
    } as any)) {
      text += c;
    }

    expect(text).toBe('Halló');
    expect(seen.at(-1)).toEqual({ inputTokens: 4000, outputTokens: 7 });
  });

  it('OpenRouter asks for usage and reports it from the final frame', async () => {
    const seen: Array<{ inputTokens: number; outputTokens: number }> = [];
    const { openRouterService } = await import('../lib/openRouterService');
    openRouterService.setApiKey('sk-or-test');
    openRouterService.setModel('google/gemini-3.1-flash-lite');
    vi.spyOn(console, 'log').mockImplementation(() => {});
    let requestBody: any;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init: any) => {
        requestBody = JSON.parse(init.body);
        return sseResponse([
          JSON.stringify({ choices: [{ delta: { content: 'Hi' } }] }),
          // The usage frame carries no choices — reading it after a delta check
          // would skip the only frame that has the numbers.
          JSON.stringify({ choices: [], usage: { prompt_tokens: 7000, completion_tokens: 30 } }),
        ]);
      })
    );

    let text = '';
    for await (const c of openRouterService.streamChat([{ role: 'user', content: 'x' }], {
      onUsage: (u) => seen.push(u),
    } as any)) {
      text += c;
    }

    expect(requestBody.stream_options).toEqual({ include_usage: true });
    expect(text).toBe('Hi');
    expect(seen.at(-1)).toEqual({ inputTokens: 7000, outputTokens: 30 });
  });
});
