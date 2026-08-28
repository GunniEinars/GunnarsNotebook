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
