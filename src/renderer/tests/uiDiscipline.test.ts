/**
 * Phase 8 — the rules from the Definition of Done, enforced.
 *
 * Every user-facing action must satisfy three things: it works in WebView2, it
 * tells the user, and it handles failure. Each has been violated in a way that
 * was invisible until someone hit it:
 *
 *   - a CSV written without a UTF-8 BOM opens in Excel as mojibake, which for an
 *     Icelandic register means every project name;
 *   - a `catch` that only reaches `console.error` is a silent outcome, and the
 *     Catch-Up "Accept All" button cleared its queue whether or not the items
 *     had been created;
 *   - a bare `<>` inside a mapped `AnimatePresence` cannot hold a key, so React
 *     sees an unkeyed list and exit animations misbehave on filter.
 *
 * These are the checks that can be made without a WebView2 window. Clicking
 * through 23 routes and 19 project tabs is in the register, not simulated here.
 */
import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';

const SRC = path.resolve(__dirname, '..');

function walk(dir: string, ext: RegExp, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (['tests', 'bindings', 'node_modules'].includes(e.name)) continue;
      walk(p, ext, out);
    } else if (ext.test(e.name) && !e.name.includes('.test.')) out.push(p);
  }
  return out;
}
const TS = walk(SRC, /\.tsx?$/);
const TSX = TS.filter((f) => f.endsWith('.tsx'));
const rel = (f: string) => path.relative(SRC, f);

describe('CSV leaves the app readable', () => {
  it('every CSV blob carries a UTF-8 BOM', () => {
    // Without it Excel reads the machine codepage and Menningarhúsið,
    // Þakvinna and Kostnaðaráætlun all arrive corrupted.
    const offenders: string[] = [];
    for (const f of TS) {
      if (f.endsWith(path.join('lib', 'exportUtils.ts'))) continue;
      const src = fs.readFileSync(f, 'utf8');
      src.split('\n').forEach((line, i) => {
        if (!/new Blob\(\[[^\]]*\],\s*\{\s*type:\s*'text\/csv/.test(line)) return;
        // Matches the identifier and both escape spellings. A LITERAL BOM here
        // would itself be irregular whitespace — which is how this line first
        // failed lint, in the test whose whole subject is stray BOM handling.
        if (/BOM|\\ufeff|\\uFEFF/.test(line)) return;
        offenders.push(`${rel(f)}:${i + 1}`);
      });
    }
    expect(offenders, 'use downloadCSV, or prepend a BOM').toEqual([]);
  });

  it('nobody destroys commas instead of quoting them', () => {
    // AtlasActivity replaced every comma with a semicolon to avoid escaping,
    // silently altering the action log it exists to preserve.
    const offenders: string[] = [];
    for (const f of TS) {
      const src = fs.readFileSync(f, 'utf8');
      src.split('\n').forEach((line, i) => {
        // Skip comments — the fix's own explanation quotes the old pattern,
        // which is exactly the false positive the --chat-template check hit.
        if (/^\s*(\/\/|\*|\/\*)/.test(line)) return;
        if (/\.replace\(\/,\/g,\s*';'\)/.test(line)) offenders.push(`${rel(f)}:${i + 1}`);
      });
    }
    expect(offenders, 'quote the field instead — downloadCSV does').toEqual([]);
  });
});

describe('AnimatePresence children can hold a key', () => {
  it('no bare fragment is the mapped child of an AnimatePresence', () => {
    const offenders: string[] = [];
    for (const f of TSX) {
      const lines = fs.readFileSync(f, 'utf8').split('\n');
      lines.forEach((line, i) => {
        if (!/<AnimatePresence/.test(line)) return;
        const block = lines.slice(i, i + 60).join('\n');
        const closeAt = block.indexOf('</AnimatePresence>');
        const scope = closeAt >= 0 ? block.slice(0, closeAt) : block;
        const mapAt = scope.indexOf('.map(');
        if (mapAt < 0) return;
        const after = scope.slice(mapAt, mapAt + 400);
        const first = after.match(/<([A-Za-z][\w.]*|>)/);
        if (first && first[1] === '>') {
          offenders.push(`${rel(f)}:${i + 1}`);
        }
      });
    }
    expect(
      offenders,
      'a bare <> cannot carry key= — use <Fragment key> or drop the wrapper'
    ).toEqual([]);
  });
});

describe('a user-facing failure is never silent', () => {
  it('no catch in a toast-aware surface only reaches the console', () => {
    // Scoped to files that already know how to toast: elsewhere there is no
    // user waiting, and the noise would bury the signal.
    const offenders: string[] = [];
    for (const f of TS) {
      if (!f.includes(`${path.sep}pages${path.sep}`) && !f.includes(`${path.sep}components${path.sep}`)) continue;
      const src = fs.readFileSync(f, 'utf8');
      if (!/useToast|toast\./.test(src)) continue;
      const lines = src.split('\n');
      lines.forEach((line, i) => {
        if (!/\}\s*catch\s*(\([^)]*\))?\s*\{/.test(line)) return;
        let depth = 0, started = false;
        const body: string[] = [];
        for (let j = i; j < Math.min(lines.length, i + 15); j++) {
          for (const ch of lines[j]) {
            if (ch === '{') { depth++; started = true; }
            else if (ch === '}') depth--;
          }
          body.push(lines[j]);
          if (started && depth <= 0) break;
        }
        const text = body.join('\n');
        if (/console\.(error|warn|log)/.test(text) && !/toast|setError|appError|notify/i.test(text)) {
          offenders.push(`${rel(f)}:${i + 1}`);
        }
      });
    }
    expect(
      offenders,
      'toast it, or send it to the app log viewer with appError'
    ).toEqual([]);
  });
});

describe('WebView2 reality', () => {
  it('nothing calls window.open, alert or prompt', () => {
    // All three return null/false in WebView2, so the action silently no-ops.
    const offenders: string[] = [];
    for (const f of TS) {
      fs.readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
        if (/^\s*(\/\/|\*|\/\*)/.test(line)) return;
        if (/\bwindow\.(open|alert|prompt)\s*\(/.test(line)) offenders.push(`${rel(f)}:${i + 1}`);
      });
    }
    expect(offenders, 'use printHtmlReport / ConfirmDialog / an inline Input').toEqual([]);
  });

  it('no Radix SelectItem has an empty value', () => {
    // An empty string crashes Radix. Use a sentinel like 'all'.
    const offenders: string[] = [];
    for (const f of TSX) {
      fs.readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
        if (/<SelectItem[^>]*value=(""|\{''\}|\{""\})/.test(line)) offenders.push(`${rel(f)}:${i + 1}`);
      });
    }
    expect(offenders).toEqual([]);
  });

  it('every printed report sets its own page margins', () => {
    // WebView2 prints a native header/footer strip unless @page margin is 0.
    // printHtmlReport does not inject it — the caller's HTML must carry it.
    const builders = TS.filter((f) => /Print\.ts$/.test(f) || /buildPrintHtml/.test(fs.readFileSync(f, 'utf8')));
    expect(builders.length, 'no print builders found — the check has gone stale').toBeGreaterThan(0);
    const missing = builders.filter((f) => !/@page/.test(fs.readFileSync(f, 'utf8')));
    expect(missing.map(rel)).toEqual([]);
  });
});
