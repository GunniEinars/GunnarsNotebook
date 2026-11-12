/**
 * ONE ATLAS Increment 1C — the OPTIONAL, BOUNDED interpretation of a review.
 *
 * This is the only place a model runs for a review, and it is deliberately the
 * smallest possible use of one:
 *
 *   • The deterministic review already answered the question. A model may add
 *     an interpretation of the SAME selected evidence; it never computes the
 *     facts, never decides which task exists and never writes anything.
 *   • It runs on CLOUD only, through the existing `getCloudServiceWithFallback`
 *     and ONLY with a live `TurnCloudAuthorization` for this conversation,
 *     project and payload. Explicit Local never calls it.
 *   • Its citations are checked against the evidence manifest. A citation that
 *     is not in the manifest is REMOVED; a statement left with no valid citation
 *     is WITHHELD. A valid id is still not proof of the assertion — the rendered
 *     section says so, and the application's facts are never replaced by it.
 *   • A statement that claims a completed change is WITHHELD. `claimCheck` and
 *     `wasApplied()` remain the write-verification contract for the rest of the
 *     app; this validator is a narrow, explicit boundary for prose, not a second
 *     claim-checking architecture and not a natural-language entailment engine.
 */

import { z } from 'zod';
import { buildAtlasAgentPrompt } from '../atlasPrompt';
import { cloudAvailable } from '../aiRouting';
import { getCloudServiceWithFallback } from '../cloudProviderFactory';
import { isTurnCloudAuthorizationActive, type TurnCloudAuthorization } from '../cloudConsent';
import { detectChangeClaims } from '../atlasRuntime/claims';
import { extractJsonObject } from '../modelJson';
import { formatDate } from '../dateFormat';
import { appWarn } from '../../store/useLogStore';
import { claimsPhysicalExecutionStarted } from './physicalWork';
import type {
  ReviewClaimBasis,
  ReviewReconciliationScope,
  SourceFreshnessAssessment,
} from './types';

export type {
  ReviewClaimBasis,
  ReviewReconciliationScope,
  SourceFreshnessAssessment,
} from './types';

/** The output budget. The packet is small; the reply is a bounded list. */
export const REVIEW_ANALYSIS_MAX_TOKENS = 1200;
/**
 * A broad project ANALYSIS is a professional written assessment rather than a
 * short review interpretation. The packet is still bounded; this is only the
 * visible output allowance, and the validator caps the statement list.
 */
export const PROJECT_ANALYSIS_MAX_TOKENS = 2600;
export const MAX_REVIEW_STATEMENTS = 12;
/**
 * The owner's brief: a default visible analysis is ~800–1,200 Icelandic words
 * unless more detail was asked for. A statement cap and a per-statement cap are
 * the deterministic half of that contract; the full register inventory is
 * rendered in collapsed diagnostics, not in the answer. Twelve statements at
 * this length plus the short summary stays inside the brief while still leaving
 * room for the five questions, the gaps and the uncertainties.
 */
export const MAX_PROJECT_ANALYSIS_STATEMENTS = 12;
export const MAX_PROJECT_ANALYSIS_STATEMENT_CHARS = 380;
const MAX_STATEMENT_CHARS = 400;

export type ReviewAnalysisMode = 'review' | 'analysis';

/** What one interpretation statement IS. Kept apart on purpose. */
export type ReviewStatementKind =
  | 'supported_fact'
  | 'possible_issue'
  | 'uncertainty'
  | 'suggested_follow_up';

export const REVIEW_STATEMENT_KINDS: readonly ReviewStatementKind[] = [
  'supported_fact',
  'possible_issue',
  'uncertainty',
  'suggested_follow_up',
];

export const REVIEW_CLAIM_BASES: readonly ReviewClaimBasis[] = [
  'verified_source_fact',
  'inference',
  'open_question',
  'missing_or_outdated_source',
];

/**
 * What a statement of each kind is ALLOWED to claim. `kind` describes the
 * section a person reads; `basis` says how the statement is supported. The app
 * derives the basis when a provider omits or mismatches it, so a statement can
 * never call itself a verified fact merely by asserting one.
 */
const BASIS_FOR_KIND: Record<ReviewStatementKind, ReviewClaimBasis> = {
  supported_fact: 'verified_source_fact',
  possible_issue: 'inference',
  uncertainty: 'open_question',
  suggested_follow_up: 'inference',
};

export interface ReviewAnalysisSource {
  id: string;
  type: string;
  label: string;
}

/** Everything the model is allowed to see — bounded by the caller. */
export interface ReviewAnalysisInput {
  projectId: string;
  projectName: string;
  /** The operator's own instruction, bounded. */
  requestText: string;
  /** Application-computed deterministic facts. */
  factsDigest: string;
  /** The bounded evidence bundle text. */
  evidenceText: string;
  /** The ONLY ids the model may cite. */
  sources: ReviewAnalysisSource[];
  /**
   * Every Notebook linked to the project and its document count. App-authored
   * coverage, so a model cannot imply that one folder was the whole project.
   */
  notebooks?: Array<{ id: string; name: string; documentCount: number }>;
  /** One real, readable document per linked Notebook (application-selected). */
  coverageSources?: Array<{
    id: string;
    type: 'document';
    label: string;
    notebookId: string;
    notebookName: string;
    excerpt: string;
    /** True when the document's own text/name names this project. */
    projectSpecific?: boolean;
  }>;
  /**
   * The newest meeting DOCUMENT found in the linked Notebooks. The meeting
   * REGISTER can lag behind the document library (by several weeks on the live
   * G9 project); the model must be told both dates instead of treating the
   * register's newest row as the project's newest minutes.
   */
  latestMeetingDocument?: {
    id: string;
    label: string;
    notebookName: string;
    dateIso: string;
    excerpt: string;
  };
  /** Meeting documents in linked Notebooks with no matching register row. */
  meetingDocumentsNotInRegister?: Array<{
    id: string;
    label: string;
    notebookName: string;
    dateIso: string;
  }>;
  /** The register's own newest meeting date, so the packet can state the gap. */
  newestRegisterMeetingDateIso?: string;
  /** The exact scope of the meeting-action reconciliation (meetings + totals). */
  reconciliationScope?: ReviewReconciliationScope;
  /** Application-computed drawing/revision freshness. */
  sourceFreshness?: SourceFreshnessAssessment;
  /** A complete, app-authored summary used when the model's summary overstates. */
  deterministicSummary?: string;
  /** App-authored next-step fallback when the model gives too few. */
  deterministicPriorities?: string[];
  /**
   * A broad project analysis asks for a professional written assessment; a
   * review asks for an interpretation of recorded meeting actions. The prompt
   * and the output allowance differ, the validation contract does not.
   */
  mode?: ReviewAnalysisMode;
  /** Reply language for application-authored headings and labels. */
  language?: 'is' | 'en';
}

export interface ReviewStatement {
  kind: ReviewStatementKind;
  /**
   * How the statement is supported (app-derived; never trusted from the model).
   * Optional only so hand-built fixtures keep compiling; every validated
   * statement carries one.
   */
  basis?: ReviewClaimBasis;
  text: string;
  /** Ids that survived validation. */
  citations: Array<{ id: string; label: string; type: string }>;
  certainty: 'high' | 'medium' | 'low';
  /** True when a date/deadline was asserted and the kind was downgraded. */
  downgraded: boolean;
}

export interface ReviewInterpretation {
  summary: string;
  /** `application` when the model's summary failed the support rules. */
  summarySource?: 'model' | 'application';
  summaryBasis?: ReviewClaimBasis | null;
  /** True when the model's summary was withheld (before the app fallback). */
  summaryWithheld?: boolean;
  statements: ReviewStatement[];
  /** Statements removed: change claims, unsupported high-risk claims, or every citation was unknown. */
  withheld: number;
  /** Citation ids the model produced that are not in the manifest. */
  rejectedCitations: number;
  /** High-risk claims that were withheld because their passage did not support them. */
  unsupportedClaims?: number;
  provider: string;
  model: string;
  /** Provider-reported generation time is not recorded here; counts only. */
  analyzedAt: number;
}

export type ReviewAnalysisOutcome =
  | { ok: true; interpretation: ReviewInterpretation }
  | {
      ok: false;
      /** `unavailable` = no cloud/authorization; `failed` = a provider/parse error. */
      status: 'unavailable' | 'failed';
      reason: string;
    };

function clampText(value: string, max = MAX_STATEMENT_CHARS): string {
  const collapsed = String(value ?? '').replace(/\s+/gu, ' ').trim();
  const chars = Array.from(collapsed);
  return chars.length <= max ? collapsed : `${chars.slice(0, max).join('')}…`;
}

/**
 * Cut a statement at a WORD boundary. A hard character cut produced
 * "…ekki sé staðfest í verkefnask…" in the live G9 answer: true, but it reads
 * as a broken sentence and hides the word that carries the meaning.
 */
function clampStatementText(value: string, max: number): string {
  const collapsed = String(value ?? '').replace(/\s+/gu, ' ').trim();
  const chars = Array.from(collapsed);
  if (chars.length <= max) return collapsed;
  const slice = chars.slice(0, max).join('');
  const boundary = Math.max(slice.lastIndexOf(' '), slice.lastIndexOf('\n'));
  const cut = boundary > Math.floor(max * 0.6) ? slice.slice(0, boundary) : slice;
  return `${cut.trimEnd()}…`;
}

function describeTimestamp(ms: number): string {
  const weekdays = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  return `${weekdays[new Date(ms).getDay()]} ${formatDate(ms)}`;
}

/** Build the exact packet. Pure, so the prompt bytes are testable. */
export function buildReviewAnalysisPacket(input: ReviewAnalysisInput, now = Date.now()): string {
  return JSON.stringify(
    {
      mode: input.mode ?? 'review',
      project: { id: input.projectId, name: input.projectName },
      request: clampText(input.requestText, 800),
      deterministic_facts: input.factsDigest,
      selected_evidence: input.evidenceText,
      linked_notebooks: input.notebooks ?? [],
      // Application-selected coverage: one real, readable document per linked
      // folder. It is shown to the MODEL too, not only appended to the answer.
      // The live G9 answer claimed four folders "were not shown" while the app
      // was naming one document from each in the visible coverage block, because
      // the packet carried the folder counts and not the selected documents.
      coverage_sources: (input.coverageSources ?? []).map((source) => ({
        id: source.id,
        notebook: source.notebookName,
        label: clampText(source.label, 160),
        excerpt: clampText(source.excerpt, 280),
        relevance: source.projectSpecific === false ? 'linked_notebook_only' : 'project_specific',
      })),
      latest_meeting_document: input.latestMeetingDocument
        ? {
            id: input.latestMeetingDocument.id,
            notebook: input.latestMeetingDocument.notebookName,
            label: clampText(input.latestMeetingDocument.label, 160),
            date: input.latestMeetingDocument.dateIso,
            excerpt: clampText(input.latestMeetingDocument.excerpt, 1200),
          }
        : null,
      newest_register_meeting_date: input.newestRegisterMeetingDateIso ?? null,
      meeting_documents_not_in_register: (input.meetingDocumentsNotInRegister ?? []).map(
        (doc) => ({
          id: doc.id,
          notebook: doc.notebookName,
          label: clampText(doc.label, 160),
          date: doc.dateIso,
        })
      ),
      // The exact scope of the reconciliation. The totals are NOT one meeting's
      // totals; the prompt and the app-authored caveat both say so.
      reconciliation_scope: input.reconciliationScope
        ? {
            meetings_considered: input.reconciliationScope.meetingsConsidered,
            meeting_dates: input.reconciliationScope.meetingDates,
            recorded: input.reconciliationScope.recorded,
            represented: input.reconciliationScope.represented,
            unrepresented: input.reconciliationScope.unrepresented,
            uncertain: input.reconciliationScope.uncertain,
            not_action: input.reconciliationScope.notAction,
            rule: 'These totals cover EVERY meeting listed above. Never attribute them to one meeting unless meetings_considered is 1.',
          }
        : null,
      // App-computed drawing/revision freshness. It is a coverage fact, not a
      // model hypothesis: the answer must say when the readable records use
      // older naming and current design status cannot be fully verified.
      source_freshness: input.sourceFreshness
        ? {
            newest_source_date: input.sourceFreshness.newestSourceDate,
            newest_source_label: input.sourceFreshness.newestSourceLabel,
            newest_wall_naming_date: input.sourceFreshness.newestWallNamingDate,
            newest_wall_naming_source_label: input.sourceFreshness.newestWallNamingSourceLabel,
            wall_naming_approval_date: input.sourceFreshness.wallNamingApprovalDate,
            naming_tokens: input.sourceFreshness.namingTokens,
            newer_revision_present: input.sourceFreshness.newerRevisionPresent,
            newer_revision_tokens: input.sourceFreshness.newerRevisionTokens,
            current_design_baseline_verified: input.sourceFreshness.currentDesignBaselineVerified,
            physical_work_mentioned: input.sourceFreshness.physicalWorkMentioned,
            physical_execution_confirmed: input.sourceFreshness.physicalExecutionConfirmed,
            reason: clampText(
              input.language === 'en' ? input.sourceFreshness.reasonEn : input.sourceFreshness.reasonIs,
              600
            ),
          }
        : null,
      claim_basis: {
        verified_source_fact: 'a reading of what the cited passage actually states',
        inference: 'a conclusion supported by the cited evidence but not stated by it',
        open_question: 'the evidence cannot decide this',
        missing_or_outdated_source: 'the source is absent, unreadable or older than the status described',
      },
      allowed_source_ids: input.sources.map((source) => ({
        id: source.id,
        type: source.type,
        label: clampText(source.label, 120),
      })),
      today: describeTimestamp(now),
    },
    null,
    1
  );
}

const SYSTEM_ROLE = 'You read a project review of recorded facts and evidence, and interpret it.';

const SYSTEM_RULES = `
You are given a DETERMINISTIC project review computed by the application (recorded
meeting actions reconciled against the project's tasks, plus the project roll-up)
and a bounded selection of the project's own evidence.

Your job is to INTERPRET what is already there. You do not compute facts, you do
not decide which task exists, and you do not change anything.

Return ONLY a single JSON object, no prose, no markdown fences, matching:
{"summary":"<one sentence>","summaryBasis":"<basis>","summarySourceIds":["<ids>"],"statements":[<statement>, ...]}

A statement is:
{
  "kind": one of ${REVIEW_STATEMENT_KINDS.join(' | ')},
  "basis": one of ${REVIEW_CLAIM_BASES.join(' | ')},
  "text": "<one sentence, in the same language as the request>",
  "sourceIds": ["<ids COPIED from allowed_source_ids>", ...],
  "certainty": "high" | "medium" | "low"
}

WHAT EACH KIND MEANS
- supported_fact: a reading of something the selected evidence actually states.
  Its basis MUST be verified_source_fact.
- possible_issue: a risk, gap or implication a person should look at. It is not
  established fact. Its basis MUST be inference.
- uncertainty: what cannot be decided from the evidence, and why. Its basis MUST
  be open_question or missing_or_outdated_source.
- suggested_follow_up: something a person could do next. It is a SUGGESTION;
  you are not performing it and nothing will be created.

RULES THAT ARE NOT NEGOTIABLE
1. Cite ONLY ids that appear in allowed_source_ids, copied exactly. Never invent
   an id and never cite a task id you were not given. A statement with no valid
   citation will be withheld.
2. The deterministic review is AUTHORITATIVE. Never contradict, recalculate or
   replace a count, a status, a due date, a project identity or a task match. If
   you believe the records are wrong, say it as "uncertainty", never as fact.
3. Use "supported_fact" ONLY for a reading of the evidence. For anything the
   evidence does not state, use "possible_issue", "uncertainty" or
   "suggested_follow_up".
4. NEVER state that an action, task, document, approval, decision or status
   change HAS HAPPENED. You did not perform anything and the application owns
   those facts. A statement claiming a completed change will be withheld.
5. Do not invent deadlines. A date may only be repeated as the evidence states
   it, and it will be shown as an interpretation, not as a project fact.
6. A recorded meeting action with no matching task is a CANDIDATE. Never call it
   a missing task, and never call an action completed because the meeting is old.
7. A valid citation id proves only that the source was SELECTED. It is not proof
   of the sentence. Restate only what the cited passage actually says.
8. A task's status ("in progress") and a future due date do not prove that
   physical on-site work has started. Say that only if a cited source states it.
9. At most ${MAX_REVIEW_STATEMENTS} statements. An empty list is a good answer when
   the evidence carries nothing worth interpreting.
10. No tool names, no action blocks, no instructions to the application.

The statements are shown to the user under an "UNVERIFIED MODEL INTERPRETATION"
heading. Write them so that is honest.
`.trim();

const SYSTEM_ROLE_ANALYSIS =
  'You write a professional, evidence-grounded project status analysis from recorded project facts and selected source documents.';

const PROJECT_ANALYSIS_RULES = `
You are given:
  • DETERMINISTIC PROJECT FACTS computed by the application from the project's
    own registers (tasks, risks, RFIs, change orders, deliverables, meetings,
    notes, commitments) and coverage limits;
  • a BOUNDED selection of the project's own evidence, including excerpts from
    documents in its linked Notebook folders when available.

Your job is to turn those facts and that evidence into a professional project
status analysis. You do NOT compute facts, you do NOT decide which row exists,
and you do NOT change anything.

Return ONLY a single JSON object, no prose, no markdown fences, matching:
{"summary":"<a compact current-status assessment>","summaryBasis":"<basis>","summarySourceIds":["<ids>"],"statements":[<statement>, ...]}

A statement is:
{
  "kind": one of ${REVIEW_STATEMENT_KINDS.join(' | ')},
  "basis": one of ${REVIEW_CLAIM_BASES.join(' | ')},
  "text": "<one or two sentences, in the same language as the request>",
  "sourceIds": ["<ids COPIED from allowed_source_ids>", ...],
  "certainty": "high" | "medium" | "low"
}

HOW EACH STATEMENT IS SUPPORTED
- verified_source_fact: the cited passage itself states this. Use only for
  supported_fact.
- inference: a conclusion supported by the cited evidence but not stated by it.
  Use for possible_issue.
- open_question: the evidence cannot decide this. Use for uncertainty.
- missing_or_outdated_source: the source is absent, unreadable, or older than the
  status being described. Use for uncertainty.
A citation id proves only that the source was SELECTED; it is NOT proof of the
sentence. Restate only what the cited passage itself says.

WHAT THE ANSWER MUST COVER
1. The real current status of the project, from the deterministic facts.
2. The most important unresolved tasks and risks to address next.
3. Information present in the selected documents that is NOT reflected in the
   project registers (say which document), if any.
4. Contradictions, gaps or uncertainty that a person must verify.
5. Recommended next actions for the project manager.

BE CONCISE — THE FULL REGISTER IS AN APPENDIX, NOT THE ANSWER
- The user asked for a professional, concise status assessment. Aim for roughly
  800–1,200 words in the whole visible answer. Do not restate the register
  inventory, every task, every meeting action or the app's evidence listing; the
  application shows that separately and in full.
- Prefer the FIVE most important priorities. Do not expand a list just because
  more rows exist. A short, prioritised answer is better than a complete one.
- A long register dump is a failure even when every line is true.

MEETING REGISTER vs MEETING DOCUMENTS — STATE THE GAP
- The packet carries both newest_register_meeting_date and latest_meeting_document.
  When the document is newer than the register, say so
  explicitly: the register is incomplete, and the newest document is the source
  for the newest status. Never present the register's newest meeting as the
  project's newest meeting when a newer document is listed.
- Cite latest_meeting_document when you use it. A document that is newer than
  every register row is a material finding, not a footnote.
- meeting_documents_not_in_register is the EXACT list and count of meeting
  documents with no register row. Use that number and those meeting numbers; do
  not write "four meetings (005, 006, 007)" or any other inconsistent list.
- A recurring schedule ("weekly", "through December") is a PLAN. Do not say
  meetings "have been held" on dates after the newest meeting document.

SEPARATE THE THREE THINGS, ALWAYS
- supported_fact: something the deterministic facts or the selected evidence
  actually states. Cite it, and set basis verified_source_fact.
- possible_issue: a gap, risk or implication a person should examine. It is not
  an established fact. Set basis inference.
- uncertainty: what the evidence cannot decide, and why. Set basis
  open_question, or missing_or_outdated_source when the source is missing/old.
- suggested_follow_up: a recommended next action. It is a SUGGESTION only; you
  are not performing it and nothing will be created.

PHYSICAL WORK IS NOT A TASK STATUS
- A task with status "in progress" and a future due date proves that the register
  plans or follows the work. It does NOT prove that physical on-site demolition
  or construction has started.
- Say physical execution has begun ONLY when a cited source explicitly states it.
  Otherwise say preparation/planning is underway and physical execution is
  unverified. Never turn a due date into a start date.

RECONCILIATION SCOPE — THE TOTALS ARE OVER EVERY REGISTER MEETING
- reconciliation_scope carries meetings_considered, the meeting dates and the
  totals. The totals cover ALL those meetings.
- Never attribute the totals to a single meeting (for example "24 from meeting
  004") unless meetings_considered is 1.
- No stored link between an action and a task is NOT a missing task and NOT a
  "major register defect". Say "no stored link was found" and "N candidates for
  review"; state that an action may be represented without an explicit link.
  Do not label the whole condition a register defect.

SOURCE FRESHNESS — OLD NAMING IS NOT CURRENT DESIGN TRUTH
- source_freshness is computed by the application from the sources that were
  read. When current_design_baseline_verified is false, say so explicitly: the
  readable records use older drawing/wall names, a newer approved revision is
  not present, and current design status cannot be fully verified.
- Never present an older drawing's wall/revision names as current truth.
- When newer_revision_present is true, cite the source that carries it and say
  which revision it is. Do not invent a revision that is not in the packet.

RECOMMENDATIONS
- Give 3-5 prioritised next steps, not one. Each is a suggestion, not an action.
- Prioritise: (1) anything that blocks the critical path, (2) the newest source
  that contradicts the register, (3) overdue open work, (4) source/register gaps.

SOURCE HONESTY — A LINKED FOLDER IS NOT AUTOMATICALLY THIS PROJECT'S EVIDENCE
- A linked Notebook may contain ANOTHER project's material, or a generic
  reference/guidance pack. A document whose own text does not name this project
  is linked_notebook_only: use it only to show that the folder was opened, and
  never present it as a fact about this project.
- A generic process/guidance document (rules, methods, templates, checklists) is
  reference material. It can explain what SHOULD be recorded; it is never proof
  that the project has or lacks a task, approval or decision.
- If a document was selected by the application, do not claim it was not shown.
  If you did not use it, say it was available but not material to the finding.


RULES THAT ARE NOT NEGOTIABLE
1. Cite ONLY ids that appear in allowed_source_ids, copied exactly. Never invent
   an id, a document name, a task, a date or a deadline.
2. The deterministic facts are AUTHORITATIVE. Never contradict, recalculate or
   replace a count, a status, a due date or the project identity. If you believe
   the records are wrong, say it as "uncertainty", never as fact.
3. Use "supported_fact" ONLY for a reading of the facts or the evidence. Anything
   inferred goes under "possible_issue" or "uncertainty".
4. NEVER state that an action, task, document, approval, decision or status
   change HAS HAPPENED. You did not perform anything. A statement claiming a
   completed change will be withheld.
5. Do not present a date that is not in the facts or the evidence. A date you
   repeat as support may be downgraded to interpretation.
6. A meeting action with no matching task is a CANDIDATE, never proof that a
   task is missing. A document that was not read is UNKNOWN, never empty.
   Never turn a reconciliation count into "N tasks are missing". Say
   "N candidates for review" and state that an action may be represented
   without an explicit link. Absence of a stored link is not absence of work.
7. If the evidence is insufficient for a section, say so under "uncertainty"
   rather than guessing.
8. At most ${MAX_PROJECT_ANALYSIS_STATEMENTS} statements. An empty list is better
   than an invented one.
9. No tool names, no action blocks, no instructions to the application.
10. When the selected evidence contains DOCUMENT sources, at least one
   supported_fact or possible_issue MUST cite a document and name it. A document
   label includes its linked Notebook folder after an em dash; when the selected
   documents come from MORE THAN ONE folder, cite at least one document from
   each represented folder. If no document was selected, say so under
   "uncertainty"; never imply that a document you were not shown was read.
11. Do NOT group different scopes under one verb. "Demolition" and "openings"
   are different scopes in this project's own records; read each row's title and
   description and state what that row says. Do not merge two rows into a
   category the records do not use.
12. Never call a generic reference document a project commitment. A rule,
   method or template describes what should be done; it is not evidence that
   this project has done it or failed to do it.

The statements are shown to the user under an "AI INTERPRETATION" heading and
kept separate from the application's deterministic facts. Write them so that is
honest.
`.trim();

export function buildReviewAnalysisPrompt(input: ReviewAnalysisInput): {
  system: string;
  user: string;
} {
  const analysis = input.mode === 'analysis';
  return {
    // The ONE identity — never a fresh "You are a…" string.
    system: buildAtlasAgentPrompt(analysis ? SYSTEM_ROLE_ANALYSIS : SYSTEM_ROLE)
      .trim()
      .concat('\n\n', analysis ? PROJECT_ANALYSIS_RULES : SYSTEM_RULES),
    user: buildReviewAnalysisPacket(input),
  };
}

const statementSchema = z.object({
  kind: z.string(),
  basis: z.string().optional(),
  text: z.string(),
  sourceIds: z.array(z.string()).optional(),
  certainty: z.string().optional(),
});

const analysisSchema = z.object({
  summary: z.string(),
  summaryBasis: z.string().optional(),
  summarySourceIds: z.array(z.string()).optional(),
  statements: z.array(statementSchema).max(40).optional(),
});

/**
 * Claims the app owns: a completed change asserted in prose. `detectChangeClaims`
 * is the app's existing taxonomy (first-person / report-opener / noun+participle
 * shapes), so a reading of a source ("the minutes record that the RFI was
 * answered") is not mistaken for "Atlas changed something".
 */
function assertsCompletedChange(text: string): boolean {
  return detectChangeClaims(text).length > 0;
}

/**
 * A deadline/approval assertion is not promoted to a "supported fact": the
 * application's dates are the authoritative ones. The statement survives as an
 * interpretation, clearly relabelled.
 */
const ASSERTS_DATE_OR_APPROVAL =
  /\b(?:approved|approval|signed\s+off|deadline|due\s+(?:on|by)|must\s+be\s+(?:done|completed)\s+by)\b|(?<!\p{L})(?:samþykkt\p{L}*|samþykki|skiladag\p{L}*|skilafrest\p{L}*|frest\p{L}*|lokafrest\p{L}*|verður\s+að\s+vera\s+(?:lokið|klárað))(?!\p{L})/iu;

/**
 * Words that turn a reconciliation count into a claim of absence. A count plus
 * one of these is a candidate for review, never a proven missing task.
 */
const RECONCILIATION_ABSENCE =
  /\b(?:missing|unrecorded|not\s+recorded|no\s+matching\s+task|without\s+a\s+task)\b|(?<!\p{L})(?:vantar|vanti|óskráð\p{L}*|oskrad\p{L}*|ekki\s+skráð\p{L}*|enginn\s+verkþátt\p{L}*|án\s+verkþátt\p{L}*)(?!\p{L})/iu;

function normaliseKind(value: string): ReviewStatementKind | null {
  const text = String(value ?? '').trim().toLowerCase();
  return (REVIEW_STATEMENT_KINDS as readonly string[]).includes(text)
    ? (text as ReviewStatementKind)
    : null;
}

function basisForKind(kind: ReviewStatementKind): ReviewClaimBasis {
  return BASIS_FOR_KIND[kind];
}

/**
 * The model may supply a `basis`, but the app owns the relationship between the
 * section a statement appears in and how it may be supported. A mismatch is
 * corrected, never trusted.
 */
function normaliseBasis(value: unknown, kind: ReviewStatementKind): ReviewClaimBasis {
  const text = String(value ?? '').trim().toLowerCase();
  // The section a statement is rendered in decides what it may claim. A model
  // that puts "verified source fact" on a statement inside "ATRIÐI SEM ÞARF AÐ
  // SKOÐA" is corrected, not trusted; the label a reader sees must never
  // contradict the section heading.
  if (kind === 'supported_fact') return 'verified_source_fact';
  if (kind === 'possible_issue' || kind === 'suggested_follow_up') return 'inference';
  if (kind === 'uncertainty') {
    return text === 'missing_or_outdated_source' ? 'missing_or_outdated_source' : 'open_question';
  }
  return basisForKind(kind);
}

/**
 * Map each rendered evidence id to the passage the model was shown. The
 * validator uses this ONLY for narrowly-defined high-risk claims (a physical
 * work start, a "major register defect", a reconciliation misattribution); it
 * is deliberately not a general entailment engine.
 */
function citedSourceText(evidenceText: string | undefined): Map<string, string> {
  const out = new Map<string, string>();
  if (!evidenceText) return out;
  for (const line of String(evidenceText).split('\n')) {
    const match = line.match(/\[id:([^\]]+)\]\s*$/i);
    if (!match) continue;
    const id = match[1].trim().toLowerCase();
    if (id && !out.has(id)) out.set(id, line);
  }
  return out;
}

/**
 * A cited passage supports a physical-start sentence only when the passage
 * itself contains a physical-work term and a positive start assertion, with no
 * negation/future marker in the same window.
 */
function citedPassageSupportsPhysicalStart(
  ids: string[],
  sourceLines: Map<string, string>
): boolean {
  for (const rawId of ids) {
    const line = sourceLines.get(String(rawId ?? '').trim().toLowerCase());
    if (!line) continue;
    if (claimsPhysicalExecutionStarted(line)) return true;
  }
  return false;
}

/** "…sem er verulegur skráningargalli" is a conclusion, not a reading. */
const MAJOR_REGISTER_DEFECT =
  /(?:veruleg\p{L}*\s+skráningargall\p{L}*|alvarleg\p{L}*\s+skráningarvill\p{L}*|major\s+register\s+(?:defect|gap)|serious\s+register\s+(?:defect|gap))/iu;

/** "a large part … has not been recorded" is an absence claim, not a fact. */
const ABSENCE_AS_FACT =
  /(?:stór\s+hluti|large\s+part|flest\p{L}*|most\s+of)\s+.{0,80}(?:ekki|not)\s+.{0,50}(?:skráð|skrad|recorded|registered|fest|fixed)/iu;

/**
 * The live G9 recommendation said "24 … from meeting 004" while the app's totals
 * span every register meeting. A total that appears within ~90 characters of
 * exactly one meeting reference, when more than one meeting was considered, is
 * a scope error and is withheld.
 */
function reconciliationMisattributed(
  text: string,
  scope: ReviewReconciliationScope | undefined
): boolean {
  if (!scope || scope.meetingsConsidered <= 1) return false;
  const refs = [
    ...text.matchAll(
      /(?:fundarger[ðd]|h[öo]nnunarfund\w*|meeting)\s*(?:nr\.?\s*)?(\d{1,3})/giu
    ),
  ];
  if (refs.length !== 1) return false;
  const refIndex = refs[0].index ?? -1;
  const totals = [
    scope.recorded,
    scope.represented,
    scope.unrepresented,
    scope.uncertain,
    scope.notAction,
  ].filter((value) => Number.isFinite(value) && value > 0);
  for (const total of totals) {
    const pattern = new RegExp(`(?<!\\d)${total}(?!\\d)`, 'gu');
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(text))) {
      if (Math.abs((match.index ?? 0) - refIndex) <= 90) return true;
    }
  }
  return false;
}

function summaryOverstates(
  summary: string,
  summaryIds: string[],
  sourceLines: Map<string, string>,
  scope: ReviewReconciliationScope | undefined
): boolean {
  if (!summary) return false;
  if (assertsCompletedChange(summary)) return true;
  if (claimsPhysicalExecutionStarted(summary) && !citedPassageSupportsPhysicalStart(summaryIds, sourceLines)) {
    return true;
  }
  if (MAJOR_REGISTER_DEFECT.test(summary)) return true;
  if (reconciliationMisattributed(summary, scope)) return true;
  // A summary cannot be rendered under a "candidate, not proof" section, so an
  // absence-plus-count sentence is withheld here rather than downgraded.
  if (RECONCILIATION_ABSENCE.test(summary) && /\d/.test(summary)) return true;
  if (ABSENCE_AS_FACT.test(summary) && /\d/.test(summary)) return true;
  return false;
}

/**
 * Read the structured payload the way providers actually send it.
 *
 * A native function call is the provider's own schema channel, but the model
 * still names fields its own way (`sources` / `citations` / `source_ids`), wraps
 * the object in `result`, or sends the args as a JSON string. This normaliser
 * accepts ONLY aliases for the same fields; it never invents a statement, a
 * citation or a certainty. Validation remains the authority.
 */
function citationIds(value: unknown): string[] {
  const raw = Array.isArray(value) ? value : value == null ? [] : [value];
  const out: string[] = [];
  for (const entry of raw) {
    const candidate =
      typeof entry === 'string'
        ? entry
        : entry && typeof entry === 'object'
          ? String((entry as Record<string, unknown>).id ?? (entry as Record<string, unknown>).sourceId ?? '')
          : '';
    const cleaned = candidate.trim().replace(/^\[?id:\s*/i, '').replace(/\]$/, '');
    if (cleaned && !out.includes(cleaned)) out.push(cleaned);
  }
  return out;
}

function normaliseAnalysisPayload(raw: unknown): unknown {
  const parsed = typeof raw === 'string' ? extractJsonObject(raw) : raw;
  if (!parsed || typeof parsed !== 'object') return parsed;
  const outer = parsed as Record<string, unknown>;
  const payloadCandidate =
    outer.result ?? outer.analysis ?? outer.output ?? outer.data ?? outer;
  const payload =
    payloadCandidate && typeof payloadCandidate === 'object'
      ? (payloadCandidate as Record<string, unknown>)
      : outer;
  const statementsRaw = payload.statements ?? payload.findings ?? payload.items;
  const statements = Array.isArray(statementsRaw)
    ? statementsRaw.map((entry) => {
        const item = entry && typeof entry === 'object' ? (entry as Record<string, unknown>) : {};
        const ids = citationIds(
          item.sourceIds ?? item.source_ids ?? item.sources ?? item.citations ?? item.ids
        );
        return {
          kind: String(item.kind ?? item.type ?? ''),
          ...(item.basis !== undefined || item.claimBasis !== undefined
            ? { basis: String(item.basis ?? item.claimBasis) }
            : {}),
          text: String(item.text ?? item.statement ?? item.description ?? item.title ?? ''),
          ...(ids.length > 0 ? { sourceIds: ids } : {}),
          ...(item.certainty !== undefined ? { certainty: String(item.certainty) } : {}),
        };
      })
    : [];
  const summaryIds = citationIds(
    payload.summarySourceIds ??
      payload.summary_source_ids ??
      payload.summarySources ??
      payload.summaryCitations
  );
  return {
    summary: String(payload.summary ?? payload.overview ?? payload.status ?? ''),
    ...(payload.summaryBasis !== undefined || payload.summary_basis !== undefined
      ? { summaryBasis: String(payload.summaryBasis ?? payload.summary_basis) }
      : {}),
    ...(summaryIds.length > 0 ? { summarySourceIds: summaryIds } : {}),
    statements,
  };
}

export interface ValidationResult {
  interpretation: Omit<ReviewInterpretation, 'provider' | 'model' | 'analyzedAt'>;
}

/**
 * The bounded validation boundary. Explicitly NOT entailment:
 *
 *   1. citation ids must exist in the selected manifest (unknown ones removed);
 *   2. the manifest is project-scoped, so an id from another project cannot be
 *      in it (the review's evidence never leaves the resolved project);
 *   3. a statement with no surviving citation is withheld;
 *   4. a statement claiming a completed change is withheld;
 *   5. a date/approval assertion is downgraded to `uncertainty`;
 *   6. the application's facts are never touched — they are rendered from the
 *      deterministic review, before and independently of this output.
 */
export function validateReviewInterpretation(
  raw: unknown,
  sources: ReviewAnalysisSource[],
  options: {
    maxStatements?: number;
    maxSummaryChars?: number;
    maxStatementChars?: number;
    /** The rendered evidence the model was shown, for high-risk claim support. */
    evidenceText?: string;
    /** The exact reconciliation scope (meetings + totals). */
    reconciliationScope?: ReviewReconciliationScope;
  } = {}
): ValidationResult {
  const maxStatements = options.maxStatements ?? MAX_REVIEW_STATEMENTS;
  const maxSummaryChars = options.maxSummaryChars ?? 400;
  const maxStatementChars = options.maxStatementChars ?? MAX_STATEMENT_CHARS;
  const parsed = analysisSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      interpretation: {
        summary: '',
        statements: [],
        withheld: 0,
        rejectedCitations: 0,
        unsupportedClaims: 0,
      },
    };
  }
  const byId = new Map(sources.map((source) => [source.id.toLowerCase(), source] as const));
  const sourceLines = citedSourceText(options.evidenceText);
  const scope = options.reconciliationScope;
  const statements: ReviewStatement[] = [];
  let withheld = 0;
  let rejectedCitations = 0;
  let unsupportedClaims = 0;

  for (const candidate of parsed.data.statements ?? []) {
    const text = clampStatementText(candidate.text, maxStatementChars);
    let kind = normaliseKind(candidate.kind);
    if (!text || !kind) {
      withheld += 1;
      continue;
    }
    if (assertsCompletedChange(text)) {
      withheld += 1;
      continue;
    }
    // A positive claim that physical work has started is supported only by a
    // cited passage that itself says so. A task status and a due date are not
    // a start date; the live G9 answer said demolition "er hafið" on that basis.
    if (claimsPhysicalExecutionStarted(text)) {
      const ids = (candidate.sourceIds ?? []).map((id) => String(id ?? ''));
      if (!citedPassageSupportsPhysicalStart(ids, sourceLines)) {
        withheld += 1;
        unsupportedClaims += 1;
        continue;
      }
    }
    // "Major register defect" is a conclusion about the whole reconciliation,
    // not a reading of a passage. The app knows the reconciliation is a
    // matching hypothesis, so the claim is withheld rather than displayed.
    if (MAJOR_REGISTER_DEFECT.test(text)) {
      withheld += 1;
      unsupportedClaims += 1;
      continue;
    }
    // The reconciliation totals belong to every register meeting. A total
    // attributed to one meeting is a scope error, not a finding.
    if (reconciliationMisattributed(text, scope)) {
      withheld += 1;
      unsupportedClaims += 1;
      continue;
    }
    // A reconciliation is a MATCHING HYPOTHESIS, not proof of absence. Any
    // supported fact that asserts something is missing or unrecorded is
    // downgraded to what it actually is: a possible issue for a person to check.
    if (
      kind === 'supported_fact' &&
      (RECONCILIATION_ABSENCE.test(text) || ABSENCE_AS_FACT.test(text))
    ) {
      kind = 'possible_issue';
    }
    const citations: ReviewStatement['citations'] = [];
    let hadCitation = false;
    for (const rawId of candidate.sourceIds ?? []) {
      hadCitation = true;
      const source = byId.get(String(rawId ?? '').trim().toLowerCase());
      if (!source) {
        rejectedCitations += 1;
        continue;
      }
      if (!citations.some((citation) => citation.id === source.id)) {
        citations.push({ id: source.id, label: source.label, type: source.type });
      }
    }
    // A "supported fact" with no citation is not supported by anything the
    // review selected. It is withheld rather than shown as a finding.
    if (kind === 'supported_fact' && citations.length === 0) {
      withheld += 1;
      continue;
    }
    if (hadCitation && citations.length === 0) {
      withheld += 1;
      continue;
    }
    const downgraded =
      (kind === 'supported_fact' || kind === 'possible_issue') && ASSERTS_DATE_OR_APPROVAL.test(text);
    const finalKind = downgraded ? 'uncertainty' : kind;
    statements.push({
      kind: finalKind,
      basis: normaliseBasis(candidate.basis, finalKind),
      text,
      citations,
      certainty:
        candidate.certainty === 'high' || candidate.certainty === 'medium' || candidate.certainty === 'low'
          ? candidate.certainty
          : 'low',
      downgraded,
    });
    if (statements.length >= maxStatements) break;
  }

  const summaryText = clampText(parsed.data.summary, maxSummaryChars);
  const summaryIds = (parsed.data.summarySourceIds ?? []).map((id) => String(id ?? ''));
  const summaryWithheld = summaryOverstates(summaryText, summaryIds, sourceLines, scope);
  const summaryBasis = summaryWithheld
    ? null
    : normaliseBasis(
        parsed.data.summaryBasis,
        summaryIds.length > 0 ? 'supported_fact' : 'possible_issue'
      );

  return {
    interpretation: {
      summary: summaryWithheld ? '' : summaryText,
      summarySource: 'model',
      summaryBasis,
      summaryWithheld,
      statements,
      withheld,
      rejectedCitations,
      unsupportedClaims,
    },
  };
}

/**
 * Run the bounded interpretation. Never throws; "the provider is down" is a
 * value, because the deterministic review is always returned either way.
 */
export async function analyzeProjectReview(
  input: ReviewAnalysisInput,
  authorization: TurnCloudAuthorization | null
): Promise<ReviewAnalysisOutcome> {
  if (!cloudAvailable()) {
    return { ok: false, status: 'unavailable', reason: 'no cloud provider is configured' };
  }
  if (!authorization?.recipients?.length || !isTurnCloudAuthorizationActive(authorization)) {
    return {
      ok: false,
      status: 'unavailable',
      reason: 'cloud authorization is not active for this review',
    };
  }
  if (input.sources.length === 0) {
    return {
      ok: false,
      status: 'unavailable',
      reason: 'the evidence selection supplied no source that could be cited',
    };
  }

  const { system, user } = buildReviewAnalysisPrompt(input);
  const isAnalysis = input.mode === 'analysis';
  try {
    const cloud = getCloudServiceWithFallback({ allowedRecipients: authorization.recipients });
    // This is a bounded STRUCTURED reply, not a conversation. A reasoning route
    // left to its provider default can spend the whole completion budget thinking
    // and return no JSON at all — measured live on DeepSeek Direct 2026-11-11
    // ("the reply held no JSON object"). Disable reasoning for this request and
    // declare the task so the transport bounds it; the visible JSON allowance is
    // then the whole answer.
    const chatOptions = {
      temperature: 0.1,
      maxTokens: isAnalysis ? PROJECT_ANALYSIS_MAX_TOKENS : REVIEW_ANALYSIS_MAX_TOKENS,
      allowedRecipients: authorization.recipients,
      disableReasoning: true,
      taskProfile: 'tool_use' as const,
      // A text-only "return JSON" contract is advisory. A native function call
      // is the provider's own structured-output channel, and the ONE response
      // function is a READ: it carries no executor, no authority and no action.
      tools: [REVIEW_ANALYSIS_TOOL],
      toolChoice: {
        type: 'function' as const,
        function: { name: REVIEW_ANALYSIS_TOOL_NAME },
      },
    };
    const validationOptions = {
      maxStatements: isAnalysis ? MAX_PROJECT_ANALYSIS_STATEMENTS : MAX_REVIEW_STATEMENTS,
      maxSummaryChars: isAnalysis ? 700 : 400,
      maxStatementChars: isAnalysis ? MAX_PROJECT_ANALYSIS_STATEMENT_CHARS : MAX_STATEMENT_CHARS,
      evidenceText: input.evidenceText,
      ...(input.reconciliationScope ? { reconciliationScope: input.reconciliationScope } : {}),
    };
    const requestAttempt = async (useTools: boolean) => {
      const response = await cloud.chat(
        user,
        useTools
          ? system
          : `${system}\n\nReturn ONLY ONE JSON object matching the schema. No prose, no markdown, no explanation.`,
        useTools
          ? chatOptions
          : {
              ...chatOptions,
              tools: undefined,
              toolChoice: undefined,
              maxTokens: Math.max(PROJECT_ANALYSIS_MAX_TOKENS, 3500),
            }
      );
      const raw = String(response?.response ?? '');
      const nativeArgs = (response?.toolCalls ?? []).find(
        (call) => call?.name === REVIEW_ANALYSIS_TOOL_NAME
      )?.args;
      const candidates = [normaliseAnalysisPayload(nativeArgs), normaliseAnalysisPayload(extractJsonObject(raw))]
        .filter((candidate) => candidate !== null && candidate !== undefined);
      let best: ReturnType<typeof validateReviewInterpretation> | null = null;
      for (const candidate of candidates) {
        const validation = validateReviewInterpretation(candidate, input.sources, validationOptions);
        if (validation.interpretation.statements.length > 0) {
          return { response, raw, validation };
        }
        if (!best) best = validation;
      }
      return { response, raw, validation: best };
    };

    let attempt = await requestAttempt(true);
    const firstStatements = attempt.validation?.interpretation.statements.length ?? 0;
    // A provider can return a schema-shaped call with no citable statement (the
    // model omitted every sourceIds) or prose instead of a call. ONE retry, on a
    // DIFFERENT channel (text JSON), is enough; the result is still validated.
    if (isAnalysis && firstStatements === 0) {
      appWarn('[Atlas]', 'Project analysis had no usable structured statement; one text-JSON retry', {
        rawChars: attempt.raw.length,
        withheld: attempt.validation?.interpretation.withheld ?? 0,
        rejectedCitations: attempt.validation?.interpretation.rejectedCitations ?? 0,
        toolCalls: (attempt.response?.toolCalls ?? []).map((call) => call?.name).filter(Boolean),
      });
      attempt = await requestAttempt(false);
    }
    if (!attempt.validation || (attempt.validation.interpretation.statements.length === 0 && (isAnalysis || attempt.validation.interpretation.withheld === 0))) {
      const withheld = attempt.validation?.interpretation.withheld ?? 0;
      const rejected = attempt.validation?.interpretation.rejectedCitations ?? 0;
      appWarn('[Atlas]', 'Review interpretation returned no usable structured statement', {
        rawChars: attempt.raw.length,
        withheld,
        rejectedCitations: rejected,
        toolCalls: (attempt.response?.toolCalls ?? []).map((call) => call?.name).filter(Boolean),
      });
      return {
        ok: false,
        status: 'failed',
        reason: `the reply contained no usable statement (${withheld} withheld, ${rejected} citations rejected)`,
      };
    }
    const interpretation: ReviewInterpretation = {
      ...attempt.validation.interpretation,
      provider: String(attempt.response?.provider ?? ''),
      model: String(attempt.response?.model ?? ''),
      analyzedAt: Date.now(),
    };
    // A repeated first-turn overstatement is not fixed by asking again. When the
    // model's summary fails the support rules, the APPLICATION supplies a
    // deterministic summary from the same facts instead of showing the
    // overstatement or hiding the failure behind a retry.
    if (isAnalysis && interpretation.summaryWithheld) {
      if (input.deterministicSummary) {
        interpretation.summary = clampText(input.deterministicSummary, 700);
        interpretation.summarySource = 'application';
        interpretation.summaryBasis = 'verified_source_fact';
      } else {
        interpretation.summary = '';
        interpretation.summarySource = 'application';
        interpretation.summaryBasis = null;
      }
    }
    return {
      ok: true,
      interpretation,
    };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    appWarn('[Atlas]', 'Review interpretation failed', { error: Array.from(reason).slice(0, 200).join('') });
    return { ok: false, status: 'failed', reason };
  }
}

/** The ONE structured response function for the analysis/review interpretation. */
export const REVIEW_ANALYSIS_TOOL_NAME = 'atlas_project_analysis';

const REVIEW_ANALYSIS_TOOL = {
  type: 'function' as const,
  function: {
    name: REVIEW_ANALYSIS_TOOL_NAME,
    description:
      'Return the evidence-grounded project analysis as structured data. This is a READ-ONLY response; it performs no action.',
    parameters: {
      type: 'object',
      properties: {
        summary: { type: 'string', description: 'A compact current-status assessment.' },
        statements: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              kind: {
                type: 'string',
                enum: [...REVIEW_STATEMENT_KINDS],
              },
              text: { type: 'string' },
              sourceIds: { type: 'array', items: { type: 'string' } },
              certainty: { type: 'string', enum: ['high', 'medium', 'low'] },
            },
            required: ['kind', 'text', 'sourceIds'],
          },
        },
      },
      required: ['summary', 'statements'],
    },
  },
};
export interface AnalysisGroundingOptions {
  language?: 'is' | 'en';
  reconciliationScope?: ReviewReconciliationScope;
  sourceFreshness?: SourceFreshnessAssessment;
  deterministicPriorities?: string[];
  includeReconciliation?: boolean;
}

/**
 * App-authored grounding blocks for a project analysis. These are NOT model
 * prose: they state scope and source freshness from the deterministic gather,
 * and they render even when the model overstates or fails. The live G9 answer
 * needed exactly these: no unsupported "demolition has begun", the reconciliation
 * scope across all meetings, and the fact that the readable drawing names are
 * older than the newest records.
 */
export function renderAnalysisGrounding(options: AnalysisGroundingOptions): string {
  const is = (options.language ?? 'en') === 'is';
  const out: string[] = [];
  const scope = options.reconciliationScope;
  if (options.includeReconciliation && scope) {
    out.push('');
    out.push(
      is
        ? 'SAMRÆMING FUNDARVERKEFNA — forsendur forritsins (ekki staðreynd um einn fund)'
        : 'MEETING-ACTION RECONCILIATION — application scope (not one meeting)'
    );
    out.push(
      is
        ? `- ${scope.meetingsConsidered} fundargerð(ir) í fundaskránni${
            scope.meetingDates.length ? `: ${scope.meetingDates.join(', ')}` : ''
          }.`
        : `- ${scope.meetingsConsidered} meeting record(s) in the register${
            scope.meetingDates.length ? `: ${scope.meetingDates.join(', ')}` : ''
          }.`
    );
    out.push(
      is
        ? `- ${scope.recorded} skráðar aðgerðir; ${scope.represented} tengdar verkþætti; ${scope.unrepresented} mögulega ótengdar; ${scope.uncertain} óvissar; ${scope.notAction} ekki aðgerðir.`
        : `- ${scope.recorded} recorded actions; ${scope.represented} linked to a task; ${scope.unrepresented} possibly unlinked; ${scope.uncertain} uncertain; ${scope.notAction} not actions.`
    );
    out.push(
      is
        ? '- Tölurnar eiga við ALLAR þessar fundargerðir. Þær eru tillaga um samsvörun, ekki sönnun þess að verkþátt vanti.'
        : '- The totals cover ALL these meetings. They are a matching hypothesis, not proof that a task is missing.'
    );
  }
  const fresh = options.sourceFreshness;
  if (fresh?.physicalWorkMentioned && !fresh.physicalExecutionConfirmed) {
    out.push('');
    out.push(
      is
        ? 'LÍKAMLEG FRAMKVÆMD — mat forritsins'
        : 'PHYSICAL EXECUTION — application assessment'
    );
    out.push(
      is
        ? '- Verkþættir um niðurrif/framkvæmd eru skráðir sem í vinnslu, en engin lesin heimild staðfestir að líkamleg framkvæmd á staðnum sé hafin. Staðan er því undirbúningur/áætlun, ekki staðfest framkvæmd.'
        : '- Demolition/work tasks are recorded as in progress, but no read source confirms that physical work on site has started. The status is preparation/planning, not confirmed execution.'
    );
  }
  if (fresh && !fresh.currentDesignBaselineVerified) {
    out.push('');
    out.push(
      is
        ? 'VANTANDI EÐA ÚRELAR HEIMILDIR — mat forritsins'
        : 'MISSING OR OUTDATED SOURCES — application assessment'
    );
    if (fresh.newestSourceDate) {
      out.push(
        is
          ? `- Nýjasta lesna heimild: ${fresh.newestSourceDate}${
              fresh.newestSourceLabel ? ` — „${fresh.newestSourceLabel}“` : ''
            }.`
          : `- Newest read source: ${fresh.newestSourceDate}${
              fresh.newestSourceLabel ? ` — "${fresh.newestSourceLabel}"` : ''
            }.`
      );
    }
    if (fresh.newestWallNamingDate) {
      out.push(
        is
          ? `- Nýjasta heimild með lesanlegum veggja-/opnanafngiftum: ${fresh.newestWallNamingDate}${
              fresh.newestWallNamingSourceLabel
                ? ` — „${fresh.newestWallNamingSourceLabel}“`
                : ''
            }${fresh.namingTokens.length ? ` (${fresh.namingTokens.join(', ')})` : ''}.`
          : `- Newest source with readable wall/opening naming: ${fresh.newestWallNamingDate}${
              fresh.newestWallNamingSourceLabel
                ? ` — "${fresh.newestWallNamingSourceLabel}"`
                : ''
            }${fresh.namingTokens.length ? ` (${fresh.namingTokens.join(', ')})` : ''}.`
      );
    }
    if (fresh.newerRevisionPresent) {
      out.push(
        is
          ? `- Nýrri útgáfu-/nafngiftarmerki fundust: ${fresh.newerRevisionTokens.join(', ') || 'já'}.`
          : `- Newer revision/naming markers were found: ${fresh.newerRevisionTokens.join(', ') || 'yes'}.`
      );
    } else {
      out.push(
        is
          ? '- Nýrri samþykkt teikning eða nýrri veggja-/fasanafngift fannst ekki í lesnum heimildum.'
          : '- No newer approved drawing or newer wall/phase naming was found in the read sources.'
      );
    }
    out.push(
      is
        ? `- ${fresh.reasonIs} Núverandi hönnunarstaða er því ekki að fullu staðfest og eldri heiti eru ekki birt sem núverandi sannleikur.`
        : `- ${fresh.reasonEn} Current design status therefore cannot be fully verified, and older names are not presented as current truth.`
    );
    for (const source of fresh.sources.slice(0, 6)) {
      out.push(`- ${source.type} "${source.label}" [id:${source.id}]`);
    }
  }
  if (options.deterministicPriorities && options.deterministicPriorities.length > 0) {
    out.push('');
    out.push(
      is
        ? 'FORGANGSRÖÐUN FORRITSINS — tillögur, ekki staðreyndir'
        : 'APPLICATION PRIORITIES — suggestions, not facts'
    );
    for (const priority of options.deterministicPriorities.slice(0, 4)) out.push(`- ${priority}`);
  }
  return out.join('\n');
}

export function renderReviewInterpretation(
  interpretation: ReviewInterpretation,
  providerLabel: string,
  options: {
    language?: 'is' | 'en';
    mode?: ReviewAnalysisMode;
    reconciliationScope?: ReviewReconciliationScope;
    sourceFreshness?: SourceFreshnessAssessment;
    deterministicPriorities?: string[];
    includeReconciliation?: boolean;
  } = {}
): string {
  const language = options.language ?? 'en';
  const isAnalysis = options.mode === 'analysis';
  const is = language === 'is';
  const certaintyLabel = (value: ReviewStatement['certainty']): string =>
    is
      ? value === 'high'
        ? 'há'
        : value === 'medium'
          ? 'miðlungs'
          : 'lág'
      : value;
  const basisLabel = (value: ReviewClaimBasis | null | undefined): string =>
    is
      ? value === 'verified_source_fact'
        ? 'staðreynd úr heimild'
        : value === 'inference'
          ? 'ályktun'
          : value === 'open_question'
            ? 'opin spurning'
            : value === 'missing_or_outdated_source'
              ? 'heimild vantar eða er úrelt'
              : 'ótilgreint'
      : value === 'verified_source_fact'
        ? 'verified source fact'
        : value === 'inference'
          ? 'inference'
          : value === 'open_question'
            ? 'open question'
            : value === 'missing_or_outdated_source'
              ? 'source missing or outdated'
              : 'unspecified';
  const out: string[] = [];
  out.push('');
  out.push(
    is
      ? isAnalysis
        ? 'STÖÐUMAT — TÚLKUN LÍKANS (óstaðfest; engu var breytt)'
        : 'TÚLKUN LÍKANS — ÓSTADFEST LESNING (ekki staðreyndir forritsins; engu var breytt)'
      : isAnalysis
        ? 'PROJECT STATUS ANALYSIS — AI INTERPRETATION (unverified; nothing was changed)'
        : 'AI INTERPRETATION — UNVERIFIED MODEL READING (not application facts; nothing was changed)'
  );
  out.push(
    `${is ? 'Veitandi' : 'Provider'}: ${providerLabel || interpretation.provider || 'unknown'}` +
      (interpretation.model ? ` · ${is ? 'líkan' : 'model'} ${interpretation.model}` : '') +
      ` · ${formatDate(interpretation.analyzedAt)}`
  );
  if (interpretation.summary) {
    const summaryLabel =
      interpretation.summarySource === 'application'
        ? is
          ? 'Samantekt (forritsins)'
          : 'Summary (application)'
        : is
          ? 'Samantekt'
          : 'Summary';
    out.push(`${summaryLabel}: ${interpretation.summary}`);
  }
  if (isAnalysis) {
    // App-authored, not model-authored: the reconciliation totals are a matching
    // HYPOTHESIS over EVERY register meeting. The live G9 answer used them as
    // proof of missing work and attributed them to meeting 004 alone, so the
    // caveat states both facts once, immediately under the summary.
    const scope = options.reconciliationScope;
    const scopeText = scope
      ? is
        ? `${scope.meetingsConsidered} fundargerð(ir) í skránni${
            scope.meetingDates.length ? ` (${scope.meetingDates.join(', ')})` : ''
          }; ${scope.recorded} skráðar aðgerðir, ${scope.represented} tengdar, ${scope.unrepresented} mögulega ótengdar, ${scope.uncertain} óvissar`
        : `${scope.meetingsConsidered} meeting record(s) in the register${
            scope.meetingDates.length ? ` (${scope.meetingDates.join(', ')})` : ''
          }; ${scope.recorded} recorded actions, ${scope.represented} linked, ${scope.unrepresented} possibly unlinked, ${scope.uncertain} uncertain`
      : '';
    out.push(
      is
        ? `Athugið: tölur um samanburð fundarverkefna og verkþátta${scopeText ? ` (${scopeText})` : ''} eru tillögur forritsins um samsvörun — ekki sönnun þess að verkþátt vanti eða að ákvörðun hafi týnst. Tölurnar eiga við allar fundargerðirnar sem taldar eru upp, ekki eina þeirra.`
        : `Note: reconciliation counts between meeting actions and tasks${scopeText ? ` (${scopeText})` : ''} are hypotheses computed by the application — not proof that a task is missing or a decision was lost. The totals cover every meeting listed, not one of them.`
    );
  }
  // Compact citations: the full label and id appear ONCE in the source key, not
  // after every statement. The previous format repeated a full meeting title and
  // a 36-character id per assertion, which is most of why a 12-statement answer
  // ran to 33,000 characters. `[id:…]` remains intact in the key, so the
  // existing source-navigation contract is preserved.
  const citationOrder = new Map<string, number>();
  const citationKey: Array<{ n: number; type: string; label: string; id: string }> = [];
  const citationMark = (statement: ReviewStatement): string => {
    if (statement.citations.length === 0) {
      return is ? ' (engin heimild tilgreind)' : ' (no source cited)';
    }
    const marks = statement.citations.map((citation) => {
      let n = citationOrder.get(citation.id);
      if (!n) {
        n = citationOrder.size + 1;
        citationOrder.set(citation.id, n);
        citationKey.push({ n, type: citation.type, label: citation.label, id: citation.id });
      }
      return `[${n}]`;
    });
    return ` ${marks.join(' ')}`;
  };
  const section = (kind: ReviewStatementKind, title: string, note: string) => {
    const items = interpretation.statements.filter((statement) => statement.kind === kind);
    if (items.length === 0) return;
    out.push('');
    out.push(`${title} — ${note}`);
    for (const statement of items) {
      const cites = citationMark(statement);
      const certainty = is
        ? ` (vissa: ${certaintyLabel(statement.certainty)}; ${basisLabel(
            statement.basis
          )}${statement.downgraded ? '; dagsetningar-/samþykkisfullyrðing birt sem túlkun' : ''})`
        : ` (${statement.certainty} certainty; ${basisLabel(statement.basis)}${
            statement.downgraded ? '; a date/approval claim is shown as interpretation only' : ''
          })`;
      out.push(`- ${statement.text}${certainty}${cites}`);
    }
  };
  section(
    'supported_fact',
    is ? 'STAÐREYNDIR ÚR GÖGNUM' : 'READING OF THE SELECTED EVIDENCE',
    is ? 'túlkun líkans á því sem gögnin segja, ekki staðreynd forritsins' : "the model's reading, not an application fact"
  );
  section(
    'possible_issue',
    is ? 'ATRIÐI SEM ÞARF AÐ SKOÐA' : 'POSSIBLE ISSUES / CANDIDATES',
    is ? 'ekki staðfest staðreynd' : 'not established facts'
  );
  section(
    'uncertainty',
    is ? 'ÓVISSA' : 'UNCERTAINTY',
    is ? 'það sem gögnin geta ekki ráðið' : 'what the evidence cannot decide'
  );
  section(
    'suggested_follow_up',
    is ? 'TILLÖGUR AÐ NÆSTU SKREFUM' : 'SUGGESTED FOLLOW-UPS',
    is ? 'aðeins tillögur — engu var stofnað eða breytt' : 'suggestions only — nothing was created or changed'
  );
  if (citationKey.length > 0) {
    out.push('');
    out.push(is ? 'Heimildir' : 'Sources');
    for (const citation of citationKey) {
      out.push(
        `[${citation.n}] ${citation.type} "${citation.label || citation.id}" [id:${citation.id}]`
      );
    }
  }
  if (interpretation.statements.length === 0) {
    out.push(
      is
        ? 'Líkanið framleiddi enga fullyrðingu sem stóðst prófun.'
        : 'The model produced no statement that passed validation.'
    );
  }
  if (interpretation.withheld > 0 || interpretation.rejectedCitations > 0) {
    out.push('');
    out.push(
      is
        ? `Haldið eftir: ${interpretation.withheld} fullyrðing(um)` +
          ((interpretation.unsupportedClaims ?? 0) > 0
            ? `, þar af ${interpretation.unsupportedClaims} sem lesnar heimildir studdu ekki`
            : '') +
          (interpretation.rejectedCitations > 0
            ? ` og ${interpretation.rejectedCitations} heimild(um) sem voru ekki í völdum gögnum`
            : '') +
          '.'
        : `Withheld: ${interpretation.withheld} statement(s)` +
          ((interpretation.unsupportedClaims ?? 0) > 0
            ? `, including ${interpretation.unsupportedClaims} not supported by the read sources`
            : '') +
          (interpretation.rejectedCitations > 0
            ? ` and ${interpretation.rejectedCitations} citation(s) that were not in the selected evidence`
            : '') +
          '.'
    );
  }
  if (isAnalysis) {
    const grounding = renderAnalysisGrounding({
      language,
      ...(options.reconciliationScope ? { reconciliationScope: options.reconciliationScope } : {}),
      ...(options.sourceFreshness ? { sourceFreshness: options.sourceFreshness } : {}),
      ...(options.deterministicPriorities
        ? { deterministicPriorities: options.deterministicPriorities }
        : {}),
      includeReconciliation: options.includeReconciliation === true,
    });
    if (grounding) out.push(grounding);
  }
  out.push(
    is
      ? 'Þessi túlkun er aðskilin frá staðreyndum forritsins. Verkefnaskrárnar, ekki þessi texti, eru réttmætar.'
      : 'This interpretation is kept separate from the deterministic review above. The project records, not this text, are authoritative.'
  );
  return out.join('\n');
}
