/**
 * Conversation-scoped attachment materials.
 *
 * The bridge between "the model read an attachment mid-turn" and "the artifact
 * revision records where its evidence came from". Deliberately the SAME shape
 * as `workingSet.ts`: a module-level in-memory map, cleared when the
 * conversation id or the project changes, never persisted. A restart loses the
 * TEXT (the model can read the file again); what persists is the provenance
 * already written into a revision manifest, which is the durable fact.
 *
 * These materials are NOT canonical truth and NOT project knowledge for the
 * autonomous loop: no `autonomousAgent/**` module imports this file (guarded
 * by `attachmentLoopIsolation.test.ts`).
 */

import type { AttachmentChunkWire, AttachmentMaterial } from './types';

export const MAX_MATERIALS_PER_CONVERSATION = 8;
export const MAX_CHUNKS_PER_MATERIAL = 400;

const materials = new Map<string, AttachmentMaterial[]>();

function conversationKey(conversationId: string | undefined): string {
  return String(conversationId ?? '').trim() || 'default';
}

export function attachmentMaterialId(
  communicationId: string,
  attachmentIndex: number,
  contentSha256: string
): string {
  const sha = String(contentSha256 ?? '').slice(0, 8);
  return `att:${communicationId}:${attachmentIndex}:${sha}`;
}

/**
 * Record a successfully read attachment for this conversation. Re-reading the
 * same bytes replaces the earlier copy (the id is content-versioned); a NEW
 * content version of the same attachment is a NEW material.
 */
export function registerAttachmentMaterial(
  conversationId: string | undefined,
  material: AttachmentMaterial
): void {
  const key = conversationKey(conversationId);
  const existing = materials.get(key) ?? [];
  const withoutDuplicate = existing.filter((m) => m.id !== material.id);
  const capped: AttachmentMaterial = {
    ...material,
    chunks: (material.chunks ?? []).slice(0, MAX_CHUNKS_PER_MATERIAL) as AttachmentChunkWire[],
  };
  // Newest first, bounded: the most recently read file survives the cap.
  const next = [capped, ...withoutDuplicate].slice(0, MAX_MATERIALS_PER_CONVERSATION);
  materials.set(key, next);
}

export function getAttachmentMaterials(conversationId: string | undefined): AttachmentMaterial[] {
  return materials.get(conversationKey(conversationId)) ?? [];
}

/** Materials recorded for one project -- the only ones an artifact may cite. */
export function getProjectAttachmentMaterials(
  conversationId: string | undefined,
  projectId: string
): AttachmentMaterial[] {
  return getAttachmentMaterials(conversationId).filter((m) => m.projectId === projectId);
}

/** Cleared whenever the conversation id or the active project changes. */
export function clearAttachmentMaterials(): void {
  materials.clear();
}
