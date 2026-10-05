/**
 * Phase 3A — one data-root resolver, and nothing bypasses it.
 *
 * Every mutable, app-owned path must derive from `paths::resolve_data_dir`, so
 * `GUNNARS_DATA_DIR` / `GUNNARS_DB_PATH` isolate the WHOLE root — database,
 * library, photos, caches, backups, the WebView2 profile — not just the DB file.
 * A raw `app_data_dir()` that is not routed through the resolver is exactly how
 * a test launch touches production state.
 *
 * This is a source guard on purpose: a Rust unit test cannot see a bypass in a
 * different module. It fails on any `.app_data_dir()` whose result is not handed
 * to `resolve_data_dir` nearby.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(process.cwd(), 'src-tauri', 'src');

function rustFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) out.push(...rustFiles(full));
    else if (entry.endsWith('.rs')) out.push(full);
  }
  return out;
}

describe('one data-root resolver', () => {
  it('paths.rs owns the resolver', () => {
    const src = readFileSync(join(ROOT, 'paths.rs'), 'utf8');
    expect(src).toContain('pub fn resolve_data_dir');
    expect(src).toContain('pub fn resolve_db_path');
    expect(src).toContain('GUNNARS_DATA_DIR');
  });

  it('every app_data_dir() call is routed through the resolver', () => {
    const offenders: string[] = [];
    for (const file of rustFiles(ROOT)) {
      // paths.rs is the resolver itself; it takes the tauri dir as an argument.
      if (file.endsWith('paths.rs')) continue;
      const lines = readFileSync(file, 'utf8').split(/\r?\n/);
      lines.forEach((line, i) => {
        if (!/\.app_data_dir\(\)/.test(line)) return;
        // Look at this line and the next 8 (the resolver may be on a later
        // line of the same chained expression or the match arm just below).
        const window = lines.slice(i, i + 9).join('\n');
        if (!/resolve_data_dir/.test(window)) {
          offenders.push(`${file.replace(process.cwd(), '')}:${i + 1} — ${line.trim()}`);
        }
      });
    }
    expect(offenders, `app_data_dir() bypasses the resolver:\n${offenders.join('\n')}`).toEqual([]);
  });

  it('the Renderer indicator command exists and is registered', () => {
    const main = readFileSync(join(ROOT, 'main.rs'), 'utf8');
    expect(main).toContain('mod paths;');
    expect(main).toContain('commands::data_root_status');
    const system = readFileSync(join(ROOT, 'commands', 'system.rs'), 'utf8');
    expect(system).toContain('pub fn data_root_status');
  });
});
