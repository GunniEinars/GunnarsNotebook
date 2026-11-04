/**
 * Multi-Document Synthesis Service
 *
 * Ingests N documents from a project-linked KB, extracts per-doc structure
 * in parallel, then runs a synthesis pass that cross-references entities,
 * dates, and decisions across all docs — producing a unified extraction
 * result with phases, dependencies, and stakeholder resolution.
 *
 * Architecture:
 *   1. Per-doc extraction (parallel, LOCAL via localDocAnalyzer)
 *   2. Cross-doc synthesis (CLOUD-FIRST when available, local map-reduce fallback)
 *   3. WBS phase assembly (template-guided or inferred)
 *   4. Dependency inference (sequential clues, date ordering)
 */

import type { CloudService } from './cloudProviderFactory';
import {
  authorizeFeatureCloudDispatch,
  featureCloudService,
} from './featureCloudConsent';
import { ollamaService } from './ollamaService';
import { tauriAdapter } from './tauriAdapter';
import { detectLanguage } from './catchup/languageDetector';
import { MODELS } from './models';
import { appLog, appWarn, appError } from '../store/useLogStore';
import { buildAtlasAgentPrompt } from './atlasPrompt';
import { formatDate } from './dateFormat';

// ── Types ────────────────────────────────────────────────────────────────────

export interface PerDocExtraction {
  docId: string;
  docName: string;
  keyFacts: string[];
  dates: Array<{ date: string; context: string; source: string }>;
  decisions: string[];
  actionItems: Array<{ task: string; owner?: string; dueDate?: string }>;
  stakeholders: Array<{ name: string; role?: string }>;
  risks: Array<{ description: string; severity: 'low' | 'medium' | 'high' }>;
  summary: string;
  /** Sections extracted (for source attribution) */
  sections: string[];
  /** Full scaffold items extracted from this document (tasks, events, milestones, notes) */
  scaffoldItems: ScaffoldItemExtended[];
  /** Extraction error if individual doc failed */
  error?: string;
}

export interface PhaseExtraction {
  name: string;
  description: string;
  order: number;
  tasks: ScaffoldItemExtended[];
  milestones: ScaffoldItemExtended[];
  risks: string[];
}

export interface ScaffoldItemExtended {
  type: 'task' | 'event' | 'note' | 'risk' | 'rfi' | 'submittal';
  title: string;
  /** Task description / work scope detail */
  description?: string;
  content?: string;
  date?: string;
  priority?: string;
  confidence: number;
  /** Phase this item belongs to */
  parentPhase?: string;
  /** Effort estimate */
  estimatedHours?: number;
  /** Tags (RFI, Submittal, etc.) */
  tags?: string[];
  /** Titles of tasks this depends on */
  dependencies?: string[];
  /** Confidence of dependency inference */
  dependencyConfidence?: number;
  /** Which doc this came from */
  sourceDocId?: string;
  /** Human-readable doc name */
  sourceDocName?: string;
  /** Section heading in the doc */
  sourceSection?: string;
  /** Source of the document: knowledge base or attached folder */
  source?: 'kb' | 'folder';
}

export interface CrossDocSynthesis {
  /** Merged stakeholders resolved across documents */
  unifiedStakeholders: Array<{ name: string; roles: string[]; mentionedIn: string[] }>;
  /** Unified chronological timeline */
  unifiedTimeline: Array<{ date: string; events: Array<{ docName: string; description: string }> }>;
  /** Conflicting dates detected */
  conflictingDates: Array<{ date1: string; date2: string; context: string }>;
  /** Phases extracted from documents */
  phases: PhaseExtraction[];
  /** Items that couldn't be assigned to a phase */
  unassignedItems: ScaffoldItemExtended[];
  /** All extracted items flattened */
  allItems: ScaffoldItemExtended[];
}

export interface SynthesisOptions {
  /** Optional template ID to guide phase mapping */
  templateId?: string;
  /** Optional template phases for WBS guidance */
  templatePhases?: Array<{ name: string; order: number }>;
  /** Project type hint */
  projectType?: string;
  /** Abort signal for cancellation */
  signal?: AbortSignal;
  /** `interactive` only from a UI surface; headless fails closed without a grant. */
  surface?: 'interactive' | 'headless';
  /** A live cloud authorization from an enclosing turn. */
  authorization?: import('./cloudConsent').TurnCloudAuthorization | null;
}

export interface SynthesisResult {
  projectId: string;
  projectName: string;
  perDocExtractions: PerDocExtraction[];
  synthesis: CrossDocSynthesis;
  processingTimeMs: number;
  error?: string;
}

// ── Constants ────────────────────────────────────────────────────────────────

const PER_DOC_MAX_CHARS = 45000; // Match scaffoldService's limit
const SYNTHESIS_MAX_CHARS = 30000; // For cross-doc synthesis prompt
const LEVENSHTEIN_THRESHOLD = 2; // For stakeholder name dedup
const PER_DOC_TIMEOUT_MS = 120_000; // 2 min max per document

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return Promise.race([
    promise,
    new Promise<T>((_, reject) =>
      setTimeout(() => reject(new Error(`Timed out after ${ms / 1000}s: ${label}`)), ms)
    ),
  ]);
}

// ── Fuzzy string matching (Levenshtein distance) ─────────────────────────────

function levenshtein(a: string, b: string): number {
  const an = a.toLowerCase().trim();
  const bn = b.toLowerCase().trim();
  if (an === bn) return 0;
  if (!an.length) return bn.length;
  if (!bn.length) return an.length;

  const matrix: number[][] = [];
  for (let i = 0; i <= bn.length; i++) matrix[i] = [i];
  for (let j = 0; j <= an.length; j++) matrix[0][j] = j;

  for (let i = 1; i <= bn.length; i++) {
    for (let j = 1; j <= an.length; j++) {
      const cost = bn[i - 1] === an[j - 1] ? 0 : 1;
      matrix[i][j] = Math.min(
        matrix[i - 1][j] + 1,
        matrix[i][j - 1] + 1,
        matrix[i - 1][j - 1] + cost
      );
    }
  }
  return matrix[bn.length][an.length];
}

// ── Phase 1: Per-Document Extraction ────────────────────────────────────────

async function extractSingleDoc(
  docId: string,
  docName: string,
  docContent: string,
  onProgress?: (msg: string) => void,
  authorizedCloudService: CloudService | null = null
): Promise<PerDocExtraction> {
  const result: PerDocExtraction = {
    docId,
    docName,
    keyFacts: [],
    dates: [],
    decisions: [],
    actionItems: [],
    stakeholders: [],
    risks: [],
    summary: '',
    sections: [],
    scaffoldItems: [],
  };

  try {
    onProgress?.(`Extracting from "${docName}"…`);

    // Single AI call with timeout — cloud-first, local fallback.
    // localDocAnalyzer was removed: it was a redundant local-only pass adding 40s+
    // per document with no benefit over extractScaffoldItems.
    const scaffoldItems = await withTimeout(
      extractScaffoldItems(docContent, docName, docId, authorizedCloudService),
      PER_DOC_TIMEOUT_MS,
      docName
    );

    result.scaffoldItems = scaffoldItems;

    // Derive secondary metadata from scaffold items (no extra AI call needed)
    result.actionItems = scaffoldItems
      .filter((i) => i.type === 'task')
      .map((i) => ({ task: i.title, owner: undefined, dueDate: i.date }));
    result.risks = scaffoldItems
      .filter((i) => i.tags?.includes('risk'))
      .map((i) => ({ description: i.title, severity: 'medium' as const }));

    // Regex stakeholder extraction (zero AI cost)
    const stakeholderPatterns = [
      /(?:project\s+manager|PM|verkefnastjóri)[:\s]+([A-ZÁÐÉÍÓÚÝÞÆÖ][a-záðéíóúýþæö]+(?:\s+[A-ZÁÐÉÍÓÚÝÞÆÖ][a-záðéíóúýþæö]+)*)/gi,
      /(?:contractor|verkstjóri|framkvæmdarstjóri)[:\s]+([A-ZÁÐÉÍÓÚÝÞÆÖ][a-záðéíóúýþæö]+(?:\s+[A-ZÁÐÉÍÓÚÝÞÆÖ][a-záðéíóúýþæö]+)*)/gi,
      /(?:client|業主|verkkaupandi)[:\s]+([A-ZÁÐÉÍÓÚÝÞÆÖ][a-záðéíóúýþæö]+(?:\s+[A-ZÁÐÉÍÓÚÝÞÆÖ][a-záðéíóúýþæö]+)*)/gi,
      /(?:architect|hönnuður)[:\s]+([A-ZÁÐÉÍÓÚÝÞÆÖ][a-záðéíóúýþæö]+(?:\s+[A-ZÁÐÉÍÓÚÝÞÆÖ][a-záðéíóúýþæö]+)*)/gi,
    ];
    const text = docContent.substring(0, 20000);
    for (const pattern of stakeholderPatterns) {
      let match: RegExpExecArray | null;
      while ((match = pattern.exec(text)) !== null) {
        const name = match[1].trim();
        if (name && !result.stakeholders.some((s) => s.name === name)) {
          result.stakeholders.push({ name, role: match[0].split(':')[0].trim() });
        }
      }
    }

    appLog('[MultiDocSynthesis]', `Extracted from "${docName}": ${scaffoldItems.length} items`);
  } catch (err) {
    appError('[MultiDocSynthesis]', `Failed to extract from "${docName}"`, { error: String(err) });
    result.error = String(err);
  }

  return result;
}

/**
 * Extract scaffold items (hierarchical) from a single document using AI.
 * Reuses the scaffold-style prompt with phase and dependency support.
 */
async function extractScaffoldItems(
  docContent: string,
  docName: string,
  docId: string,
  authorizedCloudService: CloudService | null = null
): Promise<ScaffoldItemExtended[]> {
  const lang = detectLanguage(docContent);
  const today = formatDate(Date.now());

  const systemPrompt = buildHierarchicalScaffoldPrompt('Project', docName, lang, today);
  const userPrompt = `Extract the full hierarchical project structure from this document.\n\n[DOCUMENT: ${docName}]\n${docContent.substring(0, PER_DOC_MAX_CHARS)}\n[END DOCUMENT]`;

  let rawResponse = '';

  try {
    // P1-02: only a service the ONE feature gate authorized may be used. A
    // refusal (or a headless caller with no grant) uses the local model.
    if (authorizedCloudService) {
      const res = await authorizedCloudService.chat(userPrompt, systemPrompt, { maxTokens: 4096 });
      rawResponse = res.response || '';
    } else {
      const res = await ollamaService.executeChatRequest(userPrompt, systemPrompt, undefined, MODELS.foreground);
      rawResponse = res.content || '';
    }
  } catch (err) {
    appWarn('[MultiDocSynthesis]', `AI extraction failed for "${docName}"`, { error: String(err) });
    return [];
  }

  return parseHierarchicalBlocks(rawResponse, docId, docName);
}

// ── Hierarchical Scaffold Prompt ─────────────────────────────────────────────

function buildHierarchicalScaffoldPrompt(
  projectName: string,
  docName: string,
  lang: string,
  today: string
): string {
  // Icelandic-first construction phases since most docs will be in Icelandic
  const isIcelandic = lang === 'is';
  const phases = isIcelandic
    ? `1. Hönnun / Design
2. Innkaup / Procurement
3. Framkvæmd / Construction
4. Prófun / Commissioning
5. Yfirfærsla / Handover`
    : `1. Design / Hönnun
2. Procurement / Innkaup
3. Construction / Framkvæmd
4. Commissioning / Prófun
5. Handover / Yfirfærsla`;

  return `${buildAtlasAgentPrompt('You are extracting a full project structure from a source document.')}
Today is ${today}. Project: "${projectName}" | Document: "${docName}"
Use the document's language for titles and descriptions (Icelandic → Icelandic, English → English).

PHASES: ${phases}

═══ REGISTERS TO POPULATE ═══

TASKS (create_task): Every deliverable, work package, responsibility.
  args: title, description ("done" criteria), parentPhase, priority (high/medium/low), dueDate (YYYY-MM-DD), estimatedHours, tags (e.g. ["Permits","Structural","MEP","Safety"])

EVENTS (create_event): Milestones, deadlines, handover dates.
  args: title, startDate (YYYY-MM-DD), parentPhase

RISKS (create_risk): Every threat to cost, schedule, quality, or safety mentioned or implied.
  args: title, description (cause+impact), category (technical|schedule|cost|safety|environmental|contractual|general), likelihood (1-5), impact (1-5)
  TRIGGERS: "áhætta", "vandamál", "óvissa", "risk", "uncertainty", "delay", "constraint"

RFIs (create_rfi): Questions or technical items needing formal consultant/contractor answers.
  args: subject (one-line), question (full text), specRef (drawing/spec ref if found), priority
  TRIGGERS: unclear specs, conflicting requirements, "TBD", "TBC", "sbr.", unanswered questions

SUBMITTALS (create_submittal): Technical documents, drawings, samples requiring formal review.
  args: title, description, submittalType (shop_drawing|specification|material_sample|method_statement|calculation|other)
  TRIGGERS: "teikningar", "drawings", "approval required", "submit for review", "samþykki", "samples"

NOTES (exactly 3):
  1. "Hagsmunaaðilar / Stakeholders" — all parties, roles, contacts
  2. "Yfirlit verks / Scope Summary" — 5-8 bullet executive summary
  3. "Samningsupplýsingar / Contract Notes" — contract details, standards (ÍST 35:2018), key obligations

═══ DATE RULES ═══
Find explicit dates first. If none: Design=starts today (4-8wk), Procurement=after Design (4-12wk), Construction=after Procurement, Commissioning=2-4wk before end, Handover=final. Spread tasks within phases — do NOT set all dates to today.

═══ OUTPUT FORMAT ═══
JSON array ONLY. No prose. No fences. Start [ end ].

[
  {"tool":"create_task","args":{"title":"Skila hönnunarteikningum","description":"...","parentPhase":"Design","priority":"high","dueDate":"YYYY-MM-DD","estimatedHours":80,"tags":["Permits"]},"dependencies":[],"confidence":0.9},
  {"tool":"create_risk","args":{"title":"Seinkun á leyfisveitingum","description":"...","category":"schedule","likelihood":3,"impact":4},"confidence":0.85},
  {"tool":"create_rfi","args":{"subject":"Staðfesting á burðarþoli","question":"Þarf staðfestingu...","specRef":"B-201","priority":"high"},"confidence":0.8},
  {"tool":"create_submittal","args":{"title":"Burðarþolsteikningar","description":"...","submittalType":"shop_drawing"},"confidence":0.9},
  {"tool":"create_event","args":{"title":"Hönnun lokið","parentPhase":"Design","startDate":"YYYY-MM-DD"},"confidence":0.85},
  {"tool":"create_note","args":{"title":"Hagsmunaaðilar / Stakeholders","content":"...","parentPhase":"Overview"},"confidence":1.0}
]

confidence: 1.0=explicit, 0.8=implied, 0.6-0.79=inferred, skip<0.5
Be EXHAUSTIVE — a real Verkís project has 20-60 tasks, 3-8 risks, 3-8 RFIs, 3-8 submittals, 3-5 events, 3 notes.`;
}

// ── Action block parser (hierarchical) ───────────────────────────────────────

function itemFromParsed(
  parsed: Record<string, any>,
  sourceDocId: string,
  sourceDocName: string
): ScaffoldItemExtended | null {
  const tool: string = parsed.tool ?? '';
  const args: Record<string, any> = parsed.args ?? {};
  const confidence =
    typeof parsed.confidence === 'number' ? Math.min(1, Math.max(0, parsed.confidence)) : 1.0;
  const dependencies: string[] = Array.isArray(parsed.dependencies) ? parsed.dependencies : [];

  if (tool === 'create_task') {
    const tags: string[] = Array.isArray(args.tags) ? args.tags : [];
    if (args.parentPhase && !tags.some((t: string) => t.startsWith('phase:')))
      tags.push(`phase:${args.parentPhase}`);
    return {
      type: 'task',
      title: args.title || 'Untitled Task',
      description: args.description || undefined,
      priority: args.priority,
      date: args.dueDate,
      confidence,
      parentPhase: args.parentPhase,
      estimatedHours: args.estimatedHours,
      tags,
      dependencies: dependencies.length > 0 ? dependencies : undefined,
      dependencyConfidence: dependencies.length > 0 ? 0.7 : undefined,
      sourceDocId,
      sourceDocName,
    };
  }
  if (tool === 'create_event') {
    const tags: string[] = Array.isArray(args.tags) ? args.tags : [];
    if (args.parentPhase && !tags.some((t: string) => t.startsWith('phase:')))
      tags.push(`phase:${args.parentPhase}`);
    return {
      type: 'event',
      title: args.title || 'Untitled Event',
      date: args.startDate,
      confidence,
      parentPhase: args.parentPhase,
      tags,
      sourceDocId,
      sourceDocName,
    };
  }
  if (tool === 'create_note') {
    return {
      type: 'note',
      title: args.title || 'Untitled Note',
      content: args.content || '',
      confidence,
      parentPhase: args.parentPhase,
      sourceDocId,
      sourceDocName,
    };
  }
  if (tool === 'create_risk') {
    return {
      type: 'risk' as const,
      title: args.title || 'Untitled Risk',
      description: args.description || '',
      confidence,
      parentPhase: args.parentPhase || 'Overview',
      tags: [`category:${args.category || 'general'}`],
      sourceDocId,
      sourceDocName,
      // Store extra fields in description for executor
      content: JSON.stringify({ category: args.category, likelihood: args.likelihood, impact: args.impact, description: args.description }),
    };
  }
  if (tool === 'create_rfi') {
    return {
      type: 'rfi' as const,
      title: args.subject || args.title || 'Untitled RFI',
      description: args.question || '',
      confidence,
      parentPhase: args.parentPhase || 'Overview',
      tags: [`priority:${args.priority || 'medium'}`],
      sourceDocId,
      sourceDocName,
      content: JSON.stringify({ subject: args.subject, question: args.question, specRef: args.specRef, priority: args.priority }),
    };
  }
  if (tool === 'create_submittal') {
    return {
      type: 'submittal' as const,
      title: args.title || 'Untitled Submittal',
      description: args.description || '',
      confidence,
      parentPhase: args.parentPhase || 'Overview',
      tags: [`type:${args.submittalType || 'shop_drawing'}`],
      sourceDocId,
      sourceDocName,
      content: JSON.stringify({ submittalType: args.submittalType, description: args.description }),
    };
  }
  return null;
}

/**
 * Parse scaffold items from AI response.
 * Strategy 1: JSON array (new preferred format — models reliably produce this)
 * Strategy 2: Any code fence (```json, ```action, ```, etc.)
 * Strategy 3: Bare JSON objects on each line
 */
function parseHierarchicalBlocks(
  content: string,
  sourceDocId: string,
  sourceDocName: string
): ScaffoldItemExtended[] {
  const items: ScaffoldItemExtended[] = [];

  // ── Strategy 1: JSON array ──────────────────────────────────────────────
  // Extract the first [ ... ] block from the response (handles prose wrapping)
  const arrayStart = content.indexOf('[');
  const arrayEnd = content.lastIndexOf(']');
  if (arrayStart !== -1 && arrayEnd > arrayStart) {
    try {
      const raw = content.slice(arrayStart, arrayEnd + 1);
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        for (const entry of parsed) {
          const item = itemFromParsed(entry as Record<string, any>, sourceDocId, sourceDocName);
          if (item) items.push(item);
        }
        if (items.length > 0) return items;
      }
    } catch { /* fall through */ }
  }

  // ── Strategy 2: Any code fence ─────────────────────────────────────────
  const fenceRegex = /```(?:\w*)\s*\n?([\s\S]*?)```/g;
  let m: RegExpExecArray | null;
  while ((m = fenceRegex.exec(content)) !== null) {
    const raw = m[1].trim();
    if (!raw) continue;
    // Try as JSON array inside fence
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        for (const entry of parsed) {
          const item = itemFromParsed(entry as Record<string, any>, sourceDocId, sourceDocName);
          if (item) items.push(item);
        }
        continue;
      }
    } catch { /* not an array */ }
    // Try as single object inside fence
    try {
      const parsed = JSON.parse(raw) as Record<string, any>;
      const item = itemFromParsed(parsed, sourceDocId, sourceDocName);
      if (item) items.push(item);
    } catch { /* skip */ }
  }
  if (items.length > 0) return items;

  // ── Strategy 3: Bare JSON objects one per line ──────────────────────────
  for (const line of content.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('{') || !trimmed.endsWith('}')) continue;
    try {
      const parsed = JSON.parse(trimmed) as Record<string, any>;
      const item = itemFromParsed(parsed, sourceDocId, sourceDocName);
      if (item) items.push(item);
    } catch { /* skip */ }
  }

  return items;
}

// ── Phase 2: Cross-Document Synthesis ────────────────────────────────────────

/**
 * Resolve stakeholders across documents using fuzzy name matching.
 */
function resolveStakeholders(
  extractions: PerDocExtraction[]
): Array<{ name: string; roles: string[]; mentionedIn: string[] }> {
  const allStakeholders: Array<{ name: string; role?: string; docName: string }> = [];
  for (const ext of extractions) {
    for (const s of ext.stakeholders) {
      allStakeholders.push({ name: s.name, role: s.role, docName: ext.docName });
    }
  }

  const unified: Array<{ name: string; roles: string[]; mentionedIn: string[] }> = [];

  for (const stakeholder of allStakeholders) {
    // Find existing match
    const existingIdx = unified.findIndex((u) => {
      const dist = levenshtein(u.name, stakeholder.name);
      if (dist === 0) return true;
      if (dist <= LEVENSHTEIN_THRESHOLD) {
        // Check if they share first or last name (stronger signal)
        const existingParts = u.name.toLowerCase().split(/\s+/);
        const newParts = stakeholder.name.toLowerCase().split(/\s+/);
        if (existingParts.some((p) => newParts.includes(p) && p.length > 2)) return true;
      }
      return false;
    });

    if (existingIdx >= 0) {
      // Merge into existing
      const existing = unified[existingIdx];
      if (stakeholder.role && !existing.roles.includes(stakeholder.role)) {
        existing.roles.push(stakeholder.role);
      }
      if (!existing.mentionedIn.includes(stakeholder.docName)) {
        existing.mentionedIn.push(stakeholder.docName);
      }
    } else {
      unified.push({
        name: stakeholder.name,
        roles: stakeholder.role ? [stakeholder.role] : [],
        mentionedIn: [stakeholder.docName],
      });
    }
  }

  return unified;
}

/**
 * Build unified timeline from all document dates.
 */
function buildUnifiedTimeline(
  extractions: PerDocExtraction[]
): { unifiedTimeline: CrossDocSynthesis['unifiedTimeline']; conflictingDates: CrossDocSynthesis['conflictingDates'] } {
  const dateMap = new Map<string, Array<{ docName: string; description: string }>>();
  const allDates: Array<{ dateStr: string; context: string; docName: string }> = [];

  for (const ext of extractions) {
    for (const d of ext.dates) {
      // Normalize date to YYYY-MM-DD if possible
      const normalized = normalizeDateStr(d.date);
      if (normalized) {
        const entry = { docName: ext.docName, description: d.context || d.date };
        const existing = dateMap.get(normalized) || [];
        existing.push(entry);
        dateMap.set(normalized, existing);
        allDates.push({ dateStr: normalized, context: d.context, docName: ext.docName });
      }
    }
  }

  // Sort chronologically
  const sortedDates = Array.from(dateMap.entries()).sort(([a], [b]) => a.localeCompare(b));

  const unifiedTimeline: CrossDocSynthesis['unifiedTimeline'] = sortedDates.map(
    ([date, events]) => ({ date, events })
  );

  // Detect conflicting dates (same milestone mentioned with different dates)
  const conflictingDates: CrossDocSynthesis['conflictingDates'] = [];
  const contextMap = new Map<string, Array<{ date: string; docName: string }>>();

  for (const d of allDates) {
    if (d.context && d.context.length > 5) {
      const key = d.context.toLowerCase().substring(0, 50);
      if (!contextMap.has(key)) contextMap.set(key, []);
      contextMap.get(key)!.push({ date: d.dateStr, docName: d.docName });
    }
  }

  for (const [, entries] of contextMap) {
    const uniqueDates = [...new Set(entries.map((e) => e.date))];
    if (uniqueDates.length > 1) {
      conflictingDates.push({
        date1: uniqueDates[0],
        date2: uniqueDates[1],
        context: entries.map((e) => `${e.docName}: ${e.date}`).join(' vs '),
      });
    }
  }

  return { unifiedTimeline, conflictingDates };
}

/**
 * Normalize a date string to YYYY-MM-DD format.
 */
function normalizeDateStr(dateStr: string): string | null {
  if (!dateStr) return null;

  // Already ISO format
  const isoMatch = dateStr.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoMatch) return `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;

  // DD/MM/YYYY or MM/DD/YYYY
  const slashMatch = dateStr.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (slashMatch) {
    const year = slashMatch[3].length === 2 ? `20${slashMatch[3]}` : slashMatch[3];
    // Assume DD/MM/YYYY for non-US contexts (construction projects)
    return `${year}-${slashMatch[2].padStart(2, '0')}-${slashMatch[1].padStart(2, '0')}`;
  }

  // Try native Date parsing
  try {
    const d = new Date(dateStr);
    if (!isNaN(d.getTime())) {
      return d.toISOString().split('T')[0];
    }
  } catch {
    // Fall through
  }

  return null;
}

// ── Phase 3: WBS Assembly ────────────────────────────────────────────────────

/**
 * Assemble WBS phases from extracted items.
 * If template phases are provided, map items to template phases.
 * Otherwise, infer phases from parentPhase fields and grouping.
 */
function assembleWBS(
  allItems: ScaffoldItemExtended[],
  templatePhases?: Array<{ name: string; order: number }>
): { phases: PhaseExtraction[]; unassignedItems: ScaffoldItemExtended[] } {
  const phaseMap = new Map<string, ScaffoldItemExtended[]>();
  const unassignedItems: ScaffoldItemExtended[] = [];

  // Group items by parentPhase
  for (const item of allItems) {
    const phase = item.parentPhase?.trim();
    if (phase && phase.length > 0) {
      if (!phaseMap.has(phase)) phaseMap.set(phase, []);
      phaseMap.get(phase)!.push(item);
    } else {
      unassignedItems.push(item);
    }
  }

  // If template phases are provided, map items to them
  if (templatePhases && templatePhases.length > 0) {
    const mappedPhases: PhaseExtraction[] = [];

    for (const tp of templatePhases) {
      // Find items that match this template phase (exact or fuzzy)
      const matchingItems: ScaffoldItemExtended[] = [];
      const phaseEntries = phaseMap.get(tp.name) || [];

      // Direct match
      if (phaseEntries.length > 0) {
        matchingItems.push(...phaseEntries);
        phaseMap.delete(tp.name);
      } else {
        // Fuzzy match: check if any phase key is similar
        for (const [key, items] of phaseMap) {
          const dist = levenshtein(key.toLowerCase(), tp.name.toLowerCase());
          if (dist <= LEVENSHTEIN_THRESHOLD || key.toLowerCase().includes(tp.name.toLowerCase()) || tp.name.toLowerCase().includes(key.toLowerCase())) {
            matchingItems.push(...items);
            phaseMap.delete(key);
            break;
          }
        }
      }

      mappedPhases.push({
        name: tp.name,
        description: '',
        order: tp.order,
        tasks: matchingItems.filter((i) => i.type === 'task'),
        milestones: matchingItems.filter((i) => i.type === 'event'),
        risks: matchingItems.filter((i) => i.tags?.includes('risk')).map((i) => i.title),
      });
    }

    // Remaining phases not in template
    let order = templatePhases.length;
    for (const [phaseName, items] of phaseMap) {
      mappedPhases.push({
        name: phaseName,
        description: '',
        order: order++,
        tasks: items.filter((i) => i.type === 'task'),
        milestones: items.filter((i) => i.type === 'event'),
        risks: items.filter((i) => i.tags?.includes('risk')).map((i) => i.title),
      });
    }

    return { phases: mappedPhases, unassignedItems };
  }

  // No template — infer phases from extracted phase names
  const phases: PhaseExtraction[] = [];
  let order = 0;

  // Sort phase names by common construction ordering
  const phaseOrder = ['Design', 'Hönnun', 'Procurement', 'Innkaup', 'Construction', 'Framkvæmd', 'Commissioning', 'Prófun', 'Handover', 'Yfirfærsla', 'Planning', 'Execution', 'Review', 'Closure'];

  const sortedPhaseNames = Array.from(phaseMap.keys()).sort((a, b) => {
    const aIdx = phaseOrder.findIndex((p) => a.toLowerCase().includes(p.toLowerCase()));
    const bIdx = phaseOrder.findIndex((p) => b.toLowerCase().includes(p.toLowerCase()));
    if (aIdx >= 0 && bIdx >= 0) return aIdx - bIdx;
    if (aIdx >= 0) return -1;
    if (bIdx >= 0) return 1;
    return a.localeCompare(b);
  });

  for (const phaseName of sortedPhaseNames) {
    const items = phaseMap.get(phaseName) || [];
    phases.push({
      name: phaseName,
      description: '',
      order: order++,
      tasks: items.filter((i) => i.type === 'task'),
      milestones: items.filter((i) => i.type === 'event'),
      risks: items.filter((i) => i.tags?.includes('risk')).map((i) => i.title),
    });
  }

  return { phases, unassignedItems };
}

// ── Phase 4: Dependency Inference ────────────────────────────────────────────

/**
 * Infer dependencies between tasks based on:
 * - Explicit references in task titles/descriptions
 * - Date ordering within the same phase
 * - Sequential clues in the document
 */
function inferDependencies(items: ScaffoldItemExtended[]): ScaffoldItemExtended[] {
  const tasks = items.filter((i) => i.type === 'task');
  const result = [...items];

  for (const item of result) {
    if (item.type !== 'task') continue;

    const inferredDeps: Array<{ depTitle: string; confidence: number }> = [];

    // 1. Explicit references in the title
    for (const otherTask of tasks) {
      if (otherTask.title === item.title) continue;
      const lowerTitle = item.title.toLowerCase();
      const otherLower = otherTask.title.toLowerCase();

      // "after X" patterns
      const afterMatch = lowerTitle.match(/after\s+["']?(.+?)["']?\s*(?:is\s+)?(?:complete|done|finish)/i);
      if (afterMatch && otherLower.includes(afterMatch[1].toLowerCase())) {
        inferredDeps.push({ depTitle: otherTask.title, confidence: 0.9 });
      }

      // "prior to X" / "before X" in other task referring to this
      const beforeMatch = otherLower.match(/(?:prior\s+to|before)\s+["']?(.+?)["']?\s*$/i);
      if (beforeMatch && lowerTitle.includes(beforeMatch[1].toLowerCase())) {
        inferredDeps.push({ depTitle: otherTask.title, confidence: 0.9 });
      }
    }

    // 2. Date ordering within same phase
    if (item.date && item.parentPhase) {
      const samePhaseTasks = tasks.filter(
        (t) => t.parentPhase === item.parentPhase && t.date && t.title !== item.title
      );
      for (const otherTask of samePhaseTasks) {
        if (!otherTask.date) continue;
        const thisDate = new Date(item.date);
        const otherDate = new Date(otherTask.date);
        if (!isNaN(thisDate.getTime()) && !isNaN(otherDate.getTime())) {
          if (otherDate < thisDate) {
            // otherTask is before this task → this depends on otherTask
            const existingDeps = item.dependencies || [];
            if (!existingDeps.includes(otherTask.title)) {
              inferredDeps.push({ depTitle: otherTask.title, confidence: 0.6 });
            }
          }
        }
      }
    }

    // 3. Merge inferred deps with existing explicit deps
    if (inferredDeps.length > 0) {
      const existingDeps = item.dependencies || [];
      const allDeps = [...existingDeps];

      for (const dep of inferredDeps) {
        if (!allDeps.includes(dep.depTitle)) {
          allDeps.push(dep.depTitle);
        }
      }

      item.dependencies = allDeps;
      item.dependencyConfidence = inferredDeps.length > 0
        ? Math.max(...inferredDeps.map((d) => d.confidence))
        : item.dependencyConfidence;
    }
  }

  return result;
}

// ── Cloud-First Synthesis Pass ───────────────────────────────────────────────

/**
 * Run cross-document synthesis. Uses cloud when available for better quality.
 */
async function synthesizeCrossDoc(
  extractions: PerDocExtraction[],
  allItems: ScaffoldItemExtended[],
  projectName: string,
  options?: SynthesisOptions,
  authorizedCloudService: CloudService | null = null
): Promise<CrossDocSynthesis> {
  // Always compute these locally (they're deterministic)
  const unifiedStakeholders = resolveStakeholders(extractions);
  const { unifiedTimeline, conflictingDates } = buildUnifiedTimeline(extractions);

  // P1-02: cloud only through the ONE feature gate
  if (authorizedCloudService) {
    try {
      const cloudSynthesis = await cloudSynthesize(
        extractions,
        projectName,
        options,
        authorizedCloudService
      );
      if (cloudSynthesis) {
        // Merge cloud phases with local stakeholder/date resolution
        const { phases, unassignedItems } = assembleWBS(
          inferDependencies(cloudSynthesis.items),
          options?.templatePhases
        );
        return {
          unifiedStakeholders,
          unifiedTimeline,
          conflictingDates,
          phases,
          unassignedItems,
          allItems: cloudSynthesis.items,
        };
      }
    } catch (err) {
      appWarn('[MultiDocSynthesis]', 'Cloud synthesis failed, falling back to local', { error: String(err) });
    }
  }

  // Local fallback: use the already-extracted items
  const processedItems = inferDependencies(allItems);
  const { phases, unassignedItems } = assembleWBS(processedItems, options?.templatePhases);

  return {
    unifiedStakeholders,
    unifiedTimeline,
    conflictingDates,
    phases,
    unassignedItems,
    allItems: processedItems,
  };
}

/**
 * Cloud-based synthesis: sends all per-doc summaries to cloud for cross-referencing.
 */
async function cloudSynthesize(
  extractions: PerDocExtraction[],
  projectName: string,
  options: SynthesisOptions | undefined,
  cloudService: CloudService
): Promise<{ items: ScaffoldItemExtended[] } | null> {

  const summaries = extractions.map((e) => ({
    docName: e.docName,
    summary: e.summary || e.keyFacts.join('. '),
    actionItems: e.actionItems,
    stakeholders: e.stakeholders,
    dates: e.dates,
    risks: e.risks,
  }));

  const templatePhaseNames = options?.templatePhases?.map((p) => p.name).join(', ') || 'Design, Procurement, Construction, Commissioning, Handover';

  const systemPrompt = `${buildAtlasAgentPrompt('You are cross-referencing several document extractions into one project structure.')}

Cross-reference ${extractions.length} document extractions for project "${projectName}" and produce a unified project structure.

PHASES: ${templatePhaseNames}

Resolve duplicates, conflicting dates, and assign items to phases. Include ALL item types: tasks, events, risks, RFIs, submittals, and notes.

OUTPUT: JSON array only. No prose. Start [ end ].
Schema: [
  {"tool":"create_task","args":{"title":"...","parentPhase":"...","priority":"high|medium|low","dueDate":"YYYY-MM-DD","estimatedHours":40},"dependencies":[],"confidence":0.9},
  {"tool":"create_risk","args":{"title":"...","description":"...","category":"schedule|cost|technical|safety|contractual|environmental|general","likelihood":3,"impact":3},"confidence":0.8},
  {"tool":"create_rfi","args":{"subject":"...","question":"...","specRef":"...","priority":"high|medium|low"},"confidence":0.8},
  {"tool":"create_submittal","args":{"title":"...","description":"...","submittalType":"shop_drawing|specification|material_sample|method_statement|calculation|other"},"confidence":0.85}
]`;

  const userPrompt = `Document extractions:

${JSON.stringify(summaries, null, 2).substring(0, SYNTHESIS_MAX_CHARS)}

Output a unified JSON array of project items.`;

  try {
    const res = await cloudService.chat(userPrompt, systemPrompt, { maxTokens: 4096 });
    const rawResponse = res.response || '';
    const items = parseHierarchicalBlocks(rawResponse, 'synthesis', 'Cross-Doc Synthesis');
    return { items };
  } catch {
    return null;
  }
}

// ── Main Pipeline Entry Point ────────────────────────────────────────────────

/**
 * Run the full multi-document synthesis pipeline.
 *
 * @param documents - Array of { id, name, content } for each document
 * @param projectId - Target project ID
 * @param projectName - Target project name
 * @param options - Synthesis options (template, project type, etc.)
 * @param onProgress - Progress callback
 * @returns Full synthesis result
 */
export async function synthesizeDocuments(
  documents: Array<{ id: string; name: string; content: string }>,
  projectId: string,
  projectName: string,
  options?: SynthesisOptions,
  onProgress?: (message: string) => void
): Promise<SynthesisResult> {
  const startTime = Date.now();

  appLog('[MultiDocSynthesis]', `Starting synthesis of ${documents.length} docs for "${projectName}"`);
  onProgress?.(`Processing ${documents.length} documents…`);

  // Edge case: no documents
  if (documents.length === 0) {
    return {
      projectId,
      projectName,
      perDocExtractions: [],
      synthesis: {
        unifiedStakeholders: [],
        unifiedTimeline: [],
        conflictingDates: [],
        phases: [],
        unassignedItems: [],
        allItems: [],
      },
      processingTimeMs: Date.now() - startTime,
      error: 'No documents provided',
    };
  }

  // Edge case: single document — skip cross-doc resolution
  if (documents.length === 1) {
    onProgress?.(`Single document mode — extracting directly…`);
  }

  // ── Step 1: Per-doc extraction (parallel) ──────────────────────────────
  onProgress?.('Extracting from documents…');

  // P1-02: ONE consent decision for the whole pipeline. Every provider request
  // in it is a step of that one operation and stays bound to the granted
  // recipients and project; a refusal runs the pipeline on the local model.
  const cloudGate = await authorizeFeatureCloudDispatch({
    feature: 'multi_doc_synthesis',
    subjectId: projectId,
    projectId,
    projectName,
    surface: options?.surface ?? 'headless',
    content: `${projectName}\n${documents.map((d) => d.name).join('\n')}`,
    payload: [{ role: 'user', content: documents.map((d) => d.name).join('\n') }],
    documentIds: documents.map((d) => d.id),
    documentNames: documents.map((d) => d.name),
    signal: options?.signal,
    authorization: options?.authorization,
  });
  const authorizedCloudService = cloudGate.allowed ? featureCloudService(cloudGate) : null;
  if (!cloudGate.allowed) {
    appLog('[MultiDocSynthesis]', 'Cloud synthesis not authorized; using the local model', {
      outcome: cloudGate.outcome,
    });
  }

  const extractionPromises = documents.map((doc) =>
    extractSingleDoc(doc.id, doc.name, doc.content, onProgress, authorizedCloudService)
  );

  const extractionResults = await Promise.allSettled(extractionPromises);
  const perDocExtractions: PerDocExtraction[] = [];

  for (let i = 0; i < extractionResults.length; i++) {
    const result = extractionResults[i];
    if (result.status === 'fulfilled') {
      perDocExtractions.push(result.value);
    } else {
      appError('[MultiDocSynthesis]', `Extraction failed for doc index ${i}`, { error: String(result.reason) });
      perDocExtractions.push({
        docId: documents[i].id,
        docName: documents[i].name,
        keyFacts: [],
        dates: [],
        decisions: [],
        actionItems: [],
        stakeholders: [],
        risks: [],
        summary: '',
        sections: [],
        scaffoldItems: [],
        error: String(result.reason),
      });
    }
  }

  onProgress?.(`Extracted from ${perDocExtractions.length} documents`);

  // ── Step 2: Collect all scaffold items from per-doc extraction ──────────
  // Scaffold items were already extracted in Step 1 by extractSingleDoc.
  // Reuse those results instead of calling extractScaffoldItems again.
  onProgress?.('Assembling hierarchical structure…');

  const allItems: ScaffoldItemExtended[] = [];
  for (const extraction of perDocExtractions) {
    if (extraction.scaffoldItems && extraction.scaffoldItems.length > 0) {
      allItems.push(...extraction.scaffoldItems);
    }
  }

  // Deduplicate items by title similarity
  const dedupedItems = deduplicateItems(allItems);

  onProgress?.(`Extracted ${dedupedItems.length} unique items`);

  // ── Step 3: Cross-document synthesis ───────────────────────────────────
  onProgress?.('Cross-referencing documents…');

  const synthesis = await synthesizeCrossDoc(
    perDocExtractions,
    dedupedItems,
    projectName,
    options,
    authorizedCloudService
  );

  const processingTimeMs = Date.now() - startTime;
  const totalItems = synthesis.allItems.length;

  appLog('[MultiDocSynthesis]', `Synthesis complete: ${totalItems} items in ${synthesis.phases.length} phases, ${processingTimeMs}ms`);
  onProgress?.(`Done — ${totalItems} items in ${synthesis.phases.length} phases`);

  return {
    projectId,
    projectName,
    perDocExtractions,
    synthesis,
    processingTimeMs,
  };
}

/**
 * Deduplicate items with similar titles.
 */
function deduplicateItems(items: ScaffoldItemExtended[]): ScaffoldItemExtended[] {
  const result: ScaffoldItemExtended[] = [];

  for (const item of items) {
    const isDuplicate = result.some((existing) => {
      if (existing.type !== item.type) return false;
      const dist = levenshtein(existing.title.toLowerCase(), item.title.toLowerCase());
      if (dist === 0) return true; // Exact duplicate
      if (dist <= LEVENSHTEIN_THRESHOLD && existing.sourceDocId !== item.sourceDocId) {
        // Similar titles from different docs — likely same task
        // Keep the one with higher confidence
        return existing.confidence >= item.confidence;
      }
      return false;
    });

    if (!isDuplicate) {
      result.push(item);
    }
  }

  return result;
}

/**
 * Fetch all documents from project-linked knowledge bases AND attached folder.
 *
 * Phase 1 (v1.7.0): Extended to scan `project.metadata.attachedFolder` using
 * `system_fs_list` + `system_fs_read_text` Tauri commands. Recursive scan
 * (max depth 3), file-extension filter, 100KB per-file / 500KB total budget.
 */
export async function getProjectDocuments(
  projectId: string
): Promise<Array<{ id: string; name: string; content: string; source?: 'kb' | 'folder' }>> {
  const documents: Array<{ id: string; name: string; content: string; source?: 'kb' | 'folder' }> = [];

  try {
    // ── 1. Knowledge Base documents ──────────────────────────────────────────
    const linkedKbs = await tauriAdapter.invoke<Array<{ id: string; name: string }>>(
      'project:getLinkedKnowledgeBases',
      { id: projectId }
    );

    if (linkedKbs && linkedKbs.length > 0) {
      for (const kb of linkedKbs) {
        try {
          const docs = await tauriAdapter.invoke<Array<{ id: string; name: string; content?: string }>>(
            'knowledgebase:listDocuments',
            { id: kb.id }
          );

          if (docs && Array.isArray(docs)) {
            for (const doc of docs) {
              try {
                const docContent = await tauriAdapter.invoke<{ content?: string; text?: string }>(
                  'knowledgebase:getDocumentContent',
                  { docId: doc.id }
                );
                const content = docContent?.content || docContent?.text || (doc as any).content || '';
                if (content && content.trim().length > 50) {
                  documents.push({
                    id: doc.id,
                    name: doc.name,
                    content,
                    source: 'kb',
                  });
                }
              } catch {
                // Skip documents with no accessible content
              }
            }
          }
        } catch (err) {
          appWarn('[MultiDocSynthesis]', `Failed to fetch docs from KB ${kb.id}`, { error: String(err) });
        }
      }
    }
  } catch (err) {
    appWarn('[MultiDocSynthesis]', 'Failed to fetch KB documents', { error: String(err) });
  }

  // ── 2. Attached folder documents ──────────────────────────────────────────
  try {
    const project = await tauriAdapter.invoke<any>('project:get', { id: projectId });
    const attachedFolder: string | undefined = project?.metadata?.attachedFolder || project?.attachedFolder;

    if (attachedFolder) {
      const folderDocs = await scanAttachedFolder(attachedFolder);
      documents.push(...folderDocs);
    }
  } catch (err) {
    appWarn('[MultiDocSynthesis]', 'Failed to scan attached folder', { error: String(err) });
  }

  return documents;
}

// ── Attached Folder Scanning ──────────────────────────────────────────────────

/** File extensions allowed for folder scanning (text formats only — no binary) */
const ALLOWED_EXTENSIONS = new Set([
  '.txt', '.md', '.csv', '.json', '.xml', '.html', '.ics',
]);

/** Max individual file size (100KB) */
const MAX_FILE_SIZE_BYTES = 100 * 1024;
/** Max total folder content (500KB) */
const MAX_TOTAL_FOLDER_BYTES = 500 * 1024;
/** Max recursive depth */
const MAX_FOLDER_DEPTH = 3;

/**
 * Recursively scan an attached folder for text documents.
 * Respects file-extension filter, per-file size limit, and total budget.
 * Budget is tracked globally via a shared tracker object passed through recursion.
 */
async function scanAttachedFolder(
  rootPath: string,
  depth: number = 0,
  budgetTracker: { totalBytes: number } = { totalBytes: 0 }
): Promise<Array<{ id: string; name: string; content: string; source: 'folder' }>> {
  const results: Array<{ id: string; name: string; content: string; source: 'folder' }> = [];

  try {
    // system_fs_list returns { entries: [...] }, not a bare array
    const result = await tauriAdapter.invoke<{ entries: Array<{ name: string; path: string; type: string; size?: number }>; warning?: string }>(
      'system_fs_list',
      { path: rootPath, rootFolder: rootPath }
    );
    const entries = result?.entries;

    if (!entries || !Array.isArray(entries)) return results;

    for (const entry of entries) {
      if (budgetTracker.totalBytes >= MAX_TOTAL_FOLDER_BYTES) {
        appWarn('[MultiDocSynthesis]', 'Folder scan hit 500KB budget, stopping', { rootPath });
        break;
      }

      if (entry.type === 'directory' || entry.type === 'dir') {
        // Recurse into subdirectories (max depth 3)
        if (depth < MAX_FOLDER_DEPTH) {
          const subDocs = await scanAttachedFolder(entry.path, depth + 1, budgetTracker);
          for (const doc of subDocs) {
            if (budgetTracker.totalBytes + doc.content.length >= MAX_TOTAL_FOLDER_BYTES) break;
            results.push(doc);
            budgetTracker.totalBytes += doc.content.length;
          }
        }
        continue;
      }

      if (entry.type !== 'file') continue;

      // Extension filter
      const ext = entry.name.includes('.')
        ? '.' + entry.name.split('.').pop()!.toLowerCase()
        : '';
      if (!ALLOWED_EXTENSIONS.has(ext)) continue;

      // Size filter (if available from listing)
      if (entry.size && entry.size > MAX_FILE_SIZE_BYTES) continue;

      // Read file content
      try {
        const content = await tauriAdapter.invoke<string>(
          'system_fs_read_text',
          { path: entry.path, rootFolder: rootPath }
        );

        if (content && content.trim().length > 50) {
          // Second size check with actual content
          if (content.length > MAX_FILE_SIZE_BYTES) continue;
          if (budgetTracker.totalBytes + content.length > MAX_TOTAL_FOLDER_BYTES) {
            appWarn('[MultiDocSynthesis]', 'Folder scan would exceed 500KB budget', { file: entry.name });
            break;
          }

          const safeId = 'folder_' + entry.path.replace(/[^a-zA-Z0-9]/g, '_');
          results.push({
            id: safeId,
            name: entry.name,
            content,
            source: 'folder',
          });
          budgetTracker.totalBytes += content.length;
        }
      } catch {
        // Skip files that can't be read (binary, encoding issues, etc.)
      }
    }
  } catch (err) {
    appWarn('[MultiDocSynthesis]', 'Failed to list folder', { path: rootPath, error: String(err) });
  }

  return results;
}
