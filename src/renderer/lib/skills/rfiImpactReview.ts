/**
 * `rfi_impact_review` — Skill 2, bounded inference.
 *
 * "Review currently unresolved RFIs against near-term project work and
 * identify the ones that may materially affect execution."
 *
 * The pipeline is deliberately linear and mostly deterministic (brief §11):
 *
 *   trusted projectId → deterministic retrieval → small pre-resolved dataset
 *   → bounded model inference (ZERO tools) → strict structured output
 *   → schema + reference validation → SkillExecutionResult
 *
 * The model receives only unresolved RFIs and a short, already-filtered list
 * of near-term/linked tasks — never the full database, never a tool, never
 * project-selection authority. This is `entityPreflight.ts`'s own lesson
 * ("the agent runtime should live in software wherever software can be
 * certain") applied to a Skill instead of a chat turn.
 *
 * The system prompt below is a "pure extraction stage" — the same category as
 * the date parser at the top of `toolExecutor.ts` — and is allowlisted in
 * `atlasIdentityCoverage.test.ts` for exactly that reason: its output is
 * structured data validated against a schema, never shown to a user verbatim,
 * and it is not a second Atlas persona.
 */

import { z } from 'zod';
import type { SkillDefinition, SkillExecutionContext } from './types';
import { ipc } from '../ipc';
import { isAwaitingResponse } from '../rfiStatus';
import { isOpenTask } from '../taskStatus';
import { cloudAvailable } from '../aiRouting';
import {
  authorizeFeatureCloudDispatch,
  featureCloudService,
} from '../featureCloudConsent';
import { extractJsonObject } from '../modelJson';
import { ollamaService } from '../ollamaService';
import { MODELS } from '../models';
import { appWarn } from '../../store/useLogStore';
import type { Rfi, Task } from '../bindings';
import { rfiLabel } from './deadlineReview';

const inputSchema = z.object({
  lookaheadDays: z.number().int().min(1).max(30).default(14),
});
export type RfiImpactReviewInput = z.infer<typeof inputSchema>;

/**
 * The RAW shape the model is asked to produce — see SYSTEM_PROMPT below. It
 * deliberately carries NO `label`, `reviewSummary` or `truncated`: those are
 * DERIVED by `execute()` from data the model is not asked to emit, and
 * requiring them here would reject every well-formed reply the model actually
 * sends. (`atlasRuntime/claimCheck.ts`'s lesson in a different register: the
 * tool must not demand from the model something the code already knows.)
 */
const modelFindingSchema = z.object({
  rfiId: z.string(),
  impact: z.enum(['none', 'watch', 'material']),
  reasons: z.array(z.string().min(1)).max(5).default([]),
  affectedTaskIds: z.array(z.string()).default([]),
  recommendedNextStep: z.string().optional(),
});
const modelOutputSchema = z.object({
  findings: z.array(modelFindingSchema),
});
// NOTE: the model is deliberately NOT asked for a `materialCount`, and none is
// read even if one is emitted (zod strips unknown keys). Counting its own
// output is arithmetic the app must own — `costEstimate/`/`scheduling.ts`'s
// "computed, never chosen" applied here. A contradictory model summary field
// can therefore never disagree with the deterministic count below.

/** The shape `execute()` returns, and the executor validates. `label` IS
 *  required here: the enrichment step below always sets it from the RFI row. */
const findingSchema = modelFindingSchema.extend({ label: z.string() });
export type RfiImpactFinding = z.infer<typeof findingSchema>;

const outputSchema = z.object({
  findings: z.array(findingSchema),
  materialCount: z.number().int().min(0),
  /** Truncation stats so the renderer can honestly say when the review was partial. */
  reviewSummary: z.object({
    reviewedRfis: z.number().int().min(0),
    totalUnresolved: z.number().int().min(0),
    reviewedTasks: z.number().int().min(0),
    totalRelevantTasks: z.number().int().min(0),
  }),
  /** True when the input dataset was actually bounded by `MAX_RFIS`/`MAX_TASKS`. */
  truncated: z.boolean(),
});
export type RfiImpactReviewOutput = z.infer<typeof outputSchema>;

const DAY_MS = 86_400_000;
const MAX_RFIS = 15;
const MAX_TASKS = 20;

const SYSTEM_PROMPT = `You are a construction-RFI impact classifier. You are given a list of unresolved RFIs and a list of nearby project tasks, each carrying its own id.

Your ONLY job: for EVERY RFI listed below, decide whether it may materially affect the listed tasks.

Rules, all mandatory:
- Use ONLY the ids given to you below. NEVER invent an RFI id or a task id, and never reuse an id from outside this list.
- "impact" must be exactly one of: "none", "watch", "material".
- "affectedTaskIds" must be a subset of the task ids given below, or an empty array — never a task id not listed.
- "reasons" is a short list (at most 5) of concrete reasons grounded in the RFI's own subject/status below — never an invented fact.
- Include exactly one finding for every RFI listed below, even when its impact is "none".
- Return ONLY a single JSON object, no prose, no markdown code fences, matching exactly this shape:
{"findings":[{"rfiId":"<id>","impact":"none|watch|material","reasons":["..."],"affectedTaskIds":["<id>"],"recommendedNextStep":"..."}]}`;

function rfiLine(r: Rfi, now: number): string {
  const dueNote =
    typeof r.responseDue === 'number'
      ? r.responseDue < now
        ? `response overdue by ${Math.floor((now - r.responseDue) / DAY_MS)}d`
        : `response due in ${Math.ceil((r.responseDue - now) / DAY_MS)}d`
      : 'no response date recorded';
  return `- id: ${r.id} | subject: "${r.subject || 'Untitled'}" | status: ${r.status} | ${dueNote}`;
}

function taskLine(t: Task): string {
  const due = typeof t.dueDate === 'number' ? new Date(t.dueDate).toISOString().slice(0, 10) : 'no due date';
  return `- id: ${t.id} | title: "${t.title}" | status: ${t.status} | due: ${due}`;
}

function buildUserPrompt(rfis: Rfi[], tasks: Task[], lookaheadDays: number, now: number): string {
  const rfiBlock = rfis.map((r) => rfiLine(r, now)).join('\n');
  const taskBlock = tasks.length > 0 ? tasks.map(taskLine).join('\n') : '(no near-term or linked tasks found for this project)';
  return [
    `Unresolved RFIs (${rfis.length}):`,
    rfiBlock,
    '',
    `Tasks due within ${lookaheadDays} days, or already linked to one of the RFIs above (${tasks.length}):`,
    taskBlock,
  ].join('\n');
}

/** Tolerates a fenced ```json block or leading/trailing prose around the object — never trusts unparsed text. */
/**
 * Deliberately NOT `routedChat()`: that helper's `verify()` step runs
 * `checkTurnClaim`/`classifyTurn` against the reply, tuned for a conversational
 * turn that might claim a completed action — it would misclassify this
 * structured JSON payload and could append correction text into it, corrupting
 * the very output this Skill is about to parse. This reuses only the routing
 * POLICY `routedChat.ts` itself is built on (cloud if configured and
 * available, else local, with fallback) via `aiRouting.cloudAvailable()` —
 * never re-deriving that decision by hand (brief §17).
 */
async function callBoundedModel(
  userPrompt: string,
  maxTokens = 1800,
  strictJsonOnly = false,
  cloud: {
    projectId?: string;
    surface?: 'interactive' | 'headless';
    authorization?: import('../cloudConsent').TurnCloudAuthorization | null;
  } = {}
): Promise<string> {
  const prompt = strictJsonOnly
    ? `${userPrompt}\n\nIMPORTANT: your previous reply was not valid JSON. Reply with the JSON object and NOTHING else — no prose, no code fence, no trailing commentary.`
    : userPrompt;
  if (cloudAvailable()) {
    try {
      const gate = await authorizeFeatureCloudDispatch({
        feature: 'rfi_impact',
        subjectId: cloud.projectId,
        projectId: cloud.projectId ?? null,
        surface: cloud.surface ?? 'headless',
        content: prompt,
        payload: [{ role: 'user', content: prompt }],
        authorization: cloud.authorization,
      });
      if (!gate.allowed) throw new Error(gate.notice);
      const res = await featureCloudService(gate).chat(prompt, SYSTEM_PROMPT, {
        temperature: 0.1,
        maxTokens,
      });
      return res.response ?? '';
    } catch (e) {
      appWarn('[Skill:rfi_impact_review]', 'Cloud inference failed — falling back to local', { error: String(e) });
    }
  }
  const res = await ollamaService.executeChatRequest(prompt, SYSTEM_PROMPT, undefined, MODELS.foreground);
  return res.content ?? '';
}

/**
 * Parse and fully validate one model reply, or throw an `invalid_output` error.
 *
 * Extracted so the retry below re-runs EXACTLY the same deterministic checks.
 * Every one of them is a reason to reject, never a partial trust: a reply that
 * invents an id, repeats one, or omits an RFI is not a usable review, and an
 * omitted RFI is not evidence of "no impact".
 */
type ModelFindings = z.infer<typeof modelOutputSchema>['findings'];

function validateModelOutput(
  raw: string,
  validRfiIds: Set<string>,
  validTaskIds: Set<string>
): { findings: ModelFindings } {
  const candidate = extractJsonObject(raw);
  if (candidate === null) {
    throw new Error(`invalid_output: model did not return parseable JSON (got: ${raw.slice(0, 160)})`);
  }

  // Validated against the MODEL's own shape — not the final output shape. The
  // derived fields (`label`, `reviewSummary`, `truncated`) do not exist yet and
  // are never asked of the model.
  const structural = modelOutputSchema.safeParse(candidate);
  if (!structural.success) {
    throw new Error(`invalid_output: ${structural.error.message}`);
  }

  const seenRfiIds = new Set<string>();
  for (const f of structural.data.findings) {
    if (!validRfiIds.has(f.rfiId)) {
      throw new Error(`invalid_output: referenced unknown RFI id "${f.rfiId}"`);
    }
    if (seenRfiIds.has(f.rfiId)) {
      throw new Error('invalid_output: the model returned more than one finding for the same RFI');
    }
    seenRfiIds.add(f.rfiId);
    for (const taskId of f.affectedTaskIds) {
      if (!validTaskIds.has(taskId)) {
        throw new Error(`invalid_output: referenced unknown task id "${taskId}"`);
      }
    }
  }
  if (seenRfiIds.size !== validRfiIds.size) {
    throw new Error(
      `invalid_output: the model reviewed ${seenRfiIds.size} of ${validRfiIds.size} RFI(s) — ` +
      'it must return exactly one finding for every RFI supplied'
    );
  }
  return { findings: structural.data.findings };
}

async function execute(input: RfiImpactReviewInput, context: SkillExecutionContext): Promise<RfiImpactReviewOutput> {
  const projectId = context.projectId!; // guaranteed by the executor's scope check
  const now = context.now ?? Date.now();

  const allRfis = (await ipc.rfi.list(projectId)) ?? [];
  const allUnresolved = allRfis.filter(isAwaitingResponse);
  const unresolved = allUnresolved
    .sort((a, b) => (a.responseDue ?? Infinity) - (b.responseDue ?? Infinity))
    .slice(0, MAX_RFIS);

  // Nothing outstanding — the deterministic, zero-model-call answer. This is
  // what makes "materialCount === 0 → deliver nothing" true by construction
  // on the common case, not a downstream check papering over a wasted call.
  if (unresolved.length === 0) {
    return { findings: [], materialCount: 0, reviewSummary: { reviewedRfis: 0, totalUnresolved: 0, reviewedTasks: 0, totalRelevantTasks: 0 }, truncated: false };
  }

  const horizon = now + input.lookaheadDays * DAY_MS;
  const allTasks = (await ipc.task.list(projectId)) ?? [];
  const nearTerm = allTasks.filter((t) => isOpenTask(t) && typeof t.dueDate === 'number' && t.dueDate <= horizon);
  const nearTermIds = new Set(nearTerm.map((t) => t.id));

  const linkedTaskIds = new Set<string>();
  for (const rfi of unresolved) {
    const links = await ipc.entityLink.list('rfi', rfi.id, projectId).catch(() => []);
    for (const l of links ?? []) {
      if (l.fromType === 'task') linkedTaskIds.add(l.fromId);
      if (l.toType === 'task') linkedTaskIds.add(l.toId);
    }
  }
  // A linked task is only relevant while it is still OPEN — `nearTerm` already
  // asks `isOpenTask`, and without the same predicate here a completed or
  // archived task linked to an RFI would be offered to the model as near-term
  // work, letting a finished task drive a "material" impact.
  const linkedOnly = allTasks.filter((t) => isOpenTask(t) && linkedTaskIds.has(t.id) && !nearTermIds.has(t.id));
  const candidateTasks = [...nearTerm, ...linkedOnly];
  const relevantTasks = candidateTasks.slice(0, MAX_TASKS);

  const validRfiIds = new Set(unresolved.map((r) => r.id));
  const validTaskIds = new Set(relevantTasks.map((t) => t.id));

  const userPrompt = buildUserPrompt(unresolved, relevantTasks, input.lookaheadDays, now);

  // One bounded retry, and only for `invalid_output`.
  //
  // Certified live on 3.1 Flash-Lite: 18 of 20 RFI reviews produced a valid
  // structured result and 2 failed with `invalid_output` whose raw text BEGAN
  // correctly (`{"findings":[{"rfiId":"…`) and then stopped — a truncated
  // object, i.e. a verbosity/budget problem rather than a comprehension one.
  // The retry asks for the same thing with more room and an explicit JSON-only
  // instruction, and the SECOND answer goes through exactly the same
  // deterministic validation as the first: a retry can rescue a truncated
  // reply, and can never launder an invalid one.
  let structural: { findings: ModelFindings } | null = null;
  // EVERY attempt's reason is kept and reported, not just the last one. The two
  // failure modes are different (a truncated reply parses to nothing; a short
  // reply parses fine and omits an RFI), and which one came second is an
  // accident of sampling — reporting only it would hide the more actionable of
  // the two as often as not.
  const rejectionReasons: string[] = [];
  for (let attempt = 0; attempt < 2; attempt++) {
    const raw = await callBoundedModel(userPrompt, attempt === 0 ? 1800 : 3000, attempt > 0, {
      projectId,
      surface: context.surface,
      authorization: context.authorization,
    });
    try {
      structural = validateModelOutput(raw, validRfiIds, validTaskIds);
      break;
    } catch (e) {
      const reason = e instanceof Error ? e.message : String(e);
      rejectionReasons.push(reason);
      appWarn('[Skill:rfi_impact_review]', `Bounded inference rejected (attempt ${attempt + 1}/2)`, {
        error: reason,
      });
    }
  }
  if (!structural) {
    throw new Error(
      `invalid_output: no usable review after ${rejectionReasons.length} attempt(s) — ` +
        rejectionReasons.map((r, i) => `(${i + 1}) ${r}`).join(' ')
    );
  }

  // Enrich findings with a human-readable label the renderer can show directly
  // — never surface a raw UUID to the user (same discipline as
  // `commitmentsDisplay.ts`'s `projectRef()` and the hand-over's `rowRef()`).
  const rfiLabelMap = new Map(unresolved.map((r) => [r.id, rfiLabel(r)]));
  const enrichedFindings = structural.findings.map((f) => ({
    ...f,
    label: rfiLabelMap.get(f.rfiId) ?? f.rfiId,
  }));

  // `materialCount` is DERIVED here, never taken from the model (which is not
  // even asked for it). Counting is the app's arithmetic.
  const materialCount = enrichedFindings.filter((f) => f.impact === 'material').length;
  // A bound is only a truncation when something was actually left out — an
  // input of exactly MAX_RFIS is complete, not truncated.
  const truncated = allUnresolved.length > MAX_RFIS || candidateTasks.length > MAX_TASKS;
  return {
    findings: enrichedFindings,
    materialCount,
    reviewSummary: {
      // Coverage was validated above, so every supplied RFI was reviewed.
      reviewedRfis: enrichedFindings.length,
      totalUnresolved: allUnresolved.length,
      reviewedTasks: relevantTasks.length,
      totalRelevantTasks: candidateTasks.length,
    },
    truncated,
  };
}

export const rfiImpactReviewSkill: SkillDefinition<RfiImpactReviewInput, RfiImpactReviewOutput> = {
  id: 'rfi_impact_review',
  version: 1,
  name: 'RFI Impact Review',
  description:
    'Review currently unresolved RFIs against near-term project work and identify the ones that may materially affect execution. Bounded model inference — zero tools, ids restricted to a pre-resolved dataset.',
  scope: 'project',
  execution: 'bounded_inference',
  routingHints: [
    'RFI impact review',
    'review the unresolved RFIs',
    'which RFIs could affect upcoming work',
    'assess RFI impact',
    'áhrif fyrirspurna',
    'yfirferð á óafgreiddum fyrirspurnum',
  ],
  inputSchema,
  outputSchema,
  execute,
};

/** Plain-text rendering for chat / Routine delivery — never a second model call. */
export function renderRfiImpactReview(output: RfiImpactReviewOutput): string {
  if (output.findings.length === 0) return 'No unresolved RFIs found for this project.';
  if (output.materialCount === 0) {
    const suffix = output.truncated ? ' (dataset was bounded — some RFIs may have been omitted)' : '';
    return `Reviewed ${output.findings.length} unresolved RFI(s) — none look materially likely to affect near-term work.${suffix}`;
  }
  const material = output.findings.filter((f) => f.impact === 'material');
  const suffix = output.truncated ? ' (dataset was bounded — some RFIs or tasks may have been omitted)' : '';
  const lines = [`${output.materialCount} of ${output.findings.length} unresolved RFI(s) may materially affect near-term work:${suffix}`];
  for (const f of material) {
    const reasons = f.reasons.length > 0 ? ` — ${f.reasons.join('; ')}` : '';
    const next = f.recommendedNextStep ? ` Next: ${f.recommendedNextStep}` : '';
    lines.push(`  • ${f.label}${reasons}.${next}`);
  }
  return lines.join('\n');
}
