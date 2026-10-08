/**
 * Scaffold Service — Document → Project Structure extraction.
 *
 * Given the raw text of a document linked to a project, the scaffold service
 * runs a single cloud/local extraction pass and creates tasks, events, and
 * notes in the target project.  It reuses the CatchUp extraction pipeline
 * (same prompts, same confidence gating) so behaviour is consistent.
 *
 * Typical use: user uploads a scope-of-work PDF to a project-linked KB →
 * scaffold auto-runs → project is populated with tasks, milestones, and a
 * stakeholder/risk note.
 */

import { getCloudService } from './cloudProviderFactory';
import { ollamaService } from './ollamaService';
import { toolExecutor } from './toolExecutor';
import { createSystemAuthority } from './atlasRuntime/mutationAuthority';
import { MODELS } from './models';
import { detectLanguage } from './catchup/languageDetector';
import { appLog, appWarn, appError } from '../store/useLogStore';
import { buildAtlasAgentPrompt } from './atlasPrompt';
import { formatDate } from './dateFormat';

// ── Confidence threshold (shared with CatchUp) ──────────────────────────────
const CONFIDENCE_THRESHOLD = 0.7;

// ── Result type ──────────────────────────────────────────────────────────────

export interface ScaffoldItem {
  type: 'task' | 'event' | 'note' | 'risk' | 'rfi' | 'submittal';
  title: string;
  content?: string;
  date?: string;
  priority?: string;
  confidence: number;
  // risk fields
  category?: string;
  likelihood?: number;
  impact?: number;
  // rfi fields
  subject?: string;
  question?: string;
  specRef?: string;
  // submittal fields
  submittalType?: string;
  description?: string;
}

export interface ScaffoldResult {
  projectId: string;
  projectName: string;
  docName: string;
  autoCreated: {
    tasks: string[];
    events: string[];
    notes: string[];
    risks: string[];
    rfis: string[];
    submittals: string[];
  };
  pendingReview: ScaffoldItem[];
  processingTimeMs: number;
  error?: string;
}

// ── System prompt ────────────────────────────────────────────────────────────

function buildScaffoldPrompt(
  projectName: string,
  docName: string,
  lang: string,
  today: string
): string {
  return `LANGUAGE RULE (ABSOLUTE PRIORITY): Respond entirely in ${lang}.

${buildAtlasAgentPrompt('You are setting up a new project from a source document.')}

Today is ${today}. Project: "${projectName}". Document: "${docName}".
Use the document's language for all titles and descriptions (Icelandic → Icelandic, English → English).

═══ REGISTERS IN THIS APP ═══
GunnarsNotebook has these specific registers — populate them correctly:

1. TASKS (create_task) — work packages, deliverables, responsibilities
2. EVENTS (create_event) — milestones, deadlines, key dates on the calendar
3. RISKS (create_risk) — threats to cost, schedule, or quality
4. RFIs (create_rfi) — questions or technical uncertainties that need formal answers from consultants/contractors
5. SUBMITTALS (create_submittal) — shop drawings, specifications, samples, or technical documents requiring review and approval
6. NOTES (create_note) — stakeholder register, scope summary, contract notes

═══ EXTRACTION RULES ═══

TASKS: Every deliverable, responsibility, or action item. Include: title, description (what "done" looks like), priority (high=regulatory/critical path, medium=standard, low=nice-to-have), estimatedHours, dueDate (YYYY-MM-DD if found).

EVENTS: Milestones, contract deadlines, handover dates, submission dates. Include: title, startDate.

RISKS (create_risk): Any threat, constraint, or concern mentioned. Include:
  - title: short risk description
  - description: impact and cause
  - category: "technical" | "schedule" | "cost" | "safety" | "environmental" | "contractual" | "general"
  - likelihood: 1-5 (1=rare, 5=almost certain)
  - impact: 1-5 (1=negligible, 5=catastrophic)
  TRIGGERS: words like "áhætta", "vandamál", "óvissa", "risk", "constraint", "concern", "uncertainty", "delay", "issue"

RFIs (create_rfi): Questions or technical items needing formal consultant/contractor answers. Include:
  - subject: one-line question title
  - question: full question text
  - specRef: specification or drawing reference if mentioned
  - priority: "high" | "medium" | "low"
  TRIGGERS: questions in the document, unclear specifications, "sbr.", "skv.", conflicting requirements, items marked "TBD", "TBC", "to be confirmed"

SUBMITTALS (create_submittal): Technical documents, drawings, or samples that require formal review and approval. Include:
  - title: submittal title
  - description: what is being submitted
  - submittalType: "shop_drawing" | "specification" | "material_sample" | "method_statement" | "calculation" | "other"
  TRIGGERS: "teikningar", "drawings", "shop drawings", "samþykki", "approval required", "submit for review", "samples", "calculations"

NOTES (exactly 3):
  1. "Hagsmunaaðilar / Stakeholders" — all parties, roles, contacts found
  2. "Yfirlit verks / Scope Summary" — 5-8 bullet executive summary
  3. "Samningsupplýsingar / Contract Notes" — contract number, value, key dates, applicable standards (ÍST 35:2018 etc.)

═══ CONFIDENCE ═══
- 1.0 = explicitly stated · 0.8+ = clearly implied · 0.6-0.79 = inferred · skip < 0.5

═══ OUTPUT FORMAT ═══
JSON array only. No prose. Start with [ end with ].

[
  {"tool":"create_task","args":{"title":"Skila hönnunarteikningum","description":"...","priority":"high","dueDate":"YYYY-MM-DD","estimatedHours":80},"confidence":0.9},
  {"tool":"create_risk","args":{"title":"Seinkun á leyfisveitingum","description":"Umsóknartími gæti tafist...","category":"schedule","likelihood":3,"impact":4},"confidence":0.85},
  {"tool":"create_rfi","args":{"subject":"Staðfesting á burðarþoli plötu","question":"Þarf staðfestingu...","specRef":"B-201","priority":"high"},"confidence":0.8},
  {"tool":"create_submittal","args":{"title":"Burðarþolsteikningar","description":"Structural drawings for approval","submittalType":"shop_drawing"},"confidence":0.9},
  {"tool":"create_event","args":{"title":"Hönnun lokið","startDate":"YYYY-MM-DD"},"confidence":0.85},
  {"tool":"create_note","args":{"title":"Hagsmunaaðilar / Stakeholders","content":"..."},"confidence":1.0}
]

Be EXHAUSTIVE. A real Verkís project document should produce 15-40 tasks, 2-6 risks, 3-8 RFIs, 3-8 submittals, 3-5 events, 3 notes.`;
}

// ── JSON array parser (handles both JSON array and legacy ```action fences) ───

function parseScaffoldBlocks(content: string): ScaffoldItem[] {
  const items: ScaffoldItem[] = [];

  // Strip <think>...</think> blocks
  const clean = content.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();

  // Try JSON array first (new format)
  const arrayStart = clean.indexOf('[');
  const arrayEnd = clean.lastIndexOf(']');
  if (arrayStart !== -1 && arrayEnd > arrayStart) {
    try {
      const parsed = JSON.parse(clean.slice(arrayStart, arrayEnd + 1)) as any[];
      if (Array.isArray(parsed)) {
        for (const entry of parsed) {
          const item = parseSingleEntry(entry);
          if (item) items.push(item);
        }
        if (items.length > 0) return items;
      }
    } catch { /* fall through to fence parser */ }
  }

  // Fallback: ```action fence blocks (legacy format)
  const fenceRegex = /```(?:action|ac)\s*\n?([\s\S]*?)```/g;
  let m: RegExpExecArray | null;
  while ((m = fenceRegex.exec(clean)) !== null) {
    try {
      const item = parseSingleEntry(JSON.parse(m[1].trim()));
      if (item) items.push(item);
    } catch { /* skip malformed */ }
  }

  return items;
}

function parseSingleEntry(parsed: Record<string, any>): ScaffoldItem | null {
  const tool: string = parsed.tool ?? '';
  const args: Record<string, any> = parsed.args ?? {};
  const confidence = typeof parsed.confidence === 'number'
    ? Math.min(1, Math.max(0, parsed.confidence)) : 1.0;

  if (tool === 'create_task') return {
    type: 'task', title: args.title || 'Untitled Task',
    description: args.description, priority: args.priority,
    date: args.dueDate, confidence,
  };
  if (tool === 'create_event') return {
    type: 'event', title: args.title || 'Untitled Event',
    date: args.startDate, confidence,
  };
  if (tool === 'create_note') return {
    type: 'note', title: args.title || 'Untitled Note',
    content: args.content || '', confidence,
  };
  if (tool === 'create_risk') return {
    type: 'risk', title: args.title || 'Untitled Risk',
    description: args.description, category: args.category,
    likelihood: args.likelihood, impact: args.impact, confidence,
  };
  if (tool === 'create_rfi') return {
    type: 'rfi', title: args.subject || args.title || 'Untitled RFI',
    subject: args.subject, question: args.question,
    specRef: args.specRef, priority: args.priority, confidence,
  };
  if (tool === 'create_submittal') return {
    type: 'submittal', title: args.title || 'Untitled Submittal',
    description: args.description, submittalType: args.submittalType,
    priority: args.priority, confidence,
  };
  return null;
}

// ── Main scaffold function ───────────────────────────────────────────────────

export async function scaffoldProjectFromDocument(
  docContent: string,
  docName: string,
  projectId: string,
  projectName: string,
  onProgress?: (message: string) => void
): Promise<ScaffoldResult> {
  const startTime = Date.now();
  const today = formatDate(Date.now());
  const lang = detectLanguage(docContent);

  appLog('[ScaffoldService]', `Scaffolding "${projectName}" from "${docName}" (${docContent.length} chars)`);
  onProgress?.(`Analysing ${docName}…`);

  const systemPrompt = buildScaffoldPrompt(projectName, docName, lang, today);
  const userPrompt = `Extract the full project structure from this document and create all items under project "${projectName}".\n\n[DOCUMENT: ${docName}]\n${docContent.substring(0, 45000)}\n[END DOCUMENT]`;

  let rawResponse = '';

  try {
    const cloudService = getCloudService();
    if (cloudService.isConfigured()) {
      onProgress?.('Cloud AI extracting project structure…');
      const res = await cloudService.chat(userPrompt, systemPrompt, { maxTokens: 4096 });
      rawResponse = res.response || '';
    } else {
      onProgress?.('Local AI extracting project structure…');
      const res = await ollamaService.executeChatRequest(userPrompt, systemPrompt, undefined, MODELS.foreground);
      rawResponse = res.content || '';
    }
  } catch (err) {
    appError('[ScaffoldService]', 'AI call failed', { error: String(err) });
    return {
      projectId,
      projectName,
      docName,
      autoCreated: { tasks: [], events: [], notes: [], risks: [], rfis: [], submittals: [] },
      pendingReview: [],
      processingTimeMs: Date.now() - startTime,
      error: String(err),
    };
  }

  const items = parseScaffoldBlocks(rawResponse);
  appLog('[ScaffoldService]', `Parsed ${items.length} items from response`);

  if (items.length === 0) {
    appWarn('[ScaffoldService]', 'No items parsed from scaffold response');
  }

  // Split by confidence
  const autoItems = items.filter((i) => i.confidence >= CONFIDENCE_THRESHOLD);
  const pendingReview = items.filter((i) => i.confidence < CONFIDENCE_THRESHOLD);

  const auditCtx = {
    aiSource: 'ScaffoldService',
    // v3.79.23 2b-1 — scaffolding is a user-triggered, app-authored workflow.
    // Its authority is bounded to the scaffold session's project and to the
    // exact set of register tools the scaffold is declared to create; it is
    // never a general write permission.
    mutationAuthority: createSystemAuthority({
      subsystem: 'scaffold',
      projectId,
      tools: [
        'create_task',
        'create_event',
        'create_note',
        'create_risk',
        'create_rfi',
        'create_submittal',
      ],
    }),
  };
  const autoCreated = {
    tasks: [] as string[], events: [] as string[], notes: [] as string[],
    risks: [] as string[], rfis: [] as string[], submittals: [] as string[],
  };

  onProgress?.(`Creating ${autoItems.length} items in project…`);

  for (const item of autoItems) {
    try {
      if (item.type === 'task') {
        await toolExecutor.execute(
          { name: 'create_task', args: { title: item.title, description: item.description || '', priority: item.priority || 'medium', status: 'todo', dueDate: item.date, projectId } },
          auditCtx
        );
        autoCreated.tasks.push(item.title);
      } else if (item.type === 'event') {
        await toolExecutor.execute(
          { name: 'create_event', args: { title: item.title, startDate: item.date || new Date().toISOString().slice(0, 10), projectId, type: 'milestone' } },
          auditCtx
        );
        autoCreated.events.push(item.title);
      } else if (item.type === 'note') {
        await toolExecutor.execute(
          { name: 'create_note', args: { title: item.title, content: item.content || '', projectId } },
          auditCtx
        );
        autoCreated.notes.push(item.title);
      } else if (item.type === 'risk') {
        await toolExecutor.execute(
          { name: 'create_risk', args: { title: item.title, description: item.description || '', category: item.category || 'general', likelihood: item.likelihood ?? 2, impact: item.impact ?? 2, status: 'open', projectId } },
          auditCtx
        );
        autoCreated.risks.push(item.title);
      } else if (item.type === 'rfi') {
        await toolExecutor.execute(
          { name: 'create_rfi', args: { subject: item.subject || item.title, question: item.question || '', specRef: item.specRef || '', priority: item.priority || 'medium', projectId } },
          auditCtx
        );
        autoCreated.rfis.push(item.subject || item.title);
      } else if (item.type === 'submittal') {
        await toolExecutor.execute(
          { name: 'create_submittal', args: { title: item.title, description: item.description || '', submittalType: item.submittalType || 'shop_drawing', status: 'draft', projectId } },
          auditCtx
        );
        autoCreated.submittals.push(item.title);
      }
    } catch (e) {
      appError('[ScaffoldService]', `Failed to create ${item.type}: ${item.title}`, { error: String(e) });
    }
  }

  const totalCreated = autoCreated.tasks.length + autoCreated.events.length + autoCreated.notes.length +
    autoCreated.risks.length + autoCreated.rfis.length + autoCreated.submittals.length;
  appLog('[ScaffoldService]', `Created ${totalCreated} items, ${pendingReview.length} pending review`);

  onProgress?.(`Done — created ${totalCreated} items${pendingReview.length > 0 ? `, ${pendingReview.length} need review` : ''}`);

  return {
    projectId,
    projectName,
    docName,
    autoCreated,
    pendingReview,
    processingTimeMs: Date.now() - startTime,
  };
}
