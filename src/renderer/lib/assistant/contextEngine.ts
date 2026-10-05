/**
 * THE ATLAS CONTEXT ENGINE — the smallest useful bundle of memory, assembled
 * deterministically and injected into the prompt's volatile tail.
 *
 * THE PRINCIPLE (release Part R/S)
 *
 * Do not dump memory into the model. Resolve first, retrieve second, rank third,
 * and hand the model a SHORTLIST with canonical ids — projects, people, aliases,
 * open loops and pointers to the evidence — never the correspondence itself.
 * A model asked to find things in a database mentally invents them; a model
 * handed the six rows that matter reasons well.
 *
 * WHAT IT ASSEMBLES, AND WHERE EACH PIECE COMES FROM
 *
 *   focus        the conversation's working memory (pointer + labels)
 *   project      the canonical project row, its lifecycle and its aliases
 *   people       canonical contacts linked to the project, merged with sender
 *                identities OBSERVED in the project's own correspondence
 *   open loops   live obligations for the project, with evidence excerpts
 *   episodes     the newest communications as one-line pointers ([id:…], date,
 *                sender, subject) — the episodic read path, straight from the
 *                ledger, no copy of it anywhere
 *
 * NOTHING HERE IS A NEW SOURCE OF TRUTH. Every line is derived at read time
 * from tables the rest of the app already owns.
 *
 * BOUNDS
 *
 * A hard character budget (caller-supplied, cloud vs local), at most a handful
 * of rows per section, and a short cache so one turn's several prompt builds do
 * not re-query. The block degrades to '' on any failure: a prompt is more
 * important than its optional tail.
 */

import { ipc } from '../ipc';
import { appWarn } from '../../store/useLogStore';
import { formatDate } from '../dateFormat';
import { encodeEvidenceValue } from '../evidence/serialize';
import { isManageableProject } from '../projectLifecycle';
import type { Communication, Project } from '../bindings';
import type { AssistantAlias, AssistantOpenLoop } from '../bindings';
import { contactProjectIds } from './progressiveSearch';
import { loadFocus, renderFocusForContext, type AssistantFocus } from './workingMemory';
import { renderOpenLoopsForContext } from './openLoops';
import { loadProjectAliases, renderAliasLine } from './projectAliases';

export const CONTEXT_BUDGET_CLOUD = 1800;
export const CONTEXT_BUDGET_LOCAL = 700;

export interface ProjectPerson {
  name: string;
  email: string;
  contactId?: string;
  company?: string;
  isInternal?: boolean;
  /** `contact` — a canonical record; `observed` — a sender in the ledger. */
  source: 'contact' | 'observed';
  /** How many messages the identity was seen in (observed only). */
  count?: number;
}

export interface AssistantContextInputs {
  focus: AssistantFocus | null;
  project: Pick<Project, 'id' | 'name' | 'projectNr' | 'status' | 'lifecycle'> | null;
  aliases: AssistantAlias[];
  people: ProjectPerson[];
  loops: AssistantOpenLoop[];
  episodes: Array<{ id: string; timestamp: number; sender: string; subject: string }>;
  /** Headroom check: is the project manageable, so the model knows. */
  manageable: boolean;
}

/**
 * People on the project: canonical contacts whose `projects` include it, merged
 * with sender identities the ledger has actually seen on its correspondence.
 * Deduplicated by email (a canonical contact always wins), then by name.
 *
 * The isolation is STRUCTURAL, not the caller's discipline: an observed sender
 * whose own project links are known and do not include this project is dropped
 * here, so one project's correspondence can never name another project's people.
 */
export function mergeProjectPeople(
  contacts: Array<{ id: string; name: string; email: string; company: string; isInternal: boolean; projects: string }>,
  observed: Array<{ name: string; email: string; count: number; projectIds?: string[] }>,
  projectId: string,
): ProjectPerson[] {
  const out: ProjectPerson[] = [];
  const seenEmails = new Set<string>();
  const seenNames = new Set<string>();

  for (const c of contacts) {
    if (!contactProjectIds(String(c.projects ?? '[]')).includes(projectId)) continue;
    const email = String(c.email ?? '').toLowerCase().trim();
    const name = String(c.name ?? '').trim();
    if (!name) continue;
    if (email) seenEmails.add(email);
    seenNames.add(name.toLowerCase());
    out.push({
      name,
      email: String(c.email ?? ''),
      contactId: String(c.id),
      company: String(c.company ?? ''),
      isInternal: !!c.isInternal,
      source: 'contact',
    });
  }

  for (const o of observed) {
    // Known links that exclude this project are a NO, whatever the caller did.
    if (Array.isArray(o.projectIds) && o.projectIds.length > 0 && !o.projectIds.includes(projectId)) continue;
    const email = String(o.email ?? '').toLowerCase().trim();
    const name = String(o.name ?? '').trim();
    if (!name && !email) continue;
    if (email && seenEmails.has(email)) continue;
    if (!email && name && seenNames.has(name.toLowerCase())) continue;
    if (email) seenEmails.add(email);
    if (name) seenNames.add(name.toLowerCase());
    out.push({ name, email: String(o.email ?? ''), source: 'observed', count: o.count });
  }

  return out.sort((a, b) => (a.source === b.source ? 0 : a.source === 'contact' ? -1 : 1)).slice(0, 8);
}

/**
 * One untrusted value → one field of canonical data.
 *
 * This block is line-oriented and carries `[id:…]` markers for the episode
 * pointers, so it is the same grammar the evidence bundle owns — and it ships
 * on EVERY chat turn, not only on an artifact turn. A sender display name, an
 * email subject, a project name, a person's company: all authored outside the
 * application. Raw, a subject carrying a newline forged a second
 * `[id:rfi-031] … · CEO · "Approved"` pointer, which is the Phase 3C class on a
 * broader surface. The `[id:…]`, the labels and the lifecycle/authority words
 * are the application's own and stay structural.
 */
const enc = (value: unknown, max: number): string => encodeEvidenceValue(value, max);

/** Pure assembly, so the exact block is testable without IPC. */
export function summarizeAssistantContext(inputs: AssistantContextInputs): string {
  const lines: string[] = [];
  const focusLine = renderFocusForContext(inputs.focus);
  if (focusLine) lines.push(focusLine);

  if (inputs.project) {
    const p = inputs.project;
    const lifecycle = String(p.lifecycle ?? 'active');
    const authority = inputs.manageable ? '' : ' — NOT manageable: read only, do not propose or change';
    lines.push(
      `Project: ${enc(p.name, 120)}${p.projectNr ? ` (no. ${enc(p.projectNr, 40)})` : ''}, status ${enc(
        p.status,
        40,
      )}, lifecycle ${lifecycle}${authority}.`,
    );
  }
  const aliasLine = renderAliasLine(inputs.aliases);
  if (aliasLine) lines.push(`Project aliases in use: ${aliasLine}.`);

  if (inputs.people.length > 0) {
    const people = inputs.people
      .slice(0, 6)
      .map((p) => {
        const who = `${enc(p.name, 80)}${p.email ? ` <${enc(p.email, 80)}>` : ''}`;
        const note =
          p.source === 'contact'
            ? enc(p.company, 80) || (p.isInternal ? 'internal' : 'contact record')
            : `observed sender${p.count ? `, ${p.count} message(s)` : ''}`;
        return `${who} (${note})`;
      })
      .join('; ');
    lines.push(`People known on this project: ${people}.`);
  }

  const loopsBlock = renderOpenLoopsForContext(
    inputs.loops,
    new Map(inputs.project ? [[inputs.project.id, inputs.project.name]] : []),
    5,
  );
  if (loopsBlock) lines.push(`Open loops (unresolved, with evidence):\n${loopsBlock}`);

  if (inputs.episodes.length > 0) {
    const eps = inputs.episodes
      .slice(0, 4)
      .map((e) => `[id:${e.id}] ${formatDate(e.timestamp)} · ${enc(e.sender, 80)} · "${enc(e.subject, 70)}"`)
      .join('\n');
    lines.push(`Recent correspondence on record (pointers, not full text):\n${eps}`);
  }

  if (lines.length === 0) return '';
  return `## Assistant context\n${lines.join('\n')}`;
}

interface ContextCacheEntry {
  at: number;
  key: string;
  text: string;
}

const CACHE_TTL_MS = 20_000;
let cache: ContextCacheEntry | null = null;

export interface BuildAssistantContextOptions {
  projectId?: string;
  conversationId?: string;
  now?: number;
  budgetChars?: number;
  /** Test seam. */
  loadInputs?: (projectId: string | undefined, conversationId: string | undefined) => Promise<AssistantContextInputs>;
}

/**
 * STAGE 6 PHASE 7 — the structured assistant-context inputs, exported so the
 * live ContextBundle gatherer can DECOMPOSE them into typed candidates
 * (continuity / canonical_state / open_loop / project_evidence) instead of
 * injecting the rendered block. One read, one owner.
 */
export async function loadAssistantContextInputs(
  projectId: string | undefined,
  conversationId: string | undefined,
): Promise<AssistantContextInputs> {
  const focus = conversationId ? await loadFocus(conversationId) : null;
  const effectiveProjectId = projectId ?? focus?.projectId;

  let project: AssistantContextInputs['project'] = null;
  let manageable = true;
  if (effectiveProjectId) {
    try {
      const row = await ipc.project.get(effectiveProjectId);
      if (row) {
        project = {
          id: row.id,
          name: row.name,
          projectNr: row.projectNr,
          status: row.status,
          lifecycle: row.lifecycle,
        };
        manageable = isManageableProject(row as unknown as Project);
      }
    } catch {
      /* the project row is the anchor; without it the rest still helps */
    }
  }

  const aliases = effectiveProjectId ? await loadProjectAliases(effectiveProjectId) : [];

  let people: ProjectPerson[] = [];
  if (effectiveProjectId) {
    const contacts = (await ipc.contact.list().catch(() => [])) as any[];
    const observed = new Map<string, { name: string; email: string; count: number }>();
    let communications: Communication[] = [];
    try {
      communications = (await ipc.communication.list(effectiveProjectId, undefined, undefined, undefined, 60)) ?? [];
      for (const row of communications) {
        const key = String(row.senderEmail || row.senderName || '').toLowerCase();
        if (!key) continue;
        const entry = observed.get(key) ?? { name: row.senderName ?? '', email: row.senderEmail ?? '', count: 0 };
        entry.count += 1;
        observed.set(key, entry);
      }
    } catch {
      /* people are an enhancement; the block still renders without them */
    }
    people = mergeProjectPeople(contacts ?? [], [...observed.values()], effectiveProjectId);
  }

  const loops = effectiveProjectId
    ? await ipc.assistantOpenLoop
        .list({ projectId: effectiveProjectId, limit: 20 })
        .catch(() => [] as AssistantOpenLoop[])
    : [];

  let episodes: AssistantContextInputs['episodes'] = [];
  if (effectiveProjectId) {
    try {
      const rows = (await ipc.communication.list(effectiveProjectId, undefined, undefined, undefined, 8)) ?? [];
      episodes = rows
        .slice(0, 4)
        .map((r) => ({
          id: String(r.id),
          timestamp: Number(r.timestamp) || 0,
          sender: r.senderName || r.senderEmail || 'unknown sender',
          subject: String(r.subject ?? ''),
        }));
    } catch {
      /* same */
    }
  }

  return { focus, project, aliases, people, loops, episodes, manageable };
}

function capText(text: string, budget: number): string {
  if (text.length <= budget) return text;
  const cut = text.slice(0, budget);
  const lastNewline = cut.lastIndexOf('\n');
  return `${lastNewline > 0 ? cut.slice(0, lastNewline) : cut}\n… (context truncated)`;
}

/**
 * The block, or '' when there is nothing worth saying or it cannot be built.
 * Never throws: a prompt is more important than its optional tail.
 */
export async function buildAssistantContext(options: BuildAssistantContextOptions = {}): Promise<string> {
  const projectId = options.projectId ?? '';
  const conversationId = options.conversationId ?? '';
  const key = `${projectId}::${conversationId}`;
  if (cache && cache.key === key && Date.now() - cache.at < CACHE_TTL_MS) {
    return cache.text;
  }
  try {
    const inputs = await (options.loadInputs ?? loadAssistantContextInputs)(
      options.projectId,
      options.conversationId,
    );
    const text = capText(summarizeAssistantContext(inputs), options.budgetChars ?? CONTEXT_BUDGET_CLOUD);
    cache = { at: Date.now(), key, text };
    return text;
  } catch (e) {
    appWarn('[Assistant]', 'Could not assemble the assistant context', { error: String(e) });
    return '';
  }
}
