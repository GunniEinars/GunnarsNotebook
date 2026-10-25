/**
 * B3 INTERFACE — meeting-minute extraction PROPOSALS. Contract only.
 *
 * Phase 5 asked for the interface by which future meeting-minute extraction can
 * propose new tasks, task updates, decisions, risks/RFIs and milestone impact —
 * WITHOUT implementing extraction or publishing.
 *
 * THIS MODULE EXECUTES NOTHING. There is no extractor, no tool, no IPC write and
 * no automatic application. It defines the shape, the validation rules and the
 * deduplication rules a future B3 extractor must satisfy. The safe path is
 * already determined by the frozen architecture:
 *
 *   bounded extraction → a durable PROPOSAL → human approval → the ONE
 *   `toolExecutor` → the existing authority/envelope/lifecycle gates →
 *   `wasApplied()` → read-back
 *
 * RULES THAT MAKE THE CONTRACT SAFE
 *
 *   • Evidence is a VERBATIM quote from one meeting item, and validation proves
 *     the quote is actually present in the supplied item text. A paraphrase is
 *     not evidence.
 *   • The model never invents a consequential value. A due date, owner or
 *     status in an update must carry its own verbatim `fieldEvidence` quote.
 *   • A hedged statement may be stored as information but may NOT be applied.
 *   • A decision and a milestone impact are REPORT-ONLY in B3: no canonical
 *     decision store and no automatic milestone-date change exist, and inventing
 *     one here would be exactly the schema expansion B2 refused.
 *   • Every proposal requires explicit human approval and is addressed by a
 *     canonical (project-scoped) target the APP resolved, never by a model id.
 *   • Deduplication is structural, not prose-based: the same value said twice
 *     is one proposal; a different value for the same target/field supersedes
 *     the earlier pending proposal.
 */

export const MEETING_PROPOSAL_KINDS = [
  'create_task',
  'update_task',
  'create_risk',
  'create_rfi',
  'record_decision',
  'milestone_impact',
] as const;

export type MeetingProposalKind = (typeof MEETING_PROPOSAL_KINDS)[number];

export type ProposalCertainty = 'confirmed' | 'likely' | 'hedged';

export interface MeetingProposalSource {
  /** Canonical `meeting_minutes` row id, resolved by the app. */
  meetingId: string;
  /** The item's own id (`MeetingItem.id`) or a stable item number. */
  itemId: string;
  /** VERBATIM text from the item; validation proves it is present. */
  quote: string;
}

export interface MeetingProposalTarget {
  type: 'task' | 'risk' | 'rfi' | 'deliverable' | 'coordination_milestone';
  /** Required for every `update_*` and for `milestone_impact`. */
  id?: string;
  /** Human label, for the approval card only. Never used to resolve the row. */
  label?: string;
}

export interface MeetingProposal {
  /** App-assigned id. A model-supplied id is ignored by the future executor. */
  id: string;
  kind: MeetingProposalKind;
  /** Canonical project id, bound by the app before extraction. */
  projectId: string;
  source: MeetingProposalSource;
  target?: MeetingProposalTarget;
  /** Canonical field values. Only fields the kind permits. */
  payload: Record<string, unknown>;
  /** A quote proving each consequential payload field, keyed by field name. */
  fieldEvidence?: Record<string, string>;
  certainty: ProposalCertainty;
  /** Always true; a proposal is a decision point, never an action. */
  requiresApproval: true;
  /** `toolExecutor` for an applicable proposal; `none` for report-only. */
  applyPath: 'toolExecutor' | 'none';
  /** Always false. There is no automatic application path. */
  mayAutoApply: false;
  createdAt: number;
  status: 'proposed';
}

export interface ProposalValidationContext {
  /** The item text the quote must be found in, keyed by `source.itemId` (or meeting id). */
  itemTextByItemId: Record<string, string>;
  /** The project the app resolved for this extraction. */
  projectId: string;
}

export type ProposalValidation =
  | { ok: true }
  | { ok: false; reason: string };

/** Kinds that report information and can never be applied by B3. */
export const REPORT_ONLY_KINDS: ReadonlySet<MeetingProposalKind> = new Set([
  'record_decision',
  'milestone_impact',
]);

const APPLICABLE_KINDS: ReadonlySet<MeetingProposalKind> = new Set([
  'create_task',
  'update_task',
  'create_risk',
  'create_rfi',
]);

const CONSEQUENTIAL_FIELDS = new Set([
  'dueDate',
  'startDate',
  'assignee',
  'owner',
  'status',
  'priority',
  'dates',
]);

function isKind(value: string): value is MeetingProposalKind {
  return (MEETING_PROPOSAL_KINDS as readonly string[]).includes(value);
}

function nonEmpty(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function normalizeValue(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value.trim().replace(/\s+/g, ' ').toLowerCase();
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

/**
 * The structural identity of a proposal. A value said twice is one proposal;
 * a different value is a different key (and supersedes the earlier one).
 */
export function proposalDedupeKey(proposal: MeetingProposal): string {
  const target = proposal.target;
  const targetPart = target ? `${target.type}:${nonEmpty(target.id)}` : 'new';
  if (proposal.kind === 'update_task') {
    const fields = Object.keys(proposal.payload)
      .sort()
      .map((key) => `${key}=${normalizeValue(proposal.payload[key])}`)
      .join('&');
    return `meeting|${proposal.kind}|${targetPart}|${fields}`;
  }
  if (proposal.kind === 'create_task') {
    return `meeting|${proposal.kind}|${normalizeValue(proposal.payload.title)}`;
  }
  if (proposal.kind === 'create_risk') {
    return `meeting|${proposal.kind}|${normalizeValue(proposal.payload.title)}`;
  }
  if (proposal.kind === 'create_rfi') {
    return `meeting|${proposal.kind}|${normalizeValue(proposal.payload.subject)}`;
  }
  return `meeting|${proposal.kind}|${targetPart}|${normalizeValue(proposal.payload.text ?? proposal.payload.impact)}`;
}

/** The identity a NEW value for the same target/field supersedes. */
export function proposalSupersedeKey(proposal: MeetingProposal): string {
  const target = proposal.target;
  return `meeting|${proposal.kind}|${target ? `${target.type}:${nonEmpty(target.id)}` : 'new'}`;
}

function quotePresent(quote: string, text: string): boolean {
  const q = quote.trim();
  if (!q) return false;
  return text.includes(q);
}

export function validateMeetingProposal(
  proposal: MeetingProposal,
  context: ProposalValidationContext
): ProposalValidation {
  if (!isKind(proposal.kind)) return { ok: false, reason: 'unknown proposal kind' };
  if (!nonEmpty(proposal.projectId)) return { ok: false, reason: 'projectId is required' };
  if (nonEmpty(proposal.projectId) !== nonEmpty(context.projectId)) {
    return { ok: false, reason: 'the proposal is bound to a different project' };
  }
  if (proposal.requiresApproval !== true || proposal.mayAutoApply !== false) {
    return { ok: false, reason: 'a proposal must require approval and must never auto-apply' };
  }
  if (proposal.status !== 'proposed') {
    return { ok: false, reason: 'only a proposed row can be validated' };
  }
  if (REPORT_ONLY_KINDS.has(proposal.kind) && proposal.applyPath !== 'none') {
    return { ok: false, reason: 'this kind is report-only and has no apply path' };
  }
  if (APPLICABLE_KINDS.has(proposal.kind) && proposal.applyPath !== 'toolExecutor') {
    return { ok: false, reason: 'an applicable proposal must go through toolExecutor' };
  }

  if (!nonEmpty(proposal.source.meetingId)) {
    return { ok: false, reason: 'the source meeting id is required' };
  }
  if (!nonEmpty(proposal.source.itemId)) {
    return { ok: false, reason: 'the source item id is required' };
  }
  const itemText =
    context.itemTextByItemId[nonEmpty(proposal.source.itemId)] ??
    context.itemTextByItemId[nonEmpty(proposal.source.meetingId)] ??
    '';
  if (!quotePresent(proposal.source.quote, itemText)) {
    return { ok: false, reason: 'the source quote is not present in the meeting item' };
  }

  if (proposal.certainty === 'hedged' && APPLICABLE_KINDS.has(proposal.kind)) {
    return {
      ok: false,
      reason: 'a hedged statement may be reported as information but may not become an applicable proposal',
    };
  }

  if (proposal.kind === 'update_task') {
    if (!proposal.target?.id) return { ok: false, reason: 'an update needs a resolved target id' };
    if (Object.keys(proposal.payload).length === 0) {
      return { ok: false, reason: 'an update needs at least one field' };
    }
    for (const field of Object.keys(proposal.payload)) {
      if (!CONSEQUENTIAL_FIELDS.has(field)) continue;
      const evidence = proposal.fieldEvidence?.[field];
      if (!evidence || !quotePresent(evidence, itemText)) {
        return {
          ok: false,
          reason: `"${field}" needs a verbatim evidence quote from the meeting item`,
        };
      }
    }
  }

  if (proposal.kind === 'create_task' && !nonEmpty(proposal.payload.title)) {
    return { ok: false, reason: 'a task proposal needs a title' };
  }
  if (proposal.kind === 'create_risk' && !nonEmpty(proposal.payload.title)) {
    return { ok: false, reason: 'a risk proposal needs a title' };
  }
  if (proposal.kind === 'create_rfi' && !nonEmpty(proposal.payload.subject)) {
    return { ok: false, reason: 'an RFI proposal needs a subject' };
  }
  if (proposal.kind === 'record_decision' && !nonEmpty(proposal.payload.text)) {
    return { ok: false, reason: 'a decision proposal needs the decision text' };
  }
  if (proposal.kind === 'milestone_impact') {
    if (!proposal.target?.id) {
      return { ok: false, reason: 'a milestone impact needs a resolved milestone/deliverable id' };
    }
    if (!nonEmpty(proposal.payload.impact)) {
      return { ok: false, reason: 'a milestone impact needs the impact description' };
    }
  }

  return { ok: true };
}

export interface ProposalDedupeResult {
  accepted: MeetingProposal[];
  duplicates: Array<{ proposal: MeetingProposal; duplicateOf: string }>;
  superseded: Array<{ proposal: MeetingProposal; supersededBy: string }>;
  rejected: Array<{ proposal: MeetingProposal; reason: string }>;
}

/**
 * Deduplicate a batch. Input order is the extraction order (oldest source
 * first); a later proposal with the same target/field but a different value
 * supersedes the earlier one, and the earlier one carries `supersededBy`.
 */
export function dedupeMeetingProposals(
  proposals: MeetingProposal[],
  context: ProposalValidationContext
): ProposalDedupeResult {
  const accepted: MeetingProposal[] = [];
  const duplicates: ProposalDedupeResult['duplicates'] = [];
  const superseded: ProposalDedupeResult['superseded'] = [];
  const rejected: ProposalDedupeResult['rejected'] = [];
  const byKey = new Map<string, MeetingProposal>();
  const bySupersedeKey = new Map<string, MeetingProposal>();

  for (const proposal of proposals) {
    const validation = validateMeetingProposal(proposal, context);
    if (!validation.ok) {
      rejected.push({ proposal, reason: validation.reason });
      continue;
    }
    const key = proposalDedupeKey(proposal);
    const existing = byKey.get(key);
    if (existing) {
      duplicates.push({ proposal, duplicateOf: existing.id });
      continue;
    }
    const supersedeKey = proposalSupersedeKey(proposal);
    const previous = bySupersedeKey.get(supersedeKey);
    if (previous && previous.kind === proposal.kind && proposal.kind === 'update_task') {
      superseded.push({ proposal: previous, supersededBy: proposal.id });
      const index = accepted.indexOf(previous);
      if (index >= 0) accepted.splice(index, 1);
    }
    byKey.set(key, proposal);
    bySupersedeKey.set(supersedeKey, proposal);
    accepted.push(proposal);
  }

  return { accepted, duplicates, superseded, rejected };
}
