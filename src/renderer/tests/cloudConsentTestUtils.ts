/**
 * Test-only convenience for suites whose SUBJECT is not cloud consent.
 *
 * It uses the REAL policy API (a pending prompt resolved to the explicit
 * conversation scope), so the controller still takes the real authorization
 * path; it only saves each suite from re-creating the request object. Consent
 * suites themselves must NOT use this helper — they drive the bar and the
 * failure paths directly.
 */
import {
  buildCloudDispatchRequest,
  grantBackgroundCloudConsent,
  openCloudConsent,
  resolvePendingCloudConsent,
  type CloudRecipient,
  type TurnCloudAuthorization,
} from '../lib/cloudConsent';

export function seedConversationCloudConsent(
  conversationId: string,
  projectId: string | null,
  options: { provider?: string; cloudProvider?: string; cloudModel?: string } = {}
): void {
  const req = buildCloudDispatchRequest({
    provider: options.provider ?? 'openrouter',
    cloudProvider: options.cloudProvider ?? 'openrouter',
    cloudModel: options.cloudModel ?? 'synthetic-cloud-model',
    conversationId,
    projectId,
    trigger: 'cloud_route',
    surface: 'interactive',
    content: 'test consent seed',
    payload: [{ role: 'user', content: 'test consent seed' }],
  });
  const { pending } = openCloudConsent(req);
  if (pending) resolvePendingCloudConsent(conversationId, 'conversation');
}

/**
 * A live, request-scoped grant for a direct pipeline/analysis unit test.
 *
 * Direct-call suites exercise the analysis function without the tool path, so
 * they must still present a real authorization. This mints one through the
 * same policy API (background surface, bounded TTL), never a bypass flag.
 */
export function seedBatchCloudAuthorization(
  options: {
    conversationId?: string;
    projectId?: string | null;
    recipients?: CloudRecipient[];
    provider?: string;
    cloudProvider?: string;
    cloudModel?: string;
  } = {}
): TurnCloudAuthorization {
  const cloudProvider = options.cloudProvider ?? 'openrouter';
  const cloudModel = options.cloudModel ?? 'synthetic-cloud-model';
  const req = buildCloudDispatchRequest({
    provider: options.provider ?? 'openrouter',
    cloudProvider,
    cloudModel,
    recipients:
      options.recipients ??
      [{ provider: cloudProvider, model: cloudModel, endpoint: cloudProvider }],
    conversationId: options.conversationId ?? 'test-communications',
    projectId: options.projectId ?? null,
    trigger: 'communications_analysis',
    surface: 'background',
    content: 'test batch authorization',
    payload: [{ role: 'user', content: 'test batch authorization' }],
  });
  const authorization = grantBackgroundCloudConsent(req);
  if (!authorization) throw new Error('could not seed a cloud authorization');
  return authorization;
}
