/**
 * 3.79.22 — production and the Atlas compatibility verifier read action output
 * through ONE structural parser (`atlasRuntime/actionBlockParser.ts`).
 *
 * The parity contract, and the two asymmetries this suite closes:
 *
 *   • the verifier used to OMIT the inline `name(arg=value)` strategy production
 *     runs. Production dispatches that shape (gated by its own tool list), so the
 *     verifier must see it too — gated by its OWN explicit allowlist so an
 *     arbitrary prose-derived token cannot become a dispatch;
 *   • the verifier used to ADD a bare-nested-object fallback production does not
 *     have, so it could report a model VERIFIED on syntax the app would never act
 *     on. Removed.
 *
 * After tool-name authorization is factored out, for equivalent allowed names and
 * the same model output the two parsers return equivalent candidate calls. The
 * only remaining difference is authorization, and as of the 3.79.22 follow-up the
 * verifier's list is EXACTLY the advertised catalogue (the synthetic
 * `read_probe_fact` was removed), proved explicitly below.
 *
 * The suite drives the REAL production dispatch path (`agentController`) and the
 * REAL verifier (`parseActionBlocks`) over the same inputs, and reconstructs the
 * pre-3.79.22 verifier to prove these tests are not vacuous.
 */

import { describe, expect, it } from 'vitest';
import { agentController } from '../lib/agentController';
import { parseActionBlocks } from '../lib/atlasCapability/probes';
import { parseActionBlockToolCalls, toolArgsOf } from '../lib/atlasRuntime/actionBlockParser';
import { maskForeignNamedFences, parseActionFences } from '../lib/atlasRuntime/actionFence';

function productionCalls(content: string): Array<{ name: string; args: Record<string, unknown> }> {
  return (agentController as any).parseToolCalls(content).map((call: any) => ({
    name: call.name,
    args: call.args,
  }));
}

/** The verifier's reading, in the production shape (name + args, no id). */
function verifierCalls(content: string) {
  return parseActionBlocks(content);
}

// The live, bracket-miscounted edit block (structure verbatim, ids shortened).
const REPAIRABLE_EDIT =
  '{"tool":"edit_artifact","args":{"id":"art_da85","targetName":"Framkvæmd","summary":"Bætti við kafla.",' +
  '"ops":[{"op":"add","block":{"id":"blk_final","content":"# Frágangur"}}]}]}}';

const REALISTIC_CREATE =
  '{"tool":"create_artifact","args":{"projectId":"probe-project-7319","title":"Framkvæmdaáætlun",' +
  '"artifactType":"execution_plan","blocks":[{"id":"b1","type":"heading","level":2,"text":"Undirbúningur"},' +
  '{"id":"b2","type":"paragraph","text":"Framkvæmd"}]}}';

const REALISTIC_EDIT =
  '{"tool":"edit_artifact","args":{"ops":[{"op":"replace_block","blockId":"p_intro",' +
  '"block":{"id":"p_intro","type":"paragraph","text":"Þetta prófunarskjöl er í vinnslu."}}]}}';

/**
 * Shapes built from REAL advertised tool names — production and the verifier must
 * return EQUIVALENT calls for every one of these.
 */
const PARITY_SHAPES: string[] = [
  // 1. The canonical nested action block.
  '```action\n{"tool":"list_tasks","args":{"projectId":"p"}}\n```',
  // 2. The name alias.
  '```json\n{"name":"list_rfis","args":{"projectId":"p"}}\n```',
  // 3. A register update in a `tool` fence.
  '```tool\n{"tool":"update_rfi","args":{"rfiNo":"RFI-004","status":"closed"}}\n```',
  // 4. Multiple calls in one fenced array.
  '```action\n[{"tool":"list_tasks","args":{"projectId":"p"}},{"tool":"list_rfis","args":{"projectId":"p"}}]\n```',
  // 5. A bare FLAT object outside any fence (production reads flat, not nested).
  '{"tool":"list_tasks","projectId":"p"}',
  // 6. A bare array outside any fence.
  '[{"tool":"list_tasks","args":{"projectId":"p"}}]',
  // 7. A wrapped create in an `artifact` fence.
  '```artifact\n{"tool":"create_artifact","args":{"title":"T","blocks":[{"type":"paragraph","text":"x"}]}}\n```',
  // 8. GAP 1 — a BARE artifact document in an `artifact` fence.
  '```artifact\n{"title":"T","artifactType":"freeform_professional","blocks":[{"type":"paragraph","text":"x"}]}\n```',
  // 9. GAP 2 — structurally repairable JSON.
  '```action\n' + REPAIRABLE_EDIT + '\n```',
  // 10. GAP 3a — arguments serialised as a JSON STRING.
  '```action\n' + JSON.stringify({ tool: 'list_tasks', args: JSON.stringify({ projectId: 'p' }) }) + '\n```',
  // 11. GAP 3b — arguments written FLAT beside the envelope, inside a fence.
  '```action\n{"tool":"list_tasks","projectId":"p"}\n```',
  // 12. Several action fences in one reply, read in order.
  '```action\n{"tool":"list_tasks","args":{"projectId":"p"}}\n```\ntext\n```json\n{"tool":"list_rfis","args":{"projectId":"p"}}\n```',
  // 16. A realistic create_artifact document.
  '```artifact\n' + REALISTIC_CREATE + '\n```',
  // 17. A realistic edit artifact call.
  '```action\n' + REALISTIC_EDIT + '\n```',
];

/** Shapes NEITHER parser may read as a dispatch (for equivalent gates). */
const NOT_DISPATCHED_SHAPES: string[] = [
  'Ég myndi nota list_tasks.',
  '',
  // A foreign named fence is documentation, not a dispatch.
  '```sql\n{"tool":"list_tasks","args":{"projectId":"p"}}\n```',
  // Unrecoverably malformed JSON inside an action fence.
  '```action\n{"tool": "list_tasks", "args": { boom\n```',
  // An `action`/`json` fence body with no tool name is NOT the artifact case.
  '```action\n{"title":"x","blocks":[{"type":"paragraph","text":"y"}]}\n```',
  '```json\n{"title":"x","blocks":[{"type":"paragraph","text":"y"}]}\n```',
];

describe('3.79.22 — structural parity over real tool names', () => {
  for (const shape of PARITY_SHAPES) {
    it(`parity: ${shape.slice(0, 60).replace(/\n/g, '\\n')}`, () => {
      const production = productionCalls(shape);
      const verifier = verifierCalls(shape);
      // Production must actually dispatch it — otherwise the fixture is vacuous.
      expect(production.length).toBeGreaterThan(0);
      expect(verifier).toEqual(production);
    });
  }

  for (const shape of NOT_DISPATCHED_SHAPES) {
    it(`neither parser dispatches: ${shape.slice(0, 60).replace(/\n/g, '\\n') || '<empty>'}`, () => {
      expect(verifierCalls(shape)).toEqual([]);
      expect(productionCalls(shape)).toEqual([]);
    });
  }

  it('no production dispatch is dropped by the verifier (subset direction)', () => {
    for (const shape of PARITY_SHAPES) {
      const production = productionCalls(shape);
      for (const call of production) {
        expect(verifierCalls(shape)).toContainEqual(call);
      }
    }
  });
});

describe('3.79.22 — the three confirmed false negatives, pinned explicitly', () => {
  it('GAP 1: a bare artifact document in an ```artifact fence becomes create_artifact', () => {
    const shape =
      '```artifact\n{"title":"Úttekt","artifactType":"checklist","blocks":[{"type":"heading","text":"Skrá"}]}\n```';
    const calls = verifierCalls(shape);
    expect(calls).toHaveLength(1);
    expect(calls[0].name).toBe('create_artifact');
    expect(calls[0].args.title).toBe('Úttekt');
    expect(Array.isArray(calls[0].args.blocks)).toBe(true);
    // And production agrees, byte-for-byte.
    expect(calls).toEqual(productionCalls(shape));
  });

  it('GAP 2: the verifier repairs a bracket-miscounted block that production dispatches', () => {
    const shape = '```action\n' + REPAIRABLE_EDIT + '\n```';
    const calls = verifierCalls(shape);
    expect(calls).toHaveLength(1);
    expect(calls[0].name).toBe('edit_artifact');
    expect(calls).toEqual(productionCalls(shape));
  });

  it('GAP 3: arguments as a JSON string, and flat beside the envelope, are read', () => {
    const asString = '```action\n' + JSON.stringify({ tool: 'list_tasks', args: JSON.stringify({ projectId: 'p' }) }) + '\n```';
    expect(verifierCalls(asString)).toEqual([{ name: 'list_tasks', args: { projectId: 'p' } }]);
    const flat = '```action\n{"tool":"list_tasks","projectId":"p"}\n```';
    expect(verifierCalls(flat)).toEqual([{ name: 'list_tasks', args: { projectId: 'p' } }]);
  });

  it('the artifact fence is required for the bare-document reading', () => {
    for (const fence of ['action', 'json', 'tool']) {
      expect(verifierCalls('```' + fence + '\n{"title":"x","blocks":[{"type":"paragraph","text":"y"}]}\n```')).toEqual(
        [],
      );
    }
  });
});

describe('3.79.22 — the inline strategy is shared, gated by each caller', () => {
  it('production and the verifier both read an inline real-tool call', () => {
    const inline = 'nota list_tasks(projectId=p)';
    expect(productionCalls(inline)).toEqual([{ name: 'list_tasks', args: { projectId: 'p' } }]);
    expect(verifierCalls(inline)).toEqual([{ name: 'list_tasks', args: { projectId: 'p' } }]);
  });

  it('the verifier no longer reads an inline off-catalogue probe-tool call', () => {
    // 3.79.22 follow-up: the synthetic `read_probe_fact` was the one name the
    // verifier could read that production could not, and it made the generic
    // `tool_use` measurement depend on a tool the app does not expose. It is
    // removed from the allowlist — the verifier's list is now exactly the
    // advertised catalogue, so this shape is NO action for BOTH parsers.
    const inline = 'nota read_probe_fact(key=greidsluskil)';
    expect(verifierCalls(inline)).toEqual([]);
    expect(productionCalls(inline)).toEqual([]);
  });

  it('an arbitrary prose-derived name is never accepted (explicit allowlist)', () => {
    expect(verifierCalls('ég myndi kalla banana(foo=bar)')).toEqual([]);
    expect(verifierCalls('nota somethingmadeup(x=1)')).toEqual([]);
  });

  it('the shared orchestrator runs the inline strategy for any gate (no silent opt-out)', () => {
    const inline = 'nota list_tasks(projectId=p)';
    expect(
      parseActionBlockToolCalls(inline, { isValidToolName: (n) => n === 'list_tasks' }).calls,
    ).toEqual([{ name: 'list_tasks', args: { projectId: 'p' } }]);
    // A gate that rejects the name yields nothing — the gate, not the strategy.
    expect(parseActionBlockToolCalls(inline, { isValidToolName: () => false }).calls).toEqual([]);
  });
});

describe('3.79.22 — authorization stays context-specific', () => {
  it('an off-catalogue synthetic probe tool is authorized by NEITHER parser', () => {
    // The historical defect this release removes: the verifier used to authorize
    // `read_probe_fact`. It no longer does; the allowlist is the advertised
    // catalogue.
    const fenced = '```action\n{"tool":"read_probe_fact","args":{"key":"greidsluskil"}}\n```';
    expect(productionCalls(fenced)).toEqual([]);
    expect(verifierCalls(fenced)).toEqual([]);
  });

  it('an unadvertised / unknown tool name is read by NEITHER parser', () => {
    const fenced = '```action\n{"tool":"definitely_not_a_real_tool","args":{}}\n```';
    expect(productionCalls(fenced)).toEqual([]);
    expect(verifierCalls(fenced)).toEqual([]);
  });
});

describe('3.79.22 — the verifier adds NO structural strategy production lacks', () => {
  it('an unfenced bare object with a nested args wrapper is read by NEITHER parser', () => {
    // The old verifier recovered this with a string-aware fallback production
    // never had; that is the false-positive route this release removes. It is a
    // well-formed object, so it is NO_ACTION, not a malformed one.
    const shape = '{"tool":"list_tasks","args":{"projectId":"p"}}';
    expect(productionCalls(shape)).toEqual([]);
    expect(verifierCalls(shape)).toEqual([]);
  });
});

describe('3.79.22 — non-vacuity against the pre-3.79.22 verifier', () => {
  /**
   * The verifier as it existed before this release, reconstructed verbatim from
   * the v3.79.21 source: strict `JSON.parse` per recognised fence, no bracket
   * repair, no inline strategy, plus a string-aware bare-object fallback. Feeding
   * the parity corpus through BOTH proves the corrected expectations are not
   * vacuous — the old verifier really did return different answers here.
   */
  function legacyVerifierCalls(content: string): Array<{ name: string; args: Record<string, unknown> }> {
    const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
    const push = (value: unknown) => {
      if (!value || typeof value !== 'object') return;
      const any = value as any;
      const name = typeof any.tool === 'string' ? any.tool : typeof any.name === 'string' ? any.name : '';
      if (!name) return;
      const args = any.args && typeof any.args === 'object' ? (any.args as Record<string, unknown>) : {};
      calls.push({ name, args });
    };
    const balanced = (text: string): unknown | null => {
      let candidates = 12;
      for (let start = text.indexOf('{'); start !== -1 && candidates > 0; start = text.indexOf('{', start + 1)) {
        candidates--;
        let depth = 0;
        let inString = false;
        let escaped = false;
        let end = -1;
        for (let i = start; i < text.length; i++) {
          const ch = text[i];
          if (escaped) { escaped = false; continue; }
          if (ch === '\\') { escaped = true; continue; }
          if (ch === '"') { inString = !inString; continue; }
          if (inString) continue;
          if (ch === '{') depth++;
          else if (ch === '}') { depth--; if (depth === 0) { end = i; break; } }
        }
        if (end === -1) continue;
        try {
          const parsed = JSON.parse(text.slice(start, end + 1));
          if (parsed && typeof parsed === 'object') return parsed;
        } catch { /* keep scanning */ }
      }
      return null;
    };
    const outside = maskForeignNamedFences(content);
    for (const block of parseActionFences(content)) {
      const body = block.body.trim();
      try {
        const parsed = JSON.parse(body);
        if (Array.isArray(parsed)) parsed.forEach(push);
        else push(parsed);
        continue;
      } catch { /* not JSON as a whole */ }
      const recovered = balanced(body);
      if (recovered) push(recovered);
    }
    if (calls.length === 0) {
      const recovered = balanced(outside);
      if (recovered) push(recovered);
    }
    return calls;
  }

  it('the OLD verifier missed the bare-artifact shape (GAP 1 would have failed)', () => {
    const shape = '```artifact\n{"title":"Úttekt","artifactType":"checklist","blocks":[{"type":"heading","text":"Skrá"}]}\n```';
    expect(legacyVerifierCalls(shape)).toEqual([]);
    expect(verifierCalls(shape)).toEqual([{ name: 'create_artifact', args: expect.objectContaining({ title: 'Úttekt' }) }]);
  });

  it('the OLD verifier ACCEPTED the verifier-only bare nested object (the false positive removed)', () => {
    const shape = '{"tool":"list_tasks","args":{"projectId":"p"}}';
    expect(legacyVerifierCalls(shape)).toEqual([{ name: 'list_tasks', args: { projectId: 'p' } }]);
    // …and the corrected verifier does not, because production does not.
    expect(verifierCalls(shape)).toEqual([]);
    expect(productionCalls(shape)).toEqual([]);
  });

  it('the OLD verifier missed the inline strategy production runs', () => {
    const inline = 'nota list_tasks(projectId=p)';
    expect(legacyVerifierCalls(inline)).toEqual([]);
    expect(verifierCalls(inline)).toEqual([{ name: 'list_tasks', args: { projectId: 'p' } }]);
    expect(productionCalls(inline)).toEqual([{ name: 'list_tasks', args: { projectId: 'p' } }]);
  });
});

describe('3.79.22 — the shared parser module', () => {
  it('toolArgsOf accepts the nested, string and flat shapes', () => {
    expect(toolArgsOf({ tool: 'x', args: { a: 1 } })).toEqual({ a: 1 });
    expect(toolArgsOf({ tool: 'x', args: '{"a":1}' })).toEqual({ a: 1 });
    expect(toolArgsOf({ tool: 'x', a: 1 })).toEqual({ a: 1 });
    // An unrecognised string is not arguments — fall back to the flat read.
    expect(toolArgsOf({ tool: 'x', args: 'not json', a: 1 })).toEqual({ a: 1 });
  });
});
