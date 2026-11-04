/**
 * React binding for the ONE cloud-consent store.
 *
 * The controller opens a pending request while a turn is suspended; the bar
 * renders from this snapshot. Resolution comes from the bar (or from Stop),
 * never from a timer in the component.
 *
 * The READ-ONLY view of a live conversation grant lives in
 * `useActiveCloudConsent.ts`, deliberately in its own module: this file is
 * imported by surfaces that partially mock the AI settings / provider modules,
 * and the active view needs the live destination resolver.
 */
import { useEffect, useState } from 'react';
import {
  getPendingCloudConsent,
  listPendingCloudConsents,
  subscribeCloudConsent,
  type PendingCloudConsent,
} from './cloudConsent';

export function usePendingCloudConsent(conversationId: string | undefined): PendingCloudConsent | null {
  const [pending, setPending] = useState<PendingCloudConsent | null>(() =>
    conversationId ? getPendingCloudConsent(conversationId) : null
  );

  useEffect(() => {
    if (!conversationId) {
      setPending(null);
      return;
    }
    const read = () => setPending(getPendingCloudConsent(conversationId));
    read();
    return subscribeCloudConsent(read);
  }, [conversationId]);

  return pending;
}

/**
 * The OLDEST pending prompt whose conversation id starts with `prefix`.
 *
 * Feature-level operations (photo analysis, schedule analysis, reports) are not
 * chat turns, so they have no chat panel to render their prompt. The ONE global
 * host in `Layout` uses this with the `feature:` prefix. A chat prompt keeps
 * rendering in its own surface and is never duplicated by the host.
 */
export function useAnyPendingCloudConsent(
  conversationPrefix?: string
): PendingCloudConsent | null {
  const [pending, setPending] = useState<PendingCloudConsent | null>(() => {
    const all = listPendingCloudConsents(conversationPrefix);
    return all[0] ?? null;
  });

  useEffect(() => {
    const read = () => {
      const all = listPendingCloudConsents(conversationPrefix);
      setPending(all[0] ?? null);
    };
    read();
    return subscribeCloudConsent(read);
  }, [conversationPrefix]);

  return pending;
}
