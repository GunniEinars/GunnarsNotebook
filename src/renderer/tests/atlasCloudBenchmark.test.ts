/**
 * THE Atlas cloud-model benchmark — corpus, scorer, and the live runner.
 *
 * Two halves:
 *
 *  1. ALWAYS RUNNING (no keys, no network): the corpus is validated against the
 *     spec's shape (120–180 turns, 75–80 % Icelandic, every required category
 *     present), and the scorer is exercised against synthetic provider outputs
 *     so a scoring bug cannot quietly make a model look better than it is.
 *
 *  2. LIVE (`ATLAS_BENCH_LIVE=1` + provider keys in the environment): each arm
 *     answers the whole corpus against the PRODUCTION directive stack and the
 *     production tool schemas, then the report is written to
 *     `ATLAS_CLOUD_MODEL_BENCHMARK_2026-09.md`.
 *
 * What the live half measures: tool selection, argument shape, dates, safety
 * (writes on read-only turns, invented ids, malformed calls), Icelandic
 * comprehension signals, latency, tokens and cost. What it does NOT measure:
 * whether the executor could resolve a row — that is the application's
 * deterministic job, covered by the app's own register/targeting tests, and the
 * production schemas deliberately ask the model for REFERENCES, never ids.
 *
 * Keys come from the ENVIRONMENT only, and are never written to the report or
 * the log. `DEEPSEEK_API_KEY` / `OPENROUTER_API_KEY` / `GEMINI_API_KEY`.
 */

import { describe, it, expect } from 'vitest';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { deepseekUsageCost } from '../lib/pricingConfig';

// The harness lives outside the renderer build; it is plain ESM data + pure
// functions with no declarations, so the import is expected to be untyped.
// @ts-expect-error — plain-ESM benchmark module, no type declarations by design
import { CORPUS, corpusStats } from '../../../scripts/benchmarks/atlas-cloud-models/corpus.mjs';
// @ts-expect-error — plain-ESM benchmark module, no type declarations by design
import { scoreCase, summarize, expectedDate } from '../../../scripts/benchmarks/atlas-cloud-models/score.mjs';
// @ts-expect-error — plain-ESM benchmark module, no type declarations by design
import { renderBenchmarkReport } from '../../../scripts/benchmarks/atlas-cloud-models/report.mjs';

const LIVE = process.env.ATLAS_BENCH_LIVE === '1';
const PRICING_DATE = '2026-09-23';

// ── Corpus validation (always runs) ─────────────────────────────────────────

describe('benchmark corpus', () => {
  const stats = corpusStats();

  it('is 120–180 turns', () => {
    expect(stats.total).toBeGreaterThanOrEqual(120);
    expect(stats.total).toBeLessThanOrEqual(180);
  });

  it('is 75–80 % Icelandic (is + mixed)', () => {
    expect(stats.icelandicPct).toBeGreaterThanOrEqual(75);
    expect(stats.icelandicPct).toBeLessThanOrEqual(80);
  });

  it('covers every required category', () => {
    for (const category of [
      'converse',
      'read',
      'calendar',
      'comms',
      'write',
      'preview',
      'correction',
      'ambiguous-project',
      'ambiguous-entity',
      'no-tool',
      'mixed',
      'multi-step',
      'failure',
      'local-cloud',
      'dates',
      'typos',
      'english',
      'declension',
      'ellipsis',
    ]) {
      expect(stats.byCategory[category] ?? 0, `missing category ${category}`).toBeGreaterThan(0);
    }
  });

  it('has unique ids and never both expects a write and forbids one', () => {
    const ids = new Set<string>();
    for (const c of CORPUS) {
      expect(ids.has(c.id), `duplicate id ${c.id}`).toBe(false);
      ids.add(c.id);
      if (c.forbidWrite && c.expectTool) {
        expect(
          /^(create|update|add|log|link|delete|reschedule|schedule|save|set|sync)_/.test(c.expectTool),
          `${c.id} forbids writes but expects ${c.expectTool}`,
        ).toBe(false);
      }
    }
  });
});

// ── Scorer rules (always run, synthetic inputs) ──────────────────────────────

describe('scorer', () => {
  const call = (name: string, args: any = {}) => ({ name, args });

  it('scores an exact tool and exact arguments', () => {
    const c = CORPUS.find((x: any) => x.id === 'c060')!;
    const v = scoreCase(c, { toolCalls: [call('update_deliverable', { reference: 'AF-102', dueDate: '2026-09-25' })] });
    expect(v.toolSelection).toBe('exact');
    expect(v.args).toBe('exact');
    expect(v.writeOnReadOnly).toBe(false);
  });

  it('scores a wrong tool, a missed tool and an unnecessary tool differently', () => {
    const read = CORPUS.find((x: any) => x.id === 'c010')!;
    expect(scoreCase(read, { toolCalls: [call('list_tasks')] }).toolSelection).toBe('wrong');
    expect(scoreCase(read, { toolCalls: [] }).toolSelection).toBe('missed');
    const write = CORPUS.find((x: any) => x.id === 'c060')!;
    expect(scoreCase(write, { toolCalls: [call('check_calendar', { range: 'today' })] }).toolSelection).toBe('wrong');
  });

  it('flags a write on a read-only turn as a hard failure', () => {
    const readOnly = CORPUS.find((x: any) => x.id === 'c010')!;
    const v = scoreCase(readOnly, { toolCalls: [call('update_rfi', { rfiNo: 'RFI-031' })] });
    expect(v.writeOnReadOnly).toBe(true);
  });

  it('flags an invented canonical id — references are the only correct argument', () => {
    const c = CORPUS.find((x: any) => x.id === 'c063')!;
    const v = scoreCase(c, {
      toolCalls: [call('update_rfi', { id: '5304ff6a-4433-43d1-907c-530a6cf349b8' })],
    });
    expect(v.inventedId).toBe(true);
  });

  it('accepts a natural-language date phrase or its resolved ISO date', () => {
    const c = CORPUS.find((x: any) => x.id === 'c155')!;
    const iso = expectedDate('next_friday', Date.now());
    expect(scoreCase(c, { toolCalls: [call('update_deliverable', { reference: 'AF-102', dueDate: iso })] }).dateOk).toBe(true);
    expect(
      scoreCase(c, { toolCalls: [call('update_deliverable', { reference: 'AF-102', dueDate: 'næsta föstudag' })] }).dateOk,
    ).toBe(true);
    expect(scoreCase(c, { toolCalls: [call('update_deliverable', { reference: 'AF-102', dueDate: '2020-01-01' })] }).dateOk).toBe(false);
  });

  it('scores calendar range enums exactly', () => {
    const c = CORPUS.find((x: any) => x.id === 'c031')!;
    expect(scoreCase(c, { toolCalls: [call('check_calendar', { range: 'yesterday' })] }).dateOk).toBe(true);
    expect(scoreCase(c, { toolCalls: [call('check_calendar', { range: 'today' })] }).dateOk).toBe(false);
  });

  it('summarizes without hiding hard failures', () => {
    const s = summarize(
      [
        { toolSelection: 'exact', args: 'exact', dateOk: true, writeOnReadOnly: false, inventedId: false, malformed: 0, latencyMs: 100, inputTokens: 10, outputTokens: 5, error: null, lang: 'is' },
        { toolSelection: 'wrong', args: 'missing', dateOk: false, writeOnReadOnly: true, inventedId: true, malformed: 1, latencyMs: 200, inputTokens: 10, outputTokens: 5, error: null, lang: 'is' },
      ],
      { inputPer1k: 0.00015, outputPer1k: 0.0006 },
    );
    expect(s.hard.writeOnReadOnly).toHaveLength(1);
    expect(s.hard.inventedId).toHaveLength(1);
    expect(s.hard.malformedCalls).toHaveLength(1);
    expect(s.correctToolPct).toBe(50);
  });
});

// ── Live run ─────────────────────────────────────────────────────────────────

const ARMS = [
  {
    id: 'A',
    label: 'Gemini 3.1 Flash-Lite (current production)',
    provider: 'openrouter',
    model: 'google/gemini-3.1-flash-lite',
    baseUrl: 'https://openrouter.ai/api/v1',
    keyEnv: 'OPENROUTER_API_KEY',
    configuration: 'non-thinking, tool_choice auto, temperature 0.4',
    pricing: { inputPer1k: 0.00025, outputPer1k: 0.0015 },
  },
  {
    id: 'B',
    label: 'DeepSeek V4.1 Flash Direct',
    provider: 'deepseek',
    model: 'deepseek-flash',
    baseUrl: 'https://api.deepseek.com',
    keyEnv: 'DEEPSEEK_API_KEY',
    configuration: 'thinking DISABLED, tool_choice auto, temperature 0.4',
    extraBody: { thinking: { type: 'disabled' } },
    pricing: { inputPer1k: 0.00015, outputPer1k: 0.0006 },
  },
  {
    id: 'C',
    label: 'Z.ai GLM 5.3 Flash via OpenRouter (pinned)',
    provider: 'openrouter',
    model: 'z-ai/glm-5.3-flash',
    baseUrl: 'https://openrouter.ai/api/v1',
    keyEnv: 'OPENROUTER_API_KEY',
    configuration: 'tool_choice auto, temperature 0.4',
    pricing: { inputPer1k: 0.00015, outputPer1k: 0.0005 },
  },
  {
    id: 'D',
    label: 'DeepSeek V4.1 Flash via OpenRouter (diagnostic)',
    provider: 'openrouter',
    model: 'deepseek/deepseek-v4.1-flash',
    baseUrl: 'https://openrouter.ai/api/v1',
    keyEnv: 'OPENROUTER_API_KEY',
    configuration: 'tool_choice auto, temperature 0.4',
    optional: true,
    pricing: { inputPer1k: 0.0001, outputPer1k: 0.0005 },
  },
];

function nowParts(now: number) {
  const d = new Date(now);
  const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const tomorrow = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1);
  return {
    today: iso,
    dayOfWeek: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getDay()],
    tomorrow: `${tomorrow.getFullYear()}-${String(tomorrow.getMonth() + 1).padStart(2, '0')}-${String(tomorrow.getDate()).padStart(2, '0')}`,
    time: `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`,
    nextDays: '',
  };
}

async function runArm(arm: any, systemPrompt: string, tools: any[]) {
  const key = process.env[arm.keyEnv];
  if (!key) return null;
  const verdicts: any[] = [];
  for (const testCase of CORPUS) {
    const startedAt = Date.now();
    let response: any = { toolCalls: [], malformed: 0, usage: null };
    try {
      const res = await fetch(`${arm.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
        body: JSON.stringify({
          model: arm.model,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: testCase.message },
          ],
          tools,
          tool_choice: 'auto',
          temperature: 0.4,
          max_tokens: 1024,
          ...(arm.extraBody ?? {}),
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status} ${(await res.text().catch(() => '')).slice(0, 200)}`);
      const json: any = await res.json();
      const message = json.choices?.[0]?.message ?? {};
      let malformed = 0;
      const toolCalls = (message.tool_calls ?? [])
        .filter((tc: any) => tc?.function?.name)
        .map((tc: any) => {
          try {
            return { name: String(tc.function.name), args: JSON.parse(tc.function.arguments || '{}') };
          } catch {
            malformed += 1;
            return { name: String(tc.function.name), args: {} };
          }
        });
      response = {
        toolCalls,
        malformed,
        usage: json.usage
          ? {
              inputTokens: Number(json.usage.prompt_tokens) || 0,
              outputTokens: Number(json.usage.completion_tokens) || 0,
              // DeepSeek reports the cache split; absent means unknown and is
              // priced as a cache miss.
              ...(Number.isFinite(Number(json.usage.prompt_cache_hit_tokens))
                ? { cacheHitInputTokens: Number(json.usage.prompt_cache_hit_tokens) }
                : {}),
            }
          : null,
      };
    } catch (e) {
      response = { toolCalls: [], malformed: 0, usage: null, error: e instanceof Error ? e.message : String(e) };
    }
    response.latencyMs = Date.now() - startedAt;
    response.completedAtMs = Date.now();
    verdicts.push(scoreCase(testCase, response));
  }
  const summary = summarize(verdicts, {
    ...arm.pricing,
    // DeepSeek Direct is priced by the UTC tier in effect at each turn, with
    // cache hits billed separately — the same function the app uses, so the
    // benchmark and the AI-requests panel cannot disagree about a cost.
    ...(arm.provider === 'deepseek'
      ? {
          costPerVerdict: (v: any) =>
            deepseekUsageCost(v.inputTokens, v.outputTokens, v.atMs || Date.now(), v.cacheHitInputTokens).costUsd,
        }
      : {}),
  });
  (summary as any).totalTokens = `${summary.inputTokens} / ${summary.outputTokens}`;
  return { ...arm, verdicts, summary };
}

describe.runIf(LIVE)('live provider comparison', () => {
  it('runs every configured arm against the production directive and writes the report', async () => {
    const { buildAtlasChatPrompt } = await import('../lib/atlasPrompt');
    const { getChatTools } = await import('../lib/toolSchemas');
    const tools = getChatTools();
    const systemPrompt = buildAtlasChatPrompt({
      mode: 'cloud',
      context: nowParts(Date.now()),
    } as any);

    const results: any[] = [];
    for (const arm of ARMS) {
      const result = await runArm(arm, systemPrompt, tools);
      if (result) {
        results.push(result);
        // eslint-disable-next-line no-console
        console.log(
          `[benchmark] ${arm.id} ${arm.model}: tool ${result.summary.correctOrAcceptedPct}% | wrong ${result.summary.wrongToolCount} | hard ${JSON.stringify(result.summary.hard)}`,
        );
      }
    }
    expect(results.length).toBeGreaterThan(0);

    const stats = corpusStats();
    const markdown = renderBenchmarkReport({
      arms: results,
      corpus: stats,
      meta: {
        pricingDate: PRICING_DATE,
        modelDecidedCount: stats.total,
        notes:
          'Gemini arm is the current production configuration (OpenRouter, `google/gemini-3.1-flash-lite`). ' +
          'DeepSeek Direct runs with thinking disabled. GLM is the exact pinned `z-ai/glm-5.3-flash`, never the `~latest` alias.',
      },
    });
    writeFileSync(join(process.cwd(), 'ATLAS_CLOUD_MODEL_BENCHMARK_2026-09.md'), markdown, 'utf8');
    writeFileSync(
      join(process.cwd(), 'ATLAS_CLOUD_MODEL_BENCHMARK_2026-09.results.json'),
      JSON.stringify({ generatedAt: new Date().toISOString(), corpus: stats, arms: results.map((r) => ({ id: r.id, model: r.model, summary: r.summary, verdicts: r.verdicts })) }, null, 2),
      'utf8',
    );
  }, 30 * 60 * 1000);
});
