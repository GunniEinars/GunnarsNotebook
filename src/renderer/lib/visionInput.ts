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
import { getCloudService, getTestProviderName, type CloudService } from './cloudProviderFactory';
import { cloudEndpointIdentity } from './cloudEndpoint';
import type { CloudRecipient } from './cloudConsent';
import { ollamaService } from './ollamaService';
import { MODELS } from './models';
import { appLog, appWarn } from '../store/useLogStore';
import { classifyCloudFailure } from './cloudErrors';
import { resolveVisualSource, visualPresentationDataUrl, visualTileDataUrl } from './artifacts/visualEvidence';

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
  // The isolated test-provider override is an explicit operator intent and names
  // the provider that will actually answer; it supersedes the stored selection.
  const overrideProvider = getTestProviderName();
  if (!overrideProvider && !providerUsesCloud(aiProvider)) return false;
  const effectiveProvider = overrideProvider ?? cloudProvider;
  if (effectiveProvider !== 'gemini' && effectiveProvider !== 'openrouter') return false;
  try {
    return getCloudService().isConfigured();
  } catch {
    return false;
  }
}

/**
 * Is this Notebook document an IMAGE asset?
 *
 * The `knowledge_base_documents.type` column carries the app's COARSE KIND for
 * an uploaded file — `"image"`, `"pdf"`, `"word"`, `"excel"`, `"text/markdown"` —
 * not a MIME string (write site: `knowledge.rs` `doc_type`, e.g. `"image"` for
 * jpg/png). A caller that holds a real MIME (`image/jpeg`) is accepted too, so
 * the predicate is correct for both shapes. This is the ONE answer to "is this a
 * picture?" on the native-vision path; a bare `startsWith('image/')` here is a
 * silent total failure, because no production row ever holds `image/…`.
 */
export function isImageDocument(doc: { type?: string | null }): boolean {
  const type = String(doc?.type ?? '').toLowerCase();
  return type === 'image' || type.startsWith('image/');
}

/** One selected image resolved to a native multimodal payload, with provenance. */
export interface ResolvedVisionImage {
  /** Canonical KnowledgeBaseDocument id — the application-owned source identity. */
  sourceId: string;
  /** The display file name; a label, never trusted as an id. */
  name: string;
  /** The resolved image MIME (`image/jpeg` / `image/png`) — what the provider receives. */
  mime: string;
  /** `data:<mime>;base64,…` — the provider's native image payload. */
  dataUrl: string;
  /** App-observed facts about the resolved pixels, for diagnostics. Never the bytes. */
  format?: string;
  width?: number;
  height?: number;
  /** Canonical (original) byte length of the source, as verified by the resolver. */
  bytes?: number;
  /** SHA-256 of the canonical source bytes, as verified by the resolver. */
  sha256?: string;
  /** Byte length of the bounded presentation derivative actually attached. */
  presentationBytes?: number;
  /**
   * The role this attachment plays for its source (v3.79.21, Blocker 1):
   * `whole` for a photograph / small image, `overview` for the whole-source
   * view of a drawing, `region` for one high-resolution tile.
   */
  role?: 'whole' | 'overview' | 'region';
  /** For a region: its rectangle in the ORIGINAL source pixel grid. */
  region?: {
    index: number;
    x: number;
    y: number;
    width: number;
    height: number;
    cols: number;
    rows: number;
    sourceWidth: number;
    sourceHeight: number;
  };
  /** The deterministic class the resolver assigned (`photograph` / `drawing` / `document`). */
  visualClass?: string;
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
    if (!isImageDocument(doc)) continue;
    try {
      const resolution = await resolveVisualSource(doc.id, projectId, true);
      const dataUrl =
        resolution.status === 'ok' ? visualPresentationDataUrl(resolution) : null;
      if (resolution.status === 'ok' && dataUrl) {
        const mime = resolution.presentation
          ? `image/${resolution.presentation.format}`
          : 'image/png';
        const visualClass = resolution.visualClass;
        const tiles = Array.isArray(resolution.tiles) ? resolution.tiles : [];
        const base = {
          sourceId: doc.id,
          name: doc.name,
          format: resolution.format,
          width: resolution.width,
          height: resolution.height,
          bytes: resolution.bytes,
          sha256: resolution.sha256,
          visualClass,
        };
        // The whole-source view. For a drawing this is the OVERVIEW that the
        // regions below refine; for a photograph it is the whole image.
        images.push({
          ...base,
          mime,
          dataUrl,
          role: tiles.length > 0 ? 'overview' : 'whole',
          presentationBytes: resolution.presentation?.bytes,
        });
        // Then the high-resolution regions of the SAME source, in grid order,
        // each carrying its coordinates back into the original.
        for (const tile of tiles) {
          images.push({
            ...base,
            mime: `image/${tile.format}`,
            dataUrl: visualTileDataUrl(tile),
            role: 'region',
            presentationBytes: tile.bytes,
            region: {
              index: tile.index,
              x: tile.x,
              y: tile.y,
              width: tile.width,
              height: tile.height,
              cols: tile.cols,
              rows: tile.rows,
              sourceWidth: tile.sourceWidth,
              sourceHeight: tile.sourceHeight,
            },
          });
        }
        // Bounded, content-free diagnostic: identity and shape only, never bytes.
        appLog('[VisionInput]', 'Native vision image resolved', {
          sourceId: doc.id,
          name: doc.name,
          mime,
          format: resolution.format,
          width: resolution.width,
          height: resolution.height,
          bytes: resolution.bytes,
          visualClass,
          attachments: tiles.length + 1,
          presentationBytes: resolution.presentation?.bytes ?? 0,
          sha256: resolution.sha256,
        });
      } else {
        skipped += 1;
        appWarn('[VisionInput]', `Selected image ${doc.name} could not be resolved for native vision`);
      }
    } catch {
      skipped += 1;
    }
  }
  if (images.length > 0) {
    appLog('[VisionInput]', `Native vision turn: ${images.length} image(s) attached, ${skipped} skipped`);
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
  const lines = images.map((img, i) => {
    const role =
      img.role === 'overview'
        ? ' — OVERVIEW of the whole source'
        : img.role === 'region' && img.region
          ? ` — HIGH-RESOLUTION REGION x=${img.region.x} y=${img.region.y} ` +
            `${img.region.width}×${img.region.height} of ${img.region.sourceWidth}×${img.region.sourceHeight} ` +
            `(region ${img.region.index + 1} of ${img.region.cols * img.region.rows})`
          : '';
    return `- image ${i + 1}: ${img.name}${role} — sourceId: ${img.sourceId}`;
  });
  const hasRegions = images.some((img) => img.role === 'region');
  const guidance = hasRegions
    ? ' Several images may belong to the SAME source: its OVERVIEW and its high-resolution ' +
      'REGIONS. Combine them into one interpretation of that source, read small text from the ' +
      'regions, and say which region a region-only finding came from.'
    : '';
  return (
    '\n\nNATIVE IMAGES ATTACHED THIS TURN (the actual image pixels are attached, in this order; ' +
    'base your visual observations on what you SEE, and cite the file name and sourceId exactly as ' +
    'shown — never invent a file name or source id):' +
    guidance +
    '\n' +
    lines.join('\n')
  );
}

/**
 * A non-secret notice that a configured cloud vision provider failed and the
 * description was produced by the LOCAL model instead.
 *
 * A silent cloud→local downgrade is a lie by omission: the user configured a
 * cloud provider, paid for it, and got the CPU model's reading of their drawing
 * with nothing saying so. The listener (the chat surface) turns this into a
 * visible warning; the module never persists or logs the reason's secret-free
 * text through a channel the user cannot see.
 */
export interface VisionCloudFallbackNotice {
  /** The cloud provider that was configured and attempted. */
  provider: string;
  /** Classified, non-secret reason the cloud attempt failed. */
  reason: string;
  /** Always `'local'` — the backend that actually produced the description. */
  usedProvider: 'local';
  /** The local vision model that produced the description. */
  usedModel: string;
}

/**
 * Produce a combined text description of one or more images using the best vision
 * model available for the current AI mode/provider. Never throws — returns '' on total failure.
 *
 * When a CONFIGURED cloud vision provider fails and the local model covers for
 * it, `onCloudFallback` is invoked once with a non-secret notice, so the caller
 * can tell the user which model actually read the image. Local-mode and
 * non-image-capable-cloud routing is the documented path and does not notify.
 *
 * **Cloud vision is OPT-IN and requires a live grant.** A caller may only pass
 * `allowCloud: true` together with the `allowedRecipients` and the
 * recipient-constrained `cloudService` that a real authorization produced (the
 * Atlas chat surface passes the `cloudConsent` grant; an import surface passes
 * the `featureCloudConsent` `vision_import` grant). With no explicit opt-in —
 * or an opt-in without a recipient-bound service — the image is read by the
 * LOCAL vision model. There is deliberately no "the user clicked something, so
 * the cloud is allowed" default: image bytes are content like any other.
 */
export async function describeImagesForChat(
  dataUrls: string[],
  onCloudFallback?: (notice: VisionCloudFallbackNotice) => void,
  options: {
    /** True only when a live grant covers THIS operation's image bytes. */
    allowCloud?: boolean;
    /** The exact destinations the grant covers. Empty means no cloud. */
    allowedRecipients?: CloudRecipient[];
    /** The recipient-constrained service the grant authorized. */
    cloudService?: CloudService;
  } = {}
): Promise<string> {
  if (!dataUrls || dataUrls.length === 0) return '';

  const { aiProvider, cloudProvider } = useAiSettingsStore.getState() as {
    aiProvider: string;
    cloudProvider: string;
  };

  // The isolated test-provider override names the provider that will actually
  // answer, so it supersedes the stored selection for image-capability too.
  const overrideProvider = getTestProviderName();
  const effectiveCloudProvider = overrideProvider ?? cloudProvider;
  const providerIsCloud = providerUsesCloud(aiProvider) || !!overrideProvider;

  const cloudService = options.cloudService ?? null;
  const cloudConfigured = !!cloudService?.isConfigured?.();

  // P1-02 final closure: a non-chat image description must never default to
  // cloud permission. Without an explicit opt-in AND a recipient-bound service
  // supplied by the caller's live grant, the image stays local.
  const allowedRecipients = options.allowedRecipients ?? [];
  const cloudAllowedBase =
    options.allowCloud === true && allowedRecipients.length > 0 && providerIsCloud;
  // A grant covers an exact provider/model/endpoint. If the live identity has
  // moved since the prompt, this is a different destination: read locally.
  const liveProvider = cloudService?.getProviderName?.() ?? '';
  const liveRecipient =
    cloudService && liveProvider
      ? {
          provider: liveProvider,
          model: String(cloudService.getModel?.() ?? ''),
          endpoint: cloudEndpointIdentity(liveProvider),
        }
      : null;
  const recipientAllowed =
    !!liveRecipient &&
    allowedRecipients.some(
      (r) =>
        r.provider === liveRecipient.provider &&
        r.model === liveRecipient.model &&
        r.endpoint === liveRecipient.endpoint
    );
  const cloudAllowed = cloudAllowedBase && recipientAllowed && cloudConfigured;
  if (cloudAllowedBase && !recipientAllowed) {
    appLog(
      '[VisionInput]',
      'Cloud vision authorization does not match the live provider/model/endpoint — using local qwen3-vl'
    );
  }
  // Only Gemini and OpenRouter accept images natively; openai-compatible + ollama-cloud do not.
  const visionProvider = liveProvider || effectiveCloudProvider;
  const cloudSupportsImages = visionProvider === 'gemini' || visionProvider === 'openrouter';

  // The ACTUAL provider the service will hit — under the isolated test-provider
  // override this is the override's provider, not the stored `cloudProvider`, and
  // the notice must name the provider that was attempted, not the one configured.
  const attemptedProvider = liveProvider || effectiveCloudProvider;

  const notifyCloudFallback = (err: unknown): void => {
    if (!onCloudFallback) return;
    const classified = classifyCloudFailure(err);
    onCloudFallback({
      provider: attemptedProvider,
      reason: classified.reason,
      usedProvider: 'local',
      usedModel: MODELS.vision,
    });
  };

  // ── Cloud-native vision (preferred in cloud mode for Gemini / OpenRouter) ──
  if (!cloudAllowed && cloudSupportsImages && providerIsCloud) {
    appLog(
      '[VisionInput]',
      'Cloud vision not authorized for this operation — using local qwen3-vl'
    );
  }
  if (cloudAllowed && cloudSupportsImages && cloudService) {
    try {
      appLog('[VisionInput]', `Cloud-native vision via ${attemptedProvider} for ${dataUrls.length} image(s)`);
      const svc = cloudService;
      const res = await svc.chat(DESCRIBE_PROMPT, undefined, {
        images: dataUrls,
        maxTokens: 1200,
        allowedRecipients: options.allowedRecipients,
      });
      const text = res?.response?.trim();
      if (text) return text;
      appWarn('[VisionInput]', 'Cloud vision returned empty — falling back to local qwen3-vl');
      notifyCloudFallback(new Error('The cloud vision provider returned an empty response.'));
    } catch (e) {
      appWarn('[VisionInput]', 'Cloud vision failed — falling back to local qwen3-vl', { error: String(e) });
      notifyCloudFallback(e);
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
