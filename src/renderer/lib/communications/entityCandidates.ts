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

/** A title has to be this long before its appearance means anything (F-29). */
const MIN_LABEL_CHARS = 8;

/**
 * Collapse separators so `RFI-031`, `RFI 031` and `rfi031` are one comparison, and
 * drop leading zeros inside numbers so `RFI-031` and `RFI-31` are the same
 * reference.
 *
 * Both halves are load-bearing and both were missing at first: the register's own
 * normaliser strips leading zeros (`normalizeRef('RFI-031')` → `RFI-31`) while the
 * extractor PADS them (`RFI-4` → `RFI-004`), so comparing a padded reference to a
 * stripped one matched nothing — and a reference that matches nothing silently
 * turns "this email is about project A" into "no signal", which is exactly the
 * kind of absence that looks like it works.
 */
function squash(value: string): string {
  return String(value ?? '')
    .toLowerCase()
    .replace(/[\s\-_./]+/g, '')
    .replace(/\d+/g, (digits) => String(Number(digits)));
}

function hasLabel(haystack: string, label: string): boolean {
  if (String(label ?? '').trim().length < MIN_LABEL_CHARS) return false;
  const norm = squash(label);
  // A label that collapses to digits alone ("2024") is not an identifier.
  if (norm.length < 3) return false;
  return haystack.includes(norm);
}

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
export async function collectEntityCandidates(
  projectId: string,
  text: string,
): Promise<EntityCandidate[]> {
  const haystack = squash(text);
  const out: EntityCandidate[] = [];

  const [rfis, deliverables, tasks, risks] = await Promise.all([
    listRows('rfi:list', projectId),
    listRows('deliverable_list', projectId),
    listRows('task:list', projectId),
    listRows('risk:list', projectId),
  ]);

  // ── RFI: reference-first, subject-second ─────────────────────────────────
  for (const r of rfis) {
    if (out.filter((c) => c.entityType === 'rfi').length >= MAX_CANDIDATES_PER_TYPE) break;
    const ref = normalizeRef(String(r.rfiNo ?? r.rfiNumber ?? ''));
    const byRef = ref && haystack.includes(squash(ref));
    const subject = String(r.subject ?? '');
    if (!byRef && !hasLabel(haystack, subject)) continue;
    out.push({
      id: String(r.id),
      entityType: 'rfi',
      label: ref || subject,
      status: String(r.status ?? ''),
      date: typeof r.responseDue === 'number' ? r.responseDue : null,
      detail: byRef ? subject : '',
    });
  }

  // ── Deliverable: code-first, title-second ────────────────────────────────
  for (const d of deliverables) {
    if (out.filter((c) => c.entityType === 'deliverable').length >= MAX_CANDIDATES_PER_TYPE) break;
    const code = String(d.code ?? '');
    const byCode = code && haystack.includes(squash(code));
    const title = String(d.title ?? '');
    if (!byCode && !hasLabel(haystack, title)) continue;
    out.push({
      id: String(d.id),
      entityType: 'deliverable',
      label: code || title,
      status: String(d.status ?? ''),
      date: typeof d.plannedDue === 'number' ? d.plannedDue : null,
      detail: code && title ? title : '',
    });
  }

  // ── Task: title only (a task has no reference number) ────────────────────
  for (const t of tasks) {
    if (out.filter((c) => c.entityType === 'task').length >= MAX_CANDIDATES_PER_TYPE) break;
    const title = String(t.title ?? '');
    if (!hasLabel(haystack, title)) continue;
    out.push({
      id: String(t.id),
      entityType: 'task',
      label: title,
      status: String(t.status ?? ''),
      date: typeof t.dueDate === 'number' ? t.dueDate : null,
      detail: t.assignee ? `assignee: ${t.assignee}` : '',
    });
  }

  // ── Risk: title only ─────────────────────────────────────────────────────
  for (const r of risks) {
    if (out.filter((c) => c.entityType === 'risk').length >= MAX_CANDIDATES_PER_TYPE) break;
    const title = String(r.title ?? '');
    if (!hasLabel(haystack, title)) continue;
    out.push({
      id: String(r.id),
      entityType: 'risk',
      label: title,
      status: String(r.status ?? ''),
      detail: typeof r.riskScore === 'number' ? `score ${r.riskScore}` : '',
    });
  }

  return out;
}
