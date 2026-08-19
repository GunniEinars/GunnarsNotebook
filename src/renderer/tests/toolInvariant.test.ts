/**
 * Tool catalogue invariant: every tool advertised to the model must be implemented.
 *
 * CLAUDE.md states this invariant (advertised ⊆ gate ⊆ implemented) but nothing enforced it.
 * Breaking it is quiet and nasty: the model reads the schema, calls the tool, and the user gets
 * a failure that looks like the AI hallucinating a capability rather than a missing case.
 *
 * Source-level rather than runtime because toolExecutor dispatches in two styles — standalone
 * `case 'x':` labels and `if (toolCall.name === 'x')` inside grouped cases. A naive check that
 * only counts `case` labels reports four false positives on the autonomous_* tools.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const LIB = join(process.cwd(), 'src', 'renderer', 'lib');

function advertisedTools(): string[] {
  const src = readFileSync(join(LIB, 'toolSchemas.ts'), 'utf8');
  // Tool schemas declare their name as `name: 'some_tool'`
  return [...new Set([...src.matchAll(/name:\s*'([a-z][a-z0-9_]*)'/g)].map((m) => m[1]))];
}

function implementedTools(): Set<string> {
  const src = readFileSync(join(LIB, 'toolExecutor.ts'), 'utf8');
  const impl = new Set<string>();
  // Style 1: standalone case labels
  for (const m of src.matchAll(/case\s+'([a-z][a-z0-9_]*)':/g)) impl.add(m[1]);
  // Style 2: name comparison inside a grouped case
  for (const m of src.matchAll(/toolCall\.name\s*===\s*'([a-z][a-z0-9_]*)'/g)) impl.add(m[1]);
  return impl;
}

describe('tool catalogue invariant', () => {
  it('advertises no tool it cannot execute', () => {
    const advertised = advertisedTools();
    const implemented = implementedTools();

    expect(advertised.length).toBeGreaterThan(0);
    const missing = advertised.filter((t) => !implemented.has(t));

    // Named in the failure so the fix is obvious without re-running the grep by hand.
    expect(missing, `advertised to the model but not implemented: ${missing.join(', ')}`).toEqual(
      []
    );
  });

  it('finds both dispatch styles, so the check cannot silently pass on zero matches', () => {
    const src = readFileSync(join(LIB, 'toolExecutor.ts'), 'utf8');
    expect(/case\s+'[a-z][a-z0-9_]*':/.test(src)).toBe(true);
    expect(/toolCall\.name\s*===\s*'[a-z][a-z0-9_]*'/.test(src)).toBe(true);
  });
});
