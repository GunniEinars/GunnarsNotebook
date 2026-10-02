/**
 * WORKING MEMORY — what this conversation is about, right now.
 *
 * WHY IT EXISTS
 *
 * A follow-up ("Þarf ég að svara henni?", "Var einhver deadline?") is about the
 * person and the message the PREVIOUS turn established. Conversation history
 * stores prose, tool results never become messages, and re-running the whole
 * search on every follow-up is both slow and unnecessary. So the assistant keeps
 * a SMALL, conversation-scoped focus record: project, person, topic, the
 * communication under discussion, and any canonical entities already resolved.
 *
 * WHAT IT IS NOT
 *
 * It is not conversation memory and not a second record: the source of truth for
 * "what did she want" remains the canonical communication row the focus points
 * AT. The focus is a pointer plus a couple of labels — recoverable evidence,
 * never a paraphrase. The release is explicit: context must be recoverable from
 * canonical evidence, not hallucinated conversation memory.
 *
 * SCOPE AND RETENTION
 *
 *   • Conversation-scoped by key (`assistant_focus_v1:<conversationId>`), so one
 *     project's transient context can never leak into another conversation.
 *   • Bounded: fixed fields, no message bodies, no history.
 *   • Replaceable and clearable; a TTL keeps a stale focus from outliving its
 *     own working day.
 *   • Persisted in `app_state` (the database), so a restart keeps the thread of
 *     the conversation the user is literally still having.
 */

import { tauriAdapter } from '../tauriAdapter';
import { appWarn } from '../../store/useLogStore';
import { encodeEvidenceValue } from '../evidence/serialize';
import {
  emptyWorkflowState,
  isWorkflowEmpty,
  parseWorkflowState,
  type WorkflowContinuityState,
} from '../atlasRuntime/workflowContinuity';

export const FOCUS_KEY_PREFIX = 'assistant_focus_v1:';
/** A focus older than this is not "what we are talking about now". */
export const FOCUS_TTL_MS = 12 * 60 * 60 * 1000;

export interface AssistantFocusEntity {
  type: string;
  id: string;
  label?: string;
}

export interface AssistantFocus {
  conversationId: string;
  updatedAt: number;
  projectId?: string;
  projectName?: string;
  personName?: string;
  personContactId?: string;
  personEmail?: string;
  /** What the conversation is about, in a few words — never a message body. */
  topic?: string;
  /** The canonical communication under discussion — a POINTER, not a copy. */
  communicationId?: string;
  communicationSubject?: string;
  /**
   * The provider thread that message belongs to. A follow-up can narrow a search
   * to the same conversation with it, and it is what a "waiting on a reply"
   * resolution is judged against — so the model is given it, not left to guess.
   */
  communicationThreadId?: string;
  /** Canonical rows already resolved for this conversation. */
  entities: AssistantFocusEntity[];
  /** Where the focus came from — inspectable. */
  source: 'search' | 'tool' | 'project' | 'user';
  /**
   * STAGE 3 — structured working continuity for this conversation: the prior
   * results and proposal sets the user is still working on ("that analysis",
   * "the RFIs you suggested", "create the first two"). Bounded and versioned.
   *
   * This is the ONE owner of structured cross-turn continuity. It is
   * conversational state, NEVER canonical project truth and NEVER write
   * authority: a remembered proposal is applied only through the normal
   * executor, target resolution and lifecycle rules, after fresh validation.
   */
  workflow?: WorkflowContinuityState;
}

function keyFor(conversationId: string): string {
  return `${FOCUS_KEY_PREFIX}${conversationId}`;
}

function emptyFocus(conversationId: string): AssistantFocus {
  return { conversationId, updatedAt: 0, entities: [], source: 'search' };
}

function parseFocus(raw: string | null, conversationId: string): AssistantFocus | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    if (String(parsed.conversationId ?? '') !== conversationId) return null;
    const updatedAt = Number(parsed.updatedAt) || 0;
    if (!updatedAt || Date.now() - updatedAt > FOCUS_TTL_MS) return null;
    const focus: AssistantFocus = {
      conversationId,
      updatedAt,
      projectId: typeof parsed.projectId === 'string' ? parsed.projectId : undefined,
      projectName: typeof parsed.projectName === 'string' ? parsed.projectName : undefined,
      personName: typeof parsed.personName === 'string' ? parsed.personName : undefined,
      personContactId: typeof parsed.personContactId === 'string' ? parsed.personContactId : undefined,
      personEmail: typeof parsed.personEmail === 'string' ? parsed.personEmail : undefined,
      topic: typeof parsed.topic === 'string' ? parsed.topic : undefined,
      communicationId: typeof parsed.communicationId === 'string' ? parsed.communicationId : undefined,
      communicationSubject:
        typeof parsed.communicationSubject === 'string' ? parsed.communicationSubject : undefined,
      communicationThreadId:
        typeof parsed.communicationThreadId === 'string' ? parsed.communicationThreadId : undefined,
      entities: Array.isArray(parsed.entities)
        ? parsed.entities
            .filter((e: any) => e && typeof e.id === 'string' && typeof e.type === 'string')
            .slice(0, 8)
        : [],
      source: ['search', 'tool', 'project', 'user'].includes(parsed.source) ? parsed.source : 'search',
    };
    const workflow = parseWorkflowState(parsed.workflow);
    if (workflow) focus.workflow = workflow;
    // An intentionally CLEARED focus (all fields empty) reads as no focus at
    // all, so a caller checking `if (focus)` is not told there is context when
    // there is none.
    const hasContent =
      focus.projectId ||
      focus.personName ||
      focus.communicationId ||
      focus.topic ||
      focus.entities.length > 0 ||
      !!focus.workflow;
    return hasContent ? focus : null;
  } catch {
    return null;
  }
}

/** The current focus, or null when there is none (or it is stale). */
export async function loadFocus(conversationId: string): Promise<AssistantFocus | null> {
  if (!conversationId) return null;
  try {
    const raw = await tauriAdapter.invoke<string | null>('appState:get', { key: keyFor(conversationId) });
    return parseFocus(raw, conversationId);
  } catch {
    return null;
  }
}

/**
 * Merge an update into the focus.
 *
 * MERGE, never replace: a search that resolves a person must not erase the
 * project the conversation already established. A field set to `undefined` is
 * left alone; an explicit `''` clears it.
 */
export async function rememberFocus(
  conversationId: string,
  patch: Partial<Omit<AssistantFocus, 'conversationId' | 'updatedAt' | 'entities' | 'workflow'>> & {
    entities?: AssistantFocusEntity[];
    /** Replace the structured workflow state; `null` clears it. */
    workflow?: WorkflowContinuityState | null;
  },
): Promise<AssistantFocus | null> {
  if (!conversationId) return null;
  try {
    const existing = (await loadFocus(conversationId)) ?? emptyFocus(conversationId);
    const next: AssistantFocus = { ...existing, updatedAt: Date.now() };
    for (const field of [
      'projectId',
      'projectName',
      'personName',
      'personContactId',
      'personEmail',
      'topic',
      'communicationId',
      'communicationSubject',
      'communicationThreadId',
      'source',
    ] as const) {
      const value = patch[field];
      if (value === undefined) continue;
      if (value === '') {
        delete (next as any)[field];
      } else {
        (next as any)[field] = value;
      }
    }
    if (patch.entities) {
      const merged = [...existing.entities];
      for (const e of patch.entities) {
        if (!e || !e.id || !e.type) continue;
        if (!merged.some((m) => m.type === e.type && m.id === e.id)) merged.push(e);
      }
      next.entities = merged.slice(-8);
    }
    // Stage 3 — structured workflow continuity. Replace semantics (the caller
    // passes the whole bounded state from `workflowContinuity`), `null` clears.
    if (patch.workflow !== undefined) {
      if (patch.workflow === null || isWorkflowEmpty(patch.workflow)) delete next.workflow;
      else next.workflow = patch.workflow;
    }
    await tauriAdapter.invoke('appState:set', { key: keyFor(conversationId), value: JSON.stringify(next) });
    return next;
  } catch (e) {
    appWarn('[Assistant]', 'Could not persist the conversation focus', { error: String(e) });
    return null;
  }
}

/**
 * The focus as a bounded prompt block.
 *
 * IDS ONLY plus labels: the model is told what is under discussion and where to
 * look it up, never handed a paraphrase it could mistake for the evidence.
 */
export function renderFocusForContext(focus: AssistantFocus | null): string {
  if (!focus || (!focus.projectId && !focus.personName && !focus.communicationId && !focus.topic)) {
    return '';
  }
  // The focus is DERIVED from a search over the mailbox, so the project name,
  // the person's name, the topic the user typed, the message subject and every
  // entity label are untrusted text on a line that also carries the
  // application's own `[id:…]` marker. They go through the ONE encoding
  // contract (`evidence/serialize.ts`); the ids, the labels and `thread`/
  // `contact` stay structural.
  const parts: string[] = [];
  if (focus.projectName || focus.projectId) {
    parts.push(`project ${encodeEvidenceValue(focus.projectName, 120) || focus.projectId}`);
  }
  if (focus.personName) {
    parts.push(
      `person ${encodeEvidenceValue(focus.personName, 80)}${
        focus.personEmail ? ` <${encodeEvidenceValue(focus.personEmail, 80)}>` : ''
      }${focus.personContactId ? ` (contact ${focus.personContactId})` : ''}`,
    );
  }
  if (focus.topic) parts.push(`about "${encodeEvidenceValue(focus.topic, 120)}"`);
  if (focus.communicationId) {
    parts.push(
      `source [id:${focus.communicationId}]${
        focus.communicationSubject ? ` "${encodeEvidenceValue(focus.communicationSubject, 80)}"` : ''
      }${focus.communicationThreadId ? ` (thread ${focus.communicationThreadId})` : ''}`,
    );
  }
  const entities = focus.entities
    .slice(0, 4)
    .map((e) => `${e.type}:${e.id}${e.label ? ` (${encodeEvidenceValue(e.label, 80)})` : ''}`)
    .join(', ');
  const line = `Working focus of this conversation: ${parts.join('; ')}.${entities ? ` Related: ${entities}.` : ''}`;
  return line.length > 600 ? `${line.slice(0, 597)}…` : line;
}

// ── Stage 3 — structured working continuity (the ONE conversation-scoped owner) ─
//
// These helpers live here rather than in a new store because `AssistantFocus`
// already IS the conversation-scoped, app_state-backed, TTL'd, restart-durable
// record for this conversation. Adding a second key/store for workflow state
// would be exactly the duplication the Stage-3 mission forbids. The pure model
// and resolver live in `atlasRuntime/workflowContinuity.ts`; this is only the
// transport in and out of the one owner.

/** The conversation's structured workflow state, or `null` when there is none. */
export async function loadWorkflowState(
  conversationId: string,
): Promise<WorkflowContinuityState | null> {
  const focus = await loadFocus(conversationId);
  return focus?.workflow ?? null;
}

/**
 * Persist the conversation's workflow state. An empty state CLEARS it rather
 * than storing an empty shell. Returns whether the write reached the database,
 * so a caller never reports continuity it did not get.
 */
export async function saveWorkflowState(
  conversationId: string,
  state: WorkflowContinuityState | null,
): Promise<boolean> {
  if (!conversationId) return false;
  const value = !state || isWorkflowEmpty(state) ? null : state;
  const focus = await rememberFocus(conversationId, { workflow: value });
  if (!focus && value) return false;
  return true;
}

/** Clear ONLY working continuity — never a canonical register row or artifact. */
export async function clearWorkflowState(conversationId: string): Promise<boolean> {
  return saveWorkflowState(conversationId, emptyWorkflowState());
}
