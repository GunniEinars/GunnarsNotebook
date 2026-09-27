/**
 * OPEN LOOPS — unresolved obligations that no canonical register already
 * represents.
 *
 * WHY THIS IS A FIRST-CLASS CONCEPT
 *
 * A human assistant remembers what is still owed. Before this release the app
 * could not: an email that asked Gunnar to confirm a compartment rating by
 * Friday, and that no register covered, existed as a row in the ledger and
 * nothing else. Re-reading it was the only way to find it, and nothing carried
 * it forward.
 *
 * WHAT IS *NOT* AN OPEN LOOP, BY RULE
 *
 * A Task, an RFI, a Risk or a Deliverable that already represents the obligation
 * IS the obligation — the loop would be a parallel task system, which the
 * release forbids. So a loop is only created when the validated finding carried
 * NO proposal action (`f.action === null`), and when one exists the loop carries
 * `canonicalEntityId` instead.
 *
 * EVIDENCE, ALWAYS
 *
 * A loop cannot be created from a model's say-so. Creation runs from a finding
 * that survived `findings.ts` — the id came from a real candidate list and the
 * excerpt was proved to be in the message — and the row stores that excerpt as
 * `sourceQuote` plus the communication id. `dedupeKey` is occurrence-scoped
 * (`project|kind|communication`), so re-analysing the same message re-asserts
 * the same row, and a resolved loop is never reopened by the evidence that
 * resolved it.
 *
 * RESOLUTION IS EVIDENCE TOO
 *
 * `waiting_on` resolves when a LATER message in the SAME thread arrives from the
 * party being waited on — deterministic, and exactly what the wait meant. A
 * loop whose canonical entity reaches a terminal state resolves against that
 * row. Everything else resolves only when a person says so (`resolve_open_loop`)
 * — the release is explicit that nothing may be silently closed because a model
 * thinks it is probably finished.
 *
 * LIFECYCLE
 *
 * A Frozen or Closed project's loops are DEFERRED, not destroyed and not acted
 * on: they stay readable, they are excluded from the active attention list, and
 * reactivating the project brings them back without re-creating anything. That
 * is the same asymmetry the communications pipeline uses (`deferredLifecycle`).
 */

import { ipc } from '../ipc';
import { tauriAdapter } from '../tauriAdapter';
import { encodeEvidenceValue } from '../evidence/serialize';
import type { AssistantOpenLoop } from '../bindings';
import { appWarn } from '../../store/useLogStore';
import type { CommunicationFinding, Certainty } from '../communications/types';
import { resolveCommunicationDate } from '../communications/dates';
// The terminal-state predicates stay the register modules' — a hand-rolled
// comparison here is exactly the drift `taskStatus.ts` / `riskStatus.ts` exist
// to prevent.
import { isAnsweredRfi, isTerminalRfiStatus } from '../rfiStatus';
import { isTerminalStatus } from '../taskStatus';
import { isClosedRisk } from '../riskStatus';
import { isOpenDeliverable } from '../registerStatus';
import { personNamesLikelySame } from './identity';

/** The bounded kind vocabulary — mirrors the Rust constraint exactly. */
export type OpenLoopKind =
  | 'needs_response'
  | 'waiting_on'
  | 'decision_needed'
  | 'follow_up'
  | 'commitment'
  | 'deadline'
  | 'blocked'
  | 'needs_classification';

export const OPEN_LOOP_KINDS: readonly OpenLoopKind[] = [
  'needs_response',
  'waiting_on',
  'decision_needed',
  'follow_up',
  'commitment',
  'deadline',
  'blocked',
  'needs_classification',
];

export type OpenLoopState = 'open' | 'waiting' | 'blocked' | 'deferred' | 'resolved' | 'superseded';

/**
 * The states a PERSON (through `resolve_open_loop`) may set, and therefore the
 * enum the tool schema spreads rather than retypes.
 *
 * `waiting` and `blocked` are the finding's own vocabulary — they describe what
 * the evidence says — so a user does not set them by hand; `superseded` belongs
 * to the supersession path. A hand-typed enum in `toolSchemas` is exactly how
 * the register schemas came to advertise values no page could render.
 *
 * (The full six-state vocabulary lives in Rust, which is the table's owner;
 * this constant is the USER-facing subset the schema needs, so there is no
 * second full copy to drift.)
 */
export const OPEN_LOOP_USER_STATES = ['resolved', 'deferred', 'open'] as const;

/** Terminal, and NOT the inverse of open: `deferred` is live-but-held. */
export const OPEN_LOOP_TERMINAL_STATES: readonly OpenLoopState[] = ['resolved', 'superseded'];

export function isOpenLoop(loop: Pick<AssistantOpenLoop, 'state'>): boolean {
  return !OPEN_LOOP_TERMINAL_STATES.includes(String(loop.state) as OpenLoopState);
}

/** Who owns the next step. `user` is Gunnar; `them` is the other party. */
export type LoopOwner = 'user' | 'them' | 'unknown';

export const LOOP_OWNERS: readonly LoopOwner[] = ['user', 'them', 'unknown'];

export interface ValidatedLoop {
  kind: OpenLoopKind;
  owner: LoopOwner;
  dueText?: string;
  /** The app-resolved due date, when the phrase was a specific day. */
  dueDate?: { iso: string; ms: number } | null;
}

/**
 * Read the loop off a raw finding, or null when it is absent or unusable.
 *
 * An unrecognised KIND drops the loop entirely (an unrenderable attention item
 * is worse than none, and coercing it would silently mean something else). An
 * unrecognised OWNER degrades to `unknown` — the loop is still real; only its
 * ownership is unstated. A due phrase that cannot be resolved to a specific day
 * keeps its text but carries no date, because an invented deadline on a
 * contractual project is worse than no deadline.
 */
export function readFindingLoop(
  raw: CommunicationFinding,
  referenceMs: number,
): ValidatedLoop | null {
  const loop = (raw as any)?.loop;
  if (!loop || typeof loop !== 'object') return null;
  const kind = String((loop as any).kind ?? '').trim();
  if (!(OPEN_LOOP_KINDS as readonly string[]).includes(kind)) return null;
  const ownerRaw = String((loop as any).owner ?? 'unknown').trim();
  const owner: LoopOwner = (LOOP_OWNERS as readonly string[]).includes(ownerRaw)
    ? (ownerRaw as LoopOwner)
    : 'unknown';
  const dueText = String((loop as any).dueText ?? '').trim();
  let dueDate: { iso: string; ms: number } | null = null;
  if (dueText) {
    const resolved = resolveCommunicationDate(dueText, referenceMs);
    if (resolved && resolved.precision === 'day' && Number.isFinite(resolved.ms)) {
      dueDate = { iso: resolved.iso, ms: resolved.ms };
    }
  }
  return { kind: kind as OpenLoopKind, owner, dueText: dueText || undefined, dueDate };
}

/** Which loops are worth the user's attention: live, and not deferred. */
export function activeLoops(loops: AssistantOpenLoop[]): AssistantOpenLoop[] {
  return loops.filter((l) => isOpenLoop(l) && l.state !== 'deferred');
}

/** Loops for one project, or the whole portfolio, newest evidence first. */
export async function listOpenLoops(options: {
  projectId?: string;
  includeTerminal?: boolean;
  limit?: number;
} = {}): Promise<AssistantOpenLoop[]> {
  try {
    return (
      (await ipc.assistantOpenLoop.list({
        projectId: options.projectId,
        includeTerminal: options.includeTerminal,
        limit: options.limit,
      })) ?? []
    );
  } catch (e) {
    appWarn('[Assistant]', 'Could not load open loops', { error: String(e) });
    return [];
  }
}

export interface UpsertOpenLoopInput {
  projectId?: string;
  kind: OpenLoopKind;
  state?: OpenLoopState;
  summary: string;
  detail?: string;
  ownerKind?: LoopOwner;
  ownerContactId?: string;
  ownerName?: string;
  waitingOnContactId?: string;
  waitingOnName?: string;
  dueAt?: number;
  canonicalEntityType?: string;
  canonicalEntityId?: string;
  sourceKind?: 'communication' | 'activity' | 'proposal' | 'task' | 'user' | 'analysis';
  sourceId: string;
  sourceQuote?: string;
  sourceAt?: number;
  dedupeKey: string;
}

/**
 * The dedupe identity. Occurrence-scoped on purpose: the same evidence is one
 * row however often it is analysed, and the same obligation stated in a NEW
 * message is honestly a new occurrence.
 *
 * The `discriminator` (a short, normalised slice of the finding's own excerpt)
 * is what keeps TWO same-kind obligations inside ONE message as two rows whose
 * summaries and quotes agree; without it they collapsed into one row whose
 * summary came from the second finding and whose evidence came from the first.
 */
export function openLoopDedupeKey(input: {
  projectId?: string;
  kind: OpenLoopKind;
  sourceId: string;
  /** The finding's excerpt, when two same-kind loops must stay distinct. */
  evidence?: string;
}): string {
  const discriminator = input.evidence
    ? String(input.evidence)
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 40)
    : '';
  return [input.projectId ?? '', input.kind, input.sourceId, discriminator].join('|');
}

export async function upsertOpenLoop(input: UpsertOpenLoopInput): Promise<AssistantOpenLoop | null> {
  if (!input.sourceId || !input.summary.trim()) {
    // No evidence, no loop. This is the write policy, in code.
    return null;
  }
  try {
    return await ipc.assistantOpenLoop.upsert(input as unknown as Record<string, unknown>);
  } catch (e) {
    appWarn('[Assistant]', 'An open loop was not stored', {
      kind: input.kind,
      sourceId: input.sourceId,
      reason: String(e),
    });
    return null;
  }
}

export async function resolveOpenLoop(
  id: string,
  data: { state: OpenLoopState; note?: string; sourceId?: string },
): Promise<AssistantOpenLoop | null> {
  try {
    return await ipc.assistantOpenLoop.update(id, {
      state: data.state,
      resolutionNote: data.note,
      resolutionSourceId: data.sourceId,
    });
  } catch (e) {
    appWarn('[Assistant]', 'An open loop was not updated', { id, error: String(e) });
    return null;
  }
}

/**
 * Create loops from a validated analysis. Called by the pipeline, never by the
 * model: every field here is derived from the finding that survived validation.
 *
 * Only findings WITHOUT an action produce a loop — a finding that raised a
 * proposal is representable by the canonical register the proposal will write.
 */
export async function createLoopsFromFindings(input: {
  communication: {
    id: string;
    projectId?: string | null;
    timestamp: number;
    senderName: string;
    senderEmail: string;
    threadId?: string;
  };
  findings: Array<{
    finding: CommunicationFinding;
    certainty: Certainty;
    evidence: string;
    entityType?: string;
    entityId?: string;
    hasAction: boolean;
    loop: ValidatedLoop | null;
  }>;
}): Promise<AssistantOpenLoop[]> {
  const created: AssistantOpenLoop[] = [];
  const { communication } = input;

  for (const row of input.findings) {
    if (!row.loop || row.hasAction) continue;
    const loop = row.loop;
    // NEVER store a hedged obligation as a firm one: the whole release hinges on
    // "We expect to send Friday" not becoming "Delivery confirmed Friday".
    if (row.certainty === 'watch' || row.certainty === 'uncertain') continue;

    const ownerName =
      loop.owner === 'user' ? 'Gunnar' : loop.owner === 'them' ? communication.senderName : '';
    const summary = shortSummary(row.evidence);
    const stored = await upsertOpenLoop({
      projectId: communication.projectId ?? undefined,
      kind: loop.kind,
      state: loop.kind === 'waiting_on' ? 'waiting' : 'open',
      summary,
      detail: row.evidence.slice(0, 400),
      ownerKind: loop.owner,
      ownerName,
      waitingOnContactId: undefined,
      waitingOnName: loop.owner === 'them' ? communication.senderName : '',
      dueAt: loop.dueDate?.ms,
      canonicalEntityType: row.entityType ?? '',
      canonicalEntityId: row.entityId ?? '',
      sourceKind: 'communication',
      sourceId: communication.id,
      sourceQuote: row.evidence.slice(0, 400),
      sourceAt: communication.timestamp,
      dedupeKey: openLoopDedupeKey({
        projectId: communication.projectId ?? undefined,
        kind: loop.kind,
        sourceId: communication.id,
        evidence: row.evidence,
      }),
    });
    if (stored) created.push(stored);
  }

  return created;
}

/** One line of the excerpt, bounded — the loop's heading. */
function shortSummary(evidence: string): string {
  const flat = String(evidence ?? '').replace(/\s+/g, ' ').trim();
  if (flat.length <= 120) return flat;
  return `${flat.slice(0, 117)}…`;
}

/**
 * A later message in the SAME thread from the party being waited on ends the
 * wait. Deterministic: the evidence is "they replied in this conversation".
 *
 * Returns the loops that should now be resolved, with the resolving
 * communication's id — the caller writes the state.
 */
export function waitingLoopsResolvedBy(
  loops: Array<AssistantOpenLoop & { sourceThreadId?: string }>,
  arrival: { threadId: string; senderName: string; senderEmail: string; timestamp: number; communicationId: string },
): Array<{ loop: AssistantOpenLoop; evidenceId: string }> {
  if (!arrival.threadId) return [];
  return loops
    .filter((l) => isOpenLoop(l) && l.kind === 'waiting_on')
    .filter((l) => {
      // The SAME conversation, a DIFFERENT message — the reply, not the request.
      if (l.sourceId === arrival.communicationId) return false;
      if (String(l.sourceThreadId ?? '') !== arrival.threadId) return false;
      // And genuinely LATER than the request: an earlier message in the thread
      // did not answer anything.
      if (Number(l.sourceAt) > 0 && arrival.timestamp <= Number(l.sourceAt)) return false;
      const waited = (l.waitingOnName ?? '').trim();
      if (waited.length < 3 || arrival.senderName.trim().length < 3) return false;
      // Token equality via the identity module — NEVER substring containment,
      // which resolves a wait on "Anna" when "Jóhanna" replies in the thread.
      return personNamesLikelySame(waited, arrival.senderName);
    })
    .map((l) => ({ loop: l, evidenceId: arrival.communicationId }));
}

/**
 * Resolve loops that a canonical row has finished.
 *
 * The loop is a pointer; when the row it points at reaches a terminal state the
 * obligation is genuinely done — and this is the "meeting commitment → canonical
 * Task completed" resolution the release asks for. Only TERMINAL states
 * resolve: `archived` is not `done` (`taskStatus.ts`), and a risk being
 * mitigated is still a risk (`riskStatus.ts`).
 */
export async function reconcileLoopsWithCanonicalState(projectId?: string): Promise<number> {
  const loops = await listOpenLoops({ projectId, limit: 100 });
  let resolved = 0;
  for (const loop of loops) {
    const type = String(loop.canonicalEntityType ?? '');
    const id = String(loop.canonicalEntityId ?? '');
    if (!type || !id) continue;
    let terminal = false;
    let label = '';
    try {
      if (type === 'rfi') {
        const row = await ipc.rfi.get(id);
        // Answered or terminal — named POSITIVELY. `!isAwaitingResponse` also
        // read an UNRECOGNISED status as finished, the fail-open direction
        // `rfiStatus.ts` forbids ("an unknown status lands here rather than
        // being dropped"); an unknown one now keeps the loop open.
        const rfi = row as unknown as { status: string; answeredAt?: number | null };
        terminal = !!row && (isTerminalRfiStatus(rfi.status) || isAnsweredRfi(rfi));
        label = `RFI ${(row as any)?.rfiNo ?? id} is ${(row as any)?.status}`;
      } else if (type === 'task') {
        const row = await ipc.task.get(id);
        terminal = !!row && isTerminalStatus(String((row as any).status ?? ''));
        label = `task "${(row as any)?.title ?? id}" is ${(row as any)?.status}`;
      } else if (type === 'risk') {
        const row = await ipc.risk.get(id);
        terminal = !!row && isClosedRisk(row as unknown as { status: string });
        label = `risk "${(row as any)?.title ?? id}" is ${(row as any)?.status}`;
      } else if (type === 'deliverable') {
        // `deliverable` is a first-class EntityType and loop creation stores it
        // verbatim — without this branch a deliverable-linked loop stayed open
        // for ever after `delivered`/`approved`/`cancelled`, contradicting the
        // module's own contract.
        const row = (await tauriAdapter.invoke<any>('deliverable_get', { id })) as any;
        terminal = !!row && !isOpenDeliverable({ status: String(row.status ?? '') });
        label = `deliverable "${row?.title ?? id}" is ${row?.status}`;
      } else {
        // An entity kind this reconciler cannot judge is NOT a silent pass —
        // the loop stays open (safe), but the omission is visible in the log.
        appWarn('[Assistant]', 'Open-loop reconciliation does not know this entity type', {
          loopId: loop.id,
          entityType: type,
        });
        continue;
      }
    } catch {
      // A row that cannot be read is NOT evidence of completion.
      continue;
    }
    if (!terminal) continue;
    const updated = await resolveOpenLoop(loop.id, { state: 'resolved', note: label, sourceId: id });
    if (updated) resolved += 1;
  }
  return resolved;
}

/**
 * The compact block injected into the assistant context (bounded by caller).
 *
 * ONE ROW PER LOOP, and every row is the application's grammar: `- [<kind>]`
 * opens it, `[id:…]` names the canonical row. A loop's SUMMARY and its
 * `sourceQuote` are derived from a message — untrusted text — so they go
 * through the ONE encoding contract (`evidence/serialize.ts`) exactly as the
 * evidence bundle's own open-loop line does. Raw, a summary carrying a newline
 * forged a second `- [waiting_on] …` row and an `[id:rfi-031]` marker the
 * application never emitted, in a block that ships on every chat turn.
 * `kind` is validated against `OPEN_LOOP_KINDS` and the canonical entity
 * type/id are the app's own, so those stay structural.
 */
export function renderOpenLoopsForContext(
  loops: AssistantOpenLoop[],
  projectNames: Map<string, string>,
  limit = 6,
): string {
  const rows = activeLoops(loops).slice(0, limit);
  if (rows.length === 0) return '';
  const lines = rows.map((l) => {
    const project = l.projectId ? encodeEvidenceValue(projectNames.get(l.projectId), 80) : '';
    const owner = l.ownerName ? `, owner ${encodeEvidenceValue(l.ownerName, 80)}` : '';
    const waiting = l.waitingOnName ? `, waiting on ${encodeEvidenceValue(l.waitingOnName, 80)}` : '';
    const due = l.dueAt ? `, due ${new Date(Number(l.dueAt)).toISOString().slice(0, 10)}` : '';
    const entity = l.canonicalEntityId ? `, about ${l.canonicalEntityType}:${l.canonicalEntityId}` : '';
    const quote = l.sourceQuote ? ` — "${encodeEvidenceValue(l.sourceQuote, 120)}"` : '';
    return `- [${l.kind}] ${encodeEvidenceValue(l.summary, 220)}${
      project ? ` (${project})` : ''
    }${owner}${waiting}${due}${entity} [id:${l.id}]${quote}`;
  });
  return lines.join('\n');
}
