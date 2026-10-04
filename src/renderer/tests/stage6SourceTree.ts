/**
 * ATLAS RUNTIME STAGE 6 — PHASE 0 TEST HELPER.
 *
 * Phase 0 must prove the ABSENCE of production that does not exist yet
 * (`ContextBundle`, `project_memory_assertions`, v41) without importing modules
 * that would break `tsc`. These helpers read the real source tree as data, so a
 * probe can assert over the exact text the application ships.
 *
 * TEST-ONLY. No runtime module imports this file; it is not production code.
 */

import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';

export const REPO = process.cwd();
export const RENDERER = join(REPO, 'src', 'renderer');
export const TAURI_SRC = join(REPO, 'src-tauri', 'src');

/**
 * Walk a source directory. Mirrors `atlasIdentityCoverage.test.ts`'s walker:
 * `withFileTypes` classifies each entry from a single directory read, and a
 * transiently locked/vanished directory must not read as "the code is broken".
 */
export function sourceFiles(
  dir: string,
  exts: RegExp = /\.tsx?$/,
  acc: string[] = []
): string[] {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return acc;
  }
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'tests' || entry.name === 'directives' || entry.name === 'bindings') {
        continue;
      }
      sourceFiles(full, exts, acc);
    } else if (exts.test(entry.name)) {
      acc.push(full);
    }
  }
  return acc;
}

export function fileText(file: string): string {
  return readFileSync(file, 'utf8');
}

/** The concatenated text of every production `.ts`/`.tsx` under a directory. */
export function readAll(files: string[]): string {
  return files.map((f) => fileText(f)).join('\n');
}

/** Repo-relative path with forward slashes, for readable failure messages. */
export function relOf(file: string, root: string = REPO): string {
  return relative(root, file).replace(/[\\/]+/g, '/');
}
