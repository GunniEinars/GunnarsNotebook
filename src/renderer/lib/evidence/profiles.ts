/**
 * WORK-PRODUCT PROFILES — how much attention each evidence type gets, per
 * kind of work product.
 *
 * One shared ranking system with bounded per-type weights, deliberately not
 * one bespoke pipeline per artifact type. A profile decides:
 *
 *   • the fixed section ORDER;
 *   • each type's base weight, GUARANTEED row count (anti-starvation) and cap;
 *   • how strongly recency counts, and over what window;
 *   • for a weekly report, the change window that makes it "weekly".
 *
 * The weights are small integers on purpose: the differences that matter are
 * "this type is central to this work product" versus "this type is background",
 * and everything between is decided by the row's own facts (materiality, state,
 * dates, semantic overlap), not by tuning.
 */

import type { EvidenceProfile, EvidenceProfileId, EvidenceSourceType, EvidenceTypePolicy } from './types';

/** The default section titles, shared across profiles. */
export const DEFAULT_SECTION_TITLES: Record<EvidenceSourceType, string> = {
  task: 'Open tasks',
  risk: 'Open risks',
  rfi: 'RFIs awaiting a response',
  deliverable: 'Deliverables not yet issued',
  event: 'Upcoming calendar items',
  meeting_minutes: 'Recent meeting minutes',
  communication: 'Recent correspondence',
  note: 'Project notes (a decision is a saved note, not a formal approval)',
  open_loop: 'Unresolved items (open loops)',
  document: 'Project documents (an excerpt means it was read; a name alone is not a source)',
  material: 'Material supplied in this request',
  attachment:
    'Email attachments the request asked about (the file\'s own words - evidence, not project state)',
  // Stage 6 — durable user memory. Rendered as the user's remembered claim,
  // never as project truth. Live wiring into artifact evidence is Phase 7.
  assertion: 'Remembered by the user (durable user memory, not project truth)',
};

const DAY = 86_400_000;

function policy(
  type: EvidenceSourceType,
  weight: number,
  minRows: number,
  maxRows: number,
  extra: Partial<EvidenceTypePolicy> = {}
): [EvidenceSourceType, EvidenceTypePolicy] {
  return [type, { weight, minRows, maxRows, sectionTitle: DEFAULT_SECTION_TITLES[type], ...extra }];
}

/** The profile ids — one per artifact type the product offers, plus focused chat. */
export const EVIDENCE_PROFILE_IDS: readonly EvidenceProfileId[] = [
  'execution_plan',
  'risk_review',
  'meeting_agenda',
  'meeting_minutes',
  'weekly_report',
  'rfi_review',
  'project_brief',
  'decision_summary',
  'checklist',
  'freeform_professional',
  'focused_question',
  'project_analysis',
];

/**
 * Artifact type → profile. The artifact types are the ONE vocabulary in
 * `artifacts/blocks.ts`; anything unrecognised gets the balanced profile
 * rather than no evidence at all.
 */
export function profileForArtifactType(artifactType: string): EvidenceProfileId {
  switch (artifactType) {
    case 'execution_plan':
    case 'risk_review':
    case 'meeting_agenda':
    case 'meeting_minutes':
    case 'weekly_report':
    case 'rfi_review':
    case 'project_brief':
    case 'decision_summary':
    case 'checklist':
      return artifactType;
    default:
      return 'freeform_professional';
  }
}

export const EVIDENCE_PROFILES: Record<EvidenceProfileId, EvidenceProfile> = {
  execution_plan: {
    id: 'execution_plan',
    order: ['rfi', 'risk', 'task', 'deliverable', 'open_loop', 'meeting_minutes', 'communication', 'event', 'document'],
    types: Object.fromEntries([
      policy('rfi', 10, 2, 12),
      policy('risk', 9, 2, 8),
      policy('task', 9, 3, 16),
      policy('deliverable', 8, 1, 8),
      policy('open_loop', 9, 1, 8),
      policy('meeting_minutes', 7, 1, 4),
      policy('communication', 6, 1, 6),
      policy('event', 5, 0, 6),
      policy('document', 4, 0, 6),
    ]) as EvidenceProfile['types'],
    recencyWeight: 0.5,
    recencyWindowMs: 30 * DAY,
  },

  risk_review: {
    id: 'risk_review',
    order: ['risk', 'rfi', 'open_loop', 'communication', 'task', 'meeting_minutes', 'deliverable', 'event'],
    types: Object.fromEntries([
      policy('risk', 14, 3, 12, { materialityWeight: 1.2 }),
      policy('rfi', 10, 2, 10),
      policy('open_loop', 10, 1, 8),
      policy('communication', 7, 1, 6),
      policy('task', 5, 1, 8),
      policy('meeting_minutes', 6, 0, 3),
      policy('deliverable', 4, 0, 4),
      policy('event', 3, 0, 4),
    ]) as EvidenceProfile['types'],
    recencyWeight: 0.3,
    recencyWindowMs: 60 * DAY,
  },

  meeting_agenda: {
    id: 'meeting_agenda',
    order: ['open_loop', 'task', 'rfi', 'meeting_minutes', 'event', 'communication', 'risk', 'deliverable'],
    types: Object.fromEntries([
      policy('open_loop', 12, 2, 10, { openBoost: 4 }),
      policy('task', 9, 2, 14),
      policy('rfi', 10, 2, 10),
      policy('meeting_minutes', 8, 1, 3),
      policy('event', 7, 1, 6),
      policy('communication', 6, 1, 6),
      policy('risk', 6, 0, 6),
      policy('deliverable', 5, 0, 5),
    ]) as EvidenceProfile['types'],
    recencyWeight: 0.6,
    recencyWindowMs: 21 * DAY,
  },

  meeting_minutes: {
    id: 'meeting_minutes',
    order: ['communication', 'meeting_minutes', 'open_loop', 'task', 'event', 'rfi', 'risk', 'deliverable'],
    types: Object.fromEntries([
      policy('communication', 10, 1, 8),
      policy('meeting_minutes', 10, 1, 4),
      policy('open_loop', 9, 1, 8),
      policy('task', 8, 1, 10),
      policy('event', 7, 1, 4),
      policy('rfi', 6, 0, 8),
      policy('risk', 6, 0, 6),
      policy('deliverable', 5, 0, 5),
    ]) as EvidenceProfile['types'],
    recencyWeight: 0.8,
    recencyWindowMs: 14 * DAY,
  },

  weekly_report: {
    id: 'weekly_report',
    order: ['task', 'risk', 'rfi', 'deliverable', 'note', 'open_loop', 'communication', 'meeting_minutes', 'event', 'document'],
    types: Object.fromEntries([
      // The weekly report is the ONE profile where recency decides most of the
      // order: "what changed this week" is the question.
      policy('task', 10, 2, 16, { sectionTitle: 'Tasks open or changed in the last 7 days' }),
      policy('risk', 9, 1, 8),
      policy('rfi', 9, 1, 10),
      policy('deliverable', 8, 1, 8),
      // Decisions recorded this week are a report section, not hidden context.
      policy('note', 8, 0, 6),
      // Unresolved items belong in a weekly report — "what is still owed" is
      // half of what the reader is looking for. This profile was the only one
      // of the eleven that did not name `open_loop` at all, so the type was
      // never even COLLECTED for a weekly report and the corpus's own
      // `l-decision` label was structurally unreachable rather than outranked.
      policy('open_loop', 8, 1, 6),
      policy('communication', 7, 1, 6),
      policy('meeting_minutes', 7, 0, 4),
      policy('event', 5, 0, 5),
      policy('document', 3, 0, 4),
    ]) as EvidenceProfile['types'],
    recencyWeight: 2.5,
    recencyWindowMs: 14 * DAY,
    changeWindowMs: 7 * DAY,
  },

  rfi_review: {
    id: 'rfi_review',
    order: ['rfi', 'communication', 'task', 'risk', 'deliverable', 'meeting_minutes', 'open_loop', 'document'],
    types: Object.fromEntries([
      policy('rfi', 14, 3, 14),
      // Correspondence is WHERE an RFI answer arrives; the anchor pulls it in.
      policy('communication', 10, 1, 8),
      policy('task', 6, 0, 8),
      policy('risk', 7, 0, 6),
      policy('deliverable', 6, 0, 6),
      policy('meeting_minutes', 5, 0, 3),
      policy('open_loop', 5, 0, 6),
      policy('document', 4, 0, 6),
    ]) as EvidenceProfile['types'],
    recencyWeight: 0.4,
    recencyWindowMs: 45 * DAY,
  },

  project_brief: {
    id: 'project_brief',
    order: ['task', 'risk', 'rfi', 'deliverable', 'communication', 'note', 'meeting_minutes', 'event', 'open_loop', 'document'],
    types: Object.fromEntries([
      policy('task', 9, 2, 14),
      policy('risk', 9, 1, 8),
      policy('rfi', 9, 1, 10),
      policy('deliverable', 8, 1, 8),
      policy('communication', 6, 0, 5),
      // A project's own recorded decisions are primary evidence for a brief,
      // not background. The candidate renders as a saved NOTE, never as an
      // approval.
      policy('note', 9, 0, 8),
      policy('meeting_minutes', 6, 0, 3),
      policy('event', 5, 0, 5),
      policy('open_loop', 6, 0, 6),
      policy('document', 4, 0, 6),
    ]) as EvidenceProfile['types'],
    recencyWeight: 0.6,
    recencyWindowMs: 30 * DAY,
  },

  decision_summary: {
    id: 'decision_summary',
    order: ['note', 'meeting_minutes', 'communication', 'open_loop', 'task', 'rfi', 'risk', 'deliverable', 'event'],
    types: Object.fromEntries([
      policy('note', 13, 1, 12),
      policy('meeting_minutes', 11, 1, 5),
      policy('communication', 9, 1, 8),
      policy('open_loop', 8, 1, 8),
      policy('task', 7, 1, 10),
      policy('rfi', 6, 0, 8),
      policy('risk', 6, 0, 6),
      policy('deliverable', 5, 0, 5),
      policy('event', 4, 0, 4),
    ]) as EvidenceProfile['types'],
    recencyWeight: 1.0,
    recencyWindowMs: 30 * DAY,
  },

  checklist: {
    id: 'checklist',
    order: ['task', 'open_loop', 'deliverable', 'rfi', 'risk', 'meeting_minutes'],
    types: Object.fromEntries([
      policy('task', 12, 3, 20),
      policy('open_loop', 9, 1, 8),
      policy('deliverable', 8, 1, 8),
      policy('rfi', 7, 0, 8),
      policy('risk', 7, 0, 6),
      policy('meeting_minutes', 5, 0, 2),
    ]) as EvidenceProfile['types'],
    recencyWeight: 0.5,
    recencyWindowMs: 21 * DAY,
  },

  freeform_professional: {
    id: 'freeform_professional',
    order: ['task', 'risk', 'rfi', 'deliverable', 'note', 'communication', 'meeting_minutes', 'open_loop', 'event', 'document'],
    types: Object.fromEntries([
      policy('task', 9, 2, 14),
      policy('risk', 8, 1, 8),
      policy('rfi', 8, 1, 10),
      policy('deliverable', 7, 1, 8),
      policy('note', 6, 0, 6),
      policy('communication', 6, 0, 6),
      policy('meeting_minutes', 6, 0, 3),
      policy('open_loop', 6, 0, 6),
      policy('event', 4, 0, 5),
      policy('document', 4, 0, 6),
    ]) as EvidenceProfile['types'],
    recencyWeight: 0.6,
    recencyWindowMs: 30 * DAY,
  },

  focused_question: {
    id: 'focused_question',
    order: ['rfi', 'task', 'risk', 'deliverable', 'note', 'communication', 'open_loop', 'meeting_minutes', 'event', 'document'],
    // No reservations: a focused answer is small, and the explicit targets are
    // guaranteed by the must-include rule rather than by a per-type minimum.
    types: Object.fromEntries([
      policy('rfi', 10, 0, 4, { sectionTitle: 'RFIs' }),
      policy('task', 8, 0, 5, { sectionTitle: 'Tasks' }),
      policy('risk', 8, 0, 4),
      policy('deliverable', 7, 0, 4),
      // "What did we decide about X?" is an ordinary focused question, so a
      // relevant saved note must be reachable without a second tool.
      policy('note', 7, 0, 4),
      policy('communication', 8, 0, 5, { sectionTitle: 'Related correspondence' }),
      policy('open_loop', 7, 0, 4),
      policy('meeting_minutes', 6, 0, 3),
      policy('event', 5, 0, 3),
      policy('document', 4, 0, 3),
    ]) as EvidenceProfile['types'],
    recencyWeight: 0.8,
    recencyWindowMs: 60 * DAY,
  },

  /**
   * A broad project status analysis. Registers and recorded facts lead; the
   * project's own documents are a first-class evidence section, not a footnote.
   * Correspondence is deliberately ABSENT: the request is about the project and
   * its Notebook sources, and a mailbox ledger must not crowd out the documents
   * or imply the operator asked about email.
   */
  project_analysis: {
    id: 'project_analysis',
    // Documents sit SECOND: the owner asked what the Notebooks say that the
    // register does not, and a document section ranked last is truncated before
    // the model can cite one. Registers still lead; documents are not a footnote.
    order: ['task', 'document', 'risk', 'meeting_minutes', 'rfi', 'deliverable', 'note', 'open_loop', 'event'],
    types: Object.fromEntries([
      policy('task', 10, 2, 10),
      policy('document', 10, 2, 10, { sectionTitle: 'Project documents (selected excerpts)' }),
      policy('risk', 8, 1, 6),
      policy('meeting_minutes', 8, 1, 3, { sectionTitle: 'Recent meeting minutes' }),
      policy('rfi', 8, 1, 8),
      policy('deliverable', 7, 0, 6),
      policy('note', 6, 0, 4),
      policy('open_loop', 6, 0, 4),
      policy('event', 5, 0, 4),
    ]) as EvidenceProfile['types'],
    recencyWeight: 0.5,
    recencyWindowMs: 45 * DAY,
  },
};

export function profileOf(id: EvidenceProfileId): EvidenceProfile {
  return EVIDENCE_PROFILES[id] ?? EVIDENCE_PROFILES.freeform_professional;
}

/** The type order a profile expects; types it does not name are appended. */
export function orderedTypes(profile: EvidenceProfile): EvidenceSourceType[] {
  const named = profile.order.filter((t) => profile.types[t]);
  const rest = (Object.keys(profile.types) as EvidenceSourceType[]).filter((t) => !named.includes(t));
  return [...named, ...rest];
}
