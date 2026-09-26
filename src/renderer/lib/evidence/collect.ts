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
import { THREAD_LINK_TYPE, THREAD_ENTITY_RELATION, threadIdentity } from '../communications/threadEntityMemory';
import { isOpenTask, isCompletedTask, isOverdueTask } from '../taskStatus';
import { isOpenRisk } from '../riskStatus';
import { isAwaitingResponse, isOverdueRfi } from '../rfiStatus';
import { isOpenDeliverable, isOverdueDeliverable } from '../registerStatus';
import { isOpenLoop } from '../assistant/openLoops';
import { profileOf } from './profiles';
import type {
  EvidenceCandidate,
  EvidenceProfile,
  EvidenceQuery,
  EvidenceSourceType,
  EvidenceTarget,
} from './types';

export interface CollectEvidenceInput {
  projectId: string;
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
  anchorSearches: 3,
  loops: 24,
  documents: 40,
} as const;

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
  const renderedText = [anchorFinding?.evidence, analysis?.summary, excerpt].filter(Boolean).join(' ');
  const hedged =
    (anchorFinding ? anchorFinding.certainty !== 'confirmed' : false) ||
    findings.some((f) => f.certainty === 'likely' || f.certainty === 'watch' || f.certainty === 'uncertain') ||
    containsHedging(renderedText);

  // What the model reads: when a message hedges, the VERBATIM hedged sentence is
  // what must survive — a summary normalises "við stefnum á" into "stefnir á",
  // which is the same fact with the uncertainty quietly laundered out. For a
  // plain message the validated summary is the compact, correct representation.
  const hedgeQuote = hedged ? findings.find((f) => f.evidence && containsHedging(f.evidence))?.evidence : '';
  const bodyText = clip(hedgeQuote || analysis?.summary || excerpt, 300);

  const note = anchorFinding
    ? ` about ${anchorFinding.entityLabel ?? anchorFinding.entityId} [${anchorFinding.relation ?? 'related'}]: "${clip(
        anchorFinding.evidence,
        160
      )}"`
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

  // ── Tasks ────────────────────────────────────────────────────────────────
  if (wants('task')) {
    const tasks = await safeInvoke<any[]>('task_list', { projectId });
    if (!Array.isArray(tasks)) unavailable.push('tasks');
    else {
      for (const task of tasks.slice(0, COLLECT_CAPS.tasks)) {
        if (!rowInProject(task, projectId)) continue;
        const open = isOpenTask(task);
        // An explicitly named row is collected whatever its state — "must
        // include" is a rule, not a score, and the user asking about a finished
        // row must be shown the row rather than an empty section.
        const named = anchorIds.has(String(task.id));
        // The weekly report is the one profile that needs what CHANGED, so a
        // recently completed task is evidence there and nowhere else.
        const recentlyCompleted =
          profile.changeWindowMs !== undefined &&
          isCompletedTask(task) &&
          Number(task.completedAt ?? task.updatedAt ?? 0) >= now - profile.changeWindowMs;
        if (!open && !recentlyCompleted && !named) continue;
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
      for (const risk of risks.slice(0, COLLECT_CAPS.risks)) {
        if (!rowInProject(risk, projectId)) continue;
        if (!isOpenRisk(risk) && !anchorIds.has(String(risk.id))) continue;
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
      for (const rfi of rfis.slice(0, COLLECT_CAPS.rfis)) {
        if (!rowInProject(rfi, projectId)) continue;
        const awaiting = isAwaitingResponse(rfi);
        const named = anchorIds.has(String(rfi.id));
        const changed = Number(rfi.answeredAt ?? rfi.updatedAt ?? 0) >= now - (profile.changeWindowMs ?? 7 * DAY);
        if (!awaiting && !(profile.changeWindowMs && changed) && !named) continue;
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
      for (const deliverable of deliverables.slice(0, COLLECT_CAPS.deliverables)) {
        if (!rowInProject(deliverable, projectId)) continue;
        if (!isOpenDeliverable(deliverable) && !anchorIds.has(String(deliverable.id))) continue;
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
      for (const minute of minutes.slice(0, COLLECT_CAPS.minutes)) {
        if (!rowInProject(minute, projectId)) continue;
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
          materiality: 0,
          open: false,
          manifestEligible: true,
          raw: minute,
        });
      }
    }
  }

  // ── Open loops (assistant memory — evidence, never a manifest source) ────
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
          epistemic: 'observed',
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
    const kbId =
      Array.isArray(linked) && linked.length
        ? linked[0].id ?? linked[0].knowledgeBaseId ?? linked[0].knowledge_base_id
        : null;
    if (kbId) {
      const docs = await safeInvoke<any[]>('knowledgebase_list_documents', { id: kbId });
      if (!Array.isArray(docs)) unavailable.push('project documents');
      else {
        const haystack = `${input.requestText} ${anchorText}`.trim();
        const matcher = haystack ? buildTextMatcher(haystack) : null;
        let nameOnly = 0;
        for (const doc of docs.slice(0, COLLECT_CAPS.documents)) {
          // Same second lock, on the notebook side: a document of another
          // knowledge base cannot enter this project's bundle.
          const docKb = String(doc.knowledgeBaseId ?? doc.knowledge_base_id ?? '');
          if (docKb && docKb !== kbId) continue;
          const name = String(doc.name ?? '');
          const content = String(doc.content ?? '');
          // Relevance gate: a document earns a place when its NAME matches the
          // request/anchor, and an EXCERPT only when its own text shares at
          // least two content words. A wholly unrelated document is noise —
          // an old drawing register must not spend the budget of a live plan.
          const nameMatches = matcher ? matchedTokens(matcher, name) : [];
          const contentMatches = matcher ? [...new Set(matchedTokens(matcher, content.slice(0, 4000)))] : [];
          if (nameMatches.length === 0 && contentMatches.length < 2) continue;
          let text = '';
          if (contentMatches.length >= 2 && content) {
            const at = content.toLowerCase().indexOf(String(contentMatches[0]).toLowerCase());
            const from = at > 80 ? at - 80 : 0;
            text = clip(content.slice(from, from + 260), 260);
          }
          if (!text) {
            // Name-only listings are bounded harder: they are pointers, not
            // evidence, and the section title says so.
            if (nameOnly >= 6) continue;
            nameOnly += 1;
          }
          candidates.push({
            id: String(doc.id),
            sourceType: 'document',
            title: name,
            status: String(doc.docType ?? ''),
            timestamp: Number(doc.createdAt ?? 0) || null,
            updatedAt: Number(doc.updatedAt ?? 0) || null,
            text,
            epistemic: 'observed',
            materiality: text ? 12 : 0,
            open: false,
            manifestEligible: Boolean(text),
            raw: doc,
          });
        }
      }
    }
  }

  // ── Turn material: the user's own paste is evidence for the work product,
  //    never canonical truth and never a manifest source.
  if (input.materialText && input.materialText.trim() && wants('material')) {
    candidates.push({
      id: 'material:this-request',
      sourceType: 'material',
      title: 'Material supplied in this request',
      status: '',
      timestamp: now,
      updatedAt: now,
      text: clip(input.materialText, 600),
      epistemic: 'observed',
      materiality: 40,
      open: false,
      manifestEligible: false,
    });
  }

  return { candidates, unavailable };
}

/** The collector, end to end, from an `EvidenceQuery`. */
export async function collectForQuery(
  query: EvidenceQuery,
  materialText?: string
): Promise<CollectEvidenceResult> {
  return collectProjectEvidence({
    projectId: query.projectId,
    profile: profileOf(query.profile),
    requestText: query.requestText,
    explicitTargets: query.explicitTargets,
    now: query.now,
    mode: query.mode,
    materialText,
  });
}
