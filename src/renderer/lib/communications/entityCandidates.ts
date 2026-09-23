/**
 * Which PROJECT ROWS does this text name?
 *
 * Two consumers, one rule each:
 *
 *  1. **Association** (before a project is known): a reference like `RFI-031`
 *     resolved against real rows ACROSS projects. Two projects holding that
 *     reference produce two entries, which is what makes the isolation guarantee
 *     provable rather than hopeful — the association engine then refuses rather
 *     than picking one.
 *
 *  2. **Analysis** (after a project is trusted): the bounded candidate list handed
 *     to the model. The model may only ever choose an id from this list, because
 *     the list is built from real rows of THIS project. That is the whole
 *     "bounded inference" contract: soft matching by the model, hard identity by
 *     the app.
 *
 * Everything here is deterministic — string comparison against real database
 * values, never a model call. Nothing is guessed, and an empty candidate list is
 * a valid answer that leads to an information-only finding.
 */

import { tauriAdapter } from '../tauriAdapter';
import { normalizeRef, REFERENCE_SOURCES } from '../atlasRuntime/entityPreflight';
import { extractReferences } from '../atlasRuntime/intent';
import { rankEntityCandidates, type RankableEntity } from './candidateRanking';
import type { ProjectRef } from '../projectTextMatch';
import type { EntityType } from './types';

/** A row the analysis is allowed to talk about. */
export interface EntityCandidate {
  id: string;
  entityType: EntityType;
  /** What a person calls it: `RFI-031`, `AF-102`, or the title. */
  label: string;
  status: string;
  /** Planned/required date where the register has one, epoch ms. */
  date?: number | null;
  /** One line of extra context (subject, score, assignee). */
  detail?: string;
}

/** Two projects holding the same reference — both are returned, neither is chosen. */
export interface ReferenceProjectMatch {
  reference: string;
  projectId: string;
  projectName: string;
}

/**
 * How many of each type the model may be shown. `MAX_LISTED = 25` is the
 * established bound in this codebase: a truncated list invites a fabricated id,
 * so the cap is generous AND the prompt says the list is the whole list.
 */
export const MAX_CANDIDATES_PER_TYPE = 25;

/** At most this many references are resolved per communication. */
const MAX_REFERENCE_LOOKUPS = 4;

async function listRows(channel: string, projectId?: string): Promise<any[]> {
  try {
    return (await tauriAdapter.invoke<any[]>(channel, projectId ? { projectId } : {})) || [];
  } catch {
    return [];
  }
}

/**
 * Resolve the references a message names against REAL rows, across every project.
 *
 * Bounded two ways: only prefixes with a known register are looked up, and at most
 * `MAX_REFERENCE_LOOKUPS` distinct registers are listed. A message naming six
 * registers is not a message this feature should be reasoning about anyway.
 */
export async function resolveReferencesToProjects(
  text: string,
  projects: ProjectRef[],
): Promise<ReferenceProjectMatch[]> {
  const refs = extractReferences(String(text ?? ''));
  if (refs.length === 0 || projects.length === 0) return [];

  const nameOf = new Map(projects.map((p) => [p.id, p.name]));
  const out: ReferenceProjectMatch[] = [];
  const listed = new Set<string>();

  for (const ref of refs) {
    if (listed.size >= MAX_REFERENCE_LOOKUPS) break;
    const prefix = ref.split('-')[0]?.toUpperCase() ?? '';
    const source = REFERENCE_SOURCES.find((s) => s.prefixes.includes(prefix));
    // A reference whose register has no reference prefix in the product (risk,
    // submittal titles) is not resolvable this way — and must not be guessed.
    if (!source || source.prefixes.length === 0) continue;
    if (listed.has(source.register)) continue;
    listed.add(source.register);

    const rows = await listRows(source.channel);
    for (const row of rows) {
      if (typeof row?.id !== 'string' || !row.id) continue;
      // Both sides through the SAME comparison — see `squash`.
      if (normalizeRef(source.refOf(row)) !== normalizeRef(ref)) continue;
      const projectId = String(row.projectId ?? row.project_id ?? '');
      if (!projectId || !nameOf.has(projectId)) continue;
      out.push({ reference: ref, projectId, projectName: nameOf.get(projectId) ?? '' });
    }
  }

  // One row per (reference, project): a register can hold the same reference once.
  const seen = new Set<string>();
  return out.filter((m) => {
    const key = `${m.reference}|${m.projectId}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * The candidate rows of ONE project that this text plausibly names.
 *
 * Reference matches come first and are exact; title containment only ever
 * SUPPLEMENTS them, because a title is a weaker identifier than a number. The
 * model sees the result and may choose nothing at all.
 */
/**
 * Every row of ONE project that could plausibly be what a message is about.
 *
 * Reference matches are still exact and still rank highest (the ranker's
 * `exactIdentifier` signal), but they are no longer the ONLY way in: a row whose
 * own question/description shares distinctive wording with the message is now
 * reachable, which is the whole point. See `candidateRanking.ts` for the rule
 * and the reasoning.
 *
 * The result is a SHORTLIST (a handful), not a register dump: showing the model
 * every open task would be the "dump everything into the prompt" failure this
 * release explicitly forbids, and would drown the one row that matters.
 *
 * `threadLinkedIds` are ids the conversation's own thread memory already
 * connects to this project — a strong prior that still has to be validated
 * against the message's evidence before anything is proposed.
 */
export async function collectEntityCandidates(
  projectId: string,
  text: string,
  options: { threadLinkedIds?: string[] } = {},
): Promise<EntityCandidate[]> {
  const [rfis, deliverables, tasks, risks] = await Promise.all([
    listRows('rfi:list', projectId),
    listRows('deliverable_list', projectId),
    listRows('task:list', projectId),
    listRows('risk:list', projectId),
  ]);

  // ── Build the pool. Everything is a real row of THIS project; the ranker
  //    decides which few are worth showing. `searchText` is where the semantics
  //    live — an RFI's question, a task's description — so it is assembled here
  //    rather than in the ranker, which stays generic.
  const pool: RankableEntity[] = [];

  for (const r of rfis) {
    // The label is what the REGISTER shows the user (`RFI-031`), never the
    // comparison form. `normalizeRef` strips the leading zero for matching, and
    // showing the model `RFI-31` while the register says `RFI-031` invites a
    // confirmation that does not match what the PM sees on screen. Identity
    // matching is unaffected: `squash` folds both spellings to `rfi31`.
    const ref = String(r.rfiNo ?? r.rfiNumber ?? '').trim();
    const subject = String(r.subject ?? '');
    const label = ref || subject;
    if (!label) continue;
    pool.push({
      id: String(r.id),
      entityType: 'rfi',
      label,
      status: String(r.status ?? ''),
      date: typeof r.responseDue === 'number' ? r.responseDue : null,
      // The subject is what a person calls it; the question/description is what
      // it is ABOUT — that second half is what makes the lift-pit email findable.
      detail: ref && subject ? subject : '',
      searchText: [subject, r.question, r.description, r.notes, r.specReference]
        .filter(Boolean)
        .join(' '),
    });
  }

  for (const d of deliverables) {
    const code = String(d.code ?? '');
    const title = String(d.title ?? '');
    const label = code || title;
    if (!label) continue;
    pool.push({
      id: String(d.id),
      entityType: 'deliverable',
      label,
      status: String(d.status ?? ''),
      date: typeof d.plannedDue === 'number' ? d.plannedDue : null,
      detail: code && title ? title : '',
      searchText: [title, d.description, d.expectedContent, d.notes, d.discipline]
        .filter(Boolean)
        .join(' '),
    });
  }

  for (const t of tasks) {
    const title = String(t.title ?? '');
    if (!title) continue;
    pool.push({
      id: String(t.id),
      entityType: 'task',
      label: title,
      status: String(t.status ?? ''),
      date: typeof t.dueDate === 'number' ? t.dueDate : null,
      detail: t.assignee ? `assignee: ${t.assignee}` : '',
      // The title is the LABEL, so it is not repeated here — counting one shared
      // word twice would inflate every title match and make the floor meaningless.
      searchText: [t.description, t.notes, t.phase, t.tags ? String(t.tags) : '']
        .filter(Boolean)
        .join(' '),
    });
  }

  for (const r of risks) {
    const title = String(r.title ?? '');
    if (!title) continue;
    pool.push({
      id: String(r.id),
      entityType: 'risk',
      label: title,
      status: String(r.status ?? ''),
      detail: typeof r.riskScore === 'number' ? `score ${r.riskScore}` : '',
      // Title is the label — see the task note above.
      searchText: [r.description, r.cause, r.consequence, r.mitigation, r.category]
        .filter(Boolean)
        .join(' '),
    });
  }

  // The thread prior is applied to the pool BEFORE ranking so a linked row only
  // has to clear a much lower bar — it is a candidate because the conversation
  // already established it, not because the wording happens to overlap.
  const threadLinked = new Set(options.threadLinkedIds ?? []);
  const ranked = rankEntityCandidates(
    threadLinked.size > 0
      ? pool.map((e) => (threadLinked.has(e.id) ? { ...e, threadLinked: true } : e))
      : pool,
    text,
  );

  return ranked.map((r) => ({
    id: r.id,
    entityType: r.entityType,
    label: r.label,
    status: r.status,
    date: r.date ?? null,
    // Why it was offered, appended to the human context. The model sees the
    // REASON as well as the row, which is what lets it judge the relationship
    // rather than being handed an unexplained id.
    detail: [r.detail, r.matchedOn ? `matched: ${r.matchedOn}` : ''].filter(Boolean).join(' · '),
  }));
}

