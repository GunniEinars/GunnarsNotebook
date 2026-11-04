/**
 * React binding for the READ-ONLY active cloud-consent view.
 *
 * It is a separate module from `useCloudConsent.ts` on purpose: the pending
 * prompt hook is imported by surfaces that deliberately mock the AI settings /
 * provider modules (component tests with partial mocks), and this view needs
 * the live destination resolver. Keeping the two apart means adding the
 * indicator cannot pull the provider factory into a surface that only renders
 * the consent prompt.
 *
 * It never creates, refreshes or extends a grant — the indicator reflects
 * authority, it is not a source of it.
 */
import { useEffect, useMemo, useState } from 'react';
import {
  listActiveConversationGrants,
  subscribeCloudConsent,
  type ActiveConversationGrant,
  type CloudGrantScope,
} from './cloudConsent';
import { cloudDispatchRecipients } from './cloudDestination';
import { useAiSettingsStore } from '../store/useAiSettingsStore';

/**
 * How often the visible "N min left" may tick while a grant is live. The
 * timeout is re-armed only while a grant exists and is shortened to the exact
 * expiry, so the indicator disappears on time and an idle chat runs no timer.
 */
export const CLOUD_GRANT_STATUS_TICK_MS = 15_000;

/**
 * The live conversation grants that apply to EXACTLY this conversation, project
 * and currently configured destination.
 *
 * The destination is read from the same helpers a real turn uses
 * (`cloudDispatchRecipients`, which resolves the primary plus every configured
 * fallback), so changing the provider, the model, the endpoint or the set of
 * configured fallbacks makes an old grant stop matching — exactly as it would
 * stop matching at dispatch time. `AI settings` changes are an invalidation
 * signal because a model/endpoint edit updates the adapters without necessarily
 * changing a field this component selects.
 */
export function useActiveConversationGrants(
  conversationId: string | undefined,
  projectId: string | null | undefined,
  providerOverride?: string
): ActiveConversationGrant[] {
  const storeProvider = useAiSettingsStore((state) => state.aiProvider);
  const aiProvider = providerOverride ?? storeProvider;
  const cloudProvider = useAiSettingsStore((state) => state.cloudProvider);
  const customEndpointUrl = useAiSettingsStore((state) => state.customEndpointUrl);
  const customEndpointModel = useAiSettingsStore((state) => state.customEndpointModel);

  const [consentRevision, setConsentRevision] = useState(0);
  const [configRevision, setConfigRevision] = useState(0);
  const [tick, setTick] = useState(0);

  useEffect(() => subscribeCloudConsent(() => setConsentRevision((n) => n + 1)), []);
  useEffect(() => useAiSettingsStore.subscribe(() => setConfigRevision((n) => n + 1)), []);

  const scope = useMemo<CloudGrantScope | null>(() => {
    if (!conversationId) return null;
    let recipients;
    try {
      recipients = cloudDispatchRecipients();
    } catch {
      // No resolvable destination: nothing can be "applicable", so fail closed
      // by showing no permission rather than a grant for an unknown target.
      return null;
    }
    const primary = recipients[0];
    if (!primary) return null;
    return {
      provider: aiProvider,
      cloudProvider: primary.provider,
      cloudModel: primary.model,
      recipients,
      conversationId,
      projectId: projectId ?? null,
    };
    // `configRevision` is the invalidation signal for adapter-level changes
    // (a model/endpoint edit) that a selected field cannot observe.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    conversationId,
    projectId,
    aiProvider,
    cloudProvider,
    customEndpointUrl,
    customEndpointModel,
    configRevision,
  ]);

  const grants = useMemo(() => {
    if (!scope) return [] as ActiveConversationGrant[];
    // The store owns the data and the clock; `tick` and `consentRevision` only
    // force a fresh read after time passes or the store changes.
    return listActiveConversationGrants(scope);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope, consentRevision, tick]);

  const earliestExpiresAt = grants.length > 0 ? grants[0].expiresAt : null;

  useEffect(() => {
    if (earliestExpiresAt === null) return;
    const remaining = earliestExpiresAt - Date.now();
    // Wake for the next minute tick, or exactly when the grant expires if that
    // is sooner. One timeout at a time; the cleanup runs on every change and on
    // unmount, so timers cannot accumulate.
    const delay = Math.max(250, Math.min(CLOUD_GRANT_STATUS_TICK_MS, remaining + 250));
    const timer = setTimeout(() => setTick((n) => n + 1), delay);
    return () => clearTimeout(timer);
  }, [earliestExpiresAt, tick]);

  return grants;
}
