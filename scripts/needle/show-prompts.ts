/**
 * Print exactly what each model is shown, so the report's fairness claims are
 * verifiable rather than asserted.
 *
 * Usage: node scripts/needle/run-ts.mjs scripts/needle/show-prompts.ts
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToolCatalog } from '../../src/renderer/lib/toolCatalog';

const DIR = join(process.cwd(), 'scripts', 'needle', 'corpus');
const toolsets: Array<{ name: string; tools: any[] }> = JSON.parse(readFileSync(join(DIR, 'toolsets.json'), 'utf8'));
const shortToolsets: Array<{ name: string; tools: any[] }> = JSON.parse(readFileSync(join(DIR, 'toolsets-short.json'), 'utf8'));

const rfi = toolsets.find((t) => t.name === 'rfi')!;
const names = rfi.tools.map((t: any) => (t.function ?? t).name);

console.log('=== Qwen local catalogue rendering (signatures only, production local surface) ===');
console.log(renderToolCatalog('local', new Set(names)));
console.log();
console.log('=== Qwen cloud-style rendering (descriptions included) — the --with-descriptions variant ===');
console.log(renderToolCatalog('cloud', new Set(names)).slice(0, 1200));
console.log();
console.log('=== Needle gets the real JSON schemas: ===');
console.log(JSON.stringify(rfi.tools.find((t: any) => (t.function ?? t).name === 'update_rfi'), null, 1).slice(0, 900));
console.log();
console.log('=== short-description variant (same names/enums/required) ===');
const shortRfi = shortToolsets.find((t) => t.name === 'rfi')!;
console.log(JSON.stringify(shortRfi.tools.find((t: any) => (t.function ?? t).name === 'update_rfi'), null, 1).slice(0, 700));
