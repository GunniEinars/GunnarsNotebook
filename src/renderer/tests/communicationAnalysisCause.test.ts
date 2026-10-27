/**
 * A failed mail analysis names its CAUSE — and a truncated reply is not retried.
 *
 * On the live mailbox every failing analysis had used exactly its 900-token
 * budget (a reasoning model at maximum effort), was recorded as "the reply was
 * not the expected JSON shape", and was retried with the identical request,
 * which was cut off the same way: two paid calls, one misleading error.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';

const cloud = vi.hoisted(() => ({ replies: [] as Array<{ response: string; usage?: { completion_tokens: number } }>, calls: 0 }));

vi.mock('../lib/cloudProviderFactory', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/cloudProviderFactory')>()),
  getCloudServiceWithFallback: () => ({
    chat: async () => {
      cloud.calls++;
      const next = cloud.replies.shift();
      if (!next) throw new Error('test queued no reply');
      return { model: 'm', ...next };
    },
  }),
}));
vi.mock('../lib/aiRouting', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/aiRouting')>()),
  cloudAvailable: () => true,
}));

import { analyzeCommunication, ANALYSIS_MAX_TOKENS } from '../lib/communications/analysis';
import { seedBatchCloudAuthorization } from './cloudConsentTestUtils';
import { revokeCloudConsent } from '../lib/cloudConsent';

const auth = seedBatchCloudAuthorization({ projectId: 'p1' });

const input = {
  kind: 'email' as const,
  subject: 'RE: Kjallari',
  body: 'Ekki þarf að bæta við hurð.',
  senderName: 'Jón Jónsson',
  senderEmail: 'jon@example.test',
  timestamp: Date.parse('2026-09-20T10:00:00Z'),
  projectId: 'p1',
  projectName: 'Verkefni',
  projectNr: '1',
  candidates: [],
  thread: [],
};

beforeEach(() => {
  cloud.replies = [];
  cloud.calls = 0;
});

describe('analysis failures name their cause', () => {
  it('a reply cut off at the output limit says so and is NOT retried', async () => {
    cloud.replies.push({ response: '{"summary":"Svar', usage: { completion_tokens: ANALYSIS_MAX_TOKENS } });
    const out = await analyzeCommunication(input, auth);
    expect(out.ok).toBe(false);
    if (!out.ok) {
      expect(out.error).toMatch(/cut off at the 900-token output limit/);
      expect(out.retryable).toBe(true);
    }
    expect(cloud.calls).toBe(1);
  });

  it('a wrong shape names the schema path, not the reply text', async () => {
    const bad = JSON.stringify({ summary: 'x', findings: [{ kind: 'decision', evidence: 'a', loop: null }] });
    cloud.replies.push({ response: bad, usage: { completion_tokens: 40 } }, { response: bad, usage: { completion_tokens: 40 } });
    const out = await analyzeCommunication(input, auth);
    expect(out.ok).toBe(false);
    if (!out.ok) {
      expect(out.error).toMatch(/not the expected JSON shape \(findings\.0\.loop: /);
      expect(out.error).not.toContain('decision');
    }
    expect(cloud.calls).toBe(2);
  });

  it('prose with no JSON is still retried once — and the retry can succeed', async () => {
    cloud.replies.push(
      { response: 'Hér er greiningin mín.', usage: { completion_tokens: 12 } },
      { response: JSON.stringify({ summary: 'Engin breyting.', findings: [] }), usage: { completion_tokens: 20 } },
    );
    const out = await analyzeCommunication(input, auth);
    expect(out.ok).toBe(true);
    expect(cloud.calls).toBe(2);
  });

  it('refuses to call the provider when the authorization is missing or revoked', async () => {
    const stale = seedBatchCloudAuthorization({ conversationId: 'revoked-analysis' });
    revokeCloudConsent({ conversationId: 'revoked-analysis' });
    const out = await analyzeCommunication(input, stale);
    expect(out.ok).toBe(false);
    expect(cloud.calls).toBe(0);
  });
});
