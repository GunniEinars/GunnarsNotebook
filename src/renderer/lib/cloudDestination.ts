/**
 * The actual cloud destinations a request may reach.
 *
 * A provider SELECTION is not a destination list. `FallbackCloudService` may
 * fail over to another configured provider, and a custom endpoint can be
 * edited between the consent prompt and the next request. Both are recipients
 * of the user's content, so the authorization boundary binds to this list:
 * provider + model + endpoint identity.
 *
 * This module is deliberately small and side-effect free. The consent store
 * imports only the TYPE; no policy module depends on the provider adapters.
 */
import type { CloudRecipient } from './cloudConsent';
import { getCloudService, createCloudServiceFor, type CloudProvider, type CloudService } from './cloudProviderFactory';
import { cloudEndpointIdentity } from './cloudEndpoint';
import { useAiSettingsStore } from '../store/useAiSettingsStore';

/**
 * The endpoint this provider's adapter will actually call. Fixed providers use
 * their name; a custom endpoint uses its normalized base URL. The ONE
 * implementation lives in `cloudEndpoint.ts`; re-exported here so consent UI
 * and policy read the same function.
 */
export { cloudEndpointIdentity };

export function recipientForService(service: CloudService): CloudRecipient {
  const settings = useAiSettingsStore.getState();
  const provider = String(
    service.getProviderName?.() ?? settings.cloudProvider ?? 'openrouter'
  );
  const model = String(
    service.getModel?.() ??
      (provider === 'openai-compatible' ? settings.customEndpointModel : '') ??
      'configured-model'
  );
  return {
    provider,
    model: model || 'configured-model',
    endpoint: cloudEndpointIdentity(provider),
  };
}

/**
 * The configured primary, then every OTHER configured cloud provider that the
 * existing fallback chain would try — deduplicated. The primary is always
 * listed (it is the user's selection), even if its credential is missing; the
 * provider call then fails truthfully rather than silently using another.
 */
export function cloudDispatchRecipients(): CloudRecipient[] {
  let primary: CloudService;
  try {
    primary = getCloudService();
  } catch {
    return [];
  }
  const candidates: CloudService[] = [primary];
  // A partial test mock may omit the factory helper; that is a test seam, not
  // a production path. The primary is still listed, so the gate remains usable.
  try {
    candidates.push(createCloudServiceFor('gemini'), createCloudServiceFor('openrouter'));
  } catch {
    /* no fallback candidates available in this environment */
  }
  const seen = new Set<string>();
  const recipients: CloudRecipient[] = [];
  for (const service of candidates) {
    if (!service) continue;
    const provider = String(service.getProviderName?.() ?? '');
    if (!provider || seen.has(provider)) continue;
    seen.add(provider);
    const isPrimary = service === primary;
    let configured = true;
    try {
      configured = service.isConfigured ? service.isConfigured() : true;
    } catch {
      configured = false;
    }
    if (!isPrimary && !configured) continue;
    recipients.push(recipientForService(service));
  }
  return recipients;
}

/** The primary recipient alone, for a path that never uses fallback. */
export function primaryCloudRecipient(provider?: CloudProvider): CloudRecipient {
  return recipientForService(provider ? createCloudServiceFor(provider) : getCloudService());
}

/**
 * Does the live configuration still match an authorized recipient? Used before
 * a dispatch whose grant was created earlier in the same turn; a settings edit
 * in between must fail closed rather than send to an unapproved endpoint.
 */
export function recipientStillCurrent(recipient: CloudRecipient): boolean {
  const provider = recipient.provider as CloudProvider;
  const supported: CloudProvider[] = ['openrouter', 'gemini', 'deepseek', 'openai-compatible'];
  if (!supported.includes(provider)) return false;
  const service = createCloudServiceFor(provider);
  const current = recipientForService(service);
  return (
    current.provider === recipient.provider &&
    current.model === recipient.model &&
    current.endpoint === recipient.endpoint
  );
}
