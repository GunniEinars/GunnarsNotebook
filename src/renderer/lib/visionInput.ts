/**
 * Vision Input — image → text pre-pass for the conversational assistant.
 *
 * The assistant chat is text-only end-to-end (streaming, tool/action-block parsing,
 * project context). Rather than thread native multimodal through every cloud provider
 * (only Gemini + OpenRouter support images; OpenAI-compatible + Ollama Cloud do NOT),
 * we convert pasted/attached images to a rich text description FIRST, then feed that
 * description into the normal text pipeline. This works uniformly for every provider
 * and both local and hybrid modes.
 *
 * Vision model selection (mode-aware):
 *   - Cloud mode (openrouter/hybrid) + provider supports images (gemini | openrouter)
 *       → use the cloud model's NATIVE vision (best quality — what the user wants in cloud mode)
 *   - Everything else (local mode, hybrid-without-image-capable-cloud,
 *     openai-compatible, ollama-cloud) → local qwen3-vl via Ollama
 *   - Cloud vision failure → automatic fallback to local qwen3-vl
 *
 * Raw image bytes are NEVER persisted — callers hold them in component state only,
 * pass them here for analysis, and discard them. Only the resulting text survives.
 */

import { useAiSettingsStore } from '../store/useAiSettingsStore';
import { providerUsesCloud } from './aiRouting';
import { getCloudService } from './cloudProviderFactory';
import { ollamaService } from './ollamaService';
import { MODELS } from './models';
import { appLog, appWarn } from '../store/useLogStore';
import { resolveVisualSource, visualPresentationDataUrl } from './artifacts/visualEvidence';

const DESCRIBE_PROMPT =
  'You are assisting a construction project manager. Describe this image in full detail. ' +
  'Extract ALL visible text, numbers, dates, names, tables, dimensions, drawing/spec references, ' +
  'stamps, and any annotations, markups, or action items. If it is a drawing or form, transcribe ' +
  'its structure. Be thorough and precise — your description is the only thing the assistant will see.';

/** Strip a `data:<mime>;base64,` prefix to get raw base64 (Ollama wants raw base64). */
function toRawBase64(dataUrl: string): string {
  return dataUrl.replace(/^data:[^;]+;base64,/, '');
}

/**
 * Can the ACTIVE configuration inspect an image natively on the cloud provider?
 *
 * True only when the provider is a cloud provider (not the fully-local stack),
 * the selected cloud provider accepts image parts (Gemini / OpenRouter — a
 * custom OpenAI-compatible endpoint is NOT assumed to), and a key is configured.
 * This decides whether selected Notebook images are sent as PIXELS (native
 * multimodal) rather than only as their ingested text.
 */
export function cloudNativeVisionAvailable(): boolean {
  const { aiProvider, cloudProvider } = useAiSettingsStore.getState() as {
    aiProvider: string;
    cloudProvider: string;
  };
  if (!providerUsesCloud(aiProvider)) return false;
  if (cloudProvider !== 'gemini' && cloudProvider !== 'openrouter') return false;
  try {
    return getCloudService().isConfigured();
  } catch {
    return false;
  }
}

/** One selected image resolved to a native multimodal payload, with provenance. */
export interface ResolvedVisionImage {
  /** Canonical KnowledgeBaseDocument id — the application-owned source identity. */
  sourceId: string;
  /** The display file name; a label, never trusted as an id. */
  name: string;
  mime: string;
  /** `data:<mime>;base64,…` — the provider's native image payload. */
  dataUrl: string;
}

/**
 * Resolve selected Notebook documents that are IMAGES into native image payloads
 * for a cloud vision turn. The application supplies the identity: the source is
 * resolved through the SAME canonical resolver the document engine uses (it
 * re-proves the source exists, is an image, and belongs to this project). An
 * image that cannot be resolved is COUNTED and omitted — never silently swapped
 * for another, and never represented by its filename alone.
 *
 * `projectId` is required by the resolver's authorization; without one (an
 * unlinked notebook) nothing is resolved and the text path remains.
 */
export async function resolveDocumentsForVision(
  docs: Array<{ id: string; name: string; type?: string | null }>,
  projectId: string
): Promise<{ images: ResolvedVisionImage[]; skipped: number }> {
  const images: ResolvedVisionImage[] = [];
  let skipped = 0;
  if (!projectId) return { images, skipped: docs.length };
  for (const doc of docs) {
    const mime = String(doc.type ?? '').toLowerCase();
    if (!mime.startsWith('image/')) continue;
    try {
      const resolution = await resolveVisualSource(doc.id, projectId, true);
      const dataUrl =
        resolution.status === 'ok' ? visualPresentationDataUrl(resolution) : null;
      if (dataUrl) {
        images.push({ sourceId: doc.id, name: doc.name, mime, dataUrl });
      } else {
        skipped += 1;
        appWarn('[VisionInput]', `Selected image ${doc.name} could not be resolved for native vision`);
      }
    } catch {
      skipped += 1;
    }
  }
  return { images, skipped };
}

/**
 * The provenance block appended to a vision turn's prompt. It names the images by
 * the canonical sourceId the APPLICATION supplied and tells the model the pixels
 * — not the filename or the OCR text — are the evidence. The model may cite these
 * names; it may never invent a source identity.
 */
export function renderAttachedImagesForPrompt(images: ResolvedVisionImage[]): string {
  if (images.length === 0) return '';
  const lines = images.map(
    (img, i) => `- image ${i + 1}: ${img.name} — sourceId: ${img.sourceId}`
  );
  return (
    '\n\nNATIVE IMAGES ATTACHED THIS TURN (the actual image pixels are attached, in this order; ' +
    'base your visual observations on what you SEE, and cite the file name and sourceId exactly as ' +
    'shown — never invent a file name or source id):\n' +
    lines.join('\n')
  );
}

/**
 * Produce a combined text description of one or more images using the best vision
 * model available for the current AI mode/provider. Never throws — returns '' on total failure.
 */
export async function describeImagesForChat(dataUrls: string[]): Promise<string> {
  if (!dataUrls || dataUrls.length === 0) return '';

  const { aiProvider, cloudProvider } = useAiSettingsStore.getState() as {
    aiProvider: string;
    cloudProvider: string;
  };

  let cloudConfigured = false;
  try {
    cloudConfigured = getCloudService().isConfigured();
  } catch {
    cloudConfigured = false;
  }

  const useCloud = providerUsesCloud(aiProvider) && cloudConfigured;
  // Only Gemini and OpenRouter accept images natively; openai-compatible + ollama-cloud do not.
  const cloudSupportsImages = cloudProvider === 'gemini' || cloudProvider === 'openrouter';

  // ── Cloud-native vision (preferred in cloud mode for Gemini / OpenRouter) ──
  if (useCloud && cloudSupportsImages) {
    try {
      appLog('[VisionInput]', `Cloud-native vision via ${cloudProvider} for ${dataUrls.length} image(s)`);
      const svc = getCloudService();
      const res = await svc.chat(DESCRIBE_PROMPT, undefined, {
        images: dataUrls,
        maxTokens: 1200,
      });
      const text = res?.response?.trim();
      if (text) return text;
      appWarn('[VisionInput]', 'Cloud vision returned empty — falling back to local qwen3-vl');
    } catch (e) {
      appWarn('[VisionInput]', 'Cloud vision failed — falling back to local qwen3-vl', { error: String(e) });
    }
  }

  // ── Local / fallback vision via qwen3-vl (Ollama) ──
  // Used for: local mode, hybrid without image-capable cloud, openai-compatible,
  // ollama-cloud, and any cloud-vision failure above. Ollama serves vision in every mode.
  const parts: string[] = [];
  for (let i = 0; i < dataUrls.length; i++) {
    try {
      const base64 = toRawBase64(dataUrls[i]);
      const desc = await ollamaService.analyzeImage(base64, DESCRIBE_PROMPT, MODELS.vision);
      const trimmed = desc?.trim();
      if (trimmed) {
        parts.push(dataUrls.length > 1 ? `[Image ${i + 1}]\n${trimmed}` : trimmed);
      }
    } catch (e) {
      appWarn('[VisionInput]', `Local vision failed for image ${i + 1}`, { error: String(e) });
    }
  }
  return parts.join('\n\n');
}
