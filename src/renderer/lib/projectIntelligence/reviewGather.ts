/**
 * ONE ATLAS Increment 1C — the review-mode gather.
 *
 * This is an EXTENSION of the existing `get_project_overview` read, never a
 * parallel collector:
 *
 *   • the project roll-up and the 1B briefing are gathered exactly as before;
 *   • the recorded meeting actions are reconciled against THIS project's tasks
 *     by the pure `review.ts` module;
 *   • the bounded evidence bundle comes from the ONE `buildEvidenceBundle`
 *     (`EVIDENCE_PROFILES.project_brief`), which is already project-scoped,
 *     failure-tolerant, budget-bounded and provenance-carrying.
 *
 * Everything here is read-only. A failed source is an explicit `failed` status
 * with its reason; nothing degrades into an empty register. No model is called.
 */

import { cloudAvailable } from '../aiRouting';
import { buildEvidenceBundle } from '../evidence';
import { dt } from '../deterministicText';
import { ipc } from '../ipc';
import { reconcileMeetingActions, type ReconciliationResult } from './review';
import type {
  OverviewMeetingMinutes,
  OverviewTask,
  ProjectReview,
  ReviewEvidenceSelection,
} from './types';
import type { AtlasActionProposal } from '../bindings';
import type { OutputLanguage } from '../outputLanguage';

/**
 * Evidence budget for a review.
 *
 * MEASURED, not guessed: the review interpretation prompt is the Atlas identity
 * + a bounded rules block (~3.1k chars), this bundle, and a facts digest. At
 * 5,000 characters the whole packet is ≈11k characters ≈2.8k tokens — well
 * inside every configured cloud model's input window, and still small enough
 * that one bundle cannot smuggle a register dump into the prompt. The artifact
 * budget (9,000) is deliberately NOT used: a review of meetings and tasks is
 * narrower than authoring a document from every register.
 *
 * Local turns never send this bundle anywhere (the interpretation is
 * cloud-only), so the local figure exists only to keep the collector work
 * proportionate when the operator is offline.
 */
export const REVIEW_EVIDENCE_BUDGET_CHARS = 5000;
export const REVIEW_EVIDENCE_BUDGET_LOCAL_CHARS = 1800;
/** Bounded deterministic fact digest handed to an authorised interpretation. */
export const REVIEW_FACTS_DIGEST_CHARS = 2400;

export interface GatherProjectReviewInput {
  projectId: string;
  projectName: string;
  tasks: OverviewTask[];
  meetingMinutes: OverviewMeetingMinutes[];
  minutesFailed: boolean;
  minutesError?: string;
  /** The operator's own instruction (used only to rank evidence). */
  requestText: string;
  now: number;
  /** The runtime this evidence may be sent to; `local` never leaves the app. */
  runtime: 'cloud' | 'local';
  /** Reply language for application-authored labels and uncertainty wording. */
  language?: OutputLanguage;
}

function shortError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return Array.from(message).slice(0, 240).join('');
}

async function readMeetingProposals(projectId: string): Promise<{
  proposals: AtlasActionProposal[];
  failed: boolean;
  error?: string;
}> {
  try {
    const rows = await ipc.atlasProposal.list(projectId, undefined, 200, 'meeting');
    if (!Array.isArray(rows)) {
      return { proposals: [], failed: true, error: 'the command did not return a list' };
    }
    return { proposals: rows as AtlasActionProposal[], failed: false };
  } catch (error) {
    return { proposals: [], failed: true, error: shortError(error) };
  }
}

function evidenceSelectionOf(bundle: {
  manifest: Array<{ sourceId: string }>;
  sections: Array<{ key: string; title: string; lines: string[] }>;
  diagnostics: {
    budgetChars: number;
    usedChars: number;
    selectedTotal: number;
    omittedTypes: string[];
    truncatedSections: string[];
    unavailable: string[];
  };
}): ReviewEvidenceSelection {
  const sourceIds: string[] = [];
  for (const entry of bundle.manifest) {
    if (entry.sourceId && !sourceIds.includes(entry.sourceId)) sourceIds.push(entry.sourceId);
  }
  return {
    profile: 'project_brief',
    budgetChars: bundle.diagnostics.budgetChars,
    usedChars: bundle.diagnostics.usedChars,
    selectedTotal: bundle.diagnostics.selectedTotal,
    sourceIds,
    sections: bundle.sections.map((section) => ({
      key: String(section.key),
      title: section.title,
      rows: section.lines.length,
    })),
    omittedTypes: [...bundle.diagnostics.omittedTypes],
    truncatedSections: [...bundle.diagnostics.truncatedSections],
    unavailable: [...bundle.diagnostics.unavailable],
  };
}

export interface ProjectReviewBundle {
  review: ProjectReview;
  /** The rendered evidence text, bounded by the budget above. Empty when unread. */
  evidenceText: string;
  /** The deterministic facts digest for an authorised interpretation. */
  factsDigest: string;
  /** The citation vocabulary: exactly the sources the evidence text contains. */
  sources: Array<{ id: string; type: string; label: string }>;
}

function joinBounded(lines: string[], maxChars: number): string {
  const out: string[] = [];
  let used = 0;
  for (const line of lines) {
    const cost = line.length + 1;
    if (used + cost > maxChars) {
      out.push('… (bounded)');
      break;
    }
    out.push(line);
    used += cost;
  }
  return out.join('\n');
}

function actionLine(item: ProjectReview['items'][number]): string {
  const ref = item.itemNo ? `item ${item.itemNo}` : item.itemRef || 'item';
  const owner = item.owner ? ` — owner ${item.owner}` : '';
  const due = item.requiredDate ? ` — required ${item.requiredDate}` : ' — no required date';
  return `- [${item.classification}] ${item.meetingLabel} ${ref}: ${item.text}${owner}${due} (ID: ${item.meetingId})`;
}

/**
 * The deterministic facts the interpretation is allowed to build on. It carries
 * ids so the model can cite, and it is bounded so a large project cannot turn
 * the prompt into a register dump.
 */
export function buildReviewFactsDigest(
  review: ProjectReview,
  projectName: string
): string {
  const lines: string[] = [
    `Project: ${projectName}`,
    `Recorded action items examined: ${review.totals.recorded} (${review.meetingsConsidered} meeting record(s)).`,
    `Represented by a task: ${review.totals.represented}.`,
    `Potentially unrepresented (candidates, not proof): ${review.totals.unrepresented}.`,
    `Uncertain: ${review.totals.uncertain}. Not an action: ${review.totals.notAction}.`,
  ];
  const candidates = review.items.filter((item) => item.classification === 'unrepresented_candidate');
  if (candidates.length > 0) {
    lines.push('Potentially unrepresented actions (application-computed candidates):');
    for (const item of candidates) lines.push(actionLine(item));
  }
  const represented = review.items.filter((item) => item.classification === 'represented');
  if (represented.length > 0) {
    lines.push('Actions already represented by a task:');
    for (const item of represented) {
      const match = item.representedBy;
      lines.push(
        `- ${item.meetingLabel} ${item.itemNo ? `item ${item.itemNo}` : 'item'}: ${item.text} — task "${match?.taskTitle ?? ''}" [${match?.taskStatus ?? ''}] (task ID: ${match?.taskId ?? ''}; basis ${match?.basis ?? ''})`
      );
    }
  }
  if (review.attention.length > 0) {
    lines.push('Attention items computed by the application:');
    for (const item of review.attention) lines.push(`- ${item.label}`);
  }
  if (review.unknowns.length > 0) {
    lines.push('Source limitations (UNKNOWN, never empty):');
    for (const unknown of review.unknowns) lines.push(`- ${unknown}`);
  }
  return joinBounded(lines, REVIEW_FACTS_DIGEST_CHARS);
}

export async function gatherProjectReview(input: GatherProjectReviewInput): Promise<ProjectReviewBundle> {
  const projectId = String(input.projectId ?? '').trim();
  const projectName = String(input.projectName ?? '').trim() || projectId;

  const proposals = await readMeetingProposals(projectId);
  const reconciliation: ReconciliationResult = reconcileMeetingActions({
    projectId,
    tasks: input.tasks,
    meetingMinutes: input.meetingMinutes,
    proposals: proposals.proposals,
    proposalsFailed: proposals.failed,
    ...(proposals.error ? { proposalsError: proposals.error } : {}),
    minutesFailed: input.minutesFailed,
    ...(input.minutesError ? { minutesError: input.minutesError } : {}),
    now: input.now,
    language: input.language ?? 'en',
  });

  const budget =
    input.runtime === 'local' ? REVIEW_EVIDENCE_BUDGET_LOCAL_CHARS : REVIEW_EVIDENCE_BUDGET_CHARS;
  let evidence: ReviewEvidenceSelection = {
    profile: 'project_brief',
    budgetChars: budget,
    usedChars: 0,
    selectedTotal: 0,
    sourceIds: [],
    sections: [],
    omittedTypes: [],
    truncatedSections: [],
    unavailable: [],
  };
  let evidenceText = '';
  let evidenceSources: Array<{ id: string; type: string; label: string }> = [];
  const unknowns = [...reconciliation.unknowns];

  try {
    const bundle = await buildEvidenceBundle({
      projectId,
      profile: 'project_brief',
      requestText: input.requestText,
      maxChars: budget,
      mode: input.runtime,
      now: input.now,
    });
    evidence = evidenceSelectionOf(bundle);
    evidenceText = bundle.text;
    evidenceSources = bundle.manifest
      .filter((entry) => Boolean(entry.sourceId))
      .map((entry) => ({
        id: entry.sourceId,
        type: entry.sourceType,
        label: entry.label ?? '',
      }));
  } catch (error) {
    // The evidence bundle is a SECONDARY source for this review: the
    // deterministic facts and reconciliation above do not depend on it. A
    // failure is stated, never hidden behind an empty evidence section.
    const errorText = shortError(error);
    evidence = { ...evidence, unavailable: [...evidence.unavailable, `evidence_bundle (${errorText})`] };
    unknowns.push(
      dt(input.language ?? 'en', 'reviewUnknownEvidenceBundle', { error: errorText })
    );
  }

  const review: ProjectReview = {
    mode: 'review',
    sources: reconciliation.sources,
    meetingsConsidered: reconciliation.meetingsConsidered,
    meetingsUnreadable: reconciliation.meetingsUnreadable,
    legacyMeetings: reconciliation.legacyMeetings,
    malformedItems: reconciliation.malformedItems,
    items: reconciliation.items,
    itemsOmitted: reconciliation.itemsOmitted,
    totals: reconciliation.totals,
    attention: reconciliation.attention,
    evidence,
    unknowns,
  };

  return {
    review,
    evidenceText,
    factsDigest: buildReviewFactsDigest(review, projectName),
    sources: evidenceSources,
  };
}

/** The evidence profile the review selects with; pinned so it cannot drift. */
export const REVIEW_EVIDENCE_PROFILE = 'project_brief' as const;

/** Whether the current configuration could send an interpretation to a model. */
export function reviewAnalysisRuntime(): 'cloud' | 'local' {
  return cloudAvailable() ? 'cloud' : 'local';
}
