/**
 * ATLAS RUNTIME STAGE 6 — PHASE 7: LIVE CANDIDATE GATHERERS.
 *
 * The async half of the live ContextBundle seam. Each gatherer reads ONE of the
 * already-existing source systems and DECOMPOSES it into typed candidates; it
 * never decides selection, scope, dedupe, budget or rendering — that is the
 * bundle's job (`live.ts` → `context/index.ts`).
 *
 * Bodies are RAW here: the frozen Phase-1 renderer owns encoding
 * (`encodeEvidenceValue`), and `buildLiveContextBundle` bounds each body to the
 * runtime's per-kind limit. Pre-encoding here would double-escape every value.
 *
 * Failure policy (Step 37): an optional producer that fails yields NO candidates
 * for its class. It never falls back to another project, never reuses a previous
 * project's rows and never reads Minni / a stale PROJECT_STATE.
 */

import { formatDate } from '../dateFormat';
import { listAssertions } from '../assertions/repository';
import { listOpenLoops, activeLoops } from '../assistant/openLoops';
import {
  loadAssistantContextInputs,
  type AssistantContextInputs,
  type ProjectPerson,
} from '../assistant/contextEngine';
import { loadFocus, type AssistantFocus } from '../assistant/workingMemory';
import { loadSituationInputs, summarizeSituation, type SituationInputs } from '../assistantSituation';
import { snapshotChatWorkingSet, type WorkingSetKind } from '../workingSet';
import { chunkCanonicalSnapshot, HISTORY_SUMMARY_PROVENANCE, type LiveContextSources } from './live';

/** Injected seams so the gatherers are testable without IPC. */
export interface LiveGatherSeams {
  loadSituation?: typeof loadSituationInputs;
  loadAssistantContext?: typeof loadAssistantContextInputs;
  loadFocus?: typeof loadFocus;
  listAssertions?: typeof listAssertions;
  listOpenLoops?: typeof listOpenLoops;
  snapshotWorkingSet?: typeof snapshotChatWorkingSet;
}

function flat(value: unknown): string {
  return String(value ?? '')
    .replace(/\s+/gu, ' ')
    .trim();
}

function personLine(people: ProjectPerson[]): string {
  return people
    .slice(0, 6)
    .map((p) => {
      const who = `${flat(p.name)}${p.email ? ` <${flat(p.email)}>` : ''}`;
      const note =
        p.source === 'contact'
          ? flat(p.company) || (p.isInternal ? 'internal' : 'contact record')
          : `observed sender${p.count ? `, ${p.count} message(s)` : ''}`;
      return `${who} (${note})`;
    })
    .join('; ');
}

/** Canonical-state candidates from the effective project's own row/aliases/people. */
function canonicalFromAssistantContext(inputs: AssistantContextInputs, projectId: string | null) {
  const parts: Array<{ id: string; body: string; projectId: string | null }> = [];
  if (inputs.project) {
    const p = inputs.project;
    const lifecycle = String(p.lifecycle ?? 'active');
    const authority = inputs.manageable ? '' : ' — NOT manageable: read only, do not propose or change';
    parts.push({
      id: 'project-identity',
      projectId,
      body: `Project: ${flat(p.name)}${p.projectNr ? ` (no. ${flat(p.projectNr)})` : ''}, status ${flat(
        p.status
      )}, lifecycle ${lifecycle}${authority}.`,
    });
  }
  if (inputs.aliases.length > 0) {
    const aliases = inputs.aliases.map((a) => flat(a.alias)).filter(Boolean).join(', ');
    if (aliases) parts.push({ id: 'project-aliases', projectId, body: `Project aliases in use: ${aliases}.` });
  }
  if (inputs.people.length > 0) {
    parts.push({ id: 'project-people', projectId, body: `People known on this project: ${personLine(inputs.people)}.` });
  }
  return parts;
}

/** A raw, id-free focus line — the candidate's `id`/`sourceId` carry identity. */
export function focusContinuityBody(focus: AssistantFocus | null): string {
  if (!focus) return '';
  if (!focus.projectName && !focus.projectId && !focus.personName && !focus.communicationId && !focus.topic) {
    return '';
  }
  const parts: string[] = [];
  if (focus.projectName || focus.projectId) parts.push(`project ${flat(focus.projectName) || focus.projectId}`);
  if (focus.personName) {
    parts.push(`person ${flat(focus.personName)}${focus.personEmail ? ` <${flat(focus.personEmail)}>` : ''}`);
  }
  if (focus.topic) parts.push(`about "${flat(focus.topic)}"`);
  if (focus.communicationSubject) parts.push(`source "${flat(focus.communicationSubject)}"`);
  const entities = focus.entities
    .slice(0, 4)
    .map((e) => `${e.type}:${e.id}${e.label ? ` (${flat(e.label)})` : ''}`)
    .join(', ');
  return `Working focus of this conversation: ${parts.join('; ')}.${entities ? ` Related: ${entities}.` : ''}`;
}

/**
 * Map the structured assistant-context inputs to their typed candidate classes.
 * Each piece keeps its OWN semantics — the focus is continuity, a project fact
 * is canonical state, a loop is an open loop, an episodic pointer is evidence.
 */
export function assistantContextSources(
  inputs: AssistantContextInputs,
  projectId: string | null,
  conversationId: string | null
): Pick<LiveContextSources, 'canonical' | 'continuity' | 'openLoops' | 'evidence'> {
  const canonical = canonicalFromAssistantContext(inputs, projectId);

  // The focus POINTER is dropped when the conversation's remembered project is
  // not the effective one (architecture §13.1): leaving Project A must not carry
  // A's focus into Project B or into a project-less turn. The visible transcript
  // itself is untouched — this is the one structured continuity pointer.
  const focusProject = inputs.focus?.projectId;
  const focusInScope =
    !!inputs.focus && (!focusProject || (projectId !== null && focusProject === projectId));
  const continuity = conversationId && focusInScope
    ? (() => {
        const body = focusContinuityBody(inputs.focus);
        return body
          ? [
              {
                id: `focus:${conversationId}`,
                body,
                conversationId,
                projectId: projectId ?? undefined,
                sourceId: inputs.focus?.communicationId ?? null,
                priority: 60,
              },
            ]
          : [];
      })()
    : [];

  const openLoops = activeLoops(inputs.loops)
    .slice(0, 20)
    .map((l) => ({
      id: l.id,
      sourceId: l.id,
      projectId: l.projectId ?? null,
      body: [
        `[${l.kind}]`,
        flat(l.summary),
        l.ownerName ? `owner ${flat(l.ownerName)}` : '',
        l.waitingOnName ? `waiting on ${flat(l.waitingOnName)}` : '',
        l.dueAt ? `due ${new Date(Number(l.dueAt)).toISOString().slice(0, 10)}` : '',
        l.canonicalEntityId ? `about ${l.canonicalEntityType}:${l.canonicalEntityId}` : '',
      ]
        .filter(Boolean)
        .join(' '),
    }));

  const evidence = inputs.episodes.slice(0, 6).map((e) => ({
    id: e.id,
    sourceId: e.id,
    projectId: projectId ?? undefined,
    body: `${formatDate(e.timestamp)} · ${flat(e.sender)} · "${flat(e.subject)}"`,
  }));

  return { canonical, continuity, openLoops, evidence };
}

/** Decompose the rendered situation block into per-line canonical_state parts. */
export function situationCanonicalParts(inputs: SituationInputs, projectId: string | null) {
  const text = summarizeSituation(inputs);
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('## '));
  return lines.map((body, index) => ({
    id: `situation-${index}`,
    body,
    projectId,
    priority: 90 - index,
  }));
}

/**
 * Working-set candidates, applying the SAME render-time project guard the raw
 * renderer used: a foreign or unstamped id renders nothing. The bundle's scope
 * filter is a second, independent line of defence.
 */
export function workingSetPartsFor(
  projectId: string | null,
  snapshot: Array<{ kind: WorkingSetKind; entries: Array<{ id: string; label: string; projectId?: string }> }>
) {
  const effective = projectId ?? undefined;
  const parts: Array<{ id: string; body: string; projectId: string | null; priority: number }> = [];
  for (const { entries } of snapshot) {
    for (const entry of entries) {
      const own = entry.projectId ?? undefined;
      if (effective === undefined) {
        if (own !== undefined) continue;
      } else if (own !== effective) {
        continue;
      }
      parts.push({
        id: entry.id,
        body: `${entry.id}  ${entry.label}`,
        projectId: effective ?? null,
        priority: 40,
      });
    }
  }
  return parts;
}

export interface GatherChatLiveContextInput {
  projectId?: string | null;
  conversationId?: string | null;
  /** The compressed workspace snapshot (canonical live state). */
  liveData?: string;
  /** The visible rolling summary of earlier turns (conversation continuity). */
  historySummary?: string;
  /**
   * The application's own read for a CURRENT-STATE question, rendered by
   * `assistant/stateEvidence.ts`. It enters as `canonical_state` candidates at
   * high priority, so the bundle's profile and budget decide (including local),
   * and the one renderer formats it — never a second injection path. Empty on
   * every ordinary turn.
   */
  verifiedState?: string;
  seams?: LiveGatherSeams;
}

/**
 * Gather the candidate sources for a chat-family profile (chat cloud, chat
 * local, notebook). Reads: canonical snapshot, situation, assistant context
 * (focus/people/aliases/loops/episodes), durable assertions, working set and the
 * visible conversation summary. Every failure degrades to an EMPTY class.
 */
export async function gatherChatLiveContext(input: GatherChatLiveContextInput): Promise<LiveContextSources> {
  const projectId = input.projectId ?? null;
  const conversationId = input.conversationId ?? null;
  const seams = input.seams ?? {};

  const sources: LiveContextSources = {};

  if (input.liveData?.trim()) {
    sources.canonical = chunkCanonicalSnapshot(input.liveData, projectId);
  }

  // Verified current state (a state QUESTION only). High priority: the answer to
  // the question the user actually asked outranks ambient project context, and
  // on local it is the block most worth keeping.
  if (input.verifiedState?.trim()) {
    const lines = input.verifiedState
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('## '));
    // SCOPE IS EXPLICIT. A canonical part defaults to `project`, and a
    // project-scoped candidate with no project id is dropped by the bundle's
    // structural scope filter — which is why a portfolio turn used to lose the
    // very evidence it asked for. The read that produced this block already
    // established the scope: a project binding is project-scoped, and NO binding
    // is an explicitly portfolio-scoped read (never a widened project one).
    const scope = projectId ? ('project' as const) : ('global' as const);
    sources.canonical = [
      ...(sources.canonical ?? []),
      ...lines.map((body, index) => ({
        id: `verified-state-${index}`,
        body,
        projectId,
        scope,
        priority: 120 - index,
      })),
    ];
  }

  try {
    const situation = await (seams.loadSituation ?? loadSituationInputs)(projectId ?? undefined, Date.now());
    sources.canonical = [...(sources.canonical ?? []), ...situationCanonicalParts(situation, projectId)];
  } catch {
    /* class omitted — never a cross-project fallback */
  }

  try {
    const ctx = await (seams.loadAssistantContext ?? loadAssistantContextInputs)(
      projectId ?? undefined,
      conversationId ?? undefined
    );
    const mapped = assistantContextSources(ctx, projectId, conversationId);
    sources.canonical = [...(sources.canonical ?? []), ...(mapped.canonical ?? [])];
    sources.continuity = [...(sources.continuity ?? []), ...(mapped.continuity ?? [])];
    sources.openLoops = [...(sources.openLoops ?? []), ...(mapped.openLoops ?? [])];
    sources.evidence = [...(sources.evidence ?? []), ...(mapped.evidence ?? [])];
  } catch {
    /* same */
  }

  try {
    const assertions = await (seams.listAssertions ?? listAssertions)({
      ...(projectId ? { projectId, includeGlobal: true } : { scope: 'global' as const }),
      limit: 50,
    });
    sources.assertions = assertions;
  } catch {
    /* same */
  }

  if (input.historySummary?.trim() && conversationId) {
    const body = flat(input.historySummary);
    if (body) {
      // The rolling summary is MODEL-GENERATED prose. It keeps the
      // `conversation_continuity` KIND (its functional role is continuity) but
      // carries model-narrative SEMANTICS and `modelGenerated`, so every
      // profile that forbids generated narrative drops it. Only notebook
      // admits it — and even there it is never manifest-eligible.
      sources.continuity = [
        ...(sources.continuity ?? []),
        {
          id: `history:${conversationId}`,
          body,
          conversationId,
          projectId: projectId ?? undefined,
          priority: 20,
          provenance: HISTORY_SUMMARY_PROVENANCE,
          modelGenerated: true,
          manifestEligible: false,
        },
      ];
    }
  }

  try {
    const snapshot = (seams.snapshotWorkingSet ?? snapshotChatWorkingSet)();
    sources.workingSet = workingSetPartsFor(projectId, snapshot);
  } catch {
    /* same */
  }

  return sources;
}
