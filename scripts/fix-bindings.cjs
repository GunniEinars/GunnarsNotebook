#!/usr/bin/env node
/**
 * Post-process ts-rs generated bindings (src/renderer/lib/bindings/*.ts).
 *
 * 1. bigint -> number: ts-rs maps Rust i64/u64 to `bigint`, but Tauri serialises
 *    them to JSON numbers and the whole frontend treats timestamps/counts as
 *    `number`. Every i64/u64 in this app is a ms-timestamp or a small count, all
 *    well under 2^53, so `number` is safe and correct.
 * 2. Generate a barrel `index.ts` re-exporting every binding for clean imports.
 *
 * Run via `npm run gen:bindings` (after `cargo test export_bindings`).
 */
const fs = require('fs');
const path = require('path');

const DIR = path.join(__dirname, '..', 'src', 'renderer', 'lib', 'bindings');

// ts-rs writes the serde_json `JsonValue` helper to src-tauri/bindings/ (library
// default location). We inline JsonValue as `unknown` below, so this stray dir is
// noise in the Rust tree — remove it each run to keep gen:bindings self-contained.
fs.rmSync(path.join(__dirname, '..', 'src-tauri', 'bindings'), { recursive: true, force: true });

if (!fs.existsSync(DIR)) {
  console.error('[fix-bindings] bindings dir not found:', DIR);
  process.exit(0);
}

const files = fs.readdirSync(DIR).filter((f) => f.endsWith('.ts') && f !== 'index.ts');
let patched = 0;
for (const f of files) {
  const p = path.join(DIR, f);
  const before = fs.readFileSync(p, 'utf8');
  let after = before
    // ts-rs maps i64/u64 -> bigint; Tauri sends JSON numbers and the app uses `number`.
    .replace(/\bbigint\b/g, 'number')
    // ts-rs emits serde_json::Value as an external `JsonValue` import into src-tauri/.
    // Drop that import and inline it as `unknown`; frontend derives override the JSON
    // fields they actually read (e.g. metadata -> Record<string, any>).
    .replace(/^\s*import type \{ JsonValue \} from "[^"]*";\s*$/gm, '')
    .replace(/\bJsonValue\b/g, 'unknown')
    // collapse any leading blank line left by the removed import
    .replace(/^(\/\/[^\n]*\n)\n+/, '$1\n');
  if (after !== before) {
    fs.writeFileSync(p, after, 'utf8');
    patched++;
  }
}

// Barrel index for ergonomic imports: `import type { Rfi } from '../lib/bindings'`
const exportLines = files
  .map((f) => f.replace(/\.ts$/, ''))
  .sort()
  .map((name) => `export type { ${name} } from './${name}';`)
  .join('\n');
fs.writeFileSync(
  path.join(DIR, 'index.ts'),
  '// Auto-generated barrel for ts-rs bindings. Do not edit.\n' + exportLines + '\n',
  'utf8'
);

console.log(`[fix-bindings] ${files.length} binding(s), ${patched} bigint->number patched, index.ts written.`);
