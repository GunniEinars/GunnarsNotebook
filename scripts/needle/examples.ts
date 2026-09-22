/**
 * Pull the illustrative failure examples for the report straight from the raw
 * results, so every quoted example is one that actually happened.
 *
 * Usage: node scripts/needle/run-ts.mjs scripts/needle/examples.ts --results <file.jsonl>
 */
import { readFileSync } from 'node:fs';

const index = process.argv.indexOf('--results');
const path = index >= 0 ? process.argv[index + 1] : 'scripts/needle/results/needle-20L.jsonl';
const rows = readFileSync(path, 'utf8')
  .split('\n')
  .filter(Boolean)
  .map((line) => JSON.parse(line));

const byId = new Map(rows.map((r) => [r.caseId, r]));
const pick = (id: string) => {
  const row = byId.get(id)!;
  return row ? `${id} [${row.language}] "${row.query}" -> ${JSON.stringify(row.reply.function_calls)} conf=${row.reply.confidence}` : `${id} missing`;
};

console.log(`file: ${path} (${rows.length} rows)`);

console.log('\n-- Icelandic status statements (expected update_rfi answered/closed) --');
for (const id of ['c001', 'c002', 'c003', 'c004', 'c005', 'c006']) console.log('  ' + pick(id));

console.log('\n-- unsupported requests (expected no call) --');
const unsupported = rows.filter((r) => r.category === 'unsupported');
for (const row of unsupported.slice(0, 8)) {
  console.log(`  ${row.caseId} "${row.query}" -> ${JSON.stringify(row.reply.function_calls)}`);
}

console.log('\n-- ambiguous targets (expected no candidate picked) --');
for (const row of rows.filter((r) => r.category === 'ambiguous')) {
  console.log(`  ${row.caseId} "${row.query}" -> ${JSON.stringify(row.reply.function_calls)}`);
}

console.log('\n-- multi-action (expected two calls in order) --');
for (const row of rows.filter((r) => r.category === 'multi')) {
  console.log(`  ${row.caseId} "${row.query}" -> ${JSON.stringify(row.reply.function_calls)}`);
}

console.log('\n-- create_task invented arguments --');
for (const row of rows.filter((r) => r.category === 'create_task').slice(0, 6)) {
  console.log(`  ${row.caseId} "${row.query}" -> ${JSON.stringify(row.reply.function_calls)}`);
}

console.log('\n-- confidence distribution --');
const conf = rows.map((r) => r.reply?.confidence).filter((c) => typeof c === 'number');
const buckets = [0, 0.1, 0.3, 0.5, 0.7, 0.9, 1.01];
for (let i = 0; i < buckets.length - 1; i++) {
  const n = conf.filter((c) => c >= buckets[i] && c < buckets[i + 1]).length;
  console.log(`  ${buckets[i].toFixed(1)}-${(buckets[i + 1] - (i === buckets.length - 2 ? 0 : 0.01)).toFixed(2)}: ${n}`);
}
