/**
 * Visual evidence — the renderer's ONE gateway to the canonical resolver.
 *
 * The Rust resolver (`knowledgebase_resolve_visual_source`) is the only thing
 * that turns a `sourceId` into pixels: it proves the source belongs to the
 * document's project, verifies the canonical bytes against their SHA-256,
 * detects the real format from magic bytes and returns a bounded presentation
 * derivative. Nothing here constructs a path, and nothing accepts one.
 *
 * Three honest states, and the UI/publication must respect all three:
 *
 *   ok           — bytes verified; the presentation is showable/embeddable
 *   changed      — the source still exists but its bytes are no longer the ones
 *                  this revision referenced (possible only by tampering with
 *                  managed storage). NEVER shown as the historical evidence.
 *   unavailable  — with a code and a reason (missing file, foreign project,
 *                  not an image, malformed, too large, undecodable format…)
 */

import { tauriAdapter } from '../tauriAdapter';
import { VISUAL_EVIDENCE_FORMATS, type ArtifactBlock, type VisualEvidenceBlock } from './blocks';
import type { VisualManifestRecord } from './service';

export type VisualUnavailableCode =
  | 'not_found'
  | 'not_authorized'
  | 'not_image'
  | 'missing_file'
  | 'hash_mismatch'
  | 'unsupported_format'
  | 'malformed_image'
  | 'too_large'
  | 'unreadable';

export interface VisualPresentation {
  base64: string;
  format: 'png' | 'jpeg';
  width: number;
  height: number;
  bytes: number;
}

/**
 * One high-resolution region of a drawing (v3.79.21, Blocker 1). Coordinates are
 * in the ORIGINAL source pixel grid, so a region observation is traceable.
 */
export interface VisualTile {
  index: number;
  x: number;
  y: number;
  width: number;
  height: number;
  cols: number;
  rows: number;
  sourceWidth: number;
  sourceHeight: number;
  encodedWidth: number;
  encodedHeight: number;
  format: 'png' | 'jpeg';
  bytes: number;
  base64: string;
}

export interface VisualSourceOk {
  status: 'ok';
  sourceId: string;
  projectId: string;
  knowledgeBaseId: string;
  name: string;
  format: string;
  width: number;
  height: number;
  /** The ORIENTED analysis grid the tile coordinates live in (EXIF applied). */
  analysisWidth?: number;
  analysisHeight?: number;
  bytes: number;
  sha256: string;
  ingestedVision: boolean;
  visionModel?: string | null;
  /** The `asset_vision_revisions.id` that was current when this resolved. */
  visionRevisionId?: string | null;
  visualClass?: string;
  tileCount?: number;
  tiles?: VisualTile[];
  presentation?: VisualPresentation;
}

export interface VisualSourceUnavailable {
  status: 'unavailable';
  code: VisualUnavailableCode;
  reason: string;
}

export type VisualSourceResolution = VisualSourceOk | VisualSourceUnavailable;

/**
 * Resolve one visual source, read-only. `includePresentation: false` asks for
 * metadata only — the write-time validation does not need to move bytes.
 */
export async function resolveVisualSource(
  sourceId: string,
  projectId: string,
  includePresentation = true
): Promise<VisualSourceResolution> {
  try {
    const result = await tauriAdapter.invoke<VisualSourceResolution>('knowledgebase_resolve_visual_source', {
      sourceId,
      projectId,
      includePresentation,
    });
    if (!result || typeof result !== 'object' || (result as any).status !== 'ok') {
      const unavailable = result as Partial<VisualSourceUnavailable> | null;
      return {
        status: 'unavailable',
        code: (unavailable?.code as VisualUnavailableCode) ?? 'unreadable',
        reason: String(unavailable?.reason ?? 'The source image could not be resolved.'),
      };
    }
    return result;
  } catch (error) {
    // The command refuses only on an internal failure; it is still an honest
    // "cannot show this image", never a reason to show a different one.
    return {
      status: 'unavailable',
      code: 'unreadable',
      reason: error instanceof Error ? error.message : String(error),
    };
  }
}

/** The data URL the UI renders — the presentation derivative, never the original. */
export function visualPresentationDataUrl(resolution: VisualSourceOk): string | null {
  const presentation = resolution.presentation;
  if (!presentation?.base64) return null;
  return `data:image/${presentation.format};base64,${presentation.base64}`;
}

/** One region's data URL, with its source coordinates preserved by the caller. */
export function visualTileDataUrl(tile: VisualTile): string {
  return `data:image/${tile.format};base64,${tile.base64}`;
}

/**
 * The state a revision's visual block is in NOW.
 *
 * `changed` is the Capability-15 guard: with managed immutable storage this is
 * reachable only by tampering, which is exactly why it exists — a revision must
 * never silently display new bytes as the evidence it referenced.
 */
export type VisualEvidenceState =
  | { kind: 'ok'; resolution: VisualSourceOk }
  | { kind: 'changed'; resolution: VisualSourceOk }
  | { kind: 'unavailable'; code: VisualUnavailableCode; reason: string };

export function visualEvidenceState(
  block: Pick<VisualEvidenceBlock, 'contentSha256'>,
  resolution: VisualSourceResolution
): VisualEvidenceState {
  if (resolution.status !== 'ok') {
    return { kind: 'unavailable', code: resolution.code, reason: resolution.reason };
  }
  const stamped = String(block.contentSha256 ?? '').trim().toLowerCase();
  if (stamped && stamped !== String(resolution.sha256 ?? '').trim().toLowerCase()) {
    return { kind: 'changed', resolution };
  }
  return { kind: 'ok', resolution };
}

/**
 * What the DOCUMENT currently records for one visual block id — the evidence
 * identity an edit may not silently replace.
 */
export interface RecordedVisualEvidence {
  sourceId: string;
  contentSha256?: string;
}

/**
 * Resolve and STAMP every visual block before it is stored — the ONE write-time
 * authority gate for image evidence, used by the tool executor AND by the
 * preview-apply card (a human applying Atlas's proposal writes through the same
 * rule as Atlas writing directly).
 *
 *   • the source must exist, be an IMAGE, and belong to THIS project's
 *     notebooks (the resolver re-proves all three);
 *   • an EXISTING block (`recordedVisuals`, keyed by block id) may not be
 *     RE-POINTED to a different source, and its stored bytes may not have
 *     changed — refused rather than silently replacing what the revision
 *     records. The comparison is against the DOCUMENT's record, never against
 *     whatever the model supplied: read-back never shows the stamp, so a
 *     model's replacement block normally carries none, and the old check (only
 *     the model's own hash) let a same-id `replace_block` swap Photo A for
 *     Photo B (3.79.1). Replacing evidence deliberately is a delete + insert,
 *     which is explicit and auditable;
 *   • a newly written block's stamp is the app's to set, and a model-supplied
 *     hash on it is overwritten — the model cannot author evidence identity.
 */
export async function stampVisualEvidence(
  blocks: ArtifactBlock[],
  projectId: string,
  recordedVisuals: Map<string, RecordedVisualEvidence> = new Map()
): Promise<
  | { ok: true; blocks: ArtifactBlock[]; records: Map<string, VisualManifestRecord> }
  | { ok: false; message: string }
> {
  const visualBlocks = blocks.filter((b): b is VisualEvidenceBlock => b.type === 'visual_evidence');
  if (visualBlocks.length === 0) return { ok: true, blocks, records: new Map() };
  if (visualBlocks.length > 30) {
    return {
      ok: false,
      message: `The document names ${visualBlocks.length} images — more than the 30 this app embeds as evidence. Nothing was changed.`,
    };
  }
  const records = new Map<string, VisualManifestRecord>();
  const stamped = new Map<string, ArtifactBlock>();
  for (const block of visualBlocks) {
    const resolution = await resolveVisualSource(block.sourceId, projectId, false);
    const shown = String(block.viewLabel ?? block.caption ?? block.sourceId).replace(/\s+/g, ' ').trim().slice(0, 80);
    if (resolution.status !== 'ok') {
      return {
        ok: false,
        message:
          resolution.code === 'not_authorized'
            ? `Image evidence "${shown}" names a source that is not in this project's documents. Use only image sources this project has. Nothing was changed.`
            : resolution.code === 'not_found'
              ? `Image evidence "${shown}" names a source that does not exist. Use only image sources you were shown. Nothing was changed.`
              : `Image evidence "${shown}" cannot be used: ${resolution.reason} Nothing was changed.`,
      };
    }
    const recorded = recordedVisuals.get(block.id);
    if (recorded) {
      if (recorded.sourceId !== block.sourceId) {
        return {
          ok: false,
          message:
            `The edit re-points recorded image evidence ("${shown}") to a different source, ` +
            'so it was refused rather than silently replacing what this revision records. ' +
            'Delete the old image and insert the new one if that is the intent. Nothing was changed.',
        };
      }
      const recordedSha = String(recorded.contentSha256 ?? '').trim().toLowerCase();
      const resolvedSha = String(resolution.sha256 ?? '').trim().toLowerCase();
      if (recordedSha && recordedSha !== resolvedSha) {
        return {
          ok: false,
          message:
            `The image recorded in this document ("${shown}") no longer matches its stored content, ` +
            'so the edit was refused rather than replacing evidence. Nothing was changed.',
        };
      }
    }
    const format = (VISUAL_EVIDENCE_FORMATS as readonly string[]).includes(resolution.format)
      ? (resolution.format as VisualEvidenceBlock['imageFormat'])
      : undefined;
    stamped.set(block.id, {
      ...block,
      sourceType: 'source',
      sourceId: resolution.sourceId,
      contentSha256: resolution.sha256,
      ...(format ? { imageFormat: format } : {}),
      ...(resolution.width > 0 ? { imageWidth: resolution.width } : {}),
      ...(resolution.height > 0 ? { imageHeight: resolution.height } : {}),
    });
    records.set(block.id, {
      ...(resolution.sha256 ? { contentSha256: resolution.sha256 } : {}),
      ...(format ? { format } : {}),
      ...(resolution.width > 0 ? { width: resolution.width } : {}),
      ...(resolution.height > 0 ? { height: resolution.height } : {}),
      analysis: resolution.ingestedVision ? 'ingest_vision' : 'none_recorded',
      ...(resolution.visionModel ? { visionModel: resolution.visionModel } : {}),
      // The exact analysis revision this revision was authored against. A later
      // re-analysis appends a NEW revision and cannot change this record — so a
      // published Work Product keeps its historical meaning (Blocker 2D).
      ...(resolution.visionRevisionId ? { analysisRevisionId: resolution.visionRevisionId } : {}),
    });
  }
  return { ok: true, blocks: blocks.map((b) => stamped.get(b.id) ?? b), records };
}
