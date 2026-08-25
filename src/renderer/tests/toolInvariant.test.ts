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

  /**
   * The documented invariant is advertised ⊆ gate ⊆ implemented, but only the
   * outer pair was ever checked. A tool that is advertised and implemented but
   * missing from `isValidToolName` fails in the quietest possible way: the model
   * emits the call, agentController drops it on the floor, and the user sees a
   * confident confirmation for work that never happened. `create_document`
   * shipped in exactly that state.
   */
  it('gates every advertised tool — the middle of advertised ⊆ gate ⊆ implemented', () => {
    const src = readFileSync(join(LIB, 'agentController.ts'), 'utf8');
    const gateStart = src.indexOf('private isValidToolName');
    expect(gateStart, 'isValidToolName not found').toBeGreaterThan(-1);
    const gateEnd = src.indexOf('return validTools', gateStart);
    expect(gateEnd, 'validTools list not found').toBeGreaterThan(gateStart);

    const gated = new Set(
      [...src.slice(gateStart, gateEnd).matchAll(/'([a-z][a-z0-9_]*)'/g)].map((m) => m[1])
    );
    expect(gated.size).toBeGreaterThan(20);

    const ungated = advertisedTools().filter((t) => !gated.has(t));
    expect(
      ungated,
      `advertised to the model but not in isValidToolName — these calls are silently dropped: ${ungated.join(', ')}`
    ).toEqual([]);
  });

  it('finds both dispatch styles, so the check cannot silently pass on zero matches', () => {
    const src = readFileSync(join(LIB, 'toolExecutor.ts'), 'utf8');
    expect(/case\s+'[a-z][a-z0-9_]*':/.test(src)).toBe(true);
    expect(/toolCall\.name\s*===\s*'[a-z][a-z0-9_]*'/.test(src)).toBe(true);
  });
});

/**
 * The tool list the model reads used to be hand-copied prose in two directive
 * files. It drifted: coordination, procurement, bidder and contact tools were
 * advertised in `toolSchemas.ts` but named in neither copy, so on local — where
 * the markdown catalogue is the model's only tool knowledge, because no native
 * schemas are sent on CPU — those registers were unreachable.
 */
describe('generated tool catalogue', () => {
  it('advertises no tool it cannot execute, on either surface', async () => {
    const { catalogToolNames } = await import('../lib/toolCatalog');
    const implemented = implementedTools();
    for (const surface of ['local', 'cloud'] as const) {
      const missing = catalogToolNames(surface).filter((t) => !implemented.has(t));
      expect(missing, `${surface} catalogue names unimplemented: ${missing.join(', ')}`).toEqual([]);
    }
  });

  it('names no tool that has no schema — a stale local entry renders as nothing', async () => {
    const { catalogToolNames } = await import('../lib/toolCatalog');
    const cloud = new Set(catalogToolNames('cloud'));
    const orphans = catalogToolNames('local').filter((t) => !cloud.has(t));
    expect(orphans, `local set names tools with no schema: ${orphans.join(', ')}`).toEqual([]);
  });

  it('puts every construction register within reach of the local model', async () => {
    const { catalogToolNames } = await import('../lib/toolCatalog');
    const local = new Set(catalogToolNames('local'));
    const required = [
      'create_rfi',
      'list_rfis',
      'create_change_order',
      'list_change_orders',
      'create_transmittal',
      'list_transmittals',
      'create_risk',
      'list_risks',
      'create_submittal',
      'list_submittals',
      'create_procurement_package',
      'list_procurement',
      'create_interface',
      'list_coordination',
      'list_contacts',
    ];
    const unreachable = required.filter((t) => !local.has(t));
    expect(
      unreachable,
      `unreachable on local, so the register is invisible there: ${unreachable.join(', ')}`
    ).toEqual([]);
  });

  it('renders required args and enums, so the model does not have to guess', async () => {
    const { renderToolCatalog } = await import('../lib/toolCatalog');
    const local = renderToolCatalog('local');
    expect(local).toContain('create_rfi(subject*');
    expect(local).toContain('**RFI Log**');
    expect(local).toContain('**Design Coordination (Samræming)**');
    // The quality standard demands tags/estimates/dates on tasks; the schema has
    // to actually expose them or the standard is unreachable.
    expect(local).toContain('estimatedHours:number');
    expect(local).toContain('tags');
    expect(local).toContain('startDate');
  });

  it('groups by derived object name, so a new tool needs no second edit', async () => {
    const { toolGroupKey } = await import('../lib/toolCatalog');
    expect(toolGroupKey('create_rfi')).toBe('rfi');
    expect(toolGroupKey('list_rfis')).toBe('rfi');
    expect(toolGroupKey('update_change_order')).toBe('change_order');
    expect(toolGroupKey('list_change_orders')).toBe('change_order');
  });
});

describe('tool catalogue grouping', () => {
  it('files every register tool under its register, not the catch-all bucket', async () => {
    const { renderToolCatalog, UNGROUPED_LABEL } = await import('../lib/toolCatalog');
    for (const surface of ['local', 'cloud'] as const) {
      const rendered = renderToolCatalog(surface);
      const bucketStart = rendered.indexOf(`**${UNGROUPED_LABEL}**`);
      const bucket = bucketStart < 0 ? '' : rendered.slice(bucketStart);
      // Registers must be findable under their own heading — a model scanning
      // for "Procurement" must not have to read a miscellaneous bucket.
      for (const registerTool of [
        'procurement',
        'coordination',
        'rfi',
        'risk',
        'submittal',
        'transmittal',
        'change_order',
        'contact',
      ]) {
        expect(
          bucket.includes(`_${registerTool}`) || bucket.includes(`${registerTool}(`),
          `${surface}: a ${registerTool} tool fell into "${UNGROUPED_LABEL}" — add its group label`
        ).toBe(false);
      }
    }
  });
});
