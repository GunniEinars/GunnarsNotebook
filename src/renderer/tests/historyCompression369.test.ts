/**
 * 3.69.1 — a claim correction must not reach the model through the ROLLING
 * SUMMARY either.
 *
 * `historyForModel` kept corrections out of the replayed turns, but history
 * compression built its summary prompt from EVERY entry — so after a long
 * conversation the correction came back as "Assistant: ⚠️ Correction: No tool
 * ran…" inside `[Earlier conversation summary: …]`, which is prepended to every
 * later system prompt. And the "keep recent" window counted corrections as
 * turns, pushing real user context out of the verbatim window.
 *
 * Driven through the real `AgentController` compression with the cloud service
 * captured, so the assertion is on the text a model would actually receive.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildCloudDispatchRequest,
  clearCloudConsent,
  openCloudConsent,
  resolvePendingCloudConsent,
} from '../lib/cloudConsent';

const summaryPrompts: string[] = [];

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: { invoke: async () => null, listen: async () => () => {} },
}));

vi.mock('../lib/cloudProviderFactory', async (importOriginal) => {
  const original = await importOriginal<any>();
  return {
    ...original,
    getCloudServiceWithFallback: () => ({
      isConfigured: () => true,
      getProviderName: () => 'test',
      getModel: () => 'synthetic-cloud-model',
      chat: async (prompt: string) => {
        summaryPrompts.push(prompt);
        return { response: '- Working on: plan' };
      },
    }),
  };
});

const correction = (n: number) => ({
  role: 'assistant' as const,
  kind: 'claim_correction' as const,
  content: `⚠️ Correction ${n}: No tool ran and nothing was changed — the answer above described an action that did not happen.`,
});

beforeEach(() => {
  summaryPrompts.length = 0;
  clearCloudConsent();
  // Compression is a background cloud request; it requires the explicit
  // conversation grant the UI produces. These cases are about what the summary
  // prompt CONTAINS, so authorize the conversation rather than the content.
  for (const conversationId of ['c1', 'c2']) {
    const req = buildCloudDispatchRequest({
      provider: 'openrouter',
      cloudProvider: 'test',
      cloudModel: 'synthetic-cloud-model',
      conversationId,
      projectId: null,
      trigger: 'history_compression',
      surface: 'headless',
      content: 'seed',
      payload: [{ role: 'user', content: 'seed' }],
    });
    const { pending } = openCloudConsent({ ...req, surface: 'interactive' });
    if (pending) resolvePendingCloudConsent(conversationId, 'conversation');
  }
});

describe('history compression', () => {
  it('never summarises a claim correction into the model-facing summary', async () => {
    const { useAiSettingsStore } = await import('../store/useAiSettingsStore');
    useAiSettingsStore.setState({ aiProvider: 'openrouter' } as any);
    const { agentController } = await import('../lib/agentController');
    const context: any = {
      conversationId: 'c1',
      history: [
        { role: 'user', kind: 'user', content: 'Lokaðu RFI-004' },
        { role: 'assistant', kind: 'assistant', content: 'Done — closed RFI #1024.' },
        correction(1),
        { role: 'user', kind: 'user', content: 'Hvað með áhætturnar?' },
        { role: 'assistant', kind: 'assistant', content: 'Þrjár eru opnar.' },
        correction(2),
        { role: 'user', kind: 'user', content: 'Og RFI-031?' },
        { role: 'assistant', kind: 'assistant', content: 'Bíður svars.' },
        { role: 'user', kind: 'user', content: 'Takk' },
        { role: 'assistant', kind: 'assistant', content: 'Ekkert mál.' },
      ],
    };
    await (agentController as any)._doCompressOldHistory(context, 4);
    expect(summaryPrompts).toHaveLength(1);
    expect(summaryPrompts[0]).not.toMatch(/Correction/);
    expect(summaryPrompts[0]).toContain('Lokaðu RFI-004');
  });

  it('keeps the last N MODEL-VISIBLE entries verbatim — a correction does not cost a real turn', async () => {
    const { useAiSettingsStore } = await import('../store/useAiSettingsStore');
    useAiSettingsStore.setState({ aiProvider: 'openrouter' } as any);
    const { agentController } = await import('../lib/agentController');
    const context: any = {
      conversationId: 'c2',
      history: [
        { role: 'user', kind: 'user', content: 'u1' },
        { role: 'assistant', kind: 'assistant', content: 'a1' },
        { role: 'user', kind: 'user', content: 'u2' },
        { role: 'assistant', kind: 'assistant', content: 'a2' },
        correction(3),
        { role: 'user', kind: 'user', content: 'u3' },
        { role: 'assistant', kind: 'assistant', content: 'a3' },
      ],
    };
    await (agentController as any)._doCompressOldHistory(context, 4);
    const visible = context.history.filter((h: any) => h.kind !== 'claim_correction').map((h: any) => h.content);
    expect(visible).toEqual(['u2', 'a2', 'u3', 'a3']);
    // The correction is still stored for the user and the audit.
    expect(context.history.some((h: any) => h.kind === 'claim_correction')).toBe(true);
  });
});
