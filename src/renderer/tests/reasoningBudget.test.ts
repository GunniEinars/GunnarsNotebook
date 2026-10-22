/**
 * Reasoning-aware completion budget (v3.79.23).
 *
 * The defect: on a route where reasoning tokens are counted inside the completion
 * allowance, a reasoning-capable model spent the whole bound thinking and emitted
 * no Atlas action. Measured live on `openai/gpt-6-luna` @ OpenRouter fixed
 * `medium`: `read-rfis` returned `completion_tokens = reasoning_tokens = 384`
 * (the probe's own cap) with `finish_reason = length` and ZERO visible content.
 *
 * These tests pin the ONE central calculation —
 *   effectiveProviderCompletionBudget = visibleBudget + reasoningReserve
 * — its route semantics, the clamp, the observability, the OpenRouter usage
 * normalisation, and BOTH non-vacuity fixtures (the 384 read cap and the 350
 * production tool bound) that the legacy "one number" calculation fails.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  RESERVE_FOR_UNKNOWN_EFFORT,
  isRankedEffort,
  resolveReasoningBudget,
  reserveTokensForEffort,
  semanticsForProvider,
  completionBudgetForRequest,
} from '../lib/atlasReasoning/budget';
import {
  __resetReasoningBudgetDecisions,
  __resetReasoningDecisions,
  getReasoningBudgetDecisions,
} from '../lib/atlasReasoning/telemetry';
import { __resetReasoningDeps, resolveReasoningEffort } from '../lib/atlasReasoning/policy';
import { DEFAULT_REASONING_SETTINGS, type ReasoningSettings } from '../lib/atlasReasoning/bands';
import {
  __resetCatalogCache,
  fetchCloudCatalog,
  parseReasoningProfile,
} from '../lib/cloudModelCatalog';
import { applyTaskProfile } from '../lib/atlasRuntime/taskProfile';
import { describeReasoningCapability } from '../lib/atlasReasoning/capability';

// ── Live fixture (captured 2026-10-07) ───────────────────────────────────────

const LUNA_PROFILE = parseReasoningProfile({
  mandatory: false,
  default_enabled: true,
  supported_efforts: ['max', 'xhigh', 'high', 'medium', 'low', 'none'],
  default_effort: 'medium',
})!;
const LUNA = describeReasoningCapability({ provider: 'openrouter', profile: LUNA_PROFILE });

/** The live catalogue record, including the model's own maximum completion. */
const LUNA_RECORD = {
  id: 'openai/gpt-6-luna',
  name: 'OpenAI: GPT-6 Luna',
  supported_parameters: ['max_tokens', 'reasoning', 'reasoning_effort', 'tools'],
  reasoning: {
    mandatory: false,
    default_enabled: true,
    supported_efforts: ['max', 'xhigh', 'high', 'medium', 'low', 'none'],
    default_effort: 'medium',
  },
  top_provider: { max_completion_tokens: 8192 },
};

const settings = (over: Partial<ReasoningSettings> = {}): ReasoningSettings => ({
  ...DEFAULT_REASONING_SETTINGS,
  ...over,
});

const catalogFetcher = (models: unknown[]) =>
  vi.fn(async () => ({ ok: true, json: async () => ({ data: models }), text: async () => '' } as unknown as Response));

beforeEach(() => {
  __resetCatalogCache();
  __resetReasoningBudgetDecisions();
  __resetReasoningDecisions();
});
afterEach(() => {
  __resetReasoningDeps();
  __resetCatalogCache();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// ── 1–14. the central calculation ────────────────────────────────────────────

describe('1–14. the ONE central reasoning-budget calculation', () => {
  it('1. reasoning disabled (no effort) → no reserve', () => {
    const b = resolveReasoningBudget({ semantics: 'shared_completion', effort: null, visibleBudget: 4096 });
    expect(b.requestedReserve).toBe(0);
    expect(b.effectiveBudget).toBe(4096);
    expect(b.clamped).toBe(false);
  });

  it('2. effort "none" → zero reserve', () => {
    const b = resolveReasoningBudget({ semantics: 'shared_completion', effort: 'none', visibleBudget: 384 });
    expect(b.requestedReserve).toBe(0);
    expect(b.effectiveBudget).toBe(384);
  });

  it('3–6. the reserve scales with effort: low / medium / high / xhigh / max', () => {
    expect(reserveTokensForEffort('low')).toBe(512);
    expect(reserveTokensForEffort('medium')).toBe(1024);
    expect(reserveTokensForEffort('high')).toBe(2048);
    expect(reserveTokensForEffort('xhigh')).toBe(3072);
    expect(reserveTokensForEffort('max')).toBe(4096);
    expect(reserveTokensForEffort('minimal')).toBe(256);
    // Monotonic and strictly positive above `none`.
    const order = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
    for (let i = 1; i < order.length; i++) {
      expect(reserveTokensForEffort(order[i])).toBeGreaterThan(reserveTokensForEffort(order[i - 1]));
    }
  });

  it('7. unknown budget semantics does not invent headroom', () => {
    expect(semanticsForProvider('openai-compatible')).toBe('unknown');
    const b = resolveReasoningBudget({ semantics: 'unknown', effort: 'high', visibleBudget: 1200 });
    expect(b.requestedReserve).toBe(0);
    expect(b.effectiveBudget).toBe(1200);
  });

  it('8. a shared-completion route adds the reserve to the provider total', () => {
    expect(semanticsForProvider('openrouter')).toBe('shared_completion');
    const b = resolveReasoningBudget({ semantics: 'shared_completion', effort: 'medium', visibleBudget: 384 });
    expect(b.requestedReserve).toBe(1024);
    expect(b.effectiveBudget).toBe(384 + 1024);
  });

  it('9. a separate-budget route adds no shared reserve (local unchanged)', () => {
    expect(semanticsForProvider('llamacpp')).toBe('separate');
    expect(semanticsForProvider('ollama')).toBe('separate');
    const b = resolveReasoningBudget({ semantics: 'separate', effort: 'max', visibleBudget: 350 });
    expect(b.requestedReserve).toBe(0);
    expect(b.effectiveBudget).toBe(350);
  });

  it('10. the visible output requirement is UNCHANGED by the reserve', () => {
    for (const eff of [null, 'none', 'low', 'medium', 'high', 'max']) {
      const b = resolveReasoningBudget({ semantics: 'shared_completion', effort: eff, visibleBudget: 1200 });
      expect(b.visibleBudget).toBe(1200);
    }
  });

  it('11. provider total = visible + reserve when the model maximum allows', () => {
    const b = resolveReasoningBudget({
      semantics: 'shared_completion',
      effort: 'high',
      visibleBudget: 768,
      modelMaxOutput: 100000,
    });
    expect(b.effectiveBudget).toBe(768 + 2048);
    expect(b.effectiveReserve).toBe(2048);
    expect(b.clamped).toBe(false);
  });

  it('12 & 13. the model maximum clamps, and the clamp is observable', () => {
    const b = resolveReasoningBudget({
      semantics: 'shared_completion',
      effort: 'max',
      visibleBudget: 8192,
      modelMaxOutput: 8192,
    });
    expect(b.effectiveBudget).toBe(8192);
    expect(b.clamped).toBe(true);
    expect(b.clampReason).toBe('model_max');
    // The reserve shrank to protect the visible budget; the visible budget fits.
    expect(b.effectiveReserve).toBe(0);
    expect(b.insufficientVisibleCapacity).toBe(false);
  });

  it('14. a clamp below the desired visible budget yields an explicit diagnostic', () => {
    const b = resolveReasoningBudget({
      semantics: 'shared_completion',
      effort: 'medium',
      visibleBudget: 4096,
      modelMaxOutput: 2048,
    });
    expect(b.effectiveBudget).toBe(2048);
    expect(b.clamped).toBe(true);
    expect(b.insufficientVisibleCapacity).toBe(true);
  });

  it('15–20. the budgets every Atlas operation actually uses', () => {
    const budget = (visible: number, effort: string) =>
      resolveReasoningBudget({ semantics: 'shared_completion', effort, visibleBudget: visible }).effectiveBudget;
    // simple chat: 4096 visible + medium 1024
    expect(budget(4096, 'medium')).toBe(5120);
    // production tool follow-up: 1200 visible
    expect(budget(1200, 'medium')).toBe(2224);
    // canonical read / tool_use probe: 384 visible
    expect(budget(384, 'medium')).toBe(1408);
    // tool-result follow-up: 256 visible
    expect(budget(256, 'medium')).toBe(1280);
    // document creation: the profile floor is 8192 visible
    expect(budget(8192, 'high')).toBe(8192 + 2048);
    // document editing: 768 visible
    expect(budget(768, 'medium')).toBe(1792);
  });

  it('21. the reserve applies AFTER the task-profile visible-budget resolution', () => {
    // A caller that asked for 1024 on a document profile is raised by the profile
    // to its 8192 floor FIRST; the reserve is added to that, not to 1024.
    const resolved = applyTaskProfile('document_generation', { maxTokens: 1024 }, { temperature: 0.7, maxTokens: 2000 });
    expect(resolved.maxTokens).toBe(8192);
    const b = resolveReasoningBudget({ semantics: 'shared_completion', effort: 'high', visibleBudget: resolved.maxTokens });
    expect(b.visibleBudget).toBe(8192);
    expect(b.effectiveBudget).toBe(8192 + 2048);
  });

  it('22. the reserve is not double-counted — the pure resolver is idempotent on its input', () => {
    const input = { semantics: 'shared_completion' as const, effort: 'medium', visibleBudget: 1200, modelMaxOutput: 8192 };
    const a = resolveReasoningBudget(input);
    const b = resolveReasoningBudget(input);
    expect(a).toEqual(b);
    expect(a.effectiveBudget).toBe(2224);
  });

  it('23. a retry does not increase the reserve', () => {
    const one = completionBudgetForRequest({ provider: 'openrouter', model: 'unseeded-model', effort: 'medium', visibleBudget: 384 });
    const two = completionBudgetForRequest({ provider: 'openrouter', model: 'unseeded-model', effort: 'medium', visibleBudget: 384 });
    expect(two).toEqual(one);
  });

  it('an effort word the app cannot rank gets a bounded conservative reserve', () => {
    expect(isRankedEffort('medium')).toBe(true);
    expect(isRankedEffort('standard')).toBe(false);
    expect(reserveTokensForEffort('standard')).toBe(RESERVE_FOR_UNKNOWN_EFFORT);
    // …and it is still reported as a shared reserve.
    const b = resolveReasoningBudget({ semantics: 'shared_completion', effort: 'standard', visibleBudget: 100 });
    expect(b.effectiveBudget).toBe(100 + RESERVE_FOR_UNKNOWN_EFFORT);
  });
});

// ── 24–27. which effort the policy chose (integration with the policy) ───────

describe('24–27. the policy chooses the effort; the budget is derived from it', () => {
  const auto = (over: Partial<ReasoningSettings>) => settings({ mode: 'auto', ...over });

  it('24. Manual medium → a medium reserve', () => {
    const r = resolveReasoningEffort({ capability: LUNA, settings: settings({ mode: 'manual', manualEffort: 'medium' }), taskClass: 'conversation' });
    expect(r.effort).toBe('medium');
    expect(resolveReasoningBudget({ semantics: 'shared_completion', effort: r.effort, visibleBudget: 1200 }).effectiveReserve).toBe(1024);
  });

  it('25. Auto-selected medium → a medium reserve', () => {
    const r = resolveReasoningEffort({ capability: LUNA, settings: auto({ autoCeiling: 'medium' }), taskClass: 'document_create' });
    expect(r.effort).toBe('medium');
    expect(resolveReasoningBudget({ semantics: 'shared_completion', effort: r.effort, visibleBudget: 384 }).effectiveReserve).toBe(1024);
  });

  it('26. a one-request high override → a high reserve', () => {
    const r = resolveReasoningEffort({ capability: LUNA, settings: auto({ autoCeiling: 'low' }), taskClass: 'conversation', override: 'high' });
    expect(r.effort).toBe('high');
    expect(resolveReasoningBudget({ semantics: 'shared_completion', effort: r.effort, visibleBudget: 384 }).effectiveReserve).toBe(2048);
  });

  it('27. the user ceiling applies BEFORE the budget calculation', () => {
    // A low ceiling caps a document_create (high band) to low, so the reserve is
    // the LOW reserve — never the high one the task alone would have wanted.
    const r = resolveReasoningEffort({ capability: LUNA, settings: auto({ autoCeiling: 'low' }), taskClass: 'document_create' });
    expect(r.effort).toBe('low');
    expect(resolveReasoningBudget({ semantics: 'shared_completion', effort: r.effort, visibleBudget: 384 }).effectiveReserve).toBe(512);
  });
});

// ── 28–31. routes that must NOT change ───────────────────────────────────────

describe('28–31. unsupported / separate routes are unchanged', () => {
  it('28 & 29. Gemini Direct is "none"; DeepSeek Direct shares the completion allowance', () => {
    expect(semanticsForProvider('gemini')).toBe('none');
    // DeepSeek's documented completion_tokens includes reasoning_tokens, and the
    // adapter now sends thinking/reasoning_effort.
    expect(semanticsForProvider('deepseek')).toBe('shared_completion');
    expect(completionBudgetForRequest({ provider: 'gemini', model: 'gemini-3.1-flash-lite', effort: 'high', visibleBudget: 2048 }).effectiveBudget).toBe(2048);
    // DeepSeek's structured-create reasoning is longer than OpenRouter's at the
    // same word, so its reserve table is larger (live 2026-10-22).
    expect(completionBudgetForRequest({ provider: 'deepseek', model: 'deepseek-flash', effort: 'max', visibleBudget: 900 }).effectiveBudget).toBe(900 + 8192);
    expect(completionBudgetForRequest({ provider: 'deepseek', model: 'deepseek-flash', effort: 'high', visibleBudget: 1024 }).effectiveBudget).toBe(1024 + 4096);
    expect(completionBudgetForRequest({ provider: 'deepseek', model: 'deepseek-flash', effort: 'low', visibleBudget: 1024 }).effectiveBudget).toBe(1024 + 1024);
    // OpenRouter's tuned reserves are unchanged.
    expect(reserveTokensForEffort('high')).toBe(2048);
  });

  it('30. DeepSeek Direct sends nothing when the route profile is unknown (safe fallback)', async () => {
    const { openAiStyleChat } = await import('../lib/openAiStyleCore');
    const bodies: any[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_u: string, init: any) => {
      bodies.push(JSON.parse(init.body));
      return { ok: true, json: async () => ({ model: 'm', choices: [{ message: { content: '{}' } }] }) } as unknown as Response;
    }));
    vi.spyOn(console, 'log').mockImplementation(() => {});
    await openAiStyleChat(
      { provider: 'deepseek', baseUrl: () => 'https://api.deepseek.com', apiKey: () => 'k', model: () => 'deepseek-flash' },
      'x',
      'sys',
      { maxTokens: 900, reasoning: { override: 'high' } },
    );
    // No learned profile ⇒ an unsupported override is not transmitted, and the
    // completion budget stays exactly as the caller asked.
    expect(bodies[0].reasoning).toBeUndefined();
    expect(bodies[0].reasoning_effort).toBeUndefined();
    expect(bodies[0].max_tokens).toBe(900);
  });

  it('31. the local generation limits are untouched, and local is a separate budget', async () => {
    const { MODELS } = await import('../lib/models');
    expect(MODELS.LIMITS.tool.num_predict).toBe(350);
    expect(MODELS.LIMITS.chat.num_predict).toBe(2000);
    expect(semanticsForProvider('llamacpp')).toBe('separate');
    expect(resolveReasoningBudget({ semantics: 'separate', effort: 'max', visibleBudget: 350 }).effectiveBudget).toBe(350);
  });
});

// ── 32–35. the wire: OpenRouter gets adjusted max_tokens + normalised usage ──

describe('32–35. the OpenRouter wire', () => {
  const seed = (models: unknown[]) => fetchCloudCatalog('openrouter', { fetcher: catalogFetcher(models) });

  const capture = (responseBody: any = { model: 'm', choices: [{ message: { content: '{}' } }] }) => {
    const bodies: any[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_u: string, init: any) => {
      bodies.push(JSON.parse(init.body));
      return { ok: true, json: async () => responseBody } as unknown as Response;
    }));
    return bodies;
  };

  it('32 & 33. OpenRouter receives max_tokens = visible + reserve, and the mapped effort', async () => {
    await seed([LUNA_RECORD]);
    const { openRouterService } = await import('../lib/openRouterService');
    openRouterService.setApiKey('sk-or-test');
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const bodies = capture();
    await openRouterService.chat('x', 'sys', {
      model: 'openai/gpt-6-luna',
      maxTokens: 384,
      taskProfile: 'tool_use',
      reasoning: { override: 'medium' },
    });
    expect(bodies[0].reasoning).toEqual({ effort: 'medium' });
    expect(bodies[0].max_tokens).toBe(1408);
  });

  it('32b. with no visible bound sent, max_tokens is not invented', async () => {
    await seed([LUNA_RECORD]);
    const { openRouterService } = await import('../lib/openRouterService');
    openRouterService.setApiKey('sk-or-test');
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const bodies = capture();
    await openRouterService.chat('x', 'sys', { model: 'openai/gpt-6-luna', reasoning: { override: 'medium' } });
    expect(bodies[0].reasoning).toEqual({ effort: 'medium' });
    expect(bodies[0].max_tokens).toBeUndefined();
  });

  it('32c. the model maximum clamps the wire value', async () => {
    await seed([LUNA_RECORD]);
    const { openRouterService } = await import('../lib/openRouterService');
    openRouterService.setApiKey('sk-or-test');
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const bodies = capture();
    await openRouterService.chat('x', 'sys', {
      model: 'openai/gpt-6-luna',
      maxTokens: 8192,
      taskProfile: 'document_generation',
      reasoning: { override: 'max' },
    });
    expect(bodies[0].max_tokens).toBe(8192); // clamped to top_provider.max_completion_tokens
  });

  it('34. normalised usage retains reasoning_tokens', async () => {
    const { openRouterService } = await import('../lib/openRouterService');
    openRouterService.setApiKey('sk-or-test');
    vi.spyOn(console, 'log').mockImplementation(() => {});
    capture({
      model: 'm',
      choices: [{ message: { content: '{}' }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 9000, completion_tokens: 177, total_tokens: 9177, completion_tokens_details: { reasoning_tokens: 149 } },
    });
    const res = await openRouterService.chat('x');
    expect(res.usage?.reasoning_tokens).toBe(149);
    expect(res.usage?.completion_tokens).toBe(177);
  });

  it('35. the finish reason is retained (length = truncation is visible)', async () => {
    const { openRouterService } = await import('../lib/openRouterService');
    openRouterService.setApiKey('sk-or-test');
    vi.spyOn(console, 'log').mockImplementation(() => {});
    capture({ model: 'm', choices: [{ message: { content: '' }, finish_reason: 'length' }] });
    const res = await openRouterService.chat('x');
    expect(res.finishReason).toBe('length');
  });
});

// ── 36–38. non-vacuity: the exact live shapes must be prevented ──────────────

describe('36–38. non-vacuity — the legacy calculation fails the live fixture', () => {
  /**
   * The legacy calculation is the one number: the provider total WAS the visible
   * budget (no reserve). Given a provider usage, the visible content left over is
   * `cap - reasoning_tokens`; the legacy path required that to be > 0.
   */
  const legacyVisibleLeft = (cap: number, reasoningTokens: number) => cap - reasoningTokens;
  const newVisibleHeadroom = (visible: number, effort: string, reasoningTokens: number) =>
    resolveReasoningBudget({ semantics: 'shared_completion', effort, visibleBudget: visible }).effectiveBudget - reasoningTokens;

  it('36. the live 384 read cap (reasoning == completion == cap, visible 0) is prevented', () => {
    // The exact observed failure.
    const cap = 384;
    const reasoningTokens = 384;
    // Legacy: the whole cap was reasoning, so nothing was left for the answer.
    expect(legacyVisibleLeft(cap, reasoningTokens)).toBe(0);
    expect(legacyVisibleLeft(cap, reasoningTokens)).toBeLessThanOrEqual(0);
    // New: the total is 384 + 1024, so the observed reasoning still leaves the
    // full visible budget (1408 - 384 = 1024 >= 384).
    expect(newVisibleHeadroom(384, 'medium', reasoningTokens)).toBe(1024);
    expect(newVisibleHeadroom(384, 'medium', reasoningTokens)).toBeGreaterThanOrEqual(384);
  });

  it('37. the production 350 tool bound is reproduced by the legacy calculation and fixed by the new one', () => {
    // Legacy: reasoning == completion == 350 leaves nothing.
    expect(legacyVisibleLeft(350, 350)).toBe(0);
    // New: 350 + medium reserve, so reasoning can spend its own allowance and the
    // answer still gets its full 350.
    const total = resolveReasoningBudget({ semantics: 'shared_completion', effort: 'medium', visibleBudget: 350 }).effectiveBudget;
    expect(total).toBe(1374);
    expect(total - 350).toBeGreaterThanOrEqual(1024);
  });

  it('38. the medium reserve is at least the largest observed medium reasoning demand', () => {
    // Live: medium reasoning ceiling observed at 384 (the probe cap was binding).
    const observedMediumCeiling = 384;
    expect(resolveReasoningBudget({ semantics: 'shared_completion', effort: 'medium', visibleBudget: 384 }).effectiveReserve).toBeGreaterThanOrEqual(observedMediumCeiling);
  });
});

// ── 39–40. the qualification harness ────────────────────────────────────────

describe('39–40. qualification harness wiring', () => {
  it('39. a fixed reasoning pin reaches the wire AND grows max_tokens', async () => {
    await fetchCloudCatalog('openrouter', { fetcher: catalogFetcher([LUNA_RECORD]) });
    const { openRouterService } = await import('../lib/openRouterService');
    openRouterService.setApiKey('sk-or-test');
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const bodies: any[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_u: string, init: any) => {
      bodies.push(JSON.parse(init.body));
      return { ok: true, json: async () => ({ model: 'm', choices: [{ message: { content: '{}' } }] }) } as unknown as Response;
    }));
    const { createCloudServiceFor } = await import('../lib/cloudProviderFactory');
    const { runCapabilityVerification } = await import('../lib/atlasCapability/runner');
    const service = createCloudServiceFor('openrouter');
    service.setApiKey('sk-or-test');
    await runCapabilityVerification({
      target: { provider: 'openrouter', model: 'openai/gpt-6-luna' },
      service,
      reasoning: { effort: 'medium' },
    });
    expect(bodies.length).toBeGreaterThan(0);
    expect(bodies.every((b) => b.reasoning?.effort === 'medium')).toBe(true);
    expect(bodies.every((b) => typeof b.max_tokens !== 'number' || b.max_tokens > 384)).toBe(true);
  });

  it('40. the native harness Luna arm resolves openai/gpt-6-luna and can pin a fixed effort', () => {
    const src = readFileSync(join(process.cwd(), '.e2e-tauri', 'capability-verification.mjs'), 'utf8');
    expect(src).toContain("'or-luna': { provider: 'openrouter', model: 'openai/gpt-6-luna' }");
    expect(src).not.toMatch(/'or-luna':[^\n]*openai\/gpt-5\.6-luna/);
    // An arm may declare a fixed reasoning effort, and the CLI can set one.
    expect(src).toMatch(/reasoning:\s*\{\s*effort:\s*'medium'\s*\}/);
    expect(src).toContain('--reasoning');
    expect(src).toContain('CAPABILITY_FIXED_REASONING_KEY');
    expect(src).toContain('FIXED_REASONING_NOT_PROVEN');
  });
});

// ── observability ────────────────────────────────────────────────────────────

describe('the budget decision is recorded, content-free', () => {
  it('records visible, reserve, total, clamp and semantics — and no secret', () => {
    completionBudgetForRequest({ provider: 'openrouter', model: 'openai/gpt-6-luna', effort: 'high', visibleBudget: 384 });
    const rows = getReasoningBudgetDecisions();
    expect(rows.length).toBe(1);
    expect(rows[0]).toMatchObject({
      provider: 'openrouter',
      model: 'openai/gpt-6-luna',
      semantics: 'shared_completion',
      effort: 'high',
      visibleBudget: 384,
      requestedReserve: 2048,
      effectiveBudget: 2432,
      clamped: false,
    });
    expect(JSON.stringify(rows)).not.toMatch(/sk-|AIza|Bearer|api[_-]?key/i);
  });
});
