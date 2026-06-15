/**
 * Atlas Memory — Persistent knowledge extraction and recall.
 *
 * Atlas extracts memories from its own autonomous decisions and stores them as
 * notes with metadata.type = 'atlas_memory'. These are then injected back into
 * future prompts so Atlas can recall patterns, decisions, and project facts
 * across sessions — giving it a persistent brain.
 *
 * Storage: reuses the existing notes table + metadata JSON (schema v6, no migration needed).
 * UI: MemoryVault.tsx page at /memory.
 *
 * ── Spam prevention (multi-layer) ────────────────────────────────────────────
 *
 * The original implementation created a new atlas_memory note on EVERY successful
 * Atlas action if the reasoning contained any of a broad set of keywords.
 * This caused the same overdue/urgent task to generate many near-identical notes
 * every cycle. Three guard layers now prevent this:
 *
 *   1. TOOL GATE: only write/create tools generate memories.
 *      update_task, list_*, whats_next etc. are excluded — they represent
 *      routine maintenance, not new decisions worth remembering.
 *
 *   2. KEYWORD GATE: reasoning must contain past-tense / completed-action
 *      keywords ("created", "submitted", "escalated" ...) rather than
 *      present-state observations ("has urgent priority", "is overdue").
 *
 *   3. DEDUP GATE (two tiers):
 *      a) Session cache — an in-memory Set of normalised title fingerprints
 *         seeded from SQLite on first extraction. Zero IPC cost for intra-
 *         session duplicates.
 *      b) Jaccard similarity — if any recently stored title shares ≥ 50 % of
 *         its meaningful words with the new title, the new entry is dropped.
 *
 *   4. DAILY CAP: at most MAX_EXTRACTIONS_PER_DAY new atlas_memory notes
 *      created in any 24-hour window (counted across all projects).
 */

import { ipc } from './ipc';
import type { AgentPlan } from './autonomousAgent/types';

// ============================================================================
// Types
// ============================================================================

export type MemoryCategory = 'decision' | 'pattern' | 'insight' | 'fact';
export type MemorySource = 'atlas' | 'manual';

export interface AtlasMemoryMeta {
  type: 'atlas_memory';
  source: MemorySource;
  category: MemoryCategory;
  confidence: number;
  projectId?: string;
  lastAccessed: number;
  accessCount: number;
  tags: string[];
}

export interface AtlasMemoryEntry {
  id: string;
  title: string;
  content: string;
  metadata: AtlasMemoryMeta;
  createdAt: number;
  updatedAt: number;
}

// ============================================================================
// Spam-prevention constants
// ============================================================================

/**
 * Only these tools represent a genuinely NEW decision worth remembering.
 * update_* and list_* tools are excluded — they are routine maintenance and
 * will otherwise spam the same task observation on every cycle.
 */
const MEMORY_WORTHY_TOOLS = new Set([
  'create_rfi',
  'create_risk',
  'create_task',
  'create_change_order',
  'create_submittal',
  'create_transmittal',
  'send_telegram_message',
]);

/**
 * Reasoning must contain at least one past-tense completion keyword.
 * This replaces the old broad set that included situational words like
 * 'urgent', 'priority', 'overdue' — which are present in virtually every
 * Atlas reasoning string and were the main cause of note spam.
 */
const COMPLETION_KEYWORDS = [
  'created',
  'submitted',
  'logged',
  'flagged',
  'escalated',
  'approved',
  'rejected',
  'scheduled',
  'sent to',
  'notified',
  'informed',
  'requested',
  'decided',
  'raised rfi',
  'filed',
  'recorded',
  'reported',
  'documented',
];

/** Maximum atlas_memory notes Atlas may create across all projects in one day. */
const MAX_EXTRACTIONS_PER_DAY = 5;

/** How far back to look when checking for near-duplicate titles. */
const DEDUP_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

// ============================================================================
// Session-level dedup cache
// ============================================================================

/**
 * Normalised title fingerprints of every atlas_memory note created or seen
 * during this app session. Seeded from SQLite on first extraction so it
 * covers notes from previous sessions as well (within DEDUP_WINDOW_MS).
 *
 * Using a fingerprint (sorted significant words joined) means two titles that
 * describe the same event with different phrasing still collide.
 */
let _titleCache: Set<string> | null = null;

/** How many atlas_memory notes have been extracted THIS session. */
let _extractionsThisSession = 0;

/** Timestamp of the start of the 24h window used by the daily cap. */
let _dailyWindowStart = 0;
let _dailyCount = 0;

/** Seed the title cache from SQLite. Runs once per session. */
async function _ensureCacheLoaded(): Promise<void> {
  if (_titleCache !== null) return;

  _titleCache = new Set<string>();
  _dailyWindowStart = Date.now() - 24 * 60 * 60 * 1000;
  _dailyCount = 0;

  try {
    const notes = await ipc.note.list<any[]>().catch(() => [] as any[]);
    const cutoff = Date.now() - DEDUP_WINDOW_MS;

    for (const note of notes || []) {
      try {
        const meta = typeof note.metadata === 'string'
          ? JSON.parse(note.metadata)
          : (note.metadata ?? {});
        if (meta?.type !== 'atlas_memory') continue;

        const createdAt = note.created_at ?? note.createdAt ?? 0;
        if (createdAt < cutoff) continue;

        _titleCache.add(_fingerprint(note.title || ''));

        // Count notes in the last 24h for the daily cap
        if (createdAt >= _dailyWindowStart) {
          _dailyCount++;
        }
      } catch { /* non-critical */ }
    }
  } catch {
    // SQLite not ready — cache will remain empty, dedup best-effort
  }
}

/**
 * Normalise a title to a stable fingerprint for similarity comparison.
 * Steps: lowercase → strip punctuation → split on whitespace →
 *        keep words ≥ 4 chars → sort → join.
 *
 * "Task 'Foo Bar' has an urgent priority a…"
 *   → { task, urgnt, priority, ... } → sorted & joined
 */
function _fingerprint(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 4)
    .sort()
    .join(' ');
}

/**
 * Jaccard similarity between two fingerprint strings.
 * Returns a value in [0, 1]; 1 = identical word sets.
 */
function _jaccard(a: string, b: string): number {
  const setA = new Set(a.split(' ').filter(Boolean));
  const setB = new Set(b.split(' ').filter(Boolean));
  if (setA.size === 0 && setB.size === 0) return 1;
  const intersection = [...setA].filter((w) => setB.has(w)).length;
  const union = new Set([...setA, ...setB]).size;
  return union === 0 ? 0 : intersection / union;
}

// ============================================================================
// Tool → category mapping
// ============================================================================

const TOOL_CATEGORY_MAP: Record<string, MemoryCategory> = {
  create_risk:          'decision',
  create_rfi:           'decision',
  create_task:          'decision',
  create_submittal:     'decision',
  create_change_order:  'decision',
  create_transmittal:   'decision',
  send_telegram_message:'fact',
};

// ============================================================================
// Extraction
// ============================================================================

/**
 * Extract and save a memory from an autonomous action.
 *
 * Multi-layer spam prevention prevents this from creating near-duplicate
 * notes for the same recurring situation (e.g., the same overdue task being
 * acted on every cycle).
 *
 * Always resolves without throwing — never blocks the agent loop.
 */
export async function extractMemory(
  plan: AgentPlan,
  projectId: string,
  projectName: string
): Promise<void> {
  try {
    if (!plan.reasoning || plan.steps.length === 0) return;

    const firstStep = plan.steps[0];
    const toolName  = firstStep?.toolName ?? 'unknown';

    // ── Gate 1: only create-type tools ──────────────────────────────────────
    if (!MEMORY_WORTHY_TOOLS.has(toolName)) return;

    // ── Gate 2: reasoning must describe a completed action ──────────────────
    const reasoning = plan.reasoning.toLowerCase();
    const hasCompletionKeyword = COMPLETION_KEYWORDS.some((kw) => reasoning.includes(kw));
    if (!hasCompletionKeyword) return;

    // ── Build title ──────────────────────────────────────────────────────────
    const firstSentence = plan.reasoning.split(/[.!?]/)[0].trim();
    const title = firstSentence.length > 80
      ? firstSentence.slice(0, 80).trimEnd() + '…'
      : firstSentence || `${toolName} decision`;

    const fp = _fingerprint(title);

    // ── Gate 3a: seed cache if needed, then check session cache ─────────────
    await _ensureCacheLoaded();

    if (_titleCache!.has(fp)) {
      console.log(`[AtlasMemory] Skipping (session cache hit): "${title}"`);
      return;
    }

    // ── Gate 3b: Jaccard similarity against all cached fingerprints ──────────
    for (const existingFp of _titleCache!) {
      if (_jaccard(fp, existingFp) >= 0.5) {
        console.log(`[AtlasMemory] Skipping (Jaccard similarity): "${title}"`);
        return;
      }
    }

    // ── Gate 4: daily cap ────────────────────────────────────────────────────
    const now = Date.now();
    const dayStart = now - 24 * 60 * 60 * 1000;
    if (_dailyWindowStart < dayStart) {
      // Roll the window forward and re-count from the cache
      _dailyWindowStart = dayStart;
      _dailyCount = 0; // conservative: reset — the cap only blocks runaway bursts
    }
    if (_dailyCount >= MAX_EXTRACTIONS_PER_DAY) {
      console.log(`[AtlasMemory] Daily cap reached (${_dailyCount}) — skipping extraction`);
      return;
    }

    // ── All gates passed — persist ───────────────────────────────────────────
    const category  = TOOL_CATEGORY_MAP[toolName] ?? 'insight';
    const confidence = plan.steps.length >= 2 ? 0.9 : 0.7;
    const content    = `${plan.reasoning}\n\nAction taken: ${toolName}(${JSON.stringify(firstStep?.args ?? {})})`;

    const meta: AtlasMemoryMeta = {
      type: 'atlas_memory',
      source: 'atlas',
      category,
      confidence,
      projectId: projectId || undefined,
      lastAccessed: now,
      accessCount: 0,
      tags: [projectName, toolName, category].filter(Boolean),
    };

    await ipc.note.create({
      title,
      content,
      plainText: content,
      projectId: null, // Global — accessible across projects
      tags: [],
      metadata: meta,
    });

    // Update caches
    _titleCache!.add(fp);
    _dailyCount++;
    _extractionsThisSession++;

    console.log(`[AtlasMemory] Extracted ${category} memory (${_dailyCount}/${MAX_EXTRACTIONS_PER_DAY} today): "${title}"`);
  } catch (err) {
    // Never block the agent loop
    console.warn('[AtlasMemory] Extract failed (non-fatal):', err);
  }
}

// ============================================================================
// Loading & Ranking
// ============================================================================

/**
 * Load all Atlas Memory entries, ranked by recency + frequency + confidence.
 * @param projectId  Prefer memories for this project; also includes global memories.
 * @param limit      Max entries to return (default 5).
 */
export async function loadRelevantMemories(
  projectId: string | null,
  limit = 5
): Promise<AtlasMemoryEntry[]> {
  try {
    const allNotes = await ipc.note.list<any[]>() as any[];
    if (!allNotes || allNotes.length === 0) return [];

    const memories: AtlasMemoryEntry[] = [];
    for (const note of allNotes) {
      let meta: any;
      try {
        meta = typeof note.metadata === 'string' ? JSON.parse(note.metadata) : (note.metadata ?? {});
      } catch {
        continue;
      }
      if (meta?.type !== 'atlas_memory') continue;

      memories.push({
        id: note.id,
        title: note.title,
        content: note.content || note.plainText || '',
        metadata: meta as AtlasMemoryMeta,
        createdAt: note.created_at ?? note.createdAt ?? Date.now(),
        updatedAt: note.updated_at ?? note.updatedAt ?? Date.now(),
      });
    }

    if (memories.length === 0) return [];

    const now = Date.now();
    const scored = memories.map((m) => {
      const daysSince        = (now - m.createdAt) / 86_400_000;
      const recencyScore     = Math.exp(-daysSince / 14);
      const accessFreqScore  = Math.log1p(m.metadata.accessCount || 0) / Math.log1p(50);
      const confidence       = m.metadata.confidence ?? 0.7;
      const projectBoost     = m.metadata.projectId === projectId ? 0.2 : 0;
      const score = 0.5 * recencyScore + 0.2 * accessFreqScore + 0.1 * confidence + projectBoost;
      return { memory: m, score };
    });

    scored.sort((a, b) => b.score - a.score);

    const top = scored.slice(0, limit).map((s) => s.memory);

    // Track access counts
    top.forEach((m) => {
      const updatedMeta: AtlasMemoryMeta = {
        ...m.metadata,
        accessCount:  (m.metadata.accessCount || 0) + 1,
        lastAccessed: now,
      };
      ipc.note.update(m.id, { metadata: updatedMeta }).catch((e) =>
        console.warn('[AtlasMemory] Failed to update memory access count:', e)
      );
    });

    return top;
  } catch (err) {
    console.warn('[AtlasMemory] Load failed (non-fatal):', err);
    return [];
  }
}

// ============================================================================
// Prompt Formatting
// ============================================================================

export function formatMemoriesForPrompt(memories: AtlasMemoryEntry[]): string {
  if (memories.length === 0) return '';

  const lines = memories.map((m, i) => {
    const cat     = m.metadata.category.toUpperCase();
    const proj    = m.metadata.projectId ? ` [${m.metadata.tags?.[0] ?? 'project'}]` : ' [global]';
    const preview = m.content.slice(0, 200).replace(/\n/g, ' ');
    return `${i + 1}. [${cat}${proj}] ${m.title}: ${preview}`;
  });

  return lines.join('\n');
}

// ============================================================================
// Listing for UI
// ============================================================================

export async function listAllMemories(): Promise<AtlasMemoryEntry[]> {
  try {
    const allNotes = await ipc.note.list<any[]>() as any[];
    if (!allNotes) return [];

    const memories: AtlasMemoryEntry[] = [];
    for (const note of allNotes) {
      let meta: any;
      try {
        meta = typeof note.metadata === 'string' ? JSON.parse(note.metadata) : (note.metadata ?? {});
      } catch {
        continue;
      }
      if (meta?.type !== 'atlas_memory') continue;

      memories.push({
        id: note.id,
        title: note.title,
        content: note.content || note.plainText || '',
        metadata: meta as AtlasMemoryMeta,
        createdAt: note.created_at ?? note.createdAt ?? Date.now(),
        updatedAt: note.updated_at ?? note.updatedAt ?? Date.now(),
      });
    }

    memories.sort((a, b) => b.createdAt - a.createdAt);
    return memories;
  } catch (err) {
    console.warn('[AtlasMemory] listAllMemories failed:', err);
    return [];
  }
}

// ============================================================================
// Manual memory management
// ============================================================================

export async function saveManualMemory(
  title: string,
  content: string,
  category: MemoryCategory,
  projectId?: string,
  projectName?: string
): Promise<void> {
  const meta: AtlasMemoryMeta = {
    type: 'atlas_memory',
    source: 'manual',
    category,
    confidence: 1.0,
    projectId,
    lastAccessed: Date.now(),
    accessCount: 0,
    tags: [projectName, category].filter(Boolean) as string[],
  };

  await ipc.note.create({
    title,
    content,
    plainText: content,
    projectId: null,
    tags: [],
    metadata: meta,
  });

  // Keep session cache consistent with manually added memories too
  if (_titleCache) {
    _titleCache.add(_fingerprint(title));
  }
}

export async function updateMemory(
  id: string,
  updates: Partial<Pick<AtlasMemoryEntry, 'title' | 'content'>> & { category?: MemoryCategory }
): Promise<void> {
  const existing = await ipc.note.get<any>(id).catch(() => null);
  if (!existing) return;

  let meta: any = {};
  try {
    meta = typeof existing.metadata === 'string' ? JSON.parse(existing.metadata) : (existing.metadata ?? {});
  } catch { /* ok */ }

  if (updates.category) meta.category = updates.category;

  await ipc.note.update(id, {
    title:     updates.title   ?? existing.title,
    content:   updates.content ?? existing.content,
    plainText: updates.content ?? existing.plain_text ?? '',
    metadata:  meta,
  });
}

export async function deleteMemory(id: string): Promise<void> {
  await ipc.note.delete(id);
}
