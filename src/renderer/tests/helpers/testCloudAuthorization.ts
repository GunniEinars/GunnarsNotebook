/**
 * P1-02 test helper: mint a LIVE turn authorization through the REAL consent
 * store so a test can exercise an authorized feature dispatch.
 *
 * It never bypasses the gate. The caller still passes the returned
 * `TurnCloudAuthorization` into the production path, which re-checks it with
 * `isTurnCloudAuthorizationActive` exactly as production does.
 */
import {
  authorizeCloudDispatchWithConsent,
  buildCloudDispatchRequest,
  getPendingCloudConsent,
  resolvePendingCloudConsent,
  type CloudRecipient,
  type TurnCloudAuthorization,
} from '../../lib/cloudConsent';

let seq = 0;

export async function mintTestTurnAuthorization(options: {
  projectId?: string | null;
  conversationId?: string;
  recipients?: CloudRecipient[];
  content?: string;
  payload?: Array<{ role: string; content: string }>;
  imageDataUrls?: string[];
} = {}): Promise<TurnCloudAuthorization> {
  const recipients =
    options.recipients ??
    ([{ provider: 'openrouter', model: 'test-model', endpoint: 'openrouter' }] as CloudRecipient[]);
  const conversationId = options.conversationId ?? `test-cloud-${++seq}`;
  const primary = recipients[0];
  const content = options.content ?? 'test content';
  const request = buildCloudDispatchRequest({
    provider: 'openrouter',
    cloudProvider: primary.provider,
    cloudModel: primary.model,
    recipients,
    conversationId,
    projectId: options.projectId ?? null,
    trigger: 'feature_operation',
    surface: 'interactive',
    content,
    payload: options.payload ?? [{ role: 'user', content }],
    imageDataUrls: options.imageDataUrls,
  });
  const promise = authorizeCloudDispatchWithConsent(request);
  // `openCloudConsent` runs synchronously before the first await. A caller that
  // reuses a conversation id may already hold a live grant, in which case no
  // prompt is opened and the promise resolves immediately; both are valid.
  if (getPendingCloudConsent(conversationId)) {
    resolvePendingCloudConsent(conversationId, 'request');
  }
  const result = await promise;
  if (!result.allowed || !result.authorization) {
    throw new Error('test helper: the consent grant was not created');
  }
  return result.authorization;
}
