/**
 * Needle 3 Atlas benchmark — the Qwen3.5-4B baseline.
 *
 * This drives the SAME bounded tool families against the SAME corpus, through
 * the REAL production pieces:
 *
 *   · `renderToolCatalog('local', subset)` — the catalogue the local prompt builds
 *   · the real local action-block contract (`surface_local.md`)
 *   · `agentController`'s real `parseToolCalls` (the production parser)
 *   · llama-server on 127.0.0.1:8080 with the production launch flags
 *
 * It does NOT re-implement Atlas's local path and does not touch the database:
 * a request goes out, a proposal comes back, nothing is executed.
 *
 * Usage:
 *   node scripts/needle/run-ts.mjs scripts/needle/qwen_run.ts \
 *     --out scripts/needle/results/qwen-4b.jsonl [--ids ...] [--with-descriptions]
 */

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { renderToolCatalog } from '../../src/renderer/lib/toolCatalog';
import { agentController } from '../../src/renderer/lib/agentController';

function argv(name: string, fallback?: string): string | undefined {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
}

const CASES = argv('--cases', 'scripts/needle/corpus/cases.json')!;
const TOOLSETS = argv('--toolsets', 'scripts/needle/corpus/toolsets.json')!;
const OUT = argv('--out', 'scripts/needle/results/qwen-4b.jsonl')!;
const LIMIT = Number(argv('--limit', '0')) || 0;
const IDS = argv('--ids');
const WITH_DESCRIPTIONS = process.argv.includes('--with-descriptions');
const BASE_URL = argv('--url', 'http://127.0.0.1:8080')!;
const MAX_TOKENS = Number(argv('--max-tokens', '350')) || 350;
/** The production tool-work temperature (MODELS.TOOLS.temperature). */
const TEMPERATURE = Number(argv('--temperature', '0.2')) || 0.2;

const corpus = JSON.parse(readFileSync(CASES, 'utf8'));
const toolsets: Record<string, { name: string; tools: any[] }> = Object.fromEntries(
  (JSON.parse(readFileSync(TOOLSETS, 'utf8')) as any[]).map((t) => [t.name, t]),
);

/** The production parser, reached through the real controller instance. */
const parseToolCalls = (agentController as any).parseToolCalls.bind(agentController) as (
  content: string,
) => Array<{ name: string; arguments: Record<string, unknown> }>;

function toolName(entry: any): string {
  return (entry.function ?? entry).name;
}

/** The local surface contract, verbatim in spirit: action blocks only. */
const LOCAL_SURFACE = [
  'You are running on a small local model on CPU. Be economical: short replies, no restating the question.',
  'Every create, update or delete is dispatched with an action block — the only way you act. Do not emit a function call or tool call of any kind.',
  'One block per record. Then one confirmation sentence.',
  '',
  '```action',
  '{"tool":"<tool_name>","args":{...}}',
  '```',
].join('\n');

function systemPrompt(caseData: any, toolset: { tools: any[] }): string {
  const names = toolset.tools.map(toolName);
  const catalog = renderToolCatalog(WITH_DESCRIPTIONS ? 'cloud' : 'local', new Set(names));
  const facts: string[] = [`Today is ${corpus.today} (${corpus.weekday}).`, 'Language: Icelandic and English.'];
  const note = caseData.context?.note;
  if (note) facts.push(note);
  const candidates = caseData.context?.candidates;
  if (candidates?.length) {
    facts.push(
      'Known rows: ' + candidates.map((c: any) => `${c.id} = ${c.label}`).join('; '),
    );
  }
  return [LOCAL_SURFACE, '', facts.join('\n'), '', '# Tools', '', catalog, '', '/no_think'].join('\n');
}

interface ServerResult {
  text: string;
  promptTokens: number;
  completionTokens: number;
  prefillMs: number;
  decodeMs: number;
  totalMs: number;
}

async function askServer(system: string, query: string): Promise<ServerResult> {
  const started = Date.now();
  const response = await fetch(`${BASE_URL}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: 'qwen3.5:4b',
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: query },
      ],
      temperature: TEMPERATURE,
      max_tokens: MAX_TOKENS,
      stream: false,
    }),
  });
  const text = await response.text();
  const totalMs = Date.now() - started;
  let parsed: any = null;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = null;
  }
  const timings = parsed?.timings ?? {};
  return {
    text: String(parsed?.choices?.[0]?.message?.content ?? parsed?.content ?? ''),
    promptTokens: Number(parsed?.usage?.prompt_tokens) || 0,
    completionTokens: Number(parsed?.usage?.completion_tokens) || 0,
    prefillMs: Number(timings?.prompt_ms) || 0,
    decodeMs: Number(timings?.predicted_ms) || 0,
    totalMs,
  };
}

async function main(): Promise<void> {
  let cases = corpus.cases as any[];
  if (IDS) {
    const wanted = new Set(IDS.split(','));
    cases = cases.filter((c) => wanted.has(c.id));
  }
  if (LIMIT) cases = cases.slice(0, LIMIT);

  mkdirSync(dirname(OUT), { recursive: true });
  const lines: string[] = [];
  const startedAll = Date.now();
  let index = 0;
  for (const caseData of cases) {
    index += 1;
    const t0 = Date.now();
    console.error(`[t+${Date.now() - startedAll}ms] build prompt ${caseData.id}`);
    const toolset = toolsets[caseData.toolset];
    const system = systemPrompt(caseData, toolset);
    let result: ServerResult;
    let error: string | null = null;
    try {
      result = await askServer(system, caseData.query);
    } catch (e) {
      error = String(e);
      result = { text: '', promptTokens: 0, completionTokens: 0, prefillMs: 0, decodeMs: 0, totalMs: 0 };
    }
    console.error(`[t+${Date.now() - startedAll}ms] got reply ${caseData.id} (${result.totalMs}ms in request)`);
    const calls = error ? [] : parseToolCalls(result.text);
    console.error(`[t+${Date.now() - startedAll}ms] parsed ${caseData.id}`);
    lines.push(
      JSON.stringify({
        caseId: caseData.id,
        category: caseData.category,
        language: caseData.language,
        toolset: caseData.toolset,
        query: caseData.query,
        expected: caseData.expect,
        note: caseData.note,
        reply: {
          function_calls: calls.map((c: any) => ({ name: c.name ?? c.tool ?? '', arguments: c.args ?? c.arguments ?? {} })),
          raw: result.text,
          confidence: null,
        },
        latencyMs: result.totalMs,
        timings: {
          promptTokens: result.promptTokens,
          completionTokens: result.completionTokens,
          prefillMs: result.prefillMs,
          decodeMs: result.decodeMs,
        },
        error,
        model: { generation: 'qwen3.5:4b', catalogue: WITH_DESCRIPTIONS ? 'cloud' : 'local' },
      }),
    );
    const names = calls.map((c) => c.name).join(',') || '-';
    process.stdout.write(
      `[${index}/${cases.length}] ${caseData.id} ${names} ${result.totalMs}ms (prefill ${result.prefillMs}ms)\n`,
    );
  }
  writeFileSync(OUT, lines.join('\n') + '\n');
  console.log(`wrote ${OUT}`);
}

void main();
