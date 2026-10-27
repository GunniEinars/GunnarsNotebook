/**
 * B2 final authorization correction — the regressions that must not return.
 *
 * These are policy/boundary tests: they drive the REAL consent store, the REAL
 * egress helper and the REAL fallback wrapper. Provider HTTP is never reached
 * (a refused recipient throws before any adapter call), so no key or network is
 * required.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';

const projectState = vi.hoisted(() => ({
  projects: [
    { id: 'aaaaaaaa-0000-4000-8000-00000000000a', name: 'Project A', projectNr: 'A1', status: 'active' },
    { id: 'bbbbbbbb-0000-4000-8000-00000000000b', name: 'Project B', projectNr: 'B1', status: 'active' },
  ],
}));

vi.mock('../lib/tauriAdapter', () => ({
  tauriAdapter: {
    invoke: vi.fn(async (command: string) =>
      command === 'project:list' ? projectState.projects : []
    ),
    listen: vi.fn(async () => () => {}),
  },
}));

import {
  authorizeCloudDispatch,
  buildCloudDispatchRequest,
  clearCloudConsentForConversation,
  getPendingCloudConsent,
  grantBackgroundCloudConsent,
  mayCompressHistoryInCloud,
  openCloudConsent,
  resolvePendingCloudConsent,
  revokeCloudConsent,
  CONVERSATION_GRANT_TTL_MS,
  type CloudDispatchRequest,
  type CloudRecipient,
} from '../lib/cloudConsent';
import {
  cloudDispatchRecipients,
  cloudEndpointIdentity,
} from '../lib/cloudDestination';
import { getCloudServiceWithFallback } from '../lib/cloudProviderFactory';
import { useAiSettingsStore } from '../store/useAiSettingsStore';
import {
  cloudEgressResultMismatch,
  enforceCloudEgressScope,
} from '../lib/toolExecutor';

const A = 'aaaaaaaa-0000-4000-8000-00000000000a';
const B = 'bbbbbbbb-0000-4000-8000-00000000000b';

const RECIPIENTS: CloudRecipient[] = [
  { provider: 'openrouter', model: 'model-one', endpoint: 'openrouter' },
];

function request(overrides: Partial<{
  conversationId: string;
  projectId: string | null;
  trigger: CloudDispatchRequest['trigger'];
  content: string;
  payload: Array<{ role: string; content: string }>;
  recipients: CloudRecipient[];
}> = {}): CloudDispatchRequest {
  return buildCloudDispatchRequest({
    provider: 'hybrid',
    cloudProvider: 'openrouter',
    cloudModel: 'model-one',
    recipients: overrides.recipients ?? RECIPIENTS,
    conversationId: overrides.conversationId ?? 'conv-a',
    projectId: overrides.projectId === undefined ? A : overrides.projectId,
    trigger: overrides.trigger ?? 'cloud_route',
    surface: 'interactive',
    content: overrides.content ?? 'close the RFI',
    payload: overrides.payload ?? [{ role: 'user', content: 'close the RFI' }],
  });
}

async function grant(
  req: CloudDispatchRequest,
  scope: 'request' | 'conversation' = 'request'
): Promise<void> {
  const { pending, resolution } = openCloudConsent(req);
  expect(pending).not.toBeNull();
  resolvePendingCloudConsent(req.conversationId, scope);
  const result = await resolution;
  expect(result.granted).toBe(true);
}

beforeEach(() => {
  useAiSettingsStore.setState({
    aiProvider: 'hybrid',
    cloudProvider: 'openrouter',
    customEndpointUrl: '',
  });
});

describe('B2 HIGH-1 — follow-up authorization', () => {
  it('a request grant does not authorize a follow-up with changed tool results', async () => {
    const initial = request({ conversationId: 'follow-1' });
    await grant(initial, 'request');
    expect(authorizeCloudDispatch(initial).allowed).toBe(true);

    const followUp = request({
      conversationId: 'follow-1',
      trigger: 'follow_up',
      content: 'close the RFI\n\ntool result from another project',
      payload: [
        { role: 'system', content: 'system' },
        { role: 'user', content: 'tool result from another project' },
      ],
    });
    const decision = authorizeCloudDispatch(followUp);
    expect(decision.allowed).toBe(false);
    // Interactive: it may ask for the expanded payload.
    expect(decision.allowed === false && decision.requiresConsent).toBe(true);
  });

  it('an explicit conversation grant DOES cover the follow-up (same scope)', async () => {
    const initial = request({ conversationId: 'follow-2' });
    await grant(initial, 'conversation');
    const followUp = request({
      conversationId: 'follow-2',
      trigger: 'follow_up',
      content: 'different tool results',
      payload: [{ role: 'user', content: 'different tool results' }],
    });
    expect(authorizeCloudDispatch(followUp).allowed).toBe(true);
  });

  it('a follow-up for a different project is refused even under a conversation grant', async () => {
    const initial = request({ conversationId: 'follow-3', projectId: A });
    await grant(initial, 'conversation');
    const otherProject = request({
      conversationId: 'follow-3',
      projectId: B,
      trigger: 'follow_up',
      content: 'Project B rows',
      payload: [{ role: 'user', content: 'Project B rows' }],
    });
    expect(authorizeCloudDispatch(otherProject).allowed).toBe(false);
  });

  it('history compression requires the conversation scope, not merely a matching payload', async () => {
    const initial = request({ conversationId: 'compress-1', projectId: A });
    await grant(initial, 'request');
    const matchingRequestGrant = authorizeCloudDispatch(
      request({
        conversationId: 'compress-1',
        projectId: A,
        trigger: 'history_compression',
        content: 'close the RFI',
        payload: [{ role: 'user', content: 'close the RFI' }],
      })
    );
    expect(matchingRequestGrant.allowed).toBe(true);
    // The payload happened to match, but it is still a one-request grant.
    expect(mayCompressHistoryInCloud(matchingRequestGrant)).toBe(false);

    const conversation = request({ conversationId: 'compress-2', projectId: A });
    await grant(conversation, 'conversation');
    expect(
      mayCompressHistoryInCloud(
        authorizeCloudDispatch(
          request({
            conversationId: 'compress-2',
            projectId: A,
            trigger: 'history_compression',
            content: 'the whole thread',
            payload: [{ role: 'user', content: 'the whole thread' }],
          })
        )
      )
    ).toBe(true);
  });
});

describe('B2 HIGH-1 — cross-project egress is blocked BEFORE execution', () => {
  const ctx = { cloudEgressProjectId: A };

  it('refuses a read that names another project', async () => {
    const blocked = await enforceCloudEgressScope(
      { name: 'list_tasks', args: { projectId: B } },
      ctx
    );
    expect(blocked).not.toBeNull();
    expect(blocked!.metadata?.notApplied).toBe(true);
  });

  it('binds a project-scoped read with no project to the authorized project', async () => {
    const call = { name: 'list_tasks', args: {} as Record<string, unknown> };
    const blocked = await enforceCloudEgressScope(call, ctx);
    expect(blocked).toBeNull();
    expect(call.args.projectId).toBe(A);
  });

  it('refuses a portfolio-wide read under a project-scoped grant', async () => {
    const blocked = await enforceCloudEgressScope({ name: 'list_projects', args: {} }, ctx);
    expect(blocked).not.toBeNull();
    expect(blocked!.metadata?.notApplied).toBe(true);
  });

  it('refuses a result that turns out to belong to another project', () => {
    const blocked = cloudEgressResultMismatch(
      { content: 'Project B task', metadata: { projectId: B } },
      ctx
    );
    expect(blocked).not.toBeNull();
    expect(blocked!.metadata?.notApplied).toBe(true);
  });
});

describe('B2 Phase 3 — recipient binding (provider / model / endpoint)', () => {
  it('a fallback call constrained to a different provider/model refuses before dispatch', async () => {
    const service = getCloudServiceWithFallback({
      allowedRecipients: [
        { provider: 'gemini', model: 'not-the-live-model', endpoint: 'gemini' },
      ],
    });
    await expect(service.chat('hello')).rejects.toThrow(/does not match/i);
  });

  it('a custom endpoint change produces a different identity and does not inherit consent', async () => {
    useAiSettingsStore.setState({ customEndpointUrl: 'https://one.example/v1' });
    const first = cloudEndpointIdentity('openai-compatible');
    expect(first).toContain('one.example');

    const reqA = buildCloudDispatchRequest({
      provider: 'hybrid',
      cloudProvider: 'openai-compatible',
      cloudModel: 'm',
      recipients: [{ provider: 'openai-compatible', model: 'm', endpoint: first }],
      conversationId: 'endpoint-1',
      projectId: A,
      trigger: 'cloud_route',
      surface: 'interactive',
      content: 'content',
      payload: [{ role: 'user', content: 'content' }],
    });
    const { pending, resolution } = openCloudConsent(reqA);
    expect(pending).not.toBeNull();
    resolvePendingCloudConsent('endpoint-1', 'request');
    expect((await resolution).granted).toBe(true);

    useAiSettingsStore.setState({ customEndpointUrl: 'https://two.example/v1' });
    const second = cloudEndpointIdentity('openai-compatible');
    expect(second).not.toBe(first);
    const reqB = buildCloudDispatchRequest({
      provider: 'hybrid',
      cloudProvider: 'openai-compatible',
      cloudModel: 'm',
      recipients: [{ provider: 'openai-compatible', model: 'm', endpoint: second }],
      conversationId: 'endpoint-1',
      projectId: A,
      trigger: 'cloud_route',
      surface: 'interactive',
      content: 'content',
      payload: [{ role: 'user', content: 'content' }],
    });
    expect(authorizeCloudDispatch(reqB).allowed).toBe(false);
  });

  it('the configured recipient list includes the primary and only configured backups', () => {
    const recipients = cloudDispatchRecipients();
    expect(recipients.length).toBeGreaterThanOrEqual(1);
    expect(recipients[0].provider).toBe('openrouter');
  });
});

describe('B2 HIGH-2 / Phase 4 — grant lifecycle', () => {
  it('a conversation grant expires', async () => {
    const req = request({ conversationId: 'expire-1' });
    await grant(req, 'conversation');
    expect(
      authorizeCloudDispatch(req, Date.now() + CONVERSATION_GRANT_TTL_MS + 1).allowed
    ).toBe(false);
  });

  it('revocation stops the next dispatch', async () => {
    const req = request({ conversationId: 'revoke-1' });
    await grant(req, 'conversation');
    expect(revokeCloudConsent({ conversationId: 'revoke-1' })).toBeGreaterThan(0);
    expect(authorizeCloudDispatch(req).allowed).toBe(false);
  });

  it('Clear chat closes a pending prompt, so no stale bar can grant for the erased thread', async () => {
    const req = request({ conversationId: 'clear-1' });
    const { pending, resolution } = openCloudConsent(req);
    expect(pending).not.toBeNull();
    clearCloudConsentForConversation('clear-1');
    expect(getPendingCloudConsent('clear-1')).toBeNull();
    expect(await resolution).toMatchObject({ granted: false, reason: 'cancelled' });
  });

  it('a background batch grant is request-scoped and cannot be minted for a chat surface', () => {
    const background = buildCloudDispatchRequest({
      provider: 'hybrid',
      cloudProvider: 'openrouter',
      cloudModel: 'model-one',
      recipients: RECIPIENTS,
      conversationId: 'background-1',
      projectId: null,
      trigger: 'communications_analysis',
      surface: 'background',
      content: 'batch',
      payload: [{ role: 'user', content: 'batch' }],
    });
    expect(grantBackgroundCloudConsent(background)).not.toBeNull();
    expect(grantBackgroundCloudConsent({ ...background, surface: 'interactive' })).toBeNull();
  });
});
