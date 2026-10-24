/**
 * JARVIS planning — deterministic, app-owned, and deliberately boring.
 *
 * The application decides the SHAPE of the work (direct / sequential /
 * parallel), the dependency graph, the permitted tools and every budget. The
 * model never chooses a tool at this layer and never widens its own scope.
 * That is the same rule `scheduling.ts` and `costEstimate/` apply: a plan is
 * computed and validated by the app, not asserted by a model.
 *
 * The planner is pure. It reads a message, the existing `TurnIntent`, the
 * project the app already resolved and the sources the surface already has.
 * It performs no IPC and no model call.
 */

import type { RegisterId, TurnIntent } from '../atlasRuntime/intent';
import { splitInstructionAndContent } from './instructionBoundary';
import {
  JARVIS_LIMITS,
  type JarvisActionTool,
  type JarvisPlan,
  type JarvisPlanStep,
  type JarvisRun,
  type JarvisSource,
  type JarvisSourceKind,
  type JarvisStep,
  type StartJarvisWorkflowInput,
} from './types';

const L = (pattern: string, flags = 'iu') => new RegExp(pattern, flags);

/** Words that ask for a durable work product (a document), not an answer. */
const ARTIFACT_NOUN =
  L('(?:framkv[æa]mda[áa][æa]tlun|[áa][æa]tlun|vinnu[áa][æa]tlun|skýrslu|skýrsla|skjal|minnisblað|fundargerð|yfirlit|greinargerð|checklist|checklista|plan|report|document|brief|summary|minutes|work product)');

/** A create/write verb that can introduce a work product. */
const CREATE_VERB = L('(?<![\\p{L}])(?:b[úu][ðd]u\\s+til|b[úu]a\\s+til|skrifa[ðd]u|skrifa|ger[ðd]u|gera|semdu|create|write|draft|produce|make|compose)(?![\\p{L}])');

const EDIT_VERB = L('(?<![\\p{L}])(?:uppf[æa]r[ðd]u|uppf[æa]ra|breyttu|breyta|endursko[ðd]a|revise|update|edit|amend|rewrite)(?![\\p{L}])');
const PUBLISH_VERB = L('(?<![\\p{L}])(?:gef[ðd]u\\s+[úu]t|gefa\\s+[úu]t|[úu]tgef|publish|release\\s+the\\s+formal)(?![\\p{L}])');
const TASK_CREATE = L('(?<![\\p{L}])(?:b[úu][ðd]u\\s+til\\s+(?:n[ýy]j(?:an)?\\s+)?verkefni|b[úu]a\\s+til\\s+(?:n[ýy]j(?:an)?\\s+)?verkefni|create\\s+(?:a\\s+)?task|add\\s+(?:a\\s+)?task)(?![\\p{L}])');
const ANALYSIS_VERB = L('(?<![\\p{L}])(?:grein[ðd]u|greina|analyz|analys|samanber[ðd]u|samanbera|bera\\s+saman|compare|far[ðd]u\\s+yfir|review|read|lesa|r[ýy]na)(?![\\p{L}])');
const SEQUENTIAL_MARKER = L('(?<![\\p{L}])(?:fyrst|s[íi][ðd]an|eftir\\s+a[ðd]|[áa]\\s+eftir|then|after\\s+that|first|sequentially|[íi]\\s+r[öo][ðd])(?![\\p{L}])');
const PARALLEL_MARKER = L('(?<![\\p{L}])(?:samhli[ðd]a|samhli[ðd]ua|parallel|concurrently|at\\s+the\\s+same\\s+time)(?![\\p{L}])');

/** Explicit operator markers. Ordinary chat is never hijacked into a workflow. */
const EXPLICIT_MARKERS: RegExp[] = [
  L('(?<![\\p{L}])jarvis(?![\\p{L}])'),
  L('(?<![\\p{L}])keyr[ðd]u\\b[^.!?\\n]{0,40}\\bverkfl[æa][ðd]i'),
  L('(?<![\\p{L}])verkfl[æa][ðd]i\\b[^.!?\\n]{0,40}\\b(?:keyrt|keyra|starta)'),
  L('(?<![\\p{L}])run\\s+(?:a\\s+)?workflow(?![\\p{L}])'),
  L('(?<![\\p{L}])multi[-\\s]?worker(?![\\p{L}])'),
  // `samhliða greiningu` is the natural Icelandic dative; the previous pattern
  // required the bare nominative and silently missed the advertised phrase.
  L('(?<![\\p{L}])(?:samhli[ðd]a|parallel)\\s+(?:greining(?:u|ar)?|analys(?:is|e)|vinnslu|work)(?![\\p{L}])'),
  // "analyze these documents in parallel" / "… separately" / "… individually".
  // The analysis verb must be in the SAME instruction sentence; pasted content
  // is excluded before this runs (see `instructionBoundary.ts`).
  L('(?<![\\p{L}])(?:analyz|analys|grein[ðd]u|greina|review|read|compare)[^.!?\\n]{0,100}(?:separately|individually|in\\s+parallel|s[eé]rstaklega)(?![\\p{L}])'),
  L('(?<![\\p{L}])vinna\\s+[íi]\\s+bakgrunni(?![\\p{L}])'),
  L('(?<![\\p{L}])background\\s+workflow(?![\\p{L}])'),
];

export interface JarvisRequestShape {
  explicit: boolean;
  complex: boolean;
  wantsParallel: boolean;
  wantsSequential: boolean;
  /** The document operations the USER's own words asked for. */
  documentOps: Array<'create' | 'edit' | 'publish'>;
  wantsTaskCreate: boolean;
  analysisRequested: boolean;
  reason: string;
}

export function describeJarvisRequest(message: string): JarvisRequestShape {
  const text = String(message ?? '');
  const explicit = EXPLICIT_MARKERS.some((re) => re.test(text));
  const wantsParallel = PARALLEL_MARKER.test(text);
  const wantsSequential = SEQUENTIAL_MARKER.test(text);
  const analysisRequested = ANALYSIS_VERB.test(text);
  const artifactNoun = ARTIFACT_NOUN.test(text);
  const createVerb = CREATE_VERB.test(text);
  const editVerb = EDIT_VERB.test(text);
  const publishVerb = PUBLISH_VERB.test(text);
  const wantsTaskCreate = TASK_CREATE.test(text);

  const documentOps: Array<'create' | 'edit' | 'publish'> = [];
  if (publishVerb) documentOps.push('publish');
  if (artifactNoun && createVerb) documentOps.push('create');
  if (artifactNoun && editVerb) documentOps.push('edit');
  // A publish request implies the document already exists; an explicit edit
  // request without a create does too. Never infer one from the other.
  if (documentOps.includes('publish') && !documentOps.includes('create') && !documentOps.includes('edit')) {
    // "publish" is its own single operation.
  }

  const complex =
    explicit ||
    (wantsParallel && analysisRequested) ||
    documentOps.length > 0 ||
    wantsTaskCreate;

  const reason = !explicit
    ? 'not a JARVIS request'
    : wantsParallel
      ? 'explicit workflow request with independent work'
      : wantsSequential
        ? 'explicit workflow request with ordered work'
        : 'explicit workflow request';

  return {
    explicit,
    complex,
    wantsParallel,
    wantsSequential,
    documentOps,
    wantsTaskCreate,
    analysisRequested,
    reason,
  };
}

/**
 * Does this turn ask for a supervised workflow? Explicit markers only.
 *
 * The marker must appear in the INSTRUCTION half of the message, never in
 * pasted content. The split is structural (see `instructionBoundary.ts`), not a
 * character prefix: a pasted page that happens to contain "JARVIS: create a
 * task" is data, and cannot turn an analysis request into a workflow.
 */
export function isJarvisWorkflowRequest(message: string): boolean {
  const boundary = splitInstructionAndContent(message);
  // A long, structurally ambiguous message cannot establish that the marker was
  // an instruction rather than pasted text, so it does not start a workflow.
  if (!boundary.reliable) return false;
  return Boolean(boundary.instruction) && describeJarvisRequest(boundary.instruction).explicit;
}

/**
 * Did the USER explicitly ask for offline/local-only processing?
 *
 * This is deliberately narrow. It is not inferred from a configured provider,
 * a stored API key, a failed cloud call or a setting. The marker must be in the
 * user's own message, because the offline guarantee is about where their
 * project content is allowed to go. ASCII `\b` is avoided for the Icelandic
 * forms: it does not treat `á`/`í`/`ó` as word characters.
 */
const OFFLINE_MARKERS: RegExp[] = [
  /\boffline\b/i,
  /\blocal[- ]only\b/i,
  /\bno\s+cloud\b/i,
  /\bwithout\s+(?:the\s+)?(?:cloud|network|internet)\b/i,
  /án\s+nettengingar/i,
  /án\s+nets/i,
  /ekki\s+nota\s+(?:ský|cloud|net)/i,
  /staðbundin\s+(?:greining|vinnsla|keyrsla)/i,
  /staðbundið\s+og\s+án/i,
];

export function isExplicitOfflineRequest(message: string): boolean {
  const text = String(message ?? '');
  return OFFLINE_MARKERS.some((re) => re.test(text));
}

/**
 * Deterministic consistency hash for the authoritative user message.
 *
 * This is NOT a security primitive and MUST NOT be described as one:
 * `app_state` is user-editable and no application key is bound to a run. Its
 * job is to make a flipped or partially edited stored record visibly
 * inconsistent, so a local run cannot be downgraded to cloud by changing one
 * field. A person who rewrites the whole record can still recompute it.
 */
export function digestUserMessage(message: string): string {
  const text = String(message ?? '');
  let a = 2166136261 >>> 0;
  let b = 0x9e3779b9 >>> 0;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    a = Math.imul(a ^ code, 16777619) >>> 0;
    b = Math.imul(b ^ code, 2654435761) >>> 0;
  }
  return `gn1:${a.toString(16).padStart(8, '0')}:${b.toString(16).padStart(8, '0')}:${text.length}`;
}

/**
 * Does a stored run's declared runtime agree with its own originating intent?
 *
 * Returns a human-readable issue, or null when consistent. Applied on load,
 * resume and immediately before every worker invocation. An offline marker in
 * the goal commits the run to the local runtime even if every other local field
 * was flipped; a missing intent on a local run fails closed.
 */
export function runtimeIntegrityIssue(run: {
  goal?: string;
  workerRuntime?: 'cloud' | 'local';
  plan?: { workerRuntime?: 'cloud' | 'local' };
  runtimeIntent?: { requested?: 'cloud' | 'local'; offlineRequested?: boolean; userMessageDigest?: string };
}): string | null {
  const goal = String(run.goal ?? '');
  const goalSaysOffline = isExplicitOfflineRequest(goal);
  const runSaysLocal = run.workerRuntime === 'local';
  const planSaysLocal = run.plan?.workerRuntime === 'local';
  const intentSaysLocal = run.runtimeIntent?.requested === 'local' || run.runtimeIntent?.offlineRequested === true;
  const anyLocal = runSaysLocal || planSaysLocal || intentSaysLocal || goalSaysOffline;
  const anyCloud =
    run.workerRuntime === 'cloud' ||
    run.plan?.workerRuntime === 'cloud' ||
    run.runtimeIntent?.requested === 'cloud';

  if (anyLocal && anyCloud) {
    return 'Stored workflow declares both the local and the cloud runtime. The run was not resumed.';
  }
  if (goalSaysOffline && !anyLocal) {
    return 'The stored goal asked for offline processing but the run does not declare the local runtime. The run was not resumed.';
  }
  if (anyLocal) {
    if (!run.runtimeIntent || run.runtimeIntent.requested !== 'local' || run.runtimeIntent.offlineRequested !== true) {
      return 'The stored workflow does not carry a complete offline intent. The run was not resumed.';
    }
    if (!runSaysLocal || !planSaysLocal) {
      return 'The stored workflow runtime disagrees with its offline plan. The run was not resumed.';
    }
    if (!goalSaysOffline) {
      return 'The stored goal no longer carries the explicit offline marker the run was created with. The run was not resumed.';
    }
    if (!run.runtimeIntent.userMessageDigest || run.runtimeIntent.userMessageDigest !== digestUserMessage(goal)) {
      return 'The stored goal does not match the offline intent it was created with. The run was not resumed.';
    }
  } else if (run.runtimeIntent?.requested === 'local' || run.runtimeIntent?.offlineRequested === true) {
    return 'The stored workflow carries an offline intent but no local runtime. The run was not resumed.';
  }
  if (run.runtimeIntent?.userMessageDigest && run.runtimeIntent.userMessageDigest !== digestUserMessage(goal)) {
    return 'The stored goal does not match the intent it was created with. The run was not resumed.';
  }
  return null;
}

/**
 * The ONE selection rule for a tool-originated start request.
 *
 * The user's own words decide offline. A model that asks for `local` when the
 * user did not is refused rather than silently honoured; a model that asks for
 * `cloud` when the user DID ask for offline is overridden, because the offline
 * guarantee is about where the user's content is allowed to go.
 */
export function resolveRequestedWorkerRuntime(
  userMessage: string,
  requested: unknown,
  offline?: unknown
): { runtime?: 'cloud' | 'local'; error?: string } {
  const userAskedOffline = isExplicitOfflineRequest(userMessage);
  const modelRequestedLocal = requested === 'local' || offline === true;
  if (modelRequestedLocal && !userAskedOffline) {
    return {
      error:
        'Offline/local-only processing was not requested by the user, so it was not selected. ' +
        'Nothing was started and nothing was changed.',
    };
  }
  if (userAskedOffline) return { runtime: 'local' };
  if (requested === 'cloud') return { runtime: 'cloud' };
  return {};
}

/** The plan mode from the request shape. Kept exported so the UI can explain it. */
export function jarvisModeFor(shape: JarvisRequestShape, analysisCount: number): JarvisPlan['mode'] {
  if (analysisCount <= 1 && !shape.wantsParallel) return 'sequential';
  if (shape.wantsSequential) return 'sequential';
  return 'parallel';
}

function registerTopic(register: RegisterId): { topic: string; title: string; instruction: string } {
  switch (register) {
    case 'task':
      return {
        topic: 'task',
        title: 'Tasks',
        instruction:
          'Examine the project tasks: status, ownership, due dates, overdue or blocked work and dependencies. Report only what the records support.',
      };
    case 'rfi':
      return {
        topic: 'rfi',
        title: 'RFIs',
        instruction:
          'Examine the RFI log: open questions, response deadlines, answers and rejected RFIs. Report only what the records support.',
      };
    case 'risk':
      return {
        topic: 'risk',
        title: 'Risks',
        instruction:
          'Examine the risk register: open risks, scores, mitigation state and materialised risks. Report only what the records support.',
      };
    case 'changeOrder':
      return {
        topic: 'changeOrder',
        title: 'Change orders',
        instruction: 'Examine the change-order register and report cost or schedule exposure the records support.',
      };
    case 'deliverable':
      return {
        topic: 'deliverable',
        title: 'Deliverables',
        instruction: 'Examine the deliverables register and report issued, delivered and overdue items.',
      };
    default:
      return {
        topic: String(register),
        title: String(register),
        instruction: `Examine the registered ${String(register)} records and report only what they support.`,
      };
  }
}

function inferArtifactType(message: string): string {
  const t = message.toLowerCase();
  if (/fundarger[ðd]|minutes/.test(t)) return 'meeting_minutes';
  if (/checklist|gátlist|gatlist/.test(t)) return 'checklist';
  if (/áhættu|risk review/.test(t)) return 'risk_review';
  if (/vikuskýrslu|weekly report/.test(t)) return 'weekly_report';
  if (/rfi/.test(t) && /yfirlit|review/.test(t)) return 'rfi_review';
  if (/framkvæmdaáætlun|execution plan|plan/.test(t)) return 'execution_plan';
  return 'freeform_professional';
}

function artifactTitle(message: string): string {
  const quoted = /["“']([^"”']{3,120})["”']/.exec(message);
  if (quoted?.[1]?.trim()) return quoted[1].trim();
  const cleaned = message
    .replace(/^\s*jarvis\s*[:,-]?\s*/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.length > 90 ? `${cleaned.slice(0, 87)}…` : cleaned || 'Atlas vinnuskjal';
}

function taskTitle(message: string): string {
  const quoted = /["“']([^"”']{3,120})["”']/.exec(message);
  if (quoted?.[1]?.trim()) return quoted[1].trim();
  return 'Fylgja eftir niðurstöðum JARVIS';
}

function actionStep(
  id: string,
  tool: JarvisActionTool,
  title: string,
  dependsOn: string[],
  projectId: string,
  args: Record<string, unknown>,
  target?: string
): JarvisPlanStep {
  const contentKeys: Record<JarvisActionTool, string> = {
    create_artifact: 'title, blocks, artifactType',
    edit_artifact: 'summary, ops',
    publish_artifact: '',
    create_task: 'title, description',
    update_task: 'id, status, dueDate',
  };
  return {
    id,
    kind: 'action',
    title,
    instruction:
      `The parent applies the authorised action through the ONE tool executor. The model may supply only: ${contentKeys[tool] || 'no content'}. ` +
      'It never selects the tool, the project, or a target outside the resolved scope.',
    dependsOn,
    permittedTools: [tool],
    maxAttempts: 1,
    timeoutMs: 45_000,
    maxTokens: 0,
    evidenceRequirement: 'The action must be entailed by verified findings and the original request.',
    actionTool: tool,
    actionTarget: target,
    actionArgs: { projectId, ...args },
  };
}

export interface BuildJarvisPlanInput {
  input: StartJarvisWorkflowInput;
  intent: TurnIntent;
  sources?: JarvisSource[];
}

/**
 * Build a valid plan. Network/source collection happens in the caller; this
 * function is pure and its result is re-validated by `validateJarvisPlan`.
 */
export function buildJarvisPlan(params: BuildJarvisPlanInput): JarvisPlan {
  const { input, intent } = params;
  const goal = String(input.instructionText ?? input.goal ?? '');
  const described = describeJarvisRequest(goal);
  // A write may only be planned from text the application established as the
  // user's INSTRUCTION. A long, structurally ambiguous message is read-only.
  const writesAuthorized = input.writesAuthorized !== false;
  const shape = {
    ...described,
    documentOps: writesAuthorized ? described.documentOps : [],
    wantsTaskCreate: writesAuthorized && described.wantsTaskCreate,
  };
  const projectId = input.projectId;
  const projectName = input.projectName;
  const local = input.workerRuntime === 'local';
  const sourceList = (params.sources ?? []).slice(0, JARVIS_LIMITS.maxWorkers);

  const analysis: JarvisPlanStep[] = [];
  const pushAnalysis = (step: Partial<JarvisPlanStep> & Pick<JarvisPlanStep, 'id' | 'title' | 'instruction'>) => {
    analysis.push({
      kind: 'analysis',
      dependsOn: [],
      permittedTools: [],
      // One local attempt: a CPU prefill that failed must not be repeated with
      // the same request. Cloud keeps its bounded two-attempt reliability path.
      maxAttempts: local ? 1 : 2,
      timeoutMs: local ? JARVIS_LIMITS.localWorkerTimeoutMs : JARVIS_LIMITS.workerTimeoutMs,
      maxTokens: JARVIS_LIMITS.maxWorkerTokens,
      evidenceRequirement:
        'Every finding must name a source id the parent supplied and quote text that is actually present in that source.',
      ...step,
    });
  };

  if (sourceList.length > 0) {
    sourceList.forEach((source, index) => {
      pushAnalysis({
        id: `a${index + 1}`,
        title: `Analyse ${source.label || source.id}`,
        instruction:
          `Analyse ONLY the supplied source "${source.label || source.id}". Extract the facts that bear on the goal, ` +
          'quote them verbatim, and state uncertainty instead of filling gaps.',
        topic: source.kind,
        sourceId: source.id,
        // One supplied document, copy the facts out of it. Extraction is the
        // task; the comparison across documents belongs to synthesis.
        workerMode: 'extraction',
      });
    });
  } else {
    const registers = Array.from(intent.registers).filter((r) => r !== 'artifact' && r !== 'project');
    const topics = registers.length > 1 ? registers.slice(0, 3) : ['task', 'rfi', 'risk'];
    const wanted = topics.slice(0, JARVIS_LIMITS.maxAnalysisSteps);
    wanted.forEach((register, index) => {
      const t = registerTopic(register as RegisterId);
      pushAnalysis({
        id: `a${index + 1}`,
        title: t.title,
        instruction: t.instruction,
        topic: t.topic,
        // Several register rows at once: status, dates and relationships are
        // reasoned about, so this keeps the structured-work thinking band.
        workerMode: 'analysis',
      });
    });
  }

  if (analysis.length === 0) {
    pushAnalysis({
      id: 'a1',
      title: 'Project evidence',
      instruction: 'Analyse the supplied project evidence and report only what it supports.',
      topic: 'project',
      workerMode: 'analysis',
    });
  }

  const synthesisId = 's1';
  const synthesis: JarvisPlanStep = {
    id: synthesisId,
    kind: 'synthesis',
    title: local ? 'Compose verified findings' : 'Combine verified findings',
    instruction: local
      ? 'The application composes a deterministic summary from the validated findings. No model call, no action and no write is made in offline mode.'
      : 'Combine the completed workers. Verify each cited source id and quote against the supplied evidence, name contradictions, ' +
        'state uncertainty, and produce an actionable answer for the user. Never claim a change that has not been executed.',
    dependsOn: analysis.map((s) => s.id),
    permittedTools: [],
    maxAttempts: local ? 1 : 2,
    timeoutMs: local ? 30_000 : JARVIS_LIMITS.synthesisTimeoutMs,
    maxTokens: local ? 0 : JARVIS_LIMITS.maxSynthesisTokens,
    evidenceRequirement: local
      ? 'The application may render only evidence that at least one validated local worker finding established.'
      : 'The synthesis may cite only source ids and quotes that at least one validated worker finding established.',
  };

  const actions: JarvisPlanStep[] = [];
  const documentOps = new Set(shape.documentOps);
  const hasArtifactTarget = Boolean(input.surfaceArtifactId || input.surfaceArtifactTitle);
  const title = artifactTitle(goal);
  const artifactType = inferArtifactType(goal);

  let createdArtifactStepId: string | null = null;
  if (projectId && documentOps.has('create') && !shape.wantsTaskCreate) {
    actions.push(
      actionStep(
        'w1',
        'create_artifact',
        'Create the work product',
        [synthesisId],
        projectId,
        { title, artifactType },
        title
      )
    );
    createdArtifactStepId = 'w1';
  }
  if (projectId && documentOps.has('edit') && hasArtifactTarget) {
    // An edit needs real block ids, which the parent can only supply for a
    // document that already exists. "Create it and then revise it" is TWO
    // runs: the first creates, the second edits the document it now has.
    actions.push(
      actionStep(
        'w2',
        'edit_artifact',
        'Revise the work product',
        [synthesisId],
        projectId,
        {
          ...(input.surfaceArtifactId ? { id: input.surfaceArtifactId } : {}),
          ...(input.surfaceArtifactTitle && !input.surfaceArtifactId
            ? { targetName: input.surfaceArtifactTitle }
            : {}),
        },
        input.surfaceArtifactId || input.surfaceArtifactTitle
      )
    );
  }
  if (projectId && documentOps.has('publish')) {
    const publishTarget = hasArtifactTarget
      ? input.surfaceArtifactId
        ? { id: input.surfaceArtifactId }
        : { targetName: input.surfaceArtifactTitle }
      : {};
    actions.push(
      actionStep(
        'w3',
        'publish_artifact',
        'Publish the formal document',
        [actions.length > 0 ? actions[actions.length - 1].id : (createdArtifactStepId ?? synthesisId)],
        projectId,
        publishTarget,
        input.surfaceArtifactId || input.surfaceArtifactTitle || (createdArtifactStepId ? 'created' : undefined)
      )
    );
  }
  if (projectId && shape.wantsTaskCreate) {
    actions.push(
      actionStep('w4', 'create_task', 'Create the follow-up task', [synthesisId], projectId, {
        title: taskTitle(goal),
        description: 'Created from verified JARVIS findings.',
      })
    );
  }

  // Offline mode is READ-ONLY by construction. Even if the request's words
  // looked like a document task, a local run plans no action at all: the local
  // model's output is untrusted data and can never lead to a write in the
  // foundation release. Actions remain a cloud/JARVIS Phase B capability.
  if (local) actions.length = 0;

  const steps = [...analysis, synthesis, ...actions].slice(0, JARVIS_LIMITS.maxSteps);
  // The production llama-server has ONE slot, so local analysis is executed
  // sequentially by the engine. Reporting "parallel" here would be a lie even
  // when the user's wording asked for parallel work.
  const mode = local ? 'sequential' : jarvisModeFor(shape, analysis.length);
  const plan: JarvisPlan = {
    title: title.slice(0, 120),
    mode,
    summary: local
      ? `${analysis.length} read-only local worker(s) on the production Qwen3.5-4B, one deterministic evidence summary, ` +
        'no cloud request and no action. This is an offline analysis run.'
      : `${analysis.length} read-only worker(s), one synthesis, ${actions.length} authorised action(s). ` +
        'Workers cannot write; the parent executes writes through the existing executor.',
    projectId,
    projectName,
    ...(local ? { workerRuntime: 'local' as const } : {}),
    steps,
    budget: {
      maxModelCalls: local
        ? Math.min(JARVIS_LIMITS.localMaxWorkerCalls, analysis.length)
        : Math.min(JARVIS_LIMITS.maxModelCalls, analysis.length + 1),
      maxCostUsd: local ? 0 : JARVIS_LIMITS.maxCostUsd,
      maxSteps: JARVIS_LIMITS.maxSteps,
      perWorkerTimeoutMs: local ? JARVIS_LIMITS.localWorkerTimeoutMs : JARVIS_LIMITS.workerTimeoutMs,
      ...(local
        ? {
            maxLocalWorkerCalls: Math.min(JARVIS_LIMITS.localMaxWorkerCalls, analysis.length),
            maxLocalTotalTokens: JARVIS_LIMITS.localMaxTotalTokens,
          }
        : {}),
    },
    evidenceRequirements: local
      ? [
          'Every local finding carries at least one source id supplied by the parent.',
          'A quote must be present in the source text the parent supplied to the worker.',
          'A source belonging to another project is refused.',
          'A finding that asserts a completed change is refused: a local worker has no tools.',
          'The application composes the summary from validated findings; no second model call is made.',
        ]
      : [
          'Every analysis finding carries at least one source id supplied by the parent.',
          'A quote must be present in the source text the parent supplied to the worker.',
          'The synthesis may only cite sources a validated worker finding established.',
        ],
  };
  return plan;
}

export interface PlanValidation {
  ok: boolean;
  errors: string[];
}

const ALLOWED_ACTION_TOOLS: ReadonlySet<string> = new Set([
  'create_artifact',
  'edit_artifact',
  'publish_artifact',
  'create_task',
  'update_task',
]);

/**
 * Re-validate a plan. Applied to a freshly built plan AND to a plan restored
 * from disk: `app_state` is user-editable JSON, so a stored plan is untrusted
 * input exactly like a model response.
 */
export function validateJarvisPlan(
  plan: JarvisPlan | undefined | null,
  runtime?: 'cloud' | 'local'
): PlanValidation {
  const errors: string[] = [];
  if (!plan || typeof plan !== 'object') return { ok: false, errors: ['plan is missing'] };
  const effectiveRuntime = runtime ?? plan.workerRuntime ?? 'cloud';
  const steps = Array.isArray(plan.steps) ? plan.steps : [];
  if (effectiveRuntime === 'local') {
    if (plan.workerRuntime !== 'local') errors.push('offline plan does not declare the local runtime');
    if (steps.some((step) => step?.kind === 'action')) {
      errors.push('offline plan may not carry an action step');
    }
    if (Number(plan.budget?.maxCostUsd ?? 0) !== 0) {
      errors.push('offline plan may not carry a cloud cost budget');
    }
    if (plan.mode !== 'sequential') {
      errors.push('offline plan must be sequential (the local server has one slot)');
    }
    const calls = Number(plan.budget?.maxLocalWorkerCalls ?? 0);
    if (calls < 1 || calls > JARVIS_LIMITS.localMaxWorkerCalls) {
      errors.push('offline plan exceeds the local worker-call budget');
    }
    const analysisCalls = steps.filter((step) => step?.kind === 'analysis').length;
    if (analysisCalls > calls) {
      errors.push('offline plan has more analysis steps than its worker-call budget');
    }
    const tokens = Number(plan.budget?.maxLocalTotalTokens ?? 0);
    if (tokens < 1 || tokens > JARVIS_LIMITS.localMaxTotalTokens) {
      errors.push('offline plan exceeds the local token budget');
    }
  }
  if (steps.length === 0) errors.push('plan has no steps');
  if (steps.length > JARVIS_LIMITS.maxSteps) errors.push(`plan has more than ${JARVIS_LIMITS.maxSteps} steps`);
  const ids = new Set<string>();
  for (const step of steps) {
    if (!step || typeof step.id !== 'string' || !step.id.trim()) {
      errors.push('a step has no id');
      continue;
    }
    if (ids.has(step.id)) errors.push(`duplicate step id ${step.id}`);
    ids.add(step.id);
    if (!['analysis', 'synthesis', 'action'].includes(step.kind)) {
      errors.push(`step ${step.id} has an unknown kind`);
    }
    // Bounds on a persisted plan. `app_state` is user-editable, so an
    // un-bounded instruction or action payload is untrusted input even when it
    // came from this application.
    if (String(step.title ?? '').length > 500) errors.push(`step ${step.id} title is too long`);
    if (String(step.instruction ?? '').length > 8000) errors.push(`step ${step.id} instruction is too long`);
    if (String(step.evidenceRequirement ?? '').length > 2000) {
      errors.push(`step ${step.id} evidence requirement is too long`);
    }
    if (Number(step.maxAttempts ?? 0) < 1 || Number(step.maxAttempts ?? 0) > 3) {
      errors.push(`step ${step.id} has an invalid attempt budget`);
    }
    if (Number(step.maxTokens ?? 0) < 0 || Number(step.maxTokens ?? 0) > 4096) {
      errors.push(`step ${step.id} has an invalid token budget`);
    }
    if (Number(step.timeoutMs ?? 0) < 1000 || Number(step.timeoutMs ?? 0) > 600_000) {
      errors.push(`step ${step.id} has an invalid timeout`);
    }
    if (step.actionArgs) {
      let serialized = '';
      try {
        serialized = JSON.stringify(step.actionArgs);
      } catch {
        errors.push(`step ${step.id} action arguments are not serialisable`);
      }
      if (serialized.length > 20_000) errors.push(`step ${step.id} action arguments are too large`);
    }
    if (!Array.isArray(step.dependsOn)) errors.push(`step ${step.id} has no dependency list`);
    if (!Array.isArray(step.permittedTools)) errors.push(`step ${step.id} has no permitted-tool list`);
    if (step.kind === 'analysis') {
      if ((step.permittedTools ?? []).length > 0) errors.push(`analysis step ${step.id} may not carry tools`);
    }
    if (step.kind === 'action') {
      if (!step.actionTool || !ALLOWED_ACTION_TOOLS.has(step.actionTool)) {
        errors.push(`action step ${step.id} has an unauthorised tool`);
      }
      if (!plan.projectId) errors.push(`action step ${step.id} has no project scope`);
      if (!step.dependsOn?.includes('s1')) {
        // An action may depend on another action, but always transitively on
        // synthesis. The graph walk below proves that; this is a fast check.
        const transitive = step.dependsOn?.some((dep) => steps.some((s) => s.id === dep && s.kind === 'synthesis'));
        if (!transitive) errors.push(`action step ${step.id} does not depend on synthesis`);
      }
    }
  }
  const analysisCount = steps.filter((s) => s.kind === 'analysis').length;
  if (analysisCount > JARVIS_LIMITS.maxAnalysisSteps) errors.push('too many analysis workers');
  if (!steps.some((s) => s.kind === 'synthesis')) errors.push('plan has no synthesis step');

  // Dependencies exist and the graph is acyclic.
  for (const step of steps) {
    for (const dep of step.dependsOn ?? []) {
      if (!ids.has(dep)) errors.push(`step ${step.id} depends on missing ${dep}`);
    }
  }
  // Kahn's algorithm, iterative on purpose: a depth-first `visit()` that calls
  // itself is refused by `noSelfRecursiveHelpers.test.ts` (a self-call is the
  // stack-overflow shape that crashed DeliverablesTracker), and an explicit
  // queue is just as clear here.
  const indegree = new Map<string, number>();
  const dependents = new Map<string, string[]>();
  for (const step of steps) {
    indegree.set(step.id, (step.dependsOn ?? []).filter((dep) => ids.has(dep)).length);
    for (const dep of step.dependsOn ?? []) {
      if (!ids.has(dep)) continue;
      const list = dependents.get(dep) ?? [];
      list.push(step.id);
      dependents.set(dep, list);
    }
  }
  const queue = steps.filter((s) => (indegree.get(s.id) ?? 0) === 0).map((s) => s.id);
  let visited = 0;
  while (queue.length > 0) {
    const id = queue.shift() as string;
    visited += 1;
    for (const next of dependents.get(id) ?? []) {
      const remaining = (indegree.get(next) ?? 0) - 1;
      indegree.set(next, remaining);
      if (remaining === 0) queue.push(next);
    }
  }
  if (visited !== steps.length) errors.push('plan has a dependency cycle');
  const modelCalls = steps.filter((s) => s.kind === 'analysis' || s.kind === 'synthesis').length;
  if (modelCalls > JARVIS_LIMITS.maxModelCalls) errors.push('plan exceeds the model-call budget');
  return { ok: errors.length === 0, errors };
}

/** Materialise a plan's steps into run state. Ids and dependency state are app-owned. */
export function instantiateSteps(plan: JarvisPlan): Record<string, JarvisStep> {
  const out: Record<string, JarvisStep> = {};
  for (const step of plan.steps) {
    out[step.id] = {
      id: step.id,
      kind: step.kind,
      title: step.title,
      instruction: step.instruction,
      dependsOn: [...step.dependsOn],
      permittedTools: [...step.permittedTools],
      maxAttempts: step.maxAttempts,
      timeoutMs: step.timeoutMs,
      maxTokens: step.maxTokens,
      evidenceRequirement: step.evidenceRequirement,
      topic: step.topic,
      sourceId: step.sourceId,
      workerMode: step.workerMode,
      actionTool: step.actionTool,
      actionTarget: step.actionTarget,
      actionArgs: step.actionArgs ? { ...step.actionArgs } : undefined,
      status: 'pending',
      attempts: 0,
    };
  }
  return out;
}

export function isStepReady(step: JarvisStep, steps: Record<string, JarvisStep>): boolean {
  if (step.status !== 'pending') return false;
  return step.dependsOn.every((dep) => steps[dep]?.status === 'completed');
}

export function readySteps(steps: Record<string, JarvisStep>): JarvisStep[] {
  return Object.values(steps).filter((s) => isStepReady(s, steps));
}

export function planProgress(steps: Record<string, JarvisStep>): {
  completed: number;
  total: number;
  percent: number;
} {
  const all = Object.values(steps);
  const total = all.length;
  const completed = all.filter((s) => s.status === 'completed' || s.status === 'skipped').length;
  return { completed, total, percent: total === 0 ? 0 : Math.round((completed / total) * 100) };
}

export function isTerminalRun(run: Pick<JarvisRun, 'status'>): boolean {
  return run.status === 'completed' || run.status === 'failed' || run.status === 'cancelled';
}

/** True when every step is terminal. A run must not claim completion otherwise. */
export function allStepsTerminal(steps: Record<string, JarvisStep>): boolean {
  return Object.values(steps).every((s) =>
    ['completed', 'failed', 'skipped', 'cancelled', 'awaiting_approval'].includes(s.status)
  );
}

export function stepStatusLabel(step: JarvisStep): string {
  switch (step.status) {
    case 'completed':
      return 'Completed';
    case 'running':
      return 'Running';
    case 'failed':
      return 'Failed';
    case 'awaiting_approval':
      return 'Awaiting approval';
    case 'cancelled':
      return 'Cancelled';
    case 'skipped':
      return 'Skipped';
    default:
      return 'Pending';
  }
}

/** A source kind from a Notebook document type. */
export function sourceKindForDocumentType(type: string | undefined): JarvisSourceKind {
  const t = String(type ?? '').toLowerCase();
  if (t.includes('image') || t.includes('pdf') || t.includes('word') || t.includes('text')) return 'document';
  return 'document';
}
