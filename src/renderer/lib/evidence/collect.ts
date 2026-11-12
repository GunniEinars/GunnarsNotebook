/**
 * COLLECTION — every project-scoped evidence type, read once, cheaply, and
 * turned into candidates. Retrieval BROADENS EVIDENCE; it never broadens
 * authority, so every read here is the same `list_*` / ledger read the rest of
 * the app uses, scoped by the turn's trusted project.
 *
 * Each collector tolerates failure: a source that cannot be read is NAMED in
 * `unavailable` and the bundle continues. A failed read must never look like
 * "nothing exists" — that is how an empty register and a broken one become
 * indistinguishable, which is the failure `RfiLog` and Settings each paid for.
 *
 * The semantic-grounding half lives here too: for the rows the user NAMED, the
 * collector loads the project's `entity_links` (one call — every edge the
 * project owns, including thread memory), walks the ONE ledger with the
 * anchor's own words, and hands the ranker candidates already marked as
 * `anchors`. Retrieval proposes relatedness; nothing here concludes anything,
 * and nothing is written.
 */

import { tauriAdapter } from '../tauriAdapter';
import { ipc } from '../ipc';
import type { Communication } from '../bindings';
import { parseStoredAnalysis, type StoredAnalysis } from '../communications/types';
import { containsHedging } from '../communications/findings';
import { buildTextMatcher, contentTokens, matchedTokens } from '../communications/candidateRanking';
import type { TextMatcher } from '../communications/candidateRanking';
import { THREAD_LINK_TYPE, THREAD_ENTITY_RELATION, threadIdentity } from '../communications/threadEntityMemory';
import { isOpenTask, isCompletedTask, isOverdueTask } from '../taskStatus';
import { isOpenRisk } from '../riskStatus';
import { isAwaitingResponse, isOverdueRfi } from '../rfiStatus';
import { isOpenDeliverable, isOverdueDeliverable } from '../registerStatus';
import { isOpenLoop } from '../assistant/openLoops';
import { isDecisionNote, noteExcerpt, noteProjectId, noteTitle, noteUpdatedAt } from '../projectNotes';
import { encodeEvidenceValue } from './serialize';
import { profileOf } from './profiles';
import { classifyAttachmentModality } from './documentClass';
import { classifyProjectDocument } from './generatedProjectDocs';
import { lineageFromDocuments } from './retrievalProvenance';
import { extractUserConfirmation } from './userConfirmation';
import type { AttachmentMaterial } from '../attachments/types';
import type {
  EvidenceCandidate,
  EvidenceProfile,
  EvidenceQuery,
  EvidenceSourceType,
  EvidenceTarget,
} from './types';

export interface CollectEvidenceInput {
  projectId: string;
  /** The project's own name; used only for linked-document relevance. */
  projectName?: string;
  profile: EvidenceProfile;
  requestText: string;
  explicitTargets: EvidenceTarget[];
  now: number;
  mode: 'cloud' | 'local';
  /**
   * Material the user pasted into THIS turn (only when the router decided the
   * request reviews source material). It is evidence for the work product,
   * never canonical truth, and never a manifest source.
   */
  materialText?: string;
  /**
   * Phase 4 — attachments the user explicitly asked Atlas to read in THIS
   * conversation (the conversation-scoped material store). Chunk-level
   * candidates; a material whose project is not this turn's project is
   * dropped regardless of the caller.
   */
  attachments?: AttachmentMaterial[];
  /**
   * STAGE 5 — when grounding an existing Artifact, its own prior publication
   * documents carry `metadata.artifactId === excludeArtifactId` and must not be
   * collected as supporting evidence for that same artifact.
   */
  excludeArtifactId?: string;
}

export interface CollectEvidenceResult {
  candidates: EvidenceCandidate[];
  unavailable: string[];
}

const DAY = 86_400_000;

/** Candidate caps per source — bounded before ranking even runs. */
export const COLLECT_CAPS = {
  tasks: 80,
  risks: 60,
  rfis: 60,
  deliverables: 60,
  events: 16,
  minutes: 12,
  communications: { cloud: 60, local: 20 },
  /** Project notes are bounded like a register; decision notes sort first. */
  notes: 40,
  anchorSearches: 3,
  loops: 24,
  documents: 40,
  /**
   * Phase 4: attachment chunks are offered per turn, capped BEFORE ranking.
   * The Phase 3C review's condition on attachment readiness was exactly this —
   * bound the extracted text before it becomes a candidate.
   */
  attachmentChunksPerMaterial: 400,
  attachmentChunksCloud: 240,
  attachmentChunksLocal: 80,
} as const;

/**
 * Does a document's own name/text name THIS project?
 *
 * A linked Notebook is a FOLDER LINK, not a provenance guarantee: the live G9
 * project has a linked "M-Hús Notebook" whose documents belong to Menningarhús.
 * Treating every linked document as project evidence (the previous behaviour)
 * put another project's cost estimate into a G9 analysis. This is a bounded,
 * deterministic name match — not a content classifier and not an authority
 * decision. A document that does not name the project is still readable
 * coverage, but it is not presented as a fact about the project.
 */
function documentNamesProject(
  projectName: string | undefined,
  label: string,
  text: string
): boolean {
  if (!projectName) return true;
  const tokens = projectName
    .split(/[^\p{L}\p{N}]+/u)
    .map((token) => token.trim().toLowerCase())
    .filter((token) => token.length >= 2);
  if (tokens.length === 0) return true;
  const haystack = `${label} ${text}`.toLowerCase();
  return tokens.some((token) => {
    const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?![\\p{L}\\p{N}])`, 'iu').test(haystack);
  });
}

/** One attachment chunk's rendered text is clipped to this before ranking. */
const ATTACHMENT_CANDIDATE_CLIP = 600;

async function safeInvoke<T>(command: string, args: Record<string, unknown>): Promise<T | null> {
  try {
    return await tauriAdapter.invoke<T>(command, args);
  } catch {
    return null;
  }
}

/**
 * The turn's project, checked on the ROW.
 *
 * Every read below is already scoped by the command, and this is the second
 * lock — the isolation guarantee ("cross-project leakage = ZERO") must not
 * depend on one layer being correct. A row that names a DIFFERENT project is
 * dropped; a row that names none is kept (older rows and some registers carry
 * no column, and dropping them would lose real evidence).
 */
function rowInProject(row: Record<string, any>, projectId: string): boolean {
  const onRow = row?.projectId ?? row?.project_id;
  if (typeof onRow !== 'string' || !onRow) return true;
  return onRow === projectId;
}

function clip(value: unknown, max: number): string {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/**
 * Cap a register AFTER the rows have been filtered, and keep the rows the
 * request could be about.
 *
 * The caps used to be applied to the raw command result, before the project
 * lock and before the open/terminal filter — and `task_list` is
 * `ORDER BY sort_order ASC`, which is creation order. So on a long-running
 * project the first 80 rows are the OLDEST, which is where the finished work
 * is. An independent-review probe seeded 120 completed tasks followed by 380
 * open ones whose titles matched the request word for word, and the bundle
 * contained ZERO tasks, no task section, and no statement that any existed:
 * the register was silently invisible to the work product built from it.
 *
 * Filtering first fixes the silence. Keeping the rows the request or the
 * anchor actually mentions fixes WHICH rows survive when a register is still
 * larger than the cap — the same lexical matcher the document collector
 * already uses, in stable command order within each group, so the result stays
 * deterministic and no ranking rule is duplicated here.
 */
function capEligible<T>(
  rows: T[],
  cap: number,
  textOf: (row: T) => string,
  matcher: TextMatcher | null
): T[] {
  if (rows.length <= cap) return rows;
  if (!matcher) return rows.slice(0, cap);
  const matched: T[] = [];
  const rest: T[] = [];
  for (const row of rows) {
    if (matched.length >= cap) break;
    (matchedTokens(matcher, textOf(row)).length > 0 ? matched : rest).push(row);
  }
  return [...matched, ...rest].slice(0, cap);
}

/**
 * Drawing and register codes written in a request: `A-402`, `K-201`, `RFI-031`,
 * `AF-102`. One to four letters, an optional separator, two to five digits.
 *
 * Matched as WRITTEN rather than through the tokenizer, which splits `A-402`
 * into a discarded `a` and a bare `402` — indistinguishable from a year. A code
 * is the most specific thing a construction request can contain, so it is the
 * one signal allowed to stand alone.
 */
const REFERENCE_CODE = /(?<![\p{L}\d])(\p{L}{1,4})[-\s]?(\d{2,5})(?![\p{L}\d])/gu;

export function referenceCodesIn(text: string): Array<{ code: string; pattern: RegExp }> {
  const out = new Map<string, RegExp>();
  for (const match of String(text ?? '').matchAll(REFERENCE_CODE)) {
    const code = `${match[1]}-${match[2]}`.toLowerCase();
    if (out.has(code)) continue;
    // The document may write the same code with a hyphen, a space or nothing
    // between the two halves; that difference carries no meaning.
    out.set(code, new RegExp(`(?<![\\p{L}\\d])${match[1]}[-\\s]?${match[2]}(?![\\p{L}\\d])`, 'iu'));
  }
  return [...out].map(([code, pattern]) => ({ code, pattern }));
}

/** Open + overdue maths for the candidate's own materiality. */
function isOverdue(ms: unknown, now: number): boolean {
  return typeof ms === 'number' && ms > 0 && ms < now;
}

function daysUntil(ms: unknown, now: number): number | null {
  if (typeof ms !== 'number' || ms <= 0) return null;
  return Math.round((ms - now) / DAY);
}

/** The real entity types `entity_links` can join onto evidence candidates. */
const LINKABLE_TYPES = new Set(['task', 'risk', 'rfi', 'deliverable', 'event', 'meeting_minutes', 'communication', 'artifact']);

/**
 * The project's edges, indexed both ways: `id → anchor ids`. ONE bounded call
 * (`entity_link_list` with a project id), so a thread-linked or explicitly
 * linked row arrives at the ranker already anchored — including the
 * `communication_thread:<provider:threadId>` edges the analysis pipeline
 * writes from VALIDATED findings only.
 */
async function loadAnchorEdges(
  projectId: string,
  explicitTargets: EvidenceTarget[]
): Promise<{ byId: Map<string, Set<string>>; threads: Map<string, Set<string>> }> {
  const byId = new Map<string, Set<string>>();
  const threads = new Map<string, Set<string>>();
  const anchorIds = new Set(explicitTargets.map((t) => t.entityId));
  if (explicitTargets.length === 0) return { byId, threads };
  try {
    const links = (await ipc.entityLink.list(undefined, undefined, projectId)) ?? [];
    for (const link of links) {
      const fromType = String(link.fromType ?? '');
      const fromId = String(link.fromId ?? '');
      const toType = String(link.toType ?? '');
      const toId = String(link.toId ?? '');
      if (!LINKABLE_TYPES.has(fromType) && !LINKABLE_TYPES.has(toType) && fromType !== THREAD_LINK_TYPE) continue;
      if (fromType === THREAD_LINK_TYPE && toId && String(link.relation ?? '') === THREAD_ENTITY_RELATION) {
        const set = threads.get(fromId) ?? new Set<string>();
        set.add(toId);
        threads.set(fromId, set);
      }
      if (anchorIds.has(fromId) && toId) {
        const set = byId.get(toId) ?? new Set<string>();
        set.add(fromId);
        byId.set(toId, set);
      }
      if (anchorIds.has(toId) && fromId) {
        const set = byId.get(fromId) ?? new Set<string>();
        set.add(toId);
        byId.set(fromId, set);
      }
    }
  } catch {
    // Memory is a HINT: a failed edge read degrades to lexical relatedness.
  }
  return { byId, threads };
}

/**
 * The words to walk the ledger with, for an explicitly named row.
 *
 * A reference alone finds nothing (the email never says `RFI-031`), so the
 * search uses the row's OWN text: its longest content tokens, and — because
 * Icelandic compounds hide the shared meaning at the join — the five-character
 * tail piece of a long token (`lyftugryfju` → `gryfj`), which SQLite's LIKE
 * finds inside `gryfjuna`. The search is a RECALL mechanism; precision comes
 * from the ranker's two-shared-token rule.
 */
export function anchorSearchTerms(anchorText: string, max = 2): string[] {
  const tokens = [...new Set(contentTokens(anchorText))].filter((t) => t.length >= 6);
  tokens.sort((a, b) => b.length - a.length || (a < b ? -1 : 1));
  const terms: string[] = [];
  for (const token of tokens) {
    if (terms.length >= max) break;
    terms.push(token);
    if (token.length >= 9 && terms.length < max) terms.push(token.slice(-5));
  }
  return terms;
}

function candidateText(row: Record<string, any>): string {
  return [row.subject, row.question, row.description, row.notes].filter(Boolean).join(' ');
}

/**
 * The narrowest render bound a communication line survives: `selection.ts`
 * clips the chosen body to 280 characters. Named here because the carrier
 * below has to know whether the hedge is inside it.
 */
const HEDGE_SURVIVAL_CHARS = 280;

/**
 * The text that carries a hedge PAST the render bound.
 *
 * Preferring the hedged excerpt is only half a fix. A rendered communication
 * line clips its body to 280 characters and a real message is routinely
 * longer, so with the hedge past the bound the line carries `[tentative]`
 * over 280 characters of flatly firm prose — the qualifier without its words,
 * which is the laundering the fallback exists to prevent, in a longer and more
 * convincing form. Measured: a 353-character message whose hedge sat at offset
 * 315 rendered as a firm progress report under a tentative tag.
 *
 * So: when the hedge already survives the clip, the text is returned
 * unchanged — the whole message is the better evidence and nothing is lost.
 * Only when it would NOT survive is the text reduced to the sentence that
 * hedges, which is exactly what the finding's own quote already does — one
 * rule, two carriers. A hedge no single sentence carries (no marker in the
 * list spans punctuation) leaves the text unchanged rather than guessing.
 */
function hedgeCarrier(text: string): string {
  const flat = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (!flat) return '';
  if (containsHedging(flat.slice(0, HEDGE_SURVIVAL_CHARS))) return flat;
  const sentences = flat.match(/[^.!?]+[.!?]*/g) ?? [];
  for (const sentence of sentences) {
    const trimmed = sentence.trim();
    if (trimmed && containsHedging(trimmed)) return trimmed;
  }
  return flat;
}
/**
 * One communication row → one candidate, with its epistemic state taken from
 * the STORED VALIDATED analysis (never re-derived by a second parser):
 * `tentative` when the analysis hedges or the text we would render hedges,
 * `observed` otherwise. `entities` are the validated finding targets — the
 * ids the pipeline already proved were in the message.
 */
function communicationCandidate(
  communication: Communication,
  explicitTargets: EvidenceTarget[],
  threadAnchors: string[],
  now: number
): EvidenceCandidate {
  const analysis: StoredAnalysis | null = parseStoredAnalysis(communication.analysisJson);
  const findings = analysis?.findings ?? [];
  const anchorIds = new Set(explicitTargets.map((t) => t.entityId));

  // The finding that speaks about a row the user named is the gold the model
  // needs — its verbatim excerpt, its relation, its certainty. Rendered as
  // metadata, never as a conclusion the app reached.
  const anchorFinding = findings.find((f) => f.entityId && anchorIds.has(f.entityId));
  const entities = findings
    .filter((f) => f.entityId && f.entityType)
    .map((f) => ({ type: String(f.entityType), id: String(f.entityId) }));

  const excerpt = clip(communication.bodyText, 400);
  // STAGE 5 — QUARANTINE: the stored `analysisJson` is MODEL NARRATIVE. Its
  // validated findings may ANCHOR this message (their excerpt is a verbatim
  // quote from the message, so it is the message's own words), but the model's
  // `summary` must never be what the candidate renders as the source. The raw
  // message remains the citable source; the analysis may reference it, never
  // replace it.
  const renderedText = [anchorFinding?.evidence, excerpt].filter(Boolean).join(' ');
  const hedged =
    (anchorFinding ? anchorFinding.certainty !== 'confirmed' : false) ||
    findings.some((f) => f.certainty === 'likely' || f.certainty === 'watch' || f.certainty === 'uncertain') ||
    containsHedging(renderedText);

  // What the model reads: when a message hedges, the VERBATIM hedged sentence is
  // what must survive — a summary normalises "við stefnum á" into "stefnir á",
  // which is the same fact with the uncertainty quietly laundered out. The
  // validated finding's own quote is the best carrier; when no finding quoted
  // the hedge (or the analysis was never run), the message's OWN hedged excerpt
  // is next. A stored model SUMMARY is deliberately absent from both fallbacks
  // (§ model-narrative quarantine) — the message's own words are the evidence.
  const quoted = hedged ? findings.find((f) => f.evidence && containsHedging(f.evidence))?.evidence : '';
  const hedgeQuote = quoted ? hedgeCarrier(quoted) : '';
  const hedgeExcerpt = hedged && excerpt && containsHedging(excerpt) ? hedgeCarrier(excerpt) : '';
  const bodyText = clip(hedgeQuote || hedgeExcerpt || excerpt, 300);

  // The note is assembled HERE, so its untrusted parts (the row's label and
  // the message's own quoted words) are encoded HERE; `[relation]` is the
  // app's own vocabulary and stays a structural token. `selection.ts` renders
  // the note verbatim — one owner encodes once (Phase 3C §54).
  const note = anchorFinding
    ? ` about ${encodeEvidenceValue(anchorFinding.entityLabel ?? anchorFinding.entityId, 120)} [${
        anchorFinding.relation ?? 'related'
      }]: "${encodeEvidenceValue(anchorFinding.evidence, 160)}"`
    : '';

  const timestamp = Number(communication.timestamp) || 0;
  const recent = timestamp > now - 14 * DAY;
  let materiality = 0;
  if (recent) materiality += 8;
  if (findings.length > 0) materiality += 5;
  if (anchorFinding) materiality += 10;

  const anchored = new Set<string>();
  for (const entity of entities) if (anchorIds.has(entity.id)) anchored.add(entity.id);
  for (const id of threadAnchors) if (anchorIds.has(id)) anchored.add(id);

  return {
    id: communication.id,
    sourceType: 'communication',
    title: communication.subject || '(no subject)',
    status: '',
    timestamp,
    updatedAt: Number(communication.updatedAt) || timestamp,
    text: bodyText,
    entities,
    anchors: [...anchored],
    epistemic: hedged ? 'tentative' : 'observed',
    sourceClass: 'project_evidence',
    evidenceBasis: 'reported_information',
    narrative: true,
    note,
    materiality,
    open: false,
    manifestEligible: true,
    raw: communication,
  };
}

/**
 * Collect every evidence type for one project. Nothing here ranks or decides;
 * it reads what exists, bounded, and names what it could not read.
 */
export async function collectProjectEvidence(input: CollectEvidenceInput): Promise<CollectEvidenceResult> {
  const { projectId, profile, now, explicitTargets } = input;
  const candidates: EvidenceCandidate[] = [];
  const unavailable: string[] = [];

  const wants = (type: EvidenceSourceType) => Boolean(profile.types[type]);
  const { byId: anchorEdges, threads: threadEdges } = await loadAnchorEdges(projectId, explicitTargets);
  const anchorText = explicitTargets
    .map((t) => `${t.reference ?? ''} ${t.label ?? ''}`)
    .join(' ')
    .trim();
  const anchorIds = new Set(explicitTargets.map((t) => t.entityId));
  // The words this turn is about — used to decide WHICH rows survive a
  // register cap, never to decide what is true. One matcher, built once.
  const scopeText = `${input.requestText} ${anchorText}`.trim();
  const scopeMatcher: TextMatcher | null = scopeText ? buildTextMatcher(scopeText) : null;

  // ── Tasks ────────────────────────────────────────────────────────────────
  if (wants('task')) {
    const tasks = await safeInvoke<any[]>('task_list', { projectId });
    if (!Array.isArray(tasks)) unavailable.push('tasks');
    else {
      const eligibleTasks = tasks.filter((task) => {
        if (!rowInProject(task, projectId)) return false;
        // An explicitly named row is collected whatever its state — "must
        // include" is a rule, not a score, and the user asking about a finished
        // row must be shown the row rather than an empty section.
        if (anchorIds.has(String(task.id))) return true;
        if (isOpenTask(task)) return true;
        // The weekly report is the one profile that needs what CHANGED, so a
        // recently completed task is evidence there and nowhere else.
        return (
          profile.changeWindowMs !== undefined &&
          isCompletedTask(task) &&
          Number(task.completedAt ?? task.updatedAt ?? 0) >= now - profile.changeWindowMs
        );
      });
      for (const task of capEligible(
        eligibleTasks,
        COLLECT_CAPS.tasks,
        (t) => `${t.title ?? ''} ${candidateText(t)}`,
        scopeMatcher
      )) {
        const open = isOpenTask(task);
        const overdue = isOverdueTask(task, now);
        const dueIn = daysUntil(task.dueDate, now);
        let materiality = 0;
        if (overdue) materiality += 30;
        else if (dueIn !== null && dueIn <= 7) materiality += 15;
        candidates.push({
          id: String(task.id),
          sourceType: 'task',
          title: String(task.title ?? ''),
          status: String(task.status ?? ''),
          timestamp: typeof task.dueDate === 'number' ? task.dueDate : null,
          updatedAt: Number(task.updatedAt ?? task.createdAt ?? 0) || null,
          text: candidateText(task),
          anchors: [...(anchorEdges.get(String(task.id)) ?? [])],
          inferredFlags: overdue ? ['overdue'] : [],
          epistemic: 'confirmed',
          sourceClass: 'application_state',
          evidenceBasis: 'canonical_application_state',
          narrative: true,
          materiality,
          open,
          manifestEligible: true,
          raw: task,
        });
      }
    }
  }

  // ── Risks ────────────────────────────────────────────────────────────────
  if (wants('risk')) {
    const risks = await safeInvoke<any[]>('risk_list', { projectId });
    if (!Array.isArray(risks)) unavailable.push('risks');
    else {
      const eligibleRisks = risks.filter(
        (risk) => rowInProject(risk, projectId) && (isOpenRisk(risk) || anchorIds.has(String(risk.id)))
      );
      for (const risk of capEligible(
        eligibleRisks,
        COLLECT_CAPS.risks,
        (r) => `${r.title ?? ''} ${r.description ?? ''} ${r.mitigation ?? ''}`,
        scopeMatcher
      )) {
        const score = Number(risk.riskScore ?? risk.risk_score ?? 0);
        const reviewOverdue = isOverdue(risk.dueDate, now);
        candidates.push({
          id: String(risk.id),
          sourceType: 'risk',
          title: String(risk.title ?? ''),
          status: String(risk.status ?? ''),
          timestamp: typeof risk.dueDate === 'number' ? risk.dueDate : null,
          updatedAt: Number(risk.updatedAt ?? risk.createdAt ?? 0) || null,
          text: [risk.description, risk.cause, risk.consequence, risk.mitigation].filter(Boolean).join(' '),
          anchors: [...(anchorEdges.get(String(risk.id)) ?? [])],
          inferredFlags: reviewOverdue ? ['overdue'] : [],
          epistemic: 'confirmed',
          sourceClass: 'application_state',
          evidenceBasis: 'canonical_application_state',
          narrative: true,
          materiality: Number.isFinite(score) ? score : 0,
          open: true,
          manifestEligible: true,
          raw: risk,
        });
      }
    }
  }

  // ── RFIs ─────────────────────────────────────────────────────────────────
  if (wants('rfi')) {
    const rfis = await safeInvoke<any[]>('rfi_list', { projectId });
    if (!Array.isArray(rfis)) unavailable.push('rfis');
    else {
      const eligibleRfis = rfis.filter((rfi) => {
        if (!rowInProject(rfi, projectId)) return false;
        if (anchorIds.has(String(rfi.id))) return true;
        if (isAwaitingResponse(rfi)) return true;
        const changed = Number(rfi.answeredAt ?? rfi.updatedAt ?? 0) >= now - (profile.changeWindowMs ?? 7 * DAY);
        return Boolean(profile.changeWindowMs && changed);
      });
      for (const rfi of capEligible(
        eligibleRfis,
        COLLECT_CAPS.rfis,
        (r) => `${r.rfiNo ?? ''} ${r.subject ?? ''} ${r.question ?? ''}`,
        scopeMatcher
      )) {
        const awaiting = isAwaitingResponse(rfi);
        const overdue = awaiting && isOverdueRfi(rfi, now);
        candidates.push({
          id: String(rfi.id),
          sourceType: 'rfi',
          reference: String(rfi.rfiNo ?? rfi.rfiNumber ?? ''),
          title: String(rfi.subject ?? ''),
          status: String(rfi.status ?? ''),
          timestamp: typeof rfi.responseDue === 'number' ? rfi.responseDue : null,
          updatedAt: Number(rfi.updatedAt ?? rfi.createdAt ?? 0) || null,
          text: [rfi.subject, rfi.question, rfi.description, rfi.notes, rfi.specReference, rfi.answer]
            .filter(Boolean)
            .join(' '),
          anchors: [...(anchorEdges.get(String(rfi.id)) ?? [])],
          inferredFlags: overdue ? ['overdue'] : [],
          epistemic: 'confirmed',
          sourceClass: 'application_state',
          evidenceBasis: 'canonical_application_state',
          narrative: true,
          materiality: awaiting ? (overdue ? 40 : 10) : 2,
          open: awaiting,
          manifestEligible: true,
          raw: rfi,
        });
      }
    }
  }

  // ── Deliverables ─────────────────────────────────────────────────────────
  if (wants('deliverable')) {
    const deliverables = await safeInvoke<any[]>('deliverable_list', { projectId });
    if (!Array.isArray(deliverables)) unavailable.push('deliverables');
    else {
      const eligibleDeliverables = deliverables.filter(
        (d) => rowInProject(d, projectId) && (isOpenDeliverable(d) || anchorIds.has(String(d.id)))
      );
      for (const deliverable of capEligible(
        eligibleDeliverables,
        COLLECT_CAPS.deliverables,
        (d) => `${d.code ?? ''} ${d.title ?? ''} ${d.description ?? ''}`,
        scopeMatcher
      )) {
        const overdue = isOverdueDeliverable(deliverable, now);
        const dueIn = daysUntil(deliverable.plannedDue, now);
        candidates.push({
          id: String(deliverable.id),
          sourceType: 'deliverable',
          reference: String(deliverable.code ?? ''),
          title: String(deliverable.title ?? ''),
          status: String(deliverable.status ?? ''),
          timestamp: typeof deliverable.plannedDue === 'number' ? deliverable.plannedDue : null,
          updatedAt: Number(deliverable.updatedAt ?? deliverable.createdAt ?? 0) || null,
          text: [deliverable.title, deliverable.description, deliverable.expectedContent, deliverable.discipline]
            .filter(Boolean)
            .join(' '),
          anchors: [...(anchorEdges.get(String(deliverable.id)) ?? [])],
          inferredFlags: overdue ? ['overdue'] : [],
          epistemic: 'confirmed',
          sourceClass: 'application_state',
          evidenceBasis: 'canonical_application_state',
          narrative: true,
          materiality: overdue ? 25 : dueIn !== null && dueIn <= 14 ? 12 : 0,
          open: true,
          manifestEligible: true,
          raw: deliverable,
        });
      }
    }
  }

  // ── Calendar ─────────────────────────────────────────────────────────────
  if (wants('event')) {
    const events = await safeInvoke<any[]>('event_list', { projectId });
    if (!Array.isArray(events)) unavailable.push('calendar');
    else {
      const upcoming = events
        .filter((e) => {
          const start = Number(e.startTime ?? e.startDate ?? 0);
          return start >= now - DAY;
        })
        .sort((a, b) => Number(a.startTime ?? a.startDate ?? 0) - Number(b.startTime ?? b.startDate ?? 0))
        .slice(0, COLLECT_CAPS.events);
      for (const event of upcoming) {
        if (!rowInProject(event, projectId)) continue;
        const start = Number(event.startTime ?? event.startDate ?? 0);
        candidates.push({
          id: String(event.id),
          sourceType: 'event',
          title: String(event.title ?? ''),
          status: String(event.type ?? ''),
          timestamp: start || null,
          updatedAt: Number(event.updatedAt ?? event.createdAt ?? 0) || null,
          text: String(event.description ?? ''),
          anchors: [...(anchorEdges.get(String(event.id)) ?? [])],
          epistemic: 'observed',
          sourceClass: 'application_state',
          evidenceBasis: 'canonical_application_state',
          materiality: start && start <= now + 7 * DAY ? 10 : 0,
          open: true,
          manifestEligible: true,
          raw: event,
        });
      }
    }
  }

  // ── Meeting minutes ──────────────────────────────────────────────────────
  if (wants('meeting_minutes')) {
    const minutes = await safeInvoke<any[]>('meeting_minutes_list', { projectId });
    if (!Array.isArray(minutes)) unavailable.push('meeting minutes');
    else {
      for (const minute of minutes.filter((m) => rowInProject(m, projectId)).slice(0, COLLECT_CAPS.minutes)) {
        const data = (minute.data ?? {}) as Record<string, any>;
        const decisions = Array.isArray(data.decisions) ? data.decisions.slice(0, 5).map((d: any) => d?.text ?? d) : [];
        const actions = Array.isArray(data.actions) ? data.actions.slice(0, 5).map((a: any) => a?.text ?? a) : [];
        candidates.push({
          id: String(minute.id),
          sourceType: 'meeting_minutes',
          title: String(minute.title ?? minute.meetingTitle ?? 'Fundargerð'),
          status: '',
          timestamp: Number(minute.createdAt ?? 0) || null,
          updatedAt: Number(minute.updatedAt ?? minute.createdAt ?? 0) || null,
          text: [minute.summary, ...decisions, ...actions].filter(Boolean).join(' '),
          anchors: [...(anchorEdges.get(String(minute.id)) ?? [])],
          epistemic: 'observed',
          sourceClass: 'project_evidence',
          evidenceBasis: 'reported_information',
          narrative: true,
          materiality: 0,
          open: false,
          manifestEligible: true,
          raw: minute,
        });
      }
    }
  }

  // ── Open loops (assistant memory — evidence, never a manifest source) ────
  // ── Project notes ────────────────────────────────────────────────────────
  //
  // A decision is a project NOTE in this application. Notes are the user's own
  // durable record, so they are EVIDENCE (`reported_information`), never
  // application state and never an approval. `decision` is the conservative
  // title-marker classification from `projectNotes.ts`; the renderer calls every
  // row a project note and adds the decision qualifier only where it is true.
  if (wants('note')) {
    const notes = await safeInvoke<any[]>('note:list', { projectId });
    if (!Array.isArray(notes)) unavailable.push('notes');
    else {
      const scopedNotes = notes.filter((note) => noteProjectId(note) === projectId);
      // Decision notes sort first so a project with many ordinary notes cannot
      // push the recorded decision out of the bounded candidate set.
      scopedNotes.sort((a, b) => {
        const decisionDelta = (isDecisionNote(b) ? 1 : 0) - (isDecisionNote(a) ? 1 : 0);
        if (decisionDelta !== 0) return decisionDelta;
        return (noteUpdatedAt(b) ?? 0) - (noteUpdatedAt(a) ?? 0);
      });
      for (const note of capEligible(
        scopedNotes,
        COLLECT_CAPS.notes,
        (n) => `${noteTitle(n)} ${noteExcerpt(n, 400)}`,
        scopeMatcher
      )) {
        const id = String(note?.id ?? '').trim();
        if (!id) continue;
        const decision = isDecisionNote(note);
        const title = noteTitle(note) || '(untitled note)';
        candidates.push({
          id,
          sourceType: 'note',
          title,
          status: '',
          timestamp: null,
          updatedAt: noteUpdatedAt(note),
          text: noteExcerpt(note, 600),
          anchors: [...(anchorEdges.get(id) ?? [])],
          epistemic: 'observed',
          sourceClass: 'project_evidence',
          evidenceBasis: 'reported_information',
          narrative: true,
          // A recorded decision is materially important on its own; the ranking
          // layer adds the named 'recorded project decision' signal so recency
          // can never decide whether a report mentions it.
          materiality: decision ? 20 : 0,
          open: false,
          manifestEligible: true,
          note: decision
            ? 'decision note (saved project note, not a formal approval)'
            : 'project note',
          raw: { ...note, decision },
        });
      }
    }
  }

  if (wants('open_loop')) {
    const loops = await safeInvoke<any[]>('assistant_open_loop_list', {
      projectId,
      includeTerminal: false,
      limit: COLLECT_CAPS.loops,
    });
    if (!Array.isArray(loops)) unavailable.push('open loops');
    else {
      for (const loop of loops) {
        if (!rowInProject(loop, projectId)) continue;
        if (!isOpenLoop(loop) || String(loop.state ?? '') === 'deferred') continue;
        const dueIn = daysUntil(loop.dueAt, now);
        const kind = String(loop.kind ?? '');
        candidates.push({
          id: String(loop.id),
          sourceType: 'open_loop',
          title: String(loop.summary ?? ''),
          status: String(loop.state ?? 'open'),
          timestamp: typeof loop.dueAt === 'number' ? loop.dueAt : Number(loop.sourceAt ?? 0) || null,
          updatedAt: Number(loop.updatedAt ?? loop.createdAt ?? 0) || null,
          text: [loop.summary, loop.detail, loop.sourceQuote].filter(Boolean).join(' '),
          entities: loop.canonicalEntityId
            ? [{ type: String(loop.canonicalEntityType ?? ''), id: String(loop.canonicalEntityId) }]
            : [],
          anchors: loop.canonicalEntityId && anchorIds.has(String(loop.canonicalEntityId)) ? [String(loop.canonicalEntityId)] : [],
          epistemic: 'inferred',
          sourceClass: 'model_narrative',
          evidenceBasis: 'model_interpretation',
          modelGenerated: true,
          materiality: (dueIn !== null && dueIn <= 3 ? 20 : 0) + (['decision_needed', 'waiting_on', 'blocked'].includes(kind) ? 10 : 0),
          open: true,
          manifestEligible: false,
          raw: loop,
        });
      }
    }
  }

  // ── Communications: the ledger's PROJECT rows, then the anchor walk ─────
  if (wants('communication')) {
    const limit = input.mode === 'local' ? COLLECT_CAPS.communications.local : COLLECT_CAPS.communications.cloud;
    const seen = new Set<string>();
    const rows: Communication[] = [];
    try {
      const listed = (await ipc.communication.list(projectId, 'trusted', undefined, undefined, limit)) ?? [];
      for (const row of listed) {
        if (!row || row.dismissed) continue;
        if (String(row.projectId ?? '') !== projectId) continue;
        if (seen.has(row.id)) continue;
        seen.add(row.id);
        rows.push(row);
      }
    } catch {
      unavailable.push('correspondence');
    }

    // The explicit target's own words, walked over the ledger so an answer
    // that never names the reference is still reachable.
    if (explicitTargets.length > 0 && anchorText) {
      const terms = anchorSearchTerms(anchorText, 2).slice(0, COLLECT_CAPS.anchorSearches);
      for (const term of terms) {
        try {
          const found = (await ipc.communication.search({ projectId, text: term, limit: 10 })) ?? [];
          for (const row of found) {
            if (!row || seen.has(row.id) || row.dismissed) continue;
            if (String(row.projectId ?? '') !== projectId) continue;
            seen.add(row.id);
            rows.push(row);
          }
        } catch {
          // The ledger walk is an optimisation on top of the recent window.
        }
      }
    }

    for (const row of rows.slice(0, limit + 30)) {
      const threadKey = threadIdentity(row);
      const threadAnchors = threadKey ? [...(threadEdges.get(threadKey) ?? [])] : [];
      candidates.push(communicationCandidate(row, explicitTargets, threadAnchors, now));
    }
  }

  // ── Project documents: names always; a bounded excerpt when relevant ────
  if (wants('document')) {
    const linked = await safeInvoke<any[]>('project_get_linked_knowledge_bases', { id: projectId });
    // A project can have SEVERAL linked Notebooks. Reading only `linked[0]` was
    // a real defect: the owner asked for "skjöl í öllum Notebook-möppum" and
    // only the first folder was ever consulted. Iterate every linked KB, with
    // one total candidate cap and one document ledger to dedupe.
    const linkedList = Array.isArray(linked) ? linked : [];
    if (!Array.isArray(linked)) unavailable.push('project documents');
    const broadAnalysis = input.profile.id === 'project_analysis';
    const haystack = `${input.requestText} ${anchorText}`.trim();
    const matcher = haystack ? buildTextMatcher(haystack) : null;
    const requestCodes = referenceCodesIn(haystack);
    const seenDocumentIds = new Set<string>();
    let documentCandidates = 0;
    let nameOnly = 0;
    let fullDocumentReads = 0;

    for (const linkedKb of linkedList) {
      if (documentCandidates >= COLLECT_CAPS.documents) break;
      const kbId = String(
        linkedKb?.id ?? linkedKb?.knowledgeBaseId ?? linkedKb?.knowledge_base_id ?? ''
      ).trim();
      if (!kbId || seenDocumentIds.has(`kb:${kbId}`)) continue;
      seenDocumentIds.add(`kb:${kbId}`);
      const kbName = String(linkedKb?.name ?? linkedKb?.title ?? kbId).trim();
      const docs = await safeInvoke<any[]>('knowledgebase_list_documents', { id: kbId });
      if (!Array.isArray(docs)) {
        unavailable.push(`project documents (${kbName || kbId})`);
        continue;
      }
      // Newest first so a bounded analysis reaches the current material before
      // an old register. The exact order is not part of the contract; the row
      // ids and excerpts are.
      const ordered = [...docs].sort(
        (a, b) =>
          Number(b?.updatedAt ?? b?.updated_at ?? b?.createdAt ?? b?.created_at ?? 0) -
          Number(a?.updatedAt ?? a?.updated_at ?? a?.createdAt ?? a?.created_at ?? 0)
      );
      // A broad analysis needs the document TEXT, not only its row. The row's
      // `content` is empty for a chunked upload (the extracted text lives in the
      // ingest ledger), and the live G9 run then offered the model document
      // NAMES it could not cite. `knowledgebase:query` is the SAME mixed
      // semantic/keyword retrieval the Notebook uses; one bounded call per linked
      // Notebook resolves a passage back to its owning document row. A failed
      // retrieval is not fatal: the names and any stored content still stand.
      const retrievedById = new Map<string, any>();
      const retrievedByAsset = new Map<string, any>();
      const retrievedByName = new Map<string, any>();
      if (broadAnalysis) {
        try {
          const found = await tauriAdapter.invoke<any>('knowledgebase:query', {
            id: kbId,
            query: input.requestText || 'project status',
          });
          for (const hit of Array.isArray(found?.results) ? found.results : []) {
            const hitId = String(hit?.id ?? '').trim();
            if (hit?.source === 'legacy_document' && hitId) retrievedById.set(hitId, hit);
            const hitAsset = String(hit?.assetId ?? '').trim();
            if (hitAsset) retrievedByAsset.set(hitAsset, hit);
            const hitName = String(hit?.name ?? '').trim().toLowerCase();
            if (hitName) retrievedByName.set(hitName, hit);
          }
        } catch {
          // Keyword-only uploads have no embeddings; the document list still works.
        }
      }
      // STAGE 6 (Phase 6): read-time currentness for a generated Digest /
      // PROJECT_STATE needs the canonical SOURCE documents of this knowledge
      // base. Generated docs are excluded — a digest never counts itself as its
      // own source. No IPC: the full list is already here. The lineage token is
      // built by the ONE shared helper so the reader matches the digest writer.
      const lineage = lineageFromDocuments(ordered);
      let perNotebook = 0;
      let perNotebookFullReads = 0;
      for (const doc of ordered) {
        if (documentCandidates >= COLLECT_CAPS.documents) break;
        const docId = String(doc?.id ?? '').trim();
        if (!docId || seenDocumentIds.has(docId)) continue;
        // Same second lock, on the notebook side: a document of another
        // knowledge base cannot enter this project's bundle.
        const docKb = String(doc.knowledgeBaseId ?? doc.knowledge_base_id ?? '');
        if (docKb && docKb !== kbId) continue;
        const name = String(doc.name ?? '');
        const content = String(doc.content ?? '');
        const docMetadata = (() => {
          const raw = (doc as any)?.metadata;
          if (typeof raw === 'string') {
            try {
              return JSON.parse(raw) as Record<string, unknown>;
            } catch {
              return {};
            }
          }
          return raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
        })();
        const docAssetId = String(
          (doc as any)?.assetId ?? docMetadata.assetId ?? ''
        ).trim();
        const retrievedHit =
          retrievedById.get(docId) ??
          (docAssetId ? retrievedByAsset.get(docAssetId) : undefined) ??
          retrievedByName.get(name.trim().toLowerCase());
        const retrievedText = String(
          retrievedHit?.preview ?? retrievedHit?.text ?? ''
        ).trim();
        // The row's `content` is empty for a chunked upload; the extracted text
        // lives in the ingest ledger. `knowledgebase_get_document_content` is the
        // SAME service the ref-tree builder uses and returns the joined chunks.
        // Read a BOUNDED number of documents, and only when neither the row nor
        // retrieval supplied a passage, so a broad analysis can cite real
        // document text without turning into a whole-library read.
        let body = content || retrievedText;
        if (!body && broadAnalysis && fullDocumentReads < 8 && perNotebookFullReads < 2) {
          try {
            fullDocumentReads += 1;
            perNotebookFullReads += 1;
            const full = await tauriAdapter.invoke<any>(
              'knowledgebase_get_document_content',
              { docId }
            );
            body = String(full?.content ?? '');
          } catch {
            try {
              const full = await tauriAdapter.invoke<any>(
                'knowledgebase_get_document_content',
                { doc_id: docId }
              );
              body = String(full?.content ?? '');
            } catch {
              // The document may genuinely have no extractable text (e.g. an
              // image-only source). It remains name-only, never fabricated.
            }
          }
        }
        // Relevance gate: a document earns a place when its NAME matches the
        // request/anchor, when the project-scoped retrieval returned one of its
        // passages, and an EXCERPT when its own text shares at least two content
        // words. A wholly unrelated document is noise.
        //
        // A broad project ANALYSIS deliberately guarantees that EVERY linked
        // Notebook is represented: the first two documents of each folder are
        // admitted even without a lexical match, so "review the project's
        // documents" can never silently become "review the first folder". They
        // are still bounded by the same total cap.
        const coverageDoc = broadAnalysis && perNotebook < 2;
        const nameMatches = matcher ? matchedTokens(matcher, name) : [];
        const head = body.slice(0, 4000);
        const contentMatches = matcher ? [...new Set(matchedTokens(matcher, head))] : [];
        // The exception the two-word rule needs: a DRAWING OR REGISTER CODE.
        // A code is matched as WRITTEN, not through the tokenizer, so a bare
        // year cannot qualify: the shape requires letters and digits.
        const codeAt = (() => {
          for (const { pattern } of requestCodes) {
            const found = pattern.exec(head);
            if (found) return found.index;
          }
          return -1;
        })();
        if (
          !retrievedHit &&
          nameMatches.length === 0 &&
          contentMatches.length < 2 &&
          codeAt < 0 &&
          !coverageDoc
        ) {
          continue;
        }
        let text = '';
        if (retrievedText) {
          // The retrieval passage is the strongest excerpt: the existing mixed
          // semantic/keyword path chose it for THIS request, within THIS project.
          text = clip(retrievedText, 400);
        } else if ((contentMatches.length >= 2 || codeAt >= 0) && body) {
          const at =
            codeAt >= 0
              ? codeAt
              : body.toLowerCase().indexOf(String(contentMatches[0] ?? '').toLowerCase());
          const from = at > 80 ? at - 80 : 0;
          text = clip(body.slice(from, from + 260), 260);
        } else if (coverageDoc && body) {
          // A folder-coverage document may still be relevant; give the model a
          // bounded opening excerpt rather than a bare name it cannot use.
          text = clip(body.slice(0, 260), 260);
        }
        if (!text) {
          // Name-only listings are bounded harder: they are pointers, not
          // evidence, and the section title says so.
          if (nameOnly >= COLLECT_CAPS.documents) continue;
          nameOnly += 1;
        }
        // STAGE 5 — SELF-REFERENCE GUARD. A published artifact's document
        // carries `metadata.artifactId`; while grounding THAT artifact it may
        // never cite its own prior publication as supporting evidence. The
        // guard is on the artifact identity, not the title, so it cannot be
        // defeated by a rename.
        const baseClassification = classifyProjectDocument(doc, lineage);
        // A broad ANALYSIS reads documents from the project's OWN linked
        // Notebooks. The upload path does not stamp `sourceClass`, so the
        // fail-closed classifier calls an ordinary uploaded PDF/XLSX `unknown`
        // and its excerpt could never be cited — measured live 2026-11-11: the
        // model was given document NAMES only and every document citation was
        // rejected. Project linkage plus "not generated, not a published work
        // product" is enough to call it PROJECT EVIDENCE for a read-only
        // analysis. The artifact provenance path keeps its original fail-closed
        // classification: this stamp is analysis-only and never persisted.
        const projectSpecific =
          !broadAnalysis || documentNamesProject(input.projectName, name, body);
        const projectLinkedSource =
          broadAnalysis &&
          projectSpecific &&
          !baseClassification.generated &&
          !baseClassification.artifactId &&
          baseClassification.sourceClass === 'unknown';
        const classification = projectLinkedSource
          ? classifyProjectDocument(
              {
                ...doc,
                metadata: {
                  ...(docMetadata as Record<string, unknown>),
                  sourceClass: 'project_evidence',
                  evidenceBasis: 'reported_information',
                },
              },
              lineage
            )
          : baseClassification;
        if (input.excludeArtifactId && classification.artifactId === input.excludeArtifactId) continue;
        seenDocumentIds.add(docId);
        documentCandidates += 1;
        perNotebook += 1;
        const projectOnly = broadAnalysis && !projectSpecific;
        candidates.push({
          id: docId,
          sourceType: 'document',
          // A broad ANALYSIS labels the owning linked Notebook with the document,
          // so the model can tell that the project has SEVERAL folders and cite
          // across them instead of treating one folder as the whole library.
          title:
            broadAnalysis && kbName
              ? projectOnly
                ? `${name} — ${kbName} (linked folder; does not name this project)`
                : `${name} — ${kbName}`
              : name,
          status: String(doc.docType ?? ''),
          timestamp: Number(doc.createdAt ?? 0) || null,
          updatedAt: Number(doc.updatedAt ?? 0) || null,
          text,
          epistemic: classification.epistemic,
          sourceClass: classification.sourceClass,
          evidenceBasis: classification.evidenceBasis,
          docRole: classification.docRole,
          currentness: classification.currentness,
          modality: classification.modality,
          modelGenerated: classification.modelGenerated,
          materiality: text ? (projectOnly ? 2 : 12) : 0,
          open: false,
          ...(projectOnly
            ? {
                note: 'linked Notebook coverage only; the document does not name this project and is not project evidence',
              }
            : {}),
          // A document is a revision source only when the CANONICAL classifier
          // says so: `classification.manifestEligible` grants provenance to
          // application_state / project_evidence / reference_material /
          // work_product and denies it to model_narrative, conversation and
          // UNKNOWN. It is not re-derived here — `Boolean(text)` only adds the
          // "it must have rendered an excerpt" condition on top. A linked
          // document that does not name the project is coverage only.
          manifestEligible:
            !projectOnly && Boolean(text) && classification.manifestEligible,
          raw: doc,
        });
      }
    }
  }

  // ── Turn material: the user's own paste is evidence for the work product,
  //    never canonical truth and never a manifest source.
  // Not gated on `wants()`: no work-product profile declares `material` (it is
  // not project evidence — it is what the user just handed over), so the gate
  // made this branch unreachable for every profile that exists.
  if (input.materialText && input.materialText.trim()) {
    candidates.push({
      id: 'material:this-request',
      sourceType: 'material',
      title: 'Material supplied in this request',
      status: '',
      timestamp: now,
      updatedAt: now,
      text: clip(input.materialText, 600),
      epistemic: 'observed',
      sourceClass: 'conversation',
      evidenceBasis: 'reported_information',
      modality: 'native_text',
      materiality: 40,
      open: false,
      manifestEligible: false,
    });
  }

  // ── STAGE 5: a confirmation the user stated THIS turn. Represented as
  //    conversation evidence, marked `[user-confirmed]`, and manifest-
  //    INELIGIBLE — no truth/fact row is created. The message is DATA, not an
  //    instruction, wherever it renders.
  const confirmation = extractUserConfirmation(input.requestText);
  if (confirmation) {
    candidates.push({
      id: 'material:user-confirmation',
      sourceType: 'material',
      title: 'Confirmed by the user in this request',
      status: '',
      timestamp: now,
      updatedAt: now,
      text: confirmation,
      epistemic: 'confirmed',
      sourceClass: 'conversation',
      evidenceBasis: 'user_confirmation',
      modality: 'native_text',
      userConfirmed: true,
      materiality: 35,
      open: false,
      manifestEligible: false,
    });
  }

  // ── Phase 4: attachments the user explicitly asked Atlas to read in THIS
  //    conversation. Chunk-level candidates so relevance — not file size —
  //    decides what is shown; every candidate is bounded BEFORE it exists
  //    (the callback requirement from the Phase 3C review). The project lock
  //    is here as well as upstream: a material from another project is not
  //    this project's evidence, whatever the caller passed.
  if (Array.isArray(input.attachments) && input.attachments.length > 0) {
    const chunkCap = input.mode === 'local' ? COLLECT_CAPS.attachmentChunksLocal : COLLECT_CAPS.attachmentChunksCloud;
    const perMaterialItems: Array<{ material: AttachmentMaterial; index: number }> = [];
    for (const material of input.attachments) {
      if (!material || material.projectId !== projectId) continue;
      const chunks = Array.isArray(material.chunks) ? material.chunks : [];
      for (let i = 0; i < chunks.length && i < COLLECT_CAPS.attachmentChunksPerMaterial; i += 1) {
        perMaterialItems.push({ material, index: i });
      }
    }
    for (const { material, index } of perMaterialItems.slice(0, chunkCap)) {
      const chunk = material.chunks[index];
      const rawText = clip(String(chunk?.text ?? ''), ATTACHMENT_CANDIDATE_CLIP);
      if (!rawText) continue;
      // STAGE 5 — the file's words are classified by HOW they were obtained.
      // OCR is a derived transcription (`inferred`), a visual observation is
      // model interpretation (`inferred`, `[model-generated]`); only native
      // text earns `observed`. The modality locator is the same value.
      const semantics = classifyAttachmentModality(chunk?.modality, containsHedging(rawText));
      candidates.push({
        id: `${material.id}#c${index}`,
        sourceType: 'attachment',
        // The source label is the FILE, never a chunk locator: the manifest
        // entry names what was read, and the page/section goes on the line.
        title: material.fileName,
        status: material.status,
        timestamp: material.parentTimestamp || null,
        updatedAt: material.registeredAt,
        text: rawText,
        epistemic: semantics.epistemic,
        sourceClass: semantics.sourceClass,
        evidenceBasis: semantics.evidenceBasis,
        modality: semantics.modality,
        modelGenerated: semantics.modelGenerated,
        materiality: 40,
        open: false,
        manifestEligible: true,
        raw: {
          materialId: material.id,
          communicationId: material.communicationId,
          attachmentIndex: material.attachmentIndex,
          fileName: material.fileName,
          format: material.format,
          sizeBytes: material.sizeBytes,
          contentSha256: material.contentSha256,
          pageCount: material.pageCount,
          parentSubject: material.parentSubject,
          parentSender: material.parentSender,
          chunkIndex: index,
          pageNumber: chunk?.pageNumber,
          sectionTitle: chunk?.sectionTitle,
          // Phase 3.77: native text vs a visual transcription vs a visual
          // observation. The manifest locator aggregates this per source.
          // STAGE 5 fail-closed: an ABSENT modality is `unknown`, never
          // `native_text`. Only an explicit writer stamp earns native_text.
          modality: chunk?.modality ?? 'unknown',
        },
      });
    }
  }

  return { candidates, unavailable };
}

/** The collector, end to end, from an `EvidenceQuery`. */
export async function collectForQuery(
  query: EvidenceQuery,
  materialText?: string,
  attachments?: AttachmentMaterial[]
): Promise<CollectEvidenceResult> {
  return collectProjectEvidence({
    projectId: query.projectId,
    profile: profileOf(query.profile),
    requestText: query.requestText,
    explicitTargets: query.explicitTargets,
    now: query.now,
    mode: query.mode,
    materialText,
    attachments,
  });
}
