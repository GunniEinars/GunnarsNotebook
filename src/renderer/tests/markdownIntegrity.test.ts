/**
 * Tracked Markdown must not carry the control bytes that a PowerShell
 * interpolation (or an ANSI writer) leaves behind.
 *
 * The v3.79.35 preflight found four real instances of this class:
 *
 *  • BEL (U+0007) and FORM FEED (U+000C) had eaten the first letters of
 *    `autonomousAgentEnabled` and `false` in the HISTORICAL v3.38.0 block;
 *  • BACKSPACE (U+0008) had replaced the regex escape `\b` in BUILD_STATUS;
 *  • a zero-width BOM (U+FEFF) sat inside a quoted error message;
 *  • one SHA-256 had lost two characters (`D8421C91D6BE…`).
 *
 * The check is deliberately narrow: tab, LF and CRLF are normal Markdown
 * formatting and are allowed. A single leading BOM is an encoding signature,
 * not content, and is also allowed. Everything else in the C0/C1 control ranges
 * is a defect. U+FFFD is NOT banned: four documents quote the 3.69.0 encoding
 * accident verbatim as historical evidence, and erasing it would erase the
 * evidence.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = join(__dirname, '..', '..', '..');
const SKIP_DIRS = new Set(['node_modules', 'target', 'dist', '.git', '.kilo', 'checkpoints', 'drivers']);

const EXE_SHA256 = '06F8D4E144C8FDBE44950C9657DA0BEFCE972497B658F2D6D09EFA1C51FBD4FA';
const INSTALLER_SHA256 = 'D8421C91D6BEB03992F79373087DCF56583FA9F7DBE29CEAEB84546BCD0B6A02';

function markdownFiles(dir: string, out: string[] = []): string[] {
  for (const ent of readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(ent.name)) continue;
    const full = join(dir, ent.name);
    if (ent.isDirectory()) markdownFiles(full, out);
    else if (ent.isFile() && ent.name.endsWith('.md')) out.push(full);
  }
  return out;
}

interface Violation {
  index: number;
  code: number;
}

/** C0/C1 controls, DEL, a lone CR, or an inline BOM. Tab, LF, CRLF and a leading BOM are allowed. */
export function findForbiddenMarkdownChars(text: string): Violation[] {
  const out: Violation[] = [];
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code === 0x09 || code === 0x0a) continue;
    if (code === 0x0d) {
      if (text.charCodeAt(i + 1) !== 0x0a) out.push({ index: i, code });
      continue;
    }
    if (code === 0xfeff) {
      if (i !== 0) out.push({ index: i, code });
      continue;
    }
    const forbidden =
      (code >= 0x00 && code <= 0x08) ||
      code === 0x0b ||
      code === 0x0c ||
      (code >= 0x0e && code <= 0x1f) ||
      code === 0x7f ||
      (code >= 0x80 && code <= 0x9f);
    if (forbidden) out.push({ index: i, code });
  }
  return out;
}

interface ShortHash {
  line: number;
  token: string;
}

/**
 * A 60–66 character hex run is a SHA-256 with characters missing or added.
 * 64 is the only valid length; 40-char git SHAs and 32-char MD5s are not in
 * this range and stay allowed.
 */
export function findShortSha256(text: string): ShortHash[] {
  const out: ShortHash[] = [];
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i += 1) {
    for (const match of lines[i].matchAll(/(?<![0-9A-Za-z])([0-9A-Fa-f]{60,66})(?![0-9A-Za-z])/g)) {
      const token = match[1];
      if (token.length !== 64) out.push({ line: i + 1, token });
    }
  }
  return out;
}

function where(index: number, text: string): string {
  const before = text.slice(0, index);
  const line = before.split('\n').length;
  const col = index - before.lastIndexOf('\n');
  return `${line}:${col}`;
}

describe('Markdown integrity', () => {
  it('no tracked Markdown carries a forbidden control character', () => {
    const files = markdownFiles(ROOT);
    expect(files.length).toBeGreaterThan(150);

    const failures: string[] = [];
    for (const file of files) {
      const text = readFileSync(file, 'utf8');
      for (const v of findForbiddenMarkdownChars(text)) {
        failures.push(
          `${relative(ROOT, file)}:${where(v.index, text)} U+${v.code
            .toString(16)
            .toUpperCase()
            .padStart(4, '0')}`
        );
      }
    }
    expect(failures, `forbidden control characters (rewrite the file as literal UTF-8): ${failures.join(', ')}`).toEqual(
      []
    );
  });

  it('no documented SHA-256 is truncated or overlong', () => {
    const failures: string[] = [];
    for (const file of markdownFiles(ROOT)) {
      const text = readFileSync(file, 'utf8');
      for (const h of findShortSha256(text)) {
        failures.push(`${relative(ROOT, file)}:${h.line} (${h.token.length}) ${h.token}`);
      }
    }
    expect(failures, `malformed SHA-256 token(s): ${failures.join(', ')}`).toEqual([]);
  });

  it('the v3.79.35 release record keeps its exact artifact hashes and dollar figures', () => {
    const manifest = readFileSync(join(ROOT, 'release-archive/v3.79.35/RELEASE_MANIFEST.md'), 'utf8');
    const live = readFileSync(join(ROOT, 'docs/ATLAS_JARVIS_LIVE_DEEPSEEK_ACCEPTANCE.md'), 'utf8');
    for (const document of [manifest, live]) {
      expect(document).toContain(EXE_SHA256);
      expect(document).toContain(INSTALLER_SHA256);
    }
    expect(manifest).toContain('$0.008300');
    expect(manifest).toContain('$0.01661');
  });

  it('the guard is not vacuous', () => {
    expect(findForbiddenMarkdownChars('line\n\tindented\r\nnext')).toEqual([]);
    expect(findForbiddenMarkdownChars('\uFEFFheading')).toEqual([]);
    expect(findForbiddenMarkdownChars('a\u0007b\u000Cc\u0008d')).toHaveLength(3);
    expect(findForbiddenMarkdownChars('a\rb')).toEqual([{ index: 1, code: 0x0d }]);
    expect(findForbiddenMarkdownChars('x \uFEFF y')).toEqual([{ index: 2, code: 0xfeff }]);
    expect(findShortSha256(INSTALLER_SHA256)).toEqual([]);
    expect(findShortSha256(INSTALLER_SHA256.slice(0, 61))).toHaveLength(1);
  });
});
