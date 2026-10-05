/**
 * Duplicate tool-case hygiene — one canonical implementation per tool.
 *
 * A static scan flagged "two `case 'delete_event':`" in `toolExecutor.ts`
 * (around lines 1752 and 6493). The audit conclusion is that this is NOT a
 * duplicate implementation:
 *
 *   - line ~1752 lives in `buildDeleteSpec`'s switch — the ONE spec definition
 *     for every register delete (`deleteChannel`, `labelOf`, `beforeDelete`, …);
 *   - line ~6493 lives in `_execute`'s dispatch switch — a thin delegation to
 *     `runDelete`, which itself calls `buildDeleteSpec`.
 *
 * Every one of the fourteen `delete_*` tools has exactly this two-place shape
 * (one spec case, one dispatch case), and that is required. There is no dead,
 * divergent or leftover branch — the two labels are in two structurally
 * different `switch` statements.
 *
 * The real hazard the scan gestured at is a genuine duplicate `case` label
 * INSIDE one switch (the later label is unreachable), and the delete spec /
 * dispatch parity drifting apart. This guard fails on both. It uses the real
 * TypeScript AST — a hand-rolled brace scanner is fooled by a nested template
 * literal, which is exactly how a false "duplicate" (or a missed one) appears.
 */

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as ts from 'typescript';

const ROOT = process.cwd();
const EXECUTOR_PATH = join(ROOT, 'src', 'renderer', 'lib', 'toolExecutor.ts');
const SRC = readFileSync(EXECUTOR_PATH, 'utf8');
const SOURCE = ts.createSourceFile(EXECUTOR_PATH, SRC, ts.ScriptTarget.Latest, true);

/** Labels of a switch, in source order. */
function labelsOf(sw: ts.SwitchStatement): string[] {
  const out: string[] = [];
  for (const clause of sw.caseBlock.clauses) {
    if (ts.isCaseClause(clause) && ts.isStringLiteralLike(clause.expression)) {
      out.push(clause.expression.text);
    }
  }
  return out;
}

function allSwitches(): ts.SwitchStatement[] {
  const out: ts.SwitchStatement[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isSwitchStatement(node)) out.push(node);
    ts.forEachChild(node, visit);
  };
  visit(SOURCE);
  return out;
}

/** The switch statement declared inside the named function/method. */
function switchIn(containerName: string): ts.SwitchStatement {
  let found: ts.SwitchStatement | null = null;
  const visit = (node: ts.Node) => {
    const named =
      (ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node) || ts.isFunctionExpression(node)) &&
      node.name !== undefined &&
      ts.isIdentifier(node.name) &&
      node.name.text === containerName;
    if (named && node.body) {
      const inner: ts.SwitchStatement[] = [];
      const scan = (n: ts.Node) => {
        if (ts.isSwitchStatement(n)) inner.push(n);
        ts.forEachChild(n, scan);
      };
      scan(node.body);
      // The switch that carries the tool cases is the first top-most one.
      if (inner.length > 0) found = inner[0];
    }
    ts.forEachChild(node, visit);
  };
  visit(SOURCE);
  expect(found, `no switch found inside ${containerName}`).not.toBeNull();
  return found!;
}

/** Replace the leading `this.runDelete(` with a sentinel for readability. */
function clauseText(sw: ts.SwitchStatement, label: string): string {
  const clause = sw.caseBlock.clauses.find(
    (c): c is ts.CaseClause => ts.isCaseClause(c) && ts.isStringLiteralLike(c.expression) && c.expression.text === label
  );
  return clause ? clause.getText(SOURCE) : '';
}

const switches = allSwitches();

describe('toolExecutor — one case label per tool, per switch', () => {
  it('no switch declares the same case label twice', () => {
    const collisions: string[] = [];
    for (const sw of switches) {
      const seen = new Set<string>();
      for (const label of labelsOf(sw)) {
        if (seen.has(label)) collisions.push(label);
        seen.add(label);
      }
    }
    expect(collisions, `duplicate case labels in one switch: ${collisions.join(', ')}`).toEqual([]);
  });

  it('delete_event has exactly one spec case and one dispatch case, in two switches', () => {
    const spec = switchIn('buildDeleteSpec');
    const dispatch = switchIn('_execute');
    expect(spec).not.toBe(dispatch);
    expect(labelsOf(spec).filter((c) => c === 'delete_event')).toHaveLength(1);
    expect(labelsOf(dispatch).filter((c) => c === 'delete_event')).toHaveLength(1);
  });

  it('every register delete has a spec case AND a dispatch case (no drift)', () => {
    const specCases = labelsOf(switchIn('buildDeleteSpec')).filter((c) => c.startsWith('delete_'));
    const dispatchCases = labelsOf(switchIn('_execute')).filter((c) => c.startsWith('delete_'));
    const missingDispatch = specCases.filter((c) => !dispatchCases.includes(c));
    expect(missingDispatch, `delete specs with no dispatch case: ${missingDispatch.join(', ')}`).toEqual([]);
    const missingSpec = dispatchCases.filter((c) => !specCases.includes(c));
    expect(missingSpec, `delete dispatches with no spec: ${missingSpec.join(', ')}`).toEqual([]);
  });

  it('every delete dispatch delegates to the one canonical runDelete', () => {
    const dispatch = switchIn('_execute');
    const offenders: string[] = [];
    for (const clause of dispatch.caseBlock.clauses) {
      if (!ts.isCaseClause(clause) || !ts.isStringLiteralLike(clause.expression)) continue;
      if (!clause.expression.text.startsWith('delete_')) continue;
      const text = clause.getText(SOURCE).replace(/\s+/g, ' ');
      if (!/return this\.runDelete\( *toolCall\.name, *toolCall\.args, *context *\);?/.test(text)) {
        offenders.push(clause.expression.text);
      }
    }
    expect(offenders, `delete dispatches not delegating to runDelete: ${offenders.join(', ')}`).toEqual([]);
  });
});
