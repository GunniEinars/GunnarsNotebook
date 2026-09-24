/**
 * The project knowledge an artifact is built FROM — retrieved per PURPOSE.
 *
 * "Build me an execution plan" must reach the model with the project's real
 * scope, risks, open RFIs, deliverables and decisions in front of it, and
 * nothing else. What that means differs by artifact type: a risk review needs
 * the register and the schedule, a meeting agenda needs the last minutes and
 * who owes what, a weekly report needs what changed in the last seven days.
 *
 * Three rules, each one learned elsewhere in this codebase:
 *
 *   • **Bounded, always.** Every section has a row cap and every bundle a
 *     character cap; a project with 500 tasks must not spend its whole context
 *     on a task list. `liveLimit` reports what was cut, so the model can say so
 *     rather than implying it saw everything.
 *   • **Actionable rows carry their id** (`[id:…]`), the `planningPromptIds`
 *     rule: data that supports reasoning but not action is a trap, and an
 *     artifact that links an entity needs the canonical id to link to.
 *   • **The manifest is evidence, not decoration.** Every section records the
 *     canonical rows it drew from, and that list becomes the revision's source
 *     manifest — which is what makes "why is this here?" answerable later.
 *
 * Every read tolerates failure: a register that cannot be read is a section
 * that says so, never a thrown error that loses the whole artifact.
 */

import { tauriAdapter } from '../tauriAdapter';
import type { SourceManifestEntry } from './service';

export interface ArtifactContextSection {
  title: string;
  lines: string[];
  /** Canonical rows this section drew from. */
  sourceIds: string[];
  /** True when the section was capped. */
  truncated?: boolean;
}

export interface ArtifactContextBundle {
  /** The text handed to the model. */
  text: string;
  /** What to store on the revision. */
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
}

/** Hard caps. Cloud may afford more; local must stay inside the prompt budget. */
const SECTION_ROW_CAP = 40;
const MAX_TOTAL_CHARS = 9000;

function label(value: unknown, fallback = ''): string {
  const text = String(value ?? '').trim();
  return text || fallback;
}

function dateOf(value: unknown): string {
  if (typeof value === 'number' && Number.isFinite(value)) {
    // ISO day only — a document quotes dates, not locale strings.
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

export async function buildArtifactContext(input: ArtifactContextInput): Promise<ArtifactContextBundle> {
  const sections: ArtifactContextSection[] = [];
  const unavailable: string[] = [];

  const wants = (names: string[]) => names.includes(input.artifactType);
  const wantsAny = (names: string[]) => names.length === 0 || names.includes(input.artifactType);

  // ── Project basics + profile: always ────────────────────────────────────
  const project = await safeInvoke<any>('project_get', { id: input.projectId });
  if (project) {
    const profile = project?.metadata?.profile ?? {};
    const lines = [
      `Project: ${label(project.name)} (status ${label(project.status, 'unknown')}${project.projectNr ? `, nr ${project.projectNr}` : ''})`,
    ];
    if (project.description) lines.push(`Description: ${String(project.description).slice(0, 600)}`);
    for (const [key, value] of Object.entries(profile)) {
      if (value && typeof value === 'string') lines.push(`${key}: ${value}`);
    }
    sections.push({
      title: 'Project',
      lines,
      sourceIds: [project.id],
    });
  } else {
    unavailable.push('project');
  }

  // ── Registers: chosen by PURPOSE ────────────────────────────────────────
  const wantTasks = wantsAny([
    'execution_plan',
    'weekly_report',
    'checklist',
    'meeting_agenda',
    'meeting_minutes',
    'risk_review',
    'project_brief',
    'freeform_professional',
  ]);
  const wantRisks = wantsAny([
    'execution_plan',
    'risk_review',
    'weekly_report',
    'project_brief',
    'meeting_agenda',
    'freeform_professional',
  ]);
  const wantRfis = wantsAny([
    'execution_plan',
    'rfi_review',
    'weekly_report',
    'meeting_agenda',
    'risk_review',
    'freeform_professional',
  ]);
  const wantDeliverables = wantsAny([
    'execution_plan',
    'weekly_report',
    'project_brief',
    'meeting_agenda',
    'freeform_professional',
  ]);

  if (wantTasks) {
    const tasks = await safeInvoke<any[]>('task_list', { projectId: input.projectId });
    if (Array.isArray(tasks)) {
      const open = tasks.filter((t) => !['done', 'archived', 'cancelled'].includes(String(t.status)));
      const rows = open.slice(0, SECTION_ROW_CAP);
      sections.push({
        title: 'Open tasks',
        lines: rows.map(
          (t) =>
            `- ${label(t.title, '(untitled)')} [${label(t.status, 'todo')}]${t.dueDate ? ` due ${dateOf(t.dueDate)}` : ''}${t.assignee ? ` — ${label(t.assignee)}` : ''} [id:${t.id}]`
        ),
        sourceIds: rows.map((t) => t.id),
        truncated: open.length > rows.length,
      });
    } else {
      unavailable.push('tasks');
    }
  }

  if (wantRisks) {
    const risks = await safeInvoke<any[]>('risk_list', { projectId: input.projectId });
    if (Array.isArray(risks)) {
      const open = risks.filter((r) => !['mitigated', 'accepted', 'closed'].includes(String(r.status)));
      const rows = open
        .slice()
        .sort((a, b) => Number(b.riskScore ?? b.risk_score ?? 0) - Number(a.riskScore ?? a.risk_score ?? 0))
        .slice(0, Math.min(SECTION_ROW_CAP, 20));
      sections.push({
        title: 'Open risks',
        lines: rows.map(
          (r) =>
            `- [score ${Number(r.riskScore ?? r.risk_score ?? 0)}] ${label(r.title, '(untitled)')} [${label(r.status)}]${r.dueDate ? ` review ${dateOf(r.dueDate)}` : ''} [id:${r.id}]`
        ),
        sourceIds: rows.map((r) => r.id),
        truncated: open.length > rows.length,
      });
    } else {
      unavailable.push('risks');
    }
  }

  if (wantRfis) {
    const rfis = await safeInvoke<any[]>('rfi_list', { projectId: input.projectId });
    if (Array.isArray(rfis)) {
      const awaiting = rfis.filter(
        (r) => !['answered', 'closed', 'rejected', 'cancelled'].includes(String(r.status))
      );
      const rows = awaiting.slice(0, Math.min(SECTION_ROW_CAP, 25));
      sections.push({
        title: 'RFIs awaiting a response',
        lines: rows.map(
          (r) =>
            `- ${label(r.rfiNo, 'RFI')} — ${label(r.subject ?? r.title, '(no subject)')} [${label(r.status)}]${r.responseDue ? ` response due ${dateOf(r.responseDue)}` : ''} [id:${r.id}]`
        ),
        sourceIds: rows.map((r) => r.id),
        truncated: awaiting.length > rows.length,
      });
    } else {
      unavailable.push('rfis');
    }
  }

  if (wantDeliverables) {
    const deliverables = await safeInvoke<any[]>('deliverable_list', { projectId: input.projectId });
    if (Array.isArray(deliverables)) {
      const open = deliverables.filter(
        (d) => !['delivered', 'approved', 'cancelled', 'archived'].includes(String(d.status))
      );
      const rows = open.slice(0, Math.min(SECTION_ROW_CAP, 15));
      sections.push({
        title: 'Deliverables not yet issued',
        lines: rows.map(
          (d) =>
            `- ${label(d.refNo ?? d.code, 'AF')} — ${label(d.title ?? d.name, '(untitled)')} [${label(d.status)}]${d.dueDate ? ` due ${dateOf(d.dueDate)}` : ''} [id:${d.id}]`
        ),
        sourceIds: rows.map((d) => d.id),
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
          const start = typeof e.startTime === 'number' ? e.startTime : typeof e.date === 'number' ? e.date : 0;
          return start >= now - 86_400_000;
        })
        .sort((a, b) => Number(a.startTime ?? a.date ?? 0) - Number(b.startTime ?? b.date ?? 0))
        .slice(0, 10);
      if (upcoming.length) {
        sections.push({
          title: 'Upcoming calendar items',
          lines: upcoming.map(
            (e) => `- ${dateOf(e.startTime ?? e.date)} ${label(e.title ?? e.name, '(untitled)')} [id:${e.id}]`
          ),
          sourceIds: upcoming.map((e) => e.id),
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
            (decisions.length ? ` — decisions: ${decisions.map((d: any) => label(d.text ?? d)).join('; ')}` : '') +
            (actions.length ? ` — actions: ${actions.map((a: any) => label(a.text ?? a)).join('; ')}` : '') +
            ` [id:${m.id}]`
          );
        }),
        sourceIds: rows.map((m) => m.id),
      });
    }
  }

  // ── What changed recently — the weekly-report half ──────────────────────
  if (wantsAny(['weekly_report', 'project_brief', 'decision_summary'])) {
    const since = Date.now() - 7 * 86_400_000;
    const tasks = await safeInvoke<any[]>('task_list', { projectId: input.projectId });
    if (Array.isArray(tasks)) {
      const done = tasks.filter(
        (t) => String(t.status) === 'done' && Number(t.completedAt ?? t.updatedAt ?? 0) >= since
      );
      if (done.length) {
        sections.push({
          title: 'Completed in the last 7 days',
          lines: done.slice(0, 20).map((t) => `- ${label(t.title)} [id:${t.id}]`),
          sourceIds: done.slice(0, 20).map((t) => t.id),
        });
      }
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
          (l) => `- ${label(l.summary)}${l.ownerName ? ` — ${label(l.ownerName)}` : ''} [id:${l.id}]`
        ),
        sourceIds: rows.map((l) => l.id),
      });
    }
  }

  // ── Documents in the linked notebook: what the project knows ────────────
  if (wants(['execution_plan', 'rfi_review', 'project_brief', 'freeform_professional', 'risk_review'])) {
    // `id` is the PROJECT id here — the command's own parameter name. (Passing
    // `projectId` silently returns nothing.)
    const linked = await safeInvoke<any[]>('project_get_linked_knowledge_bases', { id: input.projectId });
    const kbId =
      Array.isArray(linked) && linked.length
        ? (linked[0].id ?? linked[0].knowledgeBaseId ?? linked[0].knowledge_base_id)
        : null;
    if (kbId) {
      const docs = await safeInvoke<any[]>('knowledgebase_list_documents', { id: kbId });
      if (Array.isArray(docs)) {
        const rows = docs.slice(0, 15);
        sections.push({
          title: 'Project documents available',
          lines: rows.map((d) => `- ${label(d.name, '(unnamed)')} (${label(d.type, 'file')}) [id:${d.id}]`),
          sourceIds: rows.map((d) => d.id),
        });
      }
    }
  }

  // ── Explicitly referenced entities: always first if named ───────────────
  if (input.referencedEntities?.length) {
    sections.unshift({
      title: 'Referenced in the request',
      lines: input.referencedEntities.map((r) => `- ${r.entityType}: ${r.entityId}`),
      sourceIds: input.referencedEntities.map((r) => r.entityId),
    });
  }

  // ── Render, bounded ─────────────────────────────────────────────────────
  const lines: string[] = [];
  let used = 0;
  for (const section of sections) {
    const header = `## ${section.title}${section.truncated ? ' (more exist — this list is capped)' : ''}`;
    const block = [header, ...section.lines].join('\n');
    if (used + block.length > MAX_TOTAL_CHARS) {
      lines.push(`## ${section.title}\n(omitted — the context budget was reached)`);
      continue;
    }
    lines.push(block);
    used += block.length;
  }
  if (unavailable.length) {
    lines.push(`## Could not be read\n- ${unavailable.join(', ')}`);
  }

  const manifest: SourceManifestEntry[] = sections.flatMap((s) =>
    s.sourceIds.map((id) => ({ sourceType: guessSourceType(s.title), sourceId: id, at: Date.now() }))
  );

  return { text: lines.join('\n\n'), manifest, sections, unavailable };
}

/** Map a section back to the manifest's source vocabulary. */
function guessSourceType(sectionTitle: string): string {
  const t = sectionTitle.toLowerCase();
  if (t.includes('task')) return 'task';
  if (t.includes('rfis') || t.includes('rfi')) return 'rfi';
  if (t.includes('risk')) return 'risk';
  if (t.includes('deliverable')) return 'deliverable';
  if (t.includes('minutes') || t.includes('meeting')) return 'meeting';
  if (t.includes('calendar')) return 'event';
  if (t.includes('loop')) return 'note';
  if (t.includes('document')) return 'source';
  if (t.includes('project')) return 'project';
  return 'source';
}
