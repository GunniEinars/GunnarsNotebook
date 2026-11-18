/**
 * The agent instructions stay one small file plus path-scoped area rules.
 *
 * Until 2026-11-17 the repo carried three hand-edited instruction files
 * (CLAUDE.md, AGENTS.md, GEMINI.md) that were meant to mirror each other.
 * Every release appended its notes to all three, so they grew to ~600 KB each,
 * drifted apart (each held sections the others lacked) and loaded ~150k tokens
 * into every agent session. The full text is archived in
 * docs/history/agent-instructions-2026-11-17/.
 *
 * This guard pins the shape that replaced it:
 *  - AGENTS.md is the one canonical file, rules only, under a size budget, with
 *    no release-note headings;
 *  - CLAUDE.md and GEMINI.md are import-only adapters;
 *  - every area file in .claude/rules/ is listed in the AGENTS.md map (and vice
 *    versa), is valid UTF-8, carries `paths:` frontmatter whose fixed prefixes
 *    exist, and stays under its own budget.
 */
import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(__dirname, '..', '..', '..');
const RULES_DIR = join(ROOT, '.claude', 'rules');

const AGENTS_MAX_CHARS = 40_000;
const ADAPTER_MAX_LINES = 12;
// The largest area file (atlas-runtime.md) was ~26.6k at the split. Past this,
// split the area into two files with narrower `paths:` instead of raising it.
const RULE_FILE_MAX_CHARS = 28_000;
// BUILD.md is a how-to, not a diary: it had grown a v2.1-v3.0.3 changelog and stale versions.
const BUILD_GUIDE_MAX_CHARS = 8_000;
// README.md had grown to 483 lines of stacked "current state" banners and release diary that
// contradicted each other. Release state lives in docs/APP_STATUS.md, not here.
const README_MAX_CHARS = 10_000;

function readUtf8(path: string): string {
  const bytes = readFileSync(path);
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}

function ruleFiles(): string[] {
  return readdirSync(RULES_DIR).filter((name) => name.endsWith('.md')).sort();
}

function frontmatterPaths(text: string): string[] {
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (!match) return [];
  const paths: string[] = [];
  let inPaths = false;
  for (const line of match[1].split(/\r?\n/)) {
    if (/^paths:\s*$/.test(line)) {
      inPaths = true;
      continue;
    }
    if (inPaths) {
      const item = /^\s+-\s+["']?([^"']+)["']?\s*$/.exec(line);
      if (item) paths.push(item[1]);
      else if (/^\S/.test(line)) inPaths = false;
    }
  }
  return paths;
}

/** The part of a glob before its first wildcard, trimmed back to a whole path segment. */
function fixedPrefix(glob: string): string {
  const wildcard = glob.search(/[*?[{]/);
  if (wildcard === -1) return glob;
  const head = glob.slice(0, wildcard);
  return head.slice(0, head.lastIndexOf('/') + 1);
}

describe('agent instructions', () => {
  const agents = readUtf8(join(ROOT, 'AGENTS.md'));

  it('AGENTS.md stays within its size budget', () => {
    expect(agents.length).toBeLessThanOrEqual(AGENTS_MAX_CHARS);
  });

  it('AGENTS.md holds no release-note sections', () => {
    const releaseHeadings = agents
      .split(/\r?\n/)
      .filter((line) => /^#{1,4}\s+(v?\d+\.\d+\.\d+|20\d\d-\d\d-\d\d)/.test(line));
    expect(releaseHeadings).toEqual([]);
  });

  it.each([
    ['CLAUDE.md', '@AGENTS.md'],
    ['GEMINI.md', '@./AGENTS.md'],
  ])('%s is an import-only adapter', (file, importLine) => {
    const text = readUtf8(join(ROOT, file));
    const lines = text.split(/\r?\n/);
    expect(lines.length).toBeLessThanOrEqual(ADAPTER_MAX_LINES);
    expect(lines.map((line) => line.trim())).toContain(importLine);
    expect(lines.filter((line) => /^##\s/.test(line))).toEqual([]);
  });

  it('every area file is in the AGENTS.md map and every mapped file exists', () => {
    const onDisk = ruleFiles().map((name) => `.claude/rules/${name}`);
    const mapped = Array.from(agents.matchAll(/`(\.claude\/rules\/[a-z0-9-]+\.md)`/g), (m) => m[1]);
    expect([...new Set(mapped)].sort()).toEqual(onDisk);
  });

  it('BUILD.md stays a short how-to with no changelog or pinned versions', () => {
    const build = readUtf8(join(ROOT, 'BUILD.md'));
    expect(build.length).toBeLessThanOrEqual(BUILD_GUIDE_MAX_CHARS);
    const diaryHeadings = build
      .split(/\r?\n/)
      .filter((line) => /^#{1,4}\s+(changelog\b|v?\d+\.\d+\.\d+|20\d\d-\d\d-\d\d)/i.test(line));
    expect(diaryHeadings).toEqual([]);
    expect(build).not.toMatch(/_\d+\.\d+\.\d+(-[\w.]+)?_x64-setup/);
    expect(build).not.toMatch(/schema (version )?(is |: )?\d+/i);
  });

  it('README.md stays a short entry point with no release diary or pinned release state', () => {
    const readme = readUtf8(join(ROOT, 'README.md'));
    expect(readme.length).toBeLessThanOrEqual(README_MAX_CHARS);
    expect(readme).not.toMatch(/\b[0-9A-F]{32,}\b/);
    expect(readme).not.toMatch(/installed (production|release)\b[^.\n]{0,40}\b\d+\.\d+\.\d+/i);
    expect(readme).not.toMatch(/\bschema (v|version )?\d{2}\b/i);
  });

  it.each(ruleFiles())('%s is UTF-8, scoped by real paths and within budget', (name) => {
    const text = readUtf8(join(RULES_DIR, name));
    expect(text.length).toBeLessThanOrEqual(RULE_FILE_MAX_CHARS);
    const paths = frontmatterPaths(text);
    expect(paths.length).toBeGreaterThan(0);
    const missing = paths.filter((glob) => {
      const prefix = fixedPrefix(glob);
      return prefix !== '' && !existsSync(join(ROOT, prefix));
    });
    expect(missing).toEqual([]);
  });
});
