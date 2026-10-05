/**
 * Phase 7B — an explicit single-register mutation is not offered other
 * registers' mutation tools.
 *
 * "Lokaðu RFI-004" must not be offered `delete_risk` or `update_task`; the write
 * is provably about the RFI register. Reads stay broad so the target can still be
 * resolved. A multi-register request keeps both registers' tools. The executor
 * remains the final authority — this only stops the wrong tool being OFFERED.
 */

import { describe, it, expect } from 'vitest';
import { classifyTurn } from '../lib/atlasRuntime/intent';
import { selectTools, FLOOR_TOOLS, applySingleRegisterMutationConstraint } from '../lib/atlasRuntime/toolSelection';
import { getChatTools } from '../lib/toolSchemas';

const names = (tools: { function: { name: string } }[]) => tools.map((t) => t.function.name);

describe('applySingleRegisterMutationConstraint (via selectTools)', () => {
  it('an RFI write keeps RFI mutation tools and drops other registers', () => {
    const intent = classifyTurn('lokaðu RFI-004');
    expect(intent.verb).toBe('write');
    expect([...intent.registers]).toEqual(['rfi']);

    const sel = selectTools({ target: 'cloud', intent, available: getChatTools() });
    const n = names(sel.tools);

    expect(n).toContain('update_rfi');
    // Other registers' mutations are withdrawn...
    expect(n).not.toContain('delete_risk');
    expect(n).not.toContain('delete_task');
    expect(n).not.toContain('update_submittal');
    // ...but reads stay broad for resolution.
    expect(n).toContain('list_rfis');
    expect(n).toContain('list_tasks');
    expect(sel.dropped).toBeGreaterThan(0);
  });

  it('a task write drops the RFI/risk mutation tools', () => {
    const intent = classifyTurn('uppfærðu verkþáttinn');
    expect(intent.verb).toBe('write');
    expect([...intent.registers]).toEqual(['task']);

    const n = names(selectTools({ target: 'cloud', intent, available: getChatTools() }).tools);
    expect(n).toContain('update_task');
    expect(n).not.toContain('update_rfi');
    expect(n).not.toContain('update_risk');
  });

  it('a multi-register write keeps both registers (no narrowing)', () => {
    const intent = classifyTurn('lokaðu RFI-004 og búðu til verkþátt');
    expect(intent.registers.size).toBeGreaterThanOrEqual(2);

    const n = names(selectTools({ target: 'cloud', intent, available: getChatTools() }).tools);
    expect(n).toContain('update_rfi');
    expect(n).toContain('create_task');
  });

  it('a read turn is never narrowed by the mutation constraint', () => {
    const intent = classifyTurn('hvaða verkþættir eru opnir?');
    expect(intent.verb).toBe('read');
    const n = names(selectTools({ target: 'cloud', intent, available: getChatTools() }).tools);
    // Reads are not touched; their full catalogue is intact.
    expect(n).toContain('list_rfis');
    expect(n).toContain('list_risks');
  });

  it('the single-register constraint never removes a floor tool', () => {
    // The floor is a deliberate escape hatch (write-kind may still remove
    // create_* vs update_*, which is a separate, correct constraint).
    const synthetic = [
      ...FLOOR_TOOLS.map((name) => ({ type: 'function', function: { name, parameters: {} } })),
      { type: 'function', function: { name: 'delete_risk', parameters: {} } },
      { type: 'function', function: { name: 'create_submittal', parameters: {} } },
      { type: 'function', function: { name: 'list_risks', parameters: {} } },
    ] as any;
    const intent = { verb: 'write', registers: new Set(['rfi']) } as any;
    const { tools, removed } = applySingleRegisterMutationConstraint(synthetic, intent);
    const n = tools.map((t) => t.function.name);
    for (const f of FLOOR_TOOLS) expect(n, `floor tool ${f}`).toContain(f);
    expect(n).not.toContain('delete_risk');
    expect(n).not.toContain('create_submittal');
    expect(n).toContain('list_risks'); // read stays
    expect(removed).toEqual(['delete_risk', 'create_submittal']);
  });
});
