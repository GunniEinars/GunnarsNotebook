/**
 * Atlas Memory — LEGACY, READ-ONLY (Stage 6, Phase 4).
 *
 * `atlas_memory` (schema v20) held model-generated "Minni" rows that Atlas
 * extracted from its own autonomous decisions and injected back into every chat
 * and loop prompt. Stage 6 retired that mechanism:
 *
 *   • the model writer (`extractMemory`) is GONE — no cycle creates a row;
 *   • the ambient loaders (`loadRelevantMemories`, and every prompt injection)
 *     are GONE — Mina is not chat or loop context;
 *   • the manual writer/edit/delete helpers are GONE — MemoryVault no longer
 *     mutates the legacy store;
 *   • NEW user memory is a durable assertion (`project_memory_assertions`), via
 *     `lib/assertions/repository.ts`.
 *
 * WHAT REMAINS HERE IS READING ONLY: `listAllMemories` for explicit legacy
 * inspection in MemoryVault, and `formatMemoriesForPrompt` for rendering legacy
 * rows. The Rust `atlas_memory` table and its commands are deliberately kept for
 * backup/restore compatibility and historical audit — never dropped, never
 * backfilled into assertions (legacy rows lack trusted project scope,
 * sourceClass, evidenceBasis, currentness and provenance, so an automatic
 * conversion would invent trust).
 *
 * Storage: `atlas_memory` table via `ipc.atlasMemory.list` (Rust = source of
 * truth). Pre-v20 memories were notes with metadata.type = 'atlas_memory'; they
 * are backfilled into the table by the additive v20 boot migration (source notes
 * are left in place, so the notes board still filters them out by type).
 * UI: MemoryVault.tsx page at /memory (legacy section + durable assertions).
 */

import { ipc } from './ipc';
import { encodeEvidenceValue } from './evidence/serialize';
import type { AtlasMemory as AtlasMemoryWire, AtlasMemoryMeta as AtlasMemoryMetaWire } from './bindings';

// ============================================================================
// Types
// ============================================================================

export type MemoryCategory = 'decision' | 'pattern' | 'insight' | 'fact';
export type MemorySource = 'atlas' | 'manual';

// Derived from the ts-rs–generated wire types (Rust = source of truth, schema v20
// atlas_memory table). source/category narrowed to their enums; projectId optional.
export interface AtlasMemoryMeta extends Omit<AtlasMemoryMetaWire, 'type' | 'source' | 'category' | 'projectId'> {
  type: 'atlas_memory';
  source: MemorySource;
  category: MemoryCategory;
  projectId?: string;
}

export interface AtlasMemoryEntry extends Omit<AtlasMemoryWire, 'metadata'> {
  metadata: AtlasMemoryMeta;
}

// ============================================================================
// Prompt Formatting (legacy rendering only — no production prompt caller)
// ============================================================================

/**
 * ONE MEMORY PER LINE, and the line's structure — the number, the `[CATEGORY
 * [scope]]` bracket — is the application's. A memory's title and content are
 * Atlas's OWN prior prose, which is not a reason to trust them: the prose was
 * written from project evidence, and evidence can be hostile. `title` had no
 * whitespace handling at all and `preview` replaced only `\n` (a bare `\r`
 * survived), so a memory title carrying a newline forged a second numbered
 * line claiming a DECISION the project never took. Both go through the ONE
 * encoding contract (`evidence/serialize.ts`); the category and the tag come
 * from the app's own vocabulary.
 *
 * STAGE 6 — kept as the legacy display formatter. It is NO LONGER called on any
 * chat or loop path; those injections were removed in Phase 4.
 */
export function formatMemoriesForPrompt(memories: AtlasMemoryEntry[]): string {
  if (memories.length === 0) return '';

  const lines = memories.map((m, i) => {
    const cat     = m.metadata.category.toUpperCase();
    const proj    = m.metadata.projectId ? ` [${m.metadata.tags?.[0] ?? 'project'}]` : ' [global]';
    const preview = encodeEvidenceValue(m.content, 200);
    // STAGE 5 — Minni is MODEL-AUTHORED synthesis, not project truth. The
    // marker keeps a later reader (or the loop) from reading a remembered
    // interpretation as a canonical fact. It is manifest-ineligible by nature
    // and never enters `source_manifest`.
    return `${i + 1}. [${cat}${proj}] [model-generated] ${encodeEvidenceValue(m.title, 120)}: ${preview}`;
  });

  return lines.join('\n');
}

// ============================================================================
// Listing for UI (explicit legacy inspection)
// ============================================================================

export async function listAllMemories(): Promise<AtlasMemoryEntry[]> {
  try {
    const memories = await ipc.atlasMemory.list<AtlasMemoryEntry[]>();
    if (!memories) return [];

    memories.sort((a, b) => b.createdAt - a.createdAt);
    return memories;
  } catch (err) {
    console.warn('[AtlasMemory] listAllMemories failed:', err);
    return [];
  }
}
