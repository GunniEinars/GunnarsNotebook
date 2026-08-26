/**
 * No function may call itself with no way out.
 *
 * Twice now, a mechanical sweep rewrote the BODY of a local helper into a call
 * to the shared helper of the SAME NAME:
 *
 *     function formatDate(ms: number): string {
 *       return formatDate(ms);      // ← stack overflow on first render
 *     }
 *
 * The first time it was `DeliverablesTracker`. I checked for it, fixed it, then
 * ran a second sweep and shipped the same bug in `MemoryVault` and `CatchUp` —
 * where it took the whole page down with "Maximum call stack size exceeded".
 *
 * `tsc` cannot see it (the types are perfect), eslint's `no-unused-vars` cannot
 * see it, and no unit test covered those components. So the check has to exist
 * on its own. It is deliberately shallow: a single-statement function whose only
 * act is to call itself is never intentional.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';

const RENDERER = join(process.cwd(), 'src', 'renderer');

function sourceFiles(dir: string, acc: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'tests' || entry.name === 'bindings') continue;
      sourceFiles(full, acc);
    } else if (/\.tsx?$/.test(entry.name)) {
      acc.push(full);
    }
  }
  return acc;
}

/**
 * Matches a declaration whose entire body is `return <sameName>(...)`, in both
 * shapes the sweeps produced:
 *   function f(...) { return f(...); }
 *   const f = (...) => f(...);
 */
const DIRECT_RECURSION = [
  /function\s+([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*(?::[^{]+)?\{\s*return\s+\1\s*\(/g,
  /const\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*\([^)]*\)\s*(?::[^=]+)?=>\s*\1\s*\(/g,
  /const\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*\([^)]*\)\s*(?::[^=]+)?=>\s*\{\s*return\s+\1\s*\(/g,
];

describe('no function is unconditionally recursive', () => {
  it('finds no helper whose only statement is a call to itself', () => {
    const offenders: string[] = [];

    for (const file of sourceFiles(RENDERER)) {
      let src: string;
      try {
        src = readFileSync(file, 'utf8');
      } catch {
        continue; // vanished mid-scan; not this test's business
      }
      const rel = relative(RENDERER, file).replace(/[\\/]+/g, '/');
      for (const pattern of DIRECT_RECURSION) {
        for (const m of src.matchAll(pattern)) {
          offenders.push(`${rel}: ${m[1]}() returns ${m[1]}()`);
        }
      }
    }

    expect(
      offenders,
      `these call themselves forever — the page dies with "Maximum call stack size exceeded":\n${offenders.join('\n')}`
    ).toEqual([]);
  });

  /**
   * The root cause was a local copy shadowing the shared helper. Importing the
   * real one and ALSO declaring it is the state that produced the crash, and
   * TypeScript only catches it when both are in scope at the same time.
   */
  it('never both imports and re-declares a date helper', () => {
    const HELPERS = ['formatDate', 'formatDateTime', 'formatDateShort', 'formatTime'];
    const offenders: string[] = [];

    for (const file of sourceFiles(RENDERER)) {
      let src: string;
      try {
        src = readFileSync(file, 'utf8');
      } catch {
        continue;
      }
      const rel = relative(RENDERER, file).replace(/[\\/]+/g, '/');
      if (rel === 'lib/dateFormat.ts') continue;

      const imported = src.match(/import\s*\{([^}]*)\}\s*from\s*'[^']*dateFormat';/);
      if (!imported) continue;
      const names = imported[1].split(',').map((s) => s.trim());

      for (const h of HELPERS) {
        if (!names.includes(h)) continue;
        const declares = new RegExp(`(?:function\\s+${h}\\s*\\(|const\\s+${h}\\s*[:=])`).test(src);
        if (declares) offenders.push(`${rel}: imports ${h} and declares its own`);
      }
    }

    expect(offenders, offenders.join('\n')).toEqual([]);
  });
});
