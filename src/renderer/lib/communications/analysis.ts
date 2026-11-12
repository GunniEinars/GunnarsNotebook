/**
 * The bounded analysis: one communication in, a validated set of findings out.
 *
 * This is the ONE place in the feature where a model runs, and it is deliberately
 * the smallest possible use of one:
 *
 *   - It runs on **cloud only** (`getCloudServiceWithFallback()`, the frozen
 *     OpenRouter → Gemini Direct path). A 4B on CPU is not asked to reason about
 *     a mailbox: §47 is explicit, and the local model contract was certified for
 *     bounded single-step work, not for broad correspondence reasoning.
 *   - It sees ONE communication, up to FOUR sibling thread messages labelled
 *     `earlier`/`later`, the project's
 *     identity and a bounded candidate list built from real rows. Never the whole
 *     project, never the mailbox (§35).
 *   - It is asked for **what it read**, not what to do: which candidate row, which
 *     verbatim excerpt, which verbatim date phrase. The tool, the frozen
 *     arguments and every date are the app's job.
 *   - Its output is schema-validated and then semantically validated
 *     (`findings.ts`). Invalid output is a refusal that leaves the communication
 *     available for a later retry, never a guess.
 */

import { z } from 'zod';
import { getCloudServiceWithFallback } from '../cloudProviderFactory';
import { cloudAvailable } from '../aiRouting';
import { isTurnCloudAuthorizationActive, type TurnCloudAuthorization } from '../cloudConsent';
import { buildAtlasAgentPrompt } from '../atlasPrompt';
import { buildLiveContextBundle } from '../context';
import type { CanonicalStatePart, ContextProvenance, ProjectEvidencePart } from '../context';
import { appWarn } from '../../store/useLogStore';
import { extractJsonObject } from '../modelJson';
import { formatDate } from '../dateFormat';
import { ANALYSIS_VERSION, CERTAINTIES, ENTITY_RELATIONS, FINDING_KINDS, normalizeRelation } from './types';
import type { CommunicationAnalysis, CommunicationFinding, CommunicationKind } from './types';
import type { EntityCandidate } from './entityCandidates';

/** One communication's content, bounded. */
const MAX_BODY_CHARS = 2000;
/** How much of each sibling thread message is included. */
const MAX_THREAD_MESSAGE_CHARS = 900;
/**
 * Never a 100-message thread (§36). Four siblings are enough to see both the
 * immediate context and a LATER reply that already answers this message — the
 * 3.79.51 audit found two stale proposals (a question answered later in the same
 * thread) because only the two newest siblings were shown and rule 4 told the
 * model to ignore them.
 */
export const MAX_THREAD_MESSAGES = 4;

export interface AnalysisPacket {
  communication: {
    kind: CommunicationKind;
    subject: string;
    from: string;
    receivedAt: string;
    body: string;
  };
  thread: Array<{
    receivedAt: string;
    from: string;
    body: string;
    /**
     * `earlier` / `later` relative to THIS message. A later reply can already
     * answer the message being read, and the model must be able to tell the
     * difference rather than treating every sibling as prior context.
     */
    relation: 'earlier' | 'later';
  }>;
  project: { id: string; name: string; number: string };
  candidates: Array<{
    id: string;
    type: string;
    label: string;
    status: string;
    date?: string;
    detail?: string;
  }>;
  today: string;
}

/**
 * A candidate row as the analysis seam sees it. An ordinary register row
 * (`EntityCandidate`) carries no provenance and is canonical state. A producer
 * that already knows a candidate is generated narrative may stamp it — the
 * explicit `modelGenerated` flag and/or the Stage-5 `provenance` it owns — and
 * the `communication_analysis` profile then refuses it. This is the signal the
 * M-1 backstop reads; without it the profile rule would be unreachable through
 * this production path.
 */
export interface AnalysisCandidate extends EntityCandidate {
  /** True when the candidate IS model-generated narrative (gated by profile). */
  modelGenerated?: boolean;
  /** The candidate's Stage-5 provenance, when the producer already owns it. */
  provenance?: ContextProvenance;
}

export interface AnalysisInput {
  kind: CommunicationKind;
  subject: string;
  body: string;
  senderName: string;
  senderEmail: string;
  /** The communication's OWN timestamp — the reference for every date. */
  timestamp: number;
  projectId: string;
  projectName: string;
  projectNr: string;
  candidates: AnalysisCandidate[];
  thread: Array<{
    timestamp: number;
    sender: string;
    body: string;
    /** Optional for older callers/tests; derived from the timestamps when absent. */
    relation?: 'earlier' | 'later';
  }>;
}

/**
 * Build the packet. Pure, so the exact bytes the model sees are testable — this
 * is the one place where a prompt change is a behaviour change.
 */
export function buildAnalysisPacket(input: AnalysisInput): AnalysisPacket {
  return {
    communication: {
      kind: input.kind,
      subject: input.subject.slice(0, 300),
      from: [input.senderName, input.senderEmail ? `<${input.senderEmail}>` : ''].join(' ').trim(),
      // The reference date, stated as a date AND a weekday, so tense and relative
      // phrases are readable without the model having to do any arithmetic.
      receivedAt: describeTimestamp(input.timestamp),
      body: String(input.body ?? '').slice(0, MAX_BODY_CHARS),
    },
    thread: input.thread.slice(0, MAX_THREAD_MESSAGES).map((m) => ({
      receivedAt: describeTimestamp(m.timestamp),
      from: m.sender,
      body: String(m.body ?? '').slice(0, MAX_THREAD_MESSAGE_CHARS),
      relation: m.relation ?? (m.timestamp > input.timestamp ? 'later' : 'earlier'),
    })),
    project: { id: input.projectId, name: input.projectName, number: input.projectNr },
    candidates: input.candidates.slice(0, 60).map((c) => ({
      id: c.id,
      type: c.entityType,
      label: c.label,
      status: c.status,
      ...(c.date ? { date: formatDate(c.date) } : {}),
      ...(c.detail ? { detail: c.detail } : {}),
    })),
    today: formatDate(Date.now()),
  };
}

/** Local weekday + date, assembled from the date's own fields (never Intl). */
function describeTimestamp(ms: number): string {
  const dt = new Date(ms);
  const weekdays = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  return `${weekdays[dt.getDay()]} ${formatDate(ms)}`;
}

const SYSTEM_ROLE = 'You read one project communication and report what it changes.';

const SYSTEM_RULES = `
You are reading ONE message that has already been matched to ONE project. Your job
is to report what the message MEANS for that project's records — nothing else.

Return ONLY a single JSON object, no prose, no markdown fences, matching exactly:
{"summary":"<one sentence>","findings":[<finding>, ...]}

A finding is:
{
  "kind": one of ${FINDING_KINDS.join(' | ')},
  "entityType": "rfi" | "deliverable" | "task" | "risk" | "",
  "entityId": "<an id COPIED from the candidate list, or \\"\\">",
  "evidence": "<a sentence COPIED WORD FOR WORD from the message>",
  "certainty": one of ${CERTAINTIES.join(' | ')},
  "relation": one of ${ENTITY_RELATIONS.join(' | ')},
  "dateText": "<the date phrase COPIED WORD FOR WORD, or \\"\\">",
  "dateField": "due" | "start" | "",
  "statusText": "<the status word the message uses, or \\"\\">",
  "title": "<a short title, only for new_action and risk_signal>",
  "description": "<one sentence, only for new_action and risk_signal>",
  "loop": {"kind": "<see OPEN LOOPS>", "owner": "user" | "them" | "unknown", "dueText": "<copied date phrase or \\"\\">"}
}

WHAT EACH KIND MEANS
- rfi_answer: the message answers a question that is tracked as an RFI.
- deliverable_date_change: a deliverable's planned date moves.
- task_date_change: a task's date moves or is asked to move.
- task_status_change: a task becomes done, blocked, in progress or in review.
- new_action: the message asks for work that no existing task covers.
- decision: a decision was made. Information only — never an update.
- risk_signal: a new risk, problem or threat appears.
- schedule_impact: the message has a schedule consequence worth knowing.
- commitment: someone promises something they are not asking you to do.
- information_only: useful project information with no change.

WHAT EACH RELATION MEANS — and it is NOT the same question as the kind
- related: on the same subject, but it does not change anything.
- informs: it adds context or a fact worth knowing, without settling anything.
- answers: it actually answers the question — it says what to do, or states the
  outcome. "We will answer this tomorrow" is NOT an answer; it is "related".
- modifies: it changes a value the record already holds (a date, a status).
- contradicts: it disputes or withdraws an earlier statement. Not an update —
  a person has to decide.
- supersedes: it replaces an earlier statement with a new one. Not an update —
  a person has to decide.

OPEN LOOPS — the obligation a message leaves unresolved
The "loop" field is how you say that this message leaves something OUTSTANDING
that no task, RFI, risk or deliverable in this project already covers. Include
it ONLY when the message itself states an obligation and nothing else here
represents it. Otherwise omit it entirely.
- kind is one of:
  needs_response     the sender expects an answer from us.
  waiting_on         we are waiting for the sender (or someone) to deliver.
  decision_needed    a person must choose something.
  follow_up          something should be checked or chased later.
  commitment         someone promises to do something themselves.
  deadline           a stated due date for something already in flight.
  blocked            something cannot proceed until a dependency clears.
  needs_classification  it matters but no one has decided what it is.
- owner: "user" when WE owe the next step, "them" when THEY do, "unknown"
  otherwise. Never guess: "unknown" is a real answer.
- dueText: the due phrase COPIED WORD FOR WORD ("before Friday", "fyrir
  föstudag"), or "". NEVER compute a date.
Rules for loops, and they are strict:
- A sentence that merely informs creates NO loop. "The meeting was moved" is
  information, not an obligation.
- A hedged promise ("we aim to send it Friday") is still a loop — include it,
  and quote the hedge in "evidence" so its certainty is carried, not upgraded.
- Do NOT create a loop for work you already reported as new_action, risk_signal
  or an update to an existing row: the record is the obligation.

TENTATIVE LANGUAGE MUST SURVIVE
"stefnum á", "ætti að vera", "líklega", "vonandi", "að því gefnu að", "expect",
"probably", "should be", "we aim to" — these are NOT commitments. Quote them, keep
the hedge in "evidence", and use certainty "likely" or "watch", never "confirmed".
A hedged statement read as a fact is the worst mistake you can make here.

RULES THAT ARE NOT NEGOTIABLE
1. "evidence" and "dateText" MUST be copied word for word from the message. Never
   paraphrase them, and never write a sentence the message does not contain.
2. NEVER work out a date yourself. Do not convert "Thursday" into a calendar date.
   Copy the phrase. The application resolves dates against the message's own
   timestamp, and your arithmetic would be ignored anyway.
3. "entityId" MUST be an id that appears in CANDIDATES below, exactly as written.
   If the message does not clearly refer to one of those rows, leave it empty and
   use "information_only" instead. NEVER invent or guess an id.
4. Report ONLY what this message states. Do not use knowledge from other messages
   to invent findings (the thread context is for understanding, not for new
   findings), and do not add work the message does not ask for. Exception: a
   thread message whose "relation" is "later" is NEWER than this message. If it
   answers this message's question, settles its request, or corrects it, then
   this message is SUPERSEDED: report it as "information_only" with relation
   "related" (or "supersedes" when the later reply replaces it), and create NO
   new_action, risk_signal or update from the earlier message. The later reply is
   the current truth. A later reply must never create a finding of its own here.
5. Emails are mostly routine. If the message changes nothing, return
   {"summary":"<one sentence>","findings":[]}. An empty list is a good answer.
6. Never propose a date you cannot quote. "Early October" is not a date — report it
   as information_only.
7. Write "summary" in the same language as the message.
`.trim();

export type AnalysisOutcome =
  | { ok: true; analysis: CommunicationAnalysis }
  | { ok: false; error: string; retryable: boolean };

const findingSchema = z.object({
  kind: z.string(),
  entityType: z.string().optional(),
  entityId: z.string().optional(),
  evidence: z.string(),
  certainty: z.string().optional(),
  relation: z.string().optional(),
  dateText: z.string().optional(),
  dateField: z.string().optional(),
  statusText: z.string().optional(),
  title: z.string().optional(),
  description: z.string().optional(),
  loop: z
    .object({
      kind: z.string(),
      owner: z.string().optional(),
      dueText: z.string().optional(),
    })
    .optional(),
});

const analysisSchema = z.object({
  summary: z.string(),
  findings: z.array(findingSchema).max(12),
});

/** Tolerate a fenced block or leading prose — the same tolerance the Skills use. */
function parseModelJson(raw: string): unknown {
  return extractJsonObject(raw);
}

/** The output budget for one analysis. A real reply measured 39–191 tokens. */
export const ANALYSIS_MAX_TOKENS = 900;

/**
 * A meeting-minutes message can legitimately need more JSON than a short email:
 * two live G9 meeting summaries were cut off at 900 tokens, retried identically,
 * and ended `failed` after three attempts. A truncation is a BUDGET problem, not
 * a prose problem, so the one bounded retry gets a larger budget and a compact
 * instruction instead of repeating the same request. Still bounded: if the
 * larger reply is also truncated, the message stays queued and a later review
 * retries it — nothing is fabricated from a partial object.
 */
export const ANALYSIS_REPAIR_MAX_TOKENS = 2400;

/**
 * A reply that could not be used, with its CAUSE. The stored error used to be
 * "the reply was not the expected JSON shape" for every failure, which hid the
 * real one on the live mailbox: every failing reply had used exactly the
 * 900-token budget (a reasoning model thinking at maximum effort), and the
 * identical retry was cut off the same way. Only counts and schema paths are
 * recorded — never the reply text.
 */
export class UnusableReplyError extends Error {
  constructor(message: string, readonly truncated: boolean) {
    super(message);
    this.name = 'UnusableReplyError';
  }
}

export function describeUnusableReply(
  raw: string,
  parsed: unknown,
  issues: ReadonlyArray<{ path: ReadonlyArray<PropertyKey>; message: string }>,
  completionTokens: number | undefined,
  maxTokens: number = ANALYSIS_MAX_TOKENS,
): UnusableReplyError {
  if (typeof completionTokens === 'number' && completionTokens >= maxTokens) {
    return new UnusableReplyError(
      `the reply was cut off at the ${maxTokens}-token output limit (${raw.length} chars of text)`,
      true,
    );
  }
  if (parsed === null) return new UnusableReplyError(`the reply held no JSON object (${raw.length} chars)`, false);
  const first = issues[0];
  const where = first ? `${first.path.map(String).join('.') || '(root)'}: ${first.message}` : 'unknown';
  return new UnusableReplyError(`the reply was not the expected JSON shape (${where})`, false);
}

export function buildAnalysisPrompt(packet: AnalysisPacket): { system: string; user: string } {
  return {
    // Composed from the ONE identity (`buildAtlasAgentPrompt`), never a fresh
    // "You are a…" string — the language of the summary is stated in the rules
    // because this stage produces a sentence a person reads.
    system: buildAtlasAgentPrompt(SYSTEM_ROLE)
      .trim()
      .concat('\n\n', SYSTEM_RULES),
    user: JSON.stringify(packet, null, 1),
  };
}

/**
 * STAGE 6 PHASE 7 — the `communication_analysis` profile.
 *
 * The canonical candidate records the model may name are selected through the
 * ONE ContextBundle: scope (this project) → profile membership (canonical_state
 * for ordinary rows, project_evidence only for a producer-stamped generated row
 * so its provenance reaches the profile gate; never durable assertions /
 * continuity / open loops / work products) → deterministic dedupe → budget. The
 * packet SHAPE is unchanged — the surviving ids are re-read from the input, so
 * downstream validation and the model contract are untouched.
 *
 * FAIL CLOSED. When the bundle builds but admits NOTHING, the selected set is
 * EMPTY. It must never fall back to the original list: that would re-offer
 * candidates the bundle refused (out of scope, wrong profile, over budget) to a
 * model whose entire contract is "name only an id from this list". The original
 * list is returned only when there is nothing to select at all (no candidates,
 * no project to scope against) — never to reverse a decision the bundle actually
 * made, and never after a policy-engine failure.
 *
 * A POLICY FAILURE IS ALSO EMPTY. If the bundle cannot be built (the policy
 * engine throws), the safe set is zero candidates: a model that cannot be told
 * which ids are permitted must not be told "here are all of them". The previous
 * `catch { return input }` re-offered the original list, which is a bypass of
 * the very policy that failed.
 */
export function selectAnalysisCandidates(input: AnalysisInput): AnalysisInput {
  if (input.candidates.length === 0 || !input.projectId) return input;
  try {
    // A candidate the producer stamped as generated narrative is routed through
    // `project_evidence` so its provenance reaches the profile gate; an ordinary
    // row stays `canonical_state`, exactly as Phase 7 decided.
    const canonical: CanonicalStatePart[] = [];
    const evidence: ProjectEvidencePart[] = [];
    for (const c of input.candidates) {
      const body = `${c.entityType} ${c.label} (${c.status})`;
      if (c.provenance || c.modelGenerated !== undefined) {
        evidence.push({
          id: c.id,
          body,
          sourceId: c.id,
          projectId: input.projectId,
          ...(c.provenance ? { provenance: c.provenance } : {}),
          ...(c.modelGenerated !== undefined ? { modelGenerated: c.modelGenerated } : {}),
        });
      } else {
        canonical.push({ id: c.id, body, sourceId: c.id, projectId: input.projectId });
      }
    }
    const bundle = buildLiveContextBundle({
      profile: 'communication_analysis',
      projectId: input.projectId,
      sources: { canonical, evidence },
    });
    const byId = new Map(input.candidates.map((c) => [c.id, c]));
    const ordered = bundle.candidates
      .map((c) => byId.get(c.id))
      .filter((c): c is AnalysisInput['candidates'][number] => Boolean(c));
    // `ordered` may be empty — that is the bundle's decision, and it is kept.
    return { ...input, candidates: ordered };
  } catch {
    // CONTEXT POLICY FAILURE != BYPASS POLICY. Offer zero candidates: a model
    // whose contract is "name only an id from this list" must be handed an
    // empty list, never the original one, when selection could not complete.
    return { ...input, candidates: [] };
  }
}

/**
 * Run the bounded analysis for ONE communication. Never throws; a failure is a
 * value, because "the provider is down" must leave the message queued rather than
 * produce a finding (§46).
 */
export async function analyzeCommunication(
  input: AnalysisInput,
  authorization: TurnCloudAuthorization
): Promise<AnalysisOutcome> {
  if (!cloudAvailable()) {
    // Offline, or cloud not configured. The message stays pending: §47 forbids
    // inventing intelligence, and starting the 4B on a mailbox violates the
    // certified local model contract.
    return { ok: false, error: 'no cloud provider is configured', retryable: true };
  }
  // Email bodies and project rows are content. No provider request may be
  // constructed without a live grant for THIS batch and THESE recipients.
  if (
    !authorization?.recipients?.length ||
    !isTurnCloudAuthorizationActive(authorization)
  ) {
    return {
      ok: false,
      error: 'cloud authorization is not active for this communications batch',
      retryable: true,
    };
  }

  // STAGE 6 PHASE 7 — candidate admission through the `communication_analysis`
  // ContextBundle (scope/profile/dedupe/budget), then the unchanged renderer.
  const packet = buildAnalysisPacket(selectAnalysisCandidates(input));
  const { system, user } = buildAnalysisPrompt(packet);

  const call = async (
    prompt: string,
    maxTokens: number = ANALYSIS_MAX_TOKENS
  ): Promise<CommunicationAnalysis> => {
    const cloud = getCloudServiceWithFallback({
      allowedRecipients: authorization.recipients,
    });
    const response = await cloud.chat(prompt, system, {
      temperature: 0.1,
      maxTokens,
      allowedRecipients: authorization.recipients,
    });
    const raw = String(response?.response ?? '');
    const parsed = parseModelJson(raw);
    const shaped = analysisSchema.safeParse(parsed);
    if (!shaped.success) {
      throw describeUnusableReply(
        raw,
        parsed,
        shaped.error.issues,
        response?.usage?.completion_tokens,
        maxTokens
      );
    }
    return {
      summary: String(shaped.data.summary ?? '').slice(0, 400),
      findings: shaped.data.findings.map(toFinding),
      analyzedAt: Date.now(),
      version: ANALYSIS_VERSION,
    };
  };

  try {
    return { ok: true, analysis: await call(user) };
  } catch (first) {
    // A reply cut off at the output limit is a BUDGET problem, not a model that
    // "answered in prose" — the same request with the same cap repeats the same
    // truncation (measured on two live G9 meeting summaries). ONE larger-budget
    // retry with a compact instruction; the result is still read by the same
    // schema, validator and evidence checks.
    if (first instanceof UnusableReplyError && first.truncated) {
      appWarn('[Communications]', 'Analysis reply was cut off; retrying with a larger output budget', {
        error: first.message,
      });
      try {
        const repaired = await call(
          `${user}\n\nIMPORTANT: your previous reply was cut off at the output limit. Reply with a COMPACT JSON object and NOTHING else. Keep the summary and every evidence quote short; do not add commentary.`,
          ANALYSIS_REPAIR_MAX_TOKENS,
        );
        return { ok: true, analysis: repaired };
      } catch (second) {
        appWarn('[Communications]', 'Analysis reply was still unusable after the larger budget', {
          error: String(second),
        });
        return { ok: false, error: String(second), retryable: true };
      }
    }
    // ONE bounded retry: a model that answered in prose can still answer in JSON.
    try {
      const retry = await call(
        `${user}\n\nIMPORTANT: your previous reply was not valid JSON for this task. Reply with the JSON object and NOTHING else.`,
      );
      return { ok: true, analysis: retry };
    } catch (second) {
      appWarn('[Communications]', 'Analysis did not return usable JSON', {
        subject: input.subject,
        first: String(first),
        second: String(second),
      });
      return { ok: false, error: String(second), retryable: true };
    }
  }
}

function toFinding(raw: z.infer<typeof findingSchema>): CommunicationFinding {
  const entityType = ['rfi', 'deliverable', 'task', 'risk'].includes(String(raw.entityType))
    ? (raw.entityType as CommunicationFinding['entityType'])
    : undefined;
  return {
    kind: String(raw.kind).trim().toLowerCase() as CommunicationFinding['kind'],
    entityType,
    entityId: raw.entityId ? String(raw.entityId).trim() : undefined,
    evidence: String(raw.evidence ?? '').trim(),
    certainty: (CERTAINTIES as readonly string[]).includes(String(raw.certainty))
      ? (raw.certainty as CommunicationFinding['certainty'])
      : 'uncertain',
    // Read loosely here; validation decides. An unknown word DERIVES from the
    // kind rather than voiding the finding — the relation is a qualifier on a
    // finding whose action is chosen by `kind`.
    relation: normalizeRelation(raw.relation, String(raw.kind).trim().toLowerCase() as CommunicationFinding['kind']),
    dateText: raw.dateText ? String(raw.dateText).trim() : undefined,
    dateField:
      raw.dateField === 'start' ? 'start' : raw.dateField === 'due' ? 'due' : undefined,
    statusText: raw.statusText ? String(raw.statusText).trim() : undefined,
    title: raw.title ? String(raw.title).trim() : undefined,
    description: raw.description ? String(raw.description).trim() : undefined,
    // Read loosely; `readFindingLoop` validates the vocabulary and resolves the
    // date against the message's own timestamp.
    ...(raw.loop && typeof raw.loop === 'object' && String(raw.loop.kind ?? '').trim()
      ? {
          loop: {
            kind: String(raw.loop.kind).trim().toLowerCase(),
            owner: raw.loop.owner ? String(raw.loop.owner).trim().toLowerCase() : undefined,
            dueText: raw.loop.dueText ? String(raw.loop.dueText).trim() : undefined,
          },
        }
      : {}),
  };
}
