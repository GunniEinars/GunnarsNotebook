/**
 * Removal guard — ZeroClaw / AOG must not return to the application.
 *
 * v3.79.15 removed the ZeroClaw (AOG) laptop-assistant integration: the /aog
 * cockpit page, its `/v1/chat/completions` bridge on the Notebook API, the two
 * Rust gateway proxy commands, and every ZeroClaw config hint in Settings.
 * Nothing in the current app ever spoke to it again, but nothing stopped a
 * future edit from reintroducing the same names.
 *
 * This scans the PRODUCTION and test source trees (`src/`, `src-tauri/src/`)
 * for the retired identity. It deliberately does NOT scan historical docs
 * (`docs/`, release notes, archives) — those are evidence of what was removed
 * and are expected to keep the name.
 *
 * The only allowlisted path is this file itself: a guard must spell the tokens
 * it forbids. Any genuinely unrelated future string would be added here by
 * path, never by weakening a meaningful ZeroClaw signature.
 */

import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = process.cwd();
const SRC = join(ROOT, 'src');
const RUST = join(ROOT, 'src-tauri', 'src');

/** This guard necessarily names what it forbids. */
const SELF = join(SRC, 'renderer', 'tests', 'zeroclawRemoval.test.ts');

const SCAN_EXTENSIONS = /\.(ts|tsx|rs|json|js|mjs|cjs|css|html)$/;

/**
 * The retired integration's signatures, matched case-insensitively against the
 * whole file. `zeroClaw` and `zeroclaw_gateway`/`zeroclaw:` collapse onto
 * `zeroclaw` once lower-cased, but each is listed so the intent is explicit.
 */
const FORBIDDEN_SUBSTRINGS = [
  'zeroclaw',
  'zero_claw',
  'zero-claw',
  'zeroclaw_gateway',
  'zeroclaw:',
  '/aog',
  '42617',
];

/** `AOG` as its own word — the retired assistant identity/prompt name. */
const AOG_WORD = /\baog\b/;

function* walk(dir: string): Generator<string> {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      yield* walk(full);
    } else if (SCAN_EXTENSIONS.test(entry.name)) {
      yield full;
    }
  }
}

describe('ZeroClaw / AOG removal guard', () => {
  it('no production or test source names the retired ZeroClaw/AOG integration', () => {
    const hits: string[] = [];
    for (const root of [SRC, RUST]) {
      for (const file of walk(root)) {
        if (file === SELF) continue;
        const lower = readFileSync(file, 'utf8').toLowerCase();
        for (const needle of FORBIDDEN_SUBSTRINGS) {
          if (lower.includes(needle)) {
            hits.push(`${relative(ROOT, file)}: contains "${needle}"`);
          }
        }
        if (AOG_WORD.test(lower)) {
          hits.push(`${relative(ROOT, file)}: contains the whole word "AOG"`);
        }
      }
    }
    expect(hits, hits.join('\n')).toEqual([]);
  }, 60_000);
});
