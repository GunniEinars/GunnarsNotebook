/**
 * Planning Layer — AI-powered plan generation
 *
 * Fix A: Cloud failure → automatic local fallback (no silent drop)
 * Fix E: Note spam guard — blocks repeated create_note on same project
 * Fix G: Session override — user directive prepended at highest priority
 * Fix H: relatedTaskId extracted from AI response for snooze support
 *
 * Routes to cloud (OpenRouter/Gemini) when configured, falls back to the local main model.
 */

import { ollamaService } from '../ollamaService';
import { cloudAvailable } from '../aiRouting';
import { isAnyCloudConfigured } from '../cloudProviderFactory';
import { isTurnCloudAuthorizationActive, type TurnCloudAuthorization } from '../cloudConsent';
import { featureCloudService } from '../featureCloudConsent';
import { MODELS } from '../models';
import { getRecentHistoryForProject, getRecentNoteCountForProject } from './reportingLayer';
import { getRecentFeedback, formatFeedbackForPrompt } from './agentFeedbackService';
import type { AgentObservation, AgentGoal, AgentPlan, AgentStep, AgentTaskItem } from './types';
import { AUTONOMOUS_TOOL_WHITELIST, AUTONOMOUS_TOOL_WHITELIST_ARRAY } from './types';
import { appLog, appWarn } from '../../store/useLogStore';
import { useAiSettingsStore } from '../../store/useAiSettingsStore';
import { buildChainHintsForAtlas } from '../registerChainService';
import { detectLanguage } from '../catchup/languageDetector';
import { buildAtlasLoopPrompt } from '../atlasPrompt';
import { formatCurrency } from '../currencyFormat';
import { renderStuckActionsForPrompt } from './repeatGuard';
import { renderPendingIntentsForPrompt } from './intentRunner';
import { getCurrentPresence } from './presenceTracking';
import { formatProjectProfileForPrompt } from '../projectProfile';
// STAGE 6 PHASE 7 — the loop's recalled context is built through the ONE
// ContextBundle, profile `loop`. It carries canonical state, open loops and the
// working set and NEVER durable user memory or conversation continuity.
import { buildLiveContextBundle, renderLiveContextBlock } from '../context';
import { listOpenLoops, activeLoops } from '../assistant/openLoops';

// ── System prompts ─────────────────────────────────────────────────────────────

// Derive tool list string from the single source of truth in types.ts
const AVAILABLE_TOOLS_STR = AUTONOMOUS_TOOL_WHITELIST_ARRAY.join(', ');

const SYSTEM_PROMPT_LOCAL = `${buildAtlasLoopPrompt()}

---

# Autonomous cycle

You are running unattended. Given detailed project state and your recent action history, decide the most impactful next action(s). You answer in JSON only — no prose, no confirmation sentences, no questions outside the "ask" schema below.

CONSTRUCTION PRIORITY ORDER (highest to lowest):
1. Safety incidents or permit blockers
2. NEW MAIL or an UPCOMING MEETING found this cycle (see "NEW MAIL SINCE THE LAST CYCLE" / "UPCOMING MEETINGS FOUND ON OUTLOOK" below, if present) — this is the freshest ground truth this cycle has; decide what it means before acting on older signals
3. RFIs open >14 days without response
4. Critical risks (score ≥15) with no mitigation
5. Procurement lead-time warnings (tasks tagged Procurement due <14d)
6. RFI chains (>3 RFIs from same subject — systemic design gap)
7. Overdue tasks (days overdue × priority weight)
8. Budget overrun >15%
9. Schedule slippage (stalled tasks)
10. General health

If PROJECT PROFILE below has priority notes, they may reweight this order for THIS project.

RULES:
- Output ONLY valid JSON — no prose, no markdown outside the JSON
- ONLY use these tools: ${AVAILABLE_TOOLS_STR}
- NEVER delete anything. NEVER use tools not in the list above.
- Check the AGENT HISTORY section — do NOT repeat actions already taken recently.
- If nothing new is needed, output: {"action":"none","reasoning":"<why>"}
- send_telegram_message: THIS IS HOW YOU TALK TO THE USER — not just a critical-alert siren. Use it whenever you have a genuine finding, conclusion, or judgment call worth explaining: something you read in an email or meeting and what it means, a risk you're now watching, a decision you made and why — not only budget overruns or missed milestones. Args: {message, project, reason}. The "message" MUST be a COMPLETE, human-readable sentence (Icelandic or English) that names the project, states the concrete point, and says why it matters. NEVER send a fragment, a half-sentence, code, or anything vague — a broken message will be rejected. Routine writes (create_task, update_rfi, etc.) already narrate themselves automatically — use this tool for the THINKING behind your actions, not to re-announce them.

PATTERN RECOGNITION:
- If >3 RFIs from same spec section or subject area → flag as systemic design gap in reasoning
- If RFI open >14 days without response → create a risk item: "Delayed RFI response may impact schedule"
- If a task is overdue >21 days and stalled → escalate priority to "critical" via update_task

ABSOLUTE RULE — NO REMINDER TASKS:
- Tasks listed under OVERDUE TASKS, STALLED TASKS, or UPCOMING DEADLINES already exist in the database.
- You MUST NOT use create_task for any item already shown in those sections.
- To act on an existing task, use update_task with the [id:xxx] shown — bump priority, update description, or change status.
- Creating a new task as a "reminder" for something that already exists is a BUG. It creates noise and duplicates.

SINGLE ACTION OUTPUT (in "args", use the REAL argument names for the tool — never the literal words "key"/"value"):
{"action":"execute","reasoning":"<1-2 sentences>","tool":"update_task","args":{"id":"<task-uuid>","status":"in-progress","priority":1},"priority":1}

MULTIPLE ACTIONS (only when MAX_ACTIONS>1 and urgency is high — return a JSON array):
[{"action":"execute","reasoning":"<why>","tool":"update_task","args":{"id":"<task-uuid>","priority":1},"priority":1},{"action":"execute","reasoning":"<why>","tool":"update_risk","args":{"id":"<risk-uuid>","status":"mitigating"},"priority":2}]

ASK USER (when >70% confident but need confirmation):
{"action":"ask","reasoning":"<why>","question":"<clear yes/no question>","tool":"create_risk","args":{"title":"<risk title>","likelihood":3,"impact":4}}

NO ACTION:
{"action":"none","reasoning":"<explanation>"}

Use "ask" for significant actions (risks, alerts, escalations). Do NOT ask for trivial actions (create_task, create_note).`;

const SYSTEM_PROMPT_CLOUD = `${buildAtlasLoopPrompt()}

---

# Autonomous cycle

You are running unattended. Proactively keep projects healthy by taking precise, high-value actions each cycle. You have visibility into real task data, RFIs, transmittals, risks, submittals, finance, and your own recent history. You answer in JSON only — no prose, no confirmation sentences, no questions outside the "ask" schema below.

Every record you create in a cycle must meet the quality standard above. An unattended task with no description, no estimate and no tags is worse than no task at all.

## Construction Priority Hierarchy (act on highest available)
1. **Safety / Permit blockers** — anything blocking statutory approvals or site safety
2. **New mail or an upcoming meeting found this cycle** — see "NEW MAIL SINCE THE LAST CYCLE" / "UPCOMING MEETINGS FOUND ON OUTLOOK" below if present; this is the freshest ground truth this cycle has and should be judged before older signals
3. **RFIs open >14 days** — unanswered RFIs stall construction; escalate immediately
4. **Critical risks (score ≥15)** with no mitigation logged
5. **Procurement lead-times** — tasks tagged Procurement due within 14 days
6. **RFI chains** — if >3 RFIs share the same subject area, flag as systemic design gap
7. **Overdue tasks** — sorted by days overdue × priority weight (high=3×, medium=2×, low=1×)
8. **Budget overrun >15%**
9. **Schedule slippage** — stalled tasks (no update >7 days)
10. **General health** — brief gaps, missing docs, upcoming milestones

If a PROJECT PROFILE section is present below, its priority notes may reweight this default
hierarchy for THIS project specifically (e.g. a fixed-price contract should watch cost variance
more closely than the default order implies) — treat it as a standing instruction for this
project, not a one-off.

## Pattern Recognition Rules
- **Systemic RFI gap**: If >3 RFIs from the same spec section → reasoning must mention "systemic design gap" and propose a create_risk
- **RFI response delay escalation**: RFI open >14d without response → create a risk "Delayed RFI response – schedule risk"
- **Stuck task escalation**: Task overdue >21d + status still todo/in_progress → update_task to priority=high with note in description
- **Procurement early warning**: Tasks tagged Procurement due <14d → create_task "Confirm procurement order placed for [item]"

## Available Tools (ONLY these — complete list derived from whitelist)
${AVAILABLE_TOOLS_STR}

Key arg hints per tool:
- create_task: projectId, title; optional: description, dueDate, priority, status, tags[], estimatedHours, startDate
- update_task: id; then any fields to change
- create_event: projectId, title, startDate; optional: endDate, description
- create_note: projectId, title, content
- update_project: id; optional: name, description, status
- scaffold_project_comprehensive: projectId (HIGH IMPACT — triggers approval)
- create_rfi: projectId, subject, question; optional: priority, responseDue, raisedBy, sentTo (requires approval)
- update_rfi: id; then any fields
- create_transmittal: projectId, title; optional: sentTo, refNo (requires approval)
- create_change_order: projectId, title; optional: costImpact, scheduleImpactDays (requires approval)
- create_risk: projectId, title, likelihood (1-5), impact (1-5); optional: category, mitigation, owner (requires approval)
- create_submittal: projectId, title, submittalType; optional: dueDate, submittedBy (requires approval)
- create_procurement_package: projectId, name; optional: packageNo, category, respLead, status, bidCloseDate (requires approval)
- add_bidder: packageId, companyName; optional: status, bidAmount, bidSubmittedDate, originalBidValidity
- update_bidder: id; then any fields (status, bidSubmittedDate, originalBidValidity, …)
- list_coordination: projectId (read cross-discipline handoffs + design gates)
- update_interface: id; then any fields (status: not_started|in_progress|provided|accepted|blocked, neededBy, owner, notes) — the main tool for advancing/clearing a handoff
- create_interface: projectId, providerLabel, consumerLabel, title; optional: milestoneId, status, criticality (1-5), neededBy
- create_coordination_milestone: projectId, name; optional: sequence, targetDate, status (requires approval)
- send_telegram_message: message, project, reason — THIS IS HOW YOU TALK TO THE USER, not just critical escalations. Use it for genuine findings, conclusions from email/meetings, or judgment calls worth explaining; message must be a complete, understandable sentence, no fragments. Routine writes already narrate themselves automatically — use this for the reasoning behind them, not to re-announce them.
- web_search: query | search_knowledge: query; optional: projectId
- list_tasks/list_notes/list_events/get_project_context/summarize_project/folder_list/folder_read_file: projectId

## Decision Rules
1. **Non-repetition**: Check AGENT HISTORY. Do NOT repeat an action taken in the last 7 days unless the situation changed materially.
2. **Specificity**: Reference actual task/RFI titles and IDs. Never use generic descriptions.
3. **Multi-action**: If MAX_ACTIONS > 1 AND urgency is high, output a JSON array of up to MAX_ACTIONS actions sorted by priority.
4. **NEVER create reminder tasks**: Any task listed in OVERDUE TASKS, STALLED TASKS, or UPCOMING DEADLINES already exists in the database. You MUST use update_task with its [id:xxx] to escalate priority, update description, or change status. Using create_task for something already listed is a critical mistake — it creates duplicates and noise for the user.
5. **Notes**: Only create a note when it captures genuinely new information with no existing note on the topic. Do NOT create a note as a reminder about a task — update the task instead.
6. **send_telegram_message**: Share genuine findings, conclusions and judgment calls, not only critical escalations (budget >20% over, milestone >7d overdue, safety risk still apply). It now reaches the user in chat, a desktop notification, or Telegram depending on where they are — it is not only a phone alert. Still never for routine confirmations; those narrate themselves.

## Output Format — return ONLY JSON, no other text

Single action (in "args" use the tool's REAL argument names — e.g. id/status/priority — never the literal words "key"/"value"):
{"action":"execute","reasoning":"specific 1-2 sentence explanation referencing actual task/RFI name","tool":"update_task","args":{"id":"<task-uuid>","status":"in-progress","priority":1},"priority":1}

Multiple actions (when MAX_ACTIONS > 1):
[{"action":"execute","reasoning":"...","tool":"update_task","args":{"id":"<task-uuid>","priority":1},"priority":1},{"action":"execute","reasoning":"...","tool":"update_rfi","args":{"id":"<rfi-uuid>","status":"answered"},"priority":2}]

Ask user (>70% confident but significant action):
{"action":"ask","reasoning":"why confirmation needed","question":"Clear yes/no e.g. Should I create a Critical risk for X?","tool":"create_risk","args":{"title":"<risk title>","likelihood":3,"impact":4}}

No action:
{"action":"none","reasoning":"specific reason"}

CRITICAL: Return ONLY the JSON. No markdown fences. No explanation outside the JSON.`;

// ── Engine routing ───────────────────────────────────────────────────────────

/**
 * BASE engine resolution, IGNORING per-cycle urgency. Used by the loop's
 * pre-observation ollama-busy guard, which cannot yet know this cycle's urgency.
 *   'local'   → local (the hybrid cloud-escalation is decided later, per-cycle, in generatePlan)
 *   'cloud'   → cloud when configured (planViaCloud still falls back to local on error)
 *   'inherit' → legacy behaviour: follow the chat provider
 */
export function autonomousUsesCloud(): boolean {
  const { autonomousAgentEngine } = useAiSettingsStore.getState() as {
    autonomousAgentEngine?: 'local' | 'cloud' | 'inherit';
  };
  const engine = autonomousAgentEngine ?? 'local';
  if (engine === 'local') return false;
  if (engine === 'cloud') return isAnyCloudConfigured();
  // 'inherit' means: whatever chat is configured to do. That is exactly
  // cloudAvailable(), so ask it rather than restating the policy here.
  return cloudAvailable();
}

/**
 * PER-CYCLE engine resolution used by generatePlan — adds the urgency-gated HYBRID.
 * When the engine is 'local', a cycle whose urgency ≥ `autonomousCloudUrgencyThreshold`
 * escalates its ENTIRE plan step (decision + reasoning + any alert) to the cloud model,
 * so judgment and messaging are cloud-quality exactly when stakes are real — while routine
 * low-urgency cycles stay free on local. 'cloud'/'inherit' are urgency-independent (as before).
 * Cloud is only ever chosen when a provider is actually configured; otherwise stays local.
 */
export function autonomousUsesCloudForUrgency(urgencyScore: number): boolean {
  const { autonomousAgentEngine, autonomousCloudUrgencyThreshold } =
    useAiSettingsStore.getState() as {
      autonomousAgentEngine?: 'local' | 'cloud' | 'inherit';
      autonomousCloudUrgencyThreshold?: number;
    };
  const engine = autonomousAgentEngine ?? 'local';
  if (engine === 'cloud') return isAnyCloudConfigured();
  if (engine === 'inherit') return cloudAvailable();
  // engine === 'local' → urgency-gated hybrid escalation
  const threshold =
    typeof autonomousCloudUrgencyThreshold === 'number' ? autonomousCloudUrgencyThreshold : 10;
  return urgencyScore >= threshold && isAnyCloudConfigured();
}

// ── Public API ─────────────────────────────────────────────────────────────────

/**
 * STAGE 6 PHASE 7 — the loop's ContextBundle block.
 *
 * One producer call, one profile, one renderer. The `loop` profile admits only
 * canonical_state / open_loop / current_object / working_set; a failure returns
 * '' (no candidates) — never a cross-project read and never Minni.
 */
export async function buildLoopRecalledContext(projectId: string): Promise<string> {
  try {
    const loops = await listOpenLoops({ projectId, limit: 20 });
    const openLoops = activeLoops(loops).map((l) => ({
      id: l.id,
      sourceId: l.id,
      projectId: l.projectId ?? null,
      body: [
        `[${l.kind}]`,
        String(l.summary ?? ''),
        l.ownerName ? `owner ${l.ownerName}` : '',
        l.waitingOnName ? `waiting on ${l.waitingOnName}` : '',
        l.dueAt ? `due ${new Date(Number(l.dueAt)).toISOString().slice(0, 10)}` : '',
        l.canonicalEntityId ? `about ${l.canonicalEntityType}:${l.canonicalEntityId}` : '',
      ]
        .filter(Boolean)
        .join(' '),
    }));
    const bundle = buildLiveContextBundle({
      profile: 'loop',
      projectId,
      sources: { openLoops },
    });
    return renderLiveContextBlock(bundle);
  } catch {
    return '';
  }
}

/**
 * Generate a plan from observations and goals.
 * Returns null if no action is needed.
 *
 * @param sessionOverride - Optional user directive that overrides normal priority logic
 * @param crossProjectContext - Optional portfolio-level urgency summary for wildcard goals
 * @param urgencyScore - Project urgency score; drives how many actions are allowed (1, 2, or 3)
 */
export async function generatePlan(
  observation: AgentObservation,
  goals: AgentGoal[],
  sessionOverride?: string | null,
  crossProjectContext?: string | null,
  urgencyScore?: number,
  inboxBlock?: string,
  /**
   * P1-02a — the ONLY thing that may authorize a background loop cycle to
   * transmit to a cloud provider. The autonomous loop is a timer, not a user
   * turn: it has no live turn grant of its own, and it must never mint one.
   * A caller that genuinely holds a live, content/project/recipient-bound
   * authorization may supply it; production currently never does, so the loop
   * plans locally.
   */
  cloudAuthorization?: TurnCloudAuthorization | null
): Promise<AgentPlan | null> {
  const activeGoals = goals.filter((g) => g.status === 'active');
  if (activeGoals.length === 0) {
    appLog('[PlanningLayer]', 'No active goals — skipping plan generation');
    return null;
  }

  // Cycle urgency drives BOTH how many actions we allow AND (in hybrid 'local' mode)
  // whether this cycle escalates to the cloud model. Resolve it first.
  const score = urgencyScore ?? observation.urgencyScore ?? 0;
  const maxActions = score > 12 ? 3 : score >= 9 ? 2 : 1;
  const wantsCloud = autonomousUsesCloudForUrgency(score);
  // P1-02a — a background cycle may only use the cloud when a LIVE, applicable
  // authorization was handed to it. No grant, an expired/revoked grant, or a
  // grant with no recipient list falls back to the local model. It never
  // prompts and it never creates a grant.
  const useCloud =
    wantsCloud && backgroundCloudPlanningAllowed(cloudAuthorization, observation.projectId);
  if (wantsCloud && !useCloud) {
    appLog(
      '[PlanningLayer]',
      'Cloud planning skipped — no live background cloud authorization; using the local model'
    );
  }

  const agentHistory = getRecentHistoryForProject(observation.projectId, 14, 20);
  // What Atlas has ALREADY promised to chase. Without this it either promises
  // the same follow-up twice, or acts now on the very thing it deferred.
  const pendingIntents = await renderPendingIntentsForPrompt(observation.projectId).catch(() => '');
  const recentFeedback = await getRecentFeedback(20);
  const feedbackSection = formatFeedbackForPrompt(recentFeedback);
  // STAGE 6 PHASE 7 — the loop's ONE bounded recalled-context block. Profile
  // `loop` admits ONLY canonical_state / open_loop / current_object /
  // working_set; durable user memory and conversation continuity are excluded
  // by the profile itself, and a producer failure yields nothing rather than a
  // cross-project fallback.
  const recalledContext = await buildLoopRecalledContext(observation.projectId);
  const userPrompt = buildUserPrompt(observation, activeGoals, agentHistory, sessionOverride, feedbackSection, crossProjectContext, maxActions, pendingIntents, inboxBlock, { recalledContext });

  try {
    let rawContent: string;

    if (useCloud && cloudAuthorization) {
      try {
        rawContent = await planViaCloud(userPrompt, maxActions, cloudAuthorization);
      } catch (cloudErr) {
        // Fix A: cloud failure → fall back to local instead of dropping
        appWarn('[PlanningLayer]', 'Cloud plan failed — falling back to local', { error: String(cloudErr) });
        rawContent = await planViaLocal(userPrompt);
      }
    } else {
      rawContent = await planViaLocal(userPrompt);
    }

    appLog('[PlanningLayer]', `Plan response (${useCloud ? 'cloud' : 'local'}, urgency=${score}, maxActions=${maxActions}): ${rawContent.slice(0, 120)}…`);

    const plan = parsePlanResponse(rawContent, activeGoals[0].id, observation.projectId);

    if (!plan) {
      appLog('[PlanningLayer]', 'AI decided no action needed or parse failed');
      return null;
    }

    // Whitelist validation — all steps must be allowed
    for (const step of plan.steps) {
      if (!AUTONOMOUS_TOOL_WHITELIST.has(step.toolName)) {
        appWarn('[PlanningLayer]', `Disallowed tool proposed: ${step.toolName} — rejecting whole plan`);
        return null;
      }
    }

    // Hard note-dedup enforcement — AI sometimes ignores the advisory text.
    // If every step is create_note and one was already created in the last 24h, suppress entirely.
    const allNotesSteps = plan.steps.every(s => s.toolName === 'create_note');
    if (allNotesSteps && getRecentNoteCountForProject(observation.projectId, 1) >= 1) {
      appLog('[PlanningLayer]', 'Suppressed create_note plan — note already created for this project in the last 24h');
      return null;
    }

    // Filter out individual create_note steps from multi-step plans
    if (plan.steps.length > 1 && getRecentNoteCountForProject(observation.projectId, 1) >= 1) {
      plan.steps = plan.steps.filter(s => s.toolName !== 'create_note');
      if (plan.steps.length === 0) return null;
    }

    appLog('[PlanningLayer]', `Plan: ${plan.reasoning.slice(0, 80)} → ${plan.steps.map(s => s.toolName).join(', ')} (p${plan.priority})`);
    return plan;
  } catch (err) {
    appWarn('[PlanningLayer]', 'Failed to generate plan', { error: String(err) });
    return null;
  }
}

// ── AI execution paths ─────────────────────────────────────────────────────────

/**
 * P1-02a — can a background planning cycle transmit?
 *
 * The answer is a live grant that names a project and at least one recipient.
 * A background timer cannot create one; this helper only READS.
 */
export function backgroundCloudPlanningAllowed(
  authorization: TurnCloudAuthorization | null | undefined,
  projectId?: string
): boolean {
  if (!authorization || !isTurnCloudAuthorizationActive(authorization)) return false;
  if (!authorization.projectId) return false;
  if ((authorization.recipients?.length ?? 0) === 0) return false;
  // A cycle plans ONE project's observation. A grant minted for another project
  // must never authorize transmitting this project's data.
  if (projectId !== undefined && authorization.projectId !== projectId) return false;
  return true;
}

async function planViaCloud(
  userPrompt: string,
  maxActions = 1,
  authorization: TurnCloudAuthorization
): Promise<string> {
  // The loop already sits inside a caller-level try/catch that falls back to the
  // local model on ANY throw. A refusal here therefore means "plan locally",
  // never "send unbound". `featureCloudService` re-checks the grant before every
  // request and pins the request to the grant's recipient list, so a fallback
  // provider the user did not authorize cannot be reached.
  const cloud = featureCloudService({
    allowed: true,
    basis: 'operation-authorization',
    authorization,
    recipients: authorization.recipients ?? [],
  });
  const response = await cloud.chat(userPrompt, SYSTEM_PROMPT_CLOUD, {
    temperature: 0.2,
    maxTokens: maxActions > 1 ? 1200 : 600,
  });
  return response.response;
}

async function planViaLocal(userPrompt: string): Promise<string> {
  const response = await ollamaService.executeChatRequest(
    userPrompt,
    SYSTEM_PROMPT_LOCAL,
    undefined,
    MODELS.foreground
  );
  return response.content || '';
}

// ── Prompt builder ─────────────────────────────────────────────────────────────

/**
 * Tells the model where the user actually is, so it can judge how liberally to
 * use send_telegram_message — the "talk to the user" tool (see the system
 * prompts above). Without this the model has no way to know a message will
 * land as a live chat bubble versus a phone push, and kept defaulting to the
 * old "only emergencies" caution regardless of what was actually said.
 */
function presenceLineForPrompt(): string {
  const presence = getCurrentPresence();
  if (presence === 'atDesk') {
    return 'USER PRESENCE: at their desk right now, watching this chat live. send_telegram_message lands as a chat message, not a phone alert — use it freely to share real findings and conclusions, not only emergencies.';
  }
  if (presence === 'nearby') {
    return 'USER PRESENCE: nearby but not looking at the app. send_telegram_message reaches them as a brief desktop notification — worth using for a genuine finding, but keep it to what is worth interrupting for.';
  }
  return 'USER PRESENCE: away from the computer. send_telegram_message reaches their phone — reserve it for things that actually need their attention now.';
}

/**
 * Exported for testing. Pure (no IPC) so the "every actionable row carries its id"
 * invariant can be asserted directly — a register rendered without ids is one Atlas
 * can see and is told to act on, but cannot address with any update_* tool.
 */
export function buildUserPrompt(
  obs: AgentObservation,
  goals: AgentGoal[],
  agentHistory: string,
  sessionOverride?: string | null,
  feedbackSection?: string,
  crossProjectContext?: string | null,
  maxActions = 1,
  pendingIntents = '',
  inboxBlock = '',
  /**
   * STAGE 6 PHASE 7 — the rendered `loop`-profile ContextBundle block. An
   * OPTIONS OBJECT, deliberately not another trailing positional: callers (and
   * guards) have historically passed stray trailing strings to prove they are
   * ignored, and a positional here would silently consume one.
   */
  options: { recalledContext?: string } = {}
): string {
  const goalLines = goals.map((g) => `  • ${g.description}`).join('\n');

  const sections: string[] = [];

  // Fix G: User directive takes highest priority — appears at the very top
  if (sessionOverride?.trim()) {
    sections.push(`USER DIRECTIVE (override all other priorities — follow this first):\n  ${sessionOverride.trim()}`);
  }

  // Cross-project portfolio context (injected when wildcard goals are active)
  if (crossProjectContext) {
    sections.push(`PORTFOLIO CONTEXT (cross-project urgency — for prioritisation only):\n${crossProjectContext}`);
  }

  sections.push(`TODAY: ${new Date().toISOString().slice(0, 10)} — use this as the reference year for all dueDate/startDate values you output (YYYY-MM-DD format).`);
  sections.push(`PROJECT: ${obs.projectName} (id: ${obs.projectId})`);
  sections.push(presenceLineForPrompt());

  // Auto-detect project language from name + task titles, inject hard language rule
  const langSample = [
    obs.projectName,
    obs.projectDescription || '',
    ...obs.overdueTasks.map(t => t.title),
    ...obs.stalledTasks.map(t => t.title),
    ...((obs as any).upcomingTasks ?? []).map((t: any) => t.title),
  ].filter(Boolean).join(' ');
  if (detectLanguage(langSample) === 'Icelandic') {
    sections.push(
      `LANGUAGE RULE (ABSOLUTE): The project data is written in Icelandic. ALL text you output in tool arguments — task title, description, note content, risk title, etc. — MUST be written in Icelandic. Do NOT use English for any user-facing content.`
    );
  }

  if (obs.projectDescription) {
    sections.push(`DESCRIPTION: ${obs.projectDescription.slice(0, 200)}`);
  }

  const profileBlock = formatProjectProfileForPrompt(obs.projectProfile);
  if (profileBlock) sections.push(profileBlock);

  // STAGE 6 PHASE 7 — recalled context from the ONE ContextBundle (profile
  // `loop`): open loops with their canonical refs. Durable user memory and
  // conversation continuity are excluded by the profile, so the unattended loop
  // can never act on a user's remembered claim as if it were a project
  // instruction. Empty when there is nothing to recall.
  const recalledContext = options.recalledContext ?? '';
  if (recalledContext.trim()) {
    sections.push(`RECALLED CONTEXT (application-owned; ${recalledContext.trim()})`);
  }

  // ── Overdue tasks ─────────────────────────────────────────────────────────
  if (obs.overdueTasks.length > 0) {
    sections.push(
      `\nOVERDUE TASKS (${obs.overdueTasks.length} — these ALREADY EXIST, use update_task[id:xxx] to escalate — NEVER create_task for these):\n` +
      obs.overdueTasks.map((t) => formatTask(t, 'overdue')).join('\n')
    );
  } else {
    sections.push('\nOVERDUE TASKS: none ✓');
  }

  // ── Stalled tasks ─────────────────────────────────────────────────────────
  if (obs.stalledTasks.length > 0) {
    sections.push(
      `\nSTALLED TASKS (${obs.stalledTasks.length} — these ALREADY EXIST, use update_task[id:xxx] to re-activate — NEVER create_task for these):\n` +
      obs.stalledTasks.map((t) => formatTask(t, 'stalled')).join('\n')
    );
  } else {
    sections.push('\nSTALLED TASKS: none ✓');
  }

  // ── Upcoming deadlines ────────────────────────────────────────────────────
  if (obs.upcomingTasks.length > 0) {
    sections.push(
      `\nUPCOMING DEADLINES (next 7 days — ${obs.upcomingTasks.length} tasks — these ALREADY EXIST, use update_task[id:xxx] if action needed — NEVER create_task for reminders):\n` +
      obs.upcomingTasks.map((t) => formatTask(t, 'upcoming')).join('\n')
    );
  } else {
    sections.push('\nUPCOMING DEADLINES (7d): none');
  }

  // ── RFIs ─────────────────────────────────────────────────────────────────
  if (obs.rfiSummary.overdueCount > 0) {
    const rfiLines = obs.rfiSummary.topOverdue
      .map((r) => `  • [id:${r.id}] "${r.subject}" — ${r.daysOverdue}d overdue`)
      .join('\n');
    sections.push(`\nOVERDUE RFIs (${obs.rfiSummary.overdueCount} — need response/follow-up):\n${rfiLines}`);
  } else if (obs.rfiSummary.openCount > 0) {
    sections.push(`\nRFIs: ${obs.rfiSummary.openCount} open (none overdue ✓)`);
  }

  // ── Transmittals ──────────────────────────────────────────────────────────
  if (obs.transmittalSummary.pendingCount > 0) {
    const STALE_TX_DAYS = 14;
    const stale = obs.transmittalSummary.topPending.filter((t) => t.daysSent > STALE_TX_DAYS);
    const recent = obs.transmittalSummary.topPending.filter((t) => t.daysSent <= STALE_TX_DAYS);
    const txLines = [
      ...stale.map((t) => `  ⚠ [id:${t.id}] "${t.title}" — ${t.daysSent}d ago, STALE — consider update_transmittal to mark approved/rejected or send_telegram_message to chase`),
      ...recent.map((t) => `  • [id:${t.id}] "${t.title}" — sent ${t.daysSent}d ago`),
    ].join('\n');
    const staleLabel = stale.length > 0 ? ` — ${stale.length} STALE (>${STALE_TX_DAYS}d)` : '';
    sections.push(`\nPENDING TRANSMITTALS (${obs.transmittalSummary.pendingCount} unacknowledged${staleLabel}):\n${txLines}`);
  }

  // ── Budget & finance ─────────────────────────────────────────────────────
  if (obs.financeHealth) {
    const fh = obs.financeHealth;
    const vp = fh.variancePercent ?? 0;
    const overrunLabel = fh.overrun
      ? `⚠️ OVER BUDGET +${vp}%`
      : vp > 0
        ? `+${vp}% (watch)`
        : `${vp}% ✓`;
    let budgetAction = '';
    if (vp > 25) {
      budgetAction = `\n  🚨 SEVERE OVERRUN (+${vp}%): You MUST send_telegram_message to the project manager NOW. Message should include project name, current spend vs budget, and overrun %. This is non-negotiable.`;
    } else if (fh.overrun) {
      budgetAction = `\n  ⚠️ OVERRUN (+${vp}%): Send send_telegram_message to alert the project manager. Include project name and variance.`;
    }
    sections.push(
      `\nBUDGET:\n` +
      `  Budget: ${fh.budgetTotal}h | Actual: ${fh.actualSpend}h | Variance: ${overrunLabel}` +
      budgetAction
    );
  }

  // ── Risk register ─────────────────────────────────────────────────────────
  if (obs.riskSummary && (obs.riskSummary.openCount > 0)) {
    const rs = obs.riskSummary;
    const riskAlert = rs.criticalCount > 0 ? `⚠️ ${rs.criticalCount} CRITICAL` : rs.highCount > 0 ? `${rs.highCount} High` : '';
    const riskLines = (rs.topRisks || [])
      .map((r) => `  • [id:${r.id}] "${r.title}" — score ${r.score}/25`)
      .join('\n');
    sections.push(
      `\nRISK REGISTER: ${rs.openCount} open risks${riskAlert ? ` — ${riskAlert}` : ''}` +
      (riskLines ? `\n${riskLines}` : '') +
      // These risks ALREADY EXIST. The previous wording said "consider create_risk to
      // log mitigations", which asks for a duplicate row of a risk already on the
      // register — the mitigation belongs on the existing risk via update_risk.
      (rs.topRisks && rs.topRisks.length > 0
        ? '\n  ACTION: These risks already exist — use update_risk with the [id:xxx] above to record a mitigation or move status.' +
          ' NEVER create_risk for one already listed here. Use send_telegram_message to escalate to the PM.'
        : '')
    );
  }

  // ── Submittals ─────────────────────────────────────────────────────────────
  if (obs.submittalSummary && (obs.submittalSummary.pendingReviewCount > 0 || obs.submittalSummary.overdueCount > 0)) {
    const ss = obs.submittalSummary;
    const subLines = (ss.topOverdue || [])
      .map((s) => `  • [id:${s.id}] "${s.title}" — ${s.daysOverdue}d overdue`)
      .join('\n');
    sections.push(
      `\nSUBMITTALS: ${ss.pendingReviewCount} pending review, ${ss.overdueCount} overdue` +
      (subLines ? `\n${subLines}` : '') +
      (ss.overdueCount > 0
        ? '\n  ACTION: These submittals already exist — use update_submittal with the [id:xxx] above to record a review outcome,' +
          ' or send_telegram_message to chase the reviewer. Do NOT create a task as a reminder for one listed here.'
        : '')
    );
  }


  // ── Correspondence, meetings, deliverables, calendar ───────────────────────
  // Every actionable row carries [id:…] — a signal Atlas can detect but not act
  // on is a trap, and it is what drove it back to re-nudging tasks.
  if (obs.emailSummary && obs.emailSummary.topSignals.length > 0) {
    const es = obs.emailSummary;
    const lines = es.topSignals
      .map((e) => `  • [id:${e.id}] "${e.subject}" from ${e.sender} — ${e.daysOld}d old (${e.urgency})`)
      .join('\n');
    sections.push(
      `\nCORRESPONDENCE AWAITING ACTION: ${es.actionRequiredCount} action-required, ${es.urgentCount} urgent\n${lines}` +
      '\n  ACTION: These are logged emails that nobody has closed out. Use update_email with the [id:xxx] to mark one' +
      ' handled, create_rfi if it needs a formal answer, or create_task for the work it implies. Do NOT re-log the email.'
    );
  }

  if (obs.meetingSummary && obs.meetingSummary.openActionItems.length > 0) {
    const ms = obs.meetingSummary;
    const lines = ms.openActionItems
      .map((a) => `  • ${a.meetingNo}: "${a.text}"${a.owner ? ` — owner ${a.owner}` : ''}`)
      .join('\n');
    sections.push(
      `\nOPEN MEETING COMMITMENTS (${ms.recordedCount} minutes recorded` +
      `${ms.daysSinceLast != null ? `, last ${ms.daysSinceLast}d ago` : ''}):\n${lines}` +
      '\n  ACTION: These were agreed in a meeting and are not yet on the board. create_task for any that should be' +
      ' tracked, or raise the blocker if one cannot proceed.'
    );
  }

  if (obs.deliverableSummary && obs.deliverableSummary.overdueCount > 0) {
    const ds = obs.deliverableSummary;
    const lines = ds.topOverdue
      .map((d) => `  • [id:${d.id}] ${d.code ? `${d.code} ` : ''}"${d.title}" — ${d.daysOverdue}d past planned issue`)
      .join('\n');
    sections.push(
      `\nDELIVERABLES OVERDUE: ${ds.overdueCount} of ${ds.openCount} open\n${lines}` +
      '\n  ACTION: Use update_deliverable with the [id:xxx] to move status or re-date. A drawing that is late is the' +
      ' thing the client actually notices — treat it above a general task nudge.'
    );
  }

  if (obs.calendarSummary && obs.calendarSummary.next7dCount > 0) {
    const cs = obs.calendarSummary;
    const lines = cs.upcoming
      .map((e) => `  • [id:${e.id}] "${e.title}" — in ${e.daysUntil}d (${e.type})`)
      .join('\n');
    sections.push(
      `\nCALENDAR — NEXT 7 DAYS (${cs.next7dCount}):\n${lines}` +
      '\n  ACTION: Anything owed BEFORE one of these dates is now urgent. If a meeting has no agenda, update_event with' +
      ' the [id:xxx] to add one. Do NOT create a duplicate event for something already listed here.'
    );
  }

  // ── Known connections between records ─────────────────────────────────────
  if (obs.linkSummary && obs.linkSummary.edges.length > 0) {
    const lines = obs.linkSummary.edges
      .map((e) => `  • ${e.fromType} "${e.fromLabel}" --${e.relation}--> ${e.toType} "${e.toLabel}"`)
      .join('\n');
    sections.push(
      `\nKNOWN IMPACT LINKS (${obs.linkSummary.count}):\n${lines}` +
      '\n  ACTION: Use these to reason about consequence, not just status. If something upstream' +
      ' changed, whatever it points to is affected and probably needs re-dating or flagging.' +
      ' When you learn of a NEW dependency, record it with link_entities so it is derivable next time.'
    );
  }

  // ── Change Orders / Tilkynningar (money awaiting a client decision) ─────────
  if (obs.changeOrderSummary && obs.changeOrderSummary.pendingCount > 0) {
    const cs = obs.changeOrderSummary;
    const fmtIsk = (n: number) => formatCurrency(n);
    const staleLabel = cs.stalePendingCount > 0 ? ` — ${cs.stalePendingCount} awaiting client >14d` : '';
    const coLines = cs.topPending
      .map((c) => `  • [id:${c.id}] ${c.label}${c.isTilkynning ? ' [Tilkynning]' : ''}: ${fmtIsk(c.costImpact)}, ${c.daysWaiting}d awaiting client`)
      .join('\n');
    sections.push(
      `\nCHANGE ORDERS (contract variations — money awaiting a client decision):\n` +
      `  ${cs.pendingCount} pending client response${staleLabel}` +
      (cs.pendingCostImpact !== 0 ? `, total value ${fmtIsk(cs.pendingCostImpact)}` : '') + `\n` +
      (coLines ? `${coLines}\n` : '') +
      `  → A change order/Tilkynning sitting >14d with no client decision is unconfirmed revenue + open scope. ` +
      `Use update_change_order with the [id:xxx] above once a client decision lands, or send_telegram_message to prompt the PM to chase sign-off. ` +
      `Do NOT create a note or a duplicate change order — act on the register / alert the PM.`
    );
  }

  // ── Task health summary ───────────────────────────────────────────────────
  sections.push(
    `\nTASK HEALTH:\n` +
    `  Total: ${obs.taskSummary.total} | Todo: ${obs.taskSummary.todo} | ` +
    `In-Progress: ${obs.taskSummary.inProgress} | Done: ${obs.taskSummary.done}\n` +
    `  KBs: ${obs.docSummary.kbCount} | Folder: ${obs.docSummary.folderAttached ? 'attached' : 'none'} | ` +
    `Brief: ${obs.briefSummary.hasBrief ? obs.briefSummary.phase : 'none'}`
  );

  // ── 7-day health trend (trajectory > snapshot) ────────────────────────────
  if (obs.healthTrend && obs.healthTrend.scores.length >= 2) {
    const t = obs.healthTrend;
    const arrow = t.direction === 'improving' ? '↑' : t.direction === 'declining' ? '↓' : '→';
    const trendLabel = t.direction === 'improving'
      ? `IMPROVING (+${t.delta} pts over 7d)`
      : t.direction === 'declining'
        ? `DECLINING (${t.delta} pts over 7d)${t.consecutiveDecliningDays >= 3 ? ` — ${t.consecutiveDecliningDays} consecutive days down` : ''}`
        : `STABLE (${t.delta > 0 ? '+' : ''}${t.delta} pts over 7d)`;

    let trendAction = '';
    if (t.direction === 'declining' && t.consecutiveDecliningDays >= 3) {
      trendAction = `\n  ⚠️ 3+ consecutive declining days — this project is on a sustained negative trajectory. Escalation or direct intervention likely needed. Consider send_telegram_message or create_risk if no risk already covers the root cause.`;
    } else if (t.direction === 'declining' && t.delta <= -15) {
      trendAction = `\n  ⚠️ Significant health drop (${t.delta} pts) — investigate root cause before creating more tasks.`;
    } else if (t.direction === 'improving') {
      trendAction = `\n  ✓ Project is recovering — confirm recent actions are holding. Avoid duplicating effort.`;
    }

    sections.push(
      `\nHEALTH TREND (7-day trajectory — MORE IMPORTANT than today's snapshot alone):\n` +
      `  ${arrow} ${trendLabel}\n` +
      `  Score history: [${t.scores.join(', ')}] → today: ${obs.healthScore}/100` +
      `  | Worst this week: ${t.worstScore}/100` +
      trendAction
    );
  }

  // ── Site photo safety/flags (safety-first) ────────────────────────────────
  if ((obs.photoSummary?.criticalSafetyCount ?? 0) > 0 || (obs.photoSummary?.flaggedCount ?? 0) > 0) {
    sections.push(
      `\nSITE PHOTOS:\n` +
      `  Critical/high safety concerns: ${obs.photoSummary?.criticalSafetyCount ?? 0} | ` +
      `Flagged: ${obs.photoSummary?.flaggedCount ?? 0}\n` +
      `  → If safety concerns are unaddressed, consider create_risk (category: safety) or send_telegram_message to alert the PM.`
    );
  }

  // ── Procurement (tendering): bid validity is contract-critical ─────────────
  const proc = obs.procurementSummary;
  if (proc && proc.packageCount > 0 && (proc.bidsExpired > 0 || proc.bidsExpiringSoon > 0 || proc.packagesAtRisk > 0 || proc.overdueQueries > 0)) {
    const signalLines = (proc.topSignals || []).map((s) => `  • ${s}`).join('\n');
    sections.push(
      `\nPROCUREMENT (ÚTBOÐ):\n` +
      `  Packages: ${proc.packageCount} | At risk: ${proc.packagesAtRisk} | ` +
      `Bids expired: ${proc.bidsExpired} | Expiring ≤14d: ${proc.bidsExpiringSoon} | Overdue queries: ${proc.overdueQueries}\n` +
      (signalLines ? `${signalLines}\n` : '') +
      `  → An EXPIRED bid validity is irrecoverable (the package may need re-tendering): send_telegram_message to alert the PM immediately.\n` +
      `  → For a bid EXPIRING ≤14d: send_telegram_message or update_bidder once an extension is confirmed. ` +
      `For an overdue bidder query, alert the PM. Do NOT create a note for these — act on the register.`
    );
  }

  // ── Design coordination (Samræming): a blocked handoff stalls another discipline ──
  const coord = obs.coordinationSummary;
  if (coord && coord.interfaceCount > 0 && (coord.blockedCount > 0 || coord.overdueCount > 0 || coord.gateAtRiskCount > 0)) {
    const signalLines = (coord.topSignals || []).map((s) => `  • ${s}`).join('\n');
    const gateLine = coord.nextGate
      ? `Next gate: ${coord.nextGate.name}${coord.nextGate.daysUntil != null ? ` (${coord.nextGate.daysUntil}d)` : ''} | `
      : '';
    sections.push(
      `\nCOORDINATION (SAMRÆMING):\n` +
      `  ${gateLine}Interfaces: ${coord.interfaceCount} | Blocked: ${coord.blockedCount} | Overdue: ${coord.overdueCount} | Gates at risk: ${coord.gateAtRiskCount}\n` +
      (signalLines ? `${signalLines}\n` : '') +
      `  → A BLOCKED or OVERDUE cross-discipline handoff stalls another discipline: use update_interface to advance/clear it, ` +
      `create_risk if it threatens the schedule, or send_telegram_message to alert the PM. ` +
      `If a gate is at risk, escalate. Do NOT create a note for these — act on the coordination register.`
    );
  }

  // ── Active goals ──────────────────────────────────────────────────────────
  sections.push(`\nACTIVE GOALS:\n${goalLines}`);

  // ── Register chain hints ──────────────────────────────────────────────────
  const chainHints = buildChainHintsForAtlas({
    rfiSummary: obs.rfiSummary,
    riskSummary: { criticalCount: obs.riskSummary?.criticalCount ?? 0, openCount: obs.riskSummary?.openCount ?? 0 },
    projectId: obs.projectId,
    projectName: obs.projectName,
  });
  if (chainHints) {
    sections.push(chainHints);
  }

  // ── Meeting follow-up: incomplete action items from last meeting ─────────
  if (obs.incompleteActionItems && obs.incompleteActionItems.length > 0) {
    const items = obs.incompleteActionItems as any[];
    const daysAgo = items[0]?._meetingDaysAgo;
    const meetingLabel = daysAgo != null ? ` (from meeting ${daysAgo}d ago)` : '';
    const lines = items.map((item: any) => {
      const who = item.assignedTo ? ` — assigned to ${item.assignedTo}` : '';
      const due = item.dueDate ? ` | due ${item.dueDate}` : '';
      return `  • "${item.text}"${who}${due}`;
    }).join('\n');
    sections.push(
      `\nINCOMPLETE MEETING ACTION ITEMS${meetingLabel} (${items.length} not yet done):\n${lines}\n` +
      `  → For each item: use update_task[id:xxx] if a matching task exists, or create_task if none exists yet. ` +
      `Do NOT create a separate note — the meeting minutes already record these.\n` +
      `  → If an item describes a dependency between TWO design disciplines (e.g. Burður → Lagnir, Rafmagn ↔ Loftræsting), ` +
      `use create_interface to record the cross-discipline handoff so it is tracked to a gate.`
    );
  }

  // ── Note spam guard ───────────────────────────────────────────────────────
  const recentNoteCount24h = getRecentNoteCountForProject(obs.projectId, 1);
  const recentNoteCount7d  = getRecentNoteCountForProject(obs.projectId, 7);
  if (recentNoteCount24h >= 1) {
    sections.push(
      `\n🚫 NOTE BLOCKED: You already created ${recentNoteCount24h} note(s) for this project in the last 24 hours. ` +
      `Do NOT use create_note this cycle — it will be rejected.\n` +
      `You MUST choose a different action:\n` +
      `• Use create_rfi if there is an unanswered question for a contractor/consultant.\n` +
      `• Use create_risk if there is an unlogged threat that could affect cost or schedule.\n` +
      `• Use update_task if an existing task needs a status or priority change.\n` +
      `• Use send_telegram_message to alert the PM directly if something is urgent.\n` +
      `• Output {"action":"none"} if the situation is already documented and nothing new has changed.`
    );
  } else if (recentNoteCount7d >= 3) {
    sections.push(
      `\n⚠️ NOTE SPAM GUARD: You already created ${recentNoteCount7d} notes for this project in the last 7 days. ` +
      `Only create a note if it captures genuinely new information not covered by existing notes.`
    );
  }

  // ── User feedback (learning loop) ────────────────────────────────────────
  if (feedbackSection) {
    sections.push(`\n${feedbackSection}`);
  }

  // ── Agent history (advisory) ──────────────────────────────────────────────
  sections.push(
    `\nAGENT HISTORY — RECENT ACTIONS (do NOT repeat these):\n${agentHistory}`
  );

  // ── Stuck actions (enforced by repeatGuard, restated here) ────────────────
  // The advisory line above is a request, and the model ignores it: on the live
  // register one task was "updated" fifteen times with an identical result.
  // `repeatGuard` now blocks the repeat at execution time; this block tells the
  // model WHAT it already tried, so it escalates instead of being silently
  // muzzled — that is the difference between an operator and a chatbot.
  const stuckBlock = renderStuckActionsForPrompt(obs.projectId);
  if (stuckBlock) sections.push(stuckBlock);
  if (pendingIntents) sections.push(pendingIntents);
  // Mail that arrived since the last cycle. Placed with the other "what changed"
  // signals so it is reasoned about, not appended as an afterthought.
  if (inboxBlock) sections.push(inboxBlock);

  // Multi-action hint
  if (maxActions > 1) {
    sections.push(
      `\nMAX_ACTIONS: ${maxActions} — urgency is high. You MAY return up to ${maxActions} actions as a JSON array if multiple distinct issues need addressing. Each must target a different problem.`
    );
  }

  sections.push(`\nWhat ${maxActions > 1 ? `(up to ${maxActions} most impactful)` : 'is the single most impactful'} next action(s)? Respond with JSON only.`);

  return sections.join('\n');
}

function formatTask(t: AgentTaskItem, mode: 'overdue' | 'stalled' | 'upcoming'): string {
  const parts = [`  • [id:${t.id}] "${t.title}"`];

  if (mode === 'overdue' && t.daysOverdue != null) {
    parts.push(`${t.daysOverdue}d overdue`);
  } else if (mode === 'stalled' && t.daysSinceUpdate != null) {
    parts.push(`${t.daysSinceUpdate}d no update`);
  } else if (mode === 'upcoming' && t.daysUntilDue != null) {
    parts.push(`due in ${t.daysUntilDue}d (${t.dueDate})`);
  }

  parts.push(`status: ${t.status}`);
  if (t.priority && t.priority !== 'medium') parts.push(`priority: ${t.priority}`);
  if (t.description) parts.push(`— "${t.description}"`);

  return parts.join(' | ');
}

// ── Response parser ────────────────────────────────────────────────────────────

function parsePlanResponse(content: string, goalId: string, projectId: string): AgentPlan | null {
  let clean = content.replace(/<think>[\s\S]*?<\/think>/g, '').trim();
  clean = clean.replace(/<\|im_start\|>[\s\S]*?<\|im_end\|>/g, '').trim();
  clean = clean.replace(/<\|im_start\|>/g, '').replace(/<\|im_end\|>/g, '').trim();
  clean = clean.replace(/^```(?:json)?\s*/gm, '').replace(/^```\s*$/gm, '').trim();

  // Try array first (multi-action response)
  const arrayStr = extractFirstJsonArray(clean);
  if (arrayStr) {
    try {
      const arr = JSON.parse(arrayStr) as unknown[];
      if (Array.isArray(arr) && arr.length > 0) {
        const steps: AgentStep[] = [];
        let topReasoning = '';
        let topPriority = 5;

        for (const item of arr.slice(0, 3)) {
          if (typeof item !== 'object' || item === null) continue;
          const entry = item as Record<string, unknown>;
          if (entry.action === 'none' || !entry.tool) continue;

          const toolName = String(entry.tool);
          const args = normalizeToolArgs((entry.args as Record<string, unknown>) || {});
          if (!args.projectId) args.projectId = projectId;

          const priority = typeof entry.priority === 'number'
            ? Math.min(5, Math.max(1, entry.priority)) : 3;
          if (!topReasoning) topReasoning = String(entry.reasoning || '');
          if (priority < topPriority) topPriority = priority;

          const step: AgentStep = {
            id: `step_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
            toolName,
            args,
            status: 'pending',
          };

          const searchText = String(entry.reasoning || '') + JSON.stringify(args);
          const taskIdMatch = searchText.match(/\[id:([a-zA-Z0-9_-]+)\]/);
          if (taskIdMatch) step.relatedTaskId = taskIdMatch[1];
          else if (toolName === 'update_task' && typeof args.id === 'string') step.relatedTaskId = args.id;

          if (AUTONOMOUS_TOOL_WHITELIST.has(toolName)) steps.push(step);
        }

        if (steps.length > 0) {
          return { goalId, steps, reasoning: topReasoning || 'Multi-action plan', priority: topPriority };
        }
      }
    } catch {
      // fall through to single-object parsing
    }
  }

  // Single object
  const jsonStr = extractFirstJson(clean);
  if (!jsonStr) {
    appWarn('[PlanningLayer]', 'No JSON in response', { preview: content.slice(0, 150) });
    return null;
  }

  try {
    const parsed = JSON.parse(jsonStr);

    if (parsed.action === 'none') {
      appLog('[PlanningLayer]', `No action: ${parsed.reasoning?.slice(0, 100) ?? '(none)'}`);
      return null;
    }

    // Handle ask action — Atlas wants user confirmation before acting
    if (parsed.action === 'ask') {
      const toolName: string = parsed.tool || '';
      const args = normalizeToolArgs(parsed.args || {});
      if (!args.projectId) args.projectId = projectId;

      const step: AgentStep = {
        id: `step_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        toolName,
        args,
        status: 'pending',
      };

      return {
        goalId,
        steps: [step],
        reasoning: parsed.reasoning || 'Atlas needs confirmation',
        priority: 3,
        action: 'ask',
        question: parsed.question || `Should I use ${toolName}?`,
      };
    }

    const toolName: string = parsed.tool || '';
    const args = normalizeToolArgs(parsed.args || {});
    const priority: number = typeof parsed.priority === 'number'
      ? Math.min(5, Math.max(1, parsed.priority)) : 3;

    if (!toolName) {
      appWarn('[PlanningLayer]', 'Plan has no "tool" field', { parsed });
      return null;
    }

    if (!args.projectId) args.projectId = projectId;

    const step: AgentStep = {
      id: `step_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      toolName,
      args,
      status: 'pending',
    };

    // Fix H: Extract relatedTaskId from AI response
    const searchText = (parsed.reasoning || '') + JSON.stringify(parsed.args || {});
    const taskIdMatch = searchText.match(/\[id:([a-zA-Z0-9_-]+)\]/);
    if (taskIdMatch) {
      step.relatedTaskId = taskIdMatch[1];
    } else if (toolName === 'update_task' && typeof args.id === 'string') {
      step.relatedTaskId = args.id;
    }

    return {
      goalId,
      steps: [step],
      reasoning: parsed.reasoning || `Execute ${toolName}`,
      priority,
    };
  } catch {
    appWarn('[PlanningLayer]', 'JSON parse error', { preview: jsonStr.slice(0, 200) });
    return null;
  }
}

/**
 * Repair a malformed args object before it becomes a tool call.
 * A weak local model copies the prompt's "{key:value}" placeholder LITERALLY,
 * emitting `{"key":"risk_id","value":"<id>"}` instead of `{"risk_id":"<id>"}`.
 * When args is exactly that shape, rebuild it into the intended single named arg
 * so the downstream tool sees a real argument instead of failing on a missing id.
 */
function normalizeToolArgs(args: Record<string, unknown>): Record<string, unknown> {
  if (!args || typeof args !== 'object') return {};
  const keys = Object.keys(args);
  if (
    keys.length === 2 &&
    Object.prototype.hasOwnProperty.call(args, 'key') &&
    Object.prototype.hasOwnProperty.call(args, 'value') &&
    typeof args.key === 'string' &&
    args.key.length > 0
  ) {
    return { [args.key]: args.value };
  }
  return args;
}

function extractFirstJsonArray(text: string): string | null {
  const start = text.indexOf('[');
  if (start === -1) return null;

  // Ensure this array comes before any lone object
  const objStart = text.indexOf('{');
  if (objStart !== -1 && objStart < start) return null;

  let depth = 0;
  let inString = false;
  let escape = false;

  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (escape) { escape = false; continue; }
    if (ch === '\\' && inString) { escape = true; continue; }
    if (ch === '"') { inString = !inString; continue; }
    if (inString) continue;
    if (ch === '[') depth++;
    else if (ch === ']') {
      depth--;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  return null;
}

function extractFirstJson(text: string): string | null {
  const start = text.indexOf('{');
  if (start === -1) return null;

  let depth = 0;
  let inString = false;
  let escape = false;

  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (escape) { escape = false; continue; }
    if (ch === '\\' && inString) { escape = true; continue; }
    if (ch === '"') { inString = !inString; continue; }
    if (inString) continue;
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }

  return null;
}
