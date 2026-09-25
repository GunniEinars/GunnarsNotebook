/**
 * An action block with miscounted brackets is repaired, not lost (3.69.1).
 *
 * Found live (Gemini 3.1 Flash-Lite): "add a short section at the end" arrived
 * as an edit_artifact block ending `…}}]}]}}` — one stray `]`, one extra `}` —
 * and the turn ended with "_(Action could not be completed …)_". The next turn
 * then published the UNCHANGED version as Document 02.
 *
 * The repair touches STRUCTURE only: a closer that closes nothing open is
 * dropped, closers still owed are appended, string contents are never read as
 * brackets, and nothing is invented. The repaired call then goes through every
 * validation a well-formed one does.
 */

import { describe, expect, it } from 'vitest';
import { balanceJsonBrackets } from '../lib/atlasRuntime/actionFence';
import { agentController } from '../lib/agentController';

// Structure verbatim from the live reply (ids shortened).
const LIVE_BLOCK =
  '{"tool":"edit_artifact","args":{"id":"art_da85","targetName":"Framkvæmdaáætlun","summary":"Bætti við kafla um frágang og afhendingu.",' +
  '"ops":[{"op":"add","block":{"id":"blk_final","content":"# Frágangur og afhending\\nEftirfarandi atriði eru enn óstaðfest:\\n- Mælingar á gólfhalla.\\n- Staðfesting á burðarþoli (RFI-012)."}}]}]}}';

describe('balanceJsonBrackets', () => {
  it('repairs the live block into the call the model meant', () => {
    expect(() => JSON.parse(LIVE_BLOCK)).toThrow();
    const repaired = balanceJsonBrackets(LIVE_BLOCK);
    expect(repaired).not.toBeNull();
    const call = JSON.parse(repaired as string);
    expect(call.tool).toBe('edit_artifact');
    expect(call.args.ops).toHaveLength(1);
    expect(call.args.ops[0].block.content).toContain('# Frágangur og afhending');
  });

  it('leaves well-formed JSON alone (null: nothing to repair)', () => {
    expect(balanceJsonBrackets('{"tool":"read_artifact","args":{"id":"a"}}')).toBeNull();
  });

  it('never reads a bracket inside a string, and never changes string content', () => {
    const text = '{"tool":"edit_artifact","args":{"summary":"Lagfærði ]} og [{ í texta \\" ]"}}}';
    const repaired = balanceJsonBrackets(text) as string;
    expect(JSON.parse(repaired).args.summary).toBe('Lagfærði ]} og [{ í texta " ]');
  });

  it('appends the closers still owed', () => {
    const repaired = balanceJsonBrackets('{"tool":"edit_artifact","args":{"ops":[{"op":"delete_block","blockId":"b1"}') as string;
    expect(JSON.parse(repaired).args.ops[0].blockId).toBe('b1');
  });

  it('an unterminated string is not a bracket problem — no repair', () => {
    expect(balanceJsonBrackets('{"tool":"edit_artifact","args":{"summary":"óklárað')).toBeNull();
  });
});

describe('the action parser uses the repair', () => {
  it('the live reply dispatches one edit_artifact call instead of "Action could not be completed"', () => {
    const reply = '```action\n' + LIVE_BLOCK + '\n```\n\nDone — added the section.';
    const calls = (agentController as any).parseToolCalls(reply) as Array<{ name: string; args: any }>;
    expect(calls).toHaveLength(1);
    expect(calls[0].name).toBe('edit_artifact');
    expect(calls[0].args.ops[0].op).toBe('add');
  });
});
