/**
 * No function may call itself with no way out.
 *
 * Three times now, a mechanical sweep has rewritten the BODY of a local helper
 * into a call to the shared helper of the SAME NAME:
 *
 *     function formatDate(ms: number): string {
 *       return formatDate(ms);      // ← stack overflow on first render
 *     }
 *
 * The first time it was `DeliverablesTracker`. I checked for it, fixed it, then
 * ran a second sweep and shipped the same bug in `MemoryVault` and `CatchUp` —
 * where it took the whole page down with "Maximum call stack size exceeded".
 *
 * The third time, a currency sweep produced this in `ParseViewer` — and the
 * guard as originally written sailed straight past it, because it only matched
 * a recursive call that was the FIRST statement in the body:
 *
 *     function formatCurrency(value: number | undefined): string {
 *       if (value === undefined || value === null) return '-';
 *       return formatCurrency(value, 'ISK');   // ← still infinite
 *     }
 *
 * So the body is now brace-balanced-extracted and searched in full. `tsc`
 * cannot see any of this (the types are perfect), eslint cannot see it, and no
 * unit test covers those components — this check has to exist on its own.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';

const RENDERER = join(process.cwd(), 'src', 'renderer');

function sourceFiles(dir: string, acc: string[] = []): string[] {
  // Tolerate a directory that vanishes or is briefly locked mid-scan: these guards
  // walk the tree while a build or an editor may be writing, and a transient EBUSY
  // must not read as "the codebase is broken".
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return acc;
  }
  for (const entry of entries) {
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

/** A named function or arrow declaration, up to and including its opening brace. */
const DECLARATION =
  /(?:export\s+)?(?:function\s+([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*(?::[^{]+?)?|const\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+?)?=\s*(?:async\s*)?\([^)]*\)\s*(?::[^=]+?)?=>\s*)\{/g;

/**
 * Body from the opening brace, brace-balanced.
 *
 * Deliberately string-, template- and comment-aware. A naive brace counter
 * over-runs badly on this codebase: `agentController.ts` is full of template
 * literals containing `{`, and a plain counter walked 1,000 lines past the end
 * of a 20-line arrow function and then reported it as self-recursive. A guard
 * that cries wolf on healthy code gets muted, which is how the real bug ships.
 *
 * Returns the body with strings and comments already blanked out, so the caller
 * searches real code only.
 */
function bodyOf(src: string, openBrace: number): string {
  let depth = 0;
  let out = '';
  const tplStack: number[] = []; // brace depth at each nested `${`
  let i = openBrace;

  /**
   * Can a `/` here begin a regex literal rather than a division?
   * Needed because `escapeHtml` and `esc` both contain `.replace(/'/g, …)` —
   * without this the lone quote inside the regex opens a phantom string and
   * the scanner loses the rest of the file.
   */
  const regexCanStart = () => {
    for (let j = out.length - 1; j >= 0; j--) {
      const p = out[j];
      if (/\s/.test(p)) continue;
      return /[(,=:[!&|?{};+\-*%<>~^]/.test(p) || /\b(return|typeof|case|in|of|do|else)$/.test(out.slice(0, j + 1));
    }
    return true;
  };

  while (i < src.length) {
    const c = src[i];
    const next = src[i + 1];

    // Regex literal — skip it whole
    if (c === '/' && next !== '/' && next !== '*' && regexCanStart()) {
      let j = i + 1;
      let inClass = false;
      let closed = false;
      while (j < src.length) {
        const r = src[j];
        if (r === '\\') { j += 2; continue; }
        if (r === '\n') break;              // not a regex after all
        if (r === '[') inClass = true;
        else if (r === ']') inClass = false;
        else if (r === '/' && !inClass) { closed = true; j++; break; }
        j++;
      }
      if (closed) {
        while (j < src.length && /[gimsuyd]/.test(src[j])) j++;
        i = j;
        continue;
      }
      // fall through and treat as division
    }

    // Comments
    if (c === '/' && next === '/') {
      while (i < src.length && src[i] !== '\n') i++;
      continue;
    }
    if (c === '/' && next === '*') {
      i += 2;
      while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) i++;
      i += 2;
      continue;
    }

    // Quoted strings — skip wholesale, braces inside are not code
    if (c === '"' || c === "'") {
      const quote = c;
      i++;
      while (i < src.length && src[i] !== quote) {
        if (src[i] === '\\') i++;
        i++;
      }
      i++;
      continue;
    }

    // Template literals — only `${ … }` interpolations are code
    if (c === '`') {
      i++;
      while (i < src.length) {
        if (src[i] === '\\') { i += 2; continue; }
        if (src[i] === '`') { i++; break; }
        if (src[i] === '$' && src[i + 1] === '{') {
          tplStack.push(depth);
          depth++;
          i += 2;
          break;
        }
        i++;
      }
      continue;
    }

    if (c === '{') depth++;
    else if (c === '}') {
      depth--;
      if (tplStack.length && depth === tplStack[tplStack.length - 1]) {
        // Closed a `${…}` — back inside the template literal.
        tplStack.pop();
        i++;
        while (i < src.length) {
          if (src[i] === '\\') { i += 2; continue; }
          if (src[i] === '`') { i++; break; }
          if (src[i] === '$' && src[i + 1] === '{') { tplStack.push(depth); depth++; i += 2; break; }
          i++;
        }
        continue;
      }
      if (depth === 0) return out;
    }

    out += c;
    i++;
  }
  return out;
}

/**
 * Genuine recursive algorithms, which are not bugs. Each entry is `path::name`.
 * Keep this list short — adding to it is a promise that the function has a real
 * base case, so a sweep-damaged helper can never be waved through by habit.
 */
const INTENTIONAL_RECURSION = new Set([
  // Critical-path / dependency-graph traversal. Every one of these terminates on
  // a `visited` set (or, for `depth`, on a task with no dependencies), which was
  // read and confirmed rather than assumed.
  'lib/taskDependencyService.ts::hasCycle',
  'lib/taskDependencyService.ts::forwardPass',
  'lib/taskDependencyService.ts::backwardPass',
  'lib/taskDependencyService.ts::collectPrereqs',
  'lib/taskDependencyService.ts::depth',
  'lib/taskDependencyService.ts::visit',
]);

describe('no function is unconditionally recursive', () => {
  it('finds no helper that calls itself anywhere in its body', () => {
    const offenders: string[] = [];

    for (const file of sourceFiles(RENDERER)) {
      let src: string;
      try {
        src = readFileSync(file, 'utf8');
      } catch {
        continue; // vanished mid-scan; not this test's business
      }
      const rel = relative(RENDERER, file).replace(/[\\/]+/g, '/');

      DECLARATION.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = DECLARATION.exec(src)) !== null) {
        const name = m[1] ?? m[2];
        if (!name) continue;
        if (INTENTIONAL_RECURSION.has(`${rel}::${name}`)) continue;

        const code = bodyOf(src, DECLARATION.lastIndex - 1);
        // `[^.\w$]` so `this.f()` and `obj.f()` are not counted as self-calls.
        const callsItself = new RegExp(`(?:^|[^.\\w$])${name}\\s*\\(`);
        if (callsItself.test(code)) {
          offenders.push(`${rel}: ${name}() calls ${name}()`);
        }
      }
    }

    expect(
      offenders,
      `these call themselves forever — the page dies with "Maximum call stack size exceeded":\n${offenders.join('\n')}`
    ).toEqual([]);
  });

  /**
   * The root cause was a local copy shadowing a shared helper. Importing the
   * real one and ALSO declaring it is the state that produced the crash, and
   * TypeScript only catches it when both are in scope at the same time.
   */
  it('never both imports and re-declares a formatting helper', () => {
    const MODULES: Array<{ file: string; helpers: string[] }> = [
      { file: 'dateFormat', helpers: ['formatDate', 'formatDateTime', 'formatDateShort', 'formatTime', 'formatDateLong'] },
      { file: 'currencyFormat', helpers: ['formatCurrency', 'formatNumber', 'formatCurrencyCompact'] },
    ];
    const offenders: string[] = [];

    for (const file of sourceFiles(RENDERER)) {
      let src: string;
      try {
        src = readFileSync(file, 'utf8');
      } catch {
        continue;
      }
      const rel = relative(RENDERER, file).replace(/[\\/]+/g, '/');

      for (const { file: mod, helpers } of MODULES) {
        if (rel === `lib/${mod}.ts`) continue;

        const imported = src.match(new RegExp(`import\\s*\\{([^}]*)\\}\\s*from\\s*'[^']*${mod}';`));
        if (!imported) continue;
        // An aliased import (`formatCurrency as sharedFormatCurrency`) is the
        // correct way to wrap a shared helper, so read the local binding name.
        const names = imported[1]
          .split(',')
          .map((s) => s.trim())
          .map((s) => (s.includes(' as ') ? s.split(' as ')[1].trim() : s));

        for (const h of helpers) {
          if (!names.includes(h)) continue;
          const declared = new RegExp(`(?:function\\s+${h}\\s*\\(|const\\s+${h}\\s*[:=])`);
          if (declared.test(src)) {
            offenders.push(`${rel}: imports ${h} from ${mod} AND declares its own`);
          }
        }
      }
    }

    expect(
      offenders,
      `a local helper shadowing the shared one is what produced the stack overflow:\n${offenders.join('\n')}`
    ).toEqual([]);
  });
});
