/**
 * The read-only view behind the active-cloud-permission indicator.
 *
 * These are the property tests for `listActiveConversationGrants`. The rule it
 * must never break is the one the gate enforces: a grant covers EXACTLY its
 * conversation, project, provider, model and recipient list, and a request
 * grant is not a standing permission. The component/native tests prove the
 * indicator renders this; these prove which grants it is allowed to see.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import {
  CONVERSATION_GRANT_TTL_MS,
  __setCloudConsentClockForTests,
  buildCloudDispatchRequest,
  clearCloudConsent,
  getCloudConsentDiagnostics,
  listActiveConversationGrants,
  openCloudConsent,
  resolvePendingCloudConsent,
  revokeCloudConsent,
  type CloudRecipient,
  type CloudGrantScope,
} from '../lib/cloudConsent';

const RECIPIENTS: CloudRecipient[] = [
  { provider: 'openrouter', model: 'model-a', endpoint: 'openrouter' },
];

const baseInput = {
  provider: 'openrouter',
  cloudProvider: 'openrouter',
  cloudModel: 'model-a',
  recipients: RECIPIENTS,
  conversationId: 'conv-1',
  projectId: 'proj-1' as string | null,
  projectName: 'Project One',
  trigger: 'cloud_route' as const,
  surface: 'interactive' as const,
  content: 'hello',
  payload: [{ role: 'user', content: 'hello' }],
};

const scope = (over: Partial<CloudGrantScope> = {}): CloudGrantScope => ({
  provider: 'openrouter',
  cloudProvider: 'openrouter',
  cloudModel: 'model-a',
  recipients: RECIPIENTS,
  conversationId: 'conv-1',
  projectId: 'proj-1',
  ...over,
});

let clock = 1_000_000;

async function grantConversation(
  over: Partial<typeof baseInput> & { imageDataUrls?: string[] } = {}
) {
  const request = buildCloudDispatchRequest({ ...baseInput, ...over });
  const { resolution } = openCloudConsent(request);
  const conversationId = request.conversationId;
  expect(resolvePendingCloudConsent(conversationId, 'conversation')).toMatchObject({
    resolved: true,
    reason: 'granted-conversation',
  });
  await expect(resolution).resolves.toMatchObject({ granted: true });
  return request;
}

async function grantRequest(over: Partial<typeof baseInput> = {}) {
  const request = buildCloudDispatchRequest({ ...baseInput, ...over });
  const { resolution } = openCloudConsent(request);
  expect(resolvePendingCloudConsent(request.conversationId, 'request')).toMatchObject({
    resolved: true,
    reason: 'granted-request',
  });
  await expect(resolution).resolves.toMatchObject({ granted: true });
  return request;
}

beforeEach(() => {
  clearCloudConsent();
  clock = 1_000_000;
  __setCloudConsentClockForTests(() => clock);
});

describe('which grants the indicator may see', () => {
  it('sees nothing when no grant exists', () => {
    expect(listActiveConversationGrants(scope())).toEqual([]);
  });

  it('never treats a one-request grant as a standing permission', async () => {
    await grantRequest();
    expect(listActiveConversationGrants(scope())).toEqual([]);
    // The grant is still real; it is just not a conversation permission.
    expect(getCloudConsentDiagnostics().grants).toHaveLength(1);
  });

  it('returns the live conversation grant with its real expiry and no content', async () => {
    await grantConversation();
    const grants = listActiveConversationGrants(scope());
    expect(grants).toHaveLength(1);
    const grant = grants[0];
    expect(grant.provider).toBe('openrouter');
    expect(grant.cloudProvider).toBe('openrouter');
    expect(grant.cloudModel).toBe('model-a');
    expect(grant.conversationId).toBe('conv-1');
    expect(grant.projectId).toBe('proj-1');
    expect(grant.recipients).toEqual(RECIPIENTS);
    expect(grant.expiresAt).toBe(clock + CONVERSATION_GRANT_TTL_MS);
    // The view carries identifiers and a deadline, never content or a digest.
    expect(Object.keys(grant).sort()).toEqual(
      [
        'cloudModel',
        'cloudProvider',
        'conversationId',
        'createdAt',
        'expiresAt',
        'id',
        'projectId',
        'provider',
        'recipients',
      ].sort()
    );
  });

  it('does not match another project, conversation, provider, model, endpoint or recipient set', async () => {
    await grantConversation();
    expect(listActiveConversationGrants(scope({ projectId: 'proj-2' }))).toEqual([]);
    expect(listActiveConversationGrants(scope({ projectId: null }))).toEqual([]);
    expect(listActiveConversationGrants(scope({ conversationId: 'conv-2' }))).toEqual([]);
    expect(listActiveConversationGrants(scope({ provider: 'hybrid' }))).toEqual([]);
    expect(listActiveConversationGrants(scope({ cloudProvider: 'gemini' }))).toEqual([]);
    expect(listActiveConversationGrants(scope({ cloudModel: 'model-b' }))).toEqual([]);
    expect(
      listActiveConversationGrants(
        scope({
          recipients: [{ provider: 'openrouter', model: 'model-a', endpoint: 'changed' }],
        })
      )
    ).toEqual([]);
    // An added fallback changes the authorized destination set, exactly as it
    // would at dispatch time.
    expect(
      listActiveConversationGrants(
        scope({
          recipients: [
            ...RECIPIENTS,
            { provider: 'gemini', model: 'gemini-model', endpoint: 'gemini' },
          ],
        })
      )
    ).toEqual([]);
  });

  it('hides an expired grant without deleting it or extending it', async () => {
    await grantConversation();
    const [grant] = listActiveConversationGrants(scope());
    expect(grant.expiresAt).toBe(clock + CONVERSATION_GRANT_TTL_MS);

    clock += 5 * 60_000;
    const [stillLive] = listActiveConversationGrants(scope());
    expect(stillLive.expiresAt).toBe(grant.expiresAt);
    expect(listActiveConversationGrants(scope())).toHaveLength(1);

    clock = grant.expiresAt;
    expect(listActiveConversationGrants(scope())).toEqual([]);
    // Reading is not a cleanup pass: the expired row is still in the store.
    expect(getCloudConsentDiagnostics().grants).toHaveLength(1);
  });

  it('disappears after the existing revoke contract runs', async () => {
    await grantConversation();
    expect(listActiveConversationGrants(scope())).toHaveLength(1);
    expect(revokeCloudConsent({ conversationId: 'conv-1', projectId: 'proj-1' })).toBe(1);
    expect(listActiveConversationGrants(scope())).toEqual([]);
  });

  it('revoking one project never hides another project grant', async () => {
    await grantConversation();
    await grantConversation({ projectId: 'proj-2' });
    expect(revokeCloudConsent({ conversationId: 'conv-1', projectId: 'proj-1' })).toBe(1);
    expect(listActiveConversationGrants(scope())).toEqual([]);
    expect(listActiveConversationGrants(scope({ projectId: 'proj-2' }))).toHaveLength(1);
  });

  it('reports every matching grant, earliest expiry first', async () => {
    await grantConversation();
    clock += 10 * 60_000;
    await grantConversation();
    const grants = listActiveConversationGrants(scope());
    expect(grants).toHaveLength(2);
    expect(grants[0].expiresAt).toBeLessThan(grants[1].expiresAt);
  });

  it('hands the caller no reference into the store', async () => {
    await grantConversation();
    const [grant] = listActiveConversationGrants(scope());
    grant.recipients[0].model = 'tampered';
    grant.expiresAt = 0;
    const [fresh] = listActiveConversationGrants(scope());
    expect(fresh.recipients[0].model).toBe('model-a');
    expect(fresh.expiresAt).toBe(clock + CONVERSATION_GRANT_TTL_MS);
  });
});
