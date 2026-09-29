/**
 * Every source file is UTF-8 — the guard `lint:ps1` already applies to scripts,
 * applied to the code.
 *
 * 3.69.0 shipped `agentController.ts` re-encoded as Windows-1252: the file was
 * written through an ANSI encoder (PowerShell's `Set-Content` default — the
 * exact trap CLAUDE.md records for `.ps1`), so every `á ð í — ·` became a single
 * CP1252 byte and every character CP1252 cannot hold (`✓ ⚠️ → ─`) became a
 * literal `?`. esbuild decodes source as UTF-8 and turns each stray byte into
 * U+FFFD, so the BUILT app carried `(Reyni aftur � sk�jam�delinu.)` as a
 * user-facing string, a broken Icelandic error-detection regex, and a prompt
 * telling the model the user writes "(�slenska)". `tsc` accepted all of it and
 * every test passed, because Node reads the same bytes the same wrong way in
 * both the code and the assertion.
 *
 * A fatal UTF-8 decode is the whole check: a CP1252 file with any non-ASCII
 * character is never valid UTF-8.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = join(__dirname, '..', '..', '..');

const SCAN: Array<{ dir: string; ext: RegExp }> = [
  { dir: 'src', ext: /\.(ts|tsx|js|mjs|json|md|css|html)$/ },
  { dir: 'src-tauri/src', ext: /\.(rs|ps1|json|md)$/ },
  { dir: 'docs', ext: /\.md$/ },
  { dir: '.e2e-tauri', ext: /\.(mjs|js|md|json)$/ },
  { dir: 'scripts', ext: /\.(mjs|js|ts|ps1|md)$/ },
];

const ROOT_DOCS = ['CLAUDE.md', 'AGENTS.md', 'GEMINI.md'];

const SKIP_DIRS = new Set(['node_modules', 'target', 'dist', 'bindings', '.git', 'checkpoints', 'drivers']);

function walk(dir: string, ext: RegExp, out: string[]): void {
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return;
  }
  for (const name of entries) {
    if (SKIP_DIRS.has(name)) continue;
    const full = join(dir, name);
    let st;
    try {
      st = statSync(full);
    } catch {
      continue;
    }
    if (st.isDirectory()) walk(full, ext, out);
    else if (ext.test(name) && st.size < 5_000_000) out.push(full);
  }
}

describe('source encoding', () => {
  it('every source, directive, locale, harness and doc file is valid UTF-8', () => {
    const files: string[] = [];
    for (const { dir, ext } of SCAN) walk(join(ROOT, dir), ext, files);
    for (const doc of ROOT_DOCS) files.push(join(ROOT, doc));
    expect(files.length).toBeGreaterThan(200);

    const decoder = new TextDecoder('utf-8', { fatal: true });
    const invalid: string[] = [];
    for (const file of files) {
      let bytes: Buffer;
      try {
        bytes = readFileSync(file);
      } catch {
        continue;
      }
      try {
        decoder.decode(bytes);
      } catch {
        invalid.push(relative(ROOT, file));
      }
    }
    expect(invalid, `not valid UTF-8 (re-encode as UTF-8, never through an ANSI writer): ${invalid.join(', ')}`).toEqual([]);
  });

  it('the guard is not vacuous: a CP1252-encoded Icelandic line fails the decode', () => {
    // "Reyni aftur á skýjamódelinu" as Windows-1252 bytes.
    const cp1252 = Buffer.from([0x52, 0x65, 0x79, 0x6e, 0x69, 0x20, 0xe1, 0x20, 0x73, 0x6b, 0xfd]);
    expect(() => new TextDecoder('utf-8', { fatal: true }).decode(cp1252)).toThrow();
  });

  it('the root manifests carry no UTF-8 BOM (3.79.3 review)', () => {
    // PowerShell 5.1's `Set-Content -Encoding utf8` writes a BOM, and a BOM'd
    // package.json kills the build inside PostCSS ("Unexpected token '\uFEFF'") —
    // reproduced during the 3.79.3 review build. A BOM is VALID UTF-8, so the
    // decode check above cannot see it; the byte prefix can.
    for (const manifest of ['package.json', 'src-tauri/tauri.conf.json', 'src-tauri/Cargo.toml']) {
      const bytes = readFileSync(join(ROOT, manifest));
      const hasBom = bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
      expect(hasBom, `${manifest} starts with a UTF-8 BOM — rewrite it without one`).toBe(false);
    }
  });

  it('the recovered Icelandic strings are really Icelandic again', () => {
    const src = readFileSync(join(ROOT, 'src/renderer/lib/agentController.ts'), 'utf8');
    // 3.76.2: the canary was `(Reyni aftur á skýjamódelinu.)`, which the
    // independent review deleted — it promised a cloud retry that never ran.
    // `Óstaðfest` replaces it: same accented-Icelandic witness, and load-bearing
    // in its own right (a missing value renders as Óstaðfest, never as a blank).
    expect(src).toContain('Óstaðfest');
    expect(src).toContain('/svarið tímamörk|líkan kann að vera yfirhálað|villa við vinnslu/i');
    expect(src).toContain('✓ Analysis complete');
    expect(src).not.toContain('�');
  });
});
