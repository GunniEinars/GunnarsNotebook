/**
 * A build that FAILED must not report success.
 *
 * Found by the independent 3.76 review, and measured rather than reasoned:
 *
 *     powershell -NoProfile -ExecutionPolicy Bypass -File <script>.ps1
 *
 * returns **0** when the script's final statement is a native command that
 * exited non-zero. Reproduced with a two-line script whose last statement
 * returned 7: the script saw `$LASTEXITCODE = 7` internally and the PROCESS exit
 * code was 0.
 *
 * `build.ps1` ended exactly that way — `npx --no-install tauri build …` as its
 * last statement, no `exit`, nothing after it — and `npm run build:tauri` is
 * `powershell -ExecutionPolicy Bypass -File ./build.ps1`. So a failed release
 * build reported SUCCESS to every caller: npm, CI, an agent, a scheduled task.
 * CLAUDE.md mandates building through this script, which means the one documented
 * build path was the one that could not tell you it had failed — and a stale
 * binary from a previous build sits there looking like the new one. That is the
 * `backup_enabled` failure class (the app reporting work it did not do) applied
 * to the build itself.
 *
 * The rule this guard enforces is the general one, not the one file: a
 * PowerShell entry script invoked with `-File` from `package.json` must END on an
 * `exit`, never on a bare native command, and must propagate `$LASTEXITCODE`.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'fs';
import { join } from 'path';

const ROOT = process.cwd();

/** Every `-File <script>.ps1` an npm script invokes. */
function powershellEntryScripts(): Array<{ script: string; file: string }> {
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
  const out: Array<{ script: string; file: string }> = [];
  for (const [name, raw] of Object.entries<string>(pkg.scripts ?? {})) {
    for (const m of String(raw).matchAll(/-File\s+\.?[\\/]?([\w./\\-]+\.ps1)/gi)) {
      out.push({ script: name, file: m[1].replace(/^\.[\\/]/, '') });
    }
  }
  return out;
}

/** Executable lines only — comments and blanks say nothing about the exit code. */
function executableLines(source: string): string[] {
  return source
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith('#'));
}

describe('a PowerShell entry script cannot report success for a failed step', () => {
  const entries = powershellEntryScripts();

  it('the npm scripts that invoke a .ps1 with -File are discovered', () => {
    // If this is ever empty the rule below would pass vacuously.
    expect(entries.length).toBeGreaterThan(0);
    expect(entries.some((e) => e.file === 'build.ps1')).toBe(true);
  });

  it.each(entries)('$file (npm run $script) propagates a failed step', ({ file }) => {
    const path = join(ROOT, file);
    expect(existsSync(path), `${file} is referenced by package.json but missing`).toBe(true);
    const source = readFileSync(path, 'utf8');
    const lines = executableLines(source);
    const last = lines[lines.length - 1] ?? '';

    // 1. The script must not END on a bare native command: that is the exact
    //    shape `-File` reports as success.
    expect(
      /^exit\b/i.test(last),
      `${file} ends on "${last}" — a script invoked with -File must end on an exit ` +
        'statement, or a failed final command is reported as success (measured)'
    ).toBe(true);

    // 2. The exit code must be the STEP's, not a constant: `exit 0` at the end
    //    would hard-code success just as effectively.
    expect(
      /exit\s+\$LASTEXITCODE/i.test(source),
      `${file} must propagate $LASTEXITCODE so the caller sees the real exit code`
    ).toBe(true);

    // 3. A never-run native command leaves $LASTEXITCODE unset; that must not
    //    read as success either.
    expect(
      /\$null\s+-eq\s+\$LASTEXITCODE|\$LASTEXITCODE\s+-eq\s+\$null/i.test(source),
      `${file} must treat an unset $LASTEXITCODE (the command never ran) as a failure`
    ).toBe(true);
  });
});
