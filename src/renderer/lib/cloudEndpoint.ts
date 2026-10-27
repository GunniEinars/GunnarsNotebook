/**
 * The live cloud endpoint identity, in ONE place.
 *
 * It lives outside `cloudProviderFactory` so the consent/destination policy
 * does not depend on the provider-adapter module: unit suites that partially
 * mock the factory still get the real endpoint rule, and a provider mock can
 * never silently redefine what "the same destination" means.
 */
import { useAiSettingsStore } from '../store/useAiSettingsStore';

export function cloudEndpointIdentity(provider: string): string {
  if (provider !== 'openai-compatible') return provider;
  const raw = String(useAiSettingsStore.getState().customEndpointUrl ?? '').trim();
  const base = raw.replace(/\/+$/, '') || 'https://api.openai.com/v1';
  try {
    const url = new URL(base);
    return `${url.protocol}//${url.host}${url.pathname.replace(/\/+$/, '')}`;
  } catch {
    return base.toLowerCase();
  }
}
