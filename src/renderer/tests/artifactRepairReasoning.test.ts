/**
 * v3.79.23 — the ONE bounded structural repair: truthful refusal codes and the
 * qualification reasoning pin.
 *
 * Two proven boundary defects are pinned here:
 *   1. An honest `{"error":"cannot_convert"}` reply was classified as
 *      `repair_parse_failed`. It is a deliberate refusal, not a malformed reply.
 *   2. The fixed-Medium qualification invoked repair, but the repair SUBCALL did
 *      not inherit the fixed effort. A "model X at fixed medium passed" claim is
 *      invalid unless every model call that produced it is accounted for.
 */

import { describe, expect, it } from 'vitest';
import { attemptStructuralRepair, type StructuralRepairInput } from '../lib/artifacts/repair';
import type { CloudChatOptions, CloudService } from '../lib/cloudProviderFactory';
import { runCapabilityVerification } from '../lib/atlasCapability/runner';

interface Recorded {
  prompt: string;
  options?: CloudChatOptions;
}

function fakeService(reply: string, opts: { reasoningEffort?: string | null; usage?: any } = {}) {
  const recorded: Recorded[] = [];
  const service: CloudService = {
    isConfigured: () => true,
    getProviderName: () => 'openrouter',
    getModel: () => 'openai/gpt-6-luna',
    async chat(prompt: string, _system?: string, options?: CloudChatOptions) {
      recorded.push({ prompt, options });
      return {
        response: reply,
        model: 'openai/gpt-6-luna',
        ...(opts.reasoningEffort !== undefined ? { reasoningEffort: opts.reasoningEffort } : {}),
        ...(opts.usage ? { usage: opts.usage } : {}),
      } as any;
    },
  } as unknown as CloudService;
  return { service, recorded };
}

const CANONICAL = JSON.stringify([{ id: 'b1', type: 'paragraph', text: 'Kanna' }]);
const CHANGED = JSON.stringify([{ id: 'b1', type: 'paragraph', text: 'Breytt' }]);

function draftInput(over: Partial<StructuralRepairInput> = {}): StructuralRepairInput {
  return {
    kind: 'draft',
    operation: 'create_artifact',
    structure: [{ mystery: { payload: 'Kanna' } }],
    baseline: [{ type: 'paragraph', text: 'Kanna' }],
    issues: ['block at index 0 has an unknown type "undefined"'],
    knownRows: new Map(),
    ...over,
  };
}

// ── Phase 7 — truthful repair refusal ────────────────────────────────────────

describe('truthful repair classification', () => {
  it('26. {"error":"cannot_convert"} is a hard refusal, not a parse failure', async () => {
    const { service } = fakeService(JSON.stringify({ error: 'cannot_convert' }), { reasoningEffort: 'low' });
    const out = await attemptStructuralRepair(draftInput({ service }));
    expect(out.ok).toBe(false);
    expect(out.code).toBe('repair_cannot_convert');
    expect(out.blocks).toBeUndefined();
    expect(out.rawReply).toContain('cannot_convert');
    // The refusal object is retained for the diagnostic, classified as such.
    expect(out.repairedStructure).toEqual({ error: 'cannot_convert' });
  });

  it('27. a malformed reply is still repair_parse_failed', async () => {
    const { service } = fakeService('I converted it, trust me.');
    const out = await attemptStructuralRepair(draftInput({ service }));
    expect(out.ok).toBe(false);
    expect(out.code).toBe('repair_parse_failed');
  });

  it('28. a valid repaired structure flows through as repair_ok', async () => {
    const { service } = fakeService(CANONICAL, { reasoningEffort: 'medium' });
    const out = await attemptStructuralRepair(draftInput({ service }));
    expect(out.ok).toBe(true);
    expect(out.code).toBe('repair_ok');
    expect(out.blocks?.[0]).toMatchObject({ type: 'paragraph', text: 'Kanna' });
  });

  it('29+30. a content-changing repair is refused and nothing is returned to execute', async () => {
    const { service } = fakeService(CHANGED);
    const out = await attemptStructuralRepair(draftInput({ service }));
    expect(out.ok).toBe(false);
    expect(out.code).toBe('repair_content_changed');
    expect(out.blocks).toBeUndefined();
  });
});

// ── Phase 10/11 — qualification reasoning pin + budget accounting ────────────

describe('repair reasoning inheritance and budget accounting', () => {
  it('32+33. a pinned override reaches the repair subcall and is reported', async () => {
    const { service, recorded } = fakeService(CANONICAL, {
      reasoningEffort: 'medium',
      usage: { prompt_tokens: 10, completion_tokens: 40, total_tokens: 50, reasoning_tokens: 7 },
    });
    const out = await attemptStructuralRepair(draftInput({ service, reasoningOverride: 'medium' }));
    expect(recorded[0].options?.reasoning).toEqual({ override: 'medium' });
    expect(out.requestedReasoning).toBe('medium');
    expect(out.effectiveReasoning).toBe('medium');
    expect(out.usage).toMatchObject({ completionTokens: 40, reasoningTokens: 7 });
    expect(out.budget?.desiredVisibleBudget).toBe(6000);
    expect(typeof out.budget?.effectiveTotalBudget).toBe('number');
    expect(out.budget?.effectiveTotalBudget).toBeGreaterThanOrEqual(6000);
  });

  it('34. without a qualification override, production sends no reasoning pin', async () => {
    const { service, recorded } = fakeService(CANONICAL, { reasoningEffort: null });
    const out = await attemptStructuralRepair(draftInput({ service }));
    expect(recorded[0].options?.reasoning).toBeUndefined();
    expect(out.requestedReasoning).toBeNull();
  });

  it('31. the capability runner pins the fixed effort into the primary call', async () => {
    const seen: Array<string | null | undefined> = [];
    const io = {
      offersArtifactTools: false,
      async complete(request: any) {
        seen.push(request.reasoning ?? undefined);
        return { text: 'OK', toolCalls: [], latencyMs: 1 };
      },
      async repair() {
        return { ok: false, code: 'repair_unavailable' as const, message: 'n/a', latencyMs: 0 };
      },
    };
    const service = {
      isConfigured: () => true,
      getProviderName: () => 'openrouter',
      getModel: () => 'openai/gpt-6-luna',
      chat: async () => ({ response: 'OK', model: 'openai/gpt-6-luna' }),
    } as unknown as CloudService;
    const record = await runCapabilityVerification({
      target: { provider: 'openrouter', model: 'openai/gpt-6-luna' },
      service,
      reasoning: { effort: 'medium' },
      only: ['conversation'],
      onlyCaseIds: ['conversation-basic'],
      __ioOverride: io as any,
    });
    expect(record).not.toBeNull();
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((r) => r === 'medium')).toBe(true);
  });
});
