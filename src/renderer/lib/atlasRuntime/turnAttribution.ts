/**
 * WHO answered THIS turn — recorded on the assistant message.
 *
 * The live defect this module exists for: a DeepSeek cloud turn was persisted
 * with `metadata.model = qwen3.5:4b`, because the response was built from the
 * configured LOCAL chat model regardless of the route that ran. The AI-requests
 * ledger and the consent audit correctly named DeepSeek; the durable assistant
 * entry named the 4B. A diagnostic that lies about which model answered is
 * worse than no diagnostic, because it is the field a later investigation
 * trusts.
 *
 * Two identities are kept apart, because they answer different questions:
 *
 *   • `model`          — what the app ASKED the route to run (always known).
 *   • `reportedModel`  — what the provider SAID it ran (present only when the
 *                        provider actually stated it; never inferred).
 *
 * `verified` is true only for `reportedModel`. A provider that returns no
 * identity leaves the answer attributed to the requested model, explicitly
 * unverified — never silently upgraded to a claim of returned identity.
 */

import type { CloudProvider } from '../cloudProviderFactory';

export type TurnRoute = 'local' | 'cloud';
export type AttributedProvider = CloudProvider | 'local';

export interface TurnAttribution {
  route: TurnRoute;
  provider: AttributedProvider;
  /** The model the app requested on this route. */
  model: string;
  /** The model the provider itself reported, when it reported one. */
  reportedModel?: string;
}

export function localAttribution(model: string): TurnAttribution {
  return { route: 'local', provider: 'local', model: String(model ?? '').trim() || 'unknown' };
}

export function cloudAttribution(
  provider: AttributedProvider,
  model: string,
  reportedModel?: string
): TurnAttribution {
  const reported = String(reportedModel ?? '').trim();
  return {
    route: 'cloud',
    provider,
    model: String(model ?? '').trim() || 'unknown',
    ...(reported ? { reportedModel: reported } : {}),
  };
}

/**
 * The metadata an assistant message carries. `model` stays the REQUESTED model
 * (the field's historical meaning); `reportedModel` and `modelIdentityVerified`
 * are additive and appear only when the provider supplied evidence.
 *
 * `provider` is `'local'` for a local turn, never a cloud provider name.
 */
export function turnModelMetadata(attribution: TurnAttribution): Record<string, unknown> {
  return {
    model: attribution.model,
    provider: attribution.provider,
    route: attribution.route,
    ...(attribution.reportedModel ? { reportedModel: attribution.reportedModel } : {}),
    modelIdentityVerified: Boolean(attribution.reportedModel),
  };
}

/** Merge provider identity reported by a stream into the turn's attribution. */
export function withReportedModel(
  attribution: TurnAttribution | null,
  metadata: { model?: string; provider?: AttributedProvider }
): TurnAttribution | null {
  if (!attribution) return null;
  const provider = metadata.provider ?? attribution.provider;
  const reported = String(metadata.model ?? '').trim();
  if (!reported && provider === attribution.provider) return attribution;
  return {
    ...attribution,
    provider,
    ...(reported ? { reportedModel: reported } : {}),
  };
}
