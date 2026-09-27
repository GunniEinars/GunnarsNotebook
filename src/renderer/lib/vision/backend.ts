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
import { VISUAL_LIMITS } from './types';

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

export async function resolveVisionBackend(): Promise<VisionBackend> {
  if (cachedBackend) return cachedBackend;
  let baseUrl = 'http://127.0.0.1:11434';
  let provider = 'ollama';
  try {
    const info = await ipc.vision.backendInfo();
    if (info?.baseUrl) baseUrl = String(info.baseUrl);
    if (info?.provider) provider = String(info.provider);
  } catch {
    // The command failed (older binary, IPC hiccup). The production default is
    // the honest fallback; a probe will say whether anything answers there.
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
 * Is the visual reader actually usable right now? A probe, not a guess.
 * Cached briefly so several pages in one operation do not re-probe, but short
 * enough that starting Ollama mid-session is noticed.
 */
export async function probeVisionBackend(): Promise<VisionAvailability> {
  const now = Date.now();
  if (cachedAvailability && now - cachedAvailability.at < AVAILABILITY_TTL_MS) {
    return cachedAvailability.value;
  }
  const backend = await resolveVisionBackend();
  const value = await probeAt(backend);
  cachedAvailability = { at: now, value };
  return value;
}

async function probeAt(backend: VisionBackend): Promise<VisionAvailability> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), VISUAL_LIMITS.probeTimeoutMs);
  try {
    const response = await fetch(`${backend.baseUrl}/api/tags`, { signal: controller.signal });
    if (!response.ok) {
      return {
        available: false,
        reasonCode: 'vision_unavailable',
        reason: `the vision server answered HTTP ${response.status}`,
      };
    }
    const body = (await response.json()) as { models?: Array<{ name?: string }> };
    const names = Array.isArray(body?.models)
      ? body.models.map((m) => String(m?.name ?? '')).filter(Boolean)
      : [];
    // Ollama lists the full tag (`qwen3-vl:4b-instruct`); a bare family name
    // without a tag also matches the configured model's family.
    const family = backend.model.split(':')[0];
    const found = names.some((name) => name === backend.model || name.split(':')[0] === family);
    if (!found) {
      return {
        available: false,
        reasonCode: 'vision_model_missing',
        reason: `the configured vision model (${backend.model}) is not installed`,
      };
    }
    return { available: true };
  } catch (error) {
    return {
      available: false,
      reasonCode: 'vision_unavailable',
      reason: `the vision server could not be reached (${error instanceof Error ? error.message : String(error)})`,
    };
  } finally {
    clearTimeout(timer);
  }
}
