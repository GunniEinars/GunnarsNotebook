/**
 * JARVIS parent synthesis — the only step allowed to turn verified findings
 * into a proposed action payload.
 *
 * The model writes CONTENT. It does not choose a tool, a project or a target:
 * the action steps were settled by the deterministic planner before any model
 * ran, and this parser accepts only the content keys each step already allows.
 * A key outside that set is dropped, not merged.
 */

import {
  JARVIS_LIMITS,
  type JarvisFinding,
  type JarvisPlanStep,
  type JarvisSource,
  type JarvisSourceCoverage,
  type JarvisSynthesis,
} from './types';
import { containsUnsupportedCompletionClaim, extractJsonObject } from './worker';
import { describeContradiction, detectSourceContradictions } from './contradictions';
import { buildAtlasAgentPrompt } from '../atlasPrompt';

/**
 * The CONTRACT only. The persona comes from `buildAtlasAgentPrompt`, because
 * this stage's answer is shown to the user and identity fragmentation is exactly
 * what `atlasIdentityCoverage.test.ts` exists to prevent.
 */
const SYNTHESIS_CONTRACT = `You are the JARVIS parent synthesis stage.

You receive VALIDATED findings from read-only analysis workers. Every finding already cites a source the application supplied. Your job is to combine them for the user, name real disagreements and uncertainty, and — only where the plan shows an authorised action — write the CONTENT that action needs.

Return exactly ONE JSON object:
{
  "answer": "the actionable answer, in the user's language",
  "contradictions": ["a real disagreement between findings"],
  "uncertainties": ["what the evidence does not establish"],
  "actions": [
    { "stepId": "the plan step id", "args": { ...only the content keys listed for that step... } }
  ]
}

Rules:
- Use ONLY the supplied findings. Do not add a fact, date, amount, owner or status they do not contain.
- If two findings disagree, put the disagreement in contradictions and do not pick a winner silently.
- Never claim that something was created, changed or published. Execution happens after you, and only the parent may do it.
- Never invent a source id or a plan step id.
- An action's args may contain ONLY the content keys listed for that step. Never supply a project id, a tool name, an approval or a permission.
- If no action is needed, return an empty actions array.`;

function findingsBlock(findings: readonly JarvisFinding[]): string {
  if (findings.length === 0) return '(no findings)';
  return findings
    .map((f, i) => {
      const refs = f.evidence
        .map((e) => `${e.sourceId}${e.quote ? ` (“${e.quote.slice(0, 300)}”)` : ''}`)
        .join('; ');
      return `${i + 1}. [${f.stepId}] ${f.summary}\n   evidence: ${refs}\n   confidence: ${f.confidence}`;
    })
    .join('\n');
}

export function allowedActionContentKeys(step: JarvisPlanStep): string[] {
  switch (step.actionTool) {
    case 'create_artifact':
      return ['title', 'artifactType', 'blocks'];
    case 'edit_artifact':
      return ['summary', 'ops'];
    case 'create_task':
      return ['title', 'description', 'dueDate'];
    case 'update_task':
      return ['status', 'dueDate', 'description'];
    case 'publish_artifact':
      return [];
    default:
      return [];
  }
}

export function buildSynthesisPrompt(input: {
  goal: string;
  projectName?: string;
  findings: readonly JarvisFinding[];
  actionSteps: readonly JarvisPlanStep[];
  sources: readonly JarvisSource[];
  /** The current document (with block ids) when the plan edits an existing one. */
  artifactContext?: string;
}): { system: string; user: string } {
  const actionSpecs = input.actionSteps
    .map(
      (step) =>
        `- stepId "${step.id}": ${step.actionTool} on ${step.actionTarget || 'the app-resolved target'}. ` +
        `Allowed content keys: ${allowedActionContentKeys(step).join(', ') || '(none — omit this step)'}.`
    )
    .join('\n');
  const sourceIndex = input.sources
    .map((s) => `- ${s.id} (${s.kind}): ${s.label}`)
    .join('\n');
  const user = [
    `GOAL:\n${input.goal}`,
    input.projectName ? `PROJECT: ${input.projectName}` : '',
    `VERIFIED FINDINGS:\n${findingsBlock(input.findings)}`,
    `AUTHORISED ACTION STEPS (the app settled these; you only write their content):\n${actionSpecs || '(none)'}`,
    input.artifactContext
      ? `CURRENT DOCUMENT (real block ids — an edit op MUST name one of them):\n${input.artifactContext}`
      : '',
    `SOURCE INDEX:\n${sourceIndex || '(none)'}`,
    'Write the answer and, only if an action step is listed, its content.',
  ]
    .filter(Boolean)
    .join('\n\n');
  return {
    system: `${buildAtlasAgentPrompt(SYNTHESIS_CONTRACT)}\n\n---\n\nJARVIS PARENT SYNTHESIS`,
    user,
  };
}

export interface SynthesisActionProposal {
  stepId: string;
  args: Record<string, unknown>;
}

export interface SynthesisReply {
  answer: string;
  contradictions: string[];
  uncertainties: string[];
  actions: SynthesisActionProposal[];
}

const ALLOWED_BLOCK_TYPES = new Set([
  'heading',
  'paragraph',
  'bullet_list',
  'numbered_list',
  'callout',
  'checklist',
  'table',
  'divider',
  'entity_reference',
]);

const ALLOWED_EDIT_OPS = new Set([
  'set_title',
  'insert_blocks',
  'replace_block',
  'replace_section',
  'move_block',
  'delete_block',
  'update_table',
  'append_table_rows',
  'update_checklist_item',
  'update_list_item',
  'link_entity',
]);

function strings(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((v): v is string => typeof v === 'string' && v.trim().length > 0).map((v) => v.trim())
    : [];
}

/** A model-authored caveat that asserts a completed write is withheld. */
function safeStrings(value: unknown): string[] {
  return strings(value)
    .filter((value) => !containsUnsupportedCompletionClaim(value))
    .slice(0, JARVIS_LIMITS.maxListItems)
    .map((value) => value.slice(0, 1000));
}

function sanitizeBlocks(value: unknown): unknown[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > 120) return null;
  const out: unknown[] = [];
  for (const raw of value) {
    if (!raw || typeof raw !== 'object') return null;
    const block = raw as Record<string, unknown>;
    const type = typeof block.type === 'string' ? block.type : '';
    if (!ALLOWED_BLOCK_TYPES.has(type)) return null;
    // Structural validation proper belongs to the artifact domain; this is the
    // bounded shape gate. Never pass an id: the app owns block identity.
    const { id: _id, ...rest } = block;
    if (type === 'heading') {
      const text = typeof rest.text === 'string' ? rest.text.trim() : '';
      if (!text) return null;
      const level = Math.max(1, Math.min(3, Number(rest.level) || 1));
      out.push({ type, level, text: text.slice(0, 500) });
      continue;
    }
    if (type === 'paragraph' || type === 'callout') {
      const text = typeof rest.text === 'string' ? rest.text.trim() : '';
      if (!text) return null;
      out.push({ ...rest, type, text: text.slice(0, 8000) });
      continue;
    }
    if (type === 'divider') {
      out.push({ type });
      continue;
    }
    if (type === 'bullet_list' || type === 'numbered_list') {
      const items = Array.isArray(rest.items)
        ? rest.items
            .map((i) => (typeof i === 'string' ? i : (i as Record<string, unknown>)?.text))
            .filter((i): i is string => typeof i === 'string' && i.trim().length > 0)
            .map((text) => ({ text: text.trim().slice(0, 1000) }))
        : [];
      if (items.length === 0) return null;
      out.push({ type, items });
      continue;
    }
    // Structured blocks (checklist/table/entity link) are accepted as-is but
    // without ids; the artifact domain validates their structure and refuses
    // the whole document if it is wrong.
    out.push({ ...rest, type });
  }
  return out;
}

function sanitizeOps(value: unknown): unknown[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > 25) return null;
  const out: unknown[] = [];
  for (const raw of value) {
    if (!raw || typeof raw !== 'object') return null;
    const op = raw as Record<string, unknown>;
    const name = typeof op.op === 'string' ? op.op : '';
    if (!ALLOWED_EDIT_OPS.has(name)) return null;
    out.push({ ...op });
  }
  return out;
}

export function sanitizeSynthesisArgs(tool: string | undefined, args: unknown): Record<string, unknown> | null {
  if (!args || typeof args !== 'object' || Array.isArray(args)) return null;
  const a = args as Record<string, unknown>;
  switch (tool) {
    case 'create_artifact': {
      const out: Record<string, unknown> = {};
      if (typeof a.title === 'string' && a.title.trim()) out.title = a.title.trim().slice(0, 200);
      if (typeof a.artifactType === 'string' && a.artifactType.trim()) out.artifactType = a.artifactType.trim();
      const blocks = sanitizeBlocks(a.blocks);
      if (blocks) out.blocks = blocks;
      return Object.keys(out).length ? out : null;
    }
    case 'edit_artifact': {
      const out: Record<string, unknown> = {};
      if (typeof a.summary === 'string' && a.summary.trim()) out.summary = a.summary.trim().slice(0, 400);
      const ops = sanitizeOps(a.ops);
      if (ops) out.ops = ops;
      return out.ops ? out : null;
    }
    case 'create_task': {
      const out: Record<string, unknown> = {};
      if (typeof a.title === 'string' && a.title.trim()) out.title = a.title.trim().slice(0, 200);
      if (typeof a.description === 'string' && a.description.trim())
        out.description = a.description.trim().slice(0, 4000);
      if (typeof a.dueDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(a.dueDate)) out.dueDate = a.dueDate;
      return out.title ? out : null;
    }
    case 'update_task': {
      const out: Record<string, unknown> = {};
      if (typeof a.status === 'string' && a.status.trim()) out.status = a.status.trim();
      if (typeof a.dueDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(a.dueDate)) out.dueDate = a.dueDate;
      if (typeof a.description === 'string' && a.description.trim())
        out.description = a.description.trim().slice(0, 4000);
      return Object.keys(out).length ? out : null;
    }
    default:
      return null;
  }
}

/**
 * Parse a synthesis reply. A proposed action that names an unknown step, or
 * supplies only content that the step does not allow, is dropped and reported.
 * Content is never merged from an unvalidated shape.
 */
export function parseSynthesisReply(
  text: string,
  actionSteps: readonly JarvisPlanStep[]
): { ok: true; reply: SynthesisReply; dropped: string[] } | { ok: false; error: string } {
  const obj = extractJsonObject(text);
  if (!obj) return { ok: false, error: 'the reply held no JSON object' };
  const answer = typeof obj.answer === 'string' ? obj.answer.trim() : '';
  if (!answer) return { ok: false, error: 'the JSON had no answer' };
  // Synthesis runs BEFORE execution. A completed-change claim here is a lie by
  // construction, and only the parent may report an applied action.
  if (containsUnsupportedCompletionClaim(answer)) {
    return {
      ok: false,
      error: 'the synthesis asserted a completed change it cannot have made; no answer was accepted',
    };
  }
  const dropped: string[] = [];
  const actions: SynthesisActionProposal[] = [];
  const byId = new Map(actionSteps.map((s) => [s.id, s]));
  for (const raw of Array.isArray(obj.actions) ? obj.actions : []) {
    if (!raw || typeof raw !== 'object') continue;
    const a = raw as Record<string, unknown>;
    const stepId = typeof a.stepId === 'string' ? a.stepId.trim() : '';
    const step = byId.get(stepId);
    if (!step) {
      dropped.push(`unknown action step "${stepId}"`);
      continue;
    }
    const sanitized = sanitizeSynthesisArgs(step.actionTool, a.args);
    if (!sanitized) {
      dropped.push(`action ${stepId} had no usable content`);
      continue;
    }
    actions.push({ stepId, args: sanitized });
  }
  return {
    ok: true,
    reply: {
      answer,
      contradictions: safeStrings(obj.contradictions),
      uncertainties: safeStrings(obj.uncertainties),
      actions,
    },
    dropped,
  };
}

/** Every id a synthesis answer is allowed to mention in `[id:…]` form. */
export function allowedSynthesisIds(findings: readonly JarvisFinding[], sources: readonly JarvisSource[]): Set<string> {
  const ids = new Set<string>(sources.map((s) => s.id));
  for (const finding of findings) for (const ev of finding.evidence) ids.add(ev.sourceId);
  return ids;
}

/** Extract bracketed id mentions from prose, for reference verification. */
export function citedIds(text: string): string[] {
  const out: string[] = [];
  const re = /\[id:\s*([^\]]{1,120})\]/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(String(text ?? '')))) out.push(m[1].trim());
  return out;
}

/** Strip an id the app never supplied; never invent a replacement. */
export function verifyAnswerReferences(answer: string, allowed: ReadonlySet<string>): { answer: string; removed: string[] } {
  const removed: string[] = [];
  const next = String(answer ?? '').replace(/\[id:\s*([^\]]{1,120})\]/gi, (whole, rawId) => {
    const id = String(rawId).trim();
    if (allowed.has(id)) return whole;
    removed.push(id);
    return '';
  });
  return { answer: next.replace(/[ \t]+\n/g, '\n').trim(), removed };
}

/**
 * The deterministic summary of an OFFLINE run.
 *
 * This is NOT a model call and NOT a synthesis: it is the application rendering
 * the findings it already validated. That is deliberate. A second 4B pass over
 * every finding would double the slowest part of a CPU job and give the model a
 * second chance to invent a claim. The answer can therefore say only what the
 * validated evidence says, and it says plainly that nothing was executed.
 */
export function composeLocalEvidenceSummary(input: {
  findings: readonly JarvisFinding[];
  sources: readonly JarvisSource[];
  language?: string;
  coverage?: JarvisSourceCoverage;
  /** The ACTUAL verified runtime identity, never a hard-coded model name. */
  modelIdentity?: string;
  /** The workers' own persisted uncertainties. */
  uncertainties?: readonly string[];
}): JarvisSynthesis {
  const is = (input.language || 'is').toLowerCase().startsWith('is');
  const bySource = new Map(input.sources.map((source) => [source.id, source]));
  const findings = input.findings;
  const evidenceCount = new Set(
    findings.flatMap((finding) => finding.evidence.map((ev) => `${ev.sourceId}|${ev.quote ?? ''}`))
  ).size;
  const identity = input.modelIdentity?.trim();

  const lines = findings.map((finding, index) => {
    const refs = finding.evidence
      .map((ev) => {
        const label = ev.label || bySource.get(ev.sourceId)?.label || ev.sourceId;
        return ev.quote ? `${label} ("${ev.quote}")` : label;
      })
      .join('; ');
    return `${index + 1}. ${finding.summary}${refs ? ` — ${refs}` : ''}`;
  });

  const header = is
    ? `Staðbundin greining${identity ? ` á ${identity}` : ''} (án nettengingar). Engin aðgerð var framkvæmd og ekkert var skrifað.`
    : `Offline analysis${identity ? ` on ${identity}` : ''}. No action was executed and nothing was written.`;
  const evidenceLabel = is ? 'Staðfestar tilvísanir (líkan skrifaði textann)' : 'Reference-validated (model-authored)';
  const coverage = input.coverage;
  const unreadLine = coverage
    ? (coverage.unreadDocuments ?? 0) > 0 || (coverage.refusedDocuments ?? 0) > 0
      ? is
        ? `Athugið: ${
            (coverage.unreadDocuments ?? 0) + (coverage.refusedDocuments ?? 0)
          } skjal/skjöl voru ekki lesin og eru ekki með í greiningunni (sjá ástæður í skýrslunni).`
        : `Note: ${
            (coverage.unreadDocuments ?? 0) + (coverage.refusedDocuments ?? 0)
          } document(s) were NOT read and are not part of this analysis; their content was not supplied to any worker.`
      : ''
    : '';
  const coverageLine = coverage
    ? coverage.potentiallyRelevant == null
      ? is
        ? `Umfang heimilda: ${coverage.supplied} færslur fóru til vinnslu. Heildarfjöldi hugsanlega viðeigandi færslna er ÓÞEKKTUR${
            coverage.unknownReason ? ` (${coverage.unknownReason})` : ''
          }; texti var klipptur við ${coverage.truncationChars} stafi. Greiningin er að HLUTA og á ekki að lesa sem heildstæða yfirferð.`
        : `Source coverage: ${coverage.supplied} records were supplied to the worker(s). The full potentially relevant count is UNKNOWN${
            coverage.unknownReason ? ` (${coverage.unknownReason})` : ''
          }; excerpts were clipped at ${coverage.truncationChars} characters. This analysis is PARTIAL and must not be read as a complete review.`
      : is
        ? `Umfang heimilda: ${coverage.supplied} af ${
            coverage.potentiallyRelevant
          } hugsanlega viðeigandi færslum fóru til vinnslu; ${coverage.omittedByCap} féllu niður vegna þaka; texti var klipptur við ${coverage.truncationChars} stafi. ${
            coverage.partial ? 'Greiningin er að HLUTA og nær ekki til allra færslna.' : ''
          }`
        : `Source coverage: ${coverage.supplied} of ${
            coverage.potentiallyRelevant
          } potentially relevant records were supplied to the worker(s); ${coverage.omittedByCap} were omitted by caps; excerpts were clipped at ${coverage.truncationChars} characters. ${
            coverage.partial ? 'This analysis is PARTIAL and does not cover every record.' : ''
          }`
    : '';
  const answer = [
    header,
    '',
    coverageLine,
    coverageLine ? '' : null,
    unreadLine,
    unreadLine ? '' : null,
    `${evidenceLabel}: ${evidenceCount}`,
    '',
    ...(lines.length > 0 ? lines : [is ? '(engin staðfest niðurstaða)' : '(no verified finding)']),
  ]
    .filter((line): line is string => line !== null)
    .join('\n');

  const contradictions = Array.from(
    new Set(findings.flatMap((finding) => finding.contradictions ?? []).filter(Boolean))
  )
    .filter((value) => !containsUnsupportedCompletionClaim(value))
    .slice(0, JARVIS_LIMITS.maxListItems);
  // CROSS-DOCUMENT CONTRADICTIONS belong to THIS stage. A worker only ever sees
  // the sources it was given, so no worker can see two documents disagree; and
  // offline synthesis has no second model call. The detector is deterministic
  // and quote-grounded: same proposition, two different sources, one negated.
  const contradictionEntries = detectSourceContradictions(input.sources);
  const detectedLines = contradictionEntries.map(describeContradiction);
  const documentSources = input.sources.filter(
    (source) => source.kind === 'document' && source.unread !== true && String(source.text ?? '').trim()
  );
  const contradictionNote =
    contradictionEntries.length > 0
      ? []
      : [
          documentSources.length < 2
            ? is
              ? 'Aðeins ein heimild var greind, svo ekki er hægt að staðfesta mótsögn milli heimilda.'
              : 'Only one source was analysed, so no contradiction between sources can be established.'
            : is
              ? 'Engin bein mótsögn var staðfest milli heimilda. Sjálfvirk flokkun greinir aðeins andhverfa fullyrðingu um sama efni í tveimur heimildum; aðrar ósamræmis bendingar eru ekki fullyrtar.'
              : 'No direct contradiction was established between sources. Automatic classification recognises only the same proposition asserted and negated in two sources; other differences are not asserted as conflicts.',
        ];
  const uncertainties = [
    is
      ? 'Niðurstaðan er unnin af staðbundnu módeli og hefur ekki verið yfirfarin af öðru módeli. Tilvísanir staðfesta að textinn sé til í heimildinni, ekki að hann feli í sér þá merkingu sem líkanið fullyrðir.'
      : 'These findings were produced by the local model and were not reviewed by a second model. A validated reference proves the text is present in the source, not that it entails the model\'s interpretation.',
    is
      ? 'Ekkert verkfæri, aðgerð eða skrif var keyrð í þessari keyrslu.'
      : 'No tool, action or write ran in this run.',
    ...(findings.length === 0
      ? [
          is
            ? 'Engin staðfest niðurstaða fékkst úr heimildunum sem voru lagðar fram. Þetta þýðir ekki að ekkert sé til í verkefninu — aðeins að þessar heimildir studdu enga fullyrðingu.'
            : 'No validated finding was produced from the sources that were supplied. That does not mean nothing exists on the project — only that these sources did not support a claim.',
        ]
      : []),
    ...contradictionNote,
    ...(input.uncertainties ?? [])
      .filter((value) => Boolean(value && value.trim()))
      .filter((value) => !containsUnsupportedCompletionClaim(value)),
  ].slice(0, JARVIS_LIMITS.maxListItems);

  return {
    summary: answer.slice(0, 500),
    answer,
    contradictions: [...detectedLines, ...contradictions].slice(0, JARVIS_LIMITS.maxListItems),
    ...(contradictionEntries.length > 0 ? { contradictionEntries } : {}),
    uncertainties,
    verifiedEvidence: evidenceCount,
    provider: 'local',
    model: 'app-composed evidence summary',
  };
}
