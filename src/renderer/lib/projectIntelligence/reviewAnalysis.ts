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

/** The output budget. The packet is small; the reply is a bounded list. */
export const REVIEW_ANALYSIS_MAX_TOKENS = 1200;
export const MAX_REVIEW_STATEMENTS = 12;
const MAX_STATEMENT_CHARS = 400;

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
}

export interface ReviewStatement {
  kind: ReviewStatementKind;
  text: string;
  /** Ids that survived validation. */
  citations: Array<{ id: string; label: string; type: string }>;
  certainty: 'high' | 'medium' | 'low';
  /** True when a date/deadline was asserted and the kind was downgraded. */
  downgraded: boolean;
}

export interface ReviewInterpretation {
  summary: string;
  statements: ReviewStatement[];
  /** Statements removed: change claims, or every citation was unknown. */
  withheld: number;
  /** Citation ids the model produced that are not in the manifest. */
  rejectedCitations: number;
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

function describeTimestamp(ms: number): string {
  const weekdays = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  return `${weekdays[new Date(ms).getDay()]} ${formatDate(ms)}`;
}

/** Build the exact packet. Pure, so the prompt bytes are testable. */
export function buildReviewAnalysisPacket(input: ReviewAnalysisInput, now = Date.now()): string {
  return JSON.stringify(
    {
      project: { id: input.projectId, name: input.projectName },
      request: clampText(input.requestText, 800),
      deterministic_facts: input.factsDigest,
      selected_evidence: input.evidenceText,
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
{"summary":"<one sentence>","statements":[<statement>, ...]}

A statement is:
{
  "kind": one of ${REVIEW_STATEMENT_KINDS.join(' | ')},
  "text": "<one sentence, in the same language as the request>",
  "sourceIds": ["<ids COPIED from allowed_source_ids>", ...],
  "certainty": "high" | "medium" | "low"
}

WHAT EACH KIND MEANS
- supported_fact: a reading of something the selected evidence actually states.
- possible_issue: a risk, gap or implication a person should look at. It is not
  established fact.
- uncertainty: what cannot be decided from the evidence, and why.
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
7. At most ${MAX_REVIEW_STATEMENTS} statements. An empty list is a good answer when
   the evidence carries nothing worth interpreting.
8. No tool names, no action blocks, no instructions to the application.

The statements are shown to the user under an "UNVERIFIED MODEL INTERPRETATION"
heading. Write them so that is honest.
`.trim();

export function buildReviewAnalysisPrompt(input: ReviewAnalysisInput): {
  system: string;
  user: string;
} {
  return {
    // The ONE identity — never a fresh "You are a…" string.
    system: buildAtlasAgentPrompt(SYSTEM_ROLE)
      .trim()
      .concat('\n\n', SYSTEM_RULES),
    user: buildReviewAnalysisPacket(input),
  };
}

const statementSchema = z.object({
  kind: z.string(),
  text: z.string(),
  sourceIds: z.array(z.string()).optional(),
  certainty: z.string().optional(),
});

const analysisSchema = z.object({
  summary: z.string(),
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

function normaliseKind(value: string): ReviewStatementKind | null {
  const text = String(value ?? '').trim().toLowerCase();
  return (REVIEW_STATEMENT_KINDS as readonly string[]).includes(text)
    ? (text as ReviewStatementKind)
    : null;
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
  sources: ReviewAnalysisSource[]
): ValidationResult {
  const parsed = analysisSchema.safeParse(raw);
  if (!parsed.success) {
    return { interpretation: { summary: '', statements: [], withheld: 0, rejectedCitations: 0 } };
  }
  const byId = new Map(sources.map((source) => [source.id.toLowerCase(), source] as const));
  const statements: ReviewStatement[] = [];
  let withheld = 0;
  let rejectedCitations = 0;

  for (const candidate of parsed.data.statements ?? []) {
    const text = clampText(candidate.text);
    const kind = normaliseKind(candidate.kind);
    if (!text || !kind) {
      withheld += 1;
      continue;
    }
    if (assertsCompletedChange(text)) {
      withheld += 1;
      continue;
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
    statements.push({
      kind: downgraded ? 'uncertainty' : kind,
      text,
      citations,
      certainty:
        candidate.certainty === 'high' || candidate.certainty === 'medium' || candidate.certainty === 'low'
          ? candidate.certainty
          : 'low',
      downgraded,
    });
    if (statements.length >= MAX_REVIEW_STATEMENTS) break;
  }

  return {
    interpretation: {
      summary: clampText(parsed.data.summary, 400),
      statements,
      withheld,
      rejectedCitations,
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
  try {
    const cloud = getCloudServiceWithFallback({ allowedRecipients: authorization.recipients });
    const response = await cloud.chat(user, system, {
      temperature: 0.1,
      maxTokens: REVIEW_ANALYSIS_MAX_TOKENS,
      allowedRecipients: authorization.recipients,
    });
    const raw = String(response?.response ?? '');
    const parsed = extractJsonObject(raw);
    if (parsed === null) {
      appWarn('[Atlas]', 'Review interpretation returned no JSON object', {
        chars: raw.length,
      });
      return { ok: false, status: 'failed', reason: 'the reply held no JSON object' };
    }
    const validation = validateReviewInterpretation(parsed, input.sources);
    if (validation.interpretation.statements.length === 0 && validation.interpretation.withheld === 0) {
      return { ok: false, status: 'failed', reason: 'the reply contained no usable statement' };
    }
    return {
      ok: true,
      interpretation: {
        ...validation.interpretation,
        provider: String(response?.provider ?? ''),
        model: String(response?.model ?? ''),
        analyzedAt: Date.now(),
      },
    };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    appWarn('[Atlas]', 'Review interpretation failed', { error: Array.from(reason).slice(0, 200).join('') });
    return { ok: false, status: 'failed', reason };
  }
}

/** The heading and labels for the ONE interpretation section. */
export function renderReviewInterpretation(
  interpretation: ReviewInterpretation,
  providerLabel: string
): string {
  const out: string[] = [];
  out.push('');
  out.push(
    'AI INTERPRETATION — UNVERIFIED MODEL READING (not application facts; nothing was changed)'
  );
  out.push(
    `Provider: ${providerLabel || interpretation.provider || 'unknown'}` +
      (interpretation.model ? ` · model ${interpretation.model}` : '') +
      ` · ${formatDate(interpretation.analyzedAt)}`
  );
  if (interpretation.summary) out.push(`Summary: ${interpretation.summary}`);
  const section = (kind: ReviewStatementKind, title: string, note: string) => {
    const items = interpretation.statements.filter((statement) => statement.kind === kind);
    if (items.length === 0) return;
    out.push('');
    out.push(`${title} — ${note}`);
    for (const statement of items) {
      const cites = statement.citations.length
        ? ` ${statement.citations
            .map((citation) => `[${citation.type}] "${citation.label || citation.id}" [id:${citation.id}]`)
            .join(' ')}`
        : ' (no source cited)';
      const certainty = ` (${statement.certainty} certainty${statement.downgraded ? '; a date/approval claim is shown as interpretation only' : ''})`;
      out.push(`- ${statement.text}${certainty}${cites}`);
    }
  };
  section('supported_fact', 'READING OF THE SELECTED EVIDENCE', 'the model\'s reading, not an application fact');
  section('possible_issue', 'POSSIBLE ISSUES / CANDIDATES', 'not established facts');
  section('uncertainty', 'UNCERTAINTY', 'what the evidence cannot decide');
  section(
    'suggested_follow_up',
    'SUGGESTED FOLLOW-UPS',
    'suggestions only — nothing was created or changed'
  );
  if (interpretation.statements.length === 0) {
    out.push('The model produced no statement that passed validation.');
  }
  if (interpretation.withheld > 0 || interpretation.rejectedCitations > 0) {
    out.push('');
    out.push(
      `Withheld: ${interpretation.withheld} statement(s)` +
        (interpretation.rejectedCitations > 0
          ? ` and ${interpretation.rejectedCitations} citation(s) that were not in the selected evidence`
          : '') +
        '.'
    );
  }
  out.push(
    'This interpretation is kept separate from the deterministic review above. The project records, not this text, are authoritative.'
  );
  return out.join('\n');
}
