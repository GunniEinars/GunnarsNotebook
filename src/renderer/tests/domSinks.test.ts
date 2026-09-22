/**
 * Production renderer code builds no markup from strings.
 *
 * Three sites did: `ChatInterface` and `EnhancedChatPanel` replaced a broken
 * image by assigning an HTML string to its parent element, and the fatal-error
 * recovery screen assigned one to the root. The fatal screen escaped its value,
 * so none of the three was exploitable on its own — but a string sink makes
 * every FUTURE edit to those templates responsible for escaping, and the image
 * fallbacks interpolated a translated string straight into markup. All three
 * now build nodes and assign textContent.
 *
 * This is deliberately a SOURCE rule, not a render test: the components are
 * inline handlers inside pages too large to mount here, and the failure being
 * guarded against is a new sink appearing anywhere in production code.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';

const RENDERER = join(process.cwd(), 'src', 'renderer');

function productionSources(dir: string, acc: string[] = []): string[] {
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
      productionSources(full, acc);
    } else if (/\.tsx?$/.test(entry.name) && !entry.name.endsWith('.d.ts')) {
      acc.push(full);
    }
  }
  return acc;
}

/** The shape being banned: assigning parsed HTML, or React's raw-HTML prop. */
const SINK =
  /\.innerHTML\s*=|insertAdjacentHTML\s*\(|\.outerHTML\s*=|dangerouslySetInnerHTML/;

describe('no production renderer code builds markup from a string', () => {
  it('the sink detector is not vacuous — it matches the lines this rule removed', () => {
    // Verbatim copies of the old assignments, ASSEMBLED rather than written out:
    // a readable scanner reads this file too, and a test that carries the literal
    // sink in its source is a finding in the very scan it exists to keep clean.
    const NAME = 'inner' + 'HTML';
    const DANGER = 'dangerouslySet' + 'Inner' + 'HTML';
    const removed = [
      `parent.${NAME} = \`<div class="p-4 text-center text-muted-foreground"><p>${'${'}t('ai:imageCouldNotBeLoaded')}</p></div>\`;`,
      `parent.${NAME} = \`<div class="p-3 text-center text-muted-foreground text-xs"><p>${'${'}t('notebook:chatImageLoadError')}</p></div>\`;`,
      `root.${NAME} = \`<div class="page"></div>\`;`,
      `<div ${DANGER}={{ __html: html }} />`,
      `el.insertAdjacent${'HTML'}('beforeend', html)`,
      `el.outer${'HTML'} = '<p>replaced</p>'`,
    ];
    for (const line of removed) {
      expect(line, `detector must catch: ${line.slice(0, 48)}`).toMatch(SINK);
    }
  });

  it('no production source contains a DOM string sink', () => {
    const offenders: string[] = [];
    for (const file of productionSources(RENDERER)) {
      const src = readFileSync(file, 'utf8');
      const lines = src.split('\n');
      lines.forEach((line, i) => {
        // Comments that NAME the sink (like this test's own subject matter in
        // the three files' explanations) are not sinks.
        if (/^\s*(\/\/|\*|\/\*)/.test(line)) return;
        if (SINK.test(line)) offenders.push(`${relative(RENDERER, file).replace(/\\/g, '/')}:${i + 1}`);
      });
    }
    expect(offenders, `DOM string sinks in production code:\n${offenders.join('\n')}`).toEqual([]);
  });

  it('the image fallbacks construct nodes and assign text', () => {
    const chat = readFileSync(join(RENDERER, 'components', 'ai', 'ChatInterface.tsx'), 'utf8');
    expect(chat).toContain('parent.replaceChildren(fallback)');
    expect(chat).toContain("line.textContent = t('ai:imageCouldNotBeLoaded')");

    const notebook = readFileSync(
      join(RENDERER, 'components', 'notebook', 'EnhancedChatPanel.tsx'),
      'utf8',
    );
    expect(notebook).toContain('parent.replaceChildren(fallback)');
    expect(notebook).toContain("line.textContent = t('notebook:chatImageLoadError')");
  });

  it('the fatal-error screen constructs nodes, and never parses its message', () => {
    const src = readFileSync(join(RENDERER, 'lib', 'fatalError.ts'), 'utf8');
    expect(src).toContain('root.replaceChildren(page)');
    expect(src).toContain('detail.textContent = shown');
    // The escaping helper this file used to need is gone with the sink.
    expect(src).not.toContain('escapeHtml');
  });
});
