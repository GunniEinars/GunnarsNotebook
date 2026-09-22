/**
 * Re-parse stored raw model output with the production parser.
 *
 * The first Qwen run recorded `reply.raw` (the verbatim model text) but mapped
 * the parser's result with the wrong field names — the real `ToolCall` shape is
 * `{ id, tool|name, args }`, not `{ name, arguments }`. Rather than spend
 * another 34 minutes of CPU re-asking the model, this re-runs the REAL parser
 * over the SAME text and rewrites the calls. The model output is untouched.
 *
 * Usage: node scripts/needle/run-ts.mjs scripts/needle/reparse.ts --in <results.jsonl> --out <fixed.jsonl>
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { agentController } from '../../src/renderer/lib/agentController';

const argOf = (name: string, fallback: string): string => {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
};

const INPUT = argOf('--in', 'scripts/needle/results/qwen-4b.jsonl');
const OUTPUT = argOf('--out', INPUT.replace(/\.jsonl$/, '.parsed.jsonl'));

const parseToolCalls = (agentController as any).parseToolCalls.bind(agentController) as (
  content: string,
) => Array<{ name?: string; tool?: string; args?: Record<string, unknown>; arguments?: Record<string, unknown> }>;

const rows = readFileSync(INPUT, 'utf8')
  .split('\n')
  .filter(Boolean)
  .map((line) => JSON.parse(line));

let changed = 0;
for (const row of rows) {
  const raw = String(row.reply?.raw ?? '');
  const calls = raw ? parseToolCalls(raw) : [];
  const before = JSON.stringify(row.reply?.function_calls ?? []);
  const after = JSON.stringify(calls.map((c) => ({ name: c.name ?? c.tool ?? '', arguments: c.args ?? c.arguments ?? {} })));
  if (before !== after) changed += 1;
  row.reply = { ...row.reply, function_calls: JSON.parse(after) };
}

writeFileSync(OUTPUT, rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
console.log(`re-parsed ${rows.length} rows, ${changed} changed -> ${OUTPUT}`);
process.exit(0);
