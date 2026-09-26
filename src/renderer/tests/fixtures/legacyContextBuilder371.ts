/**
 * The project knowledge an artifact is built FROM — retrieved per PURPOSE and
 * put in front of the model BEFORE it writes.
 *
 * "Build me an execution plan" must reach the model with the project's real
 * scope, risks, open RFIs, deliverables and decisions in front of it. What that
 * means differs by artifact type: a risk review needs the register and the
 * schedule, a meeting agenda needs the last minutes and who owes what, a weekly
 * report needs what changed in the last seven days.
 *
 * 3.69.0 built this bundle only inside `create_artifact` — AFTER the model had
 * already written the document — and stored the bundle's row ids as the
 * revision's source manifest. The model never saw the bundle, and the published
 * document's "Built from N project records" note counted rows nobody had read.
 * Now `agentController` builds it before inference, injects `text` into the
 * prompt, and hands exactly `manifest` to the executor.
 *
 * Rules, each one learned elsewhere in this codebase:
 *
 *   • **Bounded, always.** Every section has a row cap and the bundle a
 *     character budget the caller sets (cloud affords far more than local).
 *   • **Relevant first.** Rows are ordered by how much of the request they
 *     share (subject AND the row's own text — an RFI's question is where "lift
 *     pit" lives), so the rows the user is talking about survive the cap even
 *     when the message never quotes their reference number.
 *   • **Actionable rows carry their id** (`[id:…]`): an artifact that links an
 *     entity needs the canonical id to link to.
 *   • **The manifest is evidence, not decoration.** Only rows in sections that
 *     were actually INCLUDED are listed — a section cut for budget is not a
 *     source.
 *   • **Status comes from the shared predicates**, never a hand-rolled terminal
 *     set (`taskStatus`, `riskStatus`, `rfiStatus`, `registerStatus`).
 *
 * Every read tolerates failure: a register that cannot be read is named in the
 * bundle as unavailable, never a thrown error that loses the whole artifact.
 */

import { tauriAdapter } from '../../lib/tauriAdapter';
import type { SourceManifestEntry } from '../../lib/artifacts/service';
import { isOpenTask, isCompletedTask } from '../../lib/taskStatus';
import { isOpenRisk } from '../../lib/riskStatus';
import { isAwaitingResponse } from '../../lib/rfiStatus';
import { isOpenDeliverable } from '../../lib/registerStatus';
import { contentTokens, stemToken } from '../../lib/communications/candidateRanking';

export interface ArtifactContextSection {
  title: string;
  lines: string[];
  /** Canonical rows this section drew from, with their register and label. */
  sources: Array<{ sourceType: string; sourceId: string; label?: string }>;
  /** True when the section was capped. */
  truncated?: boolean;
}

export interface ArtifactContextBundle {
  /** The text handed to the model. */
  text: string;
  /** What to store on the revision — only rows the text actually contains. */
  manifest: SourceManifestEntry[];
  sections: ArtifactContextSection[];
  /** Whole sections that could not be read, named honestly. */
  unavailable: string[];
}

export interface ArtifactContextInput {
  projectId: string;
  artifactType: string;
  userRequest?: string;
  /** Present when editing: what the document already says. */
  existingBlocks?: Array<{ id: string; type: string }>;
  /** What a caller explicitly pointed at (e.g. open RFIs the user named). */
  referencedEntities?: Array<{ entityType: string; entityId: string }>;
  /** Character budget for `text`. Defaults to the cloud budget. */
  maxChars?: number;
}

/** Hard caps. */
const SECTION_ROW_CAP = 40;
export const CLOUD_CONTEXT_CHARS = 9000;
export const LOCAL_CONTEXT_CHARS = 1500;

function label(value: unknown, fallback = ''): string {
  const text = String(value ?? '').trim();
  return text || fallback;
}

function clip(value: unknown, max: number): string {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function dateOf(value: unknown): string {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    // ISO day for the MODEL — a machine-readable date it can quote and compare.
    const d = new Date(value);
    if (!Number.isNaN(d.getTime())) return d.toISOString().slice(0, 10);
    return '';
  }
  if (typeof value === 'string' && value.trim()) return value.trim().slice(0, 32);
  return '';
}

async function safeInvoke<T>(command: string, args: Record<string, unknown>): Promise<T | null> {
  try {
    return await tauriAdapter.invoke<T>(command, args);
  } catch {
    return null;
  }
}

/**
 * How much of the request a row shares — stems, so "seinkað" meets "Seinkun".
 * Deterministic; ties keep the register's own order.
 */
function relevanceScorer(request: string): (rowText: string) => number {
  const wanted = new Set(contentTokens(request).map(stemToken));
  if (wanted.size === 0) return () => 0;
  return (rowText: string) => {
    let score = 0;
    for (const token of new Set(contentTokens(rowText).map(stemToken))) if (wanted.has(token)) score++;
    return score;
  };
}

function byRelevance<T>(rows: T[], textOf: (row: T) => string, score: (text: string) => number): T[] {
  return rows
    .map((row, index) => ({ row, index, s: score(textOf(row)) }))
    .sort((a, b) => b.s - a.s || a.index - b.index)
    .map((x) => x.row);
}

export async function buildArtifactContext(input: ArtifactContextInput): Promise<ArtifactContextBundle> {
  const sections: ArtifactContextSection[] = [];
  const unavailable: string[] = [];
  const budget = Math.max(600, input.maxChars ?? CLOUD_CONTEXT_CHARS);
  const score = relevanceScorer(input.userRequest ?? '');

  const wantsAny = (names: string[]) => names.includes(input.artifactType);

  // ── Project basics + profile: always ────────────────────────────────────
  const project = await safeInvoke<any>('project_get', { id: input.projectId });
  if (project) {
    const profile = project?.metadata?.profile ?? {};
    const lines = [
      `Project: ${label(project.name)} (status ${label(project.status, 'unknown')}${project.projectNr ? `, nr ${project.projectNr}` : ''}) [id:${project.id}]`,
    ];
    if (project.description) lines.push(`Description: ${clip(project.description, 600)}`);
    for (const [key, value] of Object.entries(profile)) {
      if (value && typeof value === 'string') lines.push(`${key}: ${clip(value, 300)}`);
    }
    sections.push({
      title: 'Project',
      lines,
      sources: [{ sourceType: 'project', sourceId: project.id, label: label(project.name) }],
    });
  } else {
    unavailable.push('project');
  }

  // ── Registers: chosen by PURPOSE ────────────────────────────────────────
  const wantTasks = wantsAny([
    'execution_plan', 'weekly_report', 'checklist', 'meeting_agenda', 'meeting_minutes',
    'risk_review', 'project_brief', 'freeform_professional',
  ]);
  const wantRisks = wantsAny([
    'execution_plan', 'risk_review', 'weekly_report', 'project_brief', 'meeting_agenda', 'freeform_professional',
  ]);
  const wantRfis = wantsAny([
    'execution_plan', 'rfi_review', 'weekly_report', 'meeting_agenda', 'risk_review', 'freeform_professional',
  ]);
  const wantDeliverables = wantsAny([
    'execution_plan', 'weekly_report', 'project_brief', 'meeting_agenda', 'freeform_professional',
  ]);

  const tasks = wantTasks || wantsAny(['weekly_report', 'project_brief', 'decision_summary'])
    ? await safeInvoke<any[]>('task_list', { projectId: input.projectId })
    : null;

  if (wantTasks) {
    if (Array.isArray(tasks)) {
      const open = byRelevance(
        tasks.filter((t) => isOpenTask(t)),
        (t) => `${t.title ?? ''} ${t.description ?? ''}`,
        score
      );
      const rows = open.slice(0, SECTION_ROW_CAP);
      sections.push({
        title: 'Open tasks',
        lines: rows.map(
          (t) =>
            `- ${label(t.title, '(untitled)')} [${label(t.status, 'todo')}]${t.dueDate ? ` due ${dateOf(t.dueDate)}` : ''}${t.assignee ? ` — ${label(t.assignee)}` : ''} [id:${t.id}]`
        ),
        sources: rows.map((t) => ({ sourceType: 'task', sourceId: t.id, label: label(t.title) })),
        truncated: open.length > rows.length,
      });
    } else {
      unavailable.push('tasks');
    }
  }

  if (wantRisks) {
    const risks = await safeInvoke<any[]>('risk_list', { projectId: input.projectId });
    if (Array.isArray(risks)) {
      const open = risks
        .filter((r) => isOpenRisk(r))
        .slice()
        .sort((a, b) => Number(b.riskScore ?? b.risk_score ?? 0) - Number(a.riskScore ?? a.risk_score ?? 0));
      const ranked = byRelevance(open, (r) => `${r.title ?? ''} ${r.description ?? ''} ${r.mitigation ?? ''}`, score);
      const rows = ranked.slice(0, Math.min(SECTION_ROW_CAP, 20));
      sections.push({
        title: 'Open risks',
        lines: rows.map(
          (r) =>
            `- [score ${Number(r.riskScore ?? r.risk_score ?? 0)}] ${label(r.title, '(untitled)')} [${label(r.status)}]` +
            `${r.owner ? ` — owner ${label(r.owner)}` : ''}${r.dueDate ? ` review ${dateOf(r.dueDate)}` : ''}` +
            `${r.mitigation ? ` — mitigation: ${clip(r.mitigation, 120)}` : ''} [id:${r.id}]`
        ),
        sources: rows.map((r) => ({ sourceType: 'risk', sourceId: r.id, label: label(r.title) })),
        truncated: open.length > rows.length,
      });
    } else {
      unavailable.push('risks');
    }
  }

  if (wantRfis) {
    const rfis = await safeInvoke<any[]>('rfi_list', { projectId: input.projectId });
    if (Array.isArray(rfis)) {
      const awaiting = byRelevance(
        rfis.filter((r) => isAwaitingResponse(r)),
        (r) => `${r.rfiNo ?? ''} ${r.subject ?? ''} ${r.question ?? ''}`,
        score
      );
      const rows = awaiting.slice(0, Math.min(SECTION_ROW_CAP, 25));
      sections.push({
        title: 'RFIs awaiting a response',
        lines: rows.map(
          (r) =>
            `- ${label(r.rfiNo, 'RFI')} — ${label(r.subject, '(no subject)')} [${label(r.status)}]` +
            `${r.responseDue ? ` response due ${dateOf(r.responseDue)}` : ''}` +
            // The question is what connects an email that never says "RFI-031"
            // to the RFI it answers — the semantic half of grounding.
            `${r.question ? ` — asks: ${clip(r.question, 160)}` : ''} [id:${r.id}]`
        ),
        sources: rows.map((r) => ({
          sourceType: 'rfi',
          sourceId: r.id,
          label: [label(r.rfiNo), label(r.subject)].filter(Boolean).join(' — '),
        })),
        truncated: awaiting.length > rows.length,
      });
    } else {
      unavailable.push('rfis');
    }
  }

  if (wantDeliverables) {
    const deliverables = await safeInvoke<any[]>('deliverable_list', { projectId: input.projectId });
    if (Array.isArray(deliverables)) {
      const open = byRelevance(
        deliverables.filter((d) => isOpenDeliverable(d)),
        (d) => `${d.code ?? ''} ${d.title ?? ''} ${d.description ?? ''}`,
        score
      );
      const rows = open.slice(0, Math.min(SECTION_ROW_CAP, 15));
      sections.push({
        title: 'Deliverables not yet issued',
        lines: rows.map(
          (d) =>
            // A deliverable's deadline is `plannedDue` — 3.69.0 read `dueDate`,
            // which the row does not have, so no deliverable ever showed one.
            `- ${label(d.code, 'AF')} — ${label(d.title, '(untitled)')} [${label(d.status)}]${d.plannedDue ? ` due ${dateOf(d.plannedDue)}` : ''} [id:${d.id}]`
        ),
        sources: rows.map((d) => ({
          sourceType: 'deliverable',
          sourceId: d.id,
          label: [label(d.code), label(d.title)].filter(Boolean).join(' — '),
        })),
        truncated: open.length > rows.length,
      });
    } else {
      unavailable.push('deliverables');
    }
  }

  // ── Calendar: what is imminent ──────────────────────────────────────────
  if (wantsAny(['execution_plan', 'meeting_agenda', 'weekly_report', 'project_brief', 'freeform_professional'])) {
    const events = await safeInvoke<any[]>('event_list', { projectId: input.projectId });
    if (Array.isArray(events)) {
      const now = Date.now();
      const upcoming = events
        .filter((e) => {
          const start = typeof e.startTime === 'number' ? e.startTime : typeof e.startDate === 'number' ? e.startDate : 0;
          return start >= now - 86_400_000;
        })
        .sort((a, b) => Number(a.startTime ?? a.startDate ?? 0) - Number(b.startTime ?? b.startDate ?? 0))
        .slice(0, 10);
      if (upcoming.length) {
        sections.push({
          title: 'Upcoming calendar items',
          lines: upcoming.map(
            (e) => `- ${dateOf(e.startTime ?? e.startDate)} ${label(e.title, '(untitled)')} [id:${e.id}]`
          ),
          sources: upcoming.map((e) => ({ sourceType: 'event', sourceId: e.id, label: label(e.title) })),
        });
      }
    }
  }

  // ── Meetings / minutes: the record of what was decided ──────────────────
  if (wantsAny(['meeting_agenda', 'meeting_minutes', 'decision_summary', 'execution_plan', 'freeform_professional'])) {
    const minutes = await safeInvoke<any[]>('meeting_minutes_list', { projectId: input.projectId });
    if (Array.isArray(minutes) && minutes.length) {
      const rows = minutes.slice(0, 5);
      sections.push({
        title: 'Recent meeting minutes',
        lines: rows.map((m) => {
          const data = m?.data ?? {};
          const decisions = Array.isArray(data.decisions) ? data.decisions.slice(0, 5) : [];
          const actions = Array.isArray(data.actions) ? data.actions.slice(0, 5) : [];
          return (
            `- ${label(m.meetingDate || dateOf(m.createdAt), '')} ${label(m.title ?? m.meetingTitle, 'Fundargerð')}` +
            (decisions.length ? ` — decisions: ${decisions.map((d: any) => clip(d?.text ?? d, 140)).join('; ')}` : '') +
            (actions.length ? ` — actions: ${actions.map((a: any) => clip(a?.text ?? a, 140)).join('; ')}` : '') +
            ` [id:${m.id}]`
          );
        }),
        sources: rows.map((m) => ({ sourceType: 'meeting', sourceId: m.id, label: label(m.title ?? m.meetingTitle) })),
      });
    }
  }

  // ── What changed recently — the weekly-report half ──────────────────────
  if (wantsAny(['weekly_report', 'project_brief', 'decision_summary']) && Array.isArray(tasks)) {
    const since = Date.now() - 7 * 86_400_000;
    const done = tasks.filter(
      (t) => isCompletedTask(t) && Number(t.completedAt ?? t.updatedAt ?? 0) >= since
    );
    if (done.length) {
      const rows = done.slice(0, 20);
      sections.push({
        title: 'Completed in the last 7 days',
        lines: rows.map((t) => `- ${label(t.title)} [id:${t.id}]`),
        sources: rows.map((t) => ({ sourceType: 'task', sourceId: t.id, label: label(t.title) })),
      });
    }
  }

  // ── Open loops: unresolved obligations with evidence ────────────────────
  if (wantsAny(['execution_plan', 'meeting_agenda', 'weekly_report', 'risk_review', 'decision_summary', 'freeform_professional'])) {
    const loops = await safeInvoke<any[]>('assistant_open_loop_list', {
      projectId: input.projectId,
      limit: 15,
    });
    if (Array.isArray(loops) && loops.length) {
      const rows = loops.slice(0, 15);
      sections.push({
        title: 'Unresolved items (open loops)',
        lines: rows.map(
          (l) => `- ${clip(l.summary, 200)}${l.ownerName ? ` — ${label(l.ownerName)}` : ''}`
        ),
        // An open loop is assistant memory, not a register row an artifact can
        // link; it is context, and it is not claimed as a document source.
        sources: [],
      });
    }
  }

  // ── Documents in the linked notebook: what the project knows ────────────
  if (wantsAny(['execution_plan', 'rfi_review', 'project_brief', 'freeform_professional', 'risk_review'])) {
    // `id` is the PROJECT id here — the command's own parameter name.
    const linked = await safeInvoke<any[]>('project_get_linked_knowledge_bases', { id: input.projectId });
    const kbId =
      Array.isArray(linked) && linked.length
        ? (linked[0].id ?? linked[0].knowledgeBaseId ?? linked[0].knowledge_base_id)
        : null;
    if (kbId) {
      const docs = await safeInvoke<any[]>('knowledgebase_list_documents', { id: kbId });
      if (Array.isArray(docs) && docs.length) {
        const rows = byRelevance(docs, (d) => String(d.name ?? ''), score).slice(0, 15);
        sections.push({
          title: 'Project documents available (names only — search_knowledge_base reads them)',
          lines: rows.map((d) => `- ${label(d.name, '(unnamed)')} [id:${d.id}]`),
          // Listing a document's NAME is not reading it; it is not a source.
          sources: [],
        });
      }
    }
  }

  // ── Explicitly referenced entities: always first if named ───────────────
  if (input.referencedEntities?.length) {
    sections.unshift({
      title: 'Referenced in the request',
      lines: input.referencedEntities.map((r) => `- ${r.entityType} [id:${r.entityId}]`),
      sources: input.referencedEntities.map((r) => ({ sourceType: r.entityType, sourceId: r.entityId })),
    });
  }

  // ── Render, bounded — and the manifest lists ONLY what was rendered ─────
  const lines: string[] = [];
  const manifest: SourceManifestEntry[] = [];
  const seen = new Set<string>();
  const at = Date.now();
  let used = 0;
  for (const section of sections) {
    const header = `## ${section.title}${section.truncated ? ' (more exist — this list is capped)' : ''}`;
    // Rows are added until the budget is reached — a section can be partial,
    // and then only the rows that made it into the text are sources.
    const included: string[] = [];
    let blockLength = header.length + 1;
    for (const line of section.lines) {
      if (used + blockLength + line.length + 1 > budget) break;
      included.push(line);
      blockLength += line.length + 1;
    }
    if (included.length === 0) {
      if (used + header.length + 40 <= budget) {
        lines.push(`${header}\n(omitted — the context budget was reached)`);
        used += header.length + 40;
      }
      continue;
    }
    lines.push([header, ...included].join('\n'));
    used += blockLength;
    const includedIds = new Set(
      included.map((line) => /\[id:([^\]]+)\]/.exec(line)?.[1]).filter((id): id is string => !!id)
    );
    for (const source of section.sources) {
      if (!includedIds.has(source.sourceId)) continue;
      const key = `${source.sourceType}:${source.sourceId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      manifest.push({ sourceType: source.sourceType, sourceId: source.sourceId, label: source.label, at });
    }
  }
  if (unavailable.length) {
    lines.push(`## Could not be read\n- ${unavailable.join(', ')}`);
  }

  return { text: lines.join('\n\n'), manifest, sections, unavailable };
}


