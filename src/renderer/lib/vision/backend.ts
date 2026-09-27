/**
 * Phase 3.77 — the visual reader's backend resolution.
 *
 * The application owns which server answers visual reads. Production is the
 * configured local vision model on Ollama (`MODELS.vision`,
 * `qwen3-vl:4b-instruct`); the base URL comes from the app's own command
 * (`vision_backend_info`), whose only override is the `GNN_VISION_BASE_URL`
 * test seam. No model name is hard-coded here — configuration owns it.
 *
 * Availability is checked with a real probe (tags + model presence), because an
 * HTTP 200 alone does not prove the configured model exists (§222): a server
 * that is up but missing the model answers every read with a 404, and the user
 * deserves to be told which of the two happened.
 */

import { ipc } from '../ipc';
import { MODELS } from '../models';

export interface VisionBackend {
  baseUrl: string;
  provider: string;
  model: string;
}

export interface VisionAvailability {
  available: boolean;
  /** App-owned code when unavailable: vision_unavailable | vision_model_missing */
  reasonCode?: string;
  reason?: string;
}

let cachedBackend: VisionBackend | null = null;
let cachedAvailability: { at: number; value: VisionAvailability } | null = null;
const AVAILABILITY_TTL_MS = 60_000;

/**
 * Resolve and probe in ONE app call. Both live in Rust: the WebView origin is
 * refused by a default Ollama, so neither the probe nor the read can be a
 * renderer fetch (`vision_backend_info`'s doc comment carries the measurement).
 */
export async function resolveVisionBackend(): Promise<VisionBackend> {
  if (cachedBackend) return cachedBackend;
  let baseUrl = 'http://127.0.0.1:11434';
  let provider = 'ollama';
  try {
    const info = await ipc.vision.backendInfo(MODELS.vision);
    if (info?.baseUrl) baseUrl = String(info.baseUrl);
    if (info?.provider) provider = String(info.provider);
  } catch {
    // The command failed (older binary, IPC hiccup). The production default is
    // the honest fallback; the probe will say whether anything answers there.
  }
  cachedBackend = { baseUrl, provider, model: MODELS.vision };
  return cachedBackend;
}

/** Test seam: reset the caches (unit tests only). */
export function resetVisionBackendCache(): void {
  cachedBackend = null;
  cachedAvailability = null;
}

/**
 * Is the visual reader actually usable right now? The Rust probe answers with
 * both the endpoint and whether the configured model is installed. Cached
 * briefly so several pages in one operation do not re-probe, but short enough
 * that starting Ollama mid-session is noticed.
 */
export async function probeVisionBackend(): Promise<VisionAvailability> {
  const now = Date.now();
  if (cachedAvailability && now - cachedAvailability.at < AVAILABILITY_TTL_MS) {
    return cachedAvailability.value;
  }
  let value: VisionAvailability;
  try {
    const info = await ipc.vision.backendInfo(MODELS.vision);
    value = info?.available
      ? { available: true }
      : {
          available: false,
          reasonCode: info?.reasonCode || 'vision_unavailable',
          reason: info?.reason || 'the configured vision reader is unavailable',
        };
  } catch (error) {
    value = {
      available: false,
      reasonCode: 'vision_unavailable',
      reason: `the vision reader could not be probed (${error instanceof Error ? error.message : String(error)})`,
    };
  }
  cachedAvailability = { at: now, value };
  return value;
}
